# 굳폰 판매 ① 약속 문서: 주고받는 모양

2026-12-16 · 판매 ① 설계([`2026-12-16-sales1-consult-design.md`](2026-12-16-sales1-consult-design.md), 아래 '설계')가 "정확한 주소·모양은 약속 문서"라고 맡긴 것을 정해요.
1단계 약속 문서([`2026-12-04-inventory-stage1-contracts.md`](2026-12-04-inventory-stage1-contracts.md), 아래 '1약속')의 0장 규칙(값 쓰는 법, 머리글, 실패 모양, 버전, 크기 한도)과 2단계 약속 문서의 더한 규칙은 그대로 써요. 여기 적은 것만 더하거나 바꿔요.
'설계 5-3'은 설계의 절, '이 문서 2-3'은 이 문서의 절이에요. 둘이 다르면 설계가 맞아요.
'사본'은 설계 5-3의 사본 코드(사장님 드라이브의 비공개 묶음)예요. 함수 이름은 사본 화면 파일(Index.html)의 이름이고, 끝에 `_`가 붙은 것은 사본 서버 파일의 이름이에요.
표시: **[정함]** 이 문서에서 정한 것.

## 0. 규칙에 더하는 것

### 0-1. 값
| 무엇 | 규칙 |
|---|---|
| 통신사 `car` | `SKT` · `KT` · `LGUPLUS` (사본 `CARS`). 화면 이름은 SK · KT · LG |
| 유선 통신사 `wcar` | `SKB` · `KT` · `LGUPLUS` · `ETC`(기타, 손으로 적음) (사본 `WCAR`) |
| 받기 번호 `run` | 서버 안 정수(차례로 매겨요). 받기를 시작할 때 정해요 |
| 자료 판 `id` | 성공한 받기의 `run`이에요. 자료 묶음마다 하나 **[정함]** |
| 자료 기준 글 `v` · `cv` | KST `YYYY-MM-DD HH:mm`(사본 `D.v`와 같은 꼴). 화면 표시용이고, 같은지 볼 때는 `id`를 써요 **[정함]** |
| 관리 값 판 `rev` | 서버 안 정수. 관리 값을 하나 고칠 때마다 1 올라요 |
| 그림 번호 `img` | 그림 주소(서버가 받은 그대로의 글)의 SHA-256 소문자 16진 64자 **[정함]** |
| 금액 | 원 단위 정수(사본과 같아요). 제로노트의 "451,000" 꼴 글은 서버가 숫자로 바꿔요 |

### 0-2. 크기 한도 (1약속 0-5에 더해요) **[정함]**
| 무엇 | 한도 | 넘으면 |
|---|---|---|
| 제로노트 답 하나 | 8MB(`SALES_REPLY_MAX`) | 그 부름 실패 |
| 자료 묶음(압축 전 JSON) | 6MB(`SALES_SNAP_MAX`) | 그 받기 실패(`snap_too_big`) |
| 그림 하나 | 2MB(`SALES_IMG_MAX`), JPEG·PNG·GIF·WEBP(앞 바이트로 확인) | 그 그림을 저장하지 않음 → 404 |
| 관리 값 하나(`PUT`) | 1MB(`JSON_MAX`, 1약속과 같아요) | 413 `too_large` |
| 달라진 것 한 받기 | 500줄(`SALES_CHANGES_MAX`) + '외 n건' 한 줄 | 잘라요 |
| 새 단말 색상 받기 | 한 받기에 200대(`SALES_COLORS_PER_RUN`), 남은 건 다음 받기 | — |
| 상세 기억 | 6시간(`SALES_DETAIL_TTL_MS`), 2,000개(`SALES_DETAIL_MAX`, 넘으면 오래된 것부터 버림) | — |

### 0-3. 시각 숫자 (`limits.rs`에 상수로 둬요) **[정함]**
- 매일 받기: KST **09:15**(`SALES_AT_KST_MIN` = 555) 이후, 그날 성공한 받기가 없으면 시작해요.
- 실패한 날 다시 하기: 마지막 시작에서 **60분**(`SALES_RETRY_GAP_MS`) 뒤, KST **21:00**(`SALES_LAST_KST_MIN` = 1260) 전까지만이에요. [지금 받기]는 이 시간과 상관없어요.
- 부름 하나: 기한 **20초**(`SALES_CALL_TIMEOUT_MS`), 동시에 **4개**(`SALES_AT_ONCE`), 실패하면 **3번** 더(`SALES_RETRIES`, 쉬는 시간 1초 → 2초 → 4초).
- 다시 해도 안 된 부름이 **연달아 5개**(`SALES_STOP_AFTER`)면 그 받기를 멈춰요(결과 '실패', 설계 5-1).
- 단말 출시일 기준: **2024-06-01**(`SALES_SINCE`, 사본과 같아요).

