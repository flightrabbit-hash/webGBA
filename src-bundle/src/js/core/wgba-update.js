import { deflate, inflate } from "../vendor/pako.js";
import { bpsApply, CODE_LEVEL, concat, packParts, romError, romPayloadFrom, sha1Bytes, sha1Hex } from "./wgbp.js";
import { CATEGORY_RE, compareVersions, FEED_LOOPBACK_RE, feedUrlOk, GAME_GROUPS, ID_RE, keyOk, KIND, packedCodeEntry, readTocFrom, repackForm, unpackCode, unpackRom, VERSION_RE } from "./wgba-format.js";

export { feedUrlOk, keyOk };

export const FEED_FORMAT = 1;
export const INDEX_FORMAT = 1;
export const DELTA_MAGIC = "WGBD";
export const DELTA_VERSION = 1;
export const DELTA_HEAD = 72;
export const DELTA_EXPANDED = 1;
export const DELTA_REBUILT = 2;
export const DELTA_CODE = 4;
export const DELTA_COREREF = 8;
export const FEED_MAX = 256 * 1024;
export const INDEX_MAX = 1024 * 1024;
export const FILE_MAX = 512 * 1024 * 1024;
export const STEPS_MAX = 64;
export const TEST_KEY = "webgba.updateTest";
export const INDEX_TIME_KEY = "webgba.updateIndexTime";
export const LATEST_KEY = "webgba.updateLatest";
export const LATEST_MAX_AGE = 24 * 60 * 60 * 1000;
export const OPEN_RETRY_MS = 10 * 60 * 1000;
const LATEST_MAX = 256;
const LATEST_FROM = new Set(["index", "feed", "roms"]);

export const FEED_HOST = "https://pub-da193dc1ff6540a4a6654def95a1a92f.r2.dev";
const FEED_KEY = "BFhhvxjl7AcTB5l5YA648fDFzdgTvC2Il3FO+yu4KPfaH2iYD85g6vUOsQ7JHBOpg+6nBN1LpO5WbPfbm0MJ/cY=";
const KNOWN_IDS = [
  "com.flightrabbit.rapid",
  "local.atetris",
  "local.bldyror2",
  "local.bublbob2",
  "local.bublbobl",
  "local.dmnfrnt",
  "local.kof98",
  "local.kov115",
  "local.mslug",
  "local.mslug2",
  "local.mslug3",
  "local.mslug4",
  "local.mslug5",
  "local.mslugx",
  "local.neobombe",
  "local.tektagt",
  "local.tengai",
];

export const KNOWN_FEEDS = Object.freeze(Object.fromEntries(KNOWN_IDS.map((id) => [id, Object.freeze({ feed: `${FEED_HOST}/${id}/latest.json`, key: FEED_KEY })])));
export const FEED_INDEX = Object.freeze({ url: `${FEED_HOST}/index.json`, key: FEED_KEY });

export class UpdateError extends Error {
  constructor(code, params = {}) {
    super(`${code}${Object.keys(params).length ? ` ${JSON.stringify(params)}` : ""}`);
    this.name = "UpdateError";
    this.code = code;
    this.params = params;
  }
}

const SHA1_RE = /^[0-9a-f]{40}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder("utf-8", { fatal: true });
const hexOf = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const u16 = (b, at) => b[at] | (b[at + 1] << 8);
const u32 = (b, at) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

function putU16(b, at, v) {
  b[at] = v & 0xff;
  b[at + 1] = (v >>> 8) & 0xff;
}

function putU32(b, at, v) {
  for (let i = 0; i < 4; i++) b[at + i] = (v >>> (8 * i)) & 0xff;
}

