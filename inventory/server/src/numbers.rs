//! 번호 규칙과 '같은 번호가 살아 있나'(약속 0-1, 설계 9-1). 살아 있는지 판단하는 곳은 `find_live` 하나예요.

use goodphone_core::{number_matches, number_ok, Brand};
use rusqlite::{params, Connection, OptionalExtension};

/// `apple`·`samsung` 글을 브랜드로. 그 밖의 글은 `None`이에요.
pub fn brand_of(s: &str) -> Option<Brand> {
    match s {
        "apple" => Some(Brand::Apple),
        "samsung" => Some(Brand::Samsung),
        _ => None,
    }
}

/// 번호가 규칙에 맞는지. 바코드 원문(`raw`)이 있으면 원문에서 다시 읽은 값과 같아야 하고,
/// 없으면 손으로 넣은 번호의 모양만 봐요.
pub fn number_valid(brand: &Brand, number: &str, raw: Option<&str>, format: Option<&str>) -> bool {
    match raw {
        Some(raw) => number_matches(brand, number, raw, format),
        None => number_ok(brand, number),
    }
}

/// 지금 살아 있는 폰 한 대(상태가 `pending`·`stock`·`transit`·`customer_out`이고 시험이 아닌 것).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LiveUnit {
    pub unit_id: i64,
    pub batch_id: String,
    pub state: String,
    pub place_id: i64,
    pub place_name: String,
    pub in_date: String,
    pub model_id: Option<i64>,
    /// 이동중이면 받을 곳 이름(`place_*`는 보낸 곳 그대로예요).
    pub to_place_name: Option<String>,
}

/// 같은 번호가 살아 있는 폰. `check`·등록·되돌리기가 모두 이 함수로 판단해요.
pub fn find_live(
    conn: &Connection,
    brand: &str,
    number: &str,
) -> rusqlite::Result<Option<LiveUnit>> {
    conn.query_row(
        "SELECT u.unit_id, u.batch_id, u.state, u.place_id, p.name, b.in_date, u.model_id,
                CASE WHEN u.state = 'transit' THEN tp.name END
         FROM units u
         JOIN batches b ON b.batch_id = u.batch_id
         JOIN places p ON p.place_id = u.place_id
         LEFT JOIN places tp ON tp.place_id = u.to_place_id
         WHERE u.brand = ?1 AND u.number = ?2 AND u.test = 0
           AND u.state IN ('pending','stock','transit','customer_out')",
        params![brand, number],
        |r| {
            Ok(LiveUnit {
                unit_id: r.get(0)?,
                batch_id: r.get(1)?,
                state: r.get(2)?,
                place_id: r.get(3)?,
                place_name: r.get(4)?,
                in_date: r.get(5)?,
                model_id: r.get(6)?,
                to_place_name: r.get(7)?,
            })
        },
    )
    .optional()
}

/// 같은 번호·같은 시험 표시의 나간(`out`) 폰 가운데 마지막 것의 (나감 종류, 나간 때).
pub fn last_out(
    conn: &Connection,
    brand: &str,
    number: &str,
    test: bool,
) -> rusqlite::Result<Option<(String, i64)>> {
    conn.query_row(
        "SELECT COALESCE(out_kind, 'sale'), COALESCE(out_at, state_at, 0) FROM units
         WHERE brand = ?1 AND number = ?2 AND test = ?3 AND state = 'out' AND deleted = 0
         ORDER BY COALESCE(out_at, state_at, 0) DESC, unit_id DESC LIMIT 1",
        params![brand, number, test],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
}

/// 그 번호의 나간(`out`) 진짜 폰 가운데 마지막 것(`last_out`과 같은 차례)의 폰 번호. [나감 취소]는 이 기록만 되고, 이보다
/// 앞서 반려한 기록은 되돌리지 않아요.
pub fn last_out_unit(
    conn: &Connection,
    brand: &str,
    number: &str,
) -> rusqlite::Result<Option<i64>> {
    conn.query_row(
        "SELECT unit_id FROM units
         WHERE brand = ?1 AND number = ?2 AND test = 0 AND state = 'out' AND deleted = 0
         ORDER BY COALESCE(out_at, state_at, 0) DESC, unit_id DESC LIMIT 1",
        params![brand, number],
        |r| r.get(0),
    )
    .optional()
}

/// 예전에 반려된 기록.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Rejected {
    pub rejected_at: i64,
    pub reason: Option<String>,
}

/// 시험이 아닌 `rejected` 가운데 가장 늦게 반려된 것.
pub fn last_rejected(
    conn: &Connection,
    brand: &str,
    number: &str,
) -> rusqlite::Result<Option<Rejected>> {
    conn.query_row(
        "SELECT rejected_at, rejected_reason FROM units
         WHERE brand = ?1 AND number = ?2 AND test = 0 AND state = 'rejected'
           AND rejected_at IS NOT NULL
         ORDER BY rejected_at DESC, unit_id DESC LIMIT 1",
        params![brand, number],
        |r| {
            Ok(Rejected {
                rejected_at: r.get(0)?,
                reason: r.get(1)?,
            })
        },
    )
    .optional()
}

/// 찾기 글: 빈칸과 하이픈을 빼고 대문자로.
pub fn normalize_query(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .flat_map(char::to_uppercase)
        .collect()
}
