// 판매 ④ 단가표 계산 파일 시험(노드 내장 `node:test`). 정답 표 `price-calc.json`은 서버 `tests/t100_price_calc.rs`와
// 같이 써요. 값은 모두 지어낸 것이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as P from '../price-calc.js';

const G = JSON.parse(fs.readFileSync(new URL('./price-calc.json', import.meta.url), 'utf8'));
const base = () => ({ table_id: 12, region: '서울', car: 'SK', typ: 'mnp', row: 6, unjoined: [], conds: [], plan_fee: 0 });

test('golden_cases: 서버와 같은 정답', () => {
  assert.ok(G.cases.length >= 15);
  for (const c of G.cases) {
    const req = P.readReq(c.req);
    assert.ok(req, c.name);
    assert.deepEqual(P.quote(G.book, G.table_at, G.conf, req, c.agency), c.want, c.name);
  }
});

test('errors: 없는 줄 · 다른 통신사 부가 · 판에 없는 지역 · 그 통신사 이름이 없는 줄', () => {
  const q = patch => P.quote(G.book, G.table_at, G.conf, P.readReq({ ...base(), ...patch }), '가상대리점');
  assert.throws(() => q({ row: 99 }), /row/);
  assert.throws(() => q({ unjoined: ['가상부가K'] }), /unjoined/);
  assert.throws(() => q({ region: '충청' }), /region/);
  assert.throws(() => q({ car: 'KT', row: 8 }), /car/);
  assert.doesNotThrow(() => q({}));
});

test('read_req: 서버 PriceReq::read와 같은 모양 검사', () => {
  assert.ok(P.readReq(base()));
  const bad = [
    ['table_id', 0], ['table_id', '1'], ['region', '부산'], ['car', 'SKT'], ['typ', 'all'],
    ['row', 0], ['row', -1], ['row', 1.5], ['unjoined', '가상부가1'], ['unjoined', [1]], ['unjoined', ['가', '가']],
    ['unjoined', Array(31).fill(0).map((_, i) => `가${i}`)], ['conds', ['가'.repeat(81)]], ['conds', ['']],
    ['conds', ['가', '가']], ['plan_fee', -1], ['plan_fee', 100_000_000], ['zzz', 1],
  ];
  for (const [k, v] of bad) assert.equal(P.readReq({ ...base(), [k]: v }), null, `${k} ${JSON.stringify(v)}`);
  const miss = base();
  delete miss.conds;
  assert.equal(P.readReq(miss), null);
  assert.equal(P.readReq([]), null);
  assert.equal(P.readReq(null), null);
});

test('man_text · sign_man', () => {
  assert.equal(P.manText(-70000), '-7만');
  assert.equal(P.manText(5000), '0.5만');
  assert.equal(P.manText(125000), '12.5만');
  assert.equal(P.manText(0), '0원');
  assert.equal(P.signMan(30000), '+3만');
  assert.equal(P.signMan(-5000), '-0.5만');
  assert.equal(P.signMan(12345), '+1.2345만');
});

test('typ_of', () => {
  assert.equal(P.typOf('이동'), 'mnp');
  assert.equal(P.typOf('기변'), 'chg');
  assert.equal(P.typOf('신규'), 'new');
  assert.equal(P.typOf('동판'), null);
});

test('nz: 갤럭시·5G·띄어쓰기 빼고 한글 이름 바꾸기', () => {
  assert.equal(P.nz('갤럭시 가상 S9 5G'), P.nz('가상S9'));
  assert.equal(P.nz('아이폰 가상 프로'), P.nz('iphone 가상 pro'));
});

/** 지어낸 판: 같은 기종이 두 블록(다른 조건)에, 용량 없는 이름과 512G 이름, 이름이 다른 기종. */
function book2() {
  const row = (row, name, mnp) => ({ row, names: { SK: name }, cells: { SK: { mnp } } });
  return {
    regions: {
      서울: {
        tab: '시세표 서울',
        blocks: [
          { head: 5, cond: { SK: '가상요금제 (109,000)' }, fee: { SK: 109000 },
            rows: [row(6, '가상폰 A', -70000), row(7, '가상폰 A 512G', 10000), row(8, '가상폰 Z', 0)] },
          { head: 20, cond: { SK: '가상요금제 (69,000)' }, fee: { SK: 69000 },
            rows: [row(21, '가상폰 A', 30000)] },
        ],
        addons: [], skipped: [], skip_n: 0,
      },
      충청: { tab: '시세표 충청', blocks: [], addons: [], skipped: [], skip_n: 0 },
    },
  };
}

