# 굳폰 재고 2단계 계획 2A: 서버 (판매·이동·나감·확인할 것·현황·재고조사) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 2단계 설계의 서버 쪽 전부(표 판 2, 1단계 바뀜, `look`·`actions`·이동·나감·확인할 것·현황·재고조사)를 `inventory/server/`에 더해요. 1단계 시험은 모두 그대로 통과해요.

**Architecture:** 새 모듈 `action/`이 일의 종류·규칙(순수 함수)·영수증·한 트랜잭션 적용을 맡고, 앱 주소(`/api/v1/look`·`actions`·`moves/incoming`·`stock`·`stocktakes`)와 PC 주소(한 대 버튼·이동·확인할 것·현황·재고조사)가 그 위에 얹혀요.
표는 판 2로 칸과 표를 더하기만 해요. 모든 상태 바꿈은 1단계처럼 쓰기 스레드의 한 트랜잭션(`st.db.write`) 안에서 일어나고, 출퇴근 입구는 그 앞에서만 불러요.

**Tech Stack:** 1단계와 같아요(Rust 1.97.0 · axum 0.8.9 · rusqlite 0.43.0 · serde_json · sha2 · hmac). 새 크레이트는 없어요.

**Spec:** 뜻은 [`docs/superpowers/specs/2026-12-15-inventory-stage2-design.md`](../specs/2026-12-15-inventory-stage2-design.md)(아래 '설계'), 모양은 [`docs/superpowers/specs/2026-12-15-inventory-stage2-contracts.md`](../specs/2026-12-15-inventory-stage2-contracts.md)(아래 '약속'). 1단계 약속은 '1약속'이라고 써요. 둘이 다르면 설계가 맞아요.

**이 계획이 만들지 않는 것**

| 무엇 | 어느 계획 |
|---|---|
| PC 화면(탭·버튼·현황 표) | 2B |
| 앱 0.2.0(보내기 대기 넓히기·[찍어서 처리]·받을 이동·모델 찾기·재고조사·카톡) | 2C |
| 안내서 | 2D |
| 3단계(엑셀대량입고·처음 재고·종합재고·장부 대조·텔레그램·붙여넣기 반품) | 3단계 |

## Global Constraints

- **공개 저장소예요.** 시험 값은 지어낸 것만: 이름 `김시험`(0420, 다산)·`이시험`(1357, 창동)·`박시험`(735190, 사무실(왕), 개통실)·`테스트`(2468, 다산, 시험 사람), 위치 `본점`·`창동`·`다산`, 거래처 `시험거래처`, 번호 `0000001`…·`TESTSN0001`…. 진짜 IMEI·일련번호·직원 이름은 어디에도 넣지 않아요.
- GitHub 릴리스·태그를 만들지 않아요. `upload` 가지를 만들지 않아요. 올리는 곳은 `ccr-880a1e86-rwmdpf`뿐이에요.
- 비밀(비밀번호·열쇠·영수증 열쇠)은 로그·`events`·오류 글·시험 출력에 남기지 않아요.
- rustc 1.97.0에서 빌드돼요. edition 2021. 새 크레이트 금지. `unsafe` 금지.
- **윈도우에서도 모든 시험이 통과해야 해요**(CI가 ubuntu·windows에서 `cargo test --locked`). 임시 폴더는 `tempfile`, 경로는 `Path::join`.
- 시각은 `st.clock.now_ms()`만 써요. 시험은 `ts.advance(..)`로 시계를 옮겨요.
- **쓰기 트랜잭션 안에서 출퇴근 입구를 부르지 않아요.** `work::current`/`work::fresh`는 `st.db.write` 앞에서 불러요. `look`·`moves/incoming`은 입구를 아예 부르지 않고 `work::stored`만 써요(설계 4-2).
- DB: `DELETE`·`INSERT OR REPLACE` 금지(트리거가 막아요). 덮어쓰기는 `INSERT … ON CONFLICT … DO UPDATE`. `INSERT`·`UPDATE`에 `chg`를 쓰지 않아요. 표 판 올리기는 더하기만 해요(`ALTER TABLE … ADD COLUMN`, `CREATE TABLE`, `CREATE INDEX`).
- 실패는 `ApiError` 하나로(1약속 0-3). 새 코드는 `action_blocked`(409)뿐이에요(약속 1-10).
- `/api/v1`의 어떤 응답에도 1약속 2-1의 금지 칸(`cost`·`payment`·`marks`·`data`·`before`·`after` 등)이 없어야 해요. 새 앱 주소마다 `t17_no_leak`의 `CONTRACT_ROUTES`와 `samples()`에 본보기를 더해요(빠지면 `every_route_has_a_sample`가 깨져요).
- PC 주소를 더하면 `t32_pc_registry`의 고정 목록도 같이 고쳐요(49 → 62, 약속 3-1).
- 숫자(약속 0-2·0-3, `src/limits.rs`에 상수): `UNITS_MAX` 500(look·일), `STOCKTAKE_MAX` 2,000, `STOCK_Q_MIN` 2 · `STOCK_Q_MAX` 40(빈칸 뺀 글자 수), `STOCK_ROWS_MAX` 50, `CUSTOMER_OUT_CHECK_MS` 4일, `MOVE_LATE_MS` 24시간, `LATE_MS` 30분(있음), `TEXT_MAX` 200(사유·비고, 있음), `RECENT_MS` 14일(끝난 이동·확인한 것 목록, 있음), `STOCKTAKE_LIST_MS` 30일.
- 화면 글(`message`)과 주석은 쉬운 한국어 해요체, 식별자는 영어예요.
- 시험 명령: `cd inventory/server && cargo test --locked --offline`(전체). 한 파일은 `cargo test --locked --offline --test t62_actions`. 형식은 `cargo fmt --check`(server 안에서만. **`cargo fmt -p goodphone-core`는 절대 돌리지 않아요**).
- 커밋: Task마다 하나(시험과 구현을 같이), 한국어 제목 + `feat(server):` 같은 앞머리, 본문에 `Tests:` 줄, 끝에 세션이 주는 꼬리말(`Co-Authored-By`, `Claude-Session`). `git add`는 Task에 적은 경로만 해요.

## 정해 둔 것 (설계·약속이 만드는 사람에게 맡긴 것)

- **이동중 폰의 `units.place_id`는 보낸 곳 그대로**예요. 받을 곳은 `to_place_id`예요. 그래서 '여기서 보낸 박스' = `transit AND place_id = 여기`, '여기로 오는 중' = `transit AND to_place_id = 여기`예요. 고객분출 폰도 `place_id`가 남아요(현황은 위치 칸에 넣지 않아요).
- **`state_at` = 상태나 위치가 마지막으로 바뀐 때**예요(이관·위치 고치기도 고쳐요. 재고조사의 '조사 중 바뀜'이 이 칸을 봐요). 불량 표시는 고치지 않아요. 1단계 화살표(확인·반려·빼기·되돌리기)도 이 칸을 고쳐요.
- **재고조사 결과는 `stocktakes.result`(JSON 글) 한 칸에** 둬요. 설계 11-1의 `stocktake_units` 표는 만들지 않아요(같은 내용을 두 번 두지 않게. 필요해지면 판 3에서 더해요).
- 확인할 것의 폰 목록은 따로 두지 않고 `events.action_id`로 찾아요.
- '예전에 나감 n대'는 저장하지 않고 세요(같은 번호, 같은 시험 표시의 `out` 폰이 그 폰보다 앞서 있음).
- PC에서 한 일도 `actions` 줄을 만들어요(`source = 'pc'`, 서버가 정한 UUID, 영수증 없음).

## Review Focus

1. **확인 전에 팔린 폰이 있는 묶음을 개통실이 반려·빼기·확인 취소하려 함**: 반려·빼기는 409 `bad_state`, 확인 취소는 그 폰을 건드리지 않아야 해요 → Task 2 `t59_confirm_sold::reject_and_remove_refuse_when_sold_unconfirmed`, `undo_confirm_reverts_only_untouched_stock`.
2. **같은 `action_id`가 같은 순간에 두 번 옴**(앱이 다시 보냄): 일 줄 하나, 기록 한 벌, 두 답이 같아야 해요 → Task 5 `t62_actions::same_action_id_at_once_one_row`.
3. **같은 번호의 진짜 폰과 시험 폰이 함께 살아 있음**: `테스트`가 팔면 시험 폰만, 다른 사람이 팔면 진짜 폰만 바뀌어요 → Task 5 `t62_actions::test_person_touches_only_test_unit`.
4. **판 1 전체 백업 + 판 2 차이분 되살리기**: 거절되지 않고 새 표의 줄까지 돌아와야 해요 → Task 1 `t58_schema_v2::v2_delta_applies_on_v1_full_after_staged_migrate`.
5. **서버가 꺼진 아침에 받기가 보내기보다 먼저 도착**: 받기는 거절되지만 `late_conflict`가 남고 `late: true`, 보내기가 들어간 뒤 같은 받기를 다시 보내면 들어가고 확인할 것이 저절로 확인돼요 → Task 6 `t63_action_late::receive_before_send_then_retry_resolves`.

