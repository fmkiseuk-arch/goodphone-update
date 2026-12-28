// 판매 ③ 계획 B Task 6: 접수에 붙는 인쇄 값(약속 1-7)을 만드는 buildForm. 값은 모두 지어낸 것.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildForm, reprintDocs, goneText, REPRINT_MSG, formNow, loadKit, forgetKit, formFits, noticeInput, setServerNow, nowMs, kstDate, kstTime,
  goneAskText, reprint, PRINT_MSG, printLayerClear, placeOf, storeMissing, printedSeller,
} from '../forms-print.js';
import { PRINTING } from '../forms-draw.js';
import { loadNotice, forgetNotice, guardNotice, EP_MSG } from '../notice-print.js';

const KIT = JSON.parse(fs.readFileSync(new URL('./forms-kit.json', import.meta.url), 'utf8'));
const K = { v: 't-1', kit: KIT, fps: {}, bgs: {} };
const CONF = { stores: [{ place_id: 1, name: '창동', form_name: '', phone: '02-000-0000' }], agencies: {}, here: 1 };
const WCUR = {
  sk: '유선', car: 'SKT', typ: '단품', dev: '인터넷', code: '', plan: '시험인터넷', fee: 33000, benefit: '', benefitFee: 0,
  chg: '', ins: '', insFee: 0, a1: '', a1Fee: 0, a2: '', a2Fee: 0, a3: '', a3Fee: 0, addSum: 0,
  wextra: '', install: 36000, bunI: 0, bunT: 0, instDc: 0, price: 0, dc: '유선', pay: '유선', total: 33000,
};
const BASE = {
  mode: 'w', cur: WCUR, S: { mode: 'w', wcar: 'SKB', wtyp: '단품', car: 'SKT' }, D: {}, planRow: null, card: null,
  deal: { agency: '', prev_car: '', serial: '', serial_later: false, usim: '' }, kind: '개인',
  who: { seller: '김시험' }, date: '2026-12-18', time: '10:30',
};

test('build_form_date_is_print_day', () => {
  // 처음 인쇄한 날(어제)이 있으면 찍는 날짜 칸도 form.date도 그날이에요(설계 5-7).
  const b = buildForm(K, CONF, { base: BASE, age: '성인', place: 1, storeOn: true, docs: ['SKBW_SUB'], date: '2026-12-17', carShort: 'SK' });
  assert.equal(b.form.date, '2026-12-17');
  assert.equal(b.form.vals.ymd, '2026.12.17');
  assert.equal(b.vin.date, '2026-12-17');
  // 인쇄를 안 했으면 접수한 날(base.date)이에요.
  const t = buildForm(K, CONF, { base: BASE, age: '성인', place: 1, storeOn: true, docs: ['SKBW_SUB'], date: '', carShort: 'SK' });
  assert.equal(t.form.date, '2026-12-18');
  assert.equal(t.form.vals.ymd, '2026.12.18');
});

test('reprint_docs_keeps_known', () => {
  // 지금 위치표에 있는 서식만 차례 그대로, 없어진 것은 수로(설계 5-7).
  assert.deepEqual(reprintDocs(KIT, ['SKT_NEW', 'OLD_DOC', 'SKT_INS']), { keys: ['SKT_NEW', 'SKT_INS'], gone: 1 });
  assert.deepEqual(reprintDocs(KIT, []), { keys: [], gone: 0 });
  assert.deepEqual(reprintDocs(KIT, null), { keys: [], gone: 0 });
  assert.deepEqual(reprintDocs(KIT, ['toString', '__proto__']), { keys: [], gone: 2 });
  assert.equal(goneText(2), '지금 위치표에 없는 서식 2개는 빠져요');
  // 점검 PAPER-6: 빠지는 서식이 있으면 인쇄 전에 이 글로 물어요(토스트는 인쇄 미리 보기에 가려요).
  assert.equal(goneAskText(2), '지금 위치표에 없는 서식 2개는 빠져요. 그래도 인쇄할까요?');
  assert.equal(REPRINT_MSG.NO_FORM, '이 접수는 다시 인쇄할 값이 없어요. 상담 화면에서 인쇄해 주세요');
});

// ---- 마지막 점검 고침: 위치표 표지 · 다른 상품의 인쇄 기억 · 긴 값 자르기 ----

