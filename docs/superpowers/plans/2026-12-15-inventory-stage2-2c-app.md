# 굳폰 재고 2단계 계획 2C: 앱 0.2.0 ([찍어서 처리]·보내기 대기 넓히기·받을 이동·모델 찾기·보내기 카톡·재고조사) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 매장 직원이 폰 앱에서 박스를 찍으면 서버가 알려 준 할 일(판매·고객분출·보내기·받기·이관·철회 재입고…)을 줄마다 눌러 처리하고, 받을 이동·모델 찾기·재고조사를 쓰게 해요. 1단계 입고는 그대로 돌아가요.

**Architecture:** 논리는 지금처럼 `goodphone-client`(Rust, 화면 없음)에 두고 `cargo test`로 시험해요. 일은 입고 묶음과 같은 보내기 대기(`outbox/<id>.json`)의 새 종류 줄이에요. 타우리 다리(`src-tauri/src/inv.rs`)는 새 명령을 그대로 넘기기만 하고, 화면은 빌드 없는 ES 모듈(`ui/inv/*.js`)에 화면마다 파일 하나예요. 화면 시험은 가짜 타우리(`ui-test/fake-tauri.js`)로 하는 끝에서 끝 시험이에요.

**Tech Stack:** 1단계 앱과 같아요(Rust `goodphone-client` · `ureq` · `serde_json` · Tauri 2 · 손으로 쓴 ES 모듈 · 노드 내장 `node:test` · 이미 깔린 Playwright Chromium). 새 패키지는 없어요.

**Spec:** 뜻은 [`docs/superpowers/specs/2026-12-15-inventory-stage2-design.md`](../specs/2026-12-15-inventory-stage2-design.md)(아래 '설계') 4·5·6·8·9장, 모양은 [`docs/superpowers/specs/2026-12-15-inventory-stage2-contracts.md`](../specs/2026-12-15-inventory-stage2-contracts.md)(아래 '약속') 0·1-2·1-3·1-7·1-10·2·4·5장. 둘이 다르면 설계가 맞아요. 서버가 실제로 주는 모양은 2A 코드(`inventory/server/src/action/`·`src/look.rs`·`src/stock.rs`·`src/stocktake.rs`)가 맞아요.

**이 계획이 만들지 않는 것**

| 무엇 | 어느 계획 |
|---|---|
| 앱 안내서·설치 안내서의 2단계 내용 | 2D |
| 진짜 주소 APK를 만들어 드라이브에 올리기 | 2D(사장님이 1단계를 돌린 뒤) |
| 종합재고·엑셀·처음 재고 가져오기 | 3단계 |

## Global Constraints

- **공개 저장소예요.** 시험 값은 지어낸 것만: 사람 `김시험`·`이시험`·`박시험`, 위치 `본점`·`창동`·`다산`, 번호 `0000001`…·`TESTSN0001`…. 진짜 IMEI·일련번호·직원 이름·라벨 사진·진짜 주소는 어디에도 넣지 않아요(주소 예는 `inv.example.com`).
- GitHub 릴리스·태그를 만들지 않아요. `upload` 가지를 만들지 않아요. 올리는 곳은 `ccr-880a1e86-rwmdpf`뿐이에요.
- **서버는 고치지 않아요**(2A가 정했어요). 앱에 꼭 필요한 칸이 없으면 앱에서 할 수 있는 만큼 하고 `Ruling:`으로 남겨요.
- **1단계 입고는 바뀌지 않아요.** 0.1.0이 남긴 `outbox/*.json`(종류 칸 없음)은 입고 줄로 읽고 지금과 똑같이 보내요. 1단계 시험(t01~t12)은 판 글자(`0.1.0`→`0.2.0`, Task 8) 말고는 고치지 않아요.
- **화면에 HTML을 끼워 넣지 않아요.** `ui-test/static.test.mjs`가 막는 것(`innerHTML`·`outerHTML`·`insertAdjacentHTML`·`document.write`·`eval(`·`new Function`·`.onclick =`·`setAttribute('on`·`style=`)을 쓰지 않고, 글은 `textContent`로만 넣어요. index.html에 인라인 스크립트·스타일·이벤트 속성을 넣지 않아요.
- 화면 글은 쉬운 한국어 해요체, 식별자는 영어예요. 1단계 단추 글(`입고`·`번호 찾기`·`우리 매장 최근 입고`·`보내기 대기`·`그냥 찍기(0단계 시험)`·`설정`)은 바꾸지 않아요(안내서 시험이 봐요).
- 비밀번호·열쇠·공유 비밀을 기록(`console`·로그)에 남기지 않아요.
- 새 타우리 명령은 `inv.rs`의 `pub async fn inv_*`(spawn_blocking) + `src-tauri/src/lib.rs`의 `generate_handler!` + `client/tests/t12_files.rs`의 `COMMANDS`(개수 포함) + `fake-tauri.js`의 가짜, 네 곳에 같이 더해요.
- 시험 명령(로그는 스크래치 폴더에 두고 끝만 읽어요):
  - 앱 논리: `cd inventory && cargo test --locked --offline -p goodphone-client > LOG 2>&1` → `grep -E "^test result" LOG | awk '{p+=$4; f+=$6} END {print "passed="p, "failed="f}'`(시험 서버는 `Kit`가 처음에 빌드해요)
  - 한 파일: `cd inventory && cargo test --locked --offline -p goodphone-client --test t13_action_outbox`
  - 화면 정적: `cd inventory/app && node --test ui-test/static.test.mjs`
  - 화면 끝에서 끝(로컬, 화면을 고친 Task마다 끝에): `cd inventory/app && node ui-test/ui.e2e.cjs` → `UI E2E 통과`
  - 서버(바꾸지 않지만 Task 8에서 한 번): `cd inventory/server && cargo test --locked --offline`
  - **`cargo fmt`는 `goodphone-client`·`goodphone-core`에 돌리지 않아요**(지금 파일이 rustfmt 모양이 아니에요). 손으로 둘레 코드 모양을 따라요.
- 커밋: Task마다 하나, 한국어 제목 + `feat(app):`(시험만이면 `test(app):`) 앞머리, 본문에 `Tests:` 줄(화면을 고쳤으면 `e2e:` 한 줄도), 끝에 세션이 주는 꼬리말. `git add`는 Task에 적은 경로만 해요.

## 정해 둔 것 (설계·약속이 만드는 사람에게 맡긴 것)

