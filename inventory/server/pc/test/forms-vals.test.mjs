// 판매 ③ 계획 B Task 3: 서식지에 찍는 값·체크·이름(약속 1-5), 지문(설계 5-6), 시험 값(설계 5-8),
// 유선 표준안내서 금액(wStd·wPen). 견적은 판매 ① 지어낸 자료(sales-fixture.json)로 계산한 것이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as calc from '../sales-calc.js';
import { formVals, fingerprint, testForm, CUSTOMER_PREFIX, wBase, wStd, wPen, WBASE, WPEN_R, stOf, printHead } from '../forms-vals.js';
import { cond, textOf, hitOf, diffPrint } from '../forms-kit.js';

const FX = JSON.parse(fs.readFileSync(new URL('./sales-fixture.json', import.meta.url), 'utf8'));
const KIT = JSON.parse(fs.readFileSync(new URL('./forms-kit.json', import.meta.url), 'utf8'));

const seen = []; // no_customer_keys가 모든 결과를 봐요.
const keep = (r) => {
  seen.push(r);
  return r;
};

function quoteOf(o, steps) {
  const D = calc.prepare(structuredClone(FX.snap), structuredClone(FX.admin));
  const S = calc.settle(D, Object.assign(calc.newState(), o));
  for (const [k, v] of steps) {
    calc.apply(D, S, k, v);
    calc.settle(D, S);
  }
  const Q = calc.quote(D, S);
  const planRow = D.car[S.car].plans.find((p) => p[0] === S.plan) || null;
  return { D, S, Q, planRow };
}

const DEAL = { agency: 'AB', prev_car: '', serial: 'ab-12 34', serial_later: false, usim: 'U1234' };
const WHO = { store: '굳폰 창동', seller: '김시험', phone: '02-000-0000' };

function mobileInput(q, o = {}) {
  return {
    mode: q.S.mode, cur: q.Q.cur, S: q.S, D: q.D, deal: { ...DEAL, ...(o.deal || {}) }, kind: '개인', age: '성인',
    who: WHO, agencyForm: '에이비대리점', storeOn: true, date: '2026-12-08', time: '09:05', planRow: q.planRow, card: null,
    ...o,
    ...(o.deal ? { deal: { ...DEAL, ...o.deal } } : {}),
  };
}

// SKT 이동 공시 할부 24 · 제휴카드 카드가 50,000 · 선납 0 · 보험 1 · 부가 1
const M1 = quoteOf({ devc: 'SM-S931N', addAuto: false, a1: 'T 우주패스 mini' }, [
  ['typ', 'mnp'], ['pay', '할부'], ['ins', 'T 올케어플러스 6 고급'], ['card', '제휴카드'], ['cardSel', '0'], ['cardAmt', '50000'],
]);
// SKT 기변 선택약정 12 현금
const M2 = quoteOf({ devc: 'SM-S931N' }, [['typ', 'chg'], ['dcM', '12'], ['pay', '현금']]);

test('mobile_vals_table', () => {
  assert.equal(M1.Q.cur.cardAmt, 50000, '견적 바탕');
  const card = { kind: '제휴카드', name: '[삼성] T 라이트 삼성카드', amt: 50000, disc: 20000, tier: 30 };
  const { vals: v, c, n, card_info } = keep(formVals(mobileInput(M1, { card })));
  const want = {
    store: '굳폰 창동', seller: '김시험', sphone: '02-000-0000', agency: '에이비대리점', agstore: '에이비대리점 / 굳폰 창동',
    model: 'SM-S931N 256GB', serial: 'AB1234', model_serial: 'SM-S931N 256GB / AB1234', usim: 'U1234',
    plan: '5GX 프라임(T 우주)', fee: '89,000', dcAll: '50,000', term: '24', preCard: '0 / 50,000',
    cardAmt: '50,000', cardMons: '24', monsK: '24개월',
    adds: 'T 올케어플러스 6 고급 / T 우주패스 mini', adds3: 'T 우주패스 mini',
    pdata: '무제한', pvoice: '집/이동전화 무제한', psms: '기본제공',
    price: '1,155,000', sup: '500,000', ext: '150,000', supTot: '650,000', card: '50,000', pre: '0', P: '455,000',
    devAmt: '455,000', mons: '24', m: '20,150', intr: '28,600', f: '89,000', disc: '0', tot: '109,150', dcTot: '',
    y: '2026', mo: '12', d: '8', y1: '6', yy: '26', d2: '08', ykr: '2026년', mokr: '12월', dkr: '8일', ymd: '2026.12.8', time: '09:05',
    usimFee: '7,700', dev: '갤럭시 S25 256GB', dcLabel: '공시지원금', payType: '할부개통',
    insName: 'T 올케어플러스 6 고급', a1: 'T 우주패스 mini', a2: '', a3: '',
    gsAmt: '500,000', dc24: '534,000', mH: '20,150', PH: '455,000', intrH: '28,600', monsH: '24', mon1: '1',
    preC: '0', supGs: '650,000', cashPrice: '505,000', gsSup: '500,000', gsExt: '150,000', gsTot: '650,000', syExt: '',
    buy: '455,000', cashH: '', pen12g: '433,333', pen18g: '216,667', pen12s: '', pen18s: '',
  };
  assert.deepEqual(v, want);
  assert.equal(c.mnp, true);
  assert.equal(c.gs, true);
  assert.equal(c.hal, true);
  assert.equal(c.card, true);
  assert.equal(c['1'], true);
  assert.deepEqual(n, { ins: 't올케어플러스6고급' });
  assert.equal(card_info, '제휴카드 · [삼성] T 라이트 삼성카드 · 카드가 50,000원');
  const disc = formVals(mobileInput(M1, { card: { kind: '할인카드', name: 'X 카드', amt: 0, disc: 15000, tier: 30 } }));
  assert.equal(disc.card_info, '할인카드 · X 카드 · 월 15,000원 할인 (실적 30만원)');
  assert.equal(formVals(mobileInput(M1, { card: { kind: '할인카드', name: 'Y', amt: 0, disc: 0, tier: null } })).card_info, '할인카드 · Y');
});

