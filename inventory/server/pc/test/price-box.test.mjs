// 판매 ④ 계획 B Task 4: [상담] 단가표 칸의 순수 부분(price-box.js). 값은 모두 지어낸 것이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  stateFor, reqOf, whyText, totalText, savedText, PB_MSG, devOf, boxInput, sumLines, priceFacts, storeRegionOf, paidOf, rowLabels,
  boxNotes, tableDays, oldText,
} from '../price-box.js';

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

// 점검 CONSULT-11: 상담 요금제 · 부가와 단가표 칸에서 고른 조건 · 체크가 어긋나면 알림 줄(경고만, 막지 않아요).
const LOW = '상담 요금제(월 69,000원)가 조건 요금제(월 109,000원)보다 낮아요';
const FALLBACK = '요금제에 맞는 조건이 없어 맨 위 조건을 보여요. 조건을 확인해 주세요';

test('box_notes_plan_below_cond: 상담 요금제가 고른 조건 요금제보다 낮으면 한 줄', () => {
  // 손으로 높은 요금제 조건(109,000)을 골랐는데 상담 요금제는 69,000.
  const hand = { ...stateFor(null, input(), '서울', ROWS, ADDONS), row: 6, rowHand: true };
  assert.deepEqual(boxNotes(input(), ROWS[0], ROWS, hand, ADDONS), [LOW]);
  // 줄이 하나뿐이어도(조건 고르기 없음) 낮으면 알려요.
  const one = stateFor(null, input(), '서울', [ROWS[0]], ADDONS);
  assert.deepEqual(boxNotes(input(), ROWS[0], [ROWS[0]], one, ADDONS), [LOW]);
});

test('box_notes_none: 요금제가 같거나 높을 때 · 조건 월정액을 모를 때는 알림이 없어요', () => {
  const s = stateFor(null, input(), '서울', ROWS, ADDONS);
  assert.deepEqual(boxNotes(input(), ROWS[1], ROWS, s, ADDONS), [], '같은 월정액');
  const up = { ...s, row: 20, rowHand: true };
  assert.deepEqual(boxNotes(input({ planFee: 89000 }), ROWS[1], ROWS, up, ADDONS), [], '상담 요금제가 더 높음');
  const noFee = [{ ...ROWS[0], fee: null }];
  assert.deepEqual(boxNotes(input(), noFee[0], noFee, stateFor(null, input(), '서울', noFee, ADDONS), ADDONS), [], '조건 월정액 모름');
  // 줄 · 상태가 없으면(계산 전) 빈 목록.
  assert.deepEqual(boxNotes(input(), null, [], null, ADDONS), []);
  assert.deepEqual(boxNotes(null, ROWS[0], ROWS, s, ADDONS), []);
});

test('box_notes_fallback: 맞는 조건이 없어 맨 위 줄을 저절로 골랐으면 한 줄(손으로 골랐으면 없음)', () => {
  // 상담 요금제 89,000: 맞는 조건이 없어 맨 위(109,000) → 저절로 고름 알림 + 요금제가 낮다는 알림.
  const s = stateFor(null, input({ planFee: 89000 }), '서울', ROWS, ADDONS);
  assert.equal(s.row, 6);
  assert.deepEqual(boxNotes(input({ planFee: 89000 }), ROWS[0], ROWS, s, ADDONS),
    [FALLBACK, '상담 요금제(월 89,000원)가 조건 요금제(월 109,000원)보다 낮아요']);
  // 상담 요금제가 더 높아도(130,000) 저절로 맨 위를 골랐다는 것은 알려요.
  const hi = stateFor(null, input({ planFee: 130000 }), '서울', ROWS, ADDONS);
  assert.deepEqual(boxNotes(input({ planFee: 130000 }), ROWS[0], ROWS, hi, ADDONS), [FALLBACK]);
  // 손으로 고른 줄은 저절로 고른 것이 아니에요.
  const hand = { ...s, row: 20, rowHand: true };
  assert.deepEqual(boxNotes(input({ planFee: 89000 }), ROWS[1], ROWS, hand, ADDONS), []);
  // 줄이 하나뿐이면 고를 것이 없어 저절로 고름 알림은 없어요.
  const one = stateFor(null, input({ planFee: 130000 }), '서울', [ROWS[0]], ADDONS);
  assert.deepEqual(boxNotes(input({ planFee: 130000 }), ROWS[0], [ROWS[0]], one, ADDONS), []);
});

