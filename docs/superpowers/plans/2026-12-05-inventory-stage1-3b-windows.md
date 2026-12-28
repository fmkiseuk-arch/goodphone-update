# 굳폰 재고 1단계 계획 3b: 윈도우 운영(서비스·설치·연결 프로그램·CI·안내서) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 계획 3a의 서버를 가게 윈도우 PC에 깔고 스스로 돌게 해요: 윈도우 상태 읽기(`WinReal`), 서비스(`service`)와 잡 오브젝트, `install`·`uninstall`·`setup-key`·`version`, `설치.cmd`, `cloudflared-update`(한 달에 한 번, 안 되면 되돌리기), 진짜 윈도우 머신에서 서비스를 등록하고 지우기까지 해 보는 끝에서 끝 시험, 서명한 업데이트 꾸러미를 만드는 GitHub Actions, 사장님 안내서.

**Architecture:** 윈도우에서만 되는 코드는 모두 `#[cfg(windows)]`이고 얇게 둬요. 무엇을 할지는 모든 OS에서 시험하는 순수 함수(설치 계획 `Vec<Step>`, `cloudflared-update`의 `CfHost` 트레이트, 레지스트리 값 읽는 법)가 정하고, 윈도우 쪽은 그 계획을 실행만 해요. 서비스는 설치 때 놓은 시작 프로그램 `<P>\goodphone-server.exe service`이고, 3a의 `Launcher`를 그대로 돌려요. 진짜로 되는지는 `windows-latest`의 끝에서 끝 시험(`t55_e2e`)이 서비스 등록 → 판 바꾸기 → 되돌리기 → 지우기까지 해 봐요.

**Tech Stack:** 1A·1B·3a와 같아요. 새 크레이트는 없어요. `windows-sys 0.61.2`에 피처 여섯 개(`Win32_Foundation`·`Win32_Security`·`Win32_System_JobObjects`·`Win32_System_Threading`·`Win32_System_Services`·`Win32_System_Registry`)를 더해요(Task 1). GitHub Actions는 `actions/checkout@v6`·`actions/upload-artifact@v6`(둘 다 `using: node24`, 계획을 쓸 때 각 저장소의 `action.yml`로 확인했어요).

**Spec:** 설계 `docs/superpowers/specs/2026-12-03-inventory-stage1-server-design.md`의 11-1(PC 준비·설치·설치 화면·[연결 다시 하기]), 11-2(클라우드플레어), 11-3(시작 프로그램·`cloudflared` 업데이트), 11-5(전원·시계), 13장(윈도우 시험), 15장(코드 서명 안 함). 약속 `docs/superpowers/specs/2026-12-04-inventory-stage1-contracts.md`의 4-8(상태 칸). 3a의 이름과 자리가 사실이에요.

**먼저 있어야 하는 것:** 1A·1B 모두, 그리고 계획 3a(`2026-12-05-inventory-stage1-3a-ops-core.md`) 16단계 모두. 특히 3a의 `WinProbe`·`NoWin`·`FakeWin`(Task 2), `Launcher`·`StopSignal`·`LaunchOpts`·`LaunchTiming`(Task 10·11), `write_one_time_key`(Task 12), `stage_from_folder`·`restore` 명령(Task 6), `ops::tick`(Task 16), `examples/update_key.rs`의 `sign_cli`(Task 8).

**왜 둘로 나눴나:** 계획 3은 25단계라 한 파일(18단계 안쪽)에 안 들어가요. 리눅스에서 다 시험되는 운영 핵심(3a, 16단계)과 윈도우 머신이 있어야 끝까지 확인되는 것(3b, 9단계)으로 갈랐어요. 3a가 끝나면 리눅스에서 `launch`로 백업·업데이트·되돌리기까지 도는 서버가 되고, 3b가 끝나면 그 서버가 윈도우 서비스로 깔려요. 3b의 순수 함수 시험은 리눅스에서도 돌고, 윈도우만의 것은 `windows-latest`가 돌려요.

### 읽은 법(설계·약속과 다르거나 비어 있던 곳)

| 어디 | 고른 읽기 |
|---|---|
| `설치.cmd`가 하는 일(설계 11-1) | `설치.cmd`는 영문자만 든 몇 줄이고 exe의 `install --from-cmd`를 부르기만 해요(관리자 확인·메뉴·글은 모두 exe가 해요). 배치 파일의 한글은 코드 페이지에 따라 깨져서요. exe는 콘솔에 UTF-16으로 써서 한글이 안 깨져요 |
| [연결 다시 하기](설계 11-1) | `설치.cmd`를 다시 실행하면 서비스가 이미 있을 때 메뉴가 나와요: `1` 다시 설치(고치기·업데이트) · `2` 연결 다시 하기 · `3` 받은 백업으로 되살리기 · 엔터 그만. `2`는 `setup-key`와 같아요 |
| 사장님은 터미널을 못 써요 | 사장님이 하는 일은 모두 두 번 클릭·붙여넣기·exe가 묻는 한국어 물음이에요. 드라이브에서 받은 백업으로 되살리기는 `설치.cmd` 메뉴 `3`(폴더를 창에 끌어다 놓기), 연결 프로그램 지우기는 `지우기.cmd`가 물어보고 클라우드플레어 문서의 `cloudflared.exe service uninstall`을 exe가 대신 실행해요. 연결 프로그램 등록(클라우드플레어 화면의 `cloudflared.exe service install <토큰>`)도 `설치.cmd`가 "붙여 넣어요"라고 물어 exe가 실행해요(리뷰 14의 '사장님 터미널 없음'을 설치까지 넓힌 것) |
| 백신 예외(설계 11-1 [제안]) | 설치가 Defender에 `<P>`·`<D>`를 검사 예외로 넣어요. 윈도우에 이 일을 하는 기본 명령이 PowerShell `Add-MpPreference`뿐이라 PowerShell은 이 한 줄에만 써요. 실패해도(회사 정책·변조 방지) `(건너뜀)`이고 설치는 이어져요. V3·알약은 안내서에 글로만 |
| SYSTEM 예약 작업이 부르는 exe | `<P>`는 서비스 계정이 고칠 수 있어서(업데이트), SYSTEM 작업이 `<P>\goodphone-server.exe`를 부르면 서비스 계정이 SYSTEM 권한을 얻는 길이 돼요. 그래서 작업은 따로 둔 사본 `<P>\cfupdate\goodphone-server.exe`를 불러요. 그 폴더는 물려받은 권한을 끊고 SYSTEM·관리자 `F`, 사용자 `RX`만이에요. 설치(다시 설치 포함)가 사본을 새로 고쳐요 |
| '멈추면 5초·10초·30초 뒤, 그 뒤로 30초마다' | 서비스 실패 동작 `restart 5000 / 10000 / 30000`(윈도우는 마지막 동작을 계속 되풀이해요), 하루(86,400초) 멀쩡하면 처음으로, `failureflag` 켬. 시작은 '자동(지연된 시작)' |
| 데이터 폴더 권한(설계 11-1) | `icacls <D> /inheritance:r /grant:r *S-1-5-18:(OI)(CI)F *S-1-5-32-544:(OI)(CI)F "NT SERVICE\GoodphoneInventory:(OI)(CI)M"`(SID로 써서 한국어 윈도우에서도 돼요). 프로그램 폴더는 물려받은 권한(일반 사용자 읽기만)에 서비스 계정 `M`만 더해요(업데이트로 `versions`·`current`를 바꾸니까요) |
| 가상 계정이 안 될 때(설계 13장) | `install::DEFAULT_ACCOUNT = Account::Virtual`. 윈도우 끝에서 끝 시험이 가상 계정으로 안 돌면, 그 시험의 실패 글대로 이 상수 한 줄을 `LocalSystem`으로 바꾸고 기대값을 고쳐요. 손으로는 `install --account system` |
| '다 끝나면 한 번 재시작'(설계 11-1) | 설치 프로그램은 PC를 스스로 다시 켜지 않아요(설치 화면을 하는 중일 수 있어서). 끝 글과 안내서가 "설치 화면 ⑤까지 한 뒤 PC를 한 번 다시 시작"이라고 알려요 |
| 이미 더 새 판이 깔려 있는데 옛 zip으로 `설치.cmd` | 파일(시작 프로그램·판 폴더·`current`)은 안 바꾸고 설정(서비스·권한·전원·시계·연결 프로그램)만 다시 걸어요. DB가 더 새 표 버전이면 옛 판이 켜지지 않아서요 |
| `cloudflared` 업데이트 '한 달에 한 번 예약 작업'(설계 11-3) | 예약 작업은 **매일 05:20**(PC 시각) 시스템 권한으로 `cloudflared-update`를 부르고, 명령이 스스로 '마지막 성공에서 28일, 실패면 1일'을 봐요. 한 달 중 하루 PC가 꺼져 있어도 다음 날 따라잡아요. 바쁜 때(`ops::busy`)면 아무것도 안 해요 |
| `cloudflared-update`의 `probe` | 예약 작업은 서버와 다른 프로세스(시스템 권한)라 출퇴근 연결 정보가 없어요. 그래서 `<D>/cloudflared-probe-request.json`을 쓰면 도는 서버의 `tick`이 `probe`를 불러 `<D>/cloudflared-probe-result.json`에 답해요(3분 기다림). 답이 없으면(서버가 안 돎) 확인할 수 없으니 되돌려요 |
| 되돌리기 판단 | 새 판의 서비스가 60초 안에 '실행 중'이 되고 5초 뒤에도 그대로인지 → `probe`가 `reachable`이고 판 번호가 우리 것인지. 하나라도 아니면 멈춤 → 사본으로 바꿔 놓기 → 시작 |
| [연결 다시 하기] 열쇠가 든 주소 | 브라우저는 `explorer.exe <주소>`로 열어요(관리자 권한이 아닌 평소 브라우저로 열리게). `explorer.exe`는 잘 열어도 끝 코드 1을 줄 때가 있어서, 프로세스가 떠지면 성공이에요. 설치의 브라우저 열기는 실패해도 `(건너뜀)`이에요. 열쇠는 그 브라우저 프로세스의 명령 줄에 잠깐 보여서 같은 사용자의 다른 프로그램이 볼 수는 있어요. 한 번·10분이라 그대로 둬요. 열쇠는 콘솔·로그·파일에 글로 남기지 않아요(파일에는 SHA-256만) |
| 업데이트 서명 열쇠 만들기 | 사장님이 브라우저에서 `inventory/tools/keygen.html`(3a Task 8)로 해요: 개발자가 드라이브로 보낸 파일을 내려받아 두 번 클릭 → 긴 글(비밀 열쇠)은 GitHub 비밀값 `UPDATE_SIGNING_KEY`에 → 짧은 글(공개 열쇠)은 개발자에게 → 창 닫기. 개발자는 공개 열쇠를 `update_key.hex`로 커밋해요. 그래서 첫 zip보다 먼저 해야 해요(박힌 공개 열쇠가 0이면 서명한 꾸러미가 안 나와요). 개발자용 `keygen`은 시험·예비용이고 안내서가 아니라 `inventory/server/README.md`에 있어요 |
| 업데이트 파일을 드라이브에 올리기 | 개발자(관리 세션)가 구글 드라이브 커넥터로 Actions 꾸러미를 사장님 드라이브 [재고 서버 업데이트]에 올려요. 커넥터로 만든 파일은 사장님 계정 것이라 출퇴근 `invMine_`이 받아요. 사장님이 올리는 단계는 없어요 |
| 꾸러미 만들기와 비밀값이 없을 때 | `package` 작업은 매번 돌아요. `UPDATE_SIGNING_KEY`가 없으면 `pack`이 "UPDATE_SIGNING_KEY가 없어요"로 실패하고 아무 파일도 만들지 않아요(시험 작업은 그대로 초록). 서명 안 된 exe.gz·zip은 어디에도 올리지 않아요 |
| 끝에서 끝 시험의 가짜 출퇴근 | 피처 `e2e`에서만 `HttpDoor`가 환경 변수 `GP_E2E_DOOR`의 주소로 `https://script.google.com/`을 바꿔 보내요. 서명하는 꾸러미는 이 피처 없이 빌드해요(Task 8 시험이 확인). 서비스에는 레지스트리 `Services\GoodphoneInventory\Environment`로 그 값을 줘요(시험만) |
| 안내서 자리 | 설계 11-1대로 `inventory/docs/1단계-설치-안내.md`. 모양은 `attendance/README.md`처럼 '처음 설치 체크리스트(이 순서대로)' ☐ 목록 → 단계별 절 → 문제 해결 → 지우기. 개발자용 글은 `inventory/server/README.md`로 |
| `attendance/README.md`의 설치 화면 번호 | 설치 화면 차례가 바뀌어(3a 읽은 법) 그 README의 '재고 서버를 설치한 뒤에 한 번 볼 것'이 "⑤의 '밖에서 열어 보기'"라고 했던 줄을 이 계획을 쓸 때 "③의 **[밖에서 닿는지 확인]**"으로 고쳐 뒀어요(출퇴근 시험 `f9-inventory-door.test.js`의 README 시험이 그 줄을 붙잡지 않아요). Task 9가 그대로인지 봐요 |

## Global Constraints

