export const TURN_MODES = ["auto", "portrait", "landscape"];

const SETTLE_MS = 1500;
const POINT_TYPES = ["pointerdown", "pointermove", "pointerup", "pointercancel", "mousedown", "mousemove", "mouseup", "click", "dblclick", "auxclick", "contextmenu", "wheel", "dragover", "drop"];
const TOUCH_TYPES = ["touchstart", "touchmove", "touchend", "touchcancel"];

let deg = 0;
let realW = 0;
let realH = 0;
let mode = "auto";
let blocked = () => false;
let changed = () => {};
let locked = "";
let waitFor = "";
let waitUntil = 0;
let lockSeq = 0;
let settleTimer = 0;
let installed = false;
let fullOurs = false;
let fullArmed = false;
let fullDeclined = false;
let fullFailed = false;
let realBox = null;

export const turnMode = (value) => (TURN_MODES.includes(value) ? value : "auto");
export const turnDeg = () => deg;
export const viewW = () => (deg ? realH : window.innerWidth);
export const viewH = () => (deg ? realW : window.innerHeight);

function toLocal(x, y) {
  if (deg === -90) return [realH - y, x];
  if (deg === 90) return [y, realW - x];
  return [x, y];
}

export function toReal(x, y) {
  if (deg === -90) return [y, realH - x];
  if (deg === 90) return [realW - y, x];
  return [x, y];
}

export const realRect = (node) => (realBox ? realBox.call(node) : node.getBoundingClientRect());

function localRect(rect) {
  if (!rect.width && !rect.height && !rect.x && !rect.y) return rect;
  const [ax, ay] = toLocal(rect.left, rect.top);
  const [bx, by] = toLocal(rect.right, rect.bottom);
  return new DOMRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
}

function patchRects() {
  realBox = Element.prototype.getBoundingClientRect;
  for (const proto of [Element.prototype, Range.prototype]) {
    const box = proto.getBoundingClientRect;
    const list = proto.getClientRects;
    proto.getBoundingClientRect = function getBoundingClientRect() {
      const rect = box.call(this);
      return deg ? localRect(rect) : rect;
    };
    proto.getClientRects = function getClientRects() {
      const rects = list.call(this);
      return deg ? Array.from(rects, localRect) : rects;
    };
  }
}

const getterOf = (proto, name) => (proto ? Object.getOwnPropertyDescriptor(proto, name)?.get : undefined);

function pin(target, getX, getY) {
  if (!getX || !getY) return;
  Object.defineProperties(target, {
    clientX: { configurable: true, get: () => toLocal(getX.call(target), getY.call(target))[0] },
    clientY: { configurable: true, get: () => toLocal(getX.call(target), getY.call(target))[1] },
  });
}

function swap(target, a, b, getA, getB) {
  if (!getA || !getB) return;
  Object.defineProperties(target, {
    [a]: { configurable: true, get: () => getB.call(target) },
    [b]: { configurable: true, get: () => getA.call(target) },
  });
}

function patchEvents() {
  const mouseX = getterOf(MouseEvent.prototype, "clientX");
  const mouseY = getterOf(MouseEvent.prototype, "clientY");
  const pointer = typeof PointerEvent === "function" ? PointerEvent : null;
  const pointerW = getterOf(pointer?.prototype, "width");
  const pointerH = getterOf(pointer?.prototype, "height");
  const touchProto = typeof Touch === "function" ? Touch.prototype : null;
  const touchX = getterOf(touchProto, "clientX");
  const touchY = getterOf(touchProto, "clientY");
  const radiusX = getterOf(touchProto, "radiusX");
  const radiusY = getterOf(touchProto, "radiusY");
  const onPoint = (event) => {
    if (!deg || !event.isTrusted) return;
    pin(event, mouseX, mouseY);
    if (pointer && event instanceof pointer) swap(event, "width", "height", pointerW, pointerH);
  };
  const onTouch = (event) => {
    if (!deg || !event.isTrusted) return;
    for (const list of [event.touches, event.changedTouches, event.targetTouches]) {
      for (let i = 0; i < (list?.length ?? 0); i++) {
        const touch = list[i];
        pin(touch, touchX, touchY);
        swap(touch, "radiusX", "radiusY", radiusX, radiusY);
      }
    }
  };
  for (const type of POINT_TYPES) window.addEventListener(type, onPoint, { capture: true, passive: true });
  for (const type of TOUCH_TYPES) window.addEventListener(type, onTouch, { capture: true, passive: true });
}

function angle() {
  const value = typeof screen !== "undefined" && screen.orientation ? screen.orientation.angle : window.orientation;
  const n = Number(value);
  return Number.isFinite(n) ? ((n % 360) + 360) % 360 : 0;
}

const want = () => (mode !== "auto" && !blocked() ? mode : "");

