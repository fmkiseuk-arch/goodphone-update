# 굳폰 재고 2단계 계획 2B: PC 화면 (상태 글·확인 대기 바뀜·재고 현황·이동·확인할 것·한 대 버튼·재고조사) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 2A에서 만든 PC 주소(현황·이동·확인할 것·한 대 버튼·재고조사)를 개통실 PC 화면에서 쓰게 해요. 1단계 화면은 그대로 돌아가고 새 상태 글만 더해요.

**Architecture:** 화면은 지금처럼 빌드 없는 ES 모듈(`inventory/server/pc/`)이에요. 글·값 바꾸기는 모두 DOM 없는 `logic.js`에 두어 `node --test`로 시험하고, 새 탭은 탭마다 `view-*.js` 하나, 번호 찾기·묶음 보기가 같이 쓰는 한 대 버튼은 `unit-actions.js` 하나예요. 서버는 새 파일을 내장 목록(`src/pc/files.rs`)에 더하는 것과 끝에서 끝 시험용 `testkit` 씨앗 하나만 바뀌어요.

**Tech Stack:** 1단계 PC 화면과 같아요(손으로 쓴 ES 모듈 · `dom.js`의 `h()` · 노드 내장 `node:test` · 이미 깔린 Playwright Chromium). 새 패키지는 없어요.

**Spec:** 뜻은 [`docs/superpowers/specs/2026-12-15-inventory-stage2-design.md`](../specs/2026-12-15-inventory-stage2-design.md)(아래 '설계') 7·8·9·10장, 모양은 [`docs/superpowers/specs/2026-12-15-inventory-stage2-contracts.md`](../specs/2026-12-15-inventory-stage2-contracts.md)(아래 '약속') 1-1·1-2·1-4·1-5·1-7·1-8·1-9·3장. 둘이 다르면 설계가 맞아요. 서버가 실제로 주는 모양은 2A 코드(`src/stock.rs`·`src/stocktake.rs`·`src/action/checks.rs`·`src/action/moves.rs`·`src/pc/view.rs`)가 맞아요.

**이 계획이 만들지 않는 것**

| 무엇 | 어느 계획 |
|---|---|
| 앱 0.2.0([찍어서 처리]·받을 이동·모델 찾기·재고조사·카톡) | 2C |
| 안내서 | 2D |
| 종합재고 화면·엑셀 내려받기·처음 재고 가져오기 | 3단계 |

## Global Constraints

- **공개 저장소예요.** 시험 값은 지어낸 것만: 사람 `김시험`·`이시험`·`박시험`·`테스트`, 위치 `본점`·`창동`·`다산`, 번호 `0000001`…·`TESTSN0001`…. 진짜 IMEI·일련번호·직원 이름·라벨 사진은 어디에도 넣지 않아요.
- GitHub 릴리스·태그를 만들지 않아요. `upload` 가지를 만들지 않아요. 올리는 곳은 `ccr-880a1e86-rwmdpf`뿐이에요.
- **화면에 HTML을 끼워 넣지 않아요.** 모든 마디는 `dom.js`의 `h()`로 만들고 글은 글자로만 넣어요. `t31_pc_files`가 막는 것(`innerHTML`·`outerHTML`·`insertAdjacentHTML`·`document.write`·`eval(`·`new Function`·`javascript:`·`http://`·`https://`·`<style`·`style=`·`srcdoc`·`on…=` 속성)을 쓰지 않아요.
- **새 `.js` 파일은 `src/pc/files.rs`의 `pc_file!` 목록에 더해요**(`t31_pc_files::every_import_is_embedded`가 봐요).
- 서버 주소·응답 모양은 바꾸지 않아요(2A가 정했어요). 화면에 꼭 필요한 칸이 없으면 서버를 고치지 말고 화면에서 할 수 있는 만큼 하고 `Ruling:`으로 남겨요. 예외는 `testkit` 씨앗(Task 7, `testkit` 기능 안)뿐이에요.
- 화면 글은 쉬운 한국어 해요체, 식별자는 영어예요. 숫자 0인 현황 칸은 비워요.
- 날짜·시각은 `fmtKst`(있음)로 보여요.
- 시험 명령:
  - 화면 논리: `cd inventory/server && node --test pc/test/logic.test.mjs`
  - 정적: `cd inventory/server && cargo test --locked --offline --test t31_pc_files`
  - 끝에서 끝(로컬, Task마다 끝에): `cd inventory/server && node pc/e2e/pc.e2e.cjs` → 끝 상태 0
  - 전체(Rust를 고친 Task): `cd inventory/server && cargo test --locked --offline`
  - 형식: `cd inventory/server && cargo fmt --check`(server 안에서만. **`cargo fmt -p goodphone-core`는 절대 돌리지 않아요**)
