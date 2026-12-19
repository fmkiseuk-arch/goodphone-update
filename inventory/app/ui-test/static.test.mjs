// 화면 파일 글 검사(node --test, 패키지 없음): 새 화면 코드가 글을 HTML로 넣지 않고, index.html에 인라인 스크립트·스타일·이벤트 속성이 없고,
// 시험 파일이 ui/(APK에 들어가는 폴더)에 없는지 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
const UI = join(APP, 'ui');
const INV = join(UI, 'inv');

const FORBIDDEN = ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function', '.onclick =', "setAttribute('on", 'style='];

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? [p, ...walk(p)] : [p];
  });
}

test('ui/inv의 화면 코드는 글을 HTML로 넣지 않아요', () => {
  const files = readdirSync(INV).filter((f) => f.endsWith('.js'));
  for (const want of ['main.js', 'api.js', 'dom.js', 'login.js', 'home.js', 'intake.js', 'outbox.js', 'lookup.js', 'settings.js', 'act.js', 'moves.js', 'stock.js', 'stocktake.js', 'app-extra.js']) {
    assert.ok(files.includes(want), `ui/inv/${want}이 없어요`);
  }
  for (const f of files) {
    const text = readFileSync(join(INV, f), 'utf8');
    for (const bad of FORBIDDEN) assert.ok(!text.includes(bad), `ui/inv/${f}에 ${bad}`);
  }
});

test('index.html에 인라인 스크립트·스타일·이벤트 속성이 없어요', () => {
  const html = readFileSync(join(UI, 'index.html'), 'utf8');
  for (const m of html.matchAll(/<script\b[^>]*>/g)) assert.match(m[0], /\ssrc=/, `src 없는 ${m[0]}`);
  assert.ok(!/<style/i.test(html), '<style');
  assert.ok(!/\son[a-z]+=/i.test(html), 'on…= 속성');
  assert.ok(!/\sstyle=/i.test(html), 'style= 속성');
  assert.ok(html.includes('<script type="module" src="inv/main.js"></script>'), '새 화면 모듈');
});

test('시험 파일은 ui/에 없어요(APK에 안 들어가게)', () => {
  for (const p of walk(UI)) {
    const rel = relative(UI, p);
    assert.ok(!rel.includes('ui-test') && !rel.includes('fake-tauri'), `ui/${rel}`);
  }
});

test('docs_match_stage1: 안내서가 1단계(서버로 보냄)와 맞아요', () => {
  const INVENTORY = join(APP, '..');
  const read = (rel) => readFileSync(join(INVENTORY, rel), 'utf8');
  const readme = read('README.md');
  for (const old of ['우리 서버와 통신하지 않아요', '그림과 글씨는 폰 밖으로 안 나가요']) assert.ok(!readme.includes(old), `README.md에 ${old}`);
  const stage0 = read('docs/0단계-시험-안내.md');
  for (const old of ['우리 서버로는 아무것도 보내지 않아요', '시험이 끝나면 지워도 돼요', '(구글 ML Kit). 사진과 읽은 글씨는']) {
    assert.ok(!stage0.includes(old), `0단계-시험-안내.md에 ${old}`);
  }
  assert.ok(read('docs/1단계-앱-안내.md').includes('보내기 대기가 남아 있으면 앱을 지우지 마세요'), '1단계-앱-안내.md의 지우지 말기');
});

test('app_guide_matches_screens: 안내의 PC 메뉴 이름과 자급제 규칙이 화면·코드와 같아요', () => {
  const INVENTORY = join(APP, '..');
  const guide = readFileSync(join(INVENTORY, 'docs/1단계-앱-안내.md'), 'utf8');
  // PC 화면: 첫 마디는 탭 이름(label: '…'), 그다음은 그 화면의 칸 제목(section('…', …))이에요.
  const PC = join(INVENTORY, 'server/pc');
  const pcText = readdirSync(PC).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(PC, f), 'utf8')).join('\n');
  const paths = [...guide.matchAll(/PC(?: 화면)?\s*\**\[([^\]]*→[^\]]*)\]/g)].map((m) => m[1]);
  assert.ok(paths.length > 0, '안내에 PC 메뉴 길([… → …])이 없어요');
  for (const p of paths) {
    const [tab, ...parts] = p.split('→').map((x) => x.trim());
    assert.ok(pcText.includes(`label: '${tab}'`), `PC 화면에 '${tab}' 탭이 없어요([${p}])`);
    for (const part of parts) assert.ok(pcText.includes(`section('${part}'`), `PC 화면에 '${part}' 칸이 없어요([${p}])`);
  }
  // 자급제로 미리 고르기: 라벨 규칙(selfDistOf)이 찾는 글을 안내가 말해요
  const kt = readFileSync(join(APP, 'plugins/boxscan/android/src/main/java/LabelParse.kt'), 'utf8');
  const at = kt.indexOf('fun selfDistOf');
  assert.ok(at >= 0, 'LabelParse.kt에 selfDistOf가 없어요');
  const word = /\.contains\("([^"]+)"\)/.exec(kt.slice(at));
  assert.ok(word, 'selfDistOf가 찾는 글을 못 읽었어요');
  const line = guide.split('\n').find((l) => l.includes('자급제로 미리 골라져'));
  assert.ok(line, '안내에 자급제로 미리 고르는 줄이 없어요');
  assert.ok(line.includes(word[1]), `자급제 줄이 라벨 규칙이 읽는 '${word[1]}'를 말하지 않아요: ${line.trim()}`);
});

test('app_guide_wait_text: 승인을 기다리는 글은 화면 글 그대로이고, 같은 사람의 둘째 폰만 기다려요', () => {
  const INVENTORY = join(APP, '..');
  const guide = readFileSync(join(INVENTORY, 'docs/1단계-앱-안내.md'), 'utf8');
  const login = readFileSync(join(APP, 'ui/inv/login.js'), 'utf8');
  assert.ok(login.includes("'관리자 승인을 기다리고 있어요'"));
  assert.ok(guide.includes('관리자 승인을 기다리고 있어요'), '화면 글');
  assert.ok(!guide.includes('승인 대기'), '앱 화면에 없는 말');
  assert.ok(guide.includes('같은 사람'), '같은 사람의 둘째 폰');
});

