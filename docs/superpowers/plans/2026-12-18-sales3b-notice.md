# 판매 ③-2 견적서·안내장 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 상담 값과 비공개 안내장 문구 파일로 견적서·고객 안내장·필수 동의서·카드 안내장을 PC에서 서식지와 같이(또는 따로) 인쇄해요.

**Architecture:** 서버는 문구 파일(`gp-notice`)을 서식지 위치표처럼 검사·저장·전달만 해요(DB 판 6의 `notice_kit` 한 줄). 화면은 순수 모듈 셋(`notice-kit.js` 검사·꾸미기·토큰, `notice-vals.js` 장 모형, `notice-draw.js` DOM)으로 같은 인쇄 층에 흐름 배치로 그려요.

**Tech Stack:** Rust(axum, rusqlite, serde_json) · 브라우저 ES 모듈(빌드 없음) · node:test · Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-18-sales3b-notice-design.md`

## Global Constraints
- 화면 금지어(t31 BANNED): innerHTML, outerHTML, insertAdjacentHTML, document.write, eval(, new Function, javascript:, http://, https://, <style, style=, srcdoc, setAttribute('on. CSP `script-src 'self'`.
- `h()` 허용 속성만(class, id, type, name, for, title, alt, src `/pc/…`, data-*, aria-*, role, disabled/checked/selected, value, on:{}). `hidden`은 직접 넣어요.
- 새 PC 파일은 `src/pc/files.rs`에 `pc_file!`로, 새 PC 주소는 `tests/t32_pc_registry.rs` ROUTES(+ ADMIN_ONLY/STAFF_OK)에.
- 문구 파일 한도: 256KB · num 0~10,000,000 · text 1,500자 · list 12개 × 600자 · v 1~40자 `[0-9A-Za-z._-]`.
- 오류 코드 `notice_no_kit` 404 · `notice_kit_bad` 400. 기록 `notice_kit` `{v, keys}`.
- 저장소에는 지어낸 문구만. 사본 문구·회사 이름 금지.
- 손님 값(이름·번호·주민번호·주소) 받지도 찍지도 않음.

## Review Focus
1. 문구 파일이 없거나 서버가 안 될 때 서식지 인쇄가 막히지 않아야 해요 → Task 5 e2e.
2. 토큰이 없는 값(0·빈 값)을 만나면 빈칸으로 그려야 해요(“0일”·“undefined”가 찍히면 안 돼요) → Task 2 시험.
3. 통신사 값이 없으면 `*`로, 둘 다 없으면 빈 것으로 → Task 2 시험.
4. 금액·날짜가 화면 견적과 같아야 해요(할부원금·월 할부금·당월 일할·D+n 날짜) → Task 3 시험.
5. 글이 길어 장을 넘치면 묻고, [아니요]면 인쇄하지 않아요 → Task 5 e2e.

---

### Task 1: 서버 문구 파일 저장·주소

**Files:**
- Create: `src/notice/mod.rs`, `src/notice/kit.rs`, `src/notice/api.rs`, `pc/test/notice-kit.json`, `pc/test/notice-kit-check.json`, `tests/t91_notice_kit.rs`
- Modify: `src/db/schema_v6.sql`, `src/db/schema.rs`(TRACKED_V6 넷), `src/limits.rs`(NOTICE_*), `src/events.rs`(NOTICE_KIT), `src/error.rs`(코드 둘), `src/lib.rs`(mod), `src/pc/mod.rs` 또는 라우터(주소 둘), `src/forms/api.rs`(status `notice`), `tests/t83_forms_schema.rs`, `tests/t03_db.rs`(코드 목록), `tests/t32_pc_registry.rs`

**Interfaces:**
- Produces: `notice::kit::check(text:&str) -> Result<NoticeInfo{v, keys}, KitFault>`(같은 `KitFault`), `notice::kit::ITEMS: [(&str, Kind)]`, `GET /pc/api/notice/kit?have=` → `{v, tag, same}|{v, tag, kit_text}`, `PUT /pc/api/notice/kit` → `{v, keys}`, `GET /pc/api/forms/status` `.notice`.

- [ ] 시험 먼저: `check_matches_shared_cases`(정답 파일 줄 20개 넘게), `put_then_get_with_tag`, `have_same`, `no_kit_404`, `staff_cannot_put`, `status_has_notice`, `put_records_event_without_text`, `too_large_413`, `schema_v6_has_notice_kit`.
- [ ] RED 확인: `cargo test --test t91_notice_kit` 컴파일 실패.
- [ ] 구현(서식지 `src/forms/{kit,store,api}.rs`를 본떠요. 검사 차례: JSON → 객체 → kind → 모르는 맨 위 열쇠 → v → vals 객체 → 항목 이름 차례로(이름 → 통신사 객체면 열쇠 차례로 통신사 열쇠 → 종류·한도)).
- [ ] GREEN: t91 · t83 · t03 · t32 · t85.
- [ ] 커밋.

### Task 2: `notice-kit.js` 검사·꾸미기·토큰

**Files:** Create `pc/notice-kit.js`, `pc/test/notice-kit.test.mjs`; Modify `src/pc/files.rs`.

**Interfaces:**
- Produces: `NOTICE_ITEMS`(이름→'num'|'text'|'list'), `NOTICE_MSG`, `checkNotice(obj) → {field,msg}|null`(서버 차례 + 토큰·꾸미기, `js_only` 줄), `nv(kit, name, car)`(통신사 → `*` → undefined), `fill(text, ctx) → 줄[]`: 줄 = `{small:bool, parts:[{s, red, b, mark, u, blank}]}`, `ctx = {kit, car, adm, today, store, carName, card:{…}}`.

- [ ] 시험 먼저: `check_matches_shared_cases`, `marks_nest`, `small_lines`, `tokens_dates`(D+, d+, +1), `missing_number_is_blank`, `car_fallback_star`, `text_token_one_level`, `unknown_token_fault`, `unpaired_mark_fault`.
- [ ] RED → 구현 → GREEN(`node --test pc/test/notice-kit.test.mjs`) → 커밋.

### Task 3: `notice-vals.js` 장 모형

**Files:** Create `pc/notice-vals.js`, `pc/test/notice-vals.test.mjs`.

**Interfaces:**
- Consumes: Task 2 `nv`, `fill`.
- Produces: `NOTICE_DOCS = [['est','견적서'],['n1','고객 안내장'],['n3','필수 동의서'],['card','카드 안내장']]`, `noticeDefault(input) → keys`, `noticeShow(input) → keys`(보일 체크), `noticeModel(input, kit, keys) → [{key, title, car, blocks:[…]}]`. `input = {mode, cur, S, D, planRow, card, dev, detail, quote:{cardM, cardDisc}, usim, store:{name, seller, phone, on}, today}`.

- [ ] 시험 먼저: `est_money_rows`(사본 식: 할부수수료 = max(0, m×n − P), 월 요금 = fee − disc), `est_bill_prorate`(당월 남은 날 일할), `est_tip_dates`, `n1_plan_highlight`, `n1_mine_adds`, `card_dc_and_partner`, `wired_card_issue_only`, `no_customer_keys`, `default_keys`.
- [ ] RED → 구현 → GREEN → 커밋.

### Task 4: `notice-draw.js` · CSS

**Files:** Create `pc/notice-draw.js`; Modify `pc/style.css`, `src/pc/files.rs`.

**Interfaces:** Produces `drawNotice(root, model) → {pages, over:[장 이름]}`, `overText(names)`.

- [ ] e2e로 확인(Task 5와 같이): 장 수·장 제목·손님 값 없음·넘침.
- [ ] 커밋은 Task 5와 같이.

### Task 5: 인쇄 흐름

**Files:** Create `pc/notice-print.js`; Modify `pc/forms-print.js`(체크 넷, n장, 같이 그리기), `pc/forms-draw.js`(`printNow`가 `img.ep-img`도 기다리되 묻지 않음), `pc/view-slip.js`(단추), `pc/view-consult.js`(`formsInput`에 `quote`·`detail`), `pc/e2e/pc.e2e.cjs`, `pc/test/*`.

**Interfaces:** Produces `loadNotice() → kit|null`(캐시·`have`), `openNotice(input) → Promise`, `noticeBlock(input, kit) → {el, keys()}`(인쇄 창 안 체크 넷).

- [ ] e2e 먼저: 문구 넣기 → 인쇄 창 체크 넷 → 인쇄 층에 서식지 뒤 장 · 손님 이름 없음; 따로 단추; 문구 없을 때 한 줄; 넘침 물음 [아니요].
- [ ] RED → 구현 → GREEN → 커밋.

### Task 6: [자료] → [서식지] "안내장 문구" 상자 · 안내서

**Files:** Modify `pc/view-forms.js`, `pc/e2e/pc.e2e.cjs`, `docs/판매3-안내.md`.

- [ ] e2e 먼저: 관리자 파일 넣기(틀린 파일 → 어디가 틀렸는지), 상태 줄, 미리 보기.
- [ ] RED → 구현 → GREEN → t57 → 커밋.

### Task 7(작업 공간, 저장소 밖): 바꾸개 · 견주개 · 진짜 문구 파일
- 사본 탭 값 + 코드 문단 → `gp-notice`, `checkNotice`·서버 검사 통과, 견주개로 장 글자 견주기, 결과 수만 원장에.