test('mobile_sy12_cash', () => {
  const { vals: v, c } = keep(formVals(mobileInput(M2)));
  assert.equal(M2.S.dc, '선12');
  assert.equal(v.term, '12');
  assert.equal(v.mons, '');
  assert.equal(v.monsK, '');
  assert.equal(v.mH, '0');
  assert.equal(v.PH, '0');
  assert.equal(v.monsH, '');
  assert.equal(v.mon1, '');
  assert.equal(v.cashPrice, '1,005,000');
  assert.equal(v.cashH, '1,005,000');
  assert.equal(v.buy, '1,005,000');
  assert.equal(v.pen12s, '267,000');
  assert.equal(v.pen18s, '400,500');
  assert.equal(v.pen12g, '');
  assert.equal(v.gsSup, '');
  assert.equal(v.syExt, '150,000');
  assert.equal(v.dcTot, '267,000', 'floor(89000×0.25/10)×10×12');
  assert.equal(v.f, '66,750');
  assert.equal(v.tot, '66,750');
  assert.equal(v.payType, '현금개통');
  assert.equal(v.dcLabel, '선택약정');
  assert.equal(v.cardAmt, '');
  assert.equal(v.cardMons, '');
  for (const k of ['sy', 's12', 'hyun', 'chg', '1']) assert.equal(c[k], true, k);
  for (const k of ['gs', 's24', 'hal', 'new', 'mnp', 'card']) assert.equal(c[k], false, k);
});

// 전체 점검 CALC-3: 손으로 넣은 추가지원금이 출고가 − 공시지원금보다 커도 종이의 지원금 합은 출고가를 넘지 않아요.
test('mobile_ext_over_rest', () => {
  const q = quoteOf({ devc: 'SM-S931N' }, [['typ', 'mnp'], ['pay', '현금'], ['ext', '1,000,000']]);
  assert.deepEqual([q.Q.cur.price, q.Q.cur.sup, q.S.ext], [1155000, 500000, 1000000], '견적 바탕');
  const { vals: v } = keep(formVals(mobileInput(q)));
  assert.equal(v.ext, '655,000');
  assert.equal(v.gsExt, '655,000');
  assert.equal(v.supTot, '1,155,000');
  assert.equal(v.gsTot, '1,155,000');
  assert.equal(v.pen12g, '770,000', '1,155,000 × 12 / 18');
  assert.equal(v.pen18g, '385,000', '1,155,000 × 6 / 18');
  assert.equal(v.cashPrice, '0');
});

