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

test('sup_mark: 공시지원금을 손으로 고친 접수는 특이사항 맨 앞에 표시를 붙여요(전체 점검 CONSULT-15 · CALC-5)', () => {
  const edit = { auto: 500000, now: 600000 };
  const mark = '[공시 고침: 자료 500,000원 → 600,000원]';
  assert.equal(F.supMark('메모', edit), `${mark} 메모`);
  assert.equal(F.supMark('', edit), mark);
  assert.equal(F.supMark(`${mark} 메모`, edit), `${mark} 메모`, '두 번 붙이지 않아요');
  // 서버 상한 500자(글자 수): 표시는 남기고 뒤를 잘라요. 두 칸짜리 글자도 반으로 자르지 않아요.
  const long = F.supMark('가'.repeat(500), edit);
  assert.equal(Array.from(long).length, 500);
  assert.ok(long.startsWith(`${mark} 가`));
  const wide = Array.from(F.supMark('\u{1F600}'.repeat(500), edit));
  assert.equal(wide.length, 500);
  assert.equal(wide[499], '\u{1F600}');
  // 고치지 않았으면 받은 글 그대로
  assert.equal(F.supMark('메모', null), '메모');
  assert.equal(F.supMark('', null), '');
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
  body.deal.note = F.supMark('메모', edit);
  assert.equal(F.check(body), null);
  assert.equal(F.summary(body).find((r) => r[0] === '특이사항')[1], `${mark} 메모`);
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

test('ledger_text: 접수 결과의 장부 상태 글', () => {
  assert.equal(F.ledgerText({ state: 'sent', row: 61 }), '장부에 들어갔어요(61줄)');
  assert.equal(F.ledgerText({ state: 'sent', row: null }), '장부에 들어갔어요');
  assert.equal(F.ledgerText({ state: 'wait', row: null }), '장부에 넣는 중이에요');
  assert.equal(F.ledgerText({ state: 'stuck', row: null }), '장부에 못 넣었어요. 개통실에 알려 주세요');
  assert.equal(F.ledgerText(null), '');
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
