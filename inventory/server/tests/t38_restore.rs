//! 계획 3a Task 6: 되살리기(입구·폴더에서 받아 맞추고, 켤 때 듣기 전에 바꿔 넣기, `restore <폴더>`).
//! Review Focus 5: 서버가 듣는 동안의 되살리기는 `staged/`와 `pending.json`만 써요.

use goodphone_server::backup::{self, delta, full, photos as bundles, Manifest};
use goodphone_server::config::{ServerConfig, Timing};
use goodphone_server::db::schema::SCHEMA_VERSION;
use goodphone_server::db::settings;
use goodphone_server::door::fake::FakeMode;
use goodphone_server::door::{CallClass, DoorState};
use goodphone_server::ids;
use goodphone_server::jobs;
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
const DAY: i64 = 24 * HOUR;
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
    ts.write(|tx| ops::kv_set(tx, ops::CLAIMED_KEY, &json!(T0), T0))
        .expect("재고 서버가 된 때");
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
    // 입구로 되살릴 때는 고친 서버 시계로 적어서 'PC 시계로 적음' 표시가 없어요(점검 OPS-12).
    assert_eq!(restored.as_object().map(|o| o.len()), Some(2), "{restored}");
    assert!(!pending(&ts2.state.cfg).exists());
    assert!(!ts2.state.cfg.restore_dir().join("staged").exists());
    // 장부와 운영 값은 새로 시작해요. 예전 PC가 재고 서버가 된 때도 따라오지 않아요: 되살려 설치하는 중인 PC에
    // '설치가 아직 안 끝나서'가 바로 뜨지 않게요(점검 OPSSAFE-4).
    assert_eq!(count(&ts2, "backup_runs"), 0);
    assert_eq!(kv(&ts2, ops::CLAIMED_KEY), None);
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
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    assert!(stderr.contains("no_full"), "{stderr}");
    // 점검 OPS-6: 무엇을 찾는지(db-… 폴더) 말해요.
    assert!(stderr.contains("db-"), "{stderr}");
    assert!(stderr.contains("찾지 못했어요"), "{stderr}");

    // 점검 OPS-6: 백업은 찾았는데 조각이 깨졌으면 '찾지 못했어요'라고 하지 않아요.
    let part = copy.path().join(&old.full.backup_id).join("part-00001");
    let mut bytes = fs::read(&part).expect("조각");
    bytes[100] ^= 0x01;
    fs::write(&part, bytes).expect("쓰기");
    let d = tempfile::tempdir().expect("임시 폴더");
    let (code, stdout, stderr) = restore_cli(copy.path(), d.path());
    assert_eq!(code, Some(1), "{stdout}");
    assert!(stderr.contains("bad_hash"), "{stderr}");
    assert!(!stderr.contains("찾지 못했어요"), "{stderr}");
    assert!(stderr.contains("온전하지 않아요"), "{stderr}");
    assert!(!stdout.contains("되살릴 준비가 됐어요"), "{stdout}");
}

/// `restore <폴더> --data-dir <데이터 폴더>`를 돌려 (끝 코드, 표준 출력, 표준 오류).
fn restore_cli(folder: &Path, data: &Path) -> (Option<i32>, String, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_goodphone-server"))
        .arg("restore")
        .arg(folder)
        .arg("--data-dir")
        .arg(data)
        .stdin(Stdio::null())
        .output()
        .expect("restore 명령");
    (
        out.status.code(),
        String::from_utf8_lossy(&out.stdout).to_string(),
        String::from_utf8_lossy(&out.stderr).to_string(),
    )
}

#[test]
fn single_full_folder_says_no_delta() {
    // 점검 OPS-4: db-… 폴더 하나만 붙여 넣으면 그날 바뀐 줄(delta-…)이 빠져요. 빠졌다고 말하고, 어느 때까지
    // 되살리는지 한국 시각으로 알려요.
    let old = old_server();
    let copy = copy_local(&old);
    let d = tempfile::tempdir().expect("임시 폴더");
    let (code, stdout, stderr) = restore_cli(&copy.path().join(&old.full.backup_id), d.path());
    assert_eq!(code, Some(0), "{stderr}");
    assert!(stdout.contains("되살릴 준비가 됐어요"), "{stdout}");
    assert!(stdout.contains(&old.full.backup_id), "{stdout}");
    assert!(stdout.contains("전체 백업까지만"), "{stdout}");
    assert!(stdout.contains("delta-"), "{stdout}");
    assert!(stdout.contains("12월 5일 4시 0분"), "{stdout}");
    // 한 폴더에 다 있으면 바뀐 줄까지 되살리고, 그 말은 하지 않아요.
    let d2 = tempfile::tempdir().expect("임시 폴더");
    let (code, stdout, stderr) = restore_cli(copy.path(), d2.path());
    assert_eq!(code, Some(0), "{stderr}");
    assert!(stdout.contains(&old.delta.backup_id), "{stdout}");
    assert!(!stdout.contains("전체 백업까지만"), "{stdout}");
    assert!(stdout.contains("12월 5일 4시 1분"), "{stdout}");
}