// 전체 점검 2차 CALC-9: 현금 결제는 10원 아래를 버려요(화면 현금가 · 접수). 종이의 현금 구매가도 같은 금액이어야 해요.
test('mobile_cash_floor10', () => {
  const q = quoteOf({ devc: 'SM-S931N' }, [['typ', 'mnp'], ['pay', '현금'], ['ext', '123,457']]);
  assert.deepEqual([q.Q.cur.price - q.Q.cur.sup - q.Q.cur.ext, q.Q.cur.cash], [531543, 531540], '견적 바탕');
  const { vals: v } = keep(formVals(mobileInput(q)));
  assert.equal(v.cashPrice, '531,540');
  assert.equal(v.cashH, '531,540');
  assert.equal(v.buy, '531,540');
  assert.equal(v.pre, '531,540', '화면 현금가');
  // 제휴카드를 같이 쓰면 화면의 현금가 + 카드가예요.
  const qc = quoteOf({ devc: 'SM-S931N' }, [['typ', 'mnp'], ['pay', '현금'], ['ext', '123,457'], ['card', '제휴카드'], ['cardSel', '0'], ['cardAmt', '100000']]);
  assert.deepEqual([qc.Q.cur.cash, qc.Q.cur.cardAmt], [431540, 100000], '견적 바탕');
  const vc = keep(formVals(mobileInput(qc))).vals;
  assert.equal(vc.cashPrice, '531,540');
  assert.equal(vc.buy, '531,540');
  // 할부는 버리지 않아요(10원 아래는 할부원금에 들어가요): 현금 구매가 − 선납 − 카드가 = 할부원금 그대로예요.
  const qi = quoteOf({ devc: 'SM-S931N' }, [['typ', 'mnp'], ['pay', '할부'], ['ext', '123,457']]);
  const vi = keep(formVals(mobileInput(qi))).vals;
  assert.equal(vi.cashPrice, '531,543');
  assert.equal(vi.P, '531,543');
  assert.equal(vi.buy, '531,543');
});

// 점검 PAPER-4: 현금 결제는 계산 파일이 10원 아래를 버려요(504,995 → 504,990). 서식지의 현금가 칸도 같은 금액이어야
// 해요(견적서 · 접수와 1~9원 어긋나지 않게). 할부는 버린 몫이 할부원금에 들어가므로 그대로예요.
test('cash_floor_10won: 현금 결제 서식지 금액은 10원 아래를 버린 값(할부는 그대로)', () => {
  const steps = (pay) => [['typ', 'mnp'], ['pay', pay], ['ext', '150005']];
  const cashQ = quoteOf({ devc: 'SM-S931N', insAuto: false, addAuto: false }, steps('현금'));
  assert.equal(cashQ.Q.cur.cash, 504990, '견적 바탕(1,155,000 − 500,000 − 150,005 = 504,995 → 504,990)');
  const { vals: v } = keep(formVals(mobileInput(cashQ)));
  for (const k of ['cashPrice', 'buy', 'cashH', 'pre', 'preC', 'devAmt']) assert.equal(v[k], '504,990', k);
  const halQ = quoteOf({ devc: 'SM-S931N', insAuto: false, addAuto: false }, steps('할부'));
  assert.equal(halQ.Q.cur.P, 504995, '할부 견적 바탕');
  const { vals: h } = keep(formVals(mobileInput(halQ)));
  assert.equal(h.buy, '504,995');
  assert.equal(h.P, '504,995');
  assert.equal(h.cashPrice, '504,995', '할부는 현금가 = 할부원금(선납 · 카드 없음)');
  assert.equal(h.devAmt, '504,995');
  assert.equal(h.cashH, '');
  // 현금 + 제휴카드: 기기 금액(devAmt)은 받은 현금(pre)과 같아요.
  const cardQ = quoteOf({ devc: 'SM-S931N', insAuto: false, addAuto: false },
    [...steps('현금'), ['card', '제휴카드'], ['cardSel', '0'], ['cardAmt', '50000']]);
  assert.equal(cardQ.Q.cur.cash, 454990, '카드 견적 바탕');
  const { vals: cv } = keep(formVals(mobileInput(cardQ)));
  assert.equal(cv.devAmt, '454,990');
  assert.equal(cv.pre, '454,990');
  assert.equal(cv.cashPrice, '504,990');
});

