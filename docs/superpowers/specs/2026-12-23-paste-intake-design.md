# 붙여넣기로 바로 되는 입고 — 설계와 약속 (2026-12-23)

사장님 요청(2026-12-22): "시트나 바코드문구나 이렇게 복사해서 쉽게 붙여넣어도 작업이 진행되게 편의사항을 모두
고려해주세요. 실무자가 최대한 손안대는게 핵심이에요." 같이 주신 그림 둘: 개통실에서 `모델코드-용량  색  일련번호` 줄을
카톡으로 보내는 화면("이런식으로 그대로 붙여넣어도 웬만한거 다 인식하고"), 상자 라벨 사진의 바코드를 모두 읽어 입고
목록에 넣는 [사진으로 입고] 설명.

이 문서는 설계이면서 서버 · PC · 앱이 같이 지키는 약속이에요. 다른 문서와 다르면 이 문서가 맞아요.
글자 그대로 따라야 하는 화면 글은 큰따옴표로 적었어요.

## 1. 바라는 모습

1. 매장 직원이 PC [입고하기]를 열어요. 커서가 이미 큰 칸에 있어요.
2. 시트 · 카톡 · 폰클에서 복사한 글을 그대로 붙여요(Ctrl+V). 버튼을 누르지 않아도 바로 목록이 돼요.
   바코드 찍개로 상자를 찍어도, 라벨 사진을 끌어다 놓거나 붙여도 같은 목록에 들어가요.
3. 모델 · 색 · 통신사 · 거래처는 글과 바코드에서 저절로 채워져요. 처음 보는 이름이나 상품 바코드만 한 번 골라요.
   다음부터는 저절로예요.
4. [입고 완료]를 눌러요(Ctrl+Enter). 확인 대기로 가고, 개통실이 지금처럼 [확인]해요.

### 지키는 것

- 넣기 전에 목록을 보고 [입고 완료]를 누르는 것은 그대로예요. 붙여 넣은 것만으로 저장되는 것은 없어요.
- 못 읽은 줄 · 뺀 번호는 까닭과 함께 보여요. 조용히 빠지는 것이 없어요.
- 헷갈리는 것은 막지 않고 알려만 줘요(노란 글). 막는 것은 서버가 받지 않는 것뿐이에요.
- 직원 화면에 입고가 · 출고가 · 결제는 하나도 안 나가요.
- 사진은 그 PC 밖으로 나가지 않아요. 바코드 값만 서버로 가요.
- 개통실 사람이 넣은 묶음은 지금처럼 본인이 확인하지 못해요(다른 개통실 사람이나 관리자가 해요).
- 폰 앱의 찍는 화면 · 사진에서 읽기 · 손으로 넣은 번호의 규칙(한 번 더 치기 · 라벨 사진)은 그대로예요.

### 이번에 안 하는 것

- 사진 글씨(모델명 · 색)를 PC에서 읽기. 바코드만 읽어요(글씨는 폰 앱이 해요).
- 붙인 라벨 사진을 묶음의 증거 사진으로 올리기.
- 카톡 방을 저절로 읽기.

## 2. 글 읽기 (`pc/paste-read.js`, 만들어 둠)

PC 정본이고 앱은 같은 바이트를 써요(`scripts/sync-sales-calc.sh`). 화면 · 서버를 부르지 않아요.

| 함수 | 하는 일 |
|---|---|
| `readStock(text, {names, suppliers, places})` | 붙인 글 → `{rows, bad, dup, cut, tracking, said}` |
| `scan(line)` · `pair(items)` | 찍개로 찍은 한 줄 → 폰 · 상품 바코드 · 안 쓰는 것, 찍은 차례 → 폰 목록 |
| `numbersIn(text, opt)` · `oneNumber(text, opt)` | 번호 칸에 붙인 글 → 번호들 · 번호 하나 |
| `splitCustomer(text)` | 손님 글 → `{values, rest}` |

`rows`의 한 줄: `{line, brand, number, raw, format, code, gtin, name, carrier, defect, cost, supplier, place, note, doubt[]}`.
`bad`의 까닭: `length` · `none` · `out`. 규칙과 예는 `pc/test/paste-read.test.mjs`에 있어요. 번호 규칙은 core
`number_of`와 같은 정답 파일(`pc/test/paste-number.json`)로 같이 시험해요.

