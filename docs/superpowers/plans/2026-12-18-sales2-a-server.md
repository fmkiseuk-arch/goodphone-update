# 판매 ② 접수 — 계획 A: 서버 0.5.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 판매사가 [접수 확정]을 누르면 서버가 접수를 잠가 저장하고, 출퇴근 입구로 '굳폰' 탭에 한 줄을 넣고, 못 넣은 것은 뒤에서 다시 넣는다.

**Architecture:** 새 모듈 `src/slip/`(몸 읽기·검사 → 이름표로 장부 줄 만들기 → AES-256-GCM으로 잠가 `slips`에 저장 → 첫 넣기를 6초까지 기다림 → 나머지는 `tick`의 바깥 보내기). 장부 번호는 서버에 없고 입구가 들고 있어요(약속 4-1). 손님 값은 DB에 잠근 것과 가린 것만 있어요.

**Tech Stack:** Rust(axum, rusqlite, ring 0.17 AES-256-GCM, getrandom 0.4), 시험은 `testkit::TestServer` + `FakeDoor`.

**Spec:** `docs/superpowers/specs/2026-12-18-sales2-intake-design.md`(설계) · `docs/superpowers/specs/2026-12-18-sales2-contracts.md`(약속, 아래 'C'). 이 계획의 'C 1-3'은 약속 문서의 절이에요.

## Global Constraints

- 코드 이름은 `slip`(C 0장 앞 '코드 이름'). `intake`라는 새 이름을 만들지 않아요.
- 새 상자(crate) 금지. 잠그기는 `ring::aead::AES_256_GCM`, 무작위는 `getrandom`.
- DB 판 5(`SCHEMA_VERSION = 5`), 새 바뀜 표 `slips`·`ledger_names`(`TRACKED_V5`).
- 손님 값(이름·전화·주민번호·주소·계좌·예금주·대리인·메모·특이사항)은 로그·기록·오류 글·DB 평문·백업 어디에도 없어요. DB에는 `secret`(잠근 것)과 `shown`(가린 것)뿐.
- 장부 번호·링크, 장부 머리글 B칸의 글, 진짜 손님·매장·직원 이름은 코드·시험에 없어요. 시험 값은 지어낸 것(`홍시험`, `010-0000-0000`, `900101-1000000`).
- 앱 답에 C 0장 금지 키(t17 `FORBIDDEN_APP_KEYS`)가 없어요.
- 버전 0.5.0(`Cargo.toml`, `Cargo.lock`, `t01_smoke`·`t42_launcher`·`t43_switch`의 기대 값).
- 서버 시험: `cd inventory/server && CARGO_INCREMENTAL=0 cargo test --locked --offline --test <이름>`; 전체는 `--no-fail-fast`. 출력은 작업 폴더 파일로 보내고 끝만 읽어요.
- 커밋 글은 한국어, `Tests:` 줄과 꼬리말 두 줄.

## Review Focus

1. **두 매장이 같은 초에 접수** — 장부 줄이 둘이고 서로 덮지 않아요. 서버의 보내기 자물쇠가 한 번에 하나(`send_one`). → Task 6 `two_at_once_two_rows`.
2. **답을 못 받은 폰이 같은 `req`로 다시 보냄** — 새 접수·새 줄이 생기지 않고 처음 접수의 지금 보기가 와요. → Task 6 `same_req_same_slip`.
3. **`=`·`+`·`-`·`@`로 시작하는 손님 글** — 서버는 글 그대로 보내고(입구가 `'`를 붙여요), 가린 값도 깨지지 않아요. → Task 4 `formula_like_text_kept`.
4. **한국 자정 무렵 접수** — 접수번호 날짜와 판매일자가 서버 시계의 한국 날짜이고, 날이 바뀌면 차례가 0001부터. → Task 6 `kst_midnight_number_and_date`.
5. **열쇠 파일이 없어진 서버(되살리기 뒤)** — 새 열쇠를 만들어 옛 접수를 못 읽게 만들지 않고 503 `slip_key_missing`. → Task 9 `no_key_with_slips_refuses`.

---

## 파일

