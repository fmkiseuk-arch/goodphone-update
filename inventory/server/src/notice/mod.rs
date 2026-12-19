//! 판매 ③-2 견적서·안내장(설계 `2026-12-18-sales3b-notice-design.md`): 관리자가 넣은 안내장 문구 파일을 검사·저장하고
//! PC 인쇄 화면에 내줘요. 진짜 문구는 저장소에 없어요. 그리기는 화면이 해요.

pub mod api;
pub mod kit;

use rusqlite::{params, Connection, OptionalExtension, Transaction};

/// DB에 있는 문구 파일 한 줄.
pub struct NoticeRow {
    pub v: String,
    pub body: String,
    pub keys: i64,
    pub by_name: String,
    pub at: i64,
    pub chg: i64,
}

/// 문구 파일 표지(넣은 때 · 바뀜 번호): 같은 판으로 다시 넣어도 달라져요. PC는 `have`로 보내요.
pub fn tag(at: i64, chg: i64) -> String {
    format!("{chg}-{at}")
}

/// 문구 파일을 통째로 바꿔요(줄은 늘 `id = 1` 하나).
pub fn put(
    tx: &Transaction,
    text: &str,
    info: &kit::NoticeInfo,
    by: &str,
    now: i64,
) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO notice_kit(id, v, body, keys, by_name, at)
         VALUES (1, ?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET v = excluded.v, body = excluded.body, keys = excluded.keys,
           by_name = excluded.by_name, at = excluded.at",
        params![info.v, text, info.keys as i64, by, now],
    )?;
    Ok(())
}

/// 지금 문구 파일(없으면 None).
pub fn row(c: &Connection) -> rusqlite::Result<Option<NoticeRow>> {
    c.query_row(
        "SELECT v, body, keys, by_name, at, chg FROM notice_kit WHERE id = 1",
        [],
        |r| {
            Ok(NoticeRow {
                v: r.get(0)?,
                body: r.get(1)?,
                keys: r.get(2)?,
                by_name: r.get(3)?,
                at: r.get(4)?,
                chg: r.get(5)?,
            })
        },
    )
    .optional()
}

/// 상태 줄(`forms/status`의 `notice`): 판 · 넣은 때 · 넣은 사람 · 항목 수. 글은 읽지 않아요.
pub fn head(c: &Connection) -> rusqlite::Result<Option<(String, i64, String, i64)>> {
    c.query_row(
        "SELECT v, at, by_name, keys FROM notice_kit WHERE id = 1",
        [],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )
    .optional()
}
