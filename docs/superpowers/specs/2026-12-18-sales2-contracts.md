# 굳폰 판매 ② 약속 문서: 접수 → 판매 장부

2026-12-18 · 판매 ② 설계([`2026-12-18-sales2-intake-design.md`](2026-12-18-sales2-intake-design.md), 아래 '설계')가 "정확한 주소·모양은 약속 문서"라고 맡긴 것을 정해요(설계 8장).
1단계·2단계·판매 ① 약속 문서의 0장 규칙(값 쓰는 법, 머리글, 실패 모양 `{"error":{code,message,…}}`, 버전, 크기 한도, 금지 키)은 그대로 써요. 여기 적은 것만 더하거나 바꿔요.
'설계 5-3'은 설계의 절, '이 문서 2-3'은 이 문서의 절이에요. 둘이 다르면 설계가 맞아요. 단, 이 문서가 **[바꿈]**으로 적은 것은 설계가 만드는 사람에게 맡긴 것을 정한 거예요.
표시: **[정함]** 이 문서에서 정한 것 · **[설치 때 확인]** 진짜 장부를 보고 맞출 것(서버 PC 클로드가 읽기만 해서 확인).

코드 이름: 판매 접수는 코드에서 **`slip`**(판매 전표)이라고 불러요. `intake`는 이미 입고(`src/intake/`, `intake-extra.js`, 앱 `intake.js`)가 써요. 표 `slips`, 서버 모듈 `src/slip/`, 주소 `/slips`, 화면 파일 `slip-*.js`.

공개 저장소 규칙: 장부 주소·스프레드시트 번호, 장부 머리글 B칸의 글, 진짜 손님·매장·직원·대리점 값은 이 문서·코드·시험 어디에도 넣지 않아요. 시험은 지어낸 값만 써요.

## 0. 규칙에 더하는 것

### 0-1. 값 **[정함]**
| 무엇 | 규칙 |
|---|---|
| 요청 번호 `req` | UUID v4(소문자, 하이픈). 화면이 [접수 확정]을 누를 때 정하고, 답을 못 받아 다시 보낼 때도 같은 번호예요. 새 접수는 새 번호예요 |
| 접수번호 `no` | `YYMMDD-NNNN`. 접수를 저장한 때의 한국 날짜와 그날 이 서버의 차례(0001부터). 하루 9,999건까지 |
| 줄 번호 `rid` | 소문자 16진 8자리(`[0-9a-f]{8}`). 서버가 무작위로 만들고 `slips`에 겹치는 것이 있으면 다시 만들어요. 장부 B칸에 들어가요 |
| 장부 칸 열쇠 | 이 문서 1-3 표의 '보내는 이름'. 입구가 머리글과 견줄 때는 **빈칸을 모두 빼고, 괄호 `(…)` 안 글을 괄호째 뺀 글**끼리 같은지 봐요(`부가1(…)/tv요금` ↔ `부가1/tv요금`) |
| 장부 값 | JSON 글(`"…"`), 정수(원), 날짜 `{"date":"YYYY-MM-DD"}` 셋뿐이에요. 빈 글은 보내지 않아요(그 칸을 건드리지 않아요) |
| 금액 | 원 단위 정수 0 ~ 99,999,999 |
| 통신사 짧은 글 | `SK` · `KT` · `LG`(장부 값 모양, 설계 5-1) |

### 0-2. 크기 한도 **[정함]**
| 무엇 | 한도 | 넘으면 |
|---|---|---|
| 접수 몸(`POST slips`) | 32KB(`SLIP_BODY_MAX`) | 413 `too_large` |
| 글 칸 | 고객명·대리인·예금주 40자, 전화 칸 20자, 주민번호 칸 20자, 택배주소 200자, 특이사항·판매 메모 500자, 판매루트·은행·대리점·유심 40자, 계좌 30자, 일련번호 40자(다듬은 4~20자는 3번 검사), 상담 값의 글 칸 200자 | 400 `bad_request` `field` |
| 장부 이름표 한 종류(`PUT`) | 5,000줄, 한 줄의 글 100자 | 400 `bad_request` |
| 장부 목록(`ledger_lists` 답) | 한 목록 1,000개, 한 값 60자(입구가 잘라요) | — |
| [내 접수] | 오늘 포함 7일(한국 날짜) | — |
| [접수] 목록(개통실·관리자) | `days` 1~31(기본 7), 500줄 | 더 오래된 것은 안 보여요 |

### 0-3. 시각 숫자 (`limits.rs`) **[정함]**
- 접수 답은 첫 장부 넣기를 **6초**(`SLIP_WAIT_MS`)까지 기다려요. 그 안에 들어가면 `ledger.state = "sent"`, 아니면 `"wait"`로 답해요.
- 다시 보내기 간격: `n`번째 실패 뒤 `min(30초 × 2^(n−1), 10분)`(`LEDGER_RETRY_MIN_MS` 30,000, `LEDGER_RETRY_MAX_MS` 600,000). 입구가 `ledger_unset`·`ledger_access`·`ledger_no_tab`·`ledger_shape`로 거절하면 바로 10분 뒤예요.
- 뒤의 일 시계(`TICK_EVERY` 30초)마다 보낼 때가 된 접수를 **오래된 것부터 5개**까지(`LEDGER_PER_TICK`) 보내요. 장부 넣기는 서버 전체에서 **한 번에 하나**예요(장부 차례가 접수 차례와 같게).
- **10분**(`LEDGER_STUCK_MS` 600,000)이 지나도 안 들어간 접수는 `stuck`이에요. 알리지 않은 `stuck`이 있으면 입구 알림 `ledger_stuck {n}`(n = 지금 `stuck` 수)을 보내고 그 접수들에 알린 때를 적어요(이 문서 4-6).
- 같은 일련번호 막기: 접수 때부터 **30일**(`SLIP_DUP_DAYS`) 안.
- 장부 목록 받기: 하루 한 번, 한국 **09:30**(`LEDGER_LISTS_AT_KST_MIN` 570) 뒤 그날 아직 안 받았으면(장부가 연결돼 있을 때만). 관리자는 언제든 [지금 받기].
- 열쇠 맡기기: 뒤의 일 시계마다, 열쇠 파일이 있고 맡긴 표시가 그 열쇠의 지문과 다르면 `vault_put`(이 문서 1-6).

