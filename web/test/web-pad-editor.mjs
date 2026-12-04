// 자율배치 에디터 헤드리스 시험(node 만, 화면·브라우저 없음): 데이터 모델·좌표·배율·색 계산, pixel-ui 색 교체, skin 조작부별 배율·색.
//   node --test web/test/web-pad-editor.mjs
import test from "node:test";
import assert from "node:assert/strict";

import {
  normalizeLayout, hasLayout, orientationKey, clampScale, scalePercent, scaleStep,
  clampCenter, snapCenter, colorChoices, colorHexOf, activeColorId, CONTROL_BY_ID,
  layoutSignature, CONTROLS, PadEditor, boxScale, stretchOf, setBox, sizeText, isStretched, STRETCH_MAX, separate,
  phoneKeypadGaps, PHONE_ROWS, PHONE_OLD_LAYOUT, PAIR_ORIENT, pairFromSingles, pairCenters,
} from "../src/js/pad-editor.js";
import * as PX from "../src/js/pixel-ui.js";
import { comboZone, comboHit, keyMargin } from "../src/js/pad.js";

test("comboHit: overlapping A·B faces — deep inside one button is that button only; band between stays A+B", () => {
  const key = (name, left, top, w) => ({ name, box: { left, top, width: w, height: w + 8 } });
  // 떨어진 기본 배치(빈 틈 10px): 예전과 같음
  const apart = comboZone([key("A", 110, 0, 80), key("B", 0, 0, 80)]);
  assert.equal(comboHit(apart, 95, 40), true); // 사이
  assert.equal(comboHit(apart, 150, 40), false); // A 가운데
  // 겹친 배치(반지름 50, 가운데 사이 60): B 가운데·A 가운데는 하나(예전에는 B 가운데도 A+B), 두 가장자리 가까운 곳은 A+B
  const over = comboZone([key("A", 60, 0, 100), key("B", 0, 0, 100)]);
  assert.equal(comboHit(over, 50, 50), false, "B 가운데");
  assert.equal(comboHit(over, 110, 50), false, "A 가운데");
  assert.equal(comboHit(over, 80, 85), true, "두 면 가장자리가 만나는 곳");
  assert.equal(keyMargin(84, 99), Math.min(40, 84 * 0.4));
});

test("separate pushes overlapping controls apart, keeps rigid groups, stays inside, reports leftovers", () => {
  const items = [
    { id: "a", x: 120, y: 100, w: 60, h: 66, shape: "round", group: 0 },
    { id: "b", x: 80, y: 130, w: 60, h: 66, shape: "round", group: 0 },
    { id: "dir", x: 70, y: 120, w: 80, h: 80, shape: "disc" },
  ];
  const left = separate(items, [], 400, 300);
  assert.deepEqual(left, []);
  const dir = items[2];
  const b = items[1];
  assert.ok(Math.hypot(dir.x - b.x, dir.y - (b.y - 33 + 30)) >= 70 - 0.5, "방향과 B 원이 떨어짐");
  assert.ok(Math.abs(items[0].x - items[1].x - 40) < 1e-6 && Math.abs(items[1].y - items[0].y - 30) < 1e-6, "A·B 서로 자리 그대로(한 덩어리)");
  for (const it of items) assert.ok(it.x - it.w / 2 >= 0 && it.x + it.w / 2 <= 400);
  // 자리가 모자라면 남은 짝을 알린다
  const tight = [{ id: "p", x: 50, y: 50, w: 100, h: 100, shape: "box" }, { id: "q", x: 50, y: 50, w: 100, h: 100, shape: "box" }];
  assert.ok(separate(tight, [], 110, 110).length > 0);
});

test("free ratio: old {scale} reads as same ratio, box multipliers sx·sy", () => {
  assert.deepEqual(boxScale({ scale: 1.3 }), { x: 1.3, y: 1.3 }); // 예전 저장 = 같은 비율
  assert.deepEqual(boxScale(undefined), { x: 1, y: 1 });
  assert.equal(isStretched({ scale: 1.3 }), false);
  const rec = setBox({}, 2.5, 1.25); // 키패드 가로 250%·세로 125%
  assert.equal(rec.scale, 1.25); // 그림 배율 = 작은 쪽
  assert.deepEqual(stretchOf(rec), { x: 2, y: 1 });
  assert.equal(sizeText(rec), "250×125%");
  setBox(rec, 1.25, 1.25); // 원래 비율 → 예전 형식으로
  assert.deepEqual(rec, { scale: 1.25 });
  assert.equal(sizeText(rec), "125%");
  const big = setBox({}, 9, 0.1); // 범위
  assert.equal(big.sx, STRETCH_MAX);
  assert.equal(big.sy, 0.75);
  assert.equal(big.scale, 0.75);
});

