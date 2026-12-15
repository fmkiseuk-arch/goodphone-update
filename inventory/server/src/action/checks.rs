//! 확인할 것(2단계 약속 1-8)의 저장하는 줄. 한 일 번호에는 종류마다 한 줄이에요(`checks_once` 색인).

use rusqlite::{params, Transaction};
use serde_json::Value;

/// 저절로 확인한 사람과 메모(약속 1-8).
const AUTO_BY: &str = "서버";
const AUTO_NOTE: &str = "나중에 들어갔어요";

/// 늦게 온 일·되살린 일의 몸을 남겨요. 그 일 번호의 그 종류 줄이 이미 있으면 몸만 새로 바꿔요.
#[allow(clippy::too_many_arguments)]
pub fn upsert_once(
    tx: &Transaction,
    kind: &str,
    action_id: &str,
    place_id: Option<i64>,
    actor_display: Option<&str>,
    reason: Option<&str>,
    body: &Value,
    test: bool,
    now: i64,
) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO checks(kind, action_id, place_id, actor_display, reason, body, test, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(kind, action_id) DO UPDATE SET body = excluded.body",
        params![
            kind,
            action_id,
            place_id,
            actor_display,
            reason,
            body.to_string(),
            test,
            now
        ],
    )?;
    Ok(())
}

/// 이관·수령 변경·철회 재입고처럼 들어간 일의 확인할 것 한 줄(몸 없음). 이미 있으면 그대로 둬요.
#[allow(clippy::too_many_arguments)]
pub fn add(
    tx: &Transaction,
    kind: &str,
    action_id: &str,
    place_id: Option<i64>,
    actor_display: Option<&str>,
    reason: Option<&str>,
    test: bool,
    now: i64,
) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO checks(kind, action_id, place_id, actor_display, reason, test, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(kind, action_id) DO NOTHING",
        params![kind, action_id, place_id, actor_display, reason, test, now],
    )?;
    Ok(())
}

/// 그 일이 나중에 들어갔어요: 아직 확인 안 한 `late_conflict`·`replay_failed` 줄을 서버가 확인해요.
pub fn resolve_by_action(tx: &Transaction, action_id: &str, now: i64) -> rusqlite::Result<usize> {
    tx.execute(
        "UPDATE checks SET done_at = ?2, done_by = ?3, done_note = ?4
         WHERE action_id = ?1 AND kind IN ('late_conflict', 'replay_failed') AND done_at IS NULL",
        params![action_id, now, AUTO_BY, AUTO_NOTE],
    )
}
