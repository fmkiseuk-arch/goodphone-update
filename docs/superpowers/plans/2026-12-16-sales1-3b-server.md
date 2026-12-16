# 굳폰 판매 ① 계획 3B: 서버 (제로노트 자료 받기 · 관리 값 · 그림 · 상세 · 직원 로그인) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 재고 서버가 제로노트 자료를 매일 받아 자료 묶음(약속 1-1)으로 보관하고, 관리 값·상세·그림과 함께 앱과 PC에 주고, 매장 PC 직원 로그인을 받게 해요.

**Architecture:** 새 `sales` 모듈이 바깥 HTTP(`SalesWeb` 틀, 진짜는 `ureq`, 시험은 가짜)로 제로노트를 부르고, 순수 함수(`parse`·`diff`)가 답을 자료 묶음과 달라진 것으로 바꿔요. 받기는 tick이 시작시키는 막는 일 하나(`spawn_blocking`)이고, 자료 묶음은 DB 밖 gzip 파일, 관리 값·주소는 바뀜 번호가 붙는 DB 표(10분 백업에 들어가요), 받기 기록·그림 등록·색상은 DB 표예요. 직원 로그인은 개통실 로그인 차례를 그대로 쓰고 문지기에 '직원 받음' 한 칸을 더해요.

**Tech Stack:** Rust(axum 0.8, rusqlite, ureq 3.5 rustls, tokio, flate2, sha2) — 새 상자 없음(오프라인 빌드). 출퇴근 입구 Code.gs(ES5) 알림 한 줄.

**Spec:** 뜻은 [`docs/superpowers/specs/2026-12-16-sales1-consult-design.md`](../specs/2026-12-16-sales1-consult-design.md)(아래 '설계') 5-0~5-2·5-5·5-6, 모양은 [`docs/superpowers/specs/2026-12-16-sales1-contracts.md`](../specs/2026-12-16-sales1-contracts.md)(아래 '약속') 0~4장. 받기 규칙의 정본은 사본 `03_data`(`refreshData_`·`diffData_`·`cardTxt_`)와 `08_extra`(`getPlanInfo`·`getWiredInfo`·`getDevCard`)예요(저장소 밖).

**이 계획이 만들지 않는 것**

| 무엇 | 어느 계획 |
|---|---|
| 계산 파일 `sales-calc.js`(카드 실적 구간·보험 줄·부가 칸 규칙 포함) | 3A |
| `files.rs`에 계산 파일 넣기 | 3A Task 2 |
| PC [상담]·[자료] 화면(가게 처음 값 [파일로 넣기] 포함), 직원 로그인 화면 | 3C |
| 앱 상담 화면 | 3D |

## Global Constraints

- **공개 저장소예요.** 제로노트 주소(사이트 이름 포함)·제로노트 실제 답·사본 코드 원문은 저장소에 넣지 않아요. 시험의 사이트 주소는 `https://zn.example.com`이고, 시험 답은 **지어낸 JSON**이에요(상품 이름은 실제와 비슷해도 돼요). 부르는 이름(`get_device_list.php` 등)과 칸 이름은 코드에 들어가도 돼요.
- 제로노트 주소 글은 로그·기록(`events`)·오류 글·화면 답 어디에도 나가지 않아요(관리자의 `GET /pc/api/sales/source`만 빼고). 로그에는 부르는 이름(`get_device_list`)과 결과 종류만 적어요.
- 새 상자(crate)를 더하지 않아요(정규식도 손으로). `cargo fmt`는 `inventory/server` 안에서만 돌려요(`goodphone-core`·`goodphone-client`는 안 돼요).
- 바깥 HTTP: `https`만, 넘겨주기 없음(`max_redirects(0)`), 쿠키 없음, `User-Agent: goodphone-inventory/<서버 판>`, 부름 하나 20초, 답 8MB까지(약속 0-2·0-3·0-5).
- 시각은 `st.clock`만 써요(시험 시계). KST 날짜는 `clock::kst_date`.
- 출퇴근 입구 `Code.gs`: ES5, 백틱 없음, `doPost` 도우미 이름은 `_`로 끝나요.
- 시험 명령
  - 서버 전체: `cd inventory/server && CARGO_INCREMENTAL=0 cargo test --locked --offline --no-fail-fast > <작업 폴더>/server.log 2>&1` 뒤 `grep '^test result' <작업 폴더>/server.log`(모두 `0 failed`)
  - 한 묶음: `cd inventory/server && CARGO_INCREMENTAL=0 cargo test --locked --offline --test <이름>`
  - 출퇴근: `cd attendance && node --test test/*.test.js`
- 커밋: Task마다 하나, 한국어 제목 + `feat(판매):` 앞머리, 본문에 `Tests:` 줄, 끝에 세션 꼬리말. `git add`는 Task에 적은 경로만.

## Review Focus

1. **다른 PC로 되살린 뒤**: DB(받기 기록)는 돌아왔는데 자료 묶음 파일이 없어요. 그날 '이미 받았음'으로 보고 하루 종일 자료가 없으면 안 돼요 → 마지막 성공 판의 파일이 없으면 바로 받을 때예요(Task 7 `due_restored_file_missing`).
2. **서버를 받기 도중에 끄면**: `running` 기록이 남아 다시는 받지 않거나, 겹쳐 받으면 안 돼요 → 켤 때 `failed`로 바꾸고(Task 6 `restart_marks_running_failed`), 메모리 표시로 한 번에 하나만(Task 6 `fetch_twice_gives_same_run`).
3. **제로노트가 일부만 빈 답**(한 통신사 단말 0개, 카드 0개, 유선 종류 하나 0개): 상담 화면에서 통신사가 통째로 사라지면 안 돼요 → 그 부분만 앞 판 것을 쓰고 `notes`·`cv`로 알려요(Task 6 `empty_list_uses_previous`).
4. **직원 세션으로 재고 주소 두드리기**: 직원 쿠키로 지금 있는 PC 주소가 하나라도 열리면 안 돼요 → t32에 직원 줄을 더해 모든 주소를 돌려 봐요(Task 10 `staff_cookie_forbidden_everywhere_but_sales`).
5. **그림 주소로 서버를 아무 데나 부르게 하기**: 화면이 준 글로 바깥을 부르면 안 돼요 → 등록된 번호만, `https`·기본 포트·이름 호스트만(IP 숫자·`localhost`·안쪽 이름 막기), 실패는 10분 기억, 같은 번호는 한 번만(Task 2 `img_url_rules`, Task 8 `img_unknown_id_404`·`register_rejects_http_and_ports`·`img_same_id_fetched_once`).

---

## 파일

| 파일 | 할 일 |
|---|---|
| `inventory/server/src/db/schema_v3.sql` (새) | 판매 표 여섯 개 |
| `inventory/server/src/db/schema.rs` | `SCHEMA_VERSION` 3, `TRACKED_V3`, `to_v3`(표·트리거·처음 관리 값·전체 백업 표시) |
| `inventory/server/src/sales/mod.rs` (새) | 모듈 뿌리, `SalesCtx`(바깥 HTTP·받는 중 표시·자료 기억·상세 기억), 통신사 목록 상수 |
| `inventory/server/src/sales/web.rs` (새) | `SalesWeb` 틀, 진짜 `HttpWeb`, 부르는 주소 만들기, 그림 주소 고르기 |
| `inventory/server/src/sales/fake.rs` (새) | 시험용 `FakeWeb`(주소마다 답·실패·부른 수) |
| `inventory/server/src/sales/text.rs` (새) | 사본 `str_`·`num_`·`cardTxt_`와 상세 글 바꾸기(손으로 쓴 정규식 대신) |
| `inventory/server/src/sales/parse.rs` (새) | 제로노트 답 → 자료 묶음 조각(통신사·유선·카드 상세·색상·상세 셋) |
| `inventory/server/src/sales/diff.rs` (새) | 앞 판과 새 판 비교 → 달라진 것(약속 1-7) |
| `inventory/server/src/sales/newitems.rs` (새) | 새 항목 보이기 = N인 통신사의 새 부가·보험·카드·유선을 `hide`에 더하기(약속 1-2) |
| `inventory/server/src/sales/store.rs` (새) | 받기 기록·달라진 것·관리 값·주소·그림 등록·색상·단말 번호 표와 자료 묶음 파일 |
| `inventory/server/src/sales/admin_vals.rs` (새) | 관리 값 아홉 키의 모양 검사(약속 3-5) |
| `inventory/server/src/sales/fetch.rs` (새) | 받기 한 번(부르기·다시 하기·멈추기·앞 판 쓰기·색상·그림 등록·저장·알림) |
| `inventory/server/src/sales/due.rs` (새) | 받을 때인지(순수 함수) |
| `inventory/server/src/sales/detail.rs` (새) | 상세 셋(받아 6시간 기억) |
| `inventory/server/src/sales/img.rs` (새) | 그림: 등록된 번호만 처음 달라고 할 때 받아 파일로 |
| `inventory/server/src/sales/api.rs` (새) | 앱·PC 처리기 |
| `inventory/server/src/sales/seed.json` (새) | 처음 관리 값(지어낸 최소 값, 가게 값 아님) |
| `inventory/server/src/lib.rs` · `src/main.rs` · `src/testkit.rs` · `tests/t01_smoke.rs` | `Parts`·`AppState`에 `sales_web`/`sales` |
| `inventory/server/src/limits.rs` · `src/error.rs` · `src/events.rs` | 상수·실패 코드·기록 종류 |
| `inventory/server/src/ops/tick.rs` | `sales` 일 |
| `inventory/server/src/api_v1.rs` · `src/pc/mod.rs` · `src/http/mod.rs` | 주소 |
| `inventory/server/src/pc/gate.rs` · `session.rs` · `login.rs` · `admin.rs` | 직원 세션·문지기·로그인·기기 줄 `as` |
| `inventory/server/src/door/fake.rs` · `attendance/Code.gs` · `attendance/test/f9-inventory-door.test.js` | 알림 `sales_fail` |
| `inventory/server/tests/t70_sales_store.rs` · `t71_sales_fetch.rs` · `t72_sales_api.rs` · `t73_pc_staff.rs` (새) | 시험 |
| `inventory/server/tests/t17_no_leak.rs` · `t32_pc_registry.rs` · `t58_schema_v2.rs` · `t39_status.rs` · `t30_pc_admin_ops.rs` · `t03_db.rs` · `t05_http.rs` | 주소 표·표 판 번호·바뀜 번호 기대값 고침 |
| `inventory/server/Cargo.toml` · `inventory/server/Cargo.lock` · `tests/t01_smoke.rs` · `t42_launcher.rs` · `t43_switch.rs` | 서버 판 0.3.0(Task 12) |

