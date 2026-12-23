//! 표 버전 올리기(`PRAGMA user_version`)와 1·2단계·판매 ① 전체 표, 바뀜 번호·지우기 금지 트리거.

use super::{settings, DbOpenError};
use rusqlite::{Connection, Transaction, TransactionBehavior};

/// 이 서버가 아는 표 버전.
pub const SCHEMA_VERSION: i64 = 9;

/// 바뀜 번호(`chg`)와 지우기 금지 트리거를 다는 표(버전 1). `meta`·`local_kv`·`backup_runs`는
/// 바뀜 번호가 없는 표이고, `events`는 `schema_v1.sql`에 자기 트리거가 따로 있어요.
pub const TRACKED_V1: [&str; 15] = [
    "settings",
    "places",
    "place_alias",
    "suppliers",
    "model_names",
    "models",
    "model_keys",
    "devices",
    "sessions",
    "login_failures",
    "today_seen",
    "batches",
    "units",
    "photos",
    "unit_photos",
];

/// 버전 2에서 더한, 바뀜 번호와 지우기 금지 트리거를 다는 표(2단계 설계 11-1).
pub const TRACKED_V2: [&str; 5] = ["actions", "moves", "move_units", "checks", "stocktakes"];

/// 버전 3에서 더한, 바뀜 번호와 지우기 금지 트리거를 다는 판매 표(계획 3B '정한 것'). 받기 기록·그림·색상 표는
/// 바뀜 번호 없이 전체 백업에만 들어가요.
pub const TRACKED_V3: [&str; 2] = ["sales_source", "sales_admin"];

/// 버전 5에서 더한, 바뀜 번호와 지우기 금지 트리거를 다는 판매 접수 표(판매 ② 약속 1-6).
pub const TRACKED_V5: [&str; 2] = ["slips", "ledger_names"];

/// 버전 6에서 더한, 바뀜 번호와 지우기 금지 트리거를 다는 서식지 표(판매 ③ 약속 1-10)와 안내장 문구(판매 ③-2 설계 5-3).
pub const TRACKED_V6: [&str; 4] = ["forms_kit", "form_checks", "form_conf", "notice_kit"];

/// 판 7에서 더한 바뀜 번호 표(폰클 처음 재고 들여오기 기록).
pub const TRACKED_V7: [&str; 1] = ["stock_imports"];

/// 판 8에서 더한 바뀜 번호 표(판매 ④ 단가표 판 · 설정).
pub const TRACKED_V8: [&str; 2] = ["price_tables", "price_conf"];

/// 판 9에서 더한 바뀜 번호 표(붙여넣기 입고: 사람이 골라 준 모델 글).
pub const TRACKED_V9: [&str; 1] = ["model_texts"];

/// 바뀜 번호를 다는 표 전부(버전 1 → 2 → 3 → 5 → 6 → 7 → 8 → 9 차례). 10분 백업이 이 차례로 모아요.
pub fn tracked() -> impl Iterator<Item = &'static str> {
    TRACKED_V1
        .iter()
        .chain(TRACKED_V2.iter())
        .chain(TRACKED_V3.iter())
        .chain(TRACKED_V5.iter())
        .chain(TRACKED_V6.iter())
        .chain(TRACKED_V7.iter())
        .chain(TRACKED_V8.iter())
        .chain(TRACKED_V9.iter())
        .copied()
}

/// 버전 1의 표(설계 9-3).
const V1_SQL: &str = include_str!("schema_v1.sql");
/// 버전 2에서 더한 칸·표·채우기(2단계 설계 11-1).
const V2_SQL: &str = include_str!("schema_v2.sql");
/// 버전 3에서 더한 판매 표(판매 ① 계획 3B).
const V3_SQL: &str = include_str!("schema_v3.sql");
/// 버전 4에서 더한 찾아보기(화면 U1 마지막 점검: 기기 목록의 마지막 앱 판).
const V4_SQL: &str = include_str!("schema_v4.sql");
/// 버전 5에서 더한 판매 접수 표(판매 ② 약속 1-6).
const V5_SQL: &str = include_str!("schema_v5.sql");
/// 버전 6에서 더한 서식지 표와 접수의 인쇄 값 칸(판매 ③ 약속 1-10).
const V6_SQL: &str = include_str!("schema_v6.sql");
/// 버전 7에서 더한 폰클 들여오기 기록 표와 묶음의 들여오기 번호 칸.
const V7_SQL: &str = include_str!("schema_v7.sql");
/// 판 7 → 8: 단가표 판 · 설정 표, `slips.price`.
const V8_SQL: &str = include_str!("schema_v8.sql");
/// 판 8 → 9: 폰의 `via` · `name_text` · `name_key`, 기억한 모델 글 표.
const V9_SQL: &str = include_str!("schema_v9.sql");
/// 처음 관리 값(지어낸 최소 값, 약속 1-2). 가게 값은 PC [자료] → [파일로 넣기]로 넣어요.
const SALES_SEED: &str = include_str!("../sales/seed.json");

