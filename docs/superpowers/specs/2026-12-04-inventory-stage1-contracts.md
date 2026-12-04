# 굳폰 재고 1단계 약속 문서: 주고받는 모양

2026-12-04 · 서버(`inventory/server`) · 출퇴근 입구(`attendance/Code.gs`) · PC 화면 · 앱 0.1.0을 따로 만들어도 서로 맞게 하려는 문서예요.
기준은 승인된 1단계 설계 [`2026-12-03-inventory-stage1-server-design.md`](2026-12-03-inventory-stage1-server-design.md)(아래 '설계')예요.

- 괄호 안 숫자 (4-5)는 설계의 절이에요. 설계와 이 문서가 다르면 설계가 맞고, 이 문서를 고쳐요.
- **[정함]** = 설계에 없어서 부품이 맞물리도록 여기서 정한 것(가장 작은 쪽으로 골랐어요). 바꾸려면 이 문서부터 고쳐요.
- 예시 값은 모두 지어낸 것이에요(이름 `김시험`·`박시험`, 번호 `0000001`·`TESTSN0001`, 거래처 `시험거래처`).

## 0. 규칙

### 0-1. 값 쓰는 법

| 무엇 | 규칙 |
|---|---|
| JSON 칸 이름 | 영어 snake_case. 설계 10장의 `adminPin`은 여기서 `admin_pin`이에요. 색상은 스캐너와 같게 `colour` |
| 고르는 값 | 영어 소문자. 화면에 띄울 한국어는 1장 표 |
| 때 | `_at`으로 끝나는 칸. 1970-01-01 UTC부터의 밀리초(정수) |
| 날짜 | `_date`로 끝나는 칸. 한국 날짜 `"YYYY-MM-DD"`(윈도우 시간대와 상관없이 UTC+9, 11-5) |
| 돈 | 원 단위 정수 |
| 묶음 번호 `batch_id` | UUID v4(소문자, 하이픈). 앱이 입고 초안을 만들 때 정해서 미리 검사와 등록에 같이 써요(5-1) |
| 사진 이름 `sha256` | JPEG 파일 바이트의 SHA-256, 소문자 16진수 64자(5-5) |
| 서버 안 번호 | `unit_id`·`model_id`·`supplier_id`·`place_id`·`device_id`·`event_id`는 정수 |
| 브랜드 `brand` | `apple`(아이폰) · `samsung`(갤럭시). 스캐너의 `"아이폰"`·`"갤럭시"`는 앱이 바꿔서 보내요 |
| 번호 `number` | 폰클 번호(대문자). 아이폰 일련번호 10자리(옛 모델 12자리), 갤럭시 숫자 7자리(9-1) |
| 비밀번호 | 늘 JSON 문자열(앞자리 0이 사라지지 않게) |
| 없는 값 | `null`과 '칸이 없음'은 같은 뜻이에요. 받는 쪽은 모르는 칸을 무시해요 |

### 0-2. 주소 · 로그인 · 머리글
- 앱 API는 `/api/v1/…`, PC API는 `/pc/api/…`, PC 사진은 `/pc/photos/…`예요(9-4). PC 화면은 서버와 같은 exe에 들어 있어서 판이 늘 같아요. 그래서 PC 쪽에는 버전을 붙이지 않아요.
- 앱 요청: `Authorization: Bearer <열쇠>` + `X-Gp-App-Version: 0.1.0` + `User-Agent: goodphone-inventory/0.1.0 (Android)`(9-4, 12장).
- PC 요청: 쿠키 `__Host-gp_pc`(HttpOnly, Secure, SameSite=Strict, Path=/). 바꾸는 요청(GET·HEAD가 아닌 것)은 `Origin`이 서버의 공개 주소와 **정확히** 같아야 해요. 아니면 403 `bad_origin`(9-4, 11-2). PC 화면은 CSP `default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'`로 나가요. 인라인 스크립트 없이 만들고, 서버에서 온 글은 `textContent`로만 그려요(9-4).
- 로그인 없이 되는 것은 `GET /api/v1/hello`와 로그인 주소들뿐이에요(11-6).
- `/api/v1`과 `/pc/api`의 **모든 응답**(실패 포함)에 머리글 `X-Gp-Epoch`(DB 판 번호, 5-4)와 `X-Gp-Now`(서버 시각 ms, 4-5)를 붙여요. 앱은 응답을 받은 순간의 `X-Gp-Now − 폰 시각`을 '폰 시계 차이'로 적어 둬요.
- 본문은 `application/json; charset=utf-8`이에요. CORS 머리글은 보내지 않아요(앱은 러스트에서, PC는 같은 주소에서 불러요).

### 0-3. 실패 모양
- HTTP 상태 + `{"error":{"code":"snake_case","message":"화면에 그대로 띄울 한국어 한 줄", …코드마다 더 주는 칸}}`. 코드는 1-10 표가 전부예요. 성공은 200과 JSON 객체예요.
- 앱은 `code`로 갈라요. 보내기 대기(5-4)는 이렇게 나눠요: **200이고 모양이 맞는 JSON = 받음** · **4xx = 고칠 것 있음**(사람이 열어 봐요) · **429·5xx·연결 실패·JSON이 아닌 답 = 보내는 중**(저절로 다시).

### 0-4. 버전
- v1은 칸을 **더하기만** 해요(칸의 종류와 뜻은 안 바꿔요). 깨지는 바꿈이 필요하면 `/api/v2`를 옆에 만들고 v1은 그대로 받아요(9-4).
- 판 번호는 `숫자.숫자.숫자`이고 숫자로 견줘요. 서버 설정 `min_app_version`보다 낮은 앱은 `hello`만 되고 나머지는 403 `app_too_old`("앱을 업데이트해 주세요")예요. 보내기 대기는 폰에 그대로 남아요. **[정함]** 설계는 '알려 준다'까지만 있어요. 꼭 올려야 할 때만 올리는 값이라 서버가 막아야 뜻이 있어요.

### 0-5. 크기 한도

| 무엇 | 한도 | 넘으면 |
|---|---|---|
| JSON 요청 | 1MB(9-4) | 413 `too_large` |
| 사진 | 8MB, JPEG만(5-5) | 413 `too_large` · 400 `photo_bad` |
| 한 묶음 · 한 번의 미리 검사 | 500대 **[정함]**(1MB 안에 들어오고 큰 설계의 '한 번에 200대'보다 넉넉해요) | 400 `bad_request` |
| 한 대에 붙는 사진 | 4장 **[정함]**(아무 파일이나 쌓이지 않게, 5-5) | 400 `bad_request` |
| PC 번호 찾기 · 붙여넣기 | 500줄 **[정함]** | 400 `bad_request` |
| 글 칸 | 사유·비고 200자, 이름 60자, 송장번호 40자 **[정함]** | 400 `bad_request` |

### 0-6. 두 번 보내도 되는 것

| 요청 | 규칙 |
|---|---|
| `POST batches` | 같은 `batch_id`가 이미 들어와 있으면 본문을 보지 않고 처음 결과를 돌려줘요(5-3). 막혀서 안 받은 묶음은 저장되지 않아서, 고쳐서 같은 `batch_id`로 다시 보내면 새로 검사해요 |
| `POST check` | 몇 번 불러도 같은 답. 관찰 기록은 (`batch_id`, 번호)마다 한 번만(9-5) |
| `PUT photos` | 같은 사진은 한 번만 저장하고, 다시 와도 200 |
| 로그인 | 멱등이 아니에요(틀림을 세요). 앱은 응답을 못 받았다고 저절로 다시 보내지 않아요 |
| PC의 확인·반려·빼기·되돌리기 | 상태가 이미 바뀌었으면 409 `bad_state`(두 번 되지 않아요) |
| 출퇴근 입구 | 같은 `req`는 틀림을 한 번만 세요(3-1) |

## 1. 낱말 표

### 1-1. 역할 `role` (4-1)

| 값 | 화면 글 | 어떻게 정해지나 | 어디서 |
|---|---|---|---|
| `staff` | 직원·점장 | 출퇴근 명단의 재직 직원(점장도 1단계에선 같아요) | 앱 |
| `office` | 개통실 | 서버 설정 `office_names`에 이름이 있는 사람 | 앱 + PC |
| `admin` | 관리자 | 출퇴근 관리자 비밀번호로 PC에 로그인한 사람 | PC |

기록의 `actor.role`에는 서버가 스스로 한 일을 뜻하는 `system`도 있어요(시험 묶음을 6시간 뒤 반려, 9-2).

### 1-2. 한 대의 상태 `state` (9-2)

| 값 | 화면 글 | 1단계 | 살아 있는 상태 |
|---|---|---|---|
| `pending` | 확인대기 | 씀 | 예 |
| `stock` | 재고 | 씀 | 예 |
| `transit` | 이동중 | 2단계 | 예 |
| `customer_out` | 고객분출 | 2단계 | 예 |
| `out` | 나감 | 2단계 | 아니요 |
| `rejected` | 반려 | 씀 | 아니요 |

살아 있는 상태에서 같은 (`brand`, `number`)는 하나뿐이에요(시험 묶음은 빼고). 1단계 화살표: 등록 → `pending` · 확인 `pending → stock` · 빼기·반려 `pending → rejected` · 확인 취소 `stock → pending` · 반려 취소 `rejected → pending`.

### 1-3. 묶음 상태 (6-2, 9-2) — 안의 폰으로 정해요

| 값 | 화면 글 | 언제 |
|---|---|---|
| `pending` | 확인 대기 | `pending` 폰이 하나라도 있음 |
| `confirmed` | 확인 | `pending`이 없고 `stock` 폰이 있음 |
| `rejected` | 반려 | 모든 폰이 `rejected` |

### 1-4. 표시

| 어디 | 값 | 화면 글 | 설계 |
|---|---|---|---|
| 묶음 `flags[]` | `place_guess` | 짐작(찍은매장이 비어 소속으로) | 4-5 |
| | `place_changed` | 매장 바꿈 | 4-5 |
| | `no_attendance` | 출근 기록 없음 | 4-5 |
| | `phone_clock` | 폰 시계 | 4-5 |
| | `test` | 시험 | 9-2 |
| 묶음 `marks{}`(PC만, 세는 값) | `carrier_unknown` | 통신사 모름 n대 | 6-3 |
| | `new_model` · `manual` | 새 모델 n · 손입력 n | 6-1 |
| | `photos_have` / `photos_want` | 사진 n/n | 6-1 |
| | `cost_wait` | 원가 대기 n | 7 |
| 한 대 | `read`가 `manual`·`corrected` | 손입력 | 5-1 |
| | `defect: true` | 불량(아니면 정상) | 5-1 |
| | `cost: null`(PC만) | 원가 대기 | 7 |
| | `model: null` | 새 모델 | 5-2 |
| 사진 `status`(PC만) | `stored` · `waiting` · `lost` | 받음 · 올라오는 중 · 사진 없어짐 | 5-5 |

### 1-5. 번호를 읽은 방식 `read` (9-3)

| 값 | 화면 글 | 스캐너 `source` | `raw`·`format` |
|---|---|---|---|
| `auto` | 자동 | `"자동"` | 있음 |
| `photo` | 사진 | `"사진"` | 있음 |
| `manual` | 직접 | `"직접"` | 없음 |
| `corrected` | 고침 | `"고침"` | 없음(`original_number`에 처음 읽힌 번호) |

### 1-6. 그 밖의 고르는 값

