// 판매 ③ 계획 B Task 6: 접수에 붙는 인쇄 값(약속 1-7)을 만드는 buildForm. 값은 모두 지어낸 것.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildForm, reprintDocs, goneText, REPRINT_MSG, formNow, loadKit, forgetKit, formFits, noticeInput,
  goneAskText, reprint, PRINT_MSG, printLayerClear,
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
