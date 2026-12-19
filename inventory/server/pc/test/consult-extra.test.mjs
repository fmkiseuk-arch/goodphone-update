// 상담 덧 규칙 파일(consult-extra.js, 화면 U2 Task 1) 시험. 자료는 지어낸 sales-fixture.json이에요.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as calc from '../sales-calc.js';
import { GROUPS } from '../consult-fields.js';
import * as X from '../consult-extra.js';

const FX = JSON.parse(fs.readFileSync(new URL('./sales-fixture.json', import.meta.url), 'utf8'));
const data = () => calc.prepare(structuredClone(FX.snap), structuredClone(FX.admin));
const startM = (D, o) => calc.settle(D, Object.assign(calc.newState(), o));

describe('카드 판과 접는 묶음', () => {
  test('CARD_ORDER는 GROUPS와 같은 묶음(차례만 달라요) · 머리 글', () => {
    assert.deepEqual([...X.CARD_ORDER].sort(), [...GROUPS].sort());
    assert.deepEqual(X.CARD_ORDER.slice(0, 4), ['판매 정보', '단말', '요금제·혜택·부가', '단말 대금']);
    assert.equal(X.CARD_TITLE['판매 정보'], '개통 정보');
    assert.equal(X.CARD_TITLE['요금제·혜택·부가'], '요금제·부가');
    assert.equal(X.CARD_TITLE['단말 대금'], '할인·결제');
    for (const g of X.FOLD) assert.ok(GROUPS.includes(g), g);
  });
  test('groupUsed: 쓴 묶음만 참, 접지 않는 묶음은 늘 참', () => {
    const S = calc.newState();
    for (const g of X.FOLD) assert.equal(X.groupUsed(g, S), false, g);
    assert.equal(X.groupUsed('카드', { ...S, card: '제휴카드' }), true);
    assert.equal(X.groupUsed('결합할인', { ...S, csComb: '요즘가족결합' }), true);
    assert.equal(X.groupUsed('요금제 변경 시', { ...S, chPlan: '5GX 레귤러' }), true);
    assert.equal(X.groupUsed('부가서비스 변경', { ...S, chOff: ['a1'] }), true);
    assert.equal(X.groupUsed('유선 변경 시', { ...S, chInet: '' }), true, '인터넷 해지(빈 글)도 쓴 것');
    assert.equal(X.groupUsed('유선 변경 시', { ...S, chComb: '결합' }), true);
    assert.equal(X.groupUsed('유선 변경 시', { ...S, chWx: true }), true);
    assert.equal(X.groupUsed('판매 정보', S), true);
    assert.equal(X.groupUsed('단말 대금', {}), true);
  });
});

describe('누름 단추 · 목록 키보드', () => {
  const two = [['현금', '현금'], ['할부', '할부']];
  test('segOk: 정한 칸이고 항목이 2~5개일 때만', () => {
    assert.equal(X.SEG_MAX, 5);
    assert.equal(X.segOk('pay', two), true);
    assert.equal(X.segOk('mons', Array.from({ length: 5 }, (_, i) => [String(i), String(i)])), true);
    assert.equal(X.segOk('mons', Array.from({ length: 6 }, (_, i) => [String(i), String(i)])), false);
    assert.equal(X.segOk('plan', two), false);
    assert.equal(X.segOk('pay', [['현금', '현금']]), false);
    assert.equal(X.segOk('pay', null), false);
    for (const id of ['sk', 'car', 'wcar', 'typ', 'dcT', 'dcM', 'pay', 'mons']) assert.ok(X.SEG_IDS.includes(id), id);
  });
  test('listStep: ↓·↑는 끝에서 처음으로 돌고, 다른 키는 그대로, 빈 목록은 -1', () => {
    assert.equal(X.listStep(-1, 3, 'ArrowDown'), 0);
    assert.equal(X.listStep(0, 3, 'ArrowDown'), 1);
    assert.equal(X.listStep(2, 3, 'ArrowDown'), 0);
    assert.equal(X.listStep(0, 3, 'ArrowUp'), 2);
    assert.equal(X.listStep(-1, 3, 'ArrowUp'), 2);
    assert.equal(X.listStep(2, 3, 'ArrowUp'), 1);
    assert.equal(X.listStep(1, 3, 'x'), 1);
    assert.equal(X.listStep(5, 3, 'x'), -1);
    assert.equal(X.listStep(0, 0, 'ArrowDown'), -1);
  });
});

