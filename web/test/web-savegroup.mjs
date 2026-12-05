// 웹 묶음 세이브(설명서 save.group) 시험 — 래피드(게임 id = 묶음 id)와 함께 쓰는 게임(save.group)이 브라우저 안 세이브 칸 하나를 함께 읽고 씀.
// 롬 없는 자체 JS 예제(docs/wgba/examples/hello-script, Z = 점프 수 + 1 을 바로 세이브)를 게임 id 만 바꿔 둘로 묶는다. 시나리오마다 새 브라우저 프로필.
//   PLAYWRIGHT_DIR=<playwright-core 폴더> node web/test/web-savegroup.mjs [<캡처 폴더>] [--chrome <chrome.exe>]
// ① 래피드 세이브가 있을 때 함께 쓰는 게임을 처음 열면 같은 진행(바이트 같음) ② 함께 쓰는 게임에서 저장 → 래피드가 그 진행
// ③ 세이브 없이 함께 쓰는 게임 먼저 → 묶음 칸에 새 세이브 → 래피드도 그것 ④ 묶음 칸이 없을 때 자기 칸을 복사(원본 그대로)
// ⑤ 세이브 시트(한 줄 · 래피드 이름 · 함께 씀 · 옛 칸 표시) · 모두 zip(묶음 = <묶음 id>.sav) · .sav 불러오기(묶음 칸으로)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { packWgba } from "../../src-bundle/src/js/core/wgba-format.js";
import { zipEntries, zipRead } from "../../src-bundle/src/js/core/zip.js";

const require = createRequire(process.env.PLAYWRIGHT_DIR ? path.join(process.env.PLAYWRIGHT_DIR, "noop.js") : import.meta.url);
const { chromium } = require("playwright-core");

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, "..", "dist");
const args = process.argv.slice(2);
const SHOTS = args[0] && !args[0].startsWith("--") ? args[0] : "";
const CHROME = args.includes("--chrome") ? args[args.indexOf("--chrome") + 1] : "C:/Program Files/Google/Chrome/Application/chrome.exe";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
const ok = (name, pass, detail = "") => {
  results.push({ name, pass: Boolean(pass), detail });
  console.log(`${pass ? "통과" : "실패"} ${name}${detail ? ` — ${detail}` : ""}`);
};

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8" };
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

const GROUP = "com.flightrabbit.rapid";
const ARCADE = "com.flightrabbit.rapid-arcade";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "webgba-savegroup-"));
const mod = path.join(here, "..", "..", "docs", "wgba", "examples", "hello-script");
const base = JSON.parse(fs.readFileSync(path.join(mod, "manifest.json"), "utf8"));
async function pack(name, extra) {
  const file = path.join(tmp, name);
  const manifest = { ...base, ...extra, save: { ...base.save, ...(extra.save ?? {}) } };
  fs.writeFileSync(file, (await packWgba({ wasm: fs.readFileSync(path.join(mod, "game.wasm")), js: fs.readFileSync(path.join(mod, "game.js")), manifest })).bytes);
  return file;
}
// 래피드 = 옛 설명서처럼 save.group 없음(게임 id 표로 묶음), 함께 쓰는 게임 = save.group
const RAPID = await pack("rapid-test.wgba", { id: GROUP, name: { ko: "래피드 시험", en: "Rapid test" } });
const ARC = await pack("arcade-test.wgba", { id: ARCADE, name: { ko: "아케이드 시험", en: "Arcade test" }, save: { group: GROUP } });
const u32 = (n) => {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n, true);
  return out;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--autoplay-policy=no-user-gesture-required"] });

