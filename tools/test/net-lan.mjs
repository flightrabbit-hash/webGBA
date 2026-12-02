// 멀티플레이 부품 시험(브라우저 없이): 망 안 후보 거르기·연결 코드(인터넷 후보 포함)·Web_NetWanted 값·설명서 multiplayer 읽기·호환 키·QR 크기·게임별 연결 서버·상태 묶음 조각·중간 참가 게임(join)·인터넷 연결 후보 모으기 순서·고른 후보 쌍(prflx)·참가 확인 READY.
//   node tools/test/net-lan.mjs
import { cleanCode, decodeCode, encodeCode, isLanAddress, selectedPair, waitGathering } from "../../src-bundle/src/js/core/net/lan.js";
import { compatKey, NetHost, netConfig, packWanted, unpackWanted } from "../../src-bundle/src/js/core/net/net-host.js";
import { checkManifest } from "../../src-bundle/src/js/core/wgba-format.js";
import { cleanNick, NetSession, STATE_MAX, statePackets } from "../../src-bundle/src/js/core/net/session.js";
import { fetchCredential, iceHosts, IcePlan, readIceServers } from "../../src-bundle/src/js/core/net/ice.js";
import { qrMatrix } from "../../src-bundle/src/js/core/net/qr.js";
import { RoomHost, SignalError } from "../../src-bundle/src/js/core/net/signal.js";

const results = [];
const ok = (name, pass, detail = "") => {
  results.push({ name, pass: Boolean(pass) });
  console.log(`${pass ? "통과" : "실패"} ${name}${detail ? ` — ${detail}` : ""}`);
};

const lan = ["192.168.0.7", "10.1.2.3", "172.16.0.1", "172.31.255.1", "169.254.3.4", "fd12:3456::1", "fe80::1", "0b6c3a2e-1111-2222-3333-444455556666.local"];
const outside = ["8.8.8.8", "172.32.0.1", "100.64.1.2", "2001:db8::1", "2400:cb00::1", "1.2.3.4", "999.1.1.1", "router.local", ""];
ok("망 안 주소만 받음(mDNS·사설 IPv4·ULA·링크 로컬)", lan.every((a) => isLanAddress(a)), lan.filter((a) => !isLanAddress(a)).join(","));
ok("공인 IPv4·100.64/10·전 세계 IPv6·모르는 이름은 버림", outside.every((a) => !isLanAddress(a)), outside.filter((a) => isLanAddress(a)).join(","));

const fp = Array(32).fill("AB").join(":");
const sdp = (setup, cands) =>
  ["v=0", "a=ice-ufrag:Ab3d", "a=ice-pwd:0123456789abcdefghijkl", `a=fingerprint:sha-256 ${fp}`, `a=setup:${setup}`, ...cands.map((c, i) => `a=candidate:${i} 1 ${c}`), ""].join("\r\n");
const offer = encodeCode(sdp("actpass", ["udp 2122260223 8.8.8.8 50000 typ host", "udp 2122260223 2001:db8::9 50001 typ host", "udp 2122260223 0b6c3a2e-1111-2222-3333-444455556666.local 50002 typ host", "udp 1686052607 1.2.3.4 50003 typ srflx raddr 0.0.0.0 rport 0", "tcp 1518280447 192.168.0.9 9 typ host tcptype active", "udp 2122260223 192.168.0.9 50004 typ host"]));
ok("연결 코드: 공인 주소·srflx·TCP 버리고 망 안 UDP host 만", offer.kept === 2 && offer.dropped === 4, `남김 ${offer.kept} · 버림 ${offer.dropped}`);
const back = decodeCode(offer.code, "offer");
ok("연결 코드 되살리기: 망 안 후보만 SDP 에", back.kept === 2 && !/8\.8\.8\.8|2001:db8|1\.2\.3\.4/.test(back.sdp) && /192\.168\.0\.9/.test(back.sdp), `${offer.code.length}자`);
const answer = encodeCode(sdp("active", ["udp 2122260223 10.0.0.5 40000 typ host"]), back.ufrag);
const ans = decodeCode(answer.code, "answer");
ok("답 코드는 초대(방장 ufrag)를 가리킴", ans.ref === "Ab3d" && ans.type === "answer");
const kind = (() => {
  try {
    decodeCode(offer.code, "answer");
    return "";
  } catch (e) {
    return e.code;
  }
})();
ok("방장 코드를 답 칸에 넣으면 kind 오류", kind === "kind", kind);
const bad = ["", "abc", `${offer.code}x`, offer.code.slice(0, 40)].map((c) => {
  try {
    decodeCode(c, "offer");
    return "통과";
  } catch (e) {
    return e.code;
  }
});
ok("망가진·빈 코드 거부", bad.every((c) => c !== "통과"), bad.join(","));
ok("붙여 넣은 글 정리(띄어쓰기·줄바꿈·따옴표)", cleanCode(` "${offer.code.slice(0, 10)}\n${offer.code.slice(10)}" `) === offer.code);