test('app_guide_second_phone_release: 둘째 폰을 승인하면 PC가 묻고 첫 폰은 풀려요(한 사람 한 폰)', () => {
  const INVENTORY = join(APP, '..');
  const guide = readFileSync(join(INVENTORY, 'docs/1단계-앱-안내.md'), 'utf8');
  const logic = readFileSync(join(INVENTORY, 'server/pc/logic.js'), 'utf8');
  const settings = readFileSync(join(INVENTORY, 'server/pc/view-settings.js'), 'utf8');
  assert.ok(logic.includes('님의 예전 폰(') && logic.includes('이 해제돼요. 승인할까요?'));
  assert.ok(settings.includes("'공용 폰으로'"));
  assert.ok(guide.includes('예전 폰') && guide.includes('해제돼요. 승인할까요?'), 'PC가 묻는 글');
  assert.ok(guide.includes('**[공용 폰으로]**'), '매장 공용 폰');
  // 그 뒤 시험은 승인한 폰(직원 자기 폰)으로 하고, 풀린 폰에는 다시 로그인하지 않아요(주고받기 막기).
  assert.ok(guide.includes('3~5번은 직원 폰으로 해요'), '그 뒤 시험은 승인한 폰으로');
  assert.ok(guide.includes('사장님 폰에는 다시 로그인하지 않아요'), '주고받기 막기');
});

test('app_guide_round4: 시험은 사장님 폰 먼저, 직원 자기 폰을 승인해요. 풀린 폰은 다음에 앱을 열 때 알아요', () => {
  const INVENTORY = join(APP, '..');
  const guide = readFileSync(join(INVENTORY, 'docs/1단계-앱-안내.md'), 'utf8');
  const login = readFileSync(join(INVENTORY, 'server/src/auth/login.rs'), 'utf8');
  // 풀린 폰은 누구든 처음 보는 폰처럼 다시 로그인해요.
  assert.ok(login.includes('("released", _) => fresh('));
  const seven = guide.slice(guide.indexOf('## 7.'));
  assert.ok(seven.includes('먼저 **사장님 폰**'), '사장님 폰 먼저');
  assert.ok(seven.includes('사장님 폰에는 다시 로그인하지 않아요'), '사장님 폰 다시 로그인 안 함');
  assert.ok(guide.includes('다음에 앱을 열거나 앱으로 돌아올 때'), '풀린 폰이 알게 되는 때');
  // 승인 줄의 이어지는 글은 아래 작은 줄들보다 먼저 와요(공용 폰 줄에 붙지 않게).
  const wait = guide.split('\n').find(l => l.includes('30초 안에 저절로 이어져요'));
  assert.ok(wait && wait.includes('인터넷이 잠깐 끊겨도 계속 기다려요'), '이어지는 글');
  assert.ok(guide.includes('[설정 → ⑥ 폰 · 브라우저]**에서 그 폰 줄의 **[공용 폰으로]**'), '공용 폰 단추 자리');
});

test('app_guide_round5: 직원이 자기 폰에 먼저 로그인했으면 두 번 승인해서 직원 폰으로 돌려놓아요', () => {
  const INVENTORY = join(APP, '..');
  const guide = readFileSync(join(INVENTORY, 'docs/1단계-앱-안내.md'), 'utf8');
  const logic = readFileSync(join(INVENTORY, 'server/pc/logic.js'), 'utf8');
  // 풀린 줄에는 단추가 없어요. 그래서 '사장님 폰 줄 [해제]'로는 되돌릴 수 없어요.
  assert.ok(logic.includes("if (device.state === 'approved' || device.state === 'rejected') return ['release'];"));
  const seven = guide.slice(guide.indexOf('## 7.'));
  assert.ok(!seven.includes('사장님 폰 줄의 **[해제]**'), '해제로 되돌리기는 안 돼요');
  assert.ok(seven.includes('직원이 자기 폰에 먼저 로그인'), '순서가 바뀐 경우');
  assert.ok(seven.includes('한 번 더'), '두 번째 승인');
});

test('app_guide_round6: 승인은 [설정] 맨 위 \'승인 기다림\' 칸에서 해요. 그 칸은 10초마다 저절로 새로 봐요', () => {
  const INVENTORY = join(APP, '..');
  const guide = readFileSync(join(INVENTORY, 'docs/1단계-앱-안내.md'), 'utf8');
  const logic = readFileSync(join(INVENTORY, 'server/pc/logic.js'), 'utf8');
  const app = readFileSync(join(INVENTORY, 'server/pc/app.js'), 'utf8');
  const settings = readFileSync(join(INVENTORY, 'server/pc/view-settings.js'), 'utf8');
  assert.ok(app.includes("const LIST_TABS = new Set(['pending', 'confirmed', 'rejected', 'today']);"), '설정은 30초 새로 보기 밖');
  assert.ok(settings.includes('const WAIT_EVERY_MS = 10_000;'), "'승인 기다림' 칸은 10초마다");
  assert.ok(logic.includes("const kind = device.kind === 'pc' ? '브라우저' : '폰';"), "기다림 줄의 '폰'");
  const login = guide.split('\n').find(l => l.includes('30초 안에 저절로 이어져요'));
  assert.ok(login.includes("'승인 기다림'") && login.includes('10초마다'), '2절 승인 줄');
  assert.ok(!login.includes('**F5**'), '2절에서 F5는 필요 없어요');
  const seven = guide.slice(guide.indexOf('## 7.'));
  assert.ok(seven.includes("'승인 기다림' 칸에 직원 폰 줄"), '7절 두 번째 승인 줄 자리');
  assert.ok(seven.includes('10초쯤 뒤'), '7절 두 번째 승인 전 기다림');
  assert.ok(seven.includes('닫았다가 다시 열면'), '풀린 폰에서 로그인 화면 보기');
});

test('app_guide_round7: 비행기 모드 시험은 첫 묶음과 다른 박스로, 되돌릴 때 새 줄은 생기지 않아요', () => {
  const INVENTORY = join(APP, '..');
  const guide = readFileSync(join(INVENTORY, 'docs/1단계-앱-안내.md'), 'utf8');
  const judge = readFileSync(join(INVENTORY, 'server/src/intake/judge.rs'), 'utf8');
  const login = readFileSync(join(INVENTORY, 'server/src/auth/login.rs'), 'utf8');
  // 이미 확인 대기·재고에 있는 번호는 막혀요. 풀린 폰은 같은 줄을 다시 써요.
  assert.ok(judge.includes('Verdict::Blocked'));
  assert.ok(login.includes('UPDATE devices SET state = ?1, person = ?2, shared = 0, approved_by = NULL'));
  const seven = guide.slice(guide.indexOf('## 7.'));
  const five = seven.split('\n').find(l => l.startsWith('5. '));
  assert.ok(five.includes('다른 폰 박스'), five);
  assert.ok(seven.includes('새 줄은 생기지 않아요'), '같은 줄이 대기로 바뀌어요');
});