const KIT_TEXT = fs.readFileSync(new URL('./forms-kit.json', import.meta.url), 'utf8');
const ST = (o) => ({
  mode: 'm', car: 'SKT', wcar: '', typ: 'mnp', dc: 'gs', hal: true, apple: false, tablet: false,
  g5: true, youth: false, sec: false, ins: '', devCode: 'SM-X000', inet: false, tv: false, tv2: false,
  comb: '', wre: false, os: false, ...o,
});

/** 가짜 서버: GET /forms/kit은 kits를 차례로(마지막 것은 계속), /forms/conf는 CONF. → 부른 주소들 */
function serve(kits) {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    const path = String(url).replace('/pc/api', '');
    let body = null;
    if (path.startsWith('/forms/kit')) body = kits.length > 1 ? kits.shift() : kits[0];
    else if (path === '/forms/conf') body = CONF;
    if (!body) return { ok: false, status: 404, json: async () => ({ error: { code: 'nope', message: 'nope' } }) };
    return { ok: true, status: 200, json: async () => body };
  };
  return calls;
}

test('load_kit_have_is_tag', async () => {
  // 같은 판(v)으로 칸을 고쳐 다시 넣으면 표지가 바뀌어서, 켜 둔 PC도 새 글을 받아요.
  forgetKit();
  const fixed = KIT_TEXT.replace('"굳폰 {매장}"', '"굳폰 {매장}점"');
  const calls = serve([
    { v: 't-1', tag: '5-100', kit_text: KIT_TEXT, fps: {}, bgs: {} },
    { v: 't-1', tag: '9-200', kit_text: fixed, fps: {}, bgs: {} },
  ]);
  const a = await loadKit();
  assert.equal(calls[0], '/pc/api/forms/kit');
  assert.equal(a.kit.store_fmt, '굳폰 {매장}');
  const b = await loadKit();
  assert.equal(calls[1], '/pc/api/forms/kit?have=5-100');
  assert.equal(b.kit.store_fmt, '굳폰 {매장}점');
  serve([{ v: 't-1', tag: '9-200', same: true }]);
  assert.equal(await loadKit(), b, '표지가 같으면 받아 둔 것');
  forgetKit();
});

// ---- 미룬 작은 것(③-2 점검): 받는 중에 잊기 · 안내장 그리기 오류 · 인쇄한 날 ----

test('load_kit_same_after_forget', async () => {
  // 받는 중에 위치표를 새로 넣어(forgetKit) '같아요' 답이 와도 거짓 '읽지 못했어요'가 아니라 보낸 때의 것이에요.
  forgetKit();
  serve([{ v: 't-1', tag: '5-100', kit_text: KIT_TEXT, fps: {}, bgs: {} }]);
  const a = await loadKit();
  const calls = serve([{ v: 't-1', tag: '5-100', same: true }]);
  const p = loadKit();
  forgetKit();
  assert.equal(await p, a);
  assert.equal(calls[0], '/pc/api/forms/kit?have=5-100');
  forgetKit();
});

const NOTICE_TEXT = fs.readFileSync(new URL('./notice-kit.json', import.meta.url), 'utf8');

/** 가짜 서버: GET /notice/kit은 답을 차례로(마지막 것은 계속). → 부른 주소들 */
function serveNotice(list) {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    const body = list.length > 1 ? list.shift() : list[0];
    return { ok: true, status: 200, json: async () => body };
  };
  return calls;
}

test('load_notice_same_after_forget', async () => {
  forgetNotice();
  serveNotice([{ v: 't-1', tag: '3-7', kit_text: NOTICE_TEXT }]);
  const a = await loadNotice();
  assert.equal(a.v, 't-1');
  const calls = serveNotice([{ v: 't-1', tag: '3-7', same: true }]);
  const p = loadNotice();
  forgetNotice();
  assert.equal(await p, a);
  assert.equal(calls[0], '/pc/api/notice/kit?have=3-7');
  forgetNotice();
});