## 정한 것 **[이 계획이 정함]**

- **DB 표**(`schema_v3.sql`). 바뀜 번호 표(`TRACKED_V3`, 10분 백업에 들어가요): `sales_source(id=1, base, updated_at, chg, deleted)`, `sales_admin(key PK, value JSON 글, rev, updated_at, chg, deleted)`(바뀜 번호 표는 `deleted INTEGER NOT NULL DEFAULT 0`도 꼭 있어요: t03 `every_table_except_local_ones_has_chg`의 규칙). 바뀜 번호 없는 표(전체 백업에만): `sales_runs(run PK, by_name, started_at, ended_at, result, calls, failed_calls, problems JSON 글, changes, against, why /* 'daily' | 'missing' | 'manual' */, restarted 0|1)`, `sales_changes(run, seq, car, what, name, text, PK(run, seq))`, `sales_images(img PK, url, first_run)`, `sales_devinfo(code PK, colors JSON 글, fetched_at)`, `sales_devidx(car, code, device_idx, PK(car, code))`. 줄은 지우지 않아요.
- **자료 묶음 파일**: `<data>/sales/snap/<id>.json.gz`(임시 파일에 쓰고 이름 바꾸기). DB에는 넣지 않아요(전체 백업이 커지지 않게). 되살린 PC에는 없을 수 있어요 → 다음 받기가 바로 돌아요(Review Focus 1).
- **번호 매기기 `store::next_id(prev_max, now_ms) = max(prev_max + 1, now_ms / 60_000)`**(약속 0-1). 다른 PC로 되살리면 DB가 몇 분~하루 앞으로 돌아가는데, 화면은 그 뒤에 받은 판 번호를 들고 있어요. 차례 번호만 쓰면 새 판이 옛 번호와 겹쳐 화면이 '같음'으로 알고 새 자료를 받지 않아요. 분 번호를 바닥으로 두면 되살린 뒤의 새 번호가 늘 더 커요.
- **관리 값 판 `rev`** = `SELECT MAX(rev) FROM sales_admin`. 처음 값은 모두 `rev` 1. 고치면 그 줄의 `rev` = `next_id(지금 최대, now)`.
- **받기 번호 `run`** = `sales_runs.run`. `run_start`가 `next_id(MAX(run) 또는 0, now)`로 정해 넣어요(자동 차례 번호를 쓰지 않아요). 자료 판 `id` = 성공(`ok`·`partial`)한 받기의 `run`.
- **색상 키는 단말 코드만**(사본 `fetchColors_`와 같아요): 자료 묶음 `colors`는 `{ "<단말 코드>": [[색 이름, <img> 또는 null]] }`(약속 1-1·1-4).
- **상세 `plan`의 데이터 칸 이름은 `data_text`**예요(t17 금지 키 `data`, 약속 1-3).
- **그림 답 머리글**: 서버 바깥 층이 모든 답에 `Cache-Control: no-store`를 붙여요(1약속). 그림도 그대로예요. 화면이 한 번 받은 그림을 스스로 기억해요(3C·3D, 약속 1-5).
- **그림 주소 고르기**(약속 1-5): `https`·기본 포트·사용자 정보 없음·호스트가 이름(점 하나 이상, 끝이 점 아님, IP 숫자 주소·`[…]`·`localhost`·`.local`·`.internal`·`.lan` 아님)인 것만 등록해요. 받기 실패는 10분 기억, 같은 번호를 동시에 달라면 한 번만 받아요. 등록된 주소는 모두 제로노트 답에서 나온 것이라 화면이 고를 수 없어요. 이름이 안쪽 IP로 풀리는 것까지는 막지 않아요(ureq 이름 풀기를 바꾸지 않음) — 제로노트 답이 나쁜 주소를 줄 때만 생기는 일이에요.
- **매일 받기 규칙**(약속 0-3, 설계 5-1): 09:15 뒤 그날 자동 받기를 시작하지 않았으면 시작해요. 자동 받기가 실패하면 그날은 다시 자동으로 하지 않아요([지금 받기]는 돼요). 서버가 꺼져서 멈춘 자동 받기는 '그날 시작'으로 세지 않아요. 마지막 성공 판의 파일이 없으면 시각과 상관없이 받되, 그 일로 시작한 뒤 60분 안에는 다시 하지 않아요.
- **직원 짝**: 기기 줄은 지금처럼 (브라우저, 사람) 하나예요(설계 5-5 "짝마다 한 번", 약속 4-1). 같은 브라우저에서 개통실로 승인받았으면 직원으로도 되고 반대도 돼요. 기기 목록 줄에 그 짝의 마지막 PC 세션·대기표의 역할을 `as`(`office`·`staff`·`admin`·없으면 `null`)로 보여요(약속 3-7). PC 세션 주소는 `GET /pc/api/session`이에요.
- **처음 관리 값은 지어낸 최소 값**(약속 1-2): 공개 저장소라서 가게의 요금제·결합·부가 값을 `seed.json`에 넣지 않아요. 가게 값은 만드는 사람이 사본 시트의 `설정`·`결합`·`부가` 탭에서 상품 정보만 골라 작업 폴더(저장소 밖)에 `sales-admin-import.json`(`{ "<키>": <약속 1-2 모양>, … }`, 아홉 키 중 있는 것만)으로 만들어 사장님 드라이브(비공개)에 올리고, 사장님이 설치 뒤 PC [자료] → [파일로 넣기](계획 3C Task 8)로 넣어요. 서버에는 새 주소가 없어요(키마다 `PUT sales/admin/{key}`).
- **'연달아 5'**(약속 0-3): 일꾼 넷을 합친 끝난 차례로 세요. `fetch::Streak { n: u32 }`(`Mutex` 안)에 `note(ok: bool) -> bool /* 멈출 때 */`: 다시 해도 안 된 부름이면 `n += 1`, 성공이면 `n = 0`, `n >= SALES_STOP_AFTER`면 참.
- **상태 파일**(설계 5-1 '상태 파일에도'): 자동 받기가 `failed`로 끝나면 `st.core.note_error("sales_fetch", now)`로 상태의 `errors`에 한 줄을 적어요. 상태 칸 표(`STATUS_FIELDS`, 입구 `INV_ST_`)는 바꾸지 않아요 — 입구가 모르는 칸이 있으면 상태 전체를 거절하고, 사장님이 입구를 다시 배포하기 전까지 상태가 끊겨요.
- **서버 판 0.3.0**(설계 3장 '서버와 앱 판을 같이 올려요'): Task 12가 올려요.
- **알림**: 자동 받기가 `failed`로 끝나면 출퇴근 입구 알림 `sales_fail`(글: `판매 자료: 오늘 제로노트 자료를 못 받았어요. 어제 자료로 상담해요.`, 하루 1번, 서버가 보냄, 칸 없음)을 보내요. [지금 받기] 실패는 화면이 보여 줘서 알림을 보내지 않아요.

---

### Task 1: DB 판 3 · 상수 · 실패 코드 · 처음 관리 값

**Files:**
- Create: `inventory/server/src/db/schema_v3.sql`, `inventory/server/src/sales/mod.rs`(빈 뿌리와 상수만), `inventory/server/src/sales/seed.json`, `inventory/server/tests/t70_sales_store.rs`
- Modify: `inventory/server/src/db/schema.rs`, `src/limits.rs`, `src/error.rs`, `src/events.rs`, `src/lib.rs`(`pub mod sales;`), `tests/t58_schema_v2.rs`, `tests/t39_status.rs`, `tests/t30_pc_admin_ops.rs`, `tests/t03_db.rs`, `tests/t05_http.rs`

**Interfaces:**
- Produces: `schema::SCHEMA_VERSION = 3`, `schema::TRACKED_V3: [&str; 2] = ["sales_source", "sales_admin"]`, `schema::tracked()`가 V1 → V2 → V3 차례. `limits::{SALES_REPLY_MAX: u64 = 8_388_608, SALES_SNAP_MAX: usize = 6_291_456, SALES_IMG_MAX: u64 = 2_097_152, SALES_CHANGES_MAX: usize = 500, SALES_COLORS_PER_RUN: usize = 200, SALES_DETAIL_TTL_MS: i64 = 21_600_000, SALES_DETAIL_NONE_MS: i64 = 3_600_000, SALES_DETAIL_MAX: usize = 2000, SALES_AT_KST_MIN: i64 = 555, SALES_MISSING_GAP_MS: i64 = 3_600_000, SALES_IMG_FAIL_MS: i64 = 600_000, SALES_CALL_TIMEOUT_MS: u64 = 20_000, SALES_AT_ONCE: usize = 4, SALES_RETRIES: u32 = 3, SALES_STOP_AFTER: u32 = 5, SALES_SINCE: &str = "2024-06-01", SALES_ROWS_MAX: usize = 5000}`. `Code::{SalesOff (409 "sales_off"), SalesNoData (404 "sales_no_data"), SalesDetailDown (503 "sales_detail_down"), BadAdminValue (400 "bad_admin_value")}`. `events::SALES_FETCH = "sales_fetch"`. `sales::{CARS: [&str;3] = ["SKT","KT","LGUPLUS"], CAR_SHORT: fn(&str)->&str ("SK"/"KT"/"LG"), WIRED: [(&str,&str);3] = [("SKB","SKT"),("KT","KT"),("LGUPLUS","LG U+")], WTYPES: [&str;5] = ["INTERNET","WIFI","TV","SETTOP","PHONE"], DEV_GROUPS: [&str;4] = ["PHONE","KIDSPHONE","SMARTWATCH","TABLET"], DEF_PLAN: fn(&str)->i64 (SKT 2901, KT 2578, LGUPLUS 1097), ADMIN_KEYS: [&str;9] = ["set","note","hide","adds","insfix","combos","cardx","xdev","xsup"]}`.

