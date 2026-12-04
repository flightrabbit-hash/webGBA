// 게임패드 배치 시험(node 만, 앱 · 브라우저 없음): 키 설정 Gamepad:N 으로 버튼 · 빨리 감기 · 메뉴 바꾸기, 기본 배치에서 가져간 번호 빼기,
// 축은 그대로, 표준 아닌 패드 hat(axes 9), 진동(vibrationActuator) 호출.
//   node --test tools/test/player-pad.mjs
import test from "node:test";
import assert from "node:assert/strict";

const pads = [];
Object.defineProperty(globalThis, "navigator", { value: { getGamepads: () => pads }, configurable: true });
globalThis.window ??= globalThis;
globalThis.window.__TAURI__ ??= { core: { invoke: async () => null } };
globalThis.requestAnimationFrame ??= () => 0;
globalThis.cancelAnimationFrame ??= () => {};

const { DEFAULT_KEYS, GBA_LAYOUT, hatDirs, layoutKeys, Player } = await import("../../src-bundle/src/js/app/player.js");

const pad = ({ pressed = [], axes = [0, 0, 0, 0], mapping = "standard", rumble = null } = {}) => ({
  index: 0,
  id: "test pad",
  mapping,
  axes,
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) })),
  vibrationActuator: rumble,
});

function player(keys = {}) {
  const p = new Player({ canvas: { getContext: () => ({ createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }) }) } });
  p.setLayout(GBA_LAYOUT, layoutKeys(GBA_LAYOUT, { ...DEFAULT_KEYS, ...keys }));
  return p;
}

const bitsWith = (p, gp) => {
  pads.length = 0;
  pads.push(gp);
  return p.padBits();
};
const bit = (p, id) => p.bitOf.get(id);

test("기본 = 표준 배치(A = 0, B = 1, 십자 12~15, 왼쪽 스틱)", () => {
  const p = player();
  assert.equal(bitsWith(p, pad({ pressed: [0] })), bit(p, "A"));
  assert.equal(bitsWith(p, pad({ pressed: [1] })), bit(p, "B"));
  assert.equal(bitsWith(p, pad({ pressed: [12] })), bit(p, "UP"));
  assert.equal(bitsWith(p, pad({ axes: [-1, 0, 0, 0] })), bit(p, "LEFT"));
});

test("A · B 바꾸기(A = Gamepad:1, B = Gamepad:0) — 기본 번호는 빠짐", () => {
  const p = player({ A: ["KeyZ", "Gamepad:1"], B: ["KeyX", "Gamepad:0"] });
  assert.equal(bitsWith(p, pad({ pressed: [1] })), bit(p, "A"));
  assert.equal(bitsWith(p, pad({ pressed: [0] })), bit(p, "B"));
  assert.ok(p.keymap.has("KeyZ") && !p.keymap.has("Gamepad:1"), "키보드 키는 그대로, Gamepad 코드는 keymap 에 넣지 않음");
});

test("한 버튼만 바꾸면 그 번호는 다른 버튼 기본에서 빠짐(A = Gamepad:1 → B 는 패드 없음)", () => {
  const p = player({ A: ["KeyZ", "Gamepad:1"] });
  assert.equal(bitsWith(p, pad({ pressed: [1] })), bit(p, "A"));
  assert.equal(bitsWith(p, pad({ pressed: [0] })), 0);
});

test("방향 버튼을 바꿔도 스틱 축은 남음", () => {
  const p = player({ UP: ["ArrowUp", "Gamepad:3"] });
  assert.equal(bitsWith(p, pad({ pressed: [3] })), bit(p, "UP"));
  assert.equal(bitsWith(p, pad({ axes: [0, -1, 0, 0] })), bit(p, "UP"));
  assert.equal(bitsWith(p, pad({ pressed: [12] })), 0);
});

test("빨리 감기 = 패드 버튼(누르는 동안), 그 번호는 L 기본(4 · 6)에서 빠짐", () => {
  const p = player({ FAST: ["Space", "Gamepad:6"] });
  pads.length = 0;
  pads.push(pad({ pressed: [6] }));
  p.rsPadTick();
  assert.equal(p.fastPad, true);
  assert.ok(p.speed > 1);
  assert.equal(p.padBits() & bit(p, "L"), 0);
  pads[0] = pad();
  p.rsPadTick();
  assert.equal(p.fastPad, false);
});