export function toBase64(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

export function fromBase64(text) {
  if (typeof text !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new UpdateError("base64");
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function sha256Hex(bytes) {
  return hexOf(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", bytes)));
}

export function readOverrides(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(TEST_KEY);
    if (!raw) return null;
    const test = JSON.parse(raw);
    const feeds = {};
    if (test?.feeds && typeof test.feeds === "object") for (const [id, item] of Object.entries(test.feeds)) if (ID_RE.test(id) && feedUrlOk(item?.feed, { loopback: true }) && keyOk(item?.key)) feeds[id] = { feed: item.feed, key: item.key };
    const index = feedUrlOk(test?.index?.url, { loopback: true }) && keyOk(test?.index?.key) ? { url: test.index.url, key: test.index.key } : null;
    const app = VERSION_RE.test(test?.app?.version ?? "") ? { version: test.app.version } : null;
    return Object.keys(feeds).length || index || app ? { feeds, index, app } : null;
  } catch {
    return null;
  }
}

export function updateSource({ gameId, update }, overrides = null) {
  const test = overrides?.feeds?.[gameId];
  if (test) return { ...test, from: "test" };
  const known = KNOWN_FEEDS[gameId];
  if (known && feedUrlOk(known.feed) && keyOk(known.key)) {
    const index = overrides?.index ?? FEED_INDEX;
    const feed = overrides?.index ? new URL(`${gameId}/latest.json`, index.url).href : known.feed;
    return { feed, key: overrides?.index ? index.key : known.key, from: "known", index };
  }
  if (update && feedUrlOk(update.feed) && keyOk(update.key)) {
    const ours = !overrides?.index && update.key === FEED_KEY && update.feed === `${FEED_HOST}/${gameId}/latest.json`;
    return ours ? { feed: update.feed, key: update.key, from: "manifest", index: FEED_INDEX } : { feed: update.feed, key: update.key, from: "manifest" };
  }
  return null;
}

export function indexMemory(storage = globalThis.localStorage) {
  if (!storage) return null;
  const read = () => {
    try {
      const all = JSON.parse(storage.getItem(INDEX_TIME_KEY) ?? "{}");
      return all && typeof all === "object" && !Array.isArray(all) ? all : {};
    } catch {
      return {};
    }
  };
  return {
    get: (url) => Number(read()[url]) || 0,
    set: (url, time) => {
      try {
        const all = read();
        if (time > (Number(all[url]) || 0)) storage.setItem(INDEX_TIME_KEY, JSON.stringify({ ...all, [url]: time }));
      } catch {}
    },
  };
}

const keyCache = new Map();

function verifyKey(key) {
  if (!keyCache.has(key)) keyCache.set(key, globalThis.crypto.subtle.importKey("raw", fromBase64(key), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]));
  return keyCache.get(key);
}

export function fileRef(ref, base) {
  if (!ref || typeof ref !== "object") return null;
  if (typeof ref.url !== "string" || !Number.isInteger(ref.size) || ref.size < 1 || ref.size > FILE_MAX || !SHA256_RE.test(ref.sha256 ?? "")) return null;
  let url;
  try {
    url = new URL(ref.url, base).href;
  } catch {
    return null;
  }
  if (!/^https:\/\//.test(url) && !FEED_LOOPBACK_RE.test(url)) return null;
  return { url, size: ref.size, sha256: ref.sha256 };
}

export function readFeed(signed, base) {
  const bad = (why) => new UpdateError("feedBad", { why });
  if (!signed || typeof signed !== "object" || Array.isArray(signed)) throw bad("object");
  if (!ID_RE.test(signed.id ?? "")) throw bad("id");
  if (!VERSION_RE.test(signed.version ?? "")) throw bad("version");
  const wgba = signed.wgba;
  if (!wgba || !SHA1_RE.test(wgba.sha1 ?? "") || !Number.isInteger(wgba.size) || wgba.size < 1 || wgba.size > FILE_MAX) throw bad("wgba");
  const list = signed.from ?? [];
  if (!Array.isArray(list) || list.length > 256) throw bad("from");
  const from = [];
  for (const item of list) {
    const patch = fileRef(item?.patch, base);
    if (!SHA1_RE.test(item?.sha1 ?? "") || !SHA1_RE.test(item?.to ?? "") || !patch) throw bad("from");
    from.push({ sha1: item.sha1, to: item.to, version: typeof item.version === "string" ? item.version : "", patch });
  }
  const full = signed.full === undefined ? null : fileRef(signed.full, base);
  if (signed.full !== undefined && !full) throw bad("full");
  const notes = signed.notes && typeof signed.notes === "object" && !Array.isArray(signed.notes) ? signed.notes : null;
  return { id: signed.id, version: signed.version, time: typeof signed.time === "string" ? signed.time : "", wgba: { sha1: wgba.sha1, size: wgba.size }, from, full, notes };
}

export const parseJson = (text, code) => {
  try {
    return JSON.parse(text);
  } catch {
    throw new UpdateError(code, { why: "json" });
  }
};

export async function verifySigned(envelope, key, code) {
  if (typeof envelope.signed !== "string" || typeof envelope.signature !== "string") throw new UpdateError(code, { why: "envelope" });
  let signature;
  try {
    signature = fromBase64(envelope.signature);
  } catch {
    throw new UpdateError("feedSignature");
  }
  const ok = signature.length === 64 && (await globalThis.crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, await verifyKey(key), signature, utf8.encode(envelope.signed)));
  if (!ok) throw new UpdateError("feedSignature");
  return parseJson(envelope.signed, code);
}

export async function verifyEnvelope(envelope, key, base) {
  if (!envelope || typeof envelope !== "object" || envelope.wgbaFeed !== FEED_FORMAT) throw new UpdateError("feedFormat", { format: envelope?.wgbaFeed });
  return readFeed(await verifySigned(envelope, key, "feedBad"), base);
}

export async function verifyFeed(text, key, base) {
  return verifyEnvelope(parseJson(text, "feedBad"), key, base);
}

const own = (object, name) => Boolean(object) && typeof object === "object" && Object.prototype.hasOwnProperty.call(object, name);

export async function verifyIndex(text, key, { url = "", memory = null } = {}) {
  const bad = (why) => new UpdateError("indexBad", { why });
  const envelope = parseJson(text, "indexBad");
  if (!envelope || typeof envelope !== "object" || envelope.wgbaIndex !== INDEX_FORMAT) throw new UpdateError("indexFormat", { format: envelope?.wgbaIndex });
  const signed = await verifySigned(envelope, key, "indexBad");
  const time = Date.parse(signed?.time ?? "");
  if (!Number.isFinite(time)) throw bad("time");
  const hashes = signed.feeds;
  const feeds = envelope.feeds;
  if (!hashes || typeof hashes !== "object" || Array.isArray(hashes) || !feeds || typeof feeds !== "object" || Array.isArray(feeds)) throw bad("feeds");
  const last = memory?.get(url) ?? 0;
  if (time < last) throw new UpdateError("indexOld", { time: signed.time });
  memory?.set(url, time);
  const table = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});
  return { time, hashes, feeds, appHashes: table(signed.apps), apps: table(envelope.apps), groups: readGroups(signed.groups), patches: signed.patches ?? null };
}

