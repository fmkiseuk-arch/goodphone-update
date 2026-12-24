# 재고 1단계 ② 출퇴근 입구(doPost) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 출퇴근 Apps Script(`attendance/Code.gs`)에 재고 서버만 쓰는 입구 `doPost`를 더해서, 서버가 키 하나로 로그인 확인·오늘 근무·명단·알림·백업·상태·업데이트·밖에서 열어 보기를 물을 수 있게 해요. 출퇴근 앱이 지금 하는 일은 그대로예요.

**Architecture:** `doPost` 하나가 봉투(본문 → 키 → 칸 모양 → 기능 → 지금 재고 서버인지)를 차례로 보고, 기능 표 `INV_OPS_`에서 도우미(`inv…_`)를 불러 언제나 JSON으로 답해요.
횟수·감시 상태·폴더 번호는 `inv:`로 시작하는 스크립트 속성에, 백업·상태·업데이트 파일은 사장님 드라이브의 두 폴더에만 둬요. PC 꺼짐 감시 `invWatch_`는 기존 10분 트리거 `checkMissing`의 맨 끝(잠금 밖)에서 돌아요.

**Tech Stack:** Google Apps Script(코드는 ES5), `PropertiesService`·`CacheService`·`LockService`·`DriveApp`·`UrlFetchApp`·`ContentService`, Node v22 `node --test`(패키지 없음) + 가짜 구글 `attendance/test/gas-mock.js`, `attendance/build.js`.

**Spec:** 설계 `docs/superpowers/specs/2026-12-03-inventory-stage1-server-design.md` 10장(+4-2·4-4·4-5·11-3·11-4·13장 '출퇴근'), 약속 문서 `docs/superpowers/specs/2026-12-04-inventory-stage1-contracts.md` 3장 전체·1-11·1-12·4-2·4-3·4-6·4-7·4-8. 칸·코드·상한·식은 약속 문서가 기준이에요(아래 '약속 3-2'처럼 적어요).

## Global Constraints

- **ES5만**: `var`·`function`만 써요. 화살표 함수·`let`/`const`·템플릿 문자열·기본값 매개변수·펼침(`...`)·`for-of`가 없고, 백틱 글자는 주석에도 없어요(`build.js`가 멈춰요). 시험 파일(`test/*.js`)은 요즘 문법을 써도 돼요.
- **이름**: 입구 도우미 함수는 모두 `_`로 끝나요. 이 계획이 더하는 `_` 없는 함수는 `doPost`, `adminInvKey`, `adminInvTest` 셋뿐이에요(뒤의 둘은 `adminAuth_`로 지켜요).
- **기록 금지**: 요청 본문·키·비밀번호·토큰은 `console`에도 시험 출력에도 안 남겨요. 입구가 `console`을 부르는 곳은 셋뿐이에요: `doPost`의 `internal` 갈래(`'[inv] ' + op + ': ' + 오류 글 앞 160자`), 감시(`'[inv] watch: ' + 오류 글 앞 160자`, Task 10), 옛 백업 정리(`'[inv] prune: ' + 폴더 이름 + ': ' + 오류 글 앞 160자`, Task 8 **[정함]**). 본문을 JSON으로 못 읽은 때는 아무것도 안 남겨요(오류 글에 본문 조각이 들어가요).
- **시트**: 입구 요청은 시트를 읽기만 해요. 쓰는 것은 `invWatch_`가 다음 날 적는 의심기록 하루 한 줄뿐이에요(Task 10). 백업·상태·업데이트는 드라이브만.
- **따로 세기**: 입구 기능 안에서 `auth_`·`adminAuth_`·`guard_`·`guardAll_`·`adminDevNew_`·`checkPin_`·`person_`을 부르지 않고, `fail:`·`admdev:`로 시작하는 캐시 칸을 건드리지 않아요. 가져다 쓰는 기존 도우미는 예를 들어 `weakAdminPin_`, `settings_`, `staff_`, `stores_`, `storeNames_`, `hrDates_`, `logTail_`, `parseDate_`, `addDays_`, `notify_`, `logSuspect_`이에요(정확한 목록은 태스크마다의 Consumes예요. 시트에 쓰는 도우미는 부르지 않아요).
- **잠금**: 입구가 스크립트 잠금을 잡는 곳은 세 곳뿐이에요. 횟수 칸을 읽고 쓰는 `invBump_`(`tryLock(1000)`, 못 얻어도 요청을 막지 않고 그대로 써요. 한 요청은 한 번만 기다려요 **[정함]**: 못 얻으면 `c.lockMiss`를 적고 그 요청의 나머지 칸은 기다리지 않고 잠금 없이 써요), 세대 값 키를 처음 만드는 `invGenKey_`(`tryLock(10000)`, 못 얻으면 `internal`, Task 2), 사장님 화면의 `adminInvKey`(`waitLock(30000)`, Task 11). 시트·드라이브·`UrlFetchApp`·`notify_`를 부르는 동안에는 잡지 않아요.
- **요청에서 온 이름으로 찾기**: 요청에서 온 글을 열쇠로 객체를 찾을 때는(`INV_OPS_`, `INV_ALERT_`, `INV_MSG_`, `INV_ST_`와 그 안의 표, `invPeople_`의 `byKey`) 언제나 `Object.prototype.hasOwnProperty.call(객체, 열쇠)`로 봐요(`byKey`를 만들 때도). 그냥 `obj[k]`면 `toString`·`constructor`·`__proto__`가 물려받은 값으로 잡혀 `internal`이 나요.
- **속성 읽기**: `doPost` 한 번에 `getProperties()`를 한 번만 불러 `c.all`에 두고 써요(횟수를 올릴 때 잠금 안에서 다시 읽는 것은 빼고).
- **값**: 때는 ms 정수, 날짜는 한국 날짜 `YYYY-MM-DD`(UTC+9), 비밀번호는 JSON 문자열, 없는 값은 `null`. 크기 상한은 본문 글자 수(`e.postData.contents.length`)로 재요.
- **공개 저장소**: 시험 값은 모두 지어낸 것만 써요. 이름 `김시험`·`박시험`·`이시험`·`최시험`·`시험가`·`시험관`, 매장 `가게하나`·`가게둘`, 관리자 비밀번호 `582941`. 진짜 이름·번호·키는 안 써요. 깃허브 릴리스를 만들지 않고, `git push`도 하지 않아요.
- **기존 동작**: 있는 코드를 고치는 곳은 여기뿐이에요: `doGet` 아래에 `doPost` 더하기(Task 1), `checkMissing` 나누기(Task 10), `info_`에 `inv` 칸(Task 11), `Admin.html` 카드(Task 11), `build.js`(Task 12), `README.md`(Task 13), `gas-mock.js`에 더하기(기본값은 지금 시험이 그대로 통과하게).
- **매 태스크 끝**: 저장소 맨 위에서 `node attendance/build.js` → `node --test attendance/test/*.test.js`. 기존 404개와 새 시험이 모두 통과해야 해요.
- **크기**: `dist/Code.gs`는 지금 879,383바이트이고 상한은 950,000바이트예요(Task 12가 빌드를 막아요). 이 계획 전체가 쓸 수 있는 것은 약 70,000바이트라서, 설명은 **줄 전체 주석**으로만 써요(`build.js`가 빼 줘요. 코드 뒤에 붙인 주석은 남아요). 빌드가 찍는 크기가 950,000을 넘으면 멈추고 알려 주세요(화면 HTML을 줄이지 않아요).

**입구 약속 (Task 1이 만들고 모든 태스크가 써요)**

```js
// c: 요청 하나의 문맥
// { op, req, server, epoch /*글 또는 null*/, b /*본문 객체*/, now /*ms, 요청마다 Date.now() 한 번*/, day /*now의 한국 날짜*/,
//   all /*getProperties() 한 번의 결과*/, sp /*ScriptProperties*/, seen /*같은 req가 남긴 표시 '기능:뜻' 또는 null. 기능은 제 표시(invSeen_)일 때만 처음 답을 줘요*/, trashed /*휴지통으로 간 수, 0부터*/ }
// throw invErr_(code, extra)  →  답 {ok:false, code, msg: INV_MSG_[code], now, ...extra}
// 기능 도우미: function invOpXxx_(c) → 답에 더할 칸의 객체  →  답 {ok:true, now, ...칸}
// INV_OPS_[op] = { fn: invOpXxx_, free: true|undefined /*not_active 면제*/, noEpoch: true|undefined /*epoch 없어도 됨*/, max: 수|undefined /*본문 글자 상한, 없으면 65536*/ }
// INV_ = 속성·캐시 칸 이름과 상한 모음(아래 File Structure의 이름 그대로)
```

**시험 도우미 (`attendance/test/f9-inventory-door.test.js` 맨 위, Task 1이 만들어요)**

```js
const KEY = 'test-key-' + 'x'.repeat(34);              // 43자
const GENKEY = Buffer.alloc(32, 7).toString('base64');
const SERVER = '0a'.repeat(16), OTHER = '0b'.repeat(16), EPOCH = '1e'.repeat(16), EPOCH2 = '2e'.repeat(16);
const ADMIN = '582941';
// world(): 시계 2026-12-04(금) 14:00. [매장] 가게하나(점장 박시험)·가게둘.
//  [직원] 2줄 김시험(가게하나, PIN 0123) · 3줄 박시험(가게하나, 246813) · 4줄 이시험(가게둘, PIN 없음) · 5줄 최시험(가게둘, 5678, 재직 X) · 6줄 테스트(가게하나, 1357)
//  [인사] 김시험·박시험·이시험의 입사일 2020-01-01. [설정] 관리자PIN=ADMIN, 위치확인=안함, 인사정보필수=안함, 앱시작일=2026-01-01
//  속성 invKey=KEY, invGenKey=GENKEY, inv:active=SERVER (world({claim:false})면 inv:active 없이)
function world(opts) {}                                  // → g (createGas의 결과)
function post(g, op, extra, over) {}                     // → 답 객체. 봉투 {key:KEY, op, req:새 UUID, server:SERVER, epoch:EPOCH, ...extra, ...over}. over의 값이 undefined면 그 칸을 빼요
function raw(g, contents) {}                             // → 답 객체. 본문 글을 그대로 보내요(contents가 undefined면 postData 없이)
function logRow(g, date, name, tIn, tOut, place, store) {} // [출퇴근기록]에 글자 서식('@')으로 한 줄
function suspects(g) {}                                  // → [[일시, 이름, 구분, 내용], …]
function tgOn(g) {}                                      // 사장님 텔레그램(채팅 555) 연결
function tgTexts(g) {}                                   // → 사장님 채팅으로 간 글들(notify_가 만든 전체 글)
function invTexts(g) {}                                  // → tgTexts(g).map(t => t.split('\n')[2]).filter(t => /\(코드: [a-z_]+\)$/.test(t)): 입구가 보낸 글의 본문 줄만
function postLen(g, op, extra, len) {}                   // → 답 객체. post와 같은 봉투에 칸 pad:'x…'를 더해 본문 글자 수를 정확히 len으로 맞춰요
function used(g, fn) {}                                  // → fn을 돌린 동안 늘어난 g.calls {book, propRead, propWrite, lock, drive, fetch, driveInLock, fetchInLock, lockWait}
```

입구가 보낸 알림을 세는 시험(`alert`·`not_active`·`admin_locked`·`probe`·감시·의심기록)은 모두 `tgTexts`가 아니라 `invTexts`로 세요. `tick`이 부르는 `checkMissing`은 출퇴근 쪽 알림(예: `아직 출근 안 찍은 직원`)도 보내서, 전체 글 수를 세면 입구와 상관없이 깨져요.
`notify_`는 늘 `'[' + 가게 + ' 출퇴근] ' + 제목 + '\n' + 날짜·시각 + '\n' + 본문 + (주소가 있으면 '\n\n사장님 화면: ' + 주소)`로 보내서, `invTexts`는 셋째 줄(본문 = `글 + ' (코드: ' + code + ')'`)만 돌려줘요. 아래 태스크(5·6·10)에서 '`…(코드: x)`가 n개'·'글이 …과 정확히 같아요'는 모두 `invTexts(g)` 가운데 그 본문과 **정확히 같은** 것을 세거나 견줘요.

시험 이름은 `봉투:`·`hello:`처럼 태스크마다 정한 앞말로 시작해요. 한 태스크만 돌릴 때는 `node --test --test-name-pattern='^(앞말|앞말):' attendance/test/f9-inventory-door.test.js`예요.

## Review Focus

1. 한글 이름이 다른 두 사람(`시험가`·`시험관`)이 같은 세대 값을 받는 길(지금 `hmac_`은 글자의 아래 8비트만 써요) — UTF-8 바이트로 계산해서 값이 달라야 해요(Task 2 `세대 값: 한글 이름이 다르면 값도 달라요`).
2. 깨진 본문이나 도우미의 오류가 `console`에 키·비밀번호·본문을 남기는 길 — 아무것도 안 남아야 해요(Task 1 `봉투: 기록에 키·비밀번호·본문이 안 남아요`, Task 4 `login: 기록에 비밀번호가 안 남아요`).
3. 출근이 몰려 스크립트 잠금이 바쁠 때 재고 로그인이 멈추거나 틀림을 안 세는 길 — 답도 하고 세기도 해야 해요(Task 4 `login: 잠금이 바쁠 때도 답하고 세요`).
4. PC가 꺼진 바로 그때 텔레그램이 잠깐 안 돼서 알림이 6시간 뒤로 밀리는 길 — 못 보냈으면 다음 10분에 다시 보내야 해요(Task 10 `감시: 알림이 안 갔으면 다음 10분에 다시 보내요`).
5. 다시 보낸 조각이 겹쳐 같은 이름 파일이 둘이 된 백업을 '다 모였다'고 적는 길 — 덜 온 것으로 봐야 해요(Task 8 `backup_done: 같은 이름 조각이 둘이면 덜 온 것으로 봐요`).

## File Structure

| 파일 | 맡은 일 |
|---|---|
| `attendance/Code.gs` | `doPost`는 `doGet` 바로 아래. 나머지는 새 구역 하나: `backupPrune_` 함수 뒤, `/* ───────────── 예전 휴무표 가져오기 (한 해 치) ───────────── */` 주석 앞에 `/* ───────────── 재고 서버 입구 (doPost) ───────────── */`로 시작해요. 태스크마다 이 구역 끝에 이어 써요 |
| `attendance/Admin.html` | [설정] 탭의 '재고 서버 연결' 카드(Task 11) |
| `attendance/build.js` | 크기 상한 950,000바이트와 `dist` 맨 위 안내(Task 12) |
| `attendance/dist/Code.gs` | `node attendance/build.js`가 만들어요. 손으로 고치지 않아요 |
| `attendance/test/gas-mock.js` | 가짜 구글에 더하기: JSON 형식·호출 세기·잠금 보기(Task 1), 드라이브(Task 7), 공개 주소 열기(Task 10), 웹 앱 주소 바꾸기·`Utilities`가 받는 바이트를 -128~127로 엄격히 보기(Task 11) |
| `attendance/test/f9-inventory-door.test.js` | 입구 시험 전부(새 파일) |
| `attendance/README.md` | 개발자 안내와 사장님 확인 순서(Task 13) |

**스크립트 속성** (`invKey`·`invGenKey`는 약속 문서의 이름, 나머지는 이 계획이 정해요)

| 속성 | 값 | 만드는 곳 |
|---|---|---|
| `invKey` | 공유 키, base64url 43자 | Task 11 |
| `invGenKey` | 세대 값 키, 32바이트의 base64 | Task 2(없으면 잠금 안에서 한 번만), Task 11 |
| `inv:active` · `inv:since` | 지금 재고 서버의 서버 번호 · 그 번호로 바뀐 때(ms) | Task 6 |
| `inv:seen` | JSON `{at, epoch}`: 지금 재고 서버의 마지막 `hello` | Task 1, 6 |
| `inv:url` | 서버 공개 주소 | Task 1 |
| `inv:f:<gen>` · `inv:fa` | JSON `{s, n, u}`: 틀림 창의 시작·횟수·막힌 끝(ms). 이름마다 · 관리자 | Task 4 · 6 |
| `inv:d:<날짜>:pin:<이름>` · `:adm` · `:key` | 그날 틀린 횟수(의심기록 하루 한 줄용) | Task 4 · 6 · 10 |
| `inv:d:<날짜>:a:<code>[:<이름>]` | 그날 보낸 알림 수 | Task 5 |
| `inv:d:<날짜>:bytes` | 그날 받은 백업 바이트 | Task 7 |
| `inv:full` · `inv:st` | 마지막으로 다 모인 전체 백업의 때 · JSON `{at, sac, clock, free}`(감시가 보는 상태 값) | Task 8 · 9 |
| `inv:w` | JSON `{down, down_at, probe_at, tun_at}`: 감시 상태 | Task 10 |
| `inv:dir:backup` · `inv:dir:update` | 드라이브 폴더 번호 | Task 7 |

**캐시**: `inv:r:<req>`(같은 요청 표시 `'기능:뜻'`, 600초. req마다 처음 답을 기억해요 **[정함]**) · `inv:bk`(틀린 키 `<날짜>|<횟수>`, 21600초).
**드라이브 폴더**(사장님 소유만): `재고 백업`(그 안에 백업마다 폴더 `db-…`·`delta-…`, 폴더 `사진` 안에 `photos-…`, 파일 `상태.json`) · `재고 서버 업데이트`(`goodphone-server-<판>.exe.gz`·`.json`).

---

### Task 1: 봉투와 키 확인, `hello`

**Files:**
- Modify: `attendance/Code.gs`(`doGet` 아래에 `doPost`, 새 구역 '재고 서버 입구')
- Modify: `attendance/test/gas-mock.js`
- Create: `attendance/test/f9-inventory-door.test.js`

**Interfaces:**
- Consumes: 기존 `CODE_VER`, `HEALTH_.ver`, `nowKst_`와 같은 UTC+9 계산.
- Produces:
  - `function doPost(e)` → `ContentService` 글 출력(`MimeType.JSON`). 본문은 `JSON.stringify(답)`이고 답에는 늘 `now`(ms)가 있어요.
  - `function invDoor_(e)` → 답 객체(`now` 없이). `function invErr_(code, extra)` → `Error`(`.inv = {code, extra}`).
  - `function invSame_(a, b)` → `boolean`(글 둘을 같은 시간으로 비교. 중간에 돌아가지 않아요).
  - `function invDay_(ms)` → `{date: 'YYYY-MM-DD', min: 0..1439}`(한국 시간). `function invMark_(c, v)` → 캐시 `inv:r:<req>`에 글 `c.op + ':' + v`를 600초. `function invSeen_(c, v)` → `c.seen === c.op + ':' + v`(같은 req가 이 기능에서 남긴 표시가 `v`인지. 다른 기능의 표시는 새 요청이에요 **[정함]**). 뜻마다 `v`가 달라요: `bad_pin`(login 틀림)·`bad_admin_pin`(관리자 확인 틀림)·`sent`·`unsent`(alert)·`ok:<처음 답 JSON>`(backup_part)·`not_active`(⑥의 알림).
  - `function invOpHello_(c)` → `{code_ver, needs_redeploy}`.
  - `var INV_`, `var INV_MSG_`, `var INV_OPS_`(위 '입구 약속'), `var INV_RE_ = {req, hex, url}`.
  - 가짜 구글: `ContentService.MimeType.JSON = 'JSON'`, `g.calls`(위 `used`의 아홉 칸. `lockWait`는 잠금이 바쁠 때 `tryLock(ms)`의 ms를 더한 합이에요), `g.lockHeld`, `g.onLock`(잠금을 얻을 때마다 부르는 함수), `g.cacheTtl`(Map: 칸 → `put`의 셋째 값), `g.setNow(ms)`.

