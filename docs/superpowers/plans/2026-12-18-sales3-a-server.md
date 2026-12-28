# 판매 ③ 서식지 인쇄 — 계획 A: 서버 0.6.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 관리자가 넣은 비공개 칸 위치표를 서버가 검사·저장하고, 바탕 그림을 받아 두고, 장 확인·서식지 설정·접수에 붙는 인쇄 값을 PC에 내준다.

**Architecture:** 새 모듈 `src/forms/`(위치표 검사·장 지문 → 저장·읽기 → 바탕 그림 받기와 미리 받기 → 장 확인 → 설정 → PC 주소). 판매 ① `sales/img.rs`의 그림 규칙(앞 바이트 종류, 실패 기억, 한 번만 받기)을 같은 꼴로 쓰고, 접수(`slip/`)에는 선택 칸 `form` 하나를 더해요. 위치표 글은 받은 그대로 저장하고, 서버는 모양·한도만 봐요.

**Tech Stack:** Rust(axum, rusqlite, ring `digest::SHA256`, serde_json), 시험은 `testkit::TestServer` + `FakeWeb`.

**Spec:** `docs/superpowers/specs/2026-12-18-sales3-forms-design.md`(설계) · `docs/superpowers/specs/2026-12-18-sales3-contracts.md`(약속, 아래 'C'). 'C 1-1'은 약속 문서의 절이에요. 둘이 다르면 설계가 맞아요.

## Global Constraints

- 코드 이름 `forms`(C 앞 '코드 이름'): 모듈 `src/forms/`, 주소 `/pc/api/forms/…`, 그림 `/pc/forms/bg/{id}`.
- 새 상자(crate) 금지. SHA-256은 `ring::digest`.
- DB 판 6(`SCHEMA_VERSION = 6`, `schema_v6.sql`은 판 5에 **더하기만**), 새 바뀜 표 `TRACKED_V6 = ["forms_kit", "form_checks", "form_conf"]`, `slips`에 `form TEXT`.
- 진짜 칸 위치표·바탕 그림·그림 경로·제로노트 주소·사본 코드는 저장소 어디에도 없어요. 시험 위치표는 `pc/test/forms-kit.json`(지어낸 서식 4개), 시험 그림 경로는 모두 `t/`로 시작하고, 시험 제로노트 주소는 `https://zn.example.com`(testkit `SALES_DEMO_BASE`).
- 인쇄 값 `form`에 손님 값 열쇠(`name`·`phone`·`rrn`·`addr`·`cust`·`agent`로 시작)가 있으면 400(C 1-7). 로그·기록·오류 글에 위치표 칸 값·메모 글을 넣지 않아요(C 1-11).
- 버전 0.6.0(`Cargo.toml`, `Cargo.lock`, `t01_smoke`·`t41_update_fetch`·`t42_launcher`·`t43_switch`·`t47_real_ops`의 기대 값, `t39` 표 판 6).
- 서버 시험: `cd inventory/server && CARGO_INCREMENTAL=0 cargo test --locked --offline --test <이름> > $SP/<log> 2>&1`; 전체는 `$SP/run-full-chunks.sh <log>`(`--no-fail-fast`). 끝만 읽어요.
- `cargo fmt -p goodphone-core` 금지. 새 파일만 `rustfmt --edition 2021 <파일>`. 새 시험 clippy는 `--test <이름>`.
- 커밋 글은 한국어, `Tests:` 줄과 꼬리말 두 줄. 한 커밋 = 한 Task.

## Review Focus

1. **숫자처럼 생긴 서식 열쇠(`"10"`)** — 브라우저 `JSON.parse`는 정수 같은 열쇠를 맨 앞으로 옮겨 목록 차례가 바뀌어요. 열쇠는 영문 대문자로 시작해야 해요(`^[A-Z][A-Z0-9_]{1,39}$`, C 0-1). → Task 2 `doc_key_must_start_with_letter`.
2. **위치표 새 판에서 바뀌지 않은 장** — 장 지문이 같으니 확인 상태·옮긴 양이 그대로 이어지고, 바뀐 장만 '확인 전'이에요. 서식 차례만 바뀐 새 판도 그대로예요. → Task 5 `same_page_keeps_check_across_kits`.
3. **바탕 그림을 받는 중에 같은 그림을 PC 세 대가 동시에 달라고 함** — 바깥 부름은 한 번이에요(미리 받기와 화면 요청이 같은 자물쇠). → Task 4 `bg_same_id_fetched_once_with_prefetch`.
4. **제로노트 주소가 비었거나 다른 호스트로 넘겨줌** — 받지 않고 404, 실패를 기억해요. 그림 경로는 늘 제로노트 주소 아래예요(경로에 `..`·`//` 없음). → Task 4 `bg_no_source_404`, Task 2 `bg_path_rules`.
5. **직원이 남의 접수 인쇄 값을 접수번호로 달라고 함** — 404(있다는 것도 알리지 않아요). → Task 7 `staff_other_form_404`.

