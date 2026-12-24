# 굳폰 재고 2단계 약속 문서: 주고받는 모양

2026-12-15 · 2단계 설계([`2026-12-15-inventory-stage2-design.md`](2026-12-15-inventory-stage2-design.md), 아래 '설계')가 "정확한 모양은 2단계 약속 문서"라고 맡긴 것을 정해요.
1단계 약속 문서([`2026-12-04-inventory-stage1-contracts.md`](2026-12-04-inventory-stage1-contracts.md), 아래 '1단계 약속')의 0장 규칙(값 쓰는 법, 머리글, 실패 모양, 버전, 크기 한도)은 그대로 써요. 여기 적은 것만 더하거나 바꿔요.
'설계 3-2'는 설계의 절, '1약속 2-5'는 1단계 약속의 절, '이 문서 2-3'은 이 문서의 절이에요. 둘이 다르면 설계가 맞아요.
표시: **[정함]** 이 문서에서 정한 것.

## 0. 규칙에 더하는 것

### 0-1. 값
| 무엇 | 규칙 |
|---|---|
| 일 번호 `action_id` | UUID v4(소문자, 하이픈). 앱은 버튼을 누를 때 정해요. PC에서 한 일은 서버가 정해요 |
| 조사 번호 `stocktake_id` | UUID v4. 앱이 재고조사 초안을 만들 때 정해요 |
| 이동 번호 `move_id` | 그 이동을 만든 보내기의 `action_id`와 같아요 |
| 확인할 것 번호 `check_id` | 서버 안 정수(차례로 매겨요) |
| `done_at` | 앱이 [처리]를 누른 폰 시각(1약속 2-5의 `registered_at`과 같은 쓰임) |

### 0-2. 크기 한도 (1약속 0-5에 더해요)
| 무엇 | 한도 | 넘으면 |
|---|---|---|
| `look` 한 번 · 일 하나의 번호 | 500대(`UNITS_MAX`) | 400 `bad_request` |
| 재고조사 한 번의 번호 | 2,000대 **[정함]**(`STOCKTAKE_MAX`. 큰 설계의 '한 번에 200대'의 열 배, 1MB 안) | 400 `bad_request` |
| 모델 찾기 `q` | 빈칸을 뺀 2~40자 **[정함]** | 400 `bad_request` |
| 모델 찾기 답 | 50줄까지(넘으면 `more: true`) **[정함]** | — |

### 0-3. 시각 숫자 (`limits.rs`에 상수로 둬요) **[정함]**
- 고객분출 확인할 것: 고객분출이 된 때(`state_at`)에서 **4일**(`CUSTOMER_OUT_CHECK_MS` = 4 × 24시간) 넘음.
- 이동 확인할 것: 보낸 때에서 **24시간**(`MOVE_LATE_MS`) 넘게 남은 폰이 있음.
- 늦게 도착: 받은 때 − 고친 [처리] 시각이 **30분**(`LATE_MS`, 1단계와 같은 값) 넘음.
- 앱이 늦은 거절을 다시 보내는 시간: **2시간**(앱 상수 `LATE_RETRY_MS`), 간격은 5분부터 두 배씩, 길어야 20분.
- 되살린 뒤 다시 보내기의 실패를 다시 보내는 시간: 2시간(같은 상수).

### 0-4. 두 번 보내도 되는 것 (1약속 0-6에 더해요)
| 요청 | 규칙 |
|---|---|
| `POST actions` | 같은 `action_id`가 이미 들어와 있으면 본문을 보지 않고 처음 결과(같은 영수증)를 돌려줘요. 같은 순간에 둘 와도 하나만 들어가요. 거절된 일은 저장하지 않아서, 고쳐서 같은 `action_id`로 다시 보내면 새로 검사해요 |
| `POST stocktakes` | 같은 `stocktake_id`면 처음 결과를 그대로 돌려줘요 |
| `POST look` | 읽기예요. 몇 번 불러도 돼요 |
| PC 한 대 버튼(반품·분실·보내기 취소·나감 취소·위치 고치기) | 상태가 이미 바뀌었으면 409 `bad_state` |
| `POST checks/{id}/done` | 이미 확인했으면 처음 확인을 그대로 200으로 돌려줘요 |

## 1. 낱말 표

### 1-1. 한 대의 상태 `state` (1약속 1-2에 더해요)
- 1단계 값(`pending`·`stock`·`transit`·`customer_out`·`out`·`rejected`)을 그대로 써요. 2단계에서 `transit`·`customer_out`·`out`이 실제로 쓰여요.
- `look`·재고조사·모델 찾기에서만 `unknown`(등록 안 됨)이 더 있어요. 서버가 모르는 번호, 반려만 된 번호, 그 사람에게 안 보이는 시험 폰(이 문서 1-6)이 `unknown`이에요.

| 값 | 화면 글 |
|---|---|
| `out` + `out_kind: sale` | 나감(판매) |
| `out` + `out_kind: return` | 나감(반품) |
| `out` + `out_kind: lost` | 나감(분실) |
| `out` + `confirmed: false` | 나감(판매) · 확인 전 |
| `transit` | 이동중(보낸 곳→받을 곳). 폰클 이름은 1-5 |
| `customer_out` | 고객분출 |
| `unknown` | 등록 안 됨 |

