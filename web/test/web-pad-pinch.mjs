// 직접 배치 편집 두 손가락 크기(사진 확대처럼) 시험 — 헤드리스 크롬 1개, 롬 없음(시작 화면 가상 버튼).
// 크롬 CDP Input.dispatchTouchEvent 로 실제 두 손가락(Pointer 사건을 브라우저가 만듦).
//   node web/test/web-pad-pinch.mjs --dist <웹 빌드> [--shots <캡처 폴더>] [--chrome <chrome.exe>]
// 벌리기 = 두 배 → 상한 200% · 오므리기 → 하한 75% · 중간 비율 · 가운데 그대로 · 둘째 손가락이 격자에 닿아도 선택 유지 ·
// 한 손가락 끌기 그대로(크기 그대로) · 화면(게임 그림)도 · 셋째 손가락 무시 · 편집 밖(편집 아님)에서는 크기 안 바뀜 · 저장 → 다시 열기 같은 크기.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(process.env.PLAYWRIGHT_DIR ? path.join(process.env.PLAYWRIGHT_DIR, "noop.js") : import.meta.url);
const { chromium } = require("playwright-core");
const opt = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) opt[argv[i].replace(/^--/, "")] = argv[++i];
const CHROME = opt.chrome ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const LIMIT = setTimeout(() => {
  console.error("상한 5분 초과 — 종료");
  process.exit(3);
}, 5 * 60 * 1000);
if (opt.shots) fs.mkdirSync(opt.shots, { recursive: true });

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };
const root = path.resolve(opt.dist);
const server = http.createServer((req, res) => {
  let rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.join(root, rel);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const BASE = `http://127.0.0.1:${server.address().port}`;

let pass = 0;
let fail = 0;
const ok = (name, good, detail = "") => {
  if (good) pass++;
  else fail++;
  console.log(`${good ? "통과" : "실패"} ${name}${detail ? ` — ${detail}` : ""}`);
};
const near = (a, b, tol) => Math.abs(a - b) <= tol;

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, reducedMotion: "reduce", serviceWorkers: "block" });
await context.addInitScript(() => {
  Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
  if (window !== window.top) return;
  localStorage.setItem("webgba.installHint", "1");
  if (!localStorage.getItem("webgba.prefs")) localStorage.setItem("webgba.prefs", JSON.stringify({ lang: "ko", pad: "on", padSet: true }));
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => {
  if (!/r2\.dev|[Ss]ervice ?[Ww]orker/.test(e.message)) errors.push(e.message);
});
await page.goto(BASE);
await page.waitForFunction(() => document.documentElement.dataset.ready === "1", null, { timeout: 30000 });
const cdp = await context.newCDPSession(page);
const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((p) => ({ x: p.x, y: p.y, id: p.id, radiusX: 4, radiusY: 4, force: 1 })) });
const frames = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

// 조작부의 저장 값 · 실제 상자(가운데 · 크기) · 선택.
const look = (id) =>
  page.evaluate((id) => {
    const ed = window.webgba.padEditor;
    const rec = ed.work?.controls?.[id] ?? {};
    const app = document.getElementById("app").getBoundingClientRect();
    const sel = document.querySelector(`.padedit__sel[data-ctl="${id}"]`)?.getBoundingClientRect();
    return {
      scale: rec.scale ?? 1,
      x: rec.x,
      y: rec.y,
      w: sel?.width ?? 0,
      cx: sel ? sel.left + sel.width / 2 : 0,
      cy: sel ? sel.top + sel.height / 2 : 0,
      appW: app.width,
      selected: ed.selected,
      drag: Boolean(ed.drag),
      badge: document.querySelector(`.padedit__sel[data-ctl="${id}"] .padedit__badge`)?.textContent ?? "",
      hit: sel ? (() => { const n = document.elementFromPoint(sel.left + sel.width / 2, sel.top + sel.height / 2); return `${n?.className ?? ""}${n?.dataset?.ctl ? "[" + n.dataset.ctl + "]" : ""}`; })() : "",
    };
  }, id);