test('checks_table', () => {
  const base = mobileInput(M1);
  const ck = (curPatch = {}, o = {}) => keep(formVals({ ...base, cur: { ...base.cur, ...curPatch }, ...o })).c;
  assert.equal(ck({ ext: 0 }).ext, false);
  assert.equal(ck().ext, true);
  assert.equal(ck({ cardAmt: 0 }).card, false);
  const tab = ck({ plan: '태블릿 29' });
  assert.equal(tab.tabT24, true);
  assert.equal(tab.tabT12, false);
  assert.equal(ck({ plan: '테블릿45' }).tabT24, true);
  assert.equal(ck({ plan: '태블릿 29' }, { S: { ...base.S, dc: '선12' } }).tabT12, true);
  assert.equal(ck({ plan: 'LTE 데이터 전용' }).tabL24, true);
  assert.equal(ck({ plan: 'lte데이터함께쓰기' }).tabL24, true);
  assert.equal(ck({ plan: '5GX 프라임' }).tabL24, false);
  assert.equal(ck({ ins: '폰 안심 패스' }).lgSafe, true);
  assert.equal(ck({ ins: '폰 안심 패스' }).lgSafe0, false);
  assert.equal(ck({ ins: '' }).lgSafe0, true);
  assert.equal(ck({ ins: '폰교체 패스' }).lgChg, true);
  assert.equal(ck({ ins: '', plan: '5G 폰 교체 요금' }).lgChg, true);
  assert.equal(ck({ ins: '' }).lgChg0, true);
  const prev = (p, typ = 'mnp') => ck({}, { deal: { ...DEAL, prev_car: p }, S: { ...base.S, typ } });
  assert.equal(prev('알뜰').pMV, true);
  assert.equal(prev('SK').pSK, true);
  assert.equal(prev('KT').pKT, true);
  assert.equal(prev('LG').pLG, true);
  assert.equal(prev('SK', 'chg').pSK, false, '이동일 때만');
  const pv = prev('');
  assert.deepEqual([pv.pSK, pv.pKT, pv.pLG, pv.pMV], [false, false, false, false]);
  const us = (u) => {
    const c = ck({}, { deal: { ...DEAL, usim: u } });
    return [c.usimN, c.usimO, c.esim];
  };
  assert.deepEqual(us('eSIM'), [false, false, true]);
  assert.deepEqual(us('기존'), [false, true, false]);
  assert.deepEqual(us('U1234'), [true, false, false]);
  assert.deepEqual(us(''), [false, false, false]);
  const e = keep(formVals({ ...base, deal: { ...DEAL, usim: 'eSIM' } })).vals;
  assert.equal(e.usim, '');
  assert.equal(e.usimFee, '2,750');
  assert.equal(keep(formVals({ ...base, deal: { ...DEAL, usim: '기존' } })).vals.usimFee, '');
  for (const t of ['new', 'mnp', 'chg']) {
    const c = ck({}, { S: { ...base.S, typ: t } });
    assert.deepEqual([c.new, c.mnp, c.chg], ['new', 'mnp', 'chg'].map((x) => x === t), t);
  }
  const s24 = ck({}, { S: { ...base.S, dc: '선24' } });
  assert.deepEqual([s24.gs, s24.sy, s24.s12, s24.s24], [false, true, false, true]);
});

test('kt_ins_prefix', () => {
  const base = mobileInput(M1);
  const kt = keep(formVals({ ...base, S: { ...base.S, car: 'KT' }, cur: { ...base.cur, ins: '고급' } })).vals;
  assert.equal(kt.insName, '365 폰케어 고급');
  assert.ok(kt.adds.startsWith('365 폰케어 고급 / '));
  const sk = keep(formVals({ ...base, cur: { ...base.cur, ins: '고급' } })).vals;
  assert.equal(sk.insName, '고급');
  assert.equal(keep(formVals({ ...base, cur: { ...base.cur, ins: '미가입' } })).vals.insName, '');
});

test('store_off_blanks', () => {
  const v = keep(formVals(mobileInput(M1, { storeOn: false }))).vals;
  assert.deepEqual([v.store, v.seller, v.sphone], ['', '', '']);
  assert.equal(v.agstore, '에이비대리점');
  assert.equal(keep(formVals(mobileInput(M1, { storeOn: false, agencyForm: '' }))).vals.agstore, '');
});

test('serial_later_blank', () => {
  const v = keep(formVals(mobileInput(M1, { deal: { serial_later: true } }))).vals;
  assert.equal(v.serial, '');
  assert.equal(v.model_serial, 'SM-S931N 256GB');
  assert.equal(keep(formVals(mobileInput(M1, { deal: { serial: '??' } }))).vals.serial, '', '다듬지 못하면 빈칸');
});

test('corp_is_adult', () => {
  const { c } = keep(formVals(mobileInput(M1, { kind: '법인', age: '성인' })));
  assert.equal(c.me, true);
  assert.equal(c.minor, false);
});

test('minor_by_age', () => {
  const a = keep(formVals(mobileInput(M1, { kind: '개인', age: '청소년' }))).c;
  assert.deepEqual([a.me, a.minor], [false, true]);
  const b = keep(formVals(mobileInput(M1, { kind: '미성년자', age: '성인' }))).c;
  assert.deepEqual([b.me, b.minor], [false, true]);
});

// 유선: 지어낸 QW.cur(시험 이름은 무약정 표에 없어요).
const WCUR = {
  sk: '유선', car: 'SKT', typ: '단품', dev: '인터넷+TV', code: '', plan: '시험인터넷', fee: 33000, benefit: '시험결합', benefitFee: 5500,
  chg: '', ins: '시험TV', insFee: 16500, a1: '시험셋톱', a1Fee: 3300, a2: '', a2Fee: 0, a3: '', a3Fee: 0, addSum: 3300,
  wextra: '', install: 36000, bunI: 0, bunT: 0, instDc: 0, price: 0, dc: '유선', pay: '유선', total: 47300,
};
const wiredInput = (o = {}) => ({
  mode: 'w', cur: WCUR, S: { mode: 'w', wcar: 'SKB', wtyp: '단품', car: 'SKT' }, D: {}, deal: { ...DEAL }, kind: '개인', age: '성인',
  who: WHO, agencyForm: '에이비대리점', storeOn: true, date: '2026-12-18', time: '10:30', planRow: null, card: null, ...o,
});

