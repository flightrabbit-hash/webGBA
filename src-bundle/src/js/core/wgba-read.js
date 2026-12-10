// 앱(exe·웹)이 .wgba 를 열 때 쓰는 읽기 — 목차(webgba.toc)가 있으면 설명서·롬팩 그림·code·롬 조각을 꺼낸다.
// 목차가 없는 옛 .wgba·.wasm 은 null(지금처럼 파일 전체를 컴파일하고 webgba.rom 구획을 찾는다).
// code 조각만 컴파일하므로 롬·그림이 wasm 엔진 메모리에 올라가지 않는다. 묶인 code(규격 1.1)는 여기서 풀어 둔다(내장
// DecompressionStream, 없으면 pako — 푼 결과는 wasm 머리를 붙인 버퍼라 compileCode 가 다시 복사하지 않음). 조각마다 목차의 SHA-256 을 확인한다
// (롬팩 그림은 망가져도 그 그림만 빼고 연다 — 규격 6장). 문장은 t() 키를 코드에 그대로 적는다(i18n-keys 검사).
import { t } from "../shell/i18n.js";
import { androidOf, buildId, CART_PARTS, cartScale, CATEGORY_RE, checkManifest, codeWasm, FLAG_REQUIRED, GAME_GROUPS, imageHead, isCodeKind, isMobile, KIND, KIND_NAME, LIMITS, NEEDS, parseAspect, ratioOf, readCoreRef, readTocFrom, romHeader, sha256Hex, shownTitle, unpackChunk, unpackCode, WgbaError } from "./wgba-format.js";
import { pickText } from "./lang-text.js";

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** 이 호스트가 지금 해 줄 수 있는 needs. */
export const HOST_HAS = Object.freeze({ pointer: true, state: true, keyboard: true, net: true });

/**
 * 파일 전체 바이트 → { toc, manifest, build, code, romPayload, romSha1, images } 또는 null(목차 없음).
 * code·romPayload 는 bytes 의 subarray(복사 없음). images = { label|front|spine: { bytes, format, width, height, scale } }.
 * 망가졌거나 새 규격이면 WgbaError(code "newer" = 새 webGBA 필요).
 * 공용 코어 참조(규격 1.2)면 code = null · coreRef = { sha256, size, name } — 쓰기 전에 core-cache.js 의 fillCore 로 채운다.
 * codeSha256 = code 의 SHA-256(코어 캐시 키 — 담긴 code 를 캐시에 넣을 때).
 * verifyContent: false = 묶인 code 를 푼 뒤 목차의 푼 내용 SHA-256 과 맞춰 보지 않음(게임 켜기 — 묶인 바이트 SHA-256 · zlib 검사합 · 푼 크기는
 * 그대로 확인). script 는 codeSha256 이 코어 캐시 키라 늘 맞춰 본다. 건너뛰었으면 contentUnchecked = true → 게임이 돈 뒤 checkContentLater.
 */