| 칸 | 값(화면 글) | 설계 |
|---|---|---|
| 받은 방식 `receive_method` | `parcel`(택배) · `quick`(퀵) · `direct`(직접) · `other`(기타) | 5-1 |
| 통신사 `carrier` | 서버 설정 `carriers` 목록의 글 그대로(처음 값 `SKT`·`KT`·`LG U+`·`자급제`) 또는 `unknown`(모름). 목록에서 뺀 값이 이미 붙은 폰은 그대로 둬요 | 6-3 |
| 결제 `payment` | 서버 설정 `payment_methods` 목록의 글(처음 값 `여신`) | 7 |
| 입고가 정하는 법 `cost_rule` | `release_price`(출고가) · `cost_wait`(원가 대기) | 7 |
| 모델이 어디서 왔나 `model_source` | `table`(서버 표) · `app_guess`(앱 추측) · `new`(새 모델) | 6-2 |
| 열쇠 종류 `kind` | `gtin`(상품 바코드) · `label_key`(라벨 열쇠) · `code`(모델 코드) | 6-3 |
| 사진 종류 `kind` | `label`(라벨 사진) · `marked`([사진으로 읽기] 표시 사진) | 5-5 |
| 사진 답 `action` | `send`(보내기) · `later`(나중에) · `skip`(안 보내도 됨) | 5-5 |
| 기기 종류 `kind` | `app`(폰) · `pc`(브라우저) | 9-3 |
| 기기 상태 `state` | `approved`(승인) · `pending`(대기) · `rejected`(거절) · `released`(해제). `shared: true` = 공용 폰 | 9-3 |
| 열쇠 범위 `scope` | `device`(기기) · `batch`(묶음 하나) · `pc`(PC) | 9-3 |
| 보내기 대기(앱 안) | `sending`(보내는 중) · `needs_fix`(고칠 것 있음) · `received`(받음) | 5-4 |

### 1-7. 미리 검사 판정 `verdict` (5-2)

| 값 | 화면 글 | 등록 |
|---|---|---|
| `new` | 새로 들어옴 | 됨 |
| `blocked` | 막힘(이미 살아 있는 상태에 있음) | 빼야 됨 |
| `blocked_other_model` | 같은 번호 다른 모델?(막힘 + 관찰 기록) | 빼야 됨 |
| `rejected_before` | 예전에 반려(알림만) | 됨 |
| `out_before` | 예전에 나감(2단계부터 나와요) | 2단계 |
| `invalid` | 번호 규칙에 안 맞음(9-1) | 안 됨 |

### 1-8. 기록 종류 `kind` (9-5)

| 값 | 화면 글 | 앱에 가나(7장, 8장) |
|---|---|---|
| `batch_registered` | 등록 | 가요 |
| `batch_confirmed` | 확인 | 가요 |
| `unit_removed` | 빼기 | 가요 |
| `batch_rejected` | 반려 | 가요 |
| `undone` | 되돌림(확인 취소·반려 취소) | 가요 |
| `batch_edited` · `unit_edited` | 묶음 고치기 · 폰 고치기(전 값 → 새 값) | 안 가요 |
| `model_bound` | 모델 이름 붙이기(열쇠) | 안 가요 |
| `price_set` · `cost_set` · `payment_set` | 출고가 · 입고가 · 결제 | 안 가요 |
| `device_approved` · `device_rejected` · `device_released` · `device_shared` | 폰 승인 · 거절 · 해제 · 공용 | 안 가요 |
| `pc_login` | PC 로그인 | 안 가요 |
| `settings_changed` | 설정 바꿈(설정·위치·짝 맞춤·거래처·모델 표) | 안 가요 |
| `obs_same_number_other_model` | 관찰 기록: 같은 번호 다른 모델? | 안 가요 |

앱에 가는 기록은 칸도 정해져 있어요: `at`·`kind`·`actor`(표시 이름)·`place_name`·`reason`뿐이에요(7장).

### 1-9. 입구가 서버에 답하는 연결 상태 `door.state` (10장)
`ok` · `bad_key`(키 틀림) · `not_active`(재고 서버 아님) · `old_deploy`(웹 페이지·'함수를 찾을 수 없음' → 새 버전으로 배포) · `access_setting`(구글 로그인 화면 → 웹 앱 액세스 설정) · `quota`(사용량 초과, 다음 날 풀림) · `unreachable`(연결 안 됨). 뒤의 넷은 JSON이 아닌 답을 서버가 나눠 본 값이에요.

### 1-10. API 실패 코드 (앱·PC 공통, 9-4)

| `code` | HTTP | 언제 | 더 주는 칸 |
|---|---|---|---|
| `bad_request` | 400 | 모양이 틀림, 한도 넘음(0-5), 한 묶음에 같은 번호가 두 번 | |
| `bad_number` | 400 | 번호 규칙에 안 맞는 번호가 있음(9-1) | `units[]` |
| `bad_carrier` | 400 | 통신사가 없거나 목록에 없는 값(5-3) | `units[]` |
| `photo_bad` | 400 | JPEG가 아님, 내용의 SHA-256이 이름과 다름(5-5) | |
| `pin_too_short` | 400 | PC 개통실 로그인: 숫자 6자리가 아님(4-4) | |
| `unauthorized` | 401 | 열쇠·쿠키·대기표가 없거나 끝났거나 끊김(해제, 세대 값 바뀜) → 다시 로그인 | |
| `bad_credentials` | 401 | 이름이나 비밀번호가 맞지 않음 | |
| `forbidden` | 403 | 그 역할이나 그 열쇠로는 안 되는 일 | |
| `need_person` | 403 | 공용 폰의 사람 없는 열쇠로 사람이 필요한 일을 함 → 이름·비밀번호 | |
| `app_too_old` | 403 | 최소 앱 버전보다 낮음(0-4) | `min_app_version` |
| `bad_origin` | 403 | PC: `Origin`이 서버 주소와 다름 | |
| `dup_name` | 403 | "같은 이름이 둘 있어요. 사장님께 말해 주세요"(4-2) | |
| `no_pin` | 403 | 출퇴근 비밀번호가 아직 없음(글은 입구가 준 4-2의 문장 그대로) | |
| `weak_admin_pin` | 403 | 관리자 비밀번호가 맞지만 너무 쉬움(4-4) | |
| `device_owned` | 403 | "이 폰은 ○○ 님 폰으로 등록돼 있어요. …"(4-3) | |
| `device_rejected` | 403 | 관리자가 그 폰·브라우저를 거절함 | |
| `own_batch` | 403 | 내가 등록한 묶음을 내가 확인하려 함(4-1) | |
| `not_found` | 404 | 그런 묶음·폰·사진·모델이 없음 | |
| `not_working` | 409 | "출근부터 찍어 주세요"(30분 안에 도착한 묶음, 4-5) | |
| `place_unmapped` | 409 | "출퇴근 매장 '○○'이 재고 위치와 이어지지 않았어요"(4-5) | `store` |
| `batch_blocked` | 409 | 막힌 번호가 있어 묶음 전체를 안 받음(5-3) | `units[]` |
| `bad_state` | 409 | 지금 상태에서는 안 되는 일(재고를 다시 확인, 반려를 확인 등) | |
| `confirm_blocked` | 409 | [확인] 조건이 안 됨(6-2) | `blockers[]` |
| `key_bound` | 409 | 그 열쇠가 이미 다른 모델에 붙어 있음(6-3) | `keys[]` |
| `number_alive` | 409 | 반려 취소: 그 번호가 다른 곳에 살아 있음(6-4) | `units[]` |
| `photo_not_wanted` | 409 | 어느 묶음도 기다리지 않는 사진(5-5) | |
| `too_large` | 413 | JSON 1MB, 사진 8MB를 넘음 | |
| `login_locked` | 429 | 잠김: (이름, 기기) 5번 → 10분, 주소마다 1시간 20번 → 1시간, 입구의 상한(4-2, 4-4) | `retry_after_s` |
| `attendance_down` | 503 | 출퇴근 연결이 안 되고 대신 쓸 같은 날 값도 없음(4-5) | |
| `not_active` | 503 | "이 PC는 더 이상 재고 서버가 아니에요"(11-4). 쓰기 멈춤 | |
| `moving` | 503 | 옮기는 중(읽기는 되고 쓰기만 503, 11-4) | |
| `clock_wrong` | 503 | "서버 시계가 틀려요"(1시간 넘게 다름, 11-5). 쓰기 멈춤 | |
| `disk_low` | 503 | 남은 디스크 2GB 아래라 사진을 미룸(11-5) | `retry_after_s` |
| `busy` | 503 | 잠깐 뒤 다시(업데이트로 다시 뜨는 중 등) | |

- `units[]`의 한 줄은 `{brand, number, verdict, message}`에 막힌 번호면 `where{state, place_name, in_date}`가 더 와요. `blockers[]`의 값은 `own_batch`·`supplier_missing`·`model_missing`·`carrier_unknown`·`not_pending`이에요.
- 404와 413은 설계 9-4의 상태 목록(400·401·403·409·429·503)에 없어요. **[정함]** 없는 것과 큰 것을 가리는 보통 상태라서 더했어요.
- 이름이 명단에 없음·퇴사·`예시직원`·비밀번호 틀림은 모두 `bad_credentials` 하나로 답해요. **[정함]** 이름이 명단에 있는지 드러나지 않게요(4-2가 이름 목록을 안 띄우는 까닭과 같아요).

### 1-11. 출퇴근 입구 실패 코드 (10장)

| `code` | 언제 | 틀림으로 세나(3-5) |
|---|---|---|
| `bad_key` | 키가 틀림 | 키 틀림으로만 |
| `bad_request` | 칸이 빠짐, 모양이 틀림, 크기 넘음, 빈 비밀번호 | 아니요 |
| `unknown_op` | 모르는 `op` | 아니요 |
| `not_active` | `server`가 지금 재고 서버가 아님 | 아니요 |
| `no_such_name` | 명단에 없음·퇴사 | 아니요 |
| `sample_name` | `예시직원` | 아니요 |
| `dup_name` | 재직 중 같은 이름이 둘 | 아니요 |
| `no_pin` | 비밀번호가 아직 없음. `msg`는 4-2의 문장 | 아니요 |
| `bad_pin` | 비밀번호 틀림 | **예**: (이름, 세대 값)마다 |
| `name_locked` | 그 이름이 1시간 막힘. `retry_after_s`가 같이 와요 | 아니요(확인도 안 해요) |
| `bad_admin_pin` | 관리자 비밀번호 틀림 | **예**: 네 기능을 합쳐서 |
| `weak_admin_pin` | 맞지만 쉬운 관리자 비밀번호(`weakAdminPin_`) | 아니요 |
| `admin_locked` | 관리자 확인이 1시간 막힘. `retry_after_s` | 아니요 |
| `bad_alert_code` | 목록(1-12)에 없는 알림 `code` | |
| `bad_backup_id` | 백업 이름이 규칙·날짜·판 번호와 안 맞음(4-7) | |
| `bad_hash` | 조각의 SHA-256이 다름 | |
| `parts_missing` | 조각이 덜 옴. `missing[]`이 같이 와요 | |
| `quota_day` | 하루 받는 양 상한을 넘음 | |
| `no_backup` · `no_update` | 그 백업·조각·판이 없음 | |
| `not_owner` | 폴더·파일이 사장님 것이 아님(확인이 안 될 때도, 10장) | |
| `bad_status_field` | 상태에 허락되지 않은 칸이나 글(4-8) | |
| `no_public_url` | 공개 주소를 아직 모름 | |
| `internal` | 그 밖의 오류(드라이브 오류 포함). 잡지 못한 오류도 JSON으로 답해요 | |

### 1-12. 알림 코드와 텔레그램 글 (10장, 17장)
글은 입구가 `code`로 만들어요(서버는 글을 못 보내요). 모든 글 끝에 `(코드: <code>)`를 붙여요. 설계에 글이 있는 것은 그대로이고, 나머지 글과 하루 상한은 **[정함]**이에요(17장이 만드는 사람에게 맡긴 것).

**서버가 `alert`로 보내는 것**

