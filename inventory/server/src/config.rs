//! 서버 설정: 데이터 폴더의 경로들, 기다리는 시간, 서버 번호 파일.

use crate::ids;
use std::fs;
use std::io::{self, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// 서버가 듣는 기본 주소. 밖에서 바로 들어오지 못하게 127.0.0.1에만 들어요(설계 3장).
const DEFAULT_LISTEN: SocketAddr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 47180);

/// 기다리는 시간들. 시험은 짧게 바꿔서 써요.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Timing {
    /// 켠 뒤 첫 `hello`의 답을 기다리는 시간(약속 3-1).
    pub startup_gate: Duration,
    /// 사람이 기다리는 입구 부르기의 전체 기한(넘김과 다시 보내기 포함).
    pub door_deadline: Duration,
    /// 남은 시간이 이보다 적으면 입구에 다시 보내지 않아요.
    pub door_retry_floor: Duration,
    /// 뒤에서 하는 입구 부르기의 기한.
    pub door_background_deadline: Duration,
    /// `probe`의 기한(입구가 밖을 열어 보느라 60초 넘게 걸려요).
    pub door_probe_deadline: Duration,
    /// `backup_part`(조각 하나 올리기)와 `backup_list`(되살리기 목록. 쌓인 폴더마다 하나씩 물어요)의 기한.
    pub door_backup_part_deadline: Duration,
    /// `backup_done`(백업 마침)의 기한. 입구가 조각을 하나씩 다시 보고 오래된 백업을 정리한 뒤 답해서, 드라이브에 폴더가
    /// 쌓일수록 오래 걸려요(구글의 실행 한도는 6분. 점검 GASREAL-2 · OPSSAFE-1).
    pub door_backup_done_deadline: Duration,
    /// `hello` 간격.
    pub hello_every: Duration,
    /// `hello`에 답이 없을 때 다시 묻는 간격.
    pub hello_retry: Duration,
    /// 명단을 받는 간격(한 시간: 출퇴근에 새로 넣은 사람·매장이 하루를 기다리지 않게, 실무자 점검 DOOR-3).
    pub roster_every: Duration,
    /// 오래된 시험 묶음을 찾아 반려하는 간격.
    pub test_sweep_every: Duration,
    /// 서식지 바탕 그림 미리 받기에서 한 장 받은 뒤 쉬는 때(판매 ③ 약속 1-10).
    pub forms_gap: Duration,
    /// 되살리기가 입구에서 조각 하나를 못 받았을 때 다시 받기 전에 쉬는 때(점검 OPS-9).
    pub restore_retry_gap: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Timing {
            startup_gate: Duration::from_secs(8),
            door_deadline: Duration::from_secs(8),
            door_retry_floor: Duration::from_secs(3),
            door_background_deadline: Duration::from_secs(30),
            door_probe_deadline: Duration::from_secs(75),
            door_backup_part_deadline: Duration::from_secs(120),
            door_backup_done_deadline: Duration::from_secs(300),
            hello_every: Duration::from_secs(10 * 60),
            hello_retry: Duration::from_secs(30),
            roster_every: Duration::from_secs(60 * 60),
            test_sweep_every: Duration::from_secs(5 * 60),
            forms_gap: Duration::from_millis(crate::limits::FORMS_BG_GAP_MS),
            restore_retry_gap: Duration::from_secs(3),
        }
    }
}

/// 서버 설정.
#[derive(Clone, Debug)]
pub struct ServerConfig {
    /// 데이터 폴더(DB·사진·상태 파일·서버 번호).
    pub data_dir: PathBuf,
    /// 듣는 주소.
    pub listen: SocketAddr,
    /// 기다리는 시간들.
    pub timing: Timing,
    /// 접속 주소를 클라우드플레어가 주는 `CF-Connecting-IP` 머리글에서 읽을지(설계 4-2).
    pub trust_cf_ip: bool,
    /// 프로그램 폴더(`current`·`versions/`·`staging/`, 계획 3a). 시작 프로그램 밑에서 돌 때만 있어요.
    pub program_dir: Option<PathBuf>,
    /// 설치 화면이 듣는 주소(127.0.0.1만, 계획 3a). 없으면 설치 화면을 띄우지 않아요.
    pub setup_listen: Option<SocketAddr>,
}

impl ServerConfig {
    /// 기본값으로 만들어요: 127.0.0.1:47180, 기본 기다리는 시간, `trust_cf_ip` 참, 프로그램 폴더·설치 화면 없음.
    pub fn new(data_dir: PathBuf) -> ServerConfig {
        ServerConfig {
            data_dir,
            listen: DEFAULT_LISTEN,
            timing: Timing::default(),
            trust_cf_ip: true,
            program_dir: None,
            setup_listen: None,
        }
    }

