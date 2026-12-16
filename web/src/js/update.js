import { buildGauge, checkGames, createVersionCache, fetchChecked, FEED_INDEX, GAUGE, indexGroups, indexMemory, planUpdate, readOverrides, runSteps, UpdateError, updateSource } from "./core/wgba-update.js";
import { patchList } from "./core/patch-offer.js";
import { applyInWorker, updateErrorText, updatePicker } from "./app/update-pick.js";
import { runPatchJob } from "./app/patch-loader.js";
import { sha1Hex } from "./core/wgbp.js";

const DONE_MS = 600;

export function createUpdater(d) {
  const { t } = d;
  const items = new Map();
  let checked = false;
  let gathered = null;
  let shown = null;
  let flow = null;
  const cache = new Map();
  const versions = createVersionCache();

  const pending = (key) => {
    const item = items.get(key);
    return item && (item.state === "ready" || item.state === "failed") && item.kind !== "none" ? item : null;
  };

  async function sha1Of(rom) {
    if (rom.sha1) return rom.sha1;
    const bytes = await d.store.bytes(rom.key);
    if (!bytes) return "";
    const sha1 = await sha1Hex(bytes);
    d.store.patch(rom.key, { sha1 }).catch(() => {});
    return sha1;
  }

  async function gather(ready) {
    if (navigator.onLine === false) return [];
    let roms = [];
    try {
      roms = await d.store.list(d.store.KIND_ROM);
    } catch {
      return [];
    }
    const games = roms.filter((rom) => rom.gameId && rom.version).map((rom) => ({ key: rom.key, gameId: rom.gameId, version: rom.version, update: rom.update, rom }));
    const found = await checkGames(games, { overrides: readOverrides(), log: d.log, cache, onFeed: versions.keepFeed });
    if (roms.some((rom) => rom.gameId)) groups().then((table) => table && d.groups?.(table));
    if (found.some(({ game }) => !game.rom.sha1)) await ready;
    const out = [];
    for (const { game, feed } of found) {
      let sha1 = "";
      try {
        sha1 = await sha1Of(game.rom);
      } catch {
        sha1 = "";
      }
      out.push({ game, feed, sha1 });
    }
    return out;
  }

  function groups() {
    if (navigator.onLine === false) return Promise.resolve(null);
    return indexGroups({ overrides: readOverrides(), cache });
  }

  function prepare({ ready = Promise.resolve() } = {}) {
    if (!gathered) gathered = gather(ready).catch((error) => {
      d.log("WARN", `업데이트 확인 실패: ${error?.message ?? error}`);
      return [];
    });
    return gathered;
  }

  async function check() {
    if (checked) return 0;
    checked = true;
    const fresh = [];
    for (const { game, feed, sha1 } of await prepare()) {
      if (items.has(game.key)) continue;
      const plan = planUpdate(feed, sha1);
      if (plan.kind === "latest") continue;
      if (plan.kind === "none") {
        d.log("INFO", `업데이트 경로 없음(표시 안 함) ${game.gameId} ${game.rom.version} → ${feed.version} SHA-1 ${sha1.slice(0, 8)}`);
        continue;
      }
      items.set(game.key, { key: game.key, rom: game.rom, feed, plan, name: d.displayName(game.rom), from: game.rom.version, to: feed.version, kind: plan.kind, size: plan.size, state: "ready", stage: "", fraction: 0, reason: "", running: false });
      fresh.push(game.key);
      d.log("INFO", `업데이트 있음 ${game.gameId} ${game.rom.version} → ${feed.version} (${plan.kind}${plan.steps.length ? ` ${plan.steps.length}단계` : ""} ${plan.size}바이트)`);
    }
    if (!fresh.length) return 0;
    d.refresh();
    if (flow) await flow;
    await open(fresh.filter((key) => items.get(key)?.state === "ready"));
    return fresh.length;
  }

  async function applyOne(item, progress, signal = null) {
    const bytes = await d.store.bytes(item.key);
    if (!bytes) throw new Error(t("web.lib.missing"));
    const plan = planUpdate(item.feed, await sha1Hex(bytes));
    if (plan.kind !== "patch") throw new UpdateError("changed");
    const out = await runSteps(bytes, plan, item.feed, {
      signal,
      onProgress: (fraction, stage) => progress({ stage: stage === "download" ? "download" : "apply", fraction }),
      apply: (source, delta, options) => applyInWorker(source, delta, options),
    });
    if (signal?.aborted) throw new UpdateError("cancelled");
    await d.importGame(item.rom.name, out, { sha1: item.feed.wgba.sha1, file: item.rom.file });
    progress({ stage: "apply", fraction: 1 });
    d.log("INFO", `업데이트 완료 ${item.rom.gameId} ${item.from} → ${item.to} (${plan.steps.length}단계)`);
    d.refresh();
    return true;
  }

  async function installOne(item, progress, signal = null) {
    const files = await d.pickFile();
    const file = files?.[0];
    if (!file) return false;
    progress({ stage: "download", fraction: 0 });
    const patch = await fetchChecked(item.feed.full, { signal, onProgress: (got, total) => progress({ stage: "download", fraction: (got / total) * GAUGE.download }) });
    progress({ stage: "rom", fraction: GAUGE.download });
    let made;
    try {
      made = await runPatchJob(patch, await d.readPatchRom(file), (stage, fraction) => progress({ stage: "rom", fraction: buildGauge(stage, fraction) }));
    } catch (error) {
      throw new Error(d.patchText(error, file.name));
    }
    if (made.sha1 !== item.feed.wgba.sha1) throw new UpdateError("fullMismatch");
    if (signal?.aborted) throw new UpdateError("cancelled");
    await d.importGame(item.rom.name, made.wgba, { sha1: made.sha1, file: item.rom.file });
    progress({ stage: "rom", fraction: 1 });
    d.log("INFO", `업데이트 전체 설치 ${item.rom.gameId} ${item.from} → ${item.to} (${file.name})`);
    d.refresh();
    return true;
  }

  const guard = (work) => async (item, progress, signal) => {
    try {
      return await work(item, progress, signal);
    } catch (error) {
      if (error?.code === "cancelled") d.log("INFO", `업데이트 취소 ${item.rom.gameId} ${item.from} → ${item.to}`);
      else d.log("WARN", `업데이트 실패 ${item.rom.gameId} ${item.from} → ${item.to}: ${error?.code ?? ""} ${error?.message ?? error}`);
      throw new Error(updateErrorText(error));
    }
  };

  async function open(keys = null, { start = false } = {}) {
    const list = [...items.values()].filter((item) => (keys ? keys.includes(item.key) : item.state !== "done"));
    if (!list.length) return null;
    await d.prepareArt(list.map((item) => item.rom));
    for (const item of list) {
      item.running = d.runningKey() === item.key;
      if (item.state === "done") continue;
      item.name = d.displayName(item.rom);
    }
    let later = null;
    let go = null;
    const picker = updatePicker({
      items: list,
      art: (item) => d.packArt(item.rom),
      button: (onClick) => d.button({ label: " ", kind: "small", action: "update-row", onClick }),
      kinds: { primary: "btn--primary", warn: "btn--warn", plain: "" },
      apply: guard(applyOne),
      install: guard(installOne),
      stop: async () => {
        await d.closeGame();
        return !d.runningKey();
      },
      onChange: ({ chosen, total, busy, left }) => {
        if (!go) return;
        go.disabled = busy || chosen === 0;
        const label = chosen && chosen === total ? t("web.update.all") : t("web.update.chosen", { n: chosen });
        const node = go.querySelector(".btn__label") ?? go;
        if (node.textContent !== label) node.textContent = label;
        later.disabled = busy;
        const done = left === 0 || (!busy && total === 0 && list.every((item) => item.state !== "ready"));
        const text = done ? t("web.update.close") : t("web.update.later");
        const laterNode = later.querySelector(".btn__label") ?? later;
        if (laterNode.textContent !== text) laterNode.textContent = text;
        d.centerInk(d.el.dialog);
      },
    });
    const asked = d.openDialog({
      title: t("update.title", { count: list.length }),
      body: [t("update.text"), picker.node],
      kind: "pick",
      actions: [
        { label: t("web.update.later"), value: false, id: "update-later" },
        { label: t("web.update.all"), primary: true, id: "update-all", run: () => picker.runChosen() },
      ],
    });
    later = d.el.dialogActions.querySelector('[data-action="update-later"]');
    go = d.el.dialogActions.querySelector('[data-action="update-all"]');
    picker.refresh();
    picker.center();
    d.el.dialog.querySelector(".dialog__card")?.addEventListener("animationend", () => picker.center(), { once: true });
    window.addEventListener("resize", picker.center);
    shown = picker;
    asked.then(() => {
      window.removeEventListener("resize", picker.center);
      if (shown === picker) shown = null;
      d.refresh();
    });
    if (start) picker.run(list.filter((item) => item.kind === "patch" && !item.running && item.state !== "done"));
    return picker;
  }

  function ask(item) {
    let left = null;
    let go = null;
    let abort = null;
    let pending = null;
    let stopping = false;
    let closing = false;
    const close = (value) => {
      if (closing) return;
      closing = true;
      d.closeDialog(value);
    };
    const track = (work) => (target, progress) => {
      const controller = new AbortController();
      abort = controller;
      pending = work(target, progress, controller.signal).finally(() => {
        if (abort === controller) abort = null;
      });
      return pending;
    };
    const setText = (node, text) => {
      const inner = node.querySelector(".btn__label") ?? node;
      if (inner.textContent !== text) inner.textContent = text;
    };
    const picker = updatePicker({
      items: [item],
      art: (one) => d.packArt(one.rom),
      button: (onClick) => d.button({ label: " ", kind: "small", action: "update-row", onClick }),
      kinds: { primary: "btn--primary", warn: "btn--warn", plain: "" },
      apply: track(guard(applyOne)),
      install: track(guard(installOne)),
      stop: async () => true,
      onChange: ({ busy }) => {
        if (!go) return;
        const done = !busy && item.state === "done";
        if (!busy && (stopping || done)) {
          left.disabled = true;
          go.disabled = true;
          if (stopping) close(done);
          else setTimeout(() => close(true), DONE_MS);
          return;
        }
        go.disabled = busy;
        left.disabled = stopping;
        setText(left, t(busy ? "web.btn.cancel" : "web.update.later"));
        d.centerInk(d.el.dialog);
      },
    });
    picker.node.classList.add("upick--single");
    const cancel = () => {
      if (!picker.busy) return close(false);
      stopping = true;
      left.disabled = true;
      abort?.abort();
    };
    const answer = d.openDialog({
      title: t("update.open.title"),
      body: [t(item.kind === "full" ? "update.open.full" : "update.open.text"), picker.node],
      kind: "pick",
      actions: [
        { label: t("web.update.later"), id: "update-later", run: cancel },
        { label: t("update.btn.one"), primary: true, id: "update-go", run: () => picker.run([item]) },
      ],
    });
    left = d.el.dialogActions.querySelector('[data-action="update-later"]');
    go = d.el.dialogActions.querySelector('[data-action="update-go"]');
    picker.refresh();
    picker.center();
    d.el.dialog.querySelector(".dialog__card")?.addEventListener("animationend", () => picker.center(), { once: true });
    window.addEventListener("resize", picker.center);
    shown = picker;
    const result = answer.then(async (value) => {
      window.removeEventListener("resize", picker.center);
      if (shown === picker) shown = null;
      if (picker.busy) {
        stopping = true;
        abort?.abort();
        await pending?.catch(() => {});
        await null;
      }
      d.refresh();
      const updated = value === true || item.state === "done";
      d.log("INFO", updated ? `실행 전 업데이트 완료 → 새 버전으로 실행 ${item.rom.gameId} ${item.to}` : `실행 전 업데이트 안 함 → 현재 버전으로 실행 ${item.rom.gameId} ${item.from}`);
      return updated;
    });
    if (item.kind === "patch") picker.run([item]);
    return result;
  }

  async function beforeLaunch(rom, { made = false, before = null } = {}) {
    if (!rom?.gameId || !rom.version || rom.transient) return false;
    const from = made ? " · .wgbp 로 만든 직후" : "";
    if (shown || d.dialogOpen() || navigator.onLine === false) {
      d.log("INFO", `실행 전 업데이트 확인 건너뜀(${navigator.onLine === false ? "오프라인" : "다른 창 표시 중"})${from} ${rom.gameId} ${rom.version}`);
      return false;
    }
    const game = { key: rom.key, gameId: rom.gameId, version: rom.version, update: rom.update, rom };
    const work = (async () => {
      const overrides = readOverrides();
      const source = updateSource(game, overrides);
      if (source?.index) await versions.rememberIndex({ index: source.index, cache, log: d.log });
      const got = await versions.newerFor(game, { overrides, cache, log: d.log });
      if (!got.feed) {
        if (got.why !== "source" && got.why !== "cache" && got.why !== "memory") d.log("INFO", `실행 전 업데이트 확인 · 새 버전 정보 없음(${got.why})${from} ${rom.gameId} ${rom.version}`);
        return false;
      }
      const sha1 = await sha1Of(rom);
      const plan = planUpdate(got.feed, sha1);
      if (plan.kind === "latest") return false;
      if (plan.kind === "none") {
        d.log("INFO", `업데이트 경로 없음(표시 안 함)${from} ${rom.gameId} ${rom.version} → ${got.feed.version} SHA-1 ${sha1.slice(0, 8)}`);
        return false;
      }
      await d.prepareArt([rom]);
      const item = { key: rom.key, rom, feed: got.feed, plan, name: d.displayName(rom), from: rom.version, to: got.feed.version, kind: plan.kind, size: plan.size, state: "ready", stage: "", fraction: 0, reason: "", running: false };
      items.set(rom.key, item);
      d.log("INFO", `실행 전 업데이트 있음${from} ${rom.gameId} ${rom.version} → ${got.feed.version} (${plan.kind}${plan.steps.length ? ` ${plan.steps.length}단계` : ""} ${plan.size}바이트 · 버전 정보 ${got.why})`);
      d.refresh();
      await before?.();
      return ask(item);
    })();
    const mine = work.catch(() => false);
    flow = mine;
    try {
      return await work;
    } catch (error) {
      d.log("WARN", `실행 전 업데이트 확인 실패${from} ${rom.gameId} ${rom.version}: ${error?.code ?? ""} ${error?.message ?? error}`);
      return false;
    } finally {
      if (flow === mine) flow = null;
    }
  }

  const patchIndex = () => (navigator.onLine === false ? null : (readOverrides()?.index ?? FEED_INDEX));

  function patches() {
    const index = patchIndex();
    if (!index) return Promise.resolve({ index: null, list: null, items: [], error: null });
    return patchList(index, { cache, memory: indexMemory() }).then((got) => ({ index, ...got }));
  }

  return {
    prepare,
    groups,
    patches,
    check,
    open,
    beforeLaunch,
    versions,
    pending,
    get items() {
      return items;
    },
    get showing() {
      return Boolean(shown);
    },
  };
}
