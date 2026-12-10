import { deflate, Deflate } from "../vendor/pako.js";

export const ROM_SECTION = "webgba.rom";
export const ROM_MAGIC = "WGRM";
export const ROM_HEADER = 36;
export const ROM_VERSION = 1;
export const ROM_STORE = 0;
export const ROM_ZLIB = 1;
export const MAX_ROM = 0x02000000;
export const MAX_ROM_PAYLOAD = 0x20000000;
export const PACK_LEVEL = 9;
export const CODE_LEVEL = 6;
export const PATCH_MAGIC = "WGBP";
export const PATCH_HEADER = 16;
export const PATCH_VERSION = 1;
export const PATCH_VERSION_CODE = 2;
export const GBA_ROM_SIZE = 0x01000000;

export class WgbpError extends Error {
  constructor(code, params = {}) {
    super(`${code}${Object.keys(params).length ? ` ${JSON.stringify(params)}` : ""}`);
    this.name = "WgbpError";
    this.code = code;
    this.params = params;
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes, start = 0, end = bytes.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function crc32Step(c, bytes, start = 0, end = bytes.length) {
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return c;
}

const hexOf = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export async function sha1Bytes(bytes) {
  return new Uint8Array(await globalThis.crypto.subtle.digest("SHA-1", bytes));
}

export async function sha1Hex(bytes) {
  return hexOf(await sha1Bytes(bytes));
}

const ascii = (bytes, at, length) => String.fromCharCode(...bytes.subarray(at, at + length));
const u16 = (bytes, at) => bytes[at] | (bytes[at + 1] << 8);
const u32 = (bytes, at) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;

function putU32(bytes, at, value) {
  bytes[at] = value & 0xff;
  bytes[at + 1] = (value >>> 8) & 0xff;
  bytes[at + 2] = (value >>> 16) & 0xff;
  bytes[at + 3] = (value >>> 24) & 0xff;
}

export function concat(parts) {
  let size = 0;
  for (const part of parts) size += part.length;
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export function leb(value) {
  const out = [];
  let n = value;
  do {
    let byte = n % 128;
    n = Math.floor(n / 128);
    if (n) byte |= 0x80;
    out.push(byte);
  } while (n);
  return Uint8Array.from(out);
}

export function customSection(name, payload) {
  const label = new TextEncoder().encode(name);
  const body = concat([leb(label.length), label, payload]);
  return concat([Uint8Array.of(0), leb(body.length), body]);
}

const PACK_STEP = 0x40000;

function deflateSteps(rom, level, onProgress) {
  const deflator = new Deflate({ level });
  for (let at = 0; at < rom.length; at += PACK_STEP) {
    const end = Math.min(rom.length, at + PACK_STEP);
    deflator.push(rom.subarray(at, end), end === rom.length);
    if (deflator.err) throw new Error(deflator.msg || "deflate");
    onProgress(end / rom.length);
  }
  return deflator.result;
}

export function deflateBytes(bytes, { level = PACK_LEVEL, onProgress = null } = {}) {
  return onProgress ? deflateSteps(bytes, level, onProgress) : deflate(bytes, { level });
}

const READY_MS = 3000;

export function startDeflate(bytes, { level = PACK_LEVEL, onProgress = null } = {}) {
  let worker = null;
  let wait = 0;
  const stop = () => {
    clearTimeout(wait);
    worker?.terminate();
    worker = null;
  };
  const here = () => {
    stop();
    return deflateBytes(bytes, { level, onProgress });
  };
  const now = () => ({ ready: Promise.resolve(), done: Promise.resolve().then(here), stop });
  if (typeof Worker !== "function") return now();
  try {
    worker = new Worker(new URL("./deflate-worker.js", import.meta.url), { type: "module" });
  } catch {
    worker = null;
    return now();
  }
  let markReady;
  const ready = new Promise((resolve) => (markReady = resolve));
  wait = setTimeout(() => markReady(), READY_MS);
  const done = new Promise((resolve, reject) => {
    const fallback = () => {
      markReady();
      try {
        resolve(here());
      } catch (error) {
        reject(error);
      }
    };
    worker.onmessage = (event) => {
      const message = event.data ?? {};
      if (message.type === "ready") return void (clearTimeout(wait), markReady());
      if (message.type === "progress") return void onProgress?.(message.fraction);
      clearTimeout(wait);
      markReady();
      stop();
      if (message.type === "done") resolve(new Uint8Array(message.bytes, message.offset, message.length));
      else fallback();
    };
    worker.onerror = (event) => {
      event?.preventDefault?.();
      clearTimeout(wait);
      fallback();
    };
    const copy = bytes.slice();
    worker.postMessage({ bytes: copy.buffer, level, progress: Boolean(onProgress) }, [copy.buffer]);
  });
  return { ready, done, stop };
}

function codeOk(bytes, { at, size, packed }) {
  if (!Number.isInteger(at) || !Number.isInteger(size) || !Number.isInteger(packed) || at < 0 || size < 1 || at + size > bytes.length) throw new WgbpError("patchCorrupt", { why: "code" });
}

export function packCodeAt(bytes, { at, size, packed, level = CODE_LEVEL }, onProgress = null) {
  codeOk(bytes, { at, size, packed });
  const stored = deflateBytes(bytes.subarray(at, at + size), { level, onProgress });
  if (stored.length !== packed) throw new WgbpError("resultMismatch", { what: "code" });
  return concat([bytes.subarray(0, at), stored, bytes.subarray(at + size)]);
}

export function romError(rom, max = MAX_ROM_PAYLOAD) {
  if (!rom.length) return new WgbpError("romEmpty");
  if (rom.length > max) return new WgbpError("romTooBig", { size: rom.length });
  return null;
}

export async function packParts({ bytes = null, code = null, rom, store = false, level = PACK_LEVEL, max = MAX_ROM_PAYLOAD, share = 0, onProgress = null }) {
  if (code) codeOk(bytes, code);
  const romBad = romError(rom, max);
  let codePart = 0;
  let romPart = 0;
  const report = onProgress ? () => onProgress(share * codePart + (1 - share) * romPart) : null;
  const task = romBad || store ? null : startDeflate(rom, { level, onProgress: report && ((value) => ((romPart = value), report())) });
  let stored = null;
  try {
    if (code) {
      await task?.ready;
      stored = deflateBytes(bytes.subarray(code.at, code.at + code.size), { level: code.level === undefined ? CODE_LEVEL : code.level, onProgress: report && ((value) => ((codePart = value), report())) });
      if (stored.length !== code.packed) throw new WgbpError("resultMismatch", { what: "code" });
    }
    if (romBad) throw romBad;
  } catch (error) {
    task?.stop();
    throw error;
  }
  let sha1;
  try {
    sha1 = await sha1Bytes(rom);
  } catch (error) {
    task?.stop();
    throw error;
  }
  const data = task ? await task.done : null;
  return { stored, payload: romPayloadFrom(rom, sha1, { store, level, max, data }) };
}

export function romPayloadFrom(rom, sha1, { store = false, level = PACK_LEVEL, onProgress = null, max = MAX_ROM_PAYLOAD, data: packedData = null } = {}) {
  const bad = romError(rom, max);
  if (bad) throw bad;
  const data = store ? rom : packedData ?? (onProgress ? deflateSteps(rom, level, onProgress) : deflate(rom, { level }));
  const head = new Uint8Array(ROM_HEADER);
  for (let i = 0; i < 4; i++) head[i] = ROM_MAGIC.charCodeAt(i);
  head[4] = ROM_HEADER & 0xff;
  head[5] = ROM_HEADER >> 8;
  head[6] = ROM_VERSION;
  head[7] = store ? ROM_STORE : ROM_ZLIB;
  putU32(head, 8, rom.length);
  putU32(head, 12, data.length);
  head.set(sha1.subarray(0, 20), 16);
  return concat([head, data]);
}

export async function romPayload(rom, options = {}) {
  return romPayloadFrom(rom, await sha1Bytes(rom), options);
}

export async function packWgba(wasm, rom, options = {}) {
  return concat([wasm, customSection(ROM_SECTION, await romPayload(rom, { max: MAX_ROM_PAYLOAD, ...options }))]);
}

export function readPatch(bytes) {
  if (bytes.length < PATCH_HEADER || ascii(bytes, 0, 4) !== PATCH_MAGIC) throw new WgbpError("notPatch");
  const headerSize = u16(bytes, 4);
  const version = bytes[6];
  if (version !== PATCH_VERSION && version !== PATCH_VERSION_CODE) throw new WgbpError("patchVersion", { version });
  const size = u32(bytes, 8);
  if (headerSize < PATCH_HEADER || headerSize + size > bytes.length) throw new WgbpError("patchCorrupt", { why: "header" });
  const text = bytes.subarray(headerSize, headerSize + size);
  if (crc32(text) !== u32(bytes, 12)) throw new WgbpError("patchCorrupt", { why: "manifest" });
  let manifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(text));
  } catch {
    throw new WgbpError("patchCorrupt", { why: "manifest" });
  }
  if (manifest?.format !== version) throw new WgbpError("patchVersion", { version: manifest?.format });
  for (const need of ["rom", "wasm", "wgba", "refill", "bases"]) if (!manifest[need]) throw new WgbpError("patchCorrupt", { why: "manifest" });
  if (version === PATCH_VERSION_CODE && manifest.code?.method !== "zlib") throw new WgbpError("patchVersion", { version: `${version} code ${manifest.code?.method ?? "-"}` });
  return { manifest, blobs: bytes.subarray(headerSize + size) };
}

async function inflate(raw) {
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function readBlob(patch, entry) {
  if (!entry || !(entry.off >= 0) || !(entry.len >= 0) || entry.off + entry.len > patch.blobs.length) throw new WgbpError("patchCorrupt", { why: "range" });
  const raw = patch.blobs.subarray(entry.off, entry.off + entry.len);
  if ((await sha1Hex(raw)) !== entry.sha1) throw new WgbpError("patchCorrupt", { why: "sha1" });
  if (entry.method !== "zlib") return raw.slice();
  let out;
  try {
    out = await inflate(raw);
  } catch {
    throw new WgbpError("patchCorrupt", { why: "inflate" });
  }
  if (out.length !== entry.size) throw new WgbpError("patchCorrupt", { why: "size" });
  return out;
}

function readNumber(bytes, pos) {
  let data = 0;
  let shift = 1;
  for (;;) {
    if (pos.i >= bytes.length) throw new WgbpError("patchCorrupt", { why: "bps" });
    const x = bytes[pos.i++];
    data += (x & 0x7f) * shift;
    if (x & 0x80) return data;
    shift *= 128;
    data += shift;
  }
}

const BPS_STEP = 0x100000;

export function bpsApply(source, patch, onProgress = null) {
  const bad = () => new WgbpError("patchCorrupt", { why: "bps" });
  if (patch.length < 19 || ascii(patch, 0, 4) !== "BPS1") throw bad();
  const end = patch.length - 12;
  if (crc32(patch, 0, patch.length - 4) !== u32(patch, patch.length - 4)) throw bad();
  const pos = { i: 4 };
  const sourceSize = readNumber(patch, pos);
  const targetSize = readNumber(patch, pos);
  const metaSize = readNumber(patch, pos);
  pos.i += metaSize;
  if (source.length !== sourceSize || crc32(source) !== u32(patch, end)) throw bad();
  const target = new Uint8Array(targetSize);
  let out = 0;
  let sourceAt = 0;
  let targetAt = 0;
  let report = BPS_STEP;
  while (pos.i < end) {
    const data = readNumber(patch, pos);
    const command = data % 4;
    const length = Math.floor(data / 4) + 1;
    if (out + length > targetSize) throw bad();
    if (command === 0) {
      if (out + length > source.length) throw bad();
      target.set(source.subarray(out, out + length), out);
    } else if (command === 1) {
      if (pos.i + length > end) throw bad();
      target.set(patch.subarray(pos.i, pos.i + length), out);
      pos.i += length;
    } else {
      const value = readNumber(patch, pos);
      const offset = (value % 2 ? -1 : 1) * Math.floor(value / 2);
      if (command === 2) {
        sourceAt += offset;
        if (sourceAt < 0 || sourceAt + length > source.length) throw bad();
        target.set(source.subarray(sourceAt, sourceAt + length), out);
        sourceAt += length;
      } else {
        targetAt += offset;
        if (targetAt < 0 || targetAt >= out) throw bad();
        for (let k = 0; k < length; k++) target[out + k] = target[targetAt + k];
        targetAt += length;
      }
    }
    out += length;
    if (onProgress && out >= report) {
      onProgress(out / targetSize);
      report = out + BPS_STEP;
    }
  }
  if (out !== targetSize || crc32(target) !== u32(patch, end + 4)) throw bad();
  return target;
}

export function romInfo(rom) {
  if (rom.length < 0xc0) return { code: "", title: "", revision: 0, gba: false };
  const text = (at, length) => ascii(rom, at, length).replace(/[^\x20-\x7e]/g, "").trim();
  let sum = 0;
  for (let i = 0xa0; i <= 0xbc; i++) sum += rom[i];
  const gba = rom[0xb2] === 0x96 && ((-(sum + 0x19)) & 0xff) === rom[0xbd];
  return { code: text(0xac, 4), title: text(0xa0, 12), revision: rom[0xbc], gba };
}

function sizeVariants(rom) {
  const out = [rom];
  if (rom.length < GBA_ROM_SIZE && rom.length >= 0x100000) {
    const padded = new Uint8Array(GBA_ROM_SIZE).fill(0xff);
    padded.set(rom);
    out.push(padded);
  } else if (rom.length > GBA_ROM_SIZE && rom.subarray(GBA_ROM_SIZE).every((b) => b === 0xff)) {
    out.push(rom.slice(0, GBA_ROM_SIZE));
  }
  return out;
}

export async function findBase(patch, rom) {
  const { manifest } = patch;
  const info = romInfo(rom);
  for (const bytes of sizeVariants(rom)) {
    const sha1 = await sha1Hex(bytes);
    if (sha1 === manifest.rom.sha1) throw new WgbpError("romAlready", { ...info, sha1 });
    const base = manifest.bases.find((item) => item.sha1 === sha1);
    if (base) return { base, bytes, info };
  }
  const sha1 = await sha1Hex(rom);
  const codes = manifest.bases.map((item) => item.code).filter(Boolean);
  if (!info.gba || !/^[A-Z0-9]{4}$/.test(info.code)) throw new WgbpError("romNotGba", { sha1 });
  if (codes.includes(info.code)) throw new WgbpError("romModified", { ...info, sha1 });
  if (codes.some((code) => code.slice(0, 3) === info.code.slice(0, 3))) throw new WgbpError("romOtherLang", { ...info, sha1 });
  throw new WgbpError("romOther", { ...info, sha1 });
}

async function findBaseIn(patch, rom) {
  if (!Array.isArray(rom)) return { ...(await findBase(patch, rom)), entry: "" };
  let first = null;
  for (const choice of rom) {
    try {
      return { ...(await findBase(patch, await choice.read())), entry: choice.name };
    } catch (error) {
      if (!(error instanceof WgbpError)) throw error;
      if (!first) {
        error.params = { ...error.params, entry: choice.name };
        first = error;
      }
    }
  }
  throw first ?? new WgbpError("zipNoRom");
}

export function decodeRefill(table) {
  const ranges = [];
  const pos = { i: 0 };
  const read = () => {
    let value = 0;
    let scale = 1;
    let byte;
    do {
      if (pos.i >= table.length) throw new WgbpError("patchCorrupt", { why: "refill" });
      byte = table[pos.i++];
      value += (byte & 0x7f) * scale;
      scale *= 128;
    } while (byte & 0x80);
    return value;
  };
  let last = 0;
  while (pos.i < table.length) {
    const at = last + read();
    const length = read();
    const from = read();
    ranges.push({ at, length, from });
    last = at + length;
  }
  return ranges;
}

export function encodeRefill(ranges) {
  const parts = [];
  let last = 0;
  for (const range of ranges) {
    parts.push(leb(range.at - last), leb(range.length), leb(range.from));
    last = range.at + range.length;
  }
  return concat(parts);
}

function chainLength(manifest, from) {
  let sha1 = from;
  let links = 0;
  while (sha1 !== manifest.rom.sha1 && links <= manifest.bases.length) {
    const base = manifest.bases.find((item) => item.sha1 === sha1);
    if (!base) break;
    sha1 = base.to;
    links++;
  }
  return Math.max(1, links);
}

export async function buildGame(patch, rom, { onStep = async () => {}, onProgress = () => {} } = {}) {
  const { manifest } = patch;
  await onStep("check");
  onProgress("check", 0);
  const found = await findBaseIn(patch, rom);
  onProgress("check", 1);
  let bytes = found.bytes;
  let sha1 = found.base.sha1;
  let refillRom = sha1 === manifest.refill.from ? bytes : null;
  const links = chainLength(manifest, sha1);
  for (let guard = 0; sha1 !== manifest.rom.sha1; guard++) {
    const base = manifest.bases.find((item) => item.sha1 === sha1);
    if (!base || guard >= manifest.bases.length) throw new WgbpError("patchCorrupt", { why: "chain" });
    await onStep("patch");
    const part = (value) => onProgress("patch", Math.min(1, (guard + value) / links));
    part(0);
    const blob = await readBlob(patch, base.patch);
    part(0.1);
    bytes = bpsApply(bytes, blob, (value) => part(0.1 + value * 0.8));
    sha1 = await sha1Hex(bytes);
    part(1);
    if (sha1 !== base.to) throw new WgbpError("resultMismatch", { what: "rom" });
    if (sha1 === manifest.refill.from) refillRom = bytes;
  }
  if (!refillRom) throw new WgbpError("patchCorrupt", { why: "refill" });
  await onStep("game");
  onProgress("verify", 0);
  const wasm = await readBlob(patch, manifest.wasm.blob);
  onProgress("verify", 0.35);
  if (wasm.length !== manifest.wasm.size) throw new WgbpError("patchCorrupt", { why: "size" });
  for (const range of decodeRefill(await readBlob(patch, manifest.refill.table))) {
    if (range.at + range.length > wasm.length || range.from + range.length > refillRom.length) throw new WgbpError("patchCorrupt", { why: "refill" });
    wasm.set(refillRom.subarray(range.from, range.from + range.length), range.at);
  }
  onProgress("verify", 0.6);
  if ((await sha1Hex(wasm)) !== manifest.wasm.sha1) throw new WgbpError("resultMismatch", { what: "wasm" });
  onProgress("verify", 1);
  await onStep("pack");
  onProgress("pack", 0);
  const code = manifest.format === PATCH_VERSION_CODE ? manifest.code : null;
  const share = code ? code.size / (code.size + bytes.length) : 0;
  const { stored, payload } = await packParts({ bytes: wasm, code, rom: bytes, level: manifest.pack?.level ?? PACK_LEVEL, share, onProgress: (value) => onProgress("pack", value) });
  const packed = code ? concat([wasm.subarray(0, code.at), stored, wasm.subarray(code.at + code.size)]) : wasm;
  const wgba = concat([packed, customSection(ROM_SECTION, payload)]);
  const wgbaSha1 = await sha1Hex(wgba);
  return { wgba, base: found.base, entry: found.entry, sha1: wgbaSha1, same: wgbaSha1 === manifest.wgba.sha1 };
}
