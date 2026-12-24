// 판매 ③ 계획 B Task 4: 서식지 그리기의 순수 부분(약속 1-6) — 글씨 줄이기 fit, 그림 칠 필터 filterSpec, 장 배치 layout.
// 재기는 가짜예요: 글자 수 × 글씨 크기 × 0.6.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fit, filterSpec, layout, printNow, PRINTING } from '../forms-draw.js';
import { testForm } from '../forms-vals.js';

const KIT = JSON.parse(fs.readFileSync(new URL('./forms-kit.json', import.meta.url), 'utf8'));
const fonts = [];
const measure = (t, font) => {
  fonts.push(font);
  return String(t).length * (parseFloat(font.split('px')[0].split(' ').pop()) * 0.6);
};
const BGS = { 't/skt/a_01.jpg?260101': '7', 't/skt/a_02.jpg?260101': '8' };

test('fit_cases', () => {
  assert.deepEqual(fit('abc', 100, 13, '', measure), { fs: 13, dy: 0 }, '짧은 글');
  // 14자 × 7.8 = 109.2 > 한계 95 → floor(13×95/109.2×10)/10 = 11.3, dy = round(1.7×0.65×10)/10
  assert.deepEqual(fit('a'.repeat(14), 100, 13, '', measure), { fs: 11.3, dy: 1.1 });
  // 30자 → 5.2지만 바닥 13×0.55
  assert.deepEqual(fit('a'.repeat(30), 100, 13, '', measure), { fs: 7.15, dy: 3.8 });
  assert.deepEqual(fit('a'.repeat(30), 100, 13, 'w', measure), { fs: 13, dy: 0 }, '줄바꿈 칸');
  assert.deepEqual(fit('a'.repeat(30), 19, 13, '', measure), { fs: 13, dy: 0 }, '너비 20 아래');
  // 한계는 w − max(3, w×0.05): w 40 → 37, w 200 → 190
  assert.deepEqual(fit('a'.repeat(5), 40, 13, '', measure), { fs: 12.3, dy: 0.5 }, '39 > 37');
  assert.deepEqual(fit('a'.repeat(24), 200, 13, '', measure), { fs: 13, dy: 0 }, '187.2 ≤ 190');
  assert.deepEqual(fit('a'.repeat(25), 200, 13, '', measure), { fs: 12.6, dy: 0.3 }, '195 > 190');
  fonts.length = 0;
  fit('가나', 100, 12, 'b', measure);
  assert.equal(fonts[0], '700 12px "Malgun Gothic","Noto Sans KR",sans-serif');
  fit('가나', 100, 12, '', measure);
  assert.equal(fonts[1], '12px "Malgun Gothic","Noto Sans KR",sans-serif');
  assert.deepEqual(fit('abc', 100, 0, '', measure), { fs: 13, dy: 0 }, '크기 0은 13');
});