---

## File Structure

| 파일 | 맡은 일 하나 |
|---|---|
| `src/db/schema_v2.sql` (새) | 판 2의 `ALTER`·`CREATE`·채우기 |
| `src/db/schema.rs` | `SCHEMA_VERSION = 2`, `TRACKED_V2`, `to_v2`, `migrate_to` |
| `src/backup/delta.rs` · `src/backup/full.rs` · `src/restore.rs` | 판 2 표를 차이분에 넣기, 판 올린 뒤 전체 백업, 되살리기에서 먼저 판 올리기 |
| `src/action/mod.rs` (새) | 모듈 묶음과 공용 타입(`Doer`) |
| `src/action/kind.rs` (새) | `Kind`(일 종류 14가지) |
| `src/action/rules.rs` (새) | `UnitNow`·`Viewer`·`group`·`can`(순수 함수) |
| `src/action/receipt.rs` (새) | 일 내용 해시·서명·확인(`gp-action-v1\n`) |
| `src/action/body.rs` (새) | `POST actions` 본문 읽기 |
| `src/action/apply.rs` (새) | 한 트랜잭션 안의 적용(폰 찾기·규칙·상태·기록·일 줄·이동·확인할 것) |
| `src/action/handler.rs` (새) | `POST /api/v1/actions`(멱등·영수증·일하는 곳·늦은 거절) |
| `src/action/look.rs` (새) | `POST /api/v1/look` |
| `src/action/moves.rs` (새) | 이동 상태 계산, `GET /api/v1/moves/incoming`, PC 이동 목록 쿼리 |
| `src/action/checks.rs` (새) | 확인할 것 저장·저절로 확인·계산하는 줄 |
| `src/stock.rs` (새) | 현황 세기(PC 표·앱 모델 찾기 공용) |
| `src/stocktake.rs` (새) | 재고조사 비교·저장 |
| `src/pc/units_out.rs` (새) | PC 한 대 버튼 5개 |
| `src/pc/checks.rs` · `src/pc/moves.rs` · `src/pc/stock.rs` · `src/pc/stocktakes.rs` (새) | PC 읽기 주소 |
| `src/intake/arrows.rs` · `src/intake/judge.rs` · `src/intake/check.rs` · `src/intake/place.rs` | 1단계 바뀜(확인 표시·예전에 나감·일하는 곳 정하기 나누기) |
| `src/pc/view.rs` · `src/pc/batches.rs` · `src/pc/admin.rs` · `src/pc/edit.rs` · `src/pc/cost.rs` · `src/pc/models.rs` · `src/pc/lookup.rs` · `src/lookup.rs` · `src/jobs.rs` · `src/events.rs` · `src/error.rs` · `src/limits.rs` · `src/api_v1.rs` · `src/pc/mod.rs` · `src/lib.rs` | 칸·규칙·주소 더하기 |
| `src/testkit.rs` | 시험 도우미 더하기(아래 Task마다) |
| `tests/t58_schema_v2.rs` … `tests/t69_stocktakes.rs` (새) | Task마다 하나 |

---

### Task 1: 표 판 2 · 되살리기에서 먼저 판 올리기 · 판 올린 뒤 전체 백업

**Files:**
- Create: `src/db/schema_v2.sql`, `tests/t58_schema_v2.rs`
- Modify: `src/db/schema.rs`, `src/backup/delta.rs`, `src/backup/full.rs`, `src/restore.rs`, 판 1을 고정한 시험(`tests/t03_db.rs`·`tests/t36_backup_delta.rs`에서 `SCHEMA_VERSION`·표 목록을 보는 곳)

**Interfaces:**
- Produces: `schema::SCHEMA_VERSION = 2`, `schema::TRACKED_V2: [&str; 5]`(`actions`·`moves`·`move_units`·`checks`·`stocktakes`), `schema::tracked() -> impl Iterator<Item=&'static str>`(판 1 + 판 2), `schema::migrate_to(conn: &mut Connection, target: i64) -> Result<(), DbOpenError>`(시험용, `migrate`가 이걸 `SCHEMA_VERSION`으로 불러요), `restore::prepare_staged(conn: &mut Connection) -> Result<(), RestoreErr>`(판 올리기 + `configure`), `local_kv` 열쇠 `full_after_schema`.

판 2의 칸과 표(설계 11-1, 약속 1장. 이름은 이대로):
- `units`: `out_kind TEXT CHECK (out_kind IS NULL OR out_kind IN ('sale','return','lost'))`, `out_at INTEGER`, `to_place_id INTEGER`, `move_id TEXT`, `state_at INTEGER`, `prev_state TEXT`, `prev_place_id INTEGER`, `confirmed_at INTEGER`, `last_action_id TEXT`.
- `events`: `action_id TEXT` + 색인 `events_action ON events(action_id) WHERE action_id IS NOT NULL`.
- 색인: `units_state_place ON units(state, place_id)`, `units_to_place ON units(to_place_id) WHERE state = 'transit'`.
- `actions`: `action_id TEXT PRIMARY KEY`, `kind TEXT NOT NULL CHECK (kind IN (약속 1-2의 14가지))`, `source TEXT NOT NULL CHECK (source IN ('app','pc'))`, `actor_name`, `actor_gen`, `actor_role TEXT NOT NULL CHECK (actor_role IN ('staff','office','admin'))`, `actor_display`, `actor_device_id INTEGER`, `done_at INTEGER NOT NULL`, `phone_done_at INTEGER`, `clock_offset_ms INTEGER`, `received_at INTEGER NOT NULL`, `place_id INTEGER`, `to_place_id INTEGER`, `reason TEXT`, `note TEXT`, `place_reason TEXT`, `unit_count INTEGER NOT NULL`, `flag_place_guess`·`flag_place_changed`·`flag_no_attendance`·`flag_phone_clock`·`flag_late`·`flag_replayed`·`test` (모두 `INTEGER NOT NULL DEFAULT 0`), `app_version TEXT`, `content_hash TEXT`, `first_result TEXT NOT NULL`, `chg`, `deleted`. 색인 `actions_done ON actions(done_at)`.
- `moves`: `move_id TEXT PRIMARY KEY`, `from_place_id INTEGER NOT NULL`, `to_place_id INTEGER NOT NULL`, `unit_count INTEGER NOT NULL`, `sent_at INTEGER NOT NULL`, `sent_by TEXT NOT NULL`, `note TEXT`, `test INTEGER NOT NULL DEFAULT 0`, `chg`, `deleted`.
- `move_units`: `move_id TEXT NOT NULL`, `unit_id INTEGER NOT NULL`, `result TEXT CHECK (result IS NULL OR result IN ('received','received_other','sold','cancelled','returned','lost'))`, `result_at INTEGER`, `result_action_id TEXT`, `chg`, `deleted`, `PRIMARY KEY (move_id, unit_id)`. 색인 `move_units_open ON move_units(unit_id) WHERE result IS NULL`.
- `checks`: `check_id INTEGER PRIMARY KEY`, `kind TEXT NOT NULL CHECK (kind IN ('take_over','receive_other','revive','late_conflict','replay_failed'))`, `action_id TEXT NOT NULL`, `place_id INTEGER`, `actor_display TEXT`, `reason TEXT`, `body TEXT`, `test INTEGER NOT NULL DEFAULT 0`, `created_at INTEGER NOT NULL`, `done_at INTEGER`, `done_by TEXT`, `done_note TEXT`, `chg`, `deleted`. 고유 색인 `checks_once ON checks(kind, action_id)`.
- `stocktakes`: `stocktake_id TEXT PRIMARY KEY`, `place_id INTEGER NOT NULL`, `supplier_id INTEGER`, `actor_name`, `actor_display`, `actor_role TEXT NOT NULL`, `started_at INTEGER NOT NULL`, `done_at INTEGER NOT NULL`, `expected`·`seen`·`missing`·`extra INTEGER NOT NULL`, `test INTEGER NOT NULL DEFAULT 0`, `result TEXT NOT NULL`, `chg`, `deleted`.
- 채우기: `confirmed_at` = 그 묶음의 `confirmed_at`(없으면 `registered_at`), 상태가 `pending`·`rejected`가 아닌 폰만. `state_at` = `COALESCE(confirmed_at, rejected_at, 묶음 registered_at)`.
- `to_v2`가 끝에 `local_kv`에 `full_after_schema = '2'`를 넣어요(`local_kv`는 백업에 안 들어가요).