test("normalizeLayout keeps sx·sy (not for screen), drops same-ratio pairs", () => {
  const out = normalizeLayout({ "dir,keypad": { portrait: { controls: { keypad: { x: 0.5, y: 0.8, scale: 9, sx: 2.6, sy: 1.1 }, dir: { x: 0.2, y: 0.8, sx: 1.2, sy: 1.2 }, screen: { x: 0.5, y: 0.3, scale: 1.1, sx: 2, sy: 1 } } } } });
  const c = out["dir,keypad"].portrait.controls;
  assert.deepEqual(c.keypad, { x: 0.5, y: 0.8, scale: 1.1, sx: 2.6, sy: 1.1 });
  assert.deepEqual(c.dir, { x: 0.2, y: 0.8, scale: 1.2 });
  assert.deepEqual(c.screen, { x: 0.5, y: 0.3, scale: 1.1 }); // 화면은 비율 고정
});

test("pixel-ui rounded parts stretch by art pixels (scale unchanged)", () => {
  stubCanvas();
  const key = PX.renderKeypadKey({ label: "5", scale: 3, wide: 2, tall: 1 });
  const plain = PX.renderKeypadKey({ label: "5", scale: 3 });
  assert.equal(key.art.w, plain.art.w * 2); // 21 → 42 칸
  assert.equal(key.art.h, plain.art.h);
  assert.equal(key.scale, plain.scale); // 픽셀 배율 그대로(뭉개지지 않음)
  const pill = PX.renderPill({ label: "-", scale: 2, wide: 1.5 });
  assert.equal(pill.art.w, Math.round(31 * 1.5));
});

test("placeNode subtracts offsetParent origin (no jump in any container)", () => {
  const ed = new PadEditor();
  const mk = (opLeft, opTop) => ({ offsetParent: { getBoundingClientRect: () => ({ left: opLeft, top: opTop }) }, style: {} });
  const rect = { left: 0, top: 0, w: 800, h: 400 };
  // offsetParent 원점 = appRect 원점(.pad) → 보정 0
  const a = mk(0, 0);
  ed.placeNode(a, 100, 80, 20, 10, rect);
  assert.equal(a.style.left, "90px"); // 100 - 10 - 0
  assert.equal(a.style.top, "75px"); // 80 - 5 - 0
  // offsetParent 가 화면 중간(.face) → 그 원점만큼 빼 같은 화면 자리에 놓임
  const b = mk(40, 20);
  ed.placeNode(b, 100, 80, 20, 10, rect);
  assert.equal(b.style.left, "50px"); // 100 - 10 - 40
  assert.equal(b.style.top, "55px"); // 80 - 5 - 20
});

test("placeNode ignores offsetParent padding (absolute origin = padding box, safe-area keeps defaults in place)", () => {
  const ed = new PadEditor();
  const had = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ paddingLeft: "44px", paddingTop: "44px" });
  try {
    const node = { offsetParent: { clientLeft: 2, clientTop: 2, getBoundingClientRect: () => ({ left: 0, top: 0 }) }, style: {} };
    ed.placeNode(node, 100, 80, 20, 10, { left: 0, top: 0, w: 800, h: 400 });
    assert.equal(node.style.left, "88px"); // 100 - 10 - 테두리 2 (패딩 44 는 빼지 않음)
    assert.equal(node.style.top, "73px"); // 80 - 5 - 테두리 2
  } finally {
    if (had) globalThis.getComputedStyle = had; else delete globalThis.getComputedStyle;
  }
});

const PAL = PX.paletteOf({ body: "#101828", button: "#35406a", accent: "#6c93ff", ink: "#eef1f8", outline: "#05070e" });
const SIG = "a,b,dir";

test("orientationKey", () => {
  assert.equal(orientationKey(true), "landscape");
  assert.equal(orientationKey(false), "portrait");
});

test("layoutSignature = sorted present ids, screen excluded, deterministic", () => {
  assert.equal(layoutSignature(["dir", "a", "b"]), "a,b,dir");
  assert.equal(layoutSignature(["b", "a", "dir"]), "a,b,dir"); // 순서 무관
  assert.equal(layoutSignature(["dir", "a", "b", "screen"]), "a,b,dir"); // 화면 제외
  assert.equal(layoutSignature(["a", "a", "b"]), "a,b"); // 중복 제거
  assert.equal(layoutSignature([]), "default");
});

test("buttons are independent controls (a·b·c·d·rs), no face group", () => {
  const ids = CONTROLS.map((c) => c.id);
  for (const id of ["a", "b", "c", "d", "rs"]) assert.ok(ids.includes(id), `has ${id}`);
  assert.ok(!ids.includes("face"), "no face group");
  assert.equal(CONTROL_BY_ID.a.keys[0], "A");
  assert.equal(CONTROL_BY_ID.b.keys[0], "B");
});

test("normalizeLayout keeps valid per signature, drops unknown", () => {
  const raw = { [SIG]: { landscape: { controls: { a: { x: 0.4, y: 0.6, scale: 1.3, color: "accent" }, bogus: { x: 0.1 }, screen: { color: "x", scale: 1.2 } } } }, "": { landscape: { controls: { a: { x: 0.2 } } } } };
  const out = normalizeLayout(raw);
  assert.deepEqual(out[SIG].landscape.controls.a, { x: 0.4, y: 0.6, scale: 1.3, color: "accent" });
  assert.equal(out[SIG].landscape.controls.bogus, undefined);
  assert.equal("color" in out[SIG].landscape.controls.screen, false); // screen 은 색 없음
  assert.equal(out[SIG].landscape.controls.screen.scale, 1.2);
  assert.equal(out[SIG].portrait, undefined);
  assert.equal(out[""], undefined); // 빈 signature 키는 버림
});

