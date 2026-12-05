# 굳폰 재고 1단계 계획 3a: 운영 핵심(백업·되살리기·업데이트·시작 프로그램·설치 화면) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 가게 PC에서 서버가 스스로 살아 있게 하는 일을 만들어요: 매일 전체 백업·10분 바뀐 줄·사진 묶음, 되살리기(설치 화면과 `restore <폴더>`), 서명한 업데이트 받기와 판 바꾸기·되돌리기, 시작 프로그램(`launch`), 설치 화면(47181), PC 옮기기, 상태 파일, 1B 서버 상태 자리(`Ops`)의 진짜 값. 모두 리눅스에서 가짜 입구로 시험해요.

**Architecture:** 윈도우가 없어도 되는 것은 모두 이 계획이에요. 뒤의 일은 30초마다 도는 `ops::tick` 하나가 차례로 정해요(시험은 `tick`을 바로 불러요). 백업은 DB 사본(`VACUUM INTO`)을 gzip으로 눌러 4MB 조각으로 PC 안에 먼저 쓰고 입구에 올려요. 되살리기는 받은 것을 `restore/staged/`에 맞춰 두고 서버를 다시 켜서, 켤 때 듣기 전에만 DB와 사진을 바꿔 넣어요. 판 바꾸기는 자식이 `switch-request.json`을 쓰고 시작 프로그램이 `current` 파일 하나를 바꿔요. 윈도우 서비스·잡 오브젝트·설치·`cloudflared`·CI는 계획 3b예요.

**Tech Stack:** 1A·1B와 같아요(Rust 1.97.0 · tokio 1.54.1 · axum 0.8.9 · rusqlite 0.43.0 · ureq 3.5.2 · serde_json …) + `ring 0.17.14`(이미 `Cargo.lock`에 있는 것을 바로 씀. Ed25519, Task 8) · `flate2 1.1.11`(`rust_backend`만. gzip, Task 3).

**Spec:** 뜻은 설계 `docs/superpowers/specs/2026-12-03-inventory-stage1-server-design.md`(11-1의 설치 화면, 11-3, 11-4, 11-5, 11-6의 47181, 13장의 백업·업데이트·47181, 14장 3, 17장), 모양은 약속 `docs/superpowers/specs/2026-12-04-inventory-stage1-contracts.md`(0-2·0-5·1-9~1-12·3장·4-1~4-8·6장). 둘이 다르면 뜻은 설계, 모양은 약속이 맞아요. 1A·1B 코드(`inventory/server/`)가 사실이에요. 출퇴근 입구는 계획 2로 이미 만들어져 있어서(`attendance/Code.gs`의 `invOp…_`), 가짜 입구는 그 코드의 순서를 따라요.

**먼저 있어야 하는 것:** 1A 18단계, 1B 16단계 모두(특히 1B Task 12의 `src/pc/ops.rs`: `Ops`·`NoOps`·`OpsCell`·`status_json`, `AppState.ops`). 이 계획은 3b보다 먼저예요.

**이 계획이 만들지 않는 것**(3b): 윈도우 서비스(`service` 명령), 잡 오브젝트, 레지스트리 읽기(`WinReal`), `install`·`uninstall`·`setup-key`, `설치.cmd`, `cloudflared` 돕기와 `cloudflared-update`, GitHub Actions 윈도우 작업, 안내서. 이 계획은 그 자리를 `WinProbe` 트레이트(가짜 `FakeWin`, 리눅스 진짜 exe는 `NoWin`)로만 둬요.

### 읽은 법(설계·약속과 다르거나 비어 있던 곳)

| 어디 | 고른 읽기 |
|---|---|
| 설치 화면 ③④가 ⑤보다 앞(설계 11-1) | PC 화면은 Origin이 `public_url`과 같아야 바꾸는 요청이 돼요(1B). 그래서 화면 차례를 ① 연결 → ② 관리자 비밀번호·[새로 시작]/[백업에서 되살리기]·`claim` → ③ 공개 주소·[밖에서 닿는지 확인] → ④ 개통실 이름·매장 짝(PC 화면 [설정]에서 하고, 설치 화면은 확인만) → ⑤ 끝으로 바꿔요. 화면 안의 번호도 이 차례예요 |
| 설치 화면 ①의 `hello`(약속 3-1) | ①의 연결 확인은 `epoch: null`로 보내요. 갓 만든 DB의 판 번호가 입구의 `current_epoch`이 되지 않게요. 뒤의 10분 `hello`는 1A대로 판 번호를 보내요 |
| 되살리기와 `claim`의 차례(설계 11-4) | 받기 → 맞추기 → 다시 켜기(켤 때 바꿔 넣기) → 설치 화면 ②의 `claim`이에요. DB를 듣는 동안 바꾸지 않으려고 다시 켜기를 앞에 둬요. 같은 PC의 백업이면 `claim`이 필요 없어요 |
| `photos::reconcile`(1A Task 15)은 임시 사진을 모두 지움 | `build_state` 안(듣기 전)에서만 불러요. 되살리기도 켤 때 바꿔 넣은 뒤 같은 자리에서 한 번 불러요. 서버가 듣는 동안에는 부르지 않아서 올리는 중인 사진의 임시 파일을 지울 일이 없어요(나이로 거르는 규칙은 두지 않아요) → Task 6 |
| 매일 전체 '새벽 3시쯤' | 한국 03:00부터, 그날(한국 날짜) 그 판 번호의 성공한 전체가 없으면 해요. 판 번호의 첫 전체는 시각과 상관없이 바로예요. 실패하면 30분 뒤 다시. 바쁜 때(9:40~11:20, 19:40~21:20)는 건너뛰어요 |
| 바뀐 줄 묶음 모양(약속 5장이 맡김) | gzip한 JSON `{"v":1,"from_chg","chg_max","tables":[{"name","columns","rows"}]}`. 표는 `TRACKED_V1` 차례 + `events` 맨 뒤. 바쁜 때도 보내요(설계가 피하라는 것은 전체·사진·업데이트뿐) |
| 사진 묶음 '그날 새로 온 사진' | 마지막 묶음 뒤에 받은 사진(`received_at` 커서)이라 하루 놓쳐도 다음 날 따라잡아요. 한 묶음 200MB까지, 남으면 다음 날. 모양은 `GPPB1\n` + 사진마다 `<sha256>\t<크기>\n<바이트>`(gzip 안 함, JPEG라서) |
| 업데이트 '5분 동안 쓰기가 없을 때' | DB 쓰기 트랜잭션이 끝난 수(`Db::write_count`)가 5분 동안 그대로일 때예요. 05:00까지 조용해지지 않으면 다음 날 해요. [지금 업데이트]는 시간 창을 건너뛰고 60초 조용함만 봐요(10분까지 기다림) |
| `last_result` 값(약속 4-8) | 서명 틀림 `bad_signature`, `self-test` 실패 `self_test_failed`, 받아 둠 `staged`, 확정 `installed`, 되돌림 `rolled_back`, 재시작 대기로 그날 건너뜀 `skipped`. 크기·SHA-256 틀림, 중간에 끊김, 50MB 넘음은 `last_result`를 안 바꾸고 오류 `update_check`만 남겨요(지금 판 그대로) |
| PC 맨 위 `backup_stale`(설계 '하루 넘게') | 입구 감시와 같은 36시간: 설치를 끝낸 때와 마지막 성공한 전체 가운데 늦은 것에서 36시간 |
| PC 맨 위 `restored`(기간이 없음) | 되살린 뒤 72시간 |
| 상태 `mode` 값 `setup` | `not_active` → `moving` → `clock_wrong` → `setup`(설치 화면 ⑤ 전) → `normal` 가운데 먼저 맞는 것 |
| 상태 `error`는 '하루 몇 번까지' | 그날(한국 날짜) 처음 생긴 오류 코드마다 한 번, 하루 6번까지. `daily`는 한국 04:00 뒤 그날 첫 `tick`, `start`는 켠 뒤(설치 끝) 첫 `tick` |
| 옮기는 중은 파일에 안 남음(1A `set_moving`) | 다시 켜도 옮기는 중이어야 해서 `mode.json`에 `{"mode":"moving"}`으로 적어요. `not_active`가 오면 그것이 이겨요 |
| `self-test`의 'HTTPS 준비' | rustls로 ureq 에이전트를 만들기까지(밖에 부르지 않음) |
| 업데이트 서명 열쇠가 아직 없음 | `src/update/update_key.hex`는 처음에 0 64자('아직 열쇠 없음')예요. 0 열쇠와 작은 위수 점 열쇠는 `verify_with`가 늘 `BadSignature`이고(ring은 cofactor를 곱하지 않아서 그런 열쇠로는 꾸민 서명이 맞을 수 있어요), `sign_cli`·`pack`은 0 열쇠면 돌지 않아요 → Task 8 |
| 서명 열쇠는 누가 어디서 만드나 | 사장님은 터미널·`cargo`를 못 써요. 그래서 열쇠 짝은 사장님 브라우저에서 만들어요: 개발자가 드라이브로 보낸 `inventory/tools/keygen.html`(밖에 닿지 않는 정적 파일)을 내려받아 두 번 클릭 → 긴 글 '비밀 열쇠'(32바이트 씨앗, 소문자 16진수 64자)는 GitHub 비밀값 `UPDATE_SIGNING_KEY`에만 · 짧은 글 '공개 열쇠'(64자)는 개발자에게 → `update_key.hex`로 커밋. 서명하는 쪽은 그 씨앗을 ring `Ed25519KeyPair::from_seed_and_public_key(씨앗, 박힌 공개 열쇠)`로 읽어요(`from_seed_unchecked`로 만든 뒤 공개 열쇠가 같은지 봐요). 개발자용 `examples/update_key.rs keygen`은 시험·예비용이고 안내서에 없어요 → Task 8 |

## Global Constraints

- **공개 저장소예요.** 진짜 IMEI·일련번호·직원 이름·도메인·사장님 자료를 쓰지 않아요. 시험 값은 1A의 지어낸 세상(`김시험`·`이시험`·`박시험`(735190)·`테스트`, 위치 `본점`·`창동`·`다산`)과 `https://inv.example.com`·`https://script.google.com/macros/s/TEST/exec`·`TEST-DOOR-KEY`처럼 누가 봐도 가짜인 값만 써요. 연결 정보 시험 값은 `https://script.google.com/macros/s/TESTDEPLOY/exec#gpinv1.` + `"a"` 43자예요.
- GitHub 릴리스·태그를 만들지 않아요. push 하지 않아요. `upload` 가지를 만들지 않아요.
- **비밀**(관리자 비밀번호, 공유 키, 한 번 열쇠, 쿠키 값, 서명 열쇠)은 로그·`events`·오류 글·상태 JSON·시험 출력에 남기지 않아요. 그런 값을 든 타입에는 `Debug`를 derive 하지 않아요. 관리자 비밀번호는 요청을 처리하는 동안 메모리에만 있고 파일·DB에 쓰지 않아요. 시험이 실패할 때도 본문 전체를 찍지 않고 `code`·상태 숫자만 찍어요.
- 도구: rustc 1.97.0, edition 2021. 모든 시험이 리눅스와 `windows-latest`에서 통과해야 해요: `tempfile` 임시 폴더, `Path::join`, `127.0.0.1:0`, `std::env::consts::EXE_SUFFIX`, `/tmp`·유닉스 권한·셸 스크립트·`\n` 줄바꿈·경로 구분자 가정 없음. 자식 프로세스 시험은 `env!("CARGO_BIN_EXE_goodphone-server")`를 판 폴더로 복사해 써요. 윈도우에서만 되는 코드는 `#[cfg(windows)]`이고 이 계획에는 없어요(3b).
- 의존성: 1A·1B의 것 + `ring = "0.17.14"`(Task 8) + `flate2 = { version = "1.1.11", default-features = false, features = ["rust_backend"] }`(Task 3). `flate2`는 `Cargo.lock`에 `adler2 2.0.1`·`crc32fast 1.5.6`·`flate2 1.1.11`·`miniz_oxide 0.9.1`·`simd-adler32 0.3.10` 다섯 줄만 더해요(계획을 쓸 때 `cargo info`와 한 번의 `cargo check --target x86_64-pc-windows-gnu`로 확인했어요. 1A 서버의 윈도우 release exe는 3.9MB, gzip 2.05MB였어요). 다른 크레이트는 더하지 않아요.
- DB는 1A 규칙 그대로예요: `DELETE`·`INSERT OR REPLACE` 금지, 덮어쓰기는 `ON CONFLICT … DO UPDATE`, `chg`는 트리거가, `Db::write` 안에서 입구를 부르지 않아요. 바뀜 번호가 없는 `local_kv`·`backup_runs`만 이 계획이 써요. `local_kv` 키는 모두 `ops_`로 시작해요: `ops_update`(`{last_check_at, last_result, staged_version}`), `ops_drive`(`{used_mb, free_mb, at}`), `ops_photos_cursor`(정수 ms), `ops_restored`(`{backup_at, at}`), `ops_status`(`{day, daily, errors, boot}`). 예외 하나: 되살릴 **사본** 파일(`restore/staged/restored.sqlite`)을 맞출 때만 `local_kv`의 `ops_` 줄과 `backup_runs` 줄을 `DELETE`해요(옛 PC의 진행 값이라서).
- 시각은 `st.clock.now_ms()`만, 한국 날짜·시각은 늘 UTC+9(`clock::kst_date`, `ops::kst_minute`). 바쁜 때(`ops::busy`) = 한국 09:40~11:20, 19:40~21:20(시작 포함, 끝 빼기).
- 입구: 뒤의 일은 `CallClass::Background`, `probe`는 `CallClass::Probe`, 설치 화면에서 사람이 기다리는 것은 `CallClass::Person`이에요. 판 번호 없이(`epoch: null`) 보내는 것은 `DoorClient::call_without_epoch`뿐이고 `hello`·`admin`·`claim`·`backup_list`·`backup_get`만 돼요(Task 1).
- 자리(데이터 폴더 `<D>`, 프로그램 폴더 `<P>`):

  | 자리 | 뜻 |
  |---|---|
  | `<D>/setup.json` | `{"v":1,"done_at":<ms>}`. 없으면 설치 화면이 안 끝난 것 |
  | `<D>/setup-key.json` | 한 번 열쇠 `{"hash":<sha256 16진수>,"expires_at":<ms>}`(3b의 `setup-key`가 써요) |
  | `<D>/logs/server-YYYYMMDD.log` · `launcher-YYYYMMDD.log` · `child-stderr.log` | 로그(한국 날짜, 30일) |
  | `<D>/run.json` · `<D>/restarts.json` | 켜짐 기록 `{pid, version, started_at, beat_at}` · 재시작 20줄 |
  | `<D>/backup/local/<backup_id>/` | PC 안 사본(`part-00001`…·`manifest.json`, 드라이브와 같은 모양), 7일 |
  | `<D>/backup/work/` | 만드는 중인 사본(켤 때 비워요) |
  | `<D>/backup/pre-update/<옛판>-to-<새판>-<YYYYMMDD-HHMMSS>.sqlite` | 업데이트 직전 사본, 새 것 2개 |
  | `<D>/restore/download/` · `<D>/restore/staged/` · `<D>/restore/pending.json` | 받는 중인 백업 파일(백업마다 조각을 이은 파일 하나) · 맞춰 둔 되살리기(`restored.sqlite`·`photos/`) · `{"v":1,"backup_id","backup_at","staged_at","source"}` |
  | `<D>/db/before-restore-YYYYMMDD-HHMMSS/` | 되살리기 전 DB(지우지 않아요) |
  | `<D>/rotate-epoch` · `<D>/update-result.json` | 시작 프로그램이 되돌린 뒤 남기는 표시 · `{"v":1,"result","version","at"}` |
  | `<P>/current` · `<P>/versions/<판>/goodphone-server<EXE_SUFFIX>` | 지금 판(글 한 줄) · 판 폴더 |
  | `<P>/staging/<판>.exe.gz` · `<P>/staging/<판>/goodphone-server<EXE_SUFFIX>` | 받은 것 · 푼 것 |
  | `<P>/switch-request.json` · `<P>/launcher-state.json` | `{"v":1,"version","pre_update_db","requested_at"}` · 바꾸는 중의 상태 |

- 끝 코드: 자식 `run`은 0 = 멈춤, 1 = 켜지 못함, 2 = 사용법 틀림, **3 = 바로 다시 켜 줘요**(되살리기를 맞춤). `ops::EXIT_RESTART = 3`. `run`은 표준 입력 EOF(`--supervised`)나 `core.exit_wait()` 가운데 먼저 오는 것으로 멈추고, 끝 코드는 `core.exit_requested().unwrap_or(0)`이에요.
- 주석과 `message`는 쉬운 한국어 해요체, 식별자는 영어예요.
- **명령**: `cd inventory/server && cargo test --locked`(Task마다 전체가 통과), 윈도우 타입 확인 `cargo check --locked --target x86_64-pc-windows-gnu --all-targets`(오류 0).
- **커밋**: Task마다 하나(시험과 구현을 같이). 제목은 한국어 + `feat(server):`·`test(server):`. 본문 끝에 실행하는 세션이 알려 주는 꼬리말을 붙여요. `git add`는 Task에 적은 경로만 해요.

## Review Focus

1. **전체 + 바뀐 줄로 되살린 DB가 지금 DB와 같아요**(무작위로 넣고 바꾸고 지운 뒤, 고유 색인을 서로 바꾸는 줄까지) → Task 4 `t36_backup_delta::full_plus_delta_equals_live`.
2. **업데이트가 하나라도 틀리면 지금 판 그대로예요**(서명·옛 판·SHA-256·크기·중간 끊김) → Task 9 `t41_update_fetch::bad_update_keeps_current`.
3. **새 판이 서지 않으면 3번 뒤 업데이트 직전 DB와 옛 판으로 돌아가고 판 번호를 새로 만들어요. 서버 번호는 그대로예요** → Task 11 `t43_switch::broken_version_rolls_back`.
4. **47181은 다른 Host·전달 머리글·다른 Origin을 거절하고, 한 번 열쇠는 한 번·10분만 돼요** → Task 12 `t44_setup_gate::setup_refuses_foreign_requests`, `one_time_key_once_10min`.
5. **되살리기는 켤 때 듣기 전에만 DB와 사진을 바꿔요**(맞춰 두는 동안 올리는 중인 사진의 임시 파일과 DB가 그대로) → Task 6 `t38_restore::staged_restore_waits_for_restart`.

---

## File Structure

`inventory/server/`(1A·1B 꾸러미에 더해요)

| 파일 | 맡은 일 하나 |
|---|---|
| `src/ops/mod.rs` | 운영 숫자, `Core`(시작 때·재시작·오류 표·끝 요청·조용함), 바쁜 때, `local_kv` 읽기·쓰기, 설치 끝 표시 |
| `src/ops/win.rs` | `WinProbe` 트레이트, `NoWin`, `FakeWin` |
| `src/ops/runlog.rs` | 날마다 로그 파일·30일 정리, 켜짐 기록(`run.json`)·재시작 표 |
| `src/ops/status.rs` | 상태 JSON(약속 4-8)과 보내는 때 |
| `src/ops/real.rs` | 1B `Ops`의 진짜 값(`RealOps`) |
| `src/ops/tick.rs` | 30초마다 할 일 정하기(`tick`)와 그 돌기 |
| `src/backup/mod.rs` | 백업 이름·목록 파일·조각·gzip·PC 안 사본·입구에 올리기·장부 |
| `src/backup/full.rs` | 매일 전체(사본·확인·때) |
| `src/backup/delta.rs` | 바뀐 줄 모으기·더하기·때 |
| `src/backup/photos.rs` | 사진 묶음 만들기·풀기·때 |
| `src/restore.rs` | 고르기·받기·맞추기(`staged`)·켤 때 바꿔 넣기·폴더에서 |
| `src/update/mod.rs` | 판 정보 확인(Ed25519·판·크기), 박힌 공개 열쇠, 서명 도구 함수 |
| `src/update/update_key.hex` | 공개 열쇠 64자(처음엔 0) |
| `src/update/fetch.rs` | 6시간 확인·조각 받기·`staging`·`self-test` 부르기 |
| `src/update/install.rs` | 설치 때·조용함·업데이트 직전 사본·바꾸기 요청 |
| `src/selftest.rs` | `self-test` 명령의 몸 |
| `src/launcher.rs` | 시작 프로그램: `current`·자식 지키기·멈춤·판 바꾸기·건강 확인·되돌리기·확정 |
| `src/setup/mod.rs` | 47181 길잡이와 화면 파일 |
| `src/setup/gate.rs` | 47181 문지기(Host·전달 머리글·Origin·세션·한 번 열쇠) |
| `src/setup/steps.rs` | 설치 화면 단계 API |
| `src/setup/page.html` · `setup.js` · `setup.css` | 설치 화면(인라인 스크립트 없음, `textContent`만) |
| `examples/update_key.rs` | 개발자용 열쇠 만들기·서명(`keygen`·`sign`, 시험·예비용) |
| `tests/t33_door_ops.rs` … `tests/t48_tick_main.rs` | Task마다 시험 하나 |

그 밖: `inventory/tools/keygen.html`(사장님이 브라우저에서 서명 열쇠 짝을 만드는 정적 파일, Task 8).
고치는 1A·1B 파일: `src/lib.rs`, `src/main.rs`, `src/config.rs`, `src/log.rs`, `src/mode.rs`, `src/db/mod.rs`, `src/door/mod.rs`, `src/door/fake.rs`, `src/testkit.rs`, `src/pc/notices.rs`(1B, Task 15), `Cargo.toml`, `Cargo.lock`.