- [ ] **Step 1: 실패하는 시험을 써요** (`tests/t58_schema_v2.rs`)
  - `fresh_db_is_v2_with_new_tables_and_columns`: `TestServer::start()`의 DB에서 `PRAGMA user_version` = 2, 위 다섯 표가 있고 `units`에 아홉 칸, `events`에 `action_id`가 있어요. 다섯 표 모두 `INSERT` 뒤 `chg > 0`이고 `DELETE`가 `rows are never deleted`로 막혀요.
  - `v1_db_migrates_and_backfills`: 임시 파일 DB를 `migrate_to(.., 1)`로 만들고 확인된 묶음(폰 `stock` 둘, `confirmed_at = 1000`)과 `pending` 묶음을 넣은 뒤 `migrate` → `stock` 폰의 `confirmed_at = 1000`·`state_at = 1000`, `pending` 폰의 `confirmed_at IS NULL`·`state_at` = 그 묶음 `registered_at`, `local_kv`의 `full_after_schema = '2'`.
  - `v2_delta_applies_on_v1_full_after_staged_migrate`: 판 1 DB(위처럼)의 바이트를 두고, 같은 DB를 판 2로 올린 사본에 `actions` 한 줄과 `units.out_kind` 바꿈을 쓴 뒤 `delta::collect` → 판 1 바이트로 연 연결에 `restore::prepare_staged` → `delta::apply`가 `Ok`이고 그 `actions` 줄과 `out_kind`가 있어요. `prepare_staged` 없이 `apply`하면 `delta_shape`예요(지금의 실패를 고정).
  - `full_backup_due_after_schema_bump`: 설치를 마친 서버(`setup_done`)에서 오늘 성공한 전체가 장부에 있고 `full_after_schema`가 `'2'`면 `full::full_due` = 참, 빈 글이면 거짓(오늘 이미 했으니까). `run_full`이 성공하면 값이 빈 글이 돼요.
  - `delta_tables_include_v2`: `delta::collect`의 표 목록에 판 2의 다섯 표가 있어요.

- [ ] **Step 2: 돌려서 실패를 봐요**
  Run: `cargo test --locked --offline --test t58_schema_v2`
  Expected: 컴파일 실패(`migrate_to`·`prepare_staged`가 없음) 또는 `user_version` 1.

- [ ] **Step 3: 만들어요**
  - `schema.rs`: `SCHEMA_VERSION = 2`, `STEPS = [to_v1, to_v2]`, `TRACKED_V2`, `tracked()`, `migrate_to`. `to_v2`는 `schema_v2.sql` + `TRACKED_V2`마다 `chg_triggers_sql` + `full_after_schema`.
  - `delta.rs`: `tables()`가 `schema::tracked()` + `events`.
  - `restore.rs`: ③ 온전함 확인 뒤 `prepare_staged(&mut conn)`(판 올리기 + `configure`)를 ④ 차이분보다 먼저 불러요.
  - `full.rs`: `full_due`가 다른 막힘(설치 전·재고 서버 아님·바쁨·30분 안 재시도)을 그대로 보고, `local_kv.full_after_schema`가 빈 글이 아니면 03:00·오늘 규칙 없이 참. `run_full`이 성공하면 그 값을 빈 글로 덮어써요(`ON CONFLICT … DO UPDATE`. `DELETE`는 쓰지 않아요).
  - 판 1을 고정한 시험(`t03`·`t36`)은 판 2에 맞게 고치고, 왜 고쳤는지 시험 설명에 한 줄 남겨요.

- [ ] **Step 4: 돌려서 통과를 봐요**
  Run: `cargo test --locked --offline --test t58_schema_v2 && cargo test --locked --offline`
  Expected: 모두 통과.

- [ ] **Step 5: 커밋**
  `git add src/db/schema.rs src/db/schema_v2.sql src/backup/delta.rs src/backup/full.rs src/restore.rs tests/t58_schema_v2.rs tests/t03_db.rs tests/t36_backup_delta.rs`
  제목: `feat(server): 표 판 2 · 되살리기 전에 판 올리기 · 판 올린 뒤 전체 백업`

### Task 2: 확인 표시와 묶음 상태 (설계 3-1, 11-4 · 점검 C1·R5)

**Files:**
- Create: `tests/t59_confirm_sold.rs`
- Modify: `src/intake/arrows.rs`, `src/pc/view.rs`, `src/pc/batches.rs`, `src/pc/admin.rs`, `src/testkit.rs`

**Interfaces:**
- Consumes: Task 1의 `units.confirmed_at`·`state_at`·`last_action_id`.
- Produces:
  - `arrows::recompute_batch_state` 규칙: `pending` 폰이 있거나 `state = 'out' AND confirmed_at IS NULL`인 폰이 있으면 `pending`, 모두 `rejected`면 `rejected`, 아니면 `confirmed`.
  - `arrows::apply(.., Arrow::Confirm, ..)`의 돌려주는 값이 `Confirmed { moved: Vec<i64>, stamped_sold: Vec<i64> }`로 바뀌어요(둘 다 비면 `bad_state`). 확인 때 `moved`와 `stamped_sold` 모두 `confirmed_at = now`, `moved`는 `state_at = now`.
  - `Arrow::RejectBatch`·`Arrow::RemoveUnit`: 그 묶음에 확인 전 판매가 있으면 `bad_state`(글 약속 1-10).
  - `Arrow::UndoConfirm`: `stock AND last_action_id IS NULL`인 폰만, `confirmed_at = NULL`, `state_at = now`. 돌려주는 값에 `kept`(그대로 둔 살아 있는·나간 폰 수). 돌릴 폰이 없으면 `bad_state`(글 약속 1-10).
  - 1단계 다른 화살표도 `state_at = now`.
  - `view::confirm_blockers`: `model_missing`·`carrier_unknown`를 `pending` 폰과 확인 전 판매 폰 모두에서 봐요. `marks.sold_unconfirmed` = 확인 전 판매 수.
  - `testkit::seed::mark_out(ts, number, kind: &str, confirmed: bool)`: 그 번호의 마지막 폰을 `out`·`out_kind`로, `confirmed`면 `confirmed_at = now`. `testkit::seed::touch_action(ts, number, action_id)`: `last_action_id`만 채워요.

- [ ] **Step 1: 실패하는 시험을 써요** (`tests/t59_confirm_sold.rs`. 묶음은 `ts.app_batch`, 판매는 `seed::mark_out(.., "sale", false)`로 흉내 내요)
  - `sold_before_confirm_keeps_batch_pending`: 두 대 묶음의 두 대를 모두 확인 전 판매 → `GET /pc/api/batches/{id}`의 `state` = `pending`, `marks.sold_unconfirmed` = 2.
  - `confirm_with_only_sold_units_stamps_them_and_fills_cost`: 출고가 있는 모델(t23의 `seed_a17`처럼) → 확인 200, `sold_count` = 2, `stock_count` = 0, 두 폰 `state = 'out'` 그대로·`confirmed_at` 있음·`cost = 319000`, 묶음 `confirmed`.
  - `confirm_blocks_on_sold_unit_without_model`: 모델 없는 폰을 확인 전 판매 → 확인 409 `confirm_blocked`, `blockers`에 `model_missing`.
  - `reject_and_remove_refuse_when_sold_unconfirmed`: 한 대 판매 뒤 `reject`·다른 폰 `remove` 둘 다 409 `bad_state`, 글에 `판매(개통)된 폰이 1대`. 폰 상태는 그대로.
  - `undo_confirm_reverts_only_untouched_stock`: 세 대 확인 → 한 대 `touch_action`, 한 대 `mark_out(sale, true)` → 관리자 `undo-confirm` 200, `kept` = 2, 손대지 않은 한 대만 `pending`·`confirmed_at IS NULL`, 묶음 `pending`.
  - `undo_confirm_with_nothing_to_revert_is_bad_state`: 모든 재고 폰에 `touch_action` → 409 `bad_state`.
  - `arrows_set_state_at`: 확인 뒤 옮긴 폰의 `state_at` = 그때 서버 시계.

- [ ] **Step 2: 돌려서 실패를 봐요**
  Run: `cargo test --locked --offline --test t59_confirm_sold`
  Expected: `sold_before_confirm_keeps_batch_pending`가 `confirmed`를 받아 실패(1단계 동작).

- [ ] **Step 3: 만들어요** (위 Interfaces 그대로. `pc/batches.rs::confirm`은 `moved`와 `stamped_sold` 모두에 `fill_release_price`, 답에 `sold_count`. `pc/admin.rs::undo_confirm`은 답에 `kept`.)

- [ ] **Step 4: 돌려서 통과를 봐요**
  Run: `cargo test --locked --offline --test t59_confirm_sold && cargo test --locked --offline`
  Expected: 모두 통과(t12·t23·t30 포함).

- [ ] **Step 5: 커밋** — `git add src/intake/arrows.rs src/pc/view.rs src/pc/batches.rs src/pc/admin.rs src/testkit.rs tests/t59_confirm_sold.rs` · 제목 `feat(server): 확인 전에 판 폰도 묶음 확인을 거치게`

