# 굳폰 재고 1단계 계획 4: 앱 0.1.0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 0.0.15 스캐너를 그대로 담은 안드로이드 앱 0.1.0을 만들어요. 매장 직원이 로그인하고, 입고 1~3으로 찍은 폰을 재고 서버에 등록하고(보내기 대기·영수증·사진·되살린 DB에 다시 보내기), 번호를 찾고, 우리 매장 최근 입고를 봐요. 앱 백업을 끄고 엄격한 CSP를 켜요.

**Architecture:** 서버와 이야기하는 모든 논리는 타우리 없는 새 크레이트 `goodphone-client`(`inventory/app/client`, 동기 코드 + `ureq`)에 둬요. 그래서 여기 리눅스에서 `cargo test`로 돌고, 끝에서 끝 시험은 1A의 `testkit_server` 예제를 **프로세스로 띄워** 진짜 서버와 해요(두 작업 공간은 경로 의존성으로 잇지 못해요. 확인함).
`src-tauri`는 얇은 `async` 명령과 1분마다 보내는 고리만 맡고, 화면은 `ui/inv/`의 ES 모듈(서버 글은 `textContent`만)이에요. 0단계 화면(`ui/app.js`)은 [그냥 찍기(0단계 시험)]로 그대로 남아요.
스캐너(코틀린)는 폰마다 `format`·`self_dist` 두 칸만 더해요.

**Tech Stack:** Rust 1.97.0 · Tauri 2(tauri-cli 2.13.0) · `ureq 3.5.2`(`default-features = false`, `features = ["rustls"]` → rustls 0.23.48 · ring 0.17.14 · webpki-roots 1.0.12) · 이미 앱 잠금 파일에 있는 `serde`·`serde_json 1.0.154`·`sha2 0.11.3`·`getrandom 0.4.3` · `goodphone-core` · Kotlin(JUnit4 + Robolectric) · Node v22(`node --test`, 패키지 없음) · Playwright(이미 깔린 Chromium, 로컬에서만) · Android SDK(`~/android-sdk`, build-tools 35.0.0, NDK 27.2.12479018).

**Spec:** 뜻은 설계 `docs/superpowers/specs/2026-12-03-inventory-stage1-server-design.md`(4-2~4-5, 5장, 8장, 11-4, 12장, 13장의 '앱'과 '사장님 확인', 14장 4번), 모양은 약속 `docs/superpowers/specs/2026-12-04-inventory-stage1-contracts.md`(0장, 1장, 2-1~2-6, 4-1~4-5). 앱의 바탕은 큰 설계 `docs/superpowers/specs/2026-12-02-inventory-design.md`. 둘이 다르면 설계가 맞아요. 경로·머리글·오류 코드는 서버 코드(`inventory/server/`, 1A)가 맞아요. 1B는 `GET /pc/api/address-qr.svg`(QR 내용 = `public_url` 글 그대로)만, 3a는 '판 번호가 새로 생기는 때'만 써요.

**이 계획이 만들지 않는 것**

| 무엇 | 어디 |
|---|---|
| 서버·PC 화면·주소 QR 그리기 | 1A·1B (앱은 QR을 **읽기만** 해요) |
| 되살리기·업데이트·설치 안내서(`inventory/docs/1단계-설치-안내.md`) | 3a·3b (3b의 `t57_guide`가 마디를 굳혀서, 앱 안내는 따로 `1단계-앱-안내.md`) |
| 32비트 APK, 앱이 꺼져 있을 때 보내기, 송장 바코드 찍기 | 나중(설계 5-1, 5-4) |

**설계·약속·코드가 어긋나거나 비어 있던 곳과 고른 읽기**

| 곳 | 고른 읽기 |
|---|---|
| `me.person.home_store`가 `null`일 수 있음(약속 2-2) | 앱은 그 답을 받고 멈추지 않아요. `display`를 그대로 쓰고, 출근했는데 근무 위치(`work.place_id`)가 없거나 `unmapped`이면 입고 1/3이 위치 고르기를 꼭 받아요. `place_unmapped`의 `store`가 `null`이면 서버 글을 그대로 보여 주고 위치를 고르게 해요 **[지시로 정함]** |
| 바코드 원문 `raw`: 약속 2-3 '앞뒤 빈칸까지 그대로' · 서버는 제어 글자가 든 글을 400으로 거절 | 앱이 C0 제어 글자(0x00–0x1F, GS1의 0x1D 포함)와 DEL만 빼고 보내요. 빈칸은 그대로예요. 번호는 core가 원래 원문으로 읽은 그대로예요. 서버의 400은 그대로 둬요 **[지시로 정함]** |
| 다른 글 칸(비고·사유·송장·거래처 이름·라벨 글씨·로그인 이름)에도 서버가 제어 글자를 거절해요(1A `intake/body.rs`) | **[계획에서 정함]** 제어 글자는 빈칸으로 바꾸고, 앞뒤 빈칸을 빼고, 한도 글자 수로 자르고, 비면 `null`이에요(`clean_text`). 비고 칸에 줄을 바꿔 써도 묶음이 400에 걸려 끝없이 '고칠 것 있음'이 되지 않게요 |
| 로그인 시간: 약속의 요청 30초 · 1A `lockout::login_turn`은 (주소, 이름)마다 로그인을 하나씩 해요(매장 폰은 한 주소) | 로그인(`login`)만 **60초**, 기다리는 동안 "로그인하는 중이에요. 같은 매장 폰이 같이 로그인하면 차례로 해서 1분까지 걸릴 수 있어요." 나머지는 연결 10초·요청 30초·사진 120초 **[지시로 정함: 30초 이상]** |
| 32비트 따로 만들기(설계 12장 [제안]) | 64비트(arm64) 하나, 7,400,000바이트 이하 **[지시로 정함]** |
| `build-apk.sh`는 열쇠가 없으면 새로 만들어요 · 설계 12장은 멈추라고 해요 | 멈춰요. 열쇠가 저장소 안에 있어도 멈추고, 비밀번호는 `env:`로만 넘겨요(명령 줄·로그에 안 나와요) |
| `tauri.conf.json`의 CSP가 `null` | 아래 Global Constraints의 CSP 글 그대로 켜요 |
| README·0단계 안내의 "우리 서버로 아무것도 안 보내요" | 고쳐요: [등록] 때 번호·라벨 사진이 우리 재고 서버(가게 PC)로 가요. 라벨 글씨 읽기는 그대로 폰 안이에요 |
| 서버 주소를 앱에 넣어 만들어요(설계 11-2) · 저장소는 공개예요 | **[계획에서 정함]** 빌드 때 환경 변수 `GOODPHONE_INV_URL`(`option_env!`)로 넣고 저장소에는 적지 않아요. 없으면 시험용 `https://inv.example.com`. `build-apk.sh`는 이 값이 없으면 멈추고, 만든 `.so`에 그 글이 들었는지 봐요. 도메인 = 주소에서 첫 마디(`inv…`)를 뺀 것 |
| 주소 QR(약속 4-2) | QR 내용 = `public_url`. 앱은 [설정 → 주소 바꾸기 → QR 찍기]에서 `plugin:boxscan\|scan_photo`의 읽기 가운데 `format == "QR_CODE"`인 첫 글을 주소 규칙에 넣어요. 1B가 아직 없으면 시험은 글로 해요 |
| 되살리기 시험: `TestServer::restored_copy`는 러스트에만 있고 명령이 없어요 | 앱 시험은 `--data-dir` 폴더를 닫은 뒤 베끼고, 베낀 폴더로 `--no-world` 서버를 띄워 `door mode not_active` → `hello` → `door mode normal` → `hello`(`OK ok`)로 새 판 번호를 만들어요(3a: '재고 서버 아님'에서 풀리면 새 판 번호). 가짜 입구의 세대 값은 이름·비밀번호로 정해져서(1A) 새 프로세스에 `door person`으로 다시 넣으면 열쇠가 그대로 맞아요 |
| `device_model`(약속 2-2, 앱은 스캔 결과에서만 알아요) | 마지막 스캔 결과의 `device.model`, 없으면 `null` |
| 2/3의 [이름 고치기](설계 5-1: 0단계 결과 화면의 모델 이름과 [이름 고치기]는 그대로 쓰고, 서버 모델 표가 아는 번호는 서버 이름을 같이) | 설계 그대로예요 **[컨트롤러가 정함]**. 2/3은 0단계의 폰 카드·[이름 고치기]·이름표(`app.js`의 `phoneCard`·`openFix`·`saveFix`, 배운 이름표)를 `window.gp0`로 다시 쓰고 새 편집기를 만들지 않아요. 서버 모델명은 카드 옆에 붙여요. 보이는 이름은 순수 함수 `gp0.nameOf(p, labelKeys, marks)`(`marks` = 초안의 `label_marks`: [이 폰은 모델 모름]·버린 라벨 글씨)가 정하고, 그 이름(`DraftPhone.shown`)이 `app_model`과 카톡 글로 가요. 이름을 고치면 모든 폰을 다시 계산해 초안에 저장해요(Task 5·13) |
| 입고 초안 개수 | 한 폰에 하나. 다른 초안이 있으면 [고치기](보내기 대기 → 초안)를 막아요 |
| 500대(약속 0-5) | 앱이 [등록] 전에 막아요: "한 묶음은 500대까지예요. 나눠서 등록해 주세요" |
| 앱 CI(지금 없음) | **[컨트롤러가 정함]** 있는 `.github/workflows/inventory-server.yml`에 ubuntu 작업 `client` 하나: 시험 서버를 먼저 빌드하고 `inventory/`에서 `cargo test -p goodphone-client --locked`. `paths`에 `inventory/app/client/**`·`inventory/Cargo.lock`을 더하고(`inventory/core/**`는 이미 있어요) 도는 조건(`upload` 가지 빼기, 태그·릴리스 없음)은 그대로예요(Task 4) |
| '자가유통용'이면 자급제로 미리(설계 6-3, '어디서 찾을지는 만드는 사람') | 스캐너의 라벨 글씨 풀기(`LabelParse`)가 갤럭시 색 줄의 `/` 앞(빈칸 빼고)에서 `자가유통`을 보면 그 폰에 `self_dist: true`(Task 11). 앱은 목록에 `자급제`가 있으면 그 폰의 통신사를 `자급제`로 미리 고르고, 2/3에서 바꿀 수 있어요(Task 5) |
| 1단계 끝 '되살리기 한 번(폰이 영수증을 다시 보내는지까지)' | [설정]에 "다시 보낸 영수증 n건 · 마지막 M/D HH:mm" 한 줄을 둬요. 사장님은 되살린 PC의 확인 대기에 백업 뒤의 묶음이 처음 [등록]한 사람 이름으로 생긴 것과 이 줄로 봐요 |

## Global Constraints

- **공개 저장소예요.** 시험 값은 지어낸 것만: 1A 세상(`김시험` 0420 소속 다산·`이시험` 1357 창동·`박시험` 735190 사무실(왕) 개통실·`테스트` 2468, 위치 `본점`·`창동`·`다산`, 거래처 `시험거래처`(기본 통신사 SKT)), 번호 `0000001`…·`TESTSN0001`…, 갤럭시 원문 `SMA175AA<번호><검사 글자>`(1A `body::unit_auto`와 같은 법), 아이폰 원문 `S<번호>`, 상품 바코드 `8800000000015`처럼 `88000000000`으로 시작, 주소는 `example.com`만, 시험 사진은 시험이 만드는 작은 JPEG 바이트(`FF D8 FF E0` + 아무 바이트). 진짜 번호·IMEI·라벨 사진·화면 찍은 그림·진짜 도메인은 저장소에 넣지 않아요. 화면 시험의 나쁜 글은 `<img src=x onerror=window.__gp_pwned=1>`·`<b>굵게</b>`만 써요.
- GitHub 릴리스·태그를 만들지 않아요. push 하지 않아요. `upload` 가지를 만들지 않아요. `playwright install`을 돌리지 않아요.
- **서명 열쇠**는 `~/.goodphone/scan-test.jks`(저장소 밖)뿐이에요. 저장소로 베끼지 않고, 비밀번호를 로그·출력·커밋에 남기지 않아요. 앱 열쇠(`gp1_…`)·대기표(`gw1_…`)·로그인 비밀번호도 로그·오류 글·시험 출력에 남기지 않아요. 그것을 든 타입에는 `Debug`를 derive 하지 않아요.
- 도구: rustc 1.97.0, edition 2021, node v22. 새 크레이트는 `ureq`(그 의존성 rustls·ring·webpki-roots 포함) 하나뿐이고, 나머지는 이미 `inventory/Cargo.lock`에 있는 판을 써요(`uuid`·`tempfile`·`tokio`를 `goodphone-client`에 넣지 않아요).
- **통신**: 머리글 `Authorization: Bearer <열쇠>`(있을 때) · `X-Gp-App-Version: 0.1.0` · `User-Agent: goodphone-inventory/0.1.0 (Android)`. 시간 제한 연결 10초·요청 30초·사진 120초·로그인 60초. 프록시를 쓰지 않고(`proxy(None)`) 넘겨주기(3xx)를 따라가지 않아요(`max_redirects(0)`, `max_redirects_will_error(false)`, `http_status_as_error(false)`).
- **앱 안 파일**: 읽고-고치고-쓰기는 모두 `Store`의 잠금 하나 안에서 다시 읽은 값에 해요(`update`·`update_if`·`update_local`·`update_item`). 통신하는 동안에는 그 잠금을 잡지 않아요. 저장하는 타입(`Keys`·`Local`·`Draft`·`DraftPhone`·`AppModel`·`LabelMarks`·`Item`·`Fix`·`HeldPhoto`·`Jobs`·`ScanPhone`)은 모두 `#[serde(default)]`(칸이 늘거나 빠져도 읽혀요). 보내기 펌프·고치기·로그아웃·[등록]은 펌프 잠금으로 하나씩 해요.
- **폰 시계 차이**: 두 머리글(`X-Gp-Epoch`·`X-Gp-Now`)이 다 있고, 503이 아니고, `hello`가 아닌, 본문이 JSON 객체인 답으로만 `X-Gp-Now − 받은 순간의 폰 시각`을 적어요. 판 번호도 같은 답으로만 쳐요(약속 0-2, 2-5).
- **보내기 대기 답 나누기**(약속 0-3의 순서 그대로): 연결 실패·시간 초과·인증서 → 보내는 중 · JSON 객체가 아님(상태 숫자 무엇이든) → 보내는 중 · 200이고 `batch_id`가 같고 `state`와 `receipt.sig`가 있음(사진은 `stored: true`) → 받음, 200인데 칸이 안 맞음 → 보내는 중 · `{"error":…}`의 408·429·5xx → 보내는 중, 나머지 4xx → 고칠 것 있음. 달리 다루는 코드는 약속 1-10 끝 목록 그대로.
- **글 한도**(약속 0-5, 1A `limits.rs`): 비고·사유 200자, 이름 60자, 송장 40자, `raw` 200자, `number`·`original_number`·`format` 40자, `carrier`·`label_key`·`code`·`app_model`의 칸 60자, `gtin`은 숫자 13자리만(아니면 `null`), `declared_count` 0~9999, 한 묶음 500대, 한 대에 사진 4장. 글자 수는 `char` 수예요.
- **화면**: 서버에서 온 글과 사람이 넣은 글은 모두 `textContent`로 그려요. `ui/inv/`에는 `innerHTML`·`outerHTML`·`insertAdjacentHTML`·`document.write`·`eval`·`new Function`·`on…=` 속성·`style=` 속성이 없어요. 서버의 `error.message`는 그대로 보여 줘요. 화면 글·주석·커밋은 쉬운 한국어 해요체, 식별자는 영어예요.
- **CSP**(`tauri.conf.json`의 `app.security.csp`, 정확히): `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src ipc: http://ipc.localhost; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`(`data:`는 0단계의 `thumb`가 주는 미리 보기 때문이에요).
- 시각: 한국 날짜·`M/D HH:mm`은 늘 UTC+9로 계산해요(폰 시간대와 상관없이).
- **명령**(앞 계획들 그대로):
  - 앱 논리: `cd inventory && cargo test -p goodphone-client --locked` (끝에서 끝 시험이 처음 한 번 `inventory/server`의 시험 서버를 빌드해요. 몇 분 걸릴 수 있어요)
  - core: `cd inventory && cargo test -p goodphone-core`
  - 스캐너: `export ANDROID_HOME=$HOME/android-sdk; cd inventory/app/src-tauri/gen/android && ./gradlew :tauri-plugin-boxscan:testDebugUnitTest`(한 반만: `--tests 'kr.goodphone.boxscan.X'`. 받아 오지 못하면 `ROBOLECTRIC_REPO=https://maven-central.storage-download.googleapis.com/maven2`)
  - 화면: `cd inventory/app && node --check ui/app.js && node --test ui-test/static.test.mjs`, 끝에서 끝 `node ui-test/ui.e2e.cjs`(로컬)
  - APK: `GOODPHONE_INV_URL=<주소> bash inventory/scripts/build-apk.sh --arm64`
  - CI: `.github/workflows/inventory-server.yml`의 `client` 작업(ubuntu)이 같은 시험을 돌려요(Task 4). 앱 화면·스캐너·APK는 로컬이에요.
  - 빌드나 시험이 도는 동안에는 소스를 고치거나 커밋하지 않아요.
- **커밋**: Task마다 하나(시험과 구현을 같이). 제목은 한국어 + `feat(app):`·`feat(scan):`·`test(app):`·`build(app):`·`docs(app):`. 본문 끝에 실행하는 세션이 알려 주는 꼬리말(`Co-Authored-By`, `Claude-Session`)을 붙여요. `git add`는 Task에 적은 경로만 해요(`-A`·`.` 금지).

## Review Focus

1. **쓰는 도중 폰이 꺼짐**(배터리, 앱 강제 종료): 반쯤 쓴 보내기 대기 파일이 있어도 앱이 켜지고, 다른 묶음은 그대로 가고, 깨진 파일은 지우지 않고 옆(`broken/`)으로 옮겨져야 해요 → Task 3 `t03_store::torn_file_is_set_aside_not_fatal`.
2. **와이파이 로그인 화면·클라우드플레어 오류 페이지·엉뚱한 서버의 답**(200 HTML, 403 HTML, 다른 `batch_id`의 200 JSON, 302): 묶음이 받음으로 지워지지도, 고칠 것 있음이 되지도 않고 보내는 중으로 남아야 해요 → Task 7 `t07_outbox::portal_and_foreign_answers_keep_batch_sending`.
3. **스캐너가 주는 이상한 값**(원문 끝의 GS 0x1D, 앞뒤 빈칸·탭이 붙은 아이폰 원문, 줄바꿈 든 라벨 글씨, 70자 색 이름, 12자리 상품 바코드, 비고의 줄바꿈): 진짜 서버가 400 없이 받아야 해요(아니면 묶음이 영영 '고칠 것 있음') → Task 6 `t06_register::odd_scanner_values_are_accepted_by_the_server`.
4. **[등록]을 두 번 누르거나 답을 못 받고 다시 보냄**: 서버에 묶음 하나, 폰에 보내기 대기 하나여야 해요 → Task 6 `t06_register::double_tap_and_lost_answer_make_one_batch`.
5. **한 매장 폰 여럿이 같이 로그인**(서버가 하나씩 처리해서 30초 넘게 걸림): 앱이 시간 초과로 포기하거나 저절로 다시 보내면 안 돼요(틀림이 두 번 세져요) → Task 4 `t04_login::slow_login_waits_and_never_retries`.