- 커밋: Task마다 하나, 한국어 제목 + `feat(pc):` 앞머리, 본문에 `Tests:` 줄과 `e2e:` 한 줄(README 규칙), 끝에 세션이 주는 꼬리말. `git add`는 Task에 적은 경로만 해요.

## 정해 둔 것 (설계·약속이 만드는 사람에게 맡긴 것)

- **탭 순서**는 설계 10장대로 `재고 현황 · 이동 · 재고조사 · 확인 대기 · 최근 확인 · 반려 · 원가 대기 · 번호 찾기 · 모델 표 · 거래처`(관리자는 뒤에 `서버 상태 · 설정`)예요. **켜면 보이는 탭은 지금처럼 확인 대기**예요. 처음 재고를 가져오기 전에는 현황 숫자가 폰클과 달라서, 첫 화면 바꾸기는 3단계에서 사장님께 여쭤요.
- **주소의 `#…`**: `#<탭>` 또는 `#<탭>/<값>`. `batch/<id>`(있음), `lookup/<번호들>`(쉼표로 이음, 그 번호를 바로 찾아요), `moves/<move_id>`, `stocktakes/<stocktake_id>`. `parseHash`가 `{tab, batchId, sub}`를 줘요.
- **[번호 찾기] 바로 가기**는 어디서나 `lookupHash(numbers)`로 `#lookup/…`에 가요.
- **이동중 폰의 상태 글**은 `이동중(보낸 곳→받을 곳)`이에요. PC 한 대 줄에는 `phoneclick` 칸이 없어서 폰클 이름(출고·회수·회수대기)은 [이동] 탭 줄에서 보여요.
- **새 탭은 30초 새로 고침을 하지 않아요.** 탭마다 [새로 고침] 단추를 둬요(숫자를 누르면 아래에 번호 목록이 펼쳐지는데, 새로 고침이 그걸 지우지 않게). 창 제목은 지금처럼 30초마다 고쳐요.
- **한 대 버튼의 사유·고르기**: 사유는 `askText`(있음), 위치·거래처 고르기는 `dom.js`에 새로 두는 `askPick(title, options, current)`로 물어요. [확인했어요]의 메모는 비워도 되게 `askText(title, {optional: true})`를 더해요.
- **묶음 보기의 불량**: 확인 대기·재고 줄은 지금 체크 칸을 그대로 쓰고, 이동중·고객분출 줄은 한 대 버튼 `[불량으로]`/`[정상으로]`를 써요(`PATCH units/{id} {defect}`).

## Review Focus

1. **나쁜 글**(이동 비고·확인할 것 사유·거래처 이름·모델 펫네임·확인할 것 몸의 글)이 새 탭에서도 글자 그대로만 보이고 CSP 위반이 없어요 → Task 7 e2e `11. 2단계 탭의 나쁜 글`.
2. **한 대 버튼을 누르는 사이 다른 곳에서 상태가 바뀜**(409 `bad_state`): 글을 띄우고 그 폰을 다시 읽어 새 상태의 버튼만 보여요 → Task 5 `unitButtons: 상태마다 버튼`(모든 상태). 실패 경로는 `unit-actions.js`의 `runUnitAction` 한 곳에 모아 두고(실패해도 `onDone(null)`로 다시 그리기), 최종 검토가 그 한 곳을 봐요.
3. **모델 찾기 글이 한 글자이거나 41글자**: 서버를 부르지 않고 "두 글자에서 40글자까지 넣어 주세요"를 보여요. 빈칸만이면 거르지 않아요 → Task 3 `stockQuery`.
4. **현황 표의 빈 값**: 위치 칸이 없는 줄(`by_place`에 그 위치 없음)·모델 없음 줄·0인 칸이 깨지지 않아요 → Task 3 `stockCellText`·`stockModelText`.
5. **[확인했어요]가 계산하는 줄·이미 확인한 줄에 보임**, **[나감 취소]가 개통실(관리자 아님)에 보임** → Task 4 `checkCanDone`, Task 5 `unitButtons`.

---

## File Structure

