//! 앱 열쇠와 대기표(약속 4-1, 설계 4-2·4-3): 만들기(글은 돌려주고 DB에는 SHA-256만), 끝내기, 열쇠로 들어온
//! 요청 읽기(`Key` 추출기)와 '마지막으로 쓴 때' 고치기, 역할 보기.
//! `Key`·`Person`에는 열쇠 글을 넣지 않아요(그래서 `Debug`를 만들어도 비밀이 새지 않아요).

use crate::db::settings::SettingsCache;
use crate::error::{ApiError, Code};
use crate::events::{Actor, Role};
use crate::ids;
use crate::limits::{
    BATCH_REGISTER_MS, KEY_BATCH_MS, KEY_DEVICE_IDLE_MS, TOUCH_EVERY_MS, WAIT_TICKET_MS,
};
use crate::St;
use axum::extract::FromRequestParts;
use axum::http::header::AUTHORIZATION;
use axum::http::request::Parts;
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::Value;

/// 앱 열쇠의 앞머리(약속 4-1).
const KEY_PREFIX: &str = "gp1_";
/// 대기표의 앞머리(약속 4-1).
const WAIT_PREFIX: &str = "gw1_";
/// 묶음 열쇠의 24시간이 지났을 때 401에 쓰는 글(약속 1-10).
const BATCH_EXPIRED: &str = "입고를 시작한 지 24시간이 지났어요. 다시 로그인해 주세요";
/// 앱이 요청에 보낸 앱 버전을 기기마다 적어 두는 `local_kv` 열쇠의 앞머리(뒤에 기기 번호, 점검 MFLOWADMIN-6).
/// 값은 판 글(JSON 글)이고 `updated_at`은 그 판을 처음 본 때예요(판이 바뀔 때만 적어요). 표 판은 그대로예요.
const APP_SEEN_PREFIX: &str = "app_seen.";
/// 앱 버전 머리글(약속 1-1, `http::gate`가 최소 버전을 보는 그 머리글).
const APP_VERSION_HEADER: &str = "x-gp-app-version";

/// 열쇠의 사람(입구 `login`이 준 명단의 이름·세대 값·소속·시험 계정). 소속이 없으면 `home_store`가 `None`이에요.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Person {
    pub name: String,
    pub gen: String,
    pub home_store: Option<String>,
    pub test: bool,
}

/// 앱 열쇠의 범위: 기기 열쇠(내 폰, 공용 폰의 사람 없는 열쇠) 또는 공용 폰의 묶음 하나.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scope {
    Device,
    Batch,
}

impl Scope {
    /// `sessions.scope`와 `me`의 `session.scope` 글.
    pub fn as_str(self) -> &'static str {
        match self {
            Scope::Device => "device",
            Scope::Batch => "batch",
        }
    }

    fn parse(text: &str) -> Option<Scope> {
        match text {
            "device" => Some(Scope::Device),
            "batch" => Some(Scope::Batch),
            _ => None,
        }
    }
}

/// 요청에 든 살아 있는 앱 열쇠(그 기기는 승인된 앱 기기예요). 공용 폰의 사람 없는 열쇠면 `person`이 `None`이에요.
#[derive(Clone, Debug)]
pub struct Key {
    pub session_id: i64,
    pub scope: Scope,
    pub device_id: i64,
    /// 그 기기가 지금 공용 폰인지.
    pub shared: bool,
    pub person: Option<Person>,
    /// 묶음 열쇠의 묶음 번호. 기기 열쇠는 `None`이에요.
    pub batch_id: Option<String>,
    pub created_at: i64,
    pub expires_at: i64,
}

impl Key {
    /// 사람이 필요한 일: 사람 없는 열쇠면 403 `need_person`.
    pub fn person(&self) -> Result<&Person, ApiError> {
        self.person
            .as_ref()
            .ok_or_else(|| ApiError::of(Code::NeedPerson))
    }

