//! 앱 안 파일. 모든 쓰기와 '다시 읽고 고치기'는 잠금 하나 안에서 해요.
//! 쓰기는 임시 파일 → `sync_all` → 이름 바꾸기 → 폴더 `sync_all`이라, 쓰는 도중 폰이 꺼져도 반쯤 쓴 파일이 남지 않아요.
//! 그래도 깨진 파일(JSON이 아님·빈 파일)을 만나면 지우지 않고 `broken/`으로 옮겨요.

use crate::ids::{is_uuid_v4, sha256_hex, uuid_v4};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

/// 사진 한 장의 한도(서버와 같아요).
pub const PHOTO_MAX: u64 = 8_388_608;

/// 읽지 못한 파일.
#[derive(Debug, PartialEq)]
pub enum Unreadable {
    /// JSON이 아님·빈 파일: `broken/`으로 옮겼어요.
    Torn,
    /// JSON인데 모양이 다름: 그 자리에 그대로 둬요(새 판 앱이 읽을 수 있을지 몰라서요).
    Shape,
}

pub struct Store {
    dir: PathBuf,
    lock: Mutex<()>,
    seq: AtomicU64,
    shape: Mutex<BTreeSet<String>>,
}

/// 열쇠 파일. `Debug` 없음.
#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Keys {
    pub device: Option<String>,
    pub batch: BTreeMap<String, String>,
    pub wait: Option<String>,
}

/// 폰에 남겨 두는 작은 값들.
#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(default)]
pub struct Local {
    pub base_url: Option<String>,
    pub me: Option<Value>,
    pub work_day: Option<(String, Value)>,
    pub clock_offset_ms: Option<i64>,
    pub seen_epochs: Vec<String>,
    pub device_model: Option<String>,
    pub lists: Option<Value>,
    pub update_needed: Option<String>,
    pub warned_day: Option<String>,
    pub resent: (u32, Option<i64>),
    /// 공용 폰: batch_id → 그 묶음 로그인의 me.
    pub batch_me: BTreeMap<String, Value>,
    /// 찍는 중인 화면(`act`·`stocktake`). 카메라 사이 앱이 꺼지면 켤 때 그 화면의 초안에 붙여요.
    pub scan_for: Option<String>,
    /// 마지막으로 받은 받을 이동 수(첫 화면 `받을 이동 n건`). 모르면 `None`.
    pub incoming: Option<u32>,
    /// 공용 폰에서 [이름 넣고 처리] 로그인에 성공한 이름(최근 것부터 5개, 화면 U4). 비밀번호는 남기지 않아요.
    pub recent_names: Vec<String>,
    /// 최근 앱 목록에서 화면을 가릴지(마지막으로 받은 `hello`의 `hide_recents`, 관리자 [설정] ⑩). 모르면 거짓이에요.
    pub hide_recents: bool,
}

#[derive(Serialize, Deserialize)]
struct Install {
    install_id: String,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn remove_tmps(dir: &Path) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        if p.is_dir() {
            remove_tmps(&p);
        } else if p.extension().map(|x| x == "tmp").unwrap_or(false) {
            let _ = fs::remove_file(&p);
        }
    }
}

