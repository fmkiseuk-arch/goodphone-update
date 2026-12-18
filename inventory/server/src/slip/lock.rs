//! 접수 잠그기(판매 ② 약속 1-6): 장부 줄·손님 값을 AES-256-GCM으로 잠가 `slips.secret`에 둬요. 열쇠는
//! 데이터 폴더의 `slip.key`(32바이트)에만 있고 DB·백업에는 없어요. 한 벌은 출퇴근 입구에 맡겨요(`vault_put`).

use crate::ids;
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN};
use rusqlite::{params, Connection, OptionalExtension};
use std::io::{self, Write};
use std::path::Path;

/// 열쇠 파일 이름(데이터 폴더 안).
pub const KEY_FILE: &str = "slip.key";
/// 맡긴 표시(`local_kv`): 입구에 맡긴 열쇠의 지문(약속 1-6).
pub const ESCROW_KV: &str = "slip_key_escrow";
/// 잠근 것의 첫 바이트(열쇠 판 1).
const HEAD: u8 = 0x01;
/// 태그 길이.
const TAG_LEN: usize = 16;

/// 열쇠를 못 쓰는 까닭.
#[derive(Debug)]
pub enum KeyErr {
    /// 접수가 있는데 열쇠 파일이 없어요(새로 만들면 옛 접수를 못 읽어요).
    Missing,
    /// 열쇠 파일이 32바이트가 아니에요(바꾸지 않아요).
    Bad,
    /// 파일을 읽거나 쓰지 못했어요.
    Io(io::Error),
}

fn sealer(key: &[u8; 32]) -> LessSafeKey {
    LessSafeKey::new(UnboundKey::new(&AES_256_GCM, key).expect("32바이트 열쇠"))
}

/// 잠그기: `0x01 ‖ nonce(12) ‖ 암호문 ‖ 태그(16)`, 덧붙임 자료는 `rid`.
pub fn seal(key: &[u8; 32], rid: &str, plain: &[u8]) -> Vec<u8> {
    let nonce_bytes: [u8; NONCE_LEN] = ids::random_bytes();
    let mut body = plain.to_vec();
    sealer(key)
        .seal_in_place_append_tag(
            Nonce::assume_unique_for_key(nonce_bytes),
            Aad::from(rid.as_bytes()),
            &mut body,
        )
        .expect("잠그기");
    let mut out = Vec::with_capacity(1 + NONCE_LEN + body.len());
    out.push(HEAD);
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&body);
    out
}

/// 풀기. 열쇠·`rid`가 다르거나 한 바이트라도 바뀌었으면 `None`.
pub fn open(key: &[u8; 32], rid: &str, sealed: &[u8]) -> Option<Vec<u8>> {
    if sealed.len() < 1 + NONCE_LEN + TAG_LEN || sealed[0] != HEAD {
        return None;
    }
    let nonce: [u8; NONCE_LEN] = sealed[1..1 + NONCE_LEN].try_into().ok()?;
    let mut body = sealed[1 + NONCE_LEN..].to_vec();
    let plain = sealer(key)
        .open_in_place(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(rid.as_bytes()),
            &mut body,
        )
        .ok()?;
    Some(plain.to_vec())
}

/// 열쇠의 지문(SHA-256 16진 앞 16자). 맡긴 표시에 써요.
pub fn fingerprint(key: &[u8; 32]) -> String {
    ids::sha256_hex(key)[..16].to_string()
}

/// 열쇠 파일만 읽어요(만들지 않아요). 없거나 32바이트가 아니면 `None`.
pub fn read_key(dir: &Path) -> Option<[u8; 32]> {
    std::fs::read(dir.join(KEY_FILE)).ok()?.try_into().ok()
}

/// 이 열쇠를 아직 맡기지 않았는지: `local_kv`의 맡긴 표시(글 그대로)가 지문과 다르거나 없어요.
pub fn escrow_due(c: &Connection, key: &[u8; 32]) -> rusqlite::Result<bool> {
    let mark: Option<String> = c
        .query_row(
            "SELECT value FROM local_kv WHERE key = ?1",
            [ESCROW_KV],
            |r| r.get(0),
        )
        .optional()?;
    Ok(mark.as_deref() != Some(fingerprint(key).as_str()))
}