- [ ] **Step 1: 실패 시험** — `tests/t70_sales_store.rs`
  - `schema_is_v3`: `assert_eq!(SCHEMA_VERSION, 3)`; 새 DB의 `PRAGMA user_version` 3; 일곱 표가 있음; `sales_source` 줄 하나(`base = ''`); `sales_admin` 줄 아홉 개(키 = `ADMIN_KEYS`, 모두 `rev` 1, `value`가 JSON으로 읽힘).
  - `v2_db_moves_to_v3`: `migrate_to(conn, 2)`로 만든 DB에 줄을 넣고 `migrate`하면 판 3, 옛 줄 그대로, `local_kv.full_after_schema` = `3`(JSON 수, 판 2와 같은 꼴).
  - `tracked_v3_rows_get_chg_and_never_delete`: `sales_admin` 줄을 고치면 `chg`가 올라요; `DELETE FROM sales_admin`은 `rows are never deleted`로 실패.
  - `seed_is_small_and_made_up`: `seed.json`의 키가 정확히 `ADMIN_KEYS` 아홉 개; `set`의 이름이 약속 1-2 표의 아홉 이름 안; `combos`·`adds`는 2줄까지이고 이름이 모두 `시험`으로 시작; 글 전체에 `@`·`http`·15자리 넘는 숫자가 없음(가게 값이 끼어들지 않게 막는 시험).
  - 표 판 번호를 보는 옛 시험의 기대값(판 3이 되며 바뀌는 것만):
    - `t58`: `:151` `SCHEMA_VERSION` 2 → 3; `:166`(새 DB)·`:207`(판 1 올리기)·`:262`(되살릴 DB 올리기)의 `user_version` 2 → 3(모두 지금 판까지 올라요); `:299` 표시 `json!(2)` → `json!(3)`과 `:308`의 `kv_set(… json!(2) …)` → 3; `:344` `tracked().len()` 20 → 22. 판 2만 보는 시험(`migrate_to(…, 2)`)은 그대로.
    - `t39:79`·`t30:448` `schema_version` 2 → 3.
    - `t03`: `fresh_db_is_wal_version_2`의 `Pragmas` 첫 값 2 → 3, `meta_chg` 9 → 19(처음 주소 한 줄 + 관리 값 아홉 줄이 트리거가 선 뒤 들어가요), `:262` 16 → 26, `:382` 10 → 20; `refuses_newer_schema`는 `user_version` 3 → 4, `SchemaNewer { found: 4, known: 3 }`, `meta` 19; `every_table_except_local_ones_has_chg`의 빼는 표에 바뀜 번호 없는 판매 표 다섯(`sales_runs`·`sales_changes`·`sales_images`·`sales_devinfo`·`sales_devidx`)을 더해요. 이름의 `version_2`는 그대로 둬요(이름만 낡음).
    - `t05:410` `exe_refuses_a_newer_db`의 `user_version` 3 → 4.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --offline --test t70_sales_store` → 컴파일 실패(`sales` 없음).
- [ ] **Step 3: 처음 관리 값 만들기(지어낸 값)** — `seed.json`: `set` = `{"새 항목 보이기": {"SKT":"","KT":"","LGUPLUS":""}}`(나머지 이름은 없어서 계산 파일 기본값 `SET_DEF`), `note` = `{}`, `hide` = `{}`, `adds` = `[["SK","부가1","시험부가",3300,false,true]]`, `combos` = `[["SK","시험결합","",null,null,null,null,null,0,"","",false]]`, `insfix`·`cardx` = `{}`, `xdev`·`xsup` = `[]`. 가게 값 파일(`sales-admin-import.json`)은 이 Task가 아니라 판매 ① 끝(계획 3D Task 9 뒤 사장님 안내)에 만들어요 — 위 '정한 것'.
- [ ] **Step 4: 만들기** — `schema_v3.sql`(위 '정한 것'의 표; 바뀜 번호 표는 `chg INTEGER NOT NULL DEFAULT 0`·`deleted INTEGER NOT NULL DEFAULT 0` 칸, `TRACKED_V2` 표와 같은 꼴), `to_v3`(SQL → `TRACKED_V3` 트리거 → `sales_source` 한 줄 → `seed.json`의 아홉 키를 `rev` 1로 → `FULL_AFTER_SCHEMA` = `'3'`), 상수·코드·기록 종류.
- [ ] **Step 5: 통과 확인** — `t70`·`t58`·`t39`·`t30`·`t03_db`·`t05_http`·`t35_backup_full`·`t36_backup_delta`·`t38_restore` 통과.
- [ ] **Step 6: 커밋** — `feat(판매): DB 판 3 — 판매 표 · 처음 관리 값 · 상수`

### Task 2: 바깥 HTTP 틀 · 가짜 · 주소 만들기

**Files:**
- Create: `inventory/server/src/sales/web.rs`, `inventory/server/src/sales/fake.rs`
- Modify: `inventory/server/src/sales/mod.rs`, `src/lib.rs`(`Parts.sales_web: Arc<dyn SalesWeb>`, `AppState.sales: Arc<SalesCtx>`), `src/main.rs`(진짜 `HttpWeb`), `src/testkit.rs`(`Opts.sales_web: Option<Arc<FakeWeb>>`, `TestServer.sales_web: Arc<FakeWeb>`), `tests/t01_smoke.rs`

**Interfaces:**
- Produces:
  - `pub enum WebErr { Status(u16), Timeout, Net, TooBig, NotHttps }` (`Display`는 종류 낱말만, 주소 없음).
  - `pub trait SalesWeb: Send + Sync { fn get(&self, url: &str, limit: u64) -> Result<Vec<u8>, WebErr>; }`(막는 함수).
  - `pub struct HttpWeb` — `HttpWeb::new(version: &str)`: `ureq` `Agent`를 `max_redirects(0)`·`max_redirects_will_error(false)`·`timeout_global(20초)`·`user_agent("goodphone-inventory/<판>")`로; `https://`가 아니면 `NotHttps`; 200이 아니면 `Status`; 본문은 `limit`까지(`with_config().limit(limit).read_to_vec()`), 넘으면 `TooBig`.
  - `pub fn zn_url(base: &str, name: &str, query: &[(&str, &str)]) -> String` — `<base>/api/data/<name>.php?<k=v&…>`, 값은 퍼센트 부호화(사본 `encodeURIComponent`와 같은 안전 글자 `A-Za-z0-9-_.!~*'()`). 빈 값도 `k=`로 넣어요(사본 주소와 같은 꼴).
  - `pub fn img_url(base: &str, raw: &str) -> Option<String>` — 앞뒤 빈칸·줄바꿈을 뺀 뒤 빈 글 → `None`; `/`로 시작 → `base + raw`; `https://`로 시작 → 그대로; 그 밖(`http://`, 앞 `/` 없는 경로 등) → `None`. 그다음 호스트 검사(약속 1-5): 호스트(`https://` 뒤 첫 `/`·`?`·`#` 앞)에 `@`·`:`·`[`가 없고, 점이 하나 이상 있고, 점으로 끝나지 않고, 마지막 조각이 숫자만이 아니고(IPv4 숫자 주소 막기), `localhost`가 아니고 `.local`·`.internal`·`.lan`으로 끝나지 않아야 해요(대소문자 무관). 아니면 `None`.
  - `pub fn img_id(url: &str) -> String` — `ids::sha256_hex(url.as_bytes())`.
  - `pub struct FakeWeb` — `new()`, `answer(url, body: &str)`, `answer_bytes(url, Vec<u8>)`, `fail(url, WebErr)`(늘 실패), `fail_times(url, n)`(앞 n번만 실패), `calls(url) -> usize`, `total() -> usize`, `clear()`. 등록 안 된 주소는 `Status(404)`.
  - `pub struct SalesCtx { pub web: Arc<dyn SalesWeb>, … }` — `SalesCtx::new(web)`. 뒤 Task가 칸을 더해요(`running`, `latest`, `detail`).

- [ ] **Step 1: 실패 시험** — `web.rs` 안 단위 시험
  - `zn_url_shape`: `zn_url("https://zn.example.com", "get_card_list", &[("telecom_id","SKT"),("card_type","LIGHT"),("sort_type",""),("category","PRE")])` = `"https://zn.example.com/api/data/get_card_list.php?telecom_id=SKT&card_type=LIGHT&sort_type=&category=PRE"`; 상품 키 `"A B/한"` → `A%20B%2F%ED%95%9C`.
  - `img_url_rules`: `("/upload/a.png")` → `https://zn.example.com/upload/a.png`; `"https://cdn.example.com/x.jpg"` → 그대로; 점 하나 `"https://example.com/x.png"` → 그대로; `"https://cdn.example.com./x"`(끝 점)·`"https://192.168.0.7/x"` → `None`; `"http://cdn.example.com/x.jpg"`·`"https://u:p@cdn.example.com/x"`·`"https://cdn.example.com:8443/x"`·`"https://10.0.0.5/x"`·`"https://[::1]/x"`·`"https://localhost/x"`·`"https://nas.local/x"`·`"https://intranet/x"`·`"upload/a.png"`·`""`·`"  "` → `None`.
  - `fake_counts_and_fails`: `fail_times(u, 2)` 뒤 세 번 부르면 실패·실패·성공, `calls(u)` = 3.
  - `HttpWeb`은 바깥에 나가지 않는 시험만: `http://127.0.0.1:1/x` → `NotHttps`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --offline --lib sales::web` → 컴파일 실패.
- [ ] **Step 3: 만들기** — 위 Interfaces 그대로. `Parts`를 만드는 세 곳(`main.rs`·`testkit.rs`·`t01_smoke.rs`)에 칸을 더해요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked --offline --lib sales::web` · `--test t01_smoke` 통과.
- [ ] **Step 5: 커밋** — `feat(판매): 제로노트 부르기 틀 · 시험용 가짜`

