//! 판매 ③ 계획 A Task 8: e2e 씨앗(`seed forms_demo` · `forms bg_drop`)과 저장소 지킴(진짜 위치표·서식지
//! 그림이 저장소에 없는지). 위치표·그림은 모두 지어낸 것이에요.

use goodphone_server::forms::kit;
use goodphone_server::testkit::{Http, Resp, TestServer};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Command;

const KIT: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/pc/test/forms-kit.json"
));

fn ok(r: &Resp) -> Value {
    assert_eq!(
        r.status,
        200,
        "{} {}",
        r.code(),
        String::from_utf8_lossy(&r.body)
    );
    r.json()
}

/// 판매 ①·② 씨앗 뒤의 서식지 씨앗.
fn seeded() -> TestServer {
    let ts = TestServer::start();
    ts.command("seed sales_demo").expect("sales_demo");
    ts.command("seed slips_demo").expect("slips_demo");
    assert_eq!(ts.command("seed forms_demo"), Ok("4".to_string()));
    ts
}

/// 위치표의 그림 번호(경로 차례).
fn ids() -> Vec<String> {
    kit::check(KIT).unwrap().bgs.into_values().collect()
}

fn bg(h: &Http, id: &str) -> Resp {
    h.get(&format!("/pc/forms/bg/{id}"))
}

/// 저장소 맨 위.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// 저장소에 올라간 파일(맨 위에서 본 경로).
fn tracked() -> Vec<String> {
    let out = Command::new("git")
        .args(["ls-files", "-z"])
        .current_dir(root())
        .output()
        .expect("git");
    assert!(out.status.success(), "git ls-files");
    String::from_utf8(out.stdout)
        .unwrap()
        .split('\0')
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect()
}

/// PNG 머리의 (가로, 세로).
fn png_size(b: &[u8]) -> (u32, u32) {
    assert_eq!(&b[..8], b"\x89PNG\r\n\x1a\n");
    assert_eq!(&b[12..16], b"IHDR");
    let n = |i: usize| u32::from_be_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]);
    (n(16), n(20))
}

#[test]
fn seed_forms_demo_ready() {
    let ts = seeded();
    let admin = ts.pc_admin();
    let st = ok(&admin.get("/pc/api/forms/status"));
    assert_eq!(st["bg"]["all"], 4);
    assert_eq!(st["bg"]["have"], 4);
    assert_eq!(st["bg"]["fetching"], false);
    for id in ids() {
        let r = bg(&admin, &id);
        assert_eq!(r.status, 200, "{id}");
        assert_eq!(r.header("content-type").as_deref(), Some("image/png"));
        assert_eq!(png_size(&r.body), (960, 1390));
    }
    let conf = ok(&admin.get("/pc/api/forms/conf"));
    let stores = conf["stores"].as_array().unwrap();
    assert!(!stores.is_empty());
    assert!(stores.iter().all(|s| s["phone"] == "02-000-0000"), "{conf}");
    let sk = conf["agencies"]["SK"].as_array().unwrap();
    assert!(
        sk.iter()
            .any(|a| a["name"] == "AB" && a["form"] == "에이비"),
        "{conf}"
    );
    // 두 번 해도 같아요.
    assert_eq!(ts.command("seed forms_demo"), Ok("4".to_string()));
}

#[test]
fn bg_drop_makes_404() {
    let ts = seeded();
    assert_eq!(ts.command("forms bg_drop 0"), Ok("ok".to_string()));
    let admin = ts.pc_admin();
    let ids = ids();
    assert_eq!(bg(&admin, &ids[0]).status, 404);
    for id in &ids[1..] {
        assert_eq!(bg(&admin, id).status, 200, "{id}");
    }
    let st = ok(&admin.get("/pc/api/forms/status"));
    assert_eq!(st["bg"]["have"], 3);
    assert_eq!(
        ts.command("forms bg_drop 9"),
        Err("bad arguments".to_string())
    );
    assert_eq!(
        ts.command("forms bg_drop x"),
        Err("bad arguments".to_string())
    );
    assert_eq!(ts.command("forms nope"), Err("bad arguments".to_string()));
}

#[test]
fn repo_has_no_real_kit() {
    let mut kits = Vec::new();
    for f in tracked().iter().filter(|f| f.ends_with(".json")) {
        let Ok(text) = std::fs::read_to_string(root().join(f)) else {
            continue;
        };
        let Ok(v) = serde_json::from_str::<Value>(&text) else {
            continue;
        };
        if v["kind"] == "gp-forms" {
            kits.push((f.clone(), v));
        }
    }
    let names: Vec<&str> = kits.iter().map(|(f, _)| f.as_str()).collect();
    assert_eq!(names, ["inventory/server/pc/test/forms-kit.json"]);
    let kit = &kits[0].1;
    assert!(kit["docs"].as_object().unwrap().len() <= 10);
    let info = kit::check(&serde_json::to_string(kit).unwrap()).unwrap();
    assert!(!info.bgs.is_empty());
    for path in info.bgs.keys() {
        assert!(path.starts_with("t/"), "{path}");
    }
}

#[test]
fn repo_has_no_form_images() {
    let files = tracked();
    let low: Vec<String> = files.iter().map(|f| f.to_ascii_lowercase()).collect();
    for f in &low {
        for ext in [".jpg", ".jpeg", ".webp"] {
            assert!(!f.ends_with(ext), "{f}");
        }
        if f.starts_with("inventory/server/pc/") {
            assert!(!f.ends_with(".png"), "{f}");
        }
    }
}