| Task | 앞에 있어야 하는 Task | 시험 |
|---|---|---|
| 1 | 1A·1B | `t33_door_ops` |
| 2 | 1 | `t34_ops_base` |
| 3 | 2 | `t35_backup_full` |
| 4 | 3 | `t36_backup_delta` |
| 5 | 3 | `t37_backup_photos` |
| 6 | 4, 5 | `t38_restore` |
| 7 | 3 | `t39_status` |
| 8 | 2 | `t40_update_sign` |
| 9 | 8 | `t41_update_fetch` |
| 10 | 2 | `t42_launcher` |
| 11 | 9, 10 | `t43_switch` |
| 12 | 2 | `t44_setup_gate` |
| 13 | 6, 7, 12 | `t45_setup_steps` |
| 14 | 13 | `t46_moving` |
| 15 | 7, 11 | `t47_real_ops` |
| 16 | 1~15 | `t48_tick_main` |

`src/lib.rs`·`src/main.rs`·`src/testkit.rs`를 여러 Task가 고쳐서 한 번에 하나씩 해요.

---
### Task 1: 가짜 입구의 운영 기능 · 판 번호 없는 부르기

**Files:**
- Modify: `inventory/server/src/door/mod.rs`(`call_without_epoch`, `NO_EPOCH_OPS`), `inventory/server/src/door/fake.rs`(여덟 기능과 가짜 드라이브)
- Test: `inventory/server/tests/t33_door_ops.rs`

**Interfaces:**
- Consumes: 1A `DoorClient::{call, exchange}`·`CallClass`·`DoorErr`·`RawReply`, `FakeDoor`(`seen`·`count`·`set_op_mode`·`set_admin_pin`), `clock::{kst_date, kst_prev_date}`, `ids::{sha256_hex, is_sha256_hex}`, `base64`.
- Produces:
  ```rust
  // src/door/mod.rs
  pub const NO_EPOCH_OPS: [&str; 5] = ["hello", "admin", "claim", "backup_list", "backup_get"];
  impl DoorClient {
      /// 봉투의 epoch을 null로 보내요(약속 3-1). NO_EPOCH_OPS 밖의 op면 보내지 않고 Refused{code:"bad_request"}.
      pub async fn call_without_epoch(&self, op: &str, fields: Value, class: CallClass) -> Result<Value, DoorErr>;
  }
  // src/door/fake.rs
  #[derive(Clone, Debug)]
  pub struct DriveFolder { pub backup_id: String, pub parts: BTreeMap<u32, Vec<u8>>, pub manifest: Option<Value> }
  impl FakeDoor {
      pub fn drive_backups(&self) -> Vec<DriveFolder>;              // 이름 차례
      pub fn drive_status(&self) -> Option<Value>;                  // 마지막 상태.json(입구가 더한 칸 포함)
      pub fn put_update(&self, version: &str, exe_gz: &[u8], manifest: Value);
      pub fn set_probe(&self, reachable: bool, http: u16, epoch: Option<&str>);
      pub fn set_drive_space(&self, used_mb: Option<i64>, free_mb: Option<i64>);
      pub fn public_url(&self) -> Option<String>;                   // hello가 받아 둔 주소
      pub fn day_bytes(&self) -> u64;                               // 오늘(한국 날짜) 받은 조각 바이트
      pub fn set_day_bytes(&self, n: u64);                          // 오늘 받은 양을 미리 채워요(하루 상한 시험)
  }
  ```

정한 값(가짜 입구는 `attendance/Code.gs`의 `invOpBackupPart_`·`invOpBackupDone_`·`invOpBackupList_`·`invOpBackupGet_`·`invOpStatus_`·`invOpUpdateInfo_`·`invOpUpdatePart_`·`invOpProbe_`와 같은 차례로 봐요):
- `exchange`는 그대로 두고 봉투를 만드는 곳에 `epoch` 자리 값을 받게 나눠요(`Some(settings.epoch())` 또는 `None` → JSON `null`). `call`·`hello`·`login`… 은 지금처럼 판 번호를 보내요.
- `KNOWN_OPS`에 `backup_part`·`backup_done`·`backup_list`·`backup_get`·`status`·`update_info`·`update_part`·`probe`를 더해 15개예요. `FREE_OPS`·`NO_EPOCH_OPS`는 그대로예요(`NotActive`여도 `backup_list`·`backup_get`은 답해요).
- 백업 이름: `^db-\d{8}-([01]\d|2[0-3])[0-5]\d[0-5]\d-[0-9a-f]{32}$`, `^delta-[0-9a-f]{32}-[AB]$`, `^photos-\d{8}-([01]\d|2[0-3])[0-5]\d[0-5]\d$`. `backup_part`·`backup_done`은 full·delta의 판 번호가 봉투의 `epoch`과 같고 full·photos의 날짜가 가짜 시계(`now` = 시계 + skew)의 한국 오늘이나 어제여야 해요. 아니면 `bad_backup_id`.
- `backup_part`: `seq` 1~99,999 정수, `sha256` 64자 소문자, `data` base64(길이 4의 배수) → 아니면 `bad_request`. 바이트 1~4,194,304가 아니면 `bad_request`, SHA-256이 다르면 `bad_hash`, 오늘 받은 양 + 이것이 314,572,800을 넘으면 `quota_day`. 다 모인 폴더(`manifest` 있음)에 조각이 오면 `manifest`를 먼저 지워요. 같은 `seq`는 덮어써요. 답 `{seq, size}`.
- `backup_done`: 약속 4-7의 열세 칸(`v` 1, `kind`·`backup_id`·`epoch`이 이름·봉투와 같음, `server` = 봉투, `created_at` 정수, `chg_max` 정수나 `null`, delta면 `base_backup_id`가 full 이름이고 아니면 `null`, `parts` 1줄 이상·`seq` 겹침 없음, `total_size` = 크기 합, `sha256` 64자). 이름·종류·판 번호가 틀리면 `bad_backup_id`, 모양이 틀리면 `bad_request`, 없는 조각은 `parts_missing`(+ `missing:[seq…]`), 크기·SHA가 다르면 `bad_hash` → 맞으면 `manifest`를 남기고 목록에 없는 조각을 지워요. 답 `{parts, total_size}`.
- `backup_list`(`admin_pin` 확인, 틀리면 `bad_admin_pin`): 다 모인 폴더만, 판 번호마다 `{epoch, fulls[](새 이름부터), delta(두 자리 가운데 created_at이 큰 것, 없으면 null)}`, 판 번호는 가장 새 `created_at`부터, `photos[]`는 새 이름부터, 줄은 `{backup_id, created_at, total_size, parts, chg_max, base_backup_id}`. `current_epoch` = 마지막으로 판 번호를 보낸 `hello`의 그 값(없으면 `null`).
- `backup_get`(`admin_pin`): 이름 꼴만 보고(날짜·판 번호는 안 봐요) 없으면 `no_backup`. `seq` 없음 → `{manifest}`(다 모인 것만), 있음 → `{seq, size, sha256, data}`.
- `status`: `status`가 객체이고 JSON 글 16,384자 안 → 아니면 `bad_request`. 칸 표는 `Code.gs`의 `INV_ST_`과 같아요(없는 칸·모르는 값·`^[A-Za-z0-9._-]{0,40}$`가 아닌 글·21줄 넘는 표 → `bad_status_field`). 맞으면 받은 것에 `server`·`epoch`·`received_at`·`code_ver:"fake"`·`drive`를 더해 `drive_status()`로 남기고 `{drive}`로 답해요. `drive` 처음 값은 `{used_mb: 1000, free_mb: 14000}`.
- `update_info`: `put_update`로 넣은 판 정보 가운데 판(숫자로 견줌)이 가장 높은 것 → `{available: exe가 있고 크기가 같음, manifest}`, 없으면 `{available:false, manifest:null}`. `update_part`: `version`이 `숫자.숫자.숫자`가 아니거나 `seq`가 1~`total` 밖 → `bad_request`, 없는 판 → `no_update`, 맞으면 `{seq, total, size, data}`(2,097,152바이트씩).
- `probe`: `hello`가 `public_url`을 준 적이 없으면 `no_public_url`, 있으면 `set_probe`의 값 `{reachable, http, epoch, ms: 1}`(처음 값은 `false`·0·`null`).
- `seen()`은 `key`·`pin`·`admin_pin`에 더해 `data`도 `"<hidden>"`으로 적어요(조각이 커서요).

- [ ] **Step 1: 시험 쓰기**(`tests/t33_door_ops.rs`. `TestServer::start()`의 `ts.state.door`와 `ts.door`를 써요. 조각은 시험 안에서 만든 바이트예요)
  - `epochless_only_for_five_ops`: `call_without_epoch("backup_list", json!({"admin_pin":"735190"}), Person)` → `Ok`이고 `epochs` 칸이 있고 마지막 `seen().epoch == None` · `call_without_epoch("status", json!({}), Background)` → `Err(Refused{code == "bad_request"})`이고 `door.count("status") == 0` · 보통 `call("update_info", …)`의 `seen().epoch == Some(<판 번호>)`.
  - `backup_part_rules`: 판 번호가 다른 `db-…` → `bad_backup_id` · 한국 날짜로 사흘 전 `db-…` → `bad_backup_id` · SHA가 다름 → `bad_hash` · 4,194,305바이트 → `bad_request` · 맞음 → `{seq:1, size}`이고 `day_bytes()`가 그만큼 · `set_day_bytes(314_572_000)` 뒤 1,000바이트 조각 → `quota_day`.
  - `backup_done_list_get`: 조각 둘 → `backup_done` → `{parts:2, total_size}` · `backup_list`의 그 판 번호 `fulls[0].backup_id`가 그 이름 · 조각 2가 없는 다른 백업의 `backup_done` → `parts_missing`, `missing == [2]` · `backup_get` `seq` 없음 → 보낸 `manifest`와 같음, `seq:1` → `sha256`·`data`가 보낸 것과 같음 · 틀린 비밀번호 → `bad_admin_pin` · 없는 이름 → `no_backup`.
  - `delta_slot_rewrite_hides_until_done`: `delta-<e>-A` 다 모음 → 목록 `delta.backup_id`가 A · A에 조각 하나 더 → 목록 `delta == null` · 다시 `backup_done` → A가 돌아와요.
  - `status_validates_fields`: `{"v":1,"reason":"daily","windows":{"build":"김시험"}}` → `bad_status_field` · 모르는 칸 `"memo"` → `bad_status_field` · 맞는 상태 → `{drive:{used_mb:1000, free_mb:14000}}`, `drive_status()`에 `server`·`epoch`·`received_at`·`code_ver`가 더해져 있어요 · `set_drive_space(None, None)` 뒤 → `{used_mb:null, free_mb:null}`.
  - `update_info_and_parts`: `put_update("0.9.0", …)`·`put_update("0.10.0", 5,000,000바이트, …)` → `manifest.version == "0.10.0"`, `available == true` · 조각 `1..=total`(`total == 3`)을 이으면 넣은 바이트와 같음 · `seq: 4` → `bad_request` · `version:"0.11.0"` → `no_update`.
  - `probe_needs_public_url`: → `no_public_url` · `ts.state.door.hello(Some("https://inv.example.com"))` 뒤 `set_probe(true, 200, Some(<판 번호>))` → `{reachable:true, http:200, epoch:<판 번호>}`, `door.public_url() == Some("https://inv.example.com")`.
  - `secrets_and_data_hidden_in_seen`: 위 호출 뒤 `seen()`의 어느 `fields`에도 `735190`·`TEST-DOOR-KEY`·보낸 base64 글이 없고 `data == "<hidden>"`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t33_door_ops` → FAIL(`call_without_epoch`·`drive_backups` 없음으로 컴파일 실패).
- [ ] **Step 3: 구현** — 위대로. 가짜 드라이브는 `Inner`에 `drive: BTreeMap<String, DriveFolder>`, `status: Option<Value>`, `updates: BTreeMap<String, (Value, Vec<u8>)>`, `probe: (bool, u16, Option<String>)`, `drive_space`, `public_url`, `last_epoch`, `bytes_day: (String, u64)`로 둬요. 상태 칸 표는 `fake.rs` 안의 `fn status_ok(v: &Value, rule: &Rule) -> bool`(`INV_ST_`을 옮긴 것)이에요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/door/mod.rs inventory/server/src/door/fake.rs inventory/server/tests/t33_door_ops.rs` → `test(server): 가짜 입구에 백업·상태·업데이트·probe 기능과 판 번호 없는 부르기`

---
### Task 2: 운영 바탕(`Core`, 로그 파일, 켜짐 기록, 바쁜 때, `run` 플래그, 시험 도구)

**Files:**
- Create: `inventory/server/src/ops/mod.rs`, `inventory/server/src/ops/win.rs`, `inventory/server/src/ops/runlog.rs`
- Modify: `inventory/server/src/lib.rs`(`pub mod ops;`, `Parts.win`, `AppState.core`, `build_state`), `inventory/server/src/config.rs`(`program_dir`, `setup_listen`, 자리 함수), `inventory/server/src/log.rs`(파일 싱크), `inventory/server/src/db/mod.rs`(`write_count`), `inventory/server/src/main.rs`(`run`의 새 플래그와 표준 입력 멈춤), `inventory/server/src/testkit.rs`(`Opts.win`·`Opts.program_dir`, `TestServer.win`, `free_port`)
- Test: `inventory/server/tests/t34_ops_base.rs`

**Interfaces:**
- Consumes: 1A `build_state`·`Parts`·`AppState`·`ServerConfig`·`config::write_whole_file`·`Log`·`Db::{write, write_sync}`·`clock::{kst_date, utc_iso}`, 1B `OpsCell`.
- Produces:
  ```rust
  // src/ops/mod.rs
  pub const EXIT_RESTART: u8 = 3;
  pub const PART_MAX: usize = 4_194_304;          pub const UPDATE_PART_MAX: usize = 2_097_152;
  pub const UPDATE_MAX: u64 = 52_428_800;         pub const DELTA_EVERY_MS: i64 = 600_000;
  pub const FULL_FROM_KST_MIN: u32 = 180;         pub const RETRY_MS: i64 = 1_800_000;
  pub const LOCAL_KEEP_DAYS: i64 = 7;             pub const PHOTO_BUNDLE_MAX: u64 = 209_715_200;
  pub const UPDATE_CHECK_MS: i64 = 21_600_000;    pub const UPDATE_FIRST_MS: i64 = 600_000;
  pub const QUIET_MS: i64 = 300_000;              pub const QUIET_NOW_MS: i64 = 60_000;
  pub const INSTALL_FROM_KST_MIN: u32 = 120;      pub const INSTALL_TO_KST_MIN: u32 = 300;
  pub const STATUS_DAILY_KST_MIN: u32 = 240;      pub const STATUS_ERRORS_PER_DAY: u32 = 6;
  pub const ROWS_MAX: usize = 20;                 pub const LOG_KEEP_DAYS: i64 = 30;
  pub const STALE_MS: i64 = 129_600_000;          pub const RESTORED_NOTICE_MS: i64 = 259_200_000;
  pub fn busy(now_ms: i64) -> bool;               // 한국 09:40~11:20, 19:40~21:20
  pub fn kst_minute(now_ms: i64) -> u32;          // 0..1440
  pub fn kst_stamp(now_ms: i64) -> String;        // "YYYYMMDD-HHMMSS"
  pub fn kv_get(conn: &Connection, key: &str) -> rusqlite::Result<Option<Value>>;
  pub fn kv_set(tx: &Transaction, key: &str, v: &Value, now_ms: i64) -> rusqlite::Result<()>;
  pub fn setup_done_at(cfg: &ServerConfig) -> Option<i64>;
  pub fn mark_setup_done(cfg: &ServerConfig, now_ms: i64) -> io::Result<()>;
  #[derive(Clone, Debug, PartialEq, Serialize)] pub struct Restart { pub stopped_at: i64, pub started_at: i64 }
  #[derive(Clone, Debug, PartialEq, Serialize)] pub struct ErrRow { pub at: i64, pub code: String, pub n: i64 }
  pub struct Core { pub win: Arc<dyn WinProbe>, pub program_dir: Option<PathBuf>, pub started_at: i64, /* … */ }
  impl Core {
      pub fn new(win: Arc<dyn WinProbe>, program_dir: Option<PathBuf>, started_at: i64, restarts: Vec<Restart>) -> Core;
      pub fn restarts(&self) -> Vec<Restart>;
      pub fn note_error(&self, code: &str, now_ms: i64) -> bool;   // 그 코드가 그날(한국) 처음이면 참
      pub fn errors(&self) -> Vec<ErrRow>;                         // 마지막 때가 늦은 것부터 20줄
      pub fn new_errors(&self) -> usize;                           // 아직 상태로 안 보낸 '처음' 수
      pub fn clear_new_errors(&self);
      pub fn request_exit(&self, code: u8);
      pub fn exit_requested(&self) -> Option<u8>;
      pub async fn exit_wait(&self) -> u8;
      pub fn observe_writes(&self, count: u64, now_ms: i64);       // 수가 바뀌면 조용함이 그때부터
      pub fn quiet_ms(&self, now_ms: i64) -> i64;
  }
  // src/ops/win.rs
  pub trait WinProbe: Send + Sync + 'static {
      fn build(&self) -> Option<String>;
      fn active_hours(&self) -> (Option<u8>, Option<u8>);
      fn reboot_pending(&self) -> Option<bool>;
      fn smart_app_control(&self) -> &'static str;                 // "off"·"on"·"eval"·"unknown"
      fn cloudflared(&self) -> (Option<String>, Option<&'static str>);   // 판, "running"·"stopped"·"missing"
  }
  pub struct NoWin;                                                // 모두 None, "unknown"
  pub struct FakeWin { /* Mutex */ }
  impl FakeWin { pub fn new() -> Arc<FakeWin>; pub fn set_build(&self, b: Option<&str>);
      pub fn set_active_hours(&self, s: Option<u8>, e: Option<u8>); pub fn set_reboot_pending(&self, b: Option<bool>);
      pub fn set_sac(&self, s: &'static str); pub fn set_cloudflared(&self, v: Option<&str>, s: Option<&'static str>) }
  // src/ops/runlog.rs
  pub fn log_file(data_dir: &Path, prefix: &str, pc_now_ms: i64) -> PathBuf;   // <D>/logs/<prefix>-YYYYMMDD.log
  pub fn prune_logs(data_dir: &Path, pc_now_ms: i64) -> io::Result<usize>;
  pub fn boot(data_dir: &Path, now_ms: i64) -> io::Result<Vec<Restart>>;
  pub fn beat(data_dir: &Path, now_ms: i64) -> io::Result<()>;
  // src/log.rs
  impl Log { pub fn files(dir: PathBuf, prefix: &'static str) -> Arc<Log>; }
  // src/db/mod.rs
  impl Db { pub fn write_count(&self) -> u64; }
  // src/config.rs
  pub struct ServerConfig { …, pub program_dir: Option<PathBuf>, pub setup_listen: Option<SocketAddr> }
  impl ServerConfig { pub fn setup_file(&self) -> PathBuf; pub fn logs_dir(&self) -> PathBuf; pub fn backup_dir(&self) -> PathBuf;
      pub fn restore_dir(&self) -> PathBuf; pub fn work_dir(&self) -> PathBuf }
  // src/lib.rs
  pub struct Parts { …, pub win: Arc<dyn WinProbe> }
  pub struct AppState { …, pub core: Arc<ops::Core> }
  // src/testkit.rs
  pub struct Opts { …, pub win: Option<Arc<FakeWin>>, pub program_dir: Option<PathBuf> }
  pub struct TestServer { …, pub win: Arc<FakeWin> }
  pub fn free_port() -> u16;
  ```

