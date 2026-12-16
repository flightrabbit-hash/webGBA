// .wgbp 로 만든 직후 최신까지 잇기 시험(실제 앱, CDP, 로컬 피드 update-server.mjs + 시험 덮어쓰기 — 실제 R2·Vercel 안 씀). 시험 식별자 exe 만.
//   node tools/test/app-wgbp-update.mjs <시험 exe> <작업 폴더>
// 재료 = wgbp-chain-fixture.mjs(임의 바이트 바탕 롬 · .wgbp → 1.0.0, 피드 1.0.0 → 1.1.0 → 1.2.0 두 단계). 레지스트리 안 건드림.
// 확인: 온라인 = 패치 창이 닫힌 뒤 「업데이트 후 시작」 창 → 두 단계 이어 패치 → 1.2.0 실행 → 같은 .wgbp 다시 열기 = 고르기 · 덮어쓰기 · 창 없이 1.2.0 →
// 오프라인 = 1.0.0 → 같은 .wgbp 다시 열기(온라인) = 1.2.0 → 받는 중 CANCEL = 1.0.0 → 이름이 같은 다른 게임 .wgba = 덮어쓰기 확인 그대로.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { spawn } from "child_process";
import { fileURLToPath } from "url";
import { attach, guardOthers, isolatedBuild, launch, prepareApp, sleep } from "./cdp.mjs";
import { packWgba } from "../../src-bundle/src/js/core/wgba-format.js";
import { makeChainFixture } from "./wgbp-chain-fixture.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const [exe, work] = process.argv.slice(2);
if (!exe || !work) {
  console.error("사용법: node tools/test/app-wgbp-update.mjs <시험 exe> <작업 폴더>");
  process.exit(2);
}
if (!isolatedBuild(exe)) {
  console.error("기본 식별자 exe 는 쓰지 않습니다 — 식별자를 바꾼 시험 빌드를 주세요");
  process.exit(2);
}
const LIMIT = setTimeout(() => {
  console.error("상한 10분 초과 — 종료");
  process.exit(3);
}, 10 * 60 * 1000);
const PORT = 9357;
const FEED_PORT = 9489;
const FEED = `http://127.0.0.1:${FEED_PORT}`;
const T = "window.__WEBGBA_TEST__";
const OPEN_TITLE = "업데이트 후 시작";
const sha1 = (bytes) => crypto.createHash("sha1").update(bytes).digest("hex");
const results = [];
const ok = (name, pass, detail = "") => {
  results.push({ name, pass: Boolean(pass), detail });
  console.log(`${pass ? "통과" : "실패"} ${name}${detail ? ` — ${detail}` : ""}`);
};

const root = path.resolve(work);
const appDir = path.join(root, "app");
const shots = path.join(root, "captures");
fs.rmSync(appDir, { recursive: true, force: true });
fs.mkdirSync(shots, { recursive: true });
const fx = await makeChainFixture(path.join(root, "fixture"));
guardOthers(exe, appDir);
const app = prepareApp(exe, appDir, { updateCheck: false });
const place = (folder) => {
  const dir = path.join(appDir, folder);
  fs.mkdirSync(dir, { recursive: true });
  const wgbp = path.join(dir, `${fx.stem}.wgbp`);
  const rom = path.join(dir, "base.gba");
  fs.copyFileSync(fx.wgbp, wgbp);
  fs.copyFileSync(fx.base, rom);
  return { wgbp, rom, out: path.join(dir, `${fx.stem}.wgba`) };
};
const online = place("online");
const offline = place("offline");
const cancel = place("cancel");
const other = place("other");
const example = path.join(here, "..", "..", "docs", "wgba", "examples", "hello-webapi");
const otherGame = (await packWgba({ wasm: fs.readFileSync(path.join(example, "game.wasm")), manifest: { ...JSON.parse(fs.readFileSync(path.join(example, "manifest.json"), "utf8")), id: "io.example.other", version: "1.0.0" } })).bytes;
fs.writeFileSync(other.out, otherGame);
const diskSha = (file) => (fs.existsSync(file) ? sha1(fs.readFileSync(file)) : "");

