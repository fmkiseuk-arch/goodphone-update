//! Task 8: 사진 올리기 · 목록 다시 묻기 · 7일 정리.
mod support;

use goodphone_client::ids::sha256_hex;
use goodphone_client::outbox::{Item, State};
use goodphone_client::photos::{LATER_DEFAULT_S, PHOTO_ASK_MS, PHOTO_KEEP_MS};
use goodphone_client::session::AppCore;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::Path;
use support::app::{device_key, direct, draft_with, galaxy, jpeg, logged_in, received, stub_core, supplier_id};
use support::kit::{Kit, T0};
use support::stub::{Reply, Stub, TestClock};
use support::TempDir;

fn none() -> BTreeMap<String, String> {
    BTreeMap::new()
}

fn err(status: u16, code: &str, extra: Value) -> Reply {
    let mut e = json!({"code":code,"message":"m"});
    if let Value::Object(m) = extra {
        for (k, v) in m {
            e[k] = v;
        }
    }
    Reply::json(status, json!({ "error": e }))
}

fn sha_of(p: &Path) -> String {
    sha256_hex(&std::fs::read(p).unwrap())
}

/// 사진 하나(`label-…jpg`)가 든 폰.
fn with_photo(number: &str, photo: &Path) -> Value {
    let mut g = galaxy(number);
    g["photo"] = json!(photo.to_string_lossy());
    g
}

fn held(core: &AppCore, id: &str, sha: &str) -> (bool, i64) {
    let it: Item = core.item(id).unwrap();
    let p = it.photos.iter().find(|p| p.sha256 == sha).unwrap();
    (p.done, p.next_at)
}

fn seen_count(s: &Stub, method: &str, path: &str) -> usize {
    s.seen().iter().filter(|x| x.method == method && x.path == path).count()
}

/// 스텁에 묶음 하나를 받게 하고(`missing_photos` = 그 sha) 돌려줘요.
fn stub_received(core: &AppCore, s: &Stub, scans: &Path, number: &str, seed: u8) -> (String, String) {
    let p = jpeg(scans, &format!("label-{number}.jpg"), seed);
    let sha = sha_of(&p);
    let id = draft_with(core, "SKT", vec![with_photo(number, &p)], Some(7));
    let mut ans = received(&id);
    ans["missing_photos"] = json!([sha]);
    s.push(Reply::json(200, ans));
    core.register(&none()).ok().unwrap();
    assert_eq!(core.item(&id).unwrap().state, State::Received);
    (id, sha)
}

/// 앱을 열어요: `hello`·`me`는 503, 그다음 사진 목록에 `list`.
fn open_with_list(core: &AppCore, s: &Stub, list: Value) {
    s.push(err(503, "busy", json!({})));
    s.push(err(503, "busy", json!({})));
    s.push(Reply::json(200, list));
    core.app_opened();
}

#[test]
fn missing_photos_are_put_once() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, _c) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    let sid = supplier_id(&core);
    let scans = TempDir::new();
    let pa = jpeg(scans.path(), "label-a.jpg", 1);
    let pb = jpeg(scans.path(), "marked-b.jpg", 2);
    let id = draft_with(&core, "SKT", vec![with_photo("0000201", &pa), with_photo("0000202", &pb)], Some(sid));
    core.register(&none()).ok().unwrap();
    let it = core.item(&id).unwrap();
    assert_eq!(it.state, State::Received);
    assert_eq!(it.answer.as_ref().unwrap()["missing_photos"].as_array().unwrap().len(), 2);
    core.pump();
    assert_eq!(core.calls("PUT"), 2);
    assert!(core.item(&id).unwrap().photos.iter().all(|p| p.done));
    let a = direct(&kit).get(&format!("/api/v1/batches/{id}/photos"), Some(&device_key(&core)));
    let rows = a.json.as_ref().unwrap()["photos"].as_array().unwrap().clone();
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().all(|r| r["action"] == "skip"), "{rows:?}");

    // 같은 사진 파일을 쓰는 둘째 묶음: 서버가 이미 가져서 보내지 않아요.
    let id2 = draft_with(&core, "SKT", vec![with_photo("0000203", &pa)], Some(sid));
    core.register(&none()).ok().unwrap();
    let it2 = core.item(&id2).unwrap();
    assert_eq!(it2.state, State::Received);
    assert!(it2.answer.as_ref().unwrap()["missing_photos"].as_array().unwrap().is_empty());
    core.pump();
    assert_eq!(core.calls("PUT"), 2);
}