| 파일 | 맡는 일 |
|---|---|
| `inventory/server/pc/logic.js` (고침) | 모든 새 글·값 바꾸기(DOM 없음) |
| `inventory/server/pc/test/logic.test.mjs` (고침) | 위의 시험 |
| `inventory/server/pc/dom.js` (고침) | `askText`의 `optional`, 새 `askPick` |
| `inventory/server/pc/app.js` (고침) | 제목(확인할 것 수), `ctx.sub` |
| `inventory/server/pc/tabs.js` (고침) | 새 탭 그리기 함수 |
| `inventory/server/pc/view-lookup.js` (고침) | 새 상태 글, `#lookup/…` 바로 찾기, 한 대 버튼 |
| `inventory/server/pc/view-batch.js` (고침) | 새 상태 글, 표시(판매됨·예전에 나감), [확인]·[확인 취소] 글, 한 대 버튼 |
| `inventory/server/pc/unit-actions.js` (새) | 한 대 버튼(반품·분실·불량/정상·보내기 취소·나감 취소·위치 고치기) |
| `inventory/server/pc/view-stock.js` (새) | [재고 현황] |
| `inventory/server/pc/view-moves.js` (새) | [이동]: 확인할 것 + 이동 목록 + 이동 보기 |
| `inventory/server/pc/view-stocktakes.js` (새) | [재고조사]: 목록 + 조사 보기 |
| `inventory/server/pc/style.css` (고침) | 현황 표·확인할 것 줄 |
| `inventory/server/src/pc/files.rs` (고침) | 새 파일 내장 |
| `inventory/server/src/testkit.rs` (고침) | `seed stage2_demo` |
| `inventory/server/pc/e2e/pc.e2e.cjs` (고침) | 2단계 탭 단계 |

---

### Task 1: 상태 글과 기록 글 (약속 1-1·1-2·1-9)

**Files:**
- Modify: `pc/logic.js`, `pc/test/logic.test.mjs`, `pc/view-lookup.js`, `pc/view-batch.js`

**Interfaces:**
- Consumes: PC 한 대 줄의 `state`·`out_kind`·`confirmed`·`to_place_name`·`place_name`(번호 찾기)·`place_id`(묶음 보기), 기록의 `kind`·`reason`.
- Produces:
  - `unitStateText(u, fromName = u.place_name) -> string`: `pending` 확인 대기 · `stock` 재고 · `rejected` 반려 · `customer_out` 고객분출 · `transit` `이동중(${fromName}→${u.to_place_name})` · `out`이고 `confirmed === false`면 `나감(판매) · 확인 전` · `out`이면 `out_kind`로 `나감(판매)`/`나감(반품)`/`나감(분실)` · `unknown` 등록 안 됨 · 그 밖은 값 그대로. (`stateText(state)`는 두고 안에서 쓰지 않아요.)
  - `actionKindText(kind) -> string`: 약속 1-2 표의 화면 글(`defect_on` 불량, `defect_off` 정상), 모르면 값 그대로.
  - `eventText(ev)`에 약속 1-9의 16종을 더해요: 글은 표의 화면 글, `reason`이 있으면 `글: 사유`. `unit_defect`는 `reason`(불량/정상)만, `check_done`은 `확인했어요`(+ `: 메모`), `stocktake_done`은 `재고조사`.

- [ ] **Step 1: 실패하는 시험을 써요** (`logic.test.mjs`, import에 `unitStateText`·`actionKindText` 더하기)
  - `unitStateText: 2단계 상태 글`: `{state:'transit', to_place_name:'다산'}, '창동'` → `이동중(창동→다산)`; `{state:'out', out_kind:'sale', confirmed:false}` → `나감(판매) · 확인 전`; `out_kind` `sale`/`return`/`lost`(confirmed true) → 세 글; `customer_out` → `고객분출`; `unknown` → `등록 안 됨`; `{state:'stock'}` → `재고`; `{state:'transit', place_name:'본점', to_place_name:'창동'}`(둘째 값 없음) → `이동중(본점→창동)`.
  - `actionKindText: 일 글`: `sell` → `판매(개통)`, `receive_other` → `수령 변경`, `defect_off` → `정상`, `zzz` → `zzz`.
  - `eventText: 2단계 기록`: `{kind:'unit_sold'}` → `판매(개통)`; `{kind:'unit_returned', reason:'초기 불량'}` → `반품: 초기 불량`; `{kind:'unit_defect', reason:'불량'}` → `불량`; `{kind:'check_done', reason:null}` → `확인했어요`; `{kind:'stocktake_done'}` → `재고조사`; `{kind:'unit_taken_over', reason:'박스가 옴'}` → `이관: 박스가 옴`.
- [ ] **Step 2: 돌려서 실패를 봐요** — Run: `node --test pc/test/logic.test.mjs` · Expected: import 실패 또는 새 시험 3개 FAIL.
- [ ] **Step 3: `logic.js`에 구현하고 화면에 이어요**
  - `view-lookup.js`: 상태 줄을 `unitStateText(u)`로.
  - `view-batch.js`: 번호 칸의 상태 글을 `unitStateText(u, nameOf(u.place_id))`로(`lists.places`에서 이름, 없으면 `''`). 상태 글은 지금처럼 `pending`이 아니면 보여요.
