//! PC 화면 맨 위 줄 `notices[]`(약속 2-13): `{code, message}`를 이 차례로, 해당하는 것만 줘요.

use crate::clock;
use crate::db::settings;
use crate::door::DoorState;
use crate::limits::LEDGER_STUCK_MS;
use crate::ops::kst_minute;
use crate::photos;
use crate::slip;
use crate::St;
use serde_json::{json, Value};

/// 서버 PC 시계가 구글 시각과 이만큼 넘게 다르면 알려요(5분, 설계 11-5).
pub const CLOCK_NOTICE_MS: i64 = 300_000;
/// 접수가 돌려받은 빠진 칸을 알림 줄에 남겨 두는 기간(7일).
pub const MISSING_RECENT_MS: i64 = 7 * 86_400_000;
/// `Ops`가 주는 알림(계획 3): 이 차례로, 이 글로 더해요. 모르는 코드는 버려요.
const OPS_NOTICES: [(&str, &str); 5] = [
    (
        "setup_open",
        "설치가 아직 안 끝나서 백업을 안 하고 있어요. 서버 PC의 설치 화면에서 ⑤ [끝내기]를 눌러 주세요",
    ),
    ("backup_stale", "백업이 하루 넘게 안 됐어요"),
    (
        "restored",
        "백업에서 되살린 서버예요. 서버 상태를 확인해 주세요",
    ),
    (
        "rolled_back",
        "새 판이 안 돼서 업데이트 전 자료로 돌아간 서버예요. 서버 상태를 확인해 주세요",
    ),
    (
        "sac_on",
        "스마트 앱 컨트롤이 켜져 있어요. 업데이트가 막힐 수 있어요",
    ),
];
/// 되살림 줄의 뒤쪽: 그 자료의 때 뒤에 넣은 것 가운데 저절로 오는 것과 사람이 다시 할 것.
/// 폰 앱은 입고를 다시 보내지만 PC에서 한 입고는 다시 오지 않아요. 접수는 장부에 이미 들어갔을 수 있어요(전체 점검 이음새 6).
/// 출퇴근 연결이 끊긴 채 고장 났으면 장부에도 없을 수 있어서, 장부에서 찾아보고 없을 때만 다시 접수하라고 해요(점검 OPSSAFE-5).
const REDO_AFTER: &str = "그 뒤 폰 앱 입고는 폰에서 다시 오는 중이에요. PC에서 한 입고·확인·값 넣기는 다시 해 주세요. 그 뒤 접수는 판매 장부에서 먼저 찾아봐요. 장부에 있으면 다시 접수하지 않아요. 장부에 없을 때만 다시 접수해요.";
/// 되돌림 줄의 뒤쪽: 되살림 줄과 같은 말이에요. 저절로 되돌아간 것이라 사흘 동안 보는 사람은 언제까지의 일인지 몰라서, 되돌린
/// 뒤에 잘 저장한 것까지 다시 하지 않게 '그 뒤'가 아니라 '그 사이'라고 해요(새 눈 CRASH-1).
const REDO_BETWEEN: &str = "그 사이 폰 앱 입고는 폰에서 다시 오는 중이에요. 그 사이 PC에서 한 입고·확인·값 넣기는 다시 해 주세요. 그 사이 접수는 판매 장부에서 먼저 찾아봐요. 장부에 있으면 다시 접수하지 않아요. 장부에 없을 때만 다시 접수해요.";
/// 저장이 멈춘 시계 알림 뒤에 붙는 글.
const CLOCK_STOP: &str = ". 고칠 때까지 저장이 멈춰요";

/// 화면 맨 위 줄: 재고 서버 아님 → 옮기는 중 → 서버 PC 시계 → 디스크 → 출퇴근 연결 → `Ops`의 것(설치 안 끝남 → 백업 →
/// 되살림 → 되돌림 → 스마트 앱 컨트롤).
pub fn notices(st: &St) -> Vec<Value> {
    let mut out = Vec::new();
    let mut push =
        |code: &str, message: String| out.push(json!({"code": code, "message": message}));
    if st.mode.not_active() {
        push(
            "not_active",
            "이 PC는 더 이상 재고 서버가 아니에요".to_string(),
        );
    }
    if st.mode.moving() {
        push("moving", "서버를 옮기는 중이에요. 보기만 돼요".to_string());
    }
    if let Some(message) = clock_message(st.clock.pc_minus_google_ms(), st.mode.clock_wrong()) {
        push("clock_off", message);
    }
    if photos::disk_low(st) {
        push(
            "disk_low",
            "디스크 공간이 모자라요. 새 사진을 미루고 있어요".to_string(),
        );
    }
    let door = st.door.status();
    if door.state != DoorState::Ok && door.last_try_at.is_some() {
        push("door_down", door_down_text(door.state).to_string());
    }
    let ops = st.ops.get();
    let codes = ops.notices();
    for (code, message) in OPS_NOTICES {
        if !codes.contains(&code) {
            continue;
        }
        // 되살림 · 되돌림 줄은 `report()`에 그 자료의 때가 있으면 그 때를 넣은 글(설계 11-4)이에요.
        let dated = match code {
            "restored" => ops.report()["restored"]["backup_at"]
                .as_i64()
                .map(restored_text),
            "rolled_back" => {
                let r = &ops.report()["rolled_back"];
                r["data_at"]
                    .as_i64()
                    .zip(r["at"].as_i64())
                    .map(|(data_at, at)| rolled_back_text(data_at, at))
            }
            _ => None,
        };
        push(code, dated.unwrap_or_else(|| message.to_string()));
    }
    out
}