---

## 파일

| 파일 | 맡는 일 |
|---|---|
| `src/db/schema.rs` · `src/db/schema_v6.sql` | `to_v6`, `TRACKED_V6`, `SCHEMA_VERSION = 6` |
| `src/forms/mod.rs` | `FormsCtx`(위치표 기억, 그림 실패·자물쇠, 미리 받기 깃발·간격, 시작 확인 깃발) |
| `src/forms/kit.rs` | 위치표 검사 `check`, `KitInfo`, `bg_id`, `page_fp` |
| `src/forms/store.rs` | `forms_kit`·`form_checks`·`form_conf` 읽기·쓰기, 지금 위치표 기억 `loaded` |
| `src/forms/bg.rs` | 그림 자리·받기·`image`·미리 받기·셈 |
| `src/forms/api.rs` | PC 주소(C 2장) |
| `src/slip/body.rs` · `src/slip/store.rs` · `src/slip/create.rs` · `src/slip/api.rs` · `src/pc/slips.rs` | 접수 몸의 `form`, 저장, `SlipView.form`, `GET slips/{no}/form` |
| `src/error.rs` · `src/events.rs` · `src/limits.rs` · `src/config.rs` | 새 코드 4개 · 기록 2개 · 숫자 · `Timing.forms_gap` |
| `src/lib.rs` · `src/pc/mod.rs` · `src/http/mod.rs` · `src/ops/tick.rs` | `AppState.forms`, 주소 달기, 시작 미리 받기 |
| `src/testkit.rs` | `seed forms_demo` |
| `pc/test/forms-kit.json` · `pc/test/forms-kit-check.json` | 지어낸 위치표 · 서버와 화면이 함께 쓰는 검사 정답(계획 B도 읽어요) |
| `tests/t83_forms_schema.rs` … `tests/t90_forms_repo.rs` | 아래 Task마다 |

## 정한 것

- `forms_kit`: `id INTEGER PRIMARY KEY CHECK (id = 1)`, `v TEXT`, `body TEXT`, `docs INTEGER`, `pages INTEGER`, `bgs INTEGER`, `by_name TEXT`, `at INTEGER`, `chg`.
- `form_checks`: `doc TEXT`, `page INTEGER`, `fp TEXT`, `state TEXT CHECK (state IN ('todo','ok','fix'))`, `dx INTEGER`, `dy INTEGER`, `memo TEXT`, `by_name TEXT`, `at INTEGER`, `chg`, `PRIMARY KEY (doc, page, fp)`.
- `form_conf`: `kind TEXT CHECK (kind IN ('store_name','store_phone','agency'))`, `k TEXT`, `v TEXT`, `at INTEGER`, `chg`, `PRIMARY KEY (kind, k)`.
- 지금 위치표 기억: `FormsCtx.kit: Mutex<Option<(String /*v*/, i64 /*at*/, Arc<KitInfo>)>>`. 읽을 때마다 `SELECT v, at FROM forms_kit WHERE id = 1`로 견줘 다르면 `body`를 다시 검사해 바꿔요(되살리기 뒤에도 맞아요). DB의 글이 검사에 걸리면(손으로 고친 DB) 위치표가 없는 것으로 봐요.
- 장 지문: `serde_json::to_string(&page_value)`(열쇠는 BTreeMap 차례)의 SHA-256 16진 앞 16자. 그림 번호: 그림 경로 글 그대로의 SHA-256 16진 64자.
- 바탕 그림 자리: `<data>/sales/forms/<id 앞 2자>/<id>`. 받기는 `st.sales.web.get(url, FORMS_BG_MAX)`.
- 미리 받기 간격은 `cfg.timing.forms_gap`(진짜 `FORMS_BG_GAP_MS`, testkit 0).

---

### Task 1: DB 판 6

**Files:** Create `src/db/schema_v6.sql`; Modify `src/db/schema.rs`; Test `tests/t83_forms_schema.rs`(+ `t39`의 표 판 숫자)

**Interfaces:** Produces 표 `forms_kit`·`form_checks`·`form_conf`, `slips.form`, `schema::TRACKED_V6: [&str; 3]`, `SCHEMA_VERSION = 6`.

