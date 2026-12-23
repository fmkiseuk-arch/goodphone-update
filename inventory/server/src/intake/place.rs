//! 등록의 시각과 위치(약속 2-5의 표). 폰 시각을 고치는 `decide_time`과 근무로 위치·표시를 정하는
//! `decide_place`는 순수 함수예요. `resolve`가 입구와 DB를 읽어 둘을 이어요. 입구는 여기서만, 트랜잭션 밖에서
//! 불러요.

use super::body::BatchIn;
use super::register::usable_place;
use crate::auth::key::{Key, Person};
use crate::auth::roster;
use crate::door::DoorErr;
use crate::error::{ApiError, Code};
use crate::events::Role;
use crate::limits::{LATE_MS, OFFSET_FLAG_MS, PHONE_AHEAD_MS, PHONE_BEHIND_MS};
use crate::work::{self, Seen};
use crate::St;
use serde_json::{json, Value};

/// 묶음 열쇠로 새로 등록하는 2시간이 지났을 때 401의 글(약속 2-5, 1-10).
const REGISTER_EXPIRED: &str = "입고를 시작한 지 2시간이 지났어요. 다시 로그인해 주세요";
/// 정한 매장이 아예 없을 때(출퇴근 앱에 소속도 찍은 매장도 없음) 409 `place_unmapped`의 글(약속 1-10).
const NO_STORE: &str = "출퇴근 앱에 소속 매장이 없어요. 관리자에게 말해 주세요";

/// 위치를 정할 때 보는 본문의 칸(묶음의 `registered_at`, 일의 `done_at`이 `phone_at`이에요).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlaceAsk {
    pub phone_at: i64,
    pub clock_offset_ms: i64,
    pub seen_place_id: Option<i64>,
    pub place_id: Option<i64>,
    pub place_reason: Option<String>,
}

impl PlaceAsk {
    /// 묶음 본문의 칸으로.
    pub fn of_batch(b: &BatchIn) -> PlaceAsk {
        PlaceAsk {
            phone_at: b.registered_at,
            clock_offset_ms: b.clock_offset_ms,
            seen_place_id: b.seen_place_id,
            place_id: b.place_id,
            place_reason: b.place_reason.clone(),
        }
    }
}

/// 정한 시각·위치와 표시.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Placed {
    /// 고친 [등록] 시각.
    pub t: i64,
    pub place_id: i64,
    /// 글자 코드 순이에요.
    pub flags: Vec<&'static str>,
    /// 위치를 정할 때 쓴 입구의 답(방금 받은 답이나 남겨 둔 같은 날 값). 표시 이름을 만들 때 써요.
    pub seen: Option<Seen>,
    /// 시험하는 사람인지(입구의 답, 입구가 안 됐으면 열쇠의 값).
    pub test: bool,
}

/// 고친 [등록] 시각과 그 판단.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TimeOut {
    /// 고친 [등록] 시각.
    pub t: i64,
    /// 늦게 도착한 묶음(받은 때가 `t`보다 30분 넘게 늦어요).
    pub late: bool,
    /// 폰 시계를 믿지 않았거나 폰 시계의 차이가 커요(`phone_clock`).
    pub phone_clock: bool,
}

/// 폰의 [등록] 시각을 고쳐요. `t0 = 폰 시각 + 차이`가 받은 때보다 5분 넘게 늦거나 15일 넘게 이르면 받은 때로
/// 하고 `phone_clock`이에요. 차이의 크기가 5분을 넘어도 `phone_clock`(시각은 고친 값 그대로)이에요. 경계(정확히
/// 5분·15일·30분)는 넘지 않은 쪽이에요. 셈은 모두 `saturating_*`라 어떤 값도 panic 하지 않아요.
pub fn decide_time(phone_registered_at: i64, clock_offset_ms: i64, received_at: i64) -> TimeOut {
    let t0 = phone_registered_at.saturating_add(clock_offset_ms);
    let ahead = t0 > received_at.saturating_add(PHONE_AHEAD_MS);
    let behind = t0 < received_at.saturating_sub(PHONE_BEHIND_MS);
    let t = if ahead || behind { received_at } else { t0 };
    let big_offset = clock_offset_ms.unsigned_abs() > OFFSET_FLAG_MS.unsigned_abs();
    TimeOut {
        t,
        late: received_at.saturating_sub(t) > LATE_MS,
        phone_clock: ahead || behind || big_offset,
    }
}

