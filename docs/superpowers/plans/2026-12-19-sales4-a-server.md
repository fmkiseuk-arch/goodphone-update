# 판매 ④ 계획 A: 서버 (단가표 읽기 · 저장 · 설정 · 접수에 남기기)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 관리자가 올린 단가표 엑셀에서 시세표 서울·충청의 기존채널용 첫 표만 읽어 판으로 저장하고, 설정(매장 지역·기종 맞추기·추가 조건)과 함께 상담 화면에 주고, 접수 때 고른 줄로 서버가 다시 계산해 접수에 남겨요.

**Architecture:** 새 모듈 `src/price/`(data · parse · store · calc · api). 엑셀은 `xlsx::read_tabs`로 이름이 정확히 같은 시세표 탭(서울·충청·세종)만 풀어요. 판은 `price_tables`(지우지 않음, `current` 하나), 설정은 `price_conf` 한 줄(판 번호 `v`로 겹쳐 쓰기 막기), 접수는 `slips.price`(다시 계산한 JSON 글). 계산 규칙은 PC 계산 파일(계획 B의 `price-calc.js`)과 같은 정답 JSON(`pc/test/price-calc.json`)으로 맞춰요.

**Tech Stack:** Rust(axum 0.8, rusqlite, serde, flate2), 통합 시험 `tests/tNN_*.rs`(`--features testkit`).

**Spec:** `docs/superpowers/specs/2026-12-19-sales4-price-design.md`

## Global Constraints

- 새 상자(crate) 없음. 서버 의존: 지금 Cargo.toml 그대로.
- 판가표·RB표·대리점 탭은 압축도 풀지 않아요. 서버 코드에 그 탭 이름을 쓰지 않아요(시험 흉내 탭 이름만 시험 파일에).
- 올린 엑셀 파일은 저장·기록·백업하지 않아요. 남기는 것: 읽은 판 JSON, 파일 이름·크기·sha256.
- 돈은 모두 **원 단위 정수**(i64). 시세표 만원 × 10,000. |값| ≤ `slip::body::MONEY_MAX`(99,999,999), 넘으면 읽지 못한 칸.
- 공개 저장소 시험은 지어낸 이름만: "가상폰 A", "가상부가1", "가상대리점", "가상요금제". 진짜 가격·기종 순서 없음.
- 주석·커밋은 한국어. 커밋에 `Tests:` 줄. 트레일러 두 줄.
- 판 8(`SCHEMA_VERSION = 8`)은 판 7에 더하기만 해요. 새 바뀜 번호 표: `price_tables`, `price_conf`.
- 파일 한도 `PRICE_FILE_MAX = 16 * 1024 * 1024`, 몸 한도 `PRICE_BODY_MAX = 22 * 1024 * 1024`(base64 + 여유).
- 오류 글에 칸 값(가격·이름)을 넣지 않아요: 줄 번호·칸 이름(A1 꼴)·까닭만.

## Review Focus

1. 탭 이름이 조금 바뀐 파일(`시세표서울`, `시세표 서울 (2)`) → 그 지역은 "탭을 찾지 못했어요", 첫 탭이나 다른 탭을 읽지 않음.
2. 칸이 한 칸 밀린 파일 → 머리글로 찾으니 같은 값이 나오거나, 못 찾으면 읽지 못한 줄로 알림. 조용히 엉뚱한 칸을 읽지 않음.
3. 접수 몸의 `price`가 지금 판이 아닌 옛 판(`table_id`)을 가리킴 → 그 판 값으로 계산해 남김(설계 G5).
4. 접수 몸의 `price.car`·`typ`가 접수의 통신사·유형과 다름 → 400 `field: "price"`(엉뚱한 줄이 남지 않게).
5. 같은 설정을 두 관리자가 동시에 저장 → 뒤 사람은 409 `price_conf_changed`, 앞 사람 값이 남음.

---

### Task 1: xlsx 탭 이름으로만 읽기 + 시험용 여러 탭 쓰기

**Files:**
- Modify: `src/xlsx.rs`
- Test: `tests/t96_price_xlsx.rs`