### 0-4. 두 번 보내도 되는 것
| 요청 | 규칙 |
|---|---|
| `POST slips` | 같은 `req`가 이미 저장돼 있으면 **몸을 보지 않고** 그 접수의 지금 보기(1-2)를 200으로 줘요(장부 상태는 지금 것). 같은 `req`가 같은 순간에 둘 와도 하나만 저장돼요(`req` UNIQUE). 거절된 접수는 저장하지 않아서, 고쳐서 같은 `req`로 다시 보내면 새로 검사해요. 저장된 `req`를 다른 사람(누른 사람 이름이 다름)이 보내면 409 `bad_state` |
| 장부 넣기(서버 → 입구) | 같은 `rid`로 몇 번을 보내도 장부에는 한 줄이에요(입구 4-2의 ②). 같은 `req`(봉투)는 입구가 처음 답을 10분 기억해요 |
| `PUT ledger/names/{kind}` | 통째로 바꿔요. 같은 것을 두 번 보내면 바뀐 게 없어요 |
| `PUT ledger` | 입구 `ledger_set`을 다시 불러요(같은 장부면 결과가 같아요) |
| `POST slips/{no}/resend` | 들어간 접수면 409 `bad_state`. 아니면 다음 보내기를 지금으로 당겨요(몇 번 눌러도 같아요) |

## 1. 낱말 표

### 1-1. 접수 몸 `slip` (화면 → 서버) **[정함]**
```jsonc
{
  "req": "7d0c2a8e-5b1f-4c3d-9e6a-1f2b3c4d5e6f",
  "sale": {                       // 상담 계산 파일의 견적 줄 Q.cur(모바일·세컨) 또는 QW.cur(유선) 그대로 + 두 칸
    "sk": "모바일",               // 모바일 · 세컨 · 유선
    "car": "SK",                  // 모바일·세컨: SK·KT·LG. 유선: cur.car(SKT·KT·LG U+ 또는 기타 통신사 글)
    "wcar": "",                   // 유선만: SKB·KT·LGUPLUS·ETC(S.wcar). 모바일·세컨은 ""
    "typ": "이동",                // 모바일·세컨: 이동·기변·신규. 유선: 동판·재약정·단품·번들
    "dev": "갤럭시 S25 256GB", "code": "SM-S931N 256GB",   // 유선: dev는 '인터넷+TV' 꼴, code ""
    "color": "아이시 블루",        // S.color(없으면 "")
    "plan": "5GX 프라임", "planFull": "5GX 프라임(T 우주)", "benefit": "T 우주", "chg": "",
    "ins": "T 올케어플러스6 파손 i15", "a1": "", "a2": "", "a3": "",
    "pay": "할부24",              // 현금 · 할부N · 유선
    "dc": "선약24",               // 공시 · 선약12 · 선약24 · 유선
    "price": 1155000, "sup": 0, "ext": 200000, "cardAmt": 0, "cash": 0, "P": 955000
  },
  "cust": {
    "kind": "개인",               // 개인 · 미성년자 · 법인
    "name": "홍시험", "phone": "010-0000-0000", "rrn": "900101-1000000",
    "agent": "", "agent_rel": "", "agent_phone": "", "agent_rrn": "",   // 미성년자·법인만
    "addr": ""
  },
  "deal": {
    "agency": "AB",               // 대리점(이 통신사에 켜진 목록의 값만)
    "prev_car": "KT",             // 모바일·세컨 '이동'일 때만: SK·KT·LG·알뜰
    "serial": "1234567", "serial_later": false, "usim_only": false,
    "usim": "",                   // 유심 번호 글 · 'eSIM' · '기존'
    "route": "기존고객", "note": "", "memo": "",
    "cash_in": 0, "transfer": 0, "extra_in": 0, "bank": "", "account": "", "holder": ""
  },
  "as": { "place_id": 3, "seller": "김시험" },   // 개통실·관리자만(직원은 보내면 400). 이 문서 2-1
  "dup_ok": false                                // 개통실·관리자만. 같은 일련번호 30일 안 접수를 알고도 넣기
}
```
**서버가 보는 것(차례대로, 처음 걸린 것으로 실패)** **[정함]**
1. 몸 크기·JSON 모양, 모르는 칸 없음(위 칸만), 글 칸에 줄바꿈 말고 제어 글자 없음 → 400 `bad_request` `field`(칸 이름, 예 `cust.phone`).
2. 역할·매장·판매자(이 문서 2-1).
3. 꼭 있는 값과 모양(`field`를 붙여 400 `slip_bad`, 메시지는 화면 글 그대로 — 이 문서 6-1의 `check`와 같은 규칙):
   - 모두: `deal.agency`, `cust.name`, `cust.phone`, `cust.rrn`, `sale.pay`, `sale.dc`.
   - 모바일·세컨: `sale.plan`; `usim_only`가 아니면 `sale.dev`, 그리고 `serial_later`가 아니면 `deal.serial`. `sale.typ = 이동`이면 `deal.prev_car`.
   - 유선: `sale.plan`(인터넷) 또는 `sale.dev`가 '기타'를 품음.
   - `cust.kind`가 미성년자·법인이면 `agent`·`agent_rel`·`agent_phone`·`agent_rrn`.
   - 전화(`phone`·`agent_phone`): 하이픈·빈칸을 뺀 숫자가 10~11자리이고 0으로 시작.
   - 주민번호(`rrn`, 법인이 아닌 `agent_rrn`): 하이픈·빈칸을 뺀 숫자 13자리, 7번째가 1~8, 앞 6자리가 있는 날짜(7번째 1·2·5·6 → 1900년대, 3·4·7·8 → 2000년대). 법인(`kind = 법인`)의 `rrn`은 법인번호 숫자 13자리(날짜 안 봐요).
   - 일련번호: 빈칸·하이픈을 빼고 대문자로 바꾼 글이 영문·숫자 4~20자.
4. 금액 맞음(모바일·세컨, `usim_only`가 아닐 때): `max(0, price − sup − ext) − cardAmt − cash`(계산 파일처럼 지원금이 출고가보다 크면 0)가 `pay = 현금`이면 0, 할부면 `P`. 아니면 400 `slip_bad` `field: "sale"`(계산 파일과 다르게 보낸 화면의 버그를 막아요).
5. 대리점: `deal.agency`가 이 통신사(1-3의 통신사 짧은 글)의 켜진 대리점(이름표 `agency`)에 있어야 해요 → 아니면 400 `slip_bad` `field: "deal.agency"`.
6. 같은 일련번호(이 문서 2-4): 직원은 409 `slip_dup`, 개통실·관리자는 `dup_ok`가 없으면 409 `slip_dup`. 유선 · `serial_later` · `usim_only` 접수는 일련번호를 장부에 안 보내므로 남기지도(빈 글) 겹침을 보지도 않아요.
7. 저장(이 문서 1-6의 잠금 포함) → 장부 넣기 시작 → 6초까지 기다려 답.