### 1-2. 일의 종류 `kind` **[정함]**
| 값 | 화면 글 | 어디서 | 사유 | 지금 상태 → 다음 (설계 3-2) |
|---|---|---|---|---|
| `sell` | 판매(개통) | 앱 | 없음 | `pending`·`stock`·`customer_out`(일하는 곳), `transit`(받을 곳 = 일하는 곳) → `out`(sale) |
| `customer_out` | 고객분출 | 앱 | 없음 | `stock` → `customer_out` |
| `customer_back` | 되돌림 | 앱 | 없음 | `customer_out` → `stock` |
| `send` | 보내기 | 앱 | 없음 | `stock` → `transit`(→ `to_place_id`) |
| `receive` | 받기 | 앱 | 없음 | `transit`(받을 곳 = 일하는 곳) → `stock` |
| `receive_other` | 수령 변경 | 앱 | 꼭 | `transit`(받을 곳 ≠ 일하는 곳) → `stock`(일하는 곳) |
| `take_over` | 이관 | 앱 | 꼭 | `stock`·`pending`(다른 위치) → 같은 상태(일하는 곳) |
| `revive` | 철회 재입고 | 앱 | 꼭 | `out`(sale·lost) → `stock`(일하는 곳). 확인 전이면 `pending` |
| `defect_on` · `defect_off` | 불량 · 정상 | 앱 | 없음 | 살아 있는 상태, 표시만 |
| `cancel_send` | 보내기 취소 | 앱·PC | 꼭 | `transit` → `stock`(보낸 곳) |
| `return` | 반품 | PC | 꼭 | `stock`·`customer_out`·`transit` → `out`(return) |
| `lost` | 분실 | PC | 꼭 | `stock`·`customer_out`·`transit` → `out`(lost) |
| `cancel_out` | 나감 취소 | PC(관리자) | 꼭 | `out` → 나가기 전 상태·위치(설계 7장) |
| `fix_place` | 위치 고치기 | PC | 꼭 | `stock`·`pending` → 같은 상태, 고른 위치 |

- '일하는 곳'은 직원이면 근무 위치(또는 [매장이 달라요]로 고른 위치), 개통실이면 보낸 `place_id`(없으면 그 폰의 지금 위치, `receive`는 받을 곳)예요(이 문서 2-3).
- 사유는 200자까지예요. 사유가 '없음'인 일에 사유를 보내면 비고처럼 기록에 남겨요. 비고(`note`)는 어느 일이든 200자까지예요.

### 1-3. `look`의 줄 묶음 `group` **[정함]**
같은 `group`끼리 한 줄로 모아 보여요(설계 4-1). '여기'는 직원이면 일하는 곳이고, 개통실이면 그 폰의 위치(이동중이면 받을 곳)예요.

| 값 | 무엇 | 직원의 `can`(설계 3-2) |
|---|---|---|
| `stock_here` | 여기 재고 | `sell` `customer_out` `send` `defect_on`/`defect_off` |
| `pending_here` | 여기 확인대기 | `sell` |
| `incoming_here` | 여기로 오는 중 | `receive` `sell` |
| `outgoing_here` | 여기서 보낸 박스(아직 이동중) | `cancel_send` |
| `customer_out_here` | 여기 고객분출 | `sell` `customer_back` |
| `elsewhere` | 다른 위치의 재고·확인대기 | `take_over` |
| `transit_elsewhere` | 다른 곳으로 가는 박스 | `receive_other` |
| `customer_out_elsewhere` | 다른 위치 고객분출 | 없음("○○이나 개통실에 알려 주세요") |
| `out_revivable` | 나감(판매·분실) | `revive` |
| `out_returned` | 나감(반품) | 없음("다시 들어왔으면 입고 화면에서 찍어 주세요") |
| `unknown` | 등록 안 됨(반려 포함) | 없음("입고 화면에서 찍어 주세요") |

- 개통실의 `can`은 그 상태에서 개통실이 할 수 있는 일 전부예요(설계 3-2). 예: `incoming_here`면 `receive` `sell` `cancel_send`.
- 불량 줄은 따로 만들지 않아요. 같은 줄의 번호마다 `defect`가 붙고, 앱은 그 줄에서 불량·정상을 골라 보내요(`defect_on`은 정상인 번호만, `defect_off`는 불량인 번호만).

### 1-4. 표시 (1약속 1-4에 더해요)
| 어디 | 값 | 화면 글 |
|---|---|---|
| 일 `flags[]` | `place_guess` · `place_changed` · `no_attendance` · `phone_clock` | 1단계와 같아요 |
| | `late` | 늦게 도착 |
| | `replayed` | 되살린 뒤 다시 들어옴 |
| | `test` | 시험 |
| PC 묶음 `marks{}` | `out_before` | 예전에 나감 n대 |
| | `sold_unconfirmed` | 판매됨 n대(확인 전) |

### 1-5. 이동의 폰클 이름 **[정함]**
보낸 곳이 본점(`head_office`)이면 `출고`, 받을 곳이 본점이면 `회수`(이동중이면 `회수대기`), 그 밖에는 `이동`이에요. 앱·PC 둘 다 서버가 준 `phoneclick` 칸을 그대로 보여 줘요.

### 1-6. 시험 폰 **[정함]** (설계 3-3)
- 사람의 `test`(입구가 시험이라고 한 사람, 1약속)로 정해요. 시험인 사람은 `units.test = 1`만, 다른 사람은 `units.test = 0`만 봐요. `look`·`actions`·재고조사·모델 찾기·받을 이동 모두요.
- 시험 폰은 같은 번호가 여럿 살아 있을 수 있어요(1단계 색인이 시험 폰을 안 막아요). 그때는 가장 늦게 들어온 것(`unit_id`가 큰 것) 하나만 봐요.
- 시험인 사람이 한 일·만든 이동·확인할 것·재고조사에는 `test`가 붙어요.
- PC 현황·재고조사 결과의 숫자는 시험 폰을 빼요. PC의 이동·확인할 것 목록에는 `test` 표시와 함께 나와요.

### 1-7. 이동 상태와 폰 결과 **[정함]** (설계 6장)
- 폰 결과 `result`: `null`(아직) · `received` · `received_other` · `sold`(받고 판매) · `cancelled` · `returned` · `lost`.
- 이동 상태 `state`(저장하지 않고 계산): 모두 `null`이면 `open` · 일부만 `null`이면 `partial` · `null`이 없고 모두 `received`/`sold`면 `done` · 모두 `cancelled`면 `cancelled` · 그 밖(섞임)은 `done_diff`.

| 값 | 화면 글 |
|---|---|
| `open` | 이동중 |
| `partial` | 일부 받음 |
| `done` | 다 받음 |
| `cancelled` | 취소 |
| `done_diff` | 끝남(차이 있음) |

