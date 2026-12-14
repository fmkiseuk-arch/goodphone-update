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
  for (const want of ['main.js', 'api.js', 'dom.js', 'login.js', 'home.js', 'intake.js', 'outbox.js', 'lookup.js', 'settings.js']) {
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
  assert.ok(guide.includes('둘째 폰으로'), '그 뒤 시험은 둘째 폰으로');
  assert.ok(guide.includes('첫 폰에는 다시 로그인하지 않아요'), '주고받기 막기');
});