---

## File Structure

| 파일 | 맡은 일 하나 |
|---|---|
| `inventory/Cargo.toml` · `inventory/Cargo.lock` | 작업 공간에 `app/client`를 더해요, `ureq` |
| `inventory/app/client/Cargo.toml` | 패키지 `goodphone-client`(lib `goodphone_client`) |
| `inventory/app/client/src/lib.rs` | 판 번호·User-Agent·빌드 주소, 모듈 내보내기 |
| `src/text.rs` · `src/ids.rs` · `src/address.rs` | 글 다듬기·한도 / UUID·SHA-256 / 주소 규칙 |
| `src/http.rs` | `Api`(ureq), `Answer`, 답 나누기(`sort_batch`·`sort_photo`·`special`), `PhoneClock` |
| `src/store.rs` | 앱 안 파일(잠금 하나, 다시 읽고 고치기, 임시 파일 → 이름 바꾸기 → 폴더 sync), 설치 번호, 열쇠, `Local` |
| `src/session.rs` | `AppCore` 열기(주소 되돌리기), 로그인·대기·`me`·`lists`·로그아웃·앱 열기(`app_opened`), 그날 근무 |
| `src/scan.rs` · `src/draft.rs` | 스캔 결과 읽기 / 입고 초안(라운드마다 통신사), 폰 → 약속 2-3의 한 대 |
| `src/register.rs` | 미리 검사, [등록] → 보내기 대기, 사진 사본 |
| `src/outbox.rs` | 보내기(펌프), 고칠 것 있음과 고치기, 영수증 14일 |
| `src/photos.rs` | 사진 올리기·목록 다시 묻기·7일 정리 |
| `src/epoch.rs` | 본 판 번호, 다시 보낼 일(판 번호, `batch_id`) |
| `src/extra.rs` | 번호 찾기·최근 입고·카톡 머리글·주소 바꾸기·첫 화면 상태 |
| `inventory/app/client/tests/support/{mod.rs,stub.rs,kit.rs}` | 시험 도우미: 임시 폴더·시험 시계·원문 만들기 / 정해 둔 답을 주는 작은 HTTP / `testkit_server` 띄우기 |
| `inventory/app/client/tests/t01_text.rs` … `t12_files.rs` | Task마다 시험 파일 하나 |
| `inventory/app/src-tauri/Cargo.toml` · `src/lib.rs` · `src/inv.rs` | 의존성 / 명령 등록 / `inv_*` 명령과 1분 고리 |
| `inventory/app/src-tauri/tauri.conf.json` | 판 번호 0.1.0, CSP |
| `gen/android/app/src/main/AndroidManifest.xml` · `res/xml/data_extraction_rules.xml` | 앱 백업 끄기 |
| `inventory/app/plugins/boxscan/...`(코틀린 `PhoneList`·`LiveScanActivity`·`PhotoImportActivity`·`LabelParse`·`LabelNames`·`ScanJson`, `models.rs`) | 폰마다 `format`·`self_dist` |
| `.github/workflows/inventory-server.yml` | ubuntu 작업 `client`(앱 논리 시험) |
| `inventory/app/ui/index.html` · `ui/style.css` · `ui/app.js` | 새 화면 틀 / 모양 / 0단계(카드·[이름 고치기]·이름표·되살리기)를 `window.gp0`로 열기 |
| `inventory/app/ui/inv/{main,api,dom,login,home,intake,outbox,lookup,settings}.js` | 새 화면(ES 모듈) |
| `inventory/app/ui-test/{static.test.mjs,fake-tauri.js,ui.e2e.cjs}` | 화면 시험(`ui/` 밖이라 APK에 안 들어가요) |
| `inventory/scripts/build-apk.sh` | 열쇠·주소·버전 확인, `goodphone-client` 시험 |
| `inventory/README.md` · `inventory/docs/0단계-시험-안내.md` · `inventory/docs/1단계-앱-안내.md` | 약속 고치기 / 앱 안내 |

**Task 차례**(앞 Task가 커밋된 뒤에 시작해요. 1A가 들어간 가지에서 해요)

| Task | 기대는 앞 Task | 시험 |
|---|---|---|
| 1 | 1A | `t01_text` |
| 2 | 1 | `t02_http` |
| 3 | 1 | `t03_store` |
| 4 | 2, 3 | `t04_login`, CI 작업 `client` |
| 5 | 4 (`session.rs`에 초안 명령) | `t05_draft` |
| 6 | 5 | `t06_register` |
| 7 | 6 | `t07_outbox` |
| 8 | 7 | `t08_photos` |
| 9 | 8 (`photos.rs`의 404를 이어요) | `t09_epoch` |
| 10 | 9 | `t10_more` |
| 11 | 5 (`t05_draft.rs`를 고쳐요) | 코틀린, `core/tests/boxscan_models.rs`, `t05_draft` |
| 12 | 10, 11 | `t12_files`, APK 빌드 |
| 13 | 12 | `ui-test/static.test.mjs`·`ui.e2e.cjs` |
| 14 | 13 (`static.test.mjs`에 문서 검사를 더해요) | 빌드 스크립트·문서·APK |
| 15 | 14 (+ 1B·2·3a·3b 끝남) | 드라이브 올리기·1단계 끝 확인 |

Task 11은 Task 5 뒤라면 6~10과 순서를 바꿔도 돼요(코틀린만 고쳐요). 나머지는 표의 차례대로예요.
`src/lib.rs`·`tests/support/*`·`ui/inv/*`를 여러 Task가 고쳐서 한 번에 하나씩 해요.

---

### Task 1: `goodphone-client` 크레이트 · 글 다듬기 · 주소 규칙 · 판 번호 0.1.0

**Files:**
- Create: `inventory/app/client/Cargo.toml`, `inventory/app/client/src/{lib.rs,text.rs,ids.rs,address.rs}`, `inventory/app/client/tests/support/mod.rs`
- Modify: `inventory/Cargo.toml`(members에 `"app/client"`), `inventory/Cargo.lock`, `inventory/app/src-tauri/tauri.conf.json`(`"version": "0.1.0"`), `inventory/app/ui/app.js`(`APP_VERSION = '0.1.0'`)
- Test: `inventory/app/client/tests/t01_text.rs`

**Interfaces:**
- Consumes: `goodphone_core::{number_of, number_matches, Read, Brand, RAW_FORMATS_TO_TRY}`.
- Produces:
  ```rust
  // lib.rs
  pub const APP_VERSION: &str = "0.1.0";
  pub const USER_AGENT: &str = "goodphone-inventory/0.1.0 (Android)";
  pub const BUILD_URL: &str;              // option_env!("GOODPHONE_INV_URL"), 없으면 "https://inv.example.com"
  pub fn build_domain() -> &'static str;  // BUILD_URL에서 "https://"와 첫 마디를 뺀 것
  // text.rs
  pub const NAME_MAX: usize = 60; pub const TEXT_MAX: usize = 200; pub const TRACKING_MAX: usize = 40;
  pub const RAW_MAX: usize = 200; pub const NUMBER_MAX: usize = 40; pub const FIELD_MAX: usize = 60;
  pub fn clean_raw(raw: &str) -> String                     // U+0000–U+001F·U+007F만 빼요
  pub fn clean_text(s: &str, max: usize) -> Option<String>  // 제어 글자 → ' ', trim, max 글자로 자르기, 비면 None
  pub fn normalize_number(s: &str) -> String                // 빈칸·'-' 빼고 대문자
  // ids.rs
  pub fn uuid_v4() -> String; pub fn is_uuid_v4(s: &str) -> bool; pub fn sha256_hex(bytes: &[u8]) -> String;
  // address.rs
  pub fn address_ok(input: &str, domain: &str) -> Option<String>  // 받으면 trim·소문자 주소
  // tests/support/mod.rs
  pub struct TempDir; impl TempDir { pub fn new() -> TempDir; pub fn path(&self) -> &Path }  // Drop에서 지워요
  pub fn galaxy_raw(number: &str) -> String   // "SMA175AA{number}{c}", number_of가 (Samsung, number)를 주는 첫 c
  pub fn apple_raw(number: &str) -> String    // "S{number}"
  ```

정한 값:
- `Cargo.toml`: `ureq = { version = "=3.5.2", default-features = false, features = ["rustls"] }`, `serde = { version = "1", features = ["derive"] }`, `serde_json = "1"`, `sha2 = "0.11"`, `getrandom = "0.4"`, `goodphone-core = { path = "../../core" }`. `[dev-dependencies]` 없음.
- 잠금 파일 뒤 `cargo tree -p goodphone-client -e normal | grep -E ' (ureq|rustls|ring|webpki-roots) v'`가 `ureq v3.5.2`·`rustls v0.23.48`·`ring v0.17.14`·`webpki-roots v1.0.12`(서버 잠금과 같은 판)여야 해요. 다르면 `cargo update -p <이름> --precise <판>`.
- `uuid_v4`: `getrandom::fill`로 16바이트, 버전·변형 비트를 넣은 소문자 8-4-4-4-12. `sha256_hex`: 소문자 64자.
- `address_ok`: `trim` → 소문자 → `https://inv` + `[a-z0-9-]*` + `.` + `domain`과 처음부터 끝까지 같아야(정규식 크레이트 없이 글자로 봐요).

- [ ] **Step 1: 시험 쓰기**(`tests/t01_text.rs`)
  - `clean_raw_drops_only_controls`: `clean_raw("\u{1d}0108800000000015\u{1d}21AB")` → `"0108800000000015" + "21AB"`, `clean_raw(" SMA175AA0000001 ")`는 그대로(빈칸 남음), `"\u{7f}a\u{0}b\tc"` → `"abc"`, 한글 `"가\u{1f}나"` → `"가나"`.
  - `clean_text_rules`: `clean_text("  비고\n둘째 줄\t끝 ", 200) == Some("비고 둘째 줄 끝".into())` · `clean_text("\n\t ", 200) == None` · `clean_text(&"가".repeat(250), 200)`의 글자 수 200 · `clean_text("ab\u{7f}c", 60) == Some("ab c".into())`.
  - `sent_raw_still_matches`(속성): 번호 `0000001`~`0000050`의 `galaxy_raw`·`apple_raw("TESTSN0001")`에 `\u{1d}`·`\t`·`\r\n`·`\u{0}`·`\u{7f}`를 앞·뒤에 붙인 모든 경우마다, `number_of(&Read{raw, format})`가 `Some((b, n))`이면(형식은 `CODE_128`·`DATA_MATRIX`·`CODE_39`) `number_matches(&b, &n, &clean_raw(&raw), Some(format))`이 참.
  - `address_rule_from_contract`: 도메인 `example.com`에서 `https://inv.example.com`·`https://inv2.example.com`·`"  HTTPS://INV.Example.com "` → `Some`(마지막은 `"https://inv.example.com"`), `http://inv.example.com`·`https://inv.example.com:8443`·`https://inv.example.com/x`·`https://inv.example.com.evil.test`·`https://inv.evil.test`·`https://xinv.example.com`·`https://a.inv.example.com`·`https://user@inv.example.com`·`https://inv.example.com?x=1`·`""` → `None`.
  - `build_url_follows_build_env`(진짜 도메인으로 빌드할 때도 통과해요): `BUILD_URL == option_env!("GOODPHONE_INV_URL").unwrap_or("https://inv.example.com")` · `build_domain()`은 `BUILD_URL`에서 `https://`와 첫 마디(`inv…` + `.`)를 뺀 글 · `address_ok(BUILD_URL, build_domain()) == Some(BUILD_URL.to_string())`.
  - `ids_shapes`: `uuid_v4()` 1,000개가 모두 `is_uuid_v4`이고 겹치지 않음, `is_uuid_v4("0B6F6F0E-3C1A-4D5E-9A7B-2F1E8C9D0A11") == false`(대문자), `sha256_hex(b"abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"`.
  - `normalize_number_rule`: `normalize_number(" testsn-0001 ") == "TESTSN0001"`.
  - `version_matches_everywhere`: `APP_VERSION`이 `../src-tauri/tauri.conf.json`의 `version`, `../ui/app.js`의 `const APP_VERSION = '…'`와 같고, `USER_AGENT == format!("goodphone-inventory/{APP_VERSION} (Android)")`.
- [ ] **Step 2: 실패 확인** — `cd inventory && cargo test -p goodphone-client --locked --test t01_text` → 컴파일 실패(크레이트 없음).
- [ ] **Step 3: 구현** — 위 Interfaces와 정한 값대로. 판 번호 두 곳(`gen/android/.../assets/tauri.conf.json`은 빌드가 만드는 파일이라 건드리지 않아요). 잠금 파일은 이 한 번만 `--locked` 없이 `cd inventory && cargo check -p goodphone-client`로 고치고, `git diff -U0 inventory/Cargo.lock | grep '^-' | grep -v '^---'`가 아무것도 안 찍는지(있던 줄을 바꾸거나 지우지 않고 패키지만 더했는지) 봐요. 찍히면 멈추고 컨트롤러에게 알려요.
- [ ] **Step 4: 통과 확인** — `cargo test -p goodphone-client --locked` → PASS. `cargo test -p goodphone-core` → PASS. 위 `cargo tree` 네 줄.
- [ ] **Step 5: 커밋** — `git add inventory/Cargo.toml inventory/Cargo.lock inventory/app/client inventory/app/src-tauri/tauri.conf.json inventory/app/ui/app.js` → `feat(app): goodphone-client 크레이트, 글 다듬기·주소 규칙, 판 번호 0.1.0`

### Task 2: 통신 층 · 답 나누기 · 폰 시계 차이

**Files:**
- Create: `inventory/app/client/src/http.rs`, `inventory/app/client/tests/support/stub.rs`
- Modify: `inventory/app/client/src/lib.rs`
- Test: `inventory/app/client/tests/t02_http.rs`

**Interfaces:**
- Consumes: Task 1 `APP_VERSION`·`USER_AGENT`.
- Produces:
  ```rust
  pub trait PhoneClock: Send + Sync { fn now_ms(&self) -> i64; }
  pub struct SystemClock;                       // impl PhoneClock
  pub struct Key(pub String);                   // Debug 없음
  #[derive(Clone, Copy)] pub struct Timeouts { pub connect: Duration, pub request: Duration, pub photo: Duration, pub login: Duration }
  impl Default for Timeouts                     // 10 s · 30 s · 120 s · 60 s
  pub struct Api { .. }
  impl Api {
      pub fn new(base: &str, t: Timeouts, clock: Arc<dyn PhoneClock>) -> Api;
      pub fn base(&self) -> &str;
      pub fn get(&self, path: &str, key: Option<&Key>) -> Answer;            // path는 "/api/v1/…"
      pub fn post(&self, path: &str, key: Option<&Key>, body: &Value, login: bool) -> Answer;
      pub fn put_jpeg(&self, path: &str, key: &Key, bytes: &[u8]) -> Answer;
  }
  #[derive(Clone)] pub struct Answer { pub status: Option<u16>,   // Debug 없음(로그인 답에 열쇠가 있어요) pub json: Option<Map<String, Value>>,
      pub epoch: Option<String>, pub now_ms: Option<i64>, pub at_phone_ms: i64 }  // status None = 연결 실패·시간 초과·인증서
  impl Answer { pub fn ok(&self) -> bool;  pub fn code(&self) -> Option<&str>; pub fn message(&self) -> Option<&str>;
      pub fn counts(&self, hello: bool) -> bool;   // 두 머리글 + 503 아님 + JSON 객체 + hello 아님
      pub fn offset_ms(&self, hello: bool) -> Option<i64> }  // counts면 now_ms − at_phone_ms
  #[derive(Debug, Clone, PartialEq)] pub enum Sort { Sending, Received, NeedsFix { code: String, message: String } }
  pub fn sort_batch(a: &Answer, batch_id: &str) -> Sort;
  pub fn sort_photo(a: &Answer) -> Sort;
  #[derive(Debug, PartialEq)] pub enum Special { TooOld, Login, ResendAsIs, MustEdit, Other }
  pub fn special(code: &str) -> Special;
  pub fn shown(a: &Answer) -> Shown;          // 화면에 띄울 한 줄
  #[derive(Debug, Clone, Serialize)] pub struct Shown { pub code: String, pub message: String, pub retry_after_s: Option<u64> }
  // tests/support/stub.rs
  pub struct Reply { .. } impl Reply { pub fn json(status: u16, v: Value) -> Reply; pub fn text(status: u16, ctype: &str, body: &str) -> Reply;
      pub fn epoch(self, e: &str) -> Reply; pub fn now(self, ms: i64) -> Reply; pub fn delay_ms(self, ms: u64) -> Reply; pub fn header(self, k: &str, v: &str) -> Reply }
  pub struct Stub; impl Stub { pub fn start(replies: Vec<Reply>) -> Stub; pub fn base(&self) -> String; pub fn seen(&self) -> Vec<Seen> }
  pub struct Seen { pub method: String, pub path: String, pub headers: Vec<(String, String)>, pub body: Vec<u8> }
  pub fn closed_base() -> String              // 듣는 곳이 없는 127.0.0.1 포트
  pub struct TestClock(pub Arc<AtomicI64>);   // impl PhoneClock
  ```

정한 값:
- `special`: `app_too_old` → `TooOld` · `unauthorized`·`need_person` → `Login` · `not_working`·`place_unmapped` → `ResendAsIs` · `batch_blocked`·`bad_number`·`bad_carrier`·`bad_request`·`too_large` → `MustEdit` · 나머지 `Other`.
- `shown`: 서버의 `error.code`·`message`·`retry_after_s` 그대로. 연결 실패면 `{code: "offline", message: "서버에 닿지 않아요. 인터넷을 확인해 주세요"}`, JSON 객체가 아니면 `{code: "not_json", message: "서버의 답을 알아볼 수 없어요. 와이파이 로그인 화면이 떠 있는지 봐 주세요"}`.
- 본문 읽기 한도 1MB(넘으면 JSON 아님으로 쳐요). `login: true`면 요청 시간을 `Timeouts.login`으로.
- `stub.rs`는 `std::net::TcpListener`와 스레드만 써요. 요청 하나에 `Reply` 하나를 차례로 주고, 다 쓰면 500 글. 답마다 늘 `Content-Length`(본문 바이트 수)와 `Connection: close`를 붙이고 보낸 뒤 연결을 닫아요(ureq가 본문 끝을 기다리지 않게). 요청은 `Content-Length`만큼 본문을 다 읽은 뒤에 답해요.