| 파일 | 맡는 일 |
|---|---|
| `src/db/schema.rs` | `to_v5`, `V5_SQL`, `TRACKED_V5` |
| `src/slip/mod.rs` | `SlipCtx`(열쇠 기억, 보내기 자물쇠), 하위 모듈 |
| `src/slip/body.rs` | 몸 읽기 `parse`, 검사 `check`, `norm_serial`·`phone_shape`·`rrn_ok` |
| `src/slip/mask.rs` | 가리기(C 1-5) |
| `src/slip/lock.rs` | 열쇠 파일·잠그기·풀기·지문 |
| `src/slip/names.rs` | 이름표 읽기·바꾸기, 켜진 대리점·판매루트 |
| `src/slip/lists.rs` | 장부 목록 기억(`settings` `ledger_lists`)·받기 |
| `src/slip/row.rs` | 장부 줄 만들기(C 1-3)·자동 맞추기(C 1-4)·경고·`first` |
| `src/slip/store.rs` | `slips` 읽기·쓰기, 접수번호·`rid` 만들기, `SlipView` |
| `src/slip/create.rs` | 접수 한 건(역할·매장·판매자·겹침·저장·첫 넣기) |
| `src/slip/send.rs` | 장부 넣기 한 번, 바깥 보내기, 멈춤 알림 |
| `src/slip/api.rs` | 앱 주소 5개 |
| `src/pc/slips.rs` | PC 주소(C 3장), `notices`에 더할 줄 |
| `src/door/mod.rs` · `src/door/fake.rs` | 입구 기능 5개 부르기 · 가짜 장부 |
| `src/error.rs` · `src/events.rs` · `src/limits.rs` | 새 코드·기록 종류·숫자 |
| `src/ops/tick.rs` · `src/restore.rs` | 6¾ 단계 · 되살리기 열쇠 받기 |
| `pc/test/slip-check.json` | 서버·화면이 함께 쓰는 검사 정답(계획 C도 읽어요) |
| `tests/t74_slip_schema.rs` … `tests/t82_slip_key.rs` | 아래 Task마다 |

## 정한 것

- `slips` 열: `slip_id INTEGER PK`, `req TEXT UNIQUE`, `no TEXT UNIQUE`, `rid TEXT UNIQUE`, `kst_date TEXT`, `seq INTEGER`, `created_at INTEGER`, `by_name TEXT`, `by_gen TEXT`, `by_role TEXT`, `device_id INTEGER`, `seller TEXT`, `place_id INTEGER`, `sk TEXT`, `car TEXT`, `typ TEXT`, `goods TEXT`, `serial TEXT`, `serial_later INTEGER`, `usim_only INTEGER`, `shown TEXT`, `secret BLOB`, `warn TEXT`, `dup_of TEXT`, `ledger_state TEXT CHECK IN ('wait','sent')`, `ledger_row INTEGER`, `ledger_at INTEGER`, `ledger_missing TEXT`, `tries INTEGER`, `next_try_at INTEGER`, `last_err TEXT`, `alerted_at INTEGER`, `chg INTEGER`, `deleted INTEGER DEFAULT 0`. 찾기 자리: `(serial, created_at)`, `(by_name, created_at)`, `(ledger_state, next_try_at)`.
- `ledger_names(kind, ours, ledger, chg, deleted, PRIMARY KEY(kind, ours))`.
- `stuck` = `ledger_state = 'wait'` 이고 `now − created_at ≥ LEDGER_STUCK_MS`. 상태 글은 저장하지 않고 볼 때 셈해요.
- 접수번호의 차례: 같은 `kst_date`의 `MAX(seq)+1`(저장하는 쓰기 안에서).
- 첫 넣기 기다리기: 저장 뒤 `tokio::spawn(send_one)`의 손잡이를 `timeout(SLIP_WAIT_MS)`로 기다려요. 시간이 넘어도 보내기는 계속돼요.
- 잠근 것 안의 JSON: `{"row": [[이름, 값]…], "cust": {…가리기 전 손님 칸}}`. `row`가 입구에 가는 그대로예요.

---

### Task 1: DB 판 5

**Files:** Modify `src/db/schema.rs`; Test `tests/t74_slip_schema.rs`

**Interfaces:** Produces 표 `slips`·`ledger_names`, `schema::TRACKED_V5: [&str; 2]`, `SCHEMA_VERSION = 5`.