/** 장을 붙이고 떼는 것만 하는 가짜 인쇄 층. */
function fakeLayer(kids) {
  return {
    childNodes: [...kids],
    appendChild(x) {
      this.childNodes.push(x);
      return x;
    },
    removeChild(x) {
      this.childNodes.splice(this.childNodes.lastIndexOf(x), 1);
      return x;
    },
    get lastChild() {
      return this.childNodes[this.childNodes.length - 1] || null;
    },
  };
}

test('guard_notice_takes_back_pages_on_error', () => {
  // 안내장을 그리다 오류가 나면 그린 장만 걷고(서식지 장은 그대로) failed예요. 서식지 인쇄는 묻고 계속해요.
  const layer = fakeLayer(['서식지 1']);
  const bad = guardNotice(layer, (root) => {
    root.appendChild('견적서');
    root.appendChild('고객 안내장');
    throw new Error('그리기 오류');
  });
  assert.deepEqual(bad, { over: [], failed: true });
  assert.deepEqual(layer.childNodes, ['서식지 1']);
  const ok = guardNotice(layer, (root) => {
    root.appendChild('견적서');
    return ['견적서'];
  });
  assert.deepEqual(ok, { over: ['견적서'], failed: false });
  assert.deepEqual(layer.childNodes, ['서식지 1', '견적서']);
  assert.equal(EP_MSG.DRAW_FAIL, '견적서·안내장을 그리지 못했어요');
  assert.equal(EP_MSG.FORMS_ONLY, '견적서·안내장을 그리지 못했어요. 서식지만 인쇄할까요?');
});

test('notice_input_dates_at_print', () => {
  // 인쇄 창을 자정 전에 열고 자정 뒤에 인쇄하면 인쇄한 날(한국 날짜)이에요.
  const at = Date.UTC(2026, 11, 18, 15, 30); // 한국 12월 19일 0시 30분
  const nin = noticeInput({ car: 'SKT', today: '2026-12-18' }, null, { name: '창동' }, at);
  assert.equal(nin.today, '2026-12-19');
  assert.equal(nin.car, 'SKT');
  assert.equal(nin.detail, null);
  assert.deepEqual(nin.store, { name: '창동' });
  assert.equal(noticeInput({}, { photo: 1 }, null, Date.UTC(2026, 11, 18, 14, 59)).today, '2026-12-18');
});

// 설치 전 점검 TIME-1: 매장 PC 시계가 하루 틀리면 종이의 날짜와 D+186이 모두 하루 틀렸어요(장부는 서버 시계라 맞아요). 이제 서버 답의 시각에 맞춰요.
test('paper_dates_follow_server_clock: 인쇄 날짜는 PC 시계가 아니라 서버 시각을 따라요', () => {
  const DAY = 86_400_000;
  const formDate = () => buildForm(K, CONF, { base: { ...BASE, date: '' }, age: '성인', place: 1, storeOn: true, docs: ['SKBW_SUB'], date: '', carShort: 'SK' }).form.date;
  /** got()가 PC 시계에 ahead를 더한 때의 값인가요(자정 · 분이 바뀌는 사이에 재도 흔들리지 않게 앞뒤로 재요). */
  const at = (fmt, ahead, got, why) => {
    const a = fmt(Date.now() + ahead);
    const v = got();
    assert.ok(v === a || v === fmt(Date.now() + ahead), `${why}: ${v} (${a}여야 해요)`);
  };
  try {
    const got = Date.now();
    at(kstDate, 0, () => kstDate(), '서버 시각을 받기 전에는 PC 날짜');
    setServerNow(got + DAY, got);
    at(kstDate, DAY, () => kstDate(), '서버가 하루 앞이면 서버 날짜');
    at(kstDate, DAY, () => noticeInput({}, null, null).today, '견적서 · 안내장');
    at(kstDate, DAY, formDate, '접수에 붙는 인쇄 날');
    assert.ok(Math.abs(nowMs() - (Date.now() + DAY)) < 5000);
    assert.equal(kstDate(Date.UTC(2026, 11, 18, 15, 30)), '2026-12-19', '때를 준 것은 그대로');
    // 시각이 없는 답 · 이상한 답이면 앞의 차이를 그대로 써요.
    for (const bad of [undefined, null, 'x', NaN, Infinity]) setServerNow(bad);
    at(kstDate, DAY, () => kstDate(), '이상한 답 뒤');
    // 시각(HH:MM)도 같은 차이를 써요.
    setServerNow(got + 90 * 60_000, got);
    at(kstTime, 90 * 60_000, () => kstTime(), '시각');
  } finally {
    const now = Date.now();
    setServerNow(now, now);
  }
  at(kstDate, 0, () => kstDate(), '차이가 없으면 PC 날짜');
});

