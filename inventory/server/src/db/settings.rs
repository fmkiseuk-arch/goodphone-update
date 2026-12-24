//! 설정(`settings` 표. 값은 JSON 글)과 그 메모리 사본. 판 번호를 새로 만드는 길도 여기 하나예요.

use super::Db;
use crate::error::{ApiError, Code};
use crate::{ids, St};
use rusqlite::types::Type;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::{json, Value};
use std::sync::{Arc, PoisonError, RwLock};

const EPOCH: &str = "epoch";
const RECEIPT_KEY: &str = "receipt_key";
const CARRIERS: &str = "carriers";
const PAYMENT_METHODS: &str = "payment_methods";
const OFFICE_NAMES: &str = "office_names";
const MIN_APP_VERSION: &str = "min_app_version";
const DOOR_URL: &str = "door_url";
const DOOR_KEY: &str = "door_key";
const PUBLIC_URL: &str = "public_url";
/// 관리자 화면 30분 자동 로그아웃(참·거짓). 처음 아홉 줄에는 없고, 없으면 켜짐이에요(사장님 요청: 켜기/끄기).
const ADMIN_IDLE_LOGOUT: &str = "admin_idle_logout";
/// 개통실·직원 PC 자동 로그아웃(참·거짓). 없으면 꺼짐이에요(사장님 요청 2026-12-19: 로그인 그대로가 기본).
const OFFICE_STAFF_IDLE_LOGOUT: &str = "office_staff_idle_logout";
/// 자동 로그아웃까지 손대지 않는 시간(분, 관리자·개통실·직원 같이). 없으면 30분이에요.
const IDLE_LOGOUT_MINUTES: &str = "idle_logout_minutes";
/// 폰 앱이 최근 앱 목록에서 화면을 가릴지(참·거짓, `hello`로 폰에 가요). 없으면 꺼짐이에요(사장님 요청 2026-12-19).
const APP_HIDE_RECENTS: &str = "app_hide_recents";
/// 고를 수 있는 자동 로그아웃 시간(분). PC 세션은 12시간이면 끝나서 8시간까지예요.
pub const IDLE_MINUTES: [u64; 7] = [10, 20, 30, 60, 120, 240, 480];
/// 자동 로그아웃 시간의 처음 값(분).
pub const IDLE_MINUTES_DEFAULT: u64 = 30;

/// 새 DB의 처음 설정 아홉 줄(표 버전 1을 만들 때 트리거가 있는 상태에서 넣어요).
pub(super) fn insert_first_values(tx: &Transaction) -> rusqlite::Result<()> {
    let first = [
        (EPOCH, Value::from(ids::new_hex32())),
        (
            RECEIPT_KEY,
            Value::from(ids::hex(&ids::random_bytes::<32>())),
        ),
        (CARRIERS, json!(["SKT", "KT", "LG U+", "자급제"])),
        (PAYMENT_METHODS, json!(["여신"])),
        (OFFICE_NAMES, json!([])),
        (MIN_APP_VERSION, json!("0.1.0")),
        (DOOR_URL, Value::Null),
        (DOOR_KEY, Value::Null),
        (PUBLIC_URL, Value::Null),
    ];
    for (key, value) in &first {
        set_json(tx, key, value)?;
    }
    Ok(())
}

/// 설정 하나를 JSON으로 읽어요. 없는 키면 `None`이에요.
pub fn get_json(conn: &Connection, key: &str) -> rusqlite::Result<Option<Value>> {
    let text: Option<String> = conn
        .query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| {
            r.get(0)
        })
        .optional()?;
    text.map(|text| {
        serde_json::from_str(&text)
            .map_err(|e| rusqlite::Error::FromSqlConversionFailure(0, Type::Text, Box::new(e)))
    })
    .transpose()
}

/// 설정 하나를 써요(있으면 덮어써요. 줄을 지우지 않아요).
pub fn set_json(tx: &Transaction, key: &str, v: &Value) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO settings(key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, v.to_string()],
    )?;
    Ok(())
}

