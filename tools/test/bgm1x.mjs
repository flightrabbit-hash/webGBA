// 빨리 감기 중 BGM 1배속(설정 bgm1x) 시험 — 실제 player.js(tick · playAudio · bgmPace …) + 실제 web-host.js(WebHost)를 node 에서.
//   node tools/test/bgm1x.mjs                                   가짜 코어 시험(롬 없음)
//   node tools/test/bgm1x.mjs --demo <폴더>                     … + 가짜 코어 1배 · 4배 끔 · 4배 켬 소리(.wav)
//   node tools/test/bgm1x.mjs <코어.wasm|.wgba> <롬|embedded> <출력 폴더> [--seconds 10] [--frames 1500] [--press 120:B,…] [--songs N] [--wav]
//                                                               실제 게임: 1·2·4배 × 끔 · 켬, BGM 빠르기 · 끊김 · 녹음
//     --press 프레임:키(6프레임 누름) · --songs N = --frames 뒤 N번째 곡이 시작되는 프레임부터 잰다(래피드: 패치노트 → B → 오프닝 → 타이틀 = 2)
// 가짜 코어: 포트(Web_BgmPace 규약)와 같이 BGM 은 pace/256 게임 프레임에 한 번 진행하고 그 소리는 둘째 줄(Web_GetBgmBuffer/Count)로,
// 효과음은 게임 프레임마다 게임 소리로. 왼쪽 = BGM(40틱마다 소리), 오른쪽 = 효과음(30프레임마다 소리). Web_Bgm* 가 없는 코어도 같이.
// 화면 갱신은 60Hz 로 흉내 내고(now += 16.67ms), 워크릿은 가짜(실제 시간만큼 꺼내 씀 · 모자라면 끊김으로 셈 · "fill" 응답).
// 실제 게임(포트)은 BGM 플레이어의 clock(0x0300730C, MP2K 틱 = 4분음표의 1/24)을 실제 시간 1초마다 몇 틱 갔는지로 BGM 빠르기를 잰다.
import fs from "fs";
import path from "path";

globalThis.window ??= { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), location: { href: "" }, navigator: { userAgent: "node" } };
globalThis.document ??= { addEventListener() {}, removeEventListener() {}, documentElement: { style: { setProperty() {}, getPropertyValue: () => "" }, dataset: {} }, visibilityState: "visible", createElement: () => ({ getContext: () => ({ createImageData: () => ({}) }) }) };
globalThis.navigator ??= { userAgent: "node", maxTouchPoints: 0 };
const { Player, FRAME_MS } = await import("../../src-bundle/src/js/app/player.js");
const { bootHost, inspectModule, readEmbeddedRom, readRomPayload } = await import("../../src-bundle/src/js/core/web-host.js");
const { compileCode, readWgba } = await import("../../src-bundle/src/js/core/wgba-read.js");

const SR = 48000;
const TICK_MS = 1000 / 60;
const BEAT_TICKS = 40;
const SE_FRAMES = 30;
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, fallback) => {
  const at = args.indexOf(name);
  return at >= 0 && args[at + 1] && !args[at + 1].startsWith("--") ? args[at + 1] : fallback;
};
const VALUED = ["--seconds", "--frames", "--demo", "--press", "--songs"];
const plain = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && VALUED.includes(args[i - 1])));
const results = [];
let failed = 0;
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  if (!ok) failed++;
  console.log(`${ok ? "통과" : "실패"} ${name}${detail ? ` — ${detail}` : ""}`);
};

// 함수 셋(Web_Init · Web_RunFrame · Web_GetFramebuffer)과 memory 만 있는 wasm: bootHost 로 진짜 WebHost 를 얻은 뒤 ex 를 가짜로 바꾼다.
const TINY = Uint8Array.from([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  0x01, 0x0a, 0x02, 0x60, 0x00, 0x01, 0x7f, 0x60, 0x01, 0x7f, 0x01, 0x7f,
  0x03, 0x04, 0x03, 0x00, 0x01, 0x00,
  0x05, 0x03, 0x01, 0x00, 0x01,
  0x07, 0x39, 0x04,
  0x06, ...Buffer.from("memory"), 0x02, 0x00,
  0x08, ...Buffer.from("Web_Init"), 0x00, 0x00,
  0x0c, ...Buffer.from("Web_RunFrame"), 0x00, 0x01,
  0x12, ...Buffer.from("Web_GetFramebuffer"), 0x00, 0x02,
  0x0a, 0x10, 0x03, 0x04, 0x00, 0x41, 0x01, 0x0b, 0x04, 0x00, 0x41, 0x01, 0x0b, 0x04, 0x00, 0x41, 0x00, 0x0b,
]);