function pickDeg() {
  const target = want();
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (!target || !w || !h || (target === "landscape") === w > h) return 0;
  if (waitFor === target && performance.now() < waitUntil) return 0;
  const turn = ((target === "landscape" ? 90 : 0) - angle() + 360) % 360;
  if (turn === 90) return 90;
  if (turn === 270) return -90;
  return target === "landscape" ? 90 : -90;
}

function apply() {
  const next = pickDeg();
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (next === deg && (!next || (w === realW && h === realH))) return;
  deg = next;
  realW = w;
  realH = h;
  const root = document.documentElement;
  if (deg) {
    root.dataset.turn = String(deg);
    root.style.setProperty("--turn-w", `${h}px`);
    root.style.setProperty("--turn-h", `${w}px`);
  } else {
    delete root.dataset.turn;
    root.style.removeProperty("--turn-w");
    root.style.removeProperty("--turn-h");
  }
  changed();
}

function settle(target) {
  waitFor = target;
  waitUntil = target ? performance.now() + SETTLE_MS : 0;
  clearTimeout(settleTimer);
  if (target) settleTimer = setTimeout(apply, SETTLE_MS + 20);
}

function release() {
  lockSeq++;
  settle("");
  if (!locked) return;
  locked = "";
  try {
    screen.orientation.unlock();
  } catch {}
}

async function tryLock() {
  const target = want();
  const seq = ++lockSeq;
  const api = typeof screen !== "undefined" ? screen.orientation : null;
  if (target && typeof api?.lock === "function") {
    if (!deg) settle(target);
    try {
      await api.lock(target);
      if (seq === lockSeq && want() === target) {
        locked = target;
        if (!deg) settle(target);
      } else if (mode === "auto" && !locked) {
        try {
          api.unlock();
        } catch {}
      }
    } catch {
      if (seq === lockSeq) {
        locked = "";
        settle("");
        if (isFull() && fullOurs) {
          fullFailed = true;
          leaveFull();
        } else needFull();
      }
    }
  }
  if (seq === lockSeq) apply();
}

export function refreshTurn() {
  if (!installed) return;
  if (!want()) {
    release();
    apply();
    return;
  }
  if (locked === want()) apply();
  else tryLock();
}

const isFull = () => Boolean(document.fullscreenElement ?? document.webkitFullscreenElement);
const canFull = () => /Android/i.test(navigator.userAgent) && typeof screen.orientation?.lock === "function" && Boolean(document.fullscreenEnabled || document.webkitFullscreenEnabled);

const fullUsable = () => Boolean(want()) && locked !== want() && !isFull() && !fullDeclined && !fullFailed && canFull();

function enterFull() {
  fullArmed = false;
  if (!fullUsable()) return;
  const root = document.documentElement;
  const enter = root.requestFullscreen ?? root.webkitRequestFullscreen;
  fullOurs = true;
  try {
    enter.call(root, { navigationUI: "hide" })?.catch?.(() => {
      fullOurs = false;
    });
  } catch {
    fullOurs = false;
  }
}

function needFull() {
  if (!fullUsable()) return;
  if (navigator.userActivation?.isActive ?? true) enterFull();
  else fullArmed = true;
}

function leaveFull() {
  fullArmed = false;
  if (!fullOurs) return;
  fullOurs = false;
  if (!isFull()) return;
  try {
    (document.exitFullscreen ?? document.webkitExitFullscreen).call(document)?.catch?.(() => {});
  } catch {}
}

export function setTurnMode(value) {
  mode = turnMode(value);
  if (mode === "auto") leaveFull();
  else fullDeclined = false;
  refreshTurn();
}

export const turnLocked = () => locked;

export function startTurn({ mode: first = "auto", isBlocked = () => false, onChange = () => {} } = {}) {
  mode = turnMode(first);
  blocked = isBlocked;
  changed = onChange;
  if (!installed) {
    installed = true;
    patchRects();
    patchEvents();
    const turnNow = () => {
      apply();
      requestAnimationFrame(apply);
      setTimeout(apply, 250);
    };
    window.addEventListener("resize", apply);
    window.addEventListener("orientationchange", turnNow);
    screen.orientation?.addEventListener?.("change", turnNow);
    const onFull = () => {
      if (!isFull()) {
        if (want()) fullDeclined = true;
        fullOurs = false;
      }
      locked = "";
      if (want()) tryLock();
      else apply();
    };
    document.addEventListener("fullscreenchange", onFull);
    document.addEventListener("webkitfullscreenchange", onFull);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      fullDeclined = false;
      if (want() && !locked) tryLock();
    });
    const onGesture = (event) => {
      if (fullArmed && event.isTrusted) enterFull();
    };
    for (const type of ["pointerup", "touchend", "keydown"]) window.addEventListener(type, onGesture, { capture: true, passive: true });
  }
  refreshTurn();
}