- [ ] **Step 1: 가짜 구글에 더하고 시험 쓰기**
  - `gas-mock.js`: `g.calls.book`은 `SpreadsheetApp.getActiveSpreadsheet`·`getActive`·`openById`, `propRead`는 `getProperty`·`getProperties`, `propWrite`는 `setProperty`·`deleteProperty`, `lock`은 `tryLock`·`waitLock`, `fetch`는 `UrlFetchApp.fetch`, `drive`는 `DriveApp`의 함수와 가짜 폴더·파일(`driveFolder`·`driveFile`)의 모든 함수(`createFile`·`createFolder`·`getFilesByName`·`getFoldersByName`·`getFiles`·`getFolders`·`setDescription`·`getDescription`·`setTrashed`·`getBlob`·`getOwner` 등, Task 7이 더하는 것까지)마다 하나씩 올려요. 잠금을 얻으면 `g.lockHeld = true`(그리고 `g.onLock`을 불러요), `releaseLock`이면 `false`. 잠금을 잡은 채 `fetch`·`drive`가 불리면 `fetchInLock`·`driveInLock`도 올려요. `setNow(ms)`는 `setKst`처럼 시계를 맞춰요.
  - 시험 도우미(Global Constraints의 블록)를 만들어요. `world()`는 `f8-retire-reason-roster.test.js`의 `world()`·`hrFill`을 본떠요.
  - `봉투: 본문이 없거나 JSON이 아니면 bad_request` — `raw(g, undefined)`, `raw(g, 'x{')`, `raw(g, 'null')`, `raw(g, '[]')` → `{ok:false, code:'bad_request'}`. `g.gs.doPost(...)`의 `mime === 'JSON'`, `typeof now === 'number'`, `used`의 `book === 0`.
  - `봉투: 전체 크기 상한은 JSON으로 읽히는 본문으로 재요` — 키가 맞는 `postLen(g, 'hello', {}, 5657945)` → `bad_request`이고 `used`의 `propRead === 0`(①에서 멈춤). `postLen(g, 'hello', {}, 5657944)` → `bad_request`(`hello`의 기본 상한 ⑤)인데 `propRead === 1`(①을 지남). `postLen(g, 'hello', {}, 65536)` → `ok:true`, `65537` → `bad_request`.
  - `봉투: invSame_은 같을 때만 참이에요` — `g.gs.invSame_('abc','abc') === true`. `('abc','abd')`·`('abc','abcd')`·`('abcd','abc')`·`('abc','')`·`('', 'abc')`·`(123,'123')`·`(null,'abc')`·`({},'abc')` → 모두 `false`.
  - `봉투: 틀린 키는 시트를 안 읽어요` — 키가 다름(① `KEY`의 마지막 한 글자만 바꾼 것 ② `KEY + 'x'` ③ `KEY`의 앞 42글자)·키 칸 없음·키가 숫자·속성 `invKey` 없음 → `bad_key`. 앞의 넷(①·키 칸 없음·숫자·`invKey` 없음)을 합쳐 `used`가 `{book:0, propRead:4, propWrite:0, lock:0, drive:0, fetch:0}`이고, 캐시 `inv:bk`는 `'2026-12-04|4'`, `g.cacheTtl.get('inv:bk') === 21600`. ②·③도 `bad_key`이고 시트를 안 읽어요.
  - `봉투: 맞는 키는 틀림이 아무리 많아도 안 막혀요` — 틀린 키 2000번 뒤 `post(g, 'hello')` → `ok:true`. 그동안 `propWrite === 0`, `suspects(g).length === 0`, `g.tg.sent.length === 0`.
  - `봉투: 칸 모양이 틀리면 bad_request, 모르는 기능은 unknown_op` — `req`가 대문자 UUID·v1 UUID·없음, `server`가 31자·대문자, `epoch`이 31자, `op`가 숫자 → `bad_request`. `op:'nope'`·`'toString'`·`'constructor'`·`'__proto__'` → `unknown_op`. 틀린 키 + 틀린 `req` → `bad_key`. 틀린 `req` + 모르는 `op` → `bad_request`. 본문이 65,537글자인 `hello` → `bad_request`.
  - `봉투: 지금 재고 서버가 아니면 not_active(아무도 안 정했을 때도)` — `world({claim:false})`의 `hello` → `not_active`. `inv:active = OTHER`일 때 `hello` → `not_active`이고 속성 `inv:seen`·`inv:url`이 안 바뀌어요. `SERVER`면 `ok:true`.
  - `봉투: 잡지 못한 오류도 JSON internal로 답해요` — `g.gs.INV_OPS_.hello.fn = function () { throw new Error('boom'); }` → `{ok:false, code:'internal'}`, `msg`는 `INV_MSG_.internal`, `now` 있음.
  - `봉투: 기록에 키·비밀번호·본문이 안 남아요` — `g.gs.console`을 모으는 가짜로 바꾸고, ① `raw(g, '{"key":"' + KEY + '","pin":"pin-13579"')`(깨진 JSON) ② 틀린 키 ③ 위의 `boom` 요청을 보내요. 모은 글 전체에 `KEY`·`pin-13579`·`"op"`가 없고, ③에서만 `[inv] hello: boom` 한 줄이 남아요.
  - `hello: code_ver와 needs_redeploy(옛 버전 띠와 같은 판단)` — `code_ver === 'dev'`. 속성 `health:ver`가 `'new1,dev'`면 `needs_redeploy:true`, `'dev,old'`·없음이면 `false`.
  - `hello: 다녀간 때는 5분에 한 번만 적고, 판 번호가 바뀌면 바로 적어요` — 첫 `hello` 뒤 `inv:seen`이 `{at: 지금, epoch: EPOCH}`. 30초씩 9번 더 보내는 동안 `used`의 `propWrite === 0`·`book === 0`. 5분 뒤 `hello`는 `at`을 고쳐요. 바로 다음 `hello`가 `epoch: EPOCH2`면 그 자리에서 `inv:seen.epoch === EPOCH2`. `epoch: null`인 `hello`는 `ok:true`이고 적어 둔 `epoch`을 안 바꿔요.
  - `hello: 공개 주소는 https://inv…만 기억해요` — `https://inv.example.com`·`https://inv2-a.example.co.kr`은 `inv:url`에 적고(같은 값이 또 오면 `propWrite === 0`), `http://inv.example.com`·`https://inv.example.com:8443`·`https://inv.example.com/x`·`https://xinv.example.com`·`https://1.2.3.4`·`https://inv`·`https://INV.example.com`·201글자는 `bad_request`이고 `inv:url`이 안 바뀌어요. `post(g,'hello',{public_url:null, server_version:null})`과 두 칸이 없는 `hello`는 `ok:true`이고 적어 둔 `inv:url`이 그대로예요.
  - `표면: 웹 화면에서 부를 수 있는 새 함수는 doPost·adminInvKey·adminInvTest뿐이고 입구 코드는 ES5예요` — `Code.gs`에서 줄 맨 앞 `function 이름(`을 모두 모아요. ① 이름이 `inv`·`INV_`로 시작하면 `_`로 끝나요 ② `_`로 안 끝나는 이름은 시험 파일에 고정값으로 둔 `BEFORE`(이 계획 전의 목록: Task 1을 시작할 때 `grep -o '^function [A-Za-z0-9_]*' attendance/Code.gs | sed 's/^function //' | grep -v '_$'`의 결과, 지금 109개)와 `doPost`·`adminInvKey`·`adminInvTest` 밖에 없어요(뒤의 둘은 Task 11 전에는 없어도 돼요) ③ 구역 '재고 서버 입구' 주석부터 다음 구역 주석(`예전 휴무표 가져오기`)까지와 `doPost` 함수 안에 `=>`, `/\blet\b/`, `/\bconst\b/`, 백틱, `...`이 없어요. 뒤 태스크는 이 시험을 고치지 않고 그대로 통과해야 해요.
- [ ] **Step 2: 실패 확인** — `node --test --test-name-pattern='^(봉투|hello|표면):' attendance/test/f9-inventory-door.test.js` → FAIL(`g.gs.doPost is not a function`).
- [ ] **Step 3: 구현**
  - `doPost(e)`: `invDoor_(e)`를 `try`로 불러요. `err.inv`가 있으면 `{ok:false, code, msg: INV_MSG_[code]}`에 `extra`를 더하고, 없으면 `internal`(위 '기록 금지'의 한 줄만 남겨요). 끝에 `now = Date.now()`를 넣어 JSON으로 답해요.
  - `invDoor_`가 보는 순서(약속 3-1): ① `e.postData.contents`가 글이 아니거나 5,657,944글자를 넘거나 JSON 객체(배열·`null` 아님)로 못 읽으면 `bad_request` ② `getProperties()` 한 번 → `invKey`가 없거나 빈 글이거나 `key`가 글이 아니거나 `invSame_`이 거짓이면 캐시 `inv:bk`에 `<날짜>|<횟수+1>`을 21600초로 적고(날짜가 바뀌었으면 1부터) `bad_key`. 이 길에는 속성 쓰기·시트·드라이브·잠금이 없어요 ③ `op`는 글, `req`는 `INV_RE_.req`, `server`는 `INV_RE_.hex`, `epoch`은 `null`·없음이거나 `INV_RE_.hex` → 아니면 `bad_request` ④ `INV_OPS_`가 그 `op`를 제 칸으로 갖지 않으면(`hasOwnProperty`) `unknown_op` ⑤ 본문이 그 기능의 `max`(없으면 65,536)를 넘거나, `epoch`이 없는데 `noEpoch`가 아니면 `bad_request` ⑥ `free`가 아닌데 `server !== c.all['inv:active']`면 `not_active` ⑦ `c.seen = 캐시 'inv:r:' + req`를 읽고 `fn(c)`. 기능은 제 표시(`invSeen_`)일 때만 처음 답을 주고 일을 다시 하지 않아요 **[정함]**(약속 3-1).
  - `INV_RE_.req = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/`, `INV_RE_.hex = /^[0-9a-f]{32}$/`, `INV_RE_.url = /^https:\/\/inv[a-z0-9-]*(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/`(200글자까지).
  - `invSame_(a, b)`: 둘 중 하나라도 글이 아니거나 길이가 다르면 `false`. 길이가 같으면 모든 자리의 `charCodeAt` XOR를 OR로 모아 끝까지 돌고, 모은 값이 0일 때만 `true`(빈 글끼리도 `true`라서 ②가 빈 `invKey`를 먼저 걸러요).
  - `invOpHello_`: `needs_redeploy = String(c.all[HEALTH_.ver] || '').split(',').indexOf(CODE_VER) > 0`. `inv:seen`은 `epoch`(있을 때)이 적어 둔 것과 다르거나 `c.now − at ≥ 300000`일 때만 써요(`epoch`이 없으면 적어 둔 `epoch` 그대로). `public_url`은 있으면 `INV_RE_.url`로 보고, 적어 둔 것과 다를 때만 `inv:url`에 써요. `public_url`·`server_version`이 `null`이거나 없으면 건너뛰어요(약속 0-1: `null`과 '칸이 없음'은 같은 뜻. 서버는 아직 모르는 칸을 `null`로 보내요). `server_version`은 받기만 하고 안 써요. 시트를 읽지 않아요.
  - `INV_OPS_`에는 지금 `hello: {fn: invOpHello_, noEpoch: true}`만 넣어요(뒤 태스크가 줄을 더해요).
  - `INV_MSG_`(글자 그대로):

    | code | msg | code | msg |
    |---|---|---|---|
    | `bad_key` | 연결 키가 달라요. | `bad_request` | 요청 모양이 틀려요. |
    | `unknown_op` | 모르는 기능이에요. | `not_active` | 이 PC는 지금 재고 서버가 아니에요. |
    | `no_such_name` | 직원 명단에 없는 이름이에요. | `sample_name` | 예시직원으로는 들어올 수 없어요. |
    | `dup_name` | 같은 이름이 둘 있어요. 사장님께 말해 주세요. | `bad_pin` | 비밀번호가 틀렸어요. |
    | `no_pin` | 아직 출퇴근 비밀번호가 없어요. 출퇴근 앱에서 먼저 정해 주세요(첫 출근을 찍을 때나 [시작하기]에서). | `name_locked` | 비밀번호를 여러 번 틀려서 1시간 동안 막혔어요. |
    | `bad_admin_pin` | 관리자 비밀번호가 틀렸어요. | `weak_admin_pin` | 관리자 비밀번호가 너무 쉬워요. 출퇴근 [설정]의 관리자PIN을 6자리 이상으로 바꿔 주세요. |
    | `admin_locked` | 관리자 비밀번호를 여러 번 틀려서 1시간 동안 막혔어요. | `bad_alert_code` | 모르는 알림이에요. |
    | `bad_backup_id` | 백업 이름이 규칙과 달라요. | `bad_hash` | 조각이 받은 것과 달라요. |
    | `parts_missing` | 조각이 덜 왔어요. | `quota_day` | 오늘 받을 수 있는 백업 양을 넘었어요. |
    | `no_backup` | 그 백업이 없어요. | `no_update` | 그 판이 없어요. |
    | `not_owner` | 사장님 드라이브의 폴더·파일이 아니에요. | `bad_status_field` | 상태에 받을 수 없는 칸이 있어요. |
    | `no_public_url` | 공개 주소를 아직 몰라요. | `internal` | 출퇴근 쪽에서 오류가 났어요. |
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. 이어서 `node attendance/build.js && node --test attendance/test/*.test.js` → 모두 PASS.
- [ ] **Step 5: 커밋**

```bash
git add attendance/Code.gs attendance/dist/Code.gs attendance/test/gas-mock.js attendance/test/f9-inventory-door.test.js
git commit -m "feat(attendance): 재고 입구 doPost 봉투·키 확인과 hello"
```

### Task 2: 세대 값과 `roster`

**Files:**
- Modify: `attendance/Code.gs`(입구 구역)
- Test: `attendance/test/f9-inventory-door.test.js`

**Interfaces:**
- Consumes: Task 1의 `c`, `invErr_`, `INV_OPS_`, `INV_`; 기존 `staff_()`, `stores_()`, `storeNames_()`, `hrDates_()`, `TEST_NAME`, `u8_`, `hmac_(key, 바이트 배열)`.
- Produces:
  - `function invUtf8_(s)` → UTF-8 바이트 배열(`Utilities.newBlob(String(s)).getBytes()`). `function invHex_(bytes)` → 소문자 16진수 글.
  - `function invRandom32_()` → 바이트 32개(`hrKey_`처럼 `Utilities.getUuid()` 둘 + `Date.now()` + `Math.random()`의 SHA-256, 0~255). `Utilities`에 넘길 때는 언제나 `s8_`로 -128~127(Java byte)로 바꿔요 **[정함]**.
  - `function invGenKey_(c)` → 키 바이트 32개. `function invGen_(key, name, pin, start)` → 16진수 32자.
  - `function invNameKey_(name)` → 빈칸을 모두 뺀 이름.
  - `function invPeople_(c)` → `{rows: [{name, key, store, pin, dup, sample, test, gen}], byKey: {키: [줄…]}}`. 재직 줄만, [직원] 줄 순서. `store`는 [직원] 매장의 앞뒤 빈칸을 뺀 글 `v`를 `storeNames_()[v] || v`로 바꾼 소속(빈 글이면 `null`), `gen`은 `dup`·`sample`이면 `null`. 요청 하나에 한 번만 계산해요(`memo_('invPeople', …)`).
  - `function invOpRoster_(c)` → `{staff: [{name, home_store, test, gen, dup}], stores: [매장 이름…]}`.

- [ ] **Step 1: 시험 쓰기**
  - `세대 값: 식 그대로예요` — `roster`의 `김시험` `gen`이 `crypto.createHmac('sha256', Buffer.from(GENKEY, 'base64')).update('gp-gen-v1\n김시험\n0123\n2020-01-01', 'utf8').digest('hex').slice(0, 32)`와 같아요. [인사] 입사일 칸을 `2020. 1. 1`로 고쳐 적어도 같은 값이에요. `이시험`(PIN 없음)은 PIN 자리가 빈 글인 값이에요.
  - `세대 값: 한글 이름이 다르면 값도 달라요` — 재직 `시험가`·`시험관`을 같은 PIN `2468`·같은 입사일로 넣으면 두 `gen`이 달라요(둘은 아래 8비트가 같은 이름이에요).
  - `세대 값: [인사] 탭이나 줄이 없어도 계산돼요` — [인사]에 줄이 없는 `테스트`의 `gen`은 입사일 자리가 빈 글인 값이에요.
  - `세대 값: 바뀌는 때` — 하나씩 앞뒤 `gen`을 견줘요: `changePin('김시험','0123','4826')`, `adminSetPin(ADMIN,'김시험','7391')`, 처음 정하기(`이시험`이 `punch({name:'이시험', pin:'2468', type:'in', device:'dddddddddddddddd', label:'x', agree:true})`), [직원] PIN 칸을 손으로 `9517`로 고침 → 모두 달라져요. `adminRetire(ADMIN,'박시험','2026-12-03','자진 퇴사')` → `roster`에서 빠져요. 마지막 근무일을 오늘로 정해 두고 시계를 다음 날 05:10으로 옮겨 `checkMissing()`(`retireDue_`) → 빠져요. `adminRename(ADMIN,'김시험','김시험B')` → `김시험`이 빠지고 `김시험B`의 값은 예전 값과 달라요. 같은 이름 다시 넣기(퇴사한 `최시험` 줄은 두고 새 재직 줄 `최시험`을 같은 PIN `5678`로, [인사] 새 줄의 입사일 `2026-12-01`) → 예전 줄로 계산한 값(입사일 빈 글)과 달라요.
  - `세대 값: 키가 없으면 잠금 안에서 한 번만 만들어요` — 속성 `invGenKey`를 지우고 `roster` → 만들어지고(base64를 풀면 32바이트), 다시 불러도 같은 값. `g.onLock`에서 다른 값을 미리 적어 두면 그 값을 써요(덮어쓰지 않아요). `g.setLockBusy(true)`면 `internal`이고 `invGenKey`는 여전히 없어요.
  - `roster: 재직 직원과 매장만, 비밀번호·폰·텔레그램·시급은 없어요` — `staff`의 이름이 `['김시험','박시험','이시험','테스트']`(퇴사 `최시험`·`예시직원` 줄을 넣어도 안 나와요), 줄마다 칸이 정확히 `name, home_store, test, gen, dup`. `테스트`만 `test:true`. `stores`는 `['가게하나','가게둘']`. 답에서 `staff`마다 `gen`을 `null`로 바꾼 사본의 JSON 글에 `0123`·`246813`·`pin`·`wage`·`tg`·`device`가 없어요(`gen`의 16진수에 `0123`이 우연히 들 수 있어서 빼고 봐요).
  - `roster: 직원이 50명이어도 시트 읽기가 늘지 않아요` — [직원]·[인사]에 재직 줄을 5개 채운 월드와 50개 채운 월드에서 `roster`를 보내요. 시험에서 탭 객체마다 `getRange`를 세는 함수로 감싸 두고, 두 월드에서 탭마다 센 수가 같아요(이름마다 [인사]나 [직원]을 따로 읽지 않아요).
  - `roster: 본문 상한은 기본 65,536글자` — `postLen(g, 'roster', {}, 65536)` → `ok:true`, `65537` → `bad_request`.
  - `roster: 명단에 없는 매장 이름은 그대로` — [직원] 매장이 `없는가게`인 재직 직원의 `home_store === '없는가게'`(`storeNames_()`에 없으면 받은 글 그대로예요).
  - `roster: 같은 이름이 둘이면 dup:true·gen:null` — 재직 `김시험`이 두 줄이면 한 줄로 나오고 `dup:true, gen:null`. 재직 `김 시험`과 `김시험`이면 두 줄 다 `dup:true`.
  - `roster: epoch이 없으면 bad_request` — `post(g, 'roster', {}, {epoch: undefined})`와 `{epoch: null}`.