test("soft keys are their own controls, outside the layout signature", () => {
  assert.equal(CONTROL_BY_ID.soft1.sig, false);
  assert.equal(CONTROL_BY_ID.soft2.sig, false);
  assert.deepEqual(CONTROL_BY_ID.soft1.keys, ["SOFT1"]);
  assert.ok(!CONTROL_BY_ID.keypad.keys.includes("SOFT1") && !CONTROL_BY_ID.keypad.keys.includes("SOFT2"), "keypad no longer scales soft keys");
});

test("normalizeLayout: legacy keypad record lends size·color to soft keys (no position)", () => {
  const out = normalizeLayout({ "dir,keypad": { portrait: { controls: { keypad: { x: 0.7, y: 0.8, scale: 1.25, color: "accent" } } } } });
  const c = out["dir,keypad"].portrait.controls;
  assert.deepEqual(c.soft1, { scale: 1.25, color: "accent" });
  assert.deepEqual(c.soft2, { scale: 1.25, color: "accent" });
  // 새 저장(소프트 키 값 있음)은 그대로
  const kept = normalizeLayout({ "dir,keypad": { portrait: { controls: { keypad: { x: 0.7, y: 0.8, scale: 1.25 }, soft1: { x: 0.1, y: 0.6 } } } } });
  assert.deepEqual(kept["dir,keypad"].portrait.controls.soft1, { x: 0.1, y: 0.6 });
  assert.deepEqual(kept["dir,keypad"].portrait.controls.soft2, { scale: 1.25 });
  // 키패드 크기·색이 없으면 아무것도 붙이지 않음
  const plain = normalizeLayout({ "dir,keypad": { portrait: { controls: { keypad: { x: 0.7, y: 0.8 } } } } });
  assert.equal(plain["dir,keypad"].portrait.controls.soft1, undefined);
});

test("normalizeLayout clamps ranges", () => {
  const out = normalizeLayout({ [SIG]: { portrait: { controls: { L: { x: 2, y: -1, scale: 9 } } } } });
  assert.equal(out[SIG].portrait.controls.L.x, 1);
  assert.equal(out[SIG].portrait.controls.L.y, 0);
  assert.equal(out[SIG].portrait.controls.L.scale, 2);
});

test("hasLayout checks signature + orientation", () => {
  const lay = normalizeLayout({ [SIG]: { landscape: { controls: { L: { x: 0.5 } } } } });
  assert.equal(hasLayout(lay, true, SIG), true);
  assert.equal(hasLayout(lay, false, SIG), false); // 세로 없음
  assert.equal(hasLayout(lay, true, "a,dir"), false); // 다른 집합
  assert.equal(hasLayout({}, true, SIG), false);
});

test("clampScale range", () => {
  assert.equal(clampScale(0.1), 0.75);
  assert.equal(clampScale(5), 2);
  assert.equal(clampScale(1.25), 1.25);
});

test("scalePercent", () => {
  assert.equal(scalePercent(1), 100);
  assert.equal(scalePercent(1.337), 134);
});

test("scaleStep moves by one device pixel and clamps", () => {
  assert.equal(scaleStep(1, 1, 10), 1.1);
  assert.equal(scaleStep(1, -1, 10), 0.9);
  assert.equal(scaleStep(2, 1, 10), 2); // 상한
  assert.equal(scaleStep(0.75, -1, 10), 0.75); // 하한
});

test("clampCenter keeps box inside, centers oversize", () => {
  assert.deepEqual(clampCenter(5, 5, 20, 20, 100, 100), { cx: 10, cy: 10 });
  assert.deepEqual(clampCenter(95, 95, 20, 20, 100, 100), { cx: 90, cy: 90 });
  assert.deepEqual(clampCenter(50, 50, 200, 100, 100, 80), { cx: 50, cy: 40 });
});

test("snapCenter off = unchanged, no guides", () => {
  const r = snapCenter(103, 57, 20, 20, { left: 0, top: 0, w: 200, h: 200 }, [], { snapOn: false });
  assert.equal(r.cx, 103);
  assert.equal(r.cy, 57);
  assert.equal(r.guides.length, 0);
});

test("snapCenter snaps to container center then grid", () => {
  const r = snapCenter(103, 57, 20, 20, { left: 0, top: 0, w: 200, h: 200 }, [], { snapOn: true, grid: 8, tol: 6 });
  assert.equal(r.cx, 100); // 테두리 가운데(100)로
  assert.ok(r.guides.some((g) => g.x === 100));
  assert.equal(r.cy % 8, 0); // 정렬선 없으면 8px 격자
});

test("snapCenter aligns to another control edge", () => {
  const others = [{ cx: 40, cy: 40, left: 30, right: 50, top: 30, bottom: 50 }];
  const r = snapCenter(43, 120, 20, 20, { left: 0, top: 0, w: 200, h: 200 }, others, { snapOn: true, tol: 6 });
  assert.equal(r.cx, 40); // 다른 조작부에 맞춰 당겨짐(왼쪽 가장자리 30 정렬)
  assert.ok(r.guides.some((g) => g.x === 30));
});