// 포트와 같은 규약의 가짜 코어(Web_* 내보내기 흉내). bgm = Web_Bgm* 가 있는지, tone = 들을 소리(사인파)로.
// mirror = mGBA 코어 방식(pace 256 이상이면 1배속에도 늘 대신 연주: 게임 프레임마다 실제 시간 몫(256/pace 프레임)의 BGM 줄)
function fakeExports({ bgm = true, tone = false, mirror = false } = {}) {
  const memory = new WebAssembly.Memory({ initial: 4 });
  const GAME_AT = 0;
  const BGM_AT = 4096 * 8;
  const FRAME_SAMPLES = SR / 59.7275;
  const st = { frac: 0, pace: 0, acc: 0, game: 0, music: 0, count: 0, bgmCount: 0, phaseB: 0, phaseS: 0, paces: [], mfrac: 0, ms: 0 };
  const f32 = () => new Float32Array(memory.buffer);
  const note = (music) => 330 * 2 ** ([0, 4, 7, 12, 7, 4, 0, -5][Math.floor(music / BEAT_TICKS) % 8] / 12);
  const fill = (buf, at, n, chan, music) => {
    for (let i = 0; i < n; i++) {
      if (tone) {
        if (chan === 0 && music % BEAT_TICKS < BEAT_TICKS - 8) {
          st.phaseB += (2 * Math.PI * note(music)) / SR;
          buf[at + i * 2] += 0.3 * Math.sin(st.phaseB);
          buf[at + i * 2 + 1] += 0.3 * Math.sin(st.phaseB);
        }
        if (chan === 1 && i < 1600) {
          st.phaseS += (2 * Math.PI * 1320) / SR;
          const v = 0.25 * Math.sin(st.phaseS) * (1 - i / 1600);
          buf[at + i * 2] += v;
          buf[at + i * 2 + 1] += v;
        }
      } else if (i < 64) buf[at + i * 2 + chan] = 1;
    }
  };
  const ex = {
    memory,
    Web_Init: () => 1,
    Web_GetFramebuffer: () => 0,
    Web_GetAudioBuffer: () => GAME_AT,
    Web_GetAudioCount: () => st.count,
    Web_RunFrame() {
      const want = SR / 59.7275 + st.frac;
      const n = Math.floor(want);
      st.frac = want - n;
      const buf = f32();
      buf.fill(0, GAME_AT / 4, GAME_AT / 4 + n * 2);
      let step = true;
      if (st.pace) {
        st.acc += 256;
        if (st.acc >= st.pace) st.acc -= st.pace;
        else step = false;
      }
      if (st.game % SE_FRAMES === 0) fill(buf, GAME_AT / 4, n, 1, 0);
      st.bgmCount = 0;
      if (mirror && st.pace) {
        const m = (n * 256) / st.pace + st.mfrac;
        const k = Math.floor(m);
        st.mfrac = m - k;
        const at = BGM_AT / 4;
        buf.fill(0, at, at + k * 2);
        for (let j = 0; j < k; j++) {
          const g = st.ms + j;
          const tick = Math.floor(g / FRAME_SAMPLES);
          if (tick % BEAT_TICKS === 0 && g - tick * FRAME_SAMPLES < 64) buf[at + j * 2] = 1;
        }
        st.ms += k;
        st.bgmCount = k;
      } else if (step) {
        const at = st.pace ? BGM_AT / 4 : GAME_AT / 4;
        if (st.pace) {
          buf.fill(0, at, at + n * 2);
          st.bgmCount = n;
        }
        if (tone || st.music % BEAT_TICKS === 0) fill(buf, at, n, 0, st.music);
        st.music++;
      }
      st.game++;
      st.count = n;
      return 1;
    },
  };
  if (bgm) {
    ex.Web_BgmPace = (pace) => {
      st.paces.push(pace);
      if (mirror) {
        st.pace = pace && pace < 256 ? 256 : pace;
        return;
      }
      if (pace <= 256) pace = 0;
      if (pace && !st.pace) st.acc = pace;
      st.pace = pace;
    };
    ex.Web_GetBgmBuffer = () => BGM_AT;
    ex.Web_GetBgmCount = () => st.bgmCount;
  }
  return { ex, st };
}

