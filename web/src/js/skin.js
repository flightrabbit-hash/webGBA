import * as PX from "./pixel-ui.js";
import { FxOverlay } from "./fx/overlay.js";
import { faceOf, packColor, tapRipple, releaseGlint, stickArc, stickBack, TAP_LIGHT_TIME, GLINT_TIME } from "./fx/ui-fx.js";

const TOOL_ICONS = {
  btnOpen: () => "open",
  btnLibrary: () => "library",
  btnSaves: () => "saves",
  btnQuit: () => "exit",
  btnPause: () => "pause",
  btnShot: () => "camera",
  btnQuick: () => "quickslot",
  btnNet: () => "multiplayer",
  btnFast: (s) => (s.fast ? "fastForwardOn" : "fastForwardOff"),
  btnSound: (s) => (s.muted ? "soundOff" : "soundOn"),
  btnSettings: () => "settings",
  btnFilter: () => "filter",
  btnFull: (s) => (s.full ? "fullscreenExit" : "fullscreenEnter"),
  btnBack: () => "androidBack",
  btnAppMenu: () => "androidMenu",
};

const TOOL_DANGER = new Set(["btnQuit"]);

const KEY_PARTS = { A: "a", B: "b", C: "c", D: "d", L: "l", R: "r", L3: "l3", START: "start", SELECT: "select", RS: "rs", OK: "action", SOFT1: "soft", SOFT2: "soft", CLEAR: "clearKey", N1: "num", N2: "num", N3: "num", N4: "num", N5: "num", N6: "num", N7: "num", N8: "num", N9: "num", STAR: "num", N0: "num", HASH: "num", UP: "num", DOWN: "num", LEFT: "num", RIGHT: "num" };
const KEY_LABELS = { STAR: "*", HASH: "#", UP: "▲", DOWN: "▼", LEFT: "◀", RIGHT: "▶", SOFT1: "L", SOFT2: "R" };
export const KEY_TONES = [1, 2, 3];
const KEY_GROUPS = { UP: "kd", DOWN: "kd", LEFT: "kd", RIGHT: "kd", STAR: "kn", HASH: "kn" };
const keyGroup = (name) => KEY_GROUPS[name] ?? (/^N\d$/.test(name) ? "kn" : null);
const keyLabel = (name) => KEY_LABELS[name] ?? (/^N\d$/.test(name) ? name.slice(1) : name);
// 천지인 자판(글자 입력 상자 cheonjiin.js 와 같은 배치): * = 모드 바꾸기, # = 띄어쓰기
export const KEY_JAMO = { N1: "ㅣ", N2: "ㆍ", N3: "ㅡ", N4: "ㄱㅋ", N5: "ㄴㄹ", N6: "ㄷㅌ", N7: "ㅂㅍ", N8: "ㅅㅎ", N9: "ㅈㅊ", N0: "ㅇㅁ", STAR: "⇄", HASH: "␣" };
const STICK_NAMES = { RIGHT: "right", LEFT: "left", UP: "up", DOWN: "down" };
const LABEL_KEYS = new Set(["A", "B", "C", "D", "L", "R", "L3", "START", "SELECT"]);
// 12-14 UI 다듬기 대상 키(누름 면 한 단계 어둡게 · 누를 때 면 빛 · 뗄 때 가장자리 반짝임, 둥근 A · B · C · D 는 음영 1칸 더).
// 12-15: C · D · RS · 숫자 키패드(방향 키 포함) · CLR · OK · 소프트 키도 같은 규칙. 키패드 방향 키(UP 등)는 피처폰 키패드에서만 보임 → pressFx.
const REFINE_KEYS = new Set([
  "A", "B", "C", "D", "L", "R", "START", "SELECT", "RS", "SOFT1", "SOFT2", "OK", "CLEAR",
  "N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8", "N9", "STAR", "N0", "HASH", "UP", "DOWN", "LEFT", "RIGHT",
]);
// 스틱 받침(37칸) 가운데 칸 · 호 빛 반지름(지금 파란 호가 있는 테두리 안쪽 줄)
const STICK_MID = 18;
const STICK_RIM = 17;
const LABEL_FONT = "12px Galmuri11";
const LABEL_ALPHA = 128;

let lateLabels = null;
const lateTexts = new Set();

function waitLabelFont(text) {
  if (typeof document === "undefined" || !document.fonts?.load || lateTexts.has(text)) return;
  lateTexts.add(text);
  document.fonts.load(LABEL_FONT, text).then(
    () => {
      lateTexts.delete(text);
      if (document.fonts.check(LABEL_FONT, text)) lateLabels?.();
    },
    () => lateTexts.delete(text),
  );
}

