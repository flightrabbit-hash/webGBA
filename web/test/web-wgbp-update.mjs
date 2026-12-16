// 웹 .wgbp 로 만든 직후 최신까지 잇기 시험 — 헤드리스 Chrome, 서버 둘(웹 빌드 · 흉내 R2 update-server.mjs). 실제 R2 안 씀.
//   node web/test/web-wgbp-update.mjs --dist <웹 빌드(--no-sw)> --work <작업 폴더> [--shots <캡처 폴더>]
// 재료 = tools/test/wgbp-chain-fixture.mjs(임의 바이트 바탕 롬 · .wgbp → 1.0.0, 피드 1.0.0 → 1.1.0 → 1.2.0 두 단계).
// 확인: 온라인 = 패치 창이 닫힌 뒤 「업데이트 후 시작」 창 → 1.2.0 실행 · 라이브러리 1.2.0 → 같은 .wgbp 다시 열기 = 롬 · 이름 · 창 없이 1.2.0 →
// 오프라인 = 1.0.0 → 같은 .wgbp 다시 열기(온라인) = 1.2.0 → 받는 중 취소 = 1.0.0. 롬이 든 파일은 브라우저 파일 선택으로만 넘긴다.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { makeChainFixture } from "../../tools/test/wgbp-chain-fixture.mjs";

const require = createRequire(process.env.PLAYWRIGHT_DIR ? path.join(process.env.PLAYWRIGHT_DIR, "noop.js") : import.meta.url);
const { chromium } = require("playwright-core");
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const opt = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) opt[argv[i].replace(/^--/, "")] = argv[++i];
if (!opt.dist || !opt.work) {
  console.error("사용법: node web/test/web-wgbp-update.mjs --dist <웹 빌드> --work <작업 폴더> [--shots <캡처 폴더>]");
  process.exit(2);
}
const CHROME = opt.chrome ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const LIMIT = setTimeout(() => {
  console.error("상한 10분 초과 — 종료");
  process.exit(3);
}, 10 * 60 * 1000);
const FEED_PORT = 9491;
const FEED = `http://127.0.0.1:${FEED_PORT}`;
const OPEN_TITLE = "업데이트 후 시작";
const shots = path.resolve(opt.shots ?? path.join(opt.work, "captures"));
fs.mkdirSync(shots, { recursive: true });
const fx = await makeChainFixture(path.join(path.resolve(opt.work), "fixture"));

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2" };
function serve(dir) {
  const root = path.resolve(dir);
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
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

const results = [];
const ok = (name, pass, detail = "") => {
  results.push({ name, pass: Boolean(pass), detail });
  console.log(`${pass ? "통과" : "실패"} ${name}${detail ? ` — ${detail}` : ""}`);
};

const web = await serve(opt.dist);
const feedServer = spawn(process.execPath, [path.join(repo, "tools", "test", "update-server.mjs"), fx.feeds, String(FEED_PORT)], { stdio: ["ignore", "pipe", "inherit"] });
await new Promise((resolve) => feedServer.stdout.once("data", resolve));
const feedLog = async () => (await (await fetch(`${FEED}/__log`)).json()).map((l) => l.path);
const feedClear = () => fetch(`${FEED}/__clear`);
const feedDelay = (ms) => fetch(`${FEED}/__delay?ms=${ms}`);
const browser = await chromium.launch({ executablePath: CHROME, headless: true });

async function open() {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: "block", reducedMotion: "reduce" });
  await context.addInitScript(
    ([test]) => {
      Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
      if (window !== window.top) return;
      localStorage.setItem("webgba.installHint", "1");
      localStorage.setItem("webgba.updateTest", JSON.stringify(test));
    },
    [{ index: { url: `${FEED}/index.json`, key: fx.pub } }],
  );
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(web.base);
  await page.waitForFunction(() => document.documentElement.dataset.ready === "1", null, { timeout: 60000 });
  await page.evaluate(() => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.id = "chainTestFile";
    input.hidden = true;
    input.addEventListener("change", () => window.webgba.openFiles(input.files));
    document.body.append(input);
  });
  return { context, page, errors };
}