class FakeWorklet {
  constructor(player) {
    this.p = player;
    this.q = 0;
    this.chunks = [];
    this.total = 0;
    this.dry = 0;
    this.played = 0;
    this.warm = SR * 0.3;
  }
  postMessage(msg) {
    if (msg === "fill") {
      this.p.audio.fill = this.q / SR;
      return;
    }
    if (msg === "clear") {
      this.q = 0;
      return;
    }
    if (typeof msg?.trim === "number") {
      this.q = Math.min(this.q, Math.floor(SR * msg.trim));
      return;
    }
    if (msg instanceof Float32Array) {
      this.chunks.push(msg.slice());
      this.q = Math.min(this.q + msg.length / 2, SR * 0.35);
      this.total += msg.length / 2;
    }
  }
  consume(ms) {
    const need = (SR * ms) / 1000;
    if (this.played > this.warm && this.q < need) this.dry += need - this.q;
    this.q = Math.max(0, this.q - need);
    this.played += need;
  }
  stream() {
    const out = new Float32Array(this.chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of this.chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }
}

function rig(host, { speed, bgm1x, fastMute = false }) {
  const p = Object.create(Player.prototype);
  const port = new FakeWorklet(p);
  Object.assign(p, {
    running: true, clockOn: true, paused: false, netHold: false, host, gpu: false, meter: null,
    acc: 0, vsync: TICK_MS, frameCost: 0, skipCost: 0, frames: 0, statAt: 0, frameNo: 0, last: 0,
    pace: { speed: 1, emu: 0, real: 0 }, squeeze: { at: 0, l: 0, r: 0, n: 0 },
    fast: speed > 1, fastHeld: false, fastPad: false, fastScale: speed, fastMute,
    bgm1x, bgmSent: 0, bgmQ: { buf: new Float32Array(8192 * 2), n: 0 },
    pressed: 0, dropped: 0, released: 0, sent: 0, padPrev: 0, padNow: 0, macroPlay: null,
    net: { locked: false, beforeFrame() {}, afterFrame() {}, leave() {} },
    audio: { node: { port }, ac: { sampleRate: SR }, fill: -1, fillAt: 0 },
    onStats() {}, onHalt(why) { throw new Error(`멈춤 ${why}`); },
    watchAudio() {}, menuPadTick() {}, padBits: () => 0, notePad() {}, rsPadTick() {}, macroStop() {},
    frameKeys: () => 0, fireKeys: (k) => k, withMacro: (k) => k, macroStep: () => 0, paint() {}, queueSave() {},
  });
  return { p, port };
}

function simulate({ p, port }, seconds, now0 = 1000, each = null) {
  let now = now0;
  p.last = now - TICK_MS;
  const ticks = Math.round((seconds * 1000) / TICK_MS);
  for (let i = 0; i < ticks; i++) {
    now += TICK_MS;
    p.tick(now);
    port.consume(TICK_MS);
    each?.(now);
  }
  return now;
}

function onsets(stream, chan, from = 0) {
  const times = [];
  let on = false;
  let low = 0;
  for (let i = from * 2 + chan; i < stream.length; i += 2) {
    if (Math.abs(stream[i]) > 0.3) {
      if (!on) times.push((i - chan) / 2 / SR);
      on = true;
      low = 0;
    } else if (++low > SR * 0.03) on = false;
  }
  return times;
}

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
}

function period(times) {
  return median(times.slice(1).map((t, i) => t - times[i]));
}

function digest(stream) {
  let h = 0;
  for (let i = 0; i < stream.length; i++) h = (h * 31 + Math.round(stream[i] * 32767)) | 0;
  return `${stream.length}:${h >>> 0}`;
}

