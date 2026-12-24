//! 뒤에서 도는 일: 켠 뒤 첫 `hello`의 문 열기와 `hello` 돌기(약속 3-1), 하루 명단(설계 4-4), 오래된 시험 묶음
//! 반려(설계 9-2).

use crate::auth::roster;
use crate::config::Timing;
use crate::db::settings::rotate_epoch;
use crate::door::{DoorErr, DoorState};
use crate::error::ApiError;
use crate::intake::arrows;
use crate::limits::TEST_BATCH_MS;
use crate::ops::note_claimed;
use crate::St;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use tokio::task::JoinHandle;

/// 켠 뒤 문이 열렸는지 보는 간격(첫 `hello`가 문을 먼저 열면 명단을 그때 받으려고요).
const GATE_POLL: Duration = Duration::from_millis(20);

/// `hello` 한 번의 결과.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HelloOutcome {
    /// 입구가 `ok:true`로 답했어요.
    Ok,
    /// 이 PC는 재고 서버가 아니라고 답했어요. 판 번호를 새로 만들지 못해 그 상태에 남은 때도 이것이에요.
    NotActive,
    /// 출퇴근 연결이 안 돼요(답이 없거나, 키·배포·접근 설정·할당량 문제예요).
    Down,
}

/// 뒤의 일 손잡이. `stop`하면 하던 일도 그 자리에서 그만둬요.
pub struct JobsHandle {
    tasks: Vec<JoinHandle<()>>,
}

impl JobsHandle {
    pub fn stop(self) {
        for task in self.tasks {
            task.abort();
        }
    }
}

/// `hello`를 한 번 해요. 설정의 공개 주소는 꼴이 맞을 때만 보내요(설정 실수 하나로 모든 `hello`가
/// `bad_request`가 되어 입구가 끊긴 것처럼 되지 않게요).
/// - 답 `ok:true`: '재고 서버 아님'이었으면 먼저 판 번호를 새로 만들고(`pc` 범위 열쇠도 끝나요) 그 상태에서
///   나온 뒤, 새 판 번호로 `hello`를 한 번 더 해요(그 답은 보지 않아요). 그다음 문을 열어요. 나오기는
///   `core.leaving` 차례 안에서 다시 보고 해서, 겹친 `hello_once`가 판 번호를 두 번 만들지 않아요.
///   판 번호를 새로 만들지 못하면 '재고 서버 아님'에 남아요(다음 `hello`가 다시 해 봐요). 설치를 끝내기 전이면
///   재고 서버가 된 때를 적어 둬요(`note_claimed`).
/// - 답 `not_active`: 상태는 입구 부르기가 이미 바꿨어요. 문을 열어요.
/// - 답이 없음(입구의 `bad_request`·`internal` 답도 같아요): 문은 그대로예요. 켠 뒤의 타이머가 열어요.
/// - 그 밖의 실패(키·배포·접근 설정·할당량, 다른 거절): 입구가 답한 것이라 문을 열어요.
pub async fn hello_once(st: &St) -> HelloOutcome {
    let public_url = st.settings.public_url().filter(|u| public_url_ok(u));
    let answer = st.door.hello(public_url.as_deref()).await;
    // 폴더에서 되살린 뒤 처음 출퇴근의 시각을 받았으면 '되살린 때'를 고친 시계로 한 번 고쳐 적어요(점검 OPS-12).
    crate::restore::fix_restored_stamp(st).await;
    match answer {
        Ok(_) => {
            // 겹쳐 불린 `hello_once`가 같이 나오지 않게 차례를 받고 다시 봐요(먼저 나온 쪽이 이미 새로 만들었으면
            // 건너뛰어요).
            let _turn = if st.mode.not_active() {
                Some(st.core.leaving.lock().await)
            } else {
                None
            };
            let anew = st.mode.not_active();
            if anew {
                if let Err(e) = rotate_epoch(st).await {
                    st.log.line(
                        "mode",
                        &[("to", "normal".to_string()), ("result", e.code.to_string())],
                    );
                    st.mode.open_gate();
                    return HelloOutcome::NotActive;
                }
                st.mode.leave_not_active();
                st.log.line(
                    "mode",
                    &[("to", "normal".to_string()), ("result", "ok".to_string())],
                );
                // 입구가 새 판 번호를 알게 해요.
                let _ = st.door.hello(public_url.as_deref()).await;
            }
            st.mode.open_gate();
            note_claimed(st, anew).await;
            HelloOutcome::Ok
        }
        Err(DoorErr::Refused { code, .. }) if code == "not_active" => {
            st.mode.open_gate();
            HelloOutcome::NotActive
        }
        Err(DoorErr::Down(DoorState::Unreachable)) => HelloOutcome::Down,
        Err(_) => {
            st.mode.open_gate();
            HelloOutcome::Down
        }
    }
}

