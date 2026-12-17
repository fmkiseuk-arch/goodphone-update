# 화면 다듬기 U1: PC 틀 · [오늘] · 관리 화면 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** PC 화면을 견본 모양(왼쪽 메뉴·숫자 표시·카드·알림 단계·좁은 화면)으로 바꾸고, 개통실·관리자의 첫 화면 [오늘]을 만들고, 관리 화면(기기 승인·서버 상태·자료·재고 현황·재고조사)을 쉽게 고쳐요.

**Architecture:** 틀은 지금 app.js·tabs.js·logic.js를 그대로 쓰되, 탭 줄 대신 묶음 메뉴(`menuFor`)를 그려요. 메뉴 줄은 지금처럼 `a.tab[data-tab]`라 주소와 E2E가 그대로예요. 값 바꾸기·글은 모두 logic.js의 순수 함수(노드 시험)에 두고, 화면 파일은 그것을 그리기만 해요. 서버는 기기 목록 칸 둘(`requested_at`·`app_version`)만 더해요.

**Tech Stack:** 지금 PC 화면(ES 모듈, `dom.js`의 `h`, style.css 반), 노드 `node:test`, Playwright e2e, Rust(axum·rusqlite) 서버 시험.

**Spec:** [`docs/superpowers/specs/2026-12-17-ui-redesign-design.md`](../specs/2026-12-17-ui-redesign-design.md)(아래 '설계') 5-0·5-1·5-2·5-5·5-7(기기 목록 줄)·6.

## Global Constraints

- PC 보안 규칙 그대로(`t31_pc_files`): `innerHTML`·`outerHTML`·`insertAdjacentHTML`·`document.write`·`eval(`·`new Function`·`javascript:`·`http://`·`https://`·`<style`·`style=`·`srcdoc`·`setAttribute('on` 금지. 새 `pc/` 파일은 `src/pc/files.rs`의 `FILES`에 `pc_file!`로 넣어요.
- 색·모양은 style.css 반으로만. 색 값은 설계 5-0 그대로(`--primary #1a56db` 등). 웹 글꼴은 받지 않아요.
- 서버·사람이 준 글은 `h()` 글 마디로만. `href`는 `#…`·`/pc/…`만(dom.js).
- localStorage는 늘 `try/catch` 안에서만 써요. 막혀도 화면은 기본값으로 돌아가요.
- 시험 명령
  - PC 논리: `cd inventory/server && node --test pc/test/logic.test.mjs pc/test/sales-calc.test.mjs pc/test/sales-text.test.mjs`
  - PC 파일: `cd inventory/server && CARGO_INCREMENTAL=0 cargo test --locked --offline --test t31_pc_files`
  - 기기 서버 시험: `cd inventory/server && CARGO_INCREMENTAL=0 cargo test --locked --offline --test t30_pc_admin_ops`
  - PC e2e: `cd inventory/server && CARGO_INCREMENTAL=0 cargo build --locked --offline --features testkit --example testkit_server && node pc/e2e/pc.e2e.cjs` → 끝에 `PC 끝에서 끝 시험 통과`
- 커밋: Task마다 하나, 한국어 제목, 본문에 `Tests:` 줄, 화면을 바꾼 Task는 `e2e:` 줄, 세션 꼬리말. `git add`는 Task의 파일만. 시험이 도는 동안 같은 나무를 고치거나 커밋하지 않아요.

## Review Focus

1. **숫자 표시 하나가 실패할 때**: `/cost-wait`가 500이어도 다른 숫자와 화면은 그대로여야 해요(Task 2 e2e는 숫자 셋을 보고, logic 시험은 `null` 값을 봐요).
2. **[오늘]에서 고치는 중**: 30초 새로 고침이 대화 상자·글 칸 커서를 빼앗지 않아요(지금 `busyEditing` 그대로 씀, Task 3).
3. **localStorage가 막힌 브라우저**: 역할 기억·자동 로그아웃이 예외 없이 기본값으로 돌아가요(Task 4 logic 시험이 `savedRole(undefined)`·`idleOver(NaN, …)`를 봐요).
4. **390px 폰 너비**: 모든 탭에서 페이지가 가로로 밀리지 않아요(Task 8 e2e가 탭마다 `scrollWidth <= innerWidth`).
5. **직원 세션**: 메뉴는 [상담] 하나이고, 숫자 표시·[오늘]용 주소를 부르지 않아요(직원이 부르면 403). Task 2 e2e.

---

## 파일

