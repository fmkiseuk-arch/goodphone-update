# 굳폰 재고 1단계 약속 문서: 주고받는 모양

2026-12-04 · 서버(`inventory/server`) · 출퇴근 입구(`attendance/Code.gs`) · PC 화면 · 앱 0.1.0을 따로 만들어도 서로 맞게 하려는 문서예요.
기준은 승인된 1단계 설계 [`2026-12-03-inventory-stage1-server-design.md`](2026-12-03-inventory-stage1-server-design.md)(아래 '설계')예요.

- 괄호 안 숫자 (4-5)는 설계의 절이에요. 이 문서의 절을 가리킬 때는 '이 문서 4-5'처럼 '이 문서'를 붙여요(설계에도 4-1~4-5가 있어서 겹쳐요). 0-3·1-10·2-7·3-2·4-8처럼 설계에 없는 번호와 '6장 N번'은 늘 이 문서예요. 설계와 이 문서가 다르면 설계가 맞고, 이 문서를 고쳐요.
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
| 서버 안 번호 | `unit_id`·`model_id`·`supplier_id`·`place_id`·`device_id`·`event_id`는 정수. 그 가운데 `supplier_id`·`place_id`는 차례로 매기지 않고 1~2,147,483,647에서 **무작위로** 뽑아요(겹치면 다시 뽑아요, 6장 23번). 폰의 초안과 영수증에 남는 번호라서, 되살린 DB에서 같은 번호가 다른 거래처·위치에 다시 쓰이지 않게요. 아래 예시의 작은 숫자는 읽기 쉽게 쓴 것이에요 |
| 브랜드 `brand` | `apple`(아이폰) · `samsung`(갤럭시). 스캐너의 `"아이폰"`·`"갤럭시"`는 앱이 바꿔서 보내요 |
| 번호 `number` | 폰클 번호(대문자). 아이폰 일련번호 10자리(옛 모델 12자리), 갤럭시 숫자 7자리(9-1) |
| 비밀번호 | 늘 JSON 문자열(앞자리 0이 사라지지 않게) |
| 없는 값 | `null`과 '칸이 없음'은 같은 뜻이에요. 받는 쪽은 모르는 칸을 무시해요. PC의 `PATCH` 요청만은 달라요 **[정함]**: 칸이 없으면 '안 바꿈', `null`이면 '비움'이에요. 비울 수 있는 칸은 값이 없어도 되는 이것뿐이에요: 폰의 `cost`(입고가 지움)·`payment`(다시 묶음의 결제를 따라감)·`note`, 묶음의 `payment`(다시 거래처의 기본 결제로)·`tracking_no`·`note`, 거래처의 `default_carrier`, 모델명 줄의 `pet_name`·`capacity`·`release_price`. 그 밖의 칸에 `null`이 오면 400 `bad_request`(`field`)예요 |

### 0-2. 주소 · 로그인 · 머리글
- 앱 API는 `/api/v1/…`, PC API는 `/pc/api/…`, PC 사진은 `/pc/photos/…`예요(9-4). PC 화면은 서버와 같은 exe에 들어 있어서 판이 늘 같아요. 그래서 PC 쪽에는 버전을 붙이지 않아요.
- 앱 요청: `Authorization: Bearer <열쇠>` + `X-Gp-App-Version: 0.1.0` + `User-Agent: goodphone-inventory/0.1.0 (Android)`(9-4, 12장).
- PC 요청: 쿠키 `__Host-gp_pc`(HttpOnly, Secure, SameSite=Strict, Path=/). 바꾸는 요청(GET·HEAD가 아닌 것)은 `Origin`이 서버의 공개 주소와 **정확히** 같아야 해요. 아니면 403 `bad_origin`(9-4, 11-2). PC 화면은 CSP `default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'`로 나가요. 인라인 스크립트 없이 만들고, 서버에서 온 글은 `textContent`로만 그려요(9-4).
- 로그인 없이 되는 것은 이것뿐이에요(11-6): `GET /api/v1/hello`, `POST /api/v1/login`·`login/wait`, `POST /pc/api/login`·`login/wait`, 그리고 PC 화면 파일(`/pc`와 그 화면이 쓰는 JS·CSS. 재고 내용이 하나도 없어요) **[정함]**. 로그인 화면은 로그인 전에 열려야 해서요. 사진(`/pc/photos`)과 나머지는 모두 로그인이 있어야 해요.
- **47180의 모든 응답**에 `Cache-Control: no-store`와 `X-Robots-Tag: noindex, nofollow`를 붙여요(11-2 ③, 11-6). 앱 API·PC API의 성공과 실패, 사진과 미리 보기, PC 화면 파일, 그리고 없는 주소(404)·틀린 메서드(405)·큰 본문(413)처럼 길잡이(라우터)가 스스로 내는 답까지 전부예요. 그래서 맨 바깥 층 하나에서 붙여요(API 층에서만 붙이면 사진과 화면 파일이 빠져요). 13장의 시험은 모든 주소와 없는 주소·틀린 메서드를 하나씩 불러 두 머리글을 봐요. 앱은 이 머리글에 기대지 않아요(클라우드플레어가 스스로 내는 오류 페이지에는 없어요).
- `/api/v1`과 `/pc/api`의 **모든 응답**(실패와 404·405·413 포함)에 머리글 `X-Gp-Epoch`(DB 판 번호, 5-4)와 `X-Gp-Now`(서버 시계 ms, 4-5)를 붙여요. 사진과 PC 화면 파일에는 안 붙여요.
- **서버 시계** = PC 시계를 마지막으로 잰 구글 시각(입구의 `now`)과의 차이만큼 고친 값이에요(아직 못 쟀으면 PC 시계 그대로, 11-5). `X-Gp-Now`, `hello`의 `now`, 서버가 적는 모든 때(`received_at`, 기록의 `at` 등), 2-5의 '받은 때'와 5분·30분·15일 견주기가 모두 이 시계예요. 고치지 않은 PC 시각은 4-8의 `clock_offset_ms`를 재는 데만 써요.
- 앱은 응답을 받은 순간의 `X-Gp-Now − 폰 시각`을 '폰 시계 차이'로 파일에 적어 둬요. 두 머리글이 다 있고 503이 아닌 우리 서버의 답으로만 고쳐요. `hello`의 답으로는 고치지 않아요('재고 서버 아님'인 PC도 `hello`에는 200으로 답해요, 1-10). 되살아난 옛 PC의 시계로 덮이지 않게요. [등록]을 누를 때의 값을 그 묶음의 `clock_offset_ms`로 넣고 그 뒤로는 안 바꿔요.
- 본문은 `application/json; charset=utf-8`이에요. CORS 머리글은 보내지 않아요(앱은 러스트에서, PC는 같은 주소에서 불러요).

### 0-3. 실패 모양
- HTTP 상태 + `{"error":{"code":"snake_case","message":"화면에 그대로 띄울 한국어 한 줄", …코드마다 더 주는 칸}}`. 코드는 1-10 표가 전부예요. 성공은 200과 JSON 객체예요.
- `/api/v1`과 `/pc/api` 안에서는 길잡이가 스스로 내는 답(없는 주소 404 `not_found`, 틀린 메서드 405 `method_not_allowed`, 큰 본문 413 `too_large`, 본문을 못 읽음 400 `bad_request`)과 서버 자신의 오류(500 `internal`)도 모두 이 JSON 모양과 `X-Gp-*` 머리글로 나가요. 글자만 있는 기본 오류 답은 내지 않아요(앱이 '보내는 중'으로 끝없이 다시 보내게 돼요).
- 앱은 `code`로 갈라요. 보내기 대기(5-4)는 답을 **이 순서로** 나눠요.
  1. 연결 실패·시간 초과·인증서 실패 → **보내는 중**(저절로 다시).
  2. 본문이 JSON 객체가 아님 → **보내는 중**. 상태 숫자가 무엇이든요(클라우드플레어나 와이파이 로그인 화면이 내는 403 웹 페이지 같은 것).
  3. 200이고 기다린 칸이 있음 → **받음**. `POST batches`는 `batch_id`가 보낸 것과 같고 `state`와 `receipt.sig`가 있을 때, `PUT photos`는 `stored:true`일 때예요. 200인데 칸이 안 맞으면 2처럼 다뤄요(엉뚱한 서버의 답으로 대기를 지우지 않게).
  4. `{"error":{code, message}}` → 408·429·5xx는 **보내는 중**, 나머지 4xx는 **고칠 것 있음**(사람이 열어 봐요. `code`와 `message`를 그 묶음에 적어 둬요). 달리 다루는 코드는 1-10 아래에 있어요.

### 0-4. 버전
- v1은 칸을 **더하기만** 해요(칸의 종류와 뜻은 안 바꿔요). 깨지는 바꿈이 필요하면 `/api/v2`를 옆에 만들고 v1은 그대로 받아요(9-4).
- 판 번호는 `숫자.숫자.숫자`이고 숫자로 견줘요. 서버 설정 `min_app_version`보다 낮은 앱은 `/api/v1`에서 `hello`만 되고 나머지는 403 `app_too_old`("앱을 업데이트해 주세요")예요(6장 8번. `/pc/api`에는 이 규칙이 없어요, 0-2). `X-Gp-App-Version` 머리글이 없거나 `숫자.숫자.숫자` 꼴이 아니면 `min_app_version`이 무엇이든(`0.0.0`이어도) 같은 403이에요 **[정함]**. 버전은 주소와 메서드가 맞는 요청에서 열쇠보다 먼저, 본문을 읽기 전에 봐요(열쇠가 없거나 끊긴 요청도 401이 아니라 이 403이에요). 다만 서버가 '재고 서버 아님'이거나 켠 뒤 첫 `hello`의 답을 기다리는 중이면 그것이 먼저예요: `hello`가 아닌 `/api/v1` 요청은 버전도 보지 않고 503이에요(`not_active` 또는 `busy`. 1-10, 3-1). 이 답을 받은 앱은 보내기 대기의 묶음과 영수증을 **하나도 버리지 않고** 그대로 두고, 업데이트한 뒤에 다시 보내요.

### 0-5. 크기 한도

| 무엇 | 한도 | 넘으면 |
|---|---|---|
| JSON 요청 | 1MB(9-4) | 413 `too_large` |
| 사진 | 8MB, JPEG만(5-5). 크기는 받으면서 세요(`Content-Length`만 믿지 않아요) | 413 `too_large` · 400 `photo_bad` |
| 한 묶음 · 한 번의 미리 검사 | 500대 **[정함]**(1MB 안에 들어오고 큰 설계의 '한 번에 200대'보다 넉넉해요) | 400 `bad_request` |
| 한 대에 붙는 사진 | 4장 **[정함]**(아무 파일이나 쌓이지 않게, 5-5) | 400 `bad_request` |
| PC 번호 찾기 · 붙여넣기 | 500줄 **[정함]** | 400 `bad_request` |
| 글 칸 | 사유·비고 200자, 이름 60자, 송장번호 40자 **[정함]**. 이름은 앞뒤 빈칸을 빼고 비어 있지 않아야 해요 | 400 `bad_request` |
| 돈(입고가·출고가) | 0~100,000,000의 정수 **[정함]** | 400 `bad_request` |

- 본문을 다 읽기 전에 답이 정해지면(열쇠·버전·쓰기 멈춤, 이미 받은 사진, 기다리지 않는 사진, 크기 넘침 등) 서버는 받은 본문을 64MB까지 읽어서 버린 뒤 답해요 **[정함]**. 본문을 남긴 채 답하면 연결이 끊겨 폰이 답을 못 받을 수 있어서요. 64MB를 넘으면 답을 보내고 연결을 끊어요.

### 0-6. 두 번 보내도 되는 것

| 요청 | 규칙 |
|---|---|
| `POST batches` | 같은 `batch_id`가 이미 들어와 있으면 본문을 보지 않고 처음 결과를 돌려줘요(5-3). 같은 `batch_id`가 같은 순간에 둘 와도 하나만 들어가고 둘 다 같은 200이에요(2-5의 6). 막혀서 안 받은 묶음은 저장되지 않아서, 고쳐서 같은 `batch_id`로 다시 보내면 새로 검사해요 |
| `POST check` | 몇 번 불러도 같은 답. 관찰 기록은 (`batch_id`, 번호)마다 한 번만(9-5) |
| `PUT photos` | 같은 사진은 한 번만 저장해요. 이미 받은 사진이 다시 오면 본문을 저장·검사하지 않고 200이에요(2-6의 순서. 본문은 0-5처럼 읽어서 버려요) |
| 로그인 | 멱등이 아니에요(틀림을 세요). 앱은 응답을 못 받았다고 저절로 다시 보내지 않아요 |
| PC의 확인·반려·빼기·되돌리기 | 상태가 이미 바뀌었으면 409 `bad_state`(두 번 되지 않아요) |
| 출퇴근 입구 | 같은 기능의 같은 `req`는 처음 답을 그대로 받아요. 비밀번호를 다시 보지 않고, 틀림·알림·하루 양을 다시 세지 않고, 드라이브에 다시 쓰지 않아요(3-1) |

### 0-7. 만드는 사람에게: 도구 판
만드는 기계의 rustc는 1.97.0이고, CI(ubuntu-26.04, windows-2025-vs2026)의 rustc는 1.100.x예요. node는 v22예요. 두 rustc에서 다 빌드되게 써요(1.97.0에 없는 기능은 쓰지 않아요).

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

**시험 묶음**(표시 `test`, 9-2)은 살아 있는 번호를 막지도 막히지도 않고 세는 값에서 빠져요 **[정함: 설계의 '숫자에서 빠지고'를 여기까지로 봤어요]**.
- `check`와 등록의 막힘 검사는 시험 폰을 보지 않아요(진짜 번호가 시험 폰 때문에 `blocked`·`rejected_before`가 되지 않아요). 시험하는 사람이 보낸 번호는 규칙(`invalid`)만 보고 막지 않아요(`check`도 등록과 같은 답).
- 빠지는 값: `pending_count`(탭 제목의 수), 원가 대기(`cost-wait`의 목록과 `total`).
- 그대로 나오는 곳: PC의 묶음 목록·묶음 보기(`flags`에 `test`), 번호 찾기(앱·PC), 앱의 최근 입고. 앱 쪽 줄에는 `test: true`가 붙어요.
- 등록한 지 6시간 뒤 서버(`system`)가 그 묶음의 `pending`·`stock` 폰을 모두 `rejected`로 바꿔요(사유 `시험`, 기록 `batch_rejected`).

### 1-3. 묶음 상태 (6-2, 9-2) — 안의 폰으로 정해요

| 값 | 화면 글 | 언제 |
|---|---|---|
| `pending` | 확인 대기 | `pending` 폰이 하나라도 있음 |
| `confirmed` | 확인 | `pending`이 없고 `stock` 폰이 있음 |
| `rejected` | 반려 | 모든 폰이 `rejected` |

### 1-4. 표시

| 어디 | 값 | 화면 글 | 설계 |
|---|---|---|---|
| 묶음 `flags[]` | `place_guess` | 짐작 | 4-5 |
| | `place_changed` | 매장 바꿈 | 4-5 |
| | `no_attendance` | 출근 기록 없음 | 4-5 |
| | `phone_clock` | 폰 시계 | 4-5 |
| | `test` | 시험 | 9-2 |
| 묶음 `marks{}`(PC만, 세는 값) | `carrier_unknown` | 통신사 모름 n대 | 6-3 |
| | `new_model` · `manual` | 새 모델 n · 손입력 n | 6-1 |
| | `photos_have` / `photos_want` | 사진 n/n | 6-1 |
| | `cost_wait` | 원가 대기 n(2026-12-23부터 화면의 n은 `cost_left`, 붙여넣기 입고 4-6) | 7 |
| 한 대 | `read`가 `manual`·`corrected` | 손입력 | 5-1 |
| | `defect: true` | 불량(아니면 정상) | 5-1 |
| | `cost: null`(PC만) | 원가 대기 | 7 |
| | `model: null` | 새 모델 | 5-2 |
| 사진 `status`(PC만) | `stored` · `waiting` · `lost` | 받음 · 올라오는 중 · 사진 없어짐 | 5-5 |

- `place_guess`는 위치를 출근 기록의 매장이 아닌 값으로 정했다는 표시예요: 찍은매장이 비어 소속으로 넣었거나(2-5의 '`staff`의 위치'), 짝 없는 매장이라 폰이 알던 위치로 넣었어요(2-5의 표). PC는 두 까닭을 가르지 않고 '짐작' 하나로 보여 줘요.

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
| 모델이 어디서 왔나 `model_source` | `table`(서버 표) · `supplier`(거래처의 평소 이름. 붙여넣기 입고 3-2) · `app_guess`(앱 추측) · `new`(새 모델) | 6-2 |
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
`ok` · `bad_key`(키 틀림) · `not_active`(재고 서버 아님) · `old_deploy`('함수를 찾을 수 없음: doPost'·승인이 필요하다는 화면, 다른 곳으로 넘김 → 새 버전으로 배포) · `access_setting`(구글 로그인 화면 → 웹 앱 액세스 설정) · `quota`(사용량 초과, 다음 날 풀림) · `unreachable`(연결 안 됨, 또는 구글이 잠깐 탈 난 화면: 5xx·429·'스크립트가 너무 많이 돌아요' 등. 기다리면 풀려서 다시 배포하라고 하지 않아요. 429·5xx는 답이 없는 것처럼 같은 `req`로 다시 보내요. 점검 GASREAL-3). 뒤의 넷은 JSON이 아닌 답을 서버가 나눠 본 값이에요.

### 1-10. API 실패 코드 (앱·PC 공통, 9-4)

| `code` | HTTP | 언제 | 더 주는 칸 |
|---|---|---|---|
| `bad_request` | 400 | 모양이 틀림, 한도·범위 넘음(0-5), 한 묶음에 같은 번호가 두 번, 없거나 안 쓰는 `supplier_id`·`place_id`(서명이 맞는 영수증은 달라요, 2-5의 6), 비울 수 없는 칸의 `null`(0-1), 목록에 없는 결제 방식 | `field`(어느 칸인지, 알 때만) |
| `bad_number` | 400 | `POST batches`: 번호 규칙에 안 맞는 번호가 있음(9-1). `check`는 이 코드 대신 판정 `invalid`로 답해요 | `units[]` |
| `bad_carrier` | 400 | `POST batches`: 통신사가 없거나 목록에 없는 값(5-3). PC: 목록에 없는 통신사 | `units[]`(앱만) |
| `photo_bad` | 400 | JPEG가 아님, 내용의 SHA-256이 이름과 다름(5-5) | |
| `pin_too_short` | 400 | PC 개통실 로그인: 숫자 6자리가 아님(4-4) | |
| `unauthorized` | 401 | 열쇠·쿠키·대기표가 없거나 끝났거나 끊김(해제, 세대 값 바뀜, PC는 판 번호가 새로 생김), 공용 폰 묶음 열쇠의 2시간·24시간이 지남(글에 그 까닭을 적어요) → 다시 로그인 | |
| `bad_credentials` | 401 | 이름이나 비밀번호가 맞지 않음 | |
| `forbidden` | 403 | 그 역할이나 그 열쇠로는 안 되는 일 | |
| `need_person` | 403 | 공용 폰의 사람 없는 열쇠로 사람이 필요한 일을 함 → 이름·비밀번호 | |
| `app_too_old` | 403 | `hello`가 아닌 `/api/v1` 요청의 앱 버전이 최소 앱 버전보다 낮음, 또는 `X-Gp-App-Version`이 없거나 `숫자.숫자.숫자` 꼴이 아님(0-4) | `min_app_version` |
| `bad_origin` | 403 | PC: `Origin`이 서버 주소와 다름 | |
| `dup_name` | 403 | "같은 이름이 둘 있어요. 사장님께 말해 주세요"(4-2) | |
| `no_pin` | 403 | 출퇴근 비밀번호가 아직 없음(글은 입구가 준 4-2의 문장 그대로) | |
| `weak_admin_pin` | 403 | 관리자 비밀번호가 맞지만 너무 쉬움(4-4) | |
| `device_owned` | 403 | "이 폰은 ○○ 님 폰으로 등록돼 있어요. …"(4-3) | |
| `device_rejected` | 403 | 관리자가 그 폰·브라우저를 거절함. `login`과 `login/wait` 둘 다 이 답이에요. 관리자가 [해제]해야 다시 로그인돼요 | |
| `own_batch` | 403 | 내가 등록한 묶음을 내가 확인하려 함(4-1). [확인]에만 있어요 | |
| `not_found` | 404 | 그런 묶음·폰·사진·모델이 없음, 없는 주소 | |
| `method_not_allowed` | 405 | 그 주소에 없는 메서드 | |
| `not_working` | 409 | "출근부터 찍어 주세요"(30분 안에 도착한 묶음, 4-5) | |
| `place_unmapped` | 409 | "출퇴근 매장 '○○'이 재고 위치와 이어지지 않았어요"(4-5). 고른 위치가 없고, 늦게 도착한 묶음이면 `seen_place_id`도 없을 때만 나와요(2-5의 표). 위치를 골라 같은 `batch_id`로 다시 보내요. 정한 매장이 아예 없으면(소속 매장도 출근 매장도 비었으면) `store`는 `null`이고 글은 "출퇴근 앱에 소속 매장이 없어요. 관리자에게 말해 주세요"예요 **[정함]** | `store` |
| `batch_blocked` | 409 | 막힌 번호가 있어 묶음 전체를 안 받음(5-3) | `units[]` |
| `bad_state` | 409 | 지금 상태에서는 안 되는 일(재고를 다시 확인, 반려를 확인 등) | |
| `confirm_blocked` | 409 | [확인] 조건이 안 됨(6-2) | `blockers[]` |
| `duplicate` | 409 | "이미 있는 이름이에요": 거래처·위치·모델명·같은 모델명의 색상이 겹침(2-7) | `field` |
| `key_bound` | 409 | 그 열쇠가 이미 다른 모델에 붙어 있음(6-3) | `keys[]`, 걸린 것이 상품 바코드뿐이면 `gtin_only`(참. 2-11) |
| `code_differs` | 409 | [이름 붙이기]: 고른 모델이 번호의 회사나 상자에 적힌 기종과 다름(2-11) | |
| `number_alive` | 409 | 반려 취소: 그 번호가 다른 곳에 살아 있음(6-4) | `units[]` |
| `photo_not_wanted` | 409 | 어느 묶음도 기다리지 않는 사진(5-5) | |
| `too_large` | 413 | JSON 1MB, 사진 8MB를 넘음 | |
| `login_locked` | 429 | 로그인 잠김: (이름, 기기) 5번 → 10분, 주소마다 1시간 20번 → 1시간, 입구의 상한(4-2, 4-4) | `retry_after_s` |
| `internal` | 500 | "서버에 문제가 생겼어요. 잠시 뒤 다시 해 주세요"(서버 자신의 오류) | |
| `attendance_down` | 503 | 출퇴근 연결이 안 되고 대신 쓸 같은 날 값도 없음(4-5, 3-2) | |
| `not_active` | 503 | "이 PC는 더 이상 재고 서버가 아니에요"(11-4). 쓰기 멈춤. 앱 API는 읽기도 멈춰요(아래 '재고 서버 아님') | |
| `moving` | 503 | 옮기는 중(읽기는 되고 쓰기만 503, 11-4) | |
| `clock_wrong` | 503 | "서버 시계가 틀려요"(1시간 넘게 다름, 11-5). 쓰기 멈춤 | |
| `disk_low` | 503 | 남은 디스크 2GB 아래라 새 사진을 미룸(11-5) | `retry_after_s` |
| `busy` | 503 | 잠깐 뒤 다시(업데이트로 다시 뜨는 중 등). 서버가 켠 뒤 첫 `hello`의 답을 기다리는 동안 앱 API에 내요(3-1). 그 밖에 꼭 내는 때는 정하지 않았어요. 앱은 다른 5xx처럼 '보내는 중'으로 다뤄요 | |