- [ ] **Step 2: 실패 확인** — `node --test --test-name-pattern='^(세대 값|roster):' attendance/test/f9-inventory-door.test.js` → FAIL(`unknown_op`).
- [ ] **Step 3: 구현**
  - `invGen_`: 글 = `'gp-gen-v1\n' + name + '\n' + pin + '\n' + start`. `Utilities.computeHmacSha256Signature`에 값(`invUtf8_`)과 키를 **둘 다 바이트 배열로** 넘기고 앞 16바이트를 `invHex_`. `hmac_`에 글을 그대로 주지 않아요(`asciiBytes_`가 한글을 깎아요).
  - `name` = [직원] 이름(`staff_()`가 이미 앞뒤 빈칸을 뺀 값), `pin` = `p.pin`, `start` = `(hrDates_()[name] || {}).start || ''`(약속 3-3).
  - `invGenKey_`: `c.all.invGenKey`가 있으면 base64를 풀어 써요. 없으면 `tryLock(10000)` → 못 얻으면 `invErr_('internal')` → 얻었으면 `c.sp.getProperty`로 다시 읽어 있으면 그것, 없으면 `Utilities.base64Encode(s8_(invRandom32_()))`를 적고 → 잠금을 풀어요. 있는 값은 절대 덮어쓰지 않아요.
  - 매장 이름 바꾸기 **[계획에서 정함]**: 약속 3-4는 '`storeNames_`로 지금 이름으로'만 말하고 [매장]에도 예전 이름에도 없는 글(오타, [매장]에서 지운 매장)은 말하지 않아요. 기존 코드(`syncLateMark_`의 `names[place] || place` 등)처럼 `storeNames_()[v] || v`로 받은 글을 그대로 내요(`null`은 빈 글일 때만). `home_store`·`work_store` 모두 같아요.
  - `sample` = 이름이 `예시직원`. `dup` = 같은 `key`의 재직 줄이 둘 이상. `roster`는 `sample`을 빼고, 같은 이름(글자가 똑같은 것)은 한 줄로 내요.
  - `INV_OPS_.roster = {fn: invOpRoster_}`.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. `node attendance/build.js && node --test attendance/test/*.test.js` → 모두 PASS.
- [ ] **Step 5: 커밋**

```bash
git add attendance/Code.gs attendance/dist/Code.gs attendance/test/f9-inventory-door.test.js
git commit -m "feat(attendance): 재고 입구 세대 값(UTF-8 HMAC)과 roster"
```

### Task 3: `today` (오늘 근무 매장)

**Files:**
- Modify: `attendance/Code.gs`(입구 구역)
- Test: `attendance/test/f9-inventory-door.test.js`

**Interfaces:**
- Consumes: Task 1 `invDay_`, `invErr_`; Task 2 `invPeople_`; 기존 `logTail_()`(`{first, last, vals}`), `sheet_(SHEETS.log)`, `LOG_HEAD`, `C`(`date`·`name`·`tIn`·`tOut`·`place`·`store`), `parseDate_`, `addDays_`, `nowKst_`, `storeNames_`.
- Produces:
  - `function invLogIndex_(dates)` → `{ 'YYYY-MM-DD|이름': 그 줄의 값 배열 }`(같은 날짜·이름이 여럿이면 가장 아래 줄).
  - `function invWork_(row, idx, t)` → `{working, work_store, guess, work_date}`. `row`는 `invPeople_`의 한 줄, `t`는 `invDay_`의 결과.
  - `function invOpToday_(c)` → `{people: [{name, found, dup, gen, home_store, test, working, work_store, guess, work_date}]}`.

- [ ] **Step 1: 시험 쓰기** (줄은 `logRow`로 넣어요)
  - `today: 출근을 찍었으면 근무 중이고 퇴근을 찍어도 그날은 근무 중` — `logRow(g,'2026-12-04','김시험','09:58','','가게둘','가게하나')` → `{found:true, dup:false, working:true, work_store:'가게둘', guess:false, work_date:'2026-12-04', home_store:'가게하나', test:false}`이고 `gen`은 `roster`와 같아요. 퇴근 `19:00`을 넣은 줄도 `working:true`. 줄이 없는 `박시험`은 `working:false, work_store:null, work_date:null`.
  - `today: 찍은매장 → 줄의 매장 → 직원의 매장, 찍은매장이 비면 짐작` — 찍은매장이 빈 글·빈칸만(`'  '`)이면 줄의 매장을 쓰고 `guess:true`. 줄의 매장도 비면 [직원] 매장. 셋 다 비면 `work_store:null, guess:true`.
  - `today: 예전 매장 이름은 지금 이름으로` — [설정] `예전매장이름`이 `옛가게=가게둘`이고 찍은매장이 `옛가게`면 `work_store:'가게둘'`. 같은 설정에서 [직원] 매장이 `옛가게`인 재직 직원은 `today`와 `roster` 모두 `home_store:'가게둘'`. [직원] 매장이 `없는가게`면 `home_store`·(줄의 두 매장이 비었을 때) `work_store`가 `'없는가게'`.
  - `today: 새벽 5시 전에는 어제 출근하고 퇴근 안 찍은 줄` — 어제(12-03) 줄에 출근만 있을 때 시계 04:59 → `working:true, work_date:'2026-12-03'`. 05:00 → `working:false`. 어제 줄에 퇴근이 있으면 04:59에도 `false`. 오늘 줄에 출근이 있으면 오늘 줄이 먼저예요.
  - `today: at이 있으면 그 시각 기준` — 지금 12-04 14:00, `at` = 12-03 23:00(ms) → 12-03 줄로 답해요. `at` = 12-02 04:30이고 12-01 줄에 출근만 있으면 `work_date:'2026-12-01'`.
  - `today: at이 앞날이거나 너무 옛날이면 bad_request` — `지금 + 300000`은 되고 `+300001`은 `bad_request`. `지금 − 16×86400000`은 되고 1 더 옛날은 `bad_request`. `at`이 글·소수여도 `bad_request`. `post(g,'today',{names:['김시험'], at:null})`은 `ok:true`이고 `at`이 없을 때와 같은 답(지금 기준)이에요.
  - `today: 없는 이름·퇴사·예시직원은 found:false, 같은 이름 둘은 dup:true` — `['없는이름','최시험','예시직원']` → 모두 `{found:false, dup:false, gen:null, home_store:null, test:false, working:false, work_store:null, guess:false, work_date:null}`. 재직 `김 시험`·`김시험`이 같이 있으면 둘 다 `found:false, dup:true`. `today`는 이름이 글자 그대로 같아야 해요(`'김 시험'`만 있을 때 `'김시험'`은 `found:false`).
  - `today: 이름은 50명까지` — 50개는 되고 51개·배열이 아님·글이 아닌 이름은 `bad_request`. 답의 순서는 보낸 순서예요.
  - `today: 같은 날 같은 이름 줄이 둘이면 아래 줄, 날짜 순서를 믿지 않아요` — 오늘 줄 뒤에 옛 날짜 줄을 붙이고, 오늘 줄을 하나 더 붙여도 가장 아래의 오늘 줄로 답해요.
  - `today: [출퇴근기록]을 한두 번만 읽어요` — 그 탭의 `getRange(...).getDisplayValues()` 횟수를 세요. 50명을 물어도 1번이고, 같은 요청에서 [인사] 탭의 `getRange`도 1번 이하예요(입사일은 `hrDates_()`로 한 번에). 기록이 600줄이고 `at`이 3일 전이면 2번이고, 꼬리(마지막 500줄) 앞쪽에 있는 그날 줄을 찾아요.
- [ ] **Step 2: 실패 확인** — `node --test --test-name-pattern='^today:' attendance/test/f9-inventory-door.test.js` → FAIL(`unknown_op`).
- [ ] **Step 3: 구현**
  - `t = invDay_(at이 있으면 at, null이거나 없으면 c.now)`(약속 0-1: `null`과 '칸이 없음'은 같은 뜻). 그 밖의 `at`은 정수이고 `c.now − 16×86400000` 이상 `c.now + 300000` 이하여야 해요(아니면 `bad_request`, 약속 3-4). 필요한 날짜는 `t.date`, 그리고 `t.min < 300`이면 `addDays_(t.date, -1)`도예요.
  - `invLogIndex_`: `logTail_()`을 읽어요(1번째 읽기). `tail.first > 2`이고 필요한 날짜 가운데 `addDays_(nowKst_().date, -1)`보다 이른 것이 있을 때만 2~`first−1`줄의 `LOG_HEAD.length`칸을 한 번에 더 읽어요(2번째 읽기). 앞쪽 줄 → 꼬리 줄 순서로 넣어서 아래 줄이 이겨요. 날짜는 `parseDate_`, 이름은 앞뒤 빈칸을 빼고 맞춰요.
  - `invWork_`(약속 3-4): ① (`t.date`, 이름) 줄에 `출근`이 있으면 그 줄 ② 아니고 `t.min < 300`이며 (전날, 이름) 줄에 `출근`이 있고 `퇴근`이 비었으면 그 줄 ③ 아니면 근무 아님. `work_store` = 찍은매장 → 줄의 매장 → `row.store` 순서로 앞뒤 빈칸을 뺀 첫 값 `v`를 `storeNames_()[v] || v`로 바꾼 것(Task 2의 **[계획에서 정함]**). `guess` = 근무 중이고 찍은매장이 비었는지.
  - 사람 찾기: `invPeople_(c).rows`에서 이름이 글자 그대로 같은 줄. `sample`이면 없는 사람, `dup`이면 `found:false, dup:true`.
  - `INV_OPS_.today = {fn: invOpToday_}`.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. `node attendance/build.js && node --test attendance/test/*.test.js` → 모두 PASS.
- [ ] **Step 5: 커밋**

```bash
git add attendance/Code.gs attendance/dist/Code.gs attendance/test/f9-inventory-door.test.js
git commit -m "feat(attendance): 재고 입구 today(오늘 근무 매장, at·새벽 5시)"
```

### Task 4: `login`과 이름마다의 마지막 안전장치

**Files:**
- Modify: `attendance/Code.gs`(입구 구역)
- Test: `attendance/test/f9-inventory-door.test.js`

**Interfaces:**
- Consumes: Task 1 `c`, `invErr_`, `invSame_`, `invMark_`, `invDay_`; Task 2 `invPeople_`, `invNameKey_`; Task 3 `invLogIndex_`, `invWork_`; 기존 `stores_()`(`managers`), `TEST_NAME`.
- Produces:
  - `function invBump_(c, key, step)` → 새 글 또는 `null`. `c.lockMiss`가 아니면 `tryLock(INV_.lockMs)`(1초. 못 얻으면 `c.lockMiss = true`를 적고 계속해서, 같은 요청의 다음 칸은 기다리지 않아요 **[정함]**) → `c.sp.getProperty(key)`를 다시 읽어 새 값을 쓰고(`null`이면 지우고) → 얻었던 잠금을 풀어요. `step`이 수면 새 값 = `String(Number(옛 글 || 0) + step)`, 함수면 `step(옛 글|null)`의 결과예요. 부르는 자리: 하루 틀림 횟수·알림 수는 `invBump_(c, 칸, 1)`, 백업 바이트는 `invBump_(c, 칸, 바이트 수)`(Task 7), 틀림 창은 함수(`invFailHit_`).
  - `function invFail_(raw, now)` → `{s, n, u}`(창이 시작한 때·횟수·막힌 끝, ms). 못 읽으면 0들. 막힌 끝이 지났거나(`0 < u ≤ now`), 안 막혔는데(`u === 0`) `now − s ≥ 3600000`이면 0들(새 창). 막힌 동안(`u > now`)은 그대로.
  - `function invFailHit_(c, key, limit)` → `{n, locked}`. `invBump_(c, key, 함수)`로 한 번 올리고(함수는 `invFail_`로 읽은 창에 하나 더한 JSON 글을 돌려줘요), `n`이 `limit + 1`이 된 그때 `u = c.now + 3600000`을 적고 `locked:true`.
  - `function invRetry_(st, now)` → 막힌 끝까지 남은 초(올림, 1 이상). 안 막혔으면 0.
  - `function invOpLogin_(c)` → `{person: {name, home_store, manager_of, test, gen}, today: {working, work_store, guess, work_date}}`.

- [ ] **Step 1: 시험 쓰기**
  - `login: 맞으면 사람·오늘 근무·세대 값` — `post(g,'login',{name:'김시험', pin:'0123'})` → `person`이 `{name:'김시험', home_store:'가게하나', manager_of:[], test:false, gen: roster와 같은 값}`, `today`는 같은 때의 `today` 기능과 같아요. `박시험`은 `manager_of:['가게하나']`, `테스트`는 `test:true`. 이름을 `' 김 시험 '`으로 보내도 되고 답의 `name`은 `김시험`이에요. [설정] `예전매장이름 = 옛가게=가게둘`이고 [직원] 매장이 `옛가게`면 `person.home_store === '가게둘'`.
  - `login: 명단에 없음·퇴사는 no_such_name, 예시직원은 sample_name, 같은 이름 둘은 dup_name` — `없는이름`·퇴사한 `최시험`·`constructor`·`__proto__`·`toString` → `no_such_name`(`internal`이 아니에요). `예시직원` → `sample_name`. 재직 `김 시험`·`김시험`이 같이 있으면 어느 쪽으로 보내도 `dup_name`.
  - `login: 비밀번호가 없으면 no_pin과 안내 문장` — `이시험` → `no_pin`, `msg`가 `아직 출퇴근 비밀번호가 없어요. 출퇴근 앱에서 먼저 정해 주세요(첫 출근을 찍을 때나 [시작하기]에서).`
  - `login: 빈 비밀번호·숫자 비밀번호·빈 이름·61자 이름은 bad_request(안 세요)` — `pin:''`·`pin:'  '`·`pin:123`·`pin` 없음·`name:''`·`name:5`·61자 `name` → `bad_request`이고 `inv:f:`로 시작하는 속성이 없어요.
  - `login: 틀리면 bad_pin, 31번째 틀림 뒤부터 name_locked` — 31번 틀리는 동안 모두 `bad_pin`. 32번째는 맞는 비밀번호여도 `name_locked`이고 `retry_after_s === 3600`. 30분 뒤 `1800`. 막힌 동안 보낸 요청은 횟수를 안 늘려요(`inv:f:<gen>`의 `n === 31` 그대로). 31번째에서 1시간 뒤 맞는 비밀번호 → `ok:true`.
  - `login: 1시간 창이 지나면 새로 세요` — 30번 틀리고 61분 뒤 30번 더 틀려도 안 막혀요(`bad_pin`). 맞는 비밀번호가 와도 횟수는 그대로예요(30번 틀림 → 맞음 → 1번 더 틀리면 그 답은 `bad_pin`이고 다음 요청부터 `name_locked`).
  - `login: 세대 값이 바뀌면 새로 시작해요` — 막힌 뒤 `adminSetPin(ADMIN,'김시험','7391')` → 새 비밀번호로 바로 `ok:true`.
  - `login: 같은 req는 두 번 세지 않아요` — 같은 `req`로 틀린 비밀번호를 세 번 → 세 번 다 `bad_pin`, `n === 1`, 하루 횟수도 `'1'`. `g.cacheTtl.get('inv:r:' + req) === 600`.
  - `login: 틀린 req를 다시 보내면 비밀번호를 안 보고 처음 답 bad_pin` — 틀린 `req` 하나를 비밀번호만 바꿔(맞는 `0123`도) 다시 보내도, 다른 이름(`박시험`의 맞는 비밀번호)으로 보내도 모두 `bad_pin`이고 틀림 창·하루 횟수가 그대로예요. 새 `req`로 30번 더 틀리면 31번째 틀림에서 막혀요.
  - `login: 다른 기능이 남긴 req는 새 요청이라 비밀번호를 보고 세요` — `alert`의 `req`, `not_active`(다른 서버 번호의 `hello`)의 `req`, `admin` 틀림의 `req`를 빌린 틀린 `login`은 하나씩 세요(하루 횟수 `'1'`→`'2'`→`'3'`). 빌린 `req`라도 맞는 비밀번호면 `ok:true`.
  - `login: 맞은 req를 다시 보내도 들어와요(맞은 답은 기억하지 않아요)` — 맞은 `req`를 다시 보내면 또 `ok:true`이고 세는 칸이 없어요.
  - `login: 출퇴근 잠금과 따로예요` — 입구에서 31번 틀린 뒤에도 `g.cache`에 `fail:`로 시작하는 칸이 없고 `changePin('김시험','0123','4826')`이 돼요. 거꾸로 `g.cache.set('fail:pin:김시험','5')`(출퇴근 쪽 잠김)여도 입구 `login`은 `ok:true`.
  - `login: 틀려도 시트에 안 쓰고 하루 횟수는 속성에` — 3번 틀린 뒤 `suspects(g).length === 0`, 속성 `inv:d:2026-12-04:pin:김시험 === '3'`.
  - `login: 한 이름이 막혀도 다른 요청은 돼요` — `김시험`이 막힌 뒤 `박시험`의 `login`·`roster`·`today`·`hello`가 모두 `ok:true`.
  - `login: 잠금이 바쁠 때도 답하고 세요` — `g.setLockBusy(true)`에서 틀린 비밀번호 → `bad_pin`이고 `n === 1`. 맞는 비밀번호 → `ok:true`.
  - `login: 잠금이 바쁘면 한 요청은 1초까지만 기다려요` — `g.setLockBusy(true)`에서 틀린 비밀번호 한 번의 `used(…).lockWait ≤ 1000`이고(칸마다 기다리면 6000), `n === 1`, 하루 횟수 `'1'`.
  - `login: 기록에 비밀번호가 안 남아요` — `g.gs.console`을 모으는 가짜로 바꾸고 맞는·틀린 `login`과 `today`를 보낸 뒤, 모은 글에 `0123`·`9999`·`KEY`가 없어요.
- [ ] **Step 2: 실패 확인** — `node --test --test-name-pattern='^login:' attendance/test/f9-inventory-door.test.js` → FAIL(`unknown_op`).
- [ ] **Step 3: 구현** — `invOpLogin_`의 순서(약속 3-1의 6, 3-5):
  1. `name`이 글이 아니거나 `invNameKey_(name)`이 비었거나 60자를 넘으면, `pin`이 글이 아니거나 앞뒤 빈칸을 빼고 비었으면 `bad_request`.
  2. 키가 `예시직원`이면 `sample_name`. `invPeople_(c).byKey`가 그 키를 제 칸으로 갖지 않으면(`hasOwnProperty`) `no_such_name`, 둘 이상이면 `dup_name`.
  3. `invRetry_(invFail_(c.all['inv:f:' + gen], c.now), c.now) > 0`이면 `invErr_('name_locked', {retry_after_s})`(비밀번호를 보지 않아요).
  4. 그 줄의 `pin`이 비었으면 `no_pin`.
  0. `invSeen_(c, 'bad_pin')`이면(같은 `req`의 틀림을 다시 보냄) 바로 `bad_pin`이에요. 비밀번호를 안 보고 안 세요 **[정함]**.
  5. `invSame_(pin의 앞뒤 빈칸을 뺀 글, 그 줄의 pin)`이 거짓이면: `invFailHit_(c, 'inv:f:' + gen, 30)`과 `invBump_(c, 'inv:d:' + c.day + ':pin:' + 이름, 1)`을 하고 `invMark_(c, 'bad_pin')` → `bad_pin`. 맞으면 표시를 남기지 않아요.
  6. 맞으면 `person`(`manager_of` = `stores_()`에서 `managers`에 그 이름이 있는 매장 이름들, `test` = 이름이 `TEST_NAME`)과 `today`(`invWork_`, 지금 기준).
  `INV_OPS_.login = {fn: invOpLogin_}`. 맞는 비밀번호는 횟수를 지우지 않아요.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. `node attendance/build.js && node --test attendance/test/*.test.js` → 모두 PASS.
- [ ] **Step 5: 커밋**

```bash
git add attendance/Code.gs attendance/dist/Code.gs attendance/test/f9-inventory-door.test.js
git commit -m "feat(attendance): 재고 입구 login과 이름마다 1시간 30번 상한"
```