test('filter_cases', () => {
  const g = filterSpec('#ng', undefined);
  assert.equal(g.ch, 1, '세 채널 차이가 같으면 먼저 본 G');
  assert.ok(Math.abs(g.lo - 80 / 255) < 1e-12);
  assert.ok(Math.abs(g.hi - 231 / 255) < 1e-12);
  assert.equal(g.rgb.length, 3);
  for (const row of g.rgb) assert.equal(row.length, 101);
  assert.equal(g.rgb[0][0], '0.157', '글씨 쪽은 바꿀 글씨 40');
  assert.equal(g.rgb[0][100], '1.000', '바탕 쪽은 흰색');
  assert.equal(g.rgb[1][50], ((40 + (255 - 40) * ((0.5 - 80 / 255) / (151 / 255))) / 255).toFixed(3));
  assert.match(g.id, /^f[0-9A-Za-z]+$/);
  assert.equal(g.id, filterSpec('#ng', undefined).id, '같은 입력은 같은 id');
  assert.notEqual(g.id, filterSpec('#ng', '255,0,0').id);
  assert.equal(filterSpec('#ng', '255,0,0').id, 'fng25500');
  // 바탕 파랑 · 글씨 진한 파랑이면 B 채널이 가장 달라요
  assert.equal(filterSpec('#nb', '20,40,250>255,255,255>20,40,60').ch, 2);
  const k = filterSpec('#nk', '178,231,201>200,0,0>185,215,210');
  assert.equal(k.ch, 1);
  assert.ok(Math.abs(k.lo - (231 + (215 - 231) * 0.3) / 255) < 1e-12);
  assert.ok(Math.abs(k.hi - 215 / 255) < 1e-12);
  assert.deepEqual([k.rgb[0][0], k.rgb[1][0], k.rgb[2][0]], ['1.000', '1.000', '1.000'], '어두운 쪽 → 흰 글씨');
  assert.deepEqual([k.rgb[0][100], k.rgb[1][100], k.rgb[2][100]], ['0.784', '0.000', '0.000'], '밝은 쪽 → 바꿀 색');
  const kd = filterSpec('#nk', '178,231,201>200,0,0');
  assert.ok(Math.abs(kd.hi - 215 / 255) < 1e-12, '셋째 값 기본 185,215,210');
  const flat = filterSpec('#ng', '27,80,50>255,255,255');
  for (const v of flat.rgb[0]) assert.match(v, /^\d\.\d{3}$/, '바탕과 글씨가 같아도 숫자');
});

const P0 = KIT.docs.SKT_NEW.p[0];
const P1 = KIT.docs.SKT_NEW.p[1];
const byK = (lay, t) => lay.items.filter((x) => x.t === t);

test('layout_text_and_shift', () => {
  const form = testForm(KIT, 'SKT_NEW');
  const lay = layout(P0, form, { bgs: BGS, shift: { dx: 3, dy: -2 }, measure, first: false });
  assert.deepEqual(lay.bg, { id: '7', top: 0 });
  const texts = byK(lay, 'text');
  assert.deepEqual(texts[0], {
    t: 'text', x: 123, y: 158, w: 300, fs: 14, text: '[model]', align: 'left', bold: false, wrap: false, pre: false, color: '#111',
  });
  assert.deepEqual(
    texts.map((x) => [x.text, x.align, x.bold, x.wrap, x.pre, x.color]),
    [
      ['[model]', 'left', false, false, false, '#111'],
      ['굳폰 시험', 'left', true, false, true, '#111'],
      ['[plan]', 'right', false, false, false, '#111'],
      ['[model] / 할부', 'center', false, false, false, '#111'],
      ['1,234,567', 'left', false, true, false, '#2f9a58'],
    ],
  );
  assert.deepEqual([texts[2].x, texts[2].y], [343, 348]);
  // 그림 top은 옮기지 않아요
  const topped = layout(['t/skt/a_01.jpg?260101', [[0, 0, 100, 13, '', 'model']], { top: 40 }], form, {
    bgs: BGS, shift: { dx: 5, dy: 5 }, measure, first: false,
  });
  assert.deepEqual(topped.bg, { id: '7', top: 40 });
  assert.deepEqual([topped.items[0].x, topped.items[0].y], [5, 5]);
  // 그림 번호가 없으면 바탕 없음
  assert.equal(layout(P0, form, { bgs: {}, measure, first: false }).bg, null);
  // 옮김이 없으면 칸 그대로, 긴 글은 줄이고 내려요
  const long = layout(['t/skt/a_01.jpg?260101', [[0, 100, 100, 13, '', 'model'], [0, 200, 100, 13, '', 'nothing']]], {
    vals: { model: 'a'.repeat(14) }, c: {}, n: {}, card_info: '',
  }, { bgs: BGS, measure, first: false });
  assert.equal(long.items.length, 1, '빈 값 칸은 빠져요');
  assert.deepEqual([long.items[0].fs, long.items[0].y, long.items[0].x], [11.3, 101.1, 0]);
});