const w = packWanted({ purpose: 2, min: 2, max: 4, role: 1, serial: 7 });
const u = unpackWanted(w);
ok("Web_NetWanted 값 풀기", u.purpose === 2 && u.min === 2 && u.max === 4 && u.role === 1 && u.serial === 7 && unpackWanted(0) === null, `0x${w.toString(16)}`);
ok("인원 0 = 기본(최소 2, 최대 = 최소)", unpackWanted(packWanted({ min: 0, max: 0, serial: 1 })).min === 2 && unpackWanted(packWanted({ min: 3, max: 0, serial: 1 })).max === 3);

const cfg = netConfig({ multiplayer: { protocol: 1, players: { min: 2, max: 8 }, purposes: [{ id: "trade", players: [2, 2] }, { id: "party" }] } });
ok("설명서 multiplayer 읽기(용도·인원)", cfg.purposes.length === 2 && cfg.purposes[0].max === 2 && cfg.purposes[1].max === 8 && cfg.compat === "exact");
ok("규약 번호가 더 크면 멀티플레이 끔", netConfig({ multiplayer: { protocol: 2 } }).off === "protocol");
ok("설명서 없는 ① 게임 = 기본 용도 하나·2명", netConfig(null).purposes.length === 1 && netConfig(null).max === 2);

// ── 중간 참가 게임(join: "anytime") ──
const joinErrors = (join) => {
  const errors = [];
  checkManifest({ multiplayer: { protocol: 1, join } }, errors, []);
  return errors.filter((e) => e.includes("multiplayer.join")).length;
};
ok("설명서 multiplayer.join: \"anytime\" 통과 · 다른 값 오류 · 빼면 기본", netConfig({ multiplayer: { protocol: 1, join: "anytime" } }).anytime && !netConfig({ multiplayer: { protocol: 1 } }).anytime && joinErrors("anytime") === 0 && joinErrors("always") === 1 && joinErrors(true) === 1);
const fakeHost = (wanted) => ({ ex: { Web_NetWanted: () => wanted, Web_NetEvent() {}, Web_NetOut: () => 0, Web_NetOutLen: () => 0, Web_NetOutClear() {}, Web_NetInBuffer: () => 0, Web_NetIn() {} }, u8: new Uint8Array(64), text: () => "", halted: false });
const wantRun = (join) => {
  const opened = [];
  const net = new NetHost({ onWant: (r) => opened.push(r) });
  net.attach(fakeHost(packWanted({ purpose: 1, min: 2, max: 4, serial: 1 })), { manifest: { multiplayer: { protocol: 1, players: { min: 2, max: 4 }, ...(join ? { join } : {}) } } });
  net.afterFrame();
  const got = { request: Boolean(net.request), opened: opened.length, timer: Boolean(net.windowTimer), anytime: net.snapshot().anytime };
  net.detach();
  return got;
};
const plain = wantRun();
const anytime = wantRun("anytime");
ok("요청: 기본 게임 = 창 자동 열림·3분 시간 초과 걸림 / 중간 참가 게임 = 요청만 기억(창 자동 열림·시간 초과 없음)", plain.request && plain.opened === 1 && plain.timer && anytime.request && anytime.opened === 0 && !anytime.timer && anytime.anytime, JSON.stringify({ plain, anytime }));
const k1 = await compatKey({ id: "a.b", compat: "exact", build: "x1", game: "" });
const k2 = await compatKey({ id: "a.b", compat: "exact", build: "x2", game: "" });
const k3 = await compatKey({ id: "a.b", compat: "proto-1", build: "x1", game: "" });
const k4 = await compatKey({ id: "a.b", compat: "proto-1", build: "x2", game: "" });
const k5 = await compatKey({ id: "a.b", compat: "proto-1", build: "x2", game: "v9" });
ok("호환 키: exact 는 빌드가 다르면 다름, 같은 compat 글자면 빌드 달라도 같음, Web_NetCompat 도 섞임", k1 !== k2 && k3 === k4 && k4 !== k5 && k1.length === 64);