정한 값:
- `note_error`: 같은 코드는 한 줄로 합쳐 `n`을 1 올리고 `at`을 지금으로 해요. 그 코드의 마지막 `at`이 다른 한국 날짜였거나 처음이면 참을 돌려주고 '처음' 수를 1 올려요. 줄은 21번째부터 `at`이 가장 이른 것을 버려요. 코드 글은 `^[a-z_]{1,40}$`만 받고 아니면 거짓이에요(상태 JSON에 들어가니까요). 이 계획이 쓰는 코드: `backup_full`·`backup_delta`·`backup_photos`·`update_check`·`update_install`·`rolled_back`·`restore_failed`·`clock_off`·`sac_on`·`disk_low`·`door_down`(상태 보내기 실패는 오류로 남기지 않아요. 보내기가 오류를 낳고 그 오류가 또 보내기를 부르지 않게요).
- `boot`: `run.json`이 있고 `beat_at`이 정수면 `{stopped_at: beat_at, started_at: now}`를 `restarts.json` 끝에 더하고 20줄만 남겨요. 그다음 `run.json`을 `{pid: std::process::id(), version, started_at: now, beat_at: now}`로 써요. `beat`는 `beat_at`만 고쳐 써요(둘 다 `write_whole_file`).
- 로그 파일: `Log::files`는 한 줄을 쓸 때 PC 시각의 한국 날짜로 파일을 골라 덧붙여요(날이 바뀌면 새 파일). 쓰기 실패는 버려요. `prune_logs`는 `logs/` 안의 `server-`·`launcher-`로 시작하고 `-YYYYMMDD.log`로 끝나는 파일 가운데 날짜가 오늘 − 30일보다 이른 것만 지워요.
- `build_state` 차례: 폴더 → 서버 번호 → `Db::open` → `photos::reconcile` → `work_dir` 비우기 → 설정 → 상태 → 입구 → `Core::new(win, cfg.program_dir.clone(), clock.now_ms(), runlog::boot(..).unwrap_or_default())`.
- `run` 플래그: `--program-dir <폴더>`, `--setup-listen <127.0.0.1:포트>`(127.0.0.1이 아니면 사용법 틀림), `--supervised`(표준 입력이 끝나면 멈춰요). 진짜 exe는 리눅스에서 `NoWin`, 로그는 `Log::files(<D>/logs, "server")`이고 `--supervised`가 아니면 stderr에도 같이 써요. axum의 멈춤 신호는 `select!(표준 입력 EOF(--supervised일 때만. 표준 입력을 읽는 스레드가 EOF에서 알려요), core.exit_wait())`이고, 끝 코드는 `core.exit_requested().unwrap_or(0)`이에요(되살리기가 `request_exit(3)`을 부르면 서버가 정말 멈추고 3으로 끝나요. 3b Task 7 시험).
- 시험 도구: `Opts.win`이 없으면 `FakeWin::new()`(모두 `None`, SAC `"unknown"`. 1B `NoOps::report()`의 `windows`와 같은 처음 값). `restart`는 같은 `FakeWin`·`program_dir`을 넘겨요. `free_port()`는 `127.0.0.1:0`에 묶어 포트를 읽고 놓아요.

- [ ] **Step 1: 시험 쓰기**(`tests/t34_ops_base.rs`)
  - `busy_windows`: 한국 09:39:59 → 거짓 · 09:40:00 → 참 · 11:19:59 → 참 · 11:20:00 → 거짓 · 19:40 → 참 · 21:20 → 거짓 · 03:00 → 거짓(UTC ms로 만든 값. 한국 09:40 = UTC 00:40).
  - `errors_merge_and_daily_first`: `note_error("backup_full", t)` → 참, 같은 날 또 → 거짓, 줄은 하나 `n == 2`, `at == t2` · 다음 한국 날 → 참 · `new_errors() == 2`, `clear_new_errors()` 뒤 0 · 코드 21개 → 20줄, 가장 이른 것이 빠져요 · `"backup full"` → 거짓이고 줄 없음.
  - `restarts_from_heartbeat`: 임시 폴더에 `boot(d, 1000)` → `[]` · `beat(d, 5000)` · `boot(d, 9000)` → `[{stopped_at:5000, started_at:9000}]` · 25번 → 20줄.
  - `logs_pruned_by_name_date`: `logs/`에 `server-20261001.log`·`server-20261120.log`·`launcher-20261001.log`·`other-20261001.log`를 만들고 한국 2026-12-05의 PC 시각으로 `prune_logs` → 2를 돌려주고 `server-20261120.log`·`other-20261001.log`만 남아요.
  - `quiet_follows_write_count`: `observe_writes(5, t)` → `quiet_ms(t + 1000) == 1000` · `observe_writes(5, t + 2000)` → 그대로 · `observe_writes(6, t + 3000)` → `quiet_ms(t + 3000) == 0` · `ts.state.db.write_sync(|tx| kv_set(tx, "ops_test", &json!(1), t))` 한 번이면 `ts.state.db.write_count()`가 1 늘어요 · `ts.write(...)`(1A 시험 도구는 자기 연결을 열어요)로는 그대로예요. 그래서 조용함을 깨는 시험은 늘 `ts.state.db.write_sync`나 API 쓰기를 써요.
  - `setup_marker`: 새 서버 → `setup_done_at == None` · `mark_setup_done(cfg, T0)` → `Some(T0)` · 다시 켜도 그대로.
  - `testkit_has_fake_win`: `ts.win.set_sac("on")` → `ts.state.core.win.smart_app_control() == "on"` · `restart()` 뒤에도 `"on"`.
  - `exit_wait_wakes`: `tokio::spawn(core.exit_wait())` → `request_exit(3)` → 1초 안에 `3`이 돌아와요 · `exit_requested() == Some(3)`.
  - `run_stops_on_stdin_eof`(자식 프로세스): `goodphone-server run --data-dir <임시> --listen 127.0.0.1:<free_port> --supervised`를 표준 입력 파이프로 띄움 → 20초 안에 `GET /api/v1/hello` 200 → 표준 입력을 닫음 → 10초 안에 끝 코드 0 · `<D>/logs/server-<오늘>.log`에 `start` 줄이 있어요 · `--setup-listen 0.0.0.0:47181` → 끝 코드 2.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t34_ops_base` → FAIL(`ops` 모듈 없음).
- [ ] **Step 3: 구현** — 위대로. `Core`의 잠금은 `std::sync::Mutex`, `exit_wait`는 `tokio::sync::Notify`예요. `Db::write_count`는 `AtomicU64`를 쓰기 트랜잭션이 커밋된 뒤에만 올려요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS(1A·1B 시험 모두). 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/ops inventory/server/src/lib.rs inventory/server/src/config.rs inventory/server/src/log.rs inventory/server/src/db/mod.rs inventory/server/src/main.rs inventory/server/src/testkit.rs inventory/server/tests/t34_ops_base.rs` → `feat(server): 운영 바탕(오류 표·재시작 기록·날마다 로그·바쁜 때·run 플래그)`

---
### Task 3: 매일 전체 백업

**Files:**
- Create: `inventory/server/src/backup/mod.rs`, `inventory/server/src/backup/full.rs`
- Modify: `inventory/server/src/lib.rs`(`pub mod backup;`), `inventory/server/Cargo.toml`·`inventory/server/Cargo.lock`(`flate2`)
- Test: `inventory/server/tests/t35_backup_full.rs`

**Interfaces:**
- Consumes: Task 1 가짜 드라이브, Task 2 `Core::note_error`·`setup_done_at`·`busy`·`kst_minute`·`kst_stamp`·`PART_MAX`·`RETRY_MS`·`LOCAL_KEEP_DAYS`, 1A `Db::read`·`db::schema::SCHEMA_VERSION`·`DoorClient::call`·`ids::sha256_hex`.
- Produces:
  ```rust
  // src/backup/mod.rs
  #[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
  pub struct PartInfo { pub seq: u32, pub size: u64, pub sha256: String }
  #[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
  pub struct Manifest { pub v: u32, pub kind: String, pub backup_id: String, pub epoch: String, pub server: String,
      pub server_version: String, pub schema_version: u32, pub created_at: i64, pub chg_max: Option<i64>,
      pub base_backup_id: Option<String>, pub parts: Vec<PartInfo>, pub total_size: u64, pub sha256: String }
  pub enum BackupErr { Door(String /*code 또는 door state*/), Io(String), Bad(&'static str) }   // Debug는 code만
  pub fn full_id(now_ms: i64, epoch: &str) -> String;           // db-<YYYYMMDD-HHMMSS>-<epoch>(한국)
  pub fn delta_id(epoch: &str, slot: char) -> String;
  pub fn photos_id(now_ms: i64) -> String;
  pub fn gzip(bytes: &[u8]) -> Vec<u8>;
  pub fn gunzip(bytes: &[u8], max: usize) -> Result<Vec<u8>, BackupErr>;
  pub fn make_manifest(st: &St, kind: &str, backup_id: &str, chg_max: Option<i64>, base: Option<&str>, bytes: &[u8]) -> Manifest;
  pub fn write_local(dir: &Path, m: &Manifest, bytes: &[u8]) -> io::Result<()>;
  pub fn read_folder(dir: &Path) -> Result<(Manifest, Vec<u8>), BackupErr>;
  pub async fn upload(st: &St, m: &Manifest, bytes: &[u8]) -> Result<(), BackupErr>;
  #[derive(Clone, Debug)] pub struct Run { pub run_id: i64, pub kind: String, pub backup_id: Option<String>, pub epoch: String,
      pub slot: Option<String>, pub started_at: i64, pub finished_at: Option<i64>, pub ok: Option<bool>, pub chg_max: Option<i64>, pub base_backup_id: Option<String> }
  pub fn last_run(conn: &Connection, kind: &str, epoch: &str, ok_only: bool) -> rusqlite::Result<Option<Run>>;
  pub fn ledger_start(tx: &Transaction, kind: &str, backup_id: &str, epoch: &str, slot: Option<char>, now_ms: i64) -> rusqlite::Result<i64>;
  pub fn ledger_finish(tx: &Transaction, run_id: i64, result: Result<&Manifest, &str>, now_ms: i64) -> rusqlite::Result<()>;
  // src/backup/full.rs
  pub fn snapshot(st: &St, dest: &Path) -> Result<i64, BackupErr>;   // VACUUM INTO + integrity_check → 사본의 meta.chg
  pub fn full_due(st: &St, now_ms: i64) -> bool;
  pub async fn run_full(st: &St) -> Result<Manifest, BackupErr>;
  pub fn prune_local(st: &St, now_ms: i64) -> io::Result<usize>;
  ```

정한 값:
- `Cargo.toml`에 `flate2 = { version = "1.1.11", default-features = false, features = ["rust_backend"] }` 한 줄. `gzip`은 `Compression::best()`, `gunzip`은 `max`바이트를 넘으면 `Bad("too_large")`.
- `make_manifest`: `v: 1`, `server` = 서버 번호, `server_version()`, `SCHEMA_VERSION`, `created_at` = 지금, `epoch` = 지금 판 번호, `parts` = `PART_MAX`로 자른 조각마다 `{seq(1부터), size, sha256}`, `total_size`, 전체 `sha256`.
- `write_local`: 폴더를 만들고 `part-00001`… 과 `manifest.json`(JSON 글)을 써요. `read_folder`는 `manifest.json`을 읽고 조각마다 크기·SHA, 이은 전체의 크기·SHA를 봐요(틀리면 `Bad("bad_hash")`, 없으면 `Bad("parts_missing")`).
- `upload`: 조각마다 `backup_part {backup_id, seq, sha256, data(base64 표준)}` → 다 되면 `backup_done {backup_id, manifest}`. 모두 `CallClass::Background`. 실패는 `DoorErr`의 `code`(거절) 또는 `DoorState::as_str()`(연결 안 됨)를 담은 `Door`예요. 실패하면 거기서 멈춰요(다음 번에 처음부터).
- `snapshot`: `st.db.read(|c| c.execute("VACUUM INTO ?1", [dest]))` → 그 파일을 새 연결로 열어 `PRAGMA integrity_check`가 `"ok"`인지 → `SELECT chg FROM meta`. 아니면 `Bad("integrity")`. 사본은 `<D>/backup/work/`에 만들고 끝나면 지워요.
- `full_due`: 설치 끝(`setup_done_at`) · `not_active` 아님 · `busy` 아님 · 마지막 시도(성공 여부 상관없이)가 30분보다 전 · 그리고 (그 판 번호에 성공한 full이 없음, 또는 한국 03:00 뒤이고 오늘(한국) 시작한 성공한 full이 없음).
- `run_full`: 장부 `ledger_start('full')` → `snapshot` → gzip → `write_local(<D>/backup/local/<id>/)` → `upload` → `ledger_finish`(성공이면 `chg_max`·`parts`·`total_size`·`sha256`·`local_path`). 실패하면 `core.note_error("backup_full", now)`와 `error_code`. `run_full`은 설치 끝이 아니어도 불리면 해요(때를 보는 것은 `full_due`).
- `prune_local`: `backup/local/` 안의 `db-`·`photos-` 폴더는 이름의 한국 날짜가 오늘 − 7일보다 이르면, `delta-` 폴더는 `manifest.json`의 `created_at`이 7일보다 전이면 지워요.

- [ ] **Step 1: 시험 쓰기**(`tests/t35_backup_full.rs`. `seed::batch`로 묶음 몇 개를 넣어요)
  - `no_backup_before_setup_done`: 새 서버(설치 안 끝남) → `full_due(st, 한국 03:30)` 거짓 · `mark_setup_done` → 참.
  - `full_round_trip`: `run_full` → `Ok(m)`, `m.backup_id`가 `db-<오늘 한국>-…-<판 번호>`이고 가짜 드라이브에 그 폴더와 `manifest`가 있어요 · 조각을 이어 `gunzip` → 임시 파일로 써서 열면 `integrity_check == "ok"`, `meta.chg == m.chg_max`, `units`·`batches`·`events` 줄 수가 지금 DB와 같아요 · `<D>/backup/local/<id>/manifest.json`이 있고 `read_folder`가 같은 바이트를 돌려줘요 · 장부 `last_run("full", epoch, true)`가 그 이름.
  - `full_due_rules`: 설치 끝, 첫 full 전 → 바쁜 때가 아니면 언제든 참 · 성공 뒤 같은 날 한국 02:59 → 거짓 · 다음 날 02:59 → 거짓, 03:00 → 참 · 03:00이 바쁜 때와 겹치지 않음을 확인한 뒤 09:45(바쁜 때) → 거짓 · `rotate_epoch` → 새 판 번호라 바로 참 · 입구 `NoAnswer`로 실패 → 29분 뒤 거짓, 31분 뒤 참.
  - `full_parts_4mb`: `local_kv`에 시험 키 `test_bulk`로 무작위 base64 7,000,000자를 넣고(`ts.write`) `run_full` → `m.parts.len() == 2`, 첫 조각 `size == 4_194_304`, 가짜 드라이브의 조각 둘.
  - `local_copies_7_days`: `backup/local/`에 `db-20261127-030000-<e>`(8일 전)·`db-20261129-030000-<e>`(6일 전) 폴더 → `prune_local(한국 2026-12-05)` → 1, 앞의 것만 지워져요.
  - `upload_failure_recorded`: `set_op_mode("backup_done", Raw(json!({"ok":false,"code":"internal","msg":"x","now":0})))` → `Err`, 장부 `ok == false`, `core.errors()`에 `backup_full`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t35_backup_full` → FAIL(`backup` 모듈 없음).
- [ ] **Step 3: 구현** — 위대로. `Cargo.lock`은 `cargo build`로 한 번 고쳐요(위 다섯 줄 말고 새 줄이 없어야 해요).
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/Cargo.toml inventory/server/Cargo.lock inventory/server/src/backup inventory/server/src/lib.rs inventory/server/tests/t35_backup_full.rs` → `feat(server): 매일 전체 백업(DB 사본·gzip·4MB 조각·PC 안 7일·입구에 올리기)`

---
### Task 4: 10분 바뀐 줄 백업(A·B)과 바뀐 줄 더하기

**Files:**
- Create: `inventory/server/src/backup/delta.rs`
- Modify: `inventory/server/src/backup/mod.rs`(`pub mod delta;`)
- Test: `inventory/server/tests/t36_backup_delta.rs`

**Interfaces:**
- Consumes: Task 3 `Manifest`·`make_manifest`·`write_local`·`upload`·`last_run`·`ledger_*`·`gzip`·`gunzip`, 1A `db::schema::TRACKED_V1`, `DELTA_EVERY_MS`.
- Produces:
  ```rust
  pub fn collect(conn: &Connection, after_chg: i64) -> rusqlite::Result<(Value, i64)>;   // (묶음, chg_max)
  pub fn apply(conn: &mut Connection, delta: &Value) -> Result<usize, BackupErr>;       // 더한 줄 수
  pub struct DeltaPlan { pub base: Run, pub slot: char }
  pub fn delta_due(st: &St, now_ms: i64) -> Option<DeltaPlan>;
  pub async fn run_delta(st: &St, plan: DeltaPlan) -> Result<Manifest, BackupErr>;
  ```

정한 값:
- `collect`: 한 읽기 트랜잭션 안에서 `TRACKED_V1` 차례로 표마다, 그리고 맨 뒤 `events`를 `SELECT * FROM <표> WHERE chg > ?1 ORDER BY chg`로 읽어요. 칸 이름은 `PRAGMA table_info`의 차례예요. 값은 SQLite의 정수·실수·글·NULL을 JSON 그대로(BLOB이 있으면 `Bad("blob")`이에요. v1 표에는 없어요). `chg_max`는 같은 트랜잭션의 `meta.chg`. 묶음 = `{"v":1,"from_chg":after_chg,"chg_max":…,"tables":[{"name","columns","rows"}]}`(줄이 없는 표도 넣어요).
- `apply`(한 트랜잭션): ① `sqlite_master`에서 `type = 'index'`이고 `sql`이 `CREATE UNIQUE INDEX`로 시작하는 것의 이름과 `sql`을 적고 `DROP INDEX` ② 표 차례대로 줄을 `INSERT INTO t (칸…) VALUES (…) ON CONFLICT (<기본 키 칸>) DO UPDATE SET <기본 키 아닌 칸> = excluded.<칸>`(`chg` 포함, 그래서 `*_chg_keep_*` 트리거가 `meta.chg`를 올려요). 기본 키 칸은 `PRAGMA table_info`의 `pk > 0`을 `pk` 차례로. `events`는 `ON CONFLICT (event_id) DO NOTHING` ③ 적어 둔 `sql`로 색인을 다시 만들어요(겹치면 실패 → 되돌림) ④ `PRAGMA integrity_check == "ok"`. `v`가 1이 아니거나 모르는 표·칸이면 `Bad("delta_shape")`.
- `delta_due`: 설치 끝 · `not_active` 아님 · 그 판 번호의 마지막 성공한 full(`base`)이 있음 · 마지막 delta 시도가 10분보다 전 · `meta.chg`가 `max(base.chg_max, 그 base의 마지막 성공한 delta의 chg_max)`보다 큼. `slot`은 그 판 번호의 마지막 성공한 delta의 자리가 `A`면 `B`, 아니면 `A`.
- `run_delta`: 장부(`delta`, 자리) → `collect(base.chg_max)` → gzip → `make_manifest("delta", delta_id(epoch, slot), Some(chg_max), Some(base.backup_id))` → `write_local(<D>/backup/local/<id>/)`(덮어씀) → `upload` → 장부. 실패하면 `backup_delta` 오류.

- [ ] **Step 1: 시험 쓰기**(`tests/t36_backup_delta.rs`. 시험 안에 `fn dump(conn) -> Value`: `TRACKED_V1` + `events`의 `SELECT * ORDER BY` 기본 키 줄을 JSON으로, 그리고 `meta.chg`)
  - `full_plus_delta_equals_live`(Review Focus 1): 설치 끝 서버 → `run_full` → 씨앗을 고정한 작은 LCG로 200번: 묶음 넣기(`seed::batch`), 위치 이름 바꾸기, 거래처 `active` 끄기, 매장 짝 `deleted = 1` 뒤 다시 넣기, 설정 `carriers` 바꾸기, PC 세션 넣기·끝내기, 그리고 한 번은 두 폰의 번호를 서로 바꿈(`units_live`·`units_batch_number`를 잠깐 겹치게 하는 차례로, 셋째 임시 번호를 거쳐) → `collect(base.chg_max)` → 드라이브의 full을 받아 `gunzip`한 임시 DB에 `apply` → `dump(되살린 것) == dump(지금 DB)`.
  - `delta_due_rules`: full 전 → `None` · full 뒤 바뀜 없음 → `None` · 하나 바꿈 → `Some(slot 'A')` → `run_delta` → 10분 안 → `None` · 11분 뒤 또 바꿈 → `Some('B')` → 그다음 `'A'` · `rotate_epoch` → 새 판 번호의 full 전이라 `None`.
  - `delta_round_trip_on_drive`: `run_delta` → 가짜 드라이브의 `delta-<e>-A` `manifest.base_backup_id == full 이름`, `chg_max == meta.chg` · 목록(`backup_list`)의 `delta`가 그것.
  - `apply_refuses_bad_shape`: `{"v":2,…}` → `Bad("delta_shape")` · 모르는 표 `"nope"` → `Bad("delta_shape")` · 실패한 뒤 DB의 `dump`가 그대로예요(되돌림).
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t36_backup_delta` → FAIL(`delta` 모듈 없음).
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/backup inventory/server/tests/t36_backup_delta.rs` → `feat(server): 10분 바뀐 줄 백업(판 번호마다 A·B)과 바뀐 줄 더하기`

---
### Task 5: 사진 묶음(매일, 드라이브는 2주)

**Files:**
- Create: `inventory/server/src/backup/photos.rs`
- Modify: `inventory/server/src/backup/mod.rs`(`pub mod photos;`)
- Test: `inventory/server/tests/t37_backup_photos.rs`

**Interfaces:**
- Consumes: Task 3 `make_manifest`·`write_local`·`upload`·`last_run`·`ledger_*`·`photos_id`, Task 2 `kv_get`·`kv_set`·`busy`·`PHOTO_BUNDLE_MAX`, 1A `photos::path_of`·`ids::sha256_hex`.
- Produces:
  ```rust
  pub const BUNDLE_MAGIC: &[u8] = b"GPPB1\n";
  pub struct Bundle { pub bytes: Vec<u8>, pub cursor: i64, pub count: usize }
  pub fn bundle(cfg: &ServerConfig, conn: &Connection, after_received_at: i64, max_bytes: u64) -> io::Result<Option<Bundle>>;
  pub fn unbundle(bytes: &[u8], put: &mut dyn FnMut(&str, &[u8]) -> io::Result<()>) -> Result<usize, BackupErr>;
  pub fn photos_due(st: &St, now_ms: i64) -> bool;
  pub async fn run_photos(st: &St) -> Result<Option<Manifest>, BackupErr>;   // 새 사진이 없으면 Ok(None)
  ```

