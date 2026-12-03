// 웹 webGBA 공용 코어 참조(.wmba 규격 1.2, 설계 43절) 시험 — 실제 웹 빌드(web/dist)로 참조 파일 열기.
//   node web/build.mjs && PLAYWRIGHT_DIR=<playwright-core 폴더> node web/test/web-core-ref.mjs --wmba <참조.wmba> --cores <발행 폴더/cores> [--chrome <chrome.exe>]
// 공개 R2 의 cores/<SHA-256>.bin 은 브라우저 안에서 가로채 --cores 폴더 파일로 답한다(바깥으로 요청하지 않음).
// 크롬: 처음 열기 = 코어 1번 받음 → 다시 열기 = 받지 않음(Cache Storage) → 오프라인 새 프로필 = 「공용 엔진 필요」 안내.
// 웹킷은 이 흐름(클릭 · 파일 고르기)으로는 열기가 시작되지 않아(web-wmba-audio.mjs 의 Web Audio 대역 · 탭 흐름이 필요) 같은 fillCore 를 측정 도구 쪽에서 본다.
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { FEED_HOST } from "../../src-bundle/src/js/core/wgba-update.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, "..", "dist");
const args = process.argv.slice(2);
const opt = {};
for (let i = 0; i < args.length; i++) opt[args[i].replace(/^--/, "")] = args[++i];
const CHROME = opt.chrome ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const results = [];
let who = "";
const ok = (name, pass, detail = "") => {
  results.push({ pass: Boolean(pass) });
  console.log(`${pass ? "통과" : "실패"} [${who}] ${name}${detail ? ` — ${detail}` : ""}`);
};
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const rel = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
  const file = path.join(dist, path.normalize(rel).replace(/^([/\\])+/, ""));
  if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream", "Cache-Control": "no-cache" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const BASE = `http://127.0.0.1:${server.address().port}/`;
const pw = createRequire(process.env.PLAYWRIGHT_DIR ? path.join(process.env.PLAYWRIGHT_DIR, "noop.js") : import.meta.url)("playwright-core");

// 설치 안내 화면을 건너뛰는 홈 화면 앱 상태(web-wmba-audio.mjs 와 같음)
const STANDALONE = () => {
  Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
  if (window === window.top) localStorage.setItem("webgba.installHint", "1");
};

async function routeCores(context, { offline = false } = {}) {
  await context.addInitScript(STANDALONE);
  const seen = { count: 0 };
  await context.route(`${FEED_HOST}/cores/**`, async (route) => {
    seen.count++;
    if (offline) return route.abort("internetdisconnected");
    const file = path.join(opt.cores, route.request().url().split("/").pop());
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: "no" });
    return route.fulfill({ status: 200, body: fs.readFileSync(file), headers: { "content-type": "application/octet-stream", "access-control-allow-origin": "*" } });
  });
  return seen;
}

async function openGame(page) {
  await page.goto(BASE);
  await page.waitForFunction(() => document.documentElement.dataset.ready === "1", null, { timeout: 30000 });
  const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 10000 }), page.click("#startOpen")]);
  await chooser.setFiles(opt.wmba);
}

async function chromiumRun() {
  who = "chromium";
  const browser = await pw.chromium.launch({ executablePath: CHROME, headless: true, args: ["--mute-audio"] });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce", locale: "ko-KR" });
    const seen = await routeCores(context);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openGame(page);
    await page.waitForFunction(() => !window.webgba.state.opening && document.body.dataset.view === "game" && window.webgba.player.running, null, { timeout: 90000 });
    const frame = page.frames().find((f) => f !== page.mainFrame());
    const running = await frame.waitForFunction(() => (globalThis.__wmba?.frames ?? 0) > 30, null, { timeout: 60000 }).then(() => true, () => false);
    ok("참조 파일 열기 → 코어 1번 받음 → 게임 프레임 진행", running && seen.count === 1, `받기 ${seen.count}번`);
    await openGame(page);
    await page.waitForFunction(() => !window.webgba.state.opening && document.body.dataset.view === "game" && window.webgba.player.running, null, { timeout: 90000 });
    ok("다시 열기 → 받지 않음(Cache Storage)", seen.count === 1, `받기 ${seen.count}번`);
    const cached = await page.evaluate(async () => (await (await caches.open("wgba-core-cache-1")).keys()).map((r) => r.url.split("/").pop().slice(0, 12)));
    ok("캐시 이름 wgba-core-cache-1(서비스 워커가 지우지 않는 이름) · 항목 1개", cached.length === 1, cached.join(","));
    ok("페이지 오류 없음", errors.length === 0, errors.slice(0, 2).join(" | "));
    await context.close();
    const offline = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce", locale: "ko-KR" });
    await routeCores(offline, { offline: true });
    const page2 = await offline.newPage();
    await openGame(page2);
    const shown = await page2.waitForFunction(() => document.body.innerText.includes("공용 엔진"), null, { timeout: 30000 }).then(() => true, () => false);
    ok("오프라인 새 프로필 → 「공용 엔진이 필요」 안내", shown);
  } catch (error) {
    ok("시험 도중 오류", false, String(error?.message ?? error).split("\n")[0]);
  } finally {
    await browser.close();
  }
}

try {
  await chromiumRun();
} finally {
  server.close();
}
const failed = results.filter((r) => !r.pass).length;
console.log(failed ? `\n실패 ${failed} / ${results.length}` : `\n모두 통과 ${results.length}`);
process.exit(failed ? 1 : 0);
