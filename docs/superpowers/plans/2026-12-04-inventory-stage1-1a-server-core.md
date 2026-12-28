# 굳폰 재고 1단계 계획 1A: 서버 핵심(앱이 쓰는 쪽) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 앱 0.1.0이 쓰는 서버 전부(로그인·폰 등록·미리 검사·등록·사진·번호 찾기·최근 입고)를 `inventory/server/`에 만들고, 가짜 출퇴근 입구로 리눅스와 윈도우에서 시험해요.

**Architecture:** `goodphone-server` 꾸러미 하나(라이브러리 + 실행 파일)가 자기만의 cargo 작업 공간이에요. axum이 127.0.0.1에서 `/api/v1`을 받고, SQLite는 쓰기 스레드 하나(쓰기 = `BEGIN IMMEDIATE` 안의 동기 클로저)와 읽기 전용 연결 여럿으로 나눠요.
출퇴근 입구는 `Door` 트레이트 뒤에 있어요(진짜는 ureq로 HTTPS, 시험은 `FakeDoor`). 입구는 늘 트랜잭션 밖에서 부르고, 시각은 끼워 넣는 시계(`ServerClock`)에서만 읽어요.
`testkit` 피처가 진짜 서버를 임시 폴더·빈 포트·`FakeDoor`로 띄워 줘요(계획 1B·4가 같이 써요).

**Tech Stack:** Rust(로컬 1.97.0, CI 1.100.x) · tokio 1.54.1 · axum 0.8.9(`http1`·`json`·`query`·`tokio`만) · rusqlite 0.43.0(`bundled`, SQLite 3.54) · ureq 3.5.2(rustls + ring + webpki-roots) · serde/serde_json · sha2 0.11.3 · hmac 0.13.0 · base64 0.23.1 · getrandom 0.4.3 · tempfile 3.27.0(시험) · `goodphone-core`(경로 `../core`).

**Spec:** 뜻은 `docs/superpowers/specs/2026-12-03-inventory-stage1-server-design.md`(아래 '설계'), 모양은 `docs/superpowers/specs/2026-12-04-inventory-stage1-contracts.md`(아래 '약속'). 둘이 다르면 설계가 맞아요. 아래에서 '약속 2-5'는 약속 문서의 절, '설계 4-5'는 설계의 절이에요.

**이 계획이 만들지 않는 것**(먼저 만들지 마세요)

| 무엇 | 어느 계획 |
|---|---|
| PC API(`/pc/api`, `/pc/photos`)와 PC 화면, 확인·반려·빼기·되돌리기의 권한과 조건, 입고가·결제 규칙, 모델 표·거래처·설정 고치기, PC 로그인(6자리·브라우저 승인·관리자), 미리 보기 사진 | 1B |
| 출퇴근 입구 스크립트(`attendance/Code.gs`의 `doPost`) | 2 (약속 3장만 보고 따로 만들어요) |
| 윈도우 서비스·시작 프로그램·판 폴더, `설치.cmd`, 설치 화면(47181), 업데이트, 백업·되살리기·PC 옮기기, 상태 파일, 로그 파일 나누기, `cloudflared` 돕기, `claim` | 3 |
| 안드로이드 앱 0.1.0 | 4 |

1A가 그 계획들에 주는 것은 각 Task의 **Interfaces**에 적었어요: 전체 표(Task 3. 뒤 계획은 1단계 기능 때문에 표 버전을 올리지 않아요), 입구 부르기와 상태 깃발(Task 4), API 층(Task 5), `hello` 한 번(Task 6), 기기 함수(Task 8), 잠금·알림(Task 9), 상태 화살표 함수(Task 12), 사진 경로와 켤 때 맞춰 보기(Task 15), 시험 묶음 반려(Task 16), `testkit`과 스크립트용 시험 서버(Task 5·18).

## Global Constraints

- **공개 저장소예요.** 시험 값은 모두 지어낸 것만 써요: 이름 `김시험`·`박시험`·`이시험`·`테스트`, 매장 `다산`·`창동`·`사무실(왕)`, 위치 `본점`·`창동`·`다산`, 거래처 `시험거래처`, 번호 `0000001`…·`TESTSN0001`, 비밀번호 `0420`·`735190`(그리고 '비밀이 새지 않음' 시험만 쓰는 `73519046`·`86420975`. 16진수 글에 우연히 나올 수 없는 긴 값이라 시험이 우연히 깨지지 않아요), 공유 키 `TEST-DOOR-KEY`. 진짜 IMEI·일련번호·직원 이름·사진은 어디에도 넣지 않아요.
- GitHub 릴리스를 만들지 않아요. push 하지 않아요. `upload`라는 가지를 만들지 않아요.
- **비밀**(비밀번호, 공유 키, 열쇠(`gp1_…`), 대기표(`gw1_…`), 영수증 열쇠)은 로그·`events`·오류 글·시험 출력에 남기지 않아요. 이런 값을 든 타입에는 `Debug`를 derive 하지 않고, 로그는 `log::Log::line(&self, what: &str, fields: &[(&str, String)])`로만 쓰며 거기에 요청 본문·머리글을 넘기지 않아요.
- 도구: rustc 1.97.0에서 빌드돼야 해요(1.97.0에 없는 기능 금지). edition 2021. 의존성은 Task 1의 `Cargo.toml`에 적은 것뿐이에요(새 크레이트 금지. 윈도우 `exe.gz`가 7MB를 넘으면 안 돼요, 설계 11-3). `unsafe`는 `src/disk.rs`의 남은 디스크 읽기 두 함수에만 써요.
- **윈도우에서도 모든 시험이 통과해야 해요**(CI가 `cargo test --locked`를 ubuntu와 windows에서 돌려요). 임시 폴더는 `tempfile`, 경로는 `Path::join`, 포트는 `127.0.0.1:0`. `/tmp`·유닉스 권한·시그널·`\n` 줄바꿈 가정·경로 구분자 가정을 쓰지 않아요.
- 시각은 `state.clock.now_ms()`(서버 시계, 약속 0-2)만 써요. `SystemTime::now()`는 `clock.rs`의 `SystemClock` 한 곳에만 있어요. 기다리는 시간(8초·30초·10분 등)은 `cfg.timing`에서 읽어요(시험이 줄여요).
- **쓰기 연결을 잡은 채 밖에 묻지 않아요**(설계 5-3): `Db::write`의 클로저는 동기 함수예요. 그 안에서 입구를 부르거나 `block_on` 하지 않아요. 입구는 트랜잭션 **앞**에서 불러요.
- DB: `DELETE`를 쓰지 않아요(트리거가 막아요. 지울 일은 `deleted = 1`이나 상태 칸으로). `INSERT OR REPLACE`도 쓰지 않아요(`recursive_triggers=ON`이라 지우기 금지 트리거에 걸려요). 덮어쓰기는 `INSERT … ON CONFLICT(<키>) DO UPDATE SET …`예요. `chg`는 트리거가 채우니 `INSERT`·`UPDATE` 문에 `chg`를 쓰지 않아요. 표 버전 올리기는 더하기만 해요.
- 값 쓰는 법(약속 0-1): 때는 UTC ms 정수(`_at`), 날짜는 한국 날짜 `YYYY-MM-DD`(`_date`, 늘 UTC+9), 고르는 값은 영어 소문자, JSON 칸은 snake_case, 번호는 대문자.
- 실패는 `ApiError` 하나로만 내요(약속 0-3, 1-10): HTTP 상태 + `{"error":{"code","message",…}}`. `/api/v1` 안에서는 404·405·413·500도 이 모양이에요.
- `/api/v1`의 어떤 응답에도 이 칸 이름이 없어야 해요(약속 2-1): `cost` `cost_auto` `cost_cleared` `cost_rule` `cost_wait` `cost_wait_count` `cost_wait_fill` `payment` `payment_own` `payment_methods` `default_payment` `release_price` `marks` `data` `auto` `before` `after`. 앱 응답은 앱 전용 구조체로만 만들어요(DB 줄이나 PC용 구조체를 그대로 내보내지 않아요).
- 숫자(약속 0-5, 4-1 · 설계 4-2, 4-5. `src/limits.rs`에 상수로 둬요): JSON 1MB(1,048,576) · 사진 8MB(8,388,608) · 한 묶음·한 검사 500대 · 한 대 사진 4장 · 사유·비고 200자 · 이름 60자 · 송장 40자(글자 수는 `chars().count()`) · 돈 0~100,000,000 · 기기 열쇠 60일(마지막으로 쓴 때부터) · 묶음 열쇠 24시간, 새 등록은 2시간 · 대기표 24시간 · 잠금 (이름, 기기) 5번 → 10분, 주소 1시간 20번 넘게 → 1시간 · 알림 이름마다 하루 10번 넘게, 전체 1시간 50번 넘게 · 근무 기억 10분 · 늦은 묶음 30분 · 폰 시계 5분/15일 · 최근 입고 14일 · 시험 묶음 6시간 · 디스크 2GB(2,147,483,648) · 서버 시계 1시간 · 먼저 답할 때 버리며 읽는 본문 64MB(67,108,864).
- **본문을 다 읽기 전에 답을 정했으면**(413, 이미 받은 사진의 200, 409 `photo_not_wanted`, 503, 문지기·버전·열쇠의 거절, 주소 자리 값(`{sha256}`·`{batch_id}`)의 400, 404·405) 남은 본문을 `http::scope::drain`으로 `DRAIN_MAX`(64MB)까지 읽어 버린 **뒤에** 답해요(저장도 검사도 하지 않아요. 약속 0-5). 읽지 않고 답하면 hyper가 연결을 닫아서, 본문을 보내던 앱은 답 대신 연결 오류(Broken pipe)를 받고 '보내는 중'으로 끝없이 다시 보내요. 본문이 `DRAIN_MAX`를 넘으면 그때 답을 보내고 연결을 닫아요(약속 0-5).
- 화면에 띄울 글(`message`)과 주석은 쉬운 한국어 해요체예요. 식별자는 영어예요.
- 시험 명령: 서버는 `cd inventory/server && cargo test --locked`, core는 `cd inventory && cargo test -p goodphone-core`. Task를 끝낼 때마다 서버 전체 시험이 통과해야 해요.
- 커밋: Task마다 하나(시험과 구현을 같이). 제목은 한국어 + `feat(server):`·`test(server):`·`feat(core):` 같은 앞머리. 본문 끝에는 실행하는 세션이 알려 주는 꼬리말(`Co-Authored-By`, `Claude-Session`)을 붙여요. `git add`는 Task에 적은 경로만 해요.

## Review Focus

1. **비밀이 로그나 입구 기록에 남는 길**(설계 1장 성공 기준, 13장 목록에는 시험이 없어요): 로그인 한 번과 등록 한 번 뒤에 로그 줄·`FakeDoor` 기록·`events` 어디에도 비밀번호·열쇠·공유 키가 없어야 해요 → Task 8 `t08_login::secrets_never_in_logs_events_or_door_records`, 그리고 모든 주소·명단 돌기·알림까지 지난 뒤를 보는 Task 17 `t17_no_leak::no_secret_anywhere_after_all_samples`.
2. **모양이 이상한 요청**(칸에 글 대신 숫자, 201자 비고, 제어 글자가 든 이름, 500대 넘는 묶음, 소수로 온 대수): 500이 아니라 400 `bad_request`(`field`)여야 하고 서버는 계속 돌아야 해요 → Task 11 `t11_register::odd_shapes_are_400_with_field_never_500`.
3. **등록은 됐는데 답을 못 받고 서버가 다시 켜진 경우**(정전): 같은 `batch_id`를 다시 보내면 다시 켠 뒤에도 처음 결과와 같은 영수증이 와야 해요 → Task 11 `t11_register::same_batch_after_restart_returns_first_result`.
4. **올라오다 끊긴 사진**: 임시 파일이 사진 폴더에 남지 않고, DB는 '기다리는 중' 그대로이고, 같은 사진을 다시 보내면 받아야 해요 → Task 15 `t15_photos::half_upload_leaves_nothing_and_retry_is_stored`.
5. **본문을 다 받기 전에 정해지는 답**(1MB 넘는 묶음, 이미 받은 사진을 다시 보냄, 기다리지 않는 사진, 8MB 넘는 사진, 옛 앱의 큰 묶음): 앱이 연결 오류가 아니라 읽을 수 있는 답(413·200·409·403)을 받아야 해요. 아니면 '보내는 중'으로 끝없이 다시 보내요 → Task 15 `t15_photos::stored_photo_again_is_200_without_reading_body`(4MB 본문 10번)·`size_limit_counts_bytes`, Task 11 `t11_register::big_batch_with_old_version_gets_403`.

---

## File Structure

`inventory/server/` (새 꾸러미. 자기 `[workspace]`, `Cargo.lock`도 커밋해요. `target/`은 `inventory/.gitignore`의 `target/`이 이미 가려요)

| 파일 | 맡은 일 하나 |
|---|---|
| `Cargo.toml` · `Cargo.lock` | 꾸러미·의존성 고정·`testkit` 피처·release 설정(`panic = "unwind"`) |
| `src/main.rs` | 실행 파일: `run --data-dir <폴더> [--listen 127.0.0.1:47180]` → `serve` |
| `src/lib.rs` | 모듈 선언, `AppState`, `build_state`, `router`, `serve`, `TESTKIT` |
| `src/config.rs` | `ServerConfig`·`Timing`, 데이터 폴더의 경로들, 서버 번호 파일 |
| `src/limits.rs` | 한도·기한 상수 |
| `src/clock.rs` | `Clock`·`SystemClock`·`ServerClock`(구글 시각으로 고침), 한국 날짜 도우미, `TestClock` |
| `src/ids.rs` | 무작위 값·열쇠·해시·HMAC·UUID 확인·판 번호 견주기 |
| `src/jcs.rs` | 정해진 JSON(RFC 8785 방식) 쓰기 |
| `src/log.rs` | 로그 한 줄 쓰기(시험에서는 메모리에 모아요) |
| `src/error.rs` | `ApiError`와 코드 표(약속 1-10 전부) |
| `src/db/mod.rs` | `Db`: 쓰기 스레드, 읽기 연결, 열기·PRAGMA |
| `src/db/schema.rs` · `src/db/schema_v1.sql` | 표 버전 올리기, 전체 DDL, `chg`·지우기 금지 트리거 만들기 |
| `src/db/settings.rs` | `SettingsCache`, 설정 읽기·쓰기, `new_epoch` |
| `src/events.rs` | 기록 더하기, 기록 종류 상수, 앱용 기록 보기 |
| `src/door/mod.rs` | `Door` 트레이트, `DoorClient`(봉투·기한·다시 보내기·동시 2개), 답 타입, API 실패로 바꾸기 |
| `src/door/http.rs` | 진짜 입구: ureq, 302 한 번 따라가기, JSON 아닌 답 나누기 |
| `src/door/fake.rs` | `FakeDoor`(시험이 답을 정하고 본 요청을 적어 둬요) |
| `src/mode.rs` | `ModeCtl`: 재고 서버 아님·옮기는 중·시계 틀림·켠 뒤 문 열림의 깃발, 상태 파일 |
| `src/jobs.rs` | 뒤에서 도는 일: `hello` 한 번·돌기, 하루 명단, 시험 묶음 반려 |
| `src/http/mod.rs` | 길잡이 조립, 맨 바깥 머리글 층 |
| `src/http/scope.rs` | API 층(`X-Gp-Epoch`·`X-Gp-Now`, 404·405 JSON, panic → 500), `ApiJson` |
| `src/http/gate.rs` | 켠 뒤·재고 서버 아님 층, `Gate`(버전 → 쓰기 멈춤), 접속 주소 읽기 |
| `src/api_v1.rs` | `/api/v1` 주소 표와 `hello`·`me`·`lists`·`logout` 처리 |
| `src/auth/key.rs` | 열쇠 만들기·찾기(`Key` 꺼내기)·끊기 |
| `src/auth/login.rs` | `login`·`login/wait` |
| `src/auth/devices.rs` | 기기 줄: 로그인 때의 판단, 승인·거절·해제·공용 |
| `src/auth/lockout.rs` | 틀림 세기, 잠금, 알림 기준 |
| `src/auth/roster.rs` | 하루 한 번 명단으로 열쇠 끊기 |
| `src/work.rs` | 오늘 근무 저장소(`today_seen`), 매장 → 위치, 표시 이름 |
| `src/numbers.rs` | 번호 규칙(서버 쪽), '같은 번호인가'를 판단하는 한 곳 |
| `src/models.rs` | 열쇠로 모델 찾기 |
| `src/intake/body.rs` | 묶음·폰 본문의 모양과 한도 확인 |
| `src/intake/judge.rs` | 번호 한 대의 판정(검사와 등록이 같이 써요), 관찰 기록 |
| `src/intake/check.rs` | `POST check` |
| `src/intake/arrows.rs` | 상태 화살표(설계 9-2)와 묶음 상태·최근 확인·반려 칸 |
| `src/intake/register.rs` | `POST batches`의 순서 1~6 |
| `src/intake/place.rs` | 시각·위치·표시를 정하는 순수 함수(약속 2-5의 표) |
| `src/intake/receipt.rs` | 내용 해시, 영수증 서명과 확인 |
| `src/disk.rs` | 남은 디스크 읽기(`Disk` 트레이트, 진짜·가짜) |
| `src/photos.rs` | 사진 목록·받기·저장·켤 때 맞춰 보기 |
| `src/lookup.rs` | `GET lookup`, `GET batches/recent` |
| `src/testkit.rs` | `TestServer`·`Http`·씨앗 도우미·글 명령(스크립트용) |
| `examples/testkit_server.rs` | 스크립트가 띄우는 시험 서버(1B·4용) |
| `tests/t01_smoke.rs` … `tests/t18_commands.rs` | Task마다 하나의 통합 시험 파일(진짜 임시 파일 DB, WAL. Task 2만 core에 있어요) |
| `README.md` | 돌리는 법·시험하는 법 |

`inventory/core/` (고침): `src/label.rs`(`number_ok`·`number_matches`), `src/lib.rs`(내보내기), `tests/server_rules.rs`(새 시험).

---

### Task 1: 꾸러미 뼈대와 기본 도구

**Files:**
- Create: `inventory/server/Cargo.toml`, `inventory/server/Cargo.lock`(cargo가 만들어요), `inventory/server/src/{main.rs,lib.rs,config.rs,limits.rs,clock.rs,ids.rs,jcs.rs,log.rs,disk.rs}`
- Test: `inventory/server/tests/t01_smoke.rs`, 그리고 `clock.rs`·`ids.rs`·`jcs.rs` 안의 `#[cfg(test)] mod tests`

**Interfaces:**
- Produces:
  - `pub const TESTKIT: bool = cfg!(feature = "testkit");` · `pub fn server_version() -> &'static str`(= `CARGO_PKG_VERSION`, `"0.1.0"`)
  - `config`: `pub struct Timing { pub startup_gate: Duration, pub door_deadline: Duration, pub door_retry_floor: Duration, pub door_background_deadline: Duration, pub door_probe_deadline: Duration, pub hello_every: Duration, pub hello_retry: Duration, pub roster_every: Duration, pub test_sweep_every: Duration }` — `Default`는 8초 · 8초 · 3초 · 30초 · 75초 · 10분 · 30초 · 24시간 · 5분.
    `pub struct ServerConfig { pub data_dir: PathBuf, pub listen: SocketAddr, pub timing: Timing, pub trust_cf_ip: bool }`(`trust_cf_ip` 기본 참).
    `impl ServerConfig { pub fn db_path(&self) -> PathBuf /* <data>/db/goodphone.sqlite */; pub fn photos_dir(&self) -> PathBuf /* <data>/photos */; pub fn photos_tmp_dir(&self) -> PathBuf /* <data>/photos/tmp */; pub fn mode_file(&self) -> PathBuf /* <data>/mode.json */; pub fn server_id_file(&self) -> PathBuf /* <data>/server_id */ }`
    `pub fn load_or_create_server_id(cfg: &ServerConfig) -> std::io::Result<String>` — 파일이 있으면 읽고(앞뒤 빈칸 빼고 32자 16진수인지 확인), 없으면 `ids::new_hex32()`를 써 넣어요. 서버 번호는 DB에 넣지 않아요(약속 4-3).
  - `limits`: Global Constraints의 숫자를 `pub const`로(ms는 `i64`, 바이트는 `usize`/`u64`). 이름: `JSON_MAX`, `PHOTO_MAX`, `UNITS_MAX`, `PHOTOS_PER_UNIT`, `TEXT_MAX`(200), `NAME_MAX`(60), `TRACKING_MAX`(40), `MONEY_MAX`, `KEY_DEVICE_IDLE_MS`, `KEY_BATCH_MS`, `BATCH_REGISTER_MS`, `WAIT_TICKET_MS`, `PC_SESSION_MS`(12시간, 1B가 써요), `LOCK_PAIR_N`(5), `LOCK_PAIR_MS`, `LOCK_IP_N`(20), `LOCK_IP_MS`, `ALERT_NAME_DAY`(10), `ALERT_ALL_HOUR`(50), `ALERT_ADMIN_DAY`(5), `WORK_MEMORY_MS`, `LATE_MS`, `PHONE_AHEAD_MS`(5분), `PHONE_BEHIND_MS`(15일), `OFFSET_FLAG_MS`(5분), `RECENT_MS`(14일), `TEST_BATCH_MS`(6시간), `DISK_MIN`, `CLOCK_WRONG_MS`(1시간), `TOUCH_EVERY_MS`(1시간), `PHOTO_LOST_MS`(7일), `DRAIN_MAX`(67,108,864), `DOOR_REPLY_MAX`(8,388,608. 입구의 답을 읽는 한도: 약속 3-6의 가장 큰 답인 `backup_get` 조각 4MB의 base64(약 5.6MB)와 봉투가 들어가요).
  - `clock`: `pub trait Clock: Send + Sync + 'static { fn pc_now_ms(&self) -> i64; }` · `pub struct SystemClock;` ·
    `pub struct ServerClock { … }` — `pub fn new(pc: Arc<dyn Clock>) -> Self`, `pub fn now_ms(&self) -> i64`(= PC 시각 − 마지막으로 잰 `PC − 구글`. 아직 못 쟀으면 PC 시각 그대로), `pub fn pc_now_ms(&self) -> i64`, `pub fn observe_google(&self, google_now_ms: i64) -> i64`(지금의 `PC − 구글`을 적고 돌려줘요), `pub fn pc_minus_google_ms(&self) -> Option<i64>`.
    `pub fn kst_date(ms: i64) -> String`(`"2026-12-04"`) · `pub fn kst_md(ms: i64) -> String`(`"12/4"`, 앞 0 없이) · `pub fn kst_hour(ms: i64) -> u32` · `pub fn kst_prev_date(date: &str) -> Option<String>` · `pub fn utc_iso(ms: i64) -> String`(`"2026-12-04T05:05:03.000Z"`. 로그 줄의 시각).
    `#[cfg(any(test, feature = "testkit"))] pub struct TestClock` — `pub fn at(ms: i64) -> Arc<TestClock>`, `pub fn set(&self, ms: i64)`, `pub fn add(&self, ms: i64)`, `impl Clock`.
  - `ids`: `pub fn random_bytes<const N: usize>() -> [u8; N]` · `pub fn hex(b: &[u8]) -> String`(소문자) · `pub fn unhex(s: &str) -> Option<Vec<u8>>` · `pub fn new_hex32() -> String`(16바이트) · `pub fn new_token(prefix: &str) -> String`(`prefix` + 32바이트의 base64url, 채움 글자 없이 43자) · `pub fn sha256_hex(b: &[u8]) -> String` · `pub fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32]` · `pub fn ct_eq(a: &[u8], b: &[u8]) -> bool`(길이가 같을 때 걸리는 시간이 값과 상관없게) · `pub fn is_uuid_v4(s: &str) -> bool`(소문자·하이픈 36자, 셋째 묶음이 `4`로, 넷째 묶음이 `8`·`9`·`a`·`b`로 시작) · `pub fn new_uuid_v4() -> String` · `pub fn is_sha256_hex(s: &str) -> bool`(소문자 16진수 64자) · `pub fn random_id31() -> i64`(1~2,147,483,647) · `pub fn version_triplet(s: &str) -> Option<(u32, u32, u32)>`(`숫자.숫자.숫자`만. 앞뒤 빈칸·`v`·넷째 숫자는 `None`).
  - `jcs`: `pub fn to_jcs(v: &serde_json::Value) -> String` — 객체의 키는 UTF-16 코드 단위 순, 빈칸 없음, 글은 `serde_json`의 글 쓰기 그대로(한글은 그대로), 정수는 그대로. 소수는 우리 값에 없어요(오면 `serde_json`이 쓰는 대로).
  - `log`: `pub struct Log` — `pub fn stderr() -> Arc<Log>`, `pub fn memory() -> Arc<Log>`(시험용), `pub fn line(&self, what: &str, fields: &[(&str, String)])`(한 줄: `<UTC ISO 시각> <what> k=v …`. 시각은 `clock::utc_iso(clock::SystemClock.pc_now_ms())`로 써요. `SystemTime::now()`는 `clock.rs` 안에만 있어요), `pub fn lines(&self) -> Vec<String>`(메모리일 때만 채워져요).
  - `disk`: `pub trait Disk: Send + Sync + 'static { fn free_bytes(&self, dir: &std::path::Path) -> Option<u64>; }` · `pub struct RealDisk;`(유닉스: `libc::statvfs`의 `f_bavail × f_frsize`, 윈도우: `windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW`의 '부르는 사람이 쓸 수 있는 바이트'. 못 읽으면 `None`) · `#[cfg(any(test, feature = "testkit"))] pub struct FakeDisk` — `pub fn with(bytes: u64) -> Arc<FakeDisk>`, `pub fn set(&self, bytes: u64)`.

- [ ] **Step 1: `Cargo.toml`을 이대로 써요**(판은 2026-12-04에 `cargo search`·`cargo info`로 확인했고, 같은 목록을 시험 삼아 빌드해 봤어요)

```toml
[package]
name = "goodphone-server"
version = "0.1.0"
edition = "2021"
description = "굳폰 재고 서버(가게 PC)"
publish = false

# 앱 작업 공간(inventory/Cargo.toml)의 release 설정(panic=abort, opt-level z)과 섞이지 않게 따로 둬요.
[workspace]

[features]
# 시험용 서버·가짜 출퇴근 입구(계획 1B·4도 써요). 진짜 exe에는 넣지 않아요.
testkit = ["dep:tempfile"]

[dependencies]
goodphone-core = { path = "../core" }
tokio = { version = "1.54.1", default-features = false, features = ["rt-multi-thread", "net", "time", "sync", "macros"] }
axum = { version = "0.8.9", default-features = false, features = ["http1", "json", "query", "tokio"] }
http-body-util = "0.1.5"
rusqlite = { version = "0.43.0", features = ["bundled"] }
ureq = { version = "3.5.2", default-features = false, features = ["rustls"] }
serde = { version = "1.0.229", features = ["derive"] }
serde_json = "1.0.154"
sha2 = "0.11.3"
hmac = "0.13.0"
base64 = "0.23.1"
getrandom = "0.4.3"
tempfile = { version = "3.27.0", optional = true }

[target.'cfg(unix)'.dependencies]
libc = "0.2.191"

[target.'cfg(windows)'.dependencies]
windows-sys = { version = "0.61.2", features = ["Win32_Storage_FileSystem"] }

[dev-dependencies]
# 자기 자신을 testkit 피처와 함께: 그냥 `cargo test`만 해도 모든 시험이 testkit을 써요(CI가 피처를 따로 주지 않아요).
goodphone-server = { path = ".", features = ["testkit"] }
tempfile = "3.27.0"

# 한 요청이 panic 해도 서버가 죽지 않게 unwind예요.
[profile.release]
opt-level = "s"
lto = true
codegen-units = 1
strip = true
panic = "unwind"
```

  뒤 Task는 `Cargo.toml`의 의존성을 건드리지 않아요(Task 18이 `[[example]]` 하나만 더해요). API가 낯설면 여기 적은 판의 문서를 봐요: hmac 0.13은 `hmac::{Hmac, KeyInit, Mac}`의 `new_from_slice`, getrandom 0.4는 `getrandom::fill(&mut buf)`, base64 0.23은 `base64::engine::general_purpose::URL_SAFE_NO_PAD`.
- [ ] **Step 2: 시험 쓰기**
  - `tests/t01_smoke.rs`: `version_is_0_1_0`(`server_version() == "0.1.0"`), `testkit_feature_is_on_in_tests`(`assert!(goodphone_server::TESTKIT)`), `server_id_is_created_once`(임시 폴더에서 두 번 부르면 같은 32자 16진수, 파일 내용도 같아요), `timing_defaults`(`startup_gate` 8초, `hello_retry` 30초, `hello_every` 600초, `door_probe_deadline` 75초), `real_disk_reports_free_space`(임시 폴더에 `RealDisk.free_bytes` → `Some(n)`, `n > 0`), `fake_disk_can_be_set`.
  - `clock::tests`: `kst_date_rolls_at_15_utc`(`kst_date(1796396399999) == "2026-12-04"`, `kst_date(1796396400000) == "2026-12-05"`), `kst_md_has_no_zero_pad`(`kst_md(1796086800000) == "12/1"`), `kst_hour_is_utc_plus_9`(`kst_hour(1796327940000) == 4`, `kst_hour(1796328000000) == 5`), `prev_date`(`"2026-12-01"` → `"2026-11-30"`, `"2027-01-01"` → `"2026-12-31"`), `utc_iso_shape`(`utc_iso(1796360703000) == "2026-12-04T05:05:03.000Z"`),
    `server_clock_follows_google`(`TestClock::at(1_000_000)`; 재기 전 `now_ms() == 1_000_000`·`pc_minus_google_ms() == None`; `observe_google(940_000)`이 `60_000`을 돌려주고 `now_ms() == 940_000`; `add(5_000)` 뒤 `945_000`).
  - `ids::tests`: `token_shape`(`new_token("gp1_")`는 47자, `gp1_`로 시작, 나머지는 `[A-Za-z0-9_-]`, 두 번 부르면 달라요), `hex32_shape`, `sha256_known`(`sha256_hex(b"abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"`),
    `hmac_known`(`hex(&hmac_sha256(&[b'k'; 32], b"gp-receipt-v1\n{}")) == "382e7d26e6919f4711f733dcf07f74e0899e840a799ed469ff95c1e6b93b9bc3"`), `uuid_v4_check`(`"0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11"` 참; 대문자·`…-1d5e-…`(버전 1)·`…-4d5e-7a7b-…`·35자·빈 글은 거짓; `is_uuid_v4(&new_uuid_v4())`),
    `random_id31_in_range`(1,000번 모두 1..=2147483647), `version_triplet_rules`(`"0.1.0"` → `(0,1,0)`, `"0.10.0" > "0.9.0"`(튜플로 견줌), `"0.1"`·`"v0.1.0"`·`"0.1.0.1"`·`" 0.1.0"`·`"0.1.x"`·`""`는 `None`), `ct_eq_basic`.
  - `jcs::tests`: `sorts_keys_and_keeps_korean`(`{"b":1,"a":"가\n\"x\"","c":[true,null,{"z":0,"y":-5}]}` → 글이 정확히 `{"a":"가\n\"x\"","b":1,"c":[true,null,{"y":-5,"z":0}]}`(여기서 `\n`과 `\"`는 JSON 이스케이프 글자 그대로)이고 그 SHA-256이 `7aaf984655f7ac0f6e3fe5f6f5e86a9938a99c103c7e5d71592b72c60592990d`), `empty_containers`(`{}`·`[]`), `big_integer_stays_integer`(`1796360698800`).
