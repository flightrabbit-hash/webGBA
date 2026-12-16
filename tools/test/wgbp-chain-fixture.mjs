// .wgbp 로 만든 직후 최신까지 잇기 시험 재료(실제 롬 없음 · 저장소 밖 출력). exe 시험(app-wgbp-update.mjs)과 웹 시험(web-wgbp-update.mjs)이 같이 쓴다.
//   const fx = await makeChainFixture(<작업 폴더>)
// 바탕 롬 = 임의 바이트 256KB(실제 롬 아님) → 결과 롬 = 1KB 바꿈. 작은 Web_* 게임(아래 tinyGame, 설명서 · 카트 그림은 hello-webapi)을
// id local.atetris(알려진 id → 목록 경로) 1.0.0 + 결과 롬으로 묶고
// (목차가 롬까지 센 파일 길이를 가지므로 롬을 넣어 묶은 .wgba 를 make-wgbp 에 줌 — 롬 구획을 빼고 다시 붙여 같은 바이트)
// make-wgbp 로 .wgbp(만든 결과 = 1.0.0). 발행 묶음 <작업>/feed/ok = 1.0.0 → 1.1.0 → 1.2.0 단계 패치 둘 + index.json(서명 키는 매번 새로).
// 1.2.0 은 큰 패치가 되게 360KB 임의 구획(받는 중 취소 시험).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { packWgba } from "../../src-bundle/src/js/core/wgba-format.js";
import { buildGame, readPatch } from "../../src-bundle/src/js/core/wgbp.js";
import { buildIndex, feed, publicOf } from "../lib/update-cmds.mjs";
import { makeDelta } from "../lib/wgbd-make.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
export const CHAIN_ID = "local.atetris";
const sha1 = (bytes) => crypto.createHash("sha1").update(bytes).digest("hex");

const leb = (n) => {
  const o = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n) b |= 0x80;
    o.push(b);
  } while (n);
  return o;
};
const str = (t) => [...leb(t.length), ...Buffer.from(t)];
const sec = (id, body) => [id, ...leb(body.length), ...body];
const vec = (items) => [...leb(items.length), ...items.flat()];
// 롬이 들어가는 가장 작은 Web_* 게임: 메모리 16쪽(1MB), Web_RomBuffer = 0x40000(화면 버퍼 0 · 240×160×4 뒤), Web_Init · Web_RunFrame = 1
function tinyGame() {
  const types = sec(1, vec([[0x60, 0, 1, 0x7f], [0x60, 1, 0x7f, 1, 0x7f]]));
  const funcs = sec(3, vec([[0], [0], [0], [1]]));
  const mem = sec(5, vec([[0x00, 16]]));
  const exps = sec(7, vec([[...str("memory"), 2, 0], [...str("Web_Init"), 0, 0], [...str("Web_RunFrame"), 0, 1], [...str("Web_GetFramebuffer"), 0, 2], [...str("Web_RomBuffer"), 0, 3]]));
  const code = sec(10, vec([[4, 0, 0x41, 1, 0x0b], [4, 0, 0x41, 1, 0x0b], [4, 0, 0x41, 0, 0x0b], [6, 0, 0x41, 0x80, 0x80, 0x10, 0x0b]]));
  return Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...types, ...funcs, ...mem, ...exps, ...code]);
}

const withPad = (wasm, bytes) => {
  const name = Buffer.from("x.pad");
  const body = Buffer.concat([Buffer.from(leb(name.length)), name, bytes]);
  return Buffer.concat([wasm, Buffer.from([0, ...leb(body.length)]), body]);
};

const quietly = async (work) => {
  const keep = console.log;
  console.log = () => {};
  try {
    return await work();
  } finally {
    console.log = keep;
  }
};

