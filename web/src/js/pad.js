export const PAD_KEYS = ["A", "B", "L", "R", "L3", "START", "SELECT"];
export const DIRS = ["UP", "DOWN", "LEFT", "RIGHT"];
export const DIR_MODES = ["stick", "dpad"];

export const STICK_DEAD = 0.25;
export const STICK_DIAGONAL_DEG = 30;
const DPAD_DEAD = 0.2;
const DPAD_REACH = 1.4;
const STICK_REACH = 1.55;
const KEY_MARGIN = 0.4;
const KEY_MARGIN_MAX = 40;
export const COMBO_KEYS = ["A", "B"];
export const COMBO_INTO = 0.25;
export const CONTACT_MIN = 3;
export const CONTACT_DEPTH = 0.4;
export const CONTACT_MAX = 1.5;

export const BUZZ_MS = 12;
export const DIR_HOLD_MS = 40;
export const DIR_GAP_MS = 100;
const SWITCH_HAPTIC_FROM = [18, 0];
const SWITCH_HAPTIC_UNTIL = [26, 4];

const newer = (a, b) => a[0] - b[0] || a[1] - b[1];

function iosVersion(ua) {
  const safari = /Version\/(\d+)(?:\.(\d+))?/.exec(ua);
  const os = /OS (\d+)_(\d+)/.exec(ua);
  const read = (m) => [Number(m[1]), Number(m[2] ?? 0)];
  if (safari && Number(safari[1]) >= 18) return read(safari);
  if (os && !(Number(os[1]) === 18 && Number(os[2]) === 6)) return read(os);
  return null;
}

export function hapticKind(nav = navigator, win = window) {
  const coarse = win.matchMedia?.("(pointer: coarse)").matches;
  if (!coarse) return "";
  if (typeof nav.vibrate === "function") return "vibrate";
  const ua = nav.userAgent ?? "";
  if (!/iPhone/.test(ua) || !("switch" in win.HTMLInputElement.prototype)) return "";
  const version = iosVersion(ua);
  return version && newer(version, SWITCH_HAPTIC_FROM) >= 0 && newer(version, SWITCH_HAPTIC_UNTIL) <= 0 ? "switch" : "";
}

export function buzz(kind) {
  try {
    if (kind === "vibrate") navigator.vibrate(BUZZ_MS);
    if (kind !== "switch") return;
    const label = document.createElement("label");
    label.setAttribute("aria-hidden", "true");
    label.style.display = "none";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.setAttribute("switch", "");
    input.tabIndex = -1;
    label.append(input);
    document.head.append(label);
    label.click();
    label.remove();
  } catch {}
}

const SECTORS_8 = [["RIGHT"], ["RIGHT", "DOWN"], ["DOWN"], ["DOWN", "LEFT"], ["LEFT"], ["LEFT", "UP"], ["UP"], ["UP", "RIGHT"]];
const SECTORS_4 = [["RIGHT"], ["DOWN"], ["LEFT"], ["UP"]];

export function stickDirs(dx, dy, radius) {
  const dist = Math.hypot(dx, dy);
  if (dist < radius * STICK_DEAD) return [];
  const deg = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
  const half = STICK_DIAGONAL_DEG / 2;
  const nearest = Math.round(deg / 45) % 8;
  const off = Math.abs(((deg - nearest * 45 + 540) % 360) - 180);
  if (nearest % 2 === 1 && off <= half) return SECTORS_8[nearest];
  const cardinal = Math.round(deg / 90) % 4;
  return SECTORS_4[cardinal];
}

export function comboZone(pair) {
  if (pair.length !== 2 || !pair.every(Boolean)) return null;
  const [a, b] = pair.map(({ box }) => ({ x: box.left + box.width / 2, y: box.top + box.width / 2, r: box.width / 2 }));
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  if (dist < 1) return null;
  const small = Math.min(a.r, b.r);
  return { a, b, ux: (b.x - a.x) / dist, uy: (b.y - a.y) / dist, reach: Math.max(0, dist - a.r - b.r) + small * COMBO_INTO, side: small };
}