    /// 묶음 열쇠로 새로 등록할 수 있는 끝(준 때 + 2시간). 기기 열쇠는 `None`이에요.
    pub fn register_until_at(&self) -> Option<i64> {
        match self.scope {
            Scope::Batch => Some(self.created_at + BATCH_REGISTER_MS),
            Scope::Device => None,
        }
    }

    /// 기록의 '누가'(이름·세대 값·지금 역할·표시 이름·폰). 사람 없는 열쇠면 403 `need_person`.
    pub fn actor(&self, settings: &SettingsCache, display: &str) -> Result<Actor, ApiError> {
        let person = self.person()?;
        Ok(Actor {
            name: Some(person.name.clone()),
            gen: Some(person.gen.clone()),
            role: role_of(settings, &person.name),
            display: Some(display.to_string()),
            device_id: Some(self.device_id),
        })
    }
}

/// `Authorization: Bearer gp1_…`의 SHA-256으로 열쇠를 찾아요. 없거나 끝났거나 기한이 지났거나 그 기기가
/// 승인된 것이 아니면 401 `unauthorized`. 기기 열쇠는 마지막으로 쓴 때에서 1시간이 지났고 쓰기 멈춤이
/// 아니면 짧은 쓰기 하나로 '마지막으로 쓴 때'·기한·기기를 마지막으로 본 때를 고쳐요(약속 1-10의 '읽는
/// 요청이 곁들여 하는 쓰기'. 실패해도 로그 한 줄만 쓰고 요청은 그대로 가요). 요청의 앱 버전(판 꼴일 때)이
/// 그 기기에 적어 둔 판과 다르면 같은 쓰기로 적어요([설정]의 폰 앱 판, 점검 MFLOWADMIN-6).
impl FromRequestParts<St> for Key {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, st: &St) -> Result<Key, ApiError> {
        let hash = bearer_hash(parts).ok_or_else(unauthorized)?;
        let version = header_version(parts);
        let now = st.clock.now_ms();
        let (found, seen) = st
            .db
            .read(move |c| {
                let found = lookup(c, &hash, now)?;
                let seen = seen_app_version(c, found.key.device_id)?;
                Ok((found, seen))
            })
            .await?;
        let mut key = found.key;
        let due = key.scope == Scope::Device && now - found.last_used_at >= TOUCH_EVERY_MS;
        let new_version = version.filter(|v| seen.as_ref().map(|(s, _)| s) != Some(v));
        if (due || new_version.is_some()) && st.mode.write_stop().is_none() {
            let (session_id, device_id) = (key.session_id, key.device_id);
            match st
                .db
                .write(move |tx| {
                    if due {
                        touch(tx, session_id, device_id, now)?;
                    }
                    if let Some(v) = &new_version {
                        remember_app_version(tx, device_id, v, now)?;
                    }
                    Ok(())
                })
                .await
            {
                Ok(()) if due => key.expires_at = now + KEY_DEVICE_IDLE_MS,
                Ok(()) => {}
                Err(e) => st.log.line(
                    "key_touch",
                    &[
                        ("session_id", session_id.to_string()),
                        ("result", e.code.to_string()),
                    ],
                ),
            }
        }
        Ok(key)
    }
}

/// 찾은 열쇠와 그 열쇠를 마지막으로 쓴 때.
pub(crate) struct Found {
    pub key: Key,
    pub last_used_at: i64,
}

/// `sessions` 한 줄과 그 기기의 상태.
struct Row {
    session_id: i64,
    scope: String,
    device_id: i64,
    shared: bool,
    name: Option<String>,
    gen: Option<String>,
    home_store: Option<String>,
    test: bool,
    batch_id: Option<String>,
    created_at: i64,
    last_used_at: i64,
    expires_at: i64,
    ended: bool,
    device_state: String,
}