test("colorChoices = theme palette faces, deduped, stable ids", () => {
  const list = colorChoices(PAL);
  const ids = list.map((c) => c.id);
  assert.ok(ids.includes("accent"));
  assert.ok(ids.includes("cd"));
  assert.ok(ids.includes("pill"));
  assert.equal(new Set(list.map((c) => c.hex)).size, list.length); // 색 중복 없음
  assert.equal(colorHexOf(PAL, "accent"), PAL.ab.toLowerCase());
});

test("activeColorId = override else control default", () => {
  const a = CONTROL_BY_ID.a;
  assert.equal(activeColorId(a, { color: "cd" }), "cd");
  assert.equal(activeColorId(a, {}), "accent"); // A·B 기본 = 강조색
  assert.equal(activeColorId(a, undefined), "accent");
  assert.equal(activeColorId(CONTROL_BY_ID.c, {}), "cd"); // C·D 기본 = cd
});

test("recolorRoles rebuilds one role face, memoizes, no-op when empty", () => {
  const r = PX.recolorRoles(PAL, { ab: "#ff0000" });
  assert.notEqual(r, PAL);
  assert.equal(r.ab, "#ff0000");
  assert.equal(r.sh, PAL.sh); // 다른 역할은 그대로
  assert.notEqual(r.abHi, PAL.abHi); // 빛·옆면도 새 색 계열
  const r2 = PX.recolorRoles(PAL, { ab: "#ff0000" });
  assert.equal(r2, r); // 같은 입력 = 같은 객체(캐시)
  assert.equal(PX.recolorRoles(PAL, {}), PAL); // 지정 없으면 그대로
});

// 원형 패드(스틱) N2 그래픽: 받침 2단 그림자·방향 호·강조색 손잡이. 역할 맵(_art)으로 검사(canvas stub).
function stubCanvas() {
  if (globalThis.OffscreenCanvas) return;
  const ctx = {
    imageSmoothingEnabled: false,
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    putImageData() {},
    drawImage() {},
  };
  globalThis.OffscreenCanvas = class { constructor(w, h) { this.width = w; this.height = h; } getContext() { return ctx; } };
}
const roleSet = (render) => new Set(render._art.roles.filter(Boolean));

test("palette has 2-step shadow roles, darker than well", () => {
  for (const k of ["wellSh1", "wellSh2", "offSh1", "offSh2"]) assert.equal(typeof PAL[k], "string");
  assert.notEqual(PAL.wellSh1, PAL.well);
  assert.notEqual(PAL.wellSh1, PAL.wellSh2); // 2단(진한·옅은)
});

test("stick base idle = 2-step shadow + well, no body/ring, 1px outline only", () => {
  stubCanvas();
  const r = roleSet(PX.renderStickBase({ palette: PAL }));
  for (const k of ["outline", "wellSh1", "wellSh2", "well"]) assert.ok(r.has(k), `has ${k}`);
  for (const k of ["body", "bodyHi", "bodyLo2", "ring", "ringHi"]) assert.ok(!r.has(k), `no ${k}`);
});

test("stick base direction arc only while dragging", () => {
  stubCanvas();
  const idle = roleSet(PX.renderStickBase({ palette: PAL })); // 방향 없음(평소) = 호 없음
  assert.ok(!idle.has("ring") && !idle.has("ringHi"));
  const drag = roleSet(PX.renderStickBase({ state: "pressed", direction: "up", palette: PAL }));
  assert.ok(drag.has("ring") && drag.has("ringHi")); // 끌 때(방향 전달) 호(가운데 가장 밝음)
  const off = roleSet(PX.renderStickBase({ state: "disabled", direction: "up", palette: PAL }));
  assert.ok(!off.has("ring") && !off.has("ringHi")); // 비활성화 시 호 없음
});

test("stick base disabled uses off shadow steps", () => {
  stubCanvas();
  const r = roleSet(PX.renderStickBase({ state: "disabled", palette: PAL }));
  assert.ok(r.has("offSh1") && r.has("offSh2"));
});

test("stick knob is accent(ab)", () => {
  stubCanvas();
  const r = roleSet(PX.renderStickKnob({ palette: PAL }));
  assert.ok(r.has("ab"), "accent face");
  assert.ok(!r.has("btn"), "no button face");
});