function writeWav(file, stream, { rate = SR, mono = false, seconds = Infinity, from = 0 } = {}) {
  const start = Math.min(stream.length / 2, Math.round(from * SR));
  const pairs = Math.min(stream.length / 2 - start, Math.round(seconds * SR));
  const step = SR / rate;
  const frames = Math.floor(pairs / step);
  const ch = mono ? 1 : 2;
  const buf = Buffer.alloc(44 + frames * ch * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + frames * ch * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(ch, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * ch * 2, 28);
  buf.writeUInt16LE(ch * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(frames * ch * 2, 40);
  const clip = (v) => Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
  for (let f = 0; f < frames; f++) {
    const a = Math.floor(f * step);
    let l = 0;
    let r = 0;
    const b = Math.max(a + 1, Math.floor((f + 1) * step));
    for (let k = a; k < b; k++) {
      l += stream[(start + k) * 2];
      r += stream[(start + k) * 2 + 1];
    }
    l /= b - a;
    r /= b - a;
    if (mono) buf.writeInt16LE(clip((l + r) / 2), 44 + f * 2);
    else {
      buf.writeInt16LE(clip(l), 44 + f * 4);
      buf.writeInt16LE(clip(r), 44 + f * 4 + 2);
    }
  }
  fs.writeFileSync(file, buf);
}

async function fakeHost(opts) {
  const module = await WebAssembly.compile(TINY);
  const { host } = await bootHost({ module, rom: null, save: null, log: () => {} });
  const fake = fakeExports(opts);
  host.ex = fake.ex;
  return { host, st: fake.st };
}

async function fakeRun({ speed, bgm1x, bgm = true, fastMute = false, seconds = 12, tone = false, mirror = false }) {
  const { host, st } = await fakeHost({ bgm, tone, mirror });
  const r = rig(host, { speed, bgm1x, fastMute });
  simulate(r, seconds);
  const stream = r.port.stream();
  const skip = Math.round(SR * 1);
  return {
    stream,
    st,
    bgm: period(onsets(stream, 0, skip)),
    se: period(onsets(stream, 1, skip)),
    dryMs: (r.port.dry / SR) * 1000,
    ratio: r.port.total / ((seconds * SR)),
    reached: st.game / (seconds * (1000 / FRAME_MS)),
  };
}

async function fakeSuite() {
  const beat = (BEAT_TICKS * FRAME_MS) / 1000;
  const se = (SE_FRAMES * FRAME_MS) / 1000;
  const near = (a, b) => Math.abs(a / b - 1) < 0.03;
  const rows = [];
  for (const speed of [1, 2, 4]) {
    for (const bgm1x of [false, true]) {
      const r = await fakeRun({ speed, bgm1x });
      const wantBgm = bgm1x ? beat : beat / speed;
      rows.push({ speed, bgm1x, bgm: r.bgm, se: r.se, dryMs: r.dryMs, ratio: r.ratio });
      check(`가짜 코어 ${speed}배 ${bgm1x ? "켬" : "끔"}: BGM 박자 ${r.bgm.toFixed(3)}s(기대 ${wantBgm.toFixed(3)}) · 효과음 ${r.se.toFixed(3)}s(기대 ${(se / speed).toFixed(3)}) · 끊김 ${r.dryMs.toFixed(0)}ms`,
        near(r.bgm, wantBgm) && near(r.se, se / speed) && r.dryMs < 20, `게임 ${r.reached.toFixed(2)}배 · 내보낸 표본/실제 시간 ${r.ratio.toFixed(3)}`);
    }
  }
  for (const speed of [1, 2, 4]) {
    const r = await fakeRun({ speed, bgm1x: true, mirror: true });
    check(`가짜 코어(mGBA 방식 · 1배속에도 대신 연주) ${speed}배 켬: BGM 박자 ${r.bgm.toFixed(3)}s(기대 ${beat.toFixed(3)}) · 효과음 ${r.se.toFixed(3)}s(기대 ${(se / speed).toFixed(3)}) · 끊김 ${r.dryMs.toFixed(0)}ms`,
      near(r.bgm, beat) && near(r.se, se / speed) && r.dryMs < 20 && r.st.paces.every((v) => v >= 256), `게임 ${r.reached.toFixed(2)}배 · 내보낸 표본/실제 시간 ${r.ratio.toFixed(3)}`);
  }
  // 효과음(가짜 1320Hz)의 음높이: BGM 이 따로 오는 4배 켬 = 그대로(1배와 같음), 끔 = 지금처럼 4배(빨리 감기로 줄임)
  const seHz = (stream, lo, hi) => {
    const N = 4096;
    const acc = new Float64Array(N / 2);
    for (let at = SR; at + N <= stream.length / 2; at += N / 2) {
      const re = new Float64Array(N);
      const im = new Float64Array(N);
      for (let i = 0; i < N; i++) re[i] = stream[(at + i) * 2] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
      fft(re, im);
      for (let k = 0; k < N / 2; k++) acc[k] += re[k] * re[k] + im[k] * im[k];
    }
    let best = 0;
    for (let k = Math.ceil((lo * N) / SR); k < Math.floor((hi * N) / SR); k++) if (acc[k] > acc[best]) best = k;
    return (best * SR) / N;
  };
  for (const mirror of [false, true]) {
    const onHz = seHz((await fakeRun({ speed: 4, bgm1x: true, tone: true, seconds: 8, mirror })).stream, 1000, 3000);
    const offHz = seHz((await fakeRun({ speed: 4, bgm1x: false, tone: true, seconds: 8, mirror })).stream, 4000, 8000);
    check(`효과음 음높이(${mirror ? "mGBA 방식" : "포트 방식"}, BGM 음과 겹치지 않는 대역에서): 4배 켬 ${onHz.toFixed(0)}Hz(기대 1320 — 음높이 그대로, 길이는 게임 빠르기) · 4배 끔 ${offHz.toFixed(0)}Hz(기대 5280 — 지금 그대로)`,
      Math.abs(onHz / 1320 - 1) < 0.03 && Math.abs(offHz / 5280 - 1) < 0.03);
  }
  // 아주 짧은 효과음(64표본 = 1.3ms 펄스, 30프레임마다)이 음높이를 지키며 줄일 때 하나도 빠지지 않음
  for (const mirror of [false, true]) {
    const r = await fakeRun({ speed: 4, bgm1x: true, mirror, seconds: 12 });
    const got = onsets(r.stream, 1, SR).length;
    const want = Math.floor(r.st.game / SE_FRAMES);
    const expect = (11 * 4 * 59.7275) / SE_FRAMES;
    check(`짧은 효과음 빠짐 없음(${mirror ? "mGBA 방식" : "포트 방식"} 4배 켬): 출력 ${got}번 · 기대 약 ${expect.toFixed(0)}번(1초 뒤 11초)`, Math.abs(got - expect) <= 2, `게임에서 낸 횟수 ${want}`);
  }
  const off = await fakeRun({ speed: 4, bgm1x: false, bgm: false });
  const on = await fakeRun({ speed: 4, bgm1x: true, bgm: false });
  check("Web_Bgm* 없는 코어(mGBA 코어 · 옛 포트): 켬 = 끔(소리 바이트까지 같음)", digest(off.stream) === digest(on.stream), `${digest(off.stream)} / ${digest(on.stream)}`);
  const one = await fakeRun({ speed: 1, bgm1x: true });
  const oneOff = await fakeRun({ speed: 1, bgm1x: false });
  check("1배속: 켬이면 Web_BgmPace(256)(포트 규약은 256 이하 = 게임과 같이) · 소리 = 끔과 같음", one.st.paces.length > 0 && one.st.paces.every((v) => v === 256) && digest(one.stream) === digest(oneOff.stream), `Web_BgmPace ${one.st.paces.length}번 모두 256`);
  const mute = await fakeRun({ speed: 4, bgm1x: true, fastMute: true, seconds: 3 });
  check("빨리 감기 중 소리 끄기 + BGM 1배속: 소리 없음 · BGM 분리 안 함(256)", mute.stream.length === 0 && mute.st.paces.every((v) => v === 256) && mute.st.pace === 0, `표본 ${mute.stream.length / 2} · 256 아닌 값 ${mute.st.paces.filter((v) => v !== 256).length}번`);

  const { host, st } = await fakeHost({ bgm: true });
  const r = rig(host, { speed: 4, bgm1x: true });
  let now = simulate(r, 3);
  r.p.fast = false;
  const before = st.paces.length;
  now = simulate(r, 3, now);
  const zero = st.paces.slice(before);
  check("빨리 감기 끝: 다음 틱부터 Web_BgmPace(256) · 대기 BGM 비움 · 다시 게임 소리 한 줄", zero.length > 0 && zero.every((v) => v === 256) && r.p.bgmQ.n === 0 && st.bgmCount === 0 && st.pace === 0, `끝난 뒤 ${zero.length}번 모두 256 · 대기 ${r.p.bgmQ.n}`);
  st.pace = 1024;
  now = simulate(r, 0.1, now);
  check("퀵슬롯 불러오기가 코어의 pace 를 되돌려도(1배속 중 1024) 다음 틱에 256(포트 = 게임과 같이)", st.pace === 0);
  const fastPaces = st.paces.slice(0, before);
  check("빨리 감기 중 Web_BgmPace 값 = 게임 소리를 줄이는 비율 × 256(배수 4 근처: 도달 배속 · 대기열 보정 ±5%)", fastPaces.length > 100 && fastPaces.every((v) => v >= 4 * 256 * 0.85 && v <= 4 * 256 * 1.05), `${fastPaces.length}번 · ${Math.min(...fastPaces)}~${Math.max(...fastPaces)} · 가운데 ${median(fastPaces)}`);
  r.p.setBgm1x(false);
  r.p.fast = true;
  const before2 = st.paces.length;
  simulate(r, 1, now);
  check("설정 끄면(setBgm1x(false)) 빨리 감기에도 Web_BgmPace(0)만 · 분리 없음", st.paces.slice(before2).every((v) => v === 0) && st.pace === 0);

  const h2 = await fakeHost({ bgm: true });
  check("web-host: canBgm · setBgmPace(배수 × 256 반올림, 1 = 256, 0 = 0) · bgmAudio(복사본)", (() => {
    const hh = h2.host;
    hh.setBgmPace(3.7);
    const a = h2.st.paces.at(-1) === Math.round(3.7 * 256);
    hh.setBgmPace(1);
    const b1 = h2.st.paces.at(-1) === 256;
    hh.setBgmPace(0);
    const b = b1 && h2.st.paces.at(-1) === 0;
    hh.setBgmPace(4);
    hh.ex.Web_RunFrame(0);
    const got = hh.bgmAudio();
    const c = got && got.length === hh.ex.Web_GetBgmCount() * 2 && got.buffer !== hh.ex.memory.buffer;
    return hh.canBgm && a && b && c;
  })());
  const h3 = await fakeHost({ bgm: false });
  check("web-host: Web_Bgm* 없으면 canBgm false · bgmAudio null · setBgmPace 무시", !h3.host.canBgm && h3.host.bgmAudio() === null && (h3.host.setBgmPace(4), true));
  check("inspectModule: canBgm(세 내보내기 모두 있을 때만)", inspectModule(await WebAssembly.compile(TINY)).canBgm === false);
  return rows;
}

async function demoWav(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const bgm1x of [false, true]) {
    const r = await fakeRun({ speed: 4, bgm1x, tone: true, seconds: 8 });
    writeWav(path.join(dir, `fake_4x_${bgm1x ? "on" : "off"}.wav`), r.stream, { from: 1, seconds: 6 });
  }
  const r1 = await fakeRun({ speed: 1, bgm1x: false, tone: true, seconds: 8 });
  writeWav(path.join(dir, "fake_1x.wav"), r1.stream, { from: 1, seconds: 6 });
  console.log(`가짜 코어 소리 → ${dir}`);
}

const CLOCK_AT = 0x0300730c;
const SONG_AT = 0x03007300;

// 들리는 소리(워크릿에 보낸 것)의 음높이 비 · 박자 비를 1배속 끔 녹음 대비로 잰다(포트 · mGBA 코어 공통).
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(ang * k);
        const s = Math.sin(ang * k);
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * c - im[b] * s;
        const ti = re[b] * s + im[b] * c;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
}