## 3. 서버

### 3-1. DB 판 9

판 8에 더하기만 해요. 끝에 전체 백업 표시(`FULL_AFTER_SCHEMA` = `'9'`)를 남겨요.

```sql
ALTER TABLE units ADD COLUMN via TEXT;       -- 들어온 길: 'paste' · 'scan' · 'photo' · 'typed'. NULL = 폰 앱의 찍는 화면
ALTER TABLE units ADD COLUMN name_text TEXT; -- 같이 붙여 넣은 모델 글(받은 그대로, 120자까지)
ALTER TABLE units ADD COLUMN name_key TEXT;  -- name_text를 다듬은 열쇠(3-2의 key_of)
CREATE INDEX units_name_key ON units(name_key) WHERE name_key IS NOT NULL;
CREATE INDEX units_gtin ON units(gtin) WHERE gtin IS NOT NULL;
CREATE TABLE model_texts (                   -- 사람이 골라 준 모델 글 → 모델
  key        TEXT PRIMARY KEY,               -- 다듬은 글
  text       TEXT NOT NULL,                  -- 처음 본 글 그대로
  model_id   INTEGER NOT NULL REFERENCES models(model_id),
  by_name TEXT, by_gen TEXT, by_role TEXT, by_display TEXT,
  at         INTEGER NOT NULL,
  chg        INTEGER NOT NULL DEFAULT 0,
  deleted    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX model_texts_model ON model_texts(model_id);
```

`model_texts`는 바뀜 번호 표예요(`TRACKED_V9`, `tracked()`에 이어 붙이기). `via`의 값은 서버 코드가 검사해요.

### 3-2. 모델 글 맞추기 (`src/intake/names.rs`)

- `key_of(text)`: NFC → 대문자 → 빈칸 · `-` · `_` · `/` · `·` · 괄호 · 쉼표를 뺀 글. 빈 글이면 열쇠가 없어요.
- `split_name(text) -> {model, colour, capacity}`: 색 낱말과 용량 낱말을 떼어 내요. `units.app_model`에 넣어서 묶음
  화면 · [이름 붙이기] · 앱이 지금 있는 모양 그대로 보여 주고 채워 줘요.
- `rememberable(text)`: 색 · 용량 낱말을 뺀 뒤에도 숫자나 모델 낱말이 남는 글만 참이에요. "실버"만 있는 글, 인사말은
  기억하지 않아요.
- `Table::load(conn)`은 모델 표를 한 번 읽어 둬요(한 요청에 한 번). `resolve`의 차례:
  1. `models::find_by_keys`(gtin → label_key → code). `how` = 그 열쇠 이름.
  2. `model_texts`의 열쇠가 똑같은 것. `how` = `text`. 기억한 뒤에 글과 똑같은 모델이 표에 생겼으면 고르지 않고 둘 가운데 물어요.
  3. 모델 표의 이름. `how` = `name`.
  4. 같은 gtin · 코드(한 색) · 글 열쇠를 가진 폰 가운데 모델이 있는 가장 새 것(반려한 것은 빼고 90일 안). `how` = `recent`.
     글은 세대 · 용량 · 색을 다 말한 것만이에요: `UIP17PR-256 1`을 실버로 골랐다고 다음 딥 블루까지 실버가 되면 안 돼요.
  5. 없으면 `null`과 후보.