### Task 3: 글 다듬기와 제로노트 답 읽기 (순수 함수)

**Files:**
- Create: `inventory/server/src/sales/text.rs`, `inventory/server/src/sales/parse.rs`
- Modify: `inventory/server/src/sales/mod.rs`

**Interfaces:**
- Consumes: Task 2 `img_url`·`img_id`.
- Produces (`text.rs`):
  - `str_(v: &Value) -> String` — `null`·없음 → `""`; 글이 아니면 `to_string()`; `\t`·`\r`·`\n`을 빈칸으로, 앞뒤 빈칸 빼기(사본 `str_`).
  - `num_(v: &Value) -> f64` — `null`·`""` → 0; 숫자면 그대로; 글이면 `,` 빼고 앞뒤 빈칸 뺀 뒤 `f64` 읽기, 안 되면 0(사본 `num_`).
  - `jnum(x: f64) -> Value` — 정수면 `i64`, 아니면 `f64`(JSON에 `2934.0`이 나가지 않게).
  - `card_txt(s: &str) -> String` — 사본 `cardTxt_`: `<br>`·`<br/>`·`<br />`(대소문자 무관) → 빈칸, 나머지 `<…>` → 빈칸, `&nbsp;` → 빈칸, `&lt;` `&gt;` `&amp;` 차례로, 빈칸 묶음 → 빈칸 하나, 앞뒤 빼기.
  - `detail_txt(s: &str, max_blank: usize) -> String` — 사본 `getPlanInfo`(`max_blank` 2: 줄바꿈 셋 이상 → 둘)·`getWiredInfo`(`max_blank` 1: 둘 이상 → 하나): `<br>` → `\n`, 태그 지우기, 다섯 글자 바꾸기, `\r` 지우기, 줄 끝 빈칸·탭 지우기, 빈 줄 줄이기, 앞뒤 빼기.
  - `channels(txt: &str) -> i64` — 사본 `getWiredInfo`의 채널 수(`(\d{2,4})\s*개\s*(의\s*)?(인기\s*|실시간\s*)?채널` 또는 `채널\s*(\d{2,4})\s*개`의 가장 큰 수, 없으면 0)를 손으로.
  - `cut(s: &str, n: usize) -> String` — 글자 n개까지.
- Produces (`parse.rs`):
  - `pub struct CarIn { pub devs: Vec<Value> /* 거른 단말 원문 */, pub lists: Vec<Option<Value>> /* 단말마다 요금제 목록 답 */, pub sups: Option<Value>, pub ins: Option<Value>, pub usim: Option<Value>, pub pre: Option<Value>, pub post: Option<Value> }`
  - `pub fn pick_devs(list: &Value) -> Vec<Value>` — `data[]` 중 `product_group` ∈ `DEV_GROUPS`이고 `release_dt` ≥ `SALES_SINCE`(글 비교).
  - `pub fn build_car(c: &CarIn, base: &str) -> (Value /* 약속 1-1의 통신사 칸 */, Vec<String> /* 그림 주소 */)` — 사본 `refreshData_`의 통신사 부분을 그대로: 요금제 표(첫 번째로 본 이름·월요금·데이터·음성·`join_yn`), 월요금 > 0, (월요금, 이름) 차례; 단말마다 공시 벡터(셋이 같으면 수 하나, 아니면 `[번호이동, 기변, 신규]`, 모두 원 ÷ 100을 `jnum`), 같은 벡터는 하나로(`vecs` 자리); `devs` 줄; 부가(이름|월요금 겹침 빼고 이름 차례), 보험(이름|월요금|대상 겹침 빼고), 유심, 카드(약속 1-1의 19칸: [4]·[7]은 `card_txt` 뒤 1,500자, **[5] = `[혜택 글 전체, 프로모션 글 전체]`, [6] = 프로모션 이름 원문**, [10] = 그림 번호 또는 `""`, [11] 40자, [12] 60자, [13] 1,000자, [14]~[18]은 비워 두고 `apply_card_info`가 채워요; 번호 겹침·빈 이름 빼고). `lists[i]`가 `None`인 단말은 빼요(빠진 수는 `fetch`가 셉니다).
  - `pub fn apply_card_info(car: &mut Value, infos: &HashMap<i64, Value>, base: &str) -> Vec<String>` — 카드 줄마다 [14] 신청 주소 500자, [15]·[16] QR 그림 번호, [17] 최소 결제 `jnum`, [18] 결제 구분 40자, [11]이 비면 `issue_contact` 40자(사본 `get_card_info` 부분). 그림 주소를 돌려줘요.
  - `pub fn build_wired(lists: &[[Option<Value>; 5]; 3]) -> Value` — `{SKB:{INTERNET:[[키,이름,월요금,설치비,속도]],…},…}`(키 겹침·빈 키 빼고). `None`인 종류는 `[]`(`fetch`가 앞 판으로 채워요).
  - `pub fn colors_of(info: &Value, base: &str) -> (Vec<(String, Option<String>)>, Vec<String>)` — `data.color[]` → (색 이름, 그림 주소)들, 빈 이름 빼고.
  - `pub fn plan_detail(r: &Value) -> Option<Value>` — `data.plan_name`이 비면 `None`; 아니면 `{voice, sms, data_text, video, txt}`(`txt` = `detail_txt(plan_contents, 2)` 3,000자).
  - `pub fn wired_detail(r: &Value) -> Option<Value>` — `data.contents`가 비면 `None`; 아니면 `{txt(1,500자), ch}`.
  - `pub fn device_detail(r: &Value, base: &str) -> (Option<Value>, Vec<String>)` — 사본 `getDevCard`의 `out`(이름·제조사·망·사양 다섯 줄 중 빈 것 빼고·그림 있는 색상), 그림 칸은 그림 번호.

- [ ] **Step 1: 실패 시험** — `text.rs`·`parse.rs` 안 단위 시험(지어낸 JSON)
  - `num_and_str`: `"451,000"` → 451000; `""`·`null`·`"abc"` → 0; `" 1.5 "` → 1.5; `str_("a\tb\n")` = `"a b"`; `jnum(2934.0)`이 `"2934"`로, `jnum(2934.5)`가 `"2934.5"`로 써져요.
  - `card_txt_rules`: `"<b>최대</b>&nbsp;10,000원<br/>실적&amp;30만"` → `"최대 10,000원 실적&30만"`.
  - `card_txt_matches_copy_golden`: 계획 3A의 정답 파일(`include_str!("../../pc/test/sales-golden.json")`)의 `helpers.cardTxt_` 줄마다 `card_txt(입력) == 답`(사본 `cardTxt_`를 직접 돌린 값이라, 서버와 계산 파일이 같은 규칙인지 한 곳에서 봐요).
  - `detail_txt_rules`: `"A<br>B<br><br><br>C \n"`(2) → `"A\nB\n\nC"`; 같은 글(1) → `"A\nB\nC"`.
  - `channels_rules`: `"인기 채널 236개 … 실시간 120개 채널"` → 236; 없음 → 0.
  - `build_car_matches_rules`: 단말 3대(하나는 `TABLET`, 하나는 출시일 2024-05-31이라 빠짐), 요금제 목록 둘(한 단말은 셋이 같은 공시, 한 단말은 다른 공시, 월요금 0 요금제 하나는 빠짐, 같은 월요금 두 요금제는 이름 차례) → `plans`·`devs`·`vecs`가 손으로 쓴 기대 JSON과 같음; 공시 293,450원 → `2934.5`.
  - `card_row_19_fields`: 카드 하나 → 19칸, [5]가 자르지 않은 글 둘, [10]이 `img_id("https://zn.example.com/c/1.png")`, 같은 번호 카드 둘 → 하나.
  - `wired_dedup`: 같은 키 두 줄 → 하나, 빈 키 → 빠짐.
  - `details`: 요금제 이름 빈 답 → `None`; 채운 답 → `data_text` 칸이 있고 `data` 칸이 없음; 유선 `contents` 빈 답 → `None`; 단말 사양에서 `battery`가 `"미지원"`이면 단위를 붙이지 않음.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --offline --lib sales::` → 실패.
- [ ] **Step 3: 만들기** — 위 Interfaces 그대로. 정규식 자리는 바이트·글자 훑기로 써요.
- [ ] **Step 4: 통과 확인** — 같은 명령 통과.
- [ ] **Step 5: 커밋** — `feat(판매): 제로노트 답 읽기 — 단말·요금제·공시·카드·유선·상세`

### Task 4: 달라진 것 비교 (순수 함수)

**Files:**
- Create: `inventory/server/src/sales/diff.rs`
- Modify: `inventory/server/src/sales/mod.rs`

**Interfaces:**
- Produces: `pub fn changes(prev: &Value, next: &Value) -> Vec<Value>` — 약속 1-7의 줄 `{car, what, name, text}`. 사본 `diffData_` 차례와 규칙 그대로(통신사 SKT·KT·LGUPLUS → 단말 → 요금제 → 부가 → 보험 → 카드 pre → 카드 post → 공시 → 유선 SKB·KT·LGUPLUS × 종류 다섯). 새 목록이 비면 그 목록은 비교하지 않아요; 통신사가 앞이나 새 판에 없거나 새 판 단말이 0개면 그 통신사를 건너뛰어요. `what`: 추가 → `dev_add`/`plan_add`, 빠짐 → `dev_del`/`plan_del`, 값 바뀜 → `dev_price`/`plan_fee`/`sup_fee`/`ins_fee`/`card`/`wired`(부가·보험·카드·유선은 추가·빠짐도 그 `what`), 공시 → `sup`. `name`은 사본의 대상 글에서 `[SK] ` 같은 앞머리를 뺀 것(단말은 `펫네임 (코드)`), `text`는 사본의 '이전→이후'(금액은 천 단위 쉼표) 또는 공시 메모(`전체 유형: 270,000→300,000 (요금제 12개)` 꼴). 500줄을 넘으면 앞 500줄 + `{car:"", what:"more", name:"", text:"외 n건"}`.

- [ ] **Step 1: 실패 시험** — `diff.rs` 단위 시험(지어낸 앞·새 판)
  - `device_add_del_price`: 단말 하나 추가·하나 빠짐·하나 출고가 바뀜 → 세 줄, 차례·`what`·`text`(`1,155,000→1,199,000`)가 기대와 같음.
  - `support_change_one_line_per_device`: 한 단말의 공시가 요금제 12개에서 번호이동·기변·신규 모두 270,000→300,000 → `{what:"sup", text:"전체 유형: 270,000→300,000 (요금제 12개)"}` 한 줄; 번호이동만 바뀜 → `text`가 `번호이동 `로 시작.
  - `empty_new_list_skipped`: 새 판 카드 `pre`가 `[]` → 카드 줄 없음.
  - `cap_500`: 단말 600개 추가 → 501줄, 끝 줄 `text` = `외 100건`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --offline --lib sales::diff` → 실패.
