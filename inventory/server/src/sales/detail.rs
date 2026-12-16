//! 상세(약속 1-3): 요금제·단말·유선 상품 설명을 쓸 때 제로노트에서 한 번 받아(다시 하기 없음) 6시간
//! 기억해요. 제로노트에 없으면(빈 답) `null`을 1시간 기억하고, 받기에 실패하면 기억하지 않고
//! `sales_detail_down`이에요. 답의 그림 주소는 등록하고 번호로 바꿔요.

use super::web::zn_url;
use super::{parse, store, CARS, WIRED};
use crate::error::{ApiError, Code};
use crate::limits::{SALES_DETAIL_MAX, SALES_DETAIL_NONE_MS, SALES_DETAIL_TTL_MS, SALES_REPLY_MAX};
use crate::St;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Arc, PoisonError};

use super::fetch::Req;

/// 요금제 상세 부르기(사본 `getPlanInfo`).
pub fn req_plan_info(base: &str, plan_idx: i64) -> Req {
    let i = plan_idx.to_string();
    Req {
        name: "get_mobile_plan_info",
        url: zn_url(base, "get_mobile_plan_info", &[("plan_idx", &i)]),
    }
}

/// 유선 상품 상세 부르기(사본 `getWiredInfo`).
pub fn req_wired_info(base: &str, wcar: &str, key: &str) -> Req {
    Req {
        name: "get_internet_product",
        url: zn_url(
            base,
            "get_internet_product",
            &[
                ("proc_type", "PRODUCT_CONTENTS"),
                ("broadband_id", wcar),
                ("product_key", key),
            ],
        ),
    }
}

/// 무엇의 상세인가요.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DetailKey {
    /// 요금제 번호.
    Plan(i64),
    /// 통신사(`SKT`·`KT`·`LGUPLUS`), 단말 코드.
    Device(String, String),
    /// 유선 통신사(`SKB`·`KT`·`LGUPLUS`), 상품 키.
    Wired(String, String),
}

impl DetailKey {
    fn cache_key(&self) -> String {
        match self {
            DetailKey::Plan(i) => format!("plan|{i}"),
            DetailKey::Device(car, code) => format!("device|{car}|{code}"),
            DetailKey::Wired(wcar, key) => format!("wired|{wcar}|{key}"),
        }
    }

    /// 묻는 값이 약속 0-1 안인가요(밖이면 주소 층이 400을 줘요).
    pub fn valid(&self) -> bool {
        match self {
            DetailKey::Plan(i) => *i > 0,
            DetailKey::Device(car, code) => CARS.contains(&car.as_str()) && !code.is_empty(),
            DetailKey::Wired(wcar, key) => {
                WIRED.iter().any(|(w, _)| *w == wcar.as_str()) && !key.is_empty()
            }
        }
    }
}

/// 상세 기억: 키 → (받은 때, 답 또는 `null`).
#[derive(Default)]
pub struct DetailCache {
    map: HashMap<String, (i64, Value)>,
}

impl DetailCache {
    fn get(&self, key: &str, now: i64) -> Option<Value> {
        let (at, v) = self.map.get(key)?;
        let ttl = if v.is_null() {
            SALES_DETAIL_NONE_MS
        } else {
            SALES_DETAIL_TTL_MS
        };
        (now - at < ttl).then(|| v.clone())
    }

    fn put(&mut self, key: String, v: Value, now: i64) {
        self.map.insert(key, (now, v));
        while self.map.len() > SALES_DETAIL_MAX {
            let Some(old) = self
                .map
                .iter()
                .min_by_key(|(_, (at, _))| *at)
                .map(|(k, _)| k.clone())
            else {
                break;
            };
            self.map.remove(&old);
        }
    }
}

fn down() -> ApiError {
    ApiError::of(Code::SalesDetailDown)
}