#[test]
fn unused_delta_folders_say_why() {
    // 검토 OPS-4: 바뀐 줄 폴더(delta-…)를 다 넣었는데 고른 전체 백업의 것이 아니면 '못 찾았다, 넣고 다시 하라'고
    // 하지 않아요(다시 해도 같은 말이 나와요). 왜 쓰지 않았는지 말해요.
    let old = old_server();
    let st = &old.ts.state;
    let t = KST_1205 + DAY + 4 * HOUR;
    // 다음 날 새벽의 전체 백업. 그 뒤에 바뀐 것이 아직 없어요(드라이브의 delta-…는 어제 전체의 것뿐).
    old.ts.clock.set(t);
    let full2 = old
        .ts
        .run(full::run_full(st))
        .unwrap_or_else(|e| panic!("둘째 전체 백업: {e:?}"));
    assert!(full2.backup_id > old.full.backup_id, "이름 차례 = 때 차례");
    assert!(delta::delta_due(st, t + MIN).is_none(), "바뀐 것이 없어요");
    let copy = copy_local(&old);
    assert_eq!(
        restore::deltas_left(copy.path(), &full2.backup_id),
        restore::DeltaLeft::Older
    );
    let d = tempfile::tempdir().expect("임시 폴더");
    let (code, stdout, stderr) = restore_cli(copy.path(), d.path());
    assert_eq!(code, Some(0), "{stderr}");
    assert!(stdout.contains(&full2.backup_id), "{stdout}");
    assert!(stdout.contains("12월 6일 4시 0분"), "{stdout}");
    assert!(!stdout.contains("못 찾아서"), "{stdout}");
    assert!(!stdout.contains("메뉴 3을 다시"), "{stdout}");
    assert!(stdout.contains("앞선 것이라 쓰지 않았어요"), "{stdout}");
    assert!(stdout.contains("가장 새 백업이에요"), "{stdout}");

    // 그 뒤에 바뀐 것이 생겨 새 전체의 바뀐 줄이 올라갔는데, 옛 전체 폴더와 그 바뀐 줄 폴더만 받았어요.
    // 빠진 것은 delta-…가 아니라 더 새 db-… 폴더예요. 그 이름을 말해요.
    old.ts.clock.set(t + MIN);
    seed::supplier(&old.ts, "둘째날거래처", None);
    let plan = delta::delta_due(st, t + MIN).expect("바뀜 있음");
    let delta2 = old
        .ts
        .run(delta::run_delta(st, plan))
        .unwrap_or_else(|e| panic!("둘째 바뀐 줄 백업: {e:?}"));
    assert_eq!(
        delta2.base_backup_id.as_deref(),
        Some(full2.backup_id.as_str())
    );
    assert_ne!(delta2.backup_id, old.delta.backup_id, "자리를 번갈아 써요");
    let local = st.cfg.backup_dir().join("local");
    let part = tempfile::tempdir().expect("임시 폴더");
    for id in [&old.full.backup_id, &delta2.backup_id] {
        copy_dir(&local.join(id), &part.path().join(id));
    }
    assert_eq!(
        restore::deltas_left(part.path(), &old.full.backup_id),
        restore::DeltaLeft::Newer(full2.backup_id.clone())
    );
    let d = tempfile::tempdir().expect("임시 폴더");
    let (code, stdout, stderr) = restore_cli(part.path(), d.path());
    assert_eq!(code, Some(0), "{stderr}");
    assert!(stdout.contains(&old.full.backup_id), "{stdout}");
    assert!(!stdout.contains("못 찾아서"), "{stdout}");
    assert!(stdout.contains("더 새 전체 백업"), "{stdout}");
    assert!(
        stdout.contains(&format!("{} 폴더를", full2.backup_id)),
        "{stdout}"
    );
    assert!(stdout.contains("메뉴 3을 다시"), "{stdout}");

    // 목록 파일이 깨진 바뀐 줄 폴더는 '앞선 것'이라고 하지 않고 다시 내려받으라고 해요.
    fs::write(
        part.path().join(&delta2.backup_id).join("manifest.json"),
        b"{",
    )
    .expect("쓰기");
    assert_eq!(
        restore::deltas_left(part.path(), &old.full.backup_id),
        restore::DeltaLeft::Unreadable
    );
    let d = tempfile::tempdir().expect("임시 폴더");
    let (code, stdout, stderr) = restore_cli(part.path(), d.path());
    assert_eq!(code, Some(0), "{stderr}");
    assert!(!stdout.contains("못 찾아서"), "{stdout}");
    assert!(stdout.contains("온전하지 않아서"), "{stdout}");
    assert!(stdout.contains("다시 내려받아"), "{stdout}");

    // 바뀐 줄 폴더가 아예 없으면 예전 그대로예요.
    assert_eq!(
        restore::deltas_left(&local.join(&old.full.backup_id), &old.full.backup_id),
        restore::DeltaLeft::Nothing
    );
    // 고른 전체의 바뀐 줄은 쓴 것이라 남은 것으로 세지 않아요.
    assert_eq!(
        restore::deltas_left(&local, &full2.backup_id),
        restore::DeltaLeft::Older
    );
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

/// 맨 위 알림 코드들(진짜 `Ops`를 새로 읽은 뒤).
fn notice_codes(ts: &TestServer) -> Vec<&'static str> {
    let ops = ts.state.ops.get();
    ts.run(ops.refresh());
    ops.notices()
}

/// 점검 OPS-12: PC 시계가 `skew`만큼 틀린(구글 시각 = PC 시각 + `skew`) PC에서 `설치.cmd` 메뉴 3처럼 PC 시계로
/// 되살리고 다시 켜요. 켠 뒤 첫 `hello`가 '되살린 때'를 고친 시계로 한 번 고쳐 적어서, 맨 위 줄이 72시간 보여요.
fn folder_restore_with_wrong_clock(skew: i64) {
    let old = old_server();
    let copy = copy_local(&old);
    let ts2 = new_server(&old);
    set_door(&ts2, DOOR_URL, DOOR_KEY);
    ts2.door.set_skew_ms(skew);
    // 출퇴근에 닿기 전이라 서버는 PC 시계밖에 몰라요.
    let pc_now = ts2.state.clock.pc_now_ms();
    let staged = restore::stage_from_folder(&ts2.state.cfg, copy.path(), pc_now)
        .unwrap_or_else(|e| panic!("폴더에서: {e:?}"));
    let ts2 = ts2.restart();
    assert_eq!(
        kv(&ts2, "ops_restored"),
        Some(json!({"backup_at": staged.backup_at, "at": pc_now, "pc_clock": true})),
        "PC 시계로 적었다는 표시가 있어요"
    );
    ts2.run(jobs::hello_once(&ts2.state));
    assert_eq!(ts2.state.clock.pc_minus_google_ms(), Some(-skew));
    assert!(
        notice_codes(&ts2).contains(&"restored"),
        "{skew}: 되살린 바로 뒤에는 맨 위 줄이 보여요"
    );
    let fixed = json!({"backup_at": staged.backup_at, "at": pc_now + skew});
    assert_eq!(kv(&ts2, "ops_restored"), Some(fixed.clone()), "{skew}");
    ts2.clock.add(71 * HOUR);
    assert!(notice_codes(&ts2).contains(&"restored"), "{skew}: 71시간");
    ts2.clock.add(2 * HOUR);
    assert!(!notice_codes(&ts2).contains(&"restored"), "{skew}: 73시간");
    // 한 번만 고쳐요. 그 뒤의 `hello`와 다시 켜기는 그대로 둬요.
    ts2.run(jobs::hello_once(&ts2.state));
    assert_eq!(kv(&ts2, "ops_restored"), Some(fixed.clone()), "{skew}");
    let ts2 = ts2.restart();
    ts2.run(jobs::hello_once(&ts2.state));
    assert_eq!(kv(&ts2, "ops_restored"), Some(fixed), "{skew}");
}

#[test]
fn folder_restore_stamp_when_pc_clock_is_behind() {
    // 4일 늦은 PC: 고치기 전에는 맨 위 줄이 한 번도 안 보였어요.
    folder_restore_with_wrong_clock(4 * DAY);
}

#[test]
fn folder_restore_stamp_when_pc_clock_is_ahead() {
    // 4일 빠른 PC: 고치기 전에는 맨 위 줄이 7일 동안 보였어요.
    folder_restore_with_wrong_clock(-4 * DAY);
}

#[test]
fn folder_restore_stamp_waits_for_the_gateway() {
    // 출퇴근에 닿지 않는 동안은 시계 차이를 몰라서 그대로 둬요(PC 시계끼리 견줘 맨 위 줄은 보여요). 닿으면 그때 고쳐요.
    let old = old_server();
    let copy = copy_local(&old);
    let ts2 = new_server(&old);
    set_door(&ts2, DOOR_URL, DOOR_KEY);
    let pc_now = ts2.state.clock.pc_now_ms();
    let staged = restore::stage_from_folder(&ts2.state.cfg, copy.path(), pc_now)
        .unwrap_or_else(|e| panic!("폴더에서: {e:?}"));
    let ts2 = ts2.restart();
    let marked = json!({"backup_at": staged.backup_at, "at": pc_now, "pc_clock": true});
    ts2.door.set_mode(FakeMode::NoAnswer);
    ts2.run(jobs::hello_once(&ts2.state));
    assert_eq!(ts2.state.clock.pc_minus_google_ms(), None);
    assert_eq!(kv(&ts2, "ops_restored"), Some(marked));
    assert!(notice_codes(&ts2).contains(&"restored"));
    // 한 시간 뒤 출퇴근이 답해요. 그때의 고친 시계로 적어요.
    ts2.clock.add(HOUR);
    ts2.door.set_mode(FakeMode::Normal);
    ts2.run(jobs::hello_once(&ts2.state));
    assert_eq!(
        kv(&ts2, "ops_restored"),
        Some(json!({"backup_at": staged.backup_at, "at": pc_now + HOUR}))
    );
    // 서버 상태의 '되살린 서버' 줄과 알림 글이 읽는 모양은 그대로예요.
    assert!(notice_codes(&ts2).contains(&"restored"));
}

