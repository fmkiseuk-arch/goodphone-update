//! Task 1: 글 다듬기 · 주소 규칙 · 번호 모양 · 판 번호.
mod support;

use goodphone_client::address::address_ok;
use goodphone_client::ids::{is_uuid_v4, sha256_hex, uuid_v4};
use goodphone_client::text::{clean_raw, clean_text, normalize_number};
use goodphone_client::{build_domain, APP_VERSION, BUILD_URL, USER_AGENT};
use goodphone_core::{number_matches, number_of, Read};
use std::collections::HashSet;
use support::{apple_raw, galaxy_raw};

#[test]
fn clean_raw_drops_only_controls() {
    assert_eq!(clean_raw("\u{1d}0108800000000015\u{1d}21AB"), "0108800000000015".to_string() + "21AB");
    assert_eq!(clean_raw(" SMA175AA0000001 "), " SMA175AA0000001 ");
    assert_eq!(clean_raw("\u{7f}a\u{0}b\tc"), "abc");
    assert_eq!(clean_raw("가\u{1f}나"), "가나");
}

#[test]
fn clean_text_rules() {
    assert_eq!(clean_text("  비고\n둘째 줄\t끝 ", 200), Some("비고 둘째 줄 끝".into()));
    assert_eq!(clean_text("\n\t ", 200), None);
    assert_eq!(clean_text(&"가".repeat(250), 200).unwrap().chars().count(), 200);
    assert_eq!(clean_text("ab\u{7f}c", 60), Some("ab c".into()));
}

#[test]
fn sent_raw_still_matches() {
    let mut raws: Vec<String> = (1..=50).map(|i| galaxy_raw(&format!("{i:07}"))).collect();
    raws.push(apple_raw("TESTSN0001"));
    let extras = ["\u{1d}", "\t", "\r\n", "\u{0}", "\u{7f}"];
    let mut checked = 0;
    for base in &raws {
        for x in extras {
            for raw in [format!("{x}{base}"), format!("{base}{x}"), format!("{x}{base}{x}")] {
                for format in ["CODE_128", "DATA_MATRIX", "CODE_39"] {
                    let read = Read { raw: raw.clone(), format: format.into(), bbox: [0.0; 4], t_ms: None, axis: None };
                    if let Some((b, n)) = number_of(&read) {
                        checked += 1;
                        assert!(
                            number_matches(&b, &n, &clean_raw(&raw), Some(format)),
                            "{raw:?} ({format})를 다듬은 원문이 번호 {n}과 안 맞아요"
                        );
                    }
                }
            }
        }
    }
    assert!(checked > 0, "번호를 읽은 원문이 하나도 없어요");
}

#[test]
fn address_rule_from_contract() {
    let d = "example.com";
    assert_eq!(address_ok("https://inv.example.com", d), Some("https://inv.example.com".into()));
    assert_eq!(address_ok("https://inv2.example.com", d), Some("https://inv2.example.com".into()));
    assert_eq!(address_ok("  HTTPS://INV.Example.com ", d), Some("https://inv.example.com".into()));
    // TEXT-7: 카톡이나 브라우저에서 복사하면 끝에 '/'나 '/pc'가 붙거나 'https://'가 빠져요. 그 뒤는 잘라 내고 서버 이름만 저장해요.
    for same in [
        "https://inv.example.com/",
        "https://inv.example.com/pc",
        "https://inv.example.com/pc/#stock",
        "https://inv.example.com?x=1",
        "https://inv.example.com#top",
        "inv.example.com",
        "INV.example.com/pc",
    ] {
        assert_eq!(address_ok(same, d), Some("https://inv.example.com".into()), "{same}를 받아야 해요");
    }
    for bad in [
        "http://inv.example.com",
        "http://inv.example.com/pc",
        "ftp://inv.example.com",
        "https://https://inv.example.com",
        "https://inv.example.com:8443",
        "inv.example.com:8443/",
        "https://inv.example.com.evil.test",
        "https://inv.example.com.evil.test/",
        "https://inv.evil.test",
        "https://inv.evil.test/.example.com",
        "https://evil.test/.example.com",
        "https://evil.test/inv.example.com",
        "https://inv.evil.test?.example.com",
        "https://inv.evil.test#.example.com",
        "https://inv.evil.test\\.example.com",
        "https://xinv.example.com",
        "https://a.inv.example.com",
        "https://user@inv.example.com",
        "https://inv@evil.test/.example.com",
        "https://inv.example.com@evil.test",
        "https:///inv.example.com",
        "example.com",
        "/pc",
        "",
    ] {
        assert_eq!(address_ok(bad, d), None, "{bad}를 받으면 안 돼요");
    }
}

#[test]
fn build_url_follows_build_env() {
    assert_eq!(BUILD_URL, option_env!("GOODPHONE_INV_URL").unwrap_or("https://inv.example.com"));
    let rest = BUILD_URL.strip_prefix("https://").unwrap();
    let (first, domain) = rest.split_once('.').unwrap();
    assert!(first.starts_with("inv"));
    assert_eq!(build_domain(), domain);
    assert_eq!(address_ok(BUILD_URL, build_domain()), Some(BUILD_URL.to_string()));
}

#[test]
fn ids_shapes() {
    let mut seen = HashSet::new();
    for _ in 0..1000 {
        let u = uuid_v4();
        assert!(is_uuid_v4(&u), "{u}");
        assert!(seen.insert(u));
    }
    assert!(!is_uuid_v4("0B6F6F0E-3C1A-4D5E-9A7B-2F1E8C9D0A11"));
    assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
}

#[test]
fn normalize_number_rule() {
    assert_eq!(normalize_number(" testsn-0001 "), "TESTSN0001");
}

#[test]
fn version_matches_everywhere() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    let conf: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(root.join("../src-tauri/tauri.conf.json")).unwrap()).unwrap();
    assert_eq!(conf["version"].as_str(), Some(APP_VERSION));
    let js = std::fs::read_to_string(root.join("../ui/app.js")).unwrap();
    assert!(js.contains(&format!("const APP_VERSION = '{APP_VERSION}';")), "app.js의 APP_VERSION이 달라요");
    assert_eq!(USER_AGENT, format!("goodphone-inventory/{APP_VERSION} (Android)"));
    // 이번 판(U4)이에요. 판을 올리면 이 줄도 같이 바꿔요.
    assert_eq!(APP_VERSION, "0.7.4");
    assert_eq!(env!("CARGO_PKG_VERSION"), APP_VERSION, "client/Cargo.toml의 판이 달라요");
    let tauri = std::fs::read_to_string(root.join("../src-tauri/Cargo.toml")).unwrap();
    assert!(tauri.contains(&format!("\nversion = \"{APP_VERSION}\"\n")), "src-tauri/Cargo.toml의 판이 달라요");
}
