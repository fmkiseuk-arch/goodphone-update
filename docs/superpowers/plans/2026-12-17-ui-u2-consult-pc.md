# 화면 다듬기 U2: PC 상담 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** PC [상담]을 견본 모양(입력 카드 넷 + 오른쪽 결과판, 늘 보이는 월 납부 띠)으로 바꾸고, 판매 직원 시뮬레이션에서 나온 고칠 것 1~10(현금가·견적 문구·용량 단추·3사 비교 기기값·목록 키보드·오늘 자료 아님·최근 견적·[담기]·[손님 보기]·직원 '바뀐 것')을 넣어요.

**Architecture:** 새 순수 파일 `consult-extra.js`(같은 바이트 셋, 앱 U4도 씀)에 고르기·용량·최근 견적·담기·손님 보기 글 규칙을 두고 노드로 시험해요. 계산 파일은 `compare3` 줄에 칸 넷을 **더하기만** 하고, 견적 문구의 현금가는 글 도우미(`sales-text.js`)가 계산 파일의 줄을 받아 바꿔요. 화면(`view-consult.js`)은 숨긴 `<select>`를 그대로 두고 누름 단추가 그 값을 바꿔 `change`를 보내요(칸 id·계산 길 그대로). 서버는 `GET sales/changes`의 권한만 직원까지 넓혀요.

**Tech Stack:** PC 화면(ES 모듈, `dom.js`의 `h`, style.css 반, 컨테이너 질의), 노드 `node:test`, Playwright e2e(1.63, `page.clock.setFixedTime`), Rust(axum) 서버 시험.

**Spec:** [`docs/superpowers/specs/2026-12-17-ui-redesign-design.md`](../specs/2026-12-17-ui-redesign-design.md)(아래 '설계') 5-0·5-3(1~10)·5-7(판매 '달라진 것' 줄)·6(상담)·7(1·2·7·10).

## Global Constraints

- PC 보안 규칙 그대로(`t31_pc_files`): `innerHTML`·`outerHTML`·`insertAdjacentHTML`·`document.write`·`eval(`·`new Function`·`javascript:`·`http://`·`https://`·`<style`·`style=`·`srcdoc`·`setAttribute('on` 금지. 새 `pc/` 파일은 `src/pc/files.rs`의 `FILES`에 `pc_file!`로 넣어요.
- 같은 바이트 셋(`sales-calc.js`·`sales-text.js`·`consult-fields.js`·새 `consult-extra.js`)은 `inventory/server/pc/`에서만 고치고 `bash inventory/scripts/sync-sales-calc.sh`로 앱에 맞춰요. 이 셋은 `document`·`window`·`localStorage`·`new Date()`·`Date.now()`를 쓰지 않아요(앱 정적 시험).
- 계산 결과는 그대로예요. 정답 시험(golden)은 사본 정답에 있는 칸만 비교하고, 새 칸은 따로 시험해요(설계 G6).
- 색은 설계 5-0 변수(`--primary` 등)로만. `#app` 안에 `<b>` 요소를 쓰지 않아요(e2e 10단계). 네이티브 `append`에 `null`을 넘기지 않아요(`h()`만 `null`을 건너뛰어요).
- 손님 정보는 저장하지 않아요. 최근 견적은 상담 칸 값(`S`)·단말 이름·월 납부·때만, [담기]는 그 탭(sessionStorage)에만. localStorage·sessionStorage는 늘 `try/catch` 안에서만.
- 시험 명령(`inventory/server`에서)
  - 노드: `node --test pc/test/*.test.mjs` · 앱 정적: `node --test ../app/ui-test/*.test.mjs`
  - 서버 하나: `CARGO_INCREMENTAL=0 cargo test --locked --offline --test <이름>`
  - e2e: `CARGO_INCREMENTAL=0 timeout 1500 node pc/e2e/pc.e2e.cjs` → 끝에 `PC E2E 통과`
  - 전체: `CARGO_INCREMENTAL=0 GP_REQUIRE_NODE=1 cargo test --locked --offline --no-fail-fast`
- 커밋: Task마다 하나, 한국어 제목, 본문에 `Tests:` 줄, 화면을 바꾼 Task는 `e2e:` 줄, 세션 꼬리말. `git add`는 그 Task의 파일만. 시험이 도는 동안 같은 나무를 고치거나 커밋하지 않아요.

## Review Focus

1. **저장소가 막힌 브라우저**(사생활 창·꽉 참): 최근 견적·[담기]·즐겨찾기가 예외 없이 빈 목록으로 돌아가고 상담 계산은 그대로예요. 깨진 JSON·배열 아닌 값도 빈 목록(Task 1 `recentClean`·`cartClean` 시험).
2. **최근 견적의 단말이 오늘 자료에 없음**: 불러오면 화면이 깨지지 않고 "그때 단말이 오늘 자료에 없어요"를 보여요(Task 1 `recentState` 시험 + Task 7 화면 분기).
3. **고르기 칸 항목이 바뀜**(통신사·판매구분을 바꾸면 유형·할부 개월 항목이 바뀜, 칸이 꺼짐): 누름 단추가 같이 바뀌고, 5개를 넘으면 고르기 칸으로 돌아가요(Task 1 `segOk` 시험, Task 5 e2e는 단추를 눌러 `#pay` 값이 바뀌는 것을 봐요).
4. **좁은 화면의 아래 띠가 단말 목록을 가림**: 목록(`.cs-list`)이 띠보다 위에 떠요(z-index), 띠는 견적이 없으면 숨어요(Task 4 e2e 390px).
5. **[손님 보기]를 연 채 새 자료가 들어옴**: 화면을 다시 그리면 보기 판도 같이 빠지고(상담 판 안에 둠), Esc는 보기 판이 열렸을 때만 닫아요(Task 8 e2e).