test('layout_skips_page_if', () => {
  const form = testForm(KIT, 'SKT_NEW');
  assert.equal(layout(P1, { ...form, c: { ...form.c, minor: false } }, { bgs: BGS, measure, first: false }), null);
  const on = layout(P1, form, { bgs: BGS, measure, first: false });
  assert.deepEqual(on.bg, { id: '8', top: 0 });
  assert.equal(on.items[0].text, '법정대리인 동의 (시험)');
});

test('layout_fills_and_checks', () => {
  const form = testForm(KIT, 'SKT_NEW');
  const all = layout(P0, form, { bgs: BGS, measure, first: false });
  const fills = byK(all, 'fill');
  assert.deepEqual(fills.map((x) => x.kind), ['#box', '#gr', '#ng', '#fc']);
  assert.deepEqual(fills[0], { t: 'fill', x: 100, y: 230, w: 220, h: 30, kind: '#box', col: null, filter: null });
  assert.deepEqual(fills[2].filter, filterSpec('#ng', '178,231,201'));
  assert.equal(fills[3].col, '255,240,200');
  assert.equal(fills[3].filter, null);
  const checks = byK(all, 'check');
  assert.deepEqual(checks, [
    { t: 'check', x: 520, y: 190, w: 18 },
    { t: 'check', x: 560, y: 190, w: 18 },
    { t: 'check', x: 600, y: 420, w: 18 },
  ]);
  const off = layout(P0, { ...form, c: { ...form.c, hal: false, new: false, sec: false }, n: { ins: '다른' } }, { bgs: BGS, measure, first: false });
  assert.deepEqual(byK(off, 'fill').map((x) => x.kind), ['#gr', '#ng']);
  assert.deepEqual(byK(off, 'check').map((x) => x.x), [520]);
  // 모르는 '#…'은 흰 칠
  const wh = layout(['t/skt/a_01.jpg?260101', [[1, 2, 3, 4, '', '#zz']]], form, { bgs: BGS, measure, first: false });
  assert.equal(wh.items[0].kind, '#wh');
});

test('layout_card_first_only', () => {
  const form = { ...testForm(KIT, 'SKT_NEW'), card_info: '제휴카드 · 시험카드' };
  const a = layout(P0, form, { bgs: BGS, measure, first: true });
  assert.deepEqual(byK(a, 'card'), [{ t: 'card', text: '제휴카드 · 시험카드' }]);
  assert.equal(a.items[0].t, 'card', '카드 줄은 맨 앞');
  assert.deepEqual(byK(layout(P0, form, { bgs: BGS, measure, first: false }), 'card'), []);
  assert.deepEqual(byK(layout(P0, { ...form, card_info: '' }, { bgs: BGS, measure, first: true }), 'card'), []);
  // trial_print_shows_card(설치 전 점검 WEBREAL-2): 시험 값에도 카드 줄이 하나 있어 [이 장 시험 인쇄]에 나와요.
  assert.equal(byK(layout(P0, testForm(KIT, 'SKT_NEW'), { bgs: BGS, measure, first: true }), 'card').length, 1);
});

// ---- 마지막 점검 고침: 다른 화면의 Ctrl+P가 빈 장이 되지 않게(인쇄 숨김은 서식지 인쇄 동안만) ----

test('print_css_only_while_forms_print', () => {
  // @media print 안의 규칙은 모두 html.<PRINTING> 아래에서만 걸려요(그 밖의 Ctrl+P는 화면 그대로 나가요).
  const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  const blocks = css.split('@media print').slice(1).map((t) => {
    let depth = 0;
    let out = '';
    for (const ch of t.slice(t.indexOf('{'))) {
      if (ch === '{') depth += 1;
      if (ch === '}') depth -= 1;
      out += ch;
      if (depth === 0) break;
    }
    return out.slice(1, -1);
  });
  assert.ok(blocks.length >= 1);
  for (const body of blocks) {
    const sels = body.split('}').map((r) => r.split('{')[0].trim()).filter(Boolean);
    assert.ok(sels.length >= 1);
    for (const sel of sels) {
      for (const one of sel.split(',')) assert.ok(one.trim().startsWith(`html.${PRINTING}`), one.trim());
    }
  }
});