### 0-4. 두 번 보내도 되는 것 (1약속 0-6에 더해요)
- `PUT sales/admin/{key}`는 값을 통째로 바꿔요. 같은 값을 두 번 보내면 두 번째는 바뀐 게 없어 `rev`도 기록도 그대로예요 **[정함]**.
- `POST sales/fetch`: 받는 중이면 새로 시작하지 않고 지금 받기의 `run`을 줘요(설계 5-1 '겹쳐 돌지 않게').

### 0-5. 제로노트 주소 **[정함]**
- 설계 3장은 '서버 설정 파일'에 두라고 했지만 우리 서버에는 설정 파일이 없어요(설정은 시작 인자와 DB예요). 그래서 **관리자가 PC [자료] 탭에 사이트 주소를 적고, 서버 DB에만 저장**해요(`sales_source` 표, 이 문서 3-6). 저장소·기록·로그·화면 답 어디에도 주소 글이 나가지 않아요(관리자의 `GET sales/source`만 빼고).
- 주소가 비어 있으면 받기는 '안 함'이에요(tick이 부르지 않고, [지금 받기]는 409 `sales_off`).
- 부르는 주소 = 적은 주소 + `/api/data/<부르는 이름>.php?…`(설계 5-0의 이름). 묻는 값은 사본과 같아요(`telecom_id`, `device_idx`, `plan_idx`, `card_type`, `card_idx`, `broadband_id`, `product_type`, `proc_type=PRODUCT_CONTENTS`, `product_key`).
- 바깥 HTTP는 `https`만, 넘겨주기(redirect) 없음, 쿠키 없음, `User-Agent: goodphone-inventory/<판>`이에요.

## 1. 낱말 표

### 1-1. 자료 묶음 `snap` (사본 `refreshData_`의 꼴 + 더한 칸) **[정함]**
```jsonc
{
  "id": 41,                          // 자료 판(0-1)
  "v": "2026-12-16 09:15",           // 이 묶음을 만든 시각
  "cv": { "SKT": "2026-12-16 09:15", "KT": "2026-12-16 09:15", "LGUPLUS": "2026-12-15 09:15" },
  "notes": ["LG 단말 공시를 못 받아 12월 15일 09:15 자료를 써요"],   // 어제 것을 쓴 부분(사람이 읽는 글)
  "car": {
    "SKT": {
      "plans": [[2901, "5GX 프라임(T 우주)", 89000, "무제한", "집/이동전화 무제한", "S"]],
      //        [요금제 번호, 이름, 월요금, 데이터 글, 음성 글, 가입 구분 S|Y|N]  월요금 > 0, (월요금, 이름) 차례
      "devs":  [["SM-S931N", "갤럭시 S25 256GB", "2025-02-07", 1155000, "삼성", 0, "PHONE"]],
      //        [단말 코드, 펫네임, 출시일, 출고가, 제조사, vecs 자리, 구분]
      "vecs":  [[null, 5000, [5000, 4000, 3000]]],
      //        요금제 자리마다: null(공시 없음) | n(셋이 같음) | [번호이동, 기변, 신규]. 원 ÷ 100 (사본과 같아요)
      "sups":  [["T 우주패스 올리브영&스타벅스&이마트24", 9900, "부가"]],   // [이름, 월요금, 종류]
      "ins":   [["T 올케어플러스6 파손 i15", 9900, "아이폰 15", "파손 시 …"]],  // [이름, 월요금, 가입 대상 글, 보상 글]
      "usim":  [["일반 유심", 7700]],                                     // [종류, 금액]
      "cards": { "pre": [/* 카드 줄 */], "post": [/* 카드 줄 */] }
    },
    "KT": { }, "LGUPLUS": { }
  },
  "wired": {
    "SKB": { "INTERNET": [["key1", "기가인터넷 1G", 38500, 36000, 1000]], "WIFI": [], "TV": [], "SETTOP": [], "PHONE": [] }
    //        [상품 키, 이름, 월요금, 설치비, 속도(M, 없으면 0)]
  },
  "colors": { "SKT|SM-S931N": [["아이시 블루", "<img>"], ["실버 섀도우", null]] }
  //        새 단말 색상(이 문서 1-3). 그림이 없으면 null
}
```
- 카드 줄은 사본과 같은 19칸이에요: `[번호, 이름, 월 할인, 이자율 글, 혜택 글(1,500자까지), 실적 구간 자리, 프로모션 요약 자리, 프로모션 글(1,500자까지), 국내 연회비, 해외 연회비, 카드 그림, 발급 전화, 발급 방법, 상세 글(1,000자까지), 온라인 신청 주소, 발급 QR, 이벤트 QR, 최소 결제 금액, 결제 구분]`. 글은 서버가 사본 `cardTxt_`처럼 HTML을 글자로 바꾼 것이에요.
  - **다른 점 둘**: [5]는 사본의 '실적 구간'(계산한 값) 대신 **`[혜택 글 전체, 프로모션 글 전체]`**(자르지 않은 원문 둘)이고, [6]은 사본의 '프로모션 요약' 대신 **프로모션 이름 원문**이에요. 구간과 요약은 계산 파일이 사본 `cardTiers_`·`cardPm_`로 만들어 [5]·[6]을 바꿔 끼워요(이 문서 5-2 `prepare`). 규칙을 한 곳(계산 파일)에만 두려고요.
  - [10]·[15]·[16] 그림 칸은 주소 대신 **그림 번호**(`img`)예요. 없으면 `""`.
