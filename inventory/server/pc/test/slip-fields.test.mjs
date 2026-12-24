// 판매 ② 계획 C Task 1: 접수 칸 표·검사·가리기·견적 → 접수 몸(slip-fields.js, 앱과 같은 바이트).
// 검사 정답은 서버(t75_slip_body)와 같이 읽는 slip-check.json, 다듬기·가리기 값은 서버 시험(t75·t76)과 같아요. 값은 모두 지어낸 것.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as calc from '../sales-calc.js';
import * as F from '../slip-fields.js';

const FXC = JSON.parse(fs.readFileSync(new URL('./slip-check.json', import.meta.url), 'utf8'));
const FX = JSON.parse(fs.readFileSync(new URL('./sales-fixture.json', import.meta.url), 'utf8'));
const clone = (x) => JSON.parse(JSON.stringify(x));

// 서버 시험과 같은 patch 입히기: 점 없는 칸('@wired'면 그 묶음)을 먼저, 점 경로를 다음에
function apply(patch) {
  const body = clone(FXC.base);
  for (const [k, v] of Object.entries(patch).filter(([k]) => !k.includes('.'))) {
    body[k] = typeof v === 'string' && v.startsWith('@') ? clone(FXC[v.slice(1)]) : clone(v);
  }
  for (const [k, v] of Object.entries(patch).filter(([k]) => k.includes('.'))) {
    const [a, b] = k.split('.');
    body[a][b] = clone(v);
  }
  return body;
}

test('check_matches_shared_cases: 정답 파일의 모든 줄이 서버와 같은 답', () => {
  assert.ok(FXC.cases.length >= 30);
  for (const c of FXC.cases) assert.deepEqual(F.check(apply(c.patch)), c.fault, c.name);
});

test('norm_serial_cases: 빈칸·하이픈 빼고 대문자, 영문·숫자 4~20자가 아니면 빈 글', () => {
  assert.equal(F.normSerial(' r58-n12 '), 'R58N12');
  assert.equal(F.normSerial('1234567'), '1234567');
  for (const s of ['123', 'A'.repeat(21), '가나다라', '', null, undefined]) assert.equal(F.normSerial(s), '', String(s));
});

test('phone_shape_cases: 장부 꼴(11자리 3-4-4, 10자리 3-3-4·02는 2-4-4, 9자리 02만 2-3-4)', () => {
  assert.equal(F.phoneShape('01000000000'), '010-0000-0000');
  assert.equal(F.phoneShape('010 0000 0000'), '010-0000-0000');
  assert.equal(F.phoneShape('0212345678'), '02-1234-5678');
  assert.equal(F.phoneShape('021234567'), '02-123-4567');
  assert.equal(F.phoneShape('0311234567'), '031-123-4567');
  for (const s of ['031123456', '1012345678', '010-0000-000a', '', null]) assert.equal(F.phoneShape(s), null, String(s));
});

test('rrn_cases: 날짜·7번째 자리, 법인은 13자리만', () => {
  assert.equal(F.rrnOk('900101-1000000', false), true);
  assert.equal(F.rrnOk('9001011000000', false), true);
  assert.equal(F.rrnOk('900100-1000000', false), false);
  assert.equal(F.rrnOk('901301-1000000', false), false);
  assert.equal(F.rrnOk('000229-3000000', false), true, '2000년은 윤년');
  assert.equal(F.rrnOk('000229-1000000', false), false, '1900년은 윤년이 아니에요');
  assert.equal(F.rrnOk('900101-0000000', false), false);
  assert.equal(F.rrnOk('110111-0000000', true), true);
  assert.equal(F.rrnOk('11011-0000000', true), false);
});

test('mask_table: 서버 가리기(약속 1-5)와 같은 값', () => {
  const cases = [
    ['name', '홍', '홍'], ['name', '홍길', '홍*'], ['name', '홍시험', '홍*험'], ['name', '남궁시험이', '남***이'], ['name', '  홍시험 ', '홍*험'],
    ['phone', '010-0000-1234', '010-****-1234'], ['phone', '01000001234', '010-****-1234'], ['phone', '0212345678', '02-****-5678'],
    ['rrn', '900101-1000000', '900101-1******'], ['rrn', '9001011000000', '900101-1******'], ['corp', '110111-0000000', '110111-*******'],
    ['account', '123-456-789012', '123-***-****12'],
    ['addr', '서울시 가나구 다라로 12 3층', '서울시 가나구 다라로…'], ['addr', '서울시 가나구', '서울시 가나구'],
    ['phone', '0101234', '***1234'], ['rrn', '12345', '*****'],
  ];
  for (const [kind, s, want] of cases) assert.equal(F.mask(kind, s), want, `${kind} ${s}`);
});

test('fields_table: 칸 id는 접수 몸의 cust.*·deal.* 이름, 글 칸 길이는 서버 상한(약속 0-2)', () => {
  const body = FXC.base;
  const ids = F.SLIP_FIELDS.map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length, '같은 id가 둘');
  for (const f of F.SLIP_FIELDS) {
    const [g, k] = f.id.split('.');
    assert.ok(['cust', 'deal'].includes(g) && g === f.group, f.id);
    assert.ok(Object.prototype.hasOwnProperty.call(body[g], k), f.id);
    assert.equal(typeof f.label, 'string');
  }
  assert.deepEqual(ids.filter((i) => i.startsWith('cust.')).sort(), Object.keys(body.cust).map((k) => 'cust.' + k).sort());
  assert.deepEqual(ids.filter((i) => i.startsWith('deal.')).sort(), Object.keys(body.deal).map((k) => 'deal.' + k).sort());
  const max = Object.fromEntries(F.SLIP_FIELDS.filter((f) => f.max).map((f) => [f.id, f.max]));
  assert.deepEqual(max, {
    'cust.name': 40, 'cust.phone': 20, 'cust.rrn': 20, 'cust.agent': 40, 'cust.agent_rel': 40, 'cust.agent_phone': 20, 'cust.agent_rrn': 20,
    'cust.addr': 200, 'deal.agency': 40, 'deal.serial': 40, 'deal.usim': 40, 'deal.route': 40, 'deal.note': 500, 'deal.memo': 500,
    'deal.bank': 40, 'deal.account': 30, 'deal.holder': 40,
  });
  assert.deepEqual([F.CUST_KINDS, F.PREV_CARS, F.USIM_KINDS], [['개인', '미성년자', '법인'], ['SK', 'KT', 'LG', '알뜰'], ['eSIM', '기존']]);
});

/* 견적 → 접수 몸의 sale(약속 1-1). 계산 시험과 같은 지어낸 자료 */
const SALE_KEYS = ['sk', 'car', 'wcar', 'typ', 'dev', 'code', 'color', 'plan', 'planFull', 'benefit', 'chg', 'ins', 'a1', 'a2', 'a3',
  'pay', 'dc', 'price', 'sup', 'ext', 'cardAmt', 'cash', 'P'];
const MONEY = new Set(['price', 'sup', 'ext', 'cardAmt', 'cash', 'P']);
function dataFor(name) {
  const c = FX.cases.find((x) => x.name === name);
  const admin = Object.assign({}, FX.admin, c.adminPatch || {});
  const snap = clone(FX.snap);
  for (const k of c.drop || []) delete snap.car[k];
  const D = calc.prepare(snap, admin);
  const S = Object.assign(calc.newState(), clone(c.S || {}));
  for (const [k, v] of Object.entries(c.dom || {})) S[k] = v;
  S.mob = c.mob || '';
  S.mobFee = c.mobFee || 0;
  return { D, S: calc.settle(D, S) };
}
const shapeOk = (sale) => {
  assert.deepEqual(Object.keys(sale).sort(), [...SALE_KEYS].sort());
  for (const k of SALE_KEYS) assert.equal(typeof sale[k], MONEY.has(k) ? 'number' : 'string', k);
};

test('sale_of_mobile: Q.cur의 약속 칸만 + wcar "" + 색상, 금액이 맞아 검사를 지나요', () => {
  for (const name of ['m_inst24_gongsi', 'm_cash_gongsi']) {
    const { D, S } = dataFor(name);
    S.color = '블랙';
    const Q = calc.quote(D, S);
    const sale = F.saleOf(D, S, Q, null);
    shapeOk(sale);
    assert.equal(sale.wcar, '');
    assert.equal(sale.color, '블랙');
    for (const k of SALE_KEYS.filter((x) => x !== 'wcar' && x !== 'color')) assert.equal(sale[k], Q.cur[k] ?? (MONEY.has(k) ? 0 : ''), k);
    const left = sale.price - sale.sup - sale.ext - sale.cardAmt - sale.cash;
    assert.equal(left, sale.pay === '현금' ? 0 : sale.P, name);
    assert.equal(F.check({ ...clone(FXC.base), sale }), null, name);
  }
});

test('sale_of_wired: QW.cur + wcar = S.wcar, 없는 금액 칸은 0', () => {
  const { D, S } = dataFor('w_inet_only');
  assert.equal(S.mode, 'w');
  const QW = calc.quoteWired(D, S);
  const sale = F.saleOf(D, S, null, QW);
  shapeOk(sale);
  assert.equal(sale.sk, '유선');
  assert.equal(sale.wcar, S.wcar);
  assert.equal(sale.color, '');
  assert.equal(sale.P, 0);
  assert.equal(sale.plan, QW.cur.plan);
});

// 설치 전 점검 HANDSELL-2(곁): [변경판매] 같은 상담 글 칸에 붙여 넣은 TAB도 접수 칸(SLIP-9)처럼 서버가 '보낸 내용이 맞지 않아요'로 거절했어요.
test('sale_of_clean_text: 상담 글 칸의 TAB · 조절 글자도 다듬어 보내요', () => {
  const { D, S } = dataFor('m_inst24_gongsi');
  S.chg = '6개월 뒤\t요금제0으로 변경\u0007';
  assert.equal(F.saleOf(D, S, calc.quote(D, S), null).chg, '6개월 뒤 요금제0으로 변경');
});

test('sale_of_none_without_quote: 견적이 없거나 통신사가 없으면 null', () => {
  const { D, S } = dataFor('m_inst24_gongsi');
  assert.equal(F.saleOf(D, S, null, null), null);
  assert.equal(F.saleOf(D, S, { cur: null }, null), null);
  assert.equal(F.saleOf(D, S, { cur: { sk: '모바일', car: '' } }, null), null);
  assert.equal(F.saleOf(D, S, { cur: { sk: '기타', car: 'SK' } }, null), null, '모바일·세컨·유선만');
  const w = dataFor('w_inet_only');
  assert.equal(F.saleOf(w.D, w.S, calc.quote(D, S), null), null, '유선 상담이면 QW를 봐요');
});

test('summary_rows: 확인 한 장(가리지 않은 값), 일련번호 나중이면 "개통실이 채워요"', () => {
  const body = clone(FXC.base);
  assert.deepEqual(F.summary(body), [
    ['구분', '개인'],
    ['고객명', '홍시험'],
    ['전화번호', '010-0000-0000'],
    ['주민번호', '900101-1000000'],
    ['상품', 'SK 이동 · 갤럭시 S25 256GB · 아이시 블루'],
    ['요금제', '5GX 프라임(T 우주)'],
    ['보험', '없음'],
    ['결제', '할부24 · 선약24'],
    ['할부원금', '955,000원'],
    ['대리점', 'AB'],
    ['전 통신사', 'KT'],
    ['일련번호', '1234567'],
  ]);
  body.deal.serial_later = true;
  body.cust.kind = '미성년자';
  Object.assign(body.cust, { agent: '홍부모', agent_rel: '부', agent_phone: '01011112222', agent_rrn: '700101-1000000', addr: '서울시 가나구' });
  Object.assign(body.deal, { route: '기존고객', note: '첫 줄\n둘째 줄', memo: '메모', cash_in: 10000, transfer: 0, extra_in: 0, bank: '은행가', account: '123-456', holder: '홍부모' });
  body.sale.pay = '현금';
  body.sale.cash = 955000;
  body.sale.P = 0;
  const rows = F.summary(body);
  const get = (k) => (rows.find((r) => r[0] === k) || [])[1];
  assert.equal(get('일련번호'), '개통실이 채워요');
  assert.equal(get('대리인'), '홍부모(부)');
  assert.equal(get('대리인 연락처'), '010-1111-2222');
  assert.equal(get('대리인 주민번호'), '700101-1000000');
  assert.equal(get('택배주소'), '서울시 가나구');
  assert.equal(get('현금가'), '955,000원');
  assert.equal(get('할부원금'), undefined);
  assert.equal(get('특이사항'), '첫 줄\n둘째 줄');
  assert.equal(get('받은 돈'), '현금 10,000원');
  assert.equal(get('계좌'), '은행가 123-456 홍부모');
  assert.equal(get('판매루트'), '기존고객');
  assert.equal(get('판매 메모'), '메모');
  // 유심만·유선·법인
  const u = clone(FXC.base);
  u.deal.usim_only = true;
  u.deal.usim = 'eSIM';
  assert.equal((F.summary(u).find((r) => r[0] === '일련번호') || [])[1], '유심만(eSIM)');
  const w = clone(FXC.base);
  w.sale = clone(FXC.wired);
  const wr = F.summary(w);
  assert.equal(wr.find((r) => r[0] === '상품')[1], 'SK브로드밴드 동판 · 인터넷+TV');
  assert.equal(wr.find((r) => r[0] === '일련번호'), undefined, '유선은 일련번호 줄이 없어요');
  assert.equal(wr.find((r) => r[0] === '할부원금'), undefined);
  const corp = clone(FXC.base);
  corp.cust.kind = '법인';
  assert.equal(F.summary(corp).find((r) => r[0] === '법인번호')[1], '900101-1000000');
});

// 설치 전 점검(PCSLIP-2 · 4 · 8): 접수하면 고칠 수 없으니, 저절로 골라진 보험 · 부가와 카드 · 유선 상품을 확인 한 장에 다 보여요.
test('summary_ins_adds: 보험은 없어도 "없음"으로 보이고, 고른 부가는 한 줄이에요(PCSLIP-4)', () => {
  const get = (body, k) => (F.summary(body).find((r) => r[0] === k) || [])[1];
  const b = clone(FXC.base);
  assert.equal(get(b, '보험'), '없음');
  assert.equal(get(b, '부가'), undefined, '고른 부가가 없으면 줄이 없어요');
  Object.assign(b.sale, { ins: '가상보험 파손', a1: '가상부가1', a3: '가상부가3' });
  assert.equal(get(b, '보험'), '가상보험 파손');
  assert.equal(get(b, '부가'), '가상부가1 · 가상부가3');
  // 차례: 요금제 바로 뒤.
  assert.deepEqual(F.summary(b).map((r) => r[0]).slice(4, 9), ['상품', '요금제', '보험', '부가', '결제']);
  // 세컨도 같아요.
  b.sale.sk = '세컨';
  assert.equal(get(b, '보험'), '가상보험 파손');
  b.sale.ins = '';
  assert.equal(get(b, '보험'), '없음');
});