### Task 5: 알림 보내기와 `alert`

**Files:**
- Modify: `attendance/Code.gs`(입구 구역)
- Test: `attendance/test/f9-inventory-door.test.js`

**Interfaces:**
- Consumes: Task 1 `c`, `invErr_`, `invMark_`; Task 2 `invPeople_`; Task 4 `invBump_`; 기존 `settings_()`, `notify_(set, title, body, opts)`(보낸 곳 글, 못 보내면 `''`).
- Produces:
  - `var INV_ALERT_ = { <code>: {t: 글, cap: 하루 상한(0이면 없음), srv: 서버가 alert로 보낼 수 있는지, need: ['name'|'n', …]} }` — 약속 1-12의 두 표 14개 코드. 글은 표의 것을 글자 그대로, `{name}`·`{n}` 자리를 남겨요.
  - `function invTell_(c, code, vars, opts)` → `boolean`(보냈는지). `vars = {name, n}`, `opts = {capName: 이름마다 상한일 때 그 이름, silent: 소리 없이}`. `c`는 `{now, day, sp}`만 있어도 돼요(감시가 불러요).
  - `function invOpAlert_(c)` → `{sent}`.

- [ ] **Step 1: 시험 쓰기** (`tgOn(g)` 뒤에)
  - `alert: 글은 입구가 code로 만들어요` — `post(g,'alert',{code:'login_fail_name', name:'김시험', n:12, text:'아무 글'})` → `sent:true`, 간 글에 `재고 로그인: 김시험 님 이름으로 오늘 비밀번호를 12번 틀렸어요. 누가 맞혀 보는 중일 수 있어요. (코드: login_fail_name)`이 있고 `아무 글`은 없어요. `disk_low`에 `n:1500` → `재고 서버 PC의 디스크가 1500MB밖에 안 남았어요. (코드: disk_low)`.
  - `alert: 열네 코드의 글과 상한이 약속 표 그대로예요` — 시험 파일에 약속 1-12의 두 표 14줄을 글자 그대로 옮긴 `ALERTS`(`code`, 글, 하루 상한, 서버가 보낼 수 있는지, 칸)를 둬요. ① `g.gs.INV_ALERT_`의 열쇠가 정확히 이 14개이고 줄마다 `t`·`cap`·`srv`·`need`가 표와 같아요(`pc_down`·`pc_back`·`tunnel_down`은 `cap: 0`) ② `srv`인 다섯 코드는 `post(g,'alert',…)`로, 입구가 스스로 보내는 아홉 코드는 `g.gs.invTell_({now: g.gs.Date.now(), day: '2026-12-04', sp: g.gs.PropertiesService.getScriptProperties()}, code, {name:'김시험', n:7}, {})`로 보내고, `invTexts(g)`의 마지막 글이 `글({name}·{n}을 채운 것) + ' (코드: ' + code + ')'`과 정확히 같아요(`sac_on`은 `재고 서버 PC의 스마트 앱 컨트롤이 켜져 있거나 '평가' 중이에요. '끔'으로 바꿔 주세요(켜져 있으면 다음 시작부터 서버가 막혀요) (코드: sac_on)`) ③ 상한이 있는 코드마다 상한 횟수까지는 `true`, 그다음 한 번은 `false`이고 글이 안 늘어요. 시계를 다음 날 00:01로 옮기면(`day`도 다음 날) 다시 `true`예요.
  - `alert: 목록에 없는 code는 bad_alert_code` — `nope`·`constructor`·`toString`, 그리고 입구만 보내는 `pc_down`·`admin_locked`·`not_active`도 `bad_alert_code`이고 아무것도 안 가요.
  - `alert: 칸이 빠지거나 규칙에 안 맞으면 bad_request이고 안 보내요` — `login_fail_name`에 `name` 없음·명단에 없는 이름·퇴사한 `최시험`, `n`이 `-1`·`100000`·`1.5`·`'3'`·없음 → `bad_request`, `g.tg.sent.length === 0`.
  - `alert: new_browser의 name은 명단 이름이나 관리자` — `김시험`·`관리자`는 `sent:true`, `누군가`는 `bad_request`.
  - `alert: code마다 하루 상한` — `login_fail_name`은 이름마다 2번(`김시험` 3번째는 `sent:false`, `박시험`은 아직 `true`), `login_fail_all` 4, `admin_fail` 3, `new_browser` 10, `disk_low` 1. 한국 날짜가 바뀌면(시계를 다음 날 00:01로) 다시 보내요.
  - `alert: 같은 req는 다시 보내지 않고 같은 답` — 같은 `req`로 두 번 → 둘 다 `sent:true`, `invTexts(g)`는 1개, 속성 `inv:d:2026-12-04:a:disk_low === '1'`.
  - `alert: 다른 기능이 남긴 req는 새 요청이라 보내요` — 틀린 `login`의 `req`로 보낸 `alert`는 보내고(`sent:true`, 글 1개), 그 뒤 같은 `req`는 다시 안 보내요.
  - `alert: 텔레그램이 안 되면 sent:false이고 상한을 안 써요` — `g.tg.down = true`에서 `sent:false`, 되살린 뒤 `disk_low`가 `sent:true`.
- [ ] **Step 2: 실패 확인** — `node --test --test-name-pattern='^alert:' attendance/test/f9-inventory-door.test.js` → FAIL(`unknown_op`).
- [ ] **Step 3: 구현**
  - `invTell_`: 상한 칸 = `'inv:d:' + c.day + ':a:' + code + (opts.capName ? ':' + opts.capName : '')`. ① `cap > 0`이고 `c.sp.getProperty(칸) ≥ cap`이면 `false` ② `notify_(settings_(), '재고 서버', 글 + ' (코드: ' + code + ')', opts.silent ? {silent: true} : undefined)`가 빈 글이면 `false`(상한을 안 써요) ③ `cap > 0`이면 `invBump_(c, 칸, 1)`로 칸을 하나 올리고 `true`. `notify_`는 잠금 밖에서 불러요.
  - `invOpAlert_`: `code`가 글이 아니거나 `INV_ALERT_`가 그 `code`를 제 칸으로 갖지 않거나(`hasOwnProperty`) `srv`가 아니면 `bad_alert_code`. `need`의 칸을 봐요: `name`은 `invPeople_(c).rows`의 이름과 글자 그대로 같거나 `관리자`(`new_browser`만 `관리자`를 받아요), `n`은 0~99999의 정수 → 아니면 `bad_request`. 맨 앞에서 `invSeen_(c, 'sent')`면 `{sent:true}`, `invSeen_(c, 'unsent')`면 `{sent:false}`(처음 답 **[정함]**). 아니면 칸을 보고 `invTell_`(상한이 이름마다인 것은 `login_fail_name`뿐이에요) 뒤 `invMark_(c, sent ? 'sent' : 'unsent')`.
  - `INV_ALERT_`의 `cap`·`need`: `login_fail_name` 2(이름마다)·`['name','n']`, `login_fail_all` 4·`['n']`, `admin_fail` 3·`['n']`, `new_browser` 10·`['name']`, `disk_low` 1·`['n']`(여기까지 `srv: true`). `pc_down`·`pc_back`·`tunnel_down`은 0(감시가 때를 봐요, Task 10), `backup_stale`·`sac_on`·`drive_low`·`clock_off`는 1, `not_active` 2, `admin_locked` 3. `clock_off`의 글에는 `{n}`이 있어요.
  - `INV_OPS_.alert = {fn: invOpAlert_}`.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. `node attendance/build.js && node --test attendance/test/*.test.js` → 모두 PASS.
- [ ] **Step 5: 커밋**

```bash
git add attendance/Code.gs attendance/dist/Code.gs attendance/test/f9-inventory-door.test.js
git commit -m "feat(attendance): 재고 입구 alert(정해진 글·하루 상한)"
```

### Task 6: `admin`·`claim`과 '재고 서버 아님'

**Files:**
- Modify: `attendance/Code.gs`(입구 구역의 `invDoor_`와 새 도우미)
- Test: `attendance/test/f9-inventory-door.test.js`

**Interfaces:**
- Consumes: Task 1 `invDoor_`, `invSame_`, `invMark_`, `invErr_`; Task 4 `invFail_`, `invFailHit_`, `invRetry_`, `invBump_`; Task 5 `invTell_`; 기존 `settings_().adminPin`, `weakAdminPin_`.
- Produces:
  - `function invAdmin_(c, pin)` → 맞으면 그냥 돌아오고 아니면 `invErr_`(`admin_locked`·`bad_request`·`bad_admin_pin`·`weak_admin_pin`). Task 8의 `backup_list`·`backup_get`도 이것을 써요.
  - `function invOpAdmin_(c)` → `{}`. `function invOpClaim_(c)` → `{claimed: true}`.
  - `invDoor_`의 `not_active` 갈래가 알림 `not_active`를 보내요.

- [ ] **Step 1: 시험 쓰기** (알림을 보는 시험은 `tgOn(g)` 뒤에)
  - `admin: 맞으면 ok, 틀리면 bad_admin_pin, 빈 값은 bad_request` — `post(g,'admin',{pin:ADMIN})` → `ok:true`. `'111111'` → `bad_admin_pin`. `''`·숫자·없음 → `bad_request`(안 세요). `epoch` 없이도 돼요.
  - `admin: 맞지만 쉬운 비밀번호는 weak_admin_pin(안 세요)` — [설정] 관리자PIN이 `0000`·`123456`·`777777`일 때 그 값을 보내면 `weak_admin_pin`이고 `inv:fa`가 없어요. 틀린 값을 보내면 `bad_admin_pin`.
  - `admin: 네 기능을 합쳐 1시간 10번을 넘으면 1시간 막고 한 번 알려요` — `admin`과 `claim`을 섞어 11번 틀리는 동안 모두 `bad_admin_pin`. 12번째는 맞는 값이어도 `admin_locked`(`retry_after_s === 3600`)이고 `claim`도 `admin_locked`. `invTexts(g)` 가운데 `재고용 관리자 비밀번호를 1시간에 10번 넘게 틀려서 1시간 동안 막았어요 (코드: admin_locked)`가 정확히 1개. 1시간 뒤 맞는 값 → `ok:true`. 같은 `req`로 다시 보낸 틀림은 안 세요. 속성 `inv:d:2026-12-04:adm === '11'`.
  - `admin: admin_locked 알림은 하루 3번까지` — 같은 날 막힘을 네 번 만들어요(11번 틀림 → 1시간 뒤 다시 11번 틀림을 되풀이). `admin_locked` 글은 3개이고 네 번째 막힘은 알림 없이 `admin_locked`로 답해요. 다음 날 00:01 뒤의 막힘은 다시 알려요.
  - `admin: 출퇴근 관리자 화면은 안 잠기고 새 기기 알림도 안 가요` — 위처럼 막힌 뒤에도 `g.cache`에 `fail:`·`admdev:`로 시작하는 칸이 없고, 속성 `adminDevs`가 그대로이고, `adminToday(ADMIN)`이 열리고, 간 글에 `처음 보는 폰`·`사장님 화면 밖`이 없어요. 입구의 맞는 `admin` 뒤에도 같아요.
  - `admin: 틀린 req를 다시 보내면 비밀번호를 안 보고 처음 답 bad_admin_pin(backup_list도)` — `admin`과 `backup_list`마다: 틀린 `req` 하나를 비밀번호만 바꿔(맞는 `ADMIN`도) 다시 보내면 모두 `bad_admin_pin`이고 `inv:fa`·하루 횟수가 그대로예요.
  - `admin: 다른 기능이 남긴 req는 새 요청이라 비밀번호를 보고 세요(backup_list도)` — `admin`과 `backup_list`마다: `alert`·`not_active`·틀린 `login`의 `req`, 관리자 비밀번호를 보는 다른 기능(`admin`↔`backup_list`)의 틀린 `req`를 빌린 틀림은 하나씩 세요.
  - `not_active: 알림 표시는 제 것만 봐요(다른 표시가 남은 req는 새 요청)` — 틀린 `login`의 `req`를 `OTHER`로 다시 보내면 `not_active` 알림이 가고, 같은 `req`를 또 보내면 안 가요.
  - `admin: 잠금이 바쁘면 한 요청은 1초까지만 기다려요` — `g.setLockBusy(true)`에서 첫 틀림과 11번째 틀림(막고 알려요) 모두 `used(…).lockWait ≤ 1000`이에요(칸마다 기다리면 6000·9000). 11번째 뒤 `inv:fa`는 막혔고 `admin_locked` 글은 1개예요.
  - `admin: 막혀도 다른 기능은 돼요` — `admin_locked` 동안 `hello`·`login`·`roster`가 `ok:true`.
  - `claim: 이 서버 번호를 지금 재고 서버로 적어요` — `world({claim:false})`에서 `post(g,'claim',{admin_pin:ADMIN})` → `claimed:true`, 속성 `inv:active === SERVER`, `inv:since`와 `inv:seen.at`이 지금, `inv:seen.epoch === EPOCH`. 같은 번호가 다시 해도 `claimed:true`이고 `inv:since`가 안 바뀌어요. 틀린 값은 `bad_admin_pin`이고 `inv:active`가 안 바뀌어요.
  - `not_active: 아무도 안 정했으면 알림 없이 거절하고 admin·claim은 돼요` — `world({claim:false})`: `hello`·`roster`·`login`·`today`·`alert` → `not_active`, `invTexts(g)` 0개. `admin`·`claim`은 맞는 값이면 `ok:true`.
  - `not_active: 다른 서버 번호는 hello까지 거절하고 다녀간 때를 안 바꿔요, 알림은 하루 2번` — `server: OTHER`의 `hello` 3번 → 모두 `not_active`, `inv:seen`이 그대로, `재고 서버가 아닌 PC가 연결하고 있어요. 새 PC를 설치하는 중이 아니면 확인해 주세요 (코드: not_active)`가 2개. 같은 `req`로 다시 보내면 안 세요. `OTHER`의 `admin`(맞는 값)은 `ok:true`.
  - `not_active: 같은 서버 번호면 판 번호가 바뀌어도 받아요` — `epoch: EPOCH2`의 `hello`·`roster` → `ok:true`.
  - `claim: 다른 PC가 정하면 예전 서버가 not_active가 돼요` — `OTHER`가 `claim` → `SERVER`의 `hello`는 `not_active`, `OTHER`의 `hello`는 `ok:true`. `inv:seen.epoch`이 `OTHER`가 보낸 값으로 바뀌고 속성 `inv:w`·`inv:st`가 지워져요(`inv:st`에 `{at: 지금, sac:'on', clock:0, free:5000}`을 둬 두고 봐요. 새 PC가 옛 PC의 상태 값으로 알림을 받지 않게, Task 10이 감시로 한 번 더 봐요).
- [ ] **Step 2: 실패 확인** — `node --test --test-name-pattern='^(admin|claim|not_active):' attendance/test/f9-inventory-door.test.js` → FAIL(`unknown_op`).
- [ ] **Step 3: 구현**
  - `invAdmin_`의 순서: ⓪ `invSeen_(c, 'bad_admin_pin')`이면(같은 기능의 같은 `req`로 틀림을 다시 보냄) 바로 `bad_admin_pin`이에요. 비밀번호를 안 보고 안 세요 **[정함]**. 표시 앞에 `c.op`가 붙어서 네 기능은 서로의 표시를 새 요청으로 봐요 ① `invRetry_(invFail_(c.all['inv:fa'], c.now), c.now) > 0` → `admin_locked`(`retry_after_s`) ② `pin`이 글이 아니거나 앞뒤 빈칸을 빼고 비었으면 `bad_request` ③ `invSame_(뺀 글, settings_().adminPin)`이 거짓이면: `invFailHit_(c, 'inv:fa', 10)`·`invBump_(c, 'inv:d:' + c.day + ':adm', 1)`·`invMark_(c, 'bad_admin_pin')`을 하고, 이번에 `locked`가 됐으면 `invTell_(c, 'admin_locked', {}, {})` → `bad_admin_pin` ④ `weakAdminPin_(adminPin)`이면 `weak_admin_pin`.
  - `invOpClaim_`: `invAdmin_(c, c.b.admin_pin)` 뒤, `inv:active`가 `c.server`와 다를 때만 `inv:active = c.server`, `inv:since = c.now`, `inv:seen = {at: c.now, epoch: c.epoch}`를 쓰고 `inv:w`와 `inv:st`(옛 PC의 상태 값)를 지워요.
  - `invDoor_`의 ⑥: `not_active`로 답하기 전에, `inv:active`가 있고 `invSeen_(c, 'not_active')`가 아니면(`c.seen`은 여기서 읽어요) `invTell_(c, 'not_active', {}, {})`와 `invMark_(c, 'not_active')`. 알림이 실패해도 답은 `not_active`예요.
  - `INV_OPS_.admin = {fn: invOpAdmin_, free: true, noEpoch: true}`, `INV_OPS_.claim = {fn: invOpClaim_, free: true, noEpoch: true}`.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. `node attendance/build.js && node --test attendance/test/*.test.js` → 모두 PASS.
- [ ] **Step 5: 커밋**

```bash
git add attendance/Code.gs attendance/dist/Code.gs attendance/test/f9-inventory-door.test.js
git commit -m "feat(attendance): 재고 입구 admin·claim과 not_active(재고 전용 관리자 상한)"
```

### Task 7: 드라이브 도우미와 `backup_part`

**Files:**
- Modify: `attendance/Code.gs`(입구 구역)
- Modify: `attendance/test/gas-mock.js`(가짜 드라이브 넓히기)
- Test: `attendance/test/f9-inventory-door.test.js`

**Interfaces:**
- Consumes: Task 1 `c`, `invErr_`, `invMark_`; Task 4 `invBump_`; 기존 `parseDate_`, `addDays_`, `Session.getEffectiveUser()`.
- Produces:
  - `var INV_DIR_ = {backup: '재고 백업', update: '재고 서버 업데이트', photos: '사진'}`.
  - `function invMe_()` → 사장님 메일(못 알면 `''`). `function invMine_(item)` → `boolean`(파일·폴더의 주인이 사장님인지. 확인이 안 되면 `false`, 오류를 내지 않아요).
  - `function invFolder_(c, kind)` → 폴더(`kind`는 `'backup'`·`'update'`). 못 쓰면 `invErr_('not_owner')`.
  - `function invSub_(parent, name, create)` → 그 안의 폴더 또는 `null`. `function invFiles_(folder, name)` → 휴지통에 없는 그 이름 파일 배열(남의 것이 섞였으면 `not_owner`).
  - `function invDelete_(c, item)` → 아주 지우고, 안 되면 휴지통으로 보내고 `c.trashed`를 하나 올려요.
  - `function invPut_(c, folder, name, blob, desc)` → 새 파일(같은 이름을 먼저 지워요).
  - `function invBackupId_(id)` → `{kind: 'full'|'delta'|'photos', date: 'YYYY-MM-DD'|'', epoch: 글|'', slot: 'A'|'B'|''}` 또는 `null`.
  - `function invBackupNow_(c, info)` → `boolean`(지금 쓸 수 있는 이름인지: 판 번호·날짜). `function invBackupDir_(c, info, id, create)` → 폴더 또는 `null`.
  - `function invOpBackupPart_(c)` → `{seq, size, trashed}`.
  - 조각 파일의 설명 = `'gp1 ' + size + ' ' + sha256`. 다 모인 백업 폴더의 설명은 `gp1 `로 시작해요(Task 8이 써요).
  - 가짜 드라이브: 파일 `getSize()`·`getBlob()`(`getBytes()`·`getDataAsString()`, 부를 때마다 `g.drive.blobReads++`)·`getOwner()`, 폴더 `createFolder(n)`·`getFolders()`·`getFoldersByName(n)`·`getFilesByName(n)`·`getDescription()`·`setDescription(d)`·`getDateCreated()`. 파일·폴더의 `owner`(다른 메일을 넣으면 남의 것)·`ownerFail = true`(`getOwner`가 오류). `g.drive.meFail = true`면 `Session.getEffectiveUser()`가 오류. `folder.createFile(blob)`은 바이트를 간직해요. `g.drive.addFolder(name, parent)`, `g.drive.addFile(name, folder, desc, content)`(`folder`가 `null`이면 드라이브 맨 위). `DriveApp.getFilesByName(n)`은 어느 폴더의 파일이든 돌려줘요. 더한 폴더·파일 함수도 부를 때마다 `g.calls.drive`(잠금 중이면 `driveInLock`도)를 올려요(Task 1). `DriveApp.getStorageUsed()`·`getStorageLimit()`(`g.drive.used` 기본 5GB, `g.drive.limit` 기본 15GB, `g.drive.quotaFail`이면 오류). `ScriptApp.getOAuthToken()` → `'test-oauth-token'`. `UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/<id>', {method:'delete', headers:{Authorization:'Bearer test-oauth-token'}})`: `g.drive.apiDelete`가 `'ok'`(기본)면 그 파일·폴더(안의 것까지)를 목록에서 아주 없애고 204, `'deny'`면 403, `'throw'`면 오류. 토큰이 다르면 401. 부른 번호는 `g.drive.apiCalls`에 쌓아요.