    /// `<data>/setup.json`(설치 화면을 끝낸 표시)
    pub fn setup_file(&self) -> PathBuf {
        self.data_dir.join("setup.json")
    }

    /// `<data>/logs`
    pub fn logs_dir(&self) -> PathBuf {
        self.data_dir.join("logs")
    }

    /// `<data>/backup`
    pub fn backup_dir(&self) -> PathBuf {
        self.data_dir.join("backup")
    }

    /// `<data>/restore`
    pub fn restore_dir(&self) -> PathBuf {
        self.data_dir.join("restore")
    }

    /// `<data>/backup/work`(만드는 중인 백업 사본. 켤 때 비워요)
    pub fn work_dir(&self) -> PathBuf {
        self.backup_dir().join("work")
    }

    /// `<data>/db/goodphone.sqlite`
    pub fn db_path(&self) -> PathBuf {
        self.data_dir.join("db").join("goodphone.sqlite")
    }

    /// `<data>/photos`
    pub fn photos_dir(&self) -> PathBuf {
        self.data_dir.join("photos")
    }

    /// `<data>/photos/tmp`(올라오는 중인 사진)
    pub fn photos_tmp_dir(&self) -> PathBuf {
        self.photos_dir().join("tmp")
    }

    /// `<data>/mode.json`(서버 상태 깃발 파일)
    pub fn mode_file(&self) -> PathBuf {
        self.data_dir.join("mode.json")
    }

    /// `<data>/server_id`
    pub fn server_id_file(&self) -> PathBuf {
        self.data_dir.join("server_id")
    }
}

/// 서버 번호(약속 4-3)를 읽어요. 파일이 없으면 새로 만들어 적어요. 서버 번호는 DB에 넣지 않아요.
/// 파일의 값이 앞뒤 빈칸을 빼고 소문자 16진수 32자가 아니면 덮어쓰지 않고 `InvalidData` 오류를
/// 돌려줘요(서버 번호가 바뀌면 출퇴근 입구가 이 PC를 다른 서버로 봐요).
pub fn load_or_create_server_id(cfg: &ServerConfig) -> io::Result<String> {
    let path = cfg.server_id_file();
    match fs::read_to_string(&path) {
        Ok(text) => {
            let id = text.trim();
            if ids::unhex(id).is_some_and(|bytes| bytes.len() == 16) {
                Ok(id.to_string())
            } else {
                Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    format!("서버 번호 파일이 망가졌어요: {}", path.display()),
                ))
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            let id = ids::new_hex32();
            write_whole_file(&path, &id)?;
            Ok(id)
        }
        Err(e) => Err(e),
    }
}

/// 임시 파일에 다 쓰고 디스크에 내린 뒤 이름을 바꿔요. 도중에 전기가 나가도 반쯤 쓴 파일이 남지 않아요.
/// 서버 상태 깃발 파일(`mode`)도 이것으로 써요.
pub(crate) fn write_whole_file(path: &Path, text: &str) -> io::Result<()> {
    let tmp = path.with_extension("tmp");
    let mut file = fs::File::create(&tmp)?;
    file.write_all(text.as_bytes())?;
    file.sync_all()?;
    drop(file);
    fs::rename(&tmp, path)
}

/// 다 쓴 파일을 디스크에 내려요(쓰기로 열어 `sync_all`. 윈도우는 쓰기로 연 파일만 내릴 수 있어요). 복사한 파일의
/// 이름을 바꾸거나 그 파일을 믿고 다음 일을 하기 전에 불러요.
pub(crate) fn sync_file(path: &Path) -> io::Result<()> {
    fs::OpenOptions::new().write(true).open(path)?.sync_all()?;
    #[cfg(any(test, feature = "testkit"))]
    SYNCED
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .push(path.to_path_buf());
    Ok(())
}

/// 폴더 안의 이름 바꾸기를 디스크에 내려요(유닉스). 윈도우는 폴더를 이렇게 열 수 없어서 건너뛰어요.
pub(crate) fn sync_dir(dir: &Path) -> io::Result<()> {
    #[cfg(unix)]
    fs::File::open(dir)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = dir;
    Ok(())
}

/// 시험용 기록: 이 프로세스에서 디스크에 내린 파일의 길(계획 3a 마지막 검토 #4. 전기가 나가는 것은 시험할 수 없어서
/// 내렸는지만 봐요).
#[cfg(any(test, feature = "testkit"))]
static SYNCED: std::sync::Mutex<Vec<PathBuf>> = std::sync::Mutex::new(Vec::new());

/// 시험용: 이 프로세스에서 디스크에 내린 파일의 길(내린 차례대로).
#[cfg(any(test, feature = "testkit"))]
pub fn synced_files() -> Vec<PathBuf> {
    SYNCED
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .clone()
}