- **공개 저장소예요.** 진짜 IMEI·일련번호·직원 이름·도메인·사장님 자료·클라우드플레어 토큰을 쓰지 않아요. 시험 값은 1A의 지어낸 세상(`박시험`(735190) 등)과 `https://inv.example.com`·`https://script.google.com/macros/s/TESTDEPLOY/exec`·연결 키 `"a"` 43자처럼 누가 봐도 가짜인 값만 써요. 안내서의 주소 보기는 `inv.example.com`이에요.
- GitHub 릴리스·태그를 만들지 않아요. push 하지 않아요. `upload` 가지를 만들지도, 작업 흐름에 적지도 않아요(`release.yml`이 그 가지에서 돌고, 굳폰 통합문의 PC 프로그램이 이 저장소의 최신 릴리스로 스스로 업데이트해요). `release.yml`은 손대지 않아요.
- **비밀**(관리자 비밀번호, 공유 키, 한 번 열쇠, 서명 열쇠, 클라우드플레어 토큰)은 로그·콘솔 출력·오류 글·상태 JSON·시험 출력·작업 흐름 로그에 남기지 않아요. 서명 열쇠는 작업 흐름의 `pack` 단계 환경 변수에만 있어요. 시험이 실패할 때도 본문 전체를 찍지 않아요.
- **`Cloudflared` 서비스의 `ImagePath`에는 터널 토큰이 들어 있어요**(`… tunnel run --token …`). 그 글을 로그·콘솔·오류 글·상태 파일에 넣지 않아요. 읽은 자리에서 exe 경로만 꺼내고, 실패는 입력을 담지 않는 고정 코드(`no_image_path`·`bad_image_path`)예요. `설치.cmd`에 붙여 넣는 설치 명령의 토큰도 같아요(타입은 `Debug`에 `<hidden>`만 찍어요).
- 도구: rustc 1.97.0, edition 2021. 모든 시험이 리눅스와 `windows-latest`에서 통과해야 해요(`tempfile`, `Path::join`, `127.0.0.1:0`, `EXE_SUFFIX`, `/tmp`·유닉스 권한·셸 스크립트·줄바꿈·경로 구분자 가정 없음). 윈도우에서만 뜻이 있는 시험은 `#[cfg(windows)]`이에요. **PC를 바꾸는 시험**(서비스 등록·레지스트리 쓰기·`Program Files`·예약 작업)은 `t55_e2e::windows_service_lifecycle` 하나뿐이고, 환경 변수 `GP_WINDOWS_E2E=1`일 때만 돌아요(없으면 "건너뜀"만 찍고 통과). 다른 시험은 관리자 권한이 없어도 돼요.
- 의존성: 새 크레이트 없음. `[target.'cfg(windows)'.dependencies] windows-sys`의 피처만 Task 1에서 더해요(피처는 `Cargo.lock`을 바꾸지 않아요). 윈도우 API는 `windows-sys`로만 부르고, exe가 부르는 셸 도구는 `icacls`·`powercfg`·`w32tm`·`reg`·`net`·`sc.exe`(설정 하나)·`schtasks`·`explorer`와 사장님 PC의 `cloudflared.exe`(`service install`·`service uninstall`·`update`·`--version`)만이에요(모두 윈도우나 클라우드플레어 설치에 들어 있어요). 인터넷에서 받는 도구는 쓰지 않아요. **PowerShell은 하나만 예외예요**: Defender 검사 예외 `powershell.exe -NoProfile -NonInteractive -Command "Add-MpPreference -ExclusionPath '<P>','<D>'"`(설계 11-1 '백신 예외'. 윈도우에 그 일을 하는 다른 기본 명령이 없어서요. 실패해도 설치는 이어져요). 작업 흐름(CI)의 `pwsh` 단계는 제품이 아니라서 이 규칙 밖이에요.
- 이름:

  | 것 | 값 |
  |---|---|
  | 서비스 | `GoodphoneInventory`(표시 이름 `굳폰 재고 서버`), 계정 `NT SERVICE\GoodphoneInventory` |
  | 프로그램 폴더 `<P>` | `%ProgramFiles%\GoodphoneInventory`(시작 프로그램 `goodphone-server.exe`, `versions\`, `current` 등 3a의 자리) |
  | 데이터 폴더 `<D>` | `%ProgramData%\GoodphoneInventory`(3a의 자리 모두) |
  | 서비스 명령 줄 | `"<P>\goodphone-server.exe" service --program-dir "<P>" --data-dir "<D>"` |
  | 예약 작업 | `\GoodphoneInventory\cloudflared-update`, 매일 05:20, SYSTEM, `"<P>\cfupdate\goodphone-server.exe" cloudflared-update --data-dir "<D>"` |
  | `<P>\cfupdate\` | 예약 작업만 쓰는 exe 사본. 물려받은 권한 없음, SYSTEM·관리자 `F`, 사용자(`*S-1-5-32-545`) `RX`. 서비스 계정은 못 고쳐요 |
  | 연결 프로그램 서비스 | `Cloudflared`(클라우드플레어가 만드는 이름) |
  | 이 계획이 더하는 `<D>` 자리 | `cloudflared-update.json`(`{v:1, last_at, result, from, to}`) · `cloudflared\cloudflared-<판>.exe`(업데이트 직전 사본 하나) · `cloudflared-probe-request.json`(`{v:1, at}`) · `cloudflared-probe-result.json`(`{v:1, at, request_at, reachable, ours, http}`) · `logs\cfupdate-YYYYMMDD.log` |

- exe 명령(3a에 더해): `service`·`install`·`uninstall`·`setup-key`·`cloudflared-update`·`version`. 윈도우에서만 뜻이 있는 명령(`service`·`install`·`uninstall`·`cloudflared-update`)은 다른 OS에서 "윈도우에서만 돼요"와 끝 코드 2예요. `restore`·`setup-key`의 `--data-dir`은 윈도우에서 빼면 `<D>`예요.
- 주석과 화면·콘솔 글은 쉬운 한국어 해요체, 식별자는 영어예요.
- **명령**: `cd inventory/server && cargo test --locked`(Task마다 전체가 통과), 윈도우 타입 확인 `cargo check --locked --target x86_64-pc-windows-gnu --all-targets`(오류 0), 피처 확인 `cargo check --locked --features e2e --all-targets`.
- 사장님이 하는 일에 터미널·`cargo`·PowerShell 창이 없어요. 사장님이 실행하는 것은 `keygen.html`·`설치.cmd`·`지우기.cmd`(두 번 클릭 또는 관리자 권한으로 실행)와 exe가 묻는 한국어 물음뿐이에요(Task 9 시험이 안내서에서 확인해요).
- **커밋**: Task마다 하나(시험과 구현을 같이). 제목은 한국어 + `feat(server):`·`test(server):`·`ci(server):`·`docs(server):`. 본문 끝에 실행하는 세션이 알려 주는 꼬리말을 붙여요. `git add`는 Task에 적은 경로만 해요.

## Review Focus

1. **진짜 윈도우에서 가상 계정 서비스로 등록 → 시작 → `hello` → 판 바꾸기 → 망가진 판에서 되돌리기(서버 번호 그대로, 가짜 출퇴근이 받아 줌) → 자식·시작 프로그램 강제 종료 뒤 다시 → `설치.cmd` 두 번 → 지우기(데이터 남음)가 돼요** → Task 7 `t55_e2e::windows_service_lifecycle`.
2. **시작 프로그램이 죽으면 자식 서버도 같이 끝나요**(윈도우 잡 오브젝트, 리눅스 표준 입력) → Task 2 `t50_service::launcher_death_kills_child`.
3. **데이터 폴더는 SYSTEM·관리자·서비스 계정만 열고, SYSTEM 예약 작업이 부르는 exe는 서비스 계정이 못 고치고, `설치.cmd`를 다시 해도 데이터는 그대로예요** → Task 3 `t51_install::data_dir_acl_plan`, `cfupdate_copy_locked_down`, `rerun_plan_keeps_data`.
4. **`cloudflared` 업데이트가 안 되면(서비스가 안 섬·밖에서 안 닿음·답 없음) 옛 파일로 되돌려요** → Task 6 `t54_cloudflared::failed_update_rolls_back`.
5. **서명 열쇠가 없으면 꾸러미를 만들지 않고, 비밀값은 서명 단계에만 있으며 그 단계는 `cargo`를 부르지 않아요** → Task 5 `t53_dist::pack_refuses_without_key`, Task 8 `t56_workflow::secret_only_in_sign_step`.

---

## File Structure

`inventory/server/`(3a 꾸러미에 더해요)

| 파일 | 맡은 일 하나 |
|---|---|
| `src/ops/win.rs`(고침) | 레지스트리 값·`cloudflared --version` 글을 읽는 순수 함수, `WinProbe::forget_cloudflared` |
| `src/ops/win_real.rs` | `#[cfg(windows)]` 진짜 윈도우 상태(`WinReal`), 레지스트리·서비스 상태 읽기 |
| `src/winsvc.rs` | `#[cfg(windows)]` 서비스 디스패처·제어, 잡 오브젝트, 서비스 만들기·바꾸기·멈추기·시작, 관리자 확인, 브라우저 열기 |
| `src/install/mod.rs` | 설치·지우기 계획(`Step`), 서비스 설정 값, 권한 인자, 기본 폴더, 메뉴 고르기 |
| `src/install/run.rs` | 계획 실행(윈도우), 콘솔 글 |
| `src/cfupdate/mod.rs` | `cloudflared-update`의 차례(`CfHost`), 상태 파일, `probe` 요청·답 파일 |
| `src/cfupdate/win.rs` | `#[cfg(windows)]` 진짜 `CfHost` |
| `dist/설치.cmd` · `dist/지우기.cmd` · `dist/.gitattributes` | zip에 들어가는 실행 파일(영문자만, CRLF) |
| `examples/update_key.rs`(고침) | `pack`(gzip·7MB·서명) |
| `examples/fake_cloudflared.rs` | 끝에서 끝 시험용 가짜 연결 프로그램(피처 `e2e`) |
| `tests/t49_win_probe.rs` … `tests/t57_guide.rs` | Task마다 시험 하나 |

그 밖: `.github/workflows/inventory-server.yml`(고침), `inventory/docs/1단계-설치-안내.md`(새로), `inventory/server/README.md`(고침).
고치는 1A·3a 파일: `src/lib.rs`, `src/main.rs`, `src/launcher.rs`, `src/ops/mod.rs`, `src/ops/runlog.rs`, `src/ops/tick.rs`, `src/door/http.rs`, `src/testkit.rs`, `src/update/mod.rs`, `Cargo.toml`.

| Task | 앞에 있어야 하는 Task | 시험 |
|---|---|---|
| 1 | 3a 전부 | `t49_win_probe` |
| 2 | 1 | `t50_service` |
| 3 | 2 | `t51_install` |
| 4 | 3 | `t52_admin_cmds` |
| 5 | 4 | `t53_dist` |
| 6 | 2 | `t54_cloudflared` |
| 7 | 5, 6 | `t55_e2e` |
| 8 | 7 | `t56_workflow` |
| 9 | 8 | `t57_guide` |

`src/main.rs`·`src/lib.rs`·`Cargo.toml`을 여러 Task가 고쳐서 한 번에 하나씩 해요.

---
### Task 1: 진짜 윈도우 상태 읽기(`WinReal`)

**Files:**
- Create: `inventory/server/src/ops/win_real.rs`
- Modify: `inventory/server/src/ops/win.rs`(순수 함수, `forget_cloudflared`), `inventory/server/src/ops/mod.rs`(`#[cfg(windows)] pub mod win_real;`), `inventory/server/src/main.rs`(윈도우의 `run`이 `WinReal`), `inventory/server/Cargo.toml`(`windows-sys` 피처)
- Test: `inventory/server/tests/t49_win_probe.rs`

**Interfaces:**
- Consumes: 3a Task 2 `WinProbe`·`NoWin`·`FakeWin`·`Parts.win`, 3a Task 7 `status::clean`.
- Produces:
  ```rust
  // src/ops/win.rs (모든 OS)
  pub const CLOUDFLARED_SERVICE: &str = "Cloudflared";
  pub const CLOUDFLARED_CACHE_MS: u64 = 3_600_000;
  pub fn build_text(current_build: Option<&str>, ubr: Option<u32>) -> Option<String>;   // ("26100", 2605) → "26100.2605"
  pub fn hour_or_none(v: Option<u32>) -> Option<u8>;                                     // 0..=23만
  pub fn sac_text(state: Option<u32>) -> &'static str;                                   // 0 off · 1 on · 2 eval · 그 밖 unknown
  pub fn cloudflared_version(stdout: &str) -> Option<String>;                            // "cloudflared version 2026.1.0 (built …)" → "2026.1.0"
  pub fn exe_from_image_path(image_path: Option<&str>) -> Result<PathBuf, &'static str>;   // Err: "no_image_path"·"bad_image_path"(입력 글을 담지 않아요)
  pub trait WinProbe { …(3a 그대로)…; fn forget_cloudflared(&self) {} }               // 기본은 아무것도 안 함
  // src/ops/win_real.rs (#[cfg(windows)])
  pub struct WinReal { /* Mutex<Option<(Instant, Option<String>)>>: cloudflared 판 캐시 */ }
  impl WinReal { pub fn new() -> Arc<WinReal> }
  impl WinProbe for WinReal { … }
  pub fn reg_string(subkey: &str, name: &str) -> Option<String>;     // HKLM, KEY_READ | KEY_WOW64_64KEY
  pub fn reg_dword(subkey: &str, name: &str) -> Option<u32>;
  pub fn reg_key_exists(subkey: &str) -> Option<bool>;                // 없음 Some(false), 못 읽음 None
  pub fn service_state(name: &str) -> Option<&'static str>;           // "running"·"stopped"·"missing", 못 물으면 None
  ```

정한 값:
- `Cargo.toml`: `windows-sys = { version = "0.61.2", features = ["Win32_Storage_FileSystem", "Win32_Foundation", "Win32_Security", "Win32_System_JobObjects", "Win32_System_Threading", "Win32_System_Services", "Win32_System_Registry"] }`(이 계획 전체가 쓰는 피처를 한 번에. 계획을 쓸 때 작은 시험 꾸러미로 `x86_64-pc-windows-gnu` 확인을 했어요).
- 읽는 곳(모두 `HKLM`):
  - `build()`: `SOFTWARE\Microsoft\Windows NT\CurrentVersion`의 `CurrentBuild`(글) + `UBR`(DWORD) → `build_text`. `CurrentBuild`가 숫자 글이 아니면 `None`, `UBR`이 없으면 `"26100"`처럼 빌드만.
  - `active_hours()`: `SOFTWARE\Microsoft\WindowsUpdate\UX\Settings`의 `ActiveHoursStart`·`ActiveHoursEnd` → `hour_or_none`.
  - `reboot_pending()`: `SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired`·`SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending` 가운데 하나라도 있으면 `Some(true)`, 둘 다 `Some(false)`면 `Some(false)`, 아니면 `None`.
  - `smart_app_control()`: `SYSTEM\CurrentControlSet\Control\CI\Policy`의 `VerifiedAndReputablePolicyState` → `sac_text`.
  - `cloudflared()`: `service_state("Cloudflared")` → `"missing"`이면 `(None, Some("missing"))` · 아니면 `SYSTEM\CurrentControlSet\Services\Cloudflared`의 `ImagePath` → `exe_from_image_path`(`Err`면 판 `None`, 로그 없음) → `<exe> --version`(표준 입출력 파이프, `CREATE_NO_WINDOW` = `0x0800_0000`, 10초 넘으면 죽임) → `cloudflared_version` → `clean`. 판은 1시간 캐시, 서비스 상태는 부를 때마다 새로. `forget_cloudflared()`는 캐시를 비워요.
- `cloudflared_version`: 첫 줄에서 `cloudflared version ` 뒤의 낱말이 `^\d{4}\.\d{1,2}\.\d{1,3}$`일 때만.
- `exe_from_image_path`: `None`이면 `Err("no_image_path")`. 앞뒤 빈칸을 빼고 `"`로 시작하면 다음 `"`까지, 아니면 `.exe`(대소문자 무시)로 끝나는 첫 자리까지. 비었거나 `.exe`가 없으면 `Err("bad_image_path")`. `ImagePath`의 나머지(토큰)는 어디에도 남지 않아요. `WinReal::cloudflared()`와 Task 6 `WinCfHost`가 이 함수만 써요.
- `sac_text`: `Some(0)` `"off"` · `Some(1)` `"on"` · `Some(2)` `"eval"` · 그 밖 `"unknown"`.
- `main.rs`의 `run`: `#[cfg(windows)]`면 `Parts.win = WinReal::new()`, 아니면 3a대로 `NoWin`.

- [ ] **Step 1: 시험 쓰기**(`tests/t49_win_probe.rs`)
  - `build_text_rules`: `("26100", Some(2605))` → `"26100.2605"` · `("26100", None)` → `"26100"` · `("abc", Some(1))` → `None` · `(None, Some(1))` → `None`.
  - `hours_and_sac`: `hour_or_none(Some(8)) == Some(8)` · `Some(24)` → `None` · `sac_text(Some(0..=2))` → `off`·`on`·`eval` · `Some(7)`·`None` → `unknown`.
  - `cloudflared_version_parse`: `"cloudflared version 2026.1.0 (built 2026-01-08-1200 UTC)\n"` → `Some("2026.1.0")` · `"cloudflared version 2026.1.0-rc1"` → `None` · `""`·`"hello"` → `None`.
  - `image_path_rules`: `"\"C:\\Program Files (x86)\\cloudflared\\cloudflared.exe\" tunnel run"` → `C:\Program Files (x86)\cloudflared\cloudflared.exe`(글로 견줘요) · `"C:\\cf\\cloudflared.exe tunnel run"` → `C:\cf\cloudflared.exe` · `None` → `Err("no_image_path")` · `""`·`"\"C:\\x"` → `Err("bad_image_path")`.
  - `image_path_errors_hide_token`: `"\"C:\\x tunnel run --token FAKE-TOKEN-0001"`·`"C:\\cf\\cloudflared tunnel run --token FAKE-TOKEN-0001"`·`"--token FAKE-TOKEN-0001"` → 모두 `Err`, 그 글과 `format!("{:?}", 결과)`에 `FAKE-TOKEN`이 없어요 · 맞는 경로 + `--token FAKE-TOKEN-0001` → `Ok`의 경로 글에 `FAKE-TOKEN`이 없어요.
  - `default_forget_is_noop`: `FakeWin`의 `forget_cloudflared()` 뒤에도 `set_cloudflared`로 넣은 값 그대로.
  - `#[cfg(windows)] real_probe_on_this_pc`: `WinReal::new()` → `build()`이 `^\d+(\.\d+)?$` · `reboot_pending()`이 `Some(_)` · `smart_app_control()`이 넷 가운데 하나 · `service_state("Cloudflared") == Some("missing")`이면 `cloudflared() == (None, Some("missing"))` · `service_state("NoSuchServiceGp")` → `Some("missing")`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t49_win_probe` → FAIL(`build_text` 없음).
- [ ] **Step 3: 구현** — 위대로. 레지스트리는 `RegOpenKeyExW`·`RegQueryValueExW`·`RegCloseKey`, 서비스는 `OpenSCManagerW(SC_MANAGER_CONNECT)`·`OpenServiceW(SERVICE_QUERY_STATUS)`·`QueryServiceStatus`(`ERROR_SERVICE_DOES_NOT_EXIST` = 1060이면 `missing`). 핸들은 작은 `Drop` 감싸개로 닫아요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/Cargo.toml inventory/server/src/ops inventory/server/src/main.rs inventory/server/tests/t49_win_probe.rs` → `feat(server): 윈도우 상태 읽기(빌드·사용 시간·재시작 대기·스마트 앱 컨트롤·cloudflared)`

---
### Task 2: 윈도우 서비스(`service`)와 잡 오브젝트

**Files:**
- Create: `inventory/server/src/winsvc.rs`
- Modify: `inventory/server/src/launcher.rs`(`SERVICE_NAME`, `ServiceArgs`, `service_command_line`, 윈도우에서 잡에 들기), `inventory/server/src/lib.rs`(`#[cfg(windows)] pub mod winsvc;`), `inventory/server/src/main.rs`(`service` 명령)
- Test: `inventory/server/tests/t50_service.rs`

**Interfaces:**
- Consumes: 3a Task 10 `Launcher`·`LaunchOpts`·`LaunchTiming`·`StopSignal`·`launch` 명령, 3a Task 2 `Log::files`.
- Produces:
  ```rust
  // src/launcher.rs (모든 OS)
  pub const SERVICE_NAME: &str = "GoodphoneInventory";
  #[derive(Clone, Debug, PartialEq)]
  pub struct ServiceArgs { pub program_dir: PathBuf, pub data_dir: PathBuf, pub listen: SocketAddr, pub setup_listen: SocketAddr }
  pub fn parse_service_args(args: &[String]) -> Result<ServiceArgs, String>;
  pub fn service_command_line(exe: &str, program_dir: &str, data_dir: &str) -> Result<String, String>;
  // src/winsvc.rs (#[cfg(windows)])
  pub fn join_kill_on_close_job() -> io::Result<()>;
  pub fn process_in_job(pid: u32) -> io::Result<bool>;
  pub fn run_as_service(name: &'static str, body: fn(StopSignal) -> Result<(), String>) -> Result<(), u32>;   // Err = 윈도우 오류 번호
  pub const STOP_WAIT_HINT_MS: u32 = 35_000;
  ```

정한 값:
- `parse_service_args`: `--program-dir`·`--data-dir`는 꼭(비면 `Err`), `--listen` 기본 `127.0.0.1:47180`, `--setup-listen` 기본 `127.0.0.1:47181`, 둘 다 `127.0.0.1`이 아니면 `Err`, 모르는 플래그 `Err`.
- `service_command_line`: 세 값 가운데 `"`가 들면 `Err`. 맞으면 `"<exe>" service --program-dir "<P>" --data-dir "<D>"`(경로는 늘 따옴표. 끝이 `\`인 경로는 받지 않아요, `\"`로 읽혀서요).
- `join_kill_on_close_job`: `CreateJobObjectW(null, null)` → `SetInformationJobObject(JobObjectExtendedLimitInformation, LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE)` → `AssignProcessToJobObject(job, GetCurrentProcess())` → 핸들은 닫지 않고 일부러 놓아 둬요(프로세스가 끝나면 윈도우가 닫고, 그때 잡 안의 자식이 모두 끝나요). 그 뒤에 띄운 자식은 저절로 같은 잡이에요(중첩 잡, 윈도우 8부터).
- `launch`(3a)와 `service` 둘 다 첫 자식을 띄우기 전에 `#[cfg(windows)] join_kill_on_close_job()`(실패하면 `job_failed` 로그만 남기고 계속).
- `run_as_service`: `StartServiceCtrlDispatcherW` → 서비스 본체: `RegisterServiceCtrlHandlerExW` → `SERVICE_START_PENDING` → 본체 스레드(`body(stop.clone())`) → `SERVICE_RUNNING`(받는 제어 `STOP | SHUTDOWN | PRESHUTDOWN`) → 제어가 `STOP`·`SHUTDOWN`·`PRESHUTDOWN`이면 `SERVICE_STOP_PENDING`(`dwWaitHint = STOP_WAIT_HINT_MS`, 5초마다 `dwCheckPoint` 올림) + `stop.stop()`, `INTERROGATE`는 `NO_ERROR` → 본체가 끝나면 `Ok`는 `SERVICE_STOPPED`/0, `Err`는 `ERROR_SERVICE_SPECIFIC_ERROR` + `dwServiceSpecificExitCode = 1`(그래야 `failureflag`로 다시 시작돼요). 디스패처 실패(손으로 실행해서 1063 등)는 `Err(번호)`.
- `service` 명령: `parse_service_args` → 윈도우: `run_as_service(SERVICE_NAME, body)`, 본체는 `Log::files(<D>/logs, "launcher")`로 `service_start`·`service_stop` 줄을 쓰고 `Launcher::new(LaunchOpts { setup_listen: Some(…), timing: LaunchTiming::default(), .. }).run(&stop)` · `Err(1063)`이면 표준 오류 `이 명령은 윈도우 서비스가 써요. 손으로 띄울 때는 launch를 써요.`, 끝 코드 2 · 리눅스: `윈도우에서만 돼요`, 끝 코드 2. 사용법 틀림도 2.

- [ ] **Step 1: 시험 쓰기**(`tests/t50_service.rs`. 3a `t42_launcher`의 도우미처럼 임시 `P`·`D`, `P/versions/0.1.0/`에 시험 exe, `current = 0.1.0`)
  - `service_args_rules`: 두 폴더만 → 기본 주소 둘 · `--data-dir` 없음 → `Err` · `--listen 0.0.0.0:47180` → `Err` · `--x 1` → `Err`.
  - `command_line_quoting`: `service_command_line(r"C:\Program Files\GoodphoneInventory\goodphone-server.exe", r"C:\Program Files\GoodphoneInventory", r"C:\ProgramData\GoodphoneInventory")` → `"C:\Program Files\GoodphoneInventory\goodphone-server.exe" service --program-dir "C:\Program Files\GoodphoneInventory" --data-dir "C:\ProgramData\GoodphoneInventory"` · 경로에 `"` → `Err` · `r"C:\P\"` → `Err`.
  - `service_outside_scm`(자식): `service --program-dir P --data-dir D` → 10초 안에 끝 코드 2, 표준 오류가 비어 있지 않아요.
  - `launcher_death_kills_child`(Review Focus 2, 자식, 두 OS): `launch --program-dir P --data-dir D --listen L`(표준 입력 파이프) → 20초 안에 `hello` 200 → `<D>/run.json`의 자식 `pid`를 적음 → 시작 프로그램을 `Child::kill()`(윈도우 `TerminateProcess`, 리눅스 `SIGKILL`) → 10초 안에 `L`이 연결을 거절해요. 윈도우에서는 그 전에(죽이기 전) `process_in_job(자식 pid) == Ok(true)`도 봐요(시험 프로세스 자신이 이미 잡 안이면 이 한 줄은 건너뛰어요. GitHub 러너가 잡을 쓸 수 있어서요).
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t50_service` → FAIL(`parse_service_args` 없음).
- [ ] **Step 3: 구현** — 위대로. 서비스 본체와 제어 처리기가 같이 쓰는 `StopSignal`·상태 핸들은 `OnceLock`에 둬요(`extern "system"` 콜백이라서요).
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS(윈도우는 CI의 `windows-latest`). 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/winsvc.rs inventory/server/src/launcher.rs inventory/server/src/lib.rs inventory/server/src/main.rs inventory/server/tests/t50_service.rs` → `feat(server): 윈도우 서비스 본체와 잡 오브젝트(시작 프로그램이 죽으면 자식도 끝)`

---
### Task 3: 설치 계획과 `install`

**Files:**
- Create: `inventory/server/src/install/mod.rs`, `inventory/server/src/install/run.rs`
- Modify: `inventory/server/src/winsvc.rs`(서비스 만들기·바꾸기·멈추기·시작, `is_elevated`, `open_browser`), `inventory/server/src/lib.rs`(`pub mod install;`), `inventory/server/src/main.rs`(`install` 명령)
- Test: `inventory/server/tests/t51_install.rs`

**Interfaces:**
- Consumes: Task 2 `SERVICE_NAME`·`service_command_line`, Task 1 `CLOUDFLARED_SERVICE`·`service_state`·`reg_string`·`exe_from_image_path`, 3a `launcher::{read_current, hello_version}`·`update::fetch::EXE_NAME`·`ids::version_triplet`.
- Produces:
  ```rust
  // src/install/mod.rs (모든 OS)
  pub const DIR_NAME: &str = "GoodphoneInventory";
  pub const DISPLAY_NAME: &str = "굳폰 재고 서버";
  pub const DESCRIPTION: &str = "굳폰 재고 서버(127.0.0.1:47180). 멈추면 저절로 다시 시작해요.";
  pub const CF_TASK: &str = r"\GoodphoneInventory\cloudflared-update";
  #[derive(Clone, Copy, Debug, PartialEq, Eq)] pub enum Account { Virtual, LocalSystem }
  pub const DEFAULT_ACCOUNT: Account = Account::Virtual;
  #[derive(Clone, PartialEq)]
  pub struct CfToken(String);                   // Debug는 손으로: "CfToken(<hidden>)"
  pub fn cf_token_from_paste(line: &str) -> Option<CfToken>;   // "cloudflared.exe service install <토큰>" 또는 토큰만
  #[derive(Clone, Debug)]
  pub struct InstallOpts { pub source_exe: PathBuf, pub version: String, pub program_dir: PathBuf, pub data_dir: PathBuf,
      pub account: Account, pub open_setup: bool, pub cf_token: Option<CfToken> }
  #[derive(Clone, Debug, Default, PartialEq)]
  pub struct Found { pub service: bool, pub service_running: bool, pub current: Option<String>, pub cloudflared_service: bool,
      pub cloudflared_exe: Option<PathBuf> /* 서비스의 ImagePath에서 */, pub cloudflared_installed: Option<PathBuf> /* 설치 파일이 둔 exe */ }
  #[derive(Clone, Debug, PartialEq)]
  pub struct ServiceSpec { pub name: String, pub display: String, pub description: String, pub command_line: String,
      pub account: Option<String> /* None = LocalSystem */, pub delayed_auto: bool, pub restart_ms: [u32; 3],
      pub reset_s: u32, pub failure_flag: bool, pub sid_unrestricted: bool, pub preshutdown_ms: u32 }
  #[derive(Clone, Debug, PartialEq)]
  pub enum Step {
      Say(String),
      StopService { name: String, wait_s: u32 },
      MkDir(PathBuf),
      CopyFile { from: PathBuf, to: PathBuf },          // 임시 이름 → 이름 바꾸기
      WriteCurrent(String),
      EnsureService(ServiceSpec),                       // 없으면 만들고 있으면 설정을 맞춰요
      FailureActions { name: String, restart_ms: [u32; 3], reset_s: u32 },
      Run { program: String, args: Vec<String>, must: bool },
      StartService { name: String, wait_s: u32 },
      WaitHello { listen: SocketAddr, wait_s: u32 },
      OpenBrowser(String),
      ClearUpdateState { program_dir: PathBuf, all: bool },   // staging\ 안을 비움, all이면 switch-request.json·launcher-state.json도
      CloudflaredInstall { exe: PathBuf, token: CfToken },     // <exe> service install <토큰>
      DeleteService(String),                            // Task 4
      RemoveDir(PathBuf),                               // Task 4
  }
  pub fn must(step: &Step) -> bool;                     // 실패하면 멈추는 단계인지
  pub fn default_dirs() -> Result<(PathBuf, PathBuf), String>;   // 윈도우: (%ProgramFiles%\…, %ProgramData%\…). 그 밖 Err
  pub fn service_spec(o: &InstallOpts) -> Result<ServiceSpec, String>;
  pub fn acl_args(data_dir: &Path, account: Account) -> Vec<String>;
  pub fn cfupdate_acl_args(cfupdate_dir: &Path) -> Vec<String>;
  pub fn defender_args(program_dir: &Path, data_dir: &Path) -> Option<Vec<String>>;   // 경로에 ' 가 있으면 None
  pub fn clear_update_state(program_dir: &Path, all: bool) -> io::Result<()>;          // 모든 OS(시험용으로도)
  pub fn plan(o: &InstallOpts, f: &Found) -> Result<Vec<Step>, String>;
  // src/install/run.rs
  pub fn found_now(program_dir: &Path) -> Found;                    // 윈도우만 뜻이 있어요(다른 OS는 Default)
  pub fn run_plan(steps: &[Step], out: &mut dyn Write) -> Result<(), String>;   // 윈도우만, 다른 OS는 Err
  // src/winsvc.rs
  pub fn is_elevated() -> bool;
  pub fn ensure_service(s: &ServiceSpec) -> Result<(), String>;
  pub fn set_failure_actions(name: &str, restart_ms: [u32; 3], reset_s: u32) -> Result<(), String>;
  pub fn stop_service(name: &str, wait: Duration) -> Result<(), String>;    // 없거나 이미 멈춤이면 Ok
  pub fn start_service(name: &str, wait: Duration) -> Result<(), String>;   // running이 되고 5초 뒤에도 running이어야 Ok
  pub fn open_browser(url: &str) -> Result<(), String>;                     // explorer.exe <url>, 떠지면 Ok(끝 코드는 안 봐요)
  ```

정한 값:
- `service_spec`: `name = SERVICE_NAME`, `display = DISPLAY_NAME`, `description = DESCRIPTION`, `command_line = service_command_line(<P>\goodphone-server.exe, <P>, <D>)`, `account = Some("NT SERVICE\GoodphoneInventory")`(가상) 또는 `None`(LocalSystem), `delayed_auto: true`, `restart_ms: [5000, 10000, 30000]`, `reset_s: 86400`, `failure_flag: true`, `sid_unrestricted: true`, `preshutdown_ms: 40000`.
- `acl_args(D, Virtual)` = `[D, "/inheritance:r", "/grant:r", "*S-1-5-18:(OI)(CI)F", "*S-1-5-32-544:(OI)(CI)F", "NT SERVICE\GoodphoneInventory:(OI)(CI)M"]`. `LocalSystem`이면 마지막이 빠져요.
- `cfupdate_acl_args(C)` = `[C, "/inheritance:r", "/grant:r", "*S-1-5-18:(OI)(CI)F", "*S-1-5-32-544:(OI)(CI)F", "*S-1-5-32-545:(OI)(CI)RX"]`.
- `defender_args(P, D)` = `["-NoProfile", "-NonInteractive", "-Command", "Add-MpPreference -ExclusionPath '<P>','<D>'"]`(Global Constraints의 하나뿐인 PowerShell).
- `cf_token_from_paste`: 앞뒤 빈칸을 빼고 빈칸으로 나눠, 낱말이 하나면 그것, 아니면 마지막 셋 앞이 `service`·`install`이고 그 앞이 `cloudflared` 또는 `cloudflared.exe`(대소문자 무시, 따옴표·경로가 붙어도 돼요)일 때 마지막 낱말이 토큰. 토큰은 `^[A-Za-z0-9_=+/-]{40,4096}$`. 아니면 `None`.
- `Found`의 연결 프로그램 칸: `cloudflared_exe` = `Cloudflared` 서비스의 `ImagePath` → `exe_from_image_path(…).ok()` · `cloudflared_installed` = `%ProgramFiles(x86)%\cloudflared\cloudflared.exe`, 없으면 `%ProgramFiles%\cloudflared\cloudflared.exe` 가운데 있는 것.
- `must`: `Run{must}`는 그 값 · `OpenBrowser`·`FailureActions`·`CloudflaredInstall`은 거짓(실패하면 `(건너뜀)`) · `Say`를 뺀 나머지는 참.
- `clear_update_state(P, all)`: `P\staging\` 안을 모두 지워요(폴더는 남겨요). `all`이면 `P\switch-request.json`·`P\launcher-state.json`도 지워요(손으로 깐 판을 남은 바꾸기·되돌리기 상태가 덮지 않게). 없으면 그냥 넘어가요.
- `plan` 차례(같은 입력이면 늘 같은 계획):
  1. `o.version`이 `숫자.숫자.숫자`가 아니면 `Err`. `f.current`가 더 높은 판이면 `upgrade = false`(파일을 안 바꿈, `Say("이미 더 새 판(<cur>)이 깔려 있어서 파일은 그대로 두고 설정만 다시 걸어요")`), 아니면 `upgrade = true`.
  2. `f.service_running`이면 `StopService { name, wait_s: 60 }`(시작 프로그램 exe가 잠겨 있지 않게). 그다음 늘 `ClearUpdateState { P, all: upgrade }`.
  3. `upgrade`면: `MkDir(P)` → `MkDir(P\versions\<v>)` → `CopyFile(source → P\versions\<v>\goodphone-server<EXE_SUFFIX>)` → `CopyFile(source → P\goodphone-server<EXE_SUFFIX>)`(같은 파일이면 이 줄을 빼요) → `WriteCurrent(v)`.
  4. `MkDir(D)` → `EnsureService(service_spec)` → `Run icacls acl_args(D)`(must) → 가상이면 `Run icacls [P, "/grant", "NT SERVICE\GoodphoneInventory:(OI)(CI)M"]`(must). 권한은 서비스를 만든 뒤에 걸어요(가상 계정 이름이 그때부터 풀려서요).
  5. 예약 작업의 사본(`upgrade`와 상관없이 늘): `MkDir(P\cfupdate)` → `Run icacls cfupdate_acl_args(P\cfupdate)`(must) → `CopyFile(source → P\cfupdate\goodphone-server<EXE_SUFFIX>)`. 권한을 먼저 걸어서 새 파일이 그 권한을 물려받아요.
  6. 백신 예외: `defender_args`가 `Some`이면 `Run powershell.exe …`(must 아님), `None`이면 `Say("백신 예외를 넣지 못했어요(폴더 이름에 ' 가 있어요)")`.
  7. 전원(must 아님): `powercfg /change standby-timeout-ac 0` · `/change hibernate-timeout-ac 0` · `/change disk-timeout-ac 0` · `/setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0` · `/setactive SCHEME_CURRENT`.
  8. 시계(must 아님): `sc.exe config w32time start= auto` · `reg add HKLM\SYSTEM\CurrentControlSet\Services\W32Time\Config /v MaxPosPhaseCorrection /t REG_DWORD /d 0xFFFFFFFF /f` · 같은 꼴 `MaxNegPhaseCorrection` · `net start w32time` · `w32tm /config /update` · `w32tm /resync /force`.
  9. 연결 프로그램: `f.cloudflared_service`면 `FailureActions { "Cloudflared", [5000, 10000, 30000], 86400 }` → `Run schtasks [/Create, /TN, CF_TASK, /TR, "\"<P>\cfupdate\goodphone-server.exe\" cloudflared-update --data-dir \"<D>\"", /SC, DAILY, /ST, 05:20, /RU, SYSTEM, /RL, HIGHEST, /F]`(must) · 서비스는 없고 `o.cf_token`과 `f.cloudflared_installed`가 있으면 `CloudflaredInstall { exe, token }` → 같은 `FailureActions`·`/Create` · `o.cf_token`은 있는데 설치 파일이 없으면 `Say("클라우드플레어 설치 파일(cloudflared)을 먼저 깔아요. 안내서 3단계")` + 아래 `/Delete` · 둘 다 없으면 `Run schtasks [/Delete, /TN, CF_TASK, /F]`(must 아님) + `Say("연결 프로그램(cloudflared)이 아직 없어요. 안내서 3단계를 한 뒤 설치.cmd를 다시 실행해요")`.
  10. `StartService { name, wait_s: 60 }` → `WaitHello { 127.0.0.1:47180, wait_s: 60 }` → `o.open_setup`이면 `OpenBrowser("http://127.0.0.1:47181/")` → `Say("다 됐어요. 설치 화면을 ⑤까지 한 뒤 PC를 한 번 다시 시작해 주세요.")`.
- 데이터 폴더 `D` 안은 어떤 단계도 지우거나 덮지 않아요(`MkDir`·권한만).
- `run_plan`: 단계마다 콘솔에 한 줄(`[3/30] 서비스 등록 …`). `must` 실패는 거기서 멈추고 `Err(<단계 글>: <윈도우 오류 번호 또는 끝 코드>)`, `must`가 아니면 `(건너뜀)`만 쓰고 계속. `Run`의 표준 출력은 버리고, 실패할 때만 표준 오류의 첫 줄을 붙여요. `CloudflaredInstall`은 단계 글이 `연결 프로그램 서비스 등록`뿐이고, 표준 출력·오류를 모두 버리고 실패해도 끝 코드만 써요(토큰이 섞일 수 있어서요). `OpenBrowser`는 `open_browser`가 `Err`일 때만(프로세스를 못 띄움) `(건너뜀)`이에요.
- `found_now`: `service_state(SERVICE_NAME)`(running·stopped·missing), `read_current(P).ok()`, `service_state("Cloudflared") != missing`, 위의 `cloudflared_exe`·`cloudflared_installed`.
- `install` 명령: `install [--program-dir <P>] [--data-dir <D>] [--account virtual|system] [--no-open] [--from-cmd]` → 윈도우가 아니면 `윈도우에서만 돼요`, 2 · `is_elevated()`가 아니면 `관리자 권한으로 실행해 주세요(설치.cmd를 오른쪽 클릭 → 관리자 권한으로 실행)`, 2 · `source_exe = current_exe()`, `version = server_version()`, `cf_token: None` → `plan` → `run_plan` → 성공 0, 실패 1. `--from-cmd`(메뉴와 토큰 물음)는 Task 5예요.

- [ ] **Step 1: 시험 쓰기**(`tests/t51_install.rs`. 모두 순수 함수, 경로는 `PathBuf::from(r"C:\Program Files\GoodphoneInventory")`처럼 글로)
  - `fresh_plan_order`: `Found::default()`, `0.1.0` → 단계 종류 차례가 `ClearUpdateState{all:true}, MkDir, MkDir, CopyFile, CopyFile, WriteCurrent, MkDir, EnsureService, Run(icacls D), Run(icacls P), MkDir(cfupdate), Run(icacls cfupdate), CopyFile(cfupdate), Run(powershell), Run×5(powercfg), Run×6(시계), Run(schtasks /Delete), Say, StartService, WaitHello, OpenBrowser, Say` · `StopService`가 없어요.
  - `cfupdate_copy_locked_down`(Review Focus 3): `MkDir(P\cfupdate)` → `Run icacls`(인자 = `cfupdate_acl_args`, 정확히 여섯 글, `NT SERVICE`가 없음) → `CopyFile(… → P\cfupdate\goodphone-server<EXE_SUFFIX>)`가 이 차례로 붙어 있어요 · `cloudflared_service: true`의 `/Create` 줄 `/TR` 값이 `"<P>\cfupdate\goodphone-server.exe" cloudflared-update --data-dir "<D>"` · `current 0.1.2` + zip `0.1.1`(파일을 안 바꾸는 계획)에도 세 단계가 있어요.
  - `install_clears_update_state`: `Found { service: true, service_running: true, current: Some("0.1.0"), .. }` + zip `0.1.1` → 둘째 단계가 `ClearUpdateState { P, all: true }` · `current 0.1.2` + zip `0.1.1` → `all: false` · `clear_update_state`를 임시 폴더에: `staging/0.1.1/x`·`staging/0.1.1.exe.gz`·`switch-request.json`·`launcher-state.json` → `all: true`면 셋이 없고 `staging/`은 빈 폴더 · `all: false`면 `staging/` 안만 비고 두 파일은 그대로.
  - `defender_and_browser_not_fatal`: 계획의 `Run { program: "powershell.exe", args: defender_args(P, D), must: false }`, 인자 끝이 `Add-MpPreference -ExclusionPath 'C:\Program Files\GoodphoneInventory','C:\ProgramData\GoodphoneInventory'` · `D`가 `C:\Program'Data\x`면 PowerShell 줄이 없고 `Say` · 계획 안의 `Run`이 아닌 PowerShell 부르기는 없고, `powershell`이 든 `Run`은 하나뿐 · `must(&OpenBrowser(..)) == false`, `must(&FailureActions{..}) == false`, `must(&EnsureService(..)) == true`.
  - `cloudflared_install_from_paste`: 가짜 토큰 `T = "FAKE-TUNNEL-TOKEN-" + "a"×40` · `cf_token_from_paste("cloudflared.exe service install " + T)`·`"\"C:\\Program Files (x86)\\cloudflared\\cloudflared.exe\" service install " + T`·`T` → `Some` · `"service install"`·`T + " extra"`·`"cloudflared.exe service uninstall " + T`·40자보다 짧은 글 → `None` · `format!("{:?}", 토큰)`이 `CfToken(<hidden>)` · `Found { cloudflared_installed: Some(<경로>), .. }` + `cf_token: Some(T)` → `CloudflaredInstall`, `FailureActions("Cloudflared")`, `/Create`가 이 차례 · 설치 파일이 없으면 `CloudflaredInstall`이 없고 `Say`에 `설치 파일` · `format!("{:?}", 계획)`에 `FAKE-TUNNEL-TOKEN`이 없어요.
  - `service_spec_values`: 위 값 그대로 · `Account::LocalSystem` → `account == None`이고 계획에 `icacls P` 줄이 없어요.
  - `data_dir_acl_plan`(Review Focus 3): `acl_args(D, Virtual)`이 위 여섯 글 · 계획에서 `icacls D`가 `EnsureService` 뒤 · `D`나 그 아래를 `CopyFile.to`·`RemoveDir`·`WriteCurrent`로 건드리는 단계가 없어요 · 인자에 `BUILTIN\Users`·`Everyone`·`*S-1-5-32-545`가 없어요.
  - `rerun_plan_keeps_data`(Review Focus 3): `Found { service: true, service_running: true, current: Some("0.1.0"), .. }`, `0.1.0` → 첫 단계가 `StopService`, 그다음 `ClearUpdateState`와 파일 단계, `D`는 `MkDir`·`icacls`와 백신 예외 인자에만 나와요, 마지막 쪽 `StartService` · 같은 입력으로 두 번 부르면 같은 계획.
  - `new_zip_upgrades_old_zip_keeps`: `current 0.1.0` + zip `0.1.1` → `CopyFile(… versions\0.1.1\…)`·`WriteCurrent("0.1.1")` · `current 0.1.2` + zip `0.1.1` → `CopyFile`·`WriteCurrent` 없음, `Say`에 `0.1.2` · 판 `"1.2"` → `Err`.
  - `cloudflared_task_only_when_present`: `cloudflared_service: true` → `FailureActions("Cloudflared")`와 `/Create` 줄(인자에 `CF_TASK`·`05:20`·`SYSTEM`·`cloudflared-update --data-dir`) · `false` → `/Delete`(must 아님).
  - `install_refuses_off_windows`(`#[cfg(not(windows))]`, 자식): `install` → 끝 코드 2, 표준 오류에 `윈도우에서만`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t51_install` → FAIL(`install` 모듈 없음).
- [ ] **Step 3: 구현** — 위대로. `open_browser`는 `Command::new("explorer.exe").arg(url).spawn()`이 되면 `Ok`(기다리지 않아요). `ensure_service`는 `OpenServiceW` → 없으면 `CreateServiceW(SERVICE_WIN32_OWN_PROCESS, SERVICE_AUTO_START, SERVICE_ERROR_NORMAL, command_line, account, 암호 null)`, 있으면 `ChangeServiceConfigW`로 같은 값 → `ChangeServiceConfig2W`로 `SERVICE_CONFIG_DESCRIPTION`·`DELAYED_AUTO_START_INFO`·`FAILURE_ACTIONS`(`SC_ACTION_RESTART` 셋, `dwResetPeriod`)·`FAILURE_ACTIONS_FLAG`·`SERVICE_SID_INFO`(`SERVICE_SID_TYPE_UNRESTRICTED`)·`PRESHUTDOWN_INFO`. `is_elevated`는 `OpenProcessToken` + `GetTokenInformation(TokenElevation)`.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/install inventory/server/src/winsvc.rs inventory/server/src/lib.rs inventory/server/src/main.rs inventory/server/tests/t51_install.rs` → `feat(server): 설치 계획과 install(서비스·가상 계정·권한·백신 예외·전원·시계·연결 프로그램과 잠근 예약 작업 사본)`

---
### Task 4: `uninstall` · `setup-key` · `restore` 다시 켜기 · `version`

**Files:**
- Modify: `inventory/server/src/install/mod.rs`(`uninstall_plan`, `setup_url`), `inventory/server/src/install/run.rs`(`DeleteService`·`RemoveDir` 실행, `restore_and_restart`), `inventory/server/src/winsvc.rs`(`delete_service`, 다시 부팅 때 지우기), `inventory/server/src/main.rs`(네 명령)
- Test: `inventory/server/tests/t52_admin_cmds.rs`

**Interfaces:**
- Consumes: Task 3 `Step`·`Found`·`default_dirs`·`run_plan`·`found_now`·`CF_TASK`, Task 2 `SERVICE_NAME`, 3a Task 12 `write_one_time_key`, 3a Task 6 `stage_from_folder`·`restore` 명령, 3a Task 10 `hello_version`.
- Produces:
  ```rust
  // src/install/mod.rs
  pub const SETUP_BASE: &str = "http://127.0.0.1:47181/";
  pub fn setup_url(key: Option<&str>) -> String;              // SETUP_BASE 또는 SETUP_BASE + "?k=" + key
  pub fn uninstall_plan(program_dir: &Path, data_dir: &Path, delete_data: bool, remove_cloudflared: bool, f: &Found) -> Vec<Step>;
  // src/winsvc.rs
  pub fn delete_service(name: &str) -> Result<(), String>;      // 없으면 Ok
  pub fn delete_on_reboot(path: &Path) -> Result<(), String>;  // MoveFileExW(path, null, MOVEFILE_DELAY_UNTIL_REBOOT)
  // src/install/run.rs
  pub fn restore_and_restart(folder: &Path, data_dir: &Path, out: &mut dyn Write) -> Result<(), String>;   // restore 명령과 메뉴 3의 몸
  ```

정한 값:
- `version` 명령(모든 OS): 표준 출력에 `server_version()`과 줄바꿈 하나, 끝 코드 0. 작업 흐름이 판을 읽는 데 써요(Task 8).
- `uninstall [--program-dir] [--data-dir] [--delete-data] [--remove-cloudflared] [--from-cmd]`(윈도우, 관리자): `uninstall_plan` 차례 = `f.service`면 `StopService { 60 }` → `DeleteService(SERVICE_NAME)` → `Run schtasks [/Delete, /TN, CF_TASK, /F]`(must 아님) → `remove_cloudflared`이고 `f.cloudflared_exe`가 있으면 `Run { program: <그 exe>, args: ["service", "uninstall"], must: false }`(클라우드플레어 문서의 지우는 명령. 서비스만 지우고 프로그램 파일은 남아요), `remove_cloudflared`인데 exe를 못 찾으면 `Say("연결 프로그램을 찾지 못했어요. 이미 지워졌을 수 있어요")` → `RemoveDir(P)` → `delete_data`면 `RemoveDir(D)` → `Say(…)`. `--delete-data`가 없으면 `Say("데이터 폴더(<D>)는 남겨 뒀어요. 다른 PC로 옮겼고 백업이 드라이브에 있으면 손으로 지워도 돼요.")`. 연결 프로그램을 지울지는 `지우기.cmd`(`--from-cmd`)가 물어요(Task 5).
- `RemoveDir` 실행: 안의 파일을 지우다가 지금 도는 exe(`current_exe()`)처럼 지울 수 없는 파일은 `delete_on_reboot`으로 넘기고, 폴더도 비지 않으면 `delete_on_reboot`이에요(콘솔에 `다시 시작하면 마저 지워져요`).
- `setup-key [--data-dir]`(모든 OS): `write_one_time_key(cfg, 지금)` → 윈도우면 `open_browser(&setup_url(Some(&key)))` → 콘솔 `설치 화면을 열었어요. 10분 안에, 한 번만 열려요.` · 브라우저 프로세스를 못 띄우면(`Err`) `브라우저를 못 열었어요. 설치.cmd를 다시 실행해 2를 골라요.`, 끝 코드 1 · 다른 OS는 파일만 쓰고 `열쇠를 만들었어요(10분). 이 OS에서는 브라우저를 열지 않아요.`, 0. **열쇠 글은 어느 경우에도 콘솔·로그에 쓰지 않아요.**
- `restore <폴더> [--data-dir]`(3a에 더함, 몸은 `restore_and_restart`): 3a `stage_from_folder`로 맞춘 뒤(실패면 `되살릴 백업을 찾지 못했어요(<코드>)`, 1), 윈도우이고 서비스가 있으면 `stop_service(60초)` → `start_service(60초)` → `hello_version(127.0.0.1:47180, 60초)` → `되살렸어요. 설치 화면에서 확인해요. 다른 PC의 백업이면 ②에서 [이 PC를 재고 서버로]를 눌러요.` · 서비스가 없으면 `맞춰 뒀어요. 설치.cmd로 설치하면(또는 서비스를 다시 시작하면) 바뀌어요.` · 관리자 확인: 윈도우에서 `--data-dir`을 빼서 `<D>`를 쓰는 `restore`·`setup-key`는 관리자가 아니면 아무것도 하지 않고 `관리자 권한으로 실행해 주세요`, 2(데이터 폴더가 관리자·서비스만 열려서요). `--data-dir`을 준 것(시험)은 확인하지 않아요.

- [ ] **Step 1: 시험 쓰기**(`tests/t52_admin_cmds.rs`)
  - `version_command`(자식): `version` → 표준 출력이 정확히 `server_version() + "\n"`(윈도우는 `\r\n`도 받아요), 끝 코드 0.
  - `setup_url_rules`: `setup_url(None) == "http://127.0.0.1:47181/"` · `setup_url(Some("k1")) == "http://127.0.0.1:47181/?k=k1"`.
  - `uninstall_plan_keeps_data`: `Found { service: true, service_running: true, .. }` → `StopService, DeleteService, Run(schtasks /Delete), RemoveDir(P), Say` · 어느 단계에도 `D`가 없어요 · `delete_data: true` → 끝에서 둘째가 `RemoveDir(D)` · 서비스가 없으면 `StopService`·`DeleteService`가 없어요.
  - `uninstall_can_remove_cloudflared`: `Found { cloudflared_exe: Some(r"C:\Program Files (x86)\cloudflared\cloudflared.exe"), .. }` + `remove_cloudflared: true` → `/Delete` 뒤에 `Run { program: 그 경로, args: ["service", "uninstall"], must: false }` · `false`면 그 줄이 없어요 · exe가 없으면 `Say`에 `찾지 못했어요`.
  - `setup_key_never_printed`(자식, 리눅스는 `#[cfg(not(windows))]`): `setup-key --data-dir <D>` → 끝 코드 0 · `<D>/setup-key.json`의 `hash`가 64자 16진수, `expires_at`이 지금 + 10분 근처 · 표준 출력·오류에 `[A-Za-z0-9_-]{43}` 꼴이 없어요.
  - `restore_without_service`(`#[cfg(windows)]`, 자식): 시험 안에서 설치 끝 `TestServer` + `run_full`로 만든 `<D>/backup/local/`을 임시 폴더로 복사 → `restore <그 폴더> --data-dir <새 임시 D>` → 끝 코드 0, 표준 출력에 `맞춰 뒀어요`(시험 머신에 `GoodphoneInventory` 서비스가 없을 때. 있으면 이 시험은 건너뛰어요).
  - `uninstall_refuses_off_windows`(`#[cfg(not(windows))]`, 자식): 끝 코드 2.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t52_admin_cmds` → FAIL(`version` 명령 없음 → 끝 코드 2).
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/install inventory/server/src/winsvc.rs inventory/server/src/main.rs inventory/server/tests/t52_admin_cmds.rs` → `feat(server): uninstall·setup-key(연결 다시 하기)·restore 뒤 서비스 다시 켜기·version`

---
### Task 5: `설치.cmd`·`지우기.cmd`와 꾸러미 만들기(`pack`)

**Files:**
- Create: `inventory/server/dist/설치.cmd`, `inventory/server/dist/지우기.cmd`, `inventory/server/dist/.gitattributes`
- Modify: `inventory/server/src/install/mod.rs`(`MenuChoice`, `menu_choice`, `yes_choice`, `folder_from_input`), `inventory/server/src/install/run.rs`(메뉴와 물음), `inventory/server/src/main.rs`(`install --from-cmd`, `uninstall --from-cmd`), `inventory/server/src/update/mod.rs`(`pack_cli`, `PACK_GZ_MAX`), `inventory/server/examples/update_key.rs`(`pack`)
- Test: `inventory/server/tests/t53_dist.rs`

**Interfaces:**
- Consumes: Task 3 `install` 명령·`found_now`·`plan`·`cf_token_from_paste`, Task 4 `setup-key`·`uninstall_plan`·`restore_and_restart`, 3a Task 8 `sign_cli`·`verify_with`·`embedded_key`, 3a Task 3 `backup::{gzip, gunzip}`, `server_version`.
- Produces:
  ```rust
  // src/install/mod.rs
  #[derive(Clone, Copy, Debug, PartialEq, Eq)] pub enum MenuChoice { Reinstall, Rekey, Restore, Quit }
  pub fn menu_choice(line: &str) -> MenuChoice;               // "1" Reinstall, "2" Rekey, "3" Restore, 그 밖 Quit(앞뒤 빈칸 무시)
  pub fn yes_choice(line: &str) -> bool;                      // "y"·"Y"·"예"·"네"만 참
  pub fn folder_from_input(line: &str) -> Option<PathBuf>;    // 앞뒤 빈칸과 감싼 따옴표 한 쌍을 빼요. 비면 None
  // src/update/mod.rs
  pub const PACK_GZ_MAX: usize = 7_340_032;                   // 7MB
  pub struct PackOut { pub exe_gz: PathBuf, pub manifest: PathBuf }
  pub fn pack_cli(exe: &Path, version: &str, out_dir: &Path, key_hex: Option<&str>, public: &[u8; 32]) -> Result<PackOut, String>;
  ```

정한 값:
- `dist/설치.cmd`(영문자만, CRLF, 이 줄 그대로):
  ```bat
  @echo off
  setlocal
  cd /d "%~dp0"
  "%~dp0goodphone-server.exe" install --from-cmd
  set GP_CODE=%ERRORLEVEL%
  pause
  exit /b %GP_CODE%
  ```
- `dist/지우기.cmd`: 같은 꼴에 넷째 줄만 `"%~dp0goodphone-server.exe" uninstall --from-cmd`.
- `dist/.gitattributes`: `*.cmd -text`(어느 OS에서 꺼내도 CRLF 그대로).
- `install --from-cmd`: 관리자 확인(Task 3) 뒤 `found_now().service`가 거짓이면 바로 설치로. 참이면 콘솔에
  ```
  이미 설치돼 있어요(지금 판 <cur 또는 '모름'>, 이 zip <v>).
    1  다시 설치(고치기·업데이트. 데이터는 그대로예요)
    2  연결 다시 하기(설치 화면을 10분 동안 비밀번호 없이 열어요)
    3  받은 백업으로 되살리기(출퇴근에 닿지 않을 때)
    엔터  그만
  고를 번호:
  ```
  표준 입력 한 줄 → `menu_choice` → `Reinstall`이면 설치로, `Rekey`면 `setup-key`와 같은 일, `Restore`면 `드라이브 [재고 백업]을 내려받아 압축을 푼 폴더를 이 창에 끌어다 놓고 엔터를 눌러요:` → `folder_from_input` → `restore_and_restart(그 폴더, <D>)`(이 zip의 exe가 해요) · 빈 줄이면 그만, `Quit`이면 0.
  설치로 갈 때 `Cloudflared` 서비스가 없으면 먼저 `클라우드플레어 터널 화면에서 복사한 설치 명령(cloudflared.exe service install …)을 붙여 넣고 엔터를 눌러요. 아직이면 그냥 엔터:` → `cf_token_from_paste` → `InstallOpts.cf_token`(빈 줄이면 `None`, 모양이 틀리면 `모양이 달라요. 클라우드플레어 화면의 명령을 통째로 복사해요` 뒤 한 번 더 물어요). 붙여 넣은 글은 콘솔에 다시 찍지 않아요.
- `uninstall --from-cmd`(`지우기.cmd`): 관리자 확인 → `연결 프로그램(cloudflared)도 지울까요? 이 PC를 더는 재고 서버로 쓰지 않을 때(다른 PC로 옮겼을 때)만 지워요. 지우려면 y, 아니면 엔터:` → `yes_choice` → `uninstall_plan(…, delete_data: false, remove_cloudflared, …)` → `run_plan`.
- `pack_cli` 차례: `out_dir`이 없으면 `create_dir_all`(만들었는지 기억해요) → `version == server_version()`이 아니면 `Err("판이 달라요")` → exe를 읽어 `gzip` → `PACK_GZ_MAX`보다 크면 `Err("exe.gz가 7MB를 넘어요(<n>바이트)")` → `out_dir/goodphone-server-<v>.exe.gz`를 쓰고 `sign_cli(그 파일, v, out_dir/goodphone-server-<v>.json, key_hex, public)`(0 공개 열쇠·짝 틀림·열쇠 없음은 3a Task 8의 `Err`) → 실패면 **방금 쓴 exe.gz를 지우고**, 이 부르기가 `out_dir`을 만들었으면 그 폴더도 지운 뒤 그 `Err` 그대로. 어느 경우에도 `out_dir`에 반쯤 만든 파일이 남지 않아요.
- `examples/update_key.rs pack <exe> <판> <out_dir>`: `pack_cli(…, std::env::var("UPDATE_SIGNING_KEY").ok().as_deref(), &embedded_key())` → 성공이면 두 파일 이름을 찍고 0, 실패면 표준 오류에 그 글, 1.

- [ ] **Step 1: 시험 쓰기**(`tests/t53_dist.rs`. 시험 열쇠는 3a `testkit::update_keys()`)
  - `cmd_files_ascii_crlf`: `concat!(env!("CARGO_MANIFEST_DIR"), "/dist/설치.cmd")`와 `지우기.cmd`의 바이트가 모두 `< 0x80` · 모든 `\n` 앞이 `\r` · `설치.cmd`에 `goodphone-server.exe" install --from-cmd`, `지우기.cmd`에 `goodphone-server.exe" uninstall --from-cmd` · 두 파일에 `powershell`·`curl`·`bitsadmin`·`http`가 없어요(대소문자 무시) · `dist/.gitattributes`에 `*.cmd -text`.
  - `menu_choice_rules`: `"1\r\n"` → `Reinstall` · `" 2 "` → `Rekey` · `"3"` → `Restore` · `""`·`"4"`·`"지우기"` → `Quit` · `yes_choice`: `"y"`·`"Y\r\n"`·`"예"`·`"네"` → 참, `""`·`"n"`·`"yes please"` → 거짓 · `folder_from_input`: `"\"C:\\Users\\x\\Downloads\\재고 백업\"\r\n"` → `C:\Users\x\Downloads\재고 백업` · `"  D:\\b  "` → `D:\b` · `""`·`"\"\""` → `None`.
  - `pack_refuses_without_key`(Review Focus 5): 임시 폴더의 1,000바이트 파일 → `pack_cli(…, server_version(), out, None, &pk)` → `Err`에 `UPDATE_SIGNING_KEY`, `out`이 비었어요 · 다른 짝의 공개 열쇠 → `Err`, `out`이 비었어요 · 공개 열쇠가 0 → `Err`에 `아직 0`, `out`이 비었어요 · 없는 `out2`(임시 폴더 아래 새 이름)로 열쇠 없이 → `Err`이고 `out2`가 없어요(만든 폴더도 지워요).
  - `pack_makes_out_dir`: 없는 `out3` + 맞는 짝 → `Ok`, `out3`에 두 파일.
  - `pack_size_limit`: 7,500,000바이트 무작위(LCG) 파일 → `Err`에 `7MB`, `out`이 비었어요.
  - `pack_good`: 1,000바이트 파일 + 맞는 짝 → 두 파일 · JSON이 `verify_with(&pk, …, "0.0.0")`로 `Ok`, `size`가 exe.gz 크기 · exe.gz를 `gunzip`하면 원래 바이트 · 판 `"9.9.9"` → `Err("판이 달라요")`.
  - `from_cmd_off_windows`(`#[cfg(not(windows))]`, 자식): `install --from-cmd`·`uninstall --from-cmd` → 끝 코드 2.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t53_dist` → FAIL(`dist/설치.cmd` 없음).
- [ ] **Step 3: 구현** — 위대로. `.cmd`는 편집기가 줄바꿈을 바꾸지 않게 만든 뒤 바이트를 확인해요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. `cargo build --locked --example update_key` → 성공. 윈도우 타입 확인 → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/dist inventory/server/src/install inventory/server/src/main.rs inventory/server/src/update/mod.rs inventory/server/examples/update_key.rs inventory/server/tests/t53_dist.rs` → `feat(server): 설치.cmd·지우기.cmd(메뉴·되살리기·연결 프로그램 물음)와 서명한 꾸러미 만들기(7MB 넘거나 열쇠 없으면 안 만듦)`

---
### Task 6: 연결 프로그램 돕기와 `cloudflared-update`(되돌리기)

**Files:**
- Create: `inventory/server/src/cfupdate/mod.rs`, `inventory/server/src/cfupdate/win.rs`, `inventory/server/examples/fake_cloudflared.rs`
- Modify: `inventory/server/src/lib.rs`(`pub mod cfupdate;`), `inventory/server/src/ops/tick.rs`(`probe` 요청에 답하기), `inventory/server/src/testkit.rs`(`fake_cloudflared_bytes`), `inventory/server/src/ops/runlog.rs`(`cfupdate-` 로그도 30일 정리), `inventory/server/src/main.rs`(`cloudflared-update` 명령), `inventory/server/Cargo.toml`(`e2e` 피처, `[[example]] fake_cloudflared`)
- Test: `inventory/server/tests/t54_cloudflared.rs`

**Interfaces:**
- Consumes: Task 1 `CLOUDFLARED_SERVICE`·`exe_from_image_path`·`cloudflared_version`·`reg_string`·`forget_cloudflared`, Task 3 `winsvc::{stop_service, start_service}`, Task 2 `run_as_service`, 3a Task 2 `busy`·`Log::files`·`config::write_whole_file`, 3a Task 16 `tick`, 1A `DoorClient::call`·`CallClass::Probe`.
- Produces:
  ```rust
  // src/cfupdate/mod.rs (모든 OS)
  pub const STATE_FILE: &str = "cloudflared-update.json";
  pub const PROBE_REQUEST: &str = "cloudflared-probe-request.json";
  pub const PROBE_RESULT: &str = "cloudflared-probe-result.json";
  pub const EVERY_MS: i64 = 2_419_200_000;          // 28일
  pub const RETRY_MS: i64 = 86_400_000;             // 실패 뒤 하루
  pub const PROBE_WAIT: Duration = Duration::from_secs(180);
  pub const REQUEST_FRESH_MS: i64 = 600_000;        // 10분보다 오래된 요청은 답하지 않고 지워요
  pub trait CfHost {
      fn now_ms(&self) -> i64;
      fn exe(&self) -> Option<PathBuf>;                       // 서비스가 없으면 None
      fn version(&self, exe: &Path) -> Option<String>;
      fn run_update(&self, exe: &Path) -> Result<(), String>; // `<exe> update`, 5분
      fn stop_service(&self) -> Result<(), String>;
      fn start_service(&self) -> Result<(), String>;          // 60초 안에 running, 5초 뒤에도 running
      fn probe(&self, data_dir: &Path) -> Option<bool>;       // 요청 파일 → 결과 파일. None = 3분 안에 답 없음
  }
  #[derive(Clone, Debug, PartialEq)]
  pub enum CfResult { Skipped(&'static str), Current(String), Updated { from: String, to: String },
      RolledBack { from: String, to: String, why: &'static str }, Failed(&'static str) }
  pub fn run(host: &dyn CfHost, data_dir: &Path, force: bool) -> CfResult;
  pub fn write_probe_request(data_dir: &Path, now_ms: i64) -> io::Result<()>;
  pub fn read_probe_result(data_dir: &Path, request_at: i64) -> Option<bool>;   // reachable && ours
  pub async fn answer_probe_request(st: &St) -> bool;                          // 답했으면 참(tick의 "cf_probe")
  // src/cfupdate/win.rs (#[cfg(windows)])
  pub struct WinCfHost { pub service: String }   // 기본 "Cloudflared"
  impl CfHost for WinCfHost { … }
  ```

정한 값:
- `run` 차례(결과는 늘 `STATE_FILE`에 `{v:1, last_at: now, result, from, to}`로 남기고 `cfupdate-YYYYMMDD.log`에 한 줄):
  1. `busy(now)` → `Skipped("busy")`(상태 파일을 안 바꿔요).
  2. `force`가 아니고, 상태 파일의 마지막이 성공(`current`·`updated`·`missing`)이면 `EVERY_MS`, 그 밖이면 `RETRY_MS`가 안 지났으면 → `Skipped("not_due")`(안 바꿔요).
  3. `exe()`가 `None` → `Skipped("missing")`(남겨요).
  4. `from = version(exe)` 없으면 `Failed("no_version")`.
  5. 사본: `<D>/cloudflared/cloudflared-<from>.exe`로 복사(임시 이름 → 이름 바꾸기). 그 폴더의 다른 파일은 지워요(사본 하나).
  6. `run_update` → `to = version(exe)`. `run_update`가 실패했고 판이 그대로면 `Failed("update")`. 판이 그대로면(성공이어도) `Current(from)`(서비스를 건드리지 않아요).
  7. `stop_service` → `start_service`. 둘 가운데 하나라도 실패 → 되돌림 `why: "service"`.
  8. `probe(data_dir)`: `Some(true)` → `Updated { from, to }` · `Some(false)` → 되돌림 `"probe"` · `None` → 되돌림 `"no_answer"`.
  9. 되돌림: `stop_service` → 사본을 exe 자리에(같은 폴더에 `.gp-new`로 복사 → 지금 exe를 `.gp-old`로 이름 바꾸기 → `.gp-new`를 exe로) → `start_service` → `RolledBack { from, to, why }`. 되돌림이 실패하면 `Failed("rollback")`(상태 파일과 로그에 남고, 서버의 상태 파일 `cloudflared.service`가 `stopped`가 되어 입구 감시가 알려요).
- `probe` 요청·답(서버 쪽, `tick`의 1번 뒤에): `<D>/PROBE_REQUEST`가 있으면 읽어 `at`이 `REQUEST_FRESH_MS` 안이면 `door.call("probe", {}, Probe)` → `PROBE_RESULT` = `{v:1, at: now, request_at: at, reachable, ours: reachable && epoch == 지금 판 번호, http}`(입구 오류면 `reachable:false`) → 요청 파일을 지우고 `win.forget_cloudflared()` → `"cf_probe"`. 오래된 요청은 부르지 않고 지워요. 3a `t48`의 차례 시험은 요청 파일이 없어서 그대로예요.
- `WinCfHost`: `exe` = `exe_from_image_path(reg_string(Services\<service>, "ImagePath").as_deref()).ok()`(서비스 상태가 `missing`이면 `None`. `Err`면 `cfupdate` 로그에 코드만 남기고 `ImagePath` 글은 남기지 않아요) · `version` = `<exe> --version`(10초) → `cloudflared_version` · `run_update` = `<exe> update`(5분 넘으면 죽이고 `Err`. 끝 코드는 보지 않고 판으로 판단해요) · `stop_service`/`start_service` = `winsvc`(60초) · `probe` = `write_probe_request` → 2초마다 `read_probe_result`를 `PROBE_WAIT`까지.
- `cloudflared-update --data-dir <D> [--force] [--service <이름>]` 명령(윈도우만): `run(&WinCfHost, …)` → 콘솔 한 줄 → `Failed`면 1, 그 밖 0. 다른 OS는 2.
- `Cargo.toml`: `[features] e2e = []`, `[[example]] name = "fake_cloudflared"`, `required-features = ["e2e"]`.
- `examples/fake_cloudflared.rs`(끝에서 끝 시험 전용): 자기 exe 파일 맨 끝 64바이트가 `GPFAKECF:<판>:<ok|broken>`(빈칸으로 채움)이에요(윈도우 exe 뒤에 붙인 바이트는 실행에 상관없어요). `--version` → `cloudflared version <판> (built fake)` · `update` → 같은 폴더의 `fake-next.bin`이 있으면 자기 exe를 `.old`로 이름 바꾸고 그 파일을 exe 자리에 복사, 끝 코드 0 · `service` → 윈도우에서 `run_as_service("Cloudflared", …)`: `broken`이면 바로 `Err`, 아니면 멈춤까지 기다려요 · 다른 OS의 `service`는 2. 꼬리 읽기는 예제 안에 따로 둬요(예제는 `testkit` 없이도 빌드돼요). 시험이 쓰는 도우미 `pub fn fake_cloudflared_bytes(base: &[u8], version: &str, ok: bool) -> Vec<u8>`(꼬리를 붙이거나 바꿈)는 `testkit`에 둬요(Task 7이 써요).

- [ ] **Step 1: 시험 쓰기**(`tests/t54_cloudflared.rs`. 시험 안의 `FakeHost`: 임시 폴더의 `cloudflared.exe`(바이트 `b"v1"`), 판은 파일 글에서 읽고, `run_update`는 미리 정한 바이트로 바꿈, `stop`·`start`·`probe`의 결과와 부른 차례를 적어요)
  - `due_rules`: 한국 10:00(바쁜 때) → `Skipped("busy")` · 마지막 `updated`가 27일 전 → `Skipped("not_due")`, 28일 → 돌아요 · 마지막 `rolled_back`이 23시간 전 → `not_due`, 24시간 → 돌아요 · `force`는 `not_due`를 건너뛰지만 `busy`는 아니에요.
  - `no_service_skips`: `exe() == None` → `Skipped("missing")`, 상태 파일 `result == "missing"`.
  - `same_version_is_current`: `run_update` 뒤 판 그대로 → `Current("2026.1.0")`, `stop`·`start`를 안 불렀고 사본 `cloudflared-2026.1.0.exe`가 있어요.
  - `good_update_probes`: 판이 `2026.2.0`으로 → `stop, start, probe` 차례 → `Updated { from: "2026.1.0", to: "2026.2.0" }` · 상태 파일 `to == "2026.2.0"` · `<D>/cloudflared/`에 사본 하나.
  - `failed_update_rolls_back`(Review Focus 4): ① `start_service`가 `Err` → `RolledBack { why: "service" }`, 마지막 차례가 `stop, (바꿔 놓기), start`, exe 바이트가 `b"v1"` ② `probe == Some(false)` → `why: "probe"`, exe가 `b"v1"` ③ `probe == None` → `why: "no_answer"` ④ 되돌림의 `start_service`도 실패 → `Failed("rollback")`.
  - `probe_request_answered_by_tick`(testkit, 설치 끝): `door.hello(Some("https://inv.example.com"))` + `set_probe(true, 200, Some(<판 번호>))` → `write_probe_request(D, now)` → `ts.tick()`에 `"cf_probe"` → `read_probe_result(D, now) == Some(true)`, 요청 파일 없음 · `set_probe(true, 200, Some("other"))` → `Some(false)` · 11분 된 요청 → `tick`이 `probe`를 안 부르고(`door.count("probe")` 그대로) 요청만 지워요.
  - `cfupdate_logs_pruned`: `logs/cfupdate-20261001.log` → 3a `prune_logs`(한국 2026-12-05) 뒤 없어요.
  - `command_off_windows`(`#[cfg(not(windows))]`, 자식): `cloudflared-update --data-dir <D>` → 2.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t54_cloudflared` → FAIL(`cfupdate` 모듈 없음).
- [ ] **Step 3: 구현** — 위대로.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS(3a `t48_tick_main` 포함). 윈도우 타입 확인 → 오류 0. `cargo check --locked --features e2e --all-targets` → 오류 0.
- [ ] **Step 5: 커밋** — `git add inventory/server/src/cfupdate inventory/server/src/lib.rs inventory/server/src/ops inventory/server/src/main.rs inventory/server/src/testkit.rs inventory/server/Cargo.toml inventory/server/examples/fake_cloudflared.rs inventory/server/tests/t54_cloudflared.rs` → `feat(server): cloudflared-update(28일마다·바쁜 때 피함·서비스와 probe로 확인·안 되면 되돌리기)`

---
### Task 7: 가짜 출퇴근(`e2e` 피처)과 윈도우 끝에서 끝 시험

**Files:**
- Modify: `inventory/server/src/door/http.rs`(`#[cfg(feature = "e2e")]` 주소 바꾸기), `inventory/server/src/ops/mod.rs`(`#[cfg(feature = "e2e")]` 바쁜 때 끄기), `inventory/server/src/main.rs`(`#[cfg(feature = "e2e")]` 확정 기다림), `inventory/server/src/testkit.rs`(`e2e_door`, `e2e_line`, `E2E_DEPLOY_URL`)
- Create: `inventory/server/tests/t55_e2e.rs`
- Test: `inventory/server/tests/t55_e2e.rs`

**Interfaces:**
- Consumes: Task 1~6 모두, 3a Task 13 설치 화면 API, 3a Task 11 판 바꾸기, 1A `FakeDoor`·`Door::send`·`SystemClock`.
- Produces:
  ```rust
  // src/door/http.rs
  #[cfg(feature = "e2e")] pub const E2E_DOOR_ENV: &str = "GP_E2E_DOOR";        // 예: "http://127.0.0.1:50123/"
  // src/ops/mod.rs
  #[cfg(feature = "e2e")] pub const E2E_NOT_BUSY_ENV: &str = "GP_E2E_NOT_BUSY";  // "1"이면 busy()가 늘 거짓
  // src/main.rs
  #[cfg(feature = "e2e")] const E2E_CONFIRM_ENV: &str = "GP_E2E_CONFIRM_SECS";  // service·launch의 timing.confirm
  // src/testkit.rs
  pub const E2E_DEPLOY_URL: &str = "https://script.google.com/macros/s/TESTDEPLOY/exec";
  pub fn e2e_line() -> String;                         // E2E_DEPLOY_URL + "#gpinv1." + "a" 43자
  pub struct E2eDoor { pub base: String, pub fake: Arc<FakeDoor> }   // 놓으면 멈춰요
  pub fn e2e_door(fake: Arc<FakeDoor>) -> E2eDoor;
  ```

정한 값:
- `HttpDoor::new()`: `e2e` 피처이고 `GP_E2E_DOOR`가 `http://127.0.0.1:<포트>/` 꼴이면, 보낼 주소가 `https://script.google.com/`으로 시작할 때 그 앞머리를 이 값으로 바꿔 보내요(넘김 앞머리도 같은 값). 피처가 없으면 이 코드가 아예 없어요. 서명하는 꾸러미는 피처 없이 빌드해요(Task 8 시험).
- `busy()`: `e2e` 피처이고 `GP_E2E_NOT_BUSY == "1"`이면(처음 한 번 읽어 `OnceLock`) 늘 거짓. 시험이 도는 시각이 바쁜 때여도 첫 전체 백업과 `cloudflared-update`가 돌게요.
- `service`·`launch`: `e2e` 피처이고 `GP_E2E_CONFIRM_SECS`가 1~600 정수면 `timing.confirm`을 그 초로.
- `e2e_door`: `127.0.0.1:0`의 axum 하나(시험 스레드의 tokio 런타임). `POST /macros/s/{id}/exec` → 본문 JSON → `fake.send(E2E_DEPLOY_URL, &봉투, 30초)` → `Json(v)`면 200 JSON, `NonJson`·`NoAnswer`면 빈 본문 502(이 시험은 쓰지 않아요). `base = "http://127.0.0.1:<포트>/"`.
- 가짜 입구는 `FakeDoor::new(Arc::new(SystemClock), &"a".repeat(43))` + `set_admin_pin("735190")` + `set_mode(NotActive)`(새 서버라서요).

- [ ] **Step 1: 시험 쓰기**(`tests/t55_e2e.rs`, 맨 위 `#![cfg(feature = "e2e")]`. 비밀번호·키를 찍지 않아요)
  - `e2e_door_round_trip`(두 OS, 자식): 가짜 입구 + `e2e_door` → `run --data-dir <D> --listen 127.0.0.1:<a> --setup-listen 127.0.0.1:<b> --supervised`(환경 `GP_E2E_DOOR=<base>`, `GP_E2E_NOT_BUSY=1`) → 47181 쪽 `Http`(Origin `http://127.0.0.1:<b>`)로 `connect {line: e2e_line()}` → `result == "not_active"` → `claim {admin_pin}` → `claimed` → `public-url {"url":"https://inv.example.com"}` → `finish` → 30초 안에 `fake.drive_backups()`에 `manifest`가 있는 `db-…` 하나, `fake.drive_status()["reason"] == "start"` → `login {admin_pin}`(설치 끝이라 세션이 있어야 해요) → `restore/list` → `restore/start {admin_pin}` → **자식이 30초 안에 끝 코드 3으로 끝나요**(3a Task 2의 `core.exit_wait()` 멈춤) · `<D>/restore/pending.json`이 있어요 → 같은 `<D>`로 다시 띄워 20초 안에 `hello` 200, `pending.json` 없음 → 표준 입력 닫기 → 끝 코드 0.
  - `windows_service_lifecycle`(Review Focus 1, `#[cfg(windows)]`, `GP_WINDOWS_E2E`가 `1`이 아니면 `건너뜀`만 찍고 끝). 진짜 `%ProgramFiles%`·`%ProgramData%`를 써요(깨끗한 CI 머신). 각 단계가 실패하면 그 단계 번호를 글에 넣어요:
    0. 치우기: 앞 실행이 남긴 서비스 `GoodphoneInventory`·`Cloudflared`(`sc.exe stop`·`sc.exe delete`), 예약 작업, `<P>`·`<D>`를 지워요.
    1. 가짜 입구 + `e2e_door`.
    2. 가짜 연결 프로그램: 시험 exe 옆 `../examples/fake_cloudflared.exe`(`std::env::current_exe()`에서 찾음. 없으면 실패 글 "먼저 cargo build --locked --features e2e --example fake_cloudflared")를 `fake_cloudflared_bytes(…, "2026.1.0", true)`로 임시 폴더 `cf/cloudflared.exe`에 쓰고 `sc.exe create Cloudflared binPath= "\"<cf>\cloudflared.exe\" service" start= auto` → `sc.exe start Cloudflared` → `RUNNING`.
    3. zip 흉내: 임시 폴더 `zip/`에 시험 exe를 `goodphone-server.exe`로, `dist/설치.cmd`·`dist/지우기.cmd`를 복사 → `cmd /c 설치.cmd`(그 폴더에서, 표준 입력 `"\r\n"`) → 끝 코드 0.
    4. 설치 확인: `sc qc GoodphoneInventory`에 `NT SERVICE\GoodphoneInventory`(아니면 실패 글 "가상 계정으로 안 돌아요. install::DEFAULT_ACCOUNT를 Account::LocalSystem으로 바꾸고 이 시험의 기대값을 바꿔요(계획 3b 읽은 법)")와 `AUTO_START  (DELAYED)` · `sc qfailure GoodphoneInventory`에 `5000`·`10000`·`30000`과 `86400` · `sc qfailureflag GoodphoneInventory`에 `TRUE` · `icacls <D>`에 `NT SERVICE\GoodphoneInventory`가 있고 `BUILTIN\Users`가 없음 · `schtasks /Query /TN \GoodphoneInventory\cloudflared-update /V /FO LIST` 끝 코드 0이고 실행 글에 `cfupdate\goodphone-server.exe` · `icacls <P>\cfupdate\goodphone-server.exe`에 `NT AUTHORITY\SYSTEM:(F)`·`BUILTIN\Administrators:(F)`·`BUILTIN\Users:(RX)`만 있고 `(I)`·`NT SERVICE\GoodphoneInventory`가 없음(Review Focus 3) · `sc qfailure Cloudflared`에 `RESTART`.
    5. 서비스에 가짜 입구 주기: `reg add HKLM\SYSTEM\CurrentControlSet\Services\GoodphoneInventory /v Environment /t REG_MULTI_SZ /d "GP_E2E_DOOR=<base>\0GP_E2E_NOT_BUSY=1\0GP_E2E_CONFIRM_SECS=20" /f`(줄 사이는 `reg`의 기본 구분자인 **글자 두 개 `\`와 `0`**이에요. 러스트에서는 `r"…\0…"`처럼 날 글로 써요. 보통 글 `"\0"`은 NUL 한 글자라 틀려요) → `winsvc::stop_service`·`start_service` → 60초 안에 `hello` 200.
    6. 설치 화면: `e2e_door_round_trip`과 같은 차례(connect → claim → public-url → finish) → 60초 안에 가짜 드라이브에 `db-…` · `<D>/run.json`의 `beat_at`이 30초 뒤 늘어요(서비스 계정이 데이터 폴더에 써요) · 판 번호 `E1`과 `<D>/server_id`를 적어요.
    7. 건강한 판 바꾸기: 서비스 멈춤 → `<P>\versions\0.0.9\`에 같은 exe, `current = 0.0.9` → 시작 → `hello` 200 → `<P>\staging\0.1.0\goodphone-server.exe` + rusqlite `VACUUM INTO <D>\backup\pre-update\e2e-1.sqlite` + `switch-request.json {v:1, version:"0.1.0", pre_update_db, requested_at}` → 90초 안에 `current == "0.1.0"`, `hello` 200, `launcher-state.json` 없음(20초 확정), `versions\`에 `0.0.9`·`0.1.0`만.
    8. 망가진 판 되돌리기: `staging\0.1.1\` + 사본 `e2e-2.sqlite` + 요청 `0.1.1` → 6분 안에 `current == "0.1.0"`, `versions\0.1.1` 없음, `hello` 200 · 판 번호 `E2 != E1`, `server_id` 그대로 · 가짜 입구 `seen()`의 마지막 `hello`의 `server`가 적어 둔 서버 번호이고 `epoch == E2` · `<D>\mode.json`이 `not_active`가 아니에요(서버 번호가 같아서 입구가 받아 줘요, `claim`이 다시 필요 없어요).
    9. 자식 강제 종료: `run.json`의 `pid` → `taskkill /F /PID` → 30초 안에 다른 `pid`로 `hello` 200.
    10. 시작 프로그램 강제 종료: `sc queryex GoodphoneInventory`의 `PID` → `taskkill /F /PID` → 10초 안에 9의 자식 `pid`가 없어요(잡 오브젝트) → 서비스 실패 동작으로 60초 안에 `hello` 200.
    11. `cloudflared` 되돌리기: `cf/fake-next.bin` = `fake_cloudflared_bytes(…, "2026.2.0", false)` → `<P>\cfupdate\goodphone-server.exe cloudflared-update --data-dir <D> --force`(예약 작업이 부르는 사본, 환경 `GP_E2E_NOT_BUSY=1`) → 끝 코드 0, `<D>\cloudflared-update.json`의 `result == "rolled_back"`, `cf/cloudflared.exe --version`이 `2026.1.0`, `Cloudflared`가 `RUNNING`.
    12. `cloudflared` 업데이트: `fake-next.bin` = `"2026.3.0", true` + `fake.set_probe(true, 200, Some(E2))` → 같은 명령 → `result == "updated"`, 판 `2026.3.0`(서버의 `tick`이 `probe` 요청에 답했어요).
    13. `설치.cmd` 두 번째: 표준 입력 `"1\r\n\r\n"` → 끝 코드 0 → `hello` 200, `server_id` 그대로, DB의 `meta.chg`가 줄지 않았어요.
    14. 지우기: `cmd /c 지우기.cmd`(표준 입력 `"\r\n"` = 연결 프로그램은 남겨요) → 끝 코드 0 · `Cloudflared`가 아직 `RUNNING` → `sc query GoodphoneInventory` 끝 코드 1060 · `<P>` 없음(다시 부팅 때 지우기로 넘긴 것이 없어야 해요, zip 폴더의 exe가 지웠으니까요) · `<D>\server_id` 그대로 · 예약 작업 없음.
    15. 치우기: `Cloudflared` 서비스와 `<D>`를 지워요.
- [ ] **Step 2: 실패 확인** — `cargo build --locked --features e2e --example fake_cloudflared`(2단계의 가짜 연결 프로그램. 이 빌드가 먼저예요) → `cargo test --locked --features e2e --test t55_e2e` → FAIL(`e2e_door` 없음).
- [ ] **Step 3: 구현** — 위대로. 시험 안의 `sc`·`taskkill`·`reg`·`schtasks`·`icacls`·`cmd`는 `std::process::Command`로 부르고 표준 출력을 글로 받아 봐요(영문 윈도우 러너의 글).
- [ ] **Step 4: 통과 확인** — 리눅스: `cargo test --locked` → PASS(피처 없이는 이 파일이 비어요), `cargo build --locked --features e2e --example fake_cloudflared` → `cargo test --locked --features e2e --test t55_e2e` → PASS(`windows_service_lifecycle`은 리눅스에서 없음). 윈도우는 Task 8의 `windows-e2e` 작업에서 `GP_WINDOWS_E2E=1`로 돌아요. 윈도우 타입 확인 → 오류 0(`--features e2e`도).
- [ ] **Step 5: 커밋** — `git add inventory/server/src/door/http.rs inventory/server/src/ops/mod.rs inventory/server/src/main.rs inventory/server/src/testkit.rs inventory/server/tests/t55_e2e.rs` → `test(server): 가짜 출퇴근으로 끝에서 끝, 윈도우 서비스 등록부터 지우기까지`

---
### Task 8: GitHub Actions(시험·윈도우 끝에서 끝·서명한 꾸러미)

**Files:**
- Modify: `.github/workflows/inventory-server.yml`
- Test: `inventory/server/tests/t56_workflow.rs`

**Interfaces:**
- Consumes: Task 4 `version` 명령, Task 5 `examples/update_key.rs pack`·`dist/*.cmd`, Task 7 `t55_e2e`.
- Produces: 작업 셋 `test`(ubuntu·windows) → `windows-e2e` → `package`. Actions 꾸러미 하나 `goodphone-server-<판>`(파일 셋: `goodphone-server-<판>.exe.gz`, `goodphone-server-<판>.json`, `goodphone-server-<판>.zip`). 개발자(관리자)가 이것을 받아 Google Drive 커넥터로 사장님 드라이브의 [재고 서버 업데이트] 폴더에 올려요(사장님은 올리지 않아요. 서버의 `invMine_`이 그 파일을 받아들여요). 서버는 GitHub에 닿지 않아요.

정한 값 — 파일 전체를 이것으로 바꿔요(`release.yml`은 그대로):
```yaml
# 재고 서버: 시험과 서명한 꾸러미
# 이 가지에 push 하거나 손으로 돌릴 때만 돌아요. 릴리스·태그는 만들지 않아요
# (굳폰 통합문의 PC 프로그램이 이 저장소의 최신 릴리스로 스스로 업데이트해서, 섞이면 안 돼요).
# 서명 열쇠(비밀값 UPDATE_SIGNING_KEY)가 없으면 package 작업만 실패하고 꾸러미를 만들지 않아요.
name: 재고 서버
on:
  push:
    branches: [ccr-880a1e86-rwmdpf]
    paths:
      - 'inventory/server/**'
      - 'inventory/core/**'
      - 'inventory/docs/**'
      - '.github/workflows/inventory-server.yml'
  workflow_dispatch:
permissions:
  contents: read
concurrency:
  group: inventory-server-${{ github.ref }}
  cancel-in-progress: true
jobs:
  test:
    name: 시험 (${{ matrix.os }})
    strategy:
      fail-fast: false
      matrix:
        os: [ubuntu-latest, windows-latest]
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v6
      - name: 러스트 판
        run: |
          rustc --version
          cargo --version
      - name: 빌드와 시험
        working-directory: inventory/server
        env:
          GP_REQUIRE_NODE: '1'
        run: cargo test --locked
      - name: 가짜 출퇴근 끝에서 끝
        working-directory: inventory/server
        run: cargo test --locked --features e2e --test t55_e2e
  windows-e2e:
    name: 윈도우 서비스 끝에서 끝
    needs: test
    runs-on: windows-latest
    timeout-minutes: 45
    steps:
      - uses: actions/checkout@v6
      - name: 가짜 연결 프로그램 빌드
        working-directory: inventory/server
        run: cargo build --locked --features e2e --example fake_cloudflared
      - name: 서비스 등록부터 지우기까지
        working-directory: inventory/server
        env:
          GP_WINDOWS_E2E: '1'
        run: cargo test --locked --features e2e --test t55_e2e -- --test-threads=1 --nocapture
  package:
    name: 서명한 꾸러미
    needs: [test, windows-e2e]
    runs-on: windows-latest
    timeout-minutes: 30
    env:
      RUSTFLAGS: -C target-feature=+crt-static
    steps:
      - uses: actions/checkout@v6
      - name: 빌드(MSVC, CRT 정적)
        working-directory: inventory/server
        run: cargo build --locked --release
      - name: 판 읽기
        id: ver
        working-directory: inventory/server
        shell: pwsh
        run: |
          $v = (& .\target\release\goodphone-server.exe version).Trim()
          if ($v -notmatch '^\d+\.\d+\.\d+$') { throw 'bad version' }
          "v=$v" >> $env:GITHUB_OUTPUT
      - name: 서명 도구 빌드
        working-directory: inventory/server
        run: cargo build --locked --release --example update_key
      - name: gzip, 7MB 확인, 서명
        working-directory: inventory/server
        env:
          UPDATE_SIGNING_KEY: ${{ secrets.UPDATE_SIGNING_KEY }}
        run: .\target\release\examples\update_key.exe pack target\release\goodphone-server.exe ${{ steps.ver.outputs.v }} out
      - name: 처음 설치용 zip
        working-directory: inventory/server
        shell: pwsh
        run: |
          $v = '${{ steps.ver.outputs.v }}'
          New-Item -ItemType Directory -Force zip | Out-Null
          Copy-Item target\release\goodphone-server.exe zip\goodphone-server.exe
          Copy-Item dist\*.cmd zip\
          Compress-Archive -Path zip\* -DestinationPath "out\goodphone-server-$v.zip"
          Expand-Archive "out\goodphone-server-$v.zip" check
          if ((Get-ChildItem check -Filter *.cmd).Count -ne 2) { throw 'cmd files missing in zip' }
          if (-not (Test-Path check\goodphone-server.exe)) { throw 'exe missing in zip' }
      - uses: actions/upload-artifact@v6
        with:
          name: goodphone-server-${{ steps.ver.outputs.v }}
          path: inventory/server/out/
          if-no-files-found: error
          retention-days: 30
```
- `pack` 단계가 실패하면(열쇠 없음·7MB 넘음·짝 틀림) 그 뒤 단계가 돌지 않아서 zip도 꾸러미도 없어요. `pack`은 실패할 때 `out`에 파일을 남기지 않아요(Task 5).
- 비밀값은 `pack` 단계의 `env` 한 줄에만 있어요. 그 값을 찍는 줄은 없어요(GitHub도 로그에서 가려요). 그 단계는 `cargo`를 부르지 않고 앞 단계(비밀값 없음)가 빌드한 `update_key.exe`만 돌려요. 빌드 스크립트·의존성 코드가 비밀값이 든 환경에서 돌지 않게요.
- 시험 작업은 `GP_REQUIRE_NODE=1`이라 `node`가 없으면 3a Task 8의 `keygen_page_matches_signer`가 건너뛰지 않고 실패해요(GitHub 러너에는 `node`가 있어요).
- 서명하는 빌드는 피처가 없어요(`e2e`의 가짜 출퇴근 주소 바꾸기가 들어가지 않게).
- 액션은 `actions/checkout@v6`·`actions/upload-artifact@v6`만(둘 다 `node24`). 다른 회사 액션은 쓰지 않아요.

- [ ] **Step 1: 시험 쓰기**(`tests/t56_workflow.rs`. `concat!(env!("CARGO_MANIFEST_DIR"), "/../../.github/workflows/inventory-server.yml")`을 글로 읽어 줄 단위로 봐요. YAML 크레이트는 쓰지 않아요)
  - `triggers_only_branch_and_dispatch`: `    branches: [ccr-880a1e86-rwmdpf]`·`  workflow_dispatch:` 줄이 있어요 · `branches-ignore`·`tags:`·`pull_request`·`schedule:`·`contents: write`·`gh release`·`create-release`가 없어요 · 글에서 `actions/upload-artifact@v6`을 뺀 나머지에 `upload`가 없어요.
  - `node24_actions`: `uses:` 줄의 값이 모두 `actions/checkout@v6` 또는 `actions/upload-artifact@v6`.
  - `secret_only_in_sign_step`(Review Focus 5): `secrets.`이 정확히 한 번, 그 줄이 `          UPDATE_SIGNING_KEY: ${{ secrets.UPDATE_SIGNING_KEY }}` · 그 줄이 든 단계(앞 `- name:`부터 다음 `- name:`·`- uses:` 전까지)의 `run:`에 `update_key.exe pack`이 있고 그 단계 어디에도 `cargo`가 없어요 · `UPDATE_SIGNING_KEY`가 나오는 단계가 그 하나뿐이에요 · 그 단계 앞에 `name: 서명 도구 빌드` 단계가 있고 그 `run:`이 `cargo build --locked --release --example update_key`, 그 단계에는 `secrets.`·`UPDATE_SIGNING_KEY`가 없어요 · `echo`·`Write-Host`·`Write-Output`가 `UPDATE_SIGNING_KEY`와 같은 줄에 없어요 · `permissions:` 다음 줄이 `  contents: read`이고 그 뒤 줄은 `concurrency:`.
  - `package_is_plain_signed_build`: `  package:`부터 끝까지에 `needs: [test, windows-e2e]`·`+crt-static`·`cargo build --locked --release`·`if-no-files-found: error`가 있고 `--features`가 없어요.
  - `e2e_job_runs_lifecycle`: `  windows-e2e:`부터 `  package:` 전까지에 `GP_WINDOWS_E2E: '1'`과 `--features e2e --test t55_e2e`, 그리고 그 줄보다 앞에 `cargo build --locked --features e2e --example fake_cloudflared`.
  - `node_test_required`: `  test:`부터 `  windows-e2e:` 전까지에서 `run: cargo test --locked` 단계의 `env:` 아래에 `GP_REQUIRE_NODE: '1'`.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t56_workflow` → FAIL(지금 파일은 `branches-ignore`).
- [ ] **Step 3: 구현** — 위 파일로 바꿔요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 이 가지에 push 하는 것은 관리자가 해요(이 Task는 push 하지 않아요).
- [ ] **Step 5: 커밋** — `git add .github/workflows/inventory-server.yml inventory/server/tests/t56_workflow.rs` → `ci(server): 이 가지·손으로만 돌고, 윈도우 끝에서 끝 뒤 서명한 꾸러미(exe.gz·json·zip)`

---
### Task 9: 사장님 안내서(`inventory/docs/1단계-설치-안내.md`)

**Files:**
- Create: `inventory/docs/1단계-설치-안내.md`
- Modify: `inventory/server/README.md`(안내서 링크와 `## 개발자 메모` 절)
- Test: `inventory/server/tests/t57_guide.rs`
- 보기만: `attendance/README.md`의 '재고 서버를 설치한 뒤에 한 번 볼 것' 마지막에서 둘째 줄. 이 계획을 쓸 때 "⑤의 '밖에서 열어 보기'"를 "설치 화면 ③의 **[밖에서 닿는지 확인]**"으로 고쳐 뒀어요(읽은 법). 이 Task는 고치지 않고 시험으로 붙잡기만 해요.

**Interfaces:**
- Consumes: 이 계획과 3a의 화면·명령 이름(설치 화면 ①~⑤와 ②의 세 버튼 이름, [큰 조각 시험], [PC 옮기기]와 마지막 백업 줄, [지금 업데이트], `설치.cmd` 메뉴 1·2·3과 클라우드플레어 명령 물음, `지우기.cmd`의 연결 프로그램 물음), 3a Task 8 `keygen.html`의 글, `attendance/README.md`의 '재고 서버 연결' 1~5번, 설계 11-1·11-2·11-4·11-5.
- Produces: 사장님이 순서대로 따라 하는 한국어 안내서 하나(모양은 `attendance/README.md`처럼: 소개 → 체크리스트 → 단계별 절 → 문제 해결 → 지우기. 해요체, 짧은 문장, 누를 버튼은 **[굵게]**). 사장님 글에는 터미널·`cargo`·PowerShell이 없어요(Global Constraints). 개발자 글은 `inventory/server/README.md`에 둬요.

정한 값 — 절과 꼭 들어갈 것(제목 글은 이대로, 이 차례):
1. `# 굳폰 재고 서버 설치 안내 (1단계)`: 가게 PC 한 대가 재고 서버가 되고, 앱과 PC 화면이 그 PC에 붙는다는 것. 걸리는 시간(열쇠 5분 · PC 준비 30분 · 클라우드플레어 20분 · 프로그램 10분 · 설치 화면 10분).
2. `## 처음 설치 체크리스트 (이 순서대로)`: ☐ 업데이트 서명 열쇠 만들기 → ☐ 출퇴근 쪽 준비 (attendance/README.md '재고 서버 연결' 1~5번, `../../attendance/README.md` 링크) → ☐ PC 준비 → ☐ 클라우드플레어 연결 → ☐ 프로그램 깔기 → ☐ 설치 화면 ①~⑤ → ☐ **PC 한 번 다시 시작** → ☐ 설치하는 날 확인.
3. `## 1. 업데이트 서명 열쇠 만들기 (처음 한 번)`: 업데이트 파일이 우리 것인지 서버가 확인하는 열쇠이고, 첫 zip보다 먼저 해요 · 개발자가 드라이브로 보낸 `keygen.html`을 내려받아 두 번 클릭(크롬·엣지. "크롬이나 엣지 최신 버전에서 열어 주세요"가 나오면 브라우저를 최신으로) → **[열쇠 만들기]** → 긴 글 **비밀 열쇠**의 **[복사]** → GitHub 저장소 **Settings → Secrets and variables → Actions → New repository secret**, 이름 `UPDATE_SIGNING_KEY`, 붙여넣기 → **Add secret** → 짧은 글 **공개 열쇠**의 **[복사]** → 개발자에게 보내요 → 창을 닫아요(닫으면 비밀 열쇠는 어디에도 남지 않아요) · 굵게: **비밀 열쇠는 개발자를 포함해 아무에게도 보내지 않아요. 드라이브·카카오톡·메모장에 두지 않아요** · 개발자가 공개 열쇠를 넣은 zip을 드라이브에 올리면 4단계로 가요 · 잃었거나 샌 것 같으면 이 절을 다시 하고 개발자에게 알려요(새 zip이 나오면 이미 깐 PC는 `설치.cmd` 메뉴 1. 박힌 공개 열쇠가 바뀌어 저절로 업데이트가 안 돼요).
4. `## 2. PC 준비`: **데스크톱 PC**로 해요(노트북은 정전 뒤 저절로 안 켜지고 덮으면 잠들어요. 노트북밖에 없으면 정전 뒤에는 사람이 켜야 해요) · **윈도우 판**: [설정 → 시스템 → 정보]의 버전이 **25H2 또는 26H2**(24H2는 2026-10-14로 보안 업데이트가 끝났어요. 아니면 윈도우 업데이트로 먼저 올려요) · 관리자 계정과 평소엔 일반 계정 · **스마트 앱 컨트롤 끄기**와 "앞으로도 켜지 마세요"(켜지면 서버가 막히고 원격으로 못 풀어요, 켜지면 텔레그램으로 알려요) · **사용 시간 08:00~02:00**(수동, '활동에 따라 자동으로 조정' 끄기) · BitLocker 복구 키 남기기 · BIOS **AC 전원 복구 = 켜기**(바꾸기 전에 BitLocker 일시 중단, 바꾼 뒤 전원선 30초 뽑았다 꽂아 보기) · 인터넷이 가장 안정적인 곳, 가능하면 유선.
5. `## 3. 클라우드플레어 연결`: 사장님 계정 **Networking → Tunnels → 터널 만들기**(이름 `goodphone`) → 윈도우 64비트 설치 파일(.msi)을 받아 두 번 클릭으로 깔기 → 화면의 설치 명령(`cloudflared.exe service install` 뒤 긴 글)은 **그 화면을 열어 둔 채** 4단계로 가서 `설치.cmd`가 물을 때 복사해 붙여 넣어요(메모장·채팅에 두지 않아요. 그 긴 글은 비밀번호처럼, 남에게 보내지 않아요) · 공개 주소 `inv.<도메인>`(보기 `inv.example.com`) → `HTTP` · `127.0.0.1:47180` · 47181(설치 화면)은 터널에 넣지 않아요 · **도메인을 폰파고와 같이 쓸 때**: Bot Fight Mode 꺼짐 확인, 재고 주소에만 구성 규칙 하나(브라우저 무결성 검사·Rocket Loader·이메일 주소 가리기·자동 HTTPS 고쳐 쓰기·웹 분석·Zaraz·글꼴 최적화 끄기), 캐시 규칙 '캐시 건너뛰기', 처음 시험 뒤 **Security → Events**에 재고 주소가 막힌 기록이 없는지 · "화면이 다르면 그 화면을 개발자에게 보내요".
6. `## 4. 프로그램 깔기`: 드라이브 **[재고 서버 업데이트]**의 `goodphone-server-<판>.zip`(개발자가 올려 둬요) → **오른쪽 클릭 → 속성 → '차단 해제' 체크 → 확인**(안 하면 "Windows의 PC 보호" → **[추가 정보] → [실행]**) → 압축 풀기 → `설치.cmd` **오른쪽 클릭 → 관리자 권한으로 실행** → 클라우드플레어 명령을 물으면 3단계 화면에서 복사해 창에 **마우스 오른쪽 클릭**(붙여넣기) → 엔터 · `설치.cmd`가 하는 일 목록(프로그램 폴더 `C:\Program Files\GoodphoneInventory`, 데이터 폴더 `C:\ProgramData\GoodphoneInventory`는 관리자·서비스만, 서비스 `굳폰 재고 서버`가 로그인 없이 시작·멈추면 다시 시작, 윈도우 보안(백신)에 두 폴더 예외, 절전·최대 절전·디스크 끄기 안 함, 시계 맞추기, 연결 프로그램도 다시 시작·한 달에 한 번 업데이트, 설치 화면 열기) · 다시 실행해도 괜찮아요(메뉴 **1** 다시 설치 · **2** 연결 다시 하기 · **3** 받은 백업으로 되살리기).
7. `## V3·알약을 쓰면`: 윈도우 보안의 예외는 `설치.cmd`가 넣어요. V3·알약 같은 다른 백신을 쓰면 그 프로그램의 검사 예외에 위 두 폴더를 넣어요 · 메뉴 이름은 판마다 달라서 적지 않아요. "화면이 다르면 그 화면을 개발자에게 보내요" · 백신이 `goodphone-server.exe`를 지웠거나 막았다고 하면 예외를 넣고 `설치.cmd` 메뉴 1.
8. `## 5. 설치 화면`: `http://127.0.0.1:47181`(그 PC에서만 열려요) ① 출퇴근 연결 정보 붙여넣기 → **[연결 확인]**(한 줄 받는 곳: 출퇴근 사장님 화면 **[설정] → '재고 서버 연결' → [연결 정보 보기]**, 키가 없으면 **[키 만들기]**) ② 관리자 비밀번호 → 처음이면 **[새로 시작]**, 데이터가 이미 있는 이 PC면 **[이 PC를 재고 서버로]**, 다른 PC의 백업이면 **[백업에서 되살리기]** ③ 공개 주소 `https://inv.example.com` 꼴 → **[저장]** → **[밖에서 닿는지 확인]** ④ 확인(개통실 이름·매장 짝·PC 브라우저 승인은 PC 화면 **[설정]**에서) ⑤ **[끝내기]** → 첫 백업 결과 → **PC 한 번 다시 시작**. 설치가 끝난 뒤 설치 화면은 관리자 비밀번호로 열려요.
9. `## 6. 설치하는 날 확인 (이 순서대로)`: ☐ 다시 시작 뒤 5분 안에 PC 화면(`https://inv.example.com/pc` 꼴)이 열려요 ☐ 앱 로그인 → 묶음 하나 입고 → PC에서 확인 → 번호 찾기 ☐ PC 전원선을 뽑았다 꽂기 → 저절로 켜지고 5분 안에 PC 화면 ☐ 드라이브 [재고 백업]에 `db-…` 폴더와 `상태.json` ☐ **설치 화면 [큰 조각 시험] 한 번**("4MB 조각이 오가요"가 나와야 해요. 안 되면 그 화면을 개발자에게) ☐ 클라우드플레어 Security → Events에 막힌 기록 없음 ☐ PC 화면 [서버 상태]의 스마트 앱 컨트롤 '꺼짐'·사용 시간 ☐ zip을 풀었을 때 `설치.cmd` 이름이 그대로 보였는지 ☐ 서버 PC를 30분 넘게 꺼 두면 텔레그램 `pc_down`, 켜면 `pc_back`.
10. `## 평소에는`: 업데이트는 새벽 2~5시에 저절로(새 판은 개발자가 드라이브에 올려요. 사장님이 할 일은 없어요), 급하면 PC 화면 **[서버 상태] → [지금 업데이트]** · 백업은 매일 + 10분, 드라이브 [재고 백업] · 연결 프로그램은 한 달에 한 번 저절로 · 서버 상태는 PC 화면 [서버 상태].
11. `## 문제 해결`(표: 보이는 것 | 할 일): 서버가 안 떠요 → `설치.cmd` 메뉴 1 · 설치 화면에 못 들어가요(연결 키를 바꿈) → `설치.cmd` 메뉴 2(10분·한 번) + 키 바꾸는 순서(출퇴근 [새 키 만들기] → [연결 정보 보기] → 설치 화면 ①) · 업데이트가 계속 안 돼요 → 드라이브의 새 zip으로 `설치.cmd` 메뉴 1 · "이 PC는 더 이상 재고 서버가 아니에요" → 설치 화면 ② **[이 PC를 재고 서버로]**(판 번호가 새로 생겨 PC 화면 로그인이 끊겨요) · **PC가 고장 났어요** → 남는 PC에 2~4단계(4단계에서 같은 터널 화면의 설치 명령을 붙여 넣어요) → ② **[백업에서 되살리기]** · 출퇴근에 닿지 않는데 되살려야 해요 → 드라이브 [재고 백업]에서 백업 폴더를 내려받아 압축 풀기 → `설치.cmd` 메뉴 **3** → 그 폴더를 창에 끌어다 놓고 엔터 · **PC를 바꿔요** → 옛 PC 설치 화면 **[PC 옮기기]** → "마지막 백업: … 됨"을 보고 → 새 PC에 2~4단계와 ② 되살리기 → 옛 PC `지우기.cmd`(연결 프로그램도 지울까요? → `y`) → 클라우드플레어 터널 화면에서 옛 연결 지우기 · **옮기는 동안 연결이 둘**: 새 PC에 연결 프로그램을 깔면 옛 PC를 지울 때까지 같은 터널에 연결이 둘이라 앱·PC 화면이 가끔 옛 PC로 가요('옮기는 중'). 새 PC ③ [밖에서 닿는지 확인]이 "다른 PC가 답해요"면 옛 PC부터 지우고 다시 눌러요 · 백신이 막아요 → 'V3·알약을 쓰면' · 개발자에게 보낼 것(PC 화면 [서버 상태] 사진, 설치 화면 상태 사진. 연결 정보 한 줄·비밀번호·클라우드플레어 명령·비밀 열쇠는 보내지 않아요).
12. `## 지우기`: `지우기.cmd` **관리자 권한으로 실행** → 연결 프로그램 물음(이 PC를 더는 재고 서버로 쓰지 않을 때만 `y`) · 데이터 폴더는 남아요(다시 설치하면 그대로 이어져요).
- 이 문서에는 진짜 도메인·토큰·키·비밀번호·사람 이름을 쓰지 않아요. 주소 보기는 `inv.example.com`이에요.
- `inventory/server/README.md`의 `## 개발자 메모`: 안내서 링크 `../docs/1단계-설치-안내.md` · 서명 열쇠 모양(씨앗 = 소문자 16진수 64자, ring `Ed25519KeyPair::from_seed_and_public_key`로 읽어요)과 흐름(개발자가 Google Drive 커넥터로 `inventory/tools/keygen.html`을 사장님 드라이브에 → 사장님이 안내서 1절 → 받은 공개 열쇠를 `src/update/update_key.hex`에 커밋) · `cargo run --example update_key -- keygen`은 시험·예비용(사장님에게 쓰지 않아요) · 꾸러미 올리기: Actions → **재고 서버** → 마지막 실행의 `goodphone-server-<판>` → 개발자(관리 세션)가 Google Drive 커넥터로 사장님 드라이브 [재고 서버 업데이트]에 exe.gz·json·zip(커넥터로 만든 파일이라 출퇴근 `invMine_`이 받아요) · 시험 명령(`cargo test --locked`, node 시험은 `GP_REQUIRE_NODE=1`, `cargo build --locked --features e2e --example fake_cloudflared` 뒤 `cargo test --locked --features e2e --test t55_e2e`) · 열쇠 바꾸기(사장님이 1절을 다시 → 새 `update_key.hex` 커밋 → 새 zip → 이미 깐 PC는 `설치.cmd` 메뉴 1).

- [ ] **Step 1: 시험 쓰기**(`tests/t57_guide.rs`. `concat!(env!("CARGO_MANIFEST_DIR"), "/../docs/1단계-설치-안내.md")`을 글로 읽어요)
  - `guide_has_sections_in_order`: 위 12개 제목 줄(`#`·`##`로 시작하는 것)이 정확히 이 차례로 있어요.
  - `guide_has_must_phrases`: `차단 해제` · `관리자 권한으로 실행` · `127.0.0.1:47181` · `127.0.0.1:47180` · `큰 조각 시험` · `08:00~02:00` · `AC 전원 복구` · `스마트 앱 컨트롤` · `PC 옮기기` · `지우기.cmd` · `UPDATE_SIGNING_KEY` · `재고 서버 업데이트` · `재고 백업` · `keygen.html` · `25H2` · `데스크톱` · `카카오톡` · `V3` · `알약` · `이 PC를 재고 서버로` · `키 만들기` · `출퇴근 쪽 준비` · `받은 백업으로 되살리기` · `연결이 둘`.
  - `guide_has_no_terminal`: `cargo`·`터미널`·`명령 프롬프트`·`update_key`가 없고, 대소문자를 무시해 `powershell`이 없어요.
  - `guide_has_only_fake_hosts`: `https?://[^\s)\]`'"]+`로 찾은 주소의 호스트가 모두 `127.0.0.1`·`inv.example.com`·`example.com` 가운데 하나 · 15자리 이상 숫자가 없어요 · `gpinv1.` 뒤에 글이 붙은 꼴(연결 정보 한 줄)이 없어요 · `[0-9a-f]{64}`가 없어요.
  - `readme_has_dev_notes`: `inventory/server/README.md`에 `../docs/1단계-설치-안내.md` · `keygen.html` · `from_seed_and_public_key` · `update_key.hex` · `Google Drive 커넥터` · `GP_REQUIRE_NODE` · `fake_cloudflared`가 있고 `[0-9a-f]{64}`가 없어요.
  - `attendance_readme_step_number`: `concat!(env!("CARGO_MANIFEST_DIR"), "/../../attendance/README.md")`에 `③의 **[밖에서 닿는지 확인]**`이 있고 `⑤의 '밖에서 열어 보기'`가 없어요.
- [ ] **Step 2: 실패 확인** — `cargo test --locked --test t57_guide` → FAIL(파일 없음. `attendance_readme_step_number`만 PASS).
- [ ] **Step 3: 구현** — 위대로 써요. 다 쓴 뒤 처음부터 한 번 읽으며 번역투와 긴 문장을 줄여요. `attendance/README.md`는 고치지 않아요.
- [ ] **Step 4: 통과 확인** — `cargo test --locked` → PASS. 저장소 맨 위에서 `node --test attendance/test/*.test.js` → PASS(README 시험이 그대로예요).
- [ ] **Step 5: 커밋** — `git add inventory/docs/1단계-설치-안내.md inventory/server/README.md inventory/server/tests/t57_guide.rs` → `docs(server): 재고 서버 1단계 설치 안내서(서명 열쇠·PC 준비·클라우드플레어·설치·확인·문제 해결)와 개발자 메모`
