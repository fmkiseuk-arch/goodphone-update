//! 계획 3a Task 8: 업데이트 판 정보의 Ed25519 확인(약한 열쇠 거절), 브라우저 열쇠 만들기 화면, 서명 도구.
//! 시험 열쇠는 시험 안에서 `SystemRandom`으로 만든 버리는 씨앗이에요. 씨앗이 든 값은 `assert!`로만 견줘요(실패해도
//! 찍히지 않게).

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use goodphone_server::ids;
use goodphone_server::update::{self, Refusal, UpdateManifest};
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{Ed25519KeyPair, KeyPair, UnparsedPublicKey, ED25519};
use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use std::process::{Command, Stdio};

const KEY_FILE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/src/update/update_key.hex");
const KEYGEN_HTML: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../tools/keygen.html");
const CSP: &str = r#"<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">"#;

fn sha() -> String {
    "ab".repeat(32)
}

/// 버리는 시험 열쇠 (씨앗, 공개 열쇠).
fn pair() -> ([u8; 32], [u8; 32]) {
    let mut seed = [0u8; 32];
    SystemRandom::new().fill(&mut seed).expect("무작위");
    let public = update::public_from_seed(&seed);
    (seed, public)
}

fn signed(seed: &[u8; 32], public: &[u8; 32], version: &str, size: u64, sha256: &str) -> Value {
    let sig = update::sign_seed(seed, public, version, size, sha256).expect("서명");
    assert_eq!(sig.len(), 128);
    update::manifest_json(version, size, sha256, &sig)
}

fn key_of(hex: &str) -> [u8; 32] {
    ids::unhex(hex)
        .and_then(|b| <[u8; 32]>::try_from(b).ok())
        .expect("32바이트")
}

#[test]
fn signed_bytes_exact() {
    let s = sha();
    assert_eq!(
        update::signed_bytes("0.1.1", 6_200_000, &s),
        format!("gp-update-v1\n0.1.1\n6200000\n{s}").into_bytes()
    );
    assert_eq!(update::SIGN_PREFIX, "gp-update-v1\n");
}

#[test]
fn public_matches_ring() {
    let (seed, public) = pair();
    let ring_pair = Ed25519KeyPair::from_seed_unchecked(&seed).expect("씨앗");
    assert!(ring_pair.public_key().as_ref() == public.as_slice());
    let hex = ids::hex(&seed);
    assert!(update::parse_seed_hex(&format!("  {hex}\n")) == Some(seed));
    assert!(update::parse_seed_hex(&hex.to_uppercase()).is_none());
    assert!(update::parse_seed_hex(&hex[..63]).is_none());
}

#[test]
fn verify_good() {
    let (seed, pk) = pair();
    let s = sha();
    let m = signed(&seed, &pk, "0.1.1", 6_200_000, &s);
    assert_eq!(
        update::verify_with(&pk, &m, "0.1.0"),
        Ok(UpdateManifest {
            version: "0.1.1".into(),
            size: 6_200_000,
            sha256: s.clone(),
            sig: m["sig"].as_str().expect("sig").to_string(),
        })
    );
    // 판은 숫자로 견줘요.
    let m = signed(&seed, &pk, "0.10.0", 1000, &s);
    assert!(update::verify_with(&pk, &m, "0.9.0").is_ok());
}