export function comboHit(zone, x, y) {
  const { a, b } = zone;
  const da = Math.hypot(x - a.x, y - a.y) - a.r;
  const db = Math.hypot(x - b.x, y - b.y) - b.r;
  if (da > zone.reach || db > zone.reach) return false;
  // 두 면이 겹쳐 놓였으면(크게·직접 배치) 한 버튼 안쪽으로 반지름 × COMBO_INTO 보다 깊은 곳은 그 버튼 하나(가까운 버튼 규칙)
  // — 안 그러면 B 가운데를 눌러도 A+B. 떨어져 놓인 기본 배치는 위 조건이 이미 이 깊이 안으로 묶어 바뀌지 않는다.
  const deep = zone.side * COMBO_INTO;
  if (da < -deep || db < -deep) return false;
  return Math.abs((y - a.y) * zone.ux - (x - a.x) * zone.uy) <= zone.side;
}

// 버튼 바깥 여백(누른 점이 상자 밖이어도 이만큼 안이면 가장 가까운 버튼) — measure·자유 배치 누르는 자리(pad-editor)가 같은 식.
export const keyMargin = (w, h) => Math.min(KEY_MARGIN_MAX, Math.min(w, h) * KEY_MARGIN);
// 방향 조작부가 손가락을 받는 반지름 배(상자 반지름 기준) — 스틱·십자.
export const dirReach = (mode) => (mode === "stick" ? STICK_REACH : DPAD_REACH);

export function contactOf(rx, ry, deg = 0) {
  if (!(rx >= CONTACT_MIN && ry >= CONTACT_MIN)) return null;
  const turn = ((Number(deg) || 0) * Math.PI) / 180;
  return { rx, ry, cos: Math.cos(turn), sin: Math.sin(turn) };
}

export function contactReach(c, ux, uy) {
  return 1 / Math.hypot((ux * c.cos + uy * c.sin) / c.rx, (uy * c.cos - ux * c.sin) / c.ry);
}

function contactCovers(c, dx, dy, edge) {
  const d = Math.hypot(dx, dy);
  if (d < 1e-6) return true;
  const reach = contactReach(c, dx / d, dy / d);
  return edge + reach - d >= reach * CONTACT_DEPTH;
}

export function contactBoth(zone, keys, x, y, c) {
  const { a, b } = zone;
  if (Math.max(c.rx, c.ry) > Math.min(a.r, b.r) * CONTACT_MAX) return false;
  if (!contactCovers(c, a.x - x, a.y - y, a.r) || !contactCovers(c, b.x - x, b.y - y, b.r)) return false;
  return !keys.some(({ name, box }) => !COMBO_KEYS.includes(name) && contactCovers(c, Math.max(box.left, Math.min(x, box.right)) - x, Math.max(box.top, Math.min(y, box.bottom)) - y, 0));
}

function readInk(node) {
  const canvas = node.querySelector("canvas");
  if (!canvas?.width || !canvas.height) return null;
  const box = canvas.getBoundingClientRect();
  if (box.width < 1 || box.height < 1) return null;
  try {
    const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    return { data, w: canvas.width, h: canvas.height, left: box.left, top: box.top, sx: canvas.width / box.width, sy: canvas.height / box.height };
  } catch {
    return null;
  }
}

function inkAt(item, x, y) {
  if (item.ink === undefined) item.ink = readInk(item.node);
  const ink = item.ink;
  if (!ink) return true;
  const px = Math.floor((x - ink.left) * ink.sx);
  const py = Math.floor((y - ink.top) * ink.sy);
  return px >= 0 && py >= 0 && px < ink.w && py < ink.h && ink.data[(py * ink.w + px) * 4 + 3] > 0;
}