/// 위치를 정할 때 보는 근무.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Att {
    /// 근무 중: 근무 매장, 그 위치(짝이 없거나 안 쓰는 위치면 `None`), 찍은 매장이 비어 소속으로 짐작했는지.
    Working {
        store: Option<String>,
        place: Option<i64>,
        guess: bool,
    },
    /// 근무 기록이 없어요: 소속 매장과 그 위치.
    NotWorking {
        home_store: Option<String>,
        home_place: Option<i64>,
    },
    /// 입구도 안 되고 남겨 둔 값도 없어요.
    Unknown,
}

/// `decide_place`의 재료.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlaceIn {
    pub role: Role,
    /// 늦게 도착한 묶음인지.
    pub late: bool,
    /// 본문의 `place_id`(직원은 [매장이 달라요]일 때만, 개통실은 꼭).
    pub body_place: Option<i64>,
    /// 본문의 `seen_place_id`. 아는·사용 중인 위치일 때만 `Some`이에요.
    pub seen_place: Option<i64>,
    pub att: Att,
}

/// 정한 위치와 표시.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PlaceOut {
    pub place_id: i64,
    /// 글자 코드 순이에요.
    pub flags: Vec<&'static str>,
}

/// 위치를 정하지 못한 까닭.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PlaceErr {
    /// 30분 안에 도착한 묶음인데 근무 기록이 없어요.
    NotWorking,
    /// 정한 매장이 재고 위치와 이어지지 않았어요. 정한 매장이 아예 없으면 빈 글이에요.
    Unmapped { store: String },
    /// 근무를 알 수 없어요.
    AttendanceDown,
}