**보내기 대기(설계 5장, 약속 5장)**
- 한 줄의 종류는 `Item.kind: RowKind { Batch(기본), Action }`이에요. 파일 이름과 `batch_id` 칸은 그대로 쓰고, 일 줄은 그 칸에 `action_id`를 넣어요(열쇠 목록 `keys.batch`도 그 번호로 찾아요).
- 상태에 `Passed`(넘김)를 더해요. 화면 글은 회색 한 줄 `개통실로 넘겼어요`, 단추는 없고 넘긴 때(`passed_at`)부터 14일 뒤 지워요.
- **늦은 거절**(409 `action_blocked` + `late: true`): 만든 때 + 2시간(`LATE_RETRY_MS`) 전이면 상태는 '보내는 중' 그대로, `tries += 1`, `next_at = 지금 + retry_gap_ms(tries)`. 간격은 5분 → 10분 → 20분 → 20분…(`retry_gap_ms(1)=5분, (2)=10분, (3 이상)=20분`). 기한이 지나 또 거절되면 '고칠 것 있음'(`fix.late = true`).
- **같은 번호 차례**: 일 줄은 만든 차례에서 앞에 있는, 받음·넘김이 아닌 줄과 번호(브랜드+번호, 대문자)가 하나라도 겹치면 보내지 않아요. **앞의 입고 줄도 봐요**(약속 5-2는 일 줄만 말하지만, 입고가 서버에 닿기 전에 판매가 가면 '등록 안 됨'으로 거절되기 때문이에요 → 이 계획의 Ruling). 입고 줄은 1단계 그대로(일 줄 때문에 기다리지 않아요). `next_at`이 아직인 줄·기다리는 줄은 펌프가 건너뛰어요.
- **일 줄의 '고칠 것 있음' 단추**: `action_blocked`이고 `fix.units`가 있으면 `drop_blocked`([안 되는 번호 빼고 다시 보내기], 같은 `action_id`), `owner_changed` → `as_me`, `place_unmapped`·`bad_request(field place_id)` → `choose_place`, 그리고 늘 `resend`([다시 보내기])와 `discard`([버리기], 두 번). `back_to_draft`는 없어요.
- 일 줄의 주인 바뀜 글: `{이름} 님이 한 일이에요. 내 이름으로 보내거나 버려 주세요`.
- [버리기]의 둘째 물음: 판매(개통)이고 `fix.late`면 `개통실에도 이 기록이 남아 있어요`를 붙여요(늦게 와 거절된 일만 서버에 `late_conflict`로 남아요).
- **되살린 뒤**: 새 판 번호를 보면 입고 영수증과 일 영수증을 모두 모아 **입고(본문 `registered_at` 순) → 일(본문 `done_at` 순)**으로 다시 보내요. 일의 다시 보내기가 `action_blocked`이거나 다른 고칠 수 없는 거절(로그인·업데이트 빼고 4xx)이면 줄은 '받음' 그대로 두고 `retry_until = 처음 실패 + 2시간`, `next_at`은 위 간격. 기한 뒤에도 안 되면 `Passed`로 끝내고 그 일을 지워요. 일의 다시 보내기 열쇠: 기기 열쇠 → 그 일의 batch 열쇠 → 아무 열쇠(약속 2-1 "영수증 다시 보내기는 어떤 열쇠든").
- 로그아웃 막는 글: 안 보낸 입고 n·일 m(받음·넘김이 아닌 줄) → `아직 안 보낸 입고 n건 · 판매·이동 m건이 있어요`, 0인 쪽은 빼요(입고만이면 1단계 글 그대로). 둘 다 0이면 1단계처럼 `입고 0건`. `읽지 못한 입고 k건` 붙이기는 그대로.

**[찍어서 처리](설계 4장, 약속 1-3·2-2·2-3)**
- 줄 차례와 단추(직원). 개통실은 서버 `can`에 더 있는 종류를 아래 '모든 종류 차례'대로 뒤에 붙여요.

| `group` | 제목 | 단추(이 차례) | 아래 글 |
|---|---|---|---|
| `stock_here` | `우리 매장 재고 n대` | 판매(개통) · 고객분출 · 다른 매장으로 보내기 · 불량 · 정상 | |
| `incoming_here` | `우리 매장으로 오는 중 n대({보낸 곳들}에서)` | 받기 · 판매(개통) | |
| `outgoing_here` | `우리 매장에서 보낸 박스 n대(→{받을 곳들})` | 보내기 취소 | |
| `customer_out_here` | `고객분출 n대` | 판매(개통) · 되돌림 | |
| `pending_here` | `확인 대기 n대` | 판매(개통) | `보내기·고객분출은 개통실 확인 뒤에 할 수 있어요` |
| `elsewhere` | `다른 매장 재고·확인 대기 n대({위치들})` | ⚠ 우리 매장으로 옮기기 | |
| `transit_elsewhere` | `다른 곳으로 가는 박스 n대(→{받을 곳들})` | ⚠ 우리 매장으로 받기 | |
| `customer_out_elsewhere` | `다른 매장 고객분출 n대({위치들})` | 없음 | 서버 글 |
| `out_revivable` | `이미 나간 폰 n대` | ⚠ 철회 재입고 | |
| `out_returned` | `반품으로 나간 폰 n대` | 없음 | 서버 글 |
| `unknown` | `등록 안 됨 n대` | 없음 | 서버 글 |

- 모든 종류 차례: `sell, receive, customer_out, customer_back, send, cancel_send, defect_on, defect_off, take_over, receive_other, revive`. 단추 글: 판매(개통) · 받기 · 고객분출 · 되돌림 · 다른 매장으로 보내기 · 보내기 취소 · 불량 · 정상 · 우리 매장으로 옮기기 · 우리 매장으로 받기 · 철회 재입고.
- 단추는 그 종류가 `can`에 든 번호만 가져요(`defect_on`은 정상인 번호, `defect_off`는 불량인 번호가 서버 `can`으로 나뉘어 와요). 줄의 일부만이면 글 뒤에 ` k대`를 붙여요. 사유가 꼭 있는 종류(`cancel_send`·`take_over`·`receive_other`·`revive`)는 사유를 묻고, `send`는 받을 곳(위치 목록에서 일하는 곳을 뺀 것)을 먼저 골라요. 누르면 `{글} n대를 처리할까요?`를 한 번 물어요.
- 서버 글('아래 글')은 그 줄 번호들의 `message`를 겹치지 않게 ` · `로 이어요(서버가 위치 이름을 넣어 줘요).
- 번호 한 줄 글: `{번호} · {모델} · {통신사} · {덧붙임}`(줄을 누르면 펼쳐지고 번호마다 [빼기]가 있어요). 모델 = `pet_name`(없으면 `model_name`) + 색상 + 용량(빈 것 빼고 빈칸으로), 모델이 없으면 `모델 모름`. 통신사는 `carrier`(없거나 `unknown`이면 빼요). 덧붙임: 불량이면 `불량`, 이동중·고객분출은 `{days}일째`, 나감은 `{M/D} 판매|반품|분실`(+ 확인 전이면 ` · 확인 전`). 빈 조각은 ` · `와 함께 빼요.
- 머리 글: `{일하는 곳}에서 처리해요` + [매장이 달라요]. 직원인데 `place`가 `null`이면 `출근을 찍었는지 확인해 주세요`, 사람 없는 열쇠(공용 폰)면 `공용 폰이에요. 줄마다 [이름 넣고 처리]를 눌러 주세요`.
- **서버에 못 닿으면**(`offline`): 줄 하나 `서버에 못 닿았어요. 판매(개통)만 할 수 있어요` + 찍은 번호 모두의 [판매(개통)]만. 그 일은 보내기 대기로 가요.
- **일 번호는 Rust가 만들어요**(`inv_new_id`). 화면은 단추를 누를 때(공용 폰은 [이름 넣고 처리]를 누를 때) 받아요.
- **공용 폰**: [이름 넣고 처리]는 단추가 없는 세 줄(`customer_out_elsewhere`·`out_returned`·`unknown`) 말고 모든 줄에 있어요 → 새 `action_id` → `askPerson(action_id)`(1단계 그대로) → 그 줄 번호만 그 열쇠로 다시 `look` → 단추 → 같은 `action_id`로 `act`. 다른 줄은 다시 물어요.
- **찍기 초안** `act.json` = `{units:[{brand,number}], place_id, place_reason}`(찍다가 앱이 꺼져도 이어요). 찍기 전에 `local.scan_for = "act"`를 적고 붙인 뒤 지워요. 앱을 켤 때 `scan_for`가 있으면 남은 찍기 결과를 그 초안에 붙이고 그 화면을 열어요(1단계 입고 되살리기와 같은 길). [← 처음으로]는 초안을 비워요. 한 번에 500대(`UNITS_MAX`)까지.
- 처리한 줄은 그 자리에서 글이 바뀌어요: 받음 `{글} n대 했어요` · 보내는 중 `보내기 대기에 넣었어요(연결되면 보내요)` · 고칠 것 있음은 서버 글 + 번호마다 서버 `message` + [안 되는 번호 빼고 다시 보내기]. 보내기(`send`)가 받음이면 [카톡으로 보내기], 보내는 중이면 `보내기 대기에 넣었어요(연결되면 보내요). 카톡은 받는 매장에 직접 알려 주세요`.
- [매장이 달라요]: 위치와 사유를 고르면 초안의 `place_id`·`place_reason`에 적고 그 위치로 다시 `look`해요. 그 화면의 일은 모두 그 위치·사유로 보내요. 개통실이 위치 없이 이관·철회 재입고·수령 변경을 보내면 서버가 400(`field: place_id`)을 주고, 보내기 대기의 [위치 고르기](1단계 `choose_place`)로 고쳐요(화면에 따로 묻는 길을 만들지 않아요).
- 일 줄의 모델 이름(`Item.names`: 번호 → `{model_name} {colour}`)은 `look`에서 받아 일과 같이 폰에만 적어요. 서버로 보내지 않아요(영수증 내용 해시 칸이 정해져 있어요). 카톡에만 써요.

