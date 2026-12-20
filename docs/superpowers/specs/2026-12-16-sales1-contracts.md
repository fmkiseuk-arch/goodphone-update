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
| 받기 번호 `run` | 서버 안 정수. 받기를 시작할 때 `max(지금 가장 큰 run + 1, 지금 시각(ms) ÷ 60,000 내림)`으로 정해요. 다른 PC로 되살린 뒤에도 화면이 가진 옛 번호와 겹치지 않게요 **[정함]** |
| 자료 판 `id` | 성공한 받기의 `run`이에요. 자료 묶음마다 하나 **[정함]** |
| 자료 기준 글 `v` · `cv` | KST `YYYY-MM-DD HH:mm`(사본 `D.v`와 같은 꼴). 화면 표시용이고, 같은지 볼 때는 `id`를 써요 **[정함]** |
| 관리 값 판 `rev` | 서버 안 정수. 처음 값은 1이고, 관리 값을 하나 고칠 때마다 `max(지금 rev + 1, 지금 시각(ms) ÷ 60,000 내림)`이 돼요(`run`과 같은 까닭) **[정함]** |
| 그림 번호 `img` | 그림 주소(서버가 받은 그대로의 글)의 SHA-256 소문자 16진 64자 **[정함]** |
| 금액 | 원 단위 정수(사본과 같아요). 제로노트의 "451,000" 꼴 글은 서버가 숫자로 바꿔요 |

### 0-2. 크기 한도 (1약속 0-5에 더해요) **[정함]**
| 무엇 | 한도 | 넘으면 |
|---|---|---|
| 제로노트 답 하나 | 8MB(`SALES_REPLY_MAX`) | 그 부름 실패 |
| 자료 묶음(압축 전 JSON) | 6MB(`SALES_SNAP_MAX`) | 그 받기 실패(`snap_too_big`) |
| 그림 하나 | 2MB(`SALES_IMG_MAX`), JPEG·PNG·GIF·WEBP(앞 바이트로 확인) | 그 그림을 저장하지 않음 → 404 |
| 그림 받기 실패 기억 | 10분(`SALES_IMG_FAIL_MS`). 그동안 같은 번호는 바로 404 | — |
| 관리 값 하나(`PUT`) | 1MB(`JSON_MAX`, 1약속과 같아요) | 413 `too_large` |
| 달라진 것 한 받기 | 500줄(`SALES_CHANGES_MAX`) + '외 n건' 한 줄 | 잘라요 |
| 새 단말 색상 받기 | 한 받기에 200대(`SALES_COLORS_PER_RUN`), 남은 건 다음 받기 | — |
| 상세 기억 | 6시간(`SALES_DETAIL_TTL_MS`), 2,000개(`SALES_DETAIL_MAX`, 넘으면 오래된 것부터 버림) | — |

