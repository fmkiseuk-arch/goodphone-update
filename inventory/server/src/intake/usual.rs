//! 평소 통신사(붙여넣기 입고 설계 3-3): 그 거래처나 그 모델의 폰이 지금까지 늘 쓰던 통신사. 통신사는 거래처로 정해져요. 그래서
//! 부르는 쪽은 거래처를 먼저 묻고, 거래처로 모를 때만 모델을 물어요.

use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::collections::HashMap;

/// 그 거래처(`?1`)에서 들어와 한 번이라도 재고가 된 폰, 새로 확인한 것부터 30대(더 보면 바뀐 통신사를 오래 못 따라가요).
/// `?2`는 세지 않을 묶음이에요. 되돌린 들여오기의 폰은 확인 표시가 남아 있어서 상태도 봐요.
pub const SUPPLIER_SQL: &str = "
    SELECT u.carrier FROM batches b JOIN units u ON u.batch_id = b.batch_id
    WHERE b.supplier_id = ?1 AND b.deleted = 0 AND b.batch_id IS NOT ?2
      AND u.confirmed_at IS NOT NULL AND u.state NOT IN ('pending','rejected')
      AND u.test = 0 AND u.deleted = 0
    ORDER BY b.confirmed_at DESC, u.unit_id DESC LIMIT 30";

/// `SUPPLIER_SQL`과 같은데 그 모델(`?1`)의 폰이에요.
pub const MODEL_SQL: &str = "
    SELECT u.carrier FROM units u
    WHERE u.model_id = ?1 AND u.batch_id IS NOT ?2
      AND u.confirmed_at IS NOT NULL AND u.state NOT IN ('pending','rejected')
      AND u.test = 0 AND u.deleted = 0
    ORDER BY u.confirmed_at DESC, u.unit_id DESC LIMIT 30";

/// 확인 대기 묶음(`?1`)의 확인할 폰(`pending`과 확인 전으로 나간 폰)마다: 통신사 · 모델 · 거래처 · 그 거래처에 사람이 정한 기본 ·
/// [입고하기]가 짐작으로 넣은 통신사 그대로인지. 그 묶음의 폰만 읽게 상태는 `+`로 적어요(`view::ROW_SELECT`처럼).
pub const LOOK_SQL: &str = "
    SELECT u.unit_id, u.carrier, u.model_id, b.supplier_id, s.default_carrier,
           EXISTS (SELECT 1 FROM events e WHERE e.unit_id = u.unit_id AND e.kind = 'batch_registered'
                   AND json_extract(e.data, '$.carrier_guess') = u.carrier)
    FROM batches b JOIN units u ON u.batch_id = b.batch_id
    LEFT JOIN suppliers s ON s.supplier_id = b.supplier_id
    WHERE b.batch_id = ?1 AND b.state = 'pending' AND u.deleted = 0
      AND (+u.state = 'pending' OR (+u.state = 'out' AND u.confirmed_at IS NULL))";

/// 평소 통신사와 얼마나 늘 그랬는지.
#[derive(Clone, Debug, PartialEq)]
pub struct Often {
    pub carrier: String,
    /// `few` 열 대가 안 돼요 · `all` 열 대부터이고 모두 같아요 · `most` 열 대부터인데 다른 것도 섞였어요. 화면은 `all`일 때만 '늘'이라고
    /// 해요.
    pub how: &'static str,
}

/// 통신사를 견줄 것.
#[derive(Clone, Debug, PartialEq)]
pub struct Expected {
    pub carrier: String,
    /// 무엇의 것인지: `default` 사람이 정한 거래처의 기본 · `supplier` 거래처의 평소 · `model` 모델의 평소.
    pub by: &'static str,
    /// 평소면 얼마나 늘 그랬는지(`Often::how`).
    pub how: Option<&'static str>,
}

/// 확인하기 전에 통신사를 살펴볼 폰.
#[derive(Clone, Debug, PartialEq)]
pub struct Look {
    pub unit_id: i64,
    /// 통신사를 모르는 폰인지(목록은 '통신사 모름'으로 따로 세요).
    pub unknown: bool,
    /// 이것과 달라요. 없으면 다르지는 않은데 짐작으로 넣은 그대로예요.
    pub expected: Option<Expected>,
}

