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
    // 전체 점검 2차 CONSULT-16: 추가판매를 적으면 그 월 요금 칸이 있는 [유선 변경 시]가 열려요.
    assert.equal(X.groupUsed('유선 변경 시', { ...S, wx: '전화' }), true);
    assert.equal(X.groupUsed('유선 변경 시', { ...S, wx: '   ' }), false, '빈칸만 친 것은 안 쓴 것');
    assert.equal(X.groupUsed('판매 정보', S), true);
    assert.equal(X.groupUsed('단말 대금', {}), true);
  });
});

// 전체 점검 2차 CONSULT-7: 판매구분을 잘못 눌렀다가 바로 돌아오면 누르기 전 상담을 그대로 되살려요(한 걸음만).
describe('판매구분 잘못 누름 되돌리기', () => {
  const full = D => {
    const S = startM(D, { devc: 'SM-S931N' });
    calc.apply(D, S, 'plan', '5GX 레귤러');
    calc.apply(D, S, 'ins', '');
    calc.apply(D, S, 'a1', 'T 우주패스 올리브영&스타벅스');
    calc.apply(D, S, 'pay', '할부');
    calc.apply(D, S, 'pre', '100,000');
    calc.apply(D, S, 'chPlan', '5GX 슬림');
    calc.apply(D, S, 'chPlanD', '2027-08-01');
    S.color = '가상 블랙';
    calc.quote(D, S);
    return S;
  };
  test('모바일 → 유선 → 모바일: 요금제 · 보험 · 부가 · 색상 · 날짜가 누르기 전 그대로', () => {
    const D = data();
    const S = full(D);
    const before = X.snapOf(S);
    const total = calc.quote(D, S).cur.total;
    const a = X.skSwitch(D, S, null, 'w');
    assert.equal(a.back, false);
    assert.equal(a.S.mode, 'w');
    assert.equal(a.say, '');
    assert.deepEqual(a.mem, { mode: 'm', snap: before });
    const b = X.skSwitch(D, a.S, a.mem, 'm');
    assert.equal(b.back, true);
    assert.equal(b.mem, null, '되살린 뒤에는 기억을 비워요');
    assert.deepEqual(b.S, before);
    assert.notEqual(b.S, a.mem.snap, '기억과 다른 복사본');
    assert.equal(calc.quote(D, b.S).cur.total, total);
    assert.deepEqual(X.snapOf(b.S), before, '견적을 다시 내도 그대로');
  });
  test('세컨으로 잘못 눌러 단말이 비워져도 되살려요', () => {
    const D = data();
    const S = full(D);
    const before = X.snapOf(S);
    const a = X.skSwitch(D, S, null, 's');
    assert.equal(a.S.devc, '', '세컨 목록에 없는 단말은 비워져요(이 시험의 바탕)');
    const b = X.skSwitch(D, a.S, a.mem, 'm');
    assert.equal(b.back, true);
    assert.deepEqual(b.S, before);
  });
  test('기억이 없으면(다른 칸을 바꾼 뒤) 지금처럼 기본값으로 바꿔요', () => {
    const D = data();
    const a = X.skSwitch(D, full(D), null, 'w');
    calc.apply(D, a.S, 'inet', 'skb-i500');
    const b = X.skSwitch(D, a.S, null, 'm');
    assert.equal(b.back, false);
    const P = full(D);
    calc.apply(D, P, 'sk', 'w');
    calc.apply(D, P, 'inet', 'skb-i500');
    calc.apply(D, P, 'sk', 'm');
    assert.deepEqual(b.S, P);
    assert.equal(b.mem.mode, 'w');
  });
  // 새 눈 검토 두 번째(PCCONSULT-9): 유선에서 상품을 하나 고르면 되살리기 기억은 버려져요. 그때도 같은 보험의 해지 체크는 남아야 해요.
  test('유선에서 상품을 고르고 돌아와도, 되살린 유선에서 다시 나와도 이름이 그대로인 보험의 해지 체크 · 해지일은 남아요', () => {
    const D = data();
    const S = startM(D, { devc: 'SM-S931N' });
    const day = '2027-06-01';
    calc.apply(D, S, 'chOff', ['ins', true]);
    calc.apply(D, S, 'chOffD', ['ins', day]);
    const ins = S.ins;
    assert.ok(ins, '보험이 있어야 이 시험이 뭔가를 봐요');
    const kept = x => assert.deepEqual([x.mode, x.ins, x.chOff, x.chOffD], ['m', ins, ['ins'], { ins: day }]);
    const a = X.skSwitch(D, S, null, 'w');
    calc.apply(D, a.S, 'inet', 'skb-i500');
    const b = X.skSwitch(D, a.S, null, 'm');
    assert.equal(b.back, false);
    kept(b.S);
    const c = X.skSwitch(D, b.S, b.mem, 'w');
    assert.deepEqual([c.back, c.S.inet], [true, 'skb-i500'], '바로 돌아가면 유선 상담이 그대로 되살아나요');
    calc.apply(D, c.S, 'inet', '');
    kept(X.skSwitch(D, c.S, null, 'm').S);
  });
  test('바로 앞 판매구분이 아니면 되살리지 않고, 그 걸음을 새로 기억해요', () => {
    const D = data();
    const a = X.skSwitch(D, full(D), null, 'w');
    const b = X.skSwitch(D, a.S, a.mem, 's');
    assert.equal(b.back, false);
    assert.equal(b.S.mode, 's');
    assert.equal(b.mem.mode, 'w');
    const c = X.skSwitch(D, b.S, b.mem, 'm');
    assert.equal(c.back, false);
    assert.equal(c.S.mode, 'm');
  });
  test('깨진 기억 · 같은 판매구분은 던지지 않고 그냥 바꿔요', () => {
    const D = data();
    for (const mem of [{ mode: 'w' }, { mode: 'w', snap: [] }, { mode: 'w', snap: { mode: 'm' } }, 'x']) {
      const r = X.skSwitch(D, full(D), mem, 'w');
      assert.equal(r.back, false);
      assert.equal(r.S.mode, 'w');
    }
    const S = full(D);
    const same = X.skSwitch(D, S, { mode: 'm', snap: X.snapOf(S) }, 'm');
    assert.equal(same.back, false);
    assert.equal(same.mem, null, '판매구분이 그대로면 기억할 걸음이 없어요');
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
  test('capSwitch: 용량만 바꾸면 고른 요금제 · 보험 · 손으로 넣은 추가지원금은 그대로예요(전체 점검 CONSULT-6)', () => {
    const D = data();
    const S = startM(D, { devc: 'SM-S931N' });
    calc.apply(D, S, 'plan', '5GX 슬림');
    calc.apply(D, S, 'ins', '');
    calc.apply(D, S, 'ext', '50,000');
    const plan = S.plan;
    const v = X.capsFor(D, S)[1].v;
    const old = calc.apply(D, structuredClone(S), 'devq', v).S;
    assert.notEqual(old.plan, plan, '단말 검색으로 바꾸면 기본 요금제로 돌아가요(이 길은 그대로 둬요)');
    assert.notEqual(old.ins, '');
    const r = X.capSwitch(D, S, v);
    assert.equal(r.S, S);
    assert.equal(r.say, '');
    assert.equal(S.devc, 'SM-S931N512');
    assert.deepEqual([S.plan, S.planAuto], [plan, false]);
    assert.deepEqual([S.ins, S.insAuto], ['', false]);
    const Q = calc.quote(D, S);
    assert.equal(Q.cur.plan, '5GX 슬림');
    assert.deepEqual([S.ext, S.extMan, S.extAuto, Q.cur.ext], [50000, true, false, 50000]);
  });
  test('capSwitch: 그 용량에 없는 요금제면 기본 요금제로, 자동이던 칸은 자동 그대로예요', () => {
    const D = data();
    const C = D.car.SKT;
    C.list.find(d => d.code === 'SM-S931N512').vec[C.plans.findIndex(p => p[0] === 2907)] = null;
    const S = startM(D, { devc: 'SM-S931N' });
    calc.apply(D, S, 'plan', '5GX 슬림');
    assert.equal(S.plan, 2907);
    const v = X.capsFor(D, S)[1].v;
    const want = calc.apply(D, structuredClone(S), 'devq', v).S;
    X.capSwitch(D, S, v);
    assert.equal(S.devc, 'SM-S931N512');
    assert.deepEqual(S, want, '남길 것이 없으면 단말 검색으로 바꾼 것과 같아요');
    assert.deepEqual([S.planAuto, S.insAuto, S.extMan], [true, true, false]);
    // 추가지원금을 꺼 둔 상담은 꺼 둔 그대로예요(손으로 넣은 값으로 되살리지 않아요).
    const off = startM(D, { devc: 'SM-S931N' });
    calc.apply(D, off, 'extOn', true);
    X.capSwitch(D, off, v);
    assert.equal(off.extOff, true);
    assert.equal(calc.quote(D, off).cur.ext, 0);
  });
  // 설치 전 점검 PCCONSULT-9: 통신사가 바뀔 때 해지 체크를 지우는 고침이 용량 단추까지 번지면 안 돼요(단말 검색은 기본 보험을 먼저 넣고,
  // 용량 단추가 손으로 고른 보험을 되살려요. 그 사이에 체크가 지워지면 안 돼요).
  test('capSwitch: 손으로 고른 보험에 건 해지 체크와 해지일은 용량을 바꿔도 그대로예요', () => {
    const snap = structuredClone(FX.snap);
    snap.car.SKT.ins.push(['가상 케어', 5000, '갤럭시 S25', '가상']);
    const D = calc.prepare(snap, structuredClone(FX.admin));
    const S = startM(D, { devc: 'SM-S931N' });
    const auto = S.ins;
    calc.apply(D, S, 'ins', '가상 케어');
    assert.deepEqual([S.ins, S.ins === auto], ['가상 케어', false], '기본 보험이 아닌 것을 골라야 이 시험이 뭔가를 봐요');
    calc.apply(D, S, 'chOff', ['ins', true]);
    calc.apply(D, S, 'chOffD', ['ins', '2027-06-01']);
    X.capSwitch(D, S, X.capsFor(D, S)[1].v);
    assert.deepEqual([S.devc, S.ins, S.chOff, S.chOffD], ['SM-S931N512', '가상 케어', ['ins'], { ins: '2027-06-01' }]);
  });
  // 새 눈 검토(PCCONSULT-9): 그 용량에 없는 보험이라 기본 보험으로 바뀌면 앞 보험의 해지 체크는 따라가지 않아요. 그대로인 부가 줄은 남아요.
  test('capSwitch: 용량을 바꿔 보험이 바뀌면 그 해지 체크 · 해지일만 지워요', () => {
    const snap = structuredClone(FX.snap);
    snap.car.SKT.ins.push(['가상 케어', 5000, '갤럭시 S25 (출고가 120만원 미만)', '가상']);
    const D = calc.prepare(snap, structuredClone(FX.admin));
    const S = startM(D, { devc: 'SM-S931N' });
    const auto = S.ins;
    calc.apply(D, S, 'ins', '가상 케어');
    calc.apply(D, S, 'a1', 'T 우주패스 mini');
    for (const k of ['a1', 'ins']) {
      calc.apply(D, S, 'chOff', [k, true]);
      calc.apply(D, S, 'chOffD', [k, '2027-06-01']);
    }
    assert.equal(S.ins, '가상 케어', '256GB에는 있는 보험이어야 이 시험이 뭔가를 봐요');
    X.capSwitch(D, S, X.capsFor(D, S)[1].v);
    assert.deepEqual([S.devc, S.ins], ['SM-S931N512', auto]);
    assert.deepEqual([S.chOff, S.chOffD], [['a1'], { a1: '2027-06-01' }]);
  });
  // 설치 전 점검 PCCONSULT-7: 손으로 넣은 제휴카드 카드가도 그대로예요(전에는 새 용량 기기값 전부로 바뀌어 현금가가 0원으로 보였어요).
  test('capSwitch: 손으로 넣은 제휴카드 카드가는 그대로, 자동이던 카드가는 자동 그대로예요', () => {
    const D = data();
    const at = (from, amt) => {
      const S = startM(D, { devc: from });
      calc.apply(D, S, 'card', '제휴카드');
      if (amt !== null) calc.apply(D, S, 'cardAmt', amt);
      return S;
    };
    const go = (S, cap) => X.capSwitch(D, S, X.capsFor(D, S).find(c => c.cap === cap).v);
    const S = at('SM-S931N', '300000');
    const before = calc.quote(D, S).sel;
    assert.deepEqual([before.card, before.cash], [300000, 205000]);
    go(S, '512GB');
    assert.equal(S.devc, 'SM-S931N512');
    assert.deepEqual([S.cardAmt, S.cardAuto], [300000, false]);
    const sel = calc.quote(D, S).sel;
    assert.deepEqual([sel.card, sel.cash], [300000, 359000]);
    // 되돌아와도 그대로예요.
    go(S, '256GB');
    assert.deepEqual([S.cardAmt, S.cardAuto, calc.quote(D, S).sel.cash], [300000, false, 205000]);
    // 자동이던 카드가는 새 용량의 기기값으로 자동이에요(전과 같아요).
    const auto = at('SM-S931N', null);
    go(auto, '512GB');
    assert.equal(auto.cardAuto, true);
    assert.equal(calc.quote(D, auto).sel.cash, 0);
    // 새 출고가보다 큰 카드가는 넣을 수 없는 값이라 자동으로 돌아가요.
    const price = D.car.SKT.list.find(d => d.code === 'SM-S931N').price;
    const big = at('SM-S931N512', String(price + 10000));
    assert.equal(big.cardAmt, price + 10000);
    go(big, '256GB');
    assert.equal(big.cardAuto, true);
    // 카드를 제휴카드로 쓰지 않으면 전과 같아요.
    const none = startM(D, { devc: 'SM-S931N' });
    go(none, '512GB');
    assert.deepEqual([none.card, none.cardAuto], ['없음', true]);
  });
});

describe('색상 (단말이 바뀐 뒤)', () => {
  test('colorKeep: 새 단말의 색상 목록에 있는 이름만 남기고, 없거나 목록을 모르면 빈 글(전체 점검 CONSULT-1)', () => {
    const D = data();
    const colors = D.colorImg['SM-S931N'];
    assert.equal(X.colorKeep(colors, '실버 섀도우'), '실버 섀도우');
    assert.equal(X.colorKeep(colors, '아이시 블루'), '아이시 블루');
    assert.equal(X.colorKeep(colors, '데저트 티타늄'), '', '다른 기종의 색 이름은 남기지 않아요');
    assert.equal(X.colorKeep(colors, ''), '');
    assert.equal(X.colorKeep([], '실버 섀도우'), '', '색상이 없는 단말');
    for (const unknown of [null, undefined, 'down']) assert.equal(X.colorKeep(unknown, '실버 섀도우'), '', '목록을 모르면 빈 글');
  });
});

describe('부가3 (목록에서만 골라요)', () => {
  const list = [['V 컬러링', '부가3 · 1,650원'], ['T 우주패스 올리브영&스타벅스', '부가1 · 9,900원'], ['T 우주패스 mini', '부가1 · 4,900원']];
  test('a3Pick: 목록 이름과 같을 때만(띄어쓰기 · 대소문자는 봐줘요) 그 이름, 아니면 빈 글(전체 점검 CONSULT-2 · CALC-1 · PAPER-3)', () => {
    assert.equal(X.a3Pick(list, 'V 컬러링'), 'V 컬러링');
    assert.equal(X.a3Pick(list, 'v 컬러링'), 'V 컬러링');
    assert.equal(X.a3Pick(list, ' V컬러링 '), 'V 컬러링');
    assert.equal(X.a3Pick(list, 't 우주패스 MINI'), 'T 우주패스 mini');
    assert.equal(X.a3Pick(list, 'V'), '');
    assert.equal(X.a3Pick(list, '우주패스'), '');
    assert.equal(X.a3Pick(list, 'V 컬'), '', '이름에서 두 글자가 빠진 글');
    assert.equal(X.a3Pick(list, '무료 부가'), '');
    assert.equal(X.a3Pick(list, ''), '');
    assert.equal(X.a3Pick(null, 'V 컬러링'), '');
    // 띄어쓰기만 다른 이름이 둘이면 글자까지 같은 쪽이 먼저예요.
    assert.equal(X.a3Pick([['가상 부가', ''], ['가상부가', '']], '가상부가'), '가상부가');
  });
  test('a3All: 계산 파일의 부가 전체 목록(화면 목록과 같은 글 · 같은 차례, 150줄에서 끊지 않아요)', () => {
    const D = data();
    const S = startM(D, { devc: 'SM-S931N' });
    const opts = calc.choices(D, S).a3;
    assert.ok(opts.length >= 4, '시험 자료에 부가가 있어야 이 시험이 뭔가를 봐요');
    assert.deepEqual(X.a3All(D, S), opts);
    for (const [name] of opts) assert.equal(X.a3Pick(X.a3All(D, S), name), name);
    assert.equal(X.a3Pick(X.a3All(D, S), 'v 컬러링'), 'V 컬러링');
    assert.equal(X.a3Pick(X.a3All(D, S), 'V 컬'), '');
    assert.deepEqual(X.a3All(D, startM(D, { mode: 'w' })), [], '유선에는 부가3이 없어요');
    // 목록이 150줄을 넘어도 뒤쪽 이름을 고를 수 있어요.
    const many = structuredClone(FX.admin);
    many.adds = Array.from({ length: 160 }, (_, i) => ['SK', '부가3', `가상부가${String(i).padStart(3, '0')}`, 1100, false, true]);
    const D2 = calc.prepare(structuredClone(FX.snap), many);
    const S2 = startM(D2, { devc: 'SM-S931N' });
    const shown = calc.choices(D2, S2).a3;
    const all = X.a3All(D2, S2);
    assert.equal(shown.length, 150);
    assert.ok(all.length >= 160, `${all.length}`);
    assert.deepEqual(all.slice(0, 150), shown);
    const late = all[all.length - 1][0];
    assert.ok(!shown.some(x => x[0] === late));
    assert.equal(X.a3Pick(all, late), late);
  });
  test('a3Items: 줄마다 이름과 [부가N · 요금] 글 그대로(이름 길이로 자르지 않아요, 전체 점검 CALC-2)', () => {
    const r = X.a3Items(list, '');
    assert.deepEqual(r.map(x => [x.v, x.t]), list.map(x => [x[0], x[0]]));
    assert.deepEqual(r.map(x => x.s), ['부가3 · 1,650원', '부가1 · 9,900원', '부가1 · 4,900원']);
    assert.ok(r[0].s.endsWith('1,650원') && r[1].s.endsWith('9,900원'));
    assert.deepEqual(X.a3Items(list, '컬러').map(x => x.v), ['V 컬러링']);
    assert.deepEqual(X.a3Items(list, ' 우주 패스 ').map(x => x.v), ['T 우주패스 올리브영&스타벅스', 'T 우주패스 mini']);
    assert.deepEqual(X.a3Items(list, 'MINI').map(x => x.v), ['T 우주패스 mini']);
    assert.deepEqual(X.a3Items(list, '부가3').map(x => x.v), ['V 컬러링'], '부가1·2·3 이름표로도 찾아요');
    assert.deepEqual(X.a3Items(list, '없는 글'), []);
    assert.deepEqual(X.a3Items(null, ''), []);
  });
  test('a3Label: 목록에 없는 이름(옛 견적 · 즐겨찾기)은 내역 줄에 목록에 없음 · 0원이라고 붙여요', () => {
    assert.equal(X.a3Label(list, 'V 컬러링'), '부가3 · V 컬러링');
    assert.equal(X.a3Label(list, '옛 부가'), '부가3 · 옛 부가 (목록에 없음 · 0원)');
    assert.equal(X.a3Label(list, 'v 컬러링'), '부가3 · v 컬러링 (목록에 없음 · 0원)', '요금은 글자까지 같은 이름으로 찾아요');
    assert.equal(X.a3Label(null, '옛 부가'), '부가3 · 옛 부가 (목록에 없음 · 0원)');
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
  test('recentState: 다른 날 불러오면 그때 고른 변경일 · 해지일은 비워서 오늘 기준으로 다시 잡아요(전체 점검 PAPER-1)', () => {
    const D = data();
    const S = startM(D, { devc: 'SM-S931N', addAuto: false, a1: 'T 우주패스 mini' });
    calc.apply(D, S, 'chPlan', '5GX 슬림');
    calc.apply(D, S, 'chPlanD', '2027-06-05');
    calc.apply(D, S, 'chPlan2', '5GX 레귤러');
    calc.apply(D, S, 'chPlanD2', '2027-09-01');
    calc.apply(D, S, 'chOff', ['a1', true]);
    calc.apply(D, S, 'chOffD', ['a1', '2027-03-11']);
    Object.assign(S, { chWdI: '2027-01-02', chWdT: '2027-01-03', chWdT2: '2027-01-04', chWdX: '2027-01-05', chWdC: '2027-01-06' });
    const o = X.snapOf(S);
    const before = structuredClone(o);
    const S2 = X.recentState(D, o);
    assert.deepEqual(o, before, '받은 값은 그대로');
    assert.deepEqual([S2.chPlanD, S2.chPlanD2], ['', '']);
    assert.deepEqual(S2.chOffD, {});
    assert.deepEqual([S2.chWdI, S2.chWdT, S2.chWdT2, S2.chWdX, S2.chWdC], ['', '', '', '', '']);
    assert.deepEqual([S2.chPlan, S2.chPlan2, S2.chOff], ['5GX 슬림', '5GX 레귤러', ['a1']], '고른 요금제 · 해지 체크는 그대로');
    // 같은 날 불러오면 날짜도 그때 그대로예요.
    const S3 = X.recentState(D, o, true);
    assert.deepEqual([S3.chPlanD, S3.chPlanD2], ['2027-06-05', '2027-09-01']);
    assert.deepEqual(S3.chOffD, { a1: '2027-03-11' });
    assert.deepEqual([S3.chWdI, S3.chWdT, S3.chWdT2, S3.chWdX, S3.chWdC], ['2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05', '2027-01-06']);
    assert.deepEqual([S3.planAuto, S3.insAuto, S3.addAuto, S3.combAuto], [false, false, false, false]);
    assert.deepEqual([S2.planAuto, S2.insAuto, S2.addAuto, S2.combAuto], [false, false, false, false]);
  });
  test('sameKstDay: 최근 견적을 남긴 날이 오늘(한국 날짜)인지, 이상한 값은 아니라고 봐요(전체 점검 PAPER-1)', () => {
    const t = Date.UTC(2026, 11, 7, 15, 10); // 한국 12월 8일 00:10
    assert.equal(X.sameKstDay(t, Date.UTC(2026, 11, 8, 14, 50)), true, '한국 12월 8일 23:50');
    assert.equal(X.sameKstDay(t, Date.UTC(2026, 11, 8, 15, 10)), false, '한국 12월 9일 00:10');
    assert.equal(X.sameKstDay(t - 20 * 60000, t), false, '한국 12월 7일 23:50');
    assert.equal(X.sameKstDay(t, t), true);
    for (const bad of [NaN, Infinity, undefined, null, '오늘', 1e300]) assert.equal(X.sameKstDay(bad, t), false);
  });
  test('favState: 즐겨찾기는 앞 손님의 선납 · 추가지원금 · 결합 · 변경 계획 · 색상 위가 아니라 새 상담에 불러와요(전체 점검 CONSULT-4)', () => {
    const D = data();
    const o = calc.favPick(startM(D, { devc: 'SM-S931N', dc: '선24', pay: '할부', mon: 24, mons: 24 }));
    const fresh = calc.favApply(D, calc.newState(), structuredClone(o));
    const want = calc.quote(D, fresh).cur.total;
    for (const ext of [['extOn', true], ['ext', '70,000']]) {
      const used = startM(D, { devc: 'SM-S938N', pay: '할부', mon: 24, mons: 24 });
      calc.apply(D, used, ext[0], ext[1]);
      calc.apply(D, used, 'pre', '100,000');
      calc.apply(D, used, 'csComb', '온가족할인');
      calc.apply(D, used, 'chOff', ['ins', true]);
      calc.apply(D, used, 'chPlan', '5GX 슬림');
      Object.assign(used, { color: '아이시 블루', mob: '가상 연계 모델', mobFee: 89000 });
      const dirty = calc.favApply(D, structuredClone(used), structuredClone(o));
      assert.notEqual(calc.quote(D, dirty).cur.total, want, '쓰던 상담 위에 불러오면 금액이 달라요(이 시험이 뭔가를 봐요)');
      const before = structuredClone(o);
      const usedBefore = structuredClone(used);
      const S2 = X.favState(D, used, o);
      assert.deepEqual(o, before, '받은 즐겨찾기는 그대로');
      assert.deepEqual(used, usedBefore, '쓰던 상담도 그대로');
      assert.equal(calc.quote(D, S2).cur.total, want, ext[0]);
      for (const k of ['ext', 'extOff', 'extMan', 'pre', 'chOff', 'chPlan', 'csComb', 'color', 'devc', 'plan']) {
        assert.deepEqual(S2[k], fresh[k], k);
      }
      assert.deepEqual([S2.mob, S2.mobFee], ['가상 연계 모델', 89000], '연계 모바일 값은 그대로');
    }
    // 유선 즐겨찾기는 색상 칸에 연계 모델명을 그대로 둬요.
    const w = calc.favPick(calc.settle(D, Object.assign(calc.newState(), { mode: 'w', wcar: 'SKB', wtyp: '번들', inet: 'skb-i500' })));
    const S3 = X.favState(D, Object.assign(startM(D, { devc: 'SM-S931N' }), { color: '아이시 블루', mob: '가상 연계 모델', mobFee: 89000 }), w);
    assert.deepEqual([S3.mode, S3.color, S3.mob], ['w', '가상 연계 모델', '가상 연계 모델']);
  });
  test('favState: [이어서 세컨 상담]이 채운 모단말 요금제는 세컨 즐겨찾기를 불러와도 남아요(전체 점검 CONSULT-4 검토)', () => {
    const D = data();
    const S = startM(D, { devc: 'SM-S931N' });
    const Q = calc.quote(D, S);
    calc.nextSale(D, S, Q, 's');
    assert.ok(S.pbenefit && S.pbenefit === Q.cur.plan, '이어서 세컨 상담이 모단말 요금제를 채워요(이 시험이 뭔가를 봐요)');
    const sec = calc.favPick(calc.settle(D, Object.assign(calc.newState(), { mode: 's', devc: 'SM-L705N' })));
    const before = structuredClone(S);
    const S2 = X.favState(D, S, sec);
    assert.deepEqual(S, before, '쓰던 상담은 그대로');
    assert.deepEqual([S2.mode, S2.devc, S2.pbenefit, S2.mob, S2.mobFee], ['s', 'SM-L705N', Q.cur.plan, Q.cur.code, Q.cur.fee]);
    assert.equal(calc.quote(D, S2).cur.benefit, Q.cur.plan, '접수로 가는 모단말 요금제 칸');
    // 모바일 · 유선 즐겨찾기에는 모단말 요금제 칸이 없어요. 남기지 않아요.
    const mob = calc.favPick(startM(D, { devc: 'SM-S938N' }));
    assert.equal(X.favState(D, S, mob).pbenefit, '');
    const w = calc.favPick(calc.settle(D, Object.assign(calc.newState(), { mode: 'w', wcar: 'SKB', wtyp: '번들', inet: 'skb-i500' })));
    assert.equal(X.favState(D, S, w).pbenefit, '');
    // 쓰던 상담이 세컨이 아니면 세컨 즐겨찾기를 불러와도 빈 글이에요.
    const M = Object.assign(startM(D, { devc: 'SM-S931N' }), { pbenefit: '앞 상담 글' });
    assert.equal(X.favState(D, M, sec).pbenefit, '');
  });
  test('extCut: 손으로 넣은 추가지원금이 잘렸을 때만 칸 아래 안내 글(전체 점검 CALC-3)', () => {
    const D = data();
    const S = startM(D, { devc: 'SM-S931N' });
    assert.equal(X.extCut(S, calc.quote(D, S)), '', '자동 값은 잘리지 않아요');
    calc.apply(D, S, 'ext', '1,000,000');
    assert.equal(X.extCut(S, calc.quote(D, S)), '추가지원금은 출고가 − 공시지원금 655,000원까지만 들어가요');
    calc.apply(D, S, 'dcT', '선');
    assert.equal(X.extCut(S, calc.quote(D, S)), '', '선택약정이면 다 들어가요');
    calc.apply(D, S, 'dcT', '공시');
    calc.apply(D, S, 'ext', '655,000');
    assert.equal(X.extCut(S, calc.quote(D, S)), '', '딱 나머지는 다 들어가요');
    calc.apply(D, S, 'ext', '1,000,000');
    calc.apply(D, S, 'extOn', true);
    assert.equal(X.extCut(S, calc.quote(D, S)), '', '꺼 두면 안내도 없어요');
    assert.equal(X.extCut(S, null), '');
  });
  test('supEdit: 공시지원금을 자료와 다르게 고쳤을 때만 { auto, now }(전체 점검 CONSULT-15 · CALC-5)', () => {
    const D = data();
    const S = startM(D, { devc: 'SM-S931N' });
    assert.equal(X.supEdit(S, calc.quote(D, S)), null);
    calc.apply(D, S, 'supX', '600,000');
    assert.deepEqual(X.supEdit(S, calc.quote(D, S)), { auto: 500000, now: 600000 });
    calc.apply(D, S, 'supX', '500,000');
    assert.equal(X.supEdit(S, calc.quote(D, S)), null, '자료와 같은 금액이면 고친 것이 아니에요');
    calc.apply(D, S, 'supX', '600,000');
    calc.apply(D, S, 'plan', '5GX 슬림');
    assert.equal(X.supEdit(S, calc.quote(D, S)), null, '요금제를 바꾸면 고친 값은 풀려요');
    assert.equal(X.supEdit(S, null), null);
    const W = calc.settle(D, Object.assign(calc.newState(), { mode: 'w', wcar: 'SKB', wtyp: '번들', inet: 'skb-i500', tv: 'skb-t3', stb: 'skb-s1' }));
    assert.equal(X.supEdit(W, calc.quoteWired(D, W)), null);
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
      assert.equal(v.lines.length, 2, '카드가 없으면 두 줄');
    }
  });
  test('모바일 제휴카드: 카드로 내는 금액과 카드사 할부 줄이 있어요(현금가 0원만 보이지 않게, 전체 점검 CALC-4)', () => {
    const D = data();
    for (const o of [{ devc: 'SM-S931N' }, { devc: 'SM-S931N', pay: '할부', mon: 24, mons: 24 }]) {
      const S = startM(D, o);
      calc.apply(D, S, 'card', '제휴카드');
      const Q = calc.quote(D, S);
      assert.ok(Q.sel.card > 0 && Q.cardM > 0, '카드가가 있어야 이 시험이 뭔가를 봐요');
      const v = X.showView(S, Q);
      const p = X.payShow(Q.sel, Q.n);
      assert.equal(v.lines.length, 3);
      assert.equal(v.lines[1], `${p.k} ${p.v.toLocaleString('ko-KR')}원`);
      assert.equal(v.lines[2],
        `제휴카드 할부 ${Q.sel.card.toLocaleString('ko-KR')}원 (카드사 24개월 · 월 약 ${Q.cardM.toLocaleString('ko-KR')}원)`);
    }
    const S = startM(D, { devc: 'SM-S931N' });
    calc.apply(D, S, 'card', 'DC카드');
    assert.equal(X.showView(S, calc.quote(D, S)).lines.length, 2, 'DC카드는 기기값을 카드로 내지 않아요');
  });
  // 설치 전 점검 PCCONSULT-8: 할부에서 오늘 낼 선납 현금이 손님 화면에 없어, 손님이 할부원금만 내면 되는 줄 알았어요.
  test('할부 선납: 오늘 낼 선납 현금 줄이 있어요, 현금 · 선납 없음은 전과 같아요', () => {
    const D = data();
    const S = startM(D, { devc: 'SM-S931N' });
    calc.apply(D, S, 'pay', '할부');
    calc.apply(D, S, 'pre', '300000');
    const Q = calc.quote(D, S);
    assert.deepEqual([Q.sel.cash, Q.sel.P], [300000, 205000]);
    assert.deepEqual(X.showView(S, Q).lines.slice(1), ['할부원금 205,000원', '선납 현금 300,000원']);
    // 제휴카드와 같이 써도 두 줄 다 보여요(선납 먼저).
    calc.apply(D, S, 'card', '제휴카드');
    calc.apply(D, S, 'cardAmt', '100000');
    const Q2 = calc.quote(D, S);
    const l2 = X.showView(S, Q2).lines;
    assert.equal(l2.length, 4);
    assert.equal(l2[2], '선납 현금 300,000원');
    assert.ok(l2[3].startsWith('제휴카드 할부 100,000원 '), l2[3]);
    // 현금이면 기기값이 이미 '현금가' 줄이에요. 할부인데 선납이 없으면 줄이 없어요.
    const cash = startM(D, { devc: 'SM-S931N' });
    assert.ok(!X.showView(cash, calc.quote(D, cash)).lines.some(l => l.includes('선납')));
    const zero = startM(D, { devc: 'SM-S931N' });
    calc.apply(D, zero, 'pay', '할부');
    assert.equal(X.showView(zero, calc.quote(D, zero)).lines.length, 2);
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

// 전체 점검 2차 UX-15: 월 납부 표의 요금제 이름 · 날짜 아래 글은 손님에게 읽어 주는 글이에요. 12px보다 작지 않게요.
test('cs_plan_small_text: 월 납부 표의 작은 글(요금제 이름 · 머리 글)은 12px 이상이에요', () => {
  const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  for (const sel of ['.cs-plan small', '.cs-plan .nm']) {
    const m = css.match(new RegExp(`(^|\\n)${sel.replace(/[.]/g, '\\.')} \\{([^}]*)\\}`));
    assert.ok(m, `${sel} 규칙이 없어요`);
    const px = /font-size:\s*(\d+(?:\.\d+)?)px/.exec(m[2]);
    assert.ok(px, `${sel}에 font-size(px)가 없어요`);
    assert.ok(Number(px[1]) >= 12, `${sel}의 글씨가 ${px[1]}px예요`);
  }
});
