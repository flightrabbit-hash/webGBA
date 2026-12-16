// 화면 방향 설정(자동 · 세로 고정 · 가로 고정) 헤드리스 시험(로컬 전용, 롬 없음, 시작 화면의 가상 버튼으로 봄).
// ① 안드로이드 크롬 · 삼성 인터넷 · 아이폰 사파리 UA × 세로 · 가로 크기 × 세 설정: 돌림 각도 · 레이아웃 방향 · 가상 버튼(A · B · START · 방향 위 · 오른쪽)을
//    CDP 실제 터치로 눌러 그 키만 눌리는지 · 설정 창 · 도구 막대 · 패드가 화면 안에 있는지.
// ② 돌림 방향(기기 각도 90 · 270 · 0 · 180), 잠금 성공 흉내(돌림 없음 → 크기 바뀜 / 1.5초 뒤에도 그대로면 돌림 · 자동이면 unlock · 전체 화면 바뀜 때 다시 잠금),
//    설정 창에서 터치로 고르기 → 저장 → 다시 열어도 유지, 돌린 화면에서 설정 창 터치 스크롤.
// ③-1 돌리기(세로 0 → 가로 90 · 가로 90 → 세로 0) · 반대쪽으로 뒤집기(90 → 270 · 0 → 180): rAF마다 각도 · 돌림 · 배율 · body 상자를 기록해
//      바뀐 첫 프레임부터 새 돌림이고 배율 1 · 화면 크기 · 위치가 돌리기 전과 같은지.
// ③-2 안드로이드(전체 화면이어야 잠금 성공 흉내): 설정에서 고르기 · 앱 켠 뒤 첫 터치 → 전체 화면 → 잠금, 자동이면 전체 화면 닫음,
//      사용자가 전체 화면을 나가면 다시 보일 때까지 재진입 없음, 전체 화면에서도 거부면 닫고 멈춤, 아이폰은 전체 화면 요청 없음.
// ③ --shots 가 있으면 아이폰 UA 여섯 화면(세 설정 × 세로 · 가로)을 3배로 찍고 한 장으로 모음(방향_3배.png).
//   node web/test/web-orient.mjs [--dist <web/dist>] [--shots <캡처 폴더>] [--chrome <chrome.exe>]
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { startLocal } from "../../tools/test/mp-local.mjs";

const args = process.argv.slice(2);
const opt = {};
for (let i = 0; i < args.length; i++) opt[args[i].replace(/^--/, "")] = args[++i];
const SHOTS = opt.shots ?? "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const CHROME = opt.chrome ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const require = createRequire(process.env.PLAYWRIGHT_DIR ? path.join(process.env.PLAYWRIGHT_DIR, "noop.js") : import.meta.url);
const { chromium } = require("playwright-core");
const LIMIT = setTimeout(() => {
  console.error("상한 8분 초과 — 종료");
  process.exit(3);
}, 480000);

let pass = 0;
let fail = 0;
const ok = (name, good, detail = "") => {
  if (good) pass++;
  else fail++;
  console.log(`${good ? "통과" : "실패"}  ${name}${detail ? ` — ${detail}` : ""}`);
};

const UA = {
  android: "Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  samsung: "Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36",
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
};
const UA_NAME = { android: "안드로이드 크롬", samsung: "삼성 인터넷", iphone: "아이폰 사파리" };
const SET_NAME = { auto: "자동", portrait: "세로 고정", landscape: "가로 고정" };
const SIZE = { portrait: { width: 390, height: 844 }, landscape: { width: 844, height: 390 } };
const ORIENT_NAME = { portrait: "세로", landscape: "가로" };

const local = await startLocal(opt.dist ? { dist: path.resolve(opt.dist) } : {});
const browser = await chromium.launch({ executablePath: CHROME, headless: true });