- 목록 하나가 0개로 와서 어제 것을 쓴 경우에도 모양은 같아요. 어떤 통신사·목록이 어제 것인지는 `cv`·`notes`로만 알려요.
- 자료 묶음에는 **고객 정보가 없어요**. 모두 상품 정보예요.

### 1-2. 관리 값 `admin` (사본 `boot_`의 꼴) **[정함]**
`GET sales/admin`의 `values`예요. 키마다 하나의 JSON 값이고, 없는 키는 빈 값(`{}` 또는 `[]`)으로 줘요.

| 키 | 모양 | 사본에서 |
|---|---|---|
| `set` | `{ "<이름>": { "SKT": "글", "KT": "글", "LGUPLUS": "글" } }`. 이름은 `주요요금제 5G`·`주요요금제 LTE`·`주요요금제 키즈`·`주요요금제 워치`·`주요요금제 태블릿`·`추가지원금 모바일`·`추가지원금 세컨`·`보험 기본` | `SET` (`setv`, 기본값 `SET_DEF`) |
| `note` | 같은 꼴. 이름은 `요금제 유지일`·`부가 해지 가능일`·`인터넷TV 유지일` (숫자 글, 날 수) | `NOTE` (`nv`) |
| `hide` | `{ "단말": ["SK|<단말 코드>"], "요금제": ["SK|<요금제 이름>"], "카드": ["SK|제휴카드|<카드 이름>"], "유선": ["SKT|<상품 키>"], "보험": ["SK|<보험 이름>"] }`. 앞 글자는 `단말`·`요금제`·`카드`·`보험`이 SK·KT·LG, `유선`이 사본 `WCAR` 이름(SKT·KT·LG U+) | `HID` |
| `adds` | `[[SK|KT|LG, "부가1"|"부가2"|"부가3", 이름, 월요금, 기본(true/false), 보이기(true/false)]]` | `ADDSET` |
| `insfix` | `{ "SK|<보험 이름>": [계열, 보장, 기종, 출고가 아래, 출고가 위] }`. 빈 글은 '자동 값 그대로' | 보험 탭의 사람이 고친 값 |
| `combos` | `[[SK|KT|LG, 결합명, 조건, 100M, 200M, 500M, 1G, 10G, 기타 할인, 비고, 확인일, 사용(true/false)]]`. 속도 칸은 숫자 · `"30%"` 꼴 글 · `null` | `COMBOS`(+확인일·사용) |
| `cardx` | `{ "SK|제휴카드|<카드 이름>": ["<온라인 신청 주소>"] }`. ①은 주소만(QR 그림 바꾸기는 나중) | `CARDX` |
| `xdev` | `[[SK|KT|LG, 5G|LTE|키즈|워치|태블릿, 제조사, 펫네임, 모델명, 출고가, 출시일]]` | `XDEV` |
| `xsup` | `[[SK|KT|LG, 단말(모델명 또는 펫네임), 요금제 칸, 번호이동, 기변 또는 null, 신규 또는 null, 정확한 이름(true/false)]]` | `XSUP` |