| 파일 | 할 일 |
|---|---|
| `inventory/server/pc/logic.js` | `menuFor`·`tabsFor`·`defaultTab`·`noticeLevel`·`badgeText`·`savedRole`·`idleOver`·`IDLE_MS`·`loginRefusalText`·`todayCards`·`statusSummary`·`statusRows`(쉬운 말)·`updateResultText`·`deviceText`(앱 판)·`runSummary`·`changeKindOf`·`monthMissingPlaces` |
| `inventory/server/pc/style.css` | 설계 5-0 모양 체계, 틀(메뉴·위 줄·본문), 카드, 숫자 표시, 알림 단계, 넓은 표 `.scroll`, 900px 아래 메뉴 접기 |
| `inventory/server/pc/app.js` | 틀 그리기(메뉴·[☰]·숫자 표시·알림 단계), 30초 숫자 새로 고침, 관리자 손댐 기록과 30분 로그아웃, [오늘] 새로 고침 |
| `inventory/server/pc/dom.js` | `aria-hidden`·`aria-expanded` 속성 받기 |
| `inventory/server/pc/view-today.js` (새) | [오늘] 카드 판 |
| `inventory/server/pc/tabs.js` · `src/pc/files.rs` | `today` 등록, 새 파일 내장 |
| `inventory/server/pc/view-login.js` | 역할 기억, 개통실 거절 글 |
| `inventory/server/pc/view-settings.js` | '승인 기다림' 칸(맨 위, 10초), 기기 줄의 요청 시각·앱 판, 해제 줄 접기 |
| `inventory/server/src/pc/admin.rs` · `tests/t30_pc_admin_ops.rs` | 기기 줄 `requested_at`·`app_version` |
| `inventory/server/pc/view-status.js` | 종합 한 줄 + 쉬운 말 표 |
| `inventory/server/pc/view-salesdata.js` | 맨 위 요약 한 줄, '받기' 말, 달라진 것 종류 거르기, 칸 바로가기 단추 |
| `inventory/server/pc/view-stock.js` · `view-stocktakes.js` | 합계 줄 위로·머리 고정, 이번 달 안 한 매장, 없는 것 지금 상태 |
| 표 그리는 `view-*.js` | 넓은 표를 `.scroll` 상자에 넣기 |
| `inventory/server/pc/test/logic.test.mjs` · `pc/e2e/pc.e2e.cjs` | 위 시험 |

## 정한 것 **[이 계획이 정함]**

- 메뉴 id: `today`(오늘)·`consult`·`pending`·`confirmed`·`rejected`·`cost`·`stock`·`moves`·`stocktakes`·`lookup`·`models`·`suppliers`·`salesdata`·`status`·`settings`. 숫자 표시 열쇠: `pending`→`pending`, `cost`→`cost`, `moves`→`checks`, `settings`→`devices`.
- 숫자 표시는 `<span class="badge" aria-hidden="true">`예요. 링크의 이름(E2E `getByRole('link', {name})`)은 글 그대로예요.
- localStorage 열쇠: `gp.pc.role`(마지막 역할), `gp.pc.active`(관리자가 마지막으로 손댄 때 ms).
- 알림 단계 반: `notice bad` / `notice warn` / `notice ok`.

---

### Task 1: 메뉴와 틀의 순수 함수 (logic.js)

**Files:** Modify `inventory/server/pc/logic.js`, `inventory/server/pc/test/logic.test.mjs`

**Interfaces — Produces:**
- `menuFor(role: 'staff'|'office'|'admin') -> Array<{group: string|null, items: Array<{id, label, badge?: 'pending'|'cost'|'checks'|'devices'}>}>`
- `tabsFor(role)` = `menuFor(role)`의 items를 차례대로 편 것(`{id, label}`만)
- `defaultTab(role) -> 'consult'|'today'`
- `noticeLevel(code: string) -> 'bad'|'warn'`
- `badgeText(n) -> string` (0·음수·숫자 아님 → `''`, 100 이상 → `'99+'`)
- `savedRole(v) -> 'office'|'staff'|'admin'` (모르는 값 → `'office'`)
- `IDLE_MS = 1_800_000`, `idleOver(lastMs, nowMs) -> boolean`
- `loginRefusalText(role, err) -> string`

- [ ] **Step 1: 실패하는 시험을 써요** (logic.test.mjs에 `describe('메뉴와 틀(U1)')`)