정한 값:
- `bundle`: `photos`에서 `received_at > after AND received_at IS NOT NULL AND deleted = 0`을 `received_at`, `sha256` 차례로 → `BUNDLE_MAGIC` 뒤에 사진마다 `<sha256 64자>\t<크기 10진수>\n` + 파일 바이트(`path_of`). 다음 사진을 넣으면 `max_bytes`를 넘으면 멈춰요(첫 사진은 늘 넣어요). 파일이 없거나 크기가 다른 사진은 건너뛰어요. `cursor` = 넣은 마지막 `received_at`, 하나도 없으면 `None`.
- `unbundle`: 머리·줄 모양이 틀리면 `Bad("bundle_shape")`. 사진마다 SHA-256이 이름과 같을 때만 `put(sha, bytes)`를 부르고(틀린 것은 건너뜀) 부른 수를 돌려줘요.
- `photos_due`: 설치 끝 · `not_active` 아님 · `busy` 아님 · 오늘(한국) 그 판 번호의 성공한 full이 있음 · 오늘 시작한 photos 시도가 없음(실패했으면 30분 뒤 다시).
- `run_photos`: 장부(`photos`) → `bundle(커서 = ops_photos_cursor 또는 0, PHOTO_BUNDLE_MAX)` → 없으면 장부를 성공(`parts = 0`)으로 닫고 `Ok(None)` → 있으면 `make_manifest("photos", photos_id(now), None, None, …)`(gzip 하지 않아요) → `write_local` → `upload` → 성공한 뒤에만 `ops_photos_cursor`를 새 커서로 → 장부. 실패하면 `backup_photos` 오류.

- [ ] **Step 1: 시험 쓰기**(`tests/t37_backup_photos.rs`. 사진은 1A 길(`PUT /api/v1/…/photos/{sha}`)로 받거나 `seed::jpeg`로 만든 파일과 `photos` 줄을 바로 넣어요)
  - `bundle_round_trip`: 받은 사진 둘 → `bundle(0, 200MB)`의 `count == 2` → `unbundle`이 두 번 `put`하고 바이트가 원본과 같아요 · 묶음의 둘째 사진 바이트 하나를 바꾸면 `put`은 한 번(첫 사진만).
  - `cursor_and_cap`: 사진 셋(각 1,000바이트) → `bundle(0, 2,500)`의 `count == 2`, `cursor`가 둘째의 `received_at` · `bundle(그 커서, …)`는 셋째만 · `bundle(셋째의 received_at, …) == None`.
  - `run_photos_uploads_and_advances`: 설치 끝 + 오늘 full 성공 → `photos_due` 참 → `run_photos` → 가짜 드라이브에 `photos-<오늘>-…`이 다 모여 있고 `ops_photos_cursor`가 마지막 사진의 때 · 다시 `photos_due` → 거짓(오늘 했음) · 새 사진 없이 다음 날 `run_photos` → `Ok(None)`.
  - `photos_wait_for_full`: 오늘 full이 없으면 `photos_due` 거짓 · 바쁜 때 거짓.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t37_backup_photos` → FAIL(`photos` 모듈 없음).
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/backup inventory/server/tests/t37_backup_photos.rs` → `feat(server): 매일 사진 묶음(커서·200MB·SHA 확인해 풀기)`

---
### Task 6: 되살리기(받기·맞추기·켤 때 바꿔 넣기·`restore <폴더>`)

**Files:**
- Create: `inventory/server/src/restore.rs`
- Modify: `inventory/server/src/lib.rs`(`pub mod restore;`, `build_state`의 바꿔 넣기), `inventory/server/src/ops/mod.rs`(`Core.restore`), `inventory/server/src/main.rs`(`restore` 명령)
- Test: `inventory/server/tests/t38_restore.rs`

**Interfaces:**
- Consumes: Task 1 `call_without_epoch`·백업 이름 꼴, Task 3 `Manifest`·`gunzip`, Task 4 `delta::apply`, Task 5 `unbundle`, Task 2 `kv_set`·`kst_stamp`·`EXIT_RESTART`·`Core::{request_exit, note_error}`, 1A `settings::{new_epoch, set_json}`·`db::configure`·`db::schema::SCHEMA_VERSION`·`photos::{path_of, reconcile}`·`config::write_whole_file`·`StartError`, `flate2::read::GzDecoder`.
- Produces:
  ```rust
  #[derive(Clone, Debug, PartialEq, Serialize)]
  pub struct Progress { pub state: &'static str, pub done: u32, pub total: u32, pub error: Option<String> }  // idle·running·staged·failed
  #[derive(Clone, Debug, PartialEq, Serialize)]
  pub struct Pick { pub epoch: String, pub full: String, pub delta: Option<String>, pub photos: Vec<String> }
  pub struct Staged { pub backup_id: String, pub backup_at: i64, pub photos: usize }
  pub enum RestoreErr { Code(String) }        // "bad_hash"·"parts_missing"·"integrity"·"schema_newer"·"delta_shape"·"no_full"·"too_large"·"door:<code>"·"io"
  pub const RESTORE_DB_MAX: u64 = 2_147_483_648;
  pub const FOLDER_DEPTH: usize = 4;          // stage_from_folder가 내려가 찾는 깊이
  pub fn pick_from_list(list: &Value, epoch: Option<&str>) -> Option<Pick>;
  pub fn download_dir(cfg: &ServerConfig) -> PathBuf;                       // <D>/restore/download
  pub async fn fetch_one(st: &St, admin_pin: &str, backup_id: &str, dest: &Path) -> Result<Manifest, RestoreErr>;
  pub fn join_folder(folder: &Path, dest: &Path) -> Result<Manifest, RestoreErr>;   // PC의 백업 폴더 → 이은 파일 하나
  pub fn start(st: &St, admin_pin: String, pick: Pick) -> Result<(), ApiError>;   // 돌고 있으면 409 bad_state
  pub fn stage(cfg: &ServerConfig, keep_door: Option<(String, String)>, full: (Manifest, PathBuf),
      delta: Option<(Manifest, PathBuf)>, photo_bundles: Vec<PathBuf>, source: &str, now_ms: i64) -> Result<Staged, RestoreErr>;
  pub fn find_backup_folders(root: &Path) -> Vec<PathBuf>;                 // FOLDER_DEPTH까지, manifest.json이 있는 db-·delta-·photos- 폴더
  pub fn stage_from_folder(cfg: &ServerConfig, folder: &Path, now_ms: i64) -> Result<Staged, RestoreErr>;
  pub fn current_door(cfg: &ServerConfig) -> Option<(String, String)>;    // 지금 DB의 door_url·door_key(읽기 전용으로 열어요)
  pub enum Applied { Nothing, Resumed, Applied { before: PathBuf } }      // Resumed = pending.json은 있었고 DB는 이미 옮겨져 있었음
  pub fn apply_pending(cfg: &ServerConfig, now_ms: i64) -> Result<Applied, String>;
  pub fn undo_apply(cfg: &ServerConfig, before: &Path, now_ms: i64) -> io::Result<PathBuf>;   // 되살린 DB를 db/restore-failed-…/로, before의 파일을 제자리로
  // src/ops/mod.rs
  pub struct Core { …, pub restore: Mutex<restore::Progress> }   // 처음 {idle, 0, 0, None}
  ```

정한 값:
- `pick_from_list`: 판 번호 = 준 것, 없으면 `current_epoch`, 그것도 없으면 `epochs[0]`. 그 판 번호의 `fulls[0]`이 full(없으면 `None`). `delta`는 그 판 번호의 `delta`가 있고 `base_backup_id == full`일 때만. `photos`는 목록의 모든 `photos[].backup_id`.
- 받기는 메모리에 모으지 않아요(사진 묶음은 하나에 200MB까지라서요): `fetch_one`은 `call_without_epoch("backup_get", {admin_pin, backup_id}, Background)` → `manifest` → 조각마다 `{admin_pin, backup_id, seq}`를 받아 조각 `sha256`·크기를 보고 `dest`(`download_dir/<backup_id>.bin`)에 덧붙여요. 전체 크기·SHA-256은 쓰면서 이어 계산해요 → 아니면 `bad_hash`, `dest`를 지워요. `join_folder`는 PC 폴더의 `manifest.json`과 `part-…`로 같은 일을 해요. 진행은 `core.restore`의 `done`/`total`(모든 백업의 조각 수 합)을 올려요.
- `start`: `core.restore.state`가 `running`이면 409 `bad_state`. 아니면 `running`으로 바꾸고 `download_dir`을 비운 뒤 `tokio::spawn`: full → delta → 사진 묶음을 파일로 받고 → `spawn_blocking(stage(cfg, current_door(cfg), …, "door"))` → 성공이면 `staged`로 바꾸고 2초 뒤 `core.request_exit(EXIT_RESTART)`(Task 2대로 서버가 멈추고 3으로 끝나요). 실패면 `failed` + `error` 코드(비밀번호는 어디에도 남기지 않아요).
- `stage`(맞추기, 모두 `<D>/restore/staged/` 안): ① 그 폴더를 비우고 만들어요 ② full 파일을 `GzDecoder`로 흘려 `restored.sqlite`에 써요(`RESTORE_DB_MAX`를 넘으면 `too_large`) ③ 새 연결로 열어 `user_version`이 `SCHEMA_VERSION`보다 크면 `schema_newer`, `integrity_check`가 `ok`가 아니면 `integrity` ④ delta가 있고 `base_backup_id == full.backup_id`이면 `gunzip` → JSON → `delta::apply` ⑤ 사진: 되살린 DB의 `photos`에서 `{sha256 → received_at}`를 읽고, 묶음 파일을 **하나씩** 읽어 `unbundle`해 그 표에 있는 사진만 `staged/photos/<sha>.jpg`로 써요(설치 날의 큰 조각 시험 묶음(Task 13) 같은 남는 바이트를 들이지 않게). 다 푼 묶음 파일은 바로 지워요 ⑥ 한 트랜잭션: `settings::new_epoch(tx, now)`(PC 세션이 끝나요), `DELETE FROM local_kv WHERE key LIKE 'ops\_%' ESCAPE '\'`, `DELETE FROM backup_runs`, `keep_door`가 있으면 그 `door_url`·`door_key`를 그대로 넣어요(설치 화면 ①에서 넣은 지금 값이 이겨요. 옛 PC의 값은 키를 새로 만들었으면 틀려요), `kv_set("ops_restored", {"backup_at": <쓴 마지막 백업의 created_at>, "at": now})`, 푼 사진이 있으면 `kv_set("ops_photos_cursor", <푼 사진의 received_at 가운데 가장 큰 값>)`(다음 사진 묶음이 되살린 사진을 다시 올리지 않게) ⑦ 닫고 `download_dir`을 비운 뒤 맨 마지막에 `<D>/restore/pending.json`을 `write_whole_file`(이 파일이 생겨야 맞춘 것이에요).
- `stage_from_folder`: 받은 폴더 아래를 `FOLDER_DEPTH`까지 내려가 `find_backup_folders`(이름이 Task 1의 백업 이름 꼴이고 `manifest.json`이 있는 폴더. 드라이브에서 [재고 백업]을 내려받아 풀면 `재고 백업/db-…`·`재고 백업/사진/photos-…`처럼 한 겹 더 들어가요. 폴더 자신이 그런 폴더여도 돼요)로 모아: 이름이 가장 늦은 `db-…`(`join_folder`가 되는 것), 그 이름을 `base_backup_id`로 가진 `delta-…` 가운데 `created_at`이 큰 것, 모든 `photos-…`. full이 없으면 `no_full`. 모두 `join_folder`로 `download_dir`에 잇고 `stage(cfg, current_door(cfg), …, "folder")`.
- `apply_pending`(켤 때, `Db::open` 앞): `pending.json`이 없으면 `Ok(Nothing)`. `staged/restored.sqlite`가 없으면(앞서 옮기다 꺼짐) 사진·정리만 하고 `Resumed`. 있으면 `db/before-restore-<kst_stamp>/`를 만들어 `goodphone.sqlite`·`-wal`·`-shm` 가운데 있는 것을 옮기고 `restored.sqlite`를 DB 자리로 옮겨요. `staged/photos/`의 파일은 `path_of` 자리에 없을 때만 옮겨요. 그다음 `staged/`를 지우고 `pending.json`을 맨 뒤에 지워요. 중간에 꺼져도 다시 켜면 남은 것부터 해요(있는지 보고 하니까요). 옮기다 실패하면 `Err(<코드>)`이고 `pending.json`은 남아요.
- `build_state`의 차례(이 Task가 바꿔요. 1A `StartError`에 `Restore(String)`을 더해요, 글 "되살리기를 마치지 못했어요: <코드>"): 폴더 → 서버 번호 → `download_dir` 비우기 → `apply_pending`: `Err`면 **`StartError::Restore("restore_apply")`**(시작 프로그램이 조금 뒤 다시 켜서 이어 해요) · `pending.json`이 있었는데(`Applied`든, `staged/`가 이미 비어 있든) DB 파일이 없으면 `StartError::Restore("restore_db_missing")`. 이 길에서는 빈 DB를 만들지 않아요 → `Db::open`: 방금 `Applied`였는데 실패하면 `undo_apply`(되살린 DB를 `db/restore-failed-<kst_stamp>/`로, `before`의 파일을 제자리로) → `restore_failed` 로그 → 다시 `Db::open`(또 실패면 `StartError::Db`) → `Core`를 만든 뒤 `note_error("restore_failed")` → `photos::reconcile` → 나머지(Task 2대로).
- **사진 맞춰 보기 규칙**(1A 검토의 요청): `photos::reconcile`은 `build_state` 안에서 `apply_pending` → `Db::open` 뒤, 듣기 전에 한 번만 불러요. `restore.rs`의 어떤 함수도 `reconcile`을 부르지 않아요. 서버가 듣는 동안 되살리기는 `staged/`와 `pending.json`만 써서, 올리는 중인 사진의 `photos/tmp` 파일과 DB를 건드리지 않아요.
- `restore <폴더> --data-dir <D>` 명령: `stage_from_folder` → 성공이면 표준 출력 `되살릴 준비가 됐어요(<backup_id>). 서비스를 다시 시작하면 바뀌어요.`, 끝 코드 0. 실패면 표준 오류에 코드, 끝 코드 1. (윈도우에서 서비스를 다시 시작하는 것은 3b가 더해요.)

- [ ] **Step 1: 시험 쓰기**(`tests/t38_restore.rs`. 옛 서버 `ts1`: 설치 끝 + 묶음 + `run_full` + 바꾸기 + `run_delta` + 사진 둘 + `run_photos`. 새 서버 `ts2`: `Opts { world: false, door: Some(ts1.door.clone()), .. }`로 같은 가짜 입구)
  - `restore_from_door_round_trip`: `ts2`에서 `call_without_epoch("backup_list", {admin_pin:"735190"}, Person)` → `pick_from_list` → `start(&ts2.state, "735190".into(), pick)` → `core.restore.state`가 30초 안에 `staged`, `exit_requested() == Some(3)` → `ts2.restart()` → `units`·`batches`·`events`·`suppliers` 줄이 `ts1`과 같고, `settings.epoch`은 `ts1`과도 맞추기 전과도 달라요 · 사진 두 파일이 `path_of`에 있고 `photos` 줄이 받은 상태 · `<D>/db/before-restore-*/goodphone.sqlite`가 있어요 · `ops_restored.backup_at == delta의 created_at` · 1B `GET /pc/api/status`(관리자)의 `restored`가 그 값이고 `notices`에 `restored`.
  - `staged_restore_waits_for_restart`(Review Focus 5): `ts2`를 띄운 채 `photos/tmp/in-progress.part`를 만들고 `units` 수를 적음 → `stage(…)`를 바로 부름 → 파일이 그대로 있고 `units` 수도 그대로, `pending.json`이 있어요 → `restart()` → 임시 파일이 없고(`reconcile`) DB가 바뀌어 있어요.
  - `restore_from_folder_cli`: `ts1`의 `<D>/backup/local/`을 임시 폴더로 복사 → `goodphone-server restore <그 폴더> --data-dir <새 D>` → 끝 코드 0, 표준 출력에 `되살릴 준비가 됐어요` → 그 `<새 D>`로 `TestServer`를 띄우면 줄이 `ts1`과 같아요.
  - `nested_drive_folder`: 임시 폴더 `x/재고 백업/`에 `ts1`의 `db-…`·`delta-…`를, `x/재고 백업/사진/`에 `photos-…`를 복사 → `stage_from_folder(x)` → `Ok`, `backup_id`가 delta의 것, `staged/photos/`에 두 파일 · `x/재고 백업/db-…` 폴더 하나를 주어도 `Ok` · 깊이 5에만 둔 백업 → `no_full`.
  - `restored_photo_cursor`: `restore_from_door_round_trip` 뒤 `ts2`의 `ops_photos_cursor`가 `ts1` 사진 둘의 `received_at` 가운데 큰 값 · 설치 끝 + 오늘 full 성공으로 `run_photos` → `Ok(None)`(되살린 사진을 다시 올리지 않아요).
  - `restore_keeps_current_door`: `ts2`의 `door_url`을 `https://script.google.com/macros/s/TESTDEPLOY2/exec`로 넣은 뒤 `ts1`의 백업(`door_url`이 `…/TEST/exec`)을 되살림 → `restart()` 뒤 `door_url`이 `…/TESTDEPLOY2/exec`이고 `door_key`도 `ts2`의 값 · `door_url`이 없던 서버로 되살리면 옛 값 그대로.
  - `pending_apply_failure_stops_start`(자식 프로세스): 빈 `<D>`에 `restore/pending.json`만 씀 → `run --data-dir <D> --listen 127.0.0.1:<free_port>` → 20초 안에 끝 코드 1, 표준 오류에 `restore` · `<D>/db/goodphone.sqlite`가 생기지 않았어요.
  - `bad_restored_db_falls_back`: `ts2`(묶음 있음)에서 `stage` → `staged/restored.sqlite`를 무작위 4,096바이트로 덮어씀 → `restart()` → 서버가 떠요, `units` 수가 되살리기 전과 같음, `db/restore-failed-*/goodphone.sqlite`가 있어요, 로그에 `restore_failed`, `core.errors()`에 `restore_failed`, `pending.json` 없음.
  - `bad_part_refused`: 복사한 full의 `part-00001` 바이트 하나를 바꿈 → `stage_from_folder` → `Err(Code("bad_hash"))`, `pending.json` 없음, `download_dir`이 비었어요.
  - `pick_rules`(JSON만): `current_epoch`이 있으면 그 판 번호의 `fulls[0]` · `delta.base_backup_id`가 다르면 `delta == None` · 판 번호를 주면 그것 · `epochs: []` → `None`.
  - `newer_schema_refused`: full 사본의 `user_version`을 `SCHEMA_VERSION + 1`로 바꿔 gzip → `stage` → `Err(Code("schema_newer"))`.
  - `stray_bundle_photos_skipped`: DB에 줄이 없는 SHA의 사진 하나를 더한 묶음으로 `stage` → `staged/photos/`에 그 파일이 없고 DB에 있는 사진만 있어요 · 다 푼 묶음 파일이 `download_dir`에 남지 않아요.
  - `admin_pin_not_logged`: 위 흐름 뒤 `ts2.log.lines()`와 `door.seen()`의 어디에도 `735190`이 없어요.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t38_restore` → FAIL(`restore` 모듈 없음).
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/restore.rs inventory/server/src/lib.rs inventory/server/src/ops/mod.rs inventory/server/src/main.rs inventory/server/tests/t38_restore.rs` → `feat(server): 되살리기(입구·폴더에서 받아 맞추고, 켤 때 듣기 전에 바꿔 넣기)`

---
### Task 7: 상태 파일(약속 4-8)과 보내는 때

**Files:**
- Create: `inventory/server/src/ops/status.rs`
- Modify: `inventory/server/src/ops/mod.rs`(`pub mod status;`)
- Test: `inventory/server/tests/t39_status.rs`

**Interfaces:**
- Consumes: Task 2 `Core`·`WinProbe`·`kv_get`·`kv_set`·`setup_done_at`·`STATUS_*`, Task 3 `last_run`, 1A `Disk::free_bytes`·`ServerClock::pc_minus_google_ms`·`SCHEMA_VERSION`·`ModeCtl`.
- Produces:
  ```rust
  pub const STATUS_FIELDS: [&str; 17] = ["v","reason","mode","sent_at","server_version","schema_version","started_at",
      "restarts","errors","backup","update","disk_free_mb","db_size_mb","photos_size_mb","clock_offset_ms","windows","cloudflared"];
  pub fn clean(s: &str) -> Option<String>;            // ^[A-Za-z0-9._-]{0,40}$이면 그대로, 아니면 None
  pub fn mode_of(st: &St) -> &'static str;           // not_active → moving → clock_wrong → setup → normal
  pub fn backup_part(st: &St) -> Value;              // {full_at, full_ok, delta_at, delta_ok, photos_at, photos_ok}
  pub fn update_part(st: &St) -> Value;              // ops_update 또는 {last_check_at:null, last_result:"none", staged_version:null}
  pub fn build(st: &St, reason: &str) -> Value;
  pub fn status_due(st: &St, now_ms: i64) -> Option<&'static str>;   // "start"·"error"·"daily"
  pub async fn send(st: &St, reason: &str) -> Result<(), String>;
  ```