- [ ] **Step 1: 실패하는 시험** — `fresh_db_is_v6`(새 DB `user_version` 6, 세 표의 `PRAGMA table_info` 열이 '정한 것' 그대로, `slips`에 `form`), `v5_upgrades_keeping_slips`(판 5 DB에 `slips` 한 줄 → 열기 → 판 6, 그 줄의 `form`은 NULL), `forms_tables_tracked`(세 표에 줄을 넣으면 `chg`가 생기고 10분 백업 꾸러미에 나옴 — t36 도우미), `forms_kit_one_row`(`id = 2` 넣기는 실패), `form_checks_no_delete`(지우기 금지 트리거).
- [ ] **Step 2:** `--test t83_forms_schema` → 판이 5라서 FAIL.
- [ ] **Step 3:** `V6_SQL`·`to_v6`(`to_v5` 꼴: SQL → `TRACKED_V6` 트리거 → `FULL_AFTER_SCHEMA = '6'`), `tracked()`에 `TRACKED_V6` 잇기, `STEPS`에 `to_v6`.
- [ ] **Step 4:** t83 · `t03_db` · `t36_backup_delta` · `t39` · `t58_schema_v2` · `t74_slip_schema` PASS(판 숫자를 기대하는 줄만 6으로).
- [ ] **Step 5: 커밋** `feat(server): 판매 ③ DB 판 6 (forms_kit · form_checks · form_conf · slips.form)`

### Task 2: 위치표 검사와 장 지문 (C 0-1 · 0-2 · 1-1)

**Files:** Create `src/forms/mod.rs`, `src/forms/kit.rs`, `pc/test/forms-kit.json`, `pc/test/forms-kit-check.json`; Modify `src/lib.rs`(`pub mod forms`), `src/limits.rs`; Test `tests/t84_forms_kit.rs`

**Interfaces:**
- `pub struct KitInfo { pub v: String, pub store_fmt: String, pub docs: usize, pub pages: usize, pub bgs: BTreeMap<String, String> /* 그림 경로 → 번호 */, pub ids: BTreeSet<String>, pub fps: BTreeMap<String, Vec<String>> /* 서식 → 장 지문 */ }`
- `pub struct KitFault { pub field: String, pub msg: &'static str }`, `pub fn check(text: &str) -> Result<KitInfo, KitFault>`, `pub fn bg_id(path: &str) -> String`, `pub fn page_fp(page: &Value) -> String`.
- `limits.rs`: `FORMS_DOCS_MAX = 300`, `FORMS_DOC_PAGES_MAX = 20`, `FORMS_PAGES_MAX = 1000`, `FORMS_PAGE_ITEMS_MAX = 300`, `FORMS_ITEMS_MAX = 20_000`, `FORMS_RULES_MAX = 500`, `FORMS_BG_MAX: u64 = 8_388_608`, `FORMS_BG_FAIL_MS = 600_000`, `FORMS_BG_GAP_MS = 1_000`, C 0-2의 글 길이(`FORMS_NAME_MAX = 80`, `FORMS_K_MAX = 200`, `FORMS_COL_MAX = 40`, `FORMS_PATH_MAX = 200`, `FORMS_FMT_MAX = 40`).
- 오류 글(서버·화면 같음): `"위치표 파일이 아니에요"`(`kind`), `"모르는 열쇠예요"`, `"꼭 있어야 해요"`, `"모양이 틀렸어요"`, `"너무 길어요"`, `"너무 많아요"`, `"범위를 벗어났어요"`, `"그림 경로가 틀렸어요"`, `"없는 서식이에요"`, `"통신사가 서식과 달라요"`, `"정규식을 열 수 없어요"`(화면만).
- `forms-kit.json`(지어낸 것): `v "t-1"`, `store_fmt "굳폰 {매장}"`, 서식 `SKT_NEW`(SKT, 2장: 0장 칸 12개 — 글자·`=글`·`?mnp`·`#box`·`#gr`·`#ng` 칠·`plan~`·`a>b,c>=글` 모두 한 번씩, 1장 `{"if": "minor"}`), `SKT_Y_NEW`(SKT, `youth: true`, 1장), `SKT_INS`(SKT, `only: ["ins"]`, 1장), `SKBW_SUB`(WSKB, 1장, `{"top": 40}`); 그림 경로 `t/skt/a_01.jpg?260101` 꼴 5개(둘은 같은 그림); 규칙 5줄(`["SKT","*","*","SKT_NEW","!youth"]`, `["SKT","*","*","SKT_Y_NEW","youth"]`, `["SKT","*","*","SKT_INS","ins:."]`, `["SKT","new","gs","SKT_NEW","hal"]`(겹침), `["WSKB","*","*","SKBW_SUB",""]`).
- `forms-kit-check.json`: `{"cases": [{"name", "set": {"<점 경로>": 값}, "del": ["<점 경로>"], "raw": "<글>"?, "js_only": bool?, "fault": null | {"field", "msg"}}…]}`. 바탕은 `forms-kit.json`. 점 경로의 숫자 조각은 배열 자리예요. `raw`가 있으면 그 글을 그대로 검사해요.