- [ ] **Step 1: 실패하는 시험** — `fresh_db_is_v5`(새 DB의 `user_version` 5, 두 표가 있고 `PRAGMA table_info(slips)`에 위 열 이름이 모두 있음), `v4_upgrades_keeping_rows`(판 4 DB에 `sales_admin` 줄 하나 → 열기 → 판 5, 줄 그대로), `slips_are_tracked`(줄을 넣으면 `chg`가 생기고 10분 백업 바뀐 줄 꾸러미에 `slips`가 나옴 — 기존 t36 도우미 쓰기), `slip_secret_is_blob`(`typeof(secret)`이 `blob`).
- [ ] **Step 2:** `--test t74_slip_schema` → 판이 4라서 FAIL.
- [ ] **Step 3:** `V5_SQL`·`to_v5`(`to_v4` 꼴, `FULL_AFTER_SCHEMA`를 `'5'`로), `TRACKED_V5`를 모든 바뀜 표 목록에 잇기, `SCHEMA_VERSION = 5`.
- [ ] **Step 4:** t74와 `t03_db`·`t58_schema_v2`·`t36_backup_delta` PASS(판 숫자를 기대하는 줄은 5로).
- [ ] **Step 5: 커밋** `feat(server): 판매 ② DB 판 5 (slips · ledger_names)`

### Task 2: 몸 읽기와 검사 (C 1-1의 1·3·4)

**Files:** Create `src/slip/mod.rs`, `src/slip/body.rs`, `pc/test/slip-check.json`; Modify `src/lib.rs`(pub mod slip), `src/limits.rs`; Test `tests/t75_slip_body.rs`

**Interfaces:**
- Produces `pub struct SlipBody { req: String, sale: Sale, cust: Cust, deal: Deal, as_who: Option<AsWho>, dup_ok: bool }`(칸 이름은 C 1-1 그대로, `as`만 `as_who`), `pub fn parse(v: &Value) -> Result<SlipBody, ApiError>`(1번: 모르는 칸·종류 틀림·제어 글자 → `bad_request` + `field`), `pub fn check(b: &SlipBody) -> Option<(String, &'static str)>`(3·4번의 처음 걸린 것: 칸, 글), `pub fn norm_serial(s: &str) -> Option<String>`, `pub fn phone_shape(s: &str) -> Option<String>`, `pub fn rrn_ok(s: &str, corp: bool) -> bool`.
- `limits.rs`: `SLIP_BODY_MAX = 32_768`, `SLIP_WAIT_MS = 6_000`, `SLIP_DUP_DAYS = 30`, `LEDGER_RETRY_MIN_MS = 30_000`, `LEDGER_RETRY_MAX_MS = 600_000`, `LEDGER_PER_TICK = 5`, `LEDGER_STUCK_MS = 600_000`, `LEDGER_LISTS_AT_KST_MIN = 570`, C 0-2의 글 칸 길이.
- `slip-check.json`: `[{"name", "patch": {칸 경로: 값}, "fault": null | {"field", "msg"}}…]`. 바탕 몸은 파일 맨 위 `"base"`(모바일 이동 할부, C 1-1의 예와 같은 지어낸 값).

- [ ] **Step 1: 정답 파일** — `slip-check.json`에 30줄 넘게: 바탕 몸 통과, 칸마다 비면 그 칸의 글(`deal.agency` "대리점을 골라 주세요", `cust.name` "고객명을 적어 주세요", `cust.phone` "전화번호를 적어 주세요", `cust.rrn` "주민번호를 적어 주세요", `sale.plan` "요금제를 골라 주세요", `sale.dev` "단말을 골라 주세요", `deal.serial` "일련번호를 적거나 [일련번호는 개통실이 채워요]를 눌러 주세요", `deal.prev_car` "전 통신사를 골라 주세요", 대리인 네 칸 "법정대리인(대표) 정보를 모두 적어 주세요"), 전화 9자리·12자리·1로 시작("전화번호는 0으로 시작하는 10~11자리예요"), 주민번호 앞 6자리 없는 날짜(`900230-1…`)·7번째 9·12자리("주민번호를 확인해 주세요"), 법인 13자리 날짜 아님 통과, 일련번호 3자리·21자리·한글("일련번호를 확인해 주세요"), `serial_later` 참이면 빈 일련번호 통과, `usim_only` 참이면 빈 단말·일련번호 통과, 금액 1원 틀림 할부/현금("금액이 계산과 달라요. 상담을 다시 계산해 주세요", `field: "sale"`), 유선 몸(`sk: "유선"`, 금액 안 봄) 통과, 이동이 아닌 기변에 `prev_car` 없음 통과.
- [ ] **Step 2: 실패하는 시험** — `check_matches_shared_cases`(파일의 모든 줄: `parse`→`check` 결과가 `fault`와 같음), `parse_rejects_unknown_field`(`cust.nick` → `bad_request` `field: "cust.nick"`), `parse_rejects_control_char`(이름에 `\u0007`), `parse_rejects_money_out_of_range`(`sale.price` −1, 100,000,000), `norm_serial_cases`(`" r58-n12 "` → `R58N12`), `phone_shape_cases`(`01000000000` → `010-0000-0000`, `0212345678` → `02-1234-5678`, `021234567` → `02-123-4567`, `0311234567` → `031-123-4567`).
- [ ] **Step 3:** `--test t75_slip_body` → FAIL(모듈 없음).
- [ ] **Step 4: 구현** — `serde_json::Value`를 손으로 읽어요(모르는 칸을 잡으려고). 글자 수는 `chars().count()`.
- [ ] **Step 5:** PASS.
- [ ] **Step 6: 커밋** `feat(server): 접수 몸 읽기·검사 + 화면과 같은 정답 파일`