export class VirtualPad {
  constructor({ root, onChange, onVisual, onStick, diagonal = () => false, combo = () => false, vibrate = () => "", vibrateDir = () => "" }) {
    this.root = root;
    this.onChange = onChange;
    this.onVisual = onVisual ?? (() => {});
    this.onStick = onStick ?? (() => {});
    this.diagonal = diagonal;
    this.combo = combo;
    this.vibrate = vibrate;
    this.vibrateDir = vibrateDir;
    this.mode = "stick";
    this.pointers = new Map();
    this.touches = new Map();
    this.dropped = new Set();
    this.touchSeen = false;
    this.touchCount = 0;
    this.lateTouches = 0;
    this.contactSizes = new Set();
    this.down = new Set();
    this.dirMask = 0;
    this.dirSince = -Infinity;
    this.dirBuzzAt = -Infinity;
    this.rects = null;
    this.enabled = true;
    this.handle = this.handle.bind(this);
    this.onTouch = this.onTouch.bind(this);
    root.addEventListener("pointerdown", (event) => this.start(event));
    window.addEventListener("pointermove", this.handle, { passive: false });
    window.addEventListener("pointerup", this.handle);
    window.addEventListener("pointercancel", this.handle);
    for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"]) root.addEventListener(type, this.onTouch, { passive: false });
    for (const type of ["gesturestart", "gesturechange", "gestureend"]) root.addEventListener(type, (event) => event.preventDefault(), { passive: false });
    root.addEventListener("contextmenu", (event) => event.preventDefault());
    for (const node of root.querySelectorAll("[data-key], [data-dpad]")) node.addEventListener("click", () => {});
    window.addEventListener("blur", () => this.releaseAll());
  }

  fingers() {
    const out = [];
    for (const [id, entry] of this.touches) out.push({ src: "touch", id, ...entry });
    for (const [id, entry] of this.pointers) out.push({ src: "pointer", id, ...entry });
    return out;
  }

  ownerAt(x, y, contact = null) {
    const stickBusy = [...this.pointers.values(), ...this.touches.values()].some((entry) => entry.owner === "stick");
    const top = this.topAt(x, y);
    const onKey = top ? Boolean(top.key) : this.keyAt(x, y, true).length > 0 || this.inCombo(x, y, contact);
    return this.mode === "stick" && !stickBusy && !onKey && this.inDir(x, y) ? "stick" : "keys";
  }

  contact(rx, ry, deg) {
    const c = contactOf(rx, ry, deg);
    if (!c) return null;
    if (this.contactSizes.size < 2) this.contactSizes.add(`${Math.round(rx * 10)}x${Math.round(ry * 10)}`);
    return this.contactSizes.size < 2 ? null : c;
  }

  sizeOf(entry, rx, ry, deg) {
    if (entry.rx === rx && entry.ry === ry && entry.deg === deg) return false;
    entry.rx = rx;
    entry.ry = ry;
    entry.deg = deg;
    entry.contact = this.contact(rx, ry, deg);
    return true;
  }

  adopt(touch) {
    const id = touch.identifier;
    if (this.touches.has(id) || this.dropped.has(id) || !this.root.contains(touch.target)) return false;
    const entry = { keys: [], x: NaN, y: NaN };
    this.sizeOf(entry, touch.radiusX, touch.radiusY, touch.rotationAngle);
    entry.owner = this.ownerAt(touch.clientX, touch.clientY, entry.contact);
    this.touches.set(id, entry);
    return true;
  }

