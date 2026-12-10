//! 화면이 부르는 명령. 큰 바이트(롬·코어·세이브·상태)는 JSON 배열로 바꾸지 않고 원시 ArrayBuffer 로 오간다
//! (`ipc::Response` 로 보내고, 쓰기는 원시 본문 + 헤더로 받는다).

use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Runtime, WebviewWindow};

use crate::error::{Error, Result};
use crate::{config, files, picker, settings, store, ui, web};

/// 막히는 작업(파일·대화상자)은 주 Thread 밖에서.
async fn offload<T: Send + 'static>(job: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|e| Error::Window(crate::i18n::tr1("rs.taskStopped", e)))?
}

fn header(request: &Request<'_>, name: &str) -> Result<String> {
    let raw = request
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| Error::File(crate::i18n::tr1("rs.missingHeader", name)))?;
    Ok(ui::percent_decode(raw))
}

fn raw_body(request: &Request<'_>) -> Result<Vec<u8>> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(_) => Err(Error::File(crate::i18n::tr("rs.notBytes"))),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInfo {
    version: &'static str,
    bin_dir: String,
    state_dir: String,
    web_dir: String,
    log_dir: String,
    core_path: String,
    launch_file: Option<String>,
    settings: settings::Settings,
    app_dir: String,
    exe_name: String,
    updated_from: Option<String>,
    pictures_dir: String,
}

#[tauri::command]
pub fn runtime_info(state: tauri::State<'_, crate::AppState>) -> RuntimeInfo {
    RuntimeInfo {
        version: env!("CARGO_PKG_VERSION"),
        bin_dir: ui::bin_root().to_string_lossy().into_owned(),
        state_dir: ui::dir(ui::STATE_DIR).to_string_lossy().into_owned(),
        web_dir: ui::dir(ui::WEB_DIR).to_string_lossy().into_owned(),
        log_dir: ui::dir(ui::LOG_DIR).to_string_lossy().into_owned(),
        core_path: ui::dir(ui::CORE_DIR).join(ui::CORE_FILE).to_string_lossy().into_owned(),
        launch_file: state.take_launch_file(),
        settings: settings::load(),
        app_dir: ui::app_root().to_string_lossy().into_owned(),
        exe_name: crate::app_update::exe_name(),
        updated_from: crate::app_update::updated_from(),
        pictures_dir: files::pictures_dir().to_string_lossy().into_owned(),
    }
}

/* ── 창 ── */

#[tauri::command]
pub fn window_minimize<R: Runtime>(window: WebviewWindow<R>) {
    let _ = window.minimize();
}

#[tauri::command]
pub fn window_toggle_maximize<R: Runtime>(window: WebviewWindow<R>) -> bool {
    let maximized = window.is_maximized().unwrap_or(false);
    let _ = if maximized { window.unmaximize() } else { window.maximize() };
    !maximized
}

#[tauri::command]
pub fn window_is_maximized<R: Runtime>(window: WebviewWindow<R>) -> bool {
    window.is_maximized().unwrap_or(false)
}

/// 화면이 세이브를 마저 쓴 뒤 부른다. 위치를 기억하고 닫는다.
#[tauri::command]
pub fn window_close<R: Runtime>(window: WebviewWindow<R>) {
    crate::remember_spot(&window);
    let _ = window.destroy();
}

#[tauri::command]
pub fn toggle_devtools<R: Runtime>(window: WebviewWindow<R>) {
    if !settings::load().use_develop_kit {
        return;
    }
    if window.is_devtools_open() {
        window.close_devtools();
    } else {
        window.open_devtools();
    }
}

/* ── 설정 ── */

#[tauri::command]
pub fn prefs_get() -> serde_json::Value {
    config::prefs()
}

#[tauri::command]
pub fn prefs_set(patch: serde_json::Value) -> Result<()> {
    config::merge(patch)
}

/// 설정 창 SAVE 중 `setting.ini` 쪽 값(창이 가려지면 일시정지·개발자 도구). 다시 읽은 설정을 돌려준다.
#[tauri::command]
pub fn settings_save(patch: serde_json::Map<String, serde_json::Value>) -> Result<settings::Settings> {
    settings::save(&patch)
}

/// 표시 언어. Rust 가 만드는 글(오류·대화상자 형식 이름)도 바꾸고 `lang` 으로 기억한다.
#[tauri::command]
pub fn lang_set(lang: String) -> Result<String> {
    let id = crate::i18n::set(&lang);
    config::merge(serde_json::json!({ "lang": id }))?;
    crate::assoc::refresh_label();
    Ok(id.to_owned())
}

/* ── 파일 ── */

#[tauri::command]
pub async fn file_list(path: String) -> Result<Vec<files::Entry>> {
    offload(move || files::list(&path)).await
}

#[tauri::command]
pub async fn file_stat(path: String) -> Result<files::Entry> {
    offload(move || files::stat(&path)).await
}

