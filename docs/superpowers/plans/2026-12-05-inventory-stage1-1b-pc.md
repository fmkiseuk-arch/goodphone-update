# 굳폰 재고 1단계 계획 1B: PC 화면과 PC API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 개통실·관리자가 쓰는 PC API(`/pc/api`, `/pc/photos`)와, 같은 exe에 든 PC 화면(`/pc`)을 1A 서버 위에 만들어요. 로그인부터 확인 대기 목록·묶음 보기·이름 붙이기·[확인]까지 브라우저에서 돼요.

**Architecture:** `src/pc/` 모듈 하나가 `/pc/api`를 맡아요. 1A의 API 층(`api_scope`, 404·405 JSON)을 그대로 두르고, 처리기 첫 인자인 PC 문지기(`Guard`)가 Origin → 쓰기 멈춤 → 쿠키 세션 → 역할 차례로 봐요.
값을 바꾸는 요청은 모두 쓰기 트랜잭션 하나에서 값과 기록(`events`)을 같이 남기고, 상태 화살표는 1A의 `arrows::apply`를 불러요(권한·조건·사유는 1B가 먼저 봐요).
화면은 `inventory/server/pc/`의 평범한 ES 모듈(빌드 없음, 패키지 없음)이고 `include_bytes!`로 exe에 들어가요. 글은 모두 `textContent`로 그려요.

**Tech Stack:** 1A와 같아요(Rust 1.97.0 · tokio 1.54.1 · axum 0.8.9 · rusqlite 0.43.0 · serde_json …) + `jpeg-decoder 0.3.2`·`jpeg-encoder 0.7.1`(미리 보기만, Task 10) · `qrcodegen 1.8.0`(앱 주소 QR만, Task 12) · 화면은 브라우저의 ES 모듈 · Node v22 `node --test`(패키지 없음) · Playwright(이미 깔린 Chromium, `require('playwright')`, 로컬에서만).

**Spec:** 뜻은 설계 `docs/superpowers/specs/2026-12-03-inventory-stage1-server-design.md`(4-1·4-4·5-5·6장·7장·8장·9-4·9-5·11-2·11-5·11-6·13장 'PC 화면'), 모양은 약속 `docs/superpowers/specs/2026-12-04-inventory-stage1-contracts.md`(0-2·0-3·0-5·1장·2-7~2-13·3-2·3-5·4-1·4-2·4-8). 둘이 다르면 설계가 맞아요. 1A가 만든 코드(`inventory/server/`)가 1A 계획 글과 다르면 코드가 맞아요. 1A의 Task 13~18은 Interfaces의 이름으로만 써요.

**이 계획이 만들지 않는 것**(먼저 만들지 마세요)

| 무엇 | 어느 계획 |
|---|---|
| 윈도우 서비스·시작 프로그램, 설치 화면(47181)과 `public_url` 넣기, 업데이트와 [지금 업데이트]가 실제로 하는 일, 백업·되살리기와 그 숫자, 연결 프로그램(`cloudflared`) 돕기 | 3 (앱 주소 QR은 1B예요: Task 12의 `GET address-qr.svg`, Task 15의 [설정 → 앱 주소]. 1B는 `GET status`·`POST update-now`·`notices`에 자리 `Ops`를 두고 기본값은 '아직 몰라요'예요, Task 12) |
| 안드로이드 앱 | 4 |
| 출퇴근 입구 스크립트 | 2 (끝남. 약속 3장이 그 모양이에요) |

**설계·약속·1A 코드가 어긋나거나 비어 있던 곳과 고른 읽기**

| 곳 | 고른 읽기 |
|---|---|
| 관리자 잠금: 설계 4-4 '(기기)마다 5번' · 약속 2-8 '(관리자, 브라우저 번호)' | 같은 것으로 봐요: `who = 관리자`, `device_key = 브라우저 번호` |
| 번호 찾기: 설계 8 '칸에 한 줄에 하나' · 약속 2-12 `{numbers[]}` | 화면이 줄을 나눠 목록으로 보내고(`splitNumbers`), 서버가 다시 맞춰요 |
| 첫 개통실 브라우저는 '설치 때 관리자가 같이 등록'(설계 4-4) | 설치 화면은 계획 3. 1B에서는 관리자가 아무 브라우저에서 로그인해 [설정 → 폰·브라우저]에서 [승인]해요 |
| `session.public_url`은 '주소 QR에 써요'(약속 2-7) · '앱 주소 바꾸기 QR(PC 화면이 띄워요)'(약속 4-2 [정함]) · 'PC 화면의 QR 또는 입력'(설계 11-2) | 1B가 만들어요. 서버가 `public_url` 글 그대로를 `qrcodegen`으로 SVG(`rect`·`path`만)로 그려 `GET /pc/api/address-qr.svg`로 주고(Task 12), [설정 → 앱 주소]가 같은 출처 `<img>`로 띄워요(Task 15. 같은 출처라 CSP의 `default-src 'self'` 안이에요. 따로 `img-src`를 두지 않아요) |
| `GET status` = '4-8의 상태 칸 + …'(약속 2-13) | `reason`은 빼고(올릴 때의 까닭이라서) `sent_at`은 답한 때예요. 계획 3이 채울 칸은 `null`·`"none"`·`[]`이에요 |
| 관찰 기록의 `events.unit_id`는 `NULL`(1A 코드) | 살아 있는 폰은 `data.have.unit_id`, 번호는 `data.brand`·`data.number`로 찾아요 |
| 명단 사본 `local_kv.roster.at`(1A) · `fetched_at`(약속 2-7) | 답에서 이름만 `fetched_at`으로 바꿔요 |
| `arrows::apply`는 `reason: None`도 받아요(1A) | 1B가 [반려]·[빼기]·되돌리기 셋 다 사유 1~200자를 꼭 받아요(설계 6-2 '반려(사유)'·'빼기(사유)', 6-4) |
| 쓰기 멈춤 때 `POST logout`도 쓰기(약속 1-10) | 503이지만 그 답에도 쿠키를 지우는 `Set-Cookie`를 붙여요(DB는 그대로, 12시간 뒤 끝나요) |
| 지시의 '/pc/api의 draining fallback' | 1A처럼 본문을 64MB까지 읽어 버리는 404·405 처리, 그리고 문지기가 거절하기 전에 본문을 읽어 버리는 것으로 읽어요. `/pc/api`에는 켠 뒤 `busy` 문이 없어요(약속 3-1은 앱 API만) |
| 1A 전체 제약 '새 크레이트 금지' · 약속 2-7 미리 보기 · 약속 4-2 주소 QR | `jpeg-decoder`·`jpeg-encoder`(Task 10)와 `qrcodegen`(Task 12) 셋만 더해요. 판은 `cargo search`·`cargo info`로, 윈도우는 크레이트마다 한 번의 `cargo check --target x86_64-pc-windows-gnu`로 확인했어요. 셋 다 다른 의존성이 없어요(JPEG 둘을 넣은 시험 exe 전체가 gzip 256KB) |
| 약속 2-9 `removed_reason` | 반려된 폰이면 [빼기]든 [반려]든 시험이든 그 사유(`rejected_reason`)예요 |
| `model_source`를 담는 칸이 없어요 | 모델이 있으면 `table`, 없고 `app_model`이 있으면 `app_guess`, 둘 다 없으면 `new` |
| 약속 2-11의 `new` | 같은 모델명(·색상)이 이미 있으면 그 줄을 써요(409가 아니에요) |
| Origin은 `public_url`과만 견줘요(약속 0-2) | 계획 3이 `public_url`을 넣기 전에는 PC의 바꾸는 요청이 모두 403이에요(서버 PC의 `127.0.0.1`도). testkit은 자기 주소를 넣어요 |
| 1A `auth/login.rs::collect`는 PC 대기표에도 `pending`을 답해요 | Task 2가 `d.kind = 'app'`을 더해 앱 `login/wait`에서는 401이 되게 해요 |
| 탭 제목은 '(3) 확인 대기'만 정해짐(설계 6-1) | 0개면 `굳폰 재고`. 시험 묶음은 수에서 빠져요(약속 1-2) |
| 기록 종류만 있고 `data` 모양이 없어요(약속 1-8) | 아래 Global Constraints의 '기록 모양' 표 |
| `notices`의 글이 없어요(약속 2-13) | Task 1·12의 표 |
| `status.drive`는 '입구가 마지막에 알려 준 값'(약속 2-13)인데 1A는 그 값을 남기지 않아요 | `Ops` 자리의 칸으로 두고 1B는 `{used_mb: null, free_mb: null}`(계획 3이 채워요) |
| 관리자 비밀번호 틀림(설계 4-4): 입구의 '1시간 10번' 막힘은 새어 나간 공유 키로 입구를 바로 두드릴 때를 위한 것인데, 서버를 거치는 아무나가 그것을 쉽게 걸면 안 돼요 | **[계획에서 정함]** 서버가 주소마다 `bad_admin_pin`을 지난 1시간에 5번까지만 입구에 보내요. 그 뒤로는 1A 주소 잠금과 같은 429 `login_locked`(`Code::LoginLocked`, `retry_after_s`)로 답하고 입구를 부르지 않아요(Task 3) |
| 서버 PC 시계 알림(설계 11-5, 약속 2-13 `clock_off`) | `PC − 구글`이 5분(300,000ms)을 넘게 틀리면 `서버 PC 시계가 n분 틀려요`(n = 내림 분), 저장이 멈췄으면(`clock_wrong`) 뒤에 `. 고칠 때까지 저장이 멈춰요`(Task 1) |
| 화면 끝에서 끝 시험을 CI에서 돌릴지 | 로컬에서만(Task 16. 러너에 Chromium이 없고 `playwright install`이 금지예요). CI는 정적 CSP·`innerHTML` 시험과 `node --test`를 돌려요 |

## Global Constraints

- **공개 저장소예요.** 시험 값은 1A의 지어낸 세상만 써요: 이름 `김시험`(0420, 소속 다산)·`이시험`(1357, 창동)·`박시험`(735190, 사무실(왕), 개통실)·`테스트`(2468), 위치 `본점`·`창동`·`다산`, 거래처 `시험거래처`, 번호 `0000001`…·`TESTSN0001`…, 바코드 `8800000000015`처럼 `88000000000`으로 시작하는 값, 가짜 입구의 관리자 비밀번호 `735190`(기본값)·쉬운 비밀번호 `111111`, 비밀이 새지 않음 시험만 쓰는 `917253`·`86420975`. 화면 시험의 나쁜 글은 `<img src=x onerror=window.__gp_pwned=1>`·`<script>window.__gp_pwned=2</script>`·`<img src=x onerror=window.__gp_pwned=3>`·`<b>굵게</b>`·`<b>펫</b>`만 써요.
- GitHub 릴리스·태그를 만들지 않아요. push 하지 않아요. `upload` 가지를 만들지 않아요. `playwright install`을 돌리지 않아요.
- **비밀**(비밀번호, 쿠키 값, 대기표, 공유 키)은 로그·`events`·오류 글·시험 출력에 남기지 않아요. 쿠키 글을 든 타입에는 `Debug`를 derive 하지 않아요. `PcSession`에는 쿠키 글이 없어요. 시험이 실패할 때도 머리글·본문 전체를 찍지 않아요(1A `Resp`처럼 상태와 `code`만).
- 도구·플랫폼: 1A와 같아요. rustc 1.97.0, edition 2021, 윈도우에서도 모든 시험이 통과(`tempfile`, `Path::join`, `127.0.0.1:0`, `/tmp`·유닉스 권한·`\n` 줄바꿈·경로 구분자 가정 없음). 의존성은 1A의 것 + Task 10의 둘 + Task 12의 `qrcodegen`뿐이에요. 윈도우 `exe.gz` 7MB 아래.
- 시각은 `st.clock.now_ms()`만, 한국 날짜는 늘 UTC+9(`clock::kst_date`). DB는 1A 규칙 그대로: `DELETE`·`INSERT OR REPLACE` 금지(지우기는 `deleted = 1`), 덮어쓰기는 `ON CONFLICT … DO UPDATE`, `chg`는 트리거가, `Db::write` 안에서 입구를 부르지 않아요. 무작위 번호(`place_id`·`supplier_id`)는 `db::insert_with_random_id`로만 넣어요.
- **기록**: 값을 바꾸는 요청은 같은 트랜잭션에서 바뀐 것마다 기록을 하나씩 남겨요(누가, 전 값 → 새 값). 여러 폰을 바꾸는 요청은 한 트랜잭션이에요. `events`는 더하기만 해요. 기록의 `actor`는 `PcSession::actor()`(이름·세대 값·역할·표시 이름·그 브라우저의 `device_id`)예요.
- **기록 모양**(약속 1-8에 없는 `data`. 여기서 정해요):

  | `kind` | `batch_id` · `unit_id` | `data` |
  |---|---|---|
  | `batch_edited` | 묶음 · `NULL` | `{field, before, after}`(`field` ∈ `supplier_id`·`receive_method`·`tracking_no`·`note`·`place_id`. `place_id`는 `reason`에 사유) |
  | `unit_edited` | 묶음 · 폰 | `{field, before, after}`(`carrier`·`defect`·`note`) |
  | `cost_set` | 묶음 · 폰 | `{before, after, auto}`(약속 2-9) |
  | `payment_set` | 묶음 · 폰 또는 `NULL` | `{before, after, auto}`(약속 2-9) |
  | `model_bound` | 묶음 · 폰, `model-keys`는 둘 다 `NULL` | `{before, after, keys:[{kind, key}]}`(`before`·`after`는 `model_id`) |
  | `price_set` | `NULL` · `NULL` | `{model_name_id, before, after}` |
  | `settings_changed` | `NULL` · `NULL` | `{what, id, field, before, after}`(`what` ∈ `settings`·`place`·`place_alias`·`supplier`·`model_name`·`model`. 새로 만들면 `field: null`, `before: null`, `after` = 만든 줄) |
  | `pc_login` | `NULL` · `NULL` | `{as, first}`(`as` = `office`·`admin`, `first` = 그 브라우저 줄의 첫 `pc_login`인지) |

  폰 기록의 `place_id`는 그 폰의 위치, 묶음 기록은 묶음의 위치, 나머지는 `NULL`이에요.
- **PC 요청을 보는 차례**: 주소·메서드(404·405, 1A의 `scope::not_found`·`method_not_allowed`) → Origin(바꾸는 요청, 403 `bad_origin`) → 쓰기 멈춤(바꾸는 요청, 503. 읽기로 치는 `POST lookup`·`apply:false` 미리 보기는 빼요) → 쿠키 세션(401 `unauthorized`) → 역할(403 `forbidden`) → 주소 자리 값(숫자·UUID가 아니면 404 `not_found`) → 본문(400·413) → 없는 것(404) → 상태(409). 본문을 읽기 전에 거절하면 `scope::drain(body, DRAIN_MAX)` 뒤에 답해요.
- **PATCH**: 칸이 없으면 안 바꿔요, `null`이면 비워요. 비울 수 있는 칸은 폰 `cost`·`payment`·`note`, 묶음 `payment`·`tracking_no`·`note`, 거래처 `default_carrier`, 모델명 `pet_name`·`capacity`·`release_price`뿐이고 나머지 칸의 `null`은 400이에요. 모르는 칸도 400(`field` = 그 칸)이에요.
- **값 한도**(약속 0-5, `limits.rs` 그대로): 글은 앞뒤 빈칸을 빼고 1자 이상, 이름 60자(`NAME_MAX`)·사유·비고 200자(`TEXT_MAX`)·송장 40자(`TRACKING_MAX`), 제어 글자가 있으면 400. 돈은 JSON 정수 0~100,000,000(`MONEY_MAX`. `1.5`·`"300000"`은 400). 번호 찾기·붙여넣기는 500줄(`UNITS_MAX`). 이름 겹침은 같은 트랜잭션에서 `SELECT`로 먼저 보고 409 `duplicate`(`field`)예요(쓰기 스레드가 하나라 사이에 끼는 쓰기가 없어요).
- **값은 PC에만**: PC 답에는 입고가·결제가 있어도 돼요. `/api/v1`은 하나도 안 바꿔요. 1A의 `t17_no_leak`이 늘 통과해야 해요.
- **화면**: 평범한 ES 모듈, 빌드 없음, npm 런타임 패키지 없음, 바깥 주소(`http://`·`https://`) 없음. 서버나 사람이 넣은 글은 모두 `textContent`(`dom.js`의 `h`)로 그려요. `innerHTML`·`outerHTML`·`insertAdjacentHTML`·`document.write`·`eval`·`new Function`·인라인 스크립트·`on…=` 속성·`style` 속성·`<style>`을 쓰지 않아요(CSP가 막아요. 모양은 `style.css`의 클래스로, 움직이는 값은 `el.style.x = …`로). 화면 글은 쉬운 한국어 해요체이고, 서버의 `error.message`는 그대로 보여 줘요.
- 주석과 `message`는 쉬운 한국어 해요체, 식별자는 영어예요.
- **명령**: 서버 `cd inventory/server && cargo test --locked`(Task마다 전체가 통과해야 해요), 윈도우 타입 확인 `cargo check --locked --target x86_64-pc-windows-gnu --all-targets`, 화면 논리 `cd inventory/server && node --test pc/test/logic.test.mjs`, 끝에서 끝 `cd inventory/server && node pc/e2e/pc.e2e.cjs`(Task 16, 로컬에서만).
- **커밋**: Task마다 하나(시험과 구현을 같이). 제목은 한국어 + `feat(server):`·`feat(pc):`·`test(pc):`. 본문 끝에 실행하는 세션이 알려 주는 꼬리말(`Co-Authored-By`, `Claude-Session`)을 붙여요. `git add`는 Task에 적은 경로만 해요.

## Review Focus

1. **두 사람이 같은 묶음을 거의 같이 [확인]하거나 한 사람이 두 번 누름**: 하나만 200이고 다른 하나는 409 `bad_state`, 기록과 입고가 채우기는 한 번뿐이어야 해요 → Task 5 `t23_pc_confirm::double_confirm_one_wins`.
2. **엑셀에서 붙여 넣은 원가 대기 글**(윈도우 줄바꿈, `1,200,000원`, 빈 줄, 머리줄, 탭 대신 빈칸, 소문자·하이픈 든 번호, 칸이 셋인 줄, 같은 번호 두 번, 아주 긴 줄): 500이 아니라 맞는 줄은 맞추고 나머지는 `bad_lines`에 줄 번호와 까닭이 와야 해요 → Task 9 `t27_pc_cost::excel_paste_variants_never_500`.
3. **오래 열어 둔 탭**(로그인 12시간 지남, 판 번호 새로 생김, 다른 곳에서 로그아웃, 브라우저 해제, 아무 글이나 든 쿠키, 앱 열쇠를 쿠키로): 모두 401 `unauthorized`여야 화면이 로그인으로 돌아가요. 12시간은 써도 늘어나지 않아요 → Task 1 `t19_pc_scope::stale_cookie_is_401_every_way`.
4. **번호 찾기에 붙여 넣은 글**(앞뒤 빈칸, 소문자, 하이픈, 빈 줄, 같은 번호 두 번, 501줄, 글이 아닌 값): 맞춘 번호마다 한 번씩만 답하고, 한도와 모양은 400 `bad_request`(`field: "numbers"`)여야 해요 → Task 10 `t28_pc_lookup_photos::lookup_paste_variants`.
5. **로그인한 채로 개통실에서 빠짐**(관리자가 `office_names`에서 지움, 명단에서 빠짐): 그 사람의 다음 요청이 401이고 세션이 끝나야 해요 → Task 11 `t29_pc_setup::office_removed_while_logged_in_is_cut`.

---

## File Structure

`inventory/server/` (1A 꾸러미에 더해요)

| 파일 | 맡은 일 하나 |
|---|---|
| `src/pc/mod.rs` | `PcRoutes`(주소를 걸면서 (메서드, 경로)를 적어요), `build`·`route_list` |
| `src/pc/gate.rs` | PC 문지기 `Guard`·`PcOpen`, `pass`(거절이면 본문을 읽어 버림), Origin·쓰기 멈춤, 주소 자리 값 |
| `src/pc/session.rs` | 쿠키 이름·`Set-Cookie` 글, `PcSession` 찾기·만들기, `GET session`·`POST logout` |
| `src/pc/notices.rs` | 화면 맨 위 줄 `notices[]` |
| `src/pc/record.rs` | 기록 한 줄 더하기 도우미(`record`·`setting`) |
| `src/pc/login.rs` | `POST login`(개통실·관리자)·`login/wait`, 브라우저 짝, 새 브라우저 알림 |
| `src/pc/view.rs` | 약속 2-9의 모양 만들기: 목록 줄·묶음 보기·폰·기록·모델·사진 상태·[확인] 막힘 |
| `src/pc/batches.rs` | `GET lists`·`batches`·`batches/{id}`, [확인]·[반려]·[빼기]·통신사 한꺼번에 |
| `src/pc/input.rs` | 본문 칸 읽기(`Patch`, 글·돈·사유·통신사) |
| `src/pc/edit.rs` | `PATCH batches`·`PATCH units`(결제·거래처 바꿈 규칙) |
| `src/pc/naming.rs` | [이름 붙이기], 열쇠 보기·붙이기, `GET observations` |
| `src/pc/models.rs` | 모델 표, 모델명·색상, 여러 줄 붙여넣기, 출고가 채우기 |
| `src/pc/cost.rs` | 원가 대기 목록·넣기·붙여넣기 |
| `src/pc/lookup.rs` | `POST lookup` |
| `src/pc/photos.rs` | `/pc/photos/{sha256}`·`/thumb`, 미리 보기 만들기 |
| `src/pc/setup.rs` | 거래처·설정·위치·짝 맞춤·명단 |
| `src/pc/admin.rs` | 기기 목록·승인·거절·해제·공용, 되돌리기 |
| `src/pc/ops.rs` | `Ops` 자리(계획 3이 채워요), `GET status`·`POST update-now` |
| `src/pc/qr.rs` | 앱 주소 QR SVG(`GET address-qr.svg`, `qrcodegen`) |
| `src/pc/files.rs` | 화면 파일 표(`include_bytes!`), `/pc` 주소, CSP |
| `pc/index.html` · `pc/style.css` · `pc/icon.svg` | 화면 틀·모양·탭 아이콘 |
| `pc/app.js` · `pc/tabs.js` | 시작·로그인 여부·탭·30초 새로 고침·탭 제목 / 탭 표 |
| `pc/api.js` · `pc/dom.js` · `pc/logic.js` | 서버 부르기 / 안전한 그리기·대화 상자 / DOM 없는 논리(노드 시험) |
| `pc/view-*.js` | 탭마다 한 파일(로그인·목록·묶음·이름 붙이기·원가 대기·번호 찾기·모델 표·거래처·설정·서버 상태) |
| `pc/package.json` | `{"private": true, "type": "module"}`뿐(노드가 `.js`를 ES 모듈로 읽게. 의존성 없음, 내보내지 않음) |
| `pc/test/logic.test.mjs` | `node --test` 논리 시험(패키지 없음) |
| `pc/e2e/pc.e2e.cjs` | Playwright 끝에서 끝 시험(로컬) |
| `tests/t19_pc_scope.rs` … `tests/t32_pc_registry.rs` | Task마다 하나의 통합 시험 파일 |