test('wired_vals', () => {
  const { vals: v, c, n } = keep(formVals(wiredInput()));
  assert.equal(v.wsum, '[단품] 인터넷 시험인터넷 · TV 시험TV (셋톱 시험셋톱) · 결합 시험결합 · 월 47,300원 · 설치비 36,000원');
  assert.deepEqual(
    [v.wiF, v.wiR, v.wiDc, v.wiA, v.wtN, v.wtF, v.wtR, v.wtDc, v.wtA, v.wtot, v.winst, v.wterm],
    ['33,000', '', '5,500', '27,500', '시험TV', '16,500', '3,300', '', '19,800', '47,300', '36,000', '36'],
  );
  assert.deepEqual([v.wp12, v.wp36, v.wp48], ['63,800', '0', '0']);
  assert.deepEqual([v.osI, v.osT, v.wifiEtc, v.wifiName], ['1', '1', '', '']);
  assert.deepEqual([v.store, v.seller, v.sphone], ['굳폰 창동', '김시험', '02-000-0000']);
  assert.equal(v.sellerPh, '김시험 / 02-000-0000');
  assert.equal(v.wstore, '판매점 굳폰 창동 · 판매자 김시험 · 02-000-0000');
  assert.deepEqual([v.inet, v.tv, v.stb, v.tv2, v.stb2, v.comb], ['시험인터넷', '시험TV', '시험셋톱', '', '', '시험결합']);
  assert.deepEqual([v.y, v.yy, v.mo, v.d, v.ymd], ['2026', '26', '12', '18', '2026.12.18']);
  for (const k of ['1', 'me', 'inet', 'tv', 'comb', 'wnew', 'inetNew', 'tvNew']) assert.equal(c[k], true, k);
  for (const k of ['minor', 'tv2', 'wre', 'inetRe', 'tvRe', 'wifi', 'wifiEtc', 'wings']) assert.equal(c[k], false, k);
  assert.deepEqual(n, { inet: '시험인터넷', tv: '시험tv', stb: '시험셋톱', tv2: '', stb2: '', comb: '시험결합' });
  const two = keep(formVals(wiredInput({ cur: { ...WCUR, plan: '기가 와이파이 윙즈', a2: '시험TV2', a2Fee: 11000 } }))).vals;
  assert.equal(two.osT, '2');
  assert.equal(two.wtN, '시험TV / 시험TV2');
  assert.equal(two.wifiName, '와이파이 기본');
  const twoC = keep(formVals(wiredInput({ cur: { ...WCUR, plan: '기가 와이파이 윙즈' } }))).c;
  assert.deepEqual([twoC.wifi, twoC.wings, twoC.wifiEtc], [true, true, false]);
  const re = keep(formVals(wiredInput({ S: { mode: 'w', wcar: 'SKB', wtyp: '재약정', car: 'SKT' } }))).c;
  assert.deepEqual([re.wre, re.wnew, re.inetRe, re.tvRe], [true, false, true, true]);
  const none = keep(formVals(wiredInput({ cur: { ...WCUR, plan: '', ins: '', a1: '', fee: 0, insFee: 0, a1Fee: 0 } }))).vals;
  assert.deepEqual([none.wp12, none.wiF, none.wtN, none.osI, none.osT], ['', '', '', '', '']);
});

const TT = { SKB: { i: [[/시험인터넷/, 33000, 1100, 0]], t: [[/시험tv/, 22000]], s: [[/시험셋톱/, 4400]] } };
const TP = [[12, 0.3], [24, 0.6], [36, 1]];

test('wstd_with_table', () => {
  const o = {
    inet: '시험인터넷', tv: '시험TV', stb: '시험셋톱', tv2: '', stb2: '', iF: 30000, iDc: 5500, tDc: 0, dc: 5500,
    tvF: 16500, stbF: 3300, tv2F: 0, stb2F: 0,
  };
  assert.deepEqual(wBase('SKB', 'i', ' 시험 인터넷 ', TT), [33000, 1100, 0]);
  assert.equal(wBase('SKB', 'i', '없는것', TT), null);
  assert.equal(wBase('KT', 'i', '시험인터넷', TT), null);
  const st = wStd('SKB', o, TT);
  assert.deepEqual(st.I, { F: 33000, R: 1100, R3: 0, dc: 9600, A: 24500 });
  assert.deepEqual(st.T, { F: 22000, R: 4400, dc: 6600, A: 19800, P: 19800 });
  const sk = wPen('SKB', o, st, TT, TP);
  assert.equal(sk.d, 14000, 'SKB는 장비 할인을 빼요');
  assert.equal(sk.pen(12), 117600);
  assert.equal(sk.pen(24), 184800);
  assert.equal(sk.pen(36), 0);
  const KTT = { KT: TT.SKB };
  const kt = wPen('KT', o, wStd('KT', o, KTT), KTT, TP);
  assert.equal(kt.d, 16200, 'KT는 장비 할인을 넣어요');
  assert.equal(kt.pen(12), 136080);
  assert.equal(wPen('SKB', { ...o, inet: '', tv: '' }, st, TT, TP), null);
  // 진짜 표 모양: 통신사 셋, 줄마다 [정규식, 무약정, …]
  for (const car of ['SKB', 'KT', 'LGUPLUS']) {
    for (const k of ['i', 't', 's']) {
      for (const r of WBASE[car][k]) {
        assert.ok(r[0] instanceof RegExp, car + k);
        assert.equal(typeof r[1], 'number');
      }
    }
  }
  assert.equal(WPEN_R[WPEN_R.length - 1][0], 36);
});