- 처음 값은 사본 시트의 탭(설정·결합·부가 등, 상품 정보만)에서 옮겨 서버 DB 바꿈(v3)에 넣어요(계획 3B).
- 계산 파일은 `adds`를 사본 `syncTabs_`가 한 일과 같게 읽어요: 자료에 있는 부가는 **월요금을 자료 값으로**, 관리 값에 없는 새 부가는 사본 `A_KEY` 규칙의 칸에 '기본 아님'으로 붙여요. `보이기`가 false인 줄은 빼요(사본 `getAdds_`).
- 보험 줄은 계산 파일이 자료(`ins`) + `insfix` + `hide.보험`으로 만들어요(사본 `insFam_`·`insCov_`·`insKind_`·`insPrice_`, 이 문서 5-1).

### 1-3. 상세 `detail` **[정함]**
`GET sales/detail?kind=…`의 답이에요. 서버가 쓸 때 받아 6시간 기억해요(0-2). 받기에 실패하면 기억하지 않고 503 `sales_detail_down`이에요.

| `kind` | 묻는 값 | 답 (사본 함수) |
|---|---|---|
| `plan` | `id`(요금제 번호) | `{ "voice", "sms", "data", "video", "txt" }`, `txt`는 3,000자까지 (사본 `getPlanInfo`) |
| `device` | `car`, `code`(단말 코드) | `{ "name", "maker", "net", "spec": [["CPU","…"]], "colors": [["이름","<img>"]] }` (사본 `getDevCard`, 사진 주소 대신 그림 번호) |
| `wired` | `wcar`, `key`(상품 키) | `{ "txt", "ch" }`, `txt`는 1,500자까지 (사본 `getWiredInfo`) |

- 제로노트에 그 상품이 없으면(빈 답) `null`을 주고 1시간 기억해요(사본과 같아요).
- 상세 글의 HTML은 서버가 사본과 같은 규칙으로 글자로 바꿔요(`<br>` → 줄바꿈, 다른 태그 지움, `&nbsp;`·`&lt;`·`&gt;`·`&amp;`). 화면은 늘 글자로만 그려요.

### 1-4. 새 단말 색상 **[정함]**
- 받기마다 자료의 단말 중 **색상을 아직 받지 않은 단말**만 `get_device_info`를 불러요(0-2의 200대). 받은 색상은 서버 DB(`sales_devinfo`)에 남겨 다시 받지 않아요(설계 5-1).
- 자료 묶음의 `colors`는 이 표에서 만들어요. 키는 `<car>|<단말 코드>`예요.

### 1-5. 그림 `img` **[정함]**
- 서버는 자료·상세를 만들 때 그림 주소를 `sales_images` 표에 **등록만** 해요(번호 = 주소의 SHA-256). 실제로 받는 건 화면이 처음 달라고 할 때예요. 받은 그림은 `<data>/sales/img/<번호 앞 2자>/<번호>`에 두고 지우지 않아요.
- 등록된 번호만 받아요(화면이 아무 주소나 받게 할 수 없어요). `https`·기본 포트·사용자 정보 없는 주소만 등록해요.
- 제로노트가 `/`로 시작하는 경로만 주면(단말 사진·카드 QR) 사이트 주소(0-5)를 앞에 붙인 뒤 번호를 매겨요(사본 `org + 경로`와 같아요).
- 받은 바이트의 앞부분으로 종류를 정하고(JPEG·PNG·GIF·WEBP) 그 `Content-Type`으로 줘요. 다른 종류·2MB 넘음·받기 실패는 404 `not_found`이고, 실패는 기억하지 않아요(다음에 다시 받아요).
- 답 머리글: `Cache-Control: private, max-age=86400`(그림은 번호가 같으면 내용도 같아서요), `X-Content-Type-Options: nosniff`.

