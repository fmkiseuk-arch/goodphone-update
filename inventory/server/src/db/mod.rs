//! SQLite 층(설계 9-3): 쓰기는 스레드 하나가 차례로(`BEGIN IMMEDIATE` 안의 동기 클로저),
//! 읽기는 읽기 전용 연결 넷이 같이 해요(WAL이라 읽기가 쓰기를 기다리지 않아요).

pub mod schema;
pub mod settings;

use crate::error::{ApiError, Code};
use crate::ids;
use crate::log::Log;
use rusqlite::{Connection, OpenFlags, ToSql, Transaction, TransactionBehavior};
use std::panic::{self, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::Duration;
use tokio::sync::{oneshot, OwnedSemaphorePermit, Semaphore};

/// 읽기 전용 연결 수.
const READERS: usize = 4;
/// 다른 연결이 DB를 잡고 있으면 이만큼 기다려요.
const BUSY_TIMEOUT: Duration = Duration::from_millis(5000);
/// 무작위 번호의 기본 키가 겹치면 이만큼까지 다시 뽑아요.
const RANDOM_ID_RETRIES: usize = 20;

/// DB를 열지 못한 까닭.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DbOpenError {
    /// 이 서버보다 새 판의 표예요(`found` > `known`). 아무것도 건드리지 않았어요.
    SchemaNewer {
        found: i64,
        known: i64,
    },
    Sqlite(String),
    Io(String),
}

impl From<rusqlite::Error> for DbOpenError {
    fn from(e: rusqlite::Error) -> DbOpenError {
        DbOpenError::Sqlite(e.to_string())
    }
}

impl From<std::io::Error> for DbOpenError {
    fn from(e: std::io::Error) -> DbOpenError {
        DbOpenError::Io(e.to_string())
    }
}

/// 쓰기 스레드가 받는 일 하나.
type Job = Box<dyn FnOnce(&mut Connection) + Send>;

/// DB 손잡이. 복제해도 같은 쓰기 스레드와 읽기 연결을 써요.
#[derive(Clone)]
pub struct Db {
    inner: Arc<Inner>,
}

struct Inner {
    path: PathBuf,
    /// DB 오류(SQLite 코드)를 남기는 곳.
    log: Arc<Log>,
    /// 쓰기 스레드에 일을 보내는 곳. `close`가 닫아요.
    jobs: Mutex<Option<mpsc::Sender<Job>>>,
    writer: Mutex<Option<JoinHandle<()>>>,
    readers: Arc<ReadPool>,
    /// 바뀜 번호(`meta.chg`)를 올리고 커밋된 쓰기 트랜잭션 수(업데이트의 '조용함', 계획 3a).
    writes: Arc<AtomicU64>,
}

/// 읽기 전용 연결 넷. 빌리는 수는 `slots`가 연결 수만큼으로 막아요.
struct ReadPool {
    conns: Mutex<Vec<Connection>>,
    slots: Arc<Semaphore>,
}