test('summary_card_row: 제휴카드 카드가는 할부원금 · 현금가 바로 뒤 한 줄, 없거나 유심만이면 없어요(PCSLIP-8)', () => {
  const rowsOf = (body) => F.summary(body).filter((r) => ['결제', '할부원금', '현금가', '제휴카드'].includes(r[0]));
  const b = clone(FXC.base);
  Object.assign(b.sale, { price: 1000000, sup: 153000, ext: 200000, dc: '공시', cardAmt: 647000, P: 0 });
  assert.equal(F.check(b), null, '바탕 몸이 검사를 지나야 이 시험이 뜻이 있어요');
  assert.deepEqual(rowsOf(b), [['결제', '할부24 · 공시'], ['할부원금', '0원'], ['제휴카드', '647,000원(카드사 할부)']]);
  Object.assign(b.sale, { pay: '현금', cardAmt: 600000, cash: 47000 });
  assert.deepEqual(rowsOf(b), [['결제', '현금 · 공시'], ['현금가', '47,000원'], ['제휴카드', '600,000원(카드사 할부)']]);
  b.deal.usim_only = true;
  assert.deepEqual(rowsOf(b), [], '유심만: 자리만 채운 단말의 돈이에요');
  const none = clone(FXC.base);
  assert.equal(rowsOf(none).some((r) => r[0] === '제휴카드'), false);
});

// 설치 전 점검 MONEY-1: 할부원금만 보면 왜 그만큼인지(선납 100,000원 · 카드가 300,000원을 뺀 값) 알 수 없었어요. 접수하면 고칠 수 없어요.
test('summary_prepaid_row: 할부의 선납 현금은 할부원금 바로 뒤 한 줄, 없거나 현금 · 유심만 · 유선이면 없어요', () => {
  const rowsOf = (body) => F.summary(body).filter((r) => ['결제', '할부원금', '현금가', '선납 현금', '제휴카드'].includes(r[0]));
  const b = clone(FXC.base);
  Object.assign(b.sale, { price: 1000000, sup: 153000, ext: 200000, dc: '공시', cardAmt: 300000, cash: 100000, P: 247000 });
  assert.equal(F.check(b), null, '바탕 몸이 검사를 지나야 이 시험이 뜻이 있어요');
  assert.deepEqual(rowsOf(b), [['결제', '할부24 · 공시'], ['할부원금', '247,000원'], ['선납 현금', '100,000원'], ['제휴카드', '300,000원(카드사 할부)']]);
  Object.assign(b.sale, { sk: '세컨', cardAmt: 0, P: 547000 });
  assert.deepEqual(rowsOf(b), [['결제', '할부24 · 공시'], ['할부원금', '547,000원'], ['선납 현금', '100,000원']], '세컨도 같아요');
  const has = (body) => rowsOf(body).some((r) => r[0] === '선납 현금');
  assert.equal(has({ ...b, sale: { ...b.sale, cash: 0, P: 647000 } }), false, '선납이 없으면');
  assert.equal(has({ ...b, sale: { ...b.sale, pay: '현금', cash: 647000, P: 0 } }), false, '현금은 현금가 줄이 있어요');
  assert.equal(has({ ...b, deal: { ...b.deal, usim_only: true } }), false, '유심만');
  assert.equal(has({ ...b, sale: { ...clone(FXC.wired), cash: 100000 } }), false, '유선');
});

test('summary_wired_rows: 유선은 TV · 셋톱 · TV2 · TV2 셋톱 · 결합 · 원스톱을 고른 것만 보여요(PCSLIP-2)', () => {
  const w = clone(FXC.base);
  w.sale = { ...clone(FXC.wired), dev: '인터넷+TV+TV+기타', benefit: '가상결합', a2: '가상TV 둘째', a3: '가상셋톱 둘째' };
  const rows = F.summary(w);
  const at = rows.findIndex((r) => r[0] === '요금제');
  assert.deepEqual(rows.slice(at, at + 8), [
    ['요금제', '광랜 500M'],
    ['TV', 'B tv 이코노미'],
    ['셋톱', '스마트3'],
    ['TV2', '가상TV 둘째'],
    ['TV2 셋톱', '가상셋톱 둘째'],
    ['결합', '가상결합'],
    ['원스톱', '적용'],
    ['대리점', 'AB'],
  ]);
  for (const k of ['보험', '부가', '제휴카드']) assert.equal(rows.find((r) => r[0] === k), undefined, `유선에는 ${k} 줄이 없어요`);
  // 인터넷만: 고르지 않은 것은 줄이 없어요.
  const i = clone(FXC.base);
  i.sale = { ...clone(FXC.wired), dev: '인터넷', ins: '', a1: '', chg: '' };
  const keys = F.summary(i).map((r) => r[0]);
  for (const k of ['TV', '셋톱', 'TV2', 'TV2 셋톱', '결합', '원스톱']) assert.ok(!keys.includes(k), k);
  // 모바일에는 유선 줄이 없어요(부가1~3은 '부가' 한 줄).
  const m = clone(FXC.base);
  Object.assign(m.sale, { a1: '가상부가1', a2: '가상부가2', a3: '가상부가3', chg: '' });
  const mk = F.summary(m).map((r) => r[0]);
  for (const k of ['TV', '셋톱', 'TV2', 'TV2 셋톱', '결합', '원스톱']) assert.ok(!mk.includes(k), k);
});

test('sup_mark: 공시지원금을 손으로 고친 접수는 특이사항 맨 앞에 표시를 붙여요(전체 점검 CONSULT-15 · CALC-5)', () => {
  const supMark = (note, e) => F.markNote(note, F.noteMarks(null, null, { sup: e }));
  const edit = { auto: 500000, now: 600000 };
  const mark = '[공시 고침: 자료 500,000원 → 600,000원]';
  assert.equal(supMark('메모', edit), `${mark} 메모`);
  assert.equal(supMark('', edit), mark);
  assert.equal(supMark(`${mark} 메모`, edit), `${mark} 메모`, '두 번 붙이지 않아요');
  // 서버 상한 500자(글자 수): 표시는 남기고 뒤를 잘라요. 두 칸짜리 글자도 반으로 자르지 않아요.
  const long = supMark('가'.repeat(500), edit);
  assert.equal(Array.from(long).length, 500);
  assert.ok(long.startsWith(`${mark} 가`));
  const wide = Array.from(supMark('\u{1F600}'.repeat(500), edit));
  assert.equal(wide.length, 500);
  assert.equal(wide[499], '\u{1F600}');
  // 고치지 않았으면 받은 글 그대로
  assert.equal(supMark('메모', null), '메모');
  assert.equal(supMark('', null), '');
  // 확인 한 장의 경고 줄
  assert.equal(F.supWarn(edit), '공시지원금을 직접 고쳤어요: 자료 500,000원 → 600,000원');
  assert.equal(F.supWarn(null), '');
  // 표시를 붙이느라 특이사항 끝이 잘리면 같은 줄에서 알려요(전체 점검 CONSULT-15 검토: 말없이 자르지 않아요). 글자 수로 세요.
  const warn = '공시지원금을 직접 고쳤어요: 자료 500,000원 → 600,000원';
  const over = Array.from(mark).length + 1;
  const cutSay = (n) => `${warn} · 이 표시를 붙이느라 특이사항 끝 ${n}자가 잘렸어요. 특이사항을 줄여 주세요.`;
  assert.equal(F.supWarn(edit, '가'.repeat(500)), cutSay(over));
  assert.equal(F.supWarn(edit, '\u{1F600}'.repeat(500)), cutSay(over));
  assert.equal(F.supWarn(edit, '가'.repeat(501 - over)), cutSay(1));
  assert.equal(F.supWarn(edit, '가'.repeat(500 - over)), warn, '딱 500자면 잘리지 않아요');
  assert.equal(F.supWarn(edit, '메모'), warn);
  assert.equal(F.supWarn(edit, ''), warn);
  assert.equal(F.supWarn(edit, `${mark} ${'가'.repeat(499 - over)}`), warn, '이미 붙은 표시는 다시 세지 않아요');
  assert.equal(F.supWarn(null, '가'.repeat(500)), '', '고치지 않았으면 자를 것도 없어요');
  // 접수 몸에 넣어도 검사는 그대로 통과하고 확인 한 장 특이사항에 보여요
  const body = clone(FXC.base);
  body.deal.note = supMark('메모', edit);
  assert.equal(F.check(body), null);
  assert.equal(F.summary(body).find((r) => r[0] === '특이사항')[1], `${mark} 메모`);
});

// 설치 전 점검(PCSLIP-2 · 8): 장부에 자리가 없어 말없이 빠지던 것(유선 추가판매 글 · TV2 셋톱, 제휴카드 카드가)을 특이사항 맨 앞에 붙여요.
test('note_marks: 유선 추가판매 · TV2 셋톱, 제휴카드 카드가 표시를 만들어요(유심만 · 다른 상품에는 안 붙어요)', () => {
  const w = { ...clone(FXC.wired), dev: '인터넷+TV+TV+기타', a2: '가상TV 둘째', a3: '가상셋톱 둘째' };
  const deal = clone(FXC.base.deal);
  assert.deepEqual(F.noteMarks(w, deal, { wextra: '인터넷 전화 2회선' }), ['[추가판매: 인터넷 전화 2회선]', '[TV2 셋톱: 가상셋톱 둘째]']);
  assert.deepEqual(F.noteMarks(clone(FXC.wired), deal, { wextra: '' }), [], '추가판매 · TV2 셋톱이 없는 유선');
  assert.deepEqual(F.noteMarks(clone(FXC.wired), deal, {}), []);
  // 붙여 넣은 TAB · 조절 글자는 서버가 거절해서 다듬어요. 앞뒤 빈칸도 빼요.
  assert.deepEqual(F.noteMarks(clone(FXC.wired), deal, { wextra: ' 추가TV\t2대\u0007 ' }), ['[추가판매: 추가TV 2대]']);
  assert.deepEqual(F.noteMarks(clone(FXC.wired), deal, { wextra: ' \t ' }), [], '빈칸뿐인 글');
  // 모바일 · 세컨: 제휴카드 카드가. 추가판매 글이 남아 있어도(유선에서 넘어옴) 붙지 않고, 부가3은 TV2 셋톱이 아니에요.
  const m = { ...clone(FXC.base.sale), cardAmt: 647000, a3: '가상부가3' };
  assert.deepEqual(F.noteMarks(m, deal, { wextra: '남은 글' }), ['[제휴카드 카드가 647,000원]']);
  assert.deepEqual(F.noteMarks({ ...m, sk: '세컨' }, deal, {}), ['[제휴카드 카드가 647,000원]']);
  assert.deepEqual(F.noteMarks({ ...m, cardAmt: 0 }, deal, {}), []);
  assert.deepEqual(F.noteMarks(m, { ...deal, usim_only: true }, {}), [], '유심만: 단말 돈을 보내지 않아요');
  // 유선은 유심만이 켜진 채 남아 있어도 그대로 붙어요(유선에는 유심만 칸이 없어요).
  assert.deepEqual(F.noteMarks(w, { ...deal, usim_only: true }, { wextra: '홈케어' }), ['[추가판매: 홈케어]', '[TV2 셋톱: 가상셋톱 둘째]']);
  // 공시 고침이 맨 앞이에요.
  assert.deepEqual(F.noteMarks(m, deal, { sup: { auto: 500000, now: 600000 } }),
    ['[공시 고침: 자료 500,000원 → 600,000원]', '[제휴카드 카드가 647,000원]']);
  assert.deepEqual(F.noteMarks(null, null, null), []);
  // 설치 전 점검 HANDSELL-2: [변경판매]에 적은 약속(요금제 바꾸기 등)도 장부에 자리가 없어 말없이 사라졌어요. 유선의 chg는 원스톱이라 빼요.
  const chg = { ...m, cardAmt: 0, chg: ' 6개월 뒤\t요금제0으로 변경 ' };
  assert.deepEqual(F.noteMarks(chg, deal, {}), ['[변경판매: 6개월 뒤 요금제0으로 변경]']);
  assert.deepEqual(F.noteMarks({ ...chg, sk: '세컨' }, deal, {}), ['[변경판매: 6개월 뒤 요금제0으로 변경]']);
  assert.deepEqual(F.noteMarks(chg, { ...deal, usim_only: true }, {}), ['[변경판매: 6개월 뒤 요금제0으로 변경]'], '유심만 개통에도 요금제 약속이 있어요');
  assert.deepEqual(F.noteMarks({ ...chg, cardAmt: 647000 }, deal, { sup: { auto: 500000, now: 600000 } }),
    ['[공시 고침: 자료 500,000원 → 600,000원]', '[변경판매: 6개월 뒤 요금제0으로 변경]', '[제휴카드 카드가 647,000원]']);
  assert.deepEqual(F.noteMarks({ ...chg, chg: ' \t ' }, deal, {}), [], '빈칸뿐인 글');
  assert.deepEqual(F.noteMarks({ ...clone(FXC.wired), chg: '원스톱' }, deal, {}), [], '유선의 원스톱은 확인 한 장 · 장부에 자리가 있어요');
  // 확인 한 장의 특이사항 줄에 보여요(판매사가 적은 글은 그 뒤에 그대로).
  const sent = clone(FXC.base);
  sent.sale.chg = '6개월 뒤 요금제0으로 변경';
  sent.deal.note = F.markNote('오후 개통', F.noteMarks(sent.sale, sent.deal, {}));
  assert.equal(F.summary(sent).find((r) => r[0] === '특이사항')[1], '[변경판매: 6개월 뒤 요금제0으로 변경] 오후 개통');
});

// 설치 전 점검 HANDSELL-2 다시 검토: 변경판매 글이 장부로 가게 되면서, [새 손님 접수] 뒤 상담에 그대로 남은 앞 손님 약속이 다음 손님 장부에도 붙었어요.
const PROMISE = '6개월 뒤 요금제0으로 변경';
const leftNote = (names) => `앞 손님 때 적은 ${names} 글은 상담에서 지웠어요. 이 손님과도 약속했으면 다시 적어 주세요.`;
test('words_of: 상담에 적힌 약속 글을 지금 판매구분에서 안 보이는 칸까지 다 읽어요', () => {
  // 상담 칸은 다듬기 전 글이라 앞뒤 빈칸 · TAB을 다듬어 줘요. 받은 상담은 고치지 않아요.
  const S = { ...calc.newState(), chg: ' 6개월 뒤\t요금제0으로 변경 ', wx: ' \t ' };
  const was = clone(S);
  assert.deepEqual(F.wordsOf(S), { chg: PROMISE });
  assert.deepEqual(S, was);
  // 판매구분을 바꿔도 안 보이게 된 칸의 글은 상담에 남아요: 바꿔서 접수해도 그 글을 기억해야 다음 손님 때 비워요.
  const m = dataFor('m_inst24_gongsi');
  m.S.chg = PROMISE;
  calc.apply(m.D, m.S, 'sk', 'w');
  assert.deepEqual([m.S.mode, F.wordsOf(m.S)], ['w', { chg: PROMISE }], '유선으로 바꿔 숨은 변경판매');
  const w = dataFor('w_inet_only');
  w.S.wx = '추가TV 2대';
  calc.apply(w.D, w.S, 'sk', 'm');
  assert.deepEqual([w.S.mode, F.wordsOf(w.S)], ['m', { wx: '추가TV 2대' }], '모바일로 바꿔 숨은 추가판매');
  w.S.chg = PROMISE;
  assert.deepEqual(F.wordsOf(w.S), { chg: PROMISE, wx: '추가TV 2대' });
  for (const none of [calc.newState(), { chg: ' \t ', wx: '' }, {}, null, undefined]) assert.deepEqual(F.wordsOf(none), {}, JSON.stringify(none));
});