test('server_clock_wiring: 로그인 확인 답마다 서버 시각에 맞추고, [상담]의 오늘도 같은 날짜예요', () => {
  const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const app = read('app.js');
  // 세션을 묻는 두 곳(켤 때 · 30초마다)이 모두 맞춰요. 오래 걸린 답(잠든 PC)은 쓰지 않아요.
  assert.equal(app.split("api('GET', '/session'").length - 1, 2);
  assert.equal(app.split('syncClock(session, asked);').length - 1, 2);
  assert.match(app, /function syncClock\(session, asked\) \{\s*const got = Date\.now\(\);\s*if \(got - asked < SLOW_MS\) setServerNow\(session\.now, got\);\s*\}/);
  const consult = read('view-consult.js');
  assert.ok(consult.includes('const today = kstDate();'), '[상담]의 오늘');
  assert.ok(!consult.includes('todayKst'), 'PC 시계로 만든 오늘은 [상담]에 남기지 않아요');
});

// 설치 전 점검 HANDSELL-6: 출근 전 직원 · 매장을 고르기 전 개통실은 매장을 모르는데, 말없이 목록의 첫 매장 이름 · 전화가 종이에 찍혔어요.
test('place_of_never_guesses: 매장을 모르면 첫 매장으로 짐작하지 않고, 고르기 전에는 [인쇄]를 잠가요', async () => {
  const S3 = [1, 3, 5].map((id) => ({ place_id: id, name: `시험매장${id}`, form_name: '', phone: '' }));
  const conf = (here, stores = S3) => ({ stores, agencies: {}, here });
  assert.equal(placeOf(conf(null), null), null, '출근 전 직원');
  assert.equal(placeOf(conf(null), ''), null, '매장을 고르기 전 개통실');
  assert.equal(placeOf(conf(3), null), 3, '오늘 출근한 매장');
  assert.equal(placeOf(conf(3), '5'), 5, '바라는 매장(접수 매장 · 앞서 인쇄한 매장)이 먼저예요');
  assert.equal(placeOf(conf(3), 99), 3, '설정에 없는 매장은 쓰지 않아요');
  assert.equal(placeOf(conf(99), null), null, '끈 매장에 출근했어도 다른 매장으로 찍지 않아요');
  assert.equal(placeOf(conf(null, S3.slice(1, 2)), null), 3, '매장이 하나뿐이면 그 매장');
  assert.equal(placeOf(conf(null, []), null), null, '매장이 없으면');
  // 고를 매장이 있는데 고르지 않고 매장을 찍으려 할 때만 잠가요.
  assert.equal(storeMissing(conf(null), true, null), true);
  assert.equal(storeMissing(conf(null), true, 5), false, '골랐으면');
  assert.equal(storeMissing(conf(null), false, null), false, "'매장·판매사 찍기'를 껐으면");
  assert.equal(storeMissing(conf(null, []), true, null), false, "'매장 없음'이면 고를 것이 없어서 앞처럼 인쇄돼요");
  assert.equal(PRINT_MSG.PICK_STORE, '매장 고르기');
  assert.equal(PRINT_MSG.NEED_STORE, '매장을 골라 주세요');
  // 접수에 붙는 인쇄 값도 같아요.
  forgetKit();
  serve([{ v: 't-1', tag: '1-1', kit_text: KIT_TEXT, fps: {}, bgs: {} }]);
  const kit = globalThis.fetch;
  globalThis.fetch = (url) => (String(url).endsWith('/forms/conf')
    ? { ok: true, status: 200, json: async () => conf(null) } : kit(url));
  const now = (place) => formNow({
    st: ST({ mode: 'w', car: '', wcar: 'SKB', inet: true }), base: BASE, auto: '성인', place_def: place, docs: null, carShort: 'SK',
  });
  assert.equal((await now(null)).form.vals.store, '');
  assert.equal((await now(5)).form.vals.store, '굳폰 시험매장5');
  forgetKit();
});