---

## 파일

| 파일 | 할 일 |
|---|---|
| `inventory/server/pc/consult-extra.js` (새, 같은 바이트) | 카드 차례·접는 묶음, 누름 단추 판단, 용량 단추, 목록 키보드, 기기값 글, 오늘 자료 아님 글, 최근 견적·담기 목록 규칙, 손님 보기 글 |
| `inventory/server/pc/test/consult-extra.test.mjs` (새) | 위 시험 |
| `inventory/server/pc/sales-calc.js` | `compare3` 줄에 `PA`·`PB`·`cashA`·`cashB` 더하기 |
| `inventory/server/pc/sales-text.js` | `estimateCash(lines, Q, mode)` |
| `inventory/server/pc/test/sales-calc.test.mjs` · `sales-text.test.mjs` | 새 칸·현금가 문구 시험, 같은 바이트 목록에 `consult-extra.js` |
| `inventory/scripts/sync-sales-calc.sh` · `inventory/app/ui-test/static.test.mjs` · `.github/workflows/inventory-server.yml` | 같은 바이트 셋에 `consult-extra.js` |
| `inventory/server/src/pc/files.rs` | `pc_file!("consult-extra.js", JS)` |
| `inventory/server/src/sales/api.rs` · `tests/t73_pc_staff.rs` · `tests/t32_pc_registry.rs` | `GET sales/changes`를 `SalesGet`으로 |
| `inventory/server/pc/logic.js` · `test/logic.test.mjs` | `changeCount(lines)` |
| `inventory/server/pc/view-consult.js` | 카드 판·접는 묶음·누름 단추·단말 카드·두 칸·붙는 띠·자세히·현금가·기기값·노란 줄·바뀐 것·불러오기(최근 견적·즐겨찾기)·[담기]·[손님 보기] |
| `inventory/server/pc/style.css` | 위 모양(설계 5-0 부품) |
| `inventory/server/src/testkit.rs` | `seed sales_demo`에 같은 기종 두 용량(SKT) 더하기 |
| `inventory/server/pc/e2e/pc.e2e.cjs` | 13~16단계 고치기와 새 확인 |
| `docs/superpowers/specs/2026-12-16-sales1-consult-design.md` · `2026-12-16-sales1-contracts.md` | 사본과 다른 점 ⑤ · `sales/changes` 권한 |

## 정한 것 **[이 계획이 정함]**

