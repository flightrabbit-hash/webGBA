// 웹 화면 캡처 · 앱 단축키 · 녹화(exe 길 흉내) 시험 — 헤드리스 chromium · webkit, 새 시험 프로필만.
//   node web/build.mjs && PLAYWRIGHT_DIR=<playwright-core 폴더> node web/test/web-capture.mjs --work <작업 폴더> \
//     [--rapid <래피드 .wgba>] [--sav <래피드 .sav>] [--gba <롬.gba>] [--wmba <게임.wmba>] [--shots <캡처 폴더>] [--only chromium|webkit] [--chrome <chrome.exe>] [--norec]
// 게임 파일은 브라우저에서 고르기만 한다(서버로 보내지 않음). 받은 PNG · 녹화 파일은 --work 에 둔다.
// ① 캡처 PNG = 그 순간 게임 화면 화소(멈춤: 앞뒤 읽기와 바이트 대조 · 실행 중: 같은 작업 안 읽기와 대조 · ② 틀 게임은 틀 안 그림판과 대조)
// ② 정수 배 · 원본 1배 · 화면 필터 ③ 파일 이름 ④ 메뉴 단추 · 번쩍임 · 알림 ⑤ 앱 단축키(Ctrl+Alt) · 게임 입력으로 새지 않음 · 키 설정 수정 키
// ⑥ 아이폰 = 공유 시트(흉내) · 사용자 동작이 끊긴 때 확인 창 ⑦ 녹화(chromium = exe WebView2 와 같은 엔진): 컨테이너 해석 · WebCodecs 디코딩
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { decodePng } from "./png.mjs";
import { parseMp4, parseWebm } from "./media-parse.mjs";