### 0-3. 시각 숫자 (`limits.rs`에 상수로 둬요) **[정함]**
- 매일 받기: KST **09:15**(`SALES_AT_KST_MIN` = 555) 이후, **그날 자동 받기를 아직 시작하지 않았으면** 시작해요(서버가 늦게 켜졌으면 켜진 뒤 바로).
- 자동 받기가 실패한 날은 **그날 다시 자동으로 하지 않아요**(설계 5-1 "그날 받기를 멈춰요"). 어제 자료로 상담하고, 사람이 [지금 받기]를 누르면 언제든 받아요.
- 빼는 것 둘: (1) 자동 받기가 **서버가 꺼져서** 멈췄으면(1-6 `서버가 다시 켜져서 멈췄어요`) 그날 시작한 것으로 세지 않아요. (2) 마지막 성공 판의 **자료 묶음 파일이 없으면**(다른 PC로 되살린 뒤) 시각·그날 시작과 상관없이 받아요. 단, 그 일로 시작한 받기에서 **60분**(`SALES_MISSING_GAP_MS`) 안에는 다시 하지 않아요.
- 부름 하나: 기한 **20초**(`SALES_CALL_TIMEOUT_MS`), 동시에 **4개**(`SALES_AT_ONCE`), 실패하면 **3번** 더(`SALES_RETRIES`, 쉬는 시간 1초 → 2초 → 4초).
- 다시 해도 안 된 부름이 **연달아 5개**(`SALES_STOP_AFTER`)면 그 받기를 멈춰요(결과 '실패', 설계 5-1). '연달아'는 일꾼 넷을 합쳐 **끝난 차례**로 세요: 다시 해도 안 된 부름이 끝날 때마다 1 올리고, 성공한 부름이 끝나면 0이에요 **[정함]**.
  - (마지막 점검 뒤 고침) 결과 '실패'로 멈추는 것은 **통신사 단계**(단말 목록·공시·부가·보험·유심·카드 목록)에서예요. 그 뒤 고를 수 있는 단계(카드 상세·유선 15목록·색상)에서 멈추면 남은 부름은 하지 않고, 못 받은 것은 앞 판으로 채워 새 묶음을 만들어요(결과 '일부 어제 자료', 문제 줄 `제로노트가 계속 안 돼 중간에 멈췄어요 · 못 받은 것은 앞 자료를 써요`).
  - 새로 받은 통신사가 하나도 없으면(모두 앞 판이거나 빠짐) 결과 '실패'(`통신사 셋 모두 새 자료를 못 받았어요`)예요.
  - 요금제가 0개인 통신사는 앞 판 통신사를 통째로 써요(문제 줄 `SK 요금제 0개 → 앞 자료를 써요`). 앞 판이 없으면 그 통신사는 빼요(`SK 요금제 0개`).
  - (2차 · 3차 점검 뒤 고침) 크게 줄어 온 것도 앞 판을 써요. 앞 판 10개 이상이던 단말 · 요금제가 절반 아래로 줄면 그 통신사를 통째로(`SK 요금제 10개(앞 30개) → 앞 자료를 써요`), 부가 · 보험 · 제휴카드 · DC카드 목록이 그렇게 줄면 그 목록만 앞 판으로 써요(`SK 부가 5개(앞 20개) → 앞 자료를 써요`, 유심은 빼요). 요금제와 목록은 **다음 날 받기에도 같은 개수로** 오면(앞 판의 `v`가 다른 날이고 `ln`의 앞 개수와 같으면) 정말 줄어든 것으로 보고 새 자료를 써요(4차 점검 B4-fetch-1: 같은 날 다시 받기로는 받아들이지 않아요). 이때는 문제 줄 없이 알림만 넣어요(`SK 부가 목록이 5개로 줄어든 채 이어져 새 목록을 써요`, `SK 요금제가 10개로 줄어든 채 이어져 새 요금제를 써요`).
  - 공시를 못 받은 단말이 1/3 이하이면 그 단말만 앞 판 공시를 써요(알림 `SK <단말 코드> 공시는 <때> 자료예요`). 앞 판도 앞 공시를 썼으면 그 처음 날짜를 이어 써요(통신사를 통째로 앞 판으로 쓴 날도 이 알림은 옮겨 적어요). 앞 판 목록을 쓴 알림(`… 목록을 못 받아 · 목록이 비어 · 목록이 ○개로 줄어 <때> 자료를 써요`, 유선 `KT 유선 인터넷 목록을 못 받아 <때> 자료를 써요`도)의 때도 그 목록을 실제로 받은 때예요(`lv`).
  - 공시 칸이 절반 넘게 0원이면(앞 판은 아니었을 때) 자료는 그대로 쓰고 문제 줄(`SK 공시가 절반 넘게 0원이에요(앞 자료는 아니었어요)`)과 알림(`SK 공시가 대부분 0원으로 왔어요. 공시를 확인하고 상담해요`)을 넣어요. 표시(`zw`)를 남겨 0원이 이어지는 동안 계속 넣어요(문제 줄은 `(앞 자료도 그랬어요)`).
  - 서버를 끄라는 요청이 오면 남은 부름을 하지 않고 '실패'(`서버를 끄느라 받기를 멈췄어요`)로 끝내요. 이때는 실패 알림을 보내지 않아요.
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
  "lv": { "KT": { "sups": "2026-12-14 09:15" }, "wired": { "KT": { "INTERNET": "2026-12-14 09:15" } } },   // 앞 판으로 바꿔 끼운 목록을 실제로 받은 때(없으면 `cv`, 유선은 `wired.<wcar>`이고 없으면 앞 판 `v`, 0-3)
  "ln": { "SKT": { "plans": 30, "sups": 20, "ins": 8, "usim": 2, "pre": 5, "post": 4 } },   // 이번에 실제로 받은 개수(0-3)
  "zw": [],                          // 공시가 대부분 0원이라 알린 통신사(0-3)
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
  "colors": { "SM-S931N": [["아이시 블루", "<img>"], ["실버 섀도우", null]] }
  //        단말 색상(이 문서 1-4). 키는 단말 코드만(사본 COLORS와 같아요). 그림이 없으면 null
}
```
- 카드 줄은 사본과 같은 19칸이에요: `[번호, 이름, 월 할인, 이자율 글, 혜택 글(1,500자까지), 실적 구간 자리, 프로모션 요약 자리, 프로모션 글(1,500자까지), 국내 연회비, 해외 연회비, 카드 그림, 발급 전화, 발급 방법, 상세 글(1,000자까지), 온라인 신청 주소, 발급 QR, 이벤트 QR, 최소 결제 금액, 결제 구분]`. 글은 서버가 사본 `cardTxt_`처럼 HTML을 글자로 바꾼 것이에요.
  - **다른 점 둘**: [5]는 사본의 '실적 구간'(계산한 값) 대신 **`[혜택 글 전체, 프로모션 글 전체]`**(`cardTxt_`로 글자로 바꾼 것, 1,500자로 자르지 않은 것)이고, [6]은 사본의 '프로모션 요약' 대신 **프로모션 이름 원문**이에요. 구간과 요약은 계산 파일이 사본 `cardTiers_`·`cardPm_`로 만들어 [5]·[6]을 바꿔 끼워요(이 문서 5-2 `prepare`). 규칙을 한 곳(계산 파일)에만 두려고요.
  - [10]·[15]·[16] 그림 칸은 주소 대신 **그림 번호**(`img`)예요. 없으면 `""`.
- 목록 하나가 0개로 와서 어제 것을 쓴 경우에도 모양은 같아요. 어떤 통신사·목록이 어제 것인지는 `cv`·`notes`로만 알려요.
- 자료 묶음에는 **고객 정보가 없어요**. 모두 상품 정보예요.

### 1-2. 관리 값 `admin` (사본 `boot_`의 꼴) **[정함]**
`GET sales/admin`의 `values`예요. 키마다 하나의 JSON 값이고, 없는 키는 빈 값(`{}` 또는 `[]`)으로 줘요.

| 키 | 모양 | 사본에서 |
|---|---|---|
| `set` | `{ "<이름>": { "SKT": "글", "KT": "글", "LGUPLUS": "글" } }`. 이름은 `주요요금제 5G`·`주요요금제 LTE`·`주요요금제 키즈`·`주요요금제 워치`·`주요요금제 태블릿`·`추가지원금 모바일`·`추가지원금 세컨`·`보험 기본`·`새 항목 보이기`(`Y`·`N`, 빈 글은 `Y`) | `SET` (`setv`, 기본값 `SET_DEF`) |
| `note` | 같은 꼴. 이름은 `요금제 유지일`·`부가 해지 가능일`·`인터넷TV 유지일` (숫자 글, 날 수) | `NOTE` (`nv`). 사본 `boot_`의 키 이름은 `notice`예요 |
| `hide` | `{ "단말": ["SK|<단말 코드>"], "요금제": ["SK|<요금제 이름>"], "카드": ["SK|제휴카드|<카드 이름>", "KT|DC카드|<카드 이름>"], "유선": ["SKT|<상품 키>"], "보험": ["SK|<보험 이름>"], "부가": ["SK|<부가 이름>"] }`. 앞 글자는 `단말`·`요금제`·`카드`·`보험`·`부가`가 SK·KT·LG, `유선`이 사본 `WCAR` 이름(SKT·KT·LG U+) | `HID` |
| `adds` | `[[SK|KT|LG, "부가1"|"부가2"|"부가3", 이름, 월요금, 기본(true/false), 보이기(true/false)]]` | `ADDSET` |
| `insfix` | `{ "SK|<보험 이름>": [계열, 보장, 기종, 출고가 아래, 출고가 위] }`. 빈 글은 '자동 값 그대로' | 보험 탭의 사람이 고친 값 |
| `combos` | `[[SK|KT|LG, 결합명, 조건, 100M, 200M, 500M, 1G, 10G, 기타 할인, 비고, 확인일, 사용(true/false)]]`. 속도 칸은 숫자 · `"30%"` 꼴 글 · `null` | `COMBOS`(+확인일·사용) |
| `cardx` | `{ "SK|제휴카드|<카드 이름>": ["<온라인 신청 주소>"] }`(DC카드는 `"SK|DC카드|<카드 이름>"`). ①은 주소만(QR 그림 바꾸기는 나중) | `CARDX` |
| `xdev` | `[[SK|KT|LG, 5G|LTE|키즈|워치|태블릿, 제조사, 펫네임, 모델명, 출고가, 출시일]]` | `XDEV` |
| `xsup` | `[[SK|KT|LG, 단말(모델명 또는 펫네임), 요금제 칸, 번호이동, 기변 또는 null, 신규 또는 null, 정확한 이름(true/false)]]` | `XSUP` |

- 서버 DB 바꿈(v3)이 넣는 처음 값은 **지어낸 최소 값**이에요(공개 저장소라서 가게 값을 넣지 않아요). 가게의 진짜 처음 값은 사본 시트의 탭(설정·결합·부가, 상품 정보만)에서 만든 파일을 사장님 드라이브(비공개)로 받아, 관리자가 PC [자료] → [파일로 넣기]로 넣어요(계획 3B·3C) **[정함]**.
- 계산 파일은 `adds`를 사본 `syncTabs_`가 한 일과 같게 읽어요: 자료에 있는 부가는 **월요금을 자료 값으로**(관리 값의 숨긴 줄도 맞춰 봐요, 자료에 같은 이름이 둘이면 뒤의 값), 관리 값에 없는 새 부가는 사본 `A_KEY` 규칙의 칸에 '기본 아님'으로 붙여요. `보이기`가 false인 줄은 그다음에 빼요(사본 `getAdds_`).
- 보험 줄은 계산 파일이 자료(`ins`) + `insfix` + `hide.보험`으로 만들어요(사본 `prodRows_('보험')` → `insFam_`·`insCov_`·`insKind_`·`insPrice_`). 차례: 자동 값으로 줄 만들기 → 사본 `prodRows_` 정렬(통신사, 계열, 보장, 월요금) → 같은 `통신사|이름|가입 대상`은 첫 줄만(사본 `PT['보험'].key`, 마지막 점검에서 고침: 같은 이름의 갤럭시용·아이폰용 줄이 둘 다 남아요) → `insfix`의 빈 글 아닌 칸만 덮기(`insfix`·`hide.보험` 키는 `통신사|이름`이라 그 이름의 줄 모두에 걸려요) → `hide.보험` 빼기. 출고가 칸은 아래 = '이상', 위 = '이하'예요.
- `hide.부가`에 있는 이름의 부가는 `adds`의 `보이기=false`와 같아요(사본 부가 탭의 '보이기 N').
- **새 항목 보이기**(설계 5-2, 사본 `newShow_`) **[정함]**: 받기가 `ok`·`partial`로 끝나고 앞 판이 있으면, `set['새 항목 보이기']`가 `N`인 통신사의 **앞 판에 없던** 부가(이름)·보험(이름)·카드(`제휴카드|이름`·`DC카드|이름`)·유선 상품(키, 유선 통신사는 사본 `CAR2W`를 거꾸로 써서 통신사로)을 서버가 `hide`의 `부가`·`보험`·`카드`·`유선`에 더해요. 단말·요금제는 늘 보여요. 바뀌면 `rev`가 새 번호(0-1)가 되고 기록(1-8)을 남겨요. 앞 판이 없으면(첫 받기) 숨기지 않아요. 관리자는 [자료] 탭에서 숨김을 풀어요.

### 1-3. 상세 `detail` **[정함]**
`GET sales/detail?kind=…`의 답이에요. 서버가 쓸 때 받아 6시간 기억해요(0-2). 받기에 실패하면 기억하지 않고 503 `sales_detail_down`이에요. (마지막 점검 뒤 고침) 요금제 번호·유선 상품 키가 **마지막 자료 묶음에 없으면** 제로노트를 부르지 않고 `null`이에요(단말은 받기가 둔 단말 번호로 걸러요). 같은 것을 동시에 물으면 제로노트는 한 번만 불러요.

| `kind` | 묻는 값 | 답 (사본 함수) |
|---|---|---|
| `plan` | `id`(요금제 번호) | `{ "voice", "sms", "data_text", "video", "txt" }`, `txt`는 3,000자까지 (사본 `getPlanInfo`의 `data`를 `data_text`로: 앱 답 금지 키 `data`, 2-1) |
| `device` | `car`, `code`(단말 코드) | `{ "name", "maker", "net", "spec": [["CPU","…"]], "colors": [["이름","<img>"]] }` (사본 `getDevCard`, 사진 주소 대신 그림 번호) |
| `wired` | `wcar`, `key`(상품 키) | `{ "txt", "ch" }`, `txt`는 1,500자까지 (사본 `getWiredInfo`) |

- 제로노트에 그 상품이 없으면(빈 답) `null`을 주고 1시간 기억해요(사본과 같아요).
- 상세 글의 HTML은 서버가 사본과 같은 규칙으로 글자로 바꿔요(`<br>` → 줄바꿈, 다른 태그 지움, `&nbsp;`·`&lt;`·`&gt;`·`&amp;`). 화면은 늘 글자로만 그려요.

### 1-4. 새 단말 색상 **[정함]**
- 받기마다 자료의 단말 중 **색상을 아직 받지 않은 단말 코드**만 `get_device_info`를 불러요(0-2의 200대, 그 코드를 처음 본 통신사의 `device_idx`로). 받은 색상은 서버 DB(`sales_devinfo`)에 남겨 다시 받지 않아요(설계 5-1, 사본 `fetchColors_`).
- 자료 묶음의 `colors`는 이 표에서 만들어요. 키는 **단말 코드만**이에요(통신사가 달라도 같은 코드면 같은 색).

### 1-5. 그림 `img` **[정함]**
- 서버는 자료·상세를 만들 때 그림 주소를 `sales_images` 표에 **등록만** 해요(번호 = 주소의 SHA-256). 실제로 받는 건 화면이 처음 달라고 할 때예요. 받은 그림은 `<data>/sales/img/<번호 앞 2자>/<번호>`에 두고 지우지 않아요.
- 등록된 번호만 받아요(화면이 아무 주소나 받게 할 수 없어요). 등록하는 주소: `https`, 기본 포트, 사용자 정보 없음, 호스트가 **이름**(점이 하나 이상 있고, 점으로 끝나지 않고, IP 숫자 주소(`[…]` 포함)·`localhost`·`.local`·`.internal`·`.lan`으로 끝나는 이름이 아님)이에요. 아니면 그 칸은 `""`예요.
- 제로노트가 `/`로 시작하는 경로만 주면(카드 그림·카드 QR) 사이트 주소(0-5)를 앞에 붙인 뒤 번호를 매겨요(사본 `host + 경로`와 같아요). 단말 사진처럼 온전한 주소로 주면 그대로예요(사본 `getDevCard`).
- 받은 바이트의 앞부분으로 종류를 정하고(JPEG·PNG·GIF·WEBP) 그 `Content-Type`으로 줘요. 다른 종류·2MB 넘음·받기 실패는 404 `not_found`예요. 실패는 10분 기억하고(0-2), 그 뒤에는 다시 받아요. 같은 번호를 동시에 여럿이 달라고 하면 한 번만 받아요.
- 답 머리글: 서버의 모든 답처럼 `Cache-Control: no-store`예요(1약속 층이 붙여요). 그래서 **화면이 한 번 받은 그림을 스스로 기억**해요(PC는 그 탭이 열려 있는 동안, 앱은 앱 저장 공간에, 계획 3C·3D). `X-Content-Type-Options: nosniff`도 붙여요.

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
- 자동 받기가 `failed`로 끝나면 서버 상태 파일(1약속 4-8)의 `errors`에 코드 `sales_fetch` 줄을 적어요(설계 5-1 '상태 파일에도'). 상태 칸 표는 바꾸지 않아요(출퇴근 입구가 모르는 칸을 거절해서요) **[정함]**.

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
| `settings_changed` | 새 항목 자동 숨김(1-2) | `what: "sales_admin"`, `field: "hide"`, `by: "auto"`, `added`는 이번에 새로 숨긴 것만 묶음마다(`{"부가": ["SK\|…"], …}`). 사람 없는 기록이에요 |
| `settings_changed` | 제로노트 주소 고치기 | `what: "sales_source"`, `before`·`after`는 `"(바뀜)"`(주소 글을 기록에 남기지 않아요) |
| `sales_fetch` | [지금 받기]를 누름 | `run` |

### 1-9. 실패 코드 (1약속 1-10에 더해요) **[정함]**
| `code` | HTTP | 언제 |
|---|---|---|
| `sales_off` | 409 | 제로노트 주소가 비어서 받을 수 없음([지금 받기]) |
| `sales_no_data` | 404 | 아직 성공한 받기가 없거나, 마지막 성공 판의 파일이 없음(다른 PC로 되살린 뒤. 서버가 다음 tick에 받아요)(`sales/data`) |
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
- 앱 답은 t17의 금지 키 열일곱 개(`cost`·`cost_auto`·`cost_cleared`·`cost_rule`·`cost_wait`·`cost_wait_count`·`cost_wait_fill`·`payment`·`payment_own`·`payment_methods`·`default_payment`·`release_price`·`marks`·`data`·`auto`·`before`·`after`)를 **어느 깊이에도** 쓰지 않아요. 그래서 자료 묶음은 `snap`, 관리 값은 `values`, 요금제 상세의 데이터는 `data_text`예요. 자료 묶음·관리 값의 안쪽은 배열·통신사 키·사람이 적은 이름 키(`set`의 '주요요금제 5G' 등)라 금지 키와 겹치지 않아요. 관리 값 이름 키가 금지 키와 같으면 `PUT`이 400이에요(3-5).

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
| `GET sales/changes?run=<run>` | 직원·개통실·관리자 (화면 U2) | 5-2 |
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
  - `set`·`note`의 이름은 1-2 표의 것만. 값은 200자까지 글. `note` 값은 빈 글이거나 0~3650 숫자 글. `새 항목 보이기` 값은 `Y`·`N`·빈 글.
  - `adds`: 칸 이름 `부가1`·`부가2`·`부가3`, 이름 1~60자, 월요금 0~1,000,000 정수.
  - `combos`: 결합명 1~60자, 속도 칸은 `null` · 0~1,000,000 정수 · `^\d{1,2}(\.\d+)?%$`.
  - `xdev`: 구분은 `5G`·`LTE`·`키즈`·`워치`·`태블릿`, 모델명 1~60자, 출고가 0~10,000,000, 출시일 빈 글 또는 `YYYY-MM-DD`.
  - `xsup`: 금액 0~10,000,000 정수(번호이동은 꼭, 기변·신규는 `null`이면 번호이동과 같음).
  - `hide`의 줄·`insfix`·`cardx` 값은 글 200자까지(`cardx` 주소는 `https://`로 시작, 500자까지).
  - 줄 수: 한 키에 5,000줄까지.
  - 사람이 적는 이름 키(`insfix`·`cardx`의 키)가 2-1의 금지 키 열일곱 개 중 하나와 같으면 틀림이에요(앱 답에 금지 키가 생기지 않게).