정한 값:
- `build`의 칸과 차례는 약속 4-8 그대로예요: `v` 1 · `reason` · `mode` · `sent_at` = 지금 · `server_version` · `schema_version` · `started_at` = `core.started_at` · `restarts`(`core.restarts()`) · `errors`(`core.errors()`) · `backup` · `update` · `disk_free_mb`(`disk.free_bytes(data_dir)` ÷ 1,048,576 내림, 모르면 `null`) · `db_size_mb`(DB + `-wal` ÷ 1,048,576 내림) · `photos_size_mb`(받은 사진 `size` 합 ÷ 1,048,576 내림) · `clock_offset_ms` · `windows{build: clean(build), active_hours_start, active_hours_end, reboot_pending, smart_app_control}` · `cloudflared{version: clean(판), service}`. 다른 칸은 넣지 않아요(재고 내용이 들어갈 자리가 없게).
- `backup_part`: 지금 판 번호의 kind마다 마지막 시도(`last_run(…, false)`)의 `finished_at`(없으면 `started_at`)과 `ok`. 없으면 `null`.
- `status_due`: 설치 끝이 아니거나 `not_active`면 `None`. `ops_status.boot != core.started_at`이면 `start` → `core.new_errors() > 0`이고 `ops_status`의 그날 `errors < 6`이면 `error` → 한국 04:00 뒤이고 그날 `daily`를 안 보냈으면 `daily`.
- `send`: `call("status", {status: build(st, reason)}, Background)` → 답의 `drive`를 `ops_drive {used_mb, free_mb, at}`로, `ops_status`를 `{day, daily, errors, boot}`로 고쳐요(`error`면 `errors + 1`과 `core.clear_new_errors()`, `daily`면 `daily: true`, `start`면 `boot`). 실패는 `Err(code)`이고 오류 표에 넣지 않아요.

- [ ] **Step 1: 시험 쓰기**(`tests/t39_status.rs`)
  - `status_fields_exact`: 설치 끝 + `run_full` → `build(st, "daily")`의 칸 이름이 정확히 약속 4-8 차례 17개, `mode == "normal"`, `backup.full_ok == true` · `send(st, "daily")` → `Ok`, 가짜 입구가 `bad_status_field` 없이 받고 `drive_status()`에 `server`·`epoch`이 더해져 있어요 · `ops_drive == {used_mb:1000, free_mb:14000, …}`.
  - `strings_are_cleaned`: `win.set_build(Some("26200.1234 (시험)"))`·`set_cloudflared(Some("2026.11.0"), Some("running"))` → `windows.build == null`, `cloudflared.version == "2026.11.0"` · 보내면 입구가 받아요.
  - `mode_order`: 설치 전 → `setup` · `set_clock_wrong(true)` → `clock_wrong` · `set_moving(true)` → `moving` · `enter_not_active` → `not_active`.
  - `due_order_and_limits`: 설치 끝 → 첫 `status_due == Some("start")` → 보낸 뒤 `None`(한국 04:00 전) · `note_error("backup_full")` → `Some("error")` → 보냄 → `None` · 다른 코드 6개를 하나씩 → `error`는 그날 6번까지, 일곱째는 `None` · 한국 04:00 → `Some("daily")` → 보냄 → 그날 `None` · 다음 날 04:00 → 다시 `daily` · 다시 켜면(`restart`) `start`.
  - `not_sent_when_not_active`: `enter_not_active` → `status_due == None`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t39_status` → FAIL(`status` 모듈 없음).
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/ops inventory/server/tests/t39_status.rs` → `feat(server): 상태 파일(약속 4-8 칸만)과 켤 때·매일·오류 때 보내기`

---
### Task 8: 업데이트 서명 확인 · 열쇠 만드는 화면(`keygen.html`) · 서명 도구

**Files:**
- Create: `inventory/server/src/update/mod.rs`, `inventory/server/src/update/update_key.hex`, `inventory/server/examples/update_key.rs`, `inventory/tools/keygen.html`
- Modify: `inventory/server/src/lib.rs`(`pub mod update;`), `inventory/server/Cargo.toml`(`ring`)
- Test: `inventory/server/tests/t40_update_sign.rs`

**Interfaces:**
- Consumes: 1A `ids::{hex, unhex, version_triplet, is_sha256_hex, sha256_hex}`, `server_version`, `ops::UPDATE_MAX`, `ring::{signature, rand::SystemRandom}`.
- Produces:
  ```rust
  pub const SIGN_PREFIX: &str = "gp-update-v1\n";
  /// 작은 위수 점의 y(맨 윗비트를 뺀 32바이트, 작은 끝 16진수). 계획을 쓸 때 파이썬 큰 정수로 edwards25519의
  /// 8-꼬임 부분군을 모두 구해 확인했어요(여덟 점의 표준 인코딩은 이 y 다섯에 부호 비트를 붙인 것).
  pub const SMALL_ORDER_Y: [&str; 5] = [
      "0000000000000000000000000000000000000000000000000000000000000000",   // 위수 4 (부호 0·1)
      "0100000000000000000000000000000000000000000000000000000000000000",   // 위수 1
      "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",   // 위수 8 (부호 0·1)
      "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",   // 위수 8 (부호 0·1)
      "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f"];  // 위수 2 (p − 1)
  #[derive(Clone, Debug, PartialEq)]
  pub struct UpdateManifest { pub version: String, pub size: u64, pub sha256: String, pub sig: String }
  #[derive(Clone, Copy, Debug, PartialEq, Eq)]
  pub enum Refusal { BadShape, BadSignature, NotNewer, TooBig }
  pub fn embedded_key() -> [u8; 32];                       // include_str!("update_key.hex")
  pub fn weak_key(k: &[u8; 32]) -> bool;                   // y가 SMALL_ORDER_Y 가운데 하나이거나 y ≥ p(표준이 아닌 인코딩)
  pub fn signed_bytes(version: &str, size: u64, sha256: &str) -> Vec<u8>;
  pub fn verify_with(key: &[u8; 32], m: &Value, current: &str) -> Result<UpdateManifest, Refusal>;
  pub fn verify(m: &Value) -> Result<UpdateManifest, Refusal>;          // verify_with(&embedded_key(), m, server_version())
  pub fn parse_seed_hex(s: &str) -> Option<[u8; 32]>;      // 앞뒤 빈칸을 빼고 ^[0-9a-f]{64}$
  pub fn public_from_seed(seed: &[u8; 32]) -> [u8; 32];
  pub fn sign_seed(seed: &[u8; 32], public: &[u8; 32], version: &str, size: u64, sha256: &str) -> Result<String, String>;   // 128자
  pub fn manifest_json(version: &str, size: u64, sha256: &str, sig: &str) -> Value;
  pub fn sign_cli(exe_gz: &Path, version: &str, out: &Path, key_hex: Option<&str>, public: &[u8; 32]) -> Result<(), String>;
  ```

정한 값:
- `Cargo.toml`에 `ring = "0.17.14"` 한 줄(이미 `Cargo.lock`에 있어서 잠금 파일은 의존 줄만 바뀌어요).
- **열쇠 모양 하나**: 비밀 열쇠 = Ed25519 씨앗 32바이트의 소문자 16진수 64자(GitHub 비밀값 `UPDATE_SIGNING_KEY`), 공개 열쇠 = 32바이트의 소문자 16진수 64자(`update_key.hex`). 서명하는 쪽은 ring 0.17.14의 `Ed25519KeyPair::from_seed_and_public_key(씨앗, 박힌 공개 열쇠)`로 읽어요(안에서 `from_seed_unchecked`로 RFC 8032대로 만든 뒤 공개 열쇠가 같은지 봐요). `keygen.html`이 만드는 글과 바이트까지 같은 모양이에요(아래 시험).
- `update_key.hex`는 처음에 `0` 64자와 줄바꿈 하나예요. `embedded_key()`는 앞뒤 빈칸을 빼고 읽어요.
- `weak_key`: `y` = 열쇠의 맨 윗비트(바이트 31의 `0x80`)를 지운 32바이트. `y`가 `SMALL_ORDER_Y` 가운데 하나와 같거나, `y ≥ p`(바이트 31이 `0x7f`, 바이트 1~30이 모두 `0xff`, 바이트 0이 `0xed` 이상)면 참. 0 열쇠도 여기에 들어요. ring은 cofactor 없이 확인해서, 이런 열쇠로는 `R` = 항등원 인코딩(`01` 뒤 0 31바이트)·`S` = 0인 꾸민 서명이 메시지 몇 개에 맞아요(계획을 쓸 때 파이썬으로 ring과 같은 식을 64개 메시지에 돌려 0 열쇠는 15개, 여덟 점 모두 7~64개가 맞는 것을 봤어요).
- `verify_with` 차례: 모양(`v == 1`, `version`이 `숫자.숫자.숫자`, `size` 1 이상 정수, `sha256` 64자 소문자, `sig` 128자 소문자 16진수, 칸이 정확히 다섯) → `BadShape` · `size > UPDATE_MAX` → `TooBig` · `weak_key(key)` → `BadSignature` · Ed25519(`signed_bytes`) 틀림 → `BadSignature` · 판이 `current`보다 높지 않음(숫자 셋으로 견줌) → `NotNewer`.
- `signed_bytes` = `SIGN_PREFIX + version + "\n" + size(10진수) + "\n" + sha256`의 UTF-8, 끝에 줄바꿈 없음.
- `sign_cli` 차례(실패하면 아무 파일도 쓰지 않아요): `key_hex`가 없거나 비었으면 `Err("UPDATE_SIGNING_KEY가 없어요. 서명하지 않았어요")` · `public`이 모두 0이면 `Err("update_key.hex가 아직 0이에요. 공개 열쇠부터 넣어요")` · `weak_key(public)`이면 `Err("update_key.hex가 쓸 수 없는 열쇠예요")` · `parse_seed_hex`가 안 되면 `Err("서명 열쇠 모양이 틀려요(16진수 64자)")` · `from_seed_and_public_key`가 거절하면 `Err("열쇠 짝이 안 맞아요(update_key.hex)")` · 판이 `숫자.숫자.숫자`가 아니면 `Err` · 파일 크기가 `UPDATE_MAX`를 넘으면 `Err` · 서명 뒤 `verify_with(public, …, "0.0.0")`가 `Ok`여야 `out`에 `manifest_json`(JSON 글)을 써요. 어느 오류 글에도 열쇠 글이 들어가지 않아요.
- `inventory/tools/keygen.html`(사장님용, 한 파일): `<meta charset="utf-8">` + `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`(밖으로 아무것도 못 부르게) + 인라인 `<style>`·`<script>` 하나씩. 밖의 주소·스크립트 파일·글꼴·그림·저장소(`localStorage`·`sessionStorage`·`indexedDB`·쿠키)를 쓰지 않아요. 화면: 제목 `업데이트 서명 열쇠 만들기`, [열쇠 만들기] 버튼 → 읽기 전용 글 칸 둘과 [복사] 버튼 둘: **비밀 열쇠**(긴 글. "GitHub 저장소 Settings → Secrets and variables → Actions → New repository secret, 이름 UPDATE_SIGNING_KEY에만 붙여 넣어요") · **공개 열쇠**(짧은 글. "개발자에게 보내요") + 경고 "비밀 열쇠는 개발자를 포함해 누구에게도 보내지 마세요. 드라이브·카카오톡·파일에 두지 마세요. 다 붙여 넣었으면 이 창을 닫아요." 글은 모두 `textContent`·`value`로만 넣어요. 만들기 코드는 `// GP-KEYGEN-BEGIN`과 `// GP-KEYGEN-END` 사이의 `async function gpMakeKeys(subtle)` 하나예요: `subtle.generateKey({name: "Ed25519"}, true, ["sign", "verify"])` → `exportKey("pkcs8", 비밀)`이 정확히 48바이트이고 앞 16바이트가 `302e020100300506032b657004220420`(RFC 8410 v1)인지 보고 → `{seedHex: 뒤 32바이트의 소문자 16진수, publicHex: exportKey("raw", 공개)의 소문자 16진수}`(계획을 쓸 때 node 22의 WebCrypto로 이 모양과, 그 씨앗에서 RFC 8032대로 만든 공개 열쇠가 `raw`와 같음을 확인했어요). `crypto.subtle`이 없거나 `generateKey`가 거절하면 화면에 `크롬이나 엣지 최신 버전에서 열어 주세요`만 보여요. [복사]는 `navigator.clipboard.writeText`이고, 안 되면 글 칸을 골라 두고 "Ctrl+C로 복사해요"를 보여요. `file://`로 열어도 돼요(보안 맥락이에요).
- `examples/update_key.rs`(개발자 도구, 시험·예비용. 서버 exe에도 안내서에도 안 들어가요):
  - `keygen [--force]`: `SystemRandom`으로 씨앗 32바이트 → `public_from_seed` → 공개 열쇠 64자를 `concat!(env!("CARGO_MANIFEST_DIR"), "/src/update/update_key.hex")`에 써요(0이 아닌 열쇠가 이미 있으면 `--force` 없이는 멈춰요) → 씨앗 16진수를 표준 출력에 **한 번만** 찍고 그 위아래에 `이 글이 서명 열쇠예요. GitHub 비밀값 UPDATE_SIGNING_KEY에만 붙여 넣고, 저장소·드라이브·채팅방·파일에 두지 마세요.`를 찍어요. 비밀 열쇠를 파일로 쓰지 않아요.
  - `sign <exe.gz> <판> <out.json>`: `sign_cli(…, std::env::var("UPDATE_SIGNING_KEY").ok().as_deref(), &embedded_key())` → 실패면 표준 오류에 그 글, 끝 코드 1.

- [ ] **Step 1: 시험 쓰기**(`tests/t40_update_sign.rs`. 시험 열쇠는 시험 안에서 `SystemRandom`으로 만든 씨앗이에요. 씨앗이 든 값은 `assert_eq!`가 아니라 `assert!`로 견줘 실패해도 찍히지 않게 해요)
  - `signed_bytes_exact`: `signed_bytes("0.1.1", 6200000, "ab…(64자)") == b"gp-update-v1\n0.1.1\n6200000\nab…"`.
  - `verify_good`: 시험 열쇠로 서명한 `{"v":1,"version":"0.1.1","size":6200000,"sha256":…,"sig":…}` → `verify_with(&pk, &m, "0.1.0") == Ok(…)` · `"0.10.0"`을 `current "0.9.0"`으로 → `Ok`(숫자로 견줌).
  - `verify_refusals`: 서명 바이트 하나 바꿈 → `BadSignature` · `size`만 바꿈 → `BadSignature` · 같은 판 `"0.1.0"`/`"0.0.9"` → `NotNewer` · `size: 52428801`(그 크기로 서명) → `TooBig` · `sig` 127자·대문자 16진수·`v: 2`·칸 하나 더(`"note"`)·`version: "1.2"` → `BadShape`.
  - `weak_keys_refused`: 열쇠 = 0 32바이트, `sig` = 항등원 인코딩 `01` + 0 31바이트 + `S` 0 32바이트, 판 정보 `{"v":1,"version":"0.1.1","size":1000+i,"sha256":"ab"×32,"sig":…}`(i = 0..64), `current "0.0.0"` → 64개 모두 `BadSignature`(`weak_key`가 없으면 이 64개 가운데 15개가 `Ok`예요. 계획을 쓸 때 파이썬으로 셌어요) · 여덟 작은 위수 인코딩(`SMALL_ORDER_Y` 다섯을 부호 0으로, 그리고 위수 4·8인 셋에 바이트 31 `| 0x80`을 붙인 셋)마다 같은 64개 → 모두 `BadSignature` · `weak_key`: 바이트 0 `0xed`·1~30 `0xff`·31 `0x7f`(= p) → 참, 진짜 공개 열쇠 → 거짓.
  - `embedded_key_shape`: `update_key.hex`를 앞뒤 빈칸 빼고 읽으면 64자 소문자 16진수 · 시험 열쇠로 서명한 판 정보를 `verify`(박힌 열쇠)로 → `BadSignature`(열쇠가 0이든 진짜든 이렇게 돼요).
  - `sign_cli_rules`: 임시 폴더의 `x.exe.gz`(1,000바이트) · `key_hex: None` → `Err`에 `UPDATE_SIGNING_KEY`, `out` 없음 · 공개 열쇠가 0 → `Err`에 `아직 0`, `out` 없음 · base64 글 → `Err`에 `모양`, `out` 없음 · 다른 짝의 공개 열쇠 → `Err`에 `짝`, `out` 없음 · 맞는 짝(끝에 `"\n"`이 붙은 씨앗 글도) → `out`의 JSON이 `verify_with(&pk, …, "0.0.0")`로 `Ok`, `size == 1000`, `sha256`이 파일의 것 · 모든 `Err` 글에 씨앗 글이 없어요.
  - `keygen_page_is_offline`: `concat!(env!("CARGO_MANIFEST_DIR"), "/../tools/keygen.html")`의 글에 위 CSP `<meta>` 줄 그대로 · `<script`가 하나이고 `src=`가 없어요 · `http://`·`https://`·`<link`·`<img`·`<iframe`·`fetch(`·`XMLHttpRequest`·`WebSocket`·`sendBeacon`·`localStorage`·`sessionStorage`·`indexedDB`·`document.cookie`·`import(`·`@import`·`url(`·`innerHTML`이 없어요 · `// GP-KEYGEN-BEGIN`·`// GP-KEYGEN-END`가 하나씩 · `크롬이나 엣지 최신 버전에서 열어 주세요`·`비밀 열쇠`·`공개 열쇠`·`UPDATE_SIGNING_KEY`·`카카오톡`이 있어요.
  - `keygen_page_matches_signer`(node): `node --version`이 안 되면 `GP_REQUIRE_NODE == "1"`일 때만 실패하고 아니면 `건너뜀(node 없음)`을 찍고 끝(CI는 `1`, 3b Task 8). 시험 안의 글 상수로 임시 폴더에 `check.mjs`를 써요: `keygen.html`을 읽어 두 표시 사이 글을 `new Function("subtle", <그 글> + "\nreturn gpMakeKeys(subtle);")`로 만들어 `node:crypto`의 `webcrypto.subtle`로 부르고 `{seedHex, publicHex}`를 인자로 받은 결과 파일에 써요(표준 출력에 찍지 않아요) → `node check.mjs <html> <결과>` 끝 코드 0 → 두 값이 `^[0-9a-f]{64}$` · `public_from_seed(parse_seed_hex(seedHex)) == publicHex` · `sign_cli(x.exe.gz, "0.1.1", out, Some(seedHex), &publicHex)` → `Ok`이고 `out`이 `verify_with(&publicHex, …, "0.0.0")`로 `Ok` · 다른 실행의 `publicHex`로는 `Err`에 `짝`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t40_update_sign` → FAIL(`update` 모듈 없음).
- [ ] **Step 3: 구현** — 위대로. `ring::signature::{Ed25519KeyPair, KeyPair, UnparsedPublicKey, ED25519}`, `ring::rand::{SecureRandom, SystemRandom}`. `keygen.html`은 크롬·엣지에서 한 번 열어 두 칸이 채워지는지 봐요(그 열쇠는 버려요).
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS(node가 있는 머신에서 `keygen_page_matches_signer`가 `건너뜀`이 아니어야 해요). `cargo build --locked --example update_key` → 성공(`keygen`은 돌리지 않아요). 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/Cargo.toml inventory/server/Cargo.lock inventory/server/src/update inventory/server/src/lib.rs inventory/server/examples/update_key.rs inventory/server/tests/t40_update_sign.rs inventory/tools/keygen.html` → `feat(server): 업데이트 판 정보의 Ed25519 확인(약한 열쇠 거절)과 브라우저 열쇠 만들기·서명 도구`

---
### Task 9: 업데이트 받기 · `staging` · `self-test`

**Files:**
- Create: `inventory/server/src/update/fetch.rs`, `inventory/server/src/selftest.rs`
- Modify: `inventory/server/src/update/mod.rs`(`pub mod fetch;`), `inventory/server/src/ops/mod.rs`(`Core.update_key`), `inventory/server/src/lib.rs`(`pub mod selftest;`), `inventory/server/src/main.rs`(`self-test` 명령), `inventory/server/src/testkit.rs`(시험 열쇠)
- Test: `inventory/server/tests/t41_update_fetch.rs`

**Interfaces:**
- Consumes: Task 8 `verify_with`·`Refusal`·`embedded_key`·`sign_seed`·`public_from_seed`·`manifest_json`, Task 3 `full::snapshot`·`gunzip`, Task 2 `kv_get`·`kv_set`·`busy`·`UPDATE_*`·`Core::note_error`, 1A `DoorClient::call`·`Db::open`·`SettingsCache::load`.
- Produces:
  ```rust
  // src/update/fetch.rs
  pub const EXE_NAME: &str = "goodphone-server";                  // + EXE_SUFFIX
  pub const UNZIP_MAX: usize = 104_857_600;
  pub const SELF_TEST_TIMEOUT: Duration = Duration::from_secs(60);
  pub enum FetchOutcome { NoUpdate, Staged(String), Refused(&'static str) }   // Refused: "bad_signature"·"self_test_failed"
  pub fn staged_exe(program_dir: &Path, version: &str) -> PathBuf;  // <P>/staging/<v>/goodphone-server<EXE_SUFFIX>
  pub fn check_due(st: &St, now_ms: i64) -> bool;
  pub async fn check_and_fetch(st: &St) -> Result<FetchOutcome, String>;     // Err = 오류 코드 글(지금 판 그대로)
  pub async fn run_self_test(st: &St, exe: &Path, timeout: Duration) -> bool;
  // src/selftest.rs
  pub fn self_test(data_dir: &Path, db_copy: &Path) -> Result<(), String>;
  // src/ops/mod.rs
  impl Core { pub fn update_key(&self) -> [u8; 32];                                    // 처음은 update::embedded_key()
      #[cfg(any(test, feature = "testkit"))] pub fn set_update_key(&self, k: [u8; 32]) }
  // src/testkit.rs
  pub fn update_keys() -> &'static ([u8; 32], [u8; 32]);          // (씨앗, 공개 열쇠), 한 번 만들어 같이 써요
  impl TestServer { pub fn signed_update(&self, version: &str, exe_gz: &[u8]) -> Value }   // update_keys()로 서명한 판 정보
  ```