- [ ] **Step 3: 만들기** — 위 Interfaces 그대로.
- [ ] **Step 4: 통과 확인** — 같은 명령 통과.
- [ ] **Step 5: 커밋** — `feat(판매): 앞 판과 달라진 것 비교`

### Task 5: 저장 (표 · 자료 묶음 파일 · 관리 값 검사)

**Files:**
- Create: `inventory/server/src/sales/store.rs`, `inventory/server/src/sales/admin_vals.rs`
- Modify: `inventory/server/src/sales/mod.rs`, `inventory/server/tests/t70_sales_store.rs`

**Interfaces:**
- Produces (`store.rs`, 모두 `&Connection`/`&Transaction`을 받는 동기 함수):
  - `pub fn next_id(prev_max: i64, now_ms: i64) -> i64` = `max(prev_max + 1, now_ms / 60_000)`(위 '정한 것').
  - `source_get(c) -> String`, `source_put(tx, base: &str, now) -> bool /* 바뀌었나 */`.
  - `admin_all(c) -> (i64 /* rev */, Map<String, Value>)`, `admin_put(tx, key, value: &Value, now) -> Result<Option<i64> /* 바뀌면 새 rev = next_id(지금 최대, now) */, ApiError>`(같은 JSON 글이면 `None`; JSON 글은 `serde_json::to_string`).
  - `run_start(tx, by: &str, why: &str /* daily|missing|manual */, now) -> i64`(번호 = `next_id(MAX(run) 또는 0, now)`), `run_finish(tx, run, &RunEnd)`, `pub struct RunEnd { result: &'static str, calls: i64, failed_calls: i64, problems: Vec<String> /* 20줄까지 */, changes: Vec<Value>, against: Option<i64>, ended_at: i64 }`(달라진 것 줄을 `sales_changes`에 `seq` 0부터), `runs_recent(c, n) -> Vec<Value>`(약속 1-6 모양, 최근 차례), `run_get(c, run) -> Option<Value>`, `changes_of(c, run) -> Vec<Value>`, `latest_ok(c) -> Option<i64>`, `running_to_failed(tx, now) -> usize`(문제 글 `"서버가 다시 켜져서 멈췄어요"`, `restarted` = 1), `due_facts(c, today_kst: &str) -> (bool /* daily_started_today */, Option<i64> /* last_missing_start */)`.
  - `img_register(tx, url, run)`, `img_url_of(c, img) -> Option<String>`.
  - `devinfo_codes(c) -> HashSet<String>`, `devinfo_put(tx, code, colors: &Value, now)`, `devinfo_for(c, codes) -> Map<String, Value>`, `devidx_put(tx, car, code, idx)`, `devidx_get(c, car, code) -> Option<String>`.
  - `snap_path(data_dir, id) -> PathBuf`, `snap_write(data_dir, id, &Value) -> io::Result<()>`(JSON → 6MB 넘으면 `Err(InvalidData)` → gzip → `<path>.tmp` → 이름 바꾸기), `snap_read(data_dir, id) -> io::Result<Value>`.
- Produces (`admin_vals.rs`): `pub fn check(key: &str, v: &Value) -> Result<(), String /* 무엇이 틀렸는지 한국어 한 줄 */>` — 약속 3-5의 규칙 그대로, 줄 수 `SALES_ROWS_MAX`까지. 모르는 키는 `Err`가 아니라 부르는 쪽이 404로 걸러요.