#[tauri::command]
pub async fn file_read_bytes(path: String) -> Result<Response> {
    offload(move || std::fs::read(&path).map(Response::new).map_err(|e| Error::File(format!("{path}: {e}")))).await
}

#[tauri::command]
pub fn file_write_bytes(request: Request<'_>) -> Result<()> {
    let path = header(&request, "x-path")?;
    let bytes = raw_body(&request)?;
    files::write_atomic(std::path::Path::new(&path), &bytes)
}

/// 녹화 조각 이어 쓰기: x-first "1" 이면 새 파일, 아니면 끝에 붙인다.
#[tauri::command]
pub fn file_append_bytes(request: Request<'_>) -> Result<()> {
    let path = header(&request, "x-path")?;
    let first = header(&request, "x-first").map(|v| v == "1").unwrap_or(false);
    let bytes = raw_body(&request)?;
    files::append(std::path::Path::new(&path), &bytes, first)
}

#[tauri::command]
pub async fn rom_read(path: String) -> Result<Response> {
    offload(move || files::read_rom(&path).map(Response::new)).await
}

#[tauri::command]
pub async fn zip_list(path: String) -> Result<Vec<files::ZipItem>> {
    offload(move || files::zip_list(&path)).await
}

#[tauri::command]
pub async fn zip_extract(path: String, index: usize, target: String, overwrite: bool) -> Result<String> {
    offload(move || files::zip_extract(&path, index, &target, overwrite).map(str::to_owned)).await
}

#[tauri::command]
pub async fn open_link(url: String) -> Result<()> {
    offload(move || files::open_link(&url)).await
}

/// 코어 바이트. `bin/core/mgba_core.wasm`(앱 폴더에서 관리), 없으면 exe 내장본.
#[tauri::command]
pub async fn core_read<R: Runtime>(app: AppHandle<R>) -> Result<Response> {
    let path = ui::dir(ui::CORE_DIR).join(ui::CORE_FILE);
    offload(move || match std::fs::read(&path) {
        Ok(bytes) => Ok(Response::new(bytes)),
        Err(_) => app
            .asset_resolver()
            .get(format!("/bin/core/{}", ui::CORE_FILE))
            .map(|asset| Response::new(asset.bytes))
            .ok_or_else(|| Error::Game(crate::i18n::tr("rs.noCore"))),
    })
    .await
}

#[tauri::command]
pub async fn reveal_path(path: String) -> Result<()> {
    offload(move || files::reveal(&path)).await
}

/* ── 대화상자 ── */

#[tauri::command]
pub async fn pick_file<R: Runtime>(webview: WebviewWindow<R>, options: Option<picker::Options>) -> Result<Option<String>> {
    let owner = webview.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    offload(move || picker::file(options.unwrap_or_default(), owner)).await
}

#[tauri::command]
pub async fn pick_save<R: Runtime>(webview: WebviewWindow<R>, options: Option<picker::Options>) -> Result<Option<String>> {
    let owner = webview.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    offload(move || picker::save(options.unwrap_or_default(), owner)).await
}

#[tauri::command]
pub async fn pick_folder<R: Runtime>(webview: WebviewWindow<R>, options: Option<picker::Options>) -> Result<Option<String>> {
    let owner = webview.hwnd().map(|h| h.0 as isize).unwrap_or(0);
    offload(move || picker::folder(options.unwrap_or_default(), owner)).await
}

/* ── 세이브(연 파일 옆 `<이름>.sav` 또는 같은 폴더 표준 세이브, 그 파일을 직접 덮어씀) ── */

/// 열 때 세이브 자리를 정한다(표준 세이브 묶음이면 같은 폴더 표준 파일, 처음이면 옛 세이브를 복사). 이후 읽기·쓰기는 그 자리로.
#[tauri::command]
pub async fn save_locate(game: String) -> Result<store::Located> {
    offload(move || Ok(store::locate(&game))).await
}

#[tauri::command]
pub async fn save_read(game: String) -> Result<Response> {
    offload(move || store::read(&store::save_of(&game)).map(Response::new)).await
}

/// 게임이 쓴 세이브. 원시 본문 + 헤더 `x-game`(연 파일 경로).
#[tauri::command]
pub async fn save_write(request: Request<'_>) -> Result<store::Written> {
    let game = header(&request, "x-game")?;
    let bytes = raw_body(&request)?;
    let size = bytes.len();
    let done = offload(move || store::write(&store::save_of(&game), &bytes)).await?;
    // 게임에 따라 몇 초마다 세이브를 쓴다 — 같은 파일은 1분에 한 줄만.
    if done.action == "written" {
        if let Some(more) = crate::logging::every(&done.path, std::time::Duration::from_secs(60)) {
            let more = if more > 0 { format!(" · 지난 줄 뒤 {more}번 더 씀") } else { String::new() };
            crate::logging::write("INFO", &format!("[세이브] 씀 {} · {}KB{more}", done.path, size.div_ceil(1024)));
        }
    }
    Ok(done)
}

