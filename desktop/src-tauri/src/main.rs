// HWP 간편 뷰어 — Windows 셸.
// 화면·엔진은 공통 web/ 모듈이 전부 맡고, 여기서는 창을 띄우고
// ① 앱 밖으로 나가는 탐색을 막고 ② 파일 연결(더블클릭)로 받은 문서 하나를 화면에 넘긴다.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::ipc::Response;
use tauri::{State, Url, WebviewUrl, WebviewWindowBuilder};

/// 실행 인자로 받은 문서. 화면은 이 파일만 읽을 수 있다(임의 경로 읽기 명령은 두지 않는다).
struct Opened(Mutex<Option<PathBuf>>);

fn is_hwp(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.eq_ignore_ascii_case("hwp") || e.eq_ignore_ascii_case("hwpx"))
        .unwrap_or(false)
}

fn hwp_from_args() -> Option<PathBuf> {
    std::env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .find(|p| is_hwp(p) && p.is_file())
}

/// 앱 내부 자산 주소인가. 그 밖의 주소(웹 사이트 등)로는 창이 이동하지 못하게 한다.
fn is_app_url(url: &Url) -> bool {
    match url.scheme() {
        "tauri" => true,
        "http" | "https" => url.host_str() == Some("tauri.localhost"),
        "about" => url.as_str() == "about:blank",
        _ => false,
    }
}

#[tauri::command]
fn opened_file_name(state: State<'_, Opened>) -> Option<String> {
    let guard = state.0.lock().ok()?;
    guard.as_ref()?.file_name().map(|n| n.to_string_lossy().into_owned())
}

/// 받은 문서의 바이트를 한 번만 내준다(다시 부르면 없다).
#[tauri::command]
fn take_opened_file(state: State<'_, Opened>) -> Result<Response, String> {
    let path = state
        .0
        .lock()
        .map_err(|_| "내부 오류".to_string())?
        .take()
        .ok_or_else(|| "열린 파일이 없습니다".to_string())?;
    std::fs::read(&path)
        .map(Response::new)
        .map_err(|_| "파일을 읽지 못했습니다".to_string())
}

fn main() {
    tauri::Builder::default()
        .manage(Opened(Mutex::new(hwp_from_args())))
        .invoke_handler(tauri::generate_handler![opened_file_name, take_opened_file])
        .setup(|app| {
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("HWP 간편 뷰어")
                .inner_size(1100.0, 900.0)
                .min_inner_size(480.0, 400.0)
                .on_navigation(is_app_url)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("HWP 간편 뷰어를 시작하지 못했습니다");
}