- 모델 표 이름으로 맞추기:
  - 폰클 이름은 `UIP17PR-256 (아이폰 17 프로 256G)`, `SM-S942N_256G` 같은 모양이에요. 괄호 앞 코드만 와도, 괄호 안 한글만
    와도, 이름 전체가 와도, 펫네임 + 용량이 와도 맞아야 해요.
  - 코드는 가장 긴 것이 이겨요. 코드 바로 뒤에 숫자나 글자가 더 이어지면 그 모델이 아니에요(`IP17P`는 `IP17PM`이 아니에요).
    다만 갤럭시 소매 코드처럼 용량 · 색 글자가 이어지는 모양(`SM-S942NZKEKOO`)은 앞 코드로 봐요.
  - 한글 · 영어 이름은 낱말로 견줘요: 아이폰 = iphone = IP, 프로 = pro, 프로맥스 = 프맥 = PM = pro max, 플러스 = plus = +,
    울트라 = ultra, 에어 = air, 미니 = mini, 폴드 = fold, 플립 = flip, 엣지 = edge, FE, e, 갤럭시 = galaxy, 용량은 128 · 256 ·
    512 · 1T(= 1TB · 1024) 뒤의 G · GB · 기가. **글에 있는 갈래 낱말(프로 · 맥스 · 플러스 …)이 표에 없거나 표에 있는 갈래
    낱말이 글에 없으면 같은 모델이 아니에요.** 용량이 글에 없으면 저절로 고르지 않고 후보로만 줘요(그 이름에 용량이 하나뿐이어도).
    색 · 용량을 사이에 두고 세대와 떨어져 있는 갈래(`S26 256 블랙 플러스`)는 요금제나 같이 온 다른 물건의 말일 수도 있어서 저절로
    고르지 않아요. 갈래를 넣은 모델(S26+)과 뺀 모델(S26)을 둘 다 후보로 줘요.
    세대가 아닌 맨숫자(대수 `… 블랙 1` · 차례 번호 `12 S26 …` · 램 `12/256`)는 덧말이에요. 처음 한 번은 묻고, 고르면 기억해요.
  - 이름이 하나로 정해지면 남은 낱말로 색을 찾아요: 똑같은 색 → 한글 · 영어 같은 뜻(블랙 = black = 검정 …) → 그 모델 색
    가운데 하나에만 들어 있는 낱말(오렌지 → 코스믹 오렌지). 색 낱말이 없거나 둘 이상이면 저절로 고르지 않아요. 하나뿐이어도 다른
    색이 섞인 색(실버 → 실버블루)이면 물어요.
  - 이름은 맞는데 그 색이 표에 없거나, 용량과 색을 말한 글인데 이름이 표에 없으면 `suggest`에 `{model_name, colour}`를 줘요.
    `model_name`에는 색을 넣지 않아요. 표에 이미 있는 모델이면 권하지 않고 후보로 줘요.
- 후보는 8개까지, 이름이 맞은 것 먼저, 그다음 최근에 들어온 것 차례예요.
- 맞춘 모델이나 글의 종류가 번호와 어긋나면(아이폰 번호에 갤럭시 모델) `kind_warn`이 참이고, 저절로 고르지 않아요: `model` · `how` ·
  `group` · `suggest`는 비고 찾은 모델은 첫 후보예요. 모델의 갈래는 이름 글로만 봐요. 모르면 거짓이에요.

### 3-3. `GET /pc/api/intake/lists` (직원 · 개통실 · 관리자)

```json
{ "role": "staff", "suppliers": [{"supplier_id":1,"name":"…","default_carrier":"SKT"}],
  "carriers": ["SKT","KT","LG U+","자급제"], "receive_methods": ["parcel","quick","direct","other"],
  "places": [{"place_id":1,"name":"…"}],
  "work": {"working":true,"place_id":1,"place_name":"…"},
  "default_place_id": null,
  "names": ["UIP17PR-256 (아이폰 17 프로 256G)"] }
```

거래처 · 위치는 쓰는 것만, `receive_methods`는 지금 `/pc/api/lists`와 같은 글 목록이에요(화면 글은 `receiveMethodText`). `work`는 직원만 있고(`work::sure` + `work::view`), 개통실 · 관리자는 `null`이며
`default_place_id`(`work::default_place_id`, 관리자는 본점)가 있어요. `names`는 살아 있는 모델명과 펫네임이에요. 값(출고가)은 없어요.

### 3-4. `POST /pc/api/intake/read` (읽기로 쳐요 · 쓰기 멈춤에도 돼요)

`{"rows":[{"brand","number","raw","format","gtin","gtin_doubt","code","code_one_colour","name"}]}` 1~500줄(뒤의 여섯은 없어도
돼요, `name` 120자까지) → 같은 차례의

```json
{ "rows": [{ "brand":"apple","number":"QW3RT5YU8P","verdict":"new","message":null,
  "where":null, "group":"text:UIP17PR256실버",
  "model":{"model_id":7,"model_name":"…","pet_name":"…","colour":"실버","capacity":"256G"},
  "how":"name", "candidates":[], "suggest":null, "kind_warn":false }] }
```