// ── 묶음 방(multiplayer.room, README 7.13) ──
{
  const room = { id: "com.flightrabbit.rapid", compat: "net1" };
  const named = (id) => ({ id, name: { ko: id } });
  const purposes = (marked) => ["trade", "pokochess", "raid", "pokotouch", "zirriboom"].map((id) => ({ ...named(id), ...(marked && ["pokochess", "pokotouch", "zirriboom"].includes(id) ? { room: true } : {}) }));
  const mpOf = (marked, withRoom = marked) => ({ protocol: 1, players: { min: 2, max: 8 }, compat: "exact", rejoin: true, ...(withRoom ? { room } : {}), purposes: purposes(marked) });
  const rapid = { id: "com.flightrabbit.rapid", multiplayer: mpOf(true) };
  const arcade = { id: "com.flightrabbit.grand-arcade", multiplayer: mpOf(true) };
  const oldRapid = { id: "com.flightrabbit.rapid", multiplayer: mpOf(false) };
  const roomHost = (compatText) => {
    const h = fakeHost(0);
    if (compatText !== null) {
      h.ex.Web_NetCompat = () => 8;
      h.text = () => compatText;
    }
    return h;
  };
  const logs = [];
  const join = async (manifest, build, compatText) => {
    const net = new NetHost({ log: (level, text) => logs.push(`${level} ${text}`) });
    net.attach(roomHost(compatText), { manifest, build });
    const keys = {};
    for (const p of ["trade", "pokochess", "raid", "pokotouch", "zirriboom"]) keys[p] = await net.compatFor(p);
    keys.base = await net.compat;
    keys.own = (await net.compatKeys()).length;
    net.request = { serial: 1, purpose: net.config.purposes[1], min: 2, max: 2, role: "any" };
    const s = await net.open("join");
    keys.session = s.compat;
    net.detach();
    return keys;
  };
  const v = "net-2.1.0-0123456789abcdef";
  const r1 = await join(rapid, "build-rapid", v);
  const a1 = await join(arcade, "build-arcade", v);
  const a2 = await join(arcade, "build-arcade", "net-2.2.0-0123456789abcdef");
  const a3 = await join(arcade, "build-arcade", "net-2.1.0-fedcba9876543210");
  const o1 = await join(oldRapid, "build-rapid", v);
  const n1 = await join(arcade, "build-arcade", null);
  ok("묶음 방: 같은 묶음 = 래피드·아케이드(id·빌드 다름) 포토체스·포코터치·찌리리붐 같은 키 · 세 용도 한 키 · 세션 HELLO 도 같은 키", r1.pokochess === a1.pokochess && r1.pokotouch === a1.pokotouch && r1.zirriboom === a1.zirriboom && r1.pokochess === r1.zirriboom && r1.session === r1.pokochess && a1.session === r1.session && r1.own === 2);
  ok("묶음 방: 교환·레이드는 지금처럼 같은 빌드끼리(래피드 ≠ 아케이드, 묶음 키 ≠ 빌드 키)", r1.trade !== a1.trade && r1.raid === r1.trade && r1.trade === r1.base && r1.base !== r1.pokochess);
  ok("묶음 방: 다른 버전·다른 규칙 해시(Web_NetCompat 글) = 다른 키", a2.pokochess !== a1.pokochess && a3.pokochess !== a1.pokochess && a2.trade !== a1.trade);
  const oldKey = await compatKey({ id: "com.flightrabbit.rapid", compat: "exact", build: "build-rapid", game: v });
  ok("묶음 방: 필드 없음(옛 .wgba) = 모든 용도가 옛 키(id + 빌드 + Web_NetCompat) 그대로 · 새 래피드의 교환 키와 같음 · 묶음 키와 다름", ["trade", "pokochess", "raid", "pokotouch", "zirriboom"].every((p) => o1[p] === oldKey) && o1.session === oldKey && r1.trade === oldKey && o1.pokochess !== r1.pokochess && o1.own === 1);
  ok("묶음 방: Web_NetCompat 없음 = 묶음 쓰지 않고 같은 빌드끼리 · 기록 경고", n1.pokochess === n1.base && n1.own === 1 && logs.some((l) => l.startsWith("warn") && l.includes("Web_NetCompat")));
  const bad = [{ id: "../x" }, { id: "com.a.b", compat: "Net 1" }, { compat: "net1" }, "com.a.b", ["com.a.b"]];
  ok("묶음 방: room 규칙 밖(id 형식·compat 글자·객체 아님) = 무시(용도 room 거짓)", bad.every((r) => netConfig({ multiplayer: { protocol: 1, room: r, purposes: [{ ...named("pokochess"), room: true }] } }).room === null && !netConfig({ multiplayer: { protocol: 1, room: r, purposes: [{ ...named("pokochess"), room: true }] } }).purposes[0].room) && netConfig({ multiplayer: { protocol: 1, room: { id: "com.a.b" }, purposes: [{ ...named("pokochess"), room: true }] } }).purposes[0].room);
  const roomWarn = (mp, runtime) => {
    const errors = [];
    const warnings = [];
    checkManifest({ ...(runtime ? { runtime } : {}), multiplayer: { protocol: 1, ...mp } }, errors, warnings);
    return { errors: errors.filter((e) => e.includes("room")).length, warnings: warnings.filter((w) => w.includes("room")).length };
  };
  const good = roomWarn({ room, purposes: purposes(true) });
  const checks = [roomWarn({ room: { id: "x" }, purposes: purposes(true) }), roomWarn({ purposes: purposes(true) }), roomWarn({ room, purposes: purposes(false) }), roomWarn({ room, purposes: [{ ...named("a"), room: "yes" }, { ...named("b"), room: true }] }), roomWarn({ room, purposes: purposes(true) }, "script")];
  ok("검사: room 바름 = 경고 0 · 규칙 밖 · room 없이 room: true · room: true 용도 없음 · room 이 불리언 아님 · ② 게임 = 경고(오류 0)", good.errors === 0 && good.warnings === 0 && checks.every((c) => c.errors === 0 && c.warnings === 1), JSON.stringify(checks));
}
ok("닉네임 정리(제어 문자·길이 16)", cleanNick(`  a${String.fromCharCode(7)}b  c  `, "?") === "ab c" && [...cleanNick("가".repeat(30))].length === 16 && cleanNick("   ", "기본") === "기본");
const q = qrMatrix("A".repeat(111));
ok("QR: 111자 연결 코드 = 버전 7(45칸)", q.version === 7 && q.size === 45, `v${q.version}`);