- [ ] **Step 1: 정답 파일** — 30줄 넘게: 바탕 통과 · `kind` 틀림 · 맨 위 모르는 열쇠 · `v` 빈 글·41자·`a b` · `store_fmt` 없음·41자 · 서식 열쇠 `skt`·`A`·`10`(`doc_key_must_start_with_letter`) · 서식 안 모르는 열쇠 · `car` `SKB`(모양) · `only` 빈 배열·11개·`INS` · 장 0개·21개 · 장 길이 1·4 · 장 설정 `top` 401·`{"x":1}` · 칸 길이 5·9 · `x` `"1"`·−51·2001·`NaN` 대신 `1e999`(`raw`) · `a` `"x"` · `k` 빈 글·201자 · `b` 201자 · `col` 41자 · 그림 경로 `/t/a.jpg`·`t/../a.jpg`·`t//a.jpg`·`t/a.jpg?`·`t/a b.jpg`·201자(`bg_path_rules`) · 규칙 길이 4 · 규칙 서식 없음("없는 서식이에요") · 규칙 통신사 `KT`인데 서식 `SKT`("통신사가 서식과 달라요") · 규칙 유형 `move` · 조건 201자 · 정규식 `ins:(`(`js_only`, "정규식을 열 수 없어요") · JSON 아님(`raw` `"{"`, field `""`, "모양이 틀렸어요").
- [ ] **Step 2: 실패하는 시험** — `check_matches_shared_cases`(`js_only`가 아닌 줄 모두: `check` 결과의 `field`·`msg`가 `fault`와 같음, `fault: null`이면 `Ok`), `info_counts`(바탕: 서식 4, 장 5, 그림 번호 4, `fps["SKT_NEW"].len() == 2`), `fp_stable_and_sensitive`(같은 장은 같은 지문, 칸 하나의 `x`를 0.5 바꾸면 다름, 장 설정 열쇠 차례가 달라도 같음), `bg_id_is_sha256_hex`, `counts_limits`(칸 20,001개 → `field "docs"`, "너무 많아요").
- [ ] **Step 3:** `--test t84_forms_kit` → FAIL(모듈 없음).
- [ ] **Step 4: 구현** — `serde_json::from_str::<Value>` 뒤 손으로 걸어요. 글 길이는 `chars().count()`. 수는 `as_f64()`가 유한하고 범위 안. 처음 걸린 것 하나만 돌려줘요.
- [ ] **Step 5:** PASS.
- [ ] **Step 6: 커밋** `feat(server): 서식지 위치표 검사 · 장 지문 + 화면과 같은 정답 파일`

### Task 3: 위치표 저장·읽기 주소

**Files:** Create `src/forms/store.rs`, `src/forms/api.rs`, `src/forms/bg.rs`(`bg_path`·`counts`만); Modify `src/forms/mod.rs`, `src/lib.rs`(`AppState.forms: Arc<forms::FormsCtx>`), `src/pc/mod.rs`, `src/error.rs`, `src/events.rs`; Test `tests/t85_forms_api.rs`

**Interfaces:**
- `error.rs`: `Code::FormsNoKit`(`forms_no_kit`, 404) · `FormsKitBad`(`forms_kit_bad`, 400) · `FormsStale`(`forms_stale`, 409) · `FormsNoForm`(`forms_no_form`, 404), 글은 C 3장 그대로.
- `events.rs`: `FORMS_KIT = "forms_kit"`, `FORMS_CHECK = "forms_check"`.
- `store`: `pub fn kit_put(tx: &Transaction, text: &str, info: &KitInfo, by: &str, now: i64) -> rusqlite::Result<()>`, `pub fn kit_row(c: &Connection) -> rusqlite::Result<Option<KitRow>>`(`KitRow { v, body, docs, pages, bgs, by_name, at }`), `pub fn loaded(st: &St) -> Result<Option<Arc<KitInfo>>, ApiError>`(기억 규칙은 '정한 것').
- `api`: `kit_get(SalesGet, Q)`, `kit_put(Result<AdminWrite, ApiError>, Body)`, `status(SalesGet)`.

