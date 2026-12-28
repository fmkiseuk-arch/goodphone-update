# 굳폰 재고 2단계 계획 2D: 서버 판 0.2.0 · 2단계 안내서 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 2단계(판매·이동·재고조사·현황)를 매장에 켜는 날, 서버가 저절로 새 판으로 바뀌고 사장님·직원·개통실이 안내서 하나만 보고 쓸 수 있게 해요.

**Architecture:** 서버 판 번호를 `0.2.0`으로 올려요(업데이트는 판 번호가 지금보다 높을 때만 받아요. 1단계 설치 꾸러미가 `0.1.0`이라 2단계도 `0.1.0`이면 받지 않아요). 안내서는 새 파일 하나(`inventory/docs/2단계-안내.md`: 올리는 순서 · 앱 · PC 화면 · 켜는 날 확인)이고, 1단계 안내서·README는 그 파일로 가는 한 줄만 더해요. 안내서의 **[단추]** 이름은 시험이 화면 코드에서 찾아 봐요.

**Tech Stack:** 지금 것 그대로(Rust 서버 시험 · 노드 `node:test`). 새 패키지는 없어요.

**Spec:** [`docs/superpowers/specs/2026-12-15-inventory-stage2-design.md`](../specs/2026-12-15-inventory-stage2-design.md) 13장 4번("2D 안내서: 앱 안내와 설치 안내(업데이트 방법)에 2단계 쓰는 법을 넣어요"), 화면은 2B·2C가 만든 그대로.

**이 계획이 만들지 않는 것:** 진짜 주소 APK·서버 zip을 만들어 드라이브에 올리기(사장님이 1단계를 며칠 돌린 뒤 여쭤서), 3단계(폰클 양식).

## Global Constraints

- 공개 저장소예요. 안내서에 진짜 주소·IMEI·일련번호·직원 이름을 넣지 않아요. 예시 번호는 `0000001` 꼴, 주소는 `inv.example.com`만.
- 안내서 말: 쉬운 한국어 해요체. 누를 단추는 **[이렇게]**. 화면에 없는 단추 이름을 지어내지 않아요(Task 2 시험이 봐요).
- 1단계 설치 안내(`1단계-설치-안내.md`)의 절 제목·차례는 바꾸지 않아요(t57이 고정). 금지 말(`cargo`·`터미널`·`명령 프롬프트`·`update_key`·`powershell`)과 주소 규칙은 새 안내서에도 지켜요.
- 릴리스·태그를 만들지 않고 `upload` 가지를 쓰지 않아요. 올리는 곳은 `ccr-880a1e86-rwmdpf`뿐.
- `goodphone-client`·`goodphone-core`에 `cargo fmt`를 돌리지 않아요. `inventory/server` 안의 `cargo fmt`는 괜찮아요.
- 시험 명령: 서버 `cd inventory/server && cargo test --locked --offline --no-fail-fast > LOG 2>&1`(끝 `test result` 줄 합), 화면 정적 `cd inventory/app && node --test ui-test/static.test.mjs`, PC `cd inventory/server && node --test pc/test/logic.test.mjs` · `node pc/e2e/pc.e2e.cjs`.
- 커밋: Task마다 하나, 한국어, `Tests:` 줄, 세션 꼬리말. `git add`는 적은 경로만.

## Review Focus

1. 올리는 순서: 앱 0.2.0을 서버보다 먼저 깔면 [찍어서 처리]가 1단계 서버에 없는 주소를 불러요 → 안내는 **서버 먼저, 앱 다음, 최소 앱 버전은 맨 끝**이어야 해요.
2. 앱을 지우고 새로 깔라는 말이 어디에도 없어야 해요(보내기 대기가 사라져요). 늘 "지우지 말고 그 위에".
3. 화면이 하지 않는 것을 약속하는 말: 계산하는 확인할 것(고객분출 4일·이동 24시간·매장 바꿈)에는 [확인했어요]가 없고, 매장 바꿈은 14일 동안 제목 수에 남아요. 재고조사는 보내기 대기에 들어가지 않아요(못 닿으면 나중에 [끝내기]를 다시).
4. 판 번호를 올려도 1단계 업데이트·되돌리기 시험이 '지금 판'을 글자로 박아 둔 곳에서 깨지지 않아야 해요.
5. 안내서의 PC 메뉴 길(`[탭 → 칸]`)과 단추 이름이 실제 화면 글과 같아야 해요.

---

### Task 1: 서버 판 0.2.0

**Files:** Modify `inventory/server/Cargo.toml`, `inventory/server/Cargo.lock`(이 꾸러미 한 줄), `inventory/server/tests/t01_smoke.rs`, 지금 판을 글자로 박은 시험들(전체 시험이 알려 줘요), `inventory/docs/1단계-설치-안내.md`(문제 해결 표의 "지금 판(0.1.0)"), `inventory/server/tests/t57_guide.rs`(그 글을 보는 곳이 있으면).