// 설치 전 점검 LEFT-4: 인쇄한 뒤 판매자를 바꾸고 [접수]하면 종이와 접수의 이름이 달라져요. 이름이 찍힌 서식지일 때만 물으려고 그 이름을 돌려줘요.
test('printed_seller: 판매사 칸이 있는 장을 찍었을 때만 종이에 찍힌 판매사 이름이 나와요', () => {
  const W = 'SKBW_SUB';
  const kit = (keys, set) => ({
    ...KIT, docs: { ...KIT.docs, [W]: { ...KIT.docs[W], p: [['t/skb/w_01.jpg?260101', keys.map((k, i) => [100, 100 + i * 40, 400, 13, '', k]), ...(set ? [set] : [])]] } },
  });
  const form = (storeOn, seller) => buildForm(K, CONF, {
    base: { ...BASE, who: { seller } }, age: '성인', place: 1, storeOn, docs: [W], date: '', carShort: 'SK',
  }).form;
  const on = form(true, '김시험');
  // 판매사 이름이 들어가는 칸은 셋이에요(이름만 · 이름과 전화 · 매장과 이름과 전화).
  for (const key of ['seller', 'sellerPh', 'wstore', 'seller~', 'inet>seller']) assert.equal(printedSeller(kit(['wsum', key]), [W], on), '김시험', key);
  assert.equal(printedSeller(KIT, [W], on), '', '판매사 칸이 없는 서식');
  assert.equal(printedSeller(kit(['store', 'tv2>seller']), [W], on), '', '조건이 맞지 않아 찍히지 않은 칸');
  assert.equal(printedSeller(kit(['seller'], { if: 'minor' }), [W], on), '', '조건이 맞지 않아 나오지 않은 장');
  assert.equal(printedSeller(kit(['seller']), ['SKT_INS'], on), '', '고르지 않은 서식은 세지 않아요');
  assert.equal(printedSeller(kit(['seller']), [W], form(false, '김시험')), '', "'매장·판매사 찍기'를 끈 인쇄");
  assert.equal(printedSeller(kit(['seller', 'sellerPh', 'wstore']), [W], form(true, '')), '', '판매자를 고르기 전 인쇄(빈칸은 손으로 채워요)');
  // 모바일도 같은 칸이에요.
  const m = { ...KIT, docs: { ...KIT.docs, SKT_NEW: { ...KIT.docs.SKT_NEW, p: [['t/skt/a_01.jpg?260101', [[0, 0, 100, 13, '', 'seller']]]] } } };
  assert.equal(printedSeller(m, ['SKT_INS', 'SKT_NEW'], { ...on, vals: { model: 'SM-X000', seller: '김시험' } }), '김시험');
});

test('form_now_ignores_print_of_other_product', async () => {
  // 인쇄한 서식이 지금 상품의 목록에 없으면(통신사·유형이 바뀜) 그 인쇄 기억은 쓰지 않아요:
  // 규칙으로 고른 서식 · 자동 연령 · 찍기 · 오늘.
  forgetKit();
  serve([{ v: 't-1', tag: '1-1', kit_text: KIT_TEXT, fps: {}, bgs: {} }]);
  const st = ST({ mode: 'w', car: '', wcar: 'SKB', inet: true });
  const other = await formNow({
    st, base: BASE, auto: '성인', age: '청소년', place_id: 1, place_def: null, storeOn: false,
    docs: ['SKT_NEW', 'SKT_INS'], date: '2026-12-17', carShort: 'SK',
  });
  assert.deepEqual(other.form.docs, ['SKBW_SUB']);
  assert.equal(other.form.store_on, true);
  assert.equal(other.form.date, '2026-12-18');
  // 지금 상품 목록에 다 있으면 기억 그대로(찍기 끔 · 처음 인쇄한 날).
  const same = await formNow({
    st, base: BASE, auto: '성인', age: '성인', place_id: 1, place_def: null, storeOn: false,
    docs: ['SKBW_SUB'], date: '2026-12-17', carShort: 'SK',
  });
  assert.deepEqual(same.form.docs, ['SKBW_SUB']);
  assert.equal(same.form.store_on, false);
  assert.equal(same.form.date, '2026-12-17');
  forgetKit();
});

