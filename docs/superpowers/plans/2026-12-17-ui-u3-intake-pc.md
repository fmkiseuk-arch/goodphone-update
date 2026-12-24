# 화면 다듬기 U3: 개통실 입고 PC Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 개통실이 PC에서 입고 묶음을 빠르고 틀림없이 확인하게 해요. 붙는 작업 줄, 모델별 입고가, 입고가 칸 키보드, [표 복사], 폰클 넣음 표시, 지난 입고가, [이름 바꾸기], [다음 묶음], 최근 확인 거르기, 원가 대기 묶음 합치기, 표에서 그 줄만 저장하기를 넣어요.

**Architecture:** 서버는 설계 5-7의 U3 줄만 더해요.
- 묶음 줄에 `pk_done_at`·`pk_done_by`·`mine`을 더하고, 폰클 넣음 주소 하나를 둬요.
- 최근 확인에 거르기와 합계를 더해요.
- 묶음 보기에 `last_costs`를 더하고, 모델 찾기는 낱말마다 맞춰요.

화면 규칙(요약·무리·복사 글·날짜·합치기)은 새 순수 파일 `pc/intake-extra.js`에 두고 노드로 시험해요. 화면 파일은 그 규칙으로 그려요. 지금 칸 id(`#u{id}-cost`·`#b-…`·`#cost-g{i}`)와 e2e가 기대는 모양은 그대로 둬요.

**Tech Stack:**
- PC 화면: ES 모듈, `dom.js`의 `h`, style.css 반
- 노드 `node:test`, Playwright e2e
- Rust(axum·rusqlite) 서버 시험

**Spec:** [`docs/superpowers/specs/2026-12-17-ui-redesign-design.md`](../specs/2026-12-17-ui-redesign-design.md)(아래 '설계')
- 쓰는 절: 5-0, 5-4, 5-7(U3 줄), 6(입고·PC 표), 7(8번)
- 사장님 답 **[사장님 2026-12-17]**
  - 방법 1이에요. 입고 [확인]은 개통실이 PC에서 해요.
  - 대리점에서 폰이 오면 매장이 먼저 앱으로 맞춰 보고, 그다음 개통실이 맞춰 봐요.
  - 폰을 두는 곳은 매장뿐이에요.

## Global Constraints

- **PC 보안 규칙 그대로(`t31_pc_files`)**
  - 쓰지 않아요: `innerHTML`·`outerHTML`·`insertAdjacentHTML`·`document.write`·`eval(`·`new Function`·`javascript:`·`http://`·`https://`·`<style`·`style=`·`srcdoc`·`setAttribute('on`
  - 새 `pc/` 파일은 `src/pc/files.rs`의 `FILES`에 `pc_file!`로 넣어요.
- **화면 모양**
  - 색은 설계 5-0 변수로만 써요. '고친 칸'은 `--warn-line`·`--warn-bg`예요.
  - `#app` 안에 `<b>` 요소를 쓰지 않아요.
  - 네이티브 `append`에 `null`을 넘기지 않아요.
  - `h()`는 `PLAIN_ATTRS`에 있는 속성만 받아요.
  - 주소는 `#…`·`/pc/…`만 써요.
- **서버**
  - 바꾸는 주소는 설계 5-7의 U3 줄(모델 찾기·폰클 넣음·지난 입고가·최근 확인 거르기·내 묶음)뿐이에요.
  - 기록은 지우지 않아요(새 kind `pk_done`은 `APP_KINDS`에 넣지 않아요).
  - 14일 상수 `RECENT_MS`는 다른 곳도 쓰니 바꾸지 않아요.
- **e2e 걸림돌**
  - 새 상자는 단말 번호가 든 `<tr>`를 만들지 않아요(6·8-1·11-1단계가 `locator('tr', {hasText})`를 써요).
  - 이름이 정확히 '확인'인 단추는 화면에 하나뿐이에요(8단계).
  - `ul.blocked`도 하나뿐이에요(5단계).
  - 사유 단추 글은 '확인'이 아니에요.
- **시험 명령(`inventory/server`에서)**
  - 노드: `node --test pc/test/*.test.mjs`
  - 서버 하나: `CARGO_INCREMENTAL=0 cargo test --locked --offline --test <이름>`
  - e2e: `CARGO_INCREMENTAL=0 timeout 1500 node pc/e2e/pc.e2e.cjs` → 끝에 `PC E2E 통과`(늘 백그라운드로 돌려요)
  - 전체: `CARGO_INCREMENTAL=0 GP_REQUIRE_NODE=1 cargo test --locked --offline --no-fail-fast`
- **커밋**
  - Task마다 하나, 한국어 제목이에요.
  - 본문에 `Tests:` 줄, 화면을 바꾼 Task는 `e2e:` 줄, 세션 꼬리말을 넣어요.
  - `git add`는 그 Task의 파일만 해요.
  - 시험이 도는 동안 같은 나무를 고치거나 커밋하지 않아요.

## Review Focus

1. **두 PC가 같은 묶음을 봐요.** 한쪽이 입고가를 넣은 뒤 다른 쪽이 모델별 [넣기]를 눌러도 빈 칸만 채워요. 서버 `skipped`를 받으면 '건너뜀 n대'를 보여요(Task 6 e2e는 한 칸을 먼저 채운 뒤 [넣기]해서 `건너뜀`이 없고 남은 칸만 바뀌는 것을 봐요).
2. **30초 새로 고침.** [최근 확인]에서 고른 날짜·거래처·폰클 거르기가 그대로예요(Task 8 e2e는 시계 단 페이지에서 `REFRESH_MS`를 돌려 봐요).
3. **이름 없는 폰, 출고가 없는 모델, 거래처 없는 묶음**
   - 모델별 상자에서 이름 없는 폰은 빠져요.
   - [출고가로]는 숨어요.
   - '확인하면 ○원' 안내는 나오지 않아요.
   - 요약은 '이름 없음 n대'로 세요(Task 4 노드 시험).
4. **날짜 경계.** 한국 자정 직전·직후의 확인, 92일 경계, `from`>`to`예요(Task 2 서버 시험).
5. **고친 줄을 둔 채 표를 다시 읽어요.** 모델 표에서 [찾기]·붙여넣기 [넣기]가 먼저 물어요. '아니요'면 고친 값이 남아요(Task 10 e2e).

---

## 파일

