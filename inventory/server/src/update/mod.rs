//! 업데이트 판 정보의 서명(설계 11-3, 계획 3a Task 8): 판 정보 `{"v":1,"version","size","sha256","sig"}`의 `sig`는
//! Ed25519 서명(소문자 16진수 128자)이고, 서명한 바이트는 `signed_bytes`예요. 공개 열쇠는 exe에 박힌
//! `update_key.hex`(소문자 16진수 64자)이고, 서명 열쇠(씨앗 32바이트의 16진수 64자)는 GitHub 비밀값
//! `YOUKEY`에만 있어요(서명 도구는 환경 변수 `UPDATE_SIGNING_KEY`로 받아요). 작은 위수 점이나 표준이 아닌 인코딩의 공개 열쇠는 쓰지 않아요(`weak_key`).

pub mod fetch;
pub mod install;

use crate::ids;
use crate::ops::UPDATE_MAX;
use ring::signature::{Ed25519KeyPair, KeyPair, UnparsedPublicKey, ED25519};
use serde_json::{json, Value};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

/// 서명한 바이트의 머리.
pub const SIGN_PREFIX: &str = "gp-update-v1\n";
/// 작은 위수 점의 y(맨 윗비트를 뺀 32바이트, 작은 끝 16진수). 계획을 쓸 때 파이썬 큰 정수로 edwards25519의
/// 8-꼬임 부분군을 모두 구해 확인했어요(여덟 점의 표준 인코딩은 이 y 다섯에 부호 비트를 붙인 것).
pub const SMALL_ORDER_Y: [&str; 5] = [
    // 위수 4 (부호 0·1)
    "0000000000000000000000000000000000000000000000000000000000000000",
    // 위수 1
    "0100000000000000000000000000000000000000000000000000000000000000",
    // 위수 8 (부호 0·1)
    "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
    // 위수 8 (부호 0·1)
    "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
    // 위수 2 (p − 1)
    "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
];
/// exe에 박힌 공개 열쇠(처음은 0 64자. 0 열쇠는 `weak_key`라 아무 판 정보도 받지 않아요).
const EMBEDDED_KEY_HEX: &str = include_str!("update_key.hex");
/// 판 정보의 칸(정확히 이 다섯).
const MANIFEST_FIELDS: [&str; 5] = ["v", "version", "size", "sha256", "sig"];

/// 확인한 판 정보.
#[derive(Clone, Debug, PartialEq)]
pub struct UpdateManifest {
    pub version: String,
    pub size: u64,
    pub sha256: String,
    pub sig: String,
}

/// 판 정보를 받지 않는 까닭.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refusal {
    BadShape,
    BadSignature,
    NotNewer,
    TooBig,
}

/// 32바이트 16진수 글 → 바이트.
fn bytes32(hex: &str) -> Option<[u8; 32]> {
    ids::unhex(hex).and_then(|b| <[u8; 32]>::try_from(b).ok())
}

/// 박힌 공개 열쇠(앞뒤 빈칸을 빼고 읽어요. 모양이 틀리면 0 열쇠예요).
pub fn embedded_key() -> [u8; 32] {
    bytes32(EMBEDDED_KEY_HEX.trim()).unwrap_or([0u8; 32])
}

/// 쓸 수 없는 공개 열쇠: `y`(맨 윗비트를 지운 32바이트)가 작은 위수 점의 것이거나 `y ≥ p`(표준이 아닌 인코딩).
/// ring은 cofactor 없이 확인해서, 이런 열쇠로는 꾸민 서명이 메시지 몇 개에 맞아요. 0 열쇠도 여기에 들어요.
pub fn weak_key(k: &[u8; 32]) -> bool {
    let mut y = *k;
    y[31] &= 0x7f;
    let small = SMALL_ORDER_Y
        .iter()
        .any(|s| bytes32(s).is_some_and(|s| s == y));
    let at_least_p = y[31] == 0x7f && y[1..31].iter().all(|b| *b == 0xff) && y[0] >= 0xed;
    small || at_least_p
}

/// 서명하는 바이트: `SIGN_PREFIX + version + "\n" + size + "\n" + sha256`(끝에 줄바꿈 없음).
pub fn signed_bytes(version: &str, size: u64, sha256: &str) -> Vec<u8> {
    format!("{SIGN_PREFIX}{version}\n{size}\n{sha256}").into_bytes()
}

/// 소문자 16진수 `n`자인지.
fn lower_hex(s: &str, n: usize) -> bool {
    s.len() == n && s.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f'))
}

