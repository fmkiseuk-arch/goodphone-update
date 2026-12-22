//! Task 3: 앱 안 파일 · 설치 번호 · 열쇠.
mod support;

use goodphone_client::ids::{is_uuid_v4, sha256_hex};
use goodphone_client::store::{Keys, Local, Store, Unreadable};
use serde_json::Value;
use std::fs;
use std::path::Path;
use std::sync::Arc;
use support::TempDir;

fn tmp_files(dir: &Path) -> Vec<String> {
    let mut out = Vec::new();
    for e in fs::read_dir(dir).unwrap().flatten() {
        let p = e.path();
        if p.is_dir() {
            out.extend(tmp_files(&p));
        } else if p.to_string_lossy().ends_with(".tmp") {
            out.push(p.to_string_lossy().into_owned());
        }
    }
    out
}

#[test]
fn install_id_is_made_once() {
    let t = TempDir::new();
    let s = Store::open(t.path()).unwrap();
    let id = s.install_id().unwrap();
    assert!(is_uuid_v4(&id));
    assert_eq!(s.install_id().unwrap(), id);
    s.update_keys(|k| *k = Keys::default()).unwrap();
    let s2 = Store::open(t.path()).unwrap();
    assert_eq!(s2.install_id().unwrap(), id);
}

#[test]
fn write_is_atomic_and_round_trips() {
    let t = TempDir::new();
    fs::write(t.path().join("local.json.7-1.tmp"), b"{half").unwrap();
    let s = Store::open(t.path()).unwrap();
    assert!(!t.path().join("local.json.7-1.tmp").exists());
    let l = Local { seen_epochs: vec!["e1".into()], clock_offset_ms: Some(-1200), ..Local::default() };
    s.write("local.json", &l).unwrap();
    let back: Local = s.read("local.json").unwrap().unwrap();
    assert_eq!(back.seen_epochs, vec!["e1".to_string()]);
    assert_eq!(back.clock_offset_ms, Some(-1200));
    assert!(tmp_files(t.path()).is_empty());
    assert!(s.read::<Local>("none.json").unwrap().is_none());
}

#[test]
fn torn_file_is_set_aside_not_fatal() {
    for torn in [&b"{\"batch_id\":\"a\",\"bo"[..], &b""[..]] {
        let t = TempDir::new();
        let s = Store::open(t.path()).unwrap();
        fs::create_dir_all(t.path().join("outbox")).unwrap();
        fs::write(t.path().join("outbox/a.json"), torn).unwrap();
        fs::write(t.path().join("outbox/b.json"), br#"{"batch_id":"b"}"#).unwrap();
        assert_eq!(s.read::<Value>("outbox/a.json").err(), Some(Unreadable::Torn));
        assert!(!t.path().join("outbox/a.json").exists());
        let broken: Vec<_> = fs::read_dir(t.path().join("broken")).unwrap().flatten().collect();
        assert_eq!(broken.len(), 1);
        assert!(broken[0].file_name().to_string_lossy().starts_with("a.json."));
        assert_eq!(s.names("outbox"), vec!["b".to_string()]);
        assert!(s.read::<Value>("outbox/b.json").unwrap().is_some());
    }
}

#[test]
fn extra_or_missing_fields_still_read() {
    let t = TempDir::new();
    let s = Store::open(t.path()).unwrap();
    fs::write(t.path().join("local.json"), br#"{"seen_epochs":["a"],"future_field":1}"#).unwrap();
    let l = s.local();
    assert_eq!(l.seen_epochs, vec!["a".to_string()]);
    assert_eq!(l.base_url, None);
    assert_eq!(l.resent, (0, None));

    fs::write(t.path().join("local.json"), br#"{"seen_epochs":5}"#).unwrap();
    assert_eq!(s.read::<Local>("local.json").err(), Some(Unreadable::Shape));
    assert!(t.path().join("local.json").exists());
    assert!(!t.path().join("broken").exists() || fs::read_dir(t.path().join("broken")).unwrap().count() == 0);
    assert!(s.update_local(|l| l.clock_offset_ms = Some(1)).is_err(), "모양이 다른 파일 위에 쓰면 안 돼요");
    assert_eq!(fs::read(t.path().join("local.json")).unwrap(), br#"{"seen_epochs":5}"#);

    fs::create_dir_all(t.path().join("outbox")).unwrap();
    fs::write(t.path().join("outbox/c.json"), b"[1,2]").unwrap();
    #[derive(serde::Deserialize)]
    #[allow(dead_code)]
    struct Item {
        batch_id: String,
    }
    assert_eq!(s.read::<Item>("outbox/c.json").err(), Some(Unreadable::Shape));
    assert_eq!(s.unreadable("outbox"), 1);
    assert!(t.path().join("outbox/c.json").exists());
}

#[test]
fn updates_do_not_lose_each_other() {
    let t = TempDir::new();
    let s = Arc::new(Store::open(t.path()).unwrap());
    let hs: Vec<_> = (0..8)
        .map(|i| {
            let s = s.clone();
            std::thread::spawn(move || {
                for j in 0..100 {
                    s.update_local(|l| l.seen_epochs.push(format!("{i}-{j}"))).unwrap();
                }
            })
        })
        .collect();
    for h in hs {
        h.join().unwrap();
    }
    assert_eq!(s.local().seen_epochs.len(), 800);
    assert!(tmp_files(t.path()).is_empty());
}

/// 지울 것이 그사이 다른 것으로 바뀌었으면 남겨요(예: [등록]한 초안을 지우려는데 이미 새 초안이 있음).
#[test]
fn remove_if_only_removes_what_was_meant() {
    let t = TempDir::new();
    let s = Store::open(t.path()).unwrap();
    s.write("draft.json", &Value::from("새 초안")).unwrap();
    assert!(!s.remove_if::<Value>("draft.json", |v| v == "앞 초안").unwrap());
    assert_eq!(s.read::<Value>("draft.json").unwrap(), Some(Value::from("새 초안")));
    assert!(s.remove_if::<Value>("draft.json", |v| v == "새 초안").unwrap());
    assert_eq!(s.read::<Value>("draft.json").unwrap(), None);
    assert!(!s.remove_if::<Value>("draft.json", |_| true).unwrap(), "없는 파일은 지운 것이 아니에요");
}

#[test]
fn put_photo_checks_jpeg_and_size() {
    let t = TempDir::new();
    let s = Store::open(t.path()).unwrap();
    let mut jpeg = vec![0xFF, 0xD8, 0xFF, 0xE0];
    jpeg.extend((0..100u8).collect::<Vec<_>>());
    let src = t.path().join("label-1.jpg");
    fs::write(&src, &jpeg).unwrap();
    let sha = s.put_photo(&src).unwrap().unwrap();
    assert_eq!(sha, sha256_hex(&jpeg));
    assert_eq!(fs::read(s.photo_path(&sha)).unwrap(), jpeg);

    let png = t.path().join("x.png");
    fs::write(&png, b"\x89PNG\r\n\x1a\nxxxx").unwrap();
    assert_eq!(s.put_photo(&png).unwrap(), None);

    let mut big = vec![0xFF, 0xD8, 0xFF, 0xE0];
    big.resize(8_388_609, 7);
    let bigp = t.path().join("big.jpg");
    fs::write(&bigp, &big).unwrap();
    assert_eq!(s.put_photo(&bigp).unwrap(), None);
    assert_eq!(s.put_photo(&t.path().join("none.jpg")).unwrap(), None);

    s.drop_photo(&sha);
    assert!(!s.photo_path(&sha).exists());
}