### 1-8. 확인할 것 `kind` **[정함]** (설계 10장)
| 값 | 저장 | 화면 글 |
|---|---|---|
| `take_over` | 저장 | 이관 |
| `receive_other` | 저장 | 수령 변경 |
| `revive` | 저장 | 철회 재입고 |
| `late_conflict` | 저장(일 번호마다 한 줄) | 늦게 와서 안 들어간 일 |
| `replay_failed` | 저장(일 번호마다 한 줄) | 되살린 뒤 안 들어간 일 |
| `customer_out_long` | 계산 | 고객분출 4일 넘음 |
| `move_late` | 계산 | 이동 24시간 넘음 |
| `place_changed` | 계산(사람·한국 날짜마다 한 줄) | 매장 바꿔서 처리 |

- 저장하는 줄만 `check_id`가 있고 [확인했어요]가 돼요. 계산하는 줄은 원인이 풀리면 저절로 사라져요.
- `late_conflict`·`replay_failed`는 그 `action_id`가 나중에 들어가면 서버가 저절로 확인해요(확인한 사람 '서버', 메모 "나중에 들어갔어요").

### 1-9. 기록 종류 `kind` (1약속 1-8에 더해요)
| 값 | 화면 글 | 앱에 가나 |
|---|---|---|
| `unit_sold` | 판매(개통) | 가요 |
| `unit_customer_out` | 고객분출 | 가요 |
| `unit_customer_back` | 되돌림 | 가요 |
| `unit_sent` | 보내기 | 가요 |
| `unit_received` | 받기 | 가요 |
| `unit_received_other` | 수령 변경 | 가요 |
| `send_cancelled` | 보내기 취소 | 가요 |
| `unit_taken_over` | 이관 | 가요 |
| `unit_place_fixed` | 위치 고치기 | 가요 |
| `unit_revived` | 철회 재입고 | 가요 |
| `unit_returned` | 반품 | 가요 |
| `unit_lost` | 분실 | 가요 |
| `out_cancelled` | 나감 취소 | 가요 |
| `unit_defect` | 불량 · 정상(`reason`에 "불량"/"정상") | 가요 |
| `check_done` | 확인했어요 | 안 가요 |
| `stocktake_done` | 재고조사 | 안 가요 |
| `stocktake_found` | 재고조사 나중에 찾음 | 안 가요 |

- 2단계의 폰 기록은 모두 `action_id`가 붙어요(`events.action_id`). 오는 중인 폰의 판매는 `unit_received`와 `unit_sold` 두 줄이에요.
- 기록의 `place_id`: 보내기·보내기 취소는 보낸 곳, 받기·수령 변경·이관·철회·위치 고치기는 새 위치, 판매·고객분출·되돌림·반품·분실·불량은 그 폰의 위치, 나감 취소는 돌아간 위치.
- `data`(PC만 보고 앱에는 안 가요): `{"from":place_id,"to":place_id,"move_id":"…","supplier_id":…,"prev_state":"…"}` 가운데 그 일에 맞는 것만.
- PC가 불량을 바꿀 때(`PATCH units`의 `defect`)도 `unit_edited`가 아니라 `unit_defect`를 남겨요(설계 7장). 다른 칸을 같이 바꾸면 그 칸들은 `unit_edited` 한 줄로 따로 남겨요.

### 1-10. 실패 코드 (1약속 1-10에 더해요)
| `code` | HTTP | 언제 | 더 주는 칸 |
|---|---|---|---|
| `action_blocked` | 409 | 일의 번호 가운데 지금 상태로 안 되는 것이 있어서 일 전체를 안 받음 | `units[]`, `late` |

- `units[]`의 한 줄은 `{brand, number, state, group, message, can[]}`이에요. `message` 예: "방금 다산에서 판매(개통)됐어요", "다산으로 가는 박스예요", "이 번호는 다른 곳에 살아 있어요".
- `late`는 그 일이 늦게 도착했는지예요(이 문서 0-3). 앱은 `late: true`이면 '고칠 것 있음'으로 바로 가지 않고 다시 보내요(이 문서 5-3).
- 1단계 코드를 그대로 쓰는 곳
  - `bad_request`(`field`): 모양·한도, 사유가 꼭 있는 일에 사유 없음(`field: "reason"`), 같은 번호 두 번, 없는 위치, `send`의 받을 곳이 보낸 곳과 같음, 번호들의 위치가 섞인 `send`(`field: "units"`).
  - `need_person` · `forbidden` · `unauthorized`: 1약속 2-1의 열쇠 규칙(이 문서 2-3).
  - `not_working` · `place_unmapped` · `attendance_down`: 1약속 2-5의 표와 같아요(일하는 곳 정하기).
  - `bad_state`: PC 한 대 버튼이 지금 상태로 안 됨. [반려]가 확인 전 판매 때문에 안 됨(설계 3-1. [빼기]는 확인 대기 폰에만 되니 같은 묶음의 다른 폰은 뺄 수 있어요)(글 "판매(개통)된 폰이 n대 있어요. [확인]하거나, 잘못 판 거면 관리자가 [나감 취소]한 뒤 반려해 주세요"). 확인 취소로 돌릴 폰이 없음(글 "모두 이미 판매·이동돼서 돌릴 폰이 없어요").
  - `number_alive`: 나감 취소에서 그 번호가 다른 곳에 살아 있음(`units[]`).
  - `not_found`: 그런 폰·이동·확인할 것·조사가 없음.

## 2. 앱 `/api/v1`에 더하는 것

### 2-1. 한눈에
| 주소 | 누가 | 멱등 | 설계 |
|---|---|---|---|
| `POST look` | 열쇠가 있으면(사람 없는 열쇠는 `can`이 비어요) | 읽기 | 4-2 |
| `POST actions` | 사람이 있는 열쇠. `batch` 범위 열쇠는 그 `action_id`만. 영수증 다시 보내기는 어떤 열쇠든 | 됨 | 4-3 |
| `GET moves/incoming` | 사람이 있는 열쇠 | 읽기 | 6 |
| `GET stock?q=` | 열쇠가 있으면 | 읽기 | 9 |
| `POST stocktakes` | 사람이 있는 열쇠 | 됨 | 8 |
| `POST stocktakes/found` | 사람이 있는 열쇠. `batch` 범위 열쇠는 그 `stocktake_id`만 | 됨 | 화면 U4 |

