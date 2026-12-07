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