// ── 인터넷 연결(STUN) 코드 ──
const wanSdp = sdp("actpass", ["udp 2122260223 0b6c3a2e-1111-2222-3333-444455556666.local 50002 typ host", "udp 1686052607 203.0.113.9 50003 typ srflx raddr 0.0.0.0 rport 0", "udp 1686052607 203.0.113.9 50003 typ srflx raddr 0.0.0.0 rport 0", "udp 1686052351 2001:db8::77 50004 typ srflx raddr :: rport 0", "udp 41885439 198.51.100.3 3478 typ relay raddr 0.0.0.0 rport 0", "udp 2122260223 127.0.0.1 50005 typ host"]);
const wanOff = encodeCode(wanSdp);
const wanOn = encodeCode(wanSdp, "", { wan: true });
ok("인터넷 끔: 공인 후보(srflx·relay)는 코드에 넣지 않음(기존 코드와 같음)", wanOff.kept === 1 && wanOff.public === 0 && decodeCode(wanOff.code, "offer").wan === false);
const onBack = decodeCode(wanOn.code, "offer", { wan: true });
ok("인터넷 켬: srflx(IPv4·IPv6)·relay 를 코드에 넣음 · 같은 후보 한 번만 · 루프백 버림 · 인터넷 표시", wanOn.kept === 4 && wanOn.public === 3 && onBack.wan && /typ srflx raddr 0\.0\.0\.0/.test(onBack.sdp) && /2001:db8:0:0:0:0:0:77 50004 typ srflx/.test(onBack.sdp) && /198\.51\.100\.3 3478 typ relay/.test(onBack.sdp) && !/127\.0\.0\.1 50005/.test(onBack.sdp), `${wanOn.code.length}자`);
const offBack = decodeCode(wanOn.code, "offer");
ok("받는 쪽이 끔: 공인 후보를 버리고 망 안 후보만 · 버린 수 알림", offBack.kept === 1 && offBack.skipped === 3 && offBack.wan === true && !/srflx|relay/.test(offBack.sdp));
ok("인터넷 코드도 QR 안(버전 10 이하)", qrMatrix(wanOn.code).version <= 10, `v${qrMatrix(wanOn.code).version}`);
const v1 = (() => {
  const b = Buffer.from(wanOff.code, "base64url");
  b[0] |= 0x80;
  try {
    decodeCode(b.toString("base64url"), "offer");
    return "";
  } catch (e) {
    return e.code;
  }
})();
ok("모르는 머리 비트는 version 오류", v1 === "version", v1);

// ── 게임별 연결 서버(iceServers) ──
const good = readIceServers([{ urls: "stun:stun.example.com:3478" }, { urls: ["turn:turn.example.com:3478?transport=udp", "turns:turn.example.com:5349"], credentialUrl: "https://example.com/turn" }]);
ok("iceServers: stun·turn·turns + credentialUrl 통과 · 도메인 목록", good.errors.length === 0 && good.warnings.length === 0 && iceHosts(good.servers).join() === "stun.example.com,turn.example.com");
const badList = [
  [{ urls: "http://x.example" }],
  [{ urls: ["stun:a.example", "stun:b.example", "stun:c.example", "stun:d.example", "stun:e.example"] }],
  [{ urls: "turn:t.example" }],
  [{ urls: "turn:t.example", credentialUrl: "http://t.example/c" }],
  [{ urls: "stun:s.example", credentialUrl: "https://s.example/c" }],
  "stun:s.example",
];
const badErr = badList.map((l) => readIceServers(l).errors.length);
ok("iceServers 오류: 모르는 주소 형식·주소 5개·접속 정보 없는 turn·http credentialUrl·stun 의 credentialUrl·배열 아님", badErr.every((n) => n > 0), badErr.join(","));
const fixed = readIceServers([{ urls: "turn:t.example:3478", username: "u", credential: "p" }]);
ok("고정 TURN 접속 정보는 경고(오류 아님)", fixed.errors.length === 0 && fixed.warnings.length === 1, fixed.warnings[0]);
const fake = (body, { status = 200, wait = 0 } = {}) => (url, init) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(new Response(body, { status })), wait);
    init.signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
    });
  });
const srv = good.servers[1];
const c1 = await fetchCredential(srv, { fetchImpl: fake(JSON.stringify({ username: "u1", credential: "c1", ttl: 60 })) });
const tooBig = await fetchCredential(srv, { fetchImpl: fake(JSON.stringify({ username: "u", credential: "x".repeat(9000) })) }).then(() => "", (e) => e.message);
const badJson = await fetchCredential(srv, { fetchImpl: fake("{x") }).then(() => "", (e) => e.name);
const late = await fetchCredential(srv, { fetchImpl: fake("{}", { wait: 400 }), timeoutMs: 100 }).then(() => "", (e) => e.name);
const http500 = await fetchCredential(srv, { fetchImpl: fake("{}", { status: 500 }) }).then(() => "", (e) => e.message);
ok("credentialUrl: 정상 → 서버 주소는 설명서 그대로 · 큰 응답·잘못된 JSON·시간 초과·HTTP 오류는 실패", c1.server.username === "u1" && c1.server.urls === srv.urls && tooBig === "size" && badJson === "SyntaxError" && late === "AbortError" && /500/.test(http500), [tooBig, badJson, late, http500].join("/"));
const planDefault = new IcePlan({ manifestList: undefined });
const planGame = new IcePlan({ manifestList: good.servers.map((s) => ({ ...s })), fetchImpl: fake(JSON.stringify({ username: "u2", credential: "c2" })) });
const lOff = await planGame.list(false);
const lDef = await planDefault.list(true);
const lGame = await planGame.list(true);
ok("연결 서버 고르기: 설정 끔 = 없음 · 지정 안 한 게임 = 기본 STUN 2곳 · 지정한 게임 = 게임 목록만", lOff.iceServers.length === 0 && lDef.iceServers.length === 2 && /google/.test(lDef.iceServers[0].urls) && lGame.iceServers.length === 2 && lGame.iceServers[1].credential === "c2" && !JSON.stringify(lGame).includes("google"));