export async function makeChainFixture(dir, { id = CHAIN_ID, stem = "chain-test-v1.0.0" } = {}) {
  const root = path.resolve(dir);
  if (root.toLowerCase().startsWith(repo.toLowerCase())) throw new Error("작업 폴더가 저장소 안입니다");
  const src = path.join(root, "src");
  const pubDir = path.join(root, "feed");
  fs.rmSync(src, { recursive: true, force: true });
  fs.rmSync(pubDir, { recursive: true, force: true });
  fs.mkdirSync(src, { recursive: true });
  const file = (n) => path.join(src, n);

  const seed = crypto.createHash("sha256").update("webgba wgbp chain").digest();
  const base = Buffer.alloc(256 * 1024);
  for (let i = 0; i < base.length; i += 32) crypto.createHash("sha256").update(seed).update(String(i)).digest().copy(base, i);
  const target = Buffer.from(base);
  for (let i = 0x8000; i < 0x8400; i++) target[i] ^= 0x5a;
  fs.writeFileSync(file("base.gba"), base);
  fs.writeFileSync(file("target.gba"), target);

  const example = path.join(repo, "docs", "wgba", "examples", "hello-webapi");
  const baseWasm = tinyGame();
  const images = Object.fromEntries(["front", "label", "spine"].map((part) => [part, fs.readFileSync(path.join(example, "cart", `${part}.png`))]));
  const baseManifest = JSON.parse(fs.readFileSync(path.join(example, "manifest.json"), "utf8"));
  const name = { ko: "바로 최신 시험", en: "Chain Test", ja: "チェーンテスト" };
  const pack = async (version, wasm, rom = null) => (await packWgba({ wasm, manifest: { ...baseManifest, id, version, name, shortName: "Chain" }, images, ...(rom ? { rom } : {}) })).bytes;

  fs.writeFileSync(file("build100.wgba"), await pack("1.0.0", baseWasm, target));
  const wgbpPath = path.join(src, `${stem}.wgbp`);
  execFileSync(process.execPath, [path.join(repo, "tools", "make-wgbp.mjs"), file("build100.wgba"), file("target.gba"), wgbpPath, "--base", file("base.gba"), "--label", "Chain Base", "--title", "Chain Test"], { stdio: "pipe" });
  const wgbp = fs.readFileSync(wgbpPath);
  const patch = readPatch(new Uint8Array(wgbp));
  const made = await buildGame(patch, new Uint8Array(base));
  if (made.sha1 !== patch.manifest.wgba.sha1) throw new Error(".wgbp 로 만든 결과가 manifest SHA-1 과 다릅니다");
  const v100 = Buffer.from(made.wgba);
  const v110 = Buffer.from(await pack("1.1.0", withPad(baseWasm, Buffer.alloc(64, 1)), target));
  const v120 = Buffer.from(await pack("1.2.0", withPad(baseWasm, crypto.randomBytes(360 * 1024)), target));
  fs.writeFileSync(file("v100.wgba"), v100);
  fs.writeFileSync(file("v110.wgba"), v110);
  fs.writeFileSync(file("v120.wgba"), v120);

  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const pub = publicOf(privateKey);
  const keyPem = file("test.pem");
  fs.writeFileSync(keyPem, privateKey.export({ format: "pem", type: "pkcs8" }));
  const gameDir = path.join(pubDir, "ok", id);
  fs.mkdirSync(gameDir, { recursive: true });
  const delta = async (a, b, n) => {
    fs.writeFileSync(file(n), (await makeDelta(fs.readFileSync(file(a)), fs.readFileSync(file(b)))).bytes);
    return file(n);
  };
  await quietly(async () => feed({ dir: gameDir, key: keyPem, wgba: file("v110.wgba"), patches: [await delta("v100.wgba", "v110.wgba", "p1.wgbd")] }));
  await quietly(async () => feed({ dir: gameDir, key: keyPem, wgba: file("v120.wgba"), patches: [await delta("v110.wgba", "v120.wgba", "p2.wgbd")] }));
  await quietly(async () => buildIndex(path.join(pubDir, "ok"), privateKey));
  fs.rmSync(keyPem, { force: true });
  return {
    id,
    stem,
    base: file("base.gba"),
    wgbp: wgbpPath,
    v100,
    v110,
    v120,
    sha: { v100: sha1(v100), v110: sha1(v110), v120: sha1(v120) },
    feeds: pubDir,
    pub,
  };
}