test('words_left: 접수할 때 있던 약속 글이 상담 칸에 그대로 남았으면 비울 값을, 다음 손님 글로 고쳤으면 그 칸은 빼고 줘요', () => {
  // 앞뒤 빈칸 · TAB만 다르면 같은 글이에요. 받은 상담은 고치지 않아요.
  const S = { ...calc.newState(), chg: ' 6개월 뒤\t요금제0으로 변경 ', wx: '추가TV 2대', chWxFee: 5000, chWx: true, chWdX: '2026-07-01' };
  const was = clone(S);
  assert.deepEqual(F.wordsLeft(S, { chg: PROMISE }), { ids: ['chg'], blank: { chg: '' }, note: leftNote('[변경판매]') }, '접수한 뒤에 적은 추가판매는 남겨요');
  // 추가판매는 글에 딸린 월 요금 · 해지 · 해지일도 같이 비워요(글만 비우면 숨어 있다가 다음 글에 앞 손님 요금이 되살아나요).
  const wx = { wx: '', chWxFee: 0, chWx: false, chWdX: '' };
  assert.deepEqual(F.wordsLeft(S, { wx: '추가TV 2대' }), { ids: ['wx'], blank: wx, note: leftNote('[추가판매]') });
  const both = F.wordsLeft(S, { chg: PROMISE, wx: '추가TV 2대' });
  assert.deepEqual(both, { ids: ['chg', 'wx'], blank: { chg: '', ...wx }, note: leftNote('[변경판매] · [추가판매]') });
  assert.deepEqual(S, was);
  // 다음 손님 상담을 먼저 만들며 고친 글은 남기고, 그대로인 칸만 비워요.
  assert.deepEqual(F.wordsLeft({ ...S, chg: '3개월 뒤 요금제1로 변경' }, F.wordsOf(S)), { ids: ['wx'], blank: wx, note: leftNote('[추가판매]') });
  assert.deepEqual(F.wordsLeft({ ...S, wx: '추가TV 3대' }, F.wordsOf(S)), { ids: ['chg'], blank: { chg: '' }, note: leftNote('[변경판매]') });
  assert.equal(F.wordsLeft({ ...S, chg: '3개월 뒤 요금제1로 변경', wx: '추가TV 3대' }, F.wordsOf(S)), null);
  assert.equal(F.wordsLeft({ ...S, chg: '', wx: '' }, F.wordsOf(S)), null, '이미 비운 칸');
  for (const none of [null, undefined, {}]) assert.equal(F.wordsLeft(S, none), null, '약속 글 없이 보낸 접수');
  assert.equal(F.wordsLeft(calc.newState(), {}), null);
  assert.equal(F.wordsLeft(null, F.wordsOf(S)), null);
  // 비운 값은 [새 상담]의 처음 값과 같아요.
  for (const [k, v] of Object.entries(both.blank)) assert.deepEqual(v, calc.newState()[k], k);
});

// 설치 전 최종 점검 LEFT-12: 유선 [추가판매] 글만 손으로 지우면 딸린 월 요금 · 해지 칸이 안 보이기만 하고 값은 남아서, 다음 손님 글을 적으면
// 앞 손님 요금이 되살아났어요. 글을 비운 채 칸을 떠날 때 같이 비워요. PC와 앱이 같은 규칙이에요(PC의 움직임은 pc.e2e.cjs가 봐요).
test('wx_leave_blank: 추가판매 글을 비우고 칸을 떠나면 월 요금 · 해지 · 해지일도 비워요(PC와 앱)', () => {
  // 윈도우에서 받은 파일은 줄 끝이 \r\n이에요.
  const read = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const old = { chWxFee: 30000, chWx: true, chWdX: '2026-07-01' };
  const fresh = calc.newState();
  const none = { chWxFee: fresh.chWxFee, chWx: fresh.chWx, chWdX: fresh.chWdX };
  const tag = (name) => ({ closest: (q) => (q.split(', ').includes(name) ? {} : null) });
  for (const [name, src] of [['PC', read('../view-consult.js')], ['앱', read('../../../app/ui/inv/consult.js')]]) {
    const m = src.match(/\n  function wxLeave\(e\) \{\n([\s\S]*?)\n  \}\n/);
    assert.ok(m, `${name} 상담: 추가판매 칸을 떠날 때 하는 일(wxLeave)이 없어요`);
    assert.match(src, /\n    if \((?:id|fid) === 'wx'\) el\.addEventListener\('blur', wxLeave\);\n/, `${name} 상담: 추가판매 칸에 달아요`);
    const run = new Function('S', 'D', 'SD', 'els', 'document', 'draw', 'e', m[1]);
    /** 추가판매 칸을 떠나요 → [떠난 뒤 딸린 값, 다시 그린 횟수]. stay: 창만 떠나 커서가 칸에 남음, rebuilt: 새 자료로 화면을 다시 짓는 중. */
    const leave = (wx, { to = null, stay = false, rebuilt = false, ...had } = {}) => {
      const S = { ...calc.newState(), mode: 'w', ...old, ...had, wx };
      const el = {};
      let drawn = 0;
      run(S, 1, rebuilt ? 2 : 1, { wx: el }, { activeElement: stay ? el : {} }, () => { drawn += 1; }, { relatedTarget: to });
      assert.equal(S.wx, wx, `${name}: 글은 건드리지 않아요`);
      return [{ chWxFee: S.chWxFee, chWx: S.chWx, chWdX: S.chWdX }, drawn];
    };
    assert.deepEqual(leave(''), [none, 1], `${name}: 비운 채 떠나면 비우고, 해지를 켜 뒀으면 변경 계획도 다시 그려요`);
    assert.deepEqual(leave(' \t '), [none, 1], `${name}: 빈칸뿐인 글도 칸이 안 보여요`);
    assert.deepEqual(leave('', { to: tag('input') }), [none, 1], `${name}: 다른 칸으로 가도`);
    assert.deepEqual(leave('', { chWx: false }), [none, 0], `${name}: 요금은 이미 안 보여서 다시 그릴 것이 없어요`);
    // 누르느라 떠났을 때 다시 그리면 [새 상담] 같은 단추 · 카드의 접힌 제목([혜택 자세히 보기])이 새로 만들어져 누른 것이 사라져요.
    for (const t of ['button', 'summary']) assert.deepEqual(leave('', { to: tag(t) }), [none, 0], `${name}: ${t}을(를) 누르느라 떠남`);
    assert.deepEqual(leave('인터넷 전화'), [old, 0], `${name}: 글이 있으면 그대로`);
    assert.deepEqual(leave('', { stay: true }), [old, 0], `${name}: 창만 잠깐 떠나면(찾아보고 와서 다시 쳐요) 그대로`);
    // PC는 새 자료로 화면을 다시 지어도 커서를 그 칸에 돌려놔서 떠난 것이 아니에요. 앱은 커서가 빠져서 떠난 것과 같아요.
    assert.deepEqual(leave('', { rebuilt: true }), name === 'PC' ? [old, 0] : [none, 1], `${name}: 새 자료로 화면을 다시 지음`);
  }
  // 접수에는 글만 가요(특이사항 표시). 글이 없으면 남은 요금 · 해지는 접수 몸에도 표시에도 실리지 않아요.
  const { D, S } = dataFor('w_inet_only');
  S.wx = '';
  const sale = F.saleOf(D, S, null, calc.quoteWired(D, S));
  Object.assign(S, old);
  const QW = calc.quoteWired(D, S);
  assert.deepEqual(F.saleOf(D, S, null, QW), sale);
  assert.deepEqual(F.noteMarks(sale, {}, { wextra: QW.cur.wextra }), []);
});

test('note_mark: 표시들을 특이사항 맨 앞에 한 번만 붙이고 500자에 맞춰 뒤를 잘라요', () => {
  const marks = ['[추가판매: 인터넷 전화 2회선]', '[TV2 셋톱: 가상셋톱 둘째]'];
  const head = marks.join(' ');
  assert.equal(F.markNote('메모', marks), `${head} 메모`);
  assert.equal(F.markNote('', marks), head);
  assert.equal(F.markNote('첫 줄\n둘째 줄', marks), `${head} 첫 줄\n둘째 줄`, '적은 줄은 그대로');
  assert.equal(F.markNote('메모', []), '메모', '표시가 없으면 받은 글 그대로');
  assert.equal(F.markNote('', []), '');
  // 두 번 붙지 않아요: 이미 붙은 글 · 하나만 붙은 글 · 차례가 다른 글.
  assert.equal(F.markNote(`${head} 메모`, marks), `${head} 메모`);
  assert.equal(F.markNote(head, marks), head);
  assert.equal(F.markNote(`${marks[1]} 메모`, marks), `${head} 메모`);
  assert.equal(F.markNote(`${marks[1]} ${marks[0]} 메모`, marks), `${head} 메모`);
  assert.equal(F.markNote('메모', ['', marks[0]]), `${marks[0]} 메모`, '빈 표시는 건너뛰어요');
  // 서버 상한 500자(글자 수): 표시는 남기고 뒤를 잘라요. 두 칸짜리 글자도 반으로 자르지 않아요.
  const long = F.markNote('가'.repeat(500), marks);
  assert.equal(Array.from(long).length, 500);
  assert.ok(long.startsWith(`${head} 가`));
  const wide = Array.from(F.markNote('\u{1F600}'.repeat(500), marks));
  assert.equal(wide.length, 500);
  assert.equal(wide[499], '\u{1F600}');
  // '='처럼 장부가 셈으로 읽는 글자로 시작하지 않아요: 표시는 늘 '['로 시작해요.
  const odd = F.markNote('=1+1', F.noteMarks(clone(FXC.wired), {}, { wextra: '=SUM(A1)' }));
  assert.equal(odd, '[추가판매: =SUM(A1)] =1+1');
  for (const x of ['=1', '+1', '-1', '@a']) assert.equal(F.noteMarks(clone(FXC.wired), {}, { wextra: x })[0][0], '[');
  // 접수 몸에 넣어도 검사는 그대로 통과하고 확인 한 장 특이사항에 보여요.
  const body = clone(FXC.base);
  body.sale = clone(FXC.wired);
  body.deal.note = F.markNote('메모', marks);
  assert.equal(F.check(body), null);
  assert.equal(F.summary(body).find((r) => r[0] === '특이사항')[1], `${head} 메모`);
});

test('mark_warn: 표시를 붙이느라 특이사항 끝이 잘리면 몇 자인지 알려요(공시 고침이 있으면 그 줄에 붙여요)', () => {
  const card = '[제휴카드 카드가 647,000원]';
  const over = Array.from(card).length + 1;
  const say = (n) => `특이사항 맨 앞에 표시를 붙이느라 끝 ${n}자가 잘렸어요. 특이사항을 줄여 주세요.`;
  assert.equal(F.markWarn('가'.repeat(500), [card]), say(over));
  assert.equal(F.markWarn('가'.repeat(501 - over), [card]), say(1));
  assert.equal(F.markWarn('가'.repeat(500 - over), [card]), '', '딱 500자면 잘리지 않아요');
  assert.equal(F.markWarn('메모', [card]), '');
  assert.equal(F.markWarn('가'.repeat(500), []), '', '표시가 없으면 자를 것도 없어요');
  // 공시 고침과 제휴카드가 같이 붙으면 둘 다 센 글자 수예요.
  const sup = { auto: 500000, now: 600000 };
  const both = ['[공시 고침: 자료 500,000원 → 600,000원]', card];
  const n = Array.from(both.join(' ')).length + 1;
  assert.equal(F.supWarn(sup, '가'.repeat(500), both),
    `공시지원금을 직접 고쳤어요: 자료 500,000원 → 600,000원 · 이 표시를 붙이느라 특이사항 끝 ${n}자가 잘렸어요. 특이사항을 줄여 주세요.`);
  assert.equal(F.supWarn(sup, '메모', both), '공시지원금을 직접 고쳤어요: 자료 500,000원 → 600,000원');
  assert.equal(F.supWarn(null, '가'.repeat(500), [card]), '');
});

test('usim_ins_warn: 유심만 접수에 보험이 들어가면 알려요(막지도 빼지도 않아요, PCSLIP-4)', () => {
  const sale = { ...clone(FXC.base.sale), ins: '가상보험 파손' };
  assert.equal(F.usimInsWarn(sale, { usim_only: true }), '유심만 접수인데 보험(가상보험 파손)이 들어가요. 아니면 상담에서 보험을 빼 주세요');
  assert.equal(F.usimInsWarn(sale, { usim_only: false }), '');
  assert.equal(F.usimInsWarn({ ...sale, ins: '' }, { usim_only: true }), '');
  // 유선의 ins 칸은 TV예요. 유심만이 켜진 채 남아 있어도 알리지 않아요.
  assert.equal(F.usimInsWarn(clone(FXC.wired), { usim_only: true }), '');
  assert.equal(F.usimInsWarn(null, null), '');
});

test('same_car_warn: 번호이동인데 전 통신사가 새 통신사와 같으면 알려요(막지 않아요, HANDSELL-7)', () => {
  // 3사 비교에서 통신사를 바꾸면 전 통신사 칸은 그대로라, KT 손님이 'KT 이동 · 전 통신사 KT'로 말없이 접수됐어요.
  const say = '전 통신사가 새 통신사와 같아요. 기변이 아닌지 봐 주세요';
  const body = (sale, prev, deal) => ({ ...clone(FXC.base), sale: { ...clone(FXC.base.sale), ...sale }, deal: { ...clone(FXC.base.deal), prev_car: prev, ...deal } });
  for (const car of ['SK', 'KT', 'LG']) assert.equal(F.sameCarWarn(body({ car, typ: '이동' }, car)), say, car);
  assert.equal(F.sameCarWarn(body({ car: 'KT', typ: '이동' }, 'KT', { usim_only: true })), say, '유심만도 같아요');
  assert.equal(F.sameCarWarn(body({ car: 'KT', typ: '이동', sk: '세컨' }, 'KT')), say, '세컨도 같아요');
  assert.equal(F.sameCarWarn(body({ car: 'KT', typ: '이동' }, 'SK')), '');
  assert.equal(F.sameCarWarn(body({ car: 'KT', typ: '이동' }, '알뜰')), '', '알뜰폰에서 오는 것은 번호이동이에요');
  assert.equal(F.sameCarWarn(body({ car: 'KT', typ: '이동' }, '')), '', '안 고른 것은 검사가 막아요');
  assert.equal(F.sameCarWarn(body({ car: 'KT', typ: '기변' }, 'KT')), '');
  assert.equal(F.sameCarWarn(body({ car: 'KT', typ: '신규' }, 'KT')), '');
  assert.equal(F.sameCarWarn({ ...body({}, 'KT'), sale: { ...clone(FXC.wired), wcar: 'KT', car: 'KT', typ: '이동' } }), '', '유선에는 전 통신사 칸이 없어요');
  assert.equal(F.sameCarWarn(null), '');
  // 막지 않아요: 검사(서버와 같아야 해요)는 그대로 지나가요.
  assert.equal(F.check(body({ car: 'KT', typ: '이동' }, 'KT')), null);
});