/// 버전을 올린 뒤 전체 백업을 한 번 받으라는 `local_kv` 표시(빈 글이 아니면 받아야 해요).
pub const FULL_AFTER_SCHEMA: &str = "full_after_schema";

/// 표마다 다는 트리거의 틀(`{t}` = 표 이름). `chg`를 들고 넣은 줄(되살리기)은 도장을 다시 찍지 않고
/// `meta.chg`를 그 값까지만 올려요. 줄은 지울 수 없어요.
const CHG_TRIGGERS: &str = "\
CREATE TRIGGER {t}_chg_ai AFTER INSERT ON {t} WHEN NEW.chg = 0
BEGIN
  UPDATE meta SET chg = chg + 1 WHERE id = 1;
  UPDATE {t} SET chg = (SELECT chg FROM meta WHERE id = 1) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER {t}_chg_au AFTER UPDATE ON {t} WHEN NEW.chg = OLD.chg
BEGIN
  UPDATE meta SET chg = chg + 1 WHERE id = 1;
  UPDATE {t} SET chg = (SELECT chg FROM meta WHERE id = 1) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER {t}_chg_keep_ai AFTER INSERT ON {t} WHEN NEW.chg > 0
BEGIN UPDATE meta SET chg = NEW.chg WHERE id = 1 AND chg < NEW.chg; END;
CREATE TRIGGER {t}_chg_keep_au AFTER UPDATE ON {t} WHEN NEW.chg <> OLD.chg
BEGIN UPDATE meta SET chg = NEW.chg WHERE id = 1 AND chg < NEW.chg; END;
CREATE TRIGGER {t}_no_delete BEFORE DELETE ON {t}
BEGIN SELECT RAISE(ABORT, 'rows are never deleted'); END;
";

/// 버전마다 올리는 일. `STEPS[n]`이 버전 n을 n + 1로 올려요. 뒤 버전은 더하기만 해요.
const STEPS: [fn(&Transaction) -> rusqlite::Result<()>; SCHEMA_VERSION as usize] = [
    to_v1, to_v2, to_v3, to_v4, to_v5, to_v6, to_v7, to_v8, to_v9,
];

/// 표 버전을 이 서버의 버전까지 올려요. 더 새 버전이면 아무것도 건드리지 않고 `SchemaNewer`예요.
/// 올리는 일은 모두 한 트랜잭션이에요(중간에 멈추면 아무것도 안 바뀌어요).
pub fn migrate(conn: &mut Connection) -> Result<(), DbOpenError> {
    migrate_to(conn, SCHEMA_VERSION)
}

/// 표 버전을 `target`까지 올려요(시험이 옛 버전 DB를 만들 때도 써요). `target`이 이 서버의 버전보다 크거나 DB가
/// `target`보다 새 버전이면 아무것도 건드리지 않고 `SchemaNewer`예요.
pub fn migrate_to(conn: &mut Connection, target: i64) -> Result<(), DbOpenError> {
    let found: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if found > SCHEMA_VERSION || found > target || target > SCHEMA_VERSION {
        return Err(DbOpenError::SchemaNewer {
            found: found.max(target),
            known: SCHEMA_VERSION,
        });
    }
    if found == target {
        return Ok(());
    }
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let from = usize::try_from(found).unwrap_or(0);
    let to = usize::try_from(target).unwrap_or(0);
    for step in &STEPS[from..to] {
        step(&tx)?;
    }
    tx.pragma_update(None, "user_version", target)?;
    tx.commit()?;
    Ok(())
}

/// 표 하나의 바뀜 번호·지우기 금지 트리거 SQL.
pub fn chg_triggers_sql(table: &str) -> String {
    CHG_TRIGGERS.replace("{t}", table)
}

/// 0 → 1: 전체 표, 트리거, 그리고 트리거가 있는 상태에서 처음 설정(그래서 설정 줄도 바뀜 번호를 받아요).
fn to_v1(tx: &Transaction) -> rusqlite::Result<()> {
    tx.execute_batch(V1_SQL)?;
    for table in TRACKED_V1 {
        tx.execute_batch(&chg_triggers_sql(table))?;
    }
    settings::insert_first_values(tx)
}

/// 1 → 2: 판매·이동·나감·확인할 것·재고조사의 칸과 표, 새 표의 트리거, 채우기. 끝에 전체 백업 표시를 남겨요
/// (`local_kv`는 10분 백업에 들지 않아요).
fn to_v2(tx: &Transaction) -> rusqlite::Result<()> {
    tx.execute_batch(V2_SQL)?;
    for table in TRACKED_V2 {
        tx.execute_batch(&chg_triggers_sql(table))?;
    }
    tx.execute(
        "INSERT INTO local_kv(key, value, updated_at) VALUES (?1, '2', 0)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [FULL_AFTER_SCHEMA],
    )?;
    Ok(())
}