async function session(label, work) {
  const context = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  await context.route("https://*.r2.dev/**", (route) => route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: "{}" }));
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
    if (window === window.top) localStorage.setItem("webgba.installHint", "1");
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(BASE);
  await page.waitForFunction(() => document.documentElement.dataset.ready === "1", null, { timeout: 30000 });
  const host = (fn, arg) => page.evaluate(fn, arg);
  const logs = () => host(() => (window.webgba.player.host?.logs ?? []).map((l) => `${l.level} ${l.text}`));
  const waitLog = async (re, ms = 8000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const found = (await logs()).find((line) => re.test(line));
      if (found) return found;
      await sleep(60);
    }
    return null;
  };
  const t = {
    page,
    host,
    async open(file) {
      for (let i = 0; i < 5 && (await host(() => Boolean(window.webgba.state.sheet))); i++) {
        await page.keyboard.press("Escape");
        await sleep(300);
      }
      const started = await host(() => document.body.dataset.view === "game");
      if (started && (await page.isVisible("#btnMenu"))) {
        await page.click("#btnMenu");
        await page.waitForSelector(".bar__group--files #btnOpen", { state: "visible" });
      }
      const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 10000 }), page.click(started ? "#btnOpen" : "#startOpen")]);
      await chooser.setFiles(file);
      await page.waitForFunction(() => !window.webgba.state.opening && document.body.dataset.view === "game" && window.webgba.player.running, null, { timeout: 30000 });
      const line = await waitLog(/^start jumps \d+/);
      return line ? Number(/jumps (\d+)/.exec(line)[1]) : -1;
    },
    async jump(times = 1) {
      await host(() => {
        document.activeElement?.blur?.();
        document.getElementById("canvas").focus();
      });
      for (let i = 0; i < times; i++) {
        await page.keyboard.press("KeyZ");
        await sleep(150);
      }
      await sleep(1800);
    },
    save: (id) => host(async (key) => {
      const bytes = await window.webgba.store.saveBytes(key);
      return bytes ? Array.from(bytes) : null;
    }, id),
    put: (id, bytes, game) => host(([key, data, name]) => window.webgba.store.putSave(key, new Uint8Array(data), name), [id, Array.from(bytes), game]),
    game: () => host(() => ({ saveId: window.webgba.state.game.saveId, batteryId: window.webgba.state.game.batteryId })),
    keys: () => host(async () => (await window.webgba.store.list("save")).map((s) => s.id).sort()),
  };
  try {
    await work(t);
  } catch (error) {
    ok(`${label}: 진행`, false, String(error?.message ?? error).split("\n")[0]);
  }
  ok(`${label}: 페이지 오류 없음`, errors.length === 0, errors.slice(0, 3).join(" | "));
  await context.close();
}
const n32 = (arr) => (arr && arr.length === 4 ? new DataView(Uint8Array.from(arr).buffer).getUint32(0, true) : -1);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// 시나리오 A: 래피드 세이브가 있는 브라우저(+ 0.14.0 웹에서 따로 쓴 아케이드 칸)
await session("A", async (t) => {
  const first = await t.open(RAPID);
  await t.jump(2);
  const rapidSave = await t.save(GROUP);
  ok("A 준비: 래피드 세이브 = save:<묶음 id>(지금 칸 그대로)", first === 0 && n32(rapidSave) === 2, `start ${first} · 칸 ${n32(rapidSave)}`);
  await t.put(ARCADE, u32(7), "arcade-test.wgba");
  const arcStart = await t.open(ARC);
  const g = await t.game();
  ok("① 래피드 세이브가 있을 때 아케이드를 처음 열면 같은 진행", arcStart === 2 && g.batteryId === GROUP && g.saveId === ARCADE, `start ${arcStart} · ${JSON.stringify(g)}`);
  ok("① 세이브 바이트 같음(묶음 칸을 그대로 읽음)", same(await t.save(GROUP), rapidSave));
  await t.jump(1);
  const afterArc = await t.save(GROUP);
  const rapidAgain = await t.open(RAPID);
  ok("② 아케이드에서 저장 → 래피드가 그 진행", n32(afterArc) === 3 && rapidAgain === 3, `칸 ${n32(afterArc)} · 래피드 start ${rapidAgain}`);
  ok("④ 0.14.0 때 따로 쓴 아케이드 칸은 그대로(덮지 않음)", n32(await t.save(ARCADE)) === 7);
  ok("A 세이브 칸 = 묶음 1 + 옛 아케이드 1(새 칸 없음)", same(await t.keys(), [GROUP, ARCADE].sort()), JSON.stringify(await t.keys()));

  // ⑤ 세이브 시트
  await t.host(() => window.webgba.openSheet("saves"));
  await t.page.waitForSelector('#sheetBody ul.list[data-kind="save"] li', { timeout: 5000 });
  await sleep(300);
  const rows = await t.host(() => [...document.querySelectorAll('#sheetBody ul.list[data-kind="save"] > li')].map((li) => li.innerText.replace(/\s+/g, " ").trim()));
  const groupRow = rows.find((r) => r.includes("래피드 시험") && r.includes("함께 씀")) ?? "";
  const oldRow = rows.find((r) => r.includes("쓰지 않는 옛 세이브")) ?? "";
  ok("⑤ 세이브 시트: 묶음 세이브 한 줄 · 이름 = 래피드 · 「래피드 · 아케이드 함께 씀」", rows.length === 2 && groupRow.includes("래피드 시험 · 아케이드 시험 함께 씀"), rows.join(" / "));
  ok("⑤ 세이브 시트: 0.14.0 때 아케이드 칸 = 「쓰지 않는 옛 세이브」", Boolean(oldRow) && oldRow.includes("아케이드 시험"), oldRow);
  if (SHOTS) await t.page.screenshot({ path: path.join(SHOTS, "savegroup_sheet_ko.png") });
  const [download] = await Promise.all([t.page.waitForEvent("download", { timeout: 10000 }), t.page.click('#sheetBody [data-action="export-all"]')]);
  const zipPath = path.join(tmp, "all.zip");
  await download.saveAs(zipPath);
  const zipBytes = new Uint8Array(fs.readFileSync(zipPath));
  const files = Object.fromEntries(zipEntries(zipBytes).map((entry) => [entry.name, Array.from(zipRead(zipBytes, entry))]));
  ok("⑤ 모두 zip: 묶음 = com.flightrabbit.rapid.sav(exe 표준 이름과 같음) · 바이트 같음 · 목차 webgba-saves.json", n32(files[`${GROUP}.sav`]) === 3 && Object.keys(files).filter((name) => name.endsWith(".sav")).length === 2 && Boolean(files["webgba-saves.json"]), Object.keys(files).join(", "));

  // ⑤ .sav 불러오기(아케이드 실행 중 → 묶음 칸으로)
  await t.open(ARC);
  await t.host(() => window.webgba.openSheet("saves"));
  await t.page.waitForSelector('#sheetBody [data-action="import-current"]', { timeout: 5000 });
  const savFile = path.join(tmp, "import.sav");
  fs.writeFileSync(savFile, u32(11));
  const [chooser] = await Promise.all([t.page.waitForEvent("filechooser", { timeout: 10000 }), t.page.click('#sheetBody [data-action="import-current"]')]);
  await chooser.setFiles(savFile);
  await t.page.waitForSelector("#dialog .btn--primary, #dialog .btn--danger", { state: "visible", timeout: 5000 });
  const confirmText = await t.host(() => document.getElementById("dialog").innerText.replace(/\s+/g, " "));
  await t.page.click("#dialogActions button:last-child");
  await t.page.waitForFunction(() => !window.webgba.state.opening && window.webgba.player.running, null, { timeout: 30000 });
  await sleep(800);
  const imported = await t.save(GROUP);
  const rapidImported = await t.open(RAPID);
  ok("⑤ .sav 불러오기(아케이드에서) → 묶음 칸 → 래피드도 그 진행", n32(imported) === 11 && rapidImported === 11 && n32(await t.save(ARCADE)) === 7, `칸 ${n32(imported)} · 래피드 ${rapidImported} · 안내 「${confirmText.slice(0, 80)}」`);
});