- [ ] **Step 1: 가짜 드라이브를 넓히고 시험 쓰기** (조각은 `Buffer`로 만들고 `sha256`은 Node `crypto`로 계산해요. 이름의 날짜는 시계에 맞춰 `db-20261204-030000-<EPOCH>`처럼)
  - `드라이브: [재고 백업]은 기억한 폴더 → 사장님 것 같은 이름 → 새로 만들기` — 처음 `backup_part`가 폴더를 만들고 `inv:dir:backup`에 번호를 적어요. 다음 요청은 같은 폴더. 그 폴더를 휴지통에 넣으면 새로 만들어요. 미리 있던 사장님 폴더 `재고 백업`은 그대로 써요.
  - `드라이브: 남의 폴더·주인 확인이 안 되는 폴더는 안 써요` — 기억한 폴더의 `owner`가 `other@example.com`이면 그 폴더를 안 쓰고 새로 만들어요. 같은 이름 폴더가 있는데 `ownerFail`이면 `not_owner`이고 폴더 수가 안 늘어요(요청을 5번 보내도). 사장님 메일을 못 읽어도(`g.drive.meFail = true`) `not_owner`.
  - `backup_part: 조각을 저장하고 seq·size를 답해요` — 10바이트 조각 → `{ok:true, seq:1, size:10, trashed:0}`, 폴더 `db-20261204-030000-<EPOCH>`에 `part-00001`(설명 `gp1 10 <sha256>`). `photos-20261204-031000`은 `재고 백업/사진/` 아래에 생겨요. `사진` 폴더가 남의 것(`owner`가 다른 메일)이면 `photos` 조각은 `not_owner`이고 `db-…` 조각은 돼요.
  - `backup_part: 같은 (backup_id, seq)는 덮어써요` — 내용을 바꿔 두 번 → 그 이름의 파일이 1개이고 설명이 새 값.
  - `backup_part: 본문 상한은 5,657,944글자` — 4,194,304바이트 조각에 `postLen`으로 본문을 정확히 5,657,944글자로 맞추면 `ok:true`, 5,657,945글자면 `bad_request`.
  - `backup_part: 해시가 다르면 bad_hash, base64가 아니거나 4MB를 넘으면 bad_request` — `sha256`이 다른 조각의 것 → `bad_hash`. `data:'@@@'`·빈 글·4,194,305바이트·`seq`가 0·1.5·100000·`sha256`이 63자 → `bad_request`. 4,194,304바이트는 돼요.
  - `backup_part: 이름·날짜·판 번호가 안 맞으면 bad_backup_id` — 그제 날짜(`20261202`)·내일(`20261205`)·없는 날짜(`20261340`)·시각 `256000`·이름의 판 번호가 `EPOCH2`(`db-20261204-030000-<EPOCH2>`, `delta-<EPOCH2>-A`, `delta-<EPOCH2>-B`)·`delta-<EPOCH>-C`·`../x`·`db-20261204-030000-<EPOCH>/x` → `bad_backup_id`. 어제(`20261203`)와 `delta-<EPOCH>-A`·`-B`는 돼요.
  - `backup_part: 같은 req를 다시 보내면 처음 답이고 드라이브에 쓰지도 세지도 않아요` — 같은 `req`로 본문(`seq`·바이트)을 바꿔 다시 보내면 처음 답 `{seq:1, size:10, trashed:0}`이고 그동안 `used`의 `drive === 0`·`propWrite === 0`, 조각은 처음 것 하나, 하루 양 그대로예요. 틀린 `login`의 `req`를 빌리면 새 요청이라 저장하고 세며, 상한에도 걸려요.
  - `backup_part: 하루 300MB를 넘으면 quota_day, 같은 req는 한 번만 세요` — 속성 `inv:d:2026-12-04:bytes`를 `314572790`으로 두고 11바이트 → `quota_day`, 10바이트 → 되고 값이 `314572800`. 같은 `req`로 10바이트를 두 번 보내면 한 번만 더해져요. 그 뒤 시계를 다음 날 00:01로 옮기면 10바이트가 다시 돼요(`inv:d:2026-12-05:bytes === '10'`).
  - `backup_part: 다 모인 자리를 다시 쓰면 그 자리의 manifest.json부터 지워요` — `delta-<EPOCH>-A` 폴더에 설명 `gp1 {}`와 `manifest.json`을 넣어 두고 조각을 보내면 설명이 비고 `manifest.json`이 없어요. `delta-<EPOCH>-B`는 그대로예요.
  - `지우기: 아주 지우기가 안 되면 휴지통으로 보내고 답에 알려요` — 덮어쓸 때 `g.drive.apiDelete = 'ok'`면 옛 파일이 목록에서 없어지고 `trashed:0`. `'deny'`·`'throw'`면 옛 파일이 `trashed === true`로 남고 답이 `trashed:1`.
  - `backup_part: 드라이브가 오류면 internal이고 잠금을 잡은 채 드라이브를 부르지 않아요` — `g.drive.fail = 'boom'` → `{ok:false, code:'internal'}`. 성공한 요청의 `used`에서 `driveInLock === 0`·`fetchInLock === 0`.
- [ ] **Step 2: 실패 확인** — `node --test --test-name-pattern='^(드라이브|backup_part|지우기):' attendance/test/f9-inventory-door.test.js` → FAIL(`unknown_op`).
- [ ] **Step 3: 구현**
  - `invFolder_`: ① `invMe_()`가 비면 `not_owner` ② `c.all['inv:dir:' + kind]`의 폴더가 열리고 휴지통에 없고 `invMine_`이면 그것 ③ `DriveApp.searchFolders("title = '" + 이름 + "' and 'me' in owners and trashed = false")`에서 `invMine_`인 첫 폴더. 찾은 것이 있는데 하나도 `invMine_`이 아니면 `not_owner`(새로 만들지 않아요) ④ 하나도 없을 때만 `DriveApp.createFolder(이름)`. 폴더 번호가 바뀌었으면 속성에 적어요.
  - `invSub_`: `parent.getFoldersByName(name)`에서 휴지통에 없는 것. 남의 것이면 `not_owner`. 없고 `create`면 `parent.createFolder(name)`.
  - `invDelete_`: `UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + item.getId(), {method: 'delete', headers: {Authorization: 'Bearer ' + ScriptApp.getOAuthToken()}, muteHttpExceptions: true})`의 답이 204·200·404면 끝. 그 밖의 답이나 오류면 `item.setTrashed(true)`와 `c.trashed++`.
  - `invBackupId_`의 꼴(약속 4-7): `/^db-(\d{4})(\d{2})(\d{2})-([01]\d|2[0-3])[0-5]\d[0-5]\d-([0-9a-f]{32})$/`, `/^delta-([0-9a-f]{32})-([AB])$/`, `/^photos-(\d{4})(\d{2})(\d{2})-([01]\d|2[0-3])[0-5]\d[0-5]\d$/`. 날짜는 `date = parseDate_(y + '-' + m + '-' + d)`(`parseDate_`는 구분 글자가 있어야 읽어서 `'20261204'`를 그대로 주면 `''`이에요). `''`이면(예: `20261340`) `null`이고, 답의 `date`는 그 `YYYY-MM-DD`예요.
  - `invBackupNow_`: `full`·`delta`는 이름의 판 번호 `=== c.epoch`, `full`·`photos`는 날짜가 `c.day`나 `addDays_(c.day, -1)`.
  - `invBackupDir_`: `photos`는 `[재고 백업]/사진/<id>`, 나머지는 `[재고 백업]/<id>`(`invSub_`).
  - `invOpBackupPart_`의 순서: ① `invBackupId_`·`invBackupNow_` → `bad_backup_id` ② `seq`는 1~99999의 정수, `sha256`은 소문자 16진수 64자, `data`는 `/^[A-Za-z0-9+\/]+={0,2}$/`이고 길이가 4의 배수 → 아니면 `bad_request` ③ `Utilities.base64Decode` → 1~4,194,304바이트가 아니면 `bad_request` ④ `Utilities.computeDigest(SHA_256, 바이트)`의 16진수가 다르면 `bad_hash` ⑤ `Number(c.sp.getProperty('inv:d:' + c.day + ':bytes') || 0) + 크기 > 314572800`이면 `quota_day` ⑥ 폴더를 찾거나 만들고, 폴더 설명이 `gp1 `로 시작하거나 `manifest.json`이 있으면 설명을 비우고 그 파일을 지워요 ⑦ `invPut_(c, 폴더, 'part-' + 다섯 자리 seq, Utilities.newBlob(바이트, 'application/octet-stream', 이름), 설명)` ⑧ `invBump_(c, 'inv:d:' + c.day + ':bytes', 바이트 수)`로 더하고 `invMark_(c, 'ok:' + JSON.stringify({seq, size, trashed}))`. 맨 앞(①보다 먼저)에서 `c.seen`이 `c.op + ':ok:'`로 시작하면 그 뒤의 처음 답을 그대로 돌려줘요(저장·세기를 다시 하지 않아요 **[정함]**).
  - `INV_OPS_.backup_part = {fn: invOpBackupPart_, max: 5657944}`.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. `node attendance/build.js && node --test attendance/test/*.test.js` → 모두 PASS(가짜 드라이브를 넓혀도 `f7-data-protection`이 그대로 통과해야 해요).
- [ ] **Step 5: 커밋**

```bash
git add attendance/Code.gs attendance/dist/Code.gs attendance/test/gas-mock.js attendance/test/f9-inventory-door.test.js
git commit -m "feat(attendance): 재고 입구 드라이브 도우미와 backup_part"
```

### Task 8: `backup_done`·날짜로 정리·`backup_list`·`backup_get`

**Files:**
- Modify: `attendance/Code.gs`(입구 구역)
- Test: `attendance/test/f9-inventory-door.test.js`

**Interfaces:**
- Consumes: Task 6 `invAdmin_`; Task 7 `invFolder_`, `invMine_`, `invSub_`, `invFiles_`, `invDelete_`, `invPut_`, `invBackupId_`, `invBackupNow_`, `invBackupDir_`, `INV_DIR_`, 조각 설명 `'gp1 ' + size + ' ' + sha256`; 기존 `daysBetween_`.
- Produces:
  - `function invOpBackupDone_(c)` → `{parts, total_size, pruned, trashed}`. 다 모인 폴더의 설명 = `'gp1 ' + JSON.stringify({created_at, total_size, parts: 조각 수, chg_max, base_backup_id})`. `full`이면 속성 `inv:full = c.now`. `pruned`는 `full`·`photos`일 때만 정리한 수이고 `delta`면 늘 0이에요.
  - `function invPrune_(c, root)` → 지운 폴더 수(한 번에 20개까지 해 봐요. 실패도 하나로 쳐요).
  - `function invOpBackupList_(c)` → `{current_epoch, epochs: [{epoch, fulls: [줄], delta: 줄|null}], photos: [줄]}`, 줄 = `{backup_id, created_at, total_size, parts, chg_max, base_backup_id}`.
  - `function invOpBackupGet_(c)` → `{manifest}` 또는 `{seq, size, sha256, data}`.

- [ ] **Step 1: 시험 쓰기** (도우미 `sendBackup(g, id, [조각…])`을 만들어 `backup_part`들과 맞는 `manifest`(약속 4-7의 칸 전부)를 돌려받아요)
  - `backup_done: 조각이 다 맞으면 manifest.json을 쓰고 parts·total_size를 답해요` — 조각 2개 뒤 `backup_done` → `{ok:true, parts:2, total_size: 합}`. 폴더에 `manifest.json`이 1개이고 내용이 보낸 `manifest`와 같아요. 폴더 설명이 위 꼴. `full`이면 `inv:full`이 지금, `delta`·`photos`면 안 바뀌어요.
  - `backup_done: 조각이 덜 왔으면 parts_missing과 missing[]` — 조각 3개짜리 `manifest`에 2번을 안 보냈으면 `{code:'parts_missing', missing:[2]}`이고 `manifest.json`이 없어요. 폴더가 아예 없으면 `missing`이 전부.
  - `backup_done: 크기·해시가 받은 것과 다르면 bad_hash` — `manifest.parts[0].sha256`이나 `size`를 바꾸면 `bad_hash`.
  - `backup_done: 같은 이름 조각이 둘이면 덜 온 것으로 봐요` — `g.drive.addFile('part-00001', 폴더, 같은 설명)`으로 하나 더 넣으면 `parts_missing`, `missing:[1]`.
  - `backup_done: manifest의 종류·이름·판 번호가 안 맞으면 bad_backup_id, 모양이 틀리면 bad_request` — `kind:'delta'`를 `db-…`에, `manifest.backup_id`가 다른 이름, `manifest.epoch === EPOCH2`, 그제 날짜 이름 → `bad_backup_id`. `v:2`·`parts:[]`·`total_size`가 합과 다름·`delta`가 아닌데 `base_backup_id`가 있음·`manifest`가 262,145글자, `sha256` 칸이 없음, `server`가 `OTHER`, `server_version` 칸이 없음, `schema_version`이 `'1'` → `bad_request`.
  - `backup_done: 본문 상한은 327,680글자` — `postLen`으로 맞춘 327,680글자의 `backup_done`은 크기에서 안 걸리고 다음 단계(`parts_missing`)까지 가요. 327,681글자는 `bad_request`.
  - `backup_done: 조각 내용을 다시 읽지 않고 남은 옛 조각을 지워요` — `backup_done` 동안 `g.drive.blobReads`가 안 늘어요. 조각 1개짜리 `manifest`인데 폴더에 옛 `part-00002`가 있으면 지워져요.
  - `정리: 날짜로만 지워요` — 시계 2026-12-04. [재고 백업]에 다 모인 폴더를 미리 넣어요: `db-20261104-…`(30일 전)·`db-20261103-…`(31일 전)·`db-20261101-…`(11월의 첫 것)·`db-20251201-…`(12달 전 달의 첫 것)·`db-20251101-…`(13달 전)·`db-20261002-…`(설명 없음, 10월의 이름으로 첫 것)·`db-20261005-…`(10월의 첫 다 모인 것)·`db-20261009-…`, `사진/photos-20261120-…`(14일 전)·`사진/photos-20261119-…`, `delta-<옛 판>-A`(안의 파일이 31일 전)·`delta-<옛 판>-B`(29일 전), 그리고 사장님이 넣은 폴더 `내 자료`. 오늘 치 전체 백업(`db-20261204-…`)의 `backup_done` 뒤 남는 것: `db-20261104`·`db-20261101`·`db-20251201`·`db-20261005`·`photos-20261120`·`delta-…-B`·`내 자료`·오늘 것. 나머지는 없어지고 `pruned === 6`.
  - `정리: delta의 backup_done은 정리하지 않아요` — 위 '날짜로만 지워요'의 폴더들을 넣어 둔 채 `delta-<EPOCH>-A`의 `backup_done` → `pruned:0`이고 옛 폴더가 모두 남아요. 지울 옛 폴더가 0개인 월드와 40개인 월드에서 같은 `delta` `backup_done`의 `used`의 `drive`가 같아요(폴더 수에 따라 늘지 않아요).
  - `정리: 개수로는 안 지워요` — 오늘·어제 이름의 폴더가 100개 있어도 오늘 치 전체 백업(`db-20261204-…`)의 `backup_done` 뒤 30일 안의 옛 백업이 그대로 남아요.
  - `정리: 한 번에 20개까지, 실패해도 backup_done은 성공` — 지울 폴더가 25개면 `pruned === 20`이고 다음 전체 백업의 `backup_done`에서 5. `apiDelete = 'throw'`이고 지울 폴더의 `setTrashed`까지 오류를 내도(시험에서 그 가짜 폴더의 `setTrashed`를 오류를 내는 함수로 바꿔요) `ok:true`이고 `manifest.json`이 있어요. 기록에는 `'[inv] prune: ' + 폴더 이름 + ': Access denied: DriveApp.'` 한 줄이에요.
  - `정리: 한 폴더가 안 지워져도 다음 폴더로 가고, 기록에는 폴더 이름과 오류 글만 남겨요` — 옛 폴더 셋 가운데 가장 오래된 것만 아주 지우기·휴지통이 다 안 되면 나머지 둘은 지워져요(`pruned === 2`). 기록은 그 폴더의 한 줄뿐이고 키·토큰·`Bearer`가 없어요.
  - `backup_list: 관리자 비밀번호가 있어야 하고 틀림은 관리자 칸에 세요` — `admin_pin` 없이 → `bad_request`, 틀리면 `bad_admin_pin`이고 `inv:fa`의 `n`이 올라요(`backup_get`도). 맞으면 `OTHER` 서버 번호·`epoch` 없이도 돼요.
  - `backup_list: 판 번호별로 묶고 다 모이지 않은 폴더는 안 나와요` — `EPOCH`의 `full` 2개와 `delta` A(`created_at` 100)·B(200), `EPOCH2`의 `full` 1개, 조각만 있는 폴더 1개, `photos` 1개 → `epochs`가 2개, `EPOCH` 줄의 `fulls`는 새것부터 2개이고 `delta.backup_id`가 `…-B`. 조각만 있는 폴더는 없어요. `current_epoch`은 마지막 `hello`의 판 번호(없으면 `null`).
  - `backup_get: seq가 없으면 manifest, 있으면 조각` — `{manifest}`가 보낸 것과 같고, `seq:2` → `{seq:2, size, sha256, data}`가 보낸 조각과 같아요. 없는 `backup_id`·없는 `seq`·`manifest.json`이 없는 폴더의 `manifest` → `no_backup`. 꼴이 틀린 이름(`../x`) → `bad_backup_id`. 그제 날짜·다른 판 번호의 이름도 받을 수 있어요.
  - `backup_get: 남의 파일·주인 확인이 안 되는 파일은 안 내줘요` — 조각 파일의 `owner`가 다른 메일이거나 `ownerFail`이면 `not_owner`. 백업 폴더가 남의 것이어도 `not_owner`.
  - `네 기능: admin·claim·backup_list·backup_get은 not_active·epoch·잠금이 같아요` — ① `INV_OPS_`에서 `free:true`인 열쇠가 정확히 이 넷이고, `noEpoch:true`인 열쇠는 이 넷과 `hello`예요 ② 넷을 하나씩(맞는 관리자 비밀번호, `backup_get`은 없는 `db-20261204-030000-<EPOCH>`) (a) `world({claim:false})` (b) `server: OTHER` (c) `epoch: undefined`로 보내면 모두 `not_active`·`bad_request`가 아니에요(`admin`·`claim`·`backup_list`는 `ok:true`, `backup_get`은 `no_backup`. `claim`은 따로 만든 월드에서) ③ `free`가 아닌 나머지 기능(`Object.keys(g.gs.INV_OPS_)`에서 고르니 뒤 태스크가 더하는 기능도 들어가요)은 (b)에서 모두 `not_active` ④ 넷을 섞어 11번 틀린 뒤 12번째에는 넷 모두 맞는 값이어도 `admin_locked`.