/// 판매 접수의 맨 위 줄(판매 ② 약속 3장, 개통실·관리자 화면만): 장부에 10분 넘게 못 넣은 접수 → 장부에 없는 칸
/// (장부를 연결할 때 입구가 알려 준 것) → 접수가 있는데 열쇠 파일이 없음. DB를 못 읽으면 아무것도 없어요.
pub async fn slip_notices(st: &St) -> Vec<Value> {
    let now = st.clock.now_ms();
    let since = now - LEDGER_STUCK_MS;
    let week = now - MISSING_RECENT_MS;
    let dir = st.cfg.data_dir.clone();
    let read = st
        .db
        .read(move |c| {
            let stuck: i64 = c.query_row(
                "SELECT COUNT(*) FROM slips
                 WHERE ledger_state = 'wait' AND deleted = 0 AND created_at <= ?1",
                [since],
                |r| r.get(0),
            )?;
            // 연결할 때 본 빠진 칸 → 최근 7일 동안 장부에 넣은 접수가 돌려받은 빠진 칸(연결 뒤 지운 칸).
            let mut missing: Vec<String> = settings::get_json(c, slip::lists::SET_KEY)?
                .and_then(|v| v.get("missing").and_then(Value::as_array).cloned())
                .unwrap_or_default()
                .iter()
                .filter_map(|m| m.as_str().map(str::to_string))
                .collect();
            let mut q = c.prepare(
                "SELECT ledger_missing FROM slips
                 WHERE ledger_state = 'sent' AND deleted = 0 AND ledger_at >= ?1
                   AND ledger_missing <> '[]'
                 ORDER BY slip_id",
            )?;
            let recent = q.query_map([week], |r| r.get::<_, String>(0))?;
            for text in recent {
                let names: Vec<String> = serde_json::from_str(&text?).unwrap_or_default();
                for n in names {
                    if !missing.contains(&n) {
                        missing.push(n);
                    }
                }
            }
            Ok((stuck, missing, slip::lock::state(c, &dir)?))
        })
        .await;
    let Ok((stuck, missing, key)) = read else {
        return Vec::new();
    };
    let mut out = Vec::new();
    if stuck > 0 {
        out.push(json!({
            "code": "ledger_stuck",
            "message": format!("장부에 못 넣은 접수가 {stuck}건 있어요"),
        }));
    }
    if !missing.is_empty() {
        out.push(json!({
            "code": "ledger_missing",
            "message": format!("장부에 없는 칸이 있어요: {}", missing.join(", ")),
        }));
    }
    let key_msg = match key {
        "missing" => Some(
            "접수 열쇠 파일이 없어요. 관리자가 [설정] ⑧ 판매 장부 연결에서 [열쇠 다시 받기]를 눌러 주세요",
        ),
        "wrong" => Some(
            "접수 열쇠가 맞지 않아요. 관리자가 [설정] ⑧ 판매 장부 연결에서 [열쇠 다시 받기]를 눌러 주세요",
        ),
        // 입구에 다른 열쇠가 있을 때만(잠깐 안 닿은 것은 서버가 10분 뒤 다시 맡겨요, 새 눈 I2).
        "unescrowed" if st.slip.escrow_clash() => Some(
            "접수 열쇠를 입구에 맡기지 못했어요. 관리자가 [설정] ⑧ 판매 장부 연결에서 [이 PC 열쇠 맡기기]를 눌러 주세요",
        ),
        _ => None,
    };
    if let Some(message) = key_msg {
        out.push(json!({ "code": "slip_key", "message": message }));
    }
    out
}