impl Store {
    /// 폴더를 열어요. 지난번에 남은 `*.tmp`는 지워요. 폴더를 못 만들어도(폰이 꽉 참) 열어요: 쓰기마다 그 실패를 돌려줘요.
    pub fn open(dir: &Path) -> io::Result<Store> {
        let _ = fs::create_dir_all(dir);
        remove_tmps(dir);
        Ok(Store { dir: dir.to_path_buf(), lock: Mutex::new(()), seq: AtomicU64::new(0), shape: Mutex::new(BTreeSet::new()) })
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    fn guard(&self) -> std::sync::MutexGuard<'_, ()> {
        self.lock.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn path(&self, name: &str) -> PathBuf {
        self.dir.join(name)
    }

    fn mark_shape(&self, name: &str, bad: bool) {
        let mut s = self.shape.lock().unwrap_or_else(|e| e.into_inner());
        if bad {
            s.insert(name.to_string());
        } else {
            s.remove(name);
        }
    }

    fn read_unlocked<T: DeserializeOwned>(&self, name: &str) -> Result<Option<T>, Unreadable> {
        let bytes = match fs::read(self.path(name)) {
            Ok(b) => b,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(Unreadable::Torn),
        };
        let v: Value = match serde_json::from_slice(&bytes) {
            Ok(v) => v,
            Err(_) => {
                let _ = self.set_aside_unlocked(name);
                return Err(Unreadable::Torn);
            }
        };
        match serde_json::from_value::<T>(v) {
            Ok(t) => {
                self.mark_shape(name, false);
                Ok(Some(t))
            }
            Err(_) => {
                self.mark_shape(name, true);
                Err(Unreadable::Shape)
            }
        }
    }

    fn write_unlocked<T: Serialize>(&self, name: &str, v: &T) -> io::Result<()> {
        let bytes = serde_json::to_vec(v).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
        self.write_raw_unlocked(name, &bytes)
    }

    /// 임시 파일에 다 쓴 뒤 이름을 바꿔요(반쯤 쓴 파일이 남지 않게).
    fn write_raw_unlocked(&self, name: &str, bytes: &[u8]) -> io::Result<()> {
        let path = self.path(name);
        let parent = path.parent().unwrap_or(&self.dir).to_path_buf();
        fs::create_dir_all(&parent)?;
        let file = path.file_name().map(|f| f.to_string_lossy().into_owned()).unwrap_or_default();
        let tmp = parent.join(format!("{file}.{}-{}.tmp", std::process::id(), self.seq.fetch_add(1, Ordering::SeqCst)));
        let res = (|| {
            let mut f = fs::File::create(&tmp)?;
            f.write_all(bytes)?;
            f.sync_all()?;
            fs::rename(&tmp, &path)?;
            if let Ok(d) = fs::File::open(&parent) {
                let _ = d.sync_all();
            }
            Ok(())
        })();
        if res.is_err() {
            let _ = fs::remove_file(&tmp);
        } else {
            self.mark_shape(name, false);
        }
        res
    }

    fn set_aside_unlocked(&self, name: &str) -> io::Result<()> {
        let from = self.path(name);
        let broken = self.dir.join("broken");
        fs::create_dir_all(&broken)?;
        let file = from.file_name().map(|f| f.to_string_lossy().into_owned()).unwrap_or_else(|| "file".into());
        let mut to = broken.join(format!("{file}.{}", now_ms()));
        let mut n = 1;
        while to.exists() {
            to = broken.join(format!("{file}.{}-{n}", now_ms()));
            n += 1;
        }
        fs::rename(&from, &to)?;
        self.mark_shape(name, false);
        Ok(())
    }

    /// 설치 번호(처음 켤 때 만든 UUID v4). 로그아웃해도 그대로예요.
    pub fn install_id(&self) -> io::Result<String> {
        let _g = self.guard();
        if let Ok(Some(i)) = self.read_unlocked::<Install>("install.json") {
            if is_uuid_v4(&i.install_id) {
                return Ok(i.install_id);
            }
        }
        let id = uuid_v4();
        self.write_unlocked("install.json", &Install { install_id: id.clone() })?;
        Ok(id)
    }

    /// 없으면 `Ok(None)`.
    pub fn read<T: DeserializeOwned>(&self, name: &str) -> Result<Option<T>, Unreadable> {
        let _g = self.guard();
        self.read_unlocked(name)
    }

    pub fn write<T: Serialize>(&self, name: &str, v: &T) -> io::Result<()> {
        let _g = self.guard();
        self.write_unlocked(name, v)
    }

    /// 바이트 파일 쓰기(상담 그림). `write`와 같이 임시 파일 → 이름 바꾸기예요.
    pub fn write_bytes(&self, name: &str, bytes: &[u8]) -> io::Result<()> {
        let _g = self.guard();
        self.write_raw_unlocked(name, bytes)
    }

    /// 바이트 파일 읽기(없거나 못 읽으면 `None`).
    pub fn read_bytes(&self, name: &str) -> Option<Vec<u8>> {
        let _g = self.guard();
        fs::read(self.path(name)).ok()
    }

    fn reread<T: DeserializeOwned>(&self, name: &str) -> io::Result<Option<T>> {
        match self.read_unlocked::<T>(name) {
            Ok(v) => Ok(v),
            Err(Unreadable::Torn) => Ok(None),
            Err(Unreadable::Shape) => {
                Err(io::Error::new(io::ErrorKind::InvalidData, format!("{name}의 모양을 알아볼 수 없어요")))
            }
        }
    }

    /// 잠금 안에서 다시 읽고(없거나 깨졌으면 기본값) 고친 뒤 써요.
    pub fn update<T: Serialize + DeserializeOwned + Default>(&self, name: &str, f: impl FnOnce(&mut T)) -> io::Result<T> {
        let _g = self.guard();
        let mut v = self.reread::<T>(name)?.unwrap_or_default();
        f(&mut v);
        self.write_unlocked(name, &v)?;
        Ok(v)
    }

    /// 잠금 안에서 다시 읽고 고쳐요. `f`가 `None`을 돌려주면 쓰지 않아요.
    pub fn update_if<T: Serialize + DeserializeOwned>(
        &self,
        name: &str,
        f: impl FnOnce(Option<T>) -> Option<T>,
    ) -> io::Result<Option<T>> {
        let _g = self.guard();
        let cur = self.reread::<T>(name)?;
        match f(cur) {
            Some(v) => {
                self.write_unlocked(name, &v)?;
                Ok(Some(v))
            }
            None => Ok(None),
        }
    }

    /// 잠금 안에서 다시 읽고 `f`가 참일 때만 지워요(그사이 다른 것으로 바뀌었으면 남겨요). 지웠으면 참.
    pub fn remove_if<T: DeserializeOwned>(&self, name: &str, f: impl FnOnce(&T) -> bool) -> io::Result<bool> {
        let _g = self.guard();
        match self.reread::<T>(name)? {
            Some(v) if f(&v) => fs::remove_file(self.path(name)).map(|_| true),
            _ => Ok(false),
        }
    }

    pub fn remove(&self, name: &str) -> io::Result<()> {
        let _g = self.guard();
        self.mark_shape(name, false);
        match fs::remove_file(self.path(name)) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }

    /// `broken/<이름>.<ms>`로 옮겨요.
    pub fn set_aside(&self, name: &str) -> io::Result<()> {
        let _g = self.guard();
        self.set_aside_unlocked(name)
    }

    /// 그 폴더의 `*.json` 이름(확장자 없이, 차례대로).
    pub fn names(&self, dir: &str) -> Vec<String> {
        let mut out: Vec<String> = fs::read_dir(self.path(dir))
            .map(|rd| {
                rd.flatten()
                    .filter_map(|e| {
                        let n = e.file_name().to_string_lossy().into_owned();
                        n.strip_suffix(".json").map(str::to_string)
                    })
                    .collect()
            })
            .unwrap_or_default();
        out.sort();
        out
    }

    /// 그 폴더에서 JSON인데 모양이 다른 파일 수(읽어 보다 모양이 달랐던 것 + 객체가 아닌 JSON).
    pub fn unreadable(&self, dir: &str) -> usize {
        let shape = self.shape.lock().unwrap_or_else(|e| e.into_inner()).clone();
        self.names(dir)
            .into_iter()
            .filter(|n| {
                let name = format!("{dir}/{n}.json");
                if shape.contains(&name) {
                    return true;
                }
                matches!(fs::read(self.path(&name)).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok()), Some(v) if !v.is_object())
            })
            .count()
    }