/// 뒤의 일을 켜요(tokio 런타임 안에서 불러요). ① `startup_gate` 뒤에 문을 열어요(답이 없어도 평소대로
/// 받아요). ② 바로 `hello_once`, 그 뒤로는 켠 뒤 입구의 답(`Ok`·`NotActive`)을 아직 못 받았으면
/// `hello_retry`마다, 한 번이라도 받았으면 `hello_every`마다 다시 해요. ③ 문이 열린 뒤(①에 이어서) 하루
/// 명단(`daily_roster`)을 돌려요.
pub fn start(st: &St) -> JobsHandle {
    let timing = st.cfg.timing;
    let gate = {
        let st = Arc::clone(st);
        tokio::spawn(async move {
            // 첫 `hello`의 답이 문을 먼저 열면 그때, 아니면 `startup_gate` 뒤에 열고 바로 명단을 받아요.
            let until = tokio::time::Instant::now() + timing.startup_gate;
            while !st.mode.gate_open() && tokio::time::Instant::now() < until {
                tokio::time::sleep(GATE_POLL.min(until - tokio::time::Instant::now())).await;
            }
            st.mode.open_gate();
            daily_roster(&st, timing).await;
        })
    };
    let hello = {
        let st = Arc::clone(st);
        tokio::spawn(async move {
            let mut answered = false;
            loop {
                let outcome = hello_once(&st).await;
                answered |= matches!(outcome, HelloOutcome::Ok | HelloOutcome::NotActive);
                let wait = if answered {
                    timing.hello_every
                } else {
                    timing.hello_retry
                };
                tokio::time::sleep(wait).await;
            }
        })
    };
    // 문이 열린 뒤부터 `test_sweep_every`마다 오래된 시험 묶음을 반려해요(실패는 로그만).
    let sweep = {
        let st = Arc::clone(st);
        tokio::spawn(async move {
            tokio::time::sleep(timing.startup_gate).await;
            loop {
                if let Err(e) = sweep_test_batches(&st).await {
                    st.log.line("test_sweep", &[("result", e.code.to_string())]);
                }
                tokio::time::sleep(timing.test_sweep_every).await;
            }
        })
    };
    JobsHandle {
        tasks: vec![gate, hello, sweep],
    }
}

/// 받은 지 6시간(`TEST_BATCH_MS`)이 된 시험 묶음의 살아 있는 폰을 모두 반려하고 시험 이동을 닫아요(한 쓰기
/// 트랜잭션, 2단계 설계 3-3). 확인 전에 팔린 시험 폰만 남은 묶음도 골라 확인 표시를 붙여 닫아요.
/// 쓰기 멈춤이면 아무것도 하지 않아요. 바꾼 폰 수를 돌려줘요.
pub async fn sweep_test_batches(st: &St) -> Result<usize, ApiError> {
    if st.mode.write_stop().is_some() {
        return Ok(0);
    }
    let now = st.clock.now_ms();
    st.db
        .write(move |tx| {
            let ids: Vec<String> = {
                let mut stmt = tx.prepare(
                    "SELECT b.batch_id FROM batches b
                     WHERE b.test = 1 AND b.deleted = 0 AND b.received_at + ?1 <= ?2
                       AND EXISTS (SELECT 1 FROM units u WHERE u.batch_id = b.batch_id
                                   AND (u.state IN ('pending','stock','transit','customer_out')
                                        OR (u.state = 'out' AND u.confirmed_at IS NULL)))
                     ORDER BY b.received_at, b.batch_id",
                )?;
                let rows = stmt.query_map([TEST_BATCH_MS, now], |r| r.get(0))?;
                rows.collect::<rusqlite::Result<_>>()?
            };
            let mut changed = 0;
            for id in &ids {
                changed += arrows::reject_test_batch(tx, id, now)?.len();
            }
            Ok(changed)
        })
        .await
}

/// 명단(`roster::sweep`)을 바로 한 번, 그 뒤 `roster_every`(한 시간)마다 받아요. 입구가 안 됐거나, 쓰기 멈춤이었거나,
/// DB에 쓰지 못해서 받은 명단을 적용하지 못했으면 `hello_every` 뒤에 다시 해요.
async fn daily_roster(st: &St, timing: Timing) {
    loop {
        let applied = matches!(roster::sweep_once(st).await, Ok(Some(_)));
        st.roster_tries.fetch_add(1, Ordering::SeqCst);
        let wait = if applied {
            timing.roster_every
        } else {
            timing.hello_every
        };
        tokio::time::sleep(wait).await;
    }
}

/// 공개 주소의 꼴(약속 3-2): `^https://inv[a-z0-9-]*(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$`를 손으로 봐요.
pub fn public_url_ok(u: &str) -> bool {
    let Some(host) = u.strip_prefix("https://") else {
        return false;
    };
    let Some((first, rest)) = host.split_once('.') else {
        return false;
    };
    let Some(tail) = first.strip_prefix("inv") else {
        return false;
    };
    tail.bytes().all(label_byte) && rest.split('.').all(label_ok)
}

/// 점 뒤의 이름 한 칸: 비어 있지 않고, 소문자·숫자·`-`만 있고, `-`로 시작하거나 끝나지 않아요.
fn label_ok(label: &str) -> bool {
    !label.is_empty()
        && label.bytes().all(label_byte)
        && !label.starts_with('-')
        && !label.ends_with('-')
}

fn label_byte(b: u8) -> bool {
    matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-')
}