1A 파일 가운데 고치는 곳: `src/lib.rs`(`pub mod pc;`, `AppState.ops`), `src/http/mod.rs`(`/pc/api`·`/pc/photos`·`/pc` 걸기), `src/door/fake.rs`(`who`, 관리자 세기), `src/testkit.rs`(PC 도우미·명령), `src/auth/login.rs`(`collect`의 기기 종류), `Cargo.toml`·`Cargo.lock`(Task 10·12), `README.md`, `.github/workflows/inventory-server.yml`(노드 시험 한 걸음).


**Task 차례와 기대는 것**(앞 Task가 커밋된 뒤에 시작해요. 1A의 Task 1~18이 모두 들어간 가지에서 해요)

| Task | 기대는 앞 Task | 만드는 시험 파일 |
|---|---|---|
| 1 | 1A 전부 | `t19_pc_scope` |
| 2 | 1 | `t20_pc_login` |
| 3 | 2 | `t21_pc_admin` |
| 4 | 1 | `t22_pc_batches` |
| 5 | 2, 4 | `t23_pc_confirm` |
| 6 | 5 | `t24_pc_edit` |
| 7 | 5 | `t25_pc_naming` |
| 8 | 6 | `t26_pc_models` |
| 9 | 6 | `t27_pc_cost` |
| 10 | 6 | `t28_pc_lookup_photos` |
| 11 | 6 | `t29_pc_setup` |
| 12 | 5 | `t30_pc_admin_ops` |
| 13 | 3, 4, 12 | `t31_pc_files`, `pc/test/logic.test.mjs` |
| 14 | 5~11, 13 | `pc/test/logic.test.mjs` |
| 15 | 8, 11, 12, 14 | `pc/test/logic.test.mjs` |
| 16 | 1~15 | `t32_pc_registry`, `pc/e2e/pc.e2e.cjs`(로컬) |

같은 파일(`src/pc/mod.rs`의 `build()`, `src/testkit.rs`, `pc/logic.js`, `src/pc/files.rs`)을 여러 Task가 고쳐서 한 번에 하나씩 해요.

---
### Task 1: `/pc/api` 층 · PC 문지기 · 쿠키 세션 · 시험 도구

**Files:**
- Create: `inventory/server/src/pc/mod.rs`, `inventory/server/src/pc/gate.rs`, `inventory/server/src/pc/session.rs`, `inventory/server/src/pc/notices.rs`
- Modify: `inventory/server/src/lib.rs`(`pub mod pc;`), `inventory/server/src/http/mod.rs`(`router`에 `/pc/api`), `inventory/server/src/testkit.rs`(PC 도우미), `inventory/server/src/door/fake.rs`(`FakeDoor::who`)
- Test: `inventory/server/tests/t19_pc_scope.rs`

**Interfaces:**
- Consumes: 1A `http::scope::{api_scope, drain, not_found, method_not_allowed, ApiJson, ApiResult, Out}`·`ApiError`·`Code`, `ModeCtl::{write_stop, clock_wrong, set_clock_wrong}`, `ServerClock::pc_minus_google_ms`, `SettingsCache::{public_url, office_names}`·`settings::{set_json, new_epoch}`, `auth::key::{role_of, end}`, `ids::{new_token, sha256_hex, is_uuid_v4, new_uuid_v4}`, `events::{Actor, Role}`, `work::display`, `door::DoorState`·`DoorClient::status`, `photos::disk_low`(1A Task 15), `limits::{PC_SESSION_MS, DRAIN_MAX}`, `testkit::{TestServer, Http, Resp}`·`TestServer::hello_now`·`FakeDoor::set_skew_ms`.
- Produces:
  ```rust
  // src/pc/mod.rs — 뒤 Task들은 build()에 줄만 더해요.
  pub struct PcRoutes { /* Router<St> + Vec<(&'static str, &'static str)> */ }
  impl PcRoutes { pub fn new() -> PcRoutes; pub fn get<H, T>(self, path: &'static str, h: H) -> PcRoutes;
      pub fn post<H, T>(..) -> PcRoutes; pub fn patch<H, T>(..) -> PcRoutes; pub fn put<H, T>(..) -> PcRoutes;
      pub fn into_parts(self) -> (Router<St>, Vec<(&'static str, &'static str)>) }   // H: Handler<T, St>, T: 'static
  pub fn build() -> (Router<St>, Vec<(&'static str, &'static str)>)
  pub fn route_list() -> Vec<(&'static str, &'static str)>
  // src/pc/gate.rs
  pub struct Guard<const ORIGIN: bool, const WRITE: bool, const ADMIN: bool> { pub s: PcSession }
  pub type OfficeGet = Guard<false, false, false>;   // 세션(개통실·관리자)
  pub type AdminGet = Guard<false, false, true>;
  pub type OfficeWrite = Guard<true, true, false>;   // Origin → 쓰기 멈춤 → 세션
  pub type AdminWrite = Guard<true, true, true>;
  pub type OfficeRead = Guard<true, false, false>;   // 읽기로 치는 POST(lookup, 미리 보기): Origin → 세션
  pub struct PcOpen;                                  // 세션 없는 바꾸는 요청(login, login/wait, logout): Origin → 쓰기 멈춤
  pub async fn pass<G>(g: Result<G, ApiError>, body: Body) -> Result<(G, Body), ApiError>
  pub fn origin_ok(st: &St, headers: &HeaderMap) -> bool
  pub fn write_ok(st: &St) -> Result<(), ApiError>
  pub fn path_id(s: &str) -> Result<i64, ApiError>     // 1 이상의 10진 정수 글, 아니면 404
  pub fn path_uuid(s: &str) -> Result<String, ApiError> // UUID v4, 아니면 404
  // src/pc/session.rs
  pub const PC_COOKIE: &str = "__Host-gp_pc";
  pub const BID_COOKIE: &str = "__Host-gp_bid";
  #[derive(Clone, Debug)]
  pub struct PcSession { pub session_id: i64, pub device_id: i64, pub role: Role, pub name: String,
      pub gen: Option<String>, pub home_store: Option<String>, pub display: String, pub expires_at: i64 }
  impl PcSession { pub fn actor(&self) -> Actor; pub fn is_admin(&self) -> bool }
  pub fn cookie(headers: &HeaderMap, name: &str) -> Option<String>
  pub fn pc_cookie(token: &str) -> HeaderValue
  pub fn clear_pc_cookie() -> HeaderValue
  pub fn bid_cookie(bid: &str) -> HeaderValue
  pub fn issue_pc_session(tx: &Transaction, device_id: i64, role: Role, name: &str, gen: Option<&str>,
      home_store: Option<&str>, test: bool, now_ms: i64) -> rusqlite::Result<(String, i64)>  // (쿠키 글, expires_at)
  pub fn find_pc_session(conn: &Connection, token: &str, now_ms: i64) -> Result<PcSession, ApiError>
  // src/pc/notices.rs
  pub const CLOCK_NOTICE_MS: i64 = 300_000;
  pub fn notices(st: &St) -> Vec<serde_json::Value>   // [{code, message}]
  // testkit
  impl Http { pub fn patch(&self, path: &str, body: &Value) -> Resp; pub fn put(&self, path: &str, body: &Value) -> Resp;
      pub fn with_cookie(&self, cookie: &str) -> Http }
  impl Resp { pub fn set_cookies(&self) -> Vec<String>; pub fn cookie(&self, name: &str) -> Option<String> }
  impl TestServer { pub fn pc(&self) -> Http; pub fn pc_office(&self, name: &str) -> Http; pub fn pc_admin(&self) -> Http }
  impl FakeDoor { pub fn who(&self, name: &str) -> Option<(Option<String>, String)> }   // (소속, 세대 값) = login 답과 같은 값
  ```

정한 값:
- `http::router`: `.nest("/pc/api", pc_api)` — `pc_api` = `pc::build().0` + `.fallback(scope::not_found)` + `.method_not_allowed_fallback(scope::method_not_allowed)` + `.layer(from_fn_with_state(state, scope::api_scope))`. `gate::early`는 두르지 않아요(앱 API만). 바깥 `no_store` 층은 그대로 모두에 붙어요.
- `Guard`(`FromRequestParts<St>`, 거절은 `ApiError`): ① `ORIGIN`이면 `origin_ok` 아니면 403 `bad_origin` ② `WRITE`면 `write_ok`(`mode.write_stop()`의 코드로 503) ③ 쿠키 `__Host-gp_pc` → `find_pc_session`(읽기) ④ 저장된 역할이 `office`인데 `role_of`가 지금 `Office`가 아니면: 쓰기 멈춤이 아닐 때만 짧은 쓰기로 `key::end(tx, session_id, "role", now)` → 401 ⑤ `ADMIN`인데 관리자가 아니면 403 `forbidden`. `PcOpen`은 ①②만.
- `origin_ok`: `Origin` 머리글이 꼭 하나이고 그 글이 `settings.public_url()`과 바이트까지 같아요. `public_url`이 없으면 늘 거짓.
- `find_pc_session`: 쿠키 글이 43자 base64url(`A-Za-z0-9-_`)이 아니면 401. `SHA-256` 16진수로 `sessions` ⋈ `devices`를 찾아 `kind = 'key' AND scope = 'pc' AND d.kind = 'pc' AND d.state = 'approved' AND ended_at IS NULL AND expires_at > now`가 아니면 401. `display`는 관리자면 `관리자`, 아니면 `work::display(conn, home_store, name, None)`의 첫 값(`사무실(왕) 박시험`). 쓴다고 기한이 늘지 않아요(`last_used_at`도 안 고쳐요).
- `issue_pc_session`: `ids::new_token("")`(43자), `sessions(kind 'key', scope 'pc', role, name, gen, home_store, test, created_at = last_used_at = now, expires_at = now + PC_SESSION_MS)`.
- `Set-Cookie` 글(정확히): `__Host-gp_pc=<글>; Path=/; Max-Age=43200; Secure; HttpOnly; SameSite=Strict` · 지우기 `__Host-gp_pc=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict` · `__Host-gp_bid=<UUID v4>; Path=/; Max-Age=34560000; Secure; HttpOnly; SameSite=Strict`. 둘 다 보낼 때는 `headers_mut().append`예요.
- `GET /session`(`OfficeGet`): `{role, name, display, expires_at, server_version, public_url, notices}`.
- `POST /logout`(`PcOpen`, 쿠키가 없어도 돼요): 본문을 읽어 버리고, 살아 있는 PC 세션이면 `key::end(…, "logout", now)` → `{}` + 쿠키 지우기. 쓰기 멈춤의 503 답에도 쿠키 지우기를 붙여요(Origin 403에는 안 붙여요).
- `notices`(이 차례, 해당하는 것만): `not_active` "이 PC는 더 이상 재고 서버가 아니에요" · `moving` "서버를 옮기는 중이에요. 보기만 돼요" · `clock_off`(설계 11-5: `st.clock.pc_minus_google_ms()`의 절댓값이 `CLOCK_NOTICE_MS` = 300,000을 넘거나 `mode.clock_wrong()`일 때) — 글은 `서버 PC 시계가 {n}분 틀려요`(n = 절댓값 ÷ 60,000 내림), `clock_wrong()`이면 뒤에 `. 고칠 때까지 저장이 멈춰요`를 붙여요. 차이를 아직 못 쟀는데 `clock_wrong()`이면 `서버 PC 시계가 틀려요. 고칠 때까지 저장이 멈춰요` · `disk_low`(`photos::disk_low`) "디스크 공간이 모자라요. 새 사진을 미루고 있어요" · `door_down`(`door.status()`의 `state`가 `Ok`가 아니고 `last_try_at`이 있을 때) "출퇴근 연결이 안 돼요". Task 12가 `Ops`의 셋을 뒤에 더해요.
- testkit: `pc()`는 `public_url`이 `base`가 아니면 `set_json(tx, "public_url", &json!(base))` 뒤 `settings.reload_sync`를 하고 `Http::new(base).with_header("Origin", base)`를 돌려줘요. `pc_office(name)`은 `pc()` + 승인된 PC 기기 줄(`install_id` = 새 UUID, `person` = 이름, `approved_by` = `관리자`)과 `issue_pc_session`(역할 `Office`, `door.who(name)`의 소속·세대 값)을 바로 넣고 `Cookie: __Host-gp_pc=<글>; __Host-gp_bid=<브라우저 번호>`를 단 손님이에요. `pc_admin()`은 같은 길로 `person`·`name` = `관리자`, 세대 값 없음, 역할 `Admin`. `Resp::cookie(name)`은 그 이름의 첫 `Set-Cookie`에서 `=` 뒤 `;` 앞의 값(지우는 답이면 `""`)이에요.

- [ ] **Step 1: 시험 쓰기**(`tests/t19_pc_scope.rs`. 기본 세상)
  - `pc_unknown_path_and_method_are_json`: `GET /pc/api/nope` → 404 `not_found` · `PUT /pc/api/session` → 405 `method_not_allowed` · `DELETE /pc/api/logout` → 405 — 셋 다 본문이 `{"error":{code, message}}`, `Content-Type: application/json; charset=utf-8`, `X-Gp-Epoch` = `hello`의 `epoch`, `X-Gp-Now`(정수), `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`. 2,000,000바이트 `POST /pc/api/nope` → 404이고 답을 다 읽어요(연결 오류 없음).
  - `changing_requests_need_the_exact_origin`: `pc_office("박시험")`의 쿠키로 `POST /pc/api/logout` — `Origin` 없음 → 403 `bad_origin` · `https://evil.example` → 403 · `base + "/"` → 403 · `null` → 403 · `base` → 200 `{}`이고 그 세션의 `ended_why = "logout"`, `resp.cookie("__Host-gp_pc") == Some("")`이며 지우는 `Set-Cookie`가 위 글과 정확히 같아요. `public_url`을 지운(`settings` 칸을 `null`로 + `reload_sync`) 서버에서는 `Origin: base`도 403.
  - `write_stop_answers_503_before_the_session`: `set_moving(true)` → 쿠키 없이 `Origin: base`로 `POST /logout` → 503 `moving`이고 쿠키를 지우는 `Set-Cookie`가 있어요 · 같은 때 `GET /session`(쿠키 있음) → 200 · `enter_not_active` → `GET /session` 200, `POST /logout` 503 `not_active`.
  - `session_shape`: `pc_office("박시험")` → `GET /pc/api/session` → `{"role":"office","name":"박시험","display":"사무실(왕) 박시험","expires_at": T0 + 43_200_000, "server_version": server_version(), "public_url": base, "notices": []}`(칸이 정확히 이것) · `pc_admin()` → `role: "admin"`, `name`·`display`: `"관리자"`.
  - `stale_cookie_is_401_every_way`(Review Focus 3): 각각 새 세션으로 ① `clock add 43_199_999` → 200, `clock add 1` → 401(중간에 요청을 몇 번 해도 같아요) ② `ts.write(new_epoch)` → 401 ③ 같은 쿠키를 든 다른 손님이 `logout` → 처음 손님 401 ④ `auth::devices::release(tx, 그 기기, 관리자 Actor, now)` → 401 ⑤ 쿠키 `x`·42자·44자·`gp1_`로 시작하는 앱 열쇠 글 → 401 ⑥ 앱 열쇠를 `Authorization: Bearer`로만 → 401. 모두 `code == "unauthorized"`.
  - `clock_off_notice`: `door.set_skew_ms(-360_000)` + `ts.hello_now()`(`PC − 구글` = 360,000) → `GET /session`의 `notices`에 `code == "clock_off"`가 하나이고 `message == "서버 PC 시계가 6분 틀려요"`(`"6분"`이 들어 있어요) · `ts.state.mode.set_clock_wrong(true)` → `message == "서버 PC 시계가 6분 틀려요. 고칠 때까지 저장이 멈춰요"` · 끄고 `door.set_skew_ms(240_000)` + `hello_now()` → `clock_off` 없음.
  - `office_role_is_checked_every_request`: `pc_office("박시험")` → 설정 `office_names = []`(`set_json` + `reload_sync`) → `GET /session` 401이고 그 세션 `ended_why = "role"` · 새 세션으로 같은 일을 `set_moving(true)` 아래에서 하면 401이지만 `ended_at`은 `NULL`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t19_pc_scope` → 컴파일 실패(`pc_office` 없음).
- [ ] **Step 3: 구현** — 위의 정한 값대로. `build()`는 `PcRoutes::new().get("/session", session::get).post("/logout", session::logout).into_parts()`로 시작해요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS(1A 시험 모두 포함). `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/pc inventory/server/src/lib.rs inventory/server/src/http/mod.rs inventory/server/src/testkit.rs inventory/server/src/door/fake.rs inventory/server/tests/t19_pc_scope.rs` → `feat(server): PC API 층·문지기(Origin·쓰기 멈춤·쿠키 세션)와 session·logout`

### Task 2: 개통실 로그인 · 대기표 · 브라우저 짝 · 새 브라우저 알림

**Files:**
- Create: `inventory/server/src/pc/login.rs`, `inventory/server/src/pc/record.rs`
- Modify: `inventory/server/src/pc/mod.rs`(주소 둘), `inventory/server/src/auth/login.rs`(`collect`의 `WHERE`에 `AND d.kind = 'app'`)
- Test: `inventory/server/tests/t20_pc_login.rs`

**Interfaces:**
- Consumes: Task 1 `PcOpen`·`pass`·`issue_pc_session`·`pc_cookie`·`bid_cookie`·`PcSession`, 1A `auth::lockout::{who_key, login_turn, locked, record_failure, clear_pair, is_counted, send_alerts, spawn_alert, Surface}`, `DoorClient::login`·`door_to_api`, `auth::key::{role_of, end}`, `http::gate::client_ip`, `events::{append, NewEvent, PC_LOGIN}`, `limits::{WAIT_TICKET_MS, NAME_MAX}`.
- Produces:
  ```rust
  // src/pc/record.rs — 1B의 모든 기록은 이것으로 더해요.
  pub fn record(tx: &Transaction, kind: &str, actor: &Actor, batch_id: Option<&str>, unit_id: Option<i64>,
      place_id: Option<i64>, reason: Option<&str>, data: &Value, now_ms: i64) -> rusqlite::Result<()>
  pub fn setting(tx: &Transaction, actor: &Actor, what: &str, id: Value, field: Option<&str>,
      before: Value, after: Value, now_ms: i64) -> rusqlite::Result<()>   // settings_changed
  // src/pc/login.rs
  pub async fn login(g: Result<PcOpen, ApiError>, State(st): State<St>,
      peer: Option<Extension<ConnectInfo<SocketAddr>>>, headers: HeaderMap, body: Body) -> Response
  pub async fn wait(g: Result<PcOpen, ApiError>, State(st): State<St>, headers: HeaderMap, body: Body) -> Response
  pub fn ensure_bid(headers: &HeaderMap) -> (String, Option<HeaderValue>)   // 쿠키가 UUID v4면 그대로, 아니면 새 값 + Set-Cookie
  pub fn browser_label(user_agent: Option<&str>) -> Option<String>
  pub fn pc_device(tx: &Transaction, bid: &str, person: &str, model: Option<&str>, now_ms: i64)
      -> rusqlite::Result<(i64, String)>   // (device_id, state). 없으면 'pending'으로 넣고, 있으면 last_seen_at·model만 고쳐요
  pub struct Started { pub token: String, pub expires_at: i64, pub first: bool }   // Debug 없음
  pub fn start_session(tx: &Transaction, device_id: i64, actor: &Actor, home_store: Option<&str>, test: bool,
      now_ms: i64) -> rusqlite::Result<Started>   // 세션 + pc_login 기록 {as, first}
  ```

정한 값:
- 주소: `POST /login`, `POST /login/wait`(둘 다 `PcOpen`). 모든 답(성공·실패)에 `ensure_bid`가 새로 만든 `__Host-gp_bid`를 붙여요.
- `login` 본문: `as`(`"office"`. Task 3이 `"admin"`을 더해요. 다른 값·없음은 400 `field: "as"`) · `name`(앞뒤 빈칸 빼고 1~60자, 제어 글자 없음, 아니면 `field: "name"`) · `pin`(글 1~60자이고 빈칸만이 아님, 아니면 `field: "pin"`).
- `office` 차례(약속 2-8): `login_turn(ip, who_key(name))` → ① `locked(who, bid, ip)`면 429 `login_locked`(`retry_after_s`) ② `pin`이 ASCII 숫자 정확히 6자가 아니면 400 `pin_too_short`(입구에 묻지도 세지도 않아요) ③ `door.login` — 세는 틀림이면 `record_failure(who, bid, ip, Surface::Pc)` 뒤 `door_to_api` ④ 맞으면 쓰기 하나에서 `clear_pair` → `role_of(답의 이름)`이 `Office`가 아니면 403 `forbidden` ⑤ `pc_device(bid, 답의 이름, browser_label(UA))`의 상태로: `approved` → `start_session` → 200 `{"status":"ok","role":"office","name":<명단 이름>,"expires_at"}` + `pc_cookie` · `pending` → 그 기기의 살아 있는 대기표를 `replaced`로 끝내고 새 대기표 · `released` → `pending`으로 바꾸고 새 대기표 · `rejected` → 403 `device_rejected`. 대기표는 `ids::new_token("gw1_")`, `sessions(kind 'wait', scope 'pc', role 'office', name, gen, home_store, test, expires_at = now + WAIT_TICKET_MS)`이고 답은 200 `{"status":"pending","wait_ticket":"gw1_…","message":"관리자 승인을 기다리고 있어요"}`.
- `wait` 본문 `{wait_ticket}`: `s.kind = 'wait' AND s.scope = 'pc' AND d.kind = 'pc'`로 찾아요. 없거나 기한이 지났으면 401 · 끝난 표는 `ended_why = 'rejected'`이고 기기가 `rejected`면 403 `device_rejected`, 아니면 401 · 기기 `pending` → `{"status":"pending"}` · `rejected` → 403 `device_rejected` · `approved` → `role_of`가 `Office`가 아니면 표를 `role`로 끝내고 403 `forbidden`, 맞으면 표를 `used`로 끝내고 `start_session` → `login`의 `ok`와 같은 답 + 쿠키 · `released` → 401.
- `start_session`의 `first`: 그 `device_id`(`actor_device_id`)의 `pc_login` 기록이 아직 없으면 참. 트랜잭션이 끝난 뒤 `first`면 `spawn_alert(&st, "new_browser", Some(<명단 이름 또는 관리자>), None)`.
- `browser_label`: 브라우저는 `Edg/` → `Edge`, `Chrome/` → `Chrome`, `Firefox/` → `Firefox`, `Safari/` → `Safari`(앞의 것이 먼저), 운영 체제는 `Windows` → `Windows`, `Android` → `Android`, `Mac OS X` → `Mac`, `Linux` → `Linux`. 둘 다 있으면 `Chrome · Windows`, 하나면 그것, 없으면 `None`.

- [ ] **Step 1: 시험 쓰기**(`tests/t20_pc_login.rs`. `ts.pc()` 손님, `User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36`)
  - `office_login_waits_for_approval_then_gets_cookie`: `{as:"office", name:"박시험", pin:"735190"}` → 200 `pending`, `wait_ticket`이 `gw1_`로 시작, `message` 그대로, `resp.cookie("__Host-gp_bid")`가 UUID v4이고 그 `Set-Cookie`가 위 글과 정확히 같아요. `devices`에 `kind = 'pc'`, `install_id` = 그 번호, `person = '박시험'`, `state = 'pending'`, `model = 'Chrome · Windows'`. `login/wait` → `{"status":"pending"}`. `auth::devices::approve` → `login/wait` → 200 `{"status":"ok","role":"office","name":"박시험","expires_at": now + 43_200_000}` + 43자 `__Host-gp_pc`(그 `Set-Cookie` 글 정확히) → 그 쿠키로 `GET /session` 200. 같은 대기표 다시 → 401. `pc_login` 기록 하나: `data == {"as":"office","first":true}`, `actor_display = "사무실(왕) 박시험"`, `actor_role = "office"`. `settle_alerts()` 뒤 `door.alerts()`에 (`new_browser`, `Some("박시험")`, `None`)이 하나. 같은 `__Host-gp_bid`로 다시 로그인 → 바로 200 `ok`, 두 번째 `pc_login`은 `first: false`, 알림은 그대로 하나.
  - `pin_must_be_six_digits`: `pin` `0420`·`12345`·`1234567`·`73519a` → 400 `pin_too_short`, `message` = "출퇴근 앱에서 비밀번호를 6자리로 바꿔 주세요". `door.count("login")`이 그대로이고 `login_failures`는 0줄.
  - `wrong_pin_is_counted_and_locks_the_pair`: 같은 브라우저 번호로 `000000` 다섯 번 → 401 `bad_credentials` 다섯 번(`login_failures`에 `surface = 'pc'`, `device_key` = 그 번호) → 여섯 번째는 맞는 비밀번호여도 429 `login_locked`, `retry_after_s == 600` · 다른 브라우저 번호로는 200 `pending`.
  - `pc_failures_share_the_ip_limit`: 같은 `CF-Connecting-IP`로 브라우저 번호를 네 번마다 바꿔 가며 21번 틀림 → 새 번호·맞는 비밀번호도 429 · 그때 `pc_office("이시험")` 쿠키의 `GET /session`은 200(쿠키 요청은 주소 제한을 안 받아요).
  - `office_name_check_comes_after_the_pin`: `door.set_pin("김시험", "246813")` → 틀린 `135792` → 401 `bad_credentials` · 맞는 `246813` → 403 `forbidden`(기기 줄은 안 생겨요).
  - `pending_rejected_released_pairs`: 대기 중인 짝이 다시 로그인 → 새 대기표, 옛 표는 `login/wait`에서 401 · `auth::devices::reject` → `login` 403 `device_rejected`, 그 전 대기표도 403 `device_rejected` · `auth::devices::release` → `login` 200 `pending`(같은 `device_id`, 상태 `pending`).
  - `pc_ticket_is_not_an_app_ticket`: PC 대기표로 `POST /api/v1/login/wait`(앱 버전 머리글 있음) → 401 `unauthorized`.
  - `login_is_a_write`: `set_moving(true)` → `POST /pc/api/login` 503 `moving`, `door.count("login")` 그대로 · `enter_not_active` → 503 `not_active`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t20_pc_login` → FAIL(`/pc/api/login` 404).
