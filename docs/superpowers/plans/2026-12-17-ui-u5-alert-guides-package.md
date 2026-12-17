# 화면 U5: 승인 기다림 알림 · 안내서 고치기 · 0.4.0 설치 꾸러미 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 새 기기(가게 폰·PC 브라우저)가 승인을 기다리기 시작하면 사장님 텔레그램으로 알리고, 안내서를 U1~U4 화면에 맞게 고치고, 서버 0.4.0으로 올려 설치 꾸러미(서명 서버 꾸러미·진짜 주소 가게 앱·출퇴근 코드·지시서)를 드라이브에 내요.

**Architecture:** 서버는 기기가 새로 `pending`이 되는 트랜잭션에서 그 사람 이름을 들고 나와, 답 뒤에 `lockout::spawn_alert(st, "device_wait", Some(name), None)`로 보내요(지금 `new_browser`와 같은 길). 출퇴근 입구는 `INV_ALERT_`에 `device_wait`(글·하루 10번)를 더해요. 안내서는 글만 고치고 정적 시험이 화면 글과 맞는지 붙잡아요. 판 올리기는 `57479cc`(0.3.0)와 같은 꼴이에요.

**Tech Stack:** Rust(axum·rusqlite) 서버, Apps Script(ES5) 출퇴근 코드 + node 시험, 마크다운 안내서 + node 정적 시험, GitHub Actions 서명 꾸러미, Android APK 빌드 스크립트.

**Spec:** docs/superpowers/specs/2026-12-17-ui-redesign-design.md (5-7의 `device_wait` 줄과 그 아래 글, 5-8의 U5 줄, 10의 '설치 날과 겹쳐요')

## Global Constraints

- 알림 글(출퇴근이 만듦): `재고: 새 기기가 승인을 기다려요({name})`, 하루 10번(한국 날짜, 전체 합), 서버가 보낼 수 있음(`srv: true`), 칸 `name`.
- 글은 입구가 `code`로 만들어요. 서버는 글을 보내지 않아요(약속 1-12). `name`은 명단 이름 그대로예요(`관리자`는 `new_browser`에서만).
- 알림은 트랜잭션이 끝난 뒤 `spawn_alert`로 보내요. 못 보내도 로그인 답은 그대로예요.
- Code.gs는 ES5(백틱 없음), 고친 뒤 `node attendance/build.js`.
- 안내서 금지어: "cargo", "터미널", "명령 프롬프트", "update_key", "powershell". 주소는 127.0.0.1 · inv.example.com · example.com만. 15자리 넘는 숫자, `gpinv1.`, 64자리 hex 없음.
- 진짜 주소(사장님 도메인)는 저장소에 쓰지 않아요. 진짜 주소 APK는 커밋하지 않아요.
- GitHub Release·태그 만들지 않음, `upload` 가지 밀지 않음, release.yml 건드리지 않음.
- 서버 시험은 `--no-fail-fast`, `CARGO_INCREMENTAL=0`. t04·t06·t50은 rustfmt 하지 않아요.
- 커밋은 한국어, `Tests:` 줄, 끝에 Co-Authored-By·Claude-Session 줄.

## Review Focus

- 같은 사람이 대기 중인 같은 폰으로 로그인을 거듭 눌러요 → 알림은 처음 대기에 들어갈 때 한 번만 가요(Task 1 시험).
- 대기 중인 폰에 다른 사람이 로그인해요 → 그 사람의 새 대기라 그 이름으로 한 번 더 가요(Task 1 시험).
- 해제된 기기(폰·브라우저)가 다시 로그인해서 대기로 돌아가요 → 새 대기라 알림이 가요(Task 1 시험).
- 출퇴근 코드를 0.4.0으로 안 바꾼 채 서버 0.4.0이 먼저 돌아요 → 입구가 `bad_alert_code`로 거절해도 로그인은 `pending`으로 답하고 로그 한 줄만 남아요(Task 1 시험: 가짜 입구가 그 코드를 거절할 때). 지시서는 출퇴근 코드를 서버보다 먼저 바꾸게 써요.
- 하루에 새 기기 11대째 → 텔레그램은 10번까지만(Task 2 시험).

---

### Task 1: 서버 `device_wait` 알림

**Files:**
- Modify: `inventory/server/src/door/fake.rs` (`alert`: `device_wait`은 `name` 필요, `n` 없음. 거절 코드 목록을 바꾸는 시험 손잡이 하나)
- Modify: `inventory/server/src/auth/login.rs` (`Decided::Wait`에 알릴 이름, `answer`에서 `spawn_alert`)
- Modify: `inventory/server/src/pc/login.rs` (`pc_device`가 새로 넣었는지 알려 주고, `pair`의 새 대기·해제→대기에 알릴 이름, `answer`에서 `spawn_alert`)
- Test: `inventory/server/tests/t04_door.rs`, `inventory/server/tests/t08_login.rs`, `inventory/server/tests/t20_pc_login.rs`

