//! PC 이름 붙이기·열쇠·'같은 번호 다른 모델?'(약속 2-7, 2-11, 설계 5-2·6-3). 폰이 가진 열쇠를 모델 표에 저장하고
//! 같은 묶음에서 같은 열쇠를 가진 폰에도 한꺼번에 붙여요. 열쇠가 다른 모델에 붙어 있으면 먼저 물어요(409).

use super::gate::{pass, path_id, OfficeGet, OfficeWrite};
use super::input;
use super::intake::{model_json, why_unsure};
use super::record::{record, setting};
use crate::error::{ApiError, Code};
use crate::events::{Actor, BATCH_REGISTERED, MODEL_BOUND, OBS_SAME_NUMBER_OTHER_MODEL};
use crate::http::scope::{ApiJson, ApiResult, Out};
use crate::intake::body;
use crate::intake::judge::ro;
use crate::intake::names::{self, Ask, Finder};
use crate::limits::{NAME_MAX, NAME_TEXT_MAX};
use crate::models::{self, Keys, ModelHit};
use crate::St;
use axum::body::Body;
use axum::extract::{Path, State};
use rusqlite::{params, Connection, OptionalExtension, Params, Transaction};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

/// 관찰 기록 목록에 주는 수.
const OBSERVATIONS_MAX: i64 = 200;
/// 새 모델명의 기본 종류.
const DEFAULT_KIND: &str = "휴대폰";
/// 열쇠 종류(이 차례로 저장하고 보여 줘요).
const KEY_KINDS: [&str; 3] = ["gtin", "label_key", "code"];
/// 같이 붙여 넣은 모델 글의 열쇠 종류(붙여넣기 입고 설계 3-8). 표가 따로예요(`model_texts`).
const TEXT: &str = "text";
/// `model_bound` 기록의 칸: 다른 폰에 이름을 붙일 때 글만 같아서 따라 바뀐 폰이면 그 다른 폰의 `unit_id`예요. 거래처를 바로잡아 저절로
/// 바뀐 폰이면 제 `unit_id`예요. 이 칸이 있으면 사람이 그 폰에 붙인 이름이 아니에요.
const SAME_AS: &str = "same_as";
/// `model_bound` 기록의 칸: 확인 대기의 폰에 넣을 모델을 고른 줄의 열쇠 가운데 기억할 수 있는 것. 앱에서 글을 붙여 올린 폰처럼 제 글 · 바코드가 있는 폰에는
/// 그 줄의 것이 안 적혀서, 반려할 때 여기서 찾아 잊어요(`forget_taught`).
const ASKED: &str = "asked";
/// `model_bound` 기록의 칸: [이 폰만 이름 붙이기]로 이 폰만 따로 붙인 이름이에요. 상품 바코드가 누구의 것인지 몰라서 제 코드와 라벨도 배우지 않았고, 다른
/// 폰의 이름을 바꿔도 따라가지 않아요.
const ONLY: &str = "only";

/// `units.gtin_doubt`의 값: 그 상품 바코드로 다른 상품에 이름을 붙이면서, 적힌 코드나 라벨이 달라 안 따라가게 남긴 폰이에요(`part_gtin`). 여느 의심(1)과 달리 사람이
/// 답할 때까지 그 바코드로 다시 견줘서 알리고 물어요.
const LEFT: i64 = 2;
/// `units.gtin_doubt`의 값: 제 라벨이나 코드를 잊으면서 그 상품 바코드를 의심으로 남긴 폰이에요(`forget_keys`). 그 바코드가 이 폰의 모델로 돌아오면 다시 믿어요(`take_back`).
/// 들어올 때부터 의심한 폰(1)은 제 라벨이 아직 기억에 있어요. 그것까지 믿으면 그 바코드를 되돌릴 때 옛 모델로 같이 배운 라벨인 줄 알고 잊어요(`settle_gtin`).
const LOST: i64 = 3;

fn bad(field: &str) -> ApiError {
    ApiError::of(Code::BadRequest).field(field)
}

/// 받침 있는 한글로 끝나면 `이에요`, 아니면 `예요`(영어·숫자·빈 글도 `예요`).
pub fn ieyo(word: &str) -> &'static str {
    match word.trim_end().chars().last() {
        Some(c)
            if ('\u{AC00}'..='\u{D7A3}').contains(&c)
                && !(c as u32 - 0xAC00).is_multiple_of(28) =>
        {
            "이에요"
        }
        _ => "예요",
    }
}

/// 폰 한 대가 가진 열쇠 · 글과 지금 모델.
struct Held {
    unit_id: i64,
    brand: String,
    model_id: Option<i64>,
    gtin: Option<String>,
    gtin_doubt: bool,
    /// 상품 바코드를 서버가 의심했고, 그 뒤로 아직 사람이 이름을 붙이지 않았는지.
    unsettled: bool,
    /// 그 가운데 다른 상품에 이름을 붙이면서 남긴 폰인지(`LEFT`).
    left: bool,
    /// 제 라벨이나 코드를 잊어서 의심으로 남긴 폰인지(`LOST`).
    lost: bool,
    label_key: Option<String>,
    code: Option<String>,
    one_colour: bool,
    name_text: Option<String>,
    /// 붙인 글로 이름을 정한 폰인지: 붙여넣기 입고로 왔거나(`via`), 확인 대기에 있을 때 글로 채웠어요(`name_by_text`).
    pasted: bool,
    test: bool,
    /// 앱이 보여 준 이름(JSON 글).
    app_model: Option<String>,
    /// 이 폰만 따로 이름을 붙였는지(`ONLY`).
    only: bool,
}

impl Held {
    /// 아직 안 들어온 폰.
    fn asked(ask: &Ask) -> Held {
        let own = |text: Option<&str>| text.map(str::to_string);
        Held {
            unit_id: 0,
            brand: ask.brand.to_string(),
            model_id: None,
            gtin: own(ask.keys.gtin),
            gtin_doubt: ask.keys.gtin_doubt,
            unsettled: false,
            left: false,
            lost: false,
            label_key: own(ask.keys.label_key),
            code: own(ask.keys.code),
            one_colour: ask.keys.code_one_colour,
            name_text: own(ask.name),
            pasted: true,
            test: false,
            app_model: None,
            only: false,
        }
    }

    /// 서버가 의심한 상품 바코드를 지금 붙은 모델로 다시 견줄 폰. 그 바코드가 잘못 기억된 것일 수도 있어서, 이름을 붙일 때 사람에게 물어요.
    fn reopened(self) -> Held {
        Held {
            gtin_doubt: self.gtin_doubt && !self.unsettled,
            ..self
        }
    }

    fn barcodes(&self) -> Keys<'_> {
        Keys {
            gtin: self.gtin.as_deref(),
            gtin_doubt: self.gtin_doubt,
            label_key: self.label_key.as_deref(),
            code: self.code.as_deref(),
            code_one_colour: self.one_colour,
        }
    }

    /// 열쇠 `(kind, key)`: `gtin`(의심이 아닐 때) → `label_key` → `code`(한 색뿐일 때) → 기억할 만한 글(`text`).
    /// 바코드는 1A `models::find_by_keys`와 같은 기준이에요.
    fn unit_keys(&self) -> Vec<(String, String)> {
        let text = self.name_text.as_deref();
        let text = text.filter(|text| names::rememberable(text));
        let all = [
            ("gtin", self.gtin.clone().filter(|_| !self.gtin_doubt)),
            ("label_key", self.label_key.clone()),
            ("code", self.code.clone().filter(|_| self.one_colour)),
            (TEXT, text.and_then(names::key_of)),
        ];
        all.into_iter()
            .filter_map(|(kind, key)| Some((kind.to_string(), key?)))
            .collect()
    }

    /// 화면에서 '한 가지'로 셀 때의 열쇠: `unit_keys`에, 다 적지 않아서 기억하지 않는 글도 같은 글이면 한 가지예요(사람이 '예'라고
    /// 하면 한 번에 붙어요). 아무것도 없으면(서버가 의심한 상품 바코드뿐이어도) 앱이 보여 준 이름이에요: 어디서 얻었든 같은 이름이면 한 가지예요.
    fn kind_keys(&self) -> Vec<(String, String)> {
        let mut keys = self.unit_keys();
        let text = self.name_text.as_deref().and_then(names::key_of);
        keys.extend(text.map(|key| (TEXT.to_string(), key)));
        if keys.iter().all(|(kind, _)| kind == "gtin" && self.unsettled) {
            keys.extend(self.words().map(|name| ("app".to_string(), name)));
        }
        keys
    }

    /// 앱이 상자에서 읽은 것(`body::on_box`). 붙인 글이 있는 폰의 것은 그 글을 나눈 것이라 아니에요.
    fn read_box(&self) -> Option<Value> {
        let read = self.app_model.as_deref().filter(|_| self.name_text.is_none())?;
        serde_json::from_str(read).ok().filter(body::on_box)
    }

    /// `read_box`의 모델 이름.
    fn read_name(&self) -> Option<String> {
        self.read_box()?["model"].as_str().map(str::to_string)
    }

    /// `read_name`이 있는 폰이면 앱이 읽은 용량과 색까지의 글.
    fn read_words(&self) -> Option<String> {
        self.read_name().and_then(|_| self.words())
    }

    /// `names::same_goods`인데, 아이폰의 부품 번호는 글씨를 읽은 것이라 한 글자가 다르게 읽히기도 해요: 앱이 두 라벨에서 읽은 이름 · 색 · 용량이 다 있고 모두 같으면 부품 번호만
    /// 다른 것은 몰라요.
    fn same_goods(&self, other: &Held) -> Option<bool> {
        let (mine, theirs) = (self.barcodes(), other.barcodes());
        let read = |unit: &Held| {
            let read = unit.read_box().filter(|_| unit.brand == "apple")?;
            let parts = ["model", "colour", "capacity"].map(|part| read[part].as_str().unwrap_or("").to_string());
            parts.iter().all(|part| !part.is_empty()).then_some(parts)
        };
        match names::same_goods(&mine, &theirs) {
            Some(false) if read(self).is_some_and(|mine| read(other) == Some(mine)) => {
                names::same_goods(&Keys { label_key: None, ..mine }, &theirs)
            }
            told => told,
        }
    }

    /// 상품 바코드가 같은 `other`가 이 폰(`model`)과 같은 상품인지, 알 수 없으면 없어요. 적힌 코드 · 라벨을 견주고, 그것으로 모르면 그 코드를 어느 모델로 기억하는지(한 색뿐인
    /// 코드만 배우니, 이 폰의 것이 그런지 몰라도 믿어요)와 앱이 그 라벨에서 읽은 이름을 봐요. 이 폰에도 똑같이 적힌 것은 이 폰의 모델을 말해요.
    fn kin(
        &self,
        conn: &Connection,
        finder: &mut Finder,
        other: &Held,
        model: &ModelHit,
    ) -> rusqlite::Result<Option<bool>> {
        let written = self.same_goods(other);
        if written.is_some() {
            return Ok(written);
        }
        let mut told = Vec::new();
        if let Some(code) = &other.code {
            told.push(match self.code == other.code {
                true => Some(model.model_id),
                false => bound_to(conn, "code", code)?.map(|(on, ..)| on),
            });
        }
        if let Some(read) = other.read_words() {
            told.push(match self.read_words().as_ref() == Some(&read) {
                true => Some(model.model_id),
                false => other.told(conn, finder, &read)?,
            });
        }
        let mut kin = None;
        for on in told.into_iter().flatten() {
            if on != model.model_id && !finder.only_named_apart(conn, on, model.model_id)? {
                return Ok(Some(false));
            }
            kin = Some(true);
        }
        Ok(kin)
    }

    /// 붙은 열쇠로 찾은 모델과, 옆 상자의 것으로 보이는 상품 바코드의 모델(`Finder::by_box`).
    fn by_box(
        &self,
        conn: &Connection,
        finder: &mut Finder,
    ) -> rusqlite::Result<(Option<ModelHit>, Option<ModelHit>)> {
        finder.by_box(conn, &self.brand, &self.barcodes(), self.read_name().as_deref())
    }

    /// 옆 상자의 것으로 보이는 상품 바코드(`next`)도 앱이 제 라벨에서 읽은 이름도 그 모델이 아니라고 하는지.
    fn denied(
        &self,
        conn: &Connection,
        finder: &mut Finder,
        next: &ModelHit,
        model_id: i64,
    ) -> rusqlite::Result<bool> {
        if next.model_id == model_id || finder.only_named_apart(conn, next.model_id, model_id)? {
            return Ok(false);
        }
        let read = self.read_name();
        let model = models::by_id(conn, model_id)?;
        Ok(model.is_some_and(|m| names::other_read(&m, &self.barcodes(), read.as_deref())))
    }

    /// 이름을 붙인 뒤에도 상품 바코드가 의심스러운지. 그 바코드가 말하는 모델이 제 라벨과 맞으면 의심을 풀어요. `reopened`한 폰이에요.
    fn doubt_left(&self, conn: &Connection, finder: &mut Finder) -> rusqlite::Result<bool> {
        let had = self.gtin_doubt || self.unsettled;
        if self.gtin.is_none() || self.gtin_doubt {
            return Ok(had);
        }
        let (hit, next) = self.by_box(conn, finder)?;
        let sure = hit.is_some_and(|m| m.matched_kind == "gtin");
        Ok(next.is_some() || had && !sure)
    }

    /// 제 라벨이나 코드의 기억을 잊은 폰인지: 그 덕분에 안 따라가던 상품 바코드는 의심으로 남아 있어요(`forget_keys`).
    fn lost_own(&self, conn: &Connection) -> rusqlite::Result<bool> {
        conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM model_keys WHERE deleted = 1
                           AND (kind = 'label_key' AND key = ?1 OR kind = 'code' AND key = ?2))",
            [&self.label_key, &self.code],
            |r| r.get(0),
        )
    }

    /// 두 폰이 같은 글(붙인 글이나 앱이 보여 준 이름)로 왔고 번호의 갈래도 같은지.
    fn same_words(&self, other: &Held) -> bool {
        let mut words = self.kind_keys();
        words.retain(|(kind, _)| !KEY_KINDS.contains(&kind.as_str()));
        let theirs = other.kind_keys();
        self.brand == other.brand && words.iter().any(|key| theirs.contains(key))
    }

    /// 모델을 찾을 글: 붙인 글, 없으면 앱이 보여 준 이름.
    fn words(&self) -> Option<String> {
        self.name_text.clone().or_else(|| {
            let read: Value = serde_json::from_str(self.app_model.as_deref()?).ok()?;
            let parts = ["model", "capacity", "colour"].map(|k| read[k].as_str().unwrap_or(""));
            Some(parts.join(" "))
        })
    }

    /// 바코드를 빼고 붙인 글만으로 찾아도 그 모델인지. 그런 폰의 모델은 글이 말한 것이라 같은 바코드로 먼저 온 폰을 따라간 것이 아니에요.
    fn says(
        &self,
        conn: &Connection,
        finder: &mut Finder,
        model_id: i64,
    ) -> rusqlite::Result<bool> {
        let Some(text) = self.name_text.as_deref() else {
            return Ok(false);
        };
        match self.told(conn, finder, text)? {
            Some(told) => Ok(told == model_id || finder.only_named_apart(conn, told, model_id)?),
            None => Ok(false),
        }
    }

    /// 바코드를 빼고 그 글만으로 찾은 모델.
    fn told(
        &self,
        conn: &Connection,
        finder: &mut Finder,
        text: &str,
    ) -> rusqlite::Result<Option<i64>> {
        let keys = Keys {
            gtin: None,
            gtin_doubt: false,
            label_key: None,
            code: None,
            code_one_colour: false,
        };
        let ask = Ask {
            brand: &self.brand,
            keys,
            name: Some(text),
            supplier: None,
            carrier: None,
        };
        // 폰은 알아도 폰클 이름이 여럿이면(`phone`) 어느 이름인지는 거래처가 정해요. 같은 폰이면 글이 말한 거예요
        let found = finder.resolve(conn, &ask)?;
        Ok(found.model.map(|hit| hit.model_id).or(found.phone))
    }

    /// `unit_keys` 가운데 그 모델을 말하는 것. 글은 세대 · 용량 · 색까지 그 모델과 같게 말할 때만이에요: '실버'라고 적힌 폰을 사람이
    /// 블랙으로 고쳤다고 그 글을 블랙으로 기억하면 다음 실버가 블랙이 돼요. 이 상자의 것일 수 없는 모델이면 바코드도 아니에요.
    fn keys_like(
        &self,
        conn: &Connection,
        finder: &mut Finder,
        model: &ModelHit,
    ) -> rusqlite::Result<Vec<(String, String)>> {
        let mut keys = self.unit_keys();
        if names::of_next_box(model, &self.brand, &self.barcodes()) {
            keys.retain(|(kind, _)| kind == TEXT);
        }
        if let Some(text) = self.name_text.as_deref() {
            if !names::pins(text, model)
                || finder.fights(conn, &self.brand, text, model.model_id)?
            {
                keys.retain(|(kind, _)| kind != TEXT);
            }
        }
        Ok(keys)
    }

    /// `keys_like` 가운데 저절로 기억할 것. 폰클 이름이 거래처마다 다른 폰의 글은 아니에요: 다른 거래처의 같은 글까지 그 이름이 돼요.
    fn keys_for(
        &self,
        conn: &Connection,
        finder: &mut Finder,
        model: &ModelHit,
    ) -> rusqlite::Result<Vec<(String, String)>> {
        let mut keys = self.keys_like(conn, finder, model)?;
        if let Some(text) = self.name_text.as_deref() {
            if finder.other_names(conn, &self.brand, text, model.model_id)? {
                keys.retain(|(kind, _)| kind != TEXT);
            }
        }
        Ok(keys)
    }

    /// 사람이 [다음부터도]라고 한 폰에서 그 모델에 붙일 것. 바코드 없는 줄이면 그 글을 말한 것이라, 글이 다른 색을 말해도 들어요
    /// (거래처마다 부르는 말이 달라요). 바코드 줄이면 바코드를 말한 것이에요: 글은 이미 기억해 둔 것만 같이 옮겨요(둘이 어긋난 채로
    /// 두면 매번 물어요).
    fn keys_told(
        &self,
        conn: &Connection,
        finder: &mut Finder,
        model: &ModelHit,
    ) -> rusqlite::Result<Vec<(String, String)>> {
        let mut keys = self.keys_for(conn, finder, model)?;
        let text = self.name_text.as_deref();
        let text = text.filter(|text| names::keeps(text, model));
        let (Some(text), false) = (text, keys.iter().any(|(kind, _)| kind == TEXT)) else {
            return Ok(keys);
        };
        let Some(key) = names::key_of(text) else {
            return Ok(keys);
        };
        let known = bound_to(conn, TEXT, &key)?.is_some();
        let bare = self.unit_keys().iter().all(|(kind, _)| kind == TEXT);
        if bare || known && !finder.fights(conn, &self.brand, text, model.model_id)? {
            keys.push((TEXT.to_string(), key));
        }
        Ok(keys)
    }
}