// 손가락 1 = 조작부 가운데, 손가락 2 = 가운데에서 화면 안쪽으로 from px → 거리 to px(두 손가락이 같은 만큼 벌어짐 · 오므라듦).
async function pinch(id, from, to, { steps = 8, third = false } = {}) {
  await page.evaluate((id) => window.webgba.padEditor.select(id), id);
  await frames();
  const s = await look(id);
  const dir = s.cx > s.appW / 2 ? -1 : 1;
  const p1 = (gap) => ({ id: 1, x: s.cx - (dir * (gap - from)) / 2, y: s.cy });
  const p2 = (gap) => ({ id: 2, x: s.cx + dir * (from + (gap - from) / 2), y: s.cy });
  await touch("touchStart", [p1(from)]);
  await touch("touchMove", [{ ...p1(from), x: p1(from).x + 1 }]);
  await touch("touchStart", [{ ...p1(from), x: p1(from).x + 1 }, p2(from)]);
  if (third) await touch("touchStart", [{ ...p1(from), x: p1(from).x + 1 }, p2(from), { id: 3, x: 195, y: 330 }]);
  for (let i = 1; i <= steps; i++) {
    const gap = from + ((to - from) * i) / steps;
    const pts = [p1(gap), p2(gap)];
    if (third) pts.push({ id: 3, x: 195 + i * 6, y: 330 + i * 6 });
    await touch("touchMove", pts);
    await frames();
  }
  const mid = await look(id);
  await touch("touchEnd", []);
  await frames();
  return { before: s, mid, after: await look(id) };
}

await page.evaluate(() => window.webgba.padEditor.startEdit(false));
await page.waitForTimeout(200);
const editing = await page.evaluate(() => window.webgba.padEditor.editing);
ok("편집 시작(세로, 게임 없음)", editing);

// 1. A 버튼 벌리기 — 두 배 거리 → 상한 200%, 가운데 그대로, 선택 유지(둘째 손가락이 격자에 닿아도)
{
  const r = await pinch("a", 50, 110);
  ok("A 벌리기(거리 2.2배) = 200%(상한)", near(r.after.scale, 2, 0.001), `${r.before.scale} → ${r.after.scale} · 상자 ${Math.round(r.before.w)} → ${Math.round(r.after.w)}px · 표시 「${r.after.badge}」`);
  ok("A 벌리는 동안 상자가 커짐 · 가운데 그대로", r.mid.w > r.before.w * 1.5 && near(r.after.cx, r.before.cx, 2) && near(r.after.cy, r.before.cy, 2), `가운데 (${Math.round(r.before.cx)},${Math.round(r.before.cy)}) → (${Math.round(r.after.cx)},${Math.round(r.after.cy)})`);
  ok("A 선택 유지 · 끌기 끝남", r.after.selected === "a" && !r.after.drag, `선택 ${r.after.selected}`);
  if (opt.shots) await page.screenshot({ path: path.join(opt.shots, "pad_pinch_out.png") });
}

// 2. A 오므리기 — 하한 75%
{
  const r = await pinch("a", 120, 20);
  ok("A 오므리기 = 75%(하한)", near(r.after.scale, 0.75, 0.001), `${r.before.scale} → ${r.after.scale}`);
}

// 3. B 중간 비율 — 거리 1.25배 → 125%(시작 100%)
{
  const r = await pinch("b", 80, 100);
  ok("B 거리 1.25배 = 125%", near(r.after.scale, r.before.scale * 1.25, 0.03), `${r.before.scale} → ${r.after.scale}`);
}

// 4. 한 손가락 끌기 = 이동만(크기 그대로)
{
  const s = await look("b");
  await touch("touchStart", [{ id: 1, x: s.cx, y: s.cy }]);
  for (let i = 1; i <= 6; i++) {
    await touch("touchMove", [{ id: 1, x: s.cx - i * 5, y: s.cy - i * 4 }]);
    await frames();
  }
  await touch("touchEnd", []);
  await frames();
  const e = await look("b");
  ok("한 손가락 끌기 = 이동 · 크기 그대로", near(e.scale, s.scale, 0.001) && e.cx < s.cx - 10, `가운데 x ${Math.round(s.cx)} → ${Math.round(e.cx)} · ${s.scale} → ${e.scale}`);
}