// ── 상태 묶음 조각 ──
const got = [];
const hostS = new NetSession({ role: "make", nick: "H", max: 4, sink: { event() {}, deliver: (from, bytes, state) => got.push({ from, len: bytes.length, state, last: bytes[bytes.length - 1] }), change() {} }, makePeer: () => ({}) });
clearInterval(hostS.timer);
const blob = Uint8Array.from({ length: STATE_MAX }, (_, i) => i & 255);
const parts = statePackets(2, 0, blob);
for (const p of parts) hostS.takeState(2, p);
hostS.takeState(3, statePackets(3, 0, Uint8Array.of(9))[0]);
hostS.takeState(2, parts[1]);
ok(`상태 묶음: ${STATE_MAX}바이트 → ${parts.length}조각 → 한 묶음 · 1바이트 묶음 · 첫 조각 없는 조각은 버림`, parts.length === STATE_MAX / 16384 && got.length === 2 && got[0].len === STATE_MAX && got[0].state && got[0].last === 255 && got[1].len === 1 && got[1].from === 3, JSON.stringify(got.map((g) => g.len)));

// ── 중간 참가 게임 방장: 만들기·갱신부터 2분 30초만 받기, 지나면 멈춤(w: 0 한 번) · 갱신 = 같은 방 코드(빼앗겼거나 옛 서버면 새 방) ──
const fakeSignal = (renewFail = "") => {
  const calls = [];
  return {
    calls,
    create: async (info) => (calls.push(["create", info]), { room: calls.some((c) => c[0] === "create") && calls.filter((c) => c[0] === "create").length > 1 ? "222222" : "111111", x: "xxxxxxxxxxx", g: "gggggggggggggggg", i: 0, t: "t", q: 1, rj: 1 }),
    update: async (info) => (calls.push(["update", info]), { ok: true }),
    renew: async (info) => {
      calls.push(["renew", info]);
      if (renewFail) throw new SignalError(renewFail, 409);
      return { room: info.room, i: info.i, t: info.t };
    },
    poll: async () => (calls.push(["poll"]), { a: null, c: 0 }),
  };
};
const fakeSession = () => ({ count: 1, closed: false, rejoinGame: false, invites: 0, cancelled: 0, invite: async function () { this.invites++; return { id: this.invites, code: `AQ${"z".repeat(40)}${this.invites}` }; }, cancelInvite() { this.cancelled++; }, attention: () => [] });
async function acceptRun(renewFail = "") {
  let t = 1000;
  const signal = fakeSignal(renewFail);
  const session = fakeSession();
  let paused = 0;
  const host = new RoomHost({ signal, session, info: { c: "c", p: "p", m: 4, n: "n" }, now: () => t, limit: 150000, onPause: () => paused++ });
  await host.open();
  const out = { room1: host.room, before: host.inviting, left: host.acceptLeft };
  host.stop();
  t += 149000;
  out.at149 = host.inviting;
  t += 2000;
  out.at151 = host.inviting;
  host.claimSeen = t - 5000;
  out.claimGrace = host.inviting;
  host.claimSeen = 0;
  host.running = true;
  await host.pause();
  host.stop();
  host.running = true;
  const pausePush = signal.calls.filter((c) => c[0] === "update").at(-1)?.[1];
  out.pause = { w: pausePush?.w, paused, keep: host.keepAt === Infinity, wait: host.rejoinWait(), inviting: host.inviting };
  t += 3600000;
  const before = signal.calls.length;
  out.idleCalls = signal.calls.length - before;
  await host.renew();
  const left = host.acceptLeft;
  host.stop();
  out.renew = { inviting: host.inviting, left, q: host.q, room: host.room, kinds: signal.calls.slice(before).map((c) => c[0]).join(","), cancelled: session.cancelled };
  return out;
}
const runOk = await acceptRun();
const runTaken = await acceptRun("taken");
const runOld = await acceptRun("op");
ok("중간 참가 방장: 2분 30초 받기(149초 받음·151초 멈춤, 자리 잡은 손님 20초 유예) → 멈춤 = w:0 갱신 1번·이후 서버 요청 0 → 갱신 = renew 1번·같은 방 코드·다시 2분 30초", runOk.before && runOk.left === 150000 && runOk.at149 && !runOk.at151 && runOk.claimGrace && runOk.pause.w === 0 && runOk.pause.paused === 1 && runOk.pause.keep === true && runOk.pause.wait === 0 && runOk.idleCalls === 0 && runOk.renew.inviting && runOk.renew.left === 150000 && runOk.renew.room === "111111" && runOk.renew.kinds === "renew" && runOk.renew.q === 2, JSON.stringify(runOk));
ok("갱신: 방 코드를 다른 방이 가져갔거나(taken) 옛 서버(op)면 새 방 만들기", runTaken.renew.room === "222222" && runTaken.renew.kinds === "renew,create" && runOld.renew.kinds === "renew,create" && runOld.renew.inviting, JSON.stringify({ taken: runTaken.renew, old: runOld.renew }));