export { GAME_GROUPS };

export function groupEntry(value) {
  if (!value || typeof value !== "object" || !GAME_GROUPS.includes(value.group)) return null;
  const category = typeof value.category === "string" ? value.category.trim() : "";
  return { group: value.group, category: CATEGORY_RE.test(category) ? category : "" };
}

export function readGroups(value) {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [id, item] of Object.entries(value)) {
    const entry = ID_RE.test(id) ? groupEntry(item) : null;
    if (entry) out[id] = entry;
  }
  return out;
}

export async function indexGroups({ overrides = null, fetchImpl = globalThis.fetch, timeout = 10000, cache = new Map(), memory = indexMemory() } = {}) {
  if (overrides && !overrides.index) return null;
  try {
    const { list } = await loadIndex(overrides?.index ?? FEED_INDEX, { fetchImpl, timeout, cache, memory });
    return list ? list.groups : null;
  } catch {
    return null;
  }
}

export async function indexedFeed(list, gameId, source) {
  if (!own(list.feeds, gameId) || !own(list.hashes, gameId) || !SHA256_RE.test(list.hashes[gameId] ?? "")) throw new UpdateError("indexMissing", { id: gameId });
  const envelope = list.feeds[gameId];
  if (typeof envelope?.signed !== "string" || (await sha256Hex(utf8.encode(envelope.signed))) !== list.hashes[gameId]) throw new UpdateError("indexBad", { why: "hash" });
  const feed = await verifyEnvelope(envelope, source.key, source.feed);
  if (feed.id !== gameId) throw new UpdateError("indexBad", { why: "id" });
  return feed;
}

export function planUpdate(feed, sha1) {
  if (sha1 === feed.wgba.sha1) return { kind: "latest", steps: [], size: 0 };
  const seen = new Set([sha1]);
  let level = new Map([[sha1, { steps: [], size: 0 }]]);
  for (let depth = 0; depth < STEPS_MAX && level.size; depth++) {
    const next = new Map();
    for (const [at, path] of level) {
      for (const item of feed.from) {
        if (item.sha1 !== at || seen.has(item.to)) continue;
        const size = path.size + item.patch.size;
        const had = next.get(item.to);
        if (!had || size < had.size) next.set(item.to, { steps: [...path.steps, item], size });
      }
    }
    const done = next.get(feed.wgba.sha1);
    if (done) return { kind: "patch", steps: done.steps, size: done.size };
    for (const at of next.keys()) seen.add(at);
    level = next;
  }
  return feed.full ? { kind: "full", steps: [], size: feed.full.size } : { kind: "none", steps: [], size: 0 };
}