### 1-6. 받기 기록 `run` **[정함]**
```jsonc
{ "run": 41, "by": "auto" /* auto | 사람 이름 */, "started_at": 1765844100000, "ended_at": 1765844400000,
  "result": "ok" /* running | ok | partial | failed */,
  "id": 41 /* 이 받기로 생긴 자료 판. failed면 null */,
  "calls": 612, "failed_calls": 3,
  "problems": ["LG 단말 공시 1/3 넘게 실패 → 어제 자료", "KT 카드 0개 → 어제 자료"],   // 사람이 읽는 글, 20줄까지
  "changes": 37 /* 달라진 것 줄 수 */ }
```
- `ok`: 모두 받음. `partial`: 자료 판은 생겼지만 어제 것을 쓴 부분이 있음. `failed`: 자료 판이 안 생김(멈춤·묶음이 너무 큼·모든 통신사 실패).
- 서버를 다시 켰을 때 `running`으로 남은 기록은 `failed`(problems: "서버가 다시 켜져서 멈췄어요")로 바꿔요.

### 1-7. 달라진 것 `change` **[정함]**
```jsonc
{ "car": "SKT", "what": "sup", "name": "갤럭시 S25 256GB", "text": "번호이동 270,000→300,000 (요금제 12개)" }
```
- `what`: `dev_add` · `dev_del` · `dev_price` · `sup`(공시, 단말마다 한 줄) · `plan_add` · `plan_del` · `plan_fee` · `sup_fee`(부가) · `ins_fee` · `card` · `wired`. 유선 줄의 `car`는 `wcar`예요.
- 비교 대상은 **바로 앞 자료 판**이에요(같은 날 두 번 받으면 아침 판과 비교해요).
- 500줄이 넘으면 앞 500줄 + `{ "what": "more", "text": "외 n건" }`이에요.

### 1-8. 기록 종류 `kind` (1약속 1-8에 더해요) **[정함]**
| `kind` | 언제 | `data` |
|---|---|---|
| `settings_changed`(있는 것) | 관리 값 고치기 | `what: "sales_admin"`, `field: <키>`, `before`·`after`는 **JSON 글 앞 200자**(값이 커서요) |
| `settings_changed` | 제로노트 주소 고치기 | `what: "sales_source"`, `before`·`after`는 `"(바뀜)"`(주소 글을 기록에 남기지 않아요) |
| `sales_fetch` | [지금 받기]를 누름 | `run` |

### 1-9. 실패 코드 (1약속 1-10에 더해요) **[정함]**
| `code` | HTTP | 언제 |
|---|---|---|
| `sales_off` | 409 | 제로노트 주소가 비어서 받을 수 없음([지금 받기]) |
| `sales_no_data` | 404 | 아직 성공한 받기가 한 번도 없음(`sales/data`) |
| `sales_detail_down` | 503 | 상세를 지금 못 받음(제로노트가 안 되거나 주소가 비었음) |
| `bad_admin_value` | 400 | 관리 값 모양이 틀림. `field`에 키, 글에 무엇이 틀렸는지 |

- 그 밖에는 1약속 코드를 그대로 써요: `bad_request`(묻는 값이 틀림), `not_found`(없는 그림·모르는 키), `forbidden`(그 역할로 안 됨), `too_large`.

## 2. 앱 `/api/v1`에 더하는 것

### 2-1. 한눈에 **[정함]**
| 주소 | 누가 | 멱등 | 설계 |
|---|---|---|---|
| `GET sales/data?have=<id>` | 앱 열쇠 누구나(사람 없는 공용 폰 열쇠도) | 읽기 | 5-6 |
| `GET sales/admin?have=<rev>` | 같음 | 읽기 | 5-6 |
| `GET sales/detail?kind=…` | 같음 | 읽기 | 5-6 |
| `GET sales/img/{img}` | 같음 | 읽기 | 5-6 |

- 상담에는 고객 정보도 재고 쓰기도 없어서 사람 없는 열쇠도 돼요.
- 앱 답은 t17의 금지 키(`data`·`before`·`after`·`cost`·`payment`·`release_price` 등)를 쓰지 않아요. 그래서 자료 묶음은 `snap`, 관리 값은 `values`라는 키로 줘요.

### 2-2. `sales/data`
```jsonc
// 가진 판이 최신이면
{ "id": 41, "same": true }
// 아니면 (have가 없거나 다르면)
{ "id": 41, "same": false, "snap": { /* 1-1 */ } }
```
- `have`가 숫자가 아니면 400 `bad_request`(`field: "have"`). 성공한 받기가 없으면 404 `sales_no_data`.