test('rows_for: 블록마다 같은 기종 · 가장 작은 용량 · 짝 · 못 맞춤', () => {
  const B = book2();
  const small = P.rowsFor(B, '서울', 'SK', { name: '갤럭시 가상폰 A 256GB', cap: '256GB', minCap: true }, []);
  assert.equal(small.why, null);
  assert.deepEqual(small.rows.map(r => r.row), [6, 21]);
  assert.deepEqual(small.rows[0], { row: 6, name: '가상폰 A', head: 5, cond: '가상요금제 (109,000)', fee: 109000, alt: null });
  const big = P.rowsFor(B, '서울', 'SK', { name: '갤럭시 가상폰 A 512GB', cap: '512GB', minCap: false }, []);
  assert.deepEqual(big.rows.map(r => r.row), [7]);
  const mid = P.rowsFor(B, '서울', 'SK', { name: '갤럭시 가상폰 A 1TB', cap: '1TB', minCap: false }, []);
  assert.deepEqual(mid, { rows: [], why: '단가표에 이 용량이 없어요' });
  const none = P.rowsFor(B, '서울', 'SK', { name: '가상폰 Q', cap: '', minCap: true }, []);
  assert.deepEqual(none, { rows: [], why: '단가표에서 이 기종을 찾지 못했어요' });
  const paired = P.rowsFor(B, '서울', 'SK', { name: '가상폰 Q', cap: '', minCap: true }, [{ dev: '가상폰 Q', name: '가상폰 Z' }]);
  assert.deepEqual(paired.rows.map(r => r.row), [8]);
  assert.deepEqual(P.rowsFor(B, '충청', 'SK', { name: '가상폰 A', cap: '', minCap: true }, []).why, '단가표에서 이 기종을 찾지 못했어요');
  assert.deepEqual(P.rowsFor(B, '부산', 'SK', { name: '가상폰 A', cap: '', minCap: true }, []).why, '단가표에서 이 기종을 찾지 못했어요');
});

// 설치 전 점검 SRVSALES-3: 시세표는 같은 기종을 중가 묶음에 '이름 + 중가 69,000원'으로 또 적어요(설계 5-2 10번). 그 줄이 안 잡혀
// 싼 요금제 손님에게 비싼 요금제 줄 값만 나왔어요. 이름 끝의 '중가' · '저가' · 'NN,NNN원'은 떼고 견줘요.
test('rows_for_tier_tail: 이름 끝에 중가 · 저가 · 요금이 붙은 줄도 같은 기종이에요(저절로 · 짝 모두)', () => {
  const row = (row, name) => ({ row, names: { SK: name }, cells: { SK: { mnp: row * 10000 } } });
  const block = (head, fee, rows) => ({ head, cond: { SK: `가상요금제 (${fee})` }, fee: { SK: fee }, rows });
  const book = blocks => ({ regions: { 서울: { tab: '시세표 서울', blocks, addons: [], skipped: [], skip_n: 0 } } });
  const B = book([
    block(5, 109000, [row(6, '가상폰 FE'), row(7, '가상폰 FE Plus'), row(8, '가상폰 A 512G'), row(9, '가상폰 17 프로'), row(10, '가상워치 40MM')]),
    block(20, 69000, [row(21, '가상폰 FE 중가 69,000원'), row(22, '가상폰 A 512G 중가 69,000원')]),
    block(30, 33000, [row(31, '가상폰 FE 저가'), row(32, '가상폰 FE 33,000원'), row(33, '가상폰 중가'), row(34, '가상폰 FE중가')]),
  ]);
  const at = (name, cap, minCap, matches) => P.rowsFor(B, '서울', 'SK', { name, cap, minCap }, matches || []).rows;
  const fe = at('갤럭시 가상폰 FE 256GB', '256GB', true);
  assert.deepEqual(fe.map(r => r.row), [6, 21, 31, 32]);
  assert.equal(P.pickRow(fe, 69000).row, 21);
  assert.equal(P.pickRow(fe, 109000).row, 6);
  assert.equal(P.pickRow(fe, 55000).row, 6, '맞는 월정액이 없으면 맨 위 그대로');
  assert.equal(fe[1].name, '가상폰 FE 중가 69,000원', '보이는 이름은 단가표 글 그대로예요');
  // [기종 맞추기] 짝: 짝 이름이 같은 줄 + 그 이름에 꼬리가 붙은 줄. 꼬리까지 적은 짝은 그 줄만이에요(전과 같아요).
  const pair = name => [{ dev: '시험폰', name }];
  assert.deepEqual(at('시험폰', '', true, pair('가상폰 FE')).map(r => r.row), [6, 21, 31, 32]);
  assert.deepEqual(at('시험폰', '', true, pair('가상폰 FE 중가 69,000원')).map(r => r.row), [21]);
  // 다른 기종 · 용량 규칙은 그대로예요.
  assert.deepEqual(at('가상폰 FE Plus', '', true).map(r => r.row), [7]);
  assert.deepEqual(at('가상폰 A 512GB', '512GB', false).map(r => r.row), [8, 22]);
  assert.deepEqual(at('가상폰 A 256GB', '256GB', true).map(r => r.row), []);
  assert.deepEqual(at('가상폰 17 프로', '', true).map(r => r.row), [9]);
  assert.deepEqual(at('가상워치 40MM', '', true).map(r => r.row), [10]);
});

