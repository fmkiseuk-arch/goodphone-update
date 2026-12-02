//! 굳폰 재고 앱(지금은 0단계 시험 앱).

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_boxscan::init())
        .run(tauri::generate_context!())
        .expect("앱을 시작하지 못했어요");
}