/// 2 → 3: 판매 표, 바뀜 번호 표의 트리거, 빈 제로노트 주소 한 줄, 처음 관리 값 아홉 키(`rev` 1). 트리거가 선 뒤에
/// 넣어서 처음 값도 바뀜 번호를 받아요. 끝에 전체 백업 표시를 남겨요.
fn to_v3(tx: &Transaction) -> rusqlite::Result<()> {
    tx.execute_batch(V3_SQL)?;
    for table in TRACKED_V3 {
        tx.execute_batch(&chg_triggers_sql(table))?;
    }
    tx.execute(
        "INSERT INTO sales_source(id, base, updated_at) VALUES (1, '', 0)",
        [],
    )?;
    let seed: serde_json::Value = serde_json::from_str(SALES_SEED)
        .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
    for key in crate::sales::ADMIN_KEYS {
        let v = seed.get(key).cloned().unwrap_or(serde_json::Value::Null);
        tx.execute(
            "INSERT INTO sales_admin(key, value, rev, updated_at) VALUES (?1, ?2, 1, 0)",
            rusqlite::params![key, v.to_string()],
        )?;
    }
    tx.execute(
        "INSERT INTO local_kv(key, value, updated_at) VALUES (?1, '3', 0)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [FULL_AFTER_SCHEMA],
    )?;
    Ok(())
}

/// 3 → 4: 기기 번호 찾아보기 둘(묶음의 등록 기기 · 일의 한 기기). 표와 줄은 그대로예요. 끝에 전체 백업 표시를 남겨요.
fn to_v4(tx: &Transaction) -> rusqlite::Result<()> {
    tx.execute_batch(V4_SQL)?;
    tx.execute(
        "INSERT INTO local_kv(key, value, updated_at) VALUES (?1, '4', 0)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [FULL_AFTER_SCHEMA],
    )?;
    Ok(())
}

/// 4 → 5: 판매 접수 `slips` · 장부 이름표 `ledger_names`와 그 트리거. 끝에 전체 백업 표시를 남겨요.
fn to_v5(tx: &Transaction) -> rusqlite::Result<()> {
    tx.execute_batch(V5_SQL)?;
    for table in TRACKED_V5 {
        tx.execute_batch(&chg_triggers_sql(table))?;
    }
    tx.execute(
        "INSERT INTO local_kv(key, value, updated_at) VALUES (?1, '5', 0)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [FULL_AFTER_SCHEMA],
    )?;
    Ok(())
}

/// 5 → 6: 서식지 위치표 `forms_kit` · 장 확인 `form_checks` · 설정 `form_conf`와 그 트리거, `slips.form` 칸.
/// 끝에 전체 백업 표시를 남겨요.
fn to_v6(tx: &Transaction) -> rusqlite::Result<()> {
    tx.execute_batch(V6_SQL)?;
    for table in TRACKED_V6 {
        tx.execute_batch(&chg_triggers_sql(table))?;
    }
    tx.execute(
        "INSERT INTO local_kv(key, value, updated_at) VALUES (?1, '6', 0)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [FULL_AFTER_SCHEMA],
    )?;
    Ok(())
}

/// 6 → 7: 폰클 들여오기 기록 `stock_imports`와 그 트리거, `batches.import_id` 칸과 찾아보기.
/// 끝에 전체 백업 표시를 남겨요.
fn to_v7(tx: &Transaction) -> rusqlite::Result<()> {
    tx.execute_batch(V7_SQL)?;
    for table in TRACKED_V7 {
        tx.execute_batch(&chg_triggers_sql(table))?;
    }
    tx.execute(
        "INSERT INTO local_kv(key, value, updated_at) VALUES (?1, '7', 0)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [FULL_AFTER_SCHEMA],
    )?;
    Ok(())
}

/// 7 → 8: 단가표 판 `price_tables` · 설정 `price_conf`와 그 트리거, `slips.price` 칸.
/// 끝에 전체 백업 표시를 남겨요.
fn to_v8(tx: &Transaction) -> rusqlite::Result<()> {
    tx.execute_batch(V8_SQL)?;
    for table in TRACKED_V8 {
        tx.execute_batch(&chg_triggers_sql(table))?;
    }
    tx.execute(
        "INSERT INTO local_kv(key, value, updated_at) VALUES (?1, '8', 0)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [FULL_AFTER_SCHEMA],
    )?;
    Ok(())
}

/// 8 → 9: 폰의 들어온 길 · 모델 글 칸과 찾아보기, 기억한 모델 글 `model_texts`와 그 트리거.
/// 끝에 전체 백업 표시를 남겨요.
fn to_v9(tx: &Transaction) -> rusqlite::Result<()> {
    tx.execute_batch(V9_SQL)?;
    for table in TRACKED_V9 {
        tx.execute_batch(&chg_triggers_sql(table))?;
    }
    tx.execute(
        "INSERT INTO local_kv(key, value, updated_at) VALUES (?1, '9', 0)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [FULL_AFTER_SCHEMA],
    )?;
    Ok(())
}