- [ ] **Step 1: 시험 쓰기**(`tests/t02_http.rs`)
  - `every_request_carries_the_three_headers`: `get("/api/v1/me", Some(&Key("gp1_x".into())))` → 스텁이 본 머리글에 `authorization: Bearer gp1_x`, `x-gp-app-version: 0.1.0`, `user-agent: goodphone-inventory/0.1.0 (Android)` · 열쇠 없는 `get`에는 `authorization`이 없어요 · `post`의 `content-type`은 `application/json`, `put_jpeg`는 `image/jpeg`이고 본문 바이트가 같아요.
  - `batch_answers_sort_in_contract_order`(`batch_id` = B): 연결 거부(`closed_base`) → `Sending` · 200 HTML → `Sending` · 403 `text/html` → `Sending` · 200 `{"batch_id":"다른 값","state":"pending","receipt":{"sig":"x"}}` → `Sending` · 200 `{"batch_id":B,"state":"pending"}`(영수증 없음) → `Sending` · 200 `{"batch_id":B,"state":"pending","receipt":{"sig":"s"}}` → `Received` · 408·429·500·503 `{"error":{"code":"busy","message":"m"}}` → `Sending` · 409 `{"error":{"code":"batch_blocked","message":"m"}}` → `NeedsFix{code:"batch_blocked", message:"m"}` · 302(`Location: https://login.example.com`) → `Sending`이고 스텁이 받은 요청이 하나뿐.
  - `photo_answers_sort`: 200 `{"stored":true}` → `Received`, 200 `{"stored":false}` → `Sending`, 409 `photo_not_wanted` → `NeedsFix`.
  - `timeout_is_sending`: `Timeouts{request: 300ms, ..}` + `delay_ms(1_000)` → `status == None`, `Sending`.
  - `offset_only_from_counting_answers`: 폰 시계 1,000,000 · 200 JSON + epoch + `now(1_005_000)` → `offset_ms(false) == Some(5_000)` · 같은 답 `offset_ms(true)`(hello) → `None` · 503 JSON + 두 머리글 → `None` · `X-Gp-Now`만 → `None` · HTML + 두 머리글 → `None`.
  - `specials_and_defaults`: 위 `special` 표 그대로 · `Timeouts::default()`가 10·30·120·60초.
  - `shown_keeps_server_text`: 429 `{"error":{"code":"login_locked","message":"잠겼어요","retry_after_s":540}}` → `Shown{code:"login_locked", message:"잠겼어요", retry_after_s:Some(540)}` · 연결 거부 → `code == "offline"`.
- [ ] **Step 2: 실패 확인** — `cargo test -p goodphone-client --locked --test t02_http` → 컴파일 실패.
- [ ] **Step 3: 구현** — `ureq::Agent`를 `Agent::config_builder()`로 둘 만들어요(보통·사진). 정한 값의 머리글·한도·넘겨주기·프록시. 로그인은 그 요청에만 `timeout_global(Some(login))`.
- [ ] **Step 4: 통과 확인** — `cargo test -p goodphone-client --locked` → PASS.
- [ ] **Step 5: 커밋** — `git add inventory/app/client` → `feat(app): 서버 통신 층과 답 나누기(약속 0-3)·폰 시계 차이`

### Task 3: 앱 안 파일 · 설치 번호 · 열쇠

**Files:**
- Create: `inventory/app/client/src/store.rs`
- Modify: `inventory/app/client/src/lib.rs`
- Test: `inventory/app/client/tests/t03_store.rs`

**Interfaces:**
- Consumes: Task 1 `uuid_v4`·`sha256_hex`.
- Produces:
  ```rust
  pub struct Store { .. }   // 폴더 + Mutex<()> 하나(모든 쓰기와 다시 읽고 고치기가 이 잠금 안)
  #[derive(Debug, PartialEq)] pub enum Unreadable { Torn, Shape }   // Torn = JSON이 아님·빈 파일(broken/로 옮김), Shape = JSON인데 모양이 다름(그 자리에 둠)
  impl Store {
      pub fn open(dir: &Path) -> io::Result<Store>;                   // 남은 *.tmp를 지워요
      pub fn install_id(&self) -> io::Result<String>;                 // install.json, 처음이면 uuid_v4
      pub fn read<T: DeserializeOwned>(&self, name: &str) -> Result<Option<T>, Unreadable>;  // 없으면 Ok(None)
      pub fn write<T: Serialize>(&self, name: &str, v: &T) -> io::Result<()>;
      pub fn update<T: Serialize + DeserializeOwned + Default>(&self, name: &str, f: impl FnOnce(&mut T)) -> io::Result<T>;
      pub fn update_if<T: Serialize + DeserializeOwned>(&self, name: &str, f: impl FnOnce(Option<T>) -> Option<T>) -> io::Result<Option<T>>; // None을 돌려주면 안 써요
      pub fn remove(&self, name: &str) -> io::Result<()>;
      pub fn set_aside(&self, name: &str) -> io::Result<()>;          // broken/<이름>.<ms>로 옮겨요
      pub fn names(&self, dir: &str) -> Vec<String>;                  // 그 폴더의 *.json 이름(.tmp 빼고)
      pub fn unreadable(&self, dir: &str) -> usize;                   // 그 폴더의 Shape 파일 수
      pub fn put_photo(&self, src: &Path) -> io::Result<Option<String>>; // JPEG 머리 FF D8 FF·8 MiB 이하면 photos/<sha>.jpg로 베끼고 sha
      pub fn photo_path(&self, sha: &str) -> PathBuf;
      pub fn drop_photo(&self, sha: &str);
  }
  #[derive(Serialize, Deserialize, Default)] #[serde(default)] pub struct Keys { pub device: Option<String>, pub batch: BTreeMap<String, String>, pub wait: Option<String> }  // Debug 없음
  #[derive(Serialize, Deserialize, Default, Clone, Debug)] #[serde(default)] pub struct Local {
      pub base_url: Option<String>, pub me: Option<Value>, pub work_day: Option<(String, Value)>, pub clock_offset_ms: Option<i64>,
      pub seen_epochs: Vec<String>, pub device_model: Option<String>, pub lists: Option<Value>,
      pub update_needed: Option<String>, pub warned_day: Option<String>, pub resent: (u32, Option<i64>),
      pub batch_me: BTreeMap<String, Value> }   // 공용 폰: batch_id → 그 묶음 로그인의 me
  impl Store { pub fn keys(&self) -> Keys; pub fn update_keys(&self, f: impl FnOnce(&mut Keys)) -> io::Result<Keys>;
      pub fn local(&self) -> Local; pub fn update_local(&self, f: impl FnOnce(&mut Local)) -> io::Result<Local> }
  ```

정한 값:
- 파일 `install.json`·`keys.json`·`local.json`·`draft.json`·`jobs.json`·`outbox/<batch_id>.json`·`photos/<sha>.jpg`·`broken/`. 사진 한도는 8 MiB(8,388,608바이트, 서버와 같아요).
- `write`: `<이름>.<프로세스 번호>-<늘어나는 수>.tmp`(겹치지 않는 이름)에 쓰고 `sync_all` → `rename` → 그 폴더를 열어 `sync_all`(이름 바꾸기도 디스크에 남게).
- `read`: JSON이 아니거나 빈 파일이면 `set_aside` 뒤 `Err(Torn)`. JSON인데 `T`로 안 읽히면 파일을 **그대로 두고** `Err(Shape)`(새 판 앱이 읽을 수 있을지 몰라서요). `update`·`update_if`는 잠금을 잡은 채 다시 읽고(`Torn`·없음이면 `None`/`Default`, `Shape`면 `io::ErrorKind::InvalidData`로 쓰지 않아요) 고친 뒤 써요. `keys`·`local`은 못 읽으면 `Default`.

- [ ] **Step 1: 시험 쓰기**(`tests/t03_store.rs`)
  - `install_id_is_made_once`: 처음 `install_id()`가 UUID v4, 다시 열어도 같은 값, `update_keys(|k| *k = Keys::default())`(로그아웃) 뒤에도 그대로.
  - `write_is_atomic_and_round_trips`: `write("local.json", &l)` → `read`가 `Ok(Some(같은 값))`, 폴더에 `.tmp`가 남지 않아요. 미리 만들어 둔 `local.json.7-1.tmp`는 `open` 뒤 없어요.
  - `torn_file_is_set_aside_not_fatal`(Review Focus 1): `outbox/a.json`에 `{"batch_id":"a","bo`(잘린 JSON), `outbox/b.json`은 멀쩡 → `read::<Value>("outbox/a.json") == Err(Torn)`, `broken/`에 그 파일이 생기고 원래 자리에는 없어요, `names("outbox") == ["b"]`, 패닉 없음. 빈 파일(0바이트)도 같아요.
  - `extra_or_missing_fields_still_read`: `local.json`에 `{"seen_epochs":["a"],"future_field":1}`(모르는 칸 + 빠진 칸) → `local().seen_epochs == ["a"]`, 나머지는 기본값 · `{"seen_epochs":5}`(모양이 다름) → `read::<Local>` `== Err(Shape)`, 파일이 그 자리에 그대로, `broken/`은 비어요 · `outbox/c.json`에 `[1,2]` → `unreadable("outbox") == 1`이고 파일이 그대로예요.
  - `updates_do_not_lose_each_other`: 스레드 8개가 `update_local`로 `seen_epochs`에 자기 글을 100번씩 더함 → 끝에 800개 모두 있어요, `.tmp`가 없어요.
  - `put_photo_checks_jpeg_and_size`: `FF D8 FF E0` + 100바이트 → `Some(sha)`이고 `photo_path(sha)`의 바이트가 원본과 같고 `sha == sha256_hex(원본)` · `PNG` 머리 → `None` · 8,388,609바이트 JPEG → `None` · 없는 파일 → `None`.
- [ ] **Step 2: 실패 확인** — `cargo test -p goodphone-client --locked --test t03_store` → 컴파일 실패.
- [ ] **Step 3: 구현** — 위대로(`std::fs`·`std::sync`만).
- [ ] **Step 4: 통과 확인** — `cargo test -p goodphone-client --locked` → PASS.
- [ ] **Step 5: 커밋** — `git add inventory/app/client` → `feat(app): 앱 안 파일(잠금·다시 읽고 고치기·깨진 파일은 옆으로)·설치 번호·열쇠`

### Task 4: `AppCore` · 로그인 · 승인 대기 · `me`·`lists` · 로그아웃 · 앱 열기 · 시험 서버 도우미 · CI

**Files:**
- Create: `inventory/app/client/src/session.rs`, `inventory/app/client/tests/support/kit.rs`
- Modify: `inventory/app/client/src/lib.rs`, `.github/workflows/inventory-server.yml`
- Test: `inventory/app/client/tests/t04_login.rs`

**Interfaces:**
- Consumes: Task 2 `Api`·`Answer`·`Shown`·`Key`·`PhoneClock`, Task 3 `Store`·`Keys`·`Local`·`update_*`.
- Produces:
  ```rust
  pub struct AppCore { .. }   // Store + RwLock<Arc<Api>>(부를 때마다 Arc를 베껴 써요) + 시계 + 펌프 잠금 Mutex<()>
  impl AppCore {
      pub fn open(dir: &Path, base: Option<&str>, t: Timeouts, clock: Arc<dyn PhoneClock>) -> io::Result<AppCore>;
      pub fn login(&self, name: &str, pin: &str, batch_id: Option<&str>) -> Result<LoginOutcome, Shown>;
      pub fn login_wait(&self) -> Result<LoginOutcome, Shown>;
      pub fn me(&self) -> Result<Me, Shown>;       // 실패면 Shown, 저장된 me는 local에 남아요
      pub fn lists(&self) -> Result<Value, Shown>; // 받으면 local.lists에 두고, 못 받으면 둔 것
      pub fn logout(&self, discard_confirms: u8) -> Result<(), LogoutBlocked>;
      pub fn app_opened(&self);                    // hello + (열쇠가 있으면) me. Task 8이 사진 목록 다시 묻기를 더해요
      pub fn observe(&self, a: &Answer, hello: bool);  // 시계 차이·업데이트 풀기(Task 9가 판 번호를 더해요)
      pub fn key_for(&self, batch_id: Option<&str>) -> Option<Key>;  // 공용 폰: 그 묶음의 batch 열쇠, 아니면 기기 열쇠
      pub fn any_key(&self) -> Option<Key>;        // 기기 열쇠, 없으면 local.batch_me의 session.expires_at이 가장 늦은 batch 열쇠
      #[doc(hidden)] pub fn calls(&self, method: &str) -> u32;      // 이 AppCore가 보낸 요청 수(메서드마다, 시험용)
  }
  pub enum LoginOutcome { Ok(Me), Pending { message: String } }
  #[derive(Deserialize, Serialize, Clone, Debug)] pub struct Me { pub person: Option<Person>, pub device: Value, pub session: Session,
      pub work: Option<Work>, pub default_place_id: Option<i64> }
  pub struct Person { pub name: String, pub gen: String, pub role: String, pub home_store: Option<String>, pub display: String, pub test: bool }
  pub struct Session { pub scope: String, pub batch_id: Option<String>, pub expires_at: i64, pub register_until_at: Option<i64> }
  pub struct Work { pub working: Option<bool>, pub place_id: Option<i64>, pub place_name: Option<String>, pub store: Option<String>,
      pub guess: bool, pub unmapped: bool, pub source: String, pub as_of: Option<i64> }
  #[derive(Debug)] pub struct LogoutBlocked { pub unsent: usize, pub unreadable: usize, pub message: String }
  pub fn kst_date(ms: i64) -> String;  pub fn kst_md_hm(ms: i64) -> String;   // "2026-12-04" · "12/4 14:05"
  pub fn version_le(a: &str, b: &str) -> bool;  // 숫자.숫자.숫자를 숫자로 견줘요, 꼴이 틀리면 거짓
  pub fn hello_ok(json: &Map<String, Value>) -> bool;  // server_version·min_app_version이 글, now가 정수, epoch가 소문자 16진수 32자
  // tests/support/kit.rs
  pub struct Kit { pub base: String, .. }
  impl Kit { pub fn start(args: &[&str]) -> Kit; pub fn cmd(&mut self, line: &str) -> String; // "OK …"가 아니면 패닉
      pub fn try_cmd(&mut self, line: &str) -> Result<String, String>; pub fn quit(self) }
  pub fn kit_app(kit: &Kit, dir: &Path) -> (AppCore, TestClock);  // 폰 시계 = T0
  pub const T0: i64 = 1_796_360_703_000;
  ```

정한 값:
- `open`의 주소: 인자 `base`가 있으면 그것(시험용, 저장하지 않아요) → 없으면 `local.base_url`이 `address_ok(_, build_domain())`을 지날 때만 그것 → 아니면(다른 도메인으로 만든 앱에서 넘어왔거나 망가진 값) `BUILD_URL`로 되돌리고 `local.base_url = None`. 열쇠·설치 번호·보내기 대기는 그대로예요.
- `login` 본문: `{name: clean_text(name, 60), pin, install_id, device_model: local.device_model, batch_id}`. 이름이 비면 서버에 보내지 않고 `Shown{code:"bad_request", message:"이름을 넣어 주세요"}`. 응답 `ok` → `batch_id`가 있으면 `keys.batch[batch_id]` + `local.batch_me[batch_id]`(기기 열쇠·`local.me`는 그대로), 없으면 `keys.device`(이전 기기 열쇠를 덮어써요) + `local.me` · `pending` → `keys.wait`. **로그인은 저절로 다시 보내지 않아요.**
- `login_wait`: `keys.wait`로 `POST /api/v1/login/wait`. `ok`면 위처럼 저장하고 `wait`를 지워요. 401·403이면 `wait`를 지우고 `Shown`.
- `me`: 받은 `work`를 `local.work_day = (kst_date(서버 시각), work)`로 둬요(서버 시각 = 폰 시각 + 차이).
- `app_opened`: `GET /api/v1/hello`(열쇠 없이) → 답이 `hello_ok` 모양이고 `version_le(min_app_version, APP_VERSION)`이면 `update_needed = None` → `any_key()`가 있으면 그 열쇠로 `GET /api/v1/me`(공용 폰의 batch 열쇠면 `local.batch_me`를, 아니면 `local.me`를 고쳐요). 화면이 앱을 켤 때와 돌아올 때(`visibilitychange`) 불러요.
- 모든 요청 뒤 `observe`: `a.counts(hello)`인 2xx면 `update_needed = None`과 시계 차이. 401 `unauthorized`면 그 열쇠(기기 또는 그 묶음)를 지워요. `app_too_old`면 `local.update_needed = Some(APP_VERSION)`. `local` 고치기는 모두 `update_local`이에요.
- `logout`(펌프 잠금을 잡아요): 보내기 대기 = `outbox/*.json` 가운데 `"state"`가 `"Sending"`·`"NeedsFix"`인 것(Task 6의 `State`가 이 글로 저장돼요) n건 + 모양이 달라 못 읽은 것(`unreadable("outbox")`·`state`가 세 글 밖) m건. n + m > 0이고 `discard_confirms < 2`면 `LogoutBlocked{unsent: n, unreadable: m, message: "아직 안 보낸 입고 n건이 있어요"}`(m > 0이면 뒤에 ` · 읽지 못한 입고 m건`). 2면 그 묶음들을 지우고 못 읽은 것은 `set_aside`(영수증 `Received`는 남겨요) → `POST /api/v1/logout`을 기기 열쇠로 한 번 → **답과 상관없이** `keys`의 `device`·`batch`·`wait`를 비워요(설치 번호는 그대로).
- `kit.rs`: `OnceLock`으로 한 번 `cargo build --locked --features testkit --example testkit_server --message-format=json --manifest-path <저장소>/inventory/server/Cargo.toml`(경로는 `env!("CARGO_MANIFEST_DIR")`에서). stdout의 JSON 줄 가운데 `reason == "compiler-artifact"`이고 `target.name == "testkit_server"`인 줄의 `executable`을 실행 파일로 써요. 빌드가 실패하거나 그 줄이 없으면 `시험 서버를 빌드하지 못했어요(inventory/server에서 cargo build --features testkit --example testkit_server를 돌려 보세요): <끝 상태>`로 패닉. 띄운 뒤 `READY <base>`를 300초까지 기다려요. `Drop`은 `quit`을 보내고 기다려요. 서버의 stderr는 버려요.
- **CI**(컨트롤러 결정 b): `.github/workflows/inventory-server.yml`에 작업 `client`(이름 `앱 논리 시험 (ubuntu)`, `runs-on: ubuntu-latest`, 행렬 없음): `actions/checkout@v6` → `working-directory: inventory/server`에서 `cargo build --locked --features testkit --example testkit_server` → `working-directory: inventory`에서 `cargo test -p goodphone-client --locked`. `on.push.paths`에 `inventory/app/client/**`·`inventory/Cargo.lock`을 더해요(`inventory/server/**`·`inventory/core/**`·워크플로 파일은 그대로). 트리거는 계획 3b Task 8이 정한 그대로예요(`push`의 `branches: [ccr-880a1e86-rwmdpf]`와 `paths`, 그리고 `workflow_dispatch:`). 트리거·`permissions`·`concurrency`·있던 `test`·`windows-e2e`·`package` 작업은 한 글자도 바꾸지 않아요(3b의 `t56_workflow`가 계속 통과해야 해요). 태그·릴리스·`upload` 가지 트리거를 더하지 않아요.

