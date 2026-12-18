//! 장부 이름표(판매 ② 약속 1-4): 우리 값(`ours`) → 장부 글(`ledger`). 줄은 지우지 않고 뺀 줄은 `deleted = 1`.

use rusqlite::{params, Connection, OptionalExtension, Transaction};
use std::collections::{BTreeMap, BTreeSet};

/// 이름표 종류(약속 1-4 표 차례).
pub const KINDS: [&str; 10] = [
    "store", "agency", "device", "plan", "benefit", "ins", "add", "wired", "wtype", "route",
];

/// 대리점을 켜는 통신사 짧은 글(약속 0-1).
pub const CARS: [&str; 3] = ["SK", "KT", "LG"];

/// 이름표 한 줄의 장부 글. 없거나 뺀 줄이면 `None`.
pub fn get(c: &Connection, kind: &str, ours: &str) -> rusqlite::Result<Option<String>> {
    c.query_row(
        "SELECT ledger FROM ledger_names WHERE kind = ?1 AND ours = ?2 AND deleted = 0",
        params![kind, ours],
        |r| r.get(0),
    )
    .optional()
}

/// 한 종류를 통째로 바꿔요. 빠진 줄은 `deleted = 1`, 같은 줄은 건드리지 않아요(바뀜 번호도 그대로).
/// 같은 `ours`가 둘이면 뒤의 것이에요. 돌려주는 값은 받은 줄 수예요.
pub fn put_kind(
    tx: &Transaction,
    kind: &str,
    rows: &[(String, String)],
    now: i64,
) -> rusqlite::Result<usize> {
    let mut want: BTreeMap<&str, &str> = BTreeMap::new();
    for (ours, ledger) in rows {
        want.insert(ours.as_str(), ledger.as_str());
    }
    let live: BTreeSet<String> = {
        let mut st = tx.prepare("SELECT ours FROM ledger_names WHERE kind = ?1 AND deleted = 0")?;
        let got = st
            .query_map([kind], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<_>>()?;
        got
    };
    for gone in live.iter().filter(|o| !want.contains_key(o.as_str())) {
        tx.execute(
            "UPDATE ledger_names SET deleted = 1, updated_at = ?3 WHERE kind = ?1 AND ours = ?2",
            params![kind, gone, now],
        )?;
    }
    for (ours, ledger) in &want {
        tx.execute(
            "INSERT INTO ledger_names(kind, ours, ledger, updated_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(kind, ours) DO UPDATE SET ledger = excluded.ledger, deleted = 0,
               updated_at = excluded.updated_at
             WHERE ledger_names.ledger <> excluded.ledger OR ledger_names.deleted <> 0",
            params![kind, ours, ledger, now],
        )?;
    }
    Ok(rows.len())
}

/// 모든 종류의 살아 있는 줄(`ours` 차례). 줄이 없는 종류도 빈 목록으로 있어요.
pub fn all(c: &Connection) -> rusqlite::Result<BTreeMap<String, Vec<(String, String)>>> {
    let mut out: BTreeMap<String, Vec<(String, String)>> =
        KINDS.iter().map(|k| (k.to_string(), Vec::new())).collect();
    let mut st = c.prepare(
        "SELECT kind, ours, ledger FROM ledger_names WHERE deleted = 0 ORDER BY kind, ours",
    )?;
    let rows = st.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
        ))
    })?;
    for row in rows {
        let (kind, ours, ledger) = row?;
        if let Some(list) = out.get_mut(&kind) {
            list.push((ours, ledger));
        }
    }
    Ok(out)
}

fn live(c: &Connection, kind: &str) -> rusqlite::Result<Vec<(String, String)>> {
    let mut st = c.prepare(
        "SELECT ours, ledger FROM ledger_names WHERE kind = ?1 AND deleted = 0 ORDER BY ours",
    )?;
    let got = st
        .query_map([kind], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect();
    got
}

/// 켜진 대리점: 통신사 짧은 글 → 장부 대리점 글(`ours` 차례). `SK`·`KT`·`LG`는 늘 있어요. 유선 '기타'
/// 통신사(약속 1-3: 통신사 글 그대로)도 이름표에 `<그 글>|<대리점>` 줄이 있으면 그 글 열쇠로 있어요(마지막 점검 2).
pub fn agencies(c: &Connection) -> rusqlite::Result<BTreeMap<String, Vec<String>>> {
    let mut out: BTreeMap<String, Vec<String>> =
        CARS.iter().map(|k| (k.to_string(), Vec::new())).collect();
    for (ours, ledger) in live(c, "agency")? {
        let car = ours.split_once('|').map(|(car, _)| car).unwrap_or("");
        if !car.is_empty() {
            out.entry(car.to_string()).or_default().push(ledger);
        }
    }
    Ok(out)
}

/// 판매루트 목록: 장부 글(장부에 그대로 들어가요), 차례는 `ours` 차례.
pub fn routes(c: &Connection) -> rusqlite::Result<Vec<String>> {
    Ok(live(c, "route")?.into_iter().map(|(_, l)| l).collect())
}