// skin 조작부별 배율·색: DOM 없이 constructor + 순수 메서드만 시험(그리기 호출하지 않음).
test("skin per-control scale and color (no DOM draw)", async () => {
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => "" });
  globalThis.document = { documentElement: { dataset: {}, style: { getPropertyValue: () => "", setProperty() {} } } };
  const { Skin } = await import("../src/js/skin.js");
  const skin = new Skin({ pad: {}, dpad: {} });
  skin.dpr = 2;
  // 역할 매핑
  assert.equal(skin.roleOf("a"), "ab");
  assert.equal(skin.roleOf("c"), "cd");
  assert.equal(skin.roleOf("l"), "sh");
  assert.equal(skin.roleOf("start"), "pill");
  assert.equal(skin.roleOf("rs"), "rs");
  // 기본(override 없음) = scaleOf 그대로
  assert.equal(skin.effScale("A", 3), skin.scaleOf(3));
  // 배율 곱 → 기기 픽셀 정수
  skin.scaleMul = { A: 1.5 };
  assert.equal(skin.effScale("A", 3), Math.max(1, Math.round(skin.px(3) * 1.5)));
  // 색 지정 → recolor 팔레트, 없으면 원본
  skin.colorHex = { A: "#00ff00" };
  const pal = skin.paletteFor("a", "A");
  assert.notEqual(pal, skin.palette);
  assert.equal(pal.ab, "#00ff00");
  assert.equal(skin.paletteFor("b", "B"), skin.palette); // 지정 없는 part 는 원본
});

// 터치 스틱: 입력 상태는 즉시, 손잡이 redraw 만 rAF 1프레임 1회로 coalesce(입력 지연 없이 시각 비용만 줄임).
test("skin.stick coalesces redraw to one per frame, state immediate", async () => {
  const cbs = [];
  globalThis.requestAnimationFrame = (fn) => { cbs.push(fn); return cbs.length; };
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => "" });
  globalThis.document = { documentElement: { dataset: {}, style: { getPropertyValue: () => "", setProperty() {} } } };
  const { Skin } = await import("../src/js/skin.js");
  const skin = new Skin({ pad: {}, dpad: {} });
  skin.mode = "stick";
  let draws = 0;
  skin.drawDir = () => { draws += 1; };
  for (let i = 0; i < 100; i++) skin.stick(i / 100, 0, true); // 입력 100회(빠른 이동)
  assert.equal(draws, 0, "redraw 는 rAF 전에는 0회(move 마다 그리지 않음)");
  assert.equal(skin.stickState.x, 0.99, "상태는 즉시 최신(입력 저지연)");
  assert.equal(cbs.length, 1, "중복 rAF 예약 금지 — 한 프레임 1건만");
  cbs[0](); // 프레임 flush
  assert.equal(draws, 1, "한 프레임에 redraw 1회(100 입력 → 1 그리기)");
  skin.stick(0, 0, false); // 다음 프레임 예약
  assert.equal(cbs.length, 2);
  cbs[1]();
  assert.equal(draws, 2);
});

// 피처폰 키패드(.wmba, body[data-phonepad]) 직접 배치(0.14.3): 편집 · 직접 배치도 게임 화면과 같은 피처폰 키패드.
test("phone keypad controls: keypad carries portrait dir keys, CLR apart only in landscape phone, old layout not reused", () => {
  for (const k of ["UP", "LEFT", "RIGHT", "DOWN", "CLEAR", "OK", "N0"]) assert.ok(CONTROL_BY_ID.keypad.keys.includes(k), k);
  assert.deepEqual(CONTROL_BY_ID.clr.keys, ["CLEAR"]);
  assert.equal(CONTROL_BY_ID.clr.sig, false);
  assert.equal(CONTROL_BY_ID.clr.phone, "landscape");
  assert.deepEqual(PHONE_ROWS, { portrait: 7, landscape: 5 });
  assert.equal(PHONE_OLD_LAYOUT, "new");
  // 예전 저장에 없던 clr 도 정리 대상(모르는 값만 버림)
  const out = normalizeLayout({ "dir,keypad,phone": { landscape: { controls: { clr: { x: 0.1, y: 0.2, scale: 1.5, color: "accent" } } } } });
  assert.deepEqual(out["dir,keypad,phone"].landscape.controls.clr, { x: 0.1, y: 0.2, scale: 1.5, color: "accent" });
});

test("phoneKeypadGaps: same ratio = phone gap · stretch = key cells (floored, real art scale), gaps fill the box exactly", () => {
  const fit = { w: 40, h: 14 };
  const unit = 3;
  const gap = 2;
  const plain = phoneKeypadGaps({ unit, keyUnit: unit, fit, rows: 7, gap, box: { x: 1, y: 1 } });
  assert.equal(plain.key, fit.w * unit);
  assert.ok(Math.abs(plain.col - gap) < 1e-9 && Math.abs(plain.row - gap) < 1e-9);
  const baseW = 3 * fit.w * unit + 2 * gap;
  const baseH = 5 * fit.h * unit + 4 * gap;
  const width = (g) => 3 * g.key + 2 * g.col;
  const wide = phoneKeypadGaps({ unit, keyUnit: unit, fit, rows: 5, gap, box: { x: 2, y: 1 } });
  assert.equal(wide.key, 80 * unit);
  assert.ok(Math.abs(width(wide) - baseW * 2) < 1e-9, "box width = base × 2");
  // 그림 배율이 기기 픽셀 반올림으로 커져도(배율 0.75 → 실제 7/9) 상자 = 기본 × box — 키를 내림해 넘치지 않게.
  const big = phoneKeypadGaps({ unit, keyUnit: 7 / 3, fit, rows: 5, gap, box: { x: 844 / baseW, y: 0.75 } });
  assert.ok(Math.abs(width(big) - 844) < 1e-9 && big.col >= gap, `width ${width(big)} col ${big.col}`);
  // 같은 가로 상자에서 그림 배율이 바뀌어도(세로만 늘려 배율 1) 가로는 그대로
  const after = phoneKeypadGaps({ unit, keyUnit: unit, fit, rows: 5, gap, box: { x: 844 / baseW, y: 1.2 } });
  assert.ok(Math.abs(width(after) - 844) < 1e-9, `width ${width(after)}`);
  const tall = phoneKeypadGaps({ unit, keyUnit: unit, fit, rows: 5, gap, box: { x: 1, y: 1.5 } });
  assert.ok(Math.abs(5 * 21 * unit + 4 * tall.row - baseH * 1.5) < 1e-9, "box height = base × 1.5 (key 14 → 21 cells)");
  const narrow = phoneKeypadGaps({ unit, keyUnit: unit * 2, fit, rows: 7, gap, box: { x: 1, y: 1 } });
  assert.equal(narrow.col, gap, "keys bigger than box → gap stays");
});