- [ ] **Step 1: 실패 시험** — `t70`에 더해요
  - `admin_put_same_value_keeps_rev`: `now` = 0일 때 `adds`를 새 값으로 → `Some(2)`, 같은 값 다시 → `None`, `admin_all`의 `rev` 2; `now` = 60,000 × 1,000일 때 다시 새 값 → `Some(1000)`.
  - `ids_never_repeat_after_restore`: `next_id(5, 0)` = 6, `next_id(5, 60_000 * 100)` = 100, `next_id(100, 60_000 * 100 + 59_999)` = 101; DB 하나에서 `run_start` 한 번(시각 t) → 그 DB 사본을 떠 둠(되살릴 판) → 원래 DB에서 같은 분 안에 `run_start` 둘 더(r2, r3) → 사본에서 시각 t + 2분에 `run_start` → 번호가 r3보다 커요. `admin_put`도 같은 꼴로 한 번.
  - `seed_passes_admin_check`: `seed.json`의 아홉 키 값이 모두 `admin_vals::check` 통과.
  - `admin_check_rules`: `set`에 모르는 이름 → `Err`; `note` 값 `"3651"` → `Err`, `"185"`·`""` → 통과; `adds` 칸 `"부가4"` → `Err`; `combos` 속도 `"30%"`·`5500`·`null` 통과, `"30퍼"` → `Err`; `xdev` 출시일 `"2026-13-01"`은 꼴만 보므로 통과, `"2026/12/01"` → `Err`; `cardx` 주소 `http://…` → `Err`; 5,001줄 → `Err`; 줄 첫 칸 `"SKT"`(줄 모양에서) → `Err`; `insfix`·`cardx` 키가 `"data"`·`"auto"`·`"before"`(금지 키) → `Err`.
  - `runs_and_changes`: `now` = 0으로 `run_start` 둘 → 1, 2(`why` 저장); `run_finish`(ok, 달라진 것 3줄) → `runs_recent` 첫 줄 모양이 약속 1-6, `changes_of` 3줄; `latest_ok` = 그 번호; `running_to_failed` → 남은 `running`이 `failed`.
  - `snap_file_round_trip`: 쓰고 읽으면 같은 값; 7MB 값 → `Err`, 파일 없음.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --offline --test t70_sales_store` → 실패.
- [ ] **Step 3: 만들기** — 위 Interfaces 그대로.
- [ ] **Step 4: 통과 확인** — 같은 명령 통과.
- [ ] **Step 5: 커밋** — `feat(판매): 받기 기록 · 관리 값 · 자료 묶음 파일 저장`

### Task 6: 받기 한 번

**Files:**
- Create: `inventory/server/src/sales/fetch.rs`, `inventory/server/src/sales/newitems.rs`, `inventory/server/tests/t71_sales_fetch.rs`, `inventory/server/src/testkit.rs`에 `pub mod zn`(지어낸 제로노트 세상)
- Modify: `inventory/server/src/sales/mod.rs`(`SalesCtx.running: Mutex<Option<i64>>`, `latest: Mutex<Option<(i64, Arc<Value>)>>`), `src/lib.rs`(`build_state`에서 `running_to_failed`), `src/door/fake.rs`(가짜 입구가 알림 `sales_fail`을 칸 없이 받아요: `alert`의 `match code`에 `"sales_fail" => (false, false)`, 그 위 주석의 '다섯 코드' → '여섯 코드')

**Interfaces:**
- Consumes: Task 2~5 전부. 시험은 Task 2의 `FakeWeb`에 `delay(url, ms)`(그 주소 답을 늦게)를 더해 써요.
- Produces:
  - `pub enum Why { Daily, Missing, Manual }`, `pub fn start(st: &St, by: &str, why: Why) -> Result<(i64, bool /* 새로 시작 */), ApiError>` — 주소가 비면 `SalesOff`; `running`이 있으면 `(그 번호, false)`; 아니면 `run_start`(`why`를 기록) → `running` = 번호 → `tokio::task::spawn_blocking(run_blocking)` → `(번호, true)`. `by`는 `"auto"`(`Daily`·`Missing`) 또는 사람 이름(`Manual`).
  - `fn run_blocking(st: St, run: i64, by_auto: bool)` — 아래 차례. 끝나면 언제나(멈춤·잘못 포함) `run_finish` → `running` = `None` → `latest` 비우기. 자동 받기가 `failed`면 `lockout::spawn_alert(st, "sales_fail", None, None)`(런타임 손잡이로)과 `st.core.note_error("sales_fetch", now)`(상태 파일, 위 '정한 것').
  - `pub struct Streak` — 위 '정한 것'의 '연달아 5'. 일꾼 넷이 한 `Mutex<Streak>`를 같이 써요.
  - `testkit::zn::world(fake: &FakeWeb, base: &str, devs_per_car: usize)` — 통신사 셋 × 단말 `devs_per_car`대(보통 3: 폰 둘·워치 하나, 넷째부터 폰) × 요금제 다섯, 부가·보험·유심·카드 pre/post 둘씩·카드 상세·유선 세 곳 × 다섯 종류·단말 상세(색 둘)를 지어낸 JSON으로 등록해요. `testkit::zn::bump_support(fake, base, car, won)` — 그 통신사 공시를 바꿔 다시 등록.
- 받기 차례(사본 `refreshData_` + 약속 0-3):
  1. 앞 판 = `latest_ok`의 파일(없으면 `None`).
  2. 통신사마다: 단말 목록 → `pick_devs` → 요금제 목록(단말마다) → 부가(`plan_idx` = `DEF_PLAN`)·보험·유심·카드 PRE·POST. 단말 목록을 못 받으면 그 통신사는 앞 판 것(없으면 뺌) + 문제 `"<SK> 단말 목록을 못 받아 앞 자료를 써요"`. 요금제 목록을 못 받은 단말이 1/3을 넘으면 그 통신사는 앞 판 것 + 문제, 아니면 그 단말만 빼고 문제 `"<SK> 단말 n개 공시 못 받음"`. 부가·보험·유심·카드 하나를 못 받으면 그 목록만 앞 판 것 + 문제.
  3. 카드 상세: 모든 통신사 카드 번호(겹침 빼고) `get_card_info` → `apply_card_info`. 못 받은 수 > 0이면 문제 `"카드 상세 n개 못 받음"`.
  4. 앞 판 쓰기(사본 규칙): 앞 판 단말 수 `pd` > 0이고 (새 단말 0개 또는 (`pd` ≥ 10이고 새 < `pd`/2)) → 그 통신사 전부 앞 판; 요금제·부가·보험·카드 pre·post 중 새 목록이 비고 앞 목록이 있으면 그 목록만 앞 판. 앞 판을 쓴 통신사는 `cv[car]`가 앞 판의 `cv[car]`, 아니면 이번 `v`. `notes`에 사람이 읽는 줄(`"LG 단말 공시를 못 받아 12월 15일 09:15 자료를 써요"` 꼴).
  5. 유선 15목록: 못 받았거나 빈 목록 → 앞 판 그 목록 + 문제.
  6. 색상: 이번 단말 코드(첫 통신사의 `device_idx`) 중 `devinfo_codes`에 없는 것 200개까지 `get_device_info` → 색이 있으면 `devinfo_put`(그림 주소는 그림 번호로). `devidx_put`은 모든 (통신사, 코드)에.
  7. 그림 주소를 모두 `img_register`.
  8. `snap` = 약속 1-1(`id` = `run`, `v`·`cv`·`notes`·`car`·`wired`·`colors` = 이번 단말 코드의 `devinfo_for`) → `snap_write`(6MB 넘으면 결과 `failed`, 문제 `"자료가 너무 커요"`).
  9. `changes(앞 판, snap)` → 결과 `ok`(문제 없음)·`partial`(문제 있음)·`failed`(통신사 셋 모두 빠짐/멈춤/너무 큼).
  10. 새 항목 숨기기(약속 1-2 '새 항목 보이기'): `ok`·`partial`이고 앞 판이 있으면 `sales::newitems::hide_new(prev: &Value, snap: &Value, set: &Value, hide: &Value) -> Option<Value /* 새 hide */>`(순수 함수, `sales/newitems.rs`)로 새 `hide`를 만들고, 바뀌었으면 `admin_put(tx, "hide", …)` + 기록 `settings_changed {what:"sales_admin", field:"hide", by:"auto", before, after}`(앞 200자).
- 부르기: 동시에 `SALES_AT_ONCE`(4)개(`std::thread::scope` 일꾼 넷이 주소 목록을 나눠 받음), 실패하면 1초·2초·4초 쉬고 `SALES_RETRIES`번 더(시험은 쉬는 시간을 `cfg(test)`가 아닌 `SalesCtx.pause: fn(u32)`로 0으로), 다시 해도 안 된 부름이 **연달아**(`Streak`) `SALES_STOP_AFTER`개면 그 받기 멈춤(결과 `failed`, 문제 `"제로노트가 계속 안 돼요(사이트 점검 중일 수 있어요)"`). 답이 JSON이 아니면 실패로 셉니다. `calls` = 부른 수(다시 한 것 포함), `failed_calls` = 다시 해도 안 된 수.

- [ ] **Step 1: 실패 시험** — `tests/t71_sales_fetch.rs`(가짜 세상, 시험 시계)
  - `first_fetch_builds_snap`: 주소를 넣고 `start("auto", Why::Daily)` → 끝날 때까지 기다림(`running`이 `None`이 될 때까지 짧게 돌기) → 기록 `ok`, 파일의 `snap`이 약속 1-1 모양(통신사 셋, `plans` 월요금 차례, 워치 단말 포함, 카드 19칸, `colors` 키가 단말 코드), `changes` 0.
  - `fetch_twice_gives_same_run`: 가짜 답 하나를 느리게(가짜의 `delay(url, ms)`) → 받는 중에 `start` → `(같은 번호, false)`.
  - `second_fetch_diffs`: `bump_support` 뒤 다시 → `changes_of`에 `sup` 줄, `against` = 앞 번호.
  - `empty_list_uses_previous`: 둘째 받기에서 KT 카드 PRE를 빈 목록으로 → 결과 `partial`, KT `cards.pre`가 앞 판과 같음, `notes`에 KT 줄, `cv.KT`는 이번 시각(통신사 전체가 아니라 목록 하나라서).
  - `car_fallback_when_devices_halve`: 앞 판 단말 12대 세상 → 둘째에 5대 → 그 통신사 전부 앞 판, `cv`가 앞 판 시각.
  - `missing_car_without_previous`: 처음 받기에서 LG 단말 목록 실패 → `partial`, `car`에 `LGUPLUS` 없음.
  - `retries_then_ok`: 한 주소 `fail_times(2)` → 결과 `ok`, `calls`에 다시 한 수 포함, `failed_calls` 0.
  - `stop_after_five_in_a_row`: 모든 요금제 목록 실패 → 결과 `failed`, 가짜 부른 수가 단말 목록 부름 + 40을 넘지 않고 다른 통신사 요금제 목록은 부르지 않음(멈춤 확인), 앞 판 파일 그대로, 알림 `sales_fail` 하나(가짜 입구), `st.core.errors()`에 `code` = `sales_fetch` 줄 하나. 같은 세상에서 `Why::Manual`로 받으면 알림·오류 줄이 늘지 않아요.
  - `streak_counts_finished_order` (`fetch.rs` 단위 시험): `Streak`에 실패 4 → 성공 1 → 실패 4 → 멈추지 않음; 실패 5 → 다섯째에 참.
  - `support_fail_threshold_boundaries`: 통신사마다 단말 3대 세상. (가) 첫 받기에서 SK 한 대의 요금제 목록만 실패(1/3, 넘지 않음) → `partial`, SK `devs` 2대, 문제 `"SK 단말 1개 공시 못 받음"`; (나) 둘째 받기에서 SK 두 대 실패(2/3, 넘음) → SK 전부 앞 판, `cv.SKT`가 앞 판 시각, 문제에 SK 줄.
  - `colors_once`: 두 번 받아도 `get_device_info` 부른 수는 단말 코드 수만큼.
  - `new_items_hidden_when_set_n`: `set['새 항목 보이기']`를 `{SKT:'N', KT:'Y', LGUPLUS:''}`로 두고 둘째 받기에 SK·KT 부가·보험·카드·유선 하나씩 새로 → `hide`에 SK 넷만 더해짐(유선은 `SKT|키`), 관리 값 `rev`가 커짐(`next_id`), 기록 하나(`by:"auto"`); 단말·요금제가 새로 생겨도 `hide`에 없음; 첫 받기에는 아무것도 숨기지 않음; 셋째 받기(새 것 없음)는 `rev` 그대로.
  - `restart_marks_running_failed`: `running` 줄을 넣고 서버를 켜면 `failed`이고 `problems`가 `["서버가 다시 켜져서 멈췄어요"]`, `sales_runs.restarted` = 1.
  - `no_source_no_fetch`: 주소가 비면 `start` → `sales_off`, 가짜 부른 수 0.
  - `secret_url_not_in_logs`: 받기 뒤 서버 로그·`events` 어디에도 `zn.example.com`이 없음.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --offline --test t71_sales_fetch` → 실패.
- [ ] **Step 3: 만들기** — 위 차례 그대로.
- [ ] **Step 4: 통과 확인** — 같은 명령 통과, `t48_tick_main` 그대로 통과.
- [ ] **Step 5: 커밋** — `feat(판매): 제로노트 받기 — 다시 하기 · 멈춤 · 앞 판 쓰기 · 색상 · 그림 등록`

### Task 7: 받을 때 · tick

**Files:**
- Create: `inventory/server/src/sales/due.rs`
- Modify: `inventory/server/src/ops/tick.rs`, `inventory/server/tests/t71_sales_fetch.rs`

**Interfaces:**
- Produces: `pub struct DueIn { pub now_ms: i64, pub source_set: bool, pub running: bool, pub write_stop: bool, pub daily_started_today: bool /* 오늘(KST) why='daily'로 시작했고 restarted=0인 받기가 있음 */, pub latest_file_missing: bool /* 성공 판이 있는데 그 파일이 없음 */, pub last_missing_start: Option<i64> /* why='missing' 받기의 마지막 시작 */ }`, `pub fn due(x: &DueIn) -> Option<Why>` (약속 0-3):
  - 주소 없음·받는 중·쓰기 멈춤 → `None`.
  - `latest_file_missing`이고 (`last_missing_start`가 없거나 그로부터 `SALES_MISSING_GAP_MS`(60분) 지남) → `Some(Missing)`(시각 상관없이).
  - KST 분 < 555 → `None`. `daily_started_today` → `None`(성공이든 실패든 그날 자동은 한 번). 아니면 `Some(Daily)`.