/// 새 DB 판 번호를 `settings.epoch`에 쓰고, 같은 트랜잭션에서 아직 열린 `pc` 범위 열쇠를 모두
/// 끝내고(약속 4-3) 그날 접수번호를 건너뛰어요(`slip::store::skip_seq`). 판 번호를 새로 만드는 길은 이 함수 하나예요.
pub fn new_epoch(tx: &Transaction, now_ms: i64) -> rusqlite::Result<String> {
    let epoch = ids::new_hex32();
    set_json(tx, EPOCH, &Value::from(epoch.as_str()))?;
    tx.execute(
        "UPDATE sessions SET ended_at = ?1, ended_why = 'epoch'
         WHERE scope = 'pc' AND ended_at IS NULL",
        [now_ms],
    )?;
    crate::slip::store::skip_seq(tx, now_ms)?;
    Ok(epoch)
}

/// 판 번호를 새로 만들고(`new_epoch`. 같은 트랜잭션에서 `pc` 범위 열쇠도 끝나요) 끝난 뒤 사본을 다시
/// 읽어요. 새 판 번호를 돌려줘요. '재고 서버 아님'에서 나올 때와 계획 3의 되살리기·되돌리기가 불러요.
pub async fn rotate_epoch(st: &St) -> Result<String, ApiError> {
    let now_ms = st.clock.now_ms();
    let epoch = st.db.write(move |tx| Ok(new_epoch(tx, now_ms)?)).await?;
    st.settings.reload(&st.db).await?;
    Ok(epoch)
}

/// 설정의 메모리 사본. 설정을 쓴 트랜잭션이 끝난 뒤 꼭 다시 읽어요(`reload`).
/// 비밀(영수증 열쇠·공유 키)이 들어 있어서 `Debug`를 만들지 않아요.
pub struct SettingsCache {
    values: RwLock<Values>,
}

struct Values {
    epoch: String,
    receipt_key: [u8; 32],
    carriers: Vec<String>,
    payment_methods: Vec<String>,
    office_names: Vec<String>,
    min_app_version: (u32, u32, u32),
    min_app_version_text: String,
    door_url: Option<String>,
    door_key: Option<String>,
    public_url: Option<String>,
    admin_idle_logout: bool,
    office_staff_idle_logout: bool,
    idle_logout_minutes: u64,
    app_hide_recents: bool,
}

impl SettingsCache {
    /// 켤 때 읽어요(런타임 밖이라 `read_sync`).
    pub fn load(db: &Db) -> Result<Arc<SettingsCache>, ApiError> {
        let values = db.read_sync(read_values)?;
        Ok(Arc::new(SettingsCache {
            values: RwLock::new(values),
        }))
    }

    /// 다시 읽어요. 실패하면 사본은 그대로예요.
    pub async fn reload(&self, db: &Db) -> Result<(), ApiError> {
        let values = db.read(read_values).await?;
        self.replace(values);
        Ok(())
    }

    /// `reload`의 동기 판(켤 때와 런타임 밖의 시험만).
    pub fn reload_sync(&self, db: &Db) -> Result<(), ApiError> {
        let values = db.read_sync(read_values)?;
        self.replace(values);
        Ok(())
    }

    pub fn epoch(&self) -> String {
        self.get(|v| v.epoch.clone())
    }

    pub fn min_app_version(&self) -> (u32, u32, u32) {
        self.get(|v| v.min_app_version)
    }

    pub fn min_app_version_text(&self) -> String {
        self.get(|v| v.min_app_version_text.clone())
    }

    pub fn carriers(&self) -> Vec<String> {
        self.get(|v| v.carriers.clone())
    }

    pub fn payment_methods(&self) -> Vec<String> {
        self.get(|v| v.payment_methods.clone())
    }

    pub fn office_names(&self) -> Vec<String> {
        self.get(|v| v.office_names.clone())
    }

    pub fn door_url(&self) -> Option<String> {
        self.get(|v| v.door_url.clone())
    }

    pub fn door_key(&self) -> Option<String> {
        self.get(|v| v.door_key.clone())
    }

    pub fn public_url(&self) -> Option<String> {
        self.get(|v| v.public_url.clone())
    }

    /// 관리자 화면을 30분 손대지 않으면 저절로 로그아웃할지(없으면 켜짐).
    pub fn admin_idle_logout(&self) -> bool {
        self.get(|v| v.admin_idle_logout)
    }

    /// 개통실·직원 PC를 손대지 않으면 저절로 로그아웃할지(없으면 꺼짐).
    pub fn office_staff_idle_logout(&self) -> bool {
        self.get(|v| v.office_staff_idle_logout)
    }

    /// 자동 로그아웃까지 손대지 않는 시간(분, `IDLE_MINUTES` 중 하나).
    pub fn idle_logout_minutes(&self) -> u64 {
        self.get(|v| v.idle_logout_minutes)
    }