- 앱 응답에 절대 없는 칸 이름(1약속 2-1)은 새 주소에도 똑같아요. 시험(`t17`)이 새 주소마다 본보기를 불러 봐요.
- `GET lookup`의 폰 줄에 칸을 더해요: `to_place_name`(이동중일 때), `out_kind`·`out_date`(나감일 때), `confirmed`(`out`일 때만, 확인 전이면 `false`). 기록(`events`)에는 이 문서 1-9의 '가요' 종류가 더 나와요.
- `POST check`의 판정에 `out_before`가 나와요(2-6).

### 2-2. `look`
```jsonc
POST /api/v1/look
{"units":[{"brand":"samsung","number":"0000001"},{"brand":"apple","number":"TESTSN0001"}],
 "place_id":null}                       // 직원이 [매장이 달라요]로 고른 위치(없으면 근무 위치)
→ 200 {"place":{"place_id":3,"name":"창동"},     // 직원의 일하는 곳. 개통실·사람 없는 열쇠는 null
       "units":[
  {"brand":"samsung","number":"0000001","state":"stock","group":"stock_here","place":{"place_id":3,"name":"창동"},
   "to_place":null,"days":null,"out_kind":null,"out_date":null,"confirmed":true,"defect":false,"carrier":"SKT",
   "model":{"model_name":"SM-A175N_128G","pet_name":"갤럭시 A17","colour":"그레이","capacity":"128GB"},
   "phoneclick":null,"message":null,"can":["sell","customer_out","send","defect_on"]},
  {"brand":"apple","number":"TESTSN0001","state":"unknown","group":"unknown","place":null,"to_place":null,"days":null,
   "out_kind":null,"out_date":null,"confirmed":null,"defect":false,"carrier":null,"model":null,"phoneclick":null,
   "message":"입고 화면에서 찍어 주세요","can":[]}]}
```
- 한 번에 500대까지, 같은 번호가 두 번이면 400 `bad_request`예요.
- 번호마다 `days`는 이동중·고객분출일 때 그 상태가 된 날부터 센 날 수예요(한국 날짜로 오늘 = 0). `phoneclick`은 이동중일 때만 와요(1-5).
- 일하는 곳(직원)은 **저장된 출근 값**(`work::stored`)으로 정해요. 출퇴근 입구에 묻지 않아요(설계 4-2). 저장된 값이 없거나 짝 없는 매장이면 `place`는 `null`이고, 모든 줄을 '여기 아님'으로 묶어요(`stock_here` 대신 `elsewhere`). 앱은 "출근을 찍었는지 확인해 주세요"를 머리에 보여 줘요. 그 글이 떠 있을 때의 [다시 알아보기]는 `GET me`를 먼저 불러요(저장된 출근 값이 새로 돼요. 못 불러도 이어서 `look`해요) **[셋째 점검 FLOWALL-1]**.
- `place_id`를 보내면(직원) 그 위치를 '여기'로 봐요. 쓰지 않는 위치면 400 `bad_request`(`field: "place_id"`)예요.
- 사람 없는 열쇠는 모든 줄의 `can`이 비고 `place`는 `null`이에요(설계 5-4).
- 쓰기 멈춤 중에도 돼요(읽기). `not_active`일 때는 1약속처럼 503이에요.

### 2-3. `actions`
```jsonc
POST /api/v1/actions
{"action_id":"7d0c2a8e-5b1f-4c3d-9e6a-1f2b3c4d5e6f","kind":"send",
 "units":[{"brand":"samsung","number":"0000001"},{"brand":"samsung","number":"0000002"}],
 "to_place_id":5,"reason":null,"note":null,
 "place_id":null,"place_reason":null,      // 직원: [매장이 달라요]일 때만(place_reason 꼭). 개통실: 이 문서 1-2
 "done_at":1796360700000,"clock_offset_ms":-1200,"seen_place_id":3,
 "receipt":null}
→ 200 {"action_id":"7d0c2a8e-…","kind":"send","count":2,"place":{"place_id":3,"name":"창동"},"to_place":{"place_id":5,"name":"다산"},
       "move_id":"7d0c2a8e-…","phoneclick":"이동","done_by":"다산 김시험 · 창동","done_label":"다산 김시험","done_at":1796360698800,"flags":[],
       "units":[{"brand":"samsung","number":"0000001","state":"transit"},{"brand":"samsung","number":"0000002","state":"transit"}],
       "receipt":{"v":1,"action_id":"7d0c2a8e-…","kind":"send","name":"김시험","gen":"9c1f0a7b…","role":"staff","display":"다산 김시험 · 창동",
                  "done_at":1796360698800,"place_id":3,"to_place_id":5,"flags":[],"content_hash":"…(64자)","sig":"…(64자)"}}
→ 409 {"error":{"code":"action_blocked","message":"안 되는 폰이 1대 있어요. 빼고 다시 해 주세요.","late":false,
       "units":[{"brand":"samsung","number":"0000002","state":"out","group":"out_revivable","message":"방금 다산에서 판매(개통)됐어요","can":["revive"]}]}}
```
- `place`는 일하는 곳(개통실이 `place_id` 없이 보내면 `null`), `to_place`는 `send`의 받을 곳이에요. `move_id`·`phoneclick`은 `send`만 와요.