/// 판 정보의 모양: 칸이 정확히 다섯, `v == 1`, `version`이 `숫자.숫자.숫자`, `size` 1 이상 정수, `sha256` 64자,
/// `sig` 128자(모두 소문자 16진수).
fn shape(m: &Value) -> Option<UpdateManifest> {
    let o = m.as_object()?;
    if o.len() != MANIFEST_FIELDS.len() || !MANIFEST_FIELDS.iter().all(|k| o.contains_key(*k)) {
        return None;
    }
    if o["v"].as_u64() != Some(1) {
        return None;
    }
    let version = o["version"]
        .as_str()
        .filter(|v| ids::version_triplet(v).is_some())?;
    let size = o["size"].as_u64().filter(|s| *s >= 1)?;
    let sha256 = o["sha256"].as_str().filter(|s| ids::is_sha256_hex(s))?;
    let sig = o["sig"].as_str().filter(|s| lower_hex(s, 128))?;
    Some(UpdateManifest {
        version: version.to_string(),
        size,
        sha256: sha256.to_string(),
        sig: sig.to_string(),
    })
}

/// 판 정보를 확인해요: 모양(`BadShape`) → 크기(`TooBig`) → 약한 열쇠(`BadSignature`) → Ed25519(`BadSignature`) →
/// `current`보다 높은 판인지(숫자 셋으로 견줌, `NotNewer`).
pub fn verify_with(key: &[u8; 32], m: &Value, current: &str) -> Result<UpdateManifest, Refusal> {
    let um = shape(m).ok_or(Refusal::BadShape)?;
    if um.size > UPDATE_MAX {
        return Err(Refusal::TooBig);
    }
    if weak_key(key) {
        return Err(Refusal::BadSignature);
    }
    let sig = ids::unhex(&um.sig).ok_or(Refusal::BadShape)?;
    UnparsedPublicKey::new(&ED25519, key)
        .verify(&signed_bytes(&um.version, um.size, &um.sha256), &sig)
        .map_err(|_| Refusal::BadSignature)?;
    let newer = match (
        ids::version_triplet(&um.version),
        ids::version_triplet(current),
    ) {
        (Some(new), Some(cur)) => new > cur,
        _ => false,
    };
    if !newer {
        return Err(Refusal::NotNewer);
    }
    Ok(um)
}

/// 박힌 열쇠와 이 서버의 판으로 확인해요.
pub fn verify(m: &Value) -> Result<UpdateManifest, Refusal> {
    verify_with(&embedded_key(), m, crate::server_version())
}

/// 서명 열쇠 글(앞뒤 빈칸을 빼고 `^[0-9a-f]{64}$`) → 씨앗.
pub fn parse_seed_hex(s: &str) -> Option<[u8; 32]> {
    let s = s.trim();
    if !lower_hex(s, 64) {
        return None;
    }
    bytes32(s)
}

/// 씨앗의 공개 열쇠(RFC 8032).
pub fn public_from_seed(seed: &[u8; 32]) -> [u8; 32] {
    Ed25519KeyPair::from_seed_unchecked(seed)
        .ok()
        .and_then(|pair| <[u8; 32]>::try_from(pair.public_key().as_ref()).ok())
        .unwrap_or([0u8; 32])
}

/// 씨앗으로 서명해요 → 소문자 16진수 128자. 씨앗과 공개 열쇠가 짝이 아니면 `Err`(글에 열쇠는 넣지 않아요).
pub fn sign_seed(
    seed: &[u8; 32],
    public: &[u8; 32],
    version: &str,
    size: u64,
    sha256: &str,
) -> Result<String, String> {
    let pair = Ed25519KeyPair::from_seed_and_public_key(seed, public)
        .map_err(|_| "열쇠 짝이 안 맞아요(update_key.hex)".to_string())?;
    Ok(ids::hex(
        pair.sign(&signed_bytes(version, size, sha256)).as_ref(),
    ))
}

/// 판 정보 JSON.
pub fn manifest_json(version: &str, size: u64, sha256: &str, sig: &str) -> Value {
    json!({"v": 1, "version": version, "size": size, "sha256": sha256, "sig": sig})
}