- [ ] **Step 2: 실패 확인** — `node --test --test-name-pattern='^(backup_done|정리|backup_list|backup_get|네 기능):' attendance/test/f9-inventory-door.test.js` → FAIL(`unknown_op`).
- [ ] **Step 3: 구현**
  - `invOpBackupDone_`의 순서: ① `invBackupId_`·`invBackupNow_`, 그리고 `manifest.kind`·`manifest.backup_id`·`manifest.epoch`(= `c.epoch`)이 맞는지 → `bad_backup_id` ② `manifest`가 객체이고 `JSON.stringify` 길이가 262,144 이하, `v === 1`, `parts`가 빈 배열이 아니고 줄마다 `seq`(1~99999, 겹치지 않음)·`size`(1~4194304)·`sha256`(64자), `total_size`가 `size`의 합, `created_at`이 정수, `chg_max`가 정수나 `null`, `base_backup_id`가 `delta`일 때만 `db-…` 꼴이고 아니면 `null`, 그리고 약속 4-7의 칸 열세 개(`v, kind, backup_id, epoch, server, server_version, schema_version, created_at, chg_max, base_backup_id, parts, total_size, sha256`)가 모두 있고 `server === c.server`, `sha256`이 소문자 16진수 64자, `server_version`이 40자 이하의 글, `schema_version`이 정수 → 아니면 `bad_request` ③ 줄마다 `invFiles_(폴더, 'part-…')`가 정확히 1개가 아니면 `missing`에 넣고, 하나라도 있으면 `invErr_('parts_missing', {missing})` ④ 파일 설명이 `'gp1 ' + size + ' ' + sha256`과 다르면 `bad_hash` ⑤ `invPut_`로 `manifest.json`을 쓰고, 목록에 없는 `part-` 파일을 지우고, 폴더 설명을 적고, `full`이면 `inv:full`을 써요 ⑥ `info.kind`가 `full`·`photos`일 때만(하루 몇 번) `try { pruned = invPrune_(c, root) } catch`(실패하면 `pruned = 0`). `delta`(하루 144번)는 정리하지 않고 `pruned = 0`이에요 **[계획에서 정함]**: 약속 3-2는 `backup_done`이 정리한다고만 하고 '남은 정리는 다음 번에'를 허락해요. `delta`는 자주 와서 거기서 정리하면 드라이브 부르기만 늘어나요. 남기는 기간이 날 단위라 하루 몇 번이면 충분하고, 정리는 폴더마다 드라이브를 여러 번 불러 10분마다 하면 서버의 백업 요청과 사장님 계정의 동시 실행을 길게 잡아요.
  - `invPrune_`(오래된 이름부터, 20개를 해 보면 멈춰요. 휴지통에 없고 `invMine_`인 폴더만 봐요). 폴더마다 `try/catch`로 감싸서, 한 폴더가 오류를 내면 `console.error('[inv] prune: ' + 폴더 이름 + ': ' + 오류 글 앞 160자)`를 남기고 다음 폴더로 가요 **[정함]**(실패도 20개에 들어가요. 남은 것은 다음 번에):
    - `full`: `daysBetween_(이름의 날짜, c.day) ≤ 30`이면 남겨요. 넘으면, 그 달의 `full` 가운데 설명이 `gp1 `로 시작하는 것 중 이름이 가장 이른 것이고 달 차이(`년×12+월`의 차)가 12 이하일 때만 남겨요. 판 번호는 가리지 않아요.
    - `photos`(`사진` 안): 날짜가 14일을 넘으면 지워요.
    - `delta`: 안의 휴지통에 없는 파일 가운데 가장 새 `getDateCreated()`(파일이 없으면 폴더의 것)가 `c.now`보다 30일 넘게 전이면 지워요.
    - 그 밖의 이름은 건드리지 않아요. 지우기는 `invDelete_(c, 폴더)`.
  - `invOpBackupList_`: `invAdmin_(c, c.b.admin_pin)` → [재고 백업]과 `사진`의 폴더 가운데 `invBackupId_`가 읽고 설명이 `gp1 `로 시작하는 것만. 파일은 열지 않아요(설명만 읽어요). `fulls`·`photos`는 `backup_id` 내림차순, `delta`는 두 자리 가운데 `created_at`이 큰 것, `epochs`는 가장 새 `created_at` 내림차순. `current_epoch` = `inv:seen`의 `epoch`.
  - `invOpBackupGet_`: `invAdmin_` → `invBackupId_`가 `null`이면 `bad_backup_id`(날짜·판 번호는 안 봐요) → 폴더가 없으면 `no_backup` → `seq`가 없으면 `invFiles_(폴더, 'manifest.json')`이 1개일 때 그 내용을 `JSON.parse`, 아니면 `no_backup` → `seq`가 1~99999의 정수가 아니면 `bad_request`, 그 조각이 1개가 아니면 `no_backup`, 있으면 바이트를 읽어 크기·SHA-256·base64로 답해요.
  - `INV_OPS_.backup_done = {fn: invOpBackupDone_, max: 327680}`, `backup_list`·`backup_get`은 `{fn, free: true, noEpoch: true}`.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. `node attendance/build.js && node --test attendance/test/*.test.js` → 모두 PASS.
- [ ] **Step 5: 커밋**

```bash
git add attendance/Code.gs attendance/dist/Code.gs attendance/test/f9-inventory-door.test.js
git commit -m "feat(attendance): 재고 입구 backup_done·날짜 정리·backup_list·backup_get"
```

### Task 9: `status`·`update_info`·`update_part`

**Files:**
- Modify: `attendance/Code.gs`(입구 구역)
- Test: `attendance/test/f9-inventory-door.test.js`

**Interfaces:**
- Consumes: Task 1 `c`, `invErr_`, `CODE_VER`; Task 7 `invFolder_`, `invFiles_`, `invMine_`, `invPut_`, 가짜 드라이브(`g.drive.used`·`limit`·`quotaFail`, `g.drive.addFile`).
- Produces:
  - `var INV_ST_` — 상태 JSON이 받는 칸의 표(약속 4-8의 칸만).
  - `function invStatusOk_(v, rule)` → `boolean`(값 하나가 규칙에 맞는지. 객체·배열은 안으로 들어가 봐요).
  - `function invDrive_()` → `{used_mb, free_mb}`(못 읽으면 둘 다 `null`. 한도가 0 이하(모름·무제한)면 `free_mb`만 `null` **[정함]**).
  - `function invOpStatus_(c)` → `{drive: {used_mb, free_mb}}`. 속성 `inv:st = JSON {at, sac, clock, free}`.
  - `function invVer_(s)` → `[수, 수, 수]` 또는 `null`. `function invOpUpdateInfo_(c)` → `{available, manifest}`. `function invOpUpdatePart_(c)` → `{seq, total, size, data}`.

- [ ] **Step 1: 시험 쓰기** (`FULL` = 약속 4-8의 예시 JSON을 그대로 옮긴 객체)
  - `status: 받은 칸에 서버 번호·판 번호·받은 때·코드 버전·드라이브를 더해 상태.json에 덮어써요` — `post(g,'status',{status: FULL})` → `{ok:true, drive:{used_mb:5120, free_mb:10240}}`. [재고 백업]에 `상태.json`이 1개이고 내용이 `FULL`의 칸 + `server: SERVER, epoch: EPOCH, received_at: 지금, code_ver: 'dev', drive: {…}`. 한 번 더 보내도 파일은 1개. 시트에는 아무것도 안 써요(`suspects(g).length === 0`, `used`의 `book === 0`).
  - `status: 허락되지 않은 칸이나 글은 bad_status_field` — 하나씩 바꿔 봐요: 맨 위에 `memo:'x'`, `windows.note:'x'`, `errors[0].msg:'x'`, `server_version:'0.1.0 (시험)'`, `windows.build`가 41자, `reason:'weekly'`, `mode:'x'`, `windows.smart_app_control:'maybe'`, `cloudflared.service:'x'`, `update.last_result:'x'`, `restarts`가 21줄, `errors`가 21줄, `disk_free_mb:-1`, `disk_free_mb:'120000'`, `backup.full_ok:'yes'`, `windows.active_hours_start:24`, `v:2`, `v` 없음, 맨 위에 `toString:'x'`·`constructor:'x'`, `windows.constructor:'on'` → 모두 `bad_status_field`이고 `상태.json`이 안 생겨요(`internal`이 아니에요).
  - `status: v만 있어도 받고 없는 칸은 null로 둬요` — `{v:1}` → `ok:true`. `update.staged_version:null`·`'0.1.1'`은 둘 다 돼요.
  - `status: 객체가 아니거나 16KB를 넘으면 bad_request` — `status`가 글·배열·없음, `JSON.stringify(status).length`가 16,385 → `bad_request`. 본문 전체는 기본 상한이에요: `{status:{v:1}}`을 `postLen`으로 65,536글자에 맞추면 `ok:true`, 65,537글자면 `bad_request`.
  - `status: 감시가 볼 값만 속성에 둬요` — `inv:st`가 `{at: 지금, sac:'off', clock:-800, free:10240}`. `{v:1}`만 보내면 `sac`·`clock`이 `null`.
  - `status: 드라이브 크기를 못 읽어도 받아요` — `g.drive.quotaFail = true` → `ok:true`, `drive: {used_mb:null, free_mb:null}`.
  - `status: 드라이브 한도가 0 이하면(모름·무제한) 남은 공간은 null이고 감시는 공간 알림을 안 보내요` — `g.drive.limit`이 `0`·`-1`이면 `drive: {used_mb:5120, free_mb:null}`, `inv:st`의 `free === null`이고, `checkMissing` 뒤 `drive_low` 글이 0개예요(0으로 두면 거짓 '공간 부족'이 가요).
  - `update_info: 판이 가장 높은 것을 숫자로 골라요` — [재고 서버 업데이트]에 `goodphone-server-0.9.0.json`·`.exe.gz`와 `goodphone-server-0.10.0.json`·`.exe.gz`(크기가 판 정보와 같음) → `available:true`, `manifest.version === '0.10.0'`이고 칸이 `v, version, size, sha256, sig` 그대로.
  - `update_info: 짝·크기·주인이 안 맞으면 available:false` — `exe.gz`가 없음, 크기가 `size`와 다름, `exe.gz`의 `owner`가 다른 메일·`ownerFail`, 같은 이름 `exe.gz`가 둘 → `available:false`(`manifest`는 그대로 줘요). 폴더가 비었으면 `{available:false, manifest:null}`.
  - `update_info: 남의 판 정보·꼴이 틀린 판 정보·다른 이름 파일은 없는 것으로 봐요` — `owner`가 다른 `goodphone-server-9.9.9.json`, JSON이 깨진 것, `sig`가 127자인 것, 파일 이름과 `version`이 다른 것, `메모.json` → 고르지 않아요.
  - `update: 폴더 밖 같은 이름 파일은 안 내줘요` — 드라이브 맨 위(`g.drive.addFile(이름, null, …)`)와 [재고 백업] 안에 사장님 것 `goodphone-server-9.9.9.json`·`goodphone-server-9.9.9.exe.gz`를 두고 [재고 서버 업데이트]는 비워 두면 `update_info`는 `{available:false, manifest:null}`, `update_part`(`version:'9.9.9', seq:1`)는 `no_update`.
  - `update_part: 2MB씩 잘라 줘요` — 5,000,000바이트 `exe.gz` → `seq:1`은 `{total:3, size:2097152}`, `seq:3`은 `size:805696`. 세 `data`를 base64로 풀어 이으면 원래 바이트와 같아요.
  - `update_part: version·seq가 틀리면 bad_request, 없는 판은 no_update, 남의 파일은 not_owner` — `version:'1.2'`·`'../1.2.3'`·`'1.2.3-x'`, `seq`가 0·1.5·4(=`total+1`)·없음 → `bad_request`. `version:'7.7.7'` → `no_update`. `exe.gz`의 `owner`가 다른 메일·`ownerFail` → `not_owner`. 52,428,801바이트 파일 → `no_update`.
- [ ] **Step 2: 실패 확인** — `node --test --test-name-pattern='^(status|update_info|update_part|update):' attendance/test/f9-inventory-door.test.js` → FAIL(`unknown_op`).
- [ ] **Step 3: 구현**
  - `INV_ST_`의 규칙 글자: `v` = 정확히 1, `t` = 0~9999999999999의 정수, `m` = 0~99999999의 정수, `n` = 0~99999의 정수, `h` = 0~23의 정수, `o` = −9999999999999~9999999999999의 정수, `b` = 참·거짓, `s` = `/^[A-Za-z0-9._-]{0,40}$/`에 맞는 글, 배열 = 그 가운데 하나인 글, 객체 = 안의 칸 표, `[표]` = 그 표의 줄 20개까지. `v`만 꼭 있어야 하고(`=== 1`) 나머지는 없거나 `null`이어도 돼요.

    ```js
    var INV_ST_ = {
      v: 'v', reason: ['daily', 'error', 'start'], mode: ['normal', 'moving', 'not_active', 'clock_wrong', 'setup'],
      sent_at: 't', server_version: 's', schema_version: 'n', started_at: 't',
      restarts: [{ stopped_at: 't', started_at: 't' }], errors: [{ at: 't', code: 's', n: 'n' }],
      backup: { full_at: 't', full_ok: 'b', delta_at: 't', delta_ok: 'b', photos_at: 't', photos_ok: 'b' },
      update: { last_check_at: 't', last_result: ['none', 'staged', 'installed', 'rolled_back', 'bad_signature', 'self_test_failed', 'skipped'], staged_version: 's' },
      disk_free_mb: 'm', db_size_mb: 'm', photos_size_mb: 'm', clock_offset_ms: 'o',
      windows: { build: 's', active_hours_start: 'h', active_hours_end: 'h', reboot_pending: 'b', smart_app_control: ['off', 'on', 'eval', 'unknown'] },
      cloudflared: { version: 's', service: ['running', 'stopped', 'missing'] }
    };
    ```
  - `invOpStatus_`: `status`가 객체(배열·`null` 아님)가 아니거나 `JSON.stringify` 길이가 16,384를 넘으면 `bad_request` → 표가 제 칸으로 갖지 않는(`hasOwnProperty`) 칸이 하나라도 있거나 값이 규칙과 다르면 `bad_status_field` → `invDrive_()`(`DriveApp.getStorageUsed()`·`getStorageLimit()`을 1,048,576으로 나눠 내림. `free_mb`는 0 아래로 안 내려가고, 한도가 0 이하(모름·무제한)면 `null`이에요 **[정함]**. 오류면 둘 다 `null`) → 받은 객체를 복사해 `server`·`epoch`·`received_at = c.now`·`code_ver = CODE_VER`·`drive`를 더하고 `invPut_(c, invFolder_(c, 'backup'), '상태.json', Utilities.newBlob(JSON.stringify(값), 'application/json', '상태.json'), '')` → `inv:st`를 써요(`sac = windows.smart_app_control`, `clock = clock_offset_ms`, `free = drive.free_mb`, 없으면 `null`).
  - `invVer_`: `/^(\d+)\.(\d+)\.(\d+)$/`. 견줄 때는 세 수를 차례로.
  - 업데이트 파일은 언제나 `invFolder_(c, 'update')`의 `getFiles()`·`getFilesByName()`으로만 찾아요(`DriveApp.getFilesByName`처럼 드라이브 전체에서 찾지 않아요).
  - `invOpUpdateInfo_`: `invFolder_(c, 'update')`의 휴지통에 없는 파일 가운데 이름이 `/^goodphone-server-(\d+\.\d+\.\d+)\.json$/`이고 `invMine_`이고 내용이 `{v: 1, version: 이름의 판, size: 1~52428800의 정수, sha256: 16진수 64자, sig: 16진수 128자}`인 것만 모아 판이 가장 높은 것을 골라요. 답의 `manifest`는 그 다섯 칸만 다시 만든 객체예요. `available` = 휴지통에 없는 `goodphone-server-<판>.exe.gz`가 정확히 1개이고 `invMine_`이고 `getSize() === size`.
  - `invOpUpdatePart_`: `version`이 `invVer_`로 안 읽히거나 `seq`가 1 이상의 정수가 아니면 `bad_request` → 폴더에서 그 이름의 휴지통에 없는 파일이 1개가 아니거나 `getSize() > 52428800`이면 `no_update`, `invMine_`이 아니면 `not_owner` → `total = Math.ceil(크기 / 2097152)`, `seq > total`이면 `bad_request` → `getBlob().getBytes()`에서 `(seq − 1) × 2097152`부터 2,097,152바이트까지를 `Utilities.base64Encode`.
  - `INV_OPS_.status`·`update_info`·`update_part` = `{fn: …}`(본문 상한은 기본 65,536).
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. `node attendance/build.js && node --test attendance/test/*.test.js` → 모두 PASS.
- [ ] **Step 5: 커밋**

```bash
git add attendance/Code.gs attendance/dist/Code.gs attendance/test/f9-inventory-door.test.js
git commit -m "feat(attendance): 재고 입구 status(받는 칸만)·update_info·update_part"
```

### Task 10: `probe`와 10분 감시 `invWatch_`

**Files:**
- Modify: `attendance/Code.gs`(`checkMissing`을 둘로 나누기, 입구 구역)
- Modify: `attendance/test/gas-mock.js`(공개 주소 열기)
- Test: `attendance/test/f9-inventory-door.test.js`

**Interfaces:**
- Consumes: Task 1 `invDay_`, `INV_RE_`; Task 4 `invFail_`, `invBump_`; Task 5 `invTell_`(상한이 0인 `pc_down`·`pc_back`·`tunnel_down`은 감시가 때를 봐요); Task 6 `inv:since`·`inv:seen`; Task 8 `inv:full`; Task 9 `inv:st`; 기존 `checkMissing(e)`, `ownerRun_(e)`, `logSuspect_(name, kind, detail)`, `mmdd_(date)`.
- Produces:
  - `function invOpen_(url)` → `{reachable, http, epoch, ms}`. `function invOpProbe_(c)` → 같은 칸.
  - `function invWatch_(now)` → 없음. `now`는 ms. 오류를 밖으로 내지 않아요(부분마다 `try/catch`).
  - `function checkMissingRun_(e)` — 지금 `checkMissing`의 본문(첫 줄 `ownerRun_` 확인만 빼고 글자 그대로).
  - `function checkMissing(e)` — `if (!ownerRun_(e)) return; try { checkMissingRun_(e); } finally { try { invWatch_(Date.now()); } catch (err) { console.error('[inv] watch: ' + String(err && err.message).slice(0, 160)); } }`
  - 가짜 구글: `g.web = {handler: null, calls: []}`. 텔레그램도 드라이브 API도 아닌 주소를 `UrlFetchApp.fetch`가 받으면 `calls`에 `{url, opts}`를 쌓고, `handler(url, opts)`가 돌려준 `{code, body}`로 답해요(`handler`가 오류를 내면 그대로 내요). `handler`가 없으면 지금처럼 `unexpected fetch` 오류예요.