- [ ] **Step 4: 통과를 봐요** — Run: `node --test pc/test/logic.test.mjs && cargo test --locked --offline --test t31_pc_files && node pc/e2e/pc.e2e.cjs` · Expected: 모두 통과, e2e 끝 상태 0.
- [ ] **Step 5: 커밋** — 제목 `feat(pc): 2단계 상태 글과 기록 글`

### Task 2: 확인 대기 바뀜과 창 제목 (설계 10장·11-4, 약속 1-4·3-4)

**Files:**
- Modify: `pc/logic.js`, `pc/test/logic.test.mjs`, `pc/view-batch.js`, `pc/app.js`

**Interfaces:**
- Consumes: 묶음 `marks.sold_unconfirmed`·`marks.out_before`, `confirm` 답의 `stock_count`·`sold_count`·`cost_wait_count`, `undo-confirm` 답의 `kept`, `GET /checks`의 `open_count`.
- Produces:
  - `markText(marks)`에 `판매됨 n대(확인 전)`(`sold_unconfirmed`)·`예전에 나감 n대`(`out_before`)를 앞에서부터 더해요(0은 빼요).
  - `titleFor(pendingCount, checkCount = 0)`: `(3) 확인 대기 · 확인할 것 2` · 확인 대기만 `(3) 확인 대기` · 확인할 것만 `확인할 것 2` · 둘 다 0이면 `굳폰 재고`.
  - `confirmDoneText(r)`: `확인했어요. 재고 5대, 판매됨 1대, 원가 대기 2대`(판매됨 0이면 그 부분을 빼요).
  - `undoConfirmText(r)`: `kept > 0`이면 `확인을 취소했어요. 판매·이동된 ${kept}대는 그대로 뒀어요`, 아니면 `확인을 취소했어요`.

- [ ] **Step 1: 실패하는 시험을 써요**
  - `markText: 판매됨·예전에 나감`: `{sold_unconfirmed:1, out_before:2, manual:1}` → `판매됨 1대(확인 전) · 예전에 나감 2대 · 손입력 1`; `{sold_unconfirmed:0}` → `''`.
  - `titleFor: 확인할 것 수`: 위 네 경우. 기존 `titleFor(3)`·`titleFor(0)` 시험은 그대로 통과해요.
  - `confirmDoneText`·`undoConfirmText`: 두 경우씩.
- [ ] **Step 2: 실패를 봐요** — Run: `node --test pc/test/logic.test.mjs` · Expected: 새 시험 FAIL.
- [ ] **Step 3: 구현하고 이어요**
  - `view-batch.js`: [확인] 성공 글은 `confirmDoneText(r)`. `undo()`가 `undo-confirm`의 답이면 `undoConfirmText(r)`를 띄워요. 반려·빼기의 409 `bad_state`는 지금처럼 서버 글을 띄워요(서버 글이 이미 까닭을 말해요).
  - `app.js` `refreshTitle`: `GET /batches?state=pending`과 `GET /checks`를 같이 불러 `titleFor(pending_count, open_count)`. `/checks`가 실패하면 확인할 것은 0으로 봐요.
- [ ] **Step 4: 통과를 봐요** — Run: Task 1과 같아요.
- [ ] **Step 5: 커밋** — 제목 `feat(pc): 확인 대기의 판매됨·예전에 나감과 창 제목의 확인할 것`

### Task 3: 탭·주소와 [재고 현황] (설계 9장, 약속 3-2)

**Files:**
- Create: `pc/view-stock.js`
- Modify: `pc/logic.js`, `pc/test/logic.test.mjs`, `pc/tabs.js`, `pc/app.js`, `pc/view-lookup.js`, `pc/style.css`, `src/pc/files.rs`