- `units[]`의 한 줄은 `{brand, number, verdict, message}`에 막힌 번호면 `where{state, place_name, in_date}`가 더 와요. 409 `confirm_blocked`의 `blockers[]`에 오는 값은 `supplier_missing`·`model_missing`·`carrier_unknown` 셋이에요(2-10).
- 405·500은 설계 9-4의 상태 목록(400·401·403·404·409·413·429·503)에 없어요. **[정함]** 틀린 메서드와 서버 오류를 가리는 보통 상태라서 더했어요(0-3).
- 이름이 명단에 없음·퇴사·`예시직원`·비밀번호 틀림은 `bad_credentials` 하나로 답해요. **[정함]** 이름이 명단에 있는지 되도록 드러나지 않게요. `dup_name`과 `no_pin`은 4-2가 따로 알리라고 한 것이라 비밀번호를 보기 전에 그대로 답해요(틀림으로는 안 세요).
- **주소마다의 제한**(1시간 20번)은 로그인 주소(`POST login`, 앱·PC 둘 다)만 막아요 **[정함]**. 열쇠나 쿠키로 하는 요청과 `login/wait`는 안 막아요. 한 매장의 폰들은 같은 공유기 주소로 나와서, 누가 20번 틀려도 그 매장의 [등록]은 멈추지 않아야 해요(4-2, 9-4의 '서버 전체를 잠그는 제한은 두지 않아요').
- **쓰기 멈춤**(`not_active`·`moving`·`clock_wrong`): GET·HEAD가 아닌 요청은 모두 그 503이에요. 로그인(`login`·`login/wait`, 앱·PC 둘 다)도 쓰기예요. 다만 `check`, PC `lookup`, 미리 보기(`apply:false`)는 읽기로 쳐서 돼요(`check`는 이때 관찰 기록을 건너뛰어요. 다만 `not_active`일 때 앱의 `check`는 아래 '재고 서버 아님'대로 503이에요) **[정함]**. 읽는 요청이 곁들여 하는 쓰기(열쇠를 마지막으로 쓴 때, 기기를 마지막으로 본 때, `today_seen`)는 이때 건너뛰고, 평소에도 그 쓰기가 실패했다고 읽기를 실패로 만들지 않아요.
- **재고 서버 아님**(`not_active`)일 때는 한 가지가 더 있어요 **[정함]**: 앱 API(`/api/v1`)는 `hello`만 답하고, 나머지는 읽기(`check`·`lookup`·`me`도)까지 모두 503 `not_active`예요. 버전도 열쇠도 보지 않아요(401로 답하지 않아요). 옛 PC가 다시 켜져 같은 터널에 붙으면 폰의 요청 일부가 그 PC로 갈 수 있는데, 그 PC가 묵은 DB로 번호 찾기에 틀린 답을 주거나 새 서버가 준 열쇠를 모른다며 로그인을 풀어 버리면 안 되니까요(11-4). PC 화면(`/pc/api`)은 이미 로그인해 있는 브라우저의 읽기만 돼요. PC 로그인은 쓰기라서 다른 쓰기 멈춤 때처럼 503 `not_active`이고, 로그인 화면은 그 글("이 PC는 더 이상 재고 서버가 아니에요")을 그대로 보여 줘요. 상태를 보고 푸는 곳은 그 PC의 설치 화면(47181)이에요(6-1, 11-4). 이 상태는 데이터 폴더의 파일에 적어 둬서(DB·백업에는 안 넣어요) PC가 다시 켜져도 `hello`가 `ok`로 올 때까지 그대로예요(3-2). 한 번도 거절당한 적이 없는 옛 PC(꺼져 있는 동안 다른 PC가 재고 서버가 됨)에는 이 파일이 없어요. 그 경우는 켠 뒤 첫 `hello`를 기다리는 규칙이 막아요(3-1).
- **앱이 달리 다루는 코드**(0-3의 4에 더해요). 앱은 서버의 `message`를 그대로 보여 줘요.
  - `app_too_old`: 업데이트 안내를 띄워요. 보내기 대기와 영수증은 그대로 두고 업데이트한 뒤 다시 보내요(0-4).
  - `unauthorized`·`need_person`: 로그인으로 가요. 보내기 대기는 그대로예요(4-3).
  - `not_working`·`place_unmapped`: 묶음의 폰 목록을 고치지 않고 다시 보내면 되는 '고칠 것 있음'이에요(출근을 찍고 / 위치를 고르고). `batch_blocked`·`bad_number`·`bad_carrier`·`bad_request`·`too_large`는 묶음을 고쳐야 해요.
  - 사진(`PUT photos`)의 실패는 그 파일의 일이에요. 묶음을 '고칠 것 있음'으로 만들지 않아요(2-6).
  - `check`의 실패는 [등록]을 막지 않아요(5-2). 로그인의 실패는 보여 주기만 하고 저절로 다시 보내지 않아요(`login_locked`는 `retry_after_s`만큼 남은 시간을 같이 보여 줘요). `logout`은 어떤 답이 와도 폰의 열쇠를 지워요.

### 1-11. 출퇴근 입구 실패 코드 (10장)

| `code` | 언제 | 틀림으로 세나(3-5) |
|---|---|---|
| `bad_key` | 키가 틀림 | 키 틀림으로만 |
| `bad_request` | 본문을 못 읽음, 칸이 빠짐, 모양이 틀림(`req`가 UUID가 아님 등), 크기 넘음, 빈 비밀번호 | 아니요 |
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
| `device_wait` | 새 기기(가게 폰·PC 브라우저)가 승인 대기에 들어감(화면 U5. 같은 기기의 같은 사람이 다시 눌러 받은 새 대기표는 빼요) | `name` | 재고: 새 기기가 승인을 기다려요({name}) | 10 |

`name`은 명단의 이름(정확히 같은 글)이거나 `관리자`여야 하고(아무 글이나 끼워 넣지 못하게), `n`은 0~99999의 정수예요. 표의 '칸'이 빠졌거나 이 규칙에 안 맞으면 `bad_request`이고 아무것도 안 보내요. '하루'는 한국 날짜예요(두 표 모두).

**입구가 스스로 보내는 것**(`invWatch_`, 서버가 부르지 않아요)

| `code` | 언제 | 글 | 상한 |
|---|---|---|---|
| `pc_down` | 지금 재고 서버의 `hello`가 30분 넘게 없음 | 재고 서버 PC가 꺼졌거나 인터넷이 끊긴 것 같아요 | 6시간에 한 번 |
| `pc_back` | 그 뒤 다시 옴 | 재고 서버가 다시 연결됐어요 | 꺼짐 알림 하나에 한 번 |
| `tunnel_down` | PC는 살아 있는데 1시간마다 열어 보는 공개 주소가 안 열림 | 재고 서버는 켜져 있는데 밖에서 주소가 안 열려요. 연결 프로그램을 확인해 주세요 | 6시간에 한 번 |
| `backup_stale` | 다 모인 전체 백업(`backup_done`)이 36시간 넘게 없음(설계의 '하루 넘게'에 늦는 날의 여유) | 재고 백업이 하루 넘게 안 됐어요 | 하루 한 번 |
| `sac_on` | 상태의 `smart_app_control`이 `on`이나 `eval` **[정함]**(`unknown`은 읽지 못한 것이라 알리지 않고 PC 화면 [서버 상태]에 '모름'으로만 보여요. PC 맨 위 줄의 `sac_on`도 같은 때예요) | 재고 서버 PC의 스마트 앱 컨트롤이 켜져 있거나 '평가' 중이에요. '끔'으로 바꿔 주세요(켜져 있으면 다음 시작부터 서버가 막혀요) | 하루 한 번 |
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

열쇠 범위마다 되는 일이에요 **[정함]**(4-3, 5-4).

| 주소 | 사람 있는 `device` 열쇠(내 폰) | 사람 없는 `device` 열쇠(공용 폰) | `batch` 열쇠(공용 폰의 묶음 하나) |
|---|---|---|---|
| `me` · `lists` · `lookup` · `logout` | 됨 | 됨 | 됨 |
| `check` | 됨 | 403 `need_person` | 본문의 `batch_id`가 그 묶음일 때만(아니면 403 `forbidden`) |
| `POST batches` 새 등록 | 됨 | 403 `need_person` | 그 `batch_id`만(아니면 403 `forbidden`), 2시간 규칙(2-5) |
| `POST batches` 이미 들어온 `batch_id`, 서명이 맞는 영수증 | 됨 | 됨 | 됨(다른 묶음의 것도) |
| `GET batches/{id}/photos` · `PUT photos` | 됨 | 됨 | 됨 |
| `batches/recent` | 됨 | 403 `need_person` | 됨(그 사람으로) |

- 공용 폰의 앱은 열쇠를 둘 다 들고 있어요: 사람 없는 기기 열쇠 하나와 묶음마다의 `batch` 열쇠(`batch_id` → 열쇠). `batch` 열쇠를 받아도 기기 열쇠를 덮어쓰지 않아요. 그 묶음의 `check`·등록·`recent`는 묶음 열쇠로, 나머지(`me`·`lists`·`lookup`·사진·영수증 다시 보내기)는 기기 열쇠로 불러요. `batch` 열쇠는 24시간에 끝나지만 사진은 7일까지 올라가니까, 사진은 늘 기기 열쇠로 보내요. `batch` 열쇠로 `logout`하면 그 열쇠만 지워져요.
- 관리자는 앱에 로그인하지 않아요(4-1). 사람이 필요한 주소를 사람 없는 열쇠로 부르면 403 `need_person`이에요.
- **앱 응답에 절대 없는 칸 이름**(7장, 9-4, 13장의 시험이 이 목록으로 봐요): `cost`·`cost_auto`·`cost_cleared`·`cost_rule`·`cost_wait`·`cost_wait_count`·`cost_wait_fill`·`payment`·`payment_own`·`payment_methods`·`default_payment`·`release_price`·`marks`·`data`·`auto`·`before`·`after`. 시험은 응답 JSON의 모든 깊이에서 칸 이름을 봐요. 기록은 1-8의 '가요' 다섯 가지와 정해진 칸만 가요.

### 2-2. `hello` · 로그인 · `me` · `lists`

```jsonc
GET /api/v1/hello → {"server_version":"0.1.0","min_app_version":"0.1.0","now":1796360703000,"epoch":"5f3a9c0e1b2d4f6a8c7e9d0b1a2f3c4d","hide_recents":false}

POST /api/v1/login  {"name":"김시험","pin":"0420","install_id":"3d6f0a52-1c7b-4e8a-9f10-aa00bb11cc22","device_model":"SM-A000X","batch_id":null}
→ {"status":"ok","token":"gp1_…","me":{ …GET me와 같은 모양… }}
→ {"status":"pending","wait_ticket":"gw1_…","message":"관리자 승인을 기다리고 있어요"}

POST /api/v1/login/wait  {"wait_ticket":"gw1_…"}  → {"status":"pending"} 또는 위의 "ok" 모양        (30초마다, 4-3)
POST /api/v1/logout → {}        (그 열쇠를 지워요. 보내기 대기가 비었는지는 앱이 봐요, 4-3)
```

- `install_id`(설치 번호)는 앱이 처음 켤 때 만든 UUID v4예요 **[정함]**. 이름은 빈칸을 모두 빼고 맞춰요(입구가 해요, 3-2). 서버는 입구가 돌려준 명단의 이름을 써요. `device_model`은 폰 모델 글이고 몰라도 돼요(`null`이면 PC에 '모델 모름') **[정함]**. 0.1.0의 앱은 스캔 결과에서만 폰 모델을 알 수 있어서요(12장은 스캐너에 `format` 칸 하나만 더해요).
- 서버는 먼저 잠금을 보고(429), 입구 `login`으로 확인해요(비밀번호는 저장도 기록도 안 해요). 맞은 뒤에 그 폰의 **지금 상태 하나**로 아래 줄을 골라요(4-3). 기기 줄은 `install_id`마다 하나예요.

| 그 폰(`install_id`)이 | 결과 |
|---|---|
| 처음 보는 폰이거나 [해제]된 폰이고, 그 사람의 승인된 폰이 없음 | 바로 그 사람 폰(`approved`) → `ok`, `device` 범위 열쇠 |
| 처음 보는 폰이거나 [해제]된 폰인데, 그 사람의 승인된 폰이 이미 있음 | `pending` → 대기표. 관리자가 [승인]하면 `login/wait`가 `ok`를 줘요 |
| 승인 대기 중인 폰 **[정함]** | 같은 사람이면 기기 줄은 그대로 두고 새 대기표를 줘요(예전 대기표는 끝나요. 서버가 해시만 가져서 같은 표를 다시 줄 수 없어요). 다른 사람이면 그 대기를 끝내고 위 두 줄처럼 다뤄요(대기 중인 폰은 아직 누구 것도 아니에요) |
| [거절]된 폰 **[정함]** | 403 `device_rejected`(누가 로그인하든). 관리자가 [해제]해야 '처음 보는 폰'으로 돌아가요 |
| 그 사람의 승인된 폰 | `ok` |
| 다른 사람의 승인된 폰 | 403 `device_owned` |
| 공용 폰이고 `batch_id`를 보냄 | `ok`, `batch` 범위 열쇠(그 묶음 하나에만. 폰 승인 없이, '내 폰' 자리도 안 차지해요) |
| 공용 폰이고 `batch_id`가 없음 | `ok`, 사람 없는 `device` 범위 열쇠(공용 폰의 열쇠가 끝났을 때 재직 직원 누구나 이름·비밀번호로 다시 여는 길, 6장 4번) |

- 공용 폰에서 입고를 시작하면(4-3) 앱이 이름·비밀번호를 묻고, **그때** 묶음 번호(UUID)를 만들어 `login`에 `batch_id`로 보내요. 그 번호가 그대로 그 입고 초안의 번호예요(5-1). 1/3 화면의 목록(`lists`)은 기기 열쇠로 받아요. 인터넷이 끊겨 있었으면 [등록]할 때 묻고(4-3), 24시간이 지나 다시 로그인할 때도 **같은 `batch_id`**를 보내요(본문과 `registered_at`은 그대로이고 등록한 사람만 새로 로그인한 사람이 돼요).
- 실패: 401 `bad_credentials` · 403 `dup_name`·`no_pin`·`device_owned`·`device_rejected`·`app_too_old`(0-4) · 429 `login_locked`(`retry_after_s`) · 503 `attendance_down`·`not_active`(1-10)·`busy`(3-1). 틀림은 (이름, `install_id`)마다 세요(처음 보는 기기도 자기 칸, 4-2).
- 대기표는 24시간이에요 **[정함]**. `login/wait`는 승인 전에는 몇 번이든 `pending`이고, `ok`를 한 번 주면 그 대기표는 끝나요 **[정함]**(그 답을 못 받았으면 다시 로그인해요. 승인된 폰이라 바로 `ok`예요). 끝난 대기표는 401, 거절됐으면 403 `device_rejected`예요.

```jsonc
GET /api/v1/me →
{"person":{"name":"김시험","gen":"9c1f0a7b3e5d4c2a8f6e1d0b9a7c5e3f","role":"staff","home_store":"다산","display":"다산 김시험 · 창동","test":false},
 "device":{"device_id":12,"shared":false},
 "session":{"scope":"device","batch_id":null,"expires_at":1801544700000,"register_until_at":null},
 "work":{"working":true,"place_id":3,"place_name":"창동","store":"창동","guess":false,"unmapped":false,"source":"live","as_of":1796360100000},
 "default_place_id":null}
```

- 공용 폰의 사람 없는 열쇠면 `person`과 `work`가 `null`이에요. `gen`(사람 세대 값)은 앱이 보내기 대기의 묶음마다 같이 적어 두는 값이에요(4-3). `batch` 열쇠면 `session.register_until_at`이 '열쇠를 준 때 + 2시간'이에요(그 뒤에 누른 [등록]은 401이라 앱이 미리 알려 줄 수 있게, 2-5). 다른 열쇠는 `null`이에요.
- `work.source`: `live`(지금 물었거나 10분 안에 받은 답) · `cached`(출퇴근 연결이 안 돼서 같은 날 남긴 값) · `none`(그것도 없음, `working`은 `null`)(4-5). 기억한 답이 `working:false`이고 5초보다 오래됐으면 `me`는 입구에 한 번 더 물어요(`work::sure`. 방금 물었다 실패한 `cached`면 다시 묻지 않아요). 출근 전에 앱을 켠 사람이 출근을 찍고 돌아오면 바로 그 매장으로 [찍어서 처리]와 [받을 이동]을 쓰게요 **[셋째 점검 FLOWALL-1]**.
- `working:false`면 앱이 "출근부터 찍어 주세요", `guess:true`면 "근무 매장: 창동(출근 위치가 없어 소속으로)"를 보여요.
- `unmapped:true`면 `place_id`·`place_name`이 `null`이고 `store`에 출퇴근 매장 이름이 그대로 있어요. 앱은 "출퇴근 매장 '○○'이 재고 위치와 이어지지 않았어요"를 보여 주고 입고 1/3에서 위치를 고르게 해요([매장이 달라요]와 같은 `place_id` + `place_reason`). 그렇게 고른 묶음은 받아요(2-5, 6장 6번). `login`의 `me`도 같은 모양이에요.
- `display`는 서버가 만들어요: `<소속매장> <이름>`, 근무 위치가 소속의 위치와 다르면 뒤에 ` · <근무위치>`(4-5. 예 `다산 김시험`, `다산 김시험 · 창동`). 소속 매장이 없으면(`home_store`가 `null`) 이름만 쓰고, 근무 위치를 알면 늘 ` · <근무위치>`를 붙여요(예 `김시험`, `김시험 · 창동`) **[정함]**. 앱은 `person.home_store`가 `null`인 답도 받아요. `office`의 `default_place_id`는 출근했으면 근무 위치, 아니면(근무 위치를 정할 수 없을 때도) 본점이에요(5-1). 본점은 번호나 이름으로 찾지 않아요(번호는 무작위이고 이름은 관리자가 바꿀 수 있어요). 사용 중인 위치 가운데 `lists`의 첫 줄(`sort`가 가장 작은 것, 같으면 이름 순으로 앞인 것)을 본점으로 봐요 **[정함]**. 사용 중인 위치가 없으면 `default_place_id`는 `null`이에요. 설치 때 처음 위치들을 만들면서 `본점`을 맨 앞 순서로 둬요.