async function withTimeout(ms, signal, work) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), ms);
  const stop = () => abort.abort();
  signal?.addEventListener?.("abort", stop);
  try {
    return await work(abort.signal);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.("abort", stop);
  }
}

export function fetchFeed(url, { fetchImpl = globalThis.fetch, timeout = 10000, max = FEED_MAX, code = "feedBad" } = {}) {
  return withTimeout(timeout, null, async (signal) => {
    const response = await fetchImpl(url, { cache: "no-cache", credentials: "omit", referrerPolicy: "no-referrer", signal });
    if (!response.ok) throw new UpdateError("feedHttp", { status: response.status });
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > max) throw new UpdateError(code, { why: "size" });
    try {
      return fromUtf8.decode(bytes);
    } catch {
      throw new UpdateError(code, { why: "utf8" });
    }
  });
}

const sourceKey = (source) => `${source.feed}\n${source.key}`;
const indexKey = (index) => `index\n${index.url}\n${index.key}`;

function groupSources(games, overrides) {
  const wanted = new Map();
  for (const game of games) {
    if (!game.gameId || !game.version) continue;
    const source = updateSource(game, overrides);
    if (!source) continue;
    const id = sourceKey(source);
    if (!wanted.has(id)) wanted.set(id, { id, source, gameId: game.gameId, games: [] });
    wanted.get(id).games.push(game);
  }
  return wanted;
}

export function loadIndex(index, { fetchImpl = globalThis.fetch, timeout = 10000, cache, memory }) {
  const id = indexKey(index);
  if (!cache.has(id)) {
    const work = fetchFeed(index.url, { fetchImpl, timeout, max: INDEX_MAX, code: "indexBad" })
      .then((text) => verifyIndex(text, index.key, { url: index.url, memory }))
      .then((list) => ({ list, error: null, at: Date.now() }), (error) => {
        if (error instanceof UpdateError) return { list: null, error, at: Date.now() };
        if (error && typeof error === "object") error.where = index.url;
        throw error;
      });
    work.catch(() => {});
    cache.set(id, work);
  }
  return cache.get(id);
}

function loadFeed({ id, source, gameId }, options) {
  const { fetchImpl, timeout, cache } = options;
  if (cache.has(id)) return cache.get(id);
  const single = async (error = null, where = "") => ({ feed: await fetchFeed(source.feed, { fetchImpl, timeout }).then((text) => verifyFeed(text, source.key, source.feed)), error, where });
  const work = (!source.index
    ? single()
    : loadIndex(source.index, options).then(async ({ list, error }) => {
        if (!list) return single(error, source.index.url);
        try {
          return { feed: await indexedFeed(list, gameId, source), error: null, where: "" };
        } catch (failure) {
          if (!(failure instanceof UpdateError)) throw failure;
          return single(failure, `${source.index.url} ${gameId}`);
        }
      })
  ).then((got) => ({ ...got, at: Date.now() }));
  work.catch(() => {});
  cache.set(id, work);
  return work;
}

export function prefetchFeeds(games, { overrides = null, fetchImpl = globalThis.fetch, timeout = 10000, cache = new Map(), memory = indexMemory() } = {}) {
  for (const group of groupSources(games, overrides).values()) loadFeed(group, { fetchImpl, timeout, cache, memory });
}

export async function checkGames(games, { overrides = null, fetchImpl = globalThis.fetch, timeout = 10000, log = () => {}, cache = null, memory = indexMemory(), onFeed = null } = {}) {
  const wanted = groupSources(games, overrides);
  const options = { fetchImpl, timeout, cache: cache ?? new Map(), memory };
  const told = new Set();
  const found = [];
  await Promise.all(
    [...wanted.values()].map(async (group) => {
      const { source, games: list } = group;
      let feed;
      const once = (error, line) => {
        if (told.has(error)) return;
        told.add(error);
        log(...line);
      };
      try {
        const got = await loadFeed(group, options);
        feed = got.feed;
        if (got.error) once(got.error, ["INFO", `업데이트 목록 사용 안 함 ${got.where}: ${got.error.message} → 게임별 버전 파일`]);
        onFeed?.({ feed, source, at: got.at });
      } catch (error) {
        once(error, ["WARN", `업데이트 확인 실패 ${error?.where ?? source.feed}: ${error?.code ?? error?.name ?? ""} ${error?.message ?? error}`]);
        return;
      }
      for (const game of list) {
        if (feed.id !== game.gameId) {
          log("WARN", `업데이트 버전 파일의 id 가 다릅니다 ${feed.id} ≠ ${game.gameId} (${source.feed})`);
          continue;
        }
        let newer = false;
        try {
          newer = compareVersions(feed.version, game.version) > 0;
        } catch {
          newer = false;
        }
        if (newer) found.push({ game, feed, source });
      }
    }),
  );
  return found;
}