| 파일 | 할 일 |
|---|---|
| `src/db/schema_v4.sql` | `batches`에 `pk_done_at`·`pk_done_by`, 색인 `batches_supplier` |
| `src/events.rs` | `PK_DONE` |
| `src/limits.rs` | `RECENT_MAX_DAYS = 92` |
| `src/clock.rs` | `kst_day_start_ms(date)` |
| `src/pc/view.rs` | 줄에 `pk_done_at`·`pk_done_by`·`mine`, `list` 거르기·합계, 묶음 보기 `last_costs` |
| `src/pc/batches.rs` · `src/pc/mod.rs` | `list` 인자, `pk_done` 주소 |
| `src/pc/models.rs` | 낱말마다 찾기(+용량) |
| `tests/t22_pc_batches.rs` · `t26_pc_models.rs` · `t32_pc_registry.rs` | 서버 시험 |
| `pc/intake-extra.js` (새) · `pc/test/intake-extra.test.mjs` (새) | 화면 규칙 |
| `pc/logic.js` · `pc/test/logic.test.mjs` | `eventText`의 `pk_done` |
| `pc/dom.js` | `askText` 고르기 단추, `rowDirty`·`dirtyNote`, `PLAIN_ATTRS`에 `min`·`max` |
| `pc/view-batch.js` · `pc/view-naming.js` · `pc/view-list.js` · `pc/view-cost.js` · `pc/view-models.js` · `pc/view-suppliers.js` · `pc/view-settings.js` | 화면 |
| `pc/style.css` | 붙는 작업 줄, 모델별 상자, 고친 칸, 거르기 줄 |
| `pc/e2e/pc.e2e.cjs` | 5~9단계 고치기와 새 확인 |
| `docs/…/2026-12-04-inventory-stage1-contracts.md` | 2-7 표 줄, 2-9 모양 |
| `docs/…/2026-12-17-ui-redesign-design.md` | 7절에 사장님 답 두 줄 |

## 정한 것 **[이 계획이 정함]**

**폰클 넣음**
- 주소: `POST /pc/api/batches/{batch_id}/pk-done {done: bool}`, `OfficeWrite`
- 보는 차례: 없는 묶음 404 → `state`가 `confirmed`가 아니면 409 `bad_state` → `done`이 불이 아니면 400 `field:"done"`
- 지금과 같으면 바꾸지 않고 기록도 남기지 않아요.
- 넣을 때: `pk_done_at = now`, `pk_done_by =` 확인한 사람 글과 같은 `display`
- 지울 때: 둘 다 `NULL`
- 기록: 묶음 기록 `pk_done`, `data {done}`
- 답: 묶음 보기(2-9)

**내 묶음**
- `mine = viewer.role == Office && b.reg_name == viewer.name`이에요. `own_batch` 막음과 같은 규칙이에요.
- 모든 줄(목록·묶음 보기)에 들어가요.

**최근 확인 거르기** (`state=confirmed`일 때만 읽어요)
- `from`·`to`: 한국 날짜 `YYYY-MM-DD`이고 둘 다 있거나 둘 다 없어요.
  - 하나만 있으면 없는 쪽 `field`로 400이에요.
  - 모양이 틀리면 그 칸 400이에요.
  - `to < from`이면 `to` 400이에요.
  - `from`이 서버 오늘(`kst_date(now)`)보다 92일 넘게 앞이면 `from` 400이에요.
  - 범위: `confirmed_at >= kst_day_start_ms(from)` `AND` `< kst_day_start_ms(to) + DAY_MS`
- 날짜가 없으면 지금처럼 14일(`> now − RECENT_MS`)이에요.
- `supplier_id`: 정수가 아니면 400이에요.
- `pk`: `todo`만 받아요(`pk_done_at IS NULL`). 다른 값은 400이에요.
- 답에 `totals {batch_count, unit_count, cost_sum, cost_wait}`이 더해져요.
  - 센 대상: 고른 묶음의 `deleted = 0 AND state <> 'rejected'` 폰
  - `cost_sum`: 그 폰들의 `SUM(cost)`(없으면 0)
  - `cost_wait`: 그 폰들 중 `cost IS NULL`인 수
  - `pending`·`rejected`에는 `totals`가 없어요.

**지난 입고가**
- 묶음 보기 `last_costs: [{model_name_id, cost, at}]`
- 그 묶음 폰들의 모델명(`model_name_id`, 색상과 상관없이)마다 하나씩, `model_name_id` 차례예요.
- 같은 거래처의 다른 묶음에서 찾아요. 조건: `u.cost IS NOT NULL AND u.confirmed_at IS NOT NULL AND u.test = 0 AND u.deleted = 0 AND u.state <> 'rejected'`
- 그중 `u.confirmed_at`이 가장 늦은 폰이에요(같으면 큰 `unit_id`). `at = u.confirmed_at`
- 거래처가 없거나 찾은 것이 없으면 그 모델명은 빠져요.

**모델 찾기**
- `q`를 `split_whitespace`로 나눠요. 앞 8낱말까지만 써요.
- 낱말마다 모델명·펫네임·용량·(어느) 색상 중 하나에 들어 있어야 해요(LIKE, `like_escape` 그대로). 낱말이 모두 맞아야 해요.

**화면**
- **붙는 작업 줄 `div.batch-bar`**
  - 늘 위에 붙어요: `position: sticky; top: 0; z-index: 4`, 흰 바탕, 아래 선.
  - 담는 것:
    - [확인]·[반려]·[다음 묶음]
    - `p.bar-sum`: `span.bar-models` · `span.bar-carriers` · `span.bar-cost`
    - `ul.blocked`
  - 아래 `div.batch-actions`에 남는 것: [번호 복사]·[표 복사]·[목록으로], 복사 칸, 통신사 한꺼번에, 폰클 줄, 관리자 되돌리기
- **요약 글**
  - 모델: `${modelText} ${n}대`를 ` · `로 이어요. 모델 없는 폰은 `이름 없음 ${n}대`예요.
  - 통신사: `${carrierText} ${n}대`
  - 입고가: `빈 입고가 ${empty}` · (auto>0이면) `확인하면 출고가 ${auto}` · `합계 ${fmtWon(sum)}`
- **입고가 칸**
  - Enter·↓는 다음 줄, ↑는 윗줄 칸으로 가요(`table.units input.money`만, `preventDefault`). 끝에서는 그대로예요.
  - 빈 칸에 안내가 없으면 `need` 반('고친 칸' 색)이에요.
  - 안내: `pending` + 빈 칸 + 거래처 `release_price` + 출고가 있음이면 placeholder `확인하면 ${fmtWon(출고가)}`, `stock` 빈 칸이면 `원가 대기`.