#[test]
fn restore_stamp_without_mark_is_left_alone() {
    // 표시가 없는 기록(입구로 되살렸거나 예전 판이 적은 것)은 `hello`가 건드리지 않아요. 지난 줄이 되살아나면 안 돼요.
    let ts = TestServer::start_with(Opts {
        jobs: false,
        ..Opts::default()
    });
    let now = ts.state.clock.now_ms();
    let record = json!({"backup_at": now - 11 * DAY, "at": now - 10 * DAY});
    ts.write(|tx| ops::kv_set(tx, "ops_restored", &record, now))
        .expect("기록");
    ts.run(jobs::hello_once(&ts.state));
    assert!(ts.state.clock.pc_minus_google_ms().is_some());
    assert_eq!(kv(&ts, "ops_restored"), Some(record));
    assert!(!notice_codes(&ts).contains(&"restored"));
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
        setup: true,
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
    let state = ts2.setup().get("/setup/api/state").json();
    assert_eq!(state["restore_failed"], json!(false), "{state}");
    assert!(
        state.get("restored_at").is_some_and(Value::is_null),
        "{state}"
    );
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
    let failed_before = restore::failed_dirs(&cfg);
    assert!(failed_before.is_empty(), "{failed_before:?}");
    let ts2 = ts2.restart();
    assert_eq!(count(&ts2, "units"), units_before);
    let failed = dirs_starting(&cfg.data_dir.join("db"), "restore-failed-");
    assert_eq!(failed.len(), 1);
    // 검토(메뉴 3): `설치.cmd` 메뉴 3도 이 폴더가 새로 생긴 것을 보고 '되살렸어요'라고 하지 않아요.
    assert_eq!(restore::failed_dirs(&cfg).len(), 1);
    let mut said = Vec::new();
    let r = goodphone_server::install::run::say_restarted(&cfg, &failed_before, true, &mut said);
    assert!(r.is_err_and(|e| e.contains("예전 자료로 켰어요")));
    assert!(said.is_empty(), "{}", String::from_utf8_lossy(&said));
    assert!(failed[0].join("goodphone.sqlite").is_file());
    assert!(ts2.log.lines().iter().any(|l| l.contains("restore_failed")));
    assert!(ts2
        .state
        .core
        .errors()
        .iter()
        .any(|r| r.code == "restore_failed"));
    assert!(!pending(&cfg).exists());
    // 점검 OPS-3: 설치 화면이 '되살렸어요' 대신 예전 자료로 켰다고 말할 수 있게 상태에 실어요.
    let state = ts2.setup().get("/setup/api/state").json();
    assert_eq!(state["restore_failed"], json!(true), "{state}");
    // 검토 OPS-3: 되살아나지 않았으니 '되살린 때'는 그대로예요(되살린 적 없는 서버는 null).
    assert_eq!(state["restored_at"], Value::Null, "{state}");
}

/// 최종 점검 CRASH-4: 바꿔 넣다가(옛 DB는 `before-restore-…`로 옮겼고 맞춘 DB는 아직) 전기가 나간 뒤 다시 켰는데 맞춘 DB도
/// 열리지 않으면, 새로 만든 빈 폴더를 되돌려서 빈 DB로 켜졌어요(설치 화면은 '예전 자료로 켰어요'라고 했어요). 옛 DB가 든 앞
/// 폴더에서 되돌려요.
#[test]
fn interrupted_swap_then_bad_db_brings_old_back() {
    let old = old_server();
    let d = tempfile::tempdir().expect("임시 폴더");
    let start = |world: bool| {
        TestServer::start_with(Opts {
            jobs: false,
            world,
            data_dir: Some(d.path().to_path_buf()),
            ..Opts::default()
        })
    };
    let ts2 = start(true);
    let phone = [("samsung", "8880001", None)];
    seed::batch(&ts2, "창동", "stock", &phone, "2026-12-01");
    let units_before = count(&ts2, "units");
    assert!(units_before > 0);
    let cfg = ts2.state.cfg.clone();
    let (f, delta, b) = joined(&old, &cfg);
    restore::stage(&cfg, None, f, Some(delta), b, "door", T0)
        .unwrap_or_else(|e| panic!("맞추기: {e:?}"));
    let staged = cfg.restore_dir().join("staged").join("restored.sqlite");
    fs::write(staged, [7u8; 4096]).expect("깨뜨리기");
    drop(ts2);
    let db_dir = d.path().join("db");
    let moved = db_dir.join("before-restore-20261205-020000");
    fs::create_dir_all(&moved).expect("앞 폴더");
    fs::rename(cfg.db_path(), moved.join("goodphone.sqlite")).expect("옛 DB 옮기기");
    let ts2 = start(false);
    assert_eq!(count(&ts2, "units"), units_before, "옛 자료가 아니에요");
    assert_eq!(restore::failed_dirs(&cfg).len(), 1);
    assert!(!pending(&cfg).exists());
    assert_eq!(dirs_starting(&db_dir, "before-restore-"), [moved]);
}

