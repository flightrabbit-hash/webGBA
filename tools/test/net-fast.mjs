// 빠른 메시지(송신 레코드 종류 4, 설계 15.1): 가짜 링크로 session.js 의 빠른 채널 경로만 node 에서.
//   node tools/test/net-fast.mjs
import { NetSession, TO_ALL, TO_ORDERED } from "../../src-bundle/src/js/core/net/session.js";
import { HOST_FLAGS, PART_FAST } from "../../src-bundle/src/js/core/net/net-host.js";

let fails = 0;
const ok = (what, cond, extra = "") => {
  console.log(`${cond ? "OK  " : "FAIL"} ${what}${extra ? "  " + extra : ""}`);
  if (!cond) fails++;
};
const chan = (open = true) => ({ readyState: open ? "open" : "connecting", sent: [], send(b) { this.sent.push(Uint8Array.from(b)); } });
const link = (slot, fastOpen = true) => ({ slot, ready: true, state: "joined", dc: chan(), fc: chan(fastOpen) });
const sinkOf = () => { const got = []; return { got, deliver: (from, bytes, state) => got.push({ from, bytes: [...bytes], state }) }; };
const pkt = (from, to, payload) => { const p = new Uint8Array(8 + payload.length); p[0] = 0x10; p[1] = from; p[2] = to; p.set(payload, 8); return p; };

// ---- the host: three guests, slot 3 without its fast channel open ----
{
  const sink = sinkOf();
  const s = new NetSession({ role: "make", nick: "H", max: 4, sink, makePeer: () => ({}) });
  s.opened = true;
  const l1 = link(1), l2 = link(2), l3 = link(3, false);
  for (const l of [l1, l2, l3]) { s.links.set(l.slot, l); s.members.set(l.slot, { nick: "G" + l.slot }); }
  s.members.set(0, { nick: "H" });

  ok("방장 TO_ALL 빠른 메시지 → 열린 빠른 채널 링크만(1 · 2), 보통 채널 0개", s.sendFast(TO_ALL, Uint8Array.of(7, 8)) && l1.fc.sent.length === 1 && l2.fc.sent.length === 1 && l3.fc.sent.length === 0 && [l1, l2, l3].every((l) => l.dc.sent.length === 0));
  ok("패킷 머리 = DATA · 보낸 자리 0 · 받는 곳 0xFF · 내용", l1.fc.sent[0][0] === 0x10 && l1.fc.sent[0][1] === 0 && l1.fc.sent[0][2] === TO_ALL && l1.fc.sent[0][8] === 7 && l1.fc.sent[0][9] === 8);
  ok("TO_ORDERED 빠른 메시지는 거절", !s.sendFast(TO_ORDERED, Uint8Array.of(1)) && l1.fc.sent.length === 1 && l1.dc.sent.length === 0);
  ok("한 자리로(2)", s.sendFast(2, Uint8Array.of(5)) && l2.fc.sent.length === 2 && l1.fc.sent.length === 1);

  // a guest's fast TO_ALL: the host takes it and relays it to the others on their fast channel
  s.onFast(l1, pkt(1, TO_ALL, Uint8Array.of(9, 9, 9)));
  ok("유저 1 의 빠른 TO_ALL → 방장 받음(from 1) + 유저 2 빠른 채널로 중계 · 유저 1 에게는 안 돌려 보냄", sink.got.length === 1 && sink.got[0].from === 1 && sink.got[0].bytes.join() === "9,9,9" && l2.fc.sent.length === 3 && l2.fc.sent[2][1] === 1 && l1.fc.sent.length === 1 && l2.dc.sent.length === 0);
  s.onFast(l1, pkt(1, 2, Uint8Array.of(4)));
  ok("유저 1 → 유저 2 한 자리 빠른 메시지 = 방장 중계(빠른 채널), 방장은 받지 않음", l2.fc.sent.length === 4 && sink.got.length === 1);
  s.onFast(l1, Uint8Array.of(0x13, 0, 0, 0, 0, 0, 0, 0));
  ok("빠른 채널의 DATA 아닌 것은 버림", sink.got.length === 1 && l2.fc.sent.length === 4);
  const stranger = link(5);
  s.onFast(stranger, pkt(5, TO_ALL, Uint8Array.of(1)));
  ok("자리에 없는 링크의 빠른 메시지는 버림", sink.got.length === 1);
  ok("보통 메시지 경로 그대로(send → dc)", s.send(TO_ALL, Uint8Array.of(3)) && l1.dc.sent.length === 1 && l3.dc.sent.length === 1 && l3.fc.sent.length === 0);
  ok("통계 fastSent · fastRecv", s.stats.fastSent === 2 && s.stats.fastRecv === 2, JSON.stringify(s.stats));
}

// ---- a guest ----
{
  const sink = sinkOf();
  const s = new NetSession({ role: "join", nick: "G", sink, makePeer: () => ({}) });
  s.opened = true;
  s.slot = 2;
  const l = link(0);
  s.link = l;
  ok("유저 TO_ALL 빠른 메시지 → 방장 링크 빠른 채널, 보낸 자리 2", s.sendFast(TO_ALL, Uint8Array.of(6)) && l.fc.sent.length === 1 && l.fc.sent[0][1] === 2 && l.dc.sent.length === 0);
  ok("자기 자리로는 보내지 않음", !s.sendFast(2, Uint8Array.of(6)) && l.fc.sent.length === 1);
  s.onFast(l, pkt(1, TO_ALL, Uint8Array.of(8)));
  ok("방장이 중계한 빠른 메시지(from 1) 받음", sink.got.length === 1 && sink.got[0].from === 1 && sink.got[0].bytes.join() === "8" && !sink.got[0].state);
  s.onFast(link(0), pkt(1, TO_ALL, Uint8Array.of(8)));
  ok("지금 링크가 아닌 곳의 빠른 메시지는 버림", sink.got.length === 1);
  l.fc.readyState = "closing";
  ok("빠른 채널이 닫히면 보내지 않음(잃을 수 있는 메시지)", !s.sendFast(TO_ALL, Uint8Array.of(1)) && l.dc.sent.length === 0);
}

// ---- the negotiated channel on a peer ----
{
  const made = [];
  const s = new NetSession({ role: "make", nick: "H", sink: sinkOf(), makePeer: () => ({}) });
  const l = { slot: 1 };
  s.fast(l, { createDataChannel: (label, opt) => { made.push({ label, opt }); return {}; } });
  ok("빠른 채널 = negotiated id 1001 · 순서 없음 · 재전송 0", made.length === 1 && made[0].label === "webgba-fast" && made[0].opt.negotiated === true && made[0].opt.id === 1001 && made[0].opt.ordered === false && made[0].opt.maxRetransmits === 0 && l.fc && typeof l.fc.onmessage === "function");
  const l2 = { slot: 2 };
  s.fast(l2, { createDataChannel: () => { throw new Error("no"); } });
  ok("만들 수 없으면 빠른 채널 없음(보통 채널만)", l2.fc === null);
}

ok("Web_NetHost flags 비트 3 · 레코드 종류 4", (HOST_FLAGS & 8) === 8 && (HOST_FLAGS & 1) === 1 && PART_FAST === 4);
console.log(fails ? `FAIL ${fails}` : "ALL OK");
process.exit(fails ? 1 : 0);