**Interfaces:**
- Produces: 입구 알림 코드 `device_wait`(칸 `name`), `Decided::Wait { ticket, alert: Option<String> }`(앱), `Decided::Wait { ticket: String, alert: Option<String> }`(PC), `pc_device(...) -> rusqlite::Result<(i64, String, bool)>`(셋째 = 이번에 새로 넣음).
- Consumes: `lockout::spawn_alert`, `TestServer::settle_alerts`, `FakeDoor::alerts`.

- [ ] **Step 1: 시험 쓰기**
  - t04 `fake_alert_device_wait_needs_a_roster_name`: `device_wait` + 명단 이름 → `Ok(true)`, `alerts()`에 `("device_wait", Some(이름), None)`. 이름 없음 · 명단에 없는 이름 · `관리자` → 받지 않음(`Unreachable`, 적지 않음).
  - t08 `second_phone_wait_tells_the_owner_once`: 내 폰이 있는 사람이 둘째 폰으로 로그인 → `device_wait` 1개(그 이름). 같은 폰으로 다시 로그인(새 대기표) → 그대로 1개. 첫 폰 로그인·공용 폰·승인된 내 폰 다시 로그인 → 늘지 않음. 대기 중인 그 폰에 내 폰이 있는 다른 사람이 로그인 → 그 사람 이름으로 1개 더. 해제한 폰에 다시 로그인해서 대기 → 1개 더.
  - t08 `wait_answer_does_not_depend_on_the_alert`: 가짜 입구가 `device_wait`을 거절하게 두고 둘째 폰 로그인 → 200 `pending`, 대기표 있음.
  - t20 `new_pc_browser_wait_tells_the_owner`: 개통실·직원 새 브라우저 로그인 → `device_wait` 1개(그 이름). 같은 브라우저 다시 로그인(아직 대기) → 그대로. 승인 뒤 로그인 → 그대로(`new_browser`는 지금처럼). 해제 뒤 다시 로그인 → 1개 더. 관리자 로그인은 `device_wait` 없음.
- [ ] **Step 2: 돌려서 실패 보기** — `cargo test --locked --offline --test t04_door --test t08_login --test t20_pc_login` → 새 시험이 `device_wait` 0개(또는 `bad_alert_code`)로 실패.
- [ ] **Step 3: 만들기** — 위 Interfaces 꼴로. 앱은 `fresh()`가 `pending`을 고른 때만 `alert = Some(person.name)`, `("pending", same_person)`은 `None`. PC는 `pc_device`가 새로 넣은 `pending`과 `released → pending`일 때만 `Some(name)`.
- [ ] **Step 4: 돌려서 통과 보기** — 같은 명령 → 통과. 다른 알림 수를 세던 시험이 깨지면 그 시험은 코드로 거르게 고치고 원장에 적어요.
- [ ] **Step 5: 커밋**

### Task 2: 출퇴근 입구 `device_wait` + 약속 문서

**Files:**
- Modify: `attendance/Code.gs` (`INV_ALERT_`에 한 줄), `attendance/dist/*`(build.js가 만듦)
- Modify: `docs/superpowers/specs/2026-12-04-inventory-stage1-contracts.md` (1-12 서버 표에 한 줄)
- Test: `attendance/test/f9-inventory-door.test.js`

**Interfaces:**
- Produces: `INV_ALERT_.device_wait = { t: '재고: 새 기기가 승인을 기다려요({name})', cap: 10, srv: true, need: ['name'] }`.

- [ ] **Step 1: 시험 쓰기** — `ALERTS` 표에 `['device_wait', '재고: 새 기기가 승인을 기다려요({name})', 10, true, ['name']]`, 줄 수 시험 15 → 16(시험 이름의 '열다섯'도 '열여섯'). 새 시험 `alert: device_wait은 명단 이름만, 하루 10번(관리자·없는 이름은 bad_request)`: 10번 `sent: true`, 11번째 `false`, 다음 날 다시 `true`, 글은 `재고: 새 기기가 승인을 기다려요(김시험) (코드: device_wait)`.
- [ ] **Step 2: 돌려서 실패 보기** — `cd attendance && node --test test/f9-inventory-door.test.js` → 새 줄 때문에 실패.
- [ ] **Step 3: 만들기** — Code.gs 한 줄, `node attendance/build.js`, 약속 표 한 줄(서버가 보내는 때: "새 기기(가게 폰·PC 브라우저)가 승인 대기에 들어감(화면 U5)", 상한 10).
- [ ] **Step 4: 돌려서 통과 보기** — `cd attendance && node --test test/*.test.js` → 모두 통과.
- [ ] **Step 5: 커밋**