export const newerVersion = (version, than) => {
  try {
    return compareVersions(version, than) > 0;
  } catch {
    return false;
  }
};

export function forgetFeeds(games, { overrides = null, cache }) {
  for (const group of groupSources(games, overrides).values()) {
    cache.delete(group.id);
    if (group.source.index) cache.delete(indexKey(group.source.index));
  }
}

export async function indexFeeds(list, index, at = Date.now()) {
  const out = [];
  for (const id of Object.keys(list?.feeds ?? {})) {
    if (!ID_RE.test(id)) continue;
    const source = { feed: new URL(`${id}/latest.json`, index.url).href, key: index.key, index };
    try {
      out.push({ feed: await indexedFeed(list, id, source), source, at });
    } catch {}
  }
  return out;
}

export function createVersionCache({ storage = globalThis.localStorage, now = Date.now, online = () => globalThis.navigator?.onLine !== false, maxAge = LATEST_MAX_AGE, retry = OPEN_RETRY_MS } = {}) {
  const signed = new Map();
  let table = null;
  let remembering = null;
  let lastFetch = -Infinity;
  const fresh = (at) => now() - at < maxAge;

  const read = () => {
    if (table) return table;
    table = {};
    try {
      const raw = JSON.parse(storage?.getItem(LATEST_KEY) ?? "{}");
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        for (const [id, entry] of Object.entries(raw)) {
          if (ID_RE.test(id) && VERSION_RE.test(entry?.version ?? "") && Number.isFinite(entry.at) && LATEST_FROM.has(entry.from)) table[id] = { version: entry.version, at: entry.at, from: entry.from, feed: typeof entry.feed === "string" ? entry.feed : "" };
        }
      }
    } catch {
      table = {};
    }
    return table;
  };

  const write = (entries) => {
    const all = { ...read() };
    for (const entry of entries) {
      const had = all[entry.id];
      if (had && had.at > entry.at) continue;
      all[entry.id] = { version: entry.version, at: entry.at, from: entry.from, feed: entry.feed ?? "" };
    }
    table = Object.fromEntries(Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, LATEST_MAX));
    try {
      storage?.setItem(LATEST_KEY, JSON.stringify(table));
    } catch {}
  };

  const keepFeeds = (list) => {
    for (const { feed, source, at } of list) {
      const had = signed.get(feed.id);
      if (!had || at >= had.at) signed.set(feed.id, { feed, key: sourceKey(source), at });
    }
    write(list.map(({ feed, source, at }) => ({ id: feed.id, version: feed.version, from: source.index ? "index" : "feed", feed: source.feed, at })));
  };

  const keepFeed = (got) => {
    if (got?.feed && got.source && Number.isFinite(got.at)) keepFeeds([got]);
  };

  function rememberIndex({ index, cache, fetchImpl = globalThis.fetch, timeout = 10000, memory = indexMemory(), log = () => {} }) {
    if (remembering) return remembering;
    if (!online()) return Promise.resolve(0);
    remembering = loadIndex(index, { fetchImpl, timeout, cache, memory })
      .then(async ({ list, error, at }) => {
        if (!list) {
          log("INFO", `업데이트 버전 캐시 갱신 안 함 ${index.url}: ${error?.message ?? ""}`);
          return 0;
        }
        const got = await indexFeeds(list, index, at);
        keepFeeds(got);
        log("INFO", `업데이트 버전 캐시 갱신 · 목록 게임 ${got.length}개`);
        return got.length;
      })
      .catch((error) => {
        log("WARN", `업데이트 버전 캐시 갱신 실패 ${error?.where ?? index.url}: ${error?.code ?? error?.name ?? ""} ${error?.message ?? error}`);
        return 0;
      });
    return remembering;
  }

  function rememberList(items, at = now()) {
    const best = new Map();
    for (const item of Array.isArray(items) ? items : []) {
      if (!ID_RE.test(item?.id ?? "") || !VERSION_RE.test(item?.version ?? "")) continue;
      const had = best.get(item.id);
      if (!had || newerVersion(item.version, had)) best.set(item.id, item.version);
    }
    const all = read();
    const entries = [];
    for (const [id, version] of best) {
      const had = all[id];
      if (had && fresh(had.at) && newerVersion(had.version, version)) continue;
      entries.push(had && had.version === version ? { ...had, id, at } : { id, version, from: "roms", feed: "", at });
    }
    write(entries);
    return entries.length;
  }

  async function newerFor(game, { overrides = null, cache, fetchImpl = globalThis.fetch, timeout = 10000, memory = indexMemory(), log = () => {} } = {}) {
    const source = game?.gameId && game.version ? updateSource(game, overrides) : null;
    if (!source) return { feed: null, why: "source" };
    const key = sourceKey(source);
    const fromMemory = () => {
      const mem = signed.get(game.gameId);
      if (!mem || mem.key !== key || !fresh(mem.at)) return undefined;
      return newerVersion(mem.feed.version, game.version) ? mem.feed : null;
    };
    let feed = fromMemory();
    if (feed !== undefined) return { feed, why: "memory" };
    const hint = read()[game.gameId];
    const usable = hint && fresh(hint.at) && (hint.from === "roms" ? Boolean(source.index) : hint.feed === source.feed);
    if (usable && !newerVersion(hint.version, game.version)) return { feed: null, why: "cache" };
    if (remembering) {
      await remembering;
      feed = fromMemory();
      if (feed !== undefined) return { feed, why: "memory" };
    }
    const options = { overrides, fetchImpl, timeout, cache, memory, log, onFeed: keepFeed };
    if (cache.has(key)) {
      await checkGames([game], options);
      feed = fromMemory();
      if (feed !== undefined) return { feed, why: "memory" };
    }
    if (!online()) return { feed: null, why: "offline" };
    if (now() - lastFetch < retry) return { feed: null, why: "retry" };
    lastFetch = now();
    forgetFeeds([game], { overrides, cache });
    const was = signed.get(game.gameId);
    await checkGames([game], options);
    if (source.index && cache.has(indexKey(source.index))) {
      const { list, at } = await loadIndex(source.index, { fetchImpl, timeout, cache, memory }).catch(() => ({ list: null }));
      if (list) keepFeeds(await indexFeeds(list, source.index, at));
    }
    const mem = signed.get(game.gameId);
    const got = mem && mem !== was && mem.key === key ? mem.feed : null;
    return { feed: got && newerVersion(got.version, game.version) ? got : null, why: "fetch" };
  }

  return {
    rememberIndex,
    rememberList,
    newerFor,
    keepFeed,
    get: (id) => read()[id] ?? null,
    get remembering() {
      return remembering;
    },
  };
}

