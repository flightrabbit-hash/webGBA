import { core } from "../bridge.js";
import { SCREEN_H, SCREEN_W } from "../core/web-host.js";
import { GpuBridge, GPU_VERSION } from "../core/gpu-bridge.js";
import { DPAD_MODES, GBA_PRESET, MACRO_FRAMES_MAX, MACRO_GAP, MACRO_HOLD, MACRO_KEYS, MACRO_STEPS_MAX, normalizeMacro, resolveInput, ROLE_KEYS } from "../core/wgba-format.js";
import { pickText } from "../core/lang-text.js";
import { NetHost } from "../core/net/net-host.js";
import { lang, t } from "../shell/i18n.js";

export const FRAME_MS = (280896 / 16777216) * 1000;
const MAX_FRAMES_PER_TICK = 8;
const CATCH_UP_MS = 250;
const CATCH_UP_FRAMES = 15;
const FAST_BUDGET_PART = 0.8;
const FAST_BUDGET_MIN_MS = 4;
const FAST_BUDGET_MAX_MS = 14;
const FAST_SECOND_PART = 0.9;
const FAST_FILL_TARGET = 0.05;
const FAST_FILL_GAIN = 2;
const FAST_FILL_SPAN = 0.05;
const FAST_FILL_POLL_MS = 100;
const BGM_QUEUE = 8192;
const BGM_SPILL_FRAMES = 2;
const BGM_LIVE_FRAMES = 30;
const GRAIN_HOP = 512;
const GRAIN_CAP = 32768;
const GRAIN_ONSET = 0.02;
const GRAIN_WINDOW = Float32Array.from({ length: GRAIN_HOP * 2 }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * i) / GRAIN_HOP));
const SAVE_DELAY_MS = 1000;
const POINTER_BUTTONS = 7;
const POINTER_WHEEL_STEP = 40;
const AUDIO_STALL_MS = 2000;
const METER_SLOW_MS = 16.7;
const METER_LATE_MS = 25;
const METER_STALL_MS = 1000;
const METER_LOW_FPS = 55;
const CLOCK_WORKER = "let t=0;onmessage=(e)=>{clearInterval(t);t=e.data>0?setInterval(()=>postMessage(0),e.data):0};";

// iOS·Safari 의 Web Audio 는 기본이 ambient 라 무음 모드(벨소리 끔)에서 소리가 나지 않는다.
// Audio Session API(Safari 16.4+)가 있으면 소리를 낼 때 playback 으로 바꾼다. 없는 브라우저(Chrome·WebView2)는 그대로.
function setAudioSession(type) {
  const session = globalThis.navigator?.audioSession;
  if (!session || session.type === type) return;
  try {
    session.type = type;
  } catch {}
}

export function audioSessionType() {
  return globalThis.navigator?.audioSession?.type ?? "";
}

export const meterLimits = { slowMs: METER_SLOW_MS, lateMs: METER_LATE_MS, stallMs: METER_STALL_MS, lowFps: METER_LOW_FPS };

export const freshMeter = () => ({ run: 0, frames: 0, cost: 0, worst: 0, slow: 0, gapMax: 0, late: 0, stall: 0, fast: 0, fps: 0, fpsN: 0, fpsMin: Infinity, low: 0, zero: 0, statAt: 0, skip: true });