- [ ] **Step 1:** `t01_smoke.rs`의 판 시험을 `assert_eq!(goodphone_server::server_version(), "0.2.0");`로 바꿔요.
- [ ] **Step 2:** `cargo test --locked --offline --test t01_smoke` → FAIL(`"0.1.0"` ≠ `"0.2.0"`).
- [ ] **Step 3:** `Cargo.toml` `version = "0.2.0"`, `Cargo.lock`의 `goodphone-server` 판 한 줄.
- [ ] **Step 4:** 서버 전체 시험. '지금 도는 판'을 `0.1.0`으로 박은 시험(시험 exe가 답하는 판, 같은 판이라 받지 않음 등)은 `0.2.0`으로, 그 아래·위 판(`0.0.9`·`0.1.1`)은 뜻이 같게(`0.1.9`·`0.2.1`) 바꿔요. 앱 판(`X-Gp-App-Version`·`min_app_version`)의 `0.1.0`은 그대로예요. 바꾼 파일마다 `Ruling:` 한 줄.
- [ ] **Step 5:** 설치 안내 문제 해결 표의 "지금 판(0.1.0)은" → "지금 판(0.1.0·0.2.0)은". t57 `guide_has_no_terminal`·`guide_has_only_fake_hosts`·절 차례가 그대로 통과.
- [ ] **Step 6:** 서버 전체 · PC logic · PC E2E 통과 → 커밋 `chore(server): 판 0.2.0 — 1단계 꾸러미(0.1.0)보다 높아야 업데이트가 받아요`.

### Task 2: 2단계 안내서

**Files:** Create `inventory/docs/2단계-안내.md`. Modify `inventory/app/ui-test/static.test.mjs`(시험 더하기), `inventory/README.md`(안내서 줄), `inventory/docs/1단계-설치-안내.md`('평소에는'에 한 줄), `inventory/docs/1단계-앱-안내.md`(맨 위에 한 줄), `inventory/server/tests/t57_guide.rs`(꼭 들어갈 말에 `2단계-안내.md`).

- [ ] **Step 1: 시험 먼저** — `static.test.mjs`에 `stage2_guide_*` 시험들:
  - `stage2_guide_buttons_exist`: 안내서의 모든 `**[…]**`(→가 있으면 마디마다)가 화면 글 모음(`app/ui/index.html` · `app/ui/inv/*.js` · `app/client/src/*.rs` · `server/pc/*.js`)에 그대로 있어요.
  - `stage2_guide_pc_paths`: `PC **[탭 → 칸]**` 꼴은 1단계 시험과 같은 규칙(탭은 `label: '…'`, 칸은 `section('…'`)으로 봐요.
  - `stage2_guide_order`: '올리기' 절에서 서버(`지금 업데이트`) → 앱(`0.2.0`) → `최소 앱 버전` 차례. `지우지 말고`가 있고 `앱을 지우고`·`삭제 후`가 없어요.
  - `stage2_guide_promises`: 화면 글 그대로 — `서버에 못 닿았어요. 판매(개통)만 할 수 있어요`(act.rs에도 있음), `보내기·고객분출은 개통실 확인 뒤에 할 수 있어요`, `앱을 업데이트해 주세요`(index.html), `14일`, `[확인했어요]가 없어요`, 재고조사는 `[끝내기]를 다시`.
  - `stage2_guide_clean`: 1단계 금지 말·주소 규칙(호스트는 `127.0.0.1`·`inv.example.com`·`example.com`만, 15자리 넘는 숫자 없음).
- [ ] **Step 2:** `node --test ui-test/static.test.mjs` → 새 시험 FAIL(파일 없음).
- [ ] **Step 3:** 안내서를 써요. 절: `# 굳폰 재고 2단계 안내 (서버 0.2.0 · 앱 0.2.0)` · `## 1. 2단계로 올리기 (이 순서대로)` · `## 2. 앱: 찍어서 처리` · `## 3. 앱: 받을 이동 · 모델 찾기` · `## 4. 앱: 재고조사` · `## 5. 앱: 보내기 대기(판매·이동)` · `## 6. PC 화면` · `## 7. 켜는 날 확인`. 내용은 설계 4·6·7·8·9·10장과 화면 글 그대로.
- [ ] **Step 4:** 링크 줄: README · 1단계 설치 안내 '평소에는' · 1단계 앱 안내 맨 위. t57 꼭 들어갈 말에 `2단계-안내.md`.
- [ ] **Step 5:** 화면 정적 · t57 · 서버 전체 통과 → 커밋 `docs(inventory): 2단계 안내서 — 올리는 순서·앱·PC·켜는 날 확인`.

### Task 3: 새 눈 검토 · 올리기

- [ ] 읽기만 하는 새 검토자에게 안내서와 화면 코드를 맞춰 보게 해요(Review Focus 1~5). Critical·Important는 시험 먼저 고치고, Minor는 기록해요.
- [ ] 서버 전체 · 화면 정적 · PC 시험 → `ccr-880a1e86-rwmdpf`에 올리고 사장님께 쉬운 말로 알려요.