- 바뀌면 `rev`가 새 번호(0-1)가 되고 기록(1-8)을 남겨요. 같으면 그대로(0-4).

### 3-6. `sales/source`
- `GET` → `{ "base": "https://…" }` 또는 `{ "base": "" }`.
- `PUT` 몸 `{ "base": "https://…" }`: 빈 글(끄기)이거나, `https://`로 시작하고 사용자 정보·물음표·`#`이 없는 200자까지 주소. 끝의 `/`는 지워요. 틀리면 400 `bad_request`(`field: "base"`). 답 `{}`.

### 3-7. 1단계 PC 주소의 바뀜 **[정함]**
- `POST /pc/api/login`의 `as`에 `"staff"`를 더해요(이 문서 4-1).
- `GET /pc/api/session`의 `role`에 `"staff"`가 올 수 있어요. 화면은 `staff`면 [상담] 탭만 보여요.
- 기기 승인 목록(관리자)의 줄에 `as` 칸을 더해요: 그 기기의 가장 최근 PC 세션·대기표의 역할(`office`·`staff`·`admin`), 없거나 앱 줄이면 `null`. 승인하는 사람이 '직원으로 들어오려는 짝'인지 알게요.

## 4. 매장 PC 직원 로그인 (설계 5-5) **[정함]**

