// 직접 배치(패드 자율배치 에디터) 조작부 시험(헤드리스, 로컬 서버 tools/test/mp-local.mjs 가 web/dist 를 내줌, 롬 없는 예제만).
//   node web/test/web-pad-layout.mjs [--dist <web/dist>] [--engine chromium|webkit] [--only soft] [--shots <캡처 폴더>]
// soft = .wmba 직접 배치 = 게임 화면과 같은 피처폰 키패드(0.14.3, 세로 = 스틱 없이 7줄 · 가로 = 스틱 칸 위 CLR):
//        편집 시작 자리 = 게임 화면 자리 · 가로 소프트 키(soft1·soft2) · CLR 은 키패드와 따로인 조작부(테두리·이름 따로 · 옮기기·크기 따로,
//        키패드를 옮기거나 키워도 그대로) · 세로 소프트 키는 키패드에 붙음(테두리 없음 · 키패드 맨 윗줄 1·3열 칸 · 키패드를 옮기거나 키우거나
//        늘이면 함께 · 저장에 따로 없음 · 예전에 따로 옮긴 세로 저장은 붙은 기본 자리로) · 레이아웃 키 "keypad,phone"(세로) ·
//        "dir,keypad,phone"(가로) · 저장 → 다시 열기 그 자리 · 0.14.2 옛 저장("dir,keypad", 스틱 + 키패드)은 지우지 않고 쓰지 않음.
// stretch = 자유 비율(가로·세로 따로): 변 손잡이로 키패드를 화면 가로 100%(가로 화면은 상한 400%) · 세로를 바꿔도 가로 그대로 ·
//        키는 칸 수로 늘어 픽셀 그대로(캔버스 css 크기 × dpr = 캔버스 픽셀, 배율 정수) · 크기 표시·"원래 비율" · 저장 → 다시 열기 같은 상자 ·
//        누르는 자리(pad.measure)도 늘어난 키 · 방향 조작부 가로만 늘이기(그림 그대로·상자만, 가로 피처폰) · 화면은 변 손잡이 없음 ·
//        카드 한 줄 버튼·값 위·아래 일치, 글자 잉크 세로 가운데(1 기기 픽셀 이내).
// pair = 세로 직접 배치의 L·R 묶음(0.14.3): 테두리 하나(L · R) · L 또는 R 을 끌면 둘이 함께(서로 간격 그대로) · 둘 사이 빈 곳은 잡지 않음 ·
//        모서리 · 변 손잡이 = 두 버튼 같은 크기 · 저장 = 묶음 레코드 하나(lr, L·R 따로 없음) → 다시 열기 그 자리 · 예전 세로 저장(L·R 따로)은
//        두 버튼 가운데 그대로 묶음으로 읽음(크기 = 큰 쪽) · 가로는 L·R 따로(L 을 끌어도 R 그대로, 저장 L·R).
// big = "크게" 배치: 커진 버튼끼리·게임 화면과 겹치지 않음(A·B·C·D = 위쪽 원, 방향 = 원, 나머지 = 상자) · B 가운데 = B 만,
//        A 가운데 = A 만(전에는 A 가 B 를 덮어 A+B) · 자유 배치에서도 버튼 상자 밖 여백(기본 배치와 같은 식)을 누르면 그 버튼,
//        여백 밖(게임 화면 가운데)은 pad 가 받지 않음 · .wmba 는 피처폰 키패드 기본 배치 그대로(이미 남은 칸 가득).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { packWgba } from "../../src-bundle/src/js/core/wgba-format.js";
import { startLocal } from "../../tools/test/mp-local.mjs";
import { decodePng } from "./png.mjs";

const args = process.argv.slice(2);
const opt = {};
for (let i = 0; i < args.length; i++) opt[args[i].replace(/^--/, "")] = args[++i];
const ENGINE = opt.engine ?? "chromium";
const ONLY = new Set(String(opt.only ?? "soft,stretch,big,pair").split(","));
const SHOTS = opt.shots ?? "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const require = createRequire(process.env.PLAYWRIGHT_DIR ? path.join(process.env.PLAYWRIGHT_DIR, "noop.js") : import.meta.url);
const pw = require("playwright-core");
const results = [];
const ok = (name, pass, detail = "") => {
  results.push({ name, pass: Boolean(pass), detail });
  console.log(`${pass ? "통과" : "실패"} ${name}${detail ? ` — ${detail}` : ""}`);
};

const examples = fileURLToPath(new URL("../../docs/wgba/examples/", import.meta.url));
const read = (name, file) => fs.readFileSync(path.join(examples, name, file));
const pack = async (name, patch = {}) => {
  const manifest = { ...JSON.parse(read(name, "manifest.json")), ...patch };
  const js = fs.existsSync(path.join(examples, name, "game.js")) ? read(name, "game.js") : null;
  return Buffer.from((await packWgba({ wasm: read(name, "game.wasm"), manifest, ...(js ? { js } : {}) })).bytes);
};
// .wmba 와 같은 설명서(방향·소프트 키·숫자 키패드, 세로 화면).
const MOBILE = { preset: "none", dpad: "both", buttons: [["OK", "ok", "Enter"], ["CLR", "clear", "Backspace"], ["SOFT1", "soft1", "BracketLeft"], ["SOFT2", "soft2", "BracketRight"], ["RIGHT", "right", "ArrowRight"], ["LEFT", "left", "ArrowLeft"], ["UP", "up", "ArrowUp"], ["DOWN", "down", "ArrowDown"], ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((n) => [`N${n}`, `num${n}`, `Digit${n}`]), ["STAR", "star", "NumpadMultiply"], ["HASH", "hash", "NumpadDivide"]].map(([id, role, code]) => ({ id, role, code })) };
const GAME = { file: "pl-mob.wmba", bytes: await pack("hello-script", { id: "com.example.padlayout", input: MOBILE, screen: { width: 240, height: 320 }, group: "mobile" }) };
const btn = (list) => list.map(([id, role, bit]) => ({ id, role, bit }));
const FIGHT = { preset: "none", dpad: "opposite", buttons: btn([["UP", "up", 6], ["DOWN", "down", 7], ["LEFT", "left", 5], ["RIGHT", "right", 4], ["P", "a", 0], ["K", "b", 1], ["BEAST", "c", 10], ["BTN4", "d", 11], ["START", "start", 3], ["COIN", "select", 2]]), rs: [{ buttons: ["P", "K"], hold: 6 }] };
const BIG_GAMES = {
  gba: { file: "pl-gba.wgba", bytes: await pack("hello-webapi") },
  fight: { file: "pl-fight.wgba", bytes: await pack("hello-webapi", { id: "com.example.padfight", input: FIGHT, display: { aspect: "4:3" } }) },
  mob: GAME,
};

const dist = opt.dist ? path.resolve(opt.dist) : undefined;
const local = await startLocal(dist ? { dist } : {});
const launchOpt = ENGINE === "webkit" ? { headless: true } : { executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true };
const browser = await pw[ENGINE].launch(launchOpt);
const errors = [];

async function newPage({ width, height, prefs = {} }) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, reducedMotion: "reduce", serviceWorkers: "block" });
  await context.addInitScript((prefs) => {
    Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
    if (window !== window.top) return;
    localStorage.setItem("webgba.installHint", "1");
    if (!localStorage.getItem("webgba.prefs")) localStorage.setItem("webgba.prefs", JSON.stringify({ lang: "ko", pad: "on", padSet: true, ...prefs }));
    // 합성 포인터(시험)는 실제 포인터가 아니라 setPointerCapture 가 예외를 낸다 — 시험에서만 무시.
    Element.prototype.setPointerCapture = function () {};
  }, prefs);
  for (const g of Object.values(BIG_GAMES)) await context.route(`**/${g.file}`, (route) => route.fulfill({ body: g.bytes, contentType: "application/octet-stream" }));
  const page = await context.newPage();
  // 예제 게임(hello-script)이 격리 틀 안에서 localStorage 를 읽다 나는 오류·R2·SW 차단은 시험 대상 밖.
  page.on("pageerror", (e) => {
    if (!/r2\.dev|[Ss]ervice ?[Ww]orker|sandboxed/.test(e.message)) errors.push(e.message);
  });
  await page.goto(local.base);
  await page.waitForFunction(() => document.documentElement.dataset.ready === "1", null, { timeout: 30000 });
  return { context, page };
}