/// 앞 번에 옮기다 꺼졌으면 그 폴더에 이어서 옮겨요(남은 `-wal`도 그 DB의 것이에요). 제자리에 DB가 있으면(끊기지 않은 여느
/// 되살리기) 앞 되살리기의 폴더를 건드리지 않고 새 폴더로 옮겨요.
#[test]
fn swap_goes_on_in_the_folder_it_started() {
    for cut in [true, false] {
        let d = tempfile::tempdir().expect("임시 폴더");
        let cfg = ServerConfig::new(d.path().to_path_buf());
        let db_dir = d.path().join("db");
        let first = db_dir.join("before-restore-20261201-020000");
        let last = db_dir.join("before-restore-20261205-020000");
        let staged = cfg.restore_dir().join("staged");
        for dir in [&first, &last, &staged] {
            fs::create_dir_all(dir).expect("폴더");
        }
        let put = |path: PathBuf, text: &str| fs::write(path, text).expect("쓰기");
        put(pending(&cfg), "{}");
        put(staged.join("restored.sqlite"), "restored");
        put(first.join("goodphone.sqlite"), "first");
        put(last.join("goodphone.sqlite"), "last");
        put(db_dir.join("goodphone.sqlite-wal"), "wal");
        if !cut {
            put(cfg.db_path(), "live");
        }
        let applied = restore::apply_pending(&cfg, T0).expect("바꿔 넣기");
        let restore::Applied::Applied { before } = applied else {
            panic!("{applied:?}");
        };
        let read = |path: PathBuf| fs::read_to_string(path).expect("읽기");
        assert_eq!(before == last, cut, "{}", before.display());
        assert_eq!(
            read(before.join("goodphone.sqlite")),
            if cut { "last" } else { "live" }
        );
        assert_eq!(read(before.join("goodphone.sqlite-wal")), "wal");
        assert_eq!(read(cfg.db_path()), "restored");
        assert_eq!(read(last.join("goodphone.sqlite")), "last");
        assert_eq!(read(first.join("goodphone.sqlite")), "first");
        let dirs = dirs_starting(&db_dir, "before-restore-").len();
        assert_eq!(dirs, if cut { 2 } else { 3 }, "빈 폴더를 남기지 않아요");
        assert!(!pending(&cfg).exists());
    }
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

/// 점검 MFLOWOPS-4: 폴더로 되살릴 때(메뉴 3) 사진 폴더(photos-…) 하나가 온전하지 않아도(조각이 빠짐) 그 폴더만
/// 건너뛰고 되살려요. 자료(DB)는 그대로 되살아나고, 메뉴 3은 건너뛴 폴더 이름을 말해요.
#[test]
fn folder_restore_skips_a_broken_photos_folder() {
    let old = old_server();
    // 두 번째 사진 묶음(바뀐 줄 백업 뒤에 받은 사진 하나).
    let t = KST_1205 + 4 * HOUR + 3 * MIN;
    old.ts.clock.set(t);
    photo(&old.ts, "old-3", 1600, t);
    let photos2 = old
        .ts
        .run(bundles::run_photos(&old.ts.state))
        .unwrap_or_else(|e| panic!("사진 묶음: {e:?}"))
        .expect("새 사진이 있어요");
    assert_ne!(photos2.backup_id, old.photos.backup_id);
    let copy = copy_local(&old);
    fs::remove_file(copy.path().join(&photos2.backup_id).join("part-00001")).expect("조각 지우기");
    let d = tempfile::tempdir().expect("임시 폴더");
    let cfg = ServerConfig::new(d.path().to_path_buf());
    let staged = restore::stage_from_folder(&cfg, copy.path(), T0)
        .unwrap_or_else(|e| panic!("폴더에서: {e:?}"));
    assert_eq!(staged.backup_id, old.delta.backup_id);
    assert_eq!(staged.photos_skipped, vec![photos2.backup_id.clone()]);
    let names = staged_photos(&cfg);
    for sha in &old.photo_sha {
        assert!(
            names.contains(&format!("{sha}.jpg")),
            "온전한 사진 폴더의 사진"
        );
    }
    let ts3 = TestServer::start_with(Opts {
        data_dir: Some(d.path().to_path_buf()),
        world: false,
        jobs: false,
        door: Some(old.ts.door.clone()),
        clock: Some(old.ts.clock.clone()),
        ..Opts::default()
    });
    for table in ["units", "batches", "events", "suppliers"] {
        assert_eq!(rows(&ts3, table), rows(&old.ts, table), "{table}");
    }
    drop(ts3);
    // 메뉴 3(`restore` 명령)은 건너뛴 폴더를 말해요.
    let d2 = tempfile::tempdir().expect("임시 폴더");
    let (code, stdout, stderr) = restore_cli(copy.path(), d2.path());
    assert_eq!(code, Some(0), "{stderr}");
    assert!(stdout.contains("되살릴 준비가 됐어요"), "{stdout}");
    assert!(stdout.contains("사진 폴더 1개"), "{stdout}");
    assert!(stdout.contains(&photos2.backup_id), "{stdout}");
    // 건너뛰는 것은 둘(입구로 되살릴 때와 같은 `PHOTO_SKIP_MAX`)까지예요. 셋째가 또 온전하지 않으면 지금처럼 멈춰요.
    let t = t + MIN;
    old.ts.clock.set(t);
    photo(&old.ts, "old-4", 1650, t);
    let photos3 = old
        .ts
        .run(bundles::run_photos(&old.ts.state))
        .unwrap_or_else(|e| panic!("사진 묶음: {e:?}"))
        .expect("새 사진이 있어요");
    let broken = |ids: &[&str]| {
        let dir = copy_local(&old);
        for id in ids {
            fs::remove_file(dir.path().join(id).join("part-00001")).expect("조각 지우기");
        }
        dir
    };
    let two = broken(&[&old.photos.backup_id, &photos3.backup_id]);
    let d3 = tempfile::tempdir().expect("임시 폴더");
    let staged =
        restore::stage_from_folder(&ServerConfig::new(d3.path().to_path_buf()), two.path(), T0)
            .unwrap_or_else(|e| panic!("폴더에서: {e:?}"));
    assert_eq!(
        staged.photos_skipped,
        vec![old.photos.backup_id.clone(), photos3.backup_id.clone()]
    );
    let three = broken(&[
        &old.photos.backup_id,
        &photos2.backup_id,
        &photos3.backup_id,
    ]);
    let d4 = tempfile::tempdir().expect("임시 폴더");
    let cfg4 = ServerConfig::new(d4.path().to_path_buf());
    assert_eq!(
        restore::stage_from_folder(&cfg4, three.path(), T0).err(),
        Some(RestoreErr::Code("parts_missing".to_string()))
    );
    assert!(!pending(&cfg4).exists());
    // 자료 쪽 폴더(delta-…)가 깨진 것은 그대로 멈춰요.
    let part = copy.path().join(&old.delta.backup_id).join("part-00001");
    let mut bytes = fs::read(&part).expect("조각");
    bytes[10] ^= 0x01;
    fs::write(&part, bytes).expect("쓰기");
    let d5 = tempfile::tempdir().expect("임시 폴더");
    let cfg5 = ServerConfig::new(d5.path().to_path_buf());
    assert_eq!(
        restore::stage_from_folder(&cfg5, copy.path(), T0).err(),
        Some(RestoreErr::Code("bad_hash".to_string()))
    );
}

/// 점검 MFLOWOPS-5: 가장 새 전체 백업(db-…) 폴더가 온전하지 않아 앞선 전체와 그 바뀐 줄로 되살리면, 고르는 것은
/// 그대로 두고 메뉴 3이 건너뛴 전체 백업의 이름과 어느 때까지만 되살리는지 말해요.
#[test]
fn folder_restore_names_a_broken_newer_full() {
    let old = old_server();
    let st = &old.ts.state;
    // 다음 날 새벽의 전체 백업(B). 그 뒤 바뀐 줄은 없어서 폴더에는 A의 delta-…만 있어요.
    old.ts.clock.set(KST_1205 + DAY + 4 * HOUR);
    let full2 = old
        .ts
        .run(full::run_full(st))
        .unwrap_or_else(|e| panic!("둘째 전체 백업: {e:?}"));
    assert!(full2.backup_id > old.full.backup_id, "이름 차례 = 때 차례");
    let copy = copy_local(&old);
    fs::remove_file(copy.path().join(&full2.backup_id).join("part-00001")).expect("조각 지우기");
    let d = tempfile::tempdir().expect("임시 폴더");
    let cfg = ServerConfig::new(d.path().to_path_buf());
    let staged = restore::stage_from_folder(&cfg, copy.path(), T0)
        .unwrap_or_else(|e| panic!("폴더에서: {e:?}"));
    assert_eq!(staged.backup_id, old.delta.backup_id, "고르는 것은 그대로");
    assert_eq!(staged.skipped_newer_full, Some(full2.backup_id.clone()));
    let d2 = tempfile::tempdir().expect("임시 폴더");
    let (code, stdout, stderr) = restore_cli(copy.path(), d2.path());
    assert_eq!(code, Some(0), "{stderr}");
    assert!(stdout.contains(&old.delta.backup_id), "{stdout}");
    assert!(
        stdout.contains(&format!(
            "가장 새 전체 백업({})이 온전하지 않아 12월 5일 4시 1분 백업까지만 되살려요",
            full2.backup_id
        )),
        "{stdout}"
    );
    assert!(
        stdout.contains("다시 내려받아 풀고 메뉴 3을 다시 해요"),
        "{stdout}"
    );
    // 앞선 전체만으로 되살려도(바뀐 줄 폴더 없음) 같은 말만 해요. '가장 새 백업이에요'·'delta-…를 넣고' 같은 말과
    // 섞지 않아요.
    fs::remove_dir_all(copy.path().join(&old.delta.backup_id)).expect("바뀐 줄 폴더 지우기");
    let d5 = tempfile::tempdir().expect("임시 폴더");
    let (code, stdout, stderr) = restore_cli(copy.path(), d5.path());
    assert_eq!(code, Some(0), "{stderr}");
    assert!(stdout.contains(&old.full.backup_id), "{stdout}");
    assert!(
        stdout.contains(&format!(
            "가장 새 전체 백업({})이 온전하지 않아 12월 5일 4시 0분 백업까지만 되살려요",
            full2.backup_id
        )),
        "{stdout}"
    );
    assert!(!stdout.contains("못 찾아서"), "{stdout}");
    assert!(!stdout.contains("가장 새 백업이에요"), "{stdout}");
    // 온전한 폴더만 있으면 그 말은 하지 않아요.
    let whole = copy_local(&old);
    let d3 = tempfile::tempdir().expect("임시 폴더");
    let staged = restore::stage_from_folder(
        &ServerConfig::new(d3.path().to_path_buf()),
        whole.path(),
        T0,
    )
    .unwrap_or_else(|e| panic!("폴더에서: {e:?}"));
    assert_eq!(staged.backup_id, full2.backup_id);
    assert_eq!(staged.skipped_newer_full, None);
    let d4 = tempfile::tempdir().expect("임시 폴더");
    let (code, stdout, stderr) = restore_cli(whole.path(), d4.path());
    assert_eq!(code, Some(0), "{stderr}");
    assert!(!stdout.contains("온전하지 않아"), "{stdout}");
}

/// 드라이브에 다 모인 백업들의 이름(이름 차례).
fn complete_on_drive(ts: &TestServer, prefix: &str) -> Vec<String> {
    ts.door
        .drive_backups()
        .into_iter()
        .filter(|f| f.manifest.is_some() && f.backup_id.starts_with(prefix))
        .map(|f| f.backup_id)
        .collect()
}

/// 새벽 전체(F2)는 드라이브에 다 올라갔는데 마침(`backup_done`)의 답만 못 받아 PC 장부에는 실패로 남고, 그날의 10분
/// 백업이 앞선 전체(F1 = `old.full`)를 바탕으로 한 때(점검 OPSSAFE-1). → (옛 서버, F2의 이름, 그 뒤의 10분 백업)
fn lost_done_answer() -> (Old, String, Manifest) {
    let old = old_server();
    let st = &old.ts.state;
    let t = KST_1205 + DAY + 4 * HOUR;
    old.ts.clock.set(t);
    seed::supplier(&old.ts, "밤사이거래처", None);
    old.ts.door.set_op_mode("backup_done", FakeMode::LostAnswer);
    let code = old.ts.run(full::run_full(st)).err().map(|e| e.code());
    assert_eq!(code.as_deref(), Some("unreachable"));
    old.ts.door.set_op_mode("backup_done", FakeMode::Normal);
    let fulls = complete_on_drive(&old.ts, "db-");
    assert_eq!(fulls.len(), 2, "F2도 드라이브에는 다 모였어요: {fulls:?}");
    let full2 = fulls[1].clone();
    assert!(full2 > old.full.backup_id);
    let t = t + 20 * MIN;
    old.ts.clock.set(t);
    seed::supplier(&old.ts, "마지막거래처", None);
    let plan = delta::delta_due(st, t).expect("바뀜 있음");
    let delta2 = old
        .ts
        .run(delta::run_delta(st, plan))
        .unwrap_or_else(|e| panic!("바뀐 줄 백업: {e:?}"));
    assert_eq!(
        delta2.base_backup_id.as_deref(),
        Some(old.full.backup_id.as_str()),
        "PC는 F2가 실패한 줄 알아서 F1을 바탕으로 해요"
    );
    (old, full2, delta2)
}

/// 되살린 서버의 자료가 옛 서버의 지금 자료와 같아요(마지막 10분 백업 때까지).
fn same_as_live(back: &TestServer, old: &Old) {
    for table in TABLES {
        assert_eq!(rows(back, table), rows(&old.ts, table), "{table}");
    }
    assert!(
        rows(back, "suppliers")
            .iter()
            .any(|r| r.contains("마지막거래처")),
        "마지막 10분 백업의 줄이 빠졌어요"
    );
}

/// 데이터 폴더에 맞춰 둔 것을 켜요(같은 가짜 입구 · 시계).
fn boot(old: &Old, data: &Path) -> TestServer {
    TestServer::start_with(Opts {
        data_dir: Some(data.to_path_buf()),
        world: false,
        jobs: false,
        door: Some(old.ts.door.clone()),
        clock: Some(old.ts.clock.clone()),
        ..Opts::default()
    })
}

/// 점검 OPSSAFE-1: 마침의 답만 못 받은 새 전체(F2)로 되살려도, 앞선 전체(F1)를 바탕으로 한 그날의 10분 백업까지 더해요.
#[test]
fn restore_from_door_keeps_the_delta_of_an_older_full() {
    let (old, full2, delta2) = lost_done_answer();
    let ts2 = new_server(&old);
    set_door(&ts2, DOOR_URL, DOOR_KEY);
    let list = ts2
        .run(ts2.state.door.call_without_epoch(
            "backup_list",
            json!({"admin_pin": ADMIN_PIN}),
            CallClass::Person,
        ))
        .expect("목록");
    let pick = restore::pick_from_list(&list, None).expect("고를 것");
    assert_eq!(pick.full, full2);
    assert_eq!(pick.delta.as_deref(), Some(delta2.backup_id.as_str()));
    let p = start_and_wait(&ts2, pick);
    assert_eq!(p.state, "staged", "{:?}", p.error);
    let lines = ts2.log.lines();
    assert!(
        !lines.iter().any(|l| l.contains("restore_delta_skipped")),
        "{lines:?}"
    );
    wait_until("멈춤 3", 10, || {
        ts2.state.core.exit_requested() == Some(3)
    });
    let ts2 = ts2.restart();
    same_as_live(&ts2, &old);
    let restored = kv(&ts2, "ops_restored").expect("ops_restored");
    assert_eq!(restored["backup_at"], json!(delta2.created_at));
}

/// 점검 OPSSAFE-1: 메뉴 3(폴더)도 같아요. 앞선 전체(F1) 폴더를 받지 않았어도(안내서는 '가장 새 db-… 폴더'만 받으라고
/// 해요) 10분 백업을 더하고, '다시 할 것은 없어요'라고 하지 않아요.
#[test]
fn folder_restore_keeps_the_delta_of_an_older_full() {
    let (old, full2, delta2) = lost_done_answer();
    let copy = copy_local(&old);
    assert!(copy.path().join(&full2).join("manifest.json").is_file());
    let check = |what: &str| {
        let d = tempfile::tempdir().expect("임시 폴더");
        let (code, stdout, stderr) = restore_cli(copy.path(), d.path());
        assert_eq!(code, Some(0), "{what}: {stderr}");
        assert!(
            stdout.contains(&format!("되살릴 준비가 됐어요({}).", delta2.backup_id)),
            "{what}: {stdout}"
        );
        assert!(stdout.contains("12월 6일 4시 20분"), "{what}: {stdout}");
        assert!(!stdout.contains("다시 할 것은 없어요"), "{what}: {stdout}");
        assert!(!stdout.contains("전체 백업까지만"), "{what}: {stdout}");
        same_as_live(&boot(&old, d.path()), &old);
    };
    check("F1 폴더도 있음");
    fs::remove_dir_all(copy.path().join(&old.full.backup_id)).expect("F1 폴더 지우기");
    check("F1 폴더가 없음");

    // 그 바뀐 줄 폴더가 깨졌으면(쓸 것인데 온전하지 않음) 전체만으로 되살리지 않고 멈춰요. 다시 내려받으면 돼요.
    let part = copy.path().join(&delta2.backup_id).join("part-00001");
    let mut bytes = fs::read(&part).expect("조각");
    bytes[10] ^= 0x01;
    fs::write(&part, bytes).expect("쓰기");
    let d = tempfile::tempdir().expect("임시 폴더");
    let cfg = ServerConfig::new(d.path().to_path_buf());
    assert_eq!(
        restore::stage_from_folder(&cfg, copy.path(), T0).err(),
        Some(RestoreErr::Code("bad_hash".to_string()))
    );
    assert!(!pending(&cfg).exists());
}

/// 점검 OPSSAFE-1: 고른 전체보다 뒤에서 시작한 바뀐 줄(`from_chg`가 그 전체의 `chg_max`보다 큼)은 사이가 비어서 더하지
/// 않아요. 실패로 만들지 않고 전체만으로 되살리고, 로그에 한 줄을 남겨요.
#[test]
fn a_delta_that_starts_after_the_full_is_not_applied() {
    let old = old_server();
    let st = &old.ts.state;
    // 둘째 날: 바뀐 것 → 전체(F2) → 바뀐 것 → 10분 백업(바탕 F2). F2는 드라이브에서 사람이 지웠어요.
    let t = KST_1205 + DAY + 4 * HOUR;
    old.ts.clock.set(t);
    seed::supplier(&old.ts, "밤사이거래처", None);
    let full2 = old
        .ts
        .run(full::run_full(st))
        .unwrap_or_else(|e| panic!("둘째 전체 백업: {e:?}"));
    old.ts.clock.set(t + MIN);
    seed::supplier(&old.ts, "마지막거래처", None);
    let plan = delta::delta_due(st, t + MIN).expect("바뀜 있음");
    let delta2 = old
        .ts
        .run(delta::run_delta(st, plan))
        .unwrap_or_else(|e| panic!("둘째 바뀐 줄 백업: {e:?}"));
    assert_eq!(
        delta2.base_backup_id.as_deref(),
        Some(full2.backup_id.as_str())
    );
    let ts2 = new_server_gap(&old, Duration::from_millis(20));
    set_door(&ts2, DOOR_URL, DOOR_KEY);
    let pick = Pick {
        epoch: old.ts.state.settings.epoch(),
        full: old.full.backup_id.clone(),
        delta: Some(delta2.backup_id.clone()),
        photos: Vec::new(),
    };
    let p = start_and_wait(&ts2, pick);
    assert_eq!(p.state, "staged", "{:?}", p.error);
    let text = fs::read_to_string(pending(&ts2.state.cfg)).expect("pending.json");
    let v: Value = serde_json::from_str(&text).expect("JSON");
    assert_eq!(v["backup_id"], json!(old.full.backup_id), "전체만으로");
    assert_eq!(v["backup_at"], json!(old.full.created_at));
    let lines = ts2.log.lines();
    let told: Vec<&String> = lines
        .iter()
        .filter(|l| l.contains("restore_delta_skipped"))
        .collect();
    assert_eq!(told.len(), 1, "{lines:?}");
    assert!(told[0].contains(&delta2.backup_id), "{told:?}");
    wait_until("멈춤 3", 10, || {
        ts2.state.core.exit_requested() == Some(3)
    });
    let ts2 = ts2.restart();
    let names = rows(&ts2, "suppliers");
    for gone in ["되살림거래처", "밤사이거래처", "마지막거래처"] {
        assert!(!names.iter().any(|r| r.contains(gone)), "{gone}: {names:?}");
    }

    // 폴더로도 같아요: 앞선 전체(F1)와 뒤에서 시작한 바뀐 줄만 있으면 전체만으로 되살리고 빠진 db-… 폴더를 말해요. 쓸 수
    // 있는 앞선 바뀐 줄(F1의 것)이 같이 있으면, 못 쓰는 더 새 것에 가려지지 않고 그것을 더해요.
    let local = st.cfg.backup_dir().join("local");
    let part = tempfile::tempdir().expect("임시 폴더");
    for id in [&old.full.backup_id, &delta2.backup_id] {
        copy_dir(&local.join(id), &part.path().join(id));
    }
    let stage = |folder: &Path| {
        let d = tempfile::tempdir().expect("임시 폴더");
        restore::stage_from_folder(&ServerConfig::new(d.path().to_path_buf()), folder, T0)
            .unwrap_or_else(|e| panic!("폴더에서: {e:?}"))
            .backup_id
    };
    assert_eq!(stage(part.path()), old.full.backup_id);
    assert_eq!(
        restore::deltas_left(part.path(), &old.full.backup_id),
        restore::DeltaLeft::Newer(full2.backup_id.clone())
    );
    copy_dir(
        &local.join(&old.delta.backup_id),
        &part.path().join(&old.delta.backup_id),
    );
    assert_eq!(stage(part.path()), old.delta.backup_id);
    // 그 못 쓰는 것이 깨져 있어도(더 새 전체 폴더도 목록 파일이 깨짐) 멈추지 않고 앞선 것으로 되살려요(예전 그대로).
    let piece = part.path().join(&delta2.backup_id).join("part-00001");
    let mut bytes = fs::read(&piece).expect("조각");
    bytes[10] ^= 0x01;
    fs::write(&piece, bytes).expect("쓰기");
    assert_eq!(stage(part.path()), old.delta.backup_id);
    let broken = part.path().join(&full2.backup_id);
    fs::create_dir_all(&broken).expect("폴더");
    fs::write(broken.join("manifest.json"), b"{").expect("쓰기");
    assert_eq!(stage(part.path()), old.delta.backup_id);
}

/// 점검 OPSSAFE-1: 시계가 앞섰던 날에 지은 전체는 이름이 앞날이라 이름 차례로는 늘 맨 앞이에요. 이름이 아니라 바뀜
/// 번호(`chg_max`)가 가장 큰 전체를 골라요(입구 · 폴더 모두).
#[test]
fn a_full_named_in_the_future_does_not_win() {
    let old = old_server();
    let st = &old.ts.state;
    // PC 시계가 이틀 앞선 채로 전체 하나 → 시계를 고친 뒤 바뀐 것 → 제 날짜의 전체.
    let t = KST_1205 + 5 * HOUR;
    old.ts.clock.set(t + 2 * DAY);
    let future = old
        .ts
        .run(full::run_full(st))
        .unwrap_or_else(|e| panic!("앞날 이름의 전체: {e:?}"));
    old.ts.clock.set(t);
    seed::supplier(&old.ts, "마지막거래처", None);
    let right = old
        .ts
        .run(full::run_full(st))
        .unwrap_or_else(|e| panic!("제 날짜의 전체: {e:?}"));
    assert!(future.backup_id > right.backup_id, "이름 차례로는 앞날이 먼저");
    assert!(future.chg_max < right.chg_max);
    let list = old
        .ts
        .run(st.door.call_without_epoch(
            "backup_list",
            json!({"admin_pin": ADMIN_PIN}),
            CallClass::Person,
        ))
        .expect("목록");
    let pick = restore::pick_from_list(&list, None).expect("고를 것");
    assert_eq!(pick.full, right.backup_id);
    assert_eq!(pick.delta, None, "그 전체보다 앞선 바뀐 줄은 받지 않아요");
    let copy = copy_local(&old);
    let d = tempfile::tempdir().expect("임시 폴더");
    let (code, stdout, stderr) = restore_cli(copy.path(), d.path());
    assert_eq!(code, Some(0), "{stderr}");
    assert!(stdout.contains(&right.backup_id), "{stdout}");
    assert!(stdout.contains("가장 새 백업이에요"), "{stdout}");
    same_as_live(&boot(&old, d.path()), &old);
    // 가장 새 것(제 날짜)이 온전하지 않으면 그 이름을 말하고 다음으로 바뀜 번호가 큰 것을 써요.
    fs::remove_file(copy.path().join(&right.backup_id).join("part-00001")).expect("조각 지우기");
    let d = tempfile::tempdir().expect("임시 폴더");
    let staged = restore::stage_from_folder(
        &ServerConfig::new(d.path().to_path_buf()),
        copy.path(),
        T0,
    )
    .unwrap_or_else(|e| panic!("폴더에서: {e:?}"));
    assert_eq!(staged.backup_id, future.backup_id);
    assert_eq!(staged.skipped_newer_full, Some(right.backup_id.clone()));
}

/// 손으로 지은 목록 파일로 백업 폴더 하나(조각 없음). `deltas_left`는 목록 파일만 봐요.
fn fake_folder(root: &Path, m: Value) {
    let dir = root.join(m["backup_id"].as_str().expect("이름"));
    fs::create_dir_all(&dir).expect("폴더");
    fs::write(dir.join("manifest.json"), m.to_string()).expect("쓰기");
}

/// 점검 OPSSAFE-1: '다시 할 것은 없어요'(`Older`)는 바뀐 줄이 정말 고른 전체보다 앞선 것(`chg_max <= 전체의 chg_max`)일
/// 때만이에요. 바탕 전체의 이름으로 짐작하지 않아요. 숫자가 없는 옛 백업은 예전처럼 이름 차례로 봐요.
#[test]
fn deltas_left_goes_by_number() {
    let e = "a".repeat(32);
    let full_name = |day: &str| format!("db-{day}-030000-{e}");
    let manifest = |id: &str, kind: &str, chg: Option<i64>, base: Option<&str>| {
        json!({
            "v": 1, "kind": kind, "backup_id": id, "epoch": e, "server": "b".repeat(32),
            "server_version": "0.0.0", "schema_version": 1, "created_at": T0, "chg_max": chg,
            "base_backup_id": base, "parts": [], "total_size": 0, "sha256": "c".repeat(64)
        })
    };
    let (f1, f2, f3) = (
        full_name("20261205"),
        full_name("20261206"),
        full_name("20261207"),
    );
    let (a, b) = (format!("delta-{e}-A"), format!("delta-{e}-B"));
    let left = |full_chg: Option<i64>, deltas: &[(&str, Option<i64>, &str)]| {
        let d = tempfile::tempdir().expect("임시 폴더");
        fake_folder(d.path(), manifest(&f2, "full", full_chg, None));
        for (id, chg, base) in deltas {
            fake_folder(d.path(), manifest(id, "delta", *chg, Some(base)));
        }
        restore::deltas_left(d.path(), &f2)
    };
    use restore::DeltaLeft::{Newer, Older};
    // 바탕의 이름은 앞섰어도 바뀐 줄이 전체보다 새것이면 '앞선 것'이 아니에요.
    assert_eq!(left(Some(10), &[(&a, Some(12), &f1)]), Newer(f1.clone()));
    // 바탕의 이름이 뒤여도(시계가 앞섰던 날의 이름) 바뀐 줄이 전체보다 앞서면 앞선 것이에요.
    assert_eq!(left(Some(10), &[(&a, Some(9), &f3)]), Older);
    assert_eq!(left(Some(10), &[(&a, Some(10), &f1)]), Older);
    // 새것이 둘이면 가장 새 바뀐 줄의 바탕을 말해요(그 폴더를 받아야 가장 새 것까지 돌아와요).
    assert_eq!(
        left(Some(10), &[(&a, Some(11), &f3), (&b, Some(12), &f1)]),
        Newer(f1.clone())
    );
    // 숫자가 없으면 이름 차례예요(예전 그대로).
    assert_eq!(left(None, &[(&a, Some(12), &f1)]), Older);
    assert_eq!(left(Some(10), &[(&a, None, &f1)]), Older);
    assert_eq!(left(Some(10), &[(&a, None, &f3)]), Newer(f3.clone()));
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
    // 점검 OPSSAFE-1: 바탕이 앞선 전체여도, 바뀐 줄이 고른 전체보다 새것이면(바뀜 번호 `chg_max`) 받아요.
    let numbered = |fulls: &[Option<i64>], delta: Option<i64>, base: &str| {
        let mut l = other.clone();
        let group = &mut l["epochs"][1];
        for (i, chg) in fulls.iter().enumerate() {
            group["fulls"][i]["chg_max"] = json!(chg);
        }
        group["delta"]["chg_max"] = json!(delta);
        group["delta"]["base_backup_id"] = json!(base);
        restore::pick_from_list(&l, None)
            .map(|p| (p.full, p.delta))
            .expect("고를 것")
    };
    let (new, older) = ("db-20261205-030500-e2", "db-20261204-030500-e2");
    let full_and = |full: &str| (full.to_string(), Some("delta-e2-A".to_string()));
    let only = |full: &str| (full.to_string(), None);
    assert_eq!(numbered(&[Some(20), Some(10)], Some(25), older), full_and(new));
    // 바뀐 줄이 고른 전체보다 새것이 아니면(같거나 앞섬), 또는 숫자를 모르면 전체만이에요.
    assert_eq!(numbered(&[Some(20), Some(10)], Some(20), older), only(new));
    assert_eq!(numbered(&[Some(20), Some(10)], Some(15), older), only(new));
    assert_eq!(numbered(&[Some(20), Some(10)], None, older), only(new));
    assert_eq!(numbered(&[None, Some(10)], Some(25), older), only(new));
    // 바탕이 고른 전체면 숫자가 없어도 예전 그대로 받아요.
    assert_eq!(numbered(&[None, None], None, new), full_and(new));
    assert_eq!(numbered(&[Some(20), Some(10)], Some(25), new), full_and(new));
    // 바탕이 목록에 없으면(지워졌어요) 일단 받아요. 묶음을 푼 뒤 다시 봐요.
    assert_eq!(
        numbered(&[Some(20), Some(10)], Some(25), "db-20261203-030500-e2"),
        full_and(new)
    );
    // 전체는 이름이 아니라 바뀜 번호가 가장 큰 것(시계가 앞섰던 날의 이름에 속지 않아요). 같거나 모르면 맨 앞이에요.
    assert_eq!(numbered(&[Some(10), Some(20)], Some(25), older), full_and(older));
    assert_eq!(numbered(&[Some(10), Some(20)], Some(25), new), full_and(older));
    assert_eq!(numbered(&[Some(20), Some(20)], Some(25), older), full_and(new));
    assert_eq!(numbered(&[None, Some(20)], None, new), full_and(new));
    assert_eq!(numbered(&[Some(10), None], Some(5), older), only(new));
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

/// `new_server`와 같되, 되살리기가 조각을 다시 받기 전에 쉬는 때를 정해요.
fn new_server_gap(old: &Old, gap: Duration) -> TestServer {
    TestServer::start_with(Opts {
        world: false,
        jobs: false,
        door: Some(old.ts.door.clone()),
        clock: Some(old.ts.clock.clone()),
        timing: Timing {
            restore_retry_gap: gap,
            ..Opts::default().timing
        },
        ..Opts::default()
    })
}

fn progress_of(ts: &TestServer) -> restore::Progress {
    ts.state
        .core
        .restore
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone()
}

/// 입구로 되살리기를 시작하고 `staged`나 `failed`가 될 때까지 기다려요.
fn start_and_wait(ts: &TestServer, pick: Pick) -> restore::Progress {
    let st = ts.state.clone();
    ts.run(async move { restore::start(&st, ADMIN_PIN.to_string(), pick) })
        .expect("시작");
    wait_until("되살리기 끝", 60, || {
        matches!(progress_of(ts).state, "staged" | "failed")
    });
    progress_of(ts)
}

fn door_pick(old: &Old) -> Pick {
    Pick {
        epoch: String::new(),
        full: old.full.backup_id.clone(),
        delta: Some(old.delta.backup_id.clone()),
        photos: vec![old.photos.backup_id.clone()],
    }
}

#[test]
fn photo_part_failure_does_not_abort() {
    // 점검 OPS-9 ①: 입구가 한 번 구글 오류 쪽을 줘도(다시 보내지 않는 실패) 조금 쉬었다 다시 받아요.
    let old = old_server();
    let parts = (old.full.parts.len() + old.delta.parts.len() + old.photos.parts.len()) as u32;
    let ts = new_server_gap(&old, Duration::from_millis(1500));
    set_door(&ts, DOOR_URL, DOOR_KEY);
    let gets = old.ts.door.count("backup_get");
    old.ts
        .door
        .set_op_mode("backup_get", FakeMode::NonJson(DoorState::OldDeploy));
    let st = ts.state.clone();
    let pick = door_pick(&old);
    ts.run(async move { restore::start(&st, ADMIN_PIN.to_string(), pick) })
        .expect("시작");
    wait_until("첫 실패", 30, || old.ts.door.count("backup_get") > gets);
    old.ts.door.set_op_mode("backup_get", FakeMode::Normal);
    wait_until("되살리기 끝", 60, || {
        matches!(progress_of(&ts).state, "staged" | "failed")
    });
    let p = progress_of(&ts);
    assert_eq!(p.state, "staged", "{:?}", p.error);
    assert_eq!((p.done, p.total, p.photos_skipped), (parts, parts, 0));
    assert!(pending(&ts.state.cfg).is_file());
    drop(ts);

    // ②: 사진 묶음 하나를 끝내 못 받으면 그 묶음만 건너뛰고 자료는 되살려요. 건너뛴 수와 이름을 남겨요.
    let ts = new_server_gap(&old, Duration::from_millis(20));
    set_door(&ts, DOOR_URL, DOOR_KEY);
    let gone = "photos-20261201-000000";
    let mut pick = door_pick(&old);
    pick.photos.push(gone.to_string());
    let p = start_and_wait(&ts, pick);
    assert_eq!(p.state, "staged", "{:?}", p.error);
    assert_eq!((p.done, p.total, p.photos_skipped), (parts, parts, 1));
    let lines = ts.log.lines();
    assert!(
        lines
            .iter()
            .any(|l| l.contains("restore_photo_skipped") && l.contains(gone)),
        "{lines:?}"
    );
    for line in &lines {
        assert!(!line.contains(ADMIN_PIN), "로그에 비밀번호: {line}");
    }
    wait_until("멈춤 3", 10, || ts.state.core.exit_requested() == Some(3));
    let ts = ts.restart();
    for table in TABLES {
        assert_eq!(rows(&ts, table), rows(&old.ts, table), "{table}");
    }
    for sha in &old.photo_sha {
        assert!(path_of(&ts.state.cfg, sha).is_file(), "받은 묶음의 사진");
    }
    drop(ts);

    // ②-2: 못 받은 사진 묶음이 둘을 넘으면(연결이 아예 끊긴 것) 건너뛰지 않고 실패해요. 다시 누르면 다 받아요.
    let ts = new_server_gap(&old, Duration::from_millis(20));
    set_door(&ts, DOOR_URL, DOOR_KEY);
    let mut pick = door_pick(&old);
    for day in ["01", "02", "03"] {
        pick.photos.push(format!("photos-202612{day}-000000"));
    }
    let p = start_and_wait(&ts, pick);
    assert_eq!(p.state, "failed");
    assert_eq!(p.error.as_deref(), Some("door:no_backup"));
    assert!(!pending(&ts.state.cfg).exists());
    let left: Vec<_> = fs::read_dir(restore::download_dir(&ts.state.cfg))
        .map(|d| d.collect())
        .unwrap_or_default();
    assert!(left.is_empty(), "받는 폴더가 비어야 해요");

    // ③: 전체 백업을 끝내 못 받으면(세 번 해 보고) 예전처럼 실패하고, 받던 것을 지워요.
    let gets = old.ts.door.count("backup_get");
    old.ts
        .door
        .set_op_mode("backup_get", FakeMode::NonJson(DoorState::OldDeploy));
    let p = start_and_wait(&ts, door_pick(&old));
    old.ts.door.set_op_mode("backup_get", FakeMode::Normal);
    assert_eq!(p.state, "failed");
    assert_eq!(p.error.as_deref(), Some("door:old_deploy"));
    assert_eq!(old.ts.door.count("backup_get") - gets, 3, "세 번 해 봐요");
    assert!(!pending(&ts.state.cfg).exists());
    let left: Vec<_> = fs::read_dir(restore::download_dir(&ts.state.cfg))
        .map(|d| d.collect())
        .unwrap_or_default();
    assert!(left.is_empty(), "받는 폴더가 비어야 해요");
    // 없는 전체 백업(다시 해도 소용없는 거절)은 한 번만 물어요.
    let gets = old.ts.door.count("backup_get");
    let p = start_and_wait(
        &ts,
        Pick {
            epoch: String::new(),
            full: "db-20261201-000000-00000000000000000000000000000000".to_string(),
            delta: None,
            photos: vec![old.photos.backup_id.clone()],
        },
    );
    assert_eq!(p.state, "failed");
    assert_eq!(p.error.as_deref(), Some("door:no_backup"));
    assert_eq!(old.ts.door.count("backup_get") - gets, 1);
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