- [ ] **Step 1: 시험 쓰기**(`tests/t04_login.rs`. 진짜 서버는 `Kit::start(&[])`, 출근은 `door clock_in 김시험 2026-12-04 창동`)
  - `first_login_is_my_phone`: `login("김시험","0420",None)` → `Ok(Me)`이고 `person.display == "다산 김시험 · 창동"`, `session.scope == "device"`, `keys.device`가 `gp1_`로 시작, `me()`도 200.
  - `name_is_cleaned_but_pin_is_not`(스텁): `login(" 김 시험\n"," 0420",None)` → 스텁이 본 본문의 `name == "김 시험"`, `pin == " 0420"`, `install_id`가 UUID v4, `batch_id == null` · 진짜 서버 `login("김시험","0421",None)` → `Err(code "bad_credentials")`이고 `message`가 서버 글 그대로.
  - `second_phone_waits_for_approval`: 첫 앱이 로그인한 뒤 다른 폴더의 둘째 앱으로 같은 사람 → `Pending`이고 메시지 `관리자 승인을 기다리고 있어요` → `login_wait` → `Pending` → `devices`에서 그 기기 `device approve <id>` → `login_wait` → `Ok`.
  - `locked_login_shows_wait_time`: 틀린 비밀번호 5번 → 여섯째 `Err`의 `code == "login_locked"`, `retry_after_s`가 `Some(1..=600)`.
  - `slow_login_waits_and_never_retries`(Review Focus 5): 스텁, `Timeouts{request: 1s, login: 3s, ..}`, 로그인 답에 `delay_ms(2_000)` → `Ok`이고 스텁이 본 요청이 하나 · `delay_ms(4_000)` → `Err(code "offline")`이고 요청이 여전히 하나뿐.
  - `me_without_home_store`: `door person 소속없음 8642 -` + `door clock_in 소속없음 2026-12-04 창동` → `login` `Ok`, `person.home_store == None`, `display == "소속없음 · 창동"` · 출근 없이 → `work.working == Some(false)`, `place_id == None`이어도 패닉 없음.
  - `version_and_hello_shape`: `version_le("0.1.0","0.1.0")`·`("0.0.15","0.1.0")` 참, `("0.2.0","0.1.0")`·`("0.1","0.1.0")` 거짓 · `hello_ok`: 맞는 답 참, `epoch` 31자·대문자, `now`가 글이면 거짓.
  - `app_opened_asks_hello_then_me`(스텁): 열쇠 없음 → `GET /api/v1/hello` 하나뿐 · 기기 열쇠 있음 → `hello` 다음 `GET /api/v1/me`(그 열쇠) · batch 열쇠만 있음 → `me`가 그 열쇠로 가고 `local.batch_me`가 바뀌어요.
  - `stored_address_outside_domain_is_reset`: `local.base_url = "https://inv.other.test"`와 열쇠·보내기 대기 하나를 써 두고 인자 없이 `open` → 지금 주소가 `BUILD_URL`, `local.base_url == None`, 열쇠·묶음·설치 번호 그대로 · `https://inv2.<build_domain()>`이면 그대로 써요.
  - `logout_blocked_while_outbox_has_batches`: `outbox/<uuid>.json`에 `{"batch_id":<uuid>,"state":"Sending"}`을 써 두고 → `logout(0)` → `Err(unsent 1, "아직 안 보낸 입고 1건이 있어요")`, 열쇠 그대로 · `logout(1)` → 같은 `Err` · `logout(2)` → `Ok`, 묶음 파일 없음, `keys.device == None`, `install_id`는 그대로.
  - `wrong_shape_item_blocks_logout`: `outbox/x.json`에 `[1,2]`, `outbox/y.json`에 `{"state":"Later"}` → `logout(0)` → `Err{unsent: 0, unreadable: 2}`이고 글이 `아직 안 보낸 입고 0건이 있어요 · 읽지 못한 입고 2건` · `logout(2)` → `Ok`, 두 파일이 `broken/`에 있어요.
  - `logout_clears_key_even_if_server_fails`: 스텁이 500 HTML → `logout(0)` `Ok`, `keys.device == None`.
  - `unauthorized_drops_only_that_key`: 서버에서 `device release <id>` → `me()` → `Err(code "unauthorized")`, `keys.device == None`.
  - `ci_workflow_runs_client_tests`(`../../../.github/workflows/inventory-server.yml`의 글을 줄로 봐요): `cargo test -p goodphone-client --locked`, `--example testkit_server`, `'inventory/app/client/**'`, `'inventory/Cargo.lock'`, `    branches: [ccr-880a1e86-rwmdpf]`, `  workflow_dispatch:`, `runs-on: ubuntu-latest`가 있고, 앞 빈칸을 뺀 줄 머리가 `tags:`·`tags-ignore:`·`release:`·`branches-ignore:`·`pull_request`·`schedule:`인 줄이 없어요.
- [ ] **Step 2: 실패 확인** — `cargo test -p goodphone-client --locked --test t04_login` → 컴파일 실패.
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test -p goodphone-client --locked` → PASS(처음에는 시험 서버 빌드로 몇 분). YAML 확인(저장소 맨 위에서): `python3 -c "import yaml; d=yaml.safe_load(open('.github/workflows/inventory-server.yml')); on=d[True]; assert on['push']['branches']==['ccr-880a1e86-rwmdpf'] and 'tags' not in on['push'] and set(on.keys())=={'push','workflow_dispatch'}; assert {'inventory/app/client/**','inventory/Cargo.lock','inventory/core/**','inventory/server/**'} <= set(on['push']['paths']); c=d['jobs']['client']; assert c['runs-on']=='ubuntu-latest' and 'strategy' not in c; print('yaml ok')"` → `yaml ok`(PyYAML은 `on`을 `True`로 읽어요).
- [ ] **Step 5: 커밋** — `git add inventory/app/client .github/workflows/inventory-server.yml` → `feat(app): 로그인·승인 대기·me·로그아웃 막기·앱 열기, 시험 서버 도우미, CI 앱 논리 시험`

### Task 5: 스캔 결과 → 입고 초안 · 라운드마다 통신사 · 보이는 이름 · 약속 2-3의 한 대

**Files:**
- Create: `inventory/app/client/src/scan.rs`, `inventory/app/client/src/draft.rs`
- Modify: `inventory/app/client/src/lib.rs`, `inventory/app/client/src/session.rs`(초안 명령)
- Test: `inventory/app/client/tests/t05_draft.rs`

**Interfaces:**
- Consumes: Task 1 `clean_raw`·`clean_text`·한도·`uuid_v4`, Task 3 `Store`, Task 4 `AppCore`.
- Produces:
  ```rust
  // scan.rs — 스캐너 결과 JSON(LiveScan)에서 쓰는 칸만. 모든 칸 #[serde(default)]
  #[derive(Deserialize, Serialize, Clone, Debug, Default)] pub struct ScanPhone { pub brand: String, pub number: String, pub source: String,
      pub original: Option<String>, pub raw: Option<String>, pub format: Option<String>, pub photo: Option<String>, pub code: Option<String>,
      pub gtin: Option<String>, pub doubt: Option<bool>, pub label: Option<ScanLabel>, pub label_doubt: Option<bool>,
      pub code_one_colour: Option<bool>, pub self_dist: Option<bool> }      // self_dist: Task 11이 스캐너에 더해요
  pub struct ScanLabel { pub model: Option<String>, pub colour: Option<String>, pub capacity: Option<String>, pub key: Option<String> }
  pub struct ScanResult { pub phones: Vec<ScanPhone>, pub label_keys: Option<Map<String, Value>>, pub device: Option<ScanDevice> }
  pub struct ScanDevice { pub model: Option<String> }
  pub fn brand_code(scanner: &str) -> Option<&'static str>;  // "아이폰"→"apple", "갤럭시"→"samsung"
  pub fn read_code(source: &str) -> Option<&'static str>;    // 자동→auto, 사진→photo, 직접→manual, 고침→corrected
  pub fn photo_kind(path: &str) -> Option<&'static str>;     // 파일 이름이 label-→label, marked-→marked, .jpg/.jpeg만
  // draft.rs
  #[derive(Serialize, Deserialize, Clone, Debug)] pub struct Draft { pub batch_id: String, pub supplier_id: Option<i64>, pub supplier_name: Option<String>,
      pub receive_method: String, pub tracking_no: Option<String>, pub declared_count: Option<u32>, pub count_reason: Option<String>,
      pub note: Option<String>, pub place_id: Option<i64>, pub place_reason: Option<String>, pub carrier: String,
      pub phones: Vec<DraftPhone>, pub label_keys: Map<String, Value>, pub label_blocked: Vec<String>, pub label_marks: LabelMarks,
      pub scanning: bool, pub created_at: i64 }
  pub struct LabelMarks { pub dropped: Vec<String>, pub rejected: Vec<String> }  // 0단계 current.dropped·rejected(번호들). 화면이 적어요
  pub struct DraftPhone { pub phone: ScanPhone, pub carrier: String, pub defect: bool, pub retyped: Option<String>,
      pub shown: Option<AppModel> }          // 화면이 gp0.nameOf로 정해 둔 보이는 이름([이름 고치기] 뒤의 이름)
  #[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)] pub struct AppModel { pub model: String, pub colour: String, pub capacity: String }
  impl Draft { pub fn new(batch_id: String, now: i64) -> Draft;            // receive_method "parcel", carrier "unknown"
      pub fn begin_scan(&mut self, carrier: &str); pub fn attach(&mut self, scan: &ScanResult, carriers: &[String]) -> usize;  // 더한 대수
      pub fn set_carrier(&mut self, which: &[(String, String)], carrier: &str); pub fn drop_phone(&mut self, brand: &str, number: &str) }
  pub fn unit_of(p: &DraftPhone, photos: Vec<Value>) -> Value;   // 약속 2-3 한 대
  impl AppCore { pub fn draft(&self) -> Option<Draft>; pub fn draft_new(&self) -> Draft; pub fn draft_save(&self, d: &Draft) -> Result<(), Shown>;
      pub fn draft_begin_scan(&self, carrier: &str) -> Result<Draft, Shown>; pub fn draft_attach(&self, scan: Value) -> Result<Draft, Shown>;
      pub fn draft_drop(&self) }
  // 모든 칸 #[serde(default)]. draft.json 고치기는 Store::update(잠금 안에서 다시 읽기)
  ```

정한 값:
- `attach`: (브랜드, 번호)가 이미 있으면 건너뛰어요(먼저 찍은 라운드의 통신사가 남아요). 새 폰의 통신사 = `begin_scan`으로 고른 그때의 `carrier`, 다만 `self_dist == Some(true)`이고 `carriers`(= `local.lists.carriers`)에 `자급제`가 있으면 `자급제`(설계 6-3, 2/3에서 바꿀 수 있어요). 끝나면 `scanning = false`. `brand_code`가 `None`인 폰은 빼요. `device.model`이 있으면 `local.device_model`. 폰마다 `label_doubt`·`label`은 `ScanPhone`에 그대로 남아요.
- `label_marks`·`shown`은 화면이 `gp0.nameOf`로 정하는 값이라 Rust는 저장만 해요(`draft_save`가 받은 그대로, `drop_phone`이 그 번호를 `label_marks`에서도 빼요).
- `label_keys`(0단계 `nameInfo`의 ③⑤가 읽는 맨 위 칸): 라운드마다 합쳐요. 없는 열쇠는 더하고, 같은 열쇠에 이름(`model`·`colour`·`capacity`)이 다른 값이 오면 그 열쇠를 빼고 `label_blocked`에 적어 다시 더하지 않아요(스캐너의 `blocked`와 같은 뜻).
- `draft_new`: 공용 폰이면 `batch_id`를 UI가 로그인에 먼저 쓴 값으로 받을 수 있게 `draft_save`가 아무 `batch_id`(UUID v4)든 받아요. 그 밖에는 `uuid_v4()`. `draft_save`는 그 `batch_id`의 묶음이 보내기 대기에 이미 있으면 `Shown{code:"already_registered", message:"이미 [등록]한 입고예요"}`로 거절해요(등록 뒤 늦게 온 저장이 초안을 되살리지 않게).
- `unit_of`: `brand`·`number`(대문자) · `read` = `read_code` · `auto`·`photo`면 `raw = clean_raw(raw)`(200자 넘거나 비면 `raw`·`format` 둘 다 `null`), `format` = 스캐너 이름 그대로(40자 넘으면 `null`) · `manual`·`corrected`면 `raw`·`format` = `null`, `corrected`의 `original_number` = `original` · `gtin`은 숫자 13자리일 때만, `gtin_doubt` = `doubt.unwrap_or(false)` · `label_key` = `clean_text(label.key, 60)`, `code` = `clean_text(code, 60)`, `code_one_colour` = 값 또는 거짓 · `app_model` = `shown`(화면에 보인 이름, [이름 고치기]로 고친 이름 포함)의 세 칸을 각각 `clean_text(_, 60)`, `shown`이 없으면 자기 `label`의 세 칸, 셋 다 비면 `null` · `carrier`·`defect`·`note: null` · `photos`는 받은 그대로.

- [ ] **Step 1: 시험 쓰기**(`tests/t05_draft.rs`. 스캔 JSON은 시험 안에서 `json!`으로)
  - `more_scan_carrier_sticks_to_that_round`: `begin_scan("SKT")` → 폰 A·B → `begin_scan("KT")` → 폰 B(다시)·C → A·B는 `SKT`, C는 `KT`, 대수 3 · `set_carrier(&[("samsung","B")], "unknown")` → B만 `unknown`.
  - `same_uuid_from_draft_to_body`: `draft_new()`의 `batch_id`가 UUID v4이고 저장·다시 열기·`draft_attach` 뒤에도 같아요.
  - `draft_is_saved_before_the_scanner_opens`: `draft_begin_scan("SKT")`가 돌아온 순간 `draft.json`에 `scanning: true`, `carrier: "SKT"` · 다시 연 `AppCore`의 `draft()`도 같아요.
  - `unit_mapping_matches_contract`: 자동 갤럭시(`raw` = `galaxy_raw("0000001") + "\u{1d}"`, `format` `CODE_128`, `photo` `/x/label-1.jpg`) → `read "auto"`, `raw == galaxy_raw("0000001")`, `format "CODE_128"` · `"직접"` 아이폰 → `read "manual"`, `raw`·`format` `null` · `"고침"` → `corrected`, `original_number` = 스캐너 `original` · `gtin` `"880000000001"`(12자리) → `null` · 라벨 `model: "갤럭시\nA17"`, `colour`: 70자 → `app_model.model == "갤럭시 A17"`, `colour` 글자 수 60 · `label` 없음 → `app_model: null`.
  - `app_model_is_the_shown_name`(컨트롤러 결정 a): 자기 라벨 `갤럭시 A17 / 블랙 / 128GB`인 폰에 `shown = {갤럭시 A17 고친 이름, 블랙, 128GB}`와 `label_marks.rejected = [그 번호]`를 `draft_save` → 다시 연 `draft()`에 둘 다 그대로 · `unit_of(..).app_model.model == "갤럭시 A17 고친 이름"` · `shown`을 지우면 라벨 이름으로 · 라벨도 `shown`도 없으면 `null`.
  - `label_keys_and_doubt_survive_rounds`: 1라운드 `label_keys` `{"8800000000017": 이름 X}` + 폰 하나 `label_doubt: true` → 2라운드 `{"8800000000017": 이름 X, "SMA175AA": 이름 Y}` → 둘 다 있고 `label_doubt`가 그대로 · 3라운드에 `8800000000017`이 이름 Z → 그 열쇠가 빠지고 `label_blocked`에, 4라운드에 이름 X로 다시 와도 빠진 채예요.
  - `self_dist_preselects_jageupje`: `carriers` `["SKT","KT","LG U+","자급제"]`, `begin_scan("SKT")` → `self_dist: true`인 폰은 `자급제`, 아닌 폰은 `SKT` · `set_carrier`로 `KT`로 바꿀 수 있어요 · `carriers`에 `자급제`가 없으면 `SKT`.
  - `late_save_does_not_revive_draft`: 보내기 대기에 같은 `batch_id` 파일을 써 두고 `draft_save` → `Err(code "already_registered")`, `draft.json` 없음.
  - `photo_kind_only_label_and_marked`: `label-1.jpg`→`label`, `marked-2.jpeg`→`marked`, `frame-1.jpg`·`photo-1.jpg`·`import-1.jpg`·`label-1.png`→`None`.
  - `scan_phone_fields_exist_in_plugin_models`: `../plugins/boxscan/src/models.rs`의 `struct Phone` 블록 글에 `ScanPhone`의 칸 이름이 모두 있고 `LiveScan`에 `label_keys`가 있어요. Task 11 전까지는 `format`·`self_dist`를 빼고 봐요(Task 11이 둘을 더해요).
- [ ] **Step 2: 실패 확인** — `cargo test -p goodphone-client --locked --test t05_draft` → 컴파일 실패.
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test -p goodphone-client --locked` → PASS.
- [ ] **Step 5: 커밋** — `git add inventory/app/client` → `feat(app): 입고 초안(라운드마다 통신사·보이는 이름·자급제 미리)과 폰 한 대 만들기`

### Task 6: 미리 검사 · [등록] → 보내기 대기 · 사진 사본 · 초안 사본

**Files:**
- Create: `inventory/app/client/src/register.rs`, `inventory/app/client/src/outbox.rs`(타입과 저장만)
- Modify: `inventory/app/client/src/lib.rs`
- Test: `inventory/app/client/tests/t06_register.rs`

