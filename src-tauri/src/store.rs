//! 세이브·상태 파일 자리.
//!
//!   세이브  연 파일 바로 옆 `<연 파일 이름>.sav` 하나(.gba·.zip·.wgba·.wasm 모두, 사용자 2026-10-27)
//!           단, 표준 세이브 묶음이 있는 .wgba 는 같은 폴더의 이름 고정 `<묶음 id>.sav`(사용자 2026-12-02, `locate`)
//!   상태    gba/<n>  bin/state/<n>.ssN      web/<n>  bin/web/<n>/state.ssN
//!
//! 세이브는 그 `.sav` 파일 자체를 열어 직접 덮어쓴다(`files::write_in_place`). 백업·옛 판 세이브 옮기기·비교는 없다
//! (사용자 2026-10-27 "자동저장 기능은 같은 경로의 sav파일을 직접수정하는걸로 … 백업과 비교 등의 기능은 필요없어").
//! 예외는 표준 세이브가 없을 때 한 번뿐 — 같은 폴더 같은 묶음의 옛 세이브 하나(`adopt` 순서)를 표준 파일로 복사한다(원본은 그대로).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

use serde::Serialize;

use crate::error::{Error, Result};
use crate::ui;

/// 세이브로 받아들이는 가장 큰 크기.
const MAX_SAVE: usize = 16 * 1024 * 1024;

/// 파일 이름으로 못 쓰는 글자를 `_` 로. 경로 구분자가 남지 않게 한다.
pub fn clean_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if c.is_control() || "\\/:*?\"<>|".contains(c) { '_' } else { c })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    if trimmed.is_empty() {
        "game".into()
    } else {
        trimmed.chars().take(120).collect()
    }
}

fn split(id: &str) -> Result<(&str, String)> {
    let (scope, name) = id.split_once('/').ok_or_else(|| Error::File(crate::i18n::tr1("rs.badStoreId", id)))?;
    match scope {
        "gba" | "web" => Ok((scope, clean_name(name))),
        _ => Err(Error::File(crate::i18n::tr1("rs.badStoreId", id))),
    }
}

/* ── 상태 슬롯(앱 안쪽) ── */

/// 상태 슬롯 1~9 자리.
pub fn state_path(id: &str, slot: u8) -> Result<PathBuf> {
    if !(1..=9).contains(&slot) {
        return Err(Error::File(crate::i18n::tr1("rs.badSlot", slot)));
    }
    let (scope, name) = split(id)?;
    Ok(match scope {
        "gba" => ui::dir(ui::STATE_DIR).join(format!("{name}.ss{slot}")),
        _ => ui::dir(ui::WEB_DIR).join(&name).join(format!("state.ss{slot}")),
    })
}

/// 웹 빌드의 앱 안쪽 폴더(`bin/web/<n>`). 상태 슬롯이 있다.
pub fn web_dir(id: &str) -> Result<PathBuf> {
    let (_, name) = split(id)?;
    Ok(ui::dir(ui::WEB_DIR).join(name))
}

pub fn read_state(id: &str, slot: u8) -> Result<Vec<u8>> {
    let path = state_path(id, slot)?;
    match std::fs::read(&path) {
        Ok(bytes) => Ok(bytes),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(Error::File(format!("{}: {e}", path.display()))),
    }
}

pub fn write_state(id: &str, slot: u8, bytes: &[u8]) -> Result<()> {
    if bytes.len() > MAX_SAVE {
        return Err(Error::File(crate::i18n::tr("rs.tooLarge")));
    }
    crate::files::write_atomic(&state_path(id, slot)?, bytes)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Slot {
    pub slot: u8,
    pub modified: Option<String>,
}

/// 상태 슬롯 중 파일이 있는 것.
pub fn slots(id: &str) -> Result<Vec<Slot>> {
    let mut out = Vec::new();
    for slot in 1..=9u8 {
        let path = state_path(id, slot)?;
        let Ok(meta) = std::fs::metadata(&path) else { continue };
        out.push(Slot {
            slot,
            modified: meta.modified().ok().map(|t| {
                let local: chrono::DateTime<chrono::Local> = t.into();
                local.format("%Y-%m-%d %H:%M:%S").to_string()
            }),
        });
    }
    Ok(out)
}

/* ── 세이브(연 파일 옆) ── */

/// 연 파일 → 그 옆의 세이브 `<폴더>/<이름>.sav`.
pub fn beside_of(game: &str) -> PathBuf {
    Path::new(game).with_extension("sav")
}

/// 옆 세이브 읽기. 없으면 빈 바이트(세이브 없이 시작). 못 읽으면 오류 — 빈 세이브로 시작해 진짜 세이브를 덮어쓰지 않게.
pub fn read(path: &Path) -> Result<Vec<u8>> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(Error::File(format!("{}: {e}", path.display()))),
    };
    if bytes.len() > MAX_SAVE {
        return Err(Error::File(crate::i18n::tr1("rs.saveTooBig", path.display())));
    }
    Ok(bytes)
}

/// 세이브 쓰기 결과. `action`: `written`(씀) · `same`(내용이 같아 그대로).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Written {
    pub action: &'static str,
    pub path: String,
}