function rasterLabel(text) {
  if (typeof document === "undefined") return null;
  if (!document.fonts?.check?.(LABEL_FONT, text)) {
    waitLabelFont(text);
    return null;
  }
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.font = LABEL_FONT;
  const width = Math.ceil(ctx.measureText(text).width) + 2;
  const height = 16;
  canvas.width = width;
  canvas.height = height;
  ctx.font = LABEL_FONT;
  ctx.textBaseline = "top";
  ctx.fillStyle = "#000";
  ctx.fillText(text, 1, 2);
  const data = ctx.getImageData(0, 0, width, height).data;
  const rows = [];
  for (let y = 0; y < height; y++) {
    let row = "";
    for (let x = 0; x < width; x++) row += data[(y * width + x) * 4 + 3] >= LABEL_ALPHA ? "#" : ".";
    rows.push(row);
  }
  return rows.some((row) => row.includes("#")) ? rows : null;
}

const MENU_ART = [
  "..............",
  ".############.",
  ".#WWWWWWWWWW#.",
  ".#LLLLLLLLLL#.",
  ".############.",
  "..............",
  ".############.",
  ".#WWWWWWWWWW#.",
  ".#LLLLLLLLLL#.",
  ".############.",
  "..............",
  ".############.",
  ".#WWWWWWWWWW#.",
  ".#LLLLLLLLLL#.",
  ".############.",
];
const MENU_ROLES = { "#": "iconOutline", W: "icW", L: "icL" };

function hexOf(value) {
  const text = String(value).trim();
  if (/^#[0-9a-f]{6}$/i.test(text)) return text.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(text)) return `#${[...text.slice(1)].map((c) => c + c).join("")}`.toLowerCase();
  const m = /rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)/i.exec(text);
  if (m) return `#${[m[1], m[2], m[3]].map((n) => Math.round(Number(n)).toString(16).padStart(2, "0")).join("")}`;
  return "";
}

function mix(a, b, t) {
  const x = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16));
  const y = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

// C·D 버튼 색(테마의 둘째 강조색): A·B(--accent)와 색상 계열이 다른 색을 테마마다 — 가능하면 그 테마 원래 색표에서
// (노드 오로라 주황, 모노카이 분홍, 솔라라이즈 주황, 드라큘라 초록). 커스텀은 정하지 않음 → pixel-ui 가 accent 를 색상환에서 돌려 만든다.
// 글자 색은 pixel-ui 가 면과 대비 3 이상으로 고른다.
const CD_COLORS = {
  midnight: "#ffa94d",
  dark: "#ff9d4d",
  nord: "#d08770",
  monokai: "#ff6188",
  solardark: "#cb4b16",
  dracula: "#50fa7b",
  forest: "#f78166",
  light: "#e8702a",
  sepia: "#2f7a6e",
  ragdoll: "#d07a45",
  solarized: "#cb4b16",
  contrast: "#b3001e",
};

const RS_TOKENS = ["--macro", "--run", "--on", "--global", "--danger"];
const RS_SATURATION_MIN = 0.18;

function hueOf(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (!d) return { h: 0, s: 0 };
  const l = (max + min) / 2;
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: d / (1 - Math.abs(2 * l - 1)) };
}

export function rsColor(read, others) {
  const taken = others.filter(Boolean).map(hueOf).filter((c) => c.s >= 0.15);
  const apart = (h) => Math.min(...taken.map((c) => Math.min(Math.abs(c.h - h), 360 - Math.abs(c.h - h))), 360);
  let best = null;
  for (const token of RS_TOKENS) {
    const face = read(token, "");
    if (!face) continue;
    const c = hueOf(face);
    if (c.s < RS_SATURATION_MIN) continue;
    const score = apart(c.h);
    if (!best || score > best.score) best = { token, face, score };
  }
  if (!best) return {};
  const inks = [`--ink-${best.token.slice(2)}`, "--bg-sunken", "--text"].map((name) => read(name, "")).filter(Boolean);
  return { rs: best.face, rsInk: inks.find((ink) => PX.contrastRatio(best.face, ink) >= UI_INK_MIN) ?? inks[0], rsToken: best.token };
}

export function baseColors() {
  const style = getComputedStyle(document.documentElement);
  const read = (name, fallback) => hexOf(style.getPropertyValue(name)) || fallback;
  const bg = read("--bg-sunken", "#070a14");
  const raised = read("--bg-raised", "#151d33");
  const text = read("--text", "#eef1f8");
  const accent = read("--accent", "#6c93ff");
  const line = read("--line-strong", "#3a4670");
  const light = document.documentElement.dataset.tone === "light";
  const themeId = document.documentElement.dataset.theme ?? "";
  const cd = Object.hasOwn(CD_COLORS, themeId) ? CD_COLORS[themeId] : undefined;
  const { rs, rsInk } = rsColor(read, [accent, cd]);
  return light
    ? { body: mix(bg, "#000000", 0.08), button: mix(raised, "#000000", 0.1), accent, ink: text, outline: mix(text, line, 0.35), cd, rs, rsInk }
    : { body: mix(bg, "#ffffff", 0.24), button: mix(raised, "#ffffff", 0.12), accent, ink: text, outline: mix(bg, "#000000", 0.6), cd, rs, rsInk };
}

const UI_INK_MIN = 4.5;
const ICON_LINE_MIN = 3;

