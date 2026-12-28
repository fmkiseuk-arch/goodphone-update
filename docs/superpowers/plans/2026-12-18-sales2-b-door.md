# 판매 ② 접수 — 계획 B: 출퇴근 입구(판매 장부 쓰기) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 출퇴근 스크립트 입구에 판매 장부 연결(`ledger_set`)·한 줄 넣기(`ledger_add`)·목록 읽기(`ledger_lists`)·열쇠 맡기기(`vault_put`/`vault_get`)·알림 `ledger_stuck`을 더한다.

**Architecture:** 지금 `INV_OPS_` 표에 기능 다섯을 더해요. 장부 번호는 스크립트 속성 `inv:ledger`에만 있어요. 넣기는 스크립트 잠금 안에서 B칸으로 같은 줄을 막고, 미리 깔린 빈 줄의 식을 건드리지 않아요.

**Tech Stack:** Google Apps Script(ES5, 백틱 금지), 시험은 `node --test` + `attendance/test/gas-mock.js`.

**Spec:** 설계 `docs/superpowers/specs/2026-12-18-sales2-intake-design.md` 5-6 · 약속 `docs/superpowers/specs/2026-12-18-sales2-contracts.md`(아래 'C') 4장.

## Global Constraints

- `Code.gs`는 ES5(백틱·화살표·`let`/`const` 금지 — 지금 파일 규칙 그대로), 입구 도우미 이름은 `inv…_`.
- 고친 뒤 `node attendance/build.js`, 시험 `cd attendance && node --test test/*.test.js`.
- 요청 본문·장부 값·장부 번호를 로그·속성(장부 번호 말고)·알림 글에 남기지 않아요.
- 장부 머리글 B칸의 글은 코드에 없어요. 넣기는 B칸(2번째 칸) 자리로만 해요.
- 읽는 탭은 연결된 장부의 그 탭(1번 줄과 B칸, 쓸 줄)과 '요금제'·'계산'의 정해 둔 칸뿐. '직원목록'·마감장부·날짜 탭은 읽지 않아요.
- 시험의 장부는 지어낸 탭·머리글·값.

## Review Focus

1. **마감 스크립트가 줄을 지운 직후의 넣기** — 마지막 B칸 줄이 앞당겨져도 남의 줄을 덮지 않고 빈 자리에 써요(B칸이 빈칸이 아닌 마지막 줄 + 1). → Task 3 `after_rows_deleted_writes_next_empty`.
2. **식이 미리 깔린 빈 줄** — 식 칸은 그대로, 값 칸만 써요. → Task 3 `keeps_prefilled_formulas`.
3. **표 끝(빈 줄이 다 찬 장부)** — 줄을 더하고 위 줄의 서식·식을 복사해요. → Task 3 `grid_end_adds_row_with_format_and_formulas`.
4. **식처럼 보이는 손님 글** — `=`·`+`·`-`·`@`로 시작하면 `'`를 붙여 글로 남아요. → Task 3 `formula_like_text_is_text`.
5. **사장님이 머리글을 바꾸거나 칸을 더함** — 없는 칸은 `missing`으로 알리고 나머지는 써요, 오른쪽에 더한 대리인 칸은 이름이 맞으면 써요. → Task 3 `renamed_header_is_missing`, `agent_alias_columns`.

---

## 파일

| 파일 | 맡는 일 |
|---|---|
| `attendance/Code.gs` | `INV_OPS_` 다섯 줄, `INV_MSG_` 일곱 줄, `INV_ALERT_.ledger_stuck`, `INV_LEDGER_`(꼭 칸·이름 바꾸기·목록 칸 표), 기능 함수 |
| `attendance/test/gas-mock.js` | 범위 `getFormulasR1C1`·`setFormulaR1C1`·`getNumberFormats`·`setNumberFormats`·`copyTo(…, PASTE_FORMAT)`, 시트 `getMaxRows`·`insertRowsAfter`(끝), `addBook`의 식 글, 잠금 `tryLock` 실패 흉내 |
| `attendance/test/inv-world.js` | f9의 `world`·`envelope`·`post`·`raw`·상수를 옮긴 곳(f9·f10이 같이 써요) |
| `attendance/test/f10-ledger-door.test.js` | 이 계획의 시험 |
| 빌드 결과물 | `node attendance/build.js`가 만드는 파일 |

## 정한 것

