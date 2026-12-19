//! 판매 ① 계획 3D: 상담 자료(`sales/data`)·관리 값(`sales/admin`)을 받아 폰에 두고(인터넷이 없어도 계산하게)
//! 화면에 넘겨요(약속 2-2·2-3). 상담에는 고객 정보가 없어서 로그아웃해도 지우지 않아요.
//!
//! 폰에 두는 곳(앱 저장 폴더):
//! - `sales/ver.json` = `{ base, id, rev }` — 작은 판 파일. 큰 파일을 다 쓴 뒤에 써요.
//! - `sales/snap.json` = `{ base, id, snap }`, `sales/admin.json` = `{ base, rev, values }`.
//! - 큰 파일의 `base`·판이 `ver.json`과 다르거나 지금 서버 주소와 다르면 그 쪽은 없는 것으로 봐요.

use crate::extra::pct;
use crate::http::{shown, Answer, Shown, NOT_JSON_MESSAGE};
use crate::session::AppCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::path::PathBuf;

const VER: &str = "sales/ver.json";
const SNAP: &str = "sales/snap.json";
const ADMIN: &str = "sales/admin.json";
const DATA_PATH: &str = "/api/v1/sales/data";
const ADMIN_PATH: &str = "/api/v1/sales/admin";
const FAV: &str = "sales/fav.json";
/// 그림 하나의 한도(약속 0-2 `SALES_IMG_MAX`).
const IMG_MAX: u64 = 2 * 1024 * 1024;
/// 폰에 두는 그림 수. 넘으면 고친 때가 가장 오래된 것부터 지워요.
const IMG_KEEP: usize = 300;
const FAV_MAX: usize = 100;
const FAV_TEXT_MAX: usize = 40;
const FAV_BYTES_MAX: usize = 64 * 1024;
const BAD_ASK: &str = "물어볼 값이 이상해요";
const BAD_FAV: &str = "즐겨찾기를 저장하지 못했어요";
const LOGIN_FIRST: &str = "로그인해 주세요";

/// 받기 문제 하나. `status == None`은 서버에 닿지 않음(화면의 `salesErrorText`가 읽는 꼴).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct SalesErr {
    pub status: Option<u16>,
    pub code: String,
    pub message: String,
}

impl SalesErr {
    fn new(status: Option<u16>, code: &str, message: &str) -> SalesErr {
        SalesErr { status, code: code.into(), message: message.into() }
    }

    fn of(a: &Answer) -> SalesErr {
        let s = shown(a);
        SalesErr { status: a.status, code: s.code, message: s.message }
    }

    fn not_json(a: &Answer) -> SalesErr {
        SalesErr::new(a.status, "not_json", NOT_JSON_MESSAGE)
    }

    fn to_value(&self) -> Value {
        json!({ "status": self.status, "code": self.code, "message": self.message })
    }
}

#[derive(Serialize, Deserialize, Clone)]
struct Ver {
    base: String,
    id: Option<i64>,
    rev: Option<i64>,
}

#[derive(Serialize, Deserialize)]
struct SnapFile {
    base: String,
    id: i64,
    snap: Value,
}

#[derive(Serialize, Deserialize)]
struct AdminFile {
    base: String,
    rev: i64,
    values: Value,
}

/// 한쪽(자료 또는 관리 값)의 이번 판과 손에 든 값.
#[derive(Default)]
struct Side {
    num: Option<i64>,
    val: Option<Value>,
}

/// 확인 한 번의 결과: 첫 문제, 자료, 관리 값.
struct Synced {
    err: Option<SalesErr>,
    snap: Side,
    admin: Side,
}

/// 200 답에서 `(판, 새 값)`. `same:true`면 `None`. 꼴이 다르면 `not_json`, 200이 아니면 서버 글 그대로.
fn take(a: &Answer, num_key: &str, val_key: &str) -> Result<Option<(i64, Value)>, SalesErr> {
    if !a.ok() {
        return Err(SalesErr::of(a));
    }
    let j = a.json.as_ref().ok_or_else(|| SalesErr::not_json(a))?;
    match (j.get(num_key).and_then(Value::as_i64), j.get("same").and_then(Value::as_bool)) {
        (Some(_), Some(true)) => Ok(None),
        (Some(n), Some(false)) => match j.get(val_key) {
            Some(v @ Value::Object(_)) => Ok(Some((n, v.clone()))),
            _ => Err(SalesErr::not_json(a)),
        },
        _ => Err(SalesErr::not_json(a)),
    }
}