// 시나리오 B: 세이브 없이 아케이드 먼저
await session("B", async (t) => {
  const start = await t.open(ARC);
  await t.jump(1);
  ok("③ 세이브 없이 아케이드 먼저 → 묶음 칸에 새 세이브(아케이드 자기 칸은 안 생김)", start === 0 && n32(await t.save(GROUP)) === 1 && (await t.save(ARCADE)) === null, JSON.stringify(await t.keys()));
  const rapid = await t.open(RAPID);
  ok("③ 래피드도 그 세이브로", rapid === 1);
});

// 시나리오 C: 묶음 칸 없이 0.14.0 때 아케이드 칸만 있음 → 아케이드를 열면 그 칸을 복사(원본 그대로)
await session("C", async (t) => {
  await t.put(ARCADE, u32(5), "arcade-test.wgba");
  const start = await t.open(ARC);
  ok("④ 묶음 칸이 없으면 자기 칸을 묶음 칸으로 복사 · 원본 그대로", start === 5 && n32(await t.save(GROUP)) === 5 && n32(await t.save(ARCADE)) === 5, JSON.stringify(await t.keys()));
  await t.jump(1);
  const rapid = await t.open(RAPID);
  ok("④ 복사 뒤에는 묶음 칸만(래피드 6 · 옛 칸 5 그대로)", rapid === 6 && n32(await t.save(ARCADE)) === 5);
});

await browser.close();
server.close();
fs.rmSync(tmp, { recursive: true, force: true });
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} 통과`);
process.exit(failed.length ? 1 : 0);