- **카드 차례**(`CARD_ORDER`): 판매 정보 → 단말 → 요금제·혜택·부가 → 단말 대금 → 유선 상품 → 카드 → 결합할인 → 요금제 변경 시 → 부가서비스 변경 → 유선 변경 시. 머리 글(`CARD_TITLE`): '판매 정보'→'개통 정보', '요금제·혜택·부가'→'요금제·부가', '단말 대금'→'할인·결제', 나머지는 묶음 이름 그대로. 번호 동그라미는 보이는 카드 차례로 1부터. `consult-fields.js`의 `GROUPS`는 바꾸지 않아요(앱이 같은 바이트로 써요).
- **접는 묶음**(`FOLD`): 카드 · 결합할인 · 요금제 변경 시 · 부가서비스 변경 · 유선 변경 시. `<details class="cs-fs">`로 그리고, `groupUsed(g, S)`가 거짓→참이 되는 순간(처음 그릴 때 포함)에만 저절로 열어요. 사람이 닫은 것은 다시 열지 않아요.
- **누름 단추**: `SEG_IDS = ['sk','car','wcar','typ','dcT','dcM','pay','mons']`, 항목 2~5개일 때만(`SEG_MAX = 5`). 고르기 칸은 `seg-src` 반(눈에 안 보이지만 1px 남음 — Playwright `selectOption`이 됨, `tabindex=-1`)으로 숨겨요.
- **두 칸 기준**: `.view` 컨테이너 920px 이상(관리자 메뉴 220px가 있는 1200px 화면). 오른쪽 칸 `minmax(360px, 440px)`.
- **붙는 띠**(`.cs-bar`): 넓으면 오른쪽 칸 맨 위에 `sticky; top: 8px`, 좁으면 `.cs-side`가 `display: contents`라 상담 판 안에서 `sticky; bottom: 0`. 띠에 월 납부(유선은 월 요금)·기기값(현금가/할부원금)·[견적 문구 복사]·[담기]·[손님 보기]와 `#csCopied`. [새 상담]·[이어서 …]는 결과판 단추 줄에 그대로. 견적이 없으면 띠는 숨어요.
- **'자세히'**: 지금 정보 칸(`#csInfo`: 사진·요금제·유선·카드)을 결과판 아래 `section.cs-more`(머리 '자세히')로 옮겨요. 색상 단추는 단말 카드로 옮겨요(`.cs-caps`·`.cs-col`).
- **목록 키보드**: ↓·↑는 끝에서 처음으로 돌아요(`listStep`). 고른 줄이 없을 때 Enter는 지금처럼 글 칸 `change`(첫 단말 맞추기).
- **기기값 칸**(3사 비교): 지금 고른 쪽(`S.dc==='공시'`→A, 아니면 B)의 할부원금, 현금(`+S.mon===0`)이면 현금가. 머리 글 '기기값'.
- **오늘 자료 아님**: `String(D.v).slice(0,10) !== todayKst(now)`이면 노란 줄 `오늘 자료가 아니에요 (${asofText(D).line})`. 개통실·관리자는 `/sales/runs`를 읽어 `· ${runSummary(runs, now)}`를 덧붙여요(못 읽으면 안 붙임).
- **바뀐 것**: 모두(직원 포함) `GET /sales/changes`를 읽어 `changeCount(lines) > 0`이면 머리에 `<details class="cs-chg">`, 요약 글은 오늘 자료면 `오늘 바뀐 것 ${n}`, 아니면 `바뀐 것 ${n}`. 줄은 `changeText`로 `${car} ${what} · ${name} ${text}`. 못 읽으면(404·403·끊김) 안 보여요.
- **최근 견적**: localStorage `gp_sales_recent`, 10개, 같은 칸 값이면 맨 위로 옮기기. 남기는 때: [견적 문구 복사]·[담기]·[이어서 …]. 항목 `{ o: 칸 값(S 복사), label: prodLabel, total: 월 납부, at: ms }`.
- **[담기]**: sessionStorage `gp_sales_cart`, 20줄까지(넘으면 "더 담을 수 없어요"), 항목 `{ id, label, total, text }`. [한 번에 복사]는 `text`를 빈 줄 하나로 이어요.
- **불러오기 카드**: 입력 칸 맨 위 `<details class="cs-load">`, 요약 `최근 견적 ${n} · 즐겨찾기 ${m}`, 처음엔 닫힘. 즐겨찾기 칸(`#favName`·`.cs-favs`)은 그 안으로 옮겨요.
- **[손님 보기]**: 상담 판(`.cs-wrap`) 안 `div.cs-show[role=dialog][aria-modal=true]`, 화면 전체·흰 바탕, [닫기]에 초점. Esc·[닫기]로 닫고 단추로 초점을 돌려요.

---

### Task 1: consult-extra.js 순수 규칙 + 같은 바이트 셋에 넣기

**Files:**
- Create: `inventory/server/pc/consult-extra.js`, `inventory/server/pc/test/consult-extra.test.mjs`
- Modify: `inventory/scripts/sync-sales-calc.sh`, `inventory/app/ui-test/static.test.mjs`(SHARED), `inventory/server/pc/test/sales-calc.test.mjs`('app copy is byte-equal' 목록), `.github/workflows/inventory-server.yml`(paths), `inventory/server/src/pc/files.rs`
- Copy: `inventory/app/ui/inv/consult-extra.js`(스크립트로)

**Interfaces — Produces** (모두 `export`, 받은 값은 고치지 않아요):
- `CARD_ORDER: string[]`, `CARD_TITLE: Record<string,string>`, `FOLD: string[]`, `groupUsed(g: string, S) -> boolean`
- `SEG_IDS: string[]`, `SEG_MAX = 5`, `segOk(id: string, opts: Array<[v,t]>) -> boolean`
- `capBytes(cap: string) -> number`(GB 수, TB×1024, 모르면 `Infinity`), `capSiblings(list: Dev[], dev: Dev) -> Array<{code, cap, on: boolean}>`
- `listStep(i: number, n: number, key: string) -> number`
- `payShow(x: {P, cash}, n: number) -> {k: '현금가'|'할부원금', v: number}`, `cmpDevice(row, S) -> {k, v}`
- `staleText(D, nowMs: number) -> string`
- `snapOf(S) -> object`, `recentClean(v) -> Item[]`, `recentPut(list, item, max = 10) -> Item[]`, `recentDiff(saved: number, now: number) -> string`, `recentState(D, o) -> S`
- `cartClean(v) -> Line[]`, `cartAdd(list, line, max = 20) -> Line[] | null`(꽉 차면 `null`), `cartDrop(list, id) -> Line[]`, `cartTotal(list) -> number`, `cartText(list) -> string`
- `showView(S, Q) -> {title: string, sub: string, label: string, big: number, lines: string[]}`