- [ ] **Step 3: 실패 확인** — `cd inventory/server && cargo test` → FAIL(없는 이름). 이때 `Cargo.lock`이 생겨요.
- [ ] **Step 4: 구현** — 위 Interfaces대로. `main.rs`는 지금은 인자를 읽어 `ServerConfig`를 만들고 "아직 서버가 없어요"를 찍고 끝내요(Task 5가 `serve`를 이어요). (확인함: cargo 1.97에서 자기 자신을 dev-dependency로 거는 방식이 동작해요. `cargo test`는 `testkit`을 켜고 `cargo build --release`는 끈 채 빌드해요. 오류가 나면 다른 길로 돌지 말고 계획을 멈추고 알려 주세요.)
- [ ] **Step 5: 통과 확인** — `cargo test --locked` → PASS. 이어서 **윈도우 타입 확인**: `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → `Finished`(오류 0. 이 기계에 mingw와 그 대상이 깔려 있어요. `--all-targets`라서 `tests/`·`examples/`와 `testkit` 피처의 코드까지 윈도우 타입으로 확인해요). 이 두 명령은 뒤의 모든 Task에서도 통과해야 해요.
- [ ] **Step 6: 커밋** — `git add inventory/server/Cargo.toml inventory/server/Cargo.lock inventory/server/src inventory/server/tests/t01_smoke.rs` → `feat(server): 재고 서버 꾸러미 뼈대와 기본 도구(시계·무작위·정해진 JSON·남은 디스크)`

### Task 2: goodphone-core 번호 규칙 더하기

**Files:**
- Modify: `inventory/core/src/label.rs`(`number_of` 아래에 더해요), `inventory/core/src/lib.rs`(내보내기)
- Test: `inventory/core/tests/server_rules.rs`

**Interfaces:**
- Consumes: `goodphone_core::{number_of, Brand, Read}`(지금 있는 것. `number_of(read: &Read) -> Option<(Brand, String)>`는 바꾸지 않아요).
- Produces(설계 9-1, 약속 2-3. 앱과 서버가 같이 써요):
  - `pub fn number_ok(brand: &Brand, number: &str) -> bool` — 손으로 넣은 번호의 모양만 봐요. `Apple`: 정확히 10자, 모두 `[A-Z0-9]`, 영어와 숫자가 **둘 다** 있어야 해요(스캐너의 `manualNumber`와 같은 규칙. 12자리는 거짓). `Samsung`: 정확히 숫자 7자. `Unknown`: 거짓. 다듬지 않아요(소문자·빈칸이 있으면 거짓).
  - `pub const RAW_FORMATS_TO_TRY: [&str; 2] = ["DATA_MATRIX", "CODE_128"];` — `format`이 없을 때 차례로 읽어 볼 종류(`number_of`가 달리 읽는 둘).
  - `pub fn number_matches(brand: &Brand, number: &str, raw: &str, format: Option<&str>) -> bool` — 해 볼 종류 `f`마다(`format`이 있으면 그것 하나, 없으면 `RAW_FORMATS_TO_TRY`의 둘을 차례로) `Read { raw: raw.to_string(), format: f.to_string(), bbox: [0.0; 4], t_ms: None, axis: None }`를 하나씩 만들어(`Read`의 `raw`·`format`은 `String`이에요) `number_of`가 `Some((brand, number))`와 같은 것이 하나라도 있으면 참. `raw`는 다듬지 않고 그대로 넘겨요(갤럭시 검사 글자가 빈칸일 수 있어요).

- [ ] **Step 1: 시험 쓰기**(`tests/server_rules.rs`, 값은 모두 가짜)
  - `manual_iphone_is_ten_mixed`: `number_ok(&Brand::Apple, "TESTSN0001")` 참 · `"TESTSN000012"`(12자) 거짓 · `"0000000001"`(숫자만) 거짓 · `"TESTSNABCD"`(영어만) 거짓 · `"testsn0001"` 거짓 · `"TESTSN 001"` 거짓.
  - `manual_galaxy_is_seven_digits`: `"0000001"` 참 · `"000001"`·`"00000012"`·`"000000A"` 거짓. `Brand::Unknown`은 늘 거짓.
  - `raw_with_format`: `number_matches(&Brand::Samsung, "0000001", "SMA175AA00000018", Some("CODE_128"))` 참 · 같은 원문에 `"0000002"`는 거짓 · `(Samsung, "0000001", "AXE0000001F", Some("DATA_MATRIX"))` 참 · `(Apple, "TESTSN0001", "STESTSN0001", Some("CODE_128"))` 참 · `(Apple, "TESTSN000012", "STESTSN000012", Some("CODE_39"))` 참(옛 12자리는 원문이 있을 때만) · `(Samsung, "0000003", "CT85M0000003-", Some("CODE_39"))` 참 · 검사 글자가 틀린 `"SMA175AA00000019"`는 거짓 · 브랜드가 다르면 거짓.
  - `raw_without_format_tries_each`: `(Samsung, "0000001", "AXE0000001F", None)` 참(`DATA_MATRIX`로 읽혀요) · `(Samsung, "0000001", "SMA175AA00000018", None)` 참 · `(Apple, "TESTSN0001", "STESTSN0001", None)` 참 · `(Samsung, "0000001", "QR-아무글", None)` 거짓.
  - `raw_is_not_trimmed`: 검사 글자가 빈칸인 원문(`core/tests/numbers.rs`의 `"CT0UM1003999 "`)은 `(Samsung, "1003999", …, Some("CODE_128"))` 참, 끝 빈칸을 뺀 글은 거짓.
- [ ] **Step 2: 실패 확인** — `cd inventory && cargo test -p goodphone-core --test server_rules` → FAIL(`number_ok` 없음).
- [ ] **Step 3: 구현** — `label.rs`에 세 가지를 더하고 `lib.rs`의 `pub use label::{…}`에 `number_matches, number_ok, RAW_FORMATS_TO_TRY`를 넣어요. 있는 함수는 고치지 않아요.
- [ ] **Step 4: 통과 확인** — `cd inventory && cargo test -p goodphone-core` → 모두 PASS(있던 64개 + 새 5개). `cd inventory/server && cargo test --locked` → PASS(서버가 아직 core를 안 불러도 빌드는 같이 돼요).
- [ ] **Step 5: 커밋** — `git add inventory/core/src/label.rs inventory/core/src/lib.rs inventory/core/tests/server_rules.rs` → `feat(core): 손입력 번호 모양 확인(number_ok)과 원문 다시 읽기(number_matches)`

### Task 3: DB 층과 1단계 전체 표

**Files:**
- Create: `inventory/server/src/db/{mod.rs,schema.rs,schema_v1.sql,settings.rs}`, `inventory/server/src/{error.rs,events.rs}`
- Modify: `inventory/server/src/lib.rs`(모듈 선언)
- Test: `inventory/server/tests/t03_db.rs`

**Interfaces:**
- Consumes: Task 1 `ids`, `clock`, `limits`.
- Produces:
  - `error`: `pub struct ApiError { pub status: u16, pub code: &'static str, pub message: String, pub extra: serde_json::Map<String, serde_json::Value> }` — 만들기는 `ApiError::of(code: Code) -> ApiError`(그 코드의 상태와 기본 글), 고치기는 `.msg(impl Into<String>)`, `.field(&str)`(`extra["field"]`), `.with(key: &str, v: serde_json::Value)`, `.retry_after(secs: u64)`(`extra["retry_after_s"]`). `pub fn body(&self) -> serde_json::Value`(`{"error":{"code","message",…extra}}`). `impl From<rusqlite::Error> for ApiError`(= `internal`. SQL 글·값은 응답에 넣지 않아요).
    `pub enum Code`와 표(약속 1-10의 **모든** 코드. 1B가 더할 것이 없게): 

    | `Code` | HTTP | 기본 글 |
    |---|---|---|
    | `BadRequest` `bad_request` | 400 | 보낸 내용이 맞지 않아요 |
    | `BadNumber` `bad_number` | 400 | 번호 규칙에 안 맞는 번호가 있어요 |
    | `BadCarrier` `bad_carrier` | 400 | 통신사를 골라 주세요 |
    | `PhotoBad` `photo_bad` | 400 | 사진 파일이 맞지 않아요 |
    | `PinTooShort` `pin_too_short` | 400 | 출퇴근 앱에서 비밀번호를 6자리로 바꿔 주세요 |
    | `Unauthorized` `unauthorized` | 401 | 다시 로그인해 주세요 |
    | `BadCredentials` `bad_credentials` | 401 | 이름이나 비밀번호가 맞지 않아요 |
    | `Forbidden` `forbidden` | 403 | 이 로그인으로는 할 수 없는 일이에요 |
    | `NeedPerson` `need_person` | 403 | 이름과 비밀번호를 넣어 주세요 |
    | `AppTooOld` `app_too_old` | 403 | 앱을 업데이트해 주세요 |
    | `BadOrigin` `bad_origin` | 403 | 이 주소에서는 할 수 없어요 |
    | `DupName` `dup_name` | 403 | 같은 이름이 둘 있어요. 사장님께 말해 주세요 |
    | `NoPin` `no_pin` | 403 | (입구가 준 글 그대로) |
    | `WeakAdminPin` `weak_admin_pin` | 403 | 관리자 비밀번호가 너무 쉬워요. 출퇴근 앱에서 바꿔 주세요 |
    | `DeviceOwned` `device_owned` | 403 | 이 폰은 {이름} 님 폰으로 등록돼 있어요. 같이 쓰는 폰이면 관리자에게 '공용 폰'으로 바꿔 달라고 해 주세요 |
    | `DeviceRejected` `device_rejected` | 403 | 관리자가 이 기기를 거절했어요. 관리자에게 말해 주세요 |
    | `OwnBatch` `own_batch` | 403 | 내가 등록한 묶음은 내가 확인할 수 없어요 |
    | `NotFound` `not_found` | 404 | 찾을 수 없어요 |
    | `MethodNotAllowed` `method_not_allowed` | 405 | 쓸 수 없는 방법이에요 |
    | `NotWorking` `not_working` | 409 | 출근부터 찍어 주세요 |
    | `PlaceUnmapped` `place_unmapped` | 409 | 출퇴근 매장 '{매장}'이 재고 위치와 이어지지 않았어요 |
    | `BatchBlocked` `batch_blocked` | 409 | 이미 재고에 있는 번호가 {n}개 있어요. 빼고 다시 등록해 주세요. |
    | `BadState` `bad_state` | 409 | 지금 상태에서는 할 수 없어요 |
    | `ConfirmBlocked` `confirm_blocked` | 409 | 아직 확인할 수 없어요 |
    | `Duplicate` `duplicate` | 409 | 이미 있는 이름이에요 |
    | `KeyBound` `key_bound` | 409 | 이 바코드는 이미 다른 모델에 붙어 있어요 |
    | `NumberAlive` `number_alive` | 409 | 그 번호가 다른 곳에 살아 있어요 |
    | `PhotoNotWanted` `photo_not_wanted` | 409 | 기다리는 사진이 아니에요 |
    | `TooLarge` `too_large` | 413 | 너무 커요 |
    | `LoginLocked` `login_locked` | 429 | 여러 번 틀려서 잠시 막혔어요. 조금 뒤에 다시 해 주세요 |
    | `Internal` `internal` | 500 | 서버에 문제가 생겼어요. 잠시 뒤 다시 해 주세요 |
    | `AttendanceDown` `attendance_down` | 503 | 출퇴근 연결이 안 돼요. 잠시 뒤 다시 해 주세요 |
    | `NotActive` `not_active` | 503 | 이 PC는 더 이상 재고 서버가 아니에요 |
    | `Moving` `moving` | 503 | 서버를 옮기는 중이에요. 잠시 뒤 다시 해 주세요 |
    | `ClockWrong` `clock_wrong` | 503 | 서버 시계가 틀려요 |
    | `DiskLow` `disk_low` | 503 | 서버 디스크가 모자라요. 사진은 나중에 다시 보내요 |
    | `Busy` `busy` | 503 | 잠깐 뒤 다시 해 주세요 |

    `{…}`가 든 글은 쓰는 곳에서 `.msg(…)`로 채워요.
  - `db`: `pub struct Db`(`Clone`) —
    `pub fn open(path: &Path) -> Result<Db, DbOpenError>`(폴더가 없으면 만들고, 표 버전을 올리고, 쓰기 스레드와 읽기 전용 연결 4개를 열어요) · `pub enum DbOpenError { SchemaNewer { found: i64, known: i64 }, Sqlite(String), Io(String) }` ·
    `pub async fn write<T, F>(&self, f: F) -> Result<T, ApiError> where F: FnOnce(&rusqlite::Transaction<'_>) -> Result<T, ApiError> + Send + 'static, T: Send + 'static` — 쓰기 스레드에서 `BEGIN IMMEDIATE` → `f` → `Ok`면 `COMMIT`, `Err`거나 panic이면 `ROLLBACK`(panic은 `internal`로 바꾸고 스레드는 살아 있어요) ·
    `pub async fn read<T, F>(&self, f: F) -> Result<T, ApiError> where F: FnOnce(&rusqlite::Connection) -> Result<T, ApiError> + Send + 'static, T: Send + 'static`(읽기 전용 연결 하나를 빌려 `spawn_blocking`에서. 클로저가 panic 해도(`JoinError`) `internal`이고 연결은 풀로 돌아가요) ·
    `pub fn write_sync` / `pub fn read_sync`(같은 서명의 동기 판. 런타임 밖의 켤 때(`build_state`와 그 안의 `photos::reconcile`)에 써요. **tokio의 막는 도구를 쓰지 않아요**: `write_sync`는 답을 `std::sync::mpsc` 채널로 받고, `read_sync`는 자기만의 짧은 `SQLITE_OPEN_READ_ONLY` 연결을 열어 써요. 그래서 런타임 안에서 불러도 panic 하지 않아요. 그래도 async 코드에서는 `write`·`read`를 써요) · `pub fn close(self)`(쓰기 스레드를 끝내고 기다려요. 다시 켜 보는 시험용).
    모든 연결의 PRAGMA: `journal_mode=WAL`, `synchronous=FULL`, `foreign_keys=ON`, `busy_timeout=5000`, `recursive_triggers=ON`(`INSERT OR REPLACE`가 지우기 금지 트리거를 피해 가지 못하게). 읽기 연결은 `SQLITE_OPEN_READ_ONLY`.
  - `db::schema`: `pub const SCHEMA_VERSION: i64 = 1;` · `pub fn migrate(conn: &mut rusqlite::Connection) -> Result<(), DbOpenError>` — `PRAGMA user_version`이 `SCHEMA_VERSION`보다 크면 `SchemaNewer`(아무것도 안 건드려요), 작으면 한 트랜잭션에서 차례로 올리고 `user_version`을 적어요. · `pub const TRACKED_V1: [&str; 15]`(아래) · `pub fn chg_triggers_sql(table: &str) -> String`(아래 틀).
  - `db::settings`: 설정 키와 처음 값(`settings.value`는 JSON 글) —
    `epoch`(무작위 32자 16진수) · `receipt_key`(무작위 32바이트의 16진수 64자) · `carriers`(`["SKT","KT","LG U+","자급제"]`) · `payment_methods`(`["여신"]`) · `office_names`(`[]`) · `min_app_version`(`"0.1.0"`) · `door_url`(`null`) · `door_key`(`null`) · `public_url`(`null`).
    `pub fn get_json(conn: &Connection, key: &str) -> rusqlite::Result<Option<serde_json::Value>>` · `pub fn set_json(tx: &Transaction, key: &str, v: &serde_json::Value) -> rusqlite::Result<()>`(`INSERT … ON CONFLICT(key) DO UPDATE SET value = excluded.value`) ·
    `pub fn new_epoch(tx: &Transaction, now_ms: i64) -> rusqlite::Result<String>` — 새 판 번호를 `settings.epoch`에 쓰고 **같은 트랜잭션에서** `scope = 'pc'`이고 `ended_at IS NULL`인 `sessions`를 모두 끝내요(`ended_at = now_ms`, `ended_why = 'epoch'`). 판 번호를 새로 만드는 길은 이 함수 하나예요(계획 3의 되살리기·되돌리기도 이것을 불러요).
    `pub struct SettingsCache`(메모리 사본) — `pub fn load(db: &Db) -> Result<Arc<SettingsCache>, ApiError>`(켤 때. `read_sync`), `pub async fn reload(&self, db: &Db) -> Result<(), ApiError>`(`db.read`로. 설정을 쓴 트랜잭션이 끝난 뒤 꼭 불러요. `rotate_epoch`와 1B의 `PATCH settings`도요), `pub fn reload_sync(&self, db: &Db) -> Result<(), ApiError>`(`read_sync`로. 켤 때와 런타임 밖의 시험만), 읽기: `epoch() -> String`, `min_app_version() -> (u32, u32, u32)`, `min_app_version_text() -> String`, `carriers() -> Vec<String>`, `payment_methods() -> Vec<String>`, `office_names() -> Vec<String>`, `door_url() -> Option<String>`, `door_key() -> Option<String>`, `public_url() -> Option<String>`, `receipt_key() -> [u8; 32]`. `Debug`를 만들지 않아요(비밀이 들어 있어요).
  - `events`: `pub enum Role { Staff, Office, Admin, System }`(`as_str()` = `staff`·`office`·`admin`·`system`) · `pub struct Actor { pub name: Option<String>, pub gen: Option<String>, pub role: Role, pub display: Option<String>, pub device_id: Option<i64> }` · `Actor::system()` ·
    `pub struct NewEvent<'a> { pub at: i64, pub kind: &'a str, pub batch_id: Option<&'a str>, pub unit_id: Option<i64>, pub actor: &'a Actor, pub place_id: Option<i64>, pub reason: Option<&'a str>, pub data: Option<&'a serde_json::Value>, pub obs_key: Option<&'a str> }` ·
    `pub fn append(tx: &Transaction, e: &NewEvent) -> rusqlite::Result<bool>`(`INSERT OR IGNORE`. 같은 `obs_key`가 이미 있으면 `false`) ·
    기록 종류 상수(약속 1-8 전부): `BATCH_REGISTERED`, `BATCH_CONFIRMED`, `UNIT_REMOVED`, `BATCH_REJECTED`, `UNDONE`, `BATCH_EDITED`, `UNIT_EDITED`, `MODEL_BOUND`, `PRICE_SET`, `COST_SET`, `PAYMENT_SET`, `DEVICE_APPROVED`, `DEVICE_REJECTED`, `DEVICE_RELEASED`, `DEVICE_SHARED`, `PC_LOGIN`, `SETTINGS_CHANGED`, `OBS_SAME_NUMBER_OTHER_MODEL` · `pub const APP_KINDS: [&str; 5]`(앞의 다섯).
- 1B·3이 지킬 것: 표를 더 만들지 않아요(1단계 기능은 이 표로 다 돼요). 줄을 지우지 않아요. `chg`를 손으로 쓰지 않아요(되살리기가 `chg`를 든 줄을 넣는 것만 예외: `chg > 0`으로 넣으면 트리거가 도장을 다시 찍지 않고, 그 값이 `meta.chg`보다 크면 `meta.chg`를 그 값으로 올려요. 그래서 그 뒤의 바뀜 번호는 늘 되살린 줄보다 커요). 덮어쓰기는 `ON CONFLICT … DO UPDATE`로만 해요(되살리기 포함). `meta`·`local_kv`·`backup_runs`는 바뀜 번호가 없는 표라서 여기에 쓰는 것은 10분 백업을 깨우지 않아요.

- [ ] **Step 1: `src/db/schema_v1.sql`을 이대로 써요**(설계 9-3. 이름은 여기서 정했어요)

```sql
-- 굳폰 재고 1단계 표(버전 1). 뒤 버전은 더하기만 해요(칸·표를 지우거나 이름을 바꾸지 않아요).
-- 때는 UTC ms 정수, 날짜는 한국 날짜 'YYYY-MM-DD', 고르는 값은 약속 문서 1장의 영어 값 그대로예요.
-- chg = 바뀜 번호(트리거가 채워요), deleted = 지움 표시(줄은 지우지 않아요).

CREATE TABLE meta (                       -- 바뀜 번호를 세는 줄 하나
  id  INTEGER PRIMARY KEY CHECK (id = 1),
  chg INTEGER NOT NULL
);
INSERT INTO meta (id, chg) VALUES (1, 0);

CREATE TABLE local_kv (                   -- 이 PC에만 뜻이 있는 값(명단 사본, 백업·업데이트 진행). 바뀜 번호 없음
  key        TEXT PRIMARY KEY NOT NULL,
  value      TEXT NOT NULL,               -- JSON 글
  updated_at INTEGER NOT NULL
);

CREATE TABLE backup_runs (                -- 백업 장부(계획 3). 바뀜 번호 없음: 백업이 스스로를 다시 깨우지 않게
  run_id         INTEGER PRIMARY KEY,
  kind           TEXT NOT NULL CHECK (kind IN ('full','delta','photos','local','pre_update')),
  backup_id      TEXT,
  epoch          TEXT NOT NULL,
  slot           TEXT,                    -- delta의 자리 'A'·'B'
  started_at     INTEGER NOT NULL,
  finished_at    INTEGER,
  ok             INTEGER,
  error_code     TEXT,
  chg_max        INTEGER,
  base_backup_id TEXT,
  parts          INTEGER,
  total_size     INTEGER,
  sha256         TEXT,
  local_path     TEXT,
  removed_at     INTEGER
);

CREATE TABLE settings (
  key     TEXT PRIMARY KEY NOT NULL,
  value   TEXT NOT NULL,                  -- JSON 글
  chg     INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE places (
  place_id INTEGER PRIMARY KEY NOT NULL CHECK (place_id BETWEEN 1 AND 2147483647),  -- 무작위(차례로 매기지 않아요)
  name     TEXT NOT NULL,
  sort     INTEGER NOT NULL DEFAULT 0,
  active   INTEGER NOT NULL DEFAULT 1,
  chg      INTEGER NOT NULL DEFAULT 0,
  deleted  INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX places_name ON places(name);
CREATE TRIGGER places_id_chosen BEFORE INSERT ON places WHEN NEW.place_id IS NULL OR NEW.place_id < 0   -- 번호를 안 주면 SQLite가 차례 번호를 매기니 막아요
BEGIN SELECT RAISE(ABORT, 'place_id must be random'); END;

CREATE TABLE place_alias (                -- 출퇴근 매장 이름 → 위치
  store    TEXT PRIMARY KEY NOT NULL,
  place_id INTEGER NOT NULL REFERENCES places(place_id),
  chg      INTEGER NOT NULL DEFAULT 0,
  deleted  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE suppliers (
  supplier_id     INTEGER PRIMARY KEY NOT NULL CHECK (supplier_id BETWEEN 1 AND 2147483647),  -- 무작위
  name            TEXT NOT NULL,
  cost_rule       TEXT NOT NULL DEFAULT 'release_price' CHECK (cost_rule IN ('release_price','cost_wait')),
  default_payment TEXT NOT NULL DEFAULT '여신',
  default_carrier TEXT,
  active          INTEGER NOT NULL DEFAULT 1,
  chg             INTEGER NOT NULL DEFAULT 0,
  deleted         INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX suppliers_name ON suppliers(name);
CREATE TRIGGER suppliers_id_chosen BEFORE INSERT ON suppliers WHEN NEW.supplier_id IS NULL OR NEW.supplier_id < 0
BEGIN SELECT RAISE(ABORT, 'supplier_id must be random'); END;

CREATE TABLE model_names (                -- 폰클 모델명(통신사 칸은 없어요)
  model_name_id INTEGER PRIMARY KEY,
  model_name    TEXT NOT NULL,
  pet_name      TEXT,
  capacity      TEXT,
  kind          TEXT NOT NULL DEFAULT '휴대폰',
  release_price INTEGER CHECK (release_price IS NULL OR release_price BETWEEN 0 AND 100000000),
  chg           INTEGER NOT NULL DEFAULT 0,
  deleted       INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX model_names_name ON model_names(model_name);

CREATE TABLE models (                     -- 모델명 + 색상
  model_id      INTEGER PRIMARY KEY,
  model_name_id INTEGER NOT NULL REFERENCES model_names(model_name_id),
  colour        TEXT NOT NULL,
  chg           INTEGER NOT NULL DEFAULT 0,
  deleted       INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX models_name_colour ON models(model_name_id, colour);

CREATE TABLE model_keys (                 -- 박스에서 읽히는 열쇠 → 모델
  kind       TEXT NOT NULL CHECK (kind IN ('gtin','label_key','code')),
  key        TEXT NOT NULL,
  model_id   INTEGER NOT NULL REFERENCES models(model_id),
  by_name    TEXT,
  by_gen     TEXT,
  by_role    TEXT,
  by_display TEXT,
  at         INTEGER NOT NULL,
  chg        INTEGER NOT NULL DEFAULT 0,
  deleted    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, key)
);
CREATE INDEX model_keys_model ON model_keys(model_id);

CREATE TABLE devices (
  device_id     INTEGER PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('app','pc')),
  install_id    TEXT NOT NULL,            -- 앱: 설치 번호, PC: 브라우저 번호
  person        TEXT,                     -- 주인(명단 이름). PC의 관리자는 '관리자'
  state         TEXT NOT NULL CHECK (state IN ('approved','pending','rejected','released')),
  shared        INTEGER NOT NULL DEFAULT 0,
  model         TEXT,
  first_seen_at INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL,
  approved_by   TEXT,
  chg           INTEGER NOT NULL DEFAULT 0,
  deleted       INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX devices_app ON devices(install_id) WHERE kind = 'app';          -- 폰은 설치 번호마다 한 줄
CREATE UNIQUE INDEX devices_pc  ON devices(install_id, person) WHERE kind = 'pc';   -- PC는 (브라우저, 사람) 짝
CREATE INDEX devices_person ON devices(person);

CREATE TABLE sessions (                   -- 열쇠와 대기표(해시만)
  session_id   INTEGER PRIMARY KEY,
  token_hash   TEXT NOT NULL,             -- 열쇠 글의 SHA-256(소문자 16진수)
  kind         TEXT NOT NULL CHECK (kind IN ('key','wait')),
  scope        TEXT NOT NULL CHECK (scope IN ('device','batch','pc')),
  device_id    INTEGER NOT NULL REFERENCES devices(device_id),
  name         TEXT,                      -- NULL = 사람 없는 열쇠(공용 폰)
  gen          TEXT,
  role         TEXT CHECK (role IS NULL OR role IN ('staff','office','admin')),   -- PC 열쇠만 채워요
  home_store   TEXT,
  test         INTEGER NOT NULL DEFAULT 0,
  batch_id     TEXT,                      -- scope = 'batch'일 때
  created_at   INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  ended_at     INTEGER,
  ended_why    TEXT,                      -- logout·replaced·used·released·shared·gen·roster·epoch
  chg          INTEGER NOT NULL DEFAULT 0,
  deleted      INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX sessions_token ON sessions(token_hash);
CREATE INDEX sessions_device ON sessions(device_id);
CREATE INDEX sessions_name ON sessions(name);

CREATE TABLE login_failures (
  failure_id INTEGER PRIMARY KEY,
  who        TEXT NOT NULL,               -- 빈칸을 모두 뺀 이름, 또는 '관리자'
  device_key TEXT NOT NULL,               -- 설치 번호·브라우저 번호
  ip         TEXT NOT NULL,
  surface    TEXT NOT NULL CHECK (surface IN ('app','pc')),
  at         INTEGER NOT NULL,
  kst_date   TEXT NOT NULL,
  cleared    INTEGER NOT NULL DEFAULT 0,  -- 그 뒤 로그인이 돼서 (이름, 기기) 잠금 세기에서 뺀 줄
  chg        INTEGER NOT NULL DEFAULT 0,
  deleted    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX login_failures_at ON login_failures(at);
CREATE INDEX login_failures_who ON login_failures(who, kst_date);

CREATE TABLE today_seen (                 -- (사람, 한국 날짜)마다 출퇴근의 마지막 답
  name       TEXT NOT NULL,
  kst_date   TEXT NOT NULL,
  found      INTEGER NOT NULL,
  dup        INTEGER NOT NULL DEFAULT 0,
  gen        TEXT,
  home_store TEXT,
  test       INTEGER NOT NULL DEFAULT 0,
  working    INTEGER NOT NULL DEFAULT 0,
  work_store TEXT,
  guess      INTEGER NOT NULL DEFAULT 0,
  work_date  TEXT,
  asked_at   INTEGER NOT NULL,
  chg        INTEGER NOT NULL DEFAULT 0,
  deleted    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (name, kst_date)
);

CREATE TABLE batches (
  batch_id            TEXT PRIMARY KEY NOT NULL,        -- UUID v4
  state               TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','confirmed','rejected')),  -- 안의 폰으로 정해요(arrows가 맞춰요)
  place_id            INTEGER NOT NULL REFERENCES places(place_id),
  supplier_id         INTEGER REFERENCES suppliers(supplier_id),
  supplier_name       TEXT,                             -- [목록에 없어요]로 적은 이름
  receive_method      TEXT NOT NULL CHECK (receive_method IN ('parcel','quick','direct','other')),
  tracking_no         TEXT,
  declared_count      INTEGER NOT NULL,
  unit_count          INTEGER NOT NULL,
  count_reason        TEXT,
  payment             TEXT,                             -- 묶음의 결제
  payment_own         INTEGER NOT NULL DEFAULT 0,       -- 0 = 거래처 기본 결제에서 온 값, 1 = 사람이 넣은 값
  note                TEXT,
  place_reason        TEXT,
  reg_name            TEXT NOT NULL,
  reg_gen             TEXT NOT NULL,
  reg_role            TEXT NOT NULL CHECK (reg_role IN ('staff','office')),
  reg_display         TEXT NOT NULL,                    -- '다산 김시험 · 창동'
  reg_label           TEXT NOT NULL,                    -- '다산 김시험'
  reg_device_id       INTEGER REFERENCES devices(device_id),
  registered_at       INTEGER NOT NULL,                 -- 고친 [등록] 시각 t
  phone_registered_at INTEGER NOT NULL,                 -- 본문의 registered_at 그대로
  clock_offset_ms     INTEGER NOT NULL,
  received_at         INTEGER NOT NULL,
  in_date             TEXT NOT NULL,
  seen_place_id       INTEGER,                          -- 폰이 알던 위치(모르는 값이면 NULL로 넣어요)
  flag_place_guess    INTEGER NOT NULL DEFAULT 0,
  flag_place_changed  INTEGER NOT NULL DEFAULT 0,
  flag_no_attendance  INTEGER NOT NULL DEFAULT 0,
  flag_phone_clock    INTEGER NOT NULL DEFAULT 0,
  test                INTEGER NOT NULL DEFAULT 0,
  app_version         TEXT,
  content_hash        TEXT NOT NULL,
  first_result        TEXT NOT NULL,                    -- 처음 준 200 답(JSON 글, state·missing_photos 빼고)
  confirmed_by        TEXT,
  confirmed_at        INTEGER,
  rejected_by         TEXT,
  rejected_at         INTEGER,
  rejected_reason     TEXT,
  chg                 INTEGER NOT NULL DEFAULT 0,
  deleted             INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX batches_state ON batches(state, registered_at);
CREATE INDEX batches_place ON batches(place_id, registered_at);
CREATE INDEX batches_reg ON batches(reg_name, registered_at);
CREATE INDEX batches_test ON batches(received_at) WHERE test = 1;

CREATE TABLE units (
  unit_id         INTEGER PRIMARY KEY,
  batch_id        TEXT NOT NULL REFERENCES batches(batch_id),
  brand           TEXT NOT NULL CHECK (brand IN ('apple','samsung')),
  number          TEXT NOT NULL,
  state           TEXT NOT NULL CHECK (state IN ('pending','stock','transit','customer_out','out','rejected')),
  place_id        INTEGER NOT NULL REFERENCES places(place_id),
  test            INTEGER NOT NULL DEFAULT 0,           -- 묶음에서 복사(아래 색인에 써요)
  defect          INTEGER NOT NULL DEFAULT 0,
  carrier         TEXT NOT NULL,                        -- 목록의 글 또는 'unknown'
  model_id        INTEGER REFERENCES models(model_id),  -- NULL = 새 모델
  app_model       TEXT,                                 -- 앱 추측 이름 {model, colour, capacity}(JSON 글)
  gtin            TEXT,
  gtin_doubt      INTEGER NOT NULL DEFAULT 0,
  label_key       TEXT,
  code            TEXT,
  code_one_colour INTEGER NOT NULL DEFAULT 0,
  read_how        TEXT NOT NULL CHECK (read_how IN ('auto','photo','manual','corrected')),  -- API의 read
  original_number TEXT,
  raw             TEXT,
  format          TEXT,
  cost            INTEGER CHECK (cost IS NULL OR cost BETWEEN 0 AND 100000000),              -- NULL = 원가 대기
  cost_auto       INTEGER NOT NULL DEFAULT 0 CHECK (cost_auto = 0 OR cost IS NOT NULL),       -- 1 = 출고가에서 저절로 들어간 값
  payment         TEXT,                                 -- 이 폰에만 따로 넣은 결제. NULL = 묶음의 결제를 따라가요
  note            TEXT,
  rejected_via    TEXT CHECK (rejected_via IS NULL OR rejected_via IN ('batch','remove','test')),
  rejected_reason TEXT,
  rejected_at     INTEGER,
  chg             INTEGER NOT NULL DEFAULT 0,
  deleted         INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX units_live ON units(brand, number) WHERE state IN ('pending','stock','transit','customer_out') AND test = 0;
CREATE UNIQUE INDEX units_batch_number ON units(batch_id, brand, number);
CREATE INDEX units_number ON units(number);

CREATE TABLE events (                     -- 기록. 더하기만 돼요
  event_id        INTEGER PRIMARY KEY,
  at              INTEGER NOT NULL,
  kind            TEXT NOT NULL,
  batch_id        TEXT,
  unit_id         INTEGER,
  actor_name      TEXT,
  actor_gen       TEXT,
  actor_role      TEXT NOT NULL CHECK (actor_role IN ('staff','office','admin','system')),
  actor_display   TEXT,
  actor_device_id INTEGER,
  place_id        INTEGER,                -- 그 일이 있은 위치(앱에 가는 place_name용)
  reason          TEXT,
  data            TEXT,                   -- JSON 글
  obs_key         TEXT,                   -- 관찰 기록만: '<batch_id>|<brand>|<number>'
  chg             INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX events_obs ON events(obs_key) WHERE obs_key IS NOT NULL;
CREATE INDEX events_unit ON events(unit_id);
CREATE INDEX events_batch ON events(batch_id);
CREATE TRIGGER events_no_update BEFORE UPDATE ON events WHEN NOT (OLD.chg = 0 AND NEW.chg > 0)
BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
CREATE TRIGGER events_no_delete BEFORE DELETE ON events
BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
CREATE TRIGGER events_chg_ai AFTER INSERT ON events WHEN NEW.chg = 0
BEGIN
  UPDATE meta SET chg = chg + 1 WHERE id = 1;
  UPDATE events SET chg = (SELECT chg FROM meta WHERE id = 1) WHERE event_id = NEW.event_id;
END;
CREATE TRIGGER events_chg_keep_ai AFTER INSERT ON events WHEN NEW.chg > 0   -- 되살리기가 넣은 기록(events는 고칠 수 없어 UPDATE 짝은 없어요)
BEGIN UPDATE meta SET chg = NEW.chg WHERE id = 1 AND chg < NEW.chg; END;

CREATE TABLE photos (
  sha256       TEXT PRIMARY KEY NOT NULL,
  size         INTEGER,                   -- NULL = 아직 안 옴
  received_at  INTEGER,                   -- NULL = 기다리는 중
  wanted_since INTEGER NOT NULL,          -- 기다리기 시작한 때(켤 때 파일이 없으면 그때로 다시)
  chg          INTEGER NOT NULL DEFAULT 0,
  deleted      INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE unit_photos (
  unit_id INTEGER NOT NULL REFERENCES units(unit_id),
  sha256  TEXT NOT NULL REFERENCES photos(sha256),
  kind    TEXT NOT NULL CHECK (kind IN ('label','marked')),
  chg     INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (unit_id, sha256)
);
CREATE INDEX unit_photos_sha ON unit_photos(sha256);
```

  `schema.rs`는 이 파일을 `include_str!`로 돌린 다음, `TRACKED_V1 = ["settings","places","place_alias","suppliers","model_names","models","model_keys","devices","sessions","login_failures","today_seen","batches","units","photos","unit_photos"]`의 표마다 아래 틀(`{t}` = 표 이름)을 돌려요. 그다음 처음 설정 값(위 Interfaces의 아홉 키)을 **트리거가 있는 상태에서** 넣어요(그래서 새 DB의 `settings.chg`는 1~9, `meta.chg`는 9예요. 설정 줄도 '바뀐 줄 백업'에 들어가요). 끝으로 `user_version = 1`을 적어요. 모두 한 트랜잭션이에요.

```sql
CREATE TRIGGER {t}_chg_ai AFTER INSERT ON {t} WHEN NEW.chg = 0
BEGIN
  UPDATE meta SET chg = chg + 1 WHERE id = 1;
  UPDATE {t} SET chg = (SELECT chg FROM meta WHERE id = 1) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER {t}_chg_au AFTER UPDATE ON {t} WHEN NEW.chg = OLD.chg
BEGIN
  UPDATE meta SET chg = chg + 1 WHERE id = 1;
  UPDATE {t} SET chg = (SELECT chg FROM meta WHERE id = 1) WHERE rowid = NEW.rowid;
END;
CREATE TRIGGER {t}_chg_keep_ai AFTER INSERT ON {t} WHEN NEW.chg > 0
BEGIN UPDATE meta SET chg = NEW.chg WHERE id = 1 AND chg < NEW.chg; END;
CREATE TRIGGER {t}_chg_keep_au AFTER UPDATE ON {t} WHEN NEW.chg <> OLD.chg
BEGIN UPDATE meta SET chg = NEW.chg WHERE id = 1 AND chg < NEW.chg; END;
CREATE TRIGGER {t}_no_delete BEFORE DELETE ON {t}
BEGIN SELECT RAISE(ABORT, 'rows are never deleted'); END;
```

  `deleted`를 실제로 1로 만드는 표는 1단계에서 `place_alias`(짝 지우기, 1B)뿐이에요. 그 표를 읽을 때만 `deleted = 0`을 걸어요.
- [ ] **Step 2: 시험 쓰기**(`tests/t03_db.rs`. 임시 폴더의 진짜 파일 DB)
  - `fresh_db_is_wal_version_1`: 새로 열면 `PRAGMA user_version` = 1, `journal_mode` = `wal`, `synchronous` = 2(FULL), `foreign_keys` = 1, `recursive_triggers` = 1. `meta.chg` = 9이고 `settings`의 아홉 줄의 `chg`가 1~9예요(도장이 찍혔어요). `settings`에 아홉 키가 있고 `epoch`은 32자 16진수, `receipt_key`는 64자 16진수, `min_app_version`은 `"0.1.0"`, `carriers`는 `["SKT","KT","LG U+","자급제"]`.
  - `reopen_keeps_epoch_and_data`: 닫고 다시 열어도 `epoch`·`receipt_key`가 그대로예요.
  - `refuses_newer_schema`: 다른 연결로 `PRAGMA user_version = 2`를 쓴 뒤 `Db::open` → `Err(SchemaNewer { found: 2, known: 1 })`이고 파일은 그대로(`user_version`이 여전히 2).
  - `every_table_except_local_ones_has_chg`: `sqlite_master`의 표 가운데 `meta`·`local_kv`·`backup_runs`를 뺀 모든 표에 `chg` 칸이 있고, `events`를 뺀 그 표들에 `deleted` 칸이 있어요. `TRACKED_V1`이 그 표 목록(`events` 빼고)과 같아요(표를 더하고 목록을 잊으면 실패).
  - `chg_goes_up_on_insert_and_update`: 먼저 `b = meta.chg`를 읽어요(새 DB는 9). `places`에 두 줄을 넣으면 `chg`가 b+1, b+2이고 `meta.chg` = b+2. 첫 줄의 `name`을 고치면 그 줄의 `chg` = b+3. 한 `UPDATE`로 두 줄을 고치면 둘 다 새 번호(b+4, b+5)를 받아요. `chg = 7`을 들고 넣은 줄은 7 그대로이고 `meta.chg`는 그대로예요(7이 더 작아서). `chg = m + 100`(`m` = 지금 `meta.chg`)을 들고 넣으면 `meta.chg` = m+100이 되고, 그다음 보통으로 넣은 줄은 m+101이에요(되살리기용).
  - `rows_are_never_deleted`: 트리거는 줄마다 돌아서 빈 표의 `DELETE`는 오류 없이 지나가요. 그래서 먼저 `TRACKED_V1`의 모든 표에 한 줄씩 외래 키 순서대로 넣어요(`places` → `place_alias`, `suppliers`, `model_names` → `models` → `model_keys`, `devices` → `sessions`, `login_failures`, `today_seen`, `batches` → `units`, `photos` → `unit_photos`. `settings`는 이미 있어요). 그다음 표마다 `DELETE FROM <표>` → 오류(`rows are never deleted`)이고 줄 수는 그대로예요. `sqlite_master`에 표마다 `<표>_no_delete` 트리거가 있어요. `INSERT OR REPLACE INTO settings(key, value) VALUES('epoch', '"x"')` → 같은 오류이고 `epoch`은 그대로예요.
  - `events_cannot_be_updated_or_deleted`: `events::append` 뒤 `UPDATE events SET reason = 'x'` → 오류, `UPDATE events SET chg = 99` → 오류, `DELETE FROM events` → 오류, 넣은 줄의 `event_id`로 `INSERT OR REPLACE INTO events(event_id, at, kind, actor_role) VALUES(<그 번호>, 1, 'x', 'system')` → 오류이고 그 줄은 그대로예요. 넣은 줄의 `chg`는 0보다 커요.
  - `observation_key_is_once`: 같은 `obs_key`로 `append`를 두 번 → 첫 번째 `true`, 두 번째 `false`, 줄은 하나.
  - `live_number_is_unique_but_test_and_dead_are_not`: 시험 안의 도우미 `fn put_batch(tx, batch_id, place_id)`가 `places` 한 줄과 `batches` 한 줄을 먼저 만들어요(외래 키). 줄마다 **서로 다른 `batch_id`**에 넣어요(`units_batch_number` 고유 색인에 먼저 걸리지 않게). (`samsung`, `0000001`, `pending`)을 넣은 뒤 같은 번호 `stock` → 고유 색인 오류. 같은 번호 `rejected`는 여러 줄 돼요. `test = 1`인 `pending`도 돼요. `state = 'sold'` 같은 모르는 값은 CHECK 오류.
  - `random_ids_only`: `places`에 `place_id = 0`·`2147483648`을 넣으면 CHECK 오류. `INSERT INTO places(name) VALUES('가')`(번호 없음)·`place_id = NULL`도 오류(`place_id must be random`), `suppliers`도 같아요. `insert_with_random_id`로 넣은 줄은 1~2,147,483,647이에요. 이미 있는 이름으로 `insert_with_random_id` → 다시 뽑지 않고 바로 고유 색인 오류(확장 코드 2067)예요.
  - `write_rolls_back_on_err_and_on_panic`: `db.write(|tx| { 줄 넣기; Err(ApiError::of(Code::BadState)) })` 뒤 줄이 없어요. 클로저가 panic 해도 `Err(internal)`이 오고, 줄이 없고, 다음 `write`가 돼요.
  - `read_panic_keeps_the_pool`: 클로저가 panic 하는 `db.read` 다섯 번이 모두 `Err(internal)`이고, 이어서 `read` 여덟 개를 같이 돌리면 모두 돼요(연결이 풀로 돌아왔어요).
  - `reads_do_not_wait_for_a_slow_write`: 쓰기 클로저가 300ms 자는 동안 `read`가 100ms 안에 끝나요(WAL).
  - `read_connections_cannot_write`: `db.read(|c| c.execute("INSERT …"))` → 오류.
  - `new_epoch_ends_pc_sessions_only`: `devices` 한 줄과 `sessions` 세 줄(`pc`·`device`·`batch`)을 넣고 `new_epoch` → `epoch`이 달라지고, `pc` 줄만 `ended_at`·`ended_why = 'epoch'`. `SettingsCache::reload_sync` 뒤 `epoch()`이 새 값(이 시험은 런타임 밖이에요).
  - `api_error_body_shape`: `ApiError::of(Code::BatchBlocked).msg("…").with("units", json!([]))`의 `status` = 409, `body()` = `{"error":{"code":"batch_blocked","message":"…","units":[]}}`. `Code`의 모든 값이 표의 상태와 같아요(표를 시험 안에 한 번 더 적어 견줘요).
- [ ] **Step 3: 실패 확인** — `cargo test --locked --test t03_db` → FAIL(없는 이름).
- [ ] **Step 4: 구현** — 쓰기 스레드는 `std::thread` 하나 + `std::sync::mpsc`로 일을 받고, 답은 `write`면 `tokio::sync::oneshot`, `write_sync`면 `std::sync::mpsc`로 돌려줘요(일에 답할 곳을 둘 가운데 하나로 담아요). `rusqlite::Connection::transaction_with_behavior(TransactionBehavior::Immediate)`. 읽기 연결 4개는 `Mutex<Vec<Connection>>` + `tokio::sync::Semaphore(4)`로 빌려주고, 빌린 연결은 가드(`Drop`에서 `Vec`에 되돌려 넣어요. panic으로 풀릴 때도 돌아요)가 쥐어요. `spawn_blocking`의 `JoinError`는 `internal`이에요. 무작위 번호(`place_id`·`supplier_id`)를 넣는 도우미 `pub fn insert_with_random_id(tx: &Transaction, sql: &str, params: &[&dyn rusqlite::ToSql]) -> rusqlite::Result<i64>`(`?1` 자리에 `ids::random_id31()`을 넣고, 기본 키가 겹칠 때(확장 코드 1555, `SQLITE_CONSTRAINT_PRIMARYKEY`)만 20번까지 다시 뽑아요. 이름 겹침(2067, `SQLITE_CONSTRAINT_UNIQUE`) 같은 다른 오류는 바로 돌려줘요)도 `db/mod.rs`에 둬요(1B·testkit이 써요).
- [ ] **Step 5: 통과 확인** — `cargo test --locked` → PASS, `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0.
- [ ] **Step 6: 커밋** — `git add inventory/server/src inventory/server/tests/t03_db.rs` → `feat(server): SQLite 층과 1단계 전체 표(바뀜 번호·지우기 금지·기록은 더하기만)`

### Task 4: 출퇴근 입구(부르는 쪽)와 서버 상태 깃발

**Files:**
- Create: `inventory/server/src/mode.rs`, `inventory/server/src/door/{mod.rs,http.rs,fake.rs}`
- Modify: `inventory/server/src/lib.rs`(모듈 선언)
- Test: `inventory/server/tests/t04_door.rs`

**Interfaces:**
- Consumes: Task 1 `ServerClock`·`Clock`·`TestClock`·`Timing`·`Log`·`ids`·`limits`, Task 3 `SettingsCache`(`door_url`·`door_key`·`epoch`)·`ApiError`·`Code`.
- Produces:
  - `mode`: `pub struct ModeCtl` — `pub fn load(mode_file: PathBuf) -> Arc<ModeCtl>`(파일에 `{"mode":"not_active",…}`가 있으면 처음부터 그 상태이고 문도 열려 있어요. 파일이 없거나 못 읽으면 보통 상태) ·
    `not_active()`·`moving()`·`clock_wrong()`·`gate_open() -> bool` · `pub fn enter_not_active(&self, now_ms: i64) -> bool`(먼저 파일에 `{"mode":"not_active","since_at":<ms>}`를 임시 파일 → 이름 바꾸기로 쓰고 깃발을 세워요. 이미 그 상태면 `false`) · `pub fn leave_not_active(&self)`(파일에 `{"mode":"normal"}`을 쓰고 깃발을 내려요) · `pub fn set_moving(&self, on: bool)`(파일에 적지 않아요. 계획 3이 써요) · `pub fn set_clock_wrong(&self, on: bool)` · `pub fn open_gate(&self)` ·
    `pub fn write_stop(&self) -> Option<Code>`(먼저 맞는 것 하나: `NotActive` → `Moving` → `ClockWrong`).
  - `door`: 
    `pub enum DoorState { Ok, BadKey, NotActive, OldDeploy, AccessSetting, Quota, Unreachable }`(`as_str()`은 약속 1-9의 글) ·
    `pub enum RawReply { Json(serde_json::Value), NonJson(DoorState), NoAnswer }` ·
    `pub trait Door: Send + Sync + 'static { fn send(&self, url: &str, envelope: &serde_json::Value, timeout: Duration) -> RawReply; }`(막는 호출. `timeout` 안에 끝나요) ·
    `pub enum DoorErr { Refused { code: String, msg: String, retry_after_s: Option<u64> }, Down(DoorState) }` ·
    `pub enum CallClass { Person, Background, Probe }`(`Person` = `cfg.timing.door_deadline` 8초, `Background` = `door_background_deadline` 30초이고 한 번에 하나, `Probe` = `door_probe_deadline` 75초이고 `Background`와 같은 '한 번에 하나' 자리를 써요(약속 3-1: `probe`는 뒤에서 하는 일이고 60초 넘게 기다려요. 계획 3이 `probe`를 이것으로 불러요)) ·
    `pub struct DoorClient` — `pub fn new(door: Arc<dyn Door>, settings: Arc<SettingsCache>, server_id: String, clock: Arc<ServerClock>, mode: Arc<ModeCtl>, timing: Timing, log: Arc<Log>) -> Arc<DoorClient>` ·
    `pub async fn call(&self, op: &str, fields: serde_json::Value, class: CallClass) -> Result<serde_json::Value, DoorErr>`(1B의 `admin`, 계획 3의 `claim`·백업·업데이트도 이것으로 불러요) ·
    `pub async fn hello(&self, public_url: Option<&str>) -> Result<HelloReply, DoorErr>`(`Background`. `HelloReply { code_ver: String, needs_redeploy: bool }`. 성공하면 두 값을 `status()`의 `code_ver`·`needs_redeploy`에 남겨요) ·
    `pub async fn login(&self, name: &str, pin: &str) -> Result<LoginReply, DoorErr>`(`Person`. `LoginReply { person: DoorPerson, today: DoorToday }`, `DoorPerson { name, home_store: Option<String>, test: bool, gen: String }`, `DoorToday { working: bool, work_store: Option<String>, guess: bool, work_date: Option<String> }`) ·
    `pub async fn today(&self, names: &[String], at: Option<i64>) -> Result<Vec<TodayPerson>, DoorErr>`(`Person`. `TodayPerson { name, found, dup: bool, gen, home_store: Option<String>, test, working: bool, work_store, work_date: Option<String>, guess: bool }`) ·
    `pub async fn roster(&self) -> Result<Roster, DoorErr>`(`Background`. `Roster { staff: Vec<RosterStaff { name, home_store: Option<String>, test: bool, gen: Option<String>, dup: bool }>, stores: Vec<String> }`) ·
    `pub async fn alert(&self, code: &str, name: Option<&str>, n: Option<i64>) -> Result<bool, DoorErr>`(`Background`. 돌려주는 값은 `sent`) ·
    `pub fn status(&self) -> DoorStatus`(`DoorStatus { state: DoorState, last_ok_at: Option<i64>, last_try_at: Option<i64>, code_ver: Option<String>, needs_redeploy: Option<bool> }`. 뒤의 둘은 마지막으로 성공한 `hello`의 값이고 켠 뒤 아직 없으면 `None`(약속 2-13의 `door{…, code_ver, needs_redeploy}`). 1B의 `door_down` 줄·`GET status`와 계획 3의 상태 파일이 읽어요) ·
    `pub fn door_to_api(e: &DoorErr) -> ApiError`(약속 3-2의 표).
  - `door::http`: `pub struct HttpDoor` — `pub fn new() -> HttpDoor`, `impl Door`. `pub fn classify_non_json(status: u16, location: Option<&str>, body: &str) -> DoorState`.
    `#[cfg(any(test, feature = "testkit"))] pub fn with_hosts(post_prefix: &str, redirect_prefix: &str) -> HttpDoor`(시험이 로컬 주소를 허락하게).
  - `door::fake`(`#[cfg(any(test, feature = "testkit"))]`): `pub struct FakeDoor` — `pub fn new(clock: Arc<dyn Clock>, key: &str) -> Arc<FakeDoor>` · `add_person(&self, name: &str, pin: Option<&str>, home_store: Option<&str>)`(`None` = [직원] 매장이 빈 사람. 답의 `home_store`가 `null`이에요. 세대 값 = `sha256_hex("fake-gen\n"+이름+"\n"+비밀번호)`의 앞 32자. 이름이 `테스트`면 `test`) · `set_pin(name, pin)`(세대 값이 달라져요) · `remove_person(name)` · `add_duplicate(name)` · `clock_in(name, kst_date, store: Option<&str>)`(`None` = 찍은매장이 빔 → 소속, `guess`) · `clock_out(name, kst_date)` · `clear_work(name, kst_date)` · `set_mode(FakeMode)`·`set_op_mode(op, FakeMode)`(`FakeMode { Normal, NotActive, BadKey, NoAnswer, NonJson(DoorState), Raw(serde_json::Value) }`) · `fail_next(n: usize)`(다음 n번은 `NoAnswer`) · `set_delay(op: Option<&str>, name: Option<&str>, d: Duration)` · `lock_name(name, retry_after_s: u64)` · `set_alert_sent(sent: bool)` · `set_skew_ms(ms: i64)`(구글 시각 − PC 시각) · `set_admin_pin(pin: &str)`(기본 `735190`) · `set_needs_redeploy(on: bool)`(기본 거짓) · `seen(&self) -> Vec<Seen>`(`Seen { op, req, server, epoch: Option<String>, fields: serde_json::Value }`. 받은 순서대로, `fail_next`·`NoAnswer`·지연으로 실패시킨 시도도 적어요. `fields`의 `pin`·`admin_pin`·`key`는 `"<hidden>"`으로 바꿔 적어요) · `count(&self, op: &str) -> usize`(`seen`의 그 `op` 줄 수) · `alerts(&self) -> Vec<(String, Option<String>, Option<i64>)>` · `peak(&self, op: Option<&str>) -> usize`(그 `op`(없으면 모두)의 동시 처리 최대 수. `send`가 시작할 때 +1, 끝낼 때 −1로 세요. 지연·`NoAnswer`도 포함) · `overlapped(&self, a: &str, b: &str) -> bool`(`a`의 한 호출과 `b`의 **다른** 한 호출이 시간이 겹친 적이 있나. 호출마다 시작·끝 `Instant`를 적어 둬요).
    가짜 입구는 약속 3-1의 순서(키 → `not_active` → 기능), 3-2의 `login` 순서(명단 → `name_locked` → `no_pin` → `bad_pin`), 3-4의 `today`(새벽 5시 규칙, `at`이 지금 + 5분보다 앞날이거나 지금 − 16일보다 옛날이면 `bad_request`)를 지켜요. 모든 답에 `now`(= `clock.pc_now_ms() + skew`)를 넣어요. `today`의 이름은 정확히 같아야 하고 `login`의 이름은 빈칸을 모두 빼고 맞춰요. 그 밖에 진짜 입구(계획 2)와 같게 하는 것:
    - `set_mode(NotActive)`(그 서버 번호가 지금 재고 서버가 아님)여도 `admin`·`claim`·`backup_list`·`backup_get`은 `not_active`로 답하지 않고 기능으로 가요(약속 3-1의 5, 3-2). `epoch`이 `null`이어도 되는 것은 이 넷과 `hello`뿐이고, 다른 기능에 `null`이면 `bad_request`예요.
    - `admin {pin}`·`claim {admin_pin}`: 앞뒤 빈칸을 뺀 값이 비었거나 글이 아니면 `bad_request`, `set_admin_pin`의 값과 같으면 `ok:true`(`claim`은 `claimed:true`를 더하고, 그때 `NotActive`였으면 `Normal`로 풀려요), 아니면 `bad_admin_pin`. `backup_list`·`backup_get`과 그 밖의 백업·업데이트·`probe` 기능은 계획 3이 더해요(1A에서는 `set_op_mode(op, Raw(…))`로 시험이 답을 정하고, 정하지 않았으면 `unknown_op`예요).
    - `login`: `pin`이 글이 아니거나 앞뒤 빈칸을 빼고 비었으면 `bad_request`(약속 3-2 '빈 `pin`은 `bad_request`'. 세지 않아요).
    - 성공 답은 약속 3-2의 칸을 **모두** 보내요: `hello`는 `code_ver: "fake"`·`needs_redeploy`(`set_needs_redeploy`의 값), `login`의 `person`은 `manager_of: []`까지, `today`·`roster`의 줄도 칸을 빼지 않아요(값이 없으면 `null`).
    - `alert`: `code`가 1-12 첫 표의 다섯이 아니면 `bad_alert_code`. 코드마다 꼭 있어야 하는 칸(`login_fail_name`은 `name`·`n`, `login_fail_all`·`admin_fail`·`disk_low`는 `n`, `new_browser`는 `name`)이 없거나, `name`이 가짜 명단(`add_person`으로 넣은 지금 사람)의 이름과 글자 그대로 같지 않거나(`관리자`는 `new_browser`에서만 받아요), `n`이 0~99999의 정수가 아니면 `bad_request`이고 `alerts()`에 적지 않아요.

**`DoorClient::call`이 하는 일**(약속 3-1, 3-2)
1. `settings.door_url()`·`door_key()`가 없으면 부르지 않고 `Down(Unreachable)`.
2. 봉투 = `{"key","op","req","server","epoch", …fields}`. `req`는 호출마다 `ids::new_uuid_v4()` 하나이고 **다시 보낼 때도 같은 값**이에요.
3. 동시에 2개까지(`tokio::sync::Semaphore(2)`), `Background`·`Probe`는 그 안에서 함께 한 번에 하나(`Semaphore(1)`). 기다리는 시간도 기한에 들어가요. `Door::send`는 `tokio::task::spawn_blocking`에서 불러요.
4. `NoAnswer`면 남은 시간이 `door_retry_floor`(3초) 이상일 때만 같은 봉투를 다시 보내요(많아야 세 번). 그래도 없으면 `Down(Unreachable)`.
5. 답에 정수 `now`가 있으면(성공이든 실패든) `clock.observe_google(now)`을 부르고, 그 값의 크기가 `CLOCK_WRONG_MS`(1시간)를 넘는지로 `mode.set_clock_wrong(…)`을 맞춰요.
6. `ok:true` → `Ok(답)`, 상태 `Ok`. `ok:false`의 `code`: `not_active` → `mode.enter_not_active(now)` 하고 `Refused`(상태 `NotActive`) · `bad_key` → `Down(BadKey)` · `unknown_op` → `Down(OldDeploy)` · `bad_request`·`internal` → `Down(Unreachable)`(다만 `alert`의 `bad_request`는 서버가 보낸 칸이 틀린 것이라 `status()`를 바꾸지 않아요) · 그 밖 → `Refused { code, msg, retry_after_s }`(상태 `Ok`). `ok` 칸이 참·거짓이 아닌 JSON → `Down(OldDeploy)`. `NonJson(s)` → `Down(s)`.
   `login`·`today`·`roster`·`hello`·`alert`의 `ok:true` 답은 **엄격하게** 읽어요: 약속 3-2의 칸이 모두 있고 종류가 맞아야 해요. `null`을 받는 칸은 기능마다 이것뿐이에요: `login`은 `person.home_store`·`today.work_store`·`today.work_date`, `today`는 줄의 `gen`·`home_store`·`work_store`·`work_date`, `roster`는 줄의 `gen`·`home_store`, `hello`·`alert`는 없음(`code_ver`는 글, `needs_redeploy`·`sent`는 참·거짓). [직원] 매장이 빈 사람의 `home_store`는 `null`이고(약속 3-2 [정함]) `None`으로 읽어요(`DoorPerson`·`Person`·`Seen`의 `home_store`가 모두 `Option<String>`). 하나라도 없거나 다르면 `Down(OldDeploy)`이고 `status().state = OldDeploy`. `today`는 물은 이름마다 `name`이 정확히 같은 `people` 줄이 꼭 하나 있어야 하고, `roster`의 `staff`가 비었으면 `Down(OldDeploy)`이에요(엉터리 답 하나가 모든 열쇠를 끊지 않게).
7. 로그에는 `op`·`req`·걸린 ms·결과 코드만 써요(봉투·답 본문은 쓰지 않아요).

**`HttpDoor`**: `ureq::Agent::config_builder().max_redirects(0).max_redirects_will_error(false).http_status_as_error(false).timeout_global(Some(timeout)).user_agent("goodphone-server/0.1.0").build()`. POST는 `https://script.google.com/`으로 시작하는 주소에만(아니면 `NoAnswer`), 302·303의 `Location`이 `https://script.googleusercontent.com/`으로 시작할 때만 GET으로 **한 번** 따라가요. 답은 `limits::DOOR_REPLY_MAX`(8MB)까지 읽어 JSON 객체면 `Json`(약속 3-6의 `update_part`·`backup_get` 조각이 base64로 2.8MB·5.6MB쯤이에요. 한도를 넘는 답은 `NonJson(OldDeploy)`). GET이 실패하면(연결·기한·TLS) GET을 다시 하지 않고 `NoAnswer`를 돌려줘요(`DoorClient`가 같은 `req`로 POST부터 다시 해요).
`classify_non_json`의 순서: ① `Location`이 `accounts.google.com`을 가리키거나 본문에 `accounts.google.com`·`ServiceLogin`이 있음 → `AccessSetting` ② 본문에 `too many times`·`quota`·`너무 많이`·`할당량`이 있음(대소문자 무시) → `Quota` ③ 그 밖의 JSON 아닌 답(다른 곳으로 넘기는 302, '함수를 찾을 수 없음' 웹 페이지 포함) → `OldDeploy`. 연결 실패·기한 넘음·TLS 실패는 `NoAnswer`예요.

- [ ] **Step 1: 시험 쓰기**(`tests/t04_door.rs`. `DoorClient`는 임시 DB의 `SettingsCache`에 `door_url = "https://script.google.com/macros/s/TEST/exec"`, `door_key = "TEST-DOOR-KEY"`를 넣어 만들고, 작은 tokio 런타임에서 불러요)
  - `envelope_has_key_op_req_server_epoch`: `today` 한 번 → `FakeDoor.seen()`의 한 줄에 `op = "today"`, `req`가 UUID v4, `server` = 서버 번호, `epoch` = 설정의 판 번호, `fields.names = ["김시험"]`.
  - `login_ok_and_every_refusal`: 맞는 비밀번호 → `person.name = "김시험"`, `gen` 32자, `today.working`. 틀린 비밀번호 → `Refused{code:"bad_pin"}`, 없는 이름 → `no_such_name`, `예시직원` → `sample_name`, 같은 이름 둘 → `dup_name`, 비밀번호 없음 → `no_pin`(`msg`가 비어 있지 않음), `lock_name("김시험", 1800)` → `name_locked`·`retry_after_s = Some(1800)`. `김 시험`(빈칸)도 로그인돼요. `add_person("최시험", Some("2468"), None)`(소속 없음) → `Ok`이고 `person.home_store == None`(`Down(OldDeploy)`가 아니에요).
  - `door_to_api_table`: `bad_pin`·`no_such_name`·`sample_name`·`bad_admin_pin` → 401 `bad_credentials` · `dup_name` → 403 `dup_name` · `no_pin` → 403 `no_pin`이고 글이 입구의 `msg` 그대로 · `weak_admin_pin` → 403 · `name_locked`·`admin_locked` → 429 `login_locked`(`retry_after_s` 그대로) · `not_active` → 503 `not_active` · 모든 `Down(_)`과 그 밖의 `Refused` → 503 `attendance_down`.
  - `not_active_reply_enters_mode_and_writes_file`: `set_mode(NotActive)` → `today`가 `Refused{not_active}`, `mode.not_active()` 참, 상태 파일에 `not_active`. 같은 파일로 `ModeCtl::load`를 다시 하면 처음부터 참이고 `gate_open()`도 참.
  - `each_down_kind`: `BadKey` → `Down(BadKey)` · `NoAnswer` → `Down(Unreachable)` · `NonJson(OldDeploy|AccessSetting|Quota)` → 그대로 · `Raw({"hello":1})`(`ok` 없음) → `Down(OldDeploy)` · `Raw({"ok":false,"code":"internal","now":…})` → `Down(Unreachable)` · `unknown_op` → `Down(OldDeploy)`. 그때마다 `status().state`가 같아요.
  - `garbage_ok_replies_are_down`: `set_op_mode(op, Raw({"ok":true,"now":T0}))`로 `login`·`today`·`roster` 각각 → `Down(OldDeploy)`, `status().state == OldDeploy`. `today`에 `Raw({"ok":true,"now":T0,"people":[]})`·다른 이름의 줄 하나·`working: "yes"` → `Down(OldDeploy)`. `roster`에 `Raw({"ok":true,"now":T0,"staff":[],"stores":[]})` → `Down(OldDeploy)`.
  - `retry_uses_the_same_req`: `fail_next(1)` 뒤 `today` → 성공, `seen()`의 `today` 두 줄(실패한 첫 시도와 성공한 둘째)의 `req`가 같아요. `fail_next(5)` → `Down(Unreachable)`이고 세 번을 넘겨 부르지 않아요.
  - `no_retry_when_under_3_seconds_left`: `door_deadline` 2초·`door_retry_floor` 3초로 만들고 `fail_next(1)` → 한 번만 부르고 `Down(Unreachable)`.
  - `at_most_two_at_once_and_one_background`: `set_delay(None, None, 300ms)`로 `today` 넷을 같이 부르면 `peak(None) == 2`. 새 가짜 입구로 `roster` 둘 + `today` 하나를 같이 부르면 `peak(Some("roster")) == 1`, `!overlapped("roster", "roster")`, `overlapped("today", "roster")`.
  - `clock_follows_door_now`: `set_skew_ms(-90_000)` 뒤 아무 호출 → `clock.pc_minus_google_ms() == Some(90_000)`, `clock_wrong()` 거짓. `set_skew_ms(-2 × 3_600_000)` → `clock_wrong()` 참. 다시 0 → 거짓. 실패한 답(`bad_pin`)의 `now`로도 고쳐져요.
  - `today_five_am_rule_in_fake`: 어제 출근·퇴근 안 찍음 + `at` = 02:00(1796317200000) → `working`, `work_date` = 어제. 05:00(1796328000000) → `working:false`. 찍은매장이 없으면 `guess`이고 `work_store` = 소속.
  - `no_door_configured_is_down_without_calling`: `door_url`이 `null` → `Down(Unreachable)`, `count("today") == 0`.
  - `classify_non_json_kinds`: (302, `https://accounts.google.com/ServiceLogin?…`, "") → `AccessSetting` · (200, 없음, `<html>…accounts.google.com…`) → `AccessSetting` · (200, 없음, `Service invoked too many times for one day`) → `Quota` · (200, 없음, `<html>스크립트 함수를 찾을 수 없습니다: doPost</html>`) → `OldDeploy` · (302, `https://example.invalid/x`, "") → `OldDeploy`.
  - `http_door_follows_one_redirect_then_get`: 시험 안에서 `std::net::TcpListener`(127.0.0.1:0)로 아주 작은 HTTP 받는 쪽을 띄워요. POST에 `302 Location: http://127.0.0.1:<포트>/out`, GET `/out`에 `{"ok":true,"now":1}`. `HttpDoor::with_hosts("http://127.0.0.1:", "http://127.0.0.1:")` → `Json`. 받는 쪽이 본 요청은 POST 하나와 GET 하나, POST 본문이 봉투 그대로. GET `/out`이 `data`에 5,600,000글자의 글을 든 `{"ok":true,"now":1,"data":"AAAA…"}`로 답해도 `Json`이고 `data`의 길이가 그대로예요(약속 3-6의 큰 조각).
  - `http_door_get_failure_is_no_answer_and_post_is_not_repeated_inside`: GET에서 연결을 끊음 → `NoAnswer`, 받는 쪽이 본 POST는 하나.
  - `http_door_refuses_other_hosts`: `HttpDoor::new()`에 `http://127.0.0.1:…` → `NoAnswer`(받는 쪽에 아무것도 안 와요). 302가 허락되지 않은 곳을 가리키면 따라가지 않고 `NonJson(OldDeploy)`.
  - `probe_waits_longer_than_background`: `door_background_deadline` 300ms·`door_probe_deadline` 2초로 만들고 `set_op_mode("probe", Raw({"ok":true,"now":T0,"reachable":true,"http":200,"epoch":<판 번호>,"ms":5}))`, `set_delay(Some("probe"), None, 800ms)` → `call("probe", {}, Probe)`가 `Ok`. 같은 지연으로 `Background`로 부르면 `Down(Unreachable)`.
  - `not_active_mode_still_answers_free_ops`: `set_mode(NotActive)` 뒤 `call("admin", {"pin":"735190"}, Person)` → `Ok`이고 `mode.not_active()`는 거짓 그대로. 이어서 `call("claim", {"admin_pin":"735190"}, Person)` → `Ok`(`claimed: true`)이고 그 뒤 `today`가 `Ok`(가짜 입구가 풀렸어요). 틀린 `pin` → `Refused{code:"bad_admin_pin"}`.
  - `hello_keeps_code_ver_and_needs_redeploy`: 부르기 전 `status().code_ver == None`. `set_needs_redeploy(true)` 뒤 `hello` → `status().needs_redeploy == Some(true)`, `code_ver == Some("fake")`. `set_op_mode("hello", Raw({"ok":true,"now":T0,"code_ver":null,"needs_redeploy":false}))` → `Down(OldDeploy)`.
  - `fake_alert_checks_fields_like_the_real_door`: `alert("login_fail_name", Some("김시험"), Some(11))` → `Ok(true)`. `Some("김 시험")`·`Some("없는사람")`·`Some("관리자")`·`n` 없음·`Some(100000)` → `Down(Unreachable)`이고 `alerts()`에 없으며 `status().state`는 `Ok` 그대로. `alert("new_browser", Some("관리자"), None)` → `Ok(true)`.
  - `fake_door_hides_secrets_in_records`: `set_pin("김시험", "73519046")` 뒤 맞는 로그인과 `86420975`로 틀린 로그인 → `format!("{:?}", fake.seen())`에 `73519046`·`86420975`·`TEST-DOOR-KEY`가 없어요. `Log::memory()`의 줄에도 없어요(`0420` 같은 짧은 숫자는 `req`·`gen`의 16진수에 우연히 나올 수 있어 찾지 않아요).
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t04_door` → FAIL(없는 이름).
- [ ] **Step 3: 구현** — 위대로. `FakeDoor`의 지연은 `std::thread::sleep`이고 `timeout`보다 길면 `NoAnswer`를 돌려줘요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS, `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src inventory/server/tests/t04_door.rs` → `feat(server): 출퇴근 입구 부르기(같은 요청 번호로 다시·동시 2개)와 가짜 입구, 서버 상태 깃발`

### Task 5: 공통 HTTP 층, `hello`, 시험용 서버

**Files:**
- Create: `inventory/server/src/http/{mod.rs,scope.rs}`, `inventory/server/src/api_v1.rs`, `inventory/server/src/testkit.rs`
- Modify: `inventory/server/src/lib.rs`(`AppState`·`build_state`·`serve`), `inventory/server/src/main.rs`(진짜로 띄우기)
- Test: `inventory/server/tests/t05_http.rs`

**Interfaces:**
- Consumes: Task 1(`ServerConfig`, `ServerClock`, `Log`, `Disk`·`RealDisk`·`FakeDisk`, `load_or_create_server_id`), Task 3(`Db`, `SettingsCache`, `ApiError`, `insert_with_random_id`), Task 4(`Door`, `DoorClient`, `HttpDoor`, `FakeDoor`, `ModeCtl`).
- Produces:
  - `lib.rs`: `pub struct AppState { pub cfg: ServerConfig, pub server_id: String, pub clock: Arc<ServerClock>, pub log: Arc<Log>, pub db: Db, pub settings: Arc<SettingsCache>, pub mode: Arc<ModeCtl>, pub door: Arc<DoorClient>, pub disk: Arc<dyn Disk>, pub pending_alerts: AtomicUsize }`(`pending_alerts` = 응답 뒤에 `tokio::spawn`으로 보내는 중인 알림 수. 시험이 기다릴 수 있게 늘 있어요. Task 9) · `pub type St = Arc<AppState>;` ·
    `pub struct Parts { pub cfg: ServerConfig, pub pc_clock: Arc<dyn Clock>, pub door: Arc<dyn Door>, pub disk: Arc<dyn Disk>, pub log: Arc<Log> }` ·
    `pub fn build_state(parts: Parts) -> Result<St, StartError>`(`StartError { Db(DbOpenError), Io(String) }`. 폴더 만들기 → 서버 번호 → DB 열기 → 설정 사본 → `ModeCtl::load` → `DoorClient`. 동기 함수이고 **tokio 런타임 밖에서** 불러요: `main`은 `block_on` 앞에서, `TestServer`는 서버 스레드에서 런타임에 들어가기 전에 불러요. `serve`만 런타임 안에서 돌아요) ·
    `pub async fn serve(state: St, listener: tokio::net::TcpListener, shutdown: impl std::future::Future<Output = ()> + Send + 'static) -> std::io::Result<()>`(`axum::serve(listener, http::router(state).into_make_service_with_connect_info::<SocketAddr>()).with_graceful_shutdown(shutdown)`).
  - `http`: `pub fn router(state: St) -> axum::Router` — 맨 바깥 층 하나가 **모든** 응답에 `Cache-Control: no-store`와 `X-Robots-Tag: noindex, nofollow`를 붙여요. `/api/v1`은 `nest`로 끼우고 그 안에 `scope::api_scope` 층을 걸어요. 그 밖의 주소는 지금은 빈 404예요(1B가 같은 함수에 `/pc`·`/pc/api`·`/pc/photos`를 끼우고, `/pc/api`에 같은 `api_scope` 층을 써요).
  - `http::scope`: `pub async fn api_scope(State(st): State<St>, req: Request, next: Next) -> Response` — ① 안쪽을 `tokio::spawn(next.run(req))`으로 돌려서 처리 중 panic이 나면(`JoinError`) 500 `internal` JSON으로 바꿔요(서버는 계속 돌아요) ② 안쪽이 돌려준 응답의 상태가 400 이상이고 `Content-Type`이 `application/json`으로 시작하지 않으면(axum의 `Path`·`Query` 같은 추출기가 스스로 낸 글자 답) 본문을 버리고 `ApiError`로 바꿔요(400 → `bad_request`, 404 → `not_found`, 405 → `method_not_allowed`, 413 → `too_large`, 그 밖 → `internal`) ③ 모든 응답에 `X-Gp-Epoch`(= `settings.epoch()`)과 `X-Gp-Now`(= `clock.now_ms()`)를 붙여요 ④ 로그 한 줄(`http`, 메서드·경로(물음표 뒤는 빼고)·상태·ms). ·
    `pub async fn drain(body: axum::body::Body, cap: usize)` — `http_body_util::BodyExt::frame()`으로 조각을 읽어 버려요. 본문이 끝나거나, 합이 `cap`을 넘거나, 읽기 오류가 나면 멈춰요(오류는 무시). `cap`을 넘어 멈췄으면 남은 본문을 그대로 둔 채 답하고, 그 연결은 hyper가 닫아요(약속 0-5: 64MB를 넘으면 답을 보내고 연결을 끊어요). Global Constraints의 '본문을 다 읽기 전에 답을 정했으면'이 쓰는 하나뿐인 함수예요(`cap`은 늘 `limits::DRAIN_MAX`) ·
    `pub async fn not_found(body: Body) -> ApiError`·`pub async fn method_not_allowed(body: Body) -> ApiError`(`drain` 뒤에 답해요. `nest` 안의 `.fallback(…)`·`.method_not_allowed_fallback(…)`에 걸어요) ·
    `impl axum::response::IntoResponse for ApiError`(상태 + `body()`) · `pub struct Out(pub serde_json::Value);`(`IntoResponse`: 200, `Content-Type: application/json; charset=utf-8`. `ApiError`도 같은 머리글) · `pub type ApiResult = Result<Out, ApiError>;` ·
    `pub struct ApiJson(pub serde_json::Value);` — `pub async fn read(body: Body) -> Result<serde_json::Value, ApiError>`와 그것을 쓰는 `FromRequest`. 조각을 읽으며 바이트를 세요(`Content-Length`는 보지 않아요, 약속 0-5). 합이 `JSON_MAX`를 넘으면 모으기를 멈추고 남은 본문을 `drain` 한 뒤 413 `too_large`. 다 받았는데 JSON이 아니거나 객체가 아니면 400 `bad_request`. 본문을 받는 처리기는 문지기·열쇠의 거절도 본문을 버린 뒤에 내야 해서 `Result<Gate, ApiError>`·`Result<Key, ApiError>`와 `body: Body`를 받아, 거절이면 `drain(body, DRAIN_MAX)` 뒤 그 오류를, 아니면 `ApiJson::read(body)`를 불러요(Task 6·8).
  - `api_v1`: `pub struct Routes { … }` — `Routes::new() -> Routes`, `get`·`post`·`put`: `fn get<H, T>(self, path: &'static str, h: H) -> Routes where H: axum::handler::Handler<T, St>, T: 'static`(각각 (메서드, 경로)를 목록에 더하고 길잡이에 걸어요), `fn into_parts(self) -> (axum::Router<St>, Vec<(&'static str, &'static str)>)`.
    `pub fn build() -> (axum::Router<St>, Vec<(&'static str, &'static str)>)` — 주소는 **모두** `Routes`로만 더해서 (메서드, 경로) 목록이 같이 생겨요(Task 17의 '값이 새지 않음' 등록부가 이 목록을 봐요). `pub fn route_list() -> Vec<(&'static str, &'static str)>`. 이 Task의 주소: `("GET", "/hello")`.
    `GET /api/v1/hello` → `{"server_version":"0.1.0","min_app_version":<설정>,"now":<서버 시계>,"epoch":<판 번호>}`. 열쇠·버전을 보지 않아요.
  - `testkit`(`#[cfg(feature = "testkit")]`. 1B·계획 4도 써요):
    `pub const T0: i64 = 1_796_360_703_000;`(2026-12-04 14:05:03 한국 시간) · `pub const DOOR_KEY: &str = "TEST-DOOR-KEY";`
    `pub struct Opts { pub now_ms: i64, pub timing: Timing, pub data_dir: Option<PathBuf>, pub world: bool, pub jobs: bool, pub wait_gate: bool, pub door: Option<Arc<FakeDoor>>, pub clock: Option<Arc<TestClock>> }`(`Default`: `T0`, 기한은 그대로 두고 `startup_gate` 300ms·`hello_retry` 200ms, 임시 폴더, `world` 참, `jobs` 참, `wait_gate` 참. `wait_gate`·`jobs`의 뜻은 Task 6이 채워요) ·
    `pub struct TestServer { pub base: String, pub state: St, pub clock: Arc<TestClock>, pub door: Arc<FakeDoor>, pub disk: Arc<FakeDisk>, pub log: Arc<Log>, … }` — `pub fn start() -> TestServer` · `pub fn start_with(o: Opts) -> TestServer` · `pub fn restart(self) -> TestServer`(서버와 DB를 닫고 **같은 데이터 폴더·시계·가짜 입구**로 다시 띄워요) · `pub fn http(&self) -> Http` · `pub fn run<F: std::future::Future>(&self, f: F) -> F::Output`(서버의 런타임에서 돌려요) · `pub fn read<T>(&self, f: impl FnOnce(&rusqlite::Connection) -> T) -> T` · `pub fn write<T, E>(&self, f: impl FnOnce(&rusqlite::Transaction) -> Result<T, E>) -> Result<T, E>` · `pub fn data_dir(&self) -> &Path` · `pub fn settle_alerts(&self)`(`state.pending_alerts`가 0이 될 때까지 길어야 3초 기다려요. Task 9). `read`·`write`는 부를 때마다 `cfg.db_path()`에 **자기 연결**을 열어요(서버의 `Db`를 쓰지 않으니 클로저가 시험의 지역 값을 빌려도 돼요. PRAGMA는 `Db`와 같고, `write`는 `transaction_with_behavior(Immediate)`로 `busy_timeout` 5000 동안 서버의 쓰기를 기다려요. `Ok`면 커밋, `Err`면 되돌려요). 서버는 자기 스레드의 tokio 런타임(`new_multi_thread`, 일꾼 2)에서 `127.0.0.1:0`으로 떠요. `disk`는 `FakeDisk::with(1 << 40)`(1TB)로 시작해요(사진 시험이 줄여요). `Drop`에서 끄고 임시 폴더를 지워요(`Opts.data_dir`로 받은 폴더는 지우지 않아요).
    `pub struct Http`(ureq, `http_status_as_error(false)`, 기본 머리글 `X-Gp-App-Version: 0.1.0`) — `get(&self, path: &str) -> Resp` · `post(&self, path: &str, body: &serde_json::Value) -> Resp` · `post_raw(&self, path: &str, body: &[u8]) -> Resp` · `put_bytes(&self, path: &str, body: &[u8]) -> Resp` · `request(&self, method: &str, path: &str) -> Resp` · `with_token(&self, token: &str) -> Http` · `with_version(&self, v: Option<&str>) -> Http` · `with_header(&self, k: &str, v: &str) -> Http`. `pub struct Resp { pub status: u16, pub headers: Vec<(String, String)>, pub body: Vec<u8> }` — `json() -> serde_json::Value` · `code() -> String`(`error.code`, 없으면 빈 글) · `header(&self, name: &str) -> Option<String>`.
    **기본 세상**(`world` 참일 때 `start`가 넣어요. 값은 모두 가짜): 가짜 입구의 사람 `김시험`(비밀번호 `0420`, 소속 `다산`)·`이시험`(`1357`, `창동`)·`박시험`(`735190`, `사무실(왕)`)·`테스트`(`2468`, `다산`). DB의 위치 `본점`(순서 0)·`창동`(1)·`다산`(2), 짝 `다산 → 다산`·`창동 → 창동`·`사무실(왕) → 본점`, 거래처 `시험거래처`(기본 통신사 `SKT`), 설정 `office_names = ["박시험"]`·`door_url`·`door_key = DOOR_KEY`. `cfg.trust_cf_ip`는 참.
    `pub fn db_bytes(ts: &TestServer) -> Vec<u8>` — `goodphone.sqlite`, `goodphone.sqlite-wal`, `goodphone.sqlite-shm` 가운데 있는 것의 바이트를 이어 붙여요(WAL이라 새 내용은 `-wal`에만 있어요. '비밀이 DB 파일에 없음' 시험들이 같이 써요).
    `pub mod seed` — `place(ts, name, sort) -> i64` · `place_with_id(ts, id, name, sort)`(되살린 DB 흉내용, Task 14) · `alias(ts, store, place_id)` · `supplier(ts, name, default_carrier: Option<&str>) -> i64` · `place_id(ts, name) -> i64` · `supplier_id(ts, name) -> i64`(뒤 Task가 더해요). `place`·`supplier`는 `db::insert_with_random_id`로 넣어요(차례 번호는 트리거가 막아요).

- [ ] **Step 1: 시험 쓰기**(`tests/t05_http.rs`)
  - `hello_shape`: 200, 칸이 정확히 `server_version`(`"0.1.0"`)·`min_app_version`(`"0.1.0"`)·`now`(`T0`)·`epoch`(32자 16진수). `Content-Type`이 `application/json; charset=utf-8`. 버전 머리글 없이도, 엉뚱한 `Authorization`이 있어도 200.
  - `api_headers_on_success_and_router_errors`: `GET /api/v1/hello`·`GET /api/v1/nope`(404 `not_found`)·`POST /api/v1/hello`(405 `method_not_allowed`) 모두 `X-Gp-Epoch`(= 설정의 판 번호)·`X-Gp-Now`(= `T0`. 시계를 `add(5000)` 하면 +5000)·`Cache-Control: no-store`·`X-Robots-Tag: noindex, nofollow`가 있고 본문이 `{"error":{"code","message"}}` 꼴이에요.
  - `outside_api_has_cache_headers_but_no_gp_headers`: `GET /nope` → 404, 두 캐시 머리글은 있고 `X-Gp-Epoch`·`X-Gp-Now`는 없어요.
  - `panic_in_handler_is_500_json_and_server_lives`: 시험 안에서 `Router::new().route("/boom", get(|| async { panic!("boom") }))`에 `from_fn_with_state(state, api_scope)` 층을 걸어 `tower` 없이 `axum::serve`로 임시 포트에 띄우고 부르면 500 `internal` + `X-Gp-*`. 바로 다음 요청도 답해요.
  - `api_json_limits`: 같은 식으로 `ApiJson`을 받는 시험용 처리기를 띄워서 — 1,048,577바이트 본문 → 413 `too_large`(`Http::post_raw`가 연결 오류 없이 답을 읽어요. 10번 되풀이해도 늘 413) · 8,388,609바이트 본문 → 413(남은 본문을 버리고 답해요) · 정확히 1,048,576바이트의 맞는 JSON → 200 · `[1,2]`·`"x"`·깨진 JSON·빈 본문 → 400 `bad_request`.
  - `restart_keeps_epoch_and_server_id`: `restart()` 뒤 `hello`의 `epoch`과 `state.server_id`가 같아요.
  - `world_is_seeded`: 위치 셋, 짝 셋, 거래처 하나, `office_names`.
  - `route_list_has_hello_once`: `route_list()`에 `("GET", "/hello")`가 있고 겹치는 줄이 없어요(뒤 Task가 주소를 더해도 깨지지 않게. 전체 목록은 Task 17의 `route_list_is_the_contract_table`이 봐요).
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t05_http` → FAIL.
- [ ] **Step 3: 구현** — `main.rs`: `run --data-dir <폴더> [--listen 127.0.0.1:47180]`만 받아요(다른 인자는 사용법을 찍고 끝. 127.0.0.1이 아닌 주소는 거절). `Parts { SystemClock, HttpDoor::new(), RealDisk, Log::stderr() }` → `build_state` → `serve`. `DbOpenError::SchemaNewer`면 "이 서버보다 새 DB예요"를 찍고 0이 아닌 값으로 끝내요. `tokio::runtime::Builder::new_multi_thread()`. 끄는 신호는 지금은 없어요(계획 3이 서비스의 멈춤과 이어요. 시그널을 쓰지 않아요).
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS, `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src inventory/server/tests/t05_http.rs` → `feat(server): 공통 HTTP 층(실패 모양·머리글·panic → 500)과 hello, 시험용 서버`

### Task 6: 문지기 — 켠 뒤 첫 `hello`, 재고 서버 아님, 버전, 쓰기 멈춤

**Files:**
- Create: `inventory/server/src/http/gate.rs`, `inventory/server/src/jobs.rs`
- Modify: `inventory/server/src/http/mod.rs`(층 걸기), `inventory/server/src/db/settings.rs`(`rotate_epoch`), `inventory/server/src/lib.rs`·`src/main.rs`·`src/testkit.rs`(`jobs::start` 부르기, 문이 열릴 때까지 기다리기)
- Test: `inventory/server/tests/t06_gate.rs`, `http/gate.rs` 안의 `#[cfg(test)] mod tests`

**Interfaces:**
- Consumes: Task 4 `ModeCtl`·`DoorClient::hello`·`DoorErr`, Task 5 `St`·`api_scope`·`TestServer`, Task 3 `new_epoch`·`SettingsCache::reload`.
- Produces:
  - `http::gate`: `pub async fn early(State(st): State<St>, req: Request, next: Next) -> Response` — `/api/v1` 안에서 `api_scope` **안쪽**, 길 찾기 **앞**에 걸어요(없는 주소·틀린 메서드도 걸려요). `GET`·`HEAD`의 `/hello`는 그대로 지나가요. 나머지는 `!mode.gate_open()`이면 503 `busy`, `mode.not_active()`면 503 `not_active`. 여기서는 버전도 열쇠도 보지 않고, 본문은 `drain` 한 뒤에 답해요(Task 5).
    `pub struct Gate;`·`pub struct GateRead;`(`FromRequestParts<St>`) — 처리기의 **첫 인자**로 받아요(주소와 메서드가 맞은 뒤, 열쇠와 본문보다 먼저 돌아요. 그래서 404·405가 버전 403보다 먼저예요). 둘 다 ① `X-Gp-App-Version`이 없거나 `ids::version_triplet`으로 못 읽거나 `settings.min_app_version()`보다 낮으면 403 `app_too_old`(`min_app_version` 칸에 설정의 글). `Gate`는 이어서 ② 메서드가 `GET`·`HEAD`가 아니면 `mode.write_stop()`의 503. `GateRead`는 ②를 건너뛰어요(`check`용).
    `pub fn decide(header: Option<&str>, min: (u32, u32, u32), is_read: bool, stop: Option<Code>) -> Result<(), Code>`(위 판단의 순수 함수).
    본문을 받는 처리기(`POST login`·`login/wait`·`logout`·`check`·`batches`, `PUT photos`)는 `Gate`·`GateRead` 대신 `Result<Gate, ApiError>`·`Result<GateRead, ApiError>`를 첫 인자로 받고, 거절이면 본문을 `drain` 한 뒤 그 오류를 돌려줘요(Task 5의 `ApiJson`). '첫 인자'라는 규칙은 그대로예요.
    **`hello`가 아닌 `/api/v1` 처리기는 모두 `Gate`나 `GateRead`를 첫 인자로 받아요**(Task 17의 시험이 주소마다 확인해요).
  - `db::settings`: `pub async fn rotate_epoch(st: &St) -> Result<String, ApiError>`(`db.write`에서 `new_epoch` → 끝난 뒤 `settings.reload(&st.db).await`). 계획 3의 되살리기·되돌리기도 이것을 불러요.
  - `jobs`: `pub enum HelloOutcome { Ok, NotActive, Down }` · `pub async fn hello_once(st: &St) -> HelloOutcome` · `pub fn start(st: &St) -> JobsHandle`(`JobsHandle::stop(self)`) · `pub fn public_url_ok(u: &str) -> bool`(약속 3-2의 꼴 `^https://inv[a-z0-9-]*(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$`을 `regex` 없이 손으로 봐요. 1B·계획 3이 공개 주소를 받을 때도 이것으로 봐요). 계획 3은 `claim`이 된 뒤 `hello_once`를 바로 한 번 불러요.
  - `testkit`: `Opts.wait_gate: bool`(기본 참. 참이면 `start_with`가 문이 열릴 때까지 기다렸다 돌려줘요. 거짓이면 바로 돌려줘요. 문 닫힌 동안을 보는 시험이 써요) · `Opts.jobs`가 거짓이면 `jobs::start`를 부르지 않고 `start_with`가 바로 `mode.open_gate()`를 불러요(아니면 모든 `/api/v1`이 `busy`예요) · `TestServer::hello_now(&self) -> HelloOutcome`.

**`hello_once`**: `door.hello(settings.public_url().filter(|u| public_url_ok(u)))` →(꼴이 틀린 공개 주소는 빼고 보내요. 설정 실수 하나로 모든 `hello`가 `bad_request`가 되어 입구가 끊긴 것처럼 되지 않게)
- `Ok`: `mode.not_active()`였으면 **먼저** `rotate_epoch`(이 트랜잭션이 `pc` 범위 열쇠도 끝내요) → `mode.leave_not_active()` → 새 판 번호로 `door.hello`를 한 번 더(결과는 버려요). 그다음 `mode.open_gate()`.
- `Err(Refused{code:"not_active"})`: 상태는 `DoorClient`가 이미 바꿨어요. `open_gate()` 하고 `NotActive`.
- `Err(Down(Unreachable))`(답이 없음·기한 넘음. 입구의 `bad_request`·`internal` 답도 `DoorClient`가 이것으로 바꿔요): 문을 열지 **않고** `Down`. '답이 없으면 8초 뒤에 연다'는 `start`의 타이머만 맡아요(약속 3-1). 입구의 `bad_request`·`internal` 답도 '답 없음'과 같이 타이머(길어야 `startup_gate`)를 기다려 열려요(약속 3-1 [정함]).
- 그 밖의 `Err`(`Down(BadKey|OldDeploy|AccessSetting|Quota)`, `not_active`가 아닌 `Refused`): 답이 온 것이라 `open_gate()` 하고 `Down`.

**`start`**: ① 타이머 하나: `startup_gate`(8초) 뒤 `open_gate()`(답이 없어도 평소대로 열어요). ② 돌기: 바로 `hello_once` → 그 뒤 기다리는 시간은, 켠 뒤로 입구의 답(`Ok`·`NotActive`)을 한 번도 못 받았으면 `hello_retry`(30초), 한 번이라도 받았으면 `hello_every`(10분). 상태 파일에 '재고 서버 아님'이 있으면 `ModeCtl::load`가 이미 문을 열어 둔 채 그 상태로 시작해요(기다리지 않아요).

- [ ] **Step 1: 시험 쓰기**
  - `gate::tests::decide_table`: (`None`, 0.1.0) → `AppTooOld` · (`"0.0.9"`, 0.1.0) → `AppTooOld` · (`"0.1.0"`, 0.1.0) → 통과 · (`"0.10.0"`, 0.9.0) → 통과 · (`"v0.1.0"`·`"0.1"`·`""`, 0.0.0) → `AppTooOld`(최소가 0.0.0이어도) · 버전이 낮으면 쓰기 멈춤보다 `AppTooOld`가 먼저 · (`"0.1.0"`, 읽기 아님, `Some(Moving)`) → `Moving` · (`"0.1.0"`, 읽기, `Some(Moving)`) → 통과.
  - `t06_gate.rs`(가짜 입구를 먼저 만들어 `Opts.door`로 넘겨요)
    - `busy_until_first_hello`: `set_delay(Some("hello"), None, 400ms)`·`startup_gate` 5초·`wait_gate: false`로 시작 → 바로 `GET /api/v1/hello` 200, `GET /api/v1/nope`·`POST /api/v1/login`(버전 머리글 없이, 열쇠 없이)·`GET /api/v1/me`(엉뚱한 열쇠)가 모두 503 `busy`(404·403·401이 아니에요)이고 `X-Gp-*` 머리글이 있어요. 답이 온 뒤에는 `GET /api/v1/nope`가 404.
    - `not_active_at_start_starts_in_that_mode`: `set_mode(NotActive)`로 시작 → 문이 열린 뒤 `GET /api/v1/nope` 503 `not_active`, `hello`는 200, 상태 파일에 `not_active`.
    - `no_answer_opens_after_gate_time_and_retries_fast`: `set_mode(NoAnswer)`, `startup_gate` 300ms, `hello_retry` 100ms, `hello_every` 1시간, `wait_gate: false` → 100ms 때 `GET /api/v1/nope`는 503 `busy`, 600ms 때는 404. 돌기 횟수는 `seen()`의 `hello` 줄의 **서로 다른 `req` 수**로 세요(한 번의 호출 안에서 다시 보낸 것은 같은 `req`라서요): 1초 안에 3 이상. `set_mode(Normal)` 뒤 답을 한 번 받으면 그 뒤 500ms 동안 새 `req`가 안 생겨요.
    - `retry_waits_hello_retry_between_rounds`: `set_mode(NoAnswer)`, `hello_retry` 30초, `hello_every` 1시간 → 1초 안에 `hello`의 서로 다른 `req`는 정확히 1개예요.
    - `slow_answer_does_not_hold_the_gate`: `set_delay(Some("hello"), None, 1500ms)`, `startup_gate` 300ms, `wait_gate: false` → 600ms 때 `GET /api/v1/nope`는 404(타이머가 열었어요). 2초 뒤 `count("hello") >= 1`이고 여전히 404예요(늦게 온 답이 문을 닫지 않아요).
    - `rotate_epoch_then_hello`: `ts.run(rotate_epoch(&ts.state))`(런타임 안에서 `settings.reload`) → `Ok(새 값)`, 이어서 `hello`의 `epoch`과 `X-Gp-Epoch`이 그 새 값이에요.
    - `persisted_not_active_needs_no_waiting`: 상태 파일을 `not_active`로 써 둔 데이터 폴더 + `set_mode(NoAnswer)` + `startup_gate` 5초 → 바로 `GET /api/v1/nope`가 503 `not_active`(`busy`가 아니에요).
    - `not_active_survives_restart`: `NotActive`로 들어간 뒤 가짜 입구를 `NoAnswer`로 바꾸고 `restart()` → 여전히 503 `not_active`.
    - `leaving_not_active_makes_new_epoch_ends_pc_sessions_and_hellos_again`: `not_active`인 서버의 DB에 `pc` 범위 열쇠 한 줄과 `device` 범위 열쇠 한 줄을 넣어 둬요. `set_mode(Normal)` → `ts.run(jobs::hello_once(&ts.state))` → `hello`의 `epoch`이 달라졌고, `pc` 줄만 `ended_why = 'epoch'`, 상태 파일이 `normal`, 가짜 입구가 본 마지막 두 `hello` 가운데 뒤의 것이 **새** 판 번호를 들고 있어요. `GET /api/v1/nope`는 404.
    - `hello_ok_when_already_normal_keeps_epoch`: 보통 상태에서 `hello_once`를 두 번 → 판 번호 그대로.
    - `clock_wrong_follows_door`: `set_skew_ms(-2시간)` 뒤 `hello_once` → `mode.clock_wrong()` 참, `X-Gp-Now`가 PC 시각이 아니라 구글 시각(PC 시각 − 2시간... 곧 `T0 − 7_200_000`)이에요. 다시 0으로 → 거짓.
    - `hello_sends_public_url_and_version`: 설정 `public_url = "https://inv.example.com"` → 가짜 입구가 본 `hello`의 `fields.public_url`·`fields.server_version = "0.1.0"`.
    - `hello_leaves_out_a_bad_public_url`: 설정 `public_url = "https://inv.example.com/"` → `hello_once`가 `Ok`이고, 가짜 입구가 본 `hello`의 `fields`에 `public_url`이 없고 `server_version`은 있어요.
    - `public_url_rules`: 참 — `https://inv.example.com`, `https://inv-2.shop.example.kr`, `https://inventory.a1.example.com`. 거짓 — `http://inv.example.com`, `https://inv.example.com/`, `https://inv.example.com:8443`, `https://shop.example.com`, `https://inv`, `https://INV.example.com`, `https://inv.example-.com`, `https://inv..example.com`, `https://inv.example.com.`, 빈 글.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t06_gate` → FAIL.
- [ ] **Step 3: 구현** — `testkit::TestServer::start_with`는 `jobs`가 참이면 `jobs::start`를 부르고, `wait_gate`가 참이면 **문이 열릴 때까지**(길어야 `startup_gate` + 1초) 기다렸다 돌려줘요. `jobs`가 거짓이면 바로 `open_gate()`. `hello_now`는 `run(jobs::hello_once(&state))`예요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS, `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src inventory/server/tests/t06_gate.rs` → `feat(server): 켠 뒤 첫 hello 문지기, 재고 서버 아님(파일에 남김·풀릴 때 새 판 번호), 앱 버전·쓰기 멈춤 확인`

### Task 7: 오늘 근무 저장소

**Files:**
- Create: `inventory/server/src/work.rs`
- Modify: `inventory/server/src/lib.rs`(모듈 선언)
- Test: `inventory/server/tests/t07_work.rs`

**Interfaces:**
- Consumes: Task 4 `DoorClient::today`·`TodayPerson`·`DoorToday`·`DoorPerson`·`DoorErr`, Task 3 표 `today_seen`·`places`·`place_alias`, Task 1 `kst_date`·`kst_hour`·`kst_prev_date`, `limits::WORK_MEMORY_MS`.
- Produces(설계 4-5, 약속 2-2·3-4):
  - `pub struct Seen { pub name: String, pub kst_date: String, pub found: bool, pub dup: bool, pub gen: Option<String>, pub home_store: Option<String>, pub test: bool, pub working: bool, pub work_store: Option<String>, pub guess: bool, pub work_date: Option<String>, pub asked_at: i64 }`
  - `pub fn save(tx: &Transaction, s: &Seen) -> rusqlite::Result<()>`((이름, 한국 날짜) 줄을 넣거나 덮어써요. `INSERT … ON CONFLICT(name, kst_date) DO UPDATE SET …`) · `pub fn from_login(p: &DoorPerson, t: &DoorToday, now_ms: i64) -> Seen`
  - `pub async fn fresh(st: &St, name: &str, at: Option<i64>) -> Result<Seen, DoorErr>` — 늘 입구에 물어요(`today {names:[name], at}`). `at`이 없을 때만 저장해요(저장하는 줄은 '그날 지금 물어서 받은 마지막 답'뿐이에요. `at`으로 물은 옛 시각의 답이 오늘 줄을 덮지 않게요). 쓰기 멈춤이면 저장을 건너뛰고, 저장 실패는 무시해요.
  - `pub enum Source { Live, Cached, None }`(`as_str()` = `live`·`cached`·`none`) · `pub struct Work { pub seen: Option<Seen>, pub source: Source }`
  - `pub async fn current(st: &St, name: &str) -> Work` — ① 오늘(서버 시계의 한국 날짜) 줄이 있고 `now − asked_at <= 10분`이면 그 줄(`Live`, 입구를 안 불러요) ② 아니면 `fresh(name, None)` → `Live` ③ 입구가 안 되면 `stored(name, now)`가 있을 때 `Cached` ④ 없으면 `None`.
  - `pub fn stored(conn: &Connection, name: &str, t_ms: i64) -> rusqlite::Result<Option<Seen>>` — '`t`의 한국 날짜에 남겨 둔 값': (이름, `kst_date(t)`) 줄. 다만 그 줄의 `work_date`가 `kst_date(t)`의 전날이면(새벽 5시 규칙으로 어제 줄을 쓴 답) `kst_hour(t) < 5`일 때만 돌려줘요.
  - `pub fn place_of_store(conn: &Connection, store: &str) -> rusqlite::Result<Option<(i64, String)>>`(짝(`deleted = 0`) → **사용 중인** 위치. 짝이 없거나 위치가 안 쓰는 것이면 `None`) · `pub fn head_office(conn: &Connection) -> rusqlite::Result<Option<(i64, String)>>`(사용 중인 위치 가운데 `sort`가 가장 작은 것, 같으면 이름 순으로 앞) · `pub fn place_name(conn, place_id) -> rusqlite::Result<Option<String>>`
  - `pub struct WorkView { pub working: Option<bool>, pub place_id: Option<i64>, pub place_name: Option<String>, pub store: Option<String>, pub guess: bool, pub unmapped: bool, pub source: Source, pub as_of: Option<i64> }` · `pub fn view(conn: &Connection, w: &Work) -> rusqlite::Result<WorkView>` — `source = None`이면 `working: None`. 근무 중인데 `work_store`의 위치를 못 찾으면 `unmapped: true`, `place_id`·`place_name`은 `None`, `store`는 그대로. `to_json()`은 약속 2-2의 `work` 칸 그대로(`working`, `place_id`, `place_name`, `store`, `guess`, `unmapped`, `source`, `as_of`).
  - `pub fn display(conn: &Connection, home_store: Option<&str>, name: &str, seen: Option<&Seen>) -> rusqlite::Result<(String, String)>` — (`display`, `label`). `label` = `<소속매장> <이름>`, 소속이 없으면(`None`) `<이름>`만(약속 2-2 [정함]). `display`는 근무 중이고, 근무 위치를 찾았고, `work_store != home_store`이고, 소속의 위치와 근무 위치가 다를 때만(소속이 없으면 근무 위치를 찾았을 때) `label + " · " + <근무 위치 이름>`. 아니면 `label`과 같아요.
  - `pub fn default_place_id(conn: &Connection, role: events::Role, v: &WorkView) -> rusqlite::Result<Option<i64>>` — `Staff`는 `None`. `Office`는 근무 중이고 위치를 찾았으면 그 위치, 아니면 `head_office`(없으면 `None`).

- [ ] **Step 1: 시험 쓰기**(`tests/t07_work.rs`. 기본 세상. `T0`의 한국 날짜는 `2026-12-04`. 함수는 `ts.run(…)`·`ts.read(…)`로 불러요)
  - `fresh_asks_and_saves`: `door.clock_in("김시험", "2026-12-04", Some("창동"))` → `fresh` → `working`, `work_store = "창동"`, `guess` 거짓. `today_seen`에 (`김시험`, `2026-12-04`) 줄, `asked_at = T0`.
  - `ten_minute_memory`: `current` 두 번 → `count("today") == 1`, 둘 다 `Live`. 시계를 `+600_001` → 한 번 더 물어요.
  - `same_day_fallback_when_door_is_down`: 한 번 받은 뒤 `+11분`, `set_mode(NoAnswer)` → `current`가 `Cached`이고 값이 같아요. 다음 날(`+24시간`)에는 `None`이고 `view().working == None`.
  - `no_value_at_all_is_none`: 처음부터 `NoAnswer` → `Source::None`.
  - `fresh_with_at_does_not_overwrite_today`: 오늘 줄(`working` 참)이 있을 때 `fresh(name, Some(어제 시각))`의 답(`working` 거짓)이 오늘 줄을 바꾸지 않고 어제 줄도 만들지 않아요.
  - `five_am_rule_for_stored`: 02:00(1796317200000)에 받은 답이 어제(`2026-12-03`) 줄로 근무 중일 때 — `stored(name, 1796317200000 + 1시간)`은 있고, `stored(name, 1796328000000)`(05:00)은 `None`.
  - `survives_restart`: 저장 → `restart()` → 입구 `NoAnswer` → `current`가 `Cached`.
  - `guess_when_clock_in_store_is_empty`: `clock_in(…, None)` → `guess` 참, `work_store = "다산"`(소속).
  - `unmapped_store`: `clock_in("김시험", …, Some("신규점"))`(짝 없음) → `view`가 `unmapped: true`, `place_id: None`, `store: "신규점"`. `신규점`의 짝이 **안 쓰는** 위치를 가리켜도 `unmapped`.
  - `display_rules`: 소속 `다산`·근무 `창동` → (`"다산 김시험 · 창동"`, `"다산 김시험"`). 근무 `다산` → 둘 다 `"다산 김시험"`. 출근 전 → `"다산 김시험"`. 소속 `사무실(왕)`·근무 `사무실(창)`인데 둘 다 `본점`과 짝이면 `"사무실(왕) 박시험"`(위치가 같아요). 근무 매장이 짝 없으면 `label`만. 소속이 없는 사람(`None`) → 출근 전 (`"최시험"`, `"최시험"`), `창동` 근무 → (`"최시험 · 창동"`, `"최시험"`).
  - `default_place_for_office_and_staff`: `Staff` → `None`. `Office`·출근 전 → `본점`의 번호. `Office`·`창동` 근무 → `창동`. `본점`을 안 쓰는 위치로 바꾸면 그다음 순서(`창동`). 사용 중인 위치가 하나도 없으면 `None`.
  - `head_office_is_lowest_sort_then_name`: 순서가 같은 `가점`·`나점`이면 `가점`.
  - `view_json_keys`: `to_json()`의 칸이 정확히 여덟 개.
  - `write_stop_skips_saving`: `mode.set_moving(true)` → `fresh`는 답을 주지만 `today_seen`은 그대로.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t07_work` → FAIL.
- [ ] **Step 3: 구현** — 위대로. 입구는 `Db` 클로저 **밖**에서 부르고, 저장은 그 뒤의 짧은 쓰기 하나예요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS, `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src inventory/server/tests/t07_work.rs` → `feat(server): 오늘 근무 저장소(10분 기억·같은 날 대체·새벽 5시)와 매장 → 위치, 표시 이름`

### Task 8: 열쇠, 로그인, 폰 등록·승인, `me`·`lists`·`logout`

**Files:**
- Create: `inventory/server/src/auth/{mod.rs,key.rs,login.rs,devices.rs}`
- Modify: `inventory/server/src/api_v1.rs`(주소와 `me`·`lists`·`logout`), `inventory/server/src/lib.rs`, `inventory/server/src/testkit.rs`(`login` 도우미)
- Test: `inventory/server/tests/t08_login.rs`

**Interfaces:**
- Consumes: Task 4 `DoorClient::login`·`door_to_api`, Task 5 `ApiJson`·`Out`·`ApiResult`·`Routes`, Task 6 `Gate`, Task 7 `work::{from_login, save, current, view, display, default_place_id}`, Task 3 `events::{append, Actor, Role, DEVICE_*}`·표 `devices`·`sessions`, Task 1 `ids::{new_token, sha256_hex, is_uuid_v4}`·`limits`.
- Produces:
  - `auth::key`: `pub struct Person { pub name: String, pub gen: String, pub home_store: Option<String>, pub test: bool }`(소속이 없으면 `None`. `me`의 `person.home_store`는 `null`이에요) · `pub enum Scope { Device, Batch }` ·
    `pub struct Key { pub session_id: i64, pub scope: Scope, pub device_id: i64, pub shared: bool, pub person: Option<Person>, pub batch_id: Option<String>, pub created_at: i64, pub expires_at: i64 }` — `impl FromRequestParts<St>`: `Authorization: Bearer gp1_…`의 SHA-256으로 `sessions`(`kind = 'key'`, `scope`가 `device`·`batch`, `ended_at IS NULL`, `expires_at > now`)를 찾고 그 기기가 `approved`인지 봐요. 아니면 401 `unauthorized`(묶음 열쇠의 24시간이 지났으면 글이 "입고를 시작한 지 24시간이 지났어요. 다시 로그인해 주세요"). `device` 범위 열쇠는 `now − last_used_at >= TOUCH_EVERY_MS`(1시간)이고 쓰기 멈춤이 아닐 때 짧은 쓰기 하나로 `last_used_at = now`, `expires_at = now + KEY_DEVICE_IDLE_MS`, 그리고 그 기기의 `devices.last_seen_at = now`로 고쳐요(약속 1-10의 '읽는 요청이 곁들여 하는 쓰기'. 실패해도 로그만 쓰고 요청은 그대로 가요). 본문을 받는 처리기는 `Result<Key, ApiError>`로 받아요(Task 5의 `drain`).
    `pub fn person(&self) -> Result<&Person, ApiError>`(없으면 403 `need_person`) · `pub fn register_until_at(&self) -> Option<i64>`(묶음 열쇠만: `created_at + BATCH_REGISTER_MS`) ·
    `pub fn issue(tx: &Transaction, device_id: i64, scope: Scope, person: Option<&Person>, batch_id: Option<&str>, now_ms: i64) -> rusqlite::Result<String>`(열쇠 글 `gp1_…`을 돌려주고 DB에는 해시만. 기한: `device` = `now + 60일`, `batch` = `now + 24시간`) · `pub fn issue_wait(tx, device_id, person: &Person, now_ms) -> rusqlite::Result<String>`(`gw1_…`, 24시간) ·
    `pub fn end(tx, session_id: i64, why: &str, now_ms: i64)` · `pub fn end_for_device(tx, device_id: i64, why: &str, now_ms: i64) -> rusqlite::Result<usize>` · `pub fn end_for_name(tx, name: &str, why: &str, now_ms: i64) -> rusqlite::Result<usize>`(그 이름의 `device`·`batch`·`pc` 열쇠와 대기표 모두) ·
    `pub fn role_of(settings: &SettingsCache, name: &str) -> events::Role`(`office_names`에 있으면 `Office`, 아니면 `Staff`. 앱 열쇠의 역할은 저장하지 않고 그때그때 봐요) · `pub fn actor(&self, settings: &SettingsCache, display: &str) -> Result<events::Actor, ApiError>`.
  - `auth::devices`(1B의 [설정 → 폰]이 그대로 불러요. 모두 한 트랜잭션 안에서 기록까지 남겨요):
    `pub fn approve(tx: &Transaction, device_id: i64, by: &Actor, now_ms: i64) -> Result<Option<i64>, ApiError>`(`pending`만. 승인한 기기가 **앱 기기(`kind = 'app'`)일 때만** 그 사람의 예전 승인된 내 폰(`kind = 'app'`, `shared = 0`)이 있으면 `released`로 바꾸고 그 열쇠를 끝내고(`released`) 그 번호를 돌려줘요. PC 브라우저(`kind = 'pc'`, 1B가 같은 함수로 승인해요)는 `approved`·`approved_by`와 기록만 바꾸고 아무것도 해제하지 않으며 `None`이에요(PC는 (브라우저, 사람) 짝이고 한 사람이 여럿 가져도 돼요, 약속 2-13). 기록 `device_approved`, 해제된 폰에는 `device_released`) ·
    `pub fn reject(tx, device_id, by, now_ms) -> Result<(), ApiError>`(`pending`만 → `rejected`, 대기표 끝, 기록 `device_rejected`) ·
    `pub fn release(tx, device_id, by, now_ms) -> Result<(), ApiError>`(`released`가 아닌 것 → `released`, `shared = 0`, 그 기기의 열쇠·대기표 모두 끝, 기록 `device_released`) ·
    `pub fn share(tx, device_id, by, now_ms) -> Result<(), ApiError>`(`approved`인 앱 기기만 → `shared = 1`. 살아 있는 `device` 열쇠는 **사람 없는 열쇠**로 바꿔요(`name`·`gen`·`home_store`를 `NULL`, `test = 0`). 기록 `device_shared`).
    상태가 안 맞으면 409 `bad_state`, 없는 기기는 404. 기록의 `data`는 `{"device_id":…,"person":…}`.
  - 주소(약속 2-2. 모두 `Gate`가 첫 인자): `POST /login` · `POST /login/wait` · `POST /logout` · `GET /me` · `GET /lists`.
  - `api_v1::me_json(st: &St, key: &Key) -> Result<serde_json::Value, ApiError>`(로그인의 `me`와 `GET me`가 같이 써요).
  - `testkit`: `TestServer::login(&self, name: &str, pin: &str) -> String`(새 설치 번호로 로그인해 열쇠를 돌려줘요) · `login_on(&self, install_id: &str, name, pin, batch_id: Option<&str>) -> Resp` · `seed::office(ts, names: &[&str])`.

**`POST login`의 순서**(약속 2-2)
1. `Gate`(버전 → 쓰기 멈춤) → `ApiJson`. 모양: `name`(글, 앞뒤 빈칸을 빼고 1~60자, 제어 글자 없음) · `pin`(글, 1~60자이고 앞뒤 빈칸을 빼고 비지 않아야 해요(입구는 빈 `pin`을 `bad_request`로 답해서, 보내면 503 `attendance_down`이 되고 연결 상태까지 틀려져요, 약속 3-2). 숫자로 오면 400 `field: "pin"`) · `install_id`(UUID v4) · `device_model`(`null` 또는 60자까지의 글) · `batch_id`(`null` 또는 UUID v4). 틀리면 400 `bad_request`(`field`).
2. (잠금 확인은 Task 9가 여기에 끼워요.)
3. `door.login(name, pin)`(트랜잭션 밖). 실패는 `door_to_api`.
4. 쓰기 트랜잭션 하나: `work::save(from_login(…))` → 그 폰(`devices`의 `kind = 'app'`, `install_id`)의 **지금 상태 하나**로 아래 표를 골라요. `last_seen_at`과 (왔으면) `model`도 고쳐요.

| 그 폰이 | 하는 일 |
|---|---|
| 줄이 없거나 `released` | 그 사람의 승인된 내 폰(`kind = 'app'`, `approved`, `shared = 0`, 다른 설치 번호. PC 브라우저 줄은 세지 않아요)이 **없으면** `approved`·`person = 이름` → `device` 열쇠. **있으면** `pending`·`person = 이름` → 대기표 |
| `pending`이고 같은 사람 | 줄은 그대로, 예전 대기표를 끝내고(`replaced`) 새 대기표 |
| `pending`이고 다른 사람 | 예전 대기표를 끝내고, 위의 '줄이 없음'처럼 다뤄요(줄의 `person`을 새 사람으로) |
| `rejected` | 403 `device_rejected`(누가 로그인하든) |
| `approved`, 내 폰, 같은 사람 | 그 기기의 예전 `device` 열쇠를 끝내고(`replaced`) 새 `device` 열쇠 |
| `approved`, 내 폰, 다른 사람 | 403 `device_owned`(글에 주인 이름) |
| `approved`, 공용, `batch_id` 있음 | 그 (기기, `batch_id`)의 예전 묶음 열쇠를 끝내고 새 `batch` 열쇠(그 사람, 그 묶음). 폰 승인도 '내 폰' 자리도 안 건드려요 |
| `approved`, 공용, `batch_id` 없음 | 예전 사람 없는 `device` 열쇠를 끝내고 새 사람 없는 `device` 열쇠 |

5. 답: `{"status":"ok","token":"gp1_…","me":{…}}` 또는 `{"status":"pending","wait_ticket":"gw1_…","message":"관리자 승인을 기다리고 있어요"}`.

**`POST login/wait`** `{"wait_ticket"}`: 대기표(`kind = 'wait'`)가 없거나 끝났거나 기한이 지났으면 401 `unauthorized`. 그 기기가 `pending` → `{"status":"pending"}` · `rejected` → 403 `device_rejected` · `approved`이고 주인이 대기표의 사람 → 대기표를 끝내고(`used`) `device` 열쇠를 줘요(`ok` 모양) · 그 밖(`released` 등) → 401.

**`GET me`**(약속 2-2의 모양 그대로): 사람 있는 열쇠면 `work::current` → `view` → `display` → `default_place_id`. `person = {name, gen, role, home_store, display, test}`, `device = {device_id, shared}`, `session = {scope, batch_id, expires_at, register_until_at}`, `work = {…}`, `default_place_id`. 사람 없는 열쇠면 `person`과 `work`가 `null`, `default_place_id`도 `null`이에요.
**`GET lists`**: `suppliers`(사용 중·이름 순. `{supplier_id, name, default_carrier}`. 기본 통신사가 지금 `carriers`에 없으면 `null`) · `receive_methods`(`["parcel","quick","direct","other"]`) · `carriers`(설정) · `places`(사용 중·`sort` 순, 같으면 이름 순. `{place_id, name}`). 이름 순은 SQLite의 기본(바이트) 순이에요.
**`POST logout`**: 그 열쇠만 끝내고(`logout`) `{}`.

- [ ] **Step 1: 시험 쓰기**(`tests/t08_login.rs`)
  - `first_phone_is_mine`: 처음 로그인 → `status: ok`, 열쇠가 `gp1_` + 43자, `me.person.name = "김시험"`, `me.device.shared = false`, `me.session.scope = "device"`. `devices` 줄이 `approved`.
  - `token_is_stored_as_hash_only`: `sessions.token_hash == sha256_hex(열쇠)`. 둘째 폰으로 대기표(`gw1_…`)도 받아요. `testkit::db_bytes`(`-wal`·`-shm` 포함)에 열쇠 글도 대기표 글도 없고, `sessions`의 어느 칸도 둘 가운데 하나와 같지 않아요. 검사가 실제로 `-wal`을 읽는지 보려고, 먼저 `ts.write`로 `local_kv`에 값 `"PROBE-73519046"`을 넣고 `db_bytes`에서 그 글이 **찾아지는지** 확인해요.
  - `second_phone_waits_until_approved_and_old_phone_is_released`: 둘째 설치 번호 → `pending` + `gw1_…` + 글 `관리자 승인을 기다리고 있어요`. `login/wait` → `pending`(여러 번). `devices::approve` → 첫 폰의 번호를 돌려주고, 첫 폰의 열쇠는 401, `login/wait`는 `ok`와 열쇠. 같은 대기표를 한 번 더 → 401. 기록 `device_approved`·`device_released`가 하나씩. 승인 뒤 `login/wait` 전에 `Authorization: Bearer <gw1_ 대기표>`로 `GET me` → 401 `unauthorized`(대기표는 열쇠가 아니에요).
  - `other_person_on_my_phone_is_device_owned`: 403 `device_owned`, 글에 `김시험`.
  - `rejected_phone_stays_rejected_until_release`: `reject` 뒤 같은 사람·다른 사람의 `login`과 예전 대기표의 `login/wait`가 모두 403 `device_rejected`. `release` 뒤에는 '처음 보는 폰'처럼 돼요.
  - `pending_phone_other_person_ends_first_wait`: 대기 중인 폰에 `이시험`이 로그인(첫 폰) → `ok`. 앞사람의 대기표는 401.
  - `pending_same_person_gets_new_ticket`: 예전 대기표 401, 새 대기표는 `pending`.
  - `release_cuts_keys_at_once`: `release` → 그 열쇠로 `GET me` 401 `unauthorized`.
  - `shared_phone_keys`: `share` 뒤 원래 열쇠로 `GET me` → `person: null`, `work: null`, `device.shared: true`. `batch_id` 없이 `이시험` 로그인 → 사람 없는 `device` 열쇠. `batch_id`와 함께 → `session.scope = "batch"`, `batch_id` 그대로, `expires_at = T0 + 86_400_000`, `register_until_at = T0 + 7_200_000`, `person.name = "이시험"`. `이시험`의 '내 폰' 자리는 비어 있어요(다른 폰에서 첫 로그인이 바로 `approved`).
  - `batch_key_ends_after_24_hours`: 시계 `+24시간 + 1` → 401이고 글에 `24시간`. `batch` 열쇠로 `logout`하면 그 열쇠만 끝나고 기기 열쇠는 살아 있어요.
  - `device_key_lives_60_days_from_last_use`: `+59일`에 `GET me`(200, 기한이 늘어나요. `devices.last_seen_at`도 그때로) → 다시 `+59일` 200 → `+60일 + 1` 401.
  - `key_touch_rules`: 로그인(`T0`) → `+30분`에 `GET me` → `last_used_at`·`devices.last_seen_at` 그대로 · `+1시간`에 `GET me` → 둘 다 그때이고 `expires_at` = 그때 + 60일 · `set_moving(true)` 뒤 `+3시간`에 `GET me` → 200이고 둘 다 그대로 · `set_moving(false)` 뒤 `ts.write`로 `CREATE TRIGGER t BEFORE UPDATE ON sessions BEGIN SELECT RAISE(ABORT, 'x'); END` → `+5시간`에 `GET me`가 200(곁들인 쓰기가 실패해도 읽기는 돼요).
  - `approve_pc_browser_does_not_release_phones`: `김시험`의 승인된 폰이 있을 때 `ts.write`로 `kind = 'pc'`, `state = 'pending'`, `person = '김시험'` 줄을 넣고 `approve` → `None`, 폰은 `approved`이고 그 열쇠로 `GET me` 200, `device_released` 기록 없음. 같은 사람의 PC 줄을 하나 더 승인해도 앞의 PC 줄은 `approved` 그대로예요.
  - `pc_browser_row_does_not_count_as_a_phone`: `ts.write`로 `kind = 'pc'`, `state = 'approved'`, `person = '박시험'` 줄과 그 기기의 `scope = 'pc'` 열쇠 줄을 넣어 둬요 → `박시험`의 첫 앱 로그인은 `ok`(대기가 아니에요). 둘째 폰을 승인해도 PC 줄은 `approved`이고 PC 열쇠 줄의 `ended_at`은 `NULL`이에요.
  - `me_shape_for_staff_and_office`: 약속 2-2의 칸 이름 그대로(다섯 덩어리, 덩어리 안의 칸도). `김시험`은 `role: "staff"`·`default_place_id: null`, `박시험`은 `role: "office"`·출근 전 `default_place_id` = `본점`. `clock_in("김시험", "2026-12-04", Some("창동"))` → `display: "다산 김시험 · 창동"`, `work.place_name: "창동"`, `work.source: "live"`.
  - `me_work_variants`: (a) 로그인 전에 `clock_in("김시험", "2026-12-04", Some("신규점"))`(짝 없음) → 로그인 → `GET me`의 `work` = `{"working":true,"place_id":null,"place_name":null,"store":"신규점","guess":false,"unmapped":true,"source":"live","as_of":T0}`, `display` = `"다산 김시험"`. (b) 로그인 → `+24시간`(오늘 줄이 없어요) → `set_mode(NoAnswer)` → `GET me` 200, `work` = `{"working":null,"place_id":null,"place_name":null,"store":null,"guess":false,"unmapped":false,"source":"none","as_of":null}`. (c) 로그인 답의 `me`와 `GET me`의 칸 이름 모음이 모든 깊이에서 같아요(정렬해서 견줘요).
  - `no_home_store_logs_in`: `door.add_person("최시험", Some("2468"), None)`(소속 없음) → 로그인 200, `me.person.home_store: null`, `me.person.display: "최시험"`.
  - `lists_shape_and_order`: 위치는 `본점`·`창동`·`다산`(순서 값 순), 거래처는 이름 순, 안 쓰는 위치·거래처는 없음, `default_carrier`가 목록에 없는 값이면 `null`. 거래처 줄의 칸은 정확히 셋.
  - `logout_ends_key`: `{}` → 그 열쇠 401.
  - `login_maps_every_door_reply`: 틀린 비밀번호·없는 이름·`예시직원` → 401 `bad_credentials`(세 답의 본문이 같아요) · 같은 이름 둘 → 403 `dup_name` · 비밀번호 없음 → 403 `no_pin`(글이 가짜 입구의 `msg` 그대로) · `lock_name` → 429 `login_locked`·`retry_after_s` · `NoAnswer`·`BadKey`·`NonJson(…)` 셋 → 503 `attendance_down` · `NotActive` → 503 `not_active`이고 그 뒤 `GET me`도 503 `not_active`.
  - `login_bad_shapes_are_400_with_field`: `pin: 420`(숫자) → `field: "pin"` · `install_id: "abc"` → `install_id` · 61자 이름·빈 이름·줄바꿈 든 이름 → `name` · `batch_id: "x"` → `batch_id` · `pin: "   "`(빈칸만) → `pin`. 입구는 불리지 않아요(`door.count("login") == 0`).
  - `version_is_checked_before_key`: 버전 머리글 없이·열쇠 없이 `GET me` → 403 `app_too_old`(`min_app_version: "0.1.0"`). `"0.0.9"`도 같아요. 설정을 `0.2.0`으로 올리면 `0.1.0` 앱의 `POST login`도 403이고 입구가 안 불려요. `hello`는 200.
  - `no_key_is_401`: 버전은 맞고 열쇠가 없거나 엉뚱하면 `GET me`·`GET lists`·`POST logout` 401 `unauthorized`.
  - `login_is_503_in_every_write_stop_state`: `set_moving(true)` → `POST login`·`POST login/wait`·`POST logout` 503 `moving`이고 입구가 안 불려요, `GET me`·`GET lists`는 200. `set_clock_wrong(true)` → 503 `clock_wrong`. `not_active` → `login`도 `me`도 503 `not_active`(401이 아니에요. 열쇠가 엉뚱해도, 버전 머리글이 없어도).
  - `secrets_never_in_logs_events_or_door_records`: `door.set_pin("김시험", "73519046")` 뒤 로그인(맞음, `86420975`로 틀림, 둘째 폰의 대기) → `ts.log.lines()`, `events`의 모든 칸, `format!("{:?}", ts.door.seen())` 어디에도 `73519046`·`86420975`·`TEST-DOOR-KEY`·받은 열쇠 글·대기표 글이 없어요.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t08_login` → FAIL.
- [ ] **Step 3: 구현** — 위대로. `Key`·`Person`을 담은 구조체에 열쇠 글 자체는 넣지 않아요. 응답을 만든 뒤 열쇠 글을 로그에 쓰지 않아요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS, `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src inventory/server/tests/t08_login.rs` → `feat(server): 앱 로그인·대기표·폰 승인 규칙·공용 폰 열쇠, me·lists·logout`

### Task 9: 잠금, 알림 기준, 세대 값으로 열쇠 끊기

**Files:**
- Create: `inventory/server/src/auth/{lockout.rs,roster.rs}`
- Modify: `inventory/server/src/auth/login.rs`(잠금·틀림 세기), `inventory/server/src/http/gate.rs`(`client_ip`), `inventory/server/src/api_v1.rs`(`me`에서 세대 값 보기), `inventory/server/src/jobs.rs`(하루 명단), `inventory/server/src/lib.rs`(`AppState.login_locks`), `inventory/server/src/testkit.rs`(`settle_alerts`)
- Test: `inventory/server/tests/t09_lockout.rs`

**Interfaces:**
- Consumes: Task 8 `login` 순서·`key::end_for_name`·`Person`, Task 7 `Seen`, Task 4 `DoorClient::{alert, roster}`, Task 3 표 `login_failures`·`local_kv`·`sessions`, `limits::{LOCK_*, ALERT_*}`, Task 1 `kst_date`.
- Produces(설계 4-2·4-4, 약속 1-10·1-12. 1B의 PC 로그인도 같은 함수를 써요):
  - `http::gate`: `pub fn client_ip(headers: &HeaderMap, peer: SocketAddr, trust_cf: bool) -> String`(`trust_cf`가 참이고 `CF-Connecting-IP`가 있으면 그 값(64자까지), 아니면 접속한 주소).
  - `auth::lockout`: `pub fn who_key(name: &str) -> String`(모든 빈칸(`char::is_whitespace`)을 뺀 이름) · `pub const ADMIN_WHO: &str = "관리자";` · `pub enum Surface { App, Pc }` ·
    `pub fn locked(conn: &Connection, who: &str, device_key: &str, ip: &str, now_ms: i64) -> rusqlite::Result<Option<u64>>`(잠겼으면 남은 초, 올림, 1 이상. 둘 다 걸리면 긴 쪽) ·
    `pub fn record_failure(tx: &Transaction, who: &str, device_key: &str, ip: &str, surface: Surface, now_ms: i64) -> rusqlite::Result<Vec<Alert>>`(한 줄을 넣고, 이 틀림으로 보내야 할 알림을 돌려줘요) ·
    `pub fn clear_pair(tx: &Transaction, who: &str, device_key: &str) -> rusqlite::Result<()>`(로그인이 되면 그 짝의 줄을 `cleared = 1`) ·
    `pub enum Alert { LoginFailName { name: String, n: i64 }, LoginFailAll { n: i64 }, AdminFail { n: i64 } }` · `pub fn send_alerts(st: &St, alerts: Vec<Alert>)`(알림마다 `spawn_alert`) · `pub fn spawn_alert(st: &St, code: &'static str, name: Option<String>, n: Option<i64>)`(`st.pending_alerts`를 +1 하고 `tokio::spawn`으로 `door.alert`을 부른 뒤 −1 해요. 실패는 로그만. 응답 뒤에 보내는 알림은 모두 이것으로 보내요(Task 15의 `disk_low`도)) ·
    `pub async fn login_turn(st: &St, ip: &str, who: &str) -> LoginTurn`(`LoginTurn`은 두 잠금 가드를 쥔 값이에요. 아래 '차례').
  - `lib.rs`: `AppState`에 `pub login_locks: std::sync::Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>`(열쇠 이름 `ip:<주소>`·`who:<who_key>`).
  - `auth::roster`: `pub async fn check_gen(st: &St, person: &Person, seen: &Seen) -> Result<(), ApiError>`(`seen.found`가 거짓이거나 `seen.gen`이 열쇠의 것과 다르면 그 이름의 열쇠를 모두 끝내고(`gen`) 401 `unauthorized`. 입구에 방금 물은 답(`Source::Live`이고 `asked_at == now`)에만 불러요) ·
    `pub async fn sweep(st: &St) -> Result<usize, DoorErr>`(쓰기 멈춤(`mode.write_stop()`이 `Some`)이면 입구를 부르지 않고 `Ok(0)`. 아니면 입구 `roster` → 살아 있는 열쇠·대기표 가운데 이름이 명단에 없거나, `dup`이거나, 세대 값이 다른 것을 끝내요(`roster`). 이름이 `관리자`인 것과 사람 없는 열쇠는 건드리지 않아요. 받은 명단은 `local_kv`의 `roster`에 `{"at":…, "staff":[…], "stores":[…]}`로 남겨요(1B의 짝 맞춤·개통실 고르기 화면용). 끝낸 수를 돌려줘요. 입구가 안 되면 아무것도 끊지 않아요).
  - `jobs::start`가 `sweep`을 문이 열린 뒤 한 번, 그 뒤 `roster_every`(24시간)마다 불러요(실패했거나 부를 때 쓰기 멈춤이었으면 `hello_every` 뒤에 다시).

**정한 규칙**(설계가 '5번 → 10분' 같은 말로만 적은 것)
- **(이름, 기기) 잠금**: 그 (`who`, `device_key`)의 `cleared = 0`이고 `at > now − 600_000`인 틀림이 5개 이상이면, 그 가운데 가장 늦은 `at`을 `last`라 할 때 `now < last + 600_000`인 동안 잠겨요. `retry_after_s = ceil((last + 600_000 − now) / 1000)`. 잠긴 동안의 로그인은 입구에 묻지 않고 세지도 않아요(429 `login_locked`, `retry_after_s`).
- **주소 잠금**: 그 주소의 틀림(지웠든 아니든) 가운데 `at > now − 3_600_000`인 것이 21개 이상이면(20개를 **넘으면**) `now < last + 3_600_000`인 동안 그 주소의 `POST login`만 막아요(`retry_after_s`도 같은 식). 열쇠로 하는 요청과 `login/wait`는 안 막아요.
- **차례**: 같은 주소의 로그인과 같은 `who`의 로그인은 하나씩만 돌아요. `login_turn`이 `ip:<주소>` → `who:<who>` 순서로 잠그고, `locked` → `door.login` → `record_failure`·`clear_pair`가 끝날 때까지 쥐어요(같이 보낸 틀린 비밀번호들이 모두 `locked`를 지나 입구에서 기다리는 일이 없게). 다른 사람이 쥐고 있지 않은 칸은 놓을 때 지도에서 지워요. 한 매장의 폰은 같은 주소라 그 매장의 로그인은 차례로 돌아요(로그인만이고, 열쇠로 하는 요청은 상관없어요).
- **세는 것**: 입구의 `no_such_name`·`sample_name`·`bad_pin`(1B는 `bad_admin_pin`도)뿐이에요. `dup_name`·`no_pin`·`name_locked`·연결 안 됨은 안 세요.
- **알림**(잠그지 않아요): 이 틀림까지 그 `who`의 오늘(한국 날짜) 틀림이 정확히 11개가 되면 `LoginFailName { name, n: 11 }`. 이때 `name`은 `who`가 아니라 `local_kv`의 `roster`(하루 명단, `sweep`이 남겨요)에서 `dup`이 아니고 `who_key(name) == who`인 줄이 **꼭 하나**일 때 그 줄의 `name` 글 그대로예요. 그런 줄이 없거나(명단에 없는 이름, 아직 명단을 못 받음) `who == ADMIN_WHO`면 이 알림을 만들지 않아요(입구는 명단의 이름과 글자 그대로 같지 않은 `name`을 `bad_request`로 거절해요, 약속 1-12. 없는 이름으로 맞혀 보는 것은 `login_fail_all`이 잡아요) · 지난 1시간의 전체 틀림이 51개 이상이고 `local_kv`의 `alert_login_fail_all_at`이 없거나 1시간이 지났으면 `LoginFailAll { n }`(보낸 때를 적어요) · `who == "관리자"`의 오늘 틀림이 정확히 6개가 되면 `AdminFail { n: 6 }`.
- `login`에 끼우는 자리: 본문 확인 뒤 `login_turn` → `locked` → 429. 입구가 위 세 코드로 답하면 `record_failure` → `send_alerts` → 401. 로그인이 되면 `clear_pair`.

- [ ] **Step 1: 시험 쓰기**(`tests/t09_lockout.rs`. 주소는 `with_header("CF-Connecting-IP", …)`로 바꿔요. `roster::sweep`을 스스로 부르는 시험(알림 시험 둘과 `roster_sweep_cuts_changed_and_missing_people`·`roster_failure_cuts_nothing`·`empty_roster_cuts_nothing`·`roster_sweep_waits_in_write_stop`)은 `TestServer::start_with(Opts { jobs: false, ..Default::default() })`로 띄워요. 그래야 켤 때 뒤에서 도는 `sweep`이 시험의 `set_pin`·`remove_person` 뒤에 끼어들어 열쇠를 먼저 끊는 일이 없어요)
  - `five_wrong_pins_lock_the_pair_for_10_minutes`: 같은 (`김시험`, 설치 번호 A)로 5번 틀림(모두 401, 시계는 그대로 `T0`) → 6번째는 **맞는 비밀번호여도** 429 `login_locked`, `retry_after_s == 600`, `count("login") == 5`. `+599_999` → 429·`retry_after_s == 1`. `+600_000` → 맞는 비밀번호로 `ok`.
  - `parallel_wrong_pins_stop_at_the_lock`: `set_delay(Some("login"), None, 200ms)`. 주소 `203.0.113.7`에서 12개 스레드가 같은 틀린 비밀번호로 (`김시험`, A)를 같이 보내요 → 401이 정확히 5개, 429가 7개, `count("login") == 5`. 이어서 주소 `203.0.113.9`에서 30개 스레드가 서로 다른 이름(`없는사람1`…)과 설치 번호로 같이 틀려요 → `count("login")`이 21 늘고 429가 9개예요.
  - `unknown_device_has_its_own_counter`: 처음 보는 설치 번호 B는 A가 잠겨 있어도 로그인돼요(다른 주소에서).
  - `spaces_in_name_share_one_counter`: `김 시험` 3번 + `김시험` 2번 틀림 → 잠김.
  - `success_clears_the_pair`: 4번 틀림 → 맞음 → 4번 틀림 → 안 잠김.
  - `locked_attempts_are_not_counted`: 잠긴 동안 10번 더 보내도 `login_failures`는 5줄이고 `+10분` 뒤에 풀려요.
  - `ip_limit_blocks_only_login`: 한 주소(`203.0.113.9`)에서 설치 번호와 이름을 바꿔 가며 21번 틀림 → 그 주소의 22번째 `login`은 429·`retry_after_s == 3600`. 그 주소에서 **이미 받은 열쇠**의 `GET me`·`GET lists`는 200, `login/wait`도 429가 아니에요. 다른 주소의 로그인은 돼요.
  - `alert_when_a_name_passes_10_a_day`: 먼저 `ts.run(roster::sweep(&ts.state))`로 명단을 남겨요. 주소와 설치 번호를 바꿔 가며 `김시험`으로 10번 틀림 → 알림 없음. 11번째 → `ts.settle_alerts()` 뒤 가짜 입구의 `alerts()`에 (`login_fail_name`, `Some("김시험")`, `Some(11)`) 하나. 12번째 → 그대로 하나. 한국 날짜가 바뀐 뒤(1796396400000 이후)의 첫 틀림은 1부터 다시 세요. 빈칸이 든 명단 이름: `door.add_person("한 시험", Some("1111"), Some("다산"))` 뒤 다시 `sweep` → `한시험`으로 11번 틀리면 알림의 `name`은 `Some("한 시험")`(명단의 글 그대로)이에요. 명단에 없는 `없는사람`으로 11번 틀리면 `login_fail_name` 알림이 없고 `door.status().state`는 `Ok` 그대로예요.
  - `alert_when_all_pass_50_an_hour`: 이름·주소·설치 번호를 바꿔 가며 51번 틀림 → `settle_alerts()` 뒤 (`login_fail_all`, `None`, `Some(51)`) 하나. 바로 이어진 틀림에는 더 안 보내고, 1시간 뒤 다시 51개가 차면 한 번 더.
  - `admin_alert_after_5_a_day`: `record_failure(…, ADMIN_WHO, …, Surface::Pc, …)`를 6번 → 여섯 번째만 `AdminFail { n: 6 }`.
  - 알림을 보는 시험(이 Task와 Task 15)은 모두 요청 뒤 `ts.settle_alerts()`를 부른 다음에 `alerts()`를 봐요('그대로 하나' 같은 부정 단언도요).
  - `door_lock_and_door_down_are_not_counted`: `lock_name` → 429이고 `login_failures` 0줄. `NoAnswer` → 503이고 0줄. `dup_name`·`no_pin`도 0줄.
  - `client_ip_rules`: `trust_cf` 참 + 머리글 → 머리글 값 · 거짓이면 머리글이 있어도 접속한 주소.
  - `me_cuts_keys_when_gen_changes`: 로그인 → `door.set_pin("김시험", "9999")` → `+11분` → `GET me` 401. 같은 사람의 다른 열쇠(공용 폰의 묶음 열쇠)도 401. `이시험`의 열쇠는 그대로예요.
  - `me_does_not_cut_on_cached_answer`: 입구가 `NoAnswer`면 `GET me`는 200(`source: cached`)이에요.
  - `roster_sweep_cuts_changed_and_missing_people`: 세 사람 로그인 → `set_pin("김시험", …)`, `remove_person("이시험")` → `sweep` → 2를 돌려주고 두 사람의 열쇠는 401(`ended_why = 'roster'`), `박시험`은 200. `local_kv`의 `roster`에 `staff`·`stores`가 있고 비밀번호가 없어요. 사람 없는 열쇠는 그대로예요.
  - `roster_failure_cuts_nothing`: `NoAnswer` → `Err`, 모든 열쇠가 살아 있어요.
  - `empty_roster_cuts_nothing`: `set_op_mode("roster", Raw({"ok":true,"now":T0,"staff":[],"stores":[]}))` → `sweep`이 `Err(Down(OldDeploy))`이고 모든 열쇠로 `GET me` 200.
  - `roster_sweep_waits_in_write_stop`: `김시험` 로그인 → `set_pin("김시험", …)` 뒤 `set_moving(true)` → `sweep` = `Ok(0)`, `count("roster")` 그대로, `김시험`의 열쇠 줄은 `ended_at IS NULL`. `set_moving(false)` → `sweep` = `Ok(1)`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t09_lockout` → FAIL.
- [ ] **Step 3: 구현** — 위대로. `record_failure`와 `clear_pair`는 로그인 처리의 짧은 쓰기 트랜잭션에서, 알림 보내기는 그 트랜잭션이 끝난 뒤에 해요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS, `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src inventory/server/tests/t09_lockout.rs` → `feat(server): 로그인 잠금((이름, 기기)·주소)과 알림 기준, 세대 값·하루 명단으로 열쇠 끊기`

### Task 10: 번호 규칙, 모델 찾기, 미리 검사 `check`, 관찰 기록

**Files:**
- Create: `inventory/server/src/{numbers.rs,models.rs}`, `inventory/server/src/intake/{mod.rs,body.rs,judge.rs,check.rs}`
- Modify: `inventory/server/src/api_v1.rs`(주소), `inventory/server/src/lib.rs`, `inventory/server/src/testkit.rs`(씨앗)
- Test: `inventory/server/tests/t10_check.rs`

**Interfaces:**
- Consumes: Task 2 `goodphone_core::{number_ok, number_matches, Brand}`, Task 3 표 `units`·`batches`·`models`·`model_names`·`model_keys`·`events::{append, OBS_SAME_NUMBER_OTHER_MODEL}`, Task 6 `GateRead`, Task 7 `work::{stored, place_of_store, place_name}`, Task 8 `Key`, Task 1 `kst_md`·`limits`.
- Produces:
  - `numbers`: `pub fn brand_of(s: &str) -> Option<Brand>`(`apple`·`samsung`) · `pub fn number_valid(brand: &Brand, number: &str, raw: Option<&str>, format: Option<&str>) -> bool`(`raw`가 있으면 `number_matches`, 없으면 `number_ok`) ·
    `pub struct LiveUnit { pub unit_id: i64, pub batch_id: String, pub state: String, pub place_id: i64, pub place_name: String, pub in_date: String, pub model_id: Option<i64> }` ·
    `pub fn find_live(conn: &Connection, brand: &str, number: &str) -> rusqlite::Result<Option<LiveUnit>>` — **'같은 번호가 살아 있나'를 판단하는 곳은 이 함수 하나예요**(상태가 `pending`·`stock`·`transit`·`customer_out`이고 `test = 0`. `check`·등록·되돌리기·1B가 모두 이것을 써요) ·
    `pub struct Rejected { pub rejected_at: i64, pub reason: Option<String> }` · `pub fn last_rejected(conn, brand: &str, number: &str) -> rusqlite::Result<Option<Rejected>>`(`test = 0`인 `rejected` 가운데 가장 늦은 것) · `pub fn normalize_query(s: &str) -> String`(빈칸·하이픈을 빼고 대문자).
  - `models`: `pub struct Keys<'a> { pub gtin: Option<&'a str>, pub gtin_doubt: bool, pub label_key: Option<&'a str>, pub code: Option<&'a str>, pub code_one_colour: bool }` · `pub struct ModelHit { pub model_id: i64, pub matched_kind: &'static str, pub model_name: String, pub pet_name: Option<String>, pub colour: String, pub capacity: Option<String> }`(`to_app_json()` = `{model_name, pet_name, colour, capacity}`. 출고가는 없어요) ·
    `pub fn find_by_keys(conn: &Connection, k: &Keys) -> rusqlite::Result<Option<ModelHit>>`(순서: `gtin`(의심이 아닐 때) → `label_key` → `code`(`code_one_colour`일 때). 처음 맞은 것) · `pub fn by_id(conn, model_id: i64) -> rusqlite::Result<Option<ModelHit>>`.
  - `intake::body`: `pub struct PhotoIn { pub sha256: String, pub kind: String }` · `pub struct UnitIn { pub brand: String, pub number: String, pub read: String, pub original_number: Option<String>, pub raw: Option<String>, pub format: Option<String>, pub carrier: Option<String>, pub defect: bool, pub note: Option<String>, pub gtin: Option<String>, pub gtin_doubt: bool, pub label_key: Option<String>, pub code: Option<String>, pub code_one_colour: bool, pub app_model: Option<serde_json::Value>, pub photos: Vec<PhotoIn> }` ·
    `pub fn parse_units(v: Option<&serde_json::Value>) -> Result<Vec<UnitIn>, ApiError>` · `pub fn text(v: Option<&Value>, field: &str, max: usize) -> Result<Option<String>, ApiError>`(글 또는 `null`. 길이는 글자 수, 제어 글자(U+0000~U+001F, U+007F)가 있으면 400) · `pub fn uuid(v: Option<&Value>, field: &str) -> Result<String, ApiError>`.
  - `intake::judge`: `pub enum Verdict { New, Blocked, BlockedOtherModel, RejectedBefore, Invalid }`(`as_str()`은 약속 1-7) · `pub struct Judged { pub verdict: Verdict, pub message: Option<String>, pub have: Option<LiveUnit>, pub model: Option<ModelHit> }` ·
    `pub fn judge(conn: &Connection, u: &UnitIn, sender_test: bool, check_rules: bool) -> rusqlite::Result<Judged>`(`check_rules`가 거짓이면 아래 1번을 건너뛰어요. 서명이 맞는 영수증만 거짓, Task 14) · `pub fn line(u: &UnitIn, j: &Judged) -> serde_json::Value`(`{brand, number, verdict, message?, where?}`. `where` = `{state, place_name, in_date}`는 막힌 번호에만) ·
    `pub fn observe(tx: &Transaction, via: &str, batch_id: &str, u: &UnitIn, j: &Judged, actor: &events::Actor, actor_place_id: Option<i64>, now_ms: i64) -> rusqlite::Result<bool>`(판정이 `BlockedOtherModel`일 때만 써요. `obs_key = "<batch_id>|<brand>|<number>"`라 같은 (묶음, 번호)는 한 번뿐이에요).
  - 주소: `POST /check`(첫 인자 `GateRead`).
  - `testkit::seed`: `model(ts, model_name, colour, capacity: Option<&str>, pet_name: Option<&str>) -> i64` · `model_key(ts, kind, key, model_id)` · `batch(ts, place: &str, state: &str, units: &[(&str /*brand*/, &str /*number*/, Option<i64> /*model_id*/)], in_date: &str) -> String`(상태가 `rejected`면 사유 `다른 매장 박스`이고 반려한 때(`rejected_at`)는 넣을 때의 서버 시계(`state.clock.now_ms()`, 처음이면 `T0`)예요. 묶음·폰 줄을 바로 넣어요) · `test_batch(…)`(같지만 `test = 1`).

**모양 확인**(`parse_units`. 틀리면 400 `bad_request`이고 `field`는 `units` 또는 `units[<0부터의 차례>].<칸>`)
- `units`는 1~500개의 객체 목록. 같은 (`brand`, `number`)가 두 번이면 `field: "units"`.
- `brand` ∈ `apple`·`samsung` · `number` 글 1~40자 · `read` ∈ `auto`·`photo`·`manual`·`corrected`(없으면 `raw`가 있으면 `auto`, 없으면 `manual`) · `original_number` 글 40자까지 · `raw` 글 200자까지(**다듬지 않아요**) · `format` 글 40자까지 · `carrier` 글 60자까지 또는 `null` · `defect`·`gtin_doubt`·`code_one_colour` 참·거짓(없으면 거짓) · `note` 200자 · `gtin` 숫자 13자 또는 `null` · `label_key`·`code` 60자 · `app_model`은 `null`이거나 `model`·`colour`·`capacity`가 각각 60자까지의 글 또는 `null`인 객체 · `photos`는 0~4개, `sha256`은 `ids::is_sha256_hex`, `kind` ∈ `label`·`marked`, 한 대 안에서 같은 `sha256` 두 번은 400.
- `read`가 `manual`·`corrected`인데 `raw`나 `format`이 있으면 400. `read`가 `auto`·`photo`인데 `raw`가 없으면 받되 `manual`로 적어요(약속 2-3: 원문이 없으면 손입력으로 표시).

**판정**(`judge`. 약속 1-7, 2-4)
1. `check_rules`이고 `number_valid`가 거짓 → `Invalid`, 글 `번호 규칙에 안 맞아요`.
2. 보낸 사람이 시험하는 사람(`test`)이면 여기서 `New`(막지도 막히지도 않아요).
3. `find_live`가 있으면 `Blocked`. 그 폰의 `model_id`와 지금 열쇠로 찾은 모델이 **둘 다 있고** 다르면 `BlockedOtherModel`. 글 = `"{위치 이름} {상태 글}에 이미 있어요({M/D} 입고)"`(상태 글: `stock` 재고 · `pending` 확인 대기 · `transit` 이동중 · `customer_out` 고객분출. `M/D`는 `in_date`에서, 앞 0 없이).
4. 아니고 `last_rejected`가 있으면 `RejectedBefore`, 글 = `"{M/D} 반려: {사유}"`(`M/D` = `kst_md(rejected_at)`, 사유가 없으면 `사유 없음`).
5. 아니면 `New`. 모델(`model`)은 판정과 상관없이 열쇠로 찾아요(`Invalid`만 `None`).

**`POST check`**: `GateRead` → `Key` → `ApiJson`. 사람 없는 열쇠면 403 `need_person`. `batch` 열쇠면 본문의 `batch_id`가 그 묶음이어야 해요(아니면 403 `forbidden`). `batch_id`는 UUID v4. 읽기 연결에서 폰마다 `judge(…, 보낸 사람의 test, true)` → `{"units":[line + "model"], "counts":{"new","blocked","blocked_other_model","rejected_before","invalid","new_model"}}`(`new_model`은 `model`이 `null`인 폰의 수). 늘 200이에요(`bad_number`·`bad_carrier`는 내지 않아요). `BlockedOtherModel`이 있고 쓰기 멈춤이 아니면 짧은 쓰기 하나로 `observe`(`via = "check"`). 보낸 사람의 근무 위치는 `work::stored(오늘)` → `place_of_store`로만 알아봐요(입구를 부르지 않아요. 모르면 `null`).
관찰 기록의 `data`(약속 2-4 그대로): `{"via","brand","number","have":{"unit_id","model_id","batch_id","state","place_id"},"incoming":{"model_id","matched_kind","keys":{"gtin","label_key","code"}},"place_id"}`.

- [ ] **Step 1: 시험 쓰기**(`tests/t10_check.rs`)
  - `number_rules`: 원문 `SMA175AA00000018`·`CODE_128`·번호 `0000001` → `new` · 같은 원문에 번호 `0000002` → `invalid` · `format: null`인 `AXE0000001F`·`0000001` → `new` · 손입력 `TESTSN0001` → `new` · 손입력 12자리 `TESTSN000012` → `invalid` · 원문 `STESTSN000012`와 함께면 `new` · 손입력 `testsn0001`·갤럭시 `000001` → `invalid`.
  - `blocked_and_rejected_before_messages`: `창동` `stock`(입고일 `2026-12-01`)에 있는 번호 → `verdict: "blocked"`, `message: "창동 재고에 이미 있어요(12/1 입고)"`, `where: {"state":"stock","place_name":"창동","in_date":"2026-12-01"}`. `pending`이면 `창동 확인 대기에 이미 있어요(12/1 입고)`. 반려된 번호(`seed::batch`로 `T0`에 반려) → `rejected_before`, `message == "12/4 반려: 다른 매장 박스"`(`M/D` = `kst_md(T0)`). 새 번호 → `new`이고 `message`·`where` 칸이 없어요.
  - `model_lookup_order`: `gtin`으로 모델 A, `label_key`로 모델 B가 붙어 있을 때 → A · `gtin_doubt: true`면 B · `code`는 `code_one_colour: true`일 때만 · 아무것도 없으면 `model: null`. `model`의 칸은 정확히 `model_name`·`pet_name`·`colour`·`capacity`.
  - `other_model_is_observed_once`: 모델 A로 살아 있는 번호에 모델 B의 `gtin`으로 `check` → `blocked_other_model`. `events`에 `obs_same_number_other_model` 한 줄: `batch_id` = 보낸 묶음, `actor_name = "김시험"`, `data`가 위 모양(`via: "check"`, `have.model_id` = A, `incoming.model_id` = B, `incoming.matched_kind: "gtin"`). 같은 `check`를 세 번 더 → 여전히 한 줄. 다른 `batch_id`로 보내면 두 줄.
  - `other_model_needs_both_models`: 살아 있는 폰의 모델을 모르거나 보낸 열쇠가 표에 없으면 그냥 `blocked`이고 기록이 없어요.
  - `counts_add_up`: 여섯 대를 한 번에 — u1 `new`(표에 있는 `gtin`), u2 `new`(열쇠 없음), u3 `blocked`(살아 있는 번호, 모델 모르는 폰, 보낸 열쇠도 없음), u4 `blocked_other_model`(모델 A로 살아 있는 번호에 모델 B의 `gtin`), u5 `rejected_before`(열쇠 없음), u6 `invalid`(규칙에 안 맞는 번호, 표에 있는 `gtin`을 줘도) → `counts` = `{"new":2,"blocked":1,"blocked_other_model":1,"rejected_before":1,"invalid":1,"new_model":4}`. `model`이 `null`이 아닌 것은 u1·u4뿐이에요(`invalid`도 `model: null`이에요).
  - `need_person_and_batch_key_scope`: 사람 없는 열쇠 → 403 `need_person` · 묶음 열쇠 + 다른 `batch_id` → 403 `forbidden` · 같은 `batch_id` → 200.
  - `shape_errors`: 501대 → 400(`field: "units"`) · 같은 번호 두 번 → 400 · `units: []` → 400 · `brand: "lg"` → `units[0].brand` · `photos` 5장 → `units[0].photos` · 손입력에 `raw` → `units[0].raw` · `batch_id` 없음 → `batch_id`. 통신사와 사진이 없어도 200.
  - `test_people_and_test_units`: `테스트`가 보낸 살아 있는 번호 → `new`(규칙에 안 맞으면 `invalid`). 시험 묶음에만 있는 번호를 `김시험`이 보내면 `new`.
  - `check_reads_in_write_stop_but_skips_observation`: `set_moving(true)` → 200 `blocked_other_model`, `events` 0줄.
  - `check_never_calls_the_door`: `check` 앞뒤로 `door.count("today")`가 같아요.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t10_check` → FAIL.
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS, `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src inventory/server/tests/t10_check.rs` → `feat(server): 번호 규칙·모델 찾기·미리 검사(check)와 '같은 번호 다른 모델?' 관찰 기록`

### Task 11: 등록 `POST batches`(기본 길)

**Files:**
- Create: `inventory/server/src/intake/{receipt.rs,register.rs,place.rs}`
- Modify: `inventory/server/src/intake/{mod.rs,body.rs}`(`parse_batch`), `inventory/server/src/api_v1.rs`(주소), `inventory/server/src/testkit.rs`(본문 도우미)
- Test: `inventory/server/tests/t11_register.rs`, `intake/receipt.rs` 안의 `#[cfg(test)] mod tests`

**Interfaces:**
- Consumes: Task 10 `UnitIn`·`parse_units`·`text`·`uuid`·`judge`·`line`·`observe`·`Verdict`·`find_live`·`find_by_keys`, Task 8 `Key`·`Person`·`role_of`, Task 9 `roster::check_gen`, Task 7 `work::{fresh, place_of_store, display, Seen}`, Task 6 `Gate`, Task 3 `events`·`SettingsCache::{receipt_key, carriers}`·표, Task 1 `jcs::to_jcs`·`ids::{sha256_hex, hmac_sha256, hex}`·`kst_date`.
- Produces:
  - `intake::receipt`(약속 4-4, 4-5): `pub fn content_hash(body: &serde_json::Value) -> String` — 묶음의 칸 13개(`batch_id, supplier_id, supplier_name, receive_method, tracking_no, declared_count, count_reason, note, place_id, place_reason, registered_at, clock_offset_ms, seen_place_id`)와 `units`만, 폰의 칸 15개(`brand, number, read, original_number, raw, format, carrier, defect, note, gtin, gtin_doubt, label_key, code, code_one_colour, app_model`)와 `photos`만 골라요. 없는 값은 `null`, 없는 참·거짓은 `false`, 없는 `photos`는 `[]`, 값은 **받은 그대로**. `units`는 (`brand`, `number`) 순, `photos`는 `{sha256, kind}`만 `sha256` 순. `to_jcs`로 쓴 UTF-8 바이트의 SHA-256(소문자 16진수).
    `pub struct ReceiptFields { pub batch_id: String, pub name: String, pub gen: String, pub role: String, pub display: String, pub registered_at: i64, pub place_id: i64, pub flags: Vec<String>, pub content_hash: String }`(`flags`는 글자 코드 순으로 놓아요) · `pub fn sign(key: &[u8; 32], f: &ReceiptFields) -> String`(`hex(hmac_sha256(key, "gp-receipt-v1\n" + to_jcs({아홉 칸})))`) · `pub fn to_json(f: &ReceiptFields, sig: &str) -> serde_json::Value`(`{"v":1, …아홉 칸, "sig"}`).
  - `intake::body`: `pub struct BatchIn { pub batch_id: String, pub supplier_id: Option<i64>, pub supplier_name: Option<String>, pub receive_method: String, pub tracking_no: Option<String>, pub declared_count: i64, pub count_reason: Option<String>, pub note: Option<String>, pub place_id: Option<i64>, pub place_reason: Option<String>, pub registered_at: i64, pub clock_offset_ms: i64, pub seen_place_id: Option<i64>, pub units: Vec<UnitIn> }` · `pub fn parse_batch(v: &serde_json::Value) -> Result<BatchIn, ApiError>`.
  - `intake::place`: `pub struct Placed { pub t: i64, pub place_id: i64, pub flags: Vec<&'static str>, pub seen: Option<Seen>, pub test: bool }` · `pub async fn resolve(st: &St, key: &Key, person: &Person, role: Role, b: &BatchIn, received_at: i64) -> Result<Placed, ApiError>` — **이 Task에서는 가장 흔한 길만** 만들어요: `t = registered_at.saturating_add(clock_offset_ms)`. `work::fresh(name, None)`(8초, 트랜잭션 밖. 입구가 안 되면 503 `attendance_down`, `not_active`면 503 `not_active`) → `check_gen` → `Staff`는 근무 중이고 짝이 있으면 그 위치(없으면 409 `not_working` / 409 `place_unmapped`(`store`)), `Office`는 본문의 `place_id`. `flags`는 시험하는 사람일 때 `test`뿐. 늦은 묶음·폰 시계·[매장이 달라요]·같은 날 대체는 **Task 13가 이 함수를 약속 2-5의 표 전체로 바꿔요.**
  - `intake::register`: `pub fn existing_reply(conn: &Connection, batch_id: &str) -> rusqlite::Result<Option<serde_json::Value>>`(`first_result`에 지금의 `state`와 `missing_photos`를 넣은 것) · `pub fn missing_photos(conn: &Connection, batch_id: &str) -> rusqlite::Result<Vec<String>>`(그 묶음의 반려되지 않은 폰이 가진 사진 가운데 `received_at IS NULL`인 것. 겹치지 않게, `unit_id`·`sha256` 순) ·
    `pub struct NewBatch<'a> { pub b: &'a BatchIn, pub raw_body: &'a serde_json::Value, pub reg: Registrant, pub t: i64, pub received_at: i64, pub place_id: i64, pub flags: Vec<String>, pub test: bool, pub app_version: Option<String>, pub trusted: bool }`(`trusted`는 Task 14의 영수증 길에서만 참) · `pub struct Registrant { pub name: String, pub gen: String, pub role: Role, pub display: String, pub label: String, pub device_id: Option<i64> }` ·
    `pub enum Outcome { Stored(serde_json::Value), Existing(serde_json::Value), Blocked(Vec<serde_json::Value>) }` · `pub fn insert(tx: &Transaction, settings: &SettingsCache, n: &NewBatch) -> Result<Outcome, ApiError>`.
  - 주소: `POST /batches`(첫 인자 `Gate`).
  - `testkit`: `pub mod body` — `unit_auto(number: &str) -> serde_json::Value`(갤럭시, `read: "auto"`, `format: "CODE_128"`. 원문 = `"SMA175AA" + number` 뒤에 검사 글자 하나: CODE39 글자(`0-9A-Z-. $/+%`)를 차례로 붙여 보며 `goodphone_core::number_of(&Read { raw: raw.to_string(), format: "CODE_128".to_string(), bbox: [0.0; 4], t_ms: None, axis: None })`가 `Some((Samsung, number))`를 돌려주는 첫 글자를 써요(core의 검사 글자 함수는 비공개이고 core는 고치지 않아요). 예: `0000001` → `SMA175AA00000018`) · `unit_manual(number: &str) -> Value`(아이폰 손입력) · `batch(batch_id: &str, supplier_id: i64, units: Vec<Value>) -> Value`(`registered_at = T0`, `clock_offset_ms = 0`, `receive_method = "parcel"`, `declared_count = units.len()`). `TestServer::work_today(&self, name: &str, store: &str)`(가짜 입구에 오늘 출근을 찍어요).

**`parse_batch`**(틀리면 400 `bad_request` + `field`): `batch_id` UUID v4 · `supplier_id`(정수 1~2,147,483,647)와 `supplier_name`(앞뒤 빈칸을 뺀 1~60자) 가운데 **꼭 하나만**(둘 다 없으면 `field: "supplier_id"`, 둘 다 있으면 `"supplier_name"`) · `receive_method` ∈ `parcel`·`quick`·`direct`·`other` · `tracking_no` 40자 · `declared_count` 정수 0~9999(소수·글이면 400) · `units`(Task 10) · `units`의 길이와 `declared_count`가 다르면 `count_reason`(1~200자)이 꼭 · `note`·`place_reason` 200자 · `place_id`·`seen_place_id` 정수 또는 `null` · `registered_at` 0보다 큰 정수(`i64`) · `clock_offset_ms` 정수(`i64`). 크기의 위아래 한도는 두지 않아요(시계가 크게 틀린 폰의 묶음이 '고칠 것 있음'에 갇히지 않게). 그래서 이 두 값으로 하는 셈은 모두 `saturating_add`·`saturating_sub`·`unsigned_abs`로 해요(넘치면 시험 빌드는 panic → 500이에요). 모르는 칸은 무시해요.

**`POST batches`의 순서**(약속 2-5)
1. `Result<Gate, ApiError>` → `Result<Key, ApiError>`(거절이면 본문을 `drain` 한 뒤 403·503·401) → `ApiJson::read(body)`(413·400).
2. 본문에서 `batch_id`만 먼저 읽어요(UUID v4가 아니면 400). 읽기 연결에서 `existing_reply`가 있으면 그대로 200(본문의 나머지도, 열쇠가 누구 것인지도 안 봐요).
3. (서명이 맞는 영수증의 길은 Task 14이 여기에 끼워요.)
4. 새 등록: `key.person()`(403 `need_person`) → `batch` 열쇠면 `batch_id`가 그 묶음인지(403 `forbidden`) → `parse_batch` → 역할마다의 모양(`Staff`가 `place_id`를 보냈으면 `place_reason`이 꼭(`field: "place_reason"`), `Office`는 `place_id`가 꼭(`field: "place_id"`)).
5. `place::resolve`(입구는 여기서만, 트랜잭션 밖).
6. 쓰기 트랜잭션 하나에서 `insert`:
   a. `batch_id`가 그사이 들어왔으면 `Existing`(아무것도 안 써요).
   b. `supplier_id`가 없는 줄이거나 안 쓰는 거래처면 400(`field: "supplier_id"`). 정한 위치가 없거나 안 쓰는 위치면 400(`field: "place_id"`). (`trusted`면 Task 14의 규칙.)
   c. 폰마다 `judge(conn, u, n.test, !n.trusted)`. `Invalid`가 하나라도 있으면 400 `bad_number`(`units[]` = 그 폰들의 `line`). (`trusted`면 건너뛰어요.)
   d. `carrier`가 없거나, 설정의 `carriers`에도 없고 `unknown`도 아니면 400 `bad_carrier`(`units[]` = `{brand, number, verdict: <그 폰의 판정>, message: "통신사를 골라 주세요"}`). (`trusted`면 건너뛰어요.)
   e. `Blocked`·`BlockedOtherModel`이 하나라도 있으면: `BlockedOtherModel`마다 `observe(via = "batches")`만 쓰고 `Blocked(막힌 폰들의 line)`을 돌려줘요. 이 트랜잭션은 **커밋해요**(관찰 기록만 남아요. 묶음·폰·사진 줄은 하나도 없어요).
   f. 묶음 한 줄(`state = 'pending'`, 결제 = 거래처가 있으면 그 `default_payment`·없으면 `NULL`, `payment_own = 0`), 폰마다 한 줄(`pending`, `model_id` = 열쇠로 찾은 모델, `test`), `photos`(`unit_photos`보다 먼저. `INSERT INTO photos(sha256, wanted_since) VALUES(?, <받은 때>) ON CONFLICT(sha256) DO UPDATE SET wanted_since = excluded.wanted_since WHERE photos.received_at IS NULL AND NOT EXISTS (SELECT 1 FROM unit_photos up JOIN units u ON u.unit_id = up.unit_id WHERE up.sha256 = photos.sha256 AND u.state <> 'rejected')` — 아무도 기다리지 않던 옛 줄이면 기다리기 시작한 때를 지금으로 돌려요. 그래야 1B가 새 묶음의 사진을 바로 '사진 없어짐'으로 보이지 않아요)와 `unit_photos`, 폰마다 기록 `batch_registered`(누가 = 등록한 사람·세대 값·역할·표시 이름·기기, 어디 = 정한 위치). `content_hash`·영수증을 만들어 `first_result`에 적고 `Stored`.
   고유 색인에 걸리면(같은 순간의 같은 묶음·같은 번호) 500이 아니라 a·e의 답으로 바꿔요.
7. 답: `Stored`·`Existing` → 200, `Blocked` → 409 `batch_blocked`(글 `이미 재고에 있는 번호가 {n}개 있어요. 빼고 다시 등록해 주세요.`, `units[]`).

200의 본문(약속 2-5): `{"batch_id","state":"pending","unit_count","place":{"place_id","name"},"registered_by":<표시 이름>,"registered_label":<소속매장 이름>,"registered_at":<t>,"in_date":<t의 한국 날짜>,"flags":[…코드 순],"missing_photos":[…],"receipt":{"v":1,"batch_id","name","gen","role","display","registered_at","place_id","flags","content_hash","sig"}}`. `first_result`에는 `state`와 `missing_photos`를 뺀 나머지를 적어요.

- [ ] **Step 1: 시험 쓰기**
  - `receipt::tests::content_hash_known_vector`: 아래 본문(가짜 값)의 `content_hash`가 `296a1006606eab2c2f729d5efb5d2b11ee8079269044076108ae0822f68afc26`(정해진 JSON은 1,110글자, UTF-8로 1,122바이트예요). `units`의 순서를 바꿔도, 사진 순서를 바꿔도, 둘째 폰에서 `"photos":[]`를 빼도, 모르는 칸을 더해도 같아요. `note` 한 글자만 바꾸면 달라져요.

```json
{"batch_id":"0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11","supplier_id":4,"supplier_name":null,"receive_method":"parcel","tracking_no":"TEST-0001",
 "declared_count":2,"count_reason":null,"note":null,"place_id":null,"place_reason":null,"registered_at":1796360700000,"clock_offset_ms":-1200,"seen_place_id":3,
 "units":[{"brand":"samsung","number":"0000001","read":"auto","original_number":null,"raw":"SMA175AA00000018","format":"CODE_128","carrier":"SKT","defect":false,"note":null,
           "gtin":"8800000000015","gtin_doubt":false,"label_key":"SM-A175NZAA","code":"SMA175AA","code_one_colour":true,
           "app_model":{"model":"갤럭시 A17","colour":"그레이","capacity":"128GB"},
           "photos":[{"sha256":"<b를 64번>","kind":"marked"},{"sha256":"<a를 64번>","kind":"label"}]},
          {"brand":"apple","number":"TESTSN0001","read":"manual","carrier":"unknown","photos":[]}],
 "receipt":null}
```

  - `receipt::tests::sign_known_vector`: 열쇠 `[b'k'; 32]`, 칸 = (`batch_id` 위와 같음, `name: "김시험"`, `gen: "9c1f0a7b3e5d4c2a8f6e1d0b9a7c5e3f"`, `role: "staff"`, `display: "다산 김시험 · 창동"`, `registered_at: 1796360698800`, `place_id: 3`, `flags: []`, `content_hash` = 위의 값) → `86803d78ea9587456c5c1fe7875b2c4c16bfc3183e585fd51bab04dc35b5f5da`. `flags: ["no_attendance","phone_clock"]`이면 `1953c1e843d510c7cb66939179ea53d611b6109eabe89865725dd36db17c17f1`.
  - `t11_register.rs`(기본 세상. 따로 말이 없으면 `김시험`이 오늘 `창동`에 출근)
    - `register_ok_shape`: 200. 칸이 위 목록과 정확히 같고 `state: "pending"`, `place.name: "창동"`, `registered_by: "다산 김시험 · 창동"`, `registered_label: "다산 김시험"`, `in_date: "2026-12-04"`, `flags: []`, `missing_photos`가 보낸 사진들. `receipt.sig`가 DB의 영수증 열쇠로 다시 만든 값과 같고, `receipt.content_hash`가 `content_hash(본문)`과 같아요.
    - `same_batch_id_again_returns_first_result`: 같은 본문 → 같은 200(`receipt`가 글자 하나까지 같음). **다른 본문**(폰이 다름)·**다른 사람의 열쇠**·사람 없는 열쇠로 보내도 처음 결과예요. 폰과 기록 줄은 늘지 않아요.
    - `same_batch_id_twice_at_once_both_get_200`: `door.set_delay(Some("today"), None, 200ms)`로 두 요청이 2번을 함께 지나 `resolve` 안에서 만나게 해요. 두 스레드가 같은 묶음을 같이 보내기를 16번(번마다 새 `batch_id`) → 늘 둘 다 200이고 영수증이 같고 묶음 한 줄, 번마다 `door.count("today")`가 2씩 늘어요(둘 다 새 등록의 길로 갔어요. 6의 a가 막았어요).
    - `same_number_two_connections_one_wins`: 서로 다른 `batch_id`에 같은 번호를 넣어 두 스레드가 같이 보내기를 16번 → 늘 200 하나와 409 `batch_blocked` 하나, 그 번호의 살아 있는 줄은 하나(진짜 파일 DB, WAL).
    - `blocked_number_rejects_the_whole_batch`: 3대 가운데 1대가 재고에 있음 → 409, 글 `이미 재고에 있는 번호가 1개 있어요. 빼고 다시 등록해 주세요.`, `units[]`에 그 한 대(`where` 포함). `batches`·`units`·`photos`·`unit_photos`에 그 묶음의 줄이 하나도 없어요. 그 한 대를 빼고 **같은 `batch_id`**로 다시 → 200.
    - `blocked_other_model_at_register_is_observed_once`: 409이고 관찰 기록 한 줄(`data.via: "batches"`). 두 번 보내도 한 줄.
    - `bad_number_is_400_with_units`: 손입력 12자리 아이폰이 섞임 → 400 `bad_number`, `units[]`에 그 폰(`verdict: "invalid"`), 아무것도 안 들어가요.
    - `carrier_is_required`: `carrier: null` → 400 `bad_carrier` · `"알뜰"`(목록에 없음) → 400 · `"unknown"`·`"SKT"` → 200.
    - `registrant_comes_from_the_key_not_the_body`: 본문에 `name`·`registered_by`·`role` 칸을 끼워 넣어도 `batches.reg_name = "김시험"`, 기록의 `actor_name`·`actor_gen`이 열쇠의 것.
    - `who_may_register`: 사람 없는 열쇠 → 403 `need_person` · 묶음 열쇠로 다른 `batch_id` → 403 `forbidden` · 자기 `batch_id` → 200(등록한 사람 = 묶음 열쇠의 사람).
    - `payment_is_filled_from_supplier_default`: `batches.payment = '여신'`, `payment_own = 0`, 폰의 `payment`는 `NULL`·`cost`도 `NULL`. `supplier_name: "새거래처"`로 보내면 `supplier_id`·`payment`가 `NULL`이고 `supplier_name`이 그대로.
    - `unknown_or_unused_ids_are_400_with_field`: 없는 `supplier_id`·안 쓰는 거래처 → `field: "supplier_id"` · 개통실이 없는·안 쓰는 `place_id` → `field: "place_id"`.
    - `count_reason_needed_when_counts_differ`: `declared_count: 3`에 2대 → 400 `field: "count_reason"`. 사유를 적으면 200.
    - `office_registers_to_chosen_place_without_attendance`: `박시험`(출근 안 찍음) + `place_id` = `다산` → 200, `reg_role = 'office'`. `place_id` 없이 → 400.
    - `staff_must_be_working_and_mapped`: 출근 전 → 409 `not_working` · 짝 없는 매장 → 409 `place_unmapped`(`store` 칸).
    - `one_event_per_unit_with_who_and_where`: `batch_registered`가 폰 수만큼, `place_id` = 묶음의 위치, `actor_display` = 표시 이름.
    - `model_is_bound_from_table_keys`: 표에 있는 `gtin`의 폰은 `units.model_id`가 채워지고 없는 폰은 `NULL`.
    - `test_person_makes_a_test_batch`: `테스트`의 묶음 → `flags: ["test"]`, `batches.test = 1`, 폰 `test = 1`. 재고에 살아 있는 번호도 받고, 그 번호를 `김시험`이 등록해도 안 막혀요.
    - `odd_shapes_are_400_with_field_never_500`: 표로 — `tracking_no: 12`(숫자) · 201자 `note` · 줄바꿈 든 `supplier_name` · 501대 · `declared_count: 2.5` · `registered_at: "어제"` · `units: {}` · `receive_method: "post"` · `supplier_id`와 `supplier_name` 둘 다 · `units[0].photos[0].sha256: "xyz"` → 모두 400 `bad_request`이고 `field`가 그 칸. 그 뒤 `hello`가 200.
    - `json_over_1mb_is_413`: 1,048,577바이트 → 413 `too_large`(맞는 열쇠·버전과 함께. 클라이언트가 연결 오류 없이 답을 읽어요).
    - `big_batch_with_old_version_gets_403`: 900,000바이트의 `POST batches`를 버전 머리글 없이 → 클라이언트가 403 `app_too_old`를 읽어요(10번 되풀이). 열쇠 없이(버전은 맞게) → 401 `unauthorized`도 같아요.
    - `same_batch_after_restart_returns_first_result`: 등록 → `restart()` → 같은 본문 → 같은 영수증의 200.
    - `slow_door_does_not_hold_the_writer`: `set_delay(Some("today"), Some("이시험"), 1500ms)`. 스레드 A가 `이시험`으로 등록을 보내고 100ms 뒤 `김시험`의 등록(다른 묶음)이 500ms 안에 200. A도 끝내 200.
    - `ip_login_limit_does_not_block_register`: 그 주소가 로그인 잠금(Task 9의 21번 틀림)에 걸린 뒤에도 같은 주소의 `POST batches`·`POST check`는 200.
    - `register_is_503_in_write_stop`: `set_moving(true)` → 503 `moving`, 줄이 없어요.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t11_register` → FAIL(없는 이름).
- [ ] **Step 3: 구현** — 위대로. 5와 6 사이에 `await`가 있어도 6의 클로저 안에는 없어요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS, `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src inventory/server/tests/t11_register.rs` → `feat(server): 묶음 등록(전부 아니면 전무·같은 묶음 번호 다시·내용 해시와 영수증 서명)`

### Task 12: 상태 화살표(확인·반려·빼기·되돌리기의 상태와 기록)

**Files:**
- Create: `inventory/server/src/intake/arrows.rs`
- Modify: `inventory/server/src/intake/mod.rs`(모듈 선언)
- Test: `inventory/server/tests/t12_arrows.rs`

**Interfaces:**
- Consumes: Task 11 `POST batches`·`testkit::body`·`TestServer::work_today`(시험의 묶음은 진짜 등록으로 만들어요), Task 10 `numbers::find_live`, Task 3 `events::{append, Actor, BATCH_CONFIRMED, BATCH_REJECTED, UNIT_REMOVED, UNDONE}`·표 `batches`·`units`, Task 5 `TestServer::write`.
- Produces:
  - `intake::arrows`(설계 9-2. 1B가 권한·[확인] 조건·입고가를 본 **뒤에** 이것을 불러요. 여기는 상태와 기록만 맡아요):
    `pub enum Arrow { Confirm, RejectBatch, RemoveUnit, UndoConfirm, UndoRejectBatch, UndoRejectUnit }` ·
    `pub fn apply(tx: &Transaction, batch_id: &str, unit_id: Option<i64>, arrow: Arrow, actor: &Actor, reason: Option<&str>, now_ms: i64) -> Result<Vec<i64>, ApiError>`(바뀐 `unit_id`들) · `pub fn recompute_batch_state(tx: &Transaction, batch_id: &str) -> rusqlite::Result<&'static str>`.

    | 화살표 | 누구를 | 바뀜 | 기록(폰마다 하나) | 안 되면 |
    |---|---|---|---|---|
    | `Confirm` | 그 묶음의 `pending` 전부 | → `stock` | `batch_confirmed` | `pending`이 없으면 409 `bad_state` |
    | `RejectBatch` | 그 묶음의 `pending` 전부 | → `rejected`(`rejected_via = 'batch'`, 사유) | `batch_rejected` | `pending`이 없으면 409 `bad_state` |
    | `RemoveUnit`(`unit_id` 꼭) | 그 한 대 | `pending` → `rejected`(`'remove'`, 사유) | `unit_removed` | `pending`이 아니면 409 `bad_state` |
    | `UndoConfirm` | 그 묶음의 `stock` 전부 | → `pending` | `undone` | `stock`이 없으면 409 `bad_state` |
    | `UndoRejectBatch` | `rejected_via = 'batch'`인 `rejected` 전부 | → `pending` | `undone` | 없으면 409 `bad_state`. 그 번호가 다른 곳에 살아 있으면(`find_live`) 409 `number_alive`(`units[]`)이고 아무것도 안 바뀌어요 |
    | `UndoRejectUnit`(`unit_id` 꼭) | `rejected_via = 'remove'`인 그 한 대 | → `pending` | `undone` | 아니면 409 `bad_state`, 살아 있으면 409 `number_alive` |

    없는 묶음·폰은 404 `not_found`. 끝에 `recompute_batch_state`로 `batches.state`를 다시 맞춰요(`pending`이 하나라도 → `pending` · 없고 `stock`이 있으면 → `confirmed` · 모두 `rejected` → `rejected`). 그리고 `apply`가 묶음의 '가장 최근의 확인·반려'(약속 2-9의 `confirmed`·`rejected`)를 적어요. `by` = `actor.display`(없으면 `actor.name`, 그것도 없으면 `서버`): `Confirm` → `confirmed_by`·`confirmed_at = now` · 다시 맞춘 상태가 `rejected`가 되면(`RejectBatch`, 마지막 `pending`을 뺀 `RemoveUnit`) → `rejected_by`·`rejected_at = now`·`rejected_reason` = 받은 사유. 되돌리기 화살표는 묶음의 이 칸들을 건드리지 않고(가장 최근 값으로 남아요), 되돌린 폰의 `rejected_via`·`rejected_reason`·`rejected_at`을 `NULL`로 돌려요(약속 2-9의 `removed_reason`이 `null`이 되게). 시험 폰(`test = 1`)은 `number_alive`를 보지 않아요. `rejected_via = 'test'`인 폰은 되돌릴 수 없어요. 기록마다 `place_id`는 그 폰의 `place_id`, `reason`은 받은 사유예요(Task 16의 번호 찾기가 `place_name`·`reason`으로 보여 줘요).

- [ ] **Step 1: 시험 쓰기**(`tests/t12_arrows.rs`. 기본 세상, `김시험`이 오늘 `창동`에 출근. 화살표는 `ts.write(|tx| arrows::apply(…))`로 불러요. 하는 사람 = `박시험`의 `Actor`(`role: Office`, `display: "사무실(왕) 박시험"`))
  - `every_arrow_works`: 등록 → `Confirm`(폰 `stock`, 묶음 `confirmed`) → `UndoConfirm`(`pending`) → `RemoveUnit` 한 대(`rejected`, 묶음은 `pending`) → `UndoRejectUnit` → `RejectBatch`(모두 `rejected`, 묶음 `rejected`) → `UndoRejectBatch`(`pending`). 걸음마다 폰마다 기록이 하나씩 늘고 종류가 표와 같아요. 묶음 칸: `Confirm`(시계 `T1`) 뒤 `confirmed_by = "사무실(왕) 박시험"`·`confirmed_at = T1` · `RejectBatch`(시계 `T2`, 사유 `다른 매장 박스`) 뒤 `rejected_by = "사무실(왕) 박시험"`·`rejected_at = T2`·`rejected_reason = "다른 매장 박스"` · 되돌린 뒤에도 묶음의 네 칸은 그대로예요. 폰 칸: `RemoveUnit` 뒤 그 폰의 `rejected_via = 'remove'`·사유·때가 차 있고, `UndoRejectUnit`·`UndoRejectBatch` 뒤에는 되돌린 폰의 세 칸이 `NULL`이에요.
  - `refused_arrows`: 확인된 묶음에 `Confirm`·`RejectBatch` → 409 `bad_state` · 반려된 묶음에 `Confirm` → 409 · `stock` 폰에 `RemoveUnit` → 409 · `pending` 묶음에 `UndoConfirm` → 409 · 묶음 반려로 반려된 폰에 `UndoRejectUnit` → 409 · 없는 묶음 → 404. 그때마다 상태와 기록 수가 그대로예요.
  - `undo_reject_is_refused_when_number_is_alive_elsewhere`: 묶음 A를 반려 → 같은 번호를 묶음 B로 등록 → A의 `UndoRejectBatch` → 409 `number_alive`(`units[]`에 그 번호), A는 그대로.
  - `undo_reject_batch_leaves_removed_units`: 한 대를 [빼기]한 뒤 묶음을 반려하고 되돌리면 뺀 폰은 `rejected` 그대로.
  - `remove_last_pending_rejects_the_batch`: 한 대짜리 묶음에서 그 한 대를 `RemoveUnit`(사유 `박스 없음`) → 묶음 `rejected`, `rejected_by = "사무실(왕) 박시험"`, `rejected_at` = 그때, `rejected_reason = "박스 없음"`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t12_arrows` → FAIL(`arrows` 없음).
- [ ] **Step 3: 구현** — 위대로. 바꿀 폰을 먼저 모두 고르고 검사한 뒤(되돌리기의 `number_alive` 포함) 바꿔요. 그래서 409면 아무것도 안 바뀌어요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS, `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src inventory/server/tests/t12_arrows.rs` → `feat(server): 상태 화살표(확인·반려·빼기·되돌리기)와 묶음 상태·최근 확인·반려 칸`

### Task 13: 등록의 시각·위치·출근 규칙(약속 2-5의 표)

**Files:**
- Modify: `inventory/server/src/intake/place.rs`(순수 함수 둘 + `resolve`를 표 전체로), `inventory/server/src/intake/register.rs`(시각·표시 넘기기)
- Test: `inventory/server/tests/t13_time_place.rs`, `intake/place.rs` 안의 `#[cfg(test)] mod tests`

**Interfaces:**
- Consumes: Task 11 `resolve`의 자리·`Placed`·`BatchIn`, Task 7 `work::{fresh, stored, place_of_store}`, Task 9 `check_gen`, Task 8 `Key::register_until_at`, `limits::{LATE_MS, PHONE_AHEAD_MS, PHONE_BEHIND_MS, OFFSET_FLAG_MS}`.
- Produces:
  - `pub struct TimeOut { pub t: i64, pub late: bool, pub phone_clock: bool }` · `pub fn decide_time(phone_registered_at: i64, clock_offset_ms: i64, received_at: i64) -> TimeOut`
  - `pub enum Att { Working { store: Option<String>, place: Option<i64>, guess: bool }, NotWorking { home_store: Option<String>, home_place: Option<i64> }, Unknown }`(`Unknown` = 입구도 안 되고 남겨 둔 값도 없음)
  - `pub struct PlaceIn { pub role: Role, pub late: bool, pub body_place: Option<i64>, pub seen_place: Option<i64>, pub att: Att }`(`seen_place`는 아는·사용 중인 위치일 때만 `Some`) · `pub struct PlaceOut { pub place_id: i64, pub flags: Vec<&'static str> }` · `pub enum PlaceErr { NotWorking, Unmapped { store: String }, AttendanceDown }` · `pub fn decide_place(i: &PlaceIn) -> Result<PlaceOut, PlaceErr>`
  - `resolve`가 내는 `flags`는 `place_guess`·`place_changed`·`no_attendance`·`phone_clock`·`test` 가운데서, 글자 코드 순이에요.

**`decide_time`**: `t0 = phone_registered_at.saturating_add(clock_offset_ms)`(셈은 모두 `saturating_*`, 크기는 `unsigned_abs`. 아무리 큰 값도 panic 하지 않아요). `t0 > received_at + 5분`이거나 `t0 < received_at − 15일`이면 `t = received_at`·`phone_clock`. 아니면 `t = t0`. `|clock_offset_ms| > 5분`이면 `phone_clock`(시각은 고친 `t` 그대로). `late = received_at − t > 30분`. 경계(정확히 5분·15일·30분)는 넘지 않은 쪽이에요.

**`decide_place`**

| 역할·근무 | 본문에 `place_id` | 결과 |
|---|---|---|
| `Office` | 있음(없으면 Task 11의 400) | 그 위치, 표시 없음. 근무는 보지 않아요(`Unknown`이어도 받아요) |
| `Staff` · `Unknown` | 상관없음 | `AttendanceDown` |
| `Staff` · `Working`, 위치 있음 | 없거나 근무 위치와 같음 | 근무 위치. `guess`면 `place_guess` |
| 〃 | 근무 위치와 다름 | 그 위치 + `place_changed`(`place_guess`는 붙이지 않아요) |
| `Staff` · `Working`, 위치 없음(짝 없는 매장) | 있음 | 그 위치 + `place_changed` |
| 〃 | 없음, 늦은 묶음, `seen_place` 있음 | `seen_place` + `place_guess` |
| 〃 | 그 밖 | `Unmapped { store }` |
| `Staff` · `NotWorking`, 늦지 않음 | 상관없음 | `NotWorking` |
| `Staff` · `NotWorking`, 늦은 묶음 | 있음 | 그 위치 + `no_attendance` + `place_changed` |
| 〃 | 없음, `seen_place` 있음 | `seen_place` + `no_attendance` |
| 〃 | 없음, `seen_place` 없음, 소속의 위치 있음 | 소속의 위치 + `no_attendance` |
| 〃 | 그것도 없음 | `Unmapped { store: 소속 매장 }`(소속이 없으면 빈 글) |

**`resolve`(바꾼 뒤)**
1. `decide_time`. `batch` 열쇠이고 `t > key.register_until_at()`이면 401 `unauthorized`(글 `입고를 시작한 지 2시간이 지났어요. 다시 로그인해 주세요`). 입구에 묻기 전이에요.
2. 입구: 늦은 묶음이면 `work::fresh(name, Some(t))`, 아니면 `work::fresh(name, None)`.
   - 답이 오면 `check_gen`(세대 값이 다르거나 명단에 없으면 열쇠를 끊고 401). `test`는 이 답의 값.
   - `not_active` → 503 `not_active`.
   - 그 밖의 실패(연결 안 됨): `Staff`는 `work::stored(name, 늦었으면 t·아니면 받은 때)`가 **근무 중(`working`)인 줄**일 때만 그 값을 쓰고, 아니면 `Att::Unknown`(→ 503 `attendance_down`. '출근 전'이라고 남은 값으로 409를 내지 않아요. 그 뒤에 출근을 찍었을 수 있어서요). `Office`는 그대로 받아요. 이때 `test`는 열쇠의 값.
3. `Att`를 만들어요: 근무 중이면 `Working { store: work_store, place: place_of_store(work_store), guess }`, 아니면 `NotWorking { home_store, home_place: place_of_store(home_store) }`(소속이 `None`이면 `home_place`도 `None`). `seen_place`는 본문의 `seen_place_id`가 아는·사용 중인 위치일 때만(모르거나 안 쓰는 값은 없는 것으로 봐요. 400이 아니에요).
4. `decide_place` → `PlaceErr`는 409 `not_working` · 409 `place_unmapped`(`store` 칸, 글에 그 매장 이름. 매장 이름이 빈 글이면(출퇴근 앱에 소속도 찍은 매장도 없음) `store: null`이고 글은 `출퇴근 앱에 소속 매장이 없어요. 관리자에게 말해 주세요`. 약속 1-10 [정함]) · 503 `attendance_down`.
5. 표시 이름은 이 답(`Seen`)으로 만들어요(`work::display`). `in_date = kst_date(t)`, `batches.registered_at = t`, `phone_registered_at` = 본문 값 그대로, `received_at` = 받은 때.

- [ ] **Step 1: 시험 쓰기**
  - `place::tests::time_table`(`R = T0`): (폰 `R − 60_000`, 차이 0) → `t = R − 60_000`, 늦지 않음, 표시 없음 · 차이 `−1200` → `t`가 1200 작아요 · `t0 = R + 300_000` → 그대로 · `R + 300_001` → `t = R`, `phone_clock` · `t0 = R − 15일` → 그대로·늦음 · `R − 15일 − 1` → `t = R`, `phone_clock`, 늦지 않음 · 차이 `300_000` → 표시 없음 · `300_001`·`−300_001` → `phone_clock`이고 `t = t0` · `R − t = 1_800_000` → 늦지 않음 · `1_800_001` → 늦음 · 폰 `i64::MAX`, 차이 0 → `t = R`, `phone_clock` · 폰 `R`, 차이 `i64::MIN` → `t = R`, `phone_clock` · 폰 `i64::MAX`, 차이 `i64::MAX` → `t = R`, `phone_clock`(셋 다 panic 없이).
  - `place::tests::place_table`: 위 표의 열두 줄을 한 줄씩(결과의 위치와 `flags`가 정확히 같아요).
  - `t13_time_place.rs`
    - `offset_corrects_registered_at`: `registered_at: 1796360700000`, `clock_offset_ms: -1200`, 서버 시계 1796360703000 → 답의 `registered_at == 1796360698800`, `batches.phone_registered_at == 1796360700000`, `clock_offset_ms == -1200`.
    - `in_date_is_korea_date_of_t`: 서버 시계 1796396401000, `registered_at: 1796396399000` → `in_date: "2026-12-04"`(받은 때의 한국 날짜는 12-05).
    - `phone_clock_flag_cases`: 6분 앞선 폰 시각 → `registered_at` = 받은 때, `flags: ["phone_clock"]` · 16일 전 → 같아요 · 차이 6분 → `phone_clock`이고 시각은 고친 값.
    - `on_time_without_attendance_is_not_working`: 409 `not_working` → `work_today` 뒤 같은 `batch_id`로 다시 → 200.
    - `late_batch_asks_today_at_t`: `김시험`이 `2026-12-04`에만 `창동`에 출근. 서버 시계를 다음 날 10:00으로 → `registered_at = T0`인 묶음 → 200, `place.name: "창동"`, `flags: []`, 가짜 입구가 본 마지막 `today`의 `fields.at == T0`.
    - `late_batch_five_am_rule`: `2026-12-03`에 출근·퇴근 안 찍음, `t` = `2026-12-04 02:00`(1796317200000), 받은 때 = 같은 날 10:00 → 200(근무 위치). `t` = 05:00이면 출근 기록이 없는 것으로 다뤄요.
    - `late_without_attendance_is_accepted_with_flag`: 근무 기록 없음 + `seen_place_id` = `창동` → 200, 위치 `창동`, `flags: ["no_attendance"]`. `seen_place_id` 없이 → 소속의 위치(`다산`). `place_id` + 사유와 함께 → 그 위치, `flags: ["no_attendance","place_changed"]`.
    - `guess_flag_when_clock_in_store_is_empty`: `flags: ["place_guess"]`, 위치 = 소속의 위치.
    - `place_changed_needs_reason`: `place_id` = `다산`(근무는 `창동`) + 사유 → `flags: ["place_changed"]`, `batches.place_reason`이 그대로 · 사유 없이 → 400 `field: "place_reason"` · `place_id`가 근무 위치와 같으면 표시 없음.
    - `unmapped_store_paths`: 근무 매장 `신규점`(짝 없음) → 409 `place_unmapped`·`store: "신규점"` · `place_id` + 사유 → 200 `["place_changed"]` · 늦은 묶음 + `seen_place_id` → 200 `["place_guess"]` · 짝이 안 쓰는 위치를 가리켜도 짝 없는 것으로.
    - `unknown_seen_place_id_is_ignored`: 없는 번호·안 쓰는 위치의 `seen_place_id` → 400이 아니고 없는 값처럼(`batches.seen_place_id`는 `NULL`).
    - `garbage_today_at_register_uses_same_day_value`: `GET me`로 오늘 값(`창동` 근무)을 남긴 뒤 `set_op_mode("today", Raw({"ok":true,"now":T0,"people":[]}))` → 등록 200(위치 `창동`), 그 뒤 같은 열쇠로 `GET me`도 200(엉터리 답으로 열쇠를 끊지 않아요).
    - `huge_times_are_phone_clock_not_500`: `registered_at: 9223372036854775807` → 200, `flags: ["phone_clock"]`, 답의 `registered_at` = 받은 때 · 새 묶음에 `clock_offset_ms: -9223372036854775808` → 200, `flags: ["phone_clock"]`.
    - `door_down_uses_same_day_value`: `GET me`로 오늘 값을 남긴 뒤 `set_mode(NoAnswer)` → 등록 200(위치 = 남긴 값). 남긴 값이 없으면 503 `attendance_down`. 남긴 값이 '출근 전'이면 503 `attendance_down`(409가 아니에요). 한국 날짜가 바뀐 뒤에는 503.
    - `today_seen_survives_restart`: 값을 남김 → `restart()` → `NoAnswer` → 등록 200.
    - `office_is_accepted_when_door_is_down`.
    - `gen_change_at_register_cuts_the_key`: `set_pin` 뒤 등록 → 401 `unauthorized`, 그 뒤 `GET me`도 401, 묶음은 안 들어가요. `remove_person`도 같아요.
    - `door_not_active_at_register_is_503_and_enters_mode`.
    - `batch_key_two_hour_rule`: `t`는 받은 때보다 5분 넘게 늦을 수 없어서(넘으면 받은 때로 고쳐요) 서버 시계를 같이 올려요. 공용 폰에서 `T0`에 `이시험`으로 세 번 로그인해 묶음 X·Y·Z의 묶음 열쇠를 받고 `ts.work_today("이시험", "창동")`. ① 시계 `T0` 그대로 Z를 `registered_at = T0 + 3시간`으로 → 200, `flags: ["phone_clock"]`, 답의 `registered_at = T0`(받은 때로 고쳐져 2시간 안이에요). ② `ts.clock.set(T0 + 7_201_000)` → X를 `registered_at = T0 + 7_200_000`으로 → 200 · Y를 `registered_at = T0 + 7_200_001`로 → 401 `unauthorized`이고 글에 `2시간`, 그 앞뒤로 `door.count("today")`가 같아요. ③ `ts.clock.set(T0 + 5시간)`(늦게 도착) → Y를 그대로 다시 → 401.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t13_time_place` → FAIL(늦은 묶음·표시가 아직 없어요).
- [ ] **Step 3: 구현** — 위대로. Task 11의 시험은 그대로 통과해야 해요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS, `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src inventory/server/tests/t13_time_place.rs` → `feat(server): 등록 시각 고치기(폰 시계)·늦은 묶음·근무 위치와 표시(짐작·매장 바꿈·출근 기록 없음)`

### Task 14: 영수증 다시 받기와 DB 판 번호

**Files:**
- Modify: `inventory/server/src/intake/receipt.rs`(`verify`), `inventory/server/src/intake/register.rs`(영수증의 길, `trusted` 규칙), `inventory/server/src/testkit.rs`(`restored_copy`)
- Test: `inventory/server/tests/t14_receipt.rs`

**Interfaces:**
- Consumes: Task 11 `content_hash`·`sign`·`ReceiptFields`·`insert`·`NewBatch`·`Registrant`·`existing_reply`, Task 10 `judge`(`check_rules`)·`seed::batch`, Task 6 `rotate_epoch`, Task 1 `ids::{ct_eq, unhex}`.
- Produces:
  - `pub fn verify(key: &[u8; 32], body: &serde_json::Value) -> Option<ReceiptFields>` — 본문의 `receipt`가 객체이고 `v == 1`, `receipt.batch_id == body.batch_id`, `content_hash(body) == receipt.content_hash`, `sig`가 아홉 칸으로 다시 만든 값과 같을 때만(`ct_eq`). 하나라도 다르면 `None`(= 새 등록으로 다뤄요). 칸의 종류가 다르면(`flags`가 글 등) `None`.
  - `POST batches`의 3번(약속 2-5의 3): `existing_reply`가 없고 `verify`가 되면 — **어떤 열쇠든**(사람 없는 열쇠, 다른 묶음의 묶음 열쇠도) 받아요. 입구에 묻지 않고 Task 13의 규칙(5분·15일·30분·2시간)도 보지 않아요. `parse_batch`(모양)는 그대로 봐요. `insert`에 `trusted: true`로 넘겨요: 등록한 사람 = 영수증의 `name`·`gen`·`role`·`display`(`label`은 `display`에서 처음 나오는 `" · "` 앞까지), `device_id`는 `None`, `t` = 영수증의 `registered_at`, 위치 = 영수증의 `place_id`, `flags` = 영수증의 것(`test`가 있으면 시험 묶음), `received_at` = 지금. 답의 `receipt`는 받은 것 그대로예요.
  - `trusted`일 때 `insert`의 b~d: 모르는 `supplier_id` → 거래처 없이(`supplier_id = NULL`, 결제 `NULL`) 넣어요. 안 쓰는 거래처·위치는 그대로 받아요. 영수증의 `place_id`가 **없는 위치**면 400 `bad_request`(`field: "place_id"`). 번호 규칙과 통신사 목록은 다시 보지 않아요. **막힌 번호(e)는 다시 봐요**(409 `batch_blocked`): 폰마다 `judge(conn, u, n.test, false)`이고 `n.test` = 영수증의 `flags`에 `test`가 있는지예요(시험 묶음의 영수증은 살아 있는 번호에 막히지 않아요. 설계 9-2). `check_rules`가 거짓이라 오늘 규칙에 안 맞는 번호도 `find_live`까지 가서, 살아 있으면 409예요(500이 아니에요).
  - `testkit`: `TestServer::restored_copy(&self) -> TestServer` — 새 임시 폴더의 새 서버에 이 서버의 `settings`(영수증 열쇠 포함. `epoch`만 새 값)·`places`·`place_alias`·`suppliers`를 **같은 번호로** 옮겨 넣어요. 묶음·폰·기기·열쇠는 없어요(옛 백업으로 되살린 DB를 흉내 내요). 가짜 입구와 시계는 같이 써요.

- [ ] **Step 1: 시험 쓰기**(`tests/t14_receipt.rs`. '되살린 서버' = `restored_copy()`. 그 서버에서는 새로 로그인해 열쇠를 받아요)
  - `existing_batch_gives_the_same_result_to_any_key`: 있던 묶음에 영수증을 붙여 다른 사람의 열쇠로 → 처음과 같은 200.
  - `restored_db_takes_the_receipt_as_first_registered`: 원래 서버에서 `김시험`이 등록(위치 `창동`, 받은 영수증 보관) → 되살린 서버에 `이시험`의 열쇠로 본문 + `receipt` → 200. `registered_by`·`registered_at`·`place`·`flags`·`receipt`가 처음과 같고, `batches.reg_name = "김시험"`, 기록의 `actor_name = "김시험"`, 보내는 동안 가짜 입구의 `today`가 안 불려요. 사람 없는 열쇠로 보내도 같아요.
  - `receipt_ignores_time_rules`: 영수증의 `registered_at`이 20일 전이어도 그대로 들어가요(`phone_clock` 없음).
  - `one_changed_field_makes_it_a_new_registration`: 본문의 `note`를 바꿈(해시가 달라짐) → 보낸 사람(`이시험`, 오늘 `창동` 근무)의 새 등록으로 들어가요(`reg_name = "이시험"`, 영수증이 새것). 사람 없는 열쇠로 보내면 403 `need_person`. 영수증의 `display`·`place_id`·`flags` 가운데 하나만 바꿔도, `sig`의 한 글자만 바꿔도, `v: 2`여도 같아요.
  - `receipt_skips_number_and_carrier_rules_but_not_blocked`: 되살린 서버의 `carriers`에서 `SKT`를 뺌 → 그 통신사의 묶음이 영수증으로 200(`units.carrier = "SKT"`). 그사이 같은 번호를 다른 묶음으로 넣어 두면 409 `batch_blocked`(`units[]`에 그 번호).
  - `receipt_with_unused_supplier_and_place_is_accepted`: 되살린 서버에서 그 거래처와 위치를 안 쓰는 것으로 바꿔도 200.
  - `receipt_with_unknown_supplier_goes_in_without_supplier`: 되살린 서버에 그 `supplier_id`가 없음 → 200, `batches.supplier_id IS NULL`·`payment IS NULL`. 다른 거래처 줄에 붙지 않아요.
  - `receipt_with_unknown_place_is_400_field_place_id`: 그 `place_id`가 없음 → 400 `bad_request`·`field: "place_id"`, 줄이 없어요.
  - `receipt_unknown_seen_place_is_ignored`.
  - `test_batch_receipt_stays_test`: `flags`에 `test`가 든 영수증 → `batches.test = 1`, 폰 `test = 1`. 되살린 서버에 그 번호가 이미 살아 있어도(`seed::batch`) 200이고 살아 있는 줄은 그대로예요. 같은 번호로 `test`가 없는 영수증(다른 묶음)은 409 `batch_blocked`.
  - `receipt_rechecks_live_numbers_even_if_rules_now_reject_it`: 되살린 서버에 `apple`/`TESTSN000012`(오늘 규칙으로는 손입력이 안 되는 12자리)를 `seed::batch`로 살려 둬요. 그 번호를 손입력으로 든 본문에 되살린 서버의 `receipt_key`로 `receipt::sign`한 영수증을 붙여 보내면 409 `batch_blocked`이고 `units[]`에 그 번호(500도 200도 아니에요).
  - `epoch_header_follows_settings`: 모든 답의 `X-Gp-Epoch`이 `hello`의 `epoch`과 같아요. `ts.run(rotate_epoch(&ts.state))` 뒤 둘 다 새 값. 앱 열쇠는 그대로 돼요(`GET me` 200). 되살린 서버의 `epoch`은 원래 서버와 달라요.
  - `verify_unit_cases`: `verify`가 맞는 영수증에 `Some`, `receipt: null`·`receipt: "x"`·`flags: "a"`·`sig` 63자에 `None`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t14_receipt` → FAIL.
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS, `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src inventory/server/tests/t14_receipt.rs` → `feat(server): 서명이 맞는 영수증은 처음 등록한 사람·시각 그대로 다시 받기(되살린 DB)`

### Task 15: 사진 — 묶음의 사진 목록, 사진 받기, 켤 때 맞춰 보기

**Files:**
- Create: `inventory/server/src/photos.rs`
- Modify: `inventory/server/src/api_v1.rs`(주소 둘), `inventory/server/src/lib.rs`(모듈 선언, `build_state`에서 `photos::reconcile`), `inventory/server/src/testkit.rs`(`seed::jpeg`)
- Test: `inventory/server/tests/t15_photos.rs`

**Interfaces:**
- Consumes: Task 1 `ServerConfig::{photos_dir, photos_tmp_dir}`·`Disk`·`FakeDisk`·`ids::{sha256_hex, is_sha256_hex, is_uuid_v4, new_hex32}`·`limits::{PHOTO_MAX, DISK_MIN}`·`kst_date`, Task 3 표 `photos`·`unit_photos`·`units`·`batches`·`local_kv`·`Db`, Task 4 `DoorClient::alert`, Task 9 `spawn_alert`·`TestServer::settle_alerts`, Task 5 `Out`·`ApiResult`·`Routes`·`drain`·`StartError`·`TestServer`(`disk`, `Http::put_bytes`), Task 6 `Gate`, Task 8 `Key`, Task 11 `register::{missing_photos, existing_reply}`(사진 줄은 등록이 `received_at = NULL`, `wanted_since = 받은 때`로 넣어요), Task 12 `arrows::apply`.
- Produces(1B의 `/pc/photos`와 사진 상태 `stored`·`waiting`·`lost`, 계획 3의 사진 백업·되살리기가 써요):
  - `pub fn path_of(cfg: &ServerConfig, sha256: &str) -> PathBuf` — `<data>/photos/<sha256 앞 2자>/<sha256>.jpg`(사진 폴더 나누기는 여기서 정했어요. 임시 폴더 `photos/tmp`와 겹치지 않아요).
  - `pub fn stored(cfg: &ServerConfig, conn: &Connection, sha256: &str) -> rusqlite::Result<bool>` — `photos.received_at IS NOT NULL`이고 `path_of`의 파일이 있고 그 크기가 `photos.size`와 같을 때 참.
  - `pub fn wanted(conn: &Connection, sha256: &str) -> rusqlite::Result<bool>` — 그 사진을 가진(`unit_photos.deleted = 0`) 폰 가운데 `state != 'rejected'`인 폰이 하나라도 있으면 참. `register::missing_photos`와 같은 기준이에요.
  - `pub enum Action { Send, Later, Skip }`(`as_str()` = `send`·`later`·`skip`) · `pub const DISK_RETRY_S: u64 = 600;`
  - `pub fn disk_low(st: &St) -> bool` — `st.disk.free_bytes(&st.cfg.photos_dir())`가 `Some(n)`이고 `n < DISK_MIN`(2,147,483,648)일 때만 참(못 읽으면 모자라지 않은 것으로 봐요).
  - `pub fn reconcile(cfg: &ServerConfig, db: &Db, now_ms: i64) -> Result<usize, ApiError>` — 켤 때 한 번(`build_state`가 DB를 연 뒤, 듣기 전에. 계획 3의 되살리기 뒤에도 불러요): ① `photos_tmp_dir` 안의 파일을 모두 지워요(없으면 만들어요) ② `received_at IS NOT NULL`인데 `stored`가 거짓인 줄을 한 쓰기 트랜잭션에서 `size = NULL, received_at = NULL, wanted_since = now_ms`로 돌려요. 돌린 줄 수를 돌려줘요. 폰이 아직 그 사진을 갖고 있으면 목록(`send`)을 보고 다시 보내요(설계 5-5).
  - 주소: `GET /batches/{batch_id}/photos` · `PUT /photos/{sha256}`. 둘 다 첫 인자 `Gate`, 그다음 `Key`. 열쇠의 범위는 가리지 않아요(사람 없는 열쇠·다른 묶음의 묶음 열쇠도 돼요, 약속 2-1의 표).
  - `testkit::seed::jpeg(tag: &str, len: usize) -> Vec<u8>` — `FF D8 FF E0`으로 시작하고 나머지를 `tag`의 바이트로 되풀이해 채운 `len`바이트(태그가 다르면 SHA-256이 달라요).

**`GET batches/{batch_id}/photos`**(약속 2-6): `batch_id`가 UUID v4가 아니면 400 `bad_request`(`field: "batch_id"`), 없는 묶음은 404 `not_found`(앱은 이것을 '되살린 DB'로 읽어요). 답 `{"state": <batches.state>, "photos": [{"sha256", "action"} …]}` — 그 묶음 폰들이 가진 사진을 겹치지 않게 (`unit_id`, `sha256`) 순으로. `action`: `stored`면 `skip` · 이 묶음에서 그 사진을 가진 폰이 모두 `rejected`면 `skip` · `disk_low`면 `later`이고 그 줄에만 `retry_after_s: 600` · 그 밖은 `send`.

**`PUT photos/{sha256}`의 순서**(약속 2-6). 약속 2-6·0-6이 '본문을 저장·검사하지 않고' 답한다는 곳(1~4)과 5의 413처럼 본문을 다 받기 전에 답이 정해지면, 남은 본문을 `drain(body, DRAIN_MAX)`으로 읽어 버린 **뒤에** 답해요(약속 0-5, Global Constraints). 읽지 않고 답하면 큰 사진(약 1MB 이상)을 보내던 앱이 답 대신 연결 오류를 받아 그 사진을 끝없이 다시 보내요.
1. `Result<Gate, ApiError>`(버전 → 쓰기 멈춤) → `Result<Key, ApiError>`(401) → 주소 자리 값은 `Result<Path<String>, PathRejection>`으로 받아(그냥 `Path<String>`이면 `%FF` 같은 깨진 퍼센트 글자를 axum이 처리기 앞에서 거절해 본문을 버리지 못해요) `Err`이거나 이름이 `is_sha256_hex`가 아니면 400(`field: "sha256"`). 거절이면 `drain` 뒤에 답해요. `GET batches/{batch_id}/photos`도 같은 식으로 `Result<Path<String>, PathRejection>`을 받아 `Err`면 400(`field: "batch_id"`)이에요.
2. `stored`면 `drain` 뒤 200 `{"stored":true}`(응답을 못 받고 다시 보낸 사진).
3. `wanted`가 거짓이면 `drain` 뒤 409 `photo_not_wanted`.
4. `disk_low`면 `drain` 뒤 503 `disk_low`(`retry_after_s: 600`). 이때 `local_kv`의 `alert_disk_low_date`가 오늘(한국 날짜)이 아니면 오늘로 적고 알림 `disk_low`(`n` = 남은 바이트 ÷ 1,048,576의 몫, 99,999까지)를 `auth::lockout::spawn_alert`로 보내요(실패는 로그만). 하루 한 번이에요(입구의 상한도 1, 약속 1-12).
5. `Content-Length`는 보지 않아요(약속 0-5. 없는 본문(`Transfer-Encoding: chunked`)도 같은 길이에요). `photos_tmp_dir`에 `<new_hex32()>.part`를 만들고 본문(`axum::body::Body`)을 `http_body_util::BodyExt::frame()`으로 한 조각씩 받아 쓰면서 바이트를 세요. 합이 `PHOTO_MAX`(8,388,608)를 넘는 순간 쓰기를 멈추고 임시 파일을 지운 뒤, 남은 본문을 `drain` 하고 413 `too_large`. 조각을 못 읽으면(연결 끊김) 400 `bad_request`.
6. 다 받으면 첫 세 바이트가 `FF D8 FF`이고 받은 바이트의 SHA-256이 이름과 같아야 해요(아니면 400 `photo_bad`). `sync_all` → 파일 닫기 → `path_of`로 이름 바꾸기(폴더가 없으면 만들고, 남아 있던 같은 이름 파일은 덮어요) → 짧은 쓰기 트랜잭션 `UPDATE photos SET size = <바이트 수>, received_at = <now>` → 200 `{"stored":true}`.
- 임시 파일은 가드 `struct TempPhoto { path: PathBuf, file: Option<File> }`가 맡아요: `Drop`에서 파일을 **먼저 닫고** 지워요(윈도우는 열린 파일을 못 지워요). 이름을 바꾼 뒤에만 가드를 풀어요. 그래서 400·413·panic·연결 끊김(처리 중인 future가 버려져도) 어느 쪽이든 임시 파일이 남지 않고 DB는 '기다리는 중' 그대로예요.
- `Content-Type`은 보지 않아요(JPEG인지는 파일 머리로 봐요). 사진 바이트·열쇠는 로그에 쓰지 않아요(`http` 줄의 경로에 사진 이름은 남아도 돼요).

- [ ] **Step 1: 시험 쓰기**(`tests/t15_photos.rs`. 기본 세상, `ts.work_today("김시험", "창동")`. 둘째 묶음부터는 `batch_id`와 번호를 새로 써요. 사진 A·B·C = `seed::jpeg("A", 3000)`·`seed::jpeg("B", 3000)`·`seed::jpeg("C", 100_000)`, 이름은 각자의 `sha256_hex`. 등록 본문은 `testkit::body`로 만들고 폰의 `photos`에 `{"sha256": …, "kind": "label"}`을 넣어요)
  - `register_then_list_then_put`: A·B를 가진 묶음 등록 → `missing_photos == [A, B]`(폰 순). 목록 → `state: "pending"`, 둘 다 `send`이고 줄의 칸은 정확히 `sha256`·`action`. `PUT A` → 200 `{"stored":true}`, `path_of(A)` 파일의 바이트가 보낸 것과 같고, `photos.size = 3000`, `received_at = T0`. 목록의 A는 `skip`, 같은 `batch_id`·같은 본문으로 다시 보내면 `missing_photos == [B]`.
  - `stored_photo_again_is_200_without_reading_body`: A를 받은 뒤 빈 본문으로, 또 엉뚱한 바이트로 `PUT A` → 둘 다 200 `{"stored":true}`이고 파일 바이트는 그대로예요. 4,000,000바이트의 엉뚱한 본문으로 `PUT A`를 10번 이어서 → 10번 모두 클라이언트가 연결 오류 없이 200 `{"stored":true}`를 읽어요.
  - `unwanted_is_409_before_body_checks`: 어느 묶음에도 없는 이름(64자 16진수)에 JPEG가 아닌 본문 → 409 `photo_not_wanted`(400이 아니에요). `photos`에 그 줄이 생기지 않아요. 4,000,000바이트 본문으로 10번 → 10번 모두 409를 읽어요.
  - `photo_bad_cases`: 이름은 A인데 본문이 B → 400 `photo_bad` · 머리가 `FF D8 FF`가 아닌 3,000바이트(그 바이트의 SHA-256을 사진 이름으로 등록해 둬요) → 400 `photo_bad`. 두 번 다 사진 폴더에 그 파일이 없고 `received_at IS NULL`, 목록은 여전히 `send`, `photos_tmp_dir`가 비어 있어요.
  - `size_limit_counts_bytes`: 정확히 8,388,608바이트의 사진 → 200 · 8,388,609바이트의 사진 → 413 `too_large`(10번 되풀이해도 늘 413을 읽어요), 그 파일이 없고 `photos_tmp_dir`가 비어 있어요.
  - `chunked_body_is_counted_too`: `std::net::TcpStream`으로 기다리는 사진 이름에 `PUT /api/v1/photos/<이름> HTTP/1.1`을 `Host`·`X-Gp-App-Version: 0.1.0`·`Authorization: Bearer <열쇠>`·`Transfer-Encoding: chunked` 머리글(`Content-Length` 없이)과 64KB 조각들로 모두 8,388,609바이트 보내요 → 답이 413 `too_large`, `photos_tmp_dir`가 비어 있고 `received_at IS NULL`이에요.
  - `half_upload_leaves_nothing_and_retry_is_stored`(Review Focus 4): C를 가진 묶음을 등록하고, `std::net::TcpStream`으로 `PUT /api/v1/photos/<C> HTTP/1.1`에 `Host`·`X-Gp-App-Version: 0.1.0`·`Authorization: Bearer <열쇠>`·`Content-Length: 100000` 머리글과 본문 앞 50,000바이트만 보내요 → `photos_tmp_dir`에 파일이 하나 생길 때까지 기다려요(2초까지. 받으면서 임시 파일에 쓴다는 것도 같이 봐요) → 연결을 닫아요 → 3초 안에 `photos_tmp_dir`가 비고, `path_of(C)`가 없고, `photos.received_at IS NULL`이고, 목록의 C는 `send`예요. 이어서 C 전체를 보통으로 `PUT` → 200, 파일 바이트가 C와 같아요.
  - `disk_low_says_later_and_503`: A·B를 가진 묶음에서 A만 받은 뒤 `ts.disk.set(DISK_MIN - 1)` → 목록의 B는 `later`·`retry_after_s: 600`(A는 `skip`이고 `retry_after_s` 칸이 없어요). `PUT B` → 503 `disk_low`·`retry_after_s: 600`, `ts.settle_alerts()` 뒤 가짜 입구의 `alerts()`에 (`"disk_low"`, `None`, `Some(2047)`) 하나. 한 번 더 `PUT B` → `settle_alerts()` 뒤에도 알림은 그대로 하나. 이미 받은 A의 `PUT`은 200. `ts.disk.set(DISK_MIN)` → `PUT B` 200.
  - `rejected_batch_photos_are_skipped`: B를 가진 묶음을 `arrows::apply(RejectBatch)` → 목록이 모두 `skip`, `PUT B` → 409 `photo_not_wanted`. 시계를 `+60_000` 하고 같은 B를 가진 다른 묶음이 들어오면 B의 `wanted_since` = 그 묶음을 받은 때(`T0 + 60_000`)이고, 그 묶음의 목록은 `send`이고 `PUT B`가 200.
  - `one_photo_for_many_units`: 한 묶음의 두 폰과 다른 묶음의 한 폰이 A를 가짐 → `photos`에 A 줄 하나, `unit_photos` 셋. `PUT A` 한 번으로 두 묶음의 목록이 모두 `skip`.
  - `startup_reconcile`: A를 받은 뒤 `std::fs::remove_file(path_of(A))`, `photos_tmp_dir`에 `junk.part`를 만들고, 시계를 `+60_000` → `restart()` → A의 `received_at IS NULL`·`size IS NULL`·`wanted_since = T0 + 60_000`, `photos_tmp_dir`가 비었고, 목록의 A는 `send`, 같은 `batch_id`로 다시 보낸 등록 답의 `missing_photos`에 A가 있어요. `PUT A` → 200. 받아 둔 채 파일이 멀쩡한 B는 그대로 받은 상태예요.
  - `photo_routes_keys_and_ids`: 열쇠 없음 → 401 `unauthorized` · 공용 폰의 사람 없는 열쇠와 다른 묶음의 묶음 열쇠 → 목록 200·`PUT` 200 · `GET /api/v1/batches/<없는 UUID v4>/photos` → 404 `not_found` · `GET /api/v1/batches/abc/photos` → 400 `field: "batch_id"` · `PUT /api/v1/photos/XYZ` → 400 `field: "sha256"` · `GET /api/v1/batches/%FF/photos` → 400 `bad_request`(`field: "batch_id"`) · `PUT /api/v1/photos/%FF`를 4,000,000바이트 본문과 함께 → 클라이언트가 연결 오류 없이 400 `bad_request`(`field: "sha256"`)를 읽어요. 둘 다 JSON(axum 추출기의 글자 답이 아니에요)이고 `X-Gp-*` 머리글이 있어요.
  - `photos_in_write_stop`: `set_moving(true)` → `PUT` 503 `moving`, 목록은 200.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t15_photos` → FAIL(`photos` 모듈 없음).
- [ ] **Step 3: 구현** — 위대로. `build_state`는 DB를 연 바로 뒤 `photos::reconcile(&cfg, &db, clock.now_ms())`을 부르고 실패하면 `StartError::Io`로 끝내요(`reconcile`의 쓰기는 `db.write_sync`예요. `build_state`가 런타임 밖이라서요). 조각 쓰기는 `std::fs::File::write_all`로 바로 해도 돼요(조각이 작고 전체가 8MB까지예요). 사진 폴더 이름 바꾸기는 `std::fs::rename`이에요(윈도우에서도 있던 파일을 덮어요).
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS, `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src inventory/server/tests/t15_photos.rs` → `feat(server): 사진 목록·받기(기다리는 사진만·8MB·JPEG·SHA-256·임시 파일 → 이름 바꾸기·디스크 모자람)와 켤 때 맞춰 보기`

### Task 16: 번호 찾기 `lookup`, 최근 입고 `batches/recent`, 시험 묶음 6시간 뒤 반려

**Files:**
- Create: `inventory/server/src/lookup.rs`
- Modify: `inventory/server/src/events.rs`(`app_events`), `inventory/server/src/intake/arrows.rs`(`reject_test_batch`), `inventory/server/src/jobs.rs`(`sweep_test_batches`, `start`에 돌기 하나), `inventory/server/src/api_v1.rs`(주소 둘), `inventory/server/src/lib.rs`(모듈 선언)
- Test: `inventory/server/tests/t16_lookup.rs`

**Interfaces:**
- Consumes: Task 10 `numbers::normalize_query`·`models::by_id`·`ModelHit::to_app_json`, Task 7 `work::{current, view, place_of_store, place_name, Source}`, Task 8 `Key::person`·`key::role_of`, Task 12 `arrows::{apply, recompute_batch_state, Arrow}`(기록의 `place_id`·`reason`), Task 3 `events::{append, Actor, Role, APP_KINDS, BATCH_REJECTED}`·표, Task 6 `Gate`·`jobs::start`, Task 1 `limits::{RECENT_MS, TEST_BATCH_MS}`·`Timing::test_sweep_every`.
- Produces:
  - `events::app_events(conn: &Connection, unit_id: i64) -> rusqlite::Result<Vec<serde_json::Value>>` — 그 폰의 기록 가운데 `APP_KINDS` 다섯 종류만, 최근 것부터(`at DESC, event_id DESC`). 한 줄은 정확히 `{at, kind, actor, place_name, reason}`: `actor` = `actor_display`(없으면 `actor_name`, 그것도 없으면 `"서버"`), `place_name` = 기록의 `place_id`인 위치의 이름(없으면 `null`). `data` 칸은 읽지 않아요(약속 1-8의 '앱에 가는 기록'). 1B의 PC 번호 찾기는 모든 기록을 따로 읽어요.
  - `intake::arrows::reject_test_batch(tx: &Transaction, batch_id: &str, now_ms: i64) -> Result<Vec<i64>, ApiError>` — 시험 묶음(`batches.test = 1`)의 `pending`·`stock` 폰을 모두 `rejected`(`rejected_via = 'test'`, `rejected_reason = '시험'`, `rejected_at = now`)로 바꾸고, 폰마다 기록 `batch_rejected`(`Actor::system()`, 사유 `시험`, `place_id` = 그 폰의 위치), 끝에 `recompute_batch_state`. 묶음이 `rejected`가 되면 `rejected_by = '서버'`, `rejected_at = now`, `rejected_reason = '시험'`(Task 12의 '최근 반려' 칸). 시험 묶음이 아니면 409 `bad_state`. 바꾼 `unit_id`들을 돌려줘요(설계 9-2: 확인까지 해 본 시험 폰도 같이).
  - `jobs::sweep_test_batches(st: &St) -> Result<usize, ApiError>` — 쓰기 멈춤(`mode.write_stop()`이 `Some`)이면 아무것도 안 하고 `Ok(0)`. 아니면 쓰기 트랜잭션 하나에서 `test = 1`이고 `received_at + TEST_BATCH_MS <= now`(6시간, 서버가 받은 때부터)이며 `pending`·`stock` 폰이 남은 묶음마다 `reject_test_batch`. 바꾼 폰 수를 돌려줘요. `jobs::start`가 문이 열린 뒤 `test_sweep_every`(5분)마다 불러요(실패는 로그만).
  - 주소: `GET /lookup`(물음값 `n`) · `GET /batches/recent`. 둘 다 첫 인자 `Gate`, 그다음 `Key`.

**`GET lookup?n=`**(약속 2-6, 설계 8): 열쇠는 무엇이든 돼요(사람 없는 열쇠·묶음 열쇠, 출근 전에도. 입구를 부르지 않아요). `n`을 `normalize_query`(빈칸·하이픈 빼고 대문자) → 비었거나 40자를 넘거나 `n`이 없으면 400 `bad_request`(`field: "n"`). 같은 `number`의 폰을 브랜드·상태·시험 여부와 상관없이 모두, 그 묶음의 `registered_at`이 늦은 것부터(같으면 `unit_id`가 큰 것부터). 답 `{"query": <맞춘 글>, "units": [...]}`(없으면 빈 목록). 한 줄은 정확히 `{brand, number, state, place_name, defect, carrier, model, in_date, supplier_name, events}`이고 시험 폰에만 `"test": true`를 더해요(보통 폰에는 칸이 없어요). `model` = `models::by_id(units.model_id)`의 `to_app_json()` 또는 `null` · `place_name` = 폰의 지금 위치 · `in_date` = 묶음의 것 · `supplier_name` = 거래처가 있으면 `suppliers.name`, 없으면 묶음에 적은 `supplier_name`(둘 다 없으면 `null`) · `events` = `app_events`. 이 줄은 `lookup.rs`의 앱 전용 구조체로만 만들어요(입고가·결제·사진·묶음 번호를 넣을 자리가 없어요).

**`GET batches/recent`**(약속 2-6, 설계 5-6): `key.person()`(사람 없는 열쇠는 403 `need_person`. 묶음 열쇠는 그 사람으로). 누구의 목록인지는 이렇게 정해요.
- `role_of`가 `Office` → 내가 등록한 묶음(`reg_name` = 내 이름, 위치와 상관없이), `place: null`.
- `Staff` → `work::current` → `view`. 근무 중이면 근무 매장, 아니면(출근 전이거나 `Source::None`) 소속 매장을 `place_of_store`로 위치로 바꿔요. 위치가 있으면 그 위치의 묶음(누가 등록했든), `place: {"place_id", "name"}`. 위치가 없으면(짝 없는 매장) `Office`처럼 내가 등록한 묶음과 `place: null`. `me`와 달리 여기서는 세대 값으로 열쇠를 끊지 않아요.
- 둘 다 `batches.registered_at >= now − RECENT_MS`(14일. 경계는 들어가요)인 것만, `registered_at`이 늦은 것부터. 시험 묶음도 넣어요.

답 `{"place": …, "batches": [...]}`. 한 줄은 정확히 `{batch_id, registered_at, registered_by, supplier_name, unit_count, state, reason}`이고 시험 묶음에만 `"test": true`. `registered_by` = `reg_display`, `supplier_name`은 `lookup`과 같은 규칙, `reason` = 상태가 `rejected`이면 `rejected_reason`, 아니면 `null`.

- [ ] **Step 1: 시험 쓰기**(`tests/t16_lookup.rs`. 기본 세상. 등록은 진짜 `POST batches`로 하고(직원은 먼저 `ts.work_today`, 나중 묶음은 본문의 `registered_at`을 그때의 서버 시계로 바꿔 넣어요), 확인·반려는 `ts.write(|tx| arrows::apply(…))`로 해요. 확인하는 사람 = `박시험`의 `Actor`(`role: Office`, `display: "사무실(왕) 박시험"`))
  - `lookup_shape_and_app_events`: `seed::model` A와 그 `gtin` → `김시험`이 `창동` 근무 중 `0000001`(그 `gtin`)을 등록 → `Confirm` → `GET lookup?n=0000001` → 줄 하나, 칸이 위 목록과 정확히 같고 `state: "stock"`, `place_name: "창동"`, `model`의 칸이 정확히 넷, `supplier_name: "시험거래처"`, `in_date: "2026-12-04"`, `carrier: "SKT"`, `defect: false`. `events` = `[{kind: "batch_confirmed", actor: "사무실(왕) 박시험", place_name: "창동", reason: null, at: …}, {kind: "batch_registered", actor: "다산 김시험 · 창동", place_name: "창동", reason: null, at: T0}]`이고 줄마다 칸이 정확히 다섯이에요.
  - `lookup_shows_only_app_kinds`: 그 폰에 `events::append`로 `cost_set`(`data` = `{"before":null,"after":7777777,"auto":false}`)·`payment_set`·`unit_edited`·`obs_same_number_other_model` 기록을 더해도 `events`는 그대로 둘이고, 답의 바이트에 `7777777`·`before`·`after`가 없어요.
  - `lookup_normalizes_query`: `n=testsn-0001`과 `n=%20TESTSN%200001%20` → 둘 다 `query: "TESTSN0001"`이고 그 폰이 나와요. `n=`·`n=---`·41자·`n` 없음 → 400 `field: "n"`.
  - `lookup_lists_every_life_newest_first`: 묶음 A를 `RejectBatch`(사유 `다른 매장 박스`) → 같은 번호를 묶음 B로 등록(시계 `+60_000`, `registered_at = T0 + 60_000`) → 두 줄이고 B(`pending`)가 먼저, A는 `rejected`이며 A의 `events` 맨 앞이 `{kind: "batch_rejected", reason: "다른 매장 박스"}`.
  - `lookup_marks_test_units_and_typed_supplier`: `테스트`가 등록한 폰 → 그 줄에 `test: true` · 보통 폰의 줄에는 `test` 칸이 없어요 · `supplier_name: "새거래처"`로 등록한 묶음의 폰 → `supplier_name: "새거래처"`.
  - `lookup_any_key_any_time`: 공용 폰의 사람 없는 열쇠 200 · 묶음 열쇠 200 · 출근 전 `김시험` 200 · 열쇠 없음 401 · 모르는 번호 → `units: []`. 앞뒤로 `door.count("today")`가 같아요.
  - `recent_for_staff_is_the_work_place`: `김시험`(`registered_at = T0`)·`이시험`(`T0 + 60_000`)이 `창동` 근무로 하나씩, `박시험`이 `place_id` = `다산`으로 하나 등록 → `김시험`(소속 `다산`, 오늘 `창동` 근무)의 `recent` = `창동`의 둘(`이시험` 것이 먼저), `place: {"place_id": <창동>, "name": "창동"}`, 줄의 칸이 정확히 일곱. 경계는 `이시험`(소속 `창동`이라 출근 기록이 없는 날에도 `창동`)으로 봐요: 시계를 `T0 + 14일` → 둘 다 있어요 · `T0 + 14일 + 1` → `김시험`의 묶음이 빠져요.
  - `recent_before_clock_in_uses_home_place`: 출근을 찍지 않은 `김시험` → `place.name: "다산"`, `다산`의 묶음(`박시험`이 넣은 것)이 보여요.
  - `recent_for_office_and_unmapped_is_mine`: `박시험` → `place: null`, 자기가 등록한 묶음만(위치와 상관없이). `김시험`이 `신규점`(짝 없음)에 근무 → `place: null`, `김시험`이 등록한 묶음만.
  - `recent_shows_state_reason_and_test`: 반려된 묶음 → `state: "rejected"`, `reason: "다른 매장 박스"` · 확인된 묶음 → `state: "confirmed"`, `reason: null` · `테스트`(소속 `다산`)의 묶음 → `test: true`.
  - `recent_needs_person`: 공용 폰의 사람 없는 열쇠 → 403 `need_person` · 그 폰의 묶음 열쇠(`이시험`) → 200이고 `이시험`의 목록이에요.
  - `test_batch_is_rejected_6_hours_after_received`: `테스트`가 3대 등록 → 1대 `RemoveUnit` → `Confirm`(2대 `stock`). 같은 때 `김시험`의 보통 묶음도 하나. 시계를 `T0 + 6시간 − 1` → `ts.run(jobs::sweep_test_batches(&ts.state))` = 0 · `T0 + 6시간` → 2. 두 폰은 `rejected`·`rejected_via = 'test'`·`rejected_reason = '시험'`, 뺀 폰은 `rejected_via = 'remove'` 그대로, 묶음은 `rejected`이고 `rejected_by = '서버'`·`rejected_at = T0 + 6시간`·`rejected_reason = '시험'`, `batch_rejected` 기록 둘(`actor_role = 'system'`), 번호 찾기의 그 기록은 `actor: "서버"`. 보통 묶음은 그대로. 한 번 더 부르면 0. 그 시험 묶음의 `UndoRejectBatch` → 409 `bad_state`.
  - `test_sweep_waits_in_write_stop`: 6시간 뒤 `set_moving(true)` → 0이고 그대로 · `set_moving(false)` → 바꿔요.
  - `test_sweep_runs_on_its_own`: `Opts`의 `timing.test_sweep_every` = 100ms로 시작 → `테스트`가 등록 → 시계 `+6시간` → 1초 안에 그 폰이 `rejected`예요.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t16_lookup` → FAIL(`lookup` 없음).
- [ ] **Step 3: 구현** — 위대로. `recent`가 부르는 `work::current`의 입구 호출은 트랜잭션 밖이에요(읽기 연결만 써요).
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS, `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src inventory/server/tests/t16_lookup.rs` → `feat(server): 번호 찾기·최근 입고(앱 전용 모양, 앱에 가는 기록만)와 시험 묶음 6시간 뒤 반려`

### Task 17: 값이 새지 않음 · 모든 주소의 머리글과 문지기

**Files:**
- Create: `inventory/server/tests/t17_no_leak.rs`
- Modify: `inventory/server/src/testkit.rs`(`FORBIDDEN_APP_KEYS`·`forbidden_keys_in`), 그리고 값이 새거나 머리글이 빠진 주소가 드러나면 그 주소의 앱 전용 답 구조체가 있는 `inventory/server/src/**`(예: `src/lookup.rs`·`src/api_v1.rs`·`src/intake/*.rs`)
- Test: `inventory/server/tests/t17_no_leak.rs`

**Interfaces:**
- Consumes: Task 5 `api_v1::route_list`·`TestServer`·`testkit::db_bytes`·`Opts`(Task 6의 `wait_gate`)·`Http`·`Resp`, Task 4 `FakeDoor`·`FakeMode`·`DoorState`, Task 6 `ModeCtl`·`Gate`, Task 8 `auth::devices::{approve, share}`·`TestServer::{login, login_on}`·`seed::office`, Task 9 `roster::sweep`·`TestServer::settle_alerts`, Task 10 `seed::{model, model_key}`, Task 11 `testkit::body`, Task 12 `arrows::apply`, Task 15 `seed::jpeg`, 그리고 `/api/v1`의 모든 주소.
- Produces(계획 1B·4가 써요):
  - `testkit::FORBIDDEN_APP_KEYS: [&str; 17]` = `cost` `cost_auto` `cost_cleared` `cost_rule` `cost_wait` `cost_wait_count` `cost_wait_fill` `payment` `payment_own` `payment_methods` `default_payment` `release_price` `marks` `data` `auto` `before` `after`(약속 2-1) · `pub fn forbidden_keys_in(v: &serde_json::Value) -> Vec<String>`(모든 깊이의 객체 칸 이름을 보고 걸린 경로를 `units[0].cost`처럼 돌려줘요. 계획 4의 끝에서 끝 시험도 이것으로 봐요).

**값이 새지 않음 시험의 등록부**(설계 13장 '새 API가 생겼는데 시험 목록에 없으면 시험이 실패해요'): `t17_no_leak.rs` 안의 `fn samples(ts: &TestServer) -> Vec<Sample>`(`struct Sample { method: &'static str, pattern: &'static str, what: &'static str, resp: Resp }`)가 주소마다 진짜 요청으로 답을 모아요. `pattern`은 `route_list()`의 글 그대로예요(`/batches/{batch_id}/photos`). 시험 전에 값이 될 만한 것을 DB에 일부러 넣어 둬요: 설정 `payment_methods = ["여신","시험결제"]`(그 뒤 `settings.reload`), 거래처 `default_payment = '시험결제'`·`cost_rule = 'cost_wait'`, 모델명 `release_price = 3333333`, 확인된 폰 `cost = 7777777`·`cost_auto = 1`·`payment = '시험결제'`, 그 묶음 `payment = '시험결제'`·`payment_own = 1`, 그 폰의 `cost_set`·`payment_set` 기록(`data`에 `before`·`after`·`auto`). 모아야 하는 답(적어도 이것):
- `GET /hello` · `POST /login`(`ok`, `pending`, 401) · `POST /login/wait`(`pending`, `ok`) · `POST /logout`
- `GET /me`(근무 중인 직원, 개통실, 공용 폰의 사람 없는 열쇠, 묶음 열쇠) · `GET /lists`
- `POST /check`(`new`·`blocked`·`blocked_other_model`·`rejected_before`·`invalid`가 다 든 한 번)
- `POST /batches`(새 200, 같은 `batch_id`의 200, 409 `batch_blocked`, 400 `bad_number`, 400 `bad_carrier`)
- `GET /batches/{batch_id}/photos` · `PUT /photos/{sha256}`(200, 409 `photo_not_wanted`)
- `GET /lookup`(값을 넣어 둔 그 폰) · `GET /batches/recent`(직원, 개통실)

- [ ] **Step 1: 시험 쓰기**(`tests/t17_no_leak.rs`)
  - `route_list_is_the_contract_table`: `route_list()`를 정렬한 것이 정확히 이 열두 줄이에요(약속 2-1): `GET /hello` · `POST /login` · `POST /login/wait` · `POST /logout` · `GET /me` · `GET /lists` · `POST /check` · `POST /batches` · `GET /batches/{batch_id}/photos` · `PUT /photos/{sha256}` · `GET /lookup` · `GET /batches/recent`.
  - `every_route_has_a_sample`: `samples()`의 (`method`, `pattern`) 모음과 `route_list()`의 모음이 같아요. 다르면 빠진 주소를 실패 글에 적어요(주소를 더하고 견본을 잊으면 여기서 실패).
  - `no_cost_or_payment_reaches_the_app`: 모든 견본의 본문이 JSON 객체이고 `forbidden_keys_in(본문) == []`이며, 본문 바이트에 `7777777`·`3333333`·`시험결제`가 없어요. 실패 글에는 `what`과 걸린 경로만 적어요(본문 전체를 찍지 않아요).
  - `forbidden_keys_in_finds_any_depth`: `{"a":[{"b":{"cost":1}}],"data":null}` → `["a[0].b.cost", "data"]` · `{"costs":1,"payment_x":2}` → `[]`.
  - `every_api_answer_has_the_headers`: 모든 견본 + 주소마다 틀린 메서드 하나(405 `method_not_allowed`) + `GET /api/v1/nope`(404 `not_found`) + 정확히 1,048,577바이트의 `POST /api/v1/check`(413 `too_large`) + 정확히 8,388,609바이트의 `PUT /api/v1/photos/<기다리는 사진>`(413 `too_large`. 둘 다 맞는 열쇠·버전 머리글과 함께, 보통의 `Http`로 보내요. 서버가 남은 본문을 버리고 답해서 연결 오류가 나지 않아요) — 모두 `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, `X-Gp-Epoch`(= `hello`의 `epoch`), `X-Gp-Now`(정수), `Content-Type: application/json; charset=utf-8`이 있고, 200이 아닌 답의 본문은 `{"error":{"code": 글, "message": 비지 않은 글, …}}`이에요.
  - `every_route_checks_the_version_first`: `hello`를 뺀 모든 주소에 자리 값(`{batch_id}` → 새 UUID v4, `{sha256}` → `a` 64자)을 넣고, 버전 머리글도 열쇠도 없이, 본문은 `"x"`로 → 모두 403 `app_too_old`이고 `min_app_version: "0.1.0"`(401·400·404가 아니에요). `hello`는 200.
  - `write_routes_stop_before_the_key`: `set_moving(true)`, 버전은 맞고 열쇠는 없이 → `GET`이 아니고 `POST /check`도 아닌 주소는 모두 503 `moving`, `hello`를 뺀 `GET` 주소와 `POST /check`는 401 `unauthorized`, `GET /hello`는 200이에요(처리기의 첫 인자가 `Gate`·`GateRead`라는 것을 주소마다 확인해요: Task 6).
  - `not_active_and_busy_answer_only_hello`: ① 열쇠를 받아 둔 서버를 `not_active`로 → `hello`를 뺀 모든 주소가 맞는 열쇠·버전과 함께여도 503 `not_active`, `hello`는 200 ② `wait_gate: false`, `startup_gate` 5초, `set_delay(Some("hello"), None, 2초)`로 띄운 서버 → `hello`를 뺀 모든 주소가 503 `busy`, `hello`는 200.
  - `no_secret_anywhere_after_all_samples`: `Opts { jobs: false, ..Default::default() }`로 띄워요(켤 때의 `sweep`이 끼어들지 않게, Task 9). `door.set_pin("김시험", "73519046")` → `ts.run(roster::sweep(&ts.state))`(알림의 이름을 찾을 명단을 남겨요) → `samples()`를 모으고(그 안의 `김시험` 로그인은 이 비밀번호로) → `86420975`로 `김시험`의 오늘 틀림이 정확히 11개가 될 때까지(견본의 401 로그인이 `김시험`이면 그만큼 적게) **설치 번호와 주소(`CF-Connecting-IP`)를 바꿔 가며** 틀려요((이름, 기기) 잠금과 주소 잠금에 걸리면 입구에 묻지도 세지도 않아서 알림이 안 가요). `settle_alerts()` 뒤 `door.alerts()`에 (`login_fail_name`, `Some("김시험")`, `Some(11)`)이 하나 있는지 **먼저** 확인해요(알림 길을 정말 지났는지). 그다음 `ts.run(roster::sweep(&ts.state))`를 한 번 더 해요. 그다음 `ts.log.lines()`, `events`·`local_kv`·`login_failures`·`today_seen`의 모든 칸, `format!("{:?}", ts.door.seen())` 어디에도 `73519046`·`86420975`·`TEST-DOOR-KEY`·받은 모든 `gp1_`·`gw1_` 글·설정 `receipt_key`의 16진수 글이 없어요. 실패 글에는 어디서 찾았는지만 적어요(값을 찍지 않아요).
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t17_no_leak` → FAIL(`FORBIDDEN_APP_KEYS` 없음). 앞 Task들이 만든 주소에서 값이 새거나 머리글이 빠졌으면 여기서 함께 드러나요. 그때는 그 주소의 앱 전용 구조체를 고쳐요(시험을 느슨하게 하지 않아요).
- [ ] **Step 3: 구현** — `testkit.rs`에 `FORBIDDEN_APP_KEYS`·`forbidden_keys_in`을 더해요. 나머지는 시험 파일 안이에요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS(t01~t17 모두). `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src inventory/server/tests/t17_no_leak.rs` → `test(server): 앱 응답에 값이 새지 않음(주소 등록부)·비밀이 남지 않음·모든 주소의 머리글과 문지기`

### Task 18: 스크립트용 시험 서버와 README

**Files:**
- Create: `inventory/server/examples/testkit_server.rs`, `inventory/server/README.md`, `inventory/server/tests/t18_commands.rs`
- Modify: `inventory/server/Cargo.toml`(`[[example]]` 하나만. 의존성은 그대로), `inventory/server/src/testkit.rs`(`TestServer::command`)
- Test: `inventory/server/tests/t18_commands.rs`

**Interfaces:**
- Consumes: Task 5 `TestServer`·`Opts`, Task 4 `FakeDoor`·`FakeMode`·`DoorState`, Task 6 `TestServer::hello_now`·`HelloOutcome`·`ModeCtl`, Task 8 `auth::devices::{approve, reject, release, share}`·`TestServer::login`·`seed::office`, Task 10 `seed::{model, model_key}`, Task 12 `arrows::apply`, Task 16 `jobs::sweep_test_batches`.
- Produces(계획 1B·4가 써요):
  - `TestServer::command(&self, line: &str) -> Result<String, String>` — 빈칸으로 나눈 글 명령 하나를 해요(아래 표). 답은 `Ok("")` 또는 `Ok(<값>)`, 실패는 `Err(<까닭>)`: 모르는 명령은 `"unknown command: <첫 낱말>"`, 인자가 틀리면 `"bad arguments"`. 1B는 PC 시험에 필요한 명령을 같은 `match`에 더해요.
  - `examples/testkit_server.rs`(`Cargo.toml`에 `[[example]] name = "testkit_server"`, `required-features = ["testkit"]`): `cargo run --locked --features testkit --example testkit_server -- [--now <ms>] [--data-dir <폴더>] [--no-world]` → `TestServer::start_with(Opts { … })` → stdout 첫 줄 `READY http://127.0.0.1:<포트>` → stdin 한 줄마다 `command` → stdout 한 줄(`OK`, `OK <값>`, `ERR <까닭>`)을 쓰고 바로 flush. `quit`이나 stdin 끝에서 서버를 끄고 0으로 끝나요. 로그는 stderr로만 가요. 다른 인자는 사용법을 stderr에 찍고 2로 끝나요.

| 명령 | 하는 일 | 답 |
|---|---|---|
| `now` | 서버 시계 | `OK <ms>` |
| `clock set <ms>` · `clock add <ms>` | `TestClock` | `OK` |
| `door mode <normal\|not_active\|bad_key\|no_answer\|old_deploy\|access_setting\|quota>` | `FakeDoor::set_mode`(뒤의 셋은 `NonJson(…)`) | `OK` |
| `door person <이름> <비밀번호> <소속>`(`<소속>`이 `-`면 소속 없음) · `door set_pin <이름> <비밀번호>` · `door remove <이름>` | `FakeDoor::{add_person, set_pin, remove_person}` | `OK`(비밀번호를 답·로그에 되풀이하지 않아요) |
| `door clock_in <이름> <YYYY-MM-DD> [매장]` · `door clock_out <이름> <YYYY-MM-DD>` | `FakeDoor::{clock_in, clock_out}`(매장이 없으면 `None`) | `OK` |
| `hello` | `hello_now()` | `OK ok` · `OK not_active` · `OK down` |
| `mode moving <on\|off>` · `mode clock_wrong <on\|off>` | `ModeCtl` | `OK` |
| `disk <바이트>` | `FakeDisk::set` | `OK` |
| `seed office <이름>` | `seed::office` | `OK` |
| `seed model <모델명> <색상> <gtin>` | `seed::model` + `seed::model_key("gtin", …)` | `OK <model_id>` |
| `devices` | 기기 목록 | `OK <JSON 한 줄: [{"device_id","install_id","person","state","shared"}]>` |
| `device <approve\|reject\|release\|share> <device_id>` | `auth::devices`의 그 함수(누가 = 관리자 `Actor`: `name: "관리자"`, `role: Admin`, `display: "관리자"`) | `OK`(실패는 `ERR <code>`) |
| `batch <confirm\|reject> <batch_id> [사유]` | `arrows::apply`(누가 = `박시험` 개통실 `Actor`) | `OK`(실패는 `ERR <code>`) |
| `sweep_test` | `jobs::sweep_test_batches` | `OK <n>` |

- [ ] **Step 1: 시험 쓰기**(`tests/t18_commands.rs`)
  - `testkit_commands_for_scripts`: `now` → `Ok("1796360703000")` · `clock add 5000` 뒤 `now` → `Ok("1796360708000")` · `door set_pin 김시험 86420975` → `Ok("")`이고 `김시험`이 `86420975`로 로그인돼요 · `door mode not_active` + `hello` → `Ok("not_active")` · `door mode normal` + `hello` → `Ok("ok")` · `devices`의 JSON에서 고른 앱 기기에 `device share <id>` → 그 열쇠의 `GET me`가 `person: null` · `nope` → `Err`이고 `unknown command: nope`로 시작 · `clock add x` → `Err("bad arguments")`. 모든 답과 `ts.log.lines()`에 `86420975`가 없어요.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t18_commands` → FAIL(`command` 없음).
- [ ] **Step 3: 구현** — `testkit.rs`에 `command`를 더하고 `examples/testkit_server.rs`를 위대로 써요. `Cargo.toml`에는 이것만 더해요:

```toml
[[example]]
name = "testkit_server"
required-features = ["testkit"]
```

  `README.md`(해요체)에는 이 다섯 덩어리만 써요: ① 무엇인지(1A의 범위와, 1B·2·3·4가 맡는 것 한 줄씩) ② 돌리기(`cargo run --locked -- run --data-dir <폴더> [--listen 127.0.0.1:47180]`, 127.0.0.1에만 들어요) ③ 시험(`cargo test --locked`, 윈도우 타입 확인 `cargo check --locked --target x86_64-pc-windows-gnu --all-targets`, core는 `cd inventory && cargo test -p goodphone-core`) ④ 스크립트용 시험 서버(실행 명령, `READY` 줄, 위 명령 표) ⑤ 진짜 exe 빌드(`cargo build --release --locked`. `testkit`을 넣지 않아요. `panic = "unwind"`인 까닭 한 줄). 비밀번호·키·진짜 이름은 예시에도 쓰지 않아요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS(t01~t18 모두). `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0. `cargo build --locked --features testkit --example testkit_server` → `Finished`. `printf 'now\nquit\n' | cargo run -q --locked --features testkit --example testkit_server` → 두 줄 `READY http://127.0.0.1:<포트>`와 `OK 1796360703000`, 끝 상태 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/Cargo.toml inventory/server/src/testkit.rs inventory/server/examples/testkit_server.rs inventory/server/README.md inventory/server/tests/t18_commands.rs` → `test(server): 스크립트용 시험 서버(글 명령)와 README`