/// 열쇠 글의 해시로 살아 있는 앱 열쇠를 찾아요. 추출기와, 로그인이 방금 준 열쇠의 `me`가 같이 써요.
/// 묶음 열쇠의 기한이 지났으면 401의 글에 그 까닭을 적어요.
pub(crate) fn lookup(conn: &Connection, hash: &str, now_ms: i64) -> Result<Found, ApiError> {
    let row = conn
        .query_row(
            "SELECT s.session_id, s.scope, s.device_id, d.shared, s.name, s.gen, s.home_store,
                    s.test, s.batch_id, s.created_at, s.last_used_at, s.expires_at,
                    s.ended_at IS NOT NULL, d.state
             FROM sessions s JOIN devices d ON d.device_id = s.device_id
             WHERE s.token_hash = ?1 AND s.kind = 'key' AND s.scope IN ('device', 'batch')
               AND d.kind = 'app'",
            [hash],
            |r| {
                Ok(Row {
                    session_id: r.get(0)?,
                    scope: r.get(1)?,
                    device_id: r.get(2)?,
                    shared: r.get(3)?,
                    name: r.get(4)?,
                    gen: r.get(5)?,
                    home_store: r.get(6)?,
                    test: r.get(7)?,
                    batch_id: r.get(8)?,
                    created_at: r.get(9)?,
                    last_used_at: r.get(10)?,
                    expires_at: r.get(11)?,
                    ended: r.get(12)?,
                    device_state: r.get(13)?,
                })
            },
        )
        .optional()?;
    let Some(row) = row else {
        return Err(unauthorized());
    };
    let scope = Scope::parse(&row.scope).ok_or_else(unauthorized)?;
    if row.ended || row.device_state != "approved" {
        return Err(unauthorized());
    }
    if row.expires_at <= now_ms {
        return Err(match scope {
            Scope::Batch => unauthorized().msg(BATCH_EXPIRED),
            Scope::Device => unauthorized(),
        });
    }
    let person = match (row.name, row.gen) {
        (Some(name), Some(gen)) => Some(Person {
            name,
            gen,
            home_store: row.home_store,
            test: row.test,
        }),
        (None, _) => None,
        // 사람 열쇠인데 세대 값이 없으면 망가진 줄이에요. 다시 로그인하게 해요.
        (Some(_), None) => return Err(unauthorized()),
    };
    Ok(Found {
        key: Key {
            session_id: row.session_id,
            scope,
            device_id: row.device_id,
            shared: row.shared,
            person,
            batch_id: row.batch_id,
            created_at: row.created_at,
            expires_at: row.expires_at,
        },
        last_used_at: row.last_used_at,
    })
}

/// 열쇠를 쓴 때·기한과 그 기기를 마지막으로 본 때를 고쳐요(끝난 열쇠는 되살리지 않아요).
fn touch(tx: &Transaction, session_id: i64, device_id: i64, now_ms: i64) -> rusqlite::Result<()> {
    tx.execute(
        "UPDATE sessions SET last_used_at = ?1, expires_at = ?2
         WHERE session_id = ?3 AND ended_at IS NULL",
        params![now_ms, now_ms + KEY_DEVICE_IDLE_MS, session_id],
    )?;
    tx.execute(
        "UPDATE devices SET last_seen_at = ?1 WHERE device_id = ?2",
        params![now_ms, device_id],
    )?;
    Ok(())
}

/// 요청의 앱 버전 머리글이 판 꼴(`a.b.c`)이면 그 판(숫자를 다시 쓴 글), 아니면 `None`이에요.
fn header_version(parts: &Parts) -> Option<String> {
    let text = parts.headers.get(APP_VERSION_HEADER)?.to_str().ok()?;
    let (major, minor, patch) = ids::version_triplet(text)?;
    Some(format!("{major}.{minor}.{patch}"))
}