- `tick`: 업데이트 확인 다음, 판 바꾸기 앞에 `sales` 일을 더해요: `due`가 `Some(why)`면 `fetch::start(st, "auto", why)`가 `Ok((_, true))`일 때 이름 `"sales"`를 넣어요(받기는 뒤에서 돌고 tick은 기다리지 않아요).

- [ ] **Step 1: 실패 시험** — `due.rs` 단위 시험 표: 09:14 `None`, 09:15 `Daily`, 오늘 자동 받기 뒤(성공) `None`, 오늘 자동 받기 실패 뒤 11:00·20:00 `None`(그날 다시 안 함), 어제만 받음 → 오늘 09:15 `Daily`, 22:00 첫 시작(서버가 늦게 켜짐) `Daily`, 오늘 자동 받기가 서버 꺼짐으로 멈춤(`restarted`=1이라 `daily_started_today` 거짓) → `Daily`, 주소 없음 `None`, 받는 중 `None`, 쓰기 멈춤 `None`, `due_restored_file_missing`: 오늘 성공했어도 파일이 없으면 03:00에도 `Missing`, `missing` 시작 후 30분이면 `None`, 61분이면 `Missing`. `t71`에 `tick_starts_sales_at_915`: 시계를 09:15 KST로 → `ts.tick()`에 `"sales"`, 받기가 끝난 뒤 다음 tick에는 없음; 받기를 실패시킨 날 시계를 11:00으로 → 이름 없음, 그날 `POST sales/fetch`는 `started:true`; 주소가 비면 이름 없음.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --offline --lib sales::due` → 실패.
- [ ] **Step 3: 만들기** — `DueIn`은 막는 일 자리에서 DB(`sales_runs`의 `why`·`restarted`·`started_at`)·파일로 채워요(tick의 `due` 도우미). `restarted` 줄은 `build_state`의 `running_to_failed`가 1로 써요(Task 6).
- [ ] **Step 4: 통과 확인** — `sales::due`·`t71`·`t48_tick_main` 통과.
- [ ] **Step 5: 커밋** — `feat(판매): 매일 09:15 받기 — 실패한 날은 그날 다시 안 함 · 되살린 뒤 바로`

### Task 8: 상세 · 그림

**Files:**
- Create: `inventory/server/src/sales/detail.rs`, `inventory/server/src/sales/img.rs`
- Modify: `inventory/server/src/sales/mod.rs`(`SalesCtx.detail: Mutex<DetailCache>`), `inventory/server/tests/t72_sales_api.rs`(새)

**Interfaces:**
- Produces:
  - `pub enum DetailKey { Plan(i64), Device(String /* car */, String /* code */), Wired(String /* wcar */, String /* key */) }`, `pub async fn detail(st: &St, key: DetailKey) -> Result<Value /* 답 또는 Null */, ApiError>` — 기억(값 6시간, `null` 1시간, 2,000개 넘으면 가장 오래된 것부터 버림)에 있으면 그것; 없으면 막는 일 자리에서 부르기(다시 하기 없음, 한 번): 실패·주소 없음 → `SalesDetailDown`(기억하지 않음). 단말은 `devidx_get`(없으면 `null`을 1시간 기억). 답의 그림 주소는 등록하고 번호로.
  - `pub async fn image(st: &St, img: &str) -> Result<(Vec<u8>, &'static str /* Content-Type */), ApiError>` — 64자 16진이 아니면 `BadRequest`; 파일 `<data>/sales/img/<앞 2자>/<번호>`가 있으면 읽어 종류 보기; 없으면 `img_url_of`(없으면 `NotFound`) → 실패 기억(`SalesCtx.img_fail: Mutex<HashMap<String, i64>>`)에 `SALES_IMG_FAIL_MS`(10분) 안의 실패가 있으면 바로 `NotFound` → 같은 번호를 받는 중이면 그 받기가 끝나길 기다렸다가 파일을 읽음(`SalesCtx.img_busy: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>`, 번호마다 자물쇠 하나) → 부르기(`SALES_IMG_MAX`) → 앞 바이트로 종류(JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, GIF `GIF87a`/`GIF89a`, WEBP `RIFF????WEBP`), 아니면 `NotFound`(저장 안 함, 실패 기억) → 임시 파일 → 이름 바꾸기 → 답. 받기 실패 → `NotFound`(실패 기억). 실패 기억은 1,000개를 넘으면 오래된 것부터 버려요.
- [ ] **Step 1: 실패 시험** — `t72`(가짜 세상·한 번 받은 뒤)
  - `plan_detail_cached`: 같은 요금제 두 번 → 가짜 부른 수 1; 시계를 6시간 + 1초 넘기면 다시 부름.
  - `detail_none_cached_one_hour`: 빈 답 → `null`, 59분 뒤 다시 물어도 부르지 않음, 61분 뒤 부름.
  - `detail_down_not_cached`: 부르기 실패 → 503 `sales_detail_down`, 가짜를 고친 뒤 바로 다시 물으면 성공.
  - `device_detail_uses_saved_idx`: 단말 상세가 그 통신사의 `device_idx`로 부름, 색상 그림 칸이 64자 번호.
  - `img_fetch_once_then_file`: 카드 그림 번호로 두 번 → 가짜 부른 수 1, `Content-Type: image/png`.
  - `img_unknown_id_404`: 등록 안 된 64자 → 404; `abc` → 400.
  - `img_wrong_type_404_not_saved`: HTML 바이트 → 404, 파일 없음; 가짜를 PNG로 고쳐도 9분 뒤에는 404이고 가짜 부른 수 그대로(실패 기억), 11분 뒤에는 200.
  - `img_same_id_fetched_once`: 가짜 그림 답을 늦게(`delay`) 해 두고 같은 번호를 동시에 셋 → 모두 200, 가짜 부른 수 1.
  - `register_rejects_http_and_ports`: 세상의 그림 주소에 `http://`·`:8443`을 넣고 받으면 그 칸은 `""`이고 `sales_images`에 없음.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --offline --test t72_sales_api` → 실패.
- [ ] **Step 3: 만들기** — 위 Interfaces 그대로.
- [ ] **Step 4: 통과 확인** — 같은 명령 통과.
- [ ] **Step 5: 커밋** — `feat(판매): 상세 6시간 기억 · 그림은 처음 달라고 할 때 받아 보관`

### Task 9: 앱 · PC 주소

**Files:**
- Create: `inventory/server/src/sales/api.rs`
- Modify: `inventory/server/src/api_v1.rs`, `src/pc/mod.rs`, `src/http/mod.rs`, `src/pc/gate.rs`(Task 10이 문지기를 고치기 전까지 `OfficeGet`을 써도 돼요 — Task 10이 `SalesGet`으로 바꿔요), `tests/t72_sales_api.rs`, `tests/t17_no_leak.rs`, `tests/t32_pc_registry.rs`

**Interfaces:**
- Consumes: Task 5·6·8.
- Produces(처리기, 약속 2·3장 모양 그대로):
  - 앱(`_: Gate, _key: Key`): `GET /api/v1/sales/data?have=`, `GET /api/v1/sales/admin?have=`, `GET /api/v1/sales/detail?kind=&id=&car=&code=&wcar=&key=`, `GET /api/v1/sales/img/{img}`.
  - PC: `GET /pc/api/sales/data|admin|detail`(직원·개통실·관리자), `GET /pc/api/sales/runs`·`GET /pc/api/sales/changes?run=`(개통실·관리자), `POST /pc/api/sales/fetch`(`OfficeWrite`, `fetch::start(st, 사람 이름, Why::Manual)`, 기록 `sales_fetch {run}`), `PUT /pc/api/sales/admin/{key}`(`AdminWrite`, 기록 `settings_changed {what:"sales_admin", field, before, after}` 앞 200자), `GET|PUT /pc/api/sales/source`(`AdminGet`/`AdminWrite`, 기록 `settings_changed {what:"sales_source", before:"(바뀜)", after:"(바뀜)"}`), `GET /pc/sales/img/{img}`(API 층 밖, `/pc/photos`와 같은 자리).
  - `sales/data`: `latest` 기억(번호가 같으면 다시 풀지 않음) → `{id, same, snap?}`. `have`가 정수 글이 아니면 400 `bad_request`(`field: "have"`). `latest_ok`가 있어도 기억이 비었고 그 파일을 못 읽으면(되살린 뒤) 404 `sales_no_data`(약속 1-9) — 다음 tick의 `Missing`이 받아요(Task 7).
  - 그림 답(`/api/v1/sales/img/{img}`·`/pc/sales/img/{img}`): `Content-Type` = `image::image`가 준 종류, `X-Content-Type-Options: nosniff`, 나머지 머리글은 바깥 층 그대로(`Cache-Control: no-store`).
  - `sales/runs`: `{running, source_set, latest_id, runs}`(30개).
- [ ] **Step 1: 실패 시험**
  - `t72`: `app_data_same_and_new`(`have` 없음 → `snap` 있음; `have`=그 번호 → `same:true`이고 `snap` 없음; `have=x` → 400); `no_data_404`(받기 전 → 404 `sales_no_data`); `admin_put_and_get`(관리자 `PUT adds` → `rev` = `next_id(1, 시험 시계)`(1보다 큼), 앱 `admin?have=1` → `values.adds`가 그 값, `have=<그 rev>` → `same:true`; 틀린 모양 → 400 `bad_admin_value`·`field:"adds"`; 모르는 키 → 404; 같은 값 다시 → `rev` 그대로·기록 하나뿐); `data_file_missing_404`(한 번 받은 뒤 서버를 새로 켜고(기억 비움) 그 판 파일을 지우면 `sales/data` → 404 `sales_no_data`; `have`를 줘도 같음); `img_headers`(받은 PNG → 200, `Content-Type: image/png`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`); `source_put_rules`(`http://`·`?`·`#`·`u:p@`·201자 → 400 `field:"base"`; 끝 `/` 지움; `GET`은 관리자만, 개통실 403; 기록 `before`·`after`가 `(바뀜)`이고 주소 글이 `events` 어디에도 없음); `fetch_button`(개통실 `POST sales/fetch` → `{run, started:true}`, 곧바로 다시 → `started:false`; 주소 없음 → 409 `sales_off`); `runs_and_changes_shape`.
  - `t17`: 약속 표(`CONTRACT_ROUTES`)에 네 줄 더하고 `samples()`에 견본 넷 — 받은 뒤의 `sales/data`·`sales/admin`·`sales/detail`(요금제), 그리고 `sales/img`는 **등록 안 된 64자 번호의 JSON 404 실패 답**(t17 견본은 JSON 머리글·JSON 몸을 봐요, 그림 바이트는 위 `img_headers`가 봐요); 모든 앱 답에 금지 키가 없음(지금 시험이 그대로 봐요).
  - `t32`: `ROUTES`에 PC 주소 아홉 줄, `ADMIN_ONLY`에 `PUT /sales/admin/{key}`·`GET /sales/source`·`PUT /sales/source`; `every_pc_route_guards_in_order`의 자리 값 시험 수를 새 `{key}` 하나만큼 고쳐요(`{key}`는 `abc`→404 `not_found`, `0`→404).