```js
test('menuFor: 직원은 상담 하나, 개통실은 오늘 → 판매 → 입고 → 재고 → 관리', () => {
  assert.deepEqual(menuFor('staff'), [{ group: null, items: [{ id: 'consult', label: '상담' }] }]);
  const o = menuFor('office');
  assert.deepEqual(o.map(g => g.group), [null, '판매', '입고', '재고', '관리']);
  assert.deepEqual(o.flatMap(g => g.items.map(i => i.id)),
    ['today', 'consult', 'pending', 'confirmed', 'rejected', 'cost', 'stock', 'moves', 'stocktakes', 'lookup',
     'models', 'suppliers', 'salesdata']);
  assert.equal(o[2].items[0].badge, 'pending');
  assert.equal(o[2].items[3].badge, 'cost');
  assert.equal(o[3].items[1].badge, 'checks');
  const a = menuFor('admin');
  assert.deepEqual(a[4].items.map(i => i.id), ['models', 'suppliers', 'salesdata', 'status', 'settings']);
  assert.equal(a[4].items[4].badge, 'devices');
});
test('tabsFor = 메뉴를 편 것, defaultTab', () => {
  assert.deepEqual(tabsFor('office')[0], { id: 'today', label: '오늘' });
  assert.equal(tabsFor('admin').length, 15);
  assert.equal(defaultTab('staff'), 'consult');
  assert.equal(defaultTab('office'), 'today');
  assert.equal(defaultTab('admin'), 'today');
  assert.deepEqual(parseHash('', 'office'), { tab: 'today', batchId: null, sub: null });
  assert.deepEqual(parseHash('#today', 'staff'), { tab: 'consult', batchId: null, sub: null });
});
test('noticeLevel·badgeText', () => {
  for (const c of ['not_active', 'clock_off', 'disk_low', 'door_down']) assert.equal(noticeLevel(c), 'bad');
  for (const c of ['moving', 'backup_stale', 'restored', 'sac_on', 'zzz', undefined]) assert.equal(noticeLevel(c), 'warn');
  assert.deepEqual([0, -1, null, 'x', 1, 99, 100].map(badgeText), ['', '', '', '', '1', '99', '99+']);
});
test('savedRole·idleOver·loginRefusalText', () => {
  assert.deepEqual(['staff', 'office', 'admin', 'x', null, undefined].map(savedRole),
    ['staff', 'office', 'admin', 'office', 'office', 'office']);
  assert.equal(IDLE_MS, 1_800_000);
  assert.equal(idleOver(0, IDLE_MS), true);
  assert.equal(idleOver(1, IDLE_MS), false);
  assert.equal(idleOver(NaN, 5), false);
  assert.equal(idleOver(null, 5), false);
  assert.equal(loginRefusalText('office', { code: 'forbidden', message: 'm' }),
    '개통실 사람이 아니에요. 직원이면 [직원]을 골라 주세요');
  assert.equal(loginRefusalText('staff', { code: 'forbidden', message: 'm' }), 'm');
  assert.equal(loginRefusalText('office', null), '로그인하지 못했어요');
});
```

- [ ] **Step 2: 돌려서 실패를 봐요** — 명령: PC 논리. 기대: `menuFor is not a function` 꼴로 실패, 기존 `tabsFor`·`defaultTab` 시험도 실패(차례가 바뀜) → 그 기존 시험은 새 차례로 고쳐요(지우지 않아요).

- [ ] **Step 3: logic.js에 구현해요** — `OFFICE_TABS`·`ADMIN_TABS` 자리를 메뉴 표 하나(`MENU_OFFICE`, 관리자 덧붙임 `MENU_ADMIN_MORE`)로 바꾸고 `tabsFor`는 편 것을 줘요. `parseHash`는 `tabsFor`를 그대로 써서 `today`를 받아요. `idleOver`는 `Number.isFinite(lastMs) && nowMs - lastMs >= IDLE_MS`.

- [ ] **Step 4: 다시 돌려요** — 기대: 모두 통과.

- [ ] **Step 5: 커밋** — `git add pc/logic.js pc/test/logic.test.mjs`, 제목 `화면 U1: 메뉴·알림 단계·숫자 표시·역할 기억의 글 함수`.

### Task 2: 모양 체계와 틀(메뉴·위 줄·숫자 표시·알림 단계)

**Files:** Modify `pc/style.css`, `pc/app.js`, `pc/dom.js`, `pc/e2e/pc.e2e.cjs`

**Interfaces — Consumes:** Task 1의 `menuFor`·`badgeText`·`noticeLevel`·`defaultTab`. **Produces:** `frame.badges: Map<'pending'|'cost'|'checks'|'devices', HTMLElement>`, `refreshCounts()`(app.js 안).