정한 값:
- `check_due`: `program_dir`이 있음 · 설치 끝 · `not_active` 아님 · `busy` 아님 · 켠 지 10분(`UPDATE_FIRST_MS`) 지남 · `ops_update.last_check_at`이 없거나 6시간(`UPDATE_CHECK_MS`)보다 전.
- `check_and_fetch` 차례(`last_check_at`은 시도할 때마다 지금으로): `update_info`(`Background`) → `available`이 거짓이거나 `manifest`가 `null`이면 `NoUpdate` → `verify_with(&core.update_key(), m, server_version())`: `NotNewer` → `NoUpdate` · `TooBig` → `update_check` 오류 + `NoUpdate` · `BadShape`·`BadSignature` → `last_result = "bad_signature"` + `Refused("bad_signature")` → 이미 같은 판을 받아 뒀고(`ops_update.staged_version`) 그 exe가 있으면 `Staged` → `update_part {version, seq}`를 `1..=total`(첫 답의 `total`)로 받아 `<P>/staging/<v>.exe.gz.part`에 이어 써요(조각마다 `size` ≤ 2,097,152, base64 풀림) → 크기·SHA-256이 판 정보와 같으면 `.exe.gz`로 이름 바꾸고, 아니면 지우고 `Err("bad_hash")` → `gunzip(UNZIP_MAX)` → `staged_exe`에 임시 이름으로 쓰고 이름 바꾸기(유닉스면 `#[cfg(unix)]`로 0o755) → `run_self_test` → 통과면 `ops_update = {last_check_at, last_result:"staged", staged_version: v}` + `Staged(v)`, 실패면 `staging/<v>/`와 `.exe.gz`를 지우고 `last_result = "self_test_failed"` + `update_check` 오류 + `Refused("self_test_failed")`. 받는 중 입구 오류는 `.part`를 지우고 `Err(<코드>)`(+ `update_check` 오류)예요. `last_result`는 위에 적은 때만 바뀌어요.
- `run_self_test`: `full::snapshot`으로 `<D>/backup/work/self-test.sqlite`를 만들고 `<exe> self-test --data-dir <D> --db <사본>`을 띄워(표준 입출력 닫음) `timeout` 안에 끝 코드 0이면 참. 넘으면 죽이고 거짓. 사본은 끝나면 지워요.
- `self-test --data-dir <D> --db <사본>` 명령: `selftest::self_test` → `Db::open(사본)`(표 버전 올리기) → `SettingsCache::load` → rustls ureq 에이전트 만들기 → 닫기. 성공 0, 실패 1(표준 오류에 한 줄). 진짜 DB와 포트는 건드리지 않아요.
- 시험 도구: `update_keys()`는 `OnceLock`에 `SystemRandom` 씨앗 한 번 + `public_from_seed`. `signed_update`는 `sign_seed`로 서명해요. `TestServer::start_with`는 `ts.state.core.set_update_key(update_keys().1)`을 불러요.

- [ ] **Step 1: 시험 쓰기**(`tests/t41_update_fetch.rs`. `Opts { program_dir: Some(<임시>/P), .. }`, 설치 끝, 시계는 켠 지 10분 뒤. 새 판 바이트 = `gzip(fs::read(env!("CARGO_BIN_EXE_goodphone-server")))`)
  - `staged_when_all_good`: `door.put_update("0.1.1", &gz, ts.signed_update("0.1.1", &gz))` → `check_and_fetch == Ok(Staged("0.1.1"))` · `staged_exe(P, "0.1.1")`의 바이트가 시험 exe와 같음 · `ops_update.last_result == "staged"`, `staged_version == "0.1.1"` · 다시 부르면 `Staged`이고 `door.count("update_part")`가 그대로.
  - `bad_update_keeps_current`(Review Focus 2): ① 다른 열쇠로 서명 → `Refused("bad_signature")`, `last_result == "bad_signature"`, `P/staging`에 파일 없음 ② `"0.1.0"`(지금과 같음) → `NoUpdate`, `update_part` 부르기 없음 ③ 다른 바이트의 SHA로 서명(서명은 맞음) → `Err("bad_hash")`, `staging`에 파일 없음, `last_result`는 ①의 값 그대로, `errors`에 `update_check` ④ `size: 52428801`로 서명 → `NoUpdate` + `update_check`, `update_part` 없음 ⑤ `set_op_mode("update_part", NoAnswer)` → `Err`, `.part` 파일 없음. 다섯 번 모두 `P/versions`·`P/current`는 손대지 않았어요.
  - `self_test_failure`: `gzip(b"not an exe")`를 맞게 서명 → `Refused("self_test_failed")`, `P/staging/0.1.1/` 없음, `last_result == "self_test_failed"`.
  - `self_test_command`(자식 프로세스): 진짜 DB 사본으로 `self-test --data-dir <D> --db <사본>` → 끝 코드 0 · 글 파일 → 1.
  - `check_due_rules`: `program_dir` 없음 → 거짓 · 켠 지 9분 → 거짓 · 10분 → 참 · 한 번 확인 뒤 5시간 59분 → 거짓, 6시간 → 참 · 바쁜 때 → 거짓.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t41_update_fetch` → FAIL(`fetch` 모듈 없음).
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/update inventory/server/src/selftest.rs inventory/server/src/ops/mod.rs inventory/server/src/lib.rs inventory/server/src/main.rs inventory/server/src/testkit.rs inventory/server/tests/t41_update_fetch.rs` → `feat(server): 서명이 맞는 새 판만 받아 staging에 두고 self-test`

---
### Task 10: 시작 프로그램(`launch`): `current` · 자식 지키기 · 멈춤

**Files:**
- Create: `inventory/server/src/launcher.rs`
- Modify: `inventory/server/src/lib.rs`(`pub mod launcher;`), `inventory/server/src/main.rs`(`launch` 명령)
- Test: `inventory/server/tests/t42_launcher.rs`

**Interfaces:**
- Consumes: Task 2 `Log::files`·`runlog`·`EXIT_RESTART`, 1A `config::write_whole_file`, `ureq`.
- Produces:
  ```rust
  #[derive(Clone, Copy, Debug)]
  pub struct LaunchTiming { pub poll: Duration, pub stop_grace: Duration, pub health: Duration, pub health_poll: Duration,
      pub confirm: Duration, pub backoff: [Duration; 4], pub calm: Duration }
  impl Default for LaunchTiming { … }   // 2초 · 30초 · 60초 · 1초 · 600초 · [1, 5, 15, 30]초 · 600초
  #[derive(Clone, Debug)]
  pub struct LaunchOpts { pub program_dir: PathBuf, pub data_dir: PathBuf, pub listen: SocketAddr,
      pub setup_listen: Option<SocketAddr>, pub timing: LaunchTiming }
  #[derive(Clone, Default)]
  pub struct StopSignal { /* Arc<(Mutex<bool>, Condvar)> */ }
  impl StopSignal { pub fn new() -> StopSignal; pub fn stop(&self); pub fn stopped(&self) -> bool; pub fn wait(&self, d: Duration) -> bool }
  #[derive(Clone, Copy, Debug, PartialEq, Eq)]
  pub enum Next { Done, RestartNow, Backoff }
  pub fn next_action(exit_code: Option<i32>, stopping: bool) -> Next;
  pub fn read_current(program_dir: &Path) -> Result<String, String>;
  pub fn write_current(program_dir: &Path, version: &str) -> io::Result<()>;
  pub fn child_exe(program_dir: &Path, version: &str) -> PathBuf;
  pub fn hello_version(listen: SocketAddr, timeout: Duration) -> Option<String>;
  pub struct Launcher { /* opts, log, child */ }
  impl Launcher { pub fn new(opts: LaunchOpts, log: Arc<Log>) -> Launcher; pub fn run(&mut self, stop: &StopSignal) -> Result<(), String> }
  ```

정한 값:
- 판 글은 `^\d+\.\d+\.\d+$`만이에요(`read_current`가 아니면 `Err`). `write_current`는 `write_whole_file`(새 파일 → 이름 바꾸기).
- 자식: `child_exe` + `run --data-dir <D> --program-dir <P> --listen <L> [--setup-listen <S>] --supervised`, 표준 입력 파이프, 표준 출력 버림, 표준 오류는 `<D>/logs/child-stderr.log`에 덧붙여요.
- `next_action`: 멈추는 중이면 `Done` · 끝 코드 3이면 `RestartNow` · 그 밖(0 포함)은 `Backoff`. 기다림은 연달아 죽은 횟수의 `backoff[min(n, 3)]`이고, 자식이 `calm`보다 오래 살았으면 횟수를 0으로 돌려요.
- 멈춤(`StopSignal`): 자식의 표준 입력을 닫고 `stop_grace` 기다린 뒤 아직이면 죽여요. 그다음 `run`이 돌아와요.
- `current`가 없거나 틀리면 `no_current`를 로그에 남기고 `poll`마다 다시 봐요(죽지 않아요).
- 로그(`<D>/logs/launcher-YYYYMMDD.log`): `launcher_start`·`child_start version=…`·`child_exit code=…`·`child_stop`·`no_current` 줄. 비밀은 없어요.
- `launch --program-dir <P> --data-dir <D> [--listen 127.0.0.1:47180] [--setup-listen 127.0.0.1:47181]` 명령: `Launcher`를 기본 기한으로 돌리고, 자기 표준 입력이 끝나면 `stop()`이에요(리눅스 시험용이자 3b `service`의 몸이에요).

- [ ] **Step 1: 시험 쓰기**(`tests/t42_launcher.rs`. 시험 안 도우미: 임시 `P`·`D`를 만들고 시험 exe를 `P/versions/0.1.0/goodphone-server<EXE_SUFFIX>`로 복사, `Launcher`는 스레드에서 짧은 기한 `poll 100ms, stop_grace 5s, health 20s, health_poll 200ms, confirm 2s, backoff [200ms, 400ms, 800ms, 1s], calm 3s`로)
  - `next_action_table`: `(None, true) → Done` · `(Some(3), false) → RestartNow` · `(Some(0), false) → Backoff` · `(Some(1), false) → Backoff` · `(None, false) → Backoff`(신호로 죽음).
  - `starts_current_and_stops_cleanly`: `write_current(P, "0.1.0")` → 20초 안에 `hello_version(L) == Some("0.1.0")` → `stop()` → `run`이 10초 안에 `Ok` → `L`에 더 이상 연결이 안 돼요 · 로그 파일에 `child_start version=0.1.0`과 `child_stop`.
  - `restarts_after_crash`: 위처럼 띄운 뒤 `<D>/run.json`의 `pid`로 자식을 죽여요(`std::process::Command`로 리눅스 `kill -9`, 윈도우 `taskkill /F /PID` — 시험 안에서 `cfg`로 갈라요) → 10초 안에 새 `pid`의 자식이 `hello`에 답해요 · 로그에 `child_exit`.
  - `missing_current_waits`: `current` 없이 시작 → 1초 뒤 로그에 `no_current`, `L` 응답 없음 → `write_current(P, "0.1.0")` → 20초 안에 `hello` 답.
  - `current_text_rules`: `"0.1.0\n"` → `Ok("0.1.0")` · `"../x"`·`""`·`"0.1"` → `Err`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t42_launcher` → FAIL(`launcher` 모듈 없음).
- [ ] **Step 3: 구현** — 위대로. 스레드와 `std::process`만 써요(tokio 없음). `hello_version`은 `ureq` GET `http://<L>/api/v1/hello`(기한 `timeout`)의 `server_version`이에요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/launcher.rs inventory/server/src/lib.rs inventory/server/src/main.rs inventory/server/tests/t42_launcher.rs` → `feat(server): 시작 프로그램(current 판 띄우기·죽으면 다시·표준 입력으로 멈춤)`

---
### Task 11: 판 바꾸기 · 건강 확인 · 되돌리기 · 확정

**Files:**
- Create: `inventory/server/src/update/install.rs`
- Modify: `inventory/server/src/launcher.rs`(바꾸기), `inventory/server/src/update/mod.rs`(`pub mod install;`), `inventory/server/src/lib.rs`(`build_state`의 표시 읽기), `inventory/server/src/ops/mod.rs`(`Core.switch_requested`)
- Test: `inventory/server/tests/t43_switch.rs`

**Interfaces:**
- Consumes: Task 10 `Launcher`·`LaunchTiming`·`hello_version`·`write_current`·`child_exe`, Task 9 `staged_exe`·`ops_update`, Task 3 `full::snapshot`·`ledger_*`, Task 2 `Core::{quiet_ms, observe_writes, note_error}`·`QUIET_*`·`INSTALL_*`, 1A `settings::new_epoch`.
- Produces:
  ```rust
  // src/update/install.rs
  #[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
  pub struct SwitchRequest { pub v: u32, pub version: String, pub pre_update_db: PathBuf, pub requested_at: i64 }
  pub fn in_window(now_ms: i64) -> bool;                          // 한국 02:00 ≤ t < 05:00
  pub fn newer_than_running(v: &str) -> bool;                     // version_triplet(v) > version_triplet(server_version())
  pub fn install_due(st: &St, now_ms: i64) -> bool;
  pub async fn request_switch(st: &St, version: &str) -> Result<SwitchRequest, String>;   // 새 판이 아니면 Err("not_newer")
  // src/launcher.rs
  #[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
  pub struct LauncherState { pub phase: String /* "switching"·"rolling_back" */, pub previous: String, pub version: String,
      pub pre_update_db: PathBuf, pub tries: u32, pub healthy_at: Option<i64> }
  pub const SWITCH_TRIES: u32 = 3;
  pub const ROLLBACK_STEPS: u8 = 7;
  /// 되돌리기의 파일 일(자식은 이미 멈춘 뒤). crash_after = Some(n)이면 n단계 뒤에 꺼진 것처럼 Ok(false).
  pub fn rollback_files(program_dir: &Path, data_dir: &Path, s: &LauncherState, crash_after: Option<u8>) -> io::Result<bool>;
  pub fn read_state(program_dir: &Path) -> Option<LauncherState>;
  // src/ops/mod.rs
  impl Core { pub fn switch_requested(&self) -> bool; pub fn set_switch_requested(&self) }
  ```

정한 값:
- `install_due`: `program_dir` 있음 · 설치 끝 · `not_active` 아님 · `switch_requested()` 거짓 · `ops_update.staged_version`이 있고 `newer_than_running`이고 `staged_exe`가 있음 · `in_window(now)` · `win.reboot_pending() != Some(true)` · `core.quiet_ms(now) >= QUIET_MS`. 창 안인데 재시작 대기면 그날(한국) 한 번 `last_result = "skipped"`로 적어요(`staged_version`은 그대로).
- `request_switch`: `newer_than_running(version)`이 아니면 아무것도 안 쓰고 `Err("not_newer")` → `full::snapshot`으로 `<D>/backup/pre-update/<지금 판>-to-<v>-<kst_stamp>.sqlite`(`integrity_check` 포함) → 그 폴더에서 이름이 새 것 2개만 남겨요 → 장부 `pre_update` 줄(`local_path`) → `<P>/switch-request.json`(`write_whole_file`) → `set_switch_requested()`. 그 뒤 자식은 시작 프로그램이 멈출 때까지 평소대로 돌아요.
- 시작 프로그램의 바꾸기(`poll`마다 `switch-request.json`을 봐요):
  1. 판 글이 맞고 `staging/<v>/goodphone-server<EXE_SUFFIX>`가 있어야 해요(없으면 요청을 지우고 `switch_missing` 로그). `launcher-state.json`이 이미 있으면(바꾸거나 되돌리는 중) 요청을 지우고 `switch_busy` 로그. `v`가 `read_current`보다 높지 않으면 요청을 지우고 `switch_not_newer` 로그.
  2. 그 exe를 `versions/<v>/`에 임시 이름 → 이름 바꾸기로 복사(유닉스는 0o755) → `launcher-state.json` = `{phase:"switching", previous: 지금 판, version: v, pre_update_db, tries: 0, healthy_at: null}` → 요청 파일을 지워요 → `write_current(v)` → 자식 멈춤.
  3. 새 자식을 띄우고 `health` 안에 `hello_version(L) == Some(v)`를 기다려요. 다른 판이 답하면 바로 실패예요. 실패하면 죽이고 `tries += 1`(상태 파일에 써요). `tries`가 3이 되면 되돌려요.
  4. 건강하면 `healthy_at` = 지금. `confirm` 동안 자식이 끝나면 `tries += 1`, `healthy_at = null`로 3부터 다시(3번이면 되돌림).
  5. **확정**(`healthy_at`에서 `confirm`이 지남): `<D>/update-result.json` = `{v:1, result:"installed", version: v, at}` → `versions/`에서 지금 판과 `previous` 말고 지워요 → `staging/` 안을 비워요 → 상태 파일을 지워요.
  6. **되돌리기**: 먼저 상태 파일의 `phase`를 `"rolling_back"`으로 써요(`write_whole_file`) → 자식 멈춤 → `rollback_files`의 일곱 단계(모두 몇 번을 다시 해도 같은 결과): ① `<D>/db/goodphone.sqlite-wal`·`-shm`이 있으면 지움 ② `pre_update_db`를 `<D>/db/goodphone.sqlite.gp-restore`로 복사 → DB 자리로 이름 바꾸기 ③ `<D>/rotate-epoch`가 없으면 씀(글은 지금 ms) ④ `write_current(previous)` ⑤ `update-result.json` = `{v:1, result:"rolled_back", version: v, at}` ⑥ `versions/<v>/`가 있으면 지움 ⑦ 상태 파일을 지움 → 옛 판 자식을 띄워요(이때는 건강 확인 실패로 다시 되돌리지 않아요). `pre_update_db`는 지우지 않아요(새 것 2개 규칙만).
  7. 시작 프로그램이 다시 켜졌는데 상태 파일이 있으면: `phase == "rolling_back"`이면 자식을 띄우기 **전에** `rollback_files`를 처음부터 다시 해요(잡 오브젝트·표준 입력 때문에 옛 자식은 이미 없어요) · `"switching"`이면 3이나 4부터 이어 해요.
- `build_state`(DB를 연 뒤, 설정을 읽기 전): `<D>/rotate-epoch`가 있으면 `db.write_sync(|tx| settings::new_epoch(tx, now))` → 파일 지움 → `epoch_rotated why=rolled_back` 로그 · `ops_update.staged_version`이 있고 `newer_than_running`이 아니면(이미 그 판이거나 더 옛 판) `staged_version`만 `null`로 써요. `update-result.json`은 여기서 읽지 않아요: 확정 표시는 새 자식이 돌고 10분 뒤에 생겨서 `tick`이 읽어요(Task 16).