- `verdict` · `message` · `where`는 지금의 `judge` 그대로예요. 직원에게도 같은 글이에요(값은 없어요).
- `kind_warn`이 참이면 모델은 비어 있고, 까닭이 `message`에 와요("번호는 아이폰인데 같이 온 모델은 갤럭시예요. 모델을 확인해 주세요",
  반대도. 예전에 나갔거나 반려된 번호면 그 글 뒤에 ` · `로 이어요). 못 넣는 번호는 못 넣는 까닭만 와요.
- `group`: 한 번 고르면 같이 바뀌는 묶음 이름. `gtin:<13자리>`(의심이 아닐 때) → `code:<코드>`(한 색) → `text:<글 열쇠>`(기억할 만한
  글) → `null`.
- 관찰 기록(`observe`)은 남기지 않아요.

### 3-5. `GET /pc/api/intake/models?q=` (직원 · 개통실 · 관리자)

`{"models":[{model_id, model_name, pet_name, colour, capacity}]}` 50개까지. 낱말마다 모델명 · 펫네임 · 용량 · 색 가운데 하나에 있어야
해요(지금 `models::search`의 규칙). 낱말은 앞에서부터 8개, 낱말마다 앞 120자만 봐요(너무 긴 글은 빈 목록). `q`가 비면 최근에 들어온
차례예요. 값은 없어요.

### 3-6. `POST /pc/api/intake/photo` (읽기로 쳐요)

`{"photos":[[{"raw","format","bbox":[x0,y0,x1,y1]}]]}` 사진 20장까지, 사진마다 바코드 200개까지, `raw` 200자까지. `format`은 core의
이름(`CODE_128` · `EAN_13` · `DATA_MATRIX` · `QR_CODE` …)이에요. core `analyze_photos`로 폰마다 묶어

`{"rows":[{brand, number, raw, format, gtin, gtin_doubt, code, code_one_colour}], "skipped":{"imei":n,"other":n}}`

- 한 장에 폰이 둘 이상이고 상품 바코드 수가 폰 수와 다르면 그 사진의 `gtin`은 모두 `gtin_doubt`예요.
- 수가 맞아도 짝의 모양이 이상하면 그 사진의 `gtin`은 모두 `gtin_doubt`예요: 번호에서 상품 바코드까지의 방향 · 거리가 같은 회사
  폰끼리 다르거나(하나씩 못 읽음 · 거꾸로 놓은 상자), 상품 바코드가 옆 상자 쪽에 있을 때예요(진짜 라벨은 번호의 오른쪽 위. 사진 끝이
  잘려 한 칸씩 밀리면 왼쪽 위나 오른쪽 아래예요). 폰이 여럿인 사진에서 네모 코드로만 읽힌 번호는 그 폰의 것만 의심이에요.
- 의심인 `gtin`은 모델을 찾거나 기억하는 데 쓰지 않아요.
- 줄은 그대로 3-4에 보낼 수 있는 모양이에요.

### 3-7. `POST /pc/api/intake` (쓰기 · 직원 · 개통실 · 관리자)

```json
{ "batch_id":"<uuid v4>", "supplier_id":1, "supplier_name":null, "receive_method":"parcel",
  "tracking_no":null, "note":null, "place_id":null, "place_reason":null, "rebind":["gtin:8806…"],
  "units":[{ "brand","number","via","raw","format","gtin","gtin_doubt","code","code_one_colour","name",
             "model_id", "picked", "new_model", "carrier","defect","note","cost" }] }
```

- 모르는 칸은 무시하고, 글 길이 · 번호 · 통신사 · 거래처 규칙은 지금 등록(`body.rs` · `register.rs`)과 같아요. `via`는 네 값 가운데
  하나(꼭), 대수는 서버가 세고(`declared_count` = 줄 수), 등록 시각은 서버 시각이에요. `raw`가 있으면 `read_how` = `auto`(사진이면
  `photo`), 없으면 `manual`이에요.
- 사람 · 매장: 직원은 오늘 근무 매장(`work::sure`)이에요. 다른 매장을 고르면 `place_reason`이 꼭 있어야 하고 `place_changed`가
  붙어요. 출근 전이면 409 `not_working`, 매장 짝이 없으면 409 `place_unmapped`, 출퇴근을 못 물으면 503 `attendance_down`(지금 글
  그대로). 개통실 · 관리자는 `place_id`가 꼭 있어야 해요. 관리자는 `reg_role` `office` · 이름 `관리자` · `reg_gen` 빈 글이에요.
  시험하는 사람이면 지금 앱 등록처럼 시험 묶음이에요.
