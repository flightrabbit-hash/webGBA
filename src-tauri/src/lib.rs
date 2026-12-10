//! webGBA — Tauri 2 웹뷰로 도는 GBA 실행기. 구조는 아비터를 따른다.
//!
//! ```text
//!   webgba.exe 옆 bin/  core/ · ini/ · log/ · state/ · web/ · webview/   (세이브는 연 파일 옆 <이름>.sav)
//!            │  invoke()              ▲  event / DOM 이벤트
//!            ▼                        │
//!   ┌────────────────────────────────────────┐
//!   │ bridge::commands      bridge::events   │  ← 유일한 접점
//!   ├────────────────────────────────────────┤
//!   │ files (롬·폴더 목록)  store (세이브·상태)  │
//!   │ web (웹 빌드 출처 game.<키>.localhost)    │
//!   │ ui (화면 서빙·앱 폴더·본 창)  picker     │
//!   └────────────────────────────────────────┘
//! ```
//!
//! 게임 실행(코어·키·소리·프레임)은 모두 웹뷰가 한다. Rust 는 파일과 창만 맡는다.

mod admin_fetch;
mod app_update;
mod assoc;
mod bridge;
mod config;
mod embed;
mod error;
mod files;
mod i18n;
mod logging;
mod picker;
mod settings;
mod store;
mod ui;
mod web;

use std::sync::Mutex;

use tauri::{Emitter, Manager, Runtime, WindowEvent};

/// 앱 상태. 첫 실행 인자로 받은 파일은 화면이 뜬 뒤 `runtime_info` 로 한 번 넘긴다.
pub struct AppState {
    launch_file: Mutex<Option<String>>,
}

impl AppState {
    pub fn take_launch_file(&self) -> Option<String> {
        self.launch_file.lock().unwrap_or_else(|p| p.into_inner()).take()
    }
}

/// 실행 인자의 열 파일(전체 경로). `[0]`(exe)과 플래그·없는 경로는 건너뛴다.
/// 상대 경로는 실행한 쪽의 작업 폴더 `cwd` 기준(두 번째 실행은 켜진 앱이 아니라 넘겨받은 `cwd`).
fn launched_file(argv: &[String], cwd: &std::path::Path) -> Option<String> {
    argv.iter()
        .skip(1)
        .filter(|a| !a.is_empty() && !a.starts_with('-'))
        .filter_map(|a| std::path::absolute(cwd.join(a)).ok())
        .find(|p| p.exists())
        .map(|p| p.to_string_lossy().into_owned())
}

/// 창 위치를 기억한다(닫을 때).
pub fn remember_spot<R: Runtime>(window: &tauri::WebviewWindow<R>) {
    let maximized = window.is_maximized().unwrap_or(false);
    let scale = window.scale_factor().unwrap_or(1.0).max(0.1);
    let (Ok(pos), Ok(size)) = (window.outer_position(), window.inner_size()) else {
        return;
    };
    let previous = config::window_spot();
    let spot = if maximized {
        match previous {
            Some(mut keep) => {
                keep.maximized = true;
                keep
            }
            None => return,
        }
    } else {
        config::WindowSpot {
            x: pos.x as f64 / scale,
            y: pos.y as f64 / scale,
            width: size.width as f64 / scale,
            height: size.height as f64 / scale,
            maximized: false,
        }
    };
    config::set_window_spot(spot);
}

fn restore_main<R: Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
}

/// 파일을 놓은 뒤 본 창을 앞으로(키 입력이 탐색기에 남지 않게, 결정 341 가). 놓는 자리가 WebView2 내용 창이라
/// Windows 가 직접 전환을 거절하므로 Tauri 기본 `set_focus`(거절 시 tao 방식으로 넘김)를 쓴다.
fn front_after_drop<R: Runtime>(window: &tauri::WebviewWindow<R>) -> &'static str {
    if window.is_minimized().unwrap_or(false) {
        let _ = window.unminimize();
    }
    if is_foreground(window) {
        return "이미 앞";
    }
    let _ = window.set_focus();
    if is_foreground(window) {
        "앞으로"
    } else {
        "전환 안 됨"
    }
}

#[cfg(windows)]
fn is_foreground<R: Runtime>(window: &tauri::WebviewWindow<R>) -> bool {
    use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
    // SAFETY: 인자 없는 조회.
    window.hwnd().map(|hwnd| unsafe { GetForegroundWindow() } == hwnd).unwrap_or(false)
}

