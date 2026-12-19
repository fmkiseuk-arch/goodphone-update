// 판매 ④ 계획 B Task 4: [상담] 단가표 칸의 순수 부분(price-box.js). 값은 모두 지어낸 것이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stateFor, reqOf, whyText, totalText, savedText, PB_MSG, devOf, boxInput } from '../price-box.js';

const ADDONS = [
  { car: 'SK', name: '가상부가1', add: 50000 },
  { car: 'SK', name: '가상부가2', add: 20000 },
  { car: 'KT', name: '가상부가1', add: 30000 },
];
const ROWS = [
  { row: 6, name: '가상폰 A', head: '가상 기준', cond: '가상요금제 (109,000)', fee: 109000 },
  { row: 20, name: '가상폰 A', head: '가상 중가', cond: '가상요금제M (69,000)', fee: 69000 },
];
const input = o => ({
  mode: 'm', car: 'SK', typ: '이동', dev: { name: '가상폰 A', cap: '', minCap: true }, planFee: 69000,
  consultAdds: ['가상부가1'], hasIns: false, ...o,
});

test('state_first_pick: 요금제 월정액이 같은 줄 · 상담 부가와 이어진 체크', () => {
  const s = stateFor(null, input(), '서울', ROWS, ADDONS);
  assert.equal(s.row, 20);
  assert.deepEqual(s.joined, { 가상부가1: true, 가상부가2: false });
  assert.deepEqual(s.conds, []);
});

test('reset_on_device_change: 단말·통신사·유형이 바뀌면 줄·부가·조건을 처음 값으로', () => {
  let s = stateFor(null, input(), '서울', ROWS, ADDONS);
  s = { ...s, row: 6, rowHand: true, joined: { 가상부가1: false, 가상부가2: true }, joinHand: true, conds: ['할부'] };
  // 같은 단말 · 요금제만 바뀜: 손으로 고른 줄·체크는 그대로.
  const same = stateFor(s, input({ planFee: 109000, consultAdds: [] }), '서울', ROWS, ADDONS);
  assert.equal(same.row, 6);
  assert.deepEqual(same.joined, { 가상부가1: false, 가상부가2: true });
  assert.deepEqual(same.conds, ['할부']);
  for (const o of [{ dev: { name: '가상폰 B', cap: '', minCap: true } }, { car: 'KT' }, { typ: '기변' }]) {
    const t = stateFor(s, input(o), '서울', ROWS, ADDONS);
    assert.equal(t.rowHand, false);
    assert.equal(t.joinHand, false);
    assert.deepEqual(t.conds, [], JSON.stringify(o));
  }
});

test('state_plan_change_repicks_unhand_row', () => {
  const s = stateFor(null, input(), '서울', ROWS, ADDONS);
  assert.equal(stateFor(s, input({ planFee: 109000 }), '서울', ROWS, ADDONS).row, 6);
  // 상담 부가가 바뀌면 손대지 않은 체크는 따라가요.
  assert.deepEqual(stateFor(s, input({ consultAdds: ['가상부가2'] }), '서울', ROWS, ADDONS).joined, { 가상부가1: false, 가상부가2: true });
});

test('state_region_change_resets_row_and_addons_keeps_conds', () => {
  let s = stateFor(null, input(), '서울', ROWS, ADDONS);
  s = { ...s, row: 6, rowHand: true, joinHand: true, joined: {}, conds: ['할부'] };
  const t = stateFor(s, input(), '충청', [ROWS[0]], ADDONS);
  assert.equal(t.region, '충청');
  assert.equal(t.row, 6);
  assert.equal(t.rowHand, false);
  assert.deepEqual(t.joined, { 가상부가1: true, 가상부가2: false });
  assert.deepEqual(t.conds, ['할부']);
});

test('state_no_rows: 줄이 없으면 row null', () => {
  assert.equal(stateFor(null, input(), '서울', [], ADDONS).row, null);
});