서버가 하는 순서(1약속 2-5와 같은 틀이에요)
1. 열쇠가 살아 있는지 봐요(401).
2. `action_id`가 이미 들어와 있으면 처음 결과를 200으로 줘요. 본문도 열쇠의 주인도 안 봐요.
3. `receipt`가 있고 서명과 내용 해시가 맞으면(이 문서 4장) 영수증의 사람·세대·역할·표시·시각·위치·받을 곳·표시 그대로, 출퇴근에 묻지 않고 7로 가요. `flags`에 `replayed`를 더해요. 맞지 않으면 새 일로 다뤄요.
4. 새 일: 사람 없는 열쇠면 403 `need_person`. `batch` 범위 열쇠는 `batch_id`가 이 `action_id`가 아니면 403 `forbidden`이고, 고친 `done_at`이 '열쇠를 준 때 + 2시간'을 넘으면 401 `unauthorized`예요(1약속 2-5의 공용 폰 규칙과 같아요).
5. 본문 모양을 봐요(400). 종류마다 사유가 꼭 있는 일(1-2)에 사유가 없으면 400 `bad_request`(`field: "reason"`)예요.
6. 시각과 일하는 곳을 정해요(1약속 2-5의 표를 그대로 써요. `registered_at` 대신 `done_at`).
   - 직원: 근무 위치. 출퇴근은 트랜잭션 밖에서 새로 물어요(`work::current`). [매장이 달라요]면 `place_id` + `place_reason`, 표시 `place_changed`.
   - 개통실: `take_over`·`revive`·`receive_other`는 `place_id`가 꼭 있어요(400). `sell`·`customer_out`·`customer_back`·`defect_*`·`cancel_send`는 `place_id`가 없으면 그 폰의 지금 위치에서 해요(있으면 모든 번호가 그 위치여야 해요). `send`는 모든 번호가 한 위치에 있어야 해요. `receive`는 받을 곳에서 받아요. `place_id`를 보냈는데 받을 곳과 다르면 `receive_other`로 보내야 해요(409 `action_blocked`).
7. 한 트랜잭션에서: `action_id`를 다시 봐요(그사이 들어왔으면 2의 답) → 위치 번호 → 번호마다 그 사람에게 보이는 폰을 찾아(1-6) 지금 상태로 그 일이 되는지 봐요(1-2) → 하나라도 안 되면 409 `action_blocked`(아래 '늦게 온 일') → 상태 바꾸기, 번호마다 기록(`action_id`), `units.last_action_id`·`state_at`, 일 줄과 영수증, 필요하면 이동·이동 폰·확인할 것 줄.
   - 영수증으로 다시 온 일(3)은 위치 번호를 덜 봐요(1약속 2-5와 같아요). 상태는 다시 봐요.
   - 다시 온 일이 끝내 안 되면 409 `action_blocked`를 주고, 그 몸을 `replay_failed` 확인할 것으로 남겨요(이 문서 1-8).
- **늦게 온 일**: 받은 때 − 고친 `done_at`이 30분을 넘는 새 일이 409 `action_blocked`면, 서버는 그 일의 몸(본문 그대로 + 정한 사람·위치)을 `late_conflict` 확인할 것으로 남기고 답에 `late: true`를 넣어요. 같은 `action_id`는 한 줄만 남겨요. 그 일이 나중에 들어가면 그 줄을 저절로 확인해요.
- 거절된 일은 일 줄을 남기지 않아요(같은 `action_id`로 고쳐서 다시 보낼 수 있어요).
- `units`의 `state`는 그 일 뒤의 상태예요.

### 2-4. `moves/incoming`
```jsonc
GET /api/v1/moves/incoming
→ {"place":{"place_id":5,"name":"다산"},
   "moves":[{"move_id":"7d0c2a8e-…","phoneclick":"이동","from":{"place_id":3,"name":"창동"},"to":{"place_id":5,"name":"다산"},
             "sent_at":1796360698800,"sent_by":"다산 김시험 · 창동","count":2,"left":2,"days":0,"state":"open",
             "units":[{"brand":"samsung","number":"0000001","result":null,"model":{…}}]}]}
```
- 직원: 저장된 근무 위치(`work::stored`)로 오는 이동 가운데 아직 남은 폰이 있는 것(`open`·`partial`), 오래된 것부터예요. 근무 위치를 모르면 `place: null`, `moves: []`예요. 이 답을 받으면 앱은 사람이 [받을 이동]을 연 때에만 `GET me`를 한 번 부르고 다시 물어요(60초마다 묻는 때에는 부르지 않아요) **[셋째 점검 FLOWALL-1]**.
- 개통실: 남은 폰이 있는 모든 이동이고 `place`는 `null`이에요.
- `units`에는 그 이동의 모든 폰과 결과가 와요(받은 것도). 시험 규칙은 1-6이에요.

### 2-5. `stock?q=` (모델 찾기)
```jsonc
GET /api/v1/stock?q=17 256
→ {"place":{"place_id":3,"name":"창동"},"more":false,
   "rows":[{"model":{"model_name":"UIP17-256","pet_name":"아이폰 17","colour":"블랙","capacity":"256GB"},
            "places":[{"place_id":3,"name":"창동","stock":3,"pending":1},{"place_id":5,"name":"다산","stock":1,"pending":0}],
            "customer_out":1,"transit":0}]}
```
- `q`를 빈칸으로 나눈 조각이 모두 모델명·펫네임·색상·용량 가운데 어딘가에 들어 있는 모델이에요(대소문자 무시). 살아 있는 폰이 한 대라도 있는 모델만 와요.
- `places`는 재고나 확인대기가 있는 위치만, 일하는 곳을 맨 앞에, 나머지는 위치 순서예요. `stock`은 그 위치 재고(불량 포함), `pending`은 그 위치 확인대기예요.
- 입고가는 없어요. 시험 규칙은 1-6이에요(사람 없는 열쇠는 진짜 폰).

### 2-6. `check`의 `out_before` (설계 11-4)
- 살아 있는 같은 번호가 없고, 그 사람에게 보이는 같은 번호의 `out` 폰이 있으면 판정은 `out_before`예요(`rejected_before`보다 먼저 봐요). 글은 "예전에 나감: 12/3 판매"처럼 마지막 나감의 종류와 날이에요.
- 막지 않아요. 등록도 사유 없이 돼요. `counts`에 `out_before` 칸이 더해져요(객체라서 0.1.0은 모르는 칸을 무시해요).
- PC 묶음 보기의 `marks.out_before`가 그 수예요(묶음의 폰 가운데 같은 번호의 `out` 폰이 있는 것. 저장하지 않고 세요).