#[test]
fn photo_failures_never_touch_the_batch() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let scans = TempDir::new();
    let clock = TestClock::at(T0);
    let core = stub_core(&s.base(), t.path(), clock.clone());
    let (id, sha) = stub_received(&core, &s, scans.path(), "0000211", 11);
    let put = format!("/api/v1/photos/{sha}");
    let reset = |core: &AppCore| {
        core.update_item(&id, |it| {
            for p in &mut it.photos {
                p.done = false;
                p.next_at = 0;
            }
        })
        .unwrap();
    };

    s.push(err(400, "photo_bad", json!({})));
    core.pump();
    assert_eq!(seen_count(&s, "PUT", &put), 1);
    assert_eq!(held(&core, &id, &sha), (true, 0));
    assert_eq!(core.item(&id).unwrap().state, State::Received);

    reset(&core);
    s.push(err(413, "too_large", json!({})));
    core.pump();
    assert!(held(&core, &id, &sha).0);
    assert_eq!(core.item(&id).unwrap().state, State::Received);

    reset(&core);
    s.push(err(503, "disk_low", json!({"retry_after_s":120})));
    core.pump();
    assert_eq!(held(&core, &id, &sha), (false, T0 + 120_000));
    assert_eq!(core.item(&id).unwrap().state, State::Received);
    // 기다리는 동안에는 보내지 않아요.
    core.pump();
    assert_eq!(seen_count(&s, "PUT", &put), 3);

    reset(&core);
    s.push(err(503, "busy", json!({})));
    core.pump();
    assert_eq!(held(&core, &id, &sha), (false, T0 + LATER_DEFAULT_S * 1000));

    // 연결이 안 되거나 그 밖의 답이면 다음 펌프에 다시 해요.
    reset(&core);
    s.push(Reply::text(502, "text/html", "<html>bad gateway</html>"));
    core.pump();
    assert_eq!(held(&core, &id, &sha), (false, 0));
    assert_eq!(core.item(&id).unwrap().state, State::Received);

    let list = format!("/api/v1/batches/{id}/photos");
    let before = seen_count(&s, "GET", &list);
    s.push(err(409, "photo_not_wanted", json!({})));
    s.push(Reply::json(200, json!({"state":"pending","photos":[{"sha256":sha,"action":"skip"}]})));
    core.pump();
    assert!(held(&core, &id, &sha).0);
    assert_eq!(seen_count(&s, "GET", &list), before + 1);
    assert_eq!(core.item(&id).unwrap().state, State::Received);
}

#[test]
fn list_asked_hourly_on_open() {
    let s = Stub::with_fallback(vec![], Reply::text(500, "text/plain", "x"));
    let t = TempDir::new();
    let scans = TempDir::new();
    let clock = TestClock::at(T0);
    let core = stub_core(&s.base(), t.path(), clock.clone());
    let (id, sha) = stub_received(&core, &s, scans.path(), "0000221", 21);
    let list = format!("/api/v1/batches/{id}/photos");
    let answer = json!({"state":"pending","photos":[{"sha256":sha,"action":"send"}]});

    open_with_list(&core, &s, answer);
    let first = seen_count(&s, "GET", &list);
    assert_eq!(first, 1, "{:?}", s.seen().iter().map(|x| x.path.clone()).collect::<Vec<_>>());
    assert_eq!(held(&core, &id, &sha), (false, T0));

    clock.add(59 * 60_000);
    core.app_opened();
    assert_eq!(seen_count(&s, "GET", &list), 1);

    clock.add(2 * 60_000);
    core.app_opened();
    assert_eq!(seen_count(&s, "GET", &list), 2);
    assert!(PHOTO_ASK_MS == 3_600_000);
}

#[test]
fn photos_dropped_when_done_or_after_7_days() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let scans = TempDir::new();
    let clock = TestClock::at(T0);
    let core = stub_core(&s.base(), t.path(), clock.clone());

    // 목록이 확인됨 + skip → 파일을 지워요.
    let (id, sha) = stub_received(&core, &s, scans.path(), "0000231", 31);
    assert!(core.store().photo_path(&sha).exists());
    open_with_list(&core, &s, json!({"state":"confirmed","photos":[{"sha256":sha,"action":"skip"}]}));
    assert!(!core.store().photo_path(&sha).exists());
    assert!(held(&core, &id, &sha).0);

    // 7일이 지나면 사진 파일만 지우고 영수증은 남겨요.
    let (id2, sha2) = stub_received(&core, &s, scans.path(), "0000232", 32);
    let (id3, sha3) = stub_received(&core, &s, scans.path(), "0000233", 33);
    core.update_item(&id2, |it| it.photos.iter_mut().for_each(|p| p.done = true)).unwrap();
    core.update_item(&id3, |it| it.photos.iter_mut().for_each(|p| p.done = true)).unwrap();
    // 셋째 묶음의 사진은 지금 초안도 가리켜요.
    draft_with(&core, "SKT", vec![with_photo("0000234", &core.store().photo_path(&sha3))], Some(7));
    clock.add(PHOTO_KEEP_MS);
    core.pump();
    assert!(core.store().photo_path(&sha2).exists(), "꼭 7일에는 아직 남아요");
    clock.add(1);
    core.pump();
    assert!(!core.store().photo_path(&sha2).exists());
    assert_eq!(core.item(&id2).unwrap().state, State::Received, "영수증은 14일까지 남아요");
    assert!(core.store().photo_path(&sha3).exists(), "초안이 가리키는 사진은 남아요");
    assert!(core.item(&id3).is_some());
}

#[test]
fn disk_low_from_real_server() {
    let mut kit = Kit::start(&[]);
    let t = TempDir::new();
    let (core, clock) = logged_in(&mut kit, t.path(), "김시험", "0420", true);
    let sid = supplier_id(&core);
    let scans = TempDir::new();
    let p = jpeg(scans.path(), "label-d.jpg", 41);
    let sha = sha_of(&p);
    kit.cmd("disk 1000");
    let id = draft_with(&core, "SKT", vec![with_photo("0000241", &p)], Some(sid));
    core.register(&none()).ok().unwrap();
    assert_eq!(core.item(&id).unwrap().state, State::Received);
    core.pump();
    assert_eq!(core.item(&id).unwrap().state, State::Received);
    let (done, next_at) = held(&core, &id, &sha);
    assert!(!done);
    assert_eq!(next_at, T0 + 600_000);
    kit.cmd("disk 100000000000");
    clock.add(600_000);
    core.pump();
    assert!(held(&core, &id, &sha).0);
}