test("PadEditor phone helpers: CLR apart (landscape phone) · keypad keys without CLR · dim soft keys shown · big = phone default", () => {
  const ed = new PadEditor();
  let phone = true;
  let land = true;
  ed.init({ body: { hasAttribute: (n) => n === "data-phonepad" && phone }, landscape: () => land, prefs: () => ({ padPlacement: "big" }) });
  const off = { hidden: false, hasAttribute: (n) => n === "data-off" };
  assert.equal(ed.active(CONTROL_BY_ID.clr), true);
  assert.ok(!ed.keysOf(CONTROL_BY_ID.keypad).includes("CLEAR"));
  assert.equal(ed.shown(CONTROL_BY_ID.soft1, off), true, "phone: unused soft key stays (dim)");
  assert.equal(ed.shown(CONTROL_BY_ID.a, off), false);
  assert.equal(ed.freeActive(true), false, "big on phone keypad = default phone layout");
  land = false;
  assert.equal(ed.active(CONTROL_BY_ID.clr), false, "portrait: CLR is in the keypad");
  assert.ok(ed.keysOf(CONTROL_BY_ID.keypad).includes("CLEAR"));
  phone = false;
  land = true;
  assert.equal(ed.active(CONTROL_BY_ID.clr), false, "old layout: CLR is in the keypad");
  assert.equal(ed.shown(CONTROL_BY_ID.soft1, off), false);
  assert.equal(ed.freeActive(true), true, "big elsewhere unchanged");
});

test("skin tile key (phone keypad): stretch widens tile cells, picked color recolors that key's face role", async () => {
  stubCanvas();
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => "" });
  globalThis.document = { documentElement: { dataset: {}, style: { getPropertyValue: () => "", setProperty() {} } }, createElement: () => new globalThis.OffscreenCanvas(1, 1) };
  const { Skin } = await import("../src/js/skin.js");
  const skin = new Skin({ pad: { querySelector: () => ({}) }, dpad: {} });
  let last = null;
  skin.paint = (host, render) => { last = render; };
  skin.dpr = 1;
  skin.art = 2;
  skin.keyFit = { mode: "phone", w: 24, h: 13 };
  skin.setKeyTone(3);
  skin.drawKey("N5");
  const plain = last;
  assert.equal(plain.art.w, 24);
  skin.stretch = { N5: { x: 1.5, y: 1 } };
  skin.drawKey("N5");
  assert.equal(last.art.w, 36);
  assert.equal(last.art.h, 13);
  skin.stretch = {};
  skin.drawKey("N5");
  assert.equal(last, plain, "same look = same cached render");
  skin.colorHex = { N5: "#00ff00" };
  skin.drawKey("N5");
  assert.notEqual(last, plain, "picked color = other palette");
  assert.ok(new Set(last._art.roles.filter(Boolean)).has("kn"), "tone role kept (recolored)");
  skin.drawKey("N1");
  const other = last;
  skin.colorHex = {};
  skin.drawKey("N1");
  assert.equal(last, other, "color only on the picked key");
});

test("L·R pair (portrait only): one control over L·R, outside the signature, keys L·R, kept only in portrait records", () => {
  const lr = CONTROL_BY_ID.lr;
  assert.deepEqual(lr.pair, ["L", "R"]);
  assert.deepEqual(lr.keys, ["L", "R"]);
  assert.equal(lr.sig, false);
  assert.equal(PAIR_ORIENT, "portrait");
  const ids = CONTROLS.map((c) => c.id);
  assert.ok(ids.indexOf("lr") > ids.indexOf("L") && ids.indexOf("lr") > ids.indexOf("R"), "placed after L·R (positionAll order)");
  const sig = "L,R,SELECT,START,a,b,dir";
  const out = normalizeLayout({ [sig]: {
    portrait: { controls: { lr: { x: 0.5, y: 0.2, dx: 0.7, dy: 0, scale: 1.25, color: "accent" } } },
    landscape: { controls: { lr: { x: 0.5, y: 0.2, dx: 0.7, dy: 0 }, L: { x: 0.1, y: 0.1 } } },
  } });
  assert.deepEqual(out[sig].portrait.controls.lr, { x: 0.5, y: 0.2, dx: 0.7, dy: 0, scale: 1.25, color: "accent" });
  assert.equal(out[sig].landscape.controls.lr, undefined, "landscape keeps L·R apart");
  assert.deepEqual(out[sig].landscape.controls.L, { x: 0.1, y: 0.1 });
  const wild = normalizeLayout({ [sig]: { portrait: { controls: { lr: { x: 0.5, y: 0.2, dx: 3, dy: -2, sx: 2.5, sy: 1 } } } } });
  assert.deepEqual(wild[sig].portrait.controls.lr, { x: 0.5, y: 0.2, dx: 1, dy: -1, scale: 1, sx: 2.5, sy: 1 });
});