- [ ] **Step 1: e2e를 먼저 고쳐요**
  - '4. 승인 → 화면 틀'
    - 승인 뒤 `nav.side a.on[data-tab="today"]`를 기다려요.
    - `nav.side a[data-tab="pending"] .badge`의 글이 `'1'`인지 봐요.
    - `getByRole('link', { name: '확인 대기', exact: true })`를 눌러 [확인 대기]로 가요.
    - 그 뒤 장면은 그대로예요.
  - 직원 장면(지금 798줄)은 `nav.tabs a` 하나를 그대로 봐요(직원은 `nav.tabs`, 개통실·관리자는 `nav.side`).
  - 알림 단계 장면: `server.command('ops notices backup_stale')`가 있으면 쓰고, 없으면 시험 서버가 주는 `door_down`(출퇴근 끊김)을 써요. `.notice.warn`이나 `.notice.bad`가 보이는지 봐요.
  - 다른 장면(관리자·자료 장면)에서 [확인 대기]가 첫 화면이라고 여기던 곳은 메뉴를 눌러 가게 고쳐요.
- [ ] **Step 2: 돌려서 실패를 봐요** — 명령: PC e2e. 기대: '4.'에서 `nav.side`를 못 찾아 실패.
- [ ] **Step 3: 구현해요**
  - **dom.js:** `PLAIN_ATTRS`에 `aria-hidden`·`aria-expanded`를 더해요.
  - **app.js의 틀 구조:**
    ```
    #app.shell
      aside.side    (개통실·관리자만)
        .brand '굳폰'
        nav.side: 묶음마다 p.group + a.tab[data-tab][href="#id"](글 + span.badge)
      div.main
        header.top: button.menu-btn '☰'(aria-expanded, 900px 아래만 보임) · h1(지금 탭 이름) · span.who · button.logout
        div.notices
        section.view
    ```
    - 직원: `nav.tabs`에 [상담] 링크 하나를 위 줄 안에 둬요. 지금 시험 그대로예요.
    - 메뉴를 누르면 `.shell.menu-open`을 지워요.
  - **숫자 표시:** `refreshCounts()`는 `Promise.allSettled`로 네 주소를 불러요.
    - 확인 대기: `/batches?state=pending`의 `pending_count`
    - 원가 대기: `/cost-wait`의 `total`
    - 확인할 것: `/checks`의 `open_count`
    - 승인 기다림: `/devices`의 대기 수(관리자만)
    - 성공한 것만 `badgeText`로 고치고, 실패한 것은 그대로 둬요.
    - 창 제목은 지금 `titleFor`예요. `refreshTitle`을 `refreshCounts`로 바꾸고, 같은 답으로 제목도 고쳐요(주소를 두 번 부르지 않아요).
  - **알림:** `p.notice.${noticeLevel(n.code)}`예요.
  - **style.css 모양 체계(설계 5-0)**
    - 변수
    - 몸: `--bg` 바탕, 글꼴 순서
    - `.shell` 그리드: `220px 1fr`, 900px 아래는 `1fr`. `aside.side`는 `position: fixed`이고 `.menu-open`일 때 보여요.
    - `nav.side`(어두운 바탕, 고른 줄 주 색)
    - `.badge`(빨강 동그라미, 빈 글이면 `:empty { display: none }`)
    - `header.top`(흰 바탕, 아래 선, 높이 56px)
    - `.notice.bad/.warn/.ok`(왼쪽 4px 선)
    - 카드 `.card`(흰 바탕·선·둥근 10px·그림자 아주 옅게)
    - 단추(주 색 `--primary`)
    - 표(머리 `white-space: nowrap`, `td`는 `word-break: keep-all`)
    - `.scroll { overflow-x: auto }`
    - `#app`의 `max-width` 1280은 빼고, 본문 `.view`에 `max-width: 1400px`를 둬요. 지금 `#app:has(.consult)` 넓힘 규칙은 `.view:has(.consult)`로 옮겨요.
- [ ] **Step 4: 돌려요** — PC e2e 통과, PC 파일(t31) 통과.
- [ ] **Step 5: 커밋** — 제목 `화면 U1: 견본 모양 체계와 왼쪽 메뉴·숫자 표시·알림 단계`, `e2e:` 줄.

### Task 3: [오늘] 화면

**Files:** Create `pc/view-today.js`; Modify `pc/logic.js`, `pc/tabs.js`, `src/pc/files.rs`, `pc/app.js`, tests