#[cfg(not(windows))]
fn is_foreground<R: Runtime>(window: &tauri::WebviewWindow<R>) -> bool {
    window.is_focused().unwrap_or(false)
}

/// 창 이벤트: 끌어 놓기 → 화면 DOM 이벤트, 닫기 요청 → 화면이 세이브를 마저 쓰게, 최대화 → 버튼 모양.
fn window_events<R: Runtime>() -> impl Fn(&tauri::Window<R>, &WindowEvent) + Send + Sync + 'static {
    let last_max: Mutex<Option<bool>> = Mutex::new(None);
    let last_min = std::sync::atomic::AtomicBool::new(false);
    move |window, event| {
        let Some(webview) = window.app_handle().get_webview_window(window.label()) else { return };
        match event {
            WindowEvent::DragDrop(drop) => match drop {
                tauri::DragDropEvent::Enter { position, .. } | tauri::DragDropEvent::Over { position } => {
                    bridge::events::os_drag(&webview, Some((position.x, position.y)));
                }
                tauri::DragDropEvent::Drop { paths, position } => {
                    let paths: Vec<String> = paths.iter().map(|p| p.to_string_lossy().into_owned()).collect();
                    if !paths.is_empty() {
                        logging::write("INFO", &format!("[창] 끌어 놓기 {}개 → 창 {}", paths.len(), front_after_drop(&webview)));
                    }
                    bridge::events::os_drop(&webview, paths, (position.x, position.y));
                }
                tauri::DragDropEvent::Leave => bridge::events::os_drag(&webview, None),
                _ => {}
            },
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = webview.emit_to(window.label(), bridge::events::CLOSE_REQUESTED, ());
                // 화면이 응답하지 않아도 3초 뒤에는 닫는다.
                let handle = webview.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(3));
                    remember_spot(&handle);
                    let _ = handle.destroy();
                });
            }
            WindowEvent::Resized(_) => {
                // 최소화해도 웹뷰는 보임·초점을 그대로 두어(visibilitychange·blur 없음) 화면 쪽에서는 알 수 없다.
                let minimized = window.is_minimized().unwrap_or(false);
                if last_min.swap(minimized, std::sync::atomic::Ordering::Relaxed) != minimized {
                    logging::write("INFO", if minimized { "[실행] 창 최소화" } else { "[실행] 창 최소화 풀림" });
                }
                let Ok(maximized) = window.is_maximized() else { return };
                let mut seen = last_max.lock().unwrap_or_else(|p| p.into_inner());
                if *seen != Some(maximized) {
                    *seen = Some(maximized);
                    let _ = window.emit_to(window.label(), bridge::events::WINDOW_MAXIMIZED, maximized);
                }
            }
            _ => {}
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if app_update::early() {
        return;
    }
    tauri::Builder::default()
        // 두 번째 실행은 기존 창만 보이고, 넘겨받은 파일을 연다. 반드시 첫 번째로 등록한다.
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            restore_main(app);
            let file = launched_file(&argv, std::path::Path::new(&cwd));
            logging::write("INFO", &format!("[앱] 두 번째 실행 → 켜진 창으로{}", file.as_deref().map(|f| format!(" · 파일 {f}")).unwrap_or_default()));
            if let Some(file) = file {
                bridge::events::open_file(app, &file);
            }
        }))
        .register_uri_scheme_protocol(ui::SCHEME, ui::serve)
        // 웹 빌드 wasm 은 수십 MB 라 주 Thread 를 막지 않게 따로 읽는다.
        .register_asynchronous_uri_scheme_protocol(web::SCHEME, |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            std::thread::spawn(move || responder.respond(web::serve(&app, request)));
        })
        .on_window_event(window_events())
        .invoke_handler(tauri::generate_handler![
            bridge::commands::runtime_info,
            bridge::commands::admin_fetch,
            bridge::commands::window_minimize,
            bridge::commands::window_toggle_maximize,
            bridge::commands::window_is_maximized,
            bridge::commands::window_close,
            bridge::commands::toggle_devtools,
            bridge::commands::prefs_get,
            bridge::commands::prefs_set,
            bridge::commands::settings_save,
            bridge::commands::lang_set,
            bridge::commands::file_list,
            bridge::commands::file_stat,
            bridge::commands::file_read_bytes,
            bridge::commands::file_write_bytes,
            bridge::commands::file_append_bytes,
            bridge::commands::rom_read,
            bridge::commands::zip_list,
            bridge::commands::zip_extract,
            bridge::commands::open_link,
            bridge::commands::core_read,
            bridge::commands::reveal_path,
            bridge::commands::pick_file,
            bridge::commands::pick_save,
            bridge::commands::pick_folder,
            bridge::commands::save_locate,
            bridge::commands::save_read,
            bridge::commands::save_write,
            bridge::commands::save_import,
            bridge::commands::save_path,
            bridge::commands::store_read,
            bridge::commands::store_write,
            bridge::commands::store_slots,
            bridge::commands::assoc_status,
            bridge::commands::assoc_set,
            bridge::commands::web_inspect,
            bridge::commands::web_set_rom,
            bridge::commands::app_update_stage,
            bridge::commands::app_update_install,
            bridge::commands::app_update_finish,
            bridge::commands::log_write,
            bridge::commands::log_lines,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            ui::ensure_layout(&handle);
            logging::write("INFO", &format!("[앱] webGBA {} 시작 · 앱 폴더 {} · 프로세스 {}", env!("CARGO_PKG_VERSION"), ui::bin_root().display(), std::process::id()));
            // 업데이트 뒤 실행은 화면이 다 뜬 뒤 정리(app_update_finish), 보통 실행은 남은 단계 폴더·.old 를 지금.
            match app_update::updated_from() {
                Some(from) => logging::write("INFO", &format!("[앱] 업데이트 뒤 실행 {from} → {}", env!("CARGO_PKG_VERSION"))),
                None => app_update::cleanup(),
            }
            // 오류·대화상자 형식 이름·.wgba 형식 이름을 지난번 언어로(연결보다 먼저).
            i18n::set(config::prefs().get("lang").and_then(|v| v.as_str()).unwrap_or("ko"));
            // .wgba 를 이 exe 로 연결(해제를 고르지 않았으면). 폴더를 옮겨도 켤 때 고쳐 쓴다.
            assoc::ensure_on_start();

            app.manage(AppState {
                launch_file: Mutex::new(launched_file(&std::env::args().collect::<Vec<_>>(), &std::env::current_dir().unwrap_or_default())),
            });

            let ini = settings::load();
            ui::open_main_window(&handle, &ini, config::window_spot())?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("webGBA 를 시작하지 못했습니다")
        .run(|_, event| {
            if let tauri::RunEvent::Exit = event {
                logging::write("INFO", &format!("[앱] webGBA {} 종료", env!("CARGO_PKG_VERSION")));
                logging::flush(true);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::launched_file;

    #[test]
    fn launched_file_resolves_against_the_callers_folder() {
        let root = std::env::temp_dir().join(format!("webgba-launch-{}", std::process::id()));
        let app = root.join("webGBA");
        let other = root.join("다른 폴더 롬");
        std::fs::create_dir_all(&app).unwrap();
        std::fs::create_dir_all(&other).unwrap();
        std::fs::write(app.join("게임.gba"), b"root").unwrap();
        std::fs::write(other.join("게임.gba"), b"other").unwrap();
        let args = |a: &str| vec!["webgba.exe".to_string(), "--flag".to_string(), String::new(), a.to_string()];
        let want = other.join("게임.gba").to_string_lossy().into_owned();
        assert_eq!(launched_file(&args("게임.gba"), &other).as_deref(), Some(want.as_str()), "상대 경로 = 실행한 쪽 폴더(켜진 앱 폴더의 같은 이름 아님)");
        assert_eq!(launched_file(&args(r".\게임.gba"), &other).as_deref(), Some(want.as_str()), "점 경로도 전체 경로로");
        assert_eq!(launched_file(&args(r"..\다른 폴더 롬\게임.gba"), &app).as_deref(), Some(want.as_str()), "위 폴더 경로는 정리");
        assert_eq!(launched_file(&args(&want), &app).as_deref(), Some(want.as_str()), "전체 경로는 그대로");
        assert_eq!(launched_file(&args("없는.gba"), &other), None, "없는 파일");
        assert_eq!(launched_file(&["webgba.exe".to_string(), String::new()], &other), None, "빈 인자는 폴더로 보지 않음");
        std::fs::remove_dir_all(&root).ok();
    }
}