test('print_now_marks_html_while_printing', async () => {
  const cls = new Set();
  const saved = { window: globalThis.window, document: globalThis.document };
  let during = null;
  globalThis.document = { documentElement: { classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) } } };
  globalThis.window = { print() { during = cls.has(PRINTING); } };
  try {
    const root = { querySelectorAll: () => [] };
    assert.equal(await printNow(root, async () => true), 'printed');
    assert.equal(during, true, 'window.print() 때 표시가 있어요');
  } finally {
    globalThis.window = saved.window;
    globalThis.document = saved.document;
  }
});

// 4차 점검 B8-floor-1: 그림을 기다리는 동안(또는 못 연 그림을 묻는 동안) 로그아웃으로 인쇄 창이 치워지면, 기다림이 끝나도
// 로그인 화면 위에서 인쇄하지 않아요(alive()가 거짓이면 멈춰요).
test('print_now_stops_when_not_alive', async () => {
  const cls = new Set();
  const saved = { window: globalThis.window, document: globalThis.document };
  let prints = 0;
  globalThis.document = { documentElement: { classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) } } };
  globalThis.window = { print() { prints += 1; } };
  const fakeImg = () => {
    const on = {};
    return { on, complete: false, naturalWidth: 0, addEventListener: (t, f) => { on[t] = f; }, removeEventListener: () => {} };
  };
  try {
    // ① 바탕 그림을 기다리는 사이 치워짐 → 그림이 열려도 인쇄하지 않아요.
    let alive = true;
    const img = fakeImg();
    const root = { querySelectorAll: (sel) => (sel === 'img.fp-bg' ? [img] : []) };
    const p = printNow(root, async () => true, 1000, () => alive);
    alive = false;
    img.naturalWidth = 10;
    img.on.load();
    assert.equal(await p, 'cancelled');
    assert.equal(prints, 0, '치운 뒤에 window.print()를 불렀어요');
    assert.equal(cls.has(PRINTING), false, '치운 뒤에 인쇄 중 표시가 붙었어요');
    // ② 못 연 그림을 묻는 사이 치워짐 → [예]가 와도 인쇄하지 않아요.
    let alive2 = true;
    const bad = fakeImg();
    const root2 = { querySelectorAll: (sel) => (sel === 'img.fp-bg' ? [bad] : []) };
    const p2 = printNow(root2, async () => { alive2 = false; return true; }, 1000, () => alive2);
    bad.on.error();
    assert.equal(await p2, 'cancelled');
    assert.equal(prints, 0, '묻는 사이 치웠는데 window.print()를 불렀어요');
    assert.equal(cls.has(PRINTING), false);
    // ②-1 그림을 기다리는 사이 치워졌고 그림도 못 열었음(로그아웃으로 바탕 그림 요청이 401) → 로그인 화면 위에서 묻지 않아요.
    let alive3 = true;
    let asked = 0;
    const gone = fakeImg();
    const p21 = printNow({ querySelectorAll: (sel) => (sel === 'img.fp-bg' ? [gone] : []) }, async () => { asked += 1; return true; }, 1000, () => alive3);
    alive3 = false;
    gone.on.error();
    assert.equal(await p21, 'cancelled');
    assert.equal(asked, 0, '치운 뒤에 못 연 그림을 물었어요');
    assert.equal(prints, 0, '치운 뒤에 window.print()를 불렀어요');
    assert.equal(cls.has(PRINTING), false);
    // ③ 넷째 인자를 주지 않으면 지금처럼 인쇄해요.
    const ok = fakeImg();
    const p3 = printNow({ querySelectorAll: (sel) => (sel === 'img.fp-bg' ? [ok] : []) }, async () => true, 1000);
    ok.naturalWidth = 10;
    ok.on.load();
    assert.equal(await p3, 'printed');
    assert.equal(prints, 1);
  } finally {
    globalThis.window = saved.window;
    globalThis.document = saved.document;
  }
});