test('req_of: 접수에 보낼 고른 값(서버 모양)', () => {
  const s = { ...stateFor(null, input(), '서울', ROWS, ADDONS), conds: ['할부'] };
  assert.deepEqual(reqOf(s, 3, input(), ADDONS), {
    table_id: 3, region: '서울', car: 'SK', typ: 'mnp', row: 20, unjoined: ['가상부가2'], conds: ['할부'], plan_fee: 69000,
  });
  assert.equal(reqOf({ ...s, row: null }, 3, input(), ADDONS), null);
  assert.equal(reqOf(s, 3, input({ typ: '단품' }), ADDONS), null);
  assert.equal(reqOf(s, 0, input(), ADDONS), null);
  assert.equal(reqOf(null, 3, input(), ADDONS), null);
});

test('why_text · total_text · saved_text', () => {
  assert.equal(whyText('없음', 'mnp'), '단가표에 재고없음으로 적혀 있어요');
  assert.equal(whyText('문의', 'mnp'), '단가표에 문의로 적혀 있어요');
  assert.equal(whyText('가격 없음', 'new'), PB_MSG.NO_NEW);
  assert.equal(whyText('가격 없음', 'chg'), '단가표에 이 가격이 없어요');
  assert.deepEqual(totalText(-50000), { value: '-5만', back: '손님에게 돌려줄 금액 50,000원' });
  assert.deepEqual(totalText(130000), { value: '13만', back: '' });
  assert.deepEqual(totalText(0), { value: '0원', back: '' });
  // 2026-12-18 15:00 UTC = 12월 19일 0시(KST).
  assert.equal(savedText(Date.UTC(2026, 11, 18, 15, 0)), '12월 19일 저장');
  assert.equal(savedText(Date.UTC(2026, 11, 18, 14, 59)), '12월 18일 저장');
});

test('dev_of: 같은 무리에서 가장 작은 용량인지', () => {
  const list = [
    { code: 'a1', fam: '가상폰 A', cap: '256GB' },
    { code: 'a2', fam: '가상폰 A', cap: '512GB' },
    { code: 'a3', fam: '가상폰 A', cap: '1TB' },
    { code: 'b1', fam: '가상폰 B', cap: '128GB' },
  ];
  assert.deepEqual(devOf({ code: 'a1', name: '가상폰 A 256GB', fam: '가상폰 A', cap: '256GB' }, list),
    { name: '가상폰 A 256GB', cap: '256GB', minCap: true });
  assert.equal(devOf({ code: 'a2', name: '가상폰 A 512GB', fam: '가상폰 A', cap: '512GB' }, list).minCap, false);
  assert.equal(devOf({ code: 'a3', name: '가상폰 A 1TB', fam: '가상폰 A', cap: '1TB' }, list).minCap, false);
  // 용량이 없는 이름 · 목록이 없을 때는 가장 작은 용량으로 봐요.
  assert.equal(devOf({ code: 'c1', name: '가상폰 C', fam: '가상폰 C', cap: '' }, list).minCap, true);
  assert.equal(devOf({ code: 'a2', name: '가상폰 A 512GB', fam: '가상폰 A', cap: '512GB' }, null).minCap, true);
});

test('box_input: 모바일 견적만 칸 입력이 돼요', () => {
  const dev = { code: 'a1', name: '가상폰 A 256GB', fam: '가상폰 A', cap: '256GB' };
  const D = { car: { SKT: { list: [dev, { code: 'a2', fam: '가상폰 A', cap: '512GB' }] } } };
  const S = { mode: 'm', car: 'SKT', a1: '가상부가1', a2: '', a3: ' 가상부가3 ', ins: '가상보험' };
  const Q = { carName: 'SK', typ: '이동', dev, pl: ['p1', '가상요금제', 69000] };
  assert.deepEqual(boxInput(D, S, Q), {
    mode: 'm', car: 'SK', typ: '이동', dev: { name: '가상폰 A 256GB', cap: '256GB', minCap: true }, planFee: 69000,
    consultAdds: ['가상부가1', '가상부가3'], hasIns: true,
  });
  assert.equal(boxInput(D, { ...S, ins: '' }, Q).hasIns, false);
  // 견적이 없으면 모드만(칸은 숨고 판은 미리 받아요). 세컨 · 유선은 모드만.
  assert.deepEqual(boxInput(D, S, null), { mode: 'm' });
  assert.deepEqual(boxInput(D, { ...S, mode: 's' }, Q), { mode: 's' });
  assert.deepEqual(boxInput(D, { ...S, mode: 'w' }, null), { mode: 'w' });
  assert.deepEqual(boxInput(D, null, null), { mode: '' });
});