// 새 눈 검토(SRVSALES-3): 이름 끝에 적힌 금액이 그 줄의 월정액이에요. 블록 머리의 월정액을 쓰면 더 싼 요금제 손님에게 '중가 69,000원'
// 줄이 알림 없이 골라지고, 머리에 월정액이 없으면 69,000원 손님에게도 맨 위 비싼 요금제 줄이 처음 값으로 남았어요.
// 머리에 다른 금액이 적혀 있으면 그것도 그 줄의 조건이라 버리지 않고 `alt`로 같이 줘요(알림은 칸의 boxNotes가 해요).
test('rows_for_tier_fee: 이름 끝에 금액이 있으면 그 금액이 월정액, 없을 때만 블록 월정액(다르면 alt로 같이)', () => {
  const CARS = ['SK', 'KT', 'LG'];
  const each = v => Object.fromEntries(CARS.map(c => [c, v]));
  const row = (row, name) => ({ row, names: each(name), cells: each({ mnp: row * 10000 }) });
  const block = (head, fee, rows) => ({ head, cond: each('가상 조건'), fee, rows });
  const book = blocks => ({ regions: { 서울: { tab: '시세표 서울', blocks, addons: [], skipped: [], skip_n: 0 } } });
  const at = (B, car, name) => P.rowsFor(B, '서울', car, { name, cap: '', minCap: true }, []).rows;
  const pick = (B, car, name, fee) => P.pickRow(at(B, car, name), fee).row;
  // 중가 블록 머리의 월정액이 통신사마다 달라요: SK 없음 · KT 69,000 · LG 61,000. 같은 블록에 꼬리 없는 이름도 있어요.
  const top = block(5, { SK: 109000, KT: 110000, LG: 115000 }, [row(6, '가상폰 A')]);
  const mid = { SK: null, KT: 69000, LG: 61000 };
  const B = book([top, block(15, mid, [row(16, '가상폰 A 중가 69,000원'), row(17, '가상폰 A')])]);
  for (const car of CARS) assert.equal(pick(B, car, '가상폰 A', 69000), 16, `${car} · 69,000원`);
  assert.equal(pick(B, 'LG', '가상폰 A', 61000), 17, '61,000원은 꼬리 없는 줄(블록 월정액)이에요');
  assert.equal(pick(B, 'SK', '가상폰 A', 61000), 6);
  assert.deepEqual(at(B, 'SK', '가상폰 A').map(r => r.fee), [109000, 69000, null]);
  assert.deepEqual(at(B, 'LG', '가상폰 A').map(r => r.fee), [115000, 69000, 61000]);
  // alt는 이름의 금액과 머리의 금액이 둘 다 있고 서로 다를 때만 있어요.
  assert.deepEqual(at(B, 'SK', '가상폰 A').map(r => r.alt), [null, null, null], 'SK 머리에는 월정액이 없어요');
  assert.deepEqual(at(B, 'KT', '가상폰 A').map(r => r.alt), [null, null, null], 'KT는 이름과 머리가 같아요');
  assert.deepEqual(at(B, 'LG', '가상폰 A').map(r => r.alt), [null, 61000, null]);
  // 설계 5-2 10번의 꼴: 중가 블록에는 꼬리 붙은 이름만 있어요. 머리에 61,000원이라고 적혀 있으니 61,000원 손님도 그 줄이에요.
  const S = book([block(5, { LG: 115000 }, [row(6, '가상폰 FE')]), block(15, { LG: 61000 }, [row(16, '가상폰 FE 중가 69,000원')])]);
  assert.equal(pick(S, 'LG', '가상폰 FE', 61000), 16);
  assert.equal(pick(S, 'LG', '가상폰 FE', 69000), 16);
  assert.equal(pick(S, 'LG', '가상폰 FE', 65000), 6, '이름에도 머리에도 없는 월정액은 맨 위');
  // 금액 없는 꼬리(중가 · 저가)는 블록 월정액, 금액만 붙은 꼬리는 그 금액이에요.
  const L = book([block(5, { SK: 33000 }, [row(6, '가상폰 C 저가'), row(7, '가상폰 C 중가'), row(8, '가상폰 C 109,000원'), row(9, '가상폰 C 저가 9,900원')])]);
  assert.deepEqual(at(L, 'SK', '가상폰 C').map(r => r.fee), [33000, 33000, 109000, 9900]);
});