### 4-1. 로그인
- `POST /pc/api/login { "as": "staff", "name", "pin" }`. 차례는 `as: "office"`와 같아요: 잠금 확인 → 6자리 확인(`pin_too_short`) → 출퇴근 입구에 이름·비밀번호 확인 → (브라우저, 사람) 짝 승인 대기(`login/wait`) → 세션.
- 다른 점: 개통실 명단(`office_names`)에 없어도 돼요. 출퇴근 입구가 받아 주는 직원이면 돼요. 개통실 명단에 있는 사람도 `staff`로 들어올 수 있고, 그때 세션은 `staff`예요.
- 짝 승인은 개통실과 같은 표·같은 [승인]이에요. 짝은 지금처럼 (브라우저, 사람) 하나예요(설계 5-5 "짝마다 한 번"): 같은 브라우저·같은 사람이 `office`로 승인받았으면 `staff`로도 대기 없이 들어오고, 반대도 같아요. 무엇이 될 수 있는지는 짝이 아니라 로그인 때 확인(개통실 명단)이 정해요.
- 새 짝 알림은 지금 `new_browser` 알림 그대로예요.
- 출근 여부는 보지 않아요(①). 세션은 매장에 묶이지 않아요.

### 4-2. 세션과 문지기
- 세션 시간·쿠키·`Origin` 규칙은 개통실 세션과 같아요(12시간).
- 지금 PC 주소의 문지기(`OfficeGet`·`OfficeRead`·`OfficeWrite`·`AdminGet`·`AdminWrite`)는 `staff` 세션을 **받지 않아요**(403 `forbidden`). `staff`를 받는 문지기는 판매 읽기 주소(3-1)와 아래 둘의 것뿐이에요.
- `GET /pc/api/session`·`POST /pc/api/logout`은 직원도 돼요.