- **모델별 입고가 `section.model-costs`**
  - 머리 `모델별 입고가`. 반려 묶음이나 모델 붙은 살아 있는 폰이 없으면 숨어요.
  - 무리 줄 `div.mc-row`마다 담는 것:
    - 글 `${modelText} · ${n}대 · 빈 ${m}`
    - `input#mc-{i}.money`
    - [출고가로](출고가 있을 때)
    - `span.mc-last` `지난번 ${fmtWon} (${M월 D일})` + [같게](있을 때)
    - [넣기]·[번호 복사]
  - [넣기]는 그 무리의 빈 칸 폰만 `/cost-wait/apply`로 보내요. 빈 칸이 없으면 '빈 입고가가 없어요'예요.
  - 답 글: `${updated}대에 넣었어요` + (skipped) ` · 건너뜀 ${n}대`. 그 뒤 묶음을 다시 그리고 다음 무리 칸에 초점을 줘요.
- **[표 복사]**
  - 살아 있는 폰(`pending`·`stock`) 줄마다 `번호⇥모델명⇥색상⇥통신사⇥입고가(숫자만, 없으면 빈칸)⇥결제(없으면 빈칸)`, `\n`으로 이어요. 머리 줄은 없어요.
  - 통신사는 `carrierText`예요(`unknown` → '모름').
- **폰클 줄** (`confirmed`만)
  - 안 넣었으면 [폰클에 넣었어요]를 보여요.
  - 넣었으면 `span.pk-done` `폰클 넣음 · ${by} · ${fmtKst(at)}` + [표시 지우기](`askYes('폰클 넣음 표시를 지울까요?')`)를 보여요.
- **[다음 묶음]**
  - 그릴 때마다 `GET /batches?state=pending`을 읽어요(그리기를 막지 않아요).
  - `mine`이 아니고 지금 묶음이 아닌 첫 줄이 있으면 작업 줄에 단추를 보여요.
  - [확인]한 뒤 그 단추가 있으면 초점을 줘요.
- **통신사 한꺼번에의 처음 값**: 거래처 `default_carrier`가 목록에 있으면 그것, 아니면 목록 첫 값이에요.
- **사유 단추** `askText(title, {choices})`
  - `div.ask-choices`의 `button.chip`이에요. 누르면 칸을 그 글로 채우고(보내지 않아요) 칸에 초점을 줘요.
  - `REASONS.remove`: `['중복으로 찍음', '다른 묶음 폰', '불량으로 돌려보냄', '수량 착오']`
  - `REASONS.reject`: `['명세서와 다름', '다른 매장 폰', '중복 등록', '잘못 등록']`
  - `REASONS.place`: `['다른 매장으로 감', '매장을 잘못 고름']`
- **이름 붙이기·바꾸기**
  - `openNaming(unit, onDone, opts)`, `opts.rename`이면 제목이 `이름 바꾸기 · ${number}`예요.
  - [이름 바꾸기]는 모델이 붙은 살아 있는 폰에 보여요.
  - 칸의 처음 글: `app_model.model` → (바꾸기면) `model.model_name` → ''
  - 처음 글이 있으면 열자마자 찾아요. `gen` 번호로 늦게 온 찾기 답은 버려요.
  - 새로 만들기에 `naming-new-price`(출고가)가 있어요.
    - 붙인 뒤 `onDone({price})`가 묶음을 다시 읽어요.
    - 붙은 모델의 `release_price`가 `null`이면 `PATCH /model-names/{id} {release_price}` 후 `출고가 ${fmtWon}을 넣었어요`예요.
    - 이미 값이 있고 다르면 `이 모델은 출고가가 이미 ${fmtWon}이에요. 모델 표에서 고쳐 주세요`예요.
- **목록**
  - 첫 칸이 `a.row-link[href="#batch/…"]`(매장 이름)예요. 줄의 `tr.click` 누르기는 그대로이고, 링크를 누른 것은 줄 처리에서 건너뛰어요.
  - `mine`이면 등록한 사람 칸에 `span.tag` `내 묶음`을 붙여요.
  - [최근 확인]
    - 거르기 줄 `div.list-filter`
      - 날짜 단추 `button.chip`: `최근 2주`(기본)·`오늘`·`어제`·`이번 주`·`직접`
      - `직접`이면 `#lf-from`·`#lf-to`(type=date, `min`=오늘−92일, `max`=오늘) + [보기]
      - `#lf-supplier`(모든 거래처 + 거래처 목록)
      - `#lf-pk` `폰클 안 넣음만`
    - 합계 `p.list-total`: `${batch_count}묶음 · ${unit_count}대 · 입고가 합계 ${fmtWon(cost_sum)}` + (cost_wait>0) ` · 원가 대기 ${n}대`
    - '폰클' 칸: `넣음`/`안 넣음`
    - 고른 값은 모듈 안 변수에 둬요(30초 새로 고침이 그대로 써요).
    - 비었을 때(거르기 있음): `고른 조건에 맞는 묶음이 없어요`
- **원가 대기**
  - 서버 무리를 `거래처·입고일·모델`로 합쳐요. 열쇠: `supplier_id|in_date|model_id`, 없으면 `-`. 처음 나온 차례예요.
  - 머리 다음 줄 `p.cost-meta`: `출고가 ${fmtWon}`(있을 때) + 묶음 링크 `a[href="#batch/…"]` `묶음 1`…
    - 링크는 5개까지예요. 넘으면 `외 ${n}묶음`을 붙여요.
  - [출고가로]는 칸만 채워요.
  - [넣기]가 되면 그 무리만 빼요. `h2` 숫자를 줄이고 다음 무리 칸에 초점을 줘요(다시 그리지 않아요).
- **표에서 그 줄만 저장**(모델 표·거래처·설정 ④ 위치)
  - 저장 답(그 줄)으로 그 `tr`만 바꿔요.
  - 저장한 값과 다른 칸은 `changed` 반, 그 줄은 `tr.dirty`예요.
  - 표 위 `p.dirty-note`에 `저장 안 한 줄 ${n}개`를 보여요(0이면 빈 글, `:empty` 숨김).
  - 모델 표
    - [찾기]·붙여넣기 [넣기]는 고친 줄이 있으면 먼저 `저장 안 한 줄 ${n}개의 고친 값이 사라져요. 계속할까요?`를 물어요.
    - [색상 더하기] 뒤에는 `/models?q=<모델명>`으로 그 줄만 다시 읽어요.
    - `#models-noprice` `출고가 없는 것만`: 저장된 출고가가 있는 줄에 `gone` 반을 줘요(다시 그리지 않아요).
    - 붙여넣기 [넣기] 뒤에는 `GET /cost-wait`·`GET /suppliers`로 채울 대수를 세요.
      - 대상: 모델 있음, 출고가 있음, 거래처 `release_price`인 무리의 폰
      - 있으면 `원가 대기 ${n}대를 출고가로 채울까요?`를 묻고, 모델명마다 `fill-cost`를 해요.
      - 끝나면 `${합}대에 넣었어요`예요.
