// 판매 ③-2 Task 3: 견적서·안내장 장 모형(notice-vals.js). 사본 식(할부수수료 · 일할 · 날짜 · 요금제 칠하기 ·
// 카드 금액)과 같은 값인지, 손님 값은 읽지 않는지 봐요. 견적은 판매 ① 지어낸 자료(sales-fixture.json), 문구는
// 지어낸 문구 파일(notice-kit.json)이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as calc from '../sales-calc.js';
import { plain } from '../notice-kit.js';
import { NOTICE_DOCS, noticeDefault, noticeShow, noticeModel, noticeSample } from '../notice-vals.js';
import { recentState, snapOf } from '../consult-extra.js';

const FX = JSON.parse(fs.readFileSync(new URL('./sales-fixture.json', import.meta.url), 'utf8'));
const KIT = JSON.parse(fs.readFileSync(new URL('./notice-kit.json', import.meta.url), 'utf8'));
const TODAY = '2026-12-08';
const STORE = { name: '굳폰 시험점', seller: '김시험', phone: '02-000-0000', on: true };

function quoteOf(o, steps) {
  const D = calc.prepare(structuredClone(FX.snap), structuredClone(FX.admin));
  const S = calc.settle(D, Object.assign(calc.newState(), o));
  for (const [k, v] of steps) {
    calc.apply(D, S, k, v);
    calc.settle(D, S);
  }
  const Q = S.mode === 'w' ? calc.quoteWired(D, S) : calc.quote(D, S);
  const planRow = S.mode === 'w' ? null : D.car[S.car].plans.find((p) => p[0] === S.plan) || null;
  return { D, S, Q, planRow };
}

function inputOf(q, o = {}) {
  return {
    mode: q.S.mode, cur: q.Q ? q.Q.cur : null, S: q.S, D: q.D, planRow: q.planRow,
    dev: { maker: '삼성', grp: 'PHONE', code: q.S.devc }, detail: null, usim: '', store: STORE, today: TODAY, ...o,
  };
}

const page = (pages, key) => pages.find((p) => p.key === key);
const text = (lines) => plain(lines);
const rowsOf = (rows) => rows.map((r) => [r.k, r.v]);

// SKT 이동 공시 할부 24 · 제휴카드 카드가 50,000 · 보험 13,900 · 부가 4,900
const M1 = quoteOf({ devc: 'SM-S931N', addAuto: false, a1: 'T 우주패스 mini' }, [
  ['typ', 'mnp'], ['pay', '할부'], ['ins', 'T 올케어플러스 6 고급'], ['card', '제휴카드'], ['cardSel', '0'], ['cardAmt', '50000'],
]);
// SKT 기변 선택약정 24 할부 24 · DC카드
const M3 = quoteOf({ devc: 'SM-S931N' }, [['typ', 'chg'], ['dcM', '24'], ['pay', '할부'], ['card', 'DC카드'], ['cardSel', '0']]);
// SKT 기변 선택약정 12 현금 · 카드 없음
const M2 = quoteOf({ devc: 'SM-S931N' }, [['typ', 'chg'], ['dcM', '12'], ['pay', '현금']]);
// 유선 SKB + DC카드 (견적의 통신사 글만 써요)
const W1 = quoteOf({ mode: 'w' }, [['card', 'DC카드'], ['cardSel', '0']]);

test('docs_list', () => {
  assert.deepEqual(NOTICE_DOCS, [['est', '견적서'], ['n1', '고객 안내장'], ['n3', '필수 동의서'], ['card', '카드 안내장']]);
});