test('wired_minor_kind_only', () => {
  const a = keep(formVals(wiredInput({ kind: '미성년자' }))).c;
  assert.deepEqual([a.me, a.minor], [false, true]);
  const b = keep(formVals(wiredInput({ kind: '개인', age: '청소년' }))).c;
  assert.deepEqual([b.me, b.minor], [true, false]);
});

test('fingerprint_shape', () => {
  const fp = fingerprint(mobileInput(M1));
  assert.deepEqual(Object.keys(fp), [
    '연령', '통신사', '유형', '전 통신사', '대리점', '단말', '일련번호', '유심', '요금제', '월 요금', '보험', '부가', '할인', '출고가', '지원금',
    '추가지원금', '카드', '선납', '할부원금', '할부개월', '월 할부금',
  ]);
  assert.equal(fp['연령'], '성인');
  assert.equal(fp['통신사'], 'SK');
  assert.equal(fp['유형'], '이동');
  assert.equal(fp['대리점'], '에이비대리점');
  assert.equal(fp['단말'], 'SM-S931N 256GB');
  assert.equal(fp['일련번호'], 'AB1234');
  assert.equal(fp['요금제'], '5GX 프라임(T 우주)');
  assert.equal(fp['월 요금'], '89,000');
  assert.equal(fp['보험'], 'T 올케어플러스 6 고급');
  assert.equal(fp['부가'], 'T 우주패스 mini');
  assert.equal(fp['카드'], '없음', '카드 값이 없으면 빈 글이 아니라 없음(없음 → 생김을 놓치지 않게)');
  assert.equal(fp['할인'], '공시');
  assert.equal(fp['할부개월'], '24');
  assert.equal(fp['월 할부금'], '20,150');
  assert.equal(fingerprint(mobileInput(M2))['할부개월'], '현금');
  for (const v of Object.values(fp)) assert.equal(typeof v, 'string');
  const w = fingerprint(wiredInput());
  assert.deepEqual(Object.keys(w), ['연령', '통신사', '유형', '대리점', '인터넷', 'TV', 'TV2', '결합', '원스톱', '추가판매', '월 요금']);
  assert.deepEqual(Object.values(w), ['성인', 'SKT', '단품', '에이비대리점', '시험인터넷', '시험TV', '', '시험결합', '없음', '없음', '47,300']);
});

// 점검 PAPER-2: 인쇄한 뒤 보험 · 부가 · 카드가 생기거나 빠지면 [접수] 때 '인쇄한 서식지와 달라요'가 떠야 해요.
test('fingerprint_ins_adds_card: 인쇄 뒤 보험 · 부가 · 카드가 생기거나 빠지면 지문이 달라요', () => {
  const steps = [['typ', 'mnp'], ['pay', '할부']];
  const A = quoteOf({ devc: 'SM-S931N', insAuto: false, addAuto: false }, steps);
  const B = quoteOf({ devc: 'SM-S931N', insAuto: false, addAuto: false, a1: 'T 우주패스 mini' }, [...steps, ['ins', 'T 올케어플러스 6 고급']]);
  const a = fingerprint(mobileInput(A));
  const b = fingerprint(mobileInput(B));
  assert.deepEqual([a['보험'], a['부가'], a['카드']], ['없음', '없음', '없음']);
  assert.deepEqual([b['보험'], b['부가']], ['T 올케어플러스 6 고급', 'T 우주패스 mini']);
  assert.deepEqual(diffPrint(a, b), ['보험', '부가'], '없이 인쇄 → 접수 때 생김');
  assert.deepEqual(diffPrint(b, a), ['보험', '부가'], '넣고 인쇄 → 접수 때 빠짐');
  const card = fingerprint(mobileInput(A, { card: { kind: 'DC카드', name: 'x', disc: 13000 } }));
  assert.deepEqual(diffPrint(a, card), ['카드'], '카드 없이 인쇄 → 접수 때 카드');
  assert.deepEqual(diffPrint(card, a), ['카드'], '카드 넣고 인쇄 → 접수 때 없음');
  assert.deepEqual(diffPrint(a, fingerprint(mobileInput(A))), [], '바뀐 것이 없으면 묻지 않아요');
  // 나중에 채우는 칸(대리점 · 일련번호 · 유심)은 그대로 빈 글이라 묻지 않아요.
  const blank = fingerprint(mobileInput(A, { agencyForm: '', deal: { serial: '', usim: '' } }));
  assert.deepEqual([blank['대리점'], blank['일련번호']], ['', '']);
  assert.deepEqual(diffPrint(blank, a).filter((k) => ['대리점', '일련번호', '유심'].includes(k)), []);
});

