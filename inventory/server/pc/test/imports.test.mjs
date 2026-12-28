// 화면 파일이 다른 파일이 내보낸 함수를 부르면 꼭 import 해야 해요(2차 점검을 합칠 때 PC app.js 첫 줄에서 askYes가 빠져
// 메뉴를 떠날 때 묻는 창이 뜨지 않은 일이 있었어요). 브라우저는 부르는 순간에야 ReferenceError를 내서, 그 길을 지나는
// 끝까지 시험이 없으면 모르고 지나가요. 여기서는 PC 화면(pc/*.js)과 폰 앱 화면(app/ui/**/*.js)을 글로 훑어 미리 잡아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PC = join(HERE, '..');
const APP_UI = join(HERE, '..', '..', '..', 'app', 'ui');

function jsFiles(dir, deep) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (deep && name !== 'test' && name !== 'e2e' && name !== 'node_modules') out.push(...jsFiles(p, deep));
    } else if (name.endsWith('.js')) {
      out.push(p);
    }
  }
  return out;
}

/** 주석과 글(따옴표 · 백틱) 속은 비워요. 글 속의 'askYes(' 같은 말을 부르기로 보지 않게요. */
function codeOnly(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1')
    .replace(/'(?:\\.|[^'\\\n])*'/g, "''")
    .replace(/"(?:\\.|[^"\\\n])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``');
}

/** 이 파일 안에서 생긴 이름: import · 함수 · 변수 · 클래스 · 매개변수 · 구조 분해. */
function localNames(src, code) {
  const names = new Set();
  for (const m of src.matchAll(/import\s*\{([^}]*)\}\s*from/g)) {
    for (const part of m[1].split(',')) {
      const n = part.trim().split(/\s+as\s+/).pop().trim();
      if (n) names.add(n);
    }
  }
  for (const m of src.matchAll(/import\s+\*\s+as\s+([\w$]+)/g)) names.add(m[1]);
  for (const m of src.matchAll(/import\s+([\w$]+)\s+from/g)) names.add(m[1]);
  for (const m of code.matchAll(/(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  const addList = list => {
    for (const part of list.split(',')) {
      const n = part.replace(/^\s*\.\.\./, '').split('=')[0].split(':').pop().trim();
      if (/^[A-Za-z_$][\w$]*$/.test(n)) names.add(n);
    }
  };
  for (const m of code.matchAll(/(?:const|let|var)\s*[{[]([^}\]]*)[}\]]/g)) addList(m[1]);
  for (const m of code.matchAll(/function\*?\s*[\w$]*\s*\(([^()]*)\)/g)) addList(m[1].replace(/[{}[\]]/g, ','));
  for (const m of code.matchAll(/\(([^()]*)\)\s*=>/g)) addList(m[1].replace(/[{}[\]]/g, ','));
  for (const m of code.matchAll(/([A-Za-z_$][\w$]*)\s*=>/g)) names.add(m[1]);
  // 객체 안의 짧은 메서드(이름(…) { … })와 catch(e)도 이 파일에서 생긴 이름이에요.
  for (const m of code.matchAll(/catch\s*\(\s*([\w$]+)\s*\)/g)) names.add(m[1]);
  return names;
}

/** dir 안 파일들이 내보낸 함수를, 내보내지 않은 다른 파일이 import 없이 부르는 곳을 모두 찾아요. */
export function missingImports(files) {
  const src = new Map(files.map(f => [f, readFileSync(f, 'utf8')]));
  const exported = new Map();
  for (const [f, s] of src) {
    for (const m of s.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)) {
      if (!exported.has(m[1])) exported.set(m[1], new Set());
      exported.get(m[1]).add(f);
    }
  }
  const bad = [];
  for (const [f, s] of src) {
    const code = codeOnly(s);
    const local = localNames(s, code);
    for (const [name, owners] of exported) {
      if (owners.has(f) || local.has(name)) continue;
      const call = new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}\\s*\\(`);
      // '이름(…) {'은 객체 속 메서드를 만드는 것이라 부르기가 아니에요.
      const method = new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}\\s*\\([^()]*\\)\\s*\\{`, 'g');
      if (call.test(code.replace(method, ' '))) bad.push(`${f.slice(PC.length - 'server/pc'.length)}: ${name}`);
    }
  }
  return bad;
}

test('PC 화면 파일은 다른 파일이 내보낸 함수를 부를 때 모두 import 해요', () => {
  assert.deepEqual(missingImports(jsFiles(PC, false)), []);
});

test('폰 앱 화면 파일도 다른 파일이 내보낸 함수를 부를 때 모두 import 해요', () => {
  assert.deepEqual(missingImports(jsFiles(APP_UI, true)), []);
});