  onTouch(event) {
    if (!this.touchSeen) {
      for (const [id, entry] of this.pointers) if (entry.touch) this.pointers.delete(id);
      this.contactSizes.clear();
    }
    this.touchSeen = true;
    if (event.cancelable) event.preventDefault();
    const live = new Map();
    for (const touch of event.touches) live.set(touch.identifier, touch);
    this.touchCount = live.size;
    for (const id of this.dropped) if (!live.has(id)) this.dropped.delete(id);
    if (this.enabled) {
      const fresh = event.type === "touchstart" ? [...event.changedTouches].filter((touch) => live.has(touch.identifier)) : [];
      for (const touch of fresh) this.adopt(touch);
      for (const touch of live.values()) if (this.adopt(touch)) this.lateTouches++;
    }
    let stickLeft = false;
    for (const [id, entry] of this.touches) {
      const touch = live.get(id);
      if (!touch) {
        this.touches.delete(id);
        if (entry.owner === "stick") stickLeft = true;
        continue;
      }
      const resized = this.sizeOf(entry, touch.radiusX, touch.radiusY, touch.rotationAngle);
      if (touch.clientX === entry.x && touch.clientY === entry.y && !resized) continue;
      entry.x = touch.clientX;
      entry.y = touch.clientY;
      entry.keys = this.hit(entry.x, entry.y, entry.owner, entry.contact);
    }
    if (stickLeft) this.onStick(0, 0, false);
    this.commit();
  }

  setMode(mode) {
    const next = DIR_MODES.includes(mode) ? mode : "stick";
    if (next === this.mode) return;
    this.releaseAll();
    this.mode = next;
    this.invalidate();
  }