- 모델: `model_id`(살아 있는 모델) → 없으면 3-2로 찾은 것. `new_model`(`{model_name, colour, pet_name, capacity, kind}`)은
  개통실 · 관리자만 돼요(직원이 보내면 400). 같은 새 모델은 한 번만 만들어요(`find_or_create_model`). 모델명은 있는데 적어 준 용량이
  다르면 400이에요(`units[i].new_model`, 글은 "이미 있는 모델명이에요: … 모델명에 용량을 같이 적어 주세요").
- 기억하기: 개통실 · 관리자가 고른 줄(`picked`: 참)은 그 폰의 열쇠와 글을 그 모델에 붙여요. 이미 다른 모델에 붙은 것은 `rebind`에
  그 `group`이 있을 때만 바꿔요. 직원이 고른 줄은 그 폰의 모델만 정하고, 붙이는 것은 개통실의 [확인] 때예요(3-8).
- 저절로 기억하는 글은 세대 · 용량 · 색을 다 말하고 그 말이 고른 모델과 같은 것만이에요. 이름 · 색이 다른 글은 `rebind`에 있을 때만
  기억해요. 빠진 말이 있거나 모르는 말(사람 이름 · 동네 · 매장)이 남은 글은 `rebind`에 있어도 기억하지 않고 폰마다 물어요.
- `cost`는 개통실 · 관리자 것만 쓰고(0~100,000,000, `cost_set` 기록), 직원 것은 버려요.
- 답: 지금 등록 답 + `{"state":"pending","can_confirm":bool}`. 같은 `batch_id`면 처음 답이에요. 막힌 번호가 있으면 409
  `batch_blocked` + `units`(아무것도 안 넣어요).
- 앱 판 칸(`app_version`)에는 `pc`를 적어요.

### 3-8. [확인] · [이름 붙이기]가 같이 하는 일

- `pc/naming.rs unit_keys`: 기억할 만한 `name_text`가 있으면 `("text", key)`가 뒤에 붙어요. `bind_keys`는 `text`를 `model_texts`에
  적어요(다른 모델에 붙어 있으면 지금처럼 409 `key_bound`로 물어요. 글은 "이 글은 지금 … 바꿀까요?"). 같은 묶음의 같은 글도 같이 붙어요
  (3-7처럼 기억해도 되는 글만. 사람이 이미 이름을 붙인 폰은 그대로예요).
- `[확인]`(`batches::confirm`): `via`가 있는 폰 가운데 모델이 정해진 것의 열쇠 · 글이 아직 아무 데도 안 붙었으면 그 모델에
  붙여요. 묶음 안에서 같은 열쇠가 서로 다른 모델이면 그 열쇠는 건너뛰어요. 이미 다른 모델에 붙은 것도 건너뛰어요.
- 폰 한 대 답(`unit_json`)에 `via` · `name_text`를 더해요. 묶음 화면은 사진 칸에 "붙여넣음" · "찍개로 찍음" · "사진 바코드" · "직접 침"을
  보여 줘서 사진이 없는 까닭을 알 수 있어요.
- [모델 표]의 열쇠 목록(`GET /models/{id}/keys`)에 기억한 글도 나와요(`kind`: `text`).
- `POST /pc/api/model-keys/forget` `{kind, key}`(개통실 · 관리자) → `{model_id, forgot_keys:[{kind, key}]}`: 잘못 기억한 바코드나
  글을 잊고 다음부터 다시 물어요. `kind`는 `gtin` · `label_key` · `code` · `text`이고, `text`의 `key`는 받은 글이어도 돼요. 기억하고 있지
  않으면 404예요. 잊은 것은 그 뒤에 들어온 폰을 고르거나 [확인]할 때, 또는 [이름 붙이기]로만 다시 배워요: 앞의 폰은 90일 안의 같은
  것으로도 안 쳐요.