### Task 3: 1단계의 나머지 바뀜 (예전에 나감 · 원가 대기 · 시험 정리 · PC 불량 기록 · 번호 찾기 칸) (점검 C3·C4·C5·C7)

**Files:**
- Create: `tests/t60_stage1_changes.rs`
- Modify: `src/intake/judge.rs`, `src/intake/check.rs`, `src/numbers.rs`, `src/pc/view.rs`, `src/pc/cost.rs`, `src/pc/models.rs`, `src/pc/edit.rs`, `src/events.rs`, `src/intake/arrows.rs`, `src/jobs.rs`, `src/lookup.rs`, `src/pc/lookup.rs`, `src/testkit.rs`

**Interfaces:**
- Produces:
  - `judge::Verdict::OutBefore { kind: String, date: String }`(막지 않음), 판정 글 `out_before`, `check`의 `counts.out_before`. 순서: 살아 있음(막힘) → `out_before` → `rejected_before` → `new`.
  - `numbers::last_out(conn, brand, number, test: bool) -> rusqlite::Result<Option<(String /*out_kind*/, i64 /*out_at*/)>>`.
  - `events.rs`: 약속 1-9의 새 종류 상수 전부(`UNIT_SOLD` … `STOCKTAKE_DONE`)와 `APP_KINDS`에 '가요' 열넷을 더함.
  - 원가 대기 조건 = `cost IS NULL AND state <> 'rejected'`(목록·`total`·`fill-cost`·`apply`·`paste`·묶음 `marks.cost_wait`).
  - `PATCH /pc/api/units/{id}`: `carrier`·`note`·`cost`·`payment`는 `rejected`가 아니면 돼요. `defect`는 살아 있는 상태만(아니면 409 `bad_state`), 기록은 `unit_defect`(`reason` "불량"/"정상")이고, 다른 칸 바꿈은 지금처럼 `unit_edited` 한 줄.
  - 시험 정리(`arrows::reject_test_batch` 또는 지금 이름): 그 묶음의 살아 있는 시험 폰 모두(`pending`·`stock`·`transit`·`customer_out`) → `rejected`(`rejected_via = 'test'`), 그 폰들의 열린 `move_units` → `cancelled`.
  - PC 묶음 `marks.out_before`(묶음 폰 가운데 같은 번호·같은 시험 표시의 `out` 폰이 그보다 앞선 `unit_id`로 있는 수). PC 폰 줄에 `out_kind`·`confirmed`·`to_place_name`.
  - 앱 `lookup`의 폰 줄에 `to_place_name`·`out_kind`·`out_date`·`confirmed`(약속 2-1). `out`이 아니면 `confirmed`는 없어요.
  - `testkit::seed::set_unit(ts, number, sql_set: &str)`: 마지막 폰에 `UPDATE units SET <sql_set>`(시험 전용).

- [ ] **Step 1: 실패하는 시험을 써요** (`tests/t60_stage1_changes.rs`)
  - `check_says_out_before_and_register_accepts`: 같은 번호의 묶음을 넣고 `mark_out(sale, true)` → 새 `POST check` 그 줄 `verdict` = `out_before`, `message`에 `판매`, `counts.out_before` = 1, 같은 묶음 `POST batches` 200(사유 없이).
  - `pc_batch_marks_out_before`: 위 새 묶음의 PC 보기 `marks.out_before` = 1.
  - `cost_wait_lists_moved_and_sold_units`: 원가 없는 폰 셋을 `transit`·`customer_out`·`out`(sale)로 `set_unit` → `GET /pc/api/cost-wait`에 셋 다, `total` = 3. 반려 폰은 없어요.
  - `patch_cost_and_carrier_on_out_unit`: `out` 폰에 `PATCH {cost:100000, carrier:"KT"}` 200. 반려 폰은 409 `bad_state`.
  - `patch_defect_writes_unit_defect_and_app_sees_it`: 재고 폰 `PATCH {defect:true}` → 기록 `unit_defect`(`reason` "불량") 한 줄, `unit_edited`는 없음, 앱 `GET /api/v1/lookup?n=`의 `events`에 `unit_defect`.
  - `patch_defect_on_out_unit_is_bad_state`.
  - `test_cleanup_rejects_every_live_test_unit_and_closes_moves`: 시험 묶음(`seed::test_batch`, 폰 넷)을 `pending`·`stock`·`transit`(`moves`·`move_units` 줄을 직접 넣음)·`customer_out`으로 → 6시간 `ts.advance` 뒤 정리 일(`ts.tick()` 또는 지금 시험이 쓰는 길) → 넷 다 `rejected`, `move_units.result = 'cancelled'`.
  - `lookup_shows_to_place_out_kind_confirmed`: 이동중 폰은 `to_place_name`, 확인 전 판매 폰은 `out_kind` `sale`·`confirmed` false, PC `POST /pc/api/lookup`도 같은 칸.
  - `check_blocked_messages_for_transit_and_customer_out`(설계 11-4): 창동→다산 이동중 번호의 `check` 줄 `verdict` `blocked`, `message` = `다산으로 이동 중이에요(창동에서)`. 창동 고객분출 번호는 `창동 고객분출이에요`. 등록은 지금처럼 409 `batch_blocked`.
  - `t10_check` 시험은 그대로 통과해야 해요(`counts`에 칸이 하나 더해질 뿐이에요).

- [ ] **Step 2: 돌려서 실패를 봐요** — Run: `cargo test --locked --offline --test t60_stage1_changes` · Expected: 판정이 `new`라서 실패 등.

- [ ] **Step 3: 만들어요** (위 Interfaces 그대로)

- [ ] **Step 4: 돌려서 통과를 봐요** — Run: `cargo test --locked --offline --test t60_stage1_changes && cargo test --locked --offline` · Expected: 모두 통과.

- [ ] **Step 5: 커밋** — Task의 Files 경로만 add · 제목 `feat(server): 예전에 나감 · 원가 대기 넓히기 · 시험 정리 · PC 불량 기록`

### Task 4: 일의 종류 · 규칙 · 영수증 (순수 함수)

**Files:**
- Create: `src/action/mod.rs`, `src/action/kind.rs`, `src/action/rules.rs`, `src/action/receipt.rs`, `tests/t61_action_rules.rs`
- Modify: `src/lib.rs`(`pub mod action;`)

**Interfaces:**
- Produces:
```rust
// kind.rs
pub enum Kind { Sell, CustomerOut, CustomerBack, Send, Receive, ReceiveOther, TakeOver, Revive,
                DefectOn, DefectOff, CancelSend, Return, Lost, CancelOut, FixPlace }
impl Kind {
    pub fn parse(s: &str) -> Option<Kind>;          // 약속 1-2의 글
    pub fn as_str(self) -> &'static str;
    pub fn needs_reason(self) -> bool;              // receive_other take_over revive cancel_send return lost cancel_out fix_place
    pub fn from_app(self) -> bool;                  // return lost cancel_out fix_place 는 거짓
}
// rules.rs
pub struct UnitNow { pub state: String, pub place_id: i64, pub to_place_id: Option<i64>,
                     pub out_kind: Option<String>, pub confirmed: bool, pub defect: bool }
pub enum Who { Staff, Office }
pub struct Viewer { pub who: Who, pub here: Option<i64> }   // 개통실은 None이면 폰마다 '여기' = 그 폰 위치(이동중이면 받을 곳)
pub fn group(v: &Viewer, u: Option<&UnitNow>) -> &'static str;   // 약속 1-3의 값. None = 서버가 모름(unknown)
pub fn can(v: &Viewer, u: Option<&UnitNow>) -> Vec<Kind>;        // 약속 1-3 표와 설계 3-2. 앱 종류만
pub fn message(v: &Viewer, u: Option<&UnitNow>, place_name: &dyn Fn(i64) -> String) -> Option<String>;
// receipt.rs
pub struct ActionReceipt { pub action_id: String, pub kind: String, pub name: String, pub gen: String,
                           pub role: String, pub display: String, pub done_at: i64, pub place_id: Option<i64>,
                           pub to_place_id: Option<i64>, pub flags: Vec<String>, pub content_hash: String }
pub fn content_hash(body: &serde_json::Value) -> String;          // 약속 4장의 칸만
pub fn sign(key: &[u8; 32], r: &ActionReceipt) -> String;         // "gp-action-v1\n" + JCS
pub fn verify(key: &[u8; 32], body: &serde_json::Value) -> Option<ActionReceipt>;
pub fn to_json(r: &ActionReceipt, sig: &str) -> serde_json::Value; // {"v":1, …, "sig"}
```
- 규칙 요점(설계 3-2):
  - 직원 `here = None` → `can` 빔, `group`은 '여기 아님' 쪽.
  - 직원 재고(여기) → `sell` `customer_out` `send` + 불량이면 `defect_off` 아니면 `defect_on`.
  - 확인대기(여기) → `sell`. 재고·확인대기(다른 곳) → `take_over`.
  - 이동중 받을 곳 = 여기 → `receive` `sell`. 보낸 곳 = 여기 → `cancel_send`. 둘 다 아님 → `receive_other`.
  - 고객분출(여기) → `sell` `customer_back`. 고객분출(다른 곳) → 없음.
  - 나감 sale·lost → `revive`. return → 없음. 반려·모름 → 없음.
  - 개통실: 같은 상태에서 위치 조건 없이 직원이 할 수 있는 일 전부 + 이동중(여기)에 `cancel_send`, 살아 있는 상태 어디서나 불량·정상.
  - 직원의 `defect_*`는 재고(여기)만이에요.

