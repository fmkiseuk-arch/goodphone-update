//! 오늘 근무 저장소(설계 4-5, 약속 2-2·3-4): 출퇴근 입구가 알려 준 '오늘 근무'를 (이름, 한국 날짜)마다
//! 마지막 답으로 남기고, 10분 동안 기억하고, 입구가 안 될 때 같은 날 값으로 대신하고, 출퇴근 매장을
//! 재고 위치로 바꾸고, 표시 이름을 만들어요. 입구는 늘 트랜잭션 밖에서 불러요.

use crate::clock::{kst_date, kst_hour, kst_prev_date};
use crate::door::{DoorErr, DoorPerson, DoorState, DoorToday, TodayPerson};
use crate::events::Role;
use crate::limits::{WORK_MEMORY_MS, WORK_RECHECK_MS};
use crate::St;
use rusqlite::{params, Connection, OptionalExtension, Row, Transaction};
use serde_json::{json, Value};

/// 입구가 한 사람에 대해 알려 준 것(그날 마지막으로 받은 답).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Seen {
    pub name: String,
    pub kst_date: String,
    pub found: bool,
    pub dup: bool,
    pub gen: Option<String>,
    pub home_store: Option<String>,
    pub test: bool,
    pub working: bool,
    pub work_store: Option<String>,
    pub guess: bool,
    pub work_date: Option<String>,
    /// 입구에 물어서 받은 때(서버 시계).
    pub asked_at: i64,
}

/// (이름, 한국 날짜) 줄을 넣거나 덮어써요.
pub fn save(tx: &Transaction, s: &Seen) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO today_seen(name, kst_date, found, dup, gen, home_store, test, working,
             work_store, guess, work_date, asked_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
         ON CONFLICT(name, kst_date) DO UPDATE SET
             found = excluded.found, dup = excluded.dup, gen = excluded.gen,
             home_store = excluded.home_store, test = excluded.test, working = excluded.working,
             work_store = excluded.work_store, guess = excluded.guess,
             work_date = excluded.work_date, asked_at = excluded.asked_at, deleted = 0",
        params![
            s.name,
            s.kst_date,
            s.found,
            s.dup,
            s.gen,
            s.home_store,
            s.test,
            s.working,
            s.work_store,
            s.guess,
            s.work_date,
            s.asked_at
        ],
    )?;
    Ok(())
}

/// `login`의 답으로 만든 줄(그 자리에서 방금 물은 것).
pub fn from_login(p: &DoorPerson, t: &DoorToday, now_ms: i64) -> Seen {
    Seen {
        name: p.name.clone(),
        kst_date: kst_date(now_ms),
        found: true,
        dup: false,
        gen: Some(p.gen.clone()),
        home_store: p.home_store.clone(),
        test: p.test,
        working: t.working,
        work_store: t.work_store.clone(),
        guess: t.guess,
        work_date: t.work_date.clone(),
        asked_at: now_ms,
    }
}

fn from_today(p: TodayPerson, date: String, asked_at: i64) -> Seen {
    Seen {
        name: p.name,
        kst_date: date,
        found: p.found,
        dup: p.dup,
        gen: p.gen,
        home_store: p.home_store,
        test: p.test,
        working: p.working,
        work_store: p.work_store,
        guess: p.guess,
        work_date: p.work_date,
        asked_at,
    }
}

/// 늘 입구에 물어요. `at`이 없을 때만 저장해요(옛 시각의 답이 오늘 줄을 덮지 않게요).
/// 쓰기 멈춤이면 저장을 건너뛰고, 저장이 실패해도 답은 그대로 돌려줘요(실패는 로그만. SQLite 코드는 `Db`가
/// 따로 남겨요).
pub async fn fresh(st: &St, name: &str, at: Option<i64>) -> Result<Seen, DoorErr> {
    let people = st.door.today(&[name.to_string()], at).await?;
    let now = st.clock.now_ms();
    let person = people
        .into_iter()
        .next()
        .ok_or(DoorErr::Down(DoorState::Unreachable))?;
    let seen = from_today(person, kst_date(at.unwrap_or(now)), now);
    if at.is_none() && st.mode.write_stop().is_none() {
        let row = seen.clone();
        if let Err(e) = st.db.write(move |tx| Ok(save(tx, &row)?)).await {
            st.log.line("work_save", &[("result", e.code.to_string())]);
        }
    }
    Ok(seen)
}

/// 값이 어디서 왔는지.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source {
    Live,
    Cached,
    None,
}

