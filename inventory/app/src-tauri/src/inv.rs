//! 1단계 재고: 화면이 `invoke`로 부르는 명령과 1분 보내기 고리.
//!
//! 명령은 모두 `async`이고 일은 `spawn_blocking`에서 해요(네트워크가 화면을 멈추지 않게).
//! 실패는 `{code, message, retry_after_s}` 모양으로 돌려줘요. 열쇠·대기표는 화면으로 보내지 않아요.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use goodphone_client::act::{ActDraft, ActRequest};
use goodphone_client::draft::Draft;
use goodphone_client::http::Shown;
use goodphone_client::outbox::FixAction;
use goodphone_client::session::{AppCore, LoginOutcome};
use goodphone_client::stocktake::stocktake_lines;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State};

/// 펌프가 무엇이든 바꾸면 보내는 이벤트(값은 `inv_status`와 같아요).
pub const CHANGED: &str = "inv://changed";

/// 1분 고리의 쉬는 시간.
const LOOP_EVERY: Duration = Duration::from_secs(60);

type Core<'a> = State<'a, Inv>;
type Answer = Result<Value, Value>;

/// 재고 쪽을 열지 못했을 때 명령의 답 글(0단계는 그대로 써요).
const INV_OFF: &str = "재고 앱을 열지 못했어요. 폰 저장 공간을 비우고 앱을 완전히 껐다가(최근 앱 목록에서 밀어서 끄기) 다시 켜 주세요. [그냥 찍기(0단계 시험)]는 쓸 수 있어요";

/// 재고 쪽. 열지 못했으면 `None`이고, 그때 재고 명령은 모두 `{code: "inv_off", message}`로 답해요(앱은 멈추지 않아요).
pub struct Inv(pub Option<Arc<AppCore>>);

fn core_of(c: &Core<'_>) -> Result<Arc<AppCore>, Value> {
    c.0.clone().ok_or_else(|| shown(Shown::new("inv_off", INV_OFF)))
}

/// 마지막으로 알린 `inv_status`(같으면 다시 알리지 않아요).
#[derive(Default)]
pub struct Told(Mutex<Option<Value>>);

fn shown(e: Shown) -> Value {
    json!(e)
}

fn to_value<T: serde::Serialize>(v: T) -> Value {
    serde_json::to_value(v).unwrap_or(Value::Null)
}

/// `spawn_blocking`이 끝나지 못했을 때(앱 안의 문제).
fn join_failed() -> Value {
    shown(Shown::new("internal", "앱 안에서 문제가 생겼어요. 한 번 더 해 주세요"))
}

fn login_answer(r: Result<LoginOutcome, Shown>) -> Answer {
    match r {
        Ok(LoginOutcome::Ok(me)) => Ok(json!({"state": "ok", "me": me})),
        Ok(LoginOutcome::Pending { message }) => Ok(json!({"state": "pending", "message": message})),
        Err(e) => Err(shown(e)),
    }
}

/// 펌프 한 번 뒤: 바뀐 것이 있으면(받음·고칠 것 있음, 또는 첫 화면 상태가 달라짐) `inv://changed`.
fn tell(app: &AppHandle, core: &AppCore, moved: bool) {
    let status = core.status();
    let told = app.state::<Told>();
    let mut last = told.0.lock().unwrap_or_else(|p| p.into_inner());
    if moved || last.as_ref() != Some(&status) {
        *last = Some(status.clone());
        let _ = app.emit(CHANGED, status);
    }
}

/// 받을 이동 수를 고쳐요(사람 있는 기기 열쇠일 때만, 실패는 무시). 첫 화면 단추가 `status.incoming`을 써요.
fn refresh_incoming(core: &AppCore) {
    let person = core.store().local().me.map(|m| !m["person"].is_null()).unwrap_or(false);
    if person && core.store().keys().device.is_some() {
        let _ = core.incoming(None);
    }
}

fn pump_and_tell(app: &AppHandle, core: &AppCore) -> Value {
    let p = core.pump();
    tell(app, core, p.received > 0 || p.needs_fix > 0);
    to_value(p)
}

/// 최근 앱 목록 화면 가리기(관리자 [설정] ⑩)를 폰에 맞춰요: 마지막으로 받은 `hello` 값이에요. 못 바꿔도 앱은 그대로 써요.
fn apply_hide_recents(app: &AppHandle, core: &AppCore) {
    use tauri_plugin_boxscan::BoxscanExt;
    let _ = app.boxscan().set_hide_recents(core.hide_recents());
}