### Task 3: 가리기와 잠그기

**Files:** Create `src/slip/mask.rs`, `src/slip/lock.rs`; Test `tests/t76_slip_lock.rs`

**Interfaces:**
- `pub enum MaskKind { Name, Phone, Rrn, Corp, Account, Addr }`, `pub fn mask(kind: MaskKind, s: &str) -> String`.
- `pub fn seal(key: &[u8; 32], rid: &str, plain: &[u8]) -> Vec<u8>`(첫 바이트 `0x01`, nonce 12, 암호문+태그), `pub fn open(key: &[u8; 32], rid: &str, sealed: &[u8]) -> Option<Vec<u8>>`, `pub fn fingerprint(key: &[u8; 32]) -> String`(SHA-256 16진 앞 16자), `pub enum KeyErr { Missing, Io }`, `pub fn load_or_make(dir: &Path, has_slips: bool) -> Result<[u8; 32], KeyErr>`(파일 `slip.key`; 없고 `has_slips`면 `Missing`), `pub fn write_key(dir: &Path, key: &[u8; 32]) -> io::Result<()>`(이미 있으면 덮지 않음).

- [ ] **Step 1: 실패하는 시험** — `mask_table`(C 1-5의 모든 줄: `홍` → `홍`, `홍길` → `홍*`, `홍시험` → `홍*험`, `남궁시험이` → `남***이`, `010-0000-1234` → `010-****-1234`, `900101-1000000` → `900101-1******`, 법인 `110111-0000000` → `110111-*******`, 계좌 `123-456-789012` → `123-***-****12`, 주소 13자 → 앞 12자+`…`), `seal_open_round_trip`, `open_fails_on_other_rid`, `open_fails_on_flipped_byte`, `two_seals_differ`(nonce가 매번 다름), `key_made_once_and_kept`(두 번 불러도 같은 열쇠, 파일 32바이트), `key_missing_when_slips_exist`, `write_key_never_overwrites`.
- [ ] **Step 2:** FAIL 확인. **Step 3:** 구현(`ring::aead::LessSafeKey`, `Aad::from(rid.as_bytes())`). **Step 4:** PASS.
- [ ] **Step 5: 커밋** `feat(server): 접수 가리기 · AES-256-GCM 잠그기 · 열쇠 파일`

### Task 4: 이름표·장부 목록·장부 줄

**Files:** Create `src/slip/names.rs`, `src/slip/lists.rs`, `src/slip/row.rs`; Test `tests/t77_slip_row.rs`

