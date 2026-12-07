//! 계획 3a Task 6: 되살리기(입구·폴더에서 받아 맞추고, 켤 때 듣기 전에 바꿔 넣기, `restore <폴더>`).
//! Review Focus 5: 서버가 듣는 동안의 되살리기는 `staged/`와 `pending.json`만 써요.

use goodphone_server::backup::{self, delta, full, photos as bundles, Manifest};
use goodphone_server::config::ServerConfig;
use goodphone_server::db::schema::SCHEMA_VERSION;
use goodphone_server::db::settings;
use goodphone_server::door::CallClass;
use goodphone_server::ids;
use goodphone_server::ops;
use goodphone_server::photos::path_of;
use goodphone_server::restore::{self, Pick, RestoreErr};
use goodphone_server::testkit::{free_port, seed, Opts, TestServer, DOOR_KEY, T0};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const MIN: i64 = 60_000;
const HOUR: i64 = 3_600_000;
/// 2026-12-05 00:00 한국 시간.
const KST_1205: i64 = 1_796_396_400_000;
const ADMIN_PIN: &str = "735190";
const DOOR_URL: &str = "https://script.google.com/macros/s/TEST/exec";
const DOOR_URL_2: &str = "https://script.google.com/macros/s/TESTDEPLOY2/exec";
const DOOR_KEY_2: &str = "TEST-DOOR-KEY-2";
/// 맞춰 본 표들.
const TABLES: [&str; 5] = ["units", "batches", "events", "suppliers", "photos"];

/// 옛 서버와 그 백업들: 설치 끝 + 묶음 + 사진 둘 + full + 바꾸기 + delta + 사진 묶음.
struct Old {
    ts: TestServer,
    full: Manifest,
    delta: Manifest,
    photos: Manifest,
    photo_sha: Vec<String>,
    photo_at: Vec<i64>,
}

fn old_server() -> Old {
    let ts = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    let st = &ts.state;
    ops::mark_setup_done(&st.cfg, T0).expect("설치 끝");
    let t = KST_1205 + 4 * HOUR;
    ts.clock.set(t);
    seed::batch(
        &ts,
        "창동",
        "stock",
        &[("samsung", "6660001", None), ("samsung", "6660002", None)],
        "2026-12-01",
    );
    let photo_at = vec![t - 2 * HOUR, t - HOUR];
    let photo_sha = vec![
        photo(&ts, "old-1", 1500, photo_at[0]),
        photo(&ts, "old-2", 1700, photo_at[1]),
    ];
    let full = ts
        .run(full::run_full(st))
        .unwrap_or_else(|e| panic!("전체 백업: {e:?}"));
    ts.clock.set(t + MIN);
    seed::supplier(&ts, "되살림거래처", None);
    let plan = delta::delta_due(st, t + MIN).expect("바뀜 있음");
    let delta = ts
        .run(delta::run_delta(st, plan))
        .unwrap_or_else(|e| panic!("바뀐 줄 백업: {e:?}"));
    ts.clock.set(t + 2 * MIN);
    let photos = ts
        .run(bundles::run_photos(st))
        .unwrap_or_else(|e| panic!("사진 묶음: {e:?}"))
        .expect("새 사진이 있어요");
    Old {
        ts,
        full,
        delta,
        photos,
        photo_sha,
        photo_at,
    }
}

/// 받은 사진 하나를 파일과 `photos` 줄로 바로 넣어요 → SHA-256.
fn photo(ts: &TestServer, tag: &str, len: usize, received_at: i64) -> String {
    let bytes = seed::jpeg(tag, len);
    let sha = ids::sha256_hex(&bytes);
    let path = path_of(&ts.state.cfg, &sha);
    fs::create_dir_all(path.parent().expect("폴더")).expect("폴더");
    fs::write(&path, &bytes).expect("쓰기");
    let (s, n) = (sha.clone(), bytes.len() as i64);
    ts.write(|tx| {
        tx.execute(
            "INSERT INTO photos(sha256, size, received_at, wanted_since) VALUES (?1, ?2, ?3, ?3)",
            params![s, n, received_at],
        )
    })
    .expect("사진 줄");
    sha
}