async function openGame(page, game = GAME) {
  await page.evaluate(async (file) => {
    const buf = await (await fetch(`/${file}`)).arrayBuffer();
    await window.webgba.openFiles([new File([buf], file)]);
  }, game.file);
  await page.waitForFunction(() => window.webgba.state.game && !window.webgba.state.opening, null, { timeout: 30000 });
  await page.waitForTimeout(300);
}

async function closeGame(page) {
  await page.evaluate(() => window.webgba.closeGame());
  await page.waitForTimeout(200);
}

// 조작부 상자(.app 기준 px)·가운데 비율.
const boxes = (page) => page.evaluate(() => {
  const app = document.getElementById("app").getBoundingClientRect();
  const sel = { dir: "[data-dpad]", keypad: ".keypad", soft1: ".key--soft1", soft2: ".key--soft2", screen: ".stage", n1: '.keypad [data-key="N1"]', n3: '.keypad [data-key="N3"]', clr: '.keypad [data-key="CLEAR"]', up: '.keypad [data-key="UP"]' };
  const out = {};
  for (const [id, s] of Object.entries(sel)) {
    const n = document.querySelector(s);
    if (!n || n.offsetParent === null) continue;
    const r = n.getBoundingClientRect();
    if (r.width < 1) continue;
    out[id] = { l: r.left - app.left, t: r.top - app.top, w: r.width, h: r.height, cx: +((r.left + r.width / 2 - app.left) / app.width).toFixed(3), cy: +((r.top + r.height / 2 - app.top) / app.height).toFixed(3) };
  }
  return out;
});
const overlap = (a, b) => a && b && a.l < b.l + b.w && b.l < a.l + a.w && a.t < b.t + b.h && b.t < a.t + a.h;
const near = (a, b, tol = 0.01) => Math.abs(a - b) <= tol;

// 편집 테두리에서 합성 포인터로 끌기(손가락 흉내). target = 테두리(move) 또는 손잡이.
const drag = (page, id, kind, dx, dy) => page.evaluate(async ({ id, kind, dx, dy }) => {
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  const ed = window.webgba.padEditor;
  ed.select(id);
  await frame();
  const box = document.querySelector(`.padedit__sel[data-ctl="${id}"]`);
  const target = kind === "move" ? box : box.querySelector(kind === "resize" ? ".padedit__handle" : `.padedit__handle--${kind === "resize-x" ? "x" : "y"}`);
  const r = target.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const fire = (type, node, px, py) => node.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 41, pointerType: "touch", isPrimary: true, clientX: px, clientY: py }));
  fire("pointerdown", target, x, y);
  for (let i = 1; i <= 8; i++) {
    fire("pointermove", window, x + (dx * i) / 8, y + (dy * i) / 8);
    await frame();
  }
  fire("pointerup", window, x + dx, y + dy);
  await frame();
  return { x, y };
}, { id, kind, dx, dy });

// 모서리 손잡이를 조작부 가운데에서 먼 쪽으로 dist px 끌기(손잡이는 화면 가운데 쪽 모서리 — 놓인 자리에 따라 방향이 다름).
const growBy = async (page, id, dist) => {
  const v = await page.evaluate((id) => {
    window.webgba.padEditor.select(id);
    const box = document.querySelector(`.padedit__sel[data-ctl="${id}"]`);
    const h = box.querySelector(".padedit__handle").getBoundingClientRect();
    const b = box.getBoundingClientRect();
    return { x: h.left + h.width / 2 - (b.left + b.width / 2), y: h.top + h.height / 2 - (b.top + b.height / 2) };
  }, id);
  const len = Math.hypot(v.x, v.y) || 1;
  return drag(page, id, "resize", (v.x / len) * dist, (v.y / len) * dist);
};
const phoneSig = (view) => (view.width > view.height ? "dir,keypad,phone" : "keypad,phone");
const sameBox = (a, b, tol = 1) => Boolean(a && b) && near(a.l, b.l, tol) && near(a.t, b.t, tol) && near(a.w, b.w, 0.5) && near(a.h, b.h, 0.5);

const shot = (page, name) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) : null);

// 세로 피처폰 소프트 키 붙음: 소프트 L·R = 키패드 윗변 · 1열 · 3열 왼쪽(N1 · N3), 숫자 키와 같은 폭.
const softStuck = (b) => near(b.soft1.l, b.n1.l, 1) && near(b.soft2.l, b.n3.l, 1) && near(b.soft1.t, b.keypad.t, 1) && near(b.soft2.t, b.keypad.t, 1) && near(b.soft1.w, b.n1.w, 0.5) && near(b.soft2.w, b.n1.w, 0.5);
const softAt = (b) => JSON.stringify({ soft1: b.soft1, soft2: b.soft2, n1: b.n1, n3: b.n3, keypad: b.keypad });

// 예전 세로 저장(소프트 키를 따로 옮기고 키우고 색을 바꾼 기록): 키패드에 붙은 기본 자리로 — 따로 옮기지 않은 저장과 같은 상자, 배율 · 색 없음.
async function softLegacyCheck() {
  const view = { label: "세로", width: 390, height: 844 };
  const key = `${ENGINE} 세로 예전 소프트 키 저장`;
  const keypad = { x: 0.5, y: 0.72 };
  const run = async (controls) => {
    const { context, page } = await newPage({ ...view, prefs: { padPlacement: "custom", padLayout: { "keypad,phone": { portrait: { controls } } }, wmbaKeysVersion: 2 } });
    try {
      await openGame(page);
      return { ...(await boxes(page)), look: await page.evaluate(() => ({ scale: window.webgba.skin.scaleMul.SOFT1 ?? null, color: window.webgba.skin.colorHex.SOFT1 ?? null, free: document.body.hasAttribute("data-pad-free") })) };
    } finally {
      await context.close();
    }
  };
  const plain = await run({ keypad });
  const got = await run({ keypad, soft1: { x: 0.12, y: 0.3, scale: 1.5, color: "accent" }, soft2: { x: 0.88, y: 0.3, scale: 1, sx: 2, sy: 1 } });
  ok(`${key}: 따로 옮긴 소프트 L·R(자리 · 1.5배 · 색 · 가로 2배) → 키패드 맨 윗줄 1·3열 칸, 따로 옮기지 않은 저장과 같은 상자 · 배율 · 색 없음`, got.look.free && sameBox(got.soft1, plain.soft1) && sameBox(got.soft2, plain.soft2) && sameBox(got.keypad, plain.keypad) && softStuck(got) && got.look.scale === null && got.look.color === null, JSON.stringify({ got: JSON.parse(softAt(got)), plain: JSON.parse(softAt(plain)), look: got.look }));
}