/// 켜자마자 적어 둔 화면 가리기 + `app_opened`(새 화면 가리기 값) + 받을 이동 수 + 펌프, 그 뒤 60초마다 받을 이동 수 + 펌프.
pub fn start_loop(app: AppHandle, core: Arc<AppCore>) {
    tauri::async_runtime::spawn(async move {
        let (a, c) = (app.clone(), core.clone());
        let _ = tauri::async_runtime::spawn_blocking(move || {
            apply_hide_recents(&a, &c);
            c.app_opened();
            apply_hide_recents(&a, &c);
            refresh_incoming(&c);
            pump_and_tell(&a, &c);
        })
        .await;
        loop {
            let (a, c) = (app.clone(), core.clone());
            let _ = tauri::async_runtime::spawn_blocking(move || {
                std::thread::sleep(LOOP_EVERY);
                refresh_incoming(&c);
                pump_and_tell(&a, &c);
            })
            .await;
        }
    });
}

/// 첫 화면 상태(`status`).
#[tauri::command]
pub async fn inv_status(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || Ok(core.status())).await.map_err(|_| join_failed())?
}

/// 로그인. 답은 `{state: "ok", me}` 또는 `{state: "pending", message}`. 공용 폰의 묶음 로그인은 `batchId`.
#[tauri::command]
pub async fn inv_login(core: Core<'_>, name: String, pin: String, batch_id: Option<String>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || login_answer(core.login(&name, &pin, batch_id.as_deref())))
        .await
        .map_err(|_| join_failed())?
}

/// 관리자 승인 기다리기(30초마다).
#[tauri::command]
pub async fn inv_login_wait(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || login_answer(core.login_wait())).await.map_err(|_| join_failed())?
}

/// 로그아웃. 보내기 대기가 남으면 `{code: "unsent", message, unsent, unreadable}`로 막혀요(`confirms: 2`면 버리고 나가요).
#[tauri::command]
pub async fn inv_logout(core: Core<'_>, confirms: u8) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || match core.logout(confirms) {
        Ok(()) => Ok(Value::Null),
        Err(b) => Err(json!({
            "code": "unsent", "message": b.message, "retry_after_s": null,
            "unsent": b.unsent, "actions": b.actions, "unreadable": b.unreadable,
        })),
    })
    .await
    .map_err(|_| join_failed())?
}

#[tauri::command]
pub async fn inv_me(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.me().map(to_value).map_err(shown)).await.map_err(|_| join_failed())?
}

#[tauri::command]
pub async fn inv_lists(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.lists().map_err(shown)).await.map_err(|_| join_failed())?
}

/// 만들던 입고(없으면 `null`).
#[tauri::command]
pub async fn inv_draft_get(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || Ok(to_value(core.draft()))).await.map_err(|_| join_failed())?
}

#[tauri::command]
pub async fn inv_draft_new(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || Ok(to_value(core.draft_new()))).await.map_err(|_| join_failed())?
}

#[tauri::command]
pub async fn inv_draft_save(core: Core<'_>, draft: Draft) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.draft_save(&draft).map(|_| Value::Null).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

#[tauri::command]
pub async fn inv_draft_begin_scan(core: Core<'_>, carrier: String) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.draft_begin_scan(&carrier).map(to_value).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// 스캐너 결과(`scan_live`·`pending_result`의 `live`)를 초안에 붙여요.
#[tauri::command]
pub async fn inv_draft_attach(core: Core<'_>, scan: Value) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.draft_attach(scan).map(to_value).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

#[tauri::command]
pub async fn inv_draft_drop(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || {
        core.draft_drop();
        Ok(Value::Null)
    })
    .await
    .map_err(|_| join_failed())?
}

#[tauri::command]
pub async fn inv_check(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.check().map_err(shown)).await.map_err(|_| join_failed())?
}

/// [등록]. 답은 보내기 대기의 그 묶음 한 줄(`inv_outbox`와 같은 모양). 거절은 `{code, message, numbers}`.
#[tauri::command]
pub async fn inv_register(core: Core<'_>, retyped: BTreeMap<String, String>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || match core.register(&retyped) {
        Ok(item) => Ok(core
            .outbox_view()
            .into_iter()
            .find(|row| row["batch_id"] == item.batch_id.as_str())
            .unwrap_or_else(|| json!({"batch_id": item.batch_id, "state": "sending"}))),
        Err(r) => Err(json!({"code": r.code, "message": r.message, "numbers": r.numbers, "retry_after_s": null})),
    })
    .await
    .map_err(|_| join_failed())?
}