/// `which`에 맞는 폰들(`unit_id` 차례).
fn held(conn: &Connection, which: &str, values: impl Params) -> rusqlite::Result<Vec<Held>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT unit_id, brand, model_id, gtin, gtin_doubt, label_key, code, code_one_colour,
                name_text,
                via IS NOT NULL OR EXISTS(SELECT 1 FROM events e WHERE e.unit_id = units.unit_id
                    AND e.kind = '{MODEL_BOUND}' AND json_extract(e.data, '$.{SAME_AS}') = e.unit_id),
                test, app_model,
                gtin_doubt AND EXISTS(SELECT 1 FROM events e WHERE e.unit_id = units.unit_id
                                      AND e.kind = '{BATCH_REGISTERED}'
                                      AND json_extract(e.data, '$.gtin_doubt'))
                    AND NOT EXISTS(SELECT 1 FROM events e WHERE e.unit_id = units.unit_id
                                   AND e.kind = '{MODEL_BOUND}'
                                   AND json_extract(e.data, '$.{SAME_AS}') IS NULL),
                COALESCE((SELECT json_extract(e.data, '$.{ONLY}') FROM events e
                          WHERE e.unit_id = units.unit_id AND e.kind = '{MODEL_BOUND}'
                          ORDER BY e.event_id DESC LIMIT 1), 0)
         FROM units WHERE {which} ORDER BY unit_id"
    ))?;
    let rows = stmt.query_map(values, |r| {
        let doubt: i64 = r.get(4)?;
        let left = doubt == LEFT;
        Ok(Held {
            unit_id: r.get(0)?,
            brand: r.get(1)?,
            model_id: r.get(2)?,
            gtin: r.get(3)?,
            gtin_doubt: doubt != 0,
            left,
            lost: doubt == LOST,
            label_key: r.get(5)?,
            code: r.get(6)?,
            one_colour: r.get(7)?,
            name_text: r.get(8)?,
            pasted: r.get(9)?,
            test: r.get(10)?,
            app_model: r.get(11)?,
            unsettled: left || r.get(12)?,
            only: r.get(13)?,
        })
    })?;
    rows.collect()
}

/// `[{kind, key}]`.
fn keys_json(keys: &[(String, String)]) -> Value {
    Value::Array(
        keys.iter()
            .map(|(kind, key)| json!({ "kind": kind, "key": key }))
            .collect(),
    )
}

/// 열쇠가 지금 붙은 모델 (번호, 모델명, 색상). 지워진 모델에 붙은 글은 없는 것과 같아요.
type Bound = (i64, Option<String>, Option<String>);