    /// 폰 앱이 최근 앱 목록에서 화면을 가릴지(없으면 꺼짐).
    pub fn app_hide_recents(&self) -> bool {
        self.get(|v| v.app_hide_recents)
    }

    pub fn receipt_key(&self) -> [u8; 32] {
        self.get(|v| v.receipt_key)
    }

    fn replace(&self, values: Values) {
        *self.values.write().unwrap_or_else(PoisonError::into_inner) = values;
    }

    fn get<T>(&self, f: impl FnOnce(&Values) -> T) -> T {
        f(&self.values.read().unwrap_or_else(PoisonError::into_inner))
    }
}

/// 설정을 모두 읽어요. 하나라도 없거나 모양이 틀리면(서버가 쓴 값이 아니에요) `internal`이에요.
fn read_values(conn: &Connection) -> Result<Values, ApiError> {
    let min_app_version_text = text(conn, MIN_APP_VERSION)?;
    let min_app_version = ids::version_triplet(&min_app_version_text).ok_or_else(broken)?;
    let receipt_key = ids::unhex(&text(conn, RECEIPT_KEY)?)
        .and_then(|bytes| <[u8; 32]>::try_from(bytes).ok())
        .ok_or_else(broken)?;
    Ok(Values {
        epoch: text(conn, EPOCH)?,
        receipt_key,
        carriers: text_list(conn, CARRIERS)?,
        payment_methods: text_list(conn, PAYMENT_METHODS)?,
        office_names: text_list(conn, OFFICE_NAMES)?,
        min_app_version,
        min_app_version_text,
        door_url: optional_text(conn, DOOR_URL)?,
        door_key: optional_text(conn, DOOR_KEY)?,
        public_url: optional_text(conn, PUBLIC_URL)?,
        admin_idle_logout: optional_bool(conn, ADMIN_IDLE_LOGOUT, true)?,
        office_staff_idle_logout: optional_bool(conn, OFFICE_STAFF_IDLE_LOGOUT, false)?,
        idle_logout_minutes: idle_minutes(conn)?,
        app_hide_recents: optional_bool(conn, APP_HIDE_RECENTS, false)?,
    })
}

fn stored(conn: &Connection, key: &str) -> Result<Value, ApiError> {
    get_json(conn, key)?.ok_or_else(broken)
}

fn text(conn: &Connection, key: &str) -> Result<String, ApiError> {
    match stored(conn, key)? {
        Value::String(s) => Ok(s),
        _ => Err(broken()),
    }
}

fn optional_text(conn: &Connection, key: &str) -> Result<Option<String>, ApiError> {
    match stored(conn, key)? {
        Value::Null => Ok(None),
        Value::String(s) => Ok(Some(s)),
        _ => Err(broken()),
    }
}

/// 없어도 되는 참·거짓 설정: 없으면 `default`, 참·거짓이 아니면 `internal`이에요.
fn optional_bool(conn: &Connection, key: &str, default: bool) -> Result<bool, ApiError> {
    match get_json(conn, key)? {
        None => Ok(default),
        Some(Value::Bool(b)) => Ok(b),
        Some(_) => Err(broken()),
    }
}

/// 자동 로그아웃 시간: 없으면 30분, `IDLE_MINUTES` 밖이면 `internal`이에요.
fn idle_minutes(conn: &Connection) -> Result<u64, ApiError> {
    match get_json(conn, IDLE_LOGOUT_MINUTES)? {
        None => Ok(IDLE_MINUTES_DEFAULT),
        Some(v) => v
            .as_u64()
            .filter(|m| IDLE_MINUTES.contains(m))
            .ok_or_else(broken),
    }
}

/// 지금 DB의 통신사 목록(설정을 들고 다니지 않는 읽기에서 써요. 들고 있으면 `Settings::carriers`).
pub fn carriers_in(conn: &Connection) -> Result<Vec<String>, ApiError> {
    text_list(conn, CARRIERS)
}

fn text_list(conn: &Connection, key: &str) -> Result<Vec<String>, ApiError> {
    let Value::Array(items) = stored(conn, key)? else {
        return Err(broken());
    };
    items
        .into_iter()
        .map(|item| match item {
            Value::String(s) => Ok(s),
            _ => Err(broken()),
        })
        .collect()
}

/// 설정 값이 망가졌어요. 서버 자신의 문제로 답해요.
fn broken() -> ApiError {
    ApiError::of(Code::Internal)
}