/// 게임이 쓴 세이브(또는 메뉴 "세이브 가져오기"로 고른 파일)를 옆 `.sav` 에 직접 덮어쓴다. 크기는 받은 그대로(포트 512KB 등).
/// 못 쓰면 오류만 돌려준다(따로 파일을 만들지 않음) — 화면은 메모리의 세이브를 그대로 두고 다음 저장·닫을 때 다시 쓴다.
pub fn write(path: &Path, bytes: &[u8]) -> Result<Written> {
    if bytes.is_empty() {
        return Err(Error::File(crate::i18n::tr("rs.emptySave")));
    }
    if bytes.len() > MAX_SAVE {
        return Err(Error::File(crate::i18n::tr("rs.tooLarge")));
    }
    let shown = path.to_string_lossy().into_owned();
    if std::fs::read(path).map(|now| now == bytes).unwrap_or(false) {
        return Ok(Written { action: "same", path: shown });
    }
    if let Err(e) = crate::files::write_in_place(path, bytes) {
        crate::logging::write("WARN", &format!("[세이브] 쓰지 못함 {shown}: {e}"));
        return Err(e);
    }
    Ok(Written { action: "written", path: shown })
}

/* ── 표준 세이브(같은 폴더의 같은 묶음 게임이 함께 쓰는 이름 고정 세이브, 사용자 2026-12-02) ── */

/// 설명서에 `save.group` 이 없어도 표준 세이브를 쓰는 게임 id. 옛 래피드 .wgba(설명서에 묶음 칸이 없음)도 이 표로 알아본다.
const BUILTIN_GROUPS: [&str; 1] = ["com.flightrabbit.rapid"];

/// 게임 id 규칙(JS `ID_RE`): 소문자·숫자 덩어리를 `.`·`-` 하나로 잇고 `.` 이 하나 이상, 64자 이하.
pub fn valid_id(id: &str) -> bool {
    if id.is_empty() || id.len() > 64 {
        return false;
    }
    let (mut after_sep, mut dot) = (true, false);
    for c in id.chars() {
        match c {
            'a'..='z' | '0'..='9' => after_sep = false,
            '.' | '-' if !after_sep => {
                after_sep = true;
                dot |= c == '.';
            }
            _ => return false,
        }
    }
    !after_sep && dot
}

/// 설명서 → 표준 세이브 묶음: 규칙에 맞는 `save.group`, 없으면 게임 id 가 `BUILTIN_GROUPS` 에 있을 때 그 id.
pub fn group_of_manifest(manifest: &serde_json::Value) -> Option<String> {
    if let Some(group) = manifest.pointer("/save/group").and_then(|g| g.as_str()).filter(|g| valid_id(g)) {
        return Some(group.to_string());
    }
    let id = manifest.get("id")?.as_str()?;
    BUILTIN_GROUPS.contains(&id).then(|| id.to_string())
}

/// 연 파일 → 표준 세이브 묶음. 목차·설명서가 있는 .wgba(.wasm 으로 이름을 바꾼 것 포함)만, 그 밖은 None(옆 `.sav` 그대로).
pub fn group_of(game: &Path) -> Option<String> {
    membership(game).map(|(group, _)| group)
}

/// 연 파일 → (표준 세이브 묶음, 묶음 주인인지). 주인 = 게임 id 가 묶음 id 와 같은 게임(래피드), 아니면 함께 쓰는 게임(그랜드 아케이드).
fn membership(game: &Path) -> Option<(String, bool)> {
    let ext = game.extension()?.to_str()?.to_ascii_lowercase();
    if ext != "wgba" && ext != "wasm" {
        return None;
    }
    let manifest = crate::embed::manifest(game)?;
    let group = group_of_manifest(&manifest)?;
    let owner = manifest.get("id").and_then(|id| id.as_str()) == Some(group.as_str());
    Some((group, owner))
}

/// 묶음 → 표준 세이브 파일 이름 = 묶음 id 그대로 `<묶음 id>.sav`(사용자 2026-12-02, 래피드 = `com.flightrabbit.rapid.sav`).
pub fn std_name(group: &str) -> String {
    format!("{}.sav", clean_name(group))
}

/// 연 파일 → 지금 읽고 쓰는 세이브. 열 때 `locate` 가 정해 두고, 저장마다 설명서를 다시 읽지 않는다
/// (자동 업데이트가 .wgba 를 바꾸는 중에 저장이 와도 자리가 바뀌지 않게).
static BOUND: Mutex<Option<HashMap<String, PathBuf>>> = Mutex::new(None);

fn bound_key(game: &str) -> String {
    game.replace('/', "\\").to_lowercase()
}

fn bind(game: &str, save: &Path) {
    let mut guard = BOUND.lock().unwrap_or_else(|p| p.into_inner());
    guard.get_or_insert_with(HashMap::new).insert(bound_key(game), save.to_path_buf());
}

fn bound(game: &str) -> Option<PathBuf> {
    let guard = BOUND.lock().unwrap_or_else(|p| p.into_inner());
    guard.as_ref()?.get(&bound_key(game)).cloned()
}

/// 연 파일의 세이브 자리. 열 때 정해 둔 것, 없으면 지금 정한다(`locate`, 처음이면 복사 포함).
pub fn save_of(game: &str) -> PathBuf {
    bound(game).unwrap_or_else(|| PathBuf::from(locate(game).path))
}

fn name_of(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

fn same_path(a: &Path, b: &Path) -> bool {
    bound_key(&a.to_string_lossy()) == bound_key(&b.to_string_lossy())
}

/// 열 때 정한 세이브.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Located {
    /// 읽고 쓸 세이브 경로.
    pub path: String,
    /// 표준 세이브 묶음. None 이면 연 파일 옆 `<이름>.sav`.
    pub group: Option<String>,
    /// 이번에 표준 파일로 복사한 옛 세이브(파일 이름). 원본은 그대로 남는다. 화면에 알리지 않고 기록(log)에만.
    pub copied: Option<String>,
}

/// 최근 연 파일(설정 `recent`, 앞이 마지막에 실행한 것). 「가장 마지막에 실행한 래피드」를 고를 때 쓴다(사용자 2026-12-02).
#[cfg(not(test))]
fn recent_games() -> Vec<String> {
    let prefs = crate::config::prefs();
    let list = prefs.get("recent").and_then(|r| r.as_array()).cloned().unwrap_or_default();
    list.iter().filter_map(|p| p.as_str()).map(bound_key).collect()
}