async function open({ ua, orient, setting, lock }) {
  const context = await browser.newContext({ viewport: SIZE[orient], hasTouch: true, isMobile: true, deviceScaleFactor: 3, reducedMotion: "reduce", serviceWorkers: "block", locale: "ko-KR", userAgent: UA[ua] });
  await context.addInitScript(
    ({ setting, lock }) => {
      Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
      localStorage.setItem("webgba.installHint", "1");
      if (!localStorage.getItem("webgba.prefs")) localStorage.setItem("webgba.prefs", JSON.stringify({ lang: "ko", orient: setting }));
      window.__lockCalls = [];
      window.__unlocks = 0;
      window.__fullCalls = 0;
      const realFull = Element.prototype.requestFullscreen;
      Element.prototype.requestFullscreen = function requestFullscreen(...rest) {
        window.__fullCalls++;
        return realFull.apply(this, rest);
      };
      const api = screen.orientation;
      if (!api) return;
      const realLock = api.lock?.bind(api);
      const realUnlock = api.unlock?.bind(api);
      api.lock = (value) => {
        window.__lockCalls.push(value);
        if (lock === "reject") return Promise.reject(new DOMException("not supported", "NotSupportedError"));
        if (lock === "resolve") return Promise.resolve();
        if (lock === "full") return document.fullscreenElement ? Promise.resolve() : Promise.reject(new DOMException("fullscreen required", "NotSupportedError"));
        return realLock(value);
      };
      api.unlock = () => {
        window.__unlocks++;
        try {
          realUnlock?.();
        } catch {}
      };
    },
    { setting, lock },
  );
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(local.base);
  await page.waitForFunction(() => document.documentElement.dataset.ready === "1", null, { timeout: 30000 });
  await page.waitForTimeout(400);
  const cdp = await context.newCDPSession(page);
  return { context, page, cdp, errors };
}

const info = (page) =>
  page.evaluate(() => {
    const w = window.webgba;
    return { deg: w.turn.deg(), layout: document.body.dataset.layout, vw: w.turn.viewW(), vh: w.turn.viewH(), iw: innerWidth, ih: innerHeight, locked: w.turn.locked(), lockCalls: [...window.__lockCalls], unlocks: window.__unlocks, fullCalls: window.__fullCalls, full: Boolean(document.fullscreenElement), angle: screen.orientation?.angle, saved: JSON.parse(localStorage.getItem("webgba.prefs") || "{}").orient };
  });

async function touchAt(cdp, x, y, hold = 40) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 1, radiusX: 8, radiusY: 8, force: 1 }] });
  await new Promise((resolve) => setTimeout(resolve, hold));
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

async function press(page, cdp, name) {
  const pt = await page.evaluate((name) => {
    const w = window.webgba;
    const dir = ["UP", "DOWN", "LEFT", "RIGHT"].includes(name);
    const node = dir ? document.querySelector("[data-dpad]") : document.querySelector(`[data-key="${name}"]`);
    if (!node) return null;
    const r = node.getBoundingClientRect();
    let x = r.left + r.width / 2;
    let y = r.top + r.height / 2;
    const d = Math.min(r.width, r.height) * 0.36;
    if (name === "UP") y -= d;
    if (name === "DOWN") y += d;
    if (name === "LEFT") x -= d;
    if (name === "RIGHT") x += d;
    const [rx, ry] = w.turn.toReal(x, y);
    return { x: rx, y: ry };
  }, name);
  if (!pt) return "없음";
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...pt, id: 1, radiusX: 8, radiusY: 8, force: 1 }] });
  await page.waitForTimeout(40);
  const down = await page.evaluate(() => {
    const { pad, player } = window.webgba;
    const keys = [...pad.down].sort();
    return keys.filter((key) => player.held & (player.bitOf.get(key) ?? 0)).join("+") || "-";
  });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(40);
  return down;
}

const inside = (box, w, h) => box && box[0] >= -1 && box[1] >= -1 && box[2] <= w + 1 && box[3] <= h + 1 && box[2] - box[0] > 4 && box[3] - box[1] > 4;

const boxes = (page, sel) =>
  page.evaluate((sel) => {
    const w = window.webgba;
    const node = document.querySelector(sel);
    if (!node || !node.getClientRects().length) return null;
    const l = node.getBoundingClientRect();
    const r = w.turn.realRect(node);
    return { local: [l.left, l.top, l.right, l.bottom], real: [r.left, r.top, r.right, r.bottom] };
  }, sel);