- [반려] · [빼기]: `via`가 있는 폰이 그 묶음에서 가르친 것(고르기 · [이름 붙이기] · [확인])은 위와 같이 잊어요. 묶음에 남은 폰이 같은
  모델이거나 다른 묶음이 가르친 것은 그대로예요.

### 3-9. 앱에서 오는 폰 (`/api/v1/batches` · `/api/v1/check`)

폰 한 대에 `via`(`paste`만) · `name_text`(120자까지)를 받아요. 없으면 지금과 같아요. 모델은 3-2로 찾아요. 앱에 가는 답의 모양은 그대로예요.

### 3-10. 화면 파일

`paste-read.js` · `view-intake.js` · `barcode.js` · `barcode-worker.js` · `zxing-reader.js` · `zxing-share.js` · `zxing_reader.wasm`(`application/wasm`) ·
`zxing-LICENSE.txt`(`text/plain; charset=utf-8`)를 `files.rs`에 올려요. `barcode-worker.js`만 CSP가 달라요:
`default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; frame-ancestors 'none'`. 화면(`index.html`)의 CSP는 그대로예요.

## 4. PC 화면

### 4-1. [입고하기] (`view-intake.js`, 주소 `#intake`)

메뉴: 직원은 [상담] · [입고하기] · [내 접수], 개통실 · 관리자는 [입고] 묶음의 첫째예요.

위에서 아래로:

1. **큰 칸** `#intake-text`. 열면 커서가 있어요. 흐린 글 "여기에 붙여넣기(Ctrl+V) · 바코드 찍기 · 라벨 사진 끌어다 놓기".
   붙이면 바로 읽고 칸을 비워요. 사람이 친 글은 Enter로 읽어요(찍개는 Enter까지 쳐요). 옆에 [사진에서 읽기] · [비우기].
2. **거래처 · 통신사 · 받은 방법 · 매장** 한 줄. 거래처는 글에서 찾은 것 → 지난번에 쓴 것(이 PC의 이 사람). 통신사는 줄에 적힌 것 →
   고른 것 → 거래처의 기본 통신사 → 지난번 것. 직원의 매장은 오늘 근무 매장이 글로 보이고 [매장이 달라요]로만 바꿔요(사유 꼭).
   운송장 번호는 글에서 찾으면 저절로, 아니면 [더 적기] 안에 있어요(운송장 · 비고).
3. **골라 주세요** (모르는 이름 · 상품 바코드가 있을 때만): 묶음(`group`)마다 한 줄. 붙인 글이나 바코드, 몇 대인지, 후보 단추들,
   찾기 칸, 개통실 · 관리자는 [새 모델 만들기](`suggest` · `split_name`으로 채워 둠). 한 번 고르면 같은 묶음이 모두 바뀌어요.
   직원에게는 "안 골라도 돼요. 개통실이 확인할 때 정해요"라고 알려요.
4. **목록**: 번호 · 모델과 색 · 통신사 · 알림 · [빼기]. 모델을 누르면 바꿀 수 있어요. 저절로 맞춘 모델을 바꾸면 "다음부터도 이 모델로
   할까요?"를 물어요([이번만] · [다음부터도], 개통실 · 관리자만. `rebind`에 넣어요).
   - 이미 재고에 있는 번호는 흐리게 두고 까닭을 보여 주고 대수에서 빼요. 버튼은 "입고 완료 (9대)", 옆에 "3대는 빼고 넣어요 · 이미 재고에
     있어요".
   - 노란 글: 앞의 0을 채움 "앞의 0이 빠진 것 같아 채웠어요", 금액일 수도 "금액일 수도 있어요. 번호가 맞나요?", 위 줄 모델로 봄 "위 줄 모델로
     봤어요", 직접 친 번호 "직접 친 번호예요. 한 번 더 봐 주세요", 번호와 모델이 어긋남 "번호는 아이폰인데 모델은 갤럭시예요"(반대도).
   - 예전에 나갔거나 반려된 번호는 지금 글 그대로 보여 주고 막지 않아요.
5. **못 읽은 줄**: 줄 글과 까닭("자릿수가 달라요" · "번호가 없어요" · "이미 나간 폰이에요"), [지우기]. 글에 적힌 대수와 읽은 대수가 다르면
   "글에는 12대라고 적혀 있는데 11대를 읽었어요".