test('summary_usim_only: 유심만이면 자리만 채운 단말·색상·결제 금액 줄이 없어요(전체 점검 SLIP-1)', () => {
  const u = clone(FXC.base);
  u.deal.usim_only = true;
  u.deal.usim = 'eSIM';
  assert.ok(u.sale.dev && u.sale.color && u.sale.P > 0, '바탕 몸에 단말·색상·할부원금이 있어야 이 시험이 뜻이 있어요');
  const rows = F.summary(u);
  const get = (k) => (rows.find((r) => r[0] === k) || [])[1];
  assert.equal(get('상품'), 'SK 이동 · 유심만');
  assert.equal(get('결제'), undefined);
  assert.equal(get('할부원금'), undefined);
  assert.equal(get('현금가'), undefined);
  assert.equal(get('요금제'), '5GX 프라임(T 우주)', '요금제 줄은 그대로');
  // 보험 · 부가는 유심만이어도 장부에 들어가요(자급제 단말이면 보험을 들 수 있어요): 보이기만 해요(설치 전 점검 PCSLIP-4).
  assert.equal(get('보험'), '없음');
  const v = clone(u);
  Object.assign(v.sale, { ins: '가상보험 파손', a1: '가상부가1' });
  assert.equal((F.summary(v).find((r) => r[0] === '보험') || [])[1], '가상보험 파손');
  assert.equal((F.summary(v).find((r) => r[0] === '부가') || [])[1], '가상부가1');
  assert.equal(get('대리점'), 'AB');
  assert.equal(get('전 통신사'), 'KT');
  assert.equal(get('일련번호'), '유심만(eSIM)', '일련번호 줄은 그대로');
  // 현금 견적이어도 현금가 줄이 없어요.
  u.sale.pay = '현금';
  u.sale.cash = 955000;
  u.sale.P = 0;
  assert.equal(F.summary(u).find((r) => r[0] === '현금가'), undefined);
  // 유선은 유심만이 켜진 채 남아 있어도 줄이 그대로예요(유선에는 유심만 칸이 없어요).
  const w = clone(FXC.base);
  w.sale = clone(FXC.wired);
  w.deal.usim_only = true;
  assert.equal(F.summary(w).find((r) => r[0] === '상품')[1], 'SK브로드밴드 동판 · 인터넷+TV');
  // 유심만이 아니면 앞과 같아요.
  const n = clone(FXC.base);
  assert.equal(F.summary(n).find((r) => r[0] === '상품')[1], 'SK 이동 · 갤럭시 S25 256GB · 아이시 블루');
  assert.equal(F.summary(n).find((r) => r[0] === '할부원금')[1], '955,000원');
});

test('price_wanted: 단가표 값은 모바일 견적에만 붙이고, 유심만 접수에는 붙이지 않아요(전체 점검 SLIP-1)', () => {
  assert.equal(F.priceWanted({ sk: '모바일' }, { usim_only: false }), true);
  assert.equal(F.priceWanted({ sk: '모바일' }, { usim_only: true }), false, '유심만: 자리만 채운 단말의 값이에요');
  assert.equal(F.priceWanted({ sk: '세컨' }, { usim_only: false }), false);
  assert.equal(F.priceWanted({ sk: '유선' }, { usim_only: false }), false);
  assert.equal(F.priceWanted(null, { usim_only: false }), false);
  assert.equal(F.priceWanted({ sk: '모바일' }, null), true);
});

test('minor_as_adult: 구분이 개인인데 주민번호로는 만 19세가 안 된 손님(전체 점검 SLIP-5)', () => {
  const c = (kind, rrn) => ({ kind, rrn });
  // 2010-05-05생: 2026-12-19에 만 16세.
  assert.equal(F.minorAsAdult(c('개인', '100505-3000000'), '2026-12-19'), true);
  assert.equal(F.minorAsAdult(c('개인', '1005054000000'), '2026-12-19'), true, '하이픈 없이 적어도');
  // 어른(1990년생) · 구분을 이미 미성년자로 고름 · 법인(법인번호로 나이를 재지 않아요).
  assert.equal(F.minorAsAdult(c('개인', '900101-1000000'), '2026-12-19'), false);
  assert.equal(F.minorAsAdult(c('미성년자', '100505-3000000'), '2026-12-19'), false);
  assert.equal(F.minorAsAdult(c('법인', '100505-3000000'), '2026-12-19'), false);
  // 만 19세 생일 전날까지는 미성년자, 생일부터는 아니에요(2007-12-20생).
  assert.equal(F.minorAsAdult(c('개인', '071220-3000000'), '2026-12-19'), true);
  assert.equal(F.minorAsAdult(c('개인', '071220-3000000'), '2026-12-20'), false);
  // 7번째 자리로 세기를 정해요(rrnOk와 같게): 1·2·5·6은 1900년대라 어른.
  assert.equal(F.minorAsAdult(c('개인', '100505-1000000'), '2026-12-19'), false);
  assert.equal(F.minorAsAdult(c('개인', '100505-7000000'), '2026-12-19'), true, '외국인 등록번호(7·8)도 2000년대');
  // 주민번호나 날짜를 못 읽으면 묻지 않아요(검사 check가 먼저 걸러요).
  assert.equal(F.minorAsAdult(c('개인', '100505-300000'), '2026-12-19'), false);
  assert.equal(F.minorAsAdult(c('개인', '101305-3000000'), '2026-12-19'), false);
  assert.equal(F.minorAsAdult(c('개인', '100505-3000000'), ''), false);
  assert.equal(F.minorAsAdult(c('개인', '100505-3000000'), '2026/12/19'), false);
  assert.equal(F.minorAsAdult(null, '2026-12-19'), false);
});

test('usim_print_ask: 유심만 접수의 인쇄 물음 글은 한 곳에서 만들어요(전체 점검 SLIP-1)', () => {
  assert.equal(F.usimPrintAsk('서식지'), '유심만 접수예요. 서식지에 상담에서 고른 단말·할부 금액이 찍혀요. 그래도 인쇄할까요?');
  assert.equal(F.usimPrintAsk('견적서·안내장'), '유심만 접수예요. 견적서·안내장에 상담에서 고른 단말·할부 금액이 찍혀요. 그래도 인쇄할까요?');
});

// 전체 점검 UX-1 · APPSALES-3: [새 상담]·[이어서 …]가 적어 둔 손님·접수 정보를 말없이 지우지 않게, 물을지 보는 판정이에요.
test('dirty: 적어 둔 것이 있는지([새 상담]은 손님까지, [이어서 …]는 접수 정보만 봐요)', () => {
  const cust = (over) => ({ kind: '개인', name: '', phone: '', rrn: '', agent: '', agent_rel: '', agent_phone: '', agent_rrn: '', addr: '', ...over });
  const deal = (over) => ({
    agency: '', prev_car: '', serial: '', serial_later: false, usim_only: false, usim: '', route: '', note: '', memo: '',
    cash_in: '', transfer: '', extra_in: '', bank: '', account: '', holder: '', ...over,
  });
  const sl = (over) => ({ stage: 'edit', unsure: false, cust: cust(), deal: deal(), ...over });
  assert.equal(F.dirty(sl(), 'all'), false, '빈 칸');
  assert.equal(F.dirty(sl({ cust: cust({ kind: '법인' }) }), 'all'), false, '구분만 바꾼 것은 적은 것으로 치지 않아요');
  assert.equal(F.dirty(sl({ cust: cust({ name: '홍시험' }) }), 'all'), true, '손님 칸');
  assert.equal(F.dirty(sl({ cust: cust({ name: '홍시험' }) }), 'deal'), false, '[이어서 …]는 손님을 남기니 손님 칸은 안 봐요');
  assert.equal(F.dirty(sl({ deal: deal({ memo: '메모' }) }), 'all'), true, '접수 정보 칸');
  assert.equal(F.dirty(sl({ deal: deal({ memo: '메모' }) }), 'deal'), true);
  assert.equal(F.dirty(sl({ deal: deal({ usim_only: true }) }), 'deal'), true, '켠 단추도');
  assert.equal(F.dirty(sl({ deal: deal({ cash_in: '0' }) }), 'deal'), true, '적은 금액 글');
  assert.equal(F.dirty(sl({ stage: 'sum' }), 'deal'), true, '확인 한 장');
  assert.equal(F.dirty(sl({ stage: 'fail' }), 'deal'), true, '답을 못 받음');
  assert.equal(F.dirty(sl({ unsure: true }), 'all'), true, '앞 접수가 들어갔을 수 있음');
  assert.equal(F.dirty(sl({ stage: 'done', cust: cust({ name: '홍시험' }) }), 'all'), false, '접수가 끝났으면 묻지 않아요');
  assert.equal(F.dirty(sl({ stage: 'done', unsure: true }), 'deal'), false);
  assert.equal(F.dirty(null, 'all'), false);
  assert.equal(F.dirty({ stage: 'edit' }, 'all'), false, '칸이 없어도 터지지 않아요');
});

// 전체 점검 UX-8: 통신사에 대리점이 하나뿐이면 화면이 저절로 골라요. 사람이 적은 것이 아니라서 '지울까요?'를 묻지 않아요.
test('auto_agency: 대리점이 하나뿐이고 아직 고르지 않았을 때만 그 대리점', () => {
  assert.equal(F.autoAgency(['AB'], ''), 'AB');
  assert.equal(F.autoAgency(['AB'], 'AB'), '', '이미 골랐으면 건드리지 않아요');
  assert.equal(F.autoAgency(['AB', 'GH'], ''), '', '둘 이상이면 사람이 골라요');
  assert.equal(F.autoAgency([], ''), '');
  assert.equal(F.autoAgency(null, ''), '');
  assert.equal(F.autoAgency([''], ''), '', '빈 이름은 고르지 않아요');
  assert.equal(F.autoAgency([7], ''), '', '글이 아니면 고르지 않아요');
  // 사람이 일부러 [고르기]로 되돌린 대리점은 다시 저절로 고르지 않아요([접수]가 '대리점을 골라 주세요'라고 한 칸이 저절로 채워지지 않게).
  assert.equal(F.autoAgency(['AB'], '', 'AB'), '', '일부러 비운 대리점');
  assert.equal(F.autoAgency(['CD'], '', 'AB'), 'CD', '통신사를 바꿔 다른 대리점 하나뿐이면 골라요');
  assert.equal(F.autoAgency(['AB'], '', ''), 'AB');
});

test('dirty_auto_agency: 하나뿐이라 저절로 골라진 대리점은 적어 둔 것으로 세지 않아요', () => {
  const deal = (over) => ({
    agency: '', prev_car: '', serial: '', serial_later: false, usim_only: false, usim: '', route: '', note: '', memo: '',
    cash_in: '', transfer: '', extra_in: '', bank: '', account: '', holder: '', ...over,
  });
  const sl = (over) => ({ stage: 'edit', unsure: false, cust: { kind: '개인', name: '' }, deal: deal(), ...over });
  assert.equal(F.dirty(sl({ agencyAuto: 'AB', deal: deal({ agency: 'AB' }) }), 'all'), false);
  assert.equal(F.dirty(sl({ agencyAuto: 'AB', deal: deal({ agency: 'AB' }) }), 'deal'), false);
  assert.equal(F.dirty(sl({ deal: deal({ agency: 'AB' }) }), 'deal'), true, '손으로 고른 대리점은 세요');
  assert.equal(F.dirty(sl({ agencyAuto: '', deal: deal({ agency: 'AB' }) }), 'deal'), true);
  assert.equal(F.dirty(sl({ agencyAuto: 'AB', deal: deal({ agency: 'CD' }) }), 'deal'), true, '그 뒤 다른 대리점으로 바꿨으면 세요');
  assert.equal(F.dirty(sl({ agencyAuto: 'AB', deal: deal({ agency: 'AB', memo: '메모' }) }), 'deal'), true, '다른 칸을 적었으면 세요');
  assert.equal(F.dirty(sl({ agencyAuto: 'AB', cust: { kind: '개인', name: '홍시험' }, deal: deal({ agency: 'AB' }) }), 'all'), true, '손님 칸은 그대로 세요');
  assert.equal(F.dirty(sl({ agencyAuto: 'AB', stage: 'sum', deal: deal({ agency: 'AB' }) }), 'deal'), true, '확인 한 장은 그대로 세요');
  assert.equal(F.dirty(sl({ agencyAuto: 'AB', deal: deal() }), 'deal'), false, '비운 대리점');
});

// 전체 점검 SLIP-12: 꼭 채울 칸을 이름 옆에 표시해요([접수]가 한 번에 하나씩만 알려 줘서 여러 번 누르지 않게).
test('must_fill: 꼭 채워야 하는 칸(보이는 칸에만 물어요) — 비우면 check가 그 칸에서 걸려요', () => {
  for (const fid of ['cust.name', 'cust.phone', 'cust.rrn', 'deal.agency']) assert.equal(F.mustFill(fid, {}), true, fid);
  assert.equal(F.mustFill('cust.kind', {}), false, '구분은 늘 골라져 있어요');
  for (const fid of ['cust.agent', 'cust.agent_rel', 'cust.agent_phone', 'cust.agent_rrn']) {
    assert.equal(F.mustFill(fid, {}), true, `${fid}: 미성년자 · 법인일 때만 보이고 그때는 모두 채워요`);
  }
  assert.equal(F.mustFill('deal.prev_car', {}), true, '전 통신사는 이동일 때만 보이고 그때는 꼭 골라요');
  assert.equal(F.mustFill('deal.serial', { serial_later: false, usim_only: false }), true);
  assert.equal(F.mustFill('deal.serial', { serial_later: true }), false, '개통실이 채우면 비워 둬요');
  assert.equal(F.mustFill('deal.serial', { usim_only: true }), false, '유심만이면 비워 둬요');
  assert.equal(F.mustFill('deal.serial', null), true);
  for (const fid of ['cust.addr', 'deal.serial_later', 'deal.usim_only', 'deal.usim', 'deal.route', 'deal.note', 'deal.memo',
    'deal.cash_in', 'deal.transfer', 'deal.extra_in', 'deal.bank', 'deal.account', 'deal.holder', 'none', null]) {
    assert.equal(F.mustFill(fid, {}), false, String(fid));
  }
  // 표시와 검사가 어긋나지 않게: 표시한 칸을 비우면 check가 바로 그 칸을 짚어요(바탕은 개인 · 모바일 이동).
  for (const fid of ['cust.name', 'cust.phone', 'cust.rrn', 'deal.agency', 'deal.prev_car', 'deal.serial']) {
    assert.equal(F.check(apply({ [fid]: '' })).field, fid, `${fid}를 비우면`);
  }
  for (const k of ['agent', 'agent_rel', 'agent_phone', 'agent_rrn']) {
    const filled = { 'cust.kind': '미성년자', 'cust.agent': '홍부모', 'cust.agent_rel': '부', 'cust.agent_phone': '010-0000-0001', 'cust.agent_rrn': '700101-1000000' };
    assert.equal(F.check(apply(filled)), null);
    assert.equal(F.check(apply({ ...filled, [`cust.${k}`]: '' })).field, `cust.${k}`);
  }
  // 표시하지 않은 칸은 비워도 돼요.
  assert.equal(F.check(apply({ 'cust.addr': '', 'deal.usim': '', 'deal.route': '', 'deal.note': '', 'deal.memo': '' })), null);
});