```jsonc
GET /api/v1/lists →
{"suppliers":[{"supplier_id":4,"name":"시험거래처","default_carrier":"SKT"}],
 "receive_methods":["parcel","quick","direct","other"],"carriers":["SKT","KT","LG U+","자급제"],
 "places":[{"place_id":1,"name":"본점"},{"place_id":3,"name":"창동"}]}
```

- 사용 중인 것만, 화면에 보일 순서대로 줘요: 위치는 `sort` 순(같으면 이름 순), 거래처는 이름 순이에요(이름은 글자 코드 순) **[정함]**. 번호가 무작위라(0-1) 번호 순은 만든 순서가 아니에요. PC의 `GET lists`·`GET suppliers`·`GET places`도 같은 순서예요. 거래처는 이름과 기본 통신사만 가요(7장, 5-1, 6장 7번). `default_carrier`는 `null`이거나 지금 `carriers`에 있는 값이에요(앱은 목록에 없는 값이면 무시해요). `places`는 개통실의 위치 고르기와 직원의 [매장이 달라요]에 써요(9-4).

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
| `app_model` | `{model, colour, capacity}` 또는 `null` | 앱이 화면에 보여 준 이름(라벨 글씨·이름표·같은 모델 박스). 개통실에 힌트로 보여요(6-3). 기종이 안 적힌 상자면 옆 상자의 상품 바코드를 가려낼 때도 봐요(2-4) |
| `name_from` | `"gtin"` 또는 `null` | `app_model`을 무엇으로 얻었는지. 라벨을 못 읽은 상자의 이름을 상품 바코드로 얻었으면(같은 바코드로 읽은 옆 상자의 이름 · 이름표) `"gtin"`이에요: 그 이름은 그 바코드가 하는 말이라, 그 바코드를 의심할 때 안 봐요. 개통실에 주는 `app_model`에는 `"from":"gtin"`이 더 있어요. 없어도 되고(옛 앱), 다른 값은 없는 것과 같고, 내용 해시(4-4)에는 안 들어가요 **[2026-12-24]** |
| `photos` | `[{sha256, kind}]` | 그 폰의 사진 0~4장. 사진 하나가 여러 폰에 붙어도 돼요(5-5) |
| `via` · `name_text` | `"paste"` 또는 `null` · 글(120자까지) 또는 `null` | 앱의 [붙여넣기]로 넣은 폰과 그 줄에 적힌 이름(2026-12-23 붙여넣기 입고 3-9). 모델을 찾는 데 써요. 없어도 되고, 내용 해시(4-4)에는 안 들어가요 |

앱이 `photos`를 만드는 법 **[정함]**: 스캐너 결과에서 그 폰의 `photo` 파일 하나만 써요. 파일 이름이 `label-`로 시작하면 `label`, `marked-`로 시작하면 `marked`예요. 스캐너가 따로 남기는 진단 사진(`frame-…`)과 원본(`photo-…`, `import-…`), JPEG가 아닌 파일은 절대 올리지 않아요. `photo`가 없으면 `photos`는 빈 목록이에요. 4장은 서버의 한도일 뿐이에요. 손으로 넣은 번호(`manual`·`corrected`)에 사진이 없으면 [등록]을 막는 것은 앱이에요(5-1).

서버의 번호 확인(9-1): `raw`가 있으면 `goodphone-core`의 `number_of(raw, format)`이 (`brand`, `number`)와 같아야 해요. `format`이 `null`이면 `number_of`가 달리 읽는 종류마다 읽어서 하나라도 같으면 받아요. 지금은 `DATA_MATRIX`와 `CODE_128` 둘이에요(줄 바코드는 `CODE_39`든 무엇이든 같은 법으로 읽혀요). `raw`가 없으면 `number_ok`(아이폰 영어 대문자·숫자 10자리, 갤럭시 숫자 7자리)만 보고 손입력으로 표시해요. 아이폰 12자리는 `raw`가 있을 때만 받아요. 손으로 넣은 번호를 한 번 더 치게 하고 사진이 있는지 보는 것은 앱이 해요(5-1).

### 2-4. 미리 검사 `check` (5-2)

```jsonc
POST /api/v1/check  {"batch_id":"0b6f6f0e-3c1a-4d5e-9a7b-2f1e8c9d0a11","units":[ {2-3의 칸. carrier·photos는 없어도 돼요}, … ]}
→ {"units":[
   {"brand":"samsung","number":"0000001","verdict":"new","model":{"model_name":"SM-A175N_128G","pet_name":"갤럭시 A17","colour":"그레이","capacity":"128GB"}},
   {"brand":"samsung","number":"0000002","verdict":"blocked","message":"창동 재고에 이미 있어요(12/1 입고)","where":{"state":"stock","place_name":"창동","in_date":"2026-12-01"},"model":null},
   {"brand":"apple","number":"TESTSN0001","verdict":"rejected_before","message":"12/1 반려: 다른 매장 박스","model":null}],
  "counts":{"new":18,"blocked":1,"blocked_other_model":0,"rejected_before":1,"invalid":0,"new_model":2}}
```

- `check`는 모양이 맞으면 늘 200이고 폰마다 한 줄을 줘요. `counts`는 판정(1-7)마다의 대수이고, `new_model`만 판정이 아니라 `model`이 `null`인 폰의 수예요(다른 수와 겹쳐요). 규칙에 안 맞는 번호는 판정 `invalid`예요(400 `bad_number`·`bad_carrier`는 `POST batches`에만 있어요). `check`의 400은 `bad_request`(모양, 500대 넘음)뿐이에요.
- `model`은 서버 모델 표가 그 폰의 열쇠로 아는 모델이에요. `null`이면 새 모델이에요. 출고가는 안 가요. 열쇠는 `gtin`(의심이 아닐 때) → `label_key` → `code`(`code_one_colour`일 때) 순으로 찾아 처음 맞은 것을 써요 **[정함]**. 다만 여러 상자를 같이 비추다 옆 상자의 상품 바코드가 붙어 올 수 있어요: `label_key`나 `code`가 다른 모델이라고 하거나, 둘 다 모르는데 `gtin`의 모델이 번호의 회사나 `code`(기종이 없는 짧은 코드면 `label_key`, 거기에도 없으면 `app_model`의 이름. `name_from`이 `"gtin"`이면 안 봐요)에 적힌 기종과 다르면 `gtin`을 의심으로 보고 다음 열쇠를 써요. 그래도 모르면 `message`가 "옆 상자의 상품 바코드가 붙은 것 같아요. 그 상자만 따로 비춰 주세요"예요. 등록할 때도 같고, 그 폰은 `gtin_doubt`가 참으로 남아요(붙여넣기 입고 3-2 · 3-7) **[2026-12-23]**.
- `blocked_other_model`: 막혔는데, 이미 있는 그 번호의 모델과 지금 보낸 열쇠로 찾은 모델이 **둘 다 있고** `model_id`가 달라요(모델명(용량 포함) + 색상 한 쌍, 6장 11번). 어느 한쪽이라도 모델을 모르면 그냥 `blocked`예요. 이때만 관찰 기록 `obs_same_number_other_model`을 (`batch_id`, 번호)마다 한 번 남겨요(9-5). 앱에서는 `blocked`와 똑같이 막아요.
- 관찰 기록은 나중에 따져 볼 수 있게 이만큼 적어요. 기록의 `batch_id` = 보낸 묶음, `actor` = 보낸 사람, 그리고 `data`:
  `{"via":"check","brand":"samsung","number":"0000002","have":{"unit_id":77,"model_id":9,"batch_id":"…","state":"stock","place_id":3},"incoming":{"model_id":7,"matched_kind":"gtin","keys":{"gtin":"8800000000015","label_key":"SM-A175NZAA","code":"SMA175AA"}},"place_id":3}`
  `via`는 `check` 또는 `batches`(등록 때 막힘), `have`는 이미 있는 폰, `incoming`은 지금 온 박스(찾은 모델, 그 모델을 찾은 열쇠의 종류, 박스가 가진 열쇠들), 맨 끝 `place_id`는 보낸 사람의 그때 근무 위치(모르면 `null`)예요.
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
→ 200 {"batch_id":"0b6f6f0e-…","state":"pending","unit_count":2,"place":{"place_id":3,"name":"창동"},"registered_by":"다산 김시험 · 창동","registered_label":"다산 김시험",
       "registered_at":1796360698800,"in_date":"2026-12-04","flags":[],"missing_photos":["aaaa…","bbbb…"],
       "receipt":{"v":1,"batch_id":"0b6f6f0e-…","name":"김시험","gen":"9c1f0a7b…","role":"staff","display":"다산 김시험 · 창동",
                  "registered_at":1796360698800,"place_id":3,"flags":[],"content_hash":"…(64자)","sig":"…(64자)"}}
→ 409 {"error":{"code":"batch_blocked","message":"이미 재고에 있는 번호가 1개 있어요. 빼고 다시 등록해 주세요.",
       "units":[{"brand":"samsung","number":"0000001","verdict":"blocked","message":"창동 재고에 이미 있어요(12/1 입고)","where":{"state":"stock","place_name":"창동","in_date":"2026-12-01"}}]}}
