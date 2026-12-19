//! `self-test --data-dir <D> --db <사본>`의 몸(설계 11-3, 계획 3a Task 9): 받은 새 판이 이 PC에서 서는지 미리 봐요.
//! DB 사본을 열어 표 버전을 올리고, 설정을 읽고, HTTPS(rustls) 에이전트를 만들기까지 해요(밖에 부르지 않아요).
//! 진짜 DB와 포트는 건드리지 않아요.

use crate::db::settings::SettingsCache;
use crate::db::{Db, DbOpenError};
use crate::log::Log;
use std::path::Path;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};

/// 되면 `Ok`, 아니면 까닭 한 줄(경로·비밀 없음).
pub fn self_test(data_dir: &Path, db_copy: &Path) -> Result<(), String> {
    if !data_dir.is_dir() {
        return Err("데이터 폴더가 없어요".to_string());
    }
    if !db_copy.is_file() {
        return Err("DB 사본이 없어요".to_string());
    }
    let db = Db::open(db_copy, Log::stderr()).map_err(|e| {
        let kind = match e {
            DbOpenError::SchemaNewer { .. } => "schema_newer",
            DbOpenError::Sqlite(_) => "sqlite",
            DbOpenError::Io(_) => "io",
        };
        format!("DB 사본을 열지 못했어요({kind})")
    })?;
    let settings = SettingsCache::load(&db);
    db.close();
    settings.map_err(|_| "설정을 읽지 못했어요".to_string())?;
    let tls = TlsConfig::builder()
        .provider(TlsProvider::Rustls)
        .root_certs(RootCerts::WebPki)
        .build();
    let _agent: ureq::Agent = ureq::Agent::config_builder().tls_config(tls).build().into();
    Ok(())
}
