'use strict';
// 가짜 화면(dom.cjs) 시험: 사본이 진짜 브라우저에서처럼 돌아가는지 (고르기 칸 규칙 · 시각 · 서버 부름)
// 돌리기: node --test inventory/scripts/sales-oracle/dom.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { makeDom } = require('./dom.cjs');

test('select_value_rules', () => {
  const { document } = makeDom('2026-12-16');
  const el = document.getElementById('a1');
  el.innerHTML = '<option value="">안 함</option><option value="a&amp;b">A</option>';
  assert.equal(el.value, '', '넣는 순간 첫 항목');
  el.value = 'a&b';
  assert.equal(el.value, 'a&b', '항목 값은 HTML 글자를 되돌린 값');
  el.value = 'x';
  assert.equal(el.value, '', '목록에 없는 값은 빈 값');
  el.innerHTML = '<option value="1">1</option><option value="2" selected>2</option>';
  assert.equal(el.value, '2', 'selected 붙은 항목');
  el.innerHTML = '<option value="1">1</option>';
  assert.equal(el.value, '1', '목록을 새로 그리면 첫 항목');
  el.insertAdjacentHTML('beforeend', '<option value="z">z</option>');
  el.value = 'z';
  assert.equal(el.value, 'z', '뒤에 붙인 항목도 고를 수 있음');
  assert.deepEqual(el.options.map((o) => [o.value, o.text]), [['1', '1'], ['z', 'z']]);
  const t = document.getElementById('read');
  t.innerHTML = '<div class="dev">글</div>';
  t.value = '아무 값';
  assert.equal(t.value, '아무 값', '<option> 없는 요소는 아무 값이나 받음');
  assert.equal(t.innerHTML, '<div class="dev">글</div>');
  assert.equal(document.getElementById('a1'), el, 'id마다 같은 요소');
});

test('select_empty_and_added_rules', () => {
  // 진짜 브라우저처럼: 화면에 빈 <select>로 적힌 칸도 고르기 칸, 항목이 없으면 어떤 값도 빈 값
  const dom = makeDom('2026-12-16');
  const el = dom.seedSelect('e1', '');
  el.value = 'a';
  assert.equal(el.value, '', '항목 없는 고르기 칸은 빈 값');
  el.insertAdjacentHTML('beforeend', '<option value="x">x</option><option value="y">y</option>');
  assert.equal(el.value, 'x', '빈 고르기 칸에 붙이면 첫 항목');
  el.value = 'y';
  el.insertAdjacentHTML('beforeend', '<option value="z">z</option>');
  assert.equal(el.value, 'y', '고른 값이 있으면 붙여도 그대로');
  el.insertAdjacentHTML('beforeend', '<option value="w" selected>w</option>');
  assert.equal(el.value, 'w', 'selected 붙은 항목을 붙이면 그 항목');
  el.innerHTML = '<option value="1" selected>1</option><option value="2" selected>2</option>';
  assert.equal(el.value, '2', 'selected가 여럿이면 마지막');
  el.innerHTML = '';
  el.value = '1';
  assert.equal(el.value, '', '목록을 비우면 빈 값');
  const made = dom.document.createElement('select');
  made.value = 'q';
  assert.equal(made.value, '', '만든 select도 고르기 칸');
});

test('date_is_fixed', () => {
  const { globals } = makeDom('2026-12-16');
  const noon = Date.parse('2026-12-16T12:00:00+09:00');
  assert.equal(new globals.Date().getTime(), noon);
  assert.equal(globals.Date.now(), noon);
  assert.equal(new globals.Date(2026, 0, 1).getTime(), new Date(2026, 0, 1).getTime());
  assert.equal(new globals.Date('2027-03-01').getTime(), Date.parse('2027-03-01'));
});

test('run_chain', () => {
  const { globals } = makeDom('2026-12-16');
  let called = 0;
  const f = () => { called++; };
  const g = () => { called++; };
  assert.doesNotThrow(() => globals.google.script.run.withSuccessHandler(f).withFailureHandler(g).anyName(1));
  assert.equal(called, 0);
});

test('click_and_events', () => {
  const { document, globals } = makeDom('2026-12-16');
  const b = document.getElementById('clr');
  let n = 0;
  b.onclick = () => { n++; };
  document.getElementById('csClr').onclick = () => b.click();
  document.getElementById('csClr').onclick();
  assert.equal(n, 1, 'click()은 자기 onclick을 불러요');
  const c = document.getElementById('color');
  let got = '';
  c.oninput = (e) => { got = e.target.value; };
  c.value = '블루';
  c.dispatchEvent(new globals.Event('input', { bubbles: true }));
  assert.equal(got, '블루');
  assert.deepEqual(document.querySelectorAll('[data-m]'), []);
  assert.deepEqual([...document.getElementById('recFile').files], [], '파일 칸은 빈 목록(사본 fileList가 돌며 읽어요)');
  assert.equal(document.activeElement, null);
  globals.localStorage.setItem('k', 'v');
  assert.equal(globals.localStorage.getItem('k'), 'v');
  assert.equal(globals.localStorage.getItem('없음'), null);
});
