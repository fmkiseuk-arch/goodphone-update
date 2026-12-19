//! 남은 디스크 읽기(진짜·가짜).

use std::path::Path;

#[cfg(any(test, feature = "testkit"))]
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc,
};

/// `dir`이 있는 디스크에서 이 프로그램이 쓸 수 있는 남은 바이트. 못 읽으면 `None`이에요.
pub trait Disk: Send + Sync + 'static {
    fn free_bytes(&self, dir: &Path) -> Option<u64>;
}

/// 운영체제에 묻는 진짜 디스크.
pub struct RealDisk;

impl Disk for RealDisk {
    fn free_bytes(&self, dir: &Path) -> Option<u64> {
        os_free_bytes(dir)
    }
}

/// 유닉스: `statvfs`의 `f_bavail × f_frsize`(관리자 몫을 뺀, 보통 사용자가 쓸 수 있는 바이트).
#[cfg(unix)]
fn os_free_bytes(dir: &Path) -> Option<u64> {
    use std::ffi::CString;
    use std::mem::MaybeUninit;
    use std::os::unix::ffi::OsStrExt;

    let path = CString::new(dir.as_os_str().as_bytes()).ok()?;
    let mut st = MaybeUninit::<libc::statvfs>::uninit();
    // SAFETY: `path`는 NUL로 끝나는 글이고 `st`는 `statvfs` 하나가 들어갈 자리예요.
    // `statvfs`가 0을 돌려주면 `st`를 다 채운 것이라 그때만 `assume_init` 해요.
    let st = unsafe {
        if libc::statvfs(path.as_ptr(), st.as_mut_ptr()) != 0 {
            return None;
        }
        st.assume_init()
    };
    // 두 칸의 타입이 운영체제마다 달라요(32비트에서는 u32). 어디서나 잃는 값 없이 u64로 바꿔요.
    #[allow(clippy::useless_conversion)]
    let (blocks, block_size) = (u64::from(st.f_bavail), u64::from(st.f_frsize));
    blocks.checked_mul(block_size)
}

/// 윈도우: `GetDiskFreeSpaceExW`의 '부르는 사람이 쓸 수 있는 바이트'(사용자 할당량까지 셈한 값).
#[cfg(windows)]
fn os_free_bytes(dir: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

    let mut wide: Vec<u16> = dir.as_os_str().encode_wide().collect();
    if wide.contains(&0) {
        // 경로 가운데 NUL이 있으면 운영체제는 거기까지만 읽어요. 다른 폴더를 묻지 않게 그만둬요.
        return None;
    }
    wide.push(0);
    let mut free_to_caller: u64 = 0;
    // SAFETY: `wide`는 NUL로 끝나는 UTF-16 경로예요. 받는 자리는 `free_to_caller` 하나이고
    // 나머지 둘은 NULL이라 쓰지 않아요.
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut free_to_caller,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    (ok != 0).then_some(free_to_caller)
}

/// 시험용 디스크: 정한 바이트를 그대로 돌려줘요.
#[cfg(any(test, feature = "testkit"))]
pub struct FakeDisk {
    bytes: AtomicU64,
}

#[cfg(any(test, feature = "testkit"))]
impl FakeDisk {
    pub fn with(bytes: u64) -> Arc<FakeDisk> {
        Arc::new(FakeDisk {
            bytes: AtomicU64::new(bytes),
        })
    }

    pub fn set(&self, bytes: u64) {
        self.bytes.store(bytes, Ordering::SeqCst);
    }
}

#[cfg(any(test, feature = "testkit"))]
impl Disk for FakeDisk {
    fn free_bytes(&self, _dir: &Path) -> Option<u64> {
        Some(self.bytes.load(Ordering::SeqCst))
    }
}
