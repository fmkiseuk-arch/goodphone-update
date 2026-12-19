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
  assert.deepEqual(small.rows[0], { row: 6, name: '가상폰 A', head: 5, cond: '가상요금제 (109,000)', fee: 109000 });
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