/// 그 기기의 앱이 요청에 보낸 마지막 앱 버전과 그 판을 처음 본 때(점검 MFLOWADMIN-6). 없거나 모양이 틀리면 `None`.
pub(crate) fn seen_app_version(
    conn: &Connection,
    device_id: i64,
) -> rusqlite::Result<Option<(String, i64)>> {
    let row: Option<(String, i64)> = conn
        .query_row(
            "SELECT value, updated_at FROM local_kv WHERE key = ?1",
            [format!("{APP_SEEN_PREFIX}{device_id}")],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    Ok(
        row.and_then(|(text, at)| match serde_json::from_str(&text) {
            Ok(Value::String(version)) => Some((version, at)),
            _ => None,
        }),
    )
}

/// 그 기기의 앱 버전을 적어요(`local_kv`, 바뀜 번호 없음·10분 백업에 들지 않음).
fn remember_app_version(
    tx: &Transaction,
    device_id: i64,
    version: &str,
    now_ms: i64,
) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO local_kv(key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![
            format!("{APP_SEEN_PREFIX}{device_id}"),
            Value::from(version).to_string(),
            now_ms
        ],
    )?;
    Ok(())
}

/// `Authorization: Bearer gp1_…`의 열쇠 글을 SHA-256으로 바꿔요. 다른 꼴(대기표 `gw1_…` 포함)이면 `None`이에요.
fn bearer_hash(parts: &Parts) -> Option<String> {
    let value = parts.headers.get(AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = value.split_once(' ')?;
    let token = token.trim();
    (scheme.eq_ignore_ascii_case("bearer") && token.starts_with(KEY_PREFIX))
        .then(|| ids::sha256_hex(token.as_bytes()))
}

fn unauthorized() -> ApiError {
    ApiError::of(Code::Unauthorized)
}

/// 새 열쇠를 넣어요: 글 `gp1_…`을 돌려주고 DB에는 해시만 둬요. 기한은 기기 열쇠가 지금 + 60일(쓸 때마다
/// 늘어나요), 묶음 열쇠가 지금 + 24시간이에요. `person`이 `None`이면 사람 없는 열쇠예요.
pub fn issue(
    tx: &Transaction,
    device_id: i64,
    scope: Scope,
    person: Option<&Person>,
    batch_id: Option<&str>,
    now_ms: i64,
) -> rusqlite::Result<String> {
    let token = ids::new_token(KEY_PREFIX);
    let lifetime = match scope {
        Scope::Device => KEY_DEVICE_IDLE_MS,
        Scope::Batch => KEY_BATCH_MS,
    };
    insert(
        tx,
        &NewSession {
            token: &token,
            kind: "key",
            scope,
            device_id,
            person,
            batch_id,
            now_ms,
            expires_at: now_ms + lifetime,
        },
    )?;
    Ok(token)
}

/// 새 대기표를 넣어요: 글 `gw1_…`을 돌려주고 DB에는 해시만 둬요. 기한은 지금 + 24시간이에요.
pub fn issue_wait(
    tx: &Transaction,
    device_id: i64,
    person: &Person,
    now_ms: i64,
) -> rusqlite::Result<String> {
    let ticket = ids::new_token(WAIT_PREFIX);
    insert(
        tx,
        &NewSession {
            token: &ticket,
            kind: "wait",
            scope: Scope::Device,
            device_id,
            person: Some(person),
            batch_id: None,
            now_ms,
            expires_at: now_ms + WAIT_TICKET_MS,
        },
    )?;
    Ok(ticket)
}

/// `sessions`에 넣을 한 줄. `token`은 해시로만 들어가요.
struct NewSession<'a> {
    token: &'a str,
    kind: &'a str,
    scope: Scope,
    device_id: i64,
    person: Option<&'a Person>,
    batch_id: Option<&'a str>,
    now_ms: i64,
    expires_at: i64,
}

fn insert(tx: &Transaction, s: &NewSession) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO sessions(token_hash, kind, scope, device_id, name, gen, home_store, test,
             batch_id, created_at, last_used_at, expires_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10, ?11)",
        params![
            ids::sha256_hex(s.token.as_bytes()),
            s.kind,
            s.scope.as_str(),
            s.device_id,
            s.person.map(|p| p.name.as_str()),
            s.person.map(|p| p.gen.as_str()),
            s.person.and_then(|p| p.home_store.as_deref()),
            s.person.is_some_and(|p| p.test),
            s.batch_id,
            s.now_ms,
            s.expires_at,
        ],
    )?;
    Ok(())
}