| `code` | 서버가 보내는 때 | 칸 | 글 | 하루 상한 |
|---|---|---|---|---|
| `login_fail_name` | 한 이름이 하루 10번 넘게 틀림(4-2) | `name`, `n` | 재고 로그인: {name} 님 이름으로 오늘 비밀번호를 {n}번 틀렸어요. 누가 맞혀 보는 중일 수 있어요. | 이름마다 2 |
| `login_fail_all` | 전체가 1시간에 50번 넘게 틀림(4-2) | `n` | 재고 로그인: 최근 1시간에 비밀번호를 {n}번 틀렸어요. 누가 맞혀 보는 중일 수 있어요. | 4 |
| `admin_fail` | 관리자 비밀번호 틀림이 하루 5번을 넘음(4-4) | `n` | 재고 PC 화면: 관리자 비밀번호를 오늘 {n}번 틀렸어요. | 3 |
| `new_browser` | 새 브라우저에서 개통실·관리자 로그인이 됨(4-4) | `name` | 재고 PC 화면: 새 브라우저에서 {name} 님이 로그인했어요. | 10 |
| `disk_low` | 남은 디스크가 2GB 아래(11-5) | `n`(MB) | 재고 서버 PC의 디스크가 {n}MB밖에 안 남았어요. | 1 |

`name`은 명단의 이름이거나 `관리자`일 때만 글에 넣어요(아무 글이나 끼워 넣지 못하게). `n`은 0~99999의 정수예요.

**입구가 스스로 보내는 것**(`invWatch_`, 서버가 부르지 않아요)

| `code` | 언제 | 글 | 상한 |
|---|---|---|---|
| `pc_down` | 지금 재고 서버의 `hello`가 30분 넘게 없음 | 재고 서버 PC가 꺼졌거나 인터넷이 끊긴 것 같아요 | 6시간에 한 번 |
| `pc_back` | 그 뒤 다시 옴 | 재고 서버가 다시 연결됐어요 | 꺼짐 알림 하나에 한 번 |
| `tunnel_down` | PC는 살아 있는데 1시간마다 열어 보는 공개 주소가 안 열림 | 재고 서버는 켜져 있는데 밖에서 주소가 안 열려요. 연결 프로그램을 확인해 주세요 | 6시간에 한 번 |
| `backup_stale` | 다 모인 전체 백업(`backup_done`)이 36시간 넘게 없음(설계의 '하루 넘게'에 늦는 날의 여유) | 재고 백업이 하루 넘게 안 됐어요 | 하루 한 번 |
| `sac_on` | 상태의 `smart_app_control`이 `off`가 아님 | 재고 서버 PC의 스마트 앱 컨트롤이 켜졌어요. 꺼 주세요(다음 시작부터 서버가 막혀요) | 하루 한 번 |
| `drive_low` | 드라이브 남은 공간이 1GB 아래 | 구글 드라이브 남은 공간이 1GB 아래예요. 재고 백업이 멈출 수 있어요 | 하루 한 번 |
| `clock_off` | 상태의 `clock_offset_ms`가 5분을 넘음 | 재고 서버 PC 시계가 {n}분 틀려요 | 하루 한 번 |
| `not_active` | 지금 재고 서버가 아닌 서버 번호가 옴 | 재고 서버가 아닌 PC가 연결하고 있어요. 새 PC를 설치하는 중이 아니면 확인해 주세요 | 하루 2번 |
| `admin_locked` | 관리자 비밀번호 틀림이 1시간 10번을 넘음 | 재고용 관리자 비밀번호를 1시간에 10번 넘게 틀려서 1시간 동안 막았어요 | 하루 3번 |

## 2. 앱 · PC HTTP API v1

### 2-1. 앱 `/api/v1` 한눈에

| 주소 | 누가 부르나 | 멱등 | 설계 |
|---|---|---|---|
| `GET hello` | 누구나 | 읽기 | 9-4 |
| `POST login` · `POST login/wait` | 누구나(이름·비밀번호 / 대기표) | 아니요 / 읽기 | 4-2, 4-3 |
| `GET me` · `GET lists` · `POST logout` | 열쇠가 있으면(공용 폰의 사람 없는 열쇠도) | 됨 | 4-5, 5-1 |
| `GET lookup?n=` | 위와 같아요(출근 전에도 돼요, 4-1) | 읽기 | 8 |
| `POST check` | 사람이 있는 열쇠(`staff`·`office`) | 됨 | 5-2 |
| `POST batches` | 사람이 있는 열쇠. `batch` 범위 열쇠는 그 묶음만. 영수증 다시 보내기는 어떤 열쇠든 | 됨(같은 `batch_id`) | 5-3, 5-4 |
| `GET batches/{batch_id}/photos` · `PUT photos/{sha256}` | 열쇠가 있으면 | 됨 | 5-5 |
| `GET batches/recent` | 사람이 있는 열쇠 | 읽기 | 5-6 |

- 관리자는 앱에 로그인하지 않아요(4-1). 사람이 필요한 주소를 사람 없는 열쇠로 부르면 403 `need_person`이에요.
- **앱 응답에 절대 없는 칸 이름**(7장, 9-4, 13장의 시험이 이 목록으로 봐요): `cost`·`payment`·`release_price`·`cost_rule`·`default_payment`·`cost_wait`·`marks`·`data`·`before`·`after`. 기록은 1-8의 '가요' 다섯 가지와 정해진 칸만 가요.

### 2-2. `hello` · 로그인 · `me` · `lists`

```jsonc
GET /api/v1/hello → {"server_version":"0.1.0","min_app_version":"0.1.0","now":1796360703000,"epoch":"5f3a9c0e1b2d4f6a8c7e9d0b1a2f3c4d"}

POST /api/v1/login  {"name":"김시험","pin":"0420","install_id":"3d6f0a52-1c7b-4e8a-9f10-aa00bb11cc22","device_model":"SM-A000X","batch_id":null}
→ {"status":"ok","token":"gp1_…","me":{ …GET me와 같은 모양… }}
→ {"status":"pending","wait_ticket":"gw1_…","message":"관리자 승인을 기다리고 있어요"}

POST /api/v1/login/wait  {"wait_ticket":"gw1_…"}  → {"status":"pending"} 또는 위의 "ok" 모양        (30초마다, 4-3)
POST /api/v1/logout → {}        (그 열쇠를 지워요. 보내기 대기가 비었는지는 앱이 봐요, 4-3)
```

- `install_id`(설치 번호)는 앱이 처음 켤 때 만든 UUID v4예요 **[정함]**. 이름은 빈칸을 모두 빼고 맞춰요(입구가 해요, 3-2). 서버는 입구가 돌려준 명단의 이름을 써요.
- 서버는 입구 `login`으로 확인하고(비밀번호는 저장도 기록도 안 해요), 그 폰의 형편에 따라 아래처럼 답해요(4-3).

| 그 폰(`install_id`)이 | 결과 |
|---|---|
| 처음 보는 폰(해제·거절된 폰 포함)이고 그 사람의 승인된 폰이 없음 | 바로 그 사람 폰(`approved`) → `ok`, `device` 범위 열쇠 |
| 처음 보는 폰인데 그 사람의 승인된 폰이 이미 있음 | `pending` → 대기표. 관리자가 [승인]하면 `login/wait`가 `ok`를 줘요 |
| 그 사람의 승인된 폰 | `ok` |
| 다른 사람의 승인된 폰 | 403 `device_owned` |
| 공용 폰이고 `batch_id`를 보냄 | `ok`, `batch` 범위 열쇠(그 묶음 하나에만. 폰 승인 없이, '내 폰' 자리도 안 차지해요) |
| 공용 폰이고 `batch_id`가 없음 | `ok`, 사람 없는 `device` 범위 열쇠 **[정함]**(공용 폰의 열쇠가 끝났을 때 다시 여는 길) |

- 실패: 401 `bad_credentials` · 403 `dup_name`·`no_pin`·`device_owned` · 429 `login_locked`(`retry_after_s`) · 503 `attendance_down`. 틀림은 (이름, `install_id`)마다 세요(처음 보는 기기도 자기 칸, 4-2).
- 대기표는 24시간이에요 **[정함]**. 끝나면 401이고 다시 로그인해요(그사이 승인됐으면 바로 `ok`). 거절됐으면 403 `device_rejected`.

```jsonc
GET /api/v1/me →
{"person":{"name":"김시험","gen":"9c1f0a7b3e5d4c2a8f6e1d0b9a7c5e3f","role":"staff","home_store":"다산","display":"다산 김시험 · 창동","test":false},
 "device":{"device_id":12,"shared":false},
 "session":{"scope":"device","batch_id":null,"expires_at":1801544700000},
 "work":{"working":true,"place_id":3,"place_name":"창동","store":"창동","guess":false,"unmapped":false,"source":"live","as_of":1796360100000},
 "default_place_id":null}
```

- 공용 폰의 사람 없는 열쇠면 `person`과 `work`가 `null`이에요. `gen`(사람 세대 값)은 앱이 보내기 대기의 묶음마다 같이 적어 두는 값이에요(4-3).
- `work.source`: `live`(지금 물었거나 10분 안에 받은 답) · `cached`(출퇴근 연결이 안 돼서 같은 날 남긴 값) · `none`(그것도 없음, `working`은 `null`)(4-5).
- `working:false`면 앱이 "출근부터 찍어 주세요", `guess:true`면 "근무 매장: 창동(출근 위치가 없어 소속으로)"를 보여요. `unmapped:true`면 `place_id`가 `null`이고 "출퇴근 매장 '○○'이 재고 위치와 이어지지 않았어요"예요(4-5).
- `display`는 서버가 만들어요: `소속매장 이름`, 근무 위치가 소속의 위치와 다르면 뒤에 ` · 근무위치`(4-5). `office`의 `default_place_id`는 출근했으면 근무 위치, 아니면 본점이에요(5-1).

```jsonc
GET /api/v1/lists →
{"suppliers":[{"supplier_id":4,"name":"시험거래처","default_carrier":"SKT"}],
 "receive_methods":["parcel","quick","direct","other"],"carriers":["SKT","KT","LG U+","자급제"],
 "places":[{"place_id":1,"name":"본점"},{"place_id":3,"name":"창동"}]}
```

- 사용 중인 것만, 화면에 보일 순서대로 줘요. 거래처는 이름과 기본 통신사만 가요(7장, 5-1). `places`는 개통실의 위치 고르기와 직원의 [매장이 달라요]에 써요(9-4).

### 2-3. 폰 한 대의 칸 (`check`와 `batches`가 같이 써요)

| 칸 | 값 | 뜻 |
|---|---|---|
| `brand` · `number` | 0-1 | 한 대의 열쇠(9-1). 한 묶음에 같은 것이 두 번 있으면 400 **[정함]**(스캐너가 이미 한 번만 남겨요) |
| `read` | 1-5 | 번호를 읽은 방식 |
| `original_number` | 글 또는 `null` | `corrected`일 때 처음 읽힌 번호 |
| `raw` · `format` | 글 또는 `null` | 번호를 꺼낸 바코드 원문과 종류. **원문은 앞뒤 빈칸까지 그대로**(갤럭시 검사 글자가 빈칸일 수 있어요). `format`은 스캐너가 주는 이름 그대로(`CODE_128`·`CODE_39`·`DATA_MATRIX` 등, 12장). `manual`·`corrected`는 둘 다 `null` |
| `carrier` | 1-6 | 통신사. 등록 때는 꼭 있어야 해요(5-3) |
| `defect` | 참·거짓 | 불량(기본 거짓, 5-1) |
| `note` | 글 또는 `null` | 비고 |
| `gtin` · `gtin_doubt` | 13자리 또는 `null` · 참·거짓 | 스캐너의 `gtin`·`doubt`. 의심이면 열쇠로 안 써요 |
| `label_key` | 글 또는 `null` | 스캐너의 `label.key`(갤럭시 `SM-A175NZAA` 꼴, 아이폰 부품 번호) |
| `code` · `code_one_colour` | 글 또는 `null` · 참·거짓 | 모델 코드. `code_one_colour`가 참일 때만 열쇠로 써요(6-3) |
| `app_model` | `{model, colour, capacity}` 또는 `null` | 앱이 화면에 보여 준 이름(라벨 글씨·이름표·같은 모델 박스). 개통실에 힌트로 보여요(6-3) |
| `photos` | `[{sha256, kind}]` | 그 폰의 사진 0~4장. 사진 하나가 여러 폰에 붙어도 돼요(5-5) |

