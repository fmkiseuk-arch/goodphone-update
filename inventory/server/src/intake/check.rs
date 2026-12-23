//! `POST /api/v1/check`(약속 2-4): 등록 전에 폰마다 판정을 미리 알려 줘요. 안내일 뿐이라 모양이 맞으면 늘 200이고,
//! 쓰기 멈춤 중에도 돼요. 입구는 부르지 않고 보낸 사람의 근무 위치는 남겨 둔 값(`work::stored`)으로만 알아봐요.

use super::body::{self, UnitIn};
use super::judge::{self, Judged, Verdict};
use super::names::Finder;
use super::usual::{Often, Usual};
use crate::auth::key::{Key, Scope};
use crate::error::{ApiError, Code};
use crate::http::gate::GateRead;
use crate::http::scope::{drain, ApiJson, ApiResult, Out};
use crate::limits::DRAIN_MAX;
use crate::work;
use crate::St;
use axum::body::Body;
use axum::extract::State;
use serde_json::{json, Value};

/// 한 번의 읽기로 얻는 것: 판정들과 보낸 사람의 기록용 정보.
struct Checked {
    judged: Vec<(UnitIn, Judged)>,
    /// 폰마다 그 모델의 평소 통신사(모델을 모르면 없음).
    usual: Vec<Option<Often>>,
    display: String,
    place_id: Option<i64>,
}

pub async fn check(
    gate: Result<GateRead, ApiError>,
    key: Result<Key, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let key = match (gate, key) {
        (Ok(_), Ok(key)) => match key.person() {
            Ok(_) => Ok(key),
            Err(e) => Err(e),
        },
        (Err(e), _) | (_, Err(e)) => Err(e),
    };
    let key = match key {
        Ok(key) => key,
        Err(e) => {
            drain(body, DRAIN_MAX).await;
            return Err(e);
        }
    };
    let v = ApiJson::read(body).await?;
    let batch_id = body::uuid(v.get("batch_id"), "batch_id")?;
    if key.scope == Scope::Batch && key.batch_id.as_deref() != Some(batch_id.as_str()) {
        return Err(ApiError::of(Code::Forbidden));
    }
    let units = body::parse_units(v.get("units"))?;
    let person = key.person()?.clone();
    let now = st.clock.now_ms();
    let read_units = units.clone();
    let mut usual = Usual::new(st.settings.carriers());
    let checked = st
        .db
        .read(move |c| {
            let mut judged = Vec::with_capacity(read_units.len());
            let mut carriers = Vec::with_capacity(read_units.len());
            let mut finder = Finder::new(now);
            for u in read_units {
                // 미리 검사는 거래처를 아직 몰라요
                let j = judge::judge(c, &mut finder, &u, None, person.test, true)?;
                let model = j.model.as_ref().map(|m| usual.often_of_model(c, m.model_id));
                carriers.push(model.transpose()?.flatten());
                judged.push((u, j));
            }
            let seen = work::stored(c, &person.name, now)?;
            let place_id = match seen.as_ref().filter(|s| s.working) {
                Some(s) => match &s.work_store {
                    Some(store) => work::place_of_store(c, store)?.map(|(id, _)| id),
                    None => None,
                },
                None => None,
            };
            let (display, _) =
                work::display(c, person.home_store.as_deref(), &person.name, seen.as_ref())?;
            Ok(Checked {
                judged,
                usual: carriers,
                display,
                place_id,
            })
        })
        .await?;

    if checked
        .judged
        .iter()
        .any(|(_, j)| j.verdict == Verdict::BlockedOtherModel)
        && st.mode.write_stop().is_none()
    {
        let actor = key.actor(&st.settings, &checked.display)?;
        let place_id = checked.place_id;
        let rows: Vec<(UnitIn, Judged)> = checked
            .judged
            .iter()
            .filter(|(_, j)| j.verdict == Verdict::BlockedOtherModel)
            .cloned()
            .collect();
        let batch = batch_id.clone();
        let wrote = st
            .db
            .write(move |tx| {
                for (u, j) in &rows {
                    judge::observe(tx, "check", &batch, u, j, &actor, place_id, now)?;
                }
                Ok(())
            })
            .await;
        // 관찰 기록은 안내에 곁들이는 것이라, 못 남겨도 판정은 그대로 줘요.
        if let Err(e) = wrote {
            st.log
                .line("check_observe", &[("result", e.code.to_string())]);
        }
    }

    let mut counts = [0usize; Verdict::COUNT];
    let mut new_model = 0usize;
    let lines: Vec<Value> = checked
        .judged
        .iter()
        .zip(&checked.usual)
        .map(|((u, j), usual)| {
            counts[j.verdict as usize] += 1;
            let mut line = judge::line(u, j);
            match &j.model {
                Some(m) => line["model"] = m.to_app_json(),
                None => {
                    new_model += 1;
                    line["model"] = Value::Null;
                }
            }
            line["usual_carrier"] = json!(usual.as_ref().map(|o| &o.carrier));
            if let Some(often) = usual {
                line["usual_how"] = json!(often.how);
            }
            line
        })
        .collect();
    Ok(Out(json!({
        "units": lines,
        "counts": {
            "new": counts[Verdict::New as usize],
            "blocked": counts[Verdict::Blocked as usize],
            "blocked_other_model": counts[Verdict::BlockedOtherModel as usize],
            "rejected_before": counts[Verdict::RejectedBefore as usize],
            "invalid": counts[Verdict::Invalid as usize],
            "out_before": counts[Verdict::OutBefore as usize],
            "new_model": new_model,
        },
    })))
}