export async function readWgba(bytes, { verifyContent = true } = {}) {
  const toc = await readTocFrom(bytes);
  if (!toc) return null;
  if (toc.fileLen !== bytes.length) throw new WgbaError(`목차의 파일 길이 ${toc.fileLen} ≠ 실제 ${bytes.length}`, "length");
  for (const e of toc.entries) {
    if (e.end < e.start || e.end > bytes.length) throw new WgbaError(`조각 ${e.name} 이 파일 밖입니다`, "range");
    if (!(e.kind in KIND_NAME) && e.flags & FLAG_REQUIRED) throw new WgbaError(`모르는 필수 조각 종류 ${e.kind}`, "newer");
  }
  const entry = (name) => toc.entries.find((e) => e.name === name) ?? null;
  const stored = async (e) => {
    const part = bytes.subarray(e.start, e.end);
    if ((await sha256Hex(part)) !== e.sha256) throw new WgbaError(`조각 ${e.name} 의 SHA-256 이 다릅니다`, "hash");
    return part;
  };
  const me = entry("manifest");
  if (!me) throw new WgbaError("설명서 조각이 없습니다", "manifest");
  if (me.size > LIMITS.manifest) throw new WgbaError("설명서가 64KB 를 넘습니다", "manifest");
  let manifest;
  try {
    manifest = JSON.parse(utf8.decode(unpackChunk(await stored(me), me)));
  } catch (error) {
    if (error instanceof WgbaError) throw error;
    throw new WgbaError(`설명서 JSON: ${error.message}`, "manifest");
  }
  if (Number.isInteger(manifest?.wgba) && manifest.wgba > 1) throw new WgbaError(`설명서 규격 ${manifest.wgba}`, "newer");
  const unknownNeeds = (Array.isArray(manifest?.needs) ? manifest.needs : []).filter((need) => !NEEDS.includes(need));
  if (unknownNeeds.length) throw new WgbaError(`needs ${unknownNeeds.join(", ")}`, "newer");
  const errors = [];
  checkManifest(manifest, errors, []);
  if (errors.length) throw new WgbaError(errors[0], "manifest");
  const ce = entry("code");
  if (!ce || !isCodeKind(ce.kind)) throw new WgbaError("조각 code 가 없습니다", "code");
  const coreRef = ce.kind === KIND.coreRef ? readCoreRef(await stored(ce), ce) : null;
  const contentUnchecked = ce.kind === KIND.packedCode && !verifyContent && manifest.runtime !== "script";
  const code = coreRef ? null : ce.kind === KIND.packedCode ? await unpackCode(await stored(ce), ce, { verify: !contentUnchecked }) : await stored(ce);
  const codeSha256 = coreRef ? coreRef.sha256 : ce.kind === KIND.packedCode ? ce.content : ce.sha256;
  const re = entry("rom");
  let romPayload = null;
  let romSha1 = "";
  if (re) {
    romPayload = await stored(re);
    romSha1 = romHeader(romPayload).sha1;
  }
  const images = {};
  for (const [part, info] of Object.entries(CART_PARTS)) {
    const e = entry(info.chunk);
    if (!e || e.size > LIMITS.cart) continue;
    try {
      const data = unpackChunk(await stored(e), e);
      const head = imageHead(data);
      const scale = head?.lossless ? cartScale(part, head.width, head.height) : 0;
      if (scale) images[part] = { bytes: data, format: head.format, width: head.width, height: head.height, scale };
    } catch {
      // 그 그림만 기본 모양
    }
  }
  // ② 자체 JS: 조각 js(풀어서, 규격 1 은 이름이 늘 "js" — entry.js 의 다른 값은 check 가 경고), 데이터 조각은 게임이 부를 때(chunk) 확인·풀기
  let js = null;
  if (manifest.runtime === "script") {
    const je = entry("js");
    if (!je || je.kind !== KIND.js) throw new WgbaError("조각 js 가 없습니다", "code");
    js = unpackChunk(await stored(je), je);
  }
  const chunk = async (name) => {
    const e = entry(name);
    if (!e || e.kind !== KIND.data) throw new WgbaError(`데이터 조각 ${name} 이 없습니다`, "data");
    return unpackChunk(await stored(e), e);
  };
  return { toc, manifest, build: await buildId(toc), code, coreRef, codeSha256, romPayload, romSha1, images, js, chunk, contentUnchecked };
}

/**
 * verifyContent: false 로 읽은 묶인 code(contentUnchecked)의 푼 내용 SHA-256 을 나중에(게임이 돈 뒤) 맞춰 봄.
 * null = 맞음 · 맞춰 볼 것 없음. 틀리면 { build } = 실제 code 로 셈한 빌드 id(목차의 틀린 값 대신 멀티 exact · 같은 빌드 판단에 씀).
 */
export async function checkContentLater(wgba, { idle = idleSlot, worker = sha256Worker } = {}) {
  const ce = wgba?.contentUnchecked ? wgba.toc.entries.find((e) => e.name === "code") : null;
  if (!ce || !wgba.code) return null;
  // 워커(다른 스레드 · 내장 digest)가 먼저 — 게임 프레임과 CPU 를 나누지 않음. 못 쓰면 본 스레드에서 한가한 틈마다 나눠 셈.
  const done = worker ? await worker(wgba.code) : null;
  if (done?.bytes) wgba.code = done.bytes;
  const actual = done?.hex ?? (await sha256Idle(wgba.code, { idle }));
  if (actual === ce.content) return null;
  return { build: await buildId({ ...wgba.toc, entries: wgba.toc.entries.map((e) => (e === ce ? { ...e, content: actual } : e)) }) };
}

/**
 * bytes 의 SHA-256 을 워커(hash-worker.js)에서: 버퍼를 넘기고(전송 · 복사 없음 — 그동안 bytes 는 비어 보임) 끝나면 되돌려 받음.
 * { hex, bytes }(bytes = 되돌려 받은 새 보기) · { hex: null, bytes }(워커 안 digest 실패 → 부른 쪽이 나눠 셈) ·
 * null(워커 없음 · 막힘 · 워커에 crypto.subtle 없음 · ready 가 wait 안에 안 옴 — 버퍼는 넘기지 않았음).
 * 넘긴 뒤 워커가 죽거나 limit 안에 안 끝나면 버퍼를 잃으므로 거부(부른 쪽은 「확인 실패」 기록).
 */