서버의 번호 확인(9-1): `raw`가 있으면 `goodphone-core`의 `number_of(raw, format)`이 (`brand`, `number`)와 같아야 해요. `format`이 `null`이면 `DATA_MATRIX`와 `CODE_128` 두 가지로 읽어서 하나라도 같으면 받아요. `raw`가 없으면 `number_ok`(아이폰 영어 대문자·숫자 10자리, 갤럭시 숫자 7자리)만 보고 손입력으로 표시해요. 아이폰 12자리는 `raw`가 있을 때만 받아요. 손으로 넣은 번호를 한 번 더 치게 하고 사진이 있는지 보는 것은 앱이 해요(5-1).

### 2-4. 미리 검사 `check` (5-2)

```jsonc
POST /api/v1/check  {"batch_id":"0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11","units":[ {2-3의 칸. carrier·photos는 없어도 돼요}, … ]}
→ {"units":[
   {"brand":"samsung","number":"0000001","verdict":"new","model":{"model_name":"SM-A175N_128G","pet_name":"갤럭시 A17","colour":"그레이","capacity":"128GB"}},
   {"brand":"samsung","number":"0000002","verdict":"blocked","message":"창동 재고에 이미 있어요(12/1 입고)","where":{"state":"stock","place_name":"창동","in_date":"2026-12-01"},"model":null},
   {"brand":"apple","number":"TESTSN0001","verdict":"rejected_before","message":"12/1 반려: 다른 매장 박스","model":null}],
  "counts":{"new":18,"blocked":1,"blocked_other_model":0,"rejected_before":1,"invalid":0,"new_model":2}}
```

- `model`은 서버 모델 표가 그 폰의 열쇠로 아는 모델이에요. `null`이면 새 모델이에요. 출고가는 안 가요.
- `blocked_other_model`: 막혔는데, 이미 있는 그 번호의 모델과 지금 보낸 열쇠로 찾은 모델이 둘 다 있고 서로 달라요(`model_id`가 다름 **[정함]**: 모델명 + 색상 한 쌍으로 견줘요). 이때만 관찰 기록 `obs_same_number_other_model`을 (`batch_id`, 번호)마다 한 번 남겨요(9-5). 앱에서는 `blocked`와 똑같이 막아요.
- 미리 검사는 안내예요. 등록 때 서버가 같은 검사를 다시 해요. 서버에 못 닿으면 앱은 검사 없이 등록할 수 있어요(5-2).

### 2-5. 등록 `batches` (5-3, 5-4, 4-5)

```jsonc
POST /api/v1/batches
{"batch_id":"0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11",
 "supplier_id":4,"supplier_name":null,              // 둘 중 하나만. 목록에 없으면 supplier_name에 적은 이름(5-1)
 "receive_method":"parcel","tracking_no":"TEST-0001","declared_count":2,"count_reason":null,"note":null,
 "place_id":null,"place_reason":null,               // staff: [매장이 달라요]일 때만. office: place_id 꼭
 "registered_at":1796360700000,"clock_offset_ms":-1200,"seen_place_id":3,   // 폰 시각, 그때 알던 (서버 − 폰) 차이, 그때 알던 근무 위치(설계의 seen_place)
 "units":[{"brand":"samsung","number":"0000001","read":"auto","original_number":null,"raw":"SMA175AA00000018","format":"CODE_128",
           "carrier":"SKT","defect":false,"note":null,"gtin":"8800000000015","gtin_doubt":false,"label_key":"SM-A175NZAA",
           "code":"SMA175AA","code_one_colour":true,"app_model":{"model":"갤럭시 A17","colour":"그레이","capacity":"128GB"},
           "photos":[{"sha256":"aaaa…(64자)","kind":"label"}]},
          {"brand":"apple","number":"TESTSN0001","read":"manual","original_number":null,"raw":null,"format":null,
           "carrier":"unknown","defect":false,"note":null,"gtin":null,"gtin_doubt":false,"label_key":null,"code":null,"code_one_colour":false,
           "app_model":null,"photos":[{"sha256":"bbbb…(64자)","kind":"label"}]}],
 "receipt":null}                                    // 영수증을 다시 보낼 때만 채워요
→ 200 {"batch_id":"0b6f6f0e-…","state":"pending","unit_count":2,"place":{"place_id":3,"name":"창동"},"registered_by":"다산 김시험 · 창동",
       "registered_at":1796360698800,"in_date":"2026-12-04","flags":[],"missing_photos":["aaaa…","bbbb…"],
       "receipt":{"v":1,"batch_id":"0b6f6f0e-…","name":"김시험","gen":"9c1f0a7b…","role":"staff","display":"다산 김시험 · 창동",
                  "registered_at":1796360698800,"place_id":3,"flags":[],"content_hash":"…(64자)","sig":"…(64자)"}}
→ 409 {"error":{"code":"batch_blocked","message":"이미 재고에 있는 번호가 1개 있어요. 빼고 다시 등록해 주세요.",
       "units":[{"brand":"samsung","number":"0000001","verdict":"blocked","message":"창동 재고에 이미 있어요(12/1 입고)","where":{"state":"stock","place_name":"창동","in_date":"2026-12-01"}}]}}
```

서버가 하는 순서예요(5-3).
1. 열쇠를 봐요. 등록한 사람은 **열쇠로** 정해요(본문에 이름 칸이 없어요). `batch` 범위 열쇠는 그 `batch_id`만 돼요(아니면 403 `forbidden`).
2. `batch_id`가 이미 들어와 있으면 처음 결과(같은 영수증)에 지금의 `state`·`missing_photos`를 넣어 200을 줘요.
3. `receipt`가 있고 서명과 내용 해시가 맞으면(4-4, 4-5) 영수증에 적힌 사람·세대 값·시각·위치·표시 그대로 넣어요. 출퇴근에는 묻지 않고, 보낸 열쇠가 누구 것이든(사람 없는 열쇠여도) 돼요. 맞지 않으면 `receipt`가 없는 새 등록으로 다뤄요(5-4).
4. 출퇴근 입구 `today`로 세대 값과 근무 매장을 물어요(8초, 트랜잭션 밖). 세대 값이 달라졌거나 명단에 없으면 그 열쇠를 끊고 401 `unauthorized`예요(4-2).
5. 시각과 위치를 정해요(아래 표).
6. 한 트랜잭션에서: 번호 규칙(400 `bad_number`) → 통신사(400 `bad_carrier`) → 막힌 번호(409 `batch_blocked`. 하나라도 있으면 전체를 안 받고, 관찰 기록만 따로 남겨요) → 묶음과 폰을 `pending`으로 넣고 기록 `batch_registered`.

| 조건(4-5) | 결과 |
|---|---|
| `t = registered_at + clock_offset_ms` | 고친 [등록] 시각 |
| `t`가 받은 때보다 5분 넘게 늦거나, 받은 때보다 15일 넘게 이름 | `t`를 받은 때로 하고 `phone_clock` |
| `clock_offset_ms`의 크기가 5분을 넘음 | `phone_clock`(시각은 고친 `t` 그대로) |
| 받은 때 − `t`가 30분 안 | 받은 때의 근무로 정해요. 근무 기록이 없으면 409 `not_working` |
| 받은 때 − `t`가 30분을 넘음(늦게 도착) | `today {at: t}`의 근무로 정해요. 없으면 `seen_place_id`(없으면 소속의 위치)로 받고 `no_attendance` |
| 출퇴근 연결이 안 됨 | 그 시각의 한국 날짜에 서버가 남겨 둔 값으로. 그것도 없으면 503 `attendance_down`(폰에 남아요). `office`는 근무를 안 보니 그대로 받아요 **[정함]** |
| `staff`의 위치 | 근무 위치. 찍은매장이 비어 소속으로 정했으면 `place_guess`. `place_id`를 보냈고 근무 위치와 다르면 그 위치로 넣고 `place_changed`(`place_reason` 꼭) |
| 그렇게 정한 근무 매장이 재고 위치와 이어지지 않음 | 409 `place_unmapped`(`place_id`를 보냈어도 같아요. 관리자가 짝을 맞춘 뒤 다시 보내요) |
| `office`의 위치 | `place_id`가 꼭 있어야 해요(출근은 안 봐요, 4-1) |
| 입구가 `test`라고 한 사람 | `test`(살아 있는 번호를 안 막고 6시간 뒤 서버가 반려, 9-2) |
| 입고일 `in_date` | `t`의 한국 날짜 |

- 찍은 대수(`units`의 길이)와 `declared_count`가 다르면 `count_reason`이 있어야 해요(5-1). 없으면 400이에요.
- 공용 폰의 `batch` 열쇠는 고친 `t`가 '열쇠를 준 때 + 2시간'을 넘으면 401이에요. 다시 이름·비밀번호를 넣은 사람 이름으로 가요(4-3).
- 앱은 200을 받으면 본문과 `receipt`를 영수증으로 14일 남겨요. `X-Gp-Epoch`에 **처음 보는 값**이 오면 남겨 둔 영수증을 모두 한 번씩 다시 보내요(원래 본문 그대로 + `receipt`). 그때 409 `batch_blocked`면 '고칠 것 있음'이에요(5-4).
- 카톡 머리글(5-3)은 앱이 응답의 `place.name`·`registered_by`·`registered_at`과 자기가 가진 거래처·받은 방식·통신사별 대수로 만들어요.

### 2-6. 사진 · 번호 찾기 · 최근 입고

```jsonc
GET /api/v1/batches/{batch_id}/photos
→ {"state":"pending","photos":[{"sha256":"aaaa…","action":"send"},{"sha256":"bbbb…","action":"later","retry_after_s":600},{"sha256":"cccc…","action":"skip"}]}
PUT /api/v1/photos/{sha256}      Content-Type: image/jpeg, 본문은 스캐너가 만든 JPEG 파일 그대로      → {"stored":true}

GET /api/v1/lookup?n=0000001
→ {"query":"0000001","units":[{"brand":"samsung","number":"0000001","state":"stock","place_name":"창동","defect":false,"carrier":"SKT",
    "model":{"model_name":"SM-A175N_128G","pet_name":"갤럭시 A17","colour":"그레이","capacity":"128GB"},"in_date":"2026-12-04","supplier_name":"시험거래처",
    "events":[{"at":1796364000000,"kind":"batch_confirmed","actor":"사무실(왕) 박시험","place_name":"창동","reason":null},
              {"at":1796360698800,"kind":"batch_registered","actor":"다산 김시험 · 창동","place_name":"창동","reason":null}]}]}

GET /api/v1/batches/recent
→ {"place":{"place_id":3,"name":"창동"},"batches":[{"batch_id":"0b6f6f0e-…","registered_at":1796360698800,"registered_by":"다산 김시험 · 창동",
    "supplier_name":"시험거래처","unit_count":2,"state":"rejected","reason":"다른 매장 박스"}]}
```

