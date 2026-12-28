# 사본 정답 도구 (sales-oracle)

## 무엇·왜

- 상담 계산 파일 `inventory/server/pc/sales-calc.js`는 사본(Google 시트 + 앱스 스크립트로 만든 판매 도구의 사본) 화면의 계산을 그대로 옮긴 것이에요. **계산의 정본은 사본 코드**예요.
- 그래서 시험의 정답도 사람이 손으로 쓰지 않고 **사본 코드를 직접 돌려서** 만들어요. 이 도구가 그 일을 해요.
- 사본 파일은 이 저장소에 **넣지 않아요**(공개 저장소라서요). 만드는 사람의 작업 폴더나 사장님 드라이브의 비공개 묶음에만 있어요. 그래서 이 도구는 우리가 쓴 코드만 담고, 사본 파일은 돌릴 때 폴더로 받아요.
- 시험 자료(`sales-fixture.json`)는 모두 **지어낸 값**이에요. 단말·요금제·카드·보험 이름은 상품 정보라 실제와 비슷해도 되지만, 고객 정보·가게 값은 없어요. 주소는 모두 `https://example.com/…`이에요.

## 파일

| 파일 | 하는 일 |
|---|---|
| `oracle.cjs` | 예시마다 새 `node:vm` 안에서 사본 화면 스크립트를 처음부터 돌리고, 사본이 그린 답을 정답 JSON으로 써요 |
| `dom.cjs` | 가짜 화면(DOM 흉내). 고르기 칸은 진짜 브라우저처럼: 목록에 없는 값은 빈 값, 목록을 새로 그리면 `selected` 항목(없으면 첫 항목) |
| `dom.test.cjs` | 가짜 화면 시험 |
| `../../server/pc/test/sales-fixture.json` | 지어낸 자료 묶음(`snap`) + 관리 값(`admin`) + 예시(`cases`) + 도우미 입력(`helpers`) |
| `../../server/pc/test/sales-golden.json` | 이 도구가 쓴 정답(사람이 고치지 않아요) |

## 돌리는 법

사본 폴더에는 `10_index_html.txt`(화면) · `01_code.txt` · `02_admin.txt` · `03_data.txt`(서버)가 있어야 해요. 이름이 다르면 `--index` · `--code` · `--admin` · `--data`로 따로 줘요.

```bash
node inventory/scripts/sales-oracle/oracle.cjs --copy <사본 폴더> \
  --fixture inventory/server/pc/test/sales-fixture.json \
  --out inventory/server/pc/test/sales-golden.json
node --test inventory/scripts/sales-oracle/dom.test.cjs
cd inventory/server && node --test pc/test/sales-calc.test.mjs
```

- 도구는 스스로 `TZ=Asia/Seoul`로 다시 떠요. 사본이 브라우저 시각으로 잡는 날짜는 예시의 `today` 12:00(한국 시각)으로 묶어요.
- 글 차례 비교는 `'ko'`로 묶어요(계산 파일과 같게).
- 같은 입력이면 같은 바이트가 나와요. 두 번 돌려 `cmp`로 확인해요.
- 사본이 어떤 예시에서 멈추면(예외) 그 예시에 `error` 칸을 적고 끝에 알려요. 정답 파일에 `error`가 있으면 그 예시를 먼저 살펴봐요.
- 사본 안내 글의 `시트 메뉴 <메뉴 이름> ›`은 `시트 메뉴 ›`로 줄여서 써요(공개 저장소라 제품 이름을 남기지 않아요. 계산 비교에는 안 쓰는 글이에요).
- 정답 파일을 바꾼 뒤에는 꼭 봐요: `grep -ohE 'https?://[^/"]*' <fixture> <golden> | sort -u` → `https://example.com` 한 줄뿐, `grep -E '[0-9]{15,}' <fixture> <golden>` → 없음.

## 도구가 하는 일 (차례)