// 설치 전 점검(PCSLIP-3): 번호이동의 전 통신사 체크, 유선 원스톱(전환 신청서를 고르는 값) · 추가판매 글도 종이에 나가요. 인쇄한 뒤 바뀌면
// [접수] 때 물어요.
test('fingerprint_prev_onestop_wextra: 인쇄 뒤 전 통신사 · 원스톱 · 추가판매가 바뀌면 지문이 달라요', () => {
  const prev = (v, q = M1) => fingerprint(mobileInput(q, { deal: { prev_car: v } }));
  assert.equal(prev('SK')['전 통신사'], 'SK');
  assert.deepEqual(diffPrint(prev('SK'), prev('KT')), ['전 통신사']);
  assert.deepEqual(diffPrint(prev(''), prev('KT')), [], '비운 채 인쇄한 뒤 고른 것은 묻지 않아요(종이에는 빈칸)');
  assert.deepEqual(diffPrint(prev('KT'), prev('KT')), []);
  // 기변은 전 통신사를 찍지 않아요: 앞에서 고른 값이 남아 있다가 바뀌어도 묻지 않아요.
  assert.equal(prev('SK', M2)['전 통신사'], '');
  assert.deepEqual(diffPrint(prev('SK', M2), prev('KT', M2)), []);
  const wired = (S, cur) => fingerprint(wiredInput({ S: { mode: 'w', wcar: 'SKB', wtyp: '단품', car: 'SKT', ...S }, cur: { ...WCUR, ...cur } }));
  assert.equal(wired({ onestop: 'ON' })['원스톱'], '원스톱');
  assert.deepEqual(diffPrint(wired(), wired({ onestop: 'ON' })), ['원스톱'], '없이 인쇄 → 접수 때 생김');
  assert.deepEqual(diffPrint(wired({ onestop: 'ON' }), wired({ onestop: '' })), ['원스톱'], '넣고 인쇄 → 접수 때 빠짐');
  assert.equal(wired({}, { wextra: '인터넷 전화' })['추가판매'], '인터넷 전화');
  assert.deepEqual(diffPrint(wired(), wired({}, { wextra: '인터넷 전화' })), ['추가판매']);
  assert.deepEqual(diffPrint(wired({}, { wextra: '인터넷 전화' }), wired({}, { wextra: '홈케어' })), ['추가판매']);
  assert.deepEqual(diffPrint(wired({ onestop: 'ON' }, { wextra: '홈케어' }), wired({ onestop: 'ON' }, { wextra: '홈케어' })), [], '바뀐 것이 없으면 묻지 않아요');
});

test('testForm_covers_page', () => {
  const t = testForm(KIT, 'SKT_NEW');
  // 카드 줄도 견본을 넣어요: 비워 두면 [이 장 시험 인쇄]로는 그 줄이 종이에 나오는지 볼 수 없어요(설치 전 점검 WEBREAL-2).
  assert.equal(t.card_info, '제휴카드 · 견본 카드 · 카드가 1,234,567원');
  assert.equal(t.vals.model, '[model]');
  assert.equal(t.vals.price, '1,234,567');
  assert.equal(t.vals.plan, '[plan]');
  assert.equal(t.c.mnp, true);
  assert.equal(t.c.minor, true);
  assert.equal(t.n.ins, 't올케어');
  for (const [, items, set] of KIT.docs.SKT_NEW.p) {
    if (set && set.if) assert.ok(cond(set.if, t.vals, t.c, t.n, {}), set.if);
    const hit = hitOf(items, t.vals, t.c, t.n);
    for (const it of items) {
      const k = it[5];
      if (k[0] === '?') assert.ok(cond(k.slice(1), t.vals, t.c, t.n, hit), k);
      else if (k[0] === '#') assert.ok(!it[6] || cond(it[6], t.vals, t.c, t.n, hit), k);
      else assert.notEqual(textOf(k, t.vals, t.c, t.n, hit), null, k);
    }
  }
  const d = testForm({ docs: { X: { p: [['t/a.jpg', [[0, 0, 9, 9, '', 'ymd'], [0, 0, 9, 9, '', 'mo'], [0, 0, 9, 9, '', 'wp12']]]] } } }, 'X');
  assert.deepEqual(d.vals, { ymd: '2026.12.18', mo: '12', wp12: '1,234,567' });
  assert.equal(testForm(KIT, 'NOPE'), null);
});