**받을 이동·모델 찾기·재고조사(설계 6·8·9장, 약속 1-7·2-4·2-5·2-7)**
- 받을 이동 수는 `local.incoming`에 마지막 수를 두고, 60초 돌이와 [받을 이동] 화면이 고쳐요. 첫 화면 단추는 `받을 이동 n건`(0이거나 모르면 `받을 이동`).
- 이동 한 줄: 제목 `{보낸 곳} → {받을 곳} · {count}대 · {days}일째 · {phoneclick}`, 둘째 줄 `{상태 글}{, 남은 left대} · {sent_by} · {M/D HH:mm}`(`left`가 `count`와 같으면 `남은` 부분을 빼요). 상태 글은 약속 1-7 표, 폰 결과 글: `null` 아직 · `received` 받음 · `received_other` 수령 변경 · `sold` 받고 판매 · `cancelled` 보내기 취소 · `returned` 반품 · `lost` 분실. [찍어서 받기]는 [찍어서 처리]를 바로 찍기로 열어요.
- 근무 위치를 모르면(`place: null`) `근무 매장을 몰라서 받을 이동을 못 찾았어요. 출근을 찍었는지 확인해 주세요`.
- 모델 찾기 글은 빈칸을 뺀 2~40자, 아니면 서버를 부르지 않고 `두 글자에서 40글자까지 넣어 주세요`. 한 줄: 제목 = 모델(위 규칙), 둘째 줄 = 위치마다 `{이름} {stock}`(+ `pending`이 있으면 `(+{pending})`)를 ` · `로, 셋째 줄 = `고객분출 n` · `이동중 n`(0은 빼고, 둘 다 0이면 줄 없음). `more`면 끝에 `50줄까지만 보여요. 더 자세히 넣어 주세요`.
- 재고조사 초안 `stocktake.json` = `{stocktake_id, place_id, supplier_id, started_at, units}`. `started_at`은 [새 재고조사]를 누른 때의 서버 시각(`server_now_ms()`). 같은 번호는 한 번, 2,000대까지. [끝내기]가 200이면 결과를 `stocktake_last.json`에 두고 초안을 지워요. 못 닿거나 거절이면 초안을 남기고 글을 띄워요(보내기 대기에 넣지 않아요, 설계 8장). 공용 폰은 `askPerson(stocktake_id)`로 받은 열쇠로 보내요.
- 재고조사 결과 글은 PC와 같아요: `기록 n대 중 찍힘 n · 없는 것 n · 남는 것 n`, `확인 대기 찍힘 n · 안 찍힘 m`(둘 다 0이면 줄 없음), 고객분출 줄 위에 `고객분출은 매장에 없어도 돼요`, `changed`가 있으면 `조사 중에 바뀐 폰 n대(찍기를 시작한 뒤 판매·이동됨)`. 없는 것 한 줄: `{번호} · {모델} · 재고|불량 · 입고 {M/D}`(+ 바뀌었으면 ` · 조사 중 바뀜`). 남는 것 한 줄: `{번호} · {지금 기록}`(PC `extraNowText`와 같은 규칙). [남는 것 처리]는 남는 것 번호로 [찍어서 처리]를 열어요.

**판 번호**: `0.2.0`. 바꾸는 곳: `client/src/lib.rs`(`APP_VERSION`·`USER_AGENT`·첫 줄 주석), `client/Cargo.toml`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `ui/app.js`, `ui-test/fake-tauri.js`, 판 글자를 고정한 1단계 시험(`t02_http.rs`·`t04_login.rs`·`t07_outbox.rs`·`t10_more.rs`). `build-apk.sh`는 conf에서 읽어요.

## Review Focus

1. **앱이 카메라를 연 사이 안드로이드가 앱을 끔**: 켜면 남은 찍기 결과가 [찍어서 처리]·재고조사 초안에 붙고 그 화면이 열려요(입고 초안에 잘못 붙지 않아요) → Task 2 `scan_for_marker_routes_resume`, Task 3 e2e `act-resume`.
2. **0.1.0이 남긴 보내기 대기 파일**(종류 칸 없음, 받음·고칠 것 있음 섞임)과 로그아웃 글: 입고 줄로 읽혀 1단계처럼 보내지고, 입고만 있을 때 로그아웃 글이 1단계 그대로예요 → Task 1 `old_rows_are_batches`·`logout_counts_actions`.
3. **연결이 끊긴 채 같은 폰을 연달아 처리**(판매 → 다른 폰과 함께 보내기 등): 뒤의 일은 앞의 일이 받음이 될 때까지 보내지 않고, 겹치지 않는 일은 그대로 가요 → Task 1 `later_same_number_waits`·`waits_behind_earlier_intake_row`.
4. **나쁜 글**(서버 `message`·모델 펫네임·위치 이름·보낸 사람·사유)이 [찍어서 처리]·받을 이동·모델 찾기·재고조사·보내기 대기에서 글자 그대로만 보이고 CSP 위반이 없어요 → Task 3·4·5·7 e2e(가짜 답에 `BAD`).
5. **공용 폰의 일 열쇠**: 그 일 하나에만 쓰고(다른 `action_id`로는 서버가 403), 사람 없는 열쇠의 `look`은 단추가 없어요 → Task 2 `shared_phone_action_key`(시험 서버).

---

## File Structure

| 파일 | 맡는 일 |
|---|---|
| `inventory/app/client/src/outbox.rs` (고침) | 줄 종류·넘김·늦은 거절 다시 보내기·같은 번호 차례·일 줄 고치기·보기 칸 |
| `inventory/app/client/src/http.rs` (고침) | `sort_action`, `blocked_late` |
| `inventory/app/client/src/epoch.rs` (고침) | 되살린 뒤 순서·일 영수증 다시 보내기·넘김 |
| `inventory/app/client/src/session.rs` (고침) | 로그아웃 글 |
| `inventory/app/client/src/store.rs` (고침) | `Local.scan_for`·`Local.incoming` |
| `inventory/app/client/src/act.rs` (새) | `look_view`·`group_rows`·`act`·찍기 초안·`units_from_scan` |
| `inventory/app/client/src/moves.rs` (새) | 받을 이동·모델 찾기 |
| `inventory/app/client/src/stocktake.rs` (새) | 재고조사 초안·끝내기·결과 글 |
| `inventory/app/client/src/extra.rs` (고침) | `status()`의 새 칸, `kakao_move` |
| `inventory/app/client/src/lib.rs` (고침) | 새 모듈, 판 번호 |
| `inventory/app/client/tests/t13_action_outbox.rs` (새) · `t14_act.rs` (새) · `t15_moves_stock.rs` (새) · `t16_stocktake.rs` (새) · `support/app.rs` (고침) | 시험 |
| `inventory/app/src-tauri/src/inv.rs` · `src-tauri/src/lib.rs` (고침) | 새 명령·60초 돌이의 받을 이동 수 |
| `inventory/app/ui/index.html` (고침) | 새 화면 `<main>` 넷, 첫 화면 단추 |
| `inventory/app/ui/inv/act.js` · `moves.js` · `stock.js` · `stocktake.js` (새) | 화면마다 하나 |
| `inventory/app/ui/inv/home.js` · `main.js` · `outbox.js` (고침) | 첫 화면 단추·되살리기 길·일 줄 |
| `inventory/app/ui/style.css` (고침) | 줄 묶음·회색 줄 |
| `inventory/app/ui-test/fake-tauri.js` · `ui.e2e.cjs` · `static.test.mjs` (고침) | 가짜 명령·경우·필수 파일 |