/// 상세 하나(약속 1-3): 답 또는 `null`.
pub async fn detail(st: &St, key: DetailKey) -> Result<Value, ApiError> {
    if !key.valid() {
        return Err(ApiError::of(Code::BadRequest));
    }
    let ck = key.cache_key();
    let now = st.clock.now_ms();
    if let Some(v) = st
        .sales
        .detail
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .get(&ck, now)
    {
        return Ok(v);
    }
    let st2 = Arc::clone(st);
    let got = tokio::task::spawn_blocking(move || fetch_detail(&st2, &key))
        .await
        .map_err(|_| down())??;
    let now = st.clock.now_ms();
    st.sales
        .detail
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .put(ck, got.clone(), now);
    Ok(got)
}

/// 막는 일: 부르고 바꾸기. 기억할 답(`null` 포함) 또는 `sales_detail_down`.
fn fetch_detail(st: &St, key: &DetailKey) -> Result<Value, ApiError> {
    let base = st
        .db
        .read_sync(|c| store::source_get(c).map_err(ApiError::from))?;
    if base.is_empty() {
        return Err(down());
    }
    let req = match key {
        DetailKey::Plan(i) => req_plan_info(&base, *i),
        DetailKey::Wired(wcar, k) => req_wired_info(&base, wcar, k),
        DetailKey::Device(car, code) => {
            let (car, code) = (car.clone(), code.clone());
            let idx = st
                .db
                .read_sync(move |c| store::devidx_get(c, &car, &code).map_err(ApiError::from))?;
            match idx {
                Some(idx) => super::fetch::req_device_info(&base, &idx),
                None => return Ok(Value::Null),
            }
        }
    };
    let body = match st.sales.web.get(&req.url, SALES_REPLY_MAX) {
        Ok(body) => body,
        Err(e) => {
            st.log.line(
                "sales_detail",
                &[("name", req.name.to_string()), ("result", e.to_string())],
            );
            return Err(down());
        }
    };
    let Ok(r) = serde_json::from_slice::<Value>(&body) else {
        st.log.line(
            "sales_detail",
            &[
                ("name", req.name.to_string()),
                ("result", "not_json".to_string()),
            ],
        );
        return Err(down());
    };
    let (out, imgs) = match key {
        DetailKey::Plan(_) => (parse::plan_detail(&r), Vec::new()),
        DetailKey::Wired(..) => (parse::wired_detail(&r), Vec::new()),
        DetailKey::Device(..) => parse::device_detail(&r, &base),
    };
    if !imgs.is_empty() {
        // 상세에서 처음 본 그림은 받기 번호 0으로 등록해요(받기 판과 묶이지 않아요).
        st.db.write_sync(move |tx| {
            for u in &imgs {
                store::img_register(tx, u, 0)?;
            }
            Ok(())
        })?;
    }
    Ok(out.unwrap_or(Value::Null))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn cache_ttl_and_cap() {
        let mut c = DetailCache::default();
        c.put("a".into(), json!({"x": 1}), 0);
        c.put("n".into(), Value::Null, 0);
        assert!(c.get("a", SALES_DETAIL_TTL_MS - 1).is_some());
        assert!(c.get("a", SALES_DETAIL_TTL_MS).is_none());
        assert_eq!(c.get("n", SALES_DETAIL_NONE_MS - 1), Some(Value::Null));
        assert!(c.get("n", SALES_DETAIL_NONE_MS).is_none());
        for i in 0..SALES_DETAIL_MAX {
            c.put(format!("k{i}"), json!(i), 10 + i as i64);
        }
        assert_eq!(c.map.len(), SALES_DETAIL_MAX);
        assert!(
            !c.map.contains_key("a") && !c.map.contains_key("n"),
            "오래된 것부터 버려요"
        );
    }

    #[test]
    fn keys_checked() {
        assert!(DetailKey::Plan(1).valid());
        assert!(!DetailKey::Plan(0).valid());
        assert!(DetailKey::Device("KT".into(), "X".into()).valid());
        assert!(!DetailKey::Device("SKB".into(), "X".into()).valid());
        assert!(!DetailKey::Device("KT".into(), String::new()).valid());
        assert!(DetailKey::Wired("SKB".into(), "k".into()).valid());
        assert!(!DetailKey::Wired("SKT".into(), "k".into()).valid());
    }
}