/// 맡긴 표시를 적어요(열쇠의 지문, 10분 백업에 들지 않는 `local_kv`).
pub fn mark_escrowed(c: &Connection, key: &[u8; 32], now: i64) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO local_kv(key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![ESCROW_KV, fingerprint(key), now],
    )?;
    Ok(())
}

/// 이 열쇠로 가장 최근 접수(지운 것 포함)를 풀 수 있는지. 접수가 없으면 참이에요.
pub fn fits(c: &Connection, key: &[u8; 32]) -> rusqlite::Result<bool> {
    let last: Option<(String, Vec<u8>)> = c
        .query_row(
            "SELECT rid, secret FROM slips ORDER BY slip_id DESC LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    Ok(last.is_none_or(|(rid, sealed)| open(key, &rid, &sealed).is_some()))
}

/// 열쇠 상태(약속 3 `GET /ledger`의 `key`): 파일이 접수를 못 풀면 `wrong`, 맡긴 표시가 지문과 다르면 `unescrowed`, 아니면 `ok`.
/// 파일이 없거나 32바이트가 아니면 접수가 있을 때 `missing`(접수가 없으면 아직 만들 때가 아니라 `ok`).
pub fn state(c: &Connection, dir: &Path) -> rusqlite::Result<&'static str> {
    Ok(match read_key(dir) {
        Some(k) if !fits(c, &k)? => "wrong",
        Some(k) if escrow_due(c, &k)? => "unescrowed",
        Some(_) => "ok",
        None if crate::slip::store::has_any(c)? => "missing",
        None => "ok",
    })
}

/// 열쇠 파일을 `key`로 바꿔요. 다른 것(틀린 열쇠·32바이트가 아닌 파일)이 있으면 `slip.key.bak-<ms>`로 옮겨 두고
/// 써요. 이미 같은 열쇠면 아무것도 안 하고 `false`.
pub fn replace_key(dir: &Path, key: &[u8; 32], now_ms: i64) -> io::Result<bool> {
    if read_key(dir).as_ref() == Some(key) {
        return Ok(false);
    }
    let path = dir.join(KEY_FILE);
    if path.exists() {
        std::fs::rename(&path, dir.join(format!("{KEY_FILE}.bak-{now_ms}")))?;
    }
    write_key(dir, key)?;
    Ok(true)
}

/// 열쇠 파일을 읽어요. 없으면: 접수가 없을 때만 새로 만들고, 있으면 `Missing`.
pub fn load_or_make(dir: &Path, has_slips: bool) -> Result<[u8; 32], KeyErr> {
    let path = dir.join(KEY_FILE);
    match std::fs::read(&path) {
        Ok(bytes) => bytes.try_into().map_err(|_| KeyErr::Bad),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            if has_slips {
                return Err(KeyErr::Missing);
            }
            let key: [u8; 32] = ids::random_bytes();
            write_key(dir, &key).map_err(KeyErr::Io)?;
            // 같은 순간 다른 쪽이 먼저 썼으면 그 열쇠를 써요.
            let bytes = std::fs::read(&path).map_err(KeyErr::Io)?;
            bytes.try_into().map_err(|_| KeyErr::Bad)
        }
        Err(e) => Err(KeyErr::Io(e)),
    }
}

/// 열쇠 파일을 써요. 이미 있으면 덮지 않아요(되살리기로 받은 열쇠도 이것으로 써요). 임시 파일에 다 쓴 뒤
/// 이름을 이어 붙여서(하드 링크) 반쯤 쓴 열쇠 파일이 남지 않아요.
pub fn write_key(dir: &Path, key: &[u8; 32]) -> io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let path = dir.join(KEY_FILE);
    if path.exists() {
        return Ok(());
    }
    let tmp = dir.join(format!("{KEY_FILE}.{}.tmp", ids::new_hex32()));
    let made = (|| {
        let mut f = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)?;
        f.write_all(key)?;
        f.sync_all()?;
        drop(f);
        match std::fs::hard_link(&tmp, &path) {
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Ok(()),
            other => other,
        }
    })();
    let _ = std::fs::remove_file(&tmp);
    made
}