### 2-3. `sales/admin`
```jsonc
{ "rev": 17, "same": true }
{ "rev": 17, "same": false, "values": { "set": {}, "note": {}, "hide": {}, "adds": [], "insfix": {}, "combos": [], "cardx": {}, "xdev": [], "xsup": [] } }
```

### 2-4. `sales/detail` · `sales/img/{img}`
- `detail`: 1-3의 답을 `{ "detail": … }`로 싸서 줘요. 모르는 `kind`, 빈 묻는 값, `car`·`wcar`가 0-1 밖이면 400 `bad_request`.
- `img`: 1-5의 바이트. 번호가 64자 16진이 아니면 400, 등록 안 된 번호·못 받음은 404예요.

## 3. PC `/pc/api`에 더하는 것

### 3-1. 한눈에 **[정함]**
| 주소 | 누가 | 설계 |
|---|---|---|
| `GET sales/data?have=<id>` | 직원·개통실·관리자 | 5-6 |
| `GET sales/admin?have=<rev>` | 직원·개통실·관리자 | 5-6 |
| `GET sales/detail?kind=…` | 직원·개통실·관리자 | 5-6 |
| `GET /pc/sales/img/{img}` (API 층 밖, `/pc/photos`와 같은 자리) | 직원·개통실·관리자 | 5-6 |
| `GET sales/runs` | 개통실·관리자 | 5-2 |
| `GET sales/changes?run=<run>` | 개통실·관리자 | 5-2 |
| `POST sales/fetch` | 개통실·관리자 | 5-1 |
| `PUT sales/admin/{key}` | 관리자 | 5-2 |
| `GET sales/source` · `PUT sales/source` | 관리자 | 이 문서 0-5 |

- 2-2~2-4와 같은 답이에요. PC의 쿠키·`Origin`·CSRF 규칙은 1약속 그대로예요.
- **직원 세션은 위 표의 '직원'이 있는 주소만** 돼요. 지금 있는 PC 주소(재고 등)는 모두 403 `forbidden`이에요(이 문서 4-2).

### 3-2. `sales/runs`
```jsonc
{ "running": null /* 받는 중이면 그 run 번호 */, "source_set": true, "latest_id": 41,
  "runs": [ /* 1-6, 최근 30개 */ ] }
```

### 3-3. `sales/changes?run=<run>`
```jsonc
{ "run": 41, "against": 40, "lines": [ /* 1-7 */ ] }
```
- `run`이 없으면 가장 최근 성공한 받기예요. 없는 `run`은 404.

### 3-4. `POST sales/fetch`
- 몸 `{}`. 바로 답해요: `{ "run": 42, "started": true }`(새로 시작) / `{ "run": 42, "started": false }`(받는 중이었음). 화면은 `sales/runs`를 몇 초마다 다시 봐요.
- 주소가 비었으면 409 `sales_off`. 기록에 `sales_fetch`를 남겨요(1-8).

### 3-5. `PUT sales/admin/{key}`
- 몸 `{ "value": <1-2의 그 키 모양> }`, 답 `{ "rev": 18 }`.
- `key`는 1-2 표의 아홉 개뿐이에요. 다른 키는 404 `not_found`.
- 서버가 보는 모양 규칙(틀리면 400 `bad_admin_value`, `field`에 키)
  - 통신사 앞 글자: `set`·`note`의 안쪽 키는 `SKT`·`KT`·`LGUPLUS`, 줄의 첫 칸은 `SK`·`KT`·`LG`.
  - `set`·`note`의 이름은 1-2 표의 것만. 값은 200자까지 글. `note` 값은 빈 글이거나 0~3650 숫자 글.
  - `adds`: 칸 이름 `부가1`·`부가2`·`부가3`, 이름 1~60자, 월요금 0~1,000,000 정수.
  - `combos`: 결합명 1~60자, 속도 칸은 `null` · 0~1,000,000 정수 · `^\d{1,2}(\.\d+)?%$`.
  - `xdev`: 구분은 `5G`·`LTE`·`키즈`·`워치`·`태블릿`, 모델명 1~60자, 출고가 0~10,000,000, 출시일 빈 글 또는 `YYYY-MM-DD`.
  - `xsup`: 금액 0~10,000,000 정수(번호이동은 꼭, 기변·신규는 `null`이면 번호이동과 같음).
  - `hide`의 줄·`insfix`·`cardx` 값은 글 200자까지(`cardx` 주소는 `https://`로 시작, 500자까지).
  - 줄 수: 한 키에 5,000줄까지.