#[test]
fn verify_refusals() {
    let (seed, pk) = pair();
    let s = sha();
    let good = signed(&seed, &pk, "0.1.1", 6_200_000, &s);
    let refuse = |m: &Value, current: &str| update::verify_with(&pk, m, current).err();

    // 서명 바이트 하나를 바꿈
    let mut m = good.clone();
    let sig = m["sig"].as_str().expect("sig").to_string();
    let flipped = format!(
        "{}{}",
        if sig.starts_with('0') { "1" } else { "0" },
        &sig[1..]
    );
    m["sig"] = json!(flipped);
    assert_eq!(refuse(&m, "0.1.0"), Some(Refusal::BadSignature));
    // 크기만 바꿈
    let mut m = good.clone();
    m["size"] = json!(6_200_001);
    assert_eq!(refuse(&m, "0.1.0"), Some(Refusal::BadSignature));
    // 높지 않은 판
    let same = signed(&seed, &pk, "0.1.0", 1000, &s);
    assert_eq!(refuse(&same, "0.1.0"), Some(Refusal::NotNewer));
    let lower = signed(&seed, &pk, "0.0.9", 1000, &s);
    assert_eq!(refuse(&lower, "0.1.0"), Some(Refusal::NotNewer));
    // 너무 큼(그 크기로 서명해도)
    let big = signed(&seed, &pk, "0.1.1", 52_428_801, &s);
    assert_eq!(refuse(&big, "0.1.0"), Some(Refusal::TooBig));
    let edge = signed(&seed, &pk, "0.1.1", 52_428_800, &s);
    assert!(update::verify_with(&pk, &edge, "0.1.0").is_ok());
    // 모양
    let shape = |f: &dyn Fn(&mut Value)| {
        let mut m = good.clone();
        f(&mut m);
        refuse(&m, "0.1.0")
    };
    let bad = Some(Refusal::BadShape);
    assert_eq!(shape(&|m| m["sig"] = json!(sig[..127].to_string())), bad);
    assert_eq!(shape(&|m| m["sig"] = json!(sig.to_uppercase())), bad);
    assert_eq!(shape(&|m| m["v"] = json!(2)), bad);
    assert_eq!(shape(&|m| m["note"] = json!("x")), bad);
    assert_eq!(shape(&|m| m["version"] = json!("1.2")), bad);
    assert_eq!(shape(&|m| m["size"] = json!(0)), bad);
    assert_eq!(shape(&|m| m["size"] = json!("6200000")), bad);
    assert_eq!(shape(&|m| m["sha256"] = json!(s.to_uppercase())), bad);
    assert_eq!(
        shape(&|m| {
            m.as_object_mut().expect("객체").remove("v");
        }),
        bad
    );
    assert_eq!(refuse(&json!([1, 2]), "0.1.0"), bad);
}

#[test]
fn weak_keys_refused() {
    // 항등원 인코딩 `R`(01 뒤 0 31바이트)과 `S` = 0
    let sig_hex = format!("01{}{}", "00".repeat(31), "00".repeat(32));
    let sig = ids::unhex(&sig_hex).expect("sig");
    let mut keys: Vec<[u8; 32]> = vec![[0u8; 32]];
    for y in update::SMALL_ORDER_Y {
        keys.push(key_of(y));
    }
    for i in [0, 2, 3] {
        let mut k = key_of(update::SMALL_ORDER_Y[i]);
        k[31] |= 0x80;
        keys.push(k);
    }
    assert_eq!(keys.len(), 9);
    let mut ring_alone = 0;
    for k in &keys {
        assert!(update::weak_key(k));
        for i in 0..64u64 {
            let m = json!({"v": 1, "version": "0.1.1", "size": 1000 + i, "sha256": sha(), "sig": sig_hex});
            assert_eq!(
                update::verify_with(k, &m, "0.0.0"),
                Err(Refusal::BadSignature),
                "열쇠 {} 크기 {}",
                ids::hex(k),
                1000 + i
            );
            let msg = update::signed_bytes("0.1.1", 1000 + i, &sha());
            if UnparsedPublicKey::new(&ED25519, k)
                .verify(&msg, &sig)
                .is_ok()
            {
                ring_alone += 1;
            }
        }
    }
    // ring만으로는 꾸민 서명 몇 개가 맞아요(그래서 `weak_key`가 있어요).
    assert!(ring_alone > 0, "ring만으로 맞는 꾸민 서명이 없어요");
    // y = p(표준이 아닌 인코딩)
    let mut p = [0xffu8; 32];
    p[0] = 0xed;
    p[31] = 0x7f;
    assert!(update::weak_key(&p));
    let mut over = p;
    over[0] = 0xfe;
    assert!(update::weak_key(&over));
    let mut under = p;
    under[0] = 0xec;
    assert!(update::weak_key(&under), "p − 1은 위수 2예요");
    under[0] = 0xeb;
    assert!(!update::weak_key(&under));
    let (_, pk) = pair();
    assert!(!update::weak_key(&pk));
}