function sameBytes(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export const BUTTONS = ["A", "B", "SELECT", "START", "RIGHT", "LEFT", "UP", "DOWN", "R", "L"];

export { DPAD_MODES, MACRO_FRAMES_MAX, MACRO_GAP, MACRO_HOLD, MACRO_KEYS, MACRO_STEPS_MAX, normalizeMacro };

export const PAD_CODE_RE = /^Gamepad:(\d{1,2})$/;

export const gamepadName = (gp) => String(gp?.id ?? "").replace(/\s*\(.*$/, "").trim().slice(0, 40) || `#${(gp?.index ?? 0) + 1}`;

export function gamepadNote(gp, connected, t) {
  const name = gamepadName(gp);
  if (!connected) return t("pad.disconnected", { name });
  return t(gp.mapping === "standard" ? "pad.connected" : "pad.nonstandard", { name });
}

export const gamepadLog = (gp, connected) => `게임패드 ${connected ? "연결" : "끊김"} #${gp.index} ${gp.id} · mapping ${gp.mapping || "없음"} · 버튼 ${gp.buttons.length} · 축 ${gp.axes.length}`;

export const MACRO_PRESETS = 5;
export const MACRO_NAME_MAX = 12;

export function macroBook(input, saved) {
  if (saved && typeof saved === "object" && Array.isArray(saved.slots)) {
    const slots = Array.from({ length: MACRO_PRESETS }, (_, i) => {
      const p = saved.slots[i];
      return p && typeof p === "object" ? { name: [...String(p.name ?? "").trim()].slice(0, MACRO_NAME_MAX).join(""), steps: normalizeMacro(p.steps) ?? [] } : null;
    });
    const active = Number.isInteger(saved.active) && slots[saved.active] ? saved.active : -1;
    return { active, slots };
  }
  const fallback = normalizeMacro(input?.rs);
  const slots = Array.from({ length: MACRO_PRESETS }, () => null);
  if (fallback?.length) slots[0] = { name: "", steps: fallback };
  return { active: fallback?.length ? 0 : -1, slots };
}

export const macroOf = (book) => (book.active >= 0 ? (book.slots[book.active]?.steps ?? []) : []);

export function macroFor(input, saved) {
  return macroOf(macroBook(input, saved));
}

export function macroFrameCount(steps) {
  return steps.reduce((sum, step, i) => sum + step.hold + (i < steps.length - 1 ? step.gap : 0), 0);
}

export const DPAD_DEFAULT = "latest";
export const BGM1X_DEFAULT = true;

export const AUTO_FIRE_RATES = Object.freeze([1, 2, 3, 4, 6, 8, 12, 20, 30]);
export const AUTO_FIRE_ROLES = Object.freeze(["a", "b", "c", "d", "l", "r"]);
export const AUTO_FIRE_LEVEL = 5;

export const autoFireLevel = (value) => (Number.isInteger(value) && value >= 1 && value <= AUTO_FIRE_RATES.length ? value : AUTO_FIRE_LEVEL);

export const autoFireDown = (frames, rate) => Math.floor((frames * rate) / 30) % 2 === 0;

export function dpadFor(input, prefs) {
  if (!input?.dpad) return DPAD_MODES.includes(prefs?.dpadMode) ? prefs.dpadMode : DPAD_DEFAULT;
  const own = input.gameId ? prefs?.gameDpad?.[input.gameId] : undefined;
  return DPAD_MODES.includes(own) ? own : input.dpad;
}

export function gameDpadPatch(input, prefs, mode) {
  if (!input?.dpad || !input.gameId) return null;
  const gameDpad = { ...(prefs?.gameDpad ?? {}) };
  if (mode === input.dpad || !DPAD_MODES.includes(mode)) delete gameDpad[input.gameId];
  else gameDpad[input.gameId] = mode;
  return { gameDpad };
}

/** 설명서가 없는 게임(.gba·옛 .wgba·.wasm)과 preset gba 만 쓰는 게임의 버튼 목록 = GBA 10버튼(비트 = BUTTONS 순서). */
export const GBA_LAYOUT = Object.freeze(resolveInput(null));

export const GB_LAYOUT = Object.freeze({ ...resolveInput({ input: { preset: "none", buttons: GBA_PRESET.filter((b) => b.role !== "l" && b.role !== "r").map((b) => ({ ...b })) } }), system: "gb" });

/** GBA 버튼과 같은 role → 그 GBA 버튼 이름(사용자가 바꾼 GBA 키를 그 role 의 기본 키로). */
const ROLE_GBA = { a: "A", b: "B", select: "SELECT", start: "START", right: "RIGHT", left: "LEFT", up: "UP", down: "DOWN", r: "R", l: "L" };

const VK_CODES = { 8: "Backspace", 9: "Tab", 13: "Enter", 16: "ShiftLeft", 17: "ControlLeft", 18: "AltLeft", 27: "Escape", 32: "Space", 37: "ArrowLeft", 38: "ArrowUp", 39: "ArrowRight", 40: "ArrowDown", 46: "Delete" };
const KEY_CODES = { ArrowLeft: "ArrowLeft", ArrowUp: "ArrowUp", ArrowRight: "ArrowRight", ArrowDown: "ArrowDown", Enter: "Enter", " ": "Space", Backspace: "Backspace", Tab: "Tab", Escape: "Escape" };

export function codeOf(event) {
  if (event.code && event.code !== "Unidentified") return event.code;
  const vk = event.keyCode;
  if (VK_CODES[vk]) return VK_CODES[vk];
  if (vk >= 65 && vk <= 90) return `Key${String.fromCharCode(vk)}`;
  if (vk >= 48 && vk <= 57) return `Digit${vk - 48}`;
  if (vk >= 96 && vk <= 105) return `Numpad${vk - 96}`;
  return KEY_CODES[event.key] ?? "";
}

export const DEFAULT_KEYS = {
  A: ["KeyZ", "KeyK"],
  B: ["KeyX", "KeyJ"],
  SELECT: ["Backspace", "ShiftRight"],
  START: ["Enter", "NumpadEnter"],
  RIGHT: ["ArrowRight"],
  LEFT: ["ArrowLeft"],
  UP: ["ArrowUp"],
  DOWN: ["ArrowDown"],
  R: ["KeyS"],
  L: ["KeyA"],
  FAST: ["Space"],
  // C·D 는 설명서가 C·D 를 정의한 게임만 화면 버튼이 되고, 그 게임은 ROLE_KEYS 기본 키(C·I / V·U)를 쓴다.
  // 여기(앱 전체 키)의 C·D 는 설명서가 C·D 를 정의하지 않은 게임·게임 없음에서 키 설정 칸을 보이려는 자리라 기본이 빈 상태다(결정 102, 사용자 2026-11-01).
  C: [],
  D: [],
  RS: [],
  HOSTMENU: [],
};

/**
 * 버튼 목록(resolveInput) → 키 표 { 버튼 id: [code…], FAST: [code…] }.
 * gba 면 global(앱 전체 GBA 키 = 지금 그대로). 아니면 버튼마다 saved(이 게임의 사용자 배치) → 설명서 keys →
 * role 기본(GBA 와 같은 role 은 global 의 그 버튼 키, c·d·l2·r2 는 ROLE_KEYS). 한 키는 한 버튼에만(먼저 정한 쪽).
 */
export function layoutKeys(layout, global = DEFAULT_KEYS, saved = null) {
  const clone = (list) => (Array.isArray(list) ? list.filter((code) => typeof code === "string" && code) : []);
  if (layout.gba) {
    const out = {};
    for (const name of [...BUTTONS, "FAST", "RS", "HOSTMENU"]) out[name] = clone(global[name] ?? DEFAULT_KEYS[name]);
    return out;
  }
  const out = { FAST: clone(global.FAST ?? DEFAULT_KEYS.FAST), RS: clone(global.RS ?? DEFAULT_KEYS.RS), HOSTMENU: clone(global.HOSTMENU ?? DEFAULT_KEYS.HOSTMENU) };
  const taken = new Set([...out.FAST, ...out.RS, ...out.HOSTMENU]);
  const take = (list) => list.filter((code) => !taken.has(code) && taken.add(code));
  for (const b of layout.buttons) {
    const own = Array.isArray(saved?.[b.id]) ? saved[b.id] : b.keys;
    if (own) out[b.id] = take(clone(own));
  }
  for (const b of layout.buttons) {
    if (out[b.id]) continue;
    const gba = ROLE_GBA[b.role];
    out[b.id] = take(clone(gba ? (global[gba] ?? DEFAULT_KEYS[gba]) : ROLE_KEYS[b.role]));
  }
  return out;
}

/** 키 설정·조작법에 보일 버튼 이름: 설명서 label → touchLabel(pickText 순서) → GBA 버튼 이름 → id. */
export function buttonLabel(button, language = lang()) {
  const text = [pickText(button.label, language), pickText(button.touchLabel, language)].find((value) => value.trim());
  if (text) return text;
  return BUTTONS.includes(button.id) ? t(`key.${button.id}`) : button.id;
}

export const FACE_SLOTS = Object.freeze(["A", "B", "C", "D", "L", "R", "L3", "START", "SELECT"]);

/** 터치 자리(A·B·C·D·L·R·START·SELECT) → 그 자리 버튼의 설명서 touchLabel. 없는 자리는 빠짐(자리 이름 그대로). */
export function slotTexts(input, language = lang()) {
  const out = {};
  for (const b of input?.buttons ?? []) {
    const slot = typeof b.role === "string" ? b.role.toUpperCase() : "";
    const text = FACE_SLOTS.includes(slot) ? pickText(b.touchLabel, language).trim() : "";
    if (text) out[slot] = text;
  }
  return out;
}

/** RS 자리(MACRO_KEYS) → 그 자리 버튼의 이름(buttonLabel). */
export function slotNames(input, language = lang()) {
  const out = {};
  for (const b of input?.buttons ?? []) {
    const slot = typeof b.role === "string" ? b.role.toUpperCase() : "";
    if (MACRO_KEYS.includes(slot) && !out[slot]) out[slot] = buttonLabel(b, language);
  }
  return out;
}

const AXIS_RE = /^([+-]?)axis(\d)$/;

// 표준 배치가 아닌 패드(mapping "" — 안드로이드 · 파이어폭스 · 일부 블루투스)의 십자키 hat = axes[9] 한 축 8방향(-1 = 위부터 시계 방향 2/7 간격, 가운데 = 범위 밖).
export const HAT_AXIS = 9;
const HAT_STEPS = [["up"], ["up", "right"], ["right"], ["down", "right"], ["down"], ["down", "left"], ["left"], ["up", "left"]];

export function hatDirs(gp) {
  if (!gp || gp.mapping === "standard") return [];
  const value = gp.axes?.[HAT_AXIS];
  if (typeof value !== "number" || value < -1.05 || value > 1.05) return [];
  const step = Math.round(((value + 1) * 7) / 2);
  if (Math.abs(-1 + (step * 2) / 7 - value) > 0.08) return [];
  return HAT_STEPS[step] ?? [];
}

export const RUMBLE_MAX_MS = 5000;

// wmba 키 배치 버전(0.14.2 = 2, 새 피처폰 키패드). 옛 값이면 처음 wmba 를 열 때 한 번만 wmba 키 설정을 처음 값으로:
// 게임별 키 · 패드 배치(prefs.gameKeys 중 wmba 버튼 id 가 든 것) · 터치 직접 배치(prefs.padLayout 중 keypad 가 든 signature). GBA 등 다른 게임 설정은 그대로.
// 웹 0.14.3 피처폰 키패드 직접 배치(signature 에 phone — "keypad,phone" · "dir,keypad,phone")는 새 키패드로 만든 값이라 남긴다
// (wmba 를 처음 열기 전에 "키패드" 집합으로 저장한 배치가 첫 열기에 지워지지 않게).
export const WMBA_KEYS_VERSION = 2;
const WMBA_BUTTON_IDS = new Set(["OK", "CLR", "SOFT1", "SOFT2", "STAR", "HASH", ...Array.from({ length: 10 }, (_, i) => `N${i}`)]);
export const isWmbaInput = (input) => Boolean(input?.buttons?.some((b) => WMBA_BUTTON_IDS.has(b.id)));

/** 바꿀 prefs 조각 { patch, removed } 또는 null(이미 새 버전). removed = 지운 설정 수(0 이면 알림 없음). */
export function wmbaKeysReset(prefs) {
  if (prefs?.wmbaKeysVersion === WMBA_KEYS_VERSION) return null;
  const patch = { wmbaKeysVersion: WMBA_KEYS_VERSION };
  let removed = 0;
  const games = prefs?.gameKeys && typeof prefs.gameKeys === "object" ? prefs.gameKeys : null;
  if (games) {
    const keep = Object.entries(games).filter(([, own]) => !Object.keys(own ?? {}).some((id) => WMBA_BUTTON_IDS.has(id)));
    removed += Object.keys(games).length - keep.length;
    if (keep.length !== Object.keys(games).length) patch.gameKeys = Object.fromEntries(keep);
  }
  const layout = prefs?.padLayout && typeof prefs.padLayout === "object" ? prefs.padLayout : null;
  if (layout) {
    const keep = Object.entries(layout).filter(([sig]) => {
      const ids = sig.split(",");
      return !ids.includes("keypad") || ids.includes("phone");
    });
    removed += Object.keys(layout).length - keep.length;
    if (keep.length !== Object.keys(layout).length) patch.padLayout = Object.fromEntries(keep);
  }
  return { patch, removed };
}

/** 버튼의 게임패드 배치 → 판정 함수 하나(표준 매핑 버튼 번호, 축은 ±0.5 넘으면). */
function padTest(list) {
  const tests = list.map((p) => {
    if (typeof p === "number") return (gp) => Boolean(gp.buttons[p]?.pressed);
    const m = AXIS_RE.exec(p);
    if (!m) return () => false;
    const axis = Number(m[2]);
    return m[1] === "-" ? (gp) => (gp.axes[axis] ?? 0) < -0.5 : (gp) => (gp.axes[axis] ?? 0) > 0.5;
  });
  return (gp) => tests.some((test) => test(gp));
}

const WORKLET = `
class WebGbaOut extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(sampleRate * 2);
    this.r = 0; this.w = 0; this.n = 0;
    this.low = Infinity; this.seen = 0;
    this.base = 0.03; this.target = 0.03; this.calm = 0; this.dry = 0;
    this.prime = true; this.empty = false; this.g = 0; this.ll = 0; this.lr = 0; this.xr = 0; this.xn = 0;
    this.port.onmessage = (e) => {
      if (e.data === "clear") { this.r = 0; this.w = 0; this.n = 0; this.xn = 0; this.prime = true; return; }
      if (e.data === "fill") { this.port.postMessage({ fill: this.n / 2 / sampleRate, target: this.target, dry: this.dry }); return; }
      if (typeof e.data?.trim === "number") { this.cut(Math.floor(sampleRate * e.data.trim) * 2); return; }
      const s = e.data; const cap = this.buf.length;
      for (let i = 0; i < s.length; i++) { this.buf[this.w] = s[i]; this.w = (this.w + 1) % cap; }
      this.n += s.length;
      this.cut(Math.floor(sampleRate * 0.35) * 2);
    };
  }
  cut(keep) {
    if (this.n <= keep) return;
    if (!this.xn) { this.xr = this.r; this.xn = 64; }
    this.r = (this.r + this.n - keep) % this.buf.length;
    this.n = keep;
  }
  process(_, outputs) {
    const [l, r] = outputs[0]; const cap = this.buf.length;
    if (this.prime && this.n >= Math.floor(sampleRate * this.base) * 2) this.prime = false;
    for (let i = 0; i < l.length; i++) {
      if (!this.prime && this.n >= 2) {
        let a = this.buf[this.r], b = this.buf[this.r + 1];
        this.r = (this.r + 2) % cap; this.n -= 2;
        if (this.xn) { const k = this.xn / 64; a += (this.buf[this.xr] - a) * k; b += (this.buf[this.xr + 1] - b) * k; this.xr = (this.xr + 2) % cap; this.xn--; }
        if (this.g < 1) { this.g = Math.min(1, this.g + 1 / 64); a *= this.g; b *= this.g; }
        l[i] = this.ll = a; r[i] = this.lr = b;
        this.empty = false;
      } else {
        if (!this.prime && !this.empty) { this.empty = true; this.dry++; this.target = Math.min(0.15, this.target + 0.03); this.calm = 0; }
        this.g = 0; this.ll *= 0.94; this.lr *= 0.94; l[i] = this.ll; r[i] = this.lr;
      }
    }
    if (this.n < this.low) this.low = this.n;
    this.seen += l.length;
    if (this.seen >= sampleRate) {
      if (this.target > this.base && ++this.calm >= 20) { this.target = Math.max(this.base, this.target - 0.01); this.calm = 0; }
      const keep = Math.floor(sampleRate * this.target) * 2;
      if (!this.prime && this.low > keep + Math.floor(sampleRate * 0.03) * 2) this.cut(this.n - (this.low - keep));
      this.low = Infinity; this.seen = 0;
    }
    return true;
  }
}
registerProcessor("webgba-out", WebGbaOut);`;


export class Player {
  constructor({ canvas, onStatus, onStatusClear, onStats, onHalt, onChange, onNetWant, onNetChange, onNetNotice, onNetBoard, netNick, netEnabled, hiddenClock = false, meter = false }) {
    this.canvas = canvas;
    this.hiddenClock = hiddenClock;
    this.meter = meter ? freshMeter() : null;
    this.lastStateSize = 0;
    this.clock = null;
    this.clockOn = false;
    this.net = new NetHost({
      log: (level, text) => core.log(level === "warn" ? "WARN" : "INFO", `[멀티플레이] ${text}`),
      onWant: (request) => onNetWant?.(request),
      onChange: (snapshot) => {
        this.syncClock();
        this.syncHold();
        onNetChange?.(snapshot);
      },
      onNotice: (info) => onNetNotice?.(info),
      onBoard: () => onNetBoard?.(),
      nick: () => netNick?.() ?? "",
      enabled: () => netEnabled?.() ?? true,
    });
    globalThis.document?.addEventListener?.("visibilitychange", () => {
      if (this.meter) this.meter.skip = true;
      this.syncClock();
      this.syncAway();
      if (globalThis.document?.visibilityState === "hidden") this.flushSave();
    });
    globalThis.addEventListener?.("pagehide", () => this.flushSave({ final: true }));
    globalThis.addEventListener?.("beforeunload", () => this.flushSave({ final: true }));
    this.ctx = canvas.getContext("2d");
    this.image = this.ctx.createImageData(SCREEN_W, SCREEN_H);
    this.onStatus = onStatus ?? (() => {});
    this.onStatusClear = onStatusClear ?? (() => {});
    this.onStats = onStats ?? (() => {});
    this.onHalt = onHalt ?? (() => {});
    // ② 자체 JS 게임의 상태가 바뀜(퀵슬롯을 쓸 수 있게 됨·멈춤 등) → 화면이 버튼을 다시 그린다
    this.onChange = onChange ?? (() => {});
    this.onPaint = null;
    this.padNow = 0;
    this.host = null;
    this.saveId = "";
    this.game = "";
    this.saveBase = null;
    this.saveFailNote = "";
    this.running = false;
    this.paused = false;
    this.netHold = false;
    this.fast = false;
    this.fastHeld = false;
    this.fastScale = 4;
    this.fastMute = false;
    this.bgm1x = BGM1X_DEFAULT;
    this.bgmSent = 0;
    this.bgmLive = 0;
    this.grain = null;
    this.bgmQ = { buf: new Float32Array(BGM_QUEUE * 2), n: 0 };
    this.dpadMode = DPAD_DEFAULT;
    this.held = 0;
    this.down = new Map();
    this.pressed = 0;
    this.dropped = 0;
    this.released = 0;
    this.sent = 0;
    this.autoFire = { on: false, level: AUTO_FIRE_LEVEL };
    this.fireMask = 0;
    this.fireHeld = 0;
    this.fireStart = new Map();
    this.frameNo = 0;
    this.padPrev = 0;
    this.stamp = 0;
    this.dirStamp = {};
    this.keymap = new Map();
    this.layout = GBA_LAYOUT;
    this.bitOf = new Map();
    this.padMap = [];
    this.padLists = [];
    this.padMute = false;
    this.rsPads = [];
    this.rsPadDown = false;
    this.fastPads = [];
    this.fastPad = false;
    this.menuPads = [];
    this.menuPadDown = false;
    this.onMenu = null;
    this.rumbleOn = true;
    this.macro = [];
    this.macroMasks = [];
    this.macroPlay = null;
    this.macroOut = 0;
    this.macroAcc = 0;
    this.dirs = { right: 0, left: 0, up: 0, down: 0 };
    this.dirMask = 0;
    this.dirBits = [];
    this.audio = null;
    this.squeeze = { at: 0, l: 0, r: 0, n: 0 };
    this.pace = { speed: 1, emu: 0, real: 0 };
    this.volume = 0.8;
    this.muted = false;
    this.saveTimer = 0;
    this.savePending = false;
    this.last = 0;
    this.acc = 0;
    this.vsync = 1000 / 60;
    this.frameCost = 0;
    this.skipCost = 0;
    this.frames = 0;
    this.statAt = 0;
    this.raf = 0;
    this.ptr = { x: -1, y: -1, buttons: 0, wheel: 0, block: false };
    this.tick = this.tick.bind(this);
    this.setLayout(GBA_LAYOUT, DEFAULT_KEYS);
    this.attachPointer();
  }

  get pointerOn() {
    return Boolean(this.host?.hasPointer) && this.running && !this.paused;
  }

  attachPointer() {
    const canvas = this.canvas;
    if (!canvas?.addEventListener) return;
    canvas.addEventListener("pointerdown", (event) => {
      if (!this.pointerOn) return;
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {}
      this.pointerMove(event);
    });
    canvas.addEventListener("pointermove", (event) => this.pointerMove(event));
    canvas.addEventListener("pointerup", (event) => this.pointerMove(event));
    canvas.addEventListener("pointercancel", () => this.pointerRelease());
    canvas.addEventListener("pointerleave", (event) => {
      if (!event.buttons) this.pointerSend(-1, -1, 0, 0);
    });
    canvas.addEventListener(
      "wheel",
      (event) => {
        if (!this.pointerOn) return;
        event.preventDefault();
        const dy = event.deltaMode === 0 ? event.deltaY : event.deltaY * POINTER_WHEEL_STEP;
        let notch = 0;
        if (Math.abs(dy) >= POINTER_WHEEL_STEP) {
          this.ptr.wheel = 0;
          notch = Math.sign(dy);
        } else {
          this.ptr.wheel += dy;
          if (Math.abs(this.ptr.wheel) >= POINTER_WHEEL_STEP) {
            notch = Math.sign(this.ptr.wheel);
            this.ptr.wheel = 0;
          }
        }
        if (notch) this.pointerSend(this.ptr.x, this.ptr.y, this.ptr.buttons, notch);
      },
      { passive: false },
    );
    canvas.addEventListener("contextmenu", (event) => {
      if (this.host?.pointerWanted) event.preventDefault();
    });
  }

  gamePoint(event) {
    const box = this.canvas.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) return [-1, -1];
    const w = this.image.width;
    const h = this.image.height;
    const x = Math.floor(((event.clientX - box.left) * w) / box.width);
    const y = Math.floor(((event.clientY - box.top) * h) / box.height);
    return x < 0 || y < 0 || x >= w || y >= h ? [-1, -1] : [x, y];
  }

  /** ① 화면 크기(설명서 screen)에 캔버스·그림을 맞춘다. 240×160 이면 그대로. */
  fitScreen(width = SCREEN_W, height = SCREEN_H) {
    if (this.image.width === width && this.image.height === height && this.canvas.width === width && this.canvas.height === height) return;
    this.canvas.width = width;
    this.canvas.height = height;
    this.image = this.ctx.createImageData(width, height);
  }

  pointerMove(event) {
    if (!this.pointerOn) return;
    if (!event.buttons) this.ptr.block = false;
    const [x, y] = this.gamePoint(event);
    this.pointerSend(x, y, this.ptr.block ? 0 : event.buttons & POINTER_BUTTONS, 0);
  }

  pointerSend(x, y, buttons, wheel) {
    if (!this.pointerOn) return;
    const p = this.ptr;
    if (p.x === x && p.y === y && p.buttons === buttons && !wheel) return;
    p.x = x;
    p.y = y;
    p.buttons = buttons;
    this.host.pointer(x, y, buttons, wheel);
  }

  pointerRelease() {
    const p = this.ptr;
    if (this.host?.hasPointer && (p.buttons || p.x >= 0)) this.host.pointer(-1, -1, 0, 0);
    p.block = p.block || p.buttons !== 0;
    p.x = -1;
    p.y = -1;
    p.buttons = 0;
    p.wheel = 0;
  }

  get active() {
    return Boolean(this.host);
  }

  /**
   * 게임의 버튼 목록(resolveInput 결과)으로 바꾼다: 버튼 id → 비트(① bit), role 로 방향 처리·게임패드 배치.
   * keys(layoutKeys 결과)를 주면 키 표도 같이. 설명서 없는 게임은 GBA_LAYOUT — 비트·게임패드가 예전과 같다.
   */
  setLayout(layout, keys = null) {
    this.layout = layout ?? GBA_LAYOUT;
    this.bitOf = new Map();
    this.padLists = [];
    const dirs = { right: 0, left: 0, up: 0, down: 0 };
    let fire = 0;
    for (const [index, b] of this.layout.buttons.entries()) {
      // ② 자체 JS 버튼은 bit 가 없다 — 목록 순서를 비트로 쓴다(script-host.js setInput 이 같은 순서로 code 를 찾음, 24개까지)
      const bit = Number.isInteger(b.bit) ? b.bit : b.code ? index : null;
      if (bit === null) continue;
      const mask = 1 << bit;
      this.bitOf.set(b.id, mask);
      if (b.role in dirs && !dirs[b.role]) dirs[b.role] = mask;
      if (AUTO_FIRE_ROLES.includes(b.role)) fire |= mask;
      if (b.pad?.length) this.padLists.push([mask, b.pad]);
    }
    this.fireMask = fire >>> 0;
    this.fireHeld = 0;
    this.dirs = dirs;
    this.dirMask = dirs.right | dirs.left | dirs.up | dirs.down;
    this.dirBits = [dirs.right, dirs.left, dirs.up, dirs.down].filter(Boolean);
    this.dirStamp = Object.fromEntries(this.dirBits.map((bit) => [bit, 0]));
    this.padPrev = 0;
    this.setKeys(keys ?? this.keys ?? {});
    this.resolveMacro();
    this.pushAutoFire();
  }

  setMacro(steps) {
    this.macro = normalizeMacro(steps) ?? [];
    this.resolveMacro();
  }

  resolveMacro() {
    const slot = new Map();
    for (const b of this.layout.buttons) {
      const mask = b.role ? this.bitOf.get(b.id) : 0;
      if (mask && !slot.has(b.role.toUpperCase())) slot.set(b.role.toUpperCase(), mask);
    }
    this.macroMasks = this.macro.map((step) => step.keys.reduce((mask, key) => mask | (slot.get(key) ?? 0), 0) >>> 0);
    this.macroStop();
  }

  get macroPlaying() {
    return Boolean(this.macroPlay);
  }

  macroPress() {
    if (!this.macro.length || !this.host || !this.running || this.paused) return false;
    this.macroPlay = { at: 0, held: true };
    this.macroAcc = 0;
    if (this.host.script) {
      this.macroStep();
      this.pushScript();
    }
    return true;
  }

  macroRelease() {
    if (this.macroPlay) this.macroPlay.held = false;
  }

  macroStop() {
    const was = Boolean(this.macroPlay) || this.macroOut !== 0;
    this.macroPlay = null;
    this.macroOut = 0;
    this.macroAcc = 0;
    if (was) this.pushScript();
  }

  macroStep() {
    const play = this.macroPlay;
    if (!play) return (this.macroOut = 0);
    let t = play.at++;
    const last = this.macro.length - 1;
    for (let i = 0; i <= last; i++) {
      const { hold, gap } = this.macro[i];
      if (t < hold) return (this.macroOut = this.macroMasks[i]);
      t -= hold;
      if (i === last) break;
      if (t < gap) return (this.macroOut = 0);
      t -= gap;
    }
    if (play.held) return (this.macroOut = this.macroMasks[last]);
    this.macroPlay = null;
    return (this.macroOut = 0);
  }

  withMacro(keys, macro) {
    if (!macro) return keys;
    return ((macro & this.dirMask ? keys & ~this.dirMask : keys) | macro) >>> 0;
  }

  padPressed(list) {
    if (!list.length || this.padMute) return false;
    for (const gp of navigator.getGamepads ? navigator.getGamepads() : []) if (gp && list.some((i) => gp.buttons[i]?.pressed)) return true;
    return false;
  }

  // 빨리 감기 · 메뉴 게임패드 버튼(키 설정 Gamepad:N). 메뉴는 멈춘 동안에도 읽는다(tick 맨 앞).
  menuPadTick() {
    if (!this.menuPads.length) return;
    const down = this.padPressed(this.menuPads);
    if (down === this.menuPadDown) return;
    this.menuPadDown = down;
    if (down) this.onMenu?.();
  }

  /** 게임패드 진동(Gamepad vibrationActuator — 크롬 · 엣지 · exe). strong · weak 0~1, ms. 진동한 패드 수. */
  rumble(strong, weak = strong, ms = 200) {
    if (!this.rumbleOn || this.padMute) return 0;
    const unit = (v) => Math.min(1, Math.max(0, Number(v) || 0));
    const duration = Math.min(RUMBLE_MAX_MS, Math.max(0, Math.round(Number(ms) || 0)));
    let count = 0;
    for (const gp of navigator.getGamepads ? navigator.getGamepads() : []) {
      const act = gp?.vibrationActuator;
      if (!act || typeof act.playEffect !== "function") continue;
      try {
        act.playEffect("dual-rumble", { duration, strongMagnitude: unit(strong), weakMagnitude: unit(weak) })?.catch?.(() => {});
        count++;
      } catch {}
    }
    return count;
  }

  rsPadTick() {
    const fast = this.padPressed(this.fastPads);
    if (fast !== this.fastPad) {
      this.fastPad = fast;
      this.pushScript();
    }
    if (!this.rsPads.length) return;
    const down = this.padPressed(this.rsPads);
    if (down === this.rsPadDown) return;
    this.rsPadDown = down;
    if (down) this.macroPress();
    else this.macroRelease();
  }

  setAutoFire({ on = false, level = AUTO_FIRE_LEVEL } = {}) {
    this.autoFire = { on: Boolean(on), level: autoFireLevel(level) };
    this.fireHeld = 0;
    this.pushAutoFire();
  }

  get fireRate() {
    return this.autoFire.on ? AUTO_FIRE_RATES[this.autoFire.level - 1] : 0;
  }

  pushAutoFire() {
    if (!this.host?.script || typeof this.host.setAutoFire !== "function") return;
    const indices = [];
    for (let i = 0; i < 32; i++) if (this.fireMask & (1 << i)) indices.push(i);
    this.host.setAutoFire(this.fireRate ? indices : [], this.fireRate);
  }

  // 가속 중 음소거 설정 — 토글 시에도 host(스크립트 게임)로 바로 전달.
  setFastMute(on) {
    this.fastMute = Boolean(on);
    this.pushScript();
  }

  setBgm1x(on) {
    this.bgm1x = Boolean(on);
  }

  fireKeys(keys) {
    const rate = this.fireRate;
    const mask = rate ? this.fireMask : 0;
    const held = (keys & mask) >>> 0;
    if (!held || this.host?.autoFireOff) {
      this.fireHeld = 0;
      return keys;
    }
    const fresh = held & ~this.fireHeld;
    this.fireHeld = held;
    let out = keys & ~mask;
    for (let bit = 1; bit && bit <= held; bit = (bit << 1) >>> 0) {
      if (!(held & bit)) continue;
      if (fresh & bit) this.fireStart.set(bit, this.frameNo);
      if (autoFireDown(this.frameNo - this.fireStart.get(bit), rate)) out |= bit;
    }
    return out >>> 0;
  }

  /**
   * keys = { 버튼 id: [code…], FAST · HOSTMENU · RS: [...] } — 지금 버튼 목록에 있는 id 만 쓴다. code = KeyboardEvent.code 또는 `Gamepad:N`(표준 배치 버튼 번호).
   * 사용자가 게임패드 버튼을 지정한 버튼은 그 번호(+ 기본 축)만, 아니면 기본 배치(role · 설명서 pad)에서 다른 자리가 가져간 번호를 뺀 것.
   */
  setKeys(keys) {
    this.keys = keys;
    this.keymap = new Map();
    const padsOf = (codes) => (codes ?? []).map((code) => PAD_CODE_RE.exec(code)).filter(Boolean).map((m) => Number(m[1]));
    const put = (codes, hit) => {
      for (const code of codes ?? []) if (!PAD_CODE_RE.test(code)) this.keymap.set(code, hit);
    };
    const own = new Map();
    for (const [id, mask] of this.bitOf) {
      put(keys[id], mask);
      const pads = padsOf(keys[id]);
      if (pads.length) own.set(mask, [...(own.get(mask) ?? []), ...pads]);
    }
    put(keys.FAST, "FAST");
    put(keys.HOSTMENU, "MENU");
    put(keys.RS, "RS");
    this.rsPads = padsOf(keys.RS);
    this.fastPads = padsOf(keys.FAST);
    this.menuPads = padsOf(keys.HOSTMENU);
    this.rsPadDown = false;
    this.fastPad = false;
    this.menuPadDown = false;
    const taken = new Set([...this.rsPads, ...this.fastPads, ...this.menuPads, ...[...own.values()].flat()]);
    const defaults = new Map(this.padLists);
    this.padMap = [...new Set(this.bitOf.values())]
      .map((mask) => {
        const list = defaults.get(mask) ?? [];
        return [mask, own.has(mask) ? [...own.get(mask), ...list.filter((p) => typeof p === "string")] : list.filter((p) => typeof p === "string" || !taken.has(p))];
      })
      .filter(([, list]) => list.length)
      .map(([mask, list]) => [mask, padTest(list)]);
    this.releaseAll();
  }

  padBits() {
    let bits = 0;
    if ((!this.padMap.length && !this.dirMask) || this.padMute) return 0;
    for (const gp of navigator.getGamepads ? navigator.getGamepads() : []) {
      if (!gp) continue;
      for (const dir of hatDirs(gp)) bits |= this.dirs[dir] ?? 0;
      for (const [mask, test] of this.padMap) if (!(bits & mask) && test(gp)) bits |= mask;
    }
    return bits;
  }

  setDpadMode(mode) {
    this.dpadMode = DPAD_MODES.includes(mode) ? mode : DPAD_DEFAULT;
  }

  isDown(code) {
    return this.down.has(code);
  }

  heldBits() {
    let bits = 0;
    let fast = false;
    for (const hit of this.down.values()) {
      if (hit === "FAST") fast = true;
      else if (hit !== "RS" && hit !== "MENU") bits |= hit;
    }
    this.fastHeld = fast;
    return bits;
  }

  // ② keyboard "raw" 게임은 실제 키보드(event 가 있음)를 그대로 넘긴다 — 빨리 감기 키만 호스트 몫, 터치·게임패드는 버튼으로.
  rawKey(code, event, down) {
    if (!event || !this.host?.script || !this.host.raw || ["FAST", "RS", "MENU"].includes(this.keymap.get(code))) return false;
    if (this.running && !this.paused) this.host.rawKey(event, down);
    return true;
  }

  keyDown(code, event = null) {
    if (this.rawKey(code, event, true)) return true;
    const hit = this.keymap.get(code);
    if (hit === undefined) return false;
    if (this.down.has(code)) return true;
    this.down.set(code, hit);
    if (hit === "MENU") {
      this.onMenu?.();
      return true;
    }
    if (hit === "RS") {
      this.macroPress();
      return true;
    }
    if (hit !== "FAST") this.macroStop();
    const before = this.held;
    this.held = this.heldBits();
    if (hit !== "FAST" && !(before & hit)) {
      if (this.released & this.sent & hit) this.dropped |= hit;
      this.pressed |= hit;
      if (hit & this.dirMask) this.dirStamp[hit] = ++this.stamp;
    }
    this.pushScript();
    return true;
  }

  keyUp(code, event = null) {
    if (this.rawKey(code, event, false)) return true;
    const hit = this.down.get(code);
    if (hit === undefined) return this.keymap.has(code);
    this.down.delete(code);
    if (hit === "MENU") return true;
    if (hit === "RS") {
      if (![...this.down.values()].includes("RS")) this.macroRelease();
      return true;
    }
    this.held = this.heldBits();
    if (hit !== "FAST" && !(this.held & hit)) this.released |= hit;
    this.pushScript();
    return true;
  }

  releaseAll() {
    this.macroRelease();
    this.down.clear();
    this.held = 0;
    this.fastHeld = false;
    this.fastPad = false;
    this.pressed = 0;
    this.dropped = 0;
    this.released = 0;
    this.pointerRelease();
    this.pushScript();
  }

  /** ② 자체 JS 게임: 지금 눌린 버튼(키·터치·게임패드, 방향 동시 누름 설정 적용)과 빨리 감기 배수를 틀에 바로 넘긴다. */
  pushScript() {
    const host = this.host;
    if (!host?.script || !this.running) return;
    host.setInput(this.paused ? 0 : this.withMacro(this.resolveDpad(this.held | this.padNow), this.macroOut));
    host.setSpeed(this.runSpeed);
    if (typeof host.setFastMute === "function") host.setFastMute(this.fastMute);
  }

  get runSpeed() {
    return this.net.locked ? 1 : this.speed;
  }

  syncAway() {
    this.net.setAway(Boolean(this.host) && (this.paused || (globalThis.document?.visibilityState === "hidden" && !this.clockOn)));
  }

  syncClock() {
    const want = this.hiddenClock && this.running && this.net.active && globalThis.document?.visibilityState === "hidden";
    if (want === this.clockOn) return;
    this.clockOn = want;
    if (want) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      if (!this.clock) {
        const url = URL.createObjectURL(new Blob([CLOCK_WORKER], { type: "text/javascript" }));
        this.clock = new Worker(url);
        URL.revokeObjectURL(url);
        this.clock.onmessage = () => this.clockTick();
      }
      this.last = performance.now();
      this.clock.postMessage(Math.floor(FRAME_MS));
    } else {
      this.clock?.postMessage(0);
      if (this.running) {
        cancelAnimationFrame(this.raf);
        this.last = performance.now();
        this.raf = requestAnimationFrame(this.tick);
      }
    }
    this.syncAway();
  }

  clockTick() {
    if (!this.clockOn || !this.running) return;
    if (this.host?.script) this.host.post({ type: "tick" });
    this.tick(performance.now());
  }

  notePad(bits) {
    const fresh = bits & ~this.padPrev & ~this.held & this.dirMask;
    for (const bit of this.dirBits) if (fresh & bit) this.dirStamp[bit] = ++this.stamp;
    this.padPrev = bits;
  }

  // 방향 동시 누름 처리(사용자 설정)는 role up·down·left·right 버튼에 건다(규격 5.5).
  resolveDpad(keys) {
    const dirs = this.dirMask;
    if (this.dpadMode === "both" || !(keys & dirs)) return keys;
    if (this.dpadMode === "opposite") {
      let out = keys;
      for (const [a, b] of [
        [this.dirs.right, this.dirs.left],
        [this.dirs.up, this.dirs.down],
      ]) {
        if (a && b && keys & a && keys & b) out &= ~(this.dirStamp[a] >= this.dirStamp[b] ? b : a);
      }
      return out;
    }
    let best = 0;
    for (const bit of this.dirBits) if (keys & bit && (!best || this.dirStamp[bit] > this.dirStamp[best])) best = bit;
    return (keys & ~dirs) | best;
  }

  frameKeys(padBits, first) {
    let keys = this.held | padBits;
    if (first) keys = (keys | this.pressed) & ~(this.dropped & ~padBits);
    return this.resolveDpad(keys);
  }

  // 사용자 동작(터치·키) 안에서 부르면 iOS 잠금도 풀린다. 만들기·resume 은 첫 await 앞(동작 안)에서 한다.
  async ensureAudio() {
    if (this.audio && (this.audio.stuck || this.audio.ac.state === "closed")) this.dropAudio();
    if (this.audio) {
      if (this.audio.ac.state !== "running") await this.wakeAudio(true);
      return this.audio;
    }
    let ac = null;
    try {
      this.syncAudioSession();
      ac = new AudioContext({ latencyHint: "interactive" });
      const waking = ac.state === "running" ? null : ac.resume().catch(() => {});
      const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
      await ac.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const node = new AudioWorkletNode(ac, "webgba-out", { outputChannelCount: [2] });
      const gain = ac.createGain();
      node.connect(gain).connect(ac.destination);
      const audio = { ac, node, gain, time: ac.currentTime, moved: performance.now(), woke: false, stuck: false, fill: -1, fillAt: 0 };
      this.audio = audio;
      node.port.addEventListener("message", (event) => {
        if (typeof event.data?.fill === "number") audio.fill = event.data.fill;
      });
      node.port.start();
      ac.addEventListener("statechange", () => this.onAudioState(audio));
      this.applyVolume();
      // ② 자체 JS 게임은 틀이 스스로 소리를 낸다(표본률을 받지 않음)
      if (this.host && !this.host.script) {
        this.host.setAudioRate(ac.sampleRate);
        node.port.postMessage("clear");
      }
      await waking;
      if (ac.state !== "running" && ac.state !== "closed") await ac.resume().catch(() => {});
    } catch (error) {
      core.log("WARN", `소리를 켜지 못했습니다: ${error}`);
      if (ac && !this.audio) ac.close().catch(() => {});
    }
    return this.audio;
  }

  // gesture: 사용자 동작 안에서 부를 때. 1표본 무음을 한 번 틀어 iOS 오디오 세션을 깨운다.
  wakeAudio(gesture = false) {
    const audio = this.audio;
    if (!audio || audio.stuck) return Promise.resolve();
    const { ac } = audio;
    if (ac.state === "running" || ac.state === "closed") return Promise.resolve();
    if (gesture) {
      if (!audio.woke) audio.moved = performance.now();
      audio.woke = true;
      try {
        const blip = ac.createBufferSource();
        blip.buffer = ac.createBuffer(1, 1, ac.sampleRate);
        blip.connect(ac.destination);
        blip.start(0);
      } catch {}
    }
    return ac.resume().catch(() => {});
  }

  onAudioState(audio) {
    const state = audio.ac.state;
    core.log("INFO", `소리 상태: ${state}`);
    if (audio !== this.audio) return;
    if (state === "running") {
      audio.woke = false;
      audio.moved = performance.now();
    } else if (state !== "closed" && globalThis.document?.visibilityState !== "hidden") {
      // iOS: 전화·다른 앱 소리 뒤 "interrupted"·"suspended" 가 된다. 동작 없이도 켜질 때가 있어 한 번 시도하고, 안 되면 다음 터치에서.
      this.wakeAudio(false);
    }
  }

  // 화면이 다시 보일 때(visibilitychange·pageshow) 부른다.
  resumeAudio() {
    if (this.audio) this.audio.moved = performance.now();
    return this.wakeAudio(false);
  }

  // iOS: running 인데 시계가 멈춰 소리가 없거나, 동작 안에서 깨웠는데도 2초 넘게 안 켜지면 다음 터치에서 새로 만든다.
  watchAudio(now, gap) {
    const audio = this.audio;
    if (!audio || audio.stuck) return;
    const { ac } = audio;
    const time = ac.currentTime;
    if (gap > 500 || (ac.state !== "running" && !audio.woke) || time !== audio.time) {
      audio.time = time;
      audio.moved = now;
    } else if (now - audio.moved > AUDIO_STALL_MS) {
      audio.stuck = true;
      core.log("WARN", `소리가 멈춰 다음 터치에서 다시 켭니다 (${ac.state})`);
    }
  }

  dropAudio() {
    const audio = this.audio;
    this.audio = null;
    if (!audio) return;
    try {
      audio.node.disconnect();
    } catch {}
    audio.ac.close().catch(() => {});
  }

  syncAudioSession() {
    setAudioSession(this.muted || this.volume <= 0 ? "ambient" : "playback");
  }

  applyVolume() {
    if (this.host?.script) this.host.setVolume(this.muted ? 0 : this.volume);
    if (!this.audio) return;
    this.audio.gain.gain.value = this.muted ? 0 : this.volume;
    this.syncAudioSession();
  }

  setVolume(volume) {
    this.volume = Math.max(0, Math.min(1, volume));
    this.applyVolume();
  }

  setMuted(muted) {
    this.muted = muted;
    this.applyVolume();
  }

  async start({ host, saveId, game, net = null }) {
    await this.stop();
    this.host = host;
    host.onRumble = (strong, weak, ms) => this.rumble(strong / 255, weak / 255, ms);
    this.net.attach(host, net ?? {});
    this.saveId = saveId;
    this.game = game;
    this.saveBase = host.saveData();
    host.takeSaveDirty();
    this.savePending = false;
    this.paused = false;
    this.ptr = { x: -1, y: -1, buttons: 0, wheel: 0, block: false };
    this.releaseAll();
    this.sent = 0;
    this.fireHeld = 0;
    this.padPrev = 0;
    this.padNow = 0;
    this.bgmSent = 0;
    this.bgmLive = 0;
    this.grain = null;
    this.bgmQ.n = 0;
    this.pace = { speed: 1, emu: 0, real: 0 };
    this.frameCost = 0;
    this.skipCost = 0;
    if (host.script) {
      this.pushAutoFire();
      // ② 자체 JS: 게임이 틀 안에서 스스로 그리고 소리를 낸다. 여기서는 입력·세이브·일시정지·소리 크기만.
      host.onHalt = (why) => {
        this.running = false;
        this.onHalt(why);
      };
      host.onStats = ({ fps }) => {
        this.onStats({ fps, speed: this.runSpeed });
        if (this.meter) this.noteFrameStats(fps);
      };
      host.onChange = () => this.onChange();
      host.setVolume(this.muted ? 0 : this.volume);
    } else {
      this.fitScreen(host.width ?? SCREEN_W, host.height ?? SCREEN_H);
      this.gpuStart(host);
      const audio = await this.ensureAudio();
      if (audio) {
        host.setAudioRate(audio.ac.sampleRate);
        audio.node.port.postMessage("clear");
      }
    }
    this.running = true;
    this.last = performance.now();
    this.acc = 0;
    this.frames = 0;
    this.statAt = this.last;
    if (this.meter) this.meter = freshMeter();
    this.raf = requestAnimationFrame(this.tick);
    this.pushScript();
    this.syncAway();
  }

  async stop() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.running = false;
    this.macroStop();
    this.net.detach();
    this.syncClock();
    if (this.host?.script) await this.host.flush();
    if (this.host) await this.flushSave({ final: true });
    this.gpuStop();
    this.host?.dispose?.();
    this.host = null;
    this.ptr = { x: -1, y: -1, buttons: 0, wheel: 0, block: false };
    this.saveId = "";
    this.game = "";
    this.saveBase = null;
    this.audio?.node.port.postMessage("clear");
  }

  setPaused(paused) {
    if (!this.host) return;
    this.paused = paused;
    this.pressed = 0;
    this.dropped = 0;
    this.released = 0;
    this.macroStop();
    this.pointerRelease();
    if (paused) this.audio?.node.port.postMessage("clear");
    this.last = performance.now();
    this.acc = 0;
    this.syncAway();
    if (this.host.script) {
      // 틀은 requestAnimationFrame 을 붙잡고 소리를 멈춘다(게임이 pause 이벤트를 무시해도 화면·소리가 선다)
      if (paused) this.host.setInput(0);
      this.host.setPaused(paused || this.netHold);
      this.pushScript();
    }
    if (paused && this.savePending) this.flushSave();
  }

  syncHold() {
    const on = this.net.holding;
    if (on === this.netHold) return;
    this.netHold = on;
    if (!this.host) return;
    this.last = performance.now();
    this.acc = 0;
    if (on) this.audio?.node.port.postMessage("clear");
    if (this.host.script) {
      if (on) this.host.setInput(0);
      this.host.setPaused(this.paused || on);
      this.pushScript();
    }
  }

  setFast(fast) {
    this.fast = fast;
    this.pushScript();
  }

  get speed() {
    return this.fast || this.fastHeld || this.fastPad ? this.fastScale : 1;
  }

  audioFactor(speed) {
    const pace = this.pace;
    if (pace.speed !== speed) {
      pace.speed = speed;
      pace.emu = speed * FRAME_MS * 2;
      pace.real = FRAME_MS * 2;
      this.squeeze = { at: 0, l: 0, r: 0, n: 0 };
      this.grain = null;
      this.audio?.node.port.postMessage({ trim: 0.04 });
      if (this.audio) this.audio.fill = -1;
    }
    if (speed <= 1) return 1;
    const live = pace.emu / Math.max(pace.real, 1);
    return live >= speed * 0.94 ? speed : Math.max(1, Math.min(speed, live));
  }

  fillAdjust(factor, now) {
    const audio = this.audio;
    if (!audio) return factor;
    if (now - audio.fillAt >= FAST_FILL_POLL_MS) {
      audio.fillAt = now;
      audio.node.port.postMessage("fill");
    }
    if (audio.fill < 0) return factor;
    const shift = Math.max(-FAST_FILL_SPAN, Math.min(FAST_FILL_SPAN, (audio.fill - FAST_FILL_TARGET) * FAST_FILL_GAIN));
    return factor * (1 + shift);
  }

  notePace(ran, dt) {
    const pace = this.pace;
    pace.emu = pace.emu * 0.92 + ran * FRAME_MS;
    pace.real = pace.real * 0.92 + dt;
  }

  bgmPace(factor) {
    const host = this.host;
    const want = this.bgm1x && this.audio && host?.canBgm ? Math.max(1, factor) : 0;
    if (host?.canBgm) host.setBgmPace(want);
    if (!want && this.bgmSent) this.spillBgm(true);
    if (!want) this.bgmLive = 0;
    this.bgmSent = want;
    return want > 0;
  }

  takeBgm(samples) {
    this.bgmLive = samples ? BGM_LIVE_FRAMES : Math.max(0, this.bgmLive - 1);
    if (!samples) return;
    const q = this.bgmQ;
    const pairs = samples.length >> 1;
    const drop = Math.min(q.n, Math.max(0, q.n + pairs - BGM_QUEUE));
    if (drop) {
      q.buf.copyWithin(0, drop * 2, q.n * 2);
      q.n -= drop;
    }
    const take = Math.min(pairs, BGM_QUEUE - q.n);
    q.buf.set(samples.subarray(samples.length - take * 2), q.n * 2);
    q.n += take;
  }

  mixBgm(out, o) {
    const q = this.bgmQ;
    const n = Math.min(o >> 1, q.n);
    if (!n) return;
    for (let i = 0; i < n * 2; i++) out[i] += q.buf[i];
    q.buf.copyWithin(0, n * 2, q.n * 2);
    q.n -= n;
  }

  spillBgm(all) {
    const q = this.bgmQ;
    if (!q.n) return;
    if (!this.audio) {
      q.n = 0;
      return;
    }
    const frame = Math.ceil((this.audio.ac.sampleRate * FRAME_MS) / 1000);
    const over = all ? q.n : q.n > frame * BGM_SPILL_FRAMES ? q.n - frame : 0;
    if (!over) return;
    const out = q.buf.slice(0, over * 2);
    q.buf.copyWithin(0, over * 2, q.n * 2);
    q.n -= over;
    this.audio.node.port.postMessage(out, [out.buffer]);
  }

  squeezeKeep(samples, factor) {
    const H = GRAIN_HOP;
    const W = H * 2;
    const step = H * factor;
    let g = this.grain;
    if (!g) g = this.grain = { buf: new Float32Array(GRAIN_CAP * 2), n: 0, src: 0, acc: new Float32Array(W * 2), debt: 0, last: -1 };
    const pairs = Math.min(samples.length >> 1, GRAIN_CAP);
    if (g.n + pairs > GRAIN_CAP) this.grainShift(g, g.n + pairs - GRAIN_CAP);
    g.buf.set(samples.subarray(samples.length - pairs * 2), g.n * 2);
    g.n += pairs;
    const out = new Float32Array((Math.ceil(g.n / H) + 1) * H * 2);
    let o = 0;
    for (;;) {
      const s0 = Math.floor(g.src);
      if (s0 + Math.max(W, Math.ceil(step + H) + H) > g.n) break;
      for (let j = 0; j < W; j++) {
        const w = GRAIN_WINDOW[j];
        g.acc[j * 2] += g.buf[(s0 + j) * 2] * w;
        g.acc[j * 2 + 1] += g.buf[(s0 + j) * 2 + 1] * w;
      }
      out.set(g.acc.subarray(0, H * 2), o);
      o += H * 2;
      g.acc.copyWithin(0, H * 2);
      g.acc.fill(0, H * 2);
      const pay = Math.min(g.debt, H);
      let next = g.src + step + pay;
      g.debt -= pay;
      const p = g.debt < step * 4 ? this.grainOnset(g, Math.max(s0 + H, g.last + 64), Math.floor(next) + H) : -1;
      if (p >= 0) {
        const snap = Math.max(g.src + H, p - H);
        if (snap < next) {
          g.debt += next - snap;
          next = snap;
        }
        g.last = p;
      }
      g.src = next;
    }
    this.grainShift(g, Math.floor(g.src));
    return out.subarray(0, o);
  }

  grainShift(g, k) {
    if (k <= 0) return;
    k = Math.min(k, g.n);
    g.buf.copyWithin(0, k * 2, g.n * 2);
    g.n -= k;
    g.src = Math.max(0, g.src - k);
    g.last -= k;
  }

  grainOnset(g, from, to) {
    const peak = (a) => {
      let m = 0;
      for (let i = a * 2; i < (a + 64) * 2; i++) m = Math.max(m, Math.abs(g.buf[i]));
      return m;
    };
    let prev = from >= 64 ? peak(from - 64) : 0;
    for (let b = from; b + 64 <= Math.min(to, g.n); b += 64) {
      const m = peak(b);
      if (m > GRAIN_ONSET && m > prev * 4) return b;
      prev = m;
    }
    return -1;
  }

  playAudio(samples, factor) {
    const port = this.audio.node.port;
    if (factor <= 1) {
      if (this.bgmQ.n) this.mixBgm(samples, samples.length);
      port.postMessage(samples, [samples.buffer]);
      return;
    }
    if (this.fastMute) return;
    if (this.bgmLive > 0) {
      const kept = this.squeezeKeep(samples, factor);
      if (this.bgmQ.n) this.mixBgm(kept, kept.length);
      if (kept.length) port.postMessage(kept, [kept.buffer]);
      return;
    }
    this.grain = null;
    const s = this.squeeze;
    const out = new Float32Array(Math.ceil(samples.length / 2 / factor + 1) * 2);
    let o = 0;
    for (let i = 0; i < samples.length; i += 2) {
      s.l += samples[i];
      s.r += samples[i + 1];
      s.n++;
      s.at++;
      if (s.at >= factor) {
        out[o++] = s.l / s.n;
        out[o++] = s.r / s.n;
        s.at -= factor;
        s.l = 0;
        s.r = 0;
        s.n = 0;
      }
    }
    if (this.bgmQ.n) this.mixBgm(out, o);
    if (o) port.postMessage(out.subarray(0, o), [out.buffer]);
  }

  audioFill() {
    if (!this.audio) return Promise.resolve(null);
    const port = this.audio.node.port;
    return new Promise((resolve) => {
      let timer = 0;
      const on = (event) => {
        if (typeof event.data?.fill !== "number") return;
        done(event.data.fill);
      };
      const done = (value) => {
        port.removeEventListener("message", on);
        clearTimeout(timer);
        resolve(value);
      };
      timer = setTimeout(() => done(null), 500);
      port.addEventListener("message", on);
      port.start();
      port.postMessage("fill");
    });
  }

  tick(now) {
    if (!this.running) return;
    if (!this.clockOn) this.raf = requestAnimationFrame(this.tick);
    const gap = now - this.last;
    this.watchAudio(now, gap);
    const dt = Math.min(gap, this.runSpeed > 1 ? 100 : CATCH_UP_MS);
    this.last = now;
    const m = this.meter;
    this.menuPadTick();
    if (!this.running) return;
    if (this.paused || this.netHold) {
      if (m) m.skip = true;
      return;
    }
    if (m) this.noteGap(m, gap);
    if (this.host.script) {
      // ② 는 게임이 스스로 돈다 — 게임패드만 읽어 바뀐 버튼을 넘기고, 세이브가 오면 모아 쓴다(프레임 수는 틀이 셈)
      const padBits = this.padBits();
      if (padBits & ~this.padPrev) this.macroStop();
      this.notePad(padBits);
      this.padNow = padBits;
      this.rsPadTick();
      if (this.macroPlay) {
        this.macroAcc += dt * this.runSpeed;
        while (this.macroPlay && this.macroAcc >= FRAME_MS) {
          this.macroAcc -= FRAME_MS;
          this.macroStep();
        }
      }
      this.pushScript();
      if (this.host.takeSaveDirty()) this.queueSave();
      return;
    }
    if (gap > 2 && gap < 100) this.vsync += (gap - this.vsync) * (gap < this.vsync ? 0.5 : 0.02);
    const speed = this.runSpeed;
    this.acc += dt * speed;
    const padBits = this.padBits();
    if (padBits & ~this.padPrev) this.macroStop();
    this.notePad(padBits);
    this.rsPadTick();
    const fast = speed > 1;
    const most = fast ? MAX_FRAMES_PER_TICK : CATCH_UP_FRAMES;
    const squeeze = fast ? this.fillAdjust(this.audioFactor(speed), now) : this.audioFactor(speed);
    const bgm = this.bgmPace(fast && !this.fastMute ? squeeze : 1) && !(fast && this.fastMute);
    const budget = fast ? Math.min(FAST_BUDGET_MAX_MS, Math.max(FAST_BUDGET_MIN_MS, this.vsync * FAST_BUDGET_PART)) : 0;
    const tickStart = fast ? performance.now() : 0;
    const limit = (n) => (n === 1 ? Math.max(budget, this.vsync * FAST_SECOND_PART) : budget);
    let ran = 0;
    let owe = false;
    while (this.acc >= FRAME_MS && ran < most) {
      let frameStart = 0;
      if (fast) {
        frameStart = performance.now();
        if (ran && !owe && frameStart - tickStart + this.frameCost > limit(ran)) {
          this.acc = Math.min(this.acc, FRAME_MS);
          break;
        }
      }
      this.acc -= FRAME_MS;
      const input = this.frameKeys(padBits, ran === 0);
      if (ran === 0) {
        this.pressed = 0;
        this.dropped = 0;
        this.released = 0;
      }
      this.sent = input;
      this.net.beforeFrame();
      const begin = m ? performance.now() : 0;
      const more = !this.gpu && this.acc >= FRAME_MS && ran + 1 < most;
      const skip = more && (!fast || frameStart - tickStart + (this.skipCost || this.frameCost) + this.frameCost <= limit(ran + 1));
      let ok = false;
      let trap = null;
      try {
        ok = this.host.runFrame(this.withMacro(this.fireKeys(input), this.macroStep()), skip);
      } catch (error) {
        trap = error;
        this.host.halted = `${error?.name ?? "Error"}: ${error?.message ?? error}`;
      }
      if (!ok) {
        this.running = false;
        this.net.leave();
        this.onHalt(this.host.halted, trap);
        return;
      }
      this.frameNo++;
      if (this.gpu) this.gpuRun();
      this.net.afterFrame();
      ran++;
      const samples = this.host.audio();
      if (bgm) this.takeBgm(this.host.bgmAudio());
      if (samples && this.audio && !(fast && this.fastMute)) this.playAudio(samples, squeeze);
      if (bgm) this.spillBgm(false);
      if (this.host.takeSaveDirty()) this.queueSave();
      if (m) this.noteFrame(m, performance.now() - begin);
      if (fast) {
        const cost = performance.now() - frameStart;
        if (skip) this.skipCost = this.skipCost ? this.skipCost + (cost - this.skipCost) * 0.25 : cost;
        else this.frameCost = this.frameCost ? this.frameCost + (cost - this.frameCost) * 0.25 : cost;
      }
      owe = fast && skip;
    }
    this.notePace(ran, dt);
    if (this.acc > FRAME_MS * most) this.acc = 0;
    if (ran) {
      this.paint();
      this.frames += ran;
    }
    if (now - this.statAt >= 1000) {
      this.onStats({ fps: (this.frames * 1000) / (now - this.statAt), speed });
      this.frames = 0;
      this.statAt = now;
    }
  }

  noteGap(m, gap) {
    if (m.skip || this.clockOn) {
      m.skip = false;
      return;
    }
    m.run += gap;
    if (gap > m.gapMax) m.gapMax = gap;
    if (gap > METER_LATE_MS) m.late++;
    if (gap >= METER_STALL_MS && gap > m.stall) m.stall = gap;
    if (this.speed > 1 && !this.net.locked) m.fast += gap;
  }

  noteFrame(m, cost) {
    m.frames++;
    m.cost += cost;
    if (cost > m.worst) m.worst = cost;
    if (cost > METER_SLOW_MS) m.slow++;
  }

  noteFrameStats(fps) {
    const m = this.meter;
    m.statAt = performance.now();
    if (this.paused || this.netHold || globalThis.document?.visibilityState === "hidden") {
      m.zero = 0;
      return;
    }
    m.fps += fps;
    m.fpsN++;
    if (fps < m.fpsMin) m.fpsMin = fps;
    if (fps < METER_LOW_FPS) m.low++;
    m.zero = fps < 1 ? m.zero + 1 : 0;
  }

  takeMeter() {
    const m = this.meter;
    if (!m) return null;
    this.meter = { ...freshMeter(), statAt: m.statAt, zero: m.zero, skip: false };
    return m;
  }

  queueSave() {
    this.savePending = true;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flushSave(), SAVE_DELAY_MS);
  }

  async flushSave({ final = false } = {}) {
    clearTimeout(this.saveTimer);
    this.saveTimer = 0;
    if (this.saveWriting) {
      this.saveAgain = true;
      return this.saveWriting;
    }
    this.saveWriting = this.writeSave(final);
    try {
      await this.saveWriting;
    } finally {
      this.saveWriting = null;
    }
    if (this.saveAgain) {
      this.saveAgain = false;
      await this.flushSave({ final: true });
    }
  }

  async writeSave(final) {
    if (!this.host || !this.game || !(this.savePending || final)) return;
    const data = this.host.saveData();
    if (!data || !data.length || (!this.savePending && sameBytes(data, this.saveBase))) {
      this.savePending = false;
      return;
    }
    this.savePending = false;
    try {
      await core.saveWrite(this.game, data);
      this.saveBase = data;
      if (this.saveFailNote) this.onStatusClear(this.saveFailNote);
      this.saveFailNote = "";
    } catch (error) {
      this.savePending = true;
      this.saveFailNote = t("status.saveWriteFailed", { reason: String(error?.message ?? error) });
      this.onStatus(this.saveFailNote, "error");
    }
  }

  get canState() {
    return Boolean(this.host?.canState);
  }

  async saveState(slot) {
    if (!this.canState || this.net.locked) return false;
    // ② 는 틀에 물어 받는다(비동기) — 그 순간 틀 화면 사진을 this.image 로(웹 퀵슬롯 칸 그림)
    if (this.gpu) {
      this.host.ex.Web_GpuSync?.(1);
      this.gpuRun();
    }
    const bytes = this.host.script ? await this.host.stateSave() : this.host.stateSave();
    if (!bytes) return false;
    if (this.gpu) this.image = this.ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
    if (this.host?.script && this.host.thumb) this.image = this.host.thumb;
    this.lastStateSize = bytes.byteLength ?? bytes.length ?? 0;
    await core.storeWrite(this.saveId, slot, bytes);
    return true;
  }

  async loadState(slot) {
    if (!this.canState || this.net.locked) return false;
    const bytes = await core.storeRead(this.saveId, slot);
    this.lastStateSize = bytes.length;
    if (!bytes.length) return null;
    if (this.host.script) return this.host.stateLoad(bytes);
    const kept = this.host.saveData();
    const ok = this.host.stateLoad(bytes);
    if (ok) {
      if (kept && this.host.stateLoadedKind !== 2 && !sameBytes(kept, this.host.saveData())) this.host.putSaveData(kept);
      this.audio?.node.port.postMessage("clear");
      if (!this.gpu) this.paint();
    }
    return ok;
  }

  gpuStart(host) {
    this.gpuStop();
    if (!host?.canGpu || globalThis.localStorage?.getItem?.("webgba.gpu") === "0") return;
    const bridge = GpuBridge.create(host.width ?? SCREEN_W, host.height ?? SCREEN_H);
    if (!bridge) return;
    try {
      if (host.ex.Web_GpuStart(GPU_VERSION)) {
        this.gpu = bridge;
        this.gpuEx = host.ex;
        core.log("INFO", "[GPU] WebGL2");
        return;
      }
    } catch (error) {
      core.log("WARN", `[GPU] ${error?.message ?? error}`);
    }
    bridge.destroy();
  }

  gpuStop() {
    if (!this.gpu) return;
    try {
      if (this.host?.ex === this.gpuEx) this.host.ex.Web_GpuStop?.();
    } catch {}
    this.gpu.destroy();
    this.gpu = null;
    this.gpuEx = null;
  }

  gpuRun() {
    if (this.host.ex !== this.gpuEx) {
      this.gpuStart(this.host);
      if (!this.gpu) return;
    }
    try {
      this.gpu.run(this.host.ex);
    } catch (error) {
      core.log("WARN", `[GPU] ${error?.message ?? error}`);
      this.gpuStop();
    }
  }

  paint() {
    const overlay = this.gpu ? this.host.gpuOverlay : 2;
    if (this.gpu && overlay !== 2) this.ctx.drawImage(this.gpu.compose(overlay === 1 ? this.host.framebuffer() : null), 0, 0);
    else {
      this.image.data.set(this.host.framebuffer());
      this.ctx.putImageData(this.image, 0, 0);
    }
    this.onPaint?.();
  }

  async reset() {
    if (!this.host || this.net.locked) return false;
    if (this.host.script) await this.host.flush();
    await this.flushSave();
    const ok = await this.host.reset();
    this.net.resetGame();
    this.audio?.node.port.postMessage("clear");
    this.acc = 0;
    if (!ok) {
      this.running = false;
      this.onHalt(this.host.halted);
    }
    return ok;
  }
}