- 사진 순서: 묶음을 먼저 보내고, 응답의 `missing_photos`를 하나씩 `PUT` 해요(5-5). 목록 주소(`GET …/photos`)는 9-4에 없지만 5-5의 '사진마다 답'을 주려고 더했어요 **[정함]**. `send` = 아직 없어요 · `later` = 디스크가 모자라요(그만큼 뒤에) · `skip` = 이미 있거나 묶음이 반려돼서 필요 없어요. 앱은 그대로 따라요.
- 서버는 어느 묶음이 기다리는 사진만 받아요(아니면 409 `photo_not_wanted`). 파일 머리(`FF D8 FF`)와 SHA-256을 보고(400 `photo_bad`), 디스크에 확실히 쓴 뒤에 200을 줘요. 디스크가 2GB 아래면 503 `disk_low`예요(11-5).
- 앱은 사진을 아직 들고 있는 묶음마다(확인될 때까지, 길어야 7일) 앱을 열 때 이 목록을 다시 물어요(1시간에 한 번까지). **[정함]** 서버가 켤 때 사진 파일이 없어진 것을 알았을 때(5-5) 폰이 다시 보내게 하는 길이에요. `state`가 `pending`이 아니고 `send`·`later`가 없으면 폰의 사진을 지워도 돼요.
- 목록이 404 `not_found`면 서버에 그 묶음이 없는 거예요(되살린 DB). 앱은 그 묶음의 영수증을 다시 보내요(5-4).
- 번호 찾기는 빈칸·하이픈을 빼고 대문자로 맞춰요 **[정함]**(손으로 친 번호도 맞게). 같은 번호가 예전에 반려됐다 다시 들어왔으면 모두, 최근 것부터 줘요. 없으면 `units`가 비어요. 앱에는 입고가·결제·사진이 없어요(8장).
- 최근 입고는 내 근무 위치(출근 전이면 소속의 위치 **[정함]**)의 최근 14일 묶음이고, `office`는 내가 등록한 묶음이에요(5-6). `reason`은 반려 사유예요.

### 2-7. PC `/pc/api` 한눈에

| 주소 | 누가 | 하는 일 | 설계 |
|---|---|---|---|
| `POST login` · `POST login/wait` · `POST logout` | 누구나 / 대기표 / 쿠키 | 아래 2-8 | 4-4 |
| `GET session` | 쿠키 | `{role, name, display, expires_at, server_version, notices[]}`. 없으면 401 | 4-4 |
| `GET batches?state=` | `office`·`admin` | 묶음 목록 `{pending_count, batches[]}`. `pending`은 오래된 것부터 전부, `confirmed`·`rejected`는 최근 14일 **[정함]**·최근 것부터. 화면이 30초마다 불러요 | 6-1 |
| `GET batches/{batch_id}` | `office`·`admin` | 묶음 보기(2-9) | 6-2 |
| `PATCH batches/{batch_id}` | `office`·`admin` | 머리 고치기: `supplier_id`·`receive_method`·`tracking_no`·`payment`·`note`, 그리고 `place_id` + `reason`(위치는 `pending` 묶음만, 사유 꼭. 나머지는 반려된 묶음이 아니면 언제든 **[정함]**). 거래처를 정하면 결제가 그 거래처의 기본 결제로 채워져요(이미 고친 값은 그대로) | 6-2, 7 |
| `POST batches/{batch_id}/confirm` | `office`·`admin` | [확인](2-10) | 6-2, 7 |
| `POST batches/{batch_id}/reject` | `office`·`admin` | [반려] `{reason}` → `pending` 폰 모두 `rejected` | 6-2 |
| `POST batches/{batch_id}/carrier` | `office`·`admin` | 통신사 한꺼번에 `{carrier, only_unknown}` → `{updated}` | 6-3 |
| `POST units/{unit_id}/remove` | `office`·`admin` | [빼기] `{reason}` → 그 폰만 `rejected`(`pending`일 때만) | 6-2 |
| `PATCH units/{unit_id}` | `office`·`admin` | 한 대 고치기: `carrier`·`defect`·`note`·`cost`·`payment`. `pending`·`stock`일 때 돼요(통신사·입고가·결제는 확인한 뒤에도, 6-3·7장) | 6-2, 6-3, 7 |
| `POST units/{unit_id}/model` | `office`·`admin` | [이름 붙이기](2-11) | 6-3 |
| `GET models?q=` | `office`·`admin` | 모델 표·찾기(모델명·펫네임·색상 일부. `q`가 없으면 전부) → `{model_names[{model_name_id, model_name, pet_name, capacity, kind, release_price, colours[{model_id, colour}]}]}` | 6-3 |
| `POST model-names` · `PATCH model-names/{id}` | `office`·`admin` | 모델명 줄 `{model_name, pet_name, capacity, kind, release_price}`. 출고가를 넣은 응답에는 `cost_wait_fill`(채울 수 있는 대수)이 와요 | 6-3, 7 |
| `POST model-names/{id}/fill-cost` | `office`·`admin` | 그 모델의 원가 대기 폰(거래처가 `release_price`인 것)에 출고가를 넣어요 → `{updated}` | 7 |
| `POST models` | `office`·`admin` | 색상 더하기 `{model_name_id, colour}` | 6-3 |
| `GET models/{model_id}/keys` · `POST model-keys` | `office`·`admin` | 열쇠 보기 / 붙이기 `{kind, key, model_id, rebind}` | 6-3 |
| `POST models/import` | `office`·`admin` | 여러 줄 붙여넣기(2-12) | 6-3 |
| `GET observations` | `office`·`admin` | '같은 번호 다른 모델?' 목록 `{items[{at, batch_id, brand, number, have_model, new_model, actor}]}` | 5-2 |
| `GET suppliers` · `POST suppliers` · `PATCH suppliers/{id}` | `office`·`admin` | 거래처 `{supplier_id, name, cost_rule, default_payment, default_carrier, active}`. 새로 만들면 `release_price`·`여신`으로 시작해요 | 5-1, 7 |
| `GET cost-wait` · `POST cost-wait/apply` · `POST cost-wait/paste` | `office`·`admin` | 원가 대기(2-12) | 7 |
| `POST lookup` | `office`·`admin` | 번호 찾기 `{numbers[]}` → 모든 기록(2-12) | 8 |
| `GET settings` · `PATCH settings` | `admin` | `{office_names[], payment_methods[], carriers[], min_app_version}` | 9-3 |
| `GET places` · `POST places` · `PATCH places/{id}` | `admin` | 위치 `{place_id, name, sort, active}` | 9-3 |
| `GET place-aliases` · `PUT place-aliases` | `admin` | 짝 맞춤 `{aliases[{store, place_id}], unmapped[]}` / `{store, place_id}` 하나씩 | 4-5 |
| `GET roster` | `admin` | 출퇴근 명단 `{staff[{name, home_store, test}], stores[], fetched_at}`(개통실 고르기·짝 맞춤용) | 4-1 |
| `GET devices` · `POST devices/{id}/approve` · `reject` · `release` · `share` | `admin` | 폰·브라우저 승인·거절·해제·공용 폰으로(2-13) | 4-3, 4-4 |
| `POST batches/{batch_id}/undo-confirm` · `undo-reject` · `POST units/{unit_id}/undo-reject` | `admin` | 되돌리기 `{reason}`(2-13) | 6-4 |
| `GET status` · `POST update-now` | `admin` | 서버 상태 / 지금 업데이트(2-13) | 6-1, 11-3 |
| `GET /pc/photos/{sha256}` · `GET /pc/photos/{sha256}/thumb` | `office`·`admin` | 큰 사진 / 작은 미리 보기. `image/jpeg` + `X-Content-Type-Options: nosniff`. 깨진 사진의 미리 보기는 404(화면에 '미리 보기 없음') | 5-5, 9-4 |

바꾸는 일은 모두 같은 트랜잭션에서 기록(1-8)을 남겨요. `staff`는 PC에 못 들어와요(403 `forbidden`).

### 2-8. PC 로그인 (4-4)

```jsonc
POST /pc/api/login  {"as":"office","name":"박시험","pin":"123456"}     또는     {"as":"admin","pin":"…"}
→ {"status":"ok","role":"office","name":"박시험","expires_at":1796403900000}      + Set-Cookie: __Host-gp_pc=…
→ {"status":"pending","wait_ticket":"gw1_…","message":"관리자 승인을 기다리고 있어요"}      (login/wait는 앱과 같아요)
```

- 브라우저 번호는 서버가 쿠키 `__Host-gp_bid`(HttpOnly, 400일)로 줘요. **[정함]** 화면 코드가 번호를 만지지 않게요.
- `office`: 비밀번호가 숫자 6자리가 아니면 출퇴근에 묻기 전에 400 `pin_too_short`예요(틀림으로 안 세요). 확인은 입구 `login`이고, 이름이 `office_names`에 없으면 403 `forbidden`이에요. (브라우저, 사람) 짝이 승인돼 있지 않으면 처음 것도 `pending`이에요.
- `admin`: 입구 `admin`으로 확인해요. 브라우저 승인은 없어요. **[정함]** 승인할 사람이 관리자 자신이라서요. 기록의 이름은 `관리자`, 세대 값은 `null`이에요.
- 새 브라우저에서 로그인이 되면(개통실은 승인 뒤 첫 로그인) 서버가 입구 `alert`의 `new_browser`를 보내요.
- 잠금: (이름 또는 `관리자`, 브라우저 번호)마다 5번 → 10분, 주소마다 1시간 20번 → 429 `login_locked`. 관리자 틀림이 하루 5번을 넘으면 `alert`의 `admin_fail`.
- 로그인은 그때부터 12시간이에요(쓴다고 늘어나지 않아요 **[정함]**).

### 2-9. PC의 묶음 · 폰 · 기록 모양 (6-1, 6-2)

```jsonc
// 목록 한 줄
{"batch_id":"0b6f6f0e-…","state":"pending","place":{"place_id":3,"name":"창동"},"registered_by":"다산 김시험 · 창동","registered_at":1796360698800,"in_date":"2026-12-04",
 "supplier":{"supplier_id":4,"name":"시험거래처"},"supplier_name":null,"receive_method":"parcel","tracking_no":"TEST-0001",
 "declared_count":2,"unit_count":2,"count_reason":null,"flags":["place_guess"],
 "marks":{"new_model":1,"manual":1,"carrier_unknown":1,"photos_have":1,"photos_want":2,"cost_wait":0}}
// 묶음 보기 = 목록 한 줄 + 아래
{"payment":"여신","note":null,"place_reason":null,"received_at":1796360703000,"clock_offset_ms":-1200,"app_version":"0.1.0",
 "confirm_blockers":["model_missing","carrier_unknown"],"confirmed":null,"rejected":null,"units":[ …폰… ],"events":[ …기록… ]}
// 폰
{"unit_id":101,"brand":"samsung","number":"0000001","state":"pending","place_id":3,"read":"auto","original_number":null,
 "model":{"model_id":7,"model_name_id":2,"model_name":"SM-A175N_128G","pet_name":"갤럭시 A17","colour":"그레이","capacity":"128GB","kind":"휴대폰","release_price":319000},
 "model_source":"table","app_model":{"model":"갤럭시 A17","colour":"그레이","capacity":"128GB"},
 "keys":{"gtin":"8800000000015","label_key":"SM-A175NZAA","code":"SMA175AA"},
 "carrier":"SKT","defect":false,"cost":null,"payment":null,"note":null,"removed_reason":null,
 "photos":[{"sha256":"aaaa…","kind":"label","status":"stored"}]}
// 기록
{"event_id":9001,"at":1796364500000,"kind":"cost_set","actor":{"name":"박시험","display":"사무실(왕) 박시험","role":"office","gen":"77ab…","device_id":5},
 "batch_id":"0b6f6f0e-…","unit_id":101,"reason":null,"data":{"before":null,"after":300000}}
```