/// 서명 도구(`examples/update_key.rs sign`): `exe_gz`에 서명해 `out`에 판 정보를 써요. 실패하면 아무 파일도 쓰지
/// 않고, 어느 오류 글에도 열쇠 글을 넣지 않아요.
pub fn sign_cli(
    exe_gz: &Path,
    version: &str,
    out: &Path,
    key_hex: Option<&str>,
    public: &[u8; 32],
) -> Result<(), String> {
    let key_hex = key_hex
        .filter(|k| !k.trim().is_empty())
        .ok_or("UPDATE_SIGNING_KEY가 없어요. 서명하지 않았어요")?;
    if public.iter().all(|b| *b == 0) {
        return Err("update_key.hex가 아직 0이에요. 공개 열쇠부터 넣어요".to_string());
    }
    if weak_key(public) {
        return Err("update_key.hex가 쓸 수 없는 열쇠예요".to_string());
    }
    let seed = parse_seed_hex(key_hex).ok_or("서명 열쇠 모양이 틀려요(16진수 64자)")?;
    Ed25519KeyPair::from_seed_and_public_key(&seed, public)
        .map_err(|_| "열쇠 짝이 안 맞아요(update_key.hex)".to_string())?;
    if ids::version_triplet(version).is_none() {
        return Err("판 모양이 틀려요(숫자.숫자.숫자)".to_string());
    }
    let read = |e: std::io::Error| format!("파일을 읽지 못했어요: {}", crate::log::io_kind(&e));
    let size = fs::metadata(exe_gz).map_err(read)?.len();
    if size > UPDATE_MAX {
        return Err(format!("파일이 너무 커요({UPDATE_MAX}바이트까지)"));
    }
    let mut bytes = Vec::with_capacity(size as usize);
    fs::File::open(exe_gz)
        .and_then(|f| f.take(UPDATE_MAX + 1).read_to_end(&mut bytes))
        .map_err(read)?;
    let size = bytes.len() as u64;
    if size > UPDATE_MAX {
        return Err(format!("파일이 너무 커요({UPDATE_MAX}바이트까지)"));
    }
    let sha256 = ids::sha256_hex(&bytes);
    let sig = sign_seed(&seed, public, version, size, &sha256)?;
    let m = manifest_json(version, size, &sha256, &sig);
    verify_with(public, &m, "0.0.0").map_err(|r| format!("서명을 확인하지 못했어요({r:?})"))?;
    fs::write(out, m.to_string())
        .map_err(|e| format!("판 정보를 쓰지 못했어요: {}", crate::log::io_kind(&e)))
}

/// 꾸러미의 exe.gz 상한(7MB). 출퇴근 입구가 받는 업데이트 파일 크기 안쪽이에요.
pub const PACK_GZ_MAX: usize = 7_340_032;

/// 만든 꾸러미 파일 둘.
#[derive(Clone, Debug, PartialEq)]
pub struct PackOut {
    pub exe_gz: PathBuf,
    pub manifest: PathBuf,
}

/// 꾸러미 만들기(`examples/update_key.rs pack`): exe → `goodphone-server-<판>.exe.gz`(7MB까지) → 서명한
/// `goodphone-server-<판>.json`. 실패하면(열쇠 없음·짝 틀림·0 공개 열쇠·판 다름·너무 큼) 방금 쓴 파일과, 이 부르기가
/// 만든 `out_dir`까지 지워서 반쯤 만든 파일을 남기지 않아요. 오류 글에 열쇠 글을 넣지 않아요.
pub fn pack_cli(
    exe: &Path,
    version: &str,
    out_dir: &Path,
    key_hex: Option<&str>,
    public: &[u8; 32],
) -> Result<PackOut, String> {
    let made_dir = !out_dir.exists();
    if made_dir {
        fs::create_dir_all(out_dir)
            .map_err(|e| format!("폴더를 만들지 못했어요: {}", crate::log::io_kind(&e)))?;
    }
    let exe_gz = out_dir.join(format!("goodphone-server-{version}.exe.gz"));
    let manifest = out_dir.join(format!("goodphone-server-{version}.json"));
    let result = pack_into(exe, version, &exe_gz, &manifest, key_hex, public);
    if result.is_err() {
        let _ = fs::remove_file(&exe_gz);
        let _ = fs::remove_file(&manifest);
        if made_dir {
            let _ = fs::remove_dir_all(out_dir);
        }
    }
    result.map(|()| PackOut { exe_gz, manifest })
}

fn pack_into(
    exe: &Path,
    version: &str,
    exe_gz: &Path,
    manifest: &Path,
    key_hex: Option<&str>,
    public: &[u8; 32],
) -> Result<(), String> {
    if version != crate::server_version() {
        return Err("판이 달라요".to_string());
    }
    let bytes =
        fs::read(exe).map_err(|e| format!("exe를 읽지 못했어요: {}", crate::log::io_kind(&e)))?;
    let gz = crate::backup::gzip(&bytes);
    if gz.len() > PACK_GZ_MAX {
        return Err(format!("exe.gz가 7MB를 넘어요({}바이트)", gz.len()));
    }
    fs::write(exe_gz, &gz)
        .map_err(|e| format!("exe.gz를 쓰지 못했어요: {}", crate::log::io_kind(&e)))?;
    sign_cli(exe_gz, version, manifest, key_hex, public)
}