  measure() {
    const rects = { keys: [], dir: null };
    const nodes = [...this.root.querySelectorAll("[data-key], [data-dpad]")];
    for (const [z, node] of nodes.entries()) {
      if (!node.dataset.key) continue;
      const box = node.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) continue;
      const margin = keyMargin(box.width, box.height);
      rects.keys.push({ name: node.dataset.key, node, z, box, margin, cx: box.left + box.width / 2, cy: box.top + box.height / 2 });
    }
    const dir = this.root.querySelector("[data-dpad]");
    if (dir) {
      const box = dir.getBoundingClientRect();
      if (box.width >= 1) rects.dir = { node: dir, z: nodes.indexOf(dir), box, cx: box.left + box.width / 2, cy: box.top + box.height / 2, r: Math.min(box.width, box.height) / 2 };
    }
    rects.combo = comboZone(COMBO_KEYS.map((name) => rects.keys.find((key) => key.name === name)));
    this.rects = rects;
    return rects;
  }

  inCombo(x, y, contact = null) {
    const rects = this.rects ?? this.measure();
    const zone = rects.combo;
    if (!zone || !this.combo()) return false;
    return comboHit(zone, x, y) || (Boolean(contact) && contactBoth(zone, rects.keys, x, y, contact));
  }

  invalidate() {
    this.rects = null;
  }

  inDir(x, y) {
    const d = (this.rects ?? this.measure()).dir;
    if (!d) return false;
    return Math.hypot(x - d.cx, y - d.cy) <= d.r * dirReach(this.mode);
  }

  dpadDirs(x, y) {
    const d = (this.rects ?? this.measure()).dir;
    const dx = x - d.cx;
    const dy = y - d.cy;
    if (Math.hypot(dx, dy) < d.r * DPAD_DEAD) return [];
    const sectors = this.diagonal() ? SECTORS_8 : SECTORS_4;
    const step = (Math.PI * 2) / sectors.length;
    const index = Math.round(Math.atan2(dy, dx) / step);
    return sectors[((index % sectors.length) + sectors.length) % sectors.length];
  }

  stick(x, y) {
    const d = (this.rects ?? this.measure()).dir;
    const dx = x - d.cx;
    const dy = y - d.cy;
    const dist = Math.hypot(dx, dy);
    const scale = dist > d.r ? d.r / dist : 1;
    this.onStick((dx * scale) / d.r, (dy * scale) / d.r, true);
    return stickDirs(dx, dy, d.r);
  }

  keyAt(x, y, exact = false) {
    const rects = this.rects ?? this.measure();
    let best = null;
    let bestDist = Infinity;
    for (const key of rects.keys) {
      const b = key.box;
      const m = exact ? 0 : key.margin;
      if (x < b.left - m || x > b.right + m || y < b.top - m || y > b.bottom + m) continue;
      const dist = Math.hypot(x - key.cx, y - key.cy);
      if (dist < bestDist) {
        best = key.name;
        bestDist = dist;
      }
    }
    return best ? [best] : [];
  }

  topAt(x, y) {
    const rects = this.rects ?? this.measure();
    const inBox = ({ box }) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    const over = rects.keys.filter(inBox);
    if (rects.dir && inBox(rects.dir)) over.push(rects.dir);
    if (over.length < 2) return undefined;
    over.sort((a, b) => b.z - a.z);
    const top = over.find((item) => inkAt(item, x, y));
    if (!top) return null;
    return top === rects.dir ? { dir: true } : { key: top.name };
  }

  hit(x, y, owner, contact = null) {
    if (owner === "stick") return this.stick(x, y);
    if (this.inCombo(x, y, contact)) return COMBO_KEYS;
    const top = this.topAt(x, y);
    if (top?.key) return [top.key];
    if (top?.dir) return this.mode === "dpad" ? this.dpadDirs(x, y) : [];
    const exact = this.keyAt(x, y, true);
    if (exact.length) return exact;
    if (this.mode === "dpad" && this.inDir(x, y)) return this.dpadDirs(x, y);
    return this.keyAt(x, y);
  }

  start(event) {
    if (!this.enabled) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    if (event.pointerType === "touch" && this.touchSeen) return;
    const entry = { keys: [], x: event.clientX, y: event.clientY, touch: event.pointerType === "touch" };
    if (entry.touch) this.sizeOf(entry, event.width / 2, event.height / 2, 0);
    entry.owner = this.ownerAt(event.clientX, event.clientY, entry.contact);
    this.pointers.set(event.pointerId, entry);
    this.track(event);
  }

  handle(event) {
    const entry = this.pointers.get(event.pointerId);
    if (!entry) return;
    if (event.type === "pointerup" || event.type === "pointercancel") {
      this.pointers.delete(event.pointerId);
      if (entry.owner === "stick") this.onStick(0, 0, false);
      this.commit();
      return;
    }
    if (event.cancelable) event.preventDefault();
    this.track(event);
  }

  track(event) {
    const entry = this.pointers.get(event.pointerId);
    entry.x = event.clientX;
    entry.y = event.clientY;
    if (entry.touch) this.sizeOf(entry, event.width / 2, event.height / 2, 0);
    entry.keys = this.hit(entry.x, entry.y, entry.owner, entry.contact);
    this.commit();
  }

  commit() {
    const next = new Set();
    for (const entry of this.pointers.values()) for (const name of entry.keys) next.add(name);
    for (const entry of this.touches.values()) for (const name of entry.keys) next.add(name);
    for (const name of this.down) {
      if (!next.has(name)) {
        this.onChange(name, false);
        this.onVisual(name, false);
      }
    }
    let pressed = false;
    for (const name of next) {
      if (!this.down.has(name)) {
        this.onChange(name, true);
        this.onVisual(name, true);
        if (!DIRS.includes(name)) pressed = true;
      }
    }
    this.down = next;
    let mask = 0;
    for (let i = 0; i < DIRS.length; i++) if (next.has(DIRS[i])) mask |= 1 << i;
    let dirKind = "";
    if (mask !== this.dirMask) {
      const now = performance.now();
      if (mask && now - this.dirSince >= DIR_HOLD_MS && now - this.dirBuzzAt >= DIR_GAP_MS) dirKind = this.vibrateDir();
      if (dirKind) this.dirBuzzAt = now;
      this.dirMask = mask;
      this.dirSince = now;
    }
    const kind = (pressed && this.vibrate()) || dirKind;
    if (kind) buzz(kind);
  }

  releaseAll() {
    const hadStick = [...this.pointers.values(), ...this.touches.values()].some((entry) => entry.owner === "stick");
    this.pointers.clear();
    for (const id of this.touches.keys()) this.dropped.add(id);
    this.touches.clear();
    if (hadStick) this.onStick(0, 0, false);
    this.commit();
  }
}