```

서버가 하는 순서예요(5-3).
1. 열쇠가 살아 있는지 봐요(아니면 401). 범위는 아직 안 봐요.
2. `batch_id`가 이미 들어와 있으면 처음 결과(같은 영수증)에 지금의 `state`·`missing_photos`를 넣어 200을 줘요. 본문도, 열쇠가 누구 것인지도 안 봐요.
3. `receipt`가 있고 서명과 내용 해시가 맞으면(이 문서 4-4·4-5) 영수증에 적힌 사람·세대 값·역할·표시 이름·시각·위치·표시 그대로 넣어요. 어떤 열쇠든 돼요(사람 없는 열쇠, 다른 묶음의 `batch` 열쇠도). 출퇴근에 묻지 않고, 4·5와 아래 표를 건너뛰어 바로 6으로 가요(5분·15일 규칙도 안 봐요). 맞지 않으면 `receipt`가 없는 새 등록으로 다뤄요(5-4).
4. 새 등록이에요. 등록한 사람은 **열쇠로** 정해요(본문에 이름 칸이 없어요). 사람 없는 열쇠면 403 `need_person`, `batch` 범위 열쇠인데 그 `batch_id`가 아니면 403 `forbidden`이에요. 출퇴근 입구 `today`로 세대 값과 근무 매장을 물어요(전체 8초, 트랜잭션 밖, 3-1). 세대 값이 달라졌거나 명단에 없으면 그 열쇠를 끊고 401 `unauthorized`예요(4-2).
5. 시각과 위치를 정해요(아래 표).
6. 한 트랜잭션에서: `batch_id`를 **다시** 봐요(그사이 같은 묶음이 들어왔으면 2처럼 답하고 아무것도 안 써요. 고유 색인에 걸려도 500이 아니라 2의 답이에요) → 거래처·위치 번호(본문의 `supplier_id`·`place_id`가 없거나 안 쓰는 것이면 400 `bad_request`, `field`) → 번호 규칙(400 `bad_number`) → 통신사(400 `bad_carrier`) → 막힌 번호(409 `batch_blocked`. 하나라도 있으면 전체를 안 받고, 관찰 기록만 따로 남겨요) → 묶음과 폰을 `pending`으로 넣고 기록 `batch_registered`. 이때 거래처가 정해져 있으면 묶음의 결제를 그 거래처의 기본 결제(`default_payment`)로 채워요(거래처가 없으면 `null`. 2-7의 '묶음의 결제').
   - **서명이 맞는 영수증**(3)은 처음 받을 때 이미 본 것이라 덜 봐요 **[정함]**: 번호 규칙과 통신사 목록은 다시 보지 않고, '안 쓰는' 거래처·위치도 그대로 받아요(처음 받을 때는 쓰던 것이니까요). 모르는 `supplier_id`는 거래처 없이 넣어요(개통실이 [확인] 전에 골라요). 영수증의 `place_id`가 없는 위치일 때만 400 `bad_request`(`field`는 `place_id`)예요. 막힌 번호는 다시 봐요(그사이 같은 번호가 들어왔을 수 있어요, 5-4).
   - 모르거나 안 쓰는 `seen_place_id`는 어느 때든 없는 값으로 봐요(이 칸 때문에 400이 되지 않아요).

| 조건(4-5) | 결과 |
|---|---|
| `t = registered_at + clock_offset_ms` | 고친 [등록] 시각 |
| `t`가 받은 때보다 5분 넘게 늦거나, 받은 때보다 15일 넘게 이름 | `t`를 받은 때로 하고 `phone_clock` |
| `clock_offset_ms`의 크기가 5분을 넘음 | `phone_clock`(시각은 고친 `t` 그대로) |
| 받은 때 − `t`가 30분 안 | 받은 때의 근무로 정해요. 근무 기록이 없으면 409 `not_working` |
| 받은 때 − `t`가 30분을 넘음(늦게 도착) | `today {at: t}`의 근무로 정해요. 없으면 `seen_place_id`(없으면 소속의 위치)로 받고 `no_attendance`(이때는 `place_guess`를 붙이지 않아요. `no_attendance`가 이미 위치를 확인하라는 표시예요) |
| 출퇴근 연결이 안 됨 | 그 시각의 한국 날짜에 서버가 남겨 둔 값으로. 그것도 없으면 503 `attendance_down`(폰에 남아요). `office`는 근무를 안 보니 그대로 받아요 **[정함]** |
| `staff`의 위치 | 근무 위치. 찍은매장이 비어 소속으로 정했으면 `place_guess`. `place_id`를 보냈고 근무 위치와 다르면 그 위치로 넣고 `place_changed`(`place_reason` 꼭) |
| 그렇게 정한 매장(근무 매장, 늦게 온 묶음의 소속)이 재고 위치와 이어지지 않음(6장 6번) | ① `place_id`를 보냈으면([매장이 달라요], `place_reason` 꼭) 그 위치로 받고 `place_changed`. ② 안 보냈고 늦게 도착한 묶음(30분 넘음)이면 `seen_place_id`가 있을 때 그 위치로 받고 `place_guess`를 붙여요(출퇴근이 알려 준 매장에 맞는 위치가 없어서 폰이 알던 위치로 넣었다는 표시예요. 다른 표시는 위 줄들이 주는 그대로). ③ 그 밖에는 409 `place_unmapped`(`store` = 출퇴근 매장 이름). 앱은 '고칠 것 있음'으로 두고, 사람이 위치를 골라(`place_id` + `place_reason`) **같은 `batch_id`로** 다시 보내요(`registered_at`은 그대로) |
| `office`의 위치 | `place_id`가 꼭 있어야 해요(출근은 안 봐요, 4-1) |
| 입구가 `test`라고 한 사람 | `test`(살아 있는 번호를 안 막고 6시간 뒤 서버가 반려, 9-2) |
| 입고일 `in_date` | `t`의 한국 날짜 |

- 찍은 대수(`units`의 길이)와 `declared_count`가 다르면 `count_reason`이 있어야 해요(5-1). 없으면 400이에요.
- 공용 폰의 `batch` 열쇠는 고친 `t`가 '열쇠를 준 때 + 2시간'(`register_until_at`)을 넘으면 401 `unauthorized`예요(글에 "입고를 시작한 지 2시간이 지났어요"처럼 까닭을 적어요). 다시 이름·비밀번호를 넣은 사람 이름으로 가요(4-3, 2-2).
- 앱은 200을 받으면 본문과 `receipt`를 영수증으로 14일(200을 받은 때부터) 남겨요.
- **처음 보는 판 번호**(5-4): 우리 서버의 JSON 답 가운데 503이 아니고 `hello`의 답도 아닌 것의 `X-Gp-Epoch`만 쳐요(옮기는 중이거나 재고 서버가 아닌 PC의 답으로 시작하지 않게. 재고 서버가 아닌 PC도 `hello`에는 200으로 답해요). 처음 보는 값이면 그때 남아 있는 영수증마다 '다시 보낼 일'을 (판 번호, `batch_id`)로 만들어 파일에 적고, 원래 본문 그대로 + `receipt`로 보내요. 일마다 답을 보내기 대기와 똑같이 나눠요(0-3, 1-10): '받음'(200)이면 그 일은 끝이고, '보내는 중'이면 계속 다시 보내고, 401 `unauthorized`·403 `need_person`은 멈췄다가 로그인 뒤에, 403 `app_too_old`는 업데이트 뒤에 이어 해요. 그 밖의 '고칠 것 있음'(409 `batch_blocked`, 400 `bad_request` 등)이면 그 일은 끝나고(다시 보내도 같은 답이니까요) 그 묶음을 영수증에서 보내기 대기의 '고칠 것 있음'으로 되돌려요. 막힌 번호면 빼고, `field`가 `place_id`면(되살린 DB가 모르는 위치, 6장 23번) 위치를 골라(`place_id` + `place_reason`) 같은 `batch_id`로 보내요. 그렇게 고친 묶음은 본문이 달라져 새 등록이라, 등록한 사람은 보낸 열쇠의 사람이 돼요(`registered_at`은 그대로). 모든 일이 끝난 뒤에야 그 판 번호를 '본 번호'에 넣어요(중간에 끊겨도 이어서 해요). 열쇠가 하나도 없으면 로그인한 뒤에 해요.
- 카톡 머리글(5-3)은 `[입고] {place.name} · {registered_label} · {registered_at의 한국 시간 M/D HH:mm}`이에요(예 `[입고] 창동 · 다산 김시험 · 12/4 14:04`. 초는 버려요). `registered_label`은 `registered_by`에서 근무 위치를 뺀 `<소속매장> <이름>`이에요(위치가 두 번 나오지 않게). 둘째 줄은 앱이 가진 거래처·받은 방식·통신사별 대수로 만들어요. 시간은 폰의 시간대가 아니라 UTC+9로 써요.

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
- `PUT photos`를 서버가 보는 순서예요. ① 열쇠(401). ② 그 `sha256`이 이미 저장돼 있고 파일도 있으면 본문을 저장·검사하지 않고 200 `{"stored":true}`(응답을 못 받고 다시 보낸 사진). ③ 어느 묶음도 기다리지 않으면 본문을 저장·검사하지 않고 409 `photo_not_wanted`. ④ 디스크가 2GB 아래면 503 `disk_low`(새 사진만 미뤄요, 11-5). ⑤ 임시 파일로 받으면서 8MB를 세고(413 `too_large`), 파일 머리(`FF D8 FF`)와 SHA-256을 보고(400 `photo_bad`), 디스크에 확실히 쓰고 이름을 바꾼 뒤 DB에 넣고 200을 줘요.
- 앱은 사진의 실패로 묶음을 '고칠 것 있음'으로 만들지 않아요. `photo_not_wanted`면 그 파일을 그만 보내고 목록(`GET …/photos`)을 다시 물어요. `photo_bad`·`too_large`면 그 파일을 다시 보내지 않아요(PC에는 '올라오는 중'으로 남다가 '사진 없어짐'이 돼요). 503이면 `retry_after_s`(없으면 10분) 뒤에 다시 해요.
- 앱은 사진을 아직 들고 있는 묶음마다(확인될 때까지, 길어야 7일) 앱을 열 때 이 목록을 다시 물어요(1시간에 한 번까지). **[정함]** 서버가 켤 때 사진 파일이 없어진 것을 알았을 때(5-5) 폰이 다시 보내게 하는 길이에요. `state`가 `pending`이 아니고 `send`·`later`가 없으면 폰의 사진을 지워도 돼요.
- 목록이 404 `not_found`면 서버에 그 묶음이 없는 거예요(되살린 DB). 앱은 그 묶음의 '다시 보낼 일'을 만들어(그 답의 `X-Gp-Epoch`으로. 이미 있으면 그대로 둬요) 2-5의 '처음 보는 판 번호'와 똑같이 다뤄요: 200이면 끝이고, '고칠 것 있음'을 받으면 그 일은 끝나고 그 묶음이 보내기 대기로 돌아가요(5-4).
- 번호 찾기는 빈칸·하이픈을 빼고 대문자로 맞춰요 **[정함]**(손으로 친 번호도 맞게). 같은 번호가 예전에 반려됐다 다시 들어왔으면 모두, 최근 것부터 줘요. 없으면 `units`가 비어요. 앱에는 입고가·결제·사진이 없어요(8장).
- 최근 입고는 내 근무 위치(출근 전이면 소속의 위치 **[정함]**)의 최근 14일 묶음이고, `office`는 내가 등록한 묶음이에요(5-6). `office`는 `place`가 `null`이에요. 근무 위치를 정할 수 없는 사람(짝 없는 매장)도 `office`처럼 내가 등록한 묶음과 `place: null`을 받아요 **[정함]**. `reason`은 반려 사유예요. 시험 묶음의 줄과 번호 찾기의 시험 폰에는 `test: true`가 붙어요(1-2).

### 2-7. PC `/pc/api` 한눈에

| 주소 | 누가 | 하는 일 | 설계 |
|---|---|---|---|
| `POST login` · `POST login/wait` · `POST logout` | 누구나 / 대기표 / 쿠키 | 아래 2-8 | 4-4 |
| `GET session` | 쿠키 | `{role, name, display, expires_at, now, server_version, public_url, notices[], idle_logout, idle_minutes}`. 없으면 401. `public_url`은 서버의 공개 주소예요(주소 QR에 써요, 이 문서 4-2). `idle_logout`은 그 역할의 자동 로그아웃 켜기/끄기(관리자는 `admin_idle_logout`, 개통실·직원은 `office_staff_idle_logout`), `idle_minutes`는 `idle_logout_minutes`예요(2026-12-19 더함). `now`는 서버 시계의 지금(ms)이에요: 화면은 `expires_at - now`(남은 시간)로 끝나기 15분 전부터 '로그인이 ○분 뒤에 끝나요'를 보이고, 브라우저 시계와 견주지 않아요(실무자 점검 SLIP-6 · UX-2). 직원 답에도 있어요 | 4-4 |
| `POST session/active` | 쿠키 | 화면이 '손댔어요'를 알려요 **[실무자 점검 AUTH-1]**. 몸 `{}` → `{}`. 그 세션의 `last_used_at`을 지금으로 적어요(쓰기 멈춤이면 DB에 적지 않고 200이고, 서버가 그때를 메모리에 기억해 둬요: 멈춤이 풀리면 DB의 때와 기억한 때 가운데 늦은 쪽부터 세요. 이미 손 놓은 지 오래된 세션의 알림은 기억하지 않고, 서버를 다시 켜면 기억은 사라져요). 화면은 로그인할 때 한 번, 그 뒤로는 손댈 때(마우스·키보드) 1분에 한 번까지 불러요. 30초 새로 고침은 부르지 않아요. 서버는 PC 요청마다(이 주소도) 쿠키 세션을 찾은 바로 뒤에 봐요: 그 역할의 자동 로그아웃이 켜져 있고(`idle_logout`) 마지막으로 알린 때부터 `idle_logout_minutes` + 2분이 지났으면 세션을 끝내고(`ended_why = idle`) 401이에요. 그래서 탭을 닫고 떠난 PC에서 주소를 직접 쳐도 못 들어와요. 한 번도 알리지 않은 세션(`last_used_at` = `created_at`: 알릴 줄 모르는 옛 화면이 만든 것)과 쓰기 멈춤 동안은 서버가 세지 않아요(화면은 그대로 세요). 자동 로그아웃을 껐으면 끝내지 않아요 | 4-4 |
| `GET lists` | `office`·`admin` | 화면의 고르기 목록 `{places[{place_id, name}], carriers[], payment_methods[], receive_methods[]}`. 사용 중인 것만 줘요 **[정함]**(개통실이 위치·통신사·결제를 고칠 때 써요. `settings`·`places`는 관리자만 보니까요) | 6-2, 6-3, 7 |
| `GET batches?state=` | `office`·`admin` | 묶음 목록 `{pending_count, batches[]}`. `pending`은 오래된 것부터 전부, `confirmed`·`rejected`는 마지막 확인·반려가 14일 안인 것 **[정함]**을 그때가 최근인 것부터. 화면이 30초마다 불러요. **[화면 U3]** `confirmed`은 거르기를 받아요: `from`·`to`(한국 날짜 `YYYY-MM-DD`, 둘 다 있거나 둘 다 없음. 하나만 오면 없는 쪽, 모양이 틀리면 그 칸, `to`가 `from`보다 앞이면 `to`, `from`이 서버 오늘보다 92일 넘게 앞이면 `from`으로 400) → 그 날들에 확인한 것(14일 대신), `supplier_id`(정수) → 그 거래처, `pk=todo` → 폰클 표시가 없는 것(시험 묶음은 폰클에 넣지 않아서 빠져요 **[점검 MFLOWSTOCK-7]**). 답에 `totals{batch_count, unit_count, cost_sum, cost_wait}`이 더해져요(고른 묶음의 지우지 않고 반려되지 않은 폰. `cost_sum`은 입고가 합, `cost_wait`는 입고가 없는 수. 시험 묶음은 목록에는 남고(`pk=todo`만 빼요) `totals`의 네 수에서는 빠져요) | 6-1 |
| `GET batches/{batch_id}` | `office`·`admin` | 묶음 보기(2-9) | 6-2 |
| `PATCH batches/{batch_id}` | `office`·`admin` | 머리 고치기: `supplier_id`·`receive_method`·`tracking_no`·`payment`·`note`, 그리고 `place_id` + `reason`(위치는 `pending` 묶음만, 사유 꼭. 묶음의 옛 위치에 그대로 있는 `pending` 폰만 따라가고, 이관·위치 고치기로 이미 옮긴 폰은 그 자리에 남아요. 나머지는 반려된 묶음이 아니면 확인한 뒤에도, 6장 10번). 결제와 거래처를 바꿀 때 같이 일어나는 일은 표 아래 '묶음의 결제'·'거래처를 바꿀 때'에 있어요. 답은 묶음 보기(2-9)에 `cost_cleared`를 더한 것이에요 | 6-2, 7 |
| `POST batches/{batch_id}/confirm` | `office`·`admin` | [확인](2-10) | 6-2, 7 |
| `POST batches/{batch_id}/reject` | `office`·`admin` | [반려] `{reason}` → `pending` 폰 모두 `rejected` | 6-2 |
| `POST batches/{batch_id}/carrier` | `office`·`admin` | 통신사 한꺼번에 `{carrier, only_unknown}` → `{updated}`. 그 묶음의 `pending`·`stock` 폰과 확인 전에 팔린 폰(`out`인데 확인 표시가 없는 폰. [확인]이 그 폰의 통신사도 봐요)에 넣어요(`only_unknown`이면 `unknown`인 폰만) | 6-3 |
| `POST batches/{batch_id}/pk-done` | `office`·`admin` | '폰클 넣음' 표시 `{done}` → 묶음 보기(2-9). 확인된 묶음만(아니면 409 `bad_state`), `done`이 참/거짓이 아니면 400 `done`. 시험 묶음은 폰클에 올리지 않아서 `done:true`면 409 `bad_state`이고, 예전에 찍힌 표시를 지우는 `done:false`는 돼요 **[점검 MFLOWSTOCK-7]**. 지금과 같으면 그대로이고 기록도 없어요. 넣으면 `pk_done_at`·`pk_done_by`(누른 사람 표시 이름), 지우면 둘 다 `null`, 기록 `pk_done` `{done}` **[화면 U3]** | 화면 U3 |
| `POST units/{unit_id}/remove` | `office`·`admin` | [빼기] `{reason}` → 그 폰만 `rejected`(`pending`일 때만) | 6-2 |
| `PATCH units/{unit_id}` | `office`·`admin` | 한 대 고치기: `carrier`·`defect`·`note`·`cost`·`payment`. `pending`·`stock`일 때 돼요(확인한 뒤에도, 6-3·7장). `cost`에 숫자를 넣으면 사람이 넣은 값이 되고(`cost_auto: false`), `null`을 넣으면 입고가를 지워요(재고면 원가 대기). `payment`에 값을 넣으면 그 폰만의 결제가 되고(`payment_own: true`), `null`을 넣으면 다시 묶음의 결제를 따라가요(2-9) | 6-2, 6-3, 7 |
| `POST units/{unit_id}/model` | `office`·`admin` | [이름 붙이기](2-11) | 6-3 |
| `GET units/{unit_id}/model` · `POST model-keys/forget` | `office`·`admin` | [이름 붙이기] 창을 채울 후보 · 잘못 기억한 바코드나 글 잊기 | 2026-12-23 붙여넣기 입고 3-8·4-6 |
| `GET intake/lists` · `POST intake/read` · `GET intake/models` · `POST intake/photo` · `POST intake` | `staff`·`office`·`admin` | PC [입고하기]: 고르기 목록 · 붙이거나 찍은 줄 미리 보기 · 모델 찾기 · 사진의 바코드 · 넣기 | 2026-12-23 붙여넣기 입고 3-3~3-7 |
| `POST intake/fill` | `office`·`admin` | PC [입고하기]의 [확인 대기 n대에 넣기]: 이미 확인 대기에 있는 폰([확인] 전에 팔린 폰도)의 빈 모델 · 통신사 · 입고가를 한 번에 채우기(있는 값은 덮지 않아요. 사람이 고른 모델은 새 폰처럼 기억해요) | 2026-12-23 붙여넣기 입고 3-11 |
| `GET models?q=` | `office`·`admin` | 모델 표·찾기(모델명·펫네임·색상 일부. `q`가 없으면 전부. **[화면 U3]** 빈칸으로 나눈 낱말 모두(앞 8개)가 모델명·펫네임·용량·색상 어딘가에 들어 있어야 해요) → `{model_names[{model_name_id, model_name, pet_name, capacity, kind, release_price, colours[{model_id, colour}]}]}` | 6-3 |
| `POST model-names` · `PATCH model-names/{id}` | `office`·`admin` | 모델명 줄 `{model_name, pet_name, capacity, kind, release_price}`(`model_name`·`kind`는 꼭 있어야 하고 `pet_name`·`capacity`·`release_price`는 값이 없어도 돼요). 출고가를 넣은 응답에는 `cost_wait_fill`(채울 수 있는 대수)이 와요 | 6-3, 7 |
| `POST model-names/{id}/fill-cost` | `office`·`admin` | 그 모델의 원가 대기 폰(거래처가 `release_price`인 것)에 출고가를 넣어요 → `{updated}` | 7 |
| `POST models` | `office`·`admin` | 색상 더하기 `{model_name_id, colour}` | 6-3 |
| `PATCH models/{model_id}` | `office`·`admin` | 잘못 적은 색상 글 고치기 `{colour}` → `{model_id, model_name_id, colour}`. 모델 번호는 그대로라 그 모델이 붙은 폰·열쇠는 그대로예요. 같은 모델명에 이미 있는 색상이면 409 `duplicate`(`field: colour`), 같은 글이면 그대로이고 기록도 없어요. 기록 `settings_changed` `{what: model, id, field: colour, before, after}`. 모델명 글은 `PATCH model-names/{id}`의 `model_name`으로 고쳐요 **[점검 CRITIC-1]** | 6-3 |
| `GET models/{model_id}/keys` · `POST model-keys` | `office`·`admin` | 열쇠 보기 / 붙이기 `{kind, key, model_id, rebind}` | 6-3 |
| `POST models/import` | `office`·`admin` | 여러 줄 붙여넣기(2-12) | 6-3 |
| `GET observations` | `office`·`admin` | '같은 번호 다른 모델?' 목록 `{items[{event_id, at, via, batch_id, brand, number, have{unit_id, model_id, model_name, colour, state, place_name}, incoming{model_id, model_name, colour, matched_kind, keys{gtin, label_key, code}}, actor, place_name}]}`. 관찰 기록(2-4)에 지금의 이름을 붙인 것이고 최근 것부터예요 | 5-2 |
| `GET suppliers` · `POST suppliers` · `PATCH suppliers/{id}` | `office`·`admin` | 거래처 `{supplier_id, name, cost_rule, default_payment, default_carrier, active}`. 새로 만들면 `release_price`·`여신`으로 시작해요. `PATCH`의 답에는 `pending_batches`(그 거래처의 확인 대기 묶음 가운데 입고가 없는 폰이 있는 묶음 수)도 있어요. 화면이 '[확인] 때 새 방법으로 정해져요'라고 알려요 **[점검 FLOWS-3]** | 5-1, 7 |
| `GET cost-wait` · `POST cost-wait/apply` · `POST cost-wait/paste` | `office`·`admin` | 원가 대기(2-12) | 7 |
| `POST lookup` | `office`·`admin` | 번호 찾기 `{numbers[]}` → 모든 기록(2-12) | 8 |
| `GET settings` · `PATCH settings` | `admin` | `{office_names[], payment_methods[], carriers[], min_app_version, admin_idle_logout, office_staff_idle_logout, idle_logout_minutes, app_hide_recents}` (`admin_idle_logout`: 참·거짓, 줄이 없으면 참. 관리자 세션 답의 `idle_logout`과 같아요. `office_staff_idle_logout`: 참·거짓, 줄이 없으면 거짓(개통실·직원 세션 답의 `idle_logout`). `idle_logout_minutes`: 10·20·30·60·120·240·480 가운데 하나, 줄이 없으면 30(세션 답의 `idle_minutes`, 세 역할 같이). `app_hide_recents`: 참·거짓, 줄이 없으면 거짓(`hello`의 `hide_recents`: 폰 앱이 최근 앱 목록에서 화면을 가려요). 2026-12-19 더함) | 9-3 |
| `GET places` · `POST places` · `PATCH places/{id}` | `admin` | 위치 `{place_id, name, sort, active}` | 9-3 |
| `GET place-aliases` · `PUT place-aliases` | `admin` | 짝 맞춤 `{aliases[{store, place_id}], unmapped[]}` / `{store, place_id}` 하나씩 | 4-5 |
| `GET roster` | `admin` | 출퇴근 명단 `{staff[{name, home_store, test}], stores[], fetched_at}`(개통실 고르기·짝 맞춤용) | 4-1 |
| `POST roster/refresh` | `admin` | [명단 새로 받기] **[실무자 점검 DOOR-3]**. 몸 `{}` → 새 명단(`GET roster`와 같은 모양) + `ended`(이번에 끊은 로그인 수: 기한이 남아 아직 쓸 수 있던 열쇠만 세요. 기한이 지난 열쇠·승인 대기표도 끝내지만 세지 않아요. **[3차 점검 A5-setup-1]** PC가 '로그인 ○개를 끊었어요'·'이번에 새로 끊은 로그인은 없어요'로 알려요). 입구 `roster`를 지금 한 번 불러 명단 사본을 바꾸고, 한 시간마다 받을 때와 똑같이 명단에 없거나 세대 값이 달라진 사람의 열쇠를 끊어요(3-2). 입구가 안 되면 503 `attendance_down`이고 예전 사본은 그대로예요. 쓰기 멈춤이면 그 503이에요(입구를 부르지 않아요). `GET roster`·`GET place-aliases`는 입구를 부르지 않고 사본만 읽어요 | 4-1 |
| `GET devices` · `POST devices/{id}/approve` · `reject` · `release` · `share` | `admin` | 폰·브라우저 승인·거절·해제·공용 폰으로(2-13) | 4-3, 4-4 |
| `POST batches/{batch_id}/undo-confirm` · `undo-reject` · `POST units/{unit_id}/undo-reject` | `admin` | 되돌리기 `{reason}`(2-13). 폰클에서 들여온 묶음의 `undo-confirm`·`undo-reject`는 409 `bad_state`(폰클 들여오기 설계 2-7) | 6-4 |
| `GET status` · `POST update-now` | `admin` | 서버 상태 / 지금 업데이트(2-13) | 6-1, 11-3 |
| `GET address-qr.svg` | `office`·`admin` | 앱 주소 바꾸기 QR 그림(SVG). 내용은 서버 공개 주소 글 그대로예요(이 문서 4-2). 공개 주소가 없거나 그릴 수 없으면 404 `not_found` | 11-2 |
| `POST pk-import/preview` · `POST pk-import/commit` · `GET pk-import` · `POST pk-import/{import_id}/undo` | `admin` | 폰클 처음 재고 들여오기: 미리 보기 · 들여오기 · 지난 들여오기 20개 · 되돌리기(몸은 6MB까지, 파일은 4MB까지. 미리 보기는 쓰기 멈춤에도 읽기로 쳐요) | 폰클 들여오기 설계 2-9 |
| `POST pk-file` | `office`·`admin` | 대량입고 파일 `{batch_ids[1~200]}` → 폰클 입고표준폼 xlsx(`X-Gp-No-Model`). 확인 안 된 묶음은 409 `bad_state`. 시험 묶음의 폰은 줄에 넣지 않아요(거절하지 않아요). 기록을 남기지 않고 쓰기 멈춤에도 돼요 | 폰클 들여오기 설계 4-3 |
| `GET /pc/photos/{sha256}` · `GET /pc/photos/{sha256}/thumb` | `office`·`admin` | 큰 사진 / 작은 미리 보기. `image/jpeg` + `X-Content-Type-Options: nosniff` + `Cache-Control: no-store` + `X-Robots-Tag: noindex, nofollow`(0-2. 실패한 답에도요). 로그인이 없으면 401이에요. 깨진 사진의 미리 보기는 404(화면에 '미리 보기 없음') | 5-5, 9-4, 11-6 |

- 바꾸는 일은 모두 같은 트랜잭션에서 기록(1-8)을 남겨요. 여러 폰을 한꺼번에 바꾸는 요청은 한 트랜잭션이고(다 되거나 하나도 안 되거나), 바뀐 폰마다 기록이 하나씩이에요(묶음의 결제를 바꿀 때만은 폰마다가 아니라 묶음의 `payment_set` 기록 하나예요, 2-9). `staff`는 PC에 못 들어와요(403 `forbidden`).
- **답** **[정함]**: 위 표와 2-8~2-13에 답을 따로 적지 않은 요청의 성공 답은 200과 **바뀐 것의 지금 모양**이에요. 묶음을 바꾸는 요청(`reject`·`undo-confirm`·묶음 `undo-reject`. `PATCH batches`는 표에 적은 대로 `cost_cleared`가 더 와요)은 2-9의 묶음 보기, 폰을 바꾸는 요청(`PATCH units`·`remove`·폰 `undo-reject`)은 2-9의 폰 한 대, 기기 요청(`approve`·`reject`·`release`·`share`)은 2-13의 `devices` 한 줄이에요(`approve`는 `released_device_id`를 더해요). `POST`·`PATCH`의 `suppliers`·`places`·`model-names`와 `POST models`는 만들었거나 바꾼 한 줄이에요(거래처·위치는 표의 그 칸들, 모델명 줄은 `GET models`의 한 줄, 색상은 `{model_id, model_name_id, colour}`). `GET suppliers`는 `{suppliers[]}`, `GET places`는 `{places[]}`(둘 다 안 쓰는 것도 줘요), `GET models/{model_id}/keys`는 `{keys[{kind, key}]}`, `POST model-keys`는 `{model_id, saved_keys[{kind, key}]}`, `PATCH settings`·`PUT place-aliases`는 그 `GET`과 같은 모양, `POST logout`은 `{}`예요(쿠키를 지워요). `PUT place-aliases`에 `place_id: null`을 보내면 그 짝을 지워요.
- **묶음의 결제** **[정함]**: 묶음의 결제는 거래처의 기본 결제에서 와요. 등록할 때 거래처가 있으면 그 값으로 채우고(2-5의 6), 그때 묶음의 `payment_own`은 거짓이에요. `PATCH batches`의 `payment`에 값을 넣으면 사람이 넣은 값이 되고(`payment_own: true`), `null`을 넣으면 다시 지금 거래처의 기본 결제로 돌아가요(`payment_own: false`. 거래처가 없으면 `null`). `supplier_id`가 지금과 다른 거래처로 바뀔 때(처음 정할 때도요) `payment_own`이 거짓이면 묶음의 결제를 새 거래처의 기본 결제로 바꾸고, 참이면 그대로 둬요. 같은 요청에 `payment`가 같이 오면 거래처를 먼저 바꾼 뒤 그 칸대로 해요(값이면 그 값, `null`이면 **새** 거래처의 기본 결제). 거래처를 고쳐 잡으면 처음부터 그 거래처로 등록한 것과 같은 결제가 되게 하려는 거예요. 묶음의 결제가 바뀌면 결제를 따로 넣지 않은 폰은 모두 그 값을 따라가요(폰은 묶음의 결제를 복사하지 않아요, 2-9). 묶음의 결제 값이나 `payment_own`이 요청 전과 달라졌으면 `batch_edited`가 아니라 `payment_set` 기록을 요청마다 하나 남겨요(2-9. `before`는 요청 전 값, `after`는 요청 뒤 값). 값은 같고 `payment_own`만 바뀌어도 남겨요(그때는 `before`와 `after`가 같고, `auto`가 요청 뒤의 값이 거래처의 기본 결제에서 온 것인지를 말해 줘요). 둘 다 그대로면 남기지 않아요.
- **거래처를 바꿀 때** **[정함]**: `supplier_id`가 지금과 다른 `cost_wait` 거래처로 바뀌면(처음 정할 때도요. 같은 번호를 다시 보내면 아무 일도 없어요) 그 묶음의 모든 폰에서 출고가로 저절로 들어간 입고가(`cost_auto`가 참인 것)를 지워 원가 대기로 돌려요(`cost: null`, `cost_auto: false`. 사람이 넣은 값은 그대로). 반려된 폰도요(반려 취소로 돌아왔을 때 옛 값이 남지 않게). 지운 폰마다 `cost_set` 기록을 남기고, 답의 `cost_cleared`가 그 대수예요(지운 것이 없으면 0). `release_price` 거래처로 바꿀 때는 아무것도 저절로 채우지 않아요(다음 [확인]이나 `fill-cost`가 채워요). 거래처의 `cost_rule`·`default_payment`를 나중에 바꿔도(`PATCH suppliers`) 이미 들어온 묶음과 폰은 건드리지 않아요(6장 21번).
- 이름이 겹치면 409 `duplicate`(`field`)예요: 거래처 이름, 위치 이름, 모델명, 같은 모델명 안의 색상. 고유 색인에 걸린 것을 500으로 내지 않아요. 값이 틀리면 400 `bad_request`(`field`)예요: 범위 밖의 돈(0-5), 목록에 없는 결제 방식, 명단에 없는 `office_names`, `숫자.숫자.숫자`가 아닌 `min_app_version`, 안 쓰는 위치로 맞춘 짝.
- PC에서 넣는 통신사는 목록의 값만 받아요(`unknown`으로는 못 되돌려요. 아니면 400 `bad_carrier`) **[정함]**.

### 2-8. PC 로그인 (4-4)

```jsonc
POST /pc/api/login  {"as":"office","name":"박시험","pin":"123456"}     또는     {"as":"admin","pin":"…"}
→ {"status":"ok","role":"office","name":"박시험","expires_at":1796403900000}      + Set-Cookie: __Host-gp_pc=…
→ {"status":"pending","wait_ticket":"gw1_…","message":"관리자 승인을 기다리고 있어요"}      (login/wait는 앱과 같아요)
```

- 브라우저 번호는 서버가 쿠키 `__Host-gp_bid`(HttpOnly, 400일)로 줘요. **[정함]** 화면 코드가 번호를 만지지 않게요.
- `office`는 이 순서로 봐요. ① 잠금(429 `login_locked`). ② 비밀번호가 숫자 6자리가 아니면 출퇴근에 묻지 않고 400 `pin_too_short`(틀림으로 안 세요). ③ 입구 `login`(틀리면 401 `bad_credentials`, 틀림으로 세요). ④ 비밀번호가 맞은 **뒤에** 이름이 `office_names`에 없으면 403 `forbidden`. 순서를 바꾸면 누가 개통실인지가 비밀번호 없이 드러나요. ⑤ (브라우저, 사람) 짝이 승인돼 있지 않으면 처음 것도 `pending`이에요. 대기 중인 짝이 다시 로그인하면 새 대기표를 주고(예전 것은 끝나요), [거절]된 짝은 403 `device_rejected`예요([해제]하면 다시 `pending`부터). `login/wait`는 앱과 같아요(2-2).
- `admin`: 입구 `admin`으로 확인해요. 브라우저 승인은 없고 알림만 가요(6장 12번). 틀리면 401 `bad_credentials`(틀림으로 세요), 맞지만 너무 쉬우면 403 `weak_admin_pin`(틀림으로 안 세요), 막히면 429 `login_locked`예요. 기록의 이름은 `관리자`, 세대 값은 `null`이에요.
- 새 브라우저에서 로그인이 되면(개통실은 승인 뒤 첫 로그인) 서버가 입구 `alert`의 `new_browser`를 보내요.
- 잠금: (이름 또는 `관리자`, 브라우저 번호)마다 5번 → 10분, 주소마다 1시간 20번 → 429 `login_locked`(주소 제한은 로그인만 막아요, 1-10). 관리자 틀림이 하루 5번을 넘으면 `alert`의 `admin_fail`.
- `관리자` 틀림은 더 봐요(**[실무자 점검 AUTH-4]**). `관리자`로 승인된 브라우저가 아니면, 그 주소의 `관리자` 틀림이 1시간에 5번이거나 모든 주소를 합친 `관리자` 틀림이 1시간에 4번이면 그다음 로그인은 입구에 묻지 않고 429 `login_locked`예요(입구의 '1시간 11번째부터 잠금'을 밖에서 여러 주소로 걸지 못하게요. 4번은 승인된 브라우저 한 대의 5번과 더해도 10번에 못 닿게 정했어요, **[3차 점검 A3-auth-1]**). `관리자`로 승인된 브라우저는 이 둘을 보지 않고, 그 브라우저 번호가 스스로 틀린 `관리자` 틀림만 세요: 1시간에 5번이면 같은 429예요(남이 다른 브라우저 · 주소에서 틀려도 사장님이 쓰던 브라우저는 들어가요). 모든 주소를 합친 4번과 주소마다의 5번에는 승인된 브라우저의 틀림을 세지 않아요(**[새 눈 MTEST-1]**). 그리고 어디서 틀렸든(승인된 브라우저 · 새 브라우저 · 설치 화면) 합친 `관리자` 틀림이 1시간에 10번이면 그다음은 누구든 같은 429예요. 그래서 승인된 브라우저가 여러 대여도 입구의 11번째에 닿지 않아요(**[2차 점검 MFLOWADMIN-1 · MSEC-1 · MTEST-1]**). 설치 화면 로그인(`/setup/api/login`)도 브라우저 번호 `setup` · 주소 `127.0.0.1`로 같이 보고 세요(**[2차 점검 MSEAMSRV-1]**). 설치 화면이 이 한도에 막히면 글에 남은 분과 비밀번호 없이 여는 길(설치.cmd 메뉴 2)을 함께 적어요(**[새 눈 MSEAMSRV-1]**). 승인된 적 없는 브라우저가 주소 한도나 모든 주소 4번에만 막혔으면 429에 `scope: "new_browser"`를 더해요(화면이 '전에 관리자로 로그인한 브라우저'를 알려 줘요). 그 브라우저가 스스로 막힐 만큼 틀리지 않았는데 합친 10번에 막혔으면 승인된 브라우저든 아니든 `scope: "all"`이에요(화면이 '모든 브라우저가 막혔어요'를 알려 줘요, **[새 눈 MFLOWADMIN-2]**). 개통실 · 직원 로그인(PC · 앱)의 이름이 빈칸을 빼고 `관리자`이면 입구에 묻지 않고 세지도 않고 401 `bad_credentials`예요(관리자 틀림으로 세지 않게요, **[새 눈 MFLOWADMIN-1]**). 이 검사는 6자리 검사보다 먼저이고, 글은 PC가 '관리자는 위의 [관리자]를 골라 관리자 비밀번호로 로그인해요', 앱이 '관리자는 PC 로그인 화면에서 [관리자]를 골라 로그인해요'예요(**[3차 점검 A3-auth-4]**). 이름이 빈칸을 빼고 숫자뿐이거나 숫자가 여섯 개 이상 이어져 있으면(이름 칸에 친 비밀번호) 입구에 묻지 않고 세지도 않고 400 `bad_request`(`field: name`, 글 '이름 칸에 숫자가 들어갔어요. 이름을 넣고, 비밀번호는 비밀번호 칸에 넣어 주세요')예요(틀림 줄에 비밀번호가 남지 않게요, **[3차 점검 A3-auth-3]**). 관리자 비밀번호를 받는 로그인 밖의 길(PC `POST ledger/key` · `POST ledger/key/put` · `PUT ledger`, 설치 화면 `claim` · `restore/list` · `restore/start`의 `backup_list`, `big-part-check`는 올리기 전에 같은 `backup_list`로 비밀번호를 먼저 확인)도 입구로 보내기 전에 위의 한도를 보고(막혔으면 입구에 묻지 않고 같은 429), `bad_admin_pin`이면 관리자 틀림 한 줄을 적어요. PC는 그 관리자 세션의 브라우저 번호 · 주소로, 설치 화면은 `setup-step` · `127.0.0.1`로 세요(입구가 이 길들의 틀림도 관리자 로그인과 한 창에서 세니까요, **[3차 점검 A3-auth-2]**). 설치 화면 세션의 길은 이미 믿는 자리라 (관리자, `setup-step`) 짝 잠금 · 주소 잠금과 합친 10번만 보고 모든 주소 4번은 보지 않아요(틀림은 그 4번에도, 주소마다의 5번에도 세지 않아요. 합친 10번에는 세요. 설치 화면 로그인 `setup`은 그대로 그 4번에 세요. **[4차 점검 B2-login-1]**: 첫 설치 날 ②에서 네 번 틀리면 승인된 브라우저가 하나도 없는 사장님의 첫 PC 관리자 로그인이 한 시간 막혔어요). 이 길들이 막히면 429 글에 남은 분을 적고, 합친 10번이면 '모든 곳'이 막혔다고 말해요(**[3차 점검 새 눈 검토]**). 모든 주소 4번이 차면 그때도 `admin_fail`을 보내요(한 시간에 한 번, **[2차 점검 MFLOWADMIN-2]**). 이 1시간 한도들이 위의 (관리자, 브라우저 번호) 5번 → 10분보다 길어서, `관리자`는 다섯 번(승인된 적 없는 브라우저는 모두 합쳐 네 번) 틀리면 가장 이른 틀림이 1시간 창을 벗어날 때까지 막혀요. 주소 20번은 그대로 봐요. 틀림을 세는 것과 하루 여섯 번째 `admin_fail` 알림은 그대로예요.
- 로그인은 그때부터 12시간이에요(쓴다고 늘어나지 않아요 **[정함]**).

### 2-9. PC의 묶음 · 폰 · 기록 모양 (6-1, 6-2)

```jsonc
// 목록 한 줄
{"batch_id":"0b6f6f0e-…","state":"pending","place":{"place_id":3,"name":"창동"},"registered_by":"다산 김시험 · 창동","registered_at":1796360698800,"in_date":"2026-12-04",
 "supplier":{"supplier_id":4,"name":"시험거래처"},"supplier_name":null,"receive_method":"parcel","tracking_no":"TEST-0001",
 "declared_count":2,"unit_count":2,"count_reason":null,"flags":[],
 "marks":{"new_model":1,"manual":1,"carrier_unknown":1,"photos_have":1,"photos_want":2,"cost_wait":0},"confirmed":null,"rejected":null,
 "pk_done_at":null,"pk_done_by":null,"mine":false}
