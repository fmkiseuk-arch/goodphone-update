//! 판매 ① 계획 3D: 상담 자료(`sales/data`)·관리 값(`sales/admin`)을 받아 폰에 두고(인터넷이 없어도 계산하게)
//! 화면에 넘겨요(약속 2-2·2-3). 상담에는 고객 정보가 없어서 로그아웃해도 지우지 않아요.
//!
//! 폰에 두는 곳(앱 저장 폴더):
//! - `sales/ver.json` = `{ base, id, rev }` — 작은 판 파일. 큰 파일을 다 쓴 뒤에 써요.
//! - `sales/snap.json` = `{ base, id, snap }`, `sales/admin.json` = `{ base, rev, values }`.
//! - 큰 파일의 `base`·판이 `ver.json`과 다르거나 지금 서버 주소와 다르면 그 쪽은 없는 것으로 봐요.

use crate::http::{shown, Answer, NOT_JSON_MESSAGE};
use crate::session::AppCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

const VER: &str = "sales/ver.json";
const SNAP: &str = "sales/snap.json";
const ADMIN: &str = "sales/admin.json";
const DATA_PATH: &str = "/api/v1/sales/data";
const ADMIN_PATH: &str = "/api/v1/sales/admin";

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
            return Synced { err: Some(SalesErr::new(Some(401), "unauthorized", "로그인해 주세요")), snap, admin };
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
}