6. **[입고 완료 (n대)]** (Ctrl+Enter). 거래처 · 통신사가 비면 그 칸으로 커서를 옮기고 까닭을 말해요. 한 번에 여러 거래처 · 매장이 섞여
   있으면 거래처와 매장마다 묶음 하나씩 넣어요.
7. **결과**: "○○ 12대 · △△점 — 확인 대기에 들어갔어요". 개통실 · 관리자는 [묶음 보기], 직원은 "개통실이 확인하면 재고가 돼요". 목록은 비고
   큰 칸에 커서가 돌아가서 바로 다음 것을 붙일 수 있어요. 못 넣은 묶음은 목록에 그대로 남고 까닭이 보여요.

움직임:

- **모델 먼저 고르기**: [모델 고정]을 눌러 고르거나 큰 칸에 모델 이름만 치고 Enter를 누르면 그 뒤에 찍거나 붙인, 제 모델이 없는 번호에
  그 모델이 붙어요. 고정한 모델은 칩으로 보이고 ✕로 풀어요.
- **찍개**: 일련번호 → 목록에, 상품 바코드 → `pair` 규칙으로 앞이나 뒤의 번호에, IMEI → 빼고 "IMEI는 넣지 않아요"라고 잠깐 알려요. 같은 번호를
  또 찍으면 그 줄이 반짝이고 "이미 목록에 있어요".
- **사진**: 고르기 · 끌어다 놓기 · 그림 붙이기. 읽는 동안 "사진 3장에서 바코드를 읽고 있어요", 다 읽으면 "8대를 읽었어요", 하나도 없으면
  "바코드를 못 읽었어요. 상자 앞에서 더 가까이, 흔들리지 않게 찍어 주세요".
- **놓치지 않기**: 목록은 다른 화면에 다녀와도, 새로 고쳐도 남아요(`sessionStorage`, 사람마다. 로그아웃하면 지워요. 손님 정보는 없어요).
  보내는 중에는 두 번 눌리지 않고, 답을 못 받으면 같은 `batch_id`로 다시 보내요(두 번 들어가지 않아요).

### 4-2. 어디서나 붙이기 · 찍기

글 칸이 아닌 곳에서 Ctrl+V를 하거나 찍개로 찍으면(글쇠 사이 50ms 안 · 7자 이상 · Enter):

- 번호가 없으면 아무 일도 안 해요.
- 개통실 · 관리자: 번호가 모두 서버에 있는 번호면 [번호 찾기], 아니면 [입고하기]. 직원: [입고하기].
- 창(대화 상자)이 떠 있거나 [상담] · 접수를 적는 중이면 아무 일도 안 해요. 찍개의 Enter가 눌러 둔 단추를 누르지 않게 막아요.

### 4-3. 번호 칸

[번호 찾기] · 접수 일련번호 · [원가 대기] 붙여넣기 · 재고 찾기가 `numbersIn` · `oneNumber` · `readStock`을 써요. 줄을 통째로 붙여도, 바코드 원문을
찍어도 번호만 남아요. [원가 대기]는 열 차례와 머리줄에 상관없이 번호와 입고가를 찾아요(지금 두 칸 모양도 그대로 돼요).

### 4-4. 접수의 손님 정보

손님 이름 · 전화 · 주민번호 · 주소 · 대리인 · 계좌 칸 어디에든 두 가지 넘는 정보가 든 글을 붙이면 칸마다 나눠 넣어요.
- 이미 적힌 칸은 바꾸지 않아요. 알림 하나: "이름 · 전화 · 주민번호를 나눠 넣었어요" + [되돌리기]. 못 넣은 글이 있으면 "이 글은 못 넣었어요: …",
  이미 적혀 있어 안 넣은 칸이 있으면 "주소는 이미 적혀 있어서 그대로 뒀어요".
- 한 가지뿐인 글은 지금처럼 그 칸에 그대로 들어가요.
- 붙인 글은 어디에도 적어 두지 않고(기록 · 저장소 · 오류 글), 서버로도 안 가요.

### 4-5. 사진 바코드 (`barcode.js` · `barcode-worker.js`)