async function softChecks(view) {
  const key = `${ENGINE} ${view.label}`;
  const landscape = view.width > view.height;
  const sigWant = phoneSig(view);
  // 따로인 조작부: 가로 = 소프트 키 둘(OK 양옆) + CLR(스틱 칸 위). 세로는 소프트 키가 키패드 맨 윗줄 양옆 칸에 붙음(따로 없음).
  const apart = landscape ? ["soft1", "soft2", "clr"] : [];
  const stuck = softStuck;
  const { context, page } = await newPage({ ...view, prefs: { padPlacement: "custom" } });
  try {
    await openGame(page);
    const plain = await boxes(page);
    const before = await page.evaluate(() => document.body.hasAttribute("data-phonepad"));
    await page.evaluate(() => window.webgba.padEditor.startEdit(innerWidth > innerHeight));
    await page.waitForTimeout(150);
    const mode = await page.evaluate(() => ({ phone: document.body.hasAttribute("data-phonepad"), free: document.body.hasAttribute("data-pad-free") }));
    const start = await boxes(page);
    const same = ["keypad", "n1", "soft1", "soft2", ...(landscape ? ["clr", "dir"] : ["up"])];
    ok(`${key}: 편집 = 게임 화면과 같은 피처폰 키패드(${landscape ? "스틱 칸 위 CLR · 스틱" : "스틱 없음 · 방향 키 키패드 안"}) — 자리·크기 그대로`, before && mode.phone && mode.free && same.every((id) => sameBox(start[id], plain[id])) && (landscape ? Boolean(start.dir) : !start.dir && !plain.dir), JSON.stringify({ mode, diff: same.filter((id) => !sameBox(start[id], plain[id])), dir: Boolean(start.dir) }));
    const frames = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".padedit__sel")].map((n) => [n.dataset.ctl, n.dataset.label])));
    const sig = await page.evaluate(() => window.webgba.padEditor.sig);
    ok(`${key}: 편집 — ${landscape ? "소프트 키 둘·CLR 이 따로 테두리 · 키패드 테두리와 별개" : "소프트 키는 키패드 테두리 안(따로 테두리 없음)"} · 레이아웃 키 ${sigWant}`, frames.keypad === "키패드" && (landscape ? frames.soft1 === "소프트 L" && frames.soft2 === "소프트 R" && frames.clr === "CLR" && Boolean(frames.dir) : !frames.soft1 && !frames.soft2 && !frames.clr && !frames.dir) && sig === sigWant, JSON.stringify({ frames, sig }));
    if (!landscape) ok(`${key}: 세로 소프트 키 = 키패드 맨 윗줄 1·3열 칸(키패드 윗변 · N1·N3 왼쪽 · 숫자 키 폭)`, stuck(start), softAt(start));
    // 키패드를 키우고 옮김 → 가로: 따로인 키는 크기·자리 그대로(CLR 은 키패드 안 노드라도 제자리) · 세로: 소프트 키가 함께
    await growBy(page, "keypad", 40);
    const grown = await boxes(page);
    if (landscape) ok(`${key}: 키패드 크기를 키워도 ${apart.join("·")} 크기·자리 그대로(키패드 ${Math.round(start.keypad.w)}→${Math.round(grown.keypad.w)}px)`, grown.keypad.w > start.keypad.w + 4 && apart.every((id) => near(grown[id].w, start[id].w, 0.5) && near(grown[id].cx, start[id].cx) && near(grown[id].cy, start[id].cy)), JSON.stringify(Object.fromEntries(apart.map((id) => [id, [start[id], grown[id]]]))));
    else ok(`${key}: 키패드를 키우면 소프트 키도 함께 커지고(${Math.round(start.soft1.w)}→${Math.round(grown.soft1.w)}px) 맨 윗줄 1·3열 칸 그대로`, grown.keypad.w > start.keypad.w + 4 && grown.soft1.w > start.soft1.w + 2 && stuck(grown), softAt(grown));
    await drag(page, "keypad", "move", landscape ? -40 : 0, landscape ? 30 : -60);
    const kpMoved = await boxes(page);
    const kpShift = !near(kpMoved.keypad.cx, grown.keypad.cx, 0.02) || !near(kpMoved.keypad.cy, grown.keypad.cy, 0.02);
    if (landscape) ok(`${key}: 키패드를 옮겨도 ${apart.join("·")} 자리 그대로`, kpShift && apart.every((id) => near(kpMoved[id].cx, grown[id].cx) && near(kpMoved[id].cy, grown[id].cy)), JSON.stringify({ keypad: [grown.keypad, kpMoved.keypad], clr: kpMoved.clr }));
    else ok(`${key}: 키패드를 옮기면 소프트 키도 함께(키패드 ${Math.round(kpMoved.keypad.t - grown.keypad.t)}px · 소프트 ${Math.round(kpMoved.soft1.t - grown.soft1.t)}/${Math.round(kpMoved.soft2.t - grown.soft2.t)}px)`, kpShift && stuck(kpMoved) && near(kpMoved.soft1.t - grown.soft1.t, kpMoved.keypad.t - grown.keypad.t, 1), softAt(kpMoved));
    let last = kpMoved;
    if (landscape) {
      // 소프트 R 을 따로 옮기고 크게 → 키패드·소프트 L 그대로
      await drag(page, "soft2", "move", -120, 40);
      await page.evaluate(() => {
        const ed = window.webgba.padEditor;
        ed.select("soft2");
        ed.bumpScale(1);
        ed.bumpScale(1);
      });
      const moved = await boxes(page);
      ok(`${key}: 소프트 R 만 끌어 옮기고 크기 키움 → 키패드·소프트 L 그대로`, moved.soft2.w > kpMoved.soft2.w + 2 && !near(moved.soft2.cx, kpMoved.soft2.cx, 0.03) && near(moved.keypad.cx, kpMoved.keypad.cx) && near(moved.keypad.w, kpMoved.keypad.w, 0.5) && near(moved.soft1.cx, kpMoved.soft1.cx), JSON.stringify({ soft2: [kpMoved.soft2, moved.soft2], keypad: moved.keypad.w }));
      await drag(page, "clr", "move", 30, 160);
      const clrMoved = await boxes(page);
      ok(`${key}: CLR 만 끌어 옮김 → 키패드·방향 그대로`, clrMoved.clr.t > moved.clr.t + 100 && near(clrMoved.keypad.cx, moved.keypad.cx) && near(clrMoved.dir.cx, moved.dir.cx) && near(clrMoved.dir.cy, moved.dir.cy), JSON.stringify({ clr: [moved.clr, clrMoved.clr] }));
    } else {
      // 가로로 늘이면(열 폭 · 간격이 바뀜) 소프트 키도 같은 칸 수로 늘고 1·3열 칸에
      // (앞에서 키운 키패드가 화면보다 넓으면 가로 변 손잡이가 화면 폭으로 줄인다 — 어느 쪽이든 가로만 바뀜)
      await stretchOut(page, "keypad", 40);
      last = await boxes(page);
      const kpRec = await page.evaluate(() => ({ ...window.webgba.padEditor.work.controls.keypad }));
      ok(`${key}: 키패드를 가로만 바꾸면(${Math.round(kpMoved.keypad.w)}→${Math.round(last.keypad.w)}px, 열 폭 · 간격 바뀜) 소프트 키도 1·3열 칸 · 숫자 키 폭 그대로 따라감`, Number.isFinite(kpRec.sx) && Math.abs(last.keypad.w - kpMoved.keypad.w) > 8 && stuck(last), softAt(last));
    }
    await shot(page, `soft_edit_${ENGINE}_${view.label}`);
    await page.evaluate(() => window.webgba.padEditor.save());
    await page.waitForTimeout(150);
    const saved = await boxes(page);
    const stored = await page.evaluate((orient) => {
      const lay = JSON.parse(localStorage.getItem("webgba.prefs")).padLayout ?? {};
      return { keys: Object.keys(lay), ids: Object.keys(Object.values(lay)[0]?.[orient]?.controls ?? {}) };
    }, landscape ? "landscape" : "portrait");
    ok(`${key}: 저장 키 = ${sigWant} 하나(${landscape ? "소프트 키·CLR 은 그 안에 따로 기록" : "소프트 키는 따로 기록 없음 — 키패드에 붙음"})`, stored.keys.length === 1 && stored.keys[0] === sigWant && (landscape ? apart.every((id) => stored.ids.includes(id)) : !stored.ids.includes("soft1") && !stored.ids.includes("soft2") && stored.ids.includes("keypad")), JSON.stringify(stored));
    await closeGame(page);
    await openGame(page);
    const again = await boxes(page);
    const kept = ["soft1", "soft2", "keypad", ...(landscape ? ["clr", "dir"] : [])];
    ok(`${key}: 다시 열기 — 저장 자리·크기 그대로(${kept.join("·")}) · 피처폰 키패드${landscape ? "" : " · 소프트 키 붙음"}`, (await page.evaluate(() => document.body.hasAttribute("data-phonepad"))) && kept.every((id) => near(again[id].cx, saved[id].cx) && near(again[id].cy, saved[id].cy) && near(again[id].w, saved[id].w, 0.5)) && (landscape || stuck(again)), JSON.stringify({ saved: saved.soft2, again: again.soft2, last: last.soft2 }));
    await shot(page, `soft_reopen_${ENGINE}_${view.label}`);
  } finally {
    await context.close();
  }
}

