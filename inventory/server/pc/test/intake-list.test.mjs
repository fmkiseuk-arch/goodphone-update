// [입고하기]의 셈(intake-list.js): 줄 합치기 · 찍개 짝짓기 · 모델 묶음 · 대수 · 거래처와 매장마다 나누기 · 보낸 묶음 · 적어 둔 목록.
// 화면도 서버도 없어요. 값은 모두 지어낸 것이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pair, readStock, scan } from '../paste-read.js';
import { wholeScan } from '../paste-everywhere.js';
import * as L from '../intake-list.js';

const APPLE1 = 'QW3RT5YU8P';
const APPLE2 = 'GPTEST0001';
const APPLE3 = 'GPTEST0002';
const EAN = '8806097679431';
const EAN2 = '0194253000006';
const SILVER = { model_id: 7, model_name: 'UIP17PR-256 (아이폰 17 프로 256G)', pet_name: '아이폰 17 프로 256G', colour: '실버', capacity: '256G' };
const ORANGE = { ...SILVER, model_id: 8, colour: '코스믹 오렌지' };
const S26 = { model_id: 9, model_name: 'SM-S942N_256G', pet_name: '갤럭시 S26 256G', colour: '블랙', capacity: '256G' };

const ENV = {
  role: 'office',
  suppliers: [{ supplier_id: 1, name: '가상거래처', default_carrier: 'SKT' }, { supplier_id: 2, name: '시험 도매', default_carrier: null }],
  carriers: ['SKT', 'KT', 'LG U+', '자급제'],
  receive_methods: ['parcel', 'quick', 'direct', 'other'],
  places: [{ place_id: 1, name: '가상1호점' }, { place_id: 2, name: '가상2호점' }],
  work: null, default_place_id: 1, names: [], last: null,
};
const STAFF = { ...ENV, role: 'staff', default_place_id: null, work: { working: true, place_id: 1, place_name: '가상1호점', unmapped: false } };
const OPT = { suppliers: ENV.suppliers.map(s => s.name), places: ENV.places.map(p => p.name) };

const paste = (list, text, env = ENV, via = 'paste') => L.addRead(list, readStock(text, OPT), via, env);
const shoot = (list, line, env = ENV, via = 'scan') => {
  const hit = scan(line);
  return hit.kind === 'ean' ? L.scanEan(list, hit.gtin) : L.scanUnit(list, hit, via, env);
};
/** 서버가 답한 셈 치기: more(row) → 답에 얹을 칸. */
const look = (list, more = () => ({}), env = ENV) => {
  const ask = L.takeAsk(list, env);
  if (!ask) return null;
  L.putSeen(list, ask, { rows: ask.body.rows.map(r => ({ brand: r.brand, number: r.number, verdict: 'new', message: null, where: null, group: r.gtin && !r.gtin_doubt ? `gtin:${r.gtin}` : r.name ? `text:${r.name.replace(/\s/g, '')}` : null, model: null, how: null, candidates: [], suggest: null, kind_warn: false, ...more(r) })) });
  return ask;
};
const nums = list => list.rows.map(r => r.number);
/** 거래처 이름을 적은 글: 운송장은 있을 때만요. */
const from = (name, number, tracking) => `거래처: ${name}\nUIP17PR-256 실버 ${number} SKT${tracking ? `\n운송장 ${tracking}` : ''}`;
const row = (list, number) => list.rows.find(r => r.number === number);
const texts = (list, number, env = ENV) => L.notesOf(list, row(list, number), env).map(t => t.text).join(' / ');
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(n += 1).padStart(12, '0')}`;

// ───────── 줄 합치기 ─────────

test('add: 붙인 글의 폰이 차례대로 들어가고 다시 붙이면 한 번만 세요', () => {
  const list = L.newList();
  const a = paste(list, `UIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}\n1234567`);
  assert.deepEqual(nums(list), [APPLE1, APPLE2, '1234567']);
  assert.deepEqual([a.added.length, a.same.length, a.filled.length], [3, 0, 0]);
  assert.deepEqual(list.rows.map(r => r.via), ['paste', 'paste', 'paste']);
  const b = paste(list, `UIP17PR-256 실버 ${APPLE2}\n${APPLE3}`);
  assert.deepEqual(nums(list), [APPLE1, APPLE2, '1234567', APPLE3]);
  assert.deepEqual([b.added.length, b.same.length], [1, 1]);
});

test('fill: 이미 있는 번호는 빈 칸만 채우고, 적힌 것은 바꾸지 않아요', () => {
  const list = L.newList();
  paste(list, `${APPLE1}\nUIP17PR-256 실버 ${APPLE2} KT`);
  look(list, r => (r.name ? { model: SILVER, how: 'name' } : {}));
  const r = paste(list, `UIP17-256 블랙 ${APPLE1} SKT\nUIP17-256 블랙 ${APPLE2} SKT`);
  assert.deepEqual([r.added.length, r.filled.length, r.same.length], [0, 1, 1]);
  assert.deepEqual([row(list, APPLE1).name, row(list, APPLE1).carrier], ['UIP17-256 블랙', 'SKT']);
  assert.deepEqual([row(list, APPLE2).name, row(list, APPLE2).carrier], ['UIP17PR-256 실버', 'KT']);
  // 이름이 새로 생긴 줄만 서버에 다시 물어요
  assert.deepEqual(L.takeAsk(list).body.rows.map(x => x.number), [APPLE1]);
});

test('fill: 고친 시트를 다시 붙이면 달라진 거래처 · 통신사 · 매장 · 입고가를 말없이 버리지 않고, 새 값으로 바꿀 수 있어요', () => {
  const sheet = (...lines) => ['일련번호\t모델명\t거래처\t통신사\t매장\t입고가', ...lines.map((x, i) => `${[APPLE1, APPLE2, APPLE3][i]}\tUIP17PR-256 실버\t${x}`)].join('\n');
  const values = (list, x) => { const { supplier, carrier, place, cost } = row(list, x); return [supplier, carrier, place, cost]; };
  const OLD = sheet('가상거래처\tSKT\t가상1호점\t1,550,000', '시험 도매\tKT\t가상2호점\t1,550,000', '시험 도매\tKT\t가상2호점\t1,550,000');
  const NEW = sheet('시험 도매\tSKT\t가상1호점\t1,500,000', '시험 도매\tLG U+\t가상1호점\t1,550,000', '시험 도매\tKT\t가상2호점\t1,550,000');
  const list = L.newList();
  paste(list, OLD);
  assert.equal(L.changedText(list), '');
  paste(list, OLD);
  assert.equal(L.changedText(list), '', '같은 시트를 또 붙였는데 다르다고 했어요');
  const r = paste(list, NEW);
  assert.deepEqual([r.added.length, r.filled.length, r.same.length, r.differ.length], [0, 0, 3, 2]);
  assert.equal(L.changedText(list), '이미 있는 2대가 새로 붙인 글과 달라요: 거래처 · 통신사 · 매장 · 입고가');
  assert.match(texts(list, APPLE1), /새로 붙인 글: 거래처 시험 도매 · 입고가 1,500,000원/);
  assert.match(texts(list, APPLE2), /새로 붙인 글: 통신사 LG U\+ · 매장 가상1호점/);
  assert.doesNotMatch(texts(list, APPLE3), /새로 붙인 글/);
  const before = [APPLE1, APPLE2, APPLE3].map(x => values(list, x));
  assert.deepEqual(before, [[{ id: 1 }, 'SKT', 1, 1550000], [{ id: 2 }, 'KT', 2, 1550000], [{ id: 2 }, 'KT', 2, 1550000]], '묻지도 않고 바꿨어요');
  // 새로 고쳐도 남아요. 누르면 바뀌고, 그것도 되돌려져요
  const kept = L.unpack(L.pack(list, 'office:7'), 'office:7');
  const { out, token } = L.track(kept, () => L.takeChanged(kept));
  assert.equal(out, 2);
  assert.deepEqual([APPLE1, APPLE2, APPLE3].map(x => values(kept, x)), [[{ id: 2 }, 'SKT', 1, 1500000], [{ id: 2 }, 'LG U+', 1, 1550000], [{ id: 2 }, 'KT', 2, 1550000]]);
  assert.equal(L.changedText(kept), '');
  L.undo(kept, token);
  assert.deepEqual([APPLE1, APPLE2, APPLE3].map(x => values(kept, x)), before);
  assert.match(L.changedText(kept), /^이미 있는 2대가/);
  // 그대로 두기로 했거나 손으로 같은 값을 골랐으면 더 안 물어요
  L.keepChanged(kept);
  assert.equal(L.changedText(kept), '');
  L.setRow(list, row(list, APPLE2).id, 'carrier', 'LG U+');
  assert.match(texts(list, APPLE2), /새로 붙인 글: 매장 가상1호점 \//);
  // 앞의 값으로 다시 붙이면 달라진 것이 없어요
  paste(list, sheet('가상거래처\tSKT\t가상1호점\t1,550,000', '시험 도매\tLG U+\t가상2호점\t1,550,000'));
  assert.equal(L.changedText(list), '');
  // 직원에게는 입고가 · 매장 얘기를 하지 않아요
  const mine = L.newList();
  paste(mine, OLD, STAFF);
  paste(mine, NEW, STAFF);
  assert.equal(L.changedText(mine), '이미 있는 2대가 새로 붙인 글과 달라요: 거래처 · 통신사');
  assert.doesNotMatch(`${texts(mine, APPLE1, STAFF)}${JSON.stringify(mine)}`, /입고가 \d|15[05]0000/);
});

const A16 = { model_id: 12, model_name: 'SM-A166N', pet_name: '갤럭시 A16 5G', colour: '블랙', capacity: '128G' };
/** 서버가 찾은 셈 치는 모델: 글의 색을 보고요. 색을 나눈 것(split)도 진짜 서버처럼 줘요. */
const hued = r => {
  const colour = (/실버|코스믹 오렌지|딥블루|블루|블랙|새벽빛/.exec(r.name || '') || [null])[0];
  return { split: r.name ? { model: null, colour, capacity: null } : null, ...(/A16 ?5G/.test(r.name || '') ? { model: A16, how: 'name' } : /17\s?(?:PR|프로(?!맥))/.test(r.name || '') && ['실버', '코스믹 오렌지'].includes(colour) ? { model: colour === '실버' ? SILVER : ORANGE, how: 'name' } : {}) };
};

test('fill: 고쳐 보낸 글의 모델 · 색을 말없이 버리지 않아요. 새 값으로 바꾸면 그 글로 다시 물어요', () => {
  const list = L.newList();
  paste(list, `UIP17PR-256 실버 ${APPLE1} KT\nUIP17PR-256 실버 ${APPLE2} KT`);
  look(list, hued);
  const NEW = `UIP17PR-256 실버 ${APPLE1} KT\nUIP17PR-256 코스믹 오렌지 ${APPLE2} KT`;
  const r = paste(list, NEW);
  assert.deepEqual([r.same.length, r.differ, row(list, APPLE2).name], [2, [row(list, APPLE2).id], 'UIP17PR-256 실버'], '묻지도 않고 바꿨거나 말을 안 했어요');
  assert.equal(L.changedText(list), `${APPLE2}이(가) 새로 붙인 글과 달라요: 모델`);
  assert.match(texts(list, APPLE2), /새로 붙인 글: 모델 UIP17PR-256 코스믹 오렌지/);
  assert.equal(L.takeAsk(list), null, '바꾸지도 않았는데 서버에 물었어요');
  // 앞의 글을 또 붙이면 달라진 것이 없어요
  paste(list, `UIP17PR-256 실버 ${APPLE2} KT`);
  assert.deepEqual([L.changedText(list), row(list, APPLE2).next], ['', null]);
  paste(list, NEW);
  assert.deepEqual(L.startSends(L.unpack(L.pack(list, 'a'), 'a'), ENV, uuid)[0].body.units.map(u => u.model_id), [7, 7], '누르기 전에는 앞의 값이에요');
  const { out, token } = L.track(list, () => L.takeChanged(list));
  assert.deepEqual([out, row(list, APPLE2).name, L.changedText(list), L.modelOf(list, row(list, APPLE2))], [1, 'UIP17PR-256 코스믹 오렌지', '', null], '답이 오기 전에도 앞의 모델이면 안 돼요');
  assert.deepEqual(look(list, hued).body.rows.map(x => x.name), ['UIP17PR-256 코스믹 오렌지']);
  assert.deepEqual(list.rows.map(x => L.modelOf(list, x).model.model_id), [7, 8]);
  // 새 글을 또 붙여도 이제 같은 글이에요. 앞의 값 그대로 두면 더 안 물어요
  paste(list, NEW);
  assert.equal(L.changedText(list), '');
  L.undo(list, token);
  look(list, hued);
  assert.deepEqual([L.changedText(list), list.rows.map(x => L.modelOf(list, x).model.model_id)], [`${APPLE2}이(가) 새로 붙인 글과 달라요: 모델`, [7, 7]]);
  L.keepChanged(list);
  assert.equal(L.changedText(list), '');
});

test('fill: 새 값으로 바꾸면 앞의 글로 고른 모델은 풀려요. 서버에 못 물어봐도 앞의 모델로 안 들어가고, 되돌리면 고른 것도 돌아와요', () => {
  for (const scope of ['row', 'group', 'always', 'held']) {
    const list = L.newList();
    L.defaults(list, ENV);
    paste(list, `거래처: 가상거래처\n아이폰 17 프로 256 새벽빛 ${APPLE1} KT\n아이폰 17 프로 256 새벽빛 ${APPLE2} KT`);
    look(list, hued);
    L.pickRow(list, row(list, APPLE2).id, { model: SILVER }, scope === 'held' ? 'group' : scope);
    // 고른 뒤에 상품 바코드가 붙어 묶음이 바뀌었어요
    if (scope === 'held') { row(list, APPLE2).gtin = EAN; L.lookAll(list); look(list, hued); assert.ok(row(list, APPLE2).held); }
    paste(list, `아이폰 17 프로 256 별빛 ${APPLE2} KT`);
    const { token } = L.track(list, () => L.takeChanged(list));
    const model = () => (L.modelOf(list, row(list, APPLE2)) || {}).model;
    assert.deepEqual([row(list, APPLE2).look, model()], ['wait', undefined], scope);
    L.askFailed(list, L.takeAsk(list, ENV));
    assert.deepEqual(L.startSends(L.unpack(L.pack(list, 'a'), 'a'), ENV, uuid)[0].body.units.map(u => [u.name, u.model_id ?? null])[1], ['아이폰 17 프로 256 별빛', null], scope);
    L.askAgain(list);
    look(list, hued);
    assert.deepEqual([model(), L.openGroups(list, ENV).some(g => g.key === 'text:아이폰17프로256별빛')], [undefined, true], `${scope}: 다시 골라 달라고 하지 않아요`);
    L.undo(list, token);
    look(list, hued);
    assert.deepEqual([row(list, APPLE2).name, model()], ['아이폰 17 프로 256 새벽빛', SILVER], scope);
  }
});

test('fill: 같은 폰을 띄어쓰기만 다르게 적었거나 용량 · 색을 덜 적은 글이면 조용해요. 프로맥스 → 프로처럼 덜 적어서 다른 폰이 되는 글은 말해요', () => {
  const told = (was, now, number = APPLE1) => {
    const list = L.newList();
    paste(list, `${was} ${number}`);
    look(list, hued);
    paste(list, now ? `${now} ${number}` : number);
    return L.changedText(list) !== '';
  };
  for (const [was, now] of [
    ['UIP17PR-256 실버', 'UIP17PR-256 실버'], ['UIP17PR-256 실버', 'uip17pr 256 실버'], ['17프로 256 새벽빛', '17 프로256 새벽빛'], ['17프로 256GB 새벽빛', '17프로 256 새벽빛'],
    ['UIP17PR-256 실버', 'UIP17PR 실버'], ['UIP17PR-256 실버', 'UIP17PR-256'], ['아이폰 17 프로 256 새벽빛', '17프로 새벽빛'], ['17프로 256 새벽빛', '새벽빛 아이폰 17 프로'], ['17프로 1TB 새벽빛', '17프로 1테라'],
    // 이 줄의 모델을 다 적은 다른 표기
    ['UIP17PR-256 실버', '17프로 256 실버'], ['17프로 256 실버', 'UIP17PR-256 실버'], ['17프로 256 실버', '아이폰17프로 실버 256G'],
    ['UIP17PR-256 실버', '17프로 256'], ['UIP17PR-256 실버', '17프로 실버'], ['UIP17PR-256 실버', '아이폰 17 프로'],
    // 단가표처럼 영어로 적었거나 줄여 적은 글
    ['17프로 256 실버', '아이폰 17 PRO 256GB 실버'], ['17프로 256 실버', '17P 256 실버'], ['17P 256 실버', '17프로 256'], ['17프로 256 실버', 'iPhone 17 Pro 256GB Silver'], ['UIP17PR-256 실버', '17 Pro 256 SILVER'],
    ['17프로맥스 256 실버', '17 PRO MAX 256 실버'], ['17프로맥스 256 실버', '17PM 256 실버'], ['17프맥 256 실버', '아이폰 17 프로 맥스 256'], ['17 256 화이트', '아이폰17 256G WHITE'], ['17프로 256 딥블루', '17 Pro 256GB Deep Blue'],
    // 번호만 다시 붙인 글
    ['UIP17PR-256 실버', ''],
  ]) assert.equal(told(was, now), false, `${was} → ${now}`);
  for (const [was, now] of [
    ['17프로맥스 256 실버', '17프로 256 실버'], ['17프로 256 실버', '17 256 실버'], ['17프로 256 실버', '17프로맥스 256 실버'], ['UIP17PR-256 실버', '17 256 실버'],
    ['UIP17PR-256 실버', '17 256'], ['UIP17PR-256 실버', '17프로 512'], ['UIP17PR-256 실버', '17프로맥스'], ['UIP17PR-256 실버', '17프로 딥블루'],
    ['17프로 256 실버', '17프로 512 실버'], ['17프로 256 실버', '17프로 256 딥블루'], ['17프로 256 딥블루', '17프로 256 블루'], ['17프로 실버', '17프로 512 실버'],
    ['17프로 256 실버', '17 PRO MAX 256 실버'], ['17프로 256 실버', '17PM 256 실버'], ['17프로맥스 256 실버', '17P 256 실버'], ['17프로 256 실버', '17 Pro 512 실버'], ['17프로 256 실버', '17 Pro 256 DEEP BLUE'], ['17프로 256 실버', '17 256 SILVER'],
    // 16P는 플러스인지 프로인지 몰라요
    ['16프로 256 화이트', '16P 256 화이트'],
  ]) assert.equal(told(was, now), true, `${was} → ${now}`);
  for (const [was, now] of [
    ['A16 5G 128기가 블랙', '갤럭시 A16 5G 128 블랙'], ['S26 256 블랙', 'S26 5G 256 블랙'], ['S26 256 블랙', '갤럭시 S26 5G 256GB BLACK'], ['S26 울트라 256 블랙', 'S26 Ultra 256 블랙'], ['S26 울트라 256 블랙', 'S26U 256 블랙'],
    ['S26 플러스 256 블랙', 'S26+ 256 블랙'], ['플립7 256 블루', '갤럭시 Z Flip7 5G 256GB 블루'], ['폴드7 512 블루', 'Z폴드7 512 블루'],
  ]) assert.equal(told(was, now, '7700101'), false, `${was} → ${now}`);
  for (const [was, now] of [
    ['S26 울트라 256 블랙', 'S26 256 블랙'], ['S26 256 블랙', 'S26 플러스 256 블랙'], ['A16 5G 128 블랙', 'A16 128 블랙'], ['A16 5G 128 블랙', 'A165 128 블랙'], ['A17 128 블랙', 'A17 5G 128 블랙'],
    ['S26 울트라 256 블랙', 'S26 5G 256 블랙'], ['S26 256 블랙', 'S26+ 256 블랙'], ['S26 256 블랙', 'S26U 256 블랙'], ['S26 256 블랙', 'S25 5G 256 블랙'], ['플립7 256 블루', '플립6 5G 256 블루'], ['플립7 256 블루', '폴드7 256 블루'],
  ]) assert.equal(told(was, now, '7700101'), true, `${was} → ${now}`);
  // 견준 답을 기억해 둬요: 글이 같아도 그 줄의 모델 · 색 · 앞의 글이 다르면 다른 답이에요
  const ask = (was, now, colour, model) => {
    const list = L.newList();
    paste(list, `${was} ${APPLE1}`);
    look(list, () => ({ split: { model: null, colour, capacity: null }, ...(model && { model, how: 'name' }) }));
    paste(list, `${now} ${APPLE1}`);
    return L.changedText(list) !== '';
  };
  assert.deepEqual([SILVER, ORANGE, null].map(m => ask('UIP17PR-256 실버', '17프로 256 실버', '실버', m)), [false, true, true]);
  assert.deepEqual(['실버', null, '실버'].map(c => ask('UIP17PR-256 실버', 'UIP17PR-256', c)), [false, true, false]);
  assert.deepEqual(['UIP17PM-256 실버', 'UIP17PR-256 실버'].map(was => ask(was, 'UIP17PR-256 실버', '실버')), [true, false]);
});

test('fill: 상품 바코드가 붙은 폰도 새 값으로 바꾸면 새 글의 모델이에요. 앞의 바코드가 새 글을 말없이 이기지 않아요', () => {
  // 서버처럼 글보다 상품 바코드를 먼저 봐요. 짝을 모르는 것(gtin_doubt)은 안 봐요
  const see = r => ({ ...hued(r), ...(r.gtin && !r.gtin_doubt ? { model: { [EAN]: SILVER, [EAN2]: ORANGE }[r.gtin], how: 'gtin' } : {}) });
  const now = (list, n = APPLE2) => [row(list, n).name, L.modelOf(list, row(list, n)).model.model_id, texts(list, n).includes('상품 바코드')];
  const sheet = (colour, ean) => `모델명\t색상\t상품바코드\t일련번호\nUIP17PR-256\t실버\t${EAN}\t${APPLE1}\nUIP17PR-256\t${colour}\t${ean}\t${APPLE2}`;
  // 상품 바코드 칸까지 고쳐 보낸 표
  let list = L.newList();
  paste(list, sheet('실버', EAN));
  look(list, see);
  paste(list, sheet('코스믹 오렌지', EAN2));
  assert.equal(L.changedText(list), `${APPLE2}이(가) 새로 붙인 글과 달라요: 모델`);
  const { token } = L.track(list, () => L.takeChanged(list));
  assert.deepEqual(look(list, see).body.rows.map(r => [r.gtin, r.gtin_doubt]), [[EAN2, false]]);
  assert.deepEqual([now(list), now(list, APPLE1)], [['UIP17PR-256 코스믹 오렌지', 8, false], ['UIP17PR-256 실버', 7, false]]);
  L.undo(list, token);
  look(list, see);
  assert.deepEqual([now(list), row(list, APPLE2).gtin], [['UIP17PR-256 실버', 7, false], EAN]);
  // 바코드 없이 고쳐 보낸 글: 앞의 상품 바코드는 믿지 않아요
  paste(list, `UIP17PR-256 코스믹 오렌지 ${APPLE2}`);
  L.takeChanged(list);
  assert.deepEqual(look(list, see).body.rows.map(r => [r.gtin, r.gtin_doubt]), [[EAN, true]]);
  assert.deepEqual(now(list), ['UIP17PR-256 코스믹 오렌지', 8, false]);
  assert.deepEqual(L.startSends(list, ENV, uuid)[0].body.units.map(u => [u.model_id, u.gtin_doubt]), [[7, false], [8, true]]);
  // 앞의 글에 없던 상품 바코드도 새 글의 모델과 한몸이에요: 누르기 전에 바코드만 채워서 모델을 바꾸지 않아요
  for (const take of [true, false]) {
    list = L.newList();
    paste(list, `UIP17PR-256 실버 ${APPLE2}`);
    look(list, see);
    paste(list, sheet('코스믹 오렌지', EAN2));
    look(list, see);
    assert.deepEqual([now(list), row(list, APPLE2).gtin, L.changedText(list)], [['UIP17PR-256 실버', 7, false], null, `${APPLE2}이(가) 새로 붙인 글과 달라요: 모델`]);
    if (take) L.takeChanged(list); else L.keepChanged(list);
    look(list, see);
    assert.deepEqual([now(list), row(list, APPLE2).gtin], take ? [['UIP17PR-256 코스믹 오렌지', 8, false], EAN2] : [['UIP17PR-256 실버', 7, false], null]);
  }
  // 번호가 같이 적힌 제 라벨이 말한 모델은 글이 못 바꿔요: 바꿀 수 없는 것을 바꾸겠냐고 묻지 않아요
  for (const how of ['label_key', 'code']) {
    list = L.newList();
    paste(list, `UIP17PR-256 실버 ${APPLE2}`);
    look(list, () => ({ model: SILVER, how }));
    paste(list, `UIP17PR-256 코스믹 오렌지 ${APPLE2}`);
    assert.equal(L.changedText(list), '', how);
  }
});

test('fill: 상자에서 직접 찍은 상품 바코드는 새 값으로 바꿔도 그대로예요. 글과 다르면 모델을 비우고, 바코드가 말하는 모델을 까닭으로 말해요', () => {
  // 진짜 서버처럼 상품 바코드와 글이 다르면 모델을 비우고, 바코드의 모델을 후보의 맨 앞에 둬요. 까닭은 말해 주지 않아요
  const see = r => {
    const said = hued(r), box = r.gtin && !r.gtin_doubt ? { [EAN]: SILVER, [EAN2]: ORANGE }[r.gtin] : null;
    if (!box) return said;
    return said.model && said.model.model_id !== box.model_id ? { ...said, model: null, how: null, candidates: [box, said.model] } : { ...said, model: box, how: 'gtin' };
  };
  const WHY = '상자에서 찍은 상품 바코드는 UIP17PR-256 (아이폰 17 프로 256G) · 실버예요. 글과 다르니 상자를 보고 모델을 골라 주세요';
  const now = (list, n) => { const r = row(list, n); return [r.gtin, r.gtin_doubt, r.paired, (L.modelOf(list, r) || {}).model || null, texts(list, n).includes(WHY)]; };
  const list = L.newList();
  for (const line of [APPLE1, EAN, APPLE2, EAN]) shoot(list, line);
  look(list, see);
  paste(list, `UIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 코스믹 오렌지 ${APPLE2}`);
  look(list, see);
  // 처음 붙인 글이 바코드와 다른 폰
  assert.deepEqual([now(list, APPLE1), now(list, APPLE2)], [[EAN, false, true, SILVER, false], [EAN, false, true, null, true]]);
  // 고쳐 보낸 글로 바꾼 폰도 똑같아요. 글에 상품 바코드가 적혀 있어도 직접 찍은 것이 먼저예요
  for (const text of [`UIP17PR-256 코스믹 오렌지 ${APPLE1}`, `모델명\t색상\t상품바코드\t일련번호\nUIP17PR-256\t코스믹 오렌지\t${EAN2}\t${APPLE1}`]) {
    paste(list, text);
    assert.equal(L.changedText(list), `${APPLE1}이(가) 새로 붙인 글과 달라요: 모델`);
    const { token } = L.track(list, () => L.takeChanged(list));
    assert.deepEqual(look(list, see).body.rows.map(r => [r.name, r.gtin, r.gtin_doubt]), [['UIP17PR-256 코스믹 오렌지', EAN, false]]);
    assert.deepEqual(now(list, APPLE1), [EAN, false, true, null, true]);
    // 다시 묻거나 이어 찍거나 새로 고쳐도 까닭이 남아요. 고르면 없어져요
    const kept = L.unpack(L.pack(list, 'a'), 'a');
    L.lookAll(kept);
    look(kept, see);
    for (const line of [APPLE3, EAN]) shoot(kept, line);
    look(kept, see);
    assert.deepEqual([now(kept, APPLE1), now(kept, APPLE3)], [[EAN, false, true, null, true], [EAN, false, true, SILVER, false]]);
    L.pickRow(kept, row(kept, APPLE1).id, { model: ORANGE }, 'row');
    assert.deepEqual(now(kept, APPLE1), [EAN, false, true, ORANGE, false]);
    L.undo(list, token);
    look(list, see);
    assert.deepEqual([row(list, APPLE1).name, now(list, APPLE1)], ['UIP17PR-256 실버', [EAN, false, true, SILVER, false]]);
    L.keepChanged(list);
  }
  // 글을 먼저 붙이고 찍어도 같아요. 확인 대기에 있는 폰도 말해요
  for (const where of [{}, { verdict: 'blocked', state: 'pending', message: '확인 대기에 있어요', where: { unit_id: 'u1', batch_id: 'b1', left: ['model'] } }]) {
    const late = L.newList();
    paste(late, `UIP17PR-256 코스믹 오렌지 ${APPLE1}`);
    look(late, r => ({ ...see(r), ...where }));
    shoot(late, APPLE1);
    shoot(late, EAN);
    look(late, r => ({ ...see(r), ...where }));
    assert.deepEqual(now(late, APPLE1), [EAN, false, true, null, true]);
  }
  // 모르는 상품 바코드이거나 글과 바코드가 같은 폰이면(폰클 이름만 모르는 폰) 다르다고 하지 않아요
  const OTHER = { ...SILVER, model_id: 17, model_name: 'AIP17PR-256 (아이폰 17 프로 256G)' };
  for (const [first, then] of [[{ model: null, candidates: [SILVER, ORANGE] }, { model: null, candidates: [SILVER, ORANGE] }], [{ model: SILVER, how: 'gtin' }, { model: null, by_supplier: true, candidates: [SILVER, OTHER] }]]) {
    for (const text of ['UIP17PR-256 실버', '17 pro 256 silver']) {
      const calm = L.newList();
      for (const line of [APPLE1, EAN]) shoot(calm, line);
      look(calm, () => first);
      paste(calm, `${text} ${APPLE1}`);
      look(calm, () => then);
      assert.deepEqual([row(calm, APPLE1).name, L.modelOf(calm, row(calm, APPLE1)), texts(calm, APPLE1).includes('상자에서 찍은')], [text, null, false]);
    }
  }
});

test('fill: 상자 사진에서 확실하게 읽은 상품 바코드도 찍개로 찍은 것처럼, 새 값으로 바꿔도 그대로예요. 짝이 확실하지 않던 것은 글이 먼저예요', () => {
  const see = r => {
    const said = hued(r), box = r.gtin && !r.gtin_doubt ? { [EAN]: SILVER, [EAN2]: ORANGE }[r.gtin] : null;
    if (!box) return said;
    return said.model && said.model.model_id !== box.model_id ? { ...said, model: null, how: null, candidates: [box, said.model] } : { ...said, model: box, how: 'gtin' };
  };
  const WHY = '상품 바코드는 UIP17PR-256 (아이폰 17 프로 256G) · 실버예요. 글과 다르니 상자를 보고 모델을 골라 주세요';
  const photo = (list, gtin = EAN, gtin_doubt = false) => { L.addUnits(list, [{ brand: 'apple', number: APPLE1, raw: `S${APPLE1}`, format: 'CODE_128', gtin, gtin_doubt }], 'photo', ENV); look(list, see); };
  const text = (list, said) => { paste(list, said); look(list, see); };
  const now = list => { const r = row(list, APPLE1); return [r.gtin, r.gtin_doubt, (L.modelOf(list, r) || {}).model || null, texts(list, APPLE1).includes(WHY)]; };
  const NAME = `UIP17PR-256 실버 ${APPLE1}`, FIXED = `UIP17PR-256 코스믹 오렌지 ${APPLE1}`, SHEET = `모델명\t색상\t상품바코드\t일련번호\nUIP17PR-256`;
  // 사진 → 글, 글 → 사진, 상품 바코드도 적힌 표 → 같은 것을 읽은 사진. 고쳐 보낸 글에 다른 상품 바코드가 적혀 있어도요
  for (const start of [l => { photo(l); text(l, NAME); }, l => { text(l, NAME); photo(l); }, l => { text(l, `${SHEET}\t실버\t${EAN}\t${APPLE1}`); photo(l); }]) {
    for (const said of [FIXED, `${SHEET}\t코스믹 오렌지\t${EAN2}\t${APPLE1}`]) {
      const list = L.newList();
      start(list);
      assert.deepEqual(now(list), [EAN, false, SILVER, false]);
      const kept = L.unpack(L.pack(list, 'a'), 'a');
      for (const l of [list, kept]) {
        text(l, said);
        assert.equal(L.changedText(l), `${APPLE1}이(가) 새로 붙인 글과 달라요: 모델`);
        const { token } = L.track(l, () => L.takeChanged(l));
        look(l, see);
        assert.deepEqual([row(l, APPLE1).name, ...now(l)], ['UIP17PR-256 코스믹 오렌지', EAN, false, null, true]);
        L.undo(l, token);
        look(l, see);
        assert.deepEqual([row(l, APPLE1).name, ...now(l)], ['UIP17PR-256 실버', EAN, false, SILVER, false]);
      }
    }
  }
  // 상품 바코드만 다르게 적힌 글로는 안 바꾸고 말해요. 다시 올린 사진은 그것도 상자의 것이라 물어요
  const code = L.newList();
  photo(code);
  text(code, `일련번호\t상품바코드\n${APPLE1}\t${EAN2}`);
  assert.deepEqual([L.changedText(code), L.takeChanged(code), row(code, APPLE1).gtin], ['', 0, EAN]);
  assert.match(texts(code, APPLE1), /새로 붙인 글의 상품 바코드가 상자에서 찍은 것과 달라요\. 상자를 봐 주세요/);
  photo(code, EAN2);
  assert.equal(L.changedText(code), `${APPLE1}이(가) 새로 붙인 글과 달라요: 상품 바코드`);
  L.takeChanged(code);
  look(code, see);
  text(code, NAME);
  assert.deepEqual([row(code, APPLE1).gtin, row(code, APPLE1).gtin_doubt, L.modelOf(code, row(code, APPLE1))], [EAN2, false, null]);
  // 그 상품 바코드를 보고 사람이 고른 모델도 새 글이 못 이겨요
  const by = L.newList();
  L.addUnits(by, [{ brand: 'apple', number: APPLE1, gtin: EAN2 }], 'photo', ENV);
  const none = r => (r.name ? { ...hued(r), model: null } : { model: null });
  look(by, none);
  L.pickRow(by, row(by, APPLE1).id, { model: SILVER }, 'group');
  paste(by, NAME);
  look(by, none);
  paste(by, FIXED);
  L.takeChanged(by);
  look(by, none);
  assert.deepEqual([L.modelOf(by, row(by, APPLE1)).model, texts(by, APPLE1).includes('상자에서 찍은 상품 바코드로 고른 모델이라 새 글과 달라요')], [SILVER, true]);
  // 어느 폰의 것인지 확실하지 않던 것은 고쳐 보낸 글대로예요
  const vague = L.newList();
  photo(vague, EAN, true);
  text(vague, NAME);
  text(vague, FIXED);
  L.takeChanged(vague);
  look(vague, see);
  assert.deepEqual(L.modelOf(vague, row(vague, APPLE1)).model, ORANGE);
});

test('fill: 번호 바코드나 번호의 갈래가 글과 달라서 비운 폰은, 찍은 상품 바코드의 모델을 안다고 하지 않아요', () => {
  const [A17, FLIP] = [['SM-A175N_128G', '갤럭시 A17'], ['SM-F766N_256G', '갤럭시 Z 플립7']].map(([model_name, pet_name], i) => ({ model_id: 20 + i, model_name, pet_name, colour: '블루', capacity: null }));
  for (const why of [{ code_warn: '번호 바코드는 SM-A175인데 글은 달라요(SM-F766). 모델을 골라 주세요' }, { kind_warn: true, message: '번호는 갤럭시인데 글은 아이폰이에요' }]) {
    const list = L.newList();
    for (const line of [APPLE1, EAN]) shoot(list, line);
    look(list);
    paste(list, `SM-F766N_256G 블루 ${APPLE1} KT`);
    // 서버는 글과 견준 것을 후보로 줘요: 맨 앞은 상품 바코드가 아니라 번호 바코드의 기종이에요
    look(list, () => ({ model: null, candidates: [A17, FLIP], ...why }));
    const said = texts(list, APPLE1);
    assert.deepEqual([said.includes(why.code_warn || why.message), said.includes('상품 바코드는')], [true, false], said);
  }
});

test('pick: 같은 상품 바코드의 폰 가운데 글과 달라 모델이 빈 폰이 있어도, 이 번호만 · 이번만 · 다음부터도는 물을 때 센 폰을 모두 바꿔요', () => {
  const see = r => ({ ...hued(r), ...(r.gtin !== EAN ? {} : /오렌지/.test(r.name || '') ? { model: null, how: null, candidates: [SILVER, ORANGE] } : { model: SILVER, how: 'gtin' }) });
  const models = list => list.rows.map(r => (L.modelOf(list, r) || { model: {} }).model.model_id ?? null);
  for (const from of [APPLE1, APPLE2]) for (const scope of ['row', 'group', 'always']) {
    const list = L.newList();
    L.setHead(list, 'supplier', { id: 1 }, ENV);
    for (const line of [APPLE1, EAN, APPLE2, EAN]) shoot(list, line);
    look(list, see);
    paste(list, `UIP17PR-256 실버 ${APPLE1} SKT\nUIP17PR-256 코스믹 오렌지 ${APPLE2} SKT`);
    look(list, see);
    const { id } = row(list, from);
    assert.deepEqual([models(list), L.sameGroup(list, id)], [[7, null], 2]);
    L.pickRow(list, id, { model: ORANGE }, scope);
    const all = scope !== 'row';
    assert.deepEqual([models(list), list.rebind], [all ? [8, 8] : from === APPLE1 ? [8, null] : [7, 8], scope === 'always' ? [`gtin:${EAN}`] : []], `${from} ${scope}`);
    if (!all) continue;
    const [{ body }] = L.startSends(list, ENV, uuid);
    assert.deepEqual(body.units.map(u => [u.model_id, u.picked]), Array(2).fill([8, scope === 'always']), `${from} ${scope}`);
  }
});

test('fill: 글과 상품 바코드가 달라서 비워 둔 폰의 모델을 골라도, 같은 바코드의 다른 폰까지 말없이 바뀌지 않아요', () => {
  const see = r => ({ ...hued(r), ...(r.gtin !== EAN ? {} : /오렌지/.test(r.name || '') ? { model: null, how: null, candidates: [SILVER, ORANGE] } : { model: SILVER, how: 'gtin' }) });
  const models = list => list.rows.map(r => (L.modelOf(list, r) || { model: {} }).model.model_id ?? null);
  const list = L.newList();
  for (const line of [APPLE1, EAN, APPLE2, EAN, APPLE3, EAN]) shoot(list, line);
  paste(list, `UIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 코스믹 오렌지 ${APPLE2}\nUIP17PR-256 코스믹 오렌지 ${APPLE3}`);
  look(list, see);
  const [g] = L.openGroups(list, ENV);
  assert.deepEqual([models(list), g.key, g.count], [[7, null, null], `gtin:${EAN}`, 2]);
  assert.equal(L.pickGroup(list, g.key, { model: ORANGE }), false, '같은 바코드를 모두 바꾸는 것이 아니에요');
  assert.deepEqual([models(list), list.picks, L.openGroups(list, ENV)], [[7, 8, 8], {}, []]);
  // 뒤에 찍은 같은 상자도 그 바코드의 모델이에요. 바코드를 새로 가르치지도 않아요
  for (const line of ['GPTEST0003', EAN]) shoot(list, line);
  look(list, see);
  assert.deepEqual([models(list), L.startSends(list, ENV, uuid)[0].body.units.map(u => u.picked)], [[7, 8, 8, 7], [false, false, false, false]]);
  // 서버가 모르는 바코드는 전처럼 한 번 고르면 같은 바코드가 모두 그 모델이에요
  const fresh = L.newList();
  for (const line of [APPLE1, EAN2, APPLE2, EAN2]) shoot(fresh, line);
  look(fresh, see);
  assert.equal(L.pickGroup(fresh, `gtin:${EAN2}`, { model: SILVER }), true);
  assert.deepEqual(models(fresh), [7, 7]);
  // 그 바코드로 사람이 고른 모델도 새 글이 말없이 못 이겨요: 고른 모델 그대로 두고 다르다고 말해요. 다시 고르면 없어져요
  paste(fresh, `UIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}`);
  look(fresh, see);
  paste(fresh, `UIP17PR-256 코스믹 오렌지 ${APPLE2}`);
  const { token } = L.track(fresh, () => L.takeChanged(fresh));
  look(fresh, see);
  const SAID = '상자에서 찍은 상품 바코드로 고른 모델이라 새 글과 달라요. 상자를 봐 주세요';
  assert.deepEqual([models(fresh), texts(fresh, APPLE1).includes(SAID), texts(fresh, APPLE2).includes(SAID)], [[7, 7], false, true]);
  L.pickRow(fresh, row(fresh, APPLE2).id, { model: ORANGE }, 'row');
  assert.deepEqual([models(fresh), texts(fresh, APPLE2).includes(SAID)], [[7, 8], false]);
  L.undo(fresh, token);
  assert.equal(texts(fresh, APPLE2).includes(SAID), false);
});

test('fill: 상품 바코드만 고쳐 보낸 표도 다르다고 말하고, 새 값으로 바꾸면 그 바코드로 다시 물어요. 직접 찍은 바코드는 글이 못 바꿔요', () => {
  const see = r => ({ ...hued(r), ...(r.gtin && !r.gtin_doubt ? { model: { [EAN]: SILVER, [EAN2]: ORANGE }[r.gtin], how: 'gtin' } : {}) });
  const sheet = ean => `모델명\t상품바코드\t일련번호\n아이폰 17 프로 256\t${EAN}\t${APPLE1}\n아이폰 17 프로 256\t${ean}\t${APPLE2}`;
  const now = list => [row(list, APPLE2).gtin, (L.modelOf(list, row(list, APPLE2)) || { model: {} }).model.model_id ?? null];
  const list = L.newList();
  paste(list, sheet(EAN));
  look(list, see);
  paste(list, sheet(EAN));
  assert.equal(L.changedText(list), '', '같은 표를 또 붙였는데 다르다고 했어요');
  assert.equal(paste(list, sheet(EAN2)).differ.length, 1);
  assert.equal(L.changedText(list), `${APPLE2}이(가) 새로 붙인 글과 달라요: 상품 바코드`);
  assert.match(texts(list, APPLE2), new RegExp(`새로 붙인 글: 상품 바코드 ${EAN2}`));
  assert.deepEqual(now(list), [EAN, 7], '묻지도 않고 바꿨어요');
  const { token } = L.track(list, () => L.takeChanged(list));
  assert.deepEqual([now(list), L.changedText(list)], [[EAN2, null], ''], '답이 오기 전에 앞의 모델이면 안 돼요');
  assert.deepEqual(look(list, see).body.rows.map(r => [r.gtin, r.gtin_doubt]), [[EAN2, false]]);
  assert.deepEqual(now(list), [EAN2, 8]);
  L.undo(list, token);
  look(list, see);
  assert.deepEqual([now(list), L.changedText(list)], [[EAN, 7], `${APPLE2}이(가) 새로 붙인 글과 달라요: 상품 바코드`]);
  L.keepChanged(list);
  assert.deepEqual([now(list), L.changedText(list)], [[EAN, 7], '']);
  // 앞의 바코드를 보고 고른 모델은 그 바코드의 것이에요. 이 번호만 골라 둔 것은 그대로 두고 맞는지 물어요
  for (const scope of ['group', 'row']) {
    const mine = L.newList();
    paste(mine, sheet(EAN));
    look(mine);
    L.pickRow(mine, row(mine, APPLE2).id, { model: SILVER }, scope);
    paste(mine, sheet(EAN2));
    L.takeChanged(mine);
    look(mine, see);
    assert.deepEqual([now(mine), texts(mine, APPLE2).includes('바코드로 찾은 모델은 달라요')], scope === 'row' ? [[EAN2, 7], true] : [[EAN2, 8], false], scope);
  }
  // 확인 대기의 폰도요. 이미 못 믿게 된 바코드(gtin_doubt)는 묻지 않고 새것으로 채워요
  const there = L.newList();
  paste(there, sheet(EAN));
  look(there, r => ({ ...see(r), ...waits(11, ['model']) }));
  paste(there, sheet(EAN2));
  assert.match(texts(there, APPLE2), new RegExp(`새로 붙인 글: 상품 바코드 ${EAN2}`));
  L.takeChanged(there);
  assert.deepEqual(L.fillsOf(there, ENV).puts.map(([r]) => r.number), [APPLE1], '답이 오기 전에 앞의 모델을 넣으려고 해요');
  look(there, r => ({ ...see(r), ...waits(11, ['model']) }));
  assert.deepEqual(puts(there), [[APPLE1, { model: SILVER }], [APPLE2, { model: ORANGE }]]);
  const doubted = L.newList();
  paste(doubted, sheet(EAN));
  Object.assign(row(doubted, APPLE2), { gtin_doubt: true });
  look(doubted, see);
  paste(doubted, sheet(EAN2));
  assert.deepEqual([L.changedText(doubted), row(doubted, APPLE2).gtin, row(doubted, APPLE2).gtin_doubt], ['', EAN2, false]);
  // 상자에서 직접 찍은 것은 안 바꾸고 노란 글로만 말해요. 찍은 것과 같은 표를 다시 붙이면 없어져요
  const SAID = '새로 붙인 글의 상품 바코드가 상자에서 찍은 것과 달라요. 상자를 봐 주세요';
  const shot = L.newList();
  for (const line of [APPLE2, EAN]) shoot(shot, line);
  look(shot, see);
  assert.equal(paste(shot, sheet(EAN2)).differ.length, 0);
  look(shot, see);
  assert.deepEqual([L.changedText(shot), now(shot), texts(shot, APPLE2).includes(SAID), L.takeChanged(shot)], ['', [EAN, 7], true, 0]);
  paste(shot, sheet(EAN));
  assert.equal(texts(shot, APPLE2).includes(SAID), false);
});

test('fill: 모델이 다르게 적힌 글의 입고가는 그 모델의 값이라, 새 값으로 바꿀 때만 넣어요', () => {
  const said = (list, x = APPLE1) => [row(list, x).name, row(list, x).cost];
  const start = () => {
    const list = L.newList();
    paste(list, `17프로 256 실버 ${APPLE1} SKT`);
    look(list, hued);
    L.addRead(list, L.readLong(`17프로맥스 256 실버 ${APPLE1} SKT 입고가 135만`, OPT), 'paste', ENV);
    return list;
  };
  let list = start();
  assert.deepEqual([said(list), L.changedText(list)], [['17프로 256 실버', null], `${APPLE1}이(가) 새로 붙인 글과 달라요: 모델 · 입고가`]);
  assert.match(texts(list, APPLE1), /새로 붙인 글: 모델 17프로맥스 256 실버 · 입고가 1,350,000원/);
  L.keepChanged(list);
  assert.deepEqual([said(list), L.changedText(list)], [['17프로 256 실버', null], ''], '앞의 값 그대로 뒀는데 다른 모델의 입고가가 남았어요');
  list = start();
  L.takeChanged(list);
  assert.deepEqual(said(list), ['17프로맥스 256 실버', 1350000]);
  // 앞의 모델로 다시 보낸 글이면 앞에 적어 둔 다른 모델의 입고가도 같이 잊어요
  list = start();
  paste(list, `17프로 256 실버 ${APPLE1} SKT`);
  assert.deepEqual([said(list), L.changedText(list)], [['17프로 256 실버', null], '']);
  L.addRead(list, L.readLong(`17프로 256 실버 ${APPLE1} SKT 입고가 117만`, OPT), 'paste', ENV);
  assert.deepEqual([said(list), L.changedText(list)], [['17프로 256 실버', 1170000], '']);
});

test('fill: 카톡으로 온 폰의 단가표를 뒤에 붙이면, 모델을 다르게 적었어도 같은 폰이라 입고가를 바로 채워요', () => {
  const sheet = name => `모델\t일련번호\t입고가\n${name}\t${APPLE1}\t1,170,000`;
  for (const name of ['아이폰 17 PRO 256GB 실버', '17P 256 실버', 'iPhone 17 Pro 256GB Silver', 'UIP17PR-256']) {
    const list = L.newList();
    paste(list, `17프로 256 실버 ${APPLE1} SKT`);
    look(list, hued);
    const r = L.addRead(list, L.readLong(sheet(name), OPT), 'paste', ENV);
    assert.deepEqual([r.filled.length, r.differ, row(list, APPLE1).cost, row(list, APPLE1).name, row(list, APPLE1).next], [1, [], 1170000, '17프로 256 실버', null], name);
  }
});

test('done: 새로 붙인 글의 입고가를 비워 둔 채 넣었으면 어느 폰의 얼마인지 알림으로 남겨요. 앞의 값 그대로 두면 몇 대의 입고가를 안 넣었는지 알려 줘요', () => {
  const sheet = (...lines) => ['모델\t일련번호\t통신사\t입고가', ...lines.map(x => x.join('\t'))].join('\n');
  const start = () => {
    const list = L.newList();
    L.defaults(list, ENV);
    L.setHead(list, 'supplier', { id: 1 }, ENV);
    for (const text of [
      sheet(['17프로 256 실버', APPLE1, 'SKT', ''], ['17프로 256 실버', APPLE2, 'SKT', ''], ['17프로 256 실버', APPLE3, 'SKT', '1,170,000']),
      sheet(['17프로맥스 256 실버', APPLE1, 'SKT', '1,350,000'], ['17 Pro 256 실버', APPLE2, 'SKT', '1,170,000'], ['17프로맥스 256 실버', APPLE3, 'SKT', '1,350,000']),
    ]) { L.addRead(list, L.readLong(text, OPT), 'paste', ENV); look(list, hued); }
    return list;
  };
  const costs = list => list.rows.map(r => r.cost);
  const list = start();
  assert.deepEqual([costs(list), L.changedText(list)], [[null, 1170000, 1170000], '이미 있는 2대가 새로 붙인 글과 달라요: 모델 · 입고가']);
  const [s] = L.startSends(list, ENV, uuid);
  L.doneSend(list, s.batch_id, ENV);
  assert.deepEqual(list.tips.map(t => [t.batch, t.text, t.stay]), [[s.batch_id, `글에 적힌 것 가운데 안 넣은 것이 있어요. 묶음에서 봐 주세요. 모델(새로 붙인 글은 17프로맥스 256 실버): ${APPLE1} / 입고가(새로 붙인 글은 1,350,000원): ${APPLE1}`, '새로 붙인 글의 입고가는 안 넣었어요']]);
  const kept = start();
  assert.equal(L.keepChanged(kept), 1, '입고가가 이미 있는 폰은 안 세요');
  assert.deepEqual([costs(kept), L.changedText(kept)], [[null, 1170000, 1170000], '']);
  L.doneSend(kept, L.startSends(kept, ENV, uuid)[0].batch_id, ENV);
  assert.deepEqual(kept.tips, [], '그대로 두기로 답했는데 또 말했어요');
});

test('fill: 어느 색인지 모르는 노란 글은 같이 온 다른 칸을 답해도 남아요. 그 글의 입고가도 앞의 모델에 말없이 안 붙어요', () => {
  const HUE = '새로 붙인 글: 512 딥블루. 색이 바뀐 것이면 모델을 눌러 고쳐 주세요';
  const start = more => {
    const list = L.newList();
    L.setHead(list, 'supplier', { id: 1 }, ENV);
    paste(list, `17프로 256 실버 ${APPLE2} SKT`);
    look(list, hued);
    L.addRead(list, L.readLong(`${APPLE2} 512 딥블루 ${more}`, OPT), 'paste', ENV);
    return list;
  };
  const now = list => { const { name, carrier, cost } = row(list, APPLE2); return [name, carrier, cost, L.changedText(list), texts(list, APPLE2).includes(HUE)]; };
  for (const [more, what, taken] of [['KT', '통신사', ['KT', null]], ['입고가 150만', '입고가', ['SKT', 1500000]]]) {
    for (const take of [true, false]) {
      const list = start(more);
      assert.deepEqual(now(list), ['17프로 256 실버', 'SKT', null, `${APPLE2}이(가) 새로 붙인 글과 달라요: ${what}`, true]);
      if (take) L.takeChanged(list); else L.keepChanged(list);
      assert.deepEqual(now(list), ['17프로 256 실버', ...(take ? taken : ['SKT', null]), '', true], `${what} ${take}`);
      L.pickRow(list, row(list, APPLE2).id, { model: ORANGE }, 'row');
      assert.equal(texts(list, APPLE2).includes('새로 붙인 글'), false, '모델을 골랐는데 색 이야기가 남았어요');
    }
  }
  // 안 누르고 넣었으면 그 입고가도 알림으로 남아요
  const list = start('입고가 150만');
  const [s] = L.startSends(list, ENV, uuid);
  L.doneSend(list, s.batch_id, ENV);
  assert.deepEqual(list.tips.map(t => t.text), [`글에 적힌 것 가운데 안 넣은 것이 있어요. 묶음에서 봐 주세요. 입고가(새로 붙인 글은 1,500,000원): ${APPLE2} / 색(새로 붙인 글은 512 딥블루): ${APPLE2}`]);
});

test('fill: 비고만 고쳐 보낸 표도 다르다고 말하고, 누르면 비고만 바뀌어요. 카톡 줄에 덧붙인 말은 다르다고 하지 않아요', () => {
  const table = note => `모델명\t일련번호\t통신사\t비고\nUIP17PR-256 실버\t${APPLE1}\tKT\t${note}`;
  const go = (how, ...all) => {
    const list = L.newList();
    L.defaults(list, ENV);
    for (const t of all) { L.addRead(list, L.readLong(t, OPT), 'paste', ENV); look(list, how); }
    return list;
  };
  const list = go(hued, table('박스 찌그러짐'), table('박스 교체함'));
  const now = () => { const { note, look: seen } = row(list, APPLE1); return [note, seen, L.changedText(list)]; };
  const asked = ['박스 찌그러짐', 'ok', `${APPLE1}이(가) 새로 붙인 글과 달라요: 비고`];
  assert.deepEqual(now(), asked);
  assert.match(texts(list, APPLE1), /새로 붙인 글: 비고 박스 교체함/);
  const { token } = L.track(list, () => L.takeChanged(list));
  assert.deepEqual(now(), ['박스 교체함', 'ok', ''], '모델까지 다시 물었어요');
  L.undo(list, token);
  assert.deepEqual(now(), asked);
  // 또 고쳐 보냈으면 그것과 견줘요. 앞의 것으로 돌아왔으면 다른 것이 없어요
  L.addRead(list, L.readLong(table('박스 찌그러짐'), OPT), 'paste', ENV);
  assert.equal(L.changedText(list), '');
  // 띄어쓰기만 다르거나, 비고 칸이 비었거나, 카톡 줄이 끼었으면 안 물어요
  const chat = more => `UIP17PR-256 실버 ${APPLE1} KT ${more}`;
  for (const all of [[table('박스 찌그러짐'), table('박스찌그러짐')], [table('박스 찌그러짐'), table('')], [table('박스 찌그러짐'), chat('급함')], [chat('급함'), table('박스 교체함')], [chat('급함'), chat('외상')]]) {
    assert.equal(L.changedText(go(hued, ...all)), '', JSON.stringify(all));
  }
  // 견주는 것은 비고 칸의 글뿐이에요: 통신사 · 담당 칸에서 비고로 온 말이 달라도, 색을 고친 줄이어도 비고 칸이 같으면 비고 이야기는 안 해요
  const sheet = (head, ...cells) => `일련번호\t${head.join('\t')}\n${APPLE1}\t${cells.join('\t')}`;
  const FULL = ['모델명', '통신사', '담당', '비고'];
  for (const [first, then, what] of [
    [sheet(FULL, 'UIP17PR-256 실버', '알뜰', '', '급함'), sheet(FULL, 'UIP17PR-256 실버', 'KT', '', '급함'), ''],
    [sheet(FULL, 'UIP17PR-256 실버', 'KT', '외상', '급함'), sheet(FULL, 'UIP17PR-256 실버', 'KT', '완납', '급함'), ''],
    [sheet(FULL, 'UIP17PR-256 실버', 'KT', '', '급함'), sheet(['색상', '비고'], '딥블루', '급함'), '모델'],
    [sheet(FULL, 'UIP17PR-256 실버', 'KT', '', '급함'), sheet(['비고'], '딥블루로 변경 급함'), '모델'],
    [sheet(FULL, 'UIP17PR-256 실버', 'KT', '', '급함'), sheet(['비고'], '딥블루로 변경 외상'), '모델 · 비고'],
  ]) assert.equal(L.changedText(go(hued, first, then)), what && `${APPLE1}이(가) 새로 붙인 글과 달라요: ${what}`, then);
  // 비어 있던 비고를 표로 채운 뒤에도 견줘요
  assert.equal(L.changedText(go(hued, table(''), table('박스 찌그러짐'), table('박스 교체함'))), asked[2]);
  // 확인 대기의 폰: 묶음에서 적으라고 하는 비고가 옛것이면 안 돼요. 안 바꾸고 넣었으면 알림에 둘 다 남아요
  const at = go(r => ({ ...hued(r), ...waits(11, ['model']) }), table('박스 찌그러짐'), table('박스 교체함'));
  assert.equal(L.changedText(at), asked[2]);
  L.putFilled(at, L.startFill(at, ENV)[0].puts, { filled: [{ unit_id: 11, model: true }], batches: ['b1'] }, ENV);
  assert.match(at.tips[0].text, /비고\(박스 찌그러짐\): QW3RT5YU8P \/ 비고\(새로 붙인 글은 박스 교체함\): QW3RT5YU8P$/);
});

test('fill: 색만 고쳐 보낸 글은 비고가 아니라 모델이 다르다고 말하고, 새 값으로 바꾸면 줄의 글에서 색만 바뀌어요', () => {
  const start = (name = '17프로 256 실버', see = hued) => {
    const list = L.newList();
    paste(list, `${name} ${APPLE2} SKT`);
    look(list, see);
    return list;
  };
  const add = (list, text) => L.addRead(list, L.readLong(text, OPT), 'paste', ENV);
  const said = (list, r) => [r.filled.length, r.differ.length, L.changedText(list) !== '', row(list, APPLE2).note, (row(list, APPLE2).next || {}).name || null];
  // 카톡 한 줄로 온 정정. 고쳐 달라는 말 때문에 '원래 글을 봐 달라'고 또 묻지 않아요
  for (const text of [
    `${APPLE2} 딥블루`, `${APPLE2} 딥블루입니다`, `딥블루 ${APPLE2}`, `${APPLE2} 색상 딥블루`, `${APPLE2} 딥블루 맞아요`, `${APPLE2}번 딥블루로 바꿔주세요`, `${APPLE2} 딥블루로 변경부탁드립니다`, `${APPLE2} 색상오류 딥블루`,
    `${APPLE2} 실버 아니고 딥블루예요`, `${APPLE2} 딥블루예요 실버 아니고요`, `${APPLE2} 실버 말고 딥블루요`, `${APPLE2} 실버 대신 딥블루`, `${APPLE2} 실버에서 딥블루로 변경`, `${APPLE2} 실버 → 딥블루`, `${APPLE2} 실버 X 딥블루 O`,
    `${APPLE2} 실버로 잘못 적혔어요 딥블루입니다`, `${APPLE2} 딥블루인데 실버로 적었네요`, `일련번호\t색상\n${APPLE2}\t딥블루`,
    `${APPLE2} 딥블루로 바꿔 주세요`, `${APPLE2} 딥블루로 변경해 주세요`, `${APPLE2} 수정 부탁드려요 딥블루`, `${APPLE2} 딥블루로 수정합니다`, `${APPLE2} 딥블루입니다 죄송합니다`, `${APPLE2} 딥블루 맞습니다!`, `${APPLE2} 색깔이 딥블루예요`, `${APPLE2} 딥블루(실버 아님)`,
    `${APPLE2} 딥블루로 나갔습니다`, `${APPLE2} 딥블루로 보냈어요`, `${APPLE2} 색상 변경 딥블루`, `${APPLE2} 딥블루 확인 부탁드립니다`, `${APPLE2} 네 딥블루 맞아요`, `${APPLE2} 이건 딥블루로 수정이요`, `${APPLE2} 딥블루로 입고됐어요`,
    `${APPLE2} 네네 딥블루요`, `${APPLE2} 딥블루 색상으로 변경`, `${APPLE2} 딥블루 색상입니다`, `${APPLE2} 제가 잘못 적었네요 딥블루입니다`, `${APPLE2} 이 번호는 딥블루예요`, `${APPLE2} 확인해 보니 딥블루예요`, `${APPLE2} 다시 확인하니 딥블루입니다`, `${APPLE2} 딥블루로 해주세요`,
    `${APPLE2} 딥블루로 입고해 주세요`, `${APPLE2} 딥블루로 바꿔서 넣어 주세요`, `${APPLE2} 딥블루로 보내드렸어요`, `${APPLE2} 딥블루 나갑니다`, `${APPLE2} 딥블루로 등록해 주세요`, `${APPLE2} 딥블루가 맞는데요`,
  ]) {
    const list = start();
    assert.deepEqual(said(list, add(list, text)), [0, 1, true, '', '17프로 256 딥블루'], text);
    assert.match(texts(list, APPLE2), /새로 붙인 글: 모델 17프로 256 딥블루/, text);
    L.takeChanged(list);
    assert.deepEqual(look(list, hued).body.rows.map(r => r.name), ['17프로 256 딥블루'], text);
    assert.deepEqual([texts(list, APPLE2).includes('원래 글을'), L.takeDoubted(list).ids, L.changedText(list)], [false, [], ''], text);
  }
  // 500대가 넘게 고쳐 보낸 글의 뒤에서도 같아요
  const many = L.newList(), MANY = Array.from({ length: 620 }, (_, i) => `GPTES${String(i).padStart(5, '0')}`);
  L.addUnits(many, MANY.map(number => ({ brand: 'apple', number, name: '17프로 256 실버' })), 'paste', ENV);
  while (look(many, hued));
  assert.equal(add(many, MANY.map(x => `${x} 실버 아니고 딥블루예요`).join('\n')).differ.length, 620);
  // 같은 색이면 비고로도 안 넣고 조용해요
  for (const text of [`${APPLE2} 실버`, `${APPLE2} 실버 맞아요`, `${APPLE2} 딥블루 아니고 실버예요`, `일련번호\t색상\n${APPLE2}\t실버`]) {
    const list = start();
    assert.deepEqual([...said(list, add(list, text)), row(list, APPLE2).next], [0, 0, false, '', null, null], text);
  }
  // 색 말고 다른 말도 있으면 그 말만 비고예요. 취소 이야기는 그대로 물어요
  const both = start();
  assert.deepEqual(said(both, add(both, `일련번호\t색상\t비고\n${APPLE2}\t딥블루\t액정 기스`)), [1, 1, true, '액정 기스', '17프로 256 딥블루']);
  const gone = start();
  add(gone, `${APPLE2} 딥블루 취소요`);
  L.takeChanged(gone);
  assert.deepEqual(L.takeDoubted(gone).ids, [row(gone, APPLE2).id]);
  // 폰의 색이 아닌 말은 지금처럼 비고예요
  for (const [text, note] of [[`${APPLE2} 케이스 블루`, '블루 케이스'], [`${APPLE2} 블루 필름 붙임`, '블루 필름 붙임'], [`${APPLE2} 박스 화이트`, '화이트 박스']]) {
    const list = start();
    assert.deepEqual(said(list, add(list, text)), [1, 0, false, note, null], text);
  }
  // 어느 색인지, 줄의 어느 말이 색인지 모르면 바꾸지도 비고로 넣지도 않고 노란 글로만 말해요. 모델을 고르면 없어져요
  const SAID = said => `새로 붙인 글: ${said}. 색이 바뀐 것이면 모델을 눌러 고쳐 주세요`;
  for (const [name, text, hue] of [['17프로 256 실버', `${APPLE2} 실버 딥블루`, '실버 딥블루'], ['17프로 256 실버', `${APPLE2} 512 딥블루`, '512 딥블루'], ['17프로 256 실버', `${APPLE2} 실버 아니에요`, '실버'], ['UIP17PR-256SILVER', `${APPLE2} 딥블루`, '딥블루']]) {
    const list = start(name, r => ({ ...hued(r), split: { model: null, colour: '실버', capacity: null } }));
    assert.deepEqual([...said(list, add(list, text)), texts(list, APPLE2).includes(SAID(hue))], [0, 0, false, '', null, true], text);
    L.pickRow(list, row(list, APPLE2).id, { model: ORANGE }, 'row');
    assert.equal(texts(list, APPLE2).includes('새로 붙인 글'), false, text);
  }
  // 용량까지만 적었던 줄은 색을 덧붙여요. 모르는 색 이름이던 줄은 그 말을 바꿔요
  for (const [name, then] of [['17프로 256', '17프로 256 딥블루'], ['17프로 256 새벽빛', '17프로 256 딥블루'], ['실버 아이폰17프로 256', '딥블루 아이폰17프로 256']]) {
    const list = start(name);
    assert.deepEqual(said(list, add(list, `${APPLE2} 딥블루`)), [0, 1, true, '', then], name);
  }
  // 모델 글이 없는 줄과 새 번호는 지금처럼 비고로 남아요
  const bare = L.newList();
  add(bare, APPLE2);
  add(bare, `${APPLE2} 딥블루\n${APPLE1} 딥블루`);
  assert.deepEqual(bare.rows.map(r => [r.name, r.note]), [['', '딥블루'], ['', '딥블루']]);
  // 확인 대기의 폰도요. 모델이 벌써 붙은 폰은 여기서 모델을 못 골라서 묶음에서 고쳐 달라고 해요
  const there = start('17프로 256 실버', r => ({ ...hued(r), ...waits(11, ['carrier']) }));
  add(there, `${APPLE2} 딥블루`);
  assert.match(texts(there, APPLE2), /새로 붙인 글: 모델 17프로 256 딥블루/);
  const full = start('17프로 256 실버', r => ({ ...hued(r), ...waits(11, []) }));
  add(full, `${APPLE2} 실버 딥블루`);
  assert.match(texts(full, APPLE2), /새로 붙인 글: 실버 딥블루\. 색이 바뀐 것이면 묶음에서 고쳐 주세요/);
  assert.deepEqual(L.sweep(full, ENV), [], '아직 안 본 노란 글이 줄과 같이 없어졌어요');
});

test('fill: 색 곁에 모르는 말이 있는 글은 비고에 그대로 두고, 색은 노란 글로만 말해요. 딸린 것이나 흠의 색일 수 있어요. 같은 색이면 색은 말하지 않아요', () => {
  const run = (text, was = '실버') => {
    const list = L.newList();
    paste(list, `17프로 256 ${was} ${APPLE2} SKT`);
    look(list, hued);
    L.addRead(list, L.readLong(text, OPT), 'paste', ENV);
    const said = () => (/새로 붙인 글: (.*?)\. 색이 바뀐 것이면 모델을 눌러 고쳐 주세요/.exec(texts(list, APPLE2)) || [])[1] || null;
    const out = [row(list, APPLE2).name, row(list, APPLE2).note, L.changedText(list), said()];
    L.pickRow(list, row(list, APPLE2).id, { model: ORANGE }, 'row');
    assert.equal(said(), null, '모델을 골랐는데 색 이야기가 남았어요');
    return out;
  };
  // 고쳐 달라는 말과 앞만 같은 말(맞교환건 · 확인필요)도 비고예요
  for (const more of ['맞교환건', '교체폰', '확인필요', '색상불량', '색바램 있음', '입고예정', '적립금 별도', '변경신청서 있음', '그립톡 증정', '강화유리 증정', '보조배터리 포함', '사은품 증정', '케이블 추가', '스크래치', '얼룩 있음']) {
    assert.deepEqual(run(`${APPLE2} 실버 ${more}`), ['17프로 256 실버', `실버 ${more}`, '', null], more);
    assert.deepEqual(run(`${APPLE2} 딥블루 ${more}`), ['17프로 256 실버', `딥블루 ${more}`, '', '딥블루'], more);
  }
  for (const text of [`${APPLE2} 정정 부탁드려요 딥블루`, `${APPLE2} 딥블루로 정정이요`]) assert.deepEqual(run(text), ['17프로 256 실버', '', `${APPLE2}이(가) 새로 붙인 글과 달라요: 모델`, null], text);
  // 용량이나 색이 여럿이어도 글을 버리지 않아요
  assert.deepEqual(run(`${APPLE2} 512 딥블루 그립톡 증정`), ['17프로 256 실버', '512 딥블루 그립톡 증정', '', '512 딥블루 그립톡 증정']);
  assert.deepEqual(run(`${APPLE2} 딥블루 블랙 그립톡 증정`), ['17프로 256 실버', '딥블루 블랙 그립톡 증정', '', '딥블루 블랙']);
  // 표의 비고 칸에 적은 것도요. 고쳐 달라는 말이 같이 있으면 그 색이에요
  for (const more of ['그립톡 증정', '그립톡 부탁드려요', '그립톡 확인 부탁드려요']) assert.deepEqual(run(`일련번호\t비고\n${APPLE2}\t딥블루 ${more}`), ['17프로 256 실버', `딥블루 ${more}`, '', '딥블루'], more);
  // 앞의 색과 같아도 폰의 색이라는 말인지는 몰라요: 앞에서 물은 것이 그대로 남아요. 폰의 색이라고 했으면 없어져요
  for (const [asked, more, name, hue] of [[`17프로 256 딥블루 ${APPLE2}`, '실버 그립톡 증정', '17프로 256 딥블루', undefined], [`${APPLE2} 딥블루 그립톡 증정`, '실버 맞교환건', undefined, '딥블루'], [`17프로 256 딥블루 ${APPLE2}`, '실버 맞아요', undefined, undefined], [`${APPLE2} 딥블루 그립톡 증정`, '실버 맞아요', undefined, undefined]]) {
    const list = L.newList();
    paste(list, `17프로 256 실버 ${APPLE2} SKT`);
    look(list, hued);
    for (const text of [asked, `${APPLE2} ${more} 입고가 117만`]) L.addRead(list, L.readLong(text, OPT), 'paste', ENV);
    const { next, cost } = row(list, APPLE2);
    assert.deepEqual([next?.name, next?.hue, cost], [name, hue, 1170000], `${asked} → ${more}`);
  }
  assert.deepEqual(run(`일련번호\t비고\n${APPLE2}\t딥블루로 변경 급함`), ['17프로 256 실버', '급함', `${APPLE2}이(가) 새로 붙인 글과 달라요: 모델`, null]);
});

test('fill: 새 값으로 바꾸면 모델을 의심하던 까닭도 새 글의 것이에요. 취소 · 반품 이야기는 그대로 남아요', () => {
  const PLUS = '플러스(+) · 울트라(U) · 프로(P)인지 확실하지 않아요. 모델이 맞나요?';
  const ABOVE = '다른 줄에 적힌 모델 · 통신사로 봤어요. 맞나요?';
  const run = (was, now) => {
    const list = L.newList();
    const add = more => L.addUnits(list, [{ brand: 'samsung', number: '7700101', carrier: 'KT', ...more }], 'paste', ENV);
    const see = () => look(list, r => ({ model: /플러스/.test(r.name) ? { ...S26, model_id: 10, model_name: 'SM-S947N_256G', pet_name: '갤럭시 S26+ 256G' } : S26, how: 'name' }));
    add(was);
    see();
    add(now);
    assert.equal(L.takeChanged(list), 1);
    see();
    const said = texts(list, '7700101');
    return [said.includes(PLUS), said.includes(ABOVE), said.includes('원래 글을 한 번 더 봐 주세요'), L.takeDoubted(list).ids.length];
  };
  const plus = { name: 'S26 256 블랙', doubt: ['ask'], asks: ['plus'] };
  assert.deepEqual(run(plus, { name: 'S26 플러스 256 블랙' }), [false, false, false, 0]);
  assert.deepEqual(run({ name: 'S26 플러스 256 블랙' }, plus), [true, false, false, 1]);
  assert.deepEqual(run({ name: 'S26 플러스 256 블랙', doubt: ['above'] }, { name: 'S26 256 블랙' }), [false, false, false, 0]);
  assert.deepEqual(run({ name: 'S26 플러스 256 블랙' }, { name: 'S26 256 블랙', doubt: ['above'] }), [false, true, false, 0]);
  assert.deepEqual(run({ ...plus, cancel: true, said: true }, { name: 'S26 플러스 256 블랙' }), [false, false, true, 1]);
  assert.deepEqual(run({ name: 'S26 플러스 256 블랙', doubt: ['ask'], cancel: true, said: true }, plus), [true, false, true, 1]);
});

test('fill: 위 칸에서 직접 고른 거래처 · 통신사 · 매장으로 보이던 번호도, 다른 값이 적힌 글을 붙였다고 말없이 바뀌지 않아요', () => {
  const list = L.newList();
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  L.setHead(list, 'carrier', 'KT', ENV);
  L.setHead(list, 'place', 1, ENV);
  paste(list, `${APPLE1}\n${APPLE2}`);
  paste(list, `일련번호\t거래처\t통신사\t매장\n${APPLE1}\t시험 도매\tSKT\t가상2호점\n${APPLE2}\t가상거래처\tKT\t가상1호점`);
  assert.deepEqual(list.rows.map(r => [L.supplierOf(list, r), L.carrierOfRow(list, r, ENV), L.placeOf(list, r, ENV)]), [[{ id: 1 }, 'KT', 1], [{ id: 1 }, 'KT', 1]]);
  assert.equal(L.changedText(list), 'QW3RT5YU8P이(가) 새로 붙인 글과 달라요: 거래처 · 통신사 · 매장');
  // 지난번 것이나 기본으로 보이던 것은 글이 먼저예요
  const guess = L.newList();
  const env = { ...ENV, last: { supplier_id: 1, carrier: 'KT' } };
  L.defaults(guess, env);
  shoot(guess, APPLE1, env);
  paste(guess, `일련번호\t거래처\t통신사\t매장\n${APPLE1}\t시험 도매\tSKT\t가상2호점`, env);
  assert.deepEqual(guess.rows.map(r => [L.supplierOf(guess, r), L.carrierOfRow(guess, r, env), L.placeOf(guess, r, env)]), [[{ id: 2 }, 'SKT', 2]]);
  assert.equal(L.changedText(guess), '');
});

test('fill: 손으로 친 번호를 나중에 찍으면 바코드로 확인된 것이라 노란 글이 없어져요', () => {
  const list = L.newList();
  shoot(list, APPLE1, ENV, 'typed');
  assert.deepEqual(row(list, APPLE1).doubt, ['typed']);
  shoot(list, `S${APPLE1}`);
  assert.deepEqual([row(list, APPLE1).via, row(list, APPLE1).raw, row(list, APPLE1).doubt], ['scan', `S${APPLE1}`, []]);
  assert.equal(list.rows.length, 1);
});

test('add: 같은 숫자라도 갤럭시와 아이폰은 다른 폰이고, 목록에는 1000대까지만 받아요', () => {
  const list = L.newList();
  const units = Array.from({ length: 1002 }, (_, i) => ({ brand: 'samsung', number: String(1000001 + i) }));
  const r = L.addUnits(list, units, 'paste', ENV);
  assert.deepEqual([list.rows.length, r.added.length, r.over], [1000, 1000, 2]);
  const two = L.newList();
  L.addUnits(two, [{ brand: 'samsung', number: '1234567' }, { brand: 'apple', number: '1234567' }, { brand: 'samsung', number: '1234567' }], 'photo', ENV);
  assert.deepEqual(two.rows.map(x => x.brand), ['samsung', 'apple']);
});

/** 지어낸 번호 n개. */
const serials = count => Array.from({ length: count }, (_, i) => `GPTES${String(i).padStart(5, '0')}`);

test('read: 500대가 넘는 글도 끝까지 읽고, 위 줄 · 합친 칸의 모델과 거래처가 뒤에서도 맞아요', () => {
  const numbers = serials(620);
  // 일곱 대마다 모델과 거래처가 번갈아 바뀌어요
  const turn = i => Math.floor(i / 7) % 2;
  const model = i => ['UIP17PR-256 실버', 'UIP17PM-256 실버'][turn(i)];
  const first = (i, a, b) => (i % 7 ? b : a);
  const styles = {
    '합친 칸': ['거래처\t모델\t일련번호\t통신사\t비고', ...numbers.map((x, i) => `${OPT.suppliers[turn(i)]}\t${first(i, model(i), '')}\t${x}\tKT\t${i % 50 ? '' : '"상자\n찌그러짐"'}`)],
    '한 줄에 하나': ['총 620대', ...numbers.map((x, i) => `${model(i)} ${x} KT`)],
    '위 줄 모델': numbers.flatMap((x, i) => first(i, [model(i), x], [x])),
    '한 대에 두 줄': numbers.flatMap((x, i) => [model(i), x]),
  };
  for (const [name, lines] of Object.entries(styles)) {
    const list = L.newList();
    const got = L.readLong(lines.join('\n'), OPT);
    const r = L.addRead(list, got, 'paste', ENV);
    assert.deepEqual([nums(list), got.dup, got.cut, r.warn, list.tips], [numbers, 0, 0, [], []], name);
    assert.deepEqual(list.rows.map(x => x.name), numbers.map((_, i) => model(i)), `${name}: 모델이 달라요`);
    if (name === '합친 칸') assert.deepEqual(list.rows.map(x => x.supplier.id), numbers.map((_, i) => 1 + turn(i)), '거래처가 달라요');
  }
  // 뒤에서 겹친 번호도 세요
  const twice = L.readLong([...numbers, numbers[3], numbers[610]].join('\n'), OPT);
  assert.deepEqual([twice.rows.length, twice.dup, twice.cut], [620, 2, 0]);
});

test('read: 이어 읽은 것이 앞의 것과 안 맞으면 틀린 값을 넣지 않고, 어디부터 다시 붙일지 말해요', () => {
  // 한 대에 두 줄이고 가운데에서 거래처가 바뀌어서, 앞을 빼면 뒤의 거래처를 잃는 글이에요
  const lines = ['거래처: 가상거래처', ...serials(620).flatMap((x, i) => [...(i === 300 ? ['거래처: 시험 도매'] : []), 'UIP17PR-256 실버', x])];
  const list = L.newList();
  const r = L.addRead(list, L.readLong(lines.join('\n'), OPT), 'paste', ENV);
  assert.deepEqual([list.rows.length, list.rows.at(-1).supplier], [500, { id: 2 }]);
  assert.deepEqual(r.warn, ['붙인 글의 뒤 120대는 안 들어갔어요']);
  assert.deepEqual(list.tips.map(t => t.text), ['붙인 글의 뒤 120대는 안 들어갔어요. GPTES00499 다음 줄부터 골라서 붙여 주세요']);
});

test('bad: 글을 가린 줄은 따로 붙인 글의 같은 줄 번호여도 하나로 합치지 않아요. 어느 폰인지 알게 모델은 남겨요', () => {
  const list = L.newList();
  for (const [text, bad] of [['S26 256 블랙 261223-1234567', 1], ['S26 256 화이트 261223-2345678', 1], ['261223-1234567\n261223-2345678', 2], ['261223-1234567', 1]]) assert.equal(paste(list, text).bad, bad);
  const told = (n, model) => ({ text: `${model ? `${model} · ` : ''}${n}번째 줄(글은 가렸어요)`, why: 'rrn' });
  assert.deepEqual(list.bad.map(({ text, why }) => ({ text, why })), [told(1, 'S26 256 블랙'), told(1, 'S26 256 화이트'), told(1), told(2), told(1)]);
  assert.equal(new Set(list.bad.map(b => b.id)).size, 5);
  // 다른 까닭은 같은 글이면 전처럼 하나예요
  const same = L.newList();
  for (let i = 0; i < 2; i += 1) paste(same, 'S26 256 블랙 12345678');
  assert.equal(same.bad.length, 1);
});

test('over: 목록이 차서 못 넣은 대수는 앞의 것을 넣은 뒤에도 남고, 비우면 없어져요', () => {
  const list = L.newList();
  const r = L.addRead(list, L.readLong(serials(1003).join('\n'), OPT), 'paste', ENV);
  assert.deepEqual([list.rows.length, r.warn], [1000, ['붙인 글의 뒤 3대는 안 들어갔어요']]);
  const said = ['한 번에 1000대까지라 붙인 글의 뒤 3대는 안 들어갔어요. 이것을 넣은 다음에 GPTES00999 다음 줄부터 골라서 붙여 주세요'];
  assert.deepEqual(list.tips.map(t => t.text), said);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  for (const s of L.startSends(list, ENV, uuid)) L.doneSend(list, s.batch_id);
  assert.deepEqual([list.rows.length, list.tips.map(t => t.text)], [0, said], '넣은 뒤에 말없이 없어졌어요');
  L.clearAll(list, ENV);
  assert.deepEqual(list.tips, []);
  // 앞의 것으로 이미 찬 목록이면 처음부터 다시 붙이면 돼요
  L.addUnits(list, serials(1000).map(number => ({ brand: 'apple', number })), 'paste', ENV);
  paste(list, '1234567\n7654321');
  assert.deepEqual(list.tips.map(t => t.text), ['한 번에 1000대까지라 붙인 글의 2대는 안 들어갔어요. 이것을 넣은 다음에 붙여 주세요']);
});

test('ask · batches: 서버는 한 번에 500대까지라, 더 많으면 나눠서 묻고 나눠서 보내요', () => {
  const list = L.newList();
  L.addRead(list, L.readLong(serials(620).join('\n'), OPT), 'paste', ENV);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  assert.deepEqual([look(list), look(list)].map(ask => ask.body.rows.length), [500, 120]);
  assert.equal(L.takeAsk(list), null);
  const sends = L.startSends(list, ENV, uuid);
  assert.deepEqual(sends.map(s => [s.count, s.ids.length, s.body.units.length, s.body.units[0].number]), [[500, 500, 500, 'GPTES00000'], [120, 120, 120, 'GPTES00500']]);
  // 하나만 들어가도 나머지는 그대로 다시 보낼 수 있어요
  L.doneSend(list, sends[0].batch_id);
  L.refuseSend(list, sends[1].batch_id, { code: 'bad_request', status: 400 });
  assert.deepEqual([list.rows.length, L.tally(list).send], [120, 120]);
});

test('bad: 못 읽은 줄 · 겹친 번호 · 잘린 줄 · 적힌 대수와 다름을 모아 둬요', () => {
  const list = L.newList();
  paste(list, `총 4대\nUIP17PR-256 실버 ${APPLE1}\n${APPLE1}\nUIP17PR-256 실버 GPTEST001\nUIP17PR-256 실버 ${APPLE2}`);
  assert.deepEqual(list.bad.map(b => [b.text, b.why]), [['UIP17PR-256 실버 GPTEST001', 'length']]);
  assert.deepEqual(list.tips.map(t => t.text), ['글에는 4대라고 적혀 있는데 2대를 읽었어요', '같은 번호가 1번 더 있어서 한 번만 넣었어요']);
  L.dropBad(list, list.bad[0].id);
  assert.equal(list.bad.length, 0);
  L.dropBad(list, list.tips[0].id);
  assert.equal(list.tips.length, 1);
  // 대수가 맞으면 아무 말도 안 해요
  const ok = L.newList();
  paste(ok, `총 2대\nUIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}`);
  assert.deepEqual(ok.tips, []);
});

test('few: 모델마다 적힌 대수와 읽은 수가 다르면 어느 모델인지 말해요. 번호와 막는 것은 그대로예요', () => {
  const N = 'UIP17PR-256 실버', AP = i => `GPTFW${String(i).padStart(5, '0')}`;
  const into = text => { const list = L.newList(), { warn } = paste(list, text) || {}; return [list.rows.map(r => r.number), list.tips.map(t => t.text), warn, list.bad.length]; };
  assert.deepEqual(into(`가상거래처\n${N} 3대\n${AP(1)}\n${AP(2)}`), [[AP(1), AP(2)], [`'${N}'에는 3대라고 적혀 있는데 2대를 읽었어요. 번호를 세어 보세요`], [], 0]);
  assert.deepEqual(into(`가상거래처\n${N} 2대\n${AP(1)}\n${AP(2)}`)[1], []);
  // 많으면 셋까지만 이름을 말하고, 글에 모두 몇 대가 있으면 그 말만 해요
  const five = ['실버', '블랙', '블루', '골드', '화이트'].map((c, i) => `UIP17PR-256 ${c} 3대\n${AP(i * 2)}\n${AP(i * 2 + 1)}`).join('\n');
  assert.deepEqual(into(five)[1], [...['실버', '블랙', '블루'].map(c => `'UIP17PR-256 ${c}'에는 3대라고 적혀 있는데 2대를 읽었어요. 번호를 세어 보세요`), '모델 2개도 적힌 대수와 읽은 대수가 달라요. 번호를 세어 보세요']);
  assert.deepEqual(into(`총 15대\n${five}`)[1], ['글에는 15대라고 적혀 있는데 10대를 읽었어요']);
});

test('bad: 같은 글을 두 번 붙여도 못 읽은 줄이 두 번 쌓이지 않아요', () => {
  const list = L.newList();
  const t = `총 3대\nUIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 GPTEST001`;
  paste(list, t);
  paste(list, t);
  assert.equal(list.bad.length, 1);
  assert.equal(list.tips.length, 1);
});

// ───────── 거래처 · 통신사 · 매장 · 운송장 ─────────

test('supplier: 글에서 찾은 거래처가 지난번 것보다 먼저이고, 뒤에 찍은 번호도 그 거래처예요', () => {
  const list = L.newList();
  L.defaults(list, { ...ENV, last: { supplier_id: 2, carrier: 'KT', method: 'quick' } });
  assert.deepEqual([list.head.supplier, list.head.method], [{ id: 2 }, 'quick']);
  paste(list, `거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1}`);
  assert.deepEqual(list.head.supplier, { id: 1 });
  shoot(list, APPLE2);
  assert.deepEqual(list.rows.map(r => L.supplierOf(list, r)), [{ id: 1 }, { id: 1 }]);
});

test('supplier: 고른 거래처로 찍어 둔 번호는 다음 글의 거래처로 바뀌지 않아요', () => {
  const list = L.newList();
  L.setHead(list, 'supplier', { id: 2 }, ENV);
  shoot(list, APPLE1);
  paste(list, `거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE2}`);
  assert.deepEqual(list.rows.map(r => L.supplierOf(list, r)), [{ id: 2 }, { id: 1 }]);
  assert.deepEqual(L.shown(list, 'supplier', ENV), { mixed: true, value: null });
});

test('supplier: 지난번 거래처 · 기본 매장으로 보이던 번호도, 다음 글의 거래처 · 매장 · 통신사로 말없이 바뀌지 않아요', () => {
  const env = { ...ENV, suppliers: [{ supplier_id: 1, name: '가상거래처', default_carrier: 'KT' }, { supplier_id: 2, name: '시험 도매', default_carrier: null }], last: { supplier_id: 2, carrier: 'SKT', method: 'parcel' } };
  const list = L.newList();
  L.defaults(list, env);
  for (const x of [APPLE1, '1234567']) shoot(list, x, env);
  const at = () => list.rows.map(r => [L.supplierOf(list, r).id, L.carrierOfRow(list, r, env), L.placeOf(list, r, env)]);
  assert.deepEqual(at(), [[2, 'SKT', 1], [2, 'SKT', 1]]);
  paste(list, `거래처: 가상거래처\n매장: 가상2호점\nUIP17PR-256 실버 ${APPLE2}`, env);
  assert.deepEqual(at(), [[2, 'SKT', 1], [2, 'SKT', 1], [1, 'KT', 2]]);
  assert.equal(L.batchesOf(list, env).length, 2);
  // 뒤에 찍는 번호는 글의 것이에요
  shoot(list, APPLE3, env);
  assert.deepEqual(at().at(-1), [1, 'KT', 2]);
  // 위 칸이 비어 있던 것이면 지킬 값이 없어서 앞의 번호도 글의 거래처예요
  const b = L.newList();
  shoot(b, APPLE1);
  paste(b, `거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE2}`);
  assert.deepEqual(b.rows.map(r => L.supplierOf(b, r)), [{ id: 1 }, { id: 1 }]);
});

test('supplier: 지난번 거래처로 넣고 있으면 그 이름을 알려 줘요. 빈 목록 · 고른 거래처 · 줄마다 제 거래처가 있으면 물을 것이 없어요', () => {
  const env = { ...ENV, last: { supplier_id: 2, carrier: 'SKT', method: 'parcel' } };
  const open = () => { const list = L.newList(); L.defaults(list, env); return list; };
  const list = open();
  assert.equal(L.guessedSupplier(list, env), '', '넣을 폰이 없어요');
  paste(list, `새가게 출고\nUIP17PR-256 실버 ${APPLE1}`, env);
  assert.equal(L.guessedSupplier(list, env), '시험 도매');
  // 고르거나, 글에 적혀 있으면 정해진 것이에요
  const picked = open();
  shoot(picked, APPLE1, env);
  assert.equal(L.guessedSupplier(picked, env), '시험 도매');
  L.setHead(picked, 'supplier', { id: 1 }, env);
  assert.equal(L.guessedSupplier(picked, env), '');
  const told = open();
  paste(told, `가상거래처\nUIP17PR-256 실버 ${APPLE1}`, env);
  assert.equal(L.guessedSupplier(told, env), '');
  // 글에 거래처가 둘이면 위 칸은 지난번 것 그대로예요: 제 거래처가 없는 줄이 있을 때만 물어요
  const two = open();
  paste(two, `가상거래처 UIP17PR-256 실버 ${APPLE1}\n시험 도매 UIP17PR-256 실버 ${APPLE2}`, env);
  assert.deepEqual([two.rows.map(r => r.supplier), L.guessedSupplier(two, env)], [[{ id: 1 }, { id: 2 }], '']);
  shoot(two, APPLE3, env);
  assert.equal(L.guessedSupplier(two, env), '시험 도매');
  // 못 넣는 번호나 이미 보낸 번호의 것은 안 물어요. 다 들어가면 다음 목록에서 다시 물어요
  L.setHead(list, 'supplier', { id: 1 }, env);
  const [send] = L.startSends(list, env, uuid);
  L.doneSend(list, send.batch_id);
  shoot(list, APPLE2, env);
  assert.equal(L.guessedSupplier(list, env), '가상거래처');
  L.startSends(list, env, uuid);
  assert.equal(L.guessedSupplier(list, env), '');
  shoot(list, APPLE3, env);
  look(list, () => ({ verdict: 'blocked', message: '창동 재고에 이미 있어요' }));
  assert.equal(L.guessedSupplier(list, env), '');
  // 지난번 거래처가 없으면 빈 칸이라, [입고 완료]가 물어요
  const first = L.newList();
  shoot(first, APPLE1);
  assert.equal(L.guessedSupplier(first, ENV), '');
});

test('supplier: 지난번 거래처로 넣던 폰은 뒤에 붙인 글이 다른 거래처를 말해도, 맞다고 하거나 고를 때까지 물어요', () => {
  const env = { ...ENV, last: { supplier_id: 2, carrier: 'SKT', method: 'parcel' } };
  const open = () => {
    const list = L.newList();
    L.defaults(list, env);
    for (const number of [APPLE1, APPLE2]) shoot(list, number, env);
    paste(list, `거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE3}`, env);
    shoot(list, '1234567', env);
    return list;
  };
  const at = l => l.rows.map(r => L.supplierOf(l, r));
  const ask = l => [L.guessRows(l).map(r => r.number), L.guessedSupplier(l, env)];
  const both = [[APPLE1, APPLE2], '시험 도매'];
  const list = open();
  assert.deepEqual([at(list), ...ask(list)], [[{ id: 2 }, { id: 2 }, { id: 1 }, { id: 1 }], ...both]);
  assert.deepEqual(ask(L.unpack(L.pack(list, '김가상'), '김가상')), both, '새로 열면 안 물어요');
  // 맞다고 하면 그 줄들만 정해져요: 다음 번호는 글의 거래처 그대로이고, 바꾼 것이 아니에요
  const made = L.madeUp(list);
  L.sureSupplier(list);
  assert.deepEqual([at(list), ...ask(list), L.madeUp(list) === made, L.nextOf(list, env).supplier], [[{ id: 2 }, { id: 2 }, { id: 1 }, { id: 1 }], [], '', true, { id: 1 }]);
  // 고르면 물은 줄에만 들어가고 글에 적힌 것은 그대로예요. 고쳐 골라도 그래요
  const picked = open();
  const was = L.headNow(picked, 'supplier');
  for (const name of ['처음거래처', '새가게']) {
    L.headBack(picked, 'supplier', was);
    assert.deepEqual(ask(picked), both);
    const { filled, guessed, had } = L.setHead(picked, 'supplier', { name }, env);
    assert.deepEqual([at(picked), filled, guessed, had.length, ...ask(picked)], [[{ name }, { name }, { id: 1 }, { id: 1 }], 2, 2, 2, [], '']);
  }
  // 줄에서 고른 것은 답한 것이고, 못 넣는 번호의 것은 안 물어요
  const one = open();
  L.setRow(one, one.rows[0].id, 'supplier', { id: 2 });
  assert.deepEqual(ask(one), [[APPLE2], '시험 도매']);
  look(one, r => (r.number === APPLE2 ? { verdict: 'blocked', message: '창동 재고에 이미 있어요' } : {}));
  assert.deepEqual(ask(one), [[], '']);
  // 그 번호가 뒤의 글에 적혀 있으면 글이 답이에요. 지난번 것과 같은 거래처여도 달라졌다고 하지 않아요
  const told = open();
  paste(told, `거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1}`, env);
  assert.deepEqual([at(told).slice(0, 2), ...ask(told), L.changedText(told)], [[{ id: 1 }, { id: 2 }], [APPLE2], '시험 도매', '']);
  paste(told, `거래처: 시험 도매\nUIP17PR-256 실버 ${APPLE2}`, env);
  assert.deepEqual([at(told).slice(0, 2), ...ask(told), L.changedText(told)], [[{ id: 1 }, { id: 2 }], [], '', '']);
  const sheet = open();
  paste(sheet, `입고처\t일련번호\n마루시험\t${APPLE1}\n시험 도매\t${APPLE2}`, env);
  assert.deepEqual([at(sheet).slice(0, 2), ...ask(sheet), L.changedText(sheet)], [[{ name: '마루시험' }, { id: 2 }], [], '', '']);
  // 다음 번호가 갈 곳만 바꿔도 앞의 것은 아직 지난번 것이에요. 그쪽으로 같이 옮긴 것은 정한 것이에요
  const next = L.newList();
  L.defaults(next, env);
  for (const number of [APPLE1, APPLE2, APPLE3]) shoot(next, number, env);
  L.nextTo(next, { supplier: { id: 1 }, place: 1 }, env, [next.rows[2].id]);
  assert.deepEqual([at(next), ...ask(next)], [[{ id: 2 }, { id: 2 }, { id: 1 }], ...both]);
  // 줄에 남은 것만 맞다고 한 것이라, 아직 안 정한 위 칸은 그대로예요
  L.nextTo(next, { supplier: null, place: 1 }, env);
  L.sureSupplier(next);
  assert.deepEqual([ask(next)[0], next.head.supplierSure], [[], false]);
  // 넣을 때는 글에 적힌 그 거래처의 폰과 한 묶음이에요. 안 들어가서 돌아와도 보고 넣은 것이라 다시 안 물어요
  const last = open();
  paste(last, `시험도매\nUIP17PR-256 실버 GPTEST0009`, env);
  const sends = L.startSends(last, env, uuid);
  assert.deepEqual(sends.map(s => [s.body.supplier_id, s.count]), [[2, 3], [1, 2]]);
  L.releaseSend(last, sends[0].batch_id);
  assert.deepEqual(ask(last), [[], '']);
});

test('supplier: 먼저 찍은 번호가 글에도 있으면, 지난번 것으로 보이던 거래처 · 매장은 글을 따르고 고른 것은 그대로예요', () => {
  const env = { ...ENV, last: { supplier_id: 2, carrier: null, method: null } };
  const text = `거래처: 가상거래처\n매장: 가상2호점\nUIP17PR-256 실버 ${APPLE1}`;
  const list = L.newList();
  L.defaults(list, env);
  for (const x of [APPLE1, APPLE2]) shoot(list, x, env);
  paste(list, text, env);
  const at = l => l.rows.map(r => [L.supplierOf(l, r).id, L.placeOf(l, r, env)]);
  assert.deepEqual(at(list), [[1, 2], [2, 1]]);
  const mine = L.newList();
  L.defaults(mine, env);
  L.setHead(mine, 'supplier', { id: 2 }, env);
  L.setHead(mine, 'place', 1, env);
  shoot(mine, APPLE1, env);
  paste(mine, text, env);
  assert.deepEqual(at(mine), [[2, 1]]);
});

test('next: 목록에 있는 번호들과 다른 거래처 · 매장으로 들어갈 때는 다음 번호가 어디로 가는지 알고, 한 번에 바꿀 수 있어요', () => {
  const where = (list, env = ENV) => list.rows.map(r => [L.supplierOf(list, r), L.placeOf(list, r, env)]);
  const list = L.newList();
  L.defaults(list, ENV);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  assert.equal(L.nextHome(list, ENV), null);
  shoot(list, APPLE1);
  assert.equal(L.nextHome(list, ENV), null, '위 칸에 보이는 그대로예요');
  paste(list, '거래처: 시험 도매\n매장: 가상2호점\nSM-S942N 블랙 1234567 KT\n운송장 1112223334');
  const next = L.nextHome(list, ENV);
  assert.deepEqual([next.text, next.others.map(g => g.supplierName)], ['시험 도매 · 가상2호점', ['가상거래처']]);
  // 붙인 뒤에 찍은 것까지 앞의 거래처로 옮겨요. 글에 있던 번호와 앞의 번호는 그대로예요
  L.addTracking(list, '2112223334', ENV);
  shoot(list, APPLE2);
  assert.deepEqual([where(list).at(-1), row(list, APPLE2).tracking], [[{ id: 2 }, 2], '2112223334']);
  const { token } = L.track(list, () => L.nextTo(list, next.others[0], ENV, [row(list, APPLE2).id]));
  shoot(list, APPLE3);
  assert.deepEqual(where(list), [[{ id: 1 }, 1], [{ id: 2 }, 2], [{ id: 1 }, 1], [{ id: 1 }, 1]]);
  assert.deepEqual(L.batchesOf(list, ENV).map(b => [b.count, b.tracking]), [[3, ''], [1, '1112223334, 2112223334']], '다른 거래처의 운송장이 따라왔어요');
  assert.deepEqual([L.nextHome(list, ENV).text, L.nextHome(list, ENV).others.map(g => g.supplierName)], ['가상거래처 · 가상1호점', ['시험 도매']]);
  L.undo(list, token);
  assert.deepEqual([L.nextHome(list, ENV).text, where(list)[2]], ['시험 도매 · 가상2호점', [{ id: 2 }, 2]]);
  // 앞으로 넣는 것만 바꿔서 목록의 것과 달라도요. 매장이 같으면 거래처만 말해요
  const only = L.newList();
  L.defaults(only, ENV);
  paste(only, from('가상거래처', APPLE1, ''));
  L.putBack(only, 'supplier', L.setHead(only, 'supplier', { id: 2 }, ENV).had);
  assert.equal(L.nextHome(only, ENV).text, '시험 도매');
  // 직원의 매장은 위 줄 하나뿐이라 안 바꿔요
  const mine = L.newList();
  L.defaults(mine, STAFF);
  paste(mine, from('가상거래처', APPLE1, ''), STAFF);
  paste(mine, from('시험 도매', APPLE2, ''), STAFF);
  const { others } = L.nextHome(mine, STAFF);
  L.nextTo(mine, others[0], STAFF);
  assert.deepEqual([mine.head.supplier, mine.head.place, L.nextHome(mine, STAFF).text], [{ id: 1 }, null, '가상거래처']);
});

test('supplier: 목록에 없는 이름은 그 이름 그대로 두고 알 수 있어요', () => {
  const list = L.newList();
  paste(list, `거래처: 처음거래처\nUIP17PR-256 실버 ${APPLE1}`);
  assert.deepEqual(L.supplierOf(list, list.rows[0]), { name: '처음거래처' });
  assert.deepEqual(L.shown(list, 'supplier', ENV), { mixed: false, value: { name: '처음거래처' } });
  // 빈칸만 다른 이름은 목록의 거래처예요
  const b = L.newList();
  paste(b, `거래처: 시험도매\nUIP17PR-256 실버 ${APPLE1}`);
  assert.deepEqual(L.supplierOf(b, b.rows[0]), { id: 2 });
});

// 카톡 보낸 사람 이름에서 찾은 거래처(readStock의 sender)
const talk = (who, ...lines) => lines.map(s => `[${who}] [오후 3:12] ${s}`).join('\n');
const suppliersOf = list => list.rows.map(r => L.supplierOf(list, r));

test('sender: 카톡 보낸 사람의 거래처는 그 사람이 보낸 폰의 것이고, 까닭을 말해요. 앞의 대화 것 · 지난번 것에 밀리지 않아요', () => {
  const list = L.newList();
  L.defaults(list, { ...ENV, last: { supplier_id: 1, carrier: 'KT', method: 'parcel' } });
  const a = paste(list, talk('시험 도매 김가상', 'S26 256 블랙 1234567'));
  assert.deepEqual([a.warn, list.tips, list.head.supplier, suppliersOf(list)], [['카톡 보낸 사람: 시험 도매'], [], { id: 2 }, [{ id: 2 }]]);
  // 뒤에 찍은 번호는 위 칸을 따라가고, 다른 사람의 대화는 그 사람 것이에요
  shoot(list, APPLE1);
  const b = paste(list, talk('가상거래처', 'S26 256 블랙 1234568'));
  assert.deepEqual([b.warn, b.differ, list.head.supplier, suppliersOf(list)], [['카톡 보낸 사람: 가상거래처'], [], { id: 1 }, [{ id: 2 }, { id: 2 }, { id: 1 }]]);
  // 두 사람이 보낸 대화는 줄마다 자기 것이에요
  const c = L.newList();
  const r = paste(c, `${talk('시험 도매 김가상', 'S26 256 블랙 1234567')}\n${talk('가상거래처', 'S26 256 블랙 1234568')}`);
  assert.deepEqual([r.warn, c.head.supplier, suppliersOf(c)], [['카톡 보낸 사람: 시험 도매, 가상거래처'], null, [{ id: 2 }, { id: 1 }]]);
});

test('sender: 거래처가 빈 다른 폰에는 번지지 않아요(다른 사람이 보낸 것 · 앞에 찍은 것)', () => {
  const list = L.newList();
  paste(list, `${talk('시험 도매 김가상', 'S26 256 블랙 1234567')}\n${talk('이가상', 'S26 256 블랙 1234568')}`);
  assert.deepEqual([list.head.supplier, suppliersOf(list)], [null, [{ id: 2 }, null]]);
  const b = L.newList();
  shoot(b, APPLE1);
  paste(b, talk('시험 도매 김가상', 'S26 256 블랙 1234567'));
  assert.deepEqual(suppliersOf(b), [null, { id: 2 }]);
  // 앞에 찍은 그 번호를 보낸 것이면 그 폰도 그 사람 것이에요
  paste(b, talk('시험 도매 김가상', `UIP17PR-256 실버 ${APPLE1}`));
  assert.deepEqual(suppliersOf(b), [{ id: 2 }, { id: 2 }]);
  // 글에 '거래처:'라고 적은 것은 지금처럼 빈 폰에도 가요
  const c = L.newList();
  shoot(c, APPLE1);
  paste(c, `거래처: 시험도매\nS26 256 블랙 1234567`);
  assert.deepEqual(suppliersOf(c), [{ id: 2 }, { id: 2 }]);
});

test('sender: 보낸 사람 이름으로 거래처를 못 찾으면, 지난번 거래처로 말없이 넣지 않고 확인하라고 해요. 고르면 알림이 없어져요', () => {
  const LOST = '보낸 사람 이름으로 거래처를 못 찾았어요. 거래처를 확인해 주세요', last = { ...ENV, last: { supplier_id: 2, carrier: 'KT', method: 'parcel' } };
  const tips = list => L.tipsOf(list, ENV).map(t => t.text);
  const list = L.newList();
  L.defaults(list, last);
  assert.deepEqual([paste(list, talk('이가상', 'S26 256 블랙 1234567')).warn, tips(list), suppliersOf(list)], [[LOST], [LOST], [{ id: 2 }]]);
  // 또 붙여도 알림은 하나고, 거래처를 고르면 없어져요. 고른 뒤에 붙인 것에는 말하지 않아요
  paste(list, talk('이가상', 'S26 256 블랙 1234568'));
  assert.deepEqual(tips(list), [LOST]);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  assert.deepEqual([tips(list), paste(list, talk('이가상', 'S26 256 블랙 1234569')).warn, tips(list)], [[], [], []]);
  // 지난번 것이 없어도, 앞의 글에서 찾은 거래처가 남아 있어도 말해요
  assert.deepEqual(paste(L.newList(), talk('이가상', 'S26 256 블랙 1234567')).warn, [LOST]);
  const text = L.newList();
  paste(text, '거래처: 시험도매\nS26 256 블랙 1234567');
  assert.deepEqual([paste(text, talk('이가상', 'S26 256 블랙 1234568')).warn, suppliersOf(text)], [[LOST], [{ id: 2 }, { id: 2 }]]);
  // 거래처를 아는 사람과 섞였으면, 모르는 폰이 지난번 거래처로 갈 때만요. 갈 데가 없으면 화면이 거래처를 고르라고 해요
  const both = `${talk('시험 도매 김가상', 'S26 256 블랙 1234567')}\n${talk('이가상', 'S26 256 블랙 1234568')}`, mixed = L.newList();
  L.defaults(mixed, last);
  assert.deepEqual([paste(mixed, both).warn, paste(L.newList(), both).warn], [['카톡 보낸 사람: 시험 도매', LOST], ['카톡 보낸 사람: 시험 도매']]);
  // 대화가 아닌 글에는 말하지 않아요
  const plain = L.newList();
  L.defaults(plain, last);
  assert.deepEqual([paste(plain, 'S26 256 블랙 1234567').warn, tips(plain)], [[], []]);
});

test('sender: 사람이 고른 거래처는 바뀌지 않고, 다르면 물어요. 보낸 사람의 거래처로는 그 폰만 바꿔요', () => {
  const picks = { 고르기: [list => L.setHead(list, 'supplier', { id: 1 }, ENV), { id: 1 }], '직접 적기': [list => { L.setHead(list, 'supplier', { name: '' }, ENV); L.renameSupplier(list, '새가게', ENV); }, { name: '새가게' }] };
  for (const [name, [pick, mine]] of Object.entries(picks)) {
    const list = L.newList();
    pick(list);
    shoot(list, APPLE1);
    const { out, token } = L.track(list, () => paste(list, talk('시험 도매 김가상', 'S26 256 블랙 1234567', 'S26 256 화이트 1234568')));
    assert.deepEqual([out.warn, out.differ.length, list.head.supplier, suppliersOf(list)], [['카톡 보낸 사람: 시험 도매'], 2, mine, [mine, mine, mine]], name);
    assert.equal(L.changedText(list), '2대는 거래처가 카톡 보낸 사람(시험 도매)과 달라요', name);
    // 이미 있는 번호가 든 대화도 말없이 바꾸지 않아요
    paste(list, talk('시험 도매 김가상', `UIP17PR-256 실버 ${APPLE1}`));
    assert.deepEqual([suppliersOf(list), L.changedText(list)], [[mine, mine, mine], '이미 있는 3대가 새로 붙인 글과 달라요: 거래처'], name);
    const kept = L.unpack(L.pack(list, 'staff:1'), 'staff:1');
    assert.equal(L.takeChanged(kept), 3);
    assert.deepEqual([kept.head.supplier, suppliersOf(kept), L.changedText(kept)], [mine, [{ id: 2 }, { id: 2 }, { id: 2 }], ''], name);
    L.undo(list, token);
    assert.deepEqual([nums(list), list.head.supplier], [[APPLE1], mine], name);
    // 위 칸을 보낸 사람의 거래처로 고르면 물을 것이 없어요
    const same = L.newList();
    pick(same);
    paste(same, talk('시험 도매 김가상', 'S26 256 블랙 1234567'));
    L.setHead(same, 'supplier', { id: 2 }, ENV);
    assert.deepEqual([suppliersOf(same), L.changedText(same)], [[{ id: 2 }], ''], name);
  }
  // 영어로 쓰는 폰 · 맥 카톡과 라인의 저장본도 같아요. 우리 직원이 보낸 폰은 고른 것 그대로고, 사람 이름은 비고에 안 남아요
  for (const head of [(at, who) => s => `December 23, 2026 at ${at} PM, ${who} : ${s}`, (at, who) => s => `2026-12-23 1${at}:05,"${who}","${s}"`, (at, who) => s => `1${at}\t${who}\t${s}`]) {
    const list = L.newList();
    L.setHead(list, 'supplier', { id: 1 }, ENV);
    const out = paste(list, [head('5:12', '시험 도매 김과장')('S26 256 블랙 1234567'), head('5:13', '김직원')('S26 256 화이트 7654321')].join('\n'));
    assert.deepEqual([suppliersOf(list), list.head.supplier, out.differ.length, list.rows.map(r => r.note), L.changedText(list)], [[{ id: 1 }, { id: 1 }], { id: 1 }, 1, ['', ''], '1대는 거래처가 카톡 보낸 사람(시험 도매)과 달라요']);
  }
  // 같은 번호를 다르게 적은 글을 또 붙이면 그것까지 말해요: 단추 하나로 같이 바뀌어요
  const more = L.newList();
  L.setHead(more, 'supplier', { id: 1 }, ENV);
  paste(more, talk('시험 도매 김가상', 'S26 256 블랙 1234567 SKT'));
  assert.equal(L.changedText(more), '1대는 거래처가 카톡 보낸 사람(시험 도매)과 달라요');
  paste(more, 'S26 256 블랙 1234567 KT');
  assert.equal(L.changedText(more), '1234567이(가) 새로 붙인 글과 달라요: 거래처 · 통신사');
  paste(more, '거래처: 처음거래처\nS26 256 블랙 1234567 SKT');
  assert.equal(L.changedText(more), '1234567이(가) 새로 붙인 글과 달라요: 거래처');
  L.takeChanged(more);
  assert.deepEqual([suppliersOf(more), more.rows[0].carrier], [[{ name: '처음거래처' }], 'SKT']);
  // 고른 것과 보낸 사람이 같으면 묻지 않아요
  const list = L.newList();
  L.setHead(list, 'supplier', { id: 2 }, ENV);
  assert.deepEqual([paste(list, talk('시험 도매 김가상', 'S26 256 블랙 1234567')).differ, suppliersOf(list), L.changedText(list)], [[], [{ id: 2 }], '']);
  // 글에 다른 거래처가 따로 적힌 폰은 그것이고, 보낸 사람 것이던 폰은 고른 것 그대로예요
  const both = L.newList();
  L.setHead(both, 'supplier', { name: '새가게' }, ENV);
  paste(both, `${talk('이가상', 'S26 256 블랙 1234567 가상거래처')}\n${talk('시험 도매 김가상', 'S26 256 화이트 1234568')}`);
  assert.deepEqual(suppliersOf(both), [{ id: 1 }, { name: '새가게' }]);
});

test('sender: 빈 줄을 채우려고 고른 것 · 글에서 찾은 것 · 앞에서 넣은 것은 다음 대화의 거래처를 막지 않아요', () => {
  const next = list => { paste(list, talk('가상거래처', 'S26 256 블랙 7700209')); return [L.supplierOf(list, row(list, '7700209')), L.changedText(list)]; };
  // 거래처가 여럿인 글의 빈 줄만 채운 것
  const fill = L.newList();
  paste(fill, `${talk('시험 도매 김가상', 'S26 256 블랙 1234567')}\n${talk('이가상', 'S26 256 블랙 1234568')}`);
  assert.equal(L.setHead(fill, 'supplier', { name: '새가게' }, ENV).filled, 1);
  assert.deepEqual(next(fill), [{ id: 1 }, '']);
  // [목록에 없어요]만 누르고 이름을 안 적은 것
  for (const name of ['', '  ']) {
    const half = L.newList();
    L.setHead(half, 'supplier', { name: '' }, ENV);
    L.renameSupplier(half, name, ENV);
    assert.deepEqual([half.head.supplierHand, half.head.supplierSure, ...next(half), half.head.supplier], [true, false, { id: 1 }, '', { id: 1 }], JSON.stringify(name));
  }
  // 글에 적혀 있던 것. 그 앞에 고른 것이 있었어도 이제는 글의 것이에요
  for (const pick of [null, { name: '새가게' }]) {
    const text = L.newList();
    if (pick) L.setHead(text, 'supplier', pick, ENV);
    paste(text, `거래처: 시험도매\nS26 256 블랙 1234567`);
    assert.deepEqual([text.head.supplier, ...next(text)], [{ id: 2 }, { id: 1 }, ''], JSON.stringify(pick));
  }
  // 골라서 넣고 난 뒤. 그 거래처가 적힌 글을 또 붙였어도요
  for (const more of [null, `거래처: 시험도매\nS26 256 블랙 1234569`]) {
    const done = L.newList();
    L.defaults(done, ENV);
    L.setHead(done, 'supplier', { id: 2 }, ENV);
    L.setHead(done, 'carrier', 'KT', ENV);
    paste(done, 'S26 256 블랙 1234567');
    look(done);
    const [s] = L.startSends(done, ENV, uuid);
    L.doneSend(done, s.batch_id);
    assert.deepEqual([done.rows.length, done.head.supplier], [0, { id: 2 }]);
    if (more) paste(done, more);
    assert.deepEqual(next(done), [{ id: 1 }, ''], String(more));
  }
});

test('setHead: 손으로 바꾸면 목록의 번호가 모두 바뀌고, 앞으로 넣는 것만으로 되돌릴 수 있어요', () => {
  const list = L.newList();
  L.setHead(list, 'carrier', 'SKT', ENV);
  shoot(list, APPLE1);
  const back = L.setHead(list, 'carrier', 'KT', ENV);
  assert.deepEqual(list.rows.map(r => L.carrierOfRow(list, r, ENV)), ['KT']);
  assert.deepEqual([back.had.length, back.filled], [1, 0]);
  L.putBack(list, 'carrier', back.had);
  shoot(list, APPLE2);
  assert.deepEqual(list.rows.map(r => L.carrierOfRow(list, r, ENV)), ['SKT', 'KT']);
  assert.deepEqual(L.shown(list, 'carrier', ENV), { mixed: true, value: null });
  // 비어 있던 것을 채운 것뿐이면 되돌릴 것이 없어요
  const b = L.newList();
  shoot(b, APPLE1);
  assert.deepEqual(L.setHead(b, 'carrier', 'KT', ENV), { had: [], filled: 0, guessed: 0, carriers: [] });
});

test('setHead: 지난번 것이나 거래처의 기본으로 보이던 번호도 바꾸면 세고, 따라 바뀐 통신사까지 되돌릴 수 있어요', () => {
  const env = { ...ENV, suppliers: [{ supplier_id: 1, name: '가상거래처', default_carrier: 'KT' }, { supplier_id: 2, name: '시험 도매', default_carrier: null }], last: { supplier_id: 2, carrier: 'SKT', method: 'parcel' } };
  const list = L.newList();
  L.defaults(list, env);
  for (const x of [APPLE1, APPLE2]) shoot(list, x, env);
  const at = () => list.rows.map(r => [L.supplierOf(list, r).id, L.carrierOfRow(list, r, env), L.placeOf(list, r, env)]);
  const back = L.setHead(list, 'supplier', { id: 1 }, env);
  assert.deepEqual([at(), back.had.map(x => x[1]), back.filled, back.carriers], [[[1, 'KT', 1], [1, 'KT', 1]], [{ id: 2 }, { id: 2 }], 0, ['KT']]);
  L.putBack(list, 'supplier', back.had);
  shoot(list, APPLE3, env);
  assert.deepEqual(at(), [[2, 'SKT', 1], [2, 'SKT', 1], [1, 'KT', 1]]);
  // 통신사와 매장도요
  assert.deepEqual(L.setHead(list, 'carrier', 'LG U+', env).had.map(x => x[1]), ['SKT', 'SKT', 'KT']);
  assert.deepEqual(L.setHead(list, 'place', 2, env).had.map(x => x[1]), [1, 1, 1]);
  // 통신사가 비게 되는 것도 알 수 있어요
  const b = L.newList();
  L.setHead(b, 'supplier', { id: 1 }, ENV);
  shoot(b, APPLE1);
  assert.deepEqual(L.setHead(b, 'supplier', { id: 2 }, ENV).carriers, ['']);
  // 직원의 매장은 위 줄 하나뿐이라 앞의 것만 남겨 둘 수 없어요
  const c = L.newList();
  shoot(c, APPLE1, STAFF);
  assert.deepEqual([L.setHead(c, 'place', 2, STAFF).had, L.placeOf(c, c.rows[0], STAFF)], [[], 2]);
});

test('setHead: 같은 거래처의 빈 줄이 있어서 통신사를 고르면, 지난번 통신사로 보이던 줄도 고른 것을 따라요', () => {
  const list = L.newList();
  const env = { ...ENV, last: { supplier_id: 2, carrier: 'SKT', method: null } };
  L.defaults(list, env);
  shoot(list, APPLE1, env);
  shoot(list, APPLE2, { ...env, last: null });
  const at = () => list.rows.map(r => L.carrierOfRow(list, r, env));
  assert.deepEqual(at(), ['SKT', '']);
  const r = L.setHead(list, 'carrier', 'KT', env);
  assert.deepEqual([at(), r.filled, r.had], [['KT', 'KT'], 0, [[list.rows[0].id, 'SKT']]]);
});

test('setHead: 빈 줄이 있어서 고른 것이면 그 줄만 채우고, 적혀 있던 줄은 그대로 둬요', () => {
  const list = L.newList();
  const env = { ...ENV, suppliers: ENV.suppliers.map(s => ({ ...s, default_carrier: null })) };
  paste(list, `UIP17PR-256 실버 ${APPLE1} SKT\nUIP17PR-256 실버 ${APPLE2}`, env);
  const at = () => list.rows.map(r => L.carrierOfRow(list, r, env));
  assert.deepEqual(at(), ['SKT', '']);
  const one = L.setHead(list, 'carrier', 'KT', env);
  assert.deepEqual([at(), one.filled, one.had], [['SKT', 'KT'], 1, [[list.rows[0].id, 'SKT']]]);
  // 한 번 더 고르면 이제 빈 줄이 없으니 모두예요
  const all = L.setHead(list, 'carrier', 'KT', env);
  assert.deepEqual([at(), all.filled, all.had.length], [['KT', 'KT'], 0, 1]);
  // 빈 것이 막힌 번호뿐이면 채울 것이 없어요: 고른 대로 모두 바뀌어요
  const b = L.newList();
  paste(b, `UIP17PR-256 실버 ${APPLE1} SKT\nUIP17PR-256 실버 ${APPLE2}`, env);
  b.rows[1].seen = { verdict: 'blocked', message: '이미 재고에 있어요', group: null };
  assert.equal(L.setHead(b, 'carrier', 'KT', env).filled, 0);
  assert.equal(L.carrierOfRow(b, b.rows[0], env), 'KT');
});

test('setHead: 빈 줄이 있어서 통신사를 고르면, 모델로 짐작했거나 지난번 것으로 보이던 줄도 고른 것을 따라요. 글에 적힌 것과 거래처로 정해진 것은 그대로예요', () => {
  const lg = { model: { ...SILVER, usual_carrier: 'LG U+' }, how: 'name' };
  const make = (text, env, more = r => (/실버/.test(r.name) ? lg : {})) => {
    const list = L.newList();
    L.defaults(list, env);
    paste(list, text, env);
    look(list, more);
    return [list, () => list.rows.map(r => L.carrierOfRow(list, r, env))];
  };
  const [list, at] = make(`거래처: 마루시험\n아이폰17프로 256 실버 ${APPLE1}\nSM-S942N 블랙 1234567`, ENV);
  assert.deepEqual(at(), ['LG U+', '']);
  const r = L.setHead(list, 'carrier', 'KT', ENV);
  assert.deepEqual([at(), r.filled, r.had], [['KT', 'KT'], 0, [[list.rows[0].id, 'LG U+']]], '짐작한 줄이 고른 통신사를 안 따라요');
  // 글에 적힌 것이 섞였으면 그것만 남아요. 몇 대가 짐작이었는지도 알려 줘요
  const [some, now] = make(`거래처: 마루시험\n아이폰17프로 256 실버 ${APPLE1}\nSM-S942N 블랙 1234567\nSM-S942N 블랙 1234568 SKT`, ENV);
  assert.deepEqual(now(), ['LG U+', '', 'SKT']);
  const one = L.setHead(some, 'carrier', 'KT', ENV);
  assert.deepEqual([now(), one.filled, one.guessed, one.had], [['KT', 'KT', 'SKT'], 2, 1, [[some.rows[2].id, 'SKT']]]);
  // 다른 거래처의 폰: 거래처의 기본 · 평소나 그 거래처에 지난번에 넣은 것이면 남고, 그냥 지난번 것이면 따라요
  const env = { ...ENV, suppliers: [...ENV.suppliers, { supplier_id: 3, name: '나래시험', default_carrier: 'LG U+', default_auto: true, usual_carrier: 'LG U+' }], last: { supplier_id: 2, carrier: '자급제', method: null } };
  const [mix, all] = make(`입고처\t일련번호\n가상거래처\t${APPLE1}\n나래시험\t${APPLE2}\n시험도매\t${APPLE3}\n처음시험\tGPTEST0003\n마루시험\tGPTEST0004\n마루시험\tGPTEST0005`, env,
    u => ({ GPTEST0004: { model: { ...SILVER, usual_carrier: 'KT' }, how: 'name' }, GPTEST0005: { model: { ...ORANGE, usual_carrier: 'SKT' }, how: 'name' } }[u.number] || {}));
  assert.deepEqual(all(), ['SKT', 'LG U+', '자급제', '자급제', '', '']);
  const half = L.setHead(mix, 'carrier', 'KT', env);
  assert.deepEqual([all(), half.filled, half.guessed], [['SKT', 'LG U+', '자급제', 'KT', 'KT', 'KT'], 3, 1]);
});

test('setHead: 글에 거래처가 여럿이고 빈 줄이 있으면, 고르거나 직접 적은 거래처는 빈 줄에만 가요', () => {
  const text = `입고처\t일련번호\n\t${APPLE3}\n가상거래처\t${APPLE1}\n시험도매\t${APPLE2}`;
  const list = L.newList();
  paste(list, text);
  const at = () => list.rows.map(r => L.supplierOf(list, r));
  assert.deepEqual(at(), [null, { id: 1 }, { id: 2 }]);
  L.setHead(list, 'supplier', { name: '' }, ENV);
  assert.deepEqual([at(), L.freeName(list, ENV)], [[{ name: '' }, { id: 1 }, { id: 2 }], '']);
  for (const name of ['처', '처음', '처음거래처']) L.renameSupplier(list, name, ENV);
  assert.deepEqual([at(), L.freeName(list, ENV)], [[{ name: '처음거래처' }, { id: 1 }, { id: 2 }], '처음거래처']);
  L.renameSupplier(list, '', ENV);
  L.setHead(list, 'supplier', { id: 2 }, ENV);
  assert.deepEqual([at(), L.freeName(list, ENV)], [[{ id: 2 }, { id: 1 }, { id: 2 }], null]);
  // 글의 거래처가 목록에 없으면 그 이름을 고치는 대로 그 번호들이 따라와요
  const b = L.newList();
  paste(b, `거래처: 처음거래처\n${APPLE1}\n${APPLE2}`);
  L.renameSupplier(b, '처음거래', ENV);
  shoot(b, APPLE3);
  assert.deepEqual(b.rows.map(r => L.supplierOf(b, r)), [{ name: '처음거래' }, { name: '처음거래' }, { name: '처음거래' }]);
});

test('setHead: 글에 거래처가 여럿이고 나머지만 지난번 거래처로 보이면, 고르거나 직접 적은 거래처는 그 번호에만 가요', () => {
  const env = { ...ENV, suppliers: [...ENV.suppliers, { supplier_id: 3, name: '마루시험', default_carrier: null }], last: { supplier_id: 3, carrier: 'SKT', method: 'parcel' } };
  const open = () => {
    const list = L.newList();
    L.defaults(list, env);
    paste(list, `입고처\t일련번호\n\t${APPLE3}\n가상거래처\t${APPLE1}\n시험도매\t${APPLE2}`, env);
    return list;
  };
  const list = open();
  const at = l => l.rows.map(r => L.supplierOf(l, r));
  assert.deepEqual([at(list), L.guessedSupplier(list, env)], [[{ id: 3 }, { id: 1 }, { id: 2 }], '마루시험']);
  // 지난번 것이 맞는지 묻는 번호예요: 화살표로 지나가며 고쳐 골라도, 지난번 것을 다시 골라도 글에 적힌 두 대는 그대로예요
  const was = L.headNow(list, 'supplier');
  for (const id of [1, 2, 3, 1]) {
    L.headBack(list, 'supplier', was);
    const { had, filled, guessed } = L.setHead(list, 'supplier', { id }, env);
    assert.deepEqual([at(list), filled, guessed, had.map(x => x[1].id)], [[{ id }, { id: 1 }, { id: 2 }], 1, 1, [1, 2].filter(x => x !== id)]);
    assert.equal(L.guessedSupplier(list, env), '');
  }
  // 고른 뒤에 다시 고르면 모두 바꿔요
  assert.deepEqual([L.setHead(list, 'supplier', { id: 2 }, env).filled, at(list)], [0, [{ id: 2 }, { id: 2 }, { id: 2 }]]);
  // 목록에 없는 거래처면 이름을 적어요
  const free = open();
  L.setHead(free, 'supplier', { name: '' }, env);
  L.renameSupplier(free, '처음거래처', env);
  assert.deepEqual(at(free), [{ name: '처음거래처' }, { id: 1 }, { id: 2 }]);
  // 지난번 것이던 번호가 못 넣는 것뿐이면 물은 적이 없어서, 고르면 모두 바꿔요
  const out = open();
  look(out, u => (u.number === out.rows[0].number ? { verdict: 'blocked', message: '창동 재고에 이미 있어요' } : { verdict: 'ok' }));
  assert.deepEqual([L.setHead(out, 'supplier', { id: 1 }, env).filled, at(out)], [0, [{ id: 1 }, { id: 1 }, { id: 1 }]]);
});

test('setHead: 지난번 거래처로 보이던 줄에 못 넣는 번호가 섞여 있어도, 그 줄을 정해져 있던 것으로 세거나 지난번 것으로 굳히지 않아요', () => {
  const env = { ...ENV, last: { supplier_id: 2, carrier: 'SKT', method: 'parcel' } };
  const open = text => {
    const list = L.newList();
    L.defaults(list, env);
    if (text) paste(list, text, env);
    for (const number of [APPLE1, APPLE2, APPLE3]) shoot(list, number, env);
    look(list, r => (r.number === APPLE2 ? { verdict: 'blocked', message: '창동 재고에 이미 있어요' } : {}));
    return list;
  };
  const at = l => l.rows.map(r => L.supplierOf(l, r).id);
  // 모두 지난번 것이던 목록이라 모두 바꾼 것이에요
  const list = open();
  const all = L.setHead(list, 'supplier', { id: 1 }, env);
  assert.deepEqual([all.filled, all.had.length, at(list), list.rows.map(r => r.supplier)], [0, 3, [1, 1, 1], [null, null, null]]);
  // 글에 적힌 폰이 섞였으면 그것만 그대로예요. 넣을 수 있는 것만 세요
  const mixed = open(`입고처\t일련번호\n가상거래처\tGPTEST0008\n마루시험\tGPTEST0009`);
  const some = L.setHead(mixed, 'supplier', { name: '새가게' }, env);
  assert.deepEqual([some.filled, some.guessed, some.had.map(([, v]) => v), at(mixed).slice(2)], [2, 2, [{ id: 1 }, { name: '마루시험' }], [undefined, undefined, undefined]]);
  assert.deepEqual(mixed.rows.slice(2).map(r => r.supplier), [null, null, null]);
});

test('carrier: 줄에 적힌 것 → 고른 것 → 거래처의 기본 → 지난번 것', () => {
  const env = { ...ENV, last: { supplier_id: null, carrier: 'LG U+', method: null } };
  const list = L.newList();
  L.defaults(list, env);
  paste(list, `UIP17PR-256 실버 ${APPLE1} LGU+`, env);
  shoot(list, APPLE2, env);
  const at = () => list.rows.map(r => L.carrierOfRow(list, r, env));
  assert.deepEqual(at(), ['LG U+', 'LG U+']);
  L.setHead(list, 'supplier', { id: 1 }, env);
  assert.deepEqual(at(), ['LG U+', 'SKT']);
  list.rows[0].carrier = 'KT';
  assert.deepEqual(at(), ['KT', 'SKT']);
  L.setHead(list, 'carrier', '자급제', env);
  assert.deepEqual(at(), ['자급제', '자급제']);
  L.setRow(list, list.rows[0].id, 'carrier', 'unknown');
  assert.deepEqual(at(), ['unknown', '자급제']);
});

test('carrier: 거래처로 모르면 이 모델의 평소 통신사이고, 그것도 모르면 지난번 것이에요. 거래처 · 모델을 바꾸면 따라가요', () => {
  const env = { ...ENV, last: { supplier_id: null, carrier: 'KT', method: null } };
  const lg = { ...SILVER, usual_carrier: 'LG U+' };
  const list = L.newList();
  L.defaults(list, env);
  L.setHead(list, 'supplier', { id: 2 }, env);
  paste(list, `아이폰17프로 256 실버 ${APPLE1}\n아이폰17프로 256 오렌지 ${APPLE2}\n아이폰17프로 256 ${APPLE3}\n아이폰17프로 256 실버 GPTEST0003 자급제`, env);
  const at = () => list.rows.map(r => L.carrierOfRow(list, r, env));
  assert.deepEqual(at(), ['KT', 'KT', 'KT', '자급제'], '모델을 보기 전에는 지난번 것이에요');
  look(list, r => ({ '아이폰17프로 256 실버': { model: lg, how: 'name' }, '아이폰17프로 256 오렌지': { model: { ...ORANGE, usual_carrier: null }, how: 'name' } }[r.name] || { candidates: [lg] }));
  // 한 거래처의 폰이라, 평소를 모르는 모델에 다른 통신사(지난번 것)를 섞어 넣지 않고 비워 둬요
  assert.deepEqual(at(), ['LG U+', '', '', '자급제']);
  assert.equal(L.shown(list, 'carrier', env).mixed, true);
  // 손으로 고른 모델도 따라가요
  L.pickGroup(list, 'text:아이폰17프로256', { model: lg });
  L.pickRow(list, row(list, APPLE2).id, { model: lg }, 'row');
  assert.deepEqual(at(), ['LG U+', 'LG U+', 'LG U+', '자급제']);
  L.pickRow(list, row(list, APPLE2).id, { model: { ...S26, usual_carrier: '없어진 통신사' } }, 'row');
  assert.equal(at()[1], '', '설정의 목록에 없는 통신사는 안 써요');
  L.pickRow(list, row(list, APPLE2).id, { new_model: { model_name: 'UIP18PR-256', colour: '실버' } }, 'row');
  assert.equal(at()[1], '', '새로 만들 모델은 평소를 몰라요');
  // 거래처의 기본(평소)이 있으면 그것이 먼저예요. 줄에 적힌 통신사는 그대로예요
  assert.deepEqual(L.setHead(list, 'supplier', { id: 1 }, env).carriers, ['SKT']);
  assert.deepEqual(at(), ['SKT', 'SKT', 'SKT', '자급제']);
  assert.deepEqual(L.setHead(list, 'supplier', { id: 2 }, env).carriers, ['LG U+', '']);
  // 평소를 아는 모델이 하나도 없으면 지난번 것이에요
  for (const x of [APPLE1, APPLE3, 'GPTEST0003']) L.pickRow(list, row(list, x).id, { model: S26 }, 'row');
  assert.deepEqual(at(), ['KT', 'KT', 'KT', '자급제']);
  // 넣을 때도 보이던 그대로 가요
  const [s] = L.startSends(list, env, uuid);
  assert.deepEqual(s.body.units.map(u => u.carrier), ['KT', 'KT', 'KT', '자급제']);
});

test('carrier: 통신사를 KT로 고쳐 넣은 뒤에는 둘째 묶음도 KT예요. 모델이나 거래처의 평소보다 그 거래처에 지난번에 넣은 것이 먼저예요', () => {
  const LG = '이 모델은 지금까지 늘 LG U+였어요';
  const lg = { model: { ...SILVER, usual_carrier: 'LG U+' }, how: 'name' };
  const put = (list, text, env) => { L.defaults(list, env); paste(list, text, env); look(list, () => lg); return list.rows.map(r => [L.carrierOfRow(list, r, env), L.notesOf(list, r, env).some(x => x.text === LG)]); };
  // 새 거래처: 모델로 짐작한 LG U+를 사람이 위에서 KT로 고쳐 넣어요
  const list = L.newList();
  assert.deepEqual(put(list, `거래처: 마루시험\n아이폰17프로 256 실버 ${APPLE1}`, ENV).map(x => x[0]), ['LG U+']);
  L.setHead(list, 'carrier', 'KT', ENV);
  const [s] = L.startSends(list, ENV, uuid);
  assert.deepEqual(L.lastOf(s), { batch_id: s.batch_id, supplier_id: null, supplier_name: '마루시험', carrier: 'KT', method: 'parcel' });
  const last = L.lastOf(s);
  L.doneSend(list, s.batch_id);
  // 바로 다음 묶음. 목록을 다시 받아 그 거래처가 생긴 뒤에도 같아요. 평소와 다른 것은 말해요
  const text = `거래처: 마루 시험\n아이폰17프로 256 실버 ${APPLE2}`;
  assert.deepEqual(put(list, text, { ...ENV, last }), [['KT', true]]);
  const listed = { ...ENV, suppliers: [...ENV.suppliers, { supplier_id: 3, name: '마루시험', default_carrier: null, usual_carrier: null }] };
  assert.deepEqual(put(L.newList(), text, { ...listed, last }), [['KT', true]]);
  assert.deepEqual(put(L.newList(), text, { ...listed, last: { supplier_id: 3, carrier: 'KT', method: null } }), [['KT', true]]);
  // 다른 거래처에 넣은 것이면 아니에요. 지난번 것이 섞였거나 모름이었어도요
  for (const other of [{ supplier_id: 2, carrier: 'KT' }, { supplier_id: null, supplier_name: '나래시험', carrier: 'KT' }, { supplier_id: null, carrier: 'KT' }, { supplier_id: 3, carrier: null }]) {
    assert.deepEqual(put(L.newList(), text, { ...listed, last: other }).map(x => x[0]), ['LG U+'], JSON.stringify(other));
  }
});

test('carrier: 통신사를 바꾼 거래처는 지난번에 고쳐 넣은 통신사로 이어지고, 평소와 다르다고 말해요. 사람이 정한 기본은 그보다 먼저예요', () => {
  const env = { ...ENV, suppliers: [{ supplier_id: 1, name: '가상거래처', default_carrier: 'LG U+', default_auto: true, usual_carrier: 'LG U+' }], last: { supplier_id: 1, carrier: 'SKT', method: null } };
  const list = L.newList();
  L.defaults(list, env);
  assert.equal(L.shown(list, 'carrier', env).value, 'SKT', '번호를 넣기 전에도 위 칸에 보여요');
  shoot(list, APPLE1, env);
  look(list);
  const at = e => [L.carrierOfRow(list, list.rows[0], e), L.notesOf(list, list.rows[0], e).map(t => t.text)];
  assert.deepEqual(at(env), ['SKT', ['이 거래처는 지금까지 늘 LG U+였어요']]);
  // 서버가 바뀐 통신사를 알게 되면 말이 없어져요
  assert.deepEqual(at({ ...env, suppliers: [{ ...env.suppliers[0], default_carrier: 'SKT', usual_carrier: 'SKT' }] }), ['SKT', []]);
  // [거래처 관리]에서 사람이 정한 기본이면 그것이에요
  assert.equal(at({ ...env, suppliers: [{ ...env.suppliers[0], default_auto: false }] })[0], 'LG U+');
});

test('carrier: 거래처로 모를 때, 그 거래처 폰들의 모델이 늘 쓰던 통신사가 서로 다르면 비워 두고 물어요. 하나면 채우되 짐작이라고 말해요', () => {
  const GUESS = '거래처로는 몰라서 모델로 짐작했어요. 통신사가 맞나요?';
  const model = { [APPLE1]: { ...SILVER, usual_carrier: 'LG U+' }, [APPLE2]: { ...ORANGE, usual_carrier: 'SKT' }, [APPLE3]: { ...SILVER, model_id: 10, usual_carrier: null } };
  const see = (list, env) => { look(list, r => (model[r.number] ? { model: model[r.number], how: 'name' } : {})); return list.rows.map(r => [L.carrierOfRow(list, r, env), L.notesOf(list, r, env).map(t => t.text).join()]); };
  const text = numbers => `거래처: 마루시험\n${numbers.map(x => `UIP17PR-256 ${x}`).join('\n')}`;
  // 지난번에 다른 거래처에 넣은 통신사가 있든 없든 같아요
  for (const last of [null, { supplier_id: 2, carrier: 'KT', method: null }]) {
    const env = { ...ENV, last };
    const list = L.newList();
    L.defaults(list, env);
    paste(list, text([APPLE1, APPLE2, 'GPTEST0004']), env);
    assert.deepEqual(see(list, env), [['', ''], ['', ''], ['', '']], '모델마다 다른 통신사를 말없이 섞어 넣어요');
    assert.deepEqual(L.lacking(list, env), { at: 'carrier', text: '통신사를 골라 주세요' });
    // 하나로 모이면 그 모델들만 채워요. 평소를 모르는 모델은 비워 두고 물어요
    const one = L.newList();
    L.defaults(one, env);
    paste(one, text([APPLE1, APPLE3]), env);
    assert.deepEqual(see(one, env), [['LG U+', GUESS], ['', '']]);
    assert.equal(L.lacking(one, env).at, 'carrier');
  }
  // 같은 목록의 다른 거래처 폰은 상관없어요. 못 넣는 번호도요
  const two = L.newList();
  L.defaults(two, ENV);
  paste(two, text([APPLE1]));
  paste(two, `거래처: 나래시험\nUIP17PR-256 ${APPLE2}`);
  assert.deepEqual(see(two, ENV), [['LG U+', GUESS], ['SKT', GUESS]]);
  const out = L.newList();
  L.defaults(out, ENV);
  paste(out, text([APPLE1, APPLE2]));
  see(out, ENV);
  row(out, APPLE2).seen.verdict = 'blocked';
  assert.equal(L.carrierOfRow(out, out.rows[0], ENV), 'LG U+');
  // 짐작한 것만 서버에도 짐작이라고 알려요: 확인 화면이 물어요. 사람이 고르면 짐작이 아니에요
  paste(out, `GPTEST0003 LGU+`);
  see(out, ENV);
  const [s] = L.startSends(out, ENV, uuid);
  assert.deepEqual(s.body.units.map(u => [u.number, u.carrier, u.carrier_guess]), [[APPLE1, 'LG U+', true], ['GPTEST0003', 'LG U+', undefined]]);
  L.releaseSend(out, s.batch_id);
  L.setHead(out, 'carrier', 'LG U+', ENV);
  assert.deepEqual([L.notesOf(out, out.rows[0], ENV), L.startSends(out, ENV, uuid)[0].body.units[0].carrier_guess], [[], undefined]);
});

test('carrier: 거래처로도 모델로도 몰라서 다른 거래처에 지난번에 넣은 통신사로 채웠으면 그렇다고 말하고, 서버에도 짐작이라고 알려요', () => {
  const LAST = '거래처로도 모델로도 몰라서 지난번 통신사로 넣었어요. 통신사가 맞나요?';
  const env = { ...ENV, last: { supplier_id: 2, carrier: 'KT', method: null } };
  const notes = (list, number) => L.notesOf(list, row(list, number), env).map(t => t.text);
  const list = L.newList();
  L.defaults(list, env);
  paste(list, `거래처: 마루시험\nUIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2} SKT`, env);
  look(list);
  assert.deepEqual(list.rows.map(r => L.carrierOfRow(list, r, env)), ['KT', 'SKT']);
  assert.deepEqual([notes(list, APPLE1), notes(list, APPLE2)], [[LAST], []]);
  assert.equal(L.lacking(list, env), null);
  const [s] = L.startSends(list, env, uuid);
  assert.deepEqual(s.body.units.map(u => [u.carrier, u.carrier_guess]), [['KT', true], ['SKT', undefined]]);
  L.releaseSend(list, s.batch_id);
  // 사람이 고르면 짐작이 아니에요. 그 거래처에 지난번에 넣은 것이거나, 거래처를 아직 안 골랐으면 안 물어요
  L.setHead(list, 'carrier', 'KT', env);
  assert.deepEqual([notes(list, APPLE1), L.startSends(list, env, uuid)[0].body.units[0].carrier_guess], [[], undefined]);
  for (const text of [`거래처: 시험 도매\n${APPLE3}`, APPLE3]) {
    const one = L.newList();
    if (text !== APPLE3) L.defaults(one, env);
    paste(one, text, env);
    look(one);
    assert.deepEqual([L.carrierOfRow(one, one.rows[0], env), L.notesOf(one, one.rows[0], env)], ['KT', []], text);
  }
});

test('carrier: 모델로 짐작한 채 넣은 통신사는 다음 묶음에서도 짐작이에요. 사람이 고르거나 거래처의 평소를 알 때까지 짐작이라고 말하고 개통실에도 알려요', () => {
  const GUESS = '거래처로는 몰라서 모델로 짐작했어요. 통신사가 맞나요?';
  let last = null;
  let known = [];
  const batch = (number, pick) => {
    const env = { ...ENV, suppliers: [...ENV.suppliers, ...known], last };
    const list = L.newList();
    L.defaults(list, env);
    paste(list, `거래처: 마루시험\nUIP17PR-256 실버 ${number}`, env);
    look(list, () => ({ model: { ...SILVER, usual_carrier: 'LG U+' }, how: 'name' }));
    if (pick) L.setHead(list, 'carrier', pick, env);
    const said = texts(list, number, env);
    const [s] = L.startSends(list, env, uuid);
    last = L.lastOf(s);
    return [s.body.units[0].carrier, s.body.units[0].carrier_guess, said];
  };
  assert.deepEqual(batch(APPLE1), ['LG U+', true, GUESS]);
  assert.deepEqual(batch(APPLE2), ['LG U+', true, GUESS], '아무도 안 본 짐작이 둘째 묶음부터 사실처럼 굳어요');
  // 넣은 뒤에 거래처가 목록에 생겨도 같아요
  known = [{ supplier_id: 3, name: '마루시험', default_carrier: null, usual_carrier: null }];
  assert.deepEqual(batch(APPLE3), ['LG U+', true, GUESS]);
  assert.deepEqual(batch('GPTEST0003'), ['LG U+', true, GUESS]);
  // 사람이 골라 넣었으면 그것이 이 거래처의 지난번 것이에요
  assert.deepEqual(batch('GPTEST0004', 'LG U+'), ['LG U+', undefined, '']);
  assert.deepEqual(batch('GPTEST0005'), ['LG U+', undefined, '']);
  // 짐작한 채 넣은 것보다 확인된 폰으로 안 거래처의 평소가 먼저예요
  assert.deepEqual(batch('GPTEST0006', 'KT').slice(0, 2), ['KT', undefined]);
  last = { ...last, carrier: 'LG U+', guess: true };
  known = [{ ...known[0], default_carrier: 'KT', default_auto: true, usual_carrier: 'KT', usual_how: 'few' }];
  assert.deepEqual(batch('GPTEST0007'), ['KT', undefined, '']);
});

test('carrier: 지난번에 넣은 묶음을 개통실이 고치거나 반려했으면 다음 묶음은 그것을 따라가요. 그것으로 보이던 번호도요', () => {
  const env = { ...ENV, suppliers: [...ENV.suppliers, { supplier_id: 3, name: '가온시험', default_carrier: 'LG U+', default_auto: true, usual_carrier: 'LG U+', usual_how: 'all' }] };
  const last = { batch_id: uuid(), supplier_id: 3, carrier: 'SKT', method: 'quick' };
  const at = (list, now) => list.rows.map(r => L.carrierOfRow(list, r, { ...env, last: now }));
  const start = (was = last, text = `거래처: 가온시험\nUIP17PR-256 ${APPLE1}`) => { const list = L.newList(); L.defaults(list, { ...env, last: was }); paste(list, text, { ...env, last: was }); return list; };
  for (const [now, want, carrier] of [
    [{ supplier_id: 3, carrier: 'LG U+', guess: false }, 'LG U+', 'LG U+'],
    [{ supplier_id: 3, carrier: 'KT', guess: false }, 'KT', 'KT'],
    // 반려했으면(null) 잊고 거래처의 평소로 가요. 통신사가 섞였어도요
    [null, 'LG U+', null],
    [{ supplier_id: 3, carrier: null, guess: false }, 'LG U+', null],
  ]) {
    const list = start();
    assert.deepEqual(at(list, last), ['SKT']);
    const next = L.lastNow(list, last, now);
    assert.deepEqual([at(list, next), next.carrier, next.batch_id, next.supplier_id, next.method], [[want], carrier, last.batch_id, 3, 'quick'], JSON.stringify(now));
    // 그 뒤에 붙인 번호도 같아요
    paste(list, `거래처: 가온시험\nUIP17PR-256 ${APPLE2}`, { ...env, last: next });
    assert.deepEqual(at(list, next), [want, want]);
  }
  // 그대로면 아무것도 안 바뀌어요
  const same = start();
  assert.equal(L.lastNow(same, last, { supplier_id: 3, carrier: 'SKT', guess: false }), last);
  // 다른 묶음의 것으로 보이던 번호는 그대로예요
  const mixed = start({ ...last, batch_id: uuid(), carrier: 'KT' });
  assert.deepEqual(at(mixed, L.lastNow(mixed, last, null)), ['KT']);
  // 글에 적혔거나 사람이 고른 것도요
  const said = start(last, `거래처: 가온시험\nUIP17PR-256 ${APPLE1} SKT`);
  assert.deepEqual(at(said, L.lastNow(said, last, null)), ['SKT']);
  // 개통실이 묶음의 거래처를 고쳤으면 그 거래처의 것이에요. 위에 저절로 보이는 거래처는 이 사람이 쓰던 그대로예요
  const moved = start(last, `거래처: 가온시험\nUIP17PR-256 ${APPLE1}\n거래처: 시험 도매\nUIP17PR-256 ${APPLE2}`);
  const to = L.lastNow(moved, last, { supplier_id: 2, carrier: 'KT', guess: false });
  assert.deepEqual([at(moved, to), to.supplier_id], [['LG U+', 'KT'], 3]);
});

test('carrier: 새 거래처로 적어 넣은 묶음은, 개통실이 거래처와 통신사를 정한 뒤에도 그 이름으로 이어져요. 목록에 아직 없어도, 다른 이름의 거래처로 정했어도요', () => {
  const lg = { model: { ...SILVER, usual_carrier: 'LG U+' }, how: 'name' };
  const last = { batch_id: uuid(), supplier_id: null, supplier_name: '마루시험', carrier: 'LG U+', guess: true, method: 'parcel' };
  const now = { supplier_id: 9, carrier: 'KT', guess: false };
  for (const [what, text, known] of [
    ['목록에 아직 없어요', '마루시험', []],
    ['목록에 생겼어요', '마루시험', [{ supplier_id: 9, name: '마루시험', default_carrier: null, usual_carrier: null }]],
    ['있던 거래처로 정했어요', '마루시험', [{ supplier_id: 9, name: '마루시험상사', default_carrier: null, usual_carrier: null }]],
    ['정한 거래처로 적어요', '마루시험상사', [{ supplier_id: 9, name: '마루시험상사', default_carrier: null, usual_carrier: null }]],
  ]) {
    const env = { ...ENV, suppliers: [...ENV.suppliers, ...known] };
    const list = L.newList();
    L.defaults(list, { ...env, last });
    paste(list, `거래처: ${text}\nUIP17PR-256 실버 ${APPLE1}`, { ...env, last });
    const next = L.lastNow(list, last, now);
    look(list, () => lg);
    assert.equal(L.carrierOfRow(list, list.rows[0], { ...env, last: next }), 'KT', what);
    // 다른 거래처의 것은 아니에요
    paste(list, `거래처: 나래시험\nUIP17PR-256 실버 ${APPLE2}`, { ...env, last: next });
    look(list, () => lg);
    assert.equal(L.carrierOfRow(list, list.rows[1], { ...env, last: next }), 'LG U+', what);
  }
  // 아직 아무도 안 봤으면 그대로 짐작이에요
  const list = L.newList();
  assert.equal(L.lastNow(list, last, { supplier_id: null, carrier: 'LG U+', guess: true }), last);
});

test('carrier: 지난번 통신사로 보이던 번호는, 앞서 보낸 묶음이 들어가서 지난번 것이 바뀌어도 그대로예요', () => {
  const env = { ...ENV, last: { supplier_id: 2, carrier: 'SKT', method: null } };
  const list = L.newList();
  L.defaults(list, env);
  assert.equal(L.shown(list, 'carrier', env).value, 'SKT');
  shoot(list, APPLE1, env);
  const later = { ...env, last: { supplier_id: 2, carrier: 'KT', method: null } };
  shoot(list, APPLE2, later);
  assert.deepEqual(list.rows.map(r => L.carrierOfRow(list, r, later)), ['SKT', 'KT']);
  assert.equal(L.shown(L.newList(), 'carrier', later).value, 'KT');
});

test('carrier: 글에 통신사가 적혀 있는데 어느 폰의 것인지 못 붙였으면, 거래처의 평소로 채우지 않고 글에 무엇이 적혀 있는지 말하며 물어요', () => {
  const LGU = { supplier_id: 3, name: '가온시험', default_carrier: 'LG U+', default_auto: true, usual_carrier: 'LG U+' };
  const env = { ...ENV, suppliers: [...ENV.suppliers, LGU, { supplier_id: 4, name: 'SK 가상유통', default_carrier: 'LG U+', default_auto: true, usual_carrier: 'LG U+' }] };
  const opt = { suppliers: env.suppliers.map(s => s.name), places: OPT.places };
  const read = (text, e = env) => {
    const list = L.newList();
    L.defaults(list, e);
    L.addRead(list, L.readLong(text, opt), 'paste', e);
    look(list, r => (r.name ? { model: SILVER, how: 'name' } : {}));
    return list;
  };
  const two = `UIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}`;
  const sheet = (a, b = '') => `거래처\t모델명\t일련번호\t통신사\n가온시험\tUIP17PR-256 실버\t${APPLE1}\t${a}\n가온시험\tUIP17PR-256 실버\t${APPLE2}\t${b}`;
  const asks = {
    [`가온시험\n오늘 SKT로 두 대 보내드려요\n${two}`]: 'SKT가',
    [`거래처: 가온시험\n통신사는 KT입니다\n${two}`]: 'KT가',
    [`거래처: 가온시험\n이번 건은 KT예요\n${two}`]: 'KT가',
    [`거래처: 가온시험\nSKT 1대 KT 1대\n${two}`]: 'SKT · KT가',
    [`거래처: 가온시험\nSKT/KT\n${two}`]: 'SKT · KT가',
    [`거래처: 가온시험\n첫번째는 SKT, 두번째는 KT입니다\n${two}`]: 'SKT · KT가',
    [`거래처: 가온시험\nLG 아니고 KT입니다\n${two}`]: 'LG U+ · KT가',
    [`거래처: 가온시험\n통신사: 미정\n${two}`]: "'미정'이",
    [`거래처: 가온시험\n통신사는 아직 미정이에요\n${two}`]: "'통신사는 아직 미정'이",
    [`거래처: 가온시험\n통신사: 알뜰폰\n${two}`]: "'알뜰폰'이",
    [`거래처: 가온시험\n통신사: 타사폰 / 매장: 가상1호점\n${two}`]: "'타사폰'이",
    [`거래처: 가온시험\nKT망 알뜰\n${two}`]: "KT · '알뜰'이",
    [`거래처: 가온시험\n통신사: KT망\n${two}`]: 'KT가',
    [`거래처: 가온시험\nKT번이용\n${two}`]: 'KT가',
    [`거래처: 가온시험\n3사공용\n${two}`]: "'3사공용'이",
    [sheet('알뜰', '알뜰')]: "'알뜰'이",
    [sheet('타사', '타사')]: "'타사'가",
    [sheet('미정', '미정')]: "'미정'이",
    [sheet('SKT/KT', 'SKT/KT')]: 'SKT · KT가',
  };
  for (const [text, what] of Object.entries(asks)) {
    const list = read(text);
    const want = `글에 ${what} 적혀 있어요. 통신사를 골라 주세요`;
    assert.deepEqual(list.rows.map(r => [L.carrierOfRow(list, r, env), L.notesOf(list, r, env).filter(t => t.tone === 'warn' && /적혀 있어요/.test(t.text)).map(t => t.text)]), [['', [want]], ['', [want]]], text);
    assert.deepEqual(L.lacking(list, env), { at: 'carrier', text: want }, text);
  }
  // 물은 것에 답하면 그대로 들어가요. 글에 적힌 것과 다르게 고르면 한 번 더 말해요
  const list = read(Object.keys(asks)[0]);
  L.setHead(list, 'carrier', 'SKT', env);
  assert.deepEqual([L.lacking(list, env), texts(list, APPLE1, env)], [null, '이 거래처는 지금까지 늘 LG U+였어요']);
  L.setHead(list, 'carrier', 'KT', env);
  assert.deepEqual([L.lacking(list, env), texts(list, APPLE1, env)], [null, '글에 SKT가 적혀 있어요. 통신사가 맞나요?']);
  const odd = read(sheet('알뜰', '알뜰'));
  L.setHead(odd, 'carrier', 'LG U+', env);
  assert.doesNotMatch(texts(odd, APPLE1, env), /적혀 있어요/, '모르는 말이라 고른 것이 답이에요');
  // 새로 고쳐도 묻고 있던 것이 남아요. 같은 번호를 통신사까지 적어 다시 붙이면 그것이 답이에요
  const again = L.unpack(L.pack(read(Object.keys(asks)[0]), '나'), '나');
  assert.match(L.lacking(again, env).text, /글에 SKT가/);
  L.addRead(again, L.readLong(`UIP17PR-256 실버 ${APPLE1} KT\nUIP17PR-256 실버 ${APPLE2} KT`, opt), 'paste', env);
  assert.deepEqual([L.lacking(again, env), texts(again, APPLE1, env)], [null, '이 거래처는 지금까지 늘 LG U+였어요']);
});

test('carrier: 글에 적힌 통신사가 거래처의 평소와 같거나, 상호 · 다른 폰의 것이면 묻지 않고 채워요', () => {
  const LGU = { supplier_id: 3, name: '가온시험', default_carrier: 'LG U+', default_auto: true, usual_carrier: 'LG U+' };
  const env = { ...ENV, suppliers: [...ENV.suppliers, LGU, { supplier_id: 4, name: 'SK 가상유통', default_carrier: 'LG U+', default_auto: true, usual_carrier: 'LG U+' }] };
  const opt = { suppliers: env.suppliers.map(s => s.name), places: OPT.places };
  const read = (text, e = env) => {
    const list = L.newList();
    L.defaults(list, e);
    L.addRead(list, L.readLong(text, opt), 'paste', e);
    look(list, r => (r.name ? { model: SILVER, how: 'name' } : {}));
    return list.rows.map(r => [L.carrierOfRow(list, r, e), L.notesOf(list, r, e).filter(t => /적혀 있어요|짐작/.test(t.text)).length]);
  };
  const one = `UIP17PR-256 실버 ${APPLE1}`;
  const sheet = (...cells) => `거래처\t모델명\t일련번호\t통신사\n${cells.map((c, i) => `가온시험\tUIP17PR-256 실버\t${[APPLE1, APPLE2][i]}\t${c}`).join('\n')}`;
  const LG = [['LG U+', 0]];
  assert.deepEqual(read(`거래처: 가온시험\n오늘 LG U+로 한 대 보내드려요\n${one}`), LG);
  assert.deepEqual(read(`거래처: 가온시험\n유플러스 한 대요\n${one}`), LG);
  assert.deepEqual(read(`거래처: SK 가상유통\n${one}`), LG);
  assert.deepEqual(read(`SK가상유통입니다\n${one}`, { ...env, last: { supplier_id: 4, carrier: null, method: null } }), LG);
  assert.deepEqual(read(sheet('-', '')), [...LG, ...LG]);
  assert.deepEqual(read(sheet('없음', '#N/A')), [...LG, ...LG]);
  // 한 대에만 적은 통신사는 그 폰의 것이에요. 번호를 못 읽은 줄의 것도 그 줄의 것이에요
  assert.deepEqual(read(`거래처: 가온시험\nUIP17PR-256 실버 ${APPLE2} SKT\n${one}`), [['SKT', 0], ['LG U+', 0]]);
  assert.deepEqual(read(`거래처: 가온시험\nUIP17PR-256 실버 QW3RT5YU KT\n${one}`), LG);
  assert.deepEqual(read(sheet('SKT/KT', '-')), [['', 1], ['LG U+', 0]]);
  // 뒤 폰의 제목인 통신사는 그 폰들의 것이고, 앞의 말은 그래도 물어요
  assert.deepEqual(read(`거래처: 가온시험\n${one}\nSKT\nUIP17PR-256 실버 ${APPLE2}`), [['LG U+', 0], ['SKT', 0]]);
  assert.deepEqual(read(`거래처: 가온시험\n오늘 SKT로 두 대 보내드려요\n${one}\nSKT\nUIP17PR-256 실버 ${APPLE2}`), [['', 1], ['SKT', 0]]);
  // 통신사 이야기가 아닌 말 · 빈 이름표 · 머리말
  for (const t of ['알뜰하게 한 대 보내드려요', '통신사 :', '올레드 화면이에요', '거래처 모델명 일련번호 통신사 입고가']) assert.deepEqual(read(`거래처: 가온시험\n${t}\n${one}`), LG, t);
  // 처음 보는 거래처라도 글의 통신사와 모델의 평소가 같으면 짐작이 아니에요
  const model = L.newList();
  L.addRead(model, L.readLong(`거래처: 마루시험\n이번 건은 KT예요\n${one}`, opt), 'paste', ENV);
  look(model, () => ({ model: { ...SILVER, usual_carrier: 'KT' }, how: 'name' }));
  assert.deepEqual([L.carrierOfRow(model, model.rows[0], ENV), L.notesOf(model, model.rows[0], ENV)], ['KT', []]);
  // 글은 읽었는데 서버의 통신사 목록에 없는 것도 말없이 다른 것으로 채우지 않아요
  const few = { ...env, carriers: ['SKT', 'LG U+'] };
  assert.deepEqual(read(`거래처: 가온시험\n${one} KT`, few), [['', 1]]);
});

test('carrier: 합친 통신사 칸의 SKT/KT · 알뜰은 그 아래 줄들의 말이기도 해요. 첫 줄만 묻고 나머지를 말없이 평소로 넣지 않아요', () => {
  const env = { ...ENV, suppliers: [{ supplier_id: 3, name: '가온시험', default_carrier: 'LG U+', default_auto: true, usual_carrier: 'LG U+', usual_how: 'all' }] };
  const read = (...cells) => {
    const list = L.newList();
    L.defaults(list, env);
    const text = `거래처\t통신사\t모델\t일련번호\n${cells.map((c, i) => `${i ? '' : '가온시험'}\t${c}\tUIP17PR-256 실버\t${[APPLE1, APPLE2, APPLE3][i]}`).join('\n')}`;
    L.addRead(list, L.readLong(text, { suppliers: ['가온시험'], places: [] }), 'paste', env);
    look(list, () => ({ model: SILVER, how: 'name' }));
    const at = () => list.rows.map(r => L.carrierOfRow(list, r, env));
    const asked = () => list.rows.map(r => (/글에 (.+) 적혀 있어요\. 통신사를 골라 주세요/.exec(texts(list, r.number, env)) || [])[1] || '');
    return { list, at, asked };
  };
  for (const [cell, what] of [['SKT/KT', 'SKT · KT가'], ['알뜰', "'알뜰'이"], ['3사 공용', "'3사 공용'이"], ['유심만', "'유심만'이"]]) {
    const { list, at, asked } = read(cell, '', '');
    assert.deepEqual([at(), asked()], [['', '', ''], [what, what, what]], cell);
    // 위에서 고르면 세 대가 모두 그것이에요
    const { filled } = L.setHead(list, 'carrier', 'KT', env);
    assert.deepEqual([at(), filled, L.lacking(list, env)], [['KT', 'KT', 'KT'], 0, null], cell);
  }
  // 제 칸에 통신사가 적힌 줄부터는 그것이에요. '-'는 합친 칸이 아니라 없다는 말이에요
  assert.deepEqual([read('SKT/KT', 'KT', '').at(), read('SKT', 'SKT/KT', '').at(), read('SKT/KT', '-', '').at()], [['', 'KT', 'KT'], ['SKT', '', ''], ['', 'LG U+', 'LG U+']]);
});

/** 거래처가 셋인 글: 가온시험은 평소 LG U+, 나래시험은 사람이 정한 기본이 SKT, 다솜시험은 평소 KT. */
const THREE = [['가온시험', 'LG U+', true], ['나래시험', 'SKT', false], ['다솜시험', 'KT', true]].map(([name, c, auto], i) => ({ supplier_id: 11 + i, name, default_carrier: c, ...(auto ? { default_auto: true, usual_how: 'all' } : {}), usual_carrier: c }));
const threeIn = (text, env = { ...ENV, suppliers: THREE }) => {
  const list = L.newList();
  L.defaults(list, env);
  L.addRead(list, L.readLong(text, { suppliers: THREE.map(s => s.name), places: [] }), 'paste', env);
  look(list, () => ({ model: SILVER, how: 'name' }));
  const at = () => list.rows.map(r => L.carrierOfRow(list, r, env));
  // 노란 글의 통신사 말: 비워 두고 물으면 '골라', 채운 채 물으면 '맞나요'
  const said = () => list.rows.map(r => (/글에 .+ 적혀 있어요\. 통신사(?:를 골라|가 맞나요)/.exec(texts(list, r.number, env)) || [''])[0].replace(/통신사[를가] /, ''));
  return { list, env, at, said };
};

test('carrier: 거래처마다 나눠 적은 글에서 번호 없는 줄의 통신사 말은 그 거래처의 폰만 물어요. 다른 거래처의 폰은 비우지 않아요', () => {
  const [a, b, c] = [APPLE1, APPLE2, APPLE3].map(n => `UIP17PR-256 실버 ${n}`);
  const KT = '글에 KT가 적혀 있어요. 골라';
  const cases = [
    [`가온시험\n${a}\n${b}\n\n나래시험\n이번 건은 KT로 넣어 주세요\n${c}`, ['LG U+', 'LG U+', ''], ['', '', KT]],
    [`거래처: 가온시험\n${a}\n${b}\n거래처: 나래시험\n이번 건은 KT로 넣어 주세요\n${c}`, ['LG U+', 'LG U+', ''], ['', '', KT]],
    [`가온시험\n이번 건은 KT로 넣어 주세요\n${a}\n${b}\n\n나래시험\n${c}`, ['', '', 'SKT'], [KT, KT, '']],
    [`가온시험\n${a}\n${b}\n\n나래시험\n${c}\n이건 KT예요 확인 부탁드려요`, ['LG U+', 'LG U+', ''], ['', '', KT]],
    // 모두의 이야기면 모두에게 물어요. 어느 거래처의 구역인지 모르는 말도요
    [`가온시험\n${a}\n${b}\n\n나래시험\n${c}\n전부 KT로 넣어 주세요`, ['', '', ''], [KT, KT, KT]],
    [`거래처\t모델\t일련번호\n가온시험\tUIP17PR-256 실버\t${APPLE1}\n다솜시험\tUIP17PR-256 실버\t${APPLE2}\n나래시험\tUIP17PR-256 실버\t${APPLE3}\n이번 건은 KT로 넣어 주세요`, ['', 'KT', ''], [KT, '', KT]],
    [`거래처\t모델\t일련번호\n가온시험\tUIP17PR-256 실버\t${APPLE1}\n가온시험\tUIP17PR-256 실버\t${APPLE2}\n나래시험\tUIP17PR-256 실버\t${APPLE3}\n나래시험만 KT 확인 부탁드립니다`, ['LG U+', 'LG U+', ''], ['', '', KT]],
  ];
  for (const [text, want, said] of cases) {
    const t = threeIn(text);
    assert.deepEqual([t.at(), t.said()], [want, said], text);
  }
  // 화면이 시키는 대로 위에서 골라도 맞던 폰은 그대로예요
  const { list, env, at } = threeIn(cases[0][0]);
  const { filled } = L.setHead(list, 'carrier', 'KT', env);
  assert.deepEqual([at(), filled], [['LG U+', 'LG U+', 'KT'], 1]);
});

test('carrier: 거래처가 여럿인 시트의 제목 줄 · 합계 줄에 통신사가 여럿 적혔으면, 그 안에 있는 평소 통신사는 채운 채로 맞는지만 물어요', () => {
  const NUMBERS = [APPLE1, APPLE2, APPLE3, 'GPTEST0003', 'GPTEST0004', 'GPTEST0005'];
  const rows = THREE.map(({ name }, k) => [0, 1].map(i => `${name}\tUIP17PR-256 실버\t${NUMBERS[k * 2 + i]}`));
  const sheet = (top, a, b, c, end = '') => [top, '거래처\t모델\t일련번호', ...rows[0], a, ...rows[1], b, ...rows[2], c, end].filter(Boolean).join('\n');
  const usual = ['LG U+', 'LG U+', 'SKT', 'SKT', 'KT', 'KT'];
  const all = Array(6).fill('글에 SKT · KT · LG U+가 적혀 있어요. 맞나요');
  assert.deepEqual([threeIn(sheet('', '', '', 'SKT 2대 KT 2대 LG 2대')).at(), threeIn(sheet('', '', '', 'SKT 2대 KT 2대 LG 2대')).said()], [usual, all]);
  assert.deepEqual([threeIn(sheet('12월 3일 입고 (SKT/KT/LG)', '', '', '')).at(), threeIn(sheet('12월 3일 입고 (SKT/KT/LG)', '', '', '')).said()], [usual, all]);
  const sums = threeIn(sheet('', '소계\tLG 2대\t', '소계\tSKT 2대\t', '소계\tKT 2대\t'));
  assert.deepEqual([sums.at(), sums.said()], [usual, Array(6).fill('글에 LG U+ · SKT · KT가 적혀 있어요. 맞나요')]);
  // 거래처 이름까지 적힌 소계는 그 거래처의 말이라 물을 것이 없어요
  const named = threeIn(sheet('', '가온시험 소계\tLG 2대\t', '나래시험 소계\tSKT 2대\t', '다솜시험 소계\tKT 2대\t'));
  assert.deepEqual([named.at(), named.said()], [usual, Array(6).fill('')]);
  const odd = threeIn(sheet('', '가온시험 소계\tKT 2대\t', '나래시험 소계\tSKT 2대\t', '다솜시험 소계\tKT 2대\t', '합계\tSKT 2대 KT 4대\t'));
  assert.deepEqual([odd.at(), odd.said()], [['', '', 'SKT', 'SKT', 'KT', 'KT'], ['글에 KT가 적혀 있어요. 골라', '글에 KT가 적혀 있어요. 골라', '', '', '', '']]);
  // 소계와 글 전체의 말이 어긋나면 말없이 넘기지 않아요
  const clash = threeIn(sheet('', '가온시험 소계\tLG 2대\t', '', '', '모두 KT로 넣어 주세요'));
  assert.deepEqual([clash.at(), clash.said()[0]], [['', '', '', '', 'KT', 'KT'], '글에 LG U+ · KT가 적혀 있어요. 골라']);
  // 적힌 통신사들 가운데 채울 것이 없거나 무슨 통신사인지 모르는 말이면 지금처럼 비우고 물어요
  assert.deepEqual(threeIn(sheet('', '', '', 'SKT 4대 KT 2대')).at(), ['', '', 'SKT', 'SKT', 'KT', 'KT']);
  assert.deepEqual(threeIn(sheet('3사 공용 재고', '', '', '')).at(), Array(6).fill(''));
  // 새로 고쳐도, 같은 글을 다시 붙여도, 붙인 것을 되돌려도 그대로예요. 하나를 고르면 그것이 답이에요
  const { list, env, at, said } = threeIn(sheet('', '', '', 'SKT 2대 KT 2대 LG 2대'));
  const again = L.unpack(L.pack(list, '나'), '나');
  assert.deepEqual(again.rows.map(r => L.carrierOfRow(again, r, env)), usual);
  const read = L.readLong(sheet('', '', '', 'SKT 2대 KT 2대 LG 2대'), { suppliers: THREE.map(s => s.name), places: [] });
  assert.deepEqual(L.addRead(list, read, 'paste', env).filled, []);
  const kt = L.readLong(`가온시험\nUIP17PR-256 실버 ${APPLE1}\nSKT 1대 KT 1대`, { suppliers: THREE.map(s => s.name), places: [] });
  const { token } = L.track(list, () => L.addRead(list, kt, 'paste', env));
  assert.deepEqual([at()[0], said()[0]], ['', '글에 SKT · KT가 적혀 있어요. 골라'], '한 거래처뿐인 글의 말은 그 폰의 말이에요');
  L.undo(list, token);
  assert.deepEqual([at(), said()], [usual, all]);
  L.setRow(list, list.rows[0].id, 'carrier', 'LG U+');
  assert.deepEqual([at()[0], said()[0]], ['LG U+', '']);
});

test('carrier: 이름표 한 줄에 통신사가 둘이면 읽개가 고른 하나를 모든 폰에 말없이 넣지 않고 물어요', () => {
  const [a, b, c] = [APPLE1, APPLE2, APPLE3].map(n => `UIP17PR-256 실버 ${n}`);
  const ask = what => `글에 ${what} 적혀 있어요. 골라`;
  const cases = [
    [`거래처: 다솜시험\n통신사: SKT, KT\n${a}\n${b}\n${c}`, ['', '', ''], Array(3).fill(ask('SKT · KT가'))],
    [`거래처: 나래시험\n통신사: KT 1대, SKT 1대\n${a}\n${b}`, ['', ''], Array(2).fill(ask('KT · SKT가'))],
    [`거래처: 나래시험\n통신사: KT 아니고 SKT\n${a}\n${b}`, ['', ''], Array(2).fill(ask('KT · SKT가'))],
    [`거래처: 다솜시험\n${a}\n${b}\n${c}\n통신사: SKT, KT`, ['', '', ''], Array(3).fill(ask('SKT · KT가'))],
    [`모델: UIP17PR-256 실버 일련번호: ${APPLE1} 통신사: SKT, KT`, [''], [ask('SKT · KT가')]],
    // 제 줄이나 다른 이름표로 정해진 폰은 그대로예요
    [`거래처: 다솜시험\n통신사: SKT, KT\n${a} KT\n${b}`, ['KT', ''], ['', ask('SKT · KT가')]],
    [`거래처: 다솜시험\n통신사: SKT, KT\n${a}\n통신사: LG\n${b}\n${c}`, ['', 'LG U+', 'LG U+'], [ask('SKT · KT가'), '', '']],
    [`통신사: SKT, KT\n거래처\t모델\t일련번호\t통신사\n다솜시험\tUIP17PR-256 실버\t${APPLE1}\tSKT\n\tUIP17PR-256 실버\t${APPLE2}\t\n\tUIP17PR-256 실버\t${APPLE3}\tKT`, ['SKT', 'SKT', 'KT'], ['', '', '']],
    [`모델: UIP17PR-256 실버\n일련번호: ${APPLE1}\n통신사: SKT, KT\n\n모델: UIP17PR-256 실버\n일련번호: ${APPLE2}\n통신사: KT`, ['', 'KT'], [ask('SKT · KT가'), '']],
    // 하나만 적힌 이름표는 그것이에요. 다른 이름표의 값은 통신사가 아니에요
    [`거래처: 다솜시험\n통신사: SKT 비고: KT 번이\n${a}\n${b}`, ['SKT', 'SKT'], ['', '']],
    [`거래처: 다솜시험\n통신사: SKT / 매장: 가상1호점\n${a}\n${b}`, ['SKT', 'SKT'], ['', '']],
    [`거래처: 가온시험\n통신사: LG U+ (유플러스) 2대\n${a}\n${b}`, ['LG U+', 'LG U+'], ['', '']],
  ];
  for (const [text, want, said] of cases) {
    const t = threeIn(text);
    assert.deepEqual([t.at(), t.said()], [want, said], text);
  }
  // 두 대에 차례대로 나눠 붙은 것은 괜찮아요. 하나로 모이지만 않으면 돼요
  const two = threeIn(`거래처: 다솜시험\n통신사: SKT, KT\n${a}\n${b}`).at();
  assert.ok(['["",""]', '["SKT","KT"]'].includes(JSON.stringify(two)), JSON.stringify(two));
});

test('carrier: 통신사가 확인 중이거나 섞였거나 바뀌었다는 말도 말없이 넘기지 않고 물어요', () => {
  const two = `UIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}`;
  const asks = {
    '통신사 확인 중이에요': "'통신사 확인 중이에요'가",
    '통신사 섞여 있어요': "'통신사 섞여 있어요'가",
    '이번에는 통신사 바뀌었어요': "'통신사 바뀌었어요'가",
    '통신사는 나중에 알려드릴게요': "'통신사는 나중에'가",
    '이통사 확인 바랍니다': "'이통사 확인 바랍니다'가",
    '통신사 무관': "'통신사 무관'이",
    '통신사확인중': "'통신사확인중'이",
  };
  for (const [line, what] of Object.entries(asks)) {
    for (const text of [`가온시험\n${two}\n${line}`, `거래처: 가온시험\n${line}\n${two}`]) {
      const t = threeIn(text);
      assert.deepEqual([t.at(), t.said()], [['', ''], Array(2).fill(`글에 ${what} 적혀 있어요. 골라`)], text);
    }
  }
  // 고르면 그것이 답이에요
  const { list, env, at, said } = threeIn(`가온시험\n${two}\n통신사 섞여 있어요`);
  L.setHead(list, 'carrier', 'KT', env);
  assert.deepEqual([at(), said()], [['KT', 'KT'], ['', '']]);
  // 늘 같다는 말 · 빈 이름표 · 머리말 · 상호는 물을 것이 아니에요. 통신사가 적힌 폰도요
  for (const line of ['통신사는 지난번과 같아요', '통신사 동일', '통신사', '통신사 :', '거래처 모델명 일련번호 통신사 입고가', '번호 통신사', '통신사랑시험에서 보내드려요', '가상통신사에서 보내드려요']) {
    const t = threeIn(`거래처: 가온시험\n${line}\n${two}`);
    assert.deepEqual([t.at(), t.said()], [['LG U+', 'LG U+'], ['', '']], line);
  }
  assert.equal(L.readLong(`거래처: 우리 통신사시험\n${two}\n우리 통신사시험 입고분이에요`, { suppliers: ['우리 통신사시험'], places: [] }).rows.some(r => r.heard), false);
  assert.deepEqual(threeIn(`거래처: 가온시험\n통신사 확인했어요\n${two.replace('\n', ' KT\n')} SKT`).at(), ['KT', 'SKT']);
});

test('carrier: 줄에 못 붙인 통신사 말도 손님 값은 안 남기고, 한도를 넘는 긴 글에서도 그 폰에만 붙어요', () => {
  const env = { ...ENV, suppliers: [{ supplier_id: 3, name: '가온시험', default_carrier: 'LG U+', default_auto: true, usual_carrier: 'LG U+' }] };
  const kept = JSON.stringify(L.keepable(`거래처: 가온시험\n통신사: 010-1234-5678 900101-1234567 가나다라마바사아자차카타파하\nUIP17PR-256 실버 ${APPLE1}`, false));
  assert.doesNotMatch(kept, /1234-5678|900101|타파하/);
  const no = i => `GP${String(i).padStart(4, '0')}TEST`;
  const text = `거래처\t모델명\t일련번호\t통신사\n${Array.from({ length: 620 }, (_, i) => `가온시험\tUIP17PR-256 실버\t${no(i)}\t${i === 3 || i === 610 ? '알뜰' : '-'}`).join('\n')}`;
  const list = L.newList();
  L.addRead(list, L.readLong(text, { suppliers: ['가온시험'], places: [] }), 'paste', env);
  assert.equal(list.rows.length, 620);
  assert.deepEqual(list.rows.filter(r => !L.carrierOfRow(list, r, env)).map(r => r.number), [no(3), no(610)]);
});

test('carrier: 서버 목록에 없는 통신사는 비워 두고 고르게 해요', () => {
  const env = { ...ENV, suppliers: [], carriers: ['SKT', 'LGU+'] };
  const list = L.newList();
  paste(list, `UIP17PR-256 실버 ${APPLE1} LG U+\nUIP17PR-256 실버 ${APPLE2} KT`, env);
  assert.deepEqual(list.rows.map(r => L.carrierOfRow(list, r, env)), ['LGU+', '']);
});

test('place: 개통실은 글의 매장을 쓰고, 직원은 오늘 근무 매장 그대로 두고 알려만 줘요', () => {
  const text = `매장: 가상2호점\nUIP17PR-256 실버 ${APPLE1}`;
  const list = L.newList();
  L.defaults(list, ENV);
  assert.equal(list.head.place, 1);
  paste(list, text);
  assert.equal(L.placeOf(list, list.rows[0], ENV), 2);
  const mine = L.newList();
  L.defaults(mine, STAFF);
  paste(mine, text, STAFF);
  assert.equal(L.placeOf(mine, mine.rows[0], STAFF), 1);
  const said = () => L.tipsOf(mine, three).map(t => t.text);
  const three = { ...STAFF, places: [...STAFF.places, { place_id: 3, name: '가상3호점' }] };
  assert.deepEqual(said(), ['글에 적힌 매장: 가상2호점. 오늘 근무 매장으로 넣어요']);
  // 매장을 바꾸면 말도 따라 바뀌고, 글에 적힌 매장으로 바꾸면 없어져요
  L.setHead(mine, 'place', 3, three);
  assert.deepEqual(said(), ['글에 적힌 매장: 가상2호점. 가상3호점(으)로 넣어요']);
  L.setHead(mine, 'place', 2, three);
  assert.deepEqual(said(), []);
  L.setHead(mine, 'place', null, three);
  assert.deepEqual(said(), ['글에 적힌 매장: 가상2호점. 오늘 근무 매장으로 넣어요']);
  // 개통실: 목록에 없는 매장이면 알려요
  const far = L.newList();
  paste(far, `매장: 없는매장\nUIP17PR-256 실버 ${APPLE1}`);
  assert.deepEqual(far.tips.map(t => t.text), ['글에 적힌 매장이 목록에 없어요: 없는매장']);
});

test('shops: 한 줄에 매장이 둘이면 매장은 비워 두고, 말없이 넣지 않게 노란 글로 말해요', () => {
  const said = (names, n = '둘') => `매장이 ${n} 적혀 있어요: ${names}. 위 칸에서 고르고, 나눠 갈 폰은 따로 붙여 주세요`, two = said('가상1호점 · 가상2호점');
  const into = (text, env = ENV) => {
    const list = L.newList();
    L.defaults(list, env);
    const out = L.addRead(list, readStock(text, { ...OPT, places: env.places.map(p => p.name) }), 'paste', env);
    return [L.tipsOf(list, env).map(t => t.text), out.warn, list.rows.map(r => L.placeOf(list, r, env))];
  };
  const phones = `UIP17PR-256 실버\n${APPLE1}\n${APPLE2}`, three = { ...ENV, places: [...ENV.places, { place_id: 3, name: '가상3호점' }] };
  for (const line of ['가상1호점 1대 + 가상2호점 1대', '가상1호점/가상2호점', '매장: 가상1호점 · 가상2호점', '가상1호점과 가상2호점', '가상1호점에 1대 가상2호점에 1대', '가상1호점, 가상2호점으로 보냈습니다', '가상1호점으로 1대, 가상2호점 1대', '<가상1호점> 가상2호점']) assert.deepEqual(into(`${line}\n${phones}`), [[two], [two], [1, 1]], line);
  assert.deepEqual(into(`가상2호점/가상1호점\n${phones}`, STAFF), [[said('가상2호점 · 가상1호점')], [said('가상2호점 · 가상1호점')], [1, 1]]);
  assert.deepEqual(into(`가상1호점/가상2호점/가상3호점\n${phones}`, three)[0], [said('가상1호점 · 가상2호점 · 가상3호점', '여럿')]);
  // 아래 폰마다 매장이 따로 적혔으면 그 매장이고 말하지 않아요
  assert.deepEqual(into(`가상1호점 1대 + 가상2호점 1대\n가상1호점\nUIP17PR-256 실버 ${APPLE1}\n가상2호점\nUIP17PR-256 실버 ${APPLE2}`), [[], [], [1, 2]]);
});

test('unplaced: 글에 적은 매장이 어느 폰의 것인지 모르면, 말없이 기본 매장으로 넣지 않고 노란 글로 말해요', () => {
  const into = (text, env = ENV) => {
    const list = L.newList();
    L.defaults(list, env);
    const out = L.addRead(list, readStock(text, { ...OPT, places: env.places.map(p => p.name) }), 'paste', env);
    return [L.tipsOf(list, env).map(t => t.text), out.warn, list.rows.map(r => L.placeOf(list, r, env))];
  };
  const phones = `UIP17PR-256 실버\n${APPLE1}\n${APPLE2}`, said = "글에 매장 '가상2호점'이 적혀 있는데 어느 폰의 매장인지 몰라서 안 넣었어요. 매장을 확인해 주세요";
  for (const line of ['가상2호점 사장님 물건 보냅니다', '가상2호점 \u2192 가상거래처']) for (const env of [ENV, STAFF]) assert.deepEqual(into(`${line}\n${phones}`, env), [[said], [said], [1, 1]], line);
  // 폰이 들어가는 매장이면 말할 것이 없어요. 받침이 없는 이름은 '가'예요
  assert.deepEqual(into(`가상1호점 사장님 물건 보냅니다\n${phones}`), [[], [], [1, 1]]);
  assert.deepEqual(into(`가상나루 사장님 물건 보냅니다\n${phones}`, { ...ENV, places: [...ENV.places, { place_id: 3, name: '가상나루' }] })[0], ["글에 매장 '가상나루'가 적혀 있는데 어느 폰의 매장인지 몰라서 안 넣었어요. 매장을 확인해 주세요"]);
});

test("place: 매장 칸이나 줄에 '점 · 지점 · 매장'을 붙이거나 빼고 적어도 하나에만 맞으면 그 매장이고, 둘에 맞으면 비워 두고 말해요", () => {
  const into = (text, env = ENV) => {
    const list = L.newList(), opt = { ...OPT, places: env.places.map(p => p.name) };
    const { warn } = L.addRead(list, L.readLong(text, opt), 'paste', env);
    return [list.rows.map(r => L.placeOf(list, r, env)), list.tips.map(t => t.text), warn];
  };
  const column = said => `일련번호\t매장\n${APPLE1}\t${said}`;
  for (const said of ['가상2호점', '가상2호', '가상2호 매장', '가상2호지점']) for (const text of [column(said), `가상거래처 ${said}\n${APPLE1}`, `매장: ${said}\n${APPLE1}`]) assert.deepEqual(into(text), [[2], [], []], text);
  // 직원에게는 넣는 매장과 다를 때만 말해요
  const staff = { ...STAFF, work: { ...STAFF.work, place_id: 2, place_name: '가상2호점' } };
  assert.deepEqual(into(column('가상2호'), staff), [[2], [], []]);
  const both = { ...ENV, places: [...ENV.places, { place_id: 3, name: '가상2호 매장' }] };
  assert.deepEqual(into(column('가상2호'), both), [[null], ['글에 적힌 매장이 목록에 없어요: 가상2호'], ['매장이 목록에 없어요: 가상2호']]);
  assert.deepEqual([into(column('가상2호점'), both)[0], into(column('가상2호매장'), both)[0]], [[2], [3]]);
  // 읽개를 안 거친 매장 글도 같은 견줌이에요
  const list = L.newList();
  L.addUnits(list, [{ brand: 'apple', number: APPLE1, place: '가상2호' }], 'paste', ENV);
  assert.equal(list.rows[0].place, 2);
});

test('said_cost: 글에 입고가라고 적은 금액은 그 번호의 폰에 넣고, 어느 폰의 것인지 모르면 말해요', () => {
  const read = (text, env = ENV) => {
    const list = L.newList();
    const r = L.addRead(list, L.readLong(text, OPT), 'paste', env);
    return { costs: list.rows.map(x => [x.number, x.cost]), tips: list.tips.map(t => t.text), warn: r.warn };
  };
  const [NONE, MAYBE] = [n => `글에 적힌 입고가 ${n}개는 어느 폰의 것인지 몰라서 안 넣었어요. [확인 대기]에서 적어 주세요`,
    n => `번호 곁의 금액 ${n}개는 입고가인지 몰라서 안 넣었어요. 입고가면 [확인 대기]에서 적어 주세요`];
  // 번호와 한 줄에 적은 입고가
  for (const said of ['입고가 950,000원', '입고가 95만', '매입가: 950000', '원가 95만원']) assert.deepEqual(read(`UIP17PR-256 실버 ${APPLE1} SKT ${said}`), { costs: [[APPLE1, 950000]], tips: [], warn: [] }, said);
  assert.deepEqual(read(`UIP17PR-256 실버 ${APPLE1} 입고가 95만\nUIP17PR-256 블랙 ${APPLE2} 입고가 97만`).costs, [[APPLE1, 950000], [APPLE2, 970000]]);
  // 용량 · 대수 · 전화 · 쉼표를 찍은 번호는 금액이 아니에요
  for (const t of ['S26 256 블랙\n1234567', 'S26 256 블랙 3대\n1234567 SKT\n1234568 SKT\n1234569 SKT', 'S26 울트라 512 티타늄 1234567', 'S26 256 블랙 1,234,567', '문의 010-1234-5678\nS26 256 블랙 1234567 12/4 입고']) assert.deepEqual(read(t), { costs: read(t).costs, tips: [], warn: [] }, t);
  // 모델 줄이나 따로 한 줄에 적은 것은 한 대 값인지 몰라서 안 넣고 말해요
  assert.deepEqual(read(`UIP17PR-256 실버 입고가 95만\n${APPLE1}\n${APPLE2}`), { costs: [[APPLE1, null], [APPLE2, null]], tips: [NONE(1)], warn: ['입고가는 안 넣은 것이 있어요'] });
  assert.deepEqual(read(`모델: UIP17PR-256 실버\n일련번호: ${APPLE1}\n입고가: 950,000`).tips, [NONE(1)]);
  assert.deepEqual(read(`UIP17PR-256 실버 ${APPLE1} ${APPLE2} 입고가 95만`), { costs: [[APPLE1, null], [APPLE2, null]], tips: [NONE(1)], warn: ['입고가는 안 넣은 것이 있어요'] });
  assert.deepEqual(read(`UIP17PR-256 실버 ${APPLE1} 입고가 95만에서 93만`), { costs: [[APPLE1, null]], tips: ['입고가 1개는 안 넣었어요. 금액이 바뀐다는 말이 있어서 넣지 않았어요(95만에서). 입고가 하나만 남기고 붙여 주세요'], warn: ['입고가는 안 넣은 것이 있어요'] });
  assert.deepEqual(read(`UIP17PR-256 실버 ${APPLE1} 원가 95 급함`), { costs: [[APPLE1, null]], tips: ['입고가 1개는 안 넣었어요. 입고가로 보기에는 너무 작아요(95원). 125만처럼 단위까지 적어 붙여 주세요'], warn: ['입고가는 안 넣은 것이 있어요'] });
  // 입고가라는 말이 없는 금액은 묻지 않고 넣지 않아요. 출고가 · 판매가라고 적었으면 말할 것도 없어요
  assert.deepEqual(read(`UIP17PR-256 실버\n${APPLE1} 950,000원`), { costs: [[APPLE1, null]], tips: [MAYBE(1)], warn: ['입고가는 안 넣은 것이 있어요'] });
  assert.deepEqual(read(`UIP17PR-256 실버 ${APPLE1} 95만\nUIP17PR-256 실버 ${APPLE2} 95만`).tips, [MAYBE(2)]);
  for (const said of ['출고가 1,155,000', '판매가 95만', '공시지원금 50만', '', '10만원 추가금']) assert.deepEqual(read(`UIP17PR-256 실버 ${APPLE1} ${said}`).costs, [[APPLE1, null]], said);
  for (const said of ['출고가 1,155,000', '판매가 95만', '공시지원금 50만', '']) assert.deepEqual(read(`UIP17PR-256 실버 ${APPLE1} ${said}`).tips, [], said);
  // 머리줄이 있는 시트는 전처럼 칸으로 읽어요. 직원의 글이면 넣지 않아요
  const sheet = `모델명\t일련번호\t출고가\t입고가\nUIP17PR-256 실버\t${APPLE1}\t1,155,000\t950,000`;
  assert.deepEqual(read(sheet), { costs: [[APPLE1, 950000]], tips: [], warn: [] });
  for (const text of [`UIP17PR-256 실버 ${APPLE1} 입고가 95만`, `UIP17PR-256 실버 입고가 95만\n${APPLE1}`]) assert.deepEqual(read(text, STAFF), { costs: [[APPLE1, null]], tips: [], warn: ['입고가는 개통실이 넣어요. 빼고 읽었어요'] }, text);
});

test('sheet_cost: 부가세가 빠졌거나 어느 칸이 입고가인지 모르는 시트의 금액은 넣지 않고 까닭을 말해요', () => {
  const read = (text, env = ENV) => {
    const list = L.newList();
    const r = L.addRead(list, L.readLong(text, OPT), 'paste', env);
    return { costs: list.rows.map(x => x.cost), tips: list.tips.map(t => t.text), warn: r.warn };
  };
  const LESS = "'부가세 별도' 같은 말이 있어서 입고가인지 알 수 없어요. 입고가가 맞으면 그 말을 빼고 붙여 주세요";
  const TOLD = ['입고가는 안 넣은 것이 있어요'], none = (n, why) => ({ costs: Array(2).fill(null), tips: [`입고가 ${n}개는 안 넣었어요. ${why}`], warn: TOLD });
  const [A, B] = [APPLE1, APPLE2], M = 'UIP17PR-256 실버';
  const sheet = (heads, a, b, more = '') => `모델명\t일련번호\t${heads}\n${M}\t${A}\t${a}\n${M}\t${B}\t${b}${more}`;
  // 머리줄 · 비고 · 표 위아래에 적은 '별도'
  for (const heads of ['입고가(VAT별도)', '매입가(부가세 제외)', '입고가 (VAT 별도)', '단가(부가세별도)']) assert.deepEqual(read(sheet(heads, '1100000', '1,100,000')).costs, [null, null], heads);
  assert.deepEqual(read(sheet('입고가\tVAT별도', '1100000\t', '1100000\t')), none(2, LESS));
  assert.deepEqual(read(sheet('입고가', '1100000', '1100000', '\n부가세 별도')), none(2, LESS));
  assert.deepEqual(read(`부가세 별도입니다\n\n${sheet('입고가', '1100000', '1100000')}`), none(2, LESS));
  assert.deepEqual(read(sheet('입고가\t비고', '1100000\tVAT별도', '1210000\t급함')), { costs: [null, 1210000], tips: [`입고가 1개는 안 넣었어요. ${LESS}`], warn: TOLD });
  // 부가세 칸의 X · 별도
  assert.deepEqual(read(sheet('입고가\t부가세 포함 여부', '1100000\tX', '1210000\tO')).costs, [null, 1210000]);
  assert.deepEqual(read(sheet('입고가\t부가세', '1100000\t별도', '1210000\t포함')).costs, [null, 1210000]);
  // 어느 칸이 입고가인지 모르는 표
  assert.deepEqual(read(sheet('입고가\tVAT포함가', '1100000\t1210000', '1100000\t1210000')), none(2, '입고가 칸이 여러 개라(입고가 · VAT포함가) 넣지 않았어요. 하나만 남기고 붙여 주세요'));
  assert.deepEqual(read(sheet('매입가\t부가세\t합계', '1000000\t100000\t1100000', '1000000\t100000\t1100000')).costs, [null, null]);
  // 쉼표로 나눈 표도 같아요
  assert.deepEqual(read(`모델명,일련번호,입고가(VAT별도)\n${M},${A},1100000\n${M},${B},1100000`).costs, [null, null]);
  // 부가세가 든 금액과 다른 금액의 '별도'는 전처럼 넣어요
  for (const [heads, more] of [['입고가(VAT포함)', ''], ['입고가\t출고가(VAT별도)', '\t1550000'], ['입고가\t부가세', '\t포함'], ['입고가\t비고', '\t부가세 포함'], ['입고가\t비고', '\t유심 별도'], ['입고가\t매입가', '\t1050000']]) {
    assert.deepEqual(read(sheet(heads, `1100000${more}`, `1210000${more}`)), { costs: [1100000, 1210000], tips: [], warn: [] }, `${heads}${more}`);
  }
  // 비고에 적은 입고가도 넣어요. 입고가 칸의 금액과 다르거나 얼마인지 모르면 안 넣고 까닭을 말해요
  assert.deepEqual(read(sheet('비고', '입고가 1,170,000', '급함 원가 117만')), { costs: [1170000, 1170000], tips: [], warn: [] });
  assert.deepEqual(read(sheet('입고가\t비고', '1100000\t입고가 1,100,000', '1210000\t원가 117만')), { costs: [1100000, null], tips: ['입고가 1개는 안 넣었어요. 금액이 여러 개라 넣지 않았어요. 입고가 하나만 남기고 붙여 주세요'], warn: TOLD });
  const SMALL = won => `입고가 1개는 안 넣었어요. 입고가로 보기에는 너무 작아요(${won}원). 125만처럼 단위까지 적어 붙여 주세요`;
  assert.deepEqual(read(sheet('비고', '원가 95 급함', '입고가 117')), { costs: [null, null], tips: [SMALL(95), SMALL(117)], warn: TOLD });
  assert.deepEqual(read(sheet('입고가', '155', '1210000')), { costs: [null, 1210000], tips: [SMALL(155)], warn: TOLD });
  for (const said of ['원가 12월 확정', '입고가 12/20 확인', '입고가 3대 같음', '원가 256GB 기준', '단가 10% 인하']) assert.deepEqual(read(sheet('비고', said, '')), { costs: [null, null], tips: [], warn: [] }, said);
  // 단위를 적은 표는 그 단위로, 무슨 돈인지 안 적은 금액은 세어서 말해요
  assert.deepEqual(read(sheet('입고가(만원)', '117', '121')).costs, [1170000, 1210000]);
  const OPEN = n => ({ costs: [null, null], tips: [`번호 곁의 금액 ${n}개는 입고가인지 몰라서 안 넣었어요. 입고가면 [확인 대기]에서 적어 주세요`], warn: TOLD });
  assert.deepEqual(read(sheet('공급가', '1170000', '1210000')), OPEN(2));
  assert.deepEqual(read(`${M}\t${A}\t1,170,000\n${M}\t${B}\t`), OPEN(1));
  assert.deepEqual(read(sheet('비고', '단가 95', '')), OPEN(1));
  // 머리줄 없이 복사한 표의 1170000처럼 쉼표도 만도 없는 금액도 세어요. 끝이 00인 갤럭시 번호 · 용량 · 날짜 · 송장 · 전화는 아니에요
  assert.deepEqual(read(`${M}\t${A}\t1170000\n${M}\t${B}\t1210000`), OPEN(2));
  assert.deepEqual(read(`${A}\t${M}\tKT\t85000\n${B}\t${M}\tKT\t`), OPEN(1));
  for (const more of ['256', '20261210', '261210', '123456789000', '01012345600', '1200', '']) assert.deepEqual(read(`${M}\t${A}\t${more}\n${M}\t${B}\t`), { costs: [null, null], tips: [], warn: [] }, more);
  assert.deepEqual(read(sheet('출고가', '1,550,000', '1,550,000')), { costs: [null, null], tips: [], warn: [] });
  // 까닭이 넷이 넘으면 셋만 말하고 나머지는 세요
  const many = read(`모델명\t일련번호\t입고가\n${['151', '152', '153', '154', '155'].map((won, i) => `${M}\tGPTEST000${i + 1}\t${won}`).join('\n')}`);
  assert.deepEqual(many.tips, [SMALL(151), SMALL(152), SMALL(153), '입고가 2개도 안 넣었어요. [확인 대기]에서 적어 주세요']);
  // 직원에게는 금액 이야기를 하지 않아요
  assert.deepEqual(read(sheet('입고가(VAT별도)', '1100000', '1100000'), STAFF), { costs: [null, null], tips: [], warn: ['입고가는 개통실이 넣어요. 빼고 읽었어요'] });
});

/** 붙인 글의 폰마다 {번호: 입고가}와 노란 글들. 돈이 맞는지 보는 시험들이 써요. */
const pricedBy = (text, env = ENV) => {
  const list = L.newList();
  const r = L.addRead(list, L.readLong(text, OPT), 'paste', env);
  return { costs: Object.fromEntries(list.rows.map(x => [x.number, x.cost])), tips: list.tips.map(t => t.text), warn: r.warn };
};

test('sheet_cost: 머리줄이 두 줄이라 입고가 칸이 갈라진 시트의 금액은 넣지 않고 말해요', () => {
  const [A, B] = ['7711201', '7711202'];
  // 윗줄은 매입금액인데 아랫줄은 공급가액 · 세액 · 합계: 첫 칸은 부가세를 뺀 금액이에요
  for (const [top, low, row] of [
    ['매입금액\t\t', '공급가액\t세액\t합계', '1,000,000\t100,000\t1,100,000'], ['단가\t', '출고가\t공급가', '1,550,000\t1,190,000'],
    ['단가\t', '출고\t입고', '1,550,000\t1,190,000'], ['입고가\t', '할인전\t할인후', '1,200,000\t1,150,000'], ['입고가\t', '정상\t실제', '1,200,000\t1,150,000'],
  ]) {
    const { costs, tips } = pricedBy(`모델명\t일련번호\t${top}\n\t\t${low}\nS26 울트라 256 블랙\t${A}\t${row}\nS26 울트라 256 블랙\t${B}\t${row}`);
    assert.deepEqual([costs, tips.length], [{ [A]: null, [B]: null }, 1], low);
    assert.match(tips[0], /^입고가 2개는 안 넣었어요\. 머리줄/, low);
  }
  // 아랫줄이 입고가 칸을 또렷이 말하면 그 칸이에요. 단위 · '부가세 포함' · 빈 줄은 두 줄 머리글이 아니에요
  for (const [top, low, row] of [
    ['금액\t금액', '입고가\t출고가', '1,190,000\t1,550,000'], ['금액\t', '출고가\t입고가', '1,550,000\t1,190,000'], ['단가\t', '출고가\t입고가', '1,550,000\t1,190,000'], ['입고가\t비고', '(원)\t', '1,190,000\t급함'],
    ['입고가\t비고', '(부가세 포함)\t', '1,190,000\t'], ['입고가\t비고', '원\t', '1,190,000\t'], ['단가\t비고', '입고가\t', '1,190,000\t'], ['입고가\t비고', '\t', '1,190,000\t'],
  ]) {
    assert.deepEqual(pricedBy(`모델명\t일련번호\t${top}\n\t\t${low}\nS26 울트라 256 블랙\t${A}\t${row}`), { costs: { [A]: 1190000 }, tips: [], warn: [] }, `${top} / ${low}`);
  }
  // 쪽마다 머리줄이 다시 나오는 시트 · 번호 칸이 빈 줄이 먼저 나오는 시트는 그대로예요
  const head = '모델명\t일련번호\t입고가', page = x => `S26 울트라 256 블랙\t${x}\t1,190,000`;
  assert.deepEqual(pricedBy([head, page(A), head, page(B)].join('\n')).costs, { [A]: 1190000, [B]: 1190000 });
  assert.deepEqual(pricedBy([head, head, page(A)].join('\n')).costs, { [A]: 1190000 });
  assert.deepEqual(pricedBy([head, '버즈\t\t미정', page(A)].join('\n')).costs, { [A]: 1190000 });
  // 읽개가 입고가 칸으로 아는 이름은 돈을 가르는 쪽도 알아요(모르면 멀쩡한 시트가 막혀요)
  for (const name of ['입고가', '입고 가격', '매입단가', '원가', '단가', '★입고가', '[입고가]', '※ 입고가 ※', "'입고가'", '입고가!', '입고가/비고', '#매입가', '입고가(원)', '입고가 (VAT포함)', '♥단가♥']) {
    assert.deepEqual(pricedBy(`모델명\t일련번호\t${name}\nS26 울트라 256 블랙\t${A}\t1,190,000`), { costs: { [A]: 1190000 }, tips: [], warn: [] }, name);
  }
});

test('sheet_cost: 돈의 까닭은 그 폰의 줄에서만 찾아요. 번호에 쉼표가 있어도, 다른 줄에 같은 숫자가 있어도요', () => {
  const M = 'S26 울트라 256 블랙', sheet = (heads, ...rows) => `모델명\t일련번호\t${heads}\n${rows.map(r => `${M}\t${r}`).join('\n')}`;
  // 시트가 번호에 쉼표를 찍은 칸
  for (const [heads, more] of [['입고가(VAT별도)', ''], ['입고가\t비고', '\tVAT별도'], ['입고가\t합계', '\t1,100,000'], ['입고가\t최종입고가', '\t950,000']]) {
    const got = pricedBy(sheet(heads, `7,711,202\t1,000,000${more}`));
    assert.deepEqual([got.costs, got.tips.length], [{ 7711202: null }, 1], heads);
  }
  assert.deepEqual(pricedBy(sheet('입고가\t비고', '7,711,202\t1,000,000\t급함')), { costs: { 7711202: 1000000 }, tips: [], warn: [] });
  // 금액이 빈 줄은 비어 있어야 해요: 다른 줄의 비고 · 긴 번호 · 금액 속의 같은 숫자를 그 폰의 것으로 읽지 않아요
  for (const [rows, want] of [
    [['7700211\t1,200,000\t7700212 교환품', '7700212\t\t'], { 7700211: 1200000, 7700212: null }], [['7700212\t\t', '7700211\t1,200,000\t7700212 교환품'], { 7700211: 1200000, 7700212: null }],
    [['1234567\t1,190,000\t', '0234567\t\t'], { 1234567: 1190000, '0234567': null }], [['7700211\t1000000\t', '0001000\t\t'], { 7700211: 1000000, '0001000': null }],
  ]) assert.deepEqual(pricedBy(sheet('입고가\t비고', ...rows)).costs, want, rows.join(' / '));
});

test('sheet_cost: 부가세를 뺐거나 할인 · 정정하기 전이거나 여러 대의 값인 금액은 넣지 않아요. 까닭이 같으면 노란 글은 한 줄이에요', () => {
  const M = 'S26 울트라 256 블랙', [A, B] = ['7711201', '7711202'];
  const sheet = (heads, a, b) => `모델명\t일련번호\t${heads}\n${M}\t${A}\t${a}\n${M}\t${B}\t${b}`;
  for (const [heads, a, b, why] of [
    ['입고가\t부가세', '1,000,000\t100,000', '1,000,000\t90,909', /부가세 칸이 입고가의 10%라/], ['입고가\t세액', '1000000\t별도', '1000000\t포함', /'부가세 별도' 같은 말/], ['입고가\t비고', '1000000\tv별도', '1000000\t', /'부가세 별도' 같은 말/],
    ['단가\t할인\t금액', '1,200,000\t50,000\t1,150,000', '1,000,000\t\t1,000,000', /할인하거나 정정한 금액이 따로 있어요\(할인 50,000원\)/], ['입고가\t정산가', '1200000\t1150000', '1000000\t', /정산가 1,150,000원/],
    ['입고가\t비고', '1200000\t115만으로 정정', '1000000\t출고가 155만으로 변경', /115만으로 정정/], ['입고가\t비고', '1200000\t5만 할인', '1000000\t색상 변경', /5만 할인/], ['입고가\t비고', '1200000\t입고가 115만', '1000000\t입고가 100만', /금액이 여러 개라/],
    ['수량\t매입금액', '2\t2380000', '1\t1000000', /수량이 2라서 한 대 값인지 알 수 없어요/],
  ]) {
    const got = pricedBy(sheet(heads, a, b));
    assert.deepEqual([got.costs, got.tips.length], [{ [A]: null, [B]: 1000000 }, 1], `${heads} ${a}`);
    assert.match(got.tips[0], /^입고가 1개는 안 넣었어요\. /);
    assert.match(got.tips[0], why);
  }
  // 표 모두의 이야기
  for (const text of [`${sheet('입고가', '1000000', '900000')}\n합계\t\t2090000`, `${sheet('입고가', '1000000', '900000')}\n공급가액\t\t1900000\n세액\t\t190000\n합계\t\t2090000`, sheet('입고가\t+VAT', '1000000\t1100000', '900000\t990000')]) {
    const got = pricedBy(text);
    assert.deepEqual([got.costs, got.tips.length], [{ [A]: null, [B]: null }, 1], text);
  }
  assert.deepEqual(pricedBy(`${sheet('입고가', '1100000', '990000')}\n공급가액\t\t1900000\n세액\t\t190000\n합계\t\t2090000`).costs, { [A]: 1100000, [B]: 990000 });
  // 머리줄의 'VAT별도'를 비고의 같은 금액이 이기지 못해요
  assert.deepEqual(pricedBy(sheet('입고가(VAT별도)\t비고', '1000000\t입고가 1,000,000', '900000\t')).costs, { [A]: null, [B]: null });
  // 한 칸에 이어 적은 번호 둘: 한 대 값(단가)이면 둘 다 넣고, 두 대의 금액이면 둘 다 안 넣어요
  const two = (heads, row) => pricedBy(`모델명\t일련번호\t${heads}\n${M}\t${A} / ${B}\t${row}`);
  assert.deepEqual(two('단가', '1000000'), { costs: { [A]: 1000000, [B]: 1000000 }, tips: [], warn: [] });
  assert.deepEqual(two('단가\t수량\t금액', '1000000\t2\t2000000').costs, { [A]: 1000000, [B]: 1000000 });
  for (const [heads, row] of [['수량\t매입금액', '2\t2000000'], ['매입금액', '2000000'], ['수량\t입고가', '2\t2000000']]) {
    const got = two(heads, row);
    assert.deepEqual([got.costs, got.tips.length], [{ [A]: null, [B]: null }, 1], heads);
  }
  assert.deepEqual(pricedBy(`모델명\t일련번호\t수량\t매입금액\n${M}\t${A}\t2\t2380000\n${M}\t${B}\t\t`).costs, { [A]: null, [B]: null }, '합친 칸');
  // 모델마다 수량을 한 번만 적고 금액은 폰마다 적은 표: 수량은 그 모델의 대수예요
  for (const head of ['입고가', '매입금액']) assert.deepEqual(pricedBy(`모델명\t수량\t일련번호\t${head}\n${M}\t2\t${A}\t1000000\n\t\t${B}\t1000000`).costs, { [A]: 1000000, [B]: 1000000 }, head);
  // 이미 고친 금액이면 비고에 정정했다고 적혀 있어도 넣어요. 일부만 보낸 입금액 · 할인 코드는 깎은 금액이 아니에요
  for (const [heads, a, b] of [['입고가\t비고', '1150000\t115만으로 정정', '1000000\t105만 → 100만 정정'], ['입고가\t비고', '1150000\t최종 1,150,000원', '1000000\t5만 할인해서 100만'], ['입고가\t입금액\t미수금', '1200000\t700000\t500000', '1000000\t1000000\t0'], ['입고가\t할인코드\t할인쿠폰', '1200000\t1234\t5000', '1000000\t\t']]) {
    const got = pricedBy(sheet(heads, a, b));
    assert.deepEqual([Object.values(got.costs).map(Boolean), got.tips], [[true, true], []], `${heads} ${a}`);
  }
  for (const said of ['120만에서 115만으로 정정', '120만 → 115만 정정', '120만에서 5만 할인']) assert.deepEqual(pricedBy(sheet('입고가\t비고', `1200000\t${said}`, '1000000\t')).costs, { [A]: null, [B]: 1000000 }, said);
  // 비고의 입고가가 같으면 옆 칸에 다른 숫자(순번 · 지원금)가 있어도 넣어요
  assert.deepEqual(pricedBy(sheet('NO\t공시지원금\t입고가\t비고', '1\t500000\t1200000\t입고가 120만', '2\t500000\t1000000\t입고가 105만')).costs, { [A]: 1200000, [B]: null });
  // 폰마다 금액이 달라도 까닭이 같으면 한 줄이에요
  const many = pricedBy(`모델명\t일련번호\t입고가\t할인\n${[1, 2, 3, 4, 5].map(n => `${M}\t771120${n}\t1200000\t${n}0000`).join('\n')}`);
  assert.deepEqual(many.tips, ['입고가 5개는 안 넣었어요. 할인하거나 정정한 금액이 따로 있어요(할인 10,000원 등). 맞는 입고가 하나만 남기고 붙여 주세요']);
  // 카톡 한 줄의 합계
  const talk = pricedBy(`${M} ${A} 입고가 1,190,000 합계 1,309,000`);
  assert.deepEqual([talk.costs, talk.tips.length], [{ [A]: null }, 1]);
  assert.deepEqual(pricedBy(`${M} ${A} 입고가 1,190,000 합계 1,190,000`).costs, { [A]: 1190000 });
});

test('said_cost: 번호 없는 줄의 할인 · 정정은 입고가를 막지 않고 그 줄을 보여 줘요. 직원에게는 말하지 않아요', () => {
  const A = '7711201', talk = `S26 울트라 256 블랙 ${A} 입고가 120만`, sheet = `모델명\t일련번호\t입고가\nS26 울트라 256 블랙\t${A}\t1,200,000`;
  for (const [said, an] of [['대당 3만원 추가 할인', '이'], ['3만원씩 할인해 드려요', ''], ['2만원씩 인상됩니다', ''], ['115만입니다', ''], ['죄송합니다 115만입니다', ''], ['1,150,000원', '이'], ['총 3만원 할인', '이'], ['출고가 155만, 115만으로 정정합니다', '']]) {
    const want = { costs: { [A]: 1200000 }, tips: [`'${said}'${an}라는 줄이 있어요. 넣은 입고가가 맞는지 봐 주세요`], warn: [] };
    for (const text of [`${talk}\n${said}`, `${talk}\n\n${said}`, `${said}\n${talk}`, `${sheet}\n${said}`]) assert.deepEqual(pricedBy(text), want, text);
    assert.deepEqual([pricedBy(`${talk}\n${said}`, STAFF).costs, pricedBy(`${talk}\n${said}`, STAFF).tips], [{ [A]: null }, []], said);
  }
  for (const said of ['전부 3만원씩 빼 드릴게요', '3만 네고', '5만 DC']) assert.equal(pricedBy(`${talk}\n${said}`).tips.filter(t => t.startsWith(`'${said}'`)).length, 1, said);
  // 시트 아래의 할인 줄
  assert.deepEqual(pricedBy(`${sheet}\n할인\t\t-50,000\n합계\t\t1,150,000`).tips, ["'할인 -50,000'라는 줄이 있어요. 넣은 입고가가 맞는지 봐 주세요"]);
  // 이름 없이 적은 금액이 입고가나 그 합과 같으면 할 말이 없어요
  for (const text of [`${talk}\n120만`, `${talk}\nS26 플러스 256 실버 7711202 입고가 95만\n2,150,000원`]) assert.deepEqual(pricedBy(text).tips, [], text);
  assert.deepEqual(pricedBy(`${talk}\n대당 3만원 할인\n2만원 추가 할인`).tips, ["'대당 3만원 할인' 같은 줄이 2개 있어요. 넣은 입고가가 맞는지 봐 주세요"]);
  // 다른 돈 · 낼 돈 · 금액이 없는 말이면 할 말이 없어요
  for (const said of ['카드 결제 시 3% 추가', '카드 결제시 3만원 추가', '출고가 155만으로 변경', '추가지원금 5만', '유심비 7,700원 별도', '총 350만원 입금 부탁드려요', '합계 1,200,000원', '택배비 1만원 추가', '색상 변경했어요', '12/23 변경', '감사합니다', '3대 추가요']) {
    assert.deepEqual(pricedBy(`${talk}\n${said}`), { costs: { [A]: 1200000 }, tips: [], warn: [] }, said);
  }
  // 넣은 입고가가 없으면 맞는지 볼 것도 없어요
  assert.deepEqual(pricedBy(`S26 울트라 256 블랙 ${A}\n3만원씩 할인해 드려요`).tips, []);
});

test('said_cost: 넣은 입고가 곁에 모르는 금액이 있으면 노란 글로 말하고, 직원에게는 말하지 않아요', () => {
  const M = 'S26 울트라 256 블랙', [A, B, C] = ['7711201', '7711202', '7711203'], LOOK = '넣은 입고가가 맞는지 봐 주세요';
  const sheet = (...notes) => `모델명\t일련번호\t입고가\t비고\n${notes.map((note, i) => `${M}\t${[A, B, C][i]}\t1200000\t${note}`).join('\n')}`, talk = said => `${M} ${A} 입고가 120만 ${said}`;
  assert.deepEqual(pricedBy(sheet('특가 115만', '')), { costs: { [A]: 1200000, [B]: 1200000 }, tips: [`비고에 다른 금액이 있어요(특가 115만). ${LOOK}`], warn: [] });
  assert.deepEqual(pricedBy(sheet('특가 115만', '3만 추가', '')).tips, [`비고에 다른 금액이 있어요(특가 115만 등 2대). ${LOOK}`]);
  assert.deepEqual(pricedBy(talk('특가 115만')), { costs: { [A]: 1200000 }, tips: [`입고가 곁에 다른 금액이 있어요(특가 115만). ${LOOK}`], warn: [] });
  assert.deepEqual(pricedBy(`모델명\t일련번호\t입고가\t적용가\n${M}\t${A}\t1200000\t1150000`).tips, [`적용가 칸에 다른 금액이 있어요(1,150,000원). ${LOOK}`]);
  assert.deepEqual(pricedBy(`${talk('')}\n${A} 115만입니다`).tips.filter(t => t.startsWith('같은 번호의 줄에')), [`같은 번호의 줄에 다른 금액이 있어요(115만입니다). ${LOOK}`]);
  // 같은 번호를 두 번 적은 표는 앞줄만 목록에 들어가요. 뒷줄의 비고도 말해요
  for (const notes of [['', '특가 115만'], ['특가 115만', ''], ['특가 115만', '특가 115만']]) {
    assert.deepEqual(pricedBy(`모델명\t일련번호\t입고가\t비고\n${notes.map(note => `${M}\t${A}\t1200000\t${note}`).join('\n')}`).tips.filter(t => t.startsWith('비고에')), [`비고에 다른 금액이 있어요(특가 115만). ${LOOK}`], notes.join());
  }
  // 안 넣은 폰은 그 까닭만 말해요. 이름을 아는 다른 돈과 이미 깎은 금액은 할 말이 없어요
  assert.deepEqual(pricedBy(sheet('5만 할인, 선금 100만')).tips.map(t => t.includes('다른 금액이 있어요')), [false]);
  for (const note of ['출고가 155만', '공시 50만', '유심비 7,700원 별도', '5만 할인된 금액임', '이미 할인 5만', '고객 할인 5만']) for (const text of [sheet(note), talk(note)]) assert.deepEqual(pricedBy(text), { costs: { [A]: 1200000 }, tips: [], warn: [] }, note);
  for (const text of [sheet('특가 115만'), talk('특가 115만')]) assert.deepEqual([pricedBy(text, STAFF).tips, /115|120/.test(pricedBy(text, STAFF).warn.join())], [[], false], text);
});

test("said_cost: '단가 1190000 · 정산가 1,190,000'도 넣지 않은 금액으로 세어요. 구입가 · 확정단가 칸도요", () => {
  const M = 'S26 울트라 256 블랙', A = '7711206', one = /^번호 곁의 금액 1개는/;
  for (const said of ['단가 1190000', '공급가 1190000', '구매가 1190000', '정산가 1,190,000', '정산가 1190000', '정산단가 119만', '결제금액 1190000']) {
    const { costs, tips } = pricedBy(`${M} ${A} ${said}`);
    assert.deepEqual([costs, tips.length, one.test(tips[0])], [{ [A]: null }, 1, true], said);
  }
  for (const said of ['출고가 1550000', '공시 500000', '정산금 350000', '유심비 100000', '카드가 1190000', 'KT', '12/23']) assert.deepEqual(pricedBy(`${M} ${A} ${said}`).tips, [], said);
  for (const head of ['구입가', '최종가', '최종단가', '확정단가', '적용단가', '실단가', '현금가', '네고가', '최종금액', '대금']) assert.match(pricedBy(`모델명\t일련번호\t${head}\n${M}\t${A}\t1190000`).tips.join(), one, head);
});

test('said_cost: 무슨 돈인지 모르는 금액은 어떻게 적어도 넣지 않고 세어서 말해요', () => {
  const M = 'S26 울트라 256 블랙', [A, B] = ['7711206', '7711207'];
  const MAYBE = n => [`번호 곁의 금액 ${n}개는 입고가인지 몰라서 안 넣었어요. 입고가면 [확인 대기]에서 적어 주세요`];
  for (const name of ['단가', '구매가', '납품가', '공급가', '도매가', '할인가', '매입액']) for (const won of ['119만', '119만원', '1,190,000', '1,190,000원', '1190000원']) {
    assert.deepEqual([pricedBy(`${M} ${A} ${name} ${won}`).costs, pricedBy(`${M} ${A} ${name} ${won}`).tips], [{ [A]: null }, MAYBE(1)], `${name} ${won}`);
  }
  assert.deepEqual(pricedBy(`${M} ${A} 출고가 155만 단가 119만`).tips, MAYBE(1));
  for (const said of ['출고가 1,550,000', '출고가 1,550,000원', '판매가 155만', '공시지원금 50만', '케이스값 15,000원', '판매가 155만에서 150만으로 변경', '택배비 1만원']) assert.deepEqual(pricedBy(`${M} ${A} ${said}`).tips, [], said);
  // 모델 줄에만 적고 번호는 아래에 적은 글
  for (const said of ['120만', '단가 119만', '1,190,000원', '- 119만']) {
    const got = pricedBy(`${M} ${said}\n${A}\n${B}`);
    assert.deepEqual([got.costs, got.tips], [{ [A]: null, [B]: null }, MAYBE(1)], said);
  }
  assert.deepEqual(pricedBy(`${M} 출고가 155만\n${A}\n${B}`).tips, []);
  // 번호 아래에 금액만 적은 글
  assert.deepEqual(pricedBy(`${M}\n${A}\n119만\nS26 플러스 256 실버\n${B}\n95만`), { costs: { [A]: null, [B]: null }, tips: MAYBE(2), warn: ['입고가는 안 넣은 것이 있어요'] });
  assert.deepEqual(pricedBy(`${M}\n119만\n${A}`).tips, MAYBE(1));
  // 시트: 입고가 칸은 없는데 입고가일 수 있는 칸에 금액이 있어요
  const sheet = (heads, row) => pricedBy(`모델명\t일련번호\t${heads}\n${M}\t${A}\t${row}`);
  for (const name of ['최종입고가', '실입고가', '합계', '총액', '정산가', '입금가', '결제금액', '매입액', '매입', '공급가', '금액']) assert.deepEqual([sheet(name, '1,190,000').costs, sheet(name, '1,190,000').tips], [{ [A]: null }, MAYBE(1)], name);
  assert.deepEqual(sheet('입고가\t합계', '\t1,190,000').tips, MAYBE(1), '입고가 칸이 비었어요');
  for (const name of ['출고가', '판매가', '정산금', '합계', '입고']) assert.deepEqual(sheet(name, name === '합계' ? '' : name === '입고' ? '12/23' : '1,550,000').tips, [], name);
});

test('said_cost: 뒤에 정정한다고 적은 번호는 앞의 입고가도 안 넣고, 그 줄에 노란 글로 말해요', () => {
  const TWICE = '글에 이 번호의 입고가가 여러 개라 안 넣었어요. [확인 대기]에서 적어 주세요';
  for (const said of [`${APPLE1} 입고가 119만으로 정정`, `${APPLE1} 119만으로 정정`]) {
    const list = L.newList();
    L.addRead(list, L.readLong(`UIP17PR-256 실버 ${APPLE1} 입고가 117만\nUIP17PR-256 실버 ${APPLE2} 입고가 117만\n${said}`, OPT), 'paste', ENV);
    look(list, () => NAMED);
    assert.deepEqual([list.rows.map(r => r.cost), [APPLE1, APPLE2].map(x => texts(list, x).includes(TWICE))], [[null, 1170000], [true, false]], said);
  }
});

test('said_cost: 한 글에 같은 번호의 입고가가 서로 다르면 어느 쪽도 안 넣고, 그 줄에 노란 글로 말해요', () => {
  const TWICE = '글에 이 번호의 입고가가 여러 개라 안 넣었어요. [확인 대기]에서 적어 주세요';
  const add = (list, text, env = ENV) => L.addRead(list, L.readLong(text, OPT), 'paste', env);
  const sheet = (...costs) => ['모델명\t일련번호\t통신사\t입고가', ...costs.map(([x, c]) => `UIP17PR-256 실버\t${x}\tKT\t${c}`)].join('\n');
  const text = sheet([APPLE1, '950,000'], [APPLE2, '950,000'], [APPLE1, '970,000'], [APPLE3, '900,000'], [APPLE3, '900,000']);
  const list = L.newList();
  const { warn } = add(list, text);
  look(list, () => NAMED);
  const costs = at => at.rows.map(r => r.cost);
  assert.deepEqual([costs(list), warn], [[null, 950000, 900000], ['입고가는 안 넣은 것이 있어요']]);
  const told = at => [APPLE1, APPLE2, APPLE3].map(x => texts(at, x).includes(TWICE));
  assert.deepEqual(told(list), [true, false, false]);
  assert.deepEqual(told(L.unpack(L.pack(list, 'office:7'), 'office:7')), [true, false, false], '새로 고치면 없어져요');
  // 고친 글을 다시 붙이면 들어가고 말도 없어져요
  add(list, sheet([APPLE1, '970,000']));
  assert.deepEqual([costs(list), told(list)], [[970000, 950000, 900000], [false, false, false]]);
  // 이미 있는 줄에 붙여도 같아요. 앞에 들어간 입고가는 그대로예요
  const later = L.newList();
  add(later, `UIP17PR-256 실버 ${APPLE1} KT`);
  add(later, sheet([APPLE2, '910,000']));
  add(later, sheet([APPLE1, '950,000'], [APPLE1, '970,000'], [APPLE2, '950,000'], [APPLE2, '970,000'], [APPLE3, '900,000']));
  look(later, () => NAMED);
  assert.deepEqual([costs(later), told(later)], [[null, 910000, 900000], [true, false, false]]);
  // 확인 대기의 폰은 입고가 칸이 비었을 때만 말해요
  const there = L.newList();
  add(there, sheet([APPLE1, '950,000'], [APPLE1, '970,000'], [APPLE2, '950,000'], [APPLE2, '970,000']));
  look(there, r => ({ ...NAMED, ...waits(11, r.number === APPLE1 ? ['model', 'cost'] : ['model']) }));
  assert.deepEqual(puts(there).map(([x, put]) => [x, put.cost]), [[APPLE1, undefined], [APPLE2, undefined]]);
  assert.deepEqual([APPLE1, APPLE2].map(x => texts(there, x).includes(TWICE)), [true, false]);
  // 넣을 것이 없어도 왜 비었는지는 말해요. 글에 있는 입고가를 글에 없다고 하지 않고, 같이 비는 다른 칸은 그대로 말해요
  for (const [left, more] of [[['cost'], ''], [['carrier', 'cost'], ' / 통신사가 비어 있어요. 글에 없거나 확실하지 않아요']]) {
    const bare = L.newList();
    add(bare, `모델명\t일련번호\t입고가\nUIP17PR-256 실버\t${APPLE1}\t950,000\nUIP17PR-256 실버\t${APPLE1}\t970,000`);
    look(bare, () => ({ ...NAMED, ...waits(11, left) }));
    assert.deepEqual([puts(bare), texts(bare, APPLE1)], [[], `가상1호점 확인 대기에 이미 있어요(12/5 입고) / ${TWICE}${more}`]);
  }
  // 시트가 앞의 0을 지운 번호도 같은 번호예요: 두 줄 다 지웠어도, 한 줄만 지웠어도요. 금액이 같으면 넣어요
  for (const [a, b] of [['123456', '123456'], ['123456', '0123456'], ['0123456', '123456']]) for (const [won, want] of [['970,000', [null, true]], ['950,000', [950000, false]]]) {
    const short = L.newList();
    add(short, sheet([a, '950,000'], [b, won]).replaceAll('UIP17PR-256 실버', 'SM-S942N_256G 블랙'));
    look(short, () => NAMED);
    assert.deepEqual([...costs(short), texts(short, '0123456').includes(TWICE)], want, `${a} · ${b} · ${won}`);
  }
  // 카톡처럼 적은 줄도 같아요. 어느 폰의 것인지는 아니까, 그것을 몰라서 안 넣었다고 또 말하지 않아요
  const talked = L.newList();
  add(talked, ['95만', '97만'].map(won => `UIP17PR-256 실버 ${APPLE1} KT 입고가 ${won}`).join('\n'));
  look(talked, () => NAMED);
  assert.deepEqual([costs(talked), texts(talked, APPLE1).includes(TWICE), talked.tips.map(t => t.text)], [[null], true, ['같은 번호가 1번 더 있어서 한 번만 넣었어요']]);
  // 직원에게는 입고가 이야기를 안 해요
  const staff = L.newList();
  const got = add(staff, text, STAFF);
  look(staff, () => NAMED, STAFF);
  const FREED = ['입고가는 개통실이 넣어요. 빼고 읽었어요'];
  assert.deepEqual([got.warn, texts(staff, APPLE1, STAFF).includes('입고가')], [FREED, false]);
  assert.deepEqual(add(L.newList(), sheet([APPLE1, '950,000'], [APPLE1, '970,000']), STAFF).warn, FREED);
});

test('cost: 직원이 붙인 글의 입고가는 버리고, 개통실 것은 남겨요', () => {
  const sheet = `모델명\t일련번호\t입고가\nUIP17PR-256\t${APPLE1}\t1,550,000`;
  const a = L.newList();
  paste(a, sheet);
  assert.equal(a.rows[0].cost, 1550000);
  const b = L.newList();
  paste(b, sheet, STAFF);
  assert.equal(b.rows[0].cost, null);
  assert.ok(!JSON.stringify(b).includes('1550000'), '직원 목록에 입고가가 남았어요');
});

test('tracking: 글에서 찾은 운송장 번호는 그 글의 폰에 붙고, 손으로 고치면 그것이 먼저예요', () => {
  const list = L.newList();
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  paste(list, `운송장 1234 5678 9012\nUIP17PR-256 실버 ${APPLE1}`);
  assert.equal(L.trackingShown(list), '123456789012');
  assert.equal(L.batchesOf(list, ENV)[0].tracking, '123456789012');
  // 상자가 여럿이면 이어 적되, 칸(40자)에 다 못 들어가는 번호는 자르지 않고 빼요
  for (const [i, x] of [APPLE2, APPLE3].entries()) paste(list, `운송장 ${i + 2}234567890123\n${x}`);
  assert.equal(L.trackingShown(list), '123456789012, 2234567890123');
  // 그 칸에 적었다가 도로 지우면(커서를 둔 채 폰을 찍은 때도) 글에서 찾은 것 그대로예요: 거래처마다 제 운송장이 가요
  L.setTracking(list, '123456789012, 2234567890123G');
  L.setTracking(list, '123456789012, 2234567890123');
  L.setHead(list, 'supplier', { id: 2 }, ENV);
  L.putBack(list, 'supplier', [[list.rows[0].id, { id: 1 }]]);
  assert.deepEqual(L.batchesOf(list, ENV).map(b => b.tracking), ['123456789012', '2234567890123, 3234567890123']);
  L.setTracking(list, ' 9999 ');
  assert.equal(L.trackingShown(list), ' 9999 ');
  assert.equal(L.batchesOf(list, ENV)[0].tracking, '9999');
});

test('tracking: 매장마다 · 거래처마다 운송장이 다른 글이면 묶음마다 제 것만 적어요. 어느 폰 것인지 모르는 것만 모두에 적어요', () => {
  const env = { ...ENV, places: [1, 2, 3, 4].map(n => ({ place_id: n, name: `가상${n}호점` })) }, ship = n => `1111-2222-333${n}`, no = n => ship(n).replace(/-/g, '');
  const sent = (text, by = 'place') => {
    const list = L.newList();
    if (by === 'place') L.setHead(list, 'supplier', { id: 1 }, env);
    L.addRead(list, readStock(text, { suppliers: OPT.suppliers, places: env.places.map(p => p.name) }), 'paste', env);
    return [L.batchesOf(list, env).map(b => [by === 'place' ? b.place : b.supplier.id, b.tracking]), L.trackingLost(list, env)];
  };
  const HEAD = '모델\t일련번호\t매장\t송장번호', phone = (n, more) => `S26 256 블랙\t123456${n}\t${more}`;
  assert.deepEqual(sent([HEAD, ...[1, 2].map(n => phone(n, `가상${n}호점\t${ship(n)}`))].join('\n')), [[[1, no(1)], [2, no(2)]], []]);
  // 매장이 넷이어도 넷째의 것이 칸(40자)을 넘쳐서 남의 것만 남지 않아요
  assert.deepEqual(sent([HEAD, ...[1, 2, 3, 4].map(n => phone(n, `가상${n}호점\t${ship(n)}`))].join('\n')), [[1, 2, 3, 4].map(n => [n, no(n)]), []]);
  // 거래처마다: 시트와 카톡
  assert.deepEqual(sent([HEAD.replace('매장', '거래처'), phone(1, `가상거래처\t${ship(1)}`), phone(2, `시험 도매\t${ship(2)}`)].join('\n'), 'supplier'), [[[1, no(1)], [2, no(2)]], []]);
  const talks = [['가상거래처', 1], ['시험 도매', 2]].map(([who, n]) => talk(`${who} 김가상`, `S26 256 블랙 123456${n}`, `로젠 ${ship(n)}`)).join('\n');
  assert.deepEqual(sent(talks, 'supplier'), [[[1, no(1)], [2, no(2)]], []]);
  // 우리 직원이 적은 것은 어느 폰 것인지 몰라서 모두에 적어요
  assert.deepEqual(sent(`${talks}\n${talk('이가상', `한진 ${ship(3)}`)}`, 'supplier'), [[[1, `${no(1)}, ${no(3)}`], [2, `${no(2)}, ${no(3)}`]], []]);
  // 송장이 안 적힌 매장에는 남의 것을 적지 않아요
  assert.deepEqual(sent([HEAD, phone(1, `가상1호점\t${ship(1)}`), phone(2, '가상2호점\t')].join('\n')), [[[1, no(1)], [2, '']], []]);
});

test('tracking: 묶음마다 다른 운송장을 칸에서 고치면 그 묶음의 것만 바뀌어요. 모르는 새 번호만 모두에 적고, 칸에 안 보이던 것은 말없이 사라지지 않아요', () => {
  const env = { ...ENV, places: [1, 2, 3, 4].map(n => ({ place_id: n, name: `가상${n}호점` })) }, [a, b, c, d] = [1, 2, 3, 4].map(n => `11112222333${n}`), [b9, x] = ['111122223339', '888877776666'];
  /** 네 대에 운송장이 하나씩인 시트. stores: 매장도 하나씩이에요(아니면 모두 한 묶음). */
  const start = (stores = true, n = 4) => {
    const list = L.newList();
    L.setHead(list, 'supplier', { id: 1 }, env);
    const text = ['모델\t일련번호\t매장\t송장번호', ...[a, b, c, d].slice(0, n).map((t, i) => `S26 256 블랙\t123456${i + 1}\t가상${stores ? i + 1 : 1}호점\t${t}`)].join('\n');
    L.addRead(list, readStock(text, { suppliers: OPT.suppliers, places: env.places.map(p => p.name) }), 'paste', env);
    assert.equal(L.trackingShown(list), [a, b, c].slice(0, n).join(', '));
    return list;
  };
  const at = list => L.batchesOf(list, env).map(q => q.tracking);
  for (const [typed, want] of [
    [`${a}, ${b9}, ${c}`, [a, b9, c, d]], [`${a}, 1111, ${c}`, [a, '1111', c, d]], [`${a}, ${x}, ${c}`, [a, x, c, d]], [`${a.slice(0, 9)}999, ${b9}, ${c}`, [`${a.slice(0, 9)}999`, b9, c, d]],
    [`${a}, ${b}, ${c}, `, [a, b, c, d]], [`${a}, ${c}`, [a, '', c, d]], [`${a}, ${b}, ${d}`, [a, b, '', d]], [`${a}, ${b}, ${c}, ${x}`, [...[a, b, c].map(t => `${t}, ${x}`), `${x}, ${d}`]],
    [`${a}, ${b9}, ${c}, ${x}`, [...[a, b9, c].map(t => `${t}, ${x}`), `${x}, ${d}`]], [x, [x, x, x, `${x}, ${d}`]], ['', ['', '', '', d]],
  ]) {
    const list = start();
    L.setTracking(list, typed);
    assert.deepEqual([L.trackingShown(list), at(list), L.trackingLost(list, env)], [typed, want, []], typed);
    // 새로 고쳐도, 안 들어가서 돌아와도, 다른 운송장을 더 넣어도 그대로예요
    assert.deepEqual(at(L.unpack(L.pack(list, 'office:7'), 'office:7')), want, typed);
    const more = L.unpack(L.pack(list, 'office:7'), 'office:7');
    L.addTracking(more, '5555666677', env);
    assert.deepEqual(at(more), want.map((t, i) => [t, i === 3 ? '5555666677' : ''].filter(Boolean).join(', ')), typed);
    const sent = L.startSends(list, env, uuid);
    assert.deepEqual(sent.map(q => q.body.tracking_no || ''), want, typed);
    for (const q of sent) L.refuseSend(list, q.batch_id, { status: 400, code: 'bad_request' });
    assert.deepEqual(at(list), want, typed);
  }
  // 묶음이 하나면 칸에 적힌 그대로 보내고, 칸을 넘쳤던 것은 고친 뒤에도 빠진다고 말해요
  for (const [typed, want, lost] of [[`${a}, ${b9}, ${c}`, `${a}, ${b9}, ${c}`, [d]], [x, x, [d]], [`${a}, ${b}, ${d}`, `${a}, ${b}, ${d}`, []]]) {
    const list = start(false);
    L.setTracking(list, typed);
    assert.deepEqual([at(list), L.trackingLost(list, env)], [[want], lost], typed);
  }
  for (const [typed, want] of [[`${a}, ${b9}, ${x}`, [`${a}, ${x}`, `${b9}, ${x}`]], [b9, [b9, b9]], [`${b9}, ${b}`, [b9, b]], [`${b}, ${a}`, [a, b]]]) {
    const list = start(true, 2);
    L.setTracking(list, typed);
    assert.deepEqual(at(list), want, typed);
  }
  // 고친 뒤에 재고에 있다고 나온 번호나 뺀 번호의 운송장은 다른 매장에 안 가요
  const late = start(true, 3);
  L.setTracking(late, `${a}, ${b9}, ${c}`);
  look(late, r => (r.number === '1234563' ? { verdict: 'blocked', message: 'm' } : {}), env);
  assert.deepEqual(at(late), [a, b9]);
  const less = start();
  L.setTracking(less, `${a}, ${b9}, ${c}`);
  L.undo(less, L.removeRow(less, row(less, '1234561').id));
  assert.deepEqual(at(less), [a, b9, c, d]);
  L.removeRow(less, row(less, '1234561').id);
  assert.deepEqual([at(less), L.trackingShown(less)], [[b9, c, d], [b9, c, d].join(', ')]);
});

test('tracking: 500대가 넘어 나눠 읽는 글도 폰마다 제 운송장만이에요', () => {
  const ship = i => `1111-2222-${String(i).padStart(4, '0')}`, no = i => ship(i).replace(/-/g, ''), numbers = serials(620);
  const place = i => `가상${1 + (Math.floor(i / 5) % 2)}호점`;
  const styles = {
    '줄마다 다른 시트': [['모델\t일련번호\t매장\t송장번호', ...numbers.map((x, i) => `UIP17PR-256 실버\t${x}\t${place(i)}\t${ship(i)}`)], i => no(i)],
    '다섯 대마다 같은 시트': [['모델\t일련번호\t매장\t송장번호', ...numbers.map((x, i) => `UIP17PR-256 실버\t${x}\t${place(i)}\t${ship(Math.floor(i / 5))}`)], i => no(Math.floor(i / 5))],
    '매장 덩이': [numbers.flatMap((x, i) => [...(i % 5 ? [] : [`매장: ${place(i)}`]), `UIP17PR-256 실버 ${x}`, ...(i % 5 === 4 ? [`로젠 ${ship(Math.floor(i / 5))}`] : [])]), i => no(Math.floor(i / 5))],
  };
  for (const [name, [lines, want]] of Object.entries(styles)) {
    const list = L.newList();
    L.addRead(list, L.readLong(lines.join('\n'), OPT), 'paste', ENV);
    assert.deepEqual(list.rows.map((r, i) => [r.number, r.tracking === want(i) ? '' : r.tracking.slice(0, 40)]).filter(([, t], i) => t || i > 618), [[numbers[619], '']], name);
  }
});

test('tracking: 칸(40자)에 다 안 들어가는 운송장은 말없이 빠지지 않고, 비고로 옮길 수 있어요', () => {
  const four = ['1112223334', '2112223334', '3112223334', '4112223334'];
  const list = L.newList();
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  for (const [i, x] of [APPLE1, APPLE2, APPLE3, '1234567'].entries()) {
    assert.deepEqual(L.trackingLost(list, ENV), []);
    paste(list, `${x}\n운송장 ${four[i]}`);
  }
  assert.deepEqual([L.batchesOf(list, ENV)[0].tracking, L.trackingLost(list, ENV)], [four.slice(0, 3).join(', '), [four[3]]]);
  // 거래처가 달라 묶음이 나뉘면 다 들어가요
  L.putBack(list, 'supplier', [[row(list, '1234567').id, { id: 2 }]]);
  assert.deepEqual(L.trackingLost(list, ENV), []);
  L.putBack(list, 'supplier', [[row(list, '1234567').id, null]]);
  list.head.note = '오전';
  L.trackingToNote(list, ENV);
  assert.deepEqual([list.head.note, L.trackingLost(list, ENV)], [`오전 · 운송장 더: ${four[3]}`, []]);
  // 칸에 붙여 넣은 긴 글도 번호 가운데를 자르지 않아요
  const hand = L.newList();
  L.setHead(hand, 'supplier', { id: 1 }, ENV);
  shoot(hand, APPLE1);
  L.setTracking(hand, four.join(' '));
  assert.deepEqual([L.batchesOf(hand, ENV)[0].tracking, L.trackingLost(hand, ENV)], [four.slice(0, 3).join(', '), [four[3]]]);
  L.setTracking(hand, '가상택배 1112223334');
  assert.deepEqual([L.batchesOf(hand, ENV)[0].tracking, L.trackingLost(hand, ENV)], ['가상택배 1112223334', []]);
});

test('tracking: 운송장만 든 글이나 뒤에 붙인 글의 운송장은 앞의 것을 덮지 않고 더해요', () => {
  const list = L.newList();
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  assert.deepEqual(['1112223334', '2112223334', '1112223334'].map(t => L.addTracking(list, t, ENV).n), [1, 2, 2]);
  assert.equal(L.trackingShown(list), '1112223334, 2112223334');
  // 손으로 적은 것이 있어도 글의 운송장이 말없이 빠지지 않아요
  paste(list, `${APPLE1}\n운송장 3112223334`);
  paste(list, `${APPLE2}\n운송장 3112223334`);
  assert.equal(L.trackingShown(list), '1112223334, 2112223334, 3112223334');
  assert.equal(L.batchesOf(list, ENV)[0].tracking, '1112223334, 2112223334, 3112223334');
});

/** 묶음마다 [거래처 이름, 운송장]. */
const parcels = list => L.batchesOf(list, ENV).map(b => [b.supplierName, b.tracking]);
const [T1, T2, T3] = ['1112223334', '2112223334', '3112223334'];

test('tracking: 거래처마다 제 운송장이 있으면, 하나를 더 넣어도 다음 번호가 들어갈 거래처의 것에만 더해요', () => {
  for (const how of ['글', '송장']) {
    const list = L.newList();
    paste(list, from('가상거래처', APPLE1, T1));
    paste(list, from('시험 도매', APPLE2, T2));
    const { out, token } = L.track(list, () => (how === '글' ? paste(list, `운송장 ${T3}`).trackings : L.addTracking(list, T3, ENV)));
    assert.deepEqual([out.n, out.at.supplierName, out.others.map(g => g.supplierName)], [2, '시험 도매', ['가상거래처']], how);
    assert.deepEqual(parcels(list), [['가상거래처', T1], ['시험 도매', `${T2}, ${T3}`]], how);
    // 다른 거래처의 것이면 옮겨요. 앞의 것이 지난 택배의 것이면 이것만 남겨요: 다른 거래처의 것은 그대로예요
    const kept = L.unpack(L.pack(list, 'office:7'), 'office:7');
    L.onlyTracking(kept, T3);
    assert.deepEqual(parcels(kept), [['가상거래처', T1], ['시험 도매', T3]], how);
    const move = L.track(list, () => L.moveTracking(list, T3, out.others[0].key, ENV));
    assert.deepEqual(parcels(list), [['가상거래처', `${T1}, ${T3}`], ['시험 도매', T2]], how);
    L.undo(list, move.token);
    L.undo(list, token);
    assert.deepEqual([parcels(list), list.papers], [[['가상거래처', T1], ['시험 도매', T2]], []], how);
  }
  // 거래처가 하나면 앞의 것에 더해요
  const one = L.newList();
  paste(one, from('가상거래처', APPLE1, T1));
  assert.deepEqual(L.addTracking(one, T2, ENV), { n: 2, at: null, others: [] });
  // 거래처를 정한 적이 없으면(한 글에 여럿이 적혔어요) 마지막에 넣은 번호의 것이에요
  const mix = L.newList();
  paste(mix, `입고처\t일련번호\t통신사\n시험 도매\t${APPLE1}\tSKT\n가상거래처\t${APPLE2}\tSKT`);
  L.addTracking(mix, T1, ENV);
  assert.deepEqual(parcels(mix), [['시험 도매', ''], ['가상거래처', T1]]);
});

test('tracking: 먼저 적거나 찍어 둔 운송장은 그 뒤에 온 첫 거래처의 것이에요. 다음 거래처의 글을 붙여도 그쪽에 안 붙어요', () => {
  const first = { 손: list => L.setTracking(list, T1), 송장: list => L.addTracking(list, T1, ENV) };
  for (const [how, put] of Object.entries(first)) {
    for (const [phones, next] of [['글', T2], ['글', ''], ['찍기', T2], ['찍기', '']]) {
      for (const late of how === '손' ? [false, true] : [false]) {
        const list = L.newList();
        L.setHead(list, 'supplier', { id: 1 }, ENV);
        if (!late) put(list);
        if (phones === '글') paste(list, from('가상거래처', APPLE1, ''));
        else shoot(list, APPLE1);
        if (late) put(list);
        assert.equal(L.trackingShown(list), T1);
        paste(list, from('시험 도매', APPLE2, next));
        assert.deepEqual(parcels(list), [['가상거래처', T1], ['시험 도매', next]], `${how} ${phones} ${next} ${late}`);
        // 같은 거래처의 것이 더 오면 그 거래처의 운송장이에요
        paste(list, from('가상거래처', APPLE3, ''));
        assert.deepEqual(parcels(list), [['가상거래처', T1], ['시험 도매', next]], `${how} ${phones} ${next} ${late}`);
      }
    }
  }
  // 한 글에 거래처가 여럿이면 어느 것의 운송장인지 몰라서, 먼저 적은 것은 모두에 가요
  const mix = L.newList();
  L.setTracking(mix, T1);
  paste(mix, `입고처\t일련번호\t통신사\n시험 도매\t${APPLE1}\tSKT\n가상거래처\t${APPLE2}\tSKT`);
  assert.deepEqual(parcels(mix), [['시험 도매', T1], ['가상거래처', T1]]);
  // 손으로 고쳐 적은 운송장은 앞 택배의 글에 있던 것보다 먼저예요
  const hand = L.newList();
  paste(hand, from('가상거래처', APPLE1, T1));
  L.setTracking(hand, `${T3},${T1}`);
  paste(hand, from('시험 도매', APPLE2, T2));
  assert.deepEqual(parcels(hand), [['가상거래처', `${T3}, ${T1}`], ['시험 도매', T2]]);
  // 손으로 지운 것은 다시 안 나와요
  const none = L.newList();
  paste(none, from('가상거래처', APPLE1, T1));
  L.setTracking(none, '');
  paste(none, from('시험 도매', APPLE2, T2));
  assert.deepEqual(parcels(none), [['가상거래처', ''], ['시험 도매', T2]]);
});

test('tracking: 다음 것의 거래처를 고르고 찍은 송장은, 앞의 번호가 아니라 다음에 넣는 번호의 것이에요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  paste(list, from('가상거래처', APPLE1, T1));
  L.putBack(list, 'supplier', L.setHead(list, 'supplier', { id: 2 }, ENV).had);
  const r = L.addTracking(list, T2, ENV);
  assert.deepEqual([r.n, r.at.supplierName, r.others.map(g => g.supplierName)], [1, '시험 도매', ['가상거래처']]);
  assert.deepEqual([parcels(list), L.trackingShown(list)], [[['가상거래처', T1]], `${T1}, ${T2}`]);
  look(list);
  // 앞의 것을 먼저 넣어도 다음 것의 운송장은 남아요. 안 들어가서 돌아와도 섞이지 않아요
  const [s] = L.startSends(list, ENV, uuid);
  assert.deepEqual([s.body.tracking_no, L.trackingShown(list)], [T1, T2]);
  L.refuseSend(list, s.batch_id, { status: 400, code: 'bad_request' });
  shoot(list, APPLE2);
  assert.deepEqual(parcels(list), [['가상거래처', T1], ['시험 도매', T2]]);
  look(list);
  for (const x of L.startSends(list, ENV, uuid)) L.doneSend(list, x.batch_id);
  assert.deepEqual([list.papers, L.trackingShown(list)], [[], '']);
  // 답을 기다리는 사이 찍은 다음 것의 송장은, 앞 묶음이 들어가도 그대로예요. [비우기]로는 지워지고 되돌릴 수 있어요
  shoot(list, APPLE1);
  look(list);
  const [t] = L.startSends(list, ENV, uuid);
  L.addTracking(list, T3, ENV);
  L.doneSend(list, t.batch_id);
  assert.equal(L.trackingShown(list), T3);
  const gone = L.clearAll(list, ENV);
  assert.deepEqual([list.papers, L.trackingShown(list)], [[], '']);
  L.undo(list, gone);
  assert.equal(L.trackingShown(list), T3);
});

test('tracking: 다음 거래처의 것을 기다리는 운송장은 칸에서 고쳐도 앞의 번호에 안 붙어요. 혼자 있던 번호를 빼고 다시 찍으면 고친 것이 남아요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  paste(list, from('가상거래처', APPLE1, T1));
  L.putBack(list, 'supplier', L.setHead(list, 'supplier', { id: 2 }, ENV).had);
  L.addTracking(list, T2, ENV);
  L.setTracking(list, `${T1}, 2112223339`);
  assert.deepEqual(parcels(list), [['가상거래처', T1]]);
  // 다음 것을 찍은 뒤에 넣든, 앞의 것을 먼저 넣든요
  const next = L.unpack(L.pack(list, 'office:7'), 'office:7');
  shoot(next, APPLE2);
  assert.deepEqual(parcels(next), [['가상거래처', T1], ['시험 도매', '2112223339']]);
  assert.deepEqual([L.startSends(list, ENV, uuid).map(s => s.body.tracking_no), L.trackingShown(list)], [[T1], '2112223339']);
  shoot(list, APPLE2);
  assert.deepEqual(parcels(list), [['시험 도매', '2112223339']]);
  const one = L.newList();
  paste(one, from('가상거래처', APPLE1, T1));
  L.setTracking(one, '1112223339');
  L.removeRow(one, row(one, APPLE1).id);
  shoot(one, APPLE2);
  assert.equal(L.batchesOf(one, ENV)[0].tracking, '1112223339');
  // 남은 것이 재고에 있는 번호뿐이어도요
  shoot(one, APPLE3);
  look(one, r => (r.number === APPLE3 ? { verdict: 'blocked', message: 'm' } : {}));
  L.setTracking(one, T3);
  L.removeRow(one, row(one, APPLE2).id);
  assert.equal(L.trackingShown(one), T3);
});

test('tracking: 송장을 찍은 뒤에 앞의 번호를 빼거나 그 번호가 재고에 있던 것이어도, 같은 택배의 나머지에는 운송장이 남아요', () => {
  const start = () => {
    const list = L.newList();
    L.defaults(list, ENV);
    L.setHead(list, 'supplier', { id: 1 }, ENV);
    shoot(list, APPLE1);
    L.addTracking(list, T1, ENV);
    return list;
  };
  // 잘못 찍은 것을 빼고 다시 찍어요
  let list = start();
  L.removeRow(list, row(list, APPLE1).id);
  shoot(list, APPLE2);
  assert.deepEqual(parcels(list), [['가상거래처', T1]]);
  // 먼저 찍은 것이 재고에 있던 것이에요(답은 둘을 찍은 뒤에 와요)
  list = start();
  shoot(list, APPLE2);
  look(list, r => (r.number === APPLE1 ? { verdict: 'blocked', message: 'm' } : {}));
  assert.deepEqual([parcels(list), L.trackingShown(list)], [[['가상거래처', T1]], T1]);
});

test('tracking: 송장을 찍고 바로 다른 거래처의 번호를 넣었으면 어느 쪽 것인지 물어요. 옮기거나 맞다고 하면 안 물어요', () => {
  const start = (next = '') => {
    const list = L.newList();
    paste(list, from('가상거래처', APPLE1, T1));
    L.addTracking(list, T2, ENV);
    assert.deepEqual(L.looseTrackings(list, ENV), []);
    paste(list, from('시험 도매', APPLE2, next));
    return list;
  };
  const list = start();
  const [ask, ...more] = L.looseTrackings(list, ENV);
  assert.deepEqual([ask.text, ask.at.supplierName, ask.next.supplierName, more], [T2, '가상거래처', '시험 도매', []]);
  L.moveTracking(list, ask.text, ask.next.key, ENV);
  assert.deepEqual([parcels(list), L.looseTrackings(list, ENV)], [[['가상거래처', T1], ['시험 도매', T2]], []]);
  const same = start();
  L.moveTracking(same, T2, L.looseTrackings(same, ENV)[0].at.key, ENV);
  assert.deepEqual([parcels(same), L.looseTrackings(same, ENV)], [[['가상거래처', `${T1}, ${T2}`], ['시험 도매', '']], []]);
  // 뒤의 글에 제 운송장이 있으면 앞의 것이 맞아요. 손으로 적은 것은 묻지 않아요
  assert.deepEqual(L.looseTrackings(start(T3), ENV), []);
  const hand = start();
  L.setTracking(hand, T3);
  assert.deepEqual(L.looseTrackings(hand, ENV), []);
});

test('tracking: 빈칸으로 끊어 적은 운송장이 여럿이면 쉼표에서만 나눠요. 쉼표가 없으면 끊어 적은 것끼리 이어요', () => {
  const list = L.newList();
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  shoot(list, APPLE1);
  const three = ['1234 5678 9012', '2345 6789 0123', '3456 7890 1234'];
  for (const gap of [', ', ',', ' / ', ';']) {
    L.setTracking(list, three.join(gap));
    assert.deepEqual([L.batchesOf(list, ENV)[0].tracking, L.trackingLost(list, ENV)], [three.slice(0, 2).join(', '), [three[2]]], gap);
  }
  for (const parts of [three, ['12345 6789 0123', '23456 7890 1234', '34567 8901 2345'], ['123 4567 8901', '234 5678 9012', '345 6789 0123', '456 7890 1234']]) {
    L.setTracking(list, parts.join(' '));
    assert.equal([L.batchesOf(list, ENV)[0].tracking, ...L.trackingLost(list, ENV)].join(', '), parts.join(', '));
  }
  // 안 끊어 적은 것은 빈칸마다 하나예요
  const whole = ['123456789', '234567890', '345678901', '456789012', '567890123'];
  L.setTracking(list, whole.join(' '));
  assert.equal([L.batchesOf(list, ENV)[0].tracking, ...L.trackingLost(list, ENV)].join(', '), whole.join(', '));
});

test('tracking: 한 글에 운송장이 둘 이상이면 못 읽은 줄이 아니라 모두 이어 적고, 칸을 넘친 것만 말해요', () => {
  const four = ['1112223334', '2112223334', '3112223334', '4112223334'];
  const all = `로젠 ${four[0]}, ${four[1]}\n${APPLE1}\n한진 ${four[2]}\n${APPLE2}\n운송장 ${four[3]}`;
  const list = L.newList();
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  const out = paste(list, all);
  assert.deepEqual([out.bad, list.bad, L.trackingShown(list), L.trackingLost(list, ENV)], [0, [], four.slice(0, 3).join(', '), [four[3]]]);
  // 앞에 적은 것과 겹치면 한 번만이에요
  const hand = L.newList();
  L.setHead(hand, 'supplier', { id: 1 }, ENV);
  L.addTracking(hand, four[0], ENV);
  assert.equal(paste(hand, `로젠 ${four[0]} / ${four[1]}`).trackings.n, 2);
  assert.equal(L.trackingShown(hand), `${four[0]}, ${four[1]}`);
  // 목록을 받기 전에 붙여서 적어 둔 글도 하나도 안 빠져요(열세 자리는 주민번호와 모양이 같아요)
  const [, , kept] = L.waitsOf(L.pack(L.newList(), 'gaeti', [['', 'paste', L.keepable(`로젠 1234567890123\n한진 2234567890123\n${APPLE1}`, false)]]), 'gaeti')[0];
  const late = L.newList();
  L.setHead(late, 'supplier', { id: 1 }, ENV);
  L.addRead(late, kept, 'paste', ENV);
  assert.deepEqual([L.trackingShown(late), late.bad], ['1234567890123, 2234567890123', []]);
});

// ───────── 찍기와 상품 바코드 짝짓기 ─────────

test('keyMeter: 50ms 안으로 이어서 7자 넘게 치고 바로 Enter면 찍개예요. 쉬었다 이어지면 새로 세고, 시작된 자리를 알아요', () => {
  const m = L.keyMeter();
  /** n자를 gap마다 쳐요. 마지막 글자의 때를 돌려줘요. */
  const type = (n, gap, from, caret) => {
    for (let i = 0; i < n; i += 1) m.hit(from + i * gap, caret + i);
    return from + (n - 1) * gap;
  };
  let end = type(11, 5, 1000, 4);
  assert.deepEqual([m.fast(end + 5), m.at()], [true, 4]);
  assert.equal(m.fast(end + 900), false, '한참 뒤의 Enter는 손으로 누른 것이에요');
  end = type(6, 5, 5000, 0);
  assert.equal(m.fast(end + 5), false, '짧은 글이에요');
  end = type(11, 5, 9000, 6);
  assert.deepEqual([m.fast(end + 5), m.at()], [true, 6], '앞에 치던 글과 섞였어요');
  m.reset();
  assert.equal(m.fast(end + 5), false);
  end = type(11, 120, 20000, 0);
  assert.equal(m.fast(end + 5), false, '사람 손이에요');
  m.reset();
  end = type(11, 80, 30000, 0);
  assert.equal(m.fast(end + 5), false, '아주 빨리 치는 사람 손이에요');
  // 손으로 친 글에 바로 이어서(0.3초 안) 찍어도 찍은 것만 떼요
  m.reset();
  end = type(16, 180, 40000, 0);
  end = type(7, 5, end + 100, 16);
  assert.deepEqual([m.fast(end + 5), m.at()], [true, 16], '손으로 친 글과 섞였어요');
  m.reset();
  end = type(2, 180, 50000, 3);
  end = type(10, 5, end + 100, 5);
  assert.deepEqual([m.fast(end + 5), m.at()], [true, 5], '손으로 친 두 글자와 섞였어요');
  // 무선 찍개가 가운데서 잠깐 멈칫해도 번호가 안 잘려요
  m.reset();
  end = type(3, 5, 60000, 2);
  end = type(8, 5, end + 200, 5);
  assert.deepEqual([m.fast(end + 5), m.at()], [true, 2], '멈칫한 자리에서 잘렸어요');
  // 글쇠 사이가 들쭉날쭉한 찍개
  m.reset();
  end = [0, 70, 80, 150, 160, 170, 180, 190, 200, 210].reduce((_, t, i) => { m.hit(70000 + t, i); return 70000 + t; }, 0);
  assert.deepEqual([m.fast(end + 10), m.at()], [true, 0], '들쭉날쭉한 자리에서 잘렸어요');
});

test('keyMeter: 한 번 쉰 것이 멈칫한 찍개인지 손으로 친 글자 뒤인지는, 번호가 되는 쪽으로 봐요', t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const type = (m, n, gap, from, caret) => {
    for (let i = 0; i < n; i += 1) { now = from + i * gap; m.hit(now, caret + i); }
    return now;
  };
  const m = L.keyMeter();
  let end = type(m, 1, 5, 1000, 4);
  end = type(m, 10, 5, end + 120, 5);
  assert.equal(m.fast(end + 5), true);
  assert.equal(m.at(start => start === 4), 4, '멈칫한 찍개의 번호가 잘렸어요');
  assert.equal(m.at(start => start === 5), 5, '손으로 친 글자가 번호에 붙었어요');
  assert.equal(m.at(() => false), 4, '둘 다 번호가 아니면 통째로예요');
  // 끝의 짧은 것은 찍은 것이 아니에요
  m.reset();
  end = type(m, 9, 5, 5000, 0);
  end = type(m, 3, 5, end + 120, 9);
  assert.equal(m.at(start => start === 9), 0);
  // 찍는 도중에 칸이 바뀌어도 두 자리를 다 넘겨요
  m.reset();
  const to = L.keyMeter();
  end = type(m, 1, 5, 9000, 4);
  end = type(m, 5, 5, end + 120, 5);
  assert.equal(m.pass(to, 20), 4);
  end = type(to, 5, 5, end + 5, 26);
  assert.deepEqual([to.at(start => start === 20), to.at(start => start === 21)], [20, 21]);
});

test('keyMeter: 한 번 찍는 사이에 두 번 멈칫해도 통째로 번호면 안 잘라요. 뒤의 7자리만 떼면 갤럭시 번호처럼 보여요', () => {
  let fast = 0;
  for (const code of [EAN, '490154203237518', '123456789012', '123456789', APPLE1, '1234567']) {
    const ok = start => /^\d+$/.test(code.slice(start)) || Boolean(scan(code.slice(start)));
    for (let a = 1; a < code.length; a += 1) {
      for (let b = a + 1; b < code.length; b += 1) {
        const m = L.keyMeter();
        let time = 1000;
        [...code].forEach((_, i) => { time += i === a || i === b ? 150 : 5; m.hit(time, i); });
        if (!m.fast(time + 5, ok)) continue;
        fast += 1;
        assert.equal(m.at(ok), 0, `${code}: ${a}번째와 ${b}번째에서 멈칫했더니 ${code.slice(m.at(ok))}만 남았어요`);
      }
    }
  }
  assert.ok(fast > 250, `찍개로 알아본 것 ${fast}번`);
});

test('keyMeter: 글쇠 사이가 50 ~ 90ms인 느린 찍개는 사이가 고르고 바코드로 읽혀야 찍개예요. 한 번 멈칫한 것은 빼고 봐요', () => {
  /** 글쇠 사이들(gaps)로 text를 치고, tap 뒤에 끝 글쇠(null이면 안 와요)를 쳤을 때 찍기로 본 자리. 아니면 -1. */
  const at = (text, gaps, tap = 70, from = 0) => {
    const m = L.keyMeter();
    let time = 1000;
    [...text].forEach((_, i) => { time += i ? gaps[(i - 1) % gaps.length] : 0; m.hit(time, from + i); });
    const ok = start => (/^\d+$/.test(text.slice(start - from)) ? (scan(text.slice(start - from)) ? 2 : 1) : scan(text.slice(start - from)) ? 2 : 0);
    return m.fast(time + (tap ?? 0), ok, tap !== null) ? m.at(ok) : -1;
  };
  assert.equal(at(APPLE1, [70]), 0);
  assert.equal(at(APPLE1, [60, 80, 70]), 0);
  assert.equal(at(APPLE1, [70, 70, 70, 260, 70, 70, 70, 70, 70]), 0, '한 번 멈칫한 것까지 셌어요');
  assert.equal(at(APPLE1, [70, 70, 260, 70, 70, 260, 70, 70, 70]), -1, '두 번 멈칫한 것은 사람 손과 같아요');
  // 가장 긴 사이가 가운데 값의 1.8배를 넘으면 사람 손이에요
  assert.equal(at(APPLE1, [50, 50, 50, 50, 95, 50, 50, 50, 50]), -1);
  assert.equal(at(APPLE1, [54, 54, 54, 54, 95, 54, 54, 54, 54]), 0);
  assert.equal(at('GPTEST00', [70]), -1, '바코드가 아니에요');
  assert.equal(at(APPLE1, [95]), -1);
  // 갤럭시 번호 일곱 자리는 끝 글쇠까지 같은 박자로 이어져야 해요: 사람이 빨리 친 숫자와 같아요
  assert.equal(at('1234567', [70]), 0);
  assert.equal(at('1234567', [70], 70, 5), 5);
  for (const [gaps, tap] of [[[70], null], [[70], 130], [[70], 250], [[40, 90], 70], [[70, 70, 70, 130, 70, 70], 70], [[95], 95], [[120], 120], [[90, 130, 75, 110, 85, 140], 90]]) assert.equal(at('1234567', gaps, tap), -1, `${gaps} · ${tap}`);
  assert.equal(at('123456', [70]), -1);
  assert.equal(at('12345678', [70]), -1);
});

test('keyMeter: 느린 일곱 자리는 바로 앞(1초 안)에 이어진 글이 있으면 긴 바코드의 뒷부분일 수 있어서 안 떼요. 1초 넘게 떨어진 일곱 자리 둘은 끝 글쇠가 없어도 찍개예요', () => {
  /** [글, 앞 글과의 사이]들을 70ms마다 쳐요. {fast, at, left}: 끝 글쇠가 tap 뒤에 왔을 때(null이면 안 왔을 때)의 답. */
  const got = (parts, tap = null) => {
    const m = L.keyMeter();
    const text = parts.map(p => p[0]).join('');
    let [time, i] = [1000, 0];
    for (const [part, gap] of parts) for (const [k] of [...part].entries()) { time += k ? 70 : gap; m.hit(time, i); i += 1; }
    const ok = (start, end) => (scan(text.slice(start, end)) || {}).kind === 'unit' || (scan(text.slice(start, end)) || {}).kind === 'ean' ? 2 : /^\d+$/.test(text.slice(start, end)) ? 1 : 0;
    return m.fast(time + (tap ?? 0), ok, tap !== null) ? [text.slice(m.at(ok)), ...m.left(ok).map(([a, b]) => text.slice(a, b))] : null;
  };
  assert.deepEqual(got([['1234567', 0]], 70), ['1234567']);
  assert.equal(got([[EAN.slice(0, 6), 0], [EAN.slice(6), 500]], 70), null, '상품 바코드의 뒤 7자리만 뗐어요');
  assert.deepEqual(got([['1234567', 0], ['7654321', 1500]], 70), ['7654321', '1234567']);
  assert.deepEqual(got([['1234567', 0], ['7654321', 1500]]), ['7654321', '1234567']);
  assert.deepEqual(got([['1234567', 0], ['7654321', 1500], [APPLE1, 9000]]), [APPLE1, '1234567', '7654321']);
  assert.equal(got([['1234567', 0], ['7654321', 600]]), null, '열네 자리 바코드가 갈라진 것일 수 있어요');
  assert.equal(got([['1234567', 0]]), null);
});

test('keyMeter: 1초 안에 이어진 조각들은 가장 그럴듯하게 읽히는 대로 나눠요. 어느 쪽인지 모르면 거기부터 한 덩어리로 둬요', () => {
  /** 5ms 찍개의 조각들을 0.5초씩 쉬며 쳐요 → [이번 것, ...앞의 것들]. */
  const got = (...parts) => {
    const m = L.keyMeter();
    const text = parts.join('');
    let [time, i] = [1000, 0];
    for (const part of parts) { for (const [k] of [...part].entries()) { time += k ? 5 : 500; m.hit(time, i); i += 1; } }
    const ok = (from, to) => wholeScan(text.slice(from, to));
    return m.fast(time, ok) ? [text.slice(m.at(ok)), ...m.left(ok).map(([a, b]) => text.slice(a, b))] : null;
  };
  const [ship, S1] = ['512345678904', `S${APPLE1}`];
  // 갈라진 것은 이어서, 따로 찍은 것은 따로
  assert.deepEqual(got(ship.slice(0, 5), ship.slice(5), S1), [S1, ship]);
  assert.deepEqual(got(ship.slice(0, 7), ship.slice(7), S1), [S1, ship]);
  assert.deepEqual(got(EAN.slice(0, 6), EAN.slice(6), '1234567'), ['1234567', EAN]);
  assert.deepEqual(got('1234567', EAN.slice(0, 6), EAN.slice(6)), [EAN, '1234567']);
  assert.deepEqual(got(APPLE1.slice(0, 5), APPLE1.slice(5), S1), [S1, APPLE1]);
  assert.deepEqual(got(ship, '1234567'), ['1234567', ship]);
  assert.deepEqual(got('1PMTXA3KH/A', APPLE1), [APPLE1, '1PMTXA3KH/A']);
  assert.deepEqual(got('1PMTX', 'A3KH/A', APPLE1), [APPLE1, '1PMTXA3KH/A']);
  assert.deepEqual(got('12', '34567', '7654321'), ['7654321', '1234567']);
  // 한 글자가 붙은 상품 바코드나 S + 열두 자(옛 아이폰)로도 읽히지만, 앞의 것이 갈라진 것이에요
  assert.deepEqual(got('SQW3RT5YU8', 'P', EAN), [EAN, 'SQW3RT5YU8P']);
  assert.deepEqual(got('SQW3RT5Y', 'U8P', '51', '23456789043'), ['5123456789043', 'SQW3RT5YU8P']);
  // 유심 번호처럼 하나가 이만큼 긴 것은 이어요
  assert.deepEqual(got('898230123456', '7890123'), ['8982301234567890123']);
  // 갈라진 송장 + 번호인지 번호 + 갈라진 송장인지 몰라요
  assert.deepEqual(got('5123456', '78904', '7654321'), ['5123456789047654321']);
  // 모르는 것은 거기까지만이에요. 그 뒤의 것은 읽어요
  assert.deepEqual(got('5123456', '78904', '7654321', EAN), [EAN, '5123456789047654321']);
  // 조각이 열이어도 가운데를 안 잘라요: 앞의 조각을 잊으면 송장의 뒷부분이 번호로 보여요
  assert.deepEqual(got('51234', '7654321', EAN.slice(0, 5), EAN.slice(5), S1.slice(0, 4), S1.slice(4), '4901542', '03237518', APPLE1.slice(0, 5), APPLE1.slice(5)),
    [APPLE1, '512347654321', EAN, S1, '490154203237518']);
  // 아는 바코드 앞의 조각은 못 읽은 것으로 따로 말해요. 한 글자는 사람이 친 것일 수 있어서 칸에 둬요
  assert.deepEqual(got('51234', EAN), [EAN, '51234']);
  assert.deepEqual(got('5', '1234567'), ['1234567']);
});

test('keyMeter: 느린 일곱 자리를 찍고 커서를 옮긴 뒤 또 찍으면, 앞의 자리를 믿지 않아요', () => {
  /** 70ms 찍개로 일곱 자리를 1.5초씩 쉬며 찍어요. 찍기 앞마다 커서가 jump만큼 옮겨져요 → 같이 넘기는 앞의 자리들. */
  const got = (...jumps) => {
    const m = L.keyMeter();
    let [time, at] = [1000, 0];
    for (const jump of jumps) {
      time += 1500;
      at += jump;
      for (let i = 0; i < 7; i += 1) { time += 70; m.hit(time, at); at += 1; }
    }
    return m.fast(time, () => 2) ? m.left(() => 2) : null;
  };
  assert.deepEqual(got(0, 0, 0), [[0, 7, false], [7, 14, false]]);
  assert.equal(got(0, 3), null);
  assert.equal(got(0, 0, 3), null, '옮기기 앞의 자리를 같이 넘겼어요');
  assert.deepEqual(got(0, 0, 3, 0), [[17, 24, false]]);
});

test('keyMeter: 찍는 도중에 칸이 바뀌면 센 것을 넘겨요. 사람이 치던 글이나 치고 쉬던 글은 안 넘겨요', t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const type = (m, n, gap, from, caret) => {
    for (let i = 0; i < n; i += 1) { now = from + i * gap; m.hit(now, caret + i); }
    return now;
  };
  const [a, b] = [L.keyMeter(), L.keyMeter()];
  let end = type(a, 5, 5, 1000, 4);
  assert.equal(a.pass(b, 0), 4);
  assert.equal(a.pass(b, 0), null, '두 번 넘겼어요');
  end = type(b, 5, 5, end + 5, 5);
  assert.deepEqual([b.fast(end + 5), b.at()], [true, 0], '앞 칸의 자리를 그대로 썼어요');
  type(a, 5, 80, 5000, 0);
  assert.equal(a.pass(b, 0), null, '아주 빨리 치는 사람 손이에요');
  a.reset();
  end = type(a, 5, 5, 9000, 0);
  now = end + 400;
  assert.equal(a.pass(b, 0), null, '치고 쉬고 있어요');
  // 손으로 막 친 두 글자도 치던 칸에 그대로 둬요. 찍개의 두 글자는 넘겨요
  for (const [gap, got] of [[80, null], [150, null], [5, 0]]) {
    a.reset();
    type(a, 2, gap, 20000 + gap * 100, 0);
    assert.equal(a.pass(b, 0), got, `${gap}ms`);
  }
});

test('scan: 번호 → 상품 바코드 차례면 앞의 번호들에, 상품 바코드 → 번호 차례면 뒤의 번호들에 붙어요', () => {
  const a = L.newList();
  shoot(a, APPLE1); shoot(a, APPLE2); shoot(a, EAN2); shoot(a, '1234567'); shoot(a, EAN);
  assert.deepEqual(a.rows.map(r => r.gtin), [EAN2, EAN2, EAN]);
  const b = L.newList();
  assert.equal(shoot(b, EAN2).what, 'hold');
  shoot(b, APPLE1); shoot(b, APPLE2); shoot(b, EAN); shoot(b, '1234567');
  assert.deepEqual(b.rows.map(r => r.gtin), [EAN2, EAN2, EAN]);
});

// 짧게 적은 차례: 숫자는 번호, 글자는 상품 바코드(W는 끝자리가 맞아서 상품 바코드로 읽힌 송장), i는 IMEI, x는 못 알아본 바코드, -1은 1을 [빼기],
// |는 [입고 완료], *는 새로 고침
const G = Object.fromEntries(['A', 'B', 'C', 'D', 'E', 'F', 'W'].map((k, i) => [k, k === 'W' ? '050123456781' : `88060976794${String(31 + i * 17).padStart(2, '0')}`.slice(0, 12)]).map(([k, x]) => [k, `${x}${(10 - ([...x].reduce((sum, d, i) => sum + Number(d) * (i % 2 ? 3 : 1), 0) % 10)) % 10}`]));
const no = i => String(3000000 + Number(i));
const play = (list, text) => {
  let last = null;
  for (const t of text.split(' ')) {
    if (t === 'i' || t === 'x') last = L.scanOther(list);
    else if (t === '|') {
      for (const r of list.rows) r.pick = r.pick || { model: S26 };
      look(list);
      const sends = L.startSends(list, { ...ENV, last: { supplier_id: 1, carrier: 'SKT', method: 'parcel' } }, uuid);
      for (const s of sends) L.doneSend(list, s.batch_id);
    } else if (t === '*') Object.assign(list, L.unpack(L.pack(list, 'a'), 'a'));
    else if (t[0] === '-') L.removeRow(list, row(list, no(t.slice(1))).id);
    else last = G[t] ? L.scanEan(list, G[t]) : L.scanUnit(list, scan(no(t)), 'scan', ENV);
  }
  return last;
};
/** 줄마다의 짝: '1A 2? 3' (?는 모름, 글자가 없으면 아직 안 찍었어요). */
const mates = list => list.rows.map(r => `${Number(r.number) - 3000000}${r.gtin ? Object.keys(G).find(k => G[k] === r.gtin) : ''}${r.gtin_doubt ? '?' : ''}`).join(' ');
const after = text => { const list = L.newList(); play(list, text); return mates(list); };
// 읽기 파일이 섞인 차례까지 아는 판인지. 옛 판이면 짝이 덜 나와서 줄마다 견주지 않고, 틀린 짝이 없는지만 봐요
const MIXED = pair(['1', '2', 'A', 'B'].map(t => (G[t] ? { kind: 'ean', gtin: G[t] } : scan(no(t))))).some(u => u.gtin_doubt);

test('scan: 찍을 때마다 읽기 파일의 pair로 처음부터 다시 짝지어요', () => {
  for (const text of ['1 A 2 B 3', 'A 1 B 2', '1 2 3 A 4 B', 'A 1 2 B 3', 'A 1 2 B', 'A 1 2 B 3 C', '1 A B 2', '1 A B 2 3 C', 'A 1 2 3 B', 'A B 1 2', 'A A 1 2', '1 2 A B', '1 1 A 2', '1 2 1 A']) {
    const want = pair(text.split(' ').map(t => (G[t] ? { kind: 'ean', gtin: G[t] } : scan(no(t))))).map(u => `${Number(u.number) - 3000000}${u.gtin ? Object.keys(G).find(k => G[k] === u.gtin) : ''}${u.gtin_doubt ? '?' : ''}`);
    if (MIXED) assert.equal(after(text), want.join(' '), text);
    else for (const [i, x] of after(text).split(' ').entries()) assert.ok(x === want[i] || /^\d\??$/.test(x), `${text}: ${x}`);
  }
});

test('scan: 번호를 먼저 찍다가 같은 상품 바코드가 두 번 오면, 뒤의 모델이 달라질 때 물어요', () => {
  // 한 상자를 두 번 찍었거나 번호를 빠뜨렸으면 2는 B, 이제 상품 바코드를 먼저 찍는 것이면 2는 A예요
  const list = L.newList();
  assert.deepEqual(['1', 'A', 'A', 'A'].map(t => play(list, t).what), ['new', 'pair', 'again', 'again']);
  // 찍개가 같은 것을 거듭 읽어도 차례가 끝없이 길어지지 않아요
  assert.equal(list.scans.length, 3);
  play(list, '2 B');
  assert.deepEqual([mates(list), L.pairAsk(list)], ['1A 2?', 'twice']);
  const same = L.unpack(L.pack(list, 'a'), 'a');
  L.settlePairs(list, true);
  play(list, '3 C');
  assert.deepEqual([mates(list), L.pairAsk(list)], ['1A 2B 3C', null]);
  L.settlePairs(same, false);
  play(same, '3 C 4');
  assert.deepEqual([mates(same), L.pairAsk(same)], ['1A 2A 3B 4C', null]);
  // 묻기 전에 여러 상자를 두 번 찍었어도 한 번만 답하면 돼요
  const many = L.newList();
  play(many, '1 A A 2 A A 3 B');
  L.settlePairs(many, true);
  assert.deepEqual([mates(many), L.pairAsk(many)], ['1A 2A 3B', null]);
  // 답한 뒤에도, 같은 모델 사이에서 번호를 또 빠뜨린 것은 따로 물어요
  const more = L.newList();
  play(more, '1 E E 3 F 4 F D 6 F 7 F');
  L.settlePairs(more, true);
  assert.deepEqual([mates(more), L.pairAsk(more)], ['1E 3F 4F 6? 7?', 'turn']);
  L.settlePairs(more, true);
  assert.deepEqual([mates(more), L.pairAsk(more)], ['1E 3F 4F 6F 7F', null]);
  // 뒤도 같은 모델이면 어느 쪽이든 같아서 안 물어요. 넣은 뒤에 찍은 것도 그래요
  assert.equal(after('1 A A 2 A'), '1A 2A');
  assert.equal(after('1 A A | 2 B'), '2B');
});

test('scan: 번호를 하나 못 찍어서 상품 바코드가 남으면 그 뒤의 짝은 모른다고 해요. 사람이 알려 주면 풀려요', () => {
  assert.equal(after('1 A B 3 C'), '1A 3?');
  assert.equal(after('1 A B 3 C 4 D'), '1A 3? 4?');
  const list = L.newList();
  play(list, '1 A B 3 C 4 D');
  assert.equal(L.pairAsk(list), 'turn');
  L.settlePairs(list, true);
  assert.deepEqual([mates(list), L.pairAsk(list)], ['1A 3C 4D', null]);
  play(list, '2 B 5 E');
  assert.equal(mates(list), '1A 3C 4D 2B 5E');
  // 빠뜨린 번호를 뒤늦게 찍어서 바코드 수가 맞아져도, 저절로 믿지 않아요
  assert.equal(after('1 A B 3 C 4 D 2').slice(0, 8), '1A 3? 4?');
  // 이제 바코드를 먼저 찍는 것이면 그 앞은 잊어요
  const b = L.newList();
  play(b, '1 A | B 2 C 3 D');
  L.settlePairs(b, false);
  assert.deepEqual([mates(b), L.pairAsk(b)], ['2B 3C', null]);
  play(b, '4 E 5');
  assert.equal(mates(b), '2B 3C 4D 5E');
  // 노란 줄을 모두 빼고 그 상자들을 다시 찍어도 풀려요
  assert.equal(after('1 A B 3 C 4 D -3 -4 2 B 3 C 4 D'), '1A 2B 3C 4D');
});

test('scan: 번호 대신 IMEI나 다른 바코드를 찍거나, 찍은 번호를 빼도 뒤의 짝이 안 밀려요', () => {
  for (const slip of ['i', 'x', '2 -2']) {
    assert.equal(after(`1 A ${slip} B 3 C 4 D`), '1A 3C 4D', slip);
    assert.equal(after(`A 1 B ${slip} C 3 D 4`), '1A 3C 4D', slip);
  }
  // 한 상자에서 IMEI와 번호를 둘 다 찍은 것도요
  for (const text of ['1 A i 2 B 3 C', '1 A 2 i B 3 C', '1 A 2 B i 3 C', 'i 1 A 2 B 3 C', '1 i A 2 B 3 C']) assert.equal(after(text), '1A 2B 3C', text);
  // 첫 상자부터 그러면 번호 먼저인지 몰라서 물어요
  assert.equal(after('i A 2 B'), '2?');
  // IMEI를 찍자마자 앞의 짝도 다시 봐요: 바로 [입고 완료]를 누를 수 있어요
  if (MIXED) assert.equal(after('1 2 A B 3 4 C'), '1A 2A 3B 4C');
  if (MIXED) assert.equal(after('1 2 A B 3 4 C i'), '1A 2A 3? 4?');
  // 짝이 있는 번호를 다시 찍으면 그 뒤의 바코드도 그 번호의 것이에요. 이미 붙은 것은 안 바꿔요
  assert.equal(after('1 A 2 B 1 C 3 D'), '1A 2B 3D');
  assert.equal(after('1 A 2 -2 2 B 3 C'), '1A 2B 3C');
  assert.equal(after('1 A 2 B -2 2 3 C'), '1A 2B 3C');
});

test('scan: 번호와 IMEI가 같이 든 네모 코드처럼 글로 읽히는 것을 찍어도, 그 번호의 차례로 짝지어요', () => {
  const box = (list, i) => paste(list, `${no(i)},490154203237518`, ENV, 'scan');
  const list = L.newList();
  play(list, '1 A');
  box(list, 2);
  play(list, 'B 3 C');
  assert.equal(mates(list), '1A 2B 3C');
  const b = L.newList();
  play(b, 'A 1 B');
  box(b, 2);
  // 다음 것을 찍기 전에 바로 붙어요
  assert.equal(mates(b), '1A 2B');
  play(b, 'C 3');
  assert.equal(mates(b), '1A 2B 3C');
});

test('scan: 번호와 바코드 사이에 새로 고치거나 [입고 완료]를 눌러도 뒤의 짝이 안 밀려요', () => {
  assert.equal(after('1 A 2 * B 3 C'), '1A 2B 3C');
  assert.equal(after('A 1 B * 2 C 3'), '1A 2B 3C');
  // 앞 묶음의 마지막 번호에 늦게 찍은 바코드인지, 상품 바코드를 먼저 찍는 사람이 첫 바코드를 못 찍었던 것인지 몰라서 물어요
  const list = L.newList();
  assert.equal(play(list, '1 A 2 | B').what, 'maybe');
  play(list, '3 C 4 D');
  assert.deepEqual([mates(list), L.pairAsk(list)], ['3? 4?', 'maybe']);
  L.settlePairs(list, true);
  assert.equal(mates(list), '3C 4D');
  // 번호를 먼저 찍는다고 답했으면 앞 번호의 것이에요
  const said = L.newList();
  play(said, '1 A 2');
  assert.equal(L.endPairs(said), true);
  L.settlePairs(said, true);
  assert.equal(play(said, '| B').what, 'past');
  play(said, '3 C 4 D');
  assert.deepEqual([mates(said), L.pairAsk(said)], ['3C 4D', null]);
  assert.equal(after('1 A 2 B | 3 C 4 D'), '3C 4D');
  assert.equal(after('A 1 B 2 | C 3 D 4'), '3C 4D');
  // 같은 모델이 이어지면 남은 바코드가 다음 번호의 것인지(상품 바코드를 먼저 찍어요), 앞 번호의 것인지(차례를 바꿨어요) 몰라요
  for (const [text, missed, want] of [['A 1 B | 2 C 3', false, '2B 3C'], ['A 1 B 2 B | 3 C 4', false, '3B 4C'], ['A 1 A | A 2 B 3', false, '2A 3B'], ['A 1 B 2 3 B | 4 C', true, '4C'], ['1 A A 2 | B 3 C 4', false, '3B 4C'], ['A 1 B 2 B | 3 B 4 B | 5 C 6', false, '5B 6C']]) {
    const some = L.newList();
    play(some, text);
    assert.equal(L.pairAsk(some), 'maybe', text);
    L.settlePairs(some, missed);
    assert.deepEqual([mates(some), L.pairAsk(some)], [want, null], text);
  }
  // 번호만 찍고 넣은 뒤면(여러 대나 여러 번이어도), 이어 온 바코드가 그 번호의 것인지 다음 번호의 것인지 몰라요
  for (const text of ['1 2 | A 3 B', '1 | 2 | A 3 B', '1 | 5 F | A 3 B']) {
    const some = L.newList();
    play(some, text);
    assert.deepEqual([mates(some), L.pairAsk(some)], ['3?', 'maybe'], text);
    L.settlePairs(some, true);
    assert.equal(mates(some), '3B', text);
  }
  const one = L.newList();
  play(one, '1 | B 2 C');
  assert.deepEqual([mates(one), L.pairAsk(one)], ['2?', 'maybe']);
  L.settlePairs(one, true);
  assert.equal(mates(one), '2C');
  const two = L.newList();
  play(two, '1 | B 2 C');
  L.settlePairs(two, false);
  play(two, '3');
  assert.equal(mates(two), '2B 3C');
});

test('scan: 마지막 상자의 번호를 못 찍고 [입고 완료]를 누르면, 남은 상품 바코드가 다음 택배에 말없이 안 붙고 물어요', () => {
  const list = L.newList();
  play(list, '1 A 2 B C |');
  // 묻고 있는 동안에는 찍은 바코드를 다음 번호에 붙인다고 말하지 않아요
  assert.deepEqual(['4 D', '5 E'].map(t => play(list, t).what), ['maybe', 'maybe']);
  assert.deepEqual([mates(list), L.pairAsk(list)], ['4? 5?', 'maybe']);
  L.settlePairs(list, true);
  assert.deepEqual([mates(list), L.pairAsk(list)], ['4D 5E', null]);
  // 이제 상품 바코드를 먼저 찍는 것이면 다음 번호의 것이에요
  const b = L.newList();
  play(b, '1 A B | 3 C 4');
  L.settlePairs(b, false);
  assert.deepEqual([mates(b), L.pairAsk(b)], ['3B 4C', null]);
  // 상품 바코드를 먼저 찍던 사람의 것처럼 보여도, 번호를 먼저 찍는 사람이 첫 번호를 못 찍은 것과 똑같아서 물어요
  const d = L.newList();
  play(d, 'A 1 B C | 3 D 4');
  assert.deepEqual([mates(d), L.pairAsk(d)], ['3? 4?', 'maybe']);
  L.settlePairs(d, false);
  assert.equal(mates(d), '3C 4D');
  // 짝을 묻고 있는 채로 넣어도, 마지막 상품 바코드가 누구의 것인지는 아직 몰라요
  const e = L.newList();
  play(e, '1 A B 3 C 4 D | 5 E');
  assert.deepEqual([mates(e), L.pairAsk(e)], ['5?', 'maybe']);
  L.settlePairs(e, true);
  assert.equal(mates(e), '5E');
  // 찍다가 글을 붙여도 그래요
  const f = L.newList();
  play(f, 'A 1 B C');
  paste(f, `UIP17PR-256 실버 ${APPLE1}`);
  play(f, '3 D 4');
  assert.equal(L.pairAsk(f), 'spare');
  // 어느 쪽으로 읽어도 같은 번호는 바로 붙어도 돼요
  for (const [i, gtin] of [[1, G.A], [3, G.C], [4, G.D]]) assert.ok([null, gtin].includes(row(f, no(i)).gtin), `${i}`);
  L.settlePairs(f, false);
  assert.deepEqual([1, 3, 4].map(i => row(f, no(i)).gtin), [G.A, G.C, G.D]);
  // 답하기 전에 붙인 것만 또 넣어도 남아 있어요
  const c = L.newList();
  play(c, '1 A B |');
  paste(c, `UIP17PR-256 실버 ${APPLE1}`);
  play(c, '| 3 C');
  assert.deepEqual([mates(c), L.pairAsk(c)], ['3?', 'maybe']);
});

test('scan: 짝을 몰라서 묻고 있는 동안에는, 그 뒤에 찍은 번호도 맞는 것처럼 붙지 않아요', () => {
  // 번호를 하나 빠뜨린 사람이 마지막 상품 바코드를 찍기 전이에요. 4는 C가 아니라 이어 찍을 D의 것이에요
  for (const [text, was] of [['1 A B 3 C 4', /^1A 3\? 4\??$/], ['1 A B 3 C 4 D 5', /^1A 3\? 4\? 5\??$/], ['1 | C A 3 C 4', /^3\? 4\??$/]]) assert.match(after(text), was, text);
  const list = L.newList();
  play(list, '1 A B 3 C 4');
  // 이어 찍은 상품 바코드도 짝을 모른다고 해요
  const last = play(list, 'D');
  assert.deepEqual([last.what, last.ids], ['doubt', [row(list, no(4)).id]]);
  L.settlePairs(list, true);
  assert.deepEqual([mates(list), L.pairAsk(list)], ['1A 3C 4D', null]);
  // 답하지 않고 넣은 뒤에 늦게 찍은 마지막 상자의 바코드도 다음 번호에 말없이 안 붙어요
  const b = L.newList();
  play(b, '1 A B 3 C 4 D 5 | E 6 F');
  assert.deepEqual([mates(b), L.pairAsk(b)], ['6?', 'maybe']);
  L.settlePairs(b, true);
  assert.equal(mates(b), '6F');
});

// 첫 택배의 상자 하나를 잘못 찍은 것들: [무엇을, 첫 택배, 번호를 먼저 찍는 사람인지, 답한 뒤의 짝]
const SLIPS = [
  ['첫 번호를 못 찍음', 'A 2 B 3 C', true, '2B 3C'],
  // 1과 2는 상품 바코드 하나로 함께 정했다고 따로 말해요
  ['첫 상자만 차례를 바꿈', 'A 1 2 B 3 C', true, '1B 2B 3C'],
  ['송장을 먼저 찍음', 'W 1 A 2 B 3 C', true, '1A 2B 3C'],
  ['첫 번호 대신 IMEI', 'A i 2 B i 3 C i', true, '2B 3C'],
  ['첫 상품 바코드를 못 찍음', '1 B 2 C 3', false, '1 2B 3C'],
  ['첫 상품 바코드를 못 찍음(뒤에 IMEI)', '1 i B 2 i C 3 i', false, '1 2B 3C'],
];

test('scan: 첫 택배에서 상자 하나를 잘못 찍었어도 다음 택배부터 모델이 말없이 밀리지 않아요', () => {
  for (const [slip, first, unit] of SLIPS) {
    for (const end of ['|', '| *']) {
      const list = L.newList();
      play(list, `${first} ${end}`);
      for (const boxes of ['4D 5E', '6F 7A', '8B']) {
        play(list, boxes.split(' ').map(x => (unit ? `${x[0]} ${x[1]}` : `${x[1]} ${x[0]}`)).join(' '));
        for (const [i, x] of mates(list).split(' ').entries()) assert.ok(x === boxes.split(' ')[i] || (/^\d\?$/.test(x) && L.pairAsk(list)), `${slip}: ${boxes} → ${mates(list)}`);
        play(list, end);
      }
    }
  }
});

test('scan: 짝이 하나 남은 채 [입고 완료]를 누르면 그 택배부터 물어요. 한 번 답하면 풀려요', () => {
  for (const [slip, first, unit, want] of SLIPS) {
    const list = L.newList();
    play(list, first);
    assert.equal(L.pairAsk(list), null, slip);
    assert.equal(L.endPairs(list), true, slip);
    assert.equal(L.pairAsk(list), unit ? 'spare' : 'bare', slip);
    for (const x of mates(list).split(' ')) assert.ok(/^\d\?$/.test(x) || want.includes(x), `${slip}: ${mates(list)}`);
    // 답하지 않고 또 누르면 모르는 채로 들어가요(보내기를 막지는 않아요)
    const skip = L.unpack(L.pack(list, 'a'), 'a');
    assert.equal(L.endPairs(skip), false, slip);
    assert.equal(mates(skip), mates(list), slip);
    L.settlePairs(list, unit);
    assert.deepEqual([mates(list), L.pairAsk(list), L.endPairs(list)], [want, null, false], slip);
    assert.equal(L.shared(list).length, want === '1B 2B 3C' ? 1 : 0, slip);
    // 다음 택배도 그 차례로 이어져요
    play(list, `| ${unit ? '4 D 5 E' : 'D 4 E 5'}`);
    assert.deepEqual([mates(list), L.pairAsk(list), L.endPairs(list)], ['4D 5E', null, false], slip);
  }
});

test('scan: 남은 것이 정말 마지막 상자의 것이면, 그렇다고 답한 짝이 그대로예요. 또 누르면 안 물어요', () => {
  // 상품 바코드를 먼저 찍는데 마지막 번호를 못 찍었어요
  const list = L.newList();
  play(list, 'A 1 B 2 C');
  assert.deepEqual([L.endPairs(list), mates(list)], [true, '1? 2?']);
  L.settlePairs(list, false);
  assert.deepEqual([mates(list), L.endPairs(list)], ['1A 2B', false]);
  const later = L.unpack(L.pack(list, 'a'), 'a');
  // 그 번호를 마저 찍으면 붙어요
  play(list, '3');
  assert.deepEqual([mates(list), L.endPairs(list)], ['1A 2B 3C', false]);
  play(later, '| D 4 E 5');
  assert.deepEqual([mates(later), L.pairAsk(later)], ['4D 5E', null]);
  // 번호를 먼저 찍는데 마지막 상품 바코드를 못 찍었어요. 한 번 답했으면 다음 택배에서 또 그래도 안 물어요
  const b = L.newList();
  play(b, '1 A 2 B 3');
  assert.deepEqual([L.endPairs(b), mates(b)], [true, '1? 2? 3?']);
  L.settlePairs(b, true);
  assert.deepEqual([mates(b), L.endPairs(b)], ['1A 2B 3', false]);
  play(b, '| 4 D 5');
  assert.deepEqual([mates(b), L.pairAsk(b), L.endPairs(b)], ['4D 5', null, false]);
  // 상품 바코드를 하나도 안 찍었거나, 어느 쪽으로 읽어도 같거나, 모델을 손으로 골랐으면 물을 것이 없어요
  for (const text of ['1 2 3', '1 A 2 B | 3 4', 'A', 'A 1 B 2', '1 A 2 B', '1 A i', 'i 1 A 2 B']) {
    const c = L.newList();
    play(c, text);
    const was = JSON.stringify(c);
    assert.equal(L.endPairs(c), false, text);
    assert.equal(JSON.stringify(c), was, text);
  }
  const hand = L.newList();
  play(hand, 'A 2 B 3 C');
  for (const r of hand.rows) r.pick = { model: S26 };
  assert.equal(L.endPairs(hand), false);
  assert.equal(mates(hand), '2A 3B');
});

test('scan: 상품 바코드를 먼저 찍는데 마지막 상자만 거꾸로 찍었으면, 답한 뒤에도 그 번호에 앞의 것이 말없이 안 붙어요', () => {
  for (const [text, more, want] of [
    // 그 상자의 번호를 다시 찍으면 남은 것이 붙고, 다른 번호를 찍으면 그 번호의 것이에요
    ['A 1 B 2 3 C', '3', '1A 2B 3C'], ['A 1 B 2 3 C', '4', '1A 2B 3B 4C'], ['A 1 2 B', '2 C 3', '1A 2B 3C'], ['A 1 2 B', '3', '1A 2A 3B'],
    ['A 1 i 2 B i', '2 i', '1A 2B'], ['A 1 i B 2 i 3 C i', '4 i', '1A 2B 3B 4C'],
  ]) {
    const list = L.newList();
    play(list, text);
    assert.deepEqual([L.endPairs(list), L.pairAsk(list)], [true, 'spare'], text);
    L.settlePairs(list, false);
    const last = mates(list).split(' ').at(-1);
    // 섞인 차례도 읽는 파일이면 거꾸로 찍은 것까지 알아봐요
    assert.ok(/^\d\?$/.test(last) || (MIXED && last === `${last[0]}${text.match(/([A-F])[ i]*$/)[1]}`), `${text}: ${mates(list)}`);
    assert.deepEqual([L.pairAsk(list), L.endPairs(list)], [null, false], text);
    play(list, '*');
    assert.equal(mates(list).split(' ').at(-1), last, `${text} *`);
    play(list, more);
    assert.deepEqual([mates(list), L.pairAsk(list), L.endPairs(list)], [want, null, false], `${text} ${more}`);
  }
});

test('scan: 상품 바코드를 먼저 찍는 사람이 새 상품 바코드와 함께 다시 찍은 번호는, 다른 것이 붙어 있다고 알려요', () => {
  for (const [text, has] of [['A 1 B 1', true], ['A 1 A 1', false], ['A 1 B 2 B 1', true], ['A 1 1', false], ['1 A 1', false], ['1 A 2 B 1', false]]) {
    const list = L.newList();
    const { what, clash } = play(list, text);
    assert.deepEqual([what, clash, L.pairAsk(list)], ['same', has, null], text);
    assert.equal(mates(list).split(' ')[0], '1A', text);
  }
});

test('scan: 남은 짝을 묻는 동안 그 줄을 모두 빼고 다시 찍으면 처음부터예요. 빼 둔 번호 때문에 묻지는 않아요', () => {
  const list = L.newList();
  play(list, 'A 2 B 3 C');
  assert.equal(L.endPairs(list), true);
  play(list, '-2 -3 1 A 2 B 3 C');
  assert.deepEqual([mates(list), L.pairAsk(list), L.endPairs(list)], ['1A 2B 3C', null, false]);
  // 잘못 찍어서 뺀 마지막 번호에는 상품 바코드가 없어도 돼요
  const b = L.newList();
  play(b, '1 A 2 B 3 -3');
  assert.deepEqual([L.endPairs(b), mates(b)], [false, '1A 2B']);
});

test('scan: 짝이 하나 남은 채 글을 붙여도 그 앞의 짝이 말없이 밀린 채로 굳지 않아요', () => {
  const list = L.newList();
  play(list, 'A 2 B 3 C');
  paste(list, `UIP17PR-256 실버 ${APPLE1}`);
  const pick = () => [2, 3].map(i => row(list, no(i)).gtin);
  assert.deepEqual([pick(), L.pairAsk(list)], [[null, null], 'spare']);
  L.settlePairs(list, true);
  assert.deepEqual([pick(), L.pairAsk(list), row(list, APPLE1).gtin], [[G.B, G.C], null, null]);
  play(list, '4 D');
  assert.equal(row(list, no(4)).gtin, G.D);
});

test('scan: 제대로 찍는 사람에게는 어느 차례로 찍어도 [입고 완료] 때 새로 묻지 않아요', () => {
  for (const box of ['1 A', 'A 1', '1 i A', 'i 1 A', '1 A i', 'A i 1', 'A 1 i']) {
    const list = L.newList();
    for (const boxes of ['1A 2B 3B', '4C', '5C 6A', '7D 8E 9E']) {
      for (const x of boxes.split(' ')) play(list, box.replace('1', x[0]).replace('A', x[1]));
      assert.deepEqual([mates(list), L.pairAsk(list), L.endPairs(list)], [boxes, null, false], `${box}: ${boxes}`);
      play(list, '|');
    }
  }
  // 사이에 사람이 바뀌어도요
  assert.equal(after('1 A 2 B | 3 C | D 4 E 5').replace(/\?/g, ''), '4 5');
  assert.equal(after('A 1 B 2 | 3 C 4 D'), '3C 4D');
});

test('scan: 상자마다 IMEI → 상품 바코드 → 번호로 찍는 사람도 모델이 말없이 안 밀리고, 한 번 답하면 다음 택배부터 안 물어요', () => {
  const parcels = ['i A 1', 'i B 2 i C 3', 'i D 4 i A 5', 'i E 6 i F 7 i F 8'];
  const want = ['1A', '2B 3C', '4D 5A', '6E 7F 8F'];
  const list = L.newList();
  for (const [i, p] of parcels.entries()) {
    play(list, p);
    for (const x of mates(list).split(' ')) assert.ok(/^\d\?$/.test(x) || want[i].includes(x), `${p}: ${mates(list)}`);
    assert.equal(L.pairAsk(list), 'maybe', p);
    play(list, '|');
  }
  const b = L.newList();
  play(b, parcels[0]);
  L.settlePairs(b, false);
  for (const [i, p] of parcels.entries()) {
    if (i) play(b, p);
    assert.deepEqual([mates(b), L.pairAsk(b), L.endPairs(b)], [want[i], null, false], p);
    play(b, i % 2 ? '|' : '| *');
  }
  // 첫 상자에서 IMEI를 두 번 찍었어도요
  assert.equal(after('i i A 1 i B 2'), '1? 2?');
});

test('scan: 잘못 찍은 줄을 빼고 다시 찍으면 새로 찍은 상품 바코드가 그 번호의 것이에요', () => {
  for (const [text, want] of [
    // 번호를 먼저 찍는 사람: 맞는 것을 한 번 더 찍어 본 뒤 빼든, 바로 빼든
    ['2 C B -2 2 B', '2B'], ['2 C -2 2 B', '2B'], ['1 A 2 C B -2 2 B 3 D', '1A 2B 3D'], ['1 A 2 C -2 2 B 3 D', '1A 2B 3D'],
    ['1 A 2 C 2 B -2 2 B 3 D', '1A 2B 3D'], ['1 A 2 C 2 B -2 2 3 D', '1A 2B 3D'],
    // 상품 바코드를 먼저 찍는 사람
    ['C 2 -2 B 2', '2B'], ['A 1 C 2 -2 B 2', '1A 2B'], ['A 1 C 2 -2 B 2 D 3', '1A 2B 3D'], ['A 1 C 2 B -2 2 D 3', '1A 2B 3D'], ['A 1 C 2 B -2 B 2 D 3', '1A 2B 3D'],
    // 두 번 고쳐도, 다시 찍은 것도 틀려서 또 빼도 마지막에 찍은 것이에요
    ['1 A 2 C -2 2 D -2 2 B 3 E', '1A 2B 3E'], ['A 1 C 2 -2 D 2 -2 B 2 E 3', '1A 2B 3E'],
    // 앞의 상자를 뒤늦게 고쳐도 다른 짝은 그대로예요
    ['1 C 2 B 3 D -1 1 A 4 E', '2B 3D 1A 4E'], ['C 1 B 2 D 3 -1 A 1 E 4', '2B 3D 1A 4E'],
    // 번호만 다시 찍었으면 앞에서 찍은 것이 그대로 붙어요
    ['1 A 2 B -2 2 3 C', '1A 2B 3C'], ['A 1 B 2 -2 2 C 3', '1A 2B 3C'], ['1 A 2 B -1 1 3 C', '2B 1A 3C'],
  ]) {
    const list = L.newList();
    play(list, text);
    assert.deepEqual([mates(list), L.pairAsk(list), L.endPairs(list)], [want, null, false], text);
  }
  // 새로 찍은 것이 붙었다고 바로 말해요
  const list = L.newList();
  play(list, '1 A 2 C -2 2');
  const { what, ids } = play(list, 'B');
  assert.deepEqual([what, ids], ['pair', [row(list, no(2)).id]]);
  // 앞의 택배로 보낸 번호를 다시 찍고 다른 상품 바코드를 찍은 것도 그래요
  assert.equal(after('1 A 2 B | 2 C 3 D'), '2C 3D');
});

test('scan: 상품 바코드로 읽힌 송장 바코드는, 그렇다고 답하면 짝에서만 빠져요', () => {
  // 폰 상자의 것처럼 생긴 것(88 · 0 · 19로 시작)과 서버가 아는 것은 송장이라고 안 해요
  const list = L.newList();
  const paper = G.W.slice(1);
  assert.deepEqual([G.W, '6012345678904', EAN, EAN2, '0885900000008', '0012345678905'].map(g => L.waybillOf(list, g)), [paper, '6012345678904', '', '', '', '']);
  for (const [text, ask, want, more, next] of [
    // 번호를 먼저 찍는 사람이 첫 상자 앞에서 송장부터 찍었어요. 다음 택배에서도요
    ['W 1 A 2 A 3 B 4 C', 'spare', '1A 2A 3B 4C', '| W 5 D 6 E', '5D 6E'],
    // 상품 바코드를 먼저 찍는 사람이 마지막에 송장을 찍었어요
    ['A 1 B 2 W', 'spare', '1A 2B', '| C 3 D 4', '3C 4D'],
    // 앞에 넣은 번호의 상품 바코드를 기다리는 중이었어요
    ['1 | W 2 B 3 C', 'maybe', '2B 3C', '4 D', '2B 3C 4D'],
    ['1 A 2 B W 3 C 4 D', 'turn', '1A 2B 3C 4D', '5 E', '1A 2B 3C 4D 5E'],
  ]) {
    const x = L.newList();
    play(x, text);
    assert.equal(L.endPairs(x), ask === 'spare', text);
    assert.deepEqual([L.pairAsk(x), L.waybills(x)], [ask, [G.W]], text);
    const { token } = L.track(x, () => L.dropEan(x, G.W));
    assert.deepEqual([mates(x), L.pairAsk(x), L.endPairs(x)], [want, null, false], text);
    // 되돌리면 도로 물어요
    const back = L.unpack(L.pack(x, 'a'), 'a');
    L.undo(back, token);
    assert.equal(L.pairAsk(back), ask, text);
    play(x, more);
    if (L.waybills(x).length) L.dropEan(x, G.W);
    assert.deepEqual([mates(x), L.pairAsk(x), L.endPairs(x)], [next, null, false], `${text} ${more}`);
  }
  // 찍자마자 답해도 돼요
  play(list, 'W');
  L.dropEan(list, G.W);
  play(list, '1 A 2 B');
  assert.deepEqual([mates(list), L.pairAsk(list), L.endPairs(list)], ['1A 2B', null, false]);
  // 폰 상자의 것뿐이면 송장이냐고 안 물어요
  const b = L.newList();
  play(b, 'A 2 B 3 C');
  assert.deepEqual([L.endPairs(b), L.pairAsk(b), L.waybills(b)], [true, 'spare', []]);
  const c = L.newList();
  play(c, 'W 1');
  look(c, r => (r.gtin ? { model: SILVER, how: 'gtin', group: `gtin:${r.gtin}` } : {}));
  assert.equal(L.waybillOf(c, G.W), '');
});

test('scan: 한 가지 차례로 찍는 동안에는 무엇이 끼어들어도 틀린 짝이 확실한 것처럼 붙지 않아요', () => {
  let seed = 7;
  const dice = max => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % max; };
  let sure = 0;
  // 0 사이에 다른 것이 끼어들어요 · 1 번호를 통째로 못 찍는 상자가 있어요(첫 상자부터 그러면 상품 바코드를 먼저 찍은 것과 똑같아서 빼요) ·
  // 2 번호를 먼저 찍는데 상품 바코드를 못 찍는 상자가 있어요 · 3 찍는 차례가 한 번 바뀌어요(섞인 차례도 읽는 파일일 때만)
  for (let run = 0; run < (MIXED ? 6000 : 4500); run += 1) {
    const kind = Math.floor(run / 1500);
    let first = run % 2 || kind === 2 ? 'unit' : 'ean';
    const turn = kind === 3 ? 2 + dice(6) : 0;
    const list = L.newList();
    const truth = {};
    let text = '';
    for (let i = 1; i <= 7; i += 1) {
      const g = i > 1 && dice(3) === 0 ? truth[i - 1] : 'ABCDEF'[dice(6)];
      const slip = dice(12);
      truth[i] = g;
      if (i === turn) first = first === 'unit' ? 'ean' : 'unit';
      const unit = slip === 0 ? 'i' : slip === 1 ? 'x' : slip === 2 ? `${i} ${i}` : slip === 3 ? `i ${i}` : slip === 4 ? `${i} -${i}` : slip === 5 ? `${i} -${i} ${i}` : `${i}`;
      const ean = slip === 6 && first === 'unit' ? `${g} ${g}` : g;
      const mid = slip === 7 ? ' * ' : slip === 8 && first === 'unit' ? ' | ' : ' ';
      const whole = first === 'unit' ? `${i} ${g}` : `${g} ${i}`;
      const box = kind === 0 ? (first === 'unit' ? unit + mid + ean : ean + mid + unit) : kind === 1 ? (slip < 2 && text ? g : whole) : kind === 2 && slip < 2 ? `${i}` : whole;
      play(list, box);
      text += ` ${box}`;
      // 상자마다 봐요. 하나로 함께 정했다고 말한 번호들은 물은 것이에요
      const told = L.shared(list).flatMap(s => s.rows.map(r => r.number));
      for (const m of mates(list).split(' ').filter(x => /[A-F]/.test(x) && !told.includes(no(parseInt(x, 10))))) {
        sure += 1;
        assert.equal(m, `${parseInt(m, 10)}${truth[parseInt(m, 10)]}`, text);
      }
      if (kind ? dice(5) === 0 : slip === 9) { play(list, '|'); text += ' |'; }
    }
  }
  assert.ok(sure > 40000, `확실한 짝 ${sure}개`);
});

test('scan: 번호 여럿에 함께 붙은 상품 바코드는 넣을 때까지 표시하고, 마지막 번호에만 남길 수 있어요', () => {
  const list = L.newList();
  for (const x of [APPLE1, APPLE2, APPLE3]) shoot(list, x);
  look(list);
  shoot(list, EAN2);
  look(list);
  shoot(list, '1234567'); shoot(list, EAN);
  const groups = x => L.shared(x).map(s => [s.last, ...s.rows.map(r => r.number)]);
  assert.deepEqual(groups(list), [[`apple:${APPLE3}`, APPLE1, APPLE2, APPLE3]]);
  assert.match(texts(list, APPLE1), /상품 바코드 하나로 함께 정한 모델이에요/);
  assert.doesNotMatch(texts(list, '1234567'), /함께/);
  // 마지막 번호를 빼도 나머지는 여전히 몰라요. 마지막 것만 남으면 그 상자의 것이에요
  const gone = L.removeRow(list, row(list, APPLE3).id);
  assert.deepEqual(groups(list), [[`apple:${APPLE3}`, APPLE1, APPLE2]]);
  L.undo(list, gone);
  const two = [APPLE1, APPLE2].map(x => L.removeRow(list, row(list, x).id));
  assert.deepEqual(groups(list), []);
  for (const t of two.reverse()) L.undo(list, t);
  look(list);
  assert.equal(L.onlyLast(list, L.shared(list)[0].last), 2);
  assert.deepEqual(L.takeAsk(list).body.rows.map(x => [x.number, x.gtin]), [[APPLE1, null], [APPLE2, null]]);
  shoot(list, '7654321'); shoot(list, EAN);
  assert.deepEqual(list.rows.map(x => x.gtin), [null, null, EAN2, EAN, EAN]);
  assert.doesNotMatch(list.rows.map(r => texts(list, r.number)).join(), /함께/);
  // 손으로 고른 모델이면 말하지 않아요. 상품 바코드를 먼저 찍고 번호 여럿을 찍은 것도요
  const b = L.newList();
  play(b, '1 2 A');
  b.rows[0].pick = { model: S26 };
  assert.doesNotMatch(texts(b, no(1)), /함께/);
  assert.equal(groups(b).length, 1);
  b.rows[1].pick = { model: S26 };
  assert.deepEqual(groups(b), []);
  for (const text of ['A 1 2 B 3', 'A 1 2 A 3']) {
    const c = L.newList();
    play(c, text);
    assert.deepEqual([mates(c), groups(c)], [text === 'A 1 2 B 3' ? '1A 2A 3B' : '1A 2A 3A', []]);
  }
  // 바로 앞의 상자가 같은 상품 바코드여도, 못 찍은 상자의 모델은 짐작이라 말해요
  const d = L.newList();
  play(d, '1 A 2 3 A 4 5 A 6 A');
  assert.deepEqual(groups(d), [[`samsung:${no(3)}`, no(2), no(3)], [`samsung:${no(5)}`, no(4), no(5)]]);
  // 그사이 보낸 줄은 그대로예요
  b.rows[1].pick = null;
  const [{ last }] = L.shared(b);
  row(b, no(1)).send = 'x';
  assert.equal(L.onlyLast(b, last), 0);
  assert.equal(row(b, no(1)).gtin, G.A);
});

test('scan: 붙은 상품 바코드가 생긴 줄만 서버에 다시 물어요', () => {
  const list = L.newList();
  shoot(list, APPLE1);
  look(list);
  shoot(list, APPLE2);
  look(list);
  assert.equal(L.takeAsk(list), null);
  shoot(list, EAN2);
  assert.deepEqual(L.takeAsk(list).body.rows.map(r => [r.number, r.gtin]), [[APPLE1, EAN2], [APPLE2, EAN2]]);
});

test('scan: 같은 상품 바코드를 두 번 찍어도 다음 번호에 붙지 않아요', () => {
  const list = L.newList();
  shoot(list, APPLE1); shoot(list, EAN2);
  assert.equal(shoot(list, EAN2).what, 'again');
  shoot(list, '1234567'); shoot(list, EAN);
  // 애플 상자의 상품 바코드가 갤럭시 것이 아닌 줄 아는 읽기 파일이면 묻지도 않아요
  assert.deepEqual(list.rows.map(r => [r.gtin, r.gtin_doubt]), [[EAN2, false], MIXED ? [EAN, false] : [null, true]]);
  // 두 번 찍은 것이라고 한 번 답하면, 이 택배에서는 또 두 번 찍어도 안 물어요
  const b = L.newList();
  play(b, '1 A A 2 B');
  L.settlePairs(b, true);
  play(b, 'B 3 C C 4 D');
  assert.deepEqual([mates(b), L.pairAsk(b)], ['1A 2B 3C 4D', null]);
});

test('scan: 이미 상품 바코드가 있는 번호를 다시 찍고 다른 상품 바코드를 찍어도 바꾸지 않아요', () => {
  const list = L.newList();
  shoot(list, APPLE1); shoot(list, EAN2);
  const again = shoot(list, APPLE1);
  assert.equal(again.what, 'same');
  shoot(list, EAN);
  assert.equal(row(list, APPLE1).gtin, EAN2);
  // 상품 바코드가 없던 번호는 다시 찍고 붙일 수 있어요
  const b = L.newList();
  paste(b, `${APPLE1}\n${APPLE2}`);
  shoot(b, APPLE2); shoot(b, EAN2);
  assert.deepEqual(b.rows.map(r => r.gtin), [null, EAN2]);
});

test('scan: 붙여 넣은 뒤나 목록이 빈 뒤에는 짝짓기를 처음부터 해요', () => {
  const list = L.newList();
  shoot(list, EAN2); shoot(list, APPLE1);
  paste(list, APPLE2);
  shoot(list, '1234567');
  assert.deepEqual(list.rows.map(r => r.gtin), [EAN2, null, null]);
  // 번호를 먼저 찍는 중이었으면 이어져요. 안 그러면 늦게 찍은 상품 바코드가 다음 번호에 붙고 그 뒤가 하나씩 밀려요
  for (const [text, via] of [[APPLE2, 'paste'], ['123456', 'typed']]) {
    const b = L.newList();
    play(b, '1 A 2');
    paste(b, text, ENV, via);
    play(b, 'B 3 C');
    assert.deepEqual(b.rows.filter(r => r.number !== APPLE2).map(r => r.gtin), [G.A, G.B, G.C], via);
  }
});

test('scan: 0.1초마다 50대를 찍어도 하나도 안 빠지고 차례가 그대로예요', () => {
  const list = L.newList();
  const all = Array.from({ length: 50 }, (_, i) => `GP${String(10000000 + i * 7)}`);
  for (const [i, x] of all.entries()) {
    shoot(list, `S${x}`);
    if (i % 7 === 0) look(list);
  }
  assert.deepEqual(nums(list), all);
});

// ───────── 서버가 본 것과 모델 ─────────

test('look: 새 줄만 물어요. 그사이 뺀 줄이나 다시 물은 줄에는 늦은 답이 안 들어가요', () => {
  const list = L.newList();
  paste(list, `UIP17PR-256 실버 ${APPLE1}\n${APPLE2}`);
  const first = L.takeAsk(list);
  assert.deepEqual(first.body.rows[0], { brand: 'apple', number: APPLE1, raw: null, format: null, gtin: null, gtin_doubt: false, code: null, code_one_colour: false, name: 'UIP17PR-256 실버', supplier_id: null, carrier: null });
  assert.equal(L.takeAsk(list), null, '물어보는 중인 줄을 또 물었어요');
  L.removeRow(list, row(list, APPLE1).id);
  shoot(list, APPLE2);
  shoot(list, EAN2);
  const second = L.takeAsk(list);
  assert.deepEqual(second.body.rows.map(r => [r.number, r.gtin]), [[APPLE2, EAN2]]);
  L.putSeen(list, first, { rows: [{ brand: 'apple', number: APPLE1, verdict: 'new', model: SILVER }, { brand: 'apple', number: APPLE2, verdict: 'new', model: ORANGE }] });
  assert.equal(row(list, APPLE2).look, 'wait', '늦게 온 답이 들어갔어요');
  L.putSeen(list, second, { rows: [{ brand: 'apple', number: APPLE2, verdict: 'new', model: SILVER, how: 'gtin', group: `gtin:${EAN2}` }] });
  assert.deepEqual([row(list, APPLE2).look, L.modelOf(list, row(list, APPLE2)).model.model_id], ['ok', 7]);
});

test('look: 답의 차례나 모양이 어긋나면 그 줄은 못 찾아본 것으로 두고 다시 물을 수 있어요', () => {
  const list = L.newList();
  paste(list, `${APPLE1}\n${APPLE2}`);
  const ask = L.takeAsk(list);
  L.putSeen(list, ask, { rows: [{ brand: 'apple', number: APPLE2, verdict: 'new', model: SILVER }] });
  assert.deepEqual(list.rows.map(r => r.look), ['fail', 'fail']);
  assert.deepEqual(L.tally(list, ENV).send, 2, '못 찾아봐도 넣을 수는 있어요');
  L.askAgain(list);
  assert.equal(L.takeAsk(list).ids.length, 2);
  L.askFailed(list, { token: -1, ids: list.rows.map(r => r.id) });
  assert.deepEqual(list.rows.map(r => r.look), ['wait', 'wait'], '다른 물음의 실패가 들어갔어요');
});

test('groups: 모르는 이름 · 상품 바코드마다 한 줄이고, 막힌 번호와 모델이 있는 번호는 빼요', () => {
  const list = L.newList();
  paste(list, `퀀텀9 블루 1234567\n퀀텀9 블루 7654321\nUIP17PR-256 실버 ${APPLE1}\n${APPLE2}\n퀀텀9 블루 1112899`);
  look(list, r => (r.brand === 'apple' ? { model: SILVER, how: 'name' } : r.number === '1112899' ? { verdict: 'blocked', message: '창동 재고에 이미 있어요(12/4 입고)' } : { candidates: [S26], suggest: { model_name: '퀀텀9', colour: '블루' } }));
  const [g, ...rest] = L.openGroups(list);
  assert.equal(rest.length, 0);
  assert.deepEqual([g.kind, g.label, g.count, g.brand], ['text', '퀀텀9 블루', 2, 'samsung']);
  assert.deepEqual([g.candidates, g.suggest], [[S26], { model_name: '퀀텀9', colour: '블루' }]);
  L.pickGroup(list, g.key, { model: S26 });
  assert.deepEqual(L.openGroups(list), []);
  assert.deepEqual(['1234567', '7654321'].map(x => L.modelOf(list, row(list, x)).model.model_id), [9, 9]);
  // 뒤에 같은 글이 또 오면 고른 것이 저절로 붙어요
  paste(list, '퀀텀9 블루 1234999');
  look(list);
  assert.equal(L.modelOf(list, row(list, '1234999')).model.model_id, 9);
  assert.deepEqual(L.openGroups(list), []);
});

test('groups: 상품 바코드 묶음은 그 번호를 보여 줘요', () => {
  const list = L.newList();
  shoot(list, APPLE1); shoot(list, EAN2);
  look(list);
  assert.deepEqual(L.openGroups(list).map(g => [g.kind, g.label, g.count]), [['gtin', EAN2, 1]]);
});

test('picks: 글을 보고 고른 모델은, 뒤에 상품 바코드가 붙어 묶음이 바뀌어도 그 번호에 남아요', () => {
  const at = list => list.rows.map(r => { const m = L.modelOf(list, r); return m && m.model.model_id; });
  const made = () => {
    const list = L.newList();
    paste(list, `UIP17PR-256 실버\n${APPLE1}\n${APPLE2}\n${APPLE3}`);
    look(list);
    L.pickGroup(list, L.openGroups(list)[0].key, { model: SILVER });
    return list;
  };
  const sent = list => {
    list.rows.forEach(r => { r.carrier = 'KT'; });
    L.setHead(list, 'supplier', { id: 1 }, ENV);
    return L.startSends(list, ENV, uuid)[0].body.units.map(u => [u.gtin, u.model_id, u.picked]);
  };
  // 상자를 찍어도, 사진으로 채워도 그대로예요. 그 글과 상품 바코드를 함께 기억해요
  const list = made();
  shoot(list, APPLE2); shoot(list, EAN2);
  look(list);
  assert.deepEqual([at(list), L.openGroups(list)], [[7, 7, 7], []]);
  L.addUnits(list, [{ brand: 'apple', number: APPLE3, gtin: EAN2 }], 'photo', ENV);
  look(list);
  assert.deepEqual([at(list), L.openGroups(list)], [[7, 7, 7], []]);
  assert.doesNotMatch(texts(list, APPLE2), /맞나요/);
  // 글의 모델을 다시 고르면 따라가고, 물을 때도 같이 세요
  assert.equal(L.sameGroup(list, list.rows[0].id), 3);
  L.pickRow(list, list.rows[0].id, { model: ORANGE }, 'group');
  assert.deepEqual(at(list), [8, 8, 8]);
  L.pickRow(list, list.rows[0].id, { model: SILVER }, 'always');
  assert.deepEqual(sent(list), [[null, 7, true], [EAN2, 7, true], [EAN2, 7, true]]);
  // 서버가 그 상품 바코드로 다른 모델을 알면 바꾸지 않고 물어요. 기억하지도 않아요. 다시 고르면 끝이에요
  const b = made();
  shoot(b, APPLE2); shoot(b, EAN2);
  look(b, () => ({ model: ORANGE, how: 'gtin' }));
  assert.deepEqual(at(b), [7, 7, 7]);
  assert.match(texts(b, APPLE2), /바코드로 찾은 모델은 달라요\(UIP17PR-256 \(아이폰 17 프로 256G\) · 코스믹 오렌지\)\. 고른 모델이 맞나요\?/);
  assert.deepEqual(sent(b), [[null, 7, true], [EAN2, 7, false], [null, 7, true]]);
  const c = made();
  shoot(c, APPLE2); shoot(c, EAN2);
  look(c, () => ({ model: ORANGE, how: 'gtin' }));
  L.pickRow(c, row(c, APPLE2).id, { model: SILVER }, 'row');
  assert.doesNotMatch(texts(c, APPLE2), /맞나요/);
  // 새로 만들기로 한 모델을 그사이 서버가 알게 됐으면 같은 이름이라 묻지 않아요
  const made2 = made();
  L.pickGroup(made2, made2.rows[0].seen.group, { new_model: { model_name: '퀀텀9', pet_name: null, capacity: null, colour: '블루', kind: '휴대폰' } });
  shoot(made2, APPLE2); shoot(made2, EAN2);
  look(made2, () => ({ model: { model_id: 30, model_name: '퀀텀9', pet_name: null, colour: '블루', capacity: null }, how: 'gtin' }));
  assert.doesNotMatch(texts(made2, APPLE2), /맞나요/);
  // 같은 글인데 상품 바코드가 서로 다르면 같은 폰이 아닐 수 있어요
  const d = made();
  for (const x of [APPLE1, EAN, APPLE2, EAN2]) shoot(d, x);
  look(d);
  assert.deepEqual(at(d), [7, 7, 7]);
  for (const x of [APPLE1, APPLE2]) assert.match(texts(d, x), /같은 글인데 상품 바코드가 서로 달라요\. 고른 모델이 맞나요\?/);
  assert.deepEqual(sent(d), [[EAN, 7, false], [EAN2, 7, false], [null, 7, true]]);
  // 상품 바코드를 보고 고른 것은 그 바코드를 떼면 같이 없어져요
  const e = L.newList();
  for (const x of [APPLE1, APPLE2, EAN2]) shoot(e, x);
  look(e);
  L.pickGroup(e, `gtin:${EAN2}`, { model: SILVER });
  L.onlyLast(e, `apple:${APPLE2}`);
  look(e);
  assert.deepEqual(at(e), [null, 7]);
});

test('pickRow: 이번만은 그 번호만, 다음부터도는 같은 글이 모두 바뀌고 rebind에 들어가요', () => {
  const list = L.newList();
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  paste(list, `UIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}`);
  look(list, () => ({ model: SILVER, how: 'text' }));
  assert.equal(L.sameGroup(list, list.rows[0].id), 2);
  L.pickRow(list, list.rows[0].id, { model: ORANGE }, 'row');
  assert.deepEqual(list.rows.map(r => L.modelOf(list, r).model.model_id), [8, 7]);
  let [b] = L.startSends(list, ENV, uuid);
  assert.deepEqual(b.body.units.map(u => [u.model_id, u.picked]), [[8, false], [7, false]]);
  assert.deepEqual(b.body.rebind, []);
  L.releaseSend(list, b.batch_id);
  L.pickRow(list, list.rows[0].id, { model: ORANGE }, 'always');
  assert.deepEqual(list.rows.map(r => L.modelOf(list, r).model.model_id), [8, 8]);
  [b] = L.startSends(list, ENV, uuid);
  assert.deepEqual(b.body.units.map(u => [u.model_id, u.picked]), [[8, true], [8, true]]);
  assert.deepEqual(b.body.rebind, ['text:UIP17PR-256실버']);
  L.releaseSend(list, b.batch_id);
  // 이번만 모두
  L.pickRow(list, list.rows[1].id, { model: SILVER }, 'group');
  [b] = L.startSends(list, ENV, uuid);
  assert.deepEqual(b.body.units.map(u => [u.model_id, u.picked]), [[7, false], [7, false]]);
  assert.deepEqual(b.body.rebind, []);
});

test('pickRow: 기억하라는 글은 그 글의 번호가 든 묶음에만 실려요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  paste(list, `거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1} SKT`);
  paste(list, `거래처: 시험 도매\n퀀텀9 블루 ${APPLE2} KT`);
  look(list, r => (r.number === APPLE1 ? { model: SILVER, how: 'text' } : {}));
  L.pickRow(list, row(list, APPLE1).id, { model: ORANGE }, 'always');
  const sent = () => L.startSends(list, ENV, uuid).map(s => { L.releaseSend(list, s.batch_id); return [s.body.supplier_id, s.body.rebind]; });
  assert.deepEqual(sent(), [[1, ['text:UIP17PR-256실버']], [2, []]]);
  // 그 글의 번호를 뺐으면 아무 데도 안 실려요
  L.removeRow(list, row(list, APPLE1).id);
  assert.deepEqual(sent(), [[2, []]]);
});

// 서버 시험(t103_intake_pc)이 진짜 답과 견주는 파일이에요. 답의 모양이나 까닭의 글이 바뀌면 서버 시험이, 화면이 못 보여 주면 이 시험이 떨어져요.
const REAL = JSON.parse(readFileSync(new URL('./intake-read.json', import.meta.url), 'utf8'));

test('real: 화면이 보내는 줄 그대로 서버가 답한 것을 받아, 사람이 볼 까닭을 줄에 글로 보여요', () => {
  assert.ok(REAL.length >= 8);
  // 여기서는 모델의 까닭만 봐요
  const env = { ...ENV, suppliers: ENV.suppliers.map(s => ({ ...s, default_carrier: null })) };
  for (const { why, paste: text, row: sent, answer, notes } of REAL) {
    const list = L.newList();
    // 붙인 글(paste)이 있으면 글부터 읽어요: 읽개가 버린 말은 서버가 못 봐서 다른 폰이 저절로 붙어요
    if (text) L.addRead(list, readStock(text), 'paste', env);
    else L.addUnits(list, [{ ...sent, supplier: null }], 'paste', env);
    if (sent.supplier_id) L.setHead(list, 'supplier', { id: sent.supplier_id }, env);
    if (sent.carrier) L.setHead(list, 'carrier', sent.carrier, env);
    const ask = L.takeAsk(list, env);
    assert.deepEqual(ask.body, { rows: [sent] }, why);
    L.putSeen(list, ask, { rows: [answer] });
    const [row] = list.rows;
    assert.equal(row.look, 'ok', `${why}: 답을 못 읽었어요`);
    assert.deepEqual(L.notesOf(list, row, env).map(x => x.text), notes, why);
    assert.deepEqual(L.modelOf(list, row), answer.model && { model: answer.model, from: 'auto' }, why);
  }
});

test('forgot: 잊은 글 · 바코드로 정한 번호들은 지금 모델 그대로 두고 다시 물어요. 그 모델은 다시 가르치지 않아요', () => {
  const list = L.newList();
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  paste(list, `거래처: 가상거래처\n퀀텀9 블루 1234567 SKT\n퀀텀9  블루 7654321 SKT\n퀀텀9 화이트 1112899 SKT\n퀀텀9 블루 ${EAN} 0193407 SKT`);
  look(list, r => (/블루/.test(r.name) && r.number !== '0193407' ? { model: S26, how: 'text' } : r.gtin ? { model: S26, how: 'gtin' } : { model: SILVER, how: 'text' }));
  const [a, b, c, d] = list.rows;
  assert.deepEqual([L.forgettable(list, a), L.forgettable(list, d)], [{ kind: 'text', key: '퀀텀9 블루' }, { kind: 'gtin', key: EAN }]);
  L.forgot(list, L.forgettable(list, a));
  // 같은 글이면 빈칸이 달라도 같이요. 다른 글과, 바코드로 정한 번호는 그대로예요
  assert.deepEqual(list.rows.map(r => r.look), ['wait', 'wait', 'ok', 'ok']);
  assert.deepEqual(list.rows.map(r => L.modelOf(list, r).model.model_id), [9, 9, 7, 9]);
  look(list, () => ({ candidates: [S26, SILVER] }));
  assert.deepEqual([modelsOf(list), texts(list, '1234567')], [[9, 9, 7, 9], '']);
  assert.deepEqual(L.openGroups(list), []);
  L.forgot(list, L.forgettable(list, d));
  look(list, () => ({}));
  assert.deepEqual([modelsOf(list), L.forgettable(list, d)], [[9, 9, 7, 9], null]);
  // 바코드를 잊고 그대로 넣은 폰이 그 바코드의 모델을 또 말해 주면 다음에 다시 못 물어요
  const units = () => L.startSends(list, ENV, uuid).flatMap(s => { L.releaseSend(list, s.batch_id); return s.body.units.map(u => [u.number, u.model_id, u.picked, u.gtin, u.gtin_doubt]); });
  assert.deepEqual(units(), [['1234567', 9, false, null, false], ['7654321', 9, false, null, false], ['1112899', 7, false, null, false], ['0193407', 9, false, EAN, true]]);
  // 다시 고르면 그 모델은 사람이 고른 것이에요
  L.pickRow(list, d.id, { model: SILVER }, 'always');
  L.pickRow(list, a.id, { model: SILVER }, 'row');
  assert.deepEqual(units(), [['1234567', 7, false, null, false], ['7654321', 9, false, null, false], ['1112899', 7, false, null, false], ['0193407', 7, true, EAN, false]]);
});

test('forgot: 다시 물은 답이 두기만 한 모델과 다르면 말없이 두지 않아요. 맞다고 하면 안 물어요', () => {
  const WHITE = { ...S26, model_id: 19, colour: '화이트' };
  const list = L.newList();
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  paste(list, `S26 256 블랙 1234567\n퀀텀9 ${EAN} 7654321`);
  look(list, r => ({ model: WHITE, how: r.gtin ? 'gtin' : 'text' }));
  const [a, b] = list.rows;
  for (const r of [a, b]) L.forgot(list, L.forgettable(list, r));
  assert.deepEqual([texts(list, a.number), texts(list, b.number)], ['보는 중이에요', '보는 중이에요']);
  look(list, r => ({ model: S26, how: r.gtin ? 'text' : 'name' }));
  for (const r of [a, b]) {
    assert.deepEqual([L.modelOf(list, r).model, texts(list, r.number)], [WHITE, '다시 찾은 모델은 달라요(SM-S942N_256G · 갤럭시 S26 256G · 블랙). 지금 모델이 맞나요?']);
    // 그 모델을 그대로 다시 골랐어요
    L.pickRow(list, r.id, { model: WHITE }, 'row');
    assert.deepEqual([L.modelOf(list, r).model, texts(list, r.number)], [WHITE, '']);
  }
  // 이 폰의 모델은 맞아도 잊은 바코드가 그 모델이라는 뜻은 아니에요
  assert.deepEqual(L.startSends(list, ENV, uuid)[0].body.units.map(u => [u.model_id, u.picked, u.gtin_doubt]), [[19, false, false], [19, false, true]]);
});

test('forgot: 두기만 한 모델은 고른 것이 아니에요. 노란 글이 남고, 바코드의 짝이 바뀌면 그것을 따라가요. 같은 글의 모델을 골라도 말없이 안 바뀌어요', () => {
  const list = L.newList();
  for (const x of [APPLE1, APPLE2, EAN]) shoot(list, x);
  look(list, () => ({ model: SILVER, how: 'gtin' }));
  L.forgot(list, L.forgettable(list, list.rows[0]));
  look(list);
  assert.deepEqual([modelsOf(list), L.shared(list).length], [[7, 7], 1]);
  assert.equal(texts(list, APPLE1), '상품 바코드 하나로 함께 정한 모델이에요');
  L.onlyLast(list, L.shared(list)[0].last);
  look(list);
  assert.deepEqual(modelsOf(list), [null, 7], '바코드를 뗀 번호의 모델은 이제 몰라요');

  const b = L.newList();
  paste(b, 'UIP17PR-256 실버 GPTEST0001\nGPTEST0002');
  look(b, () => ({ model: SILVER, how: 'text' }));
  L.forgot(b, L.forgettable(b, b.rows[0]));
  look(b);
  assert.deepEqual([modelsOf(b), texts(b, 'GPTEST0002')], [[7, 7], '다른 줄에 적힌 모델 · 통신사로 봤어요. 맞나요?']);
  // 뒤에 온 같은 글의 모델을 골랐어요
  paste(b, 'UIP17PR-256 실버 GPTEST0003');
  look(b);
  const [g] = L.openGroups(b);
  assert.equal(g.count, 1);
  L.pickGroup(b, g.key, { model: ORANGE });
  assert.deepEqual([modelsOf(b), L.leftAs(b, g.key).length], [[7, 7, 8], 2], '1대라고 하고 고른 모델이 그대로 둔 폰까지 바꾸면 안 돼요');
  // 같이 바꾸자고 하면 그 글의 것이 돼요
  L.takeAlong(b, g.key);
  assert.deepEqual([modelsOf(b), L.leftAs(b, g.key).length], [[8, 8, 8], 0]);
  // 그대로 둔 모델과 같은 것을 골랐으면 물을 것이 없어요
  const c = L.newList();
  paste(c, 'UIP17PR-256 실버 GPTEST0001');
  look(c, () => ({ model: SILVER, how: 'text' }));
  L.forgot(c, L.forgettable(c, c.rows[0]));
  paste(c, 'UIP17PR-256 실버 GPTEST0002');
  look(c);
  L.pickGroup(c, L.openGroups(c)[0].key, { model: SILVER });
  assert.deepEqual([modelsOf(c), L.leftAs(c, L.groupOf(c.rows[0])).length], [[7, 7], 0]);
});

test('forgot: 기억한 글 · 상품 바코드로 정한 번호만 잊을 것이 있어요', () => {
  const list = L.newList();
  paste(list, `퀀텀9 블루 1234567 ${EAN}`);
  const [row] = list.rows;
  assert.equal(L.forgettable(list, row), null, '아직 안 물었어요');
  for (const [how, want] of [['text', 'text'], ['gtin', 'gtin'], ['name', null], ['recent', null], ['code', null], ['label_key', null], ['supplier', null], [null, null]]) {
    L.lookAll(list);
    look(list, () => ({ model: how && S26, how }));
    assert.equal((L.forgettable(list, row) || { kind: null }).kind, want, how);
  }
  // 이름은 거래처가 정했어도 어느 폰인지는 기억한 것이 말했어요. 그 기억이 틀렸을 수 있어요
  for (const [told_by, key] of [['text', '퀀텀9 블루'], ['gtin', EAN]]) {
    L.lookAll(list);
    look(list, () => ({ model: S26, how: 'supplier', by_supplier: true, told_by }));
    assert.deepEqual(L.forgettable(list, row), { kind: told_by, key });
  }
  // 사람이 고른 모델 · 보는 중 · 못 넣는 번호 · 보낸 것
  const known = { model: S26, how: 'text' };
  L.lookAll(list);
  assert.equal(L.forgettable(list, row), null);
  look(list, () => ({ ...known, verdict: 'blocked', message: '이미 재고에 있어요' }));
  assert.equal(L.forgettable(list, row), null);
  L.lookAll(list);
  look(list, () => known);
  L.pickRow(list, row.id, { model: SILVER }, 'row');
  assert.equal(L.forgettable(list, row), null);
  row.pick = null;
  L.startSends(list, ENV, uuid);
  assert.equal(L.forgettable(list, row), null);
});

// 같은 폰도 폰클 이름은 거래처마다 달라요. 서버처럼: 거래처 1은 UIP…, 2는 AIP…로 넣어 왔고, 모르면 물어요.
const AIP = { ...SILVER, model_id: 17, model_name: 'AIP17PR-256 (아이폰 17 프로 256G)', pet_name: null };
const CALLED = '아이폰 17 프로 256 실버';
const usual = r => (r.name !== CALLED ? {} : {
  1: { by_supplier: true, model: SILVER, how: 'supplier', candidates: [AIP] }, 2: { by_supplier: true, model: AIP, how: 'supplier', candidates: [SILVER] },
}[r.supplier_id] || { by_supplier: true, candidates: [SILVER, AIP] });
const modelsOf = list => list.rows.map(r => { const m = L.modelOf(list, r); return m && m.model.model_id; });

test('usual: 고른 뒤에 찍은 상품 바코드가 다른 폰이라고 하면 말해요. 같은 폰의 다른 이름이면 말하지 않아요', () => {
  const answers = { [SILVER.model_id]: '', [AIP.model_id]: '', [ORANGE.model_id]: `바코드로 찾은 모델은 달라요(${AIP.model_name} · 실버). 고른 모델이 맞나요?` };
  for (const m of [SILVER, AIP, ORANGE]) {
    const list = L.newList();
    L.setHead(list, 'supplier', { id: 2 }, ENV);
    shoot(list, APPLE1);
    look(list);
    L.pickRow(list, list.rows[0].id, { model: m }, 'row');
    shoot(list, EAN);
    look(list, () => ({ model: AIP, how: 'supplier', by_supplier: true, told_by: 'gtin', candidates: [SILVER] }));
    assert.deepEqual([modelsOf(list), texts(list, APPLE1)], [[m.model_id], answers[m.model_id]]);
  }
});

test('usual: 물을 때 그 줄의 거래처 · 통신사를 같이 보내요. 직접 적은 이름이 목록의 것이면 그 거래처예요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  paste(list, `거래처: 가상거래처\n${CALLED} ${APPLE1}`);
  paste(list, `거래처: 시험도매\n${CALLED} ${APPLE2} KT`);
  paste(list, `거래처: 처음거래처\n${CALLED} ${APPLE3}`);
  assert.deepEqual(L.takeAsk(list, ENV).body.rows.map(r => [r.number, r.supplier_id, r.carrier]), [[APPLE1, 1, 'SKT'], [APPLE2, 2, 'KT'], [APPLE3, null, null]]);
});

test('usual: 거래처가 늘 넣던 이름은 까닭을 말하고, 거래처를 바꾸면 앞의 이름을 버리고 다시 물어요', () => {
  const list = L.newList();
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  paste(list, `${CALLED} ${APPLE1}\n퀀텀9 블루 1234567\nUIP17PR-256 실버 ${APPLE2}`);
  look(list, r => (r.number === APPLE2 ? { model: SILVER, how: 'name' } : usual(r)));
  assert.deepEqual(modelsOf(list), [7, null, 7]);
  assert.deepEqual(L.notesOf(list, list.rows[0], ENV), [{ tone: 'info', text: '이 거래처에서 늘 들어오던 이름이에요' }]);
  const alarm = kind => L.alarms(list, ENV).filter(([k]) => k === kind).map(([, id]) => id);
  assert.deepEqual([alarm('warn'), alarm('model')], [[], [list.rows[1].id]], '까닭 글은 다시 볼 것이 아니에요');
  assert.equal(texts(list, APPLE2), '');
  L.askMoved(list, ENV);
  assert.equal(L.takeAsk(list, ENV), null, '바뀐 것이 없는데 다시 물었어요');
  L.setHead(list, 'supplier', { id: 2 }, ENV);
  L.askMoved(list, ENV);
  // 답이 오기 전에 앞 거래처의 이름으로 들어가면 안 돼요
  assert.deepEqual([modelsOf(list), L.tally(list).wait], [[null, null, 7], 1]);
  assert.equal(texts(list, APPLE1), '보는 중이에요');
  assert.deepEqual(look(list, usual).body.rows.map(r => [r.number, r.supplier_id]), [[APPLE1, 2]], '거래처와 상관없는 줄까지 다시 물었어요');
  assert.deepEqual(modelsOf(list), [17, null, 7]);
  // 한 줄의 거래처만 바꿔도, 거래처를 모르게 돼도요
  L.setRow(list, list.rows[0].id, 'supplier', { name: '처음거래처' });
  L.askMoved(list, ENV);
  look(list, usual);
  assert.deepEqual([modelsOf(list), L.openGroups(list).map(g => g.label)], [[null, null, 7], [CALLED, '퀀텀9 블루']]);
});

test('usual: 통신사를 나중에 골라도 후보의 차례가 그 통신사의 것이에요. 이름이 정해졌거나 거래처와 상관없는 줄은 다시 안 물어요', () => {
  const list = L.newList();
  L.setHead(list, 'supplier', { name: '처음거래처' }, ENV);
  paste(list, `${CALLED} ${APPLE1}\n퀀텀9 블루 1234567\nUIP17PR-256 실버 ${APPLE2}\n${CALLED} ${APPLE3}`);
  // 서버처럼: 통신사는 물을 때 후보의 차례만 바꿔요
  const by = r => (r.number === APPLE2 ? { model: SILVER, how: 'name' } : r.name === CALLED ? { by_supplier: true, group: `text:${CALLED}`, candidates: r.carrier === 'KT' ? [AIP, SILVER] : [SILVER, AIP] } : {});
  const order = () => L.openGroups(list).find(g => g.label === CALLED).candidates.map(m => m.model_id);
  look(list, by);
  assert.deepEqual(order(), [7, 17]);
  L.setHead(list, 'carrier', 'KT', ENV);
  L.askMoved(list, ENV);
  assert.deepEqual(look(list, by).body.rows.map(r => [r.number, r.carrier]), [[APPLE1, 'KT'], [APPLE3, 'KT']]);
  assert.deepEqual(order(), [17, 7]);
  // 고른 뒤에는 통신사를 바꿔도 안 물어요
  L.pickGroup(list, L.openGroups(list).find(g => g.label === CALLED).key, { model: AIP });
  L.setHead(list, 'carrier', 'SKT', ENV);
  L.askMoved(list, ENV);
  assert.equal(L.takeAsk(list, ENV), null);
  // 못 물어보면 되풀이하지 않아요
  const b = L.newList();
  paste(b, `${CALLED} ${APPLE1}`);
  look(b, by);
  L.setHead(b, 'carrier', 'KT', ENV);
  L.askMoved(b, ENV);
  L.askFailed(b, L.takeAsk(b, ENV));
  L.askMoved(b, ENV);
  assert.equal(L.takeAsk(b, ENV), null);
  // 거래처가 늘 넣던 이름이 붙은 줄은 통신사로 바뀌지 않아요
  const c = L.newList();
  L.setHead(c, 'supplier', { id: 1 }, ENV);
  paste(c, `${CALLED} ${APPLE1}`);
  look(c, usual);
  L.setHead(c, 'carrier', 'KT', ENV);
  L.askMoved(c, ENV);
  assert.equal(L.takeAsk(c, ENV), null);
});

test('usual: 묻는 사이에 거래처가 바뀌면 늦은 답의 이름을 안 쓰고 다시 물어요. 못 물어보면 되풀이하지 않아요', () => {
  const list = L.newList();
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  paste(list, `${CALLED} ${APPLE1}`);
  const answer = ask => ({ rows: ask.body.rows.map(r => ({ brand: r.brand, number: r.number, verdict: 'new', group: 'text:X', ...usual(r) })) });
  // 처음 묻는 사이
  const first = L.takeAsk(list, ENV);
  L.setHead(list, 'supplier', { id: 2 }, ENV);
  L.askMoved(list, ENV);
  L.putSeen(list, first, answer(first));
  L.askMoved(list, ENV);
  assert.deepEqual(modelsOf(list), [null], '앞 거래처의 이름이 남았어요');
  // 다시 묻는 사이
  const second = L.takeAsk(list, ENV);
  assert.equal(second.body.rows[0].supplier_id, 2);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  L.askMoved(list, ENV);
  L.putSeen(list, second, answer(second));
  assert.deepEqual(modelsOf(list), [null], '늦게 온 답이 들어갔어요');
  const third = L.takeAsk(list, ENV);
  assert.equal(third.body.rows[0].supplier_id, 1);
  L.askFailed(list, third);
  L.askMoved(list, ENV);
  assert.deepEqual([L.takeAsk(list, ENV), texts(list, APPLE1)], [null, '모델을 못 찾아봤어요'], '안 되는 서버를 되풀이해서 불러요');
  L.askAgain(list);
  look(list, usual);
  assert.deepEqual(modelsOf(list), [7]);
});

test('usual: 사람이 고른 모델은 거래처를 바꿔도 그대로이고, 한 거래처에서 고른 이름은 다른 거래처의 같은 글에 안 붙어요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  paste(list, `거래처: 처음거래처\n${CALLED} ${APPLE1}\n${CALLED} ${APPLE2}`);
  paste(list, `거래처: 시험 도매\n${CALLED} ${APPLE3}`);
  look(list, usual);
  assert.deepEqual(modelsOf(list), [null, null, 17]);
  const [g, ...rest] = L.openGroups(list);
  assert.deepEqual([rest.length, g.kind, g.label, g.count, g.brand, g.candidates.map(m => m.model_id)], [0, 'text', CALLED, 2, 'apple', [7, 17]]);
  L.pickGroup(list, g.key, { model: SILVER });
  assert.deepEqual(modelsOf(list), [7, 7, 17], '다른 거래처의 폰까지 바뀌었어요');
  assert.deepEqual(list.rows.map(r => L.sameGroup(list, r.id)), [2, 2, 1]);
  // 거래처를 잘못 골라서 바꿔도 사람이 고른 것은 그대로예요. 화면을 다시 열어도요
  L.setHead(list, 'supplier', { id: 2 }, ENV);
  L.askMoved(list, ENV);
  assert.deepEqual([modelsOf(list), L.takeAsk(list, ENV)], [[7, 7, 17], null]);
  L.lookAll(list);
  look(list, usual);
  assert.deepEqual(modelsOf(list), [7, 7, 17]);
  // 뒤에 온 같은 글은 그 거래처의 이름이에요
  paste(list, `${CALLED} GPTEST0009`);
  look(list, usual);
  assert.deepEqual(modelsOf(list), [7, 7, 17, 17]);
  list.rows.forEach(r => { r.carrier = 'KT'; });
  const sent = L.startSends(list, ENV, uuid).map(s => [s.body.supplier_id, s.body.rebind, s.body.units.map(u => [u.model_id, u.picked])]);
  assert.deepEqual(sent, [[2, [], [[7, true], [7, true], [17, false], [17, false]]]]);
});

test('usual: 사람이 고른 모델이면 그렇다고 같이 보내요. 저절로 붙은 이름만 [확인] 전에 거래처를 바로잡을 때 따라가요', () => {
  for (const env of [ENV, { ...ENV, role: 'staff' }]) {
    const list = L.newList();
    L.setHead(list, 'supplier', { id: 1 }, ENV);
    const other = '아이폰 17 프로 256 새벽빛';
    paste(list, `${CALLED} ${APPLE1}\n${CALLED} ${APPLE2}\n${other} ${APPLE3}\n1234567`);
    L.setPin(list, { model: S26 });
    shoot(list, '7654321');
    look(list, r => (r.name === other ? { by_supplier: true, group: `text:${other}`, candidates: [SILVER, AIP] } : usual(r)));
    L.pickRow(list, row(list, APPLE2).id, { model: SILVER }, 'row');
    L.pickGroup(list, L.openGroups(list).find(g => g.label === other).key, { model: AIP });
    const [{ body }] = L.startSends(list, env, uuid);
    assert.deepEqual(body.units.map(u => [u.number, u.model_id, u.by_hand]), [[APPLE1, 7, undefined], [APPLE2, 7, true], [APPLE3, 17, true], ['1234567', null, undefined], ['7654321', S26.model_id, true]], env.role);
  }
  // 잊은 뒤에 두기만 한 것도 사람이 그대로 두자고 한 것이에요
  const b = L.newList();
  L.setHead(b, 'supplier', { id: 1 }, ENV);
  paste(b, `${CALLED} ${APPLE1}`);
  look(b, () => ({ model: SILVER, how: 'supplier', by_supplier: true, told_by: 'text' }));
  L.forgot(b, L.forgettable(b, b.rows[0]));
  look(b, () => ({ by_supplier: true }));
  assert.deepEqual(L.startSends(b, ENV, uuid)[0].body.units.map(u => [u.model_id, u.by_hand]), [[7, true]]);
});

test('usual: 상품 바코드를 보고 고른 모델도 거래처만 바뀐 것이면 그대로예요. 바코드가 바뀌면 안 따라가요', () => {
  const list = L.newList();
  paste(list, `${CALLED} ${APPLE1} ${EAN}`);
  look(list, usual);
  const [row] = list.rows;
  const [g] = L.openGroups(list);
  assert.deepEqual([g.kind, g.label], ['gtin', EAN]);
  L.pickGroup(list, g.key, { model: AIP });
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  L.askMoved(list, ENV);
  L.lookAll(list);
  look(list, usual);
  assert.deepEqual([modelsOf(list), L.oddPick(list, row)], [[17], '']);
  row.gtin = EAN2;
  L.lookAll(list);
  look(list, usual);
  assert.deepEqual(modelsOf(list), [7]);
});

test('usual: 두 거래처가 다 처음이면 거래처마다 따로 묻고, 어느 거래처의 것인지 보여요', () => {
  const env = { ...ENV, suppliers: [...ENV.suppliers, { supplier_id: 3, name: '가상거래처3' }, { supplier_id: 4, name: '가상거래처4' }] };
  const list = L.newList();
  L.addUnits(list, [[APPLE1, '가상거래처3'], [APPLE2, '가상거래처4'], [APPLE3, '가상거래처4']].map(([number, supplier]) => ({ brand: 'apple', number, name: CALLED, supplier })), 'paste', env);
  L.addUnits(list, [{ brand: 'samsung', number: '1234567', name: '퀀텀9 블루', supplier: '가상거래처3' }], 'paste', env);
  look(list, usual, env);
  assert.deepEqual(L.openGroups(list, env).map(g => [g.label, g.whose, g.count]), [[CALLED, '가상거래처3', 1], [CALLED, '가상거래처4', 2], ['퀀텀9 블루', '', 1]]);
  L.pickGroup(list, L.openGroups(list, env)[1].key, { model: AIP });
  assert.deepEqual(modelsOf(list), [null, 17, 17, null]);
});

test('usual: 늘 넣던 이름이 아닐 때 바꿀 이름들은 앞 코드만 짧게 보여요. 코드가 같으면 이름을 다 적어요', () => {
  const list = L.newList();
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  paste(list, `${CALLED} ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}`);
  const [NEW, SPACED] = [{ ...SILVER, model_id: 18, model_name: 'UIP17PR-256-NEW' }, { ...SILVER, model_id: 19, model_name: 'AIP17PR-256 (아이폰17프로 256)' }];
  look(list, r => (r.number === APPLE2 ? { model: SILVER, how: 'name', candidates: [AIP] } : { ...usual(r), candidates: [AIP, NEW] }));
  const [a, b] = list.rows;
  const at = r => L.otherNames(list, r).map(x => [x.model.model_id, x.text]);
  assert.deepEqual([at(a), at(b)], [[[17, 'AIP17PR-256'], [18, 'UIP17PR-256-NEW']], []]);
  // 바꾼 뒤에 줄을 열면 앞의 이름으로도 돌아갈 수 있어요
  L.pickRow(list, a.id, { model: AIP }, 'row');
  assert.deepEqual([at(a), texts(list, APPLE1)], [[[7, 'UIP17PR-256'], [18, 'UIP17PR-256-NEW']], '']);
  L.lookAll(list);
  look(list, r => ({ ...usual(r), candidates: [AIP, SPACED] }));
  assert.deepEqual(at(a), [[7, 'UIP17PR-256'], [19, 'AIP17PR-256 (아이폰17프로 256)']]);
});

test('pin: 고정한 모델은 제 모델이 없는 번호에만 붙어요', () => {
  const list = L.newList();
  L.setPin(list, { model: SILVER });
  shoot(list, APPLE1);
  paste(list, `UIP17PR-256 오렌지 ${APPLE2}\n퀀텀9 블루 1234567`);
  paste(list, '7654321');
  look(list, r => (r.number === APPLE2 ? { model: ORANGE, how: 'name' } : {}));
  const id = x => (L.modelOf(list, row(list, x)) || { model: {} }).model.model_id;
  assert.deepEqual([id(APPLE1), id(APPLE2), id('1234567')], [7, 8, undefined]);
  assert.equal(id('7654321'), undefined, '아이폰 모델이 갤럭시 번호에 붙었어요');
  // 풀어도 이미 붙은 것은 그대로이고, 뒤에 찍은 것에는 안 붙어요
  L.setPin(list, null);
  shoot(list, APPLE3);
  look(list);
  assert.deepEqual([id(APPLE1), id(APPLE3)], [7, undefined]);
  // 고정한 모델은 기억하라고 보내지 않아요
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  assert.deepEqual(L.startSends(list, ENV, uuid)[0].body.units.map(u => [u.model_id, u.picked]), [[7, false], [8, false], [null, false], [null, false], [null, false]]);
  // 글에 이름이 적힌 번호는 서버가 모르는 이름이어도 고정한 것을 안 붙이고 물어요
  const named = L.newList();
  L.setPin(named, { model: SILVER });
  paste(named, `퀀텀9 블루 ${APPLE1}`);
  look(named);
  assert.equal(L.modelOf(named, row(named, APPLE1)), null);
});

test('pin: 이름으로 갈래를 모르는 모델은 처음 붙은 번호의 갈래에만 붙고, 다른 갈래의 번호에는 안 붙인 까닭을 말해요', () => {
  const id = (list, x) => (L.modelOf(list, row(list, x)) || { model: {} }).model.model_id;
  const list = L.newList();
  L.setPin(list, { model: { model_id: 40, model_name: '가상폰 256', pet_name: null, colour: '블랙', capacity: null } });
  for (const x of ['1234567', APPLE1, '7654321']) shoot(list, x);
  look(list);
  assert.deepEqual(['1234567', APPLE1, '7654321'].map(x => id(list, x)), [40, undefined, 40]);
  assert.match(texts(list, APPLE1), /고정한 모델은 갤럭시에 붙이고 있어서 안 붙였어요\. 모델을 골라 주세요/);
  assert.equal(texts(list, '7654321'), '');
  // 새로 고쳐도 그대로고, 모델을 고르면 글이 없어져요
  const again = L.unpack(L.pack(list, 'staff:7'), 'staff:7');
  shoot(again, APPLE2);
  look(again);
  assert.equal(id(again, APPLE2), undefined);
  L.pickRow(again, row(again, APPLE1).id, { model: SILVER }, 'row');
  assert.equal(texts(again, APPLE1), '');
  // 이름으로 아는 갈래도 까닭을 말해요
  const known = L.newList();
  L.setPin(known, { new_model: { model_name: 'S26 울트라', pet_name: null, capacity: '512G', colour: '블랙', kind: '휴대폰' } });
  for (const x of [APPLE1, '1234567']) shoot(known, x);
  look(known);
  assert.equal(L.modelOf(known, row(known, APPLE1)), null, '갤럭시 모델이 아이폰 번호에 붙었어요');
  assert.match(texts(known, APPLE1), /고정한 모델은 갤럭시에 붙이고 있어서/);
  assert.ok(L.modelOf(known, row(known, '1234567')));
});

test('pin: 상품 바코드로 서버가 다른 모델을 찾으면 그것이 먼저예요', () => {
  const list = L.newList();
  L.setPin(list, { model: SILVER });
  shoot(list, APPLE1); shoot(list, EAN2);
  look(list, r => (r.gtin ? { model: ORANGE, how: 'gtin' } : {}));
  assert.equal(L.modelOf(list, list.rows[0]).model.model_id, 8);
});

test('exact: 이름 · 용량 · 색이 똑같은 모델이 하나일 때만 골라요(프로를 치면 프로맥스도 찾아져서요)', () => {
  const max = { ...SILVER, model_id: 20, model_name: 'UIP17PM-256 (아이폰 17 프로맥스 256G)', pet_name: '아이폰 17 프로맥스 256G' };
  const bare = { ...SILVER, model_id: 21, pet_name: '아이폰 17 프로' };
  const id = (text, list) => (L.exactModel(text, list) || {}).model_id ?? null;
  for (const text of ['아이폰 17 프로 256 실버', '아이폰17프로 256GB 실버', '아이폰 17 프로 256G · 실버']) assert.equal(id(text, [max, SILVER, ORANGE]), 7, text);
  assert.equal(id('아이폰 17 프로 256 실버', [max, bare]), 21, '펫네임에 용량이 없어도 돼요');
  assert.equal(id('아이폰 17 프로 실버', [max, SILVER]), null, '용량을 안 적었으면 고르게 해요');
  assert.equal(id('아이폰 17 프로 256', [max, SILVER, ORANGE]), null, '색을 안 적었으면 고르게 해요');
  assert.equal(id('아이폰 17 프로 256 실버', [SILVER, { ...SILVER, model_id: 22 }]), null, '똑같은 것이 둘이에요');
  assert.equal(id('실버', [{ ...SILVER, pet_name: null, capacity: null }, max]), null);
});

test('exact: 서버는 딱 맞는 것이 없으면 비슷한 것 하나도 줘요. 갈래 · 용량 · 색이 다르거나 덜 적었으면 하나뿐이어도 안 골라요', () => {
  const ultra = { ...S26, model_id: 30, model_name: 'SM-S948N_512G', pet_name: '갤럭시 S26 울트라 512G', colour: '화이트', capacity: '512G' };
  const plain17 = { ...SILVER, model_id: 31, model_name: 'UIP17-256 (아이폰 17 256G)', pet_name: '아이폰 17 256G', colour: '블랙' };
  const nameOnly = { ...SILVER, model_id: 32, pet_name: null, capacity: null };
  const folder = { model_id: 33, model_name: '가상폴더', pet_name: null, colour: '검정', capacity: null };
  const id = (text, m) => (L.exactModel(text, [m]) || {}).model_id ?? null;
  for (const [text, m] of [
    ['S26 화이트', ultra], ['S26 512 화이트', ultra], ['S26 울트라 화이트', ultra], ['S26 울트라 512', ultra], ['S26 512 블랙', S26], ['아이폰17 화이트', plain17], ['아이폰 17 256 화이트', plain17],
    ['17 프로 256 블랙', plain17], ['17 프로 오렌지', ORANGE], ['갤럭시 17 프로 256 오렌지', ORANGE], ['오렌지', ORANGE], ['256 실버', SILVER], ['', S26], ['가상폴더', folder],
  ]) assert.equal(id(text, m), null, text);
  // 다 적었으면 차례 · 빈칸 · 제조사 이름 · 긴 색 이름의 앞말은 달라도 돼요. 모델 코드로 적어도 돼요
  for (const [text, m] of [
    ['17 프로 256 오렌지', ORANGE], ['17프로 오렌지 256기가', ORANGE], ['오렌지 아이폰17프로 256GB', ORANGE], ['UIP17PR-256 코스믹오렌지', ORANGE], ['UIP17PR-256 (아이폰 17 프로 256G) · 코스믹 오렌지', ORANGE],
    ['아이폰 17 프로 1테라 실버', { ...SILVER, model_id: 34, model_name: 'UIP17PR-1T (아이폰 17 프로 1T)', pet_name: null, capacity: '1TB' }],
    ['s26 256 블랙', S26], ['SM-S942N_256G 블랙', S26], ['S26 울트라 512 화이트', ultra], ['아이폰 17 256 블랙', plain17], ['17 프로 256 실버', nameOnly], ['가상폴더 검정', folder],
  ]) assert.equal(id(text, m), m.model_id, text);
});

test('exact: 용량 칸이 빈 모델도 이름에 적힌 용량을 봐요. 용량을 안 적었으면 고르게 하고, 적었으면 딱 맞는 것이에요', () => {
  const model = (model_id, model_name, pet_name, colour = '블랙') => ({ model_id, model_name, pet_name, colour, capacity: null });
  const [s256, s512] = [model(40, 'SM-S942N_256G', '갤럭시 S26'), model(41, 'SM-S942N_512G', '갤럭시 S26')];
  const id = (text, ...list) => (L.exactModel(text, list) || {}).model_id ?? null;
  for (const text of ['S26 블랙', '갤럭시 S26 블랙', 'SM-S942N 블랙', 'S26 512 블랙', 'S26 256']) assert.equal(id(text, s256), null, text);
  for (const text of ['S26 256 블랙', 'S26 블랙 256GB', '갤럭시S26 256기가 블랙', 'SM-S942N_256G 블랙']) assert.equal(id(text, s256, s512), 40, text);
  // 서버가 모델명에서 용량을 찾는 꼴과 사람이 적은 꼴이에요
  for (const [text, bare, m] of [
    ['탭 1테라 블랙', '탭 블랙', model(42, 'SM-X100N_1T', '탭')], ['가상 128 블랙', '가상 블랙', model(43, 'XX18-128-KR', '가상')], ['가상 512 블랙', '가상 블랙', model(44, 'XX18-512', '가상')],
    ['아이폰 16 1TB 블랙', '아이폰 16 블랙', model(45, 'UIP16-1T (아이폰 16 1T)', '아이폰 16')], ['아이폰 16 128 블랙', '아이폰 16 블랙', model(46, 'UIP16-128', '아이폰 16')], ['울트라 512 블랙', '울트라 블랙', model(47, 'S26 울트라 512GB', '울트라')],
  ]) assert.deepEqual([id(text, m), id(bare, m)], [m.model_id, null], text);
  assert.equal(id('가상폴더5 블랙', model(48, 'AA-A999A', '가상폴더5')), 48, '이름에도 용량이 없으면 이름과 색으로 골라요');
});

test('modelLine: 펫네임 · 용량이 이름에 없으면 보여요. 용량만 다른 두 모델이 똑같아 보이면 못 골라요', () => {
  assert.equal(L.modelLine(SILVER), 'UIP17PR-256 (아이폰 17 프로 256G) · 실버');
  assert.equal(L.modelLine(S26), 'SM-S942N_256G · 갤럭시 S26 256G · 블랙');
  assert.equal(L.modelLine({ model_name: 'S26 울트라', pet_name: null, capacity: '512GB', colour: '블랙' }), 'S26 울트라 · 512GB · 블랙');
  assert.equal(L.modelLine({ model_name: 'S26 울트라 512', pet_name: '', capacity: '512GB', colour: '블랙' }), 'S26 울트라 512 · 블랙');
  assert.equal(L.modelLine({ model_name: '가상폴더', pet_name: null, capacity: null, colour: null }), '가상폴더');
});

test('blank: 모델을 모르는 번호가 더 있으면 한 번에 채울 수 있어요', () => {
  const list = L.newList();
  for (const x of [APPLE1, APPLE2, '1234567', APPLE3]) shoot(list, x);
  look(list, r => (r.number === APPLE3 ? { verdict: 'blocked', message: 'm' } : {}));
  assert.deepEqual(L.blanksLike(list, row(list, APPLE1).id), [row(list, APPLE2).id]);
  L.pickRow(list, row(list, APPLE1).id, { model: SILVER }, 'row');
  assert.deepEqual(L.blanksLike(list, row(list, APPLE1).id), [row(list, APPLE2).id]);
  L.pickRows(list, L.blanksLike(list, row(list, APPLE1).id), { model: SILVER });
  assert.deepEqual(list.rows.map(r => (L.modelOf(list, r) || { model: null }).model?.model_id ?? null), [7, 7, null, null]);
});

test('kindOf: 모델 이름으로 아이폰인지 갤럭시인지 알아요', () => {
  assert.equal(L.kindOf(SILVER), 'apple');
  assert.equal(L.kindOf(S26), 'samsung');
  assert.equal(L.kindOf({ model_name: 'AIP16-128', pet_name: null }), 'apple');
  assert.equal(L.kindOf({ model_name: 'SM-A175N_128G', pet_name: null }), 'samsung');
  assert.equal(L.kindOf({ model_name: '가상폰', pet_name: '스타일폴더' }), null);
  assert.equal(L.kindOf({ model_name: 'SM-F766N_256G', pet_name: 'Z Flip7' }), 'samsung');
  assert.equal(L.kindOf(null), null);
  // 사람이 만든 모델은 이름뿐이에요
  for (const name of ['S26 울트라', 'S25FE 256', '갤S26 512', 'A17', 'S9', 'Z FLIP7 256', 'Z 플립7', '폴드7 512', '퀀텀6', 'S942N 256']) assert.equal(L.kindOf({ model_name: name, pet_name: null }), 'samsung', name);
  for (const name of ['가상폰 256', '17 프로 256', 'A3520', 'X100']) assert.equal(L.kindOf({ model_name: name, pet_name: null }), null, name);
});

// ───────── 알림 글과 대수 ─────────

test('notes: 까닭과 노란 글', () => {
  const list = L.newList();
  const rows = [
    { brand: 'apple', number: APPLE1 }, { brand: 'apple', number: APPLE2 }, { brand: 'apple', number: APPLE3 },
    { brand: 'samsung', number: '0193407', doubt: ['zero'] }, { brand: 'samsung', number: '1250000', doubt: ['money'] },
    { brand: 'samsung', number: '1234567', doubt: ['above'], name: 'SM-S942N 블랙', defect: true, note: '박스 찌그러짐', cost: 1250000 }, { brand: 'samsung', number: '7654321' },
  ];
  L.addUnits(list, rows, 'paste', ENV);
  L.addUnits(list, [{ brand: 'apple', number: 'GPTEST0009' }], 'typed', ENV);
  look(list, r => ({
    [APPLE1]: { verdict: 'blocked', message: '창동 재고에 이미 있어요(12/4 입고)' },
    [APPLE2]: { verdict: 'out_before', message: '예전에 나감: 12/4 판매' },
    [APPLE3]: { model: S26, how: 'gtin', kind_warn: true },
    7654321: { model: SILVER, how: 'text', kind_warn: true },
  })[r.number] || {});
  const at = x => L.notesOf(list, row(list, x), ENV).map(t => [t.tone, t.text]);
  assert.deepEqual(at(APPLE1), [['bad', '창동 재고에 이미 있어요(12/4 입고)']]);
  assert.deepEqual(at(APPLE2), [['warn', '예전에 나감: 12/4 판매']]);
  assert.deepEqual(at(APPLE3), [['warn', '번호는 아이폰인데 모델은 갤럭시예요']]);
  assert.deepEqual(at('7654321'), [['warn', '번호는 갤럭시인데 모델은 아이폰이에요']]);
  assert.deepEqual(at('0193407'), [['warn', '앞의 0이 빠진 것 같아 채웠어요']]);
  assert.deepEqual(at('1250000'), [['warn', '금액일 수도 있어요. 번호가 맞나요?']]);
  assert.deepEqual(at('GPTEST0009'), [['warn', '직접 친 번호예요. 한 번 더 봐 주세요']]);
  assert.deepEqual(at('1234567'), [['warn', '다른 줄에 적힌 모델 · 통신사로 봤어요. 맞나요?'], ['info', '불량'], ['info', '비고: 박스 찌그러짐'], ['info', '입고가 1,250,000원']]);
  // 손으로 고른 모델도 종류가 다르면 알려요. 모델을 고치면 '다른 줄에 적힌 모델' 말은 없어져요
  L.pickRow(list, row(list, '1234567').id, { model: SILVER }, 'row');
  assert.deepEqual(at('1234567')[0], ['warn', '번호는 갤럭시인데 모델은 아이폰이에요']);
  assert.ok(!at('1234567').some(t => t[1].includes('다른 줄')));
});

test('notes: 위 줄의 모델을 끝내 못 읽은 번호는, 그 모델로 봤다고 하지 않고 골라 달라고 해요', () => {
  const list = L.newList();
  L.addUnits(list, [{ brand: 'apple', number: APPLE1, doubt: ['above'], name: '' }, { brand: 'apple', number: APPLE2, doubt: ['above'], name: 'UIP17PR-256 실버' }], 'paste', ENV);
  const at = n => L.notesOf(list, row(list, n), ENV).filter(t => t.tone === 'warn').map(t => t.text);
  assert.deepEqual([at(APPLE1), at(APPLE2)], [['위 줄의 모델을 못 읽었어요. 모델을 골라 주세요'], ['다른 줄에 적힌 모델 · 통신사로 봤어요. 맞나요?']]);
  L.pickRow(list, row(list, APPLE1).id, { model: SILVER }, 'row');
  assert.deepEqual(at(APPLE1), []);
});

test('notes: 고르거나 고정한 모델이 번호 바코드에 적힌 기종과 다르면 알리고, 같으면 서버가 말한 까닭도 없어져요', () => {
  const A17 = { model_id: 41, model_name: 'SM-A175N_128G', pet_name: null, colour: '블루', capacity: '128G' };
  const FLIP = { ...A17, model_id: 42, model_name: 'SM-F766N_256G', capacity: '256G' };
  const NAMED = { new_model: { model_name: '갤럭시 A17', pet_name: null, capacity: '128G', colour: '블루', kind: '휴대폰' } };
  const FOUND = '번호 바코드는 SM-A175인데 같이 온 모델은 달라요(SM-F766). 모델을 확인해 주세요';
  const PICKED = '번호 바코드는 SM-A175인데 고른 모델은 달라요(SM-F766). 모델을 확인해 주세요';
  const shot = (rows, pin = null) => {
    const list = L.newList();
    L.setPin(list, pin);
    L.addUnits(list, rows.map(([number, code]) => ({ brand: 'samsung', number, code, gtin: EAN })), 'photo', ENV);
    return list;
  };
  // 처음 보는 상품 바코드 하나에 두 기종: 한 번에 골라도 번호가 다른 기종인 폰은 알려요. 그 폰에서는 가르치지 않아요
  const both = shot([['1000001', 'SMF766NZ'], ['1000002', 'SMA175AA'], ['1000003', null]]);
  look(both);
  L.pickGroup(both, `gtin:${EAN}`, { model: FLIP });
  assert.deepEqual(['1000001', '1000002', '1000003'].map(x => texts(both, x)), ['', PICKED, '']);
  assert.deepEqual(L.alarms(both, ENV).filter(([kind]) => kind === 'warn'), [['warn', row(both, '1000002').id, PICKED]]);
  L.setHead(both, 'supplier', { id: 1 }, ENV);
  assert.deepEqual(L.startSends(both, ENV, uuid)[0].body.units.map(u => [u.model_id, u.picked]), [[42, true], [42, false], [42, true]]);
  // 서버가 물은 줄: 고르기 전에는 서버의 까닭, 맞는 모델을 고르면 없어지고 틀린 것을 고르면 고른 모델을 말해요. 다른 까닭은 그대로예요
  const asked = shot([['1000002', 'SMA175AA']]);
  look(asked, () => ({ verdict: 'out_before', message: '예전에 나감: 12/4 판매', group: null, code_warn: FOUND, candidates: [A17, FLIP] }));
  const said = choice => {
    if (choice) L.pickRow(asked, asked.rows[0].id, choice, 'row');
    return L.notesOf(asked, asked.rows[0], ENV).map(t => [t.tone, t.text]);
  };
  const gone = ['warn', '예전에 나감: 12/4 판매'];
  assert.deepEqual(said(null), [gone, ['warn', FOUND]]);
  assert.deepEqual(said({ model: A17 }), [gone]);
  assert.deepEqual(said({ model: FLIP }), [gone, ['warn', PICKED]]);
  assert.deepEqual(said({ new_model: { ...NAMED.new_model, model_name: 'SM-F766N 512' } }), [gone, ['warn', PICKED]]);
  assert.deepEqual(said(NAMED), [gone], '이름으로 기종을 모르면 고른 사람의 말을 들어요');
  // 고정한 모델도 견줘요. 이름으로 기종을 모르면 사람이 이 번호를 보고 고른 것이 아니라서 서버의 까닭이 남아요
  const pinned = (choice, more) => {
    const list = shot([['1000002', 'SMA175AA']], choice);
    look(list, () => more);
    assert.equal(L.modelOf(list, list.rows[0]).from, 'pin');
    return texts(list, '1000002');
  };
  assert.equal(pinned({ model: FLIP }, {}), PICKED);
  assert.equal(pinned({ model: A17 }, { group: null, code_warn: FOUND }), '');
  assert.equal(pinned(NAMED, { group: null, code_warn: FOUND }), FOUND);
  // 서버가 저절로 찾은 것은 서버가 견줬어요: 사람이 그 코드에 붙인 모델이면 기종이 달라도 그 사람의 말이에요
  const auto = shot([['1000002', 'SMA175AA']]);
  look(auto, () => ({ model: FLIP, how: 'code' }));
  assert.equal(texts(auto, '1000002'), '');
});

test('notes: 읽기 파일이 다는 표시마다 까닭이 있고, 모르는 표시도 빈 글로 안 나와요', () => {
  const at = d => {
    const list = L.newList();
    L.addUnits(list, [{ brand: 'apple', number: APPLE1, doubt: [d] }], 'paste', ENV);
    look(list);
    const warn = L.notesOf(list, list.rows[0], ENV).filter(t => t.tone === 'warn');
    assert.equal(warn.length, 1, d);
    return warn[0].text;
  };
  const file = readFileSync(new URL('../paste-read.js', import.meta.url), 'utf8');
  const names = [...file.slice(file.indexOf(' *   doubt: '), file.indexOf(' * bad: ')).matchAll(/'([a-z]+)'\(/g)].map(m => m[1]);
  assert.ok(names.includes('zero') && names.length >= 3, `${names}`);
  assert.equal(at('zzz'), '한 번 더 봐 주세요');
  for (const d of new Set([...names, 'ask'])) assert.ok(at(d) && at(d) !== at('zzz'), d);
});
test('notes: 글에 적히거나 사람이 고른 통신사가 평소와 다르면 노란 글로 알려요. 거래처가 먼저고, 거래처로 모를 때만 모델이에요', () => {
  const env = { ...ENV, suppliers: [{ supplier_id: 1, name: '가상거래처', default_carrier: 'LG U+', default_auto: true, usual_carrier: 'LG U+' }, { supplier_id: 2, name: '시험 도매', default_carrier: null, usual_carrier: null }] };
  const kt = { ...SILVER, usual_carrier: 'KT' };
  const BY_SUPPLIER = '이 거래처는 지금까지 늘 LG U+였어요';
  const BY_MODEL = '이 모델은 지금까지 늘 KT였어요';
  const make = (carrier, supplier, model = kt) => {
    const list = L.newList();
    L.defaults(list, env);
    L.setHead(list, 'supplier', supplier, env);
    paste(list, `아이폰17프로 256 실버 ${APPLE1} ${carrier}`, env);
    look(list, () => ({ model, how: 'name' }));
    return list;
  };
  const says = list => L.notesOf(list, list.rows[0], env).map(t => [t.tone, t.text]);
  assert.deepEqual(says(make('SKT', { id: 1 })), [['warn', BY_SUPPLIER]], '둘 다 다르면 거래처 것 하나만');
  assert.deepEqual(says(make('LG U+', { id: 1 })), [], '거래처와 같으면 모델과 달라도 말하지 않아요');
  assert.deepEqual(says(make('SKT', { id: 2 })), [['warn', BY_MODEL]]);
  assert.deepEqual(says(make('SKT', { name: '새 가상거래처' })), [['warn', BY_MODEL]]);
  assert.deepEqual(says(make('KT', { id: 2 })), []);
  assert.deepEqual(says(make('SKT', { id: 2 }, { ...SILVER, usual_carrier: null })), [], '평소를 모르면 말하지 않아요');
  assert.deepEqual(says(make('SKT', { id: 2 }, { ...SILVER, usual_carrier: '없어진 통신사' })), []);
  // 저절로 들어간 통신사는 평소를 따른 것이라 말하지 않아요. 사람이 위나 줄에서 고르면 말해요
  const list = make('', { id: 1 });
  assert.deepEqual([L.carrierOfRow(list, list.rows[0], env), says(list)], ['LG U+', []]);
  const set = { ...env, suppliers: [{ ...env.suppliers[0], default_carrier: 'SKT', default_auto: false }] };
  assert.deepEqual([L.carrierOfRow(list, list.rows[0], set), L.notesOf(list, list.rows[0], set)], ['SKT', []], '[거래처 관리]에서 사람이 정한 것도요');
  L.setHead(list, 'carrier', 'SKT', env);
  assert.deepEqual(says(list), [['warn', BY_SUPPLIER]]);
  L.setHead(list, 'carrier', 'LG U+', env);
  assert.deepEqual(says(list), []);
  L.setRow(list, list.rows[0].id, 'carrier', 'unknown');
  assert.deepEqual(says(list), [['warn', BY_SUPPLIER]], '모름도 평소와 달라요');
  // 거래처를 바꾸면 그 거래처로 다시 견줘요
  L.setHead(list, 'supplier', { id: 2 }, env);
  assert.deepEqual(says(list), [['warn', BY_MODEL]]);
  // 막지 않아요
  assert.deepEqual([L.lacking(list, env), L.startSends(list, env, uuid).length], [null, 1]);
});

test('notes: 보는 중 · 못 찾아봄 · 답을 못 받음', () => {
  const list = L.newList();
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  shoot(list, APPLE1);
  const at = () => L.notesOf(list, list.rows[0], ENV).map(t => t.text);
  assert.deepEqual(at(), ['보는 중이에요']);
  L.askFailed(list, L.takeAsk(list));
  assert.deepEqual(at(), ['모델을 못 찾아봤어요']);
  // 모델은 아는 번호면(전에 받은 답 · 고른 것 · 고정한 것) 못 본 것은 이미 있는 번호인지예요
  L.pickRow(list, list.rows[0].id, { model: SILVER }, 'row');
  assert.deepEqual(at(), ['이미 있는 번호인지 못 봤어요']);
  const [s] = L.startSends(list, ENV, uuid);
  L.goSend(list, s.batch_id);
  assert.deepEqual(at(), ['넣는 중이에요']);
  L.doubtSend(list, s.batch_id);
  assert.deepEqual(at(), ['답을 못 받았어요']);
});

test('tally: 막힌 번호는 대수에서 빼고 까닭을 말해요', () => {
  const list = L.newList();
  paste(list, `${APPLE1}\n${APPLE2}\n${APPLE3}\n1234567`);
  assert.deepEqual([L.tally(list, ENV).send, L.tally(list, ENV).wait], [4, 4]);
  look(list, r => ({ [APPLE1]: { verdict: 'blocked', message: 'm' }, [APPLE2]: { verdict: 'blocked_other_model', message: 'm' }, 1234567: { verdict: 'invalid', message: '번호 규칙에 안 맞아요' } })[r.number] || {});
  const t = L.tally(list, ENV);
  assert.deepEqual([t.all, t.send, t.wait, t.outText], [4, 1, 0, '2대는 빼고 넣어요 · 이미 재고에 있어요 / 1대는 빼고 넣어요 · 번호 규칙에 안 맞아요']);
});

test('tally: 재고 · 확인 대기 · 이동 중 · 고객분출을 나눠 말해요. 넣을 때 막힌 것도요', () => {
  const list = L.newList();
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  const [a, b, c, d, e] = ['1000001', '1000002', '1000003', '1000004', '1000005'];
  paste(list, [a, b, c, d, e, APPLE1].join('\n'));
  const where = { [a]: 'stock', [b]: 'pending', [c]: 'pending', [d]: 'transit' };
  look(list, r => (where[r.number] ? { verdict: 'blocked', message: 'm', where: { state: where[r.number], place_name: '가상1호점', in_date: '2026-12-04' } } : {}));
  const [s] = L.startSends(list, ENV, uuid);
  L.refuseSend(list, s.batch_id, { status: 409, code: 'batch_blocked', units: [{ brand: 'samsung', number: e, verdict: 'blocked', message: '가상1호점 고객분출이에요', where: { state: 'customer_out' } }] });
  assert.equal(L.tally(list).outText, '1대는 빼고 넣어요 · 이미 재고에 있어요 / 2대는 빼고 넣어요 · 이미 확인 대기에 있어요 / 1대는 빼고 넣어요 · 매장 사이를 옮기는 중이에요 / 1대는 빼고 넣어요 · 고객분출이에요');
  // 치운 번호는 서버가 말한 까닭 그대로 돌려줘요
  L.removeRow(list, row(list, APPLE1).id);
  assert.deepEqual(L.sweep(list).map(x => [x.number, x.why]), [[a, 'm'], [b, 'm'], [c, 'm'], [d, 'm'], [e, '가상1호점 고객분출이에요']]);
});

// ───────── 넣기 ─────────

test('batches: 거래처와 매장마다 하나씩, 막힌 번호는 빼고 나눠요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  paste(list, [
    '모델명\t일련번호\t입고처\t매장\t통신사\t입고가\t비고',
    `UIP17PR-256 실버\t${APPLE1}\t가상거래처\t가상1호점\tSKT\t1550000\t`,
    'SM-S942N 블랙\t1234567\t시험 도매\t가상1호점\tKT\t\t박스 찌그러짐 불량',
    `UIP17PR-256 실버\t${APPLE2}\t가상거래처\t가상2호점\tLGU+\t\t`,
    `UIP17PR-256 실버\t${APPLE3}\t가상거래처\t가상1호점\tSKT\t\t`,
  ].join('\n'));
  look(list, r => (r.number === APPLE3 ? { verdict: 'blocked', message: 'm' } : r.brand === 'apple' ? { model: SILVER, how: 'name' } : {}));
  assert.deepEqual(L.batchesOf(list, ENV).map(b => [b.supplierName, b.placeName, b.count]), [['가상거래처', '가상1호점', 1], ['시험 도매', '가상1호점', 1], ['가상거래처', '가상2호점', 1]]);
  assert.deepEqual(L.shown(list, 'supplier', ENV), { mixed: true, value: null });
  const [a, b, c] = L.startSends(list, ENV, uuid);
  assert.equal(new Set([a, b, c].map(s => s.batch_id)).size, 3);
  assert.deepEqual(a.body, {
    batch_id: a.batch_id, supplier_id: 1, supplier_name: null, receive_method: 'parcel', tracking_no: null, note: null, place_id: 1, place_reason: null, rebind: [],
    units: [{ brand: 'apple', number: APPLE1, via: 'paste', raw: null, format: null, gtin: null, gtin_doubt: false, code: null, code_one_colour: false, name: 'UIP17PR-256 실버', model_id: 7, picked: false, new_model: null, carrier: 'SKT', defect: false, note: null, cost: 1550000 }],
  });
  assert.deepEqual([b.body.supplier_id, b.body.units[0].carrier, b.body.units[0].defect, b.body.units[0].model_id], [2, 'KT', true, null]);
  assert.match(b.body.units[0].note, /찌그러짐/);
  assert.deepEqual([c.body.place_id, c.body.units[0].carrier], [2, 'LG U+']);
  // 이미 보내고 있는 줄은 또 나뉘지 않아요
  assert.deepEqual(L.batchesOf(list, ENV), []);
  assert.deepEqual(L.startSends(list, ENV, uuid), []);
});

test('setHead: 직접 적으려다 이름을 비워 두면 안 정한 것이에요. 그 뒤에 붙인 글이나 고른 거래처가 빈 줄에 들어가요', () => {
  const start = () => {
    const list = L.newList();
    L.defaults(list, ENV);
    paste(list, `${APPLE1} SKT`);
    L.setHead(list, 'supplier', { name: '' }, ENV);
    assert.equal(L.lacking(list, ENV).at, 'supplier');
    return list;
  };
  const suppliers = list => L.batchesOf(list, ENV).map(b => [b.supplierName, b.count]);
  // 거래처가 적힌 글을 붙이면 안 정한 줄도 그 거래처예요(처음부터 비어 있던 줄과 같아요)
  let list = start();
  paste(list, `거래처: 가상거래처\n${APPLE2} SKT`);
  assert.deepEqual(suppliers(list), [['가상거래처', 2]]);
  assert.equal(L.lacking(list, ENV), null);
  // 거래처가 여럿인 글이면 위에서 고른 거래처가 빈 줄을 채워요
  list = start();
  paste(list, `번호\t거래처\n${APPLE2}\t가상거래처\n${APPLE3}\t시험 도매`);
  assert.deepEqual(L.setHead(list, 'supplier', { id: 2 }, ENV).filled, 1);
  assert.deepEqual(suppliers(list), [['시험 도매', 2], ['가상거래처', 1]]);
  // 적던 이름을 지워도 같아요
  list = start();
  L.renameSupplier(list, '새가게', ENV);
  L.renameSupplier(list, ' ', ENV);
  paste(list, `거래처: 가상거래처\n${APPLE2} SKT`);
  assert.deepEqual(suppliers(list), [['가상거래처', 2]]);
});

test('supplier: 거래처 없이 먼저 넣은 번호가 뒤에 붙인 글의 거래처 · 매장을 따라가면 어느 줄인지 알려 주고, 그 줄만 다시 비워 둘 수 있어요', () => {
  const env = { ...ENV, default_place_id: null };
  const start = (text, first = `${APPLE1} SKT`) => {
    const list = L.newList();
    L.defaults(list, env);
    paste(list, first, env);
    return [list, paste(list, text, env).followed];
  };
  const own = (list, field = 'supplier') => list.rows.map(r => ({ supplier: L.supplierOf(list, r), place: L.placeOf(list, r, env) })[field]);
  const [list, followed] = start(`거래처: 가상거래처\n매장: 가상2호점\n${APPLE2} SKT`);
  assert.deepEqual([own(list), own(list, 'place')], [[{ id: 1 }, { id: 1 }], [2, 2]]);
  assert.deepEqual(followed, { supplier: [row(list, APPLE1).id], place: [row(list, APPLE1).id] });
  L.unfollow(list, followed);
  assert.deepEqual([own(list), own(list, 'place')], [[null, { id: 1 }], [null, 2]]);
  assert.equal(L.lacking(list, env).at, 'supplier');
  // 위에서 고르면 비워 둔 줄에만 들어가고, 뒤에 넣는 번호도 고른 것이에요
  assert.equal(L.setHead(list, 'supplier', { id: 2 }, env).filled, 1);
  assert.equal(L.setHead(list, 'place', 1, env).filled, 1);
  shoot(list, APPLE3, env);
  assert.deepEqual([own(list), own(list, 'place')], [[{ id: 2 }, { id: 1 }, { id: 2 }], [1, 2, 1]]);
  // 이 글에 든 번호, 거래처가 정해져 있던 번호, 거래처가 없거나 여럿인 글은 따라간 것이 아니에요
  const none = { supplier: [], place: [] };
  assert.deepEqual(start(`거래처: 가상거래처\n${APPLE1} SKT`)[1], none);
  assert.deepEqual(start(`거래처: 가상거래처\n${APPLE2} SKT`, `거래처: 시험 도매\n${APPLE1} SKT`)[1], none);
  assert.deepEqual(start(`${APPLE2} SKT`)[1], none);
  assert.deepEqual(start(`번호\t거래처\n${APPLE2}\t가상거래처\n${APPLE3}\t시험 도매`)[1], none);
});

test('supplier: 글의 거래처가 목록의 것과 조금 다르면 비슷한 거래처를 알려 주고, 그것으로 바꾸거나 새 거래처로 둘 수 있어요', () => {
  const env = { ...ENV, suppliers: [...ENV.suppliers, { supplier_id: 3, name: '시험도매2', default_carrier: null }, { supplier_id: 4, name: '가나', default_carrier: null }] };
  const like = list => L.likeSuppliers(list, env).map(x => [x.name, x.like.map(s => s.supplier_id)]);
  const given = name => { const list = L.newList(); paste(list, `거래처\t모델명\t일련번호\n${name}\tUIP17PR-256 실버\t${APPLE1}`, env); return list; };
  // 한 글자 다름 · 빠짐 · 앞뒤에 더 붙음. 가까운 것부터예요
  assert.deepEqual(like(given('시험도메')), [['시험도메', [2]]]);
  assert.deepEqual(like(given('시험도')), [['시험도', [2, 3]]]);
  assert.deepEqual(like(given('(주)시험 도매')), [['(주)시험 도매', [2]]]);
  assert.deepEqual(like(given('가상거래쳐')), [['가상거래쳐', [1]]]);
  // 목록에 있는 것 · 아주 다른 것 · 두 글자 이름의 한 글자는 안 물어요
  for (const name of ['시험 도매', '시험도매', '새가게', '처음거래', '가다']) assert.deepEqual(like(given(name)), [], name);

  // 붙일 때 한 번 말해요. 거래처 없이 먼저 붙인 번호가 이 글의 거래처를 따라와도요
  const first = L.newList();
  paste(first, APPLE2, env);
  const text = `거래처: 시험도메\nUIP17PR-256 실버 ${APPLE1}`;
  assert.deepEqual([paste(first, text, env).warn, paste(first, text, env).warn], [["거래처 '시험도메'은(는) 목록에 없어요"], []]);

  // 위 칸을 따라가던 줄도, 제 거래처가 적힌 줄도 바뀌어요
  const list = given('시험도메');
  paste(list, `거래처\t모델명\t일련번호\n시험도메\tUIP17PR-256 실버\t${APPLE2}\n가상거래처\tUIP17PR-256 실버\t${APPLE3}`, env);
  L.takeSupplier(list, '시험도메', 2);
  assert.deepEqual([list.rows.map(r => L.supplierOf(list, r).id), like(list)], [[2, 2, 1], []]);

  // 새 거래처라고 하면 다시 안 물어요. 새로 고쳐도, 다음 것을 붙여도요
  const own = given('시험도메');
  L.newSupplier(own, '시험도메');
  const back = L.unpack(L.pack(own, '나'), '나');
  assert.deepEqual([like(own), like(back), back.rows.map(r => L.supplierOf(back, r))], [[], [], [{ name: '시험도메' }]]);
});

test('supplier: 목록에 없는 거래처가 폰들 사이의 제목 줄에 적혔으면, 그 아래 폰을 어느 거래처 것으로 읽었는지 말해요. 폰의 거래처는 안 바꿔요', () => {
  const names = [...OPT.suppliers, '라온텔레콤', '라온모바일', '(주)새벽유통', '블랙샵'];
  const env = { ...ENV, suppliers: names.map((name, i) => ({ supplier_id: i + 1, name, default_carrier: null })) };
  const read = (text, places = OPT.places) => {
    const list = L.newList();
    const { warn } = L.addRead(list, L.readLong(text, { ...OPT, suppliers: names, places }), 'paste', env);
    return [list.rows.map(r => (L.supplierOf(list, r) || {}).id), list.tips.map(t => t.text), warn];
  };
  const phone = number => `UIP17PR-256 실버 ${number}`;
  const two = line => read(`가상거래처\n${phone(APPLE1)}\n\n${line}\n${phone(APPLE2)}`);
  const told = (name, ids = [1, 1]) => [ids, [`글에 적힌 '${name}'은(는) 거래처 목록에 없어요. 그 아래 폰은 가상거래처 것으로 읽었어요. 다르면 빼고 따로 붙여 주세요`], [`거래처 '${name}'은(는) 목록에 없어요`]];
  for (const line of ['누리통신', '[누리통신]', '<누리통신>', '★누리통신★', '----누리통신----', '2. 누리통신', '(주)누리통신', '누리 통신', '누리통신 2대', '누리통신 입고', '누리통신 물건입니다', '누리통신꺼', '누리통신입니다', '누리통신 박과장님', '누리통신 12/23',
    '거래처 누리통신', '누리통신 SKT 2대', '누리통신\t\t', '[김시험] [오후 3:12] 누리통신']) assert.deepEqual(two(line), told('누리통신'), line);
  for (const name of ['누리텔레콤', '누리모바일', '누리유통', '누리상사', '누리상회', '누리네트웍스', '누리샵', '라온', '새벽']) assert.deepEqual(two(name), told(name), name);
  // 매장까지 적은 줄이면, 그 매장이 어느 폰의 것인지 모른다는 말도 해요
  const [ids, tips, warn] = told('누리통신'), shop = "글에 매장 '가상2호점'이 적혀 있는데 어느 폰의 매장인지 몰라서 안 넣었어요. 매장을 확인해 주세요";
  assert.deepEqual(two('누리통신 가상2호점'), [ids, [shop, ...tips], [shop, ...warn]]);

  // 앞말이 매장 이름과 같아도 '통신 · 유통'까지가 거래처 이름이에요. 매장 이름을 다 적었으면(본점 모바일) 거래처가 아니에요
  for (const places of [['본점', '누리점'], ['본점', '누리']]) for (const name of ['누리 통신', '누리 유통 2대', '[누리 통신]', '누리 모바일 물건입니다']) assert.deepEqual(read(`가상거래처\n${phone(APPLE1)}\n${name}\n${phone(APPLE2)}`, places), told(name.match(/누리 (?:통신|유통|모바일)/)[0].replace(' ', '')), `${places} ${name}`);
  for (const line of ['누리점 모바일', '본점 모바일 입고', '누리점 통신']) assert.deepEqual(read(`가상거래처\n${phone(APPLE1)}\n${line}\n${phone(APPLE2)}`, ['본점', '누리점']).slice(1), [[], []], line);

  // 모르는 거래처가 먼저 적혀도 위 칸이 하나뿐인 아는 거래처라 그쪽으로 들어가요. 같은 이름은 한 번만 말해요
  assert.deepEqual(read(`누리통신\n${phone(APPLE1)}\n\n가상거래처\n${phone(APPLE2)}`), told('누리통신'));
  assert.deepEqual(read(`가상거래처\n${phone(APPLE1)}\n누리통신\n${phone(APPLE2)}\n누리통신\n${phone(APPLE3)}`), told('누리통신', [1, 1, 1]));
  // 500대가 넘는 글도요
  const many = serials(620);
  assert.deepEqual(read(['가상거래처', ...many.map(phone).flatMap((x, i) => (i === 610 ? ['누리통신', x] : [x]))].join('\n')).slice(1), told('누리통신').slice(1));

  const none = [[1, 1], [], []];
  for (const line of ['확인 부탁드립니다', '이상입니다', '감사합니다', '담당 김시험', '김시험', '박과장 010-1234-5678', '서울시 가상구 시험로 12', 'SK텔레콤', 'KT', 'KT모바일', '에스케이텔레콤', '헬로모바일', 'KT M모바일', 'SK 7모바일', '엠모바일', 'U모바일', '세븐모바일', '인스모바일', '코드모바일', '찬스모바일', '유모바일', '토스모바일', '리브모바일', '프리텔레콤', '프리티 모바일', '알뜰모바일', '이야기모바일', '아이즈모바일', '쉐이크모바일', '이지모바일 2대', '통신사 확인 중', '가상2호점', '가상 거래처', '가상', '블랙', '미개봉',
    '누리통신은 내일 보낼게요', '누리통신 도착했나요?', '정산은 누리통신으로 해 주세요']) assert.deepEqual(two(line), none, line);
  // 아는 거래처 · 이름표로 적은 거래처는 그 거래처로 읽혀요. 다른 거래처의 제목이 바로 아래에 있거나 아래에 폰이 없으면 물을 폰이 없어요
  assert.deepEqual(two('새벽유통'), [[1, 5], [], []]);
  assert.deepEqual(two('거래처: 누리통신'), [[1, undefined], [], []]);
  assert.deepEqual(two('누리통신\n시험 도매'), [[1, 2], [], []]);
  assert.deepEqual(read(`가상거래처\n${phone(APPLE1)}\n${phone(APPLE2)}\n누리통신`), none);
  // 아는 거래처가 하나도 없으면 위 칸이 물어요
  assert.deepEqual(read(`누리통신\n${phone(APPLE1)}`), [[undefined], [], []]);
  // 카톡 보낸 사람의 거래처는 그 사람의 폰만이라, 다른 사람 말의 폰은 거래처가 비어 있어요
  assert.deepEqual(read(`[가상거래처] [오후 3:10] ${phone(APPLE1)}\n[이시험] [오후 3:11] 누리통신\n[이시험] [오후 3:11] ${phone(APPLE2)}`)[1].filter(t => t.includes('누리통신')), []);
});

test('carrier: 직접 적은 거래처가 목록에 있는 이름이면 넣을 때처럼 그 거래처의 통신사를 따르고, 다르게 적힌 것은 알려요', () => {
  const env = { ...ENV, suppliers: [{ supplier_id: 1, name: '가상거래처', default_carrier: 'LG U+', default_auto: true, usual_carrier: 'LG U+' }], last: { supplier_id: null, carrier: 'KT', method: null } };
  const list = L.newList();
  paste(list, `${APPLE1}\n${APPLE2} SKT`, env);
  look(list);
  const at = () => list.rows.map(r => [L.carrierOfRow(list, r, env), L.notesOf(list, r, env).map(t => t.text)]);
  const typed = name => { L.renameSupplier(list, name, env); return at(); };
  L.setHead(list, 'supplier', { name: '' }, env);
  assert.deepEqual(at(), [['KT', []], ['SKT', []]]);
  // 새 거래처면 통신사를 몰라서, 지난번 것으로 채운 줄은 맞는지 물어요
  const LAST = ['거래처로도 모델로도 몰라서 지난번 통신사로 넣었어요. 통신사가 맞나요?'];
  assert.deepEqual(typed('가상거래'), [['KT', LAST], ['SKT', []]]);
  assert.deepEqual(typed('가상 거래처'), [['LG U+', []], ['SKT', ['이 거래처는 지금까지 늘 LG U+였어요']]]);
  assert.deepEqual(L.batchesOf(list, env).map(b => b.supplier), [{ id: 1 }]);
  assert.deepEqual(typed('가상거래처둘'), [['KT', LAST], ['SKT', []]], '이어서 치면 그 거래처가 아니에요');
});

test('batches: 직접 적은 거래처가 목록에 있는 이름이면 그 거래처로 넣어요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  paste(list, `아이폰 17 ${APPLE1} SKT`);
  L.setHead(list, 'supplier', { name: ' 시험도매 ' }, ENV);
  paste(list, `거래처: 시험 도매\n아이폰 17 ${APPLE2} SKT`);
  const sends = L.startSends(list, ENV, uuid);
  assert.deepEqual(sends.map(s => [s.supplierName, s.body.supplier_id, s.body.supplier_name, s.count]), [['시험 도매', 2, null, 2]]);
});

test('body: 직원은 매장을 고르지 않으면 보내지 않고, 입고가와 새 모델은 절대 안 나가요', () => {
  const list = L.newList();
  L.defaults(list, STAFF);
  L.setHead(list, 'supplier', { name: ' 처음거래처 ' }, STAFF);
  L.setHead(list, 'carrier', 'unknown', STAFF);
  L.addUnits(list, [{ brand: 'apple', number: APPLE1, cost: 1550000, name: '처음 폰 블루' }], 'paste', STAFF);
  look(list);
  L.pickGroup(list, 'text:처음폰블루', { new_model: { model_name: '처음', colour: '블루' } });
  let [s] = L.startSends(list, STAFF, uuid);
  assert.deepEqual([s.body.supplier_id, s.body.supplier_name, s.body.place_id, s.body.place_reason], [null, '처음거래처', null, null]);
  assert.equal(s.body.units[0].carrier, 'unknown');
  assert.ok(!('cost' in s.body.units[0]) || s.body.units[0].cost === null);
  assert.equal(s.body.units[0].new_model, null);
  L.releaseSend(list, s.batch_id);
  L.setHead(list, 'place', 2, STAFF);
  list.head.reason = ' 다른 매장으로 감 ';
  [s] = L.startSends(list, STAFF, uuid);
  assert.deepEqual([s.body.place_id, s.body.place_reason], [2, '다른 매장으로 감']);
});

test('lacking: 비어 있는 칸을 차례대로 알려요', () => {
  const list = L.newList();
  const env = { ...ENV, default_place_id: null };
  assert.equal(L.lacking(list, env).at, 'text');
  shoot(list, APPLE1);
  look(list);
  assert.deepEqual(L.lacking(list, env), { at: 'supplier', text: '거래처를 골라 주세요' });
  L.setHead(list, 'supplier', { id: 2 }, env);
  assert.deepEqual(L.lacking(list, env), { at: 'carrier', text: '통신사를 골라 주세요' });
  L.setHead(list, 'carrier', 'KT', env);
  assert.deepEqual(L.lacking(list, env), { at: 'place', text: '매장을 골라 주세요' });
  L.setHead(list, 'place', 1, env);
  assert.equal(L.lacking(list, env), null);
  // 직원: 매장 짝이 없으면 고르게 하고, 다른 매장이면 사유가 꼭 있어야 해요
  const staff = { ...STAFF, work: { working: true, place_id: null, place_name: null, unmapped: true } };
  L.setHead(list, 'place', null, staff);
  assert.equal(L.lacking(list, staff).at, 'place');
  L.setHead(list, 'place', 2, staff);
  assert.deepEqual(L.lacking(list, staff), { at: 'reason', text: '매장이 다른 사유를 적어 주세요' });
  list.head.reason = '짐작이 틀림';
  assert.equal(L.lacking(list, staff), null);
  // 막힌 번호뿐이면 넣을 것이 없어요
  list.rows[0].seen.verdict = 'blocked';
  assert.equal(L.lacking(list, staff).at, 'text');
});

test('lacking: 보는 중인 번호의 통신사는 모델을 알면 채워질 수 있어서, 다 본 뒤에도 비어 있을 때만 고르라고 해요', () => {
  const lack = { at: 'carrier', text: '통신사를 골라 주세요' };
  for (const [seen, after] of [[{ model: { ...SILVER, usual_carrier: 'KT' }, how: 'name' }, null], [{ model: SILVER, how: 'name' }, lack], [null, lack]]) {
    const list = L.newList();
    L.setHead(list, 'supplier', { id: 2 }, ENV);
    L.defaults(list, ENV);
    paste(list, `UIP17PR-256 실버 ${APPLE1}`);
    assert.equal(L.lacking(list, ENV), null);
    if (seen) look(list, () => seen);
    else L.askFailed(list, L.takeAsk(list));
    assert.deepEqual(L.lacking(list, ENV), after);
    // 다 본 번호가 비어 있으면, 뒤에 붙인 번호를 보는 중이어도 바로 고르라고 해요
    shoot(list, APPLE2);
    assert.deepEqual(L.lacking(list, ENV), after);
  }
});

test('doubted: 취소 · 반품 같은 말이 곁에 있던 폰은 넣기 전에 물어요. 답할 때까지 또 묻고, 답한 번호와 못 넣는 번호는 안 물어요', () => {
  const long = (list, text) => L.addRead(list, L.readLong(text, OPT), 'paste', ENV);
  const ask = list => { const { ids, cancel } = L.takeDoubted(list); return [ids.map(id => list.rows.find(r => r.id === id).number), cancel]; };
  const list = L.newList();
  long(list, `UIP17PR-256 실버 ${APPLE1} SKT\nUIP17PR-256 실버 ${APPLE2} SKT 취소\nS26 256 블랙 1234567 반품\nS26 256 블랙 7654321 취소`);
  look(list, r => (r.number === '7654321' ? { verdict: 'blocked', message: '창동 재고에 이미 있어요' } : {}));
  // 보여 주기만 한 것은 답이 아니에요: 답하기 전에 또 누르거나 화면을 새로 열어도 물어요
  const again = l => L.unpack(L.pack(l, '김가상'), '김가상');
  for (const l of [list, list, again(list)]) assert.deepEqual(ask(l), [[APPLE2, '1234567'], true]);
  L.answered(list, [row(list, APPLE2).id]);
  assert.deepEqual(ask(list), [['1234567'], true]);
  L.answered(list, L.takeDoubted(list).ids);
  assert.deepEqual(ask(list)[0], []);
  // 답한 것은 새로 열어도, 넣었는데 안 들어가서 돌아와도 다시 안 물어요. 뒤에 붙인 것만 물어요
  const open = again(list);
  assert.deepEqual(ask(open)[0], []);
  L.setHead(open, 'supplier', { id: 1 }, ENV);
  const [send] = L.startSends(open, ENV, uuid);
  L.releaseSend(open, send.batch_id);
  assert.deepEqual(ask(open)[0], []);
  long(open, `UIP17PR-256 실버 ${APPLE2} SKT 취소\nUIP17PR-256 실버 ${APPLE3} SKT 교환`);
  assert.deepEqual(ask(open), [[APPLE3], true]);
  L.answered(open, L.takeDoubted(open).ids);
  // 목록에 있던 폰을 취소한다는 글이 뒤에 와도 노란 글이 붙고 물어요
  assert.equal(texts(open, APPLE1), '');
  long(open, `${APPLE1} 취소요`);
  assert.match(texts(open, APPLE1), /^원래 글을 한 번 더 봐 주세요\. 취소 · 반품이나 /);
  assert.deepEqual(ask(open), [[APPLE1], true]);
  // 다른 까닭(번호의 이름표를 몰라요)이면 취소 · 반품 같은 말이 있다고 하지 않아요
  const other = L.newList();
  long(other, '박스번호 4100169');
  assert.deepEqual(ask(other), [['4100169'], false]);
  // 거래처 목록을 기다리는 동안 적어 둔 글도 그래요
  const waits = L.newList();
  L.addRead(waits, L.keepable(`UIP17PR-256 실버 ${APPLE1} SKT 취소`, false), 'paste', ENV);
  assert.deepEqual(ask(waits), [[APPLE1], true]);
});

test("doubted: 'S26 + 자급제'처럼 S26+인지 몰라서 묻는 폰에는 취소 · 반품 이야기가 아니라 그 말을 해요. 모델을 손으로 고르면 풀려요", () => {
  const PLUS = '플러스(+) · 울트라(U) · 프로(P)인지 확실하지 않아요. 모델이 맞나요?', long = (list, text) => L.addRead(list, L.readLong(text, OPT), 'paste', ENV);
  const ask = list => L.takeDoubted(list).ids.map(id => list.rows.find(r => r.id === id).number);
  const start = text => {
    const list = L.newList();
    long(list, text);
    look(list, r => (r.name ? { model: S26, how: 'name' } : {}));
    return list;
  };
  const list = start('S26 + 자급제 1234567\nS26 + SKT 1234568 취소\nS26+ 256 블랙 1234569 SKT');
  assert.equal(texts(list, '1234567'), `${PLUS} / 원래 글을 한 번 더 봐 주세요. 취소 · 반품이나 다른 거래처 이야기가 곁에 있거나, 번호 · 색 · 통신사 · 입고가가 확실하지 않아요`, '글에 취소라는 말이 있으면 둘 다 말해요');
  assert.deepEqual(ask(list), ['1234567', '1234568']);
  const one = start('S26 + 자급제 1234567');
  assert.deepEqual([texts(one, '1234567'), ask(one)], [PLUS, ['1234567']]);
  assert.equal(texts(L.unpack(L.pack(one, '김가상'), '김가상'), '1234567'), PLUS);
  L.pickRow(one, row(one, '1234567').id, { model: S26 }, 'row');
  assert.deepEqual([texts(one, '1234567'), ask(one)], ['', []]);
  // 먼저 찍은 폰에 모델만 나중에 붙여도 그 말을 해요. 되돌리면 없어져요
  const late = L.newList();
  shoot(late, '1234567');
  const { token } = L.track(late, () => long(late, 'S26 + 자급제 1234567'));
  assert.deepEqual([row(late, '1234567').name, texts(late, '1234567').includes(PLUS), ask(late)], ['S26', true, ['1234567']]);
  L.undo(late, token);
  assert.deepEqual([row(late, '1234567').name, texts(late, '1234567').includes(PLUS), ask(late)], ['', false, []]);
  // 답한 폰에 '+' 칸의 모델만 나중에 붙여도 다시 묻지 않아요
  const told = L.newList();
  long(told, '박스번호 1234567');
  L.answered(told, L.takeDoubted(told).ids);
  long(told, '+\tS26 256 블랙\t1234567');
  assert.deepEqual([row(told, '1234567').name, ask(told)], ['S26 256 블랙', []]);
  // 글머리 표시일 때가 많은 '+' 칸은 노란 글만이고 넣기 전에 안 물어요
  const dot = start('+\tS26 256 블랙\t1234567');
  assert.deepEqual([texts(dot, '1234567'), ask(dot)], [PLUS, []]);
});

test('doubted: 취소 · 반품 같은 말이 있다고 하는 것은 그 폰의 줄이나 비고에 있을 때만이에요. 안내나 다른 줄의 말이면 단정하지 않아요', () => {
  const ask = (...texts) => {
    const list = L.newList();
    for (const text of texts) L.addRead(list, L.readLong(text, OPT), 'paste', ENV);
    const { ids, cancel } = L.takeDoubted(list);
    return [ids.map(id => list.rows.find(r => r.id === id).number), cancel, list];
  };
  for (const [text, numbers, cancel] of [
    ['SM-S942N 블랙 4100101\n박스번호 4100102\n교환 반품 불가합니다', ['4100102'], false],
    ['SM-S942N 블랙 4100101\n박스번호 4100102 취소\n교환 반품 불가합니다', ['4100102'], true],
    ['단가 정정해서 다시 보내요\nSM-S942N 블랙 4100101\nSM-S942N 블랙 4100102 취소', ['4100101', '4100102'], false],
    ['오늘 판매분\nSM-S942N 블랙 4100101\nSM-S942N 블랙 4100102\n반품은 7일 안에 해 주세요', ['4100101', '4100102'], false],
    // 앞의 0이 빠진 번호도, 같은 번호를 아래에 또 적어 취소한 것도 그 폰의 말이에요
    ['SM-S942N 블랙 4100101\nSM-S942N 블랙 410033 취소', ['0410033'], true],
    ['SM-S942N 블랙 4100101\nSM-S942N 블랙 4100102\n4100102 취소', ['4100102'], true],
    // 앞말과 뒷말을 다 붙여 적어도 그 폰의 말이에요
    ['SM-S942N 블랙 4100101\nSM-S942N 블랙 4100102 개통취소건', ['4100102'], true],
    ['SM-S942N 블랙 4100101\nSM-S942N 블랙 4100102 고객취소했어요', ['4100102'], true],
    // 하나라도 까닭을 모르면 모두를 단정하지 않아요
    ['SM-S942N 블랙 4100101 취소\n박스번호 4100102', ['4100101', '4100102'], false],
  ]) assert.deepEqual(ask(text).slice(0, 2), [numbers, cancel], text);
  // 500대를 넘겨 나눠 읽은 글의 뒤쪽 폰도 제 줄을 봐요
  const many = Array.from({ length: 700 }, (_, i) => `SM-S942N 블랙 ${4100001 + i}${i === 650 ? ' 취소' : ''}`);
  assert.deepEqual(ask(['박스번호 5100001', ...many].join('\n')).slice(0, 2), [['5100001', '4100651'], false]);
  assert.deepEqual(ask(many.join('\n')).slice(0, 2), [['4100651'], true]);
  // 다른 까닭으로 물었던 폰을 취소한다는 글이 뒤에 오면, 이미 답했어도 다시 물어요
  const [, , list] = ask('박스번호 4100102\n교환 반품 불가합니다');
  L.answered(list, L.takeDoubted(list).ids);
  const { token } = L.track(list, () => L.addRead(list, L.readLong('4100102 취소요', OPT), 'paste', ENV));
  assert.deepEqual([L.takeDoubted(list).ids.length, L.takeDoubted(list).cancel], [1, true]);
  // 그 글을 되돌리면 앞의 답 그대로예요
  L.undo(list, token);
  assert.equal(L.takeDoubted(list).ids.length, 0);
});

test('doubted: 시트의 비고 · 메모 칸에 적힌 취소 · 반품도 물어요. 교환 불가처럼 조건을 적은 말은 안 물어요', () => {
  const ask = (note, head = '비고') => {
    const list = L.newList();
    L.addRead(list, L.readLong(`모델명\t색상\t일련번호\t${head}\nSM-S942N\t블랙\t4100101\t\nSM-S942N\t블랙\t4100102\t${note}`, OPT), 'paste', ENV);
    const { ids, cancel } = L.takeDoubted(list);
    assert.deepEqual([list.rows.length, row(list, '4100102').note], [2, note], '비고 글은 적힌 그대로예요');
    return ids.length ? [ids.map(id => list.rows.find(r => r.id === id).number).join(), cancel] : [];
  };
  for (const head of ['비고', '메모', '특이사항', '참고']) assert.deepEqual(ask('취소', head), ['4100102', true], head);
  for (const note of ['반품', '취소 요청', '취소했어요', '고객 취소', '고객취소', '개통취소', '단순반품', '반품 예정', '박스 없음, 취소', '취소(박스 없음)', '교품', '교환', '교환 요청', '17프로로 교환', 'S26으로 교환', '회수', '보류', '분실', '박스 분실, 취소', '입고 제외']) assert.deepEqual(ask(note), ['4100102', true], note);
  for (const note of ['교환 불가', '반품 불가', '교환반품불가', '교환 · 반품 불가', '14일 이내 반품 가능', '교환 7일 이내', '교환권 증정', '취소 시 연락', '개통취소 시 연락', '취소 없음', '회수용 박스', '박스 분실', '충전기 제외', '분실보험 가입', 'VAT 제외', '정정발행', '급함', '박스훼손']) assert.deepEqual(ask(note), [], note);
  // 앞말과 뒷말을 다 붙여 적어도 띄어 적은 것과 똑같이 물어요. 같은 말이 길게 겹쳐도 멈추지 않아요
  for (const note of ['개통취소건', '고객반품건', '불량반품건', '고객취소됨', '개통취소했어요', '고객반품입니다', 'KT취소건', '이미취소됨', '당일반품', '12/3일반품', Array(60).fill('취소').join(' ')]) assert.deepEqual(ask(note), ['4100102', true], note);
  // 안 된다 · 아니라고 적은 말은 '반품 불가'처럼 안 물어요. 그 곁에 그 폰의 취소 · 반품이 따로 있으면 물어요
  for (const note of ['반품X', '교환 x', '반품×', '교환❌', '교환/반품 X', '교환, 반품 X', '교환 및 반품 X', '교환/반품/환불 X', '교환 · 환불 X', '반품X교환X', '반품 안함', '교환/반품 안 함', '반품은 안함', '취소 안 함', '교환 안해요', '반품 안돼', '반품 안 받음', '개통취소건 아님', '개통취소건X', '반품폰 아님', '교환이력 X', '교환이력 없음', '반품(X)', '교환/반품 : X', '취소 여부 N', '반품X SKT', '교환 X SKT', '반품X 2대', '미취소', '미반품', '일반품']) assert.deepEqual(ask(note), [], note);
  // 그 폰에 생긴 일이 아닌 이름은 앞말에서 안 띄워요
  for (const note of ['개통취소이력 무', '개통취소여부 확인', '왕복반품비 5천원', '고객반품택배비', '고객반품배송비 별도']) assert.deepEqual(ask(note), [], note);
  for (const note of ['취소, 반품X', '개통취소건 반품X', '교환X, 고객취소건', '고객반품, 교환 X', '반품, 교환 아님', '취소 안돼서 보냄', '취소(안 받음)', '반품 x 1', '반품x2', '교환XR', '교환(XR 1대)']) assert.deepEqual(ask(note), ['4100102', true], note);
});

test('alarms: 누른 뒤에 온 답으로 통신사가 바뀌거나 짐작한 것이 되면 새로 볼 것으로 나와요. 못 넣는 번호의 것은 안 나와요', () => {
  const GUESS = '거래처로는 몰라서 모델로 짐작했어요. 통신사가 맞나요?';
  const env = { ...ENV, last: { supplier_id: 2, carrier: 'SKT', method: null } };
  const list = L.newList();
  L.defaults(list, env);
  paste(list, `입고처\t모델명\t일련번호\n마루시험\tUIP17PR-256 실버\t${APPLE1}\n나래시험\tUIP17PR-256 오렌지\t${APPLE2}\n시험도매\tUIP17PR-256 실버\t${APPLE3}\n시험도매\tUIP17PR-256 실버\tGPTEST0003`, env);
  const seen = new Set(L.alarms(list, env).map(String));
  look(list, r => ({ model: { ...SILVER, usual_carrier: r.number === APPLE1 ? 'KT' : r.number === APPLE2 || r.number === 'GPTEST0003' ? 'SKT' : null }, how: 'name', ...(r.number === APPLE3 ? { verdict: 'blocked', message: '이미 있어요' } : {}) }));
  assert.deepEqual(L.alarms(list, env).filter(a => !seen.has(String(a))).map(([kind, id, text]) => [kind, list.rows.find(r => r.id === id).number, text]),
    [['warn', APPLE1, GUESS], ['carrier', APPLE1, 'KT'], ['warn', APPLE2, GUESS], ['out', APPLE3, '이미 있어요']]);
});

test('send: 된 것만 목록에서 빠지고, 안 된 것은 까닭과 함께 남아요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  paste(list, `거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1}`);
  paste(list, '거래처: 시험 도매\nSM-S942N 블랙 1234567 KT');
  look(list);
  const [a, b] = L.startSends(list, ENV, uuid);
  shoot(list, APPLE3);
  L.doneSend(list, a.batch_id);
  assert.deepEqual(nums(list), ['1234567', APPLE3]);
  L.refuseSend(list, b.batch_id, { status: 409, code: 'batch_blocked', message: 'm', units: [{ brand: 'samsung', number: '1234567', verdict: 'blocked', message: '창동 재고에 이미 있어요', where: null }] });
  assert.deepEqual(L.notesOf(list, list.rows[0], ENV)[0], { tone: 'bad', text: '창동 재고에 이미 있어요' });
  assert.equal(list.sends.length, 0);
  assert.deepEqual(L.batchesOf(list, ENV).map(x => x.rows.map(r => r.number)), [[APPLE3]]);
});

test('send: 답을 못 받으면 처음 보낸 그대로 다시 보내고, 뒤에 찍은 것은 다른 묶음이에요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  shoot(list, APPLE1);
  look(list);
  const [s] = L.startSends(list, ENV, uuid);
  const first = JSON.stringify(s.body);
  L.goSend(list, s.batch_id);
  L.doubtSend(list, s.batch_id);
  L.setHead(list, 'supplier', { id: 2 }, ENV);
  L.setHead(list, 'carrier', 'KT', ENV);
  shoot(list, `S${APPLE1}`);
  assert.equal(L.removeRow(list, list.rows[0].id), null, '답을 기다리는 줄을 뺄 수 있어요');
  shoot(list, APPLE2);
  assert.equal(JSON.stringify(list.sends[0].body), first);
  const more = L.startSends(list, ENV, uuid);
  assert.deepEqual(more.map(x => x.body.units.map(u => u.number)), [[APPLE2]]);
  assert.notEqual(more[0].batch_id, s.batch_id);
  assert.deepEqual(list.sends.map(x => x.batch_id), [s.batch_id, more[0].batch_id]);
});

test('send: 보낸 묶음의 운송장 · 비고는 그 묶음 것이라, 넣는 동안 찍은 것에 붙지 않아요. 안 들어가면 돌려놔요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  shoot(list, APPLE1);
  look(list);
  L.setTracking(list, '1112223334');
  list.head.note = '오전';
  let [s] = L.startSends(list, ENV, uuid);
  assert.deepEqual([s.body.tracking_no, s.body.note], ['1112223334', '오전']);
  shoot(list, APPLE2);
  assert.deepEqual([L.trackingShown(list), list.head.note], ['', '']);
  L.refuseSend(list, s.batch_id, { status: 400, code: 'bad_request' });
  assert.deepEqual([L.trackingShown(list), list.head.note], ['1112223334', '오전']);
  [s] = L.startSends(list, ENV, uuid);
  // 그사이 새로 적은 것이 있으면 덮지 않아요
  L.setTracking(list, '999');
  L.releaseSend(list, s.batch_id);
  assert.equal(L.trackingShown(list), '999');
  // 글에서 찾은 운송장은 돌아와도 제 번호의 것이에요
  const two = L.newList();
  L.defaults(two, ENV);
  L.setHead(two, 'supplier', { id: 1 }, ENV);
  paste(two, `아이폰 17 ${APPLE1} SKT\n운송장 1112223334`);
  paste(two, `아이폰 17 ${APPLE2} SKT\n운송장 5556667778`);
  look(two);
  [s] = L.startSends(two, ENV, uuid);
  assert.equal(s.body.tracking_no, '1112223334, 5556667778');
  L.releaseSend(two, s.batch_id);
  L.removeRow(two, row(two, APPLE1).id);
  assert.equal(L.trackingShown(two), '5556667778');
});

test('send: 답을 기다리는 동안 다음 택배로 위 줄이 바뀌어도, 안 들어가서 돌아온 번호는 보낼 때의 거래처 · 통신사 · 매장 그대로예요', () => {
  const back = {
    거절: (list, id) => L.refuseSend(list, id, { status: 409, code: 'batch_blocked', units: [{ brand: 'apple', number: APPLE1, verdict: 'blocked' }] }),
    돌려놓기: L.giveBack,
    안_보냄: L.releaseSend,
  };
  for (const [how, run] of Object.entries(back)) {
    const list = L.newList();
    L.defaults(list, ENV);
    paste(list, `거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1} SKT`);
    shoot(list, APPLE2);
    look(list);
    L.setTracking(list, '1112223334');
    const [s] = L.startSends(list, ENV, uuid);
    assert.deepEqual([s.body.supplier_id, s.body.place_id, s.body.units.map(u => u.carrier)], [1, 1, ['SKT', 'SKT']]);
    paste(list, `거래처: 시험 도매\n매장: 가상2호점\nUIP17PR-256 실버 ${APPLE3} KT`);
    L.setHead(list, 'carrier', 'KT', ENV);
    list.head.note = '두 번째 상자';
    run(list, s.batch_id);
    const [old, next] = L.batchesOf(list, ENV);
    assert.deepEqual([old.supplierName, old.placeName, old.tracking, old.rows.map(r => L.carrierOfRow(list, r, ENV))], ['가상거래처', '가상1호점', '1112223334', old.rows.map(() => 'SKT')], how);
    assert.deepEqual([next.supplierName, next.placeName, next.tracking, next.rows.map(r => r.number)], ['시험 도매', '가상2호점', '', [APPLE3]], how);
    assert.equal(list.head.note, '두 번째 상자', how);
  }
});

test('send: 저절로 채워 보낸 통신사는 안 들어가고 돌아오면 다시 저절로예요. 거래처를 고치면 따라가고, 고른 통신사 · 글에 적힌 통신사는 그대로예요', () => {
  const env = { ...ENV, suppliers: [
    { supplier_id: 1, name: '가온시험', default_carrier: 'LG U+', default_auto: true, usual_carrier: 'LG U+' },
    { supplier_id: 2, name: '나래시험', default_carrier: 'SKT', default_auto: true, usual_carrier: 'SKT' },
  ] };
  const back = {
    거절: (list, id) => L.refuseSend(list, id, { status: 409, code: 'batch_blocked', units: [{ brand: 'apple', number: APPLE1, verdict: 'blocked' }] }),
    돌려놓기: L.giveBack,
    안_보냄: L.releaseSend,
  };
  for (const [how, run] of Object.entries(back)) {
    const list = L.newList();
    L.defaults(list, env);
    L.addRead(list, L.readLong(`거래처: 가온시험\nUIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}\nUIP17PR-256 실버 ${APPLE3} 자급제`, OPT), 'paste', env);
    look(list);
    const carriers = () => list.rows.map(r => L.carrierOfRow(list, r, env));
    const [s] = L.startSends(list, env, uuid);
    assert.deepEqual(s.body.units.map(u => u.carrier), ['LG U+', 'LG U+', '자급제']);
    assert.deepEqual(list.rows.map(r => r.carrier), ['LG U+', 'LG U+', '자급제'], '보내는 동안에는 줄에 적혀 있어요');
    run(list, s.batch_id);
    assert.deepEqual(carriers(), ['LG U+', 'LG U+', '자급제'], how);
    assert.deepEqual([L.setHead(list, 'supplier', { id: 2 }, env).carriers, carriers()], [['SKT'], ['SKT', 'SKT', '자급제']], how);
  }
  // 짐작해서 보낸 것도 다시 보낼 때 짐작이에요
  const list = L.newList();
  L.addRead(list, L.readLong(`거래처: 마루시험\nUIP17PR-256 실버 ${APPLE1}`, OPT), 'paste', env);
  look(list, () => ({ model: { ...SILVER, usual_carrier: 'KT' }, how: 'name' }));
  const send = () => L.startSends(list, env, uuid).map(s => { L.releaseSend(list, s.batch_id); return s.body.units.map(u => [u.carrier, u.carrier_guess]); });
  assert.deepEqual([send(), send()], [[[['KT', true]]], [[['KT', true]]]]);
  // 위에서 고른 통신사로 보낸 것은 고른 것이에요
  L.setHead(list, 'carrier', 'SKT', env);
  assert.deepEqual([send(), send()], [[[['SKT', undefined]]], [[['SKT', undefined]]]]);
});

test('send: 답을 기다리는 동안 비우거나 같은 글의 모델을 다시 골라도, 안 들어가서 돌아온 번호는 보낼 때 고른 모델이에요', () => {
  const G = 'text:아이폰99골드';
  const start = () => {
    const list = L.newList();
    L.defaults(list, ENV);
    L.setHead(list, 'supplier', { id: 1 }, ENV);
    paste(list, `아이폰 99 골드 ${APPLE1} SKT\n아이폰 99 골드 ${APPLE2} SKT`);
    L.setPin(list, { model: ORANGE });
    look(list);
    L.pickGroup(list, G, { model: SILVER });
    L.pickRow(list, row(list, APPLE2).id, { model: ORANGE }, 'row');
    const [s] = L.startSends(list, ENV, uuid);
    assert.deepEqual(s.body.units.map(u => [u.model_id, u.picked]), [[7, true], [8, false]]);
    return [list, s];
  };
  const models = list => list.rows.map(r => { const m = L.modelOf(list, r); return m && [m.model.model_id, m.from]; });
  // 그대로면 같은 글로 고른 것 그대로예요(다음부터도 기억해요)
  let [list, s] = start();
  L.releaseSend(list, s.batch_id);
  assert.deepEqual(models(list), [[7, 'group'], [8, 'row']]);
  [list, s] = start();
  L.clearAll(list, ENV);
  L.giveBack(list, s.batch_id);
  assert.deepEqual(models(list), [[7, 'row'], [8, 'row']], '비웠더니 모델이 바뀌었어요');
  [list, s] = start();
  paste(list, `아이폰 99 골드 ${APPLE3} SKT`);
  look(list);
  L.pickGroup(list, G, { model: ORANGE }, false);
  assert.deepEqual(models(list).slice(0, 2), [[7, 'group'], [8, 'row']], '보낸 줄이 새로 고른 모델로 보여요');
  L.refuseSend(list, s.batch_id, { status: 400, code: 'bad_request' });
  assert.deepEqual(models(list), [[7, 'row'], [8, 'row'], [8, 'group']]);
  // 서버가 찾은 모델로 보낸 번호도 같아요
  list = L.newList();
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  paste(list, `아이폰 99 골드 ${APPLE1} SKT`);
  look(list, () => ({ model: SILVER, how: 'text' }));
  [s] = L.startSends(list, ENV, uuid);
  paste(list, `아이폰 99 골드 ${APPLE3} SKT`);
  look(list, () => ({ model: SILVER, how: 'text' }));
  L.pickRow(list, row(list, APPLE3).id, { model: ORANGE }, 'group');
  L.refuseSend(list, s.batch_id, { status: 400, code: 'bad_request' });
  assert.deepEqual(models(list), [[7, 'row'], [8, 'group']]);
});

test('send: 고정한 모델이나 글로 찾은 모델로 보낸 번호는, 기다리는 동안 상품 바코드로 알아낸 모델이 있으면 그것이에요', () => {
  const sent = (first, seen) => {
    const list = L.newList();
    L.defaults(list, ENV);
    L.setHead(list, 'supplier', { id: 1 }, ENV);
    L.setHead(list, 'carrier', 'SKT', ENV);
    first(list);
    shoot(list, APPLE1);
    shoot(list, EAN);
    const ask = L.takeAsk(list);
    const [s] = L.startSends(list, ENV, uuid);
    assert.equal(s.body.units[0].model_id, 7);
    L.putSeen(list, ask, { rows: [{ brand: 'apple', number: APPLE1, verdict: 'new', group: `gtin:${EAN}`, ...seen }] });
    assert.equal(L.modelOf(list, list.rows[0]).model.model_id, 7);
    return [list, s.batch_id];
  };
  const after = ([list, id]) => {
    L.refuseSend(list, id, { status: 400, code: 'bad_request' });
    const m = L.modelOf(list, list.rows[0]);
    return [m.model.model_id, m.from];
  };
  const pin = list => L.setPin(list, { model: SILVER });
  const named = list => { paste(list, `UIP17PR-256 실버 ${APPLE1}`); look(list, () => ({ model: SILVER, how: 'name' })); };
  assert.deepEqual(after(sent(pin, { model: ORANGE, how: 'gtin' })), [8, 'auto']);
  assert.deepEqual(after(sent(named, { model: ORANGE, how: 'gtin' })), [8, 'auto']);
  // 서버도 모르는 상품 바코드라 사람이 골라 줬어요
  const [list, id] = sent(pin, { model: null });
  L.pickGroup(list, `gtin:${EAN}`, { model: ORANGE });
  assert.deepEqual(after([list, id]), [8, 'group']);
});

test('pickRow: 이번만 n대 · 다음부터도는 제 모델을 따로 고른 번호까지, 센 대수가 모두 바뀌어요', () => {
  for (const scope of ['group', 'always']) {
    const list = L.newList();
    paste(list, `UIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}\nUIP17PR-256 실버 ${APPLE3}\nUIP17PR-256 오렌지 GPTEST0003`);
    look(list, () => ({ model: SILVER, how: 'text' }));
    for (const x of [APPLE2, 'GPTEST0003']) L.pickRow(list, row(list, x).id, { model: S26 }, 'row');
    assert.equal(L.sameGroup(list, list.rows[0].id), 3);
    L.pickRow(list, list.rows[0].id, { model: ORANGE }, scope);
    // 다른 글의 번호에 따로 고른 것은 그대로예요
    assert.deepEqual(list.rows.map(r => L.modelOf(list, r).model.model_id), [8, 8, 8, 9], scope);
  }
});

test('tracking: 재고에 있어 빼는 번호의 운송장은 위 줄에 안 보여요(넣는 묶음에 안 들어가요)', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  paste(list, `아이폰 17 ${APPLE1} SKT\n운송장 1112223334`);
  paste(list, `아이폰 17 ${APPLE2} SKT`);
  assert.equal(L.trackingShown(list), '1112223334');
  look(list, r => (r.number === APPLE1 ? { verdict: 'blocked', message: 'm' } : {}));
  assert.equal(L.trackingShown(list), '');
  assert.equal(L.startSends(list, ENV, uuid)[0].body.tracking_no, null);
});

test('done: 답을 기다리는 사이 다음 것으로 고르거나 적은 것은 그대로 두고, 이번 것만 비워요', () => {
  const send = env => {
    const list = L.newList();
    L.defaults(list, env);
    L.setHead(list, 'supplier', { name: '처음도매' }, env);
    L.setHead(list, 'carrier', 'SKT', env);
    L.setTracking(list, '1112223334');
    list.head.note = '이번 것';
    L.addTip(list, '이번 알림');
    shoot(list, EAN, env);
    shoot(list, APPLE1, env);
    look(list);
    const [s] = L.startSends(list, env, uuid);
    L.goSend(list, s.batch_id);
    return [list, s];
  };
  // 아무것도 안 바꿨으면 모두 비워요
  let [list, s] = send(ENV);
  L.doneSend(list, s.batch_id);
  assert.deepEqual(list.head, { ...L.newList().head, method: 'parcel' });
  assert.deepEqual([list.tips, shoot(list, APPLE2).id && row(list, APPLE2).gtin], [[], null]);
  // 다음 것: 고른 값, 적은 글, 먼저 찍은 상품 바코드(앞의 것과 같아도), 사진 알림
  [list, s] = send(ENV);
  L.setHead(list, 'supplier', { name: '새가게' }, ENV);
  const at = list.seq;
  L.setHead(list, 'carrier', 'KT', ENV);
  L.setHead(list, 'place', 2, ENV);
  L.setTracking(list, '5556667778');
  list.head.note = '다음 것';
  L.addTip(list, '다음 알림');
  shoot(list, EAN);
  L.doneSend(list, s.batch_id);
  L.defaults(list, { ...ENV, last: { supplier_id: 1, carrier: 'SKT', method: 'parcel' } });
  assert.deepEqual(list.head, { supplier: { name: '새가게' }, supplierSure: true, supplierHand: true, carrier: 'KT', carrierAt: at, method: 'parcel', place: 2, placeSure: true, reason: '', tracking: '5556667778', trackingHand: true, note: '다음 것' });
  assert.deepEqual(list.tips.map(t => t.text), ['다음 알림']);
  shoot(list, APPLE2);
  assert.equal(row(list, APPLE2).gtin, EAN);
  // 재고에 있던 번호를 치울 때도 같아요. 새로 고친 뒤에도요
  [list, s] = send(ENV);
  shoot(list, APPLE2);
  look(list, () => ({ verdict: 'blocked', message: 'm' }));
  L.setHead(list, 'carrier', 'KT', ENV);
  list = L.unpack(L.pack(list, 'office:김가상'), 'office:김가상');
  L.doneSend(list, s.batch_id);
  assert.deepEqual(L.sweep(list).map(x => x.number), [APPLE2]);
  assert.deepEqual([list.head.carrier, list.head.supplier, list.tips], ['KT', null, []]);
  // 다음 묶음까지 들어가면 그것도 비워요. [비우기]는 늘 모두 비워요
  shoot(list, APPLE3);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  look(list);
  [s] = L.startSends(list, { ...ENV, default_place_id: 1 }, uuid);
  L.doneSend(list, s.batch_id);
  assert.equal(list.head.carrier, '');
  [list, s] = send(ENV);
  L.setHead(list, 'carrier', 'KT', ENV);
  L.clearAll(list, ENV);
  assert.equal(list.head.carrier, '');
});

test('done: 답을 기다리는 사이 [비우기]를 누르고 새로 고른 것도, 앞 묶음이 들어가도 그대로예요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  L.setHead(list, 'place', 2, ENV);
  shoot(list, APPLE1);
  look(list);
  const [s] = L.startSends(list, ENV, uuid);
  L.setHead(list, 'carrier', 'KT', ENV);
  const gone = L.clearAll(list, ENV);
  assert.deepEqual([list.head.place, list.head.carrier], [1, '']);
  // 앞 묶음과 같은 매장을 다시 골랐어요
  L.setHead(list, 'place', 2, ENV);
  shoot(list, EAN);
  L.addTip(list, '다음 알림');
  L.doneSend(list, s.batch_id);
  L.defaults(list, ENV);
  assert.deepEqual([list.head.place, list.head.placeSure, list.tips.length], [2, true, 1]);
  shoot(list, APPLE2);
  assert.equal(row(list, APPLE2).gtin, EAN);
  // 되돌리면 비우기 전 그대로예요
  L.undo(list, gone);
  assert.deepEqual([list.head.place, list.head.carrier], [2, 'KT']);
});

test('refuse: 안 들어가면 상품 바코드 차례도 돌아와서, 이어 찍는 번호에 그대로 붙어요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  shoot(list, EAN);
  shoot(list, APPLE1);
  look(list);
  const no = { status: 409, code: 'not_working', message: 'm' };
  let [s] = L.startSends(list, ENV, uuid);
  L.refuseSend(list, s.batch_id, no);
  shoot(list, APPLE2);
  assert.equal(row(list, APPLE2).gtin, EAN);
  // 기다리는 사이 다른 것을 찍었으면 그것이 먼저예요
  look(list);
  [s] = L.startSends(list, ENV, uuid);
  shoot(list, EAN2);
  L.refuseSend(list, s.batch_id, no);
  shoot(list, APPLE3);
  assert.equal(row(list, APPLE3).gtin, EAN2);
});

test('sweep: 안 들어가서 돌아온 비고와 상품 바코드 차례도, 남은 번호를 치우면 같이 비워요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  L.setHead(list, 'note', '급한 것', ENV);
  shoot(list, EAN);
  shoot(list, APPLE1);
  look(list);
  const [s] = L.startSends(list, ENV, uuid);
  L.refuseSend(list, s.batch_id, { status: 409, code: 'batch_blocked', units: [{ brand: 'apple', number: APPLE1, verdict: 'blocked' }] });
  assert.equal(list.head.note, '급한 것');
  assert.deepEqual(L.sweep(list).map(x => x.number), [APPLE1]);
  shoot(list, APPLE2);
  assert.equal(list.head.note, '', '앞 묶음의 비고가 다음 묶음에 붙어요');
  assert.ok(!row(list, APPLE2).gtin, '앞 묶음의 상품 바코드가 다음 번호에 붙어요');
});

test('undo: 답을 기다리는 사이 비웠다가 되돌려도, 앞 묶음이 들어가면 앞 묶음의 통신사 · 매장은 비워요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  L.setHead(list, 'carrier', 'KT', ENV);
  L.setHead(list, 'place', 2, ENV);
  shoot(list, APPLE1);
  look(list);
  const [s] = L.startSends(list, ENV, uuid);
  L.undo(list, L.clearAll(list, ENV));
  L.doneSend(list, s.batch_id);
  L.defaults(list, ENV);
  assert.deepEqual([list.head.carrier, list.head.place], ['', 1]);
});

test('back: 답을 못 받은 묶음을 목록으로 돌려놓으면 줄이 풀리고 다시 물어요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  shoot(list, APPLE1);
  look(list);
  const [s] = L.startSends(list, ENV, uuid);
  L.goSend(list, s.batch_id);
  L.doubtSend(list, s.batch_id);
  L.giveBack(list, s.batch_id);
  assert.deepEqual([list.sends, list.rows[0].send, list.rows[0].look], [[], null, 'wait']);
  assert.deepEqual(L.takeAsk(list).ids, [list.rows[0].id]);
});

test('sweep: 다 넣고 재고에 있던 번호만 남으면 치우고, 번호 규칙에 안 맞는 것은 남겨요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  for (const x of [APPLE1, APPLE2, '1234567']) shoot(list, x);
  look(list, r => ({ [APPLE1]: { verdict: 'blocked', message: 'm' }, 1234567: { verdict: 'invalid', message: 'm' } })[r.number] || {});
  assert.deepEqual(L.sweep(list), [], '넣을 것이 남았는데 치웠어요');
  L.removeRow(list, row(list, APPLE2).id);
  assert.deepEqual(L.sweep(list).map(x => x.number), [APPLE1]);
  assert.deepEqual(nums(list), ['1234567']);
});

test('unsure: 들어갔을 수 있는 실패와 확실히 안 들어간 실패를 갈라요', () => {
  const e = (status, code) => ({ status, code });
  for (const x of [e(0, 'network'), e(200, 'network'), e(500, 'internal'), e(502, 'http'), e(504, 'http'), e(503, 'busy')]) assert.equal(L.unsureError(x, 0), true, JSON.stringify(x));
  for (const x of [e(400, 'bad_request'), e(409, 'batch_blocked'), e(409, 'not_working'), e(503, 'attendance_down'), e(503, 'moving'), e(503, 'not_active'), e(503, 'clock_wrong'), e(401, 'unauthorized'), e(403, 'forbidden'), e(429, 'x')]) assert.equal(L.unsureError(x, 0), false, JSON.stringify(x));
  // 앞에서 답을 못 받은 것을 다시 보낼 때: 넣은 적이 있는지 모르는 답이면 계속 모르는 채예요
  for (const x of [e(503, 'moving'), e(503, 'attendance_down'), e(401, 'unauthorized'), e(403, 'forbidden'), e(429, 'x'), e(0, 'network')]) assert.equal(L.unsureError(x, 1), true, JSON.stringify(x));
  for (const x of [e(409, 'batch_blocked'), e(400, 'bad_request'), e(409, 'not_working')]) assert.equal(L.unsureError(x, 1), false, JSON.stringify(x));
});

// ───────── 이미 확인 대기에 있는 폰에 넣기(3-11) ─────────

/** 확인 대기에 있는 그 폰의 답(그 폰의 칸들은 개통실 · 관리자에게만 와요). left: 비어 있는 것. */
const waits = (unit_id, left, more = {}) => ({
  verdict: 'blocked', message: '가상1호점 확인 대기에 이미 있어요(12/5 입고)',
  where: { state: 'pending', place_name: '가상1호점', in_date: '2026-12-05', unit_id, batch_id: 'b1', supplier_id: 1, left, warn: null, ...more },
});
const ALL = ['model', 'carrier', 'cost'];
const NAMED = { model: SILVER, how: 'name' };
const stock = (...lines) => ['일련번호\t모델명\t통신사\t입고가', ...lines].join('\n');
/** 넣을 것들을 [번호, 넣을 칸들]로. */
const puts = (list, env = ENV) => L.fillsOf(list, env).puts.map(([r, put]) => [r.number, put]);
const bodies = (list, env = ENV) => L.startFill(list, env).map(x => x.body.rows);

test('there: 이미 확인 대기에 있는 폰이면 글에 적힌 것 가운데 그 폰이 비워 둔 것만 넣어요. 새 번호는 지금처럼 [입고 완료]로 가요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  paste(list, stock(`${APPLE1}\tUIP17PR-256 실버\tKT\t950,000`, `${APPLE2}\tUIP17PR-256 실버\tKT\t950,000`, `${APPLE3}\tUIP17PR-256 실버\tKT\t950,000`, 'GPTEST0003\tUIP17PR-256 실버\tKT\t950,000'));
  assert.deepEqual(puts(list), [], '답이 오기 전이에요');
  look(list, r => ({ ...NAMED, ...({ [APPLE1]: waits(11, ALL), [APPLE2]: waits(12, ['cost'], { batch_id: 'b2', place_name: '가상2호점' }), [APPLE3]: waits(13, []) })[r.number] }));
  const f = L.fillsOf(list, ENV);
  assert.deepEqual([f.asks, f.model, f.carrier, f.cost, f.places, f.batches], [0, 1, 1, 2, ['가상1호점', '가상2호점'], ['b1', 'b2']]);
  assert.deepEqual(puts(list), [[APPLE1, { model: SILVER, carrier: 'KT', cost: 950000 }], [APPLE2, { cost: 950000 }]]);
  assert.deepEqual(bodies(list), [[
    { unit_id: 11, number: APPLE1, model_id: 7, name: 'UIP17PR-256 실버', carrier: 'KT', cost: 950000 },
    { unit_id: 12, number: APPLE2, cost: 950000 },
  ]], '있는 값은 보내지 않아요');
  // [입고 완료]는 막힌 줄을 빼고 넣는 지금 그대로예요
  assert.deepEqual([L.tally(list).send, L.tally(list).outText], [1, '3대는 빼고 넣어요 · 이미 확인 대기에 있어요']);
  assert.deepEqual(L.startSends(list, ENV, uuid).map(x => x.body.units.map(u => u.number)), [['GPTEST0003']]);
});

test('there: 직원의 답처럼 그 폰의 칸들이 없으면 아무것도 달라지지 않아요', () => {
  const list = L.newList();
  paste(list, stock(`${APPLE1}\t퀀텀9 실버\tKT\t950,000`), STAFF);
  const { where: { state, place_name, in_date }, ...answer } = waits(1, []);
  look(list, () => ({ ...answer, where: { state, place_name, in_date } }), STAFF);
  assert.deepEqual([puts(list, STAFF), L.openGroups(list, STAFF), L.thereOf(list.rows[0])], [[], [], null]);
  assert.deepEqual(L.notesOf(list, list.rows[0], STAFF), [{ tone: 'bad', text: '가상1호점 확인 대기에 이미 있어요(12/5 입고)' }]);
  assert.deepEqual(L.sweep(list, STAFF).map(x => x.number), [APPLE1]);
});

test('there: 상자에 적을 말은 넣을 칸마다 대수를 말하고, 모델을 모르는 폰이 있으면 골라 달라고 해요', () => {
  const say = (n, asks, model, carrier, cost, places = ['다산'], more = {}) => L.fillText({ puts: Array(n).fill(0), asks, model, carrier, cost, places, head: null, blank: {}, ...more });
  assert.deepEqual(say(4, 0, 4, 4, 4), { text: '이미 확인 대기에 있는 폰 4대예요(다산). 글에 적힌 모델 이름 4 · 통신사 4 · 입고가 4를 그 폰에 넣을까요?', blank: '', more: '' });
  assert.deepEqual(say(3, 1, 3, 0, 3, ['다산', '창동']), { text: '이미 확인 대기에 있는 폰 4대예요(다산 · 창동). 글에 적힌 모델 이름 3 · 입고가 3을 그 폰에 넣을까요?', blank: '', more: '1대는 모델을 골라 주시면 그 폰도 넣어요' });
  assert.deepEqual(say(0, 2, 0, 0, 0, []), { text: '이미 확인 대기에 있는 폰 2대예요.', blank: '', more: '모델을 골라 주시면 그 폰도 넣어요' });
  // 위에서 고른 통신사는 글에 적힌 것이 아니라서 따로, 무엇을 골랐는지까지 말해요
  const top = (model, carrier, cost, n, name = 'KT') => /\. (.+)$/.exec(say(9, 0, model, carrier, cost, [], { head: { carrier: name, n } }).text)[1];
  assert.equal(top(2, 2, 2, 2), '글에 적힌 모델 이름 2 · 입고가 2와 위에서 고른 통신사 KT(2대)를 그 폰에 넣을까요?');
  assert.equal(top(3, 3, 3, 1, 'LG U+'), '글에 적힌 모델 이름 3 · 통신사 2 · 입고가 3과 위에서 고른 통신사 LG U+(1대)를 그 폰에 넣을까요?');
  assert.equal(top(0, 4, 0, 4), '위에서 고른 통신사 KT(4대)를 그 폰에 넣을까요?');
  // 글에 없거나 확실하지 않아서 빈 채로 남을 칸은 누르기 전에 말해요
  const lost = blank => say(4, 0, 4, 0, 0, [], { blank }).blank;
  assert.equal(lost({ cost: 4 }), '입고가 4는 글에 없거나 확실하지 않아서 못 넣어요. 묶음에서 적어 주세요');
  assert.equal(lost({ carrier: 4, cost: 3 }), '통신사 4 · 입고가 3은 글에 없거나 확실하지 않아서 못 넣어요. 통신사는 위에서 고르면 같이 넣어요');
  assert.equal(lost({ model: 1 }), '모델 이름 1은 글에 없거나 확실하지 않아서 못 넣어요. 묶음에서 적어 주세요');
  assert.equal(L.blankText({ carrier: 2, cost: 2 }, true), '통신사 2 · 입고가 2는 글에 없거나 확실하지 않아서 비어 있어요. 묶음에서 적어 주세요');
  const end = n => /(\d+)([을를]) 그 폰에/.exec(say(n, 0, n, 0, 0).text).slice(1).join('');
  assert.deepEqual([1, 2, 3, 5, 6, 7, 8, 9, 10, 12, 100, 1000].map(end), ['1을', '2를', '3을', '5를', '6을', '7을', '8을', '9를', '10을', '12를', '100을', '1000을']);
});

test('there: 짐작한 통신사와 고정한 모델은 안 넣어요. 글에 적혔거나 사람이 고른 것만 넣어요', () => {
  const env = { ...ENV, last: { supplier_id: 1, carrier: 'LG U+', method: null } };
  const list = L.newList();
  L.defaults(list, env);
  L.setPin(list, { model: SILVER });
  L.addUnits(list, [{ brand: 'apple', number: APPLE1, cost: 950000 }, { brand: 'apple', number: APPLE2, heard: ['KT'] }, { brand: 'apple', number: APPLE3 }], 'paste', env);
  look(list, r => ({ [APPLE1]: waits(11, ALL), [APPLE2]: waits(12, ALL) })[r.number] || {}, env);
  const shown = () => list.rows.map(r => L.carrierOfRow(list, r, env));
  assert.deepEqual(shown(), ['', '', 'SKT'], '넣지 않을 짐작을 칸에 보여 주면 들어가는 줄 알아요');
  assert.deepEqual(puts(list, env), [[APPLE1, { cost: 950000 }]]);
  assert.equal(L.modelOf(list, list.rows[0]), null);
  assert.deepEqual(L.modelOf(list, list.rows[2]).from, 'pin');
  assert.match(L.notesOf(list, list.rows[1], env).map(x => x.text).join(), /글에 KT가 적혀 있어요\. 통신사를 골라 주세요/);
  // 위 칸에도 안 정한 것으로 보여서, 보이던 것과 같은 통신사도 고를 수 있어요
  assert.deepEqual(L.shown({ ...list, rows: list.rows.slice(0, 2) }, 'carrier', env), { mixed: false, value: '' });
  assert.deepEqual(L.setHead(list, 'carrier', 'KT', env).had.map(([id]) => id), [list.rows[2].id], '비어 있던 폰을 바꿨다고 말해요');
  assert.deepEqual(puts(list, env), [[APPLE1, { carrier: 'KT', cost: 950000 }], [APPLE2, { carrier: 'KT' }]]);
  // 한 줄만 고르거나 모름으로 둘 수도 있어요
  L.setRow(list, list.rows[0].id, 'carrier', 'SKT');
  L.setRow(list, list.rows[1].id, 'carrier', 'unknown');
  assert.deepEqual(puts(list, env), [[APPLE1, { carrier: 'SKT', cost: 950000 }]]);
  // 글의 통신사 말이 하나뿐이고 채울 것과 같으면 적힌 것이에요
  const same = L.newList();
  L.addUnits(same, [{ brand: 'apple', number: APPLE1, heard: ['SKT'] }], 'paste', ENV);
  look(same, () => waits(11, ALL));
  assert.deepEqual(puts(same), [[APPLE1, { carrier: 'SKT' }]]);
});

test('there: 확인 대기의 빈 통신사를 채우려고 위에서 고르면 빈 폰만 채우고, 글에 적힌 통신사는 안 덮어요', () => {
  const pick = (there, ...carriers) => {
    const list = L.newList();
    L.defaults(list, ENV);
    const all = [APPLE1, APPLE2, APPLE3];
    L.addUnits(list, all.map((number, i) => ({ brand: 'apple', number, name: 'UIP17PR-256 실버', carrier: carriers[i] || null })), 'paste', ENV);
    look(list, r => ({ ...NAMED, ...(there.includes(r.number) ? waits(all.indexOf(r.number) + 1, ALL) : {}) }));
    const { filled, had } = L.setHead(list, 'carrier', 'SKT', ENV);
    return { list, filled, had, now: list.rows.map(r => L.carrierOfRow(list, r, ENV)) };
  };
  const all = pick([APPLE1, APPLE2, APPLE3], 'KT', '', 'KT');
  assert.deepEqual([all.now, all.filled, all.had.map(([, was]) => was)], [['KT', 'SKT', 'KT'], 1, ['KT', 'KT']]);
  assert.deepEqual(puts(all.list).map(([, put]) => put.carrier), ['KT', 'SKT', 'KT']);
  // [모두 바꾸기]는 지금처럼 한 번 더 고르는 것이에요
  L.setHead(all.list, 'carrier', 'SKT', ENV);
  assert.deepEqual(puts(all.list).map(([, put]) => put.carrier), ['SKT', 'SKT', 'SKT']);
  const mixed = pick([APPLE3], 'KT', 'LG U+', '');
  assert.deepEqual([mixed.now, mixed.filled], [['KT', 'LG U+', 'SKT'], 1], '새 폰과 섞였어요');
  // 새 폰에 보이던 지난번 통신사는 사람이 보고 넣은 것이라, 확인 대기의 폰이 비었다고 짐작이 되지 않아요
  const env = { ...ENV, last: { supplier_id: 2, carrier: 'LG U+', method: null } };
  const last = L.newList();
  L.defaults(last, env);
  L.addUnits(last, [APPLE1, APPLE2].map(number => ({ brand: 'apple', number })), 'paste', env);
  look(last, r => (r.number === APPLE2 ? waits(2, ALL, { supplier_id: 2 }) : {}), env);
  assert.equal(L.setHead(last, 'carrier', 'KT', env).filled, 1);
  assert.deepEqual(last.rows.map(r => L.carrierOfRow(last, r, env)), ['LG U+', 'KT']);
});

test('there: 위에서 고른 통신사는 고를 때 있던 확인 대기의 폰에만 넣고, 뒤에 붙인 폰은 다시 물어요. 새 번호는 지금처럼 따라요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  const three = r => ({ ...NAMED, ...({ [APPLE1]: waits(11, ALL), [APPLE2]: waits(12, ALL) })[r.number] });
  const now = (at = list) => at.rows.map(r => L.carrierOfRow(at, r, ENV));
  paste(list, `UIP17PR-256 실버 ${APPLE1}`);
  look(list, three);
  L.setHead(list, 'carrier', 'KT', ENV);
  assert.deepEqual([L.fillsOf(list, ENV).head, L.fillsOf(list, ENV).carrier], [{ carrier: 'KT', n: 1 }, 1]);
  paste(list, `UIP17PR-256 실버 ${APPLE2}\nUIP17PR-256 실버 ${APPLE3}`);
  look(list, three);
  assert.deepEqual(now(), ['KT', '', 'KT'], '앞의 글을 보고 고른 것이 뒤에 붙인 확인 대기의 폰에 들어가요');
  assert.deepEqual([L.fillsOf(list, ENV).head, L.fillsOf(list, ENV).blank], [{ carrier: 'KT', n: 1 }, { model: 0, carrier: 1, cost: 2 }]);
  assert.deepEqual(L.shown(list, 'carrier', ENV), { mixed: true, value: null });
  // 새로 고쳐도, 고쳐 고르다가 돌아가도, 되돌려도 그대로예요
  assert.deepEqual(now(L.unpack(L.pack(list, 'office:7'), 'office:7')), ['KT', '', 'KT']);
  const was = L.headNow(list, 'carrier');
  const { token } = L.track(list, () => L.setHead(list, 'carrier', 'KT', ENV));
  assert.deepEqual(now(), ['KT', 'KT', 'KT'], '다시 고르면 그 폰도 따라요');
  L.undo(list, token);
  assert.deepEqual(now(), ['KT', '', 'KT']);
  L.setHead(list, 'carrier', 'SKT', ENV);
  L.headBack(list, 'carrier', was);
  assert.deepEqual(now(), ['KT', '', 'KT']);
  const late = L.newList();
  paste(late, `UIP17PR-256 실버 ${APPLE1}`);
  look(late, three);
  const { token: first } = L.track(late, () => L.setHead(late, 'carrier', 'KT', ENV));
  L.setHead(late, 'carrier', 'SKT', ENV);
  L.undo(late, first);
  assert.deepEqual(now(late), ['SKT'], '뒤에 다시 고른 것이 풀렸어요');
  // 안 따르는 폰의 통신사가 글에 적혀 오면 물을 것 없이 채우고, 따르는 폰은 다르다고 물어요
  const r = paste(list, `UIP17PR-256 실버 ${APPLE1} SKT\nUIP17PR-256 실버 ${APPLE2} SKT`);
  assert.deepEqual([now(), r.differ.length], [['KT', 'SKT', 'KT'], 1]);
  assert.deepEqual([L.fillsOf(list, ENV).head, L.fillsOf(list, ENV).carrier], [{ carrier: 'KT', n: 1 }, 2]);
});

test('there: 통신사가 벌써 있는 확인 대기의 폰은 위에서 골라도 그대로예요. 글과 다르다는 말도 안 없어져요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  paste(list, stock(`${APPLE1}\tUIP17PR-256 실버\tKT\t950,000`, `${APPLE2}\tUIP17PR-256 실버\tKT\t950,000`));
  look(list, r => ({ ...NAMED, ...waits(1, r.number === APPLE1 ? ['model', 'cost'] : ALL, r.number === APPLE1 ? { carrier: '자급제폰' } : {}) }));
  const said = () => L.notesOf(list, list.rows[0], ENV).map(t => t.text).join(' / ');
  assert.match(said(), /그 폰의 통신사는 자급제폰이에요\. 글과 다르니/);
  assert.deepEqual(L.setHead(list, 'carrier', 'SKT', ENV).had, [[list.rows[1].id, 'KT']], '안 바뀌는 폰까지 바꿨다고 말해요');
  assert.deepEqual([list.rows[0].carrier, puts(list).map(([, put]) => put.carrier)], ['KT', [undefined, 'SKT']]);
  assert.match(said(), /그 폰의 통신사는 자급제폰이에요\. 글과 다르니/);
});

test('there: 모르는 모델은 막힌 줄이어도 [골라 주세요]에서 고르고, 고르면 넣어요. 모델이 있는 폰의 글은 안 물어요', () => {
  const list = L.newList();
  paste(list, stock(`${APPLE1}\t퀀텀9 실버\tKT\t950,000`, `${APPLE2}\t퀀텀9 실버\tKT\t950,000`, `${APPLE3}\t퀀텀9 실버\tKT\t950,000`, `GPTEST0003\t퀀텀9 실버\tKT\t950,000`));
  const three = r => ({ [APPLE1]: waits(11, ALL), [APPLE2]: waits(12, ALL), [APPLE3]: waits(13, ['cost']) })[r.number] || {};
  look(list, three);
  const [g, ...rest] = L.openGroups(list, ENV);
  assert.deepEqual([rest.length, g.label, g.id, g.count], [0, '퀀텀9 실버', row(list, APPLE1).id, 3], '확인 대기의 두 대와 새 폰 한 대예요');
  // 모델을 모르는 폰은 기다려요: 먼저 넣으면 글이 목록에서 없어져서 이름을 또 붙여야 해요
  const f = L.fillsOf(list, ENV);
  assert.deepEqual([f.asks, f.batches, puts(list)], [2, ['b1'], [[APPLE3, { cost: 950000 }]]]);
  assert.match(texts(list, APPLE1), /모델을 고르면 넣어요/);
  L.pickGroup(list, g.key, { model: SILVER });
  assert.deepEqual(puts(list).map(([x, put]) => [x, put.model?.model_id]), [[APPLE1, 7], [APPLE2, 7], [APPLE3, undefined]]);
  assert.equal(L.sameGroup(list, row(list, APPLE1).id), 3);
  // 한 줄만 다른 모델로 고르거나 새로 만들 수도 있어요. 다시 물어도 고른 것은 그대로예요
  const made = { model_name: '퀀텀9', colour: '실버', pet_name: null, capacity: null, kind: 'phone' };
  L.pickRow(list, row(list, APPLE2).id, { new_model: made }, 'row');
  L.lookAll(list);
  assert.deepEqual(puts(list), [], '다시 보는 중이에요');
  look(list, three);
  const [first, second] = bodies(list)[0];
  assert.deepEqual([first.unit_id, first.number, first.model_id, first.name, first.carrier, first.cost], [11, APPLE1, 7, '퀀텀9 실버', 'KT', 950000]);
  assert.deepEqual(second, { unit_id: 12, number: APPLE2, new_model: made, name: '퀀텀9 실버', by_hand: true, carrier: 'KT', cost: 950000 });
});

test('there: 확인 대기의 폰에 고른 모델도 새 폰에서 고른 것과 똑같이 기억하게 보내요. 이번만 고른 것과 저절로 찾은 것은 아니에요', () => {
  const TEACH = ['picked', 'brand', 'raw', 'format', 'gtin', 'gtin_doubt', 'code', 'code_one_colour'];
  const cells = u => Object.fromEntries(TEACH.filter(k => k in u).map(k => [k, u[k]]));
  const made = { model_name: '퀀텀9', colour: '실버', pet_name: null, capacity: null, kind: 'phone' };
  const sent = (there, pick, more = {}) => {
    const list = L.newList();
    L.setHead(list, 'supplier', { id: 1 }, ENV);
    L.addUnits(list, [{ brand: 'apple', number: APPLE1, name: '퀀텀9 실버', carrier: 'KT' }, { brand: 'apple', number: APPLE2, name: '퀀텀9 실버', gtin: EAN, code: 'MG8J4', code_one_colour: true, carrier: 'KT' }], 'paste', ENV);
    look(list, r => ({ ...more, ...(there ? waits(r.number === APPLE1 ? 11 : 12, ALL) : {}) }));
    pick(list);
    const [{ body }] = there ? L.startFill(list, ENV) : L.startSends(list, { ...ENV, default_place_id: 1 }, uuid);
    return body;
  };
  const each = (choice, scope) => list => { for (const r of list.rows) L.pickRow(list, r.id, choice, scope); };
  for (const [what, taught, pick, more] of [
    ['[골라 주세요]에서', true, list => { for (const g of L.openGroups(list, ENV)) L.pickGroup(list, g.key, { model: SILVER }); }],
    ['새로 만들기', true, list => { for (const g of L.openGroups(list, ENV)) L.pickGroup(list, g.key, { new_model: made }); }],
    ['다음부터도', true, each({ model: SILVER }, 'always')],
    // 묶음 이름 뒤에 붙여 둔 거래처를 떼고 보내야 서버가 기억해요
    ['다음부터도(이름이 거래처마다 다른 폰)', true, each({ model: SILVER }, 'always'), { by_supplier: true }],
    ['이번만', false, each({ model: SILVER }, 'group')],
    ['이 번호만', false, each({ model: SILVER }, 'row')],
    ['저절로', false, () => {}, NAMED],
    // 바코드로 다른 모델을 알게 된 줄이라 맞는지 물어요. 답하기 전에는 배우지 않아요
    ['바코드와 달라요', false, list => { each({ model: ORANGE }, 'always')(list); L.lookAll(list); look(list, r => ({ model: SILVER, how: 'gtin', ...(r.gtin ? {} : { how: 'code' }), ...(list.rows[0].seen.there ? waits(r.number === APPLE1 ? 11 : 12, ALL) : {}) })); }],
  ]) {
    const [fresh, there] = [sent(false, pick, more), sent(true, pick, more)];
    assert.deepEqual(fresh.units.map(u => u.picked), [taught, taught], what);
    assert.deepEqual(there.rows.map(cells), fresh.units.map(u => (u.picked ? cells(u) : {})), what);
    assert.deepEqual(there.rows.map(u => u.by_hand), fresh.units.map(u => u.by_hand), what);
    assert.deepEqual(there.rebind ?? [], fresh.rebind, what);
    assert.equal(fresh.rebind.length, /^(다음부터도|바코드와)/.test(what) ? 2 : 0, what);
    assert.doesNotMatch(String(there.rebind), /@/, what);
  }
});

test('there: 글이 없는 번호는 모델을 기다리지 않고, 고르면 같은 번호들까지 한 번에 고를 수 있어요', () => {
  const list = L.newList();
  L.addUnits(list, [APPLE1, APPLE2, APPLE3].map(number => ({ brand: 'apple', number, carrier: 'KT' })), 'paste', ENV);
  look(list, r => ({ [APPLE1]: waits(11, ALL), [APPLE2]: waits(12, ['model']) })[r.number] || {});
  assert.deepEqual([puts(list), L.fillsOf(list, ENV).asks, L.openGroups(list, ENV)], [[[APPLE1, { carrier: 'KT' }]], 0, []]);
  assert.deepEqual(L.blanksLike(list, list.rows[0].id), [list.rows[1].id, list.rows[2].id]);
  L.pickRows(list, L.blanksOf(list, 'apple'), { model: SILVER });
  assert.deepEqual(puts(list), [[APPLE1, { model: SILVER, carrier: 'KT' }], [APPLE2, { model: SILVER }]]);
  assert.deepEqual(bodies(list), [[{ unit_id: 11, number: APPLE1, model_id: 7, by_hand: true, carrier: 'KT' }, { unit_id: 12, number: APPLE2, model_id: 7, by_hand: true }]]);
});

test('there: 이름이 거래처마다 다른 폰은 그 폰의 묶음의 거래처 이름이에요. 위에서 거래처를 바꿔도 다시 묻지 않아요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  paste(list, `거래처: 가상거래처\n${CALLED} ${APPLE1} KT\n${CALLED} ${APPLE2} KT\n${CALLED} ${APPLE3} KT`);
  // 묶음에 거래처가 없는 폰은 물은 거래처로 찾아요
  const at = { [APPLE1]: 2, [APPLE2]: null };
  const answer = r => (r.number in at ? { ...waits(1, ALL, { supplier_id: at[r.number], batch_id: r.number }), ...usual({ ...r, supplier_id: at[r.number] ?? r.supplier_id }) } : usual(r));
  look(list, answer);
  assert.deepEqual(puts(list).map(([x, put]) => [x, put.model.model_id]), [[APPLE1, 17], [APPLE2, 7]]);
  assert.deepEqual(L.supplierOf(list, list.rows[0]), { id: 2 });
  const asked = () => { L.askMoved(list, ENV); const ask = look(list, answer); return ask && ask.body.rows.map(r => [r.number, r.supplier_id]); };
  assert.equal(asked(), null, '바뀐 것이 없는데 다시 물었어요');
  const { had } = L.setHead(list, 'supplier', { id: 2 }, ENV);
  assert.deepEqual(had.map(([id]) => id), [list.rows[1].id, list.rows[2].id], '묶음의 거래처는 여기서 안 바뀌어요');
  assert.deepEqual(asked(), [[APPLE2, 2], [APPLE3, 2]]);
  assert.deepEqual(puts(list).map(([x, put]) => [x, put.model.model_id]), [[APPLE1, 17], [APPLE2, 17]]);
  assert.deepEqual(L.setHead(list, 'supplier', { name: '처음거래처' }, ENV).had.map(([id]) => id), [list.rows[1].id, list.rows[2].id]);
  asked();
  // 두 묶음의 거래처가 다르면 따로 골라요
  assert.deepEqual([puts(list).map(([x]) => x), L.fillsOf(list, ENV).asks, L.openGroups(list, ENV).map(g => [g.label, g.whose, g.count])], [[APPLE1], 1, [[CALLED, '', 2]]]);
});

test('there: 글이 그 폰과 다른 말을 하면 아무것도 안 넣고 까닭을 말해요. 이미 다 있는 폰은 빨간 글뿐이에요', () => {
  const list = L.newList();
  const why = '그 폰의 상자 바코드는 다른 모델이에요. 글과 달라서 여기서는 안 넣어요';
  paste(list, stock(`${APPLE1}\tUIP17PR-256 실버\tKT\t950,000`, `${APPLE2}\tUIP17PR-256 실버\tKT\t950,000`, `${APPLE3}\t퀀텀9 실버\tKT\t950,000`));
  look(list, r => (r.number === APPLE3 ? waits(13, ALL, { warn: why }) : { ...NAMED, ...waits(11, r.number === APPLE1 ? ALL : [], { warn: why }) }));
  const f = L.fillsOf(list, ENV);
  assert.deepEqual([f.puts, f.asks, L.openGroups(list, ENV)], [[], 0, []]);
  const RED = '가상1호점 확인 대기에 이미 있어요(12/5 입고)';
  // 다 찬 폰도 글이 다른 모델이라고 하면 말해요: 안 그러면 그대로 [확인]해요
  assert.deepEqual([texts(list, APPLE1), texts(list, APPLE2)], [`${RED} / ${why}`, `${RED} / ${why}`]);
  assert.equal(L.lacks(list.rows[0], 'model'), false);
});

test('there: 넣을 것이 없는 확인 대기의 폰은 다 찬 것인지, 비었는데 글에 없는 것인지, 글과 다른 것인지 갈라요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  const all = [APPLE1, APPLE2, APPLE3, 'GPTEST0003'];
  L.addUnits(list, all.map(number => ({ brand: 'apple', number, name: 'UIP17PR-256 실버', carrier: 'KT' })), 'paste', ENV);
  const at = [[[], { carrier: 'KT' }], [[], { carrier: 'SKT' }], [['cost'], { carrier: 'KT' }], [['cost'], { carrier: 'KT', warn: '글과 달라요' }]];
  look(list, r => ({ ...NAMED, ...waits(11, ...at[all.indexOf(r.number)]) }));
  assert.deepEqual(puts(list), []);
  const RED = '가상1호점 확인 대기에 이미 있어요(12/5 입고)';
  assert.deepEqual(all.map(x => texts(list, x)), [RED, `${RED} / 그 폰의 통신사는 SKT예요. 글과 다르니 묶음에서 봐 주세요`, `${RED} / 입고가가 비어 있어요. 글에 없거나 확실하지 않아요`, `${RED} / 글과 달라요`]);
  assert.deepEqual(list.rows.map(r => L.isFull(list, r, ENV)), [true, false, false, false]);
  // 둘 이상 비었으면 이어 말해요. 사람이 [모름]을 고른 통신사는 세지 않아요
  const two = L.newList();
  L.addUnits(two, [APPLE1, APPLE2].map(number => ({ brand: 'apple', number })), 'paste', ENV);
  look(two, () => waits(11, ALL, { supplier_id: 2 }));
  L.setRow(two, two.rows[1].id, 'carrier', 'unknown');
  assert.deepEqual([APPLE1, APPLE2].map(x => texts(two, x)), [`${RED} / 모델 이름 · 통신사 · 입고가가 비어 있어요. 글에 없거나 확실하지 않아요`, `${RED} / 모델 이름 · 입고가가 비어 있어요. 글에 없거나 확실하지 않아요`]);
  // 찍은 번호는 글이 없어요
  const shot = L.newList();
  shoot(shot, APPLE1);
  look(shot, () => waits(11, ['cost']));
  assert.equal(texts(shot, APPLE1), `${RED} / 입고가가 비어 있어요`);
});

test('there: [확인] 전에 팔린 폰도 새 폰으로 세지 않고, 확인 대기의 폰처럼 빈 칸을 채워요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  paste(list, stock(...[APPLE1, APPLE2, APPLE3].map(x => `${x}\tUIP17PR-256 실버\tKT\t950,000`)));
  look(list, r => ({ ...NAMED, ...waits(11, ALL, { supplier_id: 2 }), ...(r.number === APPLE2 ? { message: '가상1호점 확인 대기에 이미 있어요(12/5 입고). 확인 전에 판매한 폰이에요' } : {}) }));
  assert.deepEqual([L.fillsOf(list, ENV).puts.length, L.tally(list).send], [3, 0]);
  assert.match(texts(list, APPLE2), /확인 전에 판매한 폰이에요 \/ 넣을 것: 모델 이름 · 통신사 KT · 입고가 950,000원/);
  assert.match(L.lacking(list, ENV).text, /넣을 새 번호가 없어요/);
});

test('there: 상품 바코드 하나로 함께 정한 모델이나 짝을 모르는 바코드도 넣기 전에 말해요. 손으로 고른 모델이면 안 말해요', () => {
  const SHARED = '상품 바코드 하나로 함께 정한 모델이에요';
  const notes = (list, x) => L.notesOf(list, row(list, x), ENV).filter(t => t.tone === 'warn').map(t => t.text);
  const list = L.newList();
  for (const x of [APPLE1, APPLE2, EAN]) shoot(list, x);
  const see = r => ({ ...(r.gtin ? { model: SILVER, how: 'gtin' } : {}), ...waits(11, ALL) });
  look(list, see);
  assert.deepEqual([APPLE1, APPLE2].map(x => notes(list, x)), [[SHARED], [SHARED]]);
  L.pickRow(list, row(list, APPLE1).id, { model: ORANGE }, 'row');
  assert.ok(!notes(list, APPLE1).includes(SHARED), '손으로 고른 모델이에요');
  // 어느 폰의 상품 바코드인지 몰라요
  const slip = L.newList();
  L.addUnits(slip, [{ brand: 'apple', number: APPLE2, gtin: EAN, gtin_doubt: true, carrier: 'KT' }], 'scan', ENV);
  look(slip, () => waits(11, ALL, { supplier_id: 2 }));
  assert.deepEqual(notes(slip, APPLE2), ['어느 상자의 상품 바코드인지 몰라요. 모델을 골라 주세요']);
  L.pickRow(slip, row(slip, APPLE2).id, { model: SILVER }, 'row');
  assert.deepEqual(notes(slip, APPLE2), []);
  // 그 폰에 모델이 벌써 있으면 바코드로 정할 것이 없어요
  const done = L.newList();
  for (const x of [APPLE1, APPLE2, EAN]) shoot(done, x);
  look(done, () => ({ model: SILVER, how: 'gtin', ...waits(11, ['cost']) }));
  assert.ok(!notes(done, APPLE1).includes(SHARED));
});

test('there: 고른 뒤에 바코드가 다른 모델이라고 하면 확인 대기의 폰도 넣기 전에 물어요', () => {
  const list = L.newList();
  L.addUnits(list, [{ brand: 'apple', number: APPLE1, name: '퀀텀9 실버' }], 'paste', ENV);
  look(list, () => waits(11, ALL));
  L.pickRow(list, list.rows[0].id, { model: SILVER }, 'row');
  L.addUnits(list, [{ brand: 'apple', number: APPLE1, gtin: EAN }], 'scan', ENV);
  look(list, () => ({ model: ORANGE, how: 'gtin', ...waits(11, ALL) }));
  assert.match(texts(list, APPLE1), /바코드로 찾은 모델은 달라요\(.*코스믹 오렌지\)\. 고른 모델이 맞나요\?/);
});

test('there: 그 폰에 벌써 적힌 통신사가 글과 다르면 안 바꾸고 말해요. 나머지는 넣고, 넣은 뒤에도 몇 대인지 알려 줘요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  paste(list, stock(...[APPLE1, APPLE2, APPLE3].map(x => `${x}\tUIP17PR-256 실버\tKT\t950,000`), 'GPTEST0003\tUIP17PR-256 실버\t\t950,000'));
  const has = { [APPLE1]: 'SKT', [APPLE2]: 'KT', [APPLE3]: '자급제폰', GPTEST0003: 'SKT' };
  L.setRow(list, row(list, 'GPTEST0003').id, 'carrier', 'unknown'); // [모름]을 고른 것은 다른 말이 아니에요
  look(list, r => ({ ...NAMED, ...waits(Object.keys(has).indexOf(r.number) + 1, ['model', 'cost'], { carrier: has[r.number] }) }));
  const at = x => L.notesOf(list, row(list, x), ENV).filter(t => t.tone === 'warn').map(t => t.text);
  assert.deepEqual(Object.keys(has).map(at), [
    ['그 폰의 통신사는 SKT예요. 글과 다르니 묶음에서 봐 주세요'], [], ['그 폰의 통신사는 자급제폰이에요. 글과 다르니 묶음에서 봐 주세요'], [],
  ]);
  assert.deepEqual(puts(list), Object.keys(has).map(x => [x, { model: SILVER, cost: 950000 }]), '통신사가 달라도 나머지는 넣어요');
  const [{ puts: sent }] = L.startFill(list, ENV);
  const got = L.putFilled(list, sent, { filled: [1, 2, 4].map(unit_id => ({ unit_id, model: true, carrier: false, cost: true })), kept: [3], same: [], clash: [], batches: ['b1'] });
  assert.deepEqual(got, { done: 3, part: 0, todo: 1, kept: 1, clash: 0, blank: { model: 0, carrier: 0, cost: 0 }, batches: ['b1'] }, '안 들어간 폰은 목록에 남아서 세지 않아요');
});

test('there: 넣어도 빈 채로 남을 칸을 세요. 사람이 [모름]을 고른 통신사와 그 폰에 벌써 있는 칸은 아니에요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  // 입고가 칸을 못 읽었어요(117 · 1,170), 셋째는 모델 말도 없어요
  L.addUnits(list, [
    { brand: 'apple', number: APPLE1, name: 'UIP17PR-256 실버', carrier: 'KT' }, { brand: 'apple', number: APPLE2, name: 'UIP17PR-256 실버' },
    { brand: 'apple', number: APPLE3, carrier: 'KT' }, { brand: 'apple', number: 'GPTEST0003', name: 'UIP17PR-256 실버', carrier: 'KT' },
  ], 'paste', ENV);
  look(list, r => ({ ...(r.name ? NAMED : {}), ...waits(1, r.number === 'GPTEST0003' ? ['model'] : ALL) }));
  assert.deepEqual(L.fillsOf(list, ENV).blank, { model: 1, carrier: 1, cost: 3 });
  L.setRow(list, row(list, APPLE2).id, 'carrier', 'unknown');
  assert.deepEqual(L.fillsOf(list, ENV).blank, { model: 1, carrier: 0, cost: 3 });
});

test('there: 넣을 것을 줄마다 미리 보여 주고, 넣기 전에 볼 것과 같이 못 넣는 것을 말해요', () => {
  const env = { ...ENV, suppliers: [{ supplier_id: 1, name: '가상거래처', default_carrier: 'SKT' }] };
  const list = L.newList();
  L.addUnits(list, [
    { brand: 'apple', number: APPLE1, name: 'UIP17PR-256 실버', carrier: 'KT', cost: 950000 },
    { brand: 'apple', number: APPLE2, name: 'UIP17PR-256 실버', doubt: ['above', 'typed'], defect: true, note: '박스 찌그러짐' },
    { brand: 'apple', number: APPLE3, name: 'UIP17PR-256 실버' },
  ], 'paste', env);
  look(list, r => ({ ...NAMED, ...waits(11, r.number === APPLE3 ? [] : ALL) }), env);
  const at = x => L.notesOf(list, row(list, x), env).slice(1).map(t => [t.tone, t.text]);
  assert.deepEqual(at(APPLE1), [['warn', '이 거래처의 기본은 SKT예요'], ['info', '넣을 것: 모델 이름 · 통신사 KT · 입고가 950,000원']]);
  assert.deepEqual(at(APPLE2), [['warn', '다른 줄에 적힌 모델 · 통신사로 봤어요. 맞나요?'], ['warn', '불량 · 비고(박스 찌그러짐)는 묶음에서 따로 적어 주세요'], ['info', '넣을 것: 모델 이름']]);
  assert.deepEqual(at(APPLE3), []);
  // 갈래가 다른 모델을 고르면 노란 글로 알려요
  L.pickRow(list, row(list, APPLE1).id, { model: S26 }, 'row');
  assert.deepEqual(at(APPLE1)[0], ['warn', '번호는 아이폰인데 모델은 갤럭시예요']);
  // 못 넣는 번호를 세는 것은 빨간 글뿐이에요
  assert.deepEqual(L.alarms(list, env).map(([kind, , text]) => [kind, text]), Array(3).fill(['out', '가상1호점 확인 대기에 이미 있어요(12/5 입고)']));
});

test('there: 플러스(+)인지 모르는 글은 확인 대기의 폰에도 넣기 전에 새 폰처럼 물어요. 손으로 고르거나 모델이 있는 폰이면 안 물어요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  const all = ['7700101', '7700102', '7700201'];
  L.addUnits(list, all.map(number => ({ brand: 'samsung', number, name: 'S26 256 블랙', carrier: 'KT', cost: 900000, doubt: ['ask'], asks: ['plus'] })), 'paste', ENV);
  look(list, r => ({ model: S26, how: 'name', ...({ 7700101: waits(1, ALL), 7700102: waits(2, ['cost']) })[r.number] }));
  const PLUS = '플러스(+) · 울트라(U) · 프로(P)인지 확실하지 않아요. 모델이 맞나요?';
  const said = () => all.map(x => texts(list, x).includes(PLUS));
  assert.deepEqual(said(), [true, false, true], '모델이 벌써 있는 폰은 모델을 안 넣어요');
  for (const x of all) L.pickRow(list, row(list, x).id, { model: S26 }, 'row');
  assert.deepEqual(said(), [false, false, false]);
});

test('done: 모델을 못 정한 확인 대기의 폰만 남으면 이번 것은 끝났어요. 매장 · 거래처 · 이번만 고른 모델이 다음 것으로 말없이 이어지지 않아요', () => {
  const TEXT = '아이폰 17 프로 256 새벽빛';
  const start = scope => {
    const list = L.newList();
    L.defaults(list, ENV);
    paste(list, `거래처: 가상거래처\n${TEXT} ${APPLE1} KT\n아이폰 17 ${APPLE2}\n${TEXT} ${APPLE3}`);
    look(list, r => ({ [APPLE2]: waits(12, ALL), [APPLE3]: waits(13, ALL) })[r.number] || {});
    L.setHead(list, 'place', 2, ENV);
    L.setHead(list, 'carrier', 'KT', ENV);
    for (const g of [row(list, APPLE1), row(list, APPLE3)]) L.pickRow(list, g.id, { model: SILVER }, scope);
    list.head.note = '급한 것';
    return list;
  };
  for (const scope of ['group', 'always']) {
    const list = start(scope);
    const [s] = L.startSends(list, ENV, uuid);
    L.doneSend(list, s.batch_id);
    L.sweep(list, ENV);
    L.defaults(list, ENV);
    assert.deepEqual([nums(list), list.head.place, list.head.supplierSure, list.head.carrier, list.head.note], [[APPLE2, APPLE3], 1, false, '', ''], scope);
    // 남은 폰은 고른 모델 · 위에서 고른 통신사가 그대로예요
    assert.deepEqual([puts(list), L.fillsOf(list, ENV).asks], [[[APPLE3, { model: SILVER, carrier: 'KT' }]], 1], scope);
    // 다음 것: 같은 글이어도 이번만 고른 모델은 안 붙고 다시 물어요. [다음부터도]는 뒤에 온 것에도예요
    paste(list, `${TEXT} GPTEST0009 KT`);
    look(list);
    assert.deepEqual((L.modelOf(list, row(list, 'GPTEST0009')) || {}).model, scope === 'always' ? SILVER : undefined, scope);
    assert.deepEqual(L.guessRows(list).map(r => r.number), ['GPTEST0009'], '지난번 거래처가 맞는지 안 물어요');
    // 남은 폰을 넣을 때는 앞에서 답한 [다음부터도]가 그대로 가요
    assert.deepEqual(L.startFill(list, ENV)[0].body.rebind ?? [], scope === 'always' ? ['text:아이폰17프로256새벽빛'] : [], scope);
  }
});

test('done: 확인 대기의 폰만 남아도, 답을 기다리는 사이 다음 것으로 고른 것은 그대로예요. 번호 규칙에 안 맞는 줄이 남았으면 이번 것이 안 끝났어요', () => {
  const start = (...lines) => {
    const list = L.newList();
    L.defaults(list, ENV);
    paste(list, `거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1} KT\n${lines.join('\n')}`);
    look(list, r => ({ [APPLE1]: NAMED, [APPLE2]: waits(12, ALL), 1234567: { verdict: 'invalid', message: '자릿수가 달라요' } })[r.number] || {});
    L.setHead(list, 'place', 2, ENV);
    return [list, L.startSends(list, ENV, uuid)[0]];
  };
  for (const full of [false, true]) {
    // 남은 폰이 다 찬 것이라 이어서 치워도 같아요
    const [next, a] = start(`아이폰 17 ${APPLE2}`);
    if (full) row(next, APPLE2).seen.there.left = [];
    L.setHead(next, 'supplier', { id: 2 }, ENV);
    L.doneSend(next, a.batch_id);
    L.sweep(next, ENV);
    assert.deepEqual([nums(next), next.head.supplier, next.head.supplierSure, next.head.place], [full ? [] : [APPLE2], { id: 2 }, true, null]);
  }
  const [bad, b] = start('S26 256 블랙 1234567');
  L.doneSend(bad, b.batch_id);
  L.sweep(bad, ENV);
  assert.deepEqual([nums(bad), bad.head.place, bad.head.supplierSure], [['1234567'], 2, true], '고쳐서 같은 묶음에 넣을 번호예요');
});

test('done: 답을 기다리는 사이 붙인 다음 거래처의 폰에는 앞에서 고른 통신사 · 매장이 안 이어져요. 같은 거래처의 나머지면 그대로 이어져요', () => {
  const TEXT = '아이폰 17 프로 256 새벽빛';
  const start = fill => {
    const list = L.newList();
    L.defaults(list, ENV);
    paste(list, `거래처: 가상거래처\n${TEXT} ${APPLE1}\n${TEXT} ${APPLE2}`);
    look(list, r => (fill ? waits(r.number === APPLE1 ? 11 : 12, ALL) : {}));
    L.setHead(list, 'carrier', 'KT', ENV);
    L.setHead(list, 'place', 2, ENV);
    L.pickRow(list, row(list, APPLE1).id, { model: SILVER }, 'group');
    if (!fill) { const [s] = L.startSends(list, ENV, uuid); return [list, () => { L.doneSend(list, s.batch_id, ENV); L.defaults(list, ENV); }]; }
    const [{ puts: sent }] = L.startFill(list, ENV);
    return [list, () => { L.putFilled(list, sent, { filled: [11, 12].map(unit_id => ({ unit_id, model: true, carrier: true, cost: false })), batches: ['b1'] }, ENV); L.ended(list); L.defaults(list, ENV); }];
  };
  const now = (list, n = 'GPTEST0093') => [L.carrierOfRow(list, row(list, n), ENV), L.placeOf(list, row(list, n), ENV), (L.modelOf(list, row(list, n)) || { model: {} }).model.model_id ?? null];
  for (const fill of [true, false]) {
    for (const [name, text, then] of [
      ['다른 거래처', '거래처: 시험 도매\n', ['', 1, null]], ['목록에 없는 거래처', '거래처: 새별상사\n', ['', 1, null]],
      ['같은 거래처', '거래처: 가상거래처\n', ['KT', 2, 7]], ['거래처를 안 적은 나머지', '', ['KT', 2, 7]],
    ]) {
      const [list, done] = start(fill);
      paste(list, `${text}${TEXT} GPTEST0093\n${TEXT} GPTEST0094`);
      look(list);
      done();
      assert.deepEqual([nums(list), now(list)], [['GPTEST0093', 'GPTEST0094'], then], `${name} ${fill}`);
      // 새로 고쳐도, 답이 오기 전에 새로 고쳤어도 같아요
      const [again, late] = start(fill);
      paste(again, `${text}${TEXT} GPTEST0093`);
      look(again);
      if (fill) { Object.assign(again, L.unpack(L.pack(again, 'a'), 'a')); late(); assert.deepEqual(now(again), then, `${name}: 새로 고친 뒤`); }
    }
    // 거래처를 글이 아니라 위에서 골랐거나, 다음 거래처의 글에 이어서 거래처 없이 붙인 폰도 다음 것이에요
    const [hand, over] = start(fill);
    L.setHead(hand, 'supplier', { id: 2 }, ENV);
    paste(hand, `${TEXT} GPTEST0093`);
    look(hand);
    over();
    assert.deepEqual([now(hand), hand.head.supplier], [['', 1, null], { id: 2 }], `위에서 고름 ${fill}`);
    const [more, last] = start(fill);
    paste(more, `거래처: 시험 도매\n${TEXT} GPTEST0092`);
    paste(more, `${TEXT} GPTEST0093`);
    look(more);
    last();
    assert.deepEqual([now(more, 'GPTEST0092'), now(more)], [['', 1, null], ['', 1, null]], `이어서 붙임 ${fill}`);
    // 두 가지가 섞였으면 이번 것이 안 끝났어요. 나머지가 들어갈 때까지 그대로예요
    const [both, end] = start(fill);
    paste(both, `거래처: 가상거래처\n${TEXT} GPTEST0093`);
    paste(both, `거래처: 시험 도매\n${TEXT} GPTEST0094`);
    look(both);
    end();
    assert.deepEqual([now(both), both.head.carrier, both.head.place], [['KT', 2, 7], 'KT', 2], String(fill));
  }
});

test('done: 카톡을 보낸 사람이 손으로 고른 거래처와 달라도 다음 것이고, 확인 대기의 묶음이 다른 거래처여도 글의 거래처가 같으면 이번 것이에요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  paste(list, `UIP17PR-256 실버 ${APPLE1}`);
  look(list);
  L.setHead(list, 'carrier', 'KT', ENV);
  const [s] = L.startSends(list, ENV, uuid);
  paste(list, '[시험 도매] [오후 3:12] UIP17PR-256 실버 GPTEST0093');
  look(list);
  assert.match(L.changedText(list), /카톡 보낸 사람\(시험 도매\)과 달라요/);
  L.doneSend(list, s.batch_id, ENV);
  // 앞에서 고른 KT가 아니라 그 거래처의 평소 통신사예요. 어느 거래처인지는 그대로 물어요
  assert.deepEqual([L.carrierOfRow(list, row(list, 'GPTEST0093'), ENV), list.head.carrier, L.changedText(list) !== ''], ['SKT', '', true]);
  // 매장이 거래처를 잘못 고른 묶음의 폰이에요. 글에는 둘 다 같은 거래처예요
  const wrong = L.newList();
  L.defaults(wrong, ENV);
  paste(wrong, `거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1}`);
  look(wrong, () => ({ ...NAMED, ...waits(11, ALL, { supplier_id: 2 }) }));
  L.setHead(wrong, 'carrier', 'KT', ENV);
  const [{ puts: sent }] = L.startFill(wrong, ENV);
  paste(wrong, '거래처: 가상거래처\nUIP17PR-256 실버 GPTEST0093');
  look(wrong);
  L.putFilled(wrong, sent, { filled: [{ unit_id: 11, model: true, carrier: true }], batches: ['b1'] }, ENV);
  L.ended(wrong, ENV);
  assert.equal(L.carrierOfRow(wrong, row(wrong, 'GPTEST0093'), ENV), 'KT');
});

test('done: 자릿수가 달라 못 읽은 줄은 넣은 뒤에 [고치기]로 고쳐도, 그 줄이 있던 묶음의 거래처 · 통신사 · 매장으로 들어가요', () => {
  const BAD = 'UIP17PR-256 실버 GPTEST091';
  const type = (list, text) => { L.addRead(list, L.readLong(text, OPT), 'typed', ENV); look(list); };
  const where = (list, number) => { const r = row(list, number); return [L.supplierOf(list, r), L.carrierOfRow(list, r, ENV), L.placeOf(list, r, ENV)]; };
  const fix = (list, text = BAD) => { const b = list.bad.find(x => x.text === text); L.fixBad(list, b.id); return b; };
  const start = fill => {
    const list = L.newList();
    L.defaults(list, ENV);
    L.addRead(list, L.readLong(`거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1}\n${BAD}`, OPT), 'paste', ENV);
    look(list, () => ({ ...NAMED, ...(fill ? waits(11, ALL) : {}) }));
    L.setHead(list, 'carrier', 'KT', ENV);
    L.setHead(list, 'place', 2, ENV);
    return list;
  };
  const finish = (list, fill) => {
    if (fill) { L.putFilled(list, L.startFill(list, ENV)[0].puts, { filled: [{ unit_id: 11, model: true, carrier: true }], batches: ['b1'] }, ENV); L.ended(list, ENV); }
    else L.doneSend(list, L.startSends(list, ENV, uuid)[0].batch_id, ENV);
    L.defaults(list, ENV);
    assert.deepEqual([nums(list), list.head.carrier, list.head.place, list.head.supplierSure, list.bad.length], [[], '', 1, false, 1]);
  };
  for (const fill of [true, false]) {
    let list = start(fill);
    finish(list, fill);
    list = L.unpack(L.pack(list, 'a'), 'a');
    fix(list);
    // 또 틀리게 적었어도 그 줄의 것이에요
    type(list, `${BAD}12`);
    assert.deepEqual(list.bad.map(b => b.text), [`${BAD}12`]);
    fix(list, `${BAD}12`);
    type(list, `${BAD}2`);
    assert.deepEqual([where(list, 'GPTEST0912'), L.guessRows(list)], [[{ id: 1 }, 'KT', 2], []], String(fill));
    // 다음에 치는 번호는 다음 것이에요. 위 칸도 그대로 비어 있어요
    type(list, 'UIP17PR-256 실버 GPTEST0913');
    assert.deepEqual([where(list, 'GPTEST0913').slice(1), list.head.carrier, list.head.place], [['SKT', 1], '', 1], String(fill));
    // 칸을 비우고 다른 번호를 쳤으면 그 줄이 아니에요
    const other = start(fill);
    finish(other, fill);
    fix(other);
    type(other, `UIP17PR-256 실버 ${APPLE3}`);
    type(other, `${BAD}2`);
    assert.deepEqual([where(other, APPLE3).slice(1), where(other, 'GPTEST0912').slice(1)], [['SKT', 1], ['SKT', 1]], String(fill));
  }
  // 번호를 붙임표나 빈칸으로 갈라 적은 줄도요. 고치면 한 덩어리가 돼요
  for (const [name, bad, number] of [['UIP17PR-256 실버', 'QW3RT-5YU8K', 'QW3RT5YU8K'], ['UIP17PR-256 실버', 'QW3RT 5YU8K', 'QW3RT5YU8K'], ['S26 256 블랙', '123 4567', '1234567'], ['S26 256 블랙', '123-4567', '1234567']]) {
    const list = L.newList();
    L.defaults(list, ENV);
    L.addRead(list, L.readLong(`거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1}\n${name} ${bad}`, OPT), 'paste', ENV);
    look(list, () => NAMED);
    L.setHead(list, 'carrier', 'KT', ENV);
    L.setHead(list, 'place', 2, ENV);
    finish(list, false);
    fix(list, `${name} ${bad}`);
    type(list, `${name} ${number}`);
    assert.deepEqual([where(list, number), list.mends], [[{ id: 1 }, 'KT', 2], []], bad);
  }
  // 번호만 있는 줄도요. 그 번호를 고쳐 친 뒤에는, 비슷한 번호를 쳐도 다음 것이에요
  const bare = start(false);
  L.addRead(bare, L.readLong('GPTEST092', OPT), 'paste', ENV);
  L.doneSend(bare, L.startSends(bare, ENV, uuid)[0].batch_id, ENV);
  L.defaults(bare, ENV);
  fix(bare, 'GPTEST092');
  for (const number of ['GPTEST0921', 'GPTEST0922']) { L.scanUnit(bare, { kind: 'unit', brand: 'apple', number }, 'typed', ENV); look(bare); }
  assert.deepEqual([where(bare, 'GPTEST0921').slice(1), where(bare, 'GPTEST0922').slice(1)], [['KT', 2], ['SKT', 1]]);
  fix(bare);
  L.scanUnit(bare, { kind: 'unit', brand: 'apple', number: APPLE3 }, 'typed', ENV);
  assert.deepEqual(bare.mends, [], '딴 번호를 쳤으면 고치던 줄은 잊어요');
  // [비우기]는 고치던 줄도 잊고, 되돌리면 돌아와요. 손님 값이 든 줄은 적어 두지 않아요
  const gone = start(false);
  L.addRead(gone, { ...L.readLong('', OPT), bad: [{ line: 1, text: 'GPTEST093 010-1234-5678', why: 'length' }] }, 'paste', ENV);
  gone.bad.forEach(b => L.fixBad(gone, b.id));
  assert.deepEqual([gone.mends.length, L.unpack(L.pack(gone, 'a'), 'a').mends.map(m => m.text)], [2, [BAD]]);
  const token = L.clearAll(gone, ENV);
  assert.equal(gone.mends.length, 0);
  L.undo(gone, token);
  assert.equal(gone.mends.length, 2);
  // 아직 안 넣었으면 위 칸을 따라요. 뒤에 다른 거래처의 글을 붙였으면 거래처는 그 줄이 있던 글의 것이에요
  const two = start(false);
  L.addRead(two, L.readLong('거래처: 시험 도매\nUIP17PR-256 실버 GPTEST0008', OPT), 'paste', ENV);
  look(two);
  fix(two);
  type(two, `${BAD}2`);
  assert.deepEqual(where(two, 'GPTEST0912'), [{ id: 1 }, 'KT', 2]);
  // 그 뒤에 위 칸에서 고른 것은 그 줄에도예요
  const later = start(false);
  L.setHead(later, 'supplier', { id: 2 }, ENV);
  fix(later);
  L.setHead(later, 'place', 1, ENV);
  type(later, `${BAD}2`);
  assert.deepEqual(where(later, 'GPTEST0912'), [{ id: 2 }, 'KT', 1]);
});

test('done: 넣는 사이에 붙인 고친 글은 그 폰에 안 들어가요. 다르게 적힌 값을 그 묶음의 알림으로 남기고, 안 들어가서 돌아오면 다르다고 물어요', () => {
  const start = env => {
    const list = L.newList();
    L.defaults(list, env);
    L.setHead(list, 'supplier', { id: 1 }, env);
    paste(list, `UIP17PR-256 실버 ${APPLE1} KT\nUIP17PR-256 실버 ${APPLE2} KT`, env);
    look(list, hued, env);
    const [s] = L.startSends(list, env, uuid);
    const r = paste(list, `UIP17PR-256 코스믹 오렌지 ${APPLE1} SKT\nUIP17PR-256 실버 ${APPLE2} KT\n`, env);
    assert.deepEqual([r.same.length, r.filled, r.differ, row(list, APPLE1).name, row(list, APPLE1).carrier], [2, [], [], 'UIP17PR-256 실버', 'KT'], '보낸 줄을 바꿨어요');
    return [list, s];
  };
  const [list, s] = start(ENV);
  L.doneSend(list, s.batch_id, ENV);
  const told = `글에 적힌 것 가운데 안 넣은 것이 있어요. 묶음에서 봐 주세요. 모델(새로 붙인 글은 UIP17PR-256 코스믹 오렌지): ${APPLE1} / 통신사(새로 붙인 글은 SKT): ${APPLE1}`;
  assert.deepEqual(list.tips.map(t => [t.batch, t.text, t.stay]), [[s.batch_id, told, '넣는 사이에 붙인 글의 값은 안 들어갔어요']]);
  const [mine, m] = start(STAFF);
  L.doneSend(mine, m.batch_id, STAFF);
  assert.deepEqual(mine.tips.map(t => [t.batch, t.text]), [[undefined, told.replace('묶음에서 봐 주세요', '개통실에 알려 주세요')]], '직원은 묶음을 못 열어요');
  // 그 붙이기를 되돌렸으면 말할 것이 없어요
  const undone = L.newList();
  paste(undone, `UIP17PR-256 실버 ${APPLE1} KT`);
  look(undone, hued);
  const [u] = L.startSends(undone, ENV, uuid);
  L.undo(undone, L.track(undone, () => paste(undone, `UIP17PR-256 코스믹 오렌지 ${APPLE1} KT`)).token);
  L.doneSend(undone, u.batch_id, ENV);
  assert.deepEqual(undone.tips, []);
  const [back, b] = start(ENV);
  L.releaseSend(back, b.batch_id);
  assert.deepEqual([back.tips, L.changedText(back)], [[], `${APPLE1}이(가) 새로 붙인 글과 달라요: 모델 · 통신사`]);
  // 다르게 적힌 것만이 아니라, 비어 있던 입고가 · 비고 · 불량도 그 폰에는 안 들어갔어요. 돌아온 폰이면 여느 때처럼 채워요
  for (const [env, words] of [[ENV, ['입고가(새로 붙인 글은 950,000원)', '불량', '비고(박스 찍힘)']], [STAFF, ['불량', '비고(박스 찍힘)']]]) {
    const more = () => {
      const at = L.newList();
      L.setHead(at, 'supplier', { id: 1 }, env);
      paste(at, `UIP17PR-256 실버 ${APPLE1} KT`, env);
      look(at, hued, env);
      const [x] = L.startSends(at, env, uuid);
      paste(at, `모델명\t일련번호\t통신사\t불량\t비고\t입고가\nUIP17PR-256 실버\t${APPLE1}\tKT\t불량\t박스 찍힘\t950,000`, env);
      assert.deepEqual([row(at, APPLE1).cost, row(at, APPLE1).note, row(at, APPLE1).defect], [null, '', false]);
      return [at, x.batch_id];
    };
    const [gone, id] = more();
    L.doneSend(gone, id, env);
    assert.ok(gone.tips.some(t => t.text.endsWith(`주세요. ${words.map(w => `${w}: ${APPLE1}`).join(' / ')}`)), JSON.stringify(gone.tips));
    const [kept, ask] = more();
    L.releaseSend(kept, ask);
    const { cost, note, defect, next } = row(kept, APPLE1);
    assert.deepEqual([cost, note, defect, next], [env === ENV ? 950000 : null, '박스 찍힘', true, null]);
  }
  // 그 폰을 취소한다는 글도요
  const [off, o] = start(ENV);
  L.addRead(off, L.readLong(`아래 폰은 취소입니다\n${APPLE2}`, OPT), 'paste', ENV);
  L.doneSend(off, o.batch_id, ENV);
  assert.match(off.tips[0].text, new RegExp(`취소 · 반품 이야기: ${APPLE2}$`));
  // 확인 대기에 넣는 사이에 붙인 글도요. 그 줄은 넣고 나면 없어져요
  const there = L.newList();
  paste(there, `UIP17PR-256 실버 ${APPLE1} KT`);
  look(there, r => ({ ...hued(r), ...waits(11, ALL) }));
  const [{ puts: sent }] = L.startFill(there, ENV);
  paste(there, `UIP17PR-256 코스믹 오렌지 ${APPLE1} KT`);
  assert.equal(L.putFilled(there, sent, { filled: [{ unit_id: 11, model: true, carrier: true }], batches: ['b1'] }, ENV).todo, 1);
  assert.deepEqual(there.tips.map(t => [t.batch, t.text]), [['b1', `글에 적힌 것 가운데 안 넣은 것이 있어요(가상1호점). 묶음에서 봐 주세요. 모델(새로 붙인 글은 UIP17PR-256 코스믹 오렌지): ${APPLE1}`]]);
});

test('filled: 확인 대기에 넣는 사이에 붙인 글이 채운 칸과 취소 이야기도 그 폰에는 안 들어가서, 알림으로 남겨요', () => {
  // scan: 글보다 먼저 상품 바코드로 모델을 알던 폰. seen: 그사이 붙인 글로 다시 물은 답이 먼저 와서, 그 폰의 칸이 벌써 찼어요
  const run = (first, then, scan = false, seen = false, top = null) => {
    const list = L.newList();
    L.defaults(list, ENV);
    if (top) L.setHead(list, 'carrier', top, ENV);
    L.addRead(list, L.readLong(first, OPT), 'paste', ENV);
    look(list, r => ({ ...(scan ? { model: SILVER, how: 'gtin' } : hued(r)), ...waits(11, ALL, { supplier_id: 2 }) }));
    const [{ puts: sent }] = L.startFill(list, ENV);
    L.addRead(list, L.readLong(then, OPT), 'paste', ENV);
    if (seen) look(list, () => waits(11, ['cost'], { supplier_id: 2, carrier: 'KT' }));
    const got = L.putFilled(list, sent, { filled: [{ unit_id: 11, model: true, carrier: true }], batches: ['b1'] }, ENV);
    return [got.done, got.todo, Object.entries(got.blank).filter(([, n]) => n).map(([k]) => k).join(), list.tips.map(t => t.text.replace(/^.*봐 주세요\. /, '')).join()];
  };
  const [NAME, X] = ['UIP17PR-256 실버', APPLE1];
  assert.deepEqual(run(`${NAME} ${X} KT`, `${NAME} ${X} KT 입고가 117만`), [1, 1, '', `입고가(새로 붙인 글은 1,170,000원): ${X}`]);
  assert.deepEqual(run(`${NAME} ${X}`, `${NAME} ${X} SKT`), [1, 1, 'cost', `통신사(새로 붙인 글은 SKT): ${X}`]);
  assert.deepEqual(run(`${X} KT`, `${NAME} ${X} KT`), [1, 1, 'cost', `모델(새로 붙인 글은 ${NAME}): ${X}`]);
  assert.deepEqual(run(`${NAME} ${X} KT`, `${NAME} ${X} KT 취소`), [1, 1, 'cost', `취소 · 반품 이야기: ${X}`]);
  for (const seen of [false, true]) {
    assert.deepEqual(run(`${X} KT`, `17프로 256 코스믹 오렌지 ${X} KT`, true, seen), [1, 1, 'cost', `모델(새로 붙인 글은 17프로 256 코스믹 오렌지): ${X}`]);
    // 위에서 고른 통신사로 넣은 폰의 통신사를 적은 글
    assert.deepEqual(run(`${NAME} ${X}`, `${NAME} ${X} SKT`, false, seen, 'KT'), [1, 1, 'cost', `통신사(새로 붙인 글은 SKT): ${X}`]);
  }
  // 넣은 것과 같은 말이면 조용해요
  assert.deepEqual(run(`${X} KT`, `17 Pro 256 실버 ${X} KT`, true), [1, 0, 'cost', '']);
  assert.deepEqual(run(`${NAME} ${X} KT`, `${NAME} ${X} KT`), [1, 0, 'cost', '']);
});

test('done: 재고 · 이동 중 · 판매처럼 다시는 못 넣는 줄이 남아도 이번 것은 끝났어요. 위에서 고른 통신사 · 매장 · 비고가 다음 거래처의 폰에 말없이 안 이어져요', () => {
  const no = state => ({ verdict: 'blocked', message: '가상2호점에 이미 있어요', where: { state, place_name: '가상2호점', in_date: '2026-12-05' } });
  const start = more => {
    const list = L.newList();
    L.defaults(list, ENV);
    paste(list, `거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}`);
    look(list, r => ({ ...NAMED, ...(r.number === APPLE1 ? waits(11, ALL) : more) }));
    L.setHead(list, 'carrier', 'KT', ENV);
    L.setHead(list, 'place', 2, ENV);
    list.head.note = '급한 것';
    return list;
  };
  const filled = list => {
    const [{ puts: sent }] = L.startFill(list, ENV);
    return () => {
      L.putFilled(list, sent, { filled: [{ unit_id: 11, model: true, carrier: true, cost: false }], batches: ['b1'] }, ENV);
      L.ended(list);
      L.defaults(list, ENV);
    };
  };
  const top = ({ head }) => [head.carrier, head.place, head.note, head.supplierSure];
  for (const [state, verdict] of [['stock'], ['transit'], ['customer_out'], [null], ['stock', 'blocked_other_model']]) {
    const list = start({ ...no(state), ...(verdict ? { verdict } : {}) });
    filled(list)();
    assert.deepEqual([nums(list), top(list)], [[APPLE2], ['', 1, '', false]], state);
    // 다음 거래처의 글: 통신사도 매장도 안 적혔어요
    paste(list, '거래처: 시험 도매\nUIP17PR-256 실버 GPTEST0008');
    look(list, () => NAMED);
    assert.deepEqual([L.placeOf(list, row(list, 'GPTEST0008'), ENV), L.lacking(list, ENV).at], [1, 'carrier'], state);
  }
  // 고쳐서 이번 묶음에 넣을 번호 · 아직 넣을 번호가 남았으면 그대로예요
  for (const more of [{ verdict: 'invalid', message: '자릿수가 달라요' }, {}]) {
    const list = start(more);
    filled(list)();
    assert.deepEqual([nums(list), top(list)], [[APPLE2], ['KT', 2, '급한 것', true]]);
  }
  // 누른 뒤에 고른 것은 다음 것이에요
  const next = start(no('stock'));
  const done = filled(next);
  L.setHead(next, 'supplier', { id: 2 }, ENV);
  L.setHead(next, 'carrier', 'LG U+', ENV);
  done();
  assert.deepEqual([top(next), next.head.supplier], [['LG U+', 1, '', true], { id: 2 }]);
  // 그사이 바뀌어서 다시 묻는 폰도 안 기다려요. 반려돼서 새 번호가 됐으면 이번 거래처 · 매장 · 통신사로 들어가요
  const back = start(waits(12, ALL));
  filled(back)();
  assert.deepEqual([nums(back), row(back, APPLE2).look, top(back)], [[APPLE2], 'wait', ['', 1, '', false]]);
  look(back, () => NAMED);
  assert.deepEqual(L.startSends(back, ENV, uuid).map(({ body }) => [body.supplier_id, body.place_id, body.units.map(u => u.carrier)]), [[1, 2, ['KT']]]);
});

test('there: 취소 · 반품 이야기가 있는 폰은 확인 대기에 넣기 전에도 물을 폰이에요. 답하면 다시 안 물어요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  L.addUnits(list, [APPLE1, APPLE2, APPLE3].map(number => ({ brand: 'apple', number, name: 'UIP17PR-256 실버', carrier: 'KT', cost: 950000, ...(number === APPLE2 ? {} : { doubt: ['ask'], cancel: true, said: true }) })), 'paste', ENV);
  look(list, r => ({ ...NAMED, ...(r.number === APPLE3 ? {} : waits(r.number === APPLE1 ? 11 : 12, ALL)) }));
  const going = () => L.fillsOf(list, ENV).puts.map(([r]) => r);
  const id = x => row(list, x).id;
  assert.deepEqual([L.takeDoubted(list), L.takeDoubted(list, going())], [{ ids: [id(APPLE3)], cancel: true }, { ids: [id(APPLE1)], cancel: true }]);
  L.answered(list, [id(APPLE1)]);
  assert.deepEqual(L.takeDoubted(list, going()).ids, []);
  assert.deepEqual(L.startFill(list, ENV).map(x => x.body.rows.map(r => r.number)), [[APPLE1, APPLE2]]);
});

test('there: 그 폰에 벌써 적힌 입고가가 글과 다르면 안 바꾸고 말해요. 다 찬 폰도 다 들어 있다고 하지 않아요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  paste(list, stock(...[APPLE1, APPLE2, APPLE3].map(x => `${x}\tUIP17PR-256 실버\tKT\t1,070,000`)));
  look(list, r => ({ ...NAMED, ...waits(11, r.number === APPLE3 ? ['model'] : [], { carrier: 'KT', cost: r.number === APPLE2 ? 1070000 : 1170000 }) }));
  const said = x => L.notesOf(list, row(list, x), ENV).filter(t => t.tone === 'warn').map(t => t.text);
  const ODD = '그 폰의 입고가는 1,170,000원이에요. 글(1,070,000원)과 다르니 묶음에서 봐 주세요';
  assert.deepEqual([APPLE1, APPLE2, APPLE3].map(said), [[ODD], [], [ODD]]);
  assert.deepEqual(list.rows.map(r => L.isFull(list, r, ENV)), [false, true, false]);
  const [{ puts: sent }] = L.startFill(list, ENV);
  const got = L.putFilled(list, sent, { filled: [{ unit_id: 11, model: true, carrier: false, cost: false }], kept: [], same: [], clash: [], batches: ['b1'] }, ENV);
  assert.deepEqual([got.done, got.todo, list.tips.map(x => x.text)], [1, 1, [`글에 적힌 것 가운데 안 넣은 것이 있어요(가상1호점). 묶음에서 봐 주세요. 입고가(글은 1,070,000원): ${APPLE3}`]]);
  // [입고 완료] 뒤에도 말해 둔 줄은 남아요
  assert.deepEqual([L.sweep(list, ENV).map(x => x.number), nums(list)], [[APPLE2], [APPLE1]]);
});

test('there: 글의 거래처가 그 묶음의 거래처와 다르면 말해요. 지난번 것이라 보이는 거래처와 목록에 있는 같은 이름은 다른 말이 아니에요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  paste(list, `거래처: 시험 도매\nUIP17PR-256 실버 ${APPLE1} KT\nUIP17PR-256 실버 ${APPLE2} KT\nUIP17PR-256 실버 ${APPLE3} KT`);
  look(list, r => ({ ...NAMED, ...waits(11, r.number === APPLE3 ? [] : ALL, { supplier_id: r.number === APPLE2 ? 2 : 1, carrier: r.number === APPLE3 ? 'KT' : null }) }));
  const said = x => L.notesOf(list, row(list, x), ENV).filter(t => t.tone === 'warn' && !/입고가/.test(t.text)).map(t => t.text);
  const ODD = '그 묶음의 거래처는 가상거래처예요. 여기 적힌 거래처(시험 도매)와 다르니 묶음에서 봐 주세요';
  // 평소 통신사 이야기도 위 칸의 거래처가 아니라 그 묶음의 거래처 것이라 이름으로 말해요
  assert.deepEqual([APPLE1, APPLE2, APPLE3].map(said), [['가상거래처의 기본은 SKT예요', ODD], [], [ODD]]);
  assert.deepEqual(list.rows.map(r => L.isFull(list, r, ENV)), [false, false, false]);
  const [{ puts: sent }] = L.startFill(list, ENV);
  L.putFilled(list, sent, { filled: [{ unit_id: 11, model: true, carrier: true, cost: false }], kept: [], same: [], clash: [], batches: ['b1'] }, ENV);
  assert.ok(list.tips.some(x => x.text.includes(`거래처(글은 시험 도매): ${APPLE1}`)), JSON.stringify(list.tips));
  // 글에 거래처가 없으면 위 칸이 지난번 거래처여도 다른 말이 아니에요. 사람이 고른 것은 말해요
  const quiet = L.newList();
  L.defaults(quiet, { ...ENV, last: { supplier_id: 2, carrier: 'KT', method: 'parcel' } });
  paste(quiet, `UIP17PR-256 실버 ${APPLE1} KT`);
  look(quiet, () => ({ ...NAMED, ...waits(11, ALL) }));
  assert.doesNotMatch(texts(quiet, APPLE1), /거래처는/);
  L.setHead(quiet, 'supplier', { id: 2 }, ENV);
  assert.match(texts(quiet, APPLE1), /그 묶음의 거래처는 가상거래처예요\. 여기 적힌 거래처\(시험 도매\)와 다르니 묶음에서 봐 주세요/);
});

test('there: 넣을 것이 없는 폰이어도 글의 불량 · 비고 · 운송장은 말해요. 다 찬 폰을 그대로 [확인]하라고 하지 않고, 치울 때는 번호를 남겨요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  L.addUnits(list, [APPLE1, APPLE2, APPLE3].map(number => ({ brand: 'apple', number, name: 'UIP17PR-256 실버', carrier: 'KT', cost: 950000, defect: number === APPLE1, note: number === APPLE2 ? '박스 찍힘' : '' })), 'paste', ENV);
  look(list, () => ({ ...NAMED, ...waits(11, [], { carrier: 'KT', cost: 950000 }) }));
  assert.match(texts(list, APPLE1), /불량은 묶음에서 따로 적어 주세요/);
  assert.match(texts(list, APPLE2), /비고\(박스 찍힘\)는 묶음에서 따로 적어 주세요/);
  assert.deepEqual(list.rows.map(r => L.isFull(list, r, ENV)), [false, false, true]);
  assert.deepEqual([L.sweep(list, ENV).map(x => x.number), nums(list)], [[APPLE1, APPLE2, APPLE3], []]);
  assert.deepEqual(list.tips.map(x => [x.batch, x.text]), [['b1', `글에 적힌 것 가운데 안 넣은 것이 있어요(가상1호점). 묶음에서 봐 주세요. 불량: ${APPLE1} / 비고(박스 찍힘): ${APPLE2}`]]);
});

test('filled: 글에 입고가가 여러 개라 안 넣은 폰은, 넣은 줄이 없어져도 어느 폰인지 남아요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  L.addUnits(list, [{ brand: 'apple', number: APPLE1, name: 'UIP17PR-256 실버', carrier: 'KT', doubt: ['costs'] }, { brand: 'apple', number: APPLE2, name: 'UIP17PR-256 실버', carrier: 'KT', cost: 950000 }], 'paste', ENV);
  look(list, r => ({ ...NAMED, ...waits(r.number === APPLE1 ? 11 : 12, ALL) }));
  const [{ puts: sent }] = L.startFill(list, ENV);
  const got = L.putFilled(list, sent, { filled: [11, 12].map(unit_id => ({ unit_id, model: true, carrier: true, cost: unit_id === 12 })), kept: [], same: [], clash: [], batches: ['b1'] }, ENV);
  assert.deepEqual([got.done, got.todo, got.blank.cost], [2, 1, 1]);
  assert.deepEqual(list.tips.map(x => x.text), [`글에 적힌 것 가운데 안 넣은 것이 있어요(가상1호점). 묶음에서 봐 주세요. 입고가(글에 여러 개): ${APPLE1}`]);
});

test('there: 고친 글을 다시 붙이면 확인 대기의 폰에 넣을 입고가 · 통신사가 다른 것도 물어요', () => {
  const list = L.newList();
  const text = (carrier, cost, supplier) => `일련번호\t모델명\t거래처\t통신사\t입고가\n${APPLE1}\tUIP17PR-256 실버\t${supplier}\t${carrier}\t${cost}`;
  paste(list, text('KT', '950,000', '가상거래처'));
  look(list, () => ({ ...NAMED, ...waits(11, ['model', 'cost']) }));
  const r = paste(list, text('SKT', '930,000', '시험 도매'));
  assert.equal(r.differ.length, 1);
  // 그 폰의 거래처 · 통신사는 벌써 정해져 있어서 물을 것이 아니에요
  assert.equal(L.changedText(list), `${APPLE1}이(가) 새로 붙인 글과 달라요: 입고가`);
  assert.match(texts(list, APPLE1), /새로 붙인 글: 입고가 930,000원/);
  assert.deepEqual(puts(list)[0][1].cost, 950000);
  assert.equal(L.takeChanged(list), 1);
  assert.deepEqual([puts(list)[0][1].cost, L.changedText(list)], [930000, '']);
});

test('there: 모델이 다르게 적힌 글의 입고가 · 통신사는 그 폰에 벌써 있어도 말해요. 새 값으로 바꾸면 그 폰의 것과 다르다고 하고, 넣은 뒤에도 남아요', () => {
  const seen = r => ({ ...hued(r), ...waits(11, ['model'], { carrier: 'KT', cost: 1170000 }) });
  const start = (text = '17프로 256 코스믹 오렌지', cost = '입고가 150만') => {
    const list = L.newList();
    L.defaults(list, ENV);
    paste(list, `17프로 256 실버 ${APPLE1} KT`);
    look(list, seen);
    L.addRead(list, L.readLong(`${text} ${APPLE1} SKT ${cost}`, OPT), 'paste', ENV);
    return list;
  };
  const put = list => { L.putFilled(list, L.startFill(list, ENV)[0].puts, { filled: [{ unit_id: 11, model: true }], batches: ['b1'] }, ENV); return list.tips.map(t => t.text.replace(/^.*봐 주세요\. /, '')); };
  let list = start();
  assert.equal(L.changedText(list), `${APPLE1}이(가) 새로 붙인 글과 달라요: 모델 · 통신사 · 입고가`);
  assert.match(texts(list, APPLE1), /새로 붙인 글: 모델 17프로 256 코스믹 오렌지 · 통신사 SKT · 입고가 1,500,000원/);
  L.takeChanged(list);
  look(list, seen);
  assert.match(texts(list, APPLE1), /그 폰의 통신사는 KT예요\. 글과 다르니 묶음에서 봐 주세요 \/ 그 폰의 입고가는 1,170,000원이에요\. 글\(1,500,000원\)과 다르니 묶음에서 봐 주세요/);
  assert.deepEqual(put(list), [`통신사(글은 SKT): ${APPLE1} / 입고가(글은 1,500,000원): ${APPLE1}`]);
  // 통신사만 고쳐 보낸 글도 그 폰의 것과 다르면 말해요. 그 폰의 것과 같으면 물을 것이 없어요
  for (const [first, then, text] of [['KT', 'SKT', `${APPLE1}이(가) 새로 붙인 글과 달라요: 통신사`], ['SKT', 'KT', '']]) {
    list = L.newList();
    paste(list, `17프로 256 실버 ${APPLE1} ${first}`);
    look(list, seen);
    paste(list, `17프로 256 실버 ${APPLE1} ${then}`);
    assert.equal(L.changedText(list), text, `${first} → ${then}`);
    assert.deepEqual(put(list), [`통신사(${text ? '새로 붙인 글은 SKT' : '글은 SKT'}): ${APPLE1}`]);
  }
  // 안 누르고 넣어도 남고, 앞의 값 그대로 두면 입고가를 안 넣었다고 해요
  assert.deepEqual(put(start()), [`모델(새로 붙인 글은 17프로 256 코스믹 오렌지): ${APPLE1} / 통신사(새로 붙인 글은 SKT): ${APPLE1} / 입고가(새로 붙인 글은 1,500,000원): ${APPLE1}`]);
  assert.equal(L.keepChanged(start()), 1);
  // 어느 색인지 모르는 글의 것도요. 모델을 골라도 입고가는 답할 때까지 남아요
  list = start('512 딥블루');
  assert.equal(L.changedText(list), `${APPLE1}이(가) 새로 붙인 글과 달라요: 통신사 · 입고가`);
  L.pickRow(list, row(list, APPLE1).id, { model: ORANGE }, 'row');
  assert.match(L.changedText(list), /입고가$/);
  // 그 폰의 것과 같으면 다르다고 하지 않아요
  assert.equal(L.changedText(start('17프로 256 코스믹 오렌지', '입고가 117만')), `${APPLE1}이(가) 새로 붙인 글과 달라요: 모델 · 통신사`);
});

test('filled: 넣은 줄은 목록에서 빠지고, 안 들어간 까닭마다 몇 대인지 알려 줘요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  const all = [APPLE1, APPLE2, APPLE3, 'GPTEST0003', 'GPTEST0004', 'GPTEST0005'];
  paste(list, stock(...all.map(x => `${x}\tUIP17PR-256 실버\tKT\t950,000`)));
  look(list, r => ({ ...NAMED, ...(r.number === 'GPTEST0005' ? {} : waits(all.indexOf(r.number) + 1, ALL, { batch_id: `b${all.indexOf(r.number) + 1}` })) }));
  const [{ puts: sent }] = L.startFill(list, ENV);
  const got = L.putFilled(list, sent, {
    filled: [{ unit_id: 1, model: true, carrier: true, cost: true }, { unit_id: 2, model: true, carrier: true, cost: false }], kept: [3, 4, 5], same: [3], clash: [4], batches: ['b1', 'b2'],
  });
  // 벌써 그대로 들어 있던 것(답을 못 받아 다시 눌렀을 때)은 넣은 것이에요
  assert.deepEqual(got, { done: 3, part: 1, todo: 0, kept: 1, clash: 1, blank: { model: 0, carrier: 0, cost: 0 }, batches: ['b1', 'b2', 'b3'] });
  assert.deepEqual(nums(list), ['GPTEST0003', 'GPTEST0004', 'GPTEST0005']);
  // 바코드가 다른 모델이라고 한 폰은 그 모델로 다시 권하지 않고, 모델을 고치면 다시 넣을 수 있어요
  assert.deepEqual([puts(list), L.fillsOf(list, ENV).asks], [[], 1]);
  assert.match(texts(list, 'GPTEST0003'), /그 폰의 상자 바코드나 번호가 이 모델이 아니라고 해요\. 모델을 다시 골라 주세요/);
  L.pickRow(list, row(list, 'GPTEST0003').id, { model: ORANGE }, 'row');
  assert.deepEqual(puts(list).map(([x, put]) => [x, put.model.colour]), [['GPTEST0003', '코스믹 오렌지']]);
  // 그사이 바뀐 폰만 다시 물어요
  assert.deepEqual(L.takeAsk(list, ENV).body.rows.map(r => r.number), ['GPTEST0004']);
});

test('filled: 답이 오기 전에 줄이 없어졌거나 그 폰이 벌써 [확인]됐어도 넣은 대수에 세고, 안 넣은 것은 그대로 말해요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  L.addUnits(list, [APPLE1, APPLE2, APPLE3].map(number => ({ brand: 'apple', number, name: 'UIP17PR-256 실버', carrier: 'KT', cost: 950000, note: '박스 찍힘' })), 'paste', ENV);
  look(list, r => ({ ...NAMED, ...waits([APPLE1, APPLE2, APPLE3].indexOf(r.number) + 1, ALL, { batch_id: r.number === APPLE3 ? 'b2' : 'b1' }) }));
  const [{ puts: sent }] = L.startFill(list, ENV);
  // 서버는 넣었는데 답이 늦으면, 그사이 다시 본 답은 '다 찼어요'라 [입고 완료]가 치우거나 '재고에 있어요'일 수 있어요
  L.removeRow(list, row(list, APPLE1).id);
  Object.assign(row(list, APPLE3), { look: 'wait', ask: 0 });
  look(list, () => ({ verdict: 'blocked', message: '가상1호점 재고에 이미 있어요', where: { state: 'stock', place_name: '가상1호점', in_date: '2026-12-05' } }));
  assert.equal(L.thereOf(row(list, APPLE3)), null);
  const got = L.putFilled(list, sent, { filled: [1, 2, 3].map(unit_id => ({ unit_id, model: true, carrier: true, cost: true })), kept: [], same: [], clash: [], batches: ['b1', 'b2'] });
  const note = (where, number) => `글에 적힌 것 가운데 안 넣은 것이 있어요${where}. 묶음에서 봐 주세요. 비고(박스 찍힘): ${number}`;
  assert.deepEqual([got.done, got.todo, list.rows, list.tips.map(x => [x.batch, x.text])], [3, 2, [], [['b1', note('(가상1호점)', APPLE2)], ['b2', note('', APPLE3)]]]);
});

test('filled: 글의 불량 · 비고 · 운송장과 글과 다른 통신사는, 넣은 줄이 없어져도 어느 폰의 무엇인지 묶음마다 남아요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  const all = [APPLE1, APPLE2, APPLE3, 'GPTEST0003', 'GPTEST0004', 'GPTEST0005'];
  const note = { [APPLE2]: '박스 찍힘', [APPLE3]: '박스 찍힘', GPTEST0003: '안 들어간 폰', GPTEST0004: '급' };
  L.addUnits(list, all.map(number => ({ brand: 'apple', number, name: 'UIP17PR-256 실버', carrier: 'KT', cost: 950000, defect: number === APPLE1, note: note[number] || '', tracking: number in note && number !== 'GPTEST0004' || number === APPLE1 ? '1234567890' : '' })), 'paste', ENV);
  look(list, r => ({ ...NAMED, ...waits(all.indexOf(r.number) + 1, ['model', 'cost'], { carrier: r.number === APPLE2 ? 'SKT' : 'KT', ...(['GPTEST0004', 'GPTEST0005'].includes(r.number) ? { batch_id: 'b2', place_name: '' } : {}) }) }));
  assert.match(texts(list, APPLE1), /불량 · 운송장\(1234567890\)은 묶음에서 따로 적어 주세요/);
  assert.match(texts(list, APPLE3), /비고\(박스 찍힘\) · 운송장\(1234567890\)은 묶음에서/);
  assert.match(texts(list, 'GPTEST0004'), / 비고\(급\)는 묶음에서/);
  const [{ puts: sent }] = L.startFill(list, ENV);
  const got = L.putFilled(list, sent, { filled: [1, 2, 3, 5, 6].map(unit_id => ({ unit_id, model: true, carrier: false, cost: true })), kept: [4], same: [], clash: [], batches: ['b1', 'b2'] });
  assert.equal(got.todo, 4);
  const told = [
    ['b1', `글에 적힌 것 가운데 안 넣은 것이 있어요(가상1호점). 묶음에서 봐 주세요. 불량: ${APPLE1} / 운송장(1234567890): 넣은 3대 모두 / 비고(박스 찍힘): ${APPLE2}, ${APPLE3} / 통신사(글은 KT): ${APPLE2}`],
    ['b2', '글에 적힌 것 가운데 안 넣은 것이 있어요. 묶음에서 봐 주세요. 비고(급): GPTEST0004'],
  ];
  const tips = (at = list) => L.tipsOf(at, ENV).map(t => [t.batch, t.text]);
  assert.deepEqual(tips(), told);
  assert.deepEqual(tips(L.unpack(L.pack(list, 'office:7'), 'office:7')), told, '새로 고치면 없어져요');
  // 다음 것을 다 넣은 뒤에도 남고, 지우면 없어져요
  L.removeRow(list, row(list, 'GPTEST0003').id);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  paste(list, `UIP17PR-256 실버 GPTEST0009 KT`);
  look(list);
  L.doneSend(list, L.startSends(list, ENV, uuid)[0].batch_id);
  assert.deepEqual([nums(list), tips()], [[], told]);
  L.dropBad(list, list.tips[0].id);
  assert.deepEqual(tips(), told.slice(1));
  // 묶음이 둘인데 말이 똑같아도(넣은 2대 모두) 묶음마다 하나씩이에요
  const twins = L.newList();
  L.addUnits(twins, all.slice(0, 4).map(number => ({ brand: 'apple', number, name: 'UIP17PR-256 실버', carrier: 'KT', note: '급' })), 'paste', ENV);
  look(twins, r => ({ ...NAMED, ...waits(all.indexOf(r.number) + 1, ['model'], { carrier: 'KT', batch_id: all.indexOf(r.number) < 2 ? 'b1' : 'b2' }) }));
  L.putFilled(twins, L.startFill(twins, ENV)[0].puts, { filled: [1, 2, 3, 4].map(unit_id => ({ unit_id, model: true })), batches: ['b1', 'b2'] }, ENV);
  assert.deepEqual(twins.tips.map(t => [t.batch, /비고\(급\): 넣은 2대 모두$/.test(t.text)]), [['b1', true], ['b2', true]]);
});

test('filled: 위 칸에 손으로 적은 비고 · 운송장 번호는 안 넣었다고 말하고, 칸을 비우기 전에 그 묶음의 알림으로 남겨요', () => {
  const start = (more, { batch = 'b1', hand = true } = {}) => {
    const list = L.newList();
    L.defaults(list, ENV);
    paste(list, `거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}\nUIP17PR-256 실버 ${APPLE3}\n운송장 1112223334`);
    look(list, r => ({ ...NAMED, ...({ [APPLE1]: waits(11, ALL), [APPLE2]: waits(12, ALL, { batch_id: batch }) }[r.number] || more) }));
    L.setHead(list, 'carrier', 'KT', ENV);
    if (hand) { L.setTracking(list, '5556667778'); list.head.note = '박스 눌림 확인 '; }
    return list;
  };
  const stockRow = { verdict: 'blocked', message: '이미 있어요', where: { state: 'stock' } };
  const go = (list, between = () => {}) => {
    const [{ puts: sent }] = L.startFill(list, ENV);
    between();
    const got = L.putFilled(list, sent, { filled: [11, 12].map(unit_id => ({ unit_id, model: true, carrier: true, cost: false })), batches: [] }, ENV);
    return L.ended(list) || got.top || '';
  };
  const said = list => list.tips.filter(t => /위에 적은/.test(t.text)).map(t => [t.batch, t.text]);
  const TEXT = '위에 적은 비고(박스 눌림 확인) · 운송장 번호(5556667778)는 안 넣었어요. 묶음에서 적어 주세요';
  // 재고에 있던 폰이 남은 목록과, 다 넣어서 빈 목록
  for (const drop of [false, true]) {
    const list = start(stockRow);
    if (drop) L.removeRow(list, row(list, APPLE3).id);
    assert.equal(go(list), '비고 · 운송장 번호', String(drop));
    assert.deepEqual([said(list), list.head.note, L.trackingShown(list)], [[['b1', TEXT]], '', ''], String(drop));
  }
  // 묶음이 둘이면 둘 다예요. 하나만 적었으면 그것만 말해요
  const two = start(stockRow, { batch: 'b2' });
  L.setTracking(two, '');
  assert.equal(go(two), '비고');
  assert.deepEqual(said(two), [[['b1', 'b2'], '위에 적은 비고(박스 눌림 확인)는 안 넣었어요. 묶음에서 적어 주세요']]);
  // 넣을 새 폰이 남았으면 그 폰과 같이 갈 것이고, 누른 뒤에 고쳐 적은 것은 다음 것이라 칸에 그대로 있어요
  const rest = start({});
  assert.equal(go(rest), '');
  assert.deepEqual([said(rest), rest.head.note, rest.head.tracking], [[], '박스 눌림 확인 ', '5556667778']);
  const next = start(stockRow);
  assert.equal(go(next, () => { next.head.note = '다음 것'; L.setTracking(next, '9998887776'); }), '');
  assert.deepEqual([said(next), next.head.note, next.head.tracking], [[], '다음 것', '9998887776']);
  // 손으로 안 적었으면 말할 것이 없어요. 글에 있던 운송장은 지금처럼 폰마다 남아요
  const calm = start(stockRow, { hand: false });
  assert.equal(go(calm), '');
  assert.deepEqual([said(calm), calm.tips.length], [[], 1]);
});

test('filled: 다 넣어서 목록이 비면 다음 것을 받을 수 있게 비우고, 기다리는 사이 고르거나 적은 것은 다음 것이에요', () => {
  const start = () => {
    const list = L.newList();
    L.defaults(list, ENV);
    paste(list, `거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1}\n운송장 1234567890`);
    look(list, () => ({ ...NAMED, ...waits(11, ALL) }));
    L.setHead(list, 'carrier', 'KT', ENV);
    list.head.note = '급한 것';
    return list;
  };
  const answer = { filled: [{ unit_id: 11, model: true, carrier: true, cost: false }], kept: [], same: [], clash: [], batches: ['b1'] };
  const list = start();
  L.putFilled(list, L.startFill(list, ENV)[0].puts, answer);
  L.defaults(list, ENV);
  assert.deepEqual([list.rows, list.head.carrier, list.head.note, list.head.supplier, L.trackingShown(list), list.picks], [[], '', '', { id: 1 }, '', {}]);
  const next = start();
  const [{ puts: sent }] = L.startFill(next, ENV);
  L.setHead(next, 'carrier', 'SKT', ENV);
  L.putFilled(next, sent, answer);
  assert.deepEqual([next.rows, next.head.carrier, next.head.note], [[], 'SKT', '']);
  // 답을 기다리는 [입고 완료]가 있으면 그때 정한 것이 그대로예요
  const both = start();
  shoot(both, APPLE2);
  look(both);
  const [s] = L.startSends(both, ENV, uuid);
  const was = JSON.stringify(both.was);
  L.putFilled(both, L.startFill(both, ENV)[0].puts, answer);
  assert.deepEqual([nums(both), JSON.stringify(both.was) === was], [[APPLE2], true]);
  L.doneSend(both, s.batch_id);
  assert.deepEqual([both.rows, both.head.carrier], [[], '']);
});

test('filled: 1000대도 500대씩 나눠 보내고, 60자가 넘는 글은 이름만 넣어요', () => {
  const list = L.newList();
  L.addUnits(list, Array.from({ length: 502 }, (_, i) => ({ brand: 'samsung', number: String(1000000 + i), name: i ? 'SM-S942N 블랙' : `SM-S942N 블랙 ${'가'.repeat(60)}`, carrier: 'KT' })), 'paste', ENV);
  for (let i = 0; i < 2; i += 1) look(list, r => ({ model: S26, how: 'name', ...waits(Number(r.number), ALL) }));
  const got = bodies(list);
  assert.deepEqual(got.map(x => x.length), [500, 2]);
  assert.deepEqual(got[0].slice(0, 2).map(r => [r.unit_id, r.model_id, r.name]), [[1000000, 9, undefined], [1000001, 9, 'SM-S942N 블랙']]);
});

test('there: 고친 글의 모델은 모델이 벌써 붙은 확인 대기의 폰에도 말해요. 새 값으로 바꾸면 처음부터 그 글을 붙인 것과 똑같아요', () => {
  const WARN = '그 폰에 붙은 모델은 UIP17PR-256 (아이폰 17 프로 256G) · 실버예요. 글과 달라서 여기서는 안 넣어요';
  // APPLE1은 모델이 비었고, APPLE2에는 실버가 붙어 있어요
  const seen = r => ({ ...hued(r), ...(r.number === APPLE1 ? waits(11, ALL) : waits(12, ['carrier', 'cost'], { warn: /실버/.test(r.name) ? null : WARN })) });
  const list = L.newList();
  paste(list, `UIP17PR-256 실버 ${APPLE1} KT\nUIP17PR-256 실버 ${APPLE2} KT`);
  look(list, seen);
  // 앞의 글은 그 폰과 같은데 고친 글이 달라요
  const r = paste(list, `UIP17PR-256 코스믹 오렌지 ${APPLE1} KT\nUIP17PR-256 코스믹 오렌지 ${APPLE2} KT`);
  assert.deepEqual([r.differ.length, L.changedText(list)], [2, '이미 있는 2대가 새로 붙인 글과 달라요: 모델']);
  for (const x of [APPLE1, APPLE2]) assert.match(texts(list, x), /새로 붙인 글: 모델 UIP17PR-256 코스믹 오렌지/);
  assert.deepEqual(puts(list), [[APPLE1, { model: SILVER, carrier: 'KT' }], [APPLE2, { carrier: 'KT' }]]);
  // 그 폰을 다 채웠어도 아직 안 정한 것이라 [입고 완료] 뒤에 안 치워요
  const full = L.unpack(L.pack(list, 'a'), 'a');
  L.lookAll(full);
  look(full, x => ({ ...hued(x), ...waits(12, []) }));
  assert.deepEqual([L.sweep(full, ENV), nums(full)], [[], [APPLE1, APPLE2]]);
  L.keepChanged(full);
  assert.equal(L.sweep(full, ENV).length, 2);
  assert.equal(L.takeChanged(list), 2);
  assert.deepEqual(puts(list), [], '답이 오기 전에 앞의 모델을 넣으려고 해요');
  look(list, seen);
  assert.deepEqual([puts(list), L.changedText(list), texts(list, APPLE2).includes(WARN)], [[[APPLE1, { model: ORANGE, carrier: 'KT' }]], '', true]);
  // 앞의 글이 틀려서 못 넣던 폰은 맞게 고친 글로 풀려요. 같이 고친 통신사 · 입고가도 말없이 앞의 값으로 안 들어가요
  const late = L.newList();
  paste(late, stock(`${APPLE2}\tUIP17PR-256 코스믹 오렌지\tSKT\t950,000`));
  look(late, seen);
  assert.deepEqual([puts(late), texts(late, APPLE2)], [[], `가상1호점 확인 대기에 이미 있어요(12/5 입고) / ${WARN}`]);
  assert.equal(paste(late, stock(`${APPLE2}\tUIP17PR-256 실버\tKT\t930,000`)).differ.length, 1);
  assert.equal(L.changedText(late), `${APPLE2}이(가) 새로 붙인 글과 달라요: 모델 · 통신사 · 입고가`);
  assert.equal(texts(late, APPLE2), `가상1호점 확인 대기에 이미 있어요(12/5 입고) / ${WARN} / 새로 붙인 글: 모델 UIP17PR-256 실버 · 통신사 KT · 입고가 930,000원`);
  L.takeChanged(late);
  look(late, seen);
  assert.deepEqual([puts(late), L.changedText(late), texts(late, APPLE2).includes(WARN)], [[[APPLE2, { carrier: 'KT', cost: 930000 }]], '', false]);
});

test('sweep: 넣을 것이 있거나 다시 보는 중인 확인 대기의 폰은 [입고 완료] 뒤에도 안 치워요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  paste(list, stock(`${APPLE1}\tUIP17PR-256 실버\tKT\t950,000`, `${APPLE2}\tUIP17PR-256 실버\tKT\t950,000`, `${APPLE3}\t퀀텀9 실버\tKT\t950,000`));
  look(list, r => ({ [APPLE1]: { ...NAMED, ...waits(11, ALL) }, [APPLE2]: { ...NAMED, ...waits(12, []) }, [APPLE3]: waits(13, ALL) })[r.number]);
  assert.deepEqual(L.sweep(list, ENV).map(x => x.number), [APPLE2]);
  assert.deepEqual(nums(list), [APPLE1, APPLE3]);
  // 글이 그 폰과 다르다고 한 줄은 아직 안 봤을 수 있어서 남겨요
  const odd = L.newList();
  paste(odd, stock(...[APPLE1, APPLE2, APPLE3].map(x => `${x}\tUIP17PR-256 실버\tKT\t950,000`)));
  look(odd, r => ({ ...NAMED, ...waits(11, r.number === APPLE1 ? ALL : [], { [APPLE1]: { warn: '글과 달라요' }, [APPLE2]: { carrier: 'SKT' }, [APPLE3]: { carrier: 'KT' } }[r.number]) }));
  assert.deepEqual([L.sweep(odd, ENV).map(x => x.number), nums(odd)], [[APPLE3], [APPLE1, APPLE2]]);
  // 넣다가 막힌 것이 확인 대기에 있으면, 무엇이 비었는지 다시 물어요(개통실 · 관리자)
  const late = L.newList();
  L.setHead(late, 'supplier', { id: 1 }, ENV);
  paste(late, stock(`${APPLE1}\tUIP17PR-256 실버\tKT\t950,000`));
  look(late, () => NAMED);
  const [s] = L.startSends(late, ENV, uuid);
  const { where, ...unit } = waits(11, ALL);
  L.refuseSend(late, s.batch_id, { status: 409, code: 'batch_blocked', units: [{ brand: 'apple', number: APPLE1, ...unit, where: { state: 'pending' } }] }, ENV);
  assert.deepEqual([L.sweep(late, ENV), L.tally(late).send], [[], 0]);
  look(late, () => ({ ...NAMED, ...unit, where }));
  assert.deepEqual(puts(late).map(([x]) => x), [APPLE1]);
});

test('left: 아직 안 넣은 확인 대기의 폰도 안 넣은 것으로 세요', () => {
  const list = L.newList();
  paste(list, stock(`${APPLE1}\tUIP17PR-256 실버\tKT\t950,000`, `${APPLE2}\tUIP17PR-256 실버\tKT\t950,000`, `${APPLE3}\t퀀텀9 실버\tKT\t950,000`));
  look(list, r => ({ [APPLE1]: { ...NAMED, ...waits(11, ALL) }, [APPLE2]: { ...NAMED, ...waits(12, []) }, [APPLE3]: waits(13, ALL) })[r.number]);
  assert.deepEqual(L.leftOf(list, []), { n: 2, sent: 0 });
  // 새로 고쳐도 그대로예요
  const kept = L.unpack(L.pack(list, 'office:7'), 'office:7');
  assert.deepEqual([L.leftOf(kept, []), puts(kept)], [{ n: 2, sent: 0 }, puts(list)]);
});

// ───────── 적어 둔 목록 ─────────

test('keep: 적어 둔 목록은 그 사람만 이어 쓰고, 보내던 것은 답을 못 받은 것으로 열려요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  paste(list, `UIP17PR-256 실버 ${APPLE1}`);
  paste(list, '거래처: 시험 도매\nSM-S942N 블랙 1234567 KT\nUIP17PR-256 실버 GPTEST001');
  look(list, r => (r.brand === 'apple' ? { model: SILVER, how: 'name' } : {}));
  const [a, b] = L.startSends(list, ENV, uuid);
  L.goSend(list, a.batch_id);
  shoot(list, APPLE3);
  L.takeAsk(list);
  const text = L.pack(list, 'office:김가상');
  assert.equal(L.unpack(text, 'office:이가상'), null);
  assert.equal(L.unpack(text, 'staff:김가상'), null);
  const back = L.unpack(text, 'office:김가상');
  assert.deepEqual(nums(back), [APPLE1, '1234567', APPLE3]);
  assert.deepEqual(back.sends.map(s => [s.batch_id, s.state]), [[a.batch_id, 'unsure']], '보내지 않은 묶음이 남았어요');
  assert.deepEqual(back.rows.map(r => r.send), [a.batch_id, null, null]);
  assert.equal(JSON.stringify(back.sends[0].body), JSON.stringify(a.body));
  assert.deepEqual(back.bad.map(x => x.why), ['length']);
  assert.deepEqual(L.takeAsk(back).body.rows.map(r => r.number), [APPLE3], '보는 중이던 줄을 다시 묻지 않아요');
  assert.notEqual(b.batch_id, a.batch_id);
});

test('keep: 아직 안 보낸 묶음은 새로 고치면 풀리고, 손으로 적은 운송장 · 비고도 돌아와요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  paste(list, `거래처: 가상거래처\n아이폰 17 ${APPLE1} SKT`);
  paste(list, `거래처: 시험 도매\n아이폰 17 ${APPLE2} SKT`);
  L.setTracking(list, '1112223334');
  list.head.note = '상자 두 개';
  const [first] = L.startSends(list, ENV, uuid);
  L.goSend(list, first.batch_id);
  const back = L.unpack(L.pack(list, 'office:김가상'), 'office:김가상');
  assert.deepEqual(back.sends.map(s => [s.batch_id, s.state]), [[first.batch_id, 'unsure']]);
  assert.deepEqual(back.rows.map(r => r.send), [first.batch_id, null]);
  assert.deepEqual([L.trackingShown(back), back.head.note], ['1112223334', '상자 두 개']);
});

test('keep: 망가진 글이나 다른 판은 버리고 새로 시작해요', () => {
  for (const t of [null, '', '{', '[]', 'null', '{"v":1,"who":"a"}', '{"v":99,"who":"a","list":{"rows":[]}}', '{"v":1,"who":"a","list":{"v":1,"rows":[{"id":1}]}}', '{"v":1,"who":"a","list":{"v":1,"rows":"x"}}', '{"v":1,"who":"a","list":{"v":1,"rows":[{"id":1}],"bad":[],"tips":[],"rebind":[],"sends":[],"head":{},"picks":{}}}']) assert.equal(L.unpack(t, 'a'), null, String(t));
});

test('keep: 주민번호를 점 · 밑줄 · 빗금으로 끊어 적은 줄도 적어 두지 않아요', () => {
  for (const gap of ['.', '_', '/', '~', '\u00B7', '\u3161', ' . ', '--', '-', ' ']) for (const born of ['900101', '19900101']) {
    const no = `${born}${gap}1234567`, text = `UIP17PR-256 실버 ${APPLE1}\nS26 256 블랙 76543 김가상 ${no}`;
    const list = L.newList();
    L.addRead(list, L.readLong(text, {}), 'paste', ENV);
    // 자릿수가 틀린 번호는 못 읽은 줄로 글 그대로 보여요. 다시 열 때 남아 있으면 안 돼요
    for (const kept of [JSON.stringify(L.keepable(text, false)), L.pack(list, 'gaeti')]) assert.ok(kept.includes(APPLE1) && !kept.includes('1234567') && !kept.includes(born), `${no} ${kept}`);
    // 못 읽은 줄의 글이 가려지지 않은 채 와도 적어 두지 않아요
    list.bad = [{ line: 1, text: `김가상 ${no}`, why: 'length' }, { line: 2, text: '76543', why: 'length' }];
    assert.deepEqual(JSON.parse(L.pack(list, 'gaeti')).list.bad.map(b => b.text), ['76543'], no);
  }
});

test('keep: 비고 칸 안에서 줄이 바뀌어 읽개가 못 지운 주민번호 · 전화도 적어 두지 않아요. 비고 칸의 글을 따로 가진 곳도 같아요', () => {
  for (const [cell, left] of [['900101\n1234567 급함', '1234567'], ['010\n1234-5678 급함', '5678']]) {
    const text = `모델명\t일련번호\t비고\nUIP17PR-256 실버\t${APPLE1}\t"${cell}"`;
    const list = L.newList();
    L.addRead(list, L.readLong(text, {}), 'paste', ENV);
    for (const kept of [JSON.stringify(L.keepable(text, true)), L.pack(list, 'gaeti')]) assert.ok(kept.includes(APPLE1) && kept.includes('급함') && !kept.includes(left), kept);
  }
});

test('keep: 목록을 받기 전에 붙인 글에 폰이 없으면 손님 줄일 수 있어서 아무것도 안 적어 둬요', () => {
  assert.equal(L.keepable('이름\t모델명\t일련번호\n김가상\tUIP17PR-256 실버\t', false), null);
  assert.equal(L.keepable('김가상 900101-1234567 010-1234-5678', false), null);
  assert.deepEqual(L.keepable(`UIP17PR-256 실버 ${APPLE1}`, false).rows.map(r => r.number), [APPLE1]);
});

test('clear: 비워도 답을 기다리는 줄은 남고, 되돌릴 수 있어요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  L.setHead(list, 'supplier', { id: 1 }, ENV);
  shoot(list, APPLE1);
  look(list);
  const [s] = L.startSends(list, ENV, uuid);
  L.goSend(list, s.batch_id);
  L.doubtSend(list, s.batch_id);
  paste(list, `UIP17PR-256 실버 ${APPLE2}\nUIP17PR-256 실버 GPTEST001\n운송장 1234 5678 9012`);
  const before = L.clearAll(list, ENV);
  assert.deepEqual(nums(list), [APPLE1]);
  assert.deepEqual([list.bad.length, L.trackingShown(list)], [0, '']);
  L.undo(list, before);
  assert.deepEqual(nums(list), [APPLE1, APPLE2]);
  assert.deepEqual([list.bad.length, L.trackingShown(list)], [1, '123456789012']);
});

test('remove: 뺀 줄은 제자리로 되돌릴 수 있어요', () => {
  const list = L.newList();
  paste(list, `${APPLE1}\n${APPLE2}\n${APPLE3}`);
  const gone = L.removeRow(list, row(list, APPLE2).id);
  assert.deepEqual(nums(list), [APPLE1, APPLE3]);
  L.undo(list, gone);
  assert.deepEqual(nums(list), [APPLE1, APPLE2, APPLE3]);
  // 그사이 같은 번호를 또 찍었으면 두 번 들어가지 않아요
  const again = L.removeRow(list, row(list, APPLE2).id);
  shoot(list, APPLE2);
  L.undo(list, again);
  assert.deepEqual(nums(list), [APPLE1, APPLE3, APPLE2]);
});

test('undo: 붙이기를 되돌리면 넣은 줄 · 채운 칸 · 위 칸 · 못 읽은 줄 · 알림이 앞으로 돌아가고, 그 뒤에 한 것은 그대로예요', () => {
  const env = { ...ENV, last: { supplier_id: 1, carrier: 'SKT' } };
  const all = list => JSON.stringify([list.rows.map(({ look, ask, seen, ...r }) => r), list.head, list.bad, list.tips, list.scans]);
  const text = `거래처: 시험 도매\n매장: 가상2호점\n총 9대\nUIP17PR-256 실버 ${APPLE1} KT\nUIP17PR-256 실버 ${APPLE2} KT\nUIP17PR-256 실버 GPTEST001\n운송장 1234 5678 9012`;
  const made = () => {
    const list = L.newList();
    L.defaults(list, env);
    for (const x of [APPLE1, EAN, '1234567']) shoot(list, x, env);
    look(list);
    return list;
  };
  const list = made();
  const before = all(list);
  const { out, token } = L.track(list, () => paste(list, text, env));
  assert.deepEqual([out.added.length, out.filled.length, list.bad.length, list.tips.length, list.head.supplier, list.head.place, L.trackingShown(list)], [1, 1, 1, 1, { id: 2 }, 2, '123456789012']);
  look(list);
  L.undo(list, token);
  assert.equal(all(list), before);
  assert.deepEqual(L.takeAsk(list).body.rows.map(r => [r.number, r.name]), [[APPLE1, null]], '글이 없어진 줄을 다시 묻지 않았어요');
  // 그 뒤에 찍은 것과 손으로 바꾼 칸은 남아요
  const b = made();
  const t = L.track(b, () => paste(b, text, env)).token;
  shoot(b, APPLE3, env);
  L.setRow(b, row(b, APPLE1).id, 'carrier', 'LG U+');
  L.setHead(b, 'supplier', { id: 1 }, env);
  paste(b, 'UIP17PR-256 실버 GPTEST003', env);
  L.undo(b, t);
  assert.deepEqual([nums(b), row(b, APPLE1).name, row(b, APPLE1).carrier], [[APPLE1, '1234567', APPLE3], '', 'LG U+']);
  assert.deepEqual([b.head.supplier, b.head.supplierSure, b.head.place, b.head.placeSure], [{ id: 1 }, true, 1, false]);
  assert.deepEqual(b.bad.map(x => x.text), ['UIP17PR-256 실버 GPTEST003']);
  // 보낸 줄은 안 빼요
  const c = made();
  const u = L.track(c, () => paste(c, text, env)).token;
  c.rows.forEach(r => { r.carrier = 'KT'; });
  L.startSends(c, env, uuid);
  L.undo(c, u);
  assert.deepEqual(nums(c), [APPLE1, '1234567', APPLE2]);
  // 지운 줄도 제자리로 와요
  const d = made();
  paste(d, `UIP17PR-256 실버 GPTEST001\nUIP17PR-256 실버 GPTEST002X\nUIP17PR-256 실버 GPTEST003`, env);
  const was = d.bad.map(x => x.text);
  const v = L.track(d, () => L.dropBad(d, d.bad[1].id)).token;
  assert.equal(d.bad.length, was.length - 1);
  L.undo(d, v);
  assert.deepEqual(d.bad.map(x => x.text), was);
});

test('undo: 이름으로 갈래를 모르는 모델을 고정하고 다른 갈래의 번호를 잘못 붙였으면, 되돌린 뒤에는 제 번호에 붙어요', () => {
  const id = (list, x) => (L.modelOf(list, row(list, x)) || { model: {} }).model.model_id;
  const odd = model_id => ({ model: { model_id, model_name: `예시폰${model_id} 256G`, pet_name: null, colour: '블랙', capacity: null } });
  const made = () => {
    const list = L.newList();
    L.setPin(list, odd(40));
    const { token } = L.track(list, () => paste(list, '1234567'));
    assert.equal(id(list, '1234567'), 40);
    return [list, token];
  };
  const [list, token] = made();
  L.undo(list, token);
  paste(list, APPLE1);
  look(list);
  assert.deepEqual([id(list, APPLE1), texts(list, APPLE1)], [40, '']);
  shoot(list, '7654321');
  assert.equal(id(list, '7654321'), undefined, '아이폰에 붙인 모델이 갤럭시 번호에도 붙었어요');
  // 그사이 같은 갈래의 번호에 또 붙었으면 그 갈래 그대로예요
  const [more, first] = made();
  shoot(more, '7654321');
  L.undo(more, first);
  shoot(more, APPLE1);
  assert.deepEqual([id(more, '7654321'), id(more, APPLE1)], [40, undefined]);
  // 그사이 다른 모델을 고정했으면 그 고정은 안 건드려요
  const [other, old] = made();
  L.setPin(other, odd(41), 'samsung');
  L.undo(other, old);
  shoot(other, APPLE1);
  assert.equal(id(other, APPLE1), undefined);
});

test('undo: 거래처를 고른 것을 되돌려도, 그 뒤에 손으로 고른 거래처는 여전히 손으로 고른 것이라 다음 대화가 말없이 못 바꿔요', () => {
  const list = L.newList();
  const { token } = L.track(list, () => L.setHead(list, 'supplier', { id: 1 }, ENV));
  L.setHead(list, 'supplier', { name: '새가게' }, ENV);
  L.undo(list, token);
  assert.deepEqual([list.head.supplier, list.head.supplierSure, list.head.supplierHand], [{ name: '새가게' }, true, true]);
  const out = paste(list, talk('시험 도매 김가상', 'S26 256 블랙 1234567'));
  assert.deepEqual([suppliersOf(list), out.differ.length, L.changedText(list)], [[{ name: '새가게' }], 1, '1대는 거래처가 카톡 보낸 사람(시험 도매)과 달라요']);
  // 그 뒤에 안 바꿨으면 고르기 앞으로 돌아가요
  const back = L.newList();
  L.undo(back, L.track(back, () => L.setHead(back, 'supplier', { id: 1 }, ENV)).token);
  assert.deepEqual([paste(back, talk('시험 도매 김가상', 'S26 256 블랙 1234567')).differ, suppliersOf(back)], [[], [{ id: 2 }]]);
});

test('undo: 되돌리면 찍던 차례도 돌아와서, 이어 찍는 것이 앞의 것과 짝이 돼요', () => {
  // 상품 바코드를 먼저 찍고 번호를 이어 찍다가, 엉뚱한 글을 붙였어요
  const list = L.newList();
  play(list, 'A 1');
  const { token } = L.track(list, () => paste(list, `UIP17PR-256 실버 ${APPLE1}`));
  L.undo(list, token);
  play(list, '2');
  assert.equal(mates(list), '1A 2A');
  // 뺀 사이에 찍은 상품 바코드는 되돌린 번호에 붙어요
  const b = L.newList();
  play(b, '1 A 2');
  const gone = L.removeRow(b, row(b, no(2)).id);
  play(b, 'B');
  L.undo(b, gone);
  assert.equal(mates(b), '1A 2B');
});

test('undo: 보는 중에 뺐거나 비웠던 줄은 되돌리면 다시 물어요(그사이 온 답은 버려졌어요)', () => {
  for (const drop of [list => L.removeRow(list, list.rows[0].id), l => L.clearAll(l, ENV)]) {
    const list = L.newList();
    paste(list, `${APPLE1}\n${APPLE2}`);
    const ask = L.takeAsk(list);
    const gone = drop(list);
    L.putSeen(list, ask, { rows: ask.body.rows.map(r => ({ brand: r.brand, number: r.number, verdict: 'new' })) });
    L.undo(list, gone);
    const again = L.takeAsk(list);
    assert.ok(again && again.body.rows.some(r => r.number === APPLE1), '되돌린 줄을 다시 묻지 않아서 늘 보는 중이에요');
  }
});

test('after: 다 넣은 뒤에는 거래처 · 통신사 · 받은 방법을 지난번 것으로 남겨요', () => {
  const list = L.newList();
  L.defaults(list, ENV);
  L.setHead(list, 'supplier', { id: 2 }, ENV);
  L.setHead(list, 'carrier', 'KT', ENV);
  list.head.method = 'quick';
  L.setTracking(list, '123456789012');
  list.head.note = '오전';
  shoot(list, APPLE1); shoot(list, EAN2);
  look(list);
  const [s] = L.startSends(list, ENV, uuid);
  assert.deepEqual(L.lastOf(s), { batch_id: s.batch_id, supplier_id: 2, carrier: 'KT', method: 'quick' });
  // '모름'이나 섞인 것은 남기지 않아요(다음 것이 말없이 모름이 되지 않게)
  for (const units of [[{ carrier: 'unknown' }], [{ carrier: 'KT' }, { carrier: 'SKT' }]]) assert.equal(L.lastOf({ body: { ...s.body, units } }).carrier, null);
  L.doneSend(list, s.batch_id);
  assert.deepEqual([list.head.supplier, list.head.supplierSure, list.head.method, list.head.note, L.trackingShown(list)], [{ id: 2 }, false, 'quick', '', '']);
  // 매장은 지난번 것이 아니라 다시 처음 값이에요(다른 매장으로 보낸 뒤 모르고 이어 넣지 않게)
  assert.equal(list.head.place, null);
  L.defaults(list, ENV);
  assert.equal(list.head.place, ENV.default_place_id);
  // 새 목록은 짝짓기도 처음부터예요
  shoot(list, APPLE2);
  assert.equal(list.rows[0].gtin, null);
});
