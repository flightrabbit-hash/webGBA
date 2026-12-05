// 웹 세이브 전체 불러오기 시험 — 「모두 다운로드(.zip)」로 받은 파일을 새 브라우저 프로필(홈 화면 앱을 지우고 다시 설치한 것과 같음)에서
// 「모두 불러오기(.zip)」로 되살린다. 게임은 롬 없는 자체 JS 예제(docs/wgba/examples/hello-script, 세이브 = 점프 수 u32)를 게임 id 만 바꿔 쓰고,
// .gba 는 가짜 바이트(롬 아님)로 라이브러리 기록만 만든다. 화면은 아이폰 크기(390×844).
//   PLAYWRIGHT_DIR=<playwright-core 폴더> node web/test/web-save-import.mjs [<캡처 폴더>] [--only chromium|webkit] [--chrome <chrome.exe>]
// ① 내보내기 zip = .sav + webgba-saves.json ② 새 프로필에서 불러오기(롬 없이): 게임 id · 묶음 세이브는 제자리, .gba(보관 id) 세이브는 기다림
// ③ 게임을 넣으면 이어짐(바이트 같음 · 게임이 그 진행으로 시작) ④ 같은 게임 세이브가 있을 때 확인 창(있는 것은 두기 · 덮어쓰기 · 더 최근 표시 · 실행 중 다시 시작)
// ⑤ 옛 zip(0.14.0 · 0.14.1, 목차 없음)은 파일 이름으로 이음 ⑥ 잘못된 파일 · 세이브 없는 zip · 깨진 zip · 일부 깨진 항목 · 저장 공간 부족 ⑦ 영어 · 일본어 글
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { packWgba } from "../../src-bundle/src/js/core/wgba-format.js";
import { zipEntries, zipRead } from "../../src-bundle/src/js/core/zip.js";

const require = createRequire(process.env.PLAYWRIGHT_DIR ? path.join(process.env.PLAYWRIGHT_DIR, "noop.js") : import.meta.url);
const { chromium, webkit } = require("playwright-core");

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, "..", "dist");
const { zipMake } = await import(new URL("../dist/js/zip-make.js", import.meta.url));
const args = process.argv.slice(2);
const SHOTS = args[0] && !args[0].startsWith("--") ? args[0] : "";
const CHROME = args.includes("--chrome") ? args[args.indexOf("--chrome") + 1] : "C:/Program Files/Google/Chrome/Application/chrome.exe";
const ONLY = args.includes("--only") ? args[args.indexOf("--only") + 1] : "";
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
let engine = "";
const ok = (name, pass, detail = "") => {
  results.push({ name: `[${engine}] ${name}`, pass: Boolean(pass), detail });
  console.log(`${pass ? "통과" : "실패"} [${engine}] ${name}${detail ? ` — ${detail}` : ""}`);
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "webgba-saveimport-"));
const mod = path.join(here, "..", "..", "docs", "wgba", "examples", "hello-script");
const base = JSON.parse(fs.readFileSync(path.join(mod, "manifest.json"), "utf8"));
const FILES = {};
async function pack(file, extra) {
  const manifest = { ...base, ...extra, save: { ...base.save, ...(extra.save ?? {}) } };
  FILES[file] = Buffer.from((await packWgba({ wasm: fs.readFileSync(path.join(mod, "game.wasm")), js: fs.readFileSync(path.join(mod, "game.js")), manifest })).bytes);
}
const A_ID = "com.test.savea";
const GROUP = "com.flightrabbit.rapid";
const LEG_ID = "com.test.legacy";
await pack("save-a.wgba", { id: A_ID, name: { ko: "세이브 시험 A", en: "Save test A", ja: "セーブ試験 A" } });
await pack("rapid-test.wgba", { id: GROUP, name: { ko: "래피드 시험", en: "Rapid test", ja: "ラピッド試験" } });
await pack("legacy-test.wgba", { id: LEG_ID, name: { ko: "옛 시험", en: "Legacy test", ja: "旧試験" } });
const FAKE_GBA = Uint8Array.from({ length: 0x40000 }, (_, i) => (i * 13 + 5) & 255);
const FAKE_SAV = Uint8Array.from({ length: 0x2000 }, (_, i) => (i * 7 + 1) & 255);
const u32 = (n) => {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n, true);
  return out;
};
const n32 = (arr) => (arr && arr.length === 4 ? new DataView(Uint8Array.from(arr).buffer).getUint32(0, true) : -1);
const same = (a, b) => Boolean(a && b) && a.length === b.length && Array.from(a).every((v, i) => v === b[i]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const write = (name, bytes) => {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, bytes);
  return file;
};