// 0.14.2 옛 저장(wmba 직접 배치가 스틱 + 키패드 배치로 저장되던 때, 레이아웃 키 "dir,keypad") — 지우지 않고 wmba 에 쓰지 않음(pad-editor PHONE_OLD_LAYOUT "new").
async function legacyChecks(view) {
  const key = `${ENGINE} ${view.label}`;
  const landscape = view.width > view.height;
  const orient = landscape ? "landscape" : "portrait";
  const base = await (async () => {
    const { context, page } = await newPage(view);
    try {
      await openGame(page);
      return await boxes(page);
    } finally {
      await context.close();
    }
  })();
  const padLayout = { "dir,keypad": { [orient]: { controls: { dir: { x: 0.25, y: landscape ? 0.6 : 0.78 }, keypad: { x: 0.72, y: landscape ? 0.6 : 0.8, scale: 1.25 } } } } };
  // wmbaKeysVersion 2 = 0.14.2 뒤에 저장한 배치(옛 버전 값이면 처음 열 때 wmba 배치를 지움 — 설계 42절)
  const { context, page } = await newPage({ ...view, prefs: { padPlacement: "custom", padLayout, wmbaKeysVersion: 2 } });
  try {
    await openGame(page);
    const got = await boxes(page);
    const st = await page.evaluate(() => ({ phone: document.body.hasAttribute("data-phonepad"), free: document.body.hasAttribute("data-pad-free"), keys: Object.keys(JSON.parse(localStorage.getItem("webgba.prefs")).padLayout ?? {}) }));
    const same = ["keypad", "soft1", "soft2", "n1", ...(landscape ? ["clr", "dir"] : [])];
    ok(`${key}: 0.14.2 옛 저장(dir,keypad · 스틱 + 키패드) → 쓰지 않음 = 피처폰 키패드 기본 배치 · 옛 값은 그대로 남김`, st.phone && !st.free && st.keys.includes("dir,keypad") && same.every((id) => sameBox(got[id], base[id])) && (landscape || !got.dir), JSON.stringify({ st, diff: same.filter((id) => !sameBox(got[id], base[id])) }));
    await shot(page, `soft_legacy_${ENGINE}_${view.label}`);
  } finally {
    await context.close();
  }
}

// 키 캔버스가 css 로 늘려지지 않았는지(픽셀 그대로): css 크기 × dpr = 캔버스 픽셀, 캔버스 폭 = 아트 칸 수 × 정수 배율.
const crisp = (page, sel) => page.evaluate((sel) => {
  const c = document.querySelector(`${sel} canvas`);
  const r = c.getBoundingClientRect();
  return { w: c.width, h: c.height, cssW: r.width, cssH: r.height, dpr: devicePixelRatio, ok: Math.abs(r.width * devicePixelRatio - c.width) < 0.6 && Math.abs(r.height * devicePixelRatio - c.height) < 0.6 };
}, sel);

const INK = 48;
function inkRows(image, dpr, box) {
  const x0 = Math.round(box.left * dpr) + 2;
  const x1 = Math.round(box.right * dpr) - 2;
  const y0 = Math.round(box.top * dpr);
  const y1 = Math.round(box.bottom * dpr);
  const at = (x, y) => (y * image.width + x) * 4;
  const counts = new Map();
  for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
    const o = at(x, y);
    const key = (image.data[o] << 16) | (image.data[o + 1] << 8) | image.data[o + 2];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let bg = 0;
  let best = -1;
  for (const [key, n] of counts) if (n > best) [bg, best] = [key, n];
  const rgb = [bg >> 16, (bg >> 8) & 255, bg & 255];
  let first = -1;
  let last = -1;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const o = at(x, y);
      if (Math.max(...[0, 1, 2].map((c) => Math.abs(image.data[o + c] - rgb[c]))) > INK) {
        if (first < 0) first = y;
        last = y;
        break;
      }
    }
  }
  return first < 0 ? null : { top: first - y0, bottom: y1 - 1 - last };
}