- **지난 입고가 자리**: 설계 5-4의 9번 '입고가 칸 옆'은 모델별 입고가 상자의 칸 옆이에요. 한 줄마다 보이면 30대 묶음에서 같은 글이 30번 나와서예요.
- **위치**: 사장님 답대로 모두 매장이라 [오늘] 재고조사 카드는 지금처럼 쓰는 위치 모두를 봐요(바꾸지 않아요).

---

### Task 1: 서버 — 폰클 넣음 · 내 묶음

**Files:** Modify `src/db/schema_v4.sql`, `src/events.rs`, `src/pc/view.rs`, `src/pc/batches.rs`, `src/pc/mod.rs`, `tests/t22_pc_batches.rs`, `tests/t32_pc_registry.rs`, 약속 문서 2-7·2-9, 설계 7절

**Interfaces — Produces:**
- 줄 키 셋이 20개예요: `ROW_KEYS` + `pk_done_at`, `pk_done_by`, `mine`.
- `POST /pc/api/batches/{batch_id}/pk-done` → 묶음 보기
- `events::PK_DONE = "pk_done"`
- `row_of(r, viewer: &PcSession)`, `list(conn, state, now_ms, viewer)`, `batch_row(conn, batch_id, viewer)`(Task 2가 `list`에 `&ListFilter`를 더해요)

- [ ] **Step 1: 실패하는 시험**
  - t22 `ROW_KEYS`에 세 키를 더해요.
  - t22 새 `pk_done_mark_and_mine`
    - `ts.app_batch("박시험","735190",…)`: 개통실 목록 줄 `mine == true`, 관리자 목록 줄 `false`, 김시험 묶음은 `false`예요.
    - 대기 묶음 `pk-done {done:true}` → 409 `bad_state`
    - 확인(arrows) 뒤 `{done:true}` → 200
      - `pk_done_by == "사무실(왕) 박시험"`, `pk_done_at == now`
      - 기록 `kind == "pk_done"`, `data == {"done":true}`
    - 같은 요청 다시 → 기록 수가 그대로예요.
    - `{done:false}` → 둘 다 `null`, 기록 하나 더
    - `{done:"x"}` → 400 `field:"done"`
    - 없는 묶음 → 404
  - t32: `ROUTES` 72에 `"POST /batches/{batch_id}/pk-done"`, `checked == 2 * 30`
- [ ] **Step 2: 실패를 봐요**
  - `cargo test --test t22_pc_batches --test t32_pc_registry`(키·주소 없음)
- [ ] **Step 3: 만들어요**
  - v4 SQL
    - `ALTER TABLE batches ADD COLUMN pk_done_at INTEGER;`
    - `ALTER TABLE batches ADD COLUMN pk_done_by TEXT;`
    - `CREATE INDEX batches_supplier ON batches(supplier_id, confirmed_at);`
  - `ROW_SELECT`에 `b.reg_name, b.pk_done_at, b.pk_done_by`(33~35)를 더해요.
  - 처리기는 `reject` 모양을 따라 `record(tx, PK_DONE, &actor, Some(&batch_id), None, None, None, &json!({"done": done}), now)`를 불러요.
  - 약속 문서
    - 2-7 표에 줄을 더해요.
    - 2-9 목록 한 줄 예에 `"pk_done_at":null,"pk_done_by":null,"mine":false`를 더해요.
  - 설계 7절 끝에 두 줄을 더해요.
    - `11. [사장님 2026-12-17] 입고 [확인]은 개통실이 PC에서 해요(매장이 먼저 앱으로 맞춰 보고 개통실이 다음).`
    - `12. [사장님 2026-12-17] 폰을 두는 곳은 매장뿐이에요. [오늘] 재고조사 카드는 쓰는 위치 모두를 봐요.`
- [ ] **Step 4: 통과를 봐요**
  - t22·t23·t32·t03·t58·t30
- [ ] **Step 5: 커밋**
  - 제목: `화면 U3 서버: 묶음 '폰클 넣음' 표시와 내 묶음 표시`

### Task 2: 서버 — 최근 확인 거르기 · 합계

**Files:** Modify `src/limits.rs`, `src/clock.rs`, `src/pc/view.rs`, `src/pc/batches.rs`, `tests/t22_pc_batches.rs`, 약속 문서 2-7

**Interfaces — Produces:**
- `clock::kst_day_start_ms(date: &str) -> Option<i64>`
- `limits::RECENT_MAX_DAYS: i64 = 92`
- `view::ListFilter { from_ms: Option<(i64, i64)>, supplier_id: Option<i64>, pk_todo: bool }`
- `confirmed` 답에 `totals`

- [ ] **Step 1: 실패하는 시험**
  - `clock.rs` `mod tests`
    - `kst_day_start_ms("2026-12-04") == Some(utc 2026-12-03T15:00Z ms)`
    - `"2026-02-30"`·`"x"` → `None`
    - `kst_date(kst_day_start_ms(d).unwrap()) == d`
  - t22 새 `confirmed_filters_and_totals`
    - 두 거래처(`seed::supplier`)와 묶음 셋을 둬요. A를 거래처1로 지금 확인하고, 시계 +1일에 B를 거래처2로, +1일에 C를 거래처1로 확인해요.
    - 입고가를 넣어요: A는 300000·null, B는 200000, C는 100000.
    - 맞는 것
      - 거르기 없음 → 3줄
      - 날짜 하루(B의 날) → B만
      - `supplier_id`=거래처1 → C·A
      - `pk=todo`(A만 넣음) → C·B
      - `totals`(거르기 없음) == `{batch_count:3, unit_count:4, cost_sum:600000, cost_wait:1}`
    - 한국 자정 경계: 확인 시각이 `kst_day_start_ms(d)-1`인 묶음은 `from=to=d`에 없고 그 전날에 있어요.
    - 400
      - `from`만 → `field:"to"`
      - `to`만 → `from`
      - `from=2026-13-01` → `from`
      - `to<from` → `to`
      - 서버 오늘−93일 → `from`(−92일은 200)
      - `supplier_id=a` → `supplier_id`
      - `pk=done` → `pk`
    - `state=pending` 답에 `totals`가 없어요.
  - 그대로 통과해야 하는 시험: `recent_tabs_are_14_days`