const shown = (page, sel) =>
  page.evaluate((sel) => {
    const w = window.webgba;
    const list = [];
    for (const node of document.querySelectorAll(sel)) {
      const l = node.getBoundingClientRect();
      if (l.width < 1 || l.height < 1 || getComputedStyle(node).visibility === "hidden") continue;
      const r = w.turn.realRect(node);
      list.push({ name: node.id || node.dataset.key || "dpad", local: [l.left, l.top, l.right, l.bottom], real: [r.left, r.top, r.right, r.bottom] });
    }
    return list;
  }, sel);

async function openSettings(page) {
  await page.evaluate(() => window.webgba.openSheet("settings"));
  await page.waitForTimeout(450);
}

const orientRow = (page) =>
  page.evaluate(() => {
    const row = [...document.querySelectorAll("#sheet .field")].find((field) => field.querySelector(".field__label")?.textContent === "화면 방향");
    return row ? row.querySelector(".pick__value")?.textContent ?? "" : null;
  });

async function tapNode(page, cdp, finder, arg) {
  const pt = await page.evaluate(
    ({ finder, arg }) => {
      const node = new Function("arg", finder)(arg);
      if (!node) return null;
      const r = window.webgba.turn.realRect(node);
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    },
    { finder, arg },
  );
  if (!pt) return false;
  await touchAt(cdp, pt.x, pt.y);
  await page.waitForTimeout(350);
  return true;
}

async function pickOrient(page, cdp, label) {
  await tapNode(page, cdp, `return [...document.querySelectorAll("#sheet .field")].find((f) => f.querySelector(".field__label")?.textContent === "화면 방향")?.querySelector(".pick");`);
  const listOk = await boxes(page, "#choice .choice__panel, #choice [role=listbox], #choice");
  const tapped = await tapNode(page, cdp, `return [...document.querySelectorAll("#choice [role=option], #choice button")].find((n) => n.textContent.trim() === arg);`, label);
  await page.waitForTimeout(400);
  return { listOk, tapped };
}

const expectDeg = (orient, setting) => (setting === "auto" || setting === orient ? 0 : setting === "portrait" ? -90 : 90);

async function matrixCase(ua, orient, setting) {
  const lock = ua === "iphone" ? "reject" : "real";
  const { context, page, cdp, errors } = await open({ ua, orient, setting, lock });
  const s = await info(page);
  const wantDeg = expectDeg(orient, setting);
  const wantLayout = setting === "auto" ? orient : setting;
  const keys = {};
  for (const name of ["A", "B", "START", "UP", "RIGHT"]) keys[name] = await press(page, cdp, name);
  const keysOk = Object.entries(keys).every(([name, got]) => got === name);
  const controls = await shown(page, "#bar .tool, .pad [data-key], .pad [data-dpad]");
  await openSettings(page);
  const panel = await boxes(page, "#sheet .sheet__panel");
  const row = await orientRow(page);
  const out = [...controls, ...(panel ? [{ name: "설정 창", ...panel }] : [])].filter((b) => !inside(b.local, s.vw, s.vh) || !inside(b.real, s.iw, s.ih));
  const name = `[${UA_NAME[ua]} · ${ORIENT_NAME[orient]} ${SIZE[orient].width}×${SIZE[orient].height} · ${SET_NAME[setting]}]`;
  ok(`${name} 돌림 ${wantDeg} · 레이아웃 ${wantLayout}`, s.deg === wantDeg && s.layout === wantLayout && (setting === "auto" || s.lockCalls.includes(setting)), `돌림 ${s.deg} · ${s.layout} · 잠금 시도 ${s.lockCalls.join(",") || "없음"} · 잠김 ${s.locked || "아님"}`);
  ok(`${name} 가상 버튼 A · B · START · 위 · 오른쪽`, keysOk, Object.entries(keys).map(([k, v]) => `${k}→${v}`).join(" "));
  ok(`${name} 도구 버튼 · 가상 버튼 · 설정 창 화면 안 · 설정 항목 「화면 방향: ${SET_NAME[setting]}」`, panel && controls.length > 5 && !out.length && row === SET_NAME[setting] && !errors.length, `보이는 조작 ${controls.length}개 · 설정 창 ${panel?.local.map(Math.round).join(",")} / ${Math.round(s.vw)}×${Math.round(s.vh)} · 항목 ${row}${out.length ? ` · 밖 ${out.map((b) => `${b.name}(${b.real.map(Math.round).join(",")})`).join(" ")}` : ""}${errors.length ? ` · 오류 ${errors[0]}` : ""}`);
  await context.close();
}