// APX4 점검: 성인으로 인쇄한 뒤에 미성년자가 된 손님. 사람이 고르지 않은 연령은 지금 손님을 따라요(매장 · 찍기 · 날은 기억 그대로).
test('form_now_age_follows_guest', async () => {
  forgetKit();
  serve([{ v: 't-1', tag: '1-1', kit_text: KIT_TEXT, fps: {}, bgs: {} }]);
  const now = (o) => formNow({
    st: ST(), base: { ...BASE, mode: 'm', S: { mode: 'm', car: 'SKT', typ: 'mnp', dc: '공시', mon: 24 } }, carShort: 'SK', auto: '청소년',
    age: '성인', ageAuto: '성인', place_id: 1, place_def: null, storeOn: false, docs: ['SKT_NEW'], docsAuto: ['SKT_NEW'], date: '2026-12-17', ...o,
  });
  const { form } = await now({});
  assert.deepEqual([form.age, form.docs, form.store_on, form.date], ['청소년', ['SKT_Y_NEW'], false, '2026-12-17']);
  // 사람이 넣은 '(추가)' 서식은 그대로 두고, 사람이 고른 연령도 그대로예요.
  assert.deepEqual((await now({ st: ST({ typ: 'ins' }), docs: ['SKT_NEW', 'SKT_INS'] })).form.docs, ['SKT_Y_NEW', 'SKT_INS']);
  assert.equal((await now({ ageAuto: '청소년' })).form.age, '성인');
  // 손님이 그대로면 마지막으로 인쇄한 목록이고, 다른 상품의 기억이면 안 써요.
  assert.deepEqual((await now({ auto: '성인', docs: ['SKT_NEW', 'SKT_Y_NEW'] })).form.docs, ['SKT_NEW']);
  const other = await now({ docs: ['SKBW_SUB'] });
  assert.deepEqual([other.form.age, other.form.docs, other.form.store_on], ['청소년', ['SKT_Y_NEW'], true]);
  forgetKit();
});

// 점검 UX-7: 다시 인쇄의 알림(위치표 없음 · 못 받음 · 남은 서식 없음)은 받은 say로 보내요. 접수 상세 창은 창 안
// 글 줄에 쓰는 함수를 넘겨요(모달 뒤 토스트는 흐리게 가려져요).
test('reprint_says_problems', async () => {
  const says = [];
  const say = (t) => says.push(t);
  // 위치표가 없어요(404 forms_no_kit).
  forgetKit();
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({ error: { code: 'forms_no_kit', message: '위치표 없음' } }) });
  assert.equal(await reprint({ docs: ['SKT_NEW'] }, say), null);
  assert.deepEqual(says.splice(0), [PRINT_MSG.NO_KIT]);
  // 위치표는 받았는데 장 확인을 못 받았어요 → 서버 글 그대로.
  forgetKit();
  globalThis.fetch = async (url) => (String(url).includes('/forms/kit')
    ? { ok: true, status: 200, json: async () => ({ v: 't-1', tag: '1-1', kit_text: KIT_TEXT, fps: {}, bgs: {} }) }
    : { ok: false, status: 500, json: async () => ({ error: { code: 'internal', message: '지어낸 서버 오류' } }) });
  assert.equal(await reprint({ docs: ['SKT_NEW'] }, say), null);
  assert.deepEqual(says.splice(0), ['지어낸 서버 오류']);
  // 접수의 서식이 지금 위치표에 하나도 없어요 → NONE_LEFT(인쇄 층은 가짜).
  forgetKit();
  globalThis.fetch = async (url) => ({
    ok: true, status: 200,
    json: async () => (String(url).includes('/forms/kit') ? { v: 't-1', tag: '1-1', kit_text: KIT_TEXT, fps: {}, bgs: {} } : { rows: [] }),
  });
  const hadDoc = globalThis.document;
  globalThis.document = { getElementById: () => ({ dataset: { after: '1' }, firstChild: null, hidden: true }) };
  try {
    assert.equal(await reprint({ docs: ['OLD_DOC'] }, say), null);
  } finally {
    globalThis.document = hadDoc;
  }
  assert.deepEqual(says.splice(0), [REPRINT_MSG.NONE_LEFT]);
  forgetKit();
});