/// 그 거래처의 평소 통신사. `carriers`(설정의 통신사 목록)에 없는 글과 '모름'은 안 세요.
pub fn usual_carrier_of_supplier(
    conn: &Connection,
    supplier_id: i64,
    carriers: &[String],
) -> rusqlite::Result<Option<String>> {
    Ok(look(conn, SUPPLIER_SQL, supplier_id, None, carriers)?.map(|o| o.carrier))
}

/// 그 모델(색까지)의 평소 통신사.
pub fn usual_carrier_of_model(
    conn: &Connection,
    model_id: i64,
    carriers: &[String],
) -> rusqlite::Result<Option<String>> {
    Ok(look(conn, MODEL_SQL, model_id, None, carriers)?.map(|o| o.carrier))
}

/// 센 폰의 열에 아홉이 같으면 그 통신사(그래서 열 대가 안 되면 모두 같아야 해요). 아니면 몰라요.
fn look(
    conn: &Connection,
    sql: &str,
    id: i64,
    but: Option<&str>,
    carriers: &[String],
) -> rusqlite::Result<Option<Often>> {
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map(params![id, but], |r| r.get(0))?;
    let mut seen = rows.collect::<rusqlite::Result<Vec<String>>>()?;
    seen.retain(|c| carriers.contains(c));
    let all = seen.len();
    let count = |c: &String| seen.iter().filter(|s| *s == c).count();
    let most = carriers.iter().max_by_key(|c| count(c));
    let usual = most.filter(|c| count(c) > 0 && count(c) * 10 >= all * 9);
    Ok(usual.map(|c| Often {
        carrier: c.clone(),
        how: match count(c) {
            _ if all < 10 => "few",
            n if n == all => "all",
            _ => "most",
        },
    }))
}

/// 그 묶음(`?1`)보다 뒤에 같은 거래처로 들어와 확인된 묶음(가장 새로 확인한 것). 먼저 들어온 것을 나중에 확인한 것은 더 새로운 소식이
/// 아니라서 빼요.
pub const NEWER_SQL: &str = "
    SELECT n.batch_id FROM batches b JOIN batches n ON n.supplier_id = b.supplier_id
    WHERE b.batch_id = ?1 AND n.confirmed_at > b.registered_at AND n.registered_at > b.registered_at
      AND n.state = 'confirmed' AND n.test = 0 AND n.deleted = 0
    ORDER BY n.confirmed_at DESC LIMIT 1";

/// [입고하기]가 들고 있는 '지난번에 넣은 묶음'의 지금.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Last {
    pub supplier_id: Option<i64>,
    /// 폰들의 지금 통신사. 섞였거나 모르면 없어요.
    pub carrier: Option<String>,
    /// 짐작해 넣은 그대로이고 아직 확인 대기인지.
    pub guess: bool,
}

/// 지난번에 넣은 묶음의 지금. 다음 묶음의 처음 통신사라서, 개통실이 고쳤으면 고친 것을, 그 뒤에 같은 거래처로 들어와 확인된 것이 있으면
/// 그것을 따라요. 반려했거나 없는 묶음이면 없어요.
pub fn last_now(
    conn: &Connection,
    batch_id: &str,
    carriers: &[String],
) -> rusqlite::Result<Option<Last>> {
    let sql = "SELECT supplier_id, state = 'pending' FROM batches
               WHERE batch_id = ?1 AND state <> 'rejected' AND deleted = 0";
    let own = conn.query_row(sql, [batch_id], |r| Ok((r.get(0)?, r.get(1)?)));
    let Some((supplier_id, pending)) = own.optional()? else {
        return Ok(None);
    };
    let newer = conn.query_row(NEWER_SQL, [batch_id], |r| r.get::<_, String>(0));
    let newer = newer.optional()?;
    let mut stmt = conn.prepare(
        "SELECT DISTINCT u.carrier, ?2 AND EXISTS (
             SELECT 1 FROM events e WHERE e.unit_id = u.unit_id AND e.kind = 'batch_registered'
             AND json_extract(e.data, '$.carrier_guess') = u.carrier)
         FROM units u WHERE u.batch_id = ?1 AND u.state <> 'rejected' AND u.deleted = 0",
    )?;
    let ask = params![newer.as_deref().unwrap_or(batch_id), pending && newer.is_none()];
    let rows = stmt.query_map(ask, |r| Ok((r.get(0)?, r.get(1)?)))?;
    let seen = rows.collect::<rusqlite::Result<Vec<(String, bool)>>>()?;
    let one = seen.first().map(|(carrier, _)| carrier);
    let one = one.filter(|one| carriers.contains(one) && seen.iter().all(|(c, _)| c == *one));
    Ok(Some(Last {
        supplier_id,
        carrier: one.cloned(),
        guess: seen.iter().any(|(_, guess)| *guess),
    }))
}