async function angleCase(setting, orient, type, angle, want) {
  const { context, page, errors } = await open({ ua: "iphone", orient, setting, lock: "reject" });
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setDeviceMetricsOverride", { ...SIZE[orient], deviceScaleFactor: 3, mobile: true, screenOrientation: { type, angle } });
  await page.waitForTimeout(400);
  const s = await info(page);
  ok(`[돌림 방향] ${SET_NAME[setting]} · ${ORIENT_NAME[orient]} 화면 · 기기 각도 ${angle} → 돌림 ${want}`, s.deg === want && !errors.length, `각도 ${s.angle} · 돌림 ${s.deg} · ${s.layout}`);
  await context.close();
}

async function lockCases() {
  {
    const { context, page, cdp, errors } = await open({ ua: "android", orient: "landscape", setting: "auto", lock: "resolve" });
    await openSettings(page);
    await pickOrient(page, cdp, "세로 고정");
    const first = await info(page);
    await page.setViewportSize(SIZE.portrait);
    await page.waitForTimeout(400);
    const turned = await info(page);
    ok("[잠금 성공 흉내] 가로 화면에서 세로 고정: 잠금 뒤 CSS 돌림 없음 → 기기가 돌아 세로 크기가 되면 세로 레이아웃", first.deg === 0 && first.locked === "portrait" && turned.deg === 0 && turned.layout === "portrait" && !errors.length, `처음 돌림 ${first.deg} · 잠김 ${first.locked} → ${turned.iw}×${turned.ih} 돌림 ${turned.deg} · ${turned.layout}`);
    await pickOrient(page, cdp, "자동");
    const auto = await info(page);
    ok("[잠금 성공 흉내] 설정에서 자동으로 바꾸면 unlock · 돌림 없음 · 저장 auto", auto.unlocks >= 1 && auto.deg === 0 && auto.saved === "auto" && !auto.locked, `unlock ${auto.unlocks} · 돌림 ${auto.deg} · 저장 ${auto.saved}`);
    await pickOrient(page, cdp, "세로 고정");
    const before = (await info(page)).lockCalls.length;
    await page.evaluate(() => document.dispatchEvent(new Event("fullscreenchange")));
    await page.waitForTimeout(200);
    const after = await info(page);
    ok("[잠금 성공 흉내] 전체 화면 바뀜(fullscreenchange) 때 다시 잠금", after.lockCalls.length === before + 1 && after.locked === "portrait", `잠금 시도 ${before} → ${after.lockCalls.length}`);
    await context.close();
  }
  {
    const { context, page, cdp, errors } = await open({ ua: "samsung", orient: "landscape", setting: "auto", lock: "resolve" });
    await openSettings(page);
    await pickOrient(page, cdp, "세로 고정");
    const first = await info(page);
    await page.waitForTimeout(1700);
    const late = await info(page);
    ok("[잠금 성공 흉내] 잠금은 됐다는데 1.5초 뒤에도 가로 크기 그대로면 CSS 돌림으로", first.deg === 0 && late.deg === -90 && late.layout === "portrait" && !errors.length, `처음 ${first.deg} → 1.7초 뒤 ${late.deg} · ${late.layout}`);
    await context.close();
  }
}