**Interfaces:**
- Consumes: Task 4 `AppCore`·`key_for`·`Me`, Task 5 `Draft`·`unit_of`, Task 3 `put_photo`.
- Produces:
  ```rust
  #[derive(Serialize, Deserialize, Clone, Debug, PartialEq)] pub enum State { Sending, NeedsFix, Received }
  #[derive(Serialize, Deserialize, Clone, Debug, PartialEq)] pub enum Hold { Login, BatchLogin }   // 업데이트 기다림은 local.update_needed 하나
  #[derive(Serialize, Deserialize, Clone, Debug)] pub struct Fix { pub code: String, pub message: String, pub units: Value, pub field: Option<String>, pub store: Option<String> }
  #[derive(Serialize, Deserialize, Clone, Debug)] pub struct HeldPhoto { pub sha256: String, pub kind: String, pub done: bool, pub next_at: i64 }
  #[derive(Serialize, Deserialize, Clone, Debug)] pub struct Item { pub batch_id: String, pub body: Value, pub by: Option<(String, String)>,
      pub shared: bool, pub state: State, pub hold: Option<Hold>, pub fix: Option<Fix>, pub photos: Vec<HeldPhoto>, pub answer: Option<Value>,
      pub created_at: i64, pub received_at: Option<i64>, pub photos_asked_at: Option<i64>,
      pub rev: u64,                 // 펌프 밖에서 고칠 때마다 +1. 펌프는 보낼 때의 rev가 그대로일 때만 답을 적어요
      pub draft: Option<Draft> }    // [등록] 때의 초안 사본(사진은 photos/<sha>.jpg를 가리켜요). [초안으로 되돌리기]가 써요
  impl AppCore {
      pub fn check(&self) -> Result<Value, Shown>;                    // 약속 2-4의 답 그대로
      pub fn register(&self, retyped: &BTreeMap<String, String>) -> Result<Item, Refused>;  // 저장한 뒤 한 번 보내 본 결과
      pub fn item(&self, batch_id: &str) -> Option<Item>; pub fn items(&self) -> Vec<Item>;
      pub fn update_item(&self, batch_id: &str, f: impl FnOnce(&mut Item)) -> io::Result<Option<Item>>; // 잠금 안에서 다시 읽고 rev+1, 파일이 없으면 None
      pub fn send_one(&self, batch_id: &str) -> Sort;                   // Task 7이 펌프에서 써요
      pub fn take_warning(&self) -> Option<String>;                     // 한 번만 띄울 경고
  }
  #[derive(Debug, Serialize)] pub struct Refused { pub code: String, pub message: String, pub numbers: Vec<String> }
  pub const UNITS_MAX: usize = 500;
  ```

정한 값:
- `check`: 본문 `{batch_id, units: [unit_of(…, [])]}`(통신사·사진 칸은 있어도 돼요), 열쇠는 `key_for(Some(batch_id))`. 실패해도 [등록]은 막지 않아요(UI가 "서버에 못 닿아 검사 못 했어요").
- `register`가 거절하는 것(서버에 보내지 않아요. `Refused.code` / 글):
  - `too_many` / `한 묶음은 500대까지예요. 나눠서 등록해 주세요` · `empty` / `찍은 폰이 없어요`
  - `manual_retype` / `손으로 넣은 번호를 한 번 더 넣어 주세요`(`retyped[번호]`를 `normalize_number`한 값이 번호와 다른 `manual`·`corrected` 폰들) · `manual_photo` / `손으로 넣은 번호는 라벨 사진이 있어야 해요`
  - `declared_count` / `몇 대 왔는지 넣어 주세요`(`null`이거나 9999 넘음) · `count_reason` / `찍은 대수와 넣은 대수가 달라요. 사유를 넣어 주세요` · `supplier` / `거래처를 골라 주세요`(id와 이름 둘 다 없음)
  - `place` / `위치를 골라 주세요`(`place_id`가 없는데: `office`이거나, 둔 `work`가 `unmapped`이거나, `working == Some(true)`인데 `place_id`가 없음. 출근 전·근무 모름이면 막지 않아요(서버가 `not_working` 등으로 답해요). staff가 `place_id`를 골랐는데 `place_reason`이 없으면 `place_reason` / `매장이 다른 사유를 넣어 주세요`)
  - `no_person` / `이름·비밀번호를 넣어 주세요`(사람 있는 열쇠도 그 묶음의 batch 열쇠도 없음) · `register_window` / `입고를 시작한 지 2시간이 지났어요. 이름·비밀번호를 다시 넣어 주세요`(batch 열쇠의 `register_until_at`이 폰 시각 + 차이보다 앞)
- 본문: 약속 2-5 그대로. 거래처는 `supplier_id`가 있으면 그것만 보내고 `supplier_name`은 `null`(둘 다 있으면 고른 것이 이겨요). 글 칸은 `clean_text`(송장 40, 사유·비고 200, 거래처 이름 60), `registered_at` = 폰 시각, `clock_offset_ms` = `local.clock_offset_ms` 또는 0, `seen_place_id` = 오늘(`kst_date`)의 `work_day`의 `place_id`, `receipt: null`. 사진: 폰마다 `photo`가 `photo_kind`이고 `put_photo`가 `Some(sha)`면 `[{sha256, kind}]`.
- `register`는 펌프와 같은 잠금을 잡아요(동시에 두 번 눌러도 하나씩, 두 번째는 초안이 없어 `empty`). 저장 차례: 사진 사본 → `outbox/<batch_id>.json`(`Sending`, `rev 0`, `by` = 사람 있는 `me`의 (`name`, `gen`), `shared` = `me.device.shared`, `draft` = 초안 사본에서 폰마다 `photo`를 `photo_path(sha)`로 바꾼 것. 사본이 안 된 사진은 `None`) → `draft.json` 지우기 → `send_one`. 같은 `batch_id`의 묶음이 이미 있으면 새로 쓰지 않고(`update_if`) 그것을 보내요.
- 묶음이 `Sending`으로 남았고(서버에 못 닿음), 그날 마지막 `work_day`가 오늘이고 `working == Some(false)`이면 `local.warned_day`가 오늘이 아닐 때 한 번만 `take_warning()`이 `출근을 찍었는지 확인해 주세요`를 줘요.
- 공용 폰 묶음의 `by`는 `local.batch_me[batch_id]`의 (`name`, `gen`), `register_until_at`도 그 `me`의 것이에요.
- `send_one`: 묶음을 읽어 `rev`를 기억 → 열쇠(공용 폰은 그 묶음의 batch 열쇠, 아니면 기기 열쇠) → `POST /api/v1/batches`(잠금 없이) → `observe` → `sort_batch` → `update_if`로 **파일이 아직 있고 `rev`가 그대로일 때만** 답을 적어요(아니면 답을 버려요. 서버는 같은 `batch_id`에 같은 답을 주니 다음 펌프가 다시 받아요). `Received`면 `answer` = 답, `received_at` = 폰 시각, `photos`를 `missing_photos`로 표시. 나머지 처리는 Task 7.

- [ ] **Step 1: 시험 쓰기**(`tests/t06_register.rs`, 진짜 서버. '스텁'이라고 적은 것만 스텁)
  - `register_sends_and_keeps_receipt`: 김시험 출근·로그인 → 초안(`시험거래처`, 갤럭시 2대 SKT) → `check()`의 `counts.new == 2` → `register` → `Received`, `answer.receipt.sig`가 64자, `answer.registered_label == "다산 김시험"`, `draft()`가 `None`.
  - `check_and_register_share_the_uuid`(스텁): 스텁이 본 `check` 본문과 `batches` 본문의 `batch_id`가 초안의 것과 같아요.
  - `double_tap_and_lost_answer_make_one_batch`(Review Focus 4): 두 스레드가 같은 초안으로 `register`를 동시에 → 하나는 `Ok`, 다른 하나는 `Err(code "empty")` · `items()`가 하나 · 시험이 `Api`로 직접 부른 `GET /api/v1/batches/recent`(김시험 열쇠)에 그 묶음이 한 줄 · 답을 못 받은 것처럼 같은 묶음을 `send_one`으로 두 번 더 → 둘 다 `Received`이고 `receipt.sig`가 처음과 같고 최근 입고는 여전히 한 줄.
  - `odd_scanner_values_are_accepted_by_the_server`(Review Focus 3): 폰 넷 — `galaxy_raw("0000011") + "\u{1d}"`·`"\t" + apple_raw("TESTSN0011") + " \r\n"`(`read` 자동, `format` `CODE_128`)·라벨 `model` `"갤럭시\nA17"`·`colour` 70자·`gtin` `"880000000001"`·비고 `"첫 줄\n둘째 줄"`·송장 45자 → `register` → `Received`(400 없음).
  - `refusals_before_sending`: 501대 → `too_many` · `declared_count: None` → `declared_count` · `10000` → `declared_count` · 손입력 `TESTSN0002` + `retyped` 없음 → `manual_retype`(`numbers == ["TESTSN0002"]`) · 맞게 쳤지만 사진 없음 → `manual_photo` · 넣은 대수 3·찍은 2·사유 없음 → `count_reason` · 박시험(개통실) 위치 없음 → `place` · 이때 스텁이 본 요청 0.
  - `offline_register_is_kept`: 진짜 서버에서 로그인·`me()` 뒤 앱을 닫힌 주소(`closed_base`)로 다시 열어 `register` → `Ok(item)`이고 `state == Sending`, 파일이 있어요 · 출근 기록이 `working:false`였던 날에는 `take_warning() == Some("출근을 찍었는지 확인해 주세요")`이고 두 번째는 `None`.
  - `supplier_id_wins_over_name`(스텁): `supplier_id: Some(7)`, `supplier_name: Some("시험거래처")` → 스텁이 본 본문 `supplier_id == 7`, `supplier_name == null` · 이름만 → `supplier_id == null`, 이름 그대로.
  - `item_keeps_draft_snapshot`: 라벨 사진이 있는 폰 둘 → `register`(닫힌 주소) → `item.draft`의 `batch_id`·폰·`shown`이 초안과 같고 폰마다 `photo`가 `photos/<sha>.jpg`로 존재 · 원래 사진 파일을 지워도 사본은 남아요.
  - `registrant_and_offset_go_in_the_body`: 폰 시계를 서버보다 3,000ms 늦게(앞 `me`로 차이 적기) → 저장된 `item.body`의 `clock_offset_ms == 3000`, `seen_place_id` = 창동의 `place_id`, `registered_at` = 그때 폰 시각.
- [ ] **Step 2: 실패 확인** — `cargo test -p goodphone-client --locked --test t06_register` → 컴파일 실패.
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test -p goodphone-client --locked` → PASS.
- [ ] **Step 5: 커밋** — `git add inventory/app/client` → `feat(app): 미리 검사와 [등록]→보내기 대기(사진 사본·초안 사본·막는 것)`

### Task 7: 보내기 펌프 · 고칠 것 있음 · 등록한 사람의 열쇠 · 영수증 14일

**Files:**
- Modify: `inventory/app/client/src/outbox.rs`, `inventory/app/client/src/session.rs`(로그인 뒤 펌프 깨우기)
- Test: `inventory/app/client/tests/t07_outbox.rs`

**Interfaces:**
- Consumes: Task 6 `Item`·`send_one`·`update_item`·`State`·`Hold`·`Fix`, Task 5 `Draft`, Task 4 `app_opened`·`login`, Task 2 `special`.
- Produces:
  ```rust
  impl AppCore {
      pub fn pump(&self) -> Pump;                     // 펌프 잠금을 못 잡으면 바로 Pump::default()
      pub fn fix(&self, batch_id: &str, action: FixAction) -> Result<(), Shown>;   // 펌프 잠금을 기다려 잡아요
      pub fn outbox_view(&self) -> Vec<Value>;        // 화면용: batch_id, state, hold, fix, actions[], 대수, 거래처, registered_at
  }
  #[derive(Default, Debug, Serialize)] pub struct Pump { pub sent: u32, pub received: u32, pub needs_fix: u32, pub left: u32 }
  #[derive(Deserialize, Debug)] pub enum FixAction { Resend, ChoosePlace { place_id: i64, reason: String }, DropBlocked { count_reason: Option<String> },
      AsMe, BackToDraft, Discard { confirms: u8 } }
  pub const RECEIPT_KEEP_MS: i64 = 14 * 86_400_000;
  ```

정한 값:
- 펌프 차례(한 번에): `update_needed == Some(APP_VERSION)`이면 아무것도 안 보내요 → `Sending`이고 `hold == None`인 묶음을 `created_at` 순으로 `send_one`(사진·판 번호는 Task 8·9가 같은 펌프에 더해요) → 14일 지난 `Received` 지우기.
- **등록한 사람의 열쇠로만**: 공용이 아닌 묶음은 지금 `local.me.person`의 (`name`, `gen`)이 `by`와 다르면 보내지 않고 `NeedsFix`, `fix.code = "owner_changed"`, 글 `○○ 님이 [등록]한 입고예요. 실물을 보고 내 이름으로 [등록]하거나 버려 주세요`. 공용 폰 묶음은 그 묶음의 batch 열쇠로만 보내고, 없으면 `hold = BatchLogin`.
- 답 다루기: `Received` → 위 · `Sending` → 그대로(다음 펌프) · 코드별 — `app_too_old` → `local.update_needed`, 묶음은 그대로 · `unauthorized`·`need_person` → `hold = Login`(공용 폰 묶음은 `BatchLogin`) · 그 밖의 4xx → `NeedsFix` + `fix`(`code`·`message`·`units`·`field`·`store`).
- 펌프가 묶음을 고칠 때는 `send_one`처럼 보낼 때의 `rev`가 그대로이고 파일이 있을 때만 적어요. 펌프 밖에서 묶음을 고치는 것(`fix`, 로그인 뒤 `hold` 풀기, Task 8·9)은 모두 `update_item`(`rev + 1`)이에요.
- 로그인이 되면(`login`·`login_wait`의 `ok`) 그 열쇠로 풀리는 `hold`를 지워요(기기 열쇠 → `Login`, 그 `batch_id`의 열쇠 → `BatchLogin`).
- `actions`(화면에 보일 단추): `not_working` → `resend` · `place_unmapped` 또는 `field == "place_id"`인 400 → `choose_place`(약속 5-4의 되살린 DB가 모르는 위치) · `batch_blocked`·`bad_number`·`bad_carrier` → `drop_blocked` · `owner_changed` → `as_me` · 모두에 `back_to_draft`·`discard`. 목록에 없는 행동을 부르면 `Shown{code:"bad_request", message:"이 입고에는 그 단추가 없어요"}`.
- `fix`(펌프 잠금, 고치기는 `update_item`): `Resend` → `Sending` · `ChoosePlace` → 본문 `place_id`·`place_reason`(사유 `clean_text` 200, 비면 거절) → `Sending` · `DropBlocked` → `fix.units`에 든 (브랜드, 번호)를 본문에서 빼고(`bad_carrier`면 그 폰의 `carrier`를 `unknown`으로). 남는 폰이 없으면 바꾸지 않고 `Shown{code:"all_blocked", message:"막힌 번호를 빼면 남는 폰이 없어요. 이 입고는 [버리기] 해 주세요"}`. 남은 대수가 `declared_count`와 다르면 `count_reason` 꼭 → `Sending` · `AsMe` → `by` = 지금 사람 → `Sending`(본문 그대로, 서버가 열쇠로 사람을 정해요) · `BackToDraft` → 다른 초안이 있으면 거절(`만들던 입고를 먼저 [등록]하거나 버려 주세요`), 없으면 `item.draft` 사본을 그대로 `draft.json`으로(같은 `batch_id`·폰·`shown`·통신사, 사진은 `photos/<sha>.jpg`. 사본이 없는 예전 묶음만 본문으로 만들어요) 쓰고 묶음 파일을 지워요 · `Discard{confirms}` → 2일 때만 지워요. 모두 바꾼 뒤 `send_one`을 한 번 불러요(`Discard`·`BackToDraft` 빼고).

- [ ] **Step 1: 시험 쓰기**(`tests/t07_outbox.rs`)
  - `portal_and_foreign_answers_keep_batch_sending`(Review Focus 2): 스텁이 차례로 200 HTML(와이파이 로그인)·403 클라우드플레어 HTML·다른 `batch_id`의 200 JSON·302 → 펌프 네 번 모두 `state == Sending`, `fix == None`, 파일 그대로 → 진짜 서버로 주소를 바꾸고 펌프 → `Received`.
  - `blocked_batch_is_fixed_and_resent_with_same_uuid`: 서버에 `0000021`이 든 묶음을 먼저 등록 → 같은 번호 + `0000022` 묶음 → `NeedsFix`, `fix.code == "batch_blocked"`, `fix.units`에 `0000021` → `DropBlocked{count_reason: Some("다른 매장 박스")}` → `Received`이고 `batch_id`가 처음 것.
  - `not_working_then_resend`: 출근 없이 등록 → `NeedsFix`(`not_working`, 서버 글 `출근부터 찍어 주세요`) → `door clock_in` → `Resend` → `Received`.
  - `unmapped_store_choose_place`: `door person 짝없음 9753 없는매장` → 로그인(출근 전이라 앱이 위치를 막지 않아요) → `door clock_in 짝없음 2026-12-04 없는매장` → `me()`를 부르지 않고 등록(위치 없이) → `NeedsFix`(`place_unmapped`, `fix.store == Some("없는매장")`) → `ChoosePlace{창동, "옮겨 감"}` → `Received`이고 답의 `flags`에 `place_changed`.
  - `only_the_registrant_key_sends`: 김시험 로그인 → 앱을 닫힌 주소로 다시 열어 등록(`Sending`) → 진짜 주소로 다시 열기 → 서버에서 그 기기 `device release <id>` → `door clock_in 이시험 2026-12-04 창동` → 이시험이 같은 폰에 로그인(해제된 폰이라 바로 그 사람 폰) → 펌프 → `NeedsFix`(`owner_changed`)이고 `calls("POST")`가 늘지 않아요 → `AsMe` → `Received`, `answer.registered_label == "창동 이시험"`.
  - `too_old_keeps_everything`: 스텁 403 `app_too_old` → `local.update_needed == Some("0.1.0")`, 묶음 `Sending` 그대로, 다음 펌프의 요청 0.
  - `too_old_clears_when_server_lowers_min`: 위 상태에서 스텁 `hello`가 `min_app_version: "0.1.0"` → `app_opened()` → `update_needed == None` → 펌프 → `Received` · 다시 `app_too_old` → 세는 2xx(`me` 200 JSON + 두 머리글) 하나 → `None`.
  - `all_blocked_cannot_be_dropped`: 막힌 번호만 든 묶음 → `NeedsFix(batch_blocked)` → `DropBlocked` → `Err(code "all_blocked")`, 본문·`fix` 그대로.
  - `back_to_draft_restores_snapshot`: 라벨 사진 있는 폰 둘(`shown` 하나 고침, 통신사 `KT`) → 등록 → `NeedsFix(batch_blocked)` → `BackToDraft` → `draft()`의 `batch_id`·폰·`shown`·`carrier`가 그대로, `photo`가 `photos/<sha>.jpg`로 있음, 묶음 파일 없음 → 막힌 폰 빼고 `register` → `Received`, 같은 `batch_id`.
  - `place_400_offers_choose_place`(스텁): 400 `bad_request`, `field: "place_id"` → `outbox_view`의 `actions`에 `choose_place` · `ChoosePlace{3, "되살린 서버"}` → 스텁이 본 둘째 본문에 `place_id: 3`, `place_reason` · `batch_blocked` 묶음에 `ChoosePlace` → `Err`.
  - `shared_phone_uses_the_batch_key`(검토 9): `door clock_in 이시험 2026-12-04 창동` · 김시험 로그인 → 서버 `device share <id>` → `me()`의 `person == None` → `draft_new` → `login("이시험", pin, Some(batch_id))` → `keys.batch[batch_id]`가 생기고 `keys.device`는 그대로 → 등록 → `Received`, `registered_label == "창동 이시험"` · 둘째 묶음 `b2`로 로그인 → 서버 `clock add 90000000`(25시간, batch 열쇠가 끝나요) → `b2` 등록 → 401 → `hold == Some(BatchLogin)`, `keys.batch[b2]` 없음, 기기 열쇠 그대로 → 같은 `b2`로 다시 로그인 → `hold == None` → 펌프 → `Received`.
  - `concurrent_writers_lose_nothing`(검토 1): 스텁 로그인 뒤 스텁이 모든 요청에 20ms 뒤 503 JSON · `local`에 `device_model`·`lists`를 써 두고 → 세 스레드가 50번씩 `pump()`·`me()`·`app_opened()` → 그동안 본 스레드가 초안 20개를 차례로 `register`하고 홀수 번째를 `Discard{2}` → 끝나면 버린 10개는 없고 남긴 10개는 `Sending`, `local.device_model`·`lists`가 그대로, `*.tmp` 없음, 모든 `*.json`이 읽혀요.
  - `unauthorized_holds_until_login`: 기기 열쇠 401 → `hold == Some(Login)`, 펌프가 보내지 않음 → `login` → `hold == None` → 펌프 → `Received`.
  - `receipt_kept_14_days_with_signature`: `Received` 뒤 폰 시계 + 14일 − 1ms → 펌프 → 파일 있고 `answer.receipt.sig` 그대로 · + 1ms → 없음.
  - `discard_needs_two_confirms`: `Discard{confirms:1}` → 그대로 · `2` → 파일 없음 · `BackToDraft`는 다른 초안이 있으면 `Err`.
  - `pump_drops_answer_if_item_changed`: 스텁이 답을 300ms 늦게 · 펌프를 스레드로 → 그사이 `fix(Discard{2})`가 펌프 잠금을 기다렸다가 지워요 → 끝나면 파일이 없어요(답이 되살리지 않음) · 같은 방식으로 `update_item`이 `rev`를 올리면 그 답은 적히지 않고 다음 펌프가 받아요.
- [ ] **Step 2: 실패 확인** — `cargo test -p goodphone-client --locked --test t07_outbox` → FAIL(`pump` 없음).
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test -p goodphone-client --locked` → PASS.
- [ ] **Step 5: 커밋** — `git add inventory/app/client` → `feat(app): 보내기 펌프(rev 확인)·고칠 것 있음·초안으로 되돌리기·공용 폰·영수증 14일`