#[cfg(test)]
thread_local! {
    static TEST_RECENT: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) };
}

#[cfg(test)]
fn recent_games() -> Vec<String> {
    TEST_RECENT.with(|r| r.borrow().iter().map(|p| bound_key(p)).collect())
}

/// 같은 폴더에서 표준으로 복사할 후보 세이브.
struct Old {
    path: PathBuf,
    modified: SystemTime,
    /// 그 게임 파일이 최근 연 파일 목록의 몇 번째인지(0 = 마지막에 실행). 목록에 없으면 None.
    recent: Option<usize>,
    /// 지금 연 파일 옆 세이브.
    own: bool,
    /// 묶음 주인(래피드) 게임의 세이브.
    owner: bool,
}

/// 같은 폴더의 같은 묶음 게임(.wgba·.wasm) 옆 `<이름>.sav` 중 내용이 있는 것. 연 파일 자기 것은 폴더를 못 읽어도 넣는다.
/// `own_owner` = 지금 연 파일이 묶음 주인인지.
fn old_saves(dir: &Path, game: &Path, group: &str, own_owner: bool, target: &Path) -> Vec<Old> {
    let mut games = vec![game.to_path_buf()];
    if let Ok(entries) = std::fs::read_dir(dir) {
        games.extend(entries.flatten().map(|e| e.path()).filter(|p| {
            let ext = p.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).unwrap_or_default();
            (ext == "wgba" || ext == "wasm") && !same_path(p, game) && p.is_file()
        }));
    }
    let recent = recent_games();
    let mut out: Vec<Old> = Vec::new();
    for path in games {
        let own = same_path(&path, game);
        let sav = path.with_extension("sav");
        if same_path(&sav, target) || out.iter().any(|o| same_path(&o.path, &sav)) {
            continue;
        }
        let Ok(meta) = std::fs::metadata(&sav) else { continue };
        if !meta.is_file() || meta.len() == 0 {
            continue;
        }
        // 다른 게임은 세이브가 있을 때만 설명서를 읽는다(목차·설명서 조각만).
        let owner = if own {
            own_owner
        } else {
            match membership(&path) {
                Some((g, owner)) if g == group => owner,
                _ => continue,
            }
        };
        let rank = recent.iter().position(|r| *r == bound_key(&path.to_string_lossy()));
        out.push(Old { path: sav, modified: meta.modified().unwrap_or(SystemTime::UNIX_EPOCH), recent: rank, own, owner });
    }
    out
}

/// 두 후보 중 나중에 실행한 쪽이 크다: 최근 연 파일 목록에 있으면 앞쪽이 나중, 목록에 있는 것이 없는 것보다 나중,
/// 둘 다 목록에 없으면(목록을 지웠거나 이 앱으로 연 적 없음) 세이브 파일 시각.
fn later(a: &Old, b: &Old) -> std::cmp::Ordering {
    match (a.recent, b.recent) {
        (Some(x), Some(y)) => y.cmp(&x),
        (Some(_), None) => std::cmp::Ordering::Greater,
        (None, Some(_)) => std::cmp::Ordering::Less,
        (None, None) => a.modified.cmp(&b.modified),
    }
}

/// 표준 파일을 만들 옛 세이브(사용자 2026-12-02):
///   - 래피드(묶음 주인)를 열 때: 그 파일 옆 세이브("처음으로 열었던 파일로 표준 생성") → 없으면 다른 래피드 세이브 중 가장 최근 것
///     → 그것도 없으면 함께 쓰는 게임(아케이드) 세이브 중 가장 최근 것.
///   - 그랜드 아케이드(함께 쓰는 게임)를 먼저 열 때: 래피드 세이브 중 가장 최근 것("가장 최근에 저장한 세이브파일을 표준으로")
///     → 래피드 세이브가 없을 때만 아케이드 자기 옆 세이브 → 다른 아케이드 세이브 중 가장 최근 것.
///   - 「가장 최근」 = 마지막에 실행한 것("가장 마지막에 실행한 래피드버전을 기준으로", 사용자 2026-12-02 0.14.1): `later`.
///
/// 그 내용을 표준 파일에 쓰고 옛 세이브는 이름도 내용도 그대로 둔다. 표준 파일을 쓰지 못하면 오류(만들다 만 표준 파일은 지움).
fn adopt(found: &[Old], target: &Path, own_owner: bool) -> Result<String> {
    let newest = |keep: fn(&Old) -> bool| found.iter().filter(|o| keep(o)).max_by(|a, b| later(a, b));
    let own = || found.iter().find(|o| o.own);
    let pick = (if own_owner { own() } else { None })
        .or_else(|| newest(|o| o.owner && !o.own))
        .or_else(own)
        .or_else(|| newest(|_| true))
        .ok_or_else(|| Error::File(crate::i18n::tr("rs.emptySave")))?;
    let bytes = read(&pick.path)?;
    if bytes.is_empty() {
        return Err(Error::File(crate::i18n::tr("rs.emptySave")));
    }
    crate::files::write_atomic(target, &bytes)?;
    if std::fs::read(target).map(|now| now != bytes).unwrap_or(true) {
        let _ = std::fs::remove_file(target);
        return Err(Error::File(format!("{}: verify", target.display())));
    }
    Ok(name_of(&pick.path))
}