impl Source {
    pub fn as_str(self) -> &'static str {
        match self {
            Source::Live => "live",
            Source::Cached => "cached",
            Source::None => "none",
        }
    }
}

/// 지금 알 수 있는 오늘 근무와 그 출처.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Work {
    pub seen: Option<Seen>,
    pub source: Source,
}

const SEEN_COLUMNS: &str = "name, kst_date, found, dup, gen, home_store, test, working,
    work_store, guess, work_date, asked_at";

fn read_seen(r: &Row) -> rusqlite::Result<Seen> {
    Ok(Seen {
        name: r.get(0)?,
        kst_date: r.get(1)?,
        found: r.get(2)?,
        dup: r.get(3)?,
        gen: r.get(4)?,
        home_store: r.get(5)?,
        test: r.get(6)?,
        working: r.get(7)?,
        work_store: r.get(8)?,
        guess: r.get(9)?,
        work_date: r.get(10)?,
        asked_at: r.get(11)?,
    })
}

fn row_of(conn: &Connection, name: &str, date: &str) -> rusqlite::Result<Option<Seen>> {
    conn.query_row(
        &format!(
            "SELECT {SEEN_COLUMNS} FROM today_seen
             WHERE name = ?1 AND kst_date = ?2 AND deleted = 0"
        ),
        params![name, date],
        read_seen,
    )
    .optional()
}

/// 접수처럼 '일하지 않음'이면 바로 막는 곳과 앱을 열 때(`/me`)의 오늘 값: `current`가 일하지 않음이고 그 답이 5초보다
/// 오래됐으면(10분 기억) 입구에 한 번 더 물어요. 방금 출근 찍은 사람이 10분 동안 막히지 않게요. 입구가 안 되면 `current` 그대로.
/// `current`가 방금 입구에 물었다 실패한 값(`Cached`)이면 다시 묻지 않아요(입구가 죽었을 때 기다림이 두 번 되지 않게).
pub async fn sure(st: &St, name: &str) -> Work {
    let w = current(st, name).await;
    let now = st.clock.now_ms();
    let stale_no = w.source == Source::Live
        && w.seen
            .as_ref()
            .is_some_and(|s| !s.working && now - s.asked_at > WORK_RECHECK_MS);
    if !stale_no {
        return w;
    }
    match fresh(st, name, None).await {
        Ok(seen) => Work {
            seen: Some(seen),
            source: Source::Live,
        },
        Err(_) => w,
    }
}

/// 오늘 값: 10분 안에 받은 줄이 있으면 그대로(`Live`), 아니면 입구에 묻고, 입구가 안 되면 같은 날 값(`Cached`).
pub async fn current(st: &St, name: &str) -> Work {
    let now = st.clock.now_ms();
    let today = kst_date(now);
    let owned = name.to_string();
    let known = st
        .db
        .read(move |c| Ok(row_of(c, &owned, &today)?))
        .await
        .ok()
        .flatten();
    if let Some(row) = known {
        if now - row.asked_at <= WORK_MEMORY_MS {
            return Work {
                seen: Some(row),
                source: Source::Live,
            };
        }
    }
    if let Ok(seen) = fresh(st, name, None).await {
        return Work {
            seen: Some(seen),
            source: Source::Live,
        };
    }
    let owned = name.to_string();
    let kept = st
        .db
        .read(move |c| Ok(stored(c, &owned, now)?))
        .await
        .ok()
        .flatten();
    match kept {
        Some(seen) => Work {
            seen: Some(seen),
            source: Source::Cached,
        },
        None => Work {
            seen: None,
            source: Source::None,
        },
    }
}

/// `t`의 한국 날짜에 남겨 둔 값. 어제 줄을 쓴 답(새벽 5시 규칙)은 `t`가 새벽 5시 전일 때만 써요.
pub fn stored(conn: &Connection, name: &str, t_ms: i64) -> rusqlite::Result<Option<Seen>> {
    let date = kst_date(t_ms);
    let Some(row) = row_of(conn, name, &date)? else {
        return Ok(None);
    };
    let prev = kst_prev_date(&date);
    let uses_yesterday = row.work_date.is_some() && row.work_date == prev;
    if uses_yesterday && kst_hour(t_ms) >= 5 {
        return Ok(None);
    }
    Ok(Some(row))
}