**Interfaces:**
- Produces:
  - `pub fn read_tabs(bytes: &[u8], names: &[&str]) -> Result<Vec<Sheet>, XlsxError>` — `names` 차례대로, 이름이 **정확히 같은** 탭만. 없는 이름은 건너뜀(오류 아님). workbook·rels·sharedStrings·찾은 탭 부분만 풀어요.
  - `pub fn write_book(tabs: &[(&str, Vec<(u32, Vec<Cell>)>)]) -> Vec<u8>` — 시험용. 줄 번호를 직접 주고, 칸은 A부터 차례.
  - `Cell::Real(String)`(숫자 글을 `<v>`에 그대로), `Cell::Err(String)`(`t="e"`).

- [ ] **Step 1: 실패하는 시험 쓰기** — `read_tabs_reads_only_named_tabs`(탭 "흉내 판가표"·"시세표 서울"·"시세표 충청" → 두 장, 이름·값 확인, "흉내 판가표"의 값 `"9191"`이 어디에도 없음), `read_tabs_missing_name_skips`(탭 "시세표서울"·"기타" → 빈 Vec), `read_tabs_real_and_error_cells`(`Real("-0.5")` → `"-0.5"`, `Err("#N/A")` → `"#N/A"`), `read_tabs_other_tab_too_big_is_not_inflated`(흉내 탭 부분이 풀면 32MB 넘음 → `read_sheet(.., "흉내")`는 `TooBig`, `read_tabs(&["시세표 서울"])`는 Ok).
- [ ] **Step 2: 실패 확인** — `CARGO_INCREMENTAL=0 cargo test --features testkit --test t96_price_xlsx` → 컴파일 실패(`read_tabs` 없음).
- [ ] **Step 3: 구현** — `read_sheet`의 workbook/rels/shared 읽기를 작은 도우미로 나눠 둘이 같이 써요(`read_sheet` 동작은 그대로). `write_book`은 `write_sheet`의 zip 짜기를 같이 써요(`[Content_Types]`·rels에 탭 수만큼 줄).
- [ ] **Step 4: 통과 확인** — 같은 명령 → 4 passed. `--test t93_pk_plan --test t95_pk_file`도 통과.
- [ ] **Step 5: 커밋** — `xlsx: 탭 이름이 같을 때만 읽기 · 시험용 여러 탭 쓰기`.

### Task 2: 단가표 읽기(설계 5-2 규칙 1~13)

**Files:**
- Create: `src/price/mod.rs`, `src/price/data.rs`, `src/price/parse.rs`
- Modify: `src/lib.rs`(`pub mod price;`)
- Modify: `src/testkit.rs`(지어낸 서울형·충청형 엑셀 줄 도우미 `price_seoul`·`price_chung`; 시험 상자들이 같이 써요)
- Test: `tests/t97_price_parse.rs`

**Interfaces:**
- Produces (`src/price/data.rs`, 모두 `Serialize, Deserialize, Clone, Debug, PartialEq`):
  - `Book { regions: BTreeMap<String, Region> }` — 열쇠 `"서울"`·`"충청"`.
  - `Region { tab: String, blocks: Vec<Block>, addons: Vec<Addon>, skipped: Vec<Skip> }`
  - `Block { head: u32, cond: BTreeMap<String,String>, fee: BTreeMap<String,Option<i64>>, note: BTreeMap<String,BTreeMap<String,String>>, rows: Vec<PRow> }` — 통신사 열쇠 `"SK"|"KT"|"LG"`, 유형 열쇠 `"mnp"|"chg"|"new"`.
  - `PRow { row: u32, names: BTreeMap<String,String>, cells: BTreeMap<String,BTreeMap<String,Val>> }`
  - `enum Val { Won(i64), Out, Ask }` — JSON: 숫자 · `"없음"` · `"문의"`(직접 Serialize/Deserialize).
  - `Addon { car: String, name: String, add: Option<i64> }`, `Skip { row: u32, col: Option<String>, why: String }`
  - `pub const TABS: [(&str, &str); 2] = [("서울", "시세표 서울"), ("충청", "시세표 충청")];`