- [ ] **Step 1: 실패하는 시험을 써요** (`pc/test/consult-extra.test.mjs`, 자료는 `sales-fixture.json` + `calc.prepare`)
  - 카드: `CARD_ORDER`는 `GROUPS`와 같은 것들(차례만 다름), `CARD_TITLE['단말 대금'] === '할인·결제'`. `groupUsed('카드', {card:'없음'}) === false`, `{card:'제휴카드'}`→참; `'요금제 변경 시'`는 `chPlan`; `'부가서비스 변경'`은 `chOff.length>0`; `'유선 변경 시'`는 `chInet`·`chTv`·`chTv2`·`chComb` 중 `'-'`·`null`이 아닌 값 또는 `chWx`; `'결합할인'`은 `csComb`; FOLD 밖 묶음은 늘 참.
  - `segOk('pay', [['현금','현금'],['할부','할부']])` 참, `segOk('mons', 6개)` 거짓, `segOk('plan', 2개)` 거짓, 1개 거짓.
  - `capBytes('256GB')===256`, `'1TB'===1024`, `''===Infinity`. `capSiblings`: 같은 `fam`·다른 `cap` 셋 → 용량 차례, `on`은 지금 단말만; `fam` 하나뿐이면 `[]`; 같은 `cap` 둘이면 지금 단말을 남겨요; 받은 배열은 그대로.
  - `listStep(-1, 3, 'ArrowDown')===0`, `(2,3,'ArrowDown')===0`, `(0,3,'ArrowUp')===2`, `(-1,3,'ArrowUp')===2`, `(1,3,'x')===1`, `(0,0,'ArrowDown')===-1`.
  - `payShow({P:0,cash:500000}, 0)` → `{k:'현금가', v:500000}`, `n=24`면 할부원금. `cmpDevice({PA:1,PB:2,cashA:3,cashB:4}, {dc:'공시',mon:24})` → `{k:'할부원금',v:1}`, `{dc:'선',mon:0}` → `{k:'현금가',v:4}`.
  - `staleText({v:'2026-12-16 09:15'}, Date.UTC(2026,11,16,1))===''`(한국 10시), 다음 날이면 `'오늘 자료가 아니에요 (12월 16일 09:15 기준)'`, `v` 없으면 `''`.
  - 최근 견적: `recentClean('x')`·`recentClean(null)`·`recentClean([1,{o:1}])` → `[]`; `recentPut`은 같은 `o`(JSON 같음)를 맨 위로 옮기고 10개로 자르고 받은 목록은 그대로; `recentDiff(122250,122250)===''`, `recentDiff(122250,118000)==='그때 122,250원 → 지금 118,000원'`.
  - `recentState`: 예시 하나(`fav_mobile`)로 상담을 맞춘 `S`의 `snapOf(S)` → `recentState(D, o)`의 `calc.quote` 월 납부가 같아요; `o.devc='없는코드'`면 돌려받은 `S`로 `calc.quote(D,S)===null`(던지지 않음); 받은 `o`는 그대로.
  - 담기: `cartClean` 깨진 값 → `[]`; `cartAdd`는 끝에 붙이고 21번째는 `null`; `cartDrop`; `cartTotal`은 `total` 합; `cartText([{text:'a\nb'},{text:'c'}])==='a\nb\n\nc'`.
  - `showView`: 모바일 예시 `Q` → `title===Q.dev.name`, `label==='월 납부'`, `big===Q.cur.total`, `lines`에 판정 글(`'공시지원금이 ○원 유리'`·`'선택약정이 ○원 유리'`·`'두 방식이 거의 같아요'`)과 `payShow` 글(`'현금가 ○원'`/`'할부원금 ○원'`); 유선 예시 → `label==='월 요금'`, `lines`에 `'설치비 ○원'`.
  - 순수: 파일 글(주석 뺀 코드)에 `document`·`window`·`localStorage`·`sessionStorage`·`new Date()`·`Date.now()`가 없어요.
- [ ] **Step 2: 실패를 봐요** — `node --test pc/test/consult-extra.test.mjs` → 모듈 없음.
- [ ] **Step 3: `consult-extra.js`를 만들어요.** `import * as calc from './sales-calc.js'`, `import { wonText, todayKst, asofText } from './sales-text.js'`. `recentState`는 `calc.settle(D, Object.assign(calc.newState(), JSON.parse(JSON.stringify(o)), { planAuto: false, insAuto: false, addAuto: false, combAuto: false }))`. `snapOf`는 `JSON.parse(JSON.stringify(S))`.
- [ ] **Step 4: 같은 바이트 셋에 넣어요** — 스크립트 `for f in …`에 `consult-extra.js`, 두 시험의 목록, 워크플로 paths에 `inventory/app/ui/inv/consult-extra.js`, `files.rs`에 `pc_file!("consult-extra.js", JS)`. 그리고 `bash inventory/scripts/sync-sales-calc.sh`.
- [ ] **Step 5: 통과를 봐요** — `node --test pc/test/*.test.mjs` 모두 통과, `node --test ../app/ui-test/*.test.mjs` 통과, `cargo test --test t31_pc_files` 통과.
- [ ] **Step 6: 커밋** — `화면 U2: 상담 덧 규칙 파일(consult-extra.js) · 같은 바이트 셋에 넣기`

### Task 2: 3사 비교 칸 넷 · 견적 문구 현금가

**Files:** Modify `pc/sales-calc.js`, `pc/sales-text.js`, `pc/test/sales-calc.test.mjs`, `pc/test/sales-text.test.mjs`, `docs/superpowers/specs/2026-12-16-sales1-consult-design.md`; 스크립트로 앱 복사본.