- `supplier`가 `null`이고 `supplier_name`이 있으면 매장이 [목록에 없어요]로 적은 이름이에요. `unit_count`는 찍은 대수, `declared_count`는 넣은 대수예요.
- `confirm_blockers`가 비어 있어야 [확인]이 눌려요. `confirmed`·`rejected`는 `{by, at, reason}`이에요. [번호 복사]는 화면이 `units`로 만들어요.

### 2-10. [확인] (6-2, 7)
`POST /pc/api/batches/{batch_id}/confirm` `{}` → `{"state":"confirmed","stock_count":2,"cost_wait_count":1}`
- 조건: 내가 등록한 묶음이 아님(403 `own_batch`), 거래처가 정해짐·모든 `pending` 폰에 모델이 있음·통신사 `unknown`이 없음(409 `confirm_blocked`), `pending` 폰이 있음(409 `bad_state`).
- `pending` 폰 모두 `stock`(그 위치)이 돼요. 폰마다: 입고가가 이미 있으면 그대로, 없는데 모델의 출고가를 알고 거래처가 `release_price`면 입고가 = 출고가(그때 값을 복사), 아니면 `null`(원가 대기). 결제가 비어 있으면 묶음의 결제를 넣어요.

### 2-11. [이름 붙이기] (6-3)

```jsonc
POST /pc/api/units/101/model  {"model_id":7,"rebind":false}
     또는 새로 만들면서  {"new":{"model_name":"SM-A175N_128G","pet_name":"갤럭시 A17","capacity":"128GB","kind":"휴대폰","colour":"그레이"},"rebind":false}
→ 200 {"model_id":7,"applied_unit_ids":[101,102,103],"saved_keys":[{"kind":"gtin","key":"8800000000015"},{"kind":"label_key","key":"SM-A175NZAA"}]}
→ 409 {"error":{"code":"key_bound","message":"이 바코드는 지금 SM-A175N_128G 블랙이에요. 바꿀까요?","keys":[{"kind":"gtin","key":"8800000000015","model_id":9}]}}
```

- 그 폰이 가진 열쇠(2-3)를 표에 저장하고, 같은 묶음에서 같은 열쇠를 가진 폰에도 한꺼번에 붙여요. 열쇠가 하나도 없는 폰(손입력 등)은 그 폰에만 붙어요.
- 열쇠가 이미 다른 모델에 붙어 있으면 아무것도 바꾸지 않고 409 `key_bound`예요. 사람이 "바꿀까요?"에 답하면 `rebind:true`로 다시 보내요. `POST model-keys`도 같아요.

### 2-12. 붙여넣기 · 원가 대기 · PC 번호 찾기

```jsonc
POST /pc/api/models/import  {"text":"SM-A175N_128G | 갤럭시 A17 | 그레이 | 319000\n…","apply":false}
→ {"applied":false,"add_names":10,"add_colours":35,"change":2,"same":70,"bad":[{"line":7,"why":"출고가가 숫자가 아니에요"}]}

GET /pc/api/cost-wait → {"total":2,"groups":[{"supplier":{"supplier_id":4,"name":"시험거래처"},"in_date":"2026-12-04","batch_id":"0b6f6f0e-…",
    "model":{ …폰의 model과 같은 모양… },"units":[{"unit_id":101,"brand":"samsung","number":"0000001","carrier":"SKT"}]}]}
POST /pc/api/cost-wait/apply  {"unit_ids":[101,102],"cost":300000} → {"updated":2}
POST /pc/api/cost-wait/paste  {"text":"0000001\t300000\nTESTSN0001\t1200000\n9999999\t100","apply":false}
→ {"applied":false,"matched":[{"unit_id":101,"number":"0000001","cost":300000}],"has_value":[{"unit_id":77,"number":"TESTSN0001","cost":1150000}],"not_found":["9999999"],"bad_lines":[]}

POST /pc/api/lookup  {"numbers":["0000001","TESTSN0001"]}
→ {"results":[{"query":"0000001","units":[ {폰(2-9) + "batch_id","in_date","place_name","supplier","events":[…모든 기록…]} ]}]}
```

- 두 붙여넣기 모두 `apply:false`가 미리 보기이고, 같은 글을 `apply:true`로 보내면 넣어요. 모델 표의 줄은 `모델명 | 펫네임 | 색상 | 출고가`(6-3), 원가 대기의 줄은 `일련번호 ⇥ 입고가`(탭, 7장)예요.
- 원가 대기 = `stock`인데 입고가가 `null`인 폰이에요. `matched` = 맞는 번호, `has_value` = 이미 값 있음, `not_found` = 없는 번호. `apply:true`는 `matched`만 넣어요. 입고가·결제를 바꾸면 기록에 전 값 → 새 값이 남아요.
- PC 번호 찾기는 사진·입고가·묶음 번호와 모든 기록을 줘요(8장). 그 번호의 관찰 기록도 `events`에 넣어요(5-2).

### 2-13. 기기 · 되돌리기 · 서버 상태

```jsonc
GET /pc/api/devices → {"devices":[{"device_id":12,"kind":"app","person":"김시험","state":"pending","shared":false,"model":"SM-A000X","first_seen_at":1796360000000,"last_seen_at":1796360700000,"approved_by":null}]}
```

- `approve`: `pending` → `approved`. 앱 기기면 그 사람의 예전 폰은 `released`가 돼요. **[정함]** 한 사람 한 폰(16장)을 지키려고요. `reject`: `pending` → `rejected`. `release`: → `released`(그 기기의 열쇠를 바로 끊어요, 4-3).
- `share`: 승인된 앱 기기 → `shared:true`. 그 기기의 열쇠는 사람 없는 열쇠가 돼요. **[정함]** 폰에서 다시 로그인하지 않아도 공용 폰으로 열려 있게요. 공용을 풀려면 `release`예요.
- `undo-confirm`: 그 묶음의 `stock` 폰 → `pending`. 입고가·결제는 그대로 남아요. 묶음 `undo-reject`: [반려]로 반려된 폰 → `pending`(따로 [빼기]한 폰은 그대로 **[정함]**). 폰 `undo-reject`: [빼기]한 그 한 대 → `pending`. 그 번호가 다른 곳에 살아 있으면 409 `number_alive`예요(묶음이면 하나라도 그럴 때 아무것도 안 바꿔요). 사유는 꼭 있어야 하고, 기록은 `undone`이에요(6-4).
- `GET status` → 4-8의 상태 칸에 `drive{used_mb, free_mb}`(입구가 마지막에 알려 준 값)·`door{state, last_ok_at}`(1-9)·`can_update_now`·`restored{backup_at, at}`를 더한 것이에요. `POST update-now` → `{"started":true}`. 받아 둔 새 판이 없거나 윈도우가 재시작을 기다리면 409 `bad_state`예요(11-3).
- `notices[]`(PC 화면 맨 위 줄)는 `{code, message}`이고 `code`는 `backup_stale`·`restored`·`clock_off`·`disk_low`·`door_down`·`sac_on`·`not_active`·`moving`이에요(11-4, 11-5).

## 3. 출퇴근 입구 규약 (10장)

### 3-1. 봉투

```jsonc
POST <출퇴근 /exec 주소>      Content-Type: application/json
{"key":"<공유 키 4-2>","op":"today","req":"<UUID v4>","server":"<서버 번호 4-3>","epoch":"<DB 판 번호 4-3>", …기능마다의 칸}
→ {"ok":true,"now":1796360703000, …기능마다의 칸}      또는      {"ok":false,"code":"bad_pin","msg":"한국어 한 줄","now":1796360703000}
```

- 구글은 언제나 200을 주고 한 번 넘겨요(302 → GET). 서버는 `script.google.com`에만 보내고, `script.googleusercontent.com`으로 넘기는 것만 한 번 따라가요. GET이 실패하면 GET을 다시 하지 않고 **같은 `req`로** POST부터 다시 해요.
- `req`는 요청마다 새로 만드는 UUID v4예요 **[정함]**. 입구는 본 `req`를 10분 기억해서 **[정함]** 같은 `req`의 틀림을 한 번만 세요(다시 보내기는 길어야 몇 분이라서요).
- 입구는 `key`를 맨 먼저, 시트를 읽기 전에, 같은 시간으로 비교해요. 틀리면 `bad_key`로 답하고 세기만 해요. 맞는 키는 절대 막지 않아요.
- `server`가 '지금 재고 서버'(`claim`한 번호)가 아니면 `not_active`로 답하고 알림(1-12)을 보내요. 그때도 받는 기능은 `admin`·`claim`·`backup_list`·`backup_get` 넷이에요. 아직 아무도 `claim`하지 않은 입구도 똑같이 답해요(알림은 없이) **[정함]**. 설치 화면이 `hello`의 `not_active`를 '연결 정보는 맞음, 아직 재고 서버 아님'으로 읽으니까요.
- `now`는 구글 시각(ms)이고 실패한 답에도 넣어요 **[정함]**(PC 시계를 어느 답으로든 견줄 수 있게, 11-5). 실패 코드는 1-11, JSON이 아닌 답은 1-9로 나눠요.
- 서버가 지킬 것: 입구는 동시에 2개까지만 불러요. 전체 백업·사진 묶음·업데이트 받기는 한국 시간 9:40~11:20, 19:40~21:20을 피해요. `hello`는 10분마다 해요.
- 입구 코드: ES5, 백틱 없음, 도우미 함수 이름은 모두 `_`로 끝나요. 요청 본문은 기록하지 않아요. 시트에는 의심기록 하루 한 줄만 쓰고, 횟수·감시 상태는 스크립트 속성에 둬요. 잡지 못한 오류도 `{ok:false, code:"internal"}`로 답해요.

### 3-2. 기능 (`op`)
요청 칸은 봉투에 더하는 것, 응답 칸은 `ok`·`now`에 더하는 것이에요. 어느 기능이나 `bad_key`·`bad_request`·`unknown_op`·`not_active`·`internal`을 낼 수 있어요.

| `op` | 요청 칸 | 응답 칸 | 그 밖의 실패 |
|---|---|---|---|
| `hello` | `public_url?`, `server_version?` | `code_ver`, `old_deploy`(출퇴근 쪽 '옛 버전' 경고) | |
| `claim` | `admin_pin` | `claimed`(참. 같은 서버 번호가 다시 해도 돼요) | `bad_admin_pin`·`weak_admin_pin`·`admin_locked` |
| `login` | `name`, `pin` | `person{name, home_store, manager_of[], test, gen}`, `today{working, work_store, guess, work_date}` | `no_such_name`·`sample_name`·`dup_name`·`no_pin`·`bad_pin`·`name_locked` |
| `today` | `names[]`, `at?` | `people[{name, found, dup, gen, home_store, test, working, work_store, guess, work_date}]` | |
| `admin` | `pin` | 없음 | `bad_admin_pin`·`weak_admin_pin`·`admin_locked` |
| `roster` | 없음 | `staff[{name, home_store, test, gen, dup}]`, `stores[]` | |
| `alert` | `code`(1-12 첫 표의 것만), `name?`, `n?` | `sent`(하루 상한에 걸리면 거짓) | `bad_alert_code` |
| `backup_part` | `backup_id`, `seq`, `sha256`, `data` | `seq`, `size` | `bad_backup_id`·`bad_hash`·`quota_day`·`not_owner` |
| `backup_done` | `backup_id`, `manifest`(4-7) | `parts`, `total_size` | `bad_backup_id`·`parts_missing`·`bad_hash`·`not_owner` |
| `backup_list` | `admin_pin` | `current_epoch`, `epochs[{epoch, fulls[], delta}]`, `photos[]` | `admin`의 셋 · `not_owner` |
| `backup_get` | `admin_pin`, `backup_id`, `seq?` | `seq`가 없으면 `manifest`, 있으면 `seq`, `size`, `sha256`, `data` | `admin`의 셋 · `no_backup`·`not_owner` |
| `status` | `status{…}`(4-8) | `drive{used_mb, free_mb}` | `bad_status_field`·`not_owner` |
| `update_info` | 없음 | `available`, `manifest`(4-6) | `not_owner` |
| `update_part` | `version`, `seq` | `seq`, `total`, `size`, `data` | `no_update`·`not_owner` |
| `probe` | 없음 | `reachable`, `http`, `epoch`, `ms` | `no_public_url` |