- Produces (`src/price/parse.rs`):
  - `pub fn parse_book(bytes: &[u8]) -> Result<Book, ParseError>` — `read_tabs`로 두 탭. 둘 다 없으면 `ParseError::NoTabs`. zip 오류는 `ParseError::File(XlsxError)`.
  - `pub fn parse_region(sheet: &Sheet) -> Region` — 한 탭(첫 머리 줄이 없으면 블록 0개 + `skipped`에 `{row:0, why:"머리 줄을 찾지 못했어요"}`).
  - 값 읽기: `pub fn read_val(text: &str) -> ValRead` — `ValRead::{Val(Val), Empty, Bad}`. 규칙 7: 숫자 → Won(round(x×10000)); `재고없음…` → Out; `문의…` → Ask; `^-?\d+(\.\d+)?\s*만(원)?$` → Won; `0원…` → Won(0); 빈 글 → Empty; 나머지(`#N/A` 포함) → Bad.
  - `pub fn fee_of(cond: &str) -> Option<i64>` — 괄호 속 `\d{1,3}(,\d{3})+원?` 또는 `\d{4,6}원?` → 원.

- [ ] **Step 1: 시험 도우미** — `src/testkit.rs`: `pub fn price_seoul() -> Vec<(u32, Vec<Cell>)>`, `pub fn price_chung() -> Vec<(u32, Vec<Cell>)>`, `pub fn price_book(extra_tab: Option<(&str, Vec<(u32, Vec<Cell>)>)>) -> Vec<u8>`(서울·충청 두 탭 + 흉내 탭). 서울형: 통신사마다 이름 칸 · 블록 3개(프리미엄형 2통신사 줄, 중가형, 공신폰형 `번호이동` 하나) · 워치 줄 `34만` · 키즈 블록(머리 `신규`만, 이름이 가격 칸에 있고 오른쪽 칸에 숫자) · 머리 없이 숫자가 있는 줄 · 같은 블록 같은 이름 두 줄(값 같음) · 꾸밈 줄 `★가상★` · 부가 표(통신사마다 머리). 충청형: 이름 칸 하나 · `번이(120)` 머리 · 부가 표 통신사가 같은 줄 왼쪽 · `재고없음`·`문의`·`0원 ( 공짜 )`·`0.5`. 표 오른쪽에 다른 사본(값 `8888`)을 둬요.
- [ ] **Step 2: 실패하는 시험 쓰기** (`tests/t97_price_parse.rs`):
  - `values_read_rule7`: `read_val("-7")`=Won(-70000), `"0.5"`=Won(5000), `"34만"`=Won(340000), `"7만원"`=Won(70000), `"0원 ( 공짜 )"`=Won(0), `"재고없음"`=Out, `"문의(010)"`=Ask, `"#N/A"`=Bad, `"가상"`=Bad, `""`=Empty, `"100000"`(1,000,000,000원) = Bad(한도 넘음).
  - `fee_from_cond`: `fee_of("가상요금제 (109,000)")`=Some(109000), `"(69,000원)"`=Some(69000), `"가상요금제"`=None.
  - `seoul_blocks_rows_and_names`: 블록 수 · 각 `head` · 첫 줄 `names`(통신사마다 다른 이름 칸) · `cells.SK.mnp` 값 · 워치 줄 Won(340000).
  - `seoul_first_copy_only`: 결과 JSON 글에 `8888`이 없음.
  - `seoul_kids_name_in_price_cell`: 키즈 줄 `cells.SK.new`=오른쪽 칸 숫자, `names.SK`=가격 칸 이름(규칙 13).
  - `seoul_headless_numbers_reported`: `skipped`에 `{row: <그 줄>, why: "머리 줄이 없어요"}`(규칙 11).
  - `seoul_same_name_same_values_keeps_first`·`same_name_diff_values_skips_both`(규칙 10).
  - `seoul_addons`: 통신사별 부가 수 · `add`(`5만`→50000, 숫자 아님→None).
  - `chung_single_name_col_and_note`: 이름 칸 하나 · `note.KT.mnp`=`"(120)"` · 부가 통신사가 같은 줄 왼쪽.
  - `chung_out_ask_zero_half`: 값 네 가지.
  - `shifted_one_col_same_result`: 서울형 모든 칸을 한 칸 오른쪽으로 → 블록·줄·값 같음(`row`도 같음).
  - `no_tabs_error`·`one_tab_only`: 탭 이름 `시세표서울`만 → `NoTabs`; `시세표 서울`만 → 지역 하나.
  - `mimic_sale_tab_numbers_absent`: 흉내 판가표 탭(값 `7777`)을 같이 넣어도 결과 JSON 글에 `7777` 없음.