**Interfaces — Produces:** `compare3` 줄(없는 기종 줄 빼고)에 `PA = a.P`, `PB = b.P`, `cashA = a.cash`, `cashB = b.cash`. `estimateCash(lines: string[], Q, mode: string) -> string[]`.

- [ ] **Step 1: 실패하는 시험**
  - sales-calc: `noOwn`이 `own`·`PA`·`PB`·`cashA`·`cashB`를 빼고 정답과 비교(사본 칸만 그대로). 새 시험 '3사 비교 기기값 칸': 현금 예시와 할부 예시(정답 예시에서 `S.mon` 0 하나·24 하나)에서 지금 통신사 줄의 `PA===Q.A.P`, `PB===Q.B.P`, `cashA===Q.A.cash`, `cashB===Q.B.cash`; 다른 통신사 줄도 넷이 다 숫자.
  - sales-text: `estimateCash` — 현금 예시의 `calc.estimateText` 줄 → ① 줄이 `① 공시지원금: 현금가 ${wonText(Q.A.cash)}원, 월 …`, ② 줄이 `B.cash`, 다른 줄·줄 수 그대로; 할부 예시·유선 예시는 `deepEqual` 그대로; 받은 배열은 그대로.
- [ ] **Step 2: 실패를 봐요** — `node --test pc/test/sales-calc.test.mjs pc/test/sales-text.test.mjs`.
- [ ] **Step 3: 만들어요.** `compare3`의 `out.push({…})` 끝에 칸 넷. `estimateCash`는 `mode==='w'`이거나 `!Q`이거나 `Q.n`이면 복사본만 돌려주고, 아니면 `①`·`②`로 시작하는 줄의 `할부원금 0원`을 `현금가 ${wonText(cash)}원`으로.
- [ ] **Step 4: 문서** — 판매 ① 설계 '일부러 사본과 다르게 하는 것'에 `5. (화면 U2) 현금일 때 견적 문구 ①·② 줄은 '할부원금 0원' 대신 '현금가 ○원'이에요. 계산 파일 estimateText와 정답은 그대로, 글 도우미 estimateCash가 바꿔요. 시험: sales-text 'estimateCash'.`
- [ ] **Step 5: 스크립트로 맞추고 통과를 봐요** — `node --test pc/test/*.test.mjs`, `node --test ../app/ui-test/*.test.mjs`.
- [ ] **Step 6: 커밋** — `화면 U2: 3사 비교에 기기값 칸 넷 더하기 · 현금이면 견적 문구에 현금가(사본과 다른 점 ⑤)`

### Task 3: 서버 — 직원도 '바뀐 것' 읽기

**Files:** Modify `src/sales/api.rs`, `tests/t73_pc_staff.rs`, `tests/t32_pc_registry.rs`, `docs/superpowers/specs/2026-12-16-sales1-contracts.md`, `pc/logic.js`, `pc/test/logic.test.mjs`

**Interfaces — Produces:** `GET /pc/api/sales/changes` 직원 200. `changeCount(lines) -> number`(`what:'more'` 줄은 글 `외 N건`의 N을 더해요, 나머지는 한 줄 1).

- [ ] **Step 1: 실패하는 시험** — t73: 직원 200 목록에 `/pc/api/sales/changes`를 옮기고 답에 `lines` 배열이 있는지, 403 목록에서 빼기. t32: 그 주소의 권한 칸을 직원 포함으로(파일의 묶음 모양을 따라). logic: `changeCount([])===0`, `[{what:'sup'},{what:'more',text:'외 100건'}]`→101, 깨진 값→0.
- [ ] **Step 2: 실패를 봐요** — `cargo test --test t73_pc_staff`(403 ≠ 200), `node --test pc/test/logic.test.mjs`.
- [ ] **Step 3: 만들어요** — `changes(_: SalesGet, …)`, `changeCount`. 약속 문서 3-1 표의 `sales/changes` 줄을 '직원·개통실·관리자 (화면 U2)'로.
- [ ] **Step 4: 통과를 봐요** — t73·t32·t72 + 노드.
- [ ] **Step 5: 커밋** — `화면 U2 서버: 직원도 판매 '바뀐 것' 읽기`

### Task 4: 상담 틀 — 카드 판 · 접는 묶음 · 두 칸 · 붙는 띠 · 자세히

**Files:** Modify `pc/view-consult.js`, `pc/style.css`, `pc/e2e/pc.e2e.cjs`

**Interfaces — Consumes:** Task 1 `CARD_ORDER`·`CARD_TITLE`·`FOLD`·`groupUsed`·`payShow`, Task 2 `estimateCash`.

- [ ] **Step 1: e2e를 먼저 고쳐요(실패해야 해요)**
  - 15-2: 1700·1300에서 `.consult` 칸 2개, 900에서 1개(지금은 3·2·1). `.cs-aside`를 보던 곳은 `.cs-side`로.
  - 새 15-3 '붙는 띠': 1280×800에서 단말·요금제를 고른 뒤 마지막 카드(`.cs-form > :last-child`)로 `scrollIntoViewIfNeeded` → `.cs-bar`의 사각형이 창 안(`top >= 0 && bottom <= innerHeight`)이고 `.cs-bar` 안 [견적 문구 복사]가 보여요. 390×800에서 맨 위로 올린 뒤 `.cs-bar`의 `bottom`이 `innerHeight`±2, 단말 검색 목록을 연 채 `.cs-list`의 z-index가 띠보다 커요. 견적이 없으면(새 상담) `.cs-bar`가 숨어요.
  - 14·15: 카드·변경 칸을 쓰기 전에 접힌 묶음을 여는 도움 함수 `openFold(page, '카드')`(`details.cs-fs` 중 머리 글이 맞는 것의 `summary` 누르기, 이미 열렸으면 그대로).
  - 15: 정보 칸 확인은 `#csInfo`(자세히 안) 그대로, 머리 '자세히'가 있는지.