/// 한 번 띄울 알림 글(없으면 `null`).
#[tauri::command]
pub async fn inv_take_warning(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || Ok(to_value(core.take_warning()))).await.map_err(|_| join_failed())?
}

#[tauri::command]
pub async fn inv_outbox(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || Ok(Value::Array(core.outbox_view()))).await.map_err(|_| join_failed())?
}

/// '고칠 것 있음'의 단추. `action`: `"Resend"` · `{"ChoosePlace":{place_id, reason}}` · `{"DropBlocked":{count_reason}}` ·
/// `"AsMe"` · `"BackToDraft"` · `{"Discard":{confirms}}`.
#[tauri::command]
pub async fn inv_fix(core: Core<'_>, batch_id: String, action: FixAction) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.fix(&batch_id, action).map(|_| Value::Null).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// 카톡으로 보낼 글(받은 묶음이 아니면 `null`).
#[tauri::command]
pub async fn inv_kakao(core: Core<'_>, batch_id: String) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || Ok(to_value(core.kakao(&batch_id)))).await.map_err(|_| join_failed())?
}

/// 번호 찾기: 번호마다 서버 답, 실패면 `{error: {code, message, retry_after_s}}`.
#[tauri::command]
pub async fn inv_lookup(core: Core<'_>, inputs: Vec<String>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || {
        Ok(Value::Array(
            core.lookup(&inputs)
                .into_iter()
                .map(|r| match r {
                    Ok(v) => v,
                    Err(e) => json!({ "error": e }),
                })
                .collect(),
        ))
    })
    .await
    .map_err(|_| join_failed())?
}

#[tauri::command]
pub async fn inv_recent(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.recent().map_err(shown)).await.map_err(|_| join_failed())?
}

/// 주소 바꾸기(글 칸·QR). 답은 저장한 주소.
#[tauri::command]
pub async fn inv_set_address(core: Core<'_>, input: String) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.set_address(&input).map(Value::String).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// 지금 펌프 한 번(화면으로 돌아올 때).
#[tauri::command]
pub async fn inv_pump(app: AppHandle, core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || Ok(pump_and_tell(&app, &core))).await.map_err(|_| join_failed())?
}

/// 앱을 열거나 화면으로 돌아왔을 때(`hello`·`me`·사진 목록 다시 묻기).
#[tauri::command]
pub async fn inv_app_opened(app: AppHandle, core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || {
        core.app_opened();
        apply_hide_recents(&app, &core);
        tell(&app, &core, false);
        Ok(Value::Null)
    })
    .await
    .map_err(|_| join_failed())?
}

/// 새 일 번호(UUID v4). [찍어서 처리]는 단추를 누를 때(공용 폰은 [이름 넣고 처리] 때) 받아요.
#[tauri::command]
pub async fn inv_new_id() -> Answer {
    tauri::async_runtime::spawn_blocking(|| Ok(json!(goodphone_client::ids::uuid_v4()))).await.map_err(|_| join_failed())?
}

/// 찍은 번호를 `look`해서 줄로 묶은 보기 `{place, offline, shared, note, rows}`.
#[tauri::command]
pub async fn inv_look(core: Core<'_>, units: Vec<Value>, place_id: Option<i64>, action_id: Option<String>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.look_view(&units, place_id, action_id.as_deref()).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// 일 하나를 보내기 대기에 넣고 한 번 보내요. 답은 `{row, answer}`.
#[tauri::command]
pub async fn inv_act(app: AppHandle, core: Core<'_>, req: ActRequest) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || {
        let r = core.act(req).map_err(shown);
        tell(&app, &core, true);
        r
    })
    .await
    .map_err(|_| join_failed())?
}

/// [찍어서 처리]의 찍기 초안.
#[tauri::command]
pub async fn inv_act_draft(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || Ok(to_value(core.act_draft_view()))).await.map_err(|_| join_failed())?
}