describe('용량 단추', () => {
  test('capBytes: GB 수 · TB는 1024배 · 모르면 끝', () => {
    assert.equal(X.capBytes('256GB'), 256);
    assert.equal(X.capBytes('1TB'), 1024);
    assert.equal(X.capBytes(''), Infinity);
    assert.equal(X.capBytes(undefined), Infinity);
  });
  test('capSiblings: 같은 기종의 다른 용량을 용량 차례로, 지금 단말에 on', () => {
    const dev = { code: 'B', fam: 'S', cap: '512GB', name: 'S 512GB', grp: 'PHONE' };
    const list = [
      { code: 'C', fam: 'S', cap: '1TB', name: 'S 1TB', grp: 'PHONE' },
      dev,
      { code: 'A', fam: 'S', cap: '256GB', name: 'S 256GB', grp: 'PHONE' },
      { code: 'Z', fam: '다른', cap: '128GB', name: '다른 128GB', grp: 'PHONE' },
    ];
    const before = structuredClone(list);
    const r = X.capSiblings(list, dev);
    assert.deepEqual(r.map(x => [x.code, x.cap, x.on]), [['A', '256GB', false], ['B', '512GB', true], ['C', '1TB', false]]);
    assert.equal(r[0].v, calc.devLabel(list[2]));
    assert.deepEqual(list, before, '받은 배열은 그대로');
    assert.deepEqual(X.capSiblings([list[3]], list[3]), [], '하나뿐이면 단추 없음');
    const dup = [{ code: 'A2', fam: 'S', cap: '256GB', name: 'S 256GB', grp: 'PHONE' }, ...list];
    assert.deepEqual(X.capSiblings(dup, list[2]).map(x => x.code), ['A', 'B', 'C'], '같은 용량 둘이면 지금 단말');
  });
  test('capsFor: 지어낸 자료의 갤럭시 S25 두 용량', () => {
    const D = data();
    const S = startM(D, { devc: 'SM-S931N' });
    const r = X.capsFor(D, S);
    assert.deepEqual(r.map(x => [x.code, x.cap, x.on]), [['SM-S931N', '256GB', true], ['SM-S931N512', '512GB', false]]);
    assert.deepEqual(X.capsFor(D, startM(D, { devc: 'SM-S938N' })), []);
    assert.deepEqual(X.capsFor(D, startM(D, { devc: '' })), []);
    const r2 = calc.apply(D, S, 'devq', r[1].v);
    assert.equal(r2.S.devc, 'SM-S931N512', '단추 글로 그 단말을 골라요');
  });
});

describe('기기값 글 · 오늘 자료 아님', () => {
  test('payShow: 현금이면 현금가, 할부면 할부원금', () => {
    assert.deepEqual(X.payShow({ P: 0, cash: 500000 }, 0), { k: '현금가', v: 500000 });
    assert.deepEqual(X.payShow({ P: 700000, cash: 0 }, 24), { k: '할부원금', v: 700000 });
  });
  test('cmpDevice: 고른 쪽(공시/선약) · 현금/할부', () => {
    const row = { PA: 1, PB: 2, cashA: 3, cashB: 4 };
    assert.deepEqual(X.cmpDevice(row, { dc: '공시', mon: 24 }), { k: '할부원금', v: 1 });
    assert.deepEqual(X.cmpDevice(row, { dc: '선24', mon: 24 }), { k: '할부원금', v: 2 });
    assert.deepEqual(X.cmpDevice(row, { dc: '공시', mon: 0 }), { k: '현금가', v: 3 });
    assert.deepEqual(X.cmpDevice(row, { dc: '선12', mon: 0 }), { k: '현금가', v: 4 });
  });
  test('staleText: 자료 날짜가 한국 오늘이 아니면 노란 줄 글', () => {
    const D = { v: '2026-12-16 09:15' };
    assert.equal(X.staleText(D, Date.UTC(2026, 11, 16, 1)), '');
    assert.equal(X.staleText(D, Date.UTC(2026, 11, 16, 15, 30)), '오늘 자료가 아니에요 (12월 16일 09:15 기준)');
    assert.equal(X.staleText(D, Date.UTC(2026, 11, 18, 1)), '오늘 자료가 아니에요 (12월 16일 09:15 기준)');
    assert.equal(X.staleText({}, Date.UTC(2026, 11, 18)), '');
    assert.equal(X.staleText(null, Date.UTC(2026, 11, 18)), '');
  });
});