- [ ] **Step 1: 가짜에 더하고 시험 쓰기** (`tgOn(g)` 뒤에. `tick(g, 분)` = 시계를 그만큼 옮기고 `g.gs.checkMissing()`. `HELLO` = `{code:200, body: JSON.stringify({ok:true, epoch:EPOCH})}`. 아래의 'n개'는 모두 `invTexts(g)`로 세요)
  - `probe: 공개 주소를 모르면 no_public_url` — `inv:url`이 없을 때.
  - `probe: 200이고 epoch이 있어야 reachable` — `HELLO` → `{reachable:true, http:200, epoch:EPOCH}`이고 `typeof ms === 'number'`. 부른 주소는 `https://inv.example.com/api/v1/hello`, `opts.followRedirects === false`, `opts.muteHttpExceptions === true`. 302 → `{reachable:false, http:302, epoch:null}`. 200인데 HTML → `reachable:false`. `handler`가 오류 → `{reachable:false, http:0}`. 어느 때도 `g.web.calls.length === 1`(다시 하지 않아요).
  - `감시: hello가 30분 넘게 없으면 pc_down, 6시간에 한 번` — `hello` 뒤 30분의 `tick`에는 0개, 31분째에 `재고 서버 PC가 꺼졌거나 인터넷이 끊긴 것 같아요 (코드: pc_down)` 1개, 10분 뒤에도 1개, 6시간 뒤 2개.
  - `감시: 다시 오면 pc_back 한 번` — 꺼짐 알림 뒤 `hello` → 다음 `tick`에 `재고 서버가 다시 연결됐어요 (코드: pc_back)` 1개, 그다음 `tick`에는 안 늘어요. 꺼짐 알림이 없었으면 `pc_back`도 없어요.
  - `감시: 알림이 안 갔으면 다음 10분에 다시 보내요` — 31분째에 `g.tg.down = true` → 0개이고 `inv:w`의 `down`이 참이 아니에요. 텔레그램을 되살린 다음 `tick` → `pc_down` 1개. `pc_back`도 같아요(못 보냈으면 다음 `tick`에 가요).
  - `감시: 아무도 재고 서버로 안 정했으면 조용해요` — `world({claim:false})`에서 `tick`을 여러 번 → `invTexts(g)` 0개, `g.web.calls.length === 0`.
  - `감시: 밤이나 출퇴근 알림이 없는 날에도 돌고, 밤에는 소리 없이 보내요` — 시계 02:00에 꺼짐 → `pc_down`이 가고 그 글의 `disable_notification === true`. 낮에는 `false`.
  - `감시: 감시가 오류를 내도 checkMissing은 끝나요` — 속성 `inv:w = '{'`·`inv:seen = 'x'`·`inv:st = '['`로 깨 두고 `checkMissing()` → 오류 없이 끝나고 `health:beat`가 적혀요. `console`에 모은 글에 `KEY`가 없어요.
  - `감시: 웹에서 부른 checkMissing은 감시를 안 돌려요` — `inv:url`이 있고 꺼짐 알림을 보낼 때(마지막 `hello`가 31분 전)라도 `g.setActiveUser('')`(웹 앱을 다른 사람이 연 것, `ownerRun_`이 거짓) 뒤 `g.gs.checkMissing()` → `g.web.calls.length === 0`, `invTexts(g)` 0개, 속성 `inv:w`가 안 바뀌어요. `g.setActiveUser('owner@example.com')`으로 되돌린 다음 `checkMissing()`에는 `pc_down`이 가요.
  - `감시: 공개 주소는 1시간에 한 번, PC가 살아 있을 때만 열어 봐요` — `inv:url`이 있고 `handler`가 `HELLO`를 주고 `tick(g, 10)` 앞마다 `hello`를 보내며 12번 → `g.web.calls.length === 2`. `hello`가 31분 넘게 없으면 열지 않아요.
  - `감시: 주소가 안 열리면 tunnel_down, 6시간에 한 번` — `handler`가 오류(또는 502) → `재고 서버는 켜져 있는데 밖에서 주소가 안 열려요. 연결 프로그램을 확인해 주세요 (코드: tunnel_down)` 1개. 1시간 뒤 또 안 열려도 1개, 6시간 뒤 2개. 못 보냈으면 다음 10분에 다시 열어 보고 보내요.
  - `감시: 전체 백업이 36시간 넘게 없으면 backup_stale, 하루 한 번` — `inv:since`가 36시간 + 1ms 전이고 `inv:full`이 없으면 `재고 백업이 하루 넘게 안 됐어요 (코드: backup_stale)` 1개, 같은 날 다시 `tick`해도 1개, 다음 날 2개. `inv:full`이 정확히 36시간 전이면 0개. 1시간 전에 `claim`했고 전체 백업이 아직 없으면 0개.
  - `감시: 상태 값으로 sac_on·drive_low·clock_off` — `inv:st = {at: 지금, sac:'on', clock:-420000, free:1023}` → 글 3개(`재고 서버 PC의 스마트 앱 컨트롤이 켜져 있거나 '평가' 중이에요. '끔'으로 바꿔 주세요(켜져 있으면 다음 시작부터 서버가 막혀요) (코드: sac_on)`, `구글 드라이브 남은 공간이 1GB 아래예요. 재고 백업이 멈출 수 있어요 (코드: drive_low)`, `재고 서버 PC 시계가 7분 틀려요 (코드: clock_off)`), 같은 날 다시는 안 가요. `sac:'eval'`도 보내요. `sac:'unknown'`·`'off'`·`null`, `free:1024`·`null`, `clock:300000`이면 0개(약속 1-12 **[정함]**: `unknown`은 읽지 못한 것이라 알리지 않아요). `at`이 36시간보다 옛날이면 0개. `inv:st`에 `sac:'on'`을 둔 채 `OTHER`가 `claim`하면 다음 `tick`에 `sac_on`이 안 가요.
  - `감시: 잠금을 잡은 채 밖을 열지 않고, 잠금이 바빠도 돌아요` — 감시가 밖으로도 텔레그램으로도 열게 만들어 둬요: `inv:url = 'https://inv.example.com'`, `g.web.handler`가 `HELLO`, 방금 `hello`를 보내 둠(살아 있고 `inv:w`가 없어 주소를 열 때), `inv:st = {at: 지금, sac:'on', clock:0, free:5000}`(`sac_on`이 가요). 그다음 `used(g, () => g.gs.checkMissing())`의 `fetch >= 2`, `g.web.calls.length === 1`, `sac_on` 1개, 그리고 `fetchInLock === 0`·`driveInLock === 0`. `g.setLockBusy(true)`여도 `pc_down`이 가요.
  - `의심기록: 다음 날 하루 한 줄씩 적고 칸을 지워요` — 속성 `inv:d:2026-12-03:pin:김시험 = '4'`·`:adm = '2'`·`:key = '37'`·`:a:disk_low = '1'`·`:bytes = '10'`과 오늘 치 `inv:d:2026-12-04:pin:김시험 = '1'`을 두고 `checkMissing()` → `suspects(g)`에 새 줄 3개: `['김시험', '재고 로그인 비밀번호 틀림', '12/03 하루 합계 4번']`, `['(재고 서버)', '재고 관리자 비밀번호 틀림', '12/03 하루 합계 2번']`, `['(재고 서버)', '재고 연결 키 틀림', '12/03 하루 합계 약 37번']`(일시 칸은 빼고 견줘요). 어제 칸 5개가 모두 없고 오늘 칸은 남아요. 한 번 더 돌려도 줄이 안 늘어요.
  - `의심기록: 틀린 키 횟수를 캐시에서 속성으로 옮겨요` — 틀린 키 5번 뒤 `checkMissing()` → 속성 `inv:d:2026-12-04:key === '5'`. 캐시가 비워져 `'2026-12-04|2'`가 돼도 속성은 `'5'` 그대로(큰 쪽).
  - `의심기록: 자정 뒤 틀린 키 줄은 한 번만` — 2026-12-03 23:55에 틀린 키 5번, 12-04 00:05·00:15·00:25에 `checkMissing()` → `suspects(g)`에 `['(재고 서버)', '재고 연결 키 틀림', '12/03 하루 합계 약 5번']`이 정확히 1줄이고, `g.cache`에 `inv:bk`가 없어요.
  - `시트 불변: 입구 기능은 시트를 안 써요` — `world()`를 만든 바로 뒤 `SpreadsheetApp.getActiveSpreadsheet().getSheets()`(가짜의 `getSheets`)의 탭마다 이름과 `getDataRange().getValues()`를 복사해 두고, `hello`·`claim`·`login`(맞음·틀림)·`today`·`roster`·`admin`(맞음·틀림)·`alert`·`status`·`update_info`·`backup_part`·`backup_done`·`backup_list`·`probe`를 한 번씩 보낸 뒤 탭 목록과 값이 복사본과 `deepEqual`이에요. (`checkMissing`은 빼요. 감시가 시트에 쓰는 것은 의심기록 하루 한 줄뿐인 것을 위 '의심기록' 시험들이 봐요.) 이 시험은 지킴 시험이라 Step 2에서 이미 통과할 수 있어요.
  - `감시: 지난 틀림 칸을 치워요` — `inv:f:` 칸이 `{s: 2시간 전, n:3, u:0}`이면 지우고, `{s: 2시간 전, n:31, u: 10분 뒤}`면 둬요. `inv:fa`도 같아요.
- [ ] **Step 2: 실패 확인** — `node --test --test-name-pattern='^(probe|감시|의심기록|시트 불변):' attendance/test/f9-inventory-door.test.js` → FAIL(`unknown_op`, 알림 0개).
- [ ] **Step 3: 구현**
  - `invOpen_`: `UrlFetchApp.fetch(url + '/api/v1/hello', {method: 'get', followRedirects: false, muteHttpExceptions: true})`. `http = getResponseCode()`. `reachable` = `http === 200`이고 본문이 JSON 객체이며 `epoch`이 `INV_RE_.hex`에 맞을 때. 오류면 `{reachable: false, http: 0, epoch: null}`. `ms` = 앞뒤 `Date.now()`의 차. 다시 하지 않아요.
  - `invOpProbe_`: `c.all['inv:url']`이 없으면 `no_public_url`, 있으면 `invOpen_`. `INV_OPS_.probe = {fn: invOpProbe_}`.
  - `checkMissing` 나누기: 본문을 `checkMissingRun_`으로 옮기기만 하고 한 글자도 안 고쳐요(밤·알림 없음의 일찍 돌아가기가 있어서, 감시는 감싸는 함수의 `finally`에서 불러요. 그때는 안쪽 잠금이 이미 풀려 있어요).
  - `invWatch_(now)`: `sp.getProperties()`를 한 번 읽고 `c = {now, day: invDay_(now).date, sp, all}`. 아래를 차례로, 하나가 실패해도 다음을 해요.
    1. **틀린 키 옮기기**: 캐시 `inv:bk`를 `<d>|<n>`으로 읽어요. 속성 `inv:d:<d>:key`가 `n`보다 작을 때만 `n`으로 써요. `d < c.day`(어제 이전)이면 그렇게 한 번 쓴 뒤 `CacheService.getScriptCache().remove('inv:bk')`로 지워요(아니면 2가 속성을 지운 뒤 다음 10분에 같은 캐시로 다시 써서 의심기록이 10분마다 또 적혀요. 지워도 오늘의 다음 틀린 키는 1부터 다시 세요).
    2. **의심기록**: 이름이 `inv:d:<날짜>:`로 시작하고 날짜가 `c.day`보다 이른 속성마다 — `pin:<이름>`은 `logSuspect_(이름, '재고 로그인 비밀번호 틀림', mmdd_(날짜) + ' 하루 합계 ' + n + '번')`, `adm`은 `logSuspect_('(재고 서버)', '재고 관리자 비밀번호 틀림', 같은 꼴)`, `key`는 `logSuspect_('(재고 서버)', '재고 연결 키 틀림', mmdd_(날짜) + ' 하루 합계 약 ' + n + '번')`, 그 밖(`a:…`·`bytes`)은 줄 없이 — 그리고 그 속성을 지워요. 한 번에 40칸까지.
    3. **지난 틀림 칸**: `inv:f:…`·`inv:fa` 가운데 `invFail_(값, now)`의 `n === 0`인 것을 지워요.
    4. `all['inv:active']`가 없으면 여기서 끝.
    5. **꺼짐·돌아옴**: `seen = inv:seen`, `w = inv:w`(못 읽으면 `{down: false, down_at: 0, probe_at: 0, tun_at: 0}`), `silent` = 한국 시각이 07:00 전이거나 23:00부터. `last = seen.at || Number(all['inv:since']) || 0`이고, `last`가 0이면 5·6을 건너뛰어요. `now − last > 1800000`이면: `!w.down`이거나 `now − w.down_at ≥ 21600000`일 때 `invTell_(c, 'pc_down', {}, {silent})`가 참이면 `w.down = true, w.down_at = now`. 아니면(살아 있음): `w.down`일 때 `invTell_(c, 'pc_back', …)`가 참이면 `w.down = false`.
    6. **공개 주소**: 살아 있고 `all['inv:url']`이 있고 `now − w.probe_at ≥ 3600000`이면 `invOpen_`. 열리면 `w.probe_at = now`. 안 열리면: `now − w.tun_at < 21600000`이면 `w.probe_at = now`만, 아니면 `invTell_(c, 'tunnel_down', …)`가 참일 때 `w.tun_at = w.probe_at = now`(못 보냈으면 둘 다 그대로 두어 다음 10분에 다시 해요).
    7. **백업**: `base = Math.max(Number(all['inv:full']) || 0, Number(all['inv:since']) || 0)`. `base > 0`이고 `now − base > 129600000`이면 `backup_stale`(둘 다 없으면 안 보내요).
    8. **상태**: `st = inv:st`가 있고 `now − st.at ≤ 129600000`일 때만 — `st.sac`가 `'on'`이나 `'eval'`이면 `sac_on`(`'unknown'`·`'off'`·`null`은 보내지 않아요, 약속 1-12 **[정함]**), `st.free`가 수이고 `< 1024`면 `drive_low`, `Math.abs(st.clock) > 300000`이면 `clock_off`(`{n: Math.round(Math.abs(st.clock) / 60000)}`). 7·8의 하루 한 번은 `invTell_`의 상한(1)이 맡아요.
    9. `w`가 바뀌었을 때만 `inv:w`를 써요.
  - 감시는 스크립트 잠금을 스스로 잡지 않아요(`invTell_` 안의 `invBump_`만 잠깐 잡아요).
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. `node attendance/build.js && node --test attendance/test/*.test.js` → 모두 PASS(`checkMissing`을 쓰는 기존 시험이 그대로 통과해야 해요).
- [ ] **Step 5: 커밋**

```bash
git add attendance/Code.gs attendance/dist/Code.gs attendance/test/gas-mock.js attendance/test/f9-inventory-door.test.js
git commit -m "feat(attendance): 재고 입구 probe와 10분 감시(PC 꺼짐·주소·백업·상태, 의심기록 하루 한 줄)"
```

### Task 11: 사장님 화면 카드 '재고 서버 연결'

**Files:**
- Modify: `attendance/Code.gs`(입구 구역, `info_`)
- Modify: `attendance/Admin.html`([설정] 탭, `staffCodeCard` 카드 바로 아래)
- Modify: `attendance/test/gas-mock.js`(`g.serviceUrl`)
- Test: `attendance/test/f9-inventory-door.test.js`

**Interfaces:**
- Consumes: Task 2 `invRandom32_`; Task 7 `invFolder_`, `invPut_`, `invFiles_`, `invDelete_`; Task 9 `invDrive_`; 기존 `adminAuth_(cred)`, `info_(set, a)`, `logSuspect_`, `HEALTH_.ver`, `CODE_VER`, `ScriptApp.getService().getUrl()`, `Admin.html`의 `call(이름, …)`·`A.cred`·`$`.
- Produces:
  - `function adminInvKey(pin, fresh)` → `{link: '<exec 주소>#gpinv1.<키>', made: boolean}`. `fresh === true`면 새 키.
  - `function adminInvTest(pin)` → `{ok: boolean, lines: [{k, ok, text}]}`. `k`는 `key`·`post`·`deploy`·`folder`·`write`·`delete`·`space` 순서.
  - `function invInfo_()` → `{has: boolean, claimed: boolean, seen: ms 또는 0}`. `info_`의 답에 `inv` 칸으로(관리자일 때만. 키 자체는 안 넣어요).
  - `function invExecUrl_()` → `/exec` 주소 글(꼴이 아니면 `''`).
  - 가짜 구글: `g.serviceUrl`(기본 `https://script.google.com/macros/s/TEST/exec`). `ScriptApp.getService().getUrl()`이 이 값을 돌려줘요.
  - `Admin.html`: 카드 `id="invCard"`(`class="card adminOnly"`), 안에 `invState`(상태 글), `invMake`([키 만들기]), `invShow`([연결 정보 보기]), `invFresh`([새 키 만들기]), `invLink`(읽기만 하는 입력 칸), `invCopy`([복사]), `invTest`([확인]), `invMsg`(결과).

- [ ] **Step 1: 시험 쓰기** (`world()`에서 속성 `invKey`·`invGenKey`를 지우고 시작하는 `bare()`를 만들어요)
  - `연결 키: 처음 누르면 키 둘을 만들고 한 줄 연결 정보를 줘요` — `g.gs.adminInvKey(ADMIN)` → `made:true`, `link`가 `/^https:\/\/script\.google\.com\/macros\/s\/TEST\/exec#gpinv1\.[A-Za-z0-9_-]{43}$/`. 속성 `invKey`가 `link`의 키와 같고 `invGenKey`를 base64로 풀면 32바이트. 그 키로 `post(g,'admin',{pin:ADMIN},{key: 그 키})` → `ok:true`.
  - `연결 키: 무작위 바이트가 128~255여도 키를 만들어요(Utilities에는 -128~127로 넘겨요)` — `g.gs.invRandom32_`가 `128, 132, …, 252`(32개)를 돌려주게 바꾸면 `invKey`는 그 바이트의 base64url(Node `Buffer`로 따로 셈한 43자), `invGenKey`는 base64이고, 그 키로 `admin`·`claim`·`roster`가 돼요. 가짜 `Utilities`(`computeDigest`·`computeHmacSha256Signature`·`base64Encode`·`base64EncodeWebSafe`·`newBlob`)는 바이트 배열에 -128~127 정수가 아닌 값이 있으면 오류를 내요.
  - `연결 키: 다시 누르면 같은 키를 보여 줘요` — 두 번째 `adminInvKey(ADMIN)` → `made:false`, 같은 `link`.
  - `연결 키: 새로 만들면 예전 키는 바로 bad_key이고 세대 값 키는 그대로예요` — `adminInvKey(ADMIN, true)` → `made:true`, 다른 키. 예전 키의 `hello`는 `bad_key`, 새 키는 `ok:true`. `invGenKey`와 `roster`의 `gen`들이 앞뒤로 같아요. `inv:active`도 그대로예요.
  - `연결 키: 관리자만, 키는 기록에 안 남아요` — 틀린 값·점장 비밀번호(`246813`)는 오류. `console`에 모은 글과 `suspects(g)`의 글에 키가 없어요. 만들 때 의심기록에 `['(사장님 화면)', '재고 연결 키 만듦', '']` 한 줄(다시 보기에는 안 늘어요).
  - `연결 키: 웹 앱 주소가 /exec 꼴이 아니면 만들지 않고 알려 줘요` — `g.serviceUrl`이 `''`·`https://script.google.com/macros/s/TEST/dev`면 `/배포/`에 맞는 오류이고 `invKey`가 안 생겨요.
  - `연결 키: 잠금 안에서 다시 읽어 덮어쓰지 않아요` — `g.onLock`에서 `invGenKey`에 다른 값을 적어 두면 그 값이 남아요.
  - `연결 키: info에는 있는지·정했는지·다녀간 때만` — 관리자 화면 답의 `info`(예: `adminToday(ADMIN).info`)에서 `inv`가 `{has:true, claimed:true, seen: 마지막 hello의 at}`이고 답 전체 글에 `KEY`가 없어요. `bare()`면 `{has:false, claimed:false, seen:0}`. 점장으로 열면 `inv` 칸이 없어요.
  - `확인 버튼: 다 되면 ok와 일곱 줄` — `g.web.handler`가 `/exec`로 온 POST를 `g.gs.doPost({postData:{contents: opts.payload}})`의 글로 답하게 하고 `adminInvTest(ADMIN)` → `ok:true`, `lines`의 `k`가 위 순서 일곱이고 모두 `ok:true`. 확인이 끝난 뒤 [재고 백업]에 `연결확인.txt`가 없고, 답 전체 글에 `KEY`가 없어요. 보낸 본문의 `op`는 `selftest`예요(입구의 답 `unknown_op`를 '됨'으로 읽어요).
  - `확인 버튼: 안 되는 것은 어디서 막혔는지 알려 줘요` — ① 키가 없으면 `key`가 `ok:false`이고 나머지는 하지 않아요 ② `handler`가 HTML을 주면 `post`의 `text`에 `새 버전`이 들어가요 ③ 속성 `health:ver = 'new1,dev'`면 `deploy`가 `ok:false`이고 `text`에 `배포 관리`가 있어요 ④ `g.drive.fail = 'no permission'`이면 `folder`가 `ok:false`이고 `text`에 `권한`이 있어요 ⑤ `g.drive.apiDelete = 'deny'`면 `delete`가 `ok:false`이고 `text`에 `휴지통`이 있어요(그래도 파일은 휴지통에 가 있어요) ⑥ `g.drive.quotaFail`이면 `space`가 `ok:false`. 어느 때도 오류를 던지지 않고 `ok:false`예요.
  - `화면: 재고 서버 연결 카드가 있어요` — `Admin.html` 글에 `id="invCard"`와 위 여덟 `id`가 있고, `adminInvKey`·`adminInvTest`를 부르는 `call(`이 있고, 카드가 `id="staffCodeCard"` 뒤 `id="joinLinkCard"` 앞에 있어요.
  - `화면: 카드 도움말은 키가 있으면 [연결 정보 보기]로 한 줄을 받으라고 해요` — `id="invCard"`와 `id="invState"` 사이의 도움말 글에 `[키 만들기]`와 `[연결 정보 보기]`가 다 있어요.