### 1-2. 접수 보기 `SlipView` (서버 → 화면) **[정함]**
```jsonc
{
  "no": "261218-0012",
  "at": 1797571200000,            // 저장한 때(서버 시계)
  "store": "창동",                // 우리 위치 이름
  "seller": "김시험", "by": "김시험",   // by: 누른 사람(관리자는 '관리자')
  "cust": { "name": "홍*험", "phone": "010-****-0000" },   // 가린 값만(1-5)
  "goods": "SK 이동 · 갤럭시 S25 256GB",                   // 통신사 유형 · 단말(유선: 'SKT 유선 · 인터넷+TV')
  "serial": "1234567", "serial_later": false, "usim_only": false,
  "ledger": { "state": "sent", "row": 61, "at": 1797571203000, "missing": [], "err": null },
  //          state: sent(들어감) · wait(넣는 중) · stuck(10분 넘음). err: 마지막 실패 코드(4장·5장) 또는 null
  "warn": ["장부 이름이 없어서 우리 이름 그대로 넣었어요: 단말 SM-S931N 256GB"],
  "dup_of": null                  // 개통실·관리자가 겹침을 알고 넣었으면 앞 접수번호
}
```
상세(`GET slips/{no}`)는 여기에 `"first": [[장부 칸 이름, 보이는 값], …]`을 더해요. 1-3 표 차례이고, 값은 1-5대로 가린 것이에요. 위에 화면이 "판매사가 처음 입력한 기록이에요. 장부에서 고친 값과 다를 수 있어요."를 적어요(설계 5-4).

### 1-3. 장부 줄 (서버가 만들어 입구에 보내는 칸) **[정함]**
서버는 접수를 저장할 때 이 줄을 만들어 잠가 둬요(1-6). 이름표(1-4)를 거친 값이에요. 빈 글은 넣지 않아요. 정수 0은 넣어요.

| 보내는 이름 | 모바일·세컨 | 유선 | 꼭(입구 4-2 ③) |
|---|---|---|---|
| 통신사 | `sale.car` | `sale.wcar`: SKB→SK, KT→KT, LGUPLUS→LG, ETC→`sale.car` 글 | 꼭 |
| 대리점 | `deal.agency` | 같음 | |
| 유형 | `sale.typ` | `유선` | |
| 전통신사 | 이동이면 `deal.prev_car`, 아니면 없음 | 이름표 `wtype`(`sale.typ`) | |
| 고객명 | `cust.name`(앞뒤 빈칸 뺌) | 같음 | 꼭 |
| 전화번호 | `cust.phone` → `010-1234-5678` 꼴(10자리는 `0XX-XXX-XXXX`, 02로 시작하면 `02-XXXX-XXXX`·`02-XXX-XXXX`) **[설치 때 확인]** | 같음 | |
| 주민번호 | 숫자 13자리 → `XXXXXX-XXXXXXX` **[설치 때 확인]** | 같음 | |
| 단말 | `usim_only`면 `유심`, 아니면 이름표 `device`(`car|code`) | `sale.dev` | |
| 색상 | `sale.color` | 없음 | |
| 일련번호 | `serial_later`·`usim_only`면 없음, 아니면 다듬은 일련번호 | 없음 | 꼭 |
| 유심 | `deal.usim` | 같음 | |
| 택배주소 | `cust.addr` | 같음 | |
| 매장 | 이름표 `store`(위치 번호) | 같음 | 꼭 |
| 판매자 | 판매자 이름(2-1) | 같음 | |
| 판매루트 | `deal.route` | 같음 | |
| 판매일자 | `{"date": 저장한 날의 한국 날짜}` | 같음 | 꼭 |
| 특이사항 | `serial_later`면 `[일련번호 없음] ` + `deal.note`, 아니면 `deal.note` | `deal.note` | |
| 요금제/인터넷 | 이름표 `plan`(`car|planFull`) | 이름표 `wired`(`wcar|sale.plan`) | |
| 요금혜택/결합 | 이름표 `benefit`(`car|benefit`) | 이름표 `wired`(`wcar|sale.benefit`) | |
| 보험/원스톱 | 이름표 `ins`(`car|ins`) | `sale.chg`(원스톱이면 `원스톱`) | |
| 부가1/tv요금 | 이름표 `add`(`car|a1`) | 이름표 `wired`(`wcar|sale.ins`) — TV 요금제 | |
| 부가2/1세탑 | 이름표 `add`(`car|a2`) | 이름표 `wired`(`wcar|sale.a1`) — 셋톱 | |
| 부가3/2세탑요금제 | 이름표 `add`(`car|a3`) | 이름표 `wired`(`wcar|sale.a2`) — TV2 | |
| 현금/할부 | `usim_only`면 `현금`, 아니면 `sale.pay` | `유선` | |
| 공시/선약 | `공시` → `공시`, `선약N` → `선N` | `유선` | |
| 출고가 · 공통지원금 · 추가지원금 · 기타지원금 · 현금가 | `price` · `sup` · `ext` · `cardAmt` · `cash`. `usim_only`면 모두 0 | 없음 | |
| 판매 메모 | `deal.memo` | 같음 | |
| 현금 · 이체 · 추입 | `deal.cash_in` · `transfer` · `extra_in`(0이면 없음) | 같음 | |
| 은행 · 계좌 · 예금주 | `deal.bank` · `account` · `holder` | 같음 | |
| 고객구분 | `cust.kind`(개인이면 없음) | 같음 | |
| 대리인 · 대리인관계 · 대리인 연락처 · 대리인 주민번호 | `cust.agent` · `agent_rel` · `agent_phone`(전화 꼴) · `agent_rrn`(주민번호 꼴) | 같음 | |