- [ ] **Step 3: 구현** — 위대로. 입구는 트랜잭션 밖에서 부르고, 로그인 차례(`LoginTurn`)는 틀림 남기기·지우기가 끝날 때까지 쥐어요(1A `auth/login.rs`와 같은 모양). 비밀번호는 입구에 넘기기만 해요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/pc inventory/server/src/auth/login.rs inventory/server/tests/t20_pc_login.rs` → `feat(server): PC 개통실 로그인(6자리·브라우저 짝 승인·새 브라우저 알림)과 login/wait`

### Task 3: 관리자 로그인과 가짜 입구의 관리자 비밀번호 세기

**Files:**
- Modify: `inventory/server/src/pc/login.rs`(`as: "admin"` 갈래), `inventory/server/src/door/fake.rs`(쉬운 비밀번호·세기·막기·입구가 보낸 알림)
- Test: `inventory/server/tests/t21_pc_admin.rs`

**Interfaces:**
- Consumes: Task 2 `ensure_bid`·`pc_device`·`start_session`·`record`, 1A `lockout::{ADMIN_WHO, …}`·`Code::LoginLocked`·`http::gate::client_ip`, `DoorClient::call(op, fields, CallClass::Person)`, `door_to_api`, `FakeDoor::{set_admin_pin, set_op_mode, count}`.
- Produces:
  - `FakeDoor`: `pub const ADMIN_FAIL_LIMIT: u32 = 10;` · `pub const ADMIN_LOCK_MS: i64 = 3_600_000;` · `pub fn admin_fail_count(&self) -> u32`(지금 창의 횟수) · `pub fn door_alerts(&self) -> Vec<String>`(입구가 스스로 사장님께 보낸 알림 코드, 예: `"admin_locked"`).
  - `pc::login`의 관리자 갈래와 주소 한도:
    ```rust
    pub const ADMIN_IP_N: i64 = 5;            // 한 주소가 지난 1시간에 입구로 보낼 수 있는 bad_admin_pin 수 [계획에서 정함]
    pub const ADMIN_IP_MS: i64 = 3_600_000;
    pub fn admin_ip_locked(conn: &Connection, ip: &str, now_ms: i64) -> rusqlite::Result<Option<u64>>   // 남은 초(올림, 1 이상)
    ```

정한 값:
- 가짜 입구 `admin`·`claim`·`backup_list`·`backup_get`(약속 3-2·3-5): ① 막힌 끝 > 지금이면 비밀번호를 보지 않고 `admin_locked` + `retry_after_s`(남은 초 올림, 1 이상), 세지 않아요 ② 비밀번호가 비었으면 `bad_request` ③ 틀리면 횟수 +1(창이 시작한 지 1시간이 넘었으면 새 창으로 1부터). 11번째에서 막힌 끝 = 지금 + 1시간, `door_alerts`에 `admin_locked`를 하나 더하고, 그 답은 아직 `bad_admin_pin` ④ 맞지만 쉬우면 `weak_admin_pin`(세지 않아요) ⑤ 맞으면 `ok`. 쉬운 비밀번호는 출퇴근 `weakAdminPin_`과 같아요: 앞뒤 빈칸을 뺀 길이가 6 미만, 한 글자만 되풀이, 또는 `123456`·`654321`·`012345`·`123123`·`112233`·`121212`·`1234567`·`12345678`·`123456789`.
- 서버 `as: "admin"`: 본문 `pin`(1~60자, 빈칸만 아님). `ip`는 1A 로그인 주소 잠금과 같은 `http::gate::client_ip`예요. `login_turn(ip, ADMIN_WHO)` → `locked(ADMIN_WHO, bid, ip)`면 429 → **주소 한도 [계획에서 정함]**(설계 4-4: 입구의 '1시간 10번'은 새어 나간 공유 키로 입구를 바로 두드릴 때를 막는 것이라, 서버를 거치는 아무나가 그것을 걸지 못하게 해요): `admin_ip_locked(ip)` = `login_failures`에서 `who = '관리자' AND ip = ? AND deleted = 0 AND at > now − ADMIN_IP_MS`인 줄을 `at` 늦은 것부터 세어 5번째 줄이 있으면 남은 초 = (그 줄의 `at` + `ADMIN_IP_MS` − now) 올림. 있으면 1A 주소 잠금과 같은 429 `login_locked`(`Code::LoginLocked`, 1A의 그 `message`, `retry_after_s`)이고 입구를 부르지 않고 새 틀림도 남기지 않아요 → `door.call("admin", {"pin": pin}, CallClass::Person)` → 세는 틀림(`bad_admin_pin`)이면 `record_failure(ADMIN_WHO, bid, ip, Surface::Pc)`와 그 알림(`admin_fail`은 오늘 6번째에서 1A가 골라 줘요) → 그 밖의 실패는 `door_to_api`대로(`weak_admin_pin` 403, `admin_locked` 429, 연결 안 됨 503 `attendance_down`). 맞으면 쓰기 하나에서 `clear_pair` → 브라우저 줄(`bid`, `관리자`)을 찾거나 넣고 어떤 상태였든 `approved`(`approved_by = '관리자'`) → `start_session`(역할 `Admin`, 이름 `관리자`, 세대 값 `NULL`, 표시 `관리자`) → 200 `{"status":"ok","role":"admin","name":"관리자","expires_at"}` + 쿠키. 첫 로그인이면 `new_browser`(이름 `관리자`).

- [ ] **Step 1: 시험 쓰기**(`tests/t21_pc_admin.rs`)
  - `admin_login_from_any_browser`: `{as:"admin", pin:"735190"}` → 200 `ok`, `role: "admin"`, `name: "관리자"` + 쿠키 → `GET /session`의 `display == "관리자"`. 기기 줄 `person = '관리자'`, `state = 'approved'`. `pc_login` 기록 `actor_name = '관리자'`, `actor_gen IS NULL`, `actor_role = 'admin'`, `data.as == "admin"`. 알림 (`new_browser`, `Some("관리자")`, `None`) 하나. 같은 브라우저로 다시 → 알림은 그대로 하나.
  - `weak_admin_pin_is_403_and_not_counted`: `set_admin_pin("111111")` → 403 `weak_admin_pin`, `login_failures` 0줄, `door.admin_fail_count() == 0`. `set_admin_pin("123456")`도 같아요.
  - `wrong_admin_pin_counts_and_alerts`: 브라우저 번호와 `CF-Connecting-IP`를 네 번마다 바꿔 `000000`으로 6번 → 모두 401 `bad_credentials` → `settle_alerts()` 뒤 (`admin_fail`, `None`, `Some(6)`)이 정확히 하나 · 7번째 틀림 뒤에도 하나.
  - `door_locks_admin_after_eleven`: 브라우저 번호와 `CF-Connecting-IP`를 네 번마다 바꿔 가며(주소 한도 5에 걸리지 않게) 11번 틀림 → 11번째도 401, `door.door_alerts() == ["admin_locked"]`, `admin_fail_count() == 11` · 12번째는 맞는 비밀번호여도 429 `login_locked`, `retry_after_s == 3600`, 횟수 그대로 11, 서버 `login_failures`도 11줄 · `clock add 3_600_000` → 맞는 비밀번호 200.
  - `admin_pair_lock_is_ten_minutes`: 같은 브라우저 번호로 `CF-Connecting-IP`는 매번 바꿔 5번 틀림 → 6번째(또 새 주소) 429 `retry_after_s == 600`, `door.count("admin") == 5`.
  - `admin_pin_tries_per_address_are_capped`: 한 `CF-Connecting-IP`에서 브라우저 번호를 매번 새로 해 `000000` 5번 → 모두 401 `bad_credentials`, `door.count("admin") == 5` · 6번째(새 브라우저 번호, 맞는 비밀번호여도) → 429 `login_locked`, `message`가 1A 주소 잠금의 글과 같고 `retry_after_s == 3600`, `door.count("admin")` 그대로 5, `login_failures` 그대로 5줄, `door.admin_fail_count() == 5`, `door.door_alerts() == []`(한 주소로는 입구의 10번 막힘에 닿지 않아요) · 다른 주소의 맞는 비밀번호 → 200(입구를 불러요, `count == 6`) · `clock add 3_600_000` → 처음 주소도 다시 입구에 닿아요.
  - `door_down_is_503_and_not_counted`: `set_op_mode("admin", FakeMode::NoAnswer)` → 503 `attendance_down`, `login_failures` 0줄.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t21_pc_admin` → FAIL(`as: "admin"`이 400, `door_alerts` 없음).
- [ ] **Step 3: 구현** — 위대로. 가짜 입구의 세기 칸 `{창이 시작한 때, 횟수, 막힌 끝}`은 `Inner`에 두고 시계는 가짜 입구의 시계예요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS(1A `t04_door`·`t09_lockout` 포함). 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/pc/login.rs inventory/server/src/door/fake.rs inventory/server/tests/t21_pc_admin.rs` → `feat(server): PC 관리자 로그인(주소마다 1시간 5번)과 가짜 입구의 관리자 비밀번호 세기(쉬움·1시간 10번 막힘)`

### Task 4: 묶음 목록 · 묶음 보기 · 고르기 목록

**Files:**
- Create: `inventory/server/src/pc/view.rs`, `inventory/server/src/pc/batches.rs`
- Modify: `inventory/server/src/pc/mod.rs`(주소 셋), `inventory/server/src/testkit.rs`(`TestServer::app_batch`)
- Test: `inventory/server/tests/t22_pc_batches.rs`

**Interfaces:**
- Consumes: Task 1 `OfficeGet`·`PcSession`·`path_uuid`, 1A `photos::{path_of, stored}`(Task 15), `intake::body::RECEIVE_METHODS`, `SettingsCache::{carriers, payment_methods}`, `limits::{RECENT_MS, PHOTO_LOST_MS}`, `testkit::{body, seed}`·`TestServer::{login, work_today}`.
- Produces:
  ```rust
  // src/pc/view.rs
  pub fn pc_model(conn: &Connection, model_id: i64) -> rusqlite::Result<Option<Value>>
  pub fn photo_status(cfg: &ServerConfig, conn: &Connection, sha256: &str, now_ms: i64) -> rusqlite::Result<&'static str>
  pub fn unit_json(conn: &Connection, cfg: &ServerConfig, unit_id: i64, now_ms: i64) -> rusqlite::Result<Option<Value>>
  pub fn batch_row(conn: &Connection, batch_id: &str) -> rusqlite::Result<Option<Value>>
  pub fn confirm_blockers(conn: &Connection, batch_id: &str, viewer: &PcSession) -> rusqlite::Result<Vec<&'static str>>
  pub fn batch_view(conn: &Connection, cfg: &ServerConfig, batch_id: &str, viewer: &PcSession, now_ms: i64) -> Result<Value, ApiError>
  pub fn event_json(conn: &Connection, event_id: i64) -> rusqlite::Result<Option<Value>>
  pub fn events_of_batch(conn: &Connection, batch_id: &str) -> rusqlite::Result<Vec<Value>>
  pub fn events_of_unit(conn: &Connection, unit_id: i64) -> rusqlite::Result<Vec<Value>>
  pub fn list(conn: &Connection, state: &str, now_ms: i64) -> rusqlite::Result<Value>   // {pending_count, batches}
  // testkit
  impl TestServer { pub fn app_batch(&self, name: &str, pin: &str, units: Vec<Value>) -> String }
  ```

정한 값(약속 2-9의 칸을 이렇게 채워요):
- `place` = 묶음의 `place_id`와 이름 · `registered_by` = `reg_display` · `supplier` = `{supplier_id, name}` 또는 `null` · `flags` = 칸 `flag_place_guess`·`flag_place_changed`·`flag_no_attendance`·`flag_phone_clock`·`test`가 참인 것의 `place_guess`·`place_changed`·`no_attendance`·`phone_clock`·`test`(이 차례, 약속 1-4) · `confirmed` = 묶음 상태가 `confirmed`일 때만 `{by: confirmed_by, at: confirmed_at, reason: null}`, 아니면 `null`(되돌린 묶음의 지난 확인은 기록에 있어요) · `rejected` = 상태가 `rejected`일 때만 `{by: rejected_by, at: rejected_at, reason: rejected_reason}`.
- `marks`는 상태가 `pending`·`stock`인 폰만 세요: `new_model`(모델 없음) · `manual`(`read_how` ∈ `manual`·`corrected`) · `carrier_unknown` · `cost_wait`(`stock`이고 입고가 없음) · `photos_want`(그 폰들의 `unit_photos` 줄) · `photos_have`(그 가운데 `photos.received_at`이 있는 것).
- 폰: `read` = `read_how` · `model` = `pc_model`(`{model_id, model_name_id, model_name, pet_name, colour, capacity, kind, release_price}`) 또는 `null` · `model_source` = 모델 있음 `table` / 없고 `app_model` 있음 `app_guess` / 아니면 `new` · `app_model` = 저장된 JSON 또는 `null` · `keys` = `{gtin, label_key, code}` · `defect`·`cost_auto`는 참·거짓 · `payment` = 폰의 값, 없으면 묶음의 값 · `payment_own` = 폰에 값이 있는지 · `removed_reason` = `state = 'rejected'`면 `rejected_reason`, 아니면 `null` · `photos` = `unit_photos`(`deleted = 0`)를 `kind`, `sha256` 차례로 `{sha256, kind, status}`.
- `photo_status`: `photos::stored`면 `stored`, 아니면 `now − wanted_since >= PHOTO_LOST_MS`면 `lost`, 아니면 `waiting`.
- 기록 한 줄: `{event_id, at, kind, actor:{name, display, role, gen, device_id}, batch_id, unit_id, reason, data}`(`data`는 JSON으로 읽은 값 또는 `null`). `events_of_batch` = `batch_id`가 그 묶음인 모든 기록. `events_of_unit` = `unit_id`가 그 폰인 기록 + 그 묶음의 `unit_id IS NULL` 기록(관찰 기록 빼고) + `json_extract(data, '$.brand')`·`'$.number'`가 그 폰과 같은 관찰 기록. 둘 다 최근 것부터(`at DESC, event_id DESC`).
- `confirm_blockers`(이 차례, 걸린 것만): `own_batch`(보는 사람이 개통실이고 `reg_name` = 그 이름) · `not_pending`(`pending` 폰 없음) · `supplier_missing` · `model_missing`(모델 없는 `pending` 폰) · `carrier_unknown`(`unknown`인 `pending` 폰).
- 묶음 보기 = 목록 줄 + `{payment, payment_own, note, place_reason, received_at, clock_offset_ms, app_version, confirm_blockers, units(unit_id 차례), events}`.
- `GET /lists`(`OfficeGet`): `{places: 사용 중(sort, name 차례)의 {place_id, name}, carriers, payment_methods, receive_methods: RECEIVE_METHODS}`.
- `GET /batches?state=`(`OfficeGet`): `state` 없음 = `pending`, 다른 값은 400 `field: "state"`. `pending` = 모두 `registered_at` 오래된 것부터(같으면 `received_at`, 그다음 `batch_id`) · `confirmed` = 상태 `confirmed`이고 `confirmed_at > now − RECENT_MS`, `confirmed_at` 최근 것부터 · `rejected` = 같은 법으로 `rejected_at`. `pending_count` = 시험이 아닌 `pending` 묶음 수(어느 `state`로 불러도 같이 와요).
- `GET /batches/{batch_id}`(`OfficeGet`): `path_uuid` → `batch_view`, 없으면 404.
- `app_batch(name, pin, units)`: `work_today(name, "창동")`(개통실이 아닐 때) → `login(name, pin)` → `body::batch(새 UUID, seed::supplier_id("시험거래처"), units)`에서 `registered_at`만 서버 시계의 지금(`ts.clock.now_ms()`)으로 바꿔요(개통실이면 `place_id` = `본점`을 넣어요) → `POST /api/v1/batches`가 200이 아니면 시험 실패 → 묶음 번호.

- [ ] **Step 1: 시험 쓰기**(`tests/t22_pc_batches.rs`. `seed::model("SM-A175N_128G", "그레이", Some("128GB"), Some("갤럭시 A17"))` + `seed::model_key("gtin", "8800000000015", …)`. `G(n)` = `body::unit_auto(n)`에 `"gtin": "8800000000015"`를 더한 것)
  - `lists_for_the_screen`: `{places:[본점, 창동, 다산], carriers:["SKT","KT","LG U+","자급제"], payment_methods:["여신"], receive_methods:["parcel","quick","direct","other"]}` · `다산`을 `active = 0`으로 → `places`에서 빠져요.
  - `pending_list_oldest_first_and_count_skips_test`: `app_batch` 셋(시계 `+1000`씩) + `seed::test_batch(…, "pending", …)` → `pending_count == 3`, `batches`는 넷이고 오래된 것부터, 시험 묶음의 `flags == ["test"]`.
  - `row_shape`: `app_batch("김시험", "0420", [G("0000001"), body::unit_manual("TESTSN0001")])`의 줄 = 칸이 정확히 약속 2-9의 목록 줄, `registered_by == "다산 김시험 · 창동"`, `place.name == "창동"`, `supplier.name == "시험거래처"`, `supplier_name == null`, `declared_count == unit_count == 2`, `marks == {"new_model":1,"manual":1,"carrier_unknown":0,"photos_have":0,"photos_want":0,"cost_wait":0}`, `confirmed == rejected == null`.
  - `recent_tabs_are_14_days`: `ts.write(arrows::apply(Confirm, …))`(하는 사람 `박시험` Actor, 시계 `T1`) → `state=confirmed`에 `confirmed == {"by":"사무실(왕) 박시험","at":T1,"reason":null}` · `clock add 14일 + 1` → 빠져요. 반려도 같아요(`reason` = 받은 사유).
  - `batch_view_shape`: 묶음 보기의 칸이 정확히 목록 줄 + 위 열 칸, `payment == "여신"`, `payment_own == false`, `app_version == "0.1.0"`, `clock_offset_ms == 0`, `confirm_blockers == ["model_missing"]`(보는 사람 `박시험`) · `units[0]`의 칸이 정확히 약속 2-9의 폰이고 `model == {"model_id":…, "model_name_id":…, "model_name":"SM-A175N_128G","pet_name":"갤럭시 A17","colour":"그레이","capacity":"128GB","kind":"휴대폰","release_price":null}`, `model_source == "table"`, `keys.gtin == "8800000000015"`, `cost == null`, `cost_auto == false`, `payment == "여신"`, `payment_own == false`, `photos == []` · `units[1].model_source == "new"` · `events`에 `batch_registered` 두 줄이 있고 한 줄의 칸이 정확히 위 기록 모양.
  - `own_batch_blocker`: `app_batch("박시험", "735190", [G("0000002")])` → `pc_office("박시험")`의 `confirm_blockers[0] == "own_batch"` · `pc_admin()`에는 `own_batch`가 없어요.
  - `photo_status_values`: 폰 하나에 `unit_photos` 셋을 바로 넣어요: 받았고 `path_of` 파일이 있음 → `stored` · 안 옴, `wanted_since = now − 86_400_000` → `waiting` · 안 옴, `wanted_since = now − 604_800_000` → `lost`.
  - `bad_ids_and_state`: `GET /batches/not-a-uuid` → 404 · 새 UUID → 404 · `GET /batches?state=other` → 400 `field: "state"`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t22_pc_batches` → FAIL(`app_batch` 없음).