- [ ] **Step 1: 실패하는 시험을 써요** (`tests/t61_action_rules.rs`, 표 시험)
  - `staff_groups_and_can_table`: (상태, 위치, 받을 곳, 나간 종류, 불량) → (`group`, `can`) 기대값 표를 약속 1-3 줄마다 한 줄 이상(재고 여기/다른 곳, 확인대기 여기/다른 곳, 이동중 받을 곳 여기/보낸 곳 여기/둘 다 아님, 고객분출 여기/다른 곳, 나감 sale/lost/return, 반려, 모름).
  - `staff_without_here_can_nothing`.
  - `office_table`: 개통실 `here = None`일 때 재고 → `sell customer_out send defect_*`, 이동중 → `receive sell cancel_send`, 고객분출 다른 곳도 `sell customer_back`, 확인대기 → `sell`, `here = Some(다른 곳)`이면 재고·확인대기 → `take_over`.
  - `kind_parse_roundtrip_and_reason_rules`: 14가지 글 왕복, `needs_reason` 여덟, `from_app` 거짓 넷.
  - `action_receipt_roundtrip`: 본문 + 영수증으로 `verify`가 같은 칸을 돌려줘요.
  - `changed_body_fails`: `units`를 하나 바꾸면 `None`.
  - `batch_receipt_never_verifies_as_action`: 같은 열쇠로 `intake::receipt::sign`한 묶음 영수증을 붙인 본문 → `action::receipt::verify` = `None`, 그 반대도 `None`.
  - `units_order_does_not_change_hash`: `units` 순서를 바꿔도 `content_hash`가 같아요.

- [ ] **Step 2: 돌려서 실패를 봐요** — Run: `cargo test --locked --offline --test t61_action_rules` · Expected: 컴파일 실패(`action` 모듈 없음).

- [ ] **Step 3: 만들어요** — `receipt.rs`는 `intake/receipt.rs`의 JCS·HMAC 쓰는 법을 그대로 따르되 칸 목록과 머리 글자만 달라요(코드 복사가 아니라 `crate::jcs` 같은 공용 함수를 불러요).

- [ ] **Step 4: 돌려서 통과를 봐요** — Run: `cargo test --locked --offline --test t61_action_rules && cargo test --locked --offline` · Expected: 통과.

- [ ] **Step 5: 커밋** — `git add src/action src/lib.rs tests/t61_action_rules.rs` · 제목 `feat(server): 일의 종류·규칙·영수증`

### Task 5: `POST /api/v1/actions` — 판매·고객분출·되돌림·불량, 멱등, 동시, 시험 폰, 공용 폰

**Files:**
- Create: `src/action/body.rs`, `src/action/apply.rs`, `src/action/handler.rs`, `tests/t62_actions.rs`
- Modify: `src/intake/place.rs`, `src/api_v1.rs`, `src/error.rs`, `src/testkit.rs`, `tests/t17_no_leak.rs`

**Interfaces:**
- Consumes: Task 4 전부, Task 1의 `actions` 표.
- Produces:
  - `error::Code::ActionBlocked`(409, `action_blocked`, 글 "안 되는 폰이 n대 있어요. 빼고 다시 해 주세요.").
  - `place::PlaceAsk { phone_at: i64, clock_offset_ms: i64, seen_place_id: Option<i64>, place_id: Option<i64>, place_reason: Option<String> }`와 `place::resolve(st, key, person, role, ask: &PlaceAsk, received_at) -> Result<Placed, ApiError>`(묶음은 자기 칸으로 `PlaceAsk`를 만들어 불러요. 동작은 1단계 그대로). 개통실 일은 `resolve`를 부르지 않고 `place_id`(없으면 `None`)를 써요.
  - `body::ActionIn { action_id, kind: Kind, units: Vec<(String, String)>, to_place_id, reason, note, place_id, place_reason, done_at, clock_offset_ms, seen_place_id }`, `body::parse(raw: &Value) -> Result<ActionIn, ApiError>`(500대·같은 번호 두 번·사유·`from_app` 검사, `field`).
  - `action::Doer { name, gen, role: Role, display, label, device_id: Option<i64>, test: bool }`.
  - `apply::run(tx, settings, a: &ActionIn, doer: &Doer, at: Timing { t, received_at }, place: Option<i64>, flags: Vec<String>, source: Source, raw_body: &Value, app_version: Option<String>) -> Result<Value /*200 답*/, Blocked>`. `Blocked { units: Vec<Value> }`. 같은 트랜잭션에서 `action_id`를 다시 봐요.
  - `apply::visible_unit(tx, brand, number, test: bool) -> Option<(unit_id, UnitNow)>`: 시험이면 `test = 1`의 살아 있는 폰 가운데 `unit_id`가 가장 큰 것, 없으면 마지막 `out`(sale·lost·return) 폰. 진짜면 `test = 0`으로 같은 순서. 반려만 있으면 `None`.
  - 이 Task에서 `apply`가 하는 종류: `sell`(`pending`→`out` 확인 전, `stock`·`customer_out`→`out`; `out_kind='sale'`·`out_at`·`prev_state`·`prev_place_id`; 묶음 상태 다시 계산), `customer_out`, `customer_back`, `defect_on`/`defect_off`. 모두 `last_action_id`·`state_at`(불량은 `state_at` 안 바꿈)·기록(`action_id`)·`actions` 줄(`first_result`).
  - `handler::actions`(약속 2-3의 1~7, 이 Task는 3 영수증 길을 아직 만들지 않음).
  - `testkit::TestServer::app_action(&self, token: &str, kind: &str, numbers: &[&str], extra: Value) -> Resp`(새 `action_id`, `done_at` = 서버 시계, 갤럭시 번호), `TestServer::action_body(kind, numbers, extra) -> Value`.

- [ ] **Step 1: 실패하는 시험을 써요** (`tests/t62_actions.rs`. 묶음은 `ts.app_batch` + PC 확인으로 재고를 만들어요. 김시험은 창동 출근)
  - `sell_stock_unit_goes_out_with_event_and_receipt`: 200, `units[0].state` = `out`, DB `out_kind = 'sale'`·`last_action_id` = 그 일·`prev_state = 'stock'`, 기록 `unit_sold`(`action_id`), `receipt.sig` 64자, 앱 `lookup`의 `events`에 `unit_sold`.
  - `sell_pending_unit_is_unconfirmed_and_batch_stays_pending`: 확인 전 폰 판매 → `confirmed_at IS NULL`, PC 묶음 `pending`, `marks.sold_unconfirmed` 1.
  - `customer_out_then_back`: `state_at`이 고객분출 때로 바뀌고, 되돌림 뒤 `stock`.
  - `defect_on_then_off`: 기록 `unit_defect` 둘, `state_at`은 그대로.
  - `same_action_id_twice_returns_first_result`: 같은 본문 두 번 → 두 답 같음(영수증 포함), `actions` 1줄, `unit_sold` 1줄. 두 번째는 다른 사람 열쇠로 보내도 같음.
  - `same_action_id_at_once_one_row`: `Barrier`로 두 스레드가 같은 본문 → 둘 다 200·같은 답, 줄 하나.
  - `one_bad_unit_blocks_whole_action`: 재고 하나 + 다산 재고 하나를 `sell` → 409 `action_blocked`, `units`에 다산 폰 한 줄(`group` `elsewhere`, `can` `["take_over"]`), 창동 폰은 그대로 `stock`, `actions` 0줄.
  - `two_stores_sell_same_unit_at_once_only_one_wins`: 개통실과 직원이 같은 폰을 동시에 → 하나 200, 하나 409(`message`에 `판매(개통)`).
  - `staff_without_attendance_is_not_working`: 출근 안 한 이시험 → 409 `not_working`.
  - `place_changed_needs_reason_and_flags`: 김시험이 `place_id` = 다산, `place_reason` 없음 → 400(`field` `place_reason`). 있으면 다산 재고를 팔 수 있고 `flags`에 `place_changed`, `actions.flag_place_changed = 1`.
  - `office_sells_any_place_without_place_id`: 박시험이 창동·다산 재고를 한 일로 판매 → 200, `place` `null`, 기록의 `place_id`는 폰마다 그 위치.
  - `test_person_touches_only_test_unit`: 같은 번호 `0000050`으로 다산 진짜 재고(`seed::batch`)와 다산 시험 재고(`seed::test_batch`)를 둬요. `테스트`(다산 출근)가 팔면 200이고 시험 폰만 `out`, 진짜 폰은 `stock` 그대로. 그다음 김시험(다산 출근)이 팔면 진짜 폰이 `out`이 되고 시험 폰의 줄은 바뀌지 않아요.
  - `shared_phone_action_key_only_for_that_action`: 공용 폰(관리자 `share`) 사람 없는 열쇠로 `actions` → 403 `need_person`. 로그인 `batch_id` = 새 `action_id`로 받은 열쇠 → 그 `action_id` 200, 다른 `action_id` → 403 `forbidden`.
  - `pc_kinds_refused_from_app`: `kind: "return"` → 400(`field` `kind`).
  - `t17_no_leak`: `CONTRACT_ROUTES`에 `("POST","/api/v1/actions")`, `samples()`에 판매 본보기를 더해요(금지 칸 없음이 저절로 시험돼요).