test("pairFromSingles: old portrait L·R records → one pair record, both centers stay where they were", () => {
  const def = { x: 0.5, y: 0.3, dx: 0.6, dy: 0 };
  // 둘 다 자리 있음: 가운데의 가운데 + 차이(다른 줄이어도 그대로 — 화면에서 안 움직임)
  const both = pairFromSingles({ x: 0.2, y: 0.4 }, { x: 0.9, y: 0.5 }, def);
  assert.ok(Math.abs(both.x - 0.55) < 1e-9 && Math.abs(both.y - 0.45) < 1e-9 && Math.abs(both.dx - 0.7) < 1e-9 && Math.abs(both.dy - 0.1) < 1e-9, JSON.stringify(both));
  assert.ok(Math.abs(both.x - both.dx / 2 - 0.2) < 1e-9 && Math.abs(both.x + both.dx / 2 - 0.9) < 1e-9, "L·R centers unchanged");
  // 한쪽만 자리: 다른 쪽은 기본 자리(def 가운데 ± dx/2)
  const one = pairFromSingles({ x: 0.3, y: 0.6 }, undefined, def);
  assert.ok(Math.abs(one.x - (0.3 + 0.8) / 2) < 1e-9 && Math.abs(one.dx - 0.5) < 1e-9 && Math.abs(one.dy - (0.3 - 0.6)) < 1e-9, JSON.stringify(one));
  // 값이 없으면 기본 묶음
  assert.deepEqual(pairFromSingles(undefined, undefined, def), { x: 0.5, y: 0.3, dx: 0.6, dy: 0 });
  // 크기만(예전 scale 만 저장): 자리는 기본, 크기 = 큰 쪽
  assert.deepEqual(pairFromSingles({ scale: 1.25 }, { scale: 1.5 }, def), { x: 0.5, y: 0.3, dx: 0.6, dy: 0, scale: 1.5 });
  // 크기 = 상자(가로 × 세로)가 큰 쪽, 같으면 L · 색 = L 먼저, 없으면 R
  assert.deepEqual(pairFromSingles({ x: 0.2, y: 0.3, scale: 1.2, color: "pill" }, { x: 0.8, y: 0.3, scale: 1.2, color: "accent" }, def), { x: 0.5, y: 0.3, dx: 0.6000000000000001, dy: 0, scale: 1.2, color: "pill" });
  const wide = pairFromSingles({ x: 0.2, y: 0.3, scale: 1.5 }, { x: 0.8, y: 0.3, scale: 1, sx: 2.5, sy: 1, color: "rs" }, def);
  assert.equal(wide.scale, 1);
  assert.equal(wide.sx, 2.5);
  assert.equal(wide.sy, 1);
  assert.equal(wide.color, "rs");
});

test("pairCenters: keeps the L→R gap, fits the box on screen, narrows the gap only when both cannot fit", () => {
  const a = { w: 60, h: 20 };
  // 그대로: L = 가운데 − 간격/2, R = 가운데 + 간격/2
  const plain = pairCenters(200, 100, { x: 300, y: 0 }, a, a, 400, 800);
  assert.deepEqual([plain.l.cx, plain.r.cx, plain.l.cy, plain.cx], [50, 350, 100, 200]);
  // 끌어서 오른쪽 끝을 넘으면 둘이 함께 들어옴(간격 그대로)
  const pushed = pairCenters(260, 100, { x: 300, y: 0 }, a, a, 400, 800);
  assert.equal(pushed.r.cx - pushed.l.cx, 300);
  assert.equal(pushed.r.cx + 30, 400, "R right edge on the screen edge");
  assert.equal(pushed.cx, 220, "pair center moved in with the box");
  // 버튼이 커서 나란히 안 들어가면 간격만 좁힘(화면 폭 안)
  const big = { w: 180, h: 40 };
  const tight = pairCenters(200, 100, { x: 300, y: 0 }, big, big, 400, 800);
  assert.equal(tight.r.cx - tight.l.cx, 220);
  assert.equal(tight.l.cx - 90, 0);
  assert.equal(tight.r.cx + 90, 400);
  // 세로 차이(dy)도 그대로, 위로 넘치면 함께 내려옴
  const rows = pairCenters(200, 5, { x: 200, y: 40 }, a, a, 400, 800);
  assert.equal(rows.r.cy - rows.l.cy, 40);
  assert.equal(rows.l.cy - 10, 0);
});