- [ ] **Step 3: 구현** — 위대로. 목록은 묶음마다 `marks`를 하위 질의로 세는 `SELECT` 하나예요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/pc inventory/server/src/testkit.rs inventory/server/tests/t22_pc_batches.rs` → `feat(server): PC 묶음 목록·묶음 보기·고르기 목록`

### Task 5: [확인] · [반려] · [빼기] · 통신사 한꺼번에

**Files:**
- Create: `inventory/server/src/pc/input.rs`
- Modify: `inventory/server/src/pc/batches.rs`, `inventory/server/src/pc/mod.rs`(주소 넷)
- Test: `inventory/server/tests/t23_pc_confirm.rs`

**Interfaces:**
- Consumes: Task 1 `OfficeWrite`·`pass`·`path_id`·`path_uuid`, Task 2 `record`, Task 4 `batch_view`·`unit_json`, 1A `intake::arrows::{apply, Arrow}`, `ApiJson::read`, `limits::TEXT_MAX`.
- Produces:
  ```rust
  // src/pc/input.rs
  pub fn obj(v: &Value) -> Result<&Map<String, Value>, ApiError>              // 객체가 아니면 400 field "body"
  pub fn reason(m: &Map<String, Value>) -> Result<String, ApiError>          // 1~200자, 아니면 400 field "reason"
  pub fn text(v: &Value, field: &str, max: usize) -> Result<String, ApiError> // 앞뒤 빈칸 빼고 1~max자, 제어 글자 없음
  pub fn carrier(st: &St, v: &Value, field: &str) -> Result<String, ApiError> // 설정 목록의 글만, 아니면 400 bad_carrier(field)
  pub fn flag(v: Option<&Value>, field: &str) -> Result<bool, ApiError>       // 없음 = false, 참·거짓만
  ```

정한 값:
- `POST /batches/{batch_id}/confirm`(`OfficeWrite`, 본문은 읽어 버려요): 쓰기 하나에서 없음 404 → `own_batch`(개통실이고 `reg_name` = 그 이름) 403 → `pending` 폰 없음 409 `bad_state` → `supplier_missing`·`model_missing`·`carrier_unknown` 가운데 걸린 것이 있으면 409 `confirm_blocked` + `"blockers": [...]`(그 차례) → `arrows::apply(Confirm, actor, None)` → 옮긴 폰 가운데 입고가가 없고, 거래처 `cost_rule = 'release_price'`이고, 그 모델명의 `release_price`가 있으면 `cost` = 그 값, `cost_auto = 1`, `cost_set {before: null, after: <값>, auto: true}` → `{state: <다시 맞춘 묶음 상태>, stock_count: <옮긴 수>, cost_wait_count: <옮긴 폰 가운데 입고가가 없는 수>}`.
- `POST /batches/{batch_id}/reject` `{reason}` → `apply(RejectBatch, actor, Some(reason))` → 묶음 보기. `POST /units/{unit_id}/remove` `{reason}` → `apply(RemoveUnit, 그 폰의 묶음, Some(unit_id), …)` → 폰 한 대. 둘 다 등록한 본인도 돼요.
- `POST /batches/{batch_id}/carrier` `{carrier, only_unknown}` → 그 묶음의 `pending`·`stock` 폰 가운데 통신사가 다르고(`only_unknown`이면 `unknown`인 것만) 그 폰마다 `unit_edited {field:"carrier", before, after}` → `{updated}`.

- [ ] **Step 1: 시험 쓰기**(`tests/t23_pc_confirm.rs`. 모델명 `release_price = 319000`, Task 4의 `G(n)`)
  - `confirm_moves_pending_to_stock_and_fills_release_price`: `G("0000001")`·`G("0000002")` 묶음 → `pc_office("박시험")`이 `confirm` → 200 `{"state":"confirmed","stock_count":2,"cost_wait_count":0}`, 두 폰 `stock`, `cost = 319000`, `cost_auto = 1`, 폰마다 `batch_confirmed`와 `cost_set`(`data == {"before":null,"after":319000,"auto":true}`, `actor_display = "사무실(왕) 박시험"`) 하나씩, 묶음 `confirmed_by = "사무실(왕) 박시험"`.
  - `confirm_leaves_cost_wait_and_kept_costs`: 거래처 `cost_rule = 'cost_wait'` → `cost_wait_count == 2`, 입고가 `NULL` · `release_price` 거래처에서 한 대에 미리 `cost = 5000`(`cost_auto = 0`)을 넣으면 그 폰은 5000 그대로, 기록도 없어요.
  - `confirm_check_order`: 새 UUID → 404 · `박시험`이 등록한 막힌 묶음 → 403 `own_batch` · 확인된 묶음 → 409 `bad_state` · 거래처 `NULL`(SQL로)·모델 없는 폰·`unknown` 폰이 다 든 묶음 → 409 `confirm_blocked`, `blockers == ["supplier_missing","model_missing","carrier_unknown"]`이고 상태·기록 수 그대로.
  - `double_confirm_one_wins`(Review Focus 1): `office_names = ["박시험","이시험"]` → `pc_office("박시험")`·`pc_office("이시험")`이 `std::sync::Barrier`로 같이 `confirm` → 상태를 정렬하면 `[200, 409]`, 409의 `code == "bad_state"` · `batch_confirmed` 기록 수 = 폰 수, `cost_set` 수 = 폰 수 · 같은 사람이 이어서 한 번 더 → 409 `bad_state`.
  - `reject_and_remove_need_a_reason`: `reject`에 `{}`·`{"reason":"  "}`·201자 → 400 `field: "reason"` · `{"reason":"다른 매장 박스"}` → 200 묶음 보기, `state == "rejected"`, 모든 폰 `removed_reason == "다른 매장 박스"` · 다른 묶음의 `pending` 폰 `remove {"reason":"박스 없음"}` → 그 폰 `state == "rejected"`, 다시 → 409 `bad_state` · `박시험`이 등록한 묶음을 `박시험`이 `reject` → 200.
  - `carrier_fill`: 폰 통신사 `unknown`·`SKT`(SQL로) → `{"carrier":"KT","only_unknown":true}` → `{"updated":1}`, `unknown`이던 폰만 `KT`, `unit_edited` `data == {"field":"carrier","before":"unknown","after":"KT"}` · `{"carrier":"unknown"}`·`{"carrier":"없는통신사"}` → 400 `bad_carrier` · 확인된 묶음의 `stock` 폰도 바뀌어요.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t23_pc_confirm` → FAIL(404).
- [ ] **Step 3: 구현** — 위대로. 검사와 바꾸기는 모두 같은 쓰기 트랜잭션 안이라 두 번째 [확인]은 `pending`이 없어 409예요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/pc inventory/server/tests/t23_pc_confirm.rs` → `feat(server): PC [확인]·[반려]·[빼기]·통신사 한꺼번에(권한·조건·입고가 채우기)`

### Task 6: 묶음 고치기 · 폰 고치기

**Files:**
- Create: `inventory/server/src/pc/edit.rs`
- Modify: `inventory/server/src/pc/input.rs`(`Patch`와 칸 읽기), `inventory/server/src/pc/mod.rs`(주소 둘)
- Test: `inventory/server/tests/t24_pc_edit.rs`

**Interfaces:**
- Consumes: Task 5 `input::{obj, text, carrier}`, Task 4 `batch_view`·`unit_json`, Task 2 `record`, Task 1 `OfficeWrite`·`pass`, `SettingsCache::payment_methods`, `limits::{TEXT_MAX, TRACKING_MAX, MONEY_MAX}`.
- Produces:
  ```rust
  // src/pc/input.rs
  pub enum Patch<T> { Keep, Clear, Set(T) }
  pub fn only_fields(m: &Map<String, Value>, allowed: &[&str]) -> Result<(), ApiError>   // 모르는 칸 → 400 field <그 칸>
  pub fn patch_text(m: &Map<String, Value>, field: &str, max: usize, clearable: bool) -> Result<Patch<String>, ApiError>
  pub fn patch_money(m: &Map<String, Value>, field: &str, clearable: bool) -> Result<Patch<i64>, ApiError>
  pub fn patch_bool(m: &Map<String, Value>, field: &str) -> Result<Patch<bool>, ApiError>
  pub fn patch_id(m: &Map<String, Value>, field: &str) -> Result<Patch<i64>, ApiError>       // null은 400
  pub fn money(v: &Value, field: &str) -> Result<i64, ApiError>                              // JSON 정수 0..=MONEY_MAX
  // src/pc/edit.rs
  pub fn change_supplier(tx: &Transaction, batch_id: &str, supplier_id: i64, actor: &Actor, now_ms: i64)
      -> Result<i64, ApiError>   // 지운 입고가 수(cost_cleared)
  ```

정한 값:
- `PATCH /batches/{batch_id}`(`OfficeWrite`) 칸: `supplier_id`(사용 중인 거래처, 아니면 400 `field`) · `receive_method`(넷 가운데) · `tracking_no`(40자, 비울 수 있음) · `payment`(설정 목록의 글, 비울 수 있음) · `note`(200자, 비울 수 있음) · `place_id`(사용 중인 위치) + `reason`(200자). 묶음이 `rejected`면 빈 본문이 아닌 한 409 `bad_state`. `place_id`가 지금과 다르면 `pending` 묶음만(아니면 409 `bad_state`)이고 `reason`이 꼭 있어야 해요(400 `field: "reason"`). 같은 값이면 안 바뀐 것이고 사유도 안 봐요.
- 차례(한 트랜잭션): ① `supplier_id`가 지금과 다르면 `change_supplier` ② `payment`: 값이면 그 값 + `payment_own = 1`, `null`이면 (①을 한 뒤의) 거래처의 `default_payment`(거래처 없으면 `NULL`) + `payment_own = 0` ③ 요청 앞뒤의 (`payment`, `payment_own`)이 다르면 묶음 기록 `payment_set {before, after, auto: !payment_own}` 하나 ④ 나머지 칸과 `supplier_id`·`place_id`는 바뀐 칸마다 `batch_edited {field, before, after}`(`place_id`는 사유와 함께, 묶음 `place_reason` = 사유, 그 묶음의 `pending` 폰 `place_id`도 같이) → 200 묶음 보기 + `"cost_cleared": n`.
- `change_supplier`(약속 2-7 '묶음의 결제'·'거래처를 바꿀 때'): `supplier_id`를 바꾸고, `payment_own = 0`이면 `payment` = 새 거래처의 `default_payment`. 새 거래처가 `cost_wait`면 그 묶음의 모든 폰(반려도)에서 `cost_auto = 1`인 입고가를 `cost = NULL, cost_auto = 0`으로 지우고 폰마다 `cost_set {before: <옛 값>, after: null, auto: true}`(사유 `거래처 바꿈`). `release_price`로 바꿀 때는 아무것도 채우지 않아요.
- `PATCH /units/{unit_id}`(`OfficeWrite`) 칸: `carrier`(목록 글만, 400 `bad_carrier`) · `defect` · `note`(200자, 비울 수 있음) · `cost`(돈, 비울 수 있음) · `payment`(목록 글, 비울 수 있음). 폰이 `pending`·`stock`이 아니면 409 `bad_state`. `cost`: 값 → `cost_auto = 0`, `null` → `cost = NULL, cost_auto = 0`, 기록 `cost_set {before, after, auto: false}` · `payment`: 폰에 따로 넣은 값이 바뀌면 `payment_set {before, after, auto: false}`(`null` = 묶음을 따라감) · `carrier`·`defect`·`note`는 `unit_edited`. 값이 같으면 기록이 없어요 → 200 폰 한 대.

- [ ] **Step 1: 시험 쓰기**(`tests/t24_pc_edit.rs`. 설정 `payment_methods = ["여신","시험결제"]`. 거래처 `B`(기본 결제 `시험결제`), `C`(기본 결제 `여신`, `cost_wait`)를 `seed::supplier` + SQL로)
  - `missing_field_keeps_value`: 폰 `cost = 5000`, `payment = '시험결제'`(SQL) → `PATCH {"carrier":"KT"}` → 입고가·결제 그대로, 기록은 `unit_edited` 하나.
  - `unit_cost_and_payment`: `{"cost":300000}` → `cost == 300000`, `cost_auto == false`, `cost_set` `data == {"before":null,"after":300000,"auto":false}` · `{"cost":null}` → `null` · `{"payment":"시험결제"}` → `payment == "시험결제"`, `payment_own == true`, `payment_set` `{"before":null,"after":"시험결제","auto":false}` · `{"payment":null}` → `payment == "여신"`(묶음), `payment_own == false` · `{"payment":"없는결제"}` → 400 `field: "payment"` · `cost`가 `100000001`·`-1`·`1.5`·`"300000"` → 400 `field: "cost"` · `{"defect":true}` → `unit_edited {"field":"defect","before":false,"after":true}` · `{"note":"  "}` → 400 · `{"price":1}` → 400 `field: "price"` · 반려된 폰 → 409 `bad_state`.
  - `batch_payment_follows_supplier`: 묶음 `여신`/`payment_own = 0` → `{"supplier_id":B}` → `payment == "시험결제"`, `payment_own == false`, 묶음 기록 `payment_set` 하나 `{"before":"여신","after":"시험결제","auto":true}`, 따로 넣지 않은 폰의 `payment == "시험결제"` · `{"payment":"여신"}` → `payment_own == true`, `{"before":"시험결제","after":"여신","auto":false}` · `{"supplier_id":C}` → 결제 `여신` 그대로 · `{"payment":null}` → C의 기본 `여신`, `payment_own == false`, 기록은 `{"before":"여신","after":"여신","auto":true}` · 값이 같고 `payment_own`만 바뀌어도 기록 하나 · `{"supplier_id":B, "payment":null}` 한 요청 → `payment_set` 정확히 하나.
  - `supplier_change_to_cost_wait_clears_auto_costs`: 확인된 묶음의 폰 넷(저절로 든 입고가 둘, 사람이 넣은 것 하나, `cost_auto = 1`인 반려 폰 하나, SQL로) → `{"supplier_id":C}` → `cost_cleared == 3`, 저절로 든 셋은 `null`(반려 폰도), 사람이 넣은 값은 그대로, `cost_set` 셋이 모두 `{"before":<옛 값>,"after":null,"auto":true}`이고 사유 `거래처 바꿈`, `actor_name = '박시험'` · `batch_edited {"field":"supplier_id",…}` 하나 · 같은 `C`를 또 → `cost_cleared == 0`, 기록 없음.
  - `place_change_needs_pending_and_reason`: `{"place_id":<다산>}` → 400 `field: "reason"` · `{"place_id":<다산>,"reason":"잘못 고름"}` → 묶음·`pending` 폰의 위치 `다산`, `place_reason == "잘못 고름"`, `batch_edited` 사유 `잘못 고름` · 확인된 묶음 → 409 `bad_state` · 안 쓰는 위치 → 400 `field: "place_id"`.
  - `rejected_batch_and_field_limits`: 반려된 묶음 `{"note":"x"}` → 409 `bad_state` · 확인된 묶음 `{"tracking_no":"TEST-0002"}` → 200 · 41자 → 400 `field: "tracking_no"` · `{"receive_method":"air"}` → 400 · `{"supplier_id":null}` → 400 · 답에 `cost_cleared`(0)가 있어요.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t24_pc_edit` → FAIL(405).
- [ ] **Step 3: 구현** — 위대로. 칸을 모두 읽고 검사한 뒤에 바꿔요(400이면 아무것도 안 바뀌어요).
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/pc inventory/server/tests/t24_pc_edit.rs` → `feat(server): PC 묶음·폰 고치기(결제가 거래처를 따라감·원가 대기 거래처로 바꾸면 저절로 든 입고가 지우기)`

### Task 7: 이름 붙이기 · 열쇠 · '같은 번호 다른 모델?'

**Files:**
- Create: `inventory/server/src/pc/naming.rs`
- Modify: `inventory/server/src/pc/mod.rs`(주소 넷)
- Test: `inventory/server/tests/t25_pc_naming.rs`

**Interfaces:**
- Consumes: Task 4 `pc_model`·`unit_json`, Task 5 `input::{obj, text, flag}`, Task 2 `record`·`setting`, Task 1 `OfficeGet`·`OfficeWrite`, 1A 표 `model_names`·`models`·`model_keys`, 관찰 기록의 `data`(1A `intake::judge::observe`).
- Produces:
  ```rust
  pub fn unit_keys(conn: &Connection, unit_id: i64) -> rusqlite::Result<Vec<(String, String)>>  // (kind, key)
  pub fn bind_keys(tx: &Transaction, keys: &[(String, String)], model_id: i64, rebind: bool, actor: &Actor,
      now_ms: i64) -> Result<(), ApiError>   // 다른 모델에 붙은 열쇠가 있고 rebind가 거짓이면 409 key_bound, 아무것도 안 바꿔요
  pub fn find_or_create_model(tx: &Transaction, new: &Map<String, Value>, actor: &Actor, now_ms: i64) -> Result<i64, ApiError>
  pub fn ieyo(word: &str) -> &'static str   // 받침 있는 한글로 끝나면 "이에요", 아니면 "예요"
  ```

정한 값:
- 폰의 열쇠(약속 2-3, 1A `models::find_by_keys`와 같은 기준): `gtin`(`gtin_doubt`가 거짓일 때), `label_key`, `code`(`code_one_colour`가 참일 때). 이 차례로 `saved_keys`에 들어가요.
- `POST /units/{unit_id}/model`(`OfficeWrite`) `{model_id, rebind}` 또는 `{new:{model_name, pet_name, capacity, kind, colour}, rebind}`: 폰이 없으면 404, `pending`·`stock`이 아니면 409 `bad_state`, `model_id`가 없는 모델이면 400 `field: "model_id"`, `new`의 `model_name`·`colour`는 1~60자(`kind` 없음 = `휴대폰`, `pet_name`·`capacity`는 없어도 돼요). `find_or_create_model`: 모델명이 같은 줄이 있으면 그 줄(펫네임·용량·종류는 안 바꿔요), 그 안에 같은 색상이 있으면 그 모델. 새로 만든 줄마다 `settings_changed`(`what` = `model_name`·`model`).
- 열쇠가 다른 모델에 붙어 있고 `rebind`가 거짓이면 409 `key_bound`, `message` = `"이 바코드는 지금 " + 그 모델명 + " " + 색상 + ieyo(색상) + ". 바꿀까요?"`(걸린 첫 열쇠의 모델), `keys` = 걸린 열쇠 모두 `[{kind, key, model_id}]`. 이때 새로 만든 모델명·색상도 남지 않아요(트랜잭션을 되돌려요).
- 붙이기: 열쇠마다 `model_keys`를 `ON CONFLICT(kind, key) DO UPDATE SET model_id, by_name, by_gen, by_role, by_display, at, deleted = 0` → 같은 묶음에서 그 열쇠 하나라도 같은 `pending`·`stock` 폰과 이 폰에 `model_id`를 넣어요(열쇠가 없으면 이 폰만). 모델이 바뀐 폰마다 `model_bound {before, after, keys}` → `{model_id, applied_unit_ids(오름차순, 이미 그 모델이던 폰도), saved_keys:[{kind, key}]}`.
- `GET /models/{model_id}/keys`(`OfficeGet`) → `{keys:[{kind, key}]}`(`deleted = 0`, `kind`·`key` 차례), 없는 모델 404. `POST /model-keys`(`OfficeWrite`) `{kind, key, model_id, rebind}`: `kind` ∈ `gtin`·`label_key`·`code`(아니면 400 `field: "kind"`), `gtin`은 숫자 13자, 나머지는 1~60자(아니면 400 `field: "key"`), 없는 모델 400 `field: "model_id"`, 걸리면 409 `key_bound` → `{model_id, saved_keys:[{kind, key}]}` + `model_bound`(폰·묶음 없이).
- `GET /observations`(`OfficeGet`): 관찰 기록 최근 200개를 최근 것부터 `{items:[{event_id, at, via, batch_id, brand, number, have:{unit_id, model_id, model_name, colour, state, place_name}, incoming:{model_id, model_name, colour, matched_kind, keys}, actor, place_name}]}`. `have`의 이름·상태·위치는 그 폰의 **지금** 값(폰이 없으면 기록의 값), `actor` = `actor_display`(없으면 `actor_name`), `place_name` = 기록 `place_id`의 이름.

- [ ] **Step 1: 시험 쓰기**(`tests/t25_pc_naming.rs`. 모델 `M` = `SM-A175N_128G`/`그레이`, `M9` = 같은 모델명/`블랙`)
  - `naming_saves_keys_and_applies_to_same_keys_in_batch`: 묶음에 `gtin` `8800000000022`인 폰 둘(u1, u2, 모르는 열쇠)과 `unit_manual` 하나(u3) → `POST /units/{u1}/model {"model_id":M,"rebind":false}` → 200 `{"model_id":M,"applied_unit_ids":[u1,u2],"saved_keys":[{"kind":"gtin","key":"8800000000022"}]}` · u3 그대로 · `model_keys`에 그 열쇠 → M, `by_name = '박시험'` · u1·u2에 `model_bound` `{"before":null,"after":M,"keys":[…]}` · 같은 바코드로 앱 `POST /api/v1/check` → 그 폰의 모델이 M · u3 이름 붙이기 → `applied_unit_ids == [u3]`, `saved_keys == []`.
  - `doubtful_gtin_and_many_colour_code_are_not_keys`: `gtin_doubt = 1`, `code_one_colour = 0`, `label_key` 있음(SQL) → `saved_keys == [{"kind":"label_key","key":…}]`.
  - `key_bound_asks_first`: 그 바코드가 M9에 붙어 있음 → 409 `key_bound`, `message == "이 바코드는 지금 SM-A175N_128G 블랙이에요. 바꿀까요?"`, `keys == [{"kind":"gtin","key":"8800000000022","model_id":M9}]`, 폰 모델·열쇠·기록 그대로 · `rebind: true` → 200, 열쇠 → M · `ieyo("그레이") == "예요"`, `ieyo("블랙") == "이에요"`, `ieyo("Black") == "예요"`(단위 시험).
  - `new_model_is_found_or_created`: `{"new":{"model_name":"SM-S948N_256G","pet_name":"갤럭시 S26","capacity":"256GB","kind":"휴대폰","colour":"코발트 바이올렛"},"rebind":false}` → 모델명·모델 줄이 생기고 `settings_changed` 둘 · 같은 `new`로 다른 폰 → 새 줄 없음 · `model_name` 빈칸 → 400 `field: "model_name"` · 없는 `model_id` → 400 `field: "model_id"` · 반려된 폰 → 409 `bad_state`.
  - `model_keys_endpoints`: `GET /models/{M}/keys` → `{"keys":[{"kind":"gtin","key":…}]}` · `POST /model-keys {"kind":"label_key","key":"SM-A175NZAA","model_id":M,"rebind":false}` → `{"model_id":M,"saved_keys":[{"kind":"label_key","key":"SM-A175NZAA"}]}` · `kind: "barcode"` → 400 `field: "kind"` · `gtin` `123` → 400 `field: "key"` · 다른 모델에 붙음 → 409 `key_bound` · 없는 모델 `GET` → 404.
  - `observations_list`: 살아 있는 `0000001`(모델 M9)과 다른 바코드(M)로 앱 `check` → 관찰 기록 → `GET /observations`의 `items[0]`: `via == "check"`, `number == "0000001"`, `have.unit_id` = 살아 있는 폰, `have.model_name == "SM-A175N_128G"`, `have.colour == "블랙"`, `incoming.model_id == M`, `incoming.colour == "그레이"`, `actor == "다산 김시험 · 창동"`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t25_pc_naming` → FAIL(404).
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/pc inventory/server/tests/t25_pc_naming.rs` → `feat(server): PC 이름 붙이기·열쇠 붙이기(바꿀까요?)·같은 번호 다른 모델 목록`

### Task 8: 모델 표 · 모델명 · 색상 · 여러 줄 붙여넣기 · 출고가 채우기

**Files:**
- Create: `inventory/server/src/pc/models.rs`
- Modify: `inventory/server/src/pc/mod.rs`(주소 여섯)
- Test: `inventory/server/tests/t26_pc_models.rs`

**Interfaces:**
- Consumes: Task 6 `input::{Patch, only_fields, patch_text, patch_money, money}`, Task 5 `input::{obj, text, flag}`, Task 2 `record`·`setting`, Task 1 `OfficeGet`·`OfficeWrite`·`OfficeRead`·`write_ok`, `limits::{NAME_MAX, UNITS_MAX}`.
- Produces:
  ```rust
  pub fn name_row(conn: &Connection, model_name_id: i64) -> rusqlite::Result<Option<Value>>
  pub fn cost_wait_fill(conn: &Connection, model_name_id: i64) -> rusqlite::Result<i64>
  pub struct ImportLine { pub line: usize, pub model_name: String, pub pet_name: Option<String>,
      pub colour: Option<String>, pub price: Option<i64> }
  pub fn parse_import(text: &str) -> Result<(Vec<ImportLine>, Vec<Value>), ApiError>   // (읽은 줄, bad[{line, why}]). 500줄 넘음 → 400 field "text"
  ```

정한 값:
- 모델명 줄 = `{model_name_id, model_name, pet_name, capacity, kind, release_price, colours:[{model_id, colour}]}`(색상은 `colour` 차례).
- `GET /models?q=`(`OfficeGet`): `q`(앞뒤 빈칸 뺌)가 비었거나 없으면 전부. 아니면 모델명·펫네임·색상 어느 것에 `q`가 들어 있는 모델명 줄(색상이 맞아도 그 모델명의 색상을 모두 줘요). `LIKE '%' || ? || '%' ESCAPE '\'`이고 `q`의 `%`·`_`·`\`는 앞에 `\`를 붙여요(영어 대소문자는 안 가려요). `{model_names:[…]}`를 `model_name` 차례로.
- `POST /model-names`(`OfficeWrite`) `{model_name, pet_name, capacity, kind, release_price}`: `model_name`·`kind`는 1~60자로 꼭, 나머지는 없어도 돼요. 겹치면 409 `duplicate` `field: "model_name"`. 기록 `settings_changed`(`what: "model_name"`), 출고가가 있으면 `price_set {model_name_id, before: null, after}`도. 답 = 모델명 줄, 출고가를 넣었으면 `cost_wait_fill`을 더해요.
- `PATCH /model-names/{model_name_id}`(`OfficeWrite`): 칸 `model_name`·`kind`(비울 수 없음), `pet_name`·`capacity`·`release_price`(비울 수 있음). 바뀐 칸마다 기록(출고가는 `price_set`, 나머지는 `settings_changed`). 답 = 모델명 줄 + `release_price` 칸이 본문에 있었으면 `cost_wait_fill`.
- `cost_wait_fill` = 그 모델명의 모델이고, `stock`이고, 입고가가 없고, 시험이 아니고, 묶음 거래처의 `cost_rule = 'release_price'`인 폰 수.
- `POST /model-names/{id}/fill-cost`(`OfficeWrite`): 출고가가 없으면 409 `bad_state`. 위 폰마다 `cost` = 출고가, `cost_auto = 1`, `cost_set {before: null, after, auto: true}` → `{updated}`.
- `POST /models`(`OfficeWrite`) `{model_name_id, colour}`: 없는 모델명 400 `field: "model_name_id"`, 겹침 409 `duplicate` `field: "colour"` → `{model_id, model_name_id, colour}` + `settings_changed`(`what: "model"`).
- `POST /models/import`(`OfficeRead`) `{text, apply}`: `apply`가 참이면 그때 `write_ok`. `parse_import`: `\n`으로 나누고 끝의 `\r`을 빼요. 빈 줄은 건너뛰어요(줄 번호는 원래 줄 차례, 1부터). 빈 줄이 아닌 줄이 500을 넘으면 400. 첫 칸이 `모델명`이고 넷째 칸이 `출고가`인 줄은 머리줄로 건너뛰어요. `|`로 나눠 앞뒤 빈칸을 빼요: 칸이 4개 넘음 `칸이 너무 많아요` · 모델명 빔 `모델명이 없어요` · 60자 넘음 `모델명이 너무 길어요` · 펫네임·색상 60자 넘음 `펫네임이나 색상이 너무 길어요` · 출고가(쉼표·빈칸·끝의 `원`을 빼고) 숫자가 아님 `출고가가 숫자가 아니에요` · 1억 넘음 `출고가가 너무 커요`. 칸이 모자라면 빈 칸이에요.
- 답 `{applied, add_names, add_colours, change, same, bad}`: `add_names` = 새로 생길 모델명 줄 수, `add_colours` = 새로 생길 (모델명, 색상) 수, `change` = 펫네임이나 출고가가 바뀔 기존 모델명 줄 수(서로 다른 줄), `same` = 더하거나 바꿀 것이 없는 줄 수. 앞 줄의 결과를 뒤 줄이 봐요(같은 새 모델명이 두 줄이면 `add_names`는 1). 빈 칸은 있던 값을 안 바꾸고, 새 모델명은 `kind = '휴대폰'`, `capacity = NULL`, 기존 모델명의 용량·종류는 안 건드려요. `apply: true`는 같은 계산을 한 트랜잭션에서 넣고(기록은 `settings_changed`·`price_set`) 같은 모양에 `applied: true`. 입고가는 채우지 않아요.