화면은 `barcode.js`의 `readPhotos(files, { onProgress(done, total) }) → { photos: [[{raw, format, bbox}]], failed: [{ name, why }] }`만
불러요(`photos`는 읽은 사진마다 한 목록, 바코드가 없으면 빈 목록). zxing-wasm 3.1.7(MIT) 읽기 전용. 모듈 Worker 하나를 처음 쓸 때 띄워요. 사진마다: 전체 → 짧은 변이 1,200보다 작으면 2배로 키워 한 번 더 →
긴 변이 3,000보다 크면 겹치는 조각으로 나눠 한 번 더. 같은 값 · 같은 자리는 한 번만 남겨요. 결과는 `{raw, format, bbox}`(사진 좌표)이고
3-6으로 보내요. 한 장에 20초를 넘으면 그 장은 그만두고 까닭을 말해요.

## 5. 앱

1. [입고] 1/3과 2/3에 **[붙여넣기]**: 누르면 클립보드를 한 번 읽어(boxscan `read_clipboard`) `readStock`으로 읽고, "12대를 읽었어요"와 못 읽은
   줄을 보여 주는 창에서 [넣기]. 클립보드가 비었거나 못 읽으면 붙이는 칸이 있는 창이 떠요.
2. 붙인 폰은 `source` `붙임`이에요: 한 번 더 치기 · 라벨 사진이 필요 없어요. 서버에는 `read` `manual` + `via` `paste` + `name_text`로 가요. 이미 있는
   번호는 건너뛰어요. 온 대수 칸이 비어 있으면 읽은 대수로 채워요. 거래처 · 통신사 · 운송장도 비어 있으면 채워요.
3. 번호를 넣는 칸(번호 찾기 · 재고조사 · 할 일의 번호 · 접수 일련번호)이 `numbersIn` · `oneNumber`를 써요.
4. 접수의 손님 칸은 4-4와 같아요.

## 6. 화면이 서버와 이어지는 차례 (PC [입고하기])

1. 열기: `GET intake/lists`(한 번, 실패하면 "목록을 못 받았어요" + [다시 받기]). `names` · `suppliers` · `places`를 `readStock`의 `opt`로 써요.
2. 붙이기: `readStock` → 새 줄만 `POST intake/read`(500줄씩) → 목록. 그사이 줄은 "보는 중"이고 [빼기]가 돼요. 실패하면 줄은 그대로 두고
   "모델을 못 찾아봤어요" + [다시]. 못 찾아봤어도 [입고 완료]는 돼요(서버가 넣을 때 다시 봐요).
3. 찍기: `scan` → 폰이면 2와 같고(한 줄), 상품 바코드면 `pair`와 같은 규칙으로 붙인 뒤 그 줄만 다시 물어요.
4. 사진: `readPhotos` → `POST intake/photo` → 2와 같아요(`via` `photo`).
5. 고르기: 후보 · 찾기(`GET intake/models`) · 새 모델 → 같은 `group`의 줄에 `model_id`(또는 `new_model`)와 `picked`.
6. 넣기: 거래처 + 매장마다 `batch_id`(uuid v4, 처음 누를 때 정하고 답을 받을 때까지 그대로) → `POST intake`.
   409 `batch_blocked`면 그 번호를 '이미 재고에 있어요'로 바꾸고 나머지를 새 `batch_id`로 다시 넣을지 버튼으로 물어요.

## 7. 시험

- 지어낸 값만 써요: `GPTEST0001` · `QW3RT5YU8P` · `1234567` · `8806097679431` · `490154203237518` · 김가상 · 900101-1234567 · 010-1234-5678.
- 서버: `t102_names.rs`(맞추기 표 · 기억 · 최근 것 · 후보), `t103_intake_pc.rs`(주소마다 역할 · 모양 · 막힘 · 다시 보내기 · 기억하기 · 값 안
  나감), `t03`·`t58`·`t70`의 판 숫자, 백업 · 되살리기에 `model_texts`가 가는지, `t31` 파일 · CSP.
- PC: `view-intake.test.mjs`(가짜 화면), `paste-everywhere.test.mjs`, e2e 한 갈래(직원이 붙여 넣기 → 개통실이 확인 → 같은 글을 또
  붙이면 저절로 모델).
- 앱: client(붙임 폰의 등록 규칙 · 보내는 모양), static, e2e 한 갈래, Kotlin `read_clipboard`.
- 안내서: 1단계 설치 · 앱 안내와 판매2 안내에 쓰는 법, t57 · static의 단추 이름 확인.