## 5. 계산 파일 `sales-calc.js` **[정함]**

### 5-1. 한 파일, 두 곳
- 정본: `inventory/server/pc/sales-calc.js`(PC 화면 파일, ES 모듈). 앱은 `inventory/app/ui/inv/sales-calc.js`에 **똑같은 바이트**로 둬요. 시험(`static.test.mjs`)이 두 파일이 같은지 봐요. 고칠 때는 정본만 고치고 `inventory/scripts/sync-sales-calc.sh`로 옮겨요. 상담 화면의 순수 도우미 두 파일(`sales-text.js` 글 도우미, `consult-fields.js` 입력 칸 표, 계획 3C)도 같은 방법으로 앱에 같은 바이트로 둬요(계획 3D).
- 화면(DOM)을 만지지 않아요. 날짜는 `today`(`YYYY-MM-DD`)를 받아요. 그래서 node 시험이 바로 돌아요.
- 사본 함수를 **글자 그대로** 옮기되, 바깥 값(`D`·`S`·`SET`·`NOTE`·`COMBOS`…)은 인자로 받아요. 사본에서 화면 칸을 읽던 값은 `S`의 칸으로 바꿔요(5-3).
- 글 차례 비교는 `a.localeCompare(b, 'ko')`예요(사본은 브라우저 언어를 따라요. 매장 브라우저는 한국어라 같은 차례예요, 5-4의 3).