const feedServer = spawn(process.execPath, [path.join(here, "update-server.mjs"), fx.feeds, String(FEED_PORT)], { stdio: ["ignore", "pipe", "inherit"] });
await new Promise((resolve) => feedServer.stdout.once("data", resolve));
const feedLog = async () => (await (await fetch(`${FEED}/__log`)).json()).map((l) => l.path);
const feedClear = () => fetch(`${FEED}/__clear`);
const feedDelay = (ms) => fetch(`${FEED}/__delay?ms=${ms}`);

let cdp = null;
const ev = (expr) => cdp.evaluate(expr);
const until = async (expr, ms = 20000, step = 100) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await ev(expr).catch(() => false)) return true;
    await sleep(step);
  }
  return false;
};
const DIALOG = `(!document.getElementById("layer").hidden && document.getElementById("dialog-title").textContent)`;
const rowIs = (state) => `(() => { const li = document.querySelector("#dialog .upick__item"); return !document.getElementById("layer").hidden && Boolean(li) && li.dataset.state === ${JSON.stringify(state)}; })()`;
const rowState = () => ev(`(() => { const li = document.querySelector("#dialog .upick__item"); if (!li) return null; return { state: li.dataset.state, meta: li.querySelector(".upick__meta").textContent, fill: Number(getComputedStyle(li.querySelector(".upick__fill")).getPropertyValue("--progress")) || 0 }; })()`);
const gameNow = () => ev(`({ version: ${T}.state.game?.info?.version ?? "", running: Boolean(${T}.player.running), path: ${T}.state.game?.path ?? "" })`);
const startPatch = (item) => ev(`(window.__opened = null, ${T}.openPath(${JSON.stringify(item.wgbp)}, { patchRom: ${JSON.stringify(item.rom)} }).then((v) => (window.__opened = v ?? true), (e) => (window.__opened = String(e))), 1)`);
const opened = (version) => until(`window.__opened === true && ${T}.state.game?.info?.version === ${JSON.stringify(version)} && ${T}.player.running`, 60000);
const close = () => ev(`(${T}.closeGame({ quiet: true }), 1)`);
const clickAction = (label) => ev(`(() => { const b = [...document.querySelectorAll("#dialog-actions .btn")].find((n) => n.textContent.trim() === ${JSON.stringify(label)}); if (!b || b.disabled) return false; b.click(); return true; })()`);
const watch = () =>
  ev(`(() => {
    window.__w?.stop?.();
    const w = (window.__w = { loader: false, overlap: null, dialogs: [] });
    const layer = document.getElementById("layer");
    const seen = () => {
      if (document.querySelector(".loader")) w.loader = true;
      if (layer.hidden) return;
      const title = document.getElementById("dialog-title").textContent;
      if (w.dialogs.at(-1) !== title) w.dialogs.push(title);
      if (w.overlap === null) w.overlap = Boolean(document.querySelector(".loader"));
    };
    const a = new MutationObserver(seen);
    const b = new MutationObserver(seen);
    a.observe(document.body, { childList: true });
    b.observe(layer, { attributes: true });
    w.stop = () => (a.disconnect(), b.disconnect());
    return 1;
  })()`);
const watched = () => ev(`(() => { const w = window.__w; w.stop(); return { loader: w.loader, overlap: w.overlap, dialogs: w.dialogs }; })()`);
const appLog = () => {
  const dir = path.join(appDir, "bin", "log");
  if (!fs.existsSync(dir)) return "";
  return fs.readdirSync(dir).filter((n) => n.endsWith(".log")).map((n) => fs.readFileSync(path.join(dir, n), "utf8")).join("\n");
};