/// 메뉴 "세이브 가져오기": 고른 파일의 내용으로 지금 세이브(옆 `.sav` 또는 표준 파일)를 직접 덮어쓴다.
#[tauri::command]
pub async fn save_import(game: String, source: String) -> Result<store::Written> {
    offload(move || {
        let bytes = std::fs::read(&source).map_err(|e| Error::File(format!("{source}: {e}")))?;
        store::write(&store::save_of(&game), &bytes)
    })
    .await
}

#[tauri::command]
pub async fn save_path(game: String) -> Result<String> {
    offload(move || Ok(store::save_of(&game).to_string_lossy().into_owned())).await
}

/* ── 상태 슬롯 1~9(앱 안쪽) ── */

#[tauri::command]
pub async fn store_read(id: String, slot: u8) -> Result<Response> {
    offload(move || store::read_state(&id, slot).map(Response::new)).await
}

#[tauri::command]
pub fn store_write(request: Request<'_>) -> Result<()> {
    let id = header(&request, "x-store")?;
    let slot: u8 = header(&request, "x-slot")?.parse().map_err(|_| Error::File(crate::i18n::tr("rs.badSlotNumber")))?;
    let bytes = raw_body(&request)?;
    store::write_state(&id, slot, &bytes)
}

#[tauri::command]
pub fn store_slots(id: String) -> Result<Vec<store::Slot>> {
    store::slots(&id)
}

/* ── .wgba 연결 ── */

#[tauri::command]
pub fn assoc_status() -> crate::assoc::Status {
    crate::assoc::status()
}

/// 연결하거나 푼다. 고른 값을 `wgbaLink` 로 기억한다(켤 때 다시 연결할지).
#[tauri::command]
pub fn assoc_set(link: bool) -> Result<crate::assoc::Status> {
    if link {
        crate::assoc::link()?;
    } else {
        crate::assoc::unlink()?;
    }
    config::merge(serde_json::json!({ "wgbaLink": link }))?;
    Ok(crate::assoc::status())
}

/* ── 웹 빌드 ── */

#[tauri::command]
pub async fn web_inspect(path: String, rom_name: Option<String>, allow_net: Option<bool>) -> Result<web::Build> {
    let allow_net = allow_net.unwrap_or(false);
    offload(move || web::inspect(&path, rom_name.as_deref(), allow_net)).await
}

#[tauri::command]
pub fn web_set_rom(key: String, rom: Option<String>) -> Result<()> {
    web::set_rom(&key, rom)
}

/* ── webGBA 자체 업데이트 ── */

#[tauri::command]
pub fn app_update_stage(request: Request<'_>) -> Result<()> {
    let rel = header(&request, "x-path")?;
    let first = header(&request, "x-first").map(|v| v == "1").unwrap_or(false);
    let bytes = raw_body(&request)?;
    crate::app_update::stage(&rel, &bytes, first)
}

#[tauri::command]
pub async fn app_update_install(version: String, from: String, files: Vec<String>) -> Result<()> {
    offload(move || crate::app_update::install(&version, &from, &files)).await
}

#[tauri::command]
pub async fn app_update_finish() -> Result<()> {
    offload(|| {
        crate::app_update::cleanup();
        Ok(())
    })
    .await
}

/* ── 관리자 모드 롬 가져오기 ── */

#[derive(Clone, Serialize)]
pub struct FetchProgress {
    done: u64,
    total: u64,
}

/// presigned 주소 → `dir`(같은 폴더 목록의 지금 폴더, 없으면 exe 폴더) `<name>.wgba`(같은 이름이 있으면 ` (2)`). 주소는 기록에 남기지 않는다(서명 포함).
#[tauri::command]
pub async fn admin_fetch(url: String, name: String, size: u64, dir: Option<String>, on_progress: tauri::ipc::Channel<FetchProgress>) -> Result<String> {
    let loopback = settings::load().use_develop_kit;
    offload(move || {
        let mut on = |done: u64, total: u64| {
            let _ = on_progress.send(FetchProgress { done, total });
        };
        crate::admin_fetch::fetch(&url, &name, size, dir.as_deref(), loopback, &mut on).map(|path| path.display().to_string())
    })
    .await
}

/* ── 기록 ── */

#[tauri::command]
pub fn log_write(level: String, text: String) {
    crate::logging::write(&level, &text);
}

#[derive(Deserialize)]
pub struct LogLine {
    level: String,
    text: String,
    at: Option<f64>,
}

/// 화면이 모아 보낸 줄(시각은 화면 기준)과 화면 신호(`beat`, `logging::beat`).
#[tauri::command]
pub async fn log_lines(lines: Vec<LogLine>, beat: Option<bool>) {
    for line in lines {
        crate::logging::write_ms(line.at, &line.level, &line.text);
    }
    if let Some(on) = beat {
        crate::logging::beat(on);
    }
}