/// 열 때 세이브 자리를 정한다. 표준 세이브 묶음이 있는 게임(`group_of`)은 같은 폴더의 `<묶음 id>.sav`:
///   - 표준 파일이 있으면 그것만(옆 `<이름>.sav` 가 있어도 읽지 않음, 알림 없음).
///   - 없으면 같은 폴더 같은 묶음의 옛 세이브 하나를 표준 파일로 복사(`copied`, 원본은 그대로, 고르는 순서는 `adopt`).
///   - 옛 세이브도 없으면 표준 파일(첫 저장 때 생김).
///
/// 묶음이 없으면 지금처럼 옆 `<이름>.sav`. 복사에 실패하면 이번에는 옆 `<이름>.sav` 를 쓰고 다음에 열 때 다시 해 본다.
pub fn locate(game: &str) -> Located {
    let game_path = Path::new(game);
    let beside = beside_of(game);
    let Some((group, own_owner)) = membership(game_path) else {
        bind(game, &beside);
        return Located { path: beside.to_string_lossy().into_owned(), group: None, copied: None };
    };
    let dir = game_path.parent().map(Path::to_path_buf).unwrap_or_default();
    let target = dir.join(std_name(&group));
    let mut out = Located { path: target.to_string_lossy().into_owned(), group: Some(group), copied: None };
    if target.exists() {
        bind(game, &target);
        return out;
    }
    let found = old_saves(&dir, game_path, out.group.as_deref().unwrap_or_default(), own_owner, &target);
    if found.is_empty() {
        bind(game, &target);
        return out;
    }
    match adopt(&found, &target, own_owner) {
        Ok(from) => {
            crate::logging::write("INFO", &format!("[세이브] 표준 세이브로 복사 {from} → {} (후보 {}개, 원본 그대로)", name_of(&target), found.len()));
            bind(game, &target);
            out.copied = Some(from);
        }
        Err(e) => {
            crate::logging::write("WARN", &format!("[세이브] 표준 세이브로 복사하지 못해 이번에는 옆 세이브를 씀 {}: {e}", beside.display()));
            bind(game, &beside);
            out.path = beside.to_string_lossy().into_owned();
            out.group = None;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Seek};

    fn fresh(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(name);
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn files_in(dir: &Path) -> Vec<String> {
        let mut out: Vec<String> = std::fs::read_dir(dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        out.sort();
        out
    }

    #[test]
    fn names_cannot_escape_the_folder() {
        assert_eq!(clean_name("../../x"), "_.._x");
        assert_eq!(clean_name("a\\b/c:d"), "a_b_c_d");
        assert_eq!(clean_name("  ..  "), "game");
        assert_eq!(clean_name("게임 (E)"), "게임 (E)");
    }

    #[test]
    fn ids_need_a_known_scope() {
        assert!(split("gba/test").is_ok());
        assert!(split("web/x-abc").is_ok());
        assert!(split("etc/x").is_err());
        assert!(split("plain").is_err());
        assert!(state_path("gba/test", 0).is_err(), "세이브(슬롯 0)는 앱 안쪽에 두지 않는다");
        assert!(state_path("gba/test", 10).is_err());
    }

    #[test]
    fn save_sits_beside_the_opened_file() {
        assert_eq!(beside_of(r"C:\g\firered.wgba"), PathBuf::from(r"C:\g\firered.sav"));
        assert_eq!(beside_of(r"C:\g\Pokemon Fire Red (E).gba"), PathBuf::from(r"C:\g\Pokemon Fire Red (E).sav"));
        assert_eq!(beside_of(r"C:\g\a.b.zip"), PathBuf::from(r"C:\g\a.b.sav"));
    }

    #[test]
    fn write_overwrites_the_file_itself() {
        let dir = fresh("webgba-save-direct");
        let sav = dir.join("game.sav");

        assert!(read(&sav).unwrap().is_empty(), "없으면 빈 세이브로 시작");
        assert_eq!(write(&sav, b"first-long").unwrap().action, "written");
        assert_eq!(std::fs::read(&sav).unwrap(), b"first-long");
        assert_eq!(write(&sav, b"first-long").unwrap().action, "same", "내용이 같으면 쓰지 않는다");

        // 열어 둔 핸들은 그 파일 자체를 가리킨다. 이름 바꾸기로 새 파일을 끼웠다면 옛 내용이 읽힌다.
        let mut held = std::fs::File::open(&sav).unwrap();
        assert_eq!(write(&sav, b"two").unwrap().action, "written");
        let mut seen = Vec::new();
        held.rewind().unwrap();
        held.read_to_end(&mut seen).unwrap();
        assert_eq!(seen, b"two", "같은 파일을 고쳐 쓴다(새 파일로 바꾸지 않음), 짧아지면 뒤쪽을 잘라 낸다");
        drop(held);
        assert_eq!(std::fs::read(&sav).unwrap(), b"two");
        assert!(write(&sav, b"").is_err(), "빈 세이브는 쓰지 않는다");
        assert_eq!(files_in(&dir), ["game.sav"], ".bak·.tmp 같은 다른 파일을 만들지 않는다");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn failed_write_leaves_nothing_else() {
        let dir = fresh("webgba-save-readonly");
        let sav = dir.join("game.sav");
        std::fs::write(&sav, b"keep").unwrap();
        let mut perms = std::fs::metadata(&sav).unwrap().permissions();
        perms.set_readonly(true);
        std::fs::set_permissions(&sav, perms.clone()).unwrap();
        assert!(write(&sav, b"new").is_err(), "읽기 전용이면 실패");
        assert_eq!(std::fs::read(&sav).unwrap(), b"keep", "원래 파일은 그대로");
        assert_eq!(files_in(&dir), ["game.sav"], "따로 남기는 파일이 없다");
        #[allow(clippy::permissions_set_readonly_false)]
        perms.set_readonly(false);
        std::fs::set_permissions(&sav, perms).unwrap();
        assert_eq!(write(&sav, b"new").unwrap().action, "written", "다음에 다시 쓰면 된다");
        assert_eq!(std::fs::read(&sav).unwrap(), b"new");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn read_refuses_unreadable_saves() {
        let dir = fresh("webgba-save-unreadable");
        std::fs::create_dir_all(dir.join("game.sav")).unwrap();
        assert!(read(&dir.join("game.sav")).is_err(), "읽지 못하면 빈 세이브로 시작하지 않는다");
        assert!(write(&dir.join("game.sav"), b"x").is_err(), "폴더면 쓰지 못한다");
        std::fs::remove_dir_all(&dir).ok();
    }

    /* ── 표준 세이브 ── */

    const RAPID: &str = r#"{"wgba":1,"id":"com.flightrabbit.rapid","version":"2.1.0","name":"Rapid","runtime":"webapi","save":{"kind":"flash"}}"#;
    const RAPID_NEW: &str = r#"{"wgba":1,"id":"com.flightrabbit.rapid","version":"2.2.0","name":"Rapid","runtime":"webapi","save":{"kind":"flash","group":"com.flightrabbit.rapid"}}"#;
    const ARCADE: &str = r#"{"wgba":1,"id":"com.flightrabbit.rapid-arcade","version":"2.2.0","name":"Arcade","runtime":"webapi","save":{"group":"com.flightrabbit.rapid"}}"#;
    const OTHER: &str = r#"{"wgba":1,"id":"io.example.other","version":"1.0.0","name":"Other","runtime":"webapi"}"#;

    fn leb(mut n: usize) -> Vec<u8> {
        let mut out = Vec::new();
        loop {
            let byte = (n & 0x7f) as u8;
            n >>= 7;
            if n == 0 {
                out.push(byte);
                return out;
            }
            out.push(byte | 0x80);
        }
    }

    /// 목차(manifest 항목 하나) + 설명서 조각만 있는 .wgba 모양. `zlib` 이면 설명서를 zlib 으로 묶는다.
    fn wgba(manifest: &str, zlib: bool) -> Vec<u8> {
        let raw = manifest.as_bytes();
        let stored = if zlib {
            use std::io::Write;
            let mut enc = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
            enc.write_all(raw).unwrap();
            enc.finish().unwrap()
        } else {
            raw.to_vec()
        };
        let mut name = leb(10);
        name.extend_from_slice(b"webgba.toc");
        let payload_len = name.len() + 16 + 80;
        let start = 8 + 1 + leb(payload_len).len() + payload_len;
        let mut toc = Vec::new();
        toc.extend_from_slice(b"WGTC");
        toc.extend_from_slice(&[1, 0]);
        toc.extend_from_slice(&16u16.to_le_bytes());
        toc.extend_from_slice(&80u16.to_le_bytes());
        toc.extend_from_slice(&1u16.to_le_bytes());
        toc.extend_from_slice(&((start + stored.len()) as u32).to_le_bytes());
        let mut entry = vec![0u8; 80];
        entry[..8].copy_from_slice(b"manifest");
        entry[32..36].copy_from_slice(&(start as u32).to_le_bytes());
        entry[36..40].copy_from_slice(&((start + stored.len()) as u32).to_le_bytes());
        entry[40..44].copy_from_slice(&(raw.len() as u32).to_le_bytes());
        entry[44] = u8::from(zlib);
        entry[45] = 1;
        toc.extend(entry);
        let mut out = b"\0asm\x01\0\0\0\0".to_vec();
        out.extend(leb(payload_len));
        out.extend(name);
        out.extend(toc);
        assert_eq!(out.len(), start);
        out.extend(stored);
        out
    }

    fn put(dir: &Path, name: &str, bytes: &[u8]) -> PathBuf {
        let path = dir.join(name);
        std::fs::write(&path, bytes).unwrap();
        path
    }

    fn age(path: &Path, secs_ago: u64) {
        let file = std::fs::File::options().write(true).open(path).unwrap();
        file.set_modified(SystemTime::now() - std::time::Duration::from_secs(secs_ago)).unwrap();
    }

    fn game(path: &Path) -> String {
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn group_ids_follow_the_game_id_rule() {
        for ok in ["com.flightrabbit.rapid", "a.b", "io.example-x.game-2"] {
            assert!(valid_id(ok), "{ok}");
        }
        for bad in ["", "rapid", "Com.x", "a..b", ".a.b", "a.b.", "a-.b", "a.b/c", "a.b\\c", &format!("a.{}", "b".repeat(63))] {
            assert!(!valid_id(bad), "{bad}");
        }
    }

    #[test]
    fn group_comes_from_the_manifest_or_the_builtin_list() {
        let m = |text: &str| serde_json::from_str::<serde_json::Value>(text).unwrap();
        assert_eq!(group_of_manifest(&m(RAPID)).as_deref(), Some("com.flightrabbit.rapid"), "옛 래피드(묶음 칸 없음)는 게임 id 로");
        assert_eq!(group_of_manifest(&m(RAPID_NEW)).as_deref(), Some("com.flightrabbit.rapid"));
        assert_eq!(group_of_manifest(&m(ARCADE)).as_deref(), Some("com.flightrabbit.rapid"), "아케이드는 save.group 으로");
        assert_eq!(group_of_manifest(&m(OTHER)), None, "묶음 없는 게임은 지금 그대로");
        assert_eq!(group_of_manifest(&m(r#"{"id":"io.example.x","save":{"group":"../x"}}"#)), None, "규칙 밖 묶음은 쓰지 않는다");
        assert_eq!(group_of_manifest(&m(r#"{"id":"com.flightrabbit.rapid","save":{"group":5}}"#)).as_deref(), Some("com.flightrabbit.rapid"));
        assert_eq!(std_name("com.flightrabbit.rapid"), "com.flightrabbit.rapid.sav", "묶음 id 그대로");
        assert_eq!(std_name("io.example.game"), "io.example.game.sav");
    }

    #[test]
    fn group_is_read_from_the_toc_manifest_only() {
        let dir = fresh("webgba-std-manifest");
        assert_eq!(group_of(&put(&dir, "a.wgba", &wgba(RAPID, false))).as_deref(), Some("com.flightrabbit.rapid"));
        assert_eq!(group_of(&put(&dir, "b.wgba", &wgba(ARCADE, true))).as_deref(), Some("com.flightrabbit.rapid"), "zlib 설명서");
        assert_eq!(group_of(&put(&dir, "c.wasm", &wgba(RAPID, false))).as_deref(), Some("com.flightrabbit.rapid"), ".wasm 으로 이름을 바꾼 .wgba");
        assert_eq!(group_of(&put(&dir, "d.gba", &wgba(RAPID, false))), None, ".gba 는 보지 않는다");
        assert_eq!(group_of(&put(&dir, "e.wgba", b"\0asm\x01\0\0\0")), None, "목차 없는 옛 .wgba");
        assert_eq!(group_of(&put(&dir, "f.wgba", &wgba("{broken", false))), None, "망가진 설명서");
        assert_eq!(group_of(&dir.join("none.wgba")), None);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn one_old_save_is_copied_to_the_standard_file() {
        let dir = fresh("webgba-std-one");
        let rapid = put(&dir, "firered.wgba", &wgba(RAPID, false));
        put(&dir, "firered.sav", b"old-progress");
        let found = locate(&game(&rapid));
        assert_eq!(found.path, game(&dir.join("com.flightrabbit.rapid.sav")));
        assert_eq!(found.group.as_deref(), Some("com.flightrabbit.rapid"));
        assert_eq!(found.copied.as_deref(), Some("firered.sav"));
        assert_eq!(std::fs::read(dir.join("com.flightrabbit.rapid.sav")).unwrap(), b"old-progress");
        assert_eq!(std::fs::read(dir.join("firered.sav")).unwrap(), b"old-progress", "원본은 이름도 내용도 그대로");
        assert_eq!(files_in(&dir), ["com.flightrabbit.rapid.sav", "firered.sav", "firered.wgba"]);
        assert_eq!(save_of(&game(&rapid)), dir.join("com.flightrabbit.rapid.sav"), "저장·읽기는 표준 파일로");

        assert_eq!(write(&save_of(&game(&rapid)), b"new-progress").unwrap().action, "written");
        let again = locate(&game(&rapid));
        assert!(again.copied.is_none(), "두 번째부터는 복사하지 않는다");
        assert_eq!(std::fs::read(dir.join("com.flightrabbit.rapid.sav")).unwrap(), b"new-progress");
        assert_eq!(std::fs::read(dir.join("firered.sav")).unwrap(), b"old-progress", "원본은 그 뒤에도 그대로(옛 앱이 읽는 파일)");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn of_two_old_saves_the_opened_files_own_is_copied_and_both_stay() {
        let dir = fresh("webgba-std-two");
        let first = put(&dir, "firered.wgba", &wgba(RAPID, false));
        put(&dir, "pokemon-rapid-v.2.1.0.wgba", &wgba(RAPID_NEW, true));
        age(&put(&dir, "firered.sav", b"older"), 3600);
        age(&put(&dir, "pokemon-rapid-v.2.1.0.sav", b"newer"), 60);
        let found = locate(&game(&first));
        assert_eq!(found.copied.as_deref(), Some("firered.sav"), "처음 연 파일 옆 세이브(더 오래돼도)");
        assert_eq!(std::fs::read(dir.join("com.flightrabbit.rapid.sav")).unwrap(), b"older");
        assert_eq!(std::fs::read(dir.join("firered.sav")).unwrap(), b"older", "원본 그대로");
        assert_eq!(std::fs::read(dir.join("pokemon-rapid-v.2.1.0.sav")).unwrap(), b"newer", "고르지 않은 것도 그대로");
        assert_eq!(files_in(&dir).len(), 5, "다른 파일(백업 등)을 만들지 않는다");
        let other = locate(&game(&dir.join("pokemon-rapid-v.2.1.0.wgba")));
        assert_eq!((other.path, other.copied), (game(&dir.join("com.flightrabbit.rapid.sav")), None), "다른 래피드도 같은 표준 파일");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn opened_file_without_a_save_takes_another_old_save() {
        let dir = fresh("webgba-std-noown");
        let fresh_copy = put(&dir, "pokemon-rapid-v.2.2.0.wgba", &wgba(RAPID_NEW, true));
        put(&dir, "firered.wgba", &wgba(RAPID, false));
        put(&dir, "firered.sav", b"only-one");
        assert_eq!(locate(&game(&fresh_copy)).copied.as_deref(), Some("firered.sav"), "옛 세이브가 하나뿐이면 다른 파일 것이어도 복사");
        assert_eq!(std::fs::read(dir.join("com.flightrabbit.rapid.sav")).unwrap(), b"only-one");

        let dir2 = fresh("webgba-std-noown2");
        let opened = put(&dir2, "rapid-new.wgba", &wgba(RAPID_NEW, true));
        put(&dir2, "a.wgba", &wgba(RAPID, false));
        put(&dir2, "b.wgba", &wgba(RAPID, false));
        age(&put(&dir2, "a.sav", b"older"), 3600);
        age(&put(&dir2, "b.sav", b"newer"), 60);
        assert_eq!(locate(&game(&opened)).copied.as_deref(), Some("b.sav"), "연 파일 옆 세이브가 없으면 가장 최근 것");
        assert_eq!(std::fs::read(dir2.join("com.flightrabbit.rapid.sav")).unwrap(), b"newer");
        assert_eq!(files_in(&dir2).len(), 6, "원본 그대로");
        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&dir2).ok();
    }

    #[test]
    fn existing_standard_file_wins_silently() {
        let dir = fresh("webgba-std-exists");
        let rapid = put(&dir, "firered.wgba", &wgba(RAPID, false));
        put(&dir, "com.flightrabbit.rapid.sav", b"standard");
        age(&dir.join("com.flightrabbit.rapid.sav"), 3600);
        put(&dir, "firered.sav", b"written-by-old-app");
        let found = locate(&game(&rapid));
        assert_eq!((found.path, found.copied), (game(&dir.join("com.flightrabbit.rapid.sav")), None), "더 새 옛 이름 세이브가 있어도 표준만");
        assert_eq!(std::fs::read(dir.join("firered.sav")).unwrap(), b"written-by-old-app", "건드리지 않는다");
        assert_eq!(std::fs::read(dir.join("com.flightrabbit.rapid.sav")).unwrap(), b"standard");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn standard_file_is_per_folder() {
        let root = fresh("webgba-std-folders");
        let (a, b) = (root.join("a"), root.join("b"));
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        put(&a, "firered.wgba", &wgba(RAPID, false));
        put(&a, "com.flightrabbit.rapid.sav", b"folder-a");
        let in_b = put(&b, "rapid.wgba", &wgba(RAPID, false));
        put(&b, "rapid.sav", b"folder-b");
        let found = locate(&game(&in_b));
        assert_eq!(found.path, game(&b.join("com.flightrabbit.rapid.sav")), "다른 폴더는 그 폴더의 표준 파일");
        assert_eq!(std::fs::read(b.join("com.flightrabbit.rapid.sav")).unwrap(), b"folder-b");
        assert_eq!(std::fs::read(a.join("com.flightrabbit.rapid.sav")).unwrap(), b"folder-a", "다른 폴더 것은 그대로");
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn games_without_a_group_keep_their_own_save() {
        let dir = fresh("webgba-std-none");
        let other = put(&dir, "other.wgba", &wgba(OTHER, false));
        age(&put(&dir, "other.sav", b"other-save"), 0);
        let rom = put(&dir, "game.gba", b"rom");
        let found = locate(&game(&other));
        assert_eq!((found.path, found.group, found.copied), (game(&dir.join("other.sav")), None, None));
        assert_eq!(locate(&game(&rom)).path, game(&dir.join("game.sav")));
        assert_eq!(save_of(&game(&rom)), dir.join("game.sav"));

        let rapid = put(&dir, "firered.wgba", &wgba(RAPID, false));
        age(&put(&dir, "firered.sav", b"rapid-save"), 3600);
        assert_eq!(locate(&game(&rapid)).copied.as_deref(), Some("firered.sav"), "묶음 없는 게임 세이브는 더 새것이어도 후보가 아니다");
        assert_eq!(std::fs::read(dir.join("com.flightrabbit.rapid.sav")).unwrap(), b"rapid-save");
        assert_eq!(std::fs::read(dir.join("other.sav")).unwrap(), b"other-save");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn arcade_joins_the_rapid_standard_file() {
        let dir = fresh("webgba-std-arcade");
        put(&dir, "firered.wgba", &wgba(RAPID, false));
        put(&dir, "com.flightrabbit.rapid.sav", b"rapid");
        let arcade = put(&dir, "grand-arcade.wgba", &wgba(ARCADE, true));
        let found = locate(&game(&arcade));
        assert_eq!((found.path, found.copied), (game(&dir.join("com.flightrabbit.rapid.sav")), None));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn arcade_opened_first_takes_the_newest_rapid_save() {
        // 옛것 0: 표준 없이 새로(첫 저장 때 생김)
        let dir = fresh("webgba-std-arcade0");
        put(&dir, "firered.wgba", &wgba(RAPID, false));
        let arcade = put(&dir, "grand-arcade.wgba", &wgba(ARCADE, true));
        let none = locate(&game(&arcade));
        assert_eq!((none.path, none.copied), (game(&dir.join("com.flightrabbit.rapid.sav")), None));
        assert_eq!(files_in(&dir), ["firered.wgba", "grand-arcade.wgba"], "옛 세이브가 없으면 표준 없이 새로");
        std::fs::remove_dir_all(&dir).ok();

        // 옛것 1: 그 래피드 세이브
        let dir = fresh("webgba-std-arcade1");
        put(&dir, "firered.wgba", &wgba(RAPID, false));
        put(&dir, "firered.sav", b"rapid");
        let arcade = put(&dir, "grand-arcade.wgba", &wgba(ARCADE, true));
        assert_eq!(locate(&game(&arcade)).copied.as_deref(), Some("firered.sav"));
        assert_eq!(std::fs::read(dir.join("com.flightrabbit.rapid.sav")).unwrap(), b"rapid");
        std::fs::remove_dir_all(&dir).ok();

        // 옛것 2 이상: 래피드 세이브 중 가장 최근 것(아케이드 자기 옆 세이브가 더 새것이어도 래피드 것)
        let dir = fresh("webgba-std-arcade2");
        put(&dir, "firered.wgba", &wgba(RAPID, false));
        put(&dir, "pokemon-rapid-v.2.1.0.wgba", &wgba(RAPID_NEW, true));
        age(&put(&dir, "firered.sav", b"older"), 3600);
        age(&put(&dir, "pokemon-rapid-v.2.1.0.sav", b"newer"), 600);
        let arcade = put(&dir, "grand-arcade.wgba", &wgba(ARCADE, true));
        age(&put(&dir, "grand-arcade.sav", b"arcade-only"), 60);
        assert_eq!(locate(&game(&arcade)).copied.as_deref(), Some("pokemon-rapid-v.2.1.0.sav"));
        assert_eq!(std::fs::read(dir.join("com.flightrabbit.rapid.sav")).unwrap(), b"newer");
        assert_eq!(files_in(&dir).len(), 7, "원본 그대로");
        std::fs::remove_dir_all(&dir).ok();

        // 래피드 세이브가 없고 아케이드 자기 옆 세이브만: 그것
        let dir = fresh("webgba-std-arcade3");
        put(&dir, "firered.wgba", &wgba(RAPID, false));
        let arcade = put(&dir, "grand-arcade.wgba", &wgba(ARCADE, true));
        put(&dir, "grand-arcade.sav", b"arcade-only");
        assert_eq!(locate(&game(&arcade)).copied.as_deref(), Some("grand-arcade.sav"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn rapid_without_own_save_prefers_rapid_saves_over_arcade_ones() {
        let dir = fresh("webgba-std-rapid-arcade");
        let opened = put(&dir, "pokemon-rapid-v.2.2.0.wgba", &wgba(RAPID_NEW, true));
        put(&dir, "firered.wgba", &wgba(RAPID, false));
        age(&put(&dir, "firered.sav", b"rapid"), 3600);
        put(&dir, "grand-arcade.wgba", &wgba(ARCADE, true));
        age(&put(&dir, "grand-arcade.sav", b"arcade-only"), 60);
        assert_eq!(locate(&game(&opened)).copied.as_deref(), Some("firered.sav"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn last_run_rapid_wins_over_the_newer_save_file() {
        let set = |list: Vec<String>| TEST_RECENT.with(|r| *r.borrow_mut() = list);
        // 옛 래피드(firered.wgba)를 나중에 실행했지만 세이브 파일 시각은 새 래피드 것이 더 새것
        let dir = fresh("webgba-std-lastrun");
        let old_rapid = put(&dir, "firered.wgba", &wgba(RAPID, false));
        let new_rapid = put(&dir, "pokemon-rapid-v.2.1.0.wgba", &wgba(RAPID_NEW, true));
        age(&put(&dir, "firered.sav", b"last-run"), 3600);
        age(&put(&dir, "pokemon-rapid-v.2.1.0.sav", b"newer-file"), 60);
        let arcade = put(&dir, "grand-arcade.wgba", &wgba(ARCADE, true));
        set(vec![game(&old_rapid).replace('\\', "/").to_uppercase(), game(&new_rapid)]);
        assert_eq!(locate(&game(&arcade)).copied.as_deref(), Some("firered.sav"), "마지막에 실행한 래피드(경로 대소문자 · 빗금 달라도)");
        assert_eq!(std::fs::read(dir.join("com.flightrabbit.rapid.sav")).unwrap(), b"last-run");
        assert_eq!(files_in(&dir).len(), 6, "원본 그대로");
        std::fs::remove_dir_all(&dir).ok();

        // 목록에 있는 래피드가 목록에 없는 래피드보다 먼저 · 연 파일 옆 세이브가 없는 래피드도 같은 기준
        let dir = fresh("webgba-std-lastrun2");
        let opened = put(&dir, "rapid-new.wgba", &wgba(RAPID_NEW, true));
        let a = put(&dir, "a.wgba", &wgba(RAPID, false));
        put(&dir, "b.wgba", &wgba(RAPID, false));
        age(&put(&dir, "a.sav", b"in-list"), 3600);
        age(&put(&dir, "b.sav", b"not-in-list"), 60);
        set(vec![game(&a)]);
        assert_eq!(locate(&game(&opened)).copied.as_deref(), Some("a.sav"));
        std::fs::remove_dir_all(&dir).ok();

        // 목록을 지웠으면 세이브 파일 시각(0.14.0 과 같음)
        let dir = fresh("webgba-std-lastrun3");
        put(&dir, "a.wgba", &wgba(RAPID, false));
        put(&dir, "b.wgba", &wgba(RAPID, false));
        age(&put(&dir, "a.sav", b"older"), 3600);
        age(&put(&dir, "b.sav", b"newer"), 60);
        let arcade = put(&dir, "grand-arcade.wgba", &wgba(ARCADE, true));
        set(Vec::new());
        assert_eq!(locate(&game(&arcade)).copied.as_deref(), Some("b.sav"));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn file_named_like_the_standard_save_needs_no_copy() {
        let dir = fresh("webgba-std-samename");
        let rapid = put(&dir, "com.flightrabbit.rapid.wgba", &wgba(RAPID, false));
        let first = locate(&game(&rapid));
        assert_eq!((first.path, first.copied), (game(&dir.join("com.flightrabbit.rapid.sav")), None));
        put(&dir, "com.flightrabbit.rapid.sav", b"same");
        assert!(locate(&game(&rapid)).copied.is_none(), "옆 세이브가 곧 표준 파일");
        assert_eq!(files_in(&dir), ["com.flightrabbit.rapid.sav", "com.flightrabbit.rapid.wgba"]);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn empty_old_saves_are_not_copied() {
        let dir = fresh("webgba-std-empty");
        let rapid = put(&dir, "firered.wgba", &wgba(RAPID, false));
        put(&dir, "firered.sav", b"");
        let found = locate(&game(&rapid));
        assert_eq!((found.path, found.copied), (game(&dir.join("com.flightrabbit.rapid.sav")), None));
        assert_eq!(files_in(&dir), ["firered.sav", "firered.wgba"], "표준 파일은 첫 저장 때 생긴다");
        std::fs::remove_dir_all(&dir).ok();
    }
}