function corr(a, b) {
  const n = a.length;
  if (n < 8) return -1;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    sab += (a[i] - ma) * (b[i] - mb);
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
  }
  return sab / Math.sqrt(saa * sbb || 1);
}

// 들리는 소리 배율: 시험 녹음을 r배로 늘인(r배 느리고 낮게) 소리의 대역 세기 그림이 1배속 끔 녹음과 가장 잘 맞는 r
// (빠르기와 음높이를 함께 본다 — 빨리 감기로 줄인 소리는 둘 다 같은 배율). 두 녹음 모두 곡이 시작되는 프레임에서 시작한다.
const BANDS = 32;
const HOP = 960;
const WIN = 1024;

function bandFrames(stream, scale, seconds) {
  const len = Math.floor(seconds * SR);
  const pairs = stream.length / 2;
  const mono = new Float64Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / scale;
    const k = Math.floor(t);
    if (k + 1 >= pairs) break;
    const a = (stream[k * 2] + stream[k * 2 + 1]) / 2;
    const b = (stream[k * 2 + 2] + stream[k * 2 + 3]) / 2;
    mono[i] = a + (b - a) * (t - k);
  }
  const edges = Array.from({ length: BANDS + 1 }, (_, b) => 100 * (6000 / 100) ** (b / BANDS));
  const re = new Float64Array(WIN);
  const im = new Float64Array(WIN);
  const frames = [];
  for (let at = 0; at + WIN <= len; at += HOP) {
    for (let i = 0; i < WIN; i++) {
      re[i] = mono[at + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WIN));
      im[i] = 0;
    }
    fft(re, im);
    const row = new Float64Array(BANDS);
    for (let k = 1; k < WIN / 2; k++) {
      const f = (k * SR) / WIN;
      if (f < edges[0] || f >= edges[BANDS]) continue;
      const b = Math.min(BANDS - 1, Math.floor((BANDS * Math.log(f / 100)) / Math.log(6000 / 100)));
      row[b] += re[k] * re[k] + im[k] * im[k];
    }
    for (let b = 0; b < BANDS; b++) row[b] = Math.log(1e-9 + row[b]);
    frames.push(row);
  }
  return frames;
}