test('est_money_rows', () => {
  assert.equal(M1.Q.cur.P, 455000, '견적 바탕');
  const est = page(noticeModel(inputOf(M1), KIT, ['est']), 'est');
  assert.equal(est.car, 'SKT');
  assert.deepEqual(est.chips, ['SK', '번호이동', '공시지원금', '할부 24개월']);
  assert.deepEqual(rowsOf(est.inst.rows), [
    ['출고가', '1,155,000원'], ['공시지원금', '− 500,000원'], ['추가지원금', '− 150,000원'],
    ['제휴카드 할부 ([삼성] T 라이트 삼성카드)', '− 50,000원'], ['현금 선납', '0원'], ['할부원금', '455,000원'],
    ['할부수수료', '28,600원'], // max(0, 20,150 × 24 − 455,000)
  ]);
  assert.equal(est.inst.rows[5].sum, true);
  assert.equal(est.inst.rows[6].vs, '(24개월 합계)');
  assert.deepEqual([est.inst.big.k, est.inst.big.ks, est.inst.big.v], ['월 할부금', '(24개월)', '20,150원']);
  assert.deepEqual(rowsOf(est.fee.rows), [['기본요금', '89,000원'], ['선택약정 할인', '0원'], ['월 요금', '89,000원']]);
  assert.equal(est.fee.big.v, '89,000원');
  assert.equal(est.fee.note, '');
  // 선택약정 24 · DC카드: 월 요금 = 기본요금 − 선택약정 할인, 청구할인카드 줄
  const e3 = page(noticeModel(inputOf(M3), KIT, ['est']), 'est');
  assert.deepEqual(e3.chips, ['SK', '기기변경', '선택약정 24개월', '할부 24개월']);
  assert.equal(e3.inst.rows[1].k, '공시지원금 (선택약정이라 없음)');
  assert.deepEqual(rowsOf(e3.fee.rows), [
    ['기본요금', '89,000원'], ['선택약정 할인', '− 22,250원'], ['청구할인카드', '− 13,000원'], ['월 요금', '66,750원'],
  ]);
  assert.equal(e3.fee.rows[1].vs, '(24개월 534,000원)');
  assert.equal(e3.fee.rows[2].ks, '(실적 충족 시)');
  assert.equal(e3.fee.note, 'DC카드 [KB국민] T 국민 할인카드 실적을 채우면 카드사에서 월 13,000원 할인돼요.');
  // 현금: 현금 결제 · 할부수수료 '—' · 월 할부금 0원
  const e2 = page(noticeModel(inputOf(M2), KIT, ['est']), 'est');
  assert.deepEqual(e2.chips, ['SK', '기기변경', '선택약정 12개월', '현금 구매']);
  const cashRow = e2.inst.rows.find((r) => r.k === '현금 결제');
  assert.ok(cashRow && !cashRow.v.startsWith('−'));
  assert.equal(e2.inst.rows.at(-1).v, '—');
  assert.deepEqual([e2.inst.big.ks, e2.inst.big.v], ['', '0원']);
  assert.match(e2.fee.rows[1].vs, /^\(12개월 /);
});

test('est_bill_prorate', () => {
  const est = page(noticeModel(inputOf(M1), KIT, ['est']), 'est');
  // 12월 8일: 31일 중 24일치. 단말 20,150 × 24/31 = 15,600 · 요금·부가 107,800 × 24/31 ≈ 83,458
  assert.deepEqual(est.bill.now, { k: '당월 청구금액', ks: '(12월 24일치 일할)', v: '99,058원', sub: '단말 15,600원 + 요금·부가 83,458원' });
  assert.deepEqual(est.bill.mon, { k: '월별 청구금액', v: '127,950원', sub: '단말 20,150원 + 요금 89,000원 + 부가·보험 18,800원' });
  assert.equal(est.extra.head, '부가·보험 월 18,800원');
  assert.deepEqual(est.extra.rows.map((r) => [r.k, r.pairs || text(r.lines)]), [
    ['유심', [['—', '']]],
    ['보험', [['T 올케어플러스 6 고급', '월 13,900원']]],
    ['부가서비스', [['T 우주패스 mini', '월 4,900원']]],
    ['제휴카드 할부', [['[삼성] T 라이트 삼성카드 카드사 청구', '월 2,210원 × 24개월']]],
  ]);
  // 유심: eSIM · 기존 · 번호(새 유심) 문구
  const usim = (u) => {
    const r = page(noticeModel(inputOf(M1, { usim: u }), KIT, ['est']), 'est').extra.rows[0];
    return r.pairs ? r.pairs[0][0] : text(r.lines);
  };
  assert.equal(usim('eSIM'), 'eSIM 시험 금액 (다음 달 청구)');
  assert.equal(usim('기존'), '기존 유심 그대로');
  assert.equal(usim('U1234'), '새 유심 시험 금액 (다음 달 청구)');
  // 말일: 1일치
  const last = page(noticeModel(inputOf(M1, { today: '2026-12-31' }), KIT, ['est']), 'est');
  assert.equal(last.bill.now.ks, '(12월 1일치 일할)');
});

test('est_tip_dates', () => {
  const est = page(noticeModel(inputOf(M1), KIT, ['est']), 'est');
  assert.deepEqual(est.head, { kick: 'SK · 휴대폰', h1: '서비스 견적서', store: '굳폰 시험점', who: '김시험 02-000-0000', date: '상담일 2026년 12월 8일' });
  // 휴대폰 유지일(문구 '*' 100) · 요금제 유지일 185(관리 값) → D+186 · 부가 해지 가능일 93(관리 값)
  assert.deepEqual(est.plan.tips, [
    ['회선 유지', '2027.3.18까지', '(100일)'], ['요금제 변경', '2027.6.12부터', '(D+186)'], ['부가 해지', '2027.3.11부터', '(D+93)'],
  ]);
  assert.deepEqual([est.plan.nm, est.plan.fee], ['5GX 프라임(T 우주)', '월 89,000원']);
  assert.deepEqual(est.plan.spec, [['데이터', '무제한'], ['음성', '집/이동전화 무제한'], ['문자', '기본제공']]);
  // 관리 값이 없으면: 요금제 변경 줄은 빠지고 부가 해지는 '안내장 확인'
  const q = quoteOf({ devc: 'SM-S931N' }, [['typ', 'mnp']]);
  q.D.adm.notice = {};
  const e0 = page(noticeModel(inputOf(q), KIT, ['est']), 'est');
  assert.deepEqual(e0.plan.tips, [['회선 유지', '2027.3.18까지', '(100일)'], ['부가 해지', '안내장 확인', '']]);
  // 유의사항: 토큰(교환 마감 날짜 · 글 항목 · 숫자 항목), 빈 글은 빠져요
  assert.deepEqual(est.cau.map(text), [
    '시험 문구 하나: 철회는 불량일 때만 돼요.\n└ 작은 시험 글',
    '시험 교환 마감일은 2026년 12월 22일 까지예요.',
    '시험 보험은 개통일 포함 30일 안에만 가입돼요.',
    '가입일부터 100일 안에는 시험 제한이 있어요.',
  ]);
  assert.equal(text(est.agree), '위 시험 내용을 잘 들었어요.');
  // 매장·판매사 찍기를 끄면 머리 매장 칸이 비어요
  const off = page(noticeModel(inputOf(M1, { store: { ...STORE, on: false } }), KIT, ['est']), 'est');
  assert.deepEqual([off.head.store, off.head.who], ['', '']);
  // 단말: 색상 그림(자료 colorImg) · 상세 사양
  assert.deepEqual(est.dev, { img: 'img-1', maker: '삼성', nm: '갤럭시 S25 256GB', sub: 'SM-S931N 256GB', spec: [] });
  const det = { maker: '삼성전자', spec: [['CPU', '시험 칩']], colors: [] };
  const d2 = page(noticeModel(inputOf(M1, { detail: det, S: { ...M1.S, color: '실버 섀도우' } }), KIT, ['est']), 'est');
  assert.deepEqual(d2.dev, { img: '', maker: '삼성전자', nm: '갤럭시 S25 256GB', sub: 'SM-S931N 256GB · 실버 섀도우', spec: [['CPU', '시험 칩']] });
});

test('n1_plan_highlight', () => {
  const kit = structuredClone(KIT);
  kit.vals['공통지원 요금제'] = { SKT: ['5GX 프라임(50)', '5GX 플래티넘'] };
  const n1 = page(noticeModel(inputOf(M1), kit, ['n1']), 'n1');
  assert.equal(text(n1.h1), '시험 고객 안내장');
  assert.deepEqual(n1.blocks.map((b) => [b.tag, b.on, b.plans]), [
    ['선택약정', false, [{ s: '시험요금 A', me: false }, { s: '시험요금 B(50)', me: false }]],
    ['공통지원', true, [{ s: '5GX 프라임(50)', me: true }, { s: '5GX 플래티넘', me: false }]],
  ]);
  assert.equal(text(n1.blocks[0].keep), '요금제 유지기간은 185일이며,\n개통일로부터 D+186일 (2027.6.12) 이후 변경 가능');
  assert.equal(text(n1.gl), '※ 시험 가이드라인 SK 55,000↑');
  assert.equal(text(n1.guide), '시험 요금제 안내 굳폰 시험점');
  assert.equal(text(n1.phone), '24개월 시험 약정으로 개통 100일(2027.3.18까지) 안에는 시험 제한이 있어요.\n※ 시험 위약금 줄');
  assert.equal(text(n1.wired), '36개월 시험 약정으로 개통 370일 안에는 시험 제한이 있어요.');
  // 선택약정이면 선택약정 줄이 켜져요. 그 통신사 목록이 없으면 표 줄도 없어요.
  const n3 = page(noticeModel(inputOf(M3), kit, ['n1']), 'n1');
  assert.deepEqual(n3.blocks.map((b) => [b.tag, b.on]), [['선택약정', true], ['공통지원', false]]);
  const lg = quoteOf({ car: 'LGUPLUS', devc: 'SM-S931N-L' }, [['typ', 'mnp']]);
  assert.ok(lg.Q, 'LG 견적 바탕');
  const nl = page(noticeModel(inputOf(lg), kit, ['n1']), 'n1');
  assert.equal(nl.car, 'LGUPLUS');
  assert.deepEqual(nl.blocks, []);
  assert.deepEqual(nl.gl, [], '가이드라인 값이 없으면 줄이 없어요');
});

test('n1_mine_adds', () => {
  const n1 = page(noticeModel(inputOf(M1), KIT, ['n1']), 'n1');
  assert.deepEqual(n1.mine, ['T 올케어플러스 6 고급', 'T 우주패스 mini']);
  assert.equal(text(n1.adds), 'SK 시험 부가서비스 안내');
  assert.deepEqual(n1.addOff, { date: '2027년 3월 11일', d: 93 });
  assert.deepEqual(n1.warn, [], 'SKT 부가 경고가 없으면 빈 줄');
  assert.deepEqual(n1.tips.map(text), ['시험 안내 1\n└ 작은 시험 글', '굳폰 시험점에서 시험 안내 2']);
  assert.equal(n1.tips[0][1].small, true);
  assert.equal(text(n1.foot), '시험 아래 띠 첫 줄\n시험 아래 띠 둘째 줄');
  // 부가 해지 가능일이 없으면 손으로 쓰는 칸
  const q = quoteOf({ devc: 'SM-S931N' }, [['typ', 'mnp']]);
  q.D.adm.notice = {};
  assert.equal(page(noticeModel(inputOf(q), KIT, ['n1']), 'n1').addOff, null);
  // 필수 동의서: 계약서 인터넷TV 유지일 1,095 · 휴대폰 유지일 100 · 날짜
  const n3 = page(noticeModel(inputOf(M1), KIT, ['n3']), 'n3');
  assert.equal(text(n3.h1), '시험 필수 동의서');
  assert.equal(text(n3.lead), '시험상사는 시험 머리말을 써요.');
  assert.deepEqual(n3.qs.map(text), [
    '시험 질문 1: 위약금은 직접 확인해요?',
    '시험 질문 2: 회선은 유선 1,095일 / 무선 100일 유지해요?\n└ 손해 배상 시험 금액',
  ]);
  assert.equal(text(n3.law), '시험 경고 상자\n시험 밑줄');
  assert.equal(text(n3.ok), '위 시험 내용에 동의해요.');
  assert.equal(n3.date, '2026년 12월 8일');
});

// 사장님 2026-12-19 "종이에도 고친 날짜 찍히게": 상담 화면에서 고친 요금제 변경일 · 부가·보험 해지일이 견적서 ·
// 고객 안내장 · 문구 토큰에 그대로 찍혀요. 오늘 2026-12-08 · 관리 값 요금제 185일(D+186) · 부가 93일(D+93).
test('edited_dates_on_paper', () => {
  const pages = (S) => noticeModel(inputOf(M1, { S: { ...M1.S, ...S } }), KIT, ['est', 'n1']);
  const tipsOf = (S) => page(pages(S), 'est').plan.tips;
  const LINE = ['회선 유지', '2027.3.18까지', '(100일)'];
  // 요금제 변경일 2027-07-01(D+205) → 견적서 줄 · 안내장 유지 문구 토큰(유지일 204 · D+205 · 날짜)
  const p = pages({ chPlanD: '2027-07-01' });
  assert.deepEqual(page(p, 'est').plan.tips, [LINE, ['요금제 변경', '2027.7.1부터', '(D+205)'], ['부가 해지', '2027.3.11부터', '(D+93)']]);
  assert.equal(text(page(p, 'n1').blocks[0].keep), '요금제 유지기간은 204일이며,\n개통일로부터 D+205일 (2027.7.1) 이후 변경 가능');
  // 2차 변경(2차 요금제를 골랐을 때만): 1차 · 2차 두 줄
  assert.deepEqual(tipsOf({ chPlan: 'A', chPlanD: '2027-07-01', chPlan2: 'B', chPlanD2: '2027-09-01' }), [
    LINE, ['요금제 1차', '2027.7.1부터', '(D+205)'], ['요금제 2차', '2027.9.1부터', '(D+267)'], ['부가 해지', '2027.3.11부터', '(D+93)'],
  ]);
  assert.deepEqual(tipsOf({ chPlan: 'A', chPlanD2: '2027-09-01' })[1], ['요금제 변경', '2027.6.12부터', '(D+186)'], '2차 요금제가 없으면 2차 날짜는 안 써요');
  // 해지 줄(체크한 것)의 날짜가 하나로 같으면 → 부가 해지 한 줄 · 안내장 날짜
  const one = pages({ chOff: ['a1', 'ins'], chOffD: { a1: '2027-04-01', ins: '2027-04-01' } });
  assert.deepEqual(page(one, 'est').plan.tips[2], ['부가 해지', '2027.4.1부터', '(D+114)']);
  assert.deepEqual(page(one, 'n1').addOff, { date: '2027년 4월 1일', d: 114 });
  // 줄마다 다르면 날짜마다 한 줄(이름과 함께) · 안내장에는 가장 늦은 날
  const two = pages({ chOff: ['a1', 'ins'], chOffD: { a1: '2027-04-01' } });
  assert.deepEqual(page(two, 'est').plan.tips.slice(2), [
    ['부가 해지', '2027.3.11부터', '(D+93 · T 올케어플러스 6 고급)'], ['부가 해지', '2027.4.1부터', '(D+114 · T 우주패스 mini)'],
  ]);
  assert.deepEqual(page(two, 'n1').addOff, { date: '2027년 4월 1일', d: 114 });
  // 해지를 체크하지 않은 줄의 날짜 · 오늘이나 지난 날 · 잘못된 글은 안 써요(관리 값 그대로)
  const same = [LINE, ['요금제 변경', '2027.6.12부터', '(D+186)'], ['부가 해지', '2027.3.11부터', '(D+93)']];
  assert.deepEqual(tipsOf({ chOff: [], chOffD: { a1: '2027-04-01' } }), same);
  assert.deepEqual(tipsOf({ chPlanD: '2026-12-08', chOff: ['a1'], chOffD: { a1: '2026-12-01' } }), same);
  assert.deepEqual(tipsOf({ chPlanD: '2027-13-40', chOff: ['a1'], chOffD: { a1: 'x' } }), same);
  assert.deepEqual(tipsOf({ chOffD: undefined, chOff: undefined }), same);
  // 관리 값이 비어도 고친 날짜는 찍혀요
  const q = quoteOf({ devc: 'SM-S931N', addAuto: false, a1: 'T 우주패스 mini' }, [['typ', 'mnp']]);
  q.D.adm.notice = {};
  const e = noticeModel(inputOf(q, { S: { ...q.S, chPlanD: '2027-07-01', chOff: ['a1'], chOffD: { a1: '2027-04-01' } } }), KIT, ['est', 'n1']);
  assert.deepEqual(page(e, 'est').plan.tips, [LINE, ['요금제 변경', '2027.7.1부터', '(D+205)'], ['부가 해지', '2027.4.1부터', '(D+114)']]);
  assert.deepEqual(page(e, 'n1').addOff, { date: '2027년 4월 1일', d: 114 });
  // 1차 요금제를 지우면 남은 2차 요금제 · 날짜는 안 써요(상담 화면에서도 2차 칸이 숨어요)
  assert.deepEqual(tipsOf({ chPlan: '', chPlan2: 'B', chPlanD2: '2027-09-01' }), same);
  // 1차 줄이 안 찍히면(관리 값 비고 날짜도 안 고침) 2차 줄만 따로 찍지 않아요
  const lone = noticeModel(inputOf(q, { S: { ...q.S, chPlan: 'A', chPlan2: 'B', chPlanD2: '2027-09-01' } }), KIT, ['est']);
  assert.ok(!page(lone, 'est').plan.tips.some((t) => t[0].startsWith('요금제')), '1차 없이 2차만 찍히면 안 돼요');
});

// 전체 점검 PAPER-1: [최근 견적]으로 다른 날 다시 부른 상담은 그때 고친 변경일을 버려서 종이가 오늘 기준으로 찍혀요.
// 20일 전(2026-11-18)에 남긴 견적의 변경일 2027-05-23은 그날의 D+186이지만 오늘(2026-12-08)부터는 D+166이에요.
test('recent_load_resets_dates_on_paper', () => {
  const o = snapOf({ ...M1.S, chPlanD: '2027-05-23' });
  const tipsOf = (S) => page(noticeModel(inputOf(M1, { S }), KIT, ['est']), 'est').plan.tips;
  assert.deepEqual(tipsOf(recentState(M1.D, o, true))[1], ['요금제 변경', '2027.5.23부터', '(D+166)'], '그날 다시 부르면 그때 날짜 그대로');
  assert.deepEqual(tipsOf(recentState(M1.D, o))[1], ['요금제 변경', '2027.6.12부터', '(D+186)'], '다른 날 부르면 오늘 기준으로');
});

test('card_dc_and_partner', () => {
  const pages = noticeModel(inputOf(M1), KIT, ['card']);
  assert.deepEqual(pages.map((p) => [p.key, p.title]), [['card', '제휴카드 안내장'], ['card-issue', '카드 발급 안내']]);
  const pc = pages[0];
  assert.equal(pc.kind, 'partner');
  assert.equal(text(pc.head), '희망 카드사는 [삼성] T 라이트 삼성 카드예요.');
  assert.deepEqual(pc.mine, { amt: '50,000', m: '2,210' });
  assert.equal(text(pc.tips[0]), '[삼성] T 라이트 삼성 카드로 실적 30만 원이면 월 0.2만 원 상쇄\n*시험 수수료 시험 수수료');
  assert.equal(text(pc.tips[1]), '굳폰 시험점 시험 채널로 알려 주세요.');
  assert.ok(pc.support[0].parts.some((p) => p.blank), '지원금은 손으로 쓰는 칸');
  const ci = pages[1];
  assert.deepEqual(ci.head, { kick: 'SK · 제휴카드', h1: '카드 발급 안내', store: '굳폰 시험점', who: '김시험 02-000-0000', date: '2026년 12월 8일' });
  assert.deepEqual([ci.nm, ci.img, ci.qr, ci.qe], ['[삼성] T 라이트 삼성카드', '', '', '']);
  assert.equal(ci.line, '전월 실적 30만 원 채우면 월 20,000원 할인 · 24개월 총 480,000원');
  assert.deepEqual(ci.rows.map((r) => [r[0], r[1]]), [
    ['카드 신청 전화', '1588-0000'], ['발급 방법', '매장 신청'], ['결제 구분', '자동이체 필요'], ['연회비', '국내 10,000원 / 해외 12,000원'],
    ['전월 실적', '30만 원 이상'], ['월 할인', '20,000원'], ['할부 기간', '24개월 (이자율 5.9%)'], ['할인 총액', '480,000원 (24개월)'],
  ]);
  assert.deepEqual(ci.steps, [
    '카드 신청: 1588-0000 로 전화 신청', '카드를 받으면 매장에 알려 주세요 (카드 등록·할인 적용 확인)',
    '매달 전월 실적 30만 원 이상 쓰면 월 20,000원 할인 (24개월)', '실적에 들어가지 않는 사용처는 아래 [상세 내용]을 꼭 확인해 주세요',
  ]);
  assert.match(ci.ben, /^전월 실적 30만 원 이상 시 월 최대 15,000원 할인\n■/);
  assert.equal(ci.more, '통신요금 자동이체 필요');
  // DC카드
  const [dc, di] = noticeModel(inputOf(M3), KIT, ['card']);
  assert.equal(dc.kind, 'dc');
  assert.equal(dc.title, 'DC카드 안내장');
  assert.deepEqual(dc.card, { nm: '[KB국민] T 국민 할인카드', tier: '40', disc: '13,000' });
  assert.equal(text(dc.body), '시험 보증금 5만 원을 미리 냈어요. 동의해요?');
  assert.ok(dc.body[0].parts.some((p) => p.u && p.s === '동의해요?'));
  assert.deepEqual(dc.ok.map(text), ['시험 인정 1', '시험 인정 2: "굳폰 시험점 시험 채널"로 보내요.\nㄴ 작은 글']);
  assert.deepEqual(dc.no.map(text), ['시험 미인정 1']);
  assert.equal(text(dc.agree), '위 시험 DC 내용에 동의해요.');
  assert.equal(di.key, 'card-issue');
  assert.equal(di.line, '전월 실적 40만 원 채우면 월 13,000원 할인');
  assert.ok(!di.rows.some((r) => r[0] === '할부 기간'), 'DC카드는 할부 줄이 없어요');
  // 카드가 없으면 카드 장도 없어요
  assert.deepEqual(noticeModel(inputOf(M2), KIT, ['card']), []);
});

test('wired_card_issue_only', () => {
  const inp = inputOf(W1, { cur: { car: 'SKT' } });
  assert.deepEqual(noticeShow(inp), []);
  assert.deepEqual(noticeDefault(inp), ['card']);
  const pages = noticeModel(inp, KIT, ['est', 'n1', 'n3', 'card']);
  assert.deepEqual(pages.map((p) => p.key), ['card-issue']);
  assert.equal(pages[0].car, 'SKT');
  assert.equal(pages[0].head.kick, 'SKT · DC카드');
  // 문구 파일이 없어도 카드 발급 안내는 그려요(문구를 쓰지 않아요)
  assert.deepEqual(noticeModel(inp, null, ['card']).map((p) => p.key), ['card-issue']);
  const noCard = quoteOf({ mode: 'w' }, []);
  assert.deepEqual(noticeDefault(inputOf(noCard, { cur: { car: 'SKT' } })), []);
});

test('default_keys', () => {
  assert.deepEqual(noticeShow(inputOf(M1)), ['est', 'n1', 'n3', 'card']);
  assert.deepEqual(noticeDefault(inputOf(M1)), ['est', 'n1', 'n3', 'card']);
  assert.deepEqual(noticeShow(inputOf(M2)), ['est', 'n1', 'n3']);
  assert.deepEqual(noticeDefault(inputOf(M2)), ['est', 'n1', 'n3']);
  const sec = quoteOf({ mode: 's' }, []);
  assert.deepEqual(noticeShow(inputOf(sec)), ['est', 'n1', 'n3']);
  assert.deepEqual(noticeShow({ etc: true }), []);
  assert.deepEqual(noticeDefault({ etc: true }), []);
  assert.deepEqual(noticeShow(null), []);
  assert.deepEqual(noticeDefault(null), []);
  // 장 차례는 고른 차례가 아니라 NOTICE_DOCS 차례예요
  assert.deepEqual(noticeModel(inputOf(M1), KIT, ['card', 'n3', 'est']).map((p) => p.key), ['est', 'n3', 'card', 'card-issue']);
});

test('no_customer_keys', () => {
  const allowed = new Set(['mode', 'cur', 'S', 'D', 'planRow', 'dev', 'detail', 'usim', 'store', 'today']);
  const read = new Set();
  const planted = '손님홍길동시험';
  const base = inputOf(M1, { cust: { name: planted, phone: planted }, deal: { name: planted }, name: planted });
  const spy = new Proxy(base, {
    get(t, k) {
      if (typeof k === 'string') read.add(k);
      return t[k];
    },
  });
  noticeShow(spy);
  noticeDefault(spy);
  const pages = noticeModel(spy, KIT, ['est', 'n1', 'n3', 'card']);
  for (const k of read) assert.ok(allowed.has(k), '읽으면 안 되는 열쇠 ' + k);
  assert.ok(!JSON.stringify(pages).includes(planted));
});

test('sample_for_preview', () => {
  const D = calc.prepare(structuredClone(FX.snap), structuredClone(FX.admin));
  const s = noticeSample(D, { car: 'SKT', card: 'DC카드', dc: '선약' });
  assert.ok(s && s.cur, '견적이 있어야 해요');
  assert.equal(s.mode, 'm');
  assert.equal(s.S.car, 'SKT');
  assert.equal(s.S.typ, 'chg');
  assert.equal(s.S.dc, '선24');
  assert.equal(s.S.card, 'DC카드');
  assert.ok(s.planRow, '요금제 줄');
  const keys = noticeShow({ ...s, today: TODAY });
  assert.deepEqual(keys, ['est', 'n1', 'n3', 'card']);
  const pages = noticeModel({ ...s, store: STORE, today: TODAY }, KIT, keys);
  assert.deepEqual(pages.map((p) => p.key), ['est', 'n1', 'n3', 'card', 'card-issue']);
  const none = noticeSample(D, { car: 'SKT', card: '없음', dc: '공시' });
  assert.equal(none.S.card, '없음');
  assert.equal(none.S.dc, '공시');
  assert.equal(noticeSample(D, { car: 'NOPE', card: '없음', dc: '공시' }), null);
});

// 미룬 작은 것(③-2 점검): 미리 보기 견본에도 유심 값이 있어 유심 문구가 보여요(기본 새 유심, 고르면 eSIM · 기존).
test('sample_has_usim', () => {
  const D = calc.prepare(structuredClone(FX.snap), structuredClone(FX.admin));
  const usimText = (o) => {
    const s = noticeSample(D, { car: 'SKT', card: '없음', dc: '공시', ...o });
    const r = page(noticeModel({ ...s, store: STORE, today: TODAY }, KIT, ['est']), 'est').extra.rows[0];
    return r.pairs ? r.pairs[0][0] : text(r.lines);
  };
  assert.equal(usimText({}), '새 유심 시험 금액 (다음 달 청구)');
  assert.equal(usimText({ usim: '새것' }), '새 유심 시험 금액 (다음 달 청구)');
  assert.equal(usimText({ usim: 'eSIM' }), 'eSIM 시험 금액 (다음 달 청구)');
  assert.equal(usimText({ usim: '기존' }), '기존 유심 그대로');
});

// 새 눈 검토 2: 할인 없는 카드 · 카드가 0원이면 손님 종이에 '월 0원'을 찍지 않아요.
test('card_zero_amounts_not_printed', () => {
  const M0 = quoteOf({ devc: 'SM-S931N', addAuto: false }, [
    ['typ', 'mnp'], ['pay', '할부'], ['card', '제휴카드'], ['cardSel', '0'], ['cardAmt', '0'],
  ]);
  const row = calc.cardRow(M0.D, M0.S);
  row[5] = [];
  row[2] = 0;
  const pages = noticeModel(inputOf(M0), KIT, ['est', 'card']);
  const est = page(pages, 'est');
  assert.ok(!est.extra.rows.some((r) => r.k === '제휴카드 할부'), '카드가 0원이면 카드사 청구 줄이 없어요');
  const ci = page(pages, 'card-issue');
  assert.equal(ci.line, '');
  assert.ok(!ci.steps.some((s) => s.includes('0원 할인')), ci.steps.join(' / '));
  assert.equal(ci.steps.length, 3);
});