---

### Task 1: 보내기 대기 넓히기 (설계 5장, 약속 5장)

**Files:**
- Modify: `client/src/outbox.rs`, `client/src/http.rs`, `client/src/epoch.rs`, `client/src/session.rs`, `client/tests/support/app.rs`
- Test: `client/tests/t13_action_outbox.rs`

**Interfaces:**
- Consumes: 1단계 `Item`·`send_one`·`pump`·`fix`·`note_epoch`·`run_jobs`·`resend_one`·`logout`.
- Produces:
  - `outbox.rs`: `pub enum RowKind { #[default] Batch, Action }`; `State::Passed`; `pub const LATE_RETRY_MS: i64 = 7_200_000`; `pub fn retry_gap_ms(tries: u32) -> i64`; `Item`에 `kind: RowKind`·`next_at: i64`·`tries: u32`·`retry_until: Option<i64>`·`passed_at: Option<i64>`·`names: BTreeMap<String, String>`(모두 `serde(default)`); `Fix.late: bool`; `pub fn row_numbers(it: &Item) -> Vec<(String, String)>`(본문 `units`의 (브랜드, 대문자 번호)); `pub fn waits_behind(it: &Item, earlier: &[Item]) -> bool`; `AppCore::row_view(&self, it: &Item) -> Value`(지금 `outbox_view`의 한 줄을 떼어 낸 것 + 아래 칸). `outbox_view()`는 `row_view`를 써요.
  - `row_view`에 더하는 칸: `kind`(`"batch"`/`"action"`), `action`(일이면 본문 `kind`), `title`(일이면 `{종류 글} n대`, `send`는 `보내기 n대 → {받을 곳 이름}`(목록에서, 모르면 `받을 곳`)), `retrying`(보내는 중이고 `next_at > 지금`), `behind`(보내는 중이고 `waits_behind`), `late`(`fix.late`), `state`에 `"passed"`.
  - `http.rs`: `pub fn sort_action(a: &Answer, action_id: &str) -> Sort`(200이면 `action_id`가 같고 `receipt.sig`가 글자일 때만 `Received`, 아니면 `Sending`; 오류는 `sort_error`), `pub fn blocked_late(a: &Answer) -> bool`(`error.code == "action_blocked"`이고 `error.late == true`).
  - `session.rs`: `LogoutBlocked`에 `actions: usize`.
  - `act.rs`가 쓸 것: 종류 글 `pub fn kind_label(kind: &str) -> &'static str`(이 Task에서 `outbox.rs`에 두고 Task 2가 가져다 써요).
  - `support/app.rs`: `action_ok(action_id, kind) -> Value`(200 몸, `receipt.sig` 있음), `blocked(late: bool, numbers: &[&str]) -> Value`(409 몸), `put_action(core, action_id, kind, numbers, created_at) -> ()`(일 줄 파일을 바로 써요. Task 2 전이라 `act`가 없어요), `put_batch(core, batch_id, numbers, state)`.

- [ ] **Step 1: 실패하는 시험을 써요** (`t13_action_outbox.rs`, `Stub`·`TestClock`)
  - `old_rows_are_batches`: 0.1.0 모양 JSON(`kind` 칸 없음, `state:"Sending"`)을 `outbox/<id>.json`에 쓰면 `items()[0].kind == RowKind::Batch`이고 `pump()`가 `POST /api/v1/batches`를 한 번 불러요.
  - `action_received_needs_same_id_and_sig`: 일 줄 + 200 `action_ok` → `Received`, `answer` 저장, 경로 `/api/v1/actions`; 200인데 다른 `action_id` → `Sending`.
  - `blocked_not_late_needs_fix`: 409 `blocked(false, ["0000002"])` → `NeedsFix`, `fix.units`의 번호 `0000002`, `actions_of == ["drop_blocked","resend","discard"]`.
  - `blocked_late_retries_then_needs_fix`: 409 `late:true`를 계속 줘요. 시계를 1분씩 움직이며 `pump()`를 불러 POST가 일어난 때를 모으면 만든 때부터 `[0, 5, 15, 35, 55, 75, 95, 115, 135]`분이고, 기한(120분)이 지난 135분의 거절로 `NeedsFix`·`fix.late == true`가 돼요. 기다리는 동안 `row_view`의 `retrying == true`.
  - `later_same_number_waits`: 일 A(`0000001`, 서버 500), 뒤의 일 B(`0000001`·`0000002`), 뒤의 일 C(`0000003`) → 펌프 한 번에 POST는 A·C뿐, B의 `behind == true`; 다음 펌프에서 A가 받음(200)이 되면 같은 펌프에서 B도 보내요(앞 줄 상태는 줄마다 새로 읽어요).
  - `waits_behind_earlier_intake_row`: 앞의 입고 줄(`NeedsFix`, `0000001`) + 일 줄(`0000001`) → 일은 보내지 않아요. 입고 줄을 [버리기]하면 다음 펌프에 보내요.
  - `drop_blocked_keeps_action_id`: `NeedsFix`(`fix.units` = `0000002`) → `fix(DropBlocked{count_reason: None})` → 보낸 몸의 `action_id`가 같고 `units`는 `0000001`만; 모두 막히면 `Err(all_blocked, "안 되는 번호를 빼면 남는 폰이 없어요. 이 일은 [버리기] 해 주세요")`.
  - `action_owner_changed`: 개인 폰, 줄의 `by` = 김시험, 로그인 = 이시험 → `NeedsFix`, `fix.code == "owner_changed"`, 글 `김시험 님이 한 일이에요. 내 이름으로 보내거나 버려 주세요`, 단추에 `as_me`.
  - `logout_counts_actions`: 입고 보내는 중 1 + 일(보내는 중 1, 고칠 것 있음 1, 넘김 1) → 글 `아직 안 보낸 입고 1건 · 판매·이동 2건이 있어요`, `actions == 2`; 일만 2 → `아직 안 보낸 판매·이동 2건이 있어요`; 입고만 1 → `아직 안 보낸 입고 1건이 있어요`; 넘김만 → 막지 않아요.
  - `replay_order_batches_then_actions`: 받은 줄 넷(일 `done_at` t3, 입고 `registered_at` t2, 일 t1, 입고 t4, 모두 영수증 있음) + 새 판 번호 답 → 다시 보낸 차례가 입고 t2, 입고 t4, 일 t1, 일 t3(경로와 id로 봐요).
  - `replay_blocked_then_passed`: 일의 다시 보내기에 409 `action_blocked` → 줄은 `Received`, 할 일 남음, `next_at` 전 펌프는 POST 없음; 처음 실패 + 2시간 뒤 또 거절 → `Passed`, `passed_at` 있음, 할 일 끝, `row_view.state == "passed"`, `status()`의 `sending`·`needs_fix`에 안 들어가요; `passed_at` + 14일 뒤 펌프가 파일을 지워요.