**Interfaces:**
- `names`: `pub const KINDS: [&str; 10] = ["store","agency","device","plan","benefit","ins","add","wired","wtype","route"]`, `pub fn get(c: &Connection, kind: &str, ours: &str) -> rusqlite::Result<Option<String>>`, `pub fn put_kind(tx: &Transaction, kind: &str, rows: &[(String, String)], now: i64) -> rusqlite::Result<usize>`, `pub fn all(c) -> BTreeMap<String, Vec<(String, String)>>`, `pub fn agencies(c) -> BTreeMap<String, Vec<String>>`(`SK`·`KT`·`LG` 열쇠가 늘 있음), `pub fn routes(c) -> Vec<String>`.
- `lists`: `pub struct Lists { plans: PlanCols, devices: Vec<(String, String)>, agencies: Vec<(String, String)> }`, `pub fn cached(c) -> Option<(i64, Lists)>`, `pub fn save(tx, at: i64, v: &Value)`.
- `row`: `pub enum Cell { Text(String), Int(i64), Date(String) }`, `pub struct Built { row: Vec<(String, Cell)>, warn: Vec<String>, goods: String, first: Vec<(String, String)> }`, `pub fn build(c: &Connection, b: &SlipBody, place_id: i64, place_name: &str, seller: &str, kst_date: &str, lists: Option<&Lists>) -> rusqlite::Result<Built>`, `pub fn car_short(b: &SlipBody) -> String`(C 1-3 '통신사' 줄).

- [ ] **Step 1: 실패하는 시험** — `mobile_row_matches_contract`(바탕 몸 + 이름표 `store` `3`→`창동점`, `agency` `SK|AB`, `device` `SK|SM-S931N 256GB`→`S25_256` → `row`가 C 1-3 차례·값 그대로: 통신사 `SK`, 유형 `이동`, 전통신사 `KT`, 단말 `S25_256`, 공시/선약 `선24`, 출고가 1155000 … 현금가 0, 판매일자 `Date`), `wired_row_matches_contract`(SKB → 통신사 `SK`, 유형 `유선`, 전통신사 = 이름표 `wtype`, 돈 칸 없음, 현금/할부·공시/선약 `유선`), `usim_only_row`(단말 `유심`, 돈 칸 모두 0, 일련번호 없음, 현금/할부 `현금`), `serial_later_note_prefix`(특이사항 `[일련번호 없음] 메모`), `empty_text_not_sent`·`zero_int_sent`(현금 칸 0은 없음, 공통지원금 0은 있음), `device_auto_unique`(이름표 없음 + 목록 `SK…` 짧은 이름 `S931_256` 하나 → 그것 + 경고 "자동"), `device_auto_ambiguous`(둘이면 우리 `code` + 경고), `plan_auto_exact`, `missing_store_name_warns`, `formula_like_text_kept`(이름 `=1+1`, 메모 `-할인` → `row`의 글 그대로), `first_is_masked`(고객명·전화·주민번호가 가린 값), `goods_text`(`SK 이동 · 갤럭시 S25 256GB`, 유선 `SKT 유선 · 인터넷+TV`).
- [ ] **Step 2:** FAIL. **Step 3:** 구현. 이름표 열쇠는 C 1-4 표 그대로(`SK|…`는 `car_short`). **Step 4:** PASS.
- [ ] **Step 5: 커밋** `feat(server): 장부 이름표 · 목록 기억 · 장부 줄 만들기`

### Task 5: 입구 기능 부르기와 가짜 장부

**Files:** Modify `src/door/mod.rs`, `src/door/fake.rs`; Test `tests/t78_slip_door.rs`

**Interfaces:**
- `DoorClient`: `pub async fn ledger_add(&self, rid: &str, row: &[(String, Cell)]) -> Result<LedgerAdded, DoorErr>`(`LedgerAdded { row: i64, missing: Vec<String>, already: bool }`, `CallClass::Background`), `ledger_set(&self, admin_pin, book, tab) -> Result<LedgerSet{title, cols, missing}, DoorErr>`(Person), `ledger_lists(&self) -> Result<Value, DoorErr>`(Background), `vault_put(&self, k_b64) -> Result<(), DoorErr>`(Background), `vault_get(&self, admin_pin) -> Result<String, DoorErr>`(`call_without_epoch`, `NO_EPOCH_OPS`에 더함). 셀 값은 C 0-1 모양(`Cell::Date` → `{"date": …}`).
- `FakeDoor`: `pub fn set_ledger(&self, heads: &[&str], formula_cols: &[&str])`(장부 연결 + 1번 줄), `pub fn ledger_rows(&self) -> Vec<BTreeMap<String, Value>>`, `pub fn ledger_unset(&self)`, `pub fn ledger_fail(&self, code: &str, n: usize)`(다음 n번 그 코드로 거절), `pub fn set_ledger_lists(&self, v: Value)`, `pub fn vault(&self) -> Option<String>`. 가짜 `ledger_add`는 C 4-2를 줄여서: 같은 `rid`면 `already`, 머리글에 없는 이름은 `missing`, 꼭 칸이 없으면 `ledger_shape`.