export function sha256Worker(bytes, { url = new URL("./hash-worker.js", import.meta.url), make = typeof globalThis.Worker === "function" ? (u) => new Worker(u) : null, wait = 5000, limit = 120000 } = {}) {
  if (!make) return Promise.resolve(null);
  const offset = bytes.byteOffset; // 넘기면 bytes 가 비므로 미리
  const length = bytes.byteLength;
  return new Promise((resolve, reject) => {
    let worker = null;
    let sent = false;
    let timer = 0;
    const end = (fn, value) => {
      clearTimeout(timer);
      worker?.terminate();
      fn(value);
    };
    try {
      worker = make(url);
    } catch {
      return resolve(null);
    }
    timer = setTimeout(() => end(resolve, null), wait); // ready 기다림(넘기면 limit 타이머로 바뀜)
    worker.onerror = (event) => {
      event?.preventDefault?.();
      if (sent) end(reject, new Error(`해시 워커 오류: ${event?.message ?? ""}`));
      else end(resolve, null);
    };
    worker.onmessage = ({ data }) => {
      if (!sent && data?.ready) {
        if (!data.subtle) return end(resolve, null);
        try {
          worker.postMessage({ buffer: bytes.buffer, offset, length }, [bytes.buffer]);
        } catch {
          return end(resolve, null);
        }
        sent = true;
        clearTimeout(timer);
        timer = setTimeout(() => end(reject, new Error(`해시 워커가 ${limit / 1000}초 안에 끝나지 않음`)), limit);
        return;
      }
      if (!sent) return;
      const back = data?.buffer ? new Uint8Array(data.buffer, offset, length) : null;
      if (!back) return end(reject, new Error(`해시 워커가 버퍼를 돌려주지 않음: ${data?.error ?? ""}`));
      end(resolve, { hex: typeof data.hex === "string" ? data.hex : null, bytes: back });
    };
  });
}

/** 한가한 틈 하나: requestIdleCallback 의 deadline(200ms 안에 틈이 없으면 남은 시간 0 으로 불림 → 64KB 한 조각만), 없으면(iOS Safari · node) 다음 작업 차례에 4ms 짜리. */
const idleSlot = () =>
  new Promise((resolve) => {
    if (typeof globalThis.requestIdleCallback === "function") globalThis.requestIdleCallback(resolve, { timeout: 200 });
    else
      setTimeout(() => {
        const t0 = performance.now();
        resolve({ timeRemaining: () => Math.max(0, 4 - (performance.now() - t0)) });
      }, 0);
  });

/** 게임이 자리 잡은 뒤(delay) work 실행 — work 안에서 워커(sha256Worker), 못 쓰면 sha256Idle 이 한가한 틈마다 조금씩. */
export const afterIdle = (work, { delay = 1500 } = {}) => new Promise((resolve, reject) => setTimeout(() => Promise.resolve().then(work).then(resolve, reject), delay));

// 워커를 못 쓸 때: SHA-256(FIPS 180-4) 을 64KB 씩 한가한 틈 안에서 — 본 스레드 crypto.subtle.digest 는 76MB 를 한 번에 돌려 x6 에서 0.5초 화면이 멈춤.
const SHA_K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

class Sha256 {
  constructor() {
    this.h = new Int32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    this.w = new Int32Array(64);
    this.tail = new Uint8Array(64);
    this.tailLen = 0;
    this.total = 0;
  }

  block(m, o) {
    const w = this.w;
    const H = this.h;
    for (let i = 0; i < 16; i++, o += 4) w[i] = (m[o] << 24) | (m[o + 1] << 16) | (m[o + 2] << 8) | m[o + 3];
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15];
      const y = w[i - 2];
      w[i] = (w[i - 16] + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + w[i - 7] + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10))) | 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + SHA_K[i] + w[i]) | 0;
      const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    H[0] = (H[0] + a) | 0;
    H[1] = (H[1] + b) | 0;
    H[2] = (H[2] + c) | 0;
    H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0;
    H[5] = (H[5] + f) | 0;
    H[6] = (H[6] + g) | 0;
    H[7] = (H[7] + h) | 0;
  }

  update(m, start, end) {
    this.total += end - start;
    let p = start;
    if (this.tailLen) {
      const n = Math.min(64 - this.tailLen, end - p);
      this.tail.set(m.subarray(p, p + n), this.tailLen);
      this.tailLen += n;
      p += n;
      if (this.tailLen < 64) return;
      this.block(this.tail, 0);
      this.tailLen = 0;
    }
    for (; p + 64 <= end; p += 64) this.block(m, p);
    if (p < end) {
      this.tail.set(m.subarray(p, end), 0);
      this.tailLen = end - p;
    }
  }

  hex() {
    const bits = this.total * 8;
    const pad = new Uint8Array(((this.tailLen + 9 + 63) >> 6) << 6);
    pad.set(this.tail.subarray(0, this.tailLen));
    pad[this.tailLen] = 0x80;
    const view = new DataView(pad.buffer);
    view.setUint32(pad.length - 8, Math.floor(bits / 0x100000000));
    view.setUint32(pad.length - 4, bits % 0x100000000);
    for (let o = 0; o < pad.length; o += 64) this.block(pad, o);
    return Array.from(this.h, (x) => (x >>> 0).toString(16).padStart(8, "0")).join("");
  }
}