**Interfaces — Produces:** `todayCards(input, role, nowMs) -> {cards: Card[], allClear: boolean}`

`Card = {id, title, value: string, sub: string, level: 'ok'|'warn'|'bad'|'none', go: string, failed: boolean}`

`input` 칸은 다음과 같아요. 실패한 주소는 `null`이고, 그 역할이 부르지 않는 주소는 `undefined`예요.
- `pending`(`/batches?state=pending`)
- `cost`(`/cost-wait`)
- `checks`(`/checks`)
- `moves`(`/moves?state=open`)
- `runs`(`/sales/runs`)
- `devices`(`/devices`)
- `status`(`/status`)
- `aliases`(`/place-aliases`)
- `stocktakes`(`/stocktakes`)
- `places`(`/places`)

- [ ] **Step 1: 실패하는 시험** — logic.test.mjs `describe('todayCards')`:
  - **개통실, 다 비었을 때**
    - 카드 id는 `['pending','cost','checks','runs']`(이동·조사는 숨김)
    - 모두 `level:'none'`이고 `allClear: true`
  - **확인 대기 3**
    - `registered_at`이 지금보다 5시간 전인 묶음이 섞여 있어요.
    - 기대: `value:'3묶음'`, `sub:'가장 오래된 것 5시간 전'`, `level:'warn'`, `go:'#pending'`, `allClear:false`
  - **원가 대기 12:** `value:'12대'`, `go:'#cost'`
  - **확인할 것 2:** `value:'2건'`, `go:'#moves'`
  - **열린 이동이 있을 때**
    - 열린 이동 2건 중 `late:true` 1건이 있어요.
    - 기대: 카드 `moves`, `value:'2건'`, `sub:'24시간 넘음 1건'`, `level:'warn'`
  - **자료**
    - 마지막 끝난 받기가 `ok`: `level:'ok'`, `sub`에 '성공'
    - `failed`: `level:'bad'`
    - `partial`: `level:'warn'`
    - 받기가 없으면 `value:'아직 없음'`
  - **관리자**
    - 카드는 `devices`(대기 1 → `value:'1대'`, `go:'#settings'`), `status`(`statusSummary` 결과, Task 6 전에는 `mode==='normal'`이면 `'서버 정상'`·`ok`), `aliases`(`unmapped` 2 → `value:'2곳'`, `go:'#settings'`, 0이면 카드 없음)
  - **재고조사**
    - `stocktakes`가 빈 목록이면 카드가 없어요.
    - 있으면 '이번 달 조사 안 한 매장'을 보여요. `places` 가운데 `active`이고 `kind==='store'`인데 이번 달(한국 시각) `done_at` 조사가 없는 곳의 이름이에요.
  - **실패:** `cost: null`이면 그 카드는 `failed:true`, `value:'읽지 못했어요'`이고 다른 카드는 그대로예요.
- [ ] **Step 2: 실패를 봐요.**
- [ ] **Step 3: 구현해요.** `todayCards`는 logic.js에 두고, 날짜는 `fmtKst`와 같은 한국 시각 계산을 써요(인자 없는 `Date` 없이 `nowMs`만). `view-today.js`의 `renderToday(root, ctx)`는 역할에 맞는 주소를 `Promise.allSettled`로 부르고, 카드를 `a.card.today-card[href=go]`로 그려요(`.lv-ok/.lv-warn/.lv-bad`). `allClear`면 맨 위 `p.notice.ok` "오늘 남은 일이 없어요". tabs.js `today: renderToday`, files.rs에 `view-today.js`. app.js `tick`은 지금 목록 탭처럼 `today`도 조용할 때 `route(true)`.
  - `/places`·`/place-aliases`·`/devices`·`/status`는 관리자만 불러요. 개통실은 앞 다섯 주소만 불러요(`/stocktakes`·`/places`는 개통실이 읽을 수 있는지 서버 문지기를 보고, 못 읽으면 관리자만).
- [ ] **Step 4: 시험** — PC 논리 통과. e2e '4.' 뒤에 [오늘] 장면을 더해요.
  - 첫 화면에 `.today-card`가 있어요.
  - '확인 대기' 카드 글에 `1묶음`이 있어요.
  - 카드를 누르면 `#pending`이 돼요.
  - 돌려서 통과를 봐요.
- [ ] **Step 5: 커밋** — `화면 U1: [오늘] 첫 화면(남은 일 카드)`.