- [ ] **Step 2: 돌려서 실패를 봐요** — Run: `cargo test --locked --offline --test t62_actions` · Expected: 404(주소 없음) 등으로 실패.

- [ ] **Step 3: 만들어요**
  - 핸들러 순서는 약속 2-3 그대로. 본문은 `ApiJson::read`, 앞에서 막히면 1단계처럼 `drain` 뒤 답해요.
  - 직원 `work::current`는 `place::resolve` 안에서만 불러요(트랜잭션 밖).
  - 거절된 일은 아무 줄도 남기지 않아요(이 Task는 늦은 거절을 아직 안 봐요. Task 6).

- [ ] **Step 4: 돌려서 통과를 봐요** — Run: `cargo test --locked --offline --test t62_actions && cargo test --locked --offline` · Expected: 통과(t11·t13 그대로).

- [ ] **Step 5: 커밋** — Files 경로만 add · 제목 `feat(server): 판매·고객분출·되돌림·불량 일 받기`

### Task 6: 늦게 온 일 · 영수증으로 다시 보내기 (설계 4-3, 5-3, 5-5 · 점검 R1·R2)

**Files:**
- Create: `src/action/checks.rs`, `tests/t63_action_late.rs`
- Modify: `src/action/handler.rs`, `src/action/apply.rs`

**Interfaces:**
- Consumes: Task 5.
- Produces:
  - `checks::upsert_once(tx, kind: &str, action_id, place_id, actor_display, reason, body: &Value, test, now) -> rusqlite::Result<()>`(`checks_once` 색인으로 한 줄, 이미 있으면 `body`만 새로).
  - `checks::resolve_by_action(tx, action_id, now)`: 그 일의 `late_conflict`·`replay_failed` 줄을 `done_by = '서버'`, `done_note = '나중에 들어갔어요'`로.
  - `checks::add(tx, kind, action_id, place_id, actor_display, reason, test, now)`(이관·수령 변경·철회용, Task 8·9가 써요).
  - 핸들러: 영수증이 맞으면 `Doer`·시각·위치·받을 곳·표시를 영수증에서, `flags += replayed`. 새 일이 늦었고(`received_at − t > LATE_MS`) 거절되면 `late_conflict` + 답 `late: true`. 영수증 일이 거절되면 `replay_failed`. 일이 들어가면 `resolve_by_action`.
  - `flags`에 `late`(늦게 도착한 새 일).

- [ ] **Step 1: 실패하는 시험을 써요** (`tests/t63_action_late.rs`)
  - `late_blocked_action_writes_one_late_conflict`: 폰을 다른 매장이 먼저 팔고 → 40분 전 `done_at`의 판매 → 409, `late: true`, `checks` 1줄(`kind` `late_conflict`, `body`에 본문의 `action_id`). 같은 본문을 다시 보내도 1줄.
  - `fresh_blocked_action_writes_nothing`: 지금 `done_at` → 409, `late: false`, `checks` 0줄.
  - `late_action_retried_after_its_cause_resolves`: 40분 전 `done_at`의 `customer_back`이 고객분출 전이라 거절(`late_conflict` 1줄) → 고객분출 일이 들어간 뒤 같은 `customer_back` 다시 → 200, 그 `checks` 줄 `done_by` = `서버`. 받기·보내기 판(Review Focus 5)은 Task 8의 `t65_moves::receive_before_send_then_retry_resolves`가 맡아요.
  - `receipt_replay_on_restored_db_keeps_original_actor_and_time`: 재고를 만든 뒤 `ts2 = ts.restored_copy()` → `ts`에서 김시험 판매(영수증) → 같은 본문 + `receipt`를 `ts2`에 박시험 열쇠로 → 200, 기록의 `actor_name` 김시험, `at` = 영수증 `done_at`, `flags`에 `replayed`, 출퇴근 입구 호출 수가 늘지 않음(`FakeDoor` 기록).
  - `replay_blocked_writes_replay_failed`: `ts2`에서 그 폰을 먼저 다른 일로 판 뒤 영수증 판매 → 409, `checks` 1줄 `replay_failed`.
  - `batch_receipt_as_action_receipt_is_new_action`: 묶음 영수증을 일 본문의 `receipt`로 → 영수증 길을 타지 않음(사람 없는 열쇠면 403 `need_person`).

- [ ] **Step 2: 돌려서 실패를 봐요** — Run: `cargo test --locked --offline --test t63_action_late` · Expected: `checks`가 0줄이라 실패.

- [ ] **Step 3: 만들어요** (Interfaces 그대로)

- [ ] **Step 4: 돌려서 통과를 봐요** — Run: `cargo test --locked --offline --test t63_action_late && cargo test --locked --offline`

- [ ] **Step 5: 커밋** — 제목 `feat(server): 늦게 온 일과 되살린 뒤 다시 들어온 일을 개통실 목록에`

### Task 7: `POST /api/v1/look`

**Files:**
- Create: `src/action/look.rs`, `tests/t64_look.rs`
- Modify: `src/api_v1.rs`, `tests/t17_no_leak.rs`

**Interfaces:**
- Consumes: Task 4 `group`·`can`·`message`, Task 5 `visible_unit`.
- Produces: `look::look`(약속 2-2). 직원 '여기' = 본문 `place_id`(쓰는 위치인지 확인) 또는 `work::stored(conn, name, now)`의 근무 위치(`work::place_of_store`). 입구를 부르지 않아요. 사람 없는 열쇠면 `can` 빔. `days`는 `state_at`의 한국 날짜와 오늘의 차이.

- [ ] **Step 1: 실패하는 시험을 써요** (`tests/t64_look.rs`)
  - `look_groups_and_can_for_staff`: 창동 출근 김시험. 폰을 `set_unit`으로 약속 1-3의 열한 경우(재고 여기·확인대기 여기·오는 중·보낸 박스·고객분출 여기(`state_at` 2일 전 → `days` 2)·다른 곳 재고·다른 곳으로 가는 박스·다른 곳 고객분출·나감 sale·나감 return·모름, 반려만 된 번호)로 → 줄마다 `group`·`can`·`message`가 약속 1-3과 같음. 이동중 줄은 `to_place`·`phoneclick`.
  - `look_never_calls_door`: `FakeDoor` 호출 수가 `look` 전후로 같음(근무는 `work_today` + 로그인 때 저장된 값).
  - `look_with_place_id_uses_that_place`: `place_id` = 다산이면 다산 재고가 `stock_here`.
  - `look_without_stored_work_has_null_place_and_no_can`: 출근 안 한 이시험 → `place` `null`, 모든 `can` 빔.
  - `look_no_person_key_has_empty_can`: 공용 폰 사람 없는 열쇠.
  - `look_office_relative_to_unit`: 박시험 → 다산 재고도 `stock_here`, 이동중은 `incoming_here`에 `cancel_send` 포함.
  - `look_test_person_sees_test_unit_others_unknown`: 시험 재고만 있는 번호 → `테스트`에게 `stock`, 김시험에게 `unknown`.
  - `look_limits`: 501대 400, 같은 번호 두 번 400.
  - `look_works_while_moving`: 쓰기 멈춤(`moving`) 중에도 200.
  - `t17`: `("POST","/api/v1/look")`와 본보기.

- [ ] **Step 2: 돌려서 실패를 봐요** — Run: `cargo test --locked --offline --test t64_look`
- [ ] **Step 3: 만들어요**
- [ ] **Step 4: 돌려서 통과를 봐요** — Run: `cargo test --locked --offline --test t64_look && cargo test --locked --offline`
- [ ] **Step 5: 커밋** — 제목 `feat(server): 찍으면 할 일을 알려 주는 look`