- [ ] **Step 1: 실패하는 시험** — `ledger_add_writes_one_row`, `same_rid_is_already`, `unknown_names_are_missing`, `unset_is_refused`(`DoorErr::Refused{code: "ledger_unset"}`), `ledger_set_needs_admin_pin`(틀린 비밀번호 → `bad_admin_pin`), `vault_put_then_get`, `vault_get_skips_epoch`(판 번호 없이 불림 — 가짜의 `seen`으로).
- [ ] **Step 2:** FAIL. **Step 3:** 구현(읽기는 `door/mod.rs`의 엄격한 읽기 꼴). **Step 4:** PASS + `t04_door` 그대로 PASS.
- [ ] **Step 5: 커밋** `feat(server): 입구 장부·열쇠 맡기기 기능 부르기 + 가짜 장부`

### Task 6: 접수 만들기와 앱 주소

**Files:** Create `src/slip/store.rs`, `src/slip/create.rs`, `src/slip/send.rs`(이 Task는 `send_one`만), `src/slip/api.rs`; Modify `src/lib.rs`(AppState `slip: Arc<SlipCtx>`), `src/api_v1.rs`, `src/error.rs`, `src/events.rs`; Test `tests/t79_slip_app.rs`

**Interfaces:**
- `pub struct Who { name: String, gen: Option<String>, role: Role, device_id: Option<i64>, display: Option<String> }`.
- `create::create(st: &St, who: &Who, v: Value) -> Result<Value, ApiError>`(C 1-1의 차례 2~7, 답 `{"slip": SlipView}`).
- `store::view(c: &Connection, slip_id: i64, now: i64, with_first: bool) -> rusqlite::Result<Value>`, `store::by_req`, `store::by_no`, `store::mine(c, by_name, since_kst_date)`, `store::last_by_serial(c, serial, since_ms)`.
- `send::send_one(st: &St, slip_id: i64) -> SendOut`(`SendOut::{Sent, Failed(code), KeyMissing}`) — 자물쇠 `st.slip.send`를 잡고 잠근 것을 풀어 `ledger_add`; 성공이면 `ledger_state='sent'`·`ledger_row`·`ledger_at`·`ledger_missing`·기록 `slip_ledger`(처음 한 번); 실패면 `tries+1`, `next_try_at`(C 0-3), `last_err`=코드.
- `error.rs`: `SlipBad`(400 `slip_bad`), `SlipDup`(409 `slip_dup`), `SlipKeyMissing`(503 `slip_key_missing`), `LedgerNotSet`(409 `ledger_not_set`) — 글은 C 5장.
- `events.rs`: `SLIP_ADD`, `SLIP_LEDGER`, `SLIP_RESEND`, `LEDGER_SET`, `LEDGER_NAMES`.
- 주소: C 2장. 핸들러 모양은 판매 ①의 `(_: Gate, key: Key, State(st), …)`.