test('agency_empty_note: 대리점 목록이 비었을 때 칸 아래 글(목록을 못 받았으면 관리자가 아니라 연결을 말해요)', () => {
  assert.equal(F.agencyEmptyNote(false, true), '목록을 받지 못했어요. 연결을 확인하고 [접수]를 다시 눌러 주세요');
  assert.equal(F.agencyEmptyNote(false, false), '목록을 받지 못했어요. 연결을 확인하고 [접수]를 다시 눌러 주세요');
  assert.equal(F.agencyEmptyNote(true, true), '이 통신사의 대리점 목록이 없어요. 관리자에게 알려 주세요');
  assert.equal(F.agencyEmptyNote(true, false), '상담에서 통신사를 고르면 나와요');
});

// 전체 점검 UX-11: 접수 뒤 단추 이름을 PC와 앱이 같은 글로 써요(다음 상담마다 단추 하나).
test('next_same_label: [같은 손님으로 …] 단추 이름', () => {
  assert.equal(F.nextSameLabel('이어서 세컨 상담'), '같은 손님으로 세컨 상담');
  assert.equal(F.nextSameLabel('이어서 유선 상담'), '같은 손님으로 유선 상담');
  assert.equal(F.nextSameLabel('모바일 상담'), '같은 손님으로 모바일 상담');
  assert.equal(F.nextSameLabel(null), '같은 손님으로');
});

// 전체 점검 UX-9: [접수]가 인쇄 값을 만들려고 기다리는 것은 꼭 필요한 일이 아니라서, 멈춘 연결에서는 정한 시간만 기다려요.
test('wait_or: 정한 시간 안에 답이 오면 그 답, 아니면 대신 값(늦게 온 답 · 실패는 버려요)', async () => {
  assert.equal(await F.waitOr(Promise.resolve('답'), 50, null), '답');
  assert.equal(await F.waitOr('바로 값', 50, null), '바로 값');
  // 늦은 답 · 실패는 시계가 아니라 여기서 직접 보내요(기계가 바쁜 날에도 차례가 안 뒤바뀌어요).
  let sendLate, failLate;
  const slow = new Promise((r) => { sendLate = r; });
  assert.equal(await F.waitOr(slow, 10, null), null, '기다리다 그만둬요');
  sendLate('늦은 답');
  await assert.rejects(F.waitOr(Promise.reject(new Error('실패')), 50, null), /실패/, '그 안에 온 실패는 그대로');
  const lateFail = new Promise((_, rej) => { failLate = rej; });
  assert.equal(await F.waitOr(lateFail, 5, '대신'), '대신');
  failLate(new Error('늦은 실패'));
  // 늦게 온 실패가 '아무도 받지 않은 실패'로 터지지 않아요.
  await new Promise((r) => setTimeout(r, 20));
});

test('leave_ask:지우기 전에 묻는 글(답을 못 받은 접수가 있으면 [내 접수]부터 보라고 해요)', () => {
  const sl = (over) => ({ stage: 'edit', unsure: false, cust: {}, deal: {}, ...over });
  assert.equal(F.leaveAsk(sl(), 'all'), '적어 둔 손님·접수 정보를 모두 지우고 새 상담을 할까요?');
  assert.equal(F.leaveAsk(sl({ stage: 'sum' }), 'all'), '적어 둔 손님·접수 정보를 모두 지우고 새 상담을 할까요?');
  assert.equal(F.leaveAsk(sl({ stage: 'fail' }), 'all'), '보낸 접수가 들어갔을 수 있어요. [내 접수]에서 확인한 뒤 새 상담을 할까요?');
  assert.equal(F.leaveAsk(sl({ unsure: true }), 'all'), '보낸 접수가 들어갔을 수 있어요. [내 접수]에서 확인한 뒤 새 상담을 할까요?');
  assert.equal(F.leaveAsk(sl(), 'deal'), '적어 둔 접수 정보를 지우고 이어서 상담할까요? 손님 정보는 그대로 둬요.');
  assert.equal(F.leaveAsk(sl({ stage: 'fail' }), 'deal'), '보낸 접수가 들어갔을 수 있어요. [내 접수]에서 확인한 뒤 이어서 상담할까요?');
  // [로그아웃](2차 점검 MSEAMPC-1 · MSEAMPC-2): 답을 못 받은 접수가 있으면 [내 접수]부터, 저장하지 않은 단가표 설정(price)도 말해요.
  assert.equal(F.leaveAsk(sl(), 'logout'), '적던 접수가 지워져요. 로그아웃할까요?');
  assert.equal(F.leaveAsk(sl({ stage: 'sum' }), 'logout'), '적던 접수가 지워져요. 로그아웃할까요?');
  assert.equal(F.leaveAsk(sl({ stage: 'fail' }), 'logout'), '보낸 접수가 들어갔을 수 있어요. [내 접수]에서 확인한 뒤 로그아웃할까요?');
  assert.equal(F.leaveAsk(sl({ stage: 'sum', unsure: true }), 'logout'), '보낸 접수가 들어갔을 수 있어요. [내 접수]에서 확인한 뒤 로그아웃할까요?');
  assert.equal(F.leaveAsk(null, 'logout', true), '저장하지 않은 단가표 설정이 지워져요. 로그아웃할까요?');
  assert.equal(F.leaveAsk(sl(), 'logout', true), '적던 접수와 저장하지 않은 단가표 설정이 지워져요. 로그아웃할까요?');
  assert.equal(F.leaveAsk(sl({ stage: 'fail' }), 'logout', true),
    '저장하지 않은 단가표 설정도 지워져요. 보낸 접수가 들어갔을 수 있어요. [내 접수]에서 확인한 뒤 로그아웃할까요?');
  // price는 [로그아웃]에서만 말해요([새 상담] · [이어서 …]는 단가표 설정을 지우지 않아요).
  assert.equal(F.leaveAsk(sl(), 'all', true), '적어 둔 손님·접수 정보를 모두 지우고 새 상담을 할까요?');
  // 30분 지운 뒤의 알림 줄(UX-3 · SLIP-7): 손님 값은 넣지 않아요.
  assert.equal(F.IDLE_NOTE, '30분 동안 입력이 없어서 적어 둔 손님·접수 정보를 지웠어요. 다시 적어 주세요.');
  // 답을 못 받은 접수(들어갔을 수 있음)를 지웠을 때(전체 점검 2차 MFLOWSALE-1): 다시 적기 전에 [내 접수]부터 보라고 해요
  // (유심만 · 개통실이 채워요 · 유선 접수는 서버가 겹침을 못 봐서, 다시 적어 보내면 두 번 들어가요). 손님 값은 넣지 않아요.
  assert.equal(F.IDLE_UNSURE, '30분 동안 입력이 없어서 적어 둔 손님·접수 정보를 지웠어요. 보낸 접수가 들어갔을 수 있으니 다시 적기 전에 [내 접수]에서 먼저 확인해 주세요.');
  assert.ok(F.IDLE_UNSURE.includes('[내 접수]') && !F.IDLE_UNSURE.includes('다시 적어 주세요'));
});

test('car_short: 대리점 목록 열쇠는 서버 car_short와 같아요(모바일·세컨은 car, 유선은 wcar)', () => {
  assert.equal(F.carShort({ sk: '모바일', car: 'SK', wcar: '' }), 'SK');
  assert.equal(F.carShort({ sk: '세컨', car: ' KT ', wcar: '' }), 'KT');
  assert.equal(F.carShort({ sk: '유선', car: 'SK브로드밴드', wcar: 'SKB' }), 'SK');
  assert.equal(F.carShort({ sk: '유선', car: 'LG헬로', wcar: 'LGUPLUS' }), 'LG');
  assert.equal(F.carShort({ sk: '유선', car: 'KT', wcar: 'KT' }), 'KT');
  assert.equal(F.carShort({ sk: '유선', car: ' 헬로비전 ', wcar: 'ETC' }), '헬로비전', '기타 유선은 통신사 글');
  assert.equal(F.carShort(null), '');
});

test('serial_text: 일련번호 칸 아래 한 줄(재고 · 30일 겹침)', () => {
  assert.equal(F.serialText({ n: 'A', stock: null, dup: null }), '재고에 없는 번호예요 · 그대로 접수할 수 있어요');
  assert.equal(F.serialText({ n: 'A', stock: { state: 'stock', place_name: '다산', here: true }, dup: null }), '이 매장 재고예요');
  assert.equal(F.serialText({ n: 'A', stock: { state: 'pending', place_name: '창동', here: false }, dup: null }), '다른 매장(창동) 재고예요');
  assert.equal(
    F.serialText({ n: 'A', stock: null, dup: { no: '261210-0003', at: 1, store: '창동' } }),
    '재고에 없는 번호예요 · 그대로 접수할 수 있어요 · 이미 접수된 번호예요(261210-0003)',
  );
  assert.equal(F.serialText(null), '');
});

test('serial_text_more: 이동 중·고객분출·나간 폰·개통실이 고른 매장(전체 점검)', () => {
  const st = (state, place_name, here = false) => ({ n: 'A', stock: { state, place_name, here }, out: null, dup: null });
  assert.equal(F.serialText(st('transit', '창동')), '이동 중인 폰이에요(창동에서)');
  assert.equal(F.serialText(st('customer_out', '창동')), '창동 고객분출 폰이에요');
  assert.equal(F.serialText(st('stock', '창동'), '창동'), '이 매장 재고예요');
  assert.equal(F.serialText(st('stock', '창동'), '다산'), '다른 매장(창동) 재고예요');
  assert.equal(F.serialText({ n: 'A', stock: null, out: { kind: 'sale', at: 1 }, dup: null }), '이미 나간 번호예요(판매) · 그대로 접수할 수 있어요');
  assert.equal(F.serialText({ n: 'A', stock: null, out: { kind: 'lost', at: 1 }, dup: null }), '이미 나간 번호예요(분실) · 그대로 접수할 수 있어요');
});

// 셋째 점검 FLOWALL-4: 옆 상자의 번호를 넣어도 '이 매장 재고예요'(맞다는 말로 읽혀요)만 나왔어요. 그 번호가 어느 폰인지 부르는 이름(없으면
// 모델명)과 색을 붙여요. 이름을 모르는 폰과 옛 서버의 답(model 칸 없음)은 전과 똑같아요.
test('serial_text_model: 그 번호가 어느 폰인지 이름과 색을 붙여요(FLOWALL-4)', () => {
  const A17 = { model_name: 'SM-A175N_128G', pet_name: '갤럭시 A17', colour: '그레이', capacity: '128GB' };
  const st = (model, state = 'stock', here = true) => ({ n: 'A', stock: { state, place_name: '창동', here, model }, out: null, dup: null });
  assert.equal(F.serialText(st(A17)), '이 매장 재고예요 · 갤럭시 A17 그레이');
  assert.equal(F.serialText(st({ ...A17, pet_name: null })), '이 매장 재고예요 · SM-A175N_128G 그레이');
  assert.equal(F.serialText(st({ ...A17, colour: '' })), '이 매장 재고예요 · 갤럭시 A17');
  assert.equal(F.serialText(st(A17, 'stock', false)), '다른 매장(창동) 재고예요 · 갤럭시 A17 그레이');
  assert.equal(F.serialText(st(A17, 'transit', false)), '이동 중인 폰이에요(창동에서) · 갤럭시 A17 그레이');
  assert.equal(F.serialText(st(A17, 'customer_out')), '창동 고객분출 폰이에요 · 갤럭시 A17 그레이');
  assert.equal(
    F.serialText({ ...st(A17), dup: { no: '261210-0003', at: 1, store: '창동' } }),
    '이 매장 재고예요 · 갤럭시 A17 그레이 · 이미 접수된 번호예요(261210-0003)',
  );
  for (const none of [null, undefined, {}, { model_name: '', pet_name: null, colour: '' }]) {
    assert.equal(F.serialText(st(none)), '이 매장 재고예요', JSON.stringify(none));
  }
});

// 전체 점검 2차 FLOWS-4: 번호 꼴로 브랜드를 모르는 번호(워치 · 태블릿 · 갤럭시 긴 S/N · IMEI)는 서버가 재고에서 찾지 않아요
// (shape: 'unknown'). '재고에 없는 번호예요'(오타 · 입고부터)라고 하지 않고 꼴이 달라 맞춰 보지 못했다고 알려요.
test('serial_text_unknown_shape: 꼴을 모르는 번호는 재고와 맞춰 보지 못했다고 알려요(FLOWS-4)', () => {
  const SHAPE = '갤럭시 7자리 · 아이폰 10자리가 아니라 재고와 맞춰 보지 못했어요(워치·태블릿이면 그대로 접수해요)';
  assert.equal(F.serialText({ n: 'A', stock: null, out: null, dup: null, shape: 'unknown' }), SHAPE);
  assert.equal(
    F.serialText({ n: 'A', stock: null, out: null, dup: { no: '261210-0003', at: 1, store: '창동' }, shape: 'unknown' }),
    `${SHAPE} · 이미 접수된 번호예요(261210-0003)`,
  );
  // 꼴을 아는 번호(shape 없음 · null)는 그대로예요.
  assert.equal(F.serialText({ n: 'A', stock: null, out: null, dup: null }), '재고에 없는 번호예요 · 그대로 접수할 수 있어요');
  assert.equal(F.serialText({ n: 'A', stock: null, out: null, dup: null, shape: null }), '재고에 없는 번호예요 · 그대로 접수할 수 있어요');
});

test('ledger_text: 접수 결과의 장부 상태 글', () => {
  assert.equal(F.ledgerText({ state: 'sent', row: 61 }), '장부에 들어갔어요(61줄)');
  assert.equal(F.ledgerText({ state: 'sent', row: null }), '장부에 들어갔어요');
  assert.equal(F.ledgerText({ state: 'wait', row: null }), '장부에 넣는 중이에요');
  assert.equal(F.ledgerText({ state: 'stuck', row: null }), '장부에 못 넣었어요. 개통실에 알려 주세요');
  assert.equal(F.ledgerText(null), '');
});

test('filed_text: 접수가 끝난 칸에 어느 매장 · 누구 이름으로 들어갔는지 한 줄(서버 답 그대로)', () => {
  assert.equal(F.filedText({ store: '가상매장', seller: '가상판매자' }), '매장 가상매장 · 판매자 가상판매자');
  // 매장을 못 찾은 접수(store 없음)는 판매자만, 둘 다 없거나 글이 아니면 줄이 없어요.
  assert.equal(F.filedText({ store: null, seller: '가상판매자' }), '판매자 가상판매자');
  assert.equal(F.filedText({ store: ' 가상매장 ', seller: '' }), '매장 가상매장');
  assert.equal(F.filedText({ store: 3, seller: ['x'] }), '');
  assert.equal(F.filedText({}), '');
  assert.equal(F.filedText(null), '');
});