fn with_have(path: &str, have: Option<i64>) -> String {
    match have {
        Some(h) => format!("{path}?have={h}"),
        None => path.to_string(),
    }
}

impl AppCore {
    /// 지금 서버 주소의 판 파일(없거나 깨졌거나 다른 서버 것이면 빈 판).
    fn sales_ver(&self, base: &str) -> Ver {
        match self.store().read::<Ver>(VER) {
            Ok(Some(v)) if v.base == base => v,
            _ => Ver { base: base.to_string(), id: None, rev: None },
        }
    }

    fn stored_snap(&self, base: &str, id: i64) -> Option<Value> {
        match self.store().read::<SnapFile>(SNAP) {
            Ok(Some(f)) if f.base == base && f.id == id => Some(f.snap),
            _ => None,
        }
    }

    fn stored_admin(&self, base: &str, rev: i64) -> Option<Value> {
        match self.store().read::<AdminFile>(ADMIN) {
            Ok(Some(f)) if f.base == base && f.rev == rev => Some(f.values),
            _ => None,
        }
    }

    /// 확인 한 번. `load_*`면 폰의 큰 파일을 먼저 읽어 맞는지 보고(안 맞으면 `have` 없이 물어요), 아니면
    /// 판 파일만 믿어요(화면이 이미 그 판을 가졌을 때).
    fn sales_round(&self, load_snap: bool, load_admin: bool) -> Synced {
        let _g = self.sales_lock();
        let base = self.base();
        let mut file = self.sales_ver(&base);
        let mut snap = Side::default();
        let mut admin = Side::default();
        if load_snap {
            snap.val = file.id.and_then(|id| self.stored_snap(&base, id));
            if snap.val.is_none() {
                file.id = None;
            }
        }
        if load_admin {
            admin.val = file.rev.and_then(|rev| self.stored_admin(&base, rev));
            if admin.val.is_none() {
                file.rev = None;
            }
        }
        snap.num = file.id;
        admin.num = file.rev;
        let Some(key) = self.any_key() else {
            return Synced { err: Some(SalesErr::new(Some(401), "unauthorized", LOGIN_FIRST)), snap, admin };
        };
        let mut err: Option<SalesErr> = None;
        let mut wrote = false;

        let a = self.get_big(&with_have(DATA_PATH, file.id), Some(&key));
        let unreachable = a.status.is_none();
        match take(&a, "id", "snap") {
            Ok(Some((id, val))) => {
                if self.store().write(SNAP, &SnapFile { base: base.clone(), id, snap: val.clone() }).is_ok() {
                    file.id = Some(id);
                    wrote = true;
                }
                snap = Side { num: Some(id), val: Some(val) };
            }
            Ok(None) => {}
            Err(e) => err = Some(e),
        }

        // 서버에 닿지 않으면 관리 값은 부르지 않아요(시간 초과를 두 번 기다리지 않게).
        if !unreachable {
            let a = self.get_big(&with_have(ADMIN_PATH, file.rev), Some(&key));
            match take(&a, "rev", "values") {
                Ok(Some((rev, val))) => {
                    if self.store().write(ADMIN, &AdminFile { base: base.clone(), rev, values: val.clone() }).is_ok() {
                        file.rev = Some(rev);
                        wrote = true;
                    }
                    admin = Side { num: Some(rev), val: Some(val) };
                }
                Ok(None) => {}
                Err(e) => {
                    err.get_or_insert(e);
                }
            }
        }

        if wrote {
            let _ = self.store().write(VER, &file);
        }
        Synced { err, snap, admin }
    }

    /// 자료·관리 값을 확인하고 새것이면 폰에 둬요. 문제가 있으면 첫 문제.
    pub fn sales_refresh(&self) -> Option<SalesErr> {
        self.sales_round(false, false).err
    }

    /// 앱을 켤 때 한 번: 받아서 폰에 두기만 해요(상담을 열기 전에 인터넷이 끊겨도 그날 자료가 있게).
    pub fn sales_prefetch(&self) {
        let _ = self.sales_refresh();
    }

