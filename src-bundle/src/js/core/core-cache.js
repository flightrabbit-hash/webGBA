// 공용 코어(.wgba 규격 1.2 coreRef, 설계 43절). code 를 담지 않은 파일은 코어 code SHA-256 으로 캐시(Cache Storage)를 먼저 보고,
// 없으면 공개 R2 cores/<SHA-256>.bin 을 받아 크기 · SHA-256 확인 후 캐시. 코어를 담은 script 파일을 열면 그 code 도 캐시해
// 같은 코어를 가리키는 파일을 오프라인에서도 연다. exe 와 웹이 같은 코드(웹뷰 Cache Storage).
import { FEED_HOST, fetchChecked, UpdateError } from "./wgba-update.js";
import { WgbaError } from "./wgba-format.js";

export const CORE_CACHE = "wgba-core-cache-1";
export const CORE_DIR = "cores";
export const coreUrl = (hash, base = FEED_HOST) => `${base}/${CORE_DIR}/${hash}.bin`;

async function openCache(storage) {
  try {
    return storage ? await storage.open(CORE_CACHE) : null;
  } catch {
    return null;
  }
}

/** 캐시에 있는 코어 code(크기가 맞을 때만), 없으면 null. */
export async function cachedCore(ref, { storage = globalThis.caches, base = FEED_HOST } = {}) {
  const cache = await openCache(storage);
  const hit = cache ? await cache.match(coreUrl(ref.sha256, base)).catch(() => null) : null;
  if (!hit) return null;
  const bytes = new Uint8Array(await hit.arrayBuffer());
  return bytes.length === ref.size ? bytes : null;
}

/**
 * readWgba 결과의 code 가 공용 코어 참조면 채운다(wgba.code · wgba.coreFrom = "cache" | "download"). 담긴 파일은 그대로.
 * 받기 실패 = WgbaError "coreNet"(인터넷), 크기 · SHA-256 이 다름 = "coreBad".
 */
export async function fillCore(wgba, { fetchImpl = globalThis.fetch, storage = globalThis.caches, base = FEED_HOST, onProgress = () => {}, signal = null, log = () => {} } = {}) {
  if (!wgba?.coreRef || wgba.code) return wgba;
  const ref = wgba.coreRef;
  const cached = await cachedCore(ref, { storage, base });
  if (cached) {
    wgba.code = cached;
    wgba.coreFrom = "cache";
    return wgba;
  }
  const url = coreUrl(ref.sha256, base);
  let code;
  try {
    code = await fetchChecked({ url, size: ref.size, sha256: ref.sha256 }, { fetchImpl, onProgress, signal });
  } catch (error) {
    const broken = error instanceof UpdateError && (error.code === "downloadHash" || error.code === "downloadSize");
    throw new WgbaError(`공용 코어 ${ref.sha256.slice(0, 12)} 받기 실패(${error?.code ?? error?.message ?? error})`, broken ? "coreBad" : "coreNet");
  }
  wgba.code = code;
  wgba.coreFrom = "download";
  const cache = await openCache(storage);
  if (!cache) log("warn", "Cache Storage 를 쓸 수 없어 공용 코어를 저장하지 않았습니다(다음에도 받음)");
  else await cache.put(url, new Response(code, { headers: { "content-type": "application/octet-stream" } })).catch((error) => log("warn", `공용 코어 저장 실패: ${error?.message ?? error}`));
  return wgba;
}

/** 코어를 담은 script 파일(1.0 · 1.1)을 열 때 그 code 를 캐시에 둔다(없을 때만). 넣었으면 true. */
export async function rememberCore(wgba, { storage = globalThis.caches, base = FEED_HOST } = {}) {
  if (!wgba?.code || wgba.coreRef || wgba.manifest?.runtime !== "script" || !/^[0-9a-f]{64}$/.test(wgba.codeSha256 ?? "")) return false;
  const cache = await openCache(storage);
  if (!cache) return false;
  const url = coreUrl(wgba.codeSha256, base);
  if (await cache.match(url).catch(() => null)) return false;
  await cache.put(url, new Response(wgba.code, { headers: { "content-type": "application/octet-stream" } }));
  return true;
}