test("메뉴 = 패드 버튼(누를 때 한 번) · 키보드 키", () => {
  const p = player({ HOSTMENU: ["KeyM", "Gamepad:9"] });
  let n = 0;
  p.onMenu = () => n++;
  pads.length = 0;
  pads.push(pad({ pressed: [9] }));
  p.menuPadTick();
  p.menuPadTick();
  assert.equal(n, 1, "누르고 있는 동안 한 번");
  assert.equal(p.padBits() & bit(p, "START"), 0, "START 기본 9 는 빠짐");
  pads[0] = pad();
  p.menuPadTick();
  p.keyDown("KeyM");
  p.keyUp("KeyM");
  assert.equal(n, 2);
  assert.equal(p.held, 0, "메뉴 키는 게임 버튼이 아님");
});

test("표준 아닌 패드 hat(axes 9) 8방향 · 가운데", () => {
  const axes = (v) => [0, 0, 0, 0, 0, 0, 0, 0, 0, v];
  assert.deepEqual(hatDirs(pad({ mapping: "", axes: axes(-1) })), ["up"]);
  assert.deepEqual(hatDirs(pad({ mapping: "", axes: axes(-3 / 7) })), ["right"]);
  assert.deepEqual(hatDirs(pad({ mapping: "", axes: axes(5 / 7) })), ["left"]);
  assert.deepEqual(hatDirs(pad({ mapping: "", axes: axes(1) })), ["up", "left"]);
  assert.deepEqual(hatDirs(pad({ mapping: "", axes: axes(9 / 7) })), [], "가운데(범위 밖)");
  assert.deepEqual(hatDirs(pad({ mapping: "", axes: axes(0) })), [], "0 은 방향 아님");
  assert.deepEqual(hatDirs(pad({ mapping: "standard", axes: axes(-1) })), [], "표준 배치는 읽지 않음");
  const p = player();
  assert.equal(bitsWith(p, pad({ mapping: "", axes: axes(1 / 7) })), bit(p, "DOWN"));
});

test("진동 = vibrationActuator.playEffect(dual-rumble), 끄면 안 함", () => {
  const calls = [];
  const rumble = { playEffect: (type, params) => (calls.push([type, params]), Promise.resolve("complete")) };
  const p = player();
  pads.length = 0;
  pads.push(pad({ rumble }), pad());
  assert.equal(p.rumble(1, 0.5, 300), 1);
  assert.deepEqual(calls[0], ["dual-rumble", { duration: 300, strongMagnitude: 1, weakMagnitude: 0.5 }]);
  p.rumble(2, -1, 99999);
  assert.deepEqual(calls[1][1], { duration: 5000, strongMagnitude: 1, weakMagnitude: 0 });
  p.rumbleOn = false;
  assert.equal(p.rumble(1), 0);
  assert.equal(calls.length, 2);
});

test("wmba 키 배치 버전: 옛 설정 = wmba 게임 키 · keypad 터치 배치만 지움, 다른 게임 그대로, 한 번만", async () => {
  const { isWmbaInput, WMBA_KEYS_VERSION, wmbaKeysReset } = await import("../../src-bundle/src/js/app/player.js");
  const old = {
    keys: { A: ["KeyZ"] },
    gameKeys: { "com.example.wmba": { OK: ["KeyO"], N1: ["Digit1"] }, "com.example.fight": { P: ["KeyU"] } },
    padLayout: { "dir,keypad": { portrait: { controls: {} } }, "a,b,dir": { portrait: { controls: {} } } },
  };
  const got = wmbaKeysReset(old);
  assert.equal(got.removed, 2);
  assert.deepEqual(got.patch, { wmbaKeysVersion: WMBA_KEYS_VERSION, gameKeys: { "com.example.fight": { P: ["KeyU"] } }, padLayout: { "a,b,dir": { portrait: { controls: {} } } } });
  assert.equal(wmbaKeysReset({ ...old, ...got.patch }), null, "새 버전이면 다시 지우지 않음(사용자가 다시 바꾼 값 유지)");
  assert.deepEqual(wmbaKeysReset({}), { patch: { wmbaKeysVersion: WMBA_KEYS_VERSION }, removed: 0 }, "설정이 없으면 버전만");
  // 웹 0.14.3 피처폰 키패드 직접 배치(signature 에 phone)는 새 키패드로 만든 값 — wmba 를 처음 열 때도 남김
  const phone = wmbaKeysReset({ padLayout: { "keypad,phone": { portrait: { controls: {} } }, "dir,keypad,phone": { landscape: { controls: {} } }, "dir,keypad": { portrait: { controls: {} } } } });
  assert.equal(phone.removed, 1);
  assert.deepEqual(Object.keys(phone.patch.padLayout), ["keypad,phone", "dir,keypad,phone"]);
  assert.ok(isWmbaInput({ buttons: [{ id: "SOFT1" }, { id: "OK" }] }));
  assert.ok(!isWmbaInput(GBA_LAYOUT));
});