// 카드 크기 줄: −·값·+ 위·아래 일치, 값·버튼 글자 잉크 세로 가운데 · "원래 비율" 버튼 글자 잉크 세로 가운데.
async function cardMeasure(page, key) {
  const parts = await page.evaluate(() => {
    const b = (n) => {
      const r = n.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    const row = document.querySelector(".padedit__card .padedit__row:not(.padedit__row--color):not(.padedit__row--ratio)");
    return { btns: [...row.querySelectorAll(".padedit__cardbtn")].map(b), val: b(row.querySelector(".padedit__val")), ratio: document.querySelector(".padedit__ratio") ? b(document.querySelector(".padedit__ratio")) : null, auto: b(document.querySelector(".padedit__auto")), text: row.querySelector(".padedit__val").textContent };
  });
  const dpr = await page.evaluate(() => devicePixelRatio);
  const png = await page.screenshot();
  if (SHOTS) fs.writeFileSync(path.join(SHOTS, `card_${key.replace(/ /g, "_")}.png`), png);
  const image = decodePng(png);
  const sameRow = parts.btns.every((x) => Math.abs(x.top - parts.btns[0].top) < 0.01 && Math.abs(x.bottom - parts.btns[0].bottom) < 0.01);
  // 버튼 안쪽 2px 테두리(outline-offset −2px)는 빼고 잰다 — 값은 같은 줄 버튼의 안쪽 높이에서.
  const inner = (b) => ({ left: b.left + 3, right: b.right - 3, top: b.top + 3, bottom: b.bottom - 3 });
  const row = parts.btns[0] && inner(parts.btns[0]);
  const inkOf = (box) => {
    const r = inkRows(image, dpr, box);
    return r ? r.top - r.bottom : null;
  };
  const ink = [...parts.btns.map(inner), row && { left: parts.val.left, right: parts.val.right, top: row.top, bottom: row.bottom }, parts.ratio && inner(parts.ratio)].filter(Boolean).map(inkOf);
  // 기준 = 이미 있던 "자동" 버튼(같은 글꼴·여백). Chromium 은 기준·새 요소 모두 1 이내, WebKit(Windows 헤드리스)은 글자를 모두
  // 같은 만큼 위에 그려(엔진 차이) 기준과 1 이내로 같은지 본다.
  const ref = inkOf(inner(parts.auto));
  const fine = ENGINE === "webkit" ? (d) => ref !== null && Math.abs(d - ref) <= 1 : (d) => Math.abs(d) <= 1;
  ok(`${key}: 카드 크기 줄 "${parts.text}" — −·+ 위·아래 일치 · −·+·값·"원래 비율" 글자 잉크 세로 가운데(위−아래 ${ink.join("/")} 기기 픽셀, 기준 "자동" ${ref})`, sameRow && Boolean(parts.ratio) && ink.every((d) => d !== null && fine(d)) && (ENGINE === "webkit" || Math.abs(ref) <= 1), JSON.stringify({ ink, ref, parts }));
}

async function stretchChecks(view) {
  const key = `${ENGINE} ${view.label}`;
  const { context, page } = await newPage(view);
  try {
    await openGame(page);
    await page.evaluate(() => window.webgba.padEditor.startEdit(innerWidth > innerHeight));
    await page.waitForTimeout(150);
    const handles = await page.evaluate(() => {
      window.webgba.padEditor.select("screen");
      const screen = document.querySelector('.padedit__sel[data-ctl="screen"]');
      const n = screen.querySelectorAll(".padedit__handle--x, .padedit__handle--y").length;
      window.webgba.padEditor.select("keypad");
      const kp = document.querySelector('.padedit__sel[data-ctl="keypad"]');
      return { screen: n, keypad: [...kp.querySelectorAll(".padedit__handle")].filter((h) => !h.hidden).length };
    });
    ok(`${key}: 손잡이 — 키패드는 모서리(같은 비율)·가로 변·세로 변 3개, 게임 화면은 변 손잡이 없음(비율 지킴)`, handles.keypad === 3 && handles.screen === 0, JSON.stringify(handles));
    // 피처폰 키패드는 기본이 이미 화면 가로 가득(세로) — 먼저 작게(75%) 줄인 뒤 늘여야 키가 칸 수로 늘어나는 것이 보인다.
    await page.evaluate(() => {
      const ed = window.webgba.padEditor;
      ed.select("keypad");
      for (let i = 0; i < 12 && (ed.work.controls.keypad.scale ?? 1) > 0.76; i++) ed.bumpScale(-1);
    });
    const start = await boxes(page);
    const appW = view.width;
    const keyW0 = start.n1.w;
    // 가로 변 손잡이를 반대쪽 화면 끝 너머까지 → 화면 가로 100%(가로 화면은 상한 400%)
    const dx = view.width > view.height ? -900 : -400;
    await drag(page, "keypad", "resize-x", dx, 0);
    const wide = await boxes(page);
    const wantW = Math.min(appW, start.keypad.w * 4);
    const keyCanvas = await crisp(page, '.keypad [data-key="N5"]');
    ok(`${key}: 키패드 가로 변 → 가로 ${Math.round((wide.keypad.w / appW) * 100)}%(기대 ${Math.round((wantW / appW) * 100)}%) · 세로 그대로 · 화면 안`, Math.abs(wide.keypad.w - wantW) <= 1.5 && Math.abs(wide.keypad.h - start.keypad.h) <= 1 && wide.keypad.l >= -0.5 && wide.keypad.l + wide.keypad.w <= appW + 0.5, JSON.stringify({ start: start.keypad, wide: wide.keypad }));
    ok(`${key}: 키가 칸 수로 늘어 픽셀 그대로(키 ${Math.round(keyW0)}→${Math.round(wide.n1.w)}px, 캔버스 ${keyCanvas.w}×${keyCanvas.h} = css×dpr)`, wide.n1.w > keyW0 * 1.25 && keyCanvas.ok, JSON.stringify(keyCanvas));
    await shot(page, `stretch_wide_${ENGINE}_${view.label}`);
    // 세로 변 손잡이 → 세로만 늘이기, 가로 그대로(키패드 상자 = 기본 × sx·sy)
    await drag(page, "keypad", "resize-y", 0, view.width > view.height ? -40 : -70);
    const tall = await boxes(page);
    const rec = await page.evaluate(() => ({ ...window.webgba.padEditor.work.controls.keypad }));
    ok(`${key}: 키패드 세로 변 → 세로만 커짐(${Math.round(wide.keypad.h)}→${Math.round(tall.keypad.h)}px) · 가로는 그대로(${Math.round(tall.keypad.w)}px)`, tall.keypad.h > wide.keypad.h + 10 && Math.abs(tall.keypad.w - wide.keypad.w) <= 1.5 && Number.isFinite(rec.sx) && rec.sy > 1, JSON.stringify(rec));
    const badge = await page.evaluate(() => document.querySelector('.padedit__sel[data-ctl="keypad"] .padedit__badge').textContent);
    ok(`${key}: 배지·카드에 가로×세로 크기("${badge}")`, /^키패드 \d+×\d+%$/.test(badge), badge);
    await cardMeasure(page, key);
    // 방향(가로 피처폰만 스틱이 있음): 가로만 늘이면 그림은 그대로, 상자(누르는 자리)만 넓어짐
    if (start.dir) {
      const dir0 = await crisp(page, "[data-dpad]");
      await drag(page, "dir", "resize-x", view.width > view.height ? 60 : 50, 0);
      const dir1 = await boxes(page);
      const dirRec = await page.evaluate(() => ({ ...window.webgba.padEditor.work.controls.dir }));
      ok(`${key}: 방향 가로 변 → 상자 가로만 넓어짐(${Math.round(start.dir.w)}→${Math.round(dir1.dir.w)}px, 세로 ${Math.round(dir1.dir.h)}px 그대로)`, dir1.dir.w > start.dir.w + 20 && Math.abs(dir1.dir.h - start.dir.h) <= 1 && dirRec.sx > dirRec.sy, JSON.stringify({ dirRec, dir0: dir0.w }));
      // "원래 비율" → 방향은 같은 비율로 돌아감
      await page.evaluate(() => document.querySelector(".padedit__ratio").click());
      const dirBack = await page.evaluate(() => ({ ...window.webgba.padEditor.work.controls.dir }));
      const dir2 = await boxes(page);
      ok(`${key}: "원래 비율" → 같은 비율(sx·sy 지움, 상자 ${Math.round(dir2.dir.w)}×${Math.round(dir2.dir.h)})`, !("sx" in dirBack) && !("sy" in dirBack) && Math.abs(dir2.dir.w - dir2.dir.h) <= 1.5 && !(await page.evaluate(() => Boolean(document.querySelector(".padedit__ratio")))), JSON.stringify(dirBack));
    }
    await page.evaluate(() => window.webgba.padEditor.save());
    await page.waitForTimeout(150);
    const saved = await boxes(page);
    const stored = await page.evaluate((sig) => {
      const lay = JSON.parse(localStorage.getItem("webgba.prefs")).padLayout[sig];
      return lay[innerWidth > innerHeight ? "landscape" : "portrait"].controls.keypad;
    }, phoneSig(view));
    ok(`${key}: 저장 = 키패드 { scale, sx, sy }`, Number.isFinite(stored.sx) && Number.isFinite(stored.sy) && Number.isFinite(stored.scale), JSON.stringify(stored));
    await closeGame(page);
    await openGame(page);
    const again = await boxes(page);
    const measured = await page.evaluate(() => {
      const pad = window.webgba.pad;
      pad.invalidate();
      const k = pad.measure().keys.find((x) => x.name === "N5");
      const r = document.querySelector('.keypad [data-key="N5"]').getBoundingClientRect();
      return { touch: [k.box.width, k.box.height], dom: [r.width, r.height] };
    });
    ok(`${key}: 다시 열기 — 키패드 상자 같음(${Math.round(again.keypad.w)}×${Math.round(again.keypad.h)}) · 누르는 자리도 늘어난 키(${measured.touch.map(Math.round).join("×")})`, Math.abs(again.keypad.w - saved.keypad.w) <= 1 && Math.abs(again.keypad.h - saved.keypad.h) <= 1 && near(again.keypad.cx, saved.keypad.cx) && Math.abs(measured.touch[0] - measured.dom[0]) < 0.5 && measured.touch[0] > keyW0 * 1.25, JSON.stringify({ saved: saved.keypad, again: again.keypad, measured }));
  } finally {
    await context.close();
  }
}

// 예전 저장(같은 비율 scale 만) → 같은 비율 그대로(상자 가로:세로 = 기본 가로:세로).
async function stretchLegacyCheck(view) {
  const key = `${ENGINE} ${view.label}`;
  const landscape = view.width > view.height;
  const orient = landscape ? "landscape" : "portrait";
  const sig = phoneSig(view);
  const padLayout = { [sig]: { [orient]: { controls: { keypad: { x: 0.7, y: landscape ? 0.6 : 0.8, scale: 1.25 } } } } };
  const plainLayout = { [sig]: { [orient]: { controls: { keypad: { x: 0.7, y: landscape ? 0.6 : 0.8 } } } } };
  const plain = await (async () => {
    const { context, page } = await newPage({ ...view, prefs: { padPlacement: "custom", padLayout: plainLayout, wmbaKeysVersion: 2 } });
    try {
      await openGame(page);
      return await boxes(page);
    } finally {
      await context.close();
    }
  })();
  const { context, page } = await newPage({ ...view, prefs: { padPlacement: "custom", padLayout, wmbaKeysVersion: 2 } });
  try {
    await openGame(page);
    const got = await boxes(page);
    const ratio0 = plain.keypad.w / plain.keypad.h;
    const ratio1 = got.keypad.w / got.keypad.h;
    ok(`${key}: 예전 저장(scale 1.25 만) = 같은 비율로 커짐(가로:세로 ${ratio0.toFixed(3)} → ${ratio1.toFixed(3)})`, Math.abs(ratio0 - ratio1) < 0.06 && got.keypad.w > plain.keypad.w * 1.15, JSON.stringify({ plain: plain.keypad, got: got.keypad }));
  } finally {
    await context.close();
  }
}

// 캡처: 세로 화면 — 키패드 가로 100%(아래, 소프트 키 둘은 키패드 맨 윗줄 양옆 칸에 붙어 함께) · 화면은 작게 위로(세로 피처폰은 스틱 없음).
async function stretchShots() {
  if (!SHOTS) return;
  const view = { label: "세로", width: 390, height: 844 };
  const { context, page } = await newPage(view);
  try {
    await openGame(page);
    await page.evaluate(() => window.webgba.padEditor.startEdit(false));
    await page.waitForTimeout(150);
    await drag(page, "keypad", "resize-x", -400, 0);
    await drag(page, "keypad", "move", 0, 400);
    await page.evaluate(() => {
      const ed = window.webgba.padEditor;
      const c = ed.work.controls;
      c.screen.scale = 0.75;
      c.screen.x = 0.5;
      c.screen.y = 0.25;
      ed.applyModel(ed.work);
      ed.select("keypad");
    });
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(SHOTS, `pad_stretch_keypad100_soft_edit_${ENGINE}.png`) });
    await page.evaluate(() => window.webgba.padEditor.save());
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SHOTS, `pad_stretch_keypad100_soft_play_${ENGINE}.png`) });
  } finally {
    await context.close();
  }
}