const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1";

async function session(browser, label, work, { lang = "ko" } = {}) {
  const context = await browser.newContext({ reducedMotion: "reduce", viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, userAgent: IPHONE_UA, acceptDownloads: true, serviceWorkers: "block", ...(engine === "chromium" ? { isMobile: true } : {}) });
  await context.route("https://*.r2.dev/**", (route) => route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: "{}" }));
  await context.route("**/__t/*", (route) => {
    const name = decodeURIComponent(new URL(route.request().url()).pathname.split("/").pop());
    return FILES[name] ? route.fulfill({ status: 200, body: FILES[name], contentType: "application/octet-stream" }) : route.fulfill({ status: 404 });
  });
  await context.addInitScript((lang) => {
    Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
    if (window !== window.top) return;
    localStorage.setItem("webgba.installHint", "1");
    if (!localStorage.getItem("webgba.prefs")) localStorage.setItem("webgba.prefs", JSON.stringify({ lang }));
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (window.__quota && this.name === "meta" && String(value?.key).startsWith("save:")) throw new DOMException("quota", "QuotaExceededError");
      return put.call(this, value, key);
    };
  }, lang);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => {
    if (!/service worker is disabled because the context is sandboxed/i.test(error.message)) errors.push(error.message);
  });
  await page.goto(BASE);
  await page.waitForFunction(() => document.documentElement.dataset.ready === "1", null, { timeout: 30000 });
  const host = (fn, arg) => page.evaluate(fn, arg);
  const logs = () => host(() => (window.webgba.player.host?.logs ?? []).map((l) => `${l.level} ${l.text}`));
  const t = {
    page,
    host,
    async closeSheets() {
      for (let i = 0; i < 5 && (await host(() => Boolean(window.webgba.state.sheet))); i++) {
        await page.keyboard.press("Escape");
        await sleep(300);
      }
    },
    async open(name) {
      await t.closeSheets();
      await host(async (name) => {
        const data = new Uint8Array(await (await fetch(`/__t/${encodeURIComponent(name)}`)).arrayBuffer());
        await window.webgba.openFiles([new File([data], name)]);
      }, name);
      await page.waitForFunction(() => !window.webgba.state.opening && document.body.dataset.view === "game" && window.webgba.player.running, null, { timeout: 30000 });
      return t.started();
    },
    async started(ms = 8000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const line = (await logs()).find((text) => /start jumps \d+/.test(text));
        if (line) return Number(/jumps (\d+)/.exec(line)[1]);
        await sleep(60);
      }
      return -1;
    },
    save: (id) => host(async (key) => {
      const bytes = await window.webgba.store.saveBytes(key);
      return bytes ? Array.from(bytes) : null;
    }, id),
    put: (id, bytes, game) => host(([key, data, name]) => window.webgba.store.putSave(key, new Uint8Array(data), name), [id, Array.from(bytes), game]),
    held: () => host(async () => {
      const list = await window.webgba.store.list("held");
      const out = [];
      for (const item of list) out.push({ key: item.key, name: item.name, bytes: Array.from((await window.webgba.store.bytes(item.key)) ?? []) });
      return out;
    }),
    addGba: () => host(async (data) => {
      const kept = await window.webgba.importGame("Fake Game.gba", new Uint8Array(data));
      return { id: kept.meta.id, note: kept.note };
    }, Array.from(FAKE_GBA)),
    async sheet() {
      await host(() => window.webgba.openSheet("saves"));
      await page.waitForSelector('#sheetBody [data-action="import-all"]', { timeout: 5000 });
      await sleep(250);
    },
    async pick(files) {
      await t.sheet();
      const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 10000 }), page.click('#sheetBody [data-action="import-all"]')]);
      const input = await chooser.element().evaluate((node) => ({ accept: node.accept, multiple: node.multiple }));
      await chooser.setFiles(files);
      return input;
    },
    async dialog() {
      await page.waitForSelector("#dialog:not([hidden]) #dialogActions button", { state: "visible", timeout: 8000 });
      await sleep(200);
      return host(() => ({ text: document.getElementById("dialogBody").innerText.replace(/\s+/g, " ").trim(), title: document.getElementById("dialogTitle")?.innerText ?? "", buttons: [...document.querySelectorAll("#dialogActions button")].map((b) => b.dataset.action || b.innerText.trim()) }));
    },
    async toast(re, ms = 8000) {
      const end = Date.now() + ms;
      let text = "";
      while (Date.now() < end) {
        text = await host(() => {
          const node = document.getElementById("toast");
          return node && !node.hidden ? node.innerText.replace(/\s+/g, " ").trim() : "";
        });
        if (re.test(text)) return text;
        await sleep(50);
      }
      return text;
    },
    async shot(name) {
      if (SHOTS && engine === "webkit") await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
    },
  };
  try {
    await work(t);
  } catch (error) {
    const where = await host(() => ({ view: document.body.dataset.view, opening: Boolean(window.webgba.state.opening), running: Boolean(window.webgba.player.running), sheet: window.webgba.state.sheet ?? "", dialog: !document.getElementById("dialog").hidden, toast: document.getElementById("toast").innerText })).catch(() => ({}));
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `fail_${engine}_${label}.png`) }).catch(() => {});
    ok(`${label}: 진행`, false, `${String(error?.message ?? error).split("\n")[0]} · ${JSON.stringify(where)}`);
  }
  ok(`${label}: 페이지 오류 없음`, errors.length === 0, errors.slice(0, 3).join(" | "));
  await context.close();
}