function fromHue(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return `#${[r, g, b].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("")}`;
}

export function keyGroupFaces(faces, light) {
  const hues = faces.map(hueOf).filter((c) => c.s >= 0.15).map((c) => c.h);
  const out = [];
  for (let n = 0; n < 2; n++) {
    const sorted = [...hues].sort((a, b) => a - b);
    let best = { at: 0, size: 360 };
    if (sorted.length) {
      best = { at: sorted.at(-1), size: sorted[0] + 360 - sorted.at(-1) };
      for (let i = 1; i < sorted.length; i++) if (sorted[i] - sorted[i - 1] > best.size) best = { at: sorted[i - 1], size: sorted[i] - sorted[i - 1] };
    }
    const h = (best.at + best.size / 2) % 360;
    hues.push(h);
    out.push(fromHue(h, 0.62, light ? 0.36 : 0.62));
  }
  return out;
}

export function keyTones(palette, scheme) {
  const light = typeof document !== "undefined" && document.documentElement.dataset.tone === "light";
  const [ss, dir] = keyGroupFaces([palette.ab, palette.cd, palette.rs], light);
  const tint = (hue, t) => PX.mixColor(palette.sh, hue, t);
  if (scheme === 2) return { kd: dir, kn: tint(palette.ab, 0.5) };
  if (scheme === 3) return { kd: tint(dir, 0.45), kn: tint(ss, 0.4) };
  return { kd: tint(dir, 0.45), kn: tint(palette.ab, 0.28) };
}

function uiColors(p) {
  const style = getComputedStyle(document.documentElement);
  const read = (name) => hexOf(style.getPropertyValue(name));
  const tokens = (...names) => names.map(read).filter(Boolean);
  const inkOf = (face, list) => {
    const pick = list.find((ink) => PX.contrastRatio(face, ink) >= UI_INK_MIN);
    return pick ?? list.reduce((best, ink) => (PX.contrastRatio(face, ink) > PX.contrastRatio(face, best) ? ink : best), list[0] ?? p.outline);
  };
  const out = { "--px-ol": p.outline, "--px-drop": p.shadow, "--px-well": p.well };
  const iconLine = (ink) => (ink && PX.contrastRatio(ink, p.outline) >= ICON_LINE_MIN ? p.outline : "transparent");
  const put = (name, face, inks) => {
    const f = PX.family(face, inks[0] ?? p.outline, p.outline);
    out[`--px-${name}`] = f.f;
    out[`--px-${name}-hi`] = f.hi;
    out[`--px-${name}-side`] = f.side;
    out[`--px-${name}-hov`] = PX.mixColor(f.f, f.hi, 0.4);
    out[`--px-${name}-ink`] = inkOf(f.f, inks);
    out[`--px-${name}-icol`] = iconLine(out[`--px-${name}-ink`]);
  };
  const text = tokens("--text", "--text-hi", "--bg-sunken", "--bg");
  put("face", p.fb, text);
  put("acc", read("--accent") || p.base.accent, tokens("--ink-accent", "--text", "--bg-sunken"));
  put("dng", read("--danger") || p.base.accent, tokens("--ink-danger", "--ink-accent", "--bg-sunken", "--text"));
  put("warn", read("--global") || p.base.accent, tokens("--ink-global", "--bg-sunken", "--text"));
  const keyInks = [...tokens("--bg-sunken", "--text", "--ink-accent"), "#ffffff", "#000000"];
  const [ss, dir] = keyGroupFaces([p.ab, p.cd, p.rs], document.documentElement.dataset.tone === "light");
  put("cd", p.cd, keyInks);
  put("ss", ss, keyInks);
  put("dir", dir, keyInks);
  out["--px-off"] = p.off;
  out["--px-off-hi"] = p.offHi;
  out["--px-off-side"] = p.offSide;
  out["--px-off-ink"] = p.offInk;
  out["--px-off-icol"] = iconLine(p.offInk);
  out["--px-text-icol"] = iconLine(read("--text"));
  out["--px-accent-icol"] = iconLine(read("--accent"));
  const panel = read("--bg");
  out["--px-pan-hi"] = panel ? PX.family(panel, panel, p.outline).hi : p.bodyHi;
  const root = document.documentElement.style;
  for (const [name, value] of Object.entries(out)) if (root.getPropertyValue(name) !== value) root.setProperty(name, value);
}