fn bound_to(conn: &Connection, kind: &str, key: &str) -> rusqlite::Result<Option<Bound>> {
    let sql = if kind == TEXT {
        "SELECT k.model_id, n.model_name, m.colour FROM model_texts k
         JOIN models m ON m.model_id = k.model_id
         JOIN model_names n ON n.model_name_id = m.model_name_id
         WHERE ?1 = 'text' AND k.key = ?2 AND k.deleted = 0 AND m.deleted = 0 AND n.deleted = 0"
    } else {
        "SELECT k.model_id, n.model_name, m.colour FROM model_keys k
         LEFT JOIN models m ON m.model_id = k.model_id
         LEFT JOIN model_names n ON n.model_name_id = m.model_name_id
         WHERE k.kind = ?1 AND k.key = ?2 AND k.deleted = 0"
    };
    conn.query_row(sql, [kind, key], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional()
}

/// 열쇠들을 그 모델에 붙이고, 새로 배우거나 바꾼 것이 있는지 말해요. 다른 모델에 붙은 열쇠가 있고 `rebind`가 거짓이면 아무것도 안
/// 바꾸고 409 `key_bound`(걸린 첫 열쇠의 모델로 물음 글, `keys` = 걸린 열쇠 모두)예요.
pub fn bind_keys(
    tx: &Transaction,
    keys: &[(String, String)],
    model_id: i64,
    rebind: bool,
    actor: &Actor,
    now_ms: i64,
) -> Result<bool, ApiError> {
    let mut bound: Vec<Value> = Vec::new();
    let mut first: Option<(&str, Option<String>, Option<String>)> = None;
    for (kind, key) in keys {
        let other = bound_to(tx, kind, key)?.filter(|(id, _, _)| *id != model_id);
        if let Some((other_id, name, colour)) = other {
            bound.push(json!({ "kind": kind, "key": key, "model_id": other_id }));
            let what = if kind == TEXT {
                "글은"
            } else {
                "바코드는"
            };
            first.get_or_insert((what, name, colour));
        }
    }
    if let (false, Some((what, name, colour))) = (rebind, first) {
        let name = name.unwrap_or_default();
        let colour = colour.unwrap_or_default();
        let message = format!("이 {what} 지금 {name} {colour}{}. 바꿀까요?", ieyo(&colour));
        return Err(ApiError::of(Code::KeyBound)
            .msg(message)
            .with("keys", Value::Array(bound)));
    }
    let mut taught = false;
    for (kind, key) in keys {
        // 이미 이 모델이면 처음 가르친 사람과 때를 그대로 둬요: 때를 바꾸면 이 묶음을 반려할 때 다른 묶음이 가르친 것까지 잊어요
        // (`forget_taught`). 글은 바뀜 번호만 올려요: 뒤에 생긴 똑같은 이름의 모델보다 이 말이 더 새 말이에요
        if bound_to(tx, kind, key)?.is_some_and(|(id, _, _)| id == model_id) {
            if kind == TEXT {
                tx.execute("UPDATE model_texts SET at = at WHERE key = ?1", [key])?;
            }
            continue;
        }
        taught = true;
        let sql = if kind == TEXT {
            // 화면에 보여 줄 글은 그 글로 처음 들어온 폰의 것이에요
            "INSERT INTO model_texts(key, text, model_id, by_name, by_gen, by_role, by_display, at)
             SELECT ?2, COALESCE((SELECT name_text FROM units WHERE name_key = ?2
                                  ORDER BY unit_id LIMIT 1), ?2), ?3, ?4, ?5, ?6, ?7, ?8
             WHERE ?1 = 'text'
             ON CONFLICT(key) DO UPDATE SET model_id = excluded.model_id,
                 by_name = excluded.by_name, by_gen = excluded.by_gen, by_role = excluded.by_role,
                 by_display = excluded.by_display, at = excluded.at, deleted = 0"
        } else {
            "INSERT INTO model_keys(kind, key, model_id, by_name, by_gen, by_role, by_display, at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(kind, key) DO UPDATE SET model_id = excluded.model_id,
                 by_name = excluded.by_name, by_gen = excluded.by_gen, by_role = excluded.by_role,
                 by_display = excluded.by_display, at = excluded.at, deleted = 0"
        };
        tx.execute(
            sql,
            params![
                kind,
                key,
                model_id,
                actor.name,
                actor.gen,
                actor.role.as_str(),
                actor.display,
                now_ms
            ],
        )?;
    }
    Ok(taught)
}

/// 열쇠 하나를 잊어요. 그 줄의 `at`은 잊은 때가 돼요: 그 전에 들어온 폰은 90일 안의 것이어도, 나중에 [확인]해도 그 열쇠의 모델을
/// 말하지 못해요(`names::Finder`).
fn forget_key(
    tx: &Transaction,
    (kind, key): &(String, String),
    actor: &Actor,
    now: i64,
) -> rusqlite::Result<()> {
    let sql = if kind == TEXT {
        "UPDATE model_texts SET deleted = 1, by_name = ?3, by_gen = ?4, by_role = ?5,
             by_display = ?6, at = ?7 WHERE ?1 = 'text' AND key = ?2"
    } else {
        "UPDATE model_keys SET deleted = 1, by_name = ?3, by_gen = ?4, by_role = ?5,
             by_display = ?6, at = ?7 WHERE kind = ?1 AND key = ?2"
    };
    let role = actor.role.as_str();
    tx.execute(
        sql,
        params![kind, key, actor.name, actor.gen, role, actor.display, now],
    )?;
    Ok(())
}

/// 열쇠들을 잊어요. 제 라벨 · 코드 덕분에 상품 바코드(다른 모델의 것)를 안 따라가던 폰은 어느 묶음에 있든 그 바코드를 의심으로 남겨요: 그냥 두면 다음에
/// 그 바코드로 이름을 붙일 때 말없이 따라가요.
fn forget_keys(
    tx: &Transaction,
    finder: &mut Finder,
    keys: &[(String, String)],
    actor: &Actor,
    now: i64,
) -> rusqlite::Result<()> {
    let of = |what: &str| -> String {
        let keys = keys.iter().filter(|(kind, _)| kind == what);
        json!(keys.map(|(_, key)| key).collect::<Vec<_>>()).to_string()
    };
    let units = held(
        tx,
        "gtin_doubt = 0 AND deleted = 0
         AND (label_key IN (SELECT value FROM json_each(?1))
              OR code IN (SELECT value FROM json_each(?2)))
         AND EXISTS(SELECT 1 FROM model_keys k WHERE k.kind = 'gtin' AND k.key = units.gtin
                    AND k.deleted = 0 AND k.model_id IS NOT units.model_id)",
        [of("label_key"), of("code")],
    )?;
    // 라벨이 같은 폰이 여럿이라, 하나라도 잊기 전에 다 봐야 해요
    let mut apart = Vec::new();
    for u in units {
        if u.by_box(tx, finder)?.1.is_some() {
            apart.push(u);
        }
    }
    for key in keys {
        forget_key(tx, key, actor, now)?;
    }
    for u in apart {
        if u.by_box(tx, finder)?.1.is_none() {
            tx.execute("UPDATE units SET gtin_doubt = ?2 WHERE unit_id = ?1", params![u.unit_id, LOST])?;
        }
    }
    Ok(())
}

/// 그 상품 바코드를 다른 모델의 것으로 기억하고 있으면 그 모델과, 그렇게 배운 때.
fn moved_from(conn: &Connection, gtin: &str, model_id: i64) -> rusqlite::Result<Option<(i64, i64)>> {
    let sql = "SELECT model_id, at FROM model_keys
               WHERE kind = 'gtin' AND key = ?1 AND deleted = 0 AND model_id <> ?2";
    conn.query_row(sql, params![gtin, model_id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()
}

/// 상품 바코드(`gtin`)가 이 모델의 것이 되었어요. 남겨 둔 폰(`LEFT` · `LOST`) 가운데 벌써 이 모델인 폰은 이제 그 바코드와 맞아요: 잊은 제 라벨 · 코드를 되살리고 의심을 풀어요.
/// 의심만 풀면 다음에 그 바코드를 또 옮길 때 말없이 따라가요. 다른 모델의 것이던 바코드면 그렇게 배운 때(`since`)부터 잊은 것은 의심 없던 폰의 것도 되살려요: 라벨을 같이 옮긴 폰과 라벨이
/// 같으면 표시 없이 코드만 잊어요. 사람이 그 폰만 따로 답한 것과 들어올 때부터 의심한 것은 그대로 둬요.
fn take_back(
    tx: &Transaction,
    finder: &mut Finder,
    (gtin, since): (&str, Option<i64>),
    model_id: i64,
    actor: &Actor,
    now: i64,
) -> Result<(), ApiError> {
    let mut same = |id: i64| -> rusqlite::Result<bool> {
        Ok(id == model_id || finder.only_named_apart(tx, id, model_id)?)
    };
    let units = held(
        tx,
        "gtin = ?1 AND deleted = 0 AND state <> 'rejected'
         AND (gtin_doubt <> 0 OR EXISTS(SELECT 1 FROM model_keys k WHERE k.deleted = 1 AND k.at >= ?2
              AND (k.kind = 'label_key' AND k.key = units.label_key OR k.kind = 'code' AND k.key = units.code)))",
        params![gtin, since],
    )?;
    let mut back = Vec::new();
    let mut lost = Vec::new();
    for u in units {
        if u.only || !u.model_id.map(&mut same).transpose()?.unwrap_or(false) {
            continue;
        }
        for (kind, key) in [("label_key", &u.label_key), ("code", &u.code)] {
            let sql = "SELECT model_id FROM model_keys
                       WHERE kind = ?1 AND key = ?2 AND deleted = 1 AND (?3 OR at >= ?4)";
            let on = tx.query_row(sql, params![kind, key, u.gtin_doubt, since], |r| r.get(0)).optional()?;
            if let (Some(key), Some(true)) = (key, on.map(&mut same).transpose()?) {
                lost.push((kind.to_string(), key.clone()));
            }
        }
        if u.left || u.lost {
            back.push(u.unit_id);
        }
    }
    bind_keys(tx, &lost, model_id, true, actor, now)?;
    for id in back {
        tx.execute("UPDATE units SET gtin_doubt = 0 WHERE unit_id = ?1", [id])?;
    }
    Ok(())
}

/// 이름을 붙인 폰(`unit`)의 상품 바코드가 그 모델(`model`)의 것이에요. 그 바코드로 온 폰 가운데 다른 상품으로 보이는 폰(`Held::kin`)은 안 따라가게 남겨요(`LEFT`).
/// 제 라벨 · 코드를 기억하는 폰은 그것이 지켜 줘서(`Finder::by_box`) 그대로 둬요. 전부터 이 모델의 것이던 바코드면 그 묶음(`here`)의 폰만 봐요: 따라 바뀌는 것은 그 폰들뿐이에요.
fn part_gtin(
    tx: &Transaction,
    finder: &mut Finder,
    (unit, gtin): (&Held, &str),
    model: &ModelHit,
    here: Option<&str>,
) -> rusqlite::Result<()> {
    let others = held(
        tx,
        "gtin = ?1 AND gtin_doubt = 0 AND unit_id <> ?2 AND model_id IS NOT ?3
         AND (?4 IS NULL OR batch_id = ?4)",
        params![gtin, unit.unit_id, model.model_id, here],
    )?;
    for u in others {
        let own = Keys { gtin_doubt: true, ..u.barcodes() };
        let named = u.model_id.map(|id| finder.only_named_apart(tx, id, model.model_id));
        if named.transpose()? != Some(true)
            && models::find_by_keys(tx, &own)?.is_none()
            && unit.kin(tx, finder, &u, model)? == Some(false)
        {
            tx.execute("UPDATE units SET gtin_doubt = ?2 WHERE unit_id = ?1", params![u.unit_id, LEFT])?;
        }
    }
    Ok(())
}

/// 상품 바코드를 `from`에서 `model`로 옮긴 폰(`unit`)이에요. 그 바코드로 온 폰들에서 `from`으로 같이 배운 코드와 라벨도 바로잡고, 옮긴 것을 돌려줘요:
/// 그것들이 상품 바코드를 이겨서(`Finder::by_keys`) 남겨 두면 뒤에 오는 같은 폰이 도로 `from`이 돼요. 이 폰에도 적힌 코드는 옮겨요(PC로 온 폰은 한 색뿐인
/// 코드인지 몰라서 `unit_keys`에 없어요). 나머지는 잊기만 해요: 이 바코드가 옆 상자의 것이었던 폰의 제 라벨일 수도 있어요. 상자에 `model`과 다른 기종이나 이 폰과
/// 다른 상품이 적혔거나 앱이 그렇게 읽은 폰의 것이면 틀림없이 그래서 그대로 둬요.
fn settle_gtin(
    tx: &Transaction,
    finder: &mut Finder,
    (unit, gtin): (&Held, &str),
    from: i64,
    model: &ModelHit,
    actor: &Actor,
    now: i64,
) -> Result<Vec<(String, String)>, ApiError> {
    // 폰클 이름만 다른 같은 폰 · 같은 색에 붙은 것도 같이 배운 것이에요
    let mut old = |id: i64| -> rusqlite::Result<bool> {
        Ok(id == from || finder.only_named_apart(tx, id, from)?)
    };
    let mut moved = Vec::new();
    if let Some(code) = &unit.code {
        if let Some((on, ..)) = bound_to(tx, "code", code)? {
            if old(on)? {
                moved.push(("code".to_string(), code.clone()));
            }
        }
    }
    bind_keys(tx, &moved, model.model_id, true, actor, now)?;
    let mut wrong = Vec::new();
    for u in held(tx, "gtin = ?1 AND gtin_doubt = 0", [gtin])? {
        let (box_keys, read) = (u.barcodes(), u.read_name());
        if names::of_next_box(model, &u.brand, &box_keys)
            || names::other_read(model, &box_keys, read.as_deref())
            || unit.same_goods(&u) == Some(false)
        {
            continue;
        }
        for (kind, key) in [("label_key", box_keys.label_key), ("code", box_keys.code)] {
            let Some(key) = key else {
                continue;
            };
            if let Some((on, ..)) = bound_to(tx, kind, key)? {
                if old(on)? {
                    wrong.push((kind.to_string(), key.to_string()));
                }
            }
        }
    }
    forget_keys(tx, finder, &wrong, actor, now)?;
    Ok(moved)
}

/// 이 모델의 것인 상품 바코드(`gtin`)로 왔는데 다른 모델로 남은 폰의 수. [확인]한 재고에는 표시가 없고 다른 묶음의 폰은 안 보여서, 이름을 붙인 사람에게 말해 줘요. 사람이 그
/// 폰만 따로 답했거나 바코드가 옆 상자의 것이 틀림없는 폰은 안 세요.
fn gtin_kept(
    conn: &Connection,
    finder: &mut Finder,
    gtin: &str,
    model: &ModelHit,
) -> rusqlite::Result<usize> {
    let units = held(
        conn,
        "gtin = ?1 AND model_id <> ?2 AND deleted = 0 AND test = 0
         AND (state IN ('pending','stock','transit') OR (state = 'out' AND confirmed_at IS NULL))",
        params![gtin, model.model_id],
    )?;
    let mut kept = 0;
    for u in units {
        let (keys, read) = (u.barcodes(), u.read_name());
        let theirs = names::of_next_box(model, &u.brand, &keys) || names::other_read(model, &keys, read.as_deref());
        let asks = !u.only && (!u.gtin_doubt || u.unsettled || u.lost_own(conn)?);
        let named = u.model_id.map(|id| finder.only_named_apart(conn, id, model.model_id));
        kept += usize::from(asks && !theirs && named.transpose()? == Some(false));
    }
    Ok(kept)
}

/// 그 바코드가 같은 폰 · 같은 색의 다른 폰클 이름에 붙어 있는지. 바코드는 어느 폰의 어느 색인지만 말하고 이름은 거래처가 정해서(설계
/// 3-2), 옮길 것도 물을 것도 없어요.
fn on_same_phone(
    conn: &Connection,
    finder: &mut Finder,
    (kind, key): &(String, String),
    id: i64,
) -> rusqlite::Result<bool> {
    match bound_to(conn, kind, key)?.filter(|_| kind != TEXT) {
        Some((on, _, _)) => finder.same_but_name(conn, on, id),
        None => Ok(false),
    }
}

/// 그 열쇠를 이 모델(`id`)에 새로 적을지. 다른 모델에 붙은 것은 사람이 [다음부터도]라고 했을 때(`again`)만 바꿔요.
fn writes(
    conn: &Connection,
    finder: &mut Finder,
    (kind, key): &(String, String),
    id: i64,
    again: bool,
) -> rusqlite::Result<bool> {
    let on = match bound_to(conn, kind, key)? {
        Some((on, _, _)) => models::by_id(conn, on)?.map(|m| m.model_id),
        None => None,
    };
    // 글은 같은 모델이어도 새로 적어요: 앞서 기억한 뒤에 글과 똑같은 모델이 생겼어도 이 말이 더 새 말이에요
    let moves = on.is_none_or(|on| again && (on != id || kind == TEXT));
    Ok(moves && !on_same_phone(conn, finder, &(kind.clone(), key.clone()), id)?)
}

/// 모델을 모르는 줄에서 이 모델을 고르면 그 줄의 바코드 · 글(설계 3-4의 `group`)을 기억하는지: `Some(true)`면 고르기만 해도,
/// `Some(false)`면 [다음부터도]라고 해야 다음에 저절로 붙어요. `None`이면 그래도 또 묻거나, 말해 둘 것이 없어요.
pub(super) fn keeps(
    conn: &Connection,
    finder: &mut Finder,
    ask: &Ask,
    model: &ModelHit,
) -> rusqlite::Result<Option<bool>> {
    let u = Held::asked(ask);
    let Some(first) = u.unit_keys().into_iter().next() else {
        return Ok(None);
    };
    let id = model.model_id;
    let by_text = first.0 == TEXT;
    let still = match ask.name {
        // 거래처마다 이름이 다른 폰을 글이 색까지 다 말하면 사람에게 물을 것이 없어요: 남은 이름은 거래처가 정해요
        Some(text) if by_text => {
            names::pins(text, model) && finder.other_names(conn, ask.brand, text, id)?
        }
        Some(text) => finder.asks_still(conn, ask.brand, text, id)?,
        None => false,
    };
    if still || names::other_kind(model, ask.brand) || finder.asks_name(conn, ask, id, by_text)? {
        return Ok(None);
    }
    if writes(conn, finder, &first, id, false)?
        && u.keys_for(conn, finder, model)?.contains(&first)
    {
        return Ok(Some(true));
    }
    let told = writes(conn, finder, &first, id, true)?
        && u.keys_told(conn, finder, model)?.contains(&first);
    Ok(told.then_some(false))
}

/// 폰들이 가르쳐 준 것을 저절로 기억해요(붙여넣기 입고 설계 3-7 · 3-8): `picks`의 폰마다 열쇠와 글을 그 폰의 모델에 붙여요.
/// `picks`의 값이 참이면(사람이 [다음부터도]) 다른 모델에 붙은 것도 바꿔요.
/// 같은 묶음에서 서로 다른 모델이 된 열쇠, 번호와 갈래가 다른 모델, 시험 폰, `came`(그 묶음이 들어온 때) 뒤에 잊은 열쇠에서는 배우지
/// 않아요.
fn learn(
    tx: &Transaction,
    finder: &mut Finder,
    batch: &[Held],
    picks: &HashMap<i64, bool>,
    came: i64,
    actor: &Actor,
    now: i64,
) -> Result<(), ApiError> {
    let mut models_of: HashMap<(String, String), HashSet<i64>> = HashMap::new();
    for u in batch {
        for key in u.unit_keys() {
            models_of.entry(key).or_default().extend(u.model_id);
        }
    }
    for u in batch.iter().filter(|u| !u.test) {
        let (Some(id), Some(&again)) = (u.model_id, picks.get(&u.unit_id)) else {
            continue;
        };
        let Some(model) = models::by_id(tx, id)? else {
            continue;
        };
        if names::other_kind(&model, &u.brand) {
            continue;
        }
        let keys = if again {
            u.keys_told(tx, finder, &model)?
        } else {
            u.keys_for(tx, finder, &model)?
        };
        for key in keys {
            if models_of.get(&key).is_some_and(|ids| ids.len() > 1)
                || finder.forgot_after(tx, &key.0, &key.1, came)?
            {
                continue;
            }
            if writes(tx, finder, &key, id, again)? {
                let from = match key.0 == "gtin" {
                    true => moved_from(tx, &key.1, id)?,
                    false => None,
                };
                bind_keys(tx, std::slice::from_ref(&key), id, true, actor, now)?;
                if key.0 == "gtin" {
                    take_back(tx, finder, (&key.1, from.map(|(_, since)| since)), id, actor, now)?;
                    part_gtin(tx, finder, (u, &key.1), &model, None)?;
                }
                if let Some((from, _)) = from {
                    settle_gtin(tx, finder, (u, &key.1), from, &model, actor, now)?;
                }
            }
        }
    }
    Ok(())
}

/// 상품 바코드만 다른 모델의 것이면 그 바코드가 이 상자의 것인지 물어요(409 `key_bound` · `gtin_only`): 앞에서 잘못 기억했을 수도 있고, 옆
/// 상자의 것이 붙어 왔을 수도 있어요. 라벨이나 코드까지 그 모델의 것이면 옆 상자의 것이 아니라서 `bind_keys`가 한 번에 물어요. 기억하지 않은
/// 바코드도 다른 회사나 기종의 폰에만 붙어 왔으면 물어요: 말없이 이 폰만 붙이면 먼저 온 폰이 틀렸을 때 고칠 길이 없어요. 그 바코드로 고른 모델의
/// 폰이 벌써 왔으면 몇 대인지도 말해요: [이 폰만 이름 붙이기]만 되풀이하고 있으면 바코드가 잘못 기억된 것일 수 있어요. 옆 상자의 것이 여러 대에
/// 붙었을 수도 있어서 저절로 바꾸지는 않아요.
fn ask_whose(
    conn: &Connection,
    finder: &mut Finder,
    unit: &Held,
    keys: &[(String, String)],
    model_id: i64,
) -> Result<(), ApiError> {
    let Some((kind, gtin)) = keys.iter().find(|(kind, _)| kind == "gtin") else {
        return Ok(());
    };
    let mut on = Vec::new();
    for (kind, key) in keys.iter().filter(|(kind, _)| kind != TEXT) {
        let bound = bound_to(conn, kind, key)?.filter(|(id, _, _)| *id != model_id);
        on.extend(bound.map(|bound| (kind, key, bound)));
    }
    let (what, id) = match on.first().filter(|(_, key, _)| *key == gtin) {
        Some((_, _, (id, name, colour))) => {
            let theirs = on[1..].iter().any(|(_, _, (other, ..))| other == id);
            if theirs || finder.only_named_apart(conn, *id, model_id)? {
                return Ok(());
            }
            let [name, colour] = [name, colour].map(|word| word.as_deref().unwrap_or_default());
            let what = format!("이 상품 바코드는 지금 {name} {colour}{} 기억돼 있어요", ro(colour));
            (what, *id)
        }
        None => {
            let next = unit.by_box(conn, finder)?.1;
            let Some(m) = next.filter(|m| m.matched_kind == "recent") else {
                return Ok(());
            };
            let ieyo = ieyo(&m.colour);
            let what = format!("이 상품 바코드로 들어온 폰은 {} {}{ieyo}", m.model_name, m.colour);
            (what, m.model_id)
        }
    };
    let came: i64 = conn.query_row(
        "SELECT COUNT(*) FROM units WHERE gtin = ?1 AND model_id = ?2 AND unit_id <> ?3
             AND test = 0 AND deleted = 0 AND state <> 'rejected'",
        params![gtin, model_id, unit.unit_id],
        |r| r.get(0),
    )?;
    let again = models::by_id(conn, model_id)?.filter(|_| came > 0);
    let again = again.map_or(String::new(), |m| {
        format!(". 이 바코드로 온 {} {} 폰이 벌써 {came}대예요", m.model_name, m.colour)
    });
    let message = format!(
        "{what}. 이 상자의 바코드가 맞으면 [바코드도 바꾸기], 옆 상자의 것이면 [이 폰만 이름 붙이기]를 눌러 주세요{again}"
    );
    Err(ApiError::of(Code::KeyBound)
        .msg(message)
        .with("gtin_only", json!(true))
        .with("keys", json!([{ "kind": kind, "key": gtin, "model_id": id }])))
}

/// 그 폰의 상품 바코드가 말하는 모델: 기억한 것, 없으면 90일 안에 그 바코드로 들어온 다른 회사나 기종의 폰의 것.
fn gtin_owner(
    conn: &Connection,
    finder: &mut Finder,
    unit: &Held,
) -> rusqlite::Result<Option<ModelHit>> {
    let Some(gtin) = unit.gtin.as_deref() else {
        return Ok(None);
    };
    if let Some((id, ..)) = bound_to(conn, "gtin", gtin)? {
        return models::by_id(conn, id);
    }
    let keys = Keys {
        gtin_doubt: false,
        ..unit.barcodes()
    };
    Ok(finder.by_box(conn, &unit.brand, &keys, unit.read_name().as_deref())?.1)
}

/// 다른 상품으로 보여서 남긴 폰(`LEFT`)이면 그 상품 바코드의 모델. 그사이 그 바코드를 이 폰의 모델로 옮겼을 수도 있어서, 지금도 그 모델의 폰과 달라 보일 때만이에요.
fn left_by(
    conn: &Connection,
    finder: &mut Finder,
    unit: &Held,
) -> rusqlite::Result<Option<ModelHit>> {
    if !unit.left {
        return Ok(None);
    }
    let Some(on) = gtin_owner(conn, finder, unit)? else {
        return Ok(None);
    };
    let others = held(
        conn,
        "gtin = ?1 AND gtin_doubt = 0 AND model_id = ?2 AND deleted = 0",
        params![unit.gtin, on.model_id],
    )?;
    for other in others {
        if other.kin(conn, finder, unit, &on)? == Some(false) {
            return Ok(Some(on));
        }
    }
    Ok(None)
}

/// 묶음의 폰들(반려한 것은 빼고).
fn held_in(conn: &Connection, batch_id: &str) -> rusqlite::Result<Vec<Held>> {
    held(
        conn,
        "batch_id = ?1 AND deleted = 0 AND state <> 'rejected'",
        [batch_id],
    )
}

/// 그 묶음에서 이름을 붙일 폰들(모델이 없고 `name_unit`이 받는 상태)을 한 가지끼리 모아요. 번호의 갈래와 `kind_keys` 하나가 같으면
/// 한 가지이고, 폰도 모음도 `unit_id` 차례예요. 상품 바코드가 같아도 상자에 적힌 기종이 다르면 이름이 따로 붙어요. 확인 대기 목록의
/// 가짓수와 묶음 보기의 [다음 이름 붙이기]가 같이 써요.
pub(crate) fn to_name(conn: &Connection, batch_id: &str) -> rusqlite::Result<Vec<Vec<i64>>> {
    let units = held(
        conn,
        "batch_id = ?1 AND deleted = 0 AND model_id IS NULL
         AND (state IN ('pending','stock') OR (state = 'out' AND confirmed_at IS NULL))",
        [batch_id],
    )?;
    let galaxy = |u: &Held| names::galaxy_on(&u.barcodes()).map(|(_, galaxy)| galaxy);
    // 기종을 모르는 폰은 그 상품 바코드로 먼저 온 기종과 같이 세요
    let mut first: HashMap<&str, String> = HashMap::new();
    for u in &units {
        if let (Some(gtin), Some(galaxy)) = (u.gtin.as_deref(), galaxy(u)) {
            first.entry(gtin).or_insert(galaxy);
        }
    }
    let mut kinds: Vec<(HashSet<String>, Vec<i64>)> = Vec::new();
    for u in &units {
        // 다른 상품에 이름을 붙이면서 남긴 폰은 바코드도 코드도 같은 것끼리 한 번에 붙어요
        let left = u.code.as_ref().or(u.label_key.as_ref()).filter(|_| u.left);
        let left = left.map(|own| ("left".to_string(), format!("{:?}", (&u.gtin, own))));
        let mine = u.kind_keys().into_iter().chain(left);
        let mut keys: HashSet<_> = mine
            .map(|(kind, key)| {
                let on = galaxy(u).or_else(|| first.get(key.as_str()).cloned());
                let on = on.filter(|_| kind == "gtin").unwrap_or_default();
                format!("{} {kind} {key} {on}", u.brand)
            })
            .collect();
        let mut ids = vec![u.unit_id];
        // 바코드로도 글로도 이어지는 폰은 앞의 두 가지를 하나로 만들어요
        kinds.retain_mut(|(had, theirs)| {
            let same = !had.is_disjoint(&keys);
            if same {
                keys.extend(had.drain());
                ids.append(theirs);
            }
            !same
        });
        ids.sort_unstable();
        kinds.push((keys, ids));
    }
    let mut out: Vec<Vec<i64>> = kinds.into_iter().map(|(_, ids)| ids).collect();
    out.sort_unstable();
    Ok(out)
}

/// 그 묶음에서 붙인 글과 다른 모델이 붙은 폰들(이름을 바꿀 수 있는 상태만). 사람이 그 모델이라고 기억시킨 글은 다른 것이 아니에요.
pub(crate) fn text_differs(
    conn: &Connection,
    finder: &mut Finder,
    batch_id: &str,
) -> rusqlite::Result<Vec<i64>> {
    let units = held(
        conn,
        "batch_id = ?1 AND deleted = 0 AND model_id IS NOT NULL AND name_text IS NOT NULL
         AND (state IN ('pending','stock') OR (state = 'out' AND confirmed_at IS NULL))",
        [batch_id],
    )?;
    let mut out = Vec::new();
    // 한 묶음에는 같은 글이 많아요
    let mut done: HashMap<(String, String, i64), bool> = HashMap::new();
    for u in units {
        let (Some(text), Some(model_id)) = (u.name_text, u.model_id) else {
            continue;
        };
        let same = (u.brand.clone(), text.clone(), model_id);
        let differs = match done.get(&same) {
            Some(differs) => *differs,
            None => {
                let told = names::key_of(&text).map(|key| bound_to(conn, TEXT, &key));
                let told = told.transpose()?.flatten().map(|(id, ..)| id);
                told != Some(model_id) && finder.differs(conn, &u.brand, &text, model_id)?
            }
        };
        done.insert(same, differs);
        if differs {
            out.push(u.unit_id);
        }
    }
    Ok(out)
}

/// 그 묶음에서 바코드와 다른 모델이 붙은 폰들(확인하기 전인 폰만): 그 바코드가 지금은 다른 모델이거나, 제 바코드들이 서로 다른 모델이거나,
/// 이 모델이라고 기억했던 것을 이 묶음이 온 뒤에 잊었거나, 이 폰이 따라간 앞의 폰이 이제 그 모델이 아니에요(`source_gone`). 다른 묶음에서
/// 바코드를 고쳐도 먼저 들어온 폰의 모델은 그대로예요. 바코드와 다른 모델을 [이번만] 고른 폰은 그렇다는 기록이 없어서 같이 말해요.
pub(crate) fn key_differs(
    conn: &Connection,
    finder: &mut Finder,
    batch_id: &str,
) -> rusqlite::Result<Vec<i64>> {
    let units = held(
        conn,
        "batch_id = ?1 AND deleted = 0 AND model_id IS NOT NULL
         AND (state = 'pending' OR (state = 'out' AND confirmed_at IS NULL))",
        [batch_id],
    )?;
    let mut forgotten = conn.prepare(
        "SELECT model_id FROM model_keys WHERE kind = ?1 AND key = ?2 AND deleted = 1
             AND at >= (SELECT received_at FROM batches WHERE batch_id = ?3)",
    )?;
    let mut out = Vec::new();
    // 한 묶음에는 같은 바코드와 글이 많아요
    let mut done: HashMap<_, bool> = HashMap::new();
    for u in units.into_iter().map(Held::reopened) {
        let Some(model_id) = u.model_id else {
            continue;
        };
        let mut keys = u.unit_keys();
        keys.retain(|(kind, _)| kind != TEXT);
        let words = (u.name_text.clone(), u.app_model.clone());
        let same = (keys, u.brand.clone(), u.code.clone(), words, u.only, model_id);
        let differs = match done.get(&same) {
            Some(differs) => *differs,
            None => match u.by_box(conn, finder)? {
                // 제 라벨과 상품 바코드가 다른 모델이에요. 상자에 적힌 기종(앱이 읽은 이름도요)과 다른 상품 바코드는 옆 상자의 것이라, 그 모델은 이 폰
                // 이야기가 아니에요
                (_, Some(next))
                    if !names::of_next_box(&next, &u.brand, &u.barcodes())
                        && !names::other_read(&next, &u.barcodes(), u.read_name().as_deref()) =>
                {
                    true
                }
                (None, Some(next)) if next.matched_kind == "gtin" => u.denied(conn, finder, &next, model_id)?,
                // 바코드는 어느 폰의 어느 색인지만 말해요. 그 거래처의 다른 폰클 이름은 틀린 모델이 아니에요
                (Some(hit), _) => {
                    hit.model_id != model_id && !finder.only_named_apart(conn, hit.model_id, model_id)?
                }
                // 사람이 이 폰만 따로 답한 이름이라 잊은 것은 안 봐요
                (None, _) if u.only => false,
                (None, _) => {
                    let mut lost = false;
                    for (kind, key) in &same.0 {
                        let on = forgotten.query_row(params![kind, key, batch_id], |r| r.get(0));
                        if let Some(on) = on.optional()? {
                            lost |= on == model_id || finder.only_named_apart(conn, on, model_id)?;
                        }
                    }
                    lost || source_gone(conn, finder, &u, model_id, batch_id)?
                }
            },
        };
        done.insert(same, differs);
        if differs {
            out.push(u.unit_id);
        }
    }
    Ok(out)
}

/// 폰 `u`가 따라간 앞의 폰이, 이 묶음이 온 뒤에 이 모델이 아니게 되었는지. 바코드의 잊은 줄에는 안 남는 두 가지예요. 하나는 앞의 폰에서
/// 바코드를 다른 모델로 고친 것이에요: 그 뒤에 잊으면 잊은 줄에 적힌 것은 고친 모델이에요. 또 하나는 앞의 폰을 반려하거나 뺀 것이에요
/// (`front_gone`).
fn source_gone(
    conn: &Connection,
    finder: &mut Finder,
    u: &Held,
    model_id: i64,
    batch_id: &str,
) -> rusqlite::Result<bool> {
    let Some(gtin) = u.gtin.as_deref().filter(|_| !u.gtin_doubt) else {
        return Ok(false);
    };
    let moved = conn
        .prepare(
            "SELECT DISTINCT json_extract(e.data, '$.before'), json_extract(e.data, '$.after')
             FROM units o JOIN events e ON e.unit_id = o.unit_id
             WHERE o.gtin = ?1 AND e.kind = 'model_bound'
                 AND e.at >= (SELECT received_at FROM batches WHERE batch_id = ?2)
                 AND EXISTS(SELECT 1 FROM json_each(e.data, '$.keys') k
                            WHERE json_extract(k.value, '$.key') = ?1)",
        )?
        .query_map(params![gtin, batch_id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<Vec<(Option<i64>, Option<i64>)>>>()?;
    for (before, after) in moved {
        // 같은 폰의 다른 폰클 이름으로 바꾼 것은 고친 것이 아니에요
        let mut same = |id: i64| -> rusqlite::Result<bool> {
            Ok(id == model_id || finder.only_named_apart(conn, id, model_id)?)
        };
        if let (Some(before), Some(after)) = (before, after) {
            if same(before)? && !same(after)? {
                return Ok(true);
            }
        }
    }
    front_gone(conn, finder, u, gtin, model_id, batch_id)
}

/// 폰 `u`가 따라간 앞의 폰을 이 묶음이 온 뒤에 반려하거나 뺐는지. 직원이 고른 모델은 [확인]하기 전까지 기억하지 않아서 잊을 것이 없는데, 같은
/// 바코드로 뒤에 온 폰은 그 폰을 보고 정해요(`names`의 90일 안의 같은 것: 저절로 붙거나 맨 앞 후보예요. 바코드를 잊었으면 잊은 뒤에 온 폰만
/// 봐요). 사이에 온 묶음도 맨 앞의 폰을 따라간 것이라, 이 묶음이 올 때 맨 앞에 있던 묶음만 봐요. 그 묶음이 남아 있으면 그 묶음이 따라간 폰을 물어요:
/// 앞 묶음을 반려한 뒤에 온 폰은 남아 있는 묶음을 보고 같은 모델이 돼요. 글이 그 모델을 말하는 폰은 따라간 것이 아니에요.
fn front_gone(
    conn: &Connection,
    finder: &mut Finder,
    u: &Held,
    gtin: &str,
    model_id: i64,
    batch_id: &str,
) -> rusqlite::Result<bool> {
    let front: Option<(String, i64, bool)> = conn
        .query_row(
            "SELECT o.batch_id, MIN(o.unit_id), MIN(o.state = 'rejected')
             FROM units o JOIN batches b ON b.batch_id = o.batch_id
             JOIN batches me ON me.batch_id = ?3
             WHERE o.gtin = ?1 AND o.gtin_doubt = 0 AND o.model_id = ?2 AND o.test = 0
                 AND o.deleted = 0 AND o.unit_id <= ?4
                 AND (o.state <> 'rejected' OR o.rejected_at >= me.received_at)
                 AND NOT EXISTS(SELECT 1 FROM model_keys k
                                WHERE k.kind = 'gtin' AND k.key = ?1 AND k.deleted = 1
                                    AND k.at >= b.received_at AND k.at < me.received_at)
             GROUP BY o.batch_id ORDER BY MIN(o.unit_id) LIMIT 1",
            params![gtin, model_id, batch_id, u.unit_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    // 앞에 아무도 없으면 사람이 고른 모델이에요
    let Some((front, first, gone)) = front.filter(|(front, ..)| front != batch_id) else {
        return Ok(false);
    };
    let gone = match held(conn, "unit_id = ?1", [first])?.first() {
        Some(o) if !gone => front_gone(conn, finder, o, gtin, model_id, &front)?,
        _ => gone,
    };
    Ok(gone && !u.says(conn, finder, model_id)?)
}

/// 개통실 · 관리자가 [입고하기]에서 고른 폰들(`unit_id` → 다른 모델에 붙은 것도 바꿀지)을 기억해요.
pub(crate) fn remember_picked(
    tx: &Transaction,
    batch_id: &str,
    picks: &HashMap<i64, bool>,
    actor: &Actor,
    now: i64,
) -> Result<(), ApiError> {
    if picks.is_empty() {
        return Ok(());
    }
    let batch = held_in(tx, batch_id)?;
    // 지금 막 들어온 묶음이라 그 뒤에 잊은 것이 있을 수 없어요
    let came = i64::MAX;
    learn(tx, &mut Finder::new(now), &batch, picks, came, actor, now)
}

/// 확인 대기에 있는 폰(`batches`)의 모델을 [입고하기]에서 고른 것도 새 폰에서 고른 것(`remember_picked`)처럼 기억해요. 물을 때 보인 것이 그 폰이 아니라 붙인
/// 줄의 글 · 바코드라서 그 줄(`asks`)의 것을 봐요. 그 폰의 상자 바코드는 [확인]할 때 배워요.
pub(super) fn remember_filled(
    tx: &Transaction,
    batches: &[String],
    asks: &HashMap<i64, Ask>,
    picks: &HashMap<i64, bool>,
    actor: &Actor,
    now: i64,
) -> Result<(), ApiError> {
    if picks.is_empty() {
        return Ok(());
    }
    let mut units = Vec::new();
    for batch_id in batches {
        units.extend(held_in(tx, batch_id)?);
    }
    for u in &mut units {
        if let Some(ask) = asks.get(&u.unit_id) {
            *u = Held {
                unit_id: u.unit_id,
                model_id: u.model_id,
                test: u.test,
                ..Held::asked(ask)
            };
        }
    }
    // 지금 막 물은 글이라 그 뒤에 잊은 것이 있을 수 없어요
    let came = i64::MAX;
    learn(tx, &mut Finder::new(now), &units, picks, came, actor, now)
}

/// [확인]한 폰들에서 아직 아무 데도 안 붙은 열쇠와 글을 기억해요. 붙여넣기 입고로 온 폰 가운데 지금 다시 찾아도 그 폰 · 그 색이
/// 나오는 폰만이에요: [이번만] 다르게 고른 폰, 이 폰만 따로 붙인 폰, 글과 바코드가 다른 말을 하는 폰에서는 배우지 않아요. 폰클 이름은 달라도
/// 돼요: 바코드는 이름을 말하지 않고, 이름이 여럿인 폰의 글은 `keys_for`가 빼요.
pub(crate) fn remember_confirmed(
    tx: &Transaction,
    batch_id: &str,
    confirmed: &HashSet<i64>,
    actor: &Actor,
    now: i64,
) -> Result<(), ApiError> {
    let mut batch = held_in(tx, batch_id)?;
    let (came, supplier): (i64, Option<i64>) = tx.query_row(
        "SELECT received_at, supplier_id FROM batches WHERE batch_id = ?1",
        [batch_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    // 방금 [확인]한 제 폰들은 '늘 넣던 이름'에 세지 않아요
    let mut finder = Finder::new(now).apart_from(batch_id);
    let mut picks = HashMap::new();
    for u in &mut batch {
        if !u.pasted || u.only || u.model_id.is_none() || !confirmed.contains(&u.unit_id) {
            continue;
        }
        let ask = Ask {
            brand: &u.brand,
            keys: u.barcodes(),
            name: u.name_text.as_deref(),
            supplier,
            carrier: None,
        };
        let found = finder.resolve(tx, &ask)?;
        // 들어온 뒤에 옆 상자의 것으로 드러난 상품 바코드도 배우지 않아요
        let doubted = found.sure(&ask.keys).gtin_doubt;
        let told = found.model.map(|m| m.model_id).or(found.phone);
        if let (Some(told), Some(mine)) = (told, u.model_id) {
            if told == mine || finder.same_but_name(tx, told, mine)? {
                picks.insert(u.unit_id, false);
            }
        }
        u.gtin_doubt = doubted;
    }
    learn(tx, &mut finder, &batch, &picks, came, actor, now)
}

/// 거래처를 바꾼 묶음에서 이름이 어떻게 됐는지(대수).
#[derive(Default)]
pub(super) struct Followed {
    /// 새 거래처의 이름으로 바꾼 것.
    pub moved: i64,
    /// 새 거래처로 이름을 몰라서 비운 것.
    pub cleared: i64,
    /// 그대로 둔 것 가운데 새 거래처의 이름과 다를 수 있는 것.
    pub kept: i64,
}

/// 묶음의 거래처를 `new`로 바꾸기 바로 전이에요. 폰클 이름은 거래처마다 달라서(붙여넣기 입고 설계 3-2), 아직 [확인]하지 않은 폰 가운데
/// 저절로 이름을 정한 것은 새 거래처의 이름으로 바꾸고, 새 거래처로 모르면 비워서 물어요. 사람이 고르거나 붙인 이름과 이미 [확인]한 폰은
/// 그대로예요.
pub(super) fn follow_supplier(
    tx: &Transaction,
    batch_id: &str,
    new: i64,
    reason: &str,
    actor: &Actor,
    now: i64,
) -> Result<Followed, ApiError> {
    let units = |which: &str| {
        held(tx, &format!("batch_id = ?1 AND {which} AND deleted = 0"), [batch_id])
    };
    let waiting = units("state = 'pending'")?.into_iter().map(|u| (u, true));
    // [이름 바꾸기]가 되는 폰만 세요(`name_in`)
    let settled = units("(state = 'stock' OR state = 'out' AND confirmed_at IS NULL)")?;
    let settled = settled.into_iter().map(|u| (u, false));
    let mut finder = Finder::new(now).apart_from(batch_id);
    let mut count = Followed::default();
    for (u, waiting) in waiting.chain(settled) {
        // 앱 카메라로 찍은 폰은 넣을 때처럼 기억한 바코드로만 찾아요
        let shot = !u.pasted && u.name_text.is_none();
        if shot && models::find_by_keys(tx, &u.barcodes())?.is_none() {
            continue;
        }
        let ask = Ask {
            brand: &u.brand,
            keys: u.barcodes(),
            name: u.name_text.as_deref(),
            supplier: Some(new),
            carrier: None,
        };
        if let Some(own) = u.model_id {
            if !waiting || names::named_by(tx, u.unit_id)?.0 == names::BY_HAND {
                count.kept += i64::from(finder.may_differ(tx, &ask, own)?);
                continue;
            }
        }
        let found = finder.resolve(tx, &ask)?;
        let after = found.model.map(|m| m.model_id);
        if !found.by_supplier || after == u.model_id {
            continue;
        }
        let place_id: i64 = tx.query_row(
            "SELECT place_id FROM units WHERE unit_id = ?1",
            [u.unit_id],
            |r| r.get(0),
        )?;
        let how = found.how.unwrap_or("supplier");
        tx.execute(
            "UPDATE units SET model_id = ?2 WHERE unit_id = ?1",
            params![u.unit_id, after],
        )?;
        record(
            tx,
            MODEL_BOUND,
            actor,
            Some(batch_id),
            Some(u.unit_id),
            Some(place_id),
            Some(reason),
            &json!({
                "before": u.model_id,
                "after": after,
                "keys": [],
                (SAME_AS): u.unit_id,
                "name_how": how,
            }),
            now,
        )?;
        match after {
            Some(_) => count.moved += 1,
            None => count.cleared += 1,
        }
    }
    Ok(count)
}

/// 그 묶음의 폰마다 모델을 고른 줄의 열쇠들(`ASKED`).
fn asked_in(
    conn: &Connection,
    batch_id: &str,
) -> rusqlite::Result<HashMap<i64, Vec<(String, String)>>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT e.unit_id, json_extract(k.value, '$.kind'), json_extract(k.value, '$.key')
         FROM events e, json_each(e.data, '$.{ASKED}') k
         WHERE e.batch_id = ?1 AND e.kind = '{MODEL_BOUND}'"
    ))?;
    let mut rows = stmt.query([batch_id])?;
    let mut asked: HashMap<i64, Vec<(String, String)>> = HashMap::new();
    while let Some(r) = rows.next()? {
        asked.entry(r.get(0)?).or_default().push((r.get(1)?, r.get(2)?));
    }
    Ok(asked)
}

/// 반려하거나 뺀 폰이 그 묶음에서 가르친 열쇠와 글을 잊어요: 모델을 잘못 골라 반려한 목록을 다시 붙였을 때 같은 모델이 저절로 들어가면
/// 안 돼요. 그 묶음의 일(입고 · 이름 붙이기 · 확인)과 같은 때에 적은 것만이고, 묶음에 남은 폰이 같은 모델이면 그대로 둬요. 글로
/// 채우지 않은 앱의 폰은 전부터의 약속대로 남겨요. 모델을 고른 줄이 그 폰과 다른 글 · 바코드였으면 그것도 봐요(`ASKED`).
pub(crate) fn forget_taught(
    tx: &Transaction,
    batch_id: &str,
    actor: &Actor,
    now: i64,
) -> Result<(), ApiError> {
    let mut gone = held(
        tx,
        "batch_id = ?1 AND deleted = 0 AND state = 'rejected'",
        [batch_id],
    )?;
    gone.retain(|u| u.pasted);
    let mut stmt = tx.prepare(
        "SELECT at FROM events WHERE batch_id = ?1
         UNION SELECT received_at FROM batches WHERE batch_id = ?1",
    )?;
    let times = stmt.query_map([batch_id], |r| r.get::<_, i64>(0))?;
    let times = times.collect::<rusqlite::Result<HashSet<i64>>>()?;
    let mut asked = asked_in(tx, batch_id)?;
    // 한 색뿐인지 모르는 코드도 상품 바코드를 옮길 때 같이 적었을 수 있어요(`settle_gtin`)
    let mut told = |u: &Held| {
        let code = u.code.clone().filter(|_| !u.one_colour);
        let code = code.map(|code| ("code".to_string(), code)).into_iter().collect();
        [u.unit_keys(), code, asked.remove(&u.unit_id).unwrap_or_default()].concat()
    };
    let mut left = HashSet::new();
    for u in held_in(tx, batch_id)? {
        let keys = told(&u).into_iter();
        left.extend(keys.map(|key| (key, u.model_id)));
    }
    let mut keys = Vec::new();
    for key in gone.iter().flat_map(told) {
        let sql = if key.0 == TEXT {
            "SELECT model_id, at FROM model_texts WHERE ?1 = 'text' AND key = ?2 AND deleted = 0"
        } else {
            "SELECT model_id, at FROM model_keys WHERE kind = ?1 AND key = ?2 AND deleted = 0"
        };
        let found: Option<(i64, i64)> = tx
            .query_row(sql, params![key.0, key.1], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        let Some((model_id, at)) = found else {
            continue;
        };
        let key = (key, Some(model_id));
        if times.contains(&at) && !left.contains(&key) {
            keys.push(key.0);
        }
    }
    forget_keys(tx, &mut Finder::new(now), &keys, actor, now)?;
    Ok(())
}

/// 고르지 않아도 되는 글 칸(없음·`null` = `None`).
fn optional_text(m: &Map<String, Value>, field: &str) -> Result<Option<String>, ApiError> {
    match m.get(field) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => input::text(v, field, NAME_MAX).map(Some),
    }
}

/// `new{model_name, pet_name, capacity, kind, colour}`의 모델: 같은 모델명 줄이 있으면 그 줄(펫네임·용량·종류는
/// 안 바꿔요), 그 안에 같은 색상이 있으면 그 모델이에요. 새로 만든 줄마다 `settings_changed`를 남겨요. 같은 모델명인데
/// 적어 준 용량이 다르면 400 `field: "model_name"`이에요: 말없이 붙이면 512G 폰이 256G의 출고가로 들어가요.
pub fn find_or_create_model(
    tx: &Transaction,
    new: &Map<String, Value>,
    actor: &Actor,
    now_ms: i64,
) -> Result<i64, ApiError> {
    let model_name = input::text(
        new.get("model_name").unwrap_or(&Value::Null),
        "model_name",
        NAME_MAX,
    )?;
    let colour = input::text(
        new.get("colour").unwrap_or(&Value::Null),
        "colour",
        NAME_MAX,
    )?;
    let pet_name = optional_text(new, "pet_name")?;
    let capacity = optional_text(new, "capacity")?;
    let kind = optional_text(new, "kind")?.unwrap_or_else(|| DEFAULT_KIND.to_string());

    let found: Option<(i64, Option<String>, Option<String>)> = tx
        .query_row(
            "SELECT model_name_id, pet_name, capacity FROM model_names WHERE model_name = ?1",
            [&model_name],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let name_id = match found {
        Some((id, pet, had)) => {
            let had = names::capacity_of(&model_name, pet.as_deref(), had.as_deref());
            let said = names::capacity_of("", None, capacity.as_deref());
            if let Some(said) = said.filter(|said| had.as_ref() != Some(said)) {
                let had = had.as_deref().unwrap_or("용량 없음");
                let message = format!(
                    "이미 있는 모델명이에요: {model_name}({had}). {said}면 모델명에 용량을 같이 적어 주세요"
                );
                return Err(bad("model_name").msg(message));
            }
            id
        }
        None => {
            tx.execute(
                "INSERT INTO model_names(model_name, pet_name, capacity, kind) VALUES (?1, ?2, ?3, ?4)",
                params![model_name, pet_name, capacity, kind],
            )?;
            let id = tx.last_insert_rowid();
            let row = json!({
                "model_name_id": id,
                "model_name": model_name,
                "pet_name": pet_name,
                "capacity": capacity,
                "kind": kind,
                "release_price": null,
            });
            setting(
                tx,
                actor,
                "model_name",
                json!(id),
                None,
                Value::Null,
                row,
                now_ms,
            )?;
            id
        }
    };
    let model: Option<i64> = tx
        .query_row(
            "SELECT model_id FROM models WHERE model_name_id = ?1 AND colour = ?2",
            params![name_id, colour],
            |r| r.get(0),
        )
        .optional()?;
    match model {
        Some(id) => Ok(id),
        None => {
            tx.execute(
                "INSERT INTO models(model_name_id, colour) VALUES (?1, ?2)",
                params![name_id, colour],
            )?;
            let id = tx.last_insert_rowid();
            let row = json!({ "model_id": id, "model_name_id": name_id, "colour": colour });
            setting(
                tx,
                actor,
                "model",
                json!(id),
                None,
                Value::Null,
                row,
                now_ms,
            )?;
            Ok(id)
        }
    }
}

/// 살아 있는 모델인지(모델과 모델명이 지워지지 않았어요).
fn model_exists(conn: &Connection, model_id: i64) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM models m JOIN model_names n ON n.model_name_id = m.model_name_id
                       WHERE m.model_id = ?1 AND m.deleted = 0 AND n.deleted = 0)",
        [model_id],
        |r| r.get(0),
    )
}

/// 본문의 `model_id`: 1 이상의 JSON 정수. 아니면 400 `field: "model_id"`.
fn model_id_of(v: Option<&Value>) -> Result<i64, ApiError> {
    match v.and_then(Value::as_i64) {
        Some(id) if id >= 1 => Ok(id),
        _ => Err(bad("model_id")),
    }
}

/// `GET /pc/api/units/{unit_id}/model` → `{candidates: [모델], suggest: {model_name, colour}|null, pet_name: 글|null,
/// warn: 글|null}`: [이름 붙이기] 창의 맨 위 단추와 '새로 만들기' 칸. [입고하기]와 같은 셈으로 그 폰의 바코드와 글에서 찾고, 하나로
/// 찾아져도 사람이 누르게 후보로 줘요. 지금 붙은 모델과, 글이 말하는 이름과 상관없이 최근에 들어온 모델과, 번호의 회사나 상자에 적힌 기종(안
/// 적혀 있으면 앱이 읽은 이름)과 다른 모델은 빼요(누르면 바로 붙어요). 제 라벨과 다른 말을 하는 상품 바코드의 모델은 맨 뒤예요. `pet_name`은
/// 글에 적힌 폰 이름, `warn`은 번호와 글 · 바코드의 갈래(아이폰 · 갤럭시)나 기종이 다르거나, 다른 상품으로 보여서 남긴 폰일 때(`left_by`)의 말이에요.
pub async fn name_hints(_g: OfficeGet, State(st): State<St>, Path(raw): Path<String>) -> ApiResult {
    let unit_id = path_id(&raw)?;
    let now = st.clock.now_ms();
    let v = st
        .db
        .read(move |c| {
            let unit = held(c, "unit_id = ?1 AND deleted = 0", [unit_id])?.pop();
            let unit = unit.ok_or_else(|| ApiError::of(Code::NotFound))?.reopened();
            let (batch_id, supplier, carrier): (String, Option<i64>, String) = c.query_row(
                "SELECT b.batch_id, b.supplier_id, u.carrier
                 FROM units u JOIN batches b ON b.batch_id = u.batch_id WHERE u.unit_id = ?1",
                [unit_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
            let words = unit.words();
            let ask = Ask {
                brand: &unit.brand,
                keys: unit.barcodes(),
                name: words.as_deref(),
                supplier,
                carrier: Some(&carrier),
            };
            let mut finder = Finder::new(now).apart_from(&batch_id);
            let found = finder.resolve(c, &ask)?;
            let others = found.candidates.iter();
            let others = others.filter(|hit| !names::of_next_box(hit, ask.brand, &ask.keys));
            // 이름을 못 찾았으면 상품 바코드의 모델은 이미 후보의 맨 뒤에 있어요
            let next = found.next.iter().filter(|_| found.model.is_some());
            let next = next.filter(|hit| !names::of_next_box(hit, ask.brand, &ask.keys));
            // 제 라벨을 잊어서 의심으로 남긴 상품 바코드가 맞을 수도 있어요(처음 이름이 틀렸어요). 의심이라 위에서는 안 찾았어요
            let owner = match ask.keys.gtin_doubt && unit.lost_own(c)? {
                true => gtin_owner(c, &mut finder, &unit)?,
                false => None,
            };
            let owner = owner.iter().filter(|hit| {
                let told = found.model.iter().chain(&found.candidates).any(|m| m.model_id == hit.model_id);
                !told && !names::of_next_box(hit, ask.brand, &ask.keys)
            });
            let hits = found.model.iter().chain(others).chain(next).chain(owner);
            let hits = hits
                .filter(|hit| Some(hit.model_id) != unit.model_id && hit.matched_kind != "apart");
            let read = unit.read_name();
            let hits = hits.filter(|hit| !names::other_read(hit, &ask.keys, read.as_deref()));
            let mut hits: Vec<&ModelHit> = hits.collect();
            let mut warn = why_unsure(&found, &ask);
            // 후보는 누르면 바로 붙고 비슷하게 남은 폰이 다 따라가서, 다르다고 남긴 상품 바코드의 모델은 맨 뒤에 두고 까닭을 말해요
            if let Some(on) = left_by(c, &mut finder, &unit)? {
                hits.sort_by_key(|hit| hit.model_id == on.model_id);
                let on = format!("{} {}", on.model_name, on.colour);
                let why = format!("상품 바코드는 {on}의 것인데 이 상자에 적힌 것과 달라요. 상자를 보고 골라 주세요");
                warn = warn.or(Some(why));
            }
            let new = found.suggest.as_ref();
            Ok(json!({
                "candidates": hits.into_iter().map(model_json).collect::<Vec<_>>(),
                "suggest": new.map(|s| json!({"model_name": s.model_name, "colour": s.colour})),
                "pet_name": words.as_deref().and_then(names::phone_name),
                "warn": warn,
            }))
        })
        .await?;
    Ok(Out(v))
}

/// 어느 모델을 붙일지.
enum Pick {
    Id(i64),
    New(Map<String, Value>),
}

/// 이름 붙이기에서 사람이 한 말.
struct Said {
    /// 다른 모델에 붙은 열쇠도 바꿔요.
    rebind: bool,
    /// 다른 모델에 붙은 상품 바코드가 이 상자의 것인지(`gtin`): 참이면(`move`) 같이 바꾸고, 거짓이면(`leave`) 이 폰만 붙여요.
    gtin: Option<bool>,
    /// 번호의 회사나 상자에 적힌 기종과 다른 모델이어도 붙여요.
    other_code: bool,
    /// 글이 같은 폰에도 붙여요. 글은 기억하지 않아요.
    same: bool,
    /// 그 폰들에 지금 붙은 모델. 이름이 없는 폰들이면 없어요.
    same_model: Option<i64>,
    /// 화면이 알던 모델과 상태.
    was: Option<input::Was>,
}

/// `POST /pc/api/units/{unit_id}/model` `{model_id, rebind, gtin, other_code, same, same_text_model_id, was}` 또는 `{new:{…}, …}` →
/// `{model_id, applied_unit_ids, saved_keys, same_text_unit_ids, same_text_model_id, gtin_kept?}`. `same_text_…` 둘은 글이 같은데 저절로 따라 바뀌지 않은
/// 폰들과 그 폰들에 지금 붙은 모델이에요: 이 폰을 바꾸기 전과 같은 모델인 폰들, 없으면 이름 없는 폰들(`null`). 사람이 '예'라고 하면
/// `same`과 그 `same_text_model_id`로 다시 보내요. `gtin_kept`는 상품 바코드가 같은데 다른 모델로 남은 폰의 수(어느 묶음이든, 없으면 안 보내요)예요. `was`가 지금과 다르면 아무것도 안 바꾸고 409 `changed`(물음 글 · `now` = 지금
/// 모델과 상태)예요. 고른 모델이 번호의 회사나 상자에 적힌 기종과 다르면 409 `code_differs`이고, '예'면 `other_code`로 다시 보내요. 상품 바코드만 다른
/// 모델에 붙어 있으면 409 `key_bound`에 `gtin_only`가 있고, 답은 `gtin`(`move` · `leave`)이에요.
pub async fn name_unit(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    Path(raw): Path<String>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let (unit_id, body) = pass(path_id(&raw), body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    let said = Said {
        rebind: input::flag(m.get("rebind"), "rebind")?,
        gtin: match m.get("gtin") {
            None | Some(Value::Null) => None,
            Some(v) if v == "move" => Some(true),
            Some(v) if v == "leave" => Some(false),
            Some(_) => return Err(bad("gtin")),
        },
        other_code: input::flag(m.get("other_code"), "other_code")?,
        same: input::flag(m.get("same"), "same")?,
        same_model: match m.get("same_text_model_id") {
            None | Some(Value::Null) => None,
            Some(id) => Some(id.as_i64().ok_or_else(|| bad("same_text_model_id"))?),
        },
        was: input::was(m, "model_id")?,
    };
    let pick = match m.get("new") {
        Some(Value::Object(new)) => Pick::New(new.clone()),
        Some(_) => return Err(bad("new")),
        None => Pick::Id(model_id_of(m.get("model_id"))?),
    };
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let v = st
        .db
        .write(move |tx| name_in(tx, unit_id, pick, said, &actor, now))
        .await?;
    Ok(Out(v))
}

fn name_in(
    tx: &Transaction,
    unit_id: i64,
    pick: Pick,
    said: Said,
    actor: &Actor,
    now: i64,
) -> Result<Value, ApiError> {
    let unit: Option<(String, String, bool)> = tx
        .query_row(
            "SELECT batch_id, state, confirmed_at IS NOT NULL FROM units
             WHERE unit_id = ?1 AND deleted = 0",
            [unit_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let (batch_id, state, confirmed) = unit.ok_or_else(|| ApiError::of(Code::NotFound))?;
    // 확인 전에 팔린 폰도 [확인]이 이름을 봐서, 그 자리에서 붙일 수 있어야 해요(점검 STOCK-1).
    let sold_unconfirmed = state == "out" && !confirmed;
    if !matches!(state.as_str(), "pending" | "stock") && !sold_unconfirmed {
        return Err(ApiError::of(Code::BadState));
    }
    let model_id = match pick {
        Pick::Id(id) => {
            if !model_exists(tx, id)? {
                return Err(bad("model_id"));
            }
            id
        }
        Pick::New(new) => find_or_create_model(tx, &new, actor, now)?,
    };
    let me = held(tx, "unit_id = ?1", [unit_id])?.pop();
    let me = me.ok_or_else(|| ApiError::of(Code::NotFound))?.reopened();
    // 답을 못 받아서 다시 보낸 요청이면 이 폰은 벌써 바뀌었어요. 바꾸기 전의 모델은 화면이 말해요
    let before = said.was.as_ref().filter(|_| me.model_id == Some(model_id));
    let before = before.and_then(|(had, _)| *had);
    // 창을 연 사이 옆 사람이 붙였거나 확인했어요. 이미 고른 그 모델이면 물을 것이 없어요
    let was = said.was.filter(|was| *was != (me.model_id, state.clone()));
    if let (Some(was), true) = (was, me.model_id != Some(model_id)) {
        return Err(someone_first(tx, was, (me.model_id, state))?);
    }
    let model = models::by_id(tx, model_id)?;
    let mut finder = Finder::new(now);
    let owner = gtin_owner(tx, &mut finder, &me)?;
    // 따로 붙였던 폰도, 제 라벨을 잊어서 의심으로 남긴 폰도 그 상품 바코드의 모델로 되돌리면 다시 한 무리예요
    let back = owner.as_ref().is_some_and(|owner| owner.model_id == model_id)
        && (me.only || me.gtin_doubt && me.lost_own(tx)?);
    let me = match back {
        true => Held { only: false, gtin_doubt: false, unsettled: true, ..me },
        false => me,
    };
    // [이 폰만 이름 붙이기]라고 했거나 전에 그렇게 붙인 폰이에요. 고른 모델이 그 바코드의 모델과 다른 기종이면 바코드만 옆 상자의 것이지만, 색이나
    // 용량만 다르면 어느 쪽이 틀렸는지 몰라요: 그때는 배우지도 않고 다른 폰을 건드리지도 않아요
    let leave = said.gtin == Some(false) || said.gtin.is_none() && me.only;
    let sure = owner.zip(model.as_ref()).is_some_and(|(owner, model)| names::other_phone(&owner, model));
    let only = leave && !sure;
    // `like`는 이 묶음에서 같이 바꿀 폰을 찾는 것, `keys`는 기억할 것
    let (mut like, mut keys) = match &model {
        Some(model) => {
            if me.model_id != Some(model_id) && !said.other_code {
                ask_galaxy(tx, &me, model)?;
            }
            let like = me.keys_like(tx, &mut finder, model)?;
            let mut keys = Vec::new();
            for key in me.keys_for(tx, &mut finder, model)? {
                if !on_same_phone(tx, &mut finder, &key, model_id)? {
                    keys.push(key);
                }
            }
            (like, keys)
        }
        None => (Vec::new(), Vec::new()),
    };
    let gtins = |keys: &[(String, String)]| -> Vec<(String, String)> {
        keys.iter().filter(|(kind, _)| kind == "gtin").cloned().collect()
    };
    // 옮길 상품 바코드와 그 옛 모델 · 그 모델로 배운 때
    let from = match gtins(&keys).pop().filter(|_| !leave) {
        Some((_, gtin)) => moved_from(tx, &gtin, model_id)?.map(|(from, since)| (gtin, from, since)),
        None => None,
    };
    let mut taught = false;
    match said.gtin {
        _ if leave => {
            let own = |(kind, _): &(String, String)| !only && kind != "gtin";
            like.retain(own);
            keys.retain(own);
        }
        Some(true) => taught = bind_keys(tx, &gtins(&keys), model_id, true, actor, now)?,
        _ if said.rebind => {}
        _ => ask_whose(tx, &mut finder, &me, &keys, model_id)?,
    }
    taught |= bind_keys(tx, &keys, model_id, said.rebind, actor, now)?;
    let own = gtins(&like).pop().map(|(_, gtin)| gtin);
    if let (Some(gtin), Some(model)) = (&own, &model) {
        let since = from.as_ref().map(|(.., since)| *since);
        take_back(tx, &mut finder, (gtin, since), model_id, actor, now)?;
        let here = (!taught).then_some(batch_id.as_str());
        part_gtin(tx, &mut finder, (&me, gtin), model, here)?;
    }
    // 이 폰의 상품 바코드는 이 모델의 것이 아니에요: 옆 상자의 것이거나, 상자에 적힌 기종과 다른 모델을 골랐어요
    let apart = me.gtin.is_some() && !me.gtin_doubt && own.is_none();

    // 같은 묶음에서 그 열쇠 하나라도 같은 `pending`·`stock` 폰과 확인 전에 팔린 폰(열쇠도 글도 없으면 이 폰만).
    let mut targets = Vec::new();
    let mut by_text = HashSet::new();
    let mut left = Vec::new();
    let alone = named_alone(tx, &batch_id)?;
    let others = held(
        tx,
        "batch_id = ?1 AND unit_id <> ?2 AND deleted = 0
         AND (state IN ('pending','stock') OR (state = 'out' AND confirmed_at IS NULL))",
        params![batch_id, unit_id],
    )?;
    for other in others.into_iter().map(Held::reopened) {
        let mut same = other.unit_keys();
        same.retain(|k| like.contains(k));
        // 옆 상자의 상품 바코드가 붙어 온 폰은 제 라벨이 다른 모델이라고 해요: 그 바코드로는 안 따라가요. 들어올 때 서버가 의심했으면 그 라벨을 그사이 잊었을
        // 수도 있어서, 벌써 이름이 있는 폰은 제 라벨이 그 모델이라고 할 때만 따라가요. 다른 상품으로 보여서 남긴 폰은 이 폰과 같은 상품인 줄 알 때도 따라가요
        let next = other.by_box(tx, &mut finder)?.1;
        let own = Keys { gtin_doubt: true, ..other.barcodes() };
        let strange = match &model {
            Some(model) if other.left => me.kin(tx, &mut finder, &other, model)? != Some(true),
            _ => other.unsettled && other.model_id.is_some(),
        };
        let unsure = strange && models::find_by_keys(tx, &own)?.is_none();
        same.retain(|(kind, _)| kind != "gtin" || next.is_none() && !unsure);
        // [이 폰만 이름 붙이기]는 이미 이름이 있는 폰을 안 바꿔요. 그렇게 따로 붙인 폰도 다른 폰을 따라가지 않아요
        same.retain(|_| !other.only && !(leave && other.model_id.is_some()));
        let coded = same.iter().any(|(kind, _)| kind != TEXT);
        let had = other.model_id;
        // 아직 모델이 없거나 이 폰과 같은 모델로 맞았던 폰이에요
        let alike = had.is_none() || had == me.model_id;
        // 글만 같은 폰은 제 바코드가 다른 모델이거나 번호의 갈래가 다르거나 사람이 이미 이름을 붙였으면 그대로 둬요
        let follows = coded
            || !same.is_empty()
                && alike
                && fits(tx, &mut finder, model.as_ref(), &other)?
                && !named_by_hand(tx, other.unit_id)?;
        // 다 말하지 않는 글은 열쇠가 아니라서 따라 바뀌지 않아요. 글이 같은 폰이 더 있다고 알리고, 사람이 그러라고 했을 때만 붙여요. 그때는
        // 이 폰이 벌써 바뀌어서, 그 폰들의 모델은 화면이 말해요
        let group = if said.same {
            had == said.same_model
        } else {
            alike || before.is_some() && had == before
        };
        let asked = !follows
            && !only
            && group
            && had != Some(model_id)
            && me.same_words(&other)
            && !alone.contains(&other.unit_id)
            && fits(tx, &mut finder, model.as_ref(), &other)?;
        if follows || asked && said.same {
            if !coded {
                by_text.insert(other.unit_id);
            }
            targets.push(other);
        } else if asked {
            left.push((other.unit_id, had));
        }
    }
    // 이름이 있던 폰부터 물어요. 이름 없는 폰은 [확인]이 막혀서 말없이 틀린 채로 남지 않아요
    let left_model = left.iter().find_map(|(_, had)| *had);
    left.retain(|(_, had)| *had == left_model);
    let left: Vec<i64> = left.into_iter().map(|(id, _)| id).collect();
    // 같이 바꿀 폰을 다 고른 뒤예요: 제 라벨로 이름이 붙어 있던 폰은 그 라벨을 잊어도 옮긴 바코드를 따라가지 않아요
    if let (Some((gtin, from, _)), Some(model)) = (from, &model) {
        keys.extend(settle_gtin(tx, &mut finder, (&me, &gtin), from, model, actor, now)?);
    }
    let saved = keys_json(&keys);
    // 붙여 넣은 폰에서 새로 배웠으면 모델이 그대로여도 남겨요: 반려할 때 이 기록의 때로 찾아 잊어요(`forget_taught`)
    let taught = taught && me.pasted;
    let mut applied = Vec::new();
    // 고른 폰의 기록이 맨 앞이에요: `named_alone`이 그다음 기록을 보고 따라 바뀐 폰들과 한 무리인 줄 알아요
    for u in std::iter::once(&me).chain(&targets) {
        let (id, picked) = (u.unit_id, u.unit_id == unit_id);
        applied.push(id);
        // 코드로 따라온 폰은 제 라벨을 방금 잊어서 의심으로 남았을 수도 있어요(`forget_keys`)
        let doubt = match picked && apart || u.doubt_left(tx, &mut finder)? {
            true if u.lost => LOST,
            doubt => i64::from(doubt),
        };
        tx.execute(
            "UPDATE units SET gtin_doubt = ?2 WHERE unit_id = ?1 AND gtin_doubt <> ?2",
            params![id, doubt],
        )?;
        let (before, place_id): (Option<i64>, i64) = tx.query_row(
            "SELECT model_id, place_id FROM units WHERE unit_id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        // 상품 바코드가 누구의 것인지 답한 것도 남겨요: 이 기록이 있으면 더는 묻지도 알리지도 않아요(`Held::unsettled`)
        let answered = said.gtin.is_some() && (picked || u.unsettled && u.gtin == me.gtin);
        if before == Some(model_id) && !(taught && picked) && !answered {
            continue;
        }
        tx.execute(
            "UPDATE units SET model_id = ?2 WHERE unit_id = ?1",
            params![id, model_id],
        )?;
        let mut data = json!({ "before": before, "after": model_id, "keys": saved });
        if by_text.contains(&id) {
            data[SAME_AS] = json!(unit_id);
        }
        if picked && only {
            data[ONLY] = json!(true);
        }
        record(
            tx,
            MODEL_BOUND,
            actor,
            Some(&batch_id),
            Some(id),
            Some(place_id),
            None,
            &data,
            now,
        )?;
    }
    applied.sort_unstable();
    let mut out = json!({
        "model_id": model_id,
        "applied_unit_ids": applied,
        "saved_keys": saved,
        "same_text_unit_ids": left,
        "same_text_model_id": left_model,
    });
    if let (Some(gtin), Some(model)) = (&own, &model) {
        let kept = gtin_kept(tx, &mut finder, gtin, model)?;
        if kept > 0 {
            out["gtin_kept"] = json!(kept);
        }
    }
    Ok(out)
}

/// 그 폰의 바코드나 번호가 그 모델이 아니라고 하는지. 같은 폰의 다른 폰클 이름이면 아니에요. 옆 상자의 것으로 보이는 상품 바코드는 안 들어요.
pub(super) fn disputes(
    conn: &Connection,
    finder: &mut Finder,
    unit_id: i64,
    model: &ModelHit,
) -> rusqlite::Result<bool> {
    let Some(unit) = held(conn, "unit_id = ?1", [unit_id])?.pop() else {
        return Ok(true);
    };
    let keys = unit.barcodes();
    let (own, next) = unit.by_box(conn, finder)?;
    let own = own.filter(|own| own.model_id != model.model_id);
    let denied = match next {
        Some(next) => unit.denied(conn, finder, &next, model.model_id)?,
        None => false,
    };
    Ok(denied
        || names::of_next_box(model, &unit.brand, &keys)
        || own.is_some_and(|own| !names::same_but_name(&own, model)))
}

/// 사람이 그 글을 그 모델이라고 했는지: [다음부터도]로 기억시켰거나, 바로 그 글로 온 그 폰에 붙인 모델이에요. 글이 표의 다른 모델을 말하면 둘째는
/// 아니에요: 줄이 밀린 시트를 다시 붙인 것일 수 있어요.
pub(super) fn said_so(
    conn: &Connection,
    finder: &mut Finder,
    unit_id: i64,
    text: &str,
    model_id: i64,
) -> rusqlite::Result<bool> {
    let Some(key) = names::key_of(text) else {
        return Ok(false);
    };
    if bound_to(conn, TEXT, &key)?.is_some_and(|(id, ..)| id == model_id) {
        return Ok(true);
    }
    let Some(unit) = held(conn, "unit_id = ?1", [unit_id])?.pop() else {
        return Ok(false);
    };
    let own = unit.name_text.as_deref().and_then(names::key_of);
    Ok(own == Some(key) && !finder.fights(conn, &unit.brand, text, model_id)?)
}

/// 그 폰의 바코드와 `text`(없으면 그 폰의 글)로 그 묶음의 거래처에서 지금 다시 찾은 모델과 찾은 까닭.
pub(super) fn found_again(
    conn: &Connection,
    finder: &mut Finder,
    unit_id: i64,
    text: Option<&str>,
) -> Result<Option<(i64, &'static str)>, ApiError> {
    let Some(unit) = held(conn, "unit_id = ?1", [unit_id])?.pop() else {
        return Ok(None);
    };
    let supplier = conn.query_row(
        "SELECT b.supplier_id FROM units u JOIN batches b ON b.batch_id = u.batch_id
         WHERE u.unit_id = ?1",
        [unit_id],
        |r| r.get(0),
    )?;
    let ask = Ask {
        brand: &unit.brand,
        keys: unit.barcodes(),
        name: text.or(unit.name_text.as_deref()),
        supplier,
        carrier: None,
    };
    let found = finder.resolve(conn, &ask)?;
    Ok(found.model.map(|m| m.model_id).zip(found.how))
}

/// 이름 없는 폰에 붙인 글의 모델을 붙여요([입고하기]의 '확인 대기에 넣기'). 그 폰만이고, 여기서는 기억하지 않아요(고른 것은 `remember_filled`,
/// 나머지는 [확인]할 때). 새로 넣은 폰의 이름과 같아요: 글을 따라 붙었다고(`same_as`가 제 번호) 남겨서, 거래처를 바로잡거나 글이 같은 폰의 이름을
/// 고치면 같이 바뀌고, [확인]하면 배우고 반려하면 잊어요. `asked`는 모델을 고른 줄에서 물은 것이에요.
pub(super) fn name_by_text(
    tx: &Transaction,
    unit_id: i64,
    model: &ModelHit,
    how: &str,
    asked: Option<&Ask>,
    actor: &Actor,
    now: i64,
) -> Result<(), ApiError> {
    let (batch_id, place_id): (String, i64) = tx.query_row(
        "UPDATE units SET model_id = ?2 WHERE unit_id = ?1 RETURNING batch_id, place_id",
        params![unit_id, model.model_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let mut data = json!({
        "before": null,
        "after": model.model_id,
        "keys": [],
        (SAME_AS): unit_id,
        "name_how": how,
    });
    if let Some(ask) = asked {
        data[ASKED] = keys_json(&asked_keys(ask, model));
    }
    record(
        tx,
        MODEL_BOUND,
        actor,
        Some(&batch_id),
        Some(unit_id),
        Some(place_id),
        None,
        &data,
        now,
    )?;
    Ok(())
}

/// 고른 줄의 열쇠 가운데 그 모델로 기억할 수 있는 것. 기록은 지울 수 없어서, 사람 이름이나 동네가 든 글은 빼요.
fn asked_keys(ask: &Ask, model: &ModelHit) -> Vec<(String, String)> {
    let mut keys = Held::asked(ask).unit_keys();
    let text = ask.name.is_some_and(|text| names::keeps(text, model));
    keys.retain(|(kind, _)| kind != TEXT || text);
    keys
}

/// 화면이 알던 것(`was`)과 폰이 달라요(409 `changed`): 지금 모델을 말하고 바꿀지 물어요. '예'면 `now`를 `was`로 다시 보내요.
fn someone_first(
    conn: &Connection,
    was: input::Was,
    (id, state): input::Was,
) -> rusqlite::Result<ApiError> {
    let model = id.map(|id| models::by_id(conn, id)).transpose()?.flatten();
    let what = match state.as_str() {
        same if same == was.1 => "이름을 붙였어요",
        "stock" => "확인까지 했어요",
        "pending" => "확인을 취소했어요",
        _ => "이 폰을 팔았어요",
    };
    let model = model.map_or(String::new(), |m| {
        let ieyo = ieyo(&m.colour);
        format!(" 지금 모델은 {} {}{ieyo}.", m.model_name, m.colour)
    });
    Ok(ApiError::of(Code::Changed)
        .msg(format!("그사이 다른 사람이 {what}.{model} 바꿀까요?"))
        .with("now", json!({ "model_id": id, "state": state })))
}

/// 고른 모델이 번호의 회사나 상자에 적힌 기종과 다르면 먼저 물어요(409 `code_differs`). 사람이 제 라벨이나 코드를 그 모델이라고 가르쳤으면 그 말을 들어요.
fn ask_galaxy(conn: &Connection, unit: &Held, model: &ModelHit) -> Result<(), ApiError> {
    let own = Keys {
        gtin: None,
        ..unit.barcodes()
    };
    let message = match names::other_galaxy(model, &own) {
        Some((on, [number, picked])) => {
            format!("{on} SM-{number}인데 SM-{picked} 모델을 골랐어요. 그래도 붙일까요?")
        }
        None if !names::other_kind(model, &unit.brand) => return Ok(()),
        None if unit.brand == "apple" => "번호는 아이폰인데 갤럭시 모델을 골랐어요. 그래도 붙일까요?".to_string(),
        None => "번호는 갤럭시인데 아이폰 모델을 골랐어요. 그래도 붙일까요?".to_string(),
    };
    if models::find_by_keys(conn, &own)?.is_some_and(|m| m.model_id == model.model_id) {
        return Ok(());
    }
    Err(ApiError::of(Code::CodeDiffers).msg(message))
}

/// 그 폰의 번호도 상자에 적힌 기종도 바코드도 그 모델이 아니라고 하지 않는지.
fn fits(
    conn: &Connection,
    finder: &mut Finder,
    model: Option<&ModelHit>,
    unit: &Held,
) -> rusqlite::Result<bool> {
    let keys = unit.barcodes();
    let Some(model) = model.filter(|m| !names::of_next_box(m, &unit.brand, &keys)) else {
        return Ok(false);
    };
    let own = unit.by_box(conn, finder)?.0;
    Ok(own.is_none_or(|own| own.model_id == model.model_id))
}

/// 사람이 그 폰을 골라(또는 바코드가 같은 폰으로) 이름을 붙인 적이 있는지. 글만 같아서 따라 바뀐 것은 아니에요.
fn named_by_hand(conn: &Connection, unit_id: i64) -> rusqlite::Result<bool> {
    conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM events WHERE unit_id = ?1 AND kind = ?2
                       AND json_extract(data, '$.' || ?3) IS NULL)",
        params![unit_id, MODEL_BOUND, SAME_AS],
        |r| r.get(0),
    )
}

/// 묶음에서 사람이 그 폰만 따로 이름을 붙인 폰들(마지막에 붙인 이름으로 봐요). 글이 같은 폰들에 한 번에 붙였으면 고른 폰과 따라 붙은 폰이 한
/// 무리예요: 그 무리의 이름을 바꿀 때 고른 폰만 빼고 물으면 그 폰이 틀린 채로 남아요.
fn named_alone(conn: &Connection, batch_id: &str) -> rusqlite::Result<HashSet<i64>> {
    let mut stmt = conn.prepare(
        "SELECT unit_id, json_extract(data, '$.' || ?3) FROM events
         WHERE batch_id = ?1 AND kind = ?2 AND unit_id IS NOT NULL ORDER BY event_id",
    )?;
    let mut rows = stmt.query(params![batch_id, MODEL_BOUND, SAME_AS])?;
    let mut alone = HashSet::new();
    while let Some(r) = rows.next()? {
        let (unit_id, picked): (i64, Option<i64>) = (r.get(0)?, r.get(1)?);
        alone.insert(unit_id);
        if let Some(picked) = picked {
            alone.remove(&unit_id);
            alone.remove(&picked);
        }
    }
    Ok(alone)
}

/// `GET /pc/api/models/{model_id}/keys` → `{keys:[{kind, key}]}`(`kind`·`key` 차례)이고, 뒤에 기억한 글이
/// `{kind: "text", key, text}`로 와요. 없는 모델은 404.
pub async fn model_keys(_g: OfficeGet, State(st): State<St>, Path(raw): Path<String>) -> ApiResult {
    let model_id = path_id(&raw)?;
    let keys = st
        .db
        .read(move |c| {
            if !model_exists(c, model_id)? {
                return Err(ApiError::of(Code::NotFound));
            }
            let mut stmt = c.prepare(
                "SELECT kind, key FROM model_keys WHERE model_id = ?1 AND deleted = 0
                 ORDER BY kind, key",
            )?;
            let rows = stmt.query_map([model_id], |r| {
                Ok(json!({ "kind": r.get::<_, String>(0)?, "key": r.get::<_, String>(1)? }))
            })?;
            let mut keys = rows.collect::<rusqlite::Result<Vec<Value>>>()?;
            let mut stmt = c.prepare(
                "SELECT key, text FROM model_texts WHERE model_id = ?1 AND deleted = 0 ORDER BY key",
            )?;
            let rows = stmt.query_map([model_id], |r| {
                let (key, text): (String, String) = (r.get(0)?, r.get(1)?);
                Ok(json!({ "kind": TEXT, "key": key, "text": text }))
            })?;
            for row in rows {
                keys.push(row?);
            }
            Ok(keys)
        })
        .await?;
    Ok(Out(json!({ "keys": keys })))
}

/// 본문의 바코드 열쇠 `{kind, key}`.
fn key_in(m: &Map<String, Value>) -> Result<(String, String), ApiError> {
    let kind = match m.get("kind").and_then(Value::as_str) {
        Some(k) if KEY_KINDS.contains(&k) => k.to_string(),
        _ => return Err(bad("kind")),
    };
    let key_value = m.get("key").unwrap_or(&Value::Null);
    let key = if kind == "gtin" {
        match key_value.as_str() {
            Some(k) if k.len() == 13 && k.bytes().all(|b| b.is_ascii_digit()) => k.to_string(),
            _ => return Err(bad("key")),
        }
    } else {
        input::text(key_value, "key", NAME_MAX)?
    };
    Ok((kind, key))
}

/// `POST /pc/api/model-keys` `{kind, key, model_id, rebind}` → `{model_id, saved_keys}` + `model_bound`(폰·묶음
/// 없이).
pub async fn add_model_key(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    let (kind, key) = key_in(m)?;
    let model_id = model_id_of(m.get("model_id"))?;
    let rebind = input::flag(m.get("rebind"), "rebind")?;
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let v = st
        .db
        .write(move |tx| {
            if !model_exists(tx, model_id)? {
                return Err(bad("model_id"));
            }
            let before: Option<i64> = tx
                .query_row(
                    "SELECT model_id FROM model_keys WHERE kind = ?1 AND key = ?2 AND deleted = 0",
                    params![kind, key],
                    |r| r.get(0),
                )
                .optional()?;
            let keys = vec![(kind, key)];
            bind_keys(tx, &keys, model_id, rebind, &actor, now)?;
            if let Some((_, gtin)) = keys.first().filter(|(kind, _)| kind == "gtin") {
                take_back(tx, &mut Finder::new(now), (gtin, None), model_id, &actor, now)?;
            }
            let saved = keys_json(&keys);
            record(
                tx,
                MODEL_BOUND,
                &actor,
                None,
                None,
                None,
                None,
                &json!({ "before": before, "after": model_id, "keys": saved }),
                now,
            )?;
            Ok(json!({ "model_id": model_id, "saved_keys": saved }))
        })
        .await?;
    Ok(Out(v))
}

/// `POST /pc/api/model-keys/forget` `{kind, key}` → `{model_id, forgot_keys}`(`model_id`는 붙어 있던 모델) + `model_bound`
/// (`after`가 `null`, 폰·묶음 없이). 잘못 기억한 바코드나 글을 잊어요: 다른 모델로 옮기는 것만으로는 다음 폰에서 또 틀리고, 잊으면 다시
/// 물어요. `kind`가 `text`면 `key`는 받은 글이어도 돼요. 기억하고 있지 않으면 404.
pub async fn forget_model_key(
    g: Result<OfficeWrite, ApiError>,
    State(st): State<St>,
    body: Body,
) -> ApiResult {
    let (g, body) = pass(g, body).await?;
    let v = ApiJson::read(body).await?;
    let m = input::obj(&v)?;
    let key = if m.get("kind").and_then(Value::as_str) == Some(TEXT) {
        let text = input::text(m.get("key").unwrap_or(&Value::Null), "key", NAME_TEXT_MAX)?;
        let key = names::key_of(&text).ok_or_else(|| bad("key"))?;
        (TEXT.to_string(), key)
    } else {
        key_in(m)?
    };
    let now = st.clock.now_ms();
    let actor = g.s.actor();
    let v = st
        .db
        .write(move |tx| {
            let bound = bound_to(tx, &key.0, &key.1)?;
            let (before, _, _) = bound.ok_or_else(|| ApiError::of(Code::NotFound))?;
            let key = [key];
            forget_keys(tx, &mut Finder::new(now), &key, &actor, now)?;
            let forgot = keys_json(&key);
            record(
                tx,
                MODEL_BOUND,
                &actor,
                None,
                None,
                None,
                None,
                &json!({ "before": before, "after": null, "keys": forgot }),
                now,
            )?;
            Ok(json!({ "model_id": before, "forgot_keys": forgot }))
        })
        .await?;
    Ok(Out(v))
}

/// 모델 하나의 (모델명, 색상).
fn model_names_of(conn: &Connection, model_id: Option<i64>) -> rusqlite::Result<(Value, Value)> {
    let Some(id) = model_id else {
        return Ok((Value::Null, Value::Null));
    };
    let found: Option<(String, String)> = conn
        .query_row(
            "SELECT n.model_name, m.colour FROM models m
             JOIN model_names n ON n.model_name_id = m.model_name_id WHERE m.model_id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    Ok(match found {
        Some((name, colour)) => (json!(name), json!(colour)),
        None => (Value::Null, Value::Null),
    })
}

fn place_name(conn: &Connection, place_id: Option<i64>) -> rusqlite::Result<Value> {
    let Some(id) = place_id else {
        return Ok(Value::Null);
    };
    let name: Option<String> = conn
        .query_row("SELECT name FROM places WHERE place_id = ?1", [id], |r| {
            r.get(0)
        })
        .optional()?;
    Ok(json!(name))
}

/// `GET /pc/api/observations`: 관찰 기록 최근 200개, 최근 것부터. `have`는 그 폰의 **지금** 이름·상태·위치예요
/// (폰이 없으면 기록의 값).
pub async fn observations(_g: OfficeGet, State(st): State<St>) -> ApiResult {
    let items = st.db.read(|c| Ok(observation_items(c)?)).await?;
    Ok(Out(json!({ "items": items })))
}

fn observation_items(conn: &Connection) -> rusqlite::Result<Vec<Value>> {
    type Row = (
        i64,
        i64,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<i64>,
        Option<String>,
    );
    let rows: Vec<Row> = {
        let mut stmt = conn.prepare(
            "SELECT event_id, at, batch_id, actor_display, actor_name, place_id, data FROM events
             WHERE kind = ?1 ORDER BY at DESC, event_id DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(
            params![OBS_SAME_NUMBER_OTHER_MODEL, OBSERVATIONS_MAX],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            },
        )?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    let mut items = Vec::with_capacity(rows.len());
    for (event_id, at, batch_id, display, actor_name, place_id, data) in rows {
        let data: Value = data
            .and_then(|d| serde_json::from_str(&d).ok())
            .unwrap_or(Value::Null);
        let have = &data["have"];
        let unit_id = have["unit_id"].as_i64();
        let now: Option<(Option<i64>, String, i64)> = match unit_id {
            Some(id) => conn
                .query_row(
                    "SELECT model_id, state, place_id FROM units WHERE unit_id = ?1",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?,
            None => None,
        };
        let (have_model, have_state, have_place) = match now {
            Some((model, state, place)) => (model, json!(state), Some(place)),
            None => (
                have["model_id"].as_i64(),
                have["state"].clone(),
                have["place_id"].as_i64(),
            ),
        };
        let (have_name, have_colour) = model_names_of(conn, have_model)?;
        let incoming = &data["incoming"];
        let incoming_model = incoming["model_id"].as_i64();
        let (in_name, in_colour) = model_names_of(conn, incoming_model)?;
        items.push(json!({
            "event_id": event_id,
            "at": at,
            "via": data["via"],
            "batch_id": batch_id,
            "brand": data["brand"],
            "number": data["number"],
            "have": {
                "unit_id": unit_id,
                "model_id": have_model,
                "model_name": have_name,
                "colour": have_colour,
                "state": have_state,
                "place_name": place_name(conn, have_place)?,
            },
            "incoming": {
                "model_id": incoming_model,
                "model_name": in_name,
                "colour": in_colour,
                "matched_kind": incoming["matched_kind"],
                "keys": incoming["keys"],
            },
            "actor": display.or(actor_name),
            "place_name": place_name(conn, place_id)?,
        }));
    }
    Ok(items)
}