- [ ] **Step 1: 실패하는 시험**(가짜 장부 연결, 직원 `김시험` 출근, 위치 이름표 있음):
  - `staff_slip_goes_to_ledger`: POST → 200, `slip.ledger.state == "sent"`, `row` 있음, 가짜 장부 한 줄의 고객명 `홍시험`·매장 이름표 값·판매자 `김시험`·B칸 = `rid`.
  - `answer_is_masked`: 답 JSON 글에 `홍시험`·`0000-0000`·`1000000`이 없음, `cust.name == "홍*험"`.
  - `db_has_no_plain_customer`: `testkit::db_bytes`에 `홍시험`·`900101`·`010-0000` 바이트가 없음.
  - `same_req_same_slip`: 같은 몸 두 번 → 같은 `no`, 가짜 장부 줄 하나, `ledger_add` 부르기 1번.
  - `same_req_other_person_is_bad_state`.
  - `rejected_is_not_saved`: 금액 틀림 → 400 `slip_bad`, `slips` 0줄, 고쳐서 같은 `req` → 200.
  - `not_working_staff`: 409 `not_working`. `staff_as_is_400`. `office_needs_as`(개통실 `as` 없음 → 400 `field: "as.place_id"`), `office_seller_must_be_on_roster`(`test` 사람·`dup` 이름 → 400 `field: "as.seller"`).
  - `public_key_needs_person`: 403 `need_person`.
  - `serial_dup_staff_409`(30일 안 같은 일련번호 → 409 `slip_dup` + `no`,`at`,`store`), `serial_dup_office_ok`(`dup_ok` → 200, `dup_of` 앞 번호), `serial_dup_after_30_days_ok`(시계 31일 앞으로).
  - `agency_not_on_is_bad`.
  - `door_down_answers_wait`: 입구 막힘 → 200 `ledger.state == "wait"`, `err` 코드.
  - `slow_door_answers_wait_then_sends`: 입구 지연 8초 → 6초쯤 `wait`, 조금 뒤 가짜 장부 한 줄(지연은 `fake.set_delay(Some("ledger_add"), None, 8초)`, 이 시험은 실제로 6초쯤 걸려요).
  - `two_at_once_two_rows`: 두 직원이 동시에 POST → 줄 둘, B칸 둘이 다름, 입구 `ledger_add`가 겹쳐 돌지 않음(`fake.overlapped("ledger_add","ledger_add") == false`).
  - `kst_midnight_number_and_date`: 시계를 한국 23:59:59 → `no`가 그날 `-0001`, 판매일자 그날; 2초 뒤 다음 접수 → 다음 날 `-0001`.
  - `mine_lists_my_7_days`, `get_other_staff_slip_404`, `office_gets_any`, `serial_lookup_stock_and_dup`(살아 있는 폰 `here: true`, 다른 매장 `here: false`, 접수 겹침 `dup`), `lists_staff_vs_office`(직원 `as: null`, 개통실은 위치·판매자 목록).
  - `no_forbidden_keys`: 모든 답에 `forbidden_keys_in` 빈 목록.
- [ ] **Step 2:** `--test t79_slip_app` → FAIL.
- [ ] **Step 3: 구현** — 저장은 쓰기 한 번(번호·`rid`·잠근 것·기록 `slip_add`). `req` UNIQUE 충돌이면 그 줄을 읽어 답해요. 열쇠는 `st.slip.key()`(Task 9 전에는 `load_or_make(data_dir, has_slips)`).
- [ ] **Step 4:** PASS + `t17_no_leak` PASS.
- [ ] **Step 5: 커밋** `feat(server): 판매 접수 만들기 · 첫 장부 넣기 · 앱 주소`

### Task 7: 바깥 보내기·멈춤 알림·장부 목록 받기

**Files:** Modify `src/slip/send.rs`, `src/slip/lists.rs`, `src/ops/tick.rs`; Test `tests/t80_slip_outbox.rs`

**Interfaces:** `send::tick(st: &St) -> usize`(보낸 수), `send::stuck_alert(st: &St)`, `lists::fetch_now(st: &St) -> Result<(i64, Value), ApiError>`, `lists::due(st: &St) -> bool`(09:30 뒤 그날 아직, 장부 연결됨). tick 6¾ 단계: `send::tick` → `stuck_alert` → `lists::due`면 받기(뒤에서, `blocking` 꼴은 6½과 같게).

- [ ] **Step 1: 실패하는 시험** — `retry_backoff_steps`(입구 막힘에서 30초·60초·120초…·10분 간격으로만 다시 부름, `ts.advance`), `unset_retries_every_10_min`, `recovers_and_sends_oldest_first`(쌓인 3건이 만든 차례대로 장부 줄), `per_tick_cap_5`(8건 → 첫 tick에 5건), `stuck_alert_once`(10분 넘은 2건 → 입구 알림 `ledger_stuck` n=2 한 번, 다음 tick엔 없음, 새로 멈춘 1건 → n=3), `sent_never_resent`, `lists_daily_at_0930`(09:29 tick 안 받음, 09:31 받음, 같은 날 다시 안 받음), `lists_not_fetched_when_unset`.
- [ ] **Step 2:** FAIL. **Step 3:** 구현. 알림 글은 입구가 만들어요(`door.alert("ledger_stuck", None, Some(n))`). **Step 4:** PASS + `t48_tick_main` PASS.
- [ ] **Step 5: 커밋** `feat(server): 접수 다시 넣기 · 멈춤 알림 · 장부 목록 매일 받기`

### Task 8: PC 주소와 알림 줄

**Files:** Create `src/pc/slips.rs`; Modify `src/pc/mod.rs`, `src/pc/gate.rs`(`SalesWrite`), `src/pc/notices.rs`; Test `tests/t81_slip_pc.rs`