impl Db {
    /// DB를 열어요: 폴더가 없으면 만들고, 표 버전을 올리고, 쓰기 스레드와 읽기 전용 연결 넷을 열어요.
    pub fn open(path: &Path, log: Arc<Log>) -> Result<Db, DbOpenError> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let mut writer = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE
                | OpenFlags::SQLITE_OPEN_CREATE
                | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )?;
        configure(&writer)?;
        schema::migrate(&mut writer)?;
        let readers = (0..READERS)
            .map(|_| open_read_only(path))
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let (jobs, queue) = mpsc::channel::<Job>();
        let handle = thread::Builder::new()
            .name("db-writer".to_string())
            .spawn(move || {
                for job in queue {
                    job(&mut writer);
                }
            })?;
        Ok(Db {
            inner: Arc::new(Inner {
                path: path.to_path_buf(),
                log,
                jobs: Mutex::new(Some(jobs)),
                writer: Mutex::new(Some(handle)),
                readers: Arc::new(ReadPool {
                    conns: Mutex::new(readers),
                    slots: Arc::new(Semaphore::new(READERS)),
                }),
                writes: Arc::new(AtomicU64::new(0)),
            }),
        })
    }

    /// 이 손잡이로 커밋된 쓰기 트랜잭션 가운데 바뀜 번호(`meta.chg`)를 올린 것의 수(연 뒤부터): 직원이 한 일
    /// (등록·확정·고치기·로그인)만 세요. 바뀐 줄이 없는 쓰기와 서버 자신의 기록(`local_kv`·`backup_runs`, 반려할 것
    /// 없는 반려)은 세지 않아요. 되돌린 쓰기와 다른 연결의 쓰기도 세지 않아요.
    pub fn write_count(&self) -> u64 {
        self.inner.writes.load(Ordering::SeqCst)
    }

    /// 쓰기 스레드에서 `BEGIN IMMEDIATE` → `f` → `Ok`면 `COMMIT`, `Err`거나 panic이면 `ROLLBACK`.
    /// panic은 `internal`로 바꾸고 쓰기 스레드는 그대로 살아 있어요. `f` 안에서 밖에 묻지 않아요.
    pub async fn write<T, F>(&self, f: F) -> Result<T, ApiError>
    where
        F: FnOnce(&Transaction<'_>) -> Result<T, ApiError> + Send + 'static,
        T: Send + 'static,
    {
        let (reply, answer) = oneshot::channel();
        self.submit(f, Reply::Async(reply))?;
        answer.await.unwrap_or_else(|_| Err(internal()))
    }

    /// `write`의 동기 판(런타임 밖의 켤 때). tokio의 막는 도구를 쓰지 않아서 런타임 안에서 불러도
    /// panic 하지 않아요. 그래도 async 코드에서는 `write`를 써요.
    pub fn write_sync<T, F>(&self, f: F) -> Result<T, ApiError>
    where
        F: FnOnce(&Transaction<'_>) -> Result<T, ApiError> + Send + 'static,
        T: Send + 'static,
    {
        let (reply, answer) = mpsc::channel();
        self.submit(f, Reply::Sync(reply))?;
        answer.recv().unwrap_or_else(|_| Err(internal()))
    }

    /// 읽기 전용 연결 하나를 빌려 `spawn_blocking`에서 `f`를 돌려요. `f`가 panic 해도 `internal`이고
    /// 연결은 풀로 돌아가요.
    pub async fn read<T, F>(&self, f: F) -> Result<T, ApiError>
    where
        F: FnOnce(&Connection) -> Result<T, ApiError> + Send + 'static,
        T: Send + 'static,
    {
        let pool = Arc::clone(&self.inner.readers);
        let slot = Arc::clone(&pool.slots)
            .acquire_owned()
            .await
            .map_err(|_| internal())?;
        let log = Arc::clone(&self.inner.log);
        let task = tokio::task::spawn_blocking(move || {
            let lease = Lease::take(pool, slot)?;
            let result = f(lease.conn());
            log_failure(&log, "read", &result);
            result
        });
        task.await.unwrap_or_else(|_| Err(internal()))
    }

    /// `read`의 동기 판(런타임 밖의 켤 때). 자기만의 짧은 읽기 전용 연결을 열어 써요.
    pub fn read_sync<T, F>(&self, f: F) -> Result<T, ApiError>
    where
        F: FnOnce(&Connection) -> Result<T, ApiError> + Send + 'static,
        T: Send + 'static,
    {
        let result = open_read_only(&self.inner.path)
            .map_err(ApiError::from)
            .and_then(|conn| f(&conn));
        log_failure(&self.inner.log, "read", &result);
        result
    }

    /// 쓰기 스레드를 끝내고(받아 둔 일은 마쳐요) 기다려요. 쉬는 읽기 연결도 닫아요. 다시 켜 보는 시험용이에요.
    pub fn close(self) {
        let jobs = self
            .inner
            .jobs
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take();
        drop(jobs);
        let writer = self
            .inner
            .writer
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take();
        if let Some(writer) = writer {
            // 쓰기 스레드는 일마다 panic을 잡아서 여기서 실패할 일은 없어요.
            let _ = writer.join();
        }
        self.inner
            .readers
            .conns
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clear();
    }

    fn submit<T, F>(&self, f: F, reply: Reply<T>) -> Result<(), ApiError>
    where
        F: FnOnce(&Transaction<'_>) -> Result<T, ApiError> + Send + 'static,
        T: Send + 'static,
    {
        // 기다리던 쪽이 떠나도 남게, 로그는 쓰기 스레드에서 답을 보내기 전에 써요.
        let log = Arc::clone(&self.inner.log);
        let writes = Arc::clone(&self.inner.writes);
        let job: Job = Box::new(move |conn: &mut Connection| {
            let result = run_in_transaction(conn, f).map(|(value, changed)| {
                // 커밋이 되고 바뀜 번호가 올랐을 때만이에요. 기다리는 쪽이 답을 받기 전에 세요.
                if changed {
                    writes.fetch_add(1, Ordering::SeqCst);
                }
                value
            });
            log_failure(&log, "write", &result);
            reply.send(result)
        });
        let jobs = self
            .inner
            .jobs
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let sender = jobs.as_ref().ok_or_else(internal)?;
        sender.send(job).map_err(|_| internal())
    }
}

/// 쓰기의 답을 돌려줄 곳: `write`는 tokio oneshot, `write_sync`는 std mpsc.
enum Reply<T> {
    Async(oneshot::Sender<Result<T, ApiError>>),
    Sync(mpsc::Sender<Result<T, ApiError>>),
}

impl<T> Reply<T> {
    fn send(self, result: Result<T, ApiError>) {
        // 기다리던 쪽이 이미 떠났으면(요청이 끊김) 답만 버려요. 쓰기는 이미 끝났어요.
        match self {
            Reply::Async(reply) => {
                let _ = reply.send(result);
            }
            Reply::Sync(reply) => {
                let _ = reply.send(result);
            }
        }
    }
}

/// `BEGIN IMMEDIATE` 안에서 `f`를 돌려요. `Ok`면 `COMMIT`하고 (값, 바뀜 번호가 올랐는지), `Err`·panic이면
/// `ROLLBACK`.
fn run_in_transaction<T, F>(conn: &mut Connection, f: F) -> Result<(T, bool), ApiError>
where
    F: FnOnce(&Transaction<'_>) -> Result<T, ApiError>,
{
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let before = meta_chg(&tx);
    match panic::catch_unwind(AssertUnwindSafe(|| f(&tx))) {
        Ok(Ok(value)) => {
            // 읽지 못하면 바뀐 것으로 쳐요(설치를 늦추는 쪽이 안전해요).
            let changed = match (before, meta_chg(&tx)) {
                (Some(a), Some(b)) => a != b,
                _ => true,
            };
            tx.commit()?;
            Ok((value, changed))
        }
        Ok(Err(e)) => {
            let _ = tx.rollback();
            Err(e)
        }
        Err(_) => {
            let _ = tx.rollback();
            Err(internal())
        }
    }
}

/// 바뀜 번호(`meta.chg`). 읽지 못하면 `None`.
fn meta_chg(conn: &Connection) -> Option<i64> {
    conn.query_row("SELECT chg FROM meta WHERE id = 1", [], |r| r.get(0))
        .ok()
}

/// 빌린 읽기 연결. 놓을 때(panic으로 풀릴 때도) 연결을 풀에 되돌린 뒤 자리를 내줘요.
struct Lease {
    conn: Option<Connection>,
    pool: Arc<ReadPool>,
    _slot: OwnedSemaphorePermit,
}

impl Lease {
    fn take(pool: Arc<ReadPool>, slot: OwnedSemaphorePermit) -> Result<Lease, ApiError> {
        let conn = pool
            .conns
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .pop()
            .ok_or_else(internal)?;
        Ok(Lease {
            conn: Some(conn),
            pool,
            _slot: slot,
        })
    }

    fn conn(&self) -> &Connection {
        self.conn
            .as_ref()
            .expect("돌려주기 전에는 늘 연결이 있어요")
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        if let Some(conn) = self.conn.take() {
            self.pool
                .conns
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .push(conn);
        }
    }
}

/// 모든 연결의 PRAGMA. `recursive_triggers`는 `INSERT OR REPLACE`가 지우기 금지 트리거를 피해 가지
/// 못하게 켜요(REPLACE가 옛 줄을 지울 때도 지우기 트리거가 돌아요). 시험용 서버의 자기 연결도 같은 것을 써요.
pub(crate) fn configure(conn: &Connection) -> rusqlite::Result<()> {
    conn.busy_timeout(BUSY_TIMEOUT)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "FULL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.pragma_update(None, "recursive_triggers", "ON")?;
    Ok(())
}

fn open_read_only(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    configure(&conn)?;
    Ok(conn)
}

fn internal() -> ApiError {
    ApiError::of(Code::Internal)
}

/// 까닭(`cause`. SQLite 코드)이 있는 실패를 로그 한 줄로 남겨요: 무엇(`op`)과 그 까닭만이에요. SQL 글과 값은
/// 남기지 않아요.
fn log_failure<T>(log: &Log, op: &str, result: &Result<T, ApiError>) {
    if let Err(ApiError {
        cause: Some(cause), ..
    }) = result
    {
        log.line("db", &[("op", op.to_string()), ("cause", cause.clone())]);
    }
}

/// 무작위 번호(`place_id`·`supplier_id`)로 한 줄을 넣고 그 번호를 돌려줘요. `sql`의 `?1` 자리에
/// `ids::random_id31()`이 들어가고 `params`는 `?2`부터예요. 기본 키가 겹칠 때만 20번까지 다시
/// 뽑아요. 이름 겹침 같은 다른 오류는 바로 돌려줘요.
pub fn insert_with_random_id(
    tx: &Transaction,
    sql: &str,
    params: &[&dyn ToSql],
) -> rusqlite::Result<i64> {
    let mut retries = 0;
    loop {
        let id = ids::random_id31();
        let mut all: Vec<&dyn ToSql> = Vec::with_capacity(params.len() + 1);
        all.push(&id);
        all.extend_from_slice(params);
        match tx.execute(sql, all.as_slice()) {
            Ok(_) => return Ok(id),
            Err(e) if is_primary_key_clash(&e) && retries < RANDOM_ID_RETRIES => retries += 1,
            Err(e) => return Err(e),
        }
    }
}

fn is_primary_key_clash(e: &rusqlite::Error) -> bool {
    matches!(
        e,
        rusqlite::Error::SqliteFailure(failure, _)
            if failure.extended_code == rusqlite::ffi::SQLITE_CONSTRAINT_PRIMARYKEY
    )
}