describe('최근 견적', () => {
  const item = (n, o = { devc: `D${n}` }) => ({ o, label: `견적 ${n}`, total: 1000 * n, at: n });
  test('recentClean: 깨진 값은 빈 목록, 모양이 맞는 것만', () => {
    for (const v of ['x', null, undefined, 3, { a: 1 }]) assert.deepEqual(X.recentClean(v), []);
    assert.deepEqual(X.recentClean([1, { o: 1 }, { o: {}, label: 'a', total: 'x', at: 1 }, item(1)]), [item(1)]);
  });
  test('recentPut: 맨 위에 넣고 같은 칸 값은 옮기고 10개까지, 받은 목록은 그대로', () => {
    const L = Array.from({ length: 10 }, (_, i) => item(i + 1));
    const before = structuredClone(L);
    const r = X.recentPut(L, item(11));
    assert.equal(r.length, 10);
    assert.equal(r[0].label, '견적 11');
    assert.equal(r.some(x => x.label === '견적 10'), false, '가장 오래된 것이 빠져요');
    assert.deepEqual(L, before);
    const again = X.recentPut(r, { ...item(5), label: '다시', at: 99 });
    assert.equal(again[0].label, '다시');
    assert.equal(again.filter(x => x.o.devc === 'D5').length, 1, '같은 칸 값은 하나만');
    assert.deepEqual(X.recentPut('깨짐', item(1)), [item(1)]);
  });
  test('recentPut: 자동 표시(planAuto·insAuto·addAuto·combAuto)만 다른 같은 견적은 한 줄이에요(불러온 뒤 다시 저장, 전체 점검 S1-4)', () => {
    const auto = { devc: 'D1', plan: 'P', planAuto: true, insAuto: true, addAuto: true, combAuto: true };
    const loaded = { devc: 'D1', plan: 'P', planAuto: false, insAuto: false, addAuto: false, combAuto: false };
    const r = X.recentPut([item(1, auto), item(2)], { ...item(1, loaded), label: '불러온 뒤', at: 9 });
    assert.equal(r.length, 2);
    assert.equal(r[0].label, '불러온 뒤');
    assert.equal(r.filter(x => x.o.devc === 'D1').length, 1);
  });
  test('recentDiff: 같으면 빈 글, 다르면 그때 → 지금', () => {
    assert.equal(X.recentDiff(122250, 122250), '');
    assert.equal(X.recentDiff(122250, 118000), '그때 122,250원 → 지금 118,000원');
  });
  test('recentState: 칸 값으로 다시 맞추면 같은 월 납부(고친 공시·추가지원금도), 받은 값은 그대로', () => {
    const D = data();
    const S = startM(D, { devc: 'SM-S931N', pay: '할부', mon: 24, mons: 24 });
    calc.apply(D, S, 'supX', '123,000');
    calc.apply(D, S, 'ext', '50,000');
    const Q = calc.quote(D, S);
    assert.ok(Q && Q.cur.total > 0);
    const o = X.snapOf(S);
    assert.notEqual(o, S);
    const before = structuredClone(o);
    const S2 = X.recentState(D, o);
    assert.deepEqual(o, before);
    const Q2 = calc.quote(D, S2);
    assert.equal(Q2.cur.total, Q.cur.total);
    assert.equal(Q2.cur.sup, Q.cur.sup);
    assert.equal(Q2.cur.ext, 50000);
    assert.equal(S2.devc, 'SM-S931N');
  });
  test('recentState: 그때 단말이 오늘 자료에 없으면 견적 없음(던지지 않아요)', () => {
    const D = data();
    const o = X.snapOf(startM(D, { devc: 'SM-S931N' }));
    o.devc = '없는코드';
    const S2 = X.recentState(D, o);
    assert.equal(calc.quote(D, S2), null);
  });
});

describe('[담기] 묶음', () => {
  const line = n => ({ id: `c${n}`, label: `견적 ${n}`, total: 1000 * n, text: `글 ${n}` });
  test('cartClean · cartAdd(20줄까지) · cartDrop · cartTotal · cartText', () => {
    for (const v of ['x', null, {}, [1, { id: 1 }]]) assert.deepEqual(X.cartClean(v), []);
    let L = [];
    for (let n = 1; n <= 20; n++) L = X.cartAdd(L, line(n));
    assert.equal(L.length, 20);
    assert.equal(X.cartAdd(L, line(21)), null, '21번째는 못 담아요');
    const two = X.cartAdd([line(1)], line(2));
    assert.deepEqual(two.map(x => x.id), ['c1', 'c2']);
    assert.deepEqual(X.cartDrop(two, 'c1').map(x => x.id), ['c2']);
    assert.equal(X.cartTotal(two), 3000);
    assert.equal(X.cartText([{ ...line(1), text: 'a\nb' }, { ...line(2), text: 'c' }]), 'a\nb\n\nc');
    assert.equal(X.cartTotal('깨짐'), 0);
    assert.equal(X.cartText(null), '');
  });
});