- [ ] **Step 2: 실패를 봐요**
- [ ] **Step 3: 만들어요**
  - `days_from_civil`(Hinnant)을 더해 `kst_day_start_ms`를 만들어요.
  - `batches::list`가 `from`·`to`·`supplier_id`·`pk`를 읽어(`confirmed`일 때만) `ListFilter`를 만들어요.
  - `view::list`는 SQL 조건을 붙이고 `rusqlite::params_from_iter`로 값을 넘겨요.
  - `totals`는 고른 `batch_id`들로 한 번 더 세요.
  - 약속 2-7 `GET batches?state=` 줄에 거르기·`totals`를 적어요.
- [ ] **Step 4: 통과를 봐요**
  - t22·t32
- [ ] **Step 5: 커밋**
  - 제목: `화면 U3 서버: 최근 확인 날짜·거래처·폰클 거르기와 합계`

### Task 3: 서버 — 지난 입고가 · 모델 찾기 낱말마다

**Files:** Modify `src/pc/view.rs`, `src/pc/models.rs`, `tests/t22_pc_batches.rs`, `tests/t26_pc_models.rs`, 약속 문서 2-7·2-9

**Interfaces — Produces:**
- 묶음 보기 `last_costs: [{model_name_id, cost, at}]`(`VIEW_EXTRA` 11)
- `GET models?q=`: 낱말마다(모두 맞아야), 용량도 봐요.

- [ ] **Step 1: 실패하는 시험**
  - t22 `VIEW_EXTRA`에 `last_costs`를 더해요.
  - t22 새 `last_costs_per_model_name`
    - 거래처 S의 모델명 N(색상 둘)을 둬요. 묶음 A를 확인하고 입고가 300000을 넣어요.
    - 시계 +1시간에 묶음 B(다른 색상)를 확인하고 310000을 넣어요.
    - 다른 거래처 묶음 D는 확인하고 999000을 넣어요.
    - 대기 묶음 C(S, N)의 보기 → `last_costs == [{"model_name_id":N, "cost":310000, "at":B 폰 confirmed_at}]`
    - B 폰을 반려로 빼면 300000이에요.
    - 거래처 없는 대기 묶음 → `[]`
  - t26 새 `model_search_words`
    - `갤럭시 블랙` → `SM-A175N_128G`
    - `a17 128` → `SM-A175N_128G`
    - `갤럭시 화이트` → `[]`
    - `uip17  화이트` → `UIP17-256-NP`
    - 그대로 통과해야 하는 시험: `model_table_search`
- [ ] **Step 2: 실패를 봐요**
- [ ] **Step 3: 만들어요**
  - `last_costs`는 그 묶음 폰들의 서로 다른 `model_name_id`마다 질의 하나예요(Global의 조건 그대로).
  - `search`는 낱말 수만큼 `AND (…)` 묶음을 만들어요. 값은 `params_from_iter`로 넘겨요.
  - 약속 문서 2-7 `GET models?q=` 줄('빈칸으로 나눈 낱말 모두')과 2-9 묶음 보기 예에 `last_costs`를 적어요.
- [ ] **Step 4: 통과를 봐요**
  - t22·t25·t26
- [ ] **Step 5: 커밋**
  - 제목: `화면 U3 서버: 묶음 보기에 지난 입고가 · 모델 찾기는 낱말마다`

### Task 4: 화면 규칙 intake-extra.js · 사유 단추 · 고친 줄 도우미

**Files:** Create `pc/intake-extra.js`, `pc/test/intake-extra.test.mjs`. Modify `pc/logic.js`, `pc/test/logic.test.mjs`, `pc/dom.js`, `src/pc/files.rs`

**Interfaces — Produces** (`intake-extra.js`, 모두 `export`, 받은 값은 고치지 않아요):
- `REASONS: {remove: string[], reject: string[], place: string[]}`(위 '정한 것' 글 그대로)
- `costHint(u, rule) -> string`: `'확인하면 319,000원'` · `'원가 대기'` · `''`
- `batchSummary(units, rule) -> {models: [{label, n}], carriers: [{label, n}], empty, auto, sum}`
- `summaryText(s) -> {models: string, carriers: string, cost: string}`
- `modelGroups(units) -> [{model, units, empty: number[]}]`(살아 있고 모델 있는 폰, `model_id`마다, 처음 나온 차례)
- `lastCostOf(lastCosts, model) -> {cost, at} | null`
- `copyTable(units) -> string`
- `bulkCarrier(supplier, carriers) -> string`
- `nextPending(rows, currentId) -> string | null`
- `pkText(v) -> string`
- `rangeDates(range, nowMs) -> {from, to} | null`
- `minDate(nowMs) -> string`
- `mergeCostGroups(groups) -> [{key, supplier, in_date, model, units, batch_ids}]`
- `logic.eventText`: `pk_done` → `data.done`이면 `폰클에 넣음`, 아니면 `폰클 넣음 표시 지움`
- `dom.js`
  - `askText(title, {choices})`
  - `rowDirty(tr, pairs: Array<[input, () => boolean]>)`: 칸 `input`/`change` 때 `changed`·`dirty`를 맞추고, 거품 이벤트 `gp-dirty`를 보내요.
  - `dirtyNote(box, note)`: `box` 안 `tr.dirty` 수로 `note` 글을 맞춰요.
  - `PLAIN_ATTRS`에 `min`·`max`를 더해요.