**Interfaces:**
- Consumes: `GET /pc/api/stock?supplier_id=&q=` → `{places, rows, totals}`, `GET /pc/api/stock/units?model_id=&column=&place_id=&supplier_id=` → `{units}`, `GET /pc/api/suppliers`.
- Produces:
  - `tabsFor(role)`: 위 '정해 둔 것'의 순서. id는 `stock`·`moves`·`stocktakes`.
  - `parseHash(hash) -> {tab, batchId, sub}`: `#lookup/0000001,0000002` → `{tab:'lookup', batchId:null, sub:'0000001,0000002'}`, `#moves/<id>`·`#stocktakes/<id>`도 같아요. `sub`는 `decodeURIComponent`(실패하면 `null`). 모르는 탭은 지금처럼 확인 대기, `batch/<id>`는 지금 그대로.
  - `lookupHash(numbers) -> string`: `#lookup/` + 번호마다 `encodeURIComponent`를 쉼표로 이음.
  - `stockQuery(text) -> {q} | {error}`: 빈칸만이면 `{q:''}`, 빈칸 뺀 글자가 2~40이면 `{q: 앞뒤 빈칸 뺀 글}`, 아니면 `{error:'두 글자에서 40글자까지 넣어 주세요'}`.
  - `stockCellText(cell) -> string`: `{stock:3,pending:1}` → `3(+1)`, `{stock:3,pending:0}` → `3`, `{stock:0,pending:2}` → `0(+2)`, `{stock:0,pending:0}`·`undefined` → `''`. 숫자 하나(`total` 등)는 `countCell(n)`: 0 → `''`, 그 밖 `String(n)`.
  - `stockModelText(row) -> {model, colour}`: 모델 없음 줄(`model_id === null`) → `{model:'모델 없음', colour:''}`, 펫네임이 있으면 `모델명(펫네임)`, 없으면 모델명.
  - `stockUnitsPath({model_id, column, place_id, supplier_id}) -> string`: `/stock/units?model_id=none&column=total` 꼴. `model_id`가 `null`이면 `none`. `place_id`·`supplier_id`는 있을 때만.
  - `ctx.sub`: `route()`가 그리기 함수에 넘겨요.
  - `renderStock(root, ctx)`.

- [ ] **Step 1: 실패하는 시험을 써요**
  - `tabsFor: 2단계 탭 순서`: 개통실 id 목록이 `['stock','moves','stocktakes','pending','confirmed','rejected','cost','lookup','models','suppliers']`, 관리자는 뒤에 `status`·`settings`. (기존 `tabsFor` 시험은 새 순서로 고쳐요.)
  - `parseHash: 탭/값`: 위 세 꼴, `#lookup/%E0%A4%A` → `sub: null`, `#batch/abc` → `{tab:'pending', batchId:'abc', sub:null}`, `#zzz` → 확인 대기.
  - `lookupHash`: `['0000001','TESTSN0001']` → `#lookup/0000001,TESTSN0001`.
  - `stockQuery`: `'  '` → `{q:''}`, `'1'` → error, `' 17 256 '` → `{q:'17 256'}`, 41글자 → error, 빈칸 끼운 40글자 → ok.
  - `stockCellText`·`countCell`·`stockModelText`·`stockUnitsPath`: 위 값들.
- [ ] **Step 2: 실패를 봐요** — Run: `node --test pc/test/logic.test.mjs` · Expected: 새 시험 FAIL.
- [ ] **Step 3: 구현해요**
  - `view-stock.js`: 위에 거래처 고르기(`전체` + 쓰는 거래처)·모델명 찾기 칸·[찾기]·[새로 고침]. 표는 `모델 · 색상 · 전체 · 불량 · <places 차례대로> · 고객분출 · 이동중`, 마지막에 `합계` 줄(`totals`). 줄이 없으면 `살아 있는 폰이 없어요`(찾기 글이 있으면 `찾은 모델이 없어요`).
  - 숫자 칸을 누르면(빈칸 아님) `stockUnitsPath`로 번호 목록을 불러 표 아래에 `<모델> · <칸 이름> n대` 제목과 줄(번호 · 상태 글 · 위치 · 입고일 · [번호 찾기])을 보여요. 위치 칸은 `stock`과 `pending`을 두 번 불러 한 목록으로 보여요(확인 대기 줄은 상태 글로 구별돼요). 합계 줄은 누르지 않아요.
  - `view-lookup.js`: `ctx.sub`가 있으면 글 칸에 번호를 줄마다 넣고 바로 찾아요.
  - `tabs.js`에 `stock: renderStock`, `moves: null`, `stocktakes: null`(Task 4·6에서 채워요). `files.rs`에 `view-stock.js`.
  - `style.css`: 현황 표 숫자 칸 오른쪽 맞춤, 누르는 숫자는 단추 모양.
- [ ] **Step 4: 통과를 봐요** — Run: `node --test pc/test/logic.test.mjs && cargo test --locked --offline --test t31_pc_files && node pc/e2e/pc.e2e.cjs` · Expected: 모두 통과.
- [ ] **Step 5: 커밋** — 제목 `feat(pc): 재고 현황 탭과 번호 찾기 바로 가기`

### Task 4: [이동] 탭 — 확인할 것과 이동 목록 (설계 6·10장, 약속 1-7·1-8·3-3)