- **기타지원금 = 제휴카드 카드가**(설계 5-1, 사장님 확인 중). 사장님 답이 다르면 이 한 줄만 바꿔요.
- 이름 하나 바꾸기: 입구는 `대리인` ↔ `대리인/대표`, `대리인 연락처` ↔ `대리인/대표 연락처`, `대리인 주민번호` ↔ `대리인/대표 주민번호`를 같은 칸으로 봐요(설계 5-1).
- 줄 번호는 이 표에 없어요. 봉투의 `rid`로 따로 가고, 입구는 **B칸(2번째 칸)**에 넣어요(머리글 글은 보지 않아요, 이 문서 4-2).

### 1-4. 장부 이름표 `names` **[정함]**
`ledger_names(kind, ours, ledger)`. 우리 값(`ours`) → 장부 글(`ledger`). 없는 줄은 '이름 없음'이에요.

| `kind` | `ours` | 비면 |
|---|---|---|
| `store` | 위치 번호 글(`"3"`) | 위치 이름을 그대로 + 경고 |
| `agency` | `SK|<대리점>` (통신사 짧은 글 + 장부 대리점 글). `ledger`도 대리점 글. **줄이 있는 것이 '켜진 대리점'**이에요 | 그 통신사는 대리점을 고를 수 없어요(화면이 "[자료]에서 대리점을 켜 주세요") |
| `device` | `SK|<code>`(1-1 `sale.code`) | 알아서 맞추기(아래) → 안 되면 `code` 그대로 + 경고 |
| `plan` · `benefit` · `ins` · `add` | `SK|<우리 이름>` | 알아서 맞추기(`plan`만) → 안 되면 우리 이름 그대로 + 경고 |
| `wired` | `<wcar>|<우리 상품 이름>`(SKB·KT·LGUPLUS·ETC) | 우리 이름 그대로 + 경고 |
| `wtype` | `동판` · `재약정` · `단품` · `번들` | 우리 글 그대로(경고 없음) |
| `route` | 판매루트 글(`ledger`도 같은 글). 화면 판매루트 목록의 차례는 `ours` 글 차례 | 목록이 비면 화면은 직접 적기만 |

**알아서 맞추기** **[정함]**(서버가 줄을 만들 때, 이름표에 줄이 없을 때만. 결과는 이름표에 쓰지 않고 경고에 "자동"으로 적어요)
- `device`: `code`에서 앞 `SM-`를 빼고, 첫 빈칸 앞까지를 몸통으로, 몸통 끝의 영문 대문자들을 뺀 것을 `M`(예 `SM-S931N 256GB` → `S931`), 용량 숫자를 `C`(`256`). 장부 목록 `devices` 가운데 그 통신사 열쇠(`SK…`)의 짧은 이름이 `M_C`인 것이 하나뿐이면 그것, 없으면 `M`인 것이 하나뿐이면 그것.
- `plan`: 장부 목록 `plans`의 요금제 칸 값 가운데 `planFull` 또는 `plan`과 똑같은 것이 하나뿐이면 그것.
- `store`: 없음(매장은 몇 개 안 돼서 관리자가 적어요).

### 1-5. 가리기 **[정함]**
| 값 | 가린 모양 |
|---|---|
| 이름(고객명·대리인·예금주) | 1자 → 그대로, 2자 → `홍*`, 3자 이상 → 첫 글자 + `*`(가운데 수만큼) + 끝 글자 |
| 전화(전화번호·대리인 연락처) | 1-3의 꼴로 만든 뒤 가운데 조각을 `*`로(`010-****-5678`) |
| 주민번호(주민번호·대리인 주민번호) | `900101-1******`(법인번호는 `110111-*******`) |
| 계좌 | 숫자·하이픈 글에서 앞 3자와 끝 2자만 두고 나머지 숫자를 `*` |
| 택배주소 | 앞 12자 + `…`(12자 이하면 그대로) |

가린 값은 저장할 때 한 번 만들어 `slips.shown`(1-6)에 둬요. 서버는 접수한 뒤 가리지 않은 값을 화면에 다시 주지 않아요(설계 5-7).

### 1-6. 서버 저장과 잠금 **[정함]**
- DB 판 5. 표 `slips`(바뀜 번호 있음 — 10분 백업에 들어가요), `ledger_names`(바뀜 번호 있음). 줄은 지우지 않아요(이름표에서 뺀 줄은 `deleted = 1`).
- 장부 다시 넣기 차례(실패 수·다음 보낼 때·마지막 실패 코드·멈춤 알린 때)는 따로 표 `slip_out`에 둬요. 바뀜 번호가 없어서 10분 백업에 안 들어가고 직원이 한 일로 세지 않아요(밤 업데이트의 조용함). 줄이 없으면 '실패 0번, 지금 보낼 때'예요(되살린 뒤에도). **[마지막 점검에서 바꿈]**
- `slips`의 손님 값은 **모두 `secret`에만** 있어요: 장부 줄 전체(1-3)를 JSON으로 만들어 AES-256-GCM으로 잠근 것. 모양: `nonce(12바이트) ‖ 암호문 ‖ 태그(16바이트)`, 덧붙임 자료(AAD)는 `rid`의 바이트. 열쇠 이름 머리 `v1`을 첫 바이트로 둬요(`0x01`).
- 잠그지 않은 칸: 접수번호·줄 번호·요청 번호·때·누가·위치·판매자·판매구분·통신사·유형·단말 표시(`goods`)·다듬은 일련번호·`serial_later`·`usim_only`·`dup_of`·장부 상태 칸·경고·`shown`(가린 값만의 JSON: `{cust:{name,phone}, first:[[칸, 보이는 값]…]}`).
- **열쇠**: `<데이터 폴더>/slip.key`(32바이트, 처음 접수 때 `getrandom`으로 만들어요). DB·백업에는 없어요. **한 벌을 입구에 맡겨요**(`vault_put`, 4-4). 맡긴 표시는 `local_kv`의 `slip_key_escrow` = 열쇠 SHA-256 앞 16자.
- 다른 PC로 되살릴 때(되살리기가 관리자 비밀번호를 이미 받아요) 백업을 받은 뒤 `vault_get`으로 열쇠를 받아 `slip.key`가 없으면 써요. 이미 다른 열쇠 파일이 있으면 맞춘 DB의 가장 최근 접수로 견줘요: 있던 열쇠가 풀면 두고, 맡긴 열쇠만 풀거나 접수가 없으면 있던 것을 `slip.key.bak-<ms>`로 남기고 바꿔요. 못 받으면 되살리기는 계속하고, 열쇠가 없는 동안 안 들어간 접수는 보내지 못해 `err: "key_missing"`이 돼요. 관리자는 나중에 `POST /pc/api/ledger/key`(3장)로 다시 받아요. **[마지막 점검에서 바꿈]**
- 열쇠가 없는데 새 접수가 오면: `slip.key`도 없고 DB에 접수가 하나도 없으면 새로 만들어요. DB에 접수가 있는데 열쇠 파일이 없거나, 열쇠 파일이 가장 최근 접수를 못 풀면(틀린 열쇠) **새로 만들거나 그 열쇠로 잠그지 않고** 503 `slip_key_missing`(옛 접수를 못 읽게 되는 일을 막아요). 관리자 화면에 알림 줄.