- [ ] **Step 1: 실패하는 시험** (`intake-extra.test.mjs`, 단말·모델은 지어낸 값)
  - `costHint`
    - 대기 빈 칸 + `release_price` + 출고가 319000 → `확인하면 319,000원`
    - 같은데 `cost_wait` → `''`
    - 모델 없음 → `''`
    - `stock` 빈 칸 → `원가 대기`
    - 값 있음 → `''`
  - `batchSummary`
    - 모델 둘(하나는 2대)·이름 없음 1·반려 1(세지 않음), 통신사 SKT 2·`unknown` 1
    - 결과: `models == [{label:'M1 · 펫 · 그레이', n:2}, {label:'M2 · 블랙', n:1}, {label:'이름 없음', n:1}]`, `carriers[1].label == '모름'`, `empty`·`auto`·`sum` 맞음
  - `summaryText`: `cost`가 `빈 입고가 1 · 확인하면 출고가 2 · 합계 250,000원`이고, `auto` 0이면 그 조각이 없어요.
  - `modelGroups`: 이름 없는 폰과 반려를 빼요. `empty`는 빈 칸 `unit_id`만이에요.
  - `copyTable`: `'0000001\tSM-X\t그레이\tSKT\t250000\t여신\n0000002\tSM-X\t그레이\t모름\t\t'`(반려·out 줄 없음)
  - `bulkCarrier`: `({default_carrier:'KT'}, ['SKT','KT'])→'KT'`, `null`·목록에 없는 값 → `'SKT'`, 빈 목록 → `''`
  - `nextPending`: `mine` 건너뜀, 지금 묶음 건너뜀, 없으면 `null`
  - `rangeDates`(한국 날짜, `now` = 2026-12-17 목 10:00 KST)
    - `today` → `2026-12-17`~`2026-12-17`
    - `yesterday` → `12-16`
    - `week` → `2026-12-14`~`2026-12-17`
    - `recent` → `null`
    - 일요일 `now`의 `week`는 그 주 월요일부터예요.
  - `minDate`: 2026-12-17 → `2026-09-16`
  - `mergeCostGroups`: 같은 거래처·입고일·모델의 두 묶음 → 한 무리(`units` 이어짐, `batch_ids` 둘). 모델 `null` 둘도 합쳐져요. 다른 입고일은 따로예요.
  - `lastCostOf`: `model_name_id`로 찾고, 모델 `null`이면 `null`이에요.
  - `pkText`: `{pk_done_at:null}` → `''`
  - logic: `eventText({kind:'pk_done', data:{done:true}}) === '폰클에 넣음'`
- [ ] **Step 2: 실패를 봐요**
  - `node --test pc/test/intake-extra.test.mjs pc/test/logic.test.mjs`
- [ ] **Step 3: 만들어요**
  - 날짜는 `Date.UTC` 계산으로 해요(한국 = UTC+9, 서머타임 없음).
  - `files.rs`에 `pc_file!("intake-extra.js", JS)`를 넣어요.
- [ ] **Step 4: 통과를 봐요**
  - 노드 전체와 t31을 돌려요.
- [ ] **Step 5: 커밋**
  - 제목: `화면 U3: 입고 화면 규칙 파일 · 사유 단추 · 고친 줄 도우미`

### Task 5: 묶음 보기 ① — 붙는 작업 줄 · 입고가 칸 키보드 · 안내 · 통신사 처음 값 · 사유 단추

**Files:** Modify `pc/view-batch.js`, `pc/style.css`, `pc/e2e/pc.e2e.cjs`

**Interfaces — Consumes:**
- Task 4 `batchSummary`·`summaryText`·`costHint`·`bulkCarrier`·`REASONS`·`askText` choices
- 지금 `/suppliers`의 `cost_rule`·`default_carrier`

- [ ] **Step 1: 실패하는 e2e**
  - 5단계
    - `.batch-bar`의 계산된 `position`이 `sticky`예요.
    - 안에 '확인' 단추와 `ul.blocked`가 있어요.
    - `.bar-models`가 `${MODEL_TEXT} 2대`와 `이름 없음 1대`를 담아요.
    - `.bar-carriers`가 `SKT 3대`를 담아요.
    - `.bar-cost`가 `확인하면 출고가 2`를 담아요.
    - 0000001 줄 입고가 칸 placeholder가 `확인하면 319,000원`이에요.
    - 0000002 줄 칸이 `need` 반이에요(이름 없음 → 안내 없음).
  - 6단계: 대화 상자에 `.ask-choices button`이 4개예요. 첫 단추를 누르면 칸이 `중복으로 찍음`이 돼요. 그다음 지금처럼 `fill(BAD_REASON)`해요.
  - 8-1 뒤 새 확인
    - `#u{id1}-cost`에 초점 + Enter → 초점이 `#u{id2}-cost`
    - ↑ → `#u{id1}-cost`
    - 1280×720에서 `scrollTo(0, scrollHeight)` 뒤 '확인' 단추가 창 안에 있어요.
- [ ] **Step 2: 실패를 봐요**
  - e2e가 5단계에서 멈춰요.
- [ ] **Step 3: 만들어요**
  - `drawBar(v)`(=`actionsEl` 자리, `refreshAside`가 다시 그려요)와 `drawActions(v)`(표 아래)로 나눠요.
  - `draw` 차례: 머리 → 작업 줄 → (Task 6 상자) → 표 → 아래 단추 줄 → 기록
  - 입고가 칸
    - `keydown`(Enter·ArrowDown·ArrowUp)을 받아요.
    - `input` 때 `need`를 다시 맞춰요.
    - placeholder는 `costHint`예요.
  - 통신사 일괄 처음 값은 `bulkCarrier`예요.
  - 빼기·반려·위치 `askText`에 `choices: REASONS.*`를 넘겨요.
  - CSS
    - `.batch-bar{position:sticky;top:0;z-index:4;background:#fff;border-bottom:1px solid var(--line);padding:8px 0}`
    - `.bar-sum span+span::before{content:' | '}`
    - `input.money.need{border-color:var(--warn-line);background:var(--warn-bg)}`
    - `.ask-choices{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}`
- [ ] **Step 4: 통과를 봐요**
  - e2e `PC E2E 통과`, 노드
- [ ] **Step 5: 커밋**
  - 제목: `화면 U3: 묶음 보기 붙는 작업 줄 · 입고가 칸 키보드 · '확인하면 ○원' · 통신사 처음 값 · 사유 단추`(`e2e:` 줄)

### Task 6: 묶음 보기 ② — 모델별 입고가 · [표 복사] · 폰클 넣음 · [다음 묶음]

**Files:** Modify `pc/view-batch.js`, `pc/style.css`, `pc/e2e/pc.e2e.cjs`

**Interfaces — Consumes:**
- Task 1 `pk-done`·`mine`
- Task 3 `last_costs`
- Task 4 `modelGroups`·`lastCostOf`·`copyTable`·`nextPending`·`pkText`