### Task 8: 이동 — 보내기·받기·오는 중 판매·수령 변경·이관·보내기 취소, `moves/incoming`

**Files:**
- Create: `src/action/moves.rs`, `tests/t65_moves.rs`
- Modify: `src/action/apply.rs`, `src/api_v1.rs`, `tests/t17_no_leak.rs`

**Interfaces:**
- Consumes: Task 5·6.
- Produces:
  - `apply`에 종류 더하기:
    - `send`: 모든 폰이 한 위치(아니면 400 `field` `units`), `to_place_id` 꼭·쓰는 위치·보낸 곳과 다름(400) → `transit`, `to_place_id`, `move_id = action_id`, `moves` 줄(`sent_by` = 표시), 폰마다 `move_units`(결과 `NULL`), 기록 `unit_sent`(`place_id` = 보낸 곳, `data.to`).
    - `receive`: → `stock`, `place_id = to_place_id`, `to_place_id`·`move_id` 비움, `move_units.result = 'received'`, 기록 `unit_received`.
    - `receive_other`: 사유 꼭 → `stock`(일하는 곳), 결과 `received_other`, 기록 `unit_received_other`, 확인할 것 `receive_other`.
    - `sell`이 이동중(받을 곳 = 여기)이면: 같은 트랜잭션에서 받기(기록 `unit_received`) + 판매(`unit_sold`), 결과 `sold`.
    - `take_over`: 사유 꼭, 재고·확인대기(다른 곳) → 같은 상태(일하는 곳), 기록 `unit_taken_over`(`data.from`), 확인할 것 `take_over`.
    - `cancel_send`: 사유 꼭 → `stock`(보낸 곳 = `place_id`), 결과 `cancelled`, 기록 `send_cancelled`.
  - `moves::state_of(results: &[Option<&str>]) -> &'static str`(약속 1-7), `moves::phoneclick(conn, from, to, open: bool) -> &'static str`(약속 1-5).
  - `moves::incoming`(약속 2-4): 직원은 `work::stored`의 위치로 오는 열린 이동, 개통실은 열린 이동 전부, 사람 없는 열쇠는 403 `need_person`.

- [ ] **Step 1: 실패하는 시험을 써요** (`tests/t65_moves.rs`)
  - `send_makes_transit_move_and_move_units`: 창동 재고 둘을 다산으로 → 200, `move_id` = 일 번호, `phoneclick` `이동`, 폰 `transit`·`place_id` 창동·`to_place_id` 다산, `moves` 1줄, `move_units` 2줄. 본점→창동은 `출고`, 창동→본점은 `회수`.
  - `send_rules_400`: 받을 곳 없음·보낸 곳과 같음·개통실이 두 위치 폰을 한 번에 → 400.
  - `receive_at_destination_then_move_done`: 다산 출근 이시험… (이시험 소속은 창동이니 `work_today("이시험","다산")`) → 받기 200, 폰 `stock`·다산, 이동 `state` `done`.
  - `partial_receive_lists_left`: 둘 중 하나만 받기 → `GET /api/v1/moves/incoming`에 그 이동 `left` 1·`state` `partial`.
  - `sell_from_incoming_records_receive_and_sale`: 기록 두 줄, 결과 `sold`, 폰 `out`.
  - `receive_other_needs_reason_and_creates_check`: 사유 없음 400. 본점 출근 직원이 다산행 박스를 받으면 200, 폰 본점 재고, `checks` `receive_other` 1줄.
  - `office_receive_elsewhere_must_be_receive_other`: 박시험 `receive` + `place_id` = 본점 → 409 `action_blocked`.
  - `take_over_stock_and_pending_then_confirm_at_new_place`: 다산 확인대기 폰을 창동에서 이관 → `pending`·창동, `checks` 1줄. 그 묶음 확인 → 그 폰은 창동 재고(1단계 확인은 각자 위치).
  - `cancel_send_by_sender_and_office_only`: 받는 매장 직원 → 409(그 줄 `can`에 `receive`). 보낸 매장 직원(사유) → 200, 결과 `cancelled`.
  - `move_state_table`: `state_of`의 다섯 경우.
  - `receive_before_send_then_retry_resolves`(Review Focus 5): 받는 쪽의 늦은 `receive`(보내기 전) → 409 `late: true`, `late_conflict` 1줄 → 보내기 200 → 같은 `receive` 다시 → 200, 그 줄 `done_by` `서버`.
  - `incoming_rules`: 직원(근무 위치), 개통실(전부), 시험 사람(시험 이동만), 사람 없는 열쇠 403.
  - `t17`: `("GET","/api/v1/moves/incoming")`와 본보기.

- [ ] **Step 2~4: 실패를 보고 만들고 통과를 봐요** — Run: `cargo test --locked --offline --test t65_moves && cargo test --locked --offline`
- [ ] **Step 5: 커밋** — 제목 `feat(server): 보내기·받기·수령 변경·이관·보내기 취소`

### Task 9: 나감 일 — 철회 재입고(앱), 반품·분실·보내기 취소·나감 취소·위치 고치기(PC)

**Files:**
- Create: `src/pc/units_out.rs`, `tests/t66_out_actions.rs`
- Modify: `src/action/apply.rs`, `src/pc/mod.rs`, `tests/t32_pc_registry.rs`

**Interfaces:**
- Consumes: Task 5·6·8.
- Produces:
  - `apply`에 종류 더하기:
    - `revive`(앱): 사유 꼭, `out`(sale·lost)만 → 확인 표시가 있으면 `stock`, 없으면 `pending`(일하는 곳). 같은 번호가 그 사람에게 보이는 살아 있는 폰으로 있으면 거절(`message` "이 번호는 다른 곳에 살아 있어요"). `out_kind`·`out_at`은 그대로 둬요(마지막 나감 기록). 기록 `unit_revived`, 확인할 것 `revive`, 묶음 상태 다시 계산.
    - `return`·`lost`(PC): `stock`·`customer_out`·`transit` → `out`, `prev_state`·`prev_place_id`, 이동중이면 결과 `returned`/`lost`·`to_place_id`·`move_id` 비움. 반품 기록 `data.supplier_id`(없으면 그 묶음 거래처).
    - `cancel_out`(PC 관리자): 설계 7장 순서(확인 전 → `pending`, `prev_state` 고객분출 → 고객분출, 그 밖 → `stock`, 모두 `prev_place_id`). 그 번호가 살아 있으면 409 `number_alive`(`units[]`). 나간 때 이동 결과가 `returned`/`lost`였으면 `cancelled`로.
    - `fix_place`(PC): `stock`·`pending` → 고른 위치(같은 위치면 `bad_state`), 기록 `unit_place_fixed`.
    - PC `cancel_send`: Task 8의 종류를 PC에서.
  - PC 핸들러 다섯(약속 3-1): `PcSession::actor()`, `action_id` = 새 UUID, `source = 'pc'`, 사유 400, 지금 상태로 안 되면 409 `bad_state`. 답은 그 폰의 PC 모양(`view::unit_json`). `cancel-out`은 `AdminWrite`, 나머지 `OfficeWrite`.
  - `t32_pc_registry`의 목록 +5.

- [ ] **Step 1: 실패하는 시험을 써요** (`tests/t66_out_actions.rs`)
  - `pc_return_defaults_supplier_and_records`: 재고 폰 반품(거래처 없음) → `out`·`return`, 기록 `unit_returned` `data.supplier_id` = 묶음 거래처, `actions` 줄 `source` `pc`, 폰 `last_action_id` = 그 일.
  - `pc_lost_from_transit_closes_move_unit`: 이동중 폰 분실 → 결과 `lost`, 이동 `done_diff`(다른 폰은 받음).
  - `revive_sale_and_lost_with_reason_creates_check`: 판매 폰 철회(사유) → 창동 재고, `checks` `revive` 1줄. 사유 없음 400. 반품 폰 철회 → 409(`group` `out_returned`).
  - `revive_unconfirmed_goes_pending`: 확인 전 판매 → 철회 → `pending`, 묶음 `pending`.
  - `revive_blocked_when_number_alive`: 같은 번호가 다시 입고돼 살아 있음 → 409, `message`에 `살아 있어요`.
  - `cancel_out_restores_previous_state`: 고객분출에서 판매 → 나감 취소 → 고객분출(같은 위치). 이동중에서 분실 → 나감 취소 → 보낸 곳 재고, 결과 `cancelled`. 확인 전 판매 → 나감 취소 → `pending`.
  - `cancel_out_admin_only`: 개통실 403 `forbidden`.
  - `cancel_out_number_alive_409`.
  - `fix_place_moves_stock_and_pending`: 사유 꼭, 같은 위치 409, 기록 `unit_place_fixed`, `state_at` 바뀜.
  - `wrong_state_is_bad_state`: 나간 폰 반품 → 409 `bad_state`.