test('box_notes_addons: 상담에 없는 부가를 가입으로 체크했으면 한 줄', () => {
  const s = stateFor(null, input(), '서울', ROWS, ADDONS);
  assert.deepEqual(boxNotes(input(), ROWS[1], ROWS, s, ADDONS), [], '처음 값 그대로');
  const all = { ...s, joined: { 가상부가1: true, 가상부가2: true }, joinHand: true };
  assert.deepEqual(boxNotes(input(), ROWS[1], ROWS, all, ADDONS), ['상담에 없는 부가를 가입으로 체크했어요: 가상부가2']);
  const none = boxNotes(input({ consultAdds: [] }), ROWS[1], ROWS, all, ADDONS);
  assert.deepEqual(none, ['상담에 없는 부가를 가입으로 체크했어요: 가상부가1 · 가상부가2']);
  // 가입을 끈 것(안 든 부가가 늘어남)은 손님에게 불리하지 않아서 알리지 않아요. 다른 통신사 부가는 보지 않아요.
  const off = { ...s, joined: { 가상부가1: false, 가상부가2: false }, joinHand: true };
  assert.deepEqual(boxNotes(input(), ROWS[1], ROWS, off, ADDONS), []);
  // 보험 이름 부가는 상담 보험이 있을 때만 가입이 처음 값이에요.
  const ins = [...ADDONS, { car: 'SK', name: '가상보험', add: 10000 }];
  const insOn = { ...s, joined: { 가상부가1: true, 가상부가2: false, 가상보험: true }, joinHand: true };
  assert.deepEqual(boxNotes(input(), ROWS[1], ROWS, insOn, ins), ['상담에 없는 부가를 가입으로 체크했어요: 가상보험']);
  assert.deepEqual(boxNotes(input({ hasIns: true }), ROWS[1], ROWS, insOn, ins), []);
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

// 점검 CONSULT-13: 오늘 올린 단가표가 아니면 칸에 한 줄(경고만). 날은 한국 달력 날로 세요.
test('table_days · old_text: 저장한 날 자정(KST) 전은 0, 지나면 1 · 알림 글', () => {
  // 2026-12-18 10:00(KST) 저장.
  const at = Date.UTC(2026, 11, 18, 1, 0);
  assert.equal(tableDays(at, at), 0);
  assert.equal(tableDays(at, Date.UTC(2026, 11, 18, 14, 59, 59, 999)), 0, '저장한 날 자정(KST) 바로 앞');
  assert.equal(tableDays(at, Date.UTC(2026, 11, 18, 15, 0)), 1, '자정(KST) 바로 뒤');
  assert.equal(tableDays(at, Date.UTC(2026, 11, 21, 3, 0)), 3);
  // 자정(KST) 바로 뒤에 저장한 판은 그날 밤까지 0.
  const late = Date.UTC(2026, 11, 18, 15, 0);
  assert.equal(tableDays(late, Date.UTC(2026, 11, 19, 14, 59)), 0);
  // 이 기계 시계가 뒤로 가 있거나 값이 이상하면 0(알리지 않아요).
  assert.equal(tableDays(at, at - 3 * 86_400_000), 0);
  assert.equal(tableDays(NaN, at), 0);
  assert.equal(tableDays(at, undefined), 0);
  assert.equal(oldText(at, Date.UTC(2026, 11, 18, 14, 59)), '');
  assert.equal(oldText(at, Date.UTC(2026, 11, 18, 15, 0)), '오늘 올린 단가표가 아니에요 · 12월 18일 저장');
  assert.equal(oldText(at, Date.UTC(2026, 11, 25, 0, 0)), '오늘 올린 단가표가 아니에요 · 12월 18일 저장');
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

// ---- 계획 B Task 5: [접수] ----
test('sum_lines: 마지막 확인 줄 · 지역 다름 · 받은 돈 경고(막지 않음)', () => {
  const q = { region: '서울', typ: 'mnp', total: -50000, why: null };
  assert.deepEqual(sumLines({ q }, '서울', 0), { rows: [['단가표 기준 받을 금액', '-5만(손님에게 돌려줄 금액 50,000원)']], warns: [] });
  assert.deepEqual(sumLines({ q: { ...q, total: 130000 } }, '충청', 100000), {
    rows: [['단가표 기준 받을 금액', '13만']],
    warns: ['매장 지역(충청)과 다른 시세표(서울)예요', '단가표 기준 받을 금액 130,000원과 받은 돈 100,000원이 달라요'],
  });
  // 금액이 없는 판(재고없음·문의·신규 없음)은 까닭만, 받은 돈 경고 없음. 안 쓰는 매장 · 매장 모름은 지역 경고 없음.
  assert.deepEqual(sumLines({ q: { ...q, total: null, why: '없음' } }, 'off', 70000), { rows: [['단가표 기준 받을 금액', '금액 없음(재고없음)']], warns: [] });
  assert.equal(sumLines({ q: { ...q, total: null, why: '문의' } }, null, 0).rows[0][1], '금액 없음(문의)');
  assert.equal(sumLines({ q: { ...q, total: null, why: '가격 없음', typ: 'new' } }, null, 0).rows[0][1], '금액 없음(신규 가격 없음)');
  assert.equal(sumLines({ q: { ...q, total: null, why: '가격 없음', typ: 'chg' } }, null, 0).rows[0][1], '금액 없음(가격 없음)');
  // 칸이 계산하지 못한 까닭(못 맞춤 · 단가표 없음 · 받지 못함)도 한 줄로, 접수는 막지 않아요.
  assert.deepEqual(sumLines({ why: '단가표에서 이 기종을 찾지 못했어요' }, '서울', 0),
    { rows: [['단가표 기준 받을 금액', '금액 없음(단가표에서 이 기종을 찾지 못했어요)']], warns: [] });
  assert.deepEqual(sumLines(null, '서울', 0), { rows: [], warns: [] });
});

test('sum_lines_notes: 칸의 알림 줄(CONSULT-11)은 지역 · 받은 돈 경고 뒤에 붙어요', () => {
  const q = { region: '서울', typ: 'mnp', total: 130000, why: null };
  const notes = ['상담 요금제(월 69,000원)가 조건 요금제(월 109,000원)보다 낮아요', '상담에 없는 부가를 가입으로 체크했어요: 가상부가2'];
  assert.deepEqual(sumLines({ q, notes }, '충청', 100000).warns, [
    '매장 지역(충청)과 다른 시세표(서울)예요', '단가표 기준 받을 금액 130,000원과 받은 돈 100,000원이 달라요', ...notes,
  ]);
  assert.deepEqual(sumLines({ q, notes }, '서울', 130000).warns, notes);
  assert.deepEqual(sumLines({ q, notes: [] }, '서울', 130000).warns, []);
  // 금액이 없는 판(재고없음 · 문의)에서도 알림 줄은 그대로 보여요.
  assert.deepEqual(sumLines({ q: { ...q, total: null, why: '없음' }, notes }, '서울', 0).warns, notes);
});

test('store_region_of: 개통실이 고른 매장은 설정 지역(없으면 서울), 직원은 오늘 매장 지역', () => {
  const conf = { store_region: { 7: '충청', 8: 'off' } };
  assert.equal(storeRegionOf(conf, '서울', 7), '충청');
  assert.equal(storeRegionOf(conf, null, '8'), 'off');
  assert.equal(storeRegionOf(conf, null, 9), '서울');
  assert.equal(storeRegionOf(null, null, 9), '서울');
  assert.equal(storeRegionOf(conf, '세종', null), '세종');
  assert.equal(storeRegionOf(conf, '세종', ''), '세종');
  assert.equal(storeRegionOf(conf, null, null), null);
});

test('paid_of: 받은 돈 = 현금 + 이체 + 추입(숫자만 더해요)', () => {
  assert.equal(paidOf({ cash_in: 100000, transfer: 20000, extra_in: 5000 }), 125000);
  assert.equal(paidOf({ cash_in: 0, transfer: null, extra_in: undefined }), 0);
  assert.equal(paidOf(null), 0);
});

test('price_facts: 접수 상세 단가표 기준 줄', () => {
  const p = {
    table_id: 3, table_at: 1, region: '서울', car: 'SK', typ: 'mnp', row: 6, name: '가상폰 A', cond: '가상요금제 (109,000)',
    base: -70000, why: null, unjoined: [{ name: '가상부가2', add: 20000 }, { name: '가상부가3', add: null }],
    extra: [{ text: '85,000 요금제 +15만', add: 150000, memo: '가상 메모' }],
    conds: [{ name: '할부', add: 50000, memo: '' }, { name: '옛 조건', add: null, memo: '설정에 없는 조건' }],
    plan_fee: 85000, total: 150000,
  };
  assert.deepEqual(priceFacts(p, () => '12-19 10:00'), [
    ['단가표', '12-19 10:00 저장 판 · 서울'],
    ['기종', 'SK 번호이동 · 가상폰 A'],
    ['조건', '가상요금제 (109,000)'],
    ['단가', '-7만'],
    ['안 든 부가', '가상부가2 +2만 · 가상부가3 추가금 문의'],
    ['추가 조건', '85,000 요금제 +15만 (가상 메모)'],
    ['공통 조건', '할부 +5만 · 옛 조건 (설정에 없는 조건)'],
    ['요금제 월정액', '85,000원'],
    ['받을 금액', '15만'],
  ]);
  const none = priceFacts({ ...p, cond: null, base: null, why: '없음', unjoined: [], extra: [], conds: [], total: null }, () => 't');
  assert.deepEqual(none.map(r => r[0]), ['단가표', '기종', '단가', '안 든 부가', '요금제 월정액', '받을 금액']);
  assert.equal(none[2][1], '단가표에 재고없음으로 적혀 있어요');
  assert.equal(none[3][1], '없음');
  assert.equal(none[5][1], '금액 없음(재고없음)');
  assert.deepEqual(priceFacts(null, () => ''), []);
  assert.deepEqual(priceFacts('깨진 값', () => ''), []);
});

test('row_labels: 조건 고르기 글은 단가표 이름 · 조건(블록 줄 번호는 보이지 않아요), 같으면 차례', () => {
  const rows = [
    { row: 6, name: '가상폰 A', head: 3, cond: '가상요금제 (109,000원)' },
    { row: 20, name: '가상폰 A', head: 15, cond: null },
  ];
  assert.deepEqual(rowLabels(rows), ['가상폰 A · 가상요금제 (109,000원)', '가상폰 A']);
  const same = [{ row: 6, name: '가상폰 A', head: 3, cond: null }, { row: 20, name: '가상폰 A', head: 15, cond: null }];
  assert.deepEqual(rowLabels(same), ['가상폰 A (1번째)', '가상폰 A (2번째)']);
  assert.deepEqual(rowLabels([{ row: 1, name: '', head: 2, cond: null }]), ['조건']);
});