export function fetchChecked(ref, { fetchImpl = globalThis.fetch, onProgress = () => {}, signal = null, timeout = 300000 } = {}) {
  return withTimeout(timeout, signal, async (abort) => {
    let response;
    try {
      response = await fetchImpl(ref.url, { credentials: "omit", referrerPolicy: "no-referrer", signal: abort });
    } catch (error) {
      throw new UpdateError(signal?.aborted ? "cancelled" : "download", { why: error?.name ?? "" });
    }
    if (!response.ok) throw new UpdateError("downloadHttp", { status: response.status });
    const out = new Uint8Array(ref.size);
    let filled = 0;
    const take = (value) => {
      if (filled + value.length > out.length) throw new UpdateError("downloadSize");
      out.set(value, filled);
      filled += value.length;
      onProgress(filled, out.length);
    };
    try {
      if (response.body?.getReader) {
        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          try {
            take(value);
          } catch (error) {
            reader.cancel().catch(() => {});
            throw error;
          }
        }
      } else take(new Uint8Array(await response.arrayBuffer()));
    } catch (error) {
      if (error instanceof UpdateError) throw error;
      throw new UpdateError(signal?.aborted ? "cancelled" : "download", { why: error?.name ?? "" });
    }
    if (filled !== out.length) throw new UpdateError("downloadSize");
    if ((await sha256Hex(out)) !== ref.sha256) throw new UpdateError("downloadHash");
    return out;
  });
}

export async function romPlace(bytes) {
  const toc = await readTocFrom(bytes);
  if (!toc) return null;
  const entry = toc.entries.find((e) => e.kind === KIND.rom);
  if (!entry) return null;
  return { start: entry.start, end: entry.end, payload: bytes.subarray(entry.start, entry.end) };
}