/// 같은 가짜 입구·시계를 쓰는 새 서버(기본 세상 없음, 뒤의 일 없음).
fn new_server(old: &Old) -> TestServer {
    TestServer::start_with(Opts {
        world: false,
        jobs: false,
        door: Some(old.ts.door.clone()),
        clock: Some(old.ts.clock.clone()),
        ..Opts::default()
    })
}

/// 설치 화면 ①처럼 입구 주소·공유 키를 넣어요.
fn set_door(ts: &TestServer, url: &str, key: &str) {
    ts.write(|tx| {
        settings::set_json(tx, "door_url", &json!(url))?;
        settings::set_json(tx, "door_key", &json!(key))
    })
    .expect("입구 설정");
    ts.state
        .settings
        .reload_sync(&ts.state.db)
        .expect("설정 다시 읽기");
}

fn cell(v: rusqlite::types::ValueRef<'_>) -> Value {
    use rusqlite::types::ValueRef;
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => json!(i),
        ValueRef::Real(f) => json!(f),
        ValueRef::Text(t) => json!(String::from_utf8_lossy(t)),
        ValueRef::Blob(b) => json!(format!("blob:{}", ids::hex(b))),
    }
}

/// 표의 모든 줄(JSON 글로, 차례대로 늘어놓음).
fn rows(ts: &TestServer, table: &str) -> Vec<String> {
    ts.read(|c| {
        let mut stmt = c.prepare(&format!("SELECT * FROM {table}")).expect("표");
        let n = stmt.column_count();
        let mut out: Vec<String> = stmt
            .query_map([], |r| {
                let mut row = Vec::new();
                for i in 0..n {
                    row.push(cell(r.get_ref(i)?));
                }
                Ok(Value::Array(row).to_string())
            })
            .expect("줄")
            .map(|r| r.expect("줄"))
            .collect();
        out.sort();
        out
    })
}

fn count(ts: &TestServer, table: &str) -> i64 {
    ts.read(|c| c.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0)))
        .expect("수")
}

fn kv(ts: &TestServer, key: &str) -> Option<Value> {
    ts.read(|c| ops::kv_get(c, key)).expect("local_kv")
}

fn pending(cfg: &ServerConfig) -> PathBuf {
    cfg.restore_dir().join("pending.json")
}

fn staged_photos(cfg: &ServerConfig) -> Vec<String> {
    let mut names: Vec<String> = match fs::read_dir(cfg.restore_dir().join("staged").join("photos"))
    {
        Ok(dir) => dir
            .map(|e| e.expect("항목").file_name().to_string_lossy().into_owned())
            .collect(),
        Err(_) => Vec::new(),
    };
    names.sort();
    names
}

/// `dir` 아래에서 이름이 `prefix`로 시작하는 폴더들.
fn dirs_starting(dir: &Path, prefix: &str) -> Vec<PathBuf> {
    match fs::read_dir(dir) {
        Ok(entries) => entries
            .map(|e| e.expect("항목").path())
            .filter(|p| {
                p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with(prefix))
            })
            .collect(),
        Err(_) => Vec::new(),
    }
}

fn copy_dir(from: &Path, to: &Path) {
    fs::create_dir_all(to).expect("폴더");
    for entry in fs::read_dir(from).expect("읽기") {
        let entry = entry.expect("항목");
        let dest = to.join(entry.file_name());
        if entry.file_type().expect("종류").is_dir() {
            copy_dir(&entry.path(), &dest);
        } else {
            fs::copy(entry.path(), &dest).expect("복사");
        }
    }
}

/// 옛 서버의 PC 안 사본(`backup/local/`)을 새 임시 폴더에 복사해요.
fn copy_local(old: &Old) -> tempfile::TempDir {
    let dir = tempfile::tempdir().expect("임시 폴더");
    copy_dir(&old.ts.state.cfg.backup_dir().join("local"), dir.path());
    dir
}

type Joined = ((Manifest, PathBuf), (Manifest, PathBuf), Vec<PathBuf>);

/// 옛 서버의 PC 안 사본을 `cfg`의 받는 폴더에 이어요: (full, delta, [사진 묶음]).
fn joined(old: &Old, cfg: &ServerConfig) -> Joined {
    let local = old.ts.state.cfg.backup_dir().join("local");
    let dl = restore::download_dir(cfg);
    let join = |id: &str| {
        let dest = dl.join(format!("{id}.bin"));
        let m = restore::join_folder(&local.join(id), &dest)
            .unwrap_or_else(|e| panic!("잇기 {id}: {e:?}"));
        (m, dest)
    };
    (
        join(&old.full.backup_id),
        join(&old.delta.backup_id),
        vec![join(&old.photos.backup_id).1],
    )
}