- [ ] **Step 1: 실패하는 시험** — `no_kit_404`(`GET forms/kit` → 404 `forms_no_kit`), `put_then_get`(관리자 `PUT` 바탕 → `{"v":"t-1","docs":4,"pages":5,"bgs":4}`, `GET` → `kit_text`가 보낸 글과 **바이트까지** 같음, `fps`·`bgs` 모양 C 2장), `have_same`(`?have=t-1` → `{"v":"t-1","same":true}`만), `bad_kit_400_field`(규칙 서식 없음 → 400 `forms_kit_bad`, `field`, 글에 "없는 서식이에요"), `put_admin_only`(개통실 403, 직원 403), `put_too_big_413`(1MB 넘는 몸), `put_records_event`(`forms_kit` 기록 `data` = `{"v","docs","pages","bgs"}`, 칸 글이 기록에 없음), `staff_can_read`(직원 세션 `GET forms/kit` 200), `status_shape`(위치표 없을 때 `{"kit":null,"bg":{"all":0,"have":0,"failed":0,"fetching":false},"checks":{"ok":0,"fix":0,"todo":0}}`, 넣은 뒤 `kit.v`·`by`·`docs`·`pages`, `checks.todo` 5), `new_kit_replaces`(두 번째 판을 넣으면 `GET`이 새 글).
- [ ] **Step 2:** `--test t85_forms_api` → FAIL.
- [ ] **Step 3: 구현** — 주소 `GET/PUT /forms/kit`, `GET /forms/status`(`/pc/api` 안). `PUT` 몸은 `ApiJson::read_max(body, JSON_MAX)`가 아니라 **글로** 읽어요(받은 글 그대로 저장해야 해서 `axum::body::to_bytes` + UTF-8 확인, 1MB 넘으면 413 `too_large`). 저장 뒤 기억을 비워요(미리 받기 부르기는 Task 4가 더해요). `status`의 `bg`는 `bg::counts`(이 Task에서는 실패 0·`fetching` 거짓), `checks`는 모두 `todo`(Task 5가 바꿔요).
- [ ] **Step 4:** PASS.
- [ ] **Step 5: 커밋** `feat(server): 서식지 위치표 넣기 · 읽기 · 상태 주소`

### Task 4: 바탕 그림 받기와 미리 받기

**Files:** Create `src/forms/bg.rs`; Modify `src/forms/mod.rs`, `src/forms/api.rs`, `src/http/mod.rs`, `src/config.rs`(`Timing.forms_gap`), `src/testkit.rs`(Opts 기본 0), `src/ops/tick.rs`; Test `tests/t86_forms_bg.rs`

**Interfaces:**
- `FormsCtx`에 더함: `{ fail: Mutex<HashMap<String, i64>>, busy: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>, fetching: AtomicBool, booted: AtomicBool }`(실패 기억은 `sales/img.rs`의 `ImgState`와 같은 꼴, 1000개까지).
- `bg`: `pub fn bg_path(data_dir: &Path, id: &str) -> PathBuf`, `pub fn bg_url(base: &str, path: &str) -> Option<String>`(`base`가 비면 `None`; `base.trim_end_matches('/') + "/" + path`; 판매 ① `web::img_url`의 호스트 검사와 같은 규칙), `pub async fn image(st: &St, id: &str) -> Result<(Vec<u8>, &'static str), ApiError>`, `pub fn start_prefetch(st: &St) -> bool`, `pub fn counts(st: &St, info: &KitInfo, now: i64) -> (usize, usize, usize)`(all, have, failed), `pub async fn boot_check(st: &St)`(처음 한 번만: 위치표가 있고 없는 그림이 있으면 `start_prefetch`).
- 주소: `GET /pc/forms/bg/{id}`(API 층 밖, `/pc/sales/img`와 같은 자리, `SalesGet`, `nosniff`), `POST /pc/api/forms/bg/fetch`(`OfficeWrite`, 위치표 없으면 404 `forms_no_kit`, → `{"started": bool}`).
- `tick`: 단계 `forms_boot`(한 번만 `boot_check`).