- [ ] **Step 1: 시험 쓰기**(`tests/t26_pc_models.rs`)
  - `model_table_search`: 모델명 둘(`SM-A175N_128G`: 그레이·블랙, `UIP17-256-NP`: 화이트) → `GET /models` → 모델명 차례 둘, 색상 차례 · `q=a175n` → 첫 줄만 · `q=화이트` → `UIP17-256-NP`의 색상 모두 · `q=%` → `[]`.
  - `model_name_create_and_patch`: `POST {"model_name":"SM-A366N_128G","kind":"휴대폰"}` → `colours == []`, `cost_wait_fill` 칸 없음 · 같은 이름 → 409 `duplicate` `field: "model_name"` · `kind` 빈칸 → 400 `field: "kind"` · `PATCH {"release_price":319000}` → `cost_wait_fill`(0) 있음, `price_set` `{"model_name_id":…,"before":null,"after":319000}` · `{"pet_name":null}` → 비워지고 `settings_changed` · `{"model_name":null}` → 400.
  - `fill_cost_only_fills_cost_wait_of_release_price_suppliers`: 그 모델명의 `stock`·입고가 없음 폰: `release_price` 거래처 둘, `cost_wait` 거래처 하나, 입고가 있는 것 하나, 시험 폰 하나 → `PATCH {"release_price":319000}`의 `cost_wait_fill == 2` → `fill-cost` → `{"updated":2}`, `cost_set` `auto: true` 둘 · 다시 → `{"updated":0}` · 출고가 없는 모델명 → 409 `bad_state`.
  - `add_colour`: `{"model_name_id":…,"colour":"블루"}` → `{model_id, model_name_id, colour:"블루"}` · 같은 색상 → 409 `duplicate` `field: "colour"` · 없는 모델명 → 400 `field: "model_name_id"`.
  - `import_preview_and_apply`: 처음 표 = `SM-A175N_128G`(펫네임 `갤럭시 A17`, 색상 `그레이`, 출고가 319000)뿐. 글(`\r\n` 줄바꿈) = ① `모델명 | 펫네임 | 색상 | 출고가` ② `SM-S948N_256G | 갤럭시 S26 | 코발트 바이올렛 | 1,200,000원` ③ 빈 줄 ④ `SM-A175N_128G | | 화이트 |` ⑤ `SM-A175N_128G | 갤럭시 A17 | | 299000`(기존 출고가 319000) ⑥ `SM-A175N_128G | 갤럭시 A17 | 그레이 | 299000` ⑦ `UIP17-256-NP | | | 12만` → `{"applied":false,"add_names":1,"add_colours":2,"change":1,"same":1,"bad":[{"line":7,"why":"출고가가 숫자가 아니에요"}]}`이고 DB 그대로 · `apply: true` → 같은 수와 `applied: true`, 새 모델명의 `kind == "휴대폰"`, `capacity == null`, `SM-A175N_128G`의 용량 그대로, 출고가 299000, `price_set` 둘 · 501줄 → 400 `field: "text"` · `set_moving(true)` 아래 미리 보기 200, `apply: true` 503 `moving`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t26_pc_models` → FAIL(404).
- [ ] **Step 3: 구현** — 위대로. 미리 보기와 넣기는 같은 계산 함수를 써요(읽기 연결로 계산 → `apply`면 쓰기 트랜잭션 안에서 다시 계산해 넣어요).
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/pc inventory/server/tests/t26_pc_models.rs` → `feat(server): PC 모델 표(모델명·색상·여러 줄 붙여넣기·출고가 채우기)`

### Task 9: 원가 대기

**Files:**
- Create: `inventory/server/src/pc/cost.rs`
- Modify: `inventory/server/src/pc/mod.rs`(주소 셋)
- Test: `inventory/server/tests/t27_pc_cost.rs`

**Interfaces:**
- Consumes: Task 4 `pc_model`, Task 6 `input::money`, Task 5 `input::{obj, flag}`, Task 2 `record`, Task 1 `OfficeGet`·`OfficeWrite`·`OfficeRead`·`write_ok`, 1A `numbers::normalize_query`, `limits::UNITS_MAX`.
- Produces:
  ```rust
  pub fn cost_wait_groups(conn: &Connection) -> rusqlite::Result<Value>   // {total, groups}
  pub struct PasteLine { pub line: usize, pub number: String, pub cost: i64 }
  pub fn parse_paste(text: &str) -> Result<(Vec<PasteLine>, Vec<Value>), ApiError>   // (읽은 줄, bad_lines[{line, why}])
  ```

정한 값:
- 원가 대기 = `state = 'stock' AND cost IS NULL AND test = 0`. `GET /cost-wait`(`OfficeGet`) → `{total, groups:[{supplier, in_date, batch_id, model, units:[{unit_id, brand, number, carrier}]}]}`. 묶음 하나·모델 하나가 한 무리이고, `in_date` → 거래처 이름(없으면 맨 뒤) → `batch_id` → 모델명 차례, 무리 안 폰은 `unit_id` 차례.
- `POST /cost-wait/apply`(`OfficeWrite`) `{unit_ids, cost}`: `unit_ids`가 비었거나 500개를 넘거나 정수가 아니거나 없는 번호가 있으면 400 `field: "unit_ids"`(아무것도 안 바꿔요) · `cost`는 돈. `stock`이 아님 → `skipped {why: "not_stock"}`, 값 있음 → `{why: "has_value"}`, 나머지는 `cost_auto = 0`으로 넣고 `cost_set {before: null, after, auto: false}` → `{updated, skipped}`(`skipped`는 받은 차례).
- `POST /cost-wait/paste`(`OfficeRead`) `{text, apply}`: `apply`가 참이면 그때 `write_ok`. `parse_paste`: `\n`으로 나누고 끝의 `\r`을 빼요. 빈 줄은 건너뛰고(줄 번호는 원래 차례), 빈 줄이 아닌 줄이 500을 넘으면 400 `field: "text"`. 줄에 탭이 있으면 탭으로, 없으면 빈칸 덩어리로 나눈 빈 칸 아닌 조각이 꼭 둘이어야 해요(아니면 `번호와 입고가 두 칸이 아니에요`). 첫 조각이 `일련번호`·`번호`인 줄은 머리줄로 건너뛰어요. 번호는 `normalize_query`로 맞추고, 비었거나 40자를 넘으면 `번호가 맞지 않아요`. 입고가는 쉼표·빈칸·끝의 `원`을 빼고 숫자가 아니면 `입고가가 숫자가 아니에요`, 1억 넘음 `입고가가 너무 커요`. 앞 줄과 같은 번호면 `같은 번호가 또 있어요`. 줄이 200자를 넘으면 `줄이 너무 길어요`. 한 줄은 이 차례로 봐요: 200자 → 두 칸 → 머리줄 → 번호 → 입고가 → 겹침(처음 걸린 까닭 하나만 남겨요).
- 맞추기(시험 아닌 `stock` 폰, 브랜드 상관없이 그 번호 모두): 입고가 없음 → `matched {unit_id, number, cost: <붙인 값>}`, 있음 → `has_value {unit_id, number, cost: <지금 값>}`, 없음 → `not_found`에 번호 → `{applied, matched, has_value, not_found, bad_lines}`. `apply: true`는 `matched`만 한 트랜잭션에서 넣고(사람이 넣은 값, `cost_set auto: false`) 같은 모양에 `applied: true`.

- [ ] **Step 1: 시험 쓰기**(`tests/t27_pc_cost.rs`. `cost_wait` 거래처로 확인한 묶음들)
  - `cost_wait_groups_shape`: 묶음 A(모델 M 둘, N 하나), 시험 묶음 하나, `pending` 묶음 하나 → `total == 3`, `groups`는 A의 M·N 두 무리, 칸이 정확히 위 모양이고 `model`은 Task 4의 모델 모양.
  - `apply_skips_and_refuses`: `{"unit_ids":[a,b,c,d],"cost":300000}`(c는 값 있음, d는 `pending`) → `{"updated":2,"skipped":[{"unit_id":c,"why":"has_value"},{"unit_id":d,"why":"not_stock"}]}`, `cost_set` `auto: false` 둘 · `[]`·501개·없는 번호 섞임 → 400 `field: "unit_ids"`이고 아무것도 안 바뀌어요 · `cost: 1.5` → 400 `field: "cost"`.
  - `paste_preview_then_apply`: `"0000001\t300000\nTESTSN0001\t1200000\n9999999\t100"`(`0000001`은 원가 대기, `TESTSN0001`은 1150000이 있음) → `matched == [{"unit_id":…,"number":"0000001","cost":300000}]`, `has_value == [{…,"number":"TESTSN0001","cost":1150000}]`, `not_found == ["9999999"]`, `bad_lines == []`, DB 그대로 · `apply: true` → `applied == true`, `0000001`만 300000.
  - `excel_paste_variants_never_500`(Review Focus 2): 한 글에 `\r\n` 줄바꿈, ① `일련번호\t입고가` ② `0000002\t1,200,000원` ③ 빈 줄 ④ `0000003   250000` ⑤ `testsn0002\t5000` ⑥ `0000-004\t1000` ⑦ `0000005\t1\t2` ⑧ `0000006\tabc` ⑨ `0000002\t9` ⑩ 300자 줄 ⑪ `0000007\t100000001` → 200이고 `matched`의 번호가 `["0000002","0000003","TESTSN0002","0000004"]`(넷 다 원가 대기로 만들어 둠, 값 1200000·250000·5000·1000), `bad_lines == [{"line":7,"why":"번호와 입고가 두 칸이 아니에요"},{"line":8,"why":"입고가가 숫자가 아니에요"},{"line":9,"why":"같은 번호가 또 있어요"},{"line":10,"why":"줄이 너무 길어요"},{"line":11,"why":"입고가가 너무 커요"}]` · 같은 글을 `set_moving(true)` 아래 미리 보기 200, `apply: true` 503.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t27_pc_cost` → FAIL(404).
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/pc inventory/server/tests/t27_pc_cost.rs` → `feat(server): PC 원가 대기(묶음·모델별 넣기·엑셀 붙여넣기)`

### Task 10: 번호 찾기 · 사진 · 미리 보기

**Files:**
- Create: `inventory/server/src/pc/lookup.rs`, `inventory/server/src/pc/photos.rs`
- Modify: `inventory/server/src/pc/mod.rs`(`POST /lookup`), `inventory/server/src/http/mod.rs`(사진 주소 둘), `inventory/server/Cargo.toml`·`inventory/server/Cargo.lock`
- Test: `inventory/server/tests/t28_pc_lookup_photos.rs`

**Interfaces:**
- Consumes: Task 4 `unit_json`·`events_of_unit`, Task 1 `OfficeRead`·`OfficeGet`, 1A `numbers::normalize_query`, `photos::{path_of, stored}`(1A Task 15), `ApiError::into_response`.
- Produces:
  ```rust
  // src/pc/lookup.rs
  pub fn lookup_numbers(v: &Value) -> Result<Vec<String>, ApiError>   // 맞추고 겹친 것을 뺀 번호들
  // src/pc/photos.rs
  pub const THUMB_SIDE: u16 = 320;
  pub const THUMB_QUALITY: u8 = 70;
  pub const THUMB_PIXELS_MAX: u64 = 40_000_000;      // 머리의 가로 × 세로가 이보다 크면 풀지 않아요
  pub const THUMB_DECODE_MAX: usize = 16 << 20;      // set_max_decoding_buffer_size
  pub static THUMB_SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);   // 한꺼번에 푸는 수
  pub fn thumb(jpeg: &[u8]) -> Option<Vec<u8>>
  pub async fn photo(g: Result<OfficeGet, ApiError>, State(st): State<St>, Path(sha256): Path<String>) -> Response
  pub async fn photo_thumb(g: Result<OfficeGet, ApiError>, State(st): State<St>, Path(sha256): Path<String>) -> Response
  ```

정한 값:
- `Cargo.toml`에 이 두 줄만 더해요(다른 의존성은 그대로):
  ```toml
  jpeg-decoder = { version = "0.3.2", default-features = false }
  jpeg-encoder = { version = "0.7.1", default-features = false, features = ["std"] }
  ```
- `POST /lookup`(`OfficeRead`, 쓰기 멈춤에도 돼요) `{numbers}`: 글의 목록이어야 하고(아니면 400 `field: "numbers"`), 받은 글이 500개를 넘으면 400. 글마다 `normalize_query`, 빈 것은 빼고, 40자를 넘으면 400, 앞에서 나온 번호는 빼요(처음 차례). 남은 것이 없으면 400. 답 `{results:[{query, units}]}` — `units`는 그 번호의 폰 모두(브랜드·상태·시험 상관없이) 묶음의 `registered_at` 늦은 것부터(같으면 `unit_id` 큰 것부터), 한 줄 = `unit_json` + `{batch_id, in_date, place_name, supplier, supplier_name, events}`(`place_name` = 폰의 지금 위치 이름, `supplier` = `{supplier_id, name}` 또는 `null`, `supplier_name` = 묶음에 적은 이름, `events` = `events_of_unit`).
- `GET /pc/photos/{sha256}`·`/thumb`(`/pc/api` 밖. `X-Gp-*`는 없고 바깥 층이 `no-store`·`X-Robots-Tag`를 붙여요): 로그인 없음 401, `sha256`이 소문자 16진수 64자가 아니거나 `photos::stored`가 거짓이면 404. 성공은 200 `Content-Type: image/jpeg` + `X-Content-Type-Options: nosniff`. 실패도 JSON 오류 본문에 `nosniff`를 붙여요. 파일 읽기·줄이기는 `tokio::task::spawn_blocking` 안에서 해요(`tokio`의 `fs` 피처를 켜지 않아요). `/thumb`는 `THUMB_SLOTS.acquire()`로 자리를 받은 뒤에만 `spawn_blocking`으로 `thumb`를 불러요(한꺼번에 둘까지).
- `thumb`(설계 5-5 'PC 미리 보기는 크기·메모리 한도를 두고'): `jpeg_decoder::Decoder::new` → `set_max_decoding_buffer_size(THUMB_DECODE_MAX)` → `read_info` → `info()`의 `width as u64 * height as u64`가 `THUMB_PIXELS_MAX`를 넘으면 `None`(풀지 않아요) → `scale(THUMB_SIDE, THUMB_SIDE)`(`scale()`가 고르는 1/1·1/2·1/4·1/8 가운데 한 변이라도 320 이상인 가장 작은 크기. 직접 계산하지 않아요) → `decode` → 픽셀이 `RGB24`면 `ColorType::Rgb`, `L8`이면 `Luma`, 그 밖(`CMYK32`·`L16`)이나 깨진 파일은 `None` → `jpeg_encoder::Encoder::new(&mut out, THUMB_QUALITY).encode(…)`. 저장하지 않고 부를 때마다 만들어요. `None`이면 404(화면이 '미리 보기 없음').