- [ ] **Step 1: 시험 쓰기**(`tests/t43_switch.rs`. Task 10 시험과 같은 도우미와 짧은 기한. 시험 exe는 늘 `0.1.0`이라고 답하니까, 옛 판 폴더 이름을 `0.0.9`로 두면 `0.1.0`으로 바꾸기가 '건강', `0.1.1`로 바꾸기가 '안 섬'이에요)
  - `switch_to_good_version_confirms`: `versions/0.0.9/`에 시험 exe, `current = "0.0.9"` → 시작 → `staging/0.1.0/`에 시험 exe, DB를 rusqlite로 열어 `VACUUM INTO <D>/backup/pre-update/x.sqlite` → `switch-request.json {version:"0.1.0"}`을 씀 → 20초 안에 `current == "0.1.0"`, `hello == "0.1.0"` → `confirm`(2초) 뒤 `update-result.json`의 `result == "installed"`(이미 없으면 DB의 `ops_update.last_result == "installed"`), `versions/`에 `0.0.9`·`0.1.0`만, `staging/`이 비었고 요청·상태 파일이 없어요.
  - `broken_version_rolls_back`(Review Focus 3): `current = "0.1.0"` → 시작 → `hello`의 `epoch`과 `<D>/server_id`를 적음 → 업데이트 직전 사본을 만든 **뒤에** rusqlite로 `local_kv`에 `test_after_copy`를 넣음 → `staging/0.1.1/`에 시험 exe + 요청 `0.1.1` → 60초 안에 `current == "0.1.0"` · 상태 파일 없음, `versions/0.1.1/` 없음 · 로그에 `child_start version=0.1.1`이 세 번 · 자식이 다시 답하면 DB에 `test_after_copy`가 없고, `hello.epoch`이 적은 것과 달라요(`rotate-epoch`를 자식이 읽고 지웠어요) · `<D>/server_id`는 그대로 · `<D>/update-result.json`의 `result == "rolled_back"`이거나, 그 파일이 이미 없으면 DB(읽기 전용)의 `ops_update.last_result == "rolled_back"`이에요(Task 16부터는 자식의 첫 `tick`이 그 파일을 읽고 지워요).
  - `rollback_resumes_after_each_step`(파일만, 자식 없음): `n`을 1~7로 돌며 매번 새 임시 `P`·`D`: `versions/0.1.0/`(시험 exe)·`versions/0.1.1/`, `current = 0.1.1`, `<D>/db/goodphone.sqlite` = `b"new"`, `-wal` 파일, `pre_update_db` = `b"old"`, 상태 `{phase:"rolling_back", previous:"0.1.0", version:"0.1.1", …}` → `rollback_files(…, Some(n)) == Ok(false)` → `read_state(P)`의 `phase == "rolling_back"`이고 그것으로 `rollback_files(…, None) == Ok(true)`(`n == 7`이면 상태 파일이 이미 없어서 이 줄을 건너뛰어요) → DB 바이트 `b"old"`, `-wal` 없음, `rotate-epoch` 있음, `current == "0.1.0"`, `versions/0.1.0/`의 exe 바이트가 시험 exe와 같음, `versions/0.1.1/` 없음, 상태 파일 없음, `update-result.json`의 `result == "rolled_back"`.
  - `launcher_refuses_old_or_busy`: `current = "0.1.0"`으로 시작 → `staging/0.0.9/` + 요청 `0.0.9` → 5초 안에 요청 파일이 없고 `current` 그대로, 로그에 `switch_not_newer` · 시작 프로그램을 멈추고 `launcher-state.json`(`phase:"switching"`, `version:"0.1.0"`, `previous:"0.0.9"`)을 써 둔 채 `staging/0.1.1/` + 요청 `0.1.1`을 두고 다시 시작 → 로그에 `switch_busy`, `current`가 `0.1.1`이 되지 않아요.
  - `staged_must_be_newer`(testkit): `ops_update.staged_version = server_version()`(+ `staged_exe` 파일, 창 안, 조용함 5분) → `install_due` 거짓 · `request_switch(st, server_version())` → `Err("not_newer")`, `switch-request.json` 없음 · `"0.0.1"`도 같음.
  - `boot_clears_old_staged`(testkit): `ops_update = {staged_version: server_version(), last_result:"staged", …}` → `restart()` → `staged_version == null`, `last_result` 그대로 · `"99.0.0"`이면 그대로예요.
  - `install_rules`(testkit, 자식 없이): `in_window` 01:59 → 거짓, 02:00 → 참, 04:59 → 참, 05:00 → 거짓 · `ops_update.staged_version = "0.1.1"` + `staged_exe` 파일 + 설치 끝 + 03:00 · `observe_writes`로 마지막 쓰기가 4분 전 → `install_due` 거짓, 5분 → 참 · `win.set_reboot_pending(Some(true))` → 거짓이고 `last_result == "skipped"` · `request_switch` → `<P>/switch-request.json`의 `version == "0.1.1"`, `pre_update_db` 파일이 있고 `integrity_check == "ok"` · 그 뒤 `install_due` 거짓(`switch_requested`) · 사본을 세 번 만들면 `pre-update/`에 2개.
  - `rotate_marker_at_boot`(testkit): `pc_admin()` 세션 하나 → `<D>/rotate-epoch`를 쓰고 `restart()` → 판 번호가 바뀌고 표시 파일이 없고 그 쿠키는 401.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t43_switch` → FAIL(`install` 모듈 없음).
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/update inventory/server/src/launcher.rs inventory/server/src/lib.rs inventory/server/src/ops/mod.rs inventory/server/tests/t43_switch.rs` → `feat(server): 판 바꾸기(조용함·직전 사본·60초 건강·3번 뒤 되돌리기·새 판 번호·10분 확정)`

---
### Task 12: 설치 화면 문지기(47181)

**Files:**
- Create: `inventory/server/src/setup/mod.rs`, `inventory/server/src/setup/gate.rs`, `inventory/server/src/setup/page.html`, `inventory/server/src/setup/setup.js`, `inventory/server/src/setup/setup.css`
- Modify: `inventory/server/src/lib.rs`(`pub mod setup;`), `inventory/server/src/main.rs`(`--setup-listen`에서 듣기), `inventory/server/src/testkit.rs`(`Opts.setup`, `TestServer.setup_base`, `TestServer::setup()`)
- Test: `inventory/server/tests/t44_setup_gate.rs`

**Interfaces:**
- Consumes: Task 1 `call_without_epoch`, Task 2 `setup_done_at`, 1A `door_to_api`·`ApiError`·`Code`·`ids::{new_token, sha256_hex, ct_eq}`·`config::write_whole_file`, `testkit::Http`.
- Produces:
  ```rust
  // src/setup/mod.rs
  pub struct SetupCtx { pub port: u16, /* 세션: sha256(토큰) → 끝나는 때 */ }
  pub fn router(st: St, port: u16) -> Router;
  pub async fn serve_setup(st: St, listener: TcpListener, shutdown: impl Future<Output = ()> + Send + 'static) -> io::Result<()>;
  // src/setup/gate.rs
  pub const SETUP_COOKIE: &str = "gp_setup";
  pub const SETUP_SESSION_MS: i64 = 1_800_000;
  pub const SETUP_KEY_MS: i64 = 600_000;
  pub const FORWARD_HEADERS: [&str; 9] = ["cf-connecting-ip", "cf-ray", "cf-ipcountry", "cf-visitor", "cdn-loop",
      "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "forwarded"];
  pub fn host_ok(headers: &HeaderMap, port: u16) -> bool;     // Host가 정확히 127.0.0.1:<port> 또는 localhost:<port>
  pub fn origin_ok(headers: &HeaderMap, port: u16) -> bool;   // Origin이 하나이고 "http://" + Host와 같음
  pub fn one_time_key_file(cfg: &ServerConfig) -> PathBuf;    // <D>/setup-key.json
  pub fn write_one_time_key(cfg: &ServerConfig, now_ms: i64) -> io::Result<String>;   // 열쇠 글(43자)을 돌려줘요
  pub fn take_one_time_key(cfg: &ServerConfig, key: &str, now_ms: i64) -> bool;
  pub struct SetupGuard;     // 처리기 첫 인자: Host → 전달 머리글 → (바꾸는 요청) Origin → (설치 끝이면) 세션
  pub struct SetupOpen;      // 세션을 보지 않는 것(화면 파일, login, state)
  // src/testkit.rs
  pub struct Opts { …, pub setup: bool }
  pub struct TestServer { …, pub setup_base: Option<String> }
  impl TestServer { pub fn setup(&self) -> Http }           // setup_base + Origin 머리글
  ```

정한 값:
- 거절: Host가 틀림·전달 머리글이 하나라도 있음 → 403 `forbidden` · 바꾸는 요청(GET·HEAD 말고)의 Origin이 틀림·없음 → 403 `bad_origin` · 설치가 끝났는데 세션이 없음·지남 → 401 `unauthorized`. 모양은 1A의 `{"error":{code, message}}`예요.
- 47181의 **모든 응답**(404·405 포함)에: `Cache-Control: no-store`, `Content-Security-Policy: default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`(맨 바깥 층 하나에서).
- 주소: `GET /`(화면. `?k=<열쇠>`면 `take_one_time_key`가 참일 때 세션 쿠키를 주고 303 `Location: /`) · `GET /setup.js` · `GET /setup.css` · `POST /setup/api/login {admin_pin}` → `call_without_epoch("admin", {pin}, Person)` → 성공이면 세션(쿠키 `gp_setup=<토큰>; HttpOnly; SameSite=Strict; Path=/`. http라서 `Secure`·`__Host-`를 못 써요), 거절은 `door_to_api` 그대로(401 `bad_credentials`·403 `weak_admin_pin`·429 `login_locked`·503 `attendance_down`) · `GET /setup/api/state`(`SetupOpen`) → `{setup_done, need_login, server_version}`(Task 13이 칸을 더해요).
- 세션은 메모리에만(다시 켜면 다시 로그인), 토큰은 `new_token("")`, 30분, 쓸 때 늘어나지 않아요.
- 한 번 열쇠: `write_one_time_key` = 열쇠 `new_token("")` → `{"hash": sha256_hex(열쇠), "expires_at": now + 600,000}`. `take_one_time_key`는 파일을 읽어 같은 시간 비교로 맞고 `now < expires_at`이면 파일을 지우고 참. 지났으면 파일을 지우고 거짓. 열쇠 글은 로그에 남기지 않아요.
- 화면: `page.html`은 `<script type="module" src="/setup.js">` 하나뿐(인라인 스크립트·`on…=` 없음), `setup.js`는 글을 모두 `textContent`로 그리고 `innerHTML`·`eval`·`new Function`을 쓰지 않아요. 바깥 주소를 부르지 않아요. 이 Task의 화면은 로그인 칸과 '상태' 칸만이에요(단계는 Task 13).
- `run`은 `--setup-listen`이 있으면 같은 런타임에서 `serve_setup`을 같이 돌려요(같은 멈춤 신호). 시험 도구는 `Opts.setup`이 참이면 `127.0.0.1:0`에 묶고 `setup_base = Some("http://127.0.0.1:<포트>")`.

- [ ] **Step 1: 시험 쓰기**(`tests/t44_setup_gate.rs`. `Opts { setup: true, .. }`)
  - `setup_refuses_foreign_requests`(Review Focus 4): `Host: evil.example:<p>` → 403 `forbidden` · `Host: 127.0.0.1:47180`(다른 포트) → 403 · 아홉 전달 머리글 하나씩 → 403 · `POST /setup/api/login`에 Origin 없음 → 403 `bad_origin` · `Origin: http://localhost:<p>` + `Host: 127.0.0.1:<p>` → 403 · `Origin: http://127.0.0.1:<p>` → 문지기를 지나요(입구 답에 따라 200/401) · 모든 답(404·405 포함)에 위 네 머리글.
  - `open_before_setup_then_pin`: 설치 전 `GET /setup/api/state` → 200 `need_login: false` · `mark_setup_done` → 보호된 주소(Task 13 전이라 시험용으로 `GET /setup/api/state`의 `need_login == true`와, 세션이 있어야 하는 `GET /setup/api/ping`) → 401 `unauthorized` · 틀린 비밀번호 → 401 `bad_credentials` · `735190` → 200 + `Set-Cookie: gp_setup=…; HttpOnly; SameSite=Strict; Path=/` · 그 쿠키로 `ping` 200 · 30분 1ms 뒤 → 401.
  - `one_time_key_once_10min`(Review Focus 4): `write_one_time_key` → `GET /?k=<열쇠>` → 303 + 세션 쿠키, 파일 없어짐 · 같은 열쇠 다시 → 200 화면, `Set-Cookie` 없음 · 새 열쇠 + 10분 1ms 뒤 → 쿠키 없음, 파일 지워짐 · 로그에 열쇠 글이 없어요.
  - `page_is_strict`: `GET /` → 200 `text/html`, 본문에 `<script type="module" src="/setup.js">`가 하나이고 다른 `<script`·` on` + 영문자 + `=` 꼴이 없어요 · `GET /setup.js`의 글에 `innerHTML`·`outerHTML`·`insertAdjacentHTML`·`eval(`·`new Function`·`http://`·`https://`가 없어요.
  - (`GET /setup/api/ping` → `{}`는 세션 확인용 주소로 남겨 둬요.)
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t44_setup_gate` → FAIL(`setup` 모듈 없음).
- [ ] **Step 3: 구현** — 위대로. 화면 파일은 `include_str!`로 exe에 넣어요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/setup inventory/server/src/lib.rs inventory/server/src/main.rs inventory/server/src/testkit.rs inventory/server/tests/t44_setup_gate.rs` → `feat(server): 설치 화면 47181 문지기(Host·전달 머리글·Origin·관리자 비밀번호·한 번 열쇠)`

---
### Task 13: 설치 화면 단계(연결 · `claim` · 되살리기 · 공개 주소 · 확인 · 끝)

**Files:**
- Create: `inventory/server/src/setup/steps.rs`
- Modify: `inventory/server/src/setup/mod.rs`(주소), `inventory/server/src/setup/page.html`·`setup.js`·`setup.css`(단계 화면)
- Test: `inventory/server/tests/t45_setup_steps.rs`

**Interfaces:**
- Consumes: Task 12 `SetupGuard`·`SetupOpen`·`router`, Task 6 `pick_from_list`·`start`·`Core.restore`, Task 3 `run_full`·`last_run`·`make_manifest`·`upload`·`photos_id`, Task 5 `BUNDLE_MAGIC`, Task 7 `send`, Task 2 `mark_setup_done`·`setup_done_at`·`busy`, 1A `jobs::{hello_once, public_url_ok}`·`settings::set_json`·`SettingsCache::reload`·`DoorClient::{hello, call, status}`, 1B `pc::setup::{settings_json, aliases_json}`(1B Task 11), `pc::ops::status_json`.
- Produces:
  ```rust
  pub fn parse_line(line: &str) -> Result<(String, String), ApiError>;   // (exec 주소, 공유 키), 아니면 400 field "line"
  pub async fn state(g: SetupOpen, State(st): State<St>) -> ApiResult;
  pub async fn connect(g: SetupGuard, State(st): State<St>, body: Body) -> ApiResult;
  pub async fn claim(…) -> ApiResult;  pub async fn restore_list(…) -> ApiResult;  pub async fn restore_start(…) -> ApiResult;
  pub async fn restore_progress(…) -> ApiResult;  pub async fn public_url(…) -> ApiResult;  pub async fn probe(…) -> ApiResult;
  pub async fn checks(…) -> ApiResult;  pub async fn finish(…) -> ApiResult;  pub async fn status(…) -> ApiResult;
  pub async fn update_now(…) -> ApiResult;
  pub async fn big_part_check(…) -> ApiResult;   // 설치 날의 큰 조각 시험(4MB 하나를 올리고 backup_get으로 받아 봄)
  pub fn claim_button(st: &St) -> Option<&'static str>;   // not_active일 때만: 빈 DB면 "new"([새로 시작]), 아니면 "this_pc"([이 PC를 재고 서버로])
  ```

정한 값(모든 주소는 `/setup/api/…`, `SetupGuard`. 본문은 1MB까지 JSON 객체):
- `GET state`(`SetupOpen`): 세션이 있어야 하는데 없으면 `{setup_done, need_login:true, server_version}`만. 아니면 `{setup_done, need_login:false, server_version, door_set, door:{state, last_ok_at, code_ver, needs_redeploy}, mode, claim_button, public_url, restore:<Progress>, last_full:{at, ok}|null}`(`last_full` = 지금 판 번호의 마지막 full 시도. ⑤의 첫 백업과 [PC 옮기기]의 마지막 백업이 이것을 보여요).
- `claim_button`: `mode != not_active`면 `null`. `not_active`이고 `units`·`batches`가 모두 비었으면 `"new"`, 아니면 `"this_pc"`. 설치가 끝난 뒤에도 같아요(설치 끝에 '재고 서버 아님'이 되면 ②가 다시 보여요). 두 버튼 모두 `POST claim`이에요.
- `POST connect {line}`: `parse_line` — 앞뒤 빈칸을 빼고 `#gpinv1.`로 정확히 한 번 나눠요. 주소는 `^https://script\.google\.com/(a/macros/[A-Za-z0-9.-]+|macros)/s/[A-Za-z0-9_-]+/exec$`, 키는 `^[A-Za-z0-9_-]{43}$`. 맞으면 `door_url`·`door_key`를 한 쓰기로 넣고 `settings.reload` → `call_without_epoch("hello", {server_version}, Person)` → `{result}`: `ok`(이 PC가 이미 재고 서버) · `not_active`(연결은 맞고 아직 재고 서버 아님. 1A대로 서버도 '재고 서버 아님'이 돼요) · `bad_key` · `down`(+ `door_state`). 실패해도 넣은 값은 남겨요(다시 붙여 넣으면 덮어써요). 키는 로그·답에 넣지 않아요.
- `POST claim {admin_pin}`: `call_without_epoch("claim", …, Person)` → 거절은 `door_to_api` 그대로 → 성공이면 `jobs::hello_once` → `{claimed:true, mode}`.
- `POST restore/list {admin_pin}`: `call_without_epoch("backup_list", …, Person)` → 답의 `{current_epoch, epochs, photos}` 그대로.
- `POST restore/start {admin_pin, epoch?}`: `backup_list`를 다시 받아 `pick_from_list` → 없으면 409 `bad_state` → `restore::start` → `{started:true, pick}`. `GET restore/progress` → `core.restore`.
- `POST public-url {url}`: `jobs::public_url_ok`가 아니면 400 `field: "url"` → `set_json("public_url")` + `reload` → `door.hello(Some(url))`(판 번호 있음, 실패해도 저장은 그대로) → `{saved:true}`.
- `POST probe`: `door.call("probe", {}, Probe)` → `{reachable, http, ms, ours: reachable && epoch == settings.epoch()}` · `no_public_url` → `{reachable:false, reason:"no_public_url"}` · 연결 안 됨 → `{reachable:false, reason:<door state>}`.
- `GET checks` → `{office_names: settings_json의 그것, unmapped: aliases_json의 그것, pending_browsers: devices에서 kind = 'pc' AND state = 'pending'인 수, pc_url: public_url + "/pc"}`.
- `POST finish`: `door_url` 없음 → 409 `bad_state` `field: "door"` · `mode.not_active()` → `field: "claim"` · `public_url` 없음 → `field: "public_url"` → `mark_setup_done(now)` → `busy`가 아니면 `tokio::spawn(run_full 뒤 status::send("start"))`, 바쁜 때면 `tick`에 맡겨요 → `{done:true, backup: "running"|"later"}`.
- `POST big-part-check {admin_pin}`(설치 끝 뒤에만, 아니면 409 `bad_state`): 진짜 출퇴근이 4MB 조각을 오가게 하는지 한 번 보는 것이에요(안내서의 설치 날 확인). 크기가 정확히 4,194,304바이트인 사진 묶음 하나(`BUNDLE_MAGIC` + 사진 한 장 꼴: 무작위 바이트의 SHA-256·크기 줄 + 그 바이트)를 `photos_id(지금)`으로 `upload`(조각 하나) → `call_without_epoch("backup_get", {admin_pin, backup_id}, Person)`의 `manifest` → `seq: 1` → SHA-256이 같으면 `{ok:true, up_ms, down_ms}`, 아니면 `{ok:false, code}`. 장부(`backup_runs`)·커서에는 남기지 않아요. 그 묶음의 사진은 DB에 줄이 없어서 되살릴 때 들어오지 않아요(Task 6).
- `GET status` → 1B `pc::ops::status_json`. `POST update-now` → 1B와 같은 규칙(`can_update_now`가 거짓이면 409 `bad_state`, 참이면 `update_now()` → `{started:true}`).
- 화면(`setup.js`, 글은 모두 `textContent`): ① `출퇴근 연결 정보` 글 칸(도움말 "출퇴근 사장님 화면 [설정] → '재고 서버 연결' → [연결 정보 보기]. 키가 없으면 [키 만들기]") + [연결 확인](답 글: `ok` "연결됐어요. 이 PC가 재고 서버예요." · `not_active` "연결 정보가 맞아요. 아직 이 PC는 재고 서버가 아니에요. ②로 가요." · `bad_key` "연결 키가 달라요. 출퇴근 사장님 화면 [설정] → [연결 정보 보기]로 한 줄을 다시 받아 붙여 넣어요." · `down` "출퇴근에 닿지 않아요(<state>).") ② `claim_button`이 있을 때만: `관리자 비밀번호` + (`"new"`면 [새로 시작], `"this_pc"`면 [이 PC를 재고 서버로]) / [백업에서 되살리기](목록에서 판 번호 고르기, 기본은 `current_epoch`, 줄마다 `created_at`을 한국 시각으로 → [되살리기 시작] → 진행 `done/total` → "다시 켜는 중이에요" → 3초마다 `state`를 다시 물어요) ③ `공개 주소`(자리 글 `https://inv.example.com`은 `page.html`의 `placeholder`에. `setup.js`에는 `https://` 글이 없어요, Task 12 `page_is_strict`) + [저장] + [밖에서 닿는지 확인](`ours` 참 "밖에서 열려요(<ms>ms)" · 거짓이고 열림 "다른 PC가 답해요" · 안 열림 "밖에서 안 열려요(<http 또는 까닭>)") ④ 확인: 개통실 이름 수, 짝 없는 매장 이름들, 승인을 기다리는 PC 브라우저 수와 "PC 화면 [설정]에서 해요" + `pc_url` 링크(`a.href`에 서버가 준 글) ⑤ [끝내기] → 첫 백업 결과. 설치가 끝나면 로그인 뒤 서버 상태 표(`GET status`), [지금 업데이트], [PC 옮기기](Task 14), [백업에서 되살리기], [큰 조각 시험](결과 "4MB 조각이 오가요(올림 <up_ms>ms, 받음 <down_ms>ms)" 또는 "안 돼요(<code>)")이 보여요.