### 5-2. 내보내는 것
| 이름 | 하는 일 | 사본 |
|---|---|---|
| `prepare(snap, admin) → D` | 자료 묶음 + 관리 값으로 계산용 자료를 만들어요(단말 목록·숨김·직접 단말·공시 덮기·카드 구간·보험 줄·부가 칸) | `index`, `applyBoot`, `cardTiers_`·`cardPm_`, `insFam_`·`insCov_`·`insKind_`·`insPrice_`, `syncTabs_`(부가) |
| `newState() → S` | 새 상담 상태 | 처음 `S` + `saleDefaults` |
| `settle(D, S) → S` | 고른 것이 바뀐 뒤 자동 값을 채워요(처음 요금제·보험·부가·카드·유선) | `fillAll`의 상태 부분 |
| `apply(D, S, id, value) → { S, say }` | 화면 칸 하나가 바뀌었을 때 `S`에 할 일(아래 표) | 그 칸의 `onchange`·`oninput`·`onclick`과 그 처리기가 부르는 `fill*`·`sync*`의 상태 부분 |
| `quote(D, S) → Q \| null` | 모바일·세컨 금액(공시/선약 두 칸, 내역, 유리한 쪽). `S.ext`·`S.cardAmt`·`S.supOv`를 사본처럼 고쳐요 | `render0`, `calc`, `supNow` |
| `compare3(D, S, Q) → 줄[]` | 통신사 3곳 비교(`S`는 고치지 않아요) | `tables`, `closestPlan` |
| `plan3(D, S, row) → S` | 비교 줄을 눌렀을 때 바뀌는 상태 | `tables`의 누름 |
| `consult(D, S, Q, today) → C` | 요금 변경 계획 날짜별 표. 먼저 `csFill`의 상태 부분(지운 결합·없는 요금제 비우기, `chOffD` 처음 값)을 해요 | `csFill`(상태), `csRender`(모바일), `csNewPlan`, `csCombCalc`, `csTot` |
| `quoteWired(D, S) → W \| null` | 유선 금액. `S.combDisc`·`S.combC`를 사본처럼 고쳐요 | `renderWired`, `syncComb`, `wBun`, `combAmtR` |
| `consultWired(D, S, W, today) → C` | 유선 변경 계획(연계 모바일 요금은 `S.mobFee`) | `csFill`(상태), `csRender`(유선) |
| `estimateText(D, S, Q \| W) → 글[]` | [견적 문구 복사]의 줄 | `render0`·`renderWired`의 `copyText` 줄 |
| `choices(D, S) → { <id>: [[값, 글], …] }` | 고르기 칸마다 지금 고를 수 있는 항목(차례 그대로). 화면은 이 목록으로 칸을 그려요 | 그 칸을 채우는 `fill*`·`syncComb`·`csFill`의 `<option>` 목록 |
| `favPick(S) → o` · `favApply(D, S, o) → S` · `prodLabel(D, S) → 글` | 즐겨찾기: 상품 칸만 꺼내기 · 불러오기 · 기본 이름 | `FAV_KEYS`, `applyLoaded(o, false)`, `prodLabel` |
| `form(D, S, Q \| W \| null, today) → F` | 입력 칸마다 보일지·못 고칠지·보일 값·안내 글(아래). PC·앱 화면은 이것만 보고 칸을 그려요 | `applyMode`(`data-m`), `fill*`·`syncComb`·`csFill`·`render0`이 칸에 넣던 `hidden`·`disabled`·`readOnly`·`value`·안내 글 |
| `nextSale(D, S, Q, next) → S` | 모바일 상담 뒤 같은 손님의 세컨·유선 상담으로 이어 가기(`next`는 `s`·`w`) | `doSave`의 이어서 접수 갈래(`clearSale(true)` → 모드 → `autoAll` → `MOB`·`MOBFEE` → `pbenefit`·`color` → `fillAll`)의 상태 부분 |
| `findDevices(D, S, q) → [{ g, v, t, s }]` | 단말 칸 아래 목록(제조사 묶음 `g`, 고를 때 넣을 글 `v`, 보일 이름 `t`, 작은 글 `s`, 150개까지) | `devSrc` |