#[test]
fn embedded_key_shape() {
    let text = fs::read_to_string(KEY_FILE).expect("update_key.hex");
    let t = text.trim();
    assert_eq!(t.len(), 64);
    assert!(t.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f')));
    assert_eq!(update::embedded_key(), key_of(t));
    let (seed, pk) = pair();
    let m = signed(&seed, &pk, "9.9.9", 1000, &sha());
    assert_eq!(update::verify(&m), Err(Refusal::BadSignature));
}

#[test]
fn sign_cli_rules() {
    let dir = tempfile::tempdir().expect("임시 폴더");
    let exe = dir.path().join("x.exe.gz");
    let bytes: Vec<u8> = (0..1000u32).map(|i| (i * 7 % 251) as u8).collect();
    fs::write(&exe, &bytes).expect("쓰기");
    let out = dir.path().join("out.json");
    let (seed, pk) = pair();
    let seed_hex = ids::hex(&seed);
    let mut errors = Vec::new();
    let mut refused =
        |key: Option<&str>, public: &[u8; 32], version: &str, file: &Path, want: &str| {
            let e = update::sign_cli(file, version, &out, key, public).err();
            assert!(e.is_some(), "거절해야 해요: {want}");
            let e = e.unwrap_or_default();
            assert!(e.contains(want), "글에 {want}이 없어요");
            assert!(!out.exists(), "실패하면 아무 파일도 쓰지 않아요");
            errors.push(e);
        };
    refused(None, &pk, "0.1.1", &exe, "UPDATE_SIGNING_KEY");
    refused(Some(""), &pk, "0.1.1", &exe, "UPDATE_SIGNING_KEY");
    refused(Some(&seed_hex), &[0u8; 32], "0.1.1", &exe, "아직 0");
    let small = key_of(update::SMALL_ORDER_Y[2]);
    refused(Some(&seed_hex), &small, "0.1.1", &exe, "쓸 수 없는");
    refused(Some(&BASE64.encode(seed)), &pk, "0.1.1", &exe, "모양");
    let (_, other) = pair();
    refused(Some(&seed_hex), &other, "0.1.1", &exe, "짝");
    refused(Some(&seed_hex), &pk, "1.2", &exe, "판");
    let huge = dir.path().join("huge.exe.gz");
    fs::File::create(&huge)
        .and_then(|f| f.set_len(52_428_801))
        .expect("큰 파일");
    refused(Some(&seed_hex), &pk, "0.1.1", &huge, "커요");
    for e in &errors {
        assert!(!e.contains(&seed_hex), "오류 글에 씨앗이 있어요");
    }

    let with_newline = format!("{seed_hex}\n");
    assert!(update::sign_cli(&exe, "0.1.1", &out, Some(&with_newline), &pk).is_ok());
    let m: Value = serde_json::from_str(&fs::read_to_string(&out).expect("out")).expect("JSON");
    let got = update::verify_with(&pk, &m, "0.0.0").expect("확인");
    assert_eq!(got.size, 1000);
    assert_eq!(got.sha256, ids::sha256_hex(&bytes));
    assert_eq!(got.version, "0.1.1");
    assert!(!fs::read_to_string(&out).expect("out").contains(&seed_hex));
}

#[test]
fn keygen_page_is_offline() {
    let html = fs::read_to_string(KEYGEN_HTML).expect("keygen.html");
    assert!(html.contains(r#"<meta charset="utf-8">"#));
    assert!(html.contains(CSP), "CSP 줄");
    assert_eq!(html.matches("<script").count(), 1);
    assert_eq!(html.matches("<style").count(), 1);
    for banned in [
        "src=",
        "http://",
        "https://",
        "<link",
        "<img",
        "<iframe",
        "fetch(",
        "XMLHttpRequest",
        "WebSocket",
        "sendBeacon",
        "localStorage",
        "sessionStorage",
        "indexedDB",
        "document.cookie",
        "import(",
        "@import",
        "url(",
        "innerHTML",
    ] {
        assert!(!html.contains(banned), "{banned}");
    }
    assert_eq!(html.matches("// GP-KEYGEN-BEGIN").count(), 1);
    assert_eq!(html.matches("// GP-KEYGEN-END").count(), 1);
    for needed in [
        "업데이트 서명 열쇠 만들기",
        "크롬이나 엣지 최신 버전에서 열어 주세요",
        "비밀 열쇠",
        "공개 열쇠",
        "UPDATE_SIGNING_KEY",
        "카카오톡",
        "async function gpMakeKeys(subtle)",
        "302e020100300506032b657004220420",
        "Ctrl+C로 복사해요",
    ] {
        assert!(html.contains(needed), "{needed}");
    }
}

/// `keygen.html`의 `gpMakeKeys`를 node의 WebCrypto로 불러 결과 파일에 써요(표준 출력에 찍지 않아요).
const CHECK_MJS: &str = r#"import { readFileSync, writeFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
const [, , htmlPath, outPath] = process.argv;
const html = readFileSync(htmlPath, "utf8");
const begin = html.indexOf("// GP-KEYGEN-BEGIN");
const end = html.indexOf("// GP-KEYGEN-END");
if (begin < 0 || end < begin) {
  process.exit(2);
}
const make = new Function("subtle", html.slice(begin, end) + "\nreturn gpMakeKeys(subtle);");
const keys = await make(webcrypto.subtle);
writeFileSync(outPath, JSON.stringify({ seedHex: keys.seedHex, publicHex: keys.publicHex }));
"#;

#[test]
fn keygen_page_matches_signer() {
    let has_node = Command::new("node")
        .arg("--version")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success());
    if !has_node {
        assert!(
            std::env::var("GP_REQUIRE_NODE").as_deref() != Ok("1"),
            "GP_REQUIRE_NODE=1인데 node가 없어요"
        );
        println!("건너뜀(node 없음)");
        return;
    }
    let dir = tempfile::tempdir().expect("임시 폴더");
    let script = dir.path().join("check.mjs");
    fs::write(&script, CHECK_MJS).expect("check.mjs");
    let run = |n: u32| -> (String, String) {
        let out = dir.path().join(format!("keys-{n}.json"));
        let status = Command::new("node")
            .arg(&script)
            .arg(KEYGEN_HTML)
            .arg(&out)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .expect("node");
        assert_eq!(status.code(), Some(0), "node check.mjs");
        let v: Value =
            serde_json::from_str(&fs::read_to_string(&out).expect("결과")).expect("JSON");
        let _ = fs::remove_file(&out);
        (
            v["seedHex"].as_str().unwrap_or_default().to_string(),
            v["publicHex"].as_str().unwrap_or_default().to_string(),
        )
    };
    let hex64 =
        |s: &str| s.len() == 64 && s.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f'));
    let (seed_hex, public_hex) = run(1);
    assert!(hex64(&seed_hex), "씨앗 모양");
    assert!(hex64(&public_hex), "공개 열쇠 모양");
    let seed = update::parse_seed_hex(&seed_hex);
    assert!(seed.is_some());
    let public = key_of(&public_hex);
    assert!(seed.map(|s| update::public_from_seed(&s)) == Some(public));
    let exe = dir.path().join("x.exe.gz");
    fs::write(&exe, vec![7u8; 1000]).expect("쓰기");
    let out = dir.path().join("out.json");
    assert!(update::sign_cli(&exe, "0.1.1", &out, Some(&seed_hex), &public).is_ok());
    let m: Value = serde_json::from_str(&fs::read_to_string(&out).expect("out")).expect("JSON");
    assert!(update::verify_with(&public, &m, "0.0.0").is_ok());
    fs::remove_file(&out).expect("지우기");
    let (_, other_hex) = run(2);
    let e = update::sign_cli(&exe, "0.1.1", &out, Some(&seed_hex), &key_of(&other_hex)).err();
    assert!(e.is_some_and(|e| e.contains("짝")));
    assert!(!out.exists());
}