**Interfaces:** C 3장 표 그대로. `PUT /ledger`의 링크 읽기 `pub fn book_of(link: &str) -> Option<String>`. `notices`에 `ledger_stuck`·`ledger_missing`·`slip_key`(개통실·관리자 세션에만).

- [ ] **Step 1: 실패하는 시험** — `staff_session_can_post`(PC 직원 세션 → 200, 매장은 근무 위치), `staff_cannot_list_all`(GET `/slips` → 403), `office_list_order`(stuck → wait → 경고 → 나머지), `admin_resend_pulls_forward`·`resend_sent_is_bad_state`, `ledger_put_parses_link`(`https://docs.google.com/spreadsheets/d/<지어낸 30자>/edit#gid=0` → 입구에 그 번호, 설정에 번호 없음: `settings` 표 전체 글에 지어낸 번호가 없음), `ledger_put_bad_link_400`, `ledger_put_shape_409`(가짜가 `ledger_shape` → 409 `bad_state` + `door_code`, `missing`), `ledger_get_status`(`wait`·`stuck`·`key` 값), `names_put_replaces_kind`(빠진 줄 `deleted`), `names_needed_lists_warned_values`, `lists_fetch_needs_set`(409 `ledger_not_set`), `notices_only_office_admin`, `sales_write_checks_origin`(Origin 없음 → 403 `bad_origin`).
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS + `t06_gate`·`t73_pc_staff` PASS.
- [ ] **Step 5: 커밋** `feat(server): 접수 PC 주소 · 판매 장부 연결 · 이름표 · 알림 줄`

### Task 9: 열쇠 맡기기와 되살리기

**Files:** Modify `src/slip/lock.rs`, `src/slip/mod.rs`, `src/ops/tick.rs`, `src/restore.rs`; Test `tests/t82_slip_key.rs`

**Interfaces:** `SlipCtx::key(&self, st) -> Result<[u8; 32], KeyErr>`(기억 → 파일), `lock::escrow_due(c, key) -> bool`(`local_kv` `slip_key_escrow` ≠ 지문), tick 6¾ 맨 앞에서 맡기기, `restore::from_door` 끝에서 `vault_get` → `write_key`.

- [ ] **Step 1: 실패하는 시험** — `key_escrowed_once`(첫 접수 뒤 tick → 가짜 `vault()` = 열쇠 base64, 다음 tick은 안 부름), `vault_exists_is_quiet`(다른 열쇠가 맡겨져 있으면 오류 표에 한 줄, 접수는 계속), `restore_brings_key`(`restored_copy` → 새 서버에서 옛 `wait` 접수가 장부로 감), `restore_without_vault_marks_key_missing`(`last_err == "key_missing"`, `GET /ledger`의 `key == "missing"`), `no_key_with_slips_refuses`(열쇠 파일 지움 → POST 503 `slip_key_missing`, 새 파일 안 생김), `backup_has_no_key`(10분 백업 꾸러미에 열쇠 바이트 없음).
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS + `t38_restore` PASS.
- [ ] **Step 5: 커밋** `feat(server): 접수 열쇠 입구에 맡기기 · 되살리기에서 받기`

### Task 10: 0.5.0과 전체 시험

**Files:** Modify `Cargo.toml`, `Cargo.lock`, `tests/t01_smoke.rs`, `tests/t42_launcher.rs`, `tests/t43_switch.rs`, `src/testkit.rs`(필요하면 e2e 판)

- [ ] **Step 1:** 기대 판을 0.5.0으로 바꾼 시험 → FAIL 확인.
- [ ] **Step 2:** 버전 0.5.0. **Step 3:** 전체 `cargo test --locked --offline --no-fail-fast > $WS/full.log 2>&1` → 실패 0.
- [ ] **Step 4:** 로그 검사: 전체 시험 로그와 서버 로그 파일에 `홍시험`·`900101`이 없음(`grep -c` 0).
- [ ] **Step 5: 커밋** `chore(server): 0.5.0`

---

## Self-review 메모
- C 1-1~1-7, 2장, 3장, 4장(서버 쪽), 5장 → Task 2~9. C 6장은 계획 C·D.
- 입구 쪽 실제 장부 쓰기(C 4-1~4-6)는 계획 B. 서버는 가짜 장부로만 시험해요.