// ── 인터넷 연결 켬: srflx 가 망 안(mDNS) 후보보다 먼저 나와도 망 안 후보를 기다림 ──
function gatherPc() {
  const on = {};
  return { iceGatheringState: "gathering", addEventListener: (k, fn) => (on[k] = fn), removeEventListener: (k) => delete on[k], emit: (line) => on.icecandidate?.({ candidate: { candidate: line } }) };
}
async function gatherRun(steps) {
  const pc = gatherPc();
  const t0 = performance.now();
  let lastAt = 0;
  const end = waitGathering(pc, { wan: true }).then(() => performance.now() - t0);
  for (const [at, line] of steps) setTimeout(() => ((lastAt = performance.now() - t0), pc.emit(line)), at);
  const doneAt = await end;
  return { doneAt: Math.round(doneAt), lastAt: Math.round(lastAt) };
}
const SRFLX = "candidate:2 1 udp 1686052607 1.2.3.4 50003 typ srflx raddr 0.0.0.0 rport 0";
const MDNS = "candidate:1 1 udp 2122260223 0b6c3a2e-1111-2222-3333-444455556666.local 50002 typ host";
const lateLan = await gatherRun([[0, SRFLX], [700, MDNS]]);
const lanFirst = await gatherRun([[0, MDNS], [100, SRFLX]]);
const srflxOnly = await gatherRun([[0, SRFLX]]);
ok("인터넷 연결 켬 모으기: srflx 다음 0.7초 뒤 mDNS 도 담음(그 뒤 0.4초) · 망 안 먼저면 이전처럼 srflx + 0.4초 · srflx 만이면 1.5초", lateLan.doneAt >= 1050 && lateLan.doneAt < 1400 && lanFirst.doneAt >= 450 && lanFirst.doneAt < 800 && srflxOnly.doneAt >= 1450 && srflxOnly.doneAt < 1800, JSON.stringify({ lateLan, lanFirst, srflxOnly }));

// ── 참가 확인 READY · prflx 쌍(PC 방장 + 휴대폰 유저: 유저는 방장 mDNS 이름을 풀지 못해 host/prflx) ──
const statsOf = (local, remote) => ({ getStats: async () => new Map([["t", { type: "transport", selectedCandidatePairId: "p" }], ["p", { type: "candidate-pair", localCandidateId: "l", remoteCandidateId: "r" }], ["l", { type: "local-candidate", candidateType: local }], ["r", { type: "remote-candidate", candidateType: remote }]]) });
const pairs = {};
for (const [l, r] of [["host", "host"], ["host", "prflx"], ["prflx", "host"], ["host", "srflx"], ["relay", "host"], [undefined, undefined]]) pairs[`${l}/${r}`] = await selectedPair(statsOf(l, r));
const guestS = new NetSession({ role: "join", nick: "G", sink: { event() {}, deliver() {}, change() {} }, makePeer: () => ({}) });
clearInterval(guestS.timer);
ok("고른 후보 쌍: 끈 기기는 host/host·host/prflx·종류 모름을 받고 srflx·relay 만 거절", ["host/host", "host/prflx", "prflx/host", "undefined/undefined"].every((k) => guestS.pairOk(pairs[k])) && !guestS.pairOk(pairs["host/srflx"]) && !guestS.pairOk(pairs["relay/host"]) && pairs["host/prflx"].host === false, JSON.stringify(Object.fromEntries(Object.entries(pairs).map(([k, v]) => [k, v.lan]))));