function frameScore(ref, test) {
  let best = -2;
  for (let o = -25; o <= 25; o++) {
    const a = [];
    const b = [];
    for (let t = 0; t < ref.length; t++) {
      const u = t + o;
      if (u < 0 || u >= test.length) continue;
      for (let k = 0; k < BANDS; k++) {
        a.push(ref[t][k]);
        b.push(test[u][k]);
      }
    }
    if (a.length < BANDS * 100) continue;
    best = Math.max(best, corr(a, b));
  }
  return best;
}

function heardRatio(refStream, stream) {
  const seconds = 7;
  const ref = bandFrames(refStream, 1, seconds);
  let bestR = 1;
  let best = -2;
  const tryR = (r) => {
    const s = frameScore(ref, bandFrames(stream, r, seconds));
    if (s > best) {
      best = s;
      bestR = r;
    }
  };
  for (let r = 0.8; r <= 4.61; r += 0.05) tryR(r);
  const c = bestR;
  for (let r = c - 0.05; r <= c + 0.051; r += 0.01) tryR(r);
  return { ratio: bestR, score: best };
}

async function realSuite(wasmPath, romArg, outDir) {
  const seconds = Number(opt("--seconds", 10));
  const startFrames = Number(opt("--frames", 1500));
  const wav = flag("--wav");
  const BITS = { A: 1, B: 2, SELECT: 4, START: 8, RIGHT: 16, LEFT: 32, UP: 64, DOWN: 128, R: 256, L: 512 };
  const presses = String(opt("--press", "")).split(",").filter(Boolean).map((s) => {
    const [at, key] = s.split(":");
    return { at: Number(at), bits: BITS[key] ?? 0 };
  });
  const wantSongs = Number(opt("--songs", 0));
  fs.mkdirSync(outDir, { recursive: true });
  const bytes = new Uint8Array(fs.readFileSync(wasmPath));
  const wgba = await readWgba(bytes).catch(() => null);
  const module = wgba ? await compileCode(wgba.code) : await WebAssembly.compile(bytes);
  const report = inspectModule(module);
  const embedded = romArg !== "embedded" ? null : wgba ? (wgba.romPayload ? await readRomPayload(wgba.romPayload, { verified: true }) : null) : await readEmbeddedRom(module);
  const rom = romArg === "embedded" ? (embedded?.rom ?? null) : new Uint8Array(fs.readFileSync(romArg));
  if (!rom && !(wgba?.manifest.rom?.required === false)) throw new Error("롬이 없습니다");
  console.log(`코어 ${path.basename(wasmPath)} · Web_Bgm* ${report.canBgm ? "있음" : "없음"}`);
  const rows = [];
  const streams = new Map();
  let mp2kGame = false;
  for (const speed of [1, 2, 4]) {
    for (const bgm1x of [false, true]) {
      const { host } = await bootHost({ module, rom, save: null, log: () => {} });
      host.setAudioRate(SR);
      const view = () => new DataView(host.ex.memory.buffer);
      const linear = () => {
        const v = view();
        if (v.byteLength < 0x03008000) return false;
        const si = v.getUint32(0x03007ff0, true);
        return si >= 0x03000000 && si < 0x03008000 && v.getUint32(si, true) === 0x68736d53;
      };
      const bgmState = () => {
        if (!host.ex.Web_BgmState) return null;
        const at = host.ex.Web_BgmState() >>> 0;
        return new Uint32Array(host.ex.memory.buffer, at, 4);
      };
      const songNow = () => (linear() ? view().getUint32(SONG_AT, true) : (bgmState()?.[1] ?? 0));
      const seen = new Set();
      for (let i = 0; i < startFrames + 12000; i++) {
        const key = presses.find((p) => i >= p.at && i < p.at + 6);
        host.runFrame(key ? key.bits : 0);
        host.audio();
        const song = wantSongs ? songNow() : 0;
        if (song) seen.add(song);
        if (i + 1 >= startFrames && seen.size >= wantSongs) break;
      }
      if (seen.size < wantSongs) throw new Error(`곡 ${wantSongs}번째를 못 만남(${seen.size})`);
      const port = linear();
      const st = bgmState();
      if (port || st?.[0]) mp2kGame = true;
      const marks = [];
      const r = rig(host, { speed, bgm1x });
      let bgmEnergy = 0;
      let gameEnergy = 0;
      const realBgm = host.bgmAudio.bind(host);
      host.bgmAudio = () => {
        const s = realBgm();
        if (s) for (let i = 0; i < s.length; i++) bgmEnergy += s[i] * s[i];
        return s;
      };
      const realAudio = host.audio.bind(host);
      host.audio = () => {
        const s = realAudio();
        if (s) for (let i = 0; i < s.length; i++) gameEnergy += s[i] * s[i];
        return s;
      };
      const t0 = Date.now();
      const frame0 = r.p.frameNo;
      simulate(r, seconds, 1000, (now) => {
        if (port) marks.push({ now, clock: view().getUint32(CLOCK_AT, true), song: view().getUint32(SONG_AT, true) });
        else if (st) marks.push({ now, clock: 0, song: bgmState()[1] });
      });
      const ms = Date.now() - t0;
      const stream = r.port.stream();
      streams.set(`${speed}${bgm1x}`, stream);
      let rate = NaN;
      const songs = new Set(marks.map((m) => m.song)).size;
      if (port && marks.length > 2) {
        const last = marks.at(-1);
        const seg = marks.filter((m) => m.song === last.song);
        const a = seg.find((m) => m.now - seg[0].now >= 1000) ?? seg[0];
        rate = ((last.clock - a.clock) * 1000) / Math.max(1, last.now - a.now);
      }
      const row = {
        speed, bgm1x, canBgm: host.canBgm, reached: (r.p.frameNo - frame0) / (seconds * (1000 / FRAME_MS)), ticksPerSec: rate, beatSec: 24 / rate, dryMs: (r.port.dry / SR) * 1000,
        ratio: r.port.total / (seconds * SR), bgmShare: bgmEnergy / Math.max(1e-9, bgmEnergy + gameEnergy), songs, ms, psg: st ? st[3] : 0,
        digest: digest(stream),
      };
      rows.push(row);
      console.log(`${speed}배 ${bgm1x ? "켬" : "끔"}: 게임 ${row.reached.toFixed(2)}배 · BGM ${port ? `${rate.toFixed(1)}틱/초 · 4분음표 ${(24 / rate).toFixed(3)}s` : "(clock 없음)"} · 끊김 ${row.dryMs.toFixed(0)}ms · 표본/실제 ${row.ratio.toFixed(3)} · 둘째 줄 몫 ${(row.bgmShare * 100).toFixed(0)}% · 곡 ${songs} · ${ms}ms`);
      if (wav && (!bgm1x || host.canBgm)) writeWav(path.join(outDir, `game_${speed}x_${bgm1x ? "on" : "off"}.wav`), stream, { from: 1, seconds: seconds - 1 });
    }
  }
  const ref = streams.get("1false");
  for (const r of rows) {
    const h = heardRatio(ref, streams.get(`${r.speed}${r.bgm1x}`));
    r.heard = h.ratio;
    r.match = h.score;
  }
  const base = rows.find((r) => r.speed === 1 && !r.bgm1x).ticksPerSec;
  for (const r of rows) r.vsBase = r.ticksPerSec / base;
  fs.writeFileSync(path.join(outDir, "bgm1x.json"), JSON.stringify({ core: path.basename(wasmPath), canBgm: report.canBgm, mp2k: mp2kGame, seconds, startFrames, rows }, null, 2));
  for (const r of rows) {
    const on = r.bgm1x && r.canBgm && mp2kGame;
    const want = on ? 1 : r.reached;
    const near = (v) => Math.abs(v / want - 1) < 0.08;
    const clockOk = Number.isNaN(r.vsBase) || Math.abs(r.vsBase / want - 1) < 0.05;
    check(`실제 게임 ${r.speed}배 ${r.bgm1x ? "켬" : "끔"}: 게임 ${r.reached.toFixed(2)}배 · 들리는 소리 배율(빠르기 · 음높이) ${r.heard.toFixed(2)}(맞음 ${r.match.toFixed(2)})${Number.isNaN(r.vsBase) ? "" : ` · clock 비 ${r.vsBase.toFixed(2)}`}(기대 ${want.toFixed(2)}) · 끊김 ${r.dryMs.toFixed(0)}ms · 곡 ${r.songs}`,
      near(r.heard) && clockOk && r.dryMs < 50 && r.songs <= 1);
  }
  if (!report.canBgm || !mp2kGame) {
    for (const speed of [1, 2, 4]) {
      const a = rows.find((r) => r.speed === speed && !r.bgm1x);
      const b = rows.find((r) => r.speed === speed && r.bgm1x);
      check(`${report.canBgm ? "MP2K 아닌 게임" : "Web_Bgm* 없는 빌드"} ${speed}배: 켬 = 끔(소리 바이트까지)`, a.digest === b.digest);
    }
  }
  return rows;
}

if (plain.length >= 3) {
  await realSuite(plain[0], plain[1], plain[2]);
} else {
  await fakeSuite();
  const demoDir = opt("--demo", null);
  if (demoDir) await demoWav(demoDir);
}
console.log(failed ? `실패 ${failed}건` : "모두 통과");
process.exit(failed ? 1 : 0);
