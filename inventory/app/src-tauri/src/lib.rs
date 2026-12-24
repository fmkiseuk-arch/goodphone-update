//! 굳폰 재고 앱: 0단계 시험(찍기·사진에서 읽기)과 1단계 재고(로그인·입고·보내기 대기, [`inv`]).

mod inv;

use std::path::Path;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use goodphone_client::http::{SystemClock, Timeouts};
use goodphone_client::session::AppCore;
use goodphone_core::{Analysis, Listed, Read};
use tauri::Manager;

/// 읽은 바코드를 라벨별로 묶고 한 대씩 추정해요(공용 번호 규칙).
#[tauri::command]
fn analyze(reads: Vec<Read>) -> Analysis {
    goodphone_core::analyze(&reads)
}

/// 훑기 결과: 읽은 순서대로 박스를 나눠요(화면 가운데에서 한 대씩 읽어서 위치로는 못 나눠요).
#[tauri::command]
fn analyze_live(reads: Vec<Read>) -> Analysis {
    goodphone_core::analyze_live(&reads)
}

/// 사진 파일에서 읽기: 사진마다 따로 묶고(좌표가 사진마다 달라요) 같은 폰은 한 대로 합쳐요.
#[tauri::command]
fn analyze_photos(photos: Vec<Vec<Read>>) -> Analysis {
    goodphone_core::analyze_photos(&photos)
}

/// 번호와 사진 같이 보내기: 카톡 등으로 보내는 글(폰마다 `번호. 모델` 줄, 빈 줄, 일련번호만 있는 줄. 이름이 없으면 모델 코드. 이름이 있으면 모델별 대수).
#[tauri::command]
fn share_text(phones: Vec<Listed>, analysis: Analysis) -> String {
    goodphone_core::share_text(&phones, &analysis)
}

/// 시험 보고서를 찍은 사진과 같은 폴더(`scans_dir`)에 저장하고 파일 경로를 돌려줘요.
#[tauri::command]
fn save_report(dir: String, report: serde_json::Value) -> Result<String, String> {
    let dir = Path::new(&dir);
    if !dir.is_dir() {
        return Err("보고서를 둘 폴더가 없어요. 한 번 더 찍어 주세요.".into());
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_millis() as u64;
    let path = dir.join(goodphone_core::report_file_name(now));
    let text = serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| format!("보고서를 저장하지 못했어요: {e}"))?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_boxscan::init())
        .setup(|app| {
            // 1단계 재고: 앱 자료 폴더의 `inv`를 한 번 열고, 1분 보내기 고리를 켜요.
            // 못 열어도 앱은 켜요(멈추면 0단계까지 못 써요): 0단계는 그대로이고, 재고 명령은 inv_off 글로 답해요.
            let core = app
                .path()
                .app_data_dir()
                .ok()
                .and_then(|d| AppCore::open(&d.join("inv"), None, Timeouts::default(), Arc::new(SystemClock)).ok())
                .map(Arc::new);
            app.manage(inv::Inv(core.clone()));
            app.manage(inv::Told::default());
            if let Some(core) = core {
                inv::start_loop(app.handle().clone(), core);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            analyze,
            analyze_live,
            analyze_photos,
            share_text,
            save_report,
            inv::inv_status,
            inv::inv_login,
            inv::inv_login_wait,
            inv::inv_logout,
            inv::inv_me,
            inv::inv_lists,
            inv::inv_draft_get,
            inv::inv_draft_new,
            inv::inv_draft_save,
            inv::inv_draft_begin_scan,
            inv::inv_draft_attach,
            inv::inv_draft_drop,
            inv::inv_check,
            inv::inv_register,
            inv::inv_take_warning,
            inv::inv_outbox,
            inv::inv_fix,
            inv::inv_kakao,
            inv::inv_lookup,
            inv::inv_recent,
            inv::inv_set_address,
            inv::inv_pump,
            inv::inv_app_opened,
            inv::inv_new_id,
            inv::inv_look,
            inv::inv_act,
            inv::inv_act_draft,
            inv::inv_act_set,
            inv::inv_act_begin_scan,
            inv::inv_act_attach,
            inv::inv_incoming,
            inv::inv_stock,
            inv::inv_kakao_move,
            inv::inv_stocktake_get,
            inv::inv_stocktake_new,
            inv::inv_stocktake_begin_scan,
            inv::inv_stocktake_attach,
            inv::inv_stocktake_finish,
            inv::inv_stocktake_drop,
            inv::inv_stocktake_last,
            inv::inv_stocktake_refind_begin,
            inv::inv_stocktake_refind_attach,
            inv::inv_stocktake_refind_view,
            inv::inv_stocktake_found_send,
            inv::inv_stocktake_remove,
            inv::inv_stocktake_set_place,
            inv::inv_sales_sync,
            inv::inv_sales_stored,
            inv::inv_sales_prefetch,
            inv::inv_sales_detail,
            inv::inv_sales_img,
            inv::inv_sales_favs,
            inv::inv_sales_favs_put,
            inv::inv_slip_post,
            inv::inv_slip_mine,
            inv::inv_slip_get,
            inv::inv_slip_serial,
            inv::inv_slip_lists,
            inv::inv_price,
        ])
        .run(tauri::generate_context!())
        .expect("앱을 시작하지 못했어요");
}
