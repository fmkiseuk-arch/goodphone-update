//! Task 8: 사진 올리기 · 목록 다시 묻기 · 7일 정리.
mod support;

use goodphone_client::act::{ActRequest, ActUnit};
use goodphone_client::ids::sha256_hex;
use goodphone_client::outbox::{item_name, FixAction, HeldPhoto, Item, State};
use goodphone_client::photos::{LATER_DEFAULT_S, PHOTO_ASK_MS, PHOTO_KEEP_MS};
use goodphone_client::session::AppCore;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::Path;
use std::time::{Duration, Instant};
use support::app::{action_ok, device_key, direct, draft_with, galaxy, jpeg, logged_in, put_batch, received, stub_core, supplier_id};
use support::kit::{Kit, T0};
use support::stub::{closed_base, Reply, Stub, TestClock};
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

/// 폰마다 사진 하나씩인 묶음 하나를 스텁에 받게 하고(사진은 모두 기다리는 중) 돌려줘요.
fn stub_received_many(core: &AppCore, s: &Stub, scans: &Path, numbers: &[&str], seed: u8) -> (String, Vec<String>) {
    let files: Vec<_> = numbers.iter().zip(seed..).map(|(n, k)| (*n, jpeg(scans, &format!("label-{n}.jpg"), k))).collect();
    let shas: Vec<String> = files.iter().map(|(_, p)| sha_of(p)).collect();
    let id = draft_with(core, "SKT", files.iter().map(|(n, p)| with_photo(n, p)).collect(), Some(7));
    let mut ans = received(&id);
    ans["missing_photos"] = json!(shas);
    s.push(Reply::json(200, ans));
    core.register(&none()).ok().unwrap();
    assert_eq!(core.item(&id).unwrap().state, State::Received);
    (id, shas)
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

/// 서버에 닿지 않으면 남은 사진마다 기한을 다 기다리지 않고 그 펌프의 사진 올리기를 끝내요(다른 묶음의 사진도).
/// 사진은 모두 기다리는 중으로 남아서, 다음 펌프가 이어서 다 올려요.
#[test]
fn photo_pass_stops_at_the_first_dead_connection() {
    let s = Stub::start(vec![]);
    let t = TempDir::new();
    let scans = TempDir::new();
    let core = stub_core(&s.base(), t.path(), TestClock::at(T0));
    let (id, shas) = stub_received_many(&core, &s, scans.path(), &["0000251", "0000252", "0000253"], 51);
    let (id2, sha2) = stub_received(&core, &s, scans.path(), "0000254", 54);
    let rows = |core: &AppCore| -> Vec<(bool, i64)> {
        shas.iter().map(|x| held(core, &id, x)).chain([held(core, &id2, &sha2)]).collect()
    };

    core.set_api(&closed_base());
    core.pump();
    assert_eq!(core.calls("PUT"), 1, "첫 연결 실패에서 멈춰야 해요");
    assert_eq!(rows(&core), vec![(false, 0); 4]);
    assert_eq!(core.item(&id).unwrap().state, State::Received);

    core.set_api(&s.base());
    for _ in 0..4 {
        s.push(Reply::json(200, json!({"stored":true})));
    }
    core.pump();
    assert_eq!(core.calls("PUT"), 5);
    assert_eq!(rows(&core), vec![(true, 0); 4]);
}

/// 앞 입고의 사진을 올리는 중에 [등록]하면 펌프가 사진 사이에서 비켜 줘요: 새 입고를 남은 사진보다 먼저 보내고, 남은 사진은 다음
/// 펌프가 빠짐없이 올려요.
#[test]
fn register_goes_in_between_two_photos() {
    let s0 = Stub::start(vec![]);
    let t = TempDir::new();
    let scans = TempDir::new();
    let core = stub_core(&s0.base(), t.path(), TestClock::at(T0));
    let numbers = ["0000261", "0000262", "0000263", "0000264", "0000265"];
    let (id, shas) = stub_received_many(&core, &s0, scans.path(), &numbers, 61);
    let id2 = draft_with(&core, "SKT", vec![galaxy("0000266")], Some(7));
    // 사진에도 새 입고에도 맞는 답을 요청마다 조금 늦게 줘요.
    let mut both = received(&id2);
    both["stored"] = json!(true);
    let s = Stub::with_fallback(vec![], Reply::json(200, both).delay_ms(700));
    core.set_api(&s.base());

    std::thread::scope(|sc| {
        let p = sc.spawn(|| core.pump());
        let t0 = Instant::now();
        while s.seen().is_empty() && t0.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(core.register(&none()).ok().unwrap().state, State::Received);
        p.join().unwrap();
    });
    let methods = |s: &Stub| -> Vec<String> { s.seen().iter().map(|x| x.method.clone()).collect() };
    let seen = methods(&s);
    assert_eq!(seen.last().map(String::as_str), Some("POST"), "{seen:?}");
    assert!(seen.len() < 1 + shas.len(), "사진을 모두 올린 뒤에야 [등록]했어요: {seen:?}");

    core.pump();
    let seen = methods(&s);
    assert_eq!(seen.iter().filter(|m| *m == "PUT").count(), shas.len(), "{seen:?}");
    assert_eq!(seen.iter().filter(|m| *m == "POST").count(), 1);
    assert!(shas.iter().all(|x| held(&core, &id, x) == (true, 0)));
}

/// 사진 다섯 장을 올리는 펌프가 첫 장을 올리는 동안 줄 하나를 남겨요([등록] 또는 [처리]). 그 줄은 이 펌프가 보내지 못하지만, 펌프는 남은 사진을
/// 다 올리지 않고 거기서 멈춰요. 다음 펌프가 그 줄을 남은 사진보다 먼저 보내고, 사진도 빠짐없이 올려요.
fn row_saved_during_photos_goes_first(register: bool) {
    let s0 = Stub::start(vec![]);
    let (t, scans) = (TempDir::new(), TempDir::new());
    let core = stub_core(&s0.base(), t.path(), TestClock::at(T0));
    let (photos, shas) = stub_received_many(&core, &s0, scans.path(), &["0000271", "0000272", "0000273", "0000274", "0000275"], 71);
    // 사진에도 그 줄에도 맞는 답. 첫 장만 오래 걸려요: [등록]은 10초를 기다리다 그만두고, [처리]는 기다리지 않아요.
    let (id, mut ok, first_ms) = if register {
        let id = draft_with(&core, "SKT", vec![galaxy("0000276")], Some(7));
        let ok = received(&id);
        (id, ok, 14_000)
    } else {
        let id = "00000000-0000-4000-8000-0000000000a1".to_string();
        let ok = action_ok(&id, "sell");
        (id, ok, 1_500)
    };
    ok["stored"] = json!(true);
    let ok = Reply::json(200, ok);
    let s = Stub::with_fallback(vec![ok.clone().delay_ms(first_ms)], ok);
    core.set_api(&s.base());
    std::thread::scope(|sc| {
        let p = sc.spawn(|| core.pump());
        let t0 = Instant::now();
        while s.seen().is_empty() && t0.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(10));
        }
        if register {
            core.register(&none()).ok().unwrap();
        } else {
            let units = vec![ActUnit { brand: "samsung".into(), number: "0000276".into(), name: None }];
            core.act(ActRequest {
                action_id: id.clone(),
                kind: "sell".into(),
                units,
                to_place_id: None,
                reason: None,
                note: None,
                place_id: None,
                place_reason: None,
            })
            .unwrap();
        }
        assert_eq!(core.item(&id).unwrap().state, State::Sending);
        p.join().unwrap();
    });
    let methods = || s.seen().iter().map(|x| x.method.clone()).collect::<Vec<_>>();
    assert_eq!(methods(), ["PUT"], "남은 사진을 모두 올릴 때까지 새 줄이 기다렸어요");
    core.pump();
    assert_eq!(methods(), ["PUT", "POST", "PUT", "PUT", "PUT", "PUT"]);
    assert_eq!(core.item(&id).unwrap().state, State::Received);
    assert!(shas.iter().all(|x| held(&core, &photos, x) == (true, 0)));
}