const pick = (page, files) => page.setInputFiles("#chainTestFile", files);
const dialogTitle = (page) => page.evaluate(() => (document.getElementById("dialog").hidden ? "" : document.getElementById("dialogTitle").textContent));
const waitTitle = (page, title, timeout = 30000) => page.waitForFunction((t) => !document.getElementById("dialog").hidden && document.getElementById("dialogTitle").textContent === t, title, { timeout }).then(() => true, () => false);
const nameOk = async (page) => {
  const up = await waitTitle(page, "라이브러리에 둘 이름");
  if (up) await page.click('#dialog [data-action="name-ok"]');
  return up;
};
const playing = (page, version, timeout = 90000) => page.waitForFunction((v) => document.body.dataset.view === "game" && window.webgba.player.running && !window.webgba.state.opening && window.webgba.state.game?.version === v, version, { timeout }).then(() => true, () => false);
const rowState = (page) => page.evaluate(() => {
  const li = document.querySelector("#dialog .upick__item");
  return li ? { state: li.dataset.state, meta: li.querySelector(".upick__meta").textContent } : null;
});
const library = (page) =>
  page.evaluate(async () => {
    const out = [];
    for (const rom of await window.webgba.store.list("rom")) {
      const bytes = await window.webgba.store.bytes(rom.key);
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-1", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
      out.push({ id: rom.gameId ?? "", version: rom.version ?? "", sha1: hash });
    }
    return out;
  });
const watch = (page) =>
  page.evaluate(() => {
    if (window.__w) clearInterval(window.__w.timer);
    const w = (window.__w = { loader: false, dialogs: [], overlap: {} });
    w.timer = setInterval(() => {
      const loader = Boolean(document.querySelector(".loader"));
      if (loader) w.loader = true;
      const dialog = document.getElementById("dialog");
      if (dialog.hidden) return;
      const title = document.getElementById("dialogTitle").textContent;
      if (w.dialogs.at(-1) !== title) w.dialogs.push(title);
      if (!(title in w.overlap)) w.overlap[title] = loader;
    }, 10);
  });
const watched = (page) =>
  page.evaluate(() => {
    const w = window.__w;
    clearInterval(w.timer);
    return { loader: w.loader, dialogs: w.dialogs, overlap: w.overlap };
  });
const close = (page) => page.evaluate(() => window.webgba.closeGame({ quiet: true }));
const onlyLib = (lib, sha) => lib.length === 1 && lib[0].id === fx.id && lib[0].sha1 === sha;

