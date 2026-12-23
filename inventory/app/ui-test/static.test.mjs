// 화면 파일 글 검사(node --test, 패키지 없음): 새 화면 코드가 글을 HTML로 넣지 않고, index.html에 인라인 스크립트·스타일·이벤트 속성이 없고,
// 시험 파일이 ui/(APK에 들어가는 폴더)에 없는지 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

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

/** index.html에서 `<main id="…">` 한 화면의 글. */
function mainBlock(html, id) {
  const at = html.indexOf(`<main id="${id}"`);
  assert.ok(at >= 0, `index.html에 ${id} 화면이 없어요`);
  return html.slice(at, html.indexOf('</main>', at));
}

test('intake_can_go_back: 입고 2/3에서 1/3으로 돌아가고, 폰 하나를 빼고, 입고를 버릴 수 있어요', () => {
  const html = readFileSync(join(UI, 'index.html'), 'utf8');
  const two = mainBlock(html, 'inv-intake2');
  assert.ok(two.includes('<button id="btn-back-1" class="link">← 1/3으로</button>'), '2/3에 [← 1/3으로]');
  assert.ok(two.includes('<button id="btn-intake-drop2" class="link">이 입고 버리기</button>'), '2/3에 [이 입고 버리기]');
  const one = mainBlock(html, 'inv-intake1');
  assert.match(one, /<button id="btn-to-2"[^>]*\shidden>2\/3으로<\/button>/, '1/3에 숨겨 둔 [2/3으로]');
  const js = readFileSync(join(INV, 'intake.js'), 'utf8');
  for (const id of ['btn-back-1', 'btn-intake-drop2', 'btn-to-2']) assert.ok(js.includes(`$('${id}')`), `intake.js가 ${id}를 잇지 않아요`);
  assert.ok(js.includes("'이 폰 빼기'"), '카드의 [이 폰 빼기]');
  // 카드 목록에는 0단계 카드 단추(app.js cardClick)도 걸려 있어요. 같은 class를 쓰면 그 일이 같이 일어나요.
  const cls = /class: '([^']*)'[^\n]*'이 폰 빼기'/.exec(js);
  assert.ok(cls, '[이 폰 빼기]의 class');
  for (const taken of ['drop', 'fix', 'save', 'cancel', 'only', 'reject', 'chip']) {
    assert.ok(!cls[1].split(' ').includes(taken), `[이 폰 빼기]의 class에 0단계 카드 단추 이름 ${taken}`);
  }
  // 몇 대 왔나요: 화면 1/3과 [등록](Rust)이 같은 범위·같은 글이에요.
  const range = '몇 대 왔는지는 1~9999로 넣어 주세요';
  assert.ok(js.includes(range), 'intake.js의 1~9999 글');
  assert.ok(readFileSync(join(APP, 'client/src/register.rs'), 'utf8').includes(range), 'register.rs의 1~9999 글');
});

// 라벨을 못 읽은 상자의 이름은 상품 바코드로 얻은 것(같은 바코드의 옆 상자 · 이름표)이라, 서버가 그 이름으로 그 바코드를 의심하면 안 돼요. 초안에 출처까지 적어야
// Rust(draft.rs unit_of)가 그렇다고 보내요.
test('intake_says_where_the_name_came_from: 보이는 이름과 함께 무엇으로 얻었는지도 초안에 적어요(NAMEEND-2)', async () => {
  const js = readFileSync(join(INV, 'intake.js'), 'utf8');
  const at = js.indexOf('async function saveShown()');
  assert.ok(at >= 0, 'intake.js의 saveShown');
  const fn = js.slice(at, js.indexOf('\n}\n', at) + 3);
  const name = { model: '아이폰 17', colour: '실버', capacity: '256GB' };
  const said = { a: { name, from: 'gtin', text: '아이폰 17' }, b: { name, from: 'own' }, c: { name: null, from: 'paste', text: '17프로' } };
  const draft = { phones: ['a', 'b', 'c'].map((phone) => ({ phone })), label_keys: [], label_marks: {} };
  const ctx = { draft, gp0: () => ({ nameOf: (phone) => said[phone] }), save: async () => true, show2: () => {} };
  await vm.runInNewContext(`${fn}; saveShown()`, ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(draft.phones.map((dp) => dp.shown))), [{ ...name, from: 'gtin' }, { ...name, from: 'own' }, null]);
});