- [ ] **Step 2~4: 실패를 보고 만들고 통과를 봐요** — Run: `cargo test --locked --offline --test t66_out_actions && cargo test --locked --offline`
- [ ] **Step 5: 커밋** — 제목 `feat(server): 철회 재입고와 PC 한 대 버튼(반품·분실·보내기 취소·나감 취소·위치 고치기)`

### Task 10: 확인할 것과 PC 이동 목록

**Files:**
- Create: `src/pc/checks.rs`, `src/pc/moves.rs`, `tests/t67_checks_moves.rs`
- Modify: `src/action/checks.rs`, `src/action/moves.rs`, `src/pc/mod.rs`, `tests/t32_pc_registry.rs`

**Interfaces:**
- Consumes: Task 6·8·9.
- Produces:
  - `checks::live(conn, now) -> Vec<Value>`: `customer_out_long`(`state_at`이 4일 넘음, 폰마다 한 줄), `move_late`(보낸 지 24시간 넘고 남은 폰이 있는 이동마다), `place_changed`(`actions.flag_place_changed = 1`인 일을 (사람, 한국 날짜)로 묶어 최근 14일). 시험은 `test: true`로 내고 `open_count`에서 빼요.
  - `GET /pc/api/checks?done=0|1`(약속 3-3), `POST /pc/api/checks/{id}/done {note}`(이미 확인이면 그 줄 그대로 200, 기록 `check_done`, 계산하는 줄은 번호가 없어 404).
  - `GET /pc/api/moves?state=open|done`, `GET /pc/api/moves/{move_id}`(약속 3-1·3-3).
  - `t32` +4.

- [ ] **Step 1: 실패하는 시험을 써요** (`tests/t67_checks_moves.rs`)
  - `stored_checks_listed_and_done_once`: 이관 하나 → `GET checks`에 `take_over` 줄(`units`에 그 폰, `from_place_name`), [확인했어요] 두 번 → 같은 `done_at`, 기록 `check_done` 1줄, `done=1` 목록에 나옴.
  - `customer_out_long_after_4_days`: 고객분출 뒤 `ts.advance(4일 + 1분)` → 계산하는 줄 하나, 되돌림하면 사라짐.
  - `move_late_after_24h`: 보낸 뒤 24시간 + 1분 → `move_late` 줄, PC 이동 줄 `late: true`.
  - `place_changed_one_row_per_person_day`: 김시험이 [매장이 달라요]로 두 번 → 한 줄.
  - `open_count_excludes_test`: 시험 사람의 이관은 목록엔 `test: true`, `open_count`엔 안 셈.
  - `late_conflict_auto_resolved_shows_server`: Task 6 꼴 → `done=1`에 `done_by` `서버`.
  - `pc_moves_lists_and_detail`: 열린 이동·끝난 이동(14일 안), 보기의 `units[].result`.

- [ ] **Step 2~4** — Run: `cargo test --locked --offline --test t67_checks_moves && cargo test --locked --offline`
- [ ] **Step 5: 커밋** — 제목 `feat(server): 확인할 것과 PC 이동 목록`

### Task 11: 현황 — PC `stock`·`stock/units`, 앱 `stock?q=`

**Files:**
- Create: `src/stock.rs`, `src/pc/stock.rs`, `tests/t68_stock.rs`
- Modify: `src/api_v1.rs`, `src/pc/mod.rs`, `src/lib.rs`, `tests/t17_no_leak.rs`, `tests/t32_pc_registry.rs`

**Interfaces:**
- Produces:
  - `stock::table(conn, supplier_id: Option<i64>, q: Option<&str>, test: bool) -> Value`(약속 3-2. 한 번의 `GROUP BY model_id, state, place_id` 쿼리로 세고 줄로 모아요).
  - `stock::units(conn, model: Option<i64> /*None = 모델 없음*/, place_id, column, supplier_id) -> Vec<Value>`.
  - `stock::search(conn, q, here: Option<i64>, test: bool) -> Value`(약속 2-5).
  - 앱 `GET /api/v1/stock?q=`(열쇠가 있으면, `q` 2~40자 아니면 400), PC `GET /pc/api/stock`, `GET /pc/api/stock/units`.

- [ ] **Step 1: 실패하는 시험을 써요** (`tests/t68_stock.rs`)
  - `pc_stock_counts_match_unit_states`: 모델 둘·위치 셋에 상태를 섞은 폰 열다섯(불량 둘, 확인 전 판매 하나, 반려 하나, 시험 하나) → 줄마다 `total` = 살아 있는 폰 수(SQL로 따로 센 값과 같음), `total` = `Σby_place.stock + Σby_place.pending + customer_out + transit`, `defect` = 살아 있는 불량 수, 나감·반려·시험은 안 셈.
  - `customer_out_not_in_place_column`: 창동 고객분출 폰은 `by_place["창동"].stock`에 없고 `customer_out`에만.
  - `model_none_row_last_and_filters`: 모델 없는 폰은 마지막 줄, `supplier_id`·`q`로 걸러짐.
  - `stock_units_lists_numbers_per_column`: `column=stock&place_id=창동` → 그 위치 재고 번호들, `model_id=none` 됨, `stock`에 `place_id` 없으면 400.
  - `app_stock_search`: `q=A17 그레이` → 그 모델 한 줄, `places[0]`이 김시험 근무 위치, 금지 칸 없음, `q=A` 400, 51개 모델이면 50줄 + `more: true`.
  - `t17`·`t32` 갱신.

- [ ] **Step 2~4** — Run: `cargo test --locked --offline --test t68_stock && cargo test --locked --offline`
- [ ] **Step 5: 커밋** — 제목 `feat(server): 모델별 현황(PC 표·앱 모델 찾기)`

### Task 12: 재고조사 — 앱 `POST stocktakes`, PC `GET stocktakes`·`stocktakes/{id}`

**Files:**
- Create: `src/stocktake.rs`, `src/pc/stocktakes.rs`, `tests/t69_stocktakes.rs`
- Modify: `src/api_v1.rs`, `src/pc/mod.rs`, `src/lib.rs`, `tests/t17_no_leak.rs`, `tests/t32_pc_registry.rs`

**Interfaces:**
- Consumes: Task 4 `group`·`can`(남는 것 줄), Task 5 `visible_unit`.
- Produces: `stocktake::run(tx, input, doer, now) -> Value`(약속 2-7. 같은 `stocktake_id`면 `result` 그대로), PC 목록(최근 30일, `{stocktakes:[{stocktake_id, place, actor, done_at, counts}]}`)·보기(`result` + 사람·때). 기록 `stocktake_done`(`unit_id` 없음, `data.stocktake_id`). 사람 없는 열쇠 403 `need_person`.

- [ ] **Step 1: 실패하는 시험을 써요** (`tests/t69_stocktakes.rs`)
  - `stocktake_counts_every_bucket`: 창동에 재고 다섯(불량 하나)·확인대기 둘·고객분출 하나·오는 중 하나, 다산 재고 하나 → 재고 넷 + 확인대기 하나 + 다산 재고 + 모르는 번호 + 오는 중을 찍음 → `expected` 5·`seen` 4·`missing` 1·`extra` 2(다산 재고 `can` `["take_over"]`, 모름)·`pending_seen` 1·`pending_missing` 1·`customer_out` 1(`seen` false)·`incoming` 1(`seen` true).
  - `same_stocktake_id_returns_first_result`: 두 번째 본문이 달라도 첫 결과.
  - `changed_after_start_flagged`: `started_at` 뒤에 판 폰은 `missing`에 없고(이미 나감), `started_at` 뒤에 이관된 폰은 `changed: true`.
  - `supplier_filter_limits_expected_only`.
  - `duplicates_counted_once_and_limit`: 같은 번호 세 번 → 한 번, 2,001대 400.
  - `test_units_excluded`.
  - `pc_list_and_detail`.
  - `t17`·`t32` 갱신.

- [ ] **Step 2~4** — Run: `cargo test --locked --offline --test t69_stocktakes && cargo test --locked --offline`
- [ ] **Step 5: 커밋** — 제목 `feat(server): 재고조사`

---

## 끝낸 뒤 (계획 밖, 실행하는 세션이 해요)
- 전체 시험: 서버 `cargo test --locked --offline`, 출퇴근 `node --test test/*.test.js`, 앱 정적 `cd inventory/app && node --test ui-test/static.test.mjs`, PC `node --test pc/test/logic.test.mjs`, 클라이언트 `cd inventory && cargo test -p goodphone-client`, `cargo fmt --check`(server).
- 새 눈 검토(가장 좋은 모델, 읽기 전용) 한 번 → 중요한 것만 한 번에 고치기(고칠 때마다 실패하는 시험 먼저).
- `ccr-880a1e86-rwmdpf`에 올리고 PR #2 CI를 봐요.