1. 사본 화면 파일에서 가장 큰 `<script>`를 꺼내고, 블록을 닫는 마지막 `}` 앞에 들여다보는 구멍(`__ev`)을 끼워요. 화면에 처음부터 적힌 고르기 칸(`<select id=…>`)은 항목을 미리 넣어 둬요.
2. 사본 서버 파일(01·02·03)은 맨 위에 선언만 있어서 통째로 따로 된 `vm`에 올려요. 시트는 2차원 배열 흉내예요.
3. 관리 값 → 사본 `boot_` 꼴: 부가는 관리 줄을 부가 탭에 쓰고 사본 `syncTabs_`(자료 월요금 맞추기·새 부가 붙이기) → `hide.부가`는 사용 N → 사본 `getAdds_`. 보험은 사본 `prodRows_('보험')` → 같은 `통신사|이름`은 첫 줄 → `insfix`의 빈 글 아닌 칸 → `hide.보험`은 보이기 N → 사본 `getIns_`. 결합은 결합 탭 → 사본 `getCombos_`.
4. 자료 묶음 → 사본 `D` 꼴: 카드 줄 `[5]`는 사본 `cardTiers_`, `[6]`은 사본 `cardPm_`로 바꿔 끼우고, 색상은 `boot.colors`(`{코드: [이름…]}`)로 옮겨요.
5. 예시마다: `applyBoot` → `D` → `index()` → 사본 처음 `S` 위에 계산 파일과 같은 나중 칸 처음 값과 예시 `S`를 덮어요 → 화면 칸(`dom`) → `MOB`·`MOBFEE`·`CS` → 사본이 자료를 받은 뒤 하는 일 그대로(`showAsof(); syncTools(); fillAll(); render();`).
6. `steps`는 사본 처리기를 차례로 불러요(보통 칸은 값을 넣고 `onchange`, 없으면 `oninput`). 걸음마다 사본이 띄운 안내 글(`devNote`·`preNote`)을 `says`에 모아요.
7. 답 읽기: `S`(+`mob`·`mobFee`) · `CUR` · `#read` · `#cmp` · `#csq`(+`CS_T`) · 견적 문구(`copyText`가 받은 줄) · 고르기 칸 항목(`opts`) · `devSrc`(`find`) · 즐겨찾기(`fav`, 사본 `loadFav`와 같은 차례).
8. 도우미(`helpers`)는 입력마다 사본 함수의 답이에요. 인자가 하나면 `[입력, 답]`, 여럿이면 `[[인자…], 답]`이에요.

## 예시를 더하는 법

1. 만드는 사람의 작업 폴더에 있는 자료 생성기(저장소 밖)나 `sales-fixture.json`에 예시를 더해요: `{ "name", "today"?, "S", "cs", "mob"?, "mobFee"?, "dom", "steps"?, "find"?, "fav"?, "drop"?, "adminPatch"? }`. 이름은 겹치면 안 돼요.
   - `drop`: 이 예시에서 자료에서 뺄 통신사(`["KT"]`). `adminPatch`: 이 예시에서만 바꿀 관리 값 키.
   - 값은 모두 지어낸 것으로 써요. 고객 정보·IMEI·일련번호·가게 주소를 넣지 않아요.
2. 위 '돌리는 법'으로 정답을 다시 만들고 두 번 돌려 같은지 봐요.
3. 시험을 돌려요.

## 정답이 바뀌면

- 정답 파일이 바뀌는 때는 두 가지예요: 예시를 더하거나 바꾼 때, 사본 코드가 바뀐 때.
- **사본 코드가 바뀌어 금액이 달라지면 사장님께 확인을 받아요**(설계 9장). 바뀐 예시 이름과 금액 차이를 쉬운 말로 보여 드리고, 사장님이 맞다고 하신 뒤에 정답 파일과 계산 파일을 같이 바꿔요.
- 계산 파일을 고쳐서 시험을 맞추는 일은 있어도, 시험을 맞추려고 정답 파일을 손으로 고치는 일은 없어요.