try {
  /* ── 준비: 시험 피드로 버전 캐시(목록 1번) ── */
  launch(app, PORT);
  cdp = await attach(PORT);
  await ev(`localStorage.setItem("webgba.updateTest", ${JSON.stringify(JSON.stringify({ index: { url: `${FEED}/index.json`, key: fx.pub } }))}); localStorage.removeItem("webgba.updateLatest"); 1`);
  await ev(`window.__TAURI__.core.invoke("prefs_set", { patch: { updateCheck: true } }).then(() => 1)`);
  await feedClear();
  await ev("location.reload(); 1").catch(() => {});
  cdp.close();
  await sleep(1500);
  cdp = await attach(PORT);
  const cached = await until(`${T}.updater.versions.get(${JSON.stringify(fx.id)})?.version === "1.2.0"`, 20000);
  ok("준비: 앱 실행 → 시험 피드 버전 캐시 1.2.0", cached);
  await cdp.send("Network.enable");

  /* ── A. 온라인: .wgbp + 롬 → 패치 창 닫힘 → 업데이트 후 시작 창 → 두 단계 → 1.2.0 실행 ── */
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: 70 * 1024, uploadThroughput: -1 });
  await feedClear();
  let mark = appLog().length;
  await watch();
  await startPatch(online);
  const askedA = await until(`${DIALOG} === ${JSON.stringify(OPEN_TITLE)} && ${rowIs("busy")}`, 30000, 50);
  const midA = await gameNow();
  const gaugeA = await until(`Number(getComputedStyle(document.querySelector("#dialog .upick__fill")).getPropertyValue("--progress")) >= 0.25`, 20000, 50);
  const rowA = await rowState();
  await cdp.screenshot(path.join(shots, "wgbp_chain_gauge.png"));
  const doneA = await opened("1.2.0");
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await sleep(600);
  const wA = await watched();
  const afterA = await gameNow();
  const logA = await feedLog();
  const linesA = appLog().slice(mark);
  ok("A 패치로 만든 직후(게임 시작 전) 업데이트 후 시작 창 · 바로 진행", askedA && !midA.running && !midA.path, JSON.stringify(midA));
  ok("A 패치 창이 닫힌 뒤 업데이트 창(겹침 없음)", wA.loader === true && wA.overlap === false && wA.dialogs[0] === OPEN_TITLE, JSON.stringify(wA));
  ok("A 게이지(받는 중 %)", gaugeA && rowA?.state === "busy" && /받는 중 \d+%/.test(rowA.meta), JSON.stringify(rowA));
  ok("A 이어 패치 끝 → 1.2.0 으로 실행 · 디스크 = 1.2.0", doneA && afterA.version === "1.2.0" && afterA.path.toLowerCase() === online.out.toLowerCase() && diskSha(online.out) === fx.sha.v120, `${JSON.stringify(afterA)} · ${diskSha(online.out).slice(0, 8)}`);
  ok("A 요청 = 패치 2개(1.0.0 → 1.1.0 → 1.2.0 단계 잇기, 목록은 캐시)", logA.length === 2 && logA.every((p) => p.includes("/patches/")), logA.join(" "));
  ok("A 기록 = 「.wgbp 로 만든 직후」 업데이트 있음 2단계", /파일 열기 전 업데이트 있음 · \.wgbp 로 만든 직후 local\.atetris 1\.0\.0 → 1\.2\.0 \(patch 2단계/.test(linesA) && /파일 열기 전 업데이트 완료 → 새 파일로 실행/.test(linesA));
  ok("A 창 닫힘", await until(`document.getElementById("layer").hidden`, 3000));
  await close();

  /* ── B. 같은 .wgbp 다시 열기(파일은 이미 1.2.0) → 고르기 · 덮어쓰기 · 업데이트 창 없이 1.2.0 ── */
  await feedClear();
  mark = appLog().length;
  await watch();
  await startPatch(online);
  const doneB = await opened("1.2.0");
  await sleep(400);
  const wB = await watched();
  ok("B 업데이트된 파일 = 덮어쓰기 확인 · 패치 창 · 업데이트 창 없이 1.2.0 실행", doneB && wB.dialogs.length === 0 && !wB.loader && diskSha(online.out) === fx.sha.v120, JSON.stringify(wB));
  ok("B 기록 = 만든 뒤 업데이트된 파일을 그대로 엶 · 요청 0번", /\.wgbp 로 만든 뒤 업데이트된 파일을 그대로 엶/.test(appLog().slice(mark)) && (await feedLog()).length === 0, (await feedLog()).join(" "));
  await close();

  /* ── C. 오프라인 → 만든 버전(1.0.0)으로 실행 ── */
  await cdp.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const onLine = await ev("navigator.onLine");
  await feedClear();
  mark = appLog().length;
  await watch();
  await startPatch(offline);
  const doneC = await opened("1.0.0");
  await sleep(400);
  const wC = await watched();
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  ok("C 오프라인 → 창 없이 1.0.0 실행 · 디스크 = 1.0.0 · 요청 0번", onLine === false && doneC && wC.dialogs.length === 0 && wC.loader && diskSha(offline.out) === fx.sha.v100 && (await feedLog()).length === 0, `navigator.onLine ${onLine} · ${JSON.stringify(wC)}`);
  ok("C 기록 = 건너뜀(오프라인) · .wgbp 로 만든 직후", /건너뜀\(오프라인\) · \.wgbp 로 만든 직후/.test(appLog().slice(mark)));
  await close();

  /* ── D. 같은 .wgbp 다시 열기(기존 1.0.0, 온라인) → 업데이트 후 시작 → 1.2.0 ── */
  await feedClear();
  await watch();
  await startPatch(offline);
  const askedD = await until(`${DIALOG} === ${JSON.stringify(OPEN_TITLE)}`, 30000, 50);
  const doneD = await opened("1.2.0");
  await sleep(400);
  const wD = await watched();
  ok("D 같은 .wgbp 다시 열기(기존 1.0.0) → 업데이트 후 시작 창 → 1.2.0 실행 · 디스크 = 1.2.0", askedD && doneD && !wD.loader && wD.dialogs[0] === OPEN_TITLE && diskSha(offline.out) === fx.sha.v120, JSON.stringify(wD));
  await close();

  /* ── E. 받는 중 CANCEL → 만든 버전(1.0.0)으로 실행 ── */
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await feedDelay(6000);
  await feedClear();
  mark = appLog().length;
  await watch();
  await startPatch(cancel);
  const askedE = await until(`${DIALOG} === ${JSON.stringify(OPEN_TITLE)} && ${rowIs("busy")}`, 30000, 50);
  await sleep(300);
  const labelsE = await ev(`[...document.querySelectorAll("#dialog-actions .btn")].map((b) => b.textContent.trim() + (b.disabled ? "(꺼짐)" : "")).join(" ")`);
  const clickedE = await clickAction("CANCEL");
  const doneE = await opened("1.0.0");
  await feedDelay(0);
  await sleep(400);
  const wE = await watched();
  const afterE = await gameNow();
  await cdp.screenshot(path.join(shots, "wgbp_chain_cancel.png"));
  ok("E 받는 중 CANCEL → 1.0.0 실행 · 디스크 = 1.0.0", askedE && clickedE && doneE && afterE.version === "1.0.0" && diskSha(cancel.out) === fx.sha.v100, `${labelsE} · ${JSON.stringify(afterE)}`);
  ok("E 패치 창이 닫힌 뒤 업데이트 창(겹침 없음) · 기록 = 업데이트 안 함", wE.loader && wE.overlap === false && /파일 열기 전 업데이트 안 함 → 현재 버전으로 실행/.test(appLog().slice(mark)), JSON.stringify(wE));
  await close();

  /* ── F. 이름이 같은 다른 게임 .wgba → 덮어쓰기 확인 그대로(CANCEL = 만들지 않음) ── */
  await watch();
  await startPatch(other);
  const askedF = await until(`${DIALOG} === "덮어쓸까요?"`, 20000, 50);
  const clickedF = await clickAction("CANCEL");
  const doneF = await until(`window.__opened === false`, 10000);
  const wF = await watched();
  ok("F 이름이 같은 다른 게임 .wgba → 덮어쓰기 확인 · CANCEL = 만들지 않음 · 디스크 그대로", askedF && clickedF && doneF && wF.dialogs.length === 1 && diskSha(other.out) === sha1(otherGame), JSON.stringify(wF));

  ok("기록에 업데이트 확인 실패 · WARN 없음", !/업데이트 확인 실패|\[WARN\]/.test(appLog()), appLog().split("\n").filter((l) => /WARN|실패/.test(l)).slice(-3).join(" ‖ "));
  await ev(`window.__TAURI__.core.invoke("window_close")`).catch(() => {});
} catch (error) {
  ok("시험 진행", false, String(error?.stack ?? error));
} finally {
  cdp?.close();
  feedServer.kill();
}
await sleep(1500);
clearTimeout(LIMIT);
const failed = results.filter((r) => !r.pass);
console.log(failed.length ? `실패 ${failed.length}/${results.length}` : `모두 통과 ${results.length}`);
fs.writeFileSync(path.join(root, "app-wgbp-update.json"), JSON.stringify(results, null, 1));
process.exitCode = failed.length ? 1 : 0;