### 1-7. 기록 `events` **[정함]**
| 종류 | `data` |
|---|---|
| `slip_add` | `{"no","rid","place_id","dup_of"}` |
| `slip_ledger` | `{"no","row","missing"}`(처음 들어갔을 때 한 번) |
| `slip_resend` | `{"no"}` |
| `ledger_set` | `{"tab","missing"}` |
| `ledger_names` | `{"kind","n"}` |

기록·로그·오류 글에는 손님 값이 없어요. 로그 줄에는 접수번호와 줄 번호, 실패 코드만 적어요.

## 2. 앱 주소 (`/api/v1`)

모두 `Gate`(1약속) + 사람 있는 열쇠(`Key.person`, 공용 폰 열쇠는 403 `need_person`).

### 2-1. 역할·매장·판매자 **[정함]**
| 누구 | 매장(위치) | 판매자 | `as`·`dup_ok` |
|---|---|---|---|
| 직원(앱 사람·PC 직원 세션) | 오늘 근무 위치(`work::current` → `place_id`). 일하지 않음 → 409 `not_working`, 근무 매장의 위치가 없음 → 409 `place_unmapped` | 자기 이름 | 보내면 400 |
| 개통실(앱·PC) · 관리자(PC) | `as.place_id`(쓰는 위치여야 해요, 아니면 400 `field: "as.place_id"`) | `as.seller`: 출퇴근 명단 사본(`local_kv`의 `roster`)의 `staff` 이름. `dup`·`test`인 사람은 안 돼요 → 아니면 400 `field: "as.seller"` | 됨 |

### 2-2. `POST /api/v1/slips`
몸 1-1 → 200 `{"slip": SlipView}`. 실패: 400 `bad_request`·`slip_bad`, 403 `need_person`, 409 `not_working`·`place_unmapped`·`slip_dup`, 413, 503 `slip_key_missing`·`moving`(쓰기 멈춤).
409 `slip_dup`의 덧붙임: `{"no": "261210-0003", "at": ms, "store": "창동"}`.

### 2-3. `GET /api/v1/slips/mine`
→ `{"rows": [SlipView…]}`. 내가 누른(`by`) 접수, 오늘 포함 7일, 새것 먼저.

### 2-4. `GET /api/v1/slips/serial?n=<일련번호>`
→ `{"n": "1234567", "stock": {"state": "stock", "place_name": "창동", "here": true} | null, "out": {"kind": "sale", "at": 1765000000000} | null, "dup": {"no","at","store"} | null}`.
- `n`은 1-1의 다듬기 뒤 4~20자, 아니면 400 `field: "n"`.
- `stock`: 7자리 숫자는 갤럭시, 영문·숫자 10자는 아이폰 규칙으로 살아 있는 폰(`numbers::find_live`)을 찾아요. `here`는 내 근무 위치(개통실은 `as`가 없어서 `false`)와 같은지. 상태 글은 재고 상태 그대로(`pending`·`stock`·`transit`·`customer_out`).
- `dup`: 그 일련번호의 접수 가운데 30일 안의 가장 최근 것.
- `out`: `stock`이 없을 때 같은 규칙의 나간(`out`) 폰 가운데 마지막 것의 나감 종류(`numbers::last_out`, 없으면 `sale`)와 나간 때. 없으면 `null`. **[전체 점검에서 더함]**
- 근무 판단: 직원의 `here`는 `work::sure`로 봐요(10분 기억이 '일하지 않음'이고 5초보다 오래됐으면 입구에 한 번 더 물어요). 접수 만들기(1-1)의 근무 판단도 같아요. **[전체 점검에서 더함]**

### 2-5. `GET /api/v1/slips/lists`
→ ```{"agencies": {"SK": ["AB","CD"], "KT": [], "LG": []}, "routes": ["기존고객", "지인소개"], "as": null | {"places": [{"place_id","name"}], "sellers": [{"name","place_id"|null}]}}```
- `as`는 개통실만(직원은 `null`). `sellers`의 `place_id`는 명단의 소속 매장 → 위치(없으면 `null`).
- `agencies`의 열쇠는 `SK`·`KT`·`LG`가 늘 있고, 유선 '기타' 통신사(`wcar` ETC)는 이름표에 `<통신사 글>|<대리점>` 줄이 있으면 그 통신사 글 열쇠로 더 있어요. 화면은 `sale.car`로 찾아요(1-3 표의 통신사). **[마지막 점검에서 더함]**

### 2-6. `GET /api/v1/slips/{no}`
→ `{"slip": SlipView + first}`. 직원은 자기가 누른 것만(아니면 404). 개통실은 모두.

## 3. PC 주소 (`/pc/api`)

새 문지기 `SalesWrite = Guard<true, true, false, true>`(Origin → 쓰기 멈춤 → 세션, 직원 됨).