**Files:**
- Create: `pc/view-moves.js`
- Modify: `pc/logic.js`, `pc/test/logic.test.mjs`, `pc/tabs.js`, `pc/dom.js`, `pc/style.css`, `src/pc/files.rs`

**Interfaces:**
- Consumes: `GET /checks?done=0|1` → `{open_count, checks}`, `POST /checks/{id}/done {note}`, `GET /moves?state=open|done` → `{moves}`, `GET /moves/{id}` → 줄 + `units[]`.
- Produces:
  - `moveStateText(state)`: 약속 1-7 표.
  - `moveCountText(m)`: `3대 · 받음 1 · 남음 2`(0인 `취소`·`분실` 등은 빼요. 순서: 받음·취소·분실·남음).
  - `resultText(result)`: `null` 아직 · `received` 받음 · `received_other` 수령 변경 · `sold` 받고 판매 · `cancelled` 취소 · `returned` 반품 · `lost` 분실.
  - `checkKindText(kind)`: 약속 1-8 표.
  - `checkCanDone(c) -> bool`: `c.check_id !== null && c.done_at === null`.
  - `checkDetailText(c) -> string`: `place_changed` → `${count}번 · ${flagText(flags)}`; `late_conflict`·`replay_failed` → `${actionKindText(body.request.kind)} ${body.request.units.length}대`(몸이 비거나 모양이 다르면 `''`); 그 밖 `''`.
  - `checkUnitsText(units) -> string[]`: `0000001 (다산에서)`(`from_place_name`이 없으면 번호만).
  - `dom.js`: `askText(title, {optional: true})`이면 빈 글로도 [확인]이 되고 `''`를 돌려줘요.
  - `renderMoves(root, ctx)`: `ctx.sub`가 있으면 이동 보기.

- [ ] **Step 1: 실패하는 시험을 써요** — 위 함수마다 하나. `checkCanDone`은 저장 줄·확인한 줄·계산 줄(`check_id: null`) 셋. `checkDetailText`는 `{kind:'late_conflict', body:{request:{kind:'receive', units:[{},{}]}}}` → `받기 2대`, `body: null` → `''`.
- [ ] **Step 2: 실패를 봐요**.
- [ ] **Step 3: 구현해요**
  - 위: **확인할 것** `[열린 것 n] [최근 확인한 것]`. 줄마다 `종류 · 때 · 누가 · 위치` 한 줄, 그 아래 사유·`checkDetailText`·번호들(`checkUnitsText`), 시험이면 `시험` 표시, 단추는 `checkCanDone`이면 [확인했어요](메모를 `optional`로 물어요, 빈 글이면 `note: null`) · 번호가 있으면 [번호 찾기](`lookupHash`, 번호 전부). 확인한 줄은 `확인: 누가 · 때 · 메모`. 열린 것이 없으면 `확인할 것이 없어요`.
  - 아래: **이동** `[이동중] [최근 끝난 이동]`. 줄마다 `폰클 이름 · 보낸 곳→받을 곳 · 보낸 때 · 보낸 사람 · moveCountText · 상태 글`, `late`이면 `24시간 넘음`, 비고, 시험 표시. 줄을 누르면 `#moves/<id>`.
  - 이동 보기(`#moves/<id>`): 같은 머리 + 표(번호 · 모델 · 결과 · 결과 때 · [번호 찾기]) + [목록으로]. 404면 `이동을 찾지 못했어요`.
  - [확인했어요] 뒤에는 목록과 창 제목(`ctx.refreshTitle()`)을 다시 그려요.
  - `tabs.js`·`files.rs`에 이어요.
- [ ] **Step 4: 통과를 봐요** — Task 3과 같아요.
- [ ] **Step 5: 커밋** — 제목 `feat(pc): 이동 탭(확인할 것·이동 목록·이동 보기)`

### Task 5: 한 대 버튼 (설계 10장, 약속 1-2·3-1)

**Files:**
- Create: `pc/unit-actions.js`
- Modify: `pc/logic.js`, `pc/test/logic.test.mjs`, `pc/dom.js`, `pc/view-lookup.js`, `pc/view-batch.js`, `src/pc/files.rs`