test('intake_guide_names_ways_out: 안내서 입고 2/3 절이 한 대 빼기 · 1/3으로 돌아가기 · 입고 버리기를 화면 글 그대로 알려 줘요(APPSTOCK-1)', () => {
  const guide = readFileSync(join(APP, '..', 'docs/1단계-앱-안내.md'), 'utf8');
  const from = guide.indexOf('\n**입고 2/3');
  const to = guide.indexOf('\n**입고 3/3');
  assert.ok(from >= 0 && to > from, '안내의 입고 2/3 절');
  const two = guide.slice(from, to);
  const html = readFileSync(join(UI, 'index.html'), 'utf8');
  const one = mainBlock(html, 'inv-intake1');
  const screen2 = mainBlock(html, 'inv-intake2');
  const js = readFileSync(join(INV, 'intake.js'), 'utf8');
  // 안내의 **[단추]**는 화면의 그 자리에 같은 글로 있어요.
  const buttons = [
    ['이 폰 빼기', js.includes("'이 폰 빼기')")],
    ['← 1/3으로', screen2.includes('>← 1/3으로</button>')],
    ['2/3으로', one.includes('>2/3으로</button>')],
    ['이 입고 버리기', one.includes('>이 입고 버리기</button>') && screen2.includes('>이 입고 버리기</button>')],
  ];
  for (const [label, onScreen] of buttons) {
    assert.ok(onScreen, `화면에 [${label}]가 없어요`);
    assert.ok(two.includes(`**[${label}]**`), `안내 입고 2/3 절에 [${label}]가 없어요`);
  }
  const line = (label) => two.split('\n').find((l) => l.includes(`**[${label}]**`)) || '';
  // 묻는 횟수도 화면과 같아요: 한 대 빼기는 한 번, 입고 버리기는 두 번(찍은 폰 목록도 지워져요).
  assert.ok(js.includes('confirmOnce(`${number} · 이 폰을 입고에서 뺄까요?`)'), '화면: [이 폰 빼기]는 한 번 물어요');
  assert.ok(line('이 폰 빼기').includes('한 번 물어요'), `안내: [이 폰 빼기]는 한 번 물어요: ${line('이 폰 빼기').trim()}`);
  assert.ok(js.includes("confirmTwice('만들던 입고를 버려요. 찍은 폰 목록도 지워져요')"), '화면: [이 입고 버리기]는 두 번 물어요');
  assert.ok(line('이 입고 버리기').includes('두 번 물어요') && line('이 입고 버리기').includes('찍은 폰 목록도 지워져요'),
    `안내: [이 입고 버리기]는 두 번 묻고 찍은 폰 목록도 지워요: ${line('이 입고 버리기').trim()}`);
  // 1/3으로 돌아가도 찍은 폰은 남아요. [2/3으로]는 찍은 폰이 있을 때만 보이고, 다시 찍지 않고 넘어가요.
  assert.ok(js.includes("$('btn-to-2').hidden = !d.phones.length;"), '화면: [2/3으로]는 찍은 폰이 있을 때만');
  assert.ok(line('← 1/3으로').includes('**[2/3으로]**') && line('← 1/3으로').includes('찍은 폰은 그대로'),
    `안내: 1/3으로 돌아가 고친 뒤 [2/3으로], 찍은 폰은 그대로: ${line('← 1/3으로').trim()}`);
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
  // DOCS-8: 0단계 시험은 이제 재고 앱 안의 [그냥 찍기(0단계 시험)]예요. 예전 시험 앱(0.0.15 · 0.0.13)을 깔라고 읽히지 않게
  // 맨 위에서 지금 깔 앱(타우리 설정의 판 번호)을 말하고, 직원이 모르는 'Claude 채팅'으로 보내라고 하지 않아요.
  const now = JSON.parse(read('app/src-tauri/tauri.conf.json')).version;
  const top = stage0.split('\n').slice(0, 15).join('\n');
  assert.ok(top.includes(`재고 앱 ${now}`), `0단계-시험-안내.md 맨 위(15줄 안)에 '재고 앱 ${now}'`);
  assert.ok(top.includes('**[그냥 찍기(0단계 시험)]**가 이 화면이에요'), '0단계-시험-안내.md 맨 위의 [그냥 찍기(0단계 시험)]');
  assert.ok(top.includes('(1단계-앱-안내.md)'), '0단계-시험-안내.md 맨 위에서 재고 앱 안내로 가는 길');
  assert.ok(stage0.includes(`\n## 1. 설치 (예전 기록 · 지금은 재고 앱 ${now}`), '0단계-시험-안내.md 1절 제목');
  assert.ok(!stage0.includes('Claude'), "0단계-시험-안내.md에 'Claude'");
  assert.ok(stage0.includes('보내기 대기가 남아 있으면 앱을 지우지 마세요'), '0단계-시험-안내.md의 지우지 말기');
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

/**
 * 안내서와 화면을 같이 봐요(설치 전 최종 고치기 두 번째 DOC3A). `rows`는 [번호, 화면 글이 든 파일, 화면 글, 안내에서 줄을 찾는 글, 그 줄에 있어야 할 글들].
 * 화면 글이 코드에서 없어지면 그 자리에서, 안내에 빠진 글은 모아서 한꺼번에 떨어져요.
 */
function guideFollows(guide, rows) {
  const missing = [];
  for (const [id, file, shown, find, words] of rows) {
    assert.ok(readFileSync(join(APP, '..', file), 'utf8').includes(shown), `${id}: ${file}에 '${shown}'이 없어요`);
    const line = guide.split('\n').find((l) => l.includes(find)) || '';
    for (const w of [find, ...words]) if (!line.includes(w)) missing.push(`${id}: ${w}`);
  }
  assert.equal(missing.join('\n'), '', '안내서가 지금 화면과 달라요');
}

test('app_guide_follows_second_final_fixes: 최종 고치기에서 바뀐 앱 글과 할 일이 안내에 있어요', () => {
  const guide = readFileSync(join(APP, '..', 'docs/1단계-앱-안내.md'), 'utf8');
  guideFollows(guide, [
    // 다른 사람 폰에 로그인했을 때의 글(이름 자리만 ○○).
    ['SRVCORE-1', 'server/src/error.rs', "이 폰은 {이름} 님 폰으로 등록돼 있어요. 이름이나 폰 주인이 바뀌었으면 관리자에게 PC [설정]에서 이 폰을 [해제]해 달라고 하고, 같이 쓰는 폰이면 '공용 폰'으로 바꿔 달라고 해 주세요",
      "이 폰은 ○○ 님 폰으로 등록돼 있어요. 이름이나 폰 주인이 바뀌었으면 관리자에게 PC [설정]에서 이 폰을 [해제]해 달라고 하고, 같이 쓰는 폰이면 '공용 폰'으로 바꿔 달라고 해 주세요", []],
    // 로그인이 저절로 끝난 까닭.
    ['APPSTOCK-10', 'app/ui/inv/main.js', '로그인이 끝났어요. 다시 로그인해 주세요.', '로그인이 끝났어요. 다시 로그인해 주세요.', ['찍던 목록과 보내기 대기는 남아 있어요']],
    // 공용 폰의 [받을 이동].
    ['APPCLIENT-1', 'app/ui/inv/moves.js', '받을 이동을 볼 사람의 이름과 비밀번호를 넣어 주세요', '받을 이동을 볼 사람의 이름과 비밀번호를 넣어 주세요', ['**[받을 이동]**']],
    // 아직 한 대도 안 찍은 입고: 적던 값은 남아요.
    ['APPSTOCK-7', 'app/ui/inv/intake.js', 'keepStep1(e.target.id)', '아직 한 대도 안 찍었으면', ["'하던 일'", '**[입고]**', '적던 값', '**[이 입고 버리기]**']],
    // 손으로 넣은 번호의 라벨 사진: 채우는 차례가 화면 글과 같아요.
    ['APPSCAN-1', 'app/client/src/register.rs', '손으로 넣은 번호는 라벨 사진이 있어야 해요. [← 2/3으로] → [더 찍기] → 라벨을 네모에 맞추고 [직접 넣기]로 같은 번호를 한 번 더 넣어 주세요',
      '손으로 넣은 번호는 라벨 사진이 있어야 해요', ['**[← 2/3으로]**', '**[더 찍기]**', '네모에 맞추고', '**[직접 넣기]**', '한 번 더']],
    // 옆 상자의 상품 바코드가 붙은 폰: 그 카드가 맨 위로 오고, 그 박스만 다시 비추면 바뀌어요(client t05_draft).
    ['KOT3-3', 'server/src/intake/judge.rs', '옆 상자의 상품 바코드가 붙은 것 같아요. 그 상자만 따로 비춰 주세요', '옆 상자의 상품 바코드가 붙은 것 같아요. 그 상자만 따로 비춰 주세요',
      ['**[더 찍기]**', '그 박스 하나만', '그래도 그대로면 그냥 등록해요']],
    ['KOT3-3', 'app/ui/inv/intake.js', '|| asksAgain(units.get(unitKey(dp)))', '고칠 것이 있는 카드가 맨 위에 와요', []],
    // 3/3 요약의 위치(다르면 1/3으로), 모르는 위치(1/3의 위치 줄을 봐요), 출근 전(제때 온 입고는 서버가 '출근부터 찍어 주세요'로 돌려보내요), 어제 찍기 시작한 입고.
    ['APPSTOCK-3', 'app/ui/inv/intake.js', '`위치: ${placeName()}`', "'위치: 매장 이름'", ['[등록]하기 전에', '**[← 2/3으로]**', '**[← 1/3으로]**', '**[매장이 달라요]**']],
    ['APPSTOCK-3', 'app/ui/inv/intake.js', "return '근무 위치를 몰라요'", "'위치: 근무 위치를 몰라요'", ['**[← 2/3으로]** → **[← 1/3으로]**', '위치와 사유']],
    ['APPSTOCK-3', 'server/src/error.rs', '"출근부터 찍어 주세요"', "'출근부터 찍어 주세요'", ['출퇴근 앱에서 출근을 찍']],
    ['APPSTOCK-3', 'app/ui/inv/intake.js', '에 찍기 시작한 입고예요', '에 찍기 시작한 입고예요', ['노란']],
    // 앱이 예전 판이면 연결돼도 못 보내요.
    ['APPSTOCK-9', 'app/ui/inv/intake.js', '보내기 대기에 넣었어요. 앱을 업데이트하면 보내요', '보내기 대기에 넣었어요. 앱을 업데이트하면 보내요', ['예전 판', '그 위에']],
    // 라벨 사진이 빠진 폰.
    ['NEWEYE-4', 'app/ui/inv/intake.js', '대는 라벨 사진이 빠졌어요(폰에서 읽거나 저장하지 못했어요). 저장 공간을 확인해 주세요', '대는 라벨 사진이 빠졌어요', ['저장 공간']],
    // 서버 주소: 받은 주소를 그대로 붙여 넣어도 돼요.
    ['TEXT-7', 'app/client/src/address.rs', "split(['/', '?', '#'])", '- **서버 주소**', ['붙여 넣어도 돼요', '`/pc`']],
  ]);
  const html = readFileSync(join(UI, 'index.html'), 'utf8');
  for (const b of ['← 2/3으로', '← 1/3으로', '매장이 달라요']) assert.ok(html.includes(`>${b}</button>`), `화면의 [${b}]`);
});

test('stage0_guide_follows_second_final_fixes: 찍는 화면 · 사진 화면에서 바뀐 것이 0단계 시험 안내에 있어요', () => {
  const guide = readFileSync(join(APP, '..', 'docs/0단계-시험-안내.md'), 'utf8');
  const JAVA = 'app/plugins/boxscan/android/src/main/java';
  guideFollows(guide, [
    // 사진을 다 읽기 전에 [완료].
    ['APPSCAN-4', `${JAVA}/PhotoImportActivity.kt`, '장을 읽는 중이에요. 지금 끝내면 그 사진은 결과에 없어요', '장을 읽는 중이에요. 지금 끝내면 그 사진은 결과에 없어요', ['**[완료]**', '**[더 기다리기]**', '○대 찾았어요']],
    // 직접 넣은 번호를 고치면 사진 아래에 한 줄이 더 적혀요.
    ['0단계', `${JAVA}/LiveScanActivity.kt`, '"고쳐 넣음 · ', '"고쳐 넣음"', ['[고치기]', '한 줄 더']],
    // 글씨 읽기를 못 쓰는 동안: 한꺼번에 초록이 되지 않고, 목록에 들어간 것부터 한 대씩이에요.
    ['0단계', `${JAVA}/LiveScanActivity.kt`, '1초 쉬어요', '글씨 읽기를 못 쓰는 동안은', ['한꺼번에 비추면', '들어간 것부터 한 대씩 초록']],
  ]);
  const kt = readFileSync(join(APP, 'plugins/boxscan/android/src/main/java/PhotoImportActivity.kt'), 'utf8');
  assert.ok(kt.includes('"더 기다리기"') && kt.includes('"지금 끝내기"') && kt.includes('button("완료"'), '사진 화면의 단추');
  assert.ok(readFileSync(join(APP, 'plugins/boxscan/android/src/main/java/ImportMath.kt'), 'utf8').includes('대 찾았어요"'), '사진마다 나오는 글');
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

// 설치 전 최종 점검(ANDREAL-1 · 6): 갤럭시의 '보안 위험 자동 차단'이 켜져 있으면 '이 출처 허용'까지 가지 못해요. 그래서 그보다 앞에
// 말해요. Play 프로텍트가 [앱 검사]를 보일 때 누를 것과 누르지 않을 것도 말해요.
test('app_guide_galaxy_install: 갤럭시 보안 위험 자동 차단 · Play 프로텍트에서 무엇을 누르는지 알려 줘요', () => {
  const INVENTORY = join(APP, '..');
  const guide = readFileSync(join(INVENTORY, 'docs/1단계-앱-안내.md'), 'utf8');
  const one = guide.slice(guide.indexOf('## 1. 설치'), guide.indexOf('## 2.'));
  assert.ok(one.length > 100, '1절');
  const block = one.indexOf('보안 위험 자동 차단');
  assert.ok(block >= 0 && block < one.indexOf('이 출처 허용'), "'이 출처 허용'보다 먼저");
  assert.ok(one.includes('설치가 끝나면 다시 켜요'), '끈 것은 다시 켜요');
  assert.ok(one.includes('앱을 새 판으로 올릴 때도 같아요'));
  assert.ok(one.includes('**[앱 검사]**') && /\*\*\[앱 설치 안함\]\*\*은 누르지 않아요/.test(one), 'Play 프로텍트');
  const two = readFileSync(join(INVENTORY, 'docs/2단계-안내.md'), 'utf8');
  const app = two.split('\n').find((l) => l.startsWith('2. **앱**'));
  assert.ok(app.includes('보안 위험 자동 차단') && app.includes('(1단계-앱-안내.md)'), app);
});

// 설치 전 최종 점검(PCADMIN-3 · SRVCORE-1): 여럿이 쓰는 폰에 비밀번호를 남기지 않아요. 이름을 바꾼 직원은 폰 줄을 풀어야 새 이름으로
// 들어가요. 순서와 단추 이름이 PC 화면 그대로예요.
test('app_guide_password_and_rename: 비밀번호를 폰에 저장하지 않고, 이름을 바꾼 직원의 폰은 이 차례로 풀어요', () => {
  const INVENTORY = join(APP, '..');
  const guide = readFileSync(join(INVENTORY, 'docs/1단계-앱-안내.md'), 'utf8');
  assert.ok(guide.includes('폰이 비밀번호를 저장할지 물으면 저장하지 않아요'));
  const line = guide.split('\n').find((l) => l.includes('**[이름 바꾸기]**'));
  assert.ok(line, '이름을 바꿨을 때');
  const at = (w) => { const i = line.indexOf(w); assert.ok(i >= 0, `${w}: ${line}`); return i; };
  assert.ok(at('**[명단 새로 받기]**') < at('**[저장]**') && at('**[저장]**') < at('**[해제]**'), '차례');
  const pc = readFileSync(join(INVENTORY, 'server/pc/view-settings.js'), 'utf8');
  for (const w of ['명단 새로 받기', '① 개통실 사람', '⑥ 폰 · 브라우저', '해제']) assert.ok(pc.includes(w), `PC 화면: ${w}`);
});

test('stage2_guide_buttons_exist: 안내서의 **[단추]**는 화면 글에 그대로 있어요', () => {
  const { guide, screens } = stage2Texts();
  // '[이렇게]'는 안내 첫머리의 표기 설명이에요.
  const labels = [...guide.matchAll(/\*\*\[([^\]]+)\]\*\*/g)].map((m) => m[1]).filter((l) => l !== '이렇게');
  assert.ok(labels.length > 30, `단추가 너무 적어요: ${labels.length}`);
  for (const label of labels) {
    for (const part of label.split('→').map((x) => x.trim())) {
      // 안내의 'n건' · 'n대' · 'n개'는 화면 코드에서 수가 들어가는 자리(`${n}건`)예요(화면 U4 강제 로그아웃 단추, [입고하기]의 [이번만 n대]).
      const coded = part.replace(/(^|\s)n(?=[건대개])/g, '$1${n}');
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
  // 0.4.0부터 앱 파일 이름은 `굳폰재고-<판>-64비트(가게용).apk`예요(화면 U5). 지금 판은 0.7.5(설치 전 점검 · 붙여넣기 입고)예요.
  const app = one.indexOf('-0.7.5-');
  const min = one.indexOf('③ 최소 앱 버전');
  assert.ok(server >= 0 && app > server && min > app, `차례: 서버 ${server} · 앱 ${app} · 최소 ${min}`);
  // 7차 점검 VER-2: '건너뛰기'는 2단계로 넘어갈 때만이에요. 예전 판에서 새 판으로 올릴 때(이번처럼)는 늘 1~3번을 다 해요.
  // 건너뛰라는 말이 남으면 0.7.1 뒤 판으로 처음 깐 매장이 이번 업데이트에서 서버 · 앱을 건너뛰고 ③만 바꿔 폰이 멈춰요.
  assert.ok(!one.includes('1번·2번을 건너뛰고'), '1절에 1번·2번을 건너뛰라는 말이 남았어요');
  // 새 눈 재확인 stage2-two-1to3: 바로 앞 문장의 출퇴근 쪽 1~3번과 헷갈리지 않게 '아래 1~3번(서버 → 앱 → 최소 앱 버전)'이라고 적어요.
  assert.ok(/새 판이 나오면\([^)]*예전 판에서 올릴 때\) 늘 아래 1~3번\(서버 → 앱 → 최소 앱 버전\)을 모두 이 차례로 해요/.test(one), '1절에 새 판이면 1~3번을 모두 한다는 말');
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
    ['조사 중에 바뀜이 붙은 폰은 찍은 뒤에 팔리거나 옮겨진 폰이에요. 처리하지 않아도 돼요', 'app/client/src/stocktake.rs'],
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

test('stage2_guide_follows_second_final_fixes: 최종 고치기에서 바뀐 글과 할 일이 2단계 안내에 있어요', () => {
  const { guide } = stage2Texts();
  guideFollows(guide, [
    // 새 앱을 깔기 전에: 하던 재고조사의 답을 못 받은 채 새 앱으로 바뀌면 앞 조사를 이어 갈 수 없어요.
    ['2단계-새앱전-재고조사', 'app/ui/inv/app-extra.js', '`재고조사 ${n}대`', '깔기 전에 하던 재고조사', ["'하던 일'", '**[끝내기]**', '**[버리기]**']],
    // 개통실은 여러 매장의 재고를 한 번에 찍을 수 있어서 위치마다 줄이 나뉘어요.
    ['SRVSTOCK-2', 'app/client/src/act.rs', '"{} 재고 {n}대"', '| 우리 매장 재고 |', ['개통실은 위치마다 줄이 나뉘어요']],
    // 공용 폰: 한 줄을 처리하면 나머지 줄은 이름을 다시 물어요. [받을 이동]도 이름부터 물어요.
    ['RACE-1', 'app/ui/inv/act.js', "'이름 넣고 처리'", '- **공용 폰**은 줄마다', ['줄이 둘로 나뉘면 한 줄씩', '나머지 줄은 다시']],
    ['APPCLIENT-1', 'app/ui/inv/moves.js', '받을 이동을 볼 사람의 이름과 비밀번호를 넣어 주세요', '- **[받을 이동]**', ['공용 폰', '이름과 비밀번호']],
    // 답을 못 받은 재고조사.
    ['SRVSTOCK-1', 'app/client/src/stocktake.rs', 'fn renew_if_sent', '답을 못 받은 뒤에 더 찍', ['새 조사로 들어가', 'PC [재고조사]에 따로']],
    // 모델별 입고가: Enter도 [넣기], 안 넣고 [확인]하면 물어요.
    ['HANDOFFICE', 'server/pc/view-batch.js', '모델별 입고가에 적은 값을 아직 안 넣었어요. 그대로 확인할까요?', '모델별 입고가에 적은 값을 아직 안 넣었어요. 그대로 확인할까요?', ['**Enter**', '**[넣기]**']],
    // 엑셀을 거치며 앞의 0이 빠진 번호.
    ['PCSTOCK-7', 'server/pc/view-lookup.js', '찾지 못했어요. 갤럭시 번호는 7자리예요. 엑셀에서 앞의 0이 빠졌는지 봐요', '찾지 못했어요. 갤럭시 번호는 7자리예요. 엑셀에서 앞의 0이 빠졌는지 봐요', ['**[번호 찾기]**', '앞에 0을 붙여']],
    ['PCSTOCK-7', 'server/pc/view-cost.js', '못 찾음 · 앞의 0이 빠졌을 수 있어요', '못 찾음 · 앞의 0이 빠졌을 수 있어요', ['[원가 대기]']],
    // 받은 파일과 목록이 다를 때의 단추, 폰클에 넣은 뒤에 다시 확인한 묶음.
    ['SRVOFFICE-1', 'server/pc/view-list.js', '`받은 파일의 ${mine.length}묶음 폰클에 넣었어요`', "'받은 파일의 n묶음 폰클에 넣었어요'", ["'나머지 m묶음은 받은 파일에 없어요'"]],
    ['SRVOFFICE-1', 'server/pc/view-list.js', '`나머지 ${left}묶음은 받은 파일에 없어요`', "'나머지 m묶음은 받은 파일에 없어요'", ['**[이 목록 대량입고 파일]**']],
    ['SRVOFFICE-1', 'server/pc/intake-extra.js', '폰클에 넣은 뒤에 다시 확인한 묶음이에요. 이번에 확인한 폰만 폰클에 따로 넣거나 고쳐 주세요', '폰클에 넣은 뒤에 다시 확인한 묶음이에요', ['이번에 확인한 폰만', '**[표시 지우기]**', '**[폰클에 넣었어요]**']],
  ]);
  const batch = readFileSync(join(APP, '..', 'server/pc/view-batch.js'), 'utf8');
  assert.ok(batch.includes("mc.parentNode.querySelector('.mc-apply').click();"), 'PC: 모델별 입고가의 Enter');
});

test('wrong_sale_says_what_to_do: 잘못 누른 판매는 관리자가 PC [나감 취소]로 되돌린다고 화면과 안내가 말해요(APPSTOCK-5)', () => {
  const { INVENTORY, guide } = stage2Texts();
  const read = (rel) => readFileSync(join(INVENTORY, rel), 'utf8');
  // 안내: '이미 나간 폰' 줄에 있어요.
  const row = guide.split('\n').find((l) => l.startsWith('| 이미 나간 폰 |'));
  assert.ok(row, "안내의 '이미 나간 폰' 줄");
  assert.ok(row.includes('잘못 누른 판매는 관리자가 PC [나감 취소]로 되돌려요'), row);
  // 화면: 판매를 처리한 줄에 다음 할 일 한 줄. 그 단추는 PC에 정말 있고 관리자만 봐요.
  assert.ok(read('app/ui/inv/act.js').includes("'잘못 눌렀으면 관리자에게 PC [번호 찾기]의 [나감 취소]를 부탁해 주세요'"), 'act.js의 다음 할 일 글');
  const logic = read('server/pc/logic.js');
  assert.ok(logic.includes("label: '번호 찾기'"), 'PC [번호 찾기] 탭');
  assert.ok(logic.includes("role === 'admin') out.push({ id: 'cancel_out', label: '나감 취소' })"), 'PC [나감 취소]는 관리자만');
  // 같은 잘못에 다른 길을 알려 주지 않아요: [철회 재입고]의 사유 단추에 '잘못 판매'가 없어요(점검 MSEAMAPP-5 · MFLOWAPP-1).
  const revive = read('app/ui/inv/app-extra.js').split('\n').find((l) => l.trim().startsWith('revive:'));
  assert.ok(revive, 'app-extra.js의 revive 사유 줄');
  assert.ok(!revive.includes('잘못 판매'), revive);
});

test('stocktake_one_phone_per_store: 재고조사는 한 매장을 한 폰으로 끝까지 찍는다고 화면과 안내가 말해요(APPSTOCK-4)', () => {
  const { guide } = stage2Texts();
  const words = '한 매장은 한 폰으로 끝까지 찍어요. 두 폰으로 나눠 찍으면 서로 없는 것으로 나와요.';
  // 화면: 위치 칸 바로 아래에 늘 보여요.
  const screen = mainBlock(readFileSync(join(UI, 'index.html'), 'utf8'), 'inv-stocktake');
  const at = screen.indexOf(`<p class="small muted">${words}</p>`);
  assert.ok(at >= 0, '재고조사 화면의 한 폰 안내');
  assert.ok(at > screen.indexOf('id="stocktake-place"') && at < screen.indexOf('id="stocktake-supplier"'), '위치 칸 바로 아래');
  // 안내: 4절에 같은 글과, 이미 나눠 찍었을 때 하는 일.
  const from = guide.indexOf('## 4. 앱: 재고조사');
  assert.ok(from >= 0, '안내의 재고조사 절');
  const four = guide.slice(from, guide.indexOf('\n## ', from + 1));
  assert.ok(four.includes(words), '안내 4절의 한 폰 안내');
  assert.ok(four.includes('[없는 것 다시 찾기]로 나머지 박스'), '안내 4절의 이미 나눠 찍었을 때');
});

test('stocktake_place_can_be_fixed: 재고조사 위치는 찍은 뒤에도 다시 고르고, [끝내기] 물음이 매장을 말해요(APPSTOCK-9)', () => {
  const { guide } = stage2Texts();
  const js = readFileSync(join(UI, 'inv/stocktake.js'), 'utf8');
  // 화면: 조사 중에 고르기를 잠그지 않고, 다시 고르면 초안의 위치·거래처만 바꿔요. 물음은 매장 이름으로 시작해요.
  assert.ok(!js.includes('.disabled = has'), '조사 중에 위치·거래처를 잠가요');
  assert.ok(js.includes("call('inv_stocktake_set_place', { placeId: place, supplierId: sv ? Number(sv) : null })"), '다시 고른 위치를 초안에 적어요');
  assert.ok(js.includes('`${where}찍은 ${n}대로 재고조사를 끝낼까요?`'), '[끝내기] 물음의 매장 이름');
  assert.ok(js.includes("h('option', { value: '' }, '위치를 골라 주세요')"), '근무 매장을 모를 때의 빈 칸');
  // 안내 4절: 같은 말.
  const from = guide.indexOf('## 4. 앱: 재고조사');
  const four = guide.slice(from, guide.indexOf('\n## ', from + 1));
  assert.ok(four.includes('"A 매장 · 찍은 n대로 재고조사를 끝낼까요?"'), '안내 4절의 [끝내기] 물음');
  assert.ok(!four.includes('→ "찍은 n대로 재고조사를 끝낼까요?"'), '안내 4절에 예전 물음이 남았어요');
  assert.ok(four.includes("'위치를 골라 주세요'") && four.includes('다시 고르면 돼요(찍은 번호는 그대로예요)'), '안내 4절의 위치 다시 고르기');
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
// 붙여넣기: 붙여 넣은 글을 읽는 paste-read.js와 접수의 손님 글을 나누는 customer-split.js도 같은 바이트 순수 파일이에요.
const SHARED = ['sales-calc.js', 'sales-text.js', 'consult-fields.js', 'consult-extra.js', 'slip-fields.js', 'price-calc.js', 'paste-read.js', 'customer-split.js'];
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

// 약속문서(DOC3A): 붙여넣기 설계 2장에 적은 함수 · 답의 칸 · 못 읽은 까닭이 실제 파일(paste-read.js)과 같아요.
test('paste_design_ch2_matches_reader: 붙여넣기 설계 2장이 paste-read.js와 같은 말을 해요', async () => {
  const doc = readFileSync(join(APP, '..', '..', 'docs/superpowers/specs/2026-12-23-paste-intake-design.md'), 'utf8');
  const two = doc.slice(doc.indexOf('\n## 2. '), doc.indexOf('\n## 3. '));
  const reader = await import('../ui/inv/paste-read.js');
  const named = [...new Set([...two.matchAll(/`([a-zA-Z]+)\(/g)].map((m) => m[1]))];
  for (const f of ['readStock', 'scan', 'pair', 'numbersIn', 'oneNumber', 'splitCustomer']) assert.ok(named.includes(f), `설계 2장에 ${f}가 없어요`);
  for (const f of named) assert.equal(typeof reader[f], 'function', `paste-read.js에 ${f}가 없어요`);
  const cells = (re) => (two.match(re) || ['', ''])[1].split(',').map((c) => c.trim().replace('[]', '')).sort();
  const got = reader.readStock('UIP17PR-256 실버 QW3RT5YU8P');
  assert.deepEqual(cells(/`readStock\([^`]*`[^`]*`\{([^}]*)\}`/), Object.keys(got).sort());
  assert.deepEqual(cells(/`rows`의 한 줄: `\{([^}]*)\}`/), Object.keys(got.rows[0]).sort());
  const src = readFileSync(join(INV, 'paste-read.js'), 'utf8');
  const bad = two.slice(two.indexOf('`bad`의 까닭:'));
  for (const why of ['length', 'none', 'out']) assert.ok(bad.includes(`\`${why}\``) && src.includes(`'${why}'`), `못 읽은 까닭 ${why}`);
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
    // 윈도우에서 받은 파일은 줄 끝이 \r\n이에요.
    const m = src.replace(/\r\n/g, '\n').match(/\n  function nexts\(\) \{\n([\s\S]*?)\n  \}\n/);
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
  // 전체 점검 2차 MDOCSB-2: 그날 접수번호를 다 쓴 답(409 seq_used_up)도 받지 않았다는 분명한 답이라 [다시 보내기]가 없어요.
  assert.match(slip, /const DEFINITE = new Set\(\[[^\]]*'seq_used_up'/, 'seq_used_up은 서버가 받지 않았다고 분명히 답한 실패');
  assert.ok(slip.includes("SL.err = e.code === 'app_too_old' ? UPDATE : e.message;"), '[접수 확정]의 app_too_old도 업데이트 안내 글(MSEAMAPP-3)');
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
  // 전체 점검 2차 MSEAMAPP-2 · MDOCSB-3 · MFLOWAPP-3: 파란 단추는 [구분 바꾸기](PC처럼 먼저), 뒤로 가기로 닫히면(null) 아무것도 안 바꿔요.
  assert.ok(slip.includes("await choose(MINOR_ASK, '구분 바꾸기', '그대로 접수')"), '물음의 두 단추([구분 바꾸기]가 파란 단추)');
  assert.ok(slip.includes("SL.cust.kind = '미성년자';"), '[구분 바꾸기]는 구분을 미성년자로');
  assert.match(slip, /if \(pick === true\) \{\s*SL\.cust\.kind = '미성년자';/, '구분은 [구분 바꾸기]를 눌렀을 때만 바꿔요');
  assert.ok(slip.includes('if (pick !== false) return;'), '답 없이 닫힌 물음(null)은 확인 한 장으로 가지 않아요');
  const main = readFileSync(join(INV, 'main.js'), 'utf8');
  assert.ok(main.includes("if (!$('confirm-sheet').hidden) dismissAsk();"), '[처음] · 뒤로 가기는 물음을 답 없이 닫아요([취소]를 누르지 않아요)');
  const css = readFileSync(join(UI, 'style.css'), 'utf8');
  assert.match(css, /\.slip \.slip-f \[aria-invalid="true"\] \{ border-color: var\(--error\); outline: 2px solid var\(--error\); \}/, '문제 칸 테두리');
});

// 전체 점검 2차(MSEAMAPP-4 · MFLOWAPP-4 · MDOCSB-4 · MSEC-5 · MSEAMPC-6 · MSEAMAPP-1): PC에만 들어갔던 접수 칸 고침이 앱에도 있어요
// — 필수 표시 · 개통실 잠금 까닭 · [새 손님 접수] · 로그아웃 전 물음 · 물음 중 지우기 물음 막기(움직임은 ui.e2e.cjs가 봐요).
test('slip_pc_parity_wiring: 앱 접수 칸도 PC처럼 필수 표시 · 잠금 까닭 · [새 손님 접수] · 로그아웃 물음을 해요', () => {
  const slip = readFileSync(join(INV, 'slip.js'), 'utf8');
  const pc = readFileSync(join(APP, '../server/pc/view-slip.js'), 'utf8');
  assert.ok(slip.includes("F.mustFill(f.id, SL.deal) ? h('span', { class: 'slip-req' }, '필수') : null"), '칸 이름 옆 필수(PC와 같은 규칙)');
  const asNeed = pc.match(/const AS_NEED = '([^']+)';/)[1];
  assert.ok(slip.includes(`const AS_NEED = '${asNeed}';`), '개통실 잠금 까닭은 PC와 같은 글');
  assert.ok(slip.includes("btn('새 손님 접수', null, newCustomer)"), '접수가 끝난 칸의 [새 손님 접수]');
  assert.ok(slip.includes('export function slipDirty()'), '로그아웃 전에 물을지 보는 도우미');
  assert.match(slip, /export async function slipLeaveOk\(what\) \{\s*(\/\/[^\n]*\s*)*if \(leaving \|\| SL\.busy \|\| SL\.checking \|\| asking\) return false;/,
    '[접수]가 목록을 받거나 보내거나 미성년 물음 중이면 지우기 물음을 띄우지 않아요');
  const settings = readFileSync(join(INV, 'settings.js'), 'utf8');
  // 3차 점검 A8-slip-2 · A9-seams-2 · A10-docs-3: [로그아웃]도 PC(slipLogoutOk)와 같은 규칙 · 같은 글이에요. 보내는 중이면 묻지도
  // 로그아웃하지도 않고 알리고(답을 버리면 접수했는지 모른 채 또 접수해요), 답을 못 받은 접수가 있으면 [내 접수]부터 보라고 물어요.
  // 30분 지우기가 답을 못 받은 접수를 지운 뒤([내 접수] 줄이 떠 있음, 손님 칸은 빔)에도 [내 접수]부터 보라고 물어요(PC slipUnsure와
  // 같게, 3차 점검 새 눈 다시 검토): 로그아웃이 그 줄까지 지우면 다시 로그인해 같은 접수를 또 보내요.
  assert.match(slip, /export function slipLogoutAsk\(\) \{\s*if \(slipDirty\(\)\) return F\.leaveAsk\(SL, 'logout'\);\s*return SL\.idleNote && SL\.idleUnsure \? F\.leaveAsk\(\{ unsure: true \}, 'logout'\) : '';\s*\}/,
    'slip.js: [로그아웃] 물음 글은 slip-fields.js leaveAsk에서(적어 둔 것도 지운 답 못 받은 접수도 없으면 묻지 않아요)');
  assert.ok(settings.includes("import { slipBusy, slipLogoutAsk } from './slip.js';"), 'settings.js가 보내는 중 · 물음 글 도우미를 가져와요');
  assert.match(settings, /if \(slipBusy\(\)\) \{\s*say\(\$\('logout-msg'\), LOGOUT_BUSY\);\s*return;\s*\}\s*const q = slipLogoutAsk\(\);\s*if \(q && !\(await confirmOnce\(q\)\)\) return;\s*if \(slipBusy\(\)\) return;\s*await logout\(0\);/,
    '[로그아웃]: 보내는 중이면 알리고 멈춰요 → 물음 → 그사이 보내기 시작했으면 멈춰요');
  const pcApp = readFileSync(join(APP, '../server/pc/app.js'), 'utf8');
  const busyText = pcApp.match(/const LOGOUT_BUSY = '([^']+)';/)[1];
  assert.ok(settings.includes(`const LOGOUT_BUSY = '${busyText}';`), '보내는 중 알림은 PC와 같은 글');
  assert.ok(!settings.includes('적던 접수가 지워져요'), '물음 글을 화면 파일에 따로 적지 않아요(PC와 같은 slip-fields.js 글)');
  const css = readFileSync(join(UI, 'style.css'), 'utf8');
  assert.match(css, /\.slip \.slip-req \{[^}]*color: var\(--error\);[^}]*\}/, '필수 표시 모양');
});

// 전체 점검 2차 새 눈(MFLOWSALE-1): 답 못 받은 접수를 지운 [새 상담] · [이어서 …]는 그 자리에 머물러요. [접수] · [접수 확정] ·
// [다시 보내기]를 누른 것은 상담 화면 전체의 누름 듣기(slipAlive)가 손댄 것으로 쳐요: 단추가 먼저 30분을 보고, 그다음 시계를 새로
// 세요(PC는 이 듣기가 없어 submit · send에서 직접 세요). 움직임은 ui.e2e.cjs가 봐요.
test('slip_idle_wiring: 지운 자리에 머묾 · 누른 것도 손댄 것', () => {
  const slip = readFileSync(join(INV, 'slip.js'), 'utf8');
  assert.match(slip, /export async function slipLeaveOk\(what\) \{[^]*?return false;\s*(\/\/[^\n]*\s*)*if \(idleTick\(\) && SL\.idleNote && SL\.idleUnsure\) return false;\s*if \(!F\.dirty\(SL, what\)\) return true;/,
    '30분 지우기가 답 못 받은 접수를 지워 [내 접수] 줄을 띄웠으면 넘어가지 않아요(부른 쪽이 그 줄까지 지우지 않게)');
  assert.match(slip, /export function slipAlive\(\) \{\s*(\/\/[^\n]*\s*)*if \(idleTick\(\)\) return;\s*if \(SL\.lastInput\) SL\.lastInput = Date\.now\(\);/,
    '누르면 먼저 30분을 보고 시계를 새로 세요');
  const consult = readFileSync(join(INV, 'consult.js'), 'utf8');
  assert.ok(consult.includes("for (const t of ['click', 'input', 'change']) $('consult-root').addEventListener(t, slipAlive);"), '상담 화면 전체의 누름 듣기');
  assert.match(consult, /root\.append\([^)]*\bslipBox\b[^)]*\);/, '접수 칸은 그 듣기 안(consult-root)에 있어요');
});

/** 글의 `open` 자리(여는 괄호)에서 짝이 맞는 닫는 괄호 자리. 따옴표·백틱 글 안의 괄호는 세지 않아요. `rust`면 `'`는 수명 표시(`'_`)예요. */
function closeOf(text, open, rust) {
  const pair = { '(': ')', '{': '}', '[': ']' };
  const stack = [];
  let quote = null;
  for (let i = open; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = null;
    } else if (c === "'" && rust) {
      // Rust 수명은 따옴표 글이 아니에요.
    } else if (c === "'" || c === '"' || c === '`') quote = c;
    else if (pair[c]) stack.push(pair[c]);
    else if (c === ')' || c === '}' || c === ']') {
      assert.equal(c, stack.pop(), `괄호 짝이 안 맞아요: ${text.slice(open, i + 1).slice(0, 80)}`);
      if (!stack.length) return i;
    }
  }
  throw new Error(`닫는 괄호가 없어요: ${text.slice(open, open + 80)}`);
}

/** 글을 맨 바깥 쉼표로 나눠요(괄호·꺾쇠·따옴표 안의 쉼표는 그대로). `angles`가 참이면 `<…>`도 괄호로 봐요(Rust 타입). */
function splitTop(text, angles) {
  const out = [];
  let depth = 0;
  let quote = null;
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = null;
    } else if (c === "'" && angles) {
      // Rust 수명(`'_`)은 따옴표 글이 아니에요.
    } else if (c === "'" || c === '"' || c === '`') quote = c;
    else if ('({['.includes(c) || (angles && c === '<')) depth += 1;
    else if (')}]'.includes(c) || (angles && c === '>')) depth -= 1;
    else if (c === ',' && depth === 0) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out.map((x) => x.trim()).filter(Boolean);
}

// TESTS-10: 화면이 넘기는 값의 이름은 src-tauri 명령의 인자 이름(snake_case → camelCase)과 같아야 해요.
// src-tauri는 CI에서 빌드하지 않고 E2E는 가짜 타우리와 이야기해서, 한쪽 이름만 바뀌면 진짜 폰에서만 단추가 실패해요.
test('ui_call_args_match_inv_rs: 화면이 넘기는 값의 이름이 inv.rs 명령의 인자 이름과 같아요', () => {
  const inv = readFileSync(join(APP, 'src-tauri/src/inv.rs'), 'utf8');
  assert.ok(!inv.includes('rename_all'), 'inv.rs가 인자 이름 규칙을 바꿨어요(이 시험은 기본 camelCase를 봐요)');
  // 명령마다 인자 `{이름(camelCase): 없어도 되는지}`. 서버 손잡이(core·app)는 화면이 넘기지 않아요.
  const commands = new Map();
  for (const m of inv.matchAll(/pub async fn (inv_[a-z_]+)\(/g)) {
    const open = m.index + m[0].length - 1;
    const close = closeOf(inv, open, true);
    assert.ok(/^\s*->/.test(inv.slice(close + 1)), `${m[1]}: 인자 괄호를 잘못 읽었어요`);
    const params = new Map();
    for (const p of splitTop(inv.slice(open + 1, close), true)) {
      const colon = p.indexOf(':');
      assert.ok(colon > 0, `${m[1]}: 인자 '${p}'`);
      const name = p.slice(0, colon).trim();
      const type = p.slice(colon + 1).trim();
      if (type.startsWith('Core<') || type === 'AppHandle') continue;
      assert.ok(/^[a-z][a-z0-9_]*$/.test(name), `${m[1]}: 인자 이름 '${name}'`);
      params.set(name.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase()), type.startsWith('Option<'));
    }
    commands.set(m[1], params);
  }
  assert.ok(commands.size >= 55, `읽은 명령이 너무 적어요: ${commands.size}`);
  assert.equal(commands.size, inv.split('#[tauri::command]').length - 1, 'inv.rs의 명령 수와 읽은 수가 달라요');

  let sites = 0;
  const wrong = [];
  const files = [...readdirSync(INV).filter((x) => x.endsWith('.js')).map((f) => join(INV, f)), join(UI, 'app.js')];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const where = relative(APP, file);
    for (const m of text.matchAll(/\b(?:call|invoke)\(\s*'(inv_[a-z_]+)'\s*/g)) {
      sites += 1;
      const params = commands.get(m[1]);
      if (!params) {
        wrong.push(`${where}: ${m[1]}은 inv.rs에 없어요`);
        continue;
      }
      let at = m.index + m[0].length;
      let keys = [];
      if (text[at] === ',') {
        at += 1;
        while (/\s/.test(text[at])) at += 1;
        // 값은 그 자리에서 쓴 `{ … }`여야 이름을 읽을 수 있어요.
        if (text[at] !== '{') {
          wrong.push(`${where}: ${m[1]}에 넘기는 값이 { … } 꼴이 아니에요`);
          continue;
        }
        keys = splitTop(text.slice(at + 1, closeOf(text, at)), false).map((part) => {
          const k = /^(?:([A-Za-z_$][\w$]*)|'([^']+)'|"([^"]+)")\s*(?::|$)/.exec(part);
          if (!k) wrong.push(`${where}: ${m[1]}의 '${part.slice(0, 40)}'에서 이름을 읽지 못했어요`);
          return k ? k[1] || k[2] || k[3] : null;
        }).filter(Boolean);
      } else if (text[at] !== ')') {
        wrong.push(`${where}: ${m[1]} 부름을 읽지 못했어요`);
        continue;
      }
      for (const k of keys) if (!params.has(k)) wrong.push(`${where}: ${m[1]}에 없는 이름 '${k}'(있는 이름: ${[...params.keys()].join(', ') || '없음'})`);
      for (const [name, optional] of params) if (!optional && !keys.includes(name)) wrong.push(`${where}: ${m[1]}에 '${name}'을 넘기지 않아요`);
    }
  }
  // 읽은 부름이 너무 적으면 찾는 식이 깨진 거예요(아무것도 안 보고 통과하지 않게).
  assert.ok(sites >= 80, `읽은 부름이 너무 적어요: ${sites}`);
  assert.deepEqual(wrong, []);
});

// 2차 점검 SCAN-1: 찍기 플러그인에 넘기는 값. 0단계 시험 화면의 [찍기 시작]만 test를 실어요(시험 줄·[화면 저장]).
// 일하는 찍기(입고·찍어서 처리·재고조사·번호 찾기·접수)는 싣지 않아서 일하는 폰의 사진첩에 영상이 쌓이지 않아요.
// 이름은 플러그인 명령(commands.rs)의 인자 이름과 같아요.
test('scanner_args_match_plugin: 시험 표시는 0단계 [찍기 시작]만 싣고, 이름이 플러그인 인자와 같아요', () => {
  const cmds = readFileSync(join(APP, 'plugins/boxscan/src/commands.rs'), 'utf8');
  assert.match(cmds, /async fn scan_live<R: Runtime>\(app: AppHandle<R>, test: Option<bool>\)/, 'scan_live의 test 인자');
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  assert.deepEqual([...app.matchAll(/invoke\('plugin:boxscan\|scan_live'([^)]*)\)/g)].map((m) => m[1]), [', { test: true }'], 'app.js [찍기 시작]');
  let work = 0;
  for (const f of readdirSync(INV).filter((x) => x.endsWith('.js'))) {
    const text = readFileSync(join(INV, f), 'utf8');
    assert.ok(!/plugin:boxscan\|scan_live/.test(text), `ui/inv/${f}: 찍기는 scanner('scan_live')로 불러요`);
    for (const m of text.matchAll(/scanner\('scan_live'([^)]*)\)/g)) {
      work += 1;
      assert.equal(m[1], '', `ui/inv/${f}: 일하는 찍기에 값을 실었어요`);
    }
  }
  assert.ok(work >= 6, `일하는 찍기 부름이 너무 적어요: ${work}`);
});

// 붙여넣기: 화면이 부르는 플러그인 명령은 빌드 목록 · 권한 · 등록 · 러스트가 부르는 코틀린 함수까지 다 이어져 있어야 폰에서 돼요. 플러그인은
// CI에서 빌드하지 않아서 한 곳만 빠져도 폰에서 단추가 조용히 안 돼요. APK 검사(check-apk.py)도 그 함수가 남았는지 봐요.
test('plugin_commands_are_wired: 화면이 부르는 플러그인 명령이 권한 · 등록 · 코틀린 · APK 검사까지 이어져 있어요', () => {
  const read = (rel) => readFileSync(join(APP, rel), 'utf8');
  const used = new Set();
  for (const f of readdirSync(INV).filter((x) => x.endsWith('.js'))) {
    for (const m of readFileSync(join(INV, f), 'utf8').matchAll(/scanner\('([a-z_]+)'/g)) used.add(m[1]);
  }
  assert.ok(used.has('read_clipboard'), '화면이 클립보드를 읽는 명령을 부르지 않아요');
  const inv = new Set(used); // 0단계 첫 화면(app.js)만 부르는 명령은 가짜 타우리에 없어도 돼요
  for (const m of read('ui/app.js').matchAll(/plugin:boxscan\|([a-z_]+)'/g)) used.add(m[1]);
  const commands = /const COMMANDS: &\[&str\] = &\[([^\]]*)\]/.exec(read('plugins/boxscan/build.rs'))[1];
  const allowed = read('plugins/boxscan/permissions/default.toml');
  const lib = read('plugins/boxscan/src/lib.rs');
  const mobile = read('plugins/boxscan/src/mobile.rs');
  const desktop = read('plugins/boxscan/src/desktop.rs');
  const kt = read('plugins/boxscan/android/src/main/java/BoxScanPlugin.kt');
  const apk = readFileSync(join(APP, '..', 'scripts/check-apk.py'), 'utf8');
  const fake = read('ui-test/fake-tauri.js');
  for (const name of used) {
    const camel = name.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    assert.ok(commands.includes(`"${name}"`), `${name}: build.rs의 COMMANDS`);
    assert.ok(allowed.includes(`"allow-${name.replaceAll('_', '-')}"`), `${name}: permissions/default.toml`);
    assert.ok(lib.includes(`commands::${name}`), `${name}: lib.rs의 generate_handler`);
    assert.ok(mobile.includes(`"${camel}"`), `${name}: mobile.rs가 코틀린 ${camel}을 부르지 않아요`);
    assert.ok(desktop.includes(`pub async fn ${name}(`), `${name}: desktop.rs`);
    assert.match(kt, new RegExp(`@Command\\s+fun ${camel}\\(`), `${name}: 코틀린 ${camel}`);
    assert.ok(apk.includes(`"${camel}"`), `${name}: check-apk.py의 PLUGIN_METHODS`);
    if (inv.has(name)) assert.ok(fake.includes(`'plugin:boxscan|${name}'`), `${name}: 가짜 타우리`);
  }
});

test('shared_text_reaches_the_paste_sheet: 카톡의 [공유]는 글만 받고, 앱이 켜진 다음에 묻고, 자르는 길이는 코틀린과 화면이 같아요', () => {
  const read = (rel) => readFileSync(join(APP, rel), 'utf8');
  const activity = /<activity\s+android:name="kr\.goodphone\.boxscan\.TextShareActivity"[\s\S]*?<\/activity>/.exec(read('plugins/boxscan/android/src/main/AndroidManifest.xml'))[0];
  assert.deepEqual([...activity.matchAll(/mimeType="([^"]+)"/g)].map((m) => m[1]), ['text/plain']);
  // 화면 없는 창이 최근 앱 목록에 남거나, 기록에 글이 적히지 않게요.
  for (const want of ['android:excludeFromRecents="true"', 'android:noHistory="true"', 'android:taskAffinity=""', 'Theme.NoDisplay']) assert.ok(activity.includes(want), want);
  assert.match(read('ui/inv/main.js'), /\.finally\(\(\) => \{[\s\S]*initShareIn\(app\);\s*\}\);\s*$/, '되살리기보다 먼저 물으면 창이 첫 화면으로 가며 닫혀요');
  const max = (text) => /PASTE_MAX = ([\d_]+)/.exec(text)[1];
  assert.equal(max(read('plugins/boxscan/android/src/main/java/BoxScanPlugin.kt')), max(read('ui/inv/paste-rules.js')));
});

// 2차 점검 SCAN-3: 찍다가 앱이 꺼진 일을 이어 받는 네 곳(입고·찍어서 처리·재고조사·다시 찾기)만 resume을 실어요(찍던 목록을
// 12시간이 넘었어도 7일까지 꺼내요). 0단계 첫 화면(app.js)은 그대로 12시간이에요. 못 꺼냈으면 네 곳 모두 다시 찍으라고 알려요(lostScan).
test('resume_args_match_plugin: 이어 받기 네 곳만 resume을 싣고, 못 꺼낸 목록을 알려요', () => {
  const cmds = readFileSync(join(APP, 'plugins/boxscan/src/commands.rs'), 'utf8');
  assert.match(cmds, /async fn pending_result<R: Runtime>\(app: AppHandle<R>, resume: Option<bool>\)/, 'pending_result의 resume 인자');
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  assert.deepEqual([...app.matchAll(/invoke\('plugin:boxscan\|pending_result'([^)]*)\)/g)].map((m) => m[1]), [''], 'app.js 첫 화면은 12시간 그대로');
  const want = { 'act.js': 1, 'intake.js': 1, 'stocktake.js': 2 };
  for (const f of readdirSync(INV).filter((x) => x.endsWith('.js'))) {
    const text = readFileSync(join(INV, f), 'utf8');
    const got = [...text.matchAll(/scanner\('pending_result'([^)]*)\)/g)].map((m) => m[1]);
    assert.deepEqual(got, Array(want[f] || 0).fill(', { resume: true }'), `ui/inv/${f}: 이어 받기`);
    assert.equal((text.match(/= lostScan\(pending\);/g) || []).length, want[f] || 0, `ui/inv/${f}: 못 꺼낸 목록 알림`);
  }
});

// 3차 점검 A2-scan-1: 이어 받는 네 곳 모두 붙이기를 try로 감싸요. 붙이기가 실패하면(폰 저장 공간이 꽉 참 등) 첫 화면으로 말없이
// 가지 않고 그 화면에서 오류를 보여요. 입고는 받았다고 알리지 않고 scanning도 그대로 둬요(다음에 켤 때 다시 붙여 봐요).
test('resume_attach_caught: 이어 받기의 붙이기 오류를 그 화면에서 보여요(입고 · 찍어서 처리 · 재고조사 · 다시 찾기)', () => {
  const body = (text, head) => {
    const at = text.indexOf(head);
    assert.ok(at !== -1, head);
    const next = text.indexOf('\nexport ', at + head.length);
    return text.slice(at, next === -1 ? undefined : next);
  };
  for (const [f, head, attach] of [
    ['intake.js', 'export async function resumeScan(', 'inv_draft_attach'],
    ['act.js', 'export async function resumeActScan(', 'inv_act_attach'],
    ['stocktake.js', 'export async function resumeStocktakeScan(', 'inv_stocktake_attach'],
    ['stocktake.js', 'export async function resumeRefindScan(', 'inv_stocktake_refind_attach'],
  ]) {
    const fn = body(readFileSync(join(INV, f), 'utf8'), head);
    assert.match(fn, new RegExp(`try \\{\\s*(draft = )?await call\\('${attach}'`), `ui/inv/${f}: ${attach}를 try 안에서 불러요`);
  }
  const fn = body(readFileSync(join(INV, 'intake.js'), 'utf8'), 'export async function resumeScan(');
  // 붙이기에 성공한 뒤에만 받았다고 알려요(실패하면 다음에 켤 때 다시 붙여 봐요).
  assert.match(fn, /try \{\s*draft = await call\('inv_draft_attach', \{ scan: live \}\);\s*\} catch \(e\) \{[^]*?return async \(\) => \{[^]*?\}\s*gp0\(\)\.ack\(live\.ack\);/,
    'intake.js: 붙이기에 실패하면 받았다고 알리지 않고 화면을 열어 오류를 보여요');
});

// SCAN-3 다시 보기: 이어 받는 화면은 찍던 목록(live)을 못 꺼낸 것(오래됨 stale · 못 읽음 live_unreadable)만 알려요. 사진에서 읽기(import)의
// 깨진 파일은 전체 수(unreadable)에만 들어가서, 그것 하나로 재고조사에 "다시 찍어 주세요"가 뜨면 안 돼요.
test('lost_scan_counts_only_the_scan_list: 깨진 사진에서 읽기 결과로는 다시 찍으라고 하지 않아요', async () => {
  globalThis.window = globalThis.window || { __TAURI__: {} }; // api.js가 불러올 때 읽어요(부르지는 않아요)
  const { lostScan } = await import('../ui/inv/api.js');
  const LOST = '앞에서 찍던 목록을 불러오지 못했어요. 다시 찍어 주세요';
  assert.equal(lostScan({ live: null, import: null, unreadable: 1, stale: 0, live_unreadable: 0 }), null, '깨진 사진에서 읽기 결과만 있음');
  assert.equal(lostScan({ live: null, import: null, unreadable: 1, stale: 0, live_unreadable: 1 }), LOST, '찍던 목록이 깨짐');
  assert.equal(lostScan({ live: null, import: null, unreadable: 0, stale: 1, live_unreadable: 0 }), LOST, '찍던 목록이 오래됨');
  assert.equal(lostScan({ live: { phones: [] }, unreadable: 0, stale: 1, live_unreadable: 1 }), null, '꺼낸 목록이 있음');
  assert.equal(lostScan({ live: null, import: null, unreadable: 0, stale: 0, live_unreadable: 0 }), null);
  assert.equal(lostScan(null), null);
  // 붙이기가 실패한 진짜 까닭(attach err)도 같이 보여요: 못 꺼낸 목록 알림이 그것을 가리지 않아요
  for (const f of ['act.js', 'stocktake.js']) {
    const text = readFileSync(join(INV, f), 'utf8');
    assert.ok(!/if \(lost\) say\([^;]*\);\s*else if \(err\)/.test(text), `ui/inv/${f}: 알림이 오류를 가려요`);
  }
});

// 설치 전 최종 점검(ANDREAL-3): 안드로이드 8부터는 웹 화면의 글 칸도 폰의 비밀번호 저장(구글 · 삼성 패스)이 봐요. 여럿이 쓰는 폰에 앞사람의
// 이름과 비밀번호가 남지 않게, 앱 겉(MainActivity)이 웹 화면을 통째로 자동 채우기에서 빼요. 8보다 낮은 폰에는 그 설정이 없어서(부르면
// 앱이 꺼져요) 판을 보고 불러요. 코틀린은 CI에서 돌지 않아서 글로 지켜요.
test('webview_stays_out_of_autofill: 폰이 이름과 비밀번호를 저장할지 묻지 않게 웹 화면을 자동 채우기에서 빼요', () => {
  const code = (path) => readFileSync(join(APP, path), 'utf8').replace(/\/\*[^]*?\*\//g, '').replace(/\/\/.*$/gm, ''); // 주석 말고 진짜 코드만 봐요
  const kt = code('src-tauri/gen/android/app/src/main/java/kr/goodphone/inventory/MainActivity.kt');
  const at = kt.indexOf('override fun onWebViewCreate(webView: WebView) {');
  assert.ok(at >= 0, 'MainActivity.kt가 웹 화면이 만들어질 때(onWebViewCreate)를 받지 않아요');
  const body = kt.slice(at, kt.indexOf('\n  }', at));
  assert.ok(body.includes('super.onWebViewCreate(webView)'), body);
  assert.match(body, /if \(Build\.VERSION\.SDK_INT >= 26\) \{?\s*webView\.importantForAutofill = View\.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS\b/);
  // 검토에서 찾음: 안드로이드 17은 그 표시가 있어도 웹 화면을 물어요. 그래서 웹 화면을 올릴 때 안쪽을 알리지 않는 틀로 한 겹 감싸요.
  // 틀이 안드로이드 14와 17에서 진짜로 막는지는 코틀린 시험(NoAutofillFrameTest)이 봐요. 여기서는 앱 겉이 그 틀을 쓰는지와, 틀이 막는 두 가지를 그대로 두었는지 봐요.
  assert.match(kt, /override fun setContentView\(view: View\?\) \{\s*super\.setContentView\(if \(Build\.VERSION\.SDK_INT >= 26 && view is WebView\) NoAutofillFrame\(view\) else view\)\s/, 'MainActivity.kt가 웹 화면을 틀로 감싸지 않아요');
  const frame = code('plugins/boxscan/android/src/main/java/NoAutofillFrame.kt');
  assert.match(frame, /\bimportantForAutofill = View\.IMPORTANT_FOR_AUTOFILL_YES\b/, "틀이 '중요하지 않음'이면 안드로이드가 틀을 건너뛰고 안쪽을 바로 물어요");
  const own = /override fun dispatchProvideAutofillStructure\([^)]*\) \{([^}]*)\}/.exec(frame);
  assert.ok(own, '틀이 물음에 스스로 답하지 않아요');
  assert.ok(!own[1].includes('super'), 'super를 부르면 안쪽 웹 화면까지 물어요');
});

// 가상 폰(안드로이드 17)에서 찾음: 앱을 새로 켜고 처음 누른 칸에 커서만 서고 키보드가 안 떴어요. 웹뷰 126부터(안드로이드 14부터)는 이름 칸과 비밀번호 칸이
// 한 양식에 있으면 '저장한 비밀번호 고르기' 창을 띄우려고 첫 누름의 키보드를 막고, 창을 안 띄워도 다시 띄워 주지 않아요. <form> 밖의 칸은 모두 한 양식으로 쳐서
// 로그인 화면이 아닌 칸도 걸려요. 비밀번호 칸만 든 <form>에 넣으면 로그인 양식으로 안 봐요(one-time-code 표시로는 안 돼요: 다른 비밀번호 칸이 없으면 그것을 써요).
test('first_tap_opens_the_keyboard: 비밀번호 칸은 저마다 자기만 든 <form>에 있어요', () => {
  const html = readFileSync(join(UI, 'index.html'), 'utf8').replace(/<!--[^]*?-->/g, '');
  const pins = html.match(/<input\b[^>]*type="password"[^>]*>/g);
  assert.equal(pins.length, 2, '비밀번호 칸: 로그인 화면 · 공용 폰의 이름 시트');
  const forms = [...html.matchAll(/<form\b[^>]*>([^]*?)<\/form>/g)].map((m) => m[1]);
  for (const pin of pins) {
    const own = forms.filter((f) => f.includes(pin));
    assert.equal(own.length, 1, `<form>에 없어요: ${pin}`);
    assert.equal(own[0].match(/<(input|select|textarea)\b/g).length, 1, `다른 칸과 한 <form>에 있어요: ${pin}`);
  }
  // 이름 칸과 양식이 달라지면 자판의 [다음]이 없어져요. 이름 칸이 스스로 [다음]이라고 알리고, 누르면 비밀번호 칸으로 가요(login.js, E2E 1 · 9).
  for (const id of ['login-name', 'person-name']) {
    assert.match(html, new RegExp(`<input id="${id}"[^>]* enterkeyhint="next"`), `${id}: 자판의 [다음]`);
  }
  for (const f of readdirSync(join(UI, 'inv')).filter((n) => n.endsWith('.js'))) {
    assert.doesNotMatch(readFileSync(join(UI, 'inv', f), 'utf8'), /type: 'password'|\.type = 'password'/, `${f}: 화면 코드가 만든 비밀번호 칸은 <form>에 안 들어가요`);
  }
});

// 가상 폰 시험에서 찾음: 뒤로 가기로 앱을 끝내면 꺼지는 사이에 다시 켠 앱까지 죽었고(가3), 옛 웹뷰에서는 [찍기]와 치는 칸이 시스템 막대 · 키보드에
// 가렸어요. 규칙은 코틀린 시험(BackPressTest · InsetsTest)이 보고, 여기서는 앱 겉이 그 둘을 맞는 차례로 쓰는지 봐요.
test('app_shell_leaves_and_makes_room: 앱 겉이 뒤로 가기에 끝나지 않고, 막대 · 키보드 자리를 비워요', () => {
  const code = (path) => readFileSync(join(APP, path), 'utf8').replace(/\/\*[^]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const kt = code('src-tauri/gen/android/app/src/main/java/kr/goodphone/inventory/MainActivity.kt');
  const at = (want) => {
    assert.ok(kt.includes(want), `MainActivity.kt에 ${want}이(가) 없어요`);
    return kt.indexOf(want);
  };
  const start = at('super.onCreate(savedInstanceState)');
  assert.ok(at('BackPress.on(this) { page }') < start, '뒤로 가기는 super.onCreate보다 먼저 넣어요. 나중에 넣으면 타우리의 것보다 먼저 불려요');
  assert.ok(at('page = webView') > at('super.onWebViewCreate(webView)'), '뒤로 가기가 물어볼 페이지를 이어요');
  assert.ok(start < at('padForWebPage(findViewById(android.R.id.content))'), '웹 화면의 자리를 비워요');
  at('SystemBarStyle.light(Color.TRANSPARENT,');
  assert.ok(at('enableEdgeToEdge(light, light)') < start, '밝은 막대로 고정해요(어두운 모드에서 시계가 흰색이 돼요)');
  assert.doesNotMatch(kt, /\bfinish\w*\(/, '앱 겉이 스스로 끝나면 안 돼요');

  const manifest = readFileSync(join(APP, 'src-tauri/gen/android/app/src/main/AndroidManifest.xml'), 'utf8');
  const main = manifest.split('<activity').find((a) => a.includes('android:name=".MainActivity"'));
  assert.match(main, /android:windowSoftInputMode="adjustResize"/, '안드로이드 10까지는 이것이 있어야 키보드 높이를 알아요');

  // 비운 자리와 페이지 · 아래 띠의 색이 같아요.
  const css = readFileSync(join(UI, 'style.css'), 'utf8');
  const bg = /--bg: (#[0-9a-f]{6});/.exec(css)[1];
  assert.equal(/const val PAGE_COLOR = 0xFF([0-9A-F]{6})\.toInt\(\)/.exec(code('plugins/boxscan/android/src/main/java/Insets.kt'))[1].toLowerCase(), bg.slice(1));
  assert.match(css, /\nbody \{[^}]*background: var\(--bg\)/);
  assert.match(css, /\n\.bar \{[^}]*background: var\(--bg\)/);
});

// 가상 폰(안드로이드 14)에서 구글 플레이 서비스가 새로 켜지는 순간 앱이 같이 꺼졌어요: appcompat이 데려온 emoji2가 켤 때마다 구글의 글꼴 창구에
// 붙는데, 붙어 있는 동안 그쪽이 꺼지면 안드로이드가 앱도 꺼요. 앱은 그 글꼴을 안 써요(이모지는 웹뷰와 안드로이드가 그려요).
test('app_does_not_hang_on_google_fonts', () => {
  const manifest = readFileSync(join(APP, 'src-tauri/gen/android/app/src/main/AndroidManifest.xml'), 'utf8').replace(/<!--[^]*?-->/g, '');
  const startup = manifest.split('<provider').find((p) => p.includes('android:name="androidx.startup.InitializationProvider"')) || '';
  assert.match(startup, /tools:node="merge"/);
  assert.match(startup, /<meta-data\s+android:name="androidx\.emoji2\.text\.EmojiCompatInitializer"\s+tools:node="remove" \/>/);
});

// 앱에 든 바코드 엔진(ZXing-C++)과 그 안의 libzueci는 프로그램을 나눠 줄 때 저작권 글을 같이 주라고 해요. PC 화면의 것(server/pc)과 같은 글이에요.
test('engine_licence_ships_with_the_app: 바코드 엔진의 저작권 글이 앱에도 들어가고, 적힌 판이 빌드하는 판과 같아요', () => {
  const parts = (path) => { // '===== 1. 이름 =====' 줄로 나눠요
    const [head, ...rest] = readFileSync(join(APP, path), 'utf8').split(/^===== \d\. (.+) =====$/m);
    return { head, ...Object.fromEntries(rest.flatMap((name, i) => (i % 2 ? [] : [[name, rest[i + 1].trim()]]))) };
  };
  const app = parts('plugins/boxscan/android/src/main/assets/zxing-LICENSE.txt');
  const pc = parts('../server/pc/zxing-LICENSE.txt');
  assert.match(app['ZXing-C++'], /Apache License/);
  assert.match(app.libzueci, /^BSD 3-Clause License\n\nlibzueci/);
  for (const name of ['ZXing-C++', 'libzueci']) assert.equal(app[name], pc[name], `${name}: PC의 글과 달라요`);
  const used = /"io\.github\.zxing-cpp:android:([^"]+)"/.exec(readFileSync(join(APP, 'plugins/boxscan/android/build.gradle.kts'), 'utf8'))[1];
  assert.ok(app.head.includes(`ZXing-C++ ${used}(`), `머리 글의 판이 빌드하는 판(${used})과 달라요: ${app.head}`);
});

/** old-webview.js를 가짜 창에서 돌려요. later: 맡긴 일(시간) 목록. */
function oldWebview(element = { prototype: { replaceChildren() {} } }) {
  const note = { hidden: true };
  const later = [];
  const window = { Element: element };
  vm.runInNewContext(readFileSync(join(UI, 'old-webview.js'), 'utf8'), {
    window,
    document: { getElementById: (id) => (id === 'old-webview' ? note : null) },
    setTimeout: (run, ms) => later.push({ run, ms }),
    clearTimeout: (n) => { later[n - 1].run = () => {}; },
  });
  return { note, later, window };
}

test('old_webview_notice: 웹뷰가 앱의 글을 못 읽으면 5초 뒤 안내를 보이고, 늦게라도 켜지면 지워요', () => {
  const old = oldWebview();
  assert.equal(old.note.hidden, true, '처음부터 보이면 안 돼요');
  assert.deepEqual(old.later.map((x) => x.ms), [5000]);
  old.later[0].run();
  assert.equal(old.note.hidden, false, '앱이 안 켜졌으면 안내를 보여요');
  old.window.gpStarted();
  assert.equal(old.note.hidden, true, '늦게 켜졌으면 지워요');

  const now = oldWebview();
  now.window.gpStarted();
  now.later[0].run();
  assert.equal(now.note.hidden, true, '켜진 앱에는 안내가 안 떠요');

  const html = readFileSync(join(UI, 'index.html'), 'utf8');
  assert.ok(html.includes('<p id="old-webview" class="notice" hidden>이 폰의 화면 부품이 오래돼서 앱을 못 켜요. Play 스토어에서 "Android System WebView"와 "Chrome"을 업데이트한 다음, 최근 앱 목록에서 이 앱을 밀어서 끄고 다시 켜 주세요.</p>'));
  const order = [...html.matchAll(/<script [^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ['old-webview.js', 'app.js', 'inv/main.js'], '안내가 먼저예요');
  // 켜졌다는 표시는 모듈의 맨 앞(들여오기 다음)이에요. 폰 켜기 · 서버를 기다린 뒤에 하면 느린 폰에서 안내가 떠요.
  const main = readFileSync(join(INV, 'main.js'), 'utf8').replace(/^import [^]*?;$/gm, '').replace(/\/\/.*$/gm, '').trim();
  assert.match(main, /^const gp0 = window\.gp0;\s*if \(window\.gpStarted\) window\.gpStarted\(\);/);
});

test('old_webview_file_is_old_js: 안내 파일은 옛 문법(ES5)만 쓰고, 옛 웹뷰에 없는 것을 채워요', () => {
  const js = readFileSync(join(UI, 'old-webview.js'), 'utf8').replace(/\/\/.*$/gm, '').replace(/'[^'\n]*'/g, "''");
  const late = /\b(?:let|const|class|async|await|import|export|of)\b|=>|`|\?\.|\?\?|\.\.\.|\*\*/.exec(js);
  assert.equal(late, null, `old-webview.js에 새 문법: ${late && late[0]}`);

  // 있으면 그대로 두고, 없으면(웹뷰 80~85) 같은 일을 하게 채워요.
  const own = () => {};
  const have = { prototype: { replaceChildren: own } };
  oldWebview(have);
  assert.equal(have.prototype.replaceChildren, own);
  const lack = { prototype: { append(...xs) { this.kids.push(...xs); }, set textContent(v) { assert.equal(v, ''); this.kids.length = 0; } } };
  oldWebview(lack);
  const el = Object.assign(Object.create(lack.prototype), { kids: ['앞'] });
  el.replaceChildren('가', '나');
  assert.deepEqual(el.kids, ['가', '나']);
  el.replaceChildren();
  assert.deepEqual(el.kids, []);
});

// 이름은 그것이 처음 생긴 크롬(웹뷰)의 판이에요. 새것을 쓰면 옛 웹뷰의 폰에서 앱이 안 켜지거나 그 자리만 안 돼요.
const SINCE = [
  [80, /\?\.(?!\d)|\?\?(?!=)/], [84, /\.#\w|#\w+\s*[=;(]/], [85, /\?\?=|\|\|=|&&=|\.replaceAll\(|Promise\.any\b/], [86, /\.replaceChildren\(/],
  [92, /\.at\(|\.randomUUID\(/], [93, /Object\.hasOwn\b|\bstatic\s*\{/], [97, /\.findLast(?:Index)?\(/], [98, /\bstructuredClone\b/],
  [99, /\.showPicker\(/], [103, /AbortSignal\.timeout\b/], [110, /\.to(?:Sorted|Reversed|Spliced)\(|\.with\(/], [117, /\.groupBy\(/], [119, /Promise\.withResolvers\b/],
];
const CSS_SINCE = [
  [79, /\b(?:max|min|clamp)\(/], [80, /overflow-wrap: anywhere/], [86, /:focus-visible/], [87, /[;{\s]inset(?:-\w+)*:/], [88, /aspect-ratio:|:is\(|:where\(/],
  [90, /overflow(?:-[xy])?: clip/], [93, /accent-color:/], [105, /:has\(|@container/], [108, /\d(?:dvh|svh|lvh)\b/], [111, /color-mix\(/], [112, /&\s*[.:#\[]/], [114, /text-wrap:/],
];
// 이미 챙긴 것: replaceChildren은 old-webview.js가 채우고, randomUUID는 slip.js가 있을 때만 불러요.
const COVERED = { '.replaceChildren(': /P\.replaceChildren = function/, '.randomUUID(': /if \(typeof crypto\.randomUUID === 'function'\) return crypto\.randomUUID\(\);/ };

test('inv_off_words_match_the_app', () => {
  // 재고 쪽을 못 열었을 때의 글은 앱(inv.rs)과 가짜 타우리에 따로 있어요. 뒤로 나갔다 오는 것으로는 다시 열어 보지 않아서, 완전히 끄는 법까지 말해요(EMUREV-6).
  const word = (text) => (/(?:INV_OFF: &str = "|code: 'inv_off', message: ')([^"']+)/.exec(text) || [])[1] || '';
  const real = word(readFileSync(join(APP, 'src-tauri/src/inv.rs'), 'utf8'));
  assert.ok(real.includes('앱을 완전히 껐다가(최근 앱 목록에서 밀어서 끄기) 다시 켜 주세요'), real);
  assert.equal(word(readFileSync(join(APP, 'ui-test/fake-tauri.js'), 'utf8')), real);
});

test('needs_webview: README에 적은 가장 낮은 웹뷰가 화면 코드가 쓰는 것과 같아요', () => {
  const need = [];
  for (const p of walk(UI).filter((x) => /\.(js|css)$/.test(x))) {
    const text = readFileSync(p, 'utf8');
    const css = p.endsWith('.css');
    // 주석과 따옴표 안의 글은 빼고 코드만 봐요.
    let code = text.replace(/\/\*[^]*?\*\//g, '');
    if (!css) code = code.replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1').replace(/'(?:[^'\\\n]|\\.)*'/g, "''");
    for (const [since, re] of css ? CSS_SINCE : SINCE) {
      const hit = re.exec(code);
      if (!hit) continue;
      const guard = COVERED[hit[0]];
      if (guard && (guard.test(text) || guard.test(readFileSync(join(UI, 'old-webview.js'), 'utf8')))) continue;
      need.push([since, `${relative(UI, p)}의 ${hit[0].trim()}`]);
    }
  }
  const top = need.sort((a, b) => b[0] - a[0])[0];
  const said = Number(/Chrome\)은 \*\*(\d+)부터\*\* 돼요/.exec(readFileSync(join(APP, '..', 'README.md'), 'utf8'))[1]);
  assert.equal(said, top[0], `코드에서 찾은 가장 낮은 판은 ${top[0]}예요(${top[1]}). README는 ${said}`);
});

// 점검 TESTS-2: 가게 앱(APK)을 만드는 build-apk.sh도 빌드 전에 이 폴더의 화면 글 시험을 모두 돌려요(앱 쪽 복사본이 PC 정본과
// 같은 바이트인지, 화면이 부르는 명령이 등록돼 있는지를 CI 결과를 안 보고 빌드해도 걸러요). core 시험도 잠금 파일 그대로 돌려요.
test('build_apk_runs_screen_text_tests: build-apk.sh가 빌드 전에 화면 글 시험과 잠근 core 시험을 돌려요', () => {
  const lines = readFileSync(join(APP, '..', 'scripts/build-apk.sh'), 'utf8').split(/\r?\n/);
  // 주석이 아니라 진짜 명령 줄이에요(줄 전체가 같아야 해요. `|| true` 같은 꼬리가 없어요).
  const at = (want) => lines.findIndex((l) => l === want);
  const names = readdirSync(join(APP, 'ui-test')).filter((f) => f.endsWith('.test.mjs')).sort();
  assert.ok(names.length >= 3, `시험 파일이 너무 적어요: ${names.length}`);
  const head = '(cd "$ROOT" && node --test ';
  const node = lines.findIndex((l) => l.startsWith(head) && l.endsWith(')'));
  assert.ok(node >= 0, 'build-apk.sh에 node --test 줄이 없어요');
  assert.ok(lines[node].includes('node --test app/ui-test/static.test.mjs'), lines[node]);
  // node 줄도 시험 파일 이름만 있어요: 하나도 빠지지 않고, `|| true` 같은 다른 낱말이 하나도 없어요.
  const args = lines[node].slice(head.length, -1).split(' ');
  for (const name of names) assert.ok(args.includes(`app/ui-test/${name}`), `build-apk.sh가 ${name}을 안 돌려요`);
  assert.deepEqual([...args].sort(), names.map((n) => `app/ui-test/${n}`).sort(), lines[node]);
  // 이 문지기는 '명령 하나라도 실패하면 멈춘다'에 기대요. 그 줄이 0번 단계보다 앞에 있어요.
  const strict = lines.indexOf('set -euo pipefail');
  assert.ok(strict >= 0, 'build-apk.sh에 set -euo pipefail 줄이 없어요(시험이 떨어져도 빌드가 이어져요)');
  const core = at('(cd "$ROOT" && cargo test -p goodphone-core --locked -q)');
  assert.ok(core >= 0, 'build-apk.sh의 core 시험 줄에 --locked가 없어요');
  const client = at('(cd "$ROOT" && cargo test -p goodphone-client --locked -q)');
  assert.ok(client >= 0, 'build-apk.sh의 client 시험 줄');
  // 주소 · 열쇠 확인(0번) 다음, 빌드(2번)보다 먼저 돌려요.
  const step0 = lines.findIndex((l) => l.startsWith('echo "== 0. '));
  const build = lines.findIndex((l) => l.startsWith('echo "== 2. 빌드'));
  assert.ok(step0 >= 0 && build > step0, '0번 · 2번 단계');
  assert.ok(strict < step0, 'set -euo pipefail 줄은 0번 단계보다 앞에 있어야 해요');
  for (const i of [node, core, client]) assert.ok(i > step0 && i < build, `${lines[i]}: 0번과 2번 사이에 있어야 해요`);
  // 점검 MTEST-2: 같이 쓰는 파일(돈 · 날짜 계산)의 PC 단위 시험도 빌드 전에 돌려요. 시험 파일이 있는 것은 하나도 빠지지
  // 않고, 시험 파일 이름 밖의 낱말(`|| true` 같은 꼬리)은 없어요.
  const pcHead = '(cd "$ROOT/server" && node --test ';
  const pc = lines.findIndex((l) => l.startsWith(pcHead) && l.endsWith(')'));
  assert.ok(pc >= 0, 'build-apk.sh에 같이 쓰는 파일의 PC 단위 시험 줄이 없어요');
  const pcArgs = lines[pc].slice(pcHead.length, -1).split(' ');
  const pcTests = new Set(readdirSync(join(APP, '..', 'server', 'pc', 'test')));
  const wanted = [...SHARED, ...SHARED_UI].map((f) => f.replace(/\.js$/, '.test.mjs')).filter((t) => pcTests.has(t));
  assert.ok(wanted.length >= 6, `같이 쓰는 파일의 시험이 너무 적어요: ${wanted}`);
  for (const t of wanted) assert.ok(pcArgs.includes(`pc/test/${t}`), `build-apk.sh가 pc/test/${t}을 안 돌려요`);
  for (const a of pcArgs) assert.ok(/^pc\/test\/[a-z-]+\.test\.mjs$/.test(a) && pcTests.has(a.slice(8)), `${a}: ${lines[pc]}`);
  assert.ok(pc > step0 && pc < build, `${lines[pc]}: 0번과 2번 사이에 있어야 해요`);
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
  // 판 번호: 깔 앱은 0.7.5(설치 전 점검 · 붙여넣기 입고)예요.
  assert.ok(guides['1단계-앱-안내.md'].includes('`굳폰재고-0.7.5-64비트(가게용).apk`'), '1단계 앱 설치 파일');
  assert.ok(guides['2단계-안내.md'].includes('`굳폰재고-0.7.5-64비트(가게용).apk`'), '2단계 앱 설치 파일');
  for (const old of ['굳폰재고-0.1.0-', '굳폰재고-0.2.0-', '굳폰재고-0.4.0-', '굳폰재고-0.5.0-', '굳폰재고-0.6.0-', '굳폰재고-0.6.1-', '굳폰재고-0.7.0-', '(서버 0.4.0 · 앱 0.4.0)', '지금 앱 0.4.0', '지금 앱 0.5.0', '· 앱 0.5.0)', '지금 앱 0.6.0', '· 앱 0.6.0)', '지금 앱 0.6.1', '· 앱 0.6.1)', '지금 앱 0.7.0', '· 앱 0.7.0)', '굳폰재고-0.7.1-', '지금 앱 0.7.1', '· 앱 0.7.1)', '굳폰재고-0.7.2-', '지금 앱 0.7.2', '· 앱 0.7.2)', '굳폰재고-0.7.3-', '지금 앱 0.7.3', '· 앱 0.7.3)', '굳폰재고-0.7.4-', '지금 앱 0.7.4', '· 앱 0.7.4)', '판 번호(0.1.0)', '(1단계, 0.1.0)', '(서버 0.3.0 · 앱 0.3.0)']) assert.ok(!all.includes(old), `옛 판: ${old}`);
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

test('update_needed_key_is_shared: 앱 업데이트 알림은 Rust status()와 화면이 같은 이름(update_needed)으로 주고받아요(TESTS-6)', () => {
  const { INVENTORY } = stage2Texts();
  const read = (rel) => readFileSync(join(INVENTORY, rel), 'utf8');
  // 한쪽만 이름이 바뀌면 옛 판 앱에 '앱을 업데이트해 주세요'가 안 보이고 보내기 대기에 까닭 없이 쌓여요.
  assert.ok(read('app/client/src/extra.rs').includes('"update_needed":'), 'Rust status()의 update_needed');
  assert.ok(read('app/ui/inv/home.js').includes("$('home-update').hidden = !status.update_needed;"), '첫 화면이 읽는 이름');
  assert.ok(read('app/ui/inv/outbox.js').includes('status.update_needed) lines.push('), '보내기 대기가 읽는 이름');
  assert.ok(read('app/ui-test/fake-tauri.js').includes('update_needed: false'), '가짜 status()도 같은 이름');
});

test('outbox_texts_name_no_kind: 보내기 대기의 빈 목록·읽지 못한 것 글은 입고만 말하지 않아요(APPSTOCK-8)', () => {
  const { INVENTORY } = stage2Texts();
  const read = (rel) => readFileSync(join(INVENTORY, rel), 'utf8');
  // 보내기 대기에는 입고 말고 판매·이동 줄도 있어요. 모든 줄에 나오는 글은 '입고'라고 하지 않아요.
  const outbox = read('app/ui/inv/outbox.js');
  assert.ok(outbox.includes("'보낼 것이 없어요.'"), '빈 목록 글');
  assert.ok(outbox.includes('`읽지 못한 것 ${unreadable}건`'), '읽지 못한 것 글');
  assert.ok(!outbox.includes('보낼 입고가 없어요') && !outbox.includes('읽지 못한 입고'), '예전 글이 남았어요');
  const rust = read('app/client/src/outbox.rs');
  assert.ok(rust.includes('"그 일이 없어요(이미 처리됐어요)"') && rust.includes('"지금은 그 단추를 쓸 수 없어요"'), '단추 거절 글');
  assert.ok(!rust.includes('그 입고가 없어요') && !rust.includes('이 입고에는 그 단추가 없어요'), '예전 단추 거절 글이 남았어요');
  const guide = read('docs/1단계-앱-안내.md');
  assert.ok(guide.includes('"읽지 못한 것 n건"') && !guide.includes('읽지 못한 입고'), '안내서의 읽지 못한 것 글');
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

test('sales2_lost_answer_text: 접수의 답을 못 받으면 들어갔을 수도 있다고 화면과 안내가 같은 말로 알려요(APPSALES-2)', () => {
  const { INVENTORY, guide } = sales2Texts();
  const slip = readFileSync(join(INVENTORY, 'app/ui/inv/slip.js'), 'utf8');
  const lost = '서버의 답을 받지 못했어요. 접수가 들어갔을 수도 있어요. 인터넷을 확인하고 [다시 보내기]를 눌러 주세요(같은 접수라 두 번 들어가지 않아요)';
  // [접수 확정] 뒤 답을 못 받은 때(연결 끊김·기한)의 글. 접수 전에 막힌 때의 글(OFFLINE)은 그대로예요.
  assert.ok(slip.includes(`const OFFLINE_SEND = '${lost}';`), '화면의 답 못 받음 글');
  assert.ok(slip.includes("const OFFLINE = '서버에 연결된 뒤 접수할 수 있어요';"), '접수 전에 막힌 때의 글은 그대로');
  assert.ok(!slip.includes('연결되면 [다시 보내기]를 눌러 주세요'), '예전 글이 남았어요');
  // 안내: 2절 7번과 5절 표가 같은 글을 그대로 말하고, [새 상담]으로 다시 넣지 말라고 해요.
  assert.equal(guide.split(`'${lost}'`).length - 1, 2, '안내의 답 못 받음 글(2절 · 5절)');
  assert.ok(guide.includes('[새 상담]으로 처음부터 다시 넣지 마세요'), '안내의 다시 넣지 말라는 글');
  // 기한: 서버가 가장 오래 걸릴 때(입구 8초 + 장부 6초)보다 넉넉해요.
  const rust = readFileSync(join(INVENTORY, 'app/client/src/slip.rs'), 'utf8');
  const secs = Number((rust.match(/pub const SLIP_POST_WITHIN: Duration = Duration::from_secs\((\d+)\);/) || [])[1]);
  assert.ok(secs >= 20 && secs < 30, `접수 보내기 기한 ${secs}초`);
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