| 주소 | 문지기 | 내용 |
|---|---|---|
| `POST /slips` | `SalesWrite` | 2-2와 같음 |
| `GET /slips/mine` | `SalesGet` | 2-3과 같음 |
| `GET /slips/serial?n=` | `SalesGet` | 2-4와 같음(관리자·개통실은 `here: false`) |
| `GET /slips/lists` | `SalesGet` | 2-5와 같음(관리자·개통실은 `as`가 있어요) |
| `GET /slips/{no}` | `SalesGet` | 2-6과 같음 |
| `GET /slips?days=&store=` | `OfficeGet` | `{"rows": [SlipView…]}`. 모든 매장(`store` = 위치 번호면 그 매장만). 차례: `stuck` → `wait` → 빠진 칸이나 경고가 있는 것 → 나머지, 그 안에서는 새것 먼저 |
| `POST /slips/{no}/resend` | `AdminWrite` | 몸 `{}` → `{"slip": SlipView}`. 기록 `slip_resend` |
| `GET /ledger` | `AdminGet` | `{"set": bool, "tab": "굳폰", "title": "…", "set_at", "missing": [...], "lists_at", "wait": n, "stuck": n, "last_ok_at", "last_err", "key": "ok" | "missing" | "wrong" | "unescrowed", "escrow_failed": bool, "escrow_clash": bool}`. `escrow_clash`: 마지막 맡기기 실패가 입구에 다른 열쇠가 있어서(`vault_exists`)예요(잠깐 안 닿은 것은 아니에요) **[새 눈 I2]**. `wrong`: 열쇠 파일이 가장 최근 접수를 못 풀어요 **[마지막 점검에서 더함]**. `escrow_failed`: 열쇠 맡기기가 실패한 채예요(메모리, 다음 시도 전까지) **[전체 점검에서 더함]** |
| `PUT /ledger` | `AdminWrite` | 몸 `{"link": "<장부 링크>", "tab": "굳폰", "admin_pin": "…"}` → 입구 `ledger_set`(4-1) → 200 `GET /ledger`의 답. 링크에서 `/spreadsheets/d/<번호>`를 꺼내요(번호 25~80자 `[A-Za-z0-9_-]`, 아니면 400 `field: "link"`). **서버는 번호를 저장하지 않아요**(입구가 들고 있어요). 설정에는 `{tab, title, set_at, missing}`만. 기록 `ledger_set`. 성공하면 장부 탓(`ledger_unset`·`ledger_access`·`ledger_no_tab`·`ledger_shape`)으로 기다리던 접수의 `slip_out.next_try_at`을 0으로(바로 보낼 차례, **[전체 점검에서 더함]**), 장부 목록 받기를 바로 시작해요 |
| `POST /ledger/key` | `AdminWrite` | 몸 `{"admin_pin": "…"}` → 입구 `vault_get`(4-4) → 맡긴 열쇠, 그다음 `old` 차례로 가장 최근 접수를 푸는 첫 열쇠를 골라(접수가 없으면 맡긴 열쇠, **[새 눈 I2]**) `slip.key`를 그것으로 바꿔요(다른 것은 `slip.key.bak-<ms>`로 남겨요) → 맡긴 표시 → `key_missing`으로 못 보낸 접수는 바로 보낼 차례로 → 200 `GET /ledger`의 답. 맡긴 열쇠가 없으면 409 `bad_state` + `door_code: "no_vault"`, 모양이 틀리면 `bad_vault`, 접수를 못 풀면 `vault_wrong`(아무것도 안 바꿔요). 로그 `slip_key_fetch`에는 결과 코드만 **[마지막 점검에서 더함]** |
| `POST /ledger/key/put` | `AdminWrite` | 몸 `{"admin_pin": "…"}` → 이 PC의 열쇠 파일이 있고 가장 최근 접수를 풀면(접수가 없으면 늘) 입구 `vault_put {k, admin_pin}`(4-4, 입구에 다른 열쇠가 있어도 관리자 비밀번호로 바꿔 맡겨요) → 맡긴 표시 · 맡기기 실패 표시 지우기 → 200 `GET /ledger`의 답. 열쇠 파일이 없으면 409 `bad_state` + `key_code: "no_key"`, 접수를 못 풀면 `key_wrong`(입구를 부르지 않아요). 비밀번호가 틀리면 입구의 거절 그대로(`bad_credentials`). 로그 `slip_key_put`에는 결과 코드만. [설정] ⑧의 [이 PC 열쇠 맡기기](열쇠 `unescrowed`이고 `escrow_clash`일 때만 보이고, 누르면 "입구에 맡긴 열쇠를 이 PC 열쇠로 바꿔요…"를 한 번 물어요) **[전체 점검에서 더함 · 새 눈 I2]** |
| `GET /ledger/names` | `AdminGet` | `{"names": {"<kind>": [[ours, ledger]…]}, "lists": <장부 목록 4-3>, "lists_at", "needed": {"<kind>": [ours…]}}`. `needed`: 30일 안 접수의 경고에 있고 아직 이름표에 없는 우리 값 |
| `PUT /ledger/names/{kind}` | `AdminWrite` | 몸 `{"rows": [[ours, ledger]…]}` → 그 종류를 통째로 바꿔요(빠진 줄은 `deleted = 1`) → `{"n"}`. 기록 `ledger_names` |
| `POST /ledger/lists/fetch` | `AdminWrite` | 입구 `ledger_lists`를 바로 불러요 → `{"lists_at", "lists"}` |

- 화면 맨 위 알림(`notices`)에 더해요(개통실·관리자 화면만, 직원 화면에는 없어요): `ledger_stuck` "장부에 못 넣은 접수가 n건 있어요", `ledger_missing` "장부에 없는 칸이 있어요: …", `slip_key` "접수 열쇠 파일이 없어요. 관리자가 [설정] ⑧ 판매 장부 연결에서 [열쇠 다시 받기]를 눌러 주세요"(열쇠 `missing`) · "접수 열쇠가 맞지 않아요. 관리자가 [설정] ⑧ 판매 장부 연결에서 [열쇠 다시 받기]를 눌러 주세요"(`wrong`) · "접수 열쇠를 입구에 맡기지 못했어요. 관리자가 [설정] ⑧ 판매 장부 연결에서 [이 PC 열쇠 맡기기]를 눌러 주세요"(`unescrowed`이고 맡기기가 실패한 채일 때) 중 하나(누를 곳을 알려 주는 글, **[전체 점검에서 바꿈]**). `ledger_missing`의 … 은 연결할 때 본 빠진 칸 다음에, 최근 7일 동안 장부에 넣은 접수가 돌려받은 빠진 칸(연결 뒤 개통실이 지운 칸)을 겹치지 않게 이어 붙여요.

## 4. 출퇴근 입구에 더하는 기능

봉투·키·같은 `req`·실패 모양은 1약속 3장 그대로예요. 요청 본문은 어디에도 기록하지 않아요.

| 기능 | `free` | `noEpoch` | 본문 상한 |
|---|---|---|---|
| `ledger_set` | 아니요 | 아니요 | 기본(64KB) |
| `ledger_add` | 아니요 | 아니요 | 기본 |
| `ledger_lists` | 아니요 | 아니요 | 기본 |
| `vault_put` | 아니요 | 아니요 | 기본 |
| `vault_get` | **예** | **예** | 기본 |