- [ ] **Step 1: 실패하는 시험** — 시험 그림은 시험이 만든 PNG(1×1)와 JPEG 머리 바이트 몇 개예요.
  - `bg_fetch_once_then_file`(위치표 넣기 전에 가짜 웹에 그림 등록 → 미리 받기 끝날 때까지 기다림(`status.bg.fetching == false`) → 파일 4개, `GET /pc/forms/bg/<id>` 200 `image/png`·`nosniff`, 다시 달라고 해도 바깥 부름 수 그대로).
  - `bg_unknown_id_404`(위치표에 없는 64자 번호 · 63자 · 대문자 → 404/400).
  - `bg_wrong_type_404_not_saved`(HTML 글 → 404, 파일 없음, 10분 안에는 다시 부르지 않음, `ts.advance(10분)` 뒤에는 다시 부름).
  - `bg_too_big_404`(8MB + 1바이트 → 404).
  - `bg_no_source_404`(제로노트 주소 빔 → 미리 받기는 바깥 부름 0, 그림 404).
  - `bg_same_id_fetched_once_with_prefetch`(가짜 웹 300ms 늦춤, 미리 받기 시작 + 같은 번호 요청 3개 동시 → 그 그림 바깥 부름 1).
  - `prefetch_one_at_a_time_skips_failed`(그림 4개 중 하나 실패 → 한 번 돌기에서 그 그림 부름 1, 나머지 3장 받음, `status.bg = {"all":4,"have":3,"failed":1,"fetching":false}`).
  - `fetch_button`(`POST forms/bg/fetch` 개통실 → `{"started":true}`, 도는 중 다시 → `false`, 직원 403, 위치표 없으면 404).
  - `boot_prefetch_once_from_tick`(그림 파일을 지운 서버 `restart` → `ts.tick()` 두 번 → 미리 받기 한 번만 시작, 파일이 다시 생김).
  - `staff_can_get_bg`(직원 세션 200, 세션 없음 401·`nosniff`).
- [ ] **Step 2:** `--test t86_forms_bg` → FAIL.
- [ ] **Step 3: 구현** — `image`는 `sales::img::image`와 같은 차례(번호 모양 → 파일 → 지금 위치표의 번호인지 → 실패 기억 → 번호 자물쇠 → 다시 파일 → `spawn_blocking` 받기). 미리 받기는 `fetching`을 `compare_exchange`로 잡은 하나의 `tokio::spawn`: 그림 번호 차례(경로 차례)로 파일이 없는 것만 `image`와 같은 받기 함수를 부르고, 한 장 뒤 `timing.forms_gap`만큼 쉬고, 그 돌기에서 실패한 번호는 건너뛰어요. 로그는 `forms_bg` 줄에 결과 종류만(주소·경로 없음).
- [ ] **Step 4:** PASS + `t72_sales_api`(그림 규칙을 나눠 쓰면) PASS.
- [ ] **Step 5: 커밋** `feat(server): 서식지 바탕 그림 받기 · 뒤에서 미리 받기`

### Task 5: 장 확인

**Files:** Modify `src/forms/store.rs`, `src/forms/api.rs`, `src/pc/mod.rs`; Test `tests/t87_forms_checks.rs`

**Interfaces:**
- `store`: `pub fn checks_live(c: &Connection, info: &KitInfo) -> rusqlite::Result<Vec<Value>>`(C 1-8 줄, 살아 있는 것만, 서식·장 차례), `pub fn check_put(tx, doc: &str, page: i64, fp: &str, state: &str, dx: i64, dy: i64, memo: &str, by: &str, now: i64) -> rusqlite::Result<(Value, bool /*바뀜*/)>`, `pub fn check_counts(c, info) -> (ok, fix, todo)`.
- 주소: `GET /forms/checks`(`SalesGet`), `PUT /forms/checks/{doc}/{page}`(`OfficeWrite`, 몸 `{"fp","state","dx","dy","memo"}`).

- [ ] **Step 1: 실패하는 시험** — `put_ok_then_list`(개통실 `PUT SKT_NEW/0` `{"fp":<그 장 지문>,"state":"ok","dx":0,"dy":-2,"memo":""}` → C 1-8 한 줄(`by` = 그 이름), `GET` 줄 1개, `status.checks` `{"ok":1,"fix":0,"todo":4}`), `stale_fp_409`(다른 지문 → 409 `forms_stale`), `unknown_page_404`(`SKT_NEW/5`, `NOPE/0`), `bad_values_400`(`state` `"done"`, `dx` 201, `dy` 1.5, 메모 201자 → `field`), `same_body_no_event`(같은 몸 두 번 → 기록 `forms_check` 하나, `chg` 그대로), `event_has_no_memo`(메모 글이 기록에 없음), `same_page_keeps_check_across_kits`(새 판: `SKT_NEW` 0장 그대로·1장 칸 하나 바꿈·서식 차례 바꿈 → 0장은 `ok`·`dy -2` 그대로, 1장은 줄 없음(=확인 전), 옛 줄은 DB에 남음), `staff_cannot_put`(403), `no_kit_404`.
- [ ] **Step 2:** FAIL. **Step 3:** 구현(바뀜 판단은 `state`·`dx`·`dy`·`memo` 넷). **Step 4:** PASS.
- [ ] **Step 5: 커밋** `feat(server): 서식지 장 확인 (맞음 · 고칠 것 · 옮기기)`