// 묶음 보기 = 목록 한 줄 + 아래
{"payment":"여신","payment_own":false,"note":null,"place_reason":null,"received_at":1796360703000,"clock_offset_ms":-1200,"app_version":"0.1.0",
 "confirm_blockers":["model_missing","carrier_unknown"],"units":[ …폰… ],"events":[ …기록… ],
 "last_costs":[{"model_name_id":7,"cost":300000,"at":1796274298800}]}
// 폰
{"unit_id":101,"brand":"samsung","number":"0000001","state":"pending","place_id":3,"read":"auto","original_number":null,
 "model":{"model_id":7,"model_name_id":2,"model_name":"SM-A175N_128G","pet_name":"갤럭시 A17","colour":"그레이","capacity":"128GB","kind":"휴대폰","release_price":319000},
 "model_source":"table","app_model":{"model":"갤럭시 A17","colour":"그레이","capacity":"128GB"},
 "keys":{"gtin":"8800000000015","label_key":"SM-A175NZAA","code":"SMA175AA"},
 "carrier":"SKT","defect":false,"cost":null,"cost_auto":false,"payment":"여신","payment_own":false,"note":null,"removed_reason":null,
 "photos":[{"sha256":"aaaa…","kind":"label","status":"stored"}]}
// 기록
{"event_id":9001,"at":1796364500000,"kind":"cost_set","actor":{"name":"박시험","display":"사무실(왕) 박시험","role":"office","gen":"77ab…","device_id":5},
 "batch_id":"0b6f6f0e-…","unit_id":101,"reason":null,"data":{"before":null,"after":300000,"auto":false}}
```

- `supplier`가 `null`이고 `supplier_name`이 있으면 매장이 [목록에 없어요]로 적은 이름이에요. `unit_count`는 찍은 대수, `declared_count`는 넣은 대수예요.
- `confirm_blockers`가 비어 있어야 [확인]이 눌려요. 여기에는 다섯 값이 다 올 수 있어요(`own_batch`·`not_pending`·`supplier_missing`·`model_missing`·`carrier_unknown`. 단추를 흐리게 하는 데 써요). [번호 복사]는 화면이 `units`로 만들어요.
- 폰의 `via` · `name_text`(어떻게 넣었는지 · 그 줄에 적힌 이름), 묶음 보기의 `to_name`(이름 붙일 폰을 같은 글끼리) · `text_differs`(글과 다른 모델이 붙은 폰) · `key_differs`(바코드와 다른 모델이 붙은 폰), `marks`의 `name_kinds` · `text_differs` · `key_differs` · `cost_left`(확인해도 비어 있을 입고가 수)는 2026-12-23 붙여넣기 입고 3-8·4-6에 있어요.
- 폰의 `payment`는 **지금 값**이에요. 그 폰에 따로 넣은 결제가 있으면 그것이고(`payment_own: true`), 없으면 묶음의 결제예요(`payment_own: false`. 묶음에 결제가 아직 없으면 `null`). 폰은 묶음의 결제를 복사하지 않아요. 그래서 묶음의 결제를 바꾸면 따로 넣지 않은 폰이 모두 같이 바뀌어요(확인한 뒤에도, 6장 21번).
- 묶음의 `payment_own`은 묶음의 결제를 사람이 넣었는지예요. 거짓이면 거래처의 기본 결제에서 온 값이라(거래처가 없으면 `null`) 거래처를 바꿀 때 같이 바뀌고, 참이면 거래처를 바꿔도 그대로예요(2-7의 '묶음의 결제').
- `payment_set` 기록의 `data`는 `{before, after, auto}`예요. 폰의 기록이면 그 폰에 따로 넣은 값이고(`null` = 묶음을 따라감. `auto`는 늘 거짓), 묶음의 기록이면(`unit_id` 없이 `batch_id`만) 묶음의 결제예요(`auto`는 새 값이 거래처의 기본 결제에서 왔으면 참, 사람이 넣었으면 거짓). 묶음의 결제가 바뀔 때 폰마다의 기록은 남기지 않아요(2-7의 '바뀐 폰마다 하나씩'의 예외예요). 묶음의 기록은 그 묶음 폰들의 기록에 같이 보여요.
- `cost_auto`는 그 입고가가 출고가에서 저절로 들어간 값인지예요. [확인]과 `fill-cost`가 넣으면 참, 사람이 넣으면(`PATCH units`, 원가 대기의 넣기·붙여넣기) 거짓, 입고가가 없으면 거짓이에요. `cost_set` 기록의 `data.auto`는 그 바뀜을 규칙이 했는지예요: [확인]·`fill-cost`가 넣었거나 거래처 바꿈이 지웠으면(2-7. `after`는 `null`, `reason`은 `거래처 바꿈`) 참이고, 사람이 넣거나 지웠으면 거짓이에요. 거래처 바꿈으로 지운 기록의 `actor`는 거래처를 바꾼 사람이에요.
- `confirmed`·`rejected`는 `{by, at, reason}`이고 가장 최근의 확인·반려예요(없으면 `null`). 목록 줄에도 있어서 [최근 확인]·[최근 반려] 탭이 누가·언제를 보여 주고 그 `at`으로 줄을 세워요(2-7).
- `pk_done_at`·`pk_done_by`는 개통실이 그 묶음을 폰클에 넣었다는 표시예요(없으면 `null`, 2-7 `pk-done`). `mine`은 보는 사람이 `office`이고 그 묶음을 직접 등록했을 때 참이에요(관리자는 늘 거짓). [다음 묶음]과 '내 묶음' 표시에 써요 **[화면 U3]**.
- 묶음 보기의 `last_costs[{model_name_id, cost, at}]`는 지난 입고가예요 **[화면 U3]**. 그 묶음 폰(반려 빼고)의 모델명(색상과 상관없이)마다, 같은 거래처의 다른 묶음에서 입고가가 있고 확인된 폰(시험·지움·반려 빼고) 가운데 가장 늦게 확인된 것 하나(`at` = 그 폰의 확인 시각)예요. 모델명 차례이고, 거래처가 없거나 찾은 것이 없으면 그 모델명은 빠져요(비면 `[]`).

### 2-10. [확인] (6-2, 7)
`POST /pc/api/batches/{batch_id}/confirm` `{}` → `{"state":"confirmed","stock_count":2,"cost_wait_count":1}`
- 보는 순서: 없는 묶음(404 `not_found`) → 내가 등록한 묶음(403 `own_batch`) → `pending` 폰이 없음(409 `bad_state`) → 거래처가 안 정해짐·모델이 없는 `pending` 폰·통신사 `unknown`(409 `confirm_blocked`, `blockers[]`에 걸린 것 모두). `own_batch`는 [확인]에만 있어요. 내가 등록한 묶음도 고치기·[빼기]·[반려]는 돼요 **[정함]**(4-1이 막은 것은 확인뿐이에요).
- `pending` 폰 모두 `stock`(그 위치)이 돼요. 폰마다: 입고가가 이미 있으면 그대로, 없는데 모델의 출고가를 알고 거래처가 `release_price`면 입고가 = 출고가(그때 값을 복사, `cost_auto: true`), 아니면 `null`(원가 대기). 결제는 복사하지 않아요(폰은 묶음의 결제를 따라가요, 2-9).

### 2-11. [이름 붙이기] (6-3)

```jsonc
POST /pc/api/units/101/model  {"model_id":7,"rebind":false}     (더 보낼 수 있는 것: gtin · other_code · same · same_text_model_id · was)
     또는 새로 만들면서  {"new":{"model_name":"SM-A175N_128G","pet_name":"갤럭시 A17","capacity":"128GB","kind":"휴대폰","colour":"그레이"},"rebind":false}
→ 200 {"model_id":7,"applied_unit_ids":[101,102,103],"saved_keys":[{"kind":"gtin","key":"8800000000015"},{"kind":"label_key","key":"SM-A175NZAA"}]}
     (같은 상품 바코드인데 다른 모델로 남은 폰이 있으면 "gtin_kept":2 도 와요. 없으면 칸이 없어요)
→ 409 {"error":{"code":"key_bound","message":"이 바코드는 지금 SM-A175N_128G 블랙이에요. 바꿀까요?","keys":[{"kind":"gtin","key":"8800000000015","model_id":9}]}}
```

- 그 폰이 가진 열쇠(2-3)를 표에 저장하고, 같은 묶음에서 같은 열쇠를 가진 폰에도 한꺼번에 붙여요. 열쇠가 하나도 없는 폰(손입력 등)은 그 폰에만 붙어요. 상품 바코드만 같고 번호 바코드에 다른 기종이 적힌 폰에는 안 붙어요(2-4). 코드나 라벨이 서로 다른 상품이라고 하는 폰에도 안 붙어요(붙여넣기 설계 3-8) **[2026-12-23]**.
- 이름은 `pending`·`stock` 폰과 확인 전에 팔린 폰(`out`인데 확인 표시가 없는 폰)에 붙여요. [확인]이 그 폰의 모델도 보기 때문이에요. 한꺼번에 붙는 같은 열쇠의 폰도 같은 범위예요. 그 밖의 상태는 409 `bad_state`예요 **[점검 STOCK-1]**.
- 열쇠가 이미 다른 모델에 붙어 있으면 아무것도 바꾸지 않고 409 `key_bound`예요. 사람이 "바꿀까요?"에 답하면 `rebind:true`로 다시 보내요. `POST model-keys`도 같아요.
- 걸린 것이 상품 바코드뿐이면 옆 상자의 것일 수도 있어서 `gtin_only`(참)도 와요. 답은 `gtin`이에요: `"move"`는 그 바코드도 이 모델로 바꾸고(같이 잘못 배운 라벨 · 코드도 바로잡아요), `"leave"`는 이 폰만 이름을 붙이고 그 바코드를 의심(`gtin_doubt`)으로 둬요(이미 이름이 있는 폰은 안 바꾸고, 색 · 용량만 다른 모델이면 아무 열쇠도 안 배워요). 고른 모델이 번호의 회사나 상자에 적힌 기종과 다르면 409 `code_differs`이고, 그래도 붙이면 `other_code:true`예요(그 상자의 바코드는 그 모델로 배우지 않아요). 자세한 것은 붙여넣기 입고 3-8이에요 **[2026-12-23]**.
- 2026-12-23 붙여넣기 입고 3-8에서 더한 것: 붙인 글도 열쇠예요(`kind` `text`). 몸의 `was`(화면이 알던 모델과 상태)가 지금과 다르면 409 `changed`예요(`PATCH units`도 `was`를 받아요). 답의 `same_text_unit_ids`는 글이 같은데 저절로 따라 바뀌지 않은 폰(바꾸기 전과 같은 모델인 폰, 없으면 이름 없는 폰)이고, `same_text_model_id`가 그 폰들의 지금 모델이에요(이름 없는 폰이면 `null`). `same`을 참으로 하고 받은 `same_text_model_id`와 같이 다시 보내면 그 폰에도 붙여요.

### 2-12. 붙여넣기 · 원가 대기 · PC 번호 찾기

```jsonc
POST /pc/api/models/import  {"text":"SM-A175N_128G | 갤럭시 A17 | 그레이 | 319000\n…","apply":false}
→ {"applied":false,"add_names":10,"add_colours":35,"change":2,"same":70,"bad":[{"line":7,"why":"출고가가 숫자가 아니에요"}]}

GET /pc/api/cost-wait → {"total":2,"groups":[{"supplier":{"supplier_id":4,"name":"시험거래처"},"in_date":"2026-12-04","batch_id":"0b6f6f0e-…",
    "model":{ …폰의 model과 같은 모양… },"units":[{"unit_id":101,"brand":"samsung","number":"0000001","carrier":"SKT"}]}]}