export async function expandedSource(source, { rom = true, code = false } = {}) {
  const parts = [source];
  const splits = [];
  let total = source.length;
  const add = (bytes) => {
    splits.push(total);
    parts.push(bytes);
    total += bytes.length;
  };
  let codeAdded = false;
  if (code) {
    const entry = await packedCodeEntry(source);
    if (entry) {
      add(await unpackCode(source.subarray(entry.start, entry.end), entry));
      codeAdded = true;
    }
  }
  let expanded = false;
  if (rom) {
    const place = await romPlace(source);
    if (place && place.payload[7] === 1) {
      add((await unpackRom(place.payload)).rom);
      expanded = true;
    }
  }
  return { bytes: parts.length > 1 ? concat(parts) : source, expanded, code: codeAdded, splits };
}

export function readDeltaHead(delta) {
  const bad = (why) => new UpdateError("deltaBad", { why });
  if (delta.length < DELTA_HEAD || String.fromCharCode(...delta.subarray(0, 4)) !== DELTA_MAGIC) throw bad("magic");
  if (delta[6] !== DELTA_VERSION) throw new UpdateError("deltaVersion", { version: delta[6] });
  const headLen = u16(delta, 4);
  const metaLen = u16(delta, 70);
  if (headLen !== DELTA_HEAD + metaLen || headLen > delta.length) throw bad("head");
  const head = {
    headLen,
    flags: delta[7],
    sourceSize: u32(delta, 8),
    targetSize: u32(delta, 12),
    sourceSha1: hexOf(delta.subarray(16, 36)),
    targetSha1: hexOf(delta.subarray(36, 56)),
    bodyLen: u32(delta, 56),
    bodyRaw: u32(delta, 60),
    prefixLen: u32(delta, 64),
    romLevel: delta[68],
    romMethod: delta[69],
    meta: {},
  };
  if (headLen + head.bodyLen !== delta.length) throw bad("size");
  if (head.flags & ~(DELTA_EXPANDED | DELTA_REBUILT | DELTA_CODE | DELTA_COREREF)) throw new UpdateError("deltaVersion", { flags: head.flags });
  try {
    head.meta = metaLen ? JSON.parse(fromUtf8.decode(delta.subarray(DELTA_HEAD, headLen))) : {};
  } catch {
    throw bad("meta");
  }
  return head;
}

export function writeDelta({ flags, source, target, sourceSha1, targetSha1, bps, prefixLen = 0, romLevel = 0, romMethod = 0, meta = {}, level = 9 }) {
  const metaBytes = utf8.encode(JSON.stringify(meta));
  const body = deflate(bps, { level });
  const head = new Uint8Array(DELTA_HEAD + metaBytes.length);
  for (let i = 0; i < 4; i++) head[i] = DELTA_MAGIC.charCodeAt(i);
  putU16(head, 4, head.length);
  head[6] = DELTA_VERSION;
  head[7] = flags;
  putU32(head, 8, source);
  putU32(head, 12, target);
  head.set(sourceSha1, 16);
  head.set(targetSha1, 36);
  putU32(head, 56, body.length);
  putU32(head, 60, bps.length);
  putU32(head, 64, prefixLen);
  head[68] = romLevel;
  head[69] = romMethod;
  putU16(head, 70, metaBytes.length);
  head.set(metaBytes, DELTA_HEAD);
  return concat([head, body]);
}