- [ ] **Step 3: 실패 확인** — `--test t97_price_parse` → 컴파일 실패.
- [ ] **Step 4: 구현** — 설계 5-2 규칙 1~13 차례대로. 칸 번호는 0부터, `Skip.col`은 `A1` 꼴(줄 없이 칸 글자 + 줄 번호). 한 지역·통신사·유형·이름이 겹치는 첫 판단은 규칙 6(블록 넘어 같은 이름은 다른 줄이라 둘 다 남겨요: 규칙 10이 블록 안만 봐요) — **Ruling 자리: 규칙 6과 10이 겹치는 곳은 "블록 안 같은 이름"만 겹침으로 봐요(설계 10이 뒤에 정한 것).**
- [ ] **Step 5: 통과 확인** — `--test t97_price_parse` → 모두 통과. clippy `--test t97_price_parse` 새 경고 0.
- [ ] **Step 6: 커밋** — `단가표 읽기: 시세표 기존채널용 첫 표(지어낸 엑셀로 시험)`.
- [ ] **Step 7 (저장소 밖):** 작업 칸 도구로 사장님 단가표를 `parse_book`에 넣어 수만 봐요(블록·줄·부가·skipped 수, 값은 찍지 않음). 기대: 서울 블록 5 · 줄 54 · 부가 11, 충청 블록 6 · 줄 61 · 부가 12, skipped는 같은 이름 줄·머리 없는 줄만. 다르면 규칙 쪽을 고치고 지어낸 시험을 더해요. 임시 시험 파일은 커밋하지 않아요.

### Task 3: 판 8 표 + 저장(판 · 설정)

**Files:**
- Create: `src/db/schema_v8.sql`, `src/price/store.rs`
- Modify: `src/db/schema.rs`(SCHEMA_VERSION 8, `TRACKED_V8`, `tracked()`, `to_v8`), `src/limits.rs`(PRICE_* 한도)
- Test: `tests/t98_price_store.rs`; 판 숫자를 보는 옛 시험(`t92_pk_schema` 등 `SCHEMA_VERSION`/`user_version` 7을 적은 곳)을 8로.

**Interfaces:**
- SQL:
  ```sql
  CREATE TABLE price_tables (table_id INTEGER PRIMARY KEY, at INTEGER NOT NULL, by_display TEXT NOT NULL,
    file_name TEXT NOT NULL, file_size INTEGER NOT NULL, file_sha256 TEXT NOT NULL,
    data TEXT NOT NULL, summary TEXT NOT NULL, current INTEGER NOT NULL DEFAULT 0,
    chg INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0);
  CREATE UNIQUE INDEX price_tables_current ON price_tables(current) WHERE current = 1;
  CREATE TABLE price_conf (id INTEGER PRIMARY KEY CHECK (id = 1), v INTEGER NOT NULL, body TEXT NOT NULL,
    by_display TEXT NOT NULL, at INTEGER NOT NULL, chg INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0);
  ALTER TABLE slips ADD COLUMN price TEXT;
  ```