    /// 화면의 확인: `{ id, rev, snap?, values?, error }`. `snap`·`values`는 화면이 가진 판(`have_*`)과 다를 때만 넣어요.
    pub fn sales_sync(&self, have_id: Option<i64>, have_rev: Option<i64>) -> Value {
        let ver = self.sales_ver(&self.base());
        let load_snap = have_id.is_none() || have_id != ver.id;
        let load_admin = have_rev.is_none() || have_rev != ver.rev;
        let r = self.sales_round(load_snap, load_admin);
        let mut out = Map::new();
        out.insert("id".into(), json!(r.snap.num));
        out.insert("rev".into(), json!(r.admin.num));
        if let (Some(id), Some(v)) = (r.snap.num, r.snap.val) {
            if Some(id) != have_id {
                out.insert("snap".into(), v);
            }
        }
        if let (Some(rev), Some(v)) = (r.admin.num, r.admin.val) {
            if Some(rev) != have_rev {
                out.insert("values".into(), v);
            }
        }
        out.insert("error".into(), r.err.map(|e| e.to_value()).unwrap_or(Value::Null));
        Value::Object(out)
    }

    /// 폰에 둔 자료만 `{ id, rev, snap?, values?, error: null }`: 인터넷도 받기 자물쇠도 쓰지 않아요(받기가 서버 답을
    /// 기다리는 동안에도 바로). 처음 [상담]을 열 때 먼저 그리게(마지막 점검 B1). 큰 파일은 지금 서버 주소·판 파일과
    /// 맞을 때만 줘요(파일 쓰기는 임시 파일 → 이름 바꾸기라 반쯤 쓴 파일을 읽지 않아요).
    pub fn sales_stored(&self) -> Value {
        let base = self.base();
        let ver = self.sales_ver(&base);
        let snap = ver.id.and_then(|id| self.stored_snap(&base, id).map(|v| (id, v)));
        let admin = ver.rev.and_then(|rev| self.stored_admin(&base, rev).map(|v| (rev, v)));
        let mut out = Map::new();
        out.insert("id".into(), json!(snap.as_ref().map(|s| s.0)));
        out.insert("rev".into(), json!(admin.as_ref().map(|a| a.0)));
        if let Some((_, v)) = snap {
            out.insert("snap".into(), v);
        }
        if let Some((_, v)) = admin {
            out.insert("values".into(), v);
        }
        out.insert("error".into(), Value::Null);
        Value::Object(out)
    }
}

/// 표준 base64(`A–Z a–z 0–9 + /`, `=` 채움).
pub fn base64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for c in bytes.chunks(3) {
        let n = (u32::from(c[0]) << 16) | (u32::from(*c.get(1).unwrap_or(&0)) << 8) | u32::from(*c.get(2).unwrap_or(&0));
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

/// 앞 바이트로 본 그림 종류(JPEG·PNG·GIF·WEBP, 약속 1-5). 아니면 `None`.
fn img_kind(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpeg")
    } else if b.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some("png")
    } else if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
        Some("gif")
    } else if b.len() >= 12 && b.starts_with(b"RIFF") && &b[8..12] == b"WEBP" {
        Some("webp")
    } else {
        None
    }
}

fn data_url(b: &[u8]) -> Option<String> {
    img_kind(b).map(|k| format!("data:image/{k};base64,{}", base64(b)))
}

/// 그림 번호: 소문자 16진 64자.
fn img_ok(img: &str) -> bool {
    img.len() == 64 && img.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

/// 상세 종류마다 묻는 값 이름(약속 1-3, 이름 차례).
fn detail_names(kind: &str) -> Option<&'static [&'static str]> {
    match kind {
        "plan" => Some(&["id"]),
        "device" => Some(&["car", "code"]),
        "wired" => Some(&["key", "wcar"]),
        _ => None,
    }
}

/// 즐겨찾기 목록 꼴: 배열 100개까지, 줄마다 `id` 글 40자까지 · `name` 글 1~40자 · `o` 객체, 전체 64KB까지.
fn favs_ok(list: &Value) -> bool {
    let Some(rows) = list.as_array() else { return false };
    let text_ok = |v: Option<&Value>, min: usize| {
        v.and_then(Value::as_str).is_some_and(|s| (min..=FAV_TEXT_MAX).contains(&s.chars().count()))
    };
    rows.len() <= FAV_MAX
        && rows.iter().all(|r| text_ok(r.get("id"), 0) && text_ok(r.get("name"), 1) && r.get("o").is_some_and(Value::is_object))
        && list.to_string().len() <= FAV_BYTES_MAX
}

