//! 표 버전 올리기(`PRAGMA user_version`)와 1단계 전체 표, 바뀜 번호·지우기 금지 트리거.

use super::{settings, DbOpenError};
use rusqlite::{Connection, Transaction, TransactionBehavior};

/// 이 서버가 아는 표 버전.
pub const SCHEMA_VERSION: i64 = 1;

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

/// 버전 1의 표(설계 9-3).
const V1_SQL: &str = include_str!("schema_v1.sql");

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
const STEPS: [fn(&Transaction) -> rusqlite::Result<()>; SCHEMA_VERSION as usize] = [to_v1];

/// 표 버전을 이 서버의 버전까지 올려요. 더 새 버전이면 아무것도 건드리지 않고 `SchemaNewer`예요.
/// 올리는 일은 모두 한 트랜잭션이에요(중간에 멈추면 아무것도 안 바뀌어요).
pub fn migrate(conn: &mut Connection) -> Result<(), DbOpenError> {
    let found: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if found > SCHEMA_VERSION {
        return Err(DbOpenError::SchemaNewer {
            found,
            known: SCHEMA_VERSION,
        });
    }
    if found == SCHEMA_VERSION {
        return Ok(());
    }
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let from = usize::try_from(found).unwrap_or(0);
    for step in &STEPS[from..] {
        step(&tx)?;
    }
    tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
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