**Interfaces:**
- Consumes: `POST /units/{id}/return {supplier_id, reason}` · `lost {reason}` · `cancel-send {reason}` · `cancel-out {reason}`(관리자) · `place {place_id, reason}`, `PATCH /units/{id} {defect}`, `GET /lists`(위치), `GET /suppliers`.
- Produces:
  - `unitButtons(u, role) -> {id, label}[]`(차례 고정): `return` 반품·`lost` 분실(`stock`·`customer_out`·`transit`) · `defect` `불량으로`/`정상으로`(`pending`·`stock`·`transit`·`customer_out`, 지금 `defect`의 반대) · `cancel_send` 보내기 취소(`transit`) · `cancel_out` 나감 취소(`out`이고 `role === 'admin'`) · `fix_place` 위치 고치기(`stock`·`pending`).
  - `dom.js` `askPick(title, options: [value, label][], current) -> Promise<string|null>`.
  - `unit-actions.js`: `unitActionBar(u, ctx, {skip = [], onDone})` → 단추 줄 마디. 단추마다 물을 것(사유·거래처·위치)을 묻고 `runUnitAction(method, path, body, onDone)`을 불러요. `runUnitAction`은 성공이면 `onDone(r)`, 실패면 `toast(e.message)` 뒤 `onDone(null)`(부른 쪽이 그 폰을 다시 읽어 그려요).
  - [반품]의 거래처는 그 폰의 입고 거래처가 처음 값이에요(`u.supplier?.supplier_id`, 없으면 첫 거래처).

- [ ] **Step 1: 실패하는 시험을 써요** — `unitButtons: 상태마다 버튼`: `pending`(정상) → `defect·fix_place`; `stock`(불량) → `return·lost·defect(정상으로)·fix_place`; `transit` → `return·lost·defect·cancel_send`; `customer_out` → `return·lost·defect`; `out`+office → `[]`; `out`+admin → `cancel_out`; `rejected` → `[]`.
- [ ] **Step 2: 실패를 봐요**.
- [ ] **Step 3: 구현해요**
  - `view-lookup.js`: 폰마다 `unitActionBar(u, ctx, {onDone: () => find()})`(같은 번호들을 다시 찾아요).
  - `view-batch.js`: 줄의 마지막 칸에 `unitActionBar(u, ctx, {skip: u.state === 'pending' || u.state === 'stock' ? ['defect'] : [], onDone: r => r && r.unit_id === u.unit_id && putUnit(r) ? refreshAside() : reload()})`. [빼기]·[빼기 취소]는 그대로 둬요.
  - `files.rs`에 `unit-actions.js`.
- [ ] **Step 4: 통과를 봐요** — Task 3과 같아요.
- [ ] **Step 5: 커밋** — 제목 `feat(pc): 한 대 버튼(반품·분실·불량·보내기 취소·나감 취소·위치 고치기)`

### Task 6: [재고조사] 탭 (설계 8장, 약속 2-7·3-1)

**Files:**
- Create: `pc/view-stocktakes.js`
- Modify: `pc/logic.js`, `pc/test/logic.test.mjs`, `pc/tabs.js`, `src/pc/files.rs`

**Interfaces:**
- Consumes: `GET /stocktakes` → `{stocktakes[{stocktake_id, place, supplier, actor, done_at, counts, test}]}`, `GET /stocktakes/{id}` → 결과(`counts`·`missing`·`extra`·`pending`·`customer_out`·`incoming`) + `actor`·`started_at`·`test`.
- Produces:
  - `stocktakeCountsText(counts)`: `기록 190대 중 찍힘 183 · 없는 것 7 · 남는 것 2`.
  - `stocktakePendingText(counts)`: `확인 대기 찍힘 4 · 안 찍힘 1`(둘 다 0이면 `''`).
  - `extraNowText(line)`(남는 것의 지금 기록, `look` 줄 모양): `unknown` → `등록 안 됨`; `stock` → `${place.name} 재고`; `pending` → `${place.name} 확인 대기`; `transit` → `${place.name}→${to_place.name} 이동중`; `customer_out` → `${place.name} 고객분출`; `out` → `unitStateText(line)` + (`out_date`가 있으면 ` · ${out_date}`).
  - `renderStocktakes(root, ctx)`: `ctx.sub`가 있으면 조사 보기.

- [ ] **Step 1: 실패하는 시험을 써요** — 세 함수, `extraNowText`는 여섯 상태 모두.
- [ ] **Step 2: 실패를 봐요**.
- [ ] **Step 3: 구현해요**
  - 목록: 줄마다 `끝낸 때 · 위치 · 거래처(없으면 전체) · 누가 · stocktakeCountsText`, 시험 표시. 누르면 `#stocktakes/<id>`. 없으면 `최근 30일에 한 재고조사가 없어요`.
  - 조사 보기: 머리(위치·거래처·누가·찍기 시작·끝낸 때·`stocktakeCountsText`), `counts.changed > 0`이면 `조사 중에 바뀐 폰 n대(찍기를 시작한 뒤 판매·이동됨)`. 묶음마다 표: **없는 것**(번호 · 모델 · 재고/불량 · 입고일 · 바뀜 표시 · [번호 찾기]), **확인 대기**(`stocktakePendingText` + 번호 · 찍힘/안 찍힘), **고객분출**(번호 · n일째 · 찍힘/안 찍힘, 위에 "고객분출은 매장에 없어도 돼요"), **오는 중**(번호 · 보낸 곳 · 찍힘/안 찍힘), **남는 것**(번호 · `extraNowText`). 빈 묶음은 머리만 `없음`. 없는 것에는 [번호 찾기]만 둬요(설계 8장).