test('no_customer_keys', () => {
  assert.deepEqual(CUSTOMER_PREFIX, ['name', 'phone', 'rrn', 'addr', 'cust', 'agent']);
  assert.ok(seen.length >= 20);
  for (const r of seen) {
    for (const k of [...Object.keys(r.vals), ...Object.keys(r.n)]) {
      assert.ok(!CUSTOMER_PREFIX.some((p) => k.toLowerCase().startsWith(p)), k);
      assert.ok(/^[A-Za-z][A-Za-z0-9_]{0,15}$/.test(k), '서버 값 열쇠 꼴 ' + k);
    }
    for (const k of Object.keys(r.c)) assert.ok(/^[A-Za-z0-9]{1,16}$/.test(k), '서버 체크 열쇠 꼴 ' + k);
    for (const v of Object.values(r.vals)) assert.equal(typeof v, 'string');
  }
});

// 인쇄 창 상태 st(계획 B '정한 것')와 머리 줄(설계 5-5).
const DEV = { maker: '삼성', grp: 'PHONE', code: 'SM-S931N' };
const fiOf = (q, o = {}) => ({ mode: q.S.mode, cur: q.Q.cur, S: q.S, D: q.D, planRow: q.planRow, card: null, dev: DEV, ...o });

test('st_of_mobile', () => {
  const st = stOf(fiOf(M1), '성인');
  assert.deepEqual(st, {
    mode: 'm', car: 'SKT', wcar: '', typ: 'mnp', dc: 'gs', hal: true, apple: false, tablet: false, g5: true, youth: false, sec: false,
    ins: 'T 올케어플러스 6 고급', devCode: 'SM-S931N', inet: false, tv: false, tv2: false, comb: '', wre: false, os: false, ageAuto: '',
  });
  const y = stOf(fiOf(M2, { dev: { maker: '애플', grp: 'PHONE', code: 'A3000' } }), '청소년', '청소년');
  assert.deepEqual([y.typ, y.dc, y.hal, y.apple, y.youth, y.ageAuto, y.devCode], ['chg', 'sy', false, true, true, '청소년', 'A3000']);
  assert.equal(stOf(fiOf(M1, { dev: { maker: '삼성', grp: 'TABLET', code: 'T1' } }), '성인').tablet, true);
  assert.equal(stOf(fiOf(M1, { dev: { maker: '애플', grp: 'TABLET', code: 'T1' } }), '성인').apple, false, '아이패드는 apple 아님');
  assert.equal(stOf(fiOf(M1, { dev: null }), '성인').devCode, '');
  assert.equal(stOf(fiOf(M1, { cur: { ...M1.Q.cur, plan: 'LTE 시험' } }), '성인').g5, false);
  assert.equal(stOf(fiOf(M1, { S: { ...M1.S, mode: 's' }, mode: 's' }), '성인').sec, true);
});

test('st_of_wired', () => {
  const fi = { mode: 'w', cur: WCUR, S: { mode: 'w', wcar: 'SKB', wtyp: '재약정', onestop: 'ON', car: 'SKT' }, D: {}, planRow: null, card: null, dev: null };
  const st = stOf(fi, '성인');
  assert.deepEqual([st.mode, st.wcar, st.inet, st.tv, st.tv2, st.comb, st.wre, st.os, st.youth], ['w', 'SKB', true, true, false, '시험결합', true, true, false]);
  const none = stOf({ ...fi, cur: { ...WCUR, plan: '없음', ins: '', a2: '시험TV2', benefit: '-' }, S: { ...fi.S, wtyp: '단품', onestop: '' } }, '청소년');
  assert.deepEqual([none.inet, none.tv, none.tv2, none.comb, none.wre, none.os, none.youth], [false, false, true, '', false, false, false]);
});

test('print_head', () => {
  assert.match(printHead(fiOf(M1)), /^SK · 번호이동 · 공시지원금 · 할부 24개월 기준으로 골랐어요$/);
  assert.equal(printHead(fiOf(M2)), 'SK · 기기변경 · 선택약정 · 현금 기준으로 골랐어요');
  assert.equal(printHead(fiOf(M1, { S: { ...M1.S, typ: 'new' } })), 'SK · 신규 · 공시지원금 · 할부 24개월 기준으로 골랐어요');
  const fi = { mode: 'w', cur: WCUR, S: { mode: 'w', wcar: 'SKB', wtyp: '단품' } };
  assert.equal(printHead(fi), 'SKT 유선 · 단품 · 인터넷+TV+결합 기준으로 골랐어요');
});
