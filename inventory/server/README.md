# 굳폰 재고 서버(가게 PC)

## 무엇인가요

가게 PC에서 도는 재고 서버예요. 이 폴더는 계획 1A, 곧 폰 앱이 쓰는 앱 API(`/api/v1`)와 그 밑의 DB·로그인·출퇴근 입구 연결·입고 받기·사진 받기·번호 찾기까지를 맡아요.

- 1B: PC 화면과 PC용 API
- 2: 출퇴근 입구(구글 앱스 스크립트)
- 3: 윈도우 운영(백업·업데이트)
- 4: 앱 0.1.0

## 돌리기

```
cargo run --locked -- run --data-dir <폴더> [--listen 127.0.0.1:47180]
```

127.0.0.1에만 들어요. 다른 주소는 받지 않아요.

## 시험

```
cd inventory/server && cargo test --locked
cd inventory/server && cargo check --locked --target x86_64-pc-windows-gnu --all-targets
cd inventory && cargo test -p goodphone-core
```

앞의 둘은 서버, 윈도우 타입 확인, 맨 뒤는 core예요.

## 스크립트용 시험 서버

시험용 서버(가짜 출퇴근 입구·가짜 시계 포함)를 띄우고 글 명령으로 다루는 예제예요.

```
cargo run --locked --features testkit --example testkit_server -- [--now <ms>] [--data-dir <폴더>] [--no-world]
```

stdout 첫 줄은 `READY http://127.0.0.1:<포트>`예요. 그 뒤 stdin 한 줄이 명령 하나이고, 답은 한 줄(`OK`, `OK <값>`, `ERR <까닭>`)이에요. `quit`이나 stdin 끝이면 서버를 끄고 0으로 끝나요. 로그는 stderr로만 가요. 다른 인자는 사용법을 stderr에 찍고 2로 끝나요.

| 명령 | 하는 일 | 답 |
|---|---|---|
| `now` | 서버 시계 | `OK <ms>` |
| `clock set <ms>` · `clock add <ms>` | 시험 시계 | `OK` |
| `door mode <normal\|not_active\|bad_key\|no_answer\|old_deploy\|access_setting\|quota>` | 가짜 입구의 답하는 법 | `OK` |
| `door person <이름> <비밀번호> <소속>` (소속이 `-`면 없음) | 사람 더하기 | `OK` |
| `door set_pin <이름> <비밀번호>` · `door remove <이름>` | 비밀번호 바꾸기·사람 빼기 | `OK` |
| `door clock_in <이름> <YYYY-MM-DD> [매장]` · `door clock_out <이름> <YYYY-MM-DD>` | 출퇴근 찍기 | `OK` |
| `hello` | 입구에 지금 인사 | `OK ok` · `OK not_active` · `OK down` |
| `mode moving <on\|off>` · `mode clock_wrong <on\|off>` | 서버 상태 | `OK` |
| `disk <바이트>` | 남은 디스크 | `OK` |
| `seed office <이름>` | 개통실 사람 정하기 | `OK` |
| `seed model <모델명> <색상> <gtin>` | 모델과 박스 번호 넣기 | `OK <model_id>` |
| `devices` | 기기 목록(JSON 한 줄) | `OK [{"device_id","install_id","person","state","shared"}]` |
| `device <approve\|reject\|release\|share> <device_id>` | 관리자로 기기 처리 | `OK` · `ERR <code>` |
| `batch <confirm\|reject> <batch_id> [사유]` | 개통실 사람으로 묶음 처리 | `OK` · `ERR <code>` |
| `sweep_test` | 6시간 지난 시험 묶음 반려 | `OK <n>` |
| `pc public_url` | 서버의 공개 주소를 이 서버의 주소로(PC 화면의 `Origin` 검사용) | `OK <주소>` |
| `pc pending` | 승인을 기다리는 가장 최근 PC 브라우저 | `OK <device_id>` · `ERR none` |
| `seed pc_demo` | PC 끝에서 끝 시험의 세상(나쁜 글이 든 거래처·모델·묶음 하나) | `OK <batch_id>` |
| `seed batches <n>` | 긴 목록: `창동`에 폰 하나씩 든 확인 대기 묶음 n개(1~500) | `OK <n>` |

모르는 명령은 `ERR unknown command: <첫 낱말>`, 인자가 틀리면 `ERR bad arguments`예요. 비밀번호는 답에도 로그에도 되풀이하지 않아요.

## PC 화면

- 주소: `/pc`예요. 설치한 뒤에는 공개 주소 + `/pc`로 열어요(로그인은 `Origin`이 공개 주소와 같아야 하고 쿠키가 `__Host-`라서, 그 주소로 연 화면에서만 돼요). 화면 파일은 exe 안에 들어 있어요(`pc/` 폴더, 빌드 없이 쓰는 ES 모듈).
- 로그인: [개통실]은 이름과 출퇴근 비밀번호 6자리, [관리자]는 관리자 비밀번호예요.
- 처음 쓰는 브라우저는 관리자가 [설정 → 폰·브라우저]에서 [승인]해야 들어가요(그동안 화면은 '관리자 승인을 기다리고 있어요'예요).
- 시험 명령:

```
cd inventory/server && cargo test --locked
cd inventory/server && node --test pc/test/logic.test.mjs
cd inventory/server && node pc/e2e/pc.e2e.cjs
```

`cargo test`는 CSP 머리글·인라인 금지·`innerHTML` 금지·내장 파일을 정적으로 보고(`t31_pc_files`), `node --test`는 화면 논리를 봐요. 둘 다 CI(리눅스·윈도우)에서 돌아요. 끝에서 끝 시험(`pc.e2e.cjs`)은 시험 서버를 띄우고 이미 깔린 Playwright Chromium으로 로그인부터 [확인]까지 해 봐요(성공 0, 실패 1, Playwright 없음 2). GitHub 러너에는 Chromium이 없고 받으려면 `playwright install`이나 바깥 내려받기가 필요해서 **로컬에서만** 돌려요. PC 화면을 고친 뒤에 돌리고, 결과를 커밋 본문에 한 줄로 적어요.

## 진짜 exe 빌드

```
cargo build --release --locked
```

`testkit` 기능을 넣지 않아요. 한 요청이 panic 해도 서버가 죽지 않게 `panic = "unwind"`로 둬요.