/// 출퇴근 연결이 안 될 때의 맨 위 글(코드는 늘 `door_down`): 까닭(연결 상태)마다 누가 무엇을 해야 하는지 말해요.
/// 기다려도 안 풀리는 까닭(키·배포·접근 설정·사용량)은 사장님이 할 일이에요(점검 DOOR-2). 안내서 '문제 해결'이 이
/// 글들을 그대로 옮겨요(`t57_guide`). 키가 달라지면 설치 화면의 관리자 로그인도 안 돼서 설치.cmd 2로 여는 길을
/// 말해요(2차 점검 MSEAMSRV-3). 닿지 않음은 출퇴근 쪽 오류일 때도 있어서 매장 인터넷 탓으로 말하지 않아요(MFLOWOPS-6).
fn door_down_text(state: DoorState) -> &'static str {
    match state {
        DoorState::BadKey => {
            "출퇴근 연결 키가 달라요. 사장님이 서버 PC에서 설치.cmd 2(연결 다시 하기)로 설치 화면을 열고 ①에 새 연결 정보를 넣어야 해요"
        }
        DoorState::OldDeploy => {
            "출퇴근 코드가 예전 버전이에요. 사장님이 새 버전으로 다시 배포해야 해요"
        }
        DoorState::AccessSetting => "출퇴근 웹 앱 접근 설정이 바뀌었어요. 사장님께 알려 주세요",
        DoorState::Quota => "출퇴근(구글) 사용량이 넘쳤어요. 사장님께 알려 주세요",
        DoorState::Unreachable => "출퇴근 연결이 안 돼요. 10분 넘게 그대로면 사장님께 알려 주세요",
        // 재고 서버가 아니라는 답은 바로 위 `not_active` 줄이 말해요.
        DoorState::NotActive | DoorState::Ok => "출퇴근 연결이 안 돼요",
    }
}

/// 되살림 맨 위 글(설계 11-4): 그 백업의 때를 한국 `M월 D일 H시`(앞 0 없음, 시는 0~23)로 넣어요.
pub fn restored_text(backup_at_ms: i64) -> String {
    format!(
        "{} 백업에서 되살렸어요. {REDO_AFTER}",
        month_day_hour(backup_at_ms)
    )
}

/// 되돌림 맨 위 글(최종 점검 CRASH-1): 새 판이 안 돼서 돌아간 자료(업데이트 직전 사본)의 때를 `M월 D일 H시 M분`으로, 되돌린
/// 때(`at_ms`)를 같은 날이면 `H시 M분`으로 넣어요.
pub fn rolled_back_text(data_at_ms: i64, at_ms: i64) -> String {
    // 켠 바로 뒤에는 아직 고치지 않은 PC 시계라 자료의 때보다 앞설 수 있어요.
    let at_ms = at_ms.max(data_at_ms);
    let back = if clock::kst_date(at_ms) == clock::kst_date(data_at_ms) {
        format!("{}시", clock::kst_hour(at_ms))
    } else {
        month_day_hour(at_ms)
    };
    format!(
        "새 판이 안 돼서 {} {}분 자료로 돌아갔어요({back} {}분에 되돌렸어요). {REDO_BETWEEN}",
        month_day_hour(data_at_ms),
        kst_minute(data_at_ms) % 60,
        kst_minute(at_ms) % 60
    )
}

/// 한국 `M월 D일 H시`(앞 0 없음, 시는 0~23).
fn month_day_hour(ms: i64) -> String {
    let md = clock::kst_md(ms);
    let (month, day) = md.split_once('/').unwrap_or((md.as_str(), ""));
    format!("{month}월 {day}일 {}시", clock::kst_hour(ms))
}

/// 서버 PC 시계 알림 글. 차이(`PC − 구글`)가 5분을 넘거나 저장이 멈췄을 때만 있어요.
fn clock_message(diff: Option<i64>, clock_wrong: bool) -> Option<String> {
    let stop = if clock_wrong { CLOCK_STOP } else { "" };
    match diff {
        Some(diff) if diff.unsigned_abs() > CLOCK_NOTICE_MS as u64 || clock_wrong => Some(format!(
            "서버 PC 시계가 {}분 틀려요{stop}",
            diff.unsigned_abs() / 60_000
        )),
        None if clock_wrong => Some(format!("서버 PC 시계가 틀려요{stop}")),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::{clock_message, door_down_text};
    use crate::door::DoorState;

    /// 2차 점검 MFLOWOPS-6 · MSEAMSRV-3: 닿지 않는 까닭은 출퇴근 쪽 오류일 수도 있어서 모든 PC 사용자에게 '인터넷을
    /// 확인'하라고 하지 않아요. 키가 달라졌으면 관리자 로그인이 안 되니 설치.cmd 2로 여는 길을 말해요.
    #[test]
    fn door_down_text_says_what_to_do() {
        let far = door_down_text(DoorState::Unreachable);
        assert!(!far.contains("인터넷을 확인"), "{far}");
        assert!(far.contains("10분 넘게"), "{far}");
        let key = door_down_text(DoorState::BadKey);
        assert!(key.contains("설치.cmd 2(연결 다시 하기)"), "{key}");
        assert!(key.contains("①"), "{key}");
    }

    #[test]
    fn clock_message_table() {
        assert_eq!(clock_message(None, false), None);
        assert_eq!(clock_message(Some(300_000), false), None);
        assert_eq!(
            clock_message(Some(300_001), false).as_deref(),
            Some("서버 PC 시계가 5분 틀려요")
        );
        assert_eq!(
            clock_message(Some(-3_659_999), true).as_deref(),
            Some("서버 PC 시계가 60분 틀려요. 고칠 때까지 저장이 멈춰요")
        );
        assert_eq!(
            clock_message(None, true).as_deref(),
            Some("서버 PC 시계가 틀려요. 고칠 때까지 저장이 멈춰요")
        );
    }
}