fn wait_until(what: &str, secs: u64, mut ok: impl FnMut() -> bool) {
    let until = Instant::now() + Duration::from_secs(secs);
    while !ok() {
        assert!(Instant::now() < until, "{secs}초 안에 {what}이 안 됐어요");
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// 새 서버에서 입구로 되살려요: 목록 → 고르기 → `start` → `staged` → 멈춤 3 → 다시 켜기.
fn restore_via_door(old: &Old) -> (TestServer, String) {
    let ts2 = new_server(old);
    set_door(&ts2, DOOR_URL, DOOR_KEY);
    let epoch_before = ts2.state.settings.epoch();
    let list = ts2
        .run(ts2.state.door.call_without_epoch(
            "backup_list",
            json!({"admin_pin": ADMIN_PIN}),
            CallClass::Person,
        ))
        .expect("목록");
    let pick = restore::pick_from_list(&list, None).expect("고를 것");
    assert_eq!(pick.full, old.full.backup_id);
    assert_eq!(pick.delta.as_deref(), Some(old.delta.backup_id.as_str()));
    assert_eq!(pick.photos, vec![old.photos.backup_id.clone()]);
    let st = ts2.state.clone();
    ts2.run(async move { restore::start(&st, ADMIN_PIN.to_string(), pick) })
        .expect("시작");
    // 돌고 있으면 409
    let st = ts2.state.clone();
    let again = Pick {
        epoch: String::new(),
        full: old.full.backup_id.clone(),
        delta: None,
        photos: Vec::new(),
    };
    let progress = |ts: &TestServer| {
        ts.state
            .core
            .restore
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    };
    if progress(&ts2).state == "running" {
        let second = ts2.run(async move { restore::start(&st, ADMIN_PIN.to_string(), again) });
        if progress(&ts2).state == "running" {
            assert_eq!(second.err().map(|e| e.status), Some(409));
        }
    }
    wait_until("staged", 30, || {
        let p = progress(&ts2);
        assert_ne!(p.state, "failed", "되살리기 실패: {:?}", p.error);
        p.state == "staged"
    });
    let p = progress(&ts2);
    let parts = old.full.parts.len() + old.delta.parts.len() + old.photos.parts.len();
    assert_eq!((p.done, p.total), (parts as u32, parts as u32));
    assert!(pending(&ts2.state.cfg).is_file());
    wait_until("멈춤 3", 10, || {
        ts2.state.core.exit_requested() == Some(3)
    });
    (ts2.restart(), epoch_before)
}

#[test]
fn restore_from_door_round_trip() {
    let old = old_server();
    let (ts2, epoch_before) = restore_via_door(&old);
    for table in TABLES {
        assert_eq!(rows(&ts2, table), rows(&old.ts, table), "{table}");
    }
    let epoch = ts2.state.settings.epoch();
    assert_ne!(epoch, old.ts.state.settings.epoch());
    assert_ne!(epoch, epoch_before);
    for (sha, at) in old.photo_sha.iter().zip(&old.photo_at) {
        assert!(path_of(&ts2.state.cfg, sha).is_file(), "사진 파일");
        let received: Option<i64> = ts2
            .read(|c| {
                c.query_row(
                    "SELECT received_at FROM photos WHERE sha256 = ?1",
                    [sha],
                    |r| r.get(0),
                )
            })
            .expect("사진 줄");
        assert_eq!(received, Some(*at));
    }
    let db_dir = ts2.state.cfg.data_dir.join("db");
    let before = dirs_starting(&db_dir, "before-restore-");
    assert_eq!(before.len(), 1);
    assert!(before[0].join("goodphone.sqlite").is_file());
    let restored = kv(&ts2, "ops_restored").expect("ops_restored");
    assert_eq!(restored["backup_at"], json!(old.delta.created_at));
    assert!(restored["at"].is_i64());
    assert!(!pending(&ts2.state.cfg).exists());
    assert!(!ts2.state.cfg.restore_dir().join("staged").exists());
    // 장부와 운영 값은 새로 시작해요.
    assert_eq!(count(&ts2, "backup_runs"), 0);
}

#[test]
fn staged_restore_waits_for_restart() {
    let old = old_server();
    let ts2 = new_server(&old);
    let cfg = ts2.state.cfg.clone();
    let tmp = cfg.photos_tmp_dir().join("in-progress.part");
    fs::create_dir_all(tmp.parent().expect("폴더")).expect("폴더");
    fs::write(&tmp, b"half a photo").expect("임시 파일");
    let units_before = count(&ts2, "units");
    let (f, d, b) = joined(&old, &cfg);
    let staged = restore::stage(
        &cfg,
        restore::current_door(&cfg),
        f,
        Some(d),
        b,
        "door",
        ts2.state.clock.now_ms(),
    )
    .unwrap_or_else(|e| panic!("맞추기: {e:?}"));
    assert_eq!(staged.backup_id, old.delta.backup_id);
    assert_eq!(staged.backup_at, old.delta.created_at);
    assert_eq!(staged.photos, 2);
    // 듣는 동안은 아무것도 바꾸지 않아요.
    assert!(tmp.is_file(), "올리는 중인 사진을 건드렸어요");
    assert_eq!(count(&ts2, "units"), units_before);
    assert!(pending(&cfg).is_file());
    let text = fs::read_to_string(pending(&cfg)).expect("pending.json");
    let p: Value = serde_json::from_str(&text).expect("JSON");
    assert_eq!(p["v"], json!(1));
    assert_eq!(p["backup_id"], json!(old.delta.backup_id));
    assert_eq!(p["source"], json!("door"));
    let ts2 = ts2.restart();
    assert!(!tmp.exists(), "켤 때 사진 맞춰 보기가 임시 파일을 지워요");
    assert_eq!(count(&ts2, "units"), count(&old.ts, "units"));
    assert_ne!(count(&ts2, "units"), units_before);
}

#[test]
fn restore_from_folder_cli() {
    let old = old_server();
    let copy = copy_local(&old);
    let newd = tempfile::tempdir().expect("임시 폴더");
    let out = Command::new(env!("CARGO_BIN_EXE_goodphone-server"))
        .arg("restore")
        .arg(copy.path())
        .arg("--data-dir")
        .arg(newd.path())
        .stdin(Stdio::null())
        .output()
        .expect("restore 명령");
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert_eq!(
        out.status.code(),
        Some(0),
        "stderr: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(stdout.contains("되살릴 준비가 됐어요"), "{stdout}");
    assert!(stdout.contains(&old.delta.backup_id), "{stdout}");
    let ts3 = TestServer::start_with(Opts {
        data_dir: Some(newd.path().to_path_buf()),
        world: false,
        jobs: false,
        door: Some(old.ts.door.clone()),
        clock: Some(old.ts.clock.clone()),
        ..Opts::default()
    });
    for table in TABLES {
        assert_eq!(rows(&ts3, table), rows(&old.ts, table), "{table}");
    }
    drop(ts3);

    // 틀린 폴더 → 끝 코드 1, 표준 오류에 코드
    let empty = tempfile::tempdir().expect("임시 폴더");
    let out = Command::new(env!("CARGO_BIN_EXE_goodphone-server"))
        .arg("restore")
        .arg(empty.path())
        .arg("--data-dir")
        .arg(newd.path())
        .stdin(Stdio::null())
        .output()
        .expect("restore 명령");
    assert_eq!(out.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&out.stderr).contains("no_full"));
}

#[test]
fn nested_drive_folder() {
    let old = old_server();
    let local = old.ts.state.cfg.backup_dir().join("local");
    let x = tempfile::tempdir().expect("임시 폴더");
    let top = x.path().join("재고 백업");
    copy_dir(
        &local.join(&old.full.backup_id),
        &top.join(&old.full.backup_id),
    );
    copy_dir(
        &local.join(&old.delta.backup_id),
        &top.join(&old.delta.backup_id),
    );
    copy_dir(
        &local.join(&old.photos.backup_id),
        &top.join("사진").join(&old.photos.backup_id),
    );
    let d = tempfile::tempdir().expect("임시 폴더");
    let cfg = ServerConfig::new(d.path().to_path_buf());
    let staged = restore::stage_from_folder(&cfg, x.path(), T0)
        .unwrap_or_else(|e| panic!("폴더에서: {e:?}"));
    assert_eq!(staged.backup_id, old.delta.backup_id);
    assert_eq!(staged.photos, 2);
    let mut want: Vec<String> = old.photo_sha.iter().map(|s| format!("{s}.jpg")).collect();
    want.sort();
    assert_eq!(staged_photos(&cfg), want);
    assert!(pending(&cfg).is_file());
    let left: Vec<_> = fs::read_dir(restore::download_dir(&cfg))
        .map(|d| d.collect())
        .unwrap_or_default();
    assert!(left.is_empty(), "받는 폴더가 비어야 해요");

    // 폴더 자신이 백업 폴더여도 돼요.
    let d2 = tempfile::tempdir().expect("임시 폴더");
    let cfg2 = ServerConfig::new(d2.path().to_path_buf());
    let staged = restore::stage_from_folder(&cfg2, &top.join(&old.full.backup_id), T0)
        .unwrap_or_else(|e| panic!("db 폴더 하나: {e:?}"));
    assert_eq!(staged.backup_id, old.full.backup_id);
    assert_eq!(staged.backup_at, old.full.created_at);

    // 깊이 5에만 있으면 못 찾아요.
    let deep = tempfile::tempdir().expect("임시 폴더");
    let five = deep.path().join("1").join("2").join("3").join("4");
    copy_dir(
        &local.join(&old.full.backup_id),
        &five.join(&old.full.backup_id),
    );
    let d3 = tempfile::tempdir().expect("임시 폴더");
    let cfg3 = ServerConfig::new(d3.path().to_path_buf());
    assert_eq!(
        restore::stage_from_folder(&cfg3, deep.path(), T0).err(),
        Some(RestoreErr::Code("no_full".to_string()))
    );
    // 깊이 4면 찾아요.
    assert_eq!(
        restore::find_backup_folders(&deep.path().join("1")),
        vec![five.join(&old.full.backup_id)]
    );
}

#[test]
fn restored_photo_cursor() {
    let old = old_server();
    let (ts2, _) = restore_via_door(&old);
    let top = old.photo_at.iter().copied().max().expect("사진");
    assert_eq!(kv(&ts2, "ops_photos_cursor"), Some(json!(top)));
    let st = &ts2.state;
    ops::mark_setup_done(&st.cfg, T0).expect("설치 끝");
    ts2.run(full::run_full(st))
        .unwrap_or_else(|e| panic!("전체 백업: {e:?}"));
    let none = ts2
        .run(bundles::run_photos(st))
        .unwrap_or_else(|e| panic!("사진 묶음: {e:?}"));
    assert!(none.is_none(), "되살린 사진을 다시 올리지 않아요");
}

#[test]
fn restore_keeps_current_door() {
    let old = old_server();
    let copy = copy_local(&old);
    let ts2 = new_server(&old);
    set_door(&ts2, DOOR_URL_2, DOOR_KEY_2);
    let now = ts2.state.clock.now_ms();
    restore::stage_from_folder(&ts2.state.cfg, copy.path(), now)
        .unwrap_or_else(|e| panic!("폴더에서: {e:?}"));
    let ts2 = ts2.restart();
    assert_eq!(ts2.state.settings.door_url().as_deref(), Some(DOOR_URL_2));
    assert_eq!(ts2.state.settings.door_key().as_deref(), Some(DOOR_KEY_2));
    drop(ts2);

    // 입구 주소가 없던 서버로 되살리면 옛 값 그대로
    let ts3 = new_server(&old);
    assert_eq!(restore::current_door(&ts3.state.cfg), None);
    restore::stage_from_folder(&ts3.state.cfg, copy.path(), now)
        .unwrap_or_else(|e| panic!("폴더에서: {e:?}"));
    let ts3 = ts3.restart();
    assert_eq!(ts3.state.settings.door_url().as_deref(), Some(DOOR_URL));
    assert_eq!(ts3.state.settings.door_key().as_deref(), Some(DOOR_KEY));
}

#[test]
fn pending_apply_failure_stops_start() {
    let d = tempfile::tempdir().expect("임시 폴더");
    let cfg = ServerConfig::new(d.path().to_path_buf());
    fs::create_dir_all(cfg.restore_dir()).expect("폴더");
    let p = json!({
        "v": 1, "backup_id": "db-20261205-040000-00112233445566778899aabbccddeeff",
        "backup_at": T0, "staged_at": T0, "source": "folder"
    });
    fs::write(pending(&cfg), p.to_string()).expect("pending.json");
    let mut child = Command::new(env!("CARGO_BIN_EXE_goodphone-server"))
        .arg("run")
        .arg("--data-dir")
        .arg(d.path())
        .arg("--listen")
        .arg(format!("127.0.0.1:{}", free_port()))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .expect("서버를 띄워요");
    let until = Instant::now() + Duration::from_secs(20);
    let status = loop {
        if let Some(status) = child.try_wait().expect("기다리기") {
            break status;
        }
        if Instant::now() > until {
            let _ = child.kill();
            panic!("20초 안에 끝나지 않았어요");
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    let mut err = String::new();
    child
        .stderr
        .take()
        .expect("표준 오류")
        .read_to_string(&mut err)
        .expect("읽기");
    assert_eq!(status.code(), Some(1), "{err}");
    assert!(err.contains("restore"), "{err}");
    assert!(!cfg.db_path().exists(), "빈 DB를 만들면 안 돼요");
    assert!(
        pending(&cfg).is_file(),
        "다음 켤 때도 빈 DB로 켜지 않게 남겨요"
    );
}

#[test]
fn bad_restored_db_falls_back() {
    let old = old_server();
    let ts2 = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    seed::batch(
        &ts2,
        "창동",
        "stock",
        &[("samsung", "8880001", None)],
        "2026-12-01",
    );
    let units_before = count(&ts2, "units");
    let cfg = ts2.state.cfg.clone();
    let (f, d, b) = joined(&old, &cfg);
    restore::stage(&cfg, None, f, Some(d), b, "door", T0)
        .unwrap_or_else(|e| panic!("맞추기: {e:?}"));
    // 맞춘 DB를 깨뜨려요(무작위 4,096바이트).
    let mut x: u64 = 0x2545_f491_4f6c_dd1d;
    let junk: Vec<u8> = (0..4096)
        .map(|_| {
            x = x.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            (x >> 56) as u8
        })
        .collect();
    fs::write(
        cfg.restore_dir().join("staged").join("restored.sqlite"),
        junk,
    )
    .expect("덮어쓰기");
    let ts2 = ts2.restart();
    assert_eq!(count(&ts2, "units"), units_before);
    let failed = dirs_starting(&cfg.data_dir.join("db"), "restore-failed-");
    assert_eq!(failed.len(), 1);
    assert!(failed[0].join("goodphone.sqlite").is_file());
    assert!(ts2.log.lines().iter().any(|l| l.contains("restore_failed")));
    assert!(ts2
        .state
        .core
        .errors()
        .iter()
        .any(|r| r.code == "restore_failed"));
    assert!(!pending(&cfg).exists());
}

#[test]
fn bad_part_refused() {
    let old = old_server();
    let copy = copy_local(&old);
    let part = copy.path().join(&old.full.backup_id).join("part-00001");
    let mut bytes = fs::read(&part).expect("조각");
    bytes[100] ^= 0x01;
    fs::write(&part, bytes).expect("쓰기");
    let d = tempfile::tempdir().expect("임시 폴더");
    let cfg = ServerConfig::new(d.path().to_path_buf());
    assert_eq!(
        restore::stage_from_folder(&cfg, copy.path(), T0).err(),
        Some(RestoreErr::Code("bad_hash".to_string()))
    );
    assert!(!pending(&cfg).exists());
    let left: Vec<_> = fs::read_dir(restore::download_dir(&cfg))
        .map(|d| d.collect())
        .unwrap_or_default();
    assert!(left.is_empty(), "받는 폴더가 비어야 해요");
}

#[test]
fn pick_rules() {
    let list = json!({
        "ok": true,
        "current_epoch": "e2",
        "epochs": [
            {"epoch": "e1", "fulls": [{"backup_id": "db-20261205-030000-e1"}], "delta": null},
            {"epoch": "e2",
             "fulls": [{"backup_id": "db-20261205-030500-e2"}, {"backup_id": "db-20261204-030500-e2"}],
             "delta": {"backup_id": "delta-e2-A", "base_backup_id": "db-20261205-030500-e2"}}
        ],
        "photos": [{"backup_id": "photos-20261205-040000"}, {"backup_id": "photos-20261204-040000"}]
    });
    let photos = vec![
        "photos-20261205-040000".to_string(),
        "photos-20261204-040000".to_string(),
    ];
    assert_eq!(
        restore::pick_from_list(&list, None),
        Some(Pick {
            epoch: "e2".into(),
            full: "db-20261205-030500-e2".into(),
            delta: Some("delta-e2-A".into()),
            photos: photos.clone(),
        })
    );
    // delta의 바탕이 다르면 delta 없이
    let mut other = list.clone();
    other["epochs"][1]["delta"]["base_backup_id"] = json!("db-20261204-030500-e2");
    assert_eq!(
        restore::pick_from_list(&other, None).and_then(|p| p.delta),
        None
    );
    // 판 번호를 주면 그것
    let e1 = restore::pick_from_list(&list, Some("e1")).expect("e1");
    assert_eq!(
        (e1.epoch.as_str(), e1.full.as_str()),
        ("e1", "db-20261205-030000-e1")
    );
    assert_eq!(e1.delta, None);
    assert_eq!(restore::pick_from_list(&list, Some("nope")), None);
    // 지금 판 번호가 없으면 맨 앞
    let mut none = list.clone();
    none["current_epoch"] = Value::Null;
    assert_eq!(
        restore::pick_from_list(&none, None).map(|p| p.epoch),
        Some("e1".to_string())
    );
    // 빈 목록
    assert_eq!(
        restore::pick_from_list(
            &json!({"ok": true, "current_epoch": null, "epochs": [], "photos": []}),
            None
        ),
        None
    );
}

#[test]
fn newer_schema_refused() {
    let old = old_server();
    let d = tempfile::tempdir().expect("임시 폴더");
    let cfg = ServerConfig::new(d.path().to_path_buf());
    let ((fm, fpath), _, _) = joined(&old, &cfg);
    let raw = backup::gunzip(&fs::read(&fpath).expect("full"), 1 << 30).expect("gunzip");
    let work = d.path().join("newer.sqlite");
    fs::write(&work, raw).expect("쓰기");
    {
        let conn = Connection::open(&work).expect("열기");
        conn.pragma_update(None, "user_version", SCHEMA_VERSION + 1)
            .expect("user_version");
    }
    fs::write(&fpath, backup::gzip(&fs::read(&work).expect("읽기"))).expect("쓰기");
    assert_eq!(
        restore::stage(&cfg, None, (fm, fpath), None, Vec::new(), "folder", T0).err(),
        Some(RestoreErr::Code("schema_newer".to_string()))
    );
    assert!(!pending(&cfg).exists());
}

#[test]
fn stray_bundle_photos_skipped() {
    let old = old_server();
    let d = tempfile::tempdir().expect("임시 폴더");
    let cfg = ServerConfig::new(d.path().to_path_buf());
    let (f, dl, b) = joined(&old, &cfg);
    let stray = seed::jpeg("stray", 900);
    let stray_sha = ids::sha256_hex(&stray);
    let mut bytes = fs::read(&b[0]).expect("묶음");
    bytes.extend_from_slice(format!("{stray_sha}\t{}\n", stray.len()).as_bytes());
    bytes.extend_from_slice(&stray);
    fs::write(&b[0], bytes).expect("쓰기");
    let staged = restore::stage(&cfg, None, f, Some(dl), b.clone(), "folder", T0)
        .unwrap_or_else(|e| panic!("맞추기: {e:?}"));
    assert_eq!(staged.photos, 2);
    let names = staged_photos(&cfg);
    assert!(
        !names.contains(&format!("{stray_sha}.jpg")),
        "표에 없는 사진"
    );
    for sha in &old.photo_sha {
        assert!(names.contains(&format!("{sha}.jpg")));
    }
    assert!(!b[0].exists(), "다 푼 묶음 파일을 지워요");
}

#[test]
fn admin_pin_not_logged() {
    let old = old_server();
    let (ts2, _) = restore_via_door(&old);
    for line in ts2.log.lines().iter().chain(old.ts.log.lines().iter()) {
        assert!(!line.contains(ADMIN_PIN), "로그에 비밀번호: {line}");
    }
    for seen in old.ts.door.seen() {
        let text = format!("{} {}", seen.op, seen.fields);
        assert!(
            !text.contains(ADMIN_PIN),
            "입구 기록에 비밀번호: {}",
            seen.op
        );
    }
}