#[test]
fn register_that_gave_up_goes_before_the_remaining_photos() {
    row_saved_during_photos_goes_first(true);
}

#[test]
fn act_during_photos_goes_before_the_remaining_photos() {
    row_saved_during_photos_goes_first(false);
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

/// [등록]은 사진 사본을 만든 뒤 줄을 저장해요. 그 사이에 같은 사진을 쓰던 다른 입고를 버리거나 7일 정리를 해도 그 사진은 남아요
/// ([등록]은 이제 펌프 잠금 없이 저장하니, 사진 지우기가 저장이 끝나기를 기다려요).
#[test]
fn photos_of_an_intake_being_saved_are_kept() {
    let (old_id, new_id) = ("00000000-0000-4000-8000-0000000000b1", "00000000-0000-4000-8000-0000000000b2");
    for by_pump in [false, true] {
        let t = TempDir::new();
        let scans = TempDir::new();
        let core = stub_core(&closed_base(), t.path(), TestClock::at(T0));
        let p = jpeg(scans.path(), "label-same.jpg", 71);
        let sha = sha_of(&p);
        let with_the_photo = |mut it: Item| {
            it.photos = vec![HeldPhoto { sha256: sha.clone(), kind: "label".into(), done: true, next_at: 0 }];
            core.store().write(&item_name(&it.batch_id), &it).unwrap();
        };
        assert_eq!(core.store().put_photo(&p).unwrap(), Some(sha.clone()));
        let mut old = put_batch(&core, old_id, &["0000271"], if by_pump { State::Received } else { State::NeedsFix }, T0);
        old.received_at = by_pump.then_some(T0 - PHOTO_KEEP_MS - 1);
        with_the_photo(old);
        std::thread::scope(|sc| {
            // [등록]이 저장하는 중: 사본은 이미 있어서 그대로 쓰고, 조금 뒤에 줄을 저장해요.
            let g = core.intake_lock();
            assert_eq!(core.store().put_photo(&p).unwrap(), Some(sha.clone()));
            let h = sc.spawn(|| {
                if by_pump {
                    core.pump();
                } else {
                    core.fix(old_id, FixAction::Discard { confirms: 2 }).unwrap();
                }
            });
            std::thread::sleep(Duration::from_millis(500));
            with_the_photo(put_batch(&core, new_id, &["0000272"], State::NeedsFix, T0));
            drop(g);
            h.join().unwrap();
        });
        assert!(core.store().photo_path(&sha).exists(), "저장하는 중인 입고의 사진을 지웠어요(펌프 {by_pump})");
        assert_eq!(core.item(old_id).is_some(), by_pump);
    }
}

/// 사진이 든 폰들을 [등록]했다가 막혀서 [고치기 → 초안으로]로 되돌려요. 폰마다의 사진 사본(sha)을 돌려줘요.
fn back_in_draft(core: &AppCore, s: &Stub, scans: &Path, numbers: &[&str], seed: u8) -> Vec<String> {
    let (id, shas) = blocked_with_photos(core, s, scans, numbers, seed);
    core.fix(&id, FixAction::BackToDraft).unwrap();
    assert!(core.item(&id).is_none() && core.draft().unwrap().phones.len() == numbers.len());
    shas
}

/// 사진이 든 폰들을 [등록]했는데 막힌 입고(고칠 것 있음)와 폰마다의 사진 사본(sha).
fn blocked_with_photos(core: &AppCore, s: &Stub, scans: &Path, numbers: &[&str], seed: u8) -> (String, Vec<String>) {
    let files: Vec<_> = numbers.iter().zip(seed..).map(|(n, k)| (*n, jpeg(scans, &format!("label-{n}.jpg"), k))).collect();
    let id = draft_with(core, "SKT", files.iter().map(|(n, p)| with_photo(n, p)).collect(), Some(7));
    s.push(err(409, "batch_blocked", json!({"units":[{"brand":"samsung","number":numbers[0],"message":"막힌 번호"}]})));
    core.register(&none()).ok().unwrap();
    assert_eq!(core.item(&id).unwrap().state, State::NeedsFix);
    (id, files.iter().map(|(_, p)| sha_of(p)).collect())
}

/// 그 사진 사본을 만든 때를 바꿔요(파일의 때는 진짜 시계라서 시험 시계에 맞춰요).
fn made_at(core: &AppCore, sha: &str, ms: i64) {
    let f = std::fs::File::options().write(true).open(core.store().photo_path(sha)).unwrap();
    f.set_modified(std::time::UNIX_EPOCH + Duration::from_millis(ms as u64)).unwrap();
}

/// LEFT-16: [고치기 → 초안으로]로 되돌린 초안을 버리거나 그 초안에서 폰을 빼면, 그 사진 사본은 어느 줄의 것도 아니라 다른 정리가 못 봐요.
/// 앱을 열 때 아무 데서도 안 쓰는 사본만 지워요. 살아 있는 초안과 보내기 대기의 것, 만든 지 1시간이 안 된 것은 남아요.
#[test]
fn photos_nobody_uses_are_dropped_on_open() {
    let s = Stub::with_fallback(vec![], Reply::text(500, "text/plain", "x"));
    let t = TempDir::new();
    let scans = TempDir::new();
    let clock = TestClock::at(T0);
    let core = stub_core(&s.base(), t.path(), clock.clone());
    let thrown = back_in_draft(&core, &s, scans.path(), &["0000281"], 81);
    core.draft_drop();
    let p = jpeg(scans.path(), "label-0000282.jpg", 82);
    let sending = draft_with(&core, "SKT", vec![with_photo("0000282", &p)], Some(7));
    core.register(&none()).ok().unwrap();
    assert_eq!(core.item(&sending).unwrap().state, State::Sending);
    let (stuck, blocked) = blocked_with_photos(&core, &s, scans.path(), &["0000283"], 83);
    // 예전 묶음은 초안 사본이 없어서 사진 목록만 가리켜요. 되돌릴 초안 사본은 앱 폴더 자리가 바뀌었어도 파일 이름으로 알아봐요.
    core.update_item(&sending, |x| x.draft = None).unwrap();
    core.update_item(&stuck, |x| {
        x.photos.clear();
        x.draft.as_mut().unwrap().phones[0].phone.photo = Some(format!("/other/photos/{}.jpg", blocked[0]));
    })
    .unwrap();
    let edited = back_in_draft(&core, &s, scans.path(), &["0000284", "0000285"], 84);
    let mut d = core.draft().unwrap();
    d.drop_phone("samsung", "0000284");
    d.declared_count = Some(1);
    core.draft_save(&d).unwrap();

    let photos = [
        ("버린 초안", thrown[0].clone()),
        ("초안에서 뺀 폰", edited[0].clone()),
        ("살아 있는 초안", edited[1].clone()),
        ("보내는 중", sha_of(&p)),
        ("고칠 것 있음", blocked[0].clone()),
    ];
    std::fs::write(core.store().photo_path("note"), "x").unwrap();
    photos.iter().for_each(|(_, sha)| made_at(&core, sha, T0));
    made_at(&core, "note", T0);
    let left = || photos.iter().filter(|(_, sha)| core.store().photo_path(sha).exists()).map(|(who, _)| *who).collect::<Vec<_>>();
    clock.add(3_600_000 - 1);
    core.app_opened();
    assert_eq!(left().len(), 5, "만든 지 1시간이 안 된 사본을 지웠어요: {:?}", left());
    clock.add(1);
    core.app_opened();
    assert_eq!(left(), vec!["살아 있는 초안", "보내는 중", "고칠 것 있음"]);
    assert!(core.store().photo_path("note").exists(), "사진 사본이 아닌 파일을 지웠어요");
    // 남은 것은 그대로 쓰여요: 초안의 사진은 다시 [등록]할 때 실려요.
    let it = core.register(&none()).ok().unwrap();
    assert_eq!((it.photos.len(), it.photos_lost), (1, 0));
}

/// LEFT-16: 읽지 못하는 입고나 초안이 있으면(새 판 앱이 쓴 파일) 그 사진인지 몰라요. 그동안은 하나도 지우지 않아요.
#[test]
fn unused_photos_wait_while_a_file_is_unreadable() {
    for file in ["outbox/00000000-0000-4000-8000-0000000000c1.json", "draft.json"] {
        let t = TempDir::new();
        let scans = TempDir::new();
        let core = stub_core(&closed_base(), t.path(), TestClock::at(T0));
        let sha = core.store().put_photo(&jpeg(scans.path(), "label-1.jpg", 91)).unwrap().unwrap();
        made_at(&core, &sha, T0 - 7_200_000);
        std::fs::create_dir_all(t.path().join("outbox")).unwrap();
        std::fs::write(t.path().join(file), format!("{{\"phones\":3,\"photos\":3,\"by\":\"{sha}\"}}")).unwrap();
        core.app_opened();
        assert!(core.store().photo_path(&sha).exists(), "{file}을 못 읽는데 사본을 지웠어요");
        std::fs::remove_file(t.path().join(file)).unwrap();
        core.app_opened();
        assert!(!core.store().photo_path(&sha).exists(), "{file}이 없어졌는데 주인 없는 사본이 남았어요");
    }
}

/// LEFT-16: [등록]은 이미 있는 사본을 다시 만들지 않고 그대로 써요. 그 줄을 저장하는 동안은 앱을 여는 정리도 기다려요.
#[test]
fn unused_photos_wait_for_an_intake_being_saved() {
    let t = TempDir::new();
    let scans = TempDir::new();
    let core = stub_core(&closed_base(), t.path(), TestClock::at(T0));
    let p = jpeg(scans.path(), "label-same.jpg", 92);
    let sha = core.store().put_photo(&p).unwrap().unwrap();
    made_at(&core, &sha, T0 - 7_200_000);
    std::thread::scope(|sc| {
        let g = core.intake_lock();
        assert_eq!(core.store().put_photo(&p).unwrap(), Some(sha.clone()));
        let h = sc.spawn(|| core.app_opened());
        std::thread::sleep(Duration::from_millis(500));
        let mut it = put_batch(&core, "00000000-0000-4000-8000-0000000000c2", &["0000291"], State::NeedsFix, T0);
        it.photos = vec![HeldPhoto { sha256: sha.clone(), kind: "label".into(), done: false, next_at: 0 }];
        core.store().write(&item_name(&it.batch_id), &it).unwrap();
        drop(g);
        h.join().unwrap();
    });
    assert!(core.store().photo_path(&sha).exists(), "저장하는 중인 입고의 사진을 지웠어요");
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
