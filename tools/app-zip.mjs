// 공개용 zip(GitHub 릴리스 webGBA-v<버전>-windows-x64.zip) 만들기. Windows 의 tar.exe(-a, 확장자 .zip → zip)를 쓴다.
//
//   node tools/app-zip.mjs --exe <webgba.exe> -o <출력.zip> [--version <x.y.z>]
//
// 넣는 것: webgba.exe · LICENSE · THIRD_PARTY_NOTICES · bin/core/licenses/*(저장소 src-bundle/bin/core/licenses).
// 코어 bin/core/mgba_core.wasm 은 넣지 않는다 — exe 안(dist/bin/core)에 같은 것이 있고, exe 는 bin/core 에 파일이 없으면
// 내장본을 읽고(core_read) 처음 켤 때 그 자리에 꺼내 놓는다(ui.rs place_core). 0.14.4 까지의 zip 은 두 벌이었다.
// --version 이 없으면 package.json 버전. 출력 폴더 옆 임시 폴더에 조립한 뒤 지운다. 롬 · .wgba · .sav 는 넣지 않는다(검사).
import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const exe = opt("--exe");
const out = opt("-o");
if (!exe || !out || !out.toLowerCase().endsWith(".zip")) {
  console.error("사용법: node tools/app-zip.mjs --exe <webgba.exe> -o <출력.zip> [--version <x.y.z>]");
  process.exit(2);
}
const version = opt("--version") ?? JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`버전이 x.y.z 가 아닙니다: ${version}`);
const tar = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
if (!fs.existsSync(tar)) throw new Error(`tar.exe 가 없습니다: ${tar}`);

const name = `webGBA-v${version}-windows-x64`;
const work = path.join(path.dirname(path.resolve(out)), `.app-zip-${process.pid}`);
const top = path.join(work, name);
const licenses = path.join(root, "src-bundle", "bin", "core", "licenses");
const place = (from, rel) => {
  if (!fs.existsSync(from)) throw new Error(`없는 파일 ${from}`);
  fs.mkdirSync(path.dirname(path.join(top, rel)), { recursive: true });
  fs.copyFileSync(from, path.join(top, rel));
};
try {
  fs.rmSync(work, { recursive: true, force: true });
  place(exe, "webgba.exe");
  place(path.join(root, "LICENSE"), "LICENSE");
  place(path.join(root, "THIRD_PARTY_NOTICES"), "THIRD_PARTY_NOTICES");
  for (const file of fs.readdirSync(licenses).filter((f) => f.endsWith(".txt")).sort()) place(path.join(licenses, file), `bin/core/licenses/${file}`);
  fs.rmSync(out, { force: true });
  const made = spawnSync(tar, ["-a", "-cf", path.resolve(out), "-C", work, name], { encoding: "utf8", windowsHide: true });
  if (made.status !== 0) throw new Error(`tar.exe 실패: ${made.stderr || made.status}`);
  const listed = spawnSync(tar, ["-tf", path.resolve(out)], { encoding: "utf8", windowsHide: true });
  const entries = listed.stdout.split(/\r?\n/).filter(Boolean);
  const bad = entries.filter((e) => /\.(gba|gbc|gb|wgba|wgbp|sav|wasm)$/i.test(e));
  if (listed.status !== 0 || bad.length) {
    fs.rmSync(out, { force: true });
    throw new Error(`zip 검사 실패: ${bad.join(", ") || listed.stderr}`);
  }
  console.log(`zip ${out} ${fs.statSync(out).size.toLocaleString("en-US")}바이트 · 항목 ${entries.length}개(코어 wasm 없음 — exe 내장본 사용)`);
  for (const entry of entries) console.log(`  ${entry}`);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