/// 열쇠·대기표 하나를 끝내요(이미 끝난 것은 그대로).
pub fn end(tx: &Transaction, session_id: i64, why: &str, now_ms: i64) -> rusqlite::Result<()> {
    tx.execute(
        "UPDATE sessions SET ended_at = ?1, ended_why = ?2
         WHERE session_id = ?3 AND ended_at IS NULL",
        params![now_ms, why, session_id],
    )?;
    Ok(())
}

/// 그 기기의 살아 있는 열쇠·대기표를 모두 끝내고 그 수를 돌려줘요.
pub fn end_for_device(
    tx: &Transaction,
    device_id: i64,
    why: &str,
    now_ms: i64,
) -> rusqlite::Result<usize> {
    tx.execute(
        "UPDATE sessions SET ended_at = ?1, ended_why = ?2
         WHERE device_id = ?3 AND ended_at IS NULL",
        params![now_ms, why, device_id],
    )
}

/// 그 이름의 살아 있는 열쇠(`device`·`batch`·`pc`)와 대기표를 모두 끝내고 그 수를 돌려줘요.
pub fn end_for_name(
    tx: &Transaction,
    name: &str,
    why: &str,
    now_ms: i64,
) -> rusqlite::Result<usize> {
    tx.execute(
        "UPDATE sessions SET ended_at = ?1, ended_why = ?2
         WHERE name = ?3 AND ended_at IS NULL",
        params![now_ms, why, name],
    )
}

/// 그 기기의 살아 있는 대기표를 끝내요.
pub(crate) fn end_waits(
    tx: &Transaction,
    device_id: i64,
    why: &str,
    now_ms: i64,
) -> rusqlite::Result<usize> {
    tx.execute(
        "UPDATE sessions SET ended_at = ?1, ended_why = ?2
         WHERE device_id = ?3 AND kind = 'wait' AND ended_at IS NULL",
        params![now_ms, why, device_id],
    )
}

/// 그 기기의 살아 있는 기기 열쇠를 끝내요. `person_less`면 사람 없는 열쇠만(공용 폰)이에요.
pub(crate) fn end_device_keys(
    tx: &Transaction,
    device_id: i64,
    person_less: bool,
    why: &str,
    now_ms: i64,
) -> rusqlite::Result<usize> {
    tx.execute(
        "UPDATE sessions SET ended_at = ?1, ended_why = ?2
         WHERE device_id = ?3 AND kind = 'key' AND scope = 'device' AND ended_at IS NULL
           AND (?4 = 0 OR name IS NULL)",
        params![now_ms, why, device_id, person_less],
    )
}

/// 그 기기·그 묶음의 살아 있는 묶음 열쇠를 끝내요.
pub(crate) fn end_batch_keys(
    tx: &Transaction,
    device_id: i64,
    batch_id: &str,
    why: &str,
    now_ms: i64,
) -> rusqlite::Result<usize> {
    tx.execute(
        "UPDATE sessions SET ended_at = ?1, ended_why = ?2
         WHERE device_id = ?3 AND kind = 'key' AND scope = 'batch' AND batch_id = ?4
           AND ended_at IS NULL",
        params![now_ms, why, device_id, batch_id],
    )
}

/// 그 기기의 살아 있는 기기 열쇠를 사람 없는 열쇠로 바꿔요(공용 폰으로 바꿀 때).
pub(crate) fn forget_person(tx: &Transaction, device_id: i64) -> rusqlite::Result<usize> {
    tx.execute(
        "UPDATE sessions SET name = NULL, gen = NULL, home_store = NULL, test = 0
         WHERE device_id = ?1 AND kind = 'key' AND scope = 'device' AND ended_at IS NULL",
        [device_id],
    )
}

/// 앱 사람의 역할: 설정 `office_names`에 있으면 `Office`, 아니면 `Staff`. 열쇠에 저장하지 않고 그때그때 봐요.
pub fn role_of(settings: &SettingsCache, name: &str) -> Role {
    if settings.office_names().iter().any(|n| n == name) {
        Role::Office
    } else {
        Role::Staff
    }
}