- [ ] **Step 2: 실패 확인** — `cargo test --locked --offline --test t72_sales_api --test t17_no_leak --test t32_pc_registry` → 실패.
- [ ] **Step 3: 만들기** — 위 Interfaces 그대로.
- [ ] **Step 4: 통과 확인** — 같은 명령 통과.
- [ ] **Step 5: 커밋** — `feat(판매): 앱·PC 판매 주소 — 자료 · 관리 값 · 상세 · 그림 · 받기 기록`

### Task 10: 매장 PC 직원 로그인

**Files:**
- Create: `inventory/server/tests/t73_pc_staff.rs`
- Modify: `inventory/server/src/pc/gate.rs`, `src/pc/session.rs`, `src/pc/login.rs`, `src/pc/admin.rs`, `src/sales/api.rs`, `src/testkit.rs`(`TestServer::pc_staff(name)`), `tests/t32_pc_registry.rs`

**Interfaces:**
- Produces:
  - `Guard<const ORIGIN: bool, const WRITE: bool, const ADMIN: bool, const STAFF: bool>`; 지금 별칭 다섯은 `STAFF = false`; 새 `pub type SalesGet = Guard<false, false, false, true>`, `pub type AnyGet = SalesGet`. `STAFF`가 거짓인데 세션 역할이 `staff`면 403 `forbidden`(쿠키·`Origin`·쓰기 멈춤 다음, `ADMIN` 검사 앞).
  - `find_pc_session`이 `role = 'staff'`를 받아요. `GET /pc/api/session`·`POST /pc/api/logout`은 직원도 돼요(`session::get`의 문지기 → `SalesGet`). 직원의 `GET /pc/api/session` 답은 `role`·`name`·`display`·`expires_at`·`server_version`만이에요(`public_url`·`notices`는 개통실·관리자만 — 운영 알림·공개 주소를 직원 화면에 보이지 않게).
  - 로그인 `as:"staff"`: `office`와 같은 차례(잠금 → 6자리 → 입구 → 짝) 다음 개통실 명단은 보지 않아요. 짝이 승인됨 → `staff` 세션; 대기 → 대기표의 `role` = `staff`(`issue_wait`에 역할 인자); `login/wait`의 `collect`는 대기표의 `role`로 세션을 열어요(`office` 대기표만 개통실 명단을 봐요). 답 `{status:"ok", role:"staff", …}`. 새 짝 알림 `new_browser` 그대로.
  - `device_row`에 `"as"`: PC 줄이면 그 기기의 가장 최근 PC 세션·대기표의 `role`, 없으면 `null`; 앱 줄은 `null`.
  - `testkit::TestServer::pc_staff(name) -> Http`(`pc_office`와 같은 길, 역할 `Staff`).
- [ ] **Step 1: 실패 시험** — `t73_pc_staff.rs`
  - `staff_login_waits_then_session`: 가짜 입구에 개통실 아닌 사람 → `as:"staff"` 로그인 → `pending` 대기표 → 관리자 승인 → `login/wait` → `role:"staff"` 세션 쿠키; `GET /pc/api/session`의 `role` = `staff`.
  - `staff_four_digit_pin`: 4자리 → `pin_too_short`.
  - `office_pair_serves_staff`: 개통실로 승인받은 (브라우저, 사람)이 `as:"staff"`로 오면 대기 없이 바로 세션.
  - `office_wait_still_needs_office_names`: `as:"office"`로 대기 중 명단에서 빠지면 `login/wait` → 403(지금 그대로).
  - `device_list_shows_as`: 기기 목록 그 줄의 `as` = `staff`.
  - `staff_reads_sales`: 직원 쿠키 → `sales/data`·`admin`·`detail`·`/pc/sales/img/…` 200(받은 뒤), `sales/runs`·`sales/fetch` 403.
  - `staff_session_is_trimmed`: 직원 `GET /pc/api/session`의 키가 정확히 `role`·`name`·`display`·`expires_at`·`server_version`; 개통실 답에는 `public_url`·`notices`가 그대로 있어요.
  - `staff_photos_forbidden`: 직원 쿠키로 `GET /pc/photos/<사진 번호>`(API 층 밖, `OfficeGet`) → 403 `forbidden`.
  - `t32`에 `staff_cookie_forbidden_everywhere_but_sales`: `ROUTES` 전부를 직원 쿠키로 → 직원 주소(`GET /session`·`POST /logout`·`POST /login`·`POST /login/wait`·판매 읽기 셋)만 빼고 모두 403 `forbidden`(바꾸는 요청은 `Origin` 있는 손님으로).
- [ ] **Step 2: 실패 확인** — `cargo test --locked --offline --test t73_pc_staff --test t32_pc_registry` → 실패.
- [ ] **Step 3: 만들기** — 위 Interfaces 그대로.
- [ ] **Step 4: 통과 확인** — 같은 명령과 `t19_pc_scope`·`t20_pc_login`·`t21_pc_admin` 통과.
- [ ] **Step 5: 커밋** — `feat(판매): 매장 PC 직원 로그인 — 상담 주소만`

### Task 11: 알림 `sales_fail` · 전체 시험

**Files:**
- Modify: `attendance/Code.gs`(`INV_ALERT_`에 한 줄), `attendance/test/f9-inventory-door.test.js`(알림 표). 가짜 입구(`door/fake.rs`)는 Task 6이 이미 고쳤어요.

**Interfaces:**
- Produces: `INV_ALERT_.sales_fail = { t: '판매 자료: 오늘 제로노트 자료를 못 받았어요. 어제 자료로 상담해요.', cap: 1, srv: true, need: [] }`.
- [ ] **Step 1: 실패 시험** — `f9`의 `ALERTS` 표에 `['sales_fail', '판매 자료: 오늘 제로노트 자료를 못 받았어요. 어제 자료로 상담해요.', 1, true, []]`, `:1133`의 `assert.equal(ALERTS.length, 14)` → 15; `post(g, 'alert', {code:'sales_fail'}).sent` 참, 같은 날 둘째는 거짓.
- [ ] **Step 2: 실패 확인** — `cd attendance && node --test test/f9-inventory-door.test.js` → 실패.
- [ ] **Step 3: 만들기** — 한 줄씩.
- [ ] **Step 4: 통과 확인** — 출퇴근 전체(`node --test test/*.test.js`)와 서버 전체(`cargo test … --no-fail-fast`) 모두 0 failed. `cargo clippy`는 CI에 없지만 `cargo build`의 경고 0개를 봐요.
- [ ] **Step 5: 커밋** — `feat(판매): 받기 실패 알림 — 출퇴근 입구 sales_fail` (본문에 "출퇴근 입구를 다시 배포해야 알림이 가요" 한 줄)

### Task 12: 서버 판 0.3.0

**Files:**
- Modify: `inventory/server/Cargo.toml`(`version = "0.3.0"`), `inventory/server/Cargo.lock`(`goodphone-server` 줄의 판만), `tests/t01_smoke.rs`, `tests/t42_launcher.rs`, `tests/t43_switch.rs`

**Interfaces:**
- Produces: `server_version()` = `"0.3.0"`. 판 글을 쓰는 옛 시험 중 **서버 판을 뜻하는 것만** 고쳐요: `t01:23` `"0.2.0"` → `"0.3.0"`; `t42`·`t43`은 시험 exe가 자기 판을 말하므로 `"0.2.0"` → `"0.3.0"`, `"0.1.9"` → `"0.2.9"`, `"0.2.1"` → `"0.3.1"`. `min_app_version` 값(`t06`·`t08`·`t29`의 `"0.2.0"`)은 앱 판 설정이라 그대로예요.

- [ ] **Step 1: 실패 시험** — `t01`·`t42`·`t43`의 판 글을 위처럼 고쳐요.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --offline --test t01_smoke` → `0.2.0` ≠ `0.3.0`로 실패.
- [ ] **Step 3: 만들기** — `Cargo.toml` 판을 올리고 `cargo build --offline`(이때만 `--locked` 없이 한 번)으로 `Cargo.lock`의 `goodphone-server` 판 줄을 맞춘 뒤 `git diff Cargo.lock`이 그 한 줄뿐인지 봐요.
- [ ] **Step 4: 통과 확인** — `t01_smoke`·`t42_launcher`·`t43_switch` 통과, 그다음 서버 전체(`--no-fail-fast`) 0 failed.
- [ ] **Step 5: 커밋** — `chore(판매): 서버 판 0.3.0`