### 2-7. `stocktakes`
```jsonc
POST /api/v1/stocktakes
{"stocktake_id":"2a7f…","place_id":3,"supplier_id":null,"started_at":1796360000000,
 "units":[{"brand":"samsung","number":"0000001"}, …]}
→ 200 {"stocktake_id":"2a7f…","place":{"place_id":3,"name":"창동"},"supplier":null,"done_at":1796360700000,
       "counts":{"expected":190,"seen":183,"missing":7,"extra":2,"pending_seen":4,"pending_missing":1,"customer_out":2,"incoming":1,"changed":1},
       "missing":[{"brand":"samsung","number":"0000009","model":{…},"defect":false,"in_date":"2026-12-01","changed":false}],
       "extra":[{"brand":"apple","number":"TESTSN0002","state":"stock","group":"elsewhere","place":{"place_id":5,"name":"다산"},"to_place":null,
                 "out_kind":null,"out_date":null,"message":null,"can":["take_over"]}],
       "pending":[{"brand":"samsung","number":"0000010","seen":true,"model":{…}}],
       "customer_out":[{"brand":"samsung","number":"0000011","seen":false,"days":2,"model":{…}}],
       "incoming":[{"brand":"samsung","number":"0000012","seen":true,"from":{…},"model":{…},"can":["receive","sell"]}]}
```
- `place_id`는 꼭 있어요(쓰는 위치면 누구든). `supplier_id`가 있으면 '기록'(재고·확인대기)을 그 거래처로 들어온 것만 세요. 남는 것은 거래처와 상관없어요.
- 기록 `expected` = 그 위치의 재고(정상·불량) 수. `missing` = 그중 안 찍힌 것. `extra` = 찍혔는데 그 위치의 재고·확인대기가 아닌 것(줄은 `look`의 줄과 같은 칸). `pending_seen`·`pending_missing` = 그 위치 확인대기의 찍힘·안 찍힘. `customer_out` = 그 위치 고객분출(찍혔든 안 찍혔든). `incoming` = 그 위치로 오는 이동중.
- `changed`: 그 폰의 `state_at`이 `started_at`보다 늦으면 참이에요(조사 중에 바뀜).
- 같은 번호가 두 번이면 한 번으로 세요(400이 아니에요. 여러 번 이어 찍기 때문이에요).
- `units[i].read`(없어도 돼요): `manual`·`corrected`면 박스를 찍지 않고 손으로 넣거나 고친 번호예요. 찍힘으로 세는 것은 같고, `counts.manual`(그 수)과 결과의 `manual:[{brand, number}]`에 남아요. 같은 번호가 `read` 없는 줄로도 왔으면 찍힌 것으로 봐요. 다른 값은 그냥 지나가요. `read`를 안 보내는 예전 앱은 `counts.manual`이 0이에요(예전에 저장한 결과에는 이 두 칸이 없어요). 새 앱(0.7.4부터)은 찍은 번호에도 `read: "scan"`을 보내요. `counts.manual_known`은 모든 줄에 `read` 글이 있으면 참, 한 줄이라도 없으면 거짓(예전 앱이라 손입력 여부를 몰라요)이에요. PC는 거짓이면 '손입력 여부 모름(예전 앱)'을 보여요(점검 MFLOWSTOCK-4).
- 결과는 저장하고 기록 `stocktake_done`(폰 없음)을 남겨요. 재고를 바꾸지 않아요.
- 쓰기예요(쓰기 멈춤 중엔 503).

### 2-8. `stocktakes/found` (화면 U4: 재고조사 나중에 찾음)
```jsonc
POST /api/v1/stocktakes/found
{"stocktake_id":"2a7f…","numbers":[{"brand":"samsung","number":"0000009"}, …]}
→ 200 {"stocktake_id":"2a7f…","found":[{"brand":"samsung","number":"0000009"}],"already":0,
       "not_missing":[{"brand":"samsung","number":"0000099"}]}
```
- 끝낸 조사의 없는 것(`missing`) 중 나중에 찾은 번호를 알려요. `numbers`는 1~500개, 같은 번호는 한 번으로 세요. 틀리면 400 `numbers`(또는 `stocktake_id`).
- `found` = 이번에 새로 찾은 것, `already` = 전에 이미 알린 수, `not_missing` = 그 조사의 없는 것이 아닌 번호(아무것도 안 해요).
- 없는 조사면 404 `not_found`. 열쇠는 2-7과 같아요(사람 없는 열쇠 403 `need_person`, 다른 조사 번호의 일 열쇠 403 `forbidden`).
- 조사 줄(2-7의 결과)은 고치지 않아요. 새로 찾은 것이 있을 때만 기록 `stocktake_found`(폰 없음, `data = {stocktake_id, numbers}`)를 하나 남겨요. 같은 본문을 다시 보내도 결과가 같아요(서명 영수증은 없어요).
- PC 조사 보기(`GET /pc/api/stocktakes/{id}`)의 `missing` 줄에 `found: {at, by, manual}`(처음 찾은 때·사람 표시 이름·손으로 넣은 번호인지)가 붙어요. 안 찾은 줄에는 칸이 없어요.
- PC 조사 목록(`GET /pc/api/stocktakes`)의 줄마다 `found`(그 조사에서 나중에 찾았다고 알린 서로 다른 번호 수, 없으면 0)가 있어요. 화면은 결과 칸에 '없는 것 2(찾음 1)'로 보여요. 저장된 수(`counts`)는 그대로예요 **[셋째 점검 FLOWALL-5]**.
- `numbers[i].read`(없어도 돼요)가 `manual`·`corrected`면 기록 `stocktake_found`의 그 번호에 `read: "manual"`을 남기고, PC 조사 보기의 `found.manual`이 참이에요(처음 알린 것이 남아요). 앱에 주는 답의 `found`는 그대로 `{brand, number}`예요.
- 쓰기예요(쓰기 멈춤 중엔 503).

## 3. PC `/pc/api`에 더하는 것