### Task 8: 사진 올리기 · 목록 다시 묻기 · 7일 정리

**Files:**
- Create: `inventory/app/client/src/photos.rs`
- Modify: `inventory/app/client/src/outbox.rs`(펌프에 사진 걸음), `inventory/app/client/src/session.rs`(`app_opened`에 목록 다시 묻기), `inventory/app/client/src/lib.rs`
- Test: `inventory/app/client/tests/t08_photos.rs`

**Interfaces:**
- Consumes: Task 4 `app_opened`, Task 6 `Item.photos`·`HeldPhoto`·`update_item`, Task 3 `photo_path`·`drop_photo`, Task 2 `put_jpeg`·`sort_photo`.
- Produces: `pub const PHOTO_KEEP_MS: i64 = 7 * 86_400_000; pub const PHOTO_ASK_MS: i64 = 3_600_000; pub const LATER_DEFAULT_S: i64 = 600;` · `impl AppCore { pub fn photos_step(&self, batch_id: &str); fn ask_photo_list(&self, batch_id: &str) }`(사진 상태는 `update_item`으로 적어요. Task 9가 404의 다시 보낼 일을 걸어요: `fn on_photos_404(&self, batch_id: &str, epoch: Option<&str>)`).

정한 값:
- `Received`가 된 묶음: `missing_photos`에 든 sha의 `HeldPhoto`만 `done = false`, 나머지는 `done = true`. 펌프마다 `done == false && next_at <= 지금`인 사진을 **기기 열쇠로**(공용 폰도) `PUT /api/v1/photos/{sha}`(사진 시간 제한) → `stored:true` → `done` · 409 `photo_not_wanted` → 그 사진 `done`, 이번 펌프에서 목록을 다시 물어요 · 400 `photo_bad`·413 `too_large` → `done`(다시 안 보내요) · 503 → `next_at = 지금 + retry_after_s(없으면 600)초` · 연결 실패·그 밖 → 다음 펌프. **사진 실패는 묶음 상태를 바꾸지 않아요.**
- 목록 다시 묻기(`GET /api/v1/batches/{id}/photos`): 앱을 열 때(Task 4의 `app_opened`가 `me` 다음에 불러요) `received_at`이 7일 안이고 사진 파일이 남은 묶음마다, `photos_asked_at`이 1시간 넘게 지났을 때만. 답의 `send` → `done = false`, `next_at = 지금` · `later` → `next_at = 지금 + retry_after_s` · `skip` → 파일 지우고 `done`. `state != "pending"`이고 `send`·`later`가 없으면 그 묶음의 사진 파일을 모두 지워요. 404면 `on_photos_404`.
- `received_at` + 7일이 지나면 그 묶음의 사진 파일을 지워요(영수증은 14일까지). 다른 묶음(그 `draft` 사본 포함)이나 `draft.json`이 아직 가리키는 sha는 남겨요. 지운 뒤 [초안으로 되돌리기]에서 없는 사진 파일은 `photo = None`이 돼요.

- [ ] **Step 1: 시험 쓰기**(`tests/t08_photos.rs`)
  - `missing_photos_are_put_once`(진짜 서버): 사진 둘(`label-a.jpg`·`marked-b.jpg`, 서로 다른 바이트)이 든 묶음 등록 → 펌프 → `calls("PUT") == 2`, 서버 사진 목록의 두 줄이 `skip`(이미 있음) · 같은 사진 파일을 쓰는 둘째 묶음 → 그 답의 `missing_photos`가 비고, 펌프 뒤에도 `calls("PUT") == 2`.
  - `photo_failures_never_touch_the_batch`(스텁): `PUT`에 400 `photo_bad` → 그 사진 `done`, 묶음 `Received` · 413 → 같음 · 503 `retry_after_s: 120` → `next_at == 지금 + 120_000` · 503에 `retry_after_s` 없음 → + 600,000 · 409 `photo_not_wanted` → 이어서 목록 `GET`을 한 번 불러요.
  - `list_asked_hourly_on_open`(스텁): `app_opened` 두 번(59분 차이) → 목록 `GET` 한 번 · 61분 뒤 → 두 번째.
  - `photos_dropped_when_done_or_after_7_days`: 목록이 `{"state":"confirmed","photos":[{"sha256":…,"action":"skip"}]}` → 파일 없음 · 다른 묶음은 폰 시계 + 7일 + 1ms 뒤 펌프 → 사진 파일 없음, 묶음 파일(영수증)은 있음 · 같은 사진을 `draft.json`이 가리키면 남아요.
  - `disk_low_from_real_server`: `disk 1000` → 등록·펌프 → 묶음은 `Received`, 사진 `next_at` = 폰 시각 + 서버가 준 `retry_after_s` → `disk 100000000000` + 폰 시계를 그만큼 옮기고 펌프 → `done`.
- [ ] **Step 2: 실패 확인** — `cargo test -p goodphone-client --locked --test t08_photos` → FAIL.
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test -p goodphone-client --locked` → PASS.
- [ ] **Step 5: 커밋** — `git add inventory/app/client` → `feat(app): 사진 올리기(보내기·나중에·안 보내도 됨)와 7일 정리`

### Task 9: 판 번호 · 영수증 다시 보내기 · 되살리기 연습(폰 쪽)

**Files:**
- Create: `inventory/app/client/src/epoch.rs`
- Modify: `inventory/app/client/src/session.rs`(`observe`), `inventory/app/client/src/outbox.rs`(펌프에 일 걸음), `inventory/app/client/src/photos.rs`(`on_photos_404`), `inventory/app/client/src/lib.rs`
- Test: `inventory/app/client/tests/t09_epoch.rs`

**Interfaces:**
- Consumes: Task 4 `observe`, Task 7 펌프·`Fix`, Task 8 `on_photos_404`.
- Produces:
  ```rust
  #[derive(Serialize, Deserialize, Default, Debug, Clone)] pub struct Jobs { pub open: Vec<(String, Vec<String>)> }  // (판 번호, 남은 batch_id들)
  impl AppCore { pub fn jobs(&self) -> Jobs; pub fn resent(&self) -> (u32, Option<i64>) }   // [설정]의 한 줄
  ```

정한 값:
- `observe(a, hello)`: `a.counts(hello)`이고 `epoch`가 `seen_epochs`에도 `jobs.open`에도 없으면 → 그때 남은 `Received` 묶음(14일 안)의 `batch_id`로 `(epoch, ids)`를 `jobs.json`에 적어요. 목록이 비면 바로 `seen_epochs`에 넣어요.
- 펌프에서 `jobs.open`의 일마다(기기 열쇠, 없으면 그 묶음의 batch 열쇠, 둘 다 없으면 로그인 뒤): 본문 = 묶음의 `body` 그대로 + `"receipt": answer.receipt` → `POST /api/v1/batches` → `sort_batch` → `Received`: 그 일 끝, `answer` 바꿈, `local.resent = (+1, 지금)` · `Sending`: 남겨요 · 401·403 `need_person`: 남기고 멈춰요(로그인 뒤) · `app_too_old`: 남기고 `update_needed` · 그 밖 `NeedsFix`: 그 일 끝, 묶음을 `NeedsFix`로 되돌려요(`update_item`으로 `fix` 적기. 영수증의 `received_at`은 지워요). `jobs.json` 고치기는 `Store::update`예요. 일이 빈 판 번호는 그제야 `seen_epochs`에 넣어요. 끊겨도 `jobs.json`에서 이어서 해요.
- `on_photos_404(batch_id, epoch)`: 그 답의 판 번호로 `(epoch, [batch_id])`를 더해요(이미 있으면 그대로). 그 판 번호가 이미 `seen_epochs`에 있어도 일은 만들어요.

- [ ] **Step 1: 시험 쓰기**(`tests/t09_epoch.rs`)
  - `first_seen_epoch_resends_once_even_when_alternating`(스텁): 판 번호 A로 묶음 둘을 받음 → B가 든 `me` 답 → 일 둘 → 펌프 → `batches`에 `receipt`가 든 요청 둘(본문의 다른 칸은 처음 본문과 바이트까지 같아요) → 다음 답들이 A, B, A, B → 더 보내지 않아요, `seen_epochs == [A, B]`.
  - `hello_and_503_do_not_count`: `hello` 답의 새 판 번호, 503 `not_active` 답의 새 판 번호 → 일 없음, 시계 차이도 그대로.
  - `epoch_seen_only_after_jobs_finish`: 첫 다시 보내기가 연결 실패 → `seen_epochs`에 B 없음, 앱을 다시 열어도 `jobs.json`에 일이 남아요 → 다음 펌프에서 끝 → B 들어감.
  - `resend_needs_fix_returns_to_outbox`: 다시 보내기 답이 409 `batch_blocked` → 일 끝, 묶음 `NeedsFix`(`batch_blocked`), 다음 판 번호가 와도 이 묶음은 일에 안 들어가요(영수증이 아니니까요).
  - `restore_drill_from_the_phone`(진짜 서버, 지시의 1단계 끝 확인): ① `Kit::start(&["--data-dir", D])`, 김시험 출근·로그인, 묶음 X 등록·`Received` → `quit` ② D를 D0로 통째로 베껴요(백업) ③ `--data-dir D --no-world`로 다시 띄우고 `door person 김시험 0420 다산` + 출근 → 묶음 Y 등록·`Received` → `quit` ④ `--data-dir D0 --no-world`(되살린 PC)로 띄우고 `door person 김시험 0420 다산` → `door mode not_active` → `hello`(`OK not_active`) → `door mode normal` → `hello`(`OK ok`) → 같은 앱 폴더를 그 서버 주소로 다시 열고(`kit_app`) **`app_opened()`와 `pump()`만** 불러요(`me()`를 따로 부르지 않아요: 앱을 켜는 것만으로 판 번호를 봐야 해요) → `jobs().open`이 비고, `resent().0 == 2`, 되살린 서버의 앱 `lookup?n=<Y의 번호>` 첫 기록이 `batch_registered`이고 `actor == "다산 김시험 · 창동"`, `at`이 Y의 처음 `registered_at`과 같아요(그 사이 출근 기록이 없어도요).
- [ ] **Step 2: 실패 확인** — `cargo test -p goodphone-client --locked --test t09_epoch` → FAIL.
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test -p goodphone-client --locked` → PASS.
- [ ] **Step 5: 커밋** — `git add inventory/app/client` → `feat(app): 처음 보는 판 번호에 영수증 다시 보내기(되살리기 연습 시험)`

### Task 10: 번호 찾기 · 최근 입고 · 카톡 머리글 · 주소 바꾸기 · 첫 화면 상태 · 끝에서 끝

**Files:**
- Create: `inventory/app/client/src/extra.rs`
- Modify: `inventory/app/client/src/lib.rs`
- Test: `inventory/app/client/tests/t10_more.rs`

**Interfaces:**
- Consumes: Task 4~9 전부(`hello_ok`는 Task 4).
- Produces:
  ```rust
  impl AppCore {
      pub fn lookup(&self, inputs: &[String]) -> Vec<Result<Value, Shown>>;  // 넣은 차례, 같은 번호는 한 번
      pub fn recent(&self) -> Result<Value, Shown>;
      pub fn kakao(&self, batch_id: &str) -> Option<String>;
      pub fn set_address(&self, input: &str) -> Result<String, Shown>;   // 규칙 → set_address_to
      #[doc(hidden)] pub fn set_address_to(&self, url: &str) -> Result<String, Shown>;  // hello 확인 → 저장(규칙 없음, 시험용)
      pub fn status(&self) -> Value;
  }
  pub fn kakao_header(answer: &Value, body: &Value, lists: &Value) -> String;
  ```

정한 값:
- `lookup`: 글마다 `normalize_number`, 빈 것은 빼고 같은 것은 한 번, 기기 열쇠로 `GET /api/v1/lookup?n=…`(번호는 퍼센트 인코딩).
- `recent`: 사람 있는 기기 열쇠(공용 폰은 마지막 묶음 열쇠)로 `GET /api/v1/batches/recent`.
- `kakao`의 폰 이름: 본문 `units[].app_model`(= 화면에 보인 이름, Task 5)의 세 칸을 빈칸으로 이어 `Listed.name`에 넣어요(0단계 `nameText`와 같은 모양, 비면 `None`). `Listed.source`·`original`·`code`·`doubt`도 본문에서.
- `kakao_header`: 첫 줄 `[입고] {place.name} · {registered_label} · {kst_md_hm(registered_at)}`, 둘째 줄 `{거래처} · {받은 방식}({송장}) · {n}대({통신사 n · …})`. 거래처 = 목록의 이름 또는 `supplier_name`, 받은 방식 = 택배·퀵·직접·기타, 송장이 없으면 괄호 없이, 통신사는 `lists.carriers` 차례 뒤에 `모름`(`unknown`), 0대는 빼요. `kakao`는 머리글 + 빈 줄 + `goodphone_core::share_text(&listed, &goodphone_core::analyze_live(&[]))`(`listed`는 그 묶음 폰들로 만든 core의 `Listed`).
- `set_address`: `address_ok(input, build_domain())` 아니면 `Shown{code:"bad_address", message:"우리 재고 서버 주소가 아니에요(https://inv….<도메인>만 돼요)"}` → 새 `Api`로 `GET /api/v1/hello` → `hello_ok`가 아니면 `Shown{code:"no_hello", message:"그 주소에서 재고 서버가 답하지 않아요"}` → `local.base_url` 저장, `RwLock`의 `Arc<Api>`를 새것으로 바꿔요(보내는 중인 요청은 베껴 둔 옛 `Arc`로 끝나요). 열쇠·설치 번호·보내기 대기·영수증은 그대로.
- `status`: `{version, base_url, signed_in, me, work_line, outbox: {sending, needs_fix, held, unreadable}, update_needed, warning, resent: {count, last}}`. `signed_in` = `any_key().is_some()`. `unreadable` = `store.unreadable("outbox")`(모양이 달라 못 읽은 묶음. 화면은 `읽지 못한 입고 n건`, 로그아웃을 막아요, Task 4). `work_line`(설계 4-5, 약속 2-2)은 `local.work_day`의 날짜가 오늘(`kst_date(폰 시각 + 차이)`)일 때만 그 `work`를 써요: `working == Some(false)` → `출근부터 찍어 주세요` · `unmapped`이고 `store`가 있음 → `출퇴근 매장 '{store}'이 재고 위치와 이어지지 않았어요` · `unmapped`이고 `store == None` → `출퇴근 앱에 소속 매장이 없어요. 관리자에게 말해 주세요`(약속 2-1의 `place_unmapped` 글) · `guess` → `근무 매장: {place_name}(출근 위치가 없어 소속으로)` · 그 밖 → `display`. 오늘 것이 없으면 `오늘 근무 위치를 아직 못 받았어요`.

- [ ] **Step 1: 시험 쓰기**(`tests/t10_more.rs`)
  - `end_to_end_login_check_register_photo_lookup`(설계 13장): 진짜 서버에서 김시험 출근 → 로그인 → 초안(갤럭시 `0000031` 라벨 사진 + 아이폰 손입력 `TESTSN0031` 사진·다시 치기) → `check` 2대 `new` → `register` → `Received` → 펌프로 사진 둘 `stored` → 서버 사진 목록이 모두 `skip` → `lookup(&[" testsn-0031 ".into(), "0000031".into(), "0000031".into()])` → 답 둘, 첫 답 `units[0].state == "pending"`, `place_name == "창동"`, 기록 `batch_registered` · `recent()`의 `batches[0].unit_count == 2`.
  - `kakao_header_exact`: 답 `{place:{name:"창동"}, registered_label:"다산 김시험", registered_at: 1796360698800}`, 본문(거래처 `시험거래처`, `parcel`, 송장 `TEST-0001`, SKT 1·`unknown` 1), 목록 → `"[입고] 창동 · 다산 김시험 · 12/4 14:04\n시험거래처 · 택배(TEST-0001) · 2대(SKT 1 · 모름 1)"` · 송장 없음 → 둘째 줄 `시험거래처 · 택배 · 2대(SKT 1 · 모름 1)` · 폰 시간대와 상관없음: `kst_md_hm(0) == "1/1 09:00"`, `kst_date(0) == "1970-01-01"`.
  - `address_change_keeps_everything`: `set_address("http://127.0.0.1:1")` → `bad_address`, `base_url` 그대로 · `set_address_to(스텁, HTML 답)` → `no_hello`, 그대로 · 열쇠와 보내기 대기 하나가 있는 앱에서 `set_address_to(진짜 서버)` → `Ok`, `local.base_url`이 그 주소, 열쇠·묶음·설치 번호 그대로, 다음 `me()`가 그 서버로 가요.
  - `work_line_cases`: 위 여섯 경우의 글이 정확히 같아요(`home_store: null`이면 `display`가 이름만) · `unmapped: true`, `store: null`은 `출퇴근 앱에 소속 매장이 없어요. 관리자에게 말해 주세요` · `work_day`가 어제 날짜면 `working: false`였어도 `오늘 근무 위치를 아직 못 받았어요` · 폰 시계를 KST 자정 너머로 옮기면 같은 `work_day`가 어제 것이 돼요.
  - `kakao_uses_the_shown_name`: 라벨 이름 `갤럭시 A17 블랙 128GB`인 폰의 `shown`을 `갤럭시 A17 고친 이름 / 블랙 / 128GB`로 → 등록 → `kakao()`의 폰 줄에 `갤럭시 A17 고친 이름 블랙 128GB`가 있고 라벨 이름은 없어요.
  - `status_counts_unreadable`: `outbox/z.json`에 `{"state":"Later"}` → `status().outbox.unreadable == 1`.