서버의 `NO_EPOCH_OPS`에 `vault_get`을 더해요.

### 4-1. `ledger_set {admin_pin, book, tab}` **[바꿈: 설계 5-6 '장부 주소']**
설계는 서버가 장부 번호를 저장해 봉투마다 보내라고 했어요. 대신 **입구가 번호를 들고 있고, 관리자 비밀번호로만 바꿔요**. 키만 가진 누구도 다른 시트에 쓰게 할 수 없게요(설계 5-6 "입구가 아무 시트에나 쓰지 않게 할 장치").
1. `invAdmin_(c, admin_pin)`(틀림 세기·막기 그대로).
2. `book`: `/^[A-Za-z0-9_-]{25,80}$/`, `tab`: 1~50자 글. 아니면 `bad_request`.
3. `SpreadsheetApp.openById(book)` 실패 → `ledger_access`. `getSheetByName(tab)`이 없음 → `ledger_no_tab`.
4. 1번 줄 머리글을 읽어 꼭 칸(1-3 표의 '꼭')이 없으면 `ledger_shape` + `missing`.
5. B칸 확인: 2번 줄부터 B칸이 빈칸이 아닌 마지막 다섯 줄이 모두 `[0-9a-f]{8}` 꼴이 아니면 `ledger_shape` + `missing: ["줄 번호"]`(손님 줄이 없으면 건너뛰어요).
6. 속성 `inv:ledger` = `{"book","tab","at"}`.
→ `{"title": <스프레드시트 이름>, "cols": <머리글 칸 수>, "missing": [1-3 표의 꼭 아닌 칸 가운데 머리글에 없는 이름]}`.

### 4-2. `ledger_add {rid, row}`
`rid`: `[0-9a-f]{8}`, `row`: 1-3의 이름 → 값(0-1의 세 모양, 60칸까지). 아니면 `bad_request`.
① 같은 `req`의 처음 답 표시(`ok:<JSON>`)가 있으면 그것. `inv:ledger`가 없으면 `ledger_unset`.
② 스크립트 잠금을 **20초**까지 기다려요(못 잡으면 `ledger_busy`). 끝나면 꼭 놓아요.
③ 장부·탭 열기(실패는 4-1의 3과 같은 코드) → 1번 줄 머리글 → 이름 → 칸(0-1의 견주기, 1-3의 이름 하나 바꾸기). 꼭 칸이 없으면 `ledger_shape` + `missing`.
④ B칸 2번 줄부터 끝까지 한 번에 읽어 `rid`가 있으면 넣지 않고 `{row, missing: [], already: true}`. B칸에 **넣는 중 표시 `~rid`**가 있으면 그 줄이 `T`예요(⑤를 건너뛰고 ⑥에서 마저 채워요).
⑤ B칸이 빈칸이 아닌 마지막 줄 `L`(없으면 1). `L + 1`부터 표에 값이 있는 마지막 줄까지 50줄씩 읽어 **처음 빈 줄**이 `T`예요. 빈 줄 = 식 칸과 B칸을 빼고 모든 칸이 빈칸·거짓(체크 칸)이거나 우리가 쓸 값과 같은 줄(손으로 친 줄은 건너뛰어요). 없으면 값이 있는 마지막 줄 다음. `T`가 표 끝(`getMaxRows`)보다 크면 줄 하나를 더해요. 그다음 `T` 줄에 식이 하나도 없고 `L ≥ 2`이고 `L` 줄에 식이 있으면 `L` 줄의 서식(`PASTE_FORMAT`)과, **우리가 쓸 칸이 아닌 칸의** 식(R1C1 꼴 그대로)을 `T` 줄에 복사해요.
⑥ 차례: B칸 서식 `@` + 넣는 중 표시 `~rid` → `row`의 이름 가운데 머리글에 있는 칸의 값(**`T` 줄에 식이 있는 칸은 빼요.** 머리글에 없는 이름은 `missing`. 이어진 조각마다 `setValues`, 글 값이 이어진 칸에만 서식 `@`, 정수·날짜 칸은 서식을 건드리지 않아요. 날짜 값은 한국 날짜 0시의 `Date`. **글 값이 `=`·`+`·`-`·`@`로 시작하면 앞에 `'`를 붙여요**(시트가 식으로 읽지 않게. 손님 이름·메모에 이런 글이 와도 글 그대로 보여요)) → **마지막에** B칸 `rid`. 그래서 중간에 실패한 줄은 `already`가 되지 않고 다음에 마저 채워요.
⑦ `SpreadsheetApp.flush()` 뒤 `T` 줄 B칸을 다시 읽어 `rid`면 끝. 아니면 B칸 전체에서 `rid`를 찾아 그 줄 번호를 답해요. 어디에도 없으면 ④부터 한 번 더 하고, 그래도 없으면 `ledger_busy`. ③~⑦에서 시트가 던진 오류(약속 코드가 아닌 것)는 `ledger_busy`이고, 그 오류 글(장부 번호가 들어 있어요)은 기록하지 않아요(4-1의 3~5, 4-3도 같아요).
⑧ `invMark_(c, 'ok:' + JSON)` → `{row, missing, already: false}`.

### 4-3. `ledger_lists {}`
`inv:ledger`의 장부에서 정해 둔 목록 칸만 읽어요(`INV_LEDGER_LISTS_` 표). '굳폰'·마감장부·날짜 탭·'직원목록'은 읽지 않아요.
→ ```{"lists": {"plans": {"heads": [7개], "cols": [[값…]×7]}, "devices": [[열쇠, 짧은 이름]…], "agencies": [[통신사, 대리점]…]}, "at": ms}```
| 이름 | 탭 · 칸 | 모양 |
|---|---|---|
| `plans` | '요금제' E:K | 칸마다 1번 줄 글(`heads`)과 2번 줄부터 빈칸 아닌 값(앞뒤 빈칸 뺌, 차례대로, 같은 값은 처음 것만) |
| `devices` | '요금제' M:N | 2번 줄부터 M이 빈칸이 아닌 `[M, N]` |
| `agencies` | '계산' B:C | 2번 줄부터 둘 다 빈칸이 아닌 `[B, C]`, 같은 짝은 처음 것만 |
칸 글자는 **[설치 때 확인]**: 서버 PC 클로드가 진짜 장부를 읽기만 해서 맞으면 그대로, 다르면 `INV_LEDGER_LISTS_` 한 줄만 고쳐요. 탭이 없으면 그 목록은 빈 것이에요(실패 아님).