export class Skin {
  constructor({ pad, dpad }) {
    this.pad = pad;
    this.dpad = dpad;
    this.palette = PX.paletteOf(baseColors());
    this.dpr = 1;
    this.art = 4;
    this.icon = 2;
    this.mode = "stick";
    this.keyFit = null;
    this.keyTone = 0;
    this.down = new Set();
    this.stickState = { x: 0, y: 0, active: false, dirs: [] };
    this.tools = new Map();
    this.canvases = new Map();
    // 자율배치 편집(custom 배치)에서만 채워진다 — part 이름 → 배율 곱(1 기준)·색(hex). 비어 있으면 기본 동작 그대로.
    this.scaleMul = {};
    this.colorHex = {};
    // 자유 비율: part 이름 → { x, y } (배율 위에 더 늘리는 가로·세로 배, 1 이상). 둥근 사각형 부품은 칸 수를 늘려 그리고,
    // 둥근 버튼·방향은 그림은 그대로 두고 상자(누르는 자리)만 넓힌다.
    this.stretch = {};
    this.labels = {};
    // 조작부 효과(fx/): 자리마다 마지막 그림 · 팔레트 · 효과 색 계열(fxColors), 스틱을 놓은 뒤 돌아오는 중인 손잡이
    this.fx = new FxOverlay();
    this.drawn = new WeakMap();
    this.fxPal = new WeakMap();
    this.fxFam = new WeakMap();
    this.stickBack = null;
    PX.setTextRaster(rasterLabel);
    lateLabels = () => this.refreshText();
  }

  setLabels(labels = {}) {
    const next = Object.fromEntries(Object.entries(labels).filter(([name, text]) => LABEL_KEYS.has(name) && text));
    if (JSON.stringify(next) === JSON.stringify(this.labels)) return false;
    this.labels = next;
    for (const name of LABEL_KEYS) this.drawKey(name);
    return true;
  }

  refreshText() {
    PX.setTextRaster(rasterLabel);
    if (Object.keys(this.labels).length) for (const name of LABEL_KEYS) this.drawKey(name);
  }

  setOverrides({ scaleMul = {}, colorHex = {}, stretch = {} } = {}) {
    this.scaleMul = scaleMul;
    this.colorHex = colorHex;
    this.stretch = stretch;
    this.redraw();
  }

  // part(렌더 이름) → recolorRoles 역할. A·B = ab, C·D = cd, L·R·키패드 = sh, START·SELECT·소프트 = pill, RS = rs, 방향 = btn.
  roleOf(part) {
    if (part === "a" || part === "b" || part === "action") return "ab";
    if (part === "c" || part === "d") return "cd";
    if (part === "start" || part === "select" || part === "soft") return "pill";
    if (part === "rs") return "rs";
    if (part === "l" || part === "r" || part === "l3" || part === "num" || part === "clearKey") return "sh";
    return "btn";
  }

  // 배율 곱을 기기 픽셀 정수 배율로(그림이 흐려지지 않게). base = 그 조작부의 기준 배율(css).
  effScale(name, base) {
    const mul = this.scaleMul[name];
    if (!mul || mul === 1) return this.scaleOf(base);
    return Math.max(1, Math.round(this.px(base) * mul));
  }

  paletteFor(part, name) {
    const hex = this.colorHex[name];
    return hex ? PX.recolorRoles(this.palette, { [this.roleOf(part)]: hex }) : this.palette;
  }

  refreshColors() {
    this.palette = PX.paletteOf(baseColors());
    this.dangerBase = null;
    uiColors(this.palette);
    this.redraw();
  }

  px(css) {
    return Math.max(1, Math.round(css * this.dpr));
  }