- [ ] **Step 2: 실패 확인** — `cargo test -p goodphone-client --locked --test t10_more` → FAIL.
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test -p goodphone-client --locked` → PASS(t01~t10).
- [ ] **Step 5: 커밋** — `git add inventory/app/client` → `feat(app): 번호 찾기·최근 입고·카톡 머리글·주소 바꾸기·첫 화면 상태`

### Task 11: 스캐너가 폰마다 `format`·`self_dist`를 줘요

**Files:**
- Modify: `inventory/app/plugins/boxscan/android/src/main/java/PhoneList.kt`(`Phone`에 `format: String? = null`, `addScanned(brand, number, source, raw, format)`), `LiveScanActivity.kt`(1071·1434줄의 `addScanned`에 `r.format`, `resultJson`에 `.put("format", p.format ?: JSONObject.NULL)`), `PhotoImportActivity.kt`(344줄, 473줄 같은 일), `LabelParse.kt`(`LabelText`에 `selfDist: Boolean = false`), `LabelNames.kt`(`putLabel`에 `"self_dist"`), `ScanJson.kt`(119줄 `private fun slim` → `@VisibleForTesting internal fun slim`), `inventory/app/plugins/boxscan/src/models.rs`(`Phone.format: Option<String>`, `Phone.self_dist: Option<bool>`), `inventory/app/client/tests/t05_draft.rs`(`format`·`self_dist`를 빼던 것 지우기)
- Test: `inventory/app/plugins/boxscan/android/src/test/java/{PhoneListTest.kt,LiveScanActivityTest.kt,LabelParseTest.kt,LabelNamesTest.kt}`, `inventory/core/tests/boxscan_models.rs`

**Interfaces:**
- Consumes: 지금 스캐너(`RawRead.format`은 `ScanJson.formatName`의 이름 글).
- Produces: 결과 JSON의 폰마다 `"format"`(`CODE_128`·`CODE_39`·`DATA_MATRIX` 등, 직접 넣기·고침은 `null`)과 `"self_dist"`(자기 라벨의 갤럭시 색 줄에서 `/` 앞(빈칸 빼고)에 `자가유통`이 있으면 참. `/` 없이 `자가유통용`이 색 앞 나눔 글자로 읽힌 줄도 참. 자기 라벨이 없거나 아이폰이면 거짓). 둘 다 `ScanJson.slim()` 뒤에도 남아요(폰 목록을 비우지 않으니까요). `self_dist`는 미리 고르는 데만 써요(설계 6-3: 그 글자는 틀리게 읽혀도 돼요).

- [ ] **Step 1: 시험 쓰기**
  - `PhoneListTest.formatIsKept`: `addScanned("갤럭시","1112223","자동","SMS942EV1112223X","CODE_128")` → `items[0].format == "CODE_128"` · `addManual("4445556")` → 그 폰 `format == null` · `edit(0, "1112224")`(고침) → `format == null`(고친 번호는 원문과 종류가 없어요).
  - `LiveScanActivityTest`(412·419줄 `raw` 단언 옆): 결과 JSON의 폰에 `format`이 `CODE_128`이고, `ScanJson.slim(결과)` 뒤에도 같아요.
  - `LabelParseTest.selfDistFromColourRow`: 갤럭시 줄 `SM-S947NZVAKOD` / `자가유통용 / 코발트 바이올렛` / `(256GB)`(설계 6장 예시 모양, 시험 글) → `selfDist == true` · `자 가 유 통 용/블랙` → 참 · `이통사용 / 블랙` → 거짓 · 아이폰 라벨 → 거짓 · 색 이름은 셋 다 예전과 같아요.
  - `LabelNamesTest.putLabelHasSelfDist`: 자기 라벨이 `selfDist`인 번호 → `putLabel` 뒤 `"self_dist" == true` · 자기 라벨 없음 → `false`.
  - `boxscan_models.rs`: 플러그인 `models.rs`의 `Phone`이 `format`·`self_dist` 칸을 가지고, `{"brand":"갤럭시","number":"1112223","format":"CODE_128","self_dist":true}`를 읽어 두 값이 맞고, 칸이 없는 옛 JSON도 읽혀요(`None`).
- [ ] **Step 2: 실패 확인** — `./gradlew :tauri-plugin-boxscan:testDebugUnitTest --tests 'kr.goodphone.boxscan.PhoneListTest' --tests 'kr.goodphone.boxscan.LabelParseTest'` → FAIL · `cargo test -p goodphone-core --test boxscan_models` → FAIL.
- [ ] **Step 3: 구현** — 위 Files대로. 다른 칸·순서는 그대로예요.
- [ ] **Step 4: 통과 확인** — 스캐너 전체 시험 PASS, `cargo test -p goodphone-core` PASS, `cargo test -p goodphone-client --locked` PASS.
- [ ] **Step 5: 커밋** — `git add inventory/app/plugins/boxscan inventory/core/tests/boxscan_models.rs inventory/app/client/tests/t05_draft.rs` → `feat(scan): 폰마다 바코드 종류(format)와 자가유통 표시(self_dist)`

### Task 12: 타우리 명령 · 1분 고리 · CSP · 앱 백업 끄기

**Files:**
- Create: `inventory/app/src-tauri/src/inv.rs`, `inventory/app/src-tauri/gen/android/app/src/main/res/xml/data_extraction_rules.xml`
- Modify: `inventory/app/src-tauri/Cargo.toml`(`goodphone-client = { path = "../client" }`), `inventory/app/src-tauri/src/lib.rs`(명령 등록·`setup`), `inventory/app/src-tauri/tauri.conf.json`(CSP), `inventory/app/src-tauri/gen/android/app/src/main/AndroidManifest.xml`, `inventory/Cargo.lock`
- Test: `inventory/app/client/tests/t12_files.rs`

**Interfaces:**
- Consumes: `AppCore`의 모든 공개 함수(Task 4~10).
- Produces(화면이 `invoke`로 불러요. 모두 `async`, 실패는 `Shown` 모양 `{code, message, retry_after_s}`):
  `inv_status` · `inv_login{name, pin, batchId}` · `inv_login_wait` · `inv_logout{confirms}` · `inv_me` · `inv_lists` · `inv_draft_get` · `inv_draft_new` · `inv_draft_save{draft}` · `inv_draft_begin_scan{carrier}` · `inv_draft_attach{scan}` · `inv_draft_drop` · `inv_check` · `inv_register{retyped}` · `inv_take_warning` · `inv_outbox` · `inv_fix{batchId, action}` · `inv_kakao{batchId}` · `inv_lookup{inputs}` · `inv_recent` · `inv_set_address{input}` · `inv_pump` · `inv_app_opened`. 이벤트 `inv://changed`(펌프가 무엇이든 바꾸면, 값은 `inv_status`와 같아요).

정한 값:
- `AppCore`는 `setup`에서 `app.path().app_data_dir()?.join("inv")`로 한 번 열어 `app.manage(Arc<AppCore>)`. 명령은 `tauri::async_runtime::spawn_blocking`으로 불러요(화면을 멈추지 않게). 명령의 답은 `serde_json::Value`(클라이언트 타입에 `Serialize`가 없으면 그 타입에 derive를 더해요. 열쇠·대기표가 든 타입은 화면으로 보내지 않아요).
- 고리: `setup`에서 `async_runtime::spawn` — 켜자마자 `app_opened()` + `pump()`, 그 뒤 60초마다 `pump()`. 화면은 `visibilitychange`로 돌아올 때 `inv_app_opened`·`inv_pump`를 불러요.
- `AndroidManifest.xml`의 `<application>`에 `android:allowBackup="false"`, `android:fullBackupContent="false"`, `android:dataExtractionRules="@xml/data_extraction_rules"`. 규칙 파일(정확히):
  ```xml
  <?xml version="1.0" encoding="utf-8"?>
  <data-extraction-rules>
    <cloud-backup>
      <exclude domain="root" path="." /><exclude domain="file" path="." /><exclude domain="database" path="." />
      <exclude domain="sharedpref" path="." /><exclude domain="external" path="." />
    </cloud-backup>
    <device-transfer>
      <exclude domain="root" path="." /><exclude domain="file" path="." /><exclude domain="database" path="." />
      <exclude domain="sharedpref" path="." /><exclude domain="external" path="." />
    </device-transfer>
  </data-extraction-rules>
  ```

- [ ] **Step 1: 시험 쓰기**(`tests/t12_files.rs`, 파일 글만 봐요)
  - `csp_is_strict`: `tauri.conf.json`의 `app.security.csp`가 Global Constraints의 글과 정확히 같고 `'unsafe-inline'`·`'unsafe-eval'`·`http:`(`http://ipc.localhost` 빼고)·`https:`가 없어요.
  - `backup_is_off`: 매니페스트의 `<application`에 세 속성이 있고, 규칙 파일의 `cloud-backup`·`device-transfer`가 각각 다섯 도메인을 빼요.
  - `every_inv_command_is_registered`: `src-tauri/src/lib.rs`의 `generate_handler![`에 위 23개 이름이 모두 있어요.
  - `every_inv_command_is_async_and_off_the_ui_thread`(검토 12): `inv.rs`를 `#[tauri::command]`로 잘라 조각마다 바로 다음 함수 머리가 `pub async fn inv_`로 시작하고, 그 함수 몸(다음 `#[tauri::command]` 또는 파일 끝까지)에 `spawn_blocking`이 있어요 · 조각 수가 23 · `inv.rs`에 `#[tauri::command]` 없는 `pub fn inv_`·`pub async fn inv_`가 없어요.
- [ ] **Step 2: 실패 확인** — `cargo test -p goodphone-client --locked --test t12_files` → FAIL.
- [ ] **Step 3: 구현** — 위대로. 0단계 명령(`analyze`…`save_report`)은 그대로 둬요.
- [ ] **Step 4: 통과 확인** — `cargo test -p goodphone-client --locked` → PASS. 안드로이드로 컴파일: `GOODPHONE_INV_URL=https://inv.example.com bash inventory/scripts/build-apk.sh --arm64`(백그라운드, 로그를 스크래치 폴더에) → 끝에 `dist/goodphone-scan-test-0.1.0-64bit.apk` · `$ANDROID_HOME/build-tools/35.0.0/aapt dump xmltree <apk> AndroidManifest.xml | grep -E 'allowBackup|dataExtractionRules|fullBackupContent'` → 세 줄(`allowBackup` 값 `0x0`) · `aapt dump badging <apk> | head -1` → `versionCode='1000' versionName='0.1.0'`. (이 APK는 시험 주소라 사장님께 드리지 않아요.)
- [ ] **Step 5: 커밋** — `git add inventory/app/src-tauri/Cargo.toml inventory/app/src-tauri/src inventory/app/src-tauri/tauri.conf.json inventory/app/src-tauri/gen/android/app/src/main/AndroidManifest.xml inventory/app/src-tauri/gen/android/app/src/main/res/xml/data_extraction_rules.xml inventory/Cargo.lock inventory/app/client/tests/t12_files.rs` → `feat(app): 타우리 명령·1분 보내기·CSP·앱 백업 끄기`

### Task 13: 화면 — 로그인 · 첫 화면 · 입고 1~3 · 보내기 대기 · 번호 찾기 · 최근 입고 · 설정

**Files:**
- Create: `inventory/app/ui/inv/{main.js,api.js,dom.js,login.js,home.js,intake.js,outbox.js,lookup.js,settings.js}`, `inventory/app/ui-test/{static.test.mjs,fake-tauri.js,ui.e2e.cjs}`
- Modify: `inventory/app/ui/index.html`(새 `<section>`들, `<script type="module" src="inv/main.js">`), `inventory/app/ui/style.css`, `inventory/app/ui/app.js`(끝의 `recover()`·`ensureBook()` 자동 실행을 `window.gp0 = { start, recover, showHome, nameOf, renderPhones, ack, ensureBook, renderBookLine }`로 바꿔요. `nameInfo`·`keysOf`·`ownLabel`·`copied`는 맥락 `ctx = {scan: {label_keys}, dropped, rejected}`를 받고 기본값이 지금처럼 `current`예요. 카드 단추(`openFix`·`saveFix`·`paintCard`·[이 폰은 모델 모름])는 `ctxOf(card)`(입고 2/3 목록 안이면 그 맥락, 아니면 `current`)를 써요. 0단계 동작은 그대로. 0단계 첫 화면에 [← 재고 앱으로])
- Test: `inventory/app/ui-test/static.test.mjs`, `inventory/app/ui-test/ui.e2e.cjs`(로컬)

**Interfaces:**
- Consumes: Task 12의 `inv_*` 명령·`inv://changed`, `plugin:boxscan|scan_live`·`scan_photo`·`pending_result`·`ack_result`·`share`, `window.gp0`.
- Produces: `dom.js` — `h(tag, attrs, ...children)`(글은 `textContent`, 속성은 `setAttribute`, `on…`은 `addEventListener`), `show(id)`, `confirmTwice(text)`. `api.js` — `call(name, args)`(실패면 `{code, message}`를 던져요). `login.js` — `askPerson(batchId)`(공용 폰 이름·비밀번호 시트). `app.js` — `gp0.nameOf(p, labelKeys, marks)`(DOM·`current`를 안 만지는 순수 함수, `nameInfo`의 답 `{text, state, name, fixKey, labelKey}`), `gp0.renderPhones(el, {phones, label_keys, marks}, onChange)`(0단계 카드와 [이름 고치기]·[이 폰은 모델 모름]을 그 맥락으로 그리고, 이름표에 적거나 표시를 바꾼 뒤 `onChange(marks)`).

정한 값(화면 흐름, 설계 5-1의 그림 그대로):
- **시작**(`main.js`, 되살리기가 로그인보다 먼저): `gp0.ensureBook()` → `inv_status`·`inv_draft_get` → 초안이 `scanning`이면 `pending_result`의 `live`를 `inv_draft_attach` → `ack_result` → 입고 2/3(`live`가 없으면 1/3) · 아니면 `gp0.recover()`(남은 0단계 결과가 있으면 로그인과 상관없이 0단계 결과 화면) → 그다음 `signed_in`이 거짓이면 로그인(로그인 뒤 되살린 입고로 돌아가요), 있으면 첫 화면. `visibilitychange`로 돌아오면 `inv_app_opened` → `inv_pump`.
- **로그인**: [그냥 찍기(0단계 시험)](→ `gp0.showHome()`, 로그인 없이) · 이름·비밀번호(숫자 키패드) · [로그인] 누르면 버튼을 막고 "로그인하는 중이에요. 같은 매장 폰이 같이 로그인하면 차례로 해서 1분까지 걸릴 수 있어요." · `pending`이면 서버 글을 보여 주고 30초마다 `inv_login_wait` · 실패는 서버 글, `login_locked`면 뒤에 ` (n분 뒤에 다시 해 주세요)`(올림) · 실패 뒤 비밀번호 칸을 비워요. 저절로 다시 보내지 않아요.
- **첫 화면**: 맨 위 `work_line`, `update_needed`면 "앱을 업데이트해 주세요", [입고] [번호 찾기] [우리 매장 최근 입고], `보내기 대기 n건`(고칠 것이 있으면 ` ⚠`, 누르면 보내기 대기 목록), [그냥 찍기(0단계 시험)] → `gp0.showHome()`, [설정].
- **입고 1/3**: 거래처(목록 + [목록에 없어요] → 이름 칸) · 받은 방식(택배·퀵·직접·기타) · 송장 · 몇 대 왔나요 · 위치(개통실은 늘, 기본 `default_place_id`. 직원은 [매장이 달라요] → 위치 + 사유. 근무 위치가 없으면 늘 보여요) · 비고 · 통신사(목록 + 모름, 거래처의 `default_carrier`가 목록에 있으면 미리 골라요) · [찍기] = `inv_draft_save` → `inv_draft_begin_scan{carrier}` → **그다음에** `scan_live` → `inv_draft_attach` → `ack_result` → 2/3.
- **공용 폰 이름·비밀번호 시트**(검토 9, `askPerson`): 공용 폰(`me.person == null`)에서 [입고] → `inv_draft_new` → 시트(이름·비밀번호·[확인]·[취소], 글 `이 입고를 [등록]할 사람의 이름과 비밀번호를 넣어 주세요`) → `inv_login{name, pin, batchId: draft.batch_id}` → 1/3. `inv_register`의 `no_person`·`register_window` 거절, 보내기 대기의 `BatchLogin`도 그 `batch_id`로 같은 시트를 열어요. 실패 글·비밀번호 비우기는 로그인 화면과 같아요.
- **입고 2/3**(컨트롤러 결정 a, 설계 5-1): 폰 목록은 `gp0.renderPhones(el, {phones, label_keys, marks: label_marks}, onChange)` — 0단계 결과 화면의 카드·모델 이름·[이름 고치기]를 그대로 써요(새 편집기 없음). 서버 모델 표가 아는 번호(`inv_check`의 `model`이 있음)는 카드 옆에 `서버: {pet_name colour capacity}`를 붙여요. 그릴 때와 `onChange` 때마다 모든 폰의 `shown = gp0.nameOf(p, label_keys, marks).name`(이름이 없으면 `null`)을 다시 정해 `label_marks`와 함께 `inv_draft_save`. 카드 위에 `inv_check`의 판정(새로 들어옴·막힘(서버 글)·같은 번호 다른 모델?·예전에 반려·번호 규칙에 안 맞음), 통신사별 대수(`self_dist`로 미리 고른 `자급제` 포함, 바꿀 수 있어요), 폰 고르기 → [통신사 바꾸기], [불량], [막힌 번호 빼기], [더 찍기(통신사 고르고)], 손입력 번호마다 다시 치는 칸, `찍은 n / 넣은 m`(다르면 사유 칸). 검사 실패면 `서버에 못 닿아 검사 못 했어요`를 보이고 [등록 단계로]는 열어 둬요.
- **입고 3/3**: [등록] → `inv_register`(거절이면 그 글과 번호) → 받음이면 `등록했어요 · 확인 대기 n대` + [카톡으로 보내기](`inv_kakao` → `plugin:boxscan|share`), 보내는 중이면 `보내기 대기에 넣었어요. 연결되면 저절로 보내요`. `inv_take_warning`이 글을 주면 한 번 띄워요.
- **보내기 대기**: 묶음마다 상태·서버 글, `inv_outbox`의 `actions`대로 단추(`resend` [다시 보내기] · `choose_place` [위치 고르기] · `drop_blocked` [막힌 번호 빼기] · `as_me` [내 이름으로 등록] · `back_to_draft` [고치기](초안으로) · `discard` [버리기](두 번 확인)). `all_blocked` 거절은 그 글을 보여 줘요. 맨 아래 `읽지 못한 입고 n건`(`status.outbox.unreadable` > 0일 때). `hold`가 `Login`이면 `로그인하면 보내요`, `BatchLogin`이면 `이름·비밀번호를 넣으면 보내요`(→ 그 `batch_id`로 로그인), `update_needed`면 모든 묶음에 `앱을 업데이트하면 보내요`.
- **번호 찾기**: 칸(여러 줄) + [찍기](`scan_live`의 폰 번호들, 초안과 상관없음. 번호를 꺼낸 뒤 바로 `ack_result`를 불러 결과 파일이 다음 시작에 0단계 결과로 되살아나지 않게 해요) → 번호마다 상태·위치·모델·입고일·거래처·기록 줄(`시각 · 무엇 · 누가 · 사유`). 기록 종류는 약속 1-8의 화면 글.
- **최근 입고**: 시각·거래처·대수·상태(확인 대기/확인/반려 + 사유), `test`면 `시험`.
- **설정**: 지금 주소 · [주소 바꾸기](글 칸 또는 [QR 찍기] = `scan_photo`의 `QR_CODE` 읽기 → `inv_set_address`) · 로그인한 이름 · [로그아웃](`inv_logout{confirms:0}` → 막히면 답의 `message`(`아직 안 보낸 입고 n건이 있어요`, 못 읽은 것이 있으면 ` · 읽지 못한 입고 m건`) + [그래도 로그아웃(입고를 버려요)] → `confirmTwice` → `confirms:2`) · 판 번호 `0.1.0` · `다시 보낸 영수증 n건 · 마지막 M/D HH:mm`.
- `fake-tauri.js`: `window.__TAURI__ = {core: {invoke}, event: {listen}}`, `invoke`는 부른 이름·인자를 `window.__calls`에 넣고 `window.__fake[name]`의 답을 줘요.
- `ui.e2e.cjs`(CommonJS, `require('playwright')`, 없으면 `Playwright가 없어요. 설치하지 말고 이미 깔린 것으로 돌려 주세요` + 끝 상태 2): `ui/`를 Node `http`로 `127.0.0.1`에 띄우고 모든 답에 `tauri.conf.json`의 CSP 글 그대로를 `Content-Security-Policy`로 붙여요. `addInitScript`로 `fake-tauri.js`와 `securitypolicyviolation` 모으기.