- `prepare`의 `D`는 자료 묶음의 `id`·`v`·`cv`·`notes`를 그대로 가져요(화면의 자료 기준 표시와 새 자료 알림이 써요).
- `choices`의 `id`는 아래 표의 고르기 칸(`car`·`typ`·`plan`·`benefit`·`ins`·`a1`·`a2`·`card`·`cardSel`·`cardTier`·`pay`·`mons`·`wcar`·`inet`·`tv`·`stb`·`tv2`·`stb2`·`comb`·`combC`·`csComb`·`csLines`·`csCombC`·`chPlan`·`chBen`·`chPlan2`·`chBen2`·`chInet`·`chTv`·`chTv2`·`chComb`·`chCombC`, 사본에 그 칸이 있는 것만)이에요. 값은 `apply`에 그대로 넘겨요. `a3`(글로 고르기)는 사본 `a3Src` 목록을 `choices.a3`로 줘요(`[[이름, 부가 칸 + ' · ' + 월요금 글], …]`).
- `apply`의 `id`는 사본 화면 칸 이름이에요. `value`는 그 칸의 값(글, 체크 칸은 `true`/`false`, 누름 단추는 무시)이에요. `say`는 사본이 칸 옆에 띄운 안내 글(`devSay`·`preNote`, 없으면 `''`)이에요. 사본에 없는 `id`는 `S`를 그대로 두고 `say`도 `''`예요.

| 무리 | `id` |
|---|---|
| 공통 | `csClr`([새 상담], 사본 `clearSale(false)` + `clearProducts()`의 상태 부분) |
| 모바일·세컨 | `sk`(모드 `m`·`s`·`w`) · `car` · `typ` · `devq`(단말 글, 사본 `pickDev(글, true)`) · `plan`(요금제 바탕 이름) · `benefit`(요금제 번호) · `ins` · `a1` · `a2` · `a3` · `supX` · `dcT` · `dcM` · `pay` · `mons` · `ext` · `extOn` · `pre` · `cardAmt` · `card` · `cardSel` · `cardTier` |
| 유선 | `wcar` · `inet` · `tv` · `stb` · `tv2` · `stb2` · `comb` · `combC` · `onestop`(`true`/`false`) |
| 변경 계획 | `csComb` · `csLines` · `csCombC` · `csCombAmt` · `chPlan` · `chBen` · `chPlan2` · `chBen2` · `chPlanD` · `chPlanD2` · `chOff`(`[키, true/false]`) · `chOffD`(`[키, 'YYYY-MM-DD']`) · `chInet` · `chTv` · `chTv2` · `chComb` · `chCombC` · `chWx` · `chWxFee` · `chWdI` · `chWdT` · `chWdT2` · `chWdX` · `chWdC`(날짜 칸은 `'YYYY-MM-DD'`) |

- `form`의 답 `F`:
  - `F.show[id]`·`F.off[id]`: 칸(과 그 이름표)을 보일지, 못 고치게 할지(사본 `disabled`·`readOnly`). `F.value[id]`: 칸에 보일 값(돈 칸은 `won` 글, 날짜 칸은 사본 `csDate`가 채우던 기본 날짜, 체크 칸은 `true`/`false`). `F.opts` = `choices(D, S)`.
  - `F.note`: 사본 안내 칸의 글 — `supNote`·`insNote`·`combNote`·`csCombNote`·`chPlanNote`·`chPlanNote2`·`chAddNote`·`chWNote`(빈 글이면 숨겨요). `devNote`·`preNote`는 `apply`의 `say`예요.
  - `F.chAdd`: 사본 `csFill`의 부가·보험 해지 줄 `[[키, 이름표, 상품 이름, 월요금, 해지(true/false), 날짜], …]`. `F.chWxName`: 추가판매 이름. `F.extOn`: 추가지원금 켜짐. `F.supOv`: 공시를 고친 값인지(빨간 표시).
  - 칸 `id`는 사본 이름 그대로예요: `sk`·`car`·`wcar`·`wcarX`·`typ`·`devq`·`color`·`plan`·`benefit`·`pbenefit`·`chg`·`ins`·`a1`·`a2`·`a3`·`inet`·`onestop`·`inetX`·`inetXFee`·`tvX`·`tvXFee`·`comb`·`combC`·`combX`·`tv`·`stb`·`tv2`·`stb2`·`wx`·`card`·`cardSel`·`cardTier`·`cardAmt`·`dcT`·`supX`·`dcM`·`extOn`·`ext`·`pay`·`pre`·`rest`·`mons`·`csComb`·`csLines`·`csCombC`·`csCombAmt`·`chPlan`·`chBen`·`chPlanD`·`chPlan2`·`chBen2`·`chPlanD2`·`chInet`·`chWdI`·`chTv`·`chWdT`·`chTv2`·`chWdT2`·`chWxFee`·`chWx`·`chWdX`·`chComb`·`chCombC`·`chWdC`. 접수에만 쓰는 칸(대리점·일련번호·유심·고객 칸)과 판매구분 '기타'는 ①에 없어요(②). 전통신사 칸 `chg`는 견적 문구에 들어가서 ①에 있어요.