// 보이는 조작부 모양(pad-editor separate 와 같은 근사) — 겹침 검사용.
const shapes = (page) => page.evaluate(() => {
  const sel = { dir: "[data-dpad]", a: ".key--a", b: ".key--b", c: ".key--c", d: ".key--d", rs: ".key--rs", L: ".key--l", R: ".key--r", START: ".key--start", SELECT: ".key--select", keypad: ".keypad", soft1: ".key--soft1", soft2: ".key--soft2", screen: ".screen" };
  const out = {};
  for (const [id, s] of Object.entries(sel)) {
    const n = document.querySelector(s);
    if (!n || n.offsetParent === null || n.hasAttribute("data-off")) continue;
    const r = n.getBoundingClientRect();
    if (r.width < 1) continue;
    out[id] = { l: r.left, t: r.top, w: r.width, h: r.height, round: ["a", "b", "c", "d"].includes(id), disc: id === "dir" };
  }
  // 상단 아이콘(도구) 버튼 — 조작부보다 위에 그려져 겹치면 그 조작부가 가려진다.
  out.tools = [...document.querySelectorAll("#bar .tool")].filter((n) => n.offsetParent !== null && n.getBoundingClientRect().width >= 1 && getComputedStyle(n).visibility !== "hidden").map((n) => {
    const r = n.getBoundingClientRect();
    return { l: r.left, t: r.top, w: r.width, h: r.height };
  });
  return out;
});
function shapeHits(p, q) {
  const geo = (s) => (s.round ? { c: true, x: s.l + s.w / 2, y: s.t + s.w / 2, r: s.w / 2 } : s.disc ? { c: true, x: s.l + s.w / 2, y: s.t + s.h / 2, r: Math.min(s.w, s.h) / 2 } : { c: false, x: s.l + s.w / 2, y: s.t + s.h / 2, hw: s.w / 2, hh: s.h / 2 });
  const a = geo(p);
  const b = geo(q);
  const tol = 3; // 반올림·외곽선 1~2px 은 겹침으로 보지 않음
  if (a.c && b.c) return a.r + b.r - Math.hypot(a.x - b.x, a.y - b.y) > tol;
  if (!a.c && !b.c) return a.hw + b.hw - Math.abs(a.x - b.x) > tol && a.hh + b.hh - Math.abs(a.y - b.y) > tol;
  const [c, x] = a.c ? [a, b] : [b, a];
  const nx = Math.max(x.x - x.hw, Math.min(c.x, x.x + x.hw));
  const ny = Math.max(x.y - x.hh, Math.min(c.y, x.y + x.hh));
  return c.r - Math.hypot(c.x - nx, c.y - ny) > tol;
}

async function bigChecks(view, gameKey) {
  const key = `${ENGINE} ${view.label} ${gameKey}`;
  const { context, page } = await newPage({ ...view, prefs: { padPlacement: "big", padCombo: true } });
  try {
    await openGame(page, BIG_GAMES[gameKey]);
    if (gameKey === "mob") {
      // 피처폰 키패드는 기본 배치가 이미 남은 칸 가득 — "크게" = 그 배치 그대로(소프트 키가 키패드 맨 윗줄 안이라 묶음 떼기도 하지 않음).
      const st = await page.evaluate(() => ({ phone: document.body.hasAttribute("data-phonepad"), free: document.body.hasAttribute("data-pad-free"), scaled: Object.keys(window.webgba.skin.scaleMul).length, stick: document.querySelector("[data-dpad]").offsetParent !== null }));
      ok(`${key}: "크게" = 피처폰 키패드 기본 배치 그대로(자유 배치 꺼짐 · 배율 없음${view.width > view.height ? "" : " · 스틱 없음"})`, st.phone && !st.free && !st.scaled && (view.width > view.height || !st.stick), JSON.stringify(st));
      await shot(page, `big_${ENGINE}_${view.label}_${gameKey}`);
      return;
    }
    const { tools, ...s } = await shapes(page);
    const ids = Object.keys(s);
    const bad = [];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) if (shapeHits(s[ids[i]], s[ids[j]])) bad.push(`${ids[i]}×${ids[j]}`);
    for (const id of ids) if (id !== "screen" && tools.some((t) => shapeHits(s[id], t))) bad.push(`${id}×도구`);
    const scales = await page.evaluate(() => window.webgba.skin.scaleMul);
    ok(`${key}: "크게" — 커진 버튼(A ${scales.A ?? 1}배·키패드 ${scales.N1 ?? 1}배)끼리·게임 화면·상단 아이콘과 겹침 없음`, bad.length === 0 && (scales.A ?? scales.N1) > 1, bad.join(" ") || ids.join(","));
    const hits = await page.evaluate(() => {
      const pad = window.webgba.pad;
      pad.invalidate();
      const m = pad.measure();
      const at = (name) => {
        const k = m.keys.find((x) => x.name === name);
        return k ? pad.hit(k.cx, k.box.top + k.box.width / 2, "keys", null) : null;
      };
      return { A: at("A"), B: at("B"), combo: pad.combo() };
    });
    if (hits.A) ok(`${key}: B 가운데 = B 만 · A 가운데 = A 만(A·B 함께 누르기 켬)`, hits.combo && hits.A.join() === "A" && hits.B.join() === "B", JSON.stringify(hits));
    await shot(page, `big_${ENGINE}_${view.label}_${gameKey}`);
  } finally {
    await context.close();
  }
}

// 버튼 상자 밖 여백: 기본 배치는 .pad 가 받아 가장 가까운 버튼(pad.js keyAt 여백). 자유 배치(크게)도 같은 여백까지 받는지.
async function marginChecks(view) {
  for (const place of ["default", "big"]) {
    const key = `${ENGINE} ${view.label} ${place}`;
    const { context, page } = await newPage({ ...view, prefs: { padPlacement: place } });
    try {
      await openGame(page, BIG_GAMES.gba);
      const r = await page.evaluate(() => {
        const pad = window.webgba.pad;
        pad.invalidate();
        const m = pad.measure();
        const out = {};
        for (const name of ["SELECT", "START", "A"]) {
          const k = m.keys.find((x) => x.name === name);
          // 상자 위쪽 바로 바깥(여백 안): 여백 - 3px
          const x = k.cx;
          const y = k.box.top - Math.max(1, k.margin - 3);
          const el = document.elementFromPoint(x, y);
          out[name] = { margin: Math.round(k.margin), inPad: Boolean(el && document.getElementById("pad").contains(el)), hit: pad.hit(x, y, "keys", null) };
        }
        const scr = document.querySelector(".screen").getBoundingClientRect();
        const mid = document.elementFromPoint(scr.left + scr.width / 2, scr.top + scr.height / 2);
        out.screen = Boolean(mid && document.getElementById("pad").contains(mid));
        return out;
      });
      const fine = ["SELECT", "START"].every((n) => r[n].inPad && r[n].hit.join() === n);
      ok(`${key}: 버튼 상자 위 여백(SELECT ${r.SELECT.margin}px·START ${r.START.margin}px 안쪽)을 누르면 pad 가 받아 그 버튼 · 게임 화면 가운데는 pad 가 받지 않음`, fine && !r.screen, JSON.stringify(r));
    } finally {
      await context.close();
    }
  }
}

// ---- L·R 묶음(세로 직접 배치) ----
const GBA_SIG = "L,R,SELECT,START,a,b,dir";
// L·R 상자(.app 기준 px)·가운데(px·비율).
const lrBoxes = (page) => page.evaluate(() => {
  const app = document.getElementById("app").getBoundingClientRect();
  const out = {};
  for (const [id, s] of [["L", ".key--l"], ["R", ".key--r"]]) {
    const r = document.querySelector(s).getBoundingClientRect();
    const cx = r.left + r.width / 2 - app.left;
    const cy = r.top + r.height / 2 - app.top;
    out[id] = { l: r.left - app.left, t: r.top - app.top, w: r.width, h: r.height, cx, cy, fx: +(cx / app.width).toFixed(3), fy: +(cy / app.height).toFixed(3) };
  }
  out.W = app.width;
  out.H = app.height;
  return out;
});
const frameLabels = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".padedit__sel")].map((n) => [n.dataset.ctl, n.dataset.label])));
const savedSide = (page, orient) => page.evaluate(({ sig, orient }) => JSON.parse(localStorage.getItem("webgba.prefs")).padLayout?.[sig]?.[orient]?.controls ?? null, { sig: GBA_SIG, orient });