// 새 눈 검토 두 번째(SRVSALES-3): 충청 · 세종 꼴의 시세표는 이름 칸이 하나라 통신사 셋이 '… 중가 69,000원'을 같이 쓰고, 월정액은 블록
// 머리에 통신사마다 달라요(LG 61,000원). 이름의 금액만 믿으면 LG 61,000원 손님이 맨 위 비싼 요금제 줄로 가서 돌려줄 돈이 부풀었어요.
test('rows_for_shared_name: 이름 칸을 통신사 셋이 같이 쓰는 시세표는 블록 머리의 통신사별 월정액으로도 골라요', () => {
  const each = v => ({ SK: v, KT: v, LG: v });
  const row = (row, name, won) => ({ row, names: each(name), cells: each({ mnp: won }) });
  const B = { regions: { 충청: { tab: '시세표 충청', blocks: [
    { head: 5, cond: each('가상 고가 조건'), fee: { SK: 109000, KT: 110000, LG: 115000 }, rows: [row(6, '가상폰 FE', -70000)] },
    { head: 15, cond: each('가상 중가 조건'), fee: { SK: null, KT: 69000, LG: 61000 }, rows: [row(16, '가상폰 FE 중가 69,000원', 50000)] },
  ], addons: [], skipped: [], skip_n: 0 } } };
  const base1 = (car, fee) => {
    const { rows } = P.rowsFor(B, '충청', car, { name: '가상폰 FE', cap: '', minCap: true }, []);
    const p = P.pickRow(rows, fee);
    return P.quote(B, 0, null, { ...base(), region: '충청', car, row: p.row, plan_fee: fee }, '').base;
  };
  for (const [car, fee, won] of [
    ['LG', 61000, 50000], ['LG', 69000, 50000], ['LG', 115000, -70000], ['LG', 60000, -70000],
    ['KT', 69000, 50000], ['KT', 61000, -70000], ['KT', 110000, -70000],
    ['SK', 69000, 50000], ['SK', 61000, -70000], ['SK', 109000, -70000],
  ]) assert.equal(base1(car, fee), won, `${car} · ${fee}원`);
});

test('drop_tier: 단가표 이름 끝의 중가 · 저가 · 요금만 떼요', () => {
  for (const [from, to] of [
    ['가상폰 FE 중가 69,000원', '가상폰 FE'], ['가상폰 FE 69,000원', '가상폰 FE'], ['가상폰 FE 중가', '가상폰 FE'], ['가상폰 FE 저가', '가상폰 FE'],
    ['가상폰 FE  중가\n69,000원 ', '가상폰 FE'], ['가상폰 FE 109,000원', '가상폰 FE'],
    ['가상폰 A 512G', '가상폰 A 512G'], ['가상폰 17 프로', '가상폰 17 프로'], ['가상워치 40MM', '가상워치 40MM'],
    ['가상폰 FE', '가상폰 FE'], ['중가', '중가'], ['69,000원', '69,000원'], ['가상폰중가', '가상폰중가'], ['가상폰 중가형', '가상폰 중가형'],
    ['가상폰 FE 69,000', '가상폰 FE 69,000'], ['가상폰 1,000원 FE', '가상폰 1,000원 FE'],
  ]) assert.equal(P.dropTier(from), to, from);
});

test('pick_row: 월정액이 같은 줄, 없으면 맨 위', () => {
  const rows = P.rowsFor(book2(), '서울', 'SK', { name: '가상폰 A', cap: '', minCap: true }, []).rows;
  assert.equal(P.pickRow(rows, 69000).row, 21);
  assert.equal(P.pickRow(rows, 109000).row, 6);
  assert.equal(P.pickRow(rows, 55000).row, 6);
  assert.equal(P.pickRow([], 0), null);
});