- [ ] **Step 1: 시험 쓰기**(`tests/t45_setup_steps.rs`. 새 서버 `Opts { setup: true, world: false, .. }` + 가짜 입구. 손님은 `ts.setup()`)
  - `connect_line_rules`: `#gpinv1.`이 없음·`http://`·`https://evil.example/macros/s/X/exec`·키 42자·키에 `+` → 400 `field: "line"` · 맞는 줄 → 200 `{result:"not_active"}`(가짜 입구 `NotActive`), `settings.door_url()`이 그 주소, 마지막 `seen()`은 `op == "hello"`·`epoch == None` · `FakeMode::Normal` → `ok` · `BadKey` → `bad_key` · 로그·답에 키 글이 없어요.
  - `new_server_flow`: 연결(`NotActive`) → `claim {admin_pin:"735190"}` → `{claimed:true, mode:"normal"}`, 판 번호가 바뀌었어요 · `public-url {"url":"https://inv.example.com"}` → `door.public_url() == Some(…)` · `set_probe(true, 200, Some(<지금 판 번호>))` → `probe` → `ours: true` · 다른 판 번호 → `ours: false` · `finish` → `{done:true, backup:"running"}`, 10초 안에 가짜 드라이브에 `db-…`가 다 모이고 `drive_status()`의 `reason == "start"` · `setup.json`이 있고 `state.last_full.ok == true`.
  - `claim_button_rules`: 새 서버 + 연결(`not_active`) → `state.claim_button == "new"` · `claim` 뒤 `null` · 설치 끝 + 묶음 하나 + 가짜 입구 `NotActive` + `hello_now()` → 관리자 세션의 `state.claim_button == "this_pc"` → `claim` → `null` · `setup.js`의 글에 `새로 시작`과 `이 PC를 재고 서버로`가 있어요.
  - `finish_refused_until_ready`: 연결 전 → 409 `field: "door"` · 연결만(`not_active`) → `field: "claim"` · `claim` 뒤 → `field: "public_url"`.
  - `restore_flow`: 옛 서버 `ts1`(설치 끝·백업 있음)과 같은 가짜 입구의 새 서버 `ts2` → 연결 → `restore/list` → `epochs[0].epoch == ts1의 판 번호`, `current_epoch`도 → `restore/start` → `progress.state`가 30초 안에 `staged` → `exit_requested() == Some(3)` → `restart()` → 줄이 `ts1`과 같고 `public_url`이 옮겨 왔어요 · `state.setup_done == false`(설치 끝은 이 PC의 파일이라서요).
  - `public_url_rules`: `http://inv.example.com`·`https://shop.example.com`·`https://inv.example.com/x`·`https://inv.example.com:8443` → 400 `field: "url"`.
  - `checks_shape`: 1A 세상이 있는 서버(`world: true`, setup) + `seed::office(&ts, &["박시험"])` → `checks`의 칸이 정확히 넷, `office_names == ["박시험"]`.
  - `big_part_check`: 설치 전 → 409 `bad_state` · 설치 끝 + 세션 → `{ok:true}`, 가짜 드라이브의 `photos-…` 하나가 조각 하나(`size == 4_194_304`)이고 `door.count("backup_get") == 2` · `set_op_mode("backup_get", NoAnswer)` → `{ok:false}`.
  - `admin_pin_not_logged`: 위 흐름 뒤 로그·`seen()`에 `735190`이 없어요.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t45_setup_steps` → FAIL(404).
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/setup inventory/server/tests/t45_setup_steps.rs` → `feat(server): 설치 화면 단계(연결 확인·claim·되살리기·공개 주소·밖에서 확인·끝)`

---
### Task 14: PC 옮기기(옮기는 중 · 마지막 백업)

**Files:**
- Modify: `inventory/server/src/mode.rs`(`enter_moving`·`leave_moving`·`moving_since`, `load`), `inventory/server/src/setup/steps.rs`(`POST move`, `state.moving_since`), `inventory/server/src/setup/mod.rs`(주소), `inventory/server/src/setup/setup.js`, `inventory/server/src/backup/full.rs`(`move_backup`)
- Test: `inventory/server/tests/t46_moving.rs`

**Interfaces:**
- Consumes: Task 13 `SetupGuard`, Task 3 `run_full`, Task 4 `delta_due`·`run_delta`, Task 5 `run_photos`, 1A `ModeCtl`·`Code::Moving`.
- Produces:
  ```rust
  // src/mode.rs
  impl ModeCtl { pub fn enter_moving(&self, now_ms: i64) -> bool; pub fn leave_moving(&self); pub fn moving_since(&self) -> Option<i64> }
  // src/backup/full.rs
  pub async fn move_backup(st: &St) -> Result<(), BackupErr>;   // 바쁜 때·때와 상관없이 full → 사진 → (있으면) 바뀐 줄
  // src/setup/steps.rs
  pub async fn move_mode(g: SetupGuard, State(st): State<St>, body: Body) -> ApiResult;   // POST /setup/api/move {on}
  ```

정한 값:
- `enter_moving`: `not_active`면 아무것도 안 하고 거짓. 아니면 `mode.json`에 `{"mode":"moving","since_at":<ms>}`를 쓰고 깃발을 세워요. `leave_moving`: `not_active`가 아니면 `{"mode":"normal"}`을 쓰고 깃발을 내려요. `load`는 `"moving"`이면 옮기는 중으로 시작해요(문은 보통처럼 첫 `hello`를 기다려요). `enter_not_active`는 그대로 파일을 `not_active`로 덮어서 이겨요.
- `POST move {on:true}`: `enter_moving` 거짓 → 409 `bad_state` · 참 → `tokio::spawn(move_backup)` → `{moving:true, backup:"running"}`. `{on:false}` → `leave_moving` → `{moving:false}`. `on`이 참·거짓이 아니면 400.
- 옮기는 중에도 `tick`의 백업은 평소대로 돌아요(쓰기만 멈춰요, 1A의 503 `moving`).
- 화면: 설치가 끝난 뒤 [PC 옮기기](`askYes` 대신 브라우저 `confirm`: "옮기는 중에는 입고·확인이 멈춰요. 새 PC에서 되살린 뒤 이 PC의 서버와 연결 프로그램을 지워요. 옮길까요?") · 옮기는 중이면 [옮기기 취소]와 마지막 백업 한 줄: `state.last_full`이 `null`이거나 `[PC 옮기기]`를 누른 때보다 이르면 "마지막 백업을 만드는 중이에요", 그 뒤이고 `ok`면 "마지막 백업: <M월 D일 H시 m분> 됨. 이제 새 PC에서 되살려요", `ok`가 거짓이면 "마지막 백업이 안 됐어요. 인터넷을 확인하고 [옮기기 취소] 뒤 다시 눌러요"(3초마다 `state`를 다시 물어요). `state`에 `moving_since`(`mode.json`의 `since_at`, 아니면 `null`)를 더해요.

- [ ] **Step 1: 시험 쓰기**(`tests/t46_moving.rs`. 설치 끝 서버, `setup: true`, 관리자 세션)
  - `moving_persists_and_runs_last_backup`: 한국 10:00(바쁜 때) `POST move {on:true}` → `{moving:true}` · 앱 쓰기(`POST /api/v1/batches`) → 503 `moving`, 읽기 `GET /api/v1/me` → 200 · 10초 안에 가짜 드라이브에 오늘 `db-…`(바쁜 때여도)이고 `state.last_full.ok == true`, `state.last_full.at >= state.moving_since` · `setup.js`의 글에 `마지막 백업`이 있어요 · `mode.json`의 `mode == "moving"` · `restart()` → 여전히 옮기는 중 · `{on:false}` → 쓰기 200, 파일 `normal`.
  - `not_active_wins_over_moving`: 옮기는 중 + 가짜 입구 `NotActive` + `hello_now()` → 파일 `not_active` · 그다음 `enter_moving` → 거짓 · `POST move {on:true}` → 409 `bad_state`.
  - `move_body_rules`: `{on:"yes"}` → 400.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t46_moving` → FAIL(404).
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/mode.rs inventory/server/src/setup inventory/server/src/backup/full.rs inventory/server/tests/t46_moving.rs` → `feat(server): PC 옮기기(옮기는 중을 파일에 남기고 마지막 백업)`

---
### Task 15: 진짜 `Ops`(1B 서버 상태 · 지금 업데이트 · 맨 위 알림)

**Files:**
- Create: `inventory/server/src/ops/real.rs`
- Modify: `inventory/server/src/ops/mod.rs`(`pub mod real;`, `Core`의 [지금 업데이트] 표시), `inventory/server/src/lib.rs`(`build_state`가 `RealOps`를 넣음), `inventory/server/src/pc/notices.rs`(**1B 파일**: `restored` 줄의 글)
- Test: `inventory/server/tests/t47_real_ops.rs`

**Interfaces:**
- Consumes: 1B `pc::ops::{Ops, OpsCell}`·`GET /pc/api/status`·`POST /pc/api/update-now`·`pc::notices::notices`, Task 7 `backup_part`·`update_part`, Task 9 `staged_exe`, Task 11 `switch_requested`·`newer_than_running`, Task 2 `kv_get`·`setup_done_at`·`STALE_MS`·`RESTORED_NOTICE_MS`.
- Produces:
  ```rust
  // src/ops/real.rs
  pub struct RealOps { /* Weak<AppState> */ }
  impl RealOps { pub fn new(st: &St) -> RealOps }
  impl Ops for RealOps { fn report(&self) -> Value; fn notices(&self) -> Vec<&'static str>; fn can_update_now(&self) -> bool;
      fn update_now(&self) -> Result<(), ApiError> }
  // src/ops/mod.rs
  impl Core { pub fn set_update_now(&self, now_ms: i64); pub fn update_now_since(&self) -> Option<i64>; pub fn clear_update_now(&self) }
  // src/pc/notices.rs (1B)
  pub fn restored_text(backup_at_ms: i64) -> String;   // 설계 11-4의 맨 위 글, 때는 한국 "M월 D일 H시"
  ```

정한 값:
- `report()` = `{"restarts": core.restarts(), "errors": core.errors(), "backup": backup_part, "update": update_part, "windows": {상태 파일과 같은 칸}, "cloudflared": {version, service}, "drive": ops_drive의 {used_mb, free_mb} 또는 둘 다 null, "restored": ops_restored의 {backup_at, at} 또는 null}`. 아무 일도 없던 서버에서는 1B `NoOps::report()`와 값이 같아요(그래서 1B의 `t30_pc_admin_ops`가 그대로 통과해요). `FakeWin::new()`의 처음 값이 모두 `None`, SAC `"unknown"`이라서(Task 2) 그렇게 돼요.
- `notices()`(이 차례, 해당하는 것만): `backup_stale` = 설치 끝이고 `max(setup_done_at, 지금 판 번호의 마지막 성공한 full의 finished_at)`에서 36시간이 지남 · `restored` = `ops_restored.at`에서 72시간 안 · `sac_on` = SAC가 `on`·`eval`.
- `restored` 줄의 글(1B `notices.rs`를 고쳐요): `ops.report()["restored"]["backup_at"]`이 정수면 `restored_text(그 값)` = `"<M>월 <D>일 <H>시 백업에서 되살렸어요. 그 뒤 입고는 폰에서 다시 오는 중이에요. 그 뒤에 한 확인·값 넣기는 다시 해 주세요."`(설계 11-4 글 그대로, 한국 시각, 앞 0 없음, 시는 0~23). 정수가 아니면 1B의 글 그대로예요(그래서 `report()`에 `restored`가 없는 1B `t30_pc_admin_ops`의 `FakeOps`는 그대로 통과해요).
- `can_update_now()` = `program_dir` 있음 · `ops_update.staged_version`이 `newer_than_running`이고 그 `staged_exe`가 있음 · `reboot_pending() != Some(true)` · `switch_requested()` 거짓.
- `update_now()`: `can_update_now()`가 거짓이면 409 `bad_state`, 참이면 `core.set_update_now(now)` → `Ok`. 실제 바꾸기 요청은 `tick`이 해요(Task 16: 60초 조용하면 `request_switch`, 10분 안에 안 조용하면 그만두고 `update_install` 오류).
- `build_state`는 `Arc<AppState>`를 만든 뒤 `st.ops.set(Arc::new(RealOps::new(&st)))`. `RealOps`는 `Weak`라서 서로 붙잡지 않아요. 상태가 사라졌으면 `NoOps`의 값을 돌려줘요.

- [ ] **Step 1: 시험 쓰기**(`tests/t47_real_ops.rs`. 관리자는 1B `ts.pc_admin()`)
  - `fresh_server_matches_not_yet`: 새 서버의 `GET /pc/api/status`에서 `restarts`…`restored` 칸이 1B `NoOps::report()`와 같고 `can_update_now == false`.
  - `status_shows_real_values`: 설치 끝 → `run_full` → `run_delta`(바꿈 하나 뒤) → `status::send("daily")`(가짜 입구 `set_drive_space(Some(2000), Some(13000))`) → `backup.full_ok == true`, `full_at`이 장부의 `finished_at`, `delta_ok == true`, `drive == {used_mb:2000, free_mb:13000}` · `win.set_build(Some("26200.1234"))`·`set_active_hours(Some(8), Some(2))` → `windows`에 그 값.
  - `notices_line`: 설치 끝 + 37시간 지남 → `GET /pc/api/session`의 `notices`에 `backup_stale` · `run_full` 뒤 사라져요 · `win.set_sac("eval")` → `sac_on`(문장은 1B가 정한 글).
  - `restored_banner_text`: `ops_restored {backup_at: <한국 2026-12-04 21:05의 ms>, at: now}` → `notices`의 `restored` 줄 `message`가 정확히 `"12월 4일 21시 백업에서 되살렸어요. 그 뒤 입고는 폰에서 다시 오는 중이에요. 그 뒤에 한 확인·값 넣기는 다시 해 주세요."` · `restored_text(<한국 2027-01-09 08:59>) == "1월 9일 8시 백업에서 …"`(앞부분만 견줘요) · 73시간 뒤 `restored` 줄이 없어요.
  - `update_now_needs_staged`: 받아 둔 것 없음 → `POST /pc/api/update-now` 409 `bad_state` · `program_dir` + `ops_update.staged_version = "0.1.1"` + `staged_exe` 파일 → `can_update_now == true` → 200 `{"started":true}`, `core.update_now_since() == Some(now)` · `set_reboot_pending(Some(true))` → `can_update_now == false` · `staged_version = server_version()`(+ 파일) → `can_update_now == false`, 409.
  - `no_cycle`: 서버를 놓으면(`drop(ts)`) `AppState`의 강한 참조가 남지 않아요(`Arc::strong_count`로, 놓기 전에 `Weak`를 하나 받아 두고 놓은 뒤 `upgrade() == None`).
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t47_real_ops` → FAIL(`real` 모듈 없음).
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS(1B `t30_pc_admin_ops` 포함). 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/ops inventory/server/src/lib.rs inventory/server/src/pc/notices.rs inventory/server/tests/t47_real_ops.rs` → `feat(server): 1B 서버 상태 자리에 진짜 값(백업·업데이트·윈도우·드라이브·되살림)과 지금 업데이트`

---
### Task 16: 뒤의 일 시계(`ops::tick`)와 `main` 묶기

**Files:**
- Create: `inventory/server/src/ops/tick.rs`
- Modify: `inventory/server/src/ops/mod.rs`(`pub mod tick;`), `inventory/server/src/main.rs`(`run`이 `tick` 돌기를 켬), `inventory/server/src/testkit.rs`(`Opts.ops_jobs`, `TestServer::tick`)
- Test: `inventory/server/tests/t48_tick_main.rs`

**Interfaces:**
- Consumes: Task 3~7·9·11·15의 `*_due`·`run_*`·`send`·`check_and_fetch`·`request_switch`·`update_now_since`, Task 2 `runlog::{beat, prune_logs}`·`Core::{observe_writes, note_error}`, 1A `photos::disk_low`·`DoorClient::status`·`ServerClock::pc_minus_google_ms`.
- Produces:
  ```rust
  pub const TICK_EVERY: Duration = Duration::from_secs(30);
  pub async fn tick(st: &St) -> Vec<&'static str>;          // 이번에 한 일 이름(차례대로)
  pub fn start(st: &St) -> tokio::task::JoinHandle<()>;     // TICK_EVERY마다 tick, 한 번에 하나
  // src/testkit.rs
  pub struct Opts { …, pub ops_jobs: bool }                 // 처음 값 false: 시험은 tick을 바로 불러요
  impl TestServer { pub fn tick(&self) -> Vec<&'static str> }
  ```

정한 값 — `tick`의 차례(한 일만 이름을 넣어요):
1. `runlog::beat` · `core.observe_writes(db.write_count(), now)` · `<D>/update-result.json`이 있으면 읽어 `ops_update`를 `{last_check_at: 그대로, last_result: <result>, staged_version: null}`로 쓰고 지워요. `rolled_back`이면 `note_error("rolled_back", now)` → `"update_result"`(시작 프로그램은 확정 표시를 자식이 돈 지 10분 뒤에 써서, 켤 때 한 번 읽어서는 놓쳐요).
2. 살피기: `|pc_minus_google_ms| > 300,000` → `note_error("clock_off")` · SAC `on`·`eval` → `sac_on` · `photos::disk_low` → `disk_low` · `door.status().state != Ok`이고 `last_try_at`이 있음 → `door_down`.
3. `full_due` → `run_full` → `"full"`. 아니면 `photos_due` → `run_photos` → `"photos"`.
4. `delta_due` → `run_delta` → `"delta"`.
5. `status_due` → `send` → `"status"`.
6. `check_due` → `check_and_fetch` → `"update_check"`.
7. `update_now_since()`가 있으면: `quiet_ms ≥ QUIET_NOW_MS`면 `request_switch(staged)` → `"switch"`, 10분이 지나면 `clear_update_now` + `update_install` 오류. 없으면 `install_due` → `request_switch` → `"switch"`.
8. 앞 `tick`의 한국 날짜와 지금의 한국 날짜가 다르면(켠 뒤 첫 `tick`은 견줄 것이 없어서 아니에요) `prune_logs`·`prune_local` → `"prune"`.
- 한 일이 실패해도 다음 일로 가요(실패는 각 `run_*`이 오류 표에 남겨요). 한 `tick`은 길어도 백업 하나의 시간이라 다음 `tick`과 겹치지 않아요(`start`는 끝난 뒤 30초를 기다려요).
- `run`(진짜 exe)은 `jobs::start` 뒤 `ops::tick::start`를 켜요(첫 `tick`은 바로, 그 뒤 끝날 때마다 30초 쉬고). 시험 도구는 `Opts.ops_jobs`가 참일 때만 켜요.

- [ ] **Step 1: 시험 쓰기**(`tests/t48_tick_main.rs`)
  - `tick_order`: 설치 끝, 한국 03:30, 첫 full 전 → `tick() == ["full", "status"]`(`start` 상태) · 바꿈 하나 + 11분 → `["photos", "delta"]`(사진이 없으면 `photos` 장부만 성공) · 바꿈 없이 11분 → `[]` · 다음 날 04:00 → `["full", "status", "prune"]`(`status`는 `daily`).
  - `busy_skips_full_not_delta`: 어제 full이 있는 판 번호, 한국 09:45, 바꿈 하나 → `tick() == ["delta"]`.
  - `checks_feed_errors`: `door.set_skew_ms(-360_000)` + `hello_now()` → `tick()` → `errors`에 `clock_off`, 그 `tick`에 `"status"`(`error`)가 들어 있어요.
  - `update_now_then_switch`: `program_dir` + 받아 둔 `99.0.0`(지금보다 새 판) + `POST /pc/api/update-now` → 바로 `tick()`에는 `"switch"`가 없고(조용함 0초) · 61초 뒤, `tick` 전에 `ts.state.db.write_sync`로 쓰기 하나 → 그 `tick()`에 `"switch"`가 없어요(조용함이 다시 0초. `ts.write`로는 이 시험이 안 돼요, Task 2) · 다시 61초 뒤 `tick()`에 `"switch"`, `<P>/switch-request.json`이 있어요.
  - `tick_reads_update_result`(설치 끝, 첫 `start` 상태는 보낸 뒤): `<D>/update-result.json {v:1, result:"installed", version:"0.1.1", at}` + `ops_update.staged_version = "0.1.1"` → `tick()`에 `"update_result"`, 파일 없음, `ops_update.last_result == "installed"`, `staged_version == null` · `{result:"rolled_back"}` → `errors`에 `rolled_back`, 그 `tick`에 `"status"`(`error`) · 파일이 없으면 `"update_result"`가 없어요.
  - `run_serves_setup_and_api`(자식 프로세스): `run --data-dir <D> --listen 127.0.0.1:<a> --setup-listen 127.0.0.1:<b> --supervised` → `GET http://127.0.0.1:<b>/` 200 + `Content-Security-Policy` · `GET http://127.0.0.1:<a>/api/v1/hello` 200 · 표준 입력을 닫으면 끝 코드 0.
  - `launch_end_to_end`(자식 프로세스): `P/versions/0.1.0/`에 시험 exe, `current` → `launch --program-dir <P> --data-dir <D> --listen 127.0.0.1:<a>` → 20초 안에 `hello` 200 → 시작 프로그램의 표준 입력을 닫으면 15초 안에 끝 코드 0이고 `<a>`가 닫혀요.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t48_tick_main` → FAIL(`tick` 모듈 없음).
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS(1A·1B·3a 시험 모두). 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/ops inventory/server/src/main.rs inventory/server/src/testkit.rs inventory/server/tests/t48_tick_main.rs` → `feat(server): 30초 뒤의 일 시계와 run·launch 묶기`