- 바뀌면 `rev`를 1 올리고 기록(1-8)을 남겨요. 같으면 그대로(0-4).

### 3-6. `sales/source`
- `GET` → `{ "base": "https://…" }` 또는 `{ "base": "" }`.
- `PUT` 몸 `{ "base": "https://…" }`: 빈 글(끄기)이거나, `https://`로 시작하고 사용자 정보·물음표·`#`이 없는 200자까지 주소. 끝의 `/`는 지워요. 틀리면 400 `bad_request`(`field: "base"`). 답 `{}`.

### 3-7. 1단계 PC 주소의 바뀜 **[정함]**
- `POST /pc/api/login`의 `as`에 `"staff"`를 더해요(이 문서 4-1).
- `GET /pc/api/me`의 `role`에 `"staff"`가 올 수 있어요. 화면은 `staff`면 [상담] 탭만 보여요.
- 기기 승인 목록(관리자)의 줄에 그 짝이 직원인지 개통실인지 보여요(`as` 칸).

## 4. 매장 PC 직원 로그인 (설계 5-5) **[정함]**

### 4-1. 로그인
- `POST /pc/api/login { "as": "staff", "name", "pin" }`. 차례는 `as: "office"`와 같아요: 6자리 확인(`pin_too_short`) → 잠금 확인 → 출퇴근 입구에 이름·비밀번호 확인 → (브라우저, 사람) 짝 승인 대기(`login/wait`) → 세션.
- 다른 점: 개통실 명단(`office_names`)에 없어도 돼요. 출퇴근 입구가 받아 주는 직원이면 돼요. 개통실 명단에 있는 사람도 `staff`로 들어올 수 있고, 그때 세션은 `staff`예요.
- 짝 승인은 개통실과 같은 표·같은 [승인]이에요. 짝은 역할마다 따로예요(같은 사람이 같은 브라우저에서 `office`로 승인받았어도 `staff`는 따로 승인).
- 새 짝 알림은 지금 `new_browser` 알림 그대로예요.
- 출근 여부는 보지 않아요(①). 세션은 매장에 묶이지 않아요.

### 4-2. 세션과 문지기
- 세션 시간·쿠키·`Origin` 규칙은 개통실 세션과 같아요(12시간).
- 지금 PC 주소의 문지기(`OfficeGet`·`OfficeRead`·`OfficeWrite`·`AdminGet`·`AdminWrite`)는 `staff` 세션을 **받지 않아요**. `staff`를 받는 문지기는 판매 읽기 주소(3-1)의 것 하나예요.
- 로그아웃·`me`는 직원도 돼요.

## 5. 계산 파일 `sales-calc.js` **[정함]**

### 5-1. 한 파일, 두 곳
- 정본: `inventory/server/pc/sales-calc.js`(PC 화면 파일, ES 모듈). 앱은 `inventory/app/ui/inv/sales-calc.js`에 **똑같은 바이트**로 둬요. 시험(`static.test.mjs`)이 두 파일이 같은지 봐요. 고칠 때는 정본만 고치고 `inventory/scripts/sync-sales-calc.sh`로 옮겨요.
- 화면(DOM)을 만지지 않아요. 날짜는 `today`(`YYYY-MM-DD`)를 받아요. 그래서 node 시험이 바로 돌아요.
- 사본 함수를 **글자 그대로** 옮기되, 바깥 값(`D`·`S`·`SET`·`NOTE`·`COMBOS`…)은 인자로 받아요. 사본에서 화면 칸을 읽던 값은 `S`의 칸으로 바꿔요(5-3).