// 4차 점검 B8-floor-1: 위치표를 받는 사이 로그아웃했으면(alive가 거짓) 인쇄 층에 그리지도, 묻지도, 인쇄하지도 않아요.
test('reprint_stops_after_logout', async () => {
  const says = [];
  forgetKit();
  globalThis.fetch = async (url) => ({
    ok: true, status: 200,
    json: async () => (String(url).includes('/forms/kit') ? { v: 't-1', tag: '1-1', kit_text: KIT_TEXT, fps: {}, bgs: {} } : { rows: [] }),
  });
  const hadDoc = globalThis.document;
  let touched = 0;
  globalThis.document = { getElementById: () => { touched += 1; return { dataset: { after: '1' }, firstChild: null, hidden: true }; } };
  try {
    assert.equal(await reprint({ docs: ['OLD_DOC'] }, (t) => says.push(t), () => false), 'cancelled');
  } finally {
    globalThis.document = hadDoc;
  }
  assert.equal(touched, 0, '로그아웃 뒤에 인쇄 층을 열었어요');
  assert.deepEqual(says, [], '로그아웃 뒤에 알림 글을 남겼어요');
  forgetKit();
});

// 4차 점검 B8-floor-1: 로그아웃(wipeScreen) 때 인쇄를 기다리던 층을 비우고 인쇄 중 표시를 떼요.
test('print_layer_clear_on_logout', () => {
  const hadDoc = globalThis.document;
  const cls = new Set([PRINTING]);
  const kids = ['앞 사람 서식'];
  const layer = { hidden: false, get firstChild() { return kids[0] || null; }, removeChild: () => kids.shift() };
  globalThis.document = {
    documentElement: { classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) } },
    getElementById: (id) => (id === 'printLayer' ? layer : null),
  };
  try {
    printLayerClear();
    assert.equal(kids.length, 0, '인쇄 층이 비지 않았어요');
    assert.equal(layer.hidden, true);
    assert.equal(cls.has(PRINTING), false, '인쇄 중 표시가 남았어요');
    // 층을 한 번도 만들지 않았어도 그냥 지나가요.
    globalThis.document.getElementById = () => null;
    cls.add(PRINTING);
    printLayerClear();
    assert.equal(cls.has(PRINTING), false);
  } finally {
    globalThis.document = hadDoc;
  }
});

