// 판매 ③ 계획 B Task 6: 접수에 붙는 인쇄 값(약속 1-7)을 만드는 buildForm. 값은 모두 지어낸 것.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildForm, reprintDocs, goneText, REPRINT_MSG, formNow, loadKit, forgetKit, formFits } from '../forms-print.js';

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