/** bytes 의 SHA-256(hex) — idle() 이 주는 틈(deadline)마다 남은 시간 안에서 64KB 씩, 틈이 없어도(timeout) 한 조각은 진행. */
export async function sha256Idle(bytes, { idle = idleSlot, slice = 0x10000 } = {}) {
  const sha = new Sha256();
  let at = 0;
  while (at < bytes.length) {
    const deadline = await idle();
    do {
      const end = Math.min(at + slice, bytes.length);
      sha.update(bytes, at, end);
      at = end;
    } while (at < bytes.length && deadline.timeRemaining() > 2);
  }
  return sha.hex();
}

/** code 조각 → 컴파일한 모듈(wasm 머리를 붙여서). 공용 코어 참조(code 없음)는 script 런타임만 — bootScript 가 채운다. */
export const compileCode = async (code) => {
  if (!code) throw new WgbaError(t("wgba.coreBad"), "coreRef");
  return WebAssembly.compile(codeWasm(code));
};

export { pickText };

/** 이 webGBA 가 아직 못 여는 게임이면 그 까닭 { code, … }, 열 수 있으면 null. ② 자체 JS·240×160 이 아닌 화면도 연다(S4). */
export function supportProblem(manifest, has = HOST_HAS) {
  const missing = (manifest.needs ?? []).filter((need) => !has[need]);
  if (missing.length) return { code: "needs", list: missing };
  return null;
}

export function problemText(problem) {
  return t("wgba.noNeeds", { list: problem.list.map((need) => (need === "net" ? t("wgba.need.net") : need)).join(", ") });
}

/** 설명서 화면 크기 { width, height, integer, aspect, stretch } — 없으면 GBA 240×160, scale "integer" 면 정수 배율 권장. */
export function screenOf(manifest) {
  const s = manifest?.screen ?? {};
  const width = s.width ?? 240;
  const height = s.height ?? 160;
  const own = ratioOf(width, height);
  const aspect = parseAspect(manifest?.display?.aspect) ?? own;
  return { width, height, integer: s.scale === "integer", aspect, stretch: aspect[0] !== own[0] || aspect[1] !== own[1] };
}

/** readWgba 의 오류 → 보일 문장. */
export function wgbaErrorText(error) {
  const code = error?.code ?? "";
  if (code === "newer") return t("wgba.newer");
  if (code === "coreNet") return t("wgba.coreNet");
  if (code === "coreRef" || code === "coreBad") return t("wgba.coreBad");
  if (code === "manifest") return t("wgba.badManifest", { why: error.message });
  if (code === "rom") return t("wgba.badRom");
  return t("wgba.damaged");
}

/** 설명서 → 앱이 게임 항목에 둘 값(라이브러리·정보 화면). 그림 바이트는 따로. */
export function gameInfo(wgba) {
  const m = wgba.manifest;
  const cart = {};
  if (m.cart?.color) cart.color = m.cart.color;
  for (const [part, image] of Object.entries(wgba.images)) {
    cart[part] = { format: image.format, width: image.width, height: image.height, scale: image.scale };
    if (part === "front" && Array.isArray(m.cart?.front?.labelAt)) cart.front.labelAt = m.cart.front.labelAt;
    if (part === "spine" && Array.isArray(m.cart?.spine?.textArea)) cart.spine.textArea = m.cart.spine.textArea;
  }
  return {
    gameId: m.id,
    version: m.version,
    build: wgba.build,
    title: shownTitle(m.name, m),
    shortName: m.shortName ? shownTitle(m.shortName, m) : "",
    mobile: isMobile(m),
    ...(GAME_GROUPS.includes(m.group) ? { group: m.group, category: typeof m.category === "string" && CATEGORY_RE.test(m.category) ? m.category : "" } : {}),
    android: androidOf(m),
    author: typeof m.author === "string" ? m.author : "",
    romSha1: wgba.romSha1,
    cart,
    update: m.update && typeof m.update === "object" ? { feed: String(m.update.feed ?? ""), key: String(m.update.key ?? "") } : null,
  };
}

/** 정보 화면 한 줄: "포켓몬 Rapid 1.2.0" */
export const titleLine = (info, lang) => `${pickText(info.title, lang)} ${info.version}`.trim();