impl AppCore {
    /// 상세(요금제·단말·유선, 약속 1-3). 종류·묻는 값 이름이 약속 밖이거나 값이 비면 서버를 부르지 않고
    /// `bad_request`. 답의 `detail`(없으면 `null`)을 줘요.
    pub fn sales_detail(&self, kind: &str, params: &BTreeMap<String, String>) -> Result<Value, Shown> {
        let names = detail_names(kind).ok_or_else(|| Shown::new("bad_request", BAD_ASK))?;
        if params.len() != names.len() || names.iter().any(|n| params.get(*n).is_none_or(|v| v.is_empty())) {
            return Err(Shown::new("bad_request", BAD_ASK));
        }
        let key = self.any_key().ok_or_else(|| Shown::new("unauthorized", LOGIN_FIRST))?;
        let mut path = format!("/api/v1/sales/detail?kind={kind}");
        for (k, v) in params {
            path.push_str(&format!("&{k}={}", pct(v)));
        }
        let a = self.get(&path, Some(&key));
        if a.ok() {
            Ok(a.json.as_ref().and_then(|j| j.get("detail")).cloned().unwrap_or(Value::Null))
        } else {
            Err(shown(&a))
        }
    }

    /// 그림 하나를 `data:image/…;base64,…` 주소로(화면의 CSP `img-src 'self' data:`를 바꾸지 않게). 폰에 있으면
    /// 읽어서, 없으면 서버에서 받아 폰에 둬요. 404·그림이 아닌 답은 `None`, 닿지 않음은 `offline`.
    pub fn sales_img(&self, img: &str) -> Result<Option<String>, Shown> {
        if !img_ok(img) {
            return Err(Shown::new("bad_request", "그림 번호가 이상해요"));
        }
        let name = format!("sales/img/{}/{img}", &img[..2]);
        if let Some(url) = self.store().read_bytes(&name).as_deref().and_then(data_url) {
            return Ok(Some(url));
        }
        let key = self.any_key().ok_or_else(|| Shown::new("unauthorized", LOGIN_FIRST))?;
        let (a, bytes) = self.get_bytes(&format!("/api/v1/sales/img/{img}"), Some(&key), IMG_MAX);
        match a.status {
            Some(200) => {
                let Some(b) = bytes.filter(|b| img_kind(b).is_some()) else { return Ok(None) };
                if self.store().write_bytes(&name, &b).is_ok() {
                    self.img_prune();
                }
                Ok(data_url(&b))
            }
            Some(404) => Ok(None),
            _ => Err(shown(&a)),
        }
    }

    /// 폰의 그림이 `IMG_KEEP`개를 넘으면 고친 때가 가장 오래된 것부터 지워요.
    fn img_prune(&self) {
        let root = self.store().dir().join("sales/img");
        let mut files: Vec<(std::time::SystemTime, PathBuf)> = std::fs::read_dir(&root)
            .into_iter()
            .flatten()
            .flatten()
            .flat_map(|d| std::fs::read_dir(d.path()).into_iter().flatten().flatten())
            .filter(|f| img_ok(&f.file_name().to_string_lossy()))
            .filter_map(|f| Some((f.metadata().ok()?.modified().ok()?, f.path())))
            .collect();
        if files.len() <= IMG_KEEP {
            return;
        }
        files.sort();
        let extra = files.len() - IMG_KEEP;
        for (_, p) in files.into_iter().take(extra) {
            let _ = std::fs::remove_file(p);
        }
    }

    /// 이 폰의 즐겨찾기(없거나 깨졌으면 `[]`).
    pub fn sales_favs(&self) -> Value {
        match self.store().read::<Value>(FAV) {
            Ok(Some(v)) if v.is_array() => v,
            _ => json!([]),
        }
    }

    /// 즐겨찾기 목록을 통째로 저장하고 저장한 목록을 돌려줘요.
    pub fn sales_favs_put(&self, list: &Value) -> Result<Value, Shown> {
        if !favs_ok(list) {
            return Err(Shown::new("bad_request", BAD_FAV));
        }
        self.store()
            .write(FAV, list)
            .map_err(|_| Shown::new("storage", "폰에 저장하지 못했어요. 저장 공간을 확인해 주세요"))?;
        Ok(list.clone())
    }
}