test('pure_module: 화면·저장소·지금 시각·주소를 쓰지 않아요', () => {
  const src = fs.readFileSync(new URL('../slip-fields.js', import.meta.url), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  for (const bad of [/\bdocument\b/, /\bwindow\b/, /\blocalStorage\b/, /\bsessionStorage\b/, /new Date\(\)/, /Date\.now\(\)/, /https?:/]) {
    assert.ok(!bad.test(code), `${bad}`);
  }
});

test('type_filter: 이름 칸은 숫자를, 계좌는 숫자·하이픈·빈칸 말고를 칠 때 바로 빼요(사장님 기본 검사)', () => {
  assert.equal(F.typeFilter('cust.name', '홍시험12'), '홍시험');
  assert.equal(F.typeFilter('cust.name', '홍１길'), '홍길', '전각 숫자도');
  assert.equal(F.typeFilter('deal.holder', '(주)가상3상사'), '(주)가상상사');
  assert.equal(F.typeFilter('deal.bank', 'KB국민1'), 'KB국민');
  assert.equal(F.typeFilter('cust.agent', '부모9'), '부모');
  assert.equal(F.typeFilter('cust.agent_rel', '부1'), '부');
  assert.equal(F.typeFilter('deal.account', '123-가나 45x'), '123- 45');
  assert.equal(F.typeFilter('deal.note', '메모 123'), '메모 123', '다른 칸은 그대로');
  assert.equal(F.typeFilter('cust.addr', '가상로 12'), '가상로 12', '주소는 숫자 써요');
  assert.equal(F.typeFilter('cust.name', null), '');
  assert.equal(F.typeKind('cust.name'), 'name');
  assert.equal(F.typeKind('deal.account'), 'account');
  assert.equal(F.typeKind('deal.memo'), '');
  assert.ok(F.TYPE_NOTE.name && F.TYPE_NOTE.account);
});

// 전체 점검 SLIP-10: 법인은 등록된 이름에 숫자가 들어갈 수 있어요(고객명 · 예금주만). 개인 · 미성년자와 다른 이름 칸은 그대로 막아요.
test('type_filter_corp: 법인이면 고객명 · 예금주의 숫자를 빼지 않아요(다른 이름 칸은 그대로 빼요)', () => {
  assert.equal(F.typeFilter('cust.name', '24시가상마트', true), '24시가상마트');
  assert.equal(F.typeFilter('deal.holder', '가상365상사', true), '가상365상사');
  assert.equal(F.typeFilter('cust.name', '24시가상마트'), '시가상마트', '법인이 아니면 빼요');
  assert.equal(F.typeFilter('cust.name', '24시가상마트', false), '시가상마트');
  assert.equal(F.typeFilter('cust.agent', '김대표2', true), '김대표', '대표 이름은 사람 이름이라 빼요');
  assert.equal(F.typeFilter('cust.agent_rel', '대표1', true), '대표');
  assert.equal(F.typeFilter('deal.bank', '가상은행1', true), '가상은행');
  assert.equal(F.typeFilter('deal.account', '12가-3', true), '12-3', '계좌는 그대로');
  assert.ok(F.nameOk('24시가상마트', true));
  assert.ok(F.nameOk('(주)가상365', true));
  assert.ok(!F.nameOk('24시가상마트'), '숫자를 받는다고 하지 않으면 그대로 틀려요');
  assert.ok(!F.nameOk('365', true), '글자가 하나는 있어야 해요');
  assert.ok(!F.nameOk('가상!24', true), '다른 기호는 그대로 틀려요');
});

// 전체 점검 SLIP-9: 붙여 넣은 TAB(보이지 않아요)은 서버가 '보낸 내용이 맞지 않아요'로만 거절해요. 보내기 전에 다듬어요.
test('clean_text: TAB은 빈칸 하나로, 다른 조절 글자는 빼요(줄바꿈은 여러 줄 칸에서만 남겨요)', () => {
  assert.equal(F.cleanText('가상로\t12', false), '가상로 12');
  assert.equal(F.cleanText('가상로\t12', true), '가상로 12');
  assert.equal(F.cleanText('첫 줄\n둘째 줄', true), '첫 줄\n둘째 줄', '여러 줄 칸은 줄바꿈을 남겨요');
  assert.equal(F.cleanText('첫 줄\n둘째 줄', false), '첫 줄둘째 줄', '한 줄 칸은 줄바꿈을 빼요');
  assert.equal(F.cleanText('첫 줄\r\n둘째 줄', true), '첫 줄\n둘째 줄');
  assert.equal(F.cleanText('가\u007f나\u0000다\u001f', false), '가나다');
  assert.equal(F.cleanText(' 가상로 12 (가상동) ', false), ' 가상로 12 (가상동) ', '보통 글은 그대로(앞뒤 빈칸도)');
  assert.equal(F.cleanText('', true), '');
  assert.equal(F.cleanText(null, false), '');
  assert.equal(F.cleanText(12, false), '');
  // 다듬은 글에는 서버가 거절하는 글자(줄바꿈 말고 0x20 아래 · 0x7f)가 없어요.
  let all = '';
  for (let i = 0; i < 0x80; i += 1) all += String.fromCharCode(i);
  assert.ok(!/[\u0000-\u0009\u000b-\u001f\u007f]/.test(F.cleanText(all, true)));
  assert.ok(!/[\u0000-\u001f\u007f]/.test(F.cleanText(all, false)));
});

test('clean_group: 보낼 묶음의 글 칸을 모두 다듬어요(여러 줄 칸만 줄바꿈을 남기고, 받은 값은 고치지 않아요)', () => {
  const deal = { agency: 'A\tB', note: '첫 줄\n둘째\t줄', memo: '메모\u0000', serial_later: false, cash_in: '1\t000', n: 3, none: null };
  assert.deepEqual(F.cleanGroup(deal, ['note', 'memo']),
    { agency: 'A B', note: '첫 줄\n둘째 줄', memo: '메모', serial_later: false, cash_in: '1 000', n: 3, none: null });
  assert.equal(deal.agency, 'A\tB', '받은 값은 그대로');
  assert.deepEqual(F.cleanGroup({ addr: '가상로\t12\n3층' }), { addr: '가상로 123층' }, '여러 줄 칸을 주지 않으면 모두 한 줄 칸');
  assert.deepEqual(F.cleanGroup(null), {});
  // 다듬은 손님 묶음은 서버와 같은 검사를 지나요: TAB이 낀 이름 · 주소도 그대로 보낼 수 있어요.
  const body = apply({});
  body.cust = F.cleanGroup({ ...body.cust, name: '홍\t시험', addr: '가상로\t12' });
  assert.equal(F.check(body), null);
  assert.equal(body.cust.name, '홍 시험');
});

// 설치 전 점검 TEXT-1 · TEXT-2 · TEXT-X: 카톡 · 명함 · 사업자등록증에서 붙여 넣은 번호 · 이름은 눈에는 맞는데 점 · +82 · 보이지 않는 글자 ·
// 전각 · ㈜ 때문에 거절됐어요. 서버가 받는 꼴은 그대로 두고, 보내기 전과 칸을 떠날 때 우리가 다듬어요(번호는 지어낸 0 번호예요).
test('clean_field_numbers: 붙여 넣은 번호의 점 · +82 · 보이지 않는 글자 · 여러 줄표 · 전각을 다듬어 보내요', () => {
  const PH = '010-0000-0000';
  for (const [what, v] of [
    ['점', '010.0000.0000'], ['+82', '+82 10-0000-0000'], ['+82와 0', '+82 010-0000-0000'], ['+82-', '+82-10-0000-0000'],
    ['+82 (0)', '+82 (0)10-0000-0000'], ['아이폰 연락처의 방향 표시', '\u202a010-0000-0000\u202c'], ['아이폰 연락처의 +82', '\u202a+82\u00a010-0000-0000\u202c'],
    ['다른 방향 표시', '\u2068010-0000-0000\u2069'], ['끝의 너비 없는 빈칸', '010-0000-0000\u200b'], ['앞의 BOM', '\ufeff010-0000-0000'],
    ['짧은 줄표', '010\u20130000\u20130000'], ['안 끊기는 줄표', '010\u20110000\u20110000'], ['빼기표', '010\u22120000\u22120000'],
    ['전각', '\uff10\uff11\uff10\uff0d\uff10\uff10\uff10\uff10\uff0d\uff10\uff10\uff10\uff10'], ['보통', PH], ['빈칸', '010 0000 0000'],
  ]) {
    assert.equal(F.phoneShape(F.cleanGroup({ phone: v }).phone), PH, `전화번호: ${what}`);
    assert.equal(F.phoneShape(F.cleanGroup({ agent_phone: v }).agent_phone), PH, `대리인 연락처: ${what}`);
  }
  // 칸에 보일 꼴도 깔끔해요(0과 10 사이에 줄표가 남지 않아요).
  assert.equal(F.cleanField('phone', '+82-10-0000-0000'), PH);
  assert.equal(F.cleanField('phone', '+82 2-000-0000'), '02-000-0000', '서울 번호');
  // 주민번호 · 일련번호 · 계좌도 같아요.
  const rrn = '900101-1000000';
  for (const v of [rrn.replace('-', '\u2013'), `\ufeff${rrn}`, `\u202a${rrn}\u202c`, rrn.replace('9', '\uff19')]) {
    assert.ok(F.rrnOk(F.cleanGroup({ rrn: v }).rrn, false), `주민번호 ${JSON.stringify(v)}`);
    assert.ok(F.rrnOk(F.cleanGroup({ agent_rrn: v }).agent_rrn, false), `대리인 주민번호 ${JSON.stringify(v)}`);
  }
  for (const v of ['R58N12\u200b', '\ufeffR58N12', 'R58\u2011N12', 'r58n12', '\uff3258N12']) assert.equal(F.normSerial(F.cleanGroup({ serial: v }).serial), 'R58N12', JSON.stringify(v));
  assert.equal(F.cleanGroup({ account: '\ufeff12\u201334' }).account, '12-34');
  // 틀린 번호가 맞는 번호로 바뀌지는 않아요.
  for (const bad of ['1.234.567', '+1 10-0000-0000', '010-0000-000a', '82 10-0000-0000', '010-0000-0000 집']) assert.equal(F.phoneShape(F.cleanGroup({ phone: bad }).phone), null, bad);
});

test('clean_field_names: 이름 칸의 ㈜ · ㈔ · 가운뎃점 · 전각 괄호 · 풀어 쓴 한글 · 보이지 않는 글자를 다듬어 보내요', () => {
  assert.equal(F.cleanGroup({ name: '㈜가상상사' }).name, '(주)가상상사');
  assert.equal(F.cleanGroup({ name: '가상상사㈱' }).name, '가상상사(주)', '한자 ㈱도 같은 주식회사예요');
  assert.equal(F.cleanGroup({ holder: '㈔가상협회' }).holder, '(사)가상협회');
  for (const dot of ['\u318d', '\u30fb', '\u2027', '\u2022']) assert.equal(F.cleanGroup({ holder: `가상${dot}나라` }).holder, '가상·나라', JSON.stringify(dot));
  assert.equal(F.cleanGroup({ name: '\uff08주\uff09가상상사' }).name, '(주)가상상사');
  assert.equal(F.cleanGroup({ name: '홍시험'.normalize('NFD') }).name, '홍시험', '맥에서 온 풀어 쓴 한글');
  for (const key of ['name', 'agent', 'agent_rel', 'bank', 'holder']) {
    assert.equal(F.cleanGroup({ [key]: '\ufeff홍시험\u200b' })[key], '홍시험', key);
    assert.ok(F.nameOk(F.cleanGroup({ [key]: '㈜가상ㆍ나라' })[key]), key);
  }
  // 법인 몸은 검사까지 지나고, 자음만 남은 오타는 그대로 막아요(글자를 억지로 합치지 않아요).
  const body = apply({});
  body.cust = F.cleanGroup({ ...body.cust, kind: '법인', name: '㈜가상상사', agent: '\ufeff홍대표', agent_rel: '대표', agent_phone: '010.0000.0000', agent_rrn: '900101\u20131000000' });
  assert.equal(F.check(body), null);
  for (const bad of ['홍시ㅎ', 'ㅎㅏ', '홍!']) assert.ok(!F.nameOk(F.cleanGroup({ name: bad }).name), bad);
  // ㈜는 두 글자가 늘어요. 칸 상한(40)을 넘게 되면 그대로 둬서 화면이 바로 막아요(서버가 [접수 확정] 뒤에 거절하지 않게).
  const long = `㈜${'가'.repeat(39)}`;
  assert.equal(F.cleanGroup({ name: long }).name, long);
  assert.equal(F.cleanGroup({ name: `㈜${'가'.repeat(37)}` }).name, `(주)${'가'.repeat(37)}`);
});

test('clean_field_others: 메모 · 특이사항 · 주소 · 유심은 그대로, 두 번 다듬어도 같고, 글이 아닌 값은 그대로예요', () => {
  const joined = '가족 \ud83d\udc68\u200d\ud83d\udc69\u200d\ud83d\udc67 ㈜ 1\u20132 \uff11 +82 a.b';
  const deal = { note: joined, memo: joined, usim: joined, agency: joined, serial_later: true, cash_in: 5 };
  assert.deepEqual(F.cleanGroup(deal, ['note', 'memo']), deal);
  assert.equal(F.cleanGroup({ addr: joined }).addr, joined);
  for (const [k, v] of [['phone', '\u202a+82 (0)10.0000.0000\u202c'], ['rrn', '\ufeff900101\u20131000000'], ['serial', '\uff3258N12\u200b'], ['name', '㈜가상ㆍ나라'], ['holder', '㈔가상']]) {
    const once = F.cleanField(k, v);
    assert.equal(F.cleanField(k, once), once, k);
  }
  assert.equal(F.cleanField('serial_later', true), true);
  assert.equal(F.cleanField('phone', null), null);
  // 화면 둘은 칸을 떠날 때도 같은 도우미로 고쳐 보여요(일련번호는 다듬은 번호로 재고를 물어요).
  const read = f => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
  for (const [f, el] of [['../view-slip.js', 'input'], ['../../../app/ui/inv/slip.js', 'ev.target']]) {
    const src = read(f);
    assert.ok(src.includes(`F.cleanField(key, ${el}.value)`) && src.includes(`serialCheck(F.cleanField(key, ${el}.value))`), f);
  }
});

test('name_ok_account_ok: 서버 name_ok·account_ok와 같은 규칙', () => {
  for (const ok of ['홍시험', 'Hong', '(주)가상상사', 'A&B Co., Ltd.', "O'Neil", '부·모', ' 김 철수 ']) assert.ok(F.nameOk(ok), ok);
  for (const bad of ['', '   ', '홍1', 'ㄱ', '홍시ㅎ', '()', '홍!', '홍_', '홍@']) assert.ok(!F.nameOk(bad), bad);
  for (const ok of ['123-45', '12 34', ' 1 ']) assert.ok(F.accountOk(ok), ok);
  for (const bad of ['', '---', '12a', '12.3', '일이삼']) assert.ok(!F.accountOk(bad), bad);
});

// 사장님 기본 검사 ⑥: 택배주소는 다음 주소 검색 창(/pc/addr.html)에서 고른 값을 한 줄로 받아요. 지어낸 주소만 써요.
test('addr_text: 우편번호 + 도로명(동·아파트 이름) 한 줄, 지번을 고르면 지번', () => {
  const R = { zone: '01234', type: 'R', road: '가상시 가상구 가상로 12', jibun: '가상시 가상구 가상동 34', bname: '가상동', building: '가상아파트', apt: 'Y' };
  assert.equal(F.addrText(R), '[01234] 가상시 가상구 가상로 12 (가상동, 가상아파트)');
  assert.equal(F.addrText({ ...R, apt: 'N' }), '[01234] 가상시 가상구 가상로 12 (가상동)', '아파트가 아니면 건물 이름은 빼요(다음 예시와 같음)');
  assert.equal(F.addrText({ ...R, bname: '가상리', apt: 'N' }), '[01234] 가상시 가상구 가상로 12', '동·로·가로 끝나지 않는 이름은 빼요');
  assert.equal(F.addrText({ ...R, type: 'J' }), '[01234] 가상시 가상구 가상동 34', '지번을 고르면 지번, 덧붙임 없음');
  assert.equal(F.addrText({ ...R, zone: '12' }), '가상시 가상구 가상로 12 (가상동, 가상아파트)', '우편번호 꼴이 아니면 빼요');
  assert.equal(F.addrText({ ...R, road: '' }), '[01234] 가상시 가상구 가상동 34', '도로명이 없으면 지번');
  assert.equal(F.addrText({ ...R, road: '', jibun: '' }), '', '주소가 없으면 빈 글');
  assert.equal(F.addrText({ ...R, road: '가상로\n12\t\u0007끝', bname: '', building: '' }), '[01234] 가상로 12 끝', '줄바꿈·조절 글자는 빈칸 하나로');
  assert.equal(F.addrText(null), '');
  assert.equal(F.addrText('가상로'), '');
  const long = F.addrText({ ...R, road: '가'.repeat(400), building: '나'.repeat(400) });
  assert.ok([...long].length <= 190, `칸 상한(200) 안에 상세주소 자리를 남겨요: ${[...long].length}`);
});

test('addr_pick: 내가 연 창의 표(16자 이상 16진수)가 맞을 때만 받아요', () => {
  const n = 'a1b2c3d4e5f6a7b8';
  const d = { n, zone: '01234', type: 'R', road: '가상시 가상로 1', bname: '', building: '', apt: 'N' };
  assert.equal(F.addrPick(d, n), '[01234] 가상시 가상로 1');
  assert.equal(F.addrPick({ ...d, n: 'x' + n.slice(1) }, n), '', '표가 다르면(다른 창·다른 탭) 무시');
  assert.equal(F.addrPick(d, ''), '', '연 창이 없으면 무시');
  assert.equal(F.addrPick({ ...d, n: 'short' }, 'short'), '', '짧은 표는 받지 않아요');
  assert.equal(F.addrPick(null, n), '');
  assert.equal(F.addrPick([d], n), '');
  assert.equal(F.addrPick({ ...d, n: 12 }, n), '');
  assert.ok(/^[0-9a-f]{32}$/.test(F.addrNonce()), '새 표는 32자 16진수');
  assert.notEqual(F.addrNonce(), F.addrNonce());
});

// 전체 점검 SLIP-2: 창을 닫지 않고 [주소 찾기]를 또 누르면 같은 창이 주소 끝의 표만 바뀐 채 남아요(다시 읽지 않아요).
// 그래서 주소 창(addr.js)은 고르는 그때의 표로 보내야 접수 화면이 받아요. 화면·방송은 가짜로 바꿔 봐요.
test('addr_window_ticket: 주소 창은 고르는 그때의 표로 보내요(표만 바뀐 창에서도 칸에 들어가게)', async () => {
  const sent = [];
  const node = () => ({ hidden: false, textContent: '', addEventListener() {} });
  const els = { addrWrap: node(), addrFail: node(), addrDone: node(), addrClose: node() };
  let pick = null;
  const fake = {
    document: { getElementById: (id) => els[id] },
    location: { hash: `#${'a'.repeat(32)}` },
    window: { close() {}, daum: { Postcode: function Postcode(o) { pick = o.oncomplete; this.embed = () => {}; } } },
    BroadcastChannel: class { postMessage(m) { sent.push(m); } },
    setTimeout: () => 0,
  };
  const saved = Object.keys(fake).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  for (const k of Object.keys(fake)) Object.defineProperty(globalThis, k, { value: fake[k], configurable: true, writable: true });
  try {
    await import('../addr.js');
    assert.equal(typeof pick, 'function', '검색 칸을 펼쳤어요');
    const d = { zonecode: '01234', userSelectedType: 'R', roadAddress: '가상시 가상로 1' };
    pick(d);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].n, 'a'.repeat(32));
    assert.equal(F.addrPick(sent[0], 'a'.repeat(32)), '[01234] 가상시 가상로 1');
    // [주소 찾기]를 또 눌러 표만 바뀌었어요.
    fake.location.hash = `#${'b'.repeat(32)}`;
    els.addrWrap.hidden = false;
    els.addrDone.hidden = true;
    pick(d);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].n, 'b'.repeat(32), '새 표로 보내야 접수 화면이 받아요');
    assert.equal(F.addrPick(sent[1], 'b'.repeat(32)), '[01234] 가상시 가상로 1');
    // 표가 없어졌으면 보내지 않고 알려요.
    fake.location.hash = '#bad';
    pick(d);
    assert.equal(sent.length, 2, '표가 없으면 보내지 않아요');
    assert.equal(els.addrFail.hidden, false);
    assert.ok(els.addrFail.textContent.includes('[주소 찾기]로 열어 주세요'));
  } finally {
    for (const [k, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  }
});