    /// JPEG(머리 `FF D8 FF`)이고 8 MiB 이하면 `photos/<sha>.jpg`로 베끼고 sha를 돌려줘요.
    pub fn put_photo(&self, src: &Path) -> io::Result<Option<String>> {
        let Ok(meta) = fs::metadata(src) else { return Ok(None) };
        if !meta.is_file() || meta.len() > PHOTO_MAX {
            return Ok(None);
        }
        let mut bytes = Vec::new();
        let Ok(f) = fs::File::open(src) else { return Ok(None) };
        f.take(PHOTO_MAX + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > PHOTO_MAX || !bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
            return Ok(None);
        }
        let sha = sha256_hex(&bytes);
        let _g = self.guard();
        let dest = self.photo_path(&sha);
        if !dest.exists() {
            let dir = self.dir.join("photos");
            fs::create_dir_all(&dir)?;
            let tmp = dir.join(format!("{sha}.jpg.{}-{}.tmp", std::process::id(), self.seq.fetch_add(1, Ordering::SeqCst)));
            let res = (|| {
                let mut f = fs::File::create(&tmp)?;
                f.write_all(&bytes)?;
                f.sync_all()?;
                fs::rename(&tmp, &dest)?;
                if let Ok(d) = fs::File::open(&dir) {
                    let _ = d.sync_all();
                }
                Ok::<(), io::Error>(())
            })();
            if let Err(e) = res {
                let _ = fs::remove_file(&tmp);
                return Err(e);
            }
        }
        Ok(Some(sha))
    }

    pub fn photo_path(&self, sha: &str) -> PathBuf {
        self.dir.join("photos").join(format!("{sha}.jpg"))
    }

    /// 사진 사본들: sha와 만든 때(ms). 사본 이름이 아니거나 만든 때를 모르는 파일은 빼요.
    pub fn photo_copies(&self) -> Vec<(String, i64)> {
        let Ok(rd) = fs::read_dir(self.dir.join("photos")) else { return Vec::new() };
        rd.flatten()
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                let sha = name.strip_suffix(".jpg").filter(|s| s.len() == 64)?.to_string();
                let made = e.metadata().ok()?.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?;
                Some((sha, made.as_millis() as i64))
            })
            .collect()
    }

    pub fn drop_photo(&self, sha: &str) {
        let _g = self.guard();
        let _ = fs::remove_file(self.photo_path(sha));
    }

    /// 열쇠(못 읽으면 빈 값).
    pub fn keys(&self) -> Keys {
        self.read::<Keys>("keys.json").ok().flatten().unwrap_or_default()
    }

    pub fn update_keys(&self, f: impl FnOnce(&mut Keys)) -> io::Result<Keys> {
        self.update("keys.json", f)
    }

    /// 작은 값들(못 읽으면 기본값).
    pub fn local(&self) -> Local {
        self.read::<Local>("local.json").ok().flatten().unwrap_or_default()
    }

    pub fn update_local(&self, f: impl FnOnce(&mut Local)) -> io::Result<Local> {
        self.update("local.json", f)
    }
}