### 4-4. `vault_put {k, admin_pin?}` · `vault_get {admin_pin}`
- `vault_put`: `k` = base64(32바이트, 44자). 속성 `inv:vault`가 없으면 써요. 같으면 그대로. 다르면 `vault_exists`. → `{"stored": true}`. 다를 때 `admin_pin`이 오면 관리자 비밀번호를 확인하고(틀림은 `bad_admin_pin`, 관리자 틀림으로 세요) 바꿔 맡겨요. 밀려난 열쇠는 속성 `inv:vault_old`(열쇠 목록 JSON, 새것 먼저, 같은 것은 한 번, 10벌까지. 새로 맡기는 열쇠는 목록에서 빼요)에 쌓아요 **[새 눈 I2: 바꿔 맡기기를 거듭해도 처음 열쇠를 잃지 않게]** → `{"stored": true, "replaced": true}`. 옛 설치·시험이 남긴 열쇠 때문에 새 서버가 영영 못 맡기는 길을 푸는 문이에요 **[전체 점검에서 더함]**.
- `vault_get`: `invAdmin_(c, admin_pin)` → `inv:vault`가 없으면 `no_vault` → `{"k"}`. 옛 열쇠가 있으면 `{"k", "old": [...]}`(새것 먼저). 서버는 `old`가 없으면 빈 목록으로 읽어요 **[새 눈 I2]**.

### 4-5. 실패 코드와 글(`INV_MSG_`에 더함)
| 코드 | 글 |
|---|---|
| `ledger_unset` | 아직 판매 장부가 연결되지 않았어요. |
| `ledger_access` | 판매 장부를 열 수 없어요. 출퇴근 스크립트 계정에 장부 편집 권한이 있어야 해요. |
| `ledger_no_tab` | 판매 장부에 그 탭이 없어요. |
| `ledger_shape` | 판매 장부의 칸이 약속과 달라요. |
| `ledger_busy` | 판매 장부가 바빠요. 잠깐 뒤 다시 넣어요. |
| `vault_exists` | 이미 다른 열쇠가 맡겨져 있어요. |
| `no_vault` | 맡긴 열쇠가 없어요. |

서버의 입구 부르기는 이 코드들을 `Refused`(연결 상태 `ok`)로 받아요(지금 규칙 그대로).

### 4-6. 알림(`INV_ALERT_`에 더함)
| 코드 | 글 | 하루 상한 | 서버가 보냄 | 칸 |
|---|---|---|---|---|
| `ledger_stuck` | 판매 접수: 장부에 10분 넘게 못 넣은 접수가 {n}건 있어요. 재고 PC [접수]를 봐 주세요. | 3 | 예 | `n` |

## 5. 서버 실패 코드(`Code`에 더함)
| 코드 | HTTP | 글 |
|---|---|---|
| `slip_bad` | 400 | (칸마다 화면 글. 기본 "접수 내용을 확인해 주세요") |
| `slip_dup` | 409 | 이미 접수된 일련번호예요. 개통실에 카톡으로 알려 주세요 |
| `slip_key_missing` | 503 | 접수 열쇠가 없어요. 관리자에게 알려 주세요 |
| `ledger_not_set` | 409 | 판매 장부가 아직 연결되지 않았어요 (`POST ledger/lists/fetch`가 장부 없이 불릴 때) |

입구 거절을 화면으로: `PUT ledger`에서 `bad_admin_pin`·`admin_locked`·`weak_admin_pin`은 지금 `door_to_api` 그대로, `ledger_access`·`ledger_no_tab`·`ledger_shape`는 409 `bad_state`에 `door_code`와 `missing`을 붙여요. 입구가 안 되면 503 `attendance_down`.

## 6. 화면 파일

### 6-1. 같은 바이트 파일 `slip-fields.js`(PC → 앱으로 복사, `sync-sales-calc.sh` 목록에 더함)
순수 모듈(DOM 없음). 내보내는 것:
- `SLIP_FIELDS`: 접수 칸 표(`{id, label, kind, group, req?, max?, opts?, ph?}`), 칸 `id`는 1-1의 `cust.*`·`deal.*` 이름.
- `CUST_KINDS = ['개인','미성년자','법인']`, `PREV_CARS = ['SK','KT','LG','알뜰']`, `USIM_KINDS = ['eSIM','기존']`.
- `normSerial(s) → string`, `phoneShape(s) → string|null`(1-3의 꼴), `rrnOk(s, corp) → bool`, `mask(kind, s) → string`(1-5).
- `check(body) → {field, msg} | null`: 1-1 '서버가 보는 것'의 3·4번에서 처음 걸린 것(서버와 같은 차례·같은 글). 정답은 서버와 화면이 함께 읽는 `inventory/server/pc/test/slip-check.json`이에요.
- `saleOf(D, S, Q, QW) → sale | null`: 1-1의 `sale`(모바일·세컨 `Q.cur`, 유선 `QW.cur` + `wcar`·`color`). 견적이 없으면 `null`.
- `summary(body) → [[칸 이름, 보이는 값]…]`: [접수 확정] 전 마지막 확인 한 장(설계 5-2)의 줄(가리지 않은 값, 화면에만).
- `carShort(sale) → string`(2-5 대리점 목록의 열쇠 = 1-3 표의 통신사 짧은 글), `serialText(ans) → string`(2-4 답 → 일련번호 칸 아래 한 줄), `ledgerText(ledger) → string`(1-2 `ledger` → 접수 결과의 장부 상태 글). **[PC 계획 C Task 3에서 더함]**

### 6-2. 화면 규칙
- 접수 칸의 값은 메모리에만 있어요. `localStorage`·`sessionStorage`·앱 보내기 대기·파일 어디에도 두지 않아요. [같은 손님으로 다음 상품]이 남기는 손님 칸도 메모리이고, [새 상담]·로그아웃·창 닫기·30분 동안 입력 없음이면 지워요(설계 5-2).
- 서버에 연결이 안 되면 [접수]를 막고 "서버에 연결된 뒤 접수할 수 있어요"를 보여요. 입력한 값은 그대로 둬요.
- 답을 못 받으면(연결 끊김·기한) 같은 `req`로 다시 보낼 수 있는 [다시 보내기]를 보여요. 값을 고치면 새 `req`예요.
- 고치기·취소 단추는 어디에도 없어요.