- [ ] **Step 1: 실패하는 e2e**
  - 새 7-1 '모델별 입고가'(7단계 이름 붙이기 뒤, 확인 전)
    - `.model-costs .mc-row` 하나가 `${MODEL_TEXT} · 2대 · 빈 2`를 담아요.
    - 0000001 칸에 `290000`을 먼저 넣어요(Tab). 상자가 `빈 1`로 다시 그려질 때까지 기다려요.
    - [출고가로] → `#mc-0` 값이 `319000`
    - `300000`으로 바꿔 [넣기] → 알림 `1대에 넣었어요`(건너뜀 없음)
    - 0000002 칸 값 `300000`, 0000001은 `290000` 그대로
  - 8단계 글은 그대로예요(`원가 대기 0대`).
  - 8-1 뒤
    - [표 복사] → 클립보드 첫 줄이 `0000001\tSM-A175N_128G\t그레이\tSKT\t250000\t`로 시작하고, 줄 수 2예요.
    - [폰클에 넣었어요] → `.pk-done`이 `폰클 넣음 · `로 시작해요.
    - `ul.events`에 `폰클에 넣음`이 있어요.
  - 9-1(긴 목록 페이지, 닫기 전): 첫 줄을 열면 작업 줄에 [다음 묶음]이 보여요. 누르면 주소가 다른 `#batch/…`가 돼요.
- [ ] **Step 2: 실패를 봐요**
- [ ] **Step 3: 만들어요**
  - `drawModelCosts(v)`
    - [넣기]는 `api('POST','/cost-wait/apply',{unit_ids: g.empty, cost})` 후 `reload()`, 그다음 `#mc-{i+1}`에 초점을 줘요.
    - [같게]·[출고가로]는 칸만 채워요.
    - `refreshAside`가 초점이 밖이면 이 상자도 다시 그려요.
  - [표 복사]는 [번호 복사]와 같은 복사·대체 칸을 써요(`copyArea`). 알림 `표 ${n}줄을 복사했어요`예요.
  - 폰클 줄의 두 단추는 `change('POST', `${path}/pk-done`, {done})`를 불러요.
  - `loadNext()`
    - `draw`마다 `/batches?state=pending`를 읽어 `nextId`를 정해요.
    - 작업 줄을 다시 그릴 때 단추를 넣어요(`go('#batch/'+id)`).
    - [확인] 성공 뒤 `focusNext = true`예요.
- [ ] **Step 4: 통과를 봐요**
- [ ] **Step 5: 커밋**
  - 제목: `화면 U3: 모델별 입고가([출고가로]·지난번 [같게]) · [표 복사] · 폰클 넣음 표시 · [다음 묶음]`(`e2e:` 줄)

### Task 7: [이름 붙이기]·[이름 바꾸기]

**Files:** Modify `pc/view-naming.js`, `pc/view-batch.js`, `pc/e2e/pc.e2e.cjs`

**Interfaces — Consumes:**
- Task 3 낱말 찾기
- **Produces:** `openNaming(unit, onDone: ({price}) => void, opts: {rename?: boolean})`

- [ ] **Step 1: 실패하는 e2e**
  - 7단계: 대화 상자를 열자마자 `.naming-results`에 `찾지 못했어요`가 보여요(나쁜 앱 이름으로 자동 찾기). 그다음 지금처럼 `A175` [찾기]를 하면 '고르기'가 하나예요.
  - 7-2 '이름 바꾸기'
    - 0000001 줄 [이름 바꾸기] → `dialog.naming h2`가 `이름 바꾸기 · 0000001`이고, 자동 찾기로 '고르기'가 1개 이상이에요.
    - [닫기]
  - 9-1b(9-1 뒤 첫 페이지, `seed batches`로 넣은 묶음 하나)
    - [이름 붙이기] → 새로 만들기 `SM-T999N`·색상 `블루`·출고가 `500000` → [만들고 붙이기]
    - 알림 `출고가 500,000원을 넣었어요`
    - `fetch('/pc/api/models?q=SM-T999N')`의 `release_price === 500000`
- [ ] **Step 2: 실패를 봐요**
- [ ] **Step 3: 만들어요**
  - `search()`는 `const my = ++gen`이고, 답이 오면 `my !== gen`이면 버려요.
  - 처음 글이 있으면 `search()`를 불러요.
  - 새 출고가 칸 `naming-new-price`는 `parseMoney`로 읽고, NaN이면 메시지 `출고가는 숫자로 넣어 주세요`예요.
  - `view-batch`
    - [이름 바꾸기] 단추(모델 있음 + 살아 있음)
    - `onDone`은 `reload()` 뒤 '정한 것'의 출고가 규칙대로 해요.
- [ ] **Step 4: 통과를 봐요**
- [ ] **Step 5: 커밋**
  - 제목: `화면 U3: [이름 바꾸기] · 이름 붙이기는 열자마자 찾기 · 새 모델 출고가`(`e2e:` 줄)

### Task 8: 목록 — 링크 · 내 묶음 · 최근 확인 거르기 · 합계 · 폰클 칸

**Files:** Modify `pc/view-list.js`, `pc/style.css`, `pc/e2e/pc.e2e.cjs`

**Interfaces — Consumes:**
- Task 1 `mine`·`pk_done_at`
- Task 2 거르기·`totals`
- Task 4 `rangeDates`·`minDate`

- [ ] **Step 1: 실패하는 e2e**
  - 5단계: 목록 줄에 `a.row-link`가 있고, `href`가 `#batch/`로 시작해요.
  - 6-1(8-1·Task 6 폰클 뒤) '최근 확인'
    - `#confirmed`의 줄 하나, '폰클' 칸 `넣음`
    - `p.list-total`이 `1묶음 · 2대 · 입고가 합계 510,000원`
    - `#lf-pk`를 켜면 `고른 조건에 맞는 묶음이 없어요`, 끄면 줄이 돌아와요.
    - `직접` → `#lf-from`·`#lf-to`에 `2026-12-04` → [보기] → 줄 하나
    - `#lf-supplier`를 다른 거래처(`시험거래처`)로 바꾸면 빈 글이에요. 모든 거래처로 돌려요.
  - 9-1(시계 단 긴 목록 페이지, 닫기 전): `#confirmed`에서 `직접`(같은 날짜)을 고르고 `clock.runFor(REFRESH_MS)` → 목록이 새로 그려진 뒤에도 `직접` 단추가 `on`이고 `#lf-from` 값이 그대로예요.
  - 링크 열기: `a.row-link`에 초점 + Enter → `table.units`가 보여요.
- [ ] **Step 2: 실패를 봐요**
- [ ] **Step 3: 만들어요**
  - 모듈 변수 `CONF`
  - `renderList`
    - [최근 확인]이면 `/suppliers`를 같이 읽고 거르기 줄과 합계를 그려요.
    - 질의는 `rangeDates`나 직접 날짜 + `supplier_id` + `pk=todo`예요.
    - 거르기를 바꾸면 `clear(root)` 후 다시 그려요.
    - 400 답이면 `p.error`예요.
  - 줄 `click`은 `e.target.closest('a')`면 건너뛰어요.
  - CSS
    - `.list-filter{display:flex;flex-wrap:wrap;gap:8px;align-items:center}`
    - `.list-total{font-weight:600}`