POST /pc/api/cost-wait/apply  {"unit_ids":[101,102],"cost":300000,"model_id":7} → {"updated":2,"skipped":[]}
POST /pc/api/cost-wait/paste  {"text":"0000001\t300000\nTESTSN0001\t1200000\n9999999\t100","apply":false}
→ {"applied":false,"matched":[{"unit_id":101,"number":"0000001","cost":300000,"release_price":1200000}],"has_value":[{"unit_id":77,"number":"TESTSN0001","cost":1150000}],"not_found":["9999999"],"bad_lines":[]}

POST /pc/api/lookup  {"numbers":["0000001","TESTSN0001"]}
→ {"results":[{"query":"0000001","units":[ {폰(2-9) + "batch_id","in_date","place_name","supplier","events":[…모든 기록…]} ]}]}
```

- 두 붙여넣기 모두 `apply:false`가 미리 보기이고, 같은 글을 `apply:true`로 보내면 넣어요. 모델 표의 줄은 `모델명 | 펫네임 | 색상 | 출고가`(6-3), 원가 대기의 줄은 `일련번호 ⇥ 입고가`(탭, 7장)예요.
- 모델 표 붙여넣기 **[정함]**: 줄에는 용량·종류 칸이 없어요. 새 모델명은 `kind`가 `휴대폰`, `capacity`가 빈 값으로 들어가고(모델 표에서 손으로 고쳐요), 이미 있는 모델명의 용량·종류는 건드리지 않아요. 펫네임·색상·출고가는 비워 둘 수 있고, 빈 칸은 있던 값을 안 바꿔요. `add_names`는 새로 생기는 모델명 줄, `add_colours`는 새로 생기는 모델명 + 색상, `change`는 펫네임이나 출고가가 바뀌는 모델명 줄, `same`은 더하거나 바꿀 것이 없는 줄, `bad`는 못 읽은 줄이에요(`bad`가 있어도 `apply:true`는 나머지 줄을 넣어요). 출고가가 들어가도 입고가는 저절로 채우지 않아요(채우기는 `fill-cost`, 2-7).
- 원가 대기 = `stock`인데 입고가가 `null`인 폰이에요. `matched` = 원가 대기인 폰과 맞는 번호, `has_value` = 재고인데 이미 값이 있음(그 `cost`는 지금 들어 있는 값이고, `matched`의 `cost`는 붙여넣은 값이에요. `matched`의 `release_price`는 그 폰 모델의 출고가(모르면 `null`)이고, 화면이 [넣기] 전에 0원이거나 출고가와 너무 다른 줄을 물을 때 써요 **[점검 SRVREST-4]**), `not_found` = 그 번호의 재고 폰이 없음(확인 대기·반려뿐이어도요). `apply:true`는 `matched`만 넣어요. 두 붙여넣기의 `apply:true` 답은 미리 보기와 같은 모양에 `applied:true`예요(그때 실제로 넣은 것) **[정함]**. 입고가·결제를 바꾸면 기록에 전 값 → 새 값이 남아요.
- 한꺼번에 넣기(`cost-wait/apply`, 붙여넣기의 `apply:true`, `fill-cost`)는 원가 대기인 폰에만 넣어요 **[정함]**(있는 값을 고치는 것은 `PATCH units`뿐이에요). `cost-wait/apply`는 이미 값이 있거나 `stock`이 아닌 폰을 안 바꾸고 `skipped[{unit_id, why}]`로 돌려줘요(`why`는 `has_value` · `not_stock` · `changed`). `model_id`(빼도 돼요)는 화면이 본 그 무리의 모델(모델 없는 무리는 `null`)이고, 지금 모델이 그것과 다른 폰은 `changed`로 건너뛰어요 **[최종 점검 RACE-2]**. `unit_ids`가 비었거나 500개를 넘거나 없는 번호가 섞였으면 400 `bad_request`이고 아무것도 안 바꿔요. `fill-cost`가 넣은 값은 `cost_auto: true`, `cost-wait/apply`와 붙여넣기가 넣은 값은 사람이 넣은 값(`cost_auto: false`)이에요.
- PC 번호 찾기는 사진·입고가·묶음 번호와 모든 기록을 줘요(8장). 그 번호의 관찰 기록도 `events`에 넣어요(5-2).

### 2-13. 기기 · 되돌리기 · 서버 상태

```jsonc
GET /pc/api/devices → {"devices":[{"device_id":12,"kind":"app","person":"김시험","state":"pending","shared":false,"model":"SM-A000X","first_seen_at":1796360000000,"last_seen_at":1796360700000,"approved_by":null,
   "replaces":{"device_id":7,"model":"SM-B000X"}}]}
POST /pc/api/devices/12/approve  {"person":"김시험"} → { …위 devices의 한 줄("state":"approved")…, "released_device_id":7}
```

- `approve`: `pending` → `approved`. 앱 기기면 그 사람의 예전 폰은 저절로 `released`가 돼요(한 사람 한 폰, 16장, 6장 3번). 그래서 대기 중인 앱 기기의 줄에는 `replaces`(승인하면 해제될 그 사람의 지금 폰. 없으면 `null`)가 오고, 화면은 승인 전에 "승인하면 ○○ 님의 예전 폰(모델)이 해제돼요"를 물어요. 답의 `released_device_id`는 해제된 폰이에요(없으면 `null`). 몸의 `person`(빼도 돼요)은 화면에 보인 사람이고, 지금 기다리는 사람과 다르면 409 `bad_state`이고 아무것도 안 바꿔요 **[최종 점검 ROLE-2]**. PC 브라우저는 `replaces`가 늘 `null`이에요.
- `reject`: `pending` → `rejected`(그 뒤의 로그인은 403 `device_rejected`, 2-2). `release`: 어느 상태에서든 → `released`(그 기기의 열쇠를 바로 끊어요, 4-3). 해제된 기기만 '처음 보는 기기'로 돌아가요.
- `share`: 승인된 앱 기기 → `shared:true`. 그 기기의 열쇠는 사람 없는 열쇠가 돼요(폰에서 다시 로그인하지 않아도 공용 폰으로 열려 있게, 6장 4번). 공용을 풀려면 `release`예요.
- `undo-confirm`: 그 묶음의 `stock` 폰 → `pending`. 입고가와 `cost_auto`, 폰에 따로 넣은 결제(`payment_own`)는 그대로 남아요(따로 넣지 않은 폰은 계속 묶음의 결제를 따라가요). 묶음 `undo-reject`: 그 묶음의 [반려]로 반려된 폰만 → `pending`(따로 [빼기]한 폰은 한 대씩 되돌려요, 6장 13번). 폰 `undo-reject`: [빼기]한 그 한 대 → `pending`. 그 번호가 다른 곳에 살아 있으면 409 `number_alive`예요(묶음이면 하나라도 그럴 때 아무것도 안 바꿔요). 살아 있는 곳은 없어도 그 번호가 뒤에 다시 들어와 나간(`out`) 기록이 있으면 409 `bad_state`예요: 되돌려 [확인]하면 손님이 가진 폰이 재고가 돼요. 이 기록보다 앞서 나간 것은 안 막아요(묶음이면 하나라도 그럴 때 아무것도 안 바꾸고 글에 그 번호를 붙여요. **[최종 점검 NEWEYE-3]**). 사유는 꼭 있어야 하고, 기록은 `undone`이에요(6-4).
- `GET status` → 4-8의 상태 칸에 `drive{used_mb, free_mb}`(입구가 마지막에 알려 준 값)·`door{state, last_ok_at, code_ver, needs_redeploy}`(1-9. 뒤의 둘은 마지막 `hello`가 준 값이에요, 3-2)·`can_update_now`·`restored{backup_at, at}`를 더한 것이에요. `POST update-now` → `{"started":true}`. 받아 둔 새 판이 없거나 윈도우가 재시작을 기다리면 409 `bad_state`예요(11-3).
- `notices[]`(PC 화면 맨 위 줄)는 `{code, message}`이고 `code`는 `setup_open`·`backup_stale`·`restored`·`rolled_back`·`clock_off`·`disk_low`·`door_down`·`sac_on`·`not_active`·`moving`이에요(11-4, 11-5). `setup_open`은 재고 서버가 된 지 36시간이 넘도록 설치 화면 ⑤ [끝내기]를 안 눌러 백업을 안 하고 있음이에요('재고 서버 아님'에서는 안 줘요. **[점검 OPSSAFE-4]**). `rolled_back`은 새 판이 안 돼서 판을 되돌리면서 DB도 업데이트 직전 사본으로 돌아갔음이에요: 되살린 뒤처럼 72시간 동안 그 사본의 때와 되돌린 때, 그 사이에 넣은 것 가운데 다시 할 일을 말해요(DB를 되돌리지 않았으면 안 줘요. **[최종 점검 CRASH-1]**). 화면은 모르는 코드도 `message`를 그대로 보여 줘요.

## 3. 출퇴근 입구 규약 (10장)

### 3-1. 봉투

```jsonc
POST <출퇴근 /exec 주소>      Content-Type: application/json
{"key":"<공유 키, 이 문서 4-2>","op":"today","req":"<UUID v4>","server":"<서버 번호, 이 문서 4-3>","epoch":"<DB 판 번호, 이 문서 4-3>", …기능마다의 칸}
→ {"ok":true,"now":1796360703000, …기능마다의 칸}      또는      {"ok":false,"code":"bad_pin","msg":"한국어 한 줄","now":1796360703000}
```

- 구글은 언제나 200을 주고 한 번 넘겨요(302 → GET). 서버는 `script.google.com`에만 보내고, `script.googleusercontent.com`으로 넘기는 것만 한 번 따라가요. GET이 실패하면 GET을 다시 하지 않고 **같은 `req`로** POST부터 다시 해요.
- 사람이 기다리는 기능(`login`·`today`·`admin`·`claim`)은 넘김과 다시 보내기까지 합쳐 **8초 안**에 끝내요(5-3의 8초를 전체 기한으로 세요 **[정함]**. 남은 시간이 3초 아래면 다시 보내지 않아요). 그래야 앱의 30초 기한(12장) 안에 답이 가요. 뒤에서 하는 기능의 기한은 만드는 사람이 정해요. 다만 `probe`는 입구가 밖을 열어 보는 시간이 있어 60초 넘게 기다려요. `backup_part`와 `backup_list`는 120초, `backup_done`은 300초까지 기다려요(입구가 `backup_list`는 드라이브에 쌓인 폴더마다 하나씩 물어서 만들고, `backup_done`은 조각을 하나씩 다시 보고 오래된 백업을 정리한 뒤 답해요. 답이 없어도 `backup_done`은 다시 보내지 않아요. 점검 GASREAL-2 · OPSSAFE-1). `backup_list`는 사람이 설치 화면에서 기다리니, 화면이 2분까지 걸릴 수 있다고 말해요.
- `req`는 요청마다 새로 만드는 UUID v4예요 **[정함]**(아니면 `bad_request`). 입구는 `req`마다 처음 답을 10분 기억해요 **[정함]**. 같은 기능의 같은 `req`가 다시 오면 그 답을 그대로 주고 일을 다시 하지 않아요: 비밀번호를 다시 보지 않고(틀린 `req` 하나를 비밀번호만 바꿔 되풀이해도 맞혀 볼 수 없게), 틀림·백업 하루 양을 다시 세지 않고, 드라이브에 다시 쓰지 않고, `alert`를 다시 보내지 않아요(다시 보내기는 길어야 몇 분이라서요). 기억하는 답은 `login`·관리자 비밀번호를 보는 네 기능의 틀림(`bad_pin`·`bad_admin_pin`), `alert`의 답(보냄·못 보냄), `backup_part`의 성공 답(`seq`·`size`·`trashed`), 3-1의 5에서 보낸 `not_active` 알림이에요. 그 밖의 답(맞은 `login`·`admin` 같은)은 기억하지 않아서 다시 보내면 처음처럼 해요. 다른 기능이 남긴 `req`나 기억에 없는 `req`는 새 요청이에요 **[정함]**. 이 기억은 캐시에 둬도 돼요(일찍 지워져 한 번 더 하는 것은 괜찮아요).
- 입구가 요청을 보는 순서예요 **[정함]**.
  1. 본문이 없거나, 3-6의 크기를 넘거나, JSON으로 못 읽음 → `bad_request`
  2. `key`를 같은 시간으로 비교 → `bad_key`. 시트를 읽기 전이에요. 맞는 키는 절대 막지 않아요
  3. 봉투 칸의 모양(`op`, `req`, `server` 32자, `epoch` 32자) → `bad_request`
  4. 모르는 `op` → `unknown_op`
  5. `server`가 지금 재고 서버가 아님 → `not_active`(아래 네 기능은 빼고)
  6. 기능마다의 칸과 일. `login`은 명단(`no_such_name`·`sample_name`·`dup_name`) → `name_locked` → `no_pin` → `bad_pin` 순서예요
- `epoch`은 `hello`·`admin`·`claim`·`backup_list`·`backup_get`에서는 없어도(`null`) 받아요 **[정함]**. 설치 화면 ①②와 새 PC의 되살리기는 DB가 생기기 전일 수 있어서요(11-1, 11-4). `epoch`이 없는 `hello`는 판 번호를 적지 않아요. `server`는 늘 있어야 해요(설치 때 만든 파일이라 DB보다 먼저 있어요).
- 틀린 키의 길은 싸야 해요 **[정함]**: 스크립트 속성 읽기 한 번(`invKey`)뿐이고 속성 쓰기·시트·드라이브·잠금이 없어요. 횟수는 캐시에 세고(대략이면 돼요), 의심기록은 하루 한 줄, 텔레그램은 안 보내요. 웹 앱 주소를 아는 누가 틀린 키를 쏟아부어도 출퇴근과 같이 쓰는 속성 한도를 쓰지 않게요.
- `server`가 '지금 재고 서버'(`claim`한 번호)가 아니면 `not_active`로 답하고 알림(1-12)을 보내요. 그때도 받는 기능은 `admin`·`claim`·`backup_list`·`backup_get` 넷이에요. 아직 아무도 `claim`하지 않은 입구도 어느 서버 번호에나 똑같이 답해요(알림은 없이, 6장 14번). 설치 화면이 `hello`의 `not_active`를 '연결 정보는 맞음, 아직 재고 서버 아님'으로 읽으니까요.
- `now`는 구글 시각(ms)이고 실패한 답에도 넣어요 **[정함]**(PC 시계를 어느 답으로든 견줄 수 있게, 11-5). 실패 코드는 1-11, JSON이 아닌 답은 1-9로 나눠요.
- 서버가 지킬 것: 입구는 동시에 2개까지만 불러요. 그 가운데 뒤에서 하는 일(업데이트·상태·`probe`·`hello`·명단·장부)은 한 번에 하나만 불러요 **[정함]**. 백업의 조각 · 마침 · 목록(`backup_part`·`backup_done`·`backup_list`)은 이 둘과 따로 하나예요: 큰 백업을 올리는 동안에도 로그인과 [등록]의 물음, 장부 넣기가 바로 나가게요(모두 합쳐 가장 많아야 3개. 점검 GASREAL-2 · OPSSAFE-1). 전체 백업·사진 묶음·업데이트 받기는 한국 시간 9:40~11:20, 19:40~21:20을 피해요. `hello`는 켤 때 바로 한 번, 그 뒤로 10분마다 해요.
- 켠 뒤 첫 `hello` **[정함]**: 켤 때의 첫 `hello`가 답할 때까지(전체 8초) 앱 API(`/api/v1`)는 `hello` 말고는 503 `busy`로 답해요. 그동안은 '재고 서버 아님'일 때처럼 버전도 열쇠도 보지 않아요(1-10). 답이 `not_active`면 '재고 서버 아님'으로 시작하고, 그 밖의 답이거나 8초 안에 답이 없으면 평소대로 열어요(출퇴근이 안 되는 날 재고까지 멈추지 않게). 입구가 `bad_request`·`internal`로 답하면 답이 없는 것과 같이 봐요(8초를 기다린 뒤 열고, 30초마다 다시 물어요) **[정함]**. 답이 없었으면 답을 받을 때까지는 10분이 아니라 30초마다 다시 물어요(PC가 켜질 때 인터넷이 늦게 붙어도 곧 알게). 꺼져 있던 옛 PC에는 '재고 서버 아님' 파일이 없어서, 이렇게 하지 않으면 첫 답이 올 때까지 묵은 DB로 답하고 새 서버가 준 열쇠에 401을 줘요(11-4). 파일에 '재고 서버 아님'이 적혀 있으면 기다리지 않고 처음부터 그 상태예요. PC 화면(`/pc/api`)은 이 동안에도 평소대로예요.
- 입구 코드: ES5, 백틱 없음, 도우미 함수 이름은 모두 `_`로 끝나요. 요청 본문은 기록하지 않아요. 시트에는 의심기록 하루 한 줄만 쓰고, 횟수·감시 상태는 스크립트 속성에 둬요. 잡지 못한 오류도 `{ok:false, code:"internal"}`로 답해요.
- 속성 쓰는 법 **[정함]**: 횟수를 올리는 읽고-쓰기만 스크립트 잠금으로 짧게 감싸요(`tryLock`). 시트·드라이브·UrlFetch를 부르는 동안에는 잠금을 잡지 않아요(출퇴근 찍기가 같은 잠금을 기다려요). 잠금을 못 얻어도 요청을 막지 않고 그대로 올려요(상한은 대략의 값이에요). 한 요청은 잠금을 한 번, 1초까지만 기다려요 **[정함]**: 못 얻으면 그 요청의 나머지 칸도 기다리지 않고 잠금 없이 올려요(틀림 하나에 칸을 둘·셋 올려서, 칸마다 기다리면 사람이 기다리는 기능의 8초를 넘겨요). 속성 값 하나는 9KB까지라 상태 JSON 전체는 드라이브에만 두고, 속성에는 감시가 보는 값만 둬요. 지난 시간·지난 날의 횟수 칸은 `invWatch_`가 지워요.
- 감시 `invWatch_`는 10분 트리거(`checkMissing`) 안에서 **스크립트 잠금을 잡지 않은 자리**에서, 다른 일들 뒤에 `try/catch`로 불러요. 잠금을 잡은 채 밖을 열어 보면(UrlFetch에는 시간 제한이 없어요) 출퇴근 찍기가 줄줄이 기다려요. 공개 주소 열어 보기는 1시간에 한 번, 마지막 `hello`가 30분 안일 때만, 넘김을 따라가지 않고(`followRedirects:false`, `muteHttpExceptions:true`) 그 자리에서 다시 하지 않아요. 예외가 나면 '안 열림'이에요. `probe` 기능도 같은 법으로 열어 봐요(예외면 `reachable:false`, `http:0`).

### 3-2. 기능 (`op`)
요청 칸은 봉투에 더하는 것, 응답 칸은 `ok`·`now`에 더하는 것이에요. 어느 기능이나 `bad_key`·`bad_request`·`unknown_op`·`internal`을 낼 수 있고, `not_active`는 `admin`·`claim`·`backup_list`·`backup_get`만 빼고 낼 수 있어요(3-1의 5).

| `op` | 요청 칸 | 응답 칸 | 그 밖의 실패 |
|---|---|---|---|
| `hello` | `public_url?`, `server_version?` | `code_ver`, `needs_redeploy`(참·거짓. 출퇴근 쪽 '옛 버전' 경고와 같은 판단이에요: 시트의 코드는 바뀌었는데 웹 앱 배포가 예전 것. 1-9의 `old_deploy`는 답이 JSON이 아닐 때의 연결 상태라 다른 것이에요) | |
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

- `hello`: 지금 재고 서버가 다녀간 때와 봉투의 `epoch`을 적어요. `epoch`이 적어 둔 것과 다르면 바로 쓰고(`backup_list`의 `current_epoch`이 묵지 않게), 같으면 5분에 한 번만 써요. `public_url`은 `https://호스트`만 받아 기억해요 **[정함]**: `^https://inv[a-z0-9-]*(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$`에 맞아야 하고(첫 마디가 `inv`로 시작, 11-2), 경로·포트·IP 주소면 `bad_request`예요. 입구가 그 주소를 직접 열어 보니까요(`probe`, 감시).
  - 재고 서버는 설치 화면 ③에서 받은 공개 주소를 저장 전에 앞뒤 빈칸·끝의 `/` 하나를 떼고 소문자로 바꿔요(2026-12-08 전체 점검). 그래도 이 꼴이 아니면 400 `bad_request` `field: "url"`과 "공개 주소는 https://inv.도메인 꼴로 넣어 주세요(끝에 / 없이)"예요. 저장한 값(다듬은 값)을 `hello`로 보내요.
