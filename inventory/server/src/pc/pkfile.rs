//! 폰클 대량입고 파일(폰클 들여오기 설계 4장): 확인된 묶음들 → 폰클 입고표준폼 xlsx 한 장. 개통실·관리자.
//! 파일 받기는 바꾸는 일이 아니라 기록을 남기지 않고, 쓰기 멈춤 중에도 돼요. '폰클 넣음' 표시는 사람이 눌러요.

use super::gate::{pass, OfficeRead};
use crate::clock::kst_date;
use crate::error::{ApiError, Code};
use crate::http::scope::ApiJson;
use crate::ids;
use crate::sales::api::nosniff;
use crate::xlsx::{self, Cell};
use crate::St;
use axum::body::Body;
use axum::extract::State;
use axum::http::header::{CONTENT_DISPOSITION, CONTENT_TYPE};
use axum::http::{HeaderName, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use rusqlite::{Connection, OptionalExtension};
use serde_json::Value;

/// 받은 입고표준폼의 탭과 머리글(1번 줄, 11칸).
pub const TAB: &str = "입고표준폼";
pub const HEAD: [&str; 11] = [
    "번호",
    "입고일",
    "입고처",
    "종류",
    "모델명",
    "일련번호",
    "색상",
    "상태",
    "결제",
    "입고가",
    "비고",
];
/// 한 번에 받는 묶음 수(같은 것 빼고).
const BATCHES_MAX: usize = 200;
const XLSX_TYPE: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const NO_MODEL: &str = "x-gp-no-model";

fn bad() -> ApiError {
    ApiError::of(Code::BadRequest).field("batch_ids")
}

/// `{batch_ids: [UUID…]}` → 같은 것을 뺀 차례(1~200개). UUID 꼴이 아니면 404(없는 묶음과 같아요).
fn batch_ids(v: &Value) -> Result<Vec<String>, ApiError> {
    let arr = v
        .get("batch_ids")
        .and_then(Value::as_array)
        .ok_or_else(bad)?;
    let mut out: Vec<String> = Vec::new();
    for x in arr {
        let s = x.as_str().ok_or_else(bad)?;
        if !out.iter().any(|o| o == s) {
            out.push(s.to_string());
            if out.len() > BATCHES_MAX {
                return Err(bad());
            }
        }
    }
    if out.is_empty() {
        return Err(bad());
    }
    if !out.iter().all(|s| ids::is_uuid_v4(s)) {
        return Err(ApiError::of(Code::NotFound));
    }
    Ok(out)
}

/// 한국 시각 `YYYYMMDD-HHMM`(파일 이름).
fn stamp(ms: i64) -> String {
    let minutes = (ms + 9 * 3_600_000).div_euclid(60_000).rem_euclid(1_440);
    format!(
        "{}-{:02}{:02}",
        kst_date(ms).replace('-', ""),
        minutes / 60,
        minutes % 60
    )
}

fn text(s: Option<String>) -> Cell {
    match s {
        Some(s) if !s.is_empty() => Cell::Text(s),
        _ => Cell::Empty,
    }
}

/// 묶음들의 줄과 모델 없는 폰 수. 없는 묶음 404, 확인되지 않은 묶음 409 `bad_state`.
/// 시험 묶음의 폰은 줄에 넣지 않아요(폰클에 시험 번호가 들어가지 않게).
fn rows(conn: &Connection, ids: &[String]) -> Result<(Vec<Vec<Cell>>, usize), ApiError> {
    type Batch = (String, String, Option<String>, Option<String>);
    let mut batches: Vec<(String, Batch)> = Vec::with_capacity(ids.len());
    for id in ids {
        let b: Option<Batch> = conn
            .query_row(
                "SELECT b.state, b.in_date, COALESCE(s.name, b.supplier_name), b.payment
                 FROM batches b LEFT JOIN suppliers s ON s.supplier_id = b.supplier_id
                 WHERE b.batch_id = ?1 AND b.deleted = 0",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let b = b.ok_or_else(|| ApiError::of(Code::NotFound))?;
        if b.0 != "confirmed" {
            return Err(ApiError::of(Code::BadState).msg("확인된 묶음만 대량입고 파일로 받아요"));
        }
        batches.push((id.clone(), b));
    }
    let mut out = Vec::new();
    let mut no_model = 0usize;
    let mut stmt = conn.prepare(
        "SELECT u.number, n.kind, n.model_name, m.colour, u.payment, u.cost, u.defect, u.note,
                u.model_id IS NULL
         FROM units u
         LEFT JOIN models m ON m.model_id = u.model_id
         LEFT JOIN model_names n ON n.model_name_id = m.model_name_id
         WHERE u.batch_id = ?1 AND u.deleted = 0 AND u.state <> 'rejected' AND u.test = 0
         ORDER BY u.unit_id",
    )?;
    for (id, (_, in_date, supplier, payment)) in &batches {
        type Unit = (
            String,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<String>,
            Option<i64>,
            bool,
            Option<String>,
            bool,
        );
        let units: Vec<Unit> = stmt
            .query_map([id], |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                    r.get(8)?,
                ))
            })?
            .collect::<rusqlite::Result<_>>()?;
        for (number, kind, model_name, colour, own_pay, cost, defect, note, missing) in units {
            if missing {
                no_model += 1;
            }
            let note = note.filter(|n| !n.is_empty());
            let remark = match (defect, note) {
                (true, Some(n)) => Some(format!("불량 {n}")),
                (true, None) => Some("불량".to_string()),
                (false, n) => n,
            };
            out.push(vec![
                Cell::Num(out.len() as i64 + 1),
                Cell::Text(in_date.clone()),
                text(supplier.clone()),
                text(kind),
                text(model_name),
                Cell::Text(number),
                text(colour),
                Cell::Text("정상".to_string()),
                text(own_pay.or_else(|| payment.clone())),
                cost.map_or(Cell::Empty, Cell::Num),
                text(remark),
            ]);
        }
    }
    Ok((out, no_model))
}

async fn file(g: Result<OfficeRead, ApiError>, st: St, body: Body) -> Result<Response, ApiError> {
    let (_g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let ids = batch_ids(&v)?;
    let (lines, no_model) = st.db.read(move |c| rows(c, &ids)).await?;
    let bytes = xlsx::write_sheet(TAB, &HEAD, &lines);
    let name = format!(
        "attachment; filename=\"pk-{}.xlsx\"",
        stamp(st.clock.now_ms())
    );
    let headers = [
        (CONTENT_TYPE, HeaderValue::from_static(XLSX_TYPE)),
        (
            CONTENT_DISPOSITION,
            HeaderValue::from_str(&name).map_err(|_| ApiError::of(Code::Internal))?,
        ),
        (
            HeaderName::from_static(NO_MODEL),
            HeaderValue::from(no_model),
        ),
    ];
    Ok((StatusCode::OK, headers, bytes).into_response())
}

/// `POST /pc/api/pk-file` `{batch_ids}` → xlsx 바이트(`X-Gp-No-Model` = 모델이 없는 폰 수).
pub async fn post(g: Result<OfficeRead, ApiError>, State(st): State<St>, body: Body) -> Response {
    match file(g, st, body).await {
        Ok(res) => nosniff(res),
        Err(e) => nosniff(e.into_response()),
    }
}