### Task 6: 서식지 설정

**Files:** Modify `src/forms/store.rs`, `src/forms/api.rs`, `src/pc/mod.rs`; Test `tests/t88_forms_conf.rs`

**Interfaces:**
- `store`: `pub fn conf_get(c: &Connection) -> rusqlite::Result<Value>`(C 1-9: `stores` = 쓰는 위치 전부(`sort, name` 차례), `agencies` = `slip::names::agencies(c)`의 켜진 대리점마다 `{"name","form"}`), `pub fn conf_put(tx, body: &Value, now: i64) -> Result<(Value /*before*/, Value /*after*/), ApiError>`.
- 주소: `GET /forms/conf`(`SalesGet`; 답에 `"here"`를 더해요: 직원 세션이면 ② 접수와 같은 규칙(`work::current` → 일하는 중이고 위치가 있으면 그 `place_id`), 아니면·모르면 `null`. 인쇄 창의 매장 기본값이에요), `PUT /forms/conf`(`AdminWrite`).

- [ ] **Step 1: 실패하는 시험** — `conf_lists_places_and_agencies`(창동·다산 + 대리점 `SK|AB`·`KT|CD` → 빈 값으로 나옴), `put_and_get`(매장 `form_name` `"굳폰 시험점"`, `phone` `"02-000-0000"`, 대리점 `SK` `AB` `form` `"에이비"` → 그대로), `clear_keeps_row`(빈 글로 바꾸면 `""`, 표 줄은 남음), `unknown_place_400`(`place_id` 999 → 400 `field "stores.0.place_id"`), `unknown_agency_400`, `too_long_400`(41자·21자 → `field`), `put_admin_only`(개통실 403), `here_for_staff`(창동에 출근한 직원 → `here` = 창동 번호, 개통실 → `null`, 출근 안 한 직원 → `null`), `put_records_settings_changed`(`what: "forms_conf"`, `before`·`after` 200자까지), `staff_can_read`.
- [ ] **Step 2:** FAIL. **Step 3:** 구현(바뀐 칸만 쓰기, 기록은 바뀐 게 있을 때 한 번). **Step 4:** PASS.
- [ ] **Step 5: 커밋** `feat(server): 서식지 설정 (매장 서식지 이름 · 매장 전화 · 대리점 서식지 이름)`

### Task 7: 접수에 붙는 인쇄 값

**Files:** Modify `src/slip/body.rs`, `src/slip/store.rs`, `src/slip/create.rs`, `src/slip/api.rs`, `src/pc/slips.rs`, `src/pc/mod.rs`; Test `tests/t89_slip_form.rs`

**Interfaces:**
- `body`: `SlipBody.form: Option<String>`(검사한 뒤 다시 쓴 JSON 글), `fn read_form(v: Option<&Value>) -> Result<Option<String>, ApiError>`(C 1-7: 열쇠 아홉 개만, `docs` 1~40개 서식 열쇠 꼴, `age` `성인`·`청소년`, `date` `YYYY-MM-DD`, `vals`·`n` 열쇠 `^[A-Za-z][A-Za-z0-9]{0,15}$`·값 200자 글, `c` 열쇠 `^[A-Za-z0-9]{1,16}$`·참거짓, 개수 200·100·20, `card_info` 200자, `kit_v` 0-1 꼴, 다시 쓴 글 8KB; 손님 열쇠 막기 → 모두 400 `bad_request` `field: "form"`).
- `store`: `NewSlip.form: Option<String>`, `pub fn form_of(c, no: &str) -> rusqlite::Result<Option<(String /*by_name*/, Option<String>)>>`, `view`에 `"form": bool`.
- `api`: `pub async fn form(st: &St, who: &Who, no: String) -> Result<Value, ApiError>`(직원은 자기 것만, 아니면 404 `not_found`; 값 없음 404 `forms_no_form`; → `{"form": …}`). PC 주소 `GET /slips/{no}/form`.