/// 한 요청에서 묻는 평소 통신사들. 같은 모델 · 같은 거래처는 한 번만 물어요.
pub struct Usual {
    carriers: Vec<String>,
    but: Option<String>,
    asked: HashMap<(&'static str, i64), Option<Often>>,
}

impl Usual {
    pub fn new(carriers: Vec<String>) -> Usual {
        Usual {
            carriers,
            but: None,
            asked: HashMap::new(),
        }
    }

    pub fn often_of_supplier(
        &mut self,
        conn: &Connection,
        id: i64,
    ) -> rusqlite::Result<Option<Often>> {
        self.ask(conn, SUPPLIER_SQL, id)
    }

    pub fn often_of_model(
        &mut self,
        conn: &Connection,
        id: i64,
    ) -> rusqlite::Result<Option<Often>> {
        self.ask(conn, MODEL_SQL, id)
    }

    /// 확인 대기 묶음에서 통신사를 살펴볼 폰들(맞는 폰은 빠져요). 그 묶음의 폰은 평소로 안 세요: 같이 잘못 들어온 폰끼리 서로
    /// 맞다고 하면 안 돼요. 확인 대기인 폰은 본디 안 세니, [확인]을 되돌렸는데 벌써 팔린 폰이 남은 묶음만 따로 물으면 돼요.
    pub fn to_look(&mut self, conn: &Connection, batch_id: &str) -> rusqlite::Result<Vec<Look>> {
        let sql = "SELECT EXISTS(SELECT 1 FROM units WHERE batch_id = ?1 AND confirmed_at IS NOT NULL)";
        if self.but.is_none() && conn.query_row(sql, [batch_id], |r| r.get(0))? {
            let mut without = Usual::new(self.carriers.clone());
            without.but = Some(batch_id.to_string());
            return without.to_look(conn, batch_id);
        }
        let mut stmt = conn.prepare(LOOK_SQL)?;
        let mut rows = stmt.query([batch_id])?;
        let mut out = Vec::new();
        while let Some(r) = rows.next()? {
            let carrier: String = r.get(1)?;
            let expected = self.expected(conn, r.get(3)?, r.get(4)?, r.get(2)?)?;
            let by_model = expected.as_ref().is_none_or(|e| e.by == "model");
            let expected = expected.filter(|e| e.carrier != carrier);
            if expected.is_some() || by_model && r.get(5)? {
                out.push(Look {
                    unit_id: r.get(0)?,
                    unknown: carrier == "unknown",
                    expected,
                });
            }
        }
        Ok(out)
    }

    /// 통신사를 견줄 것: 사람이 정한 거래처의 기본(`set`, 지금 통신사 목록에 있을 때만) → 거래처의 평소 → 모델의 평소.
    fn expected(
        &mut self,
        conn: &Connection,
        supplier_id: Option<i64>,
        set: Option<String>,
        model_id: Option<i64>,
    ) -> rusqlite::Result<Option<Expected>> {
        if let Some(carrier) = set.filter(|c| self.carriers.contains(c)) {
            return Ok(Some(Expected {
                carrier,
                by: "default",
                how: None,
            }));
        }
        let mut found = (None, "supplier");
        if let Some(id) = supplier_id {
            found.0 = self.often_of_supplier(conn, id)?;
        }
        if let (None, Some(id)) = (&found.0, model_id) {
            found = (self.often_of_model(conn, id)?, "model");
        }
        let (often, by) = found;
        Ok(often.map(|o| Expected {
            carrier: o.carrier,
            by,
            how: Some(o.how),
        }))
    }

    fn ask(
        &mut self,
        conn: &Connection,
        sql: &'static str,
        id: i64,
    ) -> rusqlite::Result<Option<Often>> {
        if let Some(had) = self.asked.get(&(sql, id)) {
            return Ok(had.clone());
        }
        let found = look(conn, sql, id, self.but.as_deref(), &self.carriers)?;
        self.asked.insert((sql, id), found.clone());
        Ok(found)
    }
}