### Task 4: 로그인 역할 기억 · 개통실 거절 글 · 관리자 30분

**Files:** Modify `pc/view-login.js`, `pc/app.js`, e2e

- [ ] **Step 1: e2e를 먼저 써요**
  - **역할 기억**
    - 관리자 장면에서 로그아웃하면 로그인 화면의 `.choices button.on` 글이 '관리자'예요.
    - 새 브라우저 맥락은 '개통실'이에요.
  - **거절 글**
    - 시험 세상의 개통실이 아닌 사람(직원 장면의 사람)이 [개통실]로 로그인해요.
    - 기대: '개통실 사람이 아니에요. 직원이면 [직원]을 골라 주세요'
  - **30분 로그아웃**
    - 관리자 페이지에서 `localStorage.setItem('gp.pc.active', String(Date.now() - 31*60*1000))` 뒤 다시 불러요.
    - 기대: 로그인 화면이 나와요. 서버 세션도 끝나서, 다른 탭에서 `/pc/api/session`이 401이에요.
- [ ] **Step 2: 실패를 봐요.**
- [ ] **Step 3: 구현해요**
  - **view-login.js**
    - 처음에 `choose(savedRole(read('gp.pc.role')))`로 열어요.
    - 로그인에 성공하면 `write('gp.pc.role', role)`이에요.
    - 실패 글은 `loginRefusalText(role, e)`예요(429는 지금처럼).
  - **app.js**
    - 관리자 세션이면 `pointerdown`·`keydown`·`wheel`·`input`에서 15초에 한 번까지 `gp.pc.active = Date.now()`를 적어요.
    - 틀을 그릴 때와 `tick`마다 `idleOver(Number(read('gp.pc.active')), Date.now())`이면 `logout()`해요.
    - 틀을 처음 그릴 때 값이 없으면 지금 때를 적어요.
    - 관리자가 아니면 아무것도 안 해요.
- [ ] **Step 4: 돌려요** — PC e2e 통과.
- [ ] **Step 5: 커밋** — `화면 U1: 로그인 역할 기억 · 개통실 거절 안내 · 관리자 30분 로그아웃`.

### Task 5: 기기 승인 칸 (서버 칸 둘 + 설정 화면)

**Files:** Modify `src/pc/admin.rs`, `tests/t30_pc_admin_ops.rs`, `pc/view-settings.js`, `pc/logic.js`, tests, e2e

**Interfaces — Produces:** 기기 줄 JSON에 `requested_at: i64|null`, `app_version: string|null`

- `requested_at`
  - 대기 줄: 그 기기의 `sessions` 가운데 `kind='wait'`인 가장 늦은 `created_at`
  - 없거나 대기가 아니면: `first_seen_at`
- `app_version`: 그 기기가 등록한 묶음(`batches.reg_device_id`)과 일(`actions`의 기기 칸, 이름은 schema_v2에서 확인) 가운데 가장 늦은 것의 `app_version`. 없으면 `null`.

- [ ] **Step 1: 서버 시험을 먼저 써요** (t30 `devices_list_and_replaces`)
  - 열쇠 집합에 `requested_at`·`app_version`을 더해요.
  - 대기 브라우저 C의 `requested_at`이 `first_seen_at` 이상이에요.
  - 앱 기기 A는 시험 묶음을 하나 등록한 뒤(`ts`의 등록 도우미, 앱 판 머리 `x-app-version` 꼴은 handler.rs에서 확인) `app_version`이 그 값이에요.
  - 아무 일도 안 한 기기는 `null`이에요.
  - 새 시험 `device_requested_at_after_release`: C를 해제한 뒤 다시 로그인을 기다리게 하면, `requested_at`이 새 대기 때로 바뀌어요. `first_seen_at`은 그대로예요.
- [ ] **Step 2: 실패를 봐요** — 명령: 기기 서버 시험.
- [ ] **Step 3: admin.rs `device_row`에 두 칸을 더해요.**
- [ ] **Step 4: 통과를 봐요.**
- [ ] **Step 5: logic 시험을 먼저 써요**
  - `deviceText({kind:'app', state:'approved', shared:false, app_version:'0.3.0'})` → `'폰 · 승인됨 · 앱 0.3.0'`
  - `pendingDevices(list)` → 대기 줄만, `requested_at` 늦은 것부터