- [ ] **Step 1: 시험 쓰기**(`tests/t28_pc_lookup_photos.rs`. 큰 JPEG는 시험 안에서 `jpeg_encoder`로 1600×1200·200×100 무늬를 만들어요)
  - `lookup_gives_everything_newest_first`: `0000001`을 묶음 A(T0)에서 반려 → 묶음 B(T0 + 1시간)로 다시 등록·확인·`PATCH units {"cost":300000}`·묶음 결제 바꿈 → `{"numbers":["0000001"]}` → `results[0].query == "0000001"`, `units`는 [B의 폰, A의 폰] · B 폰에 `cost == 300000`, `batch_id`, `in_date`, `place_name == "창동"`, `supplier.name == "시험거래처"`, `events`에 `cost_set`과 묶음의 `payment_set`(`unit_id: null`)이 있고 최근 것부터 · A 폰 `removed_reason == "다른 매장 박스"`.
  - `lookup_paste_variants`(Review Focus 4): `{"numbers":[" 0000001 ","testsn0001","0000-001","","0000001"]}` → `results`의 `query`가 정확히 `["0000001","TESTSN0001"]` · 모르는 번호 → `units == []` · 501개 → 400 `field: "numbers"` · `[]`·`[""," "]`·`[1]`·41자 → 400 `field: "numbers"` · `set_moving(true)` 아래 200 · `Origin` 없음 → 403 `bad_origin`.
  - `photo_and_thumb`: 1600×1200 사진을 단 폰을 앱으로 등록하고 `PUT /api/v1/photos/{sha}` → `GET /pc/photos/{sha}`(개통실 쿠키) → 200, `image/jpeg`, `nosniff`, `no-store`, `X-Robots-Tag`, `X-Gp-Epoch` 없음, 바이트가 같음 · `/thumb` → 200 `image/jpeg`이고 `jpeg_decoder`로 읽은 크기가 400×300 · 200×100 사진의 `/thumb` → 200×100 · 쿠키 없음 → 401(JSON, `nosniff`) · 모르는 `sha` → 404 · `zz` → 404 · 기다리는 사진 → 404 · 앞 2바이트만 `FF D8`이고 나머지가 쓰레기인 파일을 받은 사진으로 넣으면(파일 + `photos` 줄을 바로) 큰 사진 200, `/thumb` 404.
  - `thumb_refuses_huge_header`: 시험 안에서 `jpeg_encoder`로 만든 16×16 JPEG의 SOF0(`FF C0`) 머리에서 높이·너비 2바이트씩을 `FF FF`로 바꿔(65535×65535) 받은 사진으로 넣어요(파일 + `photos` 줄을 바로) → `/thumb` 404 · 큰 사진 `GET /pc/photos/{sha}` 200(바이트 그대로) · 그 뒤 `GET /pc/api/session` 200 · `photos::thumb(<그 바이트>) == None`(단위 시험).
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t28_pc_lookup_photos` → 컴파일 실패(`jpeg_encoder` 없음).
- [ ] **Step 3: 구현** — 위대로. `Cargo.lock`은 `cargo build --locked`가 아니라 `cargo build`로 한 번 고친 뒤 같이 커밋해요(두 크레이트 말고 새 줄이 없어야 해요).
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. `cargo check --locked --target x86_64-pc-windows-gnu --all-targets` → 오류 0. `cargo tree -e normal | grep -c jpeg` → 2.
- [ ] **Step 5: 커밋** — `git add inventory/server/Cargo.toml inventory/server/Cargo.lock inventory/server/src/pc inventory/server/src/http/mod.rs inventory/server/tests/t28_pc_lookup_photos.rs` → `feat(server): PC 번호 찾기·사진·미리 보기(jpeg-decoder·jpeg-encoder)`

### Task 11: 거래처 · 설정 · 위치 · 짝 맞춤 · 명단

**Files:**
- Create: `inventory/server/src/pc/setup.rs`
- Modify: `inventory/server/src/pc/mod.rs`(주소 열하나)
- Test: `inventory/server/tests/t29_pc_setup.rs`

**Interfaces:**
- Consumes: Task 6 `input::{Patch, only_fields, patch_text, patch_bool, patch_id}`, Task 5 `input::{obj, text, carrier}`, Task 2 `setting`, Task 1 `OfficeGet`·`OfficeWrite`·`AdminGet`·`AdminWrite`, 1A `db::insert_with_random_id`, `settings::{get_json, set_json}`·`SettingsCache::reload`, `ids::version_triplet`, `auth::roster::sweep`, `local_kv`의 `roster`.
- Produces:
  ```rust
  pub fn supplier_row(conn: &Connection, supplier_id: i64) -> rusqlite::Result<Option<Value>>
  pub fn place_row(conn: &Connection, place_id: i64) -> rusqlite::Result<Option<Value>>
  pub fn settings_json(st: &St) -> Value      // {office_names, payment_methods, carriers, min_app_version}
  pub fn aliases_json(conn: &Connection) -> rusqlite::Result<Value>   // {aliases, unmapped}
  pub fn roster_json(conn: &Connection) -> rusqlite::Result<Option<Value>>   // {staff, stores, fetched_at}
  ```

정한 값:
- 거래처 줄 `{supplier_id, name, cost_rule, default_payment, default_carrier, active}`. `GET /suppliers`(`OfficeGet`) → `{suppliers}` 안 쓰는 것도, 이름 차례 · `POST /suppliers`(`OfficeWrite`) `{name, cost_rule?, default_payment?, default_carrier?}`: 이름 1~60자, 없으면 `release_price`·`여신`·`null`, `cost_rule`은 둘 가운데(아니면 400 `field`), `default_payment`는 설정 목록의 글, `default_carrier`는 목록 글(아니면 400 `bad_carrier`), 겹침 409 `duplicate` `field: "name"` · `PATCH /suppliers/{id}`(`OfficeWrite`): `name`·`cost_rule`·`default_payment`·`active`(비울 수 없음), `default_carrier`(비울 수 있음). 이미 들어온 묶음·폰은 안 건드려요.
- `GET /settings`(`AdminGet`) → `settings_json`. `PATCH /settings`(`AdminWrite`) 칸: `office_names`(명단 사본에 있는 이름만, 겹침 없음. 빈 목록 돼요) · `payment_methods`·`carriers`(1~60자 글 1개 이상, 겹침 없음, `carriers`에 `unknown` 안 됨) · `min_app_version`(`version_triplet`) — 틀리면 400 `field` = 그 칸. 바뀐 칸마다 `settings_changed {what:"settings", id:null, field, before, after}` → 트랜잭션 뒤 `settings.reload` → `settings_json`. 개통실에서 빠진 사람의 쿠키는 다음 요청에서 끊겨요(Task 1의 `Guard` ④).
- 명단 사본이 없으면 `GET /roster`·`PATCH /settings`(`office_names`가 있을 때)가 먼저 `roster::sweep`을 한 번 해요(트랜잭션 밖). 그래도 없으면 503 `attendance_down`.
- 위치 줄 `{place_id, name, sort, active}`. `GET /places`(`AdminGet`) → `{places}` 안 쓰는 것도, `sort`·이름 차례 · `POST /places` `{name, sort?}`(없으면 지금 가장 큰 `sort` + 1), 겹침 409 `duplicate` `field: "name"`, `insert_with_random_id` · `PATCH /places/{id}` `name`·`sort`(정수)·`active`.
- `GET /place-aliases`(`AdminGet`) → `{aliases:[{store, place_id}](deleted = 0, store 차례), unmapped:[명단 사본의 stores 가운데 짝이 없는 것]}` · `PUT /place-aliases`(`AdminWrite`) `{store, place_id}`: `store` 1~60자, `place_id`가 사용 중인 위치가 아니면 400 `field: "place_id"`, `null`이면 `deleted = 1`, 값이면 `ON CONFLICT(store) DO UPDATE SET place_id, deleted = 0` → 같은 `GET` 모양 + `settings_changed {what:"place_alias", id: store, field:"place_id", before, after}`.
- `GET /roster`(`AdminGet`) → `{staff:[{name, home_store, test}], stores, fetched_at}`(사본의 `gen`·`dup`은 빼요, `fetched_at` = 사본의 `at`).
- 거래처·위치는 새로 만들면 `settings_changed`(`field: null`), 고치면 바뀐 칸마다 하나예요.

- [ ] **Step 1: 시험 쓰기**(`tests/t29_pc_setup.rs`. 시험마다 처음에 `ts.run(roster::sweep(&ts.state))`)
  - `suppliers_crud`: `POST {"name":"새거래처"}` → `{"supplier_id":<1..=2147483647>,"name":"새거래처","cost_rule":"release_price","default_payment":"여신","default_carrier":null,"active":true}` · 같은 이름 → 409 `duplicate` `field: "name"` · `default_carrier: "없는"` → 400 `bad_carrier` · `cost_rule: "free"` → 400 `field: "cost_rule"` · `PATCH {"active":false}` → 앱 `GET /api/v1/lists`에서 빠지고 PC `GET /suppliers`에는 남아요 · `PATCH {"default_carrier":null}` → `null` · 확인된 폰이 있는 거래처의 `cost_rule`을 바꿔도 그 폰의 입고가 그대로 · 기록 `settings_changed` `what: "supplier"`.
  - `settings_admin_only_and_validated`: 개통실 `GET /settings` → 403 `forbidden` · 관리자 → `{"office_names":["박시험"],"payment_methods":["여신"],"carriers":["SKT","KT","LG U+","자급제"],"min_app_version":"0.1.0"}` · `PATCH {"payment_methods":["여신","카드"]}` → 그 모양이 돌아오고 `GET /pc/api/lists`의 `payment_methods`도 바뀌어요 · `[]`·`["여신","여신"]` → 400 `field: "payment_methods"` · `{"carriers":["SKT","unknown"]}` → 400 `field: "carriers"` · `{"min_app_version":"1.2"}` → 400 · `{"office_names":["없는사람"]}` → 400 `field: "office_names"` · `settings_changed` 기록에 `before`·`after`.
  - `office_removed_while_logged_in_is_cut`(Review Focus 5): `pc_office("박시험")` 200 → 관리자 `PATCH {"office_names":[]}` → `박시험`의 `GET /session` 401, 세션 `ended_why = "role"` · 다시 넣고 새 세션 → `door.remove_person("박시험")` + `roster::sweep` → 401, `ended_why = "roster"`.
  - `places_and_aliases`: `POST /places {"name":"새위치"}` → `sort` = 그 전의 가장 큰 `sort` + 1, `active == true` · 같은 이름 409 · `PATCH {"active":false}` · `PUT /place-aliases {"store":"다산","place_id":<새위치>}` → 400 `field: "place_id"` · `{"store":"새매장","place_id":<창동>}` → `aliases`에 들어가요 · `{"store":"새매장","place_id":null}` → 빠져요(`deleted = 1`) → 다시 넣기 돼요 · 명단 사본의 매장 가운데 짝이 없는 것이 `unmapped`.
  - `roster_copy`: `GET /roster` → `staff`의 한 줄이 정확히 `{name, home_store, test}`, `fetched_at` = 사본의 `at` · 사본이 없는 새 서버(`Opts { jobs: false, .. }`)에서는 `GET /roster`가 먼저 명단을 받아요(`door.count("roster")`가 1 늘어요) · 그때 입구가 `NoAnswer`면 503 `attendance_down`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t29_pc_setup` → FAIL(404).
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/pc inventory/server/tests/t29_pc_setup.rs` → `feat(server): PC 거래처·설정·위치·짝 맞춤·명단`

### Task 12: 폰·브라우저 승인 · 되돌리기 · 서버 상태 자리(`Ops`) · 앱 주소 QR

**Files:**
- Create: `inventory/server/src/pc/admin.rs`, `inventory/server/src/pc/ops.rs`, `inventory/server/src/pc/qr.rs`
- Modify: `inventory/server/src/pc/mod.rs`(주소 열하나), `inventory/server/src/pc/notices.rs`(`Ops`의 셋), `inventory/server/src/lib.rs`(`AppState.ops`, `build_state`), `inventory/server/Cargo.toml`·`inventory/server/Cargo.lock`(`qrcodegen`)
- Test: `inventory/server/tests/t30_pc_admin_ops.rs`

**Interfaces:**
- Consumes: Task 1 `AdminGet`·`AdminWrite`·`path_id`·`path_uuid`·`pass`, Task 4 `batch_view`·`unit_json`, Task 5 `input::{obj, reason}`, 1A `auth::devices::{approve, reject, release, share}`, `intake::arrows::{apply, Arrow}`, `ModeCtl`, `Disk::free_bytes`, `ServerClock::pc_minus_google_ms`, `DoorClient::status`·`DoorState::as_str`, `db::schema::SCHEMA_VERSION`, `ServerConfig::{db_path, data_dir}`, Task 1 `OfficeGet`, `SettingsCache::public_url`, `qrcodegen::{QrCode, QrCodeEcc}`.
- Produces:
  ```rust
  // src/pc/ops.rs — 계획 3이 진짜 Ops를 넣어요(서비스·백업·업데이트·윈도우·cloudflared).
  pub trait Ops: Send + Sync + 'static {
      fn report(&self) -> Value;                 // {restarts, errors, backup, update, windows, cloudflared, drive, restored}
      fn notices(&self) -> Vec<&'static str>;    // "backup_stale"·"restored"·"sac_on" 가운데
      fn can_update_now(&self) -> bool;
      fn update_now(&self) -> Result<(), ApiError>;
  }
  pub struct NoOps;                              // 1B의 기본값: '아직 몰라요'
  pub struct OpsCell { /* started_at: i64, RwLock<Arc<dyn Ops>> */ }
  impl OpsCell { pub fn new(started_at: i64) -> OpsCell; pub fn set(&self, ops: Arc<dyn Ops>);
      pub fn get(&self) -> Arc<dyn Ops>; pub fn started_at(&self) -> i64 }
  pub async fn status_json(st: &St) -> Result<Value, ApiError>
  // src/pc/admin.rs
  pub fn device_row(conn: &Connection, device_id: i64) -> rusqlite::Result<Option<Value>>
  // src/pc/qr.rs
  pub const QR_BORDER: i32 = 4;
  pub fn qr_svg(text: &str) -> Option<String>   // 못 만들면(너무 긺) None
  pub async fn address_qr(g: Result<OfficeGet, ApiError>, State(st): State<St>) -> Response
  // src/lib.rs
  pub struct AppState { …, pub ops: OpsCell }   // build_state가 OpsCell::new(clock.now_ms())로 넣어요
  ```

정한 값:
- 기기 줄(약속 2-13) `{device_id, kind, person, state, shared, model, first_seen_at, last_seen_at, approved_by, replaces}`. `replaces` = `pending`인 앱 기기면 그 사람의 `approved`·`shared = 0`인 다른 앱 기기 가운데 `device_id`가 가장 작은 것의 `{device_id, model}`, 없거나 PC면 `null`. `GET /devices`(`AdminGet`) → `{devices}`를 상태 `pending` → `approved` → `released` → `rejected` 차례, 그 안은 `last_seen_at` 늦은 것부터(같으면 `device_id` 큰 것부터).
- `POST /devices/{device_id}/approve`·`reject`·`release`·`share`(`AdminWrite`, 본문은 읽어 버려요) → `path_id` → `auth::devices`의 그 함수(하는 사람 = 세션 `actor()`. 404·409는 그 함수의 것 그대로) → 기기 줄. `approve`만 `"released_device_id"`(없으면 `null`)를 더해요.
- 되돌리기 셋(`AdminWrite`, `{reason}` 꼭): `POST /batches/{batch_id}/undo-confirm` → `apply(UndoConfirm, …, Some(사유))` → 묶음 보기 · `POST /batches/{batch_id}/undo-reject` → `apply(UndoRejectBatch, …)` → 묶음 보기 · `POST /units/{unit_id}/undo-reject` → 그 폰의 묶음(없으면 404)으로 `apply(UndoRejectUnit, …, Some(unit_id), …)` → 폰 한 대. 입고가·`cost_auto`·폰의 결제는 안 건드려요. `number_alive`(`units[]`)·`bad_state`는 `apply`의 답 그대로예요.
- `GET /status`(`AdminGet`) 칸은 정확히 이 차례: `v`(1) · `mode`(`not_active` → `moving` → `clock_wrong` → `normal` 가운데 먼저 맞는 것) · `sent_at`(지금) · `server_version` · `schema_version`(`SCHEMA_VERSION`) · `started_at`(`ops.started_at()`) · `restarts` · `errors` · `backup` · `update` · `disk_free_mb`(`disk.free_bytes(data_dir)` ÷ 1,048,576 내림, 모르면 `null`) · `db_size_mb`(DB 파일 + `-wal` 파일 크기 합 ÷ 1,048,576 내림. 없는 파일은 0, `spawn_blocking` 안의 `std::fs::metadata`) · `photos_size_mb`(받은 사진 `photos.size` 합 ÷ 1,048,576 내림) · `clock_offset_ms`(`pc_minus_google_ms`, 모르면 `null`) · `windows` · `cloudflared` · `drive` · `door`(`{state, last_ok_at, code_ver, needs_redeploy}`) · `can_update_now` · `restored`. `restarts`…`restored` 가운데 `Ops`가 주는 칸은 `report()`의 그 칸이고, `report()`에 없으면 `NoOps`의 값이에요.
- `NoOps::report()`(정확히): `{"restarts":[],"errors":[],"backup":{"full_at":null,"full_ok":null,"delta_at":null,"delta_ok":null,"photos_at":null,"photos_ok":null},"update":{"last_check_at":null,"last_result":"none","staged_version":null},"windows":{"build":null,"active_hours_start":null,"active_hours_end":null,"reboot_pending":null,"smart_app_control":"unknown"},"cloudflared":{"version":null,"service":null},"drive":{"used_mb":null,"free_mb":null},"restored":null}` · `notices()` = `[]` · `can_update_now()` = 거짓 · `update_now()` = 409 `bad_state`.
- `POST /update-now`(`AdminWrite`, 본문은 읽어 버려요): `can_update_now()`가 거짓이면 409 `bad_state`, 참이면 `update_now()?` → `{"started":true}`.
- 앱 주소 QR(약속 4-2 [정함] '앱 주소 바꾸기 QR(PC 화면이 띄워요)', 설계 11-2): `Cargo.toml`에 `qrcodegen = "1.8.0"` 한 줄만 더해요(다른 의존성 없음. `cargo info`로 판을, 한 번의 `cargo check --target x86_64-pc-windows-gnu`로 윈도우를 확인했어요). `GET /address-qr.svg`(`OfficeGet`): `settings.public_url()`이 없으면 404 `not_found`, 있으면 `qr_svg(<그 글 그대로>)` → 200 `Content-Type: image/svg+xml` + `X-Content-Type-Options: nosniff`(+ `/pc/api` 층의 `X-Gp-Epoch`·`X-Gp-Now`, 바깥 층의 `no-store`·`X-Robots-Tag`). `qr_svg`가 `None`이면 404. `qr_svg`: `QrCode::encode_text(text, QrCodeEcc::Medium)` → 한 변 `D = size + 2 × QR_BORDER`, 글은 정확히 `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 D D" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="…" fill="#000"/></svg>`이고 `d`는 검은 칸 (x, y)마다 `M{x+4},{y+4}h1v1h-1z`(y 다음 x 차례)예요. 바깥 글(주소 자체 포함)은 SVG에 들어가지 않고 요소는 `svg`·`rect`·`path`뿐이에요.
- `notices`는 Task 1의 다섯 뒤에 `ops.notices()`에 든 것을 이 차례로 더해요(모르는 코드는 버려요): `backup_stale` "백업이 하루 넘게 안 됐어요" · `restored` "백업에서 되살린 서버예요. 서버 상태를 확인해 주세요" · `sac_on` "스마트 앱 컨트롤이 켜져 있어요. 업데이트가 막힐 수 있어요".