- `login`: 이름은 빈칸을 모두 빼고 맞추고(3-3), 응답의 `name`은 명단의 이름이에요. `home_store`는 [직원]의 `매장`(그 칸이 비었으면 `null`. `today`·`roster`의 `home_store`도 같아요 **[정함]**), `manager_of`는 [매장]의 `점장` 칸에 그 이름이 있는 매장들(1단계는 안 써요, 4-1), `test`는 이름이 `테스트`인지예요. 빈 `pin`은 `bad_request`예요.
- 서버가 입구의 답을 API 답으로 바꾸는 법이에요(`login`·`today`·`admin`·`claim` 모두 같아요).

  | 입구의 답 | 서버가 하는 일 |
  |---|---|
  | `no_such_name`·`sample_name`·`bad_pin`·`bad_admin_pin` | 401 `bad_credentials`(서버는 이것을 모두 틀림으로 세요, 4-2) |
  | `dup_name`·`no_pin`·`weak_admin_pin` | 같은 이름의 403(`no_pin`은 `msg` 그대로). 틀림으로 안 세요 |
  | `name_locked`·`admin_locked` | 429 `login_locked`(`retry_after_s` 그대로) |
  | `not_active`(`admin`·`claim`·`backup_list`·`backup_get`만 빼고 어느 기능에서든, 3-1의 5) | 서버가 바로 '재고 서버 아님'(`mode: not_active`)이 돼요. 쓰기는 503 `not_active`이고, 앱 API는 읽기도 같은 503이에요(1-10의 '재고 서버 아님'). `hello`는 10분마다 계속 하고, `hello`가 `ok:true`로 돌아오면 풀려요 **[정함]**. 관리자가 그 PC의 설치 화면 ②에서 그 PC를 다시 재고 서버로 정했다(`claim`)는 뜻이에요. 서버는 `claim`이 되면 바로 `hello`를 한 번 해요(6장 22번). '재고 서버 아님'에서 풀릴 때 서버는 DB 판 번호를 새로 만들어요 **[정함]**(이 문서 4-3). 그 PC의 DB는 쉬기 전 그대로라서, 그사이 다른 PC가 받은 입고가 폰의 영수증으로 다시 오게 하려는 거예요. 예전 판 번호는 폰이 이미 본 번호라 그대로 두면 영수증이 다시 오지 않아요. 새 판 번호는 바로 `hello`를 한 번 더 해서 입구에 알려요 |
  | `bad_key`·`bad_request`·`unknown_op`·`internal`, JSON이 아닌 답(1-9), 답 없음·기한 넘음 | 출퇴근 연결이 안 된 것으로 다뤄요: 로그인은 503 `attendance_down`, [등록]은 같은 날 남긴 값(없으면 503 `attendance_down`, 2-5). `door.state`(1-9)와 PC 맨 위 줄 `door_down`에 까닭이 보여요 |
  | `no_public_url` | `probe`에서만 와요(설치 화면 ⑤, `cloudflared` 업데이트 뒤) |

- `today`: 키만으로 돼요. `roster`: 재직 직원만 줘요(`예시직원`은 빼요). 재직 중 같은 이름이 둘이면 한 줄에 `dup:true`·`gen:null`이에요. `stores`는 [매장]의 매장 이름들이에요. 비밀번호·폰·텔레그램·시급은 안 보내요. 서버는 한 시간마다 받아서(**[실무자 점검 DOOR-3]** 전에는 하루 한 번이었어요. 관리자가 PC [설정]의 [명단 새로 받기]를 누르면 그때도 받아요, 2-7 `POST roster/refresh`) 세대 값이 달라졌거나 명단에 없는 사람의 열쇠를 끊어요(4-2).
- `backup_part`: `data`는 조각 바이트의 base64, `sha256`은 조각 바이트의 것, `seq`는 1부터예요. 같은 (`backup_id`, `seq`)는 덮어써요(4-7). `backup_done`은 `manifest.parts`의 크기·SHA-256이 받은 조각과 모두 같을 때만 `manifest.json`을 쓰고, 오래된 백업을 정리해요(4-7). 조각 바이트를 다시 읽지 않고 받을 때 적어 둔 크기·SHA-256으로 견줘요(조각이 많아도 실행 한도 6분 안에 끝나게). `manifest.json`을 먼저 쓰고 정리는 그 뒤에 해요. 정리가 실패하거나 덜 끝나도 `backup_done`은 성공이에요(남은 정리는 다음 번에). 정리는 한 폴더가 안 지워져도 다음 폴더로 가고, 안 지워진 폴더는 Apps Script 기록(`console.error`)에 폴더 이름과 오류 글만 남겨요 **[정함]**(한 폴더 때문에 정리가 멈춰 드라이브가 말없이 차지 않게).
- `backup_list`: `fulls`·`photos`의 한 줄과 `delta`는 `{backup_id, created_at, total_size, parts, chg_max, base_backup_id}`예요(`base_backup_id`는 `delta`만. 되살릴 때 `chg_max`와 같이 `delta`를 더해도 되는지 보는 데 써요, 4-7). `delta`는 그 판 번호의 두 자리 가운데 다 모인 더 새 것(`created_at`이 큰 것. 없으면 `null`. 서버는 새 `delta`의 `created_at`을 늘 다른 자리에 올린 것보다 크게 적어요: 시계가 앞섰던 때의 것이 남아 있어도 새것이 나오게요. 점검 SRVCORE-2), `current_epoch`은 지금 재고 서버가 마지막에 알린 판 번호예요(되살리기의 기본 고름, 11-4). `manifest.json`이 없는 폴더는 안 나와요.
- `update_info`: 폴더에서 판이 가장 높은 것의 `manifest`를 줘요(판은 숫자로 견줘요. 글로 견주면 `0.10.0`이 `0.9.0`보다 낮아져요). `available`은 판 정보와 `exe.gz`가 짝으로 있고 크기가 판 정보와 같고 사장님 것일 때만 참이에요. 지금 판보다 높은지는 서버가 봐요(4-6). `update_part`의 `data`는 `exe.gz`의 `(seq−1)×2MB` 자리부터 2MB까지의 바이트를 base64로 쓴 것이고(2MB는 base64로 바꾸기 전의 크기예요), `total`은 조각 수예요. `version`이 `숫자.숫자.숫자` 꼴이 아니거나 `seq`가 1~`total` 밖이면 `bad_request`, 없는 판이면 `no_update`예요.
- `probe`: 입구가 기억한 공개 주소의 `/api/v1/hello`를 열어 봐요. `reachable`은 200이고 JSON에 `epoch`이 있을 때 참, `http`는 상태 숫자(연결이 안 되면 0), `ms`는 걸린 시간이에요. 서버는 그 `epoch`이 자기 것인지 봐요(다른 PC가 답한 것이 아닌지).

### 3-3. 세대 값 `gen` (4-2)
- `gen` = HMAC-SHA256(키, 글)의 앞 16바이트를 소문자 16진수 32자로 **[정함]**. 키 = 스크립트 속성 `invGenKey`(무작위 32바이트). 글 = `"gp-gen-v1\n" + 이름 + "\n" + PIN + "\n" + 입사일`.
- `invGenKey`는 [키 만들기]가 `invKey`와 같이 만들어요 **[정함]**. 스크립트 잠금을 잡고, 잠금 안에서 다시 읽어 이미 있으면 절대 덮어쓰지 않아요. 쓸 때 없으면 같은 법으로(잠금 → 다시 읽기 → 한 번만 만들기) 만들어요. 잠금 없이 '없으면 만들기'를 하면 같은 순간의 두 요청이 서로 다른 키를 만들어 모든 사람의 세대 값이 바뀌어요. `invKey`를 [새로 만들기] 해도 `invGenKey`는 그대로예요. `invGenKey`가 없어지거나 바뀌면 모든 재고 열쇠가 끊겨 모두 다시 로그인해야 해요(시트를 복사하면 속성은 안 따라가요).
- 이름 = [직원] `이름` 칸(앞뒤 빈칸을 뺀 글), PIN = [직원] `PIN` 칸의 글 그대로(없으면 빈 글), 입사일 = [인사]에서 그 이름의 줄(`hrFind_`처럼 퇴사가 아닌 줄 먼저)의 `입사일`을 `parseDate_`로 읽은 `YYYY-MM-DD`(`hrDates_()`가 주는 값. 줄이 없거나 못 읽으면 빈 글) **[정함]**. 칸의 글을 그대로 쓰면 `2026-1-5`를 `2026-01-05`로 고쳐 적기만 해도 값이 바뀌어서요. `재직`이 아닌 줄·`예시직원`·재직 중 같은 이름 둘은 값이 없어요(`null`). 그래서 비밀번호 바꿈·퇴사·이름 바꿈·재입사에 저절로 달라져요.
- 출퇴근 코드가 입사일을 스스로 고치는 때가 둘 있어요(입사일 전에 첫 출근을 찍으면 그날로 당김, 본인이 인사 정보를 처음 넣을 때 빈 입사일을 채움). 그때 세대 값이 한 번 바뀌어 그 사람은 재고 앱에 다시 로그인해야 해요. 한 사람에 많아야 한두 번이고 보내기 대기는 남으니 그대로 둬요(6장 19번).
- 이름 맞추기는 '빈칸을 모두 뺀 이름'으로 해요: `login`의 이름 찾기와 '같은 이름 둘'(`dup`, `dup_name`) 판단이 같은 함수를 써요(`김 시험`과 `김시험`이 둘 다 재직이면 둘 다 `dup`이에요).
- 글은 UTF-8 바이트로 바꿔서 넣어요(지금 `hmac_`에 글을 그대로 주면 한글이 아래 8비트만 남아 다른 이름이 같은 값이 될 수 있어요). 저장하지 않고 물을 때마다 계산하고, `login`·`today`·`roster`가 같은 함수를 써요. 서버는 값이 같은지만 봐요.

### 3-4. `today`의 답 (4-5)
- 기준 시각 `t` = `at`(ms)이 있으면 그것, 없으면 지금이에요. `d` = `t`의 한국 날짜.
  1. [출퇴근기록]의 (`d`, 이름) 줄에 `출근`이 있으면 그 줄이에요(`work_date` = `d`). `퇴근`을 찍었어도 그날은 `working:true`예요(4-1).
  2. 아니고, `t`가 한국 시간 05:00 전이며 (`d`−1, 이름) 줄에 `출근`이 있고 `퇴근`이 비었으면 그 줄이에요(`work_date` = `d`−1).
  3. 아니면 `working:false`이고 `work_store`·`work_date`는 `null`이에요.
- `work_store` = 그 줄의 `찍은매장` → 비었으면 그 줄의 `매장` → 그것도 비었으면 [직원]의 `매장`. `guess` = `찍은매장`이 비어 있었는지예요. 세 칸 모두 앞뒤 빈칸을 뺀 뒤에 비었는지 봐요(빈칸만 든 칸은 빈 칸이에요). 셋 다 비었으면 `work_store`는 `null`, `guess`는 참이에요. 매장 이름은 `storeNames_`로 지금 이름으로 바꿔서 줘요 **[정함]**(서버의 짝 맞춤 표가 옛 이름까지 알 필요가 없게). `home_store`도 같아요.
- 사람마다: 명단에 없음·퇴사·`예시직원`이면 `found:false`, 재직 중 같은 이름이 둘이면 `found:false, dup:true`예요. `today`의 이름은 명단의 이름과 정확히 같아야 해요(빈칸을 무시하는 것은 `login`뿐이에요).
- `at > 지금 + 5분`(앞날)이거나 `at < 지금 − 16일`(너무 옛날)이면 `bad_request`예요 **[정함]**(서버가 4-5의 15일 규칙으로 먼저 걸러요). `d`와 05:00 견주기는 `at`을 한국 시간으로 바꿔서 해요(`nowKst_()`는 지금만 주니까 쓰지 않아요). `login`의 `today`는 늘 지금 기준이에요.
- 읽는 법 **[정함]**: `today`와 `roster`는 이름마다 시트를 다시 읽지 않아요(`findLog_`를 이름마다 부르면 50명에서 8초를 넘겨요). 요청 하나에 [출퇴근기록]을 한두 번만 읽어요: 끝의 최근 줄들, 그리고 거기에 `d`·`d−1`이 다 들어 있지 않을 때만 필요한 칸 전체. 줄이 날짜 순이라고 믿지 않고(옛 날짜 줄이 끝에 붙을 수 있어요), 같은 (날짜, 이름)이 둘이면 `findLog_`처럼 아래쪽 줄이에요. 입사일도 `hrDates_()`처럼 한 번에 읽어요.

### 3-5. 틀림과 상한 (10장)
- **이름마다**: `login`의 `bad_pin`을 (이름, 세대 값)마다 세요. 1시간에 30번을 넘으면(31번째 틀림 뒤부터) 1시간 동안 그 이름의 `login`에 비밀번호를 보지 않고 `name_locked`로 답해요. 세대 값이 바뀌면(비밀번호 바꿈) 새로 시작해요.
- **관리자**: `admin`·`claim`·`backup_list`·`backup_get`의 `bad_admin_pin`을 합쳐 세요. 1시간에 10번을 넘으면 1시간 동안 이 넷에 `admin_locked`로 답하고 알림 `admin_locked`를 보내요.
- 안 세는 것: 1-11에서 '아니요'인 코드, 막힌 동안의 요청, 같은 기능의 같은 `req`를 다시 보낸 것(처음 답을 그대로 주고 비밀번호를 안 봐요, 3-1. 다른 기능이 남긴 `req`는 새 요청이라 보고 세요). `today`·`roster`는 비밀번호를 안 보니 셀 것이 없어요.
- 세는 법 **[정함]**: 칸마다 `{창이 시작한 때, 횟수, 막힌 끝}`을 둬요. 틀리면 횟수를 하나 올려요(창이 시작한 지 1시간이 넘었으면 새 창으로 1부터). 이름은 31번째, 관리자는 11번째 틀림에서 '막힌 끝 = 지금 + 1시간'을 적어요(그 요청의 답까지는 `bad_pin`·`bad_admin_pin`이에요). 막힌 동안에는 비밀번호를 보지 않고 `name_locked`·`admin_locked`로 답하고, 세지도 늘리지도 않아요. `retry_after_s`는 막힌 끝까지 남은 초(올림, 1 이상)예요. 맞는 비밀번호가 와도 횟수는 그대로이고 창이 지나야 지워져요. 알림 `admin_locked`는 막을 때 한 번 보내요.
- 출퇴근 관리자 화면의 `auth_`·`adminAuth_`·`guardAll_`·`adminDevNew_`는 쓰지 않아요(재고 쪽 틀림이 출퇴근 관리자 화면을 잠그지 않게). `weakAdminPin_`과 같은 시간 비교만 가져다 써요. 의심기록은 이름마다(관리자는 합쳐서) 하루 한 줄이에요.
- 직원 `login`도 같아요: 출퇴근의 `checkPin_`·`guard_`·`guardAll_`을 부르지 않고 그 캐시 칸도 건드리지 않아요. 재직 줄을 찾아 [직원] `PIN` 칸과 같은 시간으로 견주기만 하고, 세는 것은 재고 전용 칸뿐이에요. 그래야 재고 앱에서 틀려도 출퇴근 찍기·홈 화면이 안 잠기고, 거꾸로도 그래요(4-2, 15장 '재고 전용 잠금 칸'). 비밀번호를 바꾸면 세대 값이 달라져 새 칸에서 시작하니 출퇴근의 비밀번호 바꾸기 코드는 고칠 것이 없어요.

### 3-6. 한 번에 보내는 크기
보통 요청 64KB **[정함]** · `today`의 `names` 50명 **[정함]** · `backup_part` 조각 4MB(base64 전) · `backup_done`의 `manifest` 256KB **[정함]** · `status` 16KB **[정함]** · `update_part` 응답 조각 2MB(base64 전) · `backup_get` 응답 조각 하나(4MB, base64 전). 넘으면 `bad_request`예요. 여기서 KB·MB는 1024 단위예요(4MB = 4,194,304바이트, 2MB = 2,097,152바이트). `data`가 base64로 안 풀려도 `bad_request`예요. 하루(한국 날짜)에 받는 백업은 300MB까지예요 **[정함]**(보통 날의 몇 배. 넘으면 `quota_day`, 10장).

## 4. 같이 쓰는 모양

### 4-1. 열쇠와 기한

| 무엇 | 모양 | 기한 |
|---|---|---|
| 앱 열쇠 | `gp1_` + 무작위 32바이트의 base64url(채움 글자 없이 43자) **[정함]** | `device` 범위: 마지막으로 쓴 때부터 60일(4-2). 공용 폰의 사람 없는 열쇠도 같아요 **[정함]**. `batch` 범위: 준 때부터 24시간(5-4의 '24시간까지'를 준 때부터 세요, 6장 5번). 새 등록은 준 때부터 2시간 안에 누른 것만 돼요(2-5) |
| 대기표 | `gw1_` + 같은 모양 | 24시간 |
| PC 쿠키 `__Host-gp_pc` | 같은 무작위 값(앞 글자 없이) | 로그인부터 12시간(4-4) |

서버는 SHA-256만 저장해요(4-2). [해제]되면 그 열쇠는 바로 401 `unauthorized`예요. 세대 값이 달라졌거나 명단에서 빠진 사람의 열쇠는 서버가 그것을 안 때부터 401이에요(**[실무자 점검 AUTH-2 · DOOR-4]**): 그 사람의 `me`·[등록]에서 입구에 새로 물은 답이 왔을 때, 그리고 한 시간마다(또는 [명단 새로 받기]로) 명단을 받았을 때예요. 그 사이에는 PC 쿠키와 개통실 앱 열쇠가 남을 수 있어요(길어야 한 시간쯤, 입구에 닿지 못하면 닿을 때까지). 바로 끊는 것은 [해제]와 [설정] ① 개통실 사람에서 빼기예요. `관리자` 쿠키는 명단으로 끊지 않아서, 관리자 비밀번호를 바꿔도 로그인부터 12시간까지 남아요(끊으려면 [해제], **[실무자 점검 AUTH-5]**). DB 판 번호가 새로 생기면 `pc` 범위 열쇠(쿠키)도 바로 401이에요(이 문서 4-3). 열쇠·비밀번호·공유 키는 기록과 로그에 남기지 않아요(9-5).

### 4-2. 공유 키 · 연결 정보 · 주소 QR
- 공유 키 = 무작위 32바이트의 base64url(43자) **[정함]**. 입구는 스크립트 속성 `invKey`에, 서버는 DB 설정에 둬요(10장, 11-6). [새로 만들기]를 하면 예전 키는 바로 `bad_key`예요.
- 연결 정보(출퇴근 [설정]이 보여 주고 설치 화면에 붙여넣는 한 줄) = `<출퇴근 /exec 주소>#gpinv1.<공유 키>` **[정함]**(한 번 복사로 주소와 키가 같이 가게).
- 출퇴근 코드를 새로 올릴 때는 같은 배포의 새 버전으로 배포해요 **[정함]**. 웹 앱 주소(`/exec`)가 그대로라서 공유 키와 서버가 가진 연결 정보가 그대로 맞아요(다시 넣지 않아요). 연결 정보를 서버에 다시 넣는 때는 새 PC에 설치할 때, '새 배포'로 주소가 바뀌었을 때, 키를 새로 만들었을 때뿐이에요. 키가 이미 있으면 사장님 화면은 같은 키의 한 줄을 [연결 정보 보기]로 다시 보여 줘요. [새 키 만들기]는 한 줄이 새어 나갔을 때만 써요 **[정함]**(누르면 지금 재고 서버가 바로 `bad_key`예요).
- 앱 주소 바꾸기 QR(PC 화면이 띄워요, 11-2)의 내용 = 서버 공개 주소 글 그대로(`https://inv….<도메인>`, `GET session`의 `public_url`) **[정함]**. 앱은 우리 도메인 안의 `inv`로 시작하는 주소만 받아요.
- 앱이 주소를 받는 규칙 **[정함]**: 도메인은 앱을 만들 때 넣은 값 하나예요. 앞뒤 빈칸을 빼고 소문자로 바꾼 뒤, `https://`가 없으면 붙이고 서버 이름 뒤의 `/`·`?`·`#`부터는 잘라 낸 글이 `^https://inv[a-z0-9-]*\.<도메인>$`과 **처음부터 끝까지** 맞을 때만 그 글로 받아요(카톡이나 브라우저에서 복사하면 끝에 `/`나 `/pc`가 붙어요. `http://`·포트·`@` 앞 글이 있으면 안 받아요). 받기 전에 새 주소의 `GET hello`를 불러 모양이 맞는 답이 올 때만 저장해요. 열쇠·설치 번호·보내기 대기·영수증은 그대로 둬요(열쇠가 안 맞으면 401로 다시 로그인하고, 판 번호가 처음이면 영수증이 다시 가요).
  - 도메인이 `example.com`일 때의 시험: `https://inv.example.com`·`https://inv2.example.com`은 받고, `https://inv.example.com/`·`https://inv.example.com/pc`·`inv.example.com`은 `https://inv.example.com`으로 받아요. `http://inv.example.com`·`https://inv.example.com:8443`·`https://inv.example.com.evil.test`·`https://inv.evil.test`·`https://xinv.example.com`·`https://a.inv.example.com`·`https://user@inv.example.com`은 안 받아요.