test('addon_init: 상담 부가와 잇기', () => {
  const addons = [
    { car: 'SK', name: '가상부가1', add: 50000 },
    { car: 'SK', name: '가상 부가2 (필수)', add: 20000 },
    { car: 'SK', name: '가상부가3', add: 10000 },
    { car: 'SK', name: '가상보험', add: 20000 },
    { car: 'KT', name: '가상부가K', add: 30000 },
  ];
  // 띄어쓰기를 빼고 한쪽이 다른 쪽을 품으면 가입: '가상부가1 플러스' ⊃ '가상부가1', '가상부가2(필수)' ⊃ '가상부가2'.
  assert.deepEqual(P.addonInit(addons, 'SK', ['가상부가1 플러스', '가상부가2', ''], false),
    { 가상부가1: true, '가상 부가2 (필수)': true, 가상부가3: false, 가상보험: false });
  assert.deepEqual(P.addonInit(addons, 'SK', [], true),
    { 가상부가1: false, '가상 부가2 (필수)': false, 가상부가3: false, 가상보험: true });
  assert.deepEqual(P.addonInit(addons, 'KT', ['가상부가K'], false), { 가상부가K: true });
});

test('conds_for: 이름마다 하나, 서버와 같은 고르기', () => {
  const C = G.conf;
  assert.deepEqual(P.condsFor(C, 'SK', 'mnp', ''), [
    { name: '가상 할부 개통', add: 50000, memo: '' },
    { name: '가상 결합 미가입', add: 20000, memo: '' },
  ]);
  assert.deepEqual(P.condsFor(C, 'KT', 'chg', '가상대리점').map(c => [c.name, c.add]), [
    ['가상 할부 개통', 50000], ['가상 결합 미가입', 30000], ['가상 기변 1년 미만', 100000],
  ]);
  assert.deepEqual(P.condsFor(C, 'SK', 'mnp', '가상대리점').map(c => c.name),
    ['가상 할부 개통', '가상 결합 미가입', '가상 우대']);
});

test('region_of: 내 매장 지역 · 안 씀 · 판에 없는 지역 · 마지막에 고른 지역', () => {
  const regions = ['서울', '충청'];
  assert.deepEqual(P.regionOf('충청', '', regions), { region: '충청', why: null });
  assert.deepEqual(P.regionOf('off', '서울', regions), { region: null, why: '이 매장은 단가표를 쓰지 않아요' });
  // 점검 ADMIN-1: 내 매장 지역이 이 판에 없으면 다른 지역 표로 넘어가지 않아요(세종 매장이 서울 가격을 보면 안 돼요).
  assert.deepEqual(P.regionOf('세종', '', regions), { region: null, why: '이 단가표에 세종 시세표가 없어요. 관리자에게 알려 주세요' });
  assert.deepEqual(P.regionOf('세종', '서울', regions), { region: null, why: '이 단가표에 세종 시세표가 없어요. 관리자에게 알려 주세요' });
  assert.deepEqual(P.regionOf('서울', '', ['충청']), { region: null, why: '이 단가표에 서울 시세표가 없어요. 관리자에게 알려 주세요' });
  assert.deepEqual(P.regionOf('세종', '', []), { region: null, why: '단가표가 아직 없어요' });
  // 오늘 매장이 없는 사람(개통실 · 관리자)은 마지막에 고른 지역 → 서울 → 판의 첫 지역 그대로예요.
  assert.deepEqual(P.regionOf(null, '충청', regions), { region: '충청', why: null });
  assert.deepEqual(P.regionOf(null, '세종', regions), { region: '서울', why: null });
  assert.deepEqual(P.regionOf(null, '', regions), { region: '서울', why: null });
  assert.deepEqual(P.regionOf(null, '', ['충청']), { region: '충청', why: null });
  assert.deepEqual(P.regionOf('', '', ['충청']), { region: '충청', why: null });
});

test('paid_warn: 받을 금액과 받은 돈', () => {
  assert.equal(P.paidWarn(null, 30000), null);
  assert.equal(P.paidWarn(30000, 30000), null);
  assert.equal(P.paidWarn(-50000, 0), null);
  assert.equal(P.paidWarn(30000, 0), '단가표 기준 받을 금액 30,000원과 받은 돈 0원이 달라요');
  assert.equal(P.paidWarn(-50000, 10000), '단가표 기준 받을 금액 0원과 받은 돈 10,000원이 달라요');
});