- 사본이 그릴 때 칸에서 읽기만 하던 칸(5-3의 `pbenefit`·`chg`·`wx`·`color`·`inetX`·`inetXFee`·`tvX`·`tvXFee`·`wcarX`·`combX`)은 `apply`를 거치지 않고 화면이 `S`에 바로 넣어요(돈 칸은 사본 `unum`으로 숫자).
- 도우미도 내보내요(시험용, 사본 이름 그대로): `splitPlan`, `famOf`, `capOf`, `kindOf`, `inst`, `avail`, `defPlan`, `closestPlan`, `insList`, `insDefault`, `cardTxt_`, `cardTiers_`, `cardPm_`, `insFam_`, `insCov_`, `insKind_`, `insPrice_`, `combAmtR`, `combPick`, `csCombCalc`, `linesOk`, `wBun`, `stbDef`, `planMatch`, `benOk`, `badM`. 끝에 `_`가 붙은 것은 사본 서버 파일의 함수, 없는 것은 사본 화면 파일의 함수예요.

### 5-3. `S`의 칸
- 사본 `S`의 칸(처음 값 줄 `const S={…}`, `saleDefaults`, 뒤에 붙이는 칸) 이름을 모두 그대로 써요. 예: `mode`·`car`·`typ`·`wtyp`·`devc`·`plan`·`planAuto`·`dc`·`pay`·`mon`·`mons`·`pre`·`ext`·`extAuto`·`extOff`·`extMan`·`card`·`cardIdx`·`cardTier`·`cardAmt`·`cardAuto`·`ins`·`insC`·`insAuto`·`a1`·`a2`·`a3`·`addAuto`·`combAuto`·`supOv`·`supK`·`csComb`·`csLines`·`csCombC`·`csCombMan`·`chPlan`·`chBen`·`chPlan2`·`chBen2`·`chPlanD`·`chPlanD2`·`chOff`·`chOffD`·`wcar`·`inet`·`tv`·`stb`·`tv2`·`stb2`·`comb`·`combC`·`combDisc`·`onestop`·`chInet`·`chTv`·`chTv2`·`chComb`·`chCombC`·`chWx`·`chWxFee`·`chWdI`·`chWdT`·`chWdT2`·`chWdX`·`chWdC`.
- 사본이 화면 칸에서 읽던 값은 이 칸이 돼요(사본 칸 이름 그대로): `pbenefit`(세컨 모단말 요금제 혜택 글), `chg`(전통신사 등 글), `wx`(추가판매 이름), `color`(색상), `inetX`·`inetXFee`·`tvX`·`tvXFee`(기타 유선 이름·월요금), `wcarX`(기타 업체 이름), `combX`(기타 결합 글).
- 사본의 바깥 값 둘도 `S`의 칸이 돼요: `mob`(사본 `MOB`, 앞 모바일 상담의 단말 코드)·`mobFee`(사본 `MOBFEE`, 앞 모바일 상담의 요금제 월요금). ①에서는 화면이 모바일 상담에서 유선·세컨으로 이어 볼 때 넣어요(계획 3C·3D). 처음 값은 `''`·`0`.
- 즐겨찾기(설계 5-4)는 `S`에서 상품 칸만 골라 화면 쪽 저장소에 둬요(고객 칸은 ①에 없어요).

### 5-4. 사본과 일부러 다른 것 (설계 5-3)
1. `compare3`: 지금 유형이 `chg`(기변)이면 다른 통신사 줄은 `mnp`(번호이동)로 계산해요: 가까운 요금제 고르기(`closestPlan`의 유형 인자)와 공시 모두 `mnp`예요. 지금 통신사 줄은 그대로예요.
2. `consult`·`consultWired`: 변경 날짜가 `오늘 + 유지일`보다 이르면 `warn`에 줄을 더해요("요금제 유지일 전이에요" 등). 금액은 그대로예요.
3. 글 차례 비교를 `'ko'`로 묶어요(5-1). 사본 정답 도구도 `'ko'`로 돌려요(계획 3A).
- 그 밖에는 사본 코드가 낸 값과 같아야 해요(시험 정답은 사본 코드를 직접 돌려 만든 값, 계획 3A).

## 6. 여기서 정하지 않는 것
- 화면 배치·글자·색(계획 3C·3D).
- 서버 DB 표의 칸 세부(계획 3B가 이 문서의 모양을 지키는 안에서 정해요).
- 접수·고객 정보·서식지·정산(②~④).