- [ ] **Step 2: 실패를 봐요** — e2e가 15-2(칸 수)에서 멈춰요.
- [ ] **Step 3: 만들어요**
  - 입력 칸: `CARD_ORDER` 차례로 묶음마다 `fieldset.cs-fs`(FOLD는 `details.cs-fs > summary + div.cs-fsb`), 머리에 `span.num`(보이는 차례 번호, `syncSets`가 다시 매겨요)과 `CARD_TITLE` 글. 접는 묶음은 `groupUsed`가 거짓→참일 때만 `open = true`.
  - 오른쪽: `div.cs-side > div.cs-bar, #csResult, section.cs-more(h3 '자세히' + #csInfo), 즐겨찾기`. 띠: `span.cs-bar-l`(월 납부/월 요금 글), `strong.cs-bar-v`(금액), `span.cs-bar-d`(`payShow` 글, 유선은 설치비), 단추 [견적 문구 복사]·`#csCopied`. 복사 글은 `estimateClip(estimateCash(calc.estimateText(D, S, QW), QW, S.mode))`. 결과판 단추 줄에서 [견적 문구 복사]는 빼요.
  - CSS(설계 5-0): `.consult { display: flex; flex-direction: column; gap: 16px }`, `.cs-side { display: contents }`, `.cs-bar { position: sticky; bottom: 0; z-index: 3; … }`, `.cs-list { z-index: 6 }`, `@container (min-width: 920px) { .consult { display: grid; grid-template-columns: minmax(0,1fr) minmax(360px,440px); align-items: stretch } .cs-side { display: flex; flex-direction: column; gap: 12px } .cs-bar { top: 8px; bottom: auto } }`. 1080·1550 질의와 세 칸 규칙은 지워요. 카드 번호 동그라미 `.cs-fs .num`(주 색 바탕 흰 글 22px).
- [ ] **Step 4: 통과를 봐요** — e2e `PC E2E 통과`, 노드.
- [ ] **Step 5: 커밋** — `화면 U2: 상담 카드 판 · 접는 묶음 · 두 칸 · 늘 보이는 월 납부 띠 · 자세히` (`e2e:` 줄)

### Task 5: 누름 단추 · 단말 카드(용량·색상) · 목록 키보드

**Files:** Modify `pc/view-consult.js`, `pc/style.css`, `pc/e2e/pc.e2e.cjs`, `src/testkit.rs`, `tests/t18_commands.rs`

**Interfaces — Consumes:** Task 1 `SEG_IDS`·`segOk`·`capSiblings`·`listStep`. **Produces:** testkit `zn::cap_pair(fake, base)` — SKT 단말 목록에 `용량폰 256GB`(`SM-C256`, 1,200,000원)·`용량폰 512GB`(`SM-C512`, 1,400,000원, 둘 다 PHONE)를 더하고 요금제·상세는 0번 단말 것을 그대로 줘요. `seed sales_demo`가 `world` 다음에 불러요.

- [ ] **Step 1: 실패하는 시험**
  - t18 `seed_sales_demo_and_bump`: SKT `list`(받은 자료)에 `SM-C256`·`SM-C512`가 있어요.
  - e2e 13: `#pay` 옆 누름 단추 [할부]를 누르면 `#pay` 값이 `할부`, 단추 `aria-pressed="true"`; `#sk` 단추 셋('모바일'·'세컨'·'유선'); 고르기 칸 `#pay`는 `seg-src` 반.
  - e2e 15: 색상 단추를 `.cs-f[data-f="devq"] ~ .cs-col button`(단말 카드 안)에서 찾아요. 새 확인: `용량` 검색 → `용량폰 256GB` 고르기 → `.cs-caps button` 둘, [512GB]를 누르면 단말 칸이 512GB 단말로, 단추 `aria-pressed`가 옮겨가요.
  - e2e 13 새 확인: 단말 칸에 `시험` 친 뒤 ↓ ↓ Enter → 두 번째 목록 줄의 단말이 골라져요(단말 칸 글이 그 줄 글), 목록 닫힘; 다시 `시험` 치고 Esc → 목록 닫힘.