- Produces (`src/price/store.rs`):
  - `pub fn insert(tx, book: &Book, meta: &NewMeta, now: i64) -> rusqlite::Result<i64>` — 새 줄을 넣고 `current`를 옮겨요(옛 current → 0, 새 → 1).
  - `pub fn list(c, n: usize) -> rusqlite::Result<Vec<Value>>` — `{table_id, at, by, file_name, file_size, summary(JSON), current}` 최근 순.
  - `pub fn use_table(tx, id: i64) -> Result<(), ApiError>` — 없으면 404 `not_found`.
  - `pub fn current(c) -> rusqlite::Result<Option<(i64, i64, Book)>>` — (id, at, 판).
  - `pub fn get(c, id) -> rusqlite::Result<Option<(i64, Book)>>` — (at, 판).
  - `pub struct Conf { v: i64, store_region: BTreeMap<String,String>, matches: Vec<Match>, extra: Vec<Extra> }`; `Match { dev, name }`; `Extra { car, agency, name, typ: "mnp"|"chg"|"all", fee: i64, add: i64, memo }`.
  - `pub fn conf_get(c) -> rusqlite::Result<Conf>`(줄이 없으면 `v: 0`, 빈 값). `pub fn conf_put(tx, body: &Value, by, now) -> Result<(Conf, Conf), ApiError>` — 몸 `{v, store_region, matches, extra, conds}`; `v`가 지금 값과 다르면 409 `price_conf_changed`; 검사: 지역 값 `서울|충청|세종|off`, 열쇠는 있는 위치 번호 글, 줄 수 한도(matches ≤ 2000, extra ≤ 500), 글 길이 ≤ `NAME_MAX`(memo ≤ `TEXT_MAX`), 돈 |x| ≤ MONEY_MAX, `typ` 셋 중 하나. 틀리면 400 `field: "store_region"|"matches.<i>.dev"|"extra.<i>.add"…`. 저장하면 `v + 1`.
  - `summary`: `{"서울": {"models": n, "cells": n, "out": n, "ask": n, "addons": n, "skipped": n}, ...}`.

- [ ] **Step 1: 실패하는 시험 쓰기** — `schema_v8_tables_and_slips_price`(빈 DB → 판 8, 세 가지 있음, 지우기 금지 트리거), `v7_db_migrates_to_v8`, `insert_moves_current`(둘 넣고 current 하나), `use_table_switches_and_404`, `list_newest_first_limit`, `conf_roundtrip_bumps_v`, `conf_stale_v_conflicts`(409 `price_conf_changed`), `conf_rejects_bad_region_typ_money`(필드 글 확인).
- [ ] **Step 2: 실패 확인** — `--test t98_price_store` → 컴파일 실패.
- [ ] **Step 3: 구현** — `Code::PriceConfChanged`(409, "그사이 다른 관리자가 단가표 설정을 바꿨어요. 다시 열어 주세요")를 `src/error.rs`에. 판 8 올리기는 `schema_v8.sql` + 두 표 `chg_triggers_sql`.
- [ ] **Step 4: 통과 확인** — `--test t98_price_store` 통과, 판 숫자를 본 옛 시험(검색: `git grep -n "SCHEMA_VERSION\|user_version" tests`)도 통과, 백업 시험(`tracked()`을 세는 시험)도 통과.
- [ ] **Step 5: 커밋** — `판 8: 단가표 판 · 설정 · 접수의 단가표 값`.

### Task 4: 주소 다섯 개

**Files:**
- Create: `src/price/api.rs`
- Modify: `src/pc/mod.rs`(주소 표), `src/error.rs`(`PriceFile` 400 "단가표 엑셀 파일을 확인해 주세요", `PriceNoTabs` 400 "시세표 서울·충청·세종 탭을 찾지 못했어요", `PriceNoTable` 404 "단가표가 아직 없어요. 관리자가 [자료] → [단가표]에서 올려 주세요")
- Test: `tests/t99_price_api.rs`; 주소 등록부 시험(주소 목록을 적은 시험)에 줄 더하기.

**Interfaces:**
- `POST /pc/api/price-tables` (AdminWrite) 몸 `{file: base64, name: string(≤ NAME_MAX*2)}` → `{table_id, summary, skipped: {서울: [..20], 충청: [..20]}, diff: {added: [이름..20], removed: [..20], changed_cells: n}}`. 파싱은 `spawn_blocking`. 기록 `settings_changed`(`price_table`, 수만).
- `GET /pc/api/price-tables` (AdminGet) → `{tables: [...30]}`.
- `POST /pc/api/price-tables/{id}/use` (AdminWrite) `{}` → `{table_id}`.
- `GET /pc/api/price?have=<tag>` (SalesGet) → `{tag, same: true}` 또는 `{tag, table: {table_id, at, data}, conf}`; 판이 없으면 404 `price_no_table`(conf는 줄 수 있게 `GET /price/conf`는 따로). `tag = format!("t{table_id}c{conf_v}")`.
- `GET /pc/api/price/conf` (AdminGet) → Conf JSON. `PUT /pc/api/price/conf` (AdminWrite) → 저장한 Conf. 기록 `settings_changed`(`price_conf`, 앞뒤 글 자름).