  canvasFor(host) {
    let canvas = this.canvases.get(host);
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.className = "px";
      host.replaceChildren(canvas);
      this.canvases.set(host, canvas);
    }
    return canvas;
  }

  paint(host, render, { minW = 0, minH = 0, inkOn = "", inkFrom = null } = {}) {
    const canvas = this.canvasFor(host);
    const w = Math.max(render.width, minW);
    const h = Math.max(render.height, minH);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(render.canvas, Math.floor((w - render.width) / 2), Math.floor((h - render.height) / 2));
    const cssW = `${w / this.dpr}px`;
    const cssH = `${h / this.dpr}px`;
    canvas.style.width = cssW;
    canvas.style.height = cssH;
    host.style.width = cssW;
    host.style.height = cssH;
    canvas.style.translate = "";
    if (inkOn) {
      const shift = this.inkOffset(inkFrom ?? render, inkOn);
      if (shift) canvas.style.translate = `0 ${shift / this.dpr}px`;
    }
    this.fxFrame(host, render, w, h, canvas.style.translate);
    return canvas;
  }

  // 효과 칸 격자 = 그림 칸 격자(그림이 캔버스 가운데에 놓인 자리 · 배율 그대로)
  fxFrame(host, render, w, h, translate = "") {
    this.drawn.set(host, render);
    const s = render.scale || 1;
    this.fx.frame(host, {
      x: Math.floor((w - render.width) / 2) / this.dpr,
      y: Math.floor((h - render.height) / 2) / this.dpr,
      k: s / this.dpr,
      w: Math.round(render.width / s),
      h: Math.round(render.height / s),
      translate,
    });
  }

  // 효과 색 = 색 계열 fam 의 면 · 밝은 줄. 기본 ab(A · B 와 무채색 L · R · START · SELECT · 키패드 · 위 막대 단추),
  // 색 있는 C · D(cd) · RS(rs) · 키 색 묶음(kd · kn)은 자기 계열(12-15 — 주황 · 초록 면에 파란 빛이 얹히면 밝아지지 않고 바램).
  fxColors(palette = this.palette, fam = "ab") {
    this.fxColorCache ??= new WeakMap();
    let byFam = this.fxColorCache.get(palette);
    if (!byFam) {
      byFam = {};
      this.fxColorCache.set(palette, byFam);
    }
    const key = palette[fam] && palette[`${fam}Hi`] ? fam : "ab";
    return (byFam[key] ??= { face: packColor(palette[key]), tint: packColor(palette[`${key}Hi`]) });
  }

  // 누르는 순간 면 빛(tap-ripple, 고리 없음) · 뗄 때 자기 가장자리 반짝임(release-glint). g = 그림의 fx 자리.
  faceFx(host, g, down, palette, fam = "ab") {
    if (!g) return;
    const f = faceOf(g);
    const c = this.fxColors(palette, fam);
    if (down) this.fx.play(host, TAP_LIGHT_TIME, (p, t) => tapRipple(p, t, f, c), g.origin);
    else this.fx.play(host, GLINT_TIME, (p, t) => releaseGlint(p, t, f, c), g.origin);
  }

  pressFx(name, down) {
    // 키패드 방향 키(UP 등)는 피처폰 키패드(keyFit)에서만 보인다 — 그 밖에는 방향 = 십자키 팔.
    if (REFINE_KEYS.has(name) && (!STICK_NAMES[name] || this.keyFit)) {
      const host = this.pad.querySelector(`[data-key="${name}"]`);
      if (host) this.faceFx(host, this.drawn.get(host)?.fx, down, this.fxPal.get(host), this.fxFam.get(host));
    }
    if (STICK_NAMES[name] && this.mode === "dpad") this.faceFx(this.dpad, this.drawn.get(this.dpad)?.fx?.[STICK_NAMES[name]], down, this.fxPal.get(this.dpad));
  }

  inkOffset(render, background) {
    this.inkCache ??= new WeakMap();
    const cached = this.inkCache.get(render.canvas);
    if (cached && cached.bg === background) return cached.shift;
    const { width, height } = render.canvas;
    const data = render.canvas.getContext("2d").getImageData(0, 0, width, height).data;
    const bg = [1, 3, 5].map((i) => parseInt(background.slice(i, i + 2), 16));
    let first = -1;
    let last = -1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        const a = data[o + 3] / 255;
        if (!a) continue;
        const diff = Math.max(...[0, 1, 2].map((c) => Math.abs(data[o + c] * a + bg[c] * (1 - a) - bg[c])));
        if (diff > 48) {
          if (first < 0) first = y;
          last = y;
          break;
        }
      }
    }
    const shift = first < 0 ? 0 : Math.floor((height - 1 - last - first) / 2);
    this.inkCache.set(render.canvas, { bg: background, shift });
    return shift;
  }

  resize({ art, icon, dpr, dirArt = art }) {
    this.art = art;
    this.dirArt = dirArt;
    this.icon = icon;
    this.dpr = dpr;
    this.redraw();
  }

  setMode(mode) {
    this.mode = mode;
    this.drawDir();
  }

  redraw() {
    for (const name of Object.keys(KEY_PARTS)) this.drawKey(name);
    this.drawDir();
    for (const [node, info] of this.tools) this.drawTool(node, info);
  }

  scaleOf(css) {
    return this.px(css);
  }

  drawKey(name) {
    const host = this.pad.querySelector(`[data-key="${name}"]`);
    if (!host) return;
    const state = this.down.has(name) ? "pressed" : "normal";
    const scale = this.effScale(name, this.art);
    const fit = this.fitOf(name);
    if (fit) {
      const tone = this.keyTone ? keyGroup(name) : null;
      let palette = tone ? PX.recolorRoles(this.palette, keyTones(this.palette, this.keyTone)) : this.palette;
      // 직접 배치에서 고른 색은 그 키의 면 역할(색 묶음 · OK · 나머지)에, 가로 · 세로 늘림은 타일 칸 수로(픽셀 그대로).
      const hex = this.colorHex[name];
      if (hex) palette = PX.recolorRoles(palette, { [tone ?? (fit.kind === "ok" ? "ab" : "sh")]: hex });
      const st = this.stretch[name];
      const cells = (base, mul) => (mul > 1 ? Math.max(base, Math.floor(base * mul + 1e-6)) : base);
      const w = cells(fit.w, st?.x);
      const h = cells(fit.h, st?.y);
      const jamo = this.jamo ?? { on: true, swap: false };
      const sub = jamo.on ? (KEY_JAMO[name] ?? "") : "";
      this.fxPal.set(host, palette);
      this.fxFam.set(host, tone ?? "ab");
      this.paint(host, PX.renderGameButton("tile", { ...fit, w, h, label: keyLabel(name), sub, swap: jamo.swap, tone, state, scale, palette, refine: REFINE_KEYS.has(name) }));
      return;
    }
    const part = KEY_PARTS[name];
    const st = this.stretch[name];
    const wide = st?.x > 1 ? st.x : 1;
    const tall = st?.y > 1 ? st.y : 1;
    // 둥근 사각형 부품은 칸 수를 늘려 그리고(픽셀 그대로), 둥근 A·B·C·D 는 그림을 가운데 두고 상자만 넓힌다.
    const round = part === "a" || part === "b" || part === "c" || part === "d";
    const palette = this.paletteFor(part, name);
    const role = this.roleOf(part);
    this.fxPal.set(host, palette);
    this.fxFam.set(host, role === "cd" || role === "rs" ? role : "ab");
    const render = PX.renderGameButton(part, { label: keyLabel(name), side: name, text: this.labels[name] ?? "", state, scale, palette, refine: REFINE_KEYS.has(name), ...(round ? {} : { wide, tall }) });
    this.paint(host, render, round ? { minW: Math.round(render.width * wide), minH: Math.round(render.height * tall) } : {});
  }

  fitOf(name) {
    const fit = this.keyFit;
    if (!fit || !(name === "OK" || name === "CLEAR" || name === "SOFT1" || name === "SOFT2" || KEY_PARTS[name] === "num")) return null;
    return { kind: name === "OK" ? "ok" : name === "CLEAR" ? "clear" : "num", w: name === "CLEAR" && fit.clrW ? fit.clrW : fit.w, h: fit.h };
  }

  setKeyTone(scheme) {
    const next = KEY_TONES.includes(scheme) ? scheme : 0;
    if (next === this.keyTone) return;
    this.keyTone = next;
    for (const name of Object.keys(KEY_PARTS)) this.drawKey(name);
  }

  /** 숫자 키 천지인 글자: on = 보임, swap = 천지인 크게 가운데 · 숫자 작게 오른쪽 위. */
  setJamo(on, swap) {
    const next = `${Boolean(on)}|${Boolean(on && swap)}`;
    if (next === this.jamoKey) return;
    this.jamoKey = next;
    this.jamo = { on: Boolean(on), swap: Boolean(on && swap) };
    for (const name of Object.keys(KEY_JAMO)) this.drawKey(name);
  }

  drawDir() {
    const dirBase = this.dirArt ?? this.art;
    const scale = this.effScale("dir", dirBase);
    // 색 지정 역할은 모드별로: 십자 D-pad = 몸통(btn), 스틱 = 강조색 손잡이(ab).
    const recolorRole = this.mode === "dpad" ? "btn" : "ab";
    const palette = this.colorHex.dir ? PX.recolorRoles(this.palette, { [recolorRole]: this.colorHex.dir }) : this.palette;
    // 자유 비율: 방향은 그림을 가운데 두고 상자(누르는 자리)만 가로·세로로 넓힌다.
    const st = this.stretch.dir;
    const wide = st?.x > 1 ? st.x : 1;
    const tall = st?.y > 1 ? st.y : 1;
    if (this.mode === "dpad") {
      const pressed = [...this.down].filter((name) => STICK_NAMES[name]).map((name) => STICK_NAMES[name]);
      const render = PX.renderDpad({ pressed: pressed.length ? pressed : "none", scale, palette });
      this.fxPal.set(this.dpad, palette);
      this.paint(this.dpad, render, { minW: Math.round(render.width * wide), minH: Math.round(render.height * tall) });
      this.fx.still(this.dpad, null);
      this.arcSig = "";
      return;
    }
    const base = PX.renderStickBase({ scale, palette });
    const knob = PX.renderStickKnob({ scale, palette });
    const size = Math.max(base.width, knob.height);
    const canvas = this.paint(this.dpad, base, { minW: Math.round(size * wide), minH: Math.round(size * tall) });
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const s = this.stickState;
    const direction = s.active && s.dirs.length ? this.direction(s.dirs) : null;
    const state = s.active ? "pressed" : "normal";
    const ring = PX.renderStickBase({ state, direction, scale, palette });
    const top = PX.renderStickKnob({ state, scale, palette });
    const bx = Math.floor((canvas.width - ring.width) / 2);
    const by = Math.floor((canvas.height - ring.height) / 2);
    // 놓은 뒤 0.09초 동안은 놓은 자리에서 가운데로 미끄러져 돌아옴(그림만 — 입력은 놓는 순간 이미 끝남)
    let back = 0;
    if (!s.active && this.stickBack) {
      back = stickBack((this.fx.now() - this.stickBack.start) / 1000);
      if (back <= 0) this.stickBack = null;
    }
    const sx = back > 0 ? this.stickBack.x * back : s.x;
    const sy = back > 0 ? this.stickBack.y * back : s.y;
    let ox = sx * ring.maxTravel;
    let oy = sy * ring.maxTravel;
    const r = Math.hypot(ox, oy);
    if (r > ring.maxTravel) {
      ox = (ox / r) * ring.maxTravel;
      oy = (oy / r) * ring.maxTravel;
    }
    if (back > 0) this.stickFrame();
    ox = Math.round(ox / scale) * scale;
    oy = Math.round(oy / scale) * scale;
    // 기울인 쪽 받침 테두리 호 빛(stick-ga, 고리 없음): 손잡이 기울기 방향 · 세기. 손잡이가 한 칸 움직일 때만 다시 그림.
    const colors = this.fxColors(palette);
    const arc = s.active ? `${ox}|${oy}|${ring.maxTravel}` : "";
    if (arc !== this.arcSig || colors !== this.arcColors) {
      this.arcSig = arc;
      this.arcColors = colors;
      const lean = { x: ox / ring.maxTravel, y: oy / ring.maxTravel };
      this.fx.still(this.dpad, arc ? (p) => stickArc(p, lean.x, lean.y, colors, STICK_RIM) : null, [STICK_MID, STICK_MID]);
    }
    const baseInk = { x: bx + ring.width / 2, y: by + ring.height / 2 };
    const kx = Math.round(baseInk.x + ox - top.width / 2);
    const ky = Math.round(baseInk.y + oy - top.height / 2);
    ctx.drawImage(ring.canvas, bx, by);
    ctx.drawImage(top.canvas, Math.floor(kx / scale) * scale, Math.floor(ky / scale) * scale);
  }

  direction(dirs) {
    const v = dirs.includes("UP") ? "up" : dirs.includes("DOWN") ? "down" : "";
    const h = dirs.includes("RIGHT") ? "right" : dirs.includes("LEFT") ? "left" : "";
    return v && h ? `${v}-${h}` : v || h;
  }

  key(name, down) {
    const was = this.down.has(name);
    if (down) this.down.add(name);
    else this.down.delete(name);
    if (KEY_PARTS[name]) this.drawKey(name);
    if (STICK_NAMES[name]) {
      if (this.mode === "dpad") this.drawDir();
      else if (this.stickState.active) {
        this.stickState.dirs = [...this.down].filter((n) => STICK_NAMES[n]);
        this.drawDir();
      }
    }
    if (was !== Boolean(down)) this.pressFx(name, Boolean(down));
  }

  stick(x, y, active) {
    // 상태는 즉시 갱신(입력 저지연 — 방향 입력은 pad.commit 이 따로 즉시 처리). 손잡이 redraw 만 rAF 1프레임 1회로 coalesce.
    const was = this.stickState;
    this.stickState = { x, y, active, dirs: [...this.down].filter((n) => STICK_NAMES[n]) };
    if (this.mode !== "stick") return;
    if (active) this.stickBack = null;
    else if (was.active && (was.x || was.y) && !this.fx.reduced()) this.stickBack = { x: was.x, y: was.y, start: this.fx.now() };
    if (typeof requestAnimationFrame !== "function") { this.drawDir(); return; }
    this.stickFrame();
  }

  stickFrame() {
    if (this._stickRaf) return;
    this._stickRaf = requestAnimationFrame(() => { this._stickRaf = 0; if (this.mode === "stick") this.drawDir(); });
  }

  tool(node, info) {
    const was = Boolean(this.tools.get(node)?.pressed);
    this.tools.set(node, { ...(this.tools.get(node) ?? {}), ...info });
    const now = this.tools.get(node);
    this.drawTool(node, now);
    if (was !== Boolean(now.pressed) && !now.disabled) this.faceFx(node, this.drawn.get(node)?.fx, Boolean(now.pressed), this.palette);
  }

  drawTool(node, info) {
    if (!info) return;
    const scale = this.scaleOf(info.size ?? this.icon);
    const state = info.disabled ? "disabled" : info.on ? (info.pressed ? "onPressed" : "on") : info.pressed ? "pressed" : "normal";
    const palette = TOOL_DANGER.has(node.id) ? this.dangerPalette() : this.palette;
    const make = (st) => (info.menu ? this.menuButton(st, scale) : PX.renderIconButton({ name: TOOL_ICONS[node.id]?.(info) ?? "close", state: st, scale, palette }));
    const normal = make("normal");
    const canvas = this.paint(node, make(state));
    const face = normal.faceBox;
    const rows = normal.height / scale;
    const shift = face ? Math.round(((rows - 1 - face.y1 - face.y0) / 2) * scale) : 0;
    canvas.style.translate = shift ? `0 ${shift / this.dpr}px` : "";
    this.fxFrame(node, this.drawn.get(node), canvas.width, canvas.height, canvas.style.translate);
  }

  dangerPalette() {
    if (this.dangerBase === this.palette) return this.danger;
    const p = this.palette;
    const f = PX.family(hexOf(getComputedStyle(document.documentElement).getPropertyValue("--danger")) || p.base.accent, p.base.ink, p.outline);
    this.danger = { ...p, fb: f.f, fbHi: f.hi, fbLo: f.lo, fbSide: f.side };
    this.dangerBase = p;
    return this.danger;
  }

  background() {
    return hexOf(getComputedStyle(document.documentElement).getPropertyValue("--bg-sunken")) || "#070a14";
  }

  menuButton(state, scale) {
    const key = `${state}|${scale}`;
    this.menuCache ??= new Map();
    if (this.menuCache.get("palette") !== this.palette) {
      this.menuCache = new Map([["palette", this.palette]]);
    }
    if (this.menuCache.has(key)) return this.menuCache.get(key);
    const base = PX.renderIconButton({ name: "settings", state, scale: 1, palette: this.palette });
    const art = PX.debugArt(base);
    const tone = state === "disabled" ? "off" : state === "on" || state === "onPressed" ? "fbOn" : "fb";
    // 누르는 동안 면은 한 단계 어둡게(renderIconButton 과 같음) — 지운 아이콘 자리도 누름 면 색으로
    const face = state === "pressed" || state === "onPressed" ? `${tone}Lo` : tone;
    const roles = art.roles.slice();
    const px = Uint8Array.from(art.px);
    const indexOf = (role) => {
      let i = roles.indexOf(role);
      if (i < 0) {
        roles.push(role);
        i = roles.length - 1;
      }
      return i;
    };
    const ink = base.inkBox;
    const faceIndex = indexOf(face);
    for (let y = ink.y0; y <= ink.y1; y++) for (let x = ink.x0; x <= ink.x1; x++) px[y * art.w + x] = faceIndex;
    const box = base.faceBox;
    const bw = box.x1 - box.x0 + 1;
    const bh = box.y1 - box.y0 + 1;
    const ox = box.x0 + Math.floor((bw - MENU_ART[0].length) / 2);
    const oy = box.y0 + Math.floor((bh - MENU_ART.length) / 2);
    MENU_ART.forEach((row, y) => {
      [...row].forEach((ch, x) => {
        if (MENU_ROLES[ch]) px[(y + oy) * art.w + (x + ox)] = indexOf(state === "disabled" && ch !== "#" ? "icOffHi" : MENU_ROLES[ch]);
      });
    });
    const small = document.createElement("canvas");
    small.width = art.w;
    small.height = art.h;
    const sctx = small.getContext("2d");
    const image = sctx.createImageData(art.w, art.h);
    const lut = roles.map((role) => (role == null ? [0, 0, 0, 0] : rgba(this.palette[role])));
    for (let i = 0; i < px.length; i++) image.data.set(lut[px[i]], i * 4);
    sctx.putImageData(image, 0, 0);
    const canvas = document.createElement("canvas");
    canvas.width = art.w * scale;
    canvas.height = art.h * scale;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, canvas.width, canvas.height);
    const render = { canvas, width: canvas.width, height: canvas.height, faceBox: base.faceBox, scale, fx: base.fx };
    this.menuCache.set(key, render);
    return render;
  }

  frame(canvas, { width, height, ring, full, radius = 0 }) {
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    const p = this.palette;
    const band = (color, x, y, w, h) => {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
    };
    const rows = [
      [p.outline, p.outline],
      [p.bodyHi, p.bodyLo],
      [p.body, p.body],
    ];
    if (radius > 0) {
      const side = full ? 0 : ring * rows.length;
      const box = (k) => {
        const o = k * ring;
        const x = o - side;
        const y = o;
        const w = width - o * 2 + side * 2;
        const h = height - o * 2;
        const r = Math.min(Math.max(0, radius + (rows.length - k) * ring), w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
      };
      rows.forEach(([lead, tail], k) => {
        box(k);
        ctx.fillStyle = tail;
        ctx.fill();
        if (lead === tail) return;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(width, 0);
        ctx.lineTo(0, height);
        ctx.closePath();
        ctx.clip();
        box(k);
        ctx.fillStyle = lead;
        ctx.fill();
        ctx.restore();
      });
      ctx.save();
      ctx.globalCompositeOperation = "destination-out";
      box(rows.length);
      ctx.fill();
      ctx.restore();
      return;
    }
    if (!full) {
      rows.forEach(([top, bottom], k) => {
        band(top, 0, k * ring, width, ring);
        band(bottom, 0, height - (k + 1) * ring, width, ring);
      });
      return;
    }
    rows.forEach(([lead, tail], k) => {
      const o = k * ring;
      band(lead, o, o, width - o * 2, ring);
      band(lead, o, o, ring, height - o * 2);
      band(tail, o, height - o - ring, width - o * 2, ring);
      band(tail, width - o - ring, o, ring, height - o * 2);
    });
    for (const [x, y] of [
      [0, 0],
      [width - ring, 0],
      [0, height - ring],
      [width - ring, height - ring],
    ])
      ctx.clearRect(x, y, ring, ring);
    for (const [x, y, color] of [
      [ring, ring, p.outline],
      [width - ring * 2, ring, p.outline],
      [ring, height - ring * 2, p.outline],
      [width - ring * 2, height - ring * 2, p.outline],
    ])
      band(color, x, y, ring, ring);
  }

  partSize(kind) {
    const s = PX.partSize(kind, 1);
    return { w: s.w * this.art, h: s.h * this.art };
  }
}

function rgba(color) {
  const text = String(color);
  const n = (i) => parseInt(text.slice(i, i + 2), 16);
  return [n(1), n(3), n(5), text.length >= 9 ? n(7) : 255];
}