const helloOf = (extra = {}) => {
  const body = new TextEncoder().encode(JSON.stringify({ p: 1, compat: "c", purpose: "raid", nick: "G", ...extra }));
  const out = new Uint8Array(1 + body.length);
  out[0] = 1;
  out.set(body, 1);
  return out;
};
function readyHost() {
  const events = [];
  const s = new NetSession({ role: "make", nick: "H", max: 4, compat: "c", purpose: "raid", rejoinGame: true, sink: { event: (k, a, b) => events.push([k, a, b]), deliver() {}, change() {} }, makePeer: () => ({}) });
  clearInterval(s.timer);
  s.helper = { rejoin: true };
  s.start();
  let id = 0;
  const link = () => {
    const sent = [];
    const l = { id: ++id, pc: { close() {} }, dc: { readyState: "open", send: (b) => sent.push(b[0]), close() {} }, slot: -1, ready: false, state: "connecting", created: 0, lastSeen: 0, pair: Promise.resolve({ local: "host", remote: "host", host: true, lan: true, rttMs: 3 }), sent };
    l.done = new Promise((resolve, reject) => Object.assign(l, { resolve, reject }));
    l.done.then(() => (l.result = "joined"), (e) => (l.result = e.code));
    s.invites.set(l.id, l);
    return l;
  };
  return { s, events, link };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const ra = readyHost();
const l1 = ra.link();
await ra.s.onHostMessage(l1, helloOf({ rd: 1 }));
const afterHello = { state: l1.state, sent: l1.sent.join(","), count: ra.s.count, events: ra.events.length };
ra.s.onHostClose(l1);
await tick();
const afterClose = { count: ra.s.count, members: [...ra.s.members.keys()].join(","), events: ra.events.map((e) => e[0]).join(","), result: l1.result };
ok("새 유저(HELLO rd:1): WELCOME 만 보내고 자리 예약 · READY 전에 닫히면 자리·인원·JOIN·HOLD 없음", afterHello.state === "welcomed" && afterHello.sent === "2" && afterHello.count === 1 && afterHello.events === 1 && afterClose.count === 1 && afterClose.members === "0" && afterClose.events === "1" && afterClose.result === "failed", JSON.stringify({ afterHello, afterClose }));
const l2 = ra.link();
await ra.s.onHostMessage(l2, helloOf({ rd: 1 }));
const l3 = ra.link();
await ra.s.onHostMessage(l3, helloOf({ rd: 1 }));
const reserved = [l2.slot, l3.slot].join(",");
await ra.s.onHostMessage(l2, Uint8Array.of(5));
await tick();
const joined = { count: ra.s.count, slot: l2.slot, ready: l2.ready, key: Boolean(ra.s.members.get(l2.slot)?.key), join: ra.events.filter((e) => e[0] === 2).map((e) => `${e[1]}:${e[2]}`).join(","), result: l2.result, l3: l3.state };
const l4 = ra.link();
await ra.s.onHostMessage(l4, helloOf({ rd: 1 }));
const l5 = ra.link();
await ra.s.onHostMessage(l5, helloOf({ rd: 1 }));
await tick();
ok("READY 뒤에만 멤버·인원·JOIN(자리 열쇠 포함) · 예약 중인 자리는 다른 유저에게 주지 않음 · 예약 포함 가득 차면 REJECT(full)", reserved === "1,2" && joined.count === 2 && joined.slot === 1 && joined.ready && joined.key && joined.join === "1:2" && joined.result === "joined" && joined.l3 === "welcomed" && l4.slot === 3 && l5.result === "full", JSON.stringify({ reserved, joined, l4: l4.slot, l5: l5.result }));
const rb = readyHost();
const old = rb.link();
await rb.s.onHostMessage(old, helloOf());
const oldJoin = { state: old.state, count: rb.s.count, sent: old.sent.join(",") };
rb.s.onHostClose(old);
ok("rd 없는 HELLO(0.5.1 이하 유저): 이전처럼 바로 들어옴, 끊기면 자리 보관", oldJoin.state === "joined" && oldJoin.count === 2 && oldJoin.sent.startsWith("2") && rb.s.members.get(1)?.held === true, JSON.stringify(oldJoin));
for (const x of [ra.s, rb.s]) x.close();

// ── 기본 TURN(결정 169·171): 코드에 relay 후보 자리 · 접속 정보 받기·캐시·실패 대기 · 상태 표 "중계" ──
const relaySdp = [
  "a=ice-ufrag:abcd",
  "a=ice-pwd:0123456789abcdefghijklmn",
  `a=fingerprint:sha-256 ${Array.from({ length: 32 }, (_, i) => (i + 16).toString(16).toUpperCase()).join(":")}`,
  "a=setup:actpass",
  "a=candidate:1 1 udp 2122260223 0b6c3a2e-1111-2222-3333-444455556666.local 50000 typ host generation 0",
  "a=candidate:2 1 udp 2122262783 2400:cb00::7 50002 typ host generation 0",
  "a=candidate:3 1 udp 1686052607 198.51.100.10 61000 typ srflx raddr 0.0.0.0 rport 0 generation 0",
  "a=candidate:4 1 udp 1686052606 198.51.100.10 61001 typ srflx raddr 0.0.0.0 rport 0 generation 0",
  "a=candidate:5 1 udp 1686052605 198.51.100.10 61002 typ srflx raddr 0.0.0.0 rport 0 generation 0",
  "a=candidate:6 1 udp 8331263 203.0.113.50 40001 typ relay raddr 198.51.100.10 rport 61003 generation 0",
  "a=candidate:7 1 udp 41885439 203.0.113.50 40000 typ relay raddr 198.51.100.10 rport 61000 generation 0",
].join("\r\n");
const withRelay = encodeCode(relaySdp, "", { wan: true });
const relayBack = decodeCode(withRelay.code, "offer", { wan: true });
const relayLines = relayBack.sdp.split("\r\n").filter((l) => / typ relay/.test(l));
ok("코드: 공인 후보가 4개를 넘어도 relay 후보 2개 자리는 남김(우선순위 높은 것 먼저)", withRelay.public === 4 && relayLines.length === 2 && / 40000 typ relay/.test(relayLines[0]) && withRelay.code.length <= 400, JSON.stringify({ public: withRelay.public, relay: relayLines.length, len: withRelay.code.length }));

let clock = 1_000_000;
let reqs = 0;
let answerWith = () => ({ urls: ["turn:turn.example.test:3478?transport=udp", "turns:turn.example.test:443?transport=tcp", "turn:turn.example.test:9?transport=udp", "stun:x.example.test"], username: "user", credential: "pass", ttl: 3600 });
const source = (proof) => ({
  request: async () => {
    reqs++;
    const out = answerWith();
    if (out instanceof Error) throw out;
    return out;
  },
  proof: () => proof,
});
const relayPlan = new IcePlan({ manifestList: undefined, now: () => clock });
const noSource = await relayPlan.list(true);
relayPlan.setRelay(source(null));
const noProof = await relayPlan.list(true);
relayPlan.setRelay(source({ room: "123456", x: "abcdefghijk", rt: "t" }));
const offList = await relayPlan.list(false);
ok("기본 TURN: 발급 경로·열린 방 증명이 없거나 멀티 끔이면 요청 0 · STUN 2곳만", reqs === 0 && noSource.iceServers.length === 2 && noProof.iceServers.length === 2 && !noProof.relay && offList.iceServers.length === 0, `요청 ${reqs}`);
const r1 = await relayPlan.list(true);
const r2 = await relayPlan.list(true);
const turnEntry = r1.iceServers[2];
ok("기본 TURN: STUN 2곳 + 받은 TURN(turn·turns 주소만, 4개까지) · 15분 넘게 남으면 다시 요청하지 않음", reqs === 1 && r1.iceServers.length === 3 && turnEntry.username === "user" && turnEntry.urls.length === 3 && turnEntry.urls.every((u) => /^turns?:/.test(u)) && r2.relay.left === 3600000 && r1.relay.lead === 600000, JSON.stringify({ reqs, urls: turnEntry?.urls, lead: r1.relay?.lead }));
clock += 3600000 - 899999;
const r3 = await relayPlan.list(true);
ok("기본 TURN: 남은 수명이 15분보다 짧으면 새로 받음(새 연결·ICE 재시작용)", reqs === 2 && r3.relay.left === 3600000, `요청 ${reqs}`);
answerWith = () => new SignalError("cap", 503);
clock += 3600000;
const capped = await relayPlan.list(true);
const cappedAgain = await relayPlan.list(true);
ok("기본 TURN: 503(한도·키 없음·발급 실패) → STUN 만 · 5분 동안 다시 요청하지 않음", reqs === 3 && capped.iceServers.length === 2 && !capped.relay && cappedAgain.iceServers.length === 2, `요청 ${reqs}`);
answerWith = () => ({ urls: ["turn:turn.example.test:3478"], username: "user2", credential: "pass2", ttl: 120 });
clock += 300001;
const shortTtl = await relayPlan.list(true);
ok("기본 TURN: 5분 뒤 다시 요청 · 짧은 수명이면 갱신 시점 = 수명의 1/6", reqs === 4 && shortTtl.relay?.lead === 20000 && shortTtl.iceServers[2]?.username === "user2", JSON.stringify(shortTtl.relay));
answerWith = () => ({ urls: ["stun:only.example.test"], username: "u", credential: "c", ttl: 60 });
const badPlan = new IcePlan({ manifestList: undefined, now: () => clock });
badPlan.setRelay(source({ room: "123456" }));
const badRelay = await badPlan.list(true);
const gamePlan = new IcePlan({ manifestList: [{ urls: "stun:game.example.test" }], now: () => clock });
gamePlan.setRelay(source({ room: "123456" }));
const reqsBefore = reqs;
const gameList = await gamePlan.list(true);
ok("기본 TURN: turn 주소 없는 응답은 버림 · 게임이 iceServers 를 정하면 기본 TURN 요청 0", badRelay.iceServers.length === 2 && !badRelay.relay && reqs === reqsBefore && gameList.iceServers.length === 1 && !gameList.relay, `요청 ${reqs - reqsBefore}`);

const quiet = { event() {}, change() {}, deliver() {} };
const ts = new NetSession({ role: "make", nick: "H", max: 3, sink: quiet, makePeer: () => ({ close() {} }) });
ts.start();
ts.members.set(1, { nick: "G", lastSeen: 0, rtt: 30, turn: true });
ts.members.set(2, { nick: "G2", lastSeen: 0, rtt: 12 });
const wire = ts.wireMembers();
const tg = new NetSession({ role: "join", nick: "G", max: 3, sink: quiet });
tg.slot = 1;
tg.applyMembers(wire, null, true);
const view = tg.memberList();
const { connOf } = await import("../../src-bundle/src/js/core/net/board.js");
ok("상태 표: 방장이 중계 연결 표시(tu)를 보내고 유저 목록·연결 칸에 turn", wire[1].tu === 1 && wire[2].tu === undefined && view[1].turn === true && view[2].turn === false && connOf(view[1], { me: true, hostRow: false }).turn === true && connOf(view[2], { me: false, hostRow: false }).turn === undefined, JSON.stringify(wire));
ts.close();
tg.close();

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} 통과`);
process.exit(failed.length ? 1 : 0);