- [ ] **Step 4: 통과를 봐요** — Task 3과 같아요.
- [ ] **Step 5: 커밋** — 제목 `feat(pc): 재고조사 탭`

### Task 7: 끝에서 끝 시험에 2단계 탭 (Review Focus 1)

**Files:**
- Modify: `src/testkit.rs`, `pc/e2e/pc.e2e.cjs`

**Interfaces:**
- Consumes: 지금 e2e가 8단계까지 해 둔 세상(창동 묶음 확인됨: `0000001`·`0000002` 재고, `0000003` 빼짐).
- Produces: testkit 명령 `seed stage2_demo` → `OK <move_id>`: 앱 주소(`POST /api/v1/actions`·`POST /api/v1/stocktakes`)로만 만들어요.
  - 김시험(오늘 창동)이 `0000001`을 다산으로 보내요. 비고 `<img src=x onerror=window.__gp_pwned=4>비고`.
  - 이시험을 오늘 다산으로 출근시키고 `0000002`를 이관해요. 사유 `<img src=x onerror=window.__gp_pwned=5>이관`.
  - 이시험이 다산에서 재고조사를 끝내요: 찍은 번호 `0000002`·`0000009`(없는 번호). 결과 = 찍힘 1 · 남는 것 1 · 오는 중 1.

- [ ] **Step 1: e2e에 단계를 먼저 써요** — `step = '11. 2단계 탭의 나쁜 글'`: `seed stage2_demo` → 창 제목에 `확인할 것 1` → [재고 현황]에서 `SM-A175N_128G` 줄의 이동중 칸 `1`을 눌러 `0000001`이 보임 → [이동]에서 확인할 것 줄의 사유가 글자 그대로(`getByText(BAD_TAKE, {exact: true})`), 이동 줄을 눌러 비고가 글자 그대로, [확인했어요](메모 비움) → 열린 것 없음 → [재고조사]에서 조사를 눌러 `남는 것 1`·`0000009` `등록 안 됨` → 이동 보기의 [번호 찾기]로 가서 `0000001`이 `이동중(창동→다산)`이고 [보내기 취소]가 보임. 마지막 `10. 끼워 넣기·CSP·오류` 단계가 이 뒤에 오게 차례를 옮겨요(번호는 그대로).
- [ ] **Step 2: 실패를 봐요** — Run: `node pc/e2e/pc.e2e.cjs` · Expected: 끝 상태 1, `명령 'seed'이 실패했어요`.
- [ ] **Step 3: `testkit.rs`에 `seed stage2_demo`를 만들어요** — `seed pc_demo`처럼 `login_on`/`login`과 `self.http().with_token(..)`으로 부르고, 답이 200이 아니면 `Err("<무엇> <코드>")`. 일 본문은 약속 2-3, 재고조사 본문은 약속 2-7 모양이에요.
- [ ] **Step 4: 통과를 봐요** — Run: `node pc/e2e/pc.e2e.cjs && cargo test --locked --offline && cargo fmt --check` · Expected: e2e 끝 상태 0, 전체 통과.
- [ ] **Step 5: 커밋** — 제목 `test(pc): 끝에서 끝 시험에 2단계 탭`

## 끝낸 뒤 (계획 밖, 실행하는 세션이 해요)
- 전체 시험: 서버 `cargo test --locked --offline`, PC `node --test pc/test/logic.test.mjs`, e2e `node pc/e2e/pc.e2e.cjs`, 출퇴근 `cd attendance && node --test test/*.test.js`, 앱 정적 `cd inventory/app && node --test ui-test/static.test.mjs`, 클라이언트 `cd inventory && cargo test --locked --offline -p goodphone-client`, `cargo fmt --check`(server).
- 새 눈 검토(가장 좋은 모델, 읽기 전용) 한 번 → 중요한 것만 한 번에 고치기(고칠 때마다 실패하는 시험 먼저).
- `ccr-880a1e86-rwmdpf`에 올리고 PR #2 CI를 봐요. 화면 사진은 지어낸 값으로만 찍어 사장님께 보여 드려요(저장소에는 넣지 않아요).