- `INV_LEDGER_ = { need: ['통신사','고객명','일련번호','매장','판매일자'], alias: {'대리인':'대리인/대표', '대리인 연락처':'대리인/대표 연락처', '대리인 주민번호':'대리인/대표 주민번호'}, ridCol: 2, lockMs: 20000, maxCells: 60 }`.
- 머리글 견주기 `invLedgerNorm_(s)`: `String(s).replace(/\([^)]*\)/g, '').replace(/\s+/g, '')`.
- 목록 칸 표 `INV_LEDGER_LISTS_ = { plans: {tab: '요금제', a1: 'E:K'}, devices: {tab: '요금제', a1: 'M:N'}, agencies: {tab: '계산', a1: 'B:C'} }`(설치 때 확인).
- 처음 답 표시: `invMark_(c, 'ok:' + JSON.stringify(ans))`, 같은 `req`면 `JSON.parse`해서 줘요(`backup_part` 꼴).

---

### Task 1: 시험 도구 넓히기

**Files:** Create `attendance/test/inv-world.js`; Modify `attendance/test/gas-mock.js`, `attendance/test/f9-inventory-door.test.js`(도우미를 옮긴 곳에서 불러요); Test `attendance/test/f10-ledger-door.test.js`

**Interfaces:** `inv-world.js` exports `{ KEY, GENKEY, SERVER, EPOCH, ADMIN, T0, plain, quiet, world, envelope, post, raw }`(f9에 있던 그대로). 목 장부: `g.addBook(id, {탭: [[…]]}, title)` — 글이 `=`로 시작하면 식이에요.

- [ ] **Step 1: 실패하는 시험**(f10) — `mock_r1c1_round_trip`(식 칸 `getFormulasR1C1`이 글 그대로, `setFormulaR1C1` 뒤 `getFormulas`에 보임), `mock_number_formats`(기본 `''`, `setNumberFormats([['@']])` 뒤 읽기), `mock_paste_format_copies_formats_only`, `mock_insert_after_last_row_grows_max_rows`, `mock_trylock_can_fail`(`g.lockBusy = true`면 `tryLock`이 거짓).
- [ ] **Step 2:** `node --test test/f10-ledger-door.test.js` → FAIL.
- [ ] **Step 3:** 목 넓히기 + `inv-world.js`로 옮기기(내용 바꾸지 않음).
- [ ] **Step 4:** f10 PASS, `node --test test/*.test.js` 전체 PASS(f9 그대로).
- [ ] **Step 5: 커밋** `test(attendance): 장부 쓰기 시험 도구 (식·서식·잠금 흉내)`

### Task 2: `ledger_set`과 실패 글

**Files:** Modify `attendance/Code.gs`; Test `f10-ledger-door.test.js`

**Interfaces:** `invOpLedgerSet_(c)` → `{title, cols, missing}`, `invLedgerOpen_(c)` → `{sh, heads, col}`(속성에서 장부·탭 열기, 실패 코드 C 4-1의 3), `invLedgerHeads_(sh)` → `{names: [...], col: {norm이름: 칸번호}}`.

- [ ] **Step 1: 실패하는 시험** — `set_needs_admin_pin`(틀림 → `bad_admin_pin`, 막기 세기 그대로), `set_rejects_bad_book_id`, `set_unknown_book_is_access`, `set_missing_tab`, `set_missing_need_cols_is_shape`(`missing`에 빠진 꼭 칸), `set_b_column_not_rids_is_shape`(B칸 마지막 다섯이 8자리 16진이 아님 → `missing: ['줄 번호']`), `set_empty_ledger_ok`, `set_stores_prop_and_answers_missing_optional`(속성 `inv:ledger`의 `book`·`tab`, 답 `missing`에 머리글에 없는 꼭 아닌 칸), `set_reply_has_no_book_id`, `messages_known`(새 코드 일곱이 `INV_MSG_`에 있고 글이 C 4-5와 같음).
- [ ] **Step 2:** FAIL. **Step 3:** 구현(`INV_OPS_`에 `ledger_set: { fn: invOpLedgerSet_ }`). **Step 4:** PASS.
- [ ] **Step 5: 커밋** `feat(attendance): 판매 장부 연결 ledger_set`

### Task 3: `ledger_add`

**Files:** Modify `attendance/Code.gs`; Test `f10-ledger-door.test.js`

**Interfaces:** `invOpLedgerAdd_(c)` → `{row, missing, already}`. 차례는 C 4-2의 ①~⑧.