async function flipCase(setting, orient, from, toOrient, to, want) {
  const { context, page, errors } = await open({ ua: "iphone", orient, setting, lock: "reject" });
  const cdp = await context.newCDPSession(page);
  const type = (angle) => (angle === 0 ? "portraitPrimary" : angle === 180 ? "portraitSecondary" : angle === 90 ? "landscapePrimary" : "landscapeSecondary");
  await cdp.send("Emulation.setDeviceMetricsOverride", { ...SIZE[orient], deviceScaleFactor: 3, mobile: true, screenOrientation: { type: type(from), angle: from } });
  await page.waitForTimeout(400);
  await page.evaluate(() => {
    window.__frames = [];
    const loop = () => {
      const b = document.body.getBoundingClientRect();
      window.__frames.push({ a: screen.orientation.angle, w: innerWidth, deg: window.webgba.turn.deg(), s: visualViewport.scale, box: [b.left, b.top, b.width, b.height].map(Math.round).join(",") });
      if (window.__frames.length < 40) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  await page.waitForTimeout(60);
  await cdp.send("Emulation.setDeviceMetricsOverride", { ...SIZE[toOrient], deviceScaleFactor: 3, mobile: true, screenOrientation: { type: type(to), angle: to } });
  await page.waitForTimeout(500);
  const frames = await page.evaluate(() => window.__frames);
  const before = frames.find((f) => f.a === from);
  const after = frames.filter((f) => f.a === to && f.w === SIZE[toOrient].width);
  const wrong = after.filter((f) => f.deg !== want).length;
  const moved = after.filter((f) => f.s !== 1 || f.box !== before?.box).length;
  const title = orient === toOrient ? "반대쪽으로 뒤집기" : "돌리기";
  ok(`[${title}] ${SET_NAME[setting]} · ${ORIENT_NAME[orient]} 각도 ${from} → ${ORIENT_NAME[toOrient]} 각도 ${to}: 바뀐 첫 프레임부터 돌림 ${want} · 배율 1 · 화면 크기 · 위치 그대로(다른 프레임 0)`, after.length > 3 && wrong === 0 && moved === 0 && !errors.length, `바뀐 뒤 프레임 ${after.length}개 · 엉뚱한 방향 ${wrong}개 · 배율 · 크기 · 위치 다름 ${moved}개 · 돌리기 전 ${before?.box} · 처음 ${after.slice(0, 3).map((f) => `${f.deg}/${f.s}/${f.box}`).join(" ")}`);
  await context.close();
}

async function fullCases() {
  {
    const { context, page, cdp, errors } = await open({ ua: "android", orient: "landscape", setting: "auto", lock: "full" });
    await openSettings(page);
    await pickOrient(page, cdp, "세로 고정");
    await page.waitForTimeout(300);
    const first = await info(page);
    ok("[안드로이드 전체 화면 잠금] 가로 화면에서 세로 고정을 고르면 잠금 거부 → 전체 화면 → 다시 잠금 성공(OS가 돌기 전까지 CSS 돌림 유지)", first.full && first.fullCalls === 1 && first.locked === "portrait" && first.deg === -90 && first.lockCalls.length >= 2 && !errors.length, `전체 화면 ${first.full} · 요청 ${first.fullCalls} · 잠김 ${first.locked || "아님"} · 돌림 ${first.deg} · 잠금 시도 ${first.lockCalls.length}`);
    await page.setViewportSize(SIZE.portrait);
    await page.waitForTimeout(400);
    const turned = await info(page);
    ok("[안드로이드 전체 화면 잠금] 잠금으로 기기 화면이 세로가 되면 CSS 돌림 없이 세로 레이아웃", turned.deg === 0 && turned.layout === "portrait" && turned.locked === "portrait", `${turned.iw}×${turned.ih} 돌림 ${turned.deg} · ${turned.layout}`);
    await openSettings(page);
    await pickOrient(page, cdp, "자동");
    await page.waitForTimeout(300);
    const auto = await info(page);
    ok("[안드로이드 전체 화면 잠금] 자동으로 바꾸면 unlock · 우리가 연 전체 화면 닫음", !auto.full && auto.unlocks >= 1 && !auto.locked && auto.deg === 0 && auto.saved === "auto", `전체 화면 ${auto.full} · unlock ${auto.unlocks} · 돌림 ${auto.deg}`);
    await context.close();
  }
  {
    const { context, page, cdp, errors } = await open({ ua: "android", orient: "landscape", setting: "portrait", lock: "full" });
    const boot = await info(page);
    ok("[안드로이드 앱 켤 때] 저장된 세로 고정: 손대기 전에는 전체 화면 요청 없이 CSS 돌림", !boot.full && boot.fullCalls === 0 && boot.deg === -90 && !boot.locked, `전체 화면 ${boot.full} · 요청 ${boot.fullCalls} · 돌림 ${boot.deg}`);
    await press(page, cdp, "B");
    await page.waitForTimeout(300);
    const tapped = await info(page);
    ok("[안드로이드 앱 켤 때] 첫 터치에서 전체 화면 → 잠금 성공", tapped.full && tapped.fullCalls === 1 && tapped.locked === "portrait" && !errors.length, `전체 화면 ${tapped.full} · 요청 ${tapped.fullCalls} · 잠김 ${tapped.locked || "아님"}`);
    await page.evaluate(() => document.exitFullscreen());
    await page.waitForTimeout(300);
    await press(page, cdp, "B");
    await page.waitForTimeout(300);
    const left = await info(page);
    ok("[안드로이드 앱 켤 때] 사용자가 전체 화면을 나가면 다음 터치에서 다시 들어가지 않음(CSS 돌림으로)", !left.full && left.fullCalls === 1 && !left.locked && left.deg === -90, `전체 화면 ${left.full} · 요청 ${left.fullCalls} · 돌림 ${left.deg}`);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForTimeout(200);
    await press(page, cdp, "B");
    await page.waitForTimeout(300);
    const back = await info(page);
    ok("[안드로이드 다시 보일 때] 앱으로 돌아온 뒤 첫 터치에서 다시 전체 화면 → 잠금", back.full && back.fullCalls === 2 && back.locked === "portrait" && !errors.length, `전체 화면 ${back.full} · 요청 ${back.fullCalls} · 잠김 ${back.locked || "아님"}`);
    await context.close();
  }
  {
    const { context, page, cdp, errors } = await open({ ua: "android", orient: "landscape", setting: "portrait", lock: "reject" });
    await press(page, cdp, "B");
    await page.waitForTimeout(300);
    await press(page, cdp, "A");
    await page.waitForTimeout(300);
    const s = await info(page);
    ok("[안드로이드 잠금 불가 기기] 전체 화면에서도 잠금이 거부되면 전체 화면을 닫고 다시 시도하지 않음", !s.full && s.fullCalls === 1 && s.deg === -90 && !errors.length, `전체 화면 ${s.full} · 요청 ${s.fullCalls} · 돌림 ${s.deg}`);
    await context.close();
  }
  {
    const { context, page, cdp, errors } = await open({ ua: "iphone", orient: "landscape", setting: "portrait", lock: "reject" });
    await press(page, cdp, "B");
    await page.waitForTimeout(300);
    const s = await info(page);
    ok("[아이폰] 전체 화면 요청 없음(잠금 API 없음 · 아이폰은 문서 전체 화면 없음)", !s.full && s.fullCalls === 0 && s.deg === -90 && !errors.length, `요청 ${s.fullCalls} · 돌림 ${s.deg}`);
    await context.close();
  }
}

async function flowCase() {
  const { context, page, cdp, errors } = await open({ ua: "iphone", orient: "portrait", setting: "auto", lock: "reject" });
  await openSettings(page);
  const { listOk, tapped } = await pickOrient(page, cdp, "가로 고정");
  const s = await info(page);
  const row = await orientRow(page);
  const panel = await boxes(page, "#sheet .sheet__panel");
  ok("[설정 터치 고르기] 아이폰 세로: 「화면 방향」 → 목록 → 「가로 고정」 → 바로 돌림 90 · 가로 레이아웃 · 저장 · 설정 창 화면 안", Boolean(listOk) && tapped && s.deg === 90 && s.layout === "landscape" && s.saved === "landscape" && row === "가로 고정" && panel && inside(panel.local, s.vw, s.vh) && inside(panel.real, s.iw, s.ih) && !errors.length, `돌림 ${s.deg} · ${s.layout} · 저장 ${s.saved} · 항목 ${row}`);
  const scroll = await page.evaluate(() => {
    const body = document.querySelector("#sheet .sheet__body");
    const r = body.getBoundingClientRect();
    const w = window.webgba;
    return { max: body.scrollHeight - body.clientHeight, a: w.turn.toReal(r.left + r.width / 2, r.top + r.height * 0.8), b: w.turn.toReal(r.left + r.width / 2, r.top + r.height * 0.2) };
  });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: scroll.a[0], y: scroll.a[1], id: 1 }] });
  for (let i = 1; i <= 10; i++) {
    const x = scroll.a[0] + ((scroll.b[0] - scroll.a[0]) * i) / 10;
    const y = scroll.a[1] + ((scroll.b[1] - scroll.a[1]) * i) / 10;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y, id: 1 }] });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(400);
  const top = await page.evaluate(() => document.querySelector("#sheet .sheet__body").scrollTop);
  ok("[돌린 화면 스크롤] 가로 고정으로 돌린 설정 창을 손가락으로 위로 밀면 아래로 스크롤", scroll.max <= 0 || top > 20, `스크롤 ${Math.round(top)} / 최대 ${scroll.max}`);
  await page.reload();
  await page.waitForFunction(() => document.documentElement.dataset.ready === "1", null, { timeout: 30000 });
  await page.waitForTimeout(400);
  const again = await info(page);
  ok("[다시 열기] 저장한 가로 고정 유지(세로 화면 → 돌림 90)", again.deg === 90 && again.layout === "landscape" && again.saved === "landscape", `돌림 ${again.deg} · ${again.layout}`);
  await context.close();
}