- [ ] **Step 1: 시험 쓰기**
  - `static.test.mjs`(`node --test`, 패키지 없음): `ui/inv/*.js`에 금지 글(`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval(`, `new Function`, `.onclick =`, `setAttribute('on`, `style=`)이 없어요 · `index.html`에 `<script>`(src 없는 것)·`<style`·` on[a-z]+=`·` style=`가 없어요 · `ui/` 아래에 `ui-test`·`fake-tauri`가 없어요(APK에 안 들어가게).
  - `ui.e2e.cjs`(차례대로, 경우마다 `?case=…`로 다시 열어 fake 답을 바꿔요. 실패하면 그 단계와 까닭만 찍고 1):
    1. 되살리기가 먼저(검토 10): 열쇠 없음 + `pending_result`에 0단계 결과 → 로그인보다 0단계 결과 화면이 먼저 보여요 · [← 재고 앱으로] → 로그인 화면에 [그냥 찍기(0단계 시험)]가 있어요.
    2. 로그인: [로그인] → `inv_login` 답을 2초 늦게 → 기다림 글이 보이고 버튼이 막혀요 → `bad_credentials`(글 `이름이나 비밀번호가 맞지 않아요`) → 글이 보이고 비밀번호 칸이 비어요, `inv_login` 부름이 한 번.
    3. 첫 화면: `work_line` = `<img src=x onerror=window.__gp_pwned=1>`가 글자 그대로 보여요 · `보내기 대기 2건 ⚠`.
    4. [입고] → 거래처 이름 `<b>굵게</b>`가 글자 그대로 · [찍기] → `__calls`에서 `inv_draft_begin_scan`이 `plugin:boxscan|scan_live`보다 앞 · `inv_draft_attach` 다음에 `plugin:boxscan|ack_result`.
    5. 2/3: 막힘 글 `<img src=x onerror=window.__gp_pwned=1>창동 재고`가 글자 그대로, `check` 실패 답이면 `서버에 못 닿아 검사 못 했어요`.
    6. 2/3 이름 고치기(컨트롤러 결정 a): 첫 카드에 라벨 이름 `갤럭시 A17 블랙 128GB`와 `서버: 갤럭시 A17 블랙 128GB` · [이름 고치기] → 모델 `갤럭시 A17 고친 이름` → 저장 → `plugin:boxscan|set_model` 한 번, 카드 이름이 바뀌어요, 마지막 `inv_draft_save`의 그 폰 `shown.model == "갤럭시 A17 고친 이름"` · `page.evaluate`로 `gp0.nameOf(같은 폰, label_keys, marks).text`도 새 이름 · [등록] → `inv_register` 바로 앞의 `inv_draft_save`(화면이 Rust에 넘기는 초안, 본문은 Rust가 이것으로 만들어요: t05 `app_model_is_the_shown_name`)에 새 이름이 그대로.
    7. 찍다가 꺼짐(검토 11, `?case=crash`): `inv_draft_get`의 초안 `scanning: true` + `pending_result`에 폰 둘 → 부름 차례가 `inv_draft_attach` → `plugin:boxscan|ack_result`, 2/3에 폰 둘, 0단계 결과 화면은 안 떠요.
    8. 공용 폰(검토 9, `?case=shared`): `me.person == null`·`device.shared` → [입고] → 시트 → 넣고 [확인] → `inv_login`의 `batchId`가 `inv_draft_new`의 `batch_id`와 같고 1/3이 떠요 · `inv_register`가 `register_window` → 같은 `batchId`로 시트가 다시 떠요.
    9. 번호 찾기(검토 10): [찍기] → 부름 차례 `plugin:boxscan|scan_live` → `plugin:boxscan|ack_result` → `inv_lookup`(찍은 번호들).
    10. 설정 → [로그아웃] → `inv_logout` 거절 `{unsent: 2}` → `아직 안 보낸 입고 2건이 있어요` → [그래도 로그아웃] 확인 한 번만 하고 취소 → `confirms:2` 부름 없음 → 두 번 다 확인 → `inv_logout{confirms:2}` 한 번.
    11. 끝: `window.__gp_pwned === undefined`, CSP 위반 0, `pageerror` 0, `document.querySelector('main b, main img[src="x"]') === null` → `UI E2E 통과`, 0.
- [ ] **Step 2: 실패 확인** — `cd inventory/app && node --test ui-test/static.test.mjs` → FAIL(`ui/inv` 없음).
- [ ] **Step 3: 구현** — 위대로. 새 글은 모두 해요체.
- [ ] **Step 4: 통과 확인** — `node --check ui/app.js` 오류 없음 · `node --test ui-test/static.test.mjs` PASS · `node ui-test/ui.e2e.cjs` → 마지막 줄 `UI E2E 통과`, 끝 상태 0(2면 Playwright가 없는 것이니 설치하지 말고 컨트롤러에게 알려요) · `cargo test -p goodphone-client --locked` PASS.
- [ ] **Step 5: 커밋** — `git add inventory/app/ui inventory/app/ui-test` → `feat(app): 로그인·첫 화면·입고 1~3·보내기 대기·번호 찾기·최근 입고·설정 화면`(본문에 `UI E2E 통과` 한 줄)

### Task 14: 빌드 스크립트 · 문서 · 0.1.0 APK

**Files:**
- Modify: `inventory/scripts/build-apk.sh`, `inventory/README.md`, `inventory/docs/0단계-시험-안내.md`, `inventory/app/ui-test/static.test.mjs`(문서 시험)
- Create: `inventory/docs/1단계-앱-안내.md`

**Interfaces:**
- Consumes: Task 1~13.
- Produces: `dist/goodphone-scan-test-0.1.0-64bit.apk`(서명됨, 7,400,000바이트 이하), 앱 안내서.

정한 값:
- `build-apk.sh`:
  - 주소·열쇠 확인은 맨 앞(시험·빌드보다 먼저)에 해요. 열쇠(`KS`)가 없으면 `keytool`로 만들지 않고 `서명 열쇠가 없어요: <경로>. 0.0.x와 같은 열쇠가 있어야 옛 앱 위에 깔려요` + 끝 상태 1. `KS`의 실제 경로가 저장소(`$ROOT/..`) 안이면 `열쇠를 저장소 안에 두지 마세요` + 1.
  - 비밀번호는 `export GOODPHONE_TEST_KEYSTORE_PASS="${GOODPHONE_TEST_KEYSTORE_PASS:-goodphone-test}"` 뒤 `apksigner sign --ks "$KS" --ks-pass env:GOODPHONE_TEST_KEYSTORE_PASS --key-pass env:GOODPHONE_TEST_KEYSTORE_PASS`(명령 줄에 글이 안 나와요). `set -x`를 쓰지 않아요.
  - `GOODPHONE_INV_URL`이 비었거나 `^https://inv[a-z0-9-]*\.[a-z0-9.-]+$`가 아니면 `서버 주소(GOODPHONE_INV_URL)를 넣어 주세요` + 1. 빌드 뒤 `unzip -p <apk> lib/arm64-v8a/libgoodphone_inventory_lib.so | grep -a -c -F "$GOODPHONE_INV_URL"`이 0이면 실패.
  - `cargo test -p goodphone-core -q` 옆에 `cargo test -p goodphone-client --locked -q`.
  - 서명 뒤 `aapt dump badging`의 `versionName`이 `tauri.conf.json`의 판과 다르면 실패. 크기 검사(`MAX_APK_BYTES=7400000`)는 그대로.
- `README.md`: 6줄 `**지금 단계: 0단계 시험 앱.** … 우리 서버와 통신하지 않아요.`를 `**지금 단계: 1단계 앱(0.1.0).** [입고]에서 [등록]하면 번호와 라벨 사진이 우리 재고 서버(가게 PC)로 가요. [그냥 찍기(0단계 시험)]는 지금처럼 아무것도 보내지 않아요.`로 · 7줄의 `그림과 글씨는 폰 밖으로 안 나가요.`를 `라벨 글씨 읽기는 폰 안에서 해요. [등록]한 입고의 라벨 사진만 우리 재고 서버로 가요.`로 · 시험 명령에 `cargo test -p goodphone-client`·`node --test ui-test/static.test.mjs`·`node ui-test/ui.e2e.cjs` · 빌드 명령에 `GOODPHONE_INV_URL`(저장소에 적지 않는 까닭 한 줄).
- `0단계-시험-안내.md`: 4줄의 `우리 서버로는 아무것도 보내지 않아요`와 `시험이 끝나면 지워도 돼요`를 빼고 `0.1.0부터는 [입고]에서 [등록]한 번호와 라벨 사진이 우리 재고 서버로 가요. [그냥 찍기(0단계 시험)]는 지금처럼 아무것도 보내지 않아요. 보내기 대기가 남아 있으면 앱을 지우지 마세요.`를 · 5줄의 `사진과 읽은 글씨는 폰 밖으로 나가지 않아요.`를 `[그냥 찍기]의 사진과 읽은 글씨는 폰 밖으로 나가지 않아요.`로.
- `static.test.mjs`에 `docs_match_stage1`: `README.md`에 `우리 서버와 통신하지 않아요`·`그림과 글씨는 폰 밖으로 안 나가요`가 없고 · `0단계-시험-안내.md`에 `우리 서버로는 아무것도 보내지 않아요`·`시험이 끝나면 지워도 돼요`·`(구글 ML Kit). 사진과 읽은 글씨는`이 없고 · `1단계-앱-안내.md`에 `보내기 대기가 남아 있으면 앱을 지우지 마세요`가 있어요.
- `1단계-앱-안내.md`(해요체, 사장님·직원용): `## 1. 설치`(옛 앱을 **지우지 말고 그 위에** 깔기, 파일 이름 `굳폰재고-0.1.0-64비트.apk`, 출처를 알 수 없는 앱·Play 프로텍트는 0단계 안내와 같게) · `## 2. 로그인`(출퇴근 이름·비밀번호, 새 폰은 관리자 승인, 같이 로그인하면 1분까지) · `## 3. 입고`(1~3, 통신사·[더 찍기], 손으로 넣은 번호는 한 번 더·사진) · `## 4. 보내기 대기`(**보내기 대기가 남아 있으면 앱을 지우지 마세요**, 고칠 것 있음 단추들) · `## 5. 번호 찾기·최근 입고` · `## 6. 설정`(주소 바꾸기는 PC [설정 → 앱 주소]의 QR, 로그아웃) · `## 7. 1단계 끝 확인(앱)`(Task 15 Step 3의 목록).

- [ ] **Step 1: 시험 쓰기** — `static.test.mjs`에 `docs_match_stage1`을 더해요. 스크립트가 막을 것은 Step 3의 두 명령과 기대예요(지금 스크립트로는 돌리지 않아요: 열쇠를 만들거나 시험 주소로 긴 빌드를 시작해요). `cd inventory/app && node --test ui-test/static.test.mjs` → `docs_match_stage1`만 FAIL.
- [ ] **Step 2: 구현** — 스크립트와 문서를 위대로.
- [ ] **Step 3: 막는지 확인** — `node --test ui-test/static.test.mjs` → PASS · `GOODPHONE_INV_URL= bash inventory/scripts/build-apk.sh --arm64` → 끝 상태 1과 주소 글(빌드 시작 전) · `GOODPHONE_TEST_KEYSTORE=/nonexistent.jks GOODPHONE_INV_URL=https://inv.example.com bash inventory/scripts/build-apk.sh --arm64` → 1과 열쇠 글이고 `/nonexistent.jks`가 생기지 않아요(열쇠 확인은 빌드 전에 해요).
- [ ] **Step 4: 빌드** — `GOODPHONE_INV_URL=https://inv.example.com bash inventory/scripts/build-apk.sh --arm64`(백그라운드, 로그 `<스크래치>/build-0.1.0.log`) → 성공, 크기 줄 ≤ 7,400,000, `apksigner verify --print-certs`의 인증서 SHA-256이 0.0.15 APK(`dist/goodphone-scan-test-0.0.15-64bit.apk`가 없으면 드라이브의 0.0.15 파일을 받아서)와 같아요. `grep -c goodphone-test <로그>` → 0.
- [ ] **Step 5: 커밋** — `git add inventory/scripts/build-apk.sh inventory/README.md inventory/docs/0단계-시험-안내.md inventory/docs/1단계-앱-안내.md inventory/app/ui-test/static.test.mjs` → `build(app): 열쇠 없으면 멈춤·주소 확인·0.1.0 문서`

### Task 15: 사장님께 드리기 · 1단계 끝 확인(앱 몫)

**Files:** 없음(커밋 없음). 스크래치 폴더만 써요.

**Interfaces:**
- Consumes: Task 14의 스크립트, 1B·2·3a·3b가 끝난 서버·출퇴근·PC 화면·설치 안내서(설계 14장: 넷이 다 되면 한 번에).
- Produces: 사장님 드라이브의 `굳폰재고-0.1.0-64비트.apk`, 보고.

- [ ] **Step 1: 진짜 주소로 빌드** — 컨트롤러가 사장님께 받은 도메인(설계 14장 0번의 답)으로 `GOODPHONE_INV_URL=https://inv.<도메인>`(서버의 `public_url`과 글자까지 같게). 도메인이 아직 없으면 여기서 멈추고 컨트롤러에게 알려요. 빌드는 백그라운드(로그는 스크래치), 끝나면 `python3 -I inventory/scripts/check-apk.py`가 통과했는지 로그에서 보고, 크기 ≤ 7,400,000, `aapt dump badging` → `versionCode='1000' versionName='0.1.0'`, 매니페스트 세 속성. 이 APK와 주소는 저장소에 넣지 않아요.
- [ ] **Step 2: 드라이브 올리기** — (설계 12장) 서명 열쇠 사본(`~/.goodphone/scan-test.jks`)이 사장님 드라이브의 **공유하지 않은 폴더**에 아직 없으면 먼저 올려요(파일 이름·설명에 비밀번호를 적지 않아요. 저장소에는 넣지 않아요). 그다음 컨트롤러가 구글 드라이브 연결로 사장님 드라이브(0.0.x를 올리던 폴더)에 `굳폰재고-0.1.0-64비트.apk`로 올리고, `1단계-앱-안내.md`의 내용을 같은 폴더의 안내와 같이 드려요. 사장님은 빌드하지 않아요. 옛 0.0.x 파일은 사장님이 0.1.0을 깔아 본 뒤 마지막에 휴지통으로.
- [ ] **Step 3: 1단계 끝 확인(앱 몫, 설계 13장 '사장님 확인')** — 서버·PC·설치 안내와 함께 한 번에 드리고 사장님과 차례로:
  1. 0.0.15가 깔린 폰에 **지우지 않고** 0.1.0을 깔아요 → 이름표(0단계)가 남아 있어요.
  2. 앱 로그인(첫 폰은 바로) → 둘째 폰은 '승인 대기' → PC [설정 → 폰]에서 [승인] → 30초 안에 이어져요.
  3. 묶음 하나 입고(카톡으로 보내기까지) → PC 확인 대기에 보이고 [확인].
  4. 앱 [번호 찾기]로 그 번호 → 재고·그 매장·기록(등록·확인).
  5. 비행기 모드에서 [등록] → `보내기 대기 1건` → 비행기 모드 끄고 앱으로 돌아오면 1분 안에 0건.
  6. PC [설정 → 앱 주소]의 QR을 [설정 → 주소 바꾸기 → QR 찍기]로 → 같은 주소로 저장돼요.
  7. 되살리기 연습(3b 안내의 남는 PC): 백업 뒤에 묶음 하나를 더 입고 → 남는 PC에 되살리기 → 앱을 열면 [설정]의 `다시 보낸 영수증`이 늘고, 되살린 PC의 확인 대기에 그 묶음이 처음 [등록]한 사람 이름으로 있어요.
- [ ] **Step 4: 보고** — 사장님께 쉬운 말로 됨·안 됨을 한 줄씩. 안 된 것은 컨트롤러가 고칠 일로 정리해요.