- [ ] **Step 4: 통과를 봐요**
- [ ] **Step 5: 커밋**
  - 제목: `화면 U3: 목록 줄은 링크 · 내 묶음 표시 · 최근 확인 날짜·거래처·폰클 거르기와 합계`(`e2e:` 줄)

### Task 9: 원가 대기 — 거래처·입고일·모델로 합치기 · 묶음 링크 · [출고가로] · 그 무리만

**Files:** Modify `pc/view-cost.js`, `pc/style.css`, `pc/e2e/pc.e2e.cjs`

**Interfaces — Consumes:** Task 4 `mergeCostGroups`

- [ ] **Step 1: 실패하는 e2e** — 새 9-3 '원가 대기'(긴 목록을 넣은 뒤, 첫 페이지)
  - 기대 수 n: e2e가 `fetch('/pc/api/cost-wait')`에서 거래처·모델이 없는 폰 수를 세요(넣은 60개 중 9-1b가 이름 붙인 하나는 따로 무리예요).
  - 무리 `section.cost-group` 하나가 `거래처 없음 · ` + 입고일 + ` · 모델 없음 · ${n}대`를 담아요.
  - `p.cost-meta a`는 5개이고 `외 `가 있어요.
  - `h2`에 표시(`__gp_old`)를 둔 뒤 `#cost-g0`에 `1000` + [넣기] → 알림 `${n}대에 넣었어요`
    - 그 무리가 없어져요.
    - `h2`는 같은 마디(다시 그리지 않음)이고 숫자가 n만큼 줄어요.
- [ ] **Step 2: 실패를 봐요**
- [ ] **Step 3: 만들어요**
  - `mergeCostGroups(r.groups)`로 그려요.
  - [넣기]가 되면 `section.remove()`, `h2` 글을 고쳐요. 다음 `section.cost-group input`에 초점을 줘요.
  - 실패면 알림만 띄워요.
- [ ] **Step 4: 통과를 봐요**
- [ ] **Step 5: 커밋**
  - 제목: `화면 U3: 원가 대기 무리를 거래처·입고일·모델로 합치기 · 묶음 링크 · [출고가로] · 넣은 무리만 빼기`(`e2e:` 줄)

### Task 10: 모델 표 · 거래처 · 위치 — 그 줄만 저장 · 고친 줄 · 출고가 없는 것만 · 붙여넣기 뒤 채우기

**Files:** Modify `pc/view-models.js`, `pc/view-suppliers.js`, `pc/view-settings.js`, `pc/style.css`, `pc/e2e/pc.e2e.cjs`

**Interfaces — Consumes:** Task 4 `rowDirty`·`dirtyNote`·`askYes`

- [ ] **Step 1: 실패하는 e2e** — 새 9-4 '표에서 그 줄만 저장'(9-1b 뒤, 첫 페이지)
  - 모델 표: 새 모델명 `SM-T998N`(출고가 없음)을 만들어요.
  - `SM-T999N` 줄 펫네임에 `고친펫`을 넣어요(저장 안 함).
    - `p.dirty-note`가 `저장 안 한 줄 1개`이고 그 칸이 `changed` 반이에요.
  - `SM-A175N_128G` 줄 용량을 `128G`로 바꿔 [저장] → `저장했어요`
    - `SM-T999N` 펫네임 칸이 여전히 `고친펫`
    - 알림 줄은 `저장 안 한 줄 1개`
  - [찾기] → 물음 → '아니요' → `고친펫` 그대로
  - `#models-noprice` 켜면 보이는 줄이 `SM-T998N` 하나예요.
  - 거래처: 첫 줄 기본 통신사를 바꾸고(저장 안 함) 둘째 줄 이름을 바꿔 [저장] → 첫 줄 고르기 값이 그대로예요.
  - 붙여넣기: `SM-T998N | | 실버 | 400000` 미리 보기 → [넣기](고친 줄 물음 '예') → 채울 원가 대기가 없으면 묻지 않아요.
    - 9-3에서 다 넣었으니 물음이 없고 알림 `넣었어요`예요.
- [ ] **Step 2: 실패를 봐요**
- [ ] **Step 3: 만들어요**
  - 줄 만들기를 `rowOf(data)`로 빼요.
  - 저장 답 줄로 `tr.replaceWith(rowOf(row))`를 하고, 모델 표는 그 뒤 `offerFill(row)`를 불러요.
  - `rowDirty`로 고친 표시를 하고, 표 위 `p.dirty-note`는 `dirtyNote`로 맞춰요.
  - 위치(설정 ④)와 거래처도 같은 방식이에요(위치 답 `place_row`, 거래처 답 `supplier_row`).
  - `fillOffer()`는 '정한 것' 글 그대로예요.
  - CSS
    - `input.changed, select.changed{border-color:var(--warn-line);background:var(--warn-bg)}`
    - `tr.gone{display:none}`
    - `.dirty-note{color:var(--warn-ink);font-weight:600}`
    - `.dirty-note:empty{display:none}`
- [ ] **Step 4: 통과를 봐요**
- [ ] **Step 5: 커밋**
  - 제목: `화면 U3: 모델 표·거래처·위치는 그 줄만 저장 · 저장 안 한 줄 표시 · 출고가 없는 것만 · 붙여넣기 뒤 원가 대기 채우기`(`e2e:` 줄)

---

## 마무리 점검

- [ ] 전체 시험이 모두 통과해요.
  - `node --test pc/test/*.test.mjs`
  - `node --test ../app/ui-test/*.test.mjs`
  - e2e
  - `cargo test --no-fail-fast`
- [ ] 화면 사진을 찍어 눈으로 봐요(저장소에 넣지 않고 작업 공간에 둬요).
  - 찍을 화면: 묶음 보기(작업 줄·모델별 입고가)와 [최근 확인]·[원가 대기]·[모델 표]를 1280과 390에서 찍어요.
  - 볼 것: 가로 밀림, 겹침, 'null' 글이 없어야 해요.
  - 18-1의 390px 확인이 묶음 보기도 봐요.
- [ ] 성공 기준(설계 6 입고·PC 표)
  - 같은 모델 30대 입고가가 칸 1번 + [넣기] 1번이에요(Task 6).
  - [확인]이 스크롤 없이 늘 보여요(Task 5).
  - [다음 묶음]은 1번이에요(Task 6).
  - 한 줄을 저장해도 다른 줄의 고친 값이 남아요(Task 10).