// 5. 셋째 손가락은 무시(크기 조정 계속, 다른 조작부 선택 안 됨)
{
  const r = await pinch("dir", 60, 90, { third: true });
  ok("방향 + 셋째 손가락 = 1.5배 · 선택 그대로", near(r.after.scale, r.before.scale * 1.5, 0.05) && r.after.selected === "dir", `${r.before.scale} → ${r.after.scale} · 선택 ${r.after.selected}`);
}

// 6. 화면(게임 그림)도 두 손가락으로
{
  const r = await pinch("screen", 100, 80);
  ok("화면 거리 0.8배 = 80%", near(r.after.scale, r.before.scale * 0.8, 0.03), `${r.before.scale} → ${r.after.scale} · 가운데 요소 ${r.before.hit}`);
}

// 6b. 모서리 손잡이(한 손가락)는 그대로 — SELECT 손잡이를 바깥으로 끌면 커짐
{
  await page.evaluate(() => window.webgba.padEditor.select("SELECT"));
  await frames();
  const s = await look("SELECT");
  const h = await page.evaluate(() => {
    const b = document.querySelector('.padedit__sel[data-ctl="SELECT"] > .padedit__handle:not(.padedit__handle--x):not(.padedit__handle--y)').getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  const ux = h.x - s.cx;
  const uy = h.y - s.cy;
  await touch("touchStart", [{ id: 1, x: h.x, y: h.y }]);
  for (let i = 1; i <= 6; i++) {
    await touch("touchMove", [{ id: 1, x: h.x + (ux * 0.4 * i) / 6, y: h.y + (uy * 0.4 * i) / 6 }]);
    await frames();
  }
  await touch("touchEnd", []);
  await frames();
  const e = await look("SELECT");
  ok("모서리 손잡이 끌기 = 커짐(기존 그대로)", e.scale > s.scale * 1.2 && near(e.cx, s.cx, 2), `${s.scale} → ${e.scale}`);
}

// 7. 저장 → 다시 편집 = 같은 크기
{
  const want = await page.evaluate(() => ({ a: window.webgba.padEditor.work.controls.a.scale, b: window.webgba.padEditor.work.controls.b.scale }));
  await page.evaluate(() => window.webgba.padEditor.save());
  await page.waitForTimeout(150);
  await page.evaluate(() => window.webgba.padEditor.startEdit(false));
  await page.waitForTimeout(150);
  const got = await page.evaluate(() => ({ a: window.webgba.padEditor.work.controls.a.scale, b: window.webgba.padEditor.work.controls.b.scale }));
  ok("저장 → 다시 편집 같은 크기", near(got.a, want.a, 0.001) && near(got.b, want.b, 0.001), `A ${want.a}/${got.a} · B ${want.b}/${got.b}`);
  await page.evaluate(() => window.webgba.padEditor.exit(false));
  await page.waitForTimeout(150);
}

// 8. 편집이 아닐 때 두 손가락 = 크기 안 바뀜(버튼 누르기 그대로)
{
  const before = await page.evaluate(() => JSON.stringify(window.webgba.state.prefs.padLayout ?? null));
  const r = await page.evaluate(() => {
    const b = document.querySelector(".key--a").getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  await touch("touchStart", [{ id: 1, x: r.x, y: r.y }]);
  await touch("touchStart", [{ id: 1, x: r.x, y: r.y }, { id: 2, x: r.x + 40, y: r.y }]);
  await touch("touchMove", [{ id: 1, x: r.x - 30, y: r.y }, { id: 2, x: r.x + 70, y: r.y }]);
  await touch("touchEnd", []);
  await frames();
  const after = await page.evaluate(() => JSON.stringify(window.webgba.state.prefs.padLayout ?? null));
  ok("편집 밖 두 손가락 = 배치 그대로", before === after);
}

ok("페이지 오류 없음", !errors.length, errors.join(" | "));
console.log(`\n통과 ${pass} · 실패 ${fail}`);
await browser.close();
server.close();
clearTimeout(LIMIT);
process.exit(fail ? 1 : 0);