- [ ] **Step 2: 돌려서 실패를 봐요** — Run: `cd inventory && cargo test --locked --offline -p goodphone-client --test t13_action_outbox` · Expected: 컴파일 실패(`RowKind`·`sort_action` 없음).
- [ ] **Step 3: 구현해요** — 위 Interfaces와 '정해 둔 것'대로. `send_one`은 줄 종류로 주소(`/api/v1/batches`·`/api/v1/actions`)와 나누기(`sort_batch`·`sort_action`)를 골라요. 늦은 거절은 `blocked_late`로 보고 `write_if_same_rev` 안에서 `tries`·`next_at`·`fix(late)`를 적어요. `pump`의 건너뛰기 조건에 `next_at > 지금`과 `waits_behind(it, 앞의 줄들)`을 더해요. 정리(14일)는 `Received`의 `received_at`과 `Passed`의 `passed_at`을 봐요. `note_epoch`은 모은 id를 (입고 먼저 `registered_at`, 일은 `done_at`) 차례로 정렬해요. `resend_one`은 일 줄이면 `/api/v1/actions` + 위 열쇠 차례, 실패는 '정해 둔 것'의 되살린 뒤 규칙(`Step::Keep`으로 남기고, 기한 뒤 `Passed` + `Step::Done`). `logout`은 날 JSON의 `kind`·`state`로 세요(`"Passed"`는 끝난 줄).
- [ ] **Step 4: 통과를 봐요** — Run: 위 한 파일 시험, 그다음 앱 논리 전체 · Expected: t13 모두 PASS, 1단계 시험(t01~t12) 그대로 PASS.
- [ ] **Step 5: 커밋** — 제목 `feat(app): 보내기 대기에 일 줄(늦은 거절 다시 보내기·같은 번호 차례·넘김)`

### Task 2: [찍어서 처리] 논리 (설계 4장, 약속 1-3·2-2·2-3·5-4)

**Files:**
- Create: `client/src/act.rs`
- Modify: `client/src/lib.rs`, `client/src/store.rs`, `client/src/extra.rs`(`status()`에 `scan_for`), `client/tests/support/app.rs`
- Test: `client/tests/t14_act.rs`

**Interfaces:**
- Consumes: Task 1의 `RowKind::Action`·`row_view`·`waits_behind`·`kind_label`·`send_one`, 1단계 `key_for`·`pump_lock`·`today_work` 규칙(`seen_place_id`는 `register`와 같은 계산), `ids::uuid_v4`·`is_uuid_v4`, `scan::brand_code`.
- Produces:
  - `pub fn group_rows(look: &Value) -> Vec<Value>`: 한 줄 `{group, title, count, units:[{brand, number, line, name}], buttons:[{kind, label, reason: bool, warn: bool, units:[{brand, number, name}]}], note: Option<String>}`(`name` = `{model_name} {colour}`, 모델이 없으면 `null`). 빈 묶음은 줄이 없어요.
  - `pub fn offline_rows(units: &[Value]) -> Vec<Value>`: `group: "offline"` 한 줄, 단추는 `sell` 하나에 모든 번호.
  - `AppCore::look_view(&self, units: &[Value], place_id: Option<i64>, action_id: Option<&str>) -> Result<Value, Shown>` → `{place, offline: bool, shared: bool, note: Option<String>, rows}`. 열쇠는 `key_for(action_id)`. 서버에 못 닿으면(연결 실패, 터널 HTML 502/530 쪽, 와이파이 로그인 쪽, 5xx·408·429 — 1단계 `sort_error`가 `Sending`으로 가르는 것) `offline: true` + `offline_rows`, 그 밖의 실패는 `Err(shown)`. `shared` = 이 열쇠에 사람이 없음(기기 `me.person == null`이고 그 `action_id`의 batch 열쇠도 없음).
  - `#[derive(Deserialize)] pub struct ActUnit { brand: String, number: String, name: Option<String> }`, `pub struct ActRequest { action_id, kind, units: Vec<ActUnit>, to_place_id: Option<i64>, reason: Option<String>, note: Option<String>, place_id: Option<i64>, place_reason: Option<String> }`.
  - `AppCore::act(&self, req: ActRequest) -> Result<Value, Shown>` → `{row: row_view, answer: 서버 답 또는 null}`. 막는 것(코드, 글): 잘못된 일 번호 `bad_request` `일 번호가 잘못됐어요` · 앱 종류(약속 1-2의 '앱') 아님 `bad_kind` `이 폰에는 그 일을 할 수 없어요` · 번호 없음 `empty` `처리할 폰이 없어요` · 500 넘음 `too_many` `한 번에 500대까지예요` · 사유 필요한데 없음 `reason` `사유를 넣어 주세요` · `send`인데 받을 곳 없음 `to_place` `받을 곳을 골라 주세요` · 직원이 `place_id`를 넣었는데 사유 없음 `place_reason` `매장이 다른 사유를 넣어 주세요` · 사람 없음 `no_person` `이름·비밀번호를 넣어 주세요` · 저장 실패 `storage`. 같은 번호는 한 번만 넣어요. 같은 `action_id` 줄이 이미 있으면 새로 쓰거나 보내지 않고 그 줄을 돌려줘요. 먼저 저장하고(보내기가 돌고 있어도 기다리지 않아요), 그다음 `try_pump_lock`이 잡히고 `waits_behind`가 아니면 `send_one`을 한 번 불러요. 못 잡으면 보내기가 곧 보내요.
  - 몸(정확히 이 칸): `action_id, kind, units:[{brand, number}], to_place_id, reason, note, place_id, place_reason, done_at(폰 지금), clock_offset_ms, seen_place_id, receipt: null`. `by`·`shared`는 `register`와 같은 규칙(그 `action_id`의 batch 열쇠가 있으면 공용).
  - `pub fn units_from_scan(scan: &Value) -> Vec<Value>`: 찍기 결과 `phones[]`의 `brand`(`갤럭시`/`아이폰`) → `samsung`/`apple`, 번호는 앞뒤 빈칸 빼고 대문자, 같은 것 한 번.
  - `#[derive(Serialize, Deserialize, Default)] pub struct ActDraft { units: Vec<Value>, place_id: Option<i64>, place_reason: Option<String> }`; `AppCore::act_draft() -> ActDraft`, `act_set(&ActDraft) -> Result<(), Shown>`, `act_begin_scan() -> Result<(), Shown>`(`scan_for = "act"`), `act_attach(scan: Value) -> Result<ActDraft, Shown>`(붙이고 `scan_for` 지움, 합이 500 넘으면 `too_many`이고 초안은 그대로).
  - `Local.scan_for: Option<String>`; `status()`에 `"scan_for"`.