// 전체 점검 2차(SLIP-9~12 · UX-8 · UX-9 · UX-11 · UX-12): 화면이 위 도우미를 실제로 쓰는지 소스로 고정해요(움직임은 pc.e2e.cjs가 봐요).
test('screen_wiring: 접수 화면이 다듬기 · 필수 표시 · 저절로 고르기 · 기다리기 · 지우기 전 묻기를 써요', () => {
  const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const slip = read('view-slip.js');
  for (const need of [
    'F.cleanGroup(SL.cust)', "F.cleanGroup(SL.deal, ['note', 'memo'])",
    "F.typeFilter(f.id, v, SL.cust.kind === '법인')",
    "'새 손님 접수'",
    'F.mustFill(f.id, SL.deal)', "'aria-required'", '위에서 매장과 판매자를 먼저 골라 주세요', 'F.agencyEmptyNote(!!SL.lists, !!sale)',
    'F.autoAgency(choices, obj[key], SL.agencyOff)', 'agencyAuto', "SL.agencyOff = sel.value ? '' : F.autoAgency(choices, '')",
    'F.waitOr(',
    'F.nextSameLabel(label)',
    'export function slipDirty()',
  ]) assert.ok(slip.includes(need), `view-slip.js: ${need}`);
  assert.ok(!slip.includes("'같은 손님으로 다음 상품'"), '다음 상담마다 단추 하나(고르는 창 없이)');
  const css = read('style.css');
  assert.match(css, /table\.slip-first td \{[^}]*white-space: pre-wrap;[^}]*word-break: break-all;[^}]*\}/, '상세의 여러 줄 특이사항');
  assert.match(css, /\.view-body:empty::before \{[^}]*content: '불러오는 중이에요…';[^}]*\}/, '빈 화면 대신 불러오는 중');
  const consult = read('view-consult.js');
  assert.ok(consult.includes("'견적 복사'") && !consult.includes('견적 문구 복사'), 'PC도 [견적 복사]');
  assert.ok(!consult.includes('atText('), '최근 견적의 때도 다른 PC 목록과 같은 꼴(fmtKst)');
  const app = read('app.js');
  assert.ok(app.includes("'beforeunload'") && app.includes('slipDirty()'), '새로 고침 · 창 닫기 전에 브라우저가 물어요');
  // [로그아웃]도 한 번 물어요: 적던 접수 · 저장하지 않은 단가표 설정을 말하고, 보내는 중이면 묻지 않고 알려요(2차 점검 MSEAMPC-1 · MSEAMPC-2).
  assert.ok(app.includes('slipLogoutOk(priceDirty())') && app.includes('toast(LOGOUT_BUSY)'), '[로그아웃]도 한 번 물어요');
  assert.ok(slip.includes("askYes(listWord(F.leaveAsk(slip ? SL : null, 'logout', price)))"), 'view-slip.js: [로그아웃] 물음 글은 slip-fields.js에서');
  // 5차 점검 G2-2 · B7-seam-office-words: 개통실·관리자 메뉴에는 [내 접수]가 없고 [접수]만 있어요. 대신 접수할 때 보는 글 네 곳
  // (답을 못 받은 줄 · 30분 지우기 줄 · [새 상담]·[이어서] 물음 · [로그아웃] 물음)은 역할에 맞는 이름으로 바꿔 보여요(logic.js
  // slipListWord). 앱과 같이 쓰는 slip-fields.js 글은 그대로예요.
  assert.ok(slip.includes("import { slipListWord, shouldLogout } from './logic.js';"), 'view-slip.js: slipListWord를 불러요');
  assert.ok(slip.includes("const listWord = text => slipListWord(cur ? cur.ctx.session.role : '', text);"), 'view-slip.js: 지금 역할로 바꿔요');
  assert.ok(slip.includes('askYes(listWord(F.leaveAsk(SL, what)))'), '[새 상담] · [이어서] 물음도 역할에 맞게');
  assert.equal(slip.split('F.leaveAsk(').length, slip.split('listWord(F.leaveAsk(').length, '물음 글은 모두 역할에 맞게 바꿔요');
  assert.ok(slip.includes('listWord(SL.idleUnsure ? F.IDLE_UNSURE : F.IDLE_NOTE)'), '30분 지우기 줄도 역할에 맞게');
  assert.ok(slip.includes("h('p', { class: 'notice bad slip-unsure' }, listWord(UNSURE))"), '답을 못 받은 줄도 역할에 맞게');
  assert.deepEqual(slip.match(/(?<![\w.])UNSURE\b/g), ['UNSURE', 'UNSURE'], 'UNSURE는 정의와 listWord(UNSURE) 두 곳뿐이에요');
  assert.equal(slip.split('F.IDLE_UNSURE').length - 1, 1, 'IDLE_UNSURE는 listWord를 거치는 한 곳에서만 보여요');
  // [로그아웃]도 화면이 맡긴 '저장 안 한 줄'(ctx.setLeave → frame.leave)을 세어 메뉴로 떠날 때처럼 물어요(3차 점검 A7-logout-3).
  const onLogout = app.slice(app.indexOf('const onLogout = async () => {'), app.indexOf("const out = h('button'"));
  assert.match(onLogout, /const f0 = frame;\s*const rows = f0 && f0\.leave \? f0\.leave\(\) : 0;\s*if \(rows > 0 && !\(await askYes\(leaveAsk\(false, rows\)\)\)\) return;\s*if \(frame !== f0\) return;/,
    '[로그아웃]이 저장 안 한 줄을 세어 물어요');
  assert.ok(onLogout.indexOf('slipBusy()') < onLogout.indexOf('f0.leave') && onLogout.indexOf('f0.leave') < onLogout.indexOf('slipLogoutOk('),
    '보내는 중 검사 → 저장 안 한 줄 물음 → 접수 칸 물음 차례예요');
});