describe('[손님 보기] 글', () => {
  test('모바일: 단말 · 월 납부 · 유리한 쪽 · 기기값', () => {
    const D = data();
    for (const o of [{ devc: 'SM-S931N' }, { devc: 'SM-S931N', pay: '할부', mon: 24, mons: 24 }]) {
      const S = startM(D, o);
      const Q = calc.quote(D, S);
      const v = X.showView(S, Q);
      assert.equal(v.title, Q.dev.name);
      assert.equal(v.label, '월 납부');
      assert.equal(v.big, Q.cur.total);
      assert.ok(v.sub.includes(Q.pl[1]), v.sub);
      assert.match(v.lines[0], /^((공시지원금|선택약정)이 [\d,]+원 유리해요|두 방식이 거의 같아요) \(\d+개월 기준\)$/);
      const p = X.payShow(Q.sel, Q.n);
      assert.equal(v.lines[1], `${p.k} ${p.v.toLocaleString('ko-KR')}원`);
    }
  });
  test('유선: 월 요금 · 설치비', () => {
    const D = data();
    const S = calc.settle(D, Object.assign(calc.newState(),
      { mode: 'w', wcar: 'SKB', wtyp: '번들', inet: 'skb-i500', tv: 'skb-t3', stb: 'skb-s1' }));
    const W = calc.quoteWired(D, S);
    assert.ok(W, '유선 견적이 있어야 이 시험이 뭔가를 봐요');
    const v = X.showView(S, W);
    assert.equal(v.label, '월 요금');
    assert.equal(v.big, W.cur.total);
    assert.ok(v.title.includes('유선'), v.title);
    assert.equal(v.lines[0], `설치비 ${W.inst.toLocaleString('ko-KR')}원`);
  });
});

test('순수 파일: 화면·저장소·지금 시각을 쓰지 않아요', () => {
  const src = fs.readFileSync(new URL('../consult-extra.js', import.meta.url), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  for (const bad of [/\bdocument\b/, /\bwindow\b/, /\blocalStorage\b/, /\bsessionStorage\b/, /new Date\(\)/, /Date\.now\(\)/]) {
    assert.ok(!bad.test(code), `${bad}`);
  }
});

test('opt_groups: 카드 종류를 카드사별로 묶어요(사장님 기본 검사), 한 카드사뿐이면 묶지 않아요', () => {
  const list = [['1', 'A · 월 1원~'], ['2', 'B'], ['3', 'C'], ['4', 'D']];
  assert.deepEqual(X.optGroups(list, ['신한', '신한', '현대', '현대']), [
    { label: '신한', items: [['1', 'A · 월 1원~'], ['2', 'B']] },
    { label: '현대', items: [['3', 'C'], ['4', 'D']] },
  ]);
  assert.deepEqual(X.optGroups(list, ['삼성', '삼성', '삼성', '삼성']), [{ label: null, items: list }]);
  assert.deepEqual(X.optGroups(list, null), [{ label: null, items: list }]);
  assert.deepEqual(X.optGroups(list, ['신한']), [{ label: null, items: list }], '길이가 다르면 묶지 않아요');
  assert.deepEqual(X.optGroups([], []), [{ label: null, items: [] }]);
});

test('card_sel_group: 계산 파일은 카드 종류와 같은 차례로 카드사 이름을 줘요(이름 앞 [카드사])', () => {
  const D = data();
  const S = calc.apply(D, calc.newState(), 'card', '제휴카드').S;
  const o = calc.choices(D, S);
  assert.ok(o.cardSel.length >= 2, '시험 자료에 카드가 둘 넘게 있어야 해요');
  assert.equal(o.cardSelGroup.length, o.cardSel.length);
  assert.deepEqual(o.cardSelGroup, ['삼성', '현대'], '시험 자료의 [BC] 카드는 관리 값으로 숨겨 둬서 빠져요');
  assert.ok(o.cardSel.every(x => !x[1].startsWith('[')), '보이는 이름에는 [카드사]를 빼요');
  const none = calc.choices(D, calc.newState());
  assert.deepEqual(none.cardSelGroup, []);
});