/// 출퇴근 매장 이름 → 사용 중인 위치(번호, 이름). 짝이 없거나 위치가 안 쓰는 것이면 `None`이에요.
pub fn place_of_store(conn: &Connection, store: &str) -> rusqlite::Result<Option<(i64, String)>> {
    conn.query_row(
        "SELECT p.place_id, p.name FROM place_alias a JOIN places p ON p.place_id = a.place_id
         WHERE a.store = ?1 AND a.deleted = 0 AND p.deleted = 0 AND p.active = 1",
        [store],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
}

/// 사용 중인 위치 가운데 순서가 가장 작은 것(같으면 이름 순으로 앞).
pub fn head_office(conn: &Connection) -> rusqlite::Result<Option<(i64, String)>> {
    conn.query_row(
        "SELECT place_id, name FROM places WHERE deleted = 0 AND active = 1
         ORDER BY sort, name LIMIT 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
}

pub fn place_name(conn: &Connection, place_id: i64) -> rusqlite::Result<Option<String>> {
    conn.query_row(
        "SELECT name FROM places WHERE place_id = ?1",
        [place_id],
        |r| r.get(0),
    )
    .optional()
}

/// 앱에 가는 `work` 칸(약속 2-2).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WorkView {
    pub working: Option<bool>,
    pub place_id: Option<i64>,
    pub place_name: Option<String>,
    pub store: Option<String>,
    pub guess: bool,
    pub unmapped: bool,
    pub source: Source,
    pub as_of: Option<i64>,
}

impl WorkView {
    pub fn to_json(&self) -> Value {
        json!({
            "working": self.working,
            "place_id": self.place_id,
            "place_name": self.place_name,
            "store": self.store,
            "guess": self.guess,
            "unmapped": self.unmapped,
            "source": self.source.as_str(),
            "as_of": self.as_of,
        })
    }
}

pub fn view(conn: &Connection, w: &Work) -> rusqlite::Result<WorkView> {
    let mut v = WorkView {
        working: None,
        place_id: None,
        place_name: None,
        store: None,
        guess: false,
        unmapped: false,
        source: w.source,
        as_of: None,
    };
    let Some(seen) = &w.seen else {
        return Ok(v);
    };
    if w.source == Source::None {
        return Ok(v);
    }
    v.working = Some(seen.working);
    v.as_of = Some(seen.asked_at);
    if seen.working {
        v.guess = seen.guess;
        v.store = seen.work_store.clone();
        // 근무 매장이 비어 있어도 위치를 못 찾은 것과 같아서, 앱이 위치를 고르게 해요.
        let found = match &seen.work_store {
            Some(store) => place_of_store(conn, store)?,
            None => None,
        };
        match found {
            Some((id, name)) => {
                v.place_id = Some(id);
                v.place_name = Some(name);
            }
            None => v.unmapped = true,
        }
    }
    Ok(v)
}

/// (`display`, `label`). `label`은 `<소속매장> <이름>`(소속이 없으면 이름만), `display`는 다른 위치에서
/// 일하는 날에만 ` · <근무 위치>`가 붙어요.
pub fn display(
    conn: &Connection,
    home_store: Option<&str>,
    name: &str,
    seen: Option<&Seen>,
) -> rusqlite::Result<(String, String)> {
    let label = match home_store {
        Some(home) => format!("{home} {name}"),
        None => name.to_string(),
    };
    let Some(seen) = seen.filter(|s| s.working) else {
        return Ok((label.clone(), label));
    };
    let Some(work_store) = seen.work_store.as_deref() else {
        return Ok((label.clone(), label));
    };
    if Some(work_store) == home_store {
        return Ok((label.clone(), label));
    }
    let Some((work_id, work_name)) = place_of_store(conn, work_store)? else {
        return Ok((label.clone(), label));
    };
    if let Some(home) = home_store {
        if place_of_store(conn, home)?.map(|(id, _)| id) == Some(work_id) {
            return Ok((label.clone(), label));
        }
    }
    Ok((format!("{label} · {work_name}"), label))
}

/// 새 묶음의 기본 위치: 직원은 없어요. 사무실은 근무 중인 위치, 없으면 본점(순서가 가장 앞인 위치).
pub fn default_place_id(
    conn: &Connection,
    role: Role,
    v: &WorkView,
) -> rusqlite::Result<Option<i64>> {
    if role != Role::Office {
        return Ok(None);
    }
    if v.working == Some(true) {
        if let Some(id) = v.place_id {
            return Ok(Some(id));
        }
    }
    Ok(head_office(conn)?.map(|(id, _)| id))
}