- [ ] **Step 1: 실패하는 시험을 써요** (`t14_act.rs`)
  - `group_rows_order_titles_buttons`: 묶음마다 한 대씩 11대인 `look` 본보기 → 제목 차례가 '정해 둔 것' 표 그대로, 단추 종류가 표 그대로(`pending_here`의 `note`, `elsewhere`의 `warn`·`reason`), 단추 없는 세 줄의 `note`가 서버 `message`.
  - `defect_buttons_follow_can`: 재고 2대(하나 불량, `can`이 `defect_on`/`defect_off`로 나뉨) → `불량` 단추는 정상 번호 하나, `정상` 단추는 불량 번호 하나, 글 `불량 1대`·`정상 1대`.
  - `office_extra_kinds_appended`: `incoming_here` 한 대의 `can` `[receive, sell, cancel_send]` → 단추 `받기, 판매(개통), 보내기 취소`.
  - `unit_line_texts`: 고객분출 3일째(SKT) → `0000001 · 갤럭시 A17 그레이 128GB · SKT · 3일째`; 나감 확인 전 판매(`out_date` 2026-12-03) → `… · 12/3 판매 · 확인 전`; 모델 없음 → `0000009 · 모델 모름`.
  - `no_place_note_for_staff`: 답의 `place: null`, 직원 → `note == "출근을 찍었는지 확인해 주세요"`; 개통실이면 `None`.
  - `offline_look_gives_sell_only`: 닫힌 주소 → `offline == true`, 줄 하나, 단추 `sell` 하나에 모든 번호, 제목 `서버에 못 닿았어요. 판매(개통)만 할 수 있어요`.
  - `act_body_exact_and_sent_once`: `Stub` 200 → 몸의 열쇠가 정확히 12칸(`receipt` 포함), `units`는 `brand`·`number`만, `done_at` = 폰 지금, `seen_place_id` = 오늘 근무 위치; 같은 `action_id`로 다시 `act` → POST가 늘지 않아요; `Item.names["0000001"] == "SM-A175N 그레이"`.
  - `act_refuses`: 위 막는 것 가운데 `reason`·`to_place`·`too_many`·`place_reason`·`bad_kind`(`return`)·`bad_request`(대문자 UUID) 여섯 경우, 이때 파일이 생기지 않아요.
  - `act_offline_stays_in_outbox`: 닫힌 주소 → `row.state == "sending"`, 파일 있음.
  - `units_from_scan_maps_and_dedupes`: `갤럭시`/`아이폰`, ` 0000001 `와 `0000001` → 한 번.
  - `scan_for_marker_routes_resume`: `act_begin_scan()` 뒤 `status()["scan_for"] == "act"`; `act_attach` 뒤 `null`; 붙인 번호가 초안에 남아 `AppCore`를 다시 열어도 있어요; 501대가 되면 `too_many`이고 초안은 그대로.
  - **시험 서버(`Kit`)** `sell_then_blocked`: 김시험(창동 출근)이 `0000001`·`0000002`를 입고 → `batch confirm` → `look_view`의 `stock_here` 단추에 `sell` → `act(sell, 0000001)` 받음·`receipt.sig` → 다시 `look_view` → `0000001`이 `out_revivable` → 새 일 번호로 `act(sell, 0000001)` → `NeedsFix`, `fix.code == "action_blocked"`, `fix.late == false`, `fix.units`에 `0000001`.
  - **시험 서버** `shared_phone_action_key`: `device share <id>`로 공용 폰 → 기기 열쇠의 `look_view`는 `shared == true`이고 모든 단추가 없어요 → `login(이름, 비밀번호, Some(action_id))` → 그 `action_id`로 `look_view`는 단추가 있고 `act`가 받음(`row.shared == true`) → 그 열쇠로 다른 `action_id`의 `act`는 `NeedsFix`(`forbidden`).
- [ ] **Step 2: 실패를 봐요** — Run: `… --test t14_act` · Expected: 컴파일 실패(`act` 모듈 없음).
- [ ] **Step 3: 구현해요** — `act.rs`에 위 Interfaces. 줄 글은 '정해 둔 것'의 표와 번호 한 줄 규칙, 날짜는 `session::kst_parts`로 `M/D`.
- [ ] **Step 4: 통과를 봐요** — Run: t14, 그다음 앱 논리 전체 · Expected: 모두 PASS.
- [ ] **Step 5: 커밋** — 제목 `feat(app): 찍어서 처리 논리(look 줄 묶음·일 만들기·찍기 초안)`

### Task 3: [찍어서 처리] 화면과 보내기 대기의 일 줄

**Files:**
- Create: `ui/inv/act.js`
- Modify: `src-tauri/src/inv.rs`, `src-tauri/src/lib.rs`, `client/tests/t12_files.rs`, `ui/index.html`, `ui/inv/home.js`, `ui/inv/main.js`, `ui/inv/outbox.js`, `ui/style.css`, `ui-test/fake-tauri.js`, `ui-test/ui.e2e.cjs`, `ui-test/static.test.mjs`

**Interfaces:**
- Consumes: Task 2의 `look_view`·`act`·`ActDraft` 함수들, Task 1의 `row_view` 칸, 1단계 `inv_fix`·`askPerson`·`scanner('scan_live')`·`scanner('pending_result')`·`gp0.ack`.
- Produces:
  - 명령: `inv_new_id() -> String`, `inv_look({units, placeId, actionId})`, `inv_act({req})`, `inv_act_draft()`, `inv_act_set({draft})`, `inv_act_begin_scan()`, `inv_act_attach({scan})`. `inv_act`는 끝에 `tell`(보내기 대기 수가 바뀌어요).
  - `act.js`: `export async function openAct({scan, units} = {})`(`scan: true`면 바로 찍기, `units`면 그 번호로 초안을 채우고 묻기), `export async function resumeActScan()`(켤 때 `scan_for == "act"`), `export function initAct(app)`.
  - 첫 화면 단추 `btn-act` `찍어서 처리`(입고 바로 다음), 화면 `<main id="inv-act">`(머리 `#act-head`·`#act-note`·[매장이 달라요] `#btn-act-place`·줄 `#act-rows`·[더 찍기] `#btn-act-more`·[← 처음으로] `.back`).
- [ ] **Step 1: 실패하는 시험을 써요**
  - `static.test.mjs`의 필수 파일에 `act.js`. `t12_files.rs`의 `COMMANDS`에 새 명령 7개(30개).
  - `fake-tauri.js`: 새 명령의 가짜와 경우 `act`(11묶음 `look` 답, 펫네임·위치 이름·`message`에 `BAD`), `act-offline`(`inv_look`이 `{code:'offline'}` 대신 `offline: true` 보기를 줌), `act-shared`(`shared: true`, `inv_login`이 batch 열쇠 답), `act-resume`(`status.scan_for = 'act'`, `pending_result`에 찍기 결과), `outbox-actions`(일 줄: 다시 시도 중·앞의 일 기다림·넘김·고칠 것 있음 판매 `late`).
  - `ui.e2e.cjs` 단계:
    - `20. 찍어서 처리`: [찍어서 처리] → 찍기 → 줄 제목이 표 차례대로 보이고 `BAD`가 글자 그대로 → 재고 줄 [판매(개통)] → 확인 `판매(개통) 1대를 처리할까요?` → `inv_act`의 `req.kind == 'sell'` → 줄 글 `판매(개통) 1대 했어요`; [우리 매장으로 옮기기]는 사유를 묻고 `req.reason`이 들어가요; [다른 매장으로 보내기]는 받을 곳 목록에 일하는 곳이 없어요.
    - `21. 못 닿으면 판매만`: 머리 `서버에 못 닿았어요. 판매(개통)만 할 수 있어요`, 단추는 [판매(개통)] 하나.
    - `22. 공용 폰`: [이름 넣고 처리] → 이름표 → `inv_login`의 `batchId`가 `inv_new_id` 값 → 다음 `inv_look`의 `actionId`가 같은 값.
    - `23. 찍다가 꺼짐`: `act-resume`으로 열면 `inv-act`가 보이고 `inv_act_attach`가 불렸고 입고 초안(`inv_draft_attach`)은 안 불렸어요.
    - `24. 보내기 대기의 일 줄`: `늦게 도착해서 다시 보내는 중이에요`·`앞의 일이 끝나면 보내요`·회색 `개통실로 넘겼어요`가 보이고, 늦은 판매의 [버리기] 둘째 물음에 `개통실에도 이 기록이 남아 있어요`.
- [ ] **Step 2: 실패를 봐요** — Run: `node --test ui-test/static.test.mjs`(act.js 없음) · `cargo test … --test t12_files`(명령 수) · `node ui-test/ui.e2e.cjs`(20단계에서 멈춤) · Expected: 셋 다 FAIL.
- [ ] **Step 3: 구현해요** — '정해 둔 것'의 화면 규칙대로. `main.js`의 `boot()`는 입고 `draft.scanning` 다음에 `status.scan_for`를 봐요(`act`면 `resumeActScan`). 번호 [빼기]·[더 찍기]·[매장이 달라요]는 `inv_act_set`/`inv_act_attach` 뒤 다시 `inv_look`해요. `outbox.js`는 일 줄이면 `title`·회색 넘김 줄·`retrying`/`behind` 글·일 줄 단추 글(`drop_blocked` = `안 되는 번호 빼고 다시 보내기`, `resend` = `다시 보내기`)을 써요(입고 줄 그리기는 그대로).
- [ ] **Step 4: 통과를 봐요** — Run: 정적 · t12 · 앱 논리 전체 · `node ui-test/ui.e2e.cjs` · Expected: 모두 통과, `UI E2E 통과`.
- [ ] **Step 5: 커밋** — 제목 `feat(app): 찍어서 처리 화면과 보내기 대기의 일 줄` (본문에 `e2e:` 한 줄)