- [ ] **Step 1: 실패하는 시험 쓰기** — `upload_saves_and_summarizes`, `upload_bad_base64_400_pk_like`(`price_file`), `upload_too_big_413`, `upload_no_tabs_400`, `upload_staff_403`, `diff_against_previous`(기종 하나 빼고 값 하나 바꾼 두 번째 판 → removed 1, changed_cells 1), `use_old_table`, `price_get_same_tag`, `price_get_staff_ok_no_table_404`, `conf_put_get_and_conflict`, `nothing_of_mimic_tab_in_any_response`(흉내 판가표 값이 모든 응답 글에 없음), 주소 등록부 시험 갱신.
- [ ] **Step 2: 실패 확인** — `--test t99_price_api` → 실패.
- [ ] **Step 3: 구현** — pk-import 주소(`src/pc/pkimport.rs`) 꼴 그대로(`pass`, `ApiJson::read_max`, base64).
- [ ] **Step 4: 통과 확인** — `--test t99_price_api` · 주소 등록부 시험 통과.
- [ ] **Step 5: 커밋** — `단가표 주소: 올리기 · 지난 판 · 되돌리기 · 상담용 받기 · 설정`.

### Task 5: 계산 + 접수에 남기기

**Files:**
- Create: `src/price/calc.rs`, `pc/test/price-calc.json`(정답 표: 계획 B의 `price-calc.js` 시험이 같이 씀)
- Modify: `src/slip/body.rs`(`price` 읽기), `src/slip/create.rs`(다시 계산 · 저장), `src/slip/store.rs`(insert에 `price`, 상세에 `price`), PC 접수 상세 주소(`slips::one`)의 응답
- Test: `tests/t100_price_calc.rs`, `tests/t101_slip_price.rs`

**Interfaces:**
- `pub struct PriceReq { table_id: i64, region: String, car: String, typ: String, row: u32, unjoined: Vec<String>, conds: Vec<String>, plan_fee: i64 }` — `body::read_price(v: Option<&Value>) -> Result<Option<PriceReq>, ApiError>`(틀리면 400 `field: "price"`; 열쇠는 이 여덟 개만; `unjoined`·`conds` 각 ≤ 30개, 이름 ≤ PRICE_NAME_MAX, 겹치는 이름 400; `plan_fee` 0..=MONEY_MAX).
- `pub fn quote(book: &Book, table_at: i64, conf: &Conf, req: &PriceReq, agency: &str) -> Result<Value, &'static str>` — 돌려주는 JSON(접수에 남는 글):
  `{table_id, table_at, region, car, typ, row, name, cond, base: 원|null, why: null|"없음"|"문의"|"가격 없음", unjoined: [{name, add}], extra: [{text, add, memo}], conds: [{name, add: 원|null, memo}], plan_fee, total: 원|null}`.
  - 줄을 못 찾거나 `unjoined` 이름이 그 통신사 부가에 없으면 `Err("price")`(→ 400 `field: "price"`).
  - `add: null`인 부가는 `unjoined`에 남되 합계에 넣지 않아요.
  - `extra`: `conf.extra` 중 `car`·`agency`·`name`(= 그 줄 `names[car]`)·(`typ` == `all` 또는 같음)·`fee` == `plan_fee`가 모두 같은 줄 전부. `text` = `"{fee:,} 요금제 +{add/10000}만"`.
  - `conds`(사장님 2026-12-19 공통 조건): 몸의 이름마다 `conf.conds` 중 같은 이름 · (`car` 빈 글 또는 같음) · (`agency` 빈 글 또는 같음) · (`typ` == `all` 또는 같음)인 줄 전부를 한 줄씩 남겨요. 하나도 없으면(그사이 설정이 바뀜) `{name, add: null, memo: "설정에 없는 조건"}` 한 줄 — 접수는 막지 않아요.
  - `total` = base + Σunjoined.add + Σextra.add + Σconds.add (base가 null이면 total null).