try {
  /* ── A. 온라인: .wgbp + 롬 → 패치 창 닫힘 → 업데이트 후 시작 → 1.2.0 ── */
  {
    const { context, page, errors } = await open();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: 70 * 1024, uploadThroughput: -1 });
    await feedClear();
    await watch(page);
    await pick(page, [fx.wgbp, fx.base]);
    const named = await nameOk(page);
    const asked = await waitTitle(page, OPEN_TITLE);
    const gauge = await page.waitForFunction(() => Number(getComputedStyle(document.querySelector("#dialog .upick__fill")).getPropertyValue("--progress")) >= 0.25, null, { timeout: 30000 }).then(() => true, () => false);
    const row = await rowState(page);
    await page.screenshot({ path: path.join(shots, "web_chain_gauge.png") });
    const done = await playing(page, "1.2.0");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await page.waitForTimeout(800);
    const w = await watched(page);
    const lib = await library(page);
    const log = await feedLog();
    await page.screenshot({ path: path.join(shots, "web_chain_done.png") });
    ok("웹 A 패치로 만든 직후 업데이트 후 시작 창 · 게이지(받는 중 %)", named && asked && gauge && row?.state === "busy" && /받는 중 \d+%/.test(row.meta), JSON.stringify(row));
    ok("웹 A 패치 창이 닫힌 뒤 업데이트 창(겹침 없음)", w.loader && w.overlap[OPEN_TITLE] === false, JSON.stringify(w));
    ok("웹 A 이어 패치 끝 → 1.2.0 실행 · 라이브러리 = 1.2.0 한 항목", done && onlyLib(lib, fx.sha.v120), JSON.stringify(lib));
    ok("웹 A 요청 = 목록 1 + 패치 2(1.0.0 → 1.1.0 → 1.2.0)", log.filter((p) => p.includes("/patches/")).length === 2 && log.filter((p) => p.endsWith("index.json")).length === 1 && log.length === 3, log.join(" "));

    /* ── B. 같은 .wgbp 다시 열기(라이브러리 1.2.0) → 롬 · 이름 · 창 없이 1.2.0 ── */
    await close(page);
    await feedClear();
    await watch(page);
    await pick(page, [fx.wgbp]);
    const doneB = await playing(page, "1.2.0");
    await page.waitForTimeout(500);
    const wB = await watched(page);
    const libB = await library(page);
    ok("웹 B 같은 .wgbp 다시 열기 → 롬 고르기 · 이름 · 업데이트 창 없이 1.2.0 · 요청 0번", doneB && wB.dialogs.length === 0 && !wB.loader && onlyLib(libB, fx.sha.v120) && (await feedLog()).length === 0, JSON.stringify(wB));
    ok("웹 A·B 페이지 오류 없음", errors.length === 0, errors.join(" | "));
    await context.close();
  }

  /* ── C. 오프라인 → 1.0.0 · D. 같은 .wgbp 다시 열기(온라인) → 1.2.0 ── */
  {
    const { context, page, errors } = await open();
    await context.setOffline(true);
    const onLine = await page.evaluate(() => navigator.onLine);
    await feedClear();
    await watch(page);
    await pick(page, [fx.wgbp, fx.base]);
    const named = await nameOk(page);
    const done = await playing(page, "1.0.0");
    await page.waitForTimeout(500);
    const w = await watched(page);
    const lib = await library(page);
    ok("웹 C 오프라인 → 창 없이 1.0.0 실행 · 라이브러리 = 1.0.0 · 요청 0번", onLine === false && named && done && w.loader && !w.dialogs.includes(OPEN_TITLE) && onlyLib(lib, fx.sha.v100) && (await feedLog()).length === 0, `navigator.onLine ${onLine} · ${JSON.stringify(w)}`);
    await close(page);
    await context.setOffline(false);
    await feedClear();
    await watch(page);
    await pick(page, [fx.wgbp]);
    const asked = await waitTitle(page, OPEN_TITLE);
    const doneD = await playing(page, "1.2.0");
    await page.waitForTimeout(500);
    const wD = await watched(page);
    const libD = await library(page);
    ok("웹 D 같은 .wgbp 다시 열기(라이브러리 1.0.0 · 온라인) → 업데이트 후 시작 → 1.2.0 · 라이브러리 = 1.2.0", asked && doneD && wD.dialogs[0] === OPEN_TITLE && onlyLib(libD, fx.sha.v120), JSON.stringify(wD));
    ok("웹 C·D 페이지 오류 없음", errors.length === 0, errors.join(" | "));
    await context.close();
  }

  /* ── E. 받는 중 취소 → 1.0.0 ── */
  {
    const { context, page, errors } = await open();
    await feedDelay(6000);
    await feedClear();
    await watch(page);
    await pick(page, [fx.wgbp, fx.base]);
    const named = await nameOk(page);
    const asked = await waitTitle(page, OPEN_TITLE);
    const busy = await page.waitForFunction(() => document.querySelector("#dialog .upick__item")?.dataset.state === "busy", null, { timeout: 20000 }).then(() => true, () => false);
    await page.waitForTimeout(300);
    const seen = await page.evaluate(() => ({ title: document.getElementById("dialog").hidden ? "" : document.getElementById("dialogTitle").textContent, buttons: [...document.querySelectorAll("#dialog-actions [data-action], #dialog .dialog__actions [data-action]")].map((b) => `${b.dataset.action}:${b.textContent.trim()}`), row: document.querySelector("#dialog .upick__item")?.dataset.state ?? "" }));
    const later = page.locator('#dialog [data-action="update-later"]');
    const label = (await later.count()) ? await later.textContent({ timeout: 5000 }) : "";
    if (label) await later.click({ timeout: 5000 });
    console.log(`  E 창 ${JSON.stringify({ named, asked, busy, seen })} · 받기 ${(await feedLog()).join(" ")}`);
    const done = label ? await playing(page, "1.0.0") : false;
    await feedDelay(0);
    await page.waitForTimeout(500);
    const w = await watched(page);
    const lib = await library(page);
    ok("웹 E 받는 중 취소 → 1.0.0 실행 · 라이브러리 = 1.0.0", named && asked && busy && label.trim() === "취소" && done && onlyLib(lib, fx.sha.v100), `${label.trim()} · ${JSON.stringify(lib)}`);
    ok("웹 E 패치 창이 닫힌 뒤 업데이트 창 · 페이지 오류 없음", w.loader && w.overlap[OPEN_TITLE] === false && errors.length === 0, `${JSON.stringify(w)} ${errors.join(" | ")}`);
    await context.close();
  }
} catch (error) {
  ok("시험 진행", false, String(error?.stack ?? error));
} finally {
  await browser.close();
  feedServer.kill();
  web.server.close();
}
clearTimeout(LIMIT);
const failed = results.filter((r) => !r.pass);
console.log(failed.length ? `실패 ${failed.length}/${results.length}` : `모두 통과 ${results.length}`);
fs.writeFileSync(path.join(path.resolve(opt.work), "web-wgbp-update.json"), JSON.stringify(results, null, 1));
process.exitCode = failed.length ? 1 : 0;
