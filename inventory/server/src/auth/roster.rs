//! 세대 값으로 열쇠 끊기(설계 4-4, 약속 1-10). `me`가 입구에 방금 물은 답의 세대 값이 열쇠와 다르면 그 사람의
//! 열쇠를 모두 끝내고(`check_gen`), 하루 명단(`sweep`)으로 명단에 없거나 같은 이름이 둘이거나 세대 값이 다른
//! 사람의 열쇠·대기표를 끝내요. 받은 명단은 `local_kv`의 `roster`에 남겨요(이름 알림, 1B의 짝 맞춤·개통실
//! 고르기 화면용). 비밀번호는 명단에 없어요.

use super::key::{self, Person};
use super::lockout::ADMIN_WHO;
use crate::door::{DoorErr, Roster};
use crate::error::{ApiError, Code};
use crate::work::Seen;
use crate::St;
use rusqlite::{params, Transaction};
use serde_json::{json, Value};

/// `local_kv`에서 명단 사본의 열쇠.
pub(crate) const ROSTER_KEY: &str = "roster";

/// 입구에 방금 물은 답(`seen`)으로 열쇠의 사람을 봐요. 입구가 그 사람을 못 찾았거나(`found`가 거짓) 세대 값이
/// 다르면(비밀번호를 바꿨거나 같은 이름이 둘이 됐어요) 그 이름의 열쇠·대기표를 모두 끝내고(`gen`) 401이에요.
/// 쓰기 멈춤이면 끝내기는 건너뛰고 401만 해요(멈춤이 풀린 뒤 다음 요청이 다시 봐요). 기억한 답·남겨 둔 답으로는
/// 부르지 않아요(오래된 값으로 끊지 않게요).
pub async fn check_gen(st: &St, person: &Person, seen: &Seen) -> Result<(), ApiError> {
    if seen.found && seen.gen.as_deref() == Some(person.gen.as_str()) {
        return Ok(());
    }
    if st.mode.write_stop().is_none() {
        let name = person.name.clone();
        let now = st.clock.now_ms();
        if let Err(e) = st
            .db
            .write(move |tx| Ok(key::end_for_name(tx, &name, "gen", now)?))
            .await
        {
            st.log.line("gen_cut", &[("result", e.code.to_string())]);
        }
    }
    Err(ApiError::of(Code::Unauthorized))
}

/// 하루 명단: 입구 `roster`를 받아 명단 사본을 남기고, 살아 있는 열쇠·대기표 가운데 이름이 명단에 없거나, 같은
/// 이름이 둘(`dup`)이거나, 세대 값이 다른 것을 끝내요(`roster`). 이름이 `관리자`인 것과 사람 없는 열쇠는 건드리지
/// 않아요. 끝낸 수를 돌려줘요.
/// - 쓰기 멈춤이면 입구를 부르지 않고 `Ok(0)`이에요. 부르는 동안 쓰기 멈춤이 되면(입구의 시각으로 서버 시계가
///   틀렸다고 알게 되는 등) 받은 명단으로 아무것도 쓰지 않고 `Ok(0)`이에요.
/// - 입구가 안 되면(직원이 하나도 없는 엉터리 답도요) 아무것도 끊지 않고 그 실패예요.
/// - DB에 쓰지 못하면 로그 한 줄만 쓰고 `Ok(0)`이에요.
pub async fn sweep(st: &St) -> Result<usize, DoorErr> {
    Ok(sweep_once(st).await?.map_or(0, |(ended, _)| ended))
}

/// `sweep`의 몸통. 받은 명단을 적용했으면 `Some((끝낸 수, 그 가운데 아직 쓸 수 있던 열쇠 수))`, 쓰기 멈춤이었거나
/// DB에 쓰지 못해 아무것도 하지 않았으면 `None`이에요(뒤의 일은 이것과 입구 실패를 보고 `hello_every` 뒤에 다시 해요).
pub(crate) async fn sweep_once(st: &St) -> Result<Option<(usize, usize)>, DoorErr> {
    if st.mode.write_stop().is_some() {
        return Ok(None);
    }
    let roster = st.door.roster().await?;
    if st.mode.write_stop().is_some() {
        return Ok(None);
    }
    let now = st.clock.now_ms();
    match st.db.write(move |tx| Ok(apply(tx, &roster, now)?)).await {
        Ok(ended) => Ok(Some(ended)),
        Err(e) => {
            st.log.line("roster", &[("result", e.code.to_string())]);
            Ok(None)
        }
    }
}

/// 명단 사본을 남기고, 명단과 맞지 않는 살아 있는 열쇠·대기표를 끝내요. (끝낸 수, 그 가운데 기한이 남아 아직 쓸 수
/// 있던 열쇠 수)예요. 뒤의 수는 [명단 새로 받기]가 '로그인 ○개를 끊었어요'로 알려요(3차 점검 새 눈: 기한이 지난 PC
/// 로그인은 끝냄 표시 없이 남아 있어서, 매일 로그인하던 사람이 빠지면 지난 로그인까지 세어 수가 부풀었어요. 승인
/// 대기표는 로그인이 아니에요).
fn apply(tx: &Transaction, roster: &Roster, now_ms: i64) -> rusqlite::Result<(usize, usize)> {
    save(tx, roster, now_ms)?;
    let live: Vec<(i64, String, Option<String>, bool)> = {
        let mut stmt = tx.prepare(
            "SELECT session_id, name, gen, kind = 'key' AND expires_at > ?2 FROM sessions
             WHERE ended_at IS NULL AND name IS NOT NULL AND name <> ?1",
        )?;
        let rows = stmt.query_map(params![ADMIN_WHO, now_ms], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let (mut ended, mut usable) = (0, 0);
    for (session_id, name, gen, in_use) in live {
        if !on_roster(roster, &name, gen.as_deref()) {
            key::end(tx, session_id, "roster", now_ms)?;
            ended += 1;
            if in_use {
                usable += 1;
            }
        }
    }
    Ok((ended, usable))
}

/// 명단에 그 이름 그대로인 줄이 꼭 하나 있고, 그 줄이 `dup`이 아니고, 세대 값이 열쇠의 것과 같은지.
fn on_roster(roster: &Roster, name: &str, gen: Option<&str>) -> bool {
    let mut same = roster.staff.iter().filter(|s| s.name == name);
    match (same.next(), same.next()) {
        (Some(row), None) => !row.dup && gen.is_some() && row.gen.as_deref() == gen,
        _ => false,
    }
}

/// `local_kv`의 `roster`에 `{"at", "staff":[{name, home_store, test, gen, dup}], "stores"}`로 남겨요.
fn save(tx: &Transaction, roster: &Roster, now_ms: i64) -> rusqlite::Result<()> {
    let staff: Vec<Value> = roster
        .staff
        .iter()
        .map(|s| {
            json!({
                "name": s.name,
                "home_store": s.home_store,
                "test": s.test,
                "gen": s.gen,
                "dup": s.dup,
            })
        })
        .collect();
    let value = json!({ "at": now_ms, "staff": staff, "stores": roster.stores });
    tx.execute(
        "INSERT INTO local_kv(key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![ROSTER_KEY, value.to_string(), now_ms],
    )?;
    Ok(())
}