- 접수: `price`가 있으면 `create`의 쓰기 트랜잭션 안에서 판(`store::get`) · 설정(`conf_get`)을 읽어 `quote` → `slips.price`. `price.car`가 접수의 통신사(`sale.car`)와, `price.typ`이 접수 유형(이동→mnp · 기변→chg · 신규→new)과 다르면 400 `field: "price"`. 판이 없으면 400 `field: "price"`. 세컨·유선 접수에 `price`가 오면 400.
- 상세: 개통실·관리자, 그리고 자기 접수의 직원이 보는 접수 상세 JSON에 `price`(JSON 또는 null).

- [ ] **Step 1: 정답 표 쓰기** — `pc/test/price-calc.json`: 지어낸 판 하나 + 설정 하나 + 경우 15개(`{req, agency, want}`): 기본 · 부가 하나 빼기 · 여러 개 · 음수(돌려줄 금액) · `add:null` 부가 · 추가 조건 한 줄 · 두 줄 · fee 다름(안 붙음) · typ all/mnp · `없음` · `문의` · 0.5만 · 공통 조건(모두 맞음 + 빼 줄 금액 -) · 공통 조건 통신사·대리점 다름(안 붙음) · 설정에 없는 공통 조건 이름.
- [ ] **Step 2: 실패하는 시험** — `t100_price_calc`: `golden_cases_match`(정답 표 전부), `unknown_row_or_addon_is_err`. `t101_slip_price`: `slip_with_price_saves_recomputed`(화면 합계를 보내지 않아도 저장 값이 정답), `old_table_still_used`(새 판 올린 뒤 옛 `table_id`로 접수 → 옛 값), `car_or_typ_mismatch_400`, `price_without_table_400`, `wired_or_second_with_price_400`, `slip_without_price_null`, `detail_shows_price_office_and_own_staff`, `extra_keys_400`.
- [ ] **Step 3: 실패 확인** — `--test t100_price_calc --test t101_slip_price` → 실패.
- [ ] **Step 4: 구현** — 위 인터페이스대로. `SALE_KEYS`는 건드리지 않아요(`price`는 몸 맨 위 칸: `top.only`에 `"price"` 더하기).
- [ ] **Step 5: 통과 확인** — 두 시험 + 접수 옛 시험(`t74`~`t82`, `t89`) 통과.
- [ ] **Step 6: 커밋** — `접수에 단가표 금액 남기기: 서버가 고른 줄로 다시 계산`.

### Task 6: 전체 시험 · 마무리

- [ ] 전체 서버 시험 `$SP/run-full-chunks.sh <log>`(뒤에서) → `CHUNKS_DONE fail=0`.
- [ ] clippy: 새 시험마다 `--test <name>` 새 경고 0, 라이브러리 경고 9개 그대로.
- [ ] `rustfmt --edition 2021 --check`를 새·바꾼 파일에(`src/pc/mod.rs` 빼고).
- [ ] 판 번호(0.7.0)는 계획 B(PC)까지 끝난 뒤 한 번에 올려요.

## 사장님 답 반영 (2026-12-19 오후)

- 세종: `TABS`에 `("세종", "시세표 세종")`, `REGIONS`에 `세종`. 진짜 파일의 세종 탭은 충청과 같은 모양으로 읽혀요(작업 칸 확인, 값은 저장소에 없음).
- 공통 조건 `conds`: `Cond {name, car(빈 글=모두), agency(빈 글=모두), typ(mnp|chg|all), add(±MONEY_MAX), memo}`, 100줄까지(`PRICE_COND_MAX`), (이름·통신사·대리점) 겹치면 `conds.<i>.name`. 계산·접수는 Task 5 인터페이스대로.
- 받은 돈이 단가표 금액과 다르면 경고만(계획 B 화면 일, 서버는 막지 않음).