### Task 4: 받을 이동 (설계 6장, 약속 1-7·2-4)

**Files:**
- Create: `client/src/moves.rs`, `ui/inv/moves.js`
- Modify: `client/src/lib.rs`, `client/src/store.rs`(`Local.incoming: Option<u32>`), `client/src/extra.rs`(`status()`의 `"incoming"`), `src-tauri/src/inv.rs`(명령 + 60초 돌이), `src-tauri/src/lib.rs`, `client/tests/t12_files.rs`, `ui/index.html`, `ui/inv/home.js`, `ui-test/*`
- Test: `client/tests/t15_moves_stock.rs`

**Interfaces:**
- Consumes: `GET /api/v1/moves/incoming`(기기 열쇠), Task 3의 `openAct({scan: true})`.
- Produces:
  - `pub fn move_lines(m: &Value) -> Value` → `{title, sub, units:[{number, line}]}`(`line` = `{번호} · {모델} · {결과 글}`).
  - `AppCore::incoming(&self) -> Result<Value, Shown>` → `{place, note: Option<String>, moves: [move_lines…]}`, 받은 수를 `local.incoming`에. `place: null`이면 `note` = '정해 둔 것'의 글.
  - 명령 `inv_incoming()`. 60초 돌이는 펌프 뒤 사람 있는 열쇠가 있으면 `incoming()`을 불러요(실패는 무시).
  - 첫 화면 단추 `btn-moves`(찍어서 처리 다음), 화면 `<main id="inv-moves">`(`#moves-list`, 이동마다 펼치기와 [찍어서 받기]).
- [ ] **Step 1: 실패하는 시험을 써요**
  - `move_line_texts`: 본보기 이동(창동→다산, 2대, 남은 1, 0일째, `이동`, 결과 `received`·`null`) → `title == "창동 → 다산 · 2대 · 0일째 · 이동"`, `sub == "일부 받음, 남은 1대 · 다산 김시험 · 창동 · 12/15 14:05"`, 결과 글 `받음`·`아직`.
  - `incoming_count_in_status`: 답 이동 둘 → `status()["incoming"] == 2`.
  - `incoming_no_place`: `place: null` → `note`가 정해 둔 글, `moves` 빔.
  - **시험 서버** `send_then_incoming`: 김시험(창동)이 입고·확인한 `0000001`을 다산으로 `send` → 답 `move_id == action_id`, `phoneclick == "이동"` → 이시험(다산 출근, 다른 폴더의 앱)의 `incoming()`에 그 이동 한 건, `look_view`의 `incoming_here` 단추가 `받기, 판매(개통)`.
  - e2e `25. 받을 이동`: 첫 화면 `받을 이동 1건` → 목록의 `BAD`(보낸 사람)가 글자 그대로 → [찍어서 받기] → `inv_act_begin_scan`이 불리고 `inv-act`가 보여요.
- [ ] **Step 2: 실패를 봐요** — Run: `… --test t15_moves_stock`, e2e · Expected: FAIL.
- [ ] **Step 3: 구현해요.**
- [ ] **Step 4: 통과를 봐요** — Run: Task 3과 같아요 · Expected: 모두 통과.
- [ ] **Step 5: 커밋** — 제목 `feat(app): 받을 이동`

### Task 5: 모델 찾기 (설계 9장, 약속 2-5)

**Files:**
- Create: `ui/inv/stock.js`
- Modify: `client/src/moves.rs`, `src-tauri/src/inv.rs`, `src-tauri/src/lib.rs`, `client/tests/t12_files.rs`, `ui/index.html`, `ui/inv/home.js`, `ui-test/*`
- Test: `client/tests/t15_moves_stock.rs`

**Interfaces:**
- Produces:
  - `pub fn stock_query(text: &str) -> Result<String, Shown>`: 앞뒤 빈칸을 뺀 글, 빈칸 뺀 글자 수가 2~40이 아니면 `Err(bad_query, "두 글자에서 40글자까지 넣어 주세요")`.
  - `pub fn stock_lines(answer: &Value) -> Value` → `{rows:[{title, places, extra}], more_note: Option<String>}`.
  - `AppCore::stock_search(&self, text: &str) -> Result<Value, Shown>`: `GET /api/v1/stock?q=<퍼센트 인코딩>`(1단계 `extra.rs`의 `pct`) → `stock_lines`.
  - 명령 `inv_stock({q})`. 첫 화면 단추 `btn-stock` `모델 찾기`(재고조사 다음 자리, Task 7 전에는 받을 이동 다음), 화면 `<main id="inv-stock">`(`#stock-q`, [찾기], `#stock-list`).
- [ ] **Step 1: 실패하는 시험을 써요**
  - `stock_query_length`: `"7"` → Err, 빈칸 뺀 41자 → Err, `" 1 7 "` → `Ok("1 7")`, 이때 서버를 부르지 않아요(`Stub`의 `seen()`이 빔).
  - `stock_query_encoded`: `"17 256"` → 경로 `/api/v1/stock?q=17%20256`.
  - `stock_line_texts`: 본보기(아이폰 17 블랙 256GB, 창동 3/1, 다산 1/0, 고객분출 1, 이동중 0) → `title == "아이폰 17 블랙 256GB"`, `places == "창동 3(+1) · 다산 1"`, `extra == "고객분출 1"`; 고객분출·이동중이 0이면 `extra == null`; `more: true` → `more_note`가 정해 둔 글.
  - e2e `26. 모델 찾기`: 한 글자 → 가짜 `inv_stock`이 `bad_query` 글로 거절하고 화면이 `두 글자에서 40글자까지 넣어 주세요`를 띄워요; 두 글자 → 펫네임의 `BAD`가 글자 그대로.
- [ ] **Step 2~4**: Task 4와 같은 방식.
- [ ] **Step 5: 커밋** — 제목 `feat(app): 모델 찾기`

### Task 6: 보내기 카톡 (설계 4-4)

**Files:**
- Modify: `client/src/extra.rs`, `src-tauri/src/inv.rs`, `src-tauri/src/lib.rs`, `client/tests/t12_files.rs`, `ui/inv/act.js`, `ui-test/*`
- Test: `client/tests/t14_act.rs`

**Interfaces:**
- Consumes: Task 1·2의 받은 `send` 일 줄(`answer.place`·`answer.to_place`·`done_label`·`done_at`·`count`, `Item.names`), `goodphone_core::share_text`·`analyze_live`(1단계 `kakao`와 같이).
- Produces: `AppCore::kakao_move(&self, action_id: &str) -> Option<String>`: 받은 `send` 일 줄만. 머리 `[이동] {보낸 곳} → {받을 곳} · {done_label} · {M/D HH:mm} · {n}대`(보낸 곳 = `answer.place.name`, 없으면 `보낸 곳`), 빈 줄, 그다음 `share_text(목록, &analyze_live(&[]))`. 목록은 몸의 `units` 차례로 `Listed{brand: 아이폰|갤럭시, number, source: "자동", original: None, name: names[번호], code: None, doubt: None}`. 명령 `inv_kakao_move({actionId})`.
- [ ] **Step 1: 실패하는 시험을 써요**
  - `kakao_move_text`: 받은 `send` 줄(창동 → 다산, `다산 김시험`, 12/15 14:05, 2대, 이름 하나 있음·하나 없음) → 글이 `"[이동] 창동 → 다산 · 다산 김시험 · 12/15 14:05 · 2대\n\n" + share_text(기대 목록, …)`와 같아요; 보내는 중이거나 `sell` 줄이면 `None`.
  - e2e `20` 단계에 더해요: [다른 매장으로 보내기] → 다산 → 받음 → [카톡으로 보내기] → `scanner('share')`의 글이 `[이동]`으로 시작; 가짜가 보내는 중을 주면 [카톡으로 보내기] 없이 `카톡은 받는 매장에 직접 알려 주세요`.