### Task 3: 안내서 고치기

**Files:**
- Modify: `inventory/docs/1단계-앱-안내.md`, `inventory/docs/2단계-안내.md`, `inventory/docs/판매1-안내.md`, `inventory/docs/1단계-설치-안내.md`(화면을 말하는 곳만)
- Test: `inventory/app/ui-test/static.test.mjs`

**Interfaces:**
- Consumes: Task 2의 알림 글, 지금 PC·앱 화면 글.

- [ ] **Step 1: 시험 쓰기** — `ui_guides_match_u4_screens`: (1) 안내서의 `device_wait` 글은 Code.gs `device_wait`의 `t`에서 `({name})`을 뺀 앞부분을 그대로 담아요. (2) 안내서 네 개에서 따옴표로 든 앱 단추 `[하던 일]`·`[이어 하기]`·`[없는 것 다시 찾기]`·`[찾은 것 알리기]`·`[담기]`·`[한 번에 복사]`가 앱 화면 파일(index.html + ui/inv/*.js)에 있어요. (3) 안내서에 '0.3.0'이 남아 있지 않고 가게 앱 판은 '0.4.0'이에요. (4) 점검이 찾은 옛 글(원장에 적은 목록)이 안내서에 없어요.
- [ ] **Step 2: 돌려서 실패 보기** — `cd inventory/app && node --test ui-test/static.test.mjs` → 새 시험 실패.
- [ ] **Step 3: 고치기** — 점검 결과(원장의 목록)대로 화면 설명을 고치고, U1~U4의 새 기능을 짧게 더해요. 승인 기다림 알림은 '기기 승인' 설명 곁에 한 줄.
- [ ] **Step 4: 돌려서 통과 보기** — `node --test ui-test/*.test.mjs` 통과, 서버 `cargo test --locked --offline --test t57_guide` 통과, PC `node --test pc/test/*.test.mjs` 통과.
- [ ] **Step 5: 커밋**

### Task 4: 서버 판 0.4.0

**Files:**
- Modify: `inventory/server/Cargo.toml`, `inventory/server/Cargo.lock`, `inventory/server/tests/t01_smoke.rs`, `t41_update_fetch.rs`, `t42_launcher.rs`, `t43_switch.rs`, `t47_real_ops.rs`

- [ ] **Step 1: 시험 쓰기** — t01 `server_version() == "0.4.0"`, 그리고 `57479cc`와 같은 꼴로 '지금 판'·'새 판'·'옛 판' 글을 한 칸씩 올려요(0.3.1→0.4.1, 0.3.0→0.4.0, 0.2.9→0.3.9). t30의 앱 판 `'0.3.0'`은 앱 판이라 그대로예요.
- [ ] **Step 2: 돌려서 실패 보기** — `cargo test --locked --offline --test t01_smoke` → 0.3.0 ≠ 0.4.0.
- [ ] **Step 3: 만들기** — Cargo.toml `version = "0.4.0"`, Cargo.lock의 goodphone-server 판.
- [ ] **Step 4: 돌려서 통과 보기** — 서버 전체 `CARGO_INCREMENTAL=0 GP_REQUIRE_NODE=1 cargo test --locked --offline --no-fail-fast` 통과.
- [ ] **Step 5: 커밋하고 밀기** — CI 다섯 개(시험 ubuntu·windows, 앱 논리, 윈도우 서비스, 서명한 꾸러미)가 초록인지 봐요.

## 설치 꾸러미 0.4.0 (저장소 밖, 마지막에)

- 서명 꾸러미: Task 4 커밋의 CI '서명한 꾸러미' 결과물(exe.gz·json·zip)을 받아 서명·sha·크기·zip 안 exe 같음을 확인 → 드라이브 [재고 서버 업데이트]에 올려요. exe.gz는 7MB 아래.
- 가게 앱: 진짜 주소로 `build-apk.sh --arm64` → 인증서가 0.3.0과 같은지, versionCode, 크기(7,400,000바이트 아래) 확인 → 드라이브. 저장소에는 넣지 않아요.
- 출퇴근 코드: `attendance/dist`의 0.4.0 코드를 드라이브에.
- 지시서 + 설치 안내: 0.3.0 문서를 바탕으로 0.4.0 판을 새 구글 문서로(출퇴근 코드를 서버보다 먼저 바꾸기, 가게 앱 0.4.0 깔기, 실기기 뒤로 가기 확인, 승인 기다림 알림 확인). 옛 문서는 사장님 허락 전에는 휴지통에 넣지 않아요.
- 사장님께 한국어로 보고.