test('app_guide_round8: 둘째 박스가 모델·용량·색상이 다르면 [이름 붙이기]부터 해요', () => {
  const INVENTORY = join(APP, '..');
  const guide = readFileSync(join(INVENTORY, 'docs/1단계-앱-안내.md'), 'utf8');
  const models = readFileSync(join(INVENTORY, 'server/src/models.rs'), 'utf8');
  assert.ok(models.includes('fn find_by_keys'), '모델은 붙여 둔 열쇠로만 찾아요');
  const seven = guide.slice(guide.indexOf('## 7.'));
  const five = seven.split('\n').find(l => l.startsWith('5. '));
  assert.ok(five.includes('[이름 붙이기]'), five);
  assert.ok(five.includes('모델·용량·색상'), five);
});

test('app_guide_round9: 비행기 모드 묶음은 PC [확인 대기] 탭을 눌러 봐요', () => {
  const INVENTORY = join(APP, '..');
  const guide = readFileSync(join(INVENTORY, 'docs/1단계-앱-안내.md'), 'utf8');
  const pcApp = readFileSync(join(INVENTORY, 'server/pc/app.js'), 'utf8');
  assert.ok(pcApp.includes('f.current.batchId === null'), '묶음을 연 화면은 저절로 바뀌지 않아요');
  const seven = guide.slice(guide.indexOf('## 7.'));
  const five = seven.split('\n').find(l => l.startsWith('5. '));
  assert.ok(five.includes('**[확인 대기]** 탭'), five);
});

// ── 2단계 안내서(계획 2D Task 2) ──

/** 2단계 안내서와 화면 글 모음(앱 HTML·앱 화면 JS·앱 Rust·PC 화면 JS). */
function stage2Texts() {
  const INVENTORY = join(APP, '..');
  const guide = readFileSync(join(INVENTORY, 'docs/2단계-안내.md'), 'utf8');
  const dirs = [[join(APP, 'ui'), '.html'], [join(APP, 'ui/inv'), '.js'], [join(APP, 'client/src'), '.rs'], [join(INVENTORY, 'server/pc'), '.js']];
  const screens = dirs
    .flatMap(([dir, ext]) => readdirSync(dir).filter((f) => f.endsWith(ext)).map((f) => readFileSync(join(dir, f), 'utf8')))
    .join('\n');
  return { INVENTORY, guide, screens };
}

test('stage2_guide_buttons_exist: 안내서의 **[단추]**는 화면 글에 그대로 있어요', () => {
  const { guide, screens } = stage2Texts();
  // '[이렇게]'는 안내 첫머리의 표기 설명이에요.
  const labels = [...guide.matchAll(/\*\*\[([^\]]+)\]\*\*/g)].map((m) => m[1]).filter((l) => l !== '이렇게');
  assert.ok(labels.length > 30, `단추가 너무 적어요: ${labels.length}`);
  for (const label of labels) {
    for (const part of label.split('→').map((x) => x.trim())) {
      // 안내의 'n건'은 화면 코드에서 수가 들어가는 자리(`${n}건`)예요(화면 U4 강제 로그아웃 단추).
      const coded = part.replace(/(^|\s)n(?=건)/g, '$1${n}');
      assert.ok(screens.includes(part) || (coded !== part && screens.includes(coded)), `화면에 없는 단추: [${label}]`);
    }
  }
});

test('stage2_guide_pc_paths: PC 메뉴 길은 탭 이름과 칸 제목 그대로예요', () => {
  const { INVENTORY, guide } = stage2Texts();
  const PC = join(INVENTORY, 'server/pc');
  const pcText = readdirSync(PC).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(PC, f), 'utf8')).join('\n');
  const paths = [...guide.matchAll(/PC(?: 화면)?\s*\**\[([^\]]*→[^\]]*)\]/g)].map((m) => m[1]);
  assert.ok(paths.length > 0, '안내에 PC 메뉴 길이 없어요');
  for (const p of paths) {
    const [tab, ...parts] = p.split('→').map((x) => x.trim());
    assert.ok(pcText.includes(`label: '${tab}'`), `PC 화면에 '${tab}' 탭이 없어요([${p}])`);
    for (const part of parts) assert.ok(pcText.includes(`section('${part}'`), `PC 화면에 '${part}' 칸이 없어요([${p}])`);
  }
  for (const tab of ['재고 현황', '이동', '재고조사', '서버 상태']) {
    assert.ok(pcText.includes(`label: '${tab}'`), tab);
    assert.ok(guide.includes(`**[${tab}]**`), `안내에 [${tab}]`);
  }
});

test('stage2_guide_order: 서버 먼저, 앱 다음, 최소 앱 버전은 맨 끝. 앱은 지우지 않아요', () => {
  const { guide } = stage2Texts();
  const at = guide.indexOf('## 1. 2단계로 올리기');
  assert.ok(at >= 0, '올리기 절');
  const one = guide.slice(at, guide.indexOf('\n## ', at + 1));
  const server = one.indexOf('**[지금 업데이트]**');
  // 0.4.0부터 앱 파일 이름은 `굳폰재고-<판>-64비트(가게용).apk`예요(화면 U5). 지금 판은 0.7.3(요금제 변경일 종이와 같게)이에요.
  const app = one.indexOf('-0.7.3-');
  const min = one.indexOf('③ 최소 앱 버전');
  assert.ok(server >= 0 && app > server && min > app, `차례: 서버 ${server} · 앱 ${app} · 최소 ${min}`);
  assert.ok(guide.includes('지우지 말고 그 위에'), '그 위에 깔기');
  for (const bad of ['앱을 지우고', '삭제 후', '지운 뒤 다시 깔']) assert.ok(!guide.includes(bad), bad);
});