fn out(place_id: i64, flags: &[&'static str]) -> Result<PlaceOut, PlaceErr> {
    Ok(PlaceOut {
        place_id,
        flags: flags.to_vec(),
    })
}

/// 근무로 위치와 표시를 정해요(약속 2-5의 표). 개통실은 본문의 위치 그대로이고 근무는 보지 않아요(개통실이
/// 위치 없이 오는 일은 모양 검사가 먼저 400으로 막아요. 그래도 오면 직원처럼 정해요).
pub fn decide_place(i: &PlaceIn) -> Result<PlaceOut, PlaceErr> {
    if let (Role::Office, Some(place_id)) = (i.role, i.body_place) {
        return out(place_id, &[]);
    }
    match &i.att {
        Att::Unknown => Err(PlaceErr::AttendanceDown),
        Att::Working {
            place: Some(work),
            guess,
            ..
        } => match i.body_place {
            Some(chosen) if chosen != *work => out(chosen, &["place_changed"]),
            _ if *guess => out(*work, &["place_guess"]),
            _ => out(*work, &[]),
        },
        Att::Working {
            store, place: None, ..
        } => match (i.body_place, i.seen_place) {
            (Some(chosen), _) => out(chosen, &["place_changed"]),
            (None, Some(seen)) if i.late => out(seen, &["place_guess"]),
            _ => Err(PlaceErr::Unmapped {
                store: store.clone().unwrap_or_default(),
            }),
        },
        Att::NotWorking { .. } if !i.late => Err(PlaceErr::NotWorking),
        Att::NotWorking {
            home_store,
            home_place,
        } => match (i.body_place, i.seen_place, *home_place) {
            (Some(chosen), _, _) => out(chosen, &["no_attendance", "place_changed"]),
            (None, Some(seen), _) => out(seen, &["no_attendance"]),
            (None, None, Some(home)) => out(home, &["no_attendance"]),
            (None, None, None) => Err(PlaceErr::Unmapped {
                store: home_store.clone().unwrap_or_default(),
            }),
        },
    }
}

/// `decide_place`의 실패 → 409 `not_working` · 409 `place_unmapped`(`store` 칸, 매장이 아예 없으면 `null`) ·
/// 503 `attendance_down`.
pub(crate) fn place_error(e: PlaceErr) -> ApiError {
    match e {
        PlaceErr::NotWorking => ApiError::of(Code::NotWorking),
        PlaceErr::AttendanceDown => ApiError::of(Code::AttendanceDown),
        PlaceErr::Unmapped { store } if store.is_empty() => ApiError::of(Code::PlaceUnmapped)
            .msg(NO_STORE)
            .with("store", Value::Null),
        PlaceErr::Unmapped { store } => {
            let e = ApiError::of(Code::PlaceUnmapped);
            let message = e.message.replace("{매장}", &store);
            e.msg(message).with("store", json!(store))
        }
    }
}

/// 입구가 '재고 서버 아님'이라고 했는지.
fn is_not_active(e: &DoorErr) -> bool {
    matches!(e, DoorErr::Refused { code, .. } if code == "not_active")
}

/// 입구가 안 될 때 대신 쓰는 값: `t`의 한국 날짜에 남겨 둔 값이 근무 중일 때만이에요. '출근 전'으로 남은 값으로는
/// 409를 내지 않아요(그 뒤에 출근을 찍었을 수 있어서요).
async fn kept_working(st: &St, name: &str, t: i64) -> Result<Option<Seen>, ApiError> {
    let name = name.to_string();
    let kept = st.db.read(move |c| Ok(work::stored(c, &name, t)?)).await?;
    Ok(kept.filter(|s| s.working))
}

/// 입구의 답으로 근무(`Att`)를 만들고, 본문의 `seen_place_id`가 아는·사용 중인 위치인지 봐요(모르거나 안 쓰는
/// 값은 없는 것으로 봐요. 400이 아니에요). 매장 → 위치는 짝이 있고 사용 중인 위치일 때만이에요.
pub(crate) async fn read_att(
    st: &St,
    seen: Option<&Seen>,
    seen_place_id: Option<i64>,
) -> Result<(Att, Option<i64>), ApiError> {
    let seen = seen.cloned();
    st.db
        .read(move |c| {
            let place_of = |store: Option<&str>| -> rusqlite::Result<Option<i64>> {
                Ok(match store {
                    Some(store) => work::place_of_store(c, store)?.map(|(id, _)| id),
                    None => None,
                })
            };
            let att = match seen {
                None => Att::Unknown,
                Some(s) if s.working => Att::Working {
                    place: place_of(s.work_store.as_deref())?,
                    store: s.work_store,
                    guess: s.guess,
                },
                Some(s) => Att::NotWorking {
                    home_place: place_of(s.home_store.as_deref())?,
                    home_store: s.home_store,
                },
            };
            let seen_place = match seen_place_id {
                Some(id) if usable_place(c, id)?.is_some() => Some(id),
                _ => None,
            };
            Ok((att, seen_place))
        })
        .await
}

/// 시각과 위치를 정해요(약속 2-5의 순서).
/// 1. `decide_time`. 묶음 열쇠인데 고친 시각이 '열쇠를 준 때 + 2시간'을 넘으면 401이에요(입구에 묻기 전).
/// 2. 입구 `today`(늦게 도착한 묶음은 `at: t`). 답이 오면 세대 값을 봐요(`check_gen`). '재고 서버 아님'이면
///    503 `not_active`. 그 밖의 실패면 `Staff`는 남겨 둔 같은 날 값(근무 중일 때만), `Office`는 그대로 받아요.
/// 3. 근무와 폰이 알던 위치 → `decide_place` → 표시에 `phone_clock`·`test`를 더해 글자 코드 순으로 놓아요.
pub async fn resolve(
    st: &St,
    key: &Key,
    person: &Person,
    role: Role,
    b: &PlaceAsk,
    received_at: i64,
) -> Result<Placed, ApiError> {
    let time = decide_time(b.phone_at, b.clock_offset_ms, received_at);
    if key.register_until_at().is_some_and(|until| time.t > until) {
        return Err(ApiError::of(Code::Unauthorized).msg(REGISTER_EXPIRED));
    }
    let at = time.late.then_some(time.t);
    let (seen, test) = match work::fresh(st, &person.name, at).await {
        Ok(seen) => {
            roster::check_gen(st, person, &seen).await?;
            let test = seen.test;
            (Some(seen), test)
        }
        Err(e) if is_not_active(&e) => return Err(ApiError::of(Code::NotActive)),
        Err(_) if role == Role::Office => (None, person.test),
        Err(_) => {
            let kept = kept_working(st, &person.name, at.unwrap_or(received_at)).await?;
            (kept, person.test)
        }
    };
    let (att, seen_place) = read_att(st, seen.as_ref(), b.seen_place_id).await?;
    let placed = decide_place(&PlaceIn {
        role,
        late: time.late,
        body_place: b.place_id,
        seen_place,
        att,
    })
    .map_err(place_error)?;
    let mut flags = placed.flags;
    if time.phone_clock {
        flags.push("phone_clock");
    }
    if test {
        flags.push("test");
    }
    flags.sort_unstable();
    Ok(Placed {
        t: time.t,
        place_id: placed.place_id,
        flags,
        seen,
        test,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 받은 때(시험의 기본 시각 `testkit::T0`과 같아요).
    const R: i64 = 1_796_360_703_000;
    const DAY: i64 = 24 * 60 * 60_000;

    fn time(t: i64, late: bool, phone_clock: bool) -> TimeOut {
        TimeOut {
            t,
            late,
            phone_clock,
        }
    }

    #[test]
    fn time_table() {
        let cases: [(i64, i64, TimeOut); 15] = [
            (R - 60_000, 0, time(R - 60_000, false, false)),
            (R - 60_000, -1200, time(R - 61_200, false, false)),
            (R + 300_000, 0, time(R + 300_000, false, false)),
            (R + 300_001, 0, time(R, false, true)),
            (R - 15 * DAY, 0, time(R - 15 * DAY, true, false)),
            (R - 15 * DAY - 1, 0, time(R, false, true)),
            (R, 300_000, time(R + 300_000, false, false)),
            (R - 300_001, 300_001, time(R, false, true)),
            (R + 300_001, -300_001, time(R, false, true)),
            (R - 1_800_000, 0, time(R - 1_800_000, false, false)),
            (R - 1_800_001, 0, time(R - 1_800_001, true, false)),
            // 아무리 큰 값도 panic 하지 않아요.
            (i64::MAX, 0, time(R, false, true)),
            (R, i64::MIN, time(R, false, true)),
            (i64::MAX, i64::MAX, time(R, false, true)),
            (i64::MIN, i64::MIN, time(R, false, true)),
        ];
        for (phone, offset, want) in cases {
            assert_eq!(decide_time(phone, offset, R), want, "{phone} {offset}");
        }
    }

    const WORK: i64 = 11;
    const OTHER: i64 = 22;
    const SEEN: i64 = 33;
    const HOME: i64 = 44;

    fn staff(late: bool, body_place: Option<i64>, seen_place: Option<i64>, att: Att) -> PlaceIn {
        PlaceIn {
            role: Role::Staff,
            late,
            body_place,
            seen_place,
            att,
        }
    }

    fn working(place: Option<i64>, guess: bool) -> Att {
        Att::Working {
            store: Some("창동".to_string()),
            place,
            guess,
        }
    }

    fn not_working(home_store: Option<&str>, home_place: Option<i64>) -> Att {
        Att::NotWorking {
            home_store: home_store.map(str::to_string),
            home_place,
        }
    }

    fn placed(place_id: i64, flags: &[&'static str]) -> Result<PlaceOut, PlaceErr> {
        Ok(PlaceOut {
            place_id,
            flags: flags.to_vec(),
        })
    }

    fn unmapped(store: &str) -> Result<PlaceOut, PlaceErr> {
        Err(PlaceErr::Unmapped {
            store: store.to_string(),
        })
    }

    #[test]
    fn place_table() {
        let office = PlaceIn {
            role: Role::Office,
            late: false,
            body_place: Some(OTHER),
            seen_place: Some(SEEN),
            att: Att::Unknown,
        };
        let rows: Vec<(&str, PlaceIn, Result<PlaceOut, PlaceErr>)> = vec![
            ("office", office, placed(OTHER, &[])),
            (
                "staff unknown",
                staff(true, Some(OTHER), Some(SEEN), Att::Unknown),
                Err(PlaceErr::AttendanceDown),
            ),
            (
                "working, no place sent",
                staff(false, None, None, working(Some(WORK), true)),
                placed(WORK, &["place_guess"]),
            ),
            (
                "working, other place sent",
                staff(false, Some(OTHER), None, working(Some(WORK), true)),
                placed(OTHER, &["place_changed"]),
            ),
            (
                "unmapped store, place sent",
                staff(false, Some(OTHER), Some(SEEN), working(None, false)),
                placed(OTHER, &["place_changed"]),
            ),
            (
                "unmapped store, late with seen place",
                staff(true, None, Some(SEEN), working(None, false)),
                placed(SEEN, &["place_guess"]),
            ),
            (
                "unmapped store, otherwise",
                staff(false, None, Some(SEEN), working(None, false)),
                unmapped("창동"),
            ),
            (
                "not working, on time",
                staff(
                    false,
                    Some(OTHER),
                    Some(SEEN),
                    not_working(Some("다산"), Some(HOME)),
                ),
                Err(PlaceErr::NotWorking),
            ),
            (
                "not working, late, place sent",
                staff(
                    true,
                    Some(OTHER),
                    Some(SEEN),
                    not_working(Some("다산"), Some(HOME)),
                ),
                placed(OTHER, &["no_attendance", "place_changed"]),
            ),
            (
                "not working, late, seen place",
                staff(
                    true,
                    None,
                    Some(SEEN),
                    not_working(Some("다산"), Some(HOME)),
                ),
                placed(SEEN, &["no_attendance"]),
            ),
            (
                "not working, late, home place",
                staff(true, None, None, not_working(Some("다산"), Some(HOME))),
                placed(HOME, &["no_attendance"]),
            ),
            (
                "not working, late, nothing",
                staff(true, None, None, not_working(Some("신규점"), None)),
                unmapped("신규점"),
            ),
        ];
        for (what, input, want) in rows {
            assert_eq!(decide_place(&input), want, "{what}");
        }
    }

    #[test]
    fn place_table_edges() {
        // 근무 위치와 같은 위치를 보내면 근무 위치예요(짐작이면 짐작 표시만).
        let same = staff(false, Some(WORK), None, working(Some(WORK), true));
        assert_eq!(decide_place(&same), placed(WORK, &["place_guess"]));
        let same = staff(false, Some(WORK), None, working(Some(WORK), false));
        assert_eq!(decide_place(&same), placed(WORK, &[]));
        // 늦은 묶음이어도 근무 위치가 있으면 그 위치예요.
        let late = staff(true, None, Some(SEEN), working(Some(WORK), false));
        assert_eq!(decide_place(&late), placed(WORK, &[]));
        // 짝 없는 매장이고 늦었어도 폰이 알던 위치가 없으면 `Unmapped`예요.
        let late = staff(true, None, None, working(None, true));
        assert_eq!(decide_place(&late), unmapped("창동"));
        // 근무 매장도 소속도 없으면 매장 이름이 빈 글이에요.
        let nothing = Att::Working {
            store: None,
            place: None,
            guess: true,
        };
        assert_eq!(
            decide_place(&staff(false, None, None, nothing)),
            unmapped("")
        );
        let nothing = staff(true, None, None, not_working(None, None));
        assert_eq!(decide_place(&nothing), unmapped(""));
        // 개통실은 근무를 보지 않아요.
        let office = PlaceIn {
            role: Role::Office,
            late: false,
            body_place: Some(OTHER),
            seen_place: None,
            att: not_working(Some("사무실(왕)"), Some(HOME)),
        };
        assert_eq!(decide_place(&office), placed(OTHER, &[]));
    }
}