- [ ] **Step 6: logic을 구현하고, view-settings.js를 고쳐요**
  - 대기가 있으면 맨 위에 `section.settings.wait-box`(카드, 주의 색)가 생겨요.
    - 제목: '승인 기다림 n'
    - 줄마다: 사람, 종류, 역할, 모델, 요청 시각(`fmtKst`)과 [승인]·[거절]
  - 대기가 있는 동안 10초마다 그 칸만 다시 읽어요. 화면을 떠나면(`root.isConnected` 거짓) 멈춰요.
  - ⑥ 표: 해제·거절 줄은 `details`('해제·거절된 기기 n') 안에 접어요.
- [ ] **Step 7: e2e** — 관리자 장면에서 대기 브라우저가 있을 때:
  - `.wait-box`에 사람 이름이 보여요.
  - [승인]을 누르면 칸이 사라져요.
  - 돌려서 통과를 봐요.
- [ ] **Step 8: 커밋** — `화면 U1: 기기 승인 기다림 칸 · 요청 시각 · 앱 판`.

### Task 6: 서버 상태 쉬운 말

**Files:** Modify `pc/logic.js`, `pc/view-status.js`, tests

**Interfaces — Produces:**
- `statusSummary(s) -> {level:'ok'|'warn'|'bad', text}`
  - 차례: 모드가 정상이 아님(bad) → 출퇴근 연결 안 됨(bad) → 업데이트 결과 `rolled_back`·`bad_signature`·`self_test_failed`(bad) → 남은 디스크 2048MB 아래(warn) → 전체 백업이 하루 넘음·실패(warn) → 스마트 앱 컨트롤 켜짐(warn) → 그 밖은 `{ok, '서버 정상'}`
- `updateResultText(code)`

| 코드 | 글 |
|---|---|
| `none` | 아직 없음 |
| `staged` | 새 판 받아 둠(다시 켤 때 바뀌어요) |
| `installed` | 새 판으로 바꿈 |
| `rolled_back` | 새 판이 안 돼서 이전 판으로 되돌림 |
| `bad_signature` | 서명이 맞지 않아 받지 않음 |
| `self_test_failed` | 새 판 점검 실패 |
| `skipped` | 이번에는 건너뜀 |
| 모르는 코드 | '알 수 없음' |

- `statusRows` 변경
  - 업데이트 줄은 `updateResultText`를 써요.
  - 줄을 더해요: '터널' = `cloudflared.service`를 '돌아가요·멈춤·없음·아직 몰라요'로 + 판, '드라이브' = `drive.free_mb` 남음 / `used_mb` 씀.
  - '출퇴근 연결' 실패 글에 영어 코드를 내지 않아요: '안 돼요'.

- [ ] **Step 1: 실패하는 시험** — 각 갈래 하나씩, 기존 `statusRows` 시험은 새 줄 수(15)로 고쳐요.
- [ ] **Step 2: 실패를 봐요.**
- [ ] **Step 3: 구현해요.** view-status.js는 맨 위에 `p.notice.${level}`로 종합 한 줄을 그려요. [오늘]의 `status` 카드도 `statusSummary`를 써요(Task 3 자리 고치기).
- [ ] **Step 4: 통과를 봐요.** e2e 관리자 장면에서 `.notice.ok`나 `.notice.warn`이 서버 상태 맨 위에 있는지 봐요.
- [ ] **Step 5: 커밋** — `화면 U1: 서버 상태 종합 줄과 쉬운 말`.

### Task 7: 자료 · 재고 현황 · 재고조사 고치기

**Files:** Modify `pc/logic.js`, `pc/view-salesdata.js`, `pc/view-stock.js`, `pc/view-stocktakes.js`, `pc/style.css`, tests, e2e

**Interfaces — Produces:**
- `runSummary(runs, nowMs) -> string`
  - 마지막으로 끝난 받기가 오늘이면: '오늘 9:15 받기 성공 · 달라진 것 12개'. 달라진 수는 그 받기 줄의 칸(약속 1-6의 이름을 view-salesdata의 `runOption`에서 확인)이에요.
  - 오늘이 아니면: '오늘은 아직 안 받았어요 · 마지막: 12월 16일 9:15 성공'
  - 받는 중이면: '받는 중이에요'
- `changeKindOf(line) -> '공시'|'출고가'|'새 단말'|'빠진 것'|'그 밖'`. 달라진 것 줄의 종류 칸을 view-salesdata의 `changesTable`에서 확인하고 묶어요.
- `monthMissingPlaces(places, stocktakes, nowMs) -> string[]`. Task 3과 같은 규칙이라, Task 3이 이 함수를 써요.