- `hello`: 지금 재고 서버가 다녀간 때와 봉투의 `epoch`을 적어요(5분에 한 번만 써요). `public_url`은 `https://호스트`만 받아 기억해요(경로·포트·IP 주소면 `bad_request`) **[정함]**. 입구가 그 주소를 직접 열어 보니까요(`probe`, 감시).
- `login`: 이름은 빈칸을 모두 빼고 맞추고, 응답의 `name`은 명단의 이름이에요. `home_store`는 [직원]의 `매장`, `manager_of`는 [매장]의 `점장` 칸에 그 이름이 있는 매장들(1단계는 안 써요, 4-1), `test`는 이름이 `테스트`인지예요. 빈 `pin`은 `bad_request`예요.
- 서버가 API 코드로 바꾸는 법: `no_such_name`·`sample_name`·`bad_pin`·`bad_admin_pin` → 401 `bad_credentials`(서버는 이것을 모두 틀림으로 세요, 4-2) · `dup_name`·`no_pin`·`weak_admin_pin` → 같은 이름의 403(`no_pin`은 `msg` 그대로) · `name_locked`·`admin_locked` → 429 `login_locked` · 답을 못 받음 → 503 `attendance_down`.
- `today`: 키만으로 돼요. `roster`: 재직 직원만 줘요(`예시직원`은 빼요). 재직 중 같은 이름이 둘이면 한 줄에 `dup:true`·`gen:null`이에요. `stores`는 [매장]의 매장 이름들이에요. 비밀번호·폰·텔레그램·시급은 안 보내요. 서버는 하루 한 번 받아서 세대 값이 달라졌거나 명단에 없는 사람의 열쇠를 끊어요(4-2).
- `backup_part`: `data`는 조각 바이트의 base64, `sha256`은 조각 바이트의 것, `seq`는 1부터예요. 같은 (`backup_id`, `seq`)는 덮어써요. `backup_done`은 `manifest.parts`의 크기·SHA-256이 받은 조각과 모두 같을 때만 `manifest.json`을 쓰고, 오래된 백업을 정리해요(4-7).
- `backup_list`: `fulls`·`photos`의 한 줄과 `delta`는 `{backup_id, created_at, total_size, parts, chg_max}`예요. `delta`는 그 판 번호의 두 자리 가운데 다 모인 더 새 것(없으면 `null`), `current_epoch`은 지금 재고 서버가 마지막에 알린 판 번호예요(되살리기의 기본 고름, 11-4). `manifest.json`이 없는 폴더는 안 나와요.
- `update_info`: 폴더에서 판이 가장 높은 것의 `manifest`를 줘요. 없으면 `available:false`예요. `update_part`의 `data`는 `exe.gz`의 `(seq−1)×2MB` 자리부터 2MB(base64), `total`은 조각 수예요.
- `probe`: 입구가 기억한 공개 주소의 `/api/v1/hello`를 열어 봐요. `reachable`은 200이고 JSON에 `epoch`이 있을 때 참, `http`는 상태 숫자(연결이 안 되면 0), `ms`는 걸린 시간이에요. 서버는 그 `epoch`이 자기 것인지 봐요(다른 PC가 답한 것이 아닌지).

### 3-3. 세대 값 `gen` (4-2)
- `gen` = HMAC-SHA256(키, 글)의 앞 16바이트를 소문자 16진수 32자로 **[정함]**. 키 = 스크립트 속성 `invGenKey`(무작위 32바이트, 없으면 처음 쓸 때 만들어요). 글 = `"gp-gen-v1\n" + 이름 + "\n" + PIN + "\n" + 입사일`.
- 이름 = [직원] `이름` 칸(앞뒤 빈칸을 뺀 글), PIN = [직원] `PIN` 칸의 글 그대로(없으면 빈 글), 입사일 = [인사]에서 그 이름의 줄(`hrFind_`처럼 퇴사가 아닌 줄 먼저)의 `입사일` 칸 글(줄이 없으면 빈 글) **[정함]**. `재직`이 아닌 줄·`예시직원`·재직 중 같은 이름 둘은 값이 없어요(`null`). 그래서 비밀번호 바꿈·퇴사·이름 바꿈·재입사에 저절로 달라져요.
- 글은 UTF-8 바이트로 바꿔서 넣어요(지금 `hmac_`에 글을 그대로 주면 한글이 아래 8비트만 남아 다른 이름이 같은 값이 될 수 있어요). 저장하지 않고 물을 때마다 계산하고, `login`·`today`·`roster`가 같은 함수를 써요. 서버는 값이 같은지만 봐요.

### 3-4. `today`의 답 (4-5)
- 기준 시각 `t` = `at`(ms)이 있으면 그것, 없으면 지금이에요. `d` = `t`의 한국 날짜.
  1. [출퇴근기록]의 (`d`, 이름) 줄에 `출근`이 있으면 그 줄이에요(`work_date` = `d`). `퇴근`을 찍었어도 그날은 `working:true`예요(4-1).
  2. 아니고, `t`가 한국 시간 05:00 전이며 (`d`−1, 이름) 줄에 `출근`이 있고 `퇴근`이 비었으면 그 줄이에요(`work_date` = `d`−1).
  3. 아니면 `working:false`이고 `work_store`·`work_date`는 `null`이에요.
- `work_store` = 그 줄의 `찍은매장` → 비었으면 그 줄의 `매장` → 그것도 비었으면 [직원]의 `매장`. `guess` = `찍은매장`이 비어 있었는지예요. 매장 이름은 `storeNames_`로 지금 이름으로 바꿔서 줘요 **[정함]**(서버의 짝 맞춤 표가 옛 이름까지 알 필요가 없게). `home_store`도 같아요.
- 사람마다: 명단에 없음·퇴사·`예시직원`이면 `found:false`, 재직 중 같은 이름이 둘이면 `found:false, dup:true`예요. `today`의 이름은 명단의 이름과 정확히 같아야 해요(빈칸을 무시하는 것은 `login`뿐이에요).
- `at`이 지금보다 5분 넘게 뒤거나 16일 넘게 앞이면 `bad_request`예요 **[정함]**(서버가 4-5의 15일 규칙으로 먼저 걸러요). `login`의 `today`는 늘 지금 기준이에요.

### 3-5. 틀림과 상한 (10장)
- **이름마다**: `login`의 `bad_pin`을 (이름, 세대 값)마다 세요. 1시간에 30번을 넘으면(31번째부터) 1시간 동안 그 이름의 `login`에 비밀번호를 보지 않고 `name_locked`로 답해요. 세대 값이 바뀌면(비밀번호 바꿈) 새로 시작해요.
- **관리자**: `admin`·`claim`·`backup_list`·`backup_get`의 `bad_admin_pin`을 합쳐 세요. 1시간에 10번을 넘으면 1시간 동안 이 넷에 `admin_locked`로 답하고 알림 `admin_locked`를 보내요.
- 안 세는 것: 1-11에서 '아니요'인 코드, 막힌 동안의 요청, 같은 `req`를 다시 보낸 것. `today`·`roster`는 비밀번호를 안 보니 셀 것이 없어요.
- 출퇴근 관리자 화면의 `auth_`·`adminAuth_`·`guardAll_`·`adminDevNew_`는 쓰지 않아요(재고 쪽 틀림이 출퇴근 관리자 화면을 잠그지 않게). `weakAdminPin_`과 같은 시간 비교만 가져다 써요. 의심기록은 이름마다(관리자는 합쳐서) 하루 한 줄이에요.

### 3-6. 한 번에 보내는 크기
보통 요청 64KB **[정함]** · `today`의 `names` 50명 **[정함]** · `backup_part` 조각 4MB(base64 전) · `backup_done`의 `manifest` 256KB **[정함]** · `status` 16KB **[정함]** · `update_part` 응답 2MB · `backup_get` 응답 조각 하나(4MB). 넘으면 `bad_request`예요. 하루에 받는 백업은 300MB까지예요 **[정함]**(보통 날의 몇 배. 넘으면 `quota_day`, 10장).

## 4. 같이 쓰는 모양

### 4-1. 열쇠와 기한

| 무엇 | 모양 | 기한 |
|---|---|---|
| 앱 열쇠 | `gp1_` + 무작위 32바이트의 base64url(채움 글자 없이 43자) **[정함]** | `device` 범위: 마지막으로 쓴 때부터 60일(4-2). 공용 폰의 사람 없는 열쇠도 같아요 **[정함]**. `batch` 범위: 준 때부터 24시간 **[정함]**(5-4의 '24시간까지'를 준 때부터 세요) |
| 대기표 | `gw1_` + 같은 모양 | 24시간 |
| PC 쿠키 `__Host-gp_pc` | 같은 무작위 값(앞 글자 없이) | 로그인부터 12시간(4-4) |

서버는 SHA-256만 저장해요(4-2). 세대 값이 달라지거나 명단에서 빠지거나 [해제]되면 그 열쇠는 바로 401 `unauthorized`예요. 열쇠·비밀번호·공유 키는 기록과 로그에 남기지 않아요(9-5).

### 4-2. 공유 키 · 연결 정보 · 주소 QR
- 공유 키 = 무작위 32바이트의 base64url(43자) **[정함]**. 입구는 스크립트 속성 `invKey`에, 서버는 DB 설정에 둬요(10장, 11-6). [새로 만들기]를 하면 예전 키는 바로 `bad_key`예요.
- 연결 정보(출퇴근 [설정]이 보여 주고 설치 화면에 붙여넣는 한 줄) = `<출퇴근 /exec 주소>#gpinv1.<공유 키>` **[정함]**(한 번 복사로 주소와 키가 같이 가게).
- 앱 주소 바꾸기 QR(PC 화면이 띄워요, 11-2)의 내용 = 서버 공개 주소 글 그대로(`https://inv….<도메인>`) **[정함]**. 앱은 우리 도메인 안의 `inv`로 시작하는 주소만 받아요.

### 4-3. 서버 번호 · DB 판 번호
둘 다 무작위 16바이트의 소문자 16진수 32자예요 **[정함]**. 서버 번호(`server`)는 설치 때 데이터 폴더의 파일에 만들고 DB·백업에는 안 넣어요(11-1). DB 판 번호(`epoch`)는 DB 설정에 있고 설치·되살리기·업데이트 되돌리기 때 새로 만들어요(5-4, 11-3).