test('stage2_guide_promises: 화면이 하는 것만 말해요', () => {
  const { INVENTORY, guide } = stage2Texts();
  const read = (rel) => readFileSync(join(INVENTORY, rel), 'utf8');
  const pairs = [
    ['서버에 못 닿았어요. 판매(개통)만 할 수 있어요', 'app/client/src/act.rs'],
    ['보내기·고객분출은 개통실 확인 뒤에 할 수 있어요', 'app/client/src/act.rs'],
    ['앱을 업데이트해 주세요', 'app/ui/index.html'],
    ['고객분출은 매장에 없어도 돼요', 'app/client/src/stocktake.rs'],
    ['앞의 일이 끝나면 보내요', 'app/ui/inv/outbox.js'],
    ['늦게 도착해서 다시 보내는 중이에요', 'app/ui/inv/outbox.js'],
    ['개통실에도 이 기록이 남아 있어요', 'app/ui/inv/outbox.js'],
    ['24시간 넘음', 'server/pc/view-moves.js'],
    ['매장 바꿔서 처리', 'server/pc/logic.js'],
    ['고객분출 4일 넘음', 'server/pc/logic.js'],
    ['판매됨', 'server/pc/logic.js'],
    ['예전에 나감', 'server/pc/logic.js'],
  ];
  for (const [words, file] of pairs) {
    assert.ok(guide.includes(words), `안내에 '${words}'`);
    assert.ok(read(file).includes(words), `${file}에 '${words}'`);
  }
  // 계산하는 확인할 것에는 [확인했어요]가 없고, 매장 바꿈은 14일 동안 남아요(서버 RECENT_MS).
  assert.ok(guide.includes('[확인했어요]가 없어요'), '계산하는 줄');
  assert.ok(guide.includes('14일 동안'), '매장 바꿈 14일');
  assert.ok(read('server/src/action/checks.rs').includes('최근 14일, 매장을 바꾸거나'), '서버의 14일');
  // 재고조사는 보내기 대기에 넣지 않아요.
  assert.ok(guide.includes('**[끝내기]**를 다시'), '재고조사 다시 끝내기');
});

test('stage2_guide_review: 최종 검토(2D) — 업데이트 때·우리 매장 뜻·제자리로·확인 막힘·그래도 로그아웃', () => {
  const { INVENTORY, guide } = stage2Texts();
  const read = (rel) => readFileSync(join(INVENTORY, rel), 'utf8');
  // I3: 서버는 6시간마다 보고 받아 둔 뒤에만 [지금 업데이트]가 눌려요.
  assert.ok(read('server/src/ops/mod.rs').includes('pub const UPDATE_CHECK_MS: i64 = 21_600_000;'), '6시간');
  assert.ok(guide.includes('6시간마다') && guide.includes("'새 판 받아 둠(다시 켤 때 바뀌어요)'") && guide.includes('받아 두기 전에는'), 'I3');
  // I1: '우리 매장'은 오늘 출근한 매장이에요. 켜는 날 폰은 두 매장에 출근한 다른 직원.
  assert.ok(guide.includes('오늘 출근한 매장') && guide.includes('출근을 찍었는지 확인해 주세요'), 'I1 뜻');
  const seven = guide.slice(guide.indexOf('## 7.'));
  assert.ok(seven.includes('**오늘 출근한**') && seven.includes('**다른** 직원'), 'I1 켜는 날');
  // I2: 시험한 폰을 제자리로.
  assert.ok(seven.includes('**[위치 고치기]**') && seven.includes("'없는 것'이 많이 나와도 괜찮아요"), 'I2');
  // I4: [확인]을 막는 것은 거래처·모델·통신사(원가는 막지 않아요).
  assert.ok(read('server/src/pc/view.rs').includes('`model_missing` · `carrier_unknown`'), '막는 것');
  assert.ok(!guide.includes('원가·통신사를 똑같이') && guide.includes('모델·통신사가 비어 있으면'), 'I4');
  // I5: 강제 로그아웃은 판매·이동도 버려요. 앱 확인 글도 그렇게 말해요.
  // 화면 U4: 단추 글은 '안 보낸 입고·판매·이동 n건을 버려요'(앱 settings.js와 안내 줄이 같아요).
  assert.ok(guide.includes('**[안 보낸 입고·판매·이동 n건을 버려요]**는 누르지 마세요') && guide.includes('판매·이동도 사라져요'), 'I5 안내');
  assert.ok(!guide.includes('그래도 로그아웃(입고를 버려요)'), 'I5 안내: 옛 단추 글');
  const settingsJs = read('app/ui/inv/settings.js');
  assert.ok(settingsJs.includes('보내지 않은 입고·판매·이동을 모두 버리고 로그아웃해요'), 'I5 앱');
  assert.ok(settingsJs.includes('안 보낸 입고·판매·이동') && settingsJs.includes('건을 버려요'), 'I5 앱 단추 글');
});