- [ ] **Step 2: 실패를 봐요** — t18(없는 단말), e2e 13(누름 단추 없음).
- [ ] **Step 3: 만들어요**
  - `control`: `SEG_IDS`의 select는 `div.seg[role=group][aria-label=이름표]`와 같이 그리고, `syncFields`에서 항목 글이 바뀌면 단추를 다시 만들고(`segOk`가 거짓이면 띠를 숨기고 select를 보임), 늘 `aria-pressed`·`disabled`를 select에 맞춰요. 단추는 `sel.value = v; sel.dispatchEvent(new Event('change'))`.
  - 단말 카드: `devq` 칸 아래 `div.cs-caps`(`capSiblings(calc.devs 목록, 지금 단말)`, 단추를 누르면 `change('devq', 그 단말의 목록 글 v)` — `calc.findDevices(D, S, code)`의 첫 줄 `v`), 그 아래 `div.cs-col`(지금 `devBox`의 색상 단추를 옮김). 사진은 '자세히'의 `devBox`에 남겨요.
  - 목록 키보드: `listUnder`가 고른 줄 번호(`act`)를 두고, 글 칸 `keydown`에서 ↓·↑는 `listStep`으로 옮기며 `aria-selected`·`.act` 반·`scrollIntoView({block:'nearest'})`, Enter는 `act >= 0`이면 `preventDefault` 후 그 줄을 누른 것과 같게. 부가3 목록도 같아요.
  - testkit `cap_pair`, `seed_sales_demo`에서 부르기.
- [ ] **Step 4: 통과를 봐요** — t18, e2e, 노드.
- [ ] **Step 5: 커밋** — `화면 U2: 상담 누름 단추 · 단말 카드에 용량·색상 단추 · 목록 키보드` (`e2e:` 줄)

### Task 6: 결과판 — 현금가 · 3사 비교 기기값 · 오늘 자료 아님 · 바뀐 것

**Files:** Modify `pc/view-consult.js`, `pc/style.css`, `pc/e2e/pc.e2e.cjs`

**Interfaces — Consumes:** Task 1 `payShow`·`cmpDevice`·`staleText`, Task 2 칸 넷, Task 3 `changeCount`·직원 권한, logic `runSummary`·`changeText`.

- [ ] **Step 1: 실패하는 e2e**
  - 14: 현금(`#pay` 현금)일 때 `#csResult .cs-opt .d` 둘 다 `현금가 `로 시작하고 띠 `.cs-bar-d`도 `현금가 `; 할부면 `할부원금 `. 3사 비교 머리에 `기기값`이 있고 지금 통신사 줄의 기기값 칸이 `.cs-opt`의 고른 쪽 금액과 같아요. 견적 문구 복사 글(현금)의 넷째 줄이 `① 공시지원금: 현금가 `로 시작.
  - 새 16-3 '오늘 자료 아님': 새 페이지에 `page.clock.setFixedTime(지금 + 2일)` → [상담] 머리에 `.cs-stale`가 `오늘 자료가 아니에요 (`로 시작하고, 관리자면 `· `와 받기 요약이 붙어요; 시계를 그대로 둔 페이지엔 `.cs-stale`가 없어요.
  - 바뀐 것: `sales bump` 뒤(16단계)에 [상담] 머리 `.cs-chg summary`가 `바뀐 것 `을 담고, 눌러 열면 줄이 하나 이상. 직원 로그인 단계에서도 `.cs-chg`가 보이고 열려요.
- [ ] **Step 2: 실패를 봐요.**
- [ ] **Step 3: 만들어요**
  - `quoteBox`의 `opt` 작은 글을 `payShow(A|B, n)`로, 띠는 `payShow(sel, n)`.
  - `compareBox`: '기기값' 머리 칸과 `cmpDevice(row, S)` 칸(공시 칸 다음). 아래 안내 글에 "기기값은 지금 고른 쪽(공시/선약)의 할부원금(현금이면 현금가)이에요." 더하기.
  - 머리: `staleText(D, Date.now())`가 있으면 `p.notice.cs-stale`(노랑), 역할이 개통실·관리자면 `api('GET','/sales/runs')` 뒤 글을 덧붙여요. 바뀐 것은 `api('GET','/sales/changes')` 뒤 `changeCount > 0`일 때 `details.cs-chg`(요약 글 위 '정한 것', 줄 `ul`). 두 부르기 모두 화면 그리기를 막지 않고, 오기 전에 화면을 다시 그렸으면(`head.isConnected` 거짓) 버려요.
- [ ] **Step 4: 통과를 봐요** — e2e, 노드.
- [ ] **Step 5: 커밋** — `화면 U2: 현금가 보이기 · 3사 비교 기기값 · 오늘 자료 아님 줄 · 직원도 바뀐 것 보기` (`e2e:` 줄)

### Task 7: 불러오기(최근 견적 · 즐겨찾기) · [담기] · [이어서]

**Files:** Modify `pc/view-consult.js`, `pc/style.css`, `pc/e2e/pc.e2e.cjs`

**Interfaces — Consumes:** Task 1 `snapOf`·`recentClean`·`recentPut`·`recentDiff`·`recentState`·`cartClean`·`cartAdd`·`cartDrop`·`cartTotal`·`cartText`.