#[tauri::command]
pub async fn inv_act_set(core: Core<'_>, draft: ActDraft) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.act_set(&draft).map(|_| Value::Null).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// 카메라를 열기 전에 불러요(앱이 꺼졌다 켜지면 남은 찍기 결과를 이 초안에 붙여요).
#[tauri::command]
pub async fn inv_act_begin_scan(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.act_begin_scan().map(|_| Value::Null).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// 찍기 결과를 [찍어서 처리] 초안에 붙여요.
#[tauri::command]
pub async fn inv_act_attach(core: Core<'_>, scan: Value) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.act_attach(scan).map(to_value).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// 받을 이동 `{place, note, moves}`(이동마다 `title`·`sub`·폰마다 `line`). 공용 폰이면 이름·비밀번호를 넣은 일 번호를 같이 줘요.
#[tauri::command]
pub async fn inv_incoming(core: Core<'_>, action_id: Option<String>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.incoming(action_id.as_deref()).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// 모델 찾기 `{place, rows:[{title, places, extra}], more_note}`. 글이 짧거나 길면 서버를 부르지 않고 `bad_query`.
#[tauri::command]
pub async fn inv_stock(core: Core<'_>, q: String) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.stock_search(&q).map_err(shown)).await.map_err(|_| join_failed())?
}

/// 받은 보내기 일의 카톡 글(받은 `send` 줄이 아니면 `null`).
#[tauri::command]
pub async fn inv_kakao_move(core: Core<'_>, action_id: String) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || Ok(to_value(core.kakao_move(&action_id)))).await.map_err(|_| join_failed())?
}

/// 하던 재고조사 초안(없으면 `null`).
#[tauri::command]
pub async fn inv_stocktake_get(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || Ok(to_value(core.stocktake_get()))).await.map_err(|_| join_failed())?
}

/// 새 재고조사(하던 조사가 있으면 `stocktake_exists`).
#[tauri::command]
pub async fn inv_stocktake_new(core: Core<'_>, place_id: i64, supplier_id: Option<i64>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.stocktake_new(place_id, supplier_id).map(to_value).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// 재고조사 찍기 전에 불러요(앱이 꺼졌다 켜지면 남은 찍기 결과를 조사 초안에 붙여요).
#[tauri::command]
pub async fn inv_stocktake_begin_scan(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.stocktake_begin_scan().map(|_| Value::Null).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// 찍기 결과를 조사 초안에 붙여요.
#[tauri::command]
pub async fn inv_stocktake_attach(core: Core<'_>, scan: Value) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.stocktake_attach(scan).map(to_value).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// [끝내기]: 결과 글 `{counts, pending, changed, groups}`.
#[tauri::command]
pub async fn inv_stocktake_finish(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.stocktake_finish().map(|v| stocktake_lines(&v)).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// [버리기]: 조사 초안을 지워요.
#[tauri::command]
pub async fn inv_stocktake_drop(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.stocktake_drop().map(|_| Value::Null).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// [빼기]: 찍은 목록에서 번호 하나를 빼고 초안을 돌려줘요(조사가 없으면 `no_stocktake`).
#[tauri::command]
pub async fn inv_stocktake_remove(core: Core<'_>, brand: String, number: String) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.stocktake_remove(&brand, &number).map(to_value).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// 위치·거래처를 다시 골라요: 초안의 그 두 칸만 바꾸고 초안을 돌려줘요(찍은 번호는 그대로, 조사가 없으면 `no_stocktake`).
#[tauri::command]
pub async fn inv_stocktake_set_place(core: Core<'_>, place_id: i64, supplier_id: Option<i64>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.stocktake_set_place(place_id, supplier_id).map(to_value).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// 마지막으로 끝낸 조사의 결과 글(없으면 `null`).
#[tauri::command]
pub async fn inv_stocktake_last(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || Ok(core.stocktake_last().map(|v| stocktake_lines(&v)).unwrap_or(Value::Null)))
        .await
        .map_err(|_| join_failed())?
}

/// [없는 것 다시 찾기] 찍기 전에 불러요(앱이 꺼졌다 켜지면 남은 찍기 결과를 찾음 표시에 붙여요).
#[tauri::command]
pub async fn inv_stocktake_refind_begin(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.stocktake_refind_begin().map(|_| Value::Null).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// 찍은 번호 중 마지막 조사의 없는 것을 '찾음'으로: `{found, still, sent}`.
#[tauri::command]
pub async fn inv_stocktake_refind_attach(core: Core<'_>, scan: Value) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.stocktake_refind_attach(scan).map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// 다시 찾기 화면 `{found, still, sent}`(끝낸 조사가 없으면 `no_result`).
#[tauri::command]
pub async fn inv_stocktake_refind_view(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.stocktake_refind_view().map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// [찾은 것 알리기]: 서버 답 `{stocktake_id, found, already, not_missing}`. 사람이 필요하면 `no_person`.
#[tauri::command]
pub async fn inv_stocktake_found_send(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.stocktake_found_send().map_err(shown))
        .await
        .map_err(|_| join_failed())?
}

/// 상담 자료 `{id, rev, snap?, values?, error}`. 화면이 가진 판(`have_id`·`have_rev`)과 같으면 큰 값은 빼요. 늘 `Ok`
/// (서버에 닿지 않으면 폰에 둔 자료와 `error`).
#[tauri::command]
pub async fn inv_sales_sync(core: Core<'_>, have_id: Option<i64>, have_rev: Option<i64>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || Ok(core.sales_sync(have_id, have_rev))).await.map_err(|_| join_failed())?
}

/// 폰에 둔 상담 자료만 `{id, rev, snap?, values?, error: null}`(인터넷·받기를 기다리지 않아요, 처음 [상담]을 열 때
/// 먼저 그리게). 늘 `Ok`.
#[tauri::command]
pub async fn inv_sales_stored(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || Ok(core.sales_stored())).await.map_err(|_| join_failed())?
}

/// 앱을 켤 때 상담 자료를 미리 받아 폰에 둬요(늘 `Ok(null)`).
#[tauri::command]
pub async fn inv_sales_prefetch(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || {
        core.sales_prefetch();
        Ok(Value::Null)
    })
    .await
    .map_err(|_| join_failed())?
}

/// 상세(요금제·단말·유선). 없으면 `null`.
#[tauri::command]
pub async fn inv_sales_detail(core: Core<'_>, kind: String, params: BTreeMap<String, String>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.sales_detail(&kind, &params).map_err(shown)).await.map_err(|_| join_failed())?
}

/// 그림 하나의 `data:image/…` 주소(없으면 `null`).
#[tauri::command]
pub async fn inv_sales_img(core: Core<'_>, img: String) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.sales_img(&img).map(to_value).map_err(shown)).await.map_err(|_| join_failed())?
}

/// 이 폰의 즐겨찾기 목록.
#[tauri::command]
pub async fn inv_sales_favs(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || Ok(core.sales_favs())).await.map_err(|_| join_failed())?
}

/// 즐겨찾기 목록을 통째로 저장해요.
#[tauri::command]
pub async fn inv_sales_favs_put(core: Core<'_>, list: Value) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.sales_favs_put(&list).map_err(shown)).await.map_err(|_| join_failed())?
}

// ── 판매 ② 접수(계획 D, 약속 2장). 보내기 대기열에 넣지 않아요. 실패는 `{code, message, field·no·at·store}`. ──

/// 접수 보내기 `{slip}`(기한 25초). 같은 `req`면 서버가 같은 접수를 줘요.
#[tauri::command]
pub async fn inv_slip_post(core: Core<'_>, body: Value) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.post_slip(&body).map_err(to_value)).await.map_err(|_| join_failed())?
}

/// [내 접수] `{rows}`: 내가 누른 접수, 오늘 포함 7일.
#[tauri::command]
pub async fn inv_slip_mine(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.slips_mine().map_err(to_value)).await.map_err(|_| join_failed())?
}

/// 접수 상세 `{slip}`(처음 입력 기록 `first` 포함, 손님 값 그대로).
#[tauri::command]
pub async fn inv_slip_get(core: Core<'_>, no: String) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.slip_get(&no).map_err(to_value)).await.map_err(|_| join_failed())?
}

/// 일련번호 보기 `{n, stock, dup}`.
#[tauri::command]
pub async fn inv_slip_serial(core: Core<'_>, n: String) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.slip_serial(&n).map_err(to_value)).await.map_err(|_| join_failed())?
}

/// 접수 칸 목록 `{agencies, routes, as}`.
#[tauri::command]
pub async fn inv_slip_lists(core: Core<'_>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.slip_lists().map_err(to_value)).await.map_err(|_| join_failed())?
}

// ── 판매 ④ 단가표 받기(계획 C). 폰에 남기지 않아요. 판이 없으면 `{code: "price_no_table"}`. ──

/// 지금 판 + 설정 + 내 매장 지역 `{tag, table, conf, my_region}`(같은 표지면 `{tag, same, my_region}`).
#[tauri::command]
pub async fn inv_price(core: Core<'_>, have: Option<String>) -> Answer {
    let core = core_of(&core)?;
    tauri::async_runtime::spawn_blocking(move || core.price(have.as_deref()).map_err(to_value)).await.map_err(|_| join_failed())?
}