- [ ] **Step 2~4**: 같은 방식.
- [ ] **Step 5: 커밋** — 제목 `feat(app): 보내기 뒤 카톡으로 보내기`

### Task 7: 재고조사 (설계 8장, 약속 2-7·5-4)

**Files:**
- Create: `client/src/stocktake.rs`, `ui/inv/stocktake.js`
- Modify: `client/src/lib.rs`, `src-tauri/src/inv.rs`, `src-tauri/src/lib.rs`, `client/tests/t12_files.rs`, `ui/index.html`, `ui/inv/home.js`, `ui/inv/main.js`(`scan_for == "stocktake"`), `ui-test/*`
- Test: `client/tests/t16_stocktake.rs`

**Interfaces:**
- Consumes: `POST /api/v1/stocktakes`, Task 2의 `units_from_scan`·`scan_for`, Task 3의 `openAct({units})`.
- Produces:
  - `#[derive(Serialize, Deserialize, Clone, Default)] pub struct StocktakeDraft { stocktake_id, place_id: i64, supplier_id: Option<i64>, started_at: i64, units: Vec<Value> }`.
  - `AppCore::stocktake_get() -> Option<StocktakeDraft>`, `stocktake_new(place_id, supplier_id) -> Result<StocktakeDraft, Shown>`(초안이 있으면 `Err(stocktake_exists, "하던 재고조사가 있어요. [끝내기]하거나 버려 주세요")`), `stocktake_begin_scan()`, `stocktake_attach(scan) -> Result<StocktakeDraft, Shown>`(2,000 넘으면 `Err(too_many, "한 번에 2,000대까지예요")`이고 그대로), `stocktake_finish() -> Result<Value, Shown>`(초안 없음 `empty` `찍은 폰이 없어요`; 열쇠 `key_for(Some(stocktake_id))`), `stocktake_drop()`, `stocktake_last() -> Option<Value>`.
  - `pub fn stocktake_lines(result: &Value) -> Value` → `{counts, pending, changed, groups:[{title, note, lines, numbers}]}`(묶음: `없는 것 n`, `확인 대기 n`, `고객분출 n`(`note` `고객분출은 매장에 없어도 돼요`), `오는 중 n`, `남는 것 n`. 빈 묶음은 빼요).
  - 명령 `inv_stocktake_get`·`inv_stocktake_new({placeId, supplierId})`·`inv_stocktake_begin_scan`·`inv_stocktake_attach({scan})`·`inv_stocktake_finish`·`inv_stocktake_drop`·`inv_stocktake_last`.
  - 첫 화면 단추 `btn-stocktake` `재고조사`(받을 이동 다음), 화면 `<main id="inv-stocktake">`(위치 고르기(기본 근무 위치)·거래처 고르기(`전체` + 목록)·`#stocktake-count` `찍은 수 n`·[찍기]/[더 찍기]·[끝내기]·[버리기](두 번)·결과 `#stocktake-result`·[남는 것 처리]).
- [ ] **Step 1: 실패하는 시험을 써요**
  - `new_attach_dedupes_and_caps`: 같은 번호 두 번 → 한 번; 2,001대째 → `too_many`, 초안 그대로; 초안이 있는데 `stocktake_new` → `stocktake_exists`.
  - `finish_body_exact`: 몸의 열쇠가 정확히 `stocktake_id, place_id, supplier_id, started_at, units`; `started_at` = 만들 때의 `server_now_ms()`; 200 → 초안 없음, `stocktake_last()`가 그 답.
  - `finish_offline_keeps_draft`: 닫힌 주소 → `Err(offline)`, 초안 그대로.
  - `shared_uses_stocktake_key`: `keys.batch[stocktake_id]`가 있으면 그 열쇠로 보내요(`Authorization`).
  - `stocktake_line_texts`: 약속 2-7 본보기 → `counts == "기록 190대 중 찍힘 183 · 없는 것 7 · 남는 것 2"`, `pending == "확인 대기 찍힘 4 · 안 찍힘 1"`, `changed == "조사 중에 바뀐 폰 1대(찍기를 시작한 뒤 판매·이동됨)"`, 없는 것 한 줄 `0000009 · {모델} · 재고 · 입고 12/1`, 남는 것 한 줄 `TESTSN0002 · 다산 재고`, 남는 것 묶음의 `numbers`에 `{brand:"apple", number:"TESTSN0002"}`.
  - **시험 서버** `stocktake_against_server`: 김시험(창동)이 `0000001`·`0000002` 입고·확인 → 조사에서 `0000001`과 `0000009`를 찍고 끝내기 → `counts.expected == 2`, `seen == 1`, `missing == 1`, `extra == 1`.
  - e2e `27. 재고조사`: [재고조사] → [찍기] → `찍은 수 2` → [끝내기] → 결과 글과 `BAD`(모델 펫네임)가 글자 그대로 → [남는 것 처리] → `inv_act_set`의 번호가 남는 것 번호이고 `inv-act`가 보여요; `scan_for = 'stocktake'`로 열면 `inv_stocktake_attach`가 불려요.
- [ ] **Step 2~4**: 같은 방식.
- [ ] **Step 5: 커밋** — 제목 `feat(app): 재고조사`

### Task 8: 0.2.0 판과 마무리

**Files:**
- Modify: '정해 둔 것'의 판 번호 곳들, 필요하면 `inventory/Cargo.lock`(판 글자만), `ui/inv/intake.js`(미리 검사 요약에 `예전에 나감 n대`, 약속 2-6)

- [ ] **Step 1: 실패하는 시험을 써요** — `t02_http.rs`·`t04_login.rs`·`t07_outbox.rs`·`t10_more.rs`의 판 글자를 `0.2.0`으로, `fake-tauri.js`의 `version`을 `0.2.0`으로 바꿔요. 입고 미리 검사의 가짜 `counts`에 `out_before: 1`을 넣고 e2e가 요약에서 `예전에 나감 1대`를 봐요.
- [ ] **Step 2: 실패를 봐요** — Run: 앱 논리 전체 · Expected: 바꾼 시험 FAIL(`0.1.0`을 보냄).
- [ ] **Step 3: 판을 올려요** — 남은 곳 모두. `intake.js` 요약(지금 `예전에 반려 n대` 옆)에 `예전에 나감 n대`를 더해요. 잠금 파일은 `goodphone-client`·`goodphone-inventory` 판 글자 줄만 바뀌는지 `git diff inventory/Cargo.lock`으로 봐요.
- [ ] **Step 4: 다 돌려요** — Run: 앱 논리 전체 · 정적 · `node ui-test/ui.e2e.cjs` · 서버 전체 · `cd inventory/server && cargo fmt --check` · 출퇴근(`cd attendance && node --test test/*.test.js`) · 안드로이드 컴파일 확인 `GOODPHONE_INV_URL=https://inv.example.com bash inventory/scripts/build-apk.sh --arm64`(백그라운드, 로그는 스크래치 폴더) · Expected: 모두 통과, `UI E2E 통과`, APK 이름 `…-0.2.0-64bit.apk`와 크기 7,400,000바이트 이하(이 APK는 시험 주소라 사장님께 드리지 않아요).
- [ ] **Step 5: 커밋** — 제목 `feat(app): 판 0.2.0`