- [ ] **Step 1: 실패하는 시험** — 세 함수의 갈래마다 하나씩.
- [ ] **Step 2: 실패를 봐요.**
- [ ] **Step 3: 구현해요**
  - **view-salesdata**
    - 맨 위에 `p.sd-summary`(`runSummary`)를 둬요.
    - 칸 제목의 '부름'은 '받기'로 바꿔요. 지금 글을 `git grep -n 부름 -- inventory/server/pc`로 찾아요.
    - ② 달라진 것 위에 종류 단추 묶음(전체·공시·출고가·새 단말·빠진 것)을 둬요.
    - 맨 위에 칸 바로가기 단추 줄을 둬요. 누르면 그 `section`으로 `scrollIntoView`예요. 주소 `#`은 바꾸지 않아요(라우터가 다시 그리지 않게).
  - **view-stock**
    - 합계 줄 `tr.totals`를 `tbody` 맨 앞으로 옮겨요.
    - `thead th`는 `position: sticky; top: 0`이에요(style.css `table.stock thead th`).
    - 표는 `.scroll` 상자에 넣고, 상자의 `max-height`는 70vh예요.
  - **view-stocktakes**
    - 목록 위에 '이번 달 조사 안 한 매장: 창동 · 다산'(`monthMissingPlaces`)을 둬요. `/places`를 못 읽으면 줄을 빼요.
    - 조사 하나 보기의 '없는 것' 표에 '지금 상태' 칸을 둬요. 없는 것 번호를 500개까지 `/lookup`으로 한 번 부르고(받는 칸 이름은 view-lookup.js에서 확인), `unitStateText`로 써요.
    - 500개가 넘으면 앞 500개만 채우고 '앞 500대만 지금 상태를 봤어요'라고 적어요.
- [ ] **Step 4: 시험** — PC 논리 통과. e2e는 이 장면들을 봐요.
  - 자료 장면: `.sd-summary`가 보이고, 종류 단추 '공시'를 누르면 줄이 줄거나 같아요.
  - 재고 현황 장면: 첫 `tbody tr`이 `.totals`예요.
  - 재고조사 장면(있으면): '지금 상태' 머리가 있어요.
  - 돌려서 통과를 봐요.
- [ ] **Step 5: 커밋** — `화면 U1: 자료 요약 줄 · 재고 현황 합계 위로 · 재고조사 안 한 매장과 지금 상태`.

### Task 8: 폰 너비(390px)에서 가로 밀림 없애기

**Files:** Modify 표를 그리는 `pc/view-*.js`, `pc/style.css`, e2e

- [ ] **Step 1: e2e를 먼저 써요** — 관리자 페이지를 `setViewportSize({width: 390, height: 800})`로 바꿔요.
  - 메뉴의 모든 탭(`tabsFor('admin')`의 id 15개, 시험 안에 적어 둠)을 `location.hash`로 차례로 열어요.
  - 열 때마다 `.view`가 그려진 뒤 `document.documentElement.scrollWidth <= window.innerWidth + 1`인지 봐요.
  - [☰]을 누르면 `aside.side`가 보이고, 메뉴를 누르면 닫혀요.
  - 끝나면 1280으로 되돌려요.
- [ ] **Step 2: 실패를 봐요** — 넘치는 탭 이름이 나와요.
- [ ] **Step 3: 고쳐요**
  - 넘치는 표를 `h('div', {class: 'scroll'}, table)`로 감싸요. 탭 이름이 가리키는 파일만 고쳐요.
  - `.row`·`.bulk` 같은 줄은 `flex-wrap`이에요(이미 그렇다면 그대로).
  - 고정 넓이 칸은 `max-width: 100%`예요.
  - `dialog.naming`의 `min-width` 560은 `min(560px, 92vw)`로 바꿔요.
- [ ] **Step 4: 돌려요** — PC e2e 통과.
- [ ] **Step 5: 커밋** — `화면 U1: 390px 폰 너비에서 가로 밀림 없애기(넓은 표는 제 상자 안에서)`.

## 마무리

- [ ] 전체 PC 시험을 돌려요: PC 논리, t31, t30, `cargo test --locked --offline`(서버 전체, 로그는 작업 공간 파일로), PC e2e. 기대는 모두 통과예요.
- [ ] 작업 공간 화면 사진 도구로 1280·390 사진을 찍어 눈으로 봐요. 겹침, 넘침, 글 쪼개짐이 없는지 확인해요(사진은 저장소에 넣지 않아요).
- [ ] `git push`, CI 다섯 개 초록을 확인해요.