async function shots() {
  const files = [];
  for (const orient of ["portrait", "landscape"]) {
    for (const setting of ["auto", "portrait", "landscape"]) {
      const { context, page } = await open({ ua: "iphone", orient, setting, lock: "reject" });
      const file = path.join(SHOTS, `${orient}_${setting}.png`);
      await page.screenshot({ path: file });
      files.push({ orient, setting, file });
      await context.close();
    }
  }
  const context = await browser.newContext({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const cell = (f) => `<figure><figcaption>${ORIENT_NAME[f.orient]}로 든 폰 (${SIZE[f.orient].width}×${SIZE[f.orient].height}) · 화면 방향: ${SET_NAME[f.setting]}</figcaption><img src="data:image/png;base64,${fs.readFileSync(f.file).toString("base64")}"></figure>`;
  const row = (orient) => `<div class="row">${files.filter((f) => f.orient === orient).map(cell).join("")}</div>`;
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:48px;background:#202330;color:#fff;font:bold 64px sans-serif;width:max-content}.row{display:flex;gap:64px;margin-bottom:64px;align-items:flex-start}figure{margin:0}figcaption{margin-bottom:24px}img{display:block;outline:6px solid #8a93b8}</style>${row("portrait")}${row("landscape")}`);
  await page.waitForTimeout(300);
  const out = path.join(SHOTS, "방향_3배.png");
  await page.screenshot({ path: out, fullPage: true });
  await context.close();
  for (const f of files) fs.rmSync(f.file);
  console.log(`캡처 ${out}`);
}

try {
  for (const ua of ["android", "samsung", "iphone"]) for (const orient of ["portrait", "landscape"]) for (const setting of ["auto", "portrait", "landscape"]) await matrixCase(ua, orient, setting);
  await angleCase("portrait", "landscape", "landscapePrimary", 90, -90);
  await angleCase("portrait", "landscape", "landscapeSecondary", 270, 90);
  await angleCase("landscape", "portrait", "portraitPrimary", 0, 90);
  await angleCase("landscape", "portrait", "portraitSecondary", 180, -90);
  await flipCase("portrait", "portrait", 0, "landscape", 90, -90);
  await flipCase("landscape", "landscape", 90, "portrait", 0, 90);
  await flipCase("portrait", "landscape", 90, "landscape", 270, 90);
  await flipCase("landscape", "portrait", 0, "portrait", 180, -90);
  await lockCases();
  await fullCases();
  await flowCase();
  if (SHOTS) await shots();
} catch (error) {
  fail++;
  console.log(`실패  시험 중단 — ${error.stack || error}`);
} finally {
  await browser.close();
  await local.close();
  clearTimeout(LIMIT);
}
console.log(`\n통과 ${pass} · 실패 ${fail}`);
process.exit(fail ? 1 : 0);