test('stage2_guide_clean: 지어낸 주소만, 긴 숫자·설치 금지 말 없음', () => {
  const { guide } = stage2Texts();
  for (const bad of ['cargo', '터미널', '명령 프롬프트', 'update_key']) assert.ok(!guide.includes(bad), bad);
  assert.ok(!guide.toLowerCase().includes('powershell'));
  for (const m of guide.matchAll(/https?:\/\/([^\s/)\]`'":]+)/g)) {
    assert.ok(['127.0.0.1', 'inv.example.com', 'example.com'].includes(m[1]), m[0]);
  }
  assert.ok(!/\d{15}/.test(guide), '15자리 넘는 숫자');
  // 1단계 안내서에서 이 안내서로 가는 길
  const INVENTORY = join(APP, '..');
  for (const rel of ['README.md', 'docs/1단계-앱-안내.md', 'docs/1단계-설치-안내.md']) {
    assert.ok(readFileSync(join(INVENTORY, rel), 'utf8').includes('2단계-안내.md'), `${rel}의 링크`);
  }
});

// 판매 ① 계획 3A Task 10 · 3D Task 1: 상담 파일 셋(계산·글 도우미·입력 칸 표)은 PC(server/pc)가 정본이고
// 앱(ui/inv)은 같은 바이트 복사본이에요.
// 판매 ② 계획 C Task 1: 접수 칸 slip-fields.js도 같은 바이트 순수 파일이에요.
// 판매 ④ 계획 C Task 2: 단가표 계산 price-calc.js도 같은 바이트 순수 파일이에요.
const SHARED = ['sales-calc.js', 'sales-text.js', 'consult-fields.js', 'consult-extra.js', 'slip-fields.js', 'price-calc.js'];
// 판매 ④ 계획 C Task 2: 단가표 칸 price-box.js는 같은 바이트지만 화면을 그려요. 그래서 들여오는 것을 둘이 같은
// 이름으로 가진 셋(dom.js의 h · price-data.js의 loadPrice · price-calc.js)으로만 묶어요.
const SHARED_UI = ['price-box.js'];
const SHARED_UI_IMPORTS = ["import { h } from './dom.js';", "import { loadPrice } from './price-data.js';", './price-calc.js'];

test('sales_calc_copy_matches: 앱 상담 파일 셋이 PC 정본과 같아요', () => {
  for (const f of SHARED) {
    const main = readFileSync(join(APP, '..', 'server/pc', f));
    let copy = Buffer.alloc(0);
    try { copy = readFileSync(join(INV, f)); } catch { /* 없으면 빈 값 → 다름 */ }
    assert.ok(main.equals(copy), `${f}: bash inventory/scripts/sync-sales-calc.sh를 돌려 주세요`);
  }
});

// 같은 바이트 셋은 화면·저장소·시계를 만지지 않는 순수 파일이에요(주석은 빼고 코드만 봐요 — 첫 줄 설명 주석에
// 그 낱말들이 있어요).
test('shared files stay pure: 상담 파일 셋은 document·window·localStorage·지금 시각을 쓰지 않아요', () => {
  for (const f of SHARED) {
    let src = '';
    try { src = readFileSync(join(INV, f), 'utf8'); } catch { assert.fail(`ui/inv/${f}이 없어요`); }
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    for (const bad of [/\bdocument\b/, /\bwindow\b/, /\blocalStorage\b/, /new Date\(\)/, /Date\.now\(\)/]) {
      assert.ok(!bad.test(code), `${f}에 ${bad}가 있어요`);
    }
  }
});

test('price_box_copy_matches: 단가표 칸이 PC 정본과 같고, 둘이 같이 가진 것만 들여와요', () => {
  for (const f of SHARED_UI) {
    const main = readFileSync(join(APP, '..', 'server/pc', f));
    let copy = Buffer.alloc(0);
    try { copy = readFileSync(join(INV, f)); } catch { /* 없으면 빈 값 → 다름 */ }
    assert.ok(main.equals(copy), `${f}: bash inventory/scripts/sync-sales-calc.sh를 돌려 주세요`);
    const src = copy.toString('utf8');
    const imports = [...src.matchAll(/^import[\s\S]*?from '([^']+)';/gm)];
    assert.deepEqual(imports.map((m) => m[1]).sort(), ['./dom.js', './price-calc.js', './price-data.js']);
    for (const want of SHARED_UI_IMPORTS) assert.ok(src.includes(want), `${f}: ${want}`);
    // PC h의 on: {…}과 clear는 앱 dom.js에 없어요.
    assert.ok(!/\bon: \{/.test(src), `${f}: on: { … } 대신 addEventListener`);
    assert.ok(!/\bclear\(/.test(src), `${f}: clear( 대신 replaceChildren`);
  }
  // 앱 받기는 따로(call('inv_price')), 이름은 PC와 같아요.
  const data = readFileSync(join(INV, 'price-data.js'), 'utf8');
  assert.ok(/export async function loadPrice\(/.test(data) && /export function forgetPrice\(/.test(data), 'price-data.js');
});

// 전체 점검 2차 UX-5 · APPSALES-7: 앱도 세컨 견적 다음에 [이어서 유선 상담]이 있어요(같은 손님 값을 다시 치지 않게).
// [이어서 …] 규칙은 PC와 한 글자도 다르지 않아요.
test('consult_nexts_same_as_pc: 앱 [이어서 …] 규칙이 PC와 같아요(세컨 다음은 유선)', () => {
  const body = (src, name) => {
    const m = src.match(/\n  function nexts\(\) \{\n([\s\S]*?)\n  \}\n/);
    assert.ok(m, `${name}에 nexts()가 없어요`);
    return m[1].replace(/\s+/g, ' ').trim();
  };
  const app = body(readFileSync(join(INV, 'consult.js'), 'utf8'), '앱 consult.js');
  const pc = body(readFileSync(join(APP, '..', 'server/pc/view-consult.js'), 'utf8'), 'PC view-consult.js');
  assert.equal(app, pc);
  assert.ok(app.includes("S.mode === 's' ? [['w', '이어서 유선 상담']] : []"), app);
  assert.ok(app.startsWith('if (!lastQW) return [];'), '견적이 없으면 없어요');
});

// 전체 점검 2차 UX-15: 월 납부 표의 요금제 이름 · 날짜 아래 글은 손님에게 돌려 보여 주는 글이에요. 폰에서 13px보다 작지 않게요.
test('cs_plan_small_text: 월 납부 표의 작은 글(요금제 이름 · 머리 글)은 13px 이상이에요', () => {
  const css = readFileSync(join(UI, 'style.css'), 'utf8');
  for (const sel of ['.cs-plan small', '.cs-plan .nm']) {
    const m = css.match(new RegExp(`(^|\\n)${sel.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`));
    assert.ok(m, `${sel} 규칙이 없어요`);
    const px = /font-size:\s*(\d+(?:\.\d+)?)px/.exec(m[2]);
    assert.ok(px, `${sel}에 font-size(px)가 없어요`);
    assert.ok(Number(px[1]) >= 13, `${sel}의 글씨가 ${px[1]}px예요`);
  }
});

// 판매 ① 계획 3D Task 4: 화면이 부르는 명령은 모두 src-tauri의 generate_handler!와 가짜 타우리에 있어요.
test('ui_calls_are_known: ui/inv의 call(\'inv_…\') 이름이 모두 등록돼 있어요', () => {
  const lib = readFileSync(join(APP, 'src-tauri/src/lib.rs'), 'utf8');
  const at = lib.indexOf('generate_handler![');
  assert.ok(at >= 0, 'generate_handler![');
  const handlers = lib.slice(at, lib.indexOf(']', at));
  const fake = readFileSync(join(APP, 'ui-test/fake-tauri.js'), 'utf8');
  const used = new Set();
  for (const f of readdirSync(INV).filter((x) => x.endsWith('.js'))) {
    for (const m of readFileSync(join(INV, f), 'utf8').matchAll(/call\('(inv_[a-z_]+)'/g)) used.add(m[1]);
  }
  assert.ok(used.size >= 40, `찾은 이름이 너무 적어요: ${used.size}`);
  for (const name of used) {
    assert.ok(new RegExp(`\\b${name}\\b`).test(handlers), `${name}: generate_handler!에 없어요`);
    assert.ok(new RegExp(`\\b${name}:`).test(fake), `${name}: fake-tauri.js에 없어요`);
  }
});

// 전체 점검 2차(APPSALES-6 · APPSALES-8 · SLIP-9 · SLIP-10 · UX-8 · UX-9 · UX-11): 앱 접수 칸의 자판 · 업데이트 안내 · 도우미 쓰기를
// 소스로 고정해요(움직임은 ui.e2e.cjs가 봐요).
test('slip_screen_wiring: 앱 접수 칸 — 숫자 자판 · 업데이트 안내 · 다듬기 · 저절로 고르기 · 보내는 중', () => {
  const slip = readFileSync(join(INV, 'slip.js'), 'utf8');
  const html = readFileSync(join(UI, 'index.html'), 'utf8');
  const UPDATE = '앱을 업데이트해 주세요. 구글 드라이브에서 새 굳폰재고 파일을 받아, 지우지 말고 그 위에 깔아 주세요';
  assert.ok(html.includes(`<p id="home-update" class="notice" hidden>${UPDATE}</p>`), '첫 화면 업데이트 안내에 받는 곳 · 까는 법');
  assert.ok(slip.includes(`'${UPDATE}'`), '접수 칸 업데이트 안내도 같은 글');
  assert.ok(slip.includes("SL.listsCode === 'app_too_old'"), '대리점 칸 아래 글이 연결 탓을 하지 않아요');
  assert.match(slip, /const DEFINITE = new Set\(\[[^\]]*'app_too_old'/, 'app_too_old는 서버가 받지 않았다고 분명히 답한 실패 그대로');
  assert.ok(slip.includes("f.kind === 'rrn' || f.id === 'deal.account'"), '주민번호 · 계좌는 숫자 자판');
  assert.ok(slip.includes("if (f.id === 'deal.serial') attrs.autocapitalize = 'characters';"), '일련번호는 대문자 자판');
  for (const need of ['F.cleanGroup(SL.cust)', "F.cleanGroup(SL.deal, ['note', 'memo'])", "F.typeFilter(f.id, v, SL.cust.kind === '법인')",
    'F.autoAgency(choices, obj[key], SL.agencyOff)', "SL.agencyOff = ev.target.value ? '' : F.autoAgency(choices, '')", 'agencyAuto',
    "'보내는 중이에요…'", 'F.nextSameLabel(label)']) {
    assert.ok(slip.includes(need), `slip.js: ${need}`);
  }
});

// 전체 점검 3차(SLIP-5 · UX-4): 앱 [접수]도 PC와 같은 미성년 물음을 하고, 문제 칸에 테두리를 그려요(움직임은 ui.e2e.cjs가 봐요).
test('slip_minor_ask_wiring: 앱 [접수]의 미성년 물음 · 문제 칸 테두리', () => {
  const slip = readFileSync(join(INV, 'slip.js'), 'utf8');
  const pc = readFileSync(join(APP, '../server/pc/view-slip.js'), 'utf8');
  const ask = pc.match(/const MINOR_ASK = '([^']+)';/)[1];
  assert.ok(slip.includes(`const MINOR_ASK = '${ask}';`), 'PC와 같은 물음 글');
  assert.ok(slip.includes('F.minorAsAdult(body.cust, todayKst(Date.now()))'), '주민번호로 미성년자인지 봐요(한국 날짜로)');
  assert.ok(slip.includes("await choose(MINOR_ASK, '그대로 접수', '구분 바꾸기')"), '물음의 두 단추');
  assert.ok(slip.includes("SL.cust.kind = '미성년자';"), '[구분 바꾸기]는 구분을 미성년자로');
  const css = readFileSync(join(UI, 'style.css'), 'utf8');
  assert.match(css, /\.slip \.slip-f \[aria-invalid="true"\] \{ border-color: var\(--error\); outline: 2px solid var\(--error\); \}/, '문제 칸 테두리');
});

// ── 판매 ① 안내서(켜는 날 · 직원 로그인 · 폰 [상담]) ──

function sales1Texts() {
  const { INVENTORY, screens } = stage2Texts();
  const guide = readFileSync(join(INVENTORY, 'docs/판매1-안내.md'), 'utf8');
  return { INVENTORY, guide, screens };
}

test('sales1_guide_buttons_exist: 판매 ① 안내서의 **[단추]**·칸 제목은 화면 글에 그대로 있어요', () => {
  const { guide, screens } = sales1Texts();
  const labels = [...guide.matchAll(/\*\*\[([^\]]+)\]\*\*/g)].map((m) => m[1]).filter((l) => l !== '이렇게');
  assert.ok(labels.length > 15, `단추가 너무 적어요: ${labels.length}`);
  for (const label of labels) {
    for (const part of label.split('→').map((x) => x.trim())) {
      assert.ok(screens.includes(part), `화면에 없는 단추: [${label}]`);
    }
  }
  // [자료] 탭 칸 제목(① 받기 · ② 달라진 것 · ③ 제로노트 주소 · ⑬ 파일로 넣기)
  for (const m of guide.matchAll(/\*\*([①②③⑬] [^*]+)\*\*/g)) {
    assert.ok(screens.includes(m[1]), `화면에 없는 칸 제목: ${m[1]}`);
  }
});

test('sales1_guide_facts: 안내서의 글은 화면·서버·출퇴근 글과 같아요', () => {
  const { INVENTORY, guide, screens } = sales1Texts();
  const attendance = readFileSync(join(INVENTORY, '../attendance/Code.gs'), 'utf8');
  const alert = attendance.match(/sales_fail: \{ t: '([^']+)'/)[1];
  assert.ok(guide.includes(`'${alert}'`), '받기 실패 알림 글');
  for (const said of ['성공', '일부 어제 자료', '받는 중이에요 · 3초마다 다시 봐요', '관리자 승인을 기다리고 있어요', '아직 받은 자료가 없어요', '매일 오전 9시 15분']) {
    assert.ok(guide.includes(said), `안내서에 없음: ${said}`);
    assert.ok(screens.includes(said), `화면에 없음: ${said}`);
  }
  assert.ok(screens.includes("const kind = device.kind === 'pc' ? '브라우저' : '폰';") && screens.includes("staff: '직원으로'"), '승인 줄 글');
  assert.ok(guide.includes("'브라우저 · 직원으로' 줄"), '승인 줄 글(안내서)');
});

test('sales1_guide_safe: 판매 ① 안내서에 진짜 주소·긴 숫자·개발 낱말이 없고 1단계 안내서에서 가요', () => {
  const { INVENTORY, guide } = sales1Texts();
  for (const bad of ['cargo', '터미널', '명령 프롬프트', 'update_key']) assert.ok(!guide.includes(bad), bad);
  assert.ok(!guide.toLowerCase().includes('powershell'));
  for (const m of guide.matchAll(/https?:\/\/([^\s/)\]`'":]+)/g)) {
    assert.ok(['127.0.0.1', 'inv.example.com', 'example.com'].includes(m[1]), m[0]);
  }
  assert.ok(!/\d{15}/.test(guide), '15자리 넘는 숫자');
  for (const rel of ['README.md', 'docs/1단계-앱-안내.md', 'docs/1단계-설치-안내.md', 'docs/2단계-안내.md']) {
    assert.ok(readFileSync(join(INVENTORY, rel), 'utf8').includes('판매1-안내.md'), `${rel}의 링크`);
  }
});

test('ui_guides_match_u4_screens: 안내서는 0.4.0 화면과 승인 기다림 알림을 말해요(화면 U5)', () => {
  const { INVENTORY, screens } = stage2Texts();
  const read = (rel) => readFileSync(join(INVENTORY, rel), 'utf8');
  const names = ['1단계-앱-안내.md', '2단계-안내.md', '판매1-안내.md', '1단계-설치-안내.md'];
  const guides = Object.fromEntries(names.map((n) => [n, read(`docs/${n}`)]));
  const all = Object.values(guides).join('\n');
  // 새 기기 승인 기다림 알림(출퇴근 device_wait)의 글을 1단계 앱 안내가 그대로 말해요.
  const t = read('../attendance/Code.gs').match(/device_wait: \{ t: '([^']+)'/)[1];
  assert.ok(guides['1단계-앱-안내.md'].includes(`'${t.replace('({name})', '(이름)')}'`), '승인 기다림 알림 글');
  // 앱 승인 기다림 화면이 말하는 PC 자리는 PC에 정말 있어요('기기 승인' 칸은 없어요).
  const html = read('app/ui/index.html');
  assert.ok(html.includes("PC [설정]의 '승인 기다림'에서 승인해 주세요"), '앱 승인 기다림 글');
  assert.ok(read('server/pc/view-settings.js').includes('`승인 기다림 ${list.length}`'), 'PC 승인 기다림 칸');
  assert.ok(!html.includes('기기 승인') && !all.includes('기기 승인'), "PC에 없는 '기기 승인'");
  // 화면 U1~U4의 단추는 안내서와 화면에 다 있어요.
  for (const label of ['이어 하기', '이어서 하기', '없는 것 다시 찾기', '찾은 것 알리기', '담기', '한 번에 복사', '다른 이름으로 로그인', '이 번호 처리', '최근 입고', '오늘', '견적 복사']) {
    assert.ok(all.includes(`**[${label}]**`), `안내서에 [${label}]`);
    assert.ok(screens.includes(label), `화면에 ${label}`);
  }
  // 판 번호: 깔 앱은 0.7.3(요금제 변경일 종이와 같게)이에요.
  assert.ok(guides['1단계-앱-안내.md'].includes('`굳폰재고-0.7.3-64비트(가게용).apk`'), '1단계 앱 설치 파일');
  assert.ok(guides['2단계-안내.md'].includes('`굳폰재고-0.7.3-64비트(가게용).apk`'), '2단계 앱 설치 파일');
  for (const old of ['굳폰재고-0.1.0-', '굳폰재고-0.2.0-', '굳폰재고-0.4.0-', '굳폰재고-0.5.0-', '굳폰재고-0.6.0-', '굳폰재고-0.6.1-', '굳폰재고-0.7.0-', '(서버 0.4.0 · 앱 0.4.0)', '지금 앱 0.4.0', '지금 앱 0.5.0', '· 앱 0.5.0)', '지금 앱 0.6.0', '· 앱 0.6.0)', '지금 앱 0.6.1', '· 앱 0.6.1)', '지금 앱 0.7.0', '· 앱 0.7.0)', '굳폰재고-0.7.1-', '지금 앱 0.7.1', '· 앱 0.7.1)', '굳폰재고-0.7.2-', '지금 앱 0.7.2', '· 앱 0.7.2)', '판 번호(0.1.0)', '(1단계, 0.1.0)', '(서버 0.3.0 · 앱 0.3.0)']) assert.ok(!all.includes(old), `옛 판: ${old}`);
  // 위쪽 탭은 이제 왼쪽 메뉴예요. 옛 PC 글이 남아 있지 않아요.
  for (const old of ['PC 위쪽', '위쪽 **[거래처]**', '위쪽 [거래처]', '위쪽 **[최근 확인]**', '위쪽 탭', '위쪽 **[자료]**', '위쪽 **[상담]**', 'PC 화면 위쪽', '`staged`', '[우리 매장 최근 입고]', '줄 제목을 누르면 번호 목록이 펼쳐져요', '사본과 다른 점 넷', '한동안 관리자로 열려 있어요']) {
    assert.ok(!all.includes(old), `옛 글: ${old}`);
  }
  assert.ok(guides['2단계-안내.md'].includes("'새 판 받아 둠(다시 켤 때 바뀌어요)'") && read('server/pc/logic.js').includes("staged: '새 판 받아 둠(다시 켤 때 바뀌어요)'"), '업데이트 줄 글');
});

test('ui_guides_outbox_zero_shown: 할 일 띠는 0건도 보여요 — 안내서가 "띠에 안 나와요"라고 하지 않아요(화면 U5 최종 검토)', () => {
  const { INVENTORY } = stage2Texts();
  const read = (rel) => readFileSync(join(INVENTORY, rel), 'utf8');
  // 첫 화면 '할 일' 띠의 [보내기 대기 n건]은 늘 보여요(index.html의 처음 글, app-extra.js homeTodo).
  assert.ok(read('app/ui/index.html').includes('>보내기 대기 0건</button>'), '띠의 처음 글');
  assert.ok(read('app/ui/inv/app-extra.js').includes("outbox: `${o.needs_fix ? '⚠ ' : ''}보내기 대기 ${waiting(s)}건`"), 'homeTodo 글');
  for (const rel of ['docs/1단계-앱-안내.md', 'docs/2단계-안내.md']) {
    const g = read(rel);
    assert.ok(!g.includes('띠에 안 나'), `${rel}: 0건도 띠에 보여요`);
    assert.ok(g.includes('`보내기 대기 0건`'), `${rel}: 0건이 된 모습을 화면 글 그대로`);
  }
});

// ── 판매 ② 접수 안내(계획 D Task 5) ──
function sales2Texts() {
  const { INVENTORY, screens } = stage2Texts();
  const guide = readFileSync(join(INVENTORY, 'docs/판매2-안내.md'), 'utf8');
  return { INVENTORY, guide, screens };
}

test('sales2_guide_pc_paths: 판매 ② 안내의 PC 길은 탭 이름과 칸 제목 그대로, 단추는 화면 글에 있어요', () => {
  const { INVENTORY, guide, screens } = sales2Texts();
  const PC = join(INVENTORY, 'server/pc');
  const pcText = readdirSync(PC).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(PC, f), 'utf8')).join('\n');
  const paths = [...guide.matchAll(/PC(?: 화면)?\s*\**\[([^\]]*→[^\]]*)\]/g)].map((m) => m[1]);
  assert.ok(paths.length >= 2, `안내에 PC 메뉴 길이 너무 적어요: ${paths.length}`);
  for (const p of paths) {
    const [tab, ...parts] = p.split('→').map((x) => x.trim());
    assert.ok(pcText.includes(`label: '${tab}'`), `PC 화면에 '${tab}' 탭이 없어요([${p}])`);
    // 칸 제목은 section('제목', …) 또는 section('id', '제목', …) 꼴이에요.
    for (const part of parts) assert.ok(pcText.includes(`section('${part}'`) || pcText.includes(`', '${part}', async`), `PC 화면에 '${part}' 칸이 없어요([${p}])`);
  }
  for (const want of ['설정 → ⑧ 판매 장부 연결', '자료 → ⑭ 장부 이름표']) assert.ok(paths.includes(want), `안내에 PC 길 [${want}]`);
  const labels = [...guide.matchAll(/\*\*\[([^\]]+)\]\*\*/g)].map((m) => m[1]).filter((l) => l !== '이렇게');
  assert.ok(labels.length > 12, `단추가 너무 적어요: ${labels.length}`);
  for (const label of labels) {
    for (const part of label.split('→').map((x) => x.trim())) assert.ok(screens.includes(part), `화면에 없는 단추: [${label}]`);
  }
  // 앱 [내 접수] 타일과 [상담] 아래 접수 단추를 말해요.
  for (const label of ['내 접수', '접수 확정', '일련번호 찍기', '다시 보내기', '새로 보기', '목록으로', '다시 넣기', '열쇠 다시 받기', '장부 목록 지금 받기']) {
    assert.ok(guide.includes(`**[${label}]**`), `안내에 [${label}]`);
  }
});