### 4-3. 서버 번호 · DB 판 번호
둘 다 무작위 16바이트의 소문자 16진수 32자예요 **[정함]**. 서버 번호(`server`)는 설치 때 데이터 폴더의 파일에 만들고 DB·백업에는 안 넣어요(11-1). DB 판 번호(`epoch`)는 DB 설정에 있고 설치·되살리기·업데이트 되돌리기 때, 그리고 '재고 서버 아님'에서 풀릴 때(3-2) 새로 만들어요(5-4, 11-3, 11-4). 판 번호를 새로 만들 때 서버는 `pc` 범위 열쇠를 모두 끊어요 **[정함]**(PC 화면은 다시 로그인해요). `unit_id`·`model_id`·`device_id`는 차례로 매기는 번호라, 되살린 DB에서는 열려 있던 PC 화면의 번호가 다른 폰을 가리킬 수 있어서요. 앱의 열쇠는 그대로예요(앱은 이 번호들을 요청에 쓰지 않아요).

### 4-4. 묶음 내용 해시 `content_hash` (5-4)
- `content_hash` = SHA-256(아래 객체를 정해진 JSON 글로 쓴 UTF-8 바이트), 소문자 16진수 64자. 정해진 JSON = RFC 8785(JCS) 방식 **[정함]**: 키는 코드 순, 빈칸 없음, 정수는 그대로, 글은 `JSON.stringify`와 같게(한글은 그대로 두고 `"`·`\`·제어 글자만 이스케이프).
- 묶음의 칸(정확히 이것만): `batch_id, supplier_id, supplier_name, receive_method, tracking_no, declared_count, count_reason, note, place_id, place_reason, registered_at, clock_offset_ms, seen_place_id, units`.
- 폰의 칸: `brand, number, read, original_number, raw, format, carrier, defect, note, gtin, gtin_doubt, label_key, code, code_one_colour, app_model, photos`. `units`는 (`brand`, `number`) 순, `photos`는 `{sha256, kind}`만 `sha256` 순으로 놓아요. 없는 값은 `null`, 참·거짓이 없으면 거짓, 값은 받은 그대로예요(다듬지 않아요).
- v1의 칸 목록은 굳었어요. 칸을 더하면 영수증의 `v`를 올리고, 서버는 옛 `v`도 계속 확인해요.

### 4-5. 영수증 서명 `sig` (5-4)
- `sig` = HMAC-SHA256(영수증 열쇠, 글)의 소문자 16진수 64자. 영수증 열쇠 = DB `settings`의 무작위 32바이트(백업과 같이 옮겨 가요, 17장).
- 글 = `"gp-receipt-v1\n"` 뒤에 객체 `{batch_id, name, gen, role, display, registered_at, place_id, flags, content_hash}`를 이 문서 4-4와 같은 정해진 JSON(JCS)으로 쓴 UTF-8 바이트를 붙인 것이에요(`flags`는 코드 순으로 놓은 배열) **[정함]**. 칸을 줄바꿈으로 잇지 않는 까닭은, 이름에 줄바꿈이 섞여도 칸의 경계가 흔들리지 않게 하려는 거예요. 서명은 서버만 만들고 서버만 확인해요(앱은 영수증을 그대로 들고만 있어요).
- 설계의 목록(묶음 번호·사람·세대 값·[등록] 시각·내용 해시)에 `role`·`display`·`place_id`·`flags`를 더했어요(6장 9번). 되살린 DB에 다시 넣을 때 출퇴근에 묻지 않고 위치·표시·표시 이름을 처음 그대로 넣으려면 서명 안에 있어야 해서요.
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
- '덮어쓰기'와 '지우기'의 뜻 **[정함]**: 드라이브는 한 폴더에 같은 이름의 파일을 둘 둘 수 있고 `DriveApp`은 바이트 파일을 덮어쓰지 못해요. 그래서 조각이나 `manifest.json`을 쓸 때는 그 폴더의 같은 이름 파일을 먼저 지우고 새로 만들어요. 읽을 때는 휴지통에 없는 파일만 보고, 같은 이름이 둘이면 다 모이지 않은 것으로 봐요. 지우기는 휴지통을 거치지 않는 길이 되면 그것으로 하고, 안 되면 휴지통으로 보내요(11-4, 14장 0의 확인 결과를 따라요. 휴지통으로 가면 10분마다 덮는 `delta` 조각이 30일 동안 공간을 차지해요).
- `delta`는 A·B를 번갈아 써요. 덮을 때 입구는 그 자리의 `manifest.json`을 먼저 지우고 조각을 받아요(쓰다 끊겨도 다른 자리가 온전해요). 되살릴 때는 고른 판 번호의 가장 새 `full`에 가장 새 `delta`를 더해요(더할 것이 없으면 `full`만, 11-4). 가장 새 `full`은 `chg_max`가 가장 큰 것이에요(같거나 모르면 이름이 가장 늦은 것. 이름은 그때의 시계로 지어서 앞날일 수 있어요). `delta`는 바탕이 그 `full`이거나, 바탕이 달라도 묶음의 `from_chg <= full.chg_max < chg_max`면 더해요: 묶음에는 `from_chg` 뒤에 바뀐 줄이 모두 있어서 같은 결과예요(새 `full`이 드라이브에는 다 모였는데 `backup_done`의 답을 못 받으면 그날의 `delta`는 앞선 `full`을 바탕으로 해요. 점검 OPSSAFE-1). 안 맞으면 더하지 않고 로그 `restore_delta_skipped` 한 줄을 남겨요.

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
- 입구가 봉투의 `server`·`epoch`과 `received_at`·`code_ver`·`drive{used_mb, free_mb}`를 더해 [재고 백업]/`상태.json`에 덮어써요. `used_mb`·`free_mb`는 MB(내림)이고 못 읽으면 `null`이에요. 드라이브 한도가 0 이하(모름·무제한)면 `free_mb`는 `null`이고 **[정함]**, `null`이면 `drive_low`를 보내지 않아요(0으로 두면 거짓 '공간 부족'이 가요). 서버는 하루 한 번(`daily`), 켤 때(`start`), 새 오류가 생겼을 때(`error`: 백업 실패, 시계가 5분 넘게 틀림, 스마트 앱 컨트롤 켜짐 등. 하루 6번까지) 보내요.

## 5. 여기서 정하지 않는 것
만드는 사람이 정해요(17장). 다만 이 문서의 모양과 뜻은 지켜요.
- SQL 표·칸 이름과 고르는 값을 DB에 적는 법(9-3), 크레이트·모듈·파일 나누기, 함수 이름, 설치·관리 화면(47181)의 주소와 모양(11-1), 시작 프로그램, `설치.cmd`, 윈도우 상태를 읽는 법.
- PC 화면과 앱 화면의 배치·글(앱이 스스로 내는 '인터넷이 안 돼요' 같은 글 포함), 보내기 대기·영수증·입고 초안 파일의 모양(5-4), 카톡 글의 나머지 모양(머리글 첫 줄은 2-5).
- 로그 형식, 사진 폴더 나누기, 미리 보기의 크기·품질과 만드는 때, 시간 제한과 다시 보내는 간격(12장의 10초·30초·120초, 5-3의 8초는 설계 그대로이고 세는 법은 3-1), 뒤에서 하는 입구 호출을 몇 번 다시 할지.
- 백업 조각 안의 모양(DB 사본·바뀐 줄 묶음·사진 묶음), `invKey`·`invGenKey` 밖의 스크립트 속성·캐시 칸 이름.
- PC 목록의 쪽 나누기는 1단계에 두지 않아요(매장 몇 곳의 양이에요). v1은 칸을 더할 수 있어서, 필요해지면 `limit`·`after`를 더해요.

## 6. 설계에 물은 것과 답 (2026-12-04)
약속 문서를 쓰면서 설계에 물은 14가지와 받은 답이에요. 답은 모두 위 본문에 들어가 있어요.
1. **실패 모양**: 이 문서대로 가요. HTTP API는 상태 + `{"error":{code, message}}`, 입구는 `{ok:false, code, msg, now}`예요. 설계 9-4의 문장도 같이 고쳤어요(0-3, 3-1).
2. **PC 주소**: `/pc/api`로 굳었어요(0-2).
3. **한 사람 한 폰**: 둘째 폰을 [승인]하면 예전 폰을 저절로 [해제]해요. 대기 줄의 `replaces`로 승인 전에 알려 주고, 답의 `released_device_id`로 무엇이 해제됐는지 말해요(2-13).
4. **공용 폰의 사람 없는 열쇠**: 쓴 대로예요. [공용 폰으로] 때 그 폰의 열쇠가 사람 없는 열쇠가 되고, 끝나면 재직 직원 누구나 이름·비밀번호로 다시 열어 사람 없는 기기 열쇠를 받아요. 승인이 없고 그 사람의 '내 폰' 자리도 그대로예요(2-2, 2-13).
5. **공용 폰 24시간**: 열쇠를 준 때부터 24시간이에요(이 문서 4-1).
6. **짝 없는 매장**: 바꿨어요. 409 `place_unmapped`는 고른 위치가 없는 묶음에만 나와요(늦게 도착한 묶음이면 `seen_place_id`도 없을 때). [매장이 달라요]로 위치를 골랐으면 그 위치로 받고 `place_changed`를 붙여요. 30분 넘게 늦은 묶음은 고른 위치 → `seen_place_id` → 409 순서예요. `me`·`login`의 `work`가 `unmapped:true`와 출퇴근 매장 이름을 같이 줘서 앱이 위치를 고르게 해요. 개통실은 늘 위치를 고르니 상관없어요. 설계 4-5도 같이 고쳤어요(1-10, 2-2, 2-5).
7. **거래처의 기본 통신사**: `lists`에 `default_carrier`를 넣어요(입고가·결제가 아니에요, 2-2).
8. **최소 앱 버전**: 서버가 막아요(`hello`만 빼고 403 `app_too_old`). 앱은 보내기 대기와 영수증을 버리지 않고 업데이트한 뒤 다시 보내요(0-4, 1-10).
9. **영수증 서명에 넣은 칸**: 역할·표시 이름·위치·표시까지 넣어요(이 문서 4-5).
10. **확인한 뒤 고치기**: 통신사·입고가·결제에 더해 거래처·받은 방식·송장번호·비고·불량도 고칠 수 있고 모두 기록이 남아요. 위치는 확인 대기일 때만이에요(2-7).
11. **'같은 번호 다른 모델?'의 기준**: 두 쪽 모델을 다 알고 `model_id`(모델명(용량 포함) + 색상)가 다를 때예요. 관찰 기록에는 이미 있는 폰(`unit_id`·`model_id`), 온 박스(`model_id`와 찾은 열쇠), 묶음 번호, 번호, 누가·어디서를 남겨요(2-4, 2-7).
12. **관리자의 새 브라우저**: 승인 없이 알림만 보내요(2-8).
13. **묶음 반려 취소의 범위**: 그 묶음의 [반려]로 반려된 폰만 되돌려요. [빼기]한 폰은 한 대씩 되돌려요(2-13).
14. **처음 `claim` 전의 입구**: 어느 서버 번호에나 `not_active`로 답하고(알림 없이), `admin`·`claim`·`backup_list`·`backup_get`은 돼요(3-1).

같은 날 더해진 규칙 둘도 본문에 넣었어요: 47180의 모든 응답에 `Cache-Control: no-store`와 `X-Robots-Tag`(11-6 → 0-2, 2-7), 만드는 도구의 판(0-7).

### 점검에서 더 나온 것과 답 (2026-12-04)
점검에서 새로 나온 아홉 가지도 같은 날 답을 받아 본문에 넣었어요. 설계의 문장도 같이 고쳤어요. 지금 답이 없는 물음은 없어요.

15. **로그인 없이 열리는 것**(11-6): `hello`, 로그인 주소(`login`·`login/wait`), PC 로그인 화면 파일까지예요(0-2).
16. **주소 제한이 막는 범위**(4-2): 로그인만 막아요. 한 매장의 폰들이 같은 주소로 나오니, 이미 로그인한 폰의 [등록]은 멈추지 않아요(1-10).
17. **거절된 폰, 대기 중인 폰의 다음 로그인**(4-3): 거절된 폰은 [해제]할 때까지 누구든 403이에요. 대기 중인 폰에 다른 사람이 로그인하면 앞의 대기를 끝내고 새 사람으로 다뤄요(2-2, 2-8).
18. **공용 폰의 묶음 번호를 만드는 때**(4-3, 5-1): 이름·비밀번호를 물을 때 만들어요. 그 번호가 그대로 초안의 번호예요(2-2).
19. **세대 값과 입사일**(10장): 그대로 둬요. 출퇴근 코드가 입사일을 스스로 고치는 두 때에 그 사람이 한 번 다시 로그인하지만, 한 사람에 많아야 한두 번이고 보내기 대기는 남아요. 같은 이름 재입사를 가르는 쪽이 더 중요해요(3-3).
20. **시험 묶음의 '숫자에서 빠지고'**(9-2): 1-2에 적은 범위예요. 확인 대기 수와 원가 대기에서 빼고, 막힘 검사는 양쪽 다 안 보고, 목록·번호 찾기에는 `test` 표시로 보이고, 확인된 시험 폰도 6시간 뒤 같이 반려돼요.
21. **묶음의 결제·거래처를 나중에 바꿀 때**(7장): 바꿨어요. 결제는 거래처의 기본 결제 → 묶음 → 폰으로 내려오고, 사람이 넣은 자리에서 멈춰요. 폰은 묶음의 결제를 복사하지 않고 따라가요(따로 넣은 폰만 자기 값). 그래서 묶음의 결제를 바꾸면 한 번에 다 바뀌어요. 묶음의 결제는 등록할 때 거래처의 기본 결제로 채우고, 거래처를 바꾸면 사람이 넣은 값이 아닐 때만 새 거래처의 기본 결제로 바뀌어요(`payment_own`). 거래처를 `cost_wait` 거래처로 바꾸면 출고가로 저절로 들어간 입고가는 지워져 원가 대기가 되고, 사람이 넣은 값은 그대로예요. 거래처를 고쳐 잡으면 처음부터 그 거래처로 등록한 것과 같아지게 하려는 거예요(2-5, 2-7, 2-9, 2-10).
22. **'재고 서버 아님'에서 풀리는 법**(11-4): `hello`가 다시 `ok`가 되면 풀려요. 관리자가 그 PC의 설치 화면 ②에서 그 PC를 다시 재고 서버로 정했다(`claim`)는 뜻이에요. [연결 다시 하기](11-1)는 연결 정보를 고치는 길이라 그것만으로는 풀리지 않아요(3-2). 풀릴 때 판 번호를 새로 만들어요(쉬는 동안 다른 PC가 받은 입고가 폰의 영수증으로 다시 오게, 이 문서 4-3).
23. **되살린 뒤 폰에 남은 거래처·위치 번호**(5-4): `supplier_id`·`place_id`를 무작위 정수로 만들어 다시 쓰이지 않게 했어요(0-1). 되살린 DB가 모르는 번호는 틀린 줄에 붙지 않아요. 거래처는 '없음'으로 들어가 개통실이 고르고, 위치는 '고칠 것 있음'으로 돌아가요(2-5).

같이 정한 작은 것 셋: 짝 없는 매장의 늦은 묶음을 폰이 알던 위치로 받을 때 `place_guess`를 붙여요(2-5). 앱 버전 머리글이 없으면 `min_app_version`이 무엇이든 `app_too_old`예요(0-4). 영수증 서명의 글은 줄바꿈으로 잇지 않고 정해진 JSON으로 써요(이 문서 4-5).

### 다시 점검해서 더 정한 것 (2026-12-04)
위의 답을 본문에 넣은 뒤 두 방향에서 한 번 더 점검했고(지적 39건), 맞물리지 않던 곳을 이렇게 정했어요. 모두 본문에 **[정함]**으로 들어가 있어요.
- PC `PATCH`에서 칸이 없으면 '안 바꿈', `null`이면 '비움'이에요(0-1).
- 묶음의 결제가 어디서 오는지와 `payment_own`(2-5, 2-7, 2-9. 위 21번).
- 서명이 맞는 영수증은 번호 규칙·통신사 목록을 다시 보지 않아요. 영수증 다시 보내기는 '고칠 것 있음'을 받으면 끝나고 그 묶음이 보내기 대기로 돌아가요(2-5).
- '재고 서버 아님'인 서버는 앱 API에서 `hello`만 답해요(읽기도, 열쇠 판정도 안 해요). 다시 켜진 옛 PC가 묵은 답을 주지 않게요(1-10, 3-2).
- 판 번호를 새로 만들면 PC 화면의 로그인이 모두 끊겨요(이 문서 4-3).
- 본점은 순서가 맨 앞인 위치이고 목록의 순서가 정해졌어요(2-2). 답을 따로 적지 않은 PC 요청의 답 모양(2-7), `hello`의 `needs_redeploy`(3-2)도 정했어요.

그 뒤 두 방향에서 마지막으로 한 번 더 점검했고(지적 18건), 이렇게 더 정했어요.
- '재고 서버 아님'에서 풀릴 때 판 번호를 새로 만들어요. 쉬는 동안 다른 PC가 받은 입고가 폰의 영수증으로 다시 오게요(3-2, 이 문서 4-3. 위 22번).
- 서버는 켠 뒤 첫 `hello`의 답을 받을 때까지(8초까지) 앱 API에 `hello`만 답하고 나머지는 503 `busy`예요. 꺼져 있던 옛 PC가 묵은 답을 주지 않게요(3-1).
- 쓰기 멈춤 때는 로그인도 쓰기예요. '재고 서버 아님'인 PC에서는 PC 로그인도 안 되고, 푸는 곳은 그 PC의 설치 화면이에요(1-10).
- 앱은 `hello`의 답으로는 폰 시계 차이를 고치지 않고 판 번호도 치지 않아요(0-2, 2-5).
- 묶음의 결제 기록(`payment_set`)은 요청마다 하나이고, 거래처와 결제를 같이 바꾸면 거래처가 먼저예요(2-7).
- 사진 목록이 404면 판 번호 때와 똑같이 '다시 보낼 일'로 다뤄요(2-6).
- 모델 표 붙여넣기의 새 모델명은 종류 `휴대폰`, 용량은 빈 값으로 들어가요(2-12).

### 계획을 쓰며 더 정한 것 (2026-12-05)
서버 핵심(1A)과 출퇴근 입구(2)의 계획을 점검하다가 이 문서의 글과 맞지 않던 두 곳을 이렇게 정했어요. 본문에 **[정함]**으로 들어가 있어요.
- 본문을 다 읽기 전에 답이 정해지면 서버는 본문을 64MB까지 읽어서 버린 뒤 답해요. '본문을 읽지 않고'는 '저장·검사하지 않고'라는 뜻이에요(0-5, 0-6, 2-6).
- `sac_on` 알림은 스마트 앱 컨트롤이 `on`·`eval`일 때만 보내요. `unknown`은 읽지 못한 것이라 '켜져 있어요'가 사실이 아닐 수 있어요(1-12).

두 계획을 맞대어 한 번 더 점검했고, 이 문서가 정하지 않던 곳을 이렇게 더 정했어요.
- 켠 뒤 첫 `hello`에 입구가 `bad_request`·`internal`로 답하면 답이 없는 것과 같이 봐요(3-1).
- [직원]의 `매장` 칸이 빈 사람은 `home_store`가 `null`이에요. 표시 이름은 이름만 쓰고(2-2), 정한 매장이 아예 없으면 `place_unmapped`의 `store`가 `null`이에요(1-10, 3-2).

### 만들며 더 정한 것 (2026-12-05)
출퇴근 입구(계획 2)를 다 만든 뒤 전체 검토에서 나온 것을 이렇게 정했어요. 본문에 **[정함]**으로 들어가 있어요.
- 입구는 `req`마다 처음 답을 10분 기억하고, 같은 기능의 같은 `req`에는 그 답을 줘요. 비밀번호 보기·세기·드라이브 쓰기·알림을 다시 하지 않고, 다른 기능이 남긴 `req`는 새 요청이에요(0-6, 3-1, 3-5).
- 입구의 횟수 칸 잠금은 한 요청에 한 번, 1초까지만 기다리고, 못 얻으면 그 요청의 나머지 칸은 잠금 없이 올려요(3-1).
- `backup_done`의 정리는 한 폴더가 안 지워져도 다음 폴더로 가고, 안 지워진 폴더는 기록에 이름과 오류 글만 남겨요(3-2).
- 드라이브 한도가 0 이하(모름·무제한)면 `free_mb`는 `null`이고 `drive_low`를 보내지 않아요(4-8, 1-12).
- 입구는 공유 키·세대 값 키의 무작위 바이트를 Apps Script `Utilities`에 -128~127(Java byte)로 넘겨요. 128~255가 섞이면 [키 만들기]가 오류를 낼 수 있어서요(4-2).
- 출퇴근 코드를 새로 올릴 때는 같은 배포의 새 버전으로만 배포해요. 웹 앱 주소가 그대로라서 공유 키와 재고 서버 PC의 연결 정보는 그대로 두고, 사장님 안내도 그 세 단계(붙여넣기·`setup`·새 버전 배포)만 시켜요(4-2).
- 키가 이미 있으면 사장님 화면은 [키 만들기]를 숨기니, 안내와 카드 도움말은 한 줄을 다시 받는 버튼으로 [연결 정보 보기]를 가리켜요. [새 키 만들기]는 한 줄이 새어 나갔을 때만 눌러요(누르면 지금 재고 서버가 바로 `bad_key`예요, 4-2).