// 4차 점검 B8-floor-1: 서식지 · 견적서·안내장 창과 다시 인쇄는 기다리는 사이 로그아웃으로 창이 치워졌으면 묻거나 인쇄하지 않아요.
// 화면 틀(wipeScreen)은 인쇄 층을 비워요(움직임은 pc.e2e.cjs가 봐요).
test('print_flows_stop_when_wiped', () => {
  const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const fp = read('forms-print.js');
  const forms = fp.slice(fp.indexOf('export function openPrint('), fp.indexOf('export function openNotice('));
  const notice = fp.slice(fp.indexOf('export function openNotice('), fp.indexOf('export const REPRINT_MSG'));
  for (const [name, src] of [['서식지', forms], ['견적서·안내장', notice]]) {
    const go = src.slice(src.indexOf('async function go()'));
    assert.ok(go.includes('const alive = () => dlg.isConnected;'), `${name}: 창이 살아 있는지 봐요`);
    assert.ok(go.includes('printNow(layer, (n) => askYes(missingBgText(n)), undefined, alive)'), `${name}: printNow에 넘겨요`);
  }
  // 서식지 창은 안내장 상세를 기다린 뒤, 묻기(FORMS_ONLY · 넘침) 전에 봐요.
  assert.ok(forms.includes('let ok = alive() && (!ep.failed || (docs.length > 0 && (await askYes(EP_MSG.FORMS_ONLY))));'), '서식지: 묻기 전에 봐요');
  assert.ok(notice.includes('else if (alive() && (!ep.over.length || (await askYes(overText(ep.over))))) res = await printNow('), '견적서·안내장: 묻기 전에 봐요');
  assert.match(fp, /export async function reprint\(form, say = toast, alive = \(\) => true\) \{/, 'reprint가 alive를 받아요');
  assert.ok(fp.includes('const res = await printNow(layer, (n) => askYes(missingBgText(n)), undefined, alive);'), 'reprint: printNow에 넘겨요');
  assert.ok(read('view-slips.js').includes('await reprint(r && r.form, say, () => gen === detailGen);'), 'view-slips.js: 로그아웃(detailGen)이면 멈춰요');
  // [자료]의 시험 인쇄 두 곳(서식지 한 장 · 안내장)도 [자료] 마디가 화면에서 치워졌으면(로그아웃) 인쇄하지 않아요.
  const vf = read('view-forms.js');
  const tps = vf.split('const testPrint = async () => {').slice(1).map((s) => s.slice(0, s.indexOf('\n    };')));
  assert.equal(tps.length, 2, 'view-forms.js 시험 인쇄가 두 곳이에요');
  for (const [i, tp] of tps.entries()) {
    assert.ok(tp.includes('const alive = () => msg.isConnected;'), `view-forms.js 시험 인쇄 ${i + 1}: [자료] 마디가 살아 있는지 봐요`);
    assert.ok(tp.includes('printNow(layer, (n) => askYes(missingBgText(n)), undefined, alive)'), `view-forms.js 시험 인쇄 ${i + 1}: printNow에 넘겨요`);
  }
  // 안내장 시험 인쇄는 견본을 만든(받기를 기다린) 뒤, 넘친 장을 묻기 전에 봐요.
  assert.ok(tps[1].includes('if (!model || !alive()) return;'), 'view-forms.js 안내장 시험 인쇄: 묻기 전에 봐요');
  const app = read('app.js');
  const wipe = app.slice(app.indexOf('function wipeScreen()'), app.indexOf('function showLogin('));
  assert.ok(wipe.includes('printLayerClear();'), 'wipeScreen이 인쇄 층을 비워요');
});

test('build_form_clips_long_text', () => {
  // 서버는 값 하나를 200자까지 받아요. 긴 추가 글(유선 추가 상품)이 접수를 막지 않게 200자로 잘라요.
  const long = { ...BASE, cur: { ...WCUR, wextra: '추'.repeat(300) } };
  const b = buildForm(K, CONF, { base: long, age: '성인', place: 1, storeOn: true, docs: ['SKBW_SUB'], date: '', carShort: 'SK' });
  for (const [k, v] of Object.entries(b.form.vals)) assert.ok([...String(v)].length <= 200, k);
  for (const v of Object.values(b.form.n)) assert.ok([...String(v)].length <= 200);
  assert.equal([...b.form.vals.wsum].length, 200);
  assert.ok([...b.form.card_info].length <= 200);
  // 몸 크기(8KB)를 넘으면 인쇄 값 없이 접수해요.
  assert.equal(formFits(b.form), true);
  assert.equal(formFits({ ...b.form, vals: { ...b.form.vals, big: '가'.repeat(2800) } }), false);
});

// 설치 전 점검 PCSLIP-7: 표에서 복사한 글에 TAB 같은 보이지 않는 글자가 있으면 서버가 인쇄 값을 받지 않아, 접수가 인쇄 값 없이 들어가고
// 다시 인쇄가 안 됐어요. 인쇄 값에는 서버가 받지 않는 글자(줄바꿈 말고 조절 글자)를 넣지 않아요.
test('build_form_no_control_chars', () => {
  const form = (base) => buildForm(K, CONF, { base, age: '성인', place: 1, storeOn: true, docs: ['SKBW_SUB'], date: '', carShort: 'SK' }).form;
  const wired = form({ ...BASE, cur: { ...WCUR, wextra: '전화\t2회선\u0007' } });
  assert.ok(wired.vals.wsum.includes('추가 전화 2회선 '), wired.vals.wsum);
  // 세컨의 모단말 요금제 글도 요금제 칸에 찍혀요.
  const second = form({ ...BASE, mode: 's', S: { mode: 's', typ: 'chg', car: 'SKT' }, cur: { ...WCUR, plan: '시험요금', benefit: '모단말\t요금' } });
  assert.equal(second.vals.plan, '시험요금 모단말 요금');
  for (const f of [wired, second]) {
    for (const v of [...Object.values(f.vals), ...Object.values(f.n), f.card_info]) assert.ok(!/[\u0000-\u0009\u000b-\u001f\u007f]/.test(v), JSON.stringify(v));
  }
});