### 5-2. 내보내는 것
| 이름 | 하는 일 | 사본 |
|---|---|---|
| `prepare(snap, admin) → D` | 자료 묶음 + 관리 값으로 계산용 자료를 만들어요(단말 목록·숨김·직접 단말·공시 덮기·카드 구간·보험 줄·부가 칸) | `index`, `applyBoot`, `cardTiers_`·`cardPm_`, `insFam_`·`insCov_`·`insKind_`·`insPrice_`, `syncTabs_`(부가) |
| `newState() → S` | 새 상담 상태 | 처음 `S` + `saleDefaults` |
| `settle(D, S) → S` | 고른 것이 바뀐 뒤 자동 값을 채워요(처음 요금제·보험·부가·카드·유선) | `fillAll`의 상태 부분 |
| `quote(D, S) → Q \| null` | 모바일·세컨 금액(공시/선약 두 칸, 내역, 유리한 쪽) | `render0`, `calc`, `supNow` |
| `compare3(D, S, Q) → 줄[]` | 통신사 3곳 비교 | `tables`, `closestPlan` |
| `plan3(D, S, row) → S` | 비교 줄을 눌렀을 때 바뀌는 상태 | `tables`의 누름 |
| `consult(D, S, Q, today) → C` | 요금 변경 계획 날짜별 표 | `csRender`(모바일), `csNewPlan`, `csCombCalc`, `csTot` |
| `quoteWired(D, S) → W \| null` | 유선 금액 | `renderWired`, `wBun`, `combAmtR` |
| `consultWired(D, S, W, today, mobFee) → C` | 유선 변경 계획 | `csRender`(유선) |
| `estimateText(D, S, Q \| W) → 글[]` | [견적 문구 복사]의 줄 | `render0`·`renderWired`의 `copyText` 줄 |
| `findDevices(D, S, q) → 단말[]` | 단말 검색 | 사본 단말 목록 차례(`fillDevList`) + 설계 5-3 검색 |

- 도우미도 내보내요(시험용): `splitPlan`, `famOf`, `capOf`, `kindOf`, `inst`, `avail`, `defPlan`, `closestPlan`, `insList`, `insDefault`, `cardTiers`, `cardPm`, `combAmtR`, `combPick`, `csCombCalc`, `linesOk`, `wBun`, `stbDef`, `planMatch`, `benOk`, `badM`.

### 5-3. `S`의 칸
- 사본 `S`의 칸 이름을 그대로 써요(`mode`·`car`·`typ`·`devc`·`plan`·`planAuto`·`dc`·`pay`·`mon`·`pre`·`ext`·`extAuto`·`extOff`·`extMan`·`card`·`cardIdx`·`cardTier`·`cardAmt`·`cardAuto`·`ins`·`insAuto`·`a1`·`a2`·`a3`·`addAuto`·`supOv`·`supK`·`csComb`·`csLines`·`csCombC`·`csCombMan`·`chPlan`·`chBen`·`chPlan2`·`chBen2`·`chPlanD`·`chPlanD2`·`chOff`·`chOffD`·`wcar`·`wtyp`·`inet`·`tv`·`stb`·`tv2`·`stb2`·`comb`·`combC`·`combDisc`·`onestop`·`chInet`·`chTv`·`chTv2`·`chComb`·`chCombC`·`chWx`·`chWxFee`·`chWdI`·`chWdT`·`chWdT2`·`chWdX`·`chWdC`).
- 사본이 화면 칸에서 읽던 값은 이 칸이 돼요: `pbenefit`(세컨 모단말 요금제 혜택 글), `chg`(전통신사 등 글), `wx`(추가판매 이름), `color`(색상), `etcInet`·`etcInetFee`·`etcTv`·`etcTvFee`(기타 유선), `wcarX`(기타 업체 이름), `combX`(기타 결합 글).
- 즐겨찾기(설계 5-4)는 `S`에서 상품 칸만 골라 화면 쪽 저장소에 둬요(고객 칸은 ①에 없어요).

### 5-4. 사본과 일부러 다른 것 (설계 5-3)
1. `compare3`: 지금 유형이 `chg`(기변)이면 다른 통신사 줄은 `mnp`(번호이동) 공시로 계산해요. 지금 통신사 줄은 그대로예요.
2. `consult`·`consultWired`: 변경 날짜가 `오늘 + 유지일`보다 이르면 `warn`에 줄을 더해요("요금제 유지일 전이에요" 등). 금액은 그대로예요.
- 그 밖에는 사본 코드가 낸 값과 같아야 해요(시험 정답은 사본 코드를 직접 돌려 만든 값, 계획 3A).

## 6. 여기서 정하지 않는 것
- 화면 배치·글자·색(계획 3C·3D).
- 서버 DB 표의 칸 세부(계획 3B가 이 문서의 모양을 지키는 안에서 정해요).
- 접수·고객 정보·서식지·정산(②~④).