- [ ] **Step 1: 실패하는 e2e** (14·16단계)
  - [담기] → 띠 아래(결과판 맨 위) `.cs-cart` 줄 하나, 합계 = 그 줄 월 납부. [이어서 유선 상담] → 묶음 줄이 둘이 아니라 하나 더(앞 견적이 먼저 담김: 같은 견적을 두 번 담지 않게 [이어서]는 방금 담은 것과 같은 칸 값이면 다시 담지 않아요), 유선을 고르고 [담기] → 줄 둘, 합계 = 두 줄 합, [한 번에 복사] → 클립보드 글이 두 견적 글을 빈 줄로 이은 것, [빼기] → 하나, [비우기] → `.cs-cart` 숨음. 세컨에서 [이어서 유선 상담]이 있어요.
  - 최근 견적: [견적 문구 복사] 뒤 `.cs-load summary`가 `최근 견적 1`을 담고, 열어 첫 줄 [불러오기] → 같은 단말·월 납부, `#recentMsg`가 비었거나 '그때 … → 지금 …'. 새로 고침해도 남아요. 그때 단말이 없는 항목(시험이 localStorage에 `devc:'없는코드'` 항목을 넣음) → `#recentMsg`가 `그때 단말이 오늘 자료에 없어요`.
  - 즐겨찾기 확인(16)은 `.cs-load`를 연 뒤 지금처럼.
- [ ] **Step 2: 실패를 봐요.**
- [ ] **Step 3: 만들어요**
  - 저장 도움: `store(kind)`로 local/session 읽기·쓰기(try/catch, 실패면 빈 목록·`false`).
  - `remember()`: 견적이 있으면 `recentPut(recentClean(읽기), { o: snapOf(S), label: calc.prodLabel(D,S), total: QW.cur.total, at: Date.now() })`를 써요. [견적 문구 복사]·[담기]·[이어서]가 불러요.
  - [담기](띠): `cartAdd(…, { id, label, total, text: 복사 글 })`, `null`이면 띠 상태 글 '더 담을 수 없어요(20줄)', 저장이 막히면 '이 브라우저는 담기를 할 수 없어요'. `.cs-cart`: 줄마다 이름·`월 ○원`·[빼기], 합계 `월 ○원`, [한 번에 복사](`copyEstimate(cartText(list), …)`)·[비우기]. 비면 숨김.
  - [이어서 …]: 먼저 담기(마지막 줄과 `text`가 같으면 건너뜀) 후 `calc.nextSale`. 세컨(`S.mode==='s'`)에도 [이어서 유선 상담].
  - 불러오기 카드: 입력 칸 맨 위 `details.cs-load` — 최근 견적 줄(이름 · 월 ○원 · 때 `M월 D일 HH:MM`, [불러오기]·[지우기])과 즐겨찾기(지금 칸 그대로 옮김). 불러오기 = `S = recentState(D, item.o)`, `draw()`, 그 뒤 `lastQW`가 없으면 `#recentMsg` '그때 단말이 오늘 자료에 없어요', 있으면 `recentDiff(item.total, lastQW.cur.total)`(빈 글이면 '불러왔어요 · ' + 이름).
- [ ] **Step 4: 통과를 봐요.**
- [ ] **Step 5: 커밋** — `화면 U2: 최근 견적 10 · [담기] 묶음 · [이어서]는 먼저 담기 · 불러오기 카드` (`e2e:` 줄)

### Task 8: [손님 보기]

**Files:** Modify `pc/view-consult.js`, `pc/style.css`, `pc/e2e/pc.e2e.cjs`

**Interfaces — Consumes:** Task 1 `showView`.

- [ ] **Step 1: 실패하는 e2e** — 띠 [손님 보기] → `.cs-show` 보이고 `role=dialog`, 큰 금액 `.cs-show-big`이 띠 금액과 같은 글, 단말 이름이 보여요; Esc → 닫히고 초점이 [손님 보기] 단추; 다시 열고 [닫기] → 닫힘. 열린 채 `sales bump` 뒤 [다시 확인] → `.cs-show`가 없어요(다시 그림).
- [ ] **Step 2: 실패를 봐요.**
- [ ] **Step 3: 만들어요** — `showView(S, lastQW)`로 `div.cs-show > div.cs-show-in(h2 제목, p 작은 글, p 이름표, p.cs-show-big '○원', ul 줄, button '닫기')`. 문서 `keydown` Escape는 `.cs-show`가 있을 때만 닫고 `stopPropagation`(목록 닫기와 겹치지 않게). CSS: `position: fixed; inset: 0; z-index: 50; background: #fff; display: grid; place-items: center`, 큰 금액 48px `tabular-nums`.
- [ ] **Step 4: 통과를 봐요.**
- [ ] **Step 5: 커밋** — `화면 U2: [손님 보기] 큰 글씨 화면` (`e2e:` 줄)

---

## 마무리 점검

- [ ] 전체: `node --test pc/test/*.test.mjs` · `node --test ../app/ui-test/*.test.mjs` · e2e · `cargo test --no-fail-fast` 모두 통과.
- [ ] 화면 사진(저장소에 넣지 않음, 작업 공간): [상담] 1280·390(모바일 견적, 현금·할부, 묶음 둘, 손님 보기)을 찍어 가로 밀림·겹침·'null' 글이 없는지 눈으로 봐요.
- [ ] 성공 기준(설계 6 상담): 1280에서 끝까지 내려도 월 납부·[견적 문구 복사] 보임(Task 4 e2e), 현금이면 현금가(Task 6), 정답 시험 그대로(Task 2).