// 묶음 테두리의 버튼 자리(L 또는 R)를 실제로 그 자리에 있는 요소(elementFromPoint)로 눌러 끈다 — 손가락이 버튼 위를 잡는 것과 같음.
const dragPart = (page, part, dx, dy) => page.evaluate(async ({ part, dx, dy }) => {
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
  const target = document.querySelector(`.padedit__sel[data-ctl="lr"] .padedit__part[data-part="${part}"]`);
  const r = target.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const hit = document.elementFromPoint(x, y);
  const fire = (type, node, px, py) => node.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 43, pointerType: "touch", isPrimary: true, clientX: px, clientY: py }));
  fire("pointerdown", hit, x, y);
  for (let i = 1; i <= 8; i++) {
    fire("pointermove", window, x + (dx * i) / 8, y + (dy * i) / 8);
    await frame();
  }
  fire("pointerup", window, x + dx, y + dy);
  await frame();
  return { hit: hit === target, sel: window.webgba.padEditor.selected };
}, { part, dx, dy });

// 변 손잡이(가로만)를 상자 바깥쪽으로 dist px.
const stretchOut = async (page, id, dist) => {
  const sign = await page.evaluate((id) => {
    window.webgba.padEditor.select(id);
    const box = document.querySelector(`.padedit__sel[data-ctl="${id}"]`);
    const h = box.querySelector(".padedit__handle--x").getBoundingClientRect();
    const b = box.getBoundingClientRect();
    return h.left + h.width / 2 > b.left + b.width / 2 ? 1 : -1;
  }, id);
  return drag(page, id, "resize-x", sign * dist, 0);
};

async function pairPortraitChecks() {
  const view = { label: "세로", width: 390, height: 844 };
  const key = `${ENGINE} 세로 gba 묶음`;
  const { context, page } = await newPage({ ...view, prefs: { padPlacement: "custom" } });
  try {
    await openGame(page, BIG_GAMES.gba);
    const plain = await lrBoxes(page);
    await page.evaluate(() => window.webgba.padEditor.startEdit(false));
    await page.waitForTimeout(150);
    const start = await lrBoxes(page);
    const frames = await frameLabels(page);
    ok(`${key}: 편집 — L·R 테두리 하나("L · R") · L·R 따로 테두리 없음 · 시작 자리 = 게임 화면 자리`, frames.lr === "L · R" && !frames.L && !frames.R && sameBox(start.L, plain.L) && sameBox(start.R, plain.R), JSON.stringify({ frames: Object.keys(frames), start, plain }));
    const mid = await page.evaluate(() => {
      const b = document.querySelector('.padedit__sel[data-ctl="lr"]').getBoundingClientRect();
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return { cls: String(hit?.className ?? ""), inPair: Boolean(hit?.closest?.('.padedit__sel[data-ctl="lr"]')), w: Math.round(b.width) };
    });
    ok(`${key}: 묶음 테두리(폭 ${mid.w}px) 가운데 빈 곳은 묶음이 잡지 않음(그 자리 = ${mid.cls || "없음"})`, !mid.inPair, JSON.stringify(mid));
    await shot(page, `pair_${ENGINE}_세로_1_끌기전`);
    const gap0 = start.R.cx - start.L.cx;
    const d1 = await dragPart(page, "L", 0, 220);
    const m1 = await lrBoxes(page);
    ok(`${key}: L 을 잡아 아래로 끌면 L·R 함께(L ${Math.round(m1.L.cy - start.L.cy)}px · R ${Math.round(m1.R.cy - start.R.cy)}px, 간격 ${Math.round(gap0)}px 그대로)`, d1.hit && d1.sel === "lr" && m1.L.cy - start.L.cy > 150 && near(m1.L.cy - start.L.cy, m1.R.cy - start.R.cy, 1) && near(m1.R.cx - m1.L.cx, gap0, 1) && near(m1.R.cy - m1.L.cy, start.R.cy - start.L.cy, 1), JSON.stringify({ d1, start, m1 }));
    const d2 = await dragPart(page, "R", -40, -80);
    const m2 = await lrBoxes(page);
    ok(`${key}: R 을 잡아 끌어도 L·R 함께(가로 ${Math.round(m2.L.cx - m1.L.cx)}/${Math.round(m2.R.cx - m1.R.cx)}px · 세로 ${Math.round(m2.L.cy - m1.L.cy)}/${Math.round(m2.R.cy - m1.R.cy)}px) · 화면 안`, d2.hit && near(m2.L.cx - m1.L.cx, m2.R.cx - m1.R.cx, 1) && near(m2.L.cy - m1.L.cy, m2.R.cy - m1.R.cy, 1) && m2.R.cy - m1.R.cy < -40 && near(m2.R.cx - m2.L.cx, gap0, 1) && m2.L.l >= -0.5 && m2.R.l + m2.R.w <= m2.W + 0.5, JSON.stringify({ d2, m1, m2 }));
    await growBy(page, "lr", 30);
    const m3 = await lrBoxes(page);
    const badge = await page.evaluate(() => document.querySelector('.padedit__sel[data-ctl="lr"] .padedit__badge').textContent);
    const rec3 = await page.evaluate(() => ({ ...window.webgba.padEditor.work.controls.lr }));
    // 간격 = 저장 간격, 단 커진 두 버튼이 나란히 화면에 안 들어가면 화면 폭 − 버튼 폭까지만(저장 값 dx 는 그대로).
    const gap3 = Math.min(gap0, m3.W - m3.L.w);
    ok(`${key}: 모서리 손잡이 = 두 버튼 같은 크기로(${Math.round(m2.L.w)} → ${Math.round(m3.L.w)}/${Math.round(m3.R.w)}px, ${badge}) · 간격 ${Math.round(m3.R.cx - m3.L.cx)}px = min(저장 ${Math.round(gap0)}, 화면 안 ${Math.round(m3.W - m3.L.w)}) · 저장 간격 그대로`, m3.L.w > m2.L.w + 4 && near(m3.L.w, m3.R.w, 0.5) && near(m3.L.h, m3.R.h, 0.5) && near(m3.R.cx - m3.L.cx, gap3, 1) && m3.L.l >= -0.5 && m3.R.l + m3.R.w <= m3.W + 0.5 && near(rec3.dx * m3.W, gap0, 1) && rec3.scale > 1 && /^L · R \d+%$/.test(badge), JSON.stringify({ m2, m3, rec3, badge }));
    await stretchOut(page, "lr", 24);
    const m4 = await lrBoxes(page);
    const rec4 = await page.evaluate(() => ({ ...window.webgba.padEditor.work.controls.lr }));
    ok(`${key}: 변 손잡이(가로만) = 두 버튼 같은 폭으로 늘어남(${Math.round(m3.L.w)} → ${Math.round(m4.L.w)}/${Math.round(m4.R.w)}px, 높이 그대로) · 화면 안`, m4.L.w > m3.L.w + 4 && near(m4.L.w, m4.R.w, 0.5) && near(m4.L.h, m3.L.h, 0.5) && near(m4.R.h, m3.R.h, 0.5) && Number.isFinite(rec4.sx) && m4.L.l >= -0.5 && m4.R.l + m4.R.w <= m4.W + 0.5, JSON.stringify({ m3, m4, rec4 }));
    await page.evaluate(() => window.webgba.padEditor.select(null));
    await shot(page, `pair_${ENGINE}_세로_2_끌기뒤`);
    await page.evaluate(() => window.webgba.padEditor.save());
    await page.waitForTimeout(150);
    const saved = await lrBoxes(page);
    const side = await savedSide(page, "portrait");
    ok(`${key}: 저장 = 묶음 레코드 하나(lr: x·y·dx·dy·크기, L·R 따로 없음) · 저장 직후 게임 화면 = 편집 끝 자리`, side?.lr && ["x", "y", "dx", "dy", "scale", "sx", "sy"].every((k) => Number.isFinite(side.lr[k])) && !side.L && !side.R && sameBox(saved.L, m4.L) && sameBox(saved.R, m4.R), JSON.stringify({ side, saved, m4 }));
    await closeGame(page);
    await openGame(page, BIG_GAMES.gba);
    const again = await lrBoxes(page);
    const hits = await page.evaluate(() => {
      const pad = window.webgba.pad;
      pad.invalidate();
      const m = pad.measure();
      // 이 배치는 스틱 · A 그림이 L · R 가운데 위에 그려진다(겹친 곳은 보이는 맨 위가 받음) — 버튼 위쪽 가장자리 안(다른 그림 없음)을 누른다.
      const at = (name) => {
        const k = m.keys.find((x) => x.name === name);
        return k ? pad.hit(k.cx, k.box.top + Math.min(8, k.box.height / 4), "keys", null) : null;
      };
      return { L: at("L"), R: at("R") };
    });
    ok(`${key}: 다시 열기 = 저장한 자리 · 크기(L·R) · 누르면 그 버튼`, sameBox(again.L, saved.L) && sameBox(again.R, saved.R) && hits.L?.join() === "L" && hits.R?.join() === "R", JSON.stringify({ again, saved, hits }));
    await shot(page, `pair_${ENGINE}_세로_3_다시열기`);
  } finally {
    await context.close();
  }
}