- [ ] **Step 1: 실패하는 시험** — `form_saved_and_returned`(PC 직원 접수에 C 1-7 예 → `GET slips/{no}/form` 같은 값, `GET slips/{no}`의 `slip.form == true`), `no_form_404`(앱 접수 → `forms_no_form`, `slip.form == false`), `staff_other_form_404`(다른 직원 접수 → 404 `not_found`), `office_reads_all`, `form_customer_key_400`(`vals.name`·`vals.phoneX`·`n.AddrA`·`vals.custKind` 각각 → 400 `field "form"`), `form_bad_shape_400`(모르는 열쇠 `extra` · `docs` 빈 배열·41개 · `age` `어린이` · `c.mnp` `1` · 값 201자 · 값 열쇠 201개 · 8KB 넘음), `same_req_keeps_first_form`(같은 `req`에 다른 `form` → 처음 것), `app_body_with_form_ok`(앱 주소도 `form`을 받아 저장), `form_not_in_ledger_row`(가짜 장부 줄에 `form` 값이 없음).
- [ ] **Step 2:** FAIL. **Step 3:** 구현(`top.only`에 `"form"`; 저장은 `slips.form`; 몸 크기 한도는 그대로 32KB; `slip-check.json`은 바꾸지 않아요). **Step 4:** PASS + `t75`·`t79`·`t81` PASS.
- [ ] **Step 5: 커밋** `feat(server): 접수에 인쇄 값 form 붙이기 · 다시 인쇄 읽기`

### Task 8: e2e 씨앗과 저장소 지킴

**Files:** Modify `src/testkit.rs`; Create `tests/t90_forms_repo.rs`

**Interfaces:** testkit 명령 `seed forms_demo`(→ 그림 수 글): `forms-kit.json`을 `include_str!("../pc/test/forms-kit.json")`로 넣고, `SALES_DEMO_BASE + "/" + 경로`마다 시험이 만든 960×1390 회색 PNG(흰 바탕에 테두리 한 줄, 바이트는 시험 안에서 만듦)를 가짜 웹에 등록하고, 미리 받기가 끝날 때까지 기다려요(30초). 매장 전화 `"02-000-0000"`, 대리점 `SK|AB` 서식지 이름 `"에이비"`도 넣어요. 명령 `forms bg_drop <n>`(→ `"ok"`): 경로 차례 `n`번째 그림의 가짜 웹 답을 지우고(이제 실패), 서버의 그 파일과 실패 기억을 지워요(계획 B의 '못 받은 그림' e2e용).

- [ ] **Step 1: 실패하는 시험** — `seed_forms_demo_ready`(`command("seed sales_demo")` → `seed slips_demo` → `seed forms_demo` → `"4"`, `status.bg.have == 4`), `repo_has_no_real_kit`(`git ls-files` 중 `"kind"`가 `"gp-forms"`인 JSON은 `pc/test/forms-kit.json`뿐이고 서식 10개 이하, 모든 그림 경로가 `t/`로 시작), `bg_drop_makes_404`(`forms bg_drop 0` 뒤 그 번호 404, 나머지 200), `repo_has_no_form_images`(`git ls-files`에 `.jpg`·`.jpeg`·`.webp` 없음, `pc/` 안 `.png`는 없음).
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS.
- [ ] **Step 5: 커밋** `test(server): 서식지 e2e 씨앗 · 진짜 위치표·그림이 저장소에 없는지`

### Task 9: 0.6.0과 전체 시험

**Files:** Modify `Cargo.toml`, `Cargo.lock`, `tests/t01_smoke.rs`, `tests/t41_update_fetch.rs`, `tests/t42_launcher.rs`, `tests/t43_switch.rs`, `tests/t47_real_ops.rs`

- [ ] **Step 1:** `t01_smoke` 기대 값을 `"0.6.0"`으로 → FAIL 확인.
- [ ] **Step 2:** `Cargo.toml` `version = "0.6.0"` → `cargo build --locked --offline`이 막히면 `Cargo.lock`의 그 줄만 고쳐요. 나머지 시험 파일의 `0.5.0`을 `0.6.0`으로(0.4.0 이하를 기대하는 줄은 그대로).
- [ ] **Step 3:** 전체 시험 `$SP/run-full-chunks.sh $SP/a9-full.log`(run_in_background) → 실패 0. `t17_no_leak`(새 주소가 금지 키를 내놓지 않음)·`t18_commands`(새 `seed forms_demo`·`forms bg_drop` 명령 목록)를 함께 봐요.
- [ ] **Step 4: 커밋** `chore(server): 0.6.0` (Tests 줄에 전체 결과 수)

---

## 계획 B가 쓰는 것 (넘겨주기)

- 주소와 답 모양은 C 2장 그대로. 지금 위치표: `GET /pc/api/forms/kit?have=<v>` → `{v, kit_text, fps, bgs}` 또는 `{v, same: true}`; 그림 `/pc/forms/bg/<번호>`.
- 정답 파일 `pc/test/forms-kit.json`·`pc/test/forms-kit-check.json`(화면의 `checkKit`도 같은 결과를 내야 해요, `js_only` 줄 포함).
- e2e 씨앗 `seed forms_demo`(앞에 `seed sales_demo`·`seed slips_demo`).