// 2차 점검(MSEAMPC-3 · MFLOWADMIN-5 · FLOWS-5): 화면 틀이 앞 사람 화면을 지울 때 떠 있는 물음 · 담은 견적까지 치우고, 자동 로그아웃
// 세 길(손댈 때 · 30초마다 · 열 때)이 로그인 화면에 까닭을 남기는지 소스로 고정해요(움직임은 pc.e2e.cjs가 봐요).
test('screen_wiring_wipe: 지울 때 떠 있는 물음을 닫고 담은 견적을 비워요 · 자동 로그아웃은 까닭을 남겨요', () => {
  const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const app = read('app.js');
  const wipe = app.slice(app.indexOf('function wipeScreen()'), app.indexOf('function showLogin('));
  assert.ok(wipe.includes("document.querySelectorAll('dialog.ask')") && wipe.includes("new Event('cancel', { cancelable: true })"),
    'wipeScreen이 떠 있는 물음을 [아니요]로 닫아요');
  // 3차 점검 A7-logout-7: 물음 말고도 body에 붙는 창(서식지 인쇄 · 견적서·안내장 · 사진 · 이름 붙이기)이 로그인 화면이나 다음 사람
  // 화면 위에 남지 않게, 떠 있는 창을 모두 닫아요. 인쇄 중이라 [닫기]를 받지 않는 창도 닫고 치워요.
  assert.match(wipe, /for \(const d of document\.querySelectorAll\('dialog\[open\]'\)\) \{\s*d\.dispatchEvent\(new Event\('cancel', \{ cancelable: true \}\)\);\s*if \(d\.isConnected && d\.open\) \{\s*d\.close\(\);\s*d\.remove\(\);\s*\}\s*\}/,
    'wipeScreen이 떠 있는 창을 모두 닫아요');
  assert.ok(wipe.indexOf("querySelectorAll('dialog.ask')") < wipe.indexOf("querySelectorAll('dialog[open]')"), '물음을 먼저 [아니요]로 닫은 뒤 남은 창을 닫아요');
  assert.ok(wipe.includes('cartClear()'), 'wipeScreen이 담은 견적을 비워요');
  assert.ok(read('view-consult.js').includes('export function cartClear()'), 'view-consult.js: cartClear');
  // 지금 상담(고른 단말 · 손으로 넣은 금액)도 비워요: 다음 사람이 [상담]을 열면 새 상담이에요(FLOWS-5 다시 검토).
  assert.ok(wipe.includes('consultClear()'), 'wipeScreen이 지금 상담 값을 비워요');
  assert.match(read('view-consult.js'), /export function consultClear\(\) \{\s*S = calc\.newState\(\);\s*SD = null;\s*colorWait = '';\s*if \(PB\) PB\.reset\(\);\s*\}/,
    'view-consult.js: consultClear가 상담 값 · 색상 기다림 · 단가표 칸을 새 상담처럼 비워요');
  assert.equal(app.split('logout(IDLE_OUT)').length - 1, 3, '자동 로그아웃 세 길이 모두 까닭을 남겨요');
  // 3차 점검 A7-logout-4 · A9-seams-3: 지우기(wipeScreen) 전에 답을 못 받은 접수가 있었는지 읽어, 로그인 화면 글에
  // [내 접수]부터 보라는 말을 붙여요(자동 로그아웃 세 길 · 로그인 끝남 gp-logout).
  const out = app.slice(app.indexOf('async function logout('), app.indexOf('function drawFrame('));
  assert.ok(out.includes('slipUnsure()') && out.indexOf('slipUnsure()') < out.indexOf('wipeScreen()'), 'logout이 지우기 전에 slipUnsure()를 읽어요');
  // 로그아웃을 서버에 알리지 못한 길(인터넷이 끊김, LOGOUT_FAILED)에도 붙여요: 답을 못 받은 접수는 대개 인터넷이 끊겨서 생겨요
  // (3차 점검 새 눈 다시 검토). 다른 탭 로그아웃으로 이 탭을 지운 뒤 다시 하는 로그아웃은 지우기 전에 읽은 값(wasUnsure)을 받아요.
  assert.match(out, /^async function logout\(note = '', wasUnsure = false\) \{\s*const unsure = wasUnsure \|\| slipUnsure\(\);/,
    'logout이 앞에서 읽어 둔 값도 받아요');
  assert.ok(out.includes('showLogin(outNoteWithUnsure(done ? note : LOGOUT_FAILED, unsure))'), 'logout이 로그인 화면 글에 [내 접수] 말을 붙여요(알리지 못했을 때도)');
  const ended = app.slice(app.indexOf("window.addEventListener('gp-logout'"), app.indexOf("window.addEventListener('storage'"));
  // 접수를 보내는 중에 다른 요청이 먼저 401을 받아도(서버는 저장한 뒤 장부를 몇 초 기다렸다 답해요) 같은 말을 붙여요. 다른 탭
  // 로그아웃 길처럼 slipBusy()도 읽어요. 글은 showLogin(→ wipeScreen)에 넘기기 전에 만들어서 지우기 전에 읽어요(5차 점검 G2-1).
  assert.ok(ended.includes('showLogin(outNoteWithUnsure(loggedOutNote(frame.endsAt, Date.now()), slipUnsure() || slipBusy()))'),
    '로그인 끝남(gp-logout)도 지우기 전에 slipUnsure() · slipBusy()를 읽어 [내 접수] 말을 붙여요');
  assert.ok(!ended.includes('wipeScreen()'), 'gp-logout은 showLogin 안에서만 지워요(읽은 뒤)');
  // 다만 접수 자신이 받은 401은 서버가 세션 문지기에서 거절해 저장되지 않았어요: 그 401로는 api가 바로 gp-logout을 보내지 않고
  // (keepScreen), send()의 catch가 '보내는 중'(SL.busy)을 내린 뒤 보내요. 그래야 첫 [접수 확정]의 401에는 [내 접수] 말이 붙지 않고,
  // [다시 보내기]의 401(stage 'fail')에는 slipUnsure()로 그대로 붙어요(6차 점검 G2-1-self401).
  const slipSrc = read('view-slip.js');
  const send = slipSrc.slice(slipSrc.indexOf('async function send(dupOk)'), slipSrc.indexOf('function doneBox('));
  assert.ok(send.includes("await api('POST', '/slips', body, { timeoutMs: SEND_MS, keepScreen: true })"), '접수 자신의 401은 api가 바로 로그인 화면으로 돌리지 않아요');
  assert.equal(slipSrc.split("'/slips',").length - 1, 1, '접수를 보내는 곳은 send() 한 곳뿐이에요');
  assert.match(send, /\} catch \(e\) \{\s*if \(gen !== SL\.gen\) return;\s*SL\.busy = false;\s*lockFields\(false\);\s*if \(shouldLogout\(e\.status, e\.code\)\) \{[^}]*window\.dispatchEvent\(new Event\('gp-logout'\)\);\s*return;\s*\}/,
    '접수 자신의 401은 보내는 중을 내린 뒤 로그인 화면으로 가요');
  assert.match(app, /function showLogin\(note = ''\) \{\s*wipeScreen\(\);/, 'showLogin이 받은 글로 그리기 전에 화면을 지워요');
  // 다른 탭에서 로그아웃해 이 탭을 지울 때도(storage → wipeScreen → start) 지우기 전에 읽어, 로그인 화면(401)이나 다시 하는
  // 로그아웃(LOGOUT_KEY)에 넘겨요. 세션이 있으면(다른 사람이 로그인함) 넘기지 않아요.
  const other = app.slice(app.indexOf("window.addEventListener('storage'"));
  // 이 탭이 접수를 보내는 중이었어도(답을 기다리는 사이 서버에 들어갔을 수 있어요) 같은 말을 붙여요(4차 점검 B3-logout-2).
  assert.ok(other.includes('const unsure = slipUnsure() || slipBusy();') && other.indexOf('slipUnsure()') < other.indexOf('wipeScreen()')
    && other.indexOf('slipBusy()') < other.indexOf('wipeScreen()'),
    '다른 탭 로그아웃도 지우기 전에 slipUnsure() · slipBusy()를 읽어요');
  assert.ok(other.includes('start(unsure);'), '다른 탭 로그아웃이 읽은 값을 start에 넘겨요');
  const st = app.slice(app.indexOf('async function start('), app.indexOf('async function logout('));
  assert.match(st, /^async function start\(unsure = false\) \{/, 'start가 지우기 전에 읽은 값을 받아요');
  assert.ok(st.includes("logout('', unsure);") && st.includes("showLogin(outNoteWithUnsure('', unsure));"),
    'start가 다시 하는 로그아웃 · 로그인 화면(401)에 [내 접수] 말을 넘겨요');
  assert.ok(st.includes('on: { click: () => start(unsure) }') && !st.includes('on: { click: start }'),
    '[다시 해 보기]가 누른 일(Event)을 start에 넘기지 않고 읽은 값을 그대로 넘겨요');
  const slip = read('view-slip.js');
  assert.match(slip, /export function slipUnsure\(\) \{\s*return SL\.stage === 'fail' \|\| !!SL\.unsure \|\| !!\(SL\.idleNote && SL\.idleUnsure\);\s*\}/,
    'view-slip.js: 답을 못 받은 접수(30분 지우기가 띄운 [내 접수] 줄 포함)');
  // 4차 점검 B3-logout-1: [다시 보내기]로 접수번호를 받으면 '들어갔는지 모름'을 꺼요(앱과 같게). 안 끄면 로그아웃 글에
  // 들어간 것이 확실한 접수까지 [내 접수]부터 보라는 말이 붙어요.
  const doneWay = (src) => {
    const body = src.slice(src.indexOf('async function send('));
    const from = body.indexOf("SL.stage = 'done';");
    return body.slice(from, body.indexOf('render();', from));
  };
  assert.ok(doneWay(slip).includes('SL.unsure = false;'), 'view-slip.js: 접수번호를 받으면 들어갔는지 모름을 꺼요');
  const appSlip = fs.readFileSync(new URL('../../../app/ui/inv/slip.js', import.meta.url), 'utf8');
  assert.ok(doneWay(appSlip).includes('SL.unsure = false;'), '앱 slip.js도 같은 자리에서 꺼요');
});

// 전체 점검 3차(SLIP-1 · UX-4 · UX-9): 다시 인쇄의 유심만 물음 · 목록 받는 동안 잠금 · 문제 칸 테두리 · 인쇄 값을 못 붙인 줄을
// 소스로 고정해요(움직임은 pc.e2e.cjs가 봐요).
test('screen_wiring_3: 유심만 다시 인쇄 물음 · 목록 받는 동안 [접수] 잠금 · 문제 칸 테두리 · 인쇄 값 못 붙임 줄', () => {
  const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const slip = read('view-slip.js');
  const slips = read('view-slips.js');
  // 유심만 접수는 [서식지 다시 인쇄]도 먼저 물어요. 물음 글은 slip-fields.js 한 곳에만 있어요.
  assert.ok(slip.includes('askYes(F.usimPrintAsk(doc))'), 'view-slip.js: 접수 칸의 인쇄 물음');
  assert.ok(slips.includes("s.usim_only && !(await askYes(usimPrintAsk('서식지')))"), 'view-slips.js: 다시 인쇄 물음');
  assert.ok(!slip.includes('유심만 접수예요.') && !slips.includes('유심만 접수예요.'), '물음 글을 화면 파일에 따로 적지 않아요');
  // 목록을 받는 동안 [접수]를 잠그고(두 번 눌러도 한 번만), 끝나면 꼭 풀어요. 그사이 칸을 비웠으면 멈춰요.
  assert.match(slip, /checking = true;\s*renderAct\(\);\s*try \{\s*await loadLists\(\);\s*\} finally \{\s*checking = false;/, '목록 받는 동안 잠금');
  assert.match(slip, /if \(gen0 !== SL\.gen\) return;\s*(\/\/[^\n]*\s*)*if \(!SL\.lists\) return fault\(null, SL\.listsErr \|\| OFFLINE\);/, '비웠으면 멈춤');
  // 인쇄 값을 붙이려다 못 붙였으면(답이 늦음 · 못 받음 · 너무 큼) 확인 한 장에 한 줄로 알려요.
  assert.ok(slip.includes("const FORM_LOST = ['서식지', '인쇄 값을 붙이지 못해 빼고 보내요. 이 접수는 서식지 다시 인쇄가 안 돼요'];"), '못 붙임 줄 글');
  assert.ok(slip.includes('else if (SL.formLost) rows.push(FORM_LOST);'), '확인 한 장에 줄');
  const css = read('style.css');
  assert.match(css, /\.slip-f \[aria-invalid="true"\] \{ border-color: var\(--bad\); outline: 2px solid var\(--bad\); \}/, '문제 칸 테두리');
});

// 전체 점검 2차 새 눈(MFLOWSALE-1 · MDOCSB-6 · MFLOWSALE-3): 답 못 받은 접수를 지운 [새 상담] · [이어서 …]는 그 자리에 머물러요 ·
// 끝난 칸의 인쇄 값 뺌 줄은 지난 일로 · 견적서·안내장에 공시 고침을 넘겨요(움직임은 pc.e2e.cjs가 봐요).
test('screen_wiring_4: 지운 자리에 머묾 · 인쇄 값 뺌 끝난 줄 · 견적서 공시 고침', () => {
  const slip = fs.readFileSync(new URL('../view-slip.js', import.meta.url), 'utf8');
  assert.match(slip, /export async function slipLeaveOk\(what\) \{\s*if \(leaving\) return false;\s*(\/\/[^\n]*\s*)*if \(idleTick\(\) && SL\.idleNote && SL\.idleUnsure\) return false;\s*if \(!F\.dirty\(SL, what\)\) return true;/,
    '30분 지우기가 답 못 받은 접수를 지워 [내 접수] 줄을 띄웠으면 넘어가지 않아요(부른 쪽이 그 줄까지 지우지 않게)');
  assert.ok(slip.includes("const FORM_DROPPED = '인쇄 값은 서버가 받지 않아 빼고 접수했어요. 이 접수는 서식지 다시 인쇄가 안 돼요';"), '끝난 칸의 인쇄 값 뺌 글');
  assert.ok(slip.includes('...(SL.formDrop ? [FORM_DROPPED] : [])') && !slip.includes('FORM_LOST[1]'), '끝난 칸에는 확인 한 장의 지금 글을 쓰지 않아요');
  assert.match(slip, /function noticeOf\(fi\) \{[^}]*supEdit: supEditOf\(cur\.getSale\(\)\),/, '견적서·안내장에 공시 고침을 넘겨요');
  // 설치 전 점검 PCSLIP-7: 인쇄에 넘기는 유심도 접수 몸처럼 다듬어요(보이지 않는 글자).
  assert.match(slip, /function noticeOf\(fi\) \{[^}]*usim: F\.cleanText\(SL\.deal\.usim\),/, '견적서·안내장에 다듬은 유심을 넘겨요');
  assert.match(slip, /function printBase\(fi\) \{[\s\S]*?usim: F\.cleanText\(d\.usim\) \},/, '서식지에 다듬은 유심을 넘겨요');
});

// 설치 전 점검(PCSLIP-2 · 4 · 8): 특이사항 맨 앞 표시 · 유심만 보험 알림 · 유선 추가판매 갈고리를 PC와 앱이 똑같이 쓰는지 소스로 고정해요
// (움직임은 pc.e2e.cjs · ui.e2e.cjs가 봐요).
test('screen_wiring_5: 특이사항 맨 앞 표시 · 유심만 보험 알림 · 추가판매 갈고리(PC와 앱)', () => {
  const read = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
  for (const [name, slip, consult] of [
    ['PC', read('../view-slip.js'), read('../view-consult.js')],
    ['앱', read('../../../app/ui/inv/slip.js'), read('../../../app/ui/inv/consult.js')],
  ]) {
    for (const need of [
      'F.noteMarks(sale, SL.deal, { sup: sentSupOf(sale), wextra: wextraOf(sale) })',
      'deal.note = F.markNote(deal.note, marksOf(sale));',
      'F.supWarn(sentSupOf(SL.body.sale), SL.deal.note, marks)',
      'F.markWarn(SL.deal.note, marks)',
      'F.usimInsWarn(SL.body.sale, SL.deal)',
      'const wextraMoved = wextraOf(sale) !== SL.wextra;',
    ]) assert.ok(slip.includes(need), `${name} 접수 칸: ${need}`);
    assert.ok(consult.includes("wextra: () => (lastQW && lastQW.cur && lastQW.cur.wextra) || '',"), `${name} 상담: 추가판매 갈고리`);
    // PCCONSULT-10 · HANDSELL-2 다시 검토: 손님이 바뀔 수 있는 때(접수가 들어감 · [새 손님 접수] · 30분 지우기)에 상담이 앞 손님의 기억
    // (기변이었다는 것 · 판매구분 되돌리기)을 버리고, 뒤의 둘은 접수할 때 있던 약속 글이 그대로면 그 칸도 비워요. 앱은 접수 칸을 모두
    // 비우는 한 자리(slipClear)에서, PC는 그 둘에서만 해요. 로그아웃하면 둘 다 상담까지 비워요.
    assert.ok(consult.includes('words: () => wordsOf(S),'), `${name} 상담: 지금 적힌 약속 글 갈고리(판매구분을 바꿔 안 보이는 칸도)`);
    assert.match(slip, /SL\.wextra = wextraOf\(sale(Now)?\);\s*SL\.said = cur\.hooks\.words \? cur\.hooks\.words\(\) : null;/,
      `${name}: 확인 한 장을 만들 때의 글을 담아요(답을 기다리는 사이 고친 글은 다음 손님 것이라 빼요)`);
    const next = name === 'PC' ? 'clearForNext\\(\\)' : "slipClear\\('all'\\)";
    assert.match(slip, name === 'PC'
      ? /function clearForNext\(\) \{\s*const \{ words \} = SL;\s*slipClear\('all'\);\s*SL\.wordsNote = forget\(words\);\s*\}/
      : /export function slipClear\(what\) \{\s*const \{ words \} = SL;[\s\S]*?SL\.words = null;[\s\S]*?if \(what === 'all'\) \{[\s\S]*?SL\.lastInput = 0;[^}]*SL\.wordsNote = forget\(words\);\s*\}\s*render\(\);\s*\}/,
    `${name}: 비우기 전에 기억한 글을 읽고, 비운 뒤 상담에 알려요`);
    assert.match(slip, /SL\.stage = 'done';[^}]*SL\.words = SL\.said;\s*SL\.wordsNote = '';\s*forget\(null\);/, `${name}: 접수가 들어가면 그 글을 기억하고 상담에 알려요`);
    assert.match(slip, new RegExp(`function newCustomer\\(\\) \\{\\s*${next};\\s*openPanel\\(\\);\\s*\\}`), `${name}: [새 손님 접수]`);
    assert.match(slip, new RegExp(`const unsure = SL\\.stage === 'fail' \\|\\| SL\\.unsure;\\s*${next};`), `${name}: 30분 지우기`);
    // 커서가 있는 글 칸은 그리기가 건드리지 않아서 칸 글도 손으로 비워요.
    assert.match(consult, /forget: \(?words\)? => \{\s*skMem = (null;\s*)?chgCar = null;\s*const left = wordsLeft\(S, words\);\s*if \(!left\) return '';\s*Object\.assign\(S, left\.blank\);[^}]*for \(const id of left\.ids\) els\[id\]\.value = '';\s*draw\(\);\s*return left\.note;\s*\},/,
      `${name} 상담: 앞 손님 기억 버리기 갈고리`);
  }
});