test("PadEditor L·R pair: on only in portrait custom/editing with both L·R shown — L·R then off, landscape/big/default unchanged", () => {
  const ed = new PadEditor();
  let land = false;
  let place = "custom";
  const nodes = { ".key--l": { hidden: false, offsetParent: {}, hasAttribute: () => false }, ".key--r": { hidden: false, offsetParent: {}, hasAttribute: () => false } };
  ed.init({ body: { hasAttribute: () => false }, landscape: () => land, prefs: () => ({ padPlacement: place }), pad: () => ({ querySelector: (s) => nodes[s] ?? null }), el: () => ({}) });
  const lr = CONTROL_BY_ID.lr;
  assert.equal(ed.active(lr), true, "portrait custom: pair");
  assert.equal(ed.active(CONTROL_BY_ID.L), false);
  assert.equal(ed.active(CONTROL_BY_ID.R), false);
  assert.equal(ed.shown(lr, null), true);
  assert.equal(ed.node(lr), null, "pair has no node of its own");
  land = true;
  assert.equal(ed.active(lr), false, "landscape: L·R apart");
  assert.equal(ed.active(CONTROL_BY_ID.L), true);
  land = false;
  place = "big";
  assert.equal(ed.active(lr), false, "big preset: L·R apart (own grouping)");
  ed.editing = true;
  assert.equal(ed.active(lr), true, "editing (entered from big/default) = custom");
  ed.editing = false;
  place = "custom";
  nodes[".key--r"].offsetParent = null;
  assert.equal(ed.active(lr), false, "R not shown (wmba · keypad set) → no pair");
  assert.equal(ed.active(CONTROL_BY_ID.L), true);
});

test("portrait phone keypad: soft keys attach to the keypad — old portrait soft records dropped (back to the attached default), landscape/old layout keep them", () => {
  assert.equal(CONTROL_BY_ID.soft1.keypad, "portrait");
  assert.equal(CONTROL_BY_ID.soft2.keypad, "portrait");
  assert.deepEqual([CONTROL_BY_ID.soft1.cell, CONTROL_BY_ID.soft2.cell], ["N1", "N3"], "top-row side cells = columns 1 · 3");
  const moved = { x: 0.12, y: 0.31, scale: 1.5, color: "accent" };
  const out = normalizeLayout({
    "keypad,phone": { portrait: { controls: { keypad: { x: 0.5, y: 0.7, scale: 1.25, color: "rs" }, soft1: moved, soft2: { x: 0.9, y: 0.3 } } } },
    "dir,keypad,phone": { landscape: { controls: { keypad: { x: 0.7, y: 0.6 }, soft1: moved } } },
    "dir,keypad": { portrait: { controls: { keypad: { x: 0.7, y: 0.8 }, soft1: moved } } },
  });
  const p = out["keypad,phone"].portrait.controls;
  assert.equal(p.soft1, undefined, "portrait phone: moved soft L dropped");
  assert.equal(p.soft2, undefined, "portrait phone: moved soft R dropped");
  assert.deepEqual(p.keypad, { x: 0.5, y: 0.7, scale: 1.25, color: "rs" }, "keypad record kept (no lending to soft keys)");
  assert.deepEqual(out["dir,keypad,phone"].landscape.controls.soft1, moved, "landscape phone: soft keys stay apart");
  assert.deepEqual(out["dir,keypad"].portrait.controls.soft1, moved, "old (non-phone) layout untouched");
});

test("PadEditor soft keys: attached in portrait phone (no own frame, keypad carries SOFT1·SOFT2 with CLR), apart in landscape phone · non-phone", () => {
  const ed = new PadEditor();
  let phone = true;
  let land = false;
  ed.init({ body: { hasAttribute: (n) => n === "data-phonepad" && phone }, landscape: () => land, prefs: () => ({ padPlacement: "custom" }), pad: () => ({ querySelector: () => null }), el: () => ({}) });
  const dim = { hidden: false, hasAttribute: (n) => n === "data-off" };
  assert.equal(ed.softAttached(), true);
  assert.equal(ed.active(CONTROL_BY_ID.soft1), false);
  assert.equal(ed.shown(CONTROL_BY_ID.soft2, dim), false, "no frame of its own");
  const keys = ed.keysOf(CONTROL_BY_ID.keypad);
  for (const k of ["SOFT1", "SOFT2", "CLEAR", "N1", "UP"]) assert.ok(keys.includes(k), k);
  assert.ok(!CONTROL_BY_ID.keypad.keys.includes("SOFT1"), "static key list unchanged");
  land = true;
  assert.equal(ed.softAttached(), false);
  assert.equal(ed.active(CONTROL_BY_ID.soft1), true, "landscape phone: soft keys apart");
  assert.equal(ed.shown(CONTROL_BY_ID.soft1, dim), true);
  assert.ok(!ed.keysOf(CONTROL_BY_ID.keypad).includes("SOFT1") && !ed.keysOf(CONTROL_BY_ID.keypad).includes("CLEAR"));
  phone = false;
  land = false;
  assert.equal(ed.active(CONTROL_BY_ID.soft1), true, "old layout (no phone keypad): soft keys apart");
  assert.ok(!ed.keysOf(CONTROL_BY_ID.keypad).includes("SOFT1"));
});