- [ ] **Step 1: 시험 쓰기**(`tests/t30_pc_admin_ops.rs`. 시험 안에 `struct FakeOps { can: bool, codes: Vec<&'static str>, calls: AtomicUsize }`를 두고 `Ops`를 구현해요)
  - `devices_list_and_replaces`: `ts.login("김시험","0420")`(승인된 앱 기기 A) + `ts.login_on(<다른 설치 번호>, "김시험", "0420", None)`(대기 B) + PC 개통실 로그인 하나(대기 브라우저 C) → 관리자 `GET /devices` → 맨 앞 둘이 `pending`이고 B의 `replaces == {"device_id":A,"model":<A의 모델>}`, C의 `replaces == null`, 한 줄의 칸이 정확히 위 열 칸 · 개통실 → 403 `forbidden`.
  - `approve_reject_release_share`: B `approve` → `state == "approved"`, `released_device_id == A`이고 A의 열쇠로 `GET /api/v1/me` → 401 · C `reject` → `state == "rejected"`, `released_device_id` 칸 없음 · B `share` → `shared == true` · B `release` → `released`, `shared == false` · 이미 승인된 줄 `approve` → 409 `bad_state` · 없는 번호 → 404 · `abc` → 404 · `device_approved` 기록의 `actor_name == "관리자"`.
  - `undo_needs_admin_and_reason`: `release_price` 319000으로 확인된 묶음 → 개통실 `undo-confirm` → 403 `forbidden` · 관리자 `{}` → 400 `field: "reason"` · `{"reason":"잘못 확인"}` → 200 묶음 보기 `state == "pending"`, 폰 `pending`, `cost == 319000`, `cost_auto == true`, `undone` 기록(사유 `잘못 확인`)이 폰마다 · 개통실이 다시 `confirm` → 입고가 그대로, 새 `cost_set` 없음.
  - `undo_reject`: 반려된 묶음 `undo-reject {"reason":"잘못 반려"}` → `pending` · [빼기]한 폰 `units/{id}/undo-reject` → 폰 `pending` · [반려]로 반려된 폰의 폰 `undo-reject` → 409 `bad_state` · 묶음 A(`0000001`) 반려 → 묶음 B로 `0000001` 다시 등록(`pending`) → A `undo-reject` → 409 `number_alive`, `units[0].number == "0000001"`, A의 폰 그대로 `rejected`.
  - `status_has_not_yet_defaults`: `disk.set(107_374_182_400)` → 관리자 `GET /status` → 칸 이름이 정확히 위 차례, `v == 1`, `mode == "normal"`, `sent_at == now`, `schema_version == 1`, `disk_free_mb == 102400`, `db_size_mb >= 0`, `photos_size_mb == 0`, `NoOps`의 칸이 위 값과 정확히 같음, `door`의 칸이 정확히 넷, `can_update_now == false` · `set_moving(true)` → `mode == "moving"`(GET이라 200) · 개통실 → 403.
  - `update_now_is_bad_state_until_plan_3`: `POST /update-now` → 409 `bad_state` · `ts.state.ops.set(Arc::new(FakeOps { can: true, .. }))` → 200 `{"started":true}`, `calls == 1` · 개통실 → 403.
  - `ops_notices_line`: `FakeOps { codes: vec!["sac_on","backup_stale","restored","what"], .. }` → `GET /session`의 `notices` = `[backup_stale, restored, sac_on]`이고 `message`가 위 글과 같음 · `set_moving(true)` → `moving`이 그 셋보다 앞.
  - `address_qr_svg`: `pc_office("박시험")` → `GET /pc/api/address-qr.svg` → 200, `Content-Type: image/svg+xml`, `nosniff`, `X-Gp-Epoch` 있음, `no-store` · 본문이 `<svg xmlns="http://www.w3.org/2000/svg"`로 시작하고 `</svg>`로 끝나요, `<svg`·`</svg>`가 하나씩, `<rect`·`<path`는 하나씩이고 `/>`로 닫혀요, `<` 뒤의 요소 이름이 `svg`·`rect`·`path`(와 `/svg`)뿐, `<script`·`<text`·`href`와 빈칸 + `on` + 영문자 + `=` 꼴이 없고 `public_url` 글도 없어요(잘 짜인 글) · 되읽기: `d`의 `M{x},{y}` 모음이 시험 안에서 `QrCode::encode_text(base, QrCodeEcc::Medium)`으로 만든 검은 칸 (x + 4, y + 4) 모음과 같아요 · 쿠키 없음 → 401 · `public_url`을 `null`로(`set_json` + `reload_sync`) → 404 `not_found` · `POST` → 405.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t30_pc_admin_ops` → 컴파일 실패(`pc::ops` 없음).
- [ ] **Step 3: 구현** — 위대로. `report()`가 칸을 빠뜨려도 `status_json`이 `NoOps`의 칸으로 채워요(계획 3이 칸을 하나씩 채울 수 있게). `Cargo.lock`은 `cargo build`로 한 번 고쳐요(`qrcodegen` 한 줄 말고 새 줄이 없어야 해요).
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0. `cargo tree -e normal | grep -c qrcodegen` → 1.
- [ ] **Step 5: 커밋** — `git add inventory/server/Cargo.toml inventory/server/Cargo.lock inventory/server/src/pc inventory/server/src/lib.rs inventory/server/tests/t30_pc_admin_ops.rs` → `feat(server): PC 폰·브라우저 승인·되돌리기·서버 상태(계획 3 자리 Ops)·앱 주소 QR`

### Task 13: 화면 파일 · CSP · 로그인 화면 · 화면 틀

**Files:**
- Create: `inventory/server/src/pc/files.rs`, `inventory/server/pc/package.json`, `inventory/server/pc/index.html`, `inventory/server/pc/style.css`, `inventory/server/pc/icon.svg`, `inventory/server/pc/app.js`, `inventory/server/pc/tabs.js`, `inventory/server/pc/api.js`, `inventory/server/pc/dom.js`, `inventory/server/pc/logic.js`, `inventory/server/pc/view-login.js`, `inventory/server/pc/test/logic.test.mjs`
- Modify: `inventory/server/src/pc/mod.rs`(`pub mod files;`), `inventory/server/src/http/mod.rs`(`/pc`·`/pc/`·`/pc/{file}`), `.github/workflows/inventory-server.yml`(노드 시험 한 걸음)
- Test: `inventory/server/tests/t31_pc_files.rs`, `inventory/server/pc/test/logic.test.mjs`

**Interfaces:**
- Consumes: Task 1 `/pc/api/session`·`logout`, Task 2·3 `login`·`login/wait`, Task 4 `GET batches`(`pending_count`), Task 12 `notices`.
- Produces:
  ```rust
  // src/pc/files.rs — Task 14·15는 FILES에 줄만 더해요.
  pub const CSP: &str = "default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'";
  pub struct PcFile { pub path: &'static str, pub bytes: &'static [u8], pub content_type: &'static str }
  pub static FILES: &[PcFile];   // include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/pc/…"))
  pub async fn index() -> Response
  pub async fn file(Path(name): Path<String>) -> Response
  ```
  ```js
  // pc/logic.js — DOM을 쓰지 않아요(노드가 시험해요). Task 14·15가 함수를 더해요.
  export function titleFor(pendingCount)      // 0이면 '굳폰 재고', 아니면 '(n) 확인 대기'
  export function splitNumbers(text)          // 줄·쉼표로 나누고 서버 normalize_query와 같이 맞춘 뒤 빈 것·겹친 것을 빼요
  export function fmtWon(n)                   // 319000 → '319,000원', null → '원가 대기'
  export function parseMoney(text)            // 쉼표·빈칸·끝의 '원'을 빼고 정수, 빈 글 → null, 아니면 NaN
  export function fmtKst(ms)                  // 'MM-DD HH:mm'(UTC+9)
  export function fmtAgo(nowMs, atMs)         // '방금' · 'n분째' · 'n시간째' · 'n일째'
  export function copyNumbers(units)          // pending·stock 폰의 번호를 '\n'으로
  export function confirmState(view)          // {enabled, reasons[]}
  export function retryText(seconds)          // 올림 분: '11분 뒤에 다시 해 주세요'
  export function tabsFor(role)               // [{id, label}]
  export function parseHash(hash)             // {tab, batchId}
  export function shouldLogout(status, code, opts)   // 401 && code === 'unauthorized' && !opts?.keepScreen
  // pc/api.js
  export async function api(method, path, body, opts)   // 2xx → JSON, 아니면 throw {status, code, message, …error 칸}. opts {keepScreen}
  // pc/dom.js
  export function h(tag, attrs, ...children)
  export function clear(el)
  export function askText(title, opts)        // Promise<string|null>, opts {label, max, value}
  export function askYes(question)            // Promise<boolean>
  export function toast(text)
  // pc/tabs.js
  export const VIEWS                          // {pending, confirmed, rejected, cost, lookup, models, suppliers, status, settings, batch}: null 또는 async (root, ctx) => void
  // pc/view-login.js
  export function renderLogin(root, onDone)
  ```

정한 값:
- 주소(`http::router`, `/pc/api` 밖): `GET /pc`·`GET /pc/` → `index.html` · `GET /pc/{file}` → `FILES`에서 `path`가 같은 것, 없으면 404 JSON(`not_found`) + `nosniff`. 로그인이 없어도 돼요(비밀이 없어요). 다른 메서드는 axum 기본 405예요. 모든 화면 파일 답: `Content-Type`(`.html` `text/html; charset=utf-8` · `.js` `text/javascript; charset=utf-8` · `.css` `text/css; charset=utf-8` · `.svg` `image/svg+xml`) + `Content-Security-Policy: <CSP>` + `X-Content-Type-Options: nosniff`(바깥 층이 `no-store`·`X-Robots-Tag`를 붙여요).
- `FILES`(이 Task): `index.html`·`style.css`·`icon.svg`·`app.js`·`tabs.js`·`api.js`·`dom.js`·`logic.js`·`view-login.js`. `pc/package.json`은 `{"private": true, "type": "module"}` 한 줄이고(노드가 `logic.js`를 ES 모듈로 읽게. 의존성 없음) 내보내지 않아요. `pc/test/`·`pc/e2e/`도 내보내지 않아요.
- `index.html`: `<!doctype html>`, `lang="ko"`, `<meta charset="utf-8">`, `<title>굳폰 재고</title>`, `<link rel="icon" href="/pc/icon.svg">`, `<link rel="stylesheet" href="/pc/style.css">`, `<script type="module" src="/pc/app.js"></script>`, 몸은 `<main id="app"></main>`뿐이에요.
- `api.js`: `fetch('/pc/api' + path, {method, credentials: 'same-origin', cache: 'no-store', headers, body})`(본문이 있으면 `Content-Type: application/json`). 2xx → JSON. 아니면 본문의 `error`를 펴서 `{status, ...error}`를 던져요. **`shouldLogout(status, code, opts)`가 참일 때만**(401이고 `code === 'unauthorized'`이고 `opts.keepScreen`이 아님) 던지기 전에 `window.dispatchEvent(new Event('gp-logout'))`(세션이 끝났을 때). `bad_credentials` 같은 다른 401과 나머지 실패는 던지기만 해요. 연결 실패는 `{status: 0, code: 'network', message: '서버에 닿지 않아요. 잠깐 뒤 다시 해 주세요'}`.
- `dom.js`의 `h`: 속성은 `class`·`id`·`type`·`name`·`value`·`placeholder`·`title`·`alt`·`for`·`maxlength`·`inputmode`·`autocomplete`·`rows`·`disabled`·`checked`·`selected`·`data-*`, `href`는 `#`나 `/pc/`로 시작할 때만, `src`는 `/pc/`로 시작할 때만 받고, 다른 이름은 `throw`해요. `on: {click: fn, …}`은 `addEventListener`예요. 자식이 글이면 `document.createTextNode`, `null`·`false`는 건너뛰고 배열은 펴요. `askText`·`askYes`·`toast`는 `<dialog>`(`showModal`)와 `h`로 만들어요(`askText`는 [취소]·[확인], 빈 글이면 [확인]이 안 눌려요, `max` 기본 200. `toast`는 4초 뒤 사라지는 `div.toast`).
- `tabsFor(role)`: 개통실 = `확인 대기`(`pending`)·`최근 확인`(`confirmed`)·`최근 반려`(`rejected`)·`원가 대기`(`cost`)·`번호 찾기`(`lookup`)·`모델 표`(`models`)·`거래처`(`suppliers`), 관리자는 뒤에 `서버 상태`(`status`)·`설정`(`settings`). `parseHash`: `''`·`'#'`·모르는 값 → `{tab:'pending', batchId:null}`, `'#cost'` → `{tab:'cost', batchId:null}`, `'#batch/<id>'` → `{tab:'pending', batchId:'<id>'}`.
- `app.js`: 켜면 `GET /session` → 화면 틀(머리: `굳폰 재고` · `display` · [로그아웃], 그 아래 `notices`마다 `p.notice`, 탭 줄, 본문), 401이면 `renderLogin`. `hashchange`마다 `parseHash`로 그 탭(묶음 번호가 있으면 `VIEWS.batch`)을 `VIEWS[id](root, ctx)`로 그려요. `ctx` = `{session, tab, batchId, go(hash), refreshTitle()}`(`go`는 `location.hash`를 바꾸고, `refreshTitle`은 아래 제목 고치기를 바로 한 번 해요). `VIEWS`의 값이 `null`이면 `준비 중이에요`. 틀을 그린 때 바로 한 번, 그 뒤 30초(`30_000` ms)마다 `GET /batches?state=pending` → `document.title = titleFor(pending_count)`, `GET /session` → 알림 줄을 다시 그리고, 지금 탭이 목록 셋 가운데 하나이고 열린 `<dialog>`가 없고 글 칸에 커서가 없을 때만 그 탭을 다시 그려요. `gp-logout` → 로그인 화면, 제목 `굳폰 재고`. [로그아웃]은 답이 무엇이든 로그인 화면으로 가요: `try { await api('POST', '/logout') } catch {} finally { renderLogin(…) }`.
- `view-login.js`: [개통실] [관리자] 고르기. 개통실은 `이름`·`비밀번호(6자리)`(`type=password`, `inputmode=numeric`, `maxlength=6`, `autocomplete=off`), 관리자는 `관리자 비밀번호` → [로그인] → `POST /login`. `login`·`login/wait`는 둘 다 `api(…, {keepScreen: true})`로 불러서 어떤 401도 화면을 지우지 않아요. `ok` → `onDone()` · `pending` → `관리자 승인을 기다리고 있어요`를 보여 주고 3초(`3000` ms)마다 `POST /login/wait`(화면을 떠나면 멈춰요) · 429 → `retryText(retry_after_s)` · 그 밖의 실패(`bad_credentials`, `pin_too_short`, `login/wait`의 401(다른 곳에서 다시 로그인해 대기표가 바뀜) 등) → 기다리기를 멈추고 서버의 `message`를 그대로 보여 주고 입력 칸은 남겨 둬요. 비밀번호 칸은 실패하면 비워요.
- CI(`.github/workflows/inventory-server.yml`)의 `빌드와 시험` 뒤에 한 걸음을 더해요(러너에 깔린 Node를 써요. 패키지를 받지 않아요):
  ```yaml
      - name: PC 화면 논리 시험
        if: hashFiles('inventory/server/pc/test/logic.test.mjs') != ''
        working-directory: inventory/server
        run: |
          node --version
          node --test pc/test/logic.test.mjs
  ```

- [ ] **Step 1: 시험 쓰기**
  - `pc/test/logic.test.mjs`(`node:test`·`node:assert/strict`, `../logic.js`를 가져와요): `titleFor(3) === '(3) 확인 대기'`, `titleFor(0) === '굳폰 재고'` · `splitNumbers(' 0000001\r\ntestsn0001, 0000-002\n\n0000001\t')` → `['0000001','TESTSN0001','0000002']` · `fmtWon(319000) === '319,000원'`, `fmtWon(0) === '0원'`, `fmtWon(null) === '원가 대기'` · `parseMoney('1,200,000원') === 1200000`, `parseMoney(' ') === null`, `Number.isNaN(parseMoney('12만'))`, `Number.isNaN(parseMoney('1.5'))` · `fmtKst(1796360703000) === '12-04 14:05'` · `fmtAgo(T, T - 30_000) === '방금'`, `fmtAgo(T, T - 300_000) === '5분째'`, `fmtAgo(T, T - 7_200_000) === '2시간째'`, `fmtAgo(T, T - 172_800_000) === '2일째'` · `copyNumbers([{number:'0000001',state:'pending'},{number:'0000002',state:'rejected'},{number:'0000003',state:'stock'}]) === '0000001\n0000003'` · `confirmState({confirm_blockers:[]})` → `{enabled:true, reasons:[]}`, `confirmState({confirm_blockers:['own_batch','supplier_missing','model_missing','carrier_unknown','not_pending']})`의 `reasons` = `['내가 등록한 묶음은 다른 사람이 확인해요','거래처를 골라 주세요','모델 이름을 붙여 주세요',"통신사 '모름'을 채워 주세요",'확인할 폰이 없어요']`이고 `enabled === false` · `retryText(601) === '11분 뒤에 다시 해 주세요'`, `retryText(30) === '1분 뒤에 다시 해 주세요'` · `tabsFor('office').map(t => t.label)`이 위 일곱, `tabsFor('admin')`은 아홉 · `parseHash` 위 세 경우 · `shouldLogout(401,'unauthorized',{}) === true`, `shouldLogout(401,'bad_credentials',{}) === false`, `shouldLogout(401,'unauthorized',{keepScreen:true}) === false`, `shouldLogout(403,'forbidden',undefined) === false`.
  - `tests/t31_pc_files.rs`:
    - `pc_page_headers`: `GET /pc`·`GET /pc/` → 200, `text/html; charset=utf-8`, `Content-Security-Policy`가 `CSP`와 바이트까지 같음, `nosniff`, `no-store`, 본문에 `<script type="module" src="/pc/app.js"></script>` · `/pc/app.js` → `text/javascript; charset=utf-8`, CSP 있음 · `/pc/style.css` → `text/css; charset=utf-8` · `/pc/icon.svg` → `image/svg+xml`.
    - `unknown_pc_file_is_404`: `/pc/nope.js`·`/pc/package.json`·`/pc/logic.test.mjs`·`/pc/..%2FCargo.toml` → 404 JSON `not_found`, `nosniff` · `POST /pc` → 405.
    - `no_html_injection_in_pc_files`: `FILES`의 모든 글에(먼저 `xmlns="http://www.w3.org/2000/svg"`만 지우고) `innerHTML`·`outerHTML`·`insertAdjacentHTML`·`document.write`·`eval(`·`new Function`·`javascript:`·`http://`·`https://`·`<style`·`style=`·`srcdoc`·`setAttribute('on`·`setAttribute("on`이 없어요 · `index.html`의 `<script`는 정확히 하나이고 위 글이며, `index.html`에 빈칸 + `on` + 영문자 + `=` 꼴(인라인 이벤트 속성)이 없어요(정규식 없이 글자를 훑어요).
    - `every_import_is_embedded`: `CARGO_MANIFEST_DIR/pc` 맨 위의 파일(`package.json` 빼고) 이름 모음 = `FILES`의 `path` 모음 · 디스크 바이트 = 내장 바이트 · 모든 `.js`의 `from './…'`·`import('./…')`가 `FILES`에 있어요.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t31_pc_files` → 컴파일 실패(`pc::files` 없음). `node --test pc/test/logic.test.mjs` → FAIL(`logic.js` 없음).
- [ ] **Step 3: 구현** — 위대로. `style.css`는 시스템 글꼴, 표·버튼·`dialog`·`.notice`·`.toast`·`.blocked`(막힌 까닭 글) 정도의 간단한 모양이에요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0. `node --test pc/test/logic.test.mjs` → PASS. `for f in pc/*.js; do node --check "$f"; done` → 출력 없음.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/pc inventory/server/src/http/mod.rs inventory/server/pc inventory/server/tests/t31_pc_files.rs .github/workflows/inventory-server.yml` → `feat(pc): PC 화면 틀(CSP·내장 파일·로그인·탭·30초 새로 고침)과 노드 논리 시험`

### Task 14: 개통실 화면(목록 · 묶음 보기 · 이름 붙이기 · 원가 대기 · 번호 찾기)

**Files:**
- Create: `inventory/server/pc/view-list.js`, `inventory/server/pc/view-batch.js`, `inventory/server/pc/view-naming.js`, `inventory/server/pc/view-cost.js`, `inventory/server/pc/view-lookup.js`
- Modify: `inventory/server/pc/tabs.js`, `inventory/server/pc/logic.js`, `inventory/server/pc/style.css`, `inventory/server/pc/test/logic.test.mjs`, `inventory/server/src/pc/files.rs`(`FILES`에 다섯 줄)
- Test: `inventory/server/pc/test/logic.test.mjs`, `inventory/server/tests/t31_pc_files.rs`(그대로. 새 파일을 `FILES`에 안 넣으면 `every_import_is_embedded`가 실패해요)

**Interfaces:**
- Consumes: Task 13 `api`·`h`·`clear`·`askText`·`askYes`·`toast`·`VIEWS`·`ctx`, `logic.js`의 Task 13 함수들, PC API(Task 4 `lists`·`batches`, Task 5 `confirm`·`reject`·`remove`·`carrier`, Task 6 `PATCH batches`·`PATCH units`, Task 7 `units/{id}/model`, Task 8 `GET models`, Task 9 `cost-wait`, Task 10 `lookup`·`/pc/photos`, Task 11 `GET suppliers`).
- Produces:
  ```js
  // pc/logic.js에 더해요
  export function markText(marks)       // '새 모델 1 · 손입력 1 · 통신사 모름 2대 · 사진 1/2'
  export function flagText(flags)       // '짐작 · 시험'
  export function countText(row)        // '2대' · '2/3대 (박스 하나 없음)'
  export function supplierText(row)     // 거래처 이름 · '새거래처 (목록에 없음)' · '거래처 없음'
  export function receiveText(row)      // '택배 · TEST-0001'
  export function stateText(state)      // pending '확인 대기' · stock '재고' · rejected '반려'
  export function modelText(model)      // 'SM-A175N_128G · 갤럭시 A17 · 그레이' · null → '모델 없음'
  export function appModelText(appModel) // '앱이 읽은 이름: 갤럭시 A17 그레이 128GB' · null → ''
  export function eventText(ev)         // '입고가: 원가 대기 → 300,000원'
  // 화면 파일(tabs.js의 VIEWS에 걸어요)
  export async function renderList(root, ctx)     // view-list.js: VIEWS.pending·confirmed·rejected(ctx.tab으로 갈라요)
  export async function renderBatch(root, ctx)    // view-batch.js: VIEWS.batch
  export function openNaming(unit, onDone)        // view-naming.js: view-batch가 불러요
  export async function renderCost(root, ctx)     // view-cost.js: VIEWS.cost
  export async function renderLookup(root, ctx)   // view-lookup.js: VIEWS.lookup
  ```

정한 값:
- 글 바꾸기: `markText`는 0이 아닌 것만 `새 모델 n`·`손입력 n`·`통신사 모름 n대`·`사진 have/want`(`photos_want` > 0일 때)·`원가 대기 n` 차례로 ` · `(약속 1-4의 글) · `flagText`는 `place_guess` 짐작, `place_changed` 매장 바꿈, `no_attendance` 출근 기록 없음, `phone_clock` 폰 시계, `test` 시험 · `receiveText`는 `parcel` 택배, `quick` 퀵, `direct` 직접, `other` 기타 + 송장이 있으면 ` · 송장` · 통신사 `unknown`은 어디서나 `모름`이에요.
- `eventText`: `batch_registered` 등록 · `batch_confirmed` 확인 · `batch_rejected` `반려: <사유>` · `unit_removed` `빼기: <사유>` · `undone` `되돌림: <사유>` · `cost_set` `입고가: <fmtWon(before)> → <fmtWon(after)>`(`auto`면 뒤에 ` (저절로)`) · `payment_set` `결제: <before 또는 없음> → <after 또는 없음>` · `unit_edited`·`batch_edited`는 칸 이름(`carrier` 통신사, `defect` 상태, `note` 비고, `receive_method` 받은 방식, `tracking_no` 송장)과 `<전> → <뒤>`(`null` 없음, `defect` 참 불량·거짓 정상, `unknown` 모름), `supplier_id`·`place_id`는 `거래처 바뀜`·`위치 바뀜: <사유>` · `model_bound` 모델 이름 붙임 · `obs_same_number_other_model` 같은 번호 다른 모델? · 그 밖은 `kind` 그대로. 기록 한 줄은 `<fmtKst(at)> <actor.display 또는 actor.name> · <eventText>`예요.
- 목록(`view-list.js`): `GET /batches?state=<ctx.tab>` → 표 칸: 매장 · 등록한 사람 · 시각(`fmtKst`, 확인 대기는 뒤에 `fmtAgo`) · 거래처(`supplierText`) · 받은 방식(`receiveText`) · 대수(`countText`) · 표시(`markText`와 `flagText`). 줄을 누르면 `ctx.go('#batch/<id>')`. 비었으면 `확인 대기 묶음이 없어요` · `최근 2주 동안 확인한 묶음이 없어요` · `최근 2주 동안 반려한 묶음이 없어요`. 그린 뒤 `ctx.refreshTitle()`.
- 묶음 보기(`view-batch.js`): `GET /batches/{id}` + `GET /lists` + `GET /suppliers`.
  - 머리: 거래처 고르기(사용 중인 거래처 + 지금 거래처, 없으면 맨 위 `거래처를 골라 주세요`) · 받은 방식 · 송장 · 결제(`payment_methods` + `거래처 기본으로` = `null`) · 비고 · 위치(확인 대기일 때만 고르기. 바꾸면 `askText('위치를 바꾸는 까닭')`, 취소면 되돌려요) · 표시. 칸을 바꾸면 그 칸만 `PATCH /batches/{id}` → 답으로 다시 그리고, `cost_cleared` > 0이면 `저절로 들어간 입고가 n대를 지웠어요`.
  - 폰 표: 번호(브랜드) · 라벨 사진(`stored`면 `<img src="/pc/photos/<sha>/thumb" alt="라벨 사진">`, 누르면 `<dialog>`에 큰 사진. 그림을 못 읽으면 `미리 보기 없음`, `waiting` `사진 기다리는 중`, `lost` `사진 없음`) · 모델(`modelText` + 어디서: `table` 서버 표, `app_guess` 앱 추측, `new` 새 모델 · 모델이 없고 `pending`·`stock`이면 [이름 붙이기]) · 통신사 고르기 · 상태(불량 체크) · 입고가 칸(`parseMoney`. `NaN`이면 `입고가는 숫자로 넣어 주세요`, 비우면 `null`. 비어 있고 `stock`이면 자리 글 `원가 대기`) · 비고 · 손입력 표시 · [빼기](`pending`만, `askText('빼는 까닭')`). 칸을 바꾸면 `PATCH /units/{id}`.
  - 아래: [확인](`confirmState(view).enabled`가 아니면 `disabled`, 그 아래 `ul.blocked`에 까닭) · [반려](`askText('반려하는 까닭')`) · [번호 복사](`navigator.clipboard.writeText(copyNumbers(units))` → `번호 n개를 복사했어요`, 실패하면 `복사가 안 됐어요. 아래 번호를 직접 골라 주세요`와 읽기 전용 `textarea`) · 통신사 고르기 + `모름만` 체크 + [통신사 넣기] · [목록으로] · 기록 목록(`events`).
  - [확인] → `POST confirm` → `확인했어요. 재고 n대, 원가 대기 m대` → 다시 그리고 `ctx.refreshTitle()`. 실패는 서버 `message`를 `toast`로 보여 주고 다시 그려요.
- 이름 붙이기(`view-naming.js`): `<dialog>`에 `appModelText(unit.app_model)` · 찾기 칸(처음 값 = `app_model.model` 또는 빈칸, `value`로 넣어요) + [찾기] → `GET /models?q=` → 색상마다 `modelText` + [고르기] → `POST /units/{id}/model {model_id, rebind:false}` · 409 `key_bound`면 `askYes(error.message)` → 예면 `rebind: true`로 다시 · 새로 만들기: `모델명`·`펫네임`·`용량`·`색상` + [만들고 붙이기](`kind` = `휴대폰`). 성공 → `n대에 이름을 붙였어요`(`applied_unit_ids.length`) → 닫고 `onDone()`.
- 원가 대기(`view-cost.js`): `원가 대기 n대` → 무리마다 `<거래처> · <in_date> · <modelText> · n대`, 번호들, 입고가 칸 + [넣기] → `POST /cost-wait/apply` → `n대에 넣었어요`(건너뛴 것이 있으면 ` · 건너뜀 k대`). 비었으면 `원가 대기 폰이 없어요`. 붙여넣기: `textarea`(자리 글 `일련번호 ⇥ 입고가`) + [미리 보기] → `apply:false` → `맞음 a · 이미 있음 b · 못 찾음 c · 못 읽음 d`와 표, 못 읽은 줄은 `n번째 줄: <why>` → [넣기](맞음이 있을 때만) → `apply:true`.
- 번호 찾기(`view-lookup.js`): `textarea` + [찾기] → `splitNumbers`가 비면 `번호를 넣어 주세요` → `POST /lookup {numbers}` → 번호마다 제목, 폰이 없으면 `찾지 못했어요`, 있으면 폰마다 `stateText` · `modelText` · 통신사 · 위치 · 입고일 · 거래처 · 입고가(`stock`이고 없으면 `원가 대기`, 다른 상태에서 없으면 `없음`) · 결제 · 반려 까닭 · 사진 · 기록.
- 이 Task의 모든 글은 `h`(=`textContent`)로만 넣어요. 서버가 준 이름·사유·비고·`app_model`을 속성(`title` 등)에도 넣지 않아요(`value`만 돼요).

- [ ] **Step 1: 시험 쓰기**(`pc/test/logic.test.mjs`에 더해요)
  - `markText({new_model:1,manual:1,carrier_unknown:2,photos_have:1,photos_want:2,cost_wait:0}) === '새 모델 1 · 손입력 1 · 통신사 모름 2대 · 사진 1/2'` · 모두 0 → `''` · `cost_wait: 3`만 → `'원가 대기 3'`.
  - `flagText(['place_guess','test']) === '짐작 · 시험'` · `countText({unit_count:2,declared_count:3,count_reason:'박스 하나 없음'}) === '2/3대 (박스 하나 없음)'` · 같으면 `'2대'` · `supplierText({supplier:{supplier_id:1,name:'시험거래처'},supplier_name:null}) === '시험거래처'`, `{supplier:null,supplier_name:'새거래처'}` → `'새거래처 (목록에 없음)'`, 둘 다 `null` → `'거래처 없음'` · `receiveText({receive_method:'parcel',tracking_no:'TEST-0001'}) === '택배 · TEST-0001'`, `{receive_method:'quick',tracking_no:null}` → `'퀵'` · `stateText('stock') === '재고'`.
  - `modelText({model_name:'SM-A175N_128G',pet_name:'갤럭시 A17',colour:'그레이'}) === 'SM-A175N_128G · 갤럭시 A17 · 그레이'` · `pet_name: null` → `'SM-A175N_128G · 그레이'` · `null` → `'모델 없음'` · `appModelText({model:'갤럭시 A17',colour:'그레이',capacity:'128GB'}) === '앱이 읽은 이름: 갤럭시 A17 그레이 128GB'` · `appModelText(null) === ''`.
  - `eventText({kind:'cost_set',reason:null,data:{before:null,after:300000,auto:false}}) === '입고가: 원가 대기 → 300,000원'` · `auto: true`, `after: 319000` → `'입고가: 원가 대기 → 319,000원 (저절로)'` · `{kind:'unit_edited',data:{field:'carrier',before:'unknown',after:'KT'}}` → `'통신사: 모름 → KT'` · `{kind:'batch_rejected',reason:'다른 매장 박스',data:null}` → `'반려: 다른 매장 박스'` · `{kind:'batch_edited',reason:'잘못 고름',data:{field:'place_id',before:1,after:2}}` → `'위치 바뀜: 잘못 고름'`.
- [ ] **Step 2: 실패 확인** — `node --test pc/test/logic.test.mjs` → FAIL(`markText` 없음).
- [ ] **Step 3: 구현** — 위대로. `tabs.js`의 `VIEWS`에 다섯 화면을 걸고, `files.rs`의 `FILES`에 다섯 파일을 더해요.
- [ ] **Step 4: 통과 확인** — `node --test pc/test/logic.test.mjs` → PASS. `for f in pc/*.js; do node --check "$f"; done` → 출력 없음. `cargo test --locked` → PASS(`t31_pc_files` 포함). 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/pc inventory/server/src/pc/files.rs` → `feat(pc): 개통실 화면(확인 대기·묶음 보기·[확인]·이름 붙이기·원가 대기·번호 찾기)`

### Task 15: 표 화면과 관리자 화면(모델 표 · 거래처 · 설정 · 앱 주소 QR · 서버 상태 · 되돌리기)

**Files:**
- Create: `inventory/server/pc/view-models.js`, `inventory/server/pc/view-suppliers.js`, `inventory/server/pc/view-settings.js`, `inventory/server/pc/view-status.js`
- Modify: `inventory/server/pc/view-batch.js`(관리자 되돌리기 단추), `inventory/server/pc/tabs.js`, `inventory/server/pc/logic.js`, `inventory/server/pc/style.css`, `inventory/server/pc/test/logic.test.mjs`, `inventory/server/src/pc/files.rs`(`FILES`에 네 줄)
- Test: `inventory/server/pc/test/logic.test.mjs`, `inventory/server/tests/t31_pc_files.rs`(그대로)

**Interfaces:**
- Consumes: Task 13·14의 화면 도구와 `logic.js`, PC API(Task 8 모델 표, Task 11 거래처·설정·위치·짝·명단, Task 12 기기·되돌리기·`status`·`update-now`·`address-qr.svg`), Task 1 `session.public_url`.
- Produces:
  ```js
  // pc/logic.js에 더해요
  export function statusRows(status)      // [[이름, 글], …] 13줄
  export function replacesQuestion(device) // '승인하면 김시험 님의 예전 폰(SM-B000X)이 해제돼요. 승인할까요?' · replaces 없음 → null
  export function linesToList(text)       // 줄마다 앞뒤 빈칸을 빼고 빈 줄·겹친 줄을 뺀 목록
  export function deviceText(device)      // '브라우저 · 대기' · '공용 폰 · 승인됨'
  export function importText(answer)      // '새 모델명 1 · 새 색상 2 · 바뀜 1 · 그대로 1'
  export function addressText(publicUrl)  // 주소 글 그대로 · null → '설치 전이에요'
  // 화면 파일(tabs.js의 VIEWS에 걸어요)
  export async function renderModels(root, ctx)     // VIEWS.models
  export async function renderSuppliers(root, ctx)  // VIEWS.suppliers
  export async function renderSettings(root, ctx)   // VIEWS.settings
  export async function renderStatus(root, ctx)     // VIEWS.status
  ```

정한 값:
- `statusRows`(이 차례, 13줄): `서버 판` · `상태`(`normal` 정상, `moving` 옮기는 중(보기만 돼요), `not_active` 쉬는 서버, `clock_wrong` 시계가 틀림) · `켠 때`(`fmtKst`) · `남은 디스크` · `DB 크기` · `사진 크기`(MB 글: `null` 아직 몰라요, 1024 이상 `(mb/1024).toFixed(1) + 'GB'`, 아니면 `mb + 'MB'`) · `시계 차이`(`null` 아직 몰라요, 아니면 `Math.round(ms/1000) + '초'`) · `출퇴근 연결`(`ok` 연결됨, 아니면 `안 돼요 (<state>)`) · `출퇴근 스크립트`(`needs_redeploy`면 `새 버전으로 다시 배포해 주세요`, 아니면 `code_ver` 또는 아직 몰라요) · `마지막 전체 백업`(`backup.full_at`) · `업데이트`(`last_check_at`이 `null`이면 아직 몰라요, 아니면 `<fmtKst> · <last_result>`) · `스마트 앱 컨트롤`(`off` 꺼짐, `on` 켜짐, `eval` 평가 중, `unknown` 아직 몰라요) · `되살린 서버`(`null` 아니요, 아니면 `<fmtKst(at)>에 되살림`).
- `deviceText`: 종류 `pc` 브라우저, `app`은 `shared`면 공용 폰 아니면 폰 · 상태 `pending` 대기, `approved` 승인됨, `rejected` 거절됨, `released` 해제됨. `replacesQuestion`의 모델이 `null`이면 `모델 모름`.
- 모델 표(`view-models.js`): 찾기 칸 + 모델명 줄마다 펫네임·용량·종류·출고가 칸과 [저장](바뀐 칸만 `PATCH /model-names/{id}`, 비운 칸은 `null`, 출고가는 `parseMoney`이고 `NaN`이면 `출고가는 숫자로 넣어 주세요`) · 색상 목록 + [색상 더하기](`askText('색상')` → `POST /models`) · [새 모델명](모델명·펫네임·용량·종류(처음 값 휴대폰)·출고가 → `POST /model-names`) · 답에 `cost_wait_fill` > 0이면 `askYes("이 모델의 원가 대기 n대(거래처가 '출고가'인 것)에도 넣을까요?")` → 예면 `POST fill-cost` → `n대에 넣었어요` · 붙여넣기 `textarea`(자리 글 `모델명 | 펫네임 | 색상 | 출고가`) + [미리 보기] → `importText`와 못 읽은 줄 → [넣기] → `apply:true` → `넣었어요`.
- 거래처(`view-suppliers.js`): 줄마다 이름 · 입고가 정하는 법(`release_price` 출고가, `cost_wait` 원가 대기) · 기본 결제 · 기본 통신사(`없음` = `null`) · 쓰기 체크 + [저장](바뀐 칸만 `PATCH`) · [새 거래처](`askText('거래처 이름')` → `POST`).
- 설정(`view-settings.js`, 관리자): ① 개통실 사람(`GET /roster`의 이름마다 체크, 지금 `office_names`는 켜 둠) ② 결제 방식·통신사(한 줄에 하나 `textarea` → `linesToList`) ③ 최소 앱 버전 — 각각 [저장] → `PATCH /settings` ④ 위치(이름·순서·쓰기 + [저장], [새 위치]) ⑤ 매장 짝(`aliases`마다 위치 고르기 + `짝 지우기` = `null`, `unmapped`마다 위치 고르기 → `PUT /place-aliases`) ⑥ 폰·브라우저(`deviceText` · 사람 · 모델 · 마지막으로 본 때 · `pending` [승인]·[거절], 승인된 공용 아닌 앱 [공용 폰으로]·[해제], 그 밖의 승인된 줄 [해제]. [승인]은 `replacesQuestion`이 있으면 먼저 `askYes`, [해제]는 `askYes('해제하면 그 기기는 바로 로그아웃돼요. 해제할까요?')`) ⑦ 앱 주소(약속 4-2 '앱 주소 바꾸기 QR', 설계 11-2): `addressText(ctx.session.public_url)`을 글로 보여 주고, 주소가 있으면 그 아래 `<img src="/pc/api/address-qr.svg" alt="앱 주소 QR">`(Task 12. 그 주소 글 그대로를 담은 QR이에요)와 `앱의 주소 바꾸기에서 이 QR을 찍어요`. 주소가 없으면 그림을 넣지 않아요.
- 서버 상태(`view-status.js`, 관리자): `statusRows`를 표로 + [지금 업데이트](`can_update_now`가 아니면 `disabled`, 누르면 `askYes('지금 업데이트할까요? 서버가 잠깐 멈춰요')` → `POST /update-now` → `업데이트를 시작했어요`).
- 묶음 보기의 관리자 단추(`ctx.session.role === 'admin'`일 때만): [확인 취소](`stock` 폰이 있을 때) · [반려 취소](묶음이 `rejected`일 때) · 폰 줄 [빼기 취소](폰이 `rejected`일 때). 모두 `askText('되돌리는 까닭')` → 그 `POST` → 다시 그려요. 409 `number_alive`면 `message`와 `units[]`마다 `<number>: <message>`를 단추 아래 목록으로 보여 줘요.

- [ ] **Step 1: 시험 쓰기**(`pc/test/logic.test.mjs`에 더해요)
  - `statusRows`에 Task 12 `NoOps` 값 + `{server_version:'0.1.0', mode:'normal', started_at:1796360703000, disk_free_mb:120000, db_size_mb:12, photos_size_mb:0, clock_offset_ms:null, door:{state:'ok', last_ok_at:null, code_ver:'2', needs_redeploy:true}, can_update_now:false}` → 13줄이고 `['상태','정상']`·`['남은 디스크','117.2GB']`·`['DB 크기','12MB']`·`['사진 크기','0MB']`·`['시계 차이','아직 몰라요']`·`['출퇴근 연결','연결됨']`·`['출퇴근 스크립트','새 버전으로 다시 배포해 주세요']`·`['마지막 전체 백업','아직 몰라요']`·`['스마트 앱 컨트롤','아직 몰라요']`·`['되살린 서버','아니요']`가 있어요 · `door.state: 'quota'` → `['출퇴근 연결','안 돼요 (quota)']`.
  - `replacesQuestion({person:'김시험', replaces:{device_id:7, model:'SM-B000X'}}) === '승인하면 김시험 님의 예전 폰(SM-B000X)이 해제돼요. 승인할까요?'` · `replaces: null` → `null` · `linesToList(' 여신\r\n\n카드 \n여신') ` → `['여신','카드']` · `deviceText({kind:'pc',state:'pending',shared:false}) === '브라우저 · 대기'`, `{kind:'app',state:'approved',shared:true}` → `'공용 폰 · 승인됨'` · `importText({add_names:1,add_colours:2,change:1,same:1}) === '새 모델명 1 · 새 색상 2 · 바뀜 1 · 그대로 1'` · `addressText('https://inv.example.test') === 'https://inv.example.test'`, `addressText(null) === '설치 전이에요'`.
- [ ] **Step 2: 실패 확인** — `node --test pc/test/logic.test.mjs` → FAIL(`statusRows` 없음).
- [ ] **Step 3: 구현** — 위대로. `VIEWS`에 넷을 걸고 `FILES`에 네 파일을 더해요.
- [ ] **Step 4: 통과 확인** — `node --test pc/test/logic.test.mjs` → PASS. `for f in pc/*.js; do node --check "$f"; done` → 출력 없음. `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/pc inventory/server/src/pc/files.rs` → `feat(pc): 모델 표·거래처·설정(앱 주소 QR)·서버 상태 화면과 관리자 되돌리기`

### Task 16: 끝에서 끝 시험 · 시험 서버 PC 명령 · 주소 등록부 · README

**Files:**
- Create: `inventory/server/pc/e2e/pc.e2e.cjs`, `inventory/server/tests/t32_pc_registry.rs`
- Modify: `inventory/server/src/testkit.rs`(`command`에 PC 명령 셋), `inventory/server/README.md`(PC 화면 마디)
- Test: `inventory/server/tests/t32_pc_registry.rs`, `inventory/server/pc/e2e/pc.e2e.cjs`(로컬)

**Interfaces:**
- Consumes: 1A Task 18 `TestServer::command`·`examples/testkit_server.rs`(글 명령 `device approve <id>`·`quit`), Task 1~15 전부, `pc::route_list`.
- Produces: `TestServer::command`의 새 명령(아래 표), `pc/e2e/pc.e2e.cjs`(성공 0, 실패 1, Playwright 없음 2).

| 명령 | 하는 일 | 답 |
|---|---|---|
| `pc public_url` | `public_url` = 자기 주소(`pc()`와 같은 일) | `OK <base>` |
| `pc pending` | `kind = 'pc' AND state = 'pending'`인 가장 큰 `device_id` | `OK <device_id>` · 없으면 `ERR none` |
| `seed pc_demo` | 아래 세상 + 묶음 하나 | `OK <batch_id>` |

정한 값:
- `seed pc_demo`: 모델 `SM-A175N_128G`/`그레이`(용량 `128GB`, 펫네임 `<b>펫</b> A17`, 모델명 `release_price` 319000)와 열쇠 `gtin` `8800000000015` · 거래처 `<img src=x onerror=window.__gp_pwned=1>거래처`(`release_price`) · `김시험`이 `창동`에서 출근하고 앱으로 등록한 묶음(그 거래처, 비고 `<script>window.__gp_pwned=2</script>`, `declared_count` 4와 `count_reason` `<img src=x onerror=window.__gp_pwned=3>사유`, 폰 셋: `unit_auto("0000001")` + `gtin` `8800000000015`, `unit_auto("0000002")` + `gtin` `8800000000022` + `app_model {"model":"<b>굵게</b> 갤럭시","colour":"그레이","capacity":"128GB"}`, `unit_auto("0000003")` + `gtin` `8800000000015`(E2E가 [빼기] 해요)).
- `pc.e2e.cjs`(CommonJS, Node 내장 모듈과 `require('playwright')`만): `require`가 실패하면 `Playwright가 없어요. 설치하지 말고 이미 깔린 것으로 돌려 주세요`를 찍고 2로 끝나요(`playwright install`을 부르지 않아요). `inventory/server`에서 `cargo run -q --locked --features testkit --example testkit_server`를 띄우고(빌드 때문에 `READY`를 300초까지 기다려요) 한 줄씩 명령을 보내 `OK`를 확인해요. 차례:
  1. `pc public_url` → `seed pc_demo`.
  2. `chromium.launch()`(헤드리스) → 새 맥락에 `addInitScript`로 `window.__gp_csp = []`와 `securitypolicyviolation` 듣기(`violatedDirective`·`blockedURI`를 넣어요) → `pageerror`는 모두, `console`의 `error`는 `Failed to load resource`로 시작하는 것(401 같은 답)만 빼고 모아요.
  3. `/pc` → [개통실] · `이름` `박시험` · `비밀번호(6자리)` `000000` · [로그인] → `이름이나 비밀번호가 맞지 않아요`(1A `bad_credentials`의 글)가 보이고, 로그인 화면이 그대로이고, 비밀번호 칸이 비어 있어요(`inputValue() === ''`) → 같은 칸에 `735190` · [로그인] → `관리자 승인을 기다리고 있어요`가 보여요.
  4. `pc pending` → `device approve <id>` → 15초 안에 탭 `확인 대기`와 제목 `(1) 확인 대기`.
  5. 거래처 글 `<img src=x onerror=window.__gp_pwned=1>거래처`가 글자 그대로 보이는 줄을 눌러요 → 비고 `<script>window.__gp_pwned=2</script>`, 대수 `3/4대 (<img src=x onerror=window.__gp_pwned=3>사유)`, 첫 폰의 모델 `SM-A175N_128G · <b>펫</b> A17 · 그레이`가 글자 그대로 보여요 → [확인](`getByRole('button', {name: '확인', exact: true})`)이 `disabled`이고 `모델 이름을 붙여 주세요`가 보여요.
  6. `0000003` 줄의 [빼기] → 까닭 칸에 `<img src=x onerror=window.__gp_pwned=3>사유` → [확인](대화 상자) → 기록 목록에 `빼기: <img src=x onerror=window.__gp_pwned=3>사유`가 든 줄이 글자 그대로 보여요.
  7. [이름 붙이기] → `앱이 읽은 이름: <b>굵게</b> 갤럭시 그레이 128GB`가 글자 그대로 → 찾기 칸에 `A175` → [찾기] → [고르기] → `1대에 이름을 붙였어요`.
  8. [확인]이 눌려요 → 눌러요 → `확인했어요. 재고 2대, 원가 대기 0대`.
  9. 탭 [모델 표] → `SM-A175N_128G` 줄의 펫네임 칸 값이 정확히 `<b>펫</b> A17`.
  10. 확인: `window.__gp_pwned === undefined` · `__gp_csp.length === 0` · 모은 오류 0개 · `document.querySelector('#app b, #app img[src="x"], #app script') === null`. 다 맞으면 `PC E2E 통과`를 찍고 브라우저를 닫고 `quit`을 보내 서버가 끝나길 기다린 뒤 0으로 끝나요. 실패하면 그 단계와 까닭만 찍고(본문·쿠키는 찍지 않아요) 서버를 끈 뒤 1이에요.
- **CI에서는 돌리지 않아요(로컬에서만)**: GitHub 러너에는 Chromium이 없고, 받으려면 `playwright install`(금지)이나 바깥 내려받기가 필요해요. 대신 CI는 두 OS에서 CSP 머리글·인라인 금지·`innerHTML` 금지를 정적 시험(`t31_pc_files`)으로, 화면 논리를 `node --test`로 늘 봐요. E2E는 Task를 마칠 때와 PC 화면을 고친 뒤에 로컬에서 돌리고, 결과를 커밋 본문에 한 줄로 적어요.
- README `PC 화면` 마디: 주소 `/pc`(설치 뒤 공개 주소 + `/pc`), 로그인(개통실 6자리·관리자), 첫 브라우저는 관리자가 [설정 → 폰·브라우저]에서 승인, 명령 셋(`cargo test --locked`·`node --test pc/test/logic.test.mjs`·`node pc/e2e/pc.e2e.cjs`), E2E가 로컬에서만 도는 까닭.

- [ ] **Step 1: 시험 쓰기**(`tests/t32_pc_registry.rs`)
  - `route_list_is_the_contract_table`: `pc::route_list()`를 정렬한 것이 아래 49줄을 정렬한 것과 같아요: `POST /login` · `POST /login/wait` · `POST /logout` · `GET /session` · `GET /lists` · `GET /batches` · `GET /batches/{batch_id}` · `PATCH /batches/{batch_id}` · `POST /batches/{batch_id}/confirm` · `POST /batches/{batch_id}/reject` · `POST /batches/{batch_id}/carrier` · `POST /units/{unit_id}/remove` · `PATCH /units/{unit_id}` · `POST /units/{unit_id}/model` · `GET /models` · `POST /model-names` · `PATCH /model-names/{model_name_id}` · `POST /model-names/{model_name_id}/fill-cost` · `POST /models` · `GET /models/{model_id}/keys` · `POST /model-keys` · `POST /models/import` · `GET /observations` · `GET /suppliers` · `POST /suppliers` · `PATCH /suppliers/{supplier_id}` · `GET /cost-wait` · `POST /cost-wait/apply` · `POST /cost-wait/paste` · `POST /lookup` · `GET /settings` · `PATCH /settings` · `GET /places` · `POST /places` · `PATCH /places/{place_id}` · `GET /place-aliases` · `PUT /place-aliases` · `GET /roster` · `GET /devices` · `POST /devices/{device_id}/approve` · `POST /devices/{device_id}/reject` · `POST /devices/{device_id}/release` · `POST /devices/{device_id}/share` · `POST /batches/{batch_id}/undo-confirm` · `POST /batches/{batch_id}/undo-reject` · `POST /units/{unit_id}/undo-reject` · `GET /status` · `POST /update-now` · `GET /address-qr.svg`.
  - `every_pc_route_guards_in_order`(자리 값은 `{batch_id}` = 새 UUID, 나머지 = `1`, 본문은 `{}`): ① 쿠키·`Origin` 없음 → `GET`은 401, 나머지는 모두 403 `bad_origin` ② `Origin` 있음 + 쿠키 없음 + `set_moving(true)` → `login`·`login/wait`·`logout`과 쓰기 주소는 503 `moving`, 읽기로 치는 `POST` 셋(`lookup`·`models/import`·`cost-wait/paste`)과 `GET`은 401 ③ 쓰기 멈춤을 풀고 개통실 쿠키 → 관리자 전용 18줄(`settings` 둘·`places` 셋·`place-aliases` 둘·`roster`·`devices` 다섯·되돌리기 셋·`status`·`update-now`)이 모두 403 `forbidden` ④ 관리자 쿠키 + 숫자 자리에 `abc`·`0`, 묶음 자리에 `not-a-uuid` → 자리 값이 있는 주소는 모두 404 `not_found`.
  - `every_pc_answer_has_the_headers`: 200(`GET /session`)·401·403·404·405·409(확인된 묶음 `confirm`)·413(`lookup`에 1,048,577바이트 본문, `too_large`)의 답마다 `Content-Type: application/json; charset=utf-8`, `X-Gp-Epoch`, `X-Gp-Now`, `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`.
  - `testkit_commands_for_the_pc`: `pc public_url` → `Ok(base)` · `pc pending` → `Err("none")` → `ts.pc()`로 개통실 로그인(대기) → `Ok(<그 device_id>)` · `seed pc_demo` → `Ok(<UUID>)`이고 관리자 묶음 보기의 `supplier.name`·`note`·`count_reason`이 위 나쁜 글과 바이트까지 같고 `declared_count == 4`, `units`가 셋, 첫 폰 `model.pet_name == "<b>펫</b> A17"`, `박시험`의 `confirm_blockers == ["model_missing"]`.
  - `app_api_still_has_no_cost_after_pc_work`: PC로 확인(입고가 319000 저절로)·`PATCH units {"cost":300000,"payment":"여신"}`·`PATCH batches {"payment":"여신"}`을 한 뒤 앱 `POST /api/v1/check`(그 번호)·`GET /api/v1/me`·`GET /api/v1/lists`·새 묶음 등록 답의 글에 `cost`·`payment`·`319000`·`300000`·`여신`이 없어요(1A `t17_no_leak`도 이 Task의 전체 시험에서 통과해요).
  - `no_secret_in_logs_after_pc_logins`: `door.set_pin("박시험","917253")`, `door.set_admin_pin("86420975")` → PC 개통실 로그인(맞음·틀림 `000000`)·관리자 로그인(맞음·틀림)·승인 뒤 쿠키 받기 → `ts.log.lines()`와 모든 답 본문에 `917253`·`86420975`·받은 `__Host-gp_pc` 값·대기표 글이 없어요.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t32_pc_registry` → FAIL(`unknown command: pc`).
- [ ] **Step 3: 구현** — 명령 셋, `pc.e2e.cjs`, README를 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS(t01~t32 모두). 윈도우 타입 확인 → 오류 0. `node --test pc/test/logic.test.mjs` → PASS. `node pc/e2e/pc.e2e.cjs` → 마지막 줄 `PC E2E 통과`, 끝 상태 0(2가 나오면 Playwright가 없는 것이니 설치하지 말고 컨트롤러에게 알려요). `cd inventory/server && cargo build --release --locked --target x86_64-pc-windows-gnu && gzip -9 -c target/x86_64-pc-windows-gnu/release/goodphone-server.exe | wc -c` → 7,340,032 아래.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/testkit.rs inventory/server/pc/e2e/pc.e2e.cjs inventory/server/tests/t32_pc_registry.rs inventory/server/README.md` → `test(pc): 끝에서 끝 시험(Playwright, 로컬)·PC 주소 등록부·시험 서버 PC 명령`(본문에 `PC E2E 통과` 한 줄)