### 4-4. 묶음 내용 해시 `content_hash` (5-4)
- `content_hash` = SHA-256(아래 객체를 정해진 JSON 글로 쓴 UTF-8 바이트), 소문자 16진수 64자. 정해진 JSON = RFC 8785(JCS) 방식 **[정함]**: 키는 코드 순, 빈칸 없음, 정수는 그대로, 글은 `JSON.stringify`와 같게(한글은 그대로 두고 `"`·`\`·제어 글자만 이스케이프).
- 묶음의 칸(정확히 이것만): `batch_id, supplier_id, supplier_name, receive_method, tracking_no, declared_count, count_reason, note, place_id, place_reason, registered_at, clock_offset_ms, seen_place_id, units`.
- 폰의 칸: `brand, number, read, original_number, raw, format, carrier, defect, note, gtin, gtin_doubt, label_key, code, code_one_colour, app_model, photos`. `units`는 (`brand`, `number`) 순, `photos`는 `{sha256, kind}`만 `sha256` 순으로 놓아요. 없는 값은 `null`, 참·거짓이 없으면 거짓, 값은 받은 그대로예요(다듬지 않아요).
- v1의 칸 목록은 굳었어요. 칸을 더하면 영수증의 `v`를 올리고, 서버는 옛 `v`도 계속 확인해요.

### 4-5. 영수증 서명 `sig` (5-4)
- `sig` = HMAC-SHA256(영수증 열쇠, 글)의 소문자 16진수 64자. 영수증 열쇠 = DB `settings`의 무작위 32바이트(백업과 같이 옮겨 가요, 17장).
- 글 = `"gp-receipt-v1"`, `batch_id`, `name`, `gen`, `role`, `display`, `registered_at`, `place_id`, `flags`, `content_hash`를 이 순서로 `\n`으로 이은 UTF-8이에요(숫자는 10진수, `flags`는 코드 순으로 쉼표로 이은 글, 끝에 줄바꿈 없음) **[정함]**.
- 설계의 목록(묶음 번호·사람·세대 값·[등록] 시각·내용 해시)에 `role`·`display`·`place_id`·`flags`를 더했어요 **[정함]**. 되살린 DB에 다시 넣을 때 출퇴근에 묻지 않고 위치·표시·표시 이름을 처음 그대로 넣으려면 서명 안에 있어야 해서요.
- 확인: 다시 온 본문으로 `content_hash`를 새로 계산해 영수증의 값과 같은지 보고, `sig`를 같은 시간으로 비교해요. 하나라도 다르면 새 등록으로 다뤄요(2-5의 3).

### 4-6. 업데이트 판 정보와 서명 (11-3)
드라이브 [재고 서버 업데이트] 폴더에 `goodphone-server-<판>.exe.gz`와 `goodphone-server-<판>.json`을 같이 둬요.

```jsonc
{"v":1,"version":"0.1.1","size":6200000,"sha256":"…(exe.gz 바이트의 SHA-256, 64자)","sig":"…(128자)"}
```

- `sig` = Ed25519(RFC 8032) 서명 64바이트의 소문자 16진수 **[정함]**. 서명하는 바이트 = `"gp-update-v1\n" + version + "\n" + size + "\n" + sha256`의 UTF-8(`size`는 10진수, 끝에 줄바꿈 없음) **[정함]**. 공개 열쇠는 exe 안에, 서명 열쇠는 GitHub Actions 비밀값에만 있어요.
- 서버는 서명이 맞고 `version`이 지금보다 높을 때만(0-4처럼 숫자로) 받아요. `size`가 50MB를 넘으면 안 받고, 다 받은 뒤 크기와 SHA-256을 봐요. 빌드는 `exe.gz`가 7MB를 넘으면 실패해요.
- 입구는 이 이름 꼴이고 사장님 소유인 파일만 내줘요. 확인이 안 되면 '아님'이에요(10장).

### 4-7. 백업 이름과 목록 파일 (11-4)
드라이브 [재고 백업] 안에서 백업 하나가 폴더 하나이고, 폴더 이름이 `backup_id`예요. 종류는 이름 앞머리로 알아요.

| 종류 `kind` | `backup_id` | 남기는 동안 |
|---|---|---|
| `full`(매일 전체) | `db-<YYYYMMDD>-<HHMMSS>-<epoch>`(한국 시간) | 매일 것 30일 + 그달의 첫 것 12달 |
| `delta`(10분 바뀐 줄) | `delta-<epoch>-A` · `delta-<epoch>-B` | 마지막으로 쓴 지 30일 **[정함]** |
| `photos`(그날 사진) | `photos-<YYYYMMDD>-<HHMMSS>`([재고 백업]/`사진` 안) | 14일 |

- 폴더 안: 조각 `part-00001`, `part-00002`, …(`seq` 다섯 자리, 4MB까지)와 `manifest.json`. `manifest.json`은 `backup_done`이 쓰고, 이것이 있어야 다 모인 백업이에요.
- `manifest` = `{"v":1,"kind","backup_id","epoch","server","server_version","schema_version","created_at","chg_max","base_backup_id","parts":[{"seq","size","sha256"}],"total_size","sha256"}`. `sha256`은 조각을 이은 전체의 것, `chg_max`는 담긴 마지막 바뀜 번호(9-3), `base_backup_id`는 `delta`가 기대는 전체 백업이에요(`delta`가 아니면 `null`).
- 입구가 보는 것 **[정함]**: 이름의 꼴, 이름과 `manifest`의 `epoch`이 봉투의 `epoch`과 같은지, `full`·`photos`의 날짜가 입구 시계로 오늘이나 어제인지. 아니면 `bad_backup_id`예요. 정리는 이름의 날짜로만 하고 개수로는 안 지워요. 그래서 키가 새도 옛 날짜 자리를 채우거나 다른 판 번호의 자리를 덮을 수 없어요.
- `delta`는 A·B를 번갈아 써요. 덮을 때 입구는 그 자리의 `manifest.json`을 먼저 지우고 조각을 받아요(쓰다 끊겨도 다른 자리가 온전해요). 되살릴 때는 고른 판 번호의 가장 새 `full`에, 그 `full`을 `base_backup_id`로 가진 가장 새 `delta`를 더해요(없으면 `full`만, 11-4).

### 4-8. 상태 JSON (`status`, `상태.json`) **[정함: 칸 이름은 17장이 맡긴 것]**

```jsonc
{"v":1,"reason":"daily","mode":"normal","sent_at":1796360703000,"server_version":"0.1.0","schema_version":1,"started_at":1796300000000,
 "restarts":[{"stopped_at":1796299000000,"started_at":1796300000000}],"errors":[{"at":1796350000000,"code":"backup_failed","n":2}],
 "backup":{"full_at":1796320000000,"full_ok":true,"delta_at":1796360000000,"delta_ok":true,"photos_at":1796321000000,"photos_ok":true},
 "update":{"last_check_at":1796340000000,"last_result":"none","staged_version":null},
 "disk_free_mb":120000,"db_size_mb":12,"photos_size_mb":300,"clock_offset_ms":-800,
 "windows":{"build":"26200.1234","active_hours_start":8,"active_hours_end":2,"reboot_pending":false,"smart_app_control":"off"},
 "cloudflared":{"version":"2026.11.0","service":"running"}}
```

- 값: `reason` = `daily`·`error`·`start` · `mode` = `normal`·`moving`·`not_active`·`clock_wrong`·`setup` · `smart_app_control` = `off`·`on`·`eval`·`unknown` · `service` = `running`·`stopped`·`missing` · `last_result` = `none`·`staged`·`installed`·`rolled_back`·`bad_signature`·`self_test_failed`·`skipped`. `clock_offset_ms` = PC 시각 − 구글 시각.
- 입구는 위 칸만 받아요. 글은 `^[A-Za-z0-9._-]{0,40}$`만, `restarts`·`errors`는 20줄까지예요. 자유 글이 없어서 번호·이름·값이 들어갈 자리가 없어요(11-4). 아니면 `bad_status_field`예요.
- 입구가 봉투의 `server`·`epoch`과 `received_at`·`code_ver`·`drive{used_mb, free_mb}`를 더해 [재고 백업]/`상태.json`에 덮어써요. 서버는 하루 한 번(`daily`), 켤 때(`start`), 새 오류가 생겼을 때(`error`: 백업 실패, 시계가 5분 넘게 틀림, 스마트 앱 컨트롤 켜짐 등. 하루 6번까지) 보내요.

## 5. 여기서 정하지 않는 것
만드는 사람이 정해요(17장). 다만 이 문서의 모양과 뜻은 지켜요.
- SQL 표·칸 이름과 고르는 값을 DB에 적는 법(9-3), 크레이트·모듈·파일 나누기, 함수 이름, 설치·관리 화면(47181)의 주소와 모양(11-1), 시작 프로그램, `설치.cmd`, 윈도우 상태를 읽는 법.
- PC 화면과 앱 화면의 배치·글, 보내기 대기·영수증·입고 초안 파일의 모양(5-4), 카톡 글의 모양(5-3).
- 로그 형식, 사진 폴더 나누기, 미리 보기의 크기·품질과 만드는 때, 시간 제한과 다시 보내는 간격(12장의 10초·30초·120초, 5-3의 8초는 설계 그대로).
- 백업 조각 안의 모양(DB 사본·바뀐 줄 묶음·사진 묶음), 틀림을 세는 창을 만드는 법, `invKey`·`invGenKey` 밖의 스크립트 속성 이름.

## 6. 설계에 물을 것
설계와 말이 다르거나 설계가 비어 있어서 확인이 필요한 것이에요. 답이 오기 전에는 이 문서대로 만들어요.
1. **실패 모양**: 9-4는 `{ok:false, code, msg}`인데, 여기서는 조율에서 정한 `{"error":{code, message}}`를 썼어요(입구는 설계 그대로). 설계 9-4의 글을 고칠까요?
2. **PC 주소**: 조율은 "API는 `/api/v1`"이지만 PC는 설계 9-4대로 `/pc/api`에 뒀어요(13장의 '앱에 값이 안 간다' 시험이 `/api/v1` 전체를 보니까요).
3. **한 사람 한 폰**: 둘째 폰을 [승인]하면 예전 폰을 저절로 [해제]해요(2-13). 4-3은 승인까지만 적었어요. 둘 다 두는 쪽일 수도 있어요.
4. **공용 폰의 사람 없는 열쇠**: 4-3은 "사람 없이 열려 있다"까지예요. [공용 폰으로] 때 그 폰의 열쇠가 사람 없는 열쇠로 바뀌고, 끝나면 아무 직원이나 이름·비밀번호로 다시 연다고 정했어요(2-2, 2-13).
5. **공용 폰 24시간**: '보내기 대기면 24시간까지'(4-3, 5-4)를 열쇠를 준 때부터 셌어요. [등록]을 누른 때부터일 수도 있어요.
6. **짝 없는 매장**: 직원이 [매장이 달라요]로 위치를 골랐어도, 늦게 도착한 묶음이어도 409 `place_unmapped`로 막아요(4-5의 글 그대로). 고른 위치로 받는 쪽이 나을 수 있어요.
7. **거래처의 기본 통신사**: 7장은 "앱에는 거래처 이름만"인데 5-1은 기본 통신사를 미리 골라 줘요. 그래서 `lists`에 `default_carrier`를 넣었어요.
8. **최소 앱 버전**: 설계는 `hello`가 알려 준다까지예요. 여기서는 낮은 앱을 서버가 403 `app_too_old`로 막아요(0-4).
9. **영수증 서명에 넣은 칸**: 5-4의 목록에 역할·표시 이름·위치·표시를 더했어요(4-5).
10. **확인한 뒤 고치기**: 6-3·7장이 말한 것은 통신사·입고가·결제예요. 거래처·받은 방식·송장번호·비고·불량도 확인한 뒤에 고칠 수 있게 뒀어요(기록이 남아요).
11. **'같은 번호 다른 모델?'의 기준**: 두 모델을 모델명 + 색상(`model_id`)으로 견줘요. 서버 표가 모르는 박스는 견줄 수 없어서 그냥 `blocked`예요(2-4).
12. **관리자의 새 브라우저**: 승인 없이 알림만 보내요(2-8). 개통실처럼 승인해 줄 사람이 따로 없어서요.
13. **묶음 반려 취소의 범위**: [반려]로 반려된 폰만 되돌려요. 그 전에 [빼기]한 폰은 한 대씩 따로 되돌려요(2-13).
14. **처음 `claim` 전의 입구**: 어느 서버 번호에나 `not_active`로 답해요(3-1). 설계는 `claim` 뒤만 적었어요.