test('sales2_guide_facts: 판매 ② 안내의 글은 화면·서버 글과 같고, 고치기·취소가 없다고 말해요', () => {
  const { INVENTORY, guide } = sales2Texts();
  const read = (rel) => readFileSync(join(INVENTORY, rel), 'utf8');
  const fields = read('app/ui/inv/slip-fields.js');
  const errors = read('server/src/error.rs');
  const slip = read('app/ui/inv/slip.js');
  const logic = read('server/pc/logic.js');
  const said = [
    ['장부에 들어갔어요', fields], ['장부에 넣는 중이에요', fields], ['장부에 못 넣었어요. 개통실에 알려 주세요', fields],
    ['이미 접수된 일련번호예요. 개통실에 카톡으로 알려 주세요', errors], ['접수 열쇠가 없어요. 관리자에게 알려 주세요', errors],
    ['접수하면 고칠 수 없어요. 고칠 것은 개통실에 카톡으로 알려 주세요.', slip], ['서버에 연결된 뒤 접수할 수 있어요', slip],
    ['일련번호 바코드를 찍어 주세요', slip],
    ['판매 장부를 열 수 없어요. 출퇴근 스크립트 계정에 장부 편집 권한이 있어야 해요.', logic],
    ['판매사가 처음 입력한 기록이에요. 장부에서 고친 값과 다를 수 있어요.', read('app/ui/inv/myslips.js')],
  ];
  for (const [text, src] of said) {
    assert.ok(guide.includes(text), `안내서에 없음: ${text}`);
    assert.ok(src.includes(text), `화면·서버에 없음: ${text}`);
  }
  assert.ok(guide.includes("'★굳폰' 시트의 '굳폰' 탭"), '들어가는 자리');
  for (const bad of ['[고치기]', '[취소]', '[접수 취소]', '[수정]']) assert.ok(!guide.includes(bad), `없는 단추: ${bad}`);
});

test('sales2_guide_safe: 판매 ② 안내서에 진짜 주소·긴 숫자·개발 낱말이 없고 다른 안내에서 가요', () => {
  const { INVENTORY, guide } = sales2Texts();
  for (const bad of ['cargo', '터미널', '명령 프롬프트', 'update_key']) assert.ok(!guide.includes(bad), bad);
  assert.ok(!guide.toLowerCase().includes('powershell'));
  for (const m of guide.matchAll(/https?:\/\/([^\s/)\]`'":]+)/g)) {
    assert.ok(['127.0.0.1', 'inv.example.com', 'example.com'].includes(m[1]), m[0]);
  }
  assert.ok(!/\d{15}/.test(guide), '15자리 넘는 숫자');
  assert.ok(!/docs\.google\.com|spreadsheets\/d\//.test(guide), '장부 링크');
  for (const rel of ['README.md', 'docs/판매1-안내.md', 'docs/1단계-설치-안내.md']) {
    assert.ok(readFileSync(join(INVENTORY, rel), 'utf8').includes('판매2-안내.md'), `${rel}의 링크`);
  }
});