- [ ] **Step 2: 실패 확인** — `node --test --test-name-pattern='^(연결 키|확인 버튼|화면):' attendance/test/f9-inventory-door.test.js` → FAIL(`g.gs.adminInvKey is not a function`).
- [ ] **Step 3: 구현**
  - `invExecUrl_`: `ScriptApp.getService().getUrl()`이 `/^https:\/\/script\.google\.com\/(a\/macros\/[^\/]+|macros)\/s\/[A-Za-z0-9_-]+\/exec$/`에 맞을 때만 그 글.
  - `adminInvKey`: `adminAuth_(pin)` → 주소가 `''`면 `throw new Error('웹 앱 주소를 못 읽었어요. 배포한 주소(/exec로 끝나는 사장님 화면)에서 다시 눌러 주세요.')` → `LockService.getScriptLock().waitLock(30000)` → 잠금 안에서 `invKey`·`invGenKey`를 다시 읽어요: `invKey`가 없거나 `fresh === true`면 `Utilities.base64EncodeWebSafe(s8_(invRandom32_()))`에서 `=`를 뺀 43자를 쓰고 `made = true`, `invGenKey`가 없으면 `Utilities.base64Encode(s8_(invRandom32_()))`를 써요(있으면 절대 안 건드려요. 진짜 `Utilities`는 Java byte[]만 받아서 128~255가 섞이면 버튼이 오류를 낼 수 있어요 **[정함]**) → 잠금을 풀고, 만들었으면 `logSuspect_('(사장님 화면)', '재고 연결 키 만듦', '')`.
  - `adminInvTest`: `adminAuth_(pin)` 뒤, 줄마다 `try/catch`로 감싸요(오류 글은 앞 80자만, 키는 넣지 않아요).
    - `key`: `invKey`·`invGenKey`가 있는지. 없으면 `[키 만들기]를 먼저 눌러 주세요.`로 끝.
    - `post`: `UrlFetchApp.fetch(invExecUrl_(), {method: 'post', contentType: 'application/json', payload: JSON.stringify({key: invKey, op: 'selftest', req: Utilities.getUuid(), server: 0이 32개인 글, epoch: null}), muteHttpExceptions: true})`. 답이 JSON이고 `code === 'unknown_op'`면 됨. `bad_key`면 `웹 앱이 다른 시트의 것이에요.`, JSON이 아니면 `웹 앱이 아직 예전 버전이에요. 배포 → 배포 관리 → 연필 → 새 버전 → 배포를 눌러 주세요.`
    - `deploy`: `String(속성[HEALTH_.ver] || '').split(',').indexOf(CODE_VER) > 0`이면 `ok:false`와 같은 '배포 관리' 안내.
    - `folder`: `invFolder_({all: 속성들, sp: sp, now: Date.now(), trashed: 0}, 'backup')`과 `'update'`. 실패면 `드라이브 권한이 없어요. Apps Script 편집기에서 setup을 한 번 실행하고 권한을 허용해 주세요.`(`not_owner`면 `같은 이름의 폴더가 사장님 것이 아니에요.`)
    - `write`: [재고 백업]에 `연결확인.txt`(내용 `ok`)를 `invPut_`으로 쓰고 다시 읽어 같은지.
    - `delete`: 그 파일을 `invDelete_`. `trashed`가 늘었으면 `ok:false`, `아주 지우기가 안 돼서 휴지통으로 보냈어요. 백업은 되지만 드라이브 공간을 더 써요. 이 화면을 개발자에게 보내 주세요.`
    - `space`: `invDrive_()`의 `free_mb`. `null`이면 `ok:false`, 1024 아래면 `ok:false`와 `남은 공간이 1GB 아래예요.`, 아니면 `남은 공간 약 nGB`.
    - `ok` = 모든 줄이 `ok`.
  - `Admin.html`: 카드 글은 쉬운 말로 — 제목 `재고 서버 연결`, 설명 `재고 서버 PC를 설치할 때 한 번 써요. [키 만들기](키가 있으면 [연결 정보 보기])로 나온 한 줄을 복사해서 재고 서버 설치 화면에 붙여넣으세요. 이 한 줄은 비밀번호와 같으니 단톡방에 올리지 마세요.`(키가 있으면 [키 만들기]가 숨고, 비슷한 [새 키 만들기]는 지금 재고 서버를 끊어서 **[정함]**) 키가 없으면 `invMake`만, 있으면 `invShow`·`invFresh`·`invTest`를 보여 줘요(`r.info.inv.has`). `invFresh`는 `confirm('새 키를 만들면 지금 재고 서버의 연결이 끊겨요. 새 한 줄을 재고 서버에 다시 넣어야 해요. 만들까요?')` 뒤에 불러요. `invState`는 `claimed`·`seen`으로 `아직 연결한 재고 서버가 없어요` / `재고 서버가 마지막으로 다녀간 때: …`. `invTest`의 결과는 줄마다 ✓·✗와 `text`를 `invMsg`에 `textContent`로 넣어요(`innerHTML`을 쓰지 않아요). 연결 정보는 화면에 남겨 두지 않게, 탭을 떠나면 `invLink`를 비워요. 화면 코드도 ES5로 써요(이 파일의 다른 코드처럼).
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. `node attendance/build.js && node --test attendance/test/*.test.js` → 모두 PASS. `node attendance/test/ui-check.js`는 브라우저가 있는 곳에서만 돌려요(없으면 건너뛰고 그렇게 적어요).
- [ ] **Step 5: 커밋**

```bash
git add attendance/Code.gs attendance/Admin.html attendance/dist/Code.gs attendance/test/gas-mock.js attendance/test/f9-inventory-door.test.js
git commit -m "feat(attendance): 사장님 화면 '재고 서버 연결' 카드(키 만들기·연결 정보·확인 버튼)"
```

### Task 12: 빌드 크기 상한과 `dist` 맨 위 안내

**Files:**
- Modify: `attendance/build.js`
- Test: `attendance/test/f9-inventory-door.test.js`

**Interfaces:**
- Consumes: `build.js`의 `bundle()`(맨 위 안내 글 `head` 배열), 맨 아래 `if (require.main === module)` 갈래.
- Produces:
  - `const MAX_DIST_BYTES = 950000`.
  - `function checkSize(text)` → 바이트 수. `Buffer.byteLength(text, 'utf8') > MAX_DIST_BYTES`면 `Error`를 던져요.
  - `module.exports = { bundle, codeVersion, slim, checkSize, MAX_DIST_BYTES }`.

- [ ] **Step 1: 시험 쓰기** (`const build = require('../build')`)
  - `빌드: 950,000바이트를 넘으면 멈춰요` — `build.MAX_DIST_BYTES === 950000`. `checkSize('a'.repeat(950000)) === 950000`. `checkSize('a'.repeat(950001))`은 `/950000/`에 맞는 오류. 글자가 아니라 바이트로 재요: `'가'.repeat(316666)`은 되고 `'가'.repeat(316667)`은 오류.
  - `빌드: 지금 dist는 상한 안이고, 넘으면 파일을 쓰기 전에 멈춰요` — `checkSize(build.bundle())`이 오류 없이 끝나요. `build.js` 글에서 `require.main === module` 뒤쪽을 보면 `checkSize(`가 `writeFileSync`보다 먼저 나와요.
  - `빌드: 맨 위 안내에 처음 설치와 코드 바꾼 뒤(새 버전)가 있어요` — `build.bundle()`의 첫 주석 블록(`/**`부터 첫 `*/`까지)에 `처음 설치`, `새 배포`, `코드를 바꿨을 때`, `배포 관리`, `새 버전`, `주소가 바뀌어요`가 있고 백틱이 없어요.
- [ ] **Step 2: 실패 확인** — `node --test --test-name-pattern='^빌드:' attendance/test/f9-inventory-door.test.js` → FAIL(`build.checkSize is not a function`).
- [ ] **Step 3: 구현**
  - `checkSize`의 오류 글: `'dist/Code.gs 가 ' + n + '바이트예요. 상한 ' + MAX_DIST_BYTES + '바이트를 넘었어요(Apps Script에 붙여넣을 수 있는 크기). Code.gs의 설명은 줄 전체 주석으로 옮기고, 그래도 넘으면 멈추고 알려 주세요.'`
  - 맨 아래 갈래: `const text = bundle(); checkSize(text);`를 `writeFileSync` 앞에 두고 `text`를 써요. 오류면 Node가 0이 아닌 값으로 끝나고 `dist`는 그대로예요.
  - `head` 배열의 `쓰는 법` 석 줄을 아래 다섯 줄로 바꿔요(글자 그대로).

    ```js
    ' * 처음 설치: 구글 시트 → 확장 프로그램 → Apps Script → 원래 있던 내용을 지우고 이 파일 전체를 붙여넣기',
    ' *        → 저장 → 위쪽에서 setup 고르고 ▶ 실행(권한 허용) → 배포 → 새 배포 → 웹 앱',
    ' *          (실행: 나 / 액세스: 모든 사용자) → 배포 → 나온 주소가 직원 화면, 주소 뒤에 ?page=admin 이 사장님 화면',
    ' * 코드를 바꿨을 때: 이 파일 전체를 다시 붙여넣기 → 저장 → setup ▶ 실행(권한을 물으면 허용)',
    ' *        → 배포 → 배포 관리 → 연필(수정) → 버전: 새 버전 → 배포. "새 배포"를 누르면 주소가 바뀌어요(재고 서버 연결도 끊겨요)',
    ```
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. `node attendance/build.js`가 찍는 크기가 950,000 아래인지 보고(넘으면 여기서 멈추고 알려요) `node --test attendance/test/*.test.js` → 모두 PASS.
- [ ] **Step 5: 커밋**

```bash
git add attendance/build.js attendance/dist/Code.gs attendance/test/f9-inventory-door.test.js
git commit -m "build(attendance): dist 크기 950KB 상한과 맨 위 안내(처음 설치·새 버전 배포)"
```

### Task 13: README — 개발자 안내와 사장님 확인 순서

**Files:**
- Modify: `attendance/README.md`
- Test: `attendance/test/f9-inventory-door.test.js`

**Interfaces:**
- Consumes: 이 계획의 File Structure(속성·캐시·폴더 이름), Task 11의 카드와 [확인]의 일곱 줄, Task 12의 상한.
- Produces: `README.md`의 새 장 둘 — `## 재고 서버 연결 (재고 서버를 쓸 때만)`(사장님용, `## 코드를 고친 뒤 다시 배포하는 법` 바로 뒤)과 `## 개발자용: 재고 서버 입구(doPost)`(`## 개발자용: 테스트` 바로 뒤).

- [ ] **Step 1: 시험 쓰기**
  - `README: 사장님 확인 순서가 있어요` — `README.md` 글에 제목 `## 재고 서버 연결 (재고 서버를 쓸 때만)`이 있고, 그 장에 `배포 관리`, `새 버전`, `새 배포`, `권한`, `키 만들기`, `[확인]`, `휴지통`이 모두 있어요.
  - `README: 코드를 새로 올릴 때는 1~3번만 하고 키와 재고 서버 PC는 그대로 둬요` — 그 장의 머리글(1번 앞)에 `코드를 새로 올릴 때 이 순서대로`가 없고, `재고 서버(가게 PC)를 처음 연결할 때 1~5번을 이 순서대로 해요.`·`그 뒤에 코드를 새로 올릴 때는 1~3번만 해요(3번은 꼭 같은 배포의 새 버전으로).`·`웹 앱 주소가 그대로라서 연결 키와 재고 서버 PC의 설정은 그대로 둬요.`가 있어요. 장에 `[연결 정보 보기]`와 `[새 키 만들기]는 한 줄이 새어 나갔을 때만 눌러요`가 있어요.
  - `README: 개발자 안내에 속성·폴더·명령이 있어요` — 제목 `## 개발자용: 재고 서버 입구(doPost)`가 있고, 그 장에 `invKey`, `invGenKey`, `inv:active`, `재고 백업`, `재고 서버 업데이트`, `f9-inventory-door.test.js`, `950,000`이 모두 있어요.
  - `README: 진짜 키나 주소가 없어요` — `README.md` 글에 `#gpinv1.` 뒤에 43자가 이어지는 곳이 없어요(예시는 `#gpinv1.<키>`로만 써요).
- [ ] **Step 2: 실패 확인** — `node --test --test-name-pattern='^README:' attendance/test/f9-inventory-door.test.js` → FAIL(제목 없음).
- [ ] **Step 3: 구현** — 아래 내용을 쉬운 한국어(해요체)로 써요.
  - **사장님용 장**(순서 그대로, 번호 목록). 머리글 **[정함]**: 처음 연결할 때 1~5번을 이 순서대로 하고, 그 뒤에 코드를 새로 올릴 때는 1~3번만(3번은 꼭 같은 배포의 새 버전으로) 해요. 웹 앱 주소가 그대로라서 연결 키와 재고 서버 PC의 설정은 그대로 둬요(키는 스크립트 속성에 있어 코드를 바꿔도 남고, 서버가 가진 한 줄의 주소·키가 그대로 맞아요. 사장님은 적힌 그대로 따라 하니 할 일만 적어요):
    1. Apps Script의 코드를 새 `dist/Code.gs`로 통째로 바꿔 붙여넣고 저장해요.
    2. `setup`을 ▶ 실행해요. **권한 창이 뜨면 허용**해요(재고 백업을 사장님 드라이브에 두고, 오래된 백업을 지우는 데 써요. 예전에 드라이브 권한을 이미 허용했으면 안 뜰 수 있어요).
    3. **배포 → 배포 관리 → 연필(수정) → 버전: 새 버전 → 배포**. 이렇게 하면 웹 앱 주소가 그대로예요. "새 배포"를 누르면 주소가 바뀌어서, 직원들에게 새 주소를 알려 주고 재고 서버에도 **[연결 정보 보기]**로 받은 새 한 줄을 다시 넣어야 해요.
    4. 사장님 화면 [설정] → '재고 서버 연결'에서 키가 없으면 **[키 만들기]**, 키가 이미 있으면 **[연결 정보 보기]**로 같은 키의 한 줄을 다시 받아요(새 PC에 설치하거나 웹 앱 주소가 바뀌었을 때만 필요해요) → 나온 한 줄을 복사해 재고 서버 설치 화면에 붙여넣어요. 이 한 줄은 비밀번호예요. **[새 키 만들기]는 한 줄이 새어 나갔을 때만 눌러요**(지금 재고 서버의 연결이 바로 끊겨요) **[정함]**.
    5. **[확인]**을 눌러요. 일곱 줄이 모두 ✓면 끝이에요.
  - 그 아래 표 '이렇게 나오면': `웹 앱이 아직 예전 버전이에요` → 3번을 다시 / `드라이브 권한이 없어요` → 2번을 다시 / `휴지통으로 보냈어요` → 백업은 되지만 공간을 더 쓰니 그 화면을 개발자에게 보내기 / `같은 이름의 폴더가 사장님 것이 아니에요` → 드라이브에서 남이 공유한 [재고 백업] 폴더의 이름을 바꾸기 / `남은 공간이 1GB 아래예요` → 드라이브 비우기 / 재고 서버 설치 화면에서 '연결 키가 달라요' → **[연결 정보 보기]**로 한 줄을 다시 받아 복사(새 키를 만들었으면 새 한 줄).
  - 그 아래 '재고 서버를 설치한 뒤에 한 번 볼 것'(가짜 구글로는 확인하지 못한 것들): 설치 화면의 연결 확인이 되는지, 첫 전체 백업 뒤 드라이브 [재고 백업]에 `db-…` 폴더와 `manifest.json`이 생겼는지, 서버 PC를 30분 넘게 꺼 두면 텔레그램에 `pc_down` 알림이 오는지, 다시 켜면 `pc_back`이 오는지, 설치 화면 ⑤의 '밖에서 열어 보기'가 되는지(안 되면 Cloudflare가 구글의 접속을 막는 것일 수 있어요), 한 달 뒤 31일 지난 `db-…` 폴더가 없어졌는지.
  - **개발자용 장**: 입구가 하는 일 한 문단과 약속 문서 링크(`docs/superpowers/specs/2026-12-04-inventory-stage1-contracts.md` 3장) · 코드 자리(`doPost`, 구역 '재고 서버 입구', 감시는 `checkMissing`의 `finally`) · 이 계획 File Structure의 속성 표·캐시·폴더를 그대로 · 지킬 것(ES5, `_`로 끝나는 이름, 본문·키·비밀번호를 기록하지 않기, 입구 요청은 시트에 안 쓰기, 스크립트 잠금은 세 곳뿐(`invBump_`의 `tryLock(1000)`(한 요청에 한 번만 기다려요), `invGenKey_`의 `tryLock(10000)`, `adminInvKey`의 `waitLock(30000)`)이고 시트·드라이브·`UrlFetchApp`·`notify_`를 부르는 동안에는 안 잡기, 요청에서 온 이름으로 찾을 때는 `hasOwnProperty`, `auth_`·`guard_` 계열을 부르지 않기) · 드라이브의 한계(바이트 파일은 지우고 새로 만들기, 아주 지우기는 Drive API `DELETE` + `ScriptApp.getOAuthToken()`이고 안 되면 휴지통) · 가짜 구글에 더한 것(`g.calls`, `g.lockHeld`, `g.onLock`, `g.cacheTtl`, `g.setNow`, 드라이브의 `owner`·`ownerFail`·`meFail`·`apiDelete`·`apiCalls`·`quotaFail`·`used`·`limit`·`blobReads`, `g.web`, `g.serviceUrl`) · 명령(`node attendance/build.js`, `node --test attendance/test/f9-inventory-door.test.js`, 한 묶음만 `--test-name-pattern='^login:'`) · 빌드가 `dist/Code.gs` 950,000바이트에서 멈춘다는 것.
- [ ] **Step 4: 통과 확인** — 같은 명령 → PASS. `node attendance/build.js && node --test attendance/test/*.test.js` → 모두 PASS(`README.md`는 `dist`에 안 들어가서 크기는 그대로예요).
- [ ] **Step 5: 커밋**

```bash
git add attendance/README.md attendance/test/f9-inventory-door.test.js
git commit -m "docs(attendance): 재고 서버 연결 순서(사장님)와 입구 개발자 안내"
```