- [ ] **Step 1: 실패하는 시험**(장부: 머리글 12칸, 2~5줄 손님 줄(B칸 지어낸 8자리), 6~20줄은 식만 있는 빈 줄, 21줄이 표 끝):
  - `adds_after_last_b`: 6줄에 써요, B칸 = `rid`, 값 칸 = 보낸 값, 답 `{row: 6, missing: [], already: false}`.
  - `same_rid_is_already`(다른 `req`로 같은 `rid` → `already: true`, 줄 그대로).
  - `same_req_replays_first_answer`(같은 `req` → 처음 답, 장부 읽기 없음 — 목의 읽기 수로).
  - `keeps_prefilled_formulas`(6줄의 식 칸은 보낸 값이 있어도 그대로).
  - `after_rows_deleted_writes_next_empty`(3·4줄을 지운 뒤 → B칸 마지막 줄 다음).
  - `grid_end_adds_row_with_format_and_formulas`(B칸이 21줄까지 참 → 22줄을 더하고 21줄의 서식·식(R1C1)을 복사, 값 칸만 씀).
  - `text_cells_get_at_format`(글 칸 서식 `@`, 정수 칸 서식 그대로, 값이 숫자 종류).
  - `date_cell_is_date`(`{date: '2026-12-18'}` → 한국 0시 `Date`).
  - `formula_like_text_is_text`(`=1+1` → `'=1+1`, `-할인` → `'-할인`, `+82` → `'+82`, `@x` → `'@x`).
  - `phone_keeps_leading_zero`(`010-0000-0000` 글 그대로).
  - `renamed_header_is_missing`(머리글 `색상`을 `컬러`로 → `missing: ['색상']`, 나머지는 씀).
  - `agent_alias_columns`(머리글 `대리인/대표 연락처`에 `대리인 연락처` 값).
  - `paren_header_matches`(머리글 `부가1(…)/tv요금`에 `부가1/tv요금`).
  - `need_col_missing_is_shape`(머리글에서 `고객명` 지움 → `ledger_shape`, 줄 안 씀).
  - `unset_is_refused`, `busy_lock_is_ledger_busy`(`g.lockBusy`), `lock_released_after_error`.
  - `verify_finds_moved_row`(쓰기 뒤 목이 그 줄을 지우고 아래에 같은 `rid` 줄이 있게 흉내 → 그 줄 번호로 답).
  - `bad_rid_or_too_many_cells_is_bad_request`.
- [ ] **Step 2:** FAIL. **Step 3:** 구현. B칸 읽기는 `getRange(2, 2, last-1, 1).getValues()` 한 번, 쓰기는 이어진 조각마다 `setNumberFormats` → `setValues`. **Step 4:** PASS.
- [ ] **Step 5: 커밋** `feat(attendance): 판매 장부 한 줄 넣기 ledger_add`

### Task 4: `ledger_lists`, `vault_put`/`vault_get`, 알림

**Files:** Modify `attendance/Code.gs`; Test `f10-ledger-door.test.js`

**Interfaces:** `invOpLedgerLists_(c)` → C 4-3 모양, `invOpVaultPut_(c)` → `{stored: true}`, `invOpVaultGet_(c)` → `{k}`(`INV_OPS_`에 `free: true, noEpoch: true`), `INV_ALERT_.ledger_stuck = { t: …, cap: 3, srv: true, need: ['n'] }`(글은 C 4-6).

- [ ] **Step 1: 실패하는 시험** — `lists_reads_only_named_ranges`(목이 읽은 탭이 '요금제'·'계산'뿐, '직원목록'·'굳폰' 읽기 0), `lists_plans_heads_and_distinct`, `lists_devices_pairs`, `lists_agencies_pairs_dedup`, `lists_missing_tab_is_empty`, `lists_caps_1000_and_60_chars`, `vault_put_once`, `vault_put_same_ok`, `vault_put_other_is_vault_exists`, `vault_put_bad_size`(32바이트 아님 → `bad_request`), `vault_get_needs_admin_pin`, `vault_get_none_is_no_vault`, `vault_get_without_epoch_ok`, `ledger_stuck_alert_text_and_cap`(n=2 → 사장님 텔레그램 글 C 4-6, 하루 3번까지).
- [ ] **Step 2:** FAIL. **Step 3:** 구현. **Step 4:** PASS.
- [ ] **Step 5:** `node attendance/build.js` → 결과물 갱신, 전체 `node --test test/*.test.js` PASS.
- [ ] **Step 6: 커밋** `feat(attendance): 장부 목록 · 접수 열쇠 맡기기 · 알림 ledger_stuck`

---

## Self-review 메모
- C 4-1 → Task 2, 4-2 → Task 3, 4-3·4-4·4-6 → Task 4, 4-5 → Task 2.
- 진짜 장부의 칸 글자(목록 칸·전화 꼴)는 설치 때 서버 PC 클로드가 읽기만 해서 확인(계획 밖).