export async function applyDelta(source, delta, { onProgress = () => {} } = {}) {
  const head = readDeltaHead(delta);
  onProgress("check", 0);
  if (source.length !== head.sourceSize || (await sha1Hex(source)) !== head.sourceSha1) throw new UpdateError("deltaSource");
  let base;
  try {
    base = await expandedSource(source, { rom: Boolean(head.flags & DELTA_EXPANDED), code: Boolean(head.flags & DELTA_CODE) });
  } catch {
    throw new UpdateError("deltaSource");
  }
  if (Boolean(head.flags & DELTA_EXPANDED) !== base.expanded) throw new UpdateError("deltaSource");
  onProgress("check", 1);
  let bps;
  try {
    bps = inflate(delta.subarray(head.headLen));
  } catch {
    throw new UpdateError("deltaBad", { why: "inflate" });
  }
  if (!bps || bps.length !== head.bodyRaw) throw new UpdateError("deltaBad", { why: "inflate" });
  let out;
  try {
    out = bpsApply(base.bytes, bps, (fraction) => onProgress("patch", fraction));
  } catch {
    throw new UpdateError("deltaBad", { why: "bps" });
  }
  onProgress("patch", 1);
  let packed = false;
  if (head.flags & DELTA_REBUILT && head.flags & DELTA_CODE && head.romMethod !== 0 && head.prefixLen <= out.length) {
    const rom = out.subarray(head.prefixLen);
    const bad = romError(rom);
    if (bad) throw bad;
    let entry;
    try {
      entry = await packedCodeEntry(out);
    } catch {
      throw new UpdateError("deltaResult");
    }
    if (entry && entry.start + entry.size <= head.prefixLen) {
      onProgress("pack", 0);
      const code = { at: entry.start, size: entry.size, packed: entry.end - entry.start, level: CODE_LEVEL };
      let parts;
      try {
        parts = await packParts({ bytes: out, code, rom, level: head.romLevel || 9, share: entry.size / (entry.size + rom.length), onProgress: (fraction) => onProgress("pack", fraction) });
      } catch {
        throw new UpdateError("deltaResult");
      }
      out = concat([out.subarray(0, code.at), parts.stored, out.subarray(code.at + code.size, head.prefixLen), parts.payload]);
      packed = true;
      onProgress("pack", 1);
    }
  }
  if (!packed && head.flags & DELTA_REBUILT) {
    if (head.prefixLen > out.length) throw new UpdateError("deltaBad", { why: "prefix" });
    const rom = out.subarray(head.prefixLen);
    const payload = romPayloadFrom(rom, await sha1Bytes(rom), { store: head.romMethod === 0, level: head.romLevel || 9 });
    out = concat([out.subarray(0, head.prefixLen), payload]);
  }
  if (!packed && head.flags & DELTA_CODE) {
    onProgress("pack", 0);
    try {
      out = await repackForm(out, { onProgress: (fraction) => onProgress("pack", fraction) });
    } catch {
      throw new UpdateError("deltaResult");
    }
    onProgress("pack", 1);
  }
  onProgress("verify", 0.5);
  if (out.length !== head.targetSize || (await sha1Hex(out)) !== head.targetSha1) throw new UpdateError("deltaResult");
  onProgress("verify", 1);
  return out;
}

export const GAUGE = Object.freeze({ download: 0.8, built: 0.99 });
export const DELTA_SPANS = Object.freeze({ check: [0, 0.25], patch: [0.25, 0.6], pack: [0.6, 0.8], verify: [0.8, 0.9] });
export const BUILD_SPANS = Object.freeze({ check: [0, 0.1], patch: [0.1, 0.4], verify: [0.4, 0.55], pack: [0.55, 1] });

export function spanOf(spans, stage, fraction) {
  const span = spans[stage];
  if (!span) return 0;
  const value = Math.min(1, Math.max(0, Number(fraction) || 0));
  return span[0] + (span[1] - span[0]) * value;
}

export function buildGauge(stage, fraction) {
  return GAUGE.download + (GAUGE.built - GAUGE.download) * spanOf(BUILD_SPANS, stage, fraction);
}

export async function runSteps(source, plan, feed, { fetchImpl = globalThis.fetch, onProgress = () => {}, signal = null, apply = applyDelta } = {}) {
  const steps = plan.steps;
  const total = Math.max(1, steps.reduce((sum, step) => sum + step.patch.size, 0));
  const patches = [];
  let got = 0;
  for (const step of steps) {
    patches.push(await fetchChecked(step.patch, { fetchImpl, signal, onProgress: (filled) => onProgress((GAUGE.download * (got + filled)) / total, "download") }));
    got += step.patch.size;
    if (signal?.aborted) throw new UpdateError("cancelled");
  }
  const share = (GAUGE.built - GAUGE.download) / Math.max(1, steps.length);
  let bytes = source;
  let sha1 = steps.length ? "" : await sha1Hex(bytes);
  for (const [index, step] of steps.entries()) {
    const at = GAUGE.download + share * index;
    bytes = await apply(bytes, patches[index], { onProgress: (stage, fraction) => onProgress(at + share * spanOf(DELTA_SPANS, stage, fraction), "apply") });
    patches[index] = null;
    sha1 = await sha1Hex(bytes);
    if (sha1 !== step.to) throw new UpdateError("deltaResult");
    onProgress(at + share, "apply");
  }
  if (bytes.length !== feed.wgba.size || sha1 !== feed.wgba.sha1) throw new UpdateError("deltaResult");
  return bytes;
}