### 3-1. 한눈에 (모두 `office`·`admin`, `cancel-out`만 `admin`)
| 주소 | 하는 일 | 설계 |
|---|---|---|
| `GET stock?supplier_id=&q=` | 모델별 현황(3-2) | 9 |
| `GET stock/units?model_id=&place_id=&column=&supplier_id=` | 칸의 번호 목록 → `{units[]}`(1약속 2-9의 폰 모양) | 9 |
| `GET moves?state=` | 이동 목록 `open`(남은 폰 있음, 기본) · `done`(최근 14일에 끝난 것) | 6 |
| `GET moves/{move_id}` | 이동 보기: 이동 + `units[{unit_id, brand, number, model, result, result_at}]` | 6 |
| `GET checks?done=` | 확인할 것 `done=0`(기본, 계산하는 줄 포함) · `done=1`(최근 14일에 확인한 것) | 10 |
| `POST checks/{check_id}/done` | [확인했어요] `{note}` → 그 줄 | 10 |
| `POST units/{unit_id}/return` | [반품] `{supplier_id, reason}`(`supplier_id` 없으면 그 폰의 입고 거래처) | 7 |
| `POST units/{unit_id}/lost` | [분실] `{reason}` | 7 |
| `POST units/{unit_id}/cancel-send` | [보내기 취소] `{reason}` | 6 |
| `POST units/{unit_id}/cancel-out` | [나감 취소] `{reason}` (관리자) | 7 |
| `POST units/{unit_id}/place` | [위치 고치기] `{place_id, reason}` | 7 |
| `GET stocktakes` | 조사 목록(최근 30일. 이번 달 한국 날짜 1일부터의 조사는 30일이 넘어도 늘 넣어요. 화면의 '이번 달 조사 안 한 매장'이 이 목록으로 세요 **[점검 STOCK-3]**) + 줄마다 나중에 찾은 수 `found`(2-8) + `ever`(시험 조사 말고 언제든 한 번이라도 조사했는지. 목록이 비어도 이것이 참이면 [오늘]의 재고조사 카드가 남아요 **[설치 전 최종 점검 LONGRUN-3]**) | 8 |
| `GET stocktakes/{stocktake_id}` | 조사 보기(2-7의 답과 같은 모양 + 사람·때, 없는 것 줄에 2-8의 `found`) | 8 |

- 한 대 버튼의 답은 그 폰의 PC 모양(1약속 2-9의 한 대 줄)이에요. 버튼마다 `actions` 줄(출처 `pc`, 서버가 정한 `action_id`)과 기록을 남겨요.
- 1단계 주소는 그대로 두고 칸만 더해요. PC 주소 수(`t32`)는 49에서 62가 돼요.

### 3-2. `stock`
```jsonc
GET /pc/api/stock?supplier_id=&q=
→ {"places":[{"place_id":1,"name":"본점"},{"place_id":3,"name":"창동"},{"place_id":5,"name":"다산"}],
   "rows":[{"model_id":12,"model_name":"UIP17-256","pet_name":"아이폰 17","colour":"블랙","capacity":"256GB",
            "total":9,"defect":1,"by_place":{"1":{"stock":2,"pending":0},"3":{"stock":3,"pending":1},"5":{"stock":1,"pending":0}},
            "customer_out":1,"transit":1},
           {"model_id":null,"model_name":null,"pet_name":null,"colour":null,"capacity":null,"total":2, … }],   // 모델 없음
   "totals":{"total":11,"defect":1,"by_place":{…},"customer_out":1,"transit":1}}
```
- 칸 뜻은 설계 9장이에요. `total` = 확인대기 + 재고 + 고객분출 + 이동중, `defect` = 그중 불량 표시.
- `by_place`의 `stock`은 그 위치 재고(불량 포함), `pending`은 그 위치 확인대기예요. 고객분출·이동중은 위치 칸에 넣지 않아요.
- 줄 순서: 모델명, 색상. 모델 없음 줄은 맨 끝. 살아 있는 폰이 없는 모델은 안 나와요. 시험 폰은 빼요.
- `stock/units`의 `column`: `total` · `defect` · `stock` · `pending` · `customer_out` · `transit`. `stock`·`pending`은 `place_id`가 꼭 있어요. `model_id=none`이면 모델 없음이에요.

### 3-3. 이동 · 확인할 것의 줄
```jsonc
// GET moves의 한 줄
{"move_id":"7d0c…","phoneclick":"이동","from":{…},"to":{…},"sent_at":…,"sent_by":"다산 김시험 · 창동","note":null,
 "count":2,"received":1,"cancelled":0,"lost":0,"left":1,"state":"partial","late":true,"test":false}
// GET checks의 한 줄
{"check_id":31,"kind":"take_over","at":…,"actor":"다산 김시험 · 창동","place_name":"창동","reason":"다산 박스가 우리 매장에 옴",
 "action_id":"…","units":[{"unit_id":77,"brand":"samsung","number":"0000001","from_place_name":"다산"}],
 "body":null,"done_at":null,"done_by":null,"note":null,"test":false}
// 계산하는 줄: check_id가 null이고 kind가 customer_out_long · move_late · place_changed
```
- `late` = 보낸 지 24시간이 넘었고 남은 폰이 있음. `body`는 `late_conflict`·`replay_failed`의 몸(JSON)이에요.
- `GET checks`의 답은 `{open_count, checks[]}`예요. 탭 제목의 '확인할 것 n'이 `open_count`(계산하는 줄 포함, 시험 빼고)예요.

### 3-4. 1단계 PC 주소의 바뀜
- `GET batches`·`GET batches/{id}`: 묶음 `marks`에 `out_before`·`sold_unconfirmed`. 폰 줄에 `out_kind`·`confirmed`·`to_place_name`.
- `POST batches/{id}/confirm`: `pending` 폰과 '확인 전으로 나간' 폰을 함께 봐요. 막힘(`model_missing`·`carrier_unknown`)도 둘 다에서 봐요. 답의 `stock_count` 옆에 `sold_count`(확인 표시만 붙은 나간 폰 수)를 더해요.
- `POST batches/{id}/reject`: 확인 전 판매가 있으면 409 `bad_state`(1-10). `POST units/{id}/remove`는 확인 대기 폰만 빼서 그대로예요(2A 최종 검토).
- `POST batches/{id}/undo-confirm`: `stock`이고 `last_action_id`가 빈 폰만 돌려요. 답에 `kept`(그대로 둔 수)를 더해요. 돌릴 폰이 없으면 409 `bad_state`.
- `GET cost-wait` · `POST cost-wait/apply|paste` · `fill-cost` · 원가 대기 표시: '원가 없음 + 반려 아님'(설계 7장).
- `PATCH units/{id}`: `carrier`·`note`·`cost`·`payment`는 반려가 아니면 돼요. `defect`는 살아 있는 상태만이고 기록은 `unit_defect`예요.
- `POST lookup`(PC 번호 찾기): 폰 줄에 위 칸을 더하고 기록에 새 종류가 나와요.