const require = createRequire(process.env.PLAYWRIGHT_DIR ? path.join(process.env.PLAYWRIGHT_DIR, "noop.js") : import.meta.url);
const { chromium, webkit } = require("playwright-core");

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, "..", "dist");
const args = process.argv.slice(2);
const opt = {};
for (let i = 0; i < args.length; i++) {
  const key = args[i].replace(/^--/, "");
  if (key === "norec") opt.norec = true;
  else opt[key] = args[++i];
}
const CHROME = opt.chrome ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const WORK = opt.work;
const SHOTS = opt.shots ?? "";
if (!WORK) {
  console.error("--work <작업 폴더> 가 필요합니다");
  process.exit(2);
}
fs.mkdirSync(WORK, { recursive: true });
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
const facts = {};
let engine = "";
const ok = (name, pass, detail = "") => {
  results.push({ name: `[${engine}] ${name}`, pass: Boolean(pass), detail });
  console.log(`${pass ? "통과" : "실패"} [${engine}] ${name}${detail ? ` — ${detail}` : ""}`);
};
const note = (key, value) => {
  facts[`${engine}.${key}`] = value;
  console.log(`정보 [${engine}] ${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_3_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1";
const NAME_RE = /^(.+)_(\d{8})_(\d{6})\.(png|mp4|webm)$/;

function stampNear(name) {
  const m = NAME_RE.exec(name);
  if (!m) return false;
  const d = m[2];
  const t = m[3];
  const when = new Date(Number(d.slice(0, 4)), Number(d.slice(4, 6)) - 1, Number(d.slice(6, 8)), Number(t.slice(0, 2)), Number(t.slice(2, 4)), Number(t.slice(4, 6)));
  return Math.abs(Date.now() - when.getTime()) < 120000;
}

const unb64 = (text) => Buffer.from(text, "base64");

function compareScaled(png, frame, k) {
  if (png.width !== frame.width * k || png.height !== frame.height * k) return { size: false, bad: -1, alpha: -1 };
  let bad = 0;
  let alpha = 0;
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const p = (y * png.width + x) * 4;
      const f = (((y / k) | 0) * frame.width + ((x / k) | 0)) * 4;
      if (png.data[p] !== frame.data[f] || png.data[p + 1] !== frame.data[f + 1] || png.data[p + 2] !== frame.data[f + 2]) bad++;
      if (png.data[p + 3] !== 255) alpha++;
    }
  }
  return { size: true, bad, alpha };
}

function sameBytes(a, b) {
  return a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
}

function psnr(decoded, native, k) {
  let sum = 0;
  let n = 0;
  const half = k >> 1;
  for (let y = 0; y < native.height; y++) {
    for (let x = 0; x < native.width; x++) {
      const px = Math.min(decoded.width - 1, x * k + half);
      const py = Math.min(decoded.height - 1, y * k + half);
      const d = (py * decoded.width + px) * 4;
      const s = (y * native.width + x) * 4;
      const yd = 0.299 * decoded.data[d] + 0.587 * decoded.data[d + 1] + 0.114 * decoded.data[d + 2];
      const ys = 0.299 * native.data[s] + 0.587 * native.data[s + 1] + 0.114 * native.data[s + 2];
      sum += (yd - ys) * (yd - ys);
      n++;
    }
  }
  const mse = sum / Math.max(1, n);
  return mse === 0 ? 99 : Math.round(10 * Math.log10((255 * 255) / mse) * 10) / 10;
}

async function session(browser, label, work, { phone = false, lang = "ko", android = false } = {}) {
  const base = { reducedMotion: "reduce", acceptDownloads: true, serviceWorkers: "block", locale: lang === "ko" ? "ko-KR" : lang };
  const context = await browser.newContext(
    phone
      ? { ...base, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, userAgent: android ? "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36" : IPHONE_UA, ...(engine === "chromium" ? { isMobile: true } : {}) }
      : { ...base, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
  );
  await context.route("https://*.r2.dev/**", (route) => route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: "{}" }));
  await context.addInitScript((lang) => {
    Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
    if (window !== window.top) return;
    localStorage.setItem("webgba.installHint", "1");
    if (!localStorage.getItem("webgba.prefs")) localStorage.setItem("webgba.prefs", JSON.stringify({ lang }));
    window.__b64 = (u8) => {
      let s = "";
      for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
      return btoa(s);
    };
    window.__shares = [];
    window.__shareMode = "ok";
    window.__flash = 0;
    new MutationObserver((list) => {
      for (const m of list) for (const n of m.addedNodes) if (n.classList?.contains("shot-flash")) window.__flash++;
    }).observe(document, { childList: true, subtree: true });
    if (/iPhone/.test(navigator.userAgent)) {
      navigator.canShare = (data) => Array.isArray(data?.files) && data.files.length > 0;
      navigator.share = async (data) => {
        const mode = window.__shareMode;
        if (mode === "notallowed-once") {
          window.__shareMode = "ok";
          throw new DOMException("gesture", "NotAllowedError");
        }
        if (mode === "abort") throw new DOMException("cancel", "AbortError");
        const file = data.files[0];
        window.__shares.push({ name: file.name, type: file.type, size: file.size, b64: window.__b64(new Uint8Array(await file.arrayBuffer())) });
      };
    }
  }, lang);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => {
    if (!/service worker is disabled because the context is sandboxed/i.test(error.message)) errors.push(error.message);
  });
  await page.goto(BASE);
  await page.waitForFunction(() => document.documentElement.dataset.ready === "1", null, { timeout: 30000 });
  const host = (fn, arg) => page.evaluate(fn, arg);
  const t = {
    page,
    host,
    phone,
    iphone: phone && !android,
    async open(file) {
      for (let i = 0; i < 5 && (await host(() => Boolean(window.webgba.state.sheet))); i++) {
        await page.keyboard.press("Escape");
        await sleep(250);
      }
      const started = await host(() => document.body.dataset.view === "game");
      if (started && (await host(() => window.webgba.state.menuOpen === false))) await page.click("#btnMenu");
      const [chooser] = await Promise.all([page.waitForEvent("filechooser", { timeout: 10000 }), page.click(started ? "#btnOpen" : "#startOpen")]);
      await chooser.setFiles(file);
      await page.waitForFunction(() => !window.webgba.state.opening && document.body.dataset.view === "game" && window.webgba.player.running, null, { timeout: 60000 });
      await sleep(400);
    },
    async combo(code, { shift = false, mod = "Control" } = {}) {
      await page.keyboard.down(mod);
      await page.keyboard.down("Alt");
      if (shift) await page.keyboard.down("Shift");
      await page.keyboard.press(code);
      if (shift) await page.keyboard.up("Shift");
      await page.keyboard.up("Alt");
      await page.keyboard.up(mod);
    },
    async download(action) {
      const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 15000 }), action()]);
      const name = dl.suggestedFilename();
      const file = path.join(WORK, `${engine}_${label}_${Date.now()}_${name.replace(/[^\w.-]+/g, "_")}`);
      await dl.saveAs(file);
      return { name, file, bytes: fs.readFileSync(file) };
    },
    frame: () =>
      host(() => {
        const p = window.webgba.player;
        const c = p.canvas;
        const img = p.ctx.getImageData(0, 0, c.width, c.height);
        return { width: img.width, height: img.height, b64: window.__b64(new Uint8Array(img.data.buffer)) };
      }).then((f) => ({ width: f.width, height: f.height, data: unb64(f.b64) })),
    gameFrame() {
      return page.frames().find((f) => f !== page.mainFrame() && f.url().startsWith("about:srcdoc")) ?? page.frames().find((f) => f !== page.mainFrame());
    },
    async scriptFrame() {
      const f = t.gameFrame();
      const out = await f.evaluate(() => {
        const c = document.getElementById("canvas");
        const kind = c.getContext("2d") ? "2d" : "webgl";
        const k = document.createElement("canvas");
        k.width = c.width;
        k.height = c.height;
        const x = k.getContext("2d");
        x.drawImage(c, 0, 0);
        const d = new Uint8Array(x.getImageData(0, 0, c.width, c.height).data.buffer);
        let s = "";
        for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode.apply(null, d.subarray(i, i + 0x8000));
        let lit = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i]) lit++;
        return { width: c.width, height: c.height, b64: btoa(s), kind, lit };
      });
      return { width: out.width, height: out.height, data: unb64(out.b64), kind: out.kind, lit: out.lit };
    },
    clearToast: () =>
      host(() => {
        const n = document.getElementById("toast");
        if (n) n.hidden = true;
      }),
    async toast(re, ms = 6000) {
      const end = Date.now() + ms;
      let text = "";
      while (Date.now() < end) {
        text = await host(() => {
          const node = document.getElementById("toast");
          return node && !node.hidden ? node.innerText.replace(/\s+/g, " ").trim() : "";
        });
        if (re.test(text)) return text;
        await sleep(40);
      }
      return text;
    },
    async dialog(ms = 6000) {
      await page.waitForSelector("#dialog:not([hidden]) #dialogActions button", { state: "visible", timeout: ms });
      await sleep(150);
      return host(() => ({ text: document.getElementById("dialogBody").innerText.replace(/\s+/g, " ").trim(), title: document.getElementById("dialogTitle")?.innerText ?? "" }));
    },
    async shot(name, { only = "" } = {}) {
      if (!SHOTS || (only && only !== engine)) return;
      await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
    },
  };
  try {
    await work(t);
  } catch (error) {
    const where = await host(() => ({ view: document.body.dataset.view, running: Boolean(window.webgba.player.running), sheet: window.webgba.state.sheet ?? "", dialog: !document.getElementById("dialog").hidden, toast: document.getElementById("toast").innerText })).catch(() => ({}));
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `fail_${engine}_${label}.png`) }).catch(() => {});
    ok(`${label}: 진행`, false, `${String(error?.message ?? error).split("\n")[0]} · ${JSON.stringify(where)}`);
  }
  ok(`${label}: 페이지 오류 없음`, errors.length === 0, errors.slice(0, 3).join(" | "));
  await context.close();
}

const kOf = (w, h) => Math.max(1, Math.min(4, Math.floor(1280 / Math.max(1, w, h))));

async function shotPaused(t, label, { script = false, keep = "" } = {}) {
  const paused = await t.host(() => window.webgba.player.paused);
  if (!paused) await t.combo("KeyP");
  await sleep(250);
  ok(`${label}: Ctrl+Alt+P 로 멈춤`, await t.host(() => window.webgba.player.paused));
  const before = script ? await t.scriptFrame() : await t.frame();
  const got = await t.download(() => t.combo("KeyS"));
  const after = script ? await t.scriptFrame() : await t.frame();
  const png = decodePng(got.bytes);
  const k = kOf(before.width, before.height);
  const cmp = compareScaled(png, before, k);
  ok(`${label}: 멈춤 캡처 = 그 화면 화소(정수 ${k}배 · ${png.width}×${png.height})`, cmp.size && cmp.bad === 0 && cmp.alpha === 0 && sameBytes(before.data, after.data), `틀린 화소 ${cmp.bad} · 투명 ${cmp.alpha}${script ? ` · 틀 그림판 ${before.kind} · 칠한 화소 ${before.lit}` : ""}`);
  if (script) ok(`${label}: 틀 그림판이 비어 있지 않음(대조가 빈 그림끼리가 아님)`, before.lit > 0, `${before.kind} ${before.lit}`);
  ok(`${label}: 파일 이름 = 게임이름_날짜_시각.png`, NAME_RE.test(got.name) && stampNear(got.name), got.name);
  if (keep && SHOTS && engine === "chromium") fs.copyFileSync(got.file, path.join(SHOTS, `${keep}_x${k}.png`));
  return { before, png, k, name: got.name };
}

async function shotRaw(t, label, { script = false, keep = "" } = {}) {
  await t.host(() => (window.webgba.state.prefs.shotKind = "raw"));
  const before = script ? await t.scriptFrame() : await t.frame();
  const got = await t.download(() => t.combo("KeyS"));
  const png = decodePng(got.bytes);
  const cmp = compareScaled(png, before, 1);
  ok(`${label}: 원본 1배 = 화면 크기 그대로 · 화소 같음`, cmp.size && cmp.bad === 0 && cmp.alpha === 0, `${png.width}×${png.height} · 틀린 화소 ${cmp.bad}`);
  if (keep && SHOTS && engine === "chromium") fs.copyFileSync(got.file, path.join(SHOTS, `${keep}_x1.png`));
  await t.host(() => (window.webgba.state.prefs.shotKind = "scaled"));
}

async function shotRunning(t, label) {
  if (await t.host(() => window.webgba.player.paused)) await t.combo("KeyP");
  await sleep(500);
  ok(`${label}: Ctrl+Alt+P 로 다시 실행`, await t.host(() => !window.webgba.player.paused && window.webgba.player.running));
  let pass = 0;
  let detail = "";
  const seen = [];
  for (let i = 0; i < 3; i++) {
    const got = await t.download(async () => {
      await t.host(() => {
        const p = window.webgba.player;
        window.webgba.takeShot("test");
        const c = p.canvas;
        const img = p.ctx.getImageData(0, 0, c.width, c.height);
        window.__same = { width: img.width, height: img.height, b64: window.__b64(new Uint8Array(img.data.buffer)) };
      });
    });
    const same = await t.host(() => window.__same);
    const frame = { width: same.width, height: same.height, data: unb64(same.b64) };
    const png = decodePng(got.bytes);
    const cmp = compareScaled(png, frame, kOf(frame.width, frame.height));
    if (cmp.size && cmp.bad === 0) pass++;
    detail += `${i + 1}회 틀린 화소 ${cmp.bad} `;
    seen.push(frame.data);
    await sleep(700);
  }
  ok(`${label}: 실행 중 캡처 = 같은 순간 화면(3회)`, pass === 3, detail.trim());
  note(`${label}.실행중_화면바뀜`, seen.length > 1 && !sameBytes(seen[0], seen.at(-1)));
}

async function shotFilter(t, label, { keep = "" } = {}) {
  await t.host(() => (window.webgba.state.prefs.shotKind = "filter"));
  const plain = await t.download(() => t.combo("KeyS"));
  const plainKind = await t.host(() => window.webgba.state.lastShot?.kind);
  ok(`${label}: 필터 없음 + 「화면 필터 적용」 = 정수 배로 받음`, plainKind === "scaled", plainKind);
  await t.host(() => {
    const f = window.webgba.filter;
    if (!f.isOpen) f.open();
    document.querySelector('[data-fid="p-gba"]').click();
    f.close();
  });
  await sleep(500);
  const got = await t.download(() => t.combo("KeyS"));
  const info = await t.host(() => ({ kind: window.webgba.state.lastShot?.kind, width: window.webgba.state.lastShot?.width, height: window.webgba.state.lastShot?.height }));
  const png = decodePng(got.bytes);
  const base = decodePng(plain.bytes);
  ok(`${label}: 「화면 필터 적용」 = 지금 필터(GBA 화면)를 정수 배 크기로`, info.kind === "filter" && png.width === base.width && png.height === base.height && !sameBytes(png.data, base.data), `${info.kind} ${png.width}×${png.height}`);
  if (keep && SHOTS && engine === "chromium") fs.copyFileSync(got.file, path.join(SHOTS, `${keep}_filter.png`));
  await t.host(() => {
    const f = window.webgba.filter;
    if (!f.isOpen) f.open();
    document.querySelector('[data-fid="p-orig"]').click();
    f.close();
    window.webgba.state.prefs.shotKind = "scaled";
  });
  await sleep(300);
}

async function hotkeys(t, label) {
  const p0 = await t.host(() => ({ speed: window.webgba.state.prefs.gameSpeed ?? 1, muted: Boolean(window.webgba.state.prefs.muted) }));
  await t.combo("KeyF");
  await sleep(150);
  const sp1 = await t.host(() => window.webgba.state.prefs.gameSpeed ?? 1);
  let back = sp1;
  for (let i = 0; i < 6 && back !== p0.speed; i++) {
    await t.combo("KeyF");
    await sleep(150);
    back = await t.host(() => window.webgba.state.prefs.gameSpeed ?? 1);
  }
  ok(`${label}: Ctrl+Alt+F = 빨리 감기(속도 돌림)`, sp1 !== p0.speed && back === p0.speed, `${p0.speed} → ${sp1} → … ${back}`);
  await t.combo("KeyM");
  await sleep(150);
  const m1 = await t.host(() => Boolean(window.webgba.state.prefs.muted));
  await t.combo("KeyM");
  await sleep(150);
  const m2 = await t.host(() => Boolean(window.webgba.state.prefs.muted));
  ok(`${label}: Ctrl+Alt+M = 소리 끄기 · 켜기`, m1 === !p0.muted && m2 === p0.muted);
  await t.combo("KeyG");
  await sleep(400);
  const g1 = await t.host(() => window.webgba.state.menuOpen);
  await t.combo("KeyG");
  await sleep(400);
  const g2 = await t.host(() => window.webgba.state.menuOpen);
  ok(`${label}: Ctrl+Alt+G = 게임 메뉴 열기 · 닫기`, g1 === true && g2 === false);
  await t.combo("KeyH");
  await sleep(500);
  const help = await t.host(() => ({ mac: /Mac|iPhone|iPad|iPod/.test(navigator.platform) || /Mac OS X/.test(navigator.userAgent), sheet: window.webgba.state.sheet, rows: [...document.querySelectorAll('[data-list="hotkeys"] dt')].map((n, i) => `${n.textContent}=${document.querySelectorAll('[data-list="hotkeys"] dd')[i].textContent}`) }));
  ok(`${label}: Ctrl+Alt+H = 도움말의 단축키 목록(웹 9줄)`, help.sheet === "help" && help.rows.length === 9 && help.rows.some((r) => r.endsWith(help.mac ? "=⌃⌥S" : "=Ctrl+Alt+S")), `${help.mac ? "맥 표기 " : ""}${help.rows.join(" | ")}`);
  if (!t.phone) {
    await t.host(() => document.querySelector('[data-list="hotkeys"]')?.scrollIntoView({ block: "center" }));
    await sleep(200);
    await t.shot(`pc_help_${label}`, { only: "chromium" });
  }
  await t.page.keyboard.press("Escape");
  await sleep(300);
  const unit = await t.host(async () => {
    const h = await import("/js/app/hotkeys.js");
    const ev = (init) => new KeyboardEvent("keydown", init);
    return {
      mac: h.hotkeyText(h.HOTKEYS.find((e) => e.id === "shot"), { mac: true }),
      macSave: h.hotkeyText(h.HOTKEYS.find((e) => e.id === "stateSave"), { mac: true }),
      win: h.hotkeyText(h.HOTKEYS.find((e) => e.id === "stateSave")),
      altGrKnown: ev({ code: "KeyS", ctrlKey: true, altKey: true, modifierAltGraph: true }).getModifierState("AltGraph"),
      altGr: h.matchHotkey(ev({ code: "KeyS", ctrlKey: true, altKey: true, modifierAltGraph: true }), "web"),
      ctrlAlt: h.matchHotkey(ev({ code: "KeyS", ctrlKey: true, altKey: true }), "web"),
      cmdOpt: h.matchHotkey(ev({ code: "KeyS", metaKey: true, altKey: true }), "web"),
      ctrlOnly: h.matchHotkey(ev({ code: "KeyS", ctrlKey: true }), "web"),
      ctrlShift: h.matchHotkey(ev({ code: "KeyS", ctrlKey: true, shiftKey: true }), "web"),
      recWeb: h.matchHotkey(ev({ code: "KeyV", ctrlKey: true, altKey: true }), "web"),
      recExe: h.matchHotkey(ev({ code: "KeyV", ctrlKey: true, altKey: true }), "exe"),
      slot: h.matchHotkey(ev({ code: "Numpad3", ctrlKey: true, altKey: true, shiftKey: true }), "web"),
    };
  });
  ok(`${label}: 표시 글(맥 ⌃⌥S · ⌃⌥⇧1~9 · 윈도우 Ctrl+Alt+Shift+1~9)`, unit.mac === "⌃⌥S" && unit.macSave === "⌃⌥⇧1~9" && unit.win === "Ctrl+Alt+Shift+1~9", `${unit.mac} ${unit.macSave} ${unit.win}`);
  ok(`${label}: 조합 판정(Ctrl+Alt · ⌘⌥ 됨 / Ctrl만 · Ctrl+Shift · AltGr 안 됨 / 녹화는 exe 만 / 숫자판)`, unit.ctrlAlt?.id === "shot" && unit.cmdOpt?.id === "shot" && !unit.ctrlOnly && !unit.ctrlShift && (!unit.altGrKnown || !unit.altGr) && !unit.recWeb && unit.recExe?.id === "record" && unit.slot?.id === "stateSave" && unit.slot.slot === 3, JSON.stringify(unit));
}

async function noLeak(t, label) {
  await t.host(() => {
    window.__keys = [];
    const p = window.webgba.player;
    const orig = p.keyDown.bind(p);
    p.keyDown = (code, event) => {
      window.__keys.push(code);
      return orig(code, event);
    };
    window.__restoreKey = () => (p.keyDown = orig);
  });
  await t.page.keyboard.down("Control");
  await t.page.keyboard.down("Alt");
  await t.page.keyboard.down("KeyZ");
  await sleep(120);
  const mid = await t.host(() => ({ down: [...window.webgba.player.down.keys()], held: window.webgba.player.held }));
  await t.page.keyboard.up("KeyZ");
  await t.page.keyboard.up("Alt");
  await t.page.keyboard.up("Control");
  let midS = null;
  const got = await t.download(async () => {
    await t.page.keyboard.down("Control");
    await t.page.keyboard.down("Alt");
    await t.page.keyboard.down("KeyS");
    await sleep(120);
    midS = await t.host(() => ({ down: [...window.webgba.player.down.keys()], held: window.webgba.player.held }));
    await t.page.keyboard.up("KeyS");
    await t.page.keyboard.up("Alt");
    await t.page.keyboard.up("Control");
  });

  await t.page.keyboard.down("KeyS");
  await sleep(120);
  const plain = await t.host(() => ({ down: [...window.webgba.player.down.keys()], held: window.webgba.player.held }));
  await t.page.keyboard.up("KeyS");
  const keys = await t.host(() => {
    window.__restoreKey();
    return window.__keys;
  });
  ok(`${label}: Ctrl+Alt+Z(단축키 아님 · Z = A 버튼) → 게임에 안 들어감`, mid.down.length === 0 && mid.held === 0, JSON.stringify(mid));
  ok(`${label}: Ctrl+Alt+S(S = R 버튼) → 캡처만, 게임에 안 들어감`, midS.down.length === 0 && midS.held === 0 && NAME_RE.test(got.name), JSON.stringify(midS));
  ok(`${label}: 낱 키 S 는 그대로 게임 R 버튼`, plain.down.includes("KeyS") && plain.held !== 0, JSON.stringify(plain));
  ok(`${label}: 조합 동안 player.keyDown 에 간 키 = 낱 S 뿐`, keys.length === 1 && keys[0] === "KeyS", keys.join(","));
}

async function keySettings(t, label) {
  await t.host(() => window.webgba.openSheet("settings"));
  await t.page.waitForSelector('.keyset__slot[data-key="A"][data-index="1"]', { timeout: 8000 });
  const before = await t.host(() => JSON.stringify(window.webgba.state.prefs.keys ?? null));
  await t.page.click('.keyset__slot[data-key="A"][data-index="1"]');
  await sleep(200);
  await t.clearToast();
  await t.page.keyboard.press("ControlLeft");
  const toast = await t.toast(/Ctrl/);
  const after = await t.host(() => JSON.stringify(window.webgba.state.prefs.keys ?? null));
  const slot = await t.host(() => document.querySelector('.keyset__slot[data-key="A"][data-index="1"]')?.textContent ?? "");
  ok(`${label}: 키 설정에 Ctrl 지정 → 넣지 않고 까닭 알림`, before === after && /Ctrl/.test(toast) && !/Ctrl/.test(slot), `${toast} · 칸 「${slot}」`);
  await t.page.keyboard.press("Escape");
  await sleep(300);
}

async function quickKeys(t, label) {
  await t.clearToast();
  await t.combo("Digit1", { shift: true });
  const saved = await t.toast(/1/);
  ok(`${label}: Ctrl+Alt+Shift+1 = 퀵슬롯 1 저장`, /저장/.test(saved), saved);
  await t.clearToast();
  await t.combo("Digit9", { shift: true });
  const auto = await t.toast(/9/);
  ok(`${label}: Ctrl+Alt+Shift+9 = 자동 저장 칸은 막음`, /자동 저장 전용/.test(auto), auto);
  await t.clearToast();
  await t.combo("Digit2");
  const missing = await t.toast(/.+/);
  ok(`${label}: Ctrl+Alt+2(빈 칸) = 없다는 알림`, missing.length > 0 && !/저장했습니다/.test(missing), missing);
  await sleep(1500);
  await t.combo("Digit1");
  const box = await t.dialog();
  ok(`${label}: Ctrl+Alt+1 = 불러오기 확인 창`, /1/.test(box.title), `${box.title} · ${box.text}`);
  await t.page.click("#dialogActions button:last-child");
  await sleep(800);
  ok(`${label}: 확인 뒤 불러옴(게임 계속)`, await t.host(() => window.webgba.player.running && document.getElementById("dialog").hidden));
}

async function menuShot(t, label, { keep = "" } = {}) {
  ok(`${label}: 게임 중 메뉴에 캡처 단추 보임`, await t.host(() => !document.getElementById("btnShot").hidden));
  const viaMenu = await t.host(() => {
    const b = document.getElementById("btnMenu");
    return Boolean(b && b.offsetParent !== null && getComputedStyle(b).display !== "none");
  });
  if (viaMenu) await t.page.click("#btnMenu");
  await sleep(500);
  note(`${label}.메뉴길`, viaMenu ? "햄버거 메뉴 안" : "도구 열에 바로");
  if (keep) await t.shot(`${keep}_menu`, { only: t.phone ? "webkit" : "chromium" });
  const box = await t.host(() => {
    const r = document.getElementById("btnShot").getBoundingClientRect();
    return { w: r.width, h: r.height, label: document.getElementById("btnShot").getAttribute("aria-label") };
  });
  ok(`${label}: 메뉴 단추 이름 · 크기`, box.label === "화면 캡처" && box.w >= 24 && box.h >= 24, JSON.stringify(box));
  const flash0 = await t.host(() => window.__flash);
  await t.clearToast();
  const run = () => t.page.click("#btnShot");
  if (t.iphone) {
    await run();
    const toast = await t.toast(/저장/);
    if (keep) await t.shot(`${keep}_toast`, { only: "webkit" });
    const shares = await t.host(() => window.__shares.map((s) => ({ name: s.name, type: s.type, size: s.size, b64: s.b64 })));
    const last = await t.host(() => ({ size: window.webgba.state.lastShot?.bytes?.length ?? 0 }));
    ok(`${label}: 아이폰 = 공유 시트에 PNG 한 장(이름 · 형식 · 크기)`, shares.length === 1 && NAME_RE.test(shares[0].name) && shares[0].type === "image/png" && shares[0].size === last.size, JSON.stringify(shares.map((s) => ({ ...s, b64: undefined }))));
    ok(`${label}: 아이폰 알림 = 「화면 캡처를 저장했습니다」`, /화면 캡처를 저장했습니다/.test(toast), toast);
    if (shares[0]) decodePng(unb64(shares[0].b64));
  } else {
    const got = await t.download(run);
    const toast = await t.toast(/캡처했습니다/);
    if (keep) await t.shot(`${keep}_toast`, { only: t.phone ? "webkit" : "chromium" });
    ok(`${label}: 메뉴 단추 → PNG 받기 · 알림에 파일 이름`, NAME_RE.test(got.name) && toast.includes(got.name), `${got.name} · ${toast}`);
  }
  ok(`${label}: 짧은 번쩍임(게임 화면 위)`, (await t.host(() => window.__flash)) > flash0);
  ok(`${label}: 메뉴는 닫힘 · 게임은 그대로 실행`, await t.host(() => !window.webgba.state.menuOpen && window.webgba.player.running && !window.webgba.player.paused));
}

async function iphoneGesture(t, label, keep) {
  await t.clearToast();
  await t.host(() => (window.__shareMode = "notallowed-once"));
  await t.page.click("#btnMenu");
  await sleep(400);
  await t.page.click("#btnShot");
  const box = await t.dialog();
  if (keep) await t.shot(`${keep}_ask`, { only: "webkit" });
  ok(`${label}: 사용자 동작이 끊기면 확인 창(공유 시트 · 이미지 저장 안내)`, /이미지 저장/.test(box.text), box.text);
  await t.page.click("#dialogActions button:last-child");
  const toast = await t.toast(/저장했습니다/);
  ok(`${label}: 확인 창 「공유」 → 공유 시트 → 저장 알림`, /화면 캡처를 저장했습니다/.test(toast) && (await t.host(() => window.__shares.length)) === 2, toast);
  await sleep(2500);
  await t.clearToast();
  await t.host(() => (window.__shareMode = "abort"));
  await t.page.click("#btnMenu");
  await sleep(400);
  await t.page.click("#btnShot");
  const cancel = await t.toast(/저장하지 않았습니다/);
  ok(`${label}: 공유 시트에서 취소 → 「저장하지 않았습니다」`, /저장하지 않았습니다/.test(cancel), cancel);
}

async function record(t, label, { pauseMs = 1000, keep = "" } = {}) {
  const probe = await t.host(async () => {
    const g = await import("/js/app/game-shot.js");
    return { type: g.recType(), list: g.REC_TYPES.map((x) => [x, MediaRecorder.isTypeSupported(x)]) };
  });
  note(`${label}.녹화형식`, probe);
  ok(`${label}: 녹화 형식 고름(mp4 먼저)`, Boolean(probe.type), probe.type);
  if (!probe.type) return;
  if (await t.host(() => window.webgba.player.paused)) await t.combo("KeyP");
  await sleep(300);
  await t.host(async () => {
    const g = await import("/js/app/game-shot.js");
    window.__rec = { chunks: [], firsts: [], result: null };
    const r = new g.GameRecorder({
      player: window.webgba.player,
      edges: true,
      onData: (bytes, first) => {
        window.__rec.chunks.push(bytes);
        window.__rec.firsts.push(first);
      },
      onEnd: (result) => (window.__rec.result = result),
    });
    window.__rec.r = r;
    await r.start();
  });
  await sleep(2500);
  await t.combo("KeyP");
  await sleep(pauseMs);
  const heldMid = await t.host(() => ({ held: window.__rec.r.held, state: window.__rec.r.canvasRec?.mr.state ?? "script" }));
  await t.combo("KeyP");
  await sleep(1500);
  const out = await t.host(async () => {
    const r = window.__rec.r;
    const result = await r.stop("user");
    const all = new Uint8Array(window.__rec.chunks.reduce((a, c) => a + c.length, 0));
    let at = 0;
    for (const c of window.__rec.chunks) {
      all.set(c, at);
      at += c.length;
    }
    const pack = (s) => (s ? { width: s.width, height: s.height, b64: window.__b64(new Uint8Array(s.data.buffer ?? s.data)) } : null);
    return { b64: window.__b64(all), chunks: window.__rec.chunks.length, firsts: window.__rec.firsts, result: { ...result, first: pack(result.first), last: pack(result.last) } };
  });
  const res = out.result;
  const file = path.join(WORK, `${engine}_${label}.${String(res.type).startsWith("video/mp4") ? "mp4" : "webm"}`);
  const buf = unb64(out.b64);
  fs.writeFileSync(file, buf);
  if (keep && SHOTS) fs.copyFileSync(file, path.join(SHOTS, `${keep}${path.extname(file)}`));
  note(`${label}.녹화결과`, { type: res.type, frames: res.frames, bytes: res.bytes, ms: res.ms, size: `${res.width}×${res.height}`, scale: res.scale, audio: res.audio, chunks: out.chunks, why: res.why, error: res.error, heldMid });
  ok(`${label}: 조각 순서(첫 조각만 first) · 바이트 합`, out.firsts[0] === true && out.firsts.slice(1).every((f) => f === false) && buf.length === res.bytes, `${out.chunks}조각 ${buf.length}B`);
  ok(`${label}: 멈춤 동안 녹화도 멈춤`, heldMid.held === true && (heldMid.state === "paused" || heldMid.state === "script"), JSON.stringify(heldMid));
  let tracks = [];
  try {
    tracks = String(res.type).startsWith("video/mp4") ? parseMp4(buf) : parseWebm(buf);
  } catch (error) {
    ok(`${label}: 컨테이너 해석`, false, String(error.message));
    return;
  }
  const video = tracks.find((x) => x.kind === "video");
  const audio = tracks.find((x) => x.kind === "audio");
  if (video) {
    const ms = video.samples.map((x) => Math.round((x.dur * 1000) / (video.timescale || 1)));
    const gaps = ms.map((v, i) => [v, i]).filter(([v]) => v > 40);
    note(`${label}.표본간격`, { 중간값: ms.slice().sort((a, b) => a - b)[ms.length >> 1], 긴간격: gaps.slice(0, 8) });
  }
  note(`${label}.예열ms`, await t.host(() => window.__rec.r.warmMs ?? 0));
  note(`${label}.트랙`, tracks.map((x) => ({ kind: x.kind, entry: x.entry, codec: x.codec, samples: x.samples.length, seconds: Math.round(x.seconds * 1000) / 1000, size: `${x.width}×${x.height}` })));
  ok(`${label}: 영상 트랙 프레임 수 ≈ 녹화한 게임 프레임 수(빠짐 3% 이하)`, video && video.samples.length <= res.frames && video.samples.length >= res.frames * 0.97, `${video?.samples.length} / ${res.frames}`);
  ok(`${label}: 길이 = 실행한 시간(멈춘 ${pauseMs}ms 는 빠짐, ±500ms)`, video && Math.abs(video.seconds * 1000 - res.ms) <= 500, `${Math.round((video?.seconds ?? 0) * 1000)}ms / ${res.ms}ms`);
  ok(`${label}: 소리 트랙 있음`, res.audio === true && audio && audio.samples.length > 0, `${audio?.entry ?? "없음"} ${audio?.samples.length ?? 0}표본`);
  if (!video) return;
  const dec = await t.host(
    async ({ b64, samples, codec, desc }) => {
      const bin = atob(b64);
      const all = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) all[i] = bin.charCodeAt(i);
      let count = 0;
      let first = null;
      let keepLast = null;
      let error = "";
      const grab = (vf) => {
        const c = new OffscreenCanvas(vf.displayWidth, vf.displayHeight);
        const x = c.getContext("2d");
        x.drawImage(vf, 0, 0);
        const img = x.getImageData(0, 0, c.width, c.height);
        return { width: img.width, height: img.height, b64: window.__b64(new Uint8Array(img.data.buffer)) };
      };
      const decoder = new VideoDecoder({
        output: (vf) => {
          count++;
          if (count === 1) first = grab(vf);
          keepLast?.close();
          keepLast = vf;
        },
        error: (e) => (error = String(e?.message ?? e)),
      });
      const config = { codec, hardwareAcceleration: "prefer-software" };
      if (desc) {
        const d = atob(desc);
        config.description = Uint8Array.from(d, (ch) => ch.charCodeAt(0));
      }
      const support = await VideoDecoder.isConfigSupported(config);
      if (!support.supported) return { error: `지원 안 함 ${codec}` };
      decoder.configure(config);
      let ts = 0;
      for (const s of samples) {
        decoder.decode(new EncodedVideoChunk({ type: s.key ? "key" : "delta", timestamp: ts, data: all.subarray(s.offset, s.offset + s.size) }));
        ts += 33333;
      }
      await decoder.flush();
      const last = keepLast ? grab(keepLast) : null;
      keepLast?.close();
      return { count, first, last, error };
    },
    { b64: out.b64, samples: video.samples.map((s) => ({ offset: s.offset, size: s.size, key: s.key })), codec: video.codec, desc: video.desc ? Buffer.from(video.desc).toString("base64") : "" },
  );
  if (dec.error && !dec.first) {
    ok(`${label}: 디코딩`, false, dec.error);
    return;
  }
  ok(`${label}: 디코딩한 프레임 수 = 영상 트랙 표본 수 · 크기 = 녹화 크기`, dec.count === video.samples.length && dec.first.width === res.width && dec.first.height === res.height, `${dec.count}장 ${dec.first.width}×${dec.first.height} / 표본 ${video.samples.length} · 녹화 ${res.frames}장 ${res.width}×${res.height}${dec.error ? ` · ${dec.error}` : ""}`);
  const img = (o) => ({ width: o.width, height: o.height, data: unb64(o.b64) });
  const d1 = img(dec.first);
  const d2 = img(dec.last);
  const e1 = img(res.first);
  const e2 = img(res.last);
  const p11 = psnr(d1, e1, res.scale);
  const p22 = psnr(d2, e2, res.scale);
  const p12 = psnr(d1, e2, res.scale);
  const p21 = psnr(d2, e1, res.scale);
  const moved = !sameBytes(e1.data, e2.data);
  ok(`${label}: 첫 · 끝 프레임 = 그 순간 게임 화면(디코딩 밝기 PSNR ≥ 30dB${moved ? ", 바뀐 화면은 서로 더 낮음" : ""})`, p11 >= 30 && p22 >= 30 && (!moved || (p12 < p11 && p21 < p22)), `첫 ${p11}dB · 끝 ${p22}dB · 엇갈림 ${p12}/${p21}dB · 화면 바뀜 ${moved}`);
}

async function scriptRing(t, label) {
  if (await t.host(() => window.webgba.player.paused)) await t.combo("KeyP");
  await sleep(400);
  const f = t.gameFrame();
  const hooked = await f.evaluate(() => {
    const raf = window.requestAnimationFrame;
    window.__ring = [];
    window.requestAnimationFrame = function (fn) {
      return raf.call(window, (stamp) => {
        fn(stamp);
        try {
          const c = document.getElementById("canvas");
          const k = document.createElement("canvas");
          k.width = c.width;
          k.height = c.height;
          const x = k.getContext("2d");
          x.drawImage(c, 0, 0);
          window.__ring.push(x.getImageData(0, 0, c.width, c.height));
          if (window.__ring.length > 12) window.__ring.shift();
        } catch {}
      });
    };
    return true;
  });
  await sleep(600);
  const got = await t.download(() => t.combo("KeyS"));
  const png = decodePng(got.bytes);
  const ring = await f.evaluate(() => window.__ring.length);
  const k = await f.evaluate(() => Math.max(1, Math.min(4, Math.floor(1280 / Math.max(document.getElementById("canvas").width, document.getElementById("canvas").height)))));
  const native = Buffer.alloc((png.width / k) * (png.height / k) * 4);
  for (let y = 0; y < png.height / k; y++) for (let x = 0; x < png.width / k; x++) png.data.copy(native, (y * (png.width / k) + x) * 4, (y * k * png.width + x * k) * 4, (y * k * png.width + x * k) * 4 + 4);
  const hit = await f.evaluate((b64) => {
    const bin = atob(b64);
    const want = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) want[i] = bin.charCodeAt(i);
    const out = [];
    window.__ring.forEach((img, i) => {
      let bad = 0;
      for (let j = 0; j < want.length; j += 4) if (img.data[j] !== want[j] || img.data[j + 1] !== want[j + 1] || img.data[j + 2] !== want[j + 2]) bad++;
      out.push(bad);
    });
    return out;
  }, native.toString("base64"));
  const at = hit.lastIndexOf(0);
  ok(`${label}: 실행 중 캡처 = 요청 직후 그린 화면 중 하나(틀 안 프레임 기록과 대조)`, hooked && ring > 0 && at >= 0, `기록 ${ring}장 · 같은 장 위치(끝에서) ${at >= 0 ? hit.length - 1 - at : "없음"} · 틀린 화소 ${hit.join(",")}`);
}

async function run(browser) {
  if (opt.rapid) {
    await session(browser, "rapid_pc", async (t) => {
      ok("rapid_pc: 게임 없을 때 캡처 단추 숨김", await t.host(() => document.getElementById("btnShot").hidden));
      if (opt.sav) await t.host(async (data) => window.webgba.store.putSave("com.flightrabbit.rapid", new Uint8Array(data), "rapid"), Array.from(fs.readFileSync(opt.sav)));
      await t.open(opt.rapid);
      await sleep(3500);
      for (const key of ["Enter", "KeyZ", "KeyZ", "KeyZ", "KeyX", "KeyX", "KeyX"]) {
        await t.page.keyboard.press(key);
        await sleep(1800);
      }
      await sleep(2500);
      await menuShot(t, "rapid_pc", { keep: "pc" });
      await shotPaused(t, "rapid_pc", { keep: "rapid" });
      await shotRaw(t, "rapid_pc", { keep: "rapid" });
      await shotFilter(t, "rapid_pc", { keep: "rapid" });
      await shotRunning(t, "rapid_pc");
      await hotkeys(t, "rapid_pc");
      await noLeak(t, "rapid_pc");
      if (engine === "chromium" && !opt.norec) await record(t, "rapid_rec", { keep: "rapid_rec" });
      await keySettings(t, "rapid_pc");
    });
    await sleep(800);
    await session(
      browser,
      "rapid_phone",
      async (t) => {
        if (opt.sav) await t.host(async (data) => window.webgba.store.putSave("com.flightrabbit.rapid", new Uint8Array(data), "rapid"), Array.from(fs.readFileSync(opt.sav)));
        await t.open(opt.rapid);
        await sleep(3500);
        for (const key of ["Enter", "KeyZ", "KeyZ", "KeyZ", "KeyX", "KeyX", "KeyX"]) {
          await t.page.keyboard.press(key);
          await sleep(1800);
        }
        await sleep(2500);
        await menuShot(t, "rapid_phone", { keep: "ip" });
        await iphoneGesture(t, "rapid_phone", "ip");
      },
      { phone: true },
    );
  }
  if (opt.gba) {
    await sleep(800);
    await session(browser, "gba", async (t) => {
      await t.open(opt.gba);
      await sleep(4000);
      await shotPaused(t, "gba");
      await shotRaw(t, "gba");
      await shotRunning(t, "gba");
      await quickKeys(t, "gba");
      if (engine === "chromium" && !opt.norec) await record(t, "gba_rec");
    });
  }
  if (opt.wmba) {
    await sleep(800);
    await session(browser, "wmba", async (t) => {
      await t.open(opt.wmba);
      await sleep(6000);
      await t.page.mouse.click(640, 400).catch(() => {});
      await sleep(2000);
      const s = await shotPaused(t, "wmba", { script: true, keep: "wmba" });
      note("wmba.틀그림판", { kind: s.before.kind, size: `${s.before.width}×${s.before.height}` });
      await shotRaw(t, "wmba", { script: true });
      await scriptRing(t, "wmba");
      if (engine === "chromium" && !opt.norec) await record(t, "wmba_rec", { keep: "wmba_rec" });
    });
  }
}

const engines = [];
if (!opt.only || opt.only === "chromium") engines.push(["chromium", () => chromium.launch({ executablePath: CHROME, headless: true, args: ["--autoplay-policy=no-user-gesture-required"] })]);
if (!opt.only || opt.only === "webkit") engines.push(["webkit", () => webkit.launch({ headless: true })]);
for (const [name, launch] of engines) {
  engine = name;
  const browser = await launch();
  try {
    await run(browser);
  } finally {
    await browser.close();
  }
}
server.close();
fs.writeFileSync(path.join(WORK, "web-capture-result.json"), JSON.stringify({ results, facts }, null, 1));
const fail = results.filter((r) => !r.pass);
console.log(`\n${fail.length ? `실패 ${fail.length}건` : "모두 통과"} (${results.length}건)`);
process.exit(fail.length ? 1 : 0);