async function run(browser) {
  // ① 내보내기(첫 프로필)
  let zipFile = "";
  await session(browser, "내보내기", async (t) => {
    await t.put(A_ID, u32(5), "save-a.wgba");
    await t.put(GROUP, u32(7), "rapid-test.wgba");
    await t.host(async ([gba, sav]) => {
      const s = window.webgba.store;
      await s.putRom({ id: "gfake1", name: "Fake Game.gba", file: "Fake Game.gba", type: "gba" }, new Uint8Array(gba));
      await s.putSave("gfake1", new Uint8Array(sav), "Fake Game.gba");
    }, [Array.from(FAKE_GBA.subarray(0, 1024)), Array.from(FAKE_SAV)]);
    const a = await t.open("save-a.wgba");
    const r = await t.open("rapid-test.wgba");
    ok("준비: 세이브 A 5 · 래피드 묶음 7 로 시작", a === 5 && r === 7, `A ${a} · 래피드 ${r}`);
    await t.sheet();
    await t.shot("1_sheet_before_export");
    const [download] = await Promise.all([t.page.waitForEvent("download", { timeout: 10000 }), t.page.click('#sheetBody [data-action="export-all"]')]);
    zipFile = path.join(tmp, `export-${engine}.zip`);
    await download.saveAs(zipFile);
    const bytes = new Uint8Array(fs.readFileSync(zipFile));
    const files = Object.fromEntries(zipEntries(bytes).map((entry) => [entry.name, zipRead(bytes, entry)]));
    const index = JSON.parse(new TextDecoder().decode(files["webgba-saves.json"] ?? new Uint8Array()) || "{}");
    const byId = Object.fromEntries((index.saves ?? []).map((entry) => [entry.id, entry]));
    const names = Object.keys(files).sort();
    ok("① zip = .sav 3 + webgba-saves.json", names.filter((n) => n.endsWith(".sav")).length === 3 && names.includes("webgba-saves.json") && names.length === 4, names.join(", "));
    ok("① .sav 바이트 = 브라우저 세이브(A · 묶음 · .gba)", same(files["save-a.sav"], u32(5)) && same(files[`${GROUP}.sav`], u32(7)) && same(files["Fake Game.sav"], FAKE_SAV), names.join(", "));
    ok("① 목차: 게임 id · 묶음 id = 바뀌지 않는 id, .gba 보관 id = 아님 + 이을 이름", index.format === "webgba-saves" && index.version === 1 && byId[A_ID]?.fixed === true && byId[GROUP]?.fixed === true && byId.gfake1?.fixed === false && (byId.gfake1?.names ?? []).includes("Fake Game.gba"), JSON.stringify(index.saves?.map((e) => [e.file, e.id, e.fixed])));
  });
  if (!zipFile) return;

  // ②③④ 새 프로필(앱을 지우고 다시 설치) → 불러오기 → 게임을 넣으면 이어짐 → 덮어쓰기 확인
  await session(browser, "되살리기", async (t) => {
    await t.sheet();
    await t.shot("2_sheet_empty");
    const input = await t.pick(zipFile);
    ok("② 파일 고르기: 여러 개 · 아이폰은 accept application/octet-stream(파일 앱의 zip · sav · json 고를 수 있음)", input.multiple === true && input.accept === "application/octet-stream", JSON.stringify(input));
    const d = await t.dialog();
    await t.shot("3_dialog_new");
    ok("② 확인 창: 3개 · 라이브러리에 없는 게임 1개 기다림 · 덮어쓰기 없음 → [취소][불러오기]", /세이브 3개/.test(d.text) && /1개는 보관/.test(d.text) && !/이미 세이브가 있는/.test(d.text) && d.buttons.includes("import-ok") && !d.buttons.includes("import-over"), `${d.text} | ${d.buttons.join(",")}`);
    await t.page.click('#dialogActions [data-action="import-ok"]');
    const note = await t.toast(/불러왔습니다/);
    await sleep(400);
    await t.shot("4_after_import");
    ok("② 결과 알림: 2개 불러옴 · 1개는 게임을 넣으면 이어짐", /세이브 2개를 불러왔습니다/.test(note) && /1개는 게임을 넣으면 이어집니다/.test(note), note);
    ok("② 롬 없이 제자리: A · 묶음 세이브 바이트 같음", same(await t.save(A_ID), u32(5)) && same(await t.save(GROUP), u32(7)));
    const held = await t.held();
    ok("② .gba 세이브는 기다리는 세이브(바이트 같음) · 시트에 「게임을 기다리는 세이브」", held.length === 1 && same(held[0].bytes, FAKE_SAV) && (await t.host(() => document.querySelector('#sheetBody ul[data-kind="held"]')?.innerText ?? "")).includes("Fake Game.sav"), JSON.stringify(held.map((h) => h.key)));
    const a = await t.open("save-a.wgba");
    const r = await t.open("rapid-test.wgba");
    ok("③ 불러온 뒤 게임을 넣으면 그 진행으로 시작(A 5 · 래피드 7)", a === 5 && r === 7, `A ${a} · 래피드 ${r}`);
    const gba = await t.addGba();
    ok("③ .gba 를 넣으면 기다리던 세이브를 이음(새 보관 id 에 바이트 같음) · 알림", same(await t.save(gba.id), FAKE_SAV) && (await t.held()).length === 0 && /기다리던 세이브를 이었습니다/.test(gba.note), `${gba.id} · ${gba.note}`);

    await t.put(A_ID, u32(9), "save-a.wgba");
    await t.pick(zipFile);
    const over = await t.dialog();
    await t.shot("5_dialog_overwrite");
    ok("④ 같은 게임 세이브가 있으면: 3개 이름 · 더 최근(A) · 실행 중 다시 시작 · [취소][있는 것은 두기][덮어쓰기]", /이미 세이브가 있는 게임 3개/.test(over.text) && /지금 세이브가 파일보다 최근: 세이브 시험 A/.test(over.text) && /다시 시작/.test(over.text) && over.buttons.length === 3 && over.buttons[1] === "import-keep" && over.buttons[2] === "import-over", `${over.text} | ${over.buttons.join(",")}`);
    await t.page.click('#dialogActions [data-action="import-keep"]');
    const keptNote = await t.toast(/두었습니다/);
    ok("④ 있는 것은 두기: A 9 그대로 · 3개 둠", same(await t.save(A_ID), u32(9)) && /3개는 지금 세이브를 두었습니다/.test(keptNote), keptNote);
    await t.pick(zipFile);
    await t.dialog();
    await t.page.click('#dialogActions [data-action="import-over"]');
    const overNote = await t.toast(/불러왔습니다/);
    await t.page.waitForFunction(() => !window.webgba.state.opening && window.webgba.player.running, null, { timeout: 30000 });
    const restarted = await t.started();
    ok("④ 덮어쓰기: A 5 · .gba 바이트 같음 · 실행 중이던 래피드는 다시 시작(7)", same(await t.save(A_ID), u32(5)) && same(await t.save(gba.id), FAKE_SAV) && restarted === 7 && /세이브 3개를 불러왔습니다/.test(overNote), `${overNote} · 다시 시작 ${restarted}`);
  });

  // ⑤ 옛 zip(목차 없음)
  const old0 = write(`webGBA-saves-0140-${engine}.zip`, zipMake([{ name: "rapid-test.sav", data: u32(4) }, { name: "legacy-test.sav", data: u32(6) }, { name: "Fake Game.sav", data: FAKE_SAV }]));
  const old1 = write(`webGBA-saves-0141-${engine}.zip`, zipMake([{ name: `${GROUP}.sav`, data: u32(12) }]));
  await session(browser, "옛 zip", async (t) => {
    await t.pick(old0);
    const d = await t.dialog();
    ok("⑤ 0.14.0 zip(이름 = 롬 이름): 3개 모두 기다림", /세이브 3개/.test(d.text) && /3개는 보관/.test(d.text), d.text);
    await t.page.click('#dialogActions [data-action="import-ok"]');
    const note = await t.toast(/이어집니다/);
    ok("⑤ 결과 알림: 3개는 게임을 넣으면 이어짐", /3개는 게임을 넣으면 이어집니다/.test(note), note);
    const r = await t.open("rapid-test.wgba");
    const l = await t.open("legacy-test.wgba");
    const gba = await t.addGba();
    ok("⑤ 게임을 넣으면 이름으로 이음: 래피드(묶음 칸) 4 · 옛 시험 6 · .gba 바이트 같음 · 기다림 0", r === 4 && l === 6 && same(await t.save(GROUP), u32(4)) && same(await t.save(LEG_ID), u32(6)) && same(await t.save(gba.id), FAKE_SAV) && (await t.held()).length === 0, `래피드 ${r} · 옛 ${l}`);
    await t.pick(old1);
    const d1 = await t.dialog();
    ok("⑤ 0.14.1 zip(묶음 = com.flightrabbit.rapid.sav): 래피드 세이브 있음 → 덮어쓰기 확인", /이미 세이브가 있는 게임 1개: 래피드 시험/.test(d1.text) && d1.buttons.includes("import-over"), d1.text);
    await t.page.click('#dialogActions [data-action="import-over"]');
    await t.toast(/불러왔습니다/);
    await t.page.waitForFunction(() => !window.webgba.state.opening && window.webgba.player.running, null, { timeout: 30000 });
    const after = await t.started();
    ok("⑤ 0.14.1 zip 덮어쓰기 → 묶음 칸 12 · 실행 중 옛 시험 게임은 그대로(묶음 아님)", same(await t.save(GROUP), u32(12)) && after === 6, `다시 시작 로그 ${after}`);
  });

  // ⑥ 잘못된 파일
  const txt = write("notes.txt", new TextEncoder().encode("hello"));
  const noSave = write("roms.zip", zipMake([{ name: "readme.txt", data: new TextEncoder().encode("x") }]));
  const broken = write("broken.zip", Uint8Array.from({ length: 300 }, (_, i) => (i * 31) & 255));
  const partBytes = zipMake([{ name: `${GROUP}.sav`, data: u32(3) }, { name: "bad.sav", data: u32(99) }]);
  const badEntry = zipEntries(partBytes).find((entry) => entry.name === "bad.sav");
  partBytes[badEntry.local + 30 + 7] ^= 0xff;
  const part = write("part.zip", partBytes);
  const one = write("one.zip", zipMake([{ name: `${GROUP}.sav`, data: u32(2) }]));
  await session(browser, "잘못된 파일", async (t) => {
    await t.pick(txt);
    const a = await t.toast(/세이브 파일이 아닙니다/);
    ok("⑥ .txt → 「세이브 파일이 아닙니다」", /notes\.txt은\(는\) 세이브 파일이 아닙니다/.test(a), a);
    await t.pick(noSave);
    const b = await t.toast(/세이브\(\.sav\)가 없습니다/);
    ok("⑥ 세이브 없는 zip → 「세이브(.sav)가 없습니다」", /roms\.zip에 세이브\(\.sav\)가 없습니다/.test(b), b);
    await t.pick(broken);
    const c = await t.toast(/세이브 파일이 아닙니다/);
    ok("⑥ 깨진 zip → 「세이브 파일이 아닙니다」", /broken\.zip/.test(c), c);
    await t.pick(part);
    const d = await t.dialog();
    ok("⑥ 일부 깨진 zip: 확인 창에 「읽지 못한 1개는 빼고」", /세이브 1개/.test(d.text) && /읽지 못한 1개는 빼고/.test(d.text), d.text);
    await t.shot("6_dialog_partial");
    await t.page.click('#dialogActions [data-action="import-ok"]');
    const e = await t.toast(/불러오지 못했습니다/);
    ok("⑥ 일부 실패: 나머지는 넣고 「1개 불러옴 · 1개 불러오지 못함(내용이 손상되었습니다)」", /세이브 1개를 불러왔습니다/.test(e) && /1개는 불러오지 못했습니다\(내용이 손상되었습니다\)/.test(e) && same(await t.save(GROUP), u32(3)), e);
    await t.host(() => (window.__quota = true));
    await t.pick(one);
    const q = await t.dialog();
    await t.page.click(`#dialogActions [data-action="${q.buttons.includes("import-over") ? "import-over" : "import-ok"}"]`);
    const f = await t.toast(/저장 공간/);
    await t.shot("7_quota");
    await t.host(() => (window.__quota = false));
    ok("⑥ 저장 공간 부족: 「1개는 불러오지 못했습니다(브라우저 저장 공간이 모자랍니다)」 · 지금 세이브 그대로", /1개는 불러오지 못했습니다\(브라우저 저장 공간이 모자랍니다\)/.test(f) && same(await t.save(GROUP), u32(3)), f);
  });

  // ⑦ 영어 · 일본어
  for (const [lang, label, title, re] of [["en", "Import all (.zip)", "Import saves?", /1 saves will be imported from one\.zip/], ["ja", "すべてインポート(.zip)", "セーブをインポートしますか?", /one\.zip からセーブを 1 個インポートします/]]) {
    await session(browser, `글 ${lang}`, async (t) => {
      await t.sheet();
      const button = await t.host(() => document.querySelector('#sheetBody [data-action="import-all"]')?.innerText.trim() ?? "");
      await t.pick(one);
      const d = await t.dialog();
      ok(`⑦ ${lang}: 버튼 「${label}」 · 확인 창`, button === label && re.test(d.text) && d.title.includes(title), `${button} | ${d.title} | ${d.text}`);
      await t.page.click('#dialogActions [data-action="import-ok"]');
      const note = await t.toast(lang === "en" ? /Imported 1 saves/ : /セーブを 1 個インポートしました/);
      ok(`⑦ ${lang}: 결과 알림`, note.length > 0, note);
    }, { lang });
  }
}

for (const [name, type, options] of [["chromium", chromium, { executablePath: CHROME, headless: true }], ["webkit", webkit, { headless: true }]]) {
  if (ONLY && ONLY !== name) continue;
  engine = name;
  const browser = await type.launch(options);
  try {
    await run(browser);
  } finally {
    await browser.close();
  }
}

server.close();
fs.rmSync(tmp, { recursive: true, force: true });
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} 통과`);
process.exit(failed.length ? 1 : 0);