## 4. 일 영수증 (1약속 4-4·4-5와 같은 틀) **[정함]**
- `content_hash` = SHA-256(JCS(아래 객체)) 소문자 16진수 64자.
- 일의 칸(정확히 이것만): `action_id, kind, units, to_place_id, reason, note, place_id, place_reason, done_at, clock_offset_ms, seen_place_id`. `units`는 `{brand, number}`만 (`brand`, `number`) 순으로 놓아요. 없는 값은 `null`, 값은 받은 그대로예요.
- `sig` = HMAC-SHA256(영수증 열쇠, `"gp-action-v1\n"` + JCS(`{action_id, kind, name, gen, role, display, done_at, place_id, to_place_id, flags, content_hash}`)). 영수증 열쇠는 1단계와 같은 `settings`의 열쇠예요. 머리 글자가 달라서 묶음 영수증이 일 영수증으로 통하지 않고, 그 반대도 안 돼요.
- `flags`는 코드 순으로 놓은 배열이고 `replayed`는 넣지 않아요(다시 들어올 때 붙는 표시라서요).
- 영수증의 `v`는 1이에요. 칸을 더하면 `v`를 올리고 옛 `v`도 계속 확인해요.

## 5. 앱 0.2.0이 지키는 것 (설계 5장)

### 5-1. 보내기 대기의 한 줄
- 한 줄 = 입고 묶음 하나 또는 일 하나예요. 줄마다 종류(`batch`·`action`), 보낼 주소, 본문, 만든 때, 상태(보내는 중·고칠 것 있음·받음·넘김), 마지막 답의 `code`·`message`·`late`를 남겨요.
- 1단계 입고 줄은 지금과 똑같이 동작해요(1약속 0-3의 나누기). 일 줄도 같은 나누기를 쓰고, '받음'은 200이고 `action_id`가 보낸 것과 같고 `receipt.sig`가 있을 때예요.
- 서버에 못 닿을 때 앱이 새로 만들 수 있는 일은 `sell`뿐이에요(설계 2장). 연결됐을 때 누른 일도 모두 이 대기를 거쳐요.

### 5-2. 같은 폰을 건드리는 일은 차례대로
- 일 줄은 만든 순서로 보내요. 앞의 일 줄이 '받음'이 아니면(보내는 중·다시 시도 중·고칠 것 있음) **같은 번호가 하나라도 겹치는 뒤의 일 줄은 보내지 않고 기다려요**. 겹치지 않는 줄은 그대로 보내요.
- 입고 줄은 1단계처럼 고칠 것 있는 줄을 건너뛰고 다음 줄을 보내요.

### 5-3. 늦게 와서 거절된 일
- 409 `action_blocked`에 `late: true`면 '고칠 것 있음'으로 바로 가지 않고, 만든 때부터 2시간(`LATE_RETRY_MS`)까지 5분 → 10분 → 20분 → 20분… 간격으로 다시 보내요. 2시간이 지나면 '고칠 것 있음'이에요.
- '고칠 것 있음'의 [버리기]는 두 번 묻고, 판매(개통)면 "개통실에도 이 기록이 남아 있어요"를 보여 줘요.
- `late: false`인 `action_blocked`는 바로 '고칠 것 있음'이에요([안 되는 번호 빼고 다시 보내기]는 같은 `action_id`로 보내요. 거절된 일은 서버에 남지 않으니까요).

### 5-4. 공용 폰의 일 열쇠
- 로그인(1약속 2-2)의 `batch_id` 칸에 **새 `action_id`**를 넣어 `batch` 범위 열쇠를 받아요. 그 열쇠로 그 줄만 `look`을 다시 불러 `can`을 받고, 고른 일을 같은 `action_id`로 보내요.
- 그 열쇠는 그 일 하나에만 써요(2시간 규칙, 이 문서 2-3의 4). 열쇠 목록은 1단계처럼 `batch_id`(여기서는 `action_id`) → 열쇠로 들고 있어요.
- 재고조사도 같아요: 로그인의 `batch_id`에 **조사 번호**(`stocktake_id`)를 넣어 받은 열쇠로 그 조사만 보내요. 다른 조사 번호면 403 `forbidden`이에요(2A 최종 검토).

### 5-5. 되살린 뒤 다시 보내기
- 처음 보는 판 번호(1약속 2-5)를 보면 남아 있는 입고 영수증과 일 영수증 모두로 '다시 보낼 일'을 만들어요.
- 보내는 순서: **입고 묶음을 모두 먼저**(등록 시각 순), 그다음 **일을 [처리] 시각 순**으로 보내요(설계 5-5).
- 일의 다시 보내기가 409 `action_blocked`면 2시간 동안 위 간격으로 다시 보내요. 끝내 안 되면 그 줄을 '넘김'으로 끝내요. 직원에게 '고칠 것 있음'을 띄우지 않아요(서버에 `replay_failed`가 있어요). '넘김'은 보내기 대기 화면에 회색 한 줄 "개통실로 넘겼어요"로만 보여요.
- 입고 묶음의 다시 보내기는 1단계 규칙 그대로예요.

### 5-6. 일 영수증 두는 기간
- 1단계와 같이 200을 받은 때부터 14일이에요. 로그아웃 안내의 '판매·이동 n건'은 아직 '받음'이 아닌 일 줄의 수예요.

## 6. 여기서 정하지 않는 것
- 앱 화면의 정확한 글과 배치(설계 4-1의 그림이 기준이에요). 계획 2C에서 정해요.
- PC 화면의 배치(설계 10장). 계획 2B에서 정해요.
- 3단계(엑셀대량입고·처음 재고 가져오기·종합재고·장부 대조·텔레그램)의 모양.