async function pairLandscapeChecks() {
  const view = { label: "가로", width: 844, height: 390 };
  const key = `${ENGINE} 가로 gba`;
  const { context, page } = await newPage({ ...view, prefs: { padPlacement: "custom" } });
  try {
    await openGame(page, BIG_GAMES.gba);
    const plain = await lrBoxes(page);
    await page.evaluate(() => window.webgba.padEditor.startEdit(true));
    await page.waitForTimeout(150);
    const start = await lrBoxes(page);
    const frames = await frameLabels(page);
    ok(`${key}: 편집 — L·R 따로 테두리(묶음 없음) · 시작 자리 = 게임 화면 자리`, frames.L === "L" && frames.R === "R" && !frames.lr && sameBox(start.L, plain.L) && sameBox(start.R, plain.R), JSON.stringify({ frames: Object.keys(frames) }));
    await shot(page, `pair_${ENGINE}_가로_1_끌기전`);
    await drag(page, "L", "move", 120, 80);
    await growBy(page, "L", 20);
    const m1 = await lrBoxes(page);
    ok(`${key}: L 을 끌고 키워도 R 그대로(L ${Math.round(m1.L.cx - start.L.cx)}·${Math.round(m1.L.cy - start.L.cy)}px · ${Math.round(start.L.w)} → ${Math.round(m1.L.w)}px)`, m1.L.cx - start.L.cx > 80 && m1.L.cy - start.L.cy > 40 && m1.L.w > start.L.w + 4 && sameBox(m1.R, start.R), JSON.stringify({ start, m1 }));
    await page.evaluate(() => window.webgba.padEditor.select(null));
    await shot(page, `pair_${ENGINE}_가로_2_끌기뒤`);
    await page.evaluate(() => window.webgba.padEditor.save());
    await page.waitForTimeout(150);
    const side = await savedSide(page, "landscape");
    await closeGame(page);
    await openGame(page, BIG_GAMES.gba);
    const again = await lrBoxes(page);
    ok(`${key}: 저장 = L·R 따로(묶음 레코드 없음) → 다시 열기 그 자리`, side?.L && side?.R && !side.lr && sameBox(again.L, m1.L) && sameBox(again.R, m1.R), JSON.stringify({ side, again, m1 }));
  } finally {
    await context.close();
  }
}

// 예전 세로 저장(0.14.2 까지 — L·R 따로): 두 버튼 가운데 그대로 묶음으로 읽고(크기 = 큰 쪽), 편집 · 저장하면 묶음 레코드로 바뀜.
async function pairLegacyChecks() {
  const view = { label: "세로", width: 390, height: 844 };
  const key = `${ENGINE} 세로 gba 예전 저장`;
  const base = await (async () => {
    const { context, page } = await newPage({ ...view, prefs: { padPlacement: "custom", padLayout: { [GBA_SIG]: { portrait: { controls: { a: { scale: 1 } } } } } } });
    try {
      await openGame(page, BIG_GAMES.gba);
      return await lrBoxes(page);
    } finally {
      await context.close();
    }
  })();
  const L = { x: 0.25, y: 0.55, scale: 1.25, color: "accent" };
  const R = { x: 0.75, y: 0.58 };
  const { context, page } = await newPage({ ...view, prefs: { padPlacement: "custom", padLayout: { [GBA_SIG]: { portrait: { controls: { L, R } } } } } });
  try {
    await openGame(page, BIG_GAMES.gba);
    const got = await lrBoxes(page);
    ok(`${key}(L·R 자리 다름 · L 만 1.25배): 두 버튼 가운데 = 저장한 자리 그대로(L ${got.L.fx},${got.L.fy} · R ${got.R.fx},${got.R.fy}) · 둘 다 큰 쪽 크기`, near(got.L.fx, L.x) && near(got.L.fy, L.y) && near(got.R.fx, R.x) && near(got.R.fy, R.y) && near(got.L.w, got.R.w, 0.5) && got.R.w > base.R.w * 1.15, JSON.stringify({ got, base }));
    await page.evaluate(() => window.webgba.padEditor.startEdit(false));
    await page.waitForTimeout(150);
    const start = await lrBoxes(page);
    const work = await page.evaluate(() => ({ ...window.webgba.padEditor.work.controls.lr, L: window.webgba.padEditor.work.controls.L ?? null }));
    ok(`${key}: 편집 시작 = 묶음(가운데 ${work.x?.toFixed(3)},${work.y?.toFixed(3)} · 간격 ${work.dx?.toFixed(3)},${work.dy?.toFixed(3)} · 색 ${work.color}) · 자리 그대로`, near(work.x, 0.5, 0.001) && near(work.y, 0.565, 0.001) && near(work.dx, 0.5, 0.001) && near(work.dy, 0.03, 0.001) && work.scale === 1.25 && work.color === "accent" && !work.L && sameBox(start.L, got.L) && sameBox(start.R, got.R), JSON.stringify({ work, start, got }));
    await page.evaluate(() => window.webgba.padEditor.save());
    await page.waitForTimeout(150);
    const side = await savedSide(page, "portrait");
    ok(`${key}: 저장하면 묶음 레코드로(L·R 따로 없음)`, side?.lr && !side.L && !side.R && near(side.lr.dx, 0.5, 0.001), JSON.stringify(side));
    await shot(page, `pair_${ENGINE}_세로_4_예전저장`);
  } finally {
    await context.close();
  }
  const { context: c2, page: p2 } = await newPage({ ...view, prefs: { padPlacement: "custom", padLayout: { [GBA_SIG]: { portrait: { controls: { L: { scale: 1.25 } } } } } } });
  try {
    await openGame(p2, BIG_GAMES.gba);
    const got = await lrBoxes(p2);
    // 기본 자리는 화면 끝 가까이라 커진 버튼은 화면 안으로 — 안쪽으로 밀리는 거리는 커진 폭의 반 이하(옛 코드도 L 은 같은 만큼 밀림).
    const grow = (got.L.w - base.L.w) / 2 + 1;
    const inward = { L: got.L.cx - base.L.cx, R: base.R.cx - got.R.cx };
    ok(`${key}(크기만 · L 1.25배): 둘 다 1.25배 · 기본 자리에서 안쪽으로만 ${Math.round(inward.L)}/${Math.round(inward.R)}px(커진 폭 반 ${Math.round(grow)}px 이하) · 같은 줄 · 화면 안`, near(got.L.w, got.R.w, 0.5) && got.R.w > base.R.w * 1.15 && inward.L >= -1 && inward.L <= grow && inward.R >= -1 && inward.R <= grow && near(got.L.cy, base.L.cy, 1) && near(got.R.cy, base.R.cy, 1) && got.L.l >= -0.5 && got.R.l + got.R.w <= got.W + 0.5, JSON.stringify({ got, base }));
  } finally {
    await c2.close();
  }
}

const VIEWS = [{ label: "세로", width: 390, height: 844 }, { label: "가로", width: 844, height: 390 }];
try {
  if (ONLY.has("pair")) {
    await pairPortraitChecks();
    await pairLandscapeChecks();
    await pairLegacyChecks();
  }
  if (ONLY.has("big")) {
    for (const view of VIEWS) {
      for (const game of ["gba", "fight", "mob"]) await bigChecks(view, game);
      await marginChecks(view);
    }
  }
  if (ONLY.has("soft")) {
    for (const view of VIEWS) {
      await softChecks(view);
      await legacyChecks(view);
    }
    await softLegacyCheck();
  }
  if (ONLY.has("stretch")) {
    for (const view of VIEWS) {
      await stretchChecks(view);
      await stretchLegacyCheck(view);
    }
    await stretchShots();
  }
  ok("페이지 오류 없음", errors.length === 0, errors.join(" | "));
} finally {
  await browser.close();
  await local.close();
}
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} 통과`);
if (opt.out) fs.writeFileSync(opt.out, JSON.stringify(results, null, 2));
process.exit(failed.length ? 1 : 0);
