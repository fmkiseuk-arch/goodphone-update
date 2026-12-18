// 판매 ③ 계획 B: 서식지 위치표 검사·고르기·조건·칸 글(forms-kit.js). 검사 정답은 서버와 함께 쓰는
// pc/test/forms-kit-check.json이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checkKit, KIT_MSG } from '../forms-kit.js';

const KIT = fs.readFileSync(new URL('./forms-kit.json', import.meta.url), 'utf8');
const CASES = JSON.parse(fs.readFileSync(new URL('./forms-kit-check.json', import.meta.url), 'utf8'));

// 점 경로의 부모와 마지막 조각(숫자 조각은 배열 자리) — 서버 시험(t84)과 같은 방식.
function parent(root, path) {
  const parts = path.split('.');
  const last = parts.pop();
  let cur = root;
  for (const p of parts) {
    cur = Array.isArray(cur) ? cur[Number(p)] : cur[p];
    if (cur === undefined || cur === null || typeof cur !== 'object') throw new Error('경로 ' + path);
  }
  return [cur, last];
}

function setPath(root, path, v) {
  const [p, last] = parent(root, path);
  if (Array.isArray(p)) p[Number(last)] = v;
  else p[last] = v;
}

function delPath(root, path) {
  const [p, last] = parent(root, path);
  if (Array.isArray(p)) p.splice(Number(last), 1);
  else delete p[last];
}

// raw 줄은 글 그대로 읽어 보고, 못 읽으면 서버처럼 ('', 모양)이에요.
function checkText(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    return { field: '', msg: KIT_MSG.SHAPE };
  }
  return checkKit(obj);
}

function kitWith(set, del) {
  const v = JSON.parse(KIT);
  for (const [p, x] of Object.entries(set || {})) setPath(v, p, structuredClone(x));
  for (const p of del || []) delPath(v, p);
  return v;
}

test('check_matches_shared_cases', () => {
  const list = CASES.cases;
  assert.ok(list.length > 30, '정답 줄이 30개 넘게');
  let jsOnly = 0;
  for (const c of list) {
    const got = typeof c.raw === 'string' ? checkText(c.raw) : checkKit(kitWith(c.set, c.del));
    assert.deepEqual(got, c.fault, c.name);
    if (c.js_only) jsOnly += 1;
  }
  assert.ok(jsOnly >= 2, '화면만 보는 줄(정규식)도 봐요');
});

test('kit_msg_texts', () => {
  assert.equal(KIT_MSG.KIND, '위치표 파일이 아니에요');
  assert.equal(KIT_MSG.SHAPE, '모양이 틀렸어요');
  assert.equal(KIT_MSG.REGEX, '정규식을 열 수 없어요');
});

test('item_cond_bad_regex', () => {
  // 칸 조건·장 조건 안의 ins:·dev:·comb:도 열어 봐요(규칙과 같은 글).
  assert.deepEqual(
    checkKit(kitWith({ 'docs.SKT_NEW.p.1.2.if': 'minor&dev:(' })),
    { field: 'docs.SKT_NEW.p.1.2.if', msg: KIT_MSG.REGEX },
  );
  assert.deepEqual(
    checkKit(kitWith({ 'docs.SKT_NEW.p.0.1.2.5': '?mnp&!ins:[' })),
    { field: 'docs.SKT_NEW.p.0.1.2.5', msg: KIT_MSG.REGEX },
  );
  assert.deepEqual(
    checkKit(kitWith({ 'docs.SKT_NEW.p.0.1.4.6': 'comb:(a' })),
    { field: 'docs.SKT_NEW.p.0.1.4.6', msg: KIT_MSG.REGEX },
  );
  assert.deepEqual(
    checkKit(kitWith({ 'docs.SKT_NEW.p.0.1.8.5': 'dev:(>model,hal>=할부' })),
    { field: 'docs.SKT_NEW.p.0.1.8.5', msg: KIT_MSG.REGEX },
  );
  // 글자 칸의 b는 모양(굵게·줄바꿈)이라 정규식으로 보지 않아요.
  assert.equal(checkKit(kitWith({ 'docs.SKT_NEW.p.0.1.0.6': 'ins:(' })), null);
  // 열리는 정규식은 괜찮아요.
  assert.equal(checkKit(kitWith({ 'rules.2.4': 'ins:올케어|케어&!dev:^SM-' })), null);
});

test('not_object_inputs', () => {
  for (const v of [null, 1, 'x', [], true]) {
    assert.deepEqual(checkKit(v), { field: '', msg: KIT_MSG.SHAPE });
  }
});
