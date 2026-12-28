// 판매 ③ 서식지 인쇄 창(설계 5-5). 위치표·설정·장 확인은 서버에서 받고, 고른 서식을 #printLayer에 그린 뒤
// window.print()로 인쇄해요(새 창 없음). DOM은 h와 CSSOM으로만 만들어요. 손님 값은 받지도 찍지도 않아요.
import { h, clear, askYes, toast } from './dom.js';
import { api } from './api.js';
import { checkKit, listDocs, pickDocs, storeName, agencyForm } from './forms-kit.js';
import { formVals } from './forms-vals.js';
import { cleanText } from './slip-fields.js';
import { layout, drawPages, printNow, PRINTING } from './forms-draw.js';
import { noticeModel } from './notice-vals.js';
import { drawNotice, overText } from './notice-draw.js';
import { EP_MSG, loadNotice, noticeDetail, noticeBlock, guardNotice } from './notice-print.js';

export const PRINT_MSG = Object.freeze({
  NO_KIT: '서식지 위치표가 아직 없어요. 관리자가 [자료] → [서식지]에서 넣어 주세요',
  BAD_KIT: '위치표를 읽지 못했어요. 관리자가 [자료] → [서식지]에서 다시 넣어 주세요',
  OFFLINE: '서버에 연결된 뒤 인쇄할 수 있어요',
  TIP: '인쇄 창에서 배율은 기본(100%), 여백은 없음으로 해 주세요',
  WAIT: '바탕 그림을 여는 중이에요',
  NO_STORE: '매장 없음',
  PICK_STORE: '매장 고르기',
  NEED_STORE: '매장을 골라 주세요',
});
export const missingBgText = (n) => `바탕 그림 ${n}장을 못 받아 그 장은 바탕이 비어요. 그래도 인쇄할까요?`;

const DATE_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
const TIME_FMT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/**
 * 서버 시각 − 이 PC 시각(설치 전 점검 TIME-1). 매장 PC 시계가 틀려도 종이 · [상담]의 날짜가 장부(서버 시계)와 같은 날이 되게 해요.
 * app.js가 로그인 확인 답마다 맞춰요. 답에 시각이 없으면 그대로 두고, 한 번도 못 받았으면 PC 시계예요.
 */
let clockOff = 0;
export function setServerNow(serverMs, gotAt = Date.now()) {
  if (Number.isFinite(serverMs)) clockOff = serverMs - gotAt;
}
/** 서버 시계로 본 지금. 자동 로그아웃 · 30분 지우기처럼 이 PC에서 흐른 시간을 재는 곳은 쓰지 않아요. */
export const nowMs = () => Date.now() + clockOff;
/** 한국 날짜 'YYYY-MM-DD'. */
export const kstDate = (ms = nowMs()) => DATE_FMT.format(new Date(ms));
/** 한국 시각 'HH:MM'. */
export const kstTime = (ms = nowMs()) => TIME_FMT.format(new Date(ms));

/** 인쇄할 때의 견적서·안내장 입력: 날짜는 인쇄하는 때의 한국 날짜예요(창을 연 때가 아니라). */
export const noticeInput = (notice, detail, store, ms = nowMs()) => ({ ...notice, today: kstDate(ms), detail, store });

/** 받아 둔 위치표 {v, tag, kit, fps, bgs}(이 화면 메모리에만). tag는 서버가 준 글 표지(같은 판으로 다시 넣어도 바뀌어요). */
let KIT = null;

/** 받아 둔 위치표를 잊어요(다음 loadKit이 새로 받아요). 위치표를 넣은 뒤에 불러요. */
export function forgetKit() {
  KIT = null;
}

/** 서버가 받는 접수 인쇄 값 크기(약속 1-7, 8KB)와 값 한 칸 글자 수. */
const FORM_MAX_BYTES = 8192;
const FORM_TEXT_MAX = 200;

/** 접수 몸에 붙일 수 있는 크기인가요(넘으면 인쇄 값 없이 접수해요). */
export function formFits(form) {
  return new TextEncoder().encode(JSON.stringify(form)).length <= FORM_MAX_BYTES;
}

/** 값 글을 200자(글자 단위)까지로. 서버가 받지 않는 보이지 않는 글자(붙여 넣은 TAB 등)도 접수 몸처럼 다듬어요(설치 전 점검 PCSLIP-7). */
const clip = (v) => {
  const t = cleanText(String(v == null ? '' : v), true);
  const cs = Array.from(t);
  return cs.length > FORM_TEXT_MAX ? cs.slice(0, FORM_TEXT_MAX).join('') : t;
};
const clipAll = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, clip(v)]));

const errText = (e) => (e && e.status === 0 ? PRINT_MSG.OFFLINE : (e && e.message) || PRINT_MSG.OFFLINE);

/** 위치표: 글 표지가 같으면 받아 둔 것을, 바뀌었으면(같은 판으로 다시 넣은 것도) 새로 받아요. 위치표가 없으면 null. */
export async function loadKit() {
  // 받는 중에 forgetKit이 돌아도 '같아요' 답은 보낸 때의 것으로 받아요(거짓 '읽지 못했어요' 막기).
  const had = KIT;
  let r;
  try {
    r = await api('GET', '/forms/kit' + (had ? '?have=' + encodeURIComponent(had.tag) : ''));
  } catch (e) {
    if (e && e.code === 'forms_no_kit') {
      KIT = null;
      return null;
    }
    throw e;
  }
  if (r && r.same && had && r.tag === had.tag) return had;
  let kit = null;
  try {
    kit = JSON.parse(r.kit_text);
  } catch {
    kit = null;
  }
  if (!kit || checkKit(kit)) throw { status: 200, code: 'bad_kit', message: PRINT_MSG.BAD_KIT };
  KIT = { v: r.v, tag: String(r.tag || ''), kit, fps: r.fps || {}, bgs: r.bgs || {} };
  return KIT;
}

/** 서식지 설정(약속 1-9, `here` 포함). */
export async function loadConf() {
  const c = await api('GET', '/forms/conf');
  return {
    stores: Array.isArray(c && c.stores) ? c.stores : [],
    agencies: (c && c.agencies) || {},
    here: c && c.here != null ? Number(c.here) : null,
  };
}

/** 지금 위치표의 장 확인 줄 → {'<서식>/<장>': 줄}. */
export async function loadChecks() {
  const r = await api('GET', '/forms/checks');
  const out = {};
  for (const row of (r && r.rows) || []) out[row.doc + '/' + row.page] = row;
  return out;
}

const noMeasure = () => 0;

/** 이 값으로 그 서식에서 그려질 장 번호들(장 조건 `if`가 맞는 것). */
function drawnPages(kit, key, form) {
  const doc = kit.docs[key];
  const out = [];
  (doc && Array.isArray(doc.p) ? doc.p : []).forEach((page, i) => {
    if (layout(page, form, { bgs: {}, measure: noMeasure, first: false })) out.push(i);
  });
  return out;
}

/**
 * 이 값으로 고른 서식을 찍은 종이에 있는 판매사 이름. '매장·판매사 찍기'를 껐거나 그 칸이 찍히는 장이 없으면 ''.
 * 이름이 들어가는 값(약속 1-5: seller · sellerPh · wstore)을 비우면 찍히는 글이 달라지는지로 봐요.
 */
export function printedSeller(kit, docs, form) {
  const texts = (f) => JSON.stringify(docs.flatMap((key) => (kit.docs[key] ? kit.docs[key].p : []).map((page) => {
    const lay = layout(page, f, { bgs: {}, measure: noMeasure, first: false });
    return lay && lay.items.map((it) => it.text);
  })));
  const blank = { ...form, vals: { ...form.vals, seller: '', sellerPh: '', wstore: '' } };
  return texts(form) === texts(blank) ? '' : form.vals.seller;
}

/** 인쇄 층: 인쇄 창이 닫히면 비워요(화면에는 늘 숨어 있어요). [자료] 서식지의 시험 인쇄도 써요. */
export function printLayer() {
  let el = document.getElementById('printLayer');
  if (!el) {
    el = h('div', { id: 'printLayer' });
    el.hidden = true;
    document.body.appendChild(el);
  }
  if (!el.dataset.after) {
    el.dataset.after = '1';
    window.addEventListener('afterprint', () => {
      document.documentElement.classList.remove(PRINTING);
      clear(el);
      el.hidden = true;
    });
  }
  return el;
}

/** 로그아웃 때(화면 틀의 wipeScreen): 인쇄를 기다리던 층을 비우고 인쇄 중 표시를 떼요(앞 사람 견적·서식이 남지 않게, 4차 점검 B8-floor-1). */
export function printLayerClear() {
  document.documentElement.classList.remove(PRINTING);
  const el = document.getElementById('printLayer');
  if (!el) return;
  clear(el);
  el.hidden = true;
}

/** 숫자 위치 번호(없으면 null). */
const placeNum = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * 매장 기본값: 바라는 위치 → 설정의 here(오늘 출근한 매장) → 하나뿐인 매장(설정에 있는 것만). 모르면 null이에요: 목록의 첫 매장으로
 * 짐작하면 출근 전 직원 · 매장을 고르기 전 개통실의 종이에 남의 매장 이름 · 전화가 말없이 찍혀요(설치 전 점검 HANDSELL-6).
 */
export function placeOf(conf, want) {
  const known = (id) => conf.stores.some((s) => s.place_id === id);
  const id = [placeNum(want), conf.here, conf.stores.length === 1 ? conf.stores[0].place_id : null].find((x) => x != null && known(x));
  return id === undefined ? null : id;
}

/** 인쇄 창의 매장 고르기: 매장을 모르면 맨 위에 '매장 고르기'(빈 값)가 있어요. 설정에 매장이 없으면 '매장 없음'이에요. */
function storeSelect(id, conf, place) {
  const opts = conf.stores.map((s) => h('option', { value: String(s.place_id), selected: s.place_id === place }, s.name));
  if (!opts.length) opts.push(h('option', { value: '' }, PRINT_MSG.NO_STORE));
  else if (place == null) opts.unshift(h('option', { value: '', selected: true }, PRINT_MSG.PICK_STORE));
  return h('select', { id, name: id, disabled: !conf.stores.length }, opts);
}

/** 매장을 찍을 텐데 아직 고르지 않았나요(고를 매장이 있을 때만). 그동안 [인쇄]를 잠가요. */
export const storeMissing = (conf, storeOn, place) => conf.stores.length > 0 && storeOn && place == null;

/** [인쇄]를 잠근 까닭을 상태 줄에 보이고, 고르면 지워요(그 줄의 다른 글은 건드리지 않아요). */
function storeAsk(status, need) {
  if (need) status.textContent = PRINT_MSG.NEED_STORE;
  else if (status.textContent === PRINT_MSG.NEED_STORE) status.textContent = '';
  status.classList.toggle('ask', need);
}

/** 연령을 넣은 고르기 상태(유선은 연령을 보지 않아요). */
function stAt(st, age, auto) {
  const wired = !!st && st.mode === 'w';
  return { ...st, youth: !wired && age === '청소년', ageAuto: !wired && age === auto ? auto : '' };
}

/**
 * 고른 값으로 formVals 입력과 form(약속 1-7)을 만들어요. o = {base, age, place, storeOn, docs, date, carShort}.
 * 날짜는 o.date(처음 인쇄한 날) → base.date(오늘) 차례이고, 찍는 날짜 칸과 form.date가 같은 날이에요(설계 5-7).
 */
export function buildForm(K, conf, o) {
  const base = o.base || {};
  const store = conf.stores.find((s) => s.place_id === o.place) || null;
  const vin = {
    ...base,
    date: o.date || base.date || kstDate(),
    age: o.age,
    storeOn: o.storeOn,
    who: { ...(base.who || {}), store: storeName(conf, K.kit.store_fmt, o.place), phone: store ? store.phone || '' : '' },
    agencyForm: agencyForm(conf, o.carShort || '', (base.deal && base.deal.agency) || ''),
  };
  const r = formVals(vin);
  // 서버는 값 한 칸을 200자까지 받아요(약속 1-7): 긴 추가 글이 접수를 막지 않게 잘라요(인쇄·다시 인쇄도 같은 값).
  const form = {
    kit_v: K.v, docs: o.docs, age: o.age, store_on: o.storeOn, date: vin.date,
    vals: clipAll(r.vals), c: r.c, n: clipAll(r.n), card_info: clip(r.card_info),
  };
  return { vin, form };
}

/** 인쇄 기억의 서식이 모두 지금 상품의 목록(고른 것 + 추가)에 있나요. */
function docsFit(kit, st, docs) {
  const keys = new Set(listDocs(kit, st).rows.map((row) => row.key));
  return docs.every((k) => keys.has(k));
}

/** 인쇄 기억의 연령: 사람이 고른 것이면 그대로, 저절로 고른 것이면 지금 손님의 것이에요(성인으로 인쇄한 뒤에 미성년자로 바꾼 손님). */
const ageFrom = (mem, auto) => (mem.age && mem.age !== mem.ageAuto ? mem.age : auto);

/** 인쇄 기억에서 사람이 바꾼 서식(뺐거나 '(추가)'를 넣은 것): 열쇠 → 고름. auto = 그때 규칙이 고른 서식. */
function byHand(rows, docs, auto) {
  const out = new Map();
  for (const { key } of rows) if (docs.includes(key) !== auto.includes(key)) out.set(key, docs.includes(key));
  return out;
}

/** 고른 서식의 열쇠들: 사람이 바꾼 것(hand)은 바꾼 대로, 나머지는 규칙대로. */
const keysOf = (rows, hand) => rows.filter((row) => (hand.has(row.key) ? hand.get(row.key) : row.picked)).map((row) => row.key);

/**
 * [접수] 때 지금 값의 인쇄 값(판매 ③ 설계 5-6·5-7).
 * o = {st, base, auto, carShort, place_def(기억이 없을 때 매장), 인쇄 기억: age, ageAuto, place_id, storeOn, docs, docsAuto, date}.
 * 기억한 서식이 지금 상품 목록에 다 있으면 기억(연령·매장·찍기·서식·첫 인쇄 날)을, 없거나 다른 상품 것이면(통신사·유형이
 * 바뀜) 기억을 쓰지 않고 자동 연령 · 기본 매장 · 찍기 · 규칙으로 고른 서식 · 오늘이에요. 인쇄한 뒤에 손님의 연령이 바뀌었으면(사람이
 * 연령을 골랐으면 말고요) 서식도 지금 연령의 규칙으로 다시 골라요(사람이 바꾼 서식은 그대로).
 * 위치표가 없거나 고를 서식이 없으면 null. → {input(formVals 입력), form}
 */
export async function formNow(o) {
  const K = await loadKit();
  if (!K) return null;
  const conf = await loadConf();
  const wired = !!o.st && o.st.mode === 'w';
  const auto = o.auto || '성인';
  const memAge = wired ? '성인' : o.age || auto;
  const mem = Array.isArray(o.docs) && o.docs.length > 0 && docsFit(K.kit, stAt(o.st, memAge, auto), o.docs);
  const age = wired ? '성인' : mem ? ageFrom(o, auto) : auto;
  const { rows } = listDocs(K.kit, stAt(o.st, age, auto));
  const docs = mem && age === memAge ? o.docs : keysOf(rows, mem ? byHand(rows, o.docs, o.docsAuto) : new Map());
  if (!docs.length) return null;
  const b = buildForm(K, conf, {
    base: o.base, age, place: placeOf(conf, mem && o.place_id != null ? o.place_id : o.place_def),
    storeOn: mem ? o.storeOn !== false : true, docs, date: mem ? o.date : '', carShort: o.carShort,
  });
  return { input: b.vin, form: b.form };
}

/**
 * 인쇄 창(설계 5-5). input = {st, head, base, auto: {age, why}, place_id, carShort, mem, notice}.
 * mem(앞 인쇄 기억 {docs, auto, age, ageAuto, place_id, storeOn}, 없으면 null)의 서식이 지금 상품 목록에 다 있으면 그때 고른 것으로 열어요
 * (전체 점검 F3-7, [접수]의 formNow와 같은 규칙). auto는 그때 규칙이 고른 서식, ageAuto는 그때 저절로 고른 연령이에요: 사람이 바꾼 서식(auto와
 * 다른 것) · 연령만 그대로 두고, 나머지는 지금 값의 규칙을 따라요(인쇄 뒤 보험을 넣으면 보험 신청서도 골라져 있게, 설치 전 점검 PCSLIP-X1).
 * base는 formVals에 넣을 값에서 연령·매장(who.store·who.phone)·storeOn·agencyForm을 뺀 것이에요.
 * notice(판매 ③-2 상담 값, notice-vals 입력)가 있으면 서식 목록 아래 견적서·안내장 체크 넷을 보이고 서식지 뒤에 같이 그려요.
 * 인쇄했으면 {docs, auto, age, place_id, storeOn, seller(종이에 찍힌 판매사 이름), input(그때 formVals 입력), form(약속 1-7 모양)}, 닫았으면 null
 * (견적서·안내장만 인쇄했을 때도 null이에요: 서식지 인쇄 기억은 그대로, 설계 5-5-5).
 */
export function openPrint(input) {
  return new Promise((resolve) => {
    let answered = false;
    const dlg = h('dialog', { class: 'fp-dlg', 'aria-label': '서식지 인쇄' });
    const body = h('div', { class: 'fp-body' }, h('p', { class: 'muted' }, '위치표를 불러오는 중이에요'));
    dlg.append(h('h3', { class: 'fp-title' }, '서식지 인쇄'), body);
    const done = (value) => {
      if (answered) return;
      answered = true;
      if (dlg.open) dlg.close();
      dlg.remove();
      resolve(value);
    };
    let busy = false;
    dlg.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      if (!busy) done(null);
    });
    document.body.appendChild(dlg);
    dlg.showModal();
    const closeOnly = (msg, bad) => {
      clear(body).append(
        h('p', { class: bad ? 'notice bad fp-msg' : 'notice fp-msg' }, msg),
        h('div', { class: 'buttons' }, h('button', { type: 'button', on: { click: () => done(null) } }, '닫기')));
    };
    // 견적서·안내장 문구와 단말 상세는 같이 받되, 못 받아도 서식지 인쇄는 그대로예요(판매 ③-2 설계 5-5).
    const nkP = input.notice ? loadNotice().catch(() => 'fail') : Promise.resolve(null);
    const detP = input.notice ? noticeDetail(input.notice) : Promise.resolve(null);
    (async () => {
      let K;
      let conf;
      let checks;
      let nk;
      try {
        K = await loadKit();
        if (!K) return closeOnly(PRINT_MSG.NO_KIT, false);
        [conf, checks, nk] = await Promise.all([loadConf(), loadChecks(), nkP]);
      } catch (e) {
        return closeOnly(errText(e), true);
      }
      if (answered) return;
      fill(K, conf, checks, nk);
    })();

    function fill(K, conf, checks, nk) {
      const wired = input.st && input.st.mode === 'w';
      const auto = (input.auto && input.auto.age) || '성인';
      const mem = input.mem;
      const memAge = wired ? '성인' : (mem && mem.age) || auto;
      const memOk = !!mem && Array.isArray(mem.docs) && mem.docs.length > 0 && docsFit(K.kit, stAt(input.st, memAge, auto), mem.docs);
      let age = wired ? '성인' : memOk ? ageFrom(mem, auto) : auto;
      let place = placeOf(conf, memOk && mem.place_id != null ? mem.place_id : input.place_id);
      let storeOn = memOk ? mem.storeOn !== false : true;
      const manual = memOk ? byHand(listDocs(K.kit, stAt(input.st, age, auto)).rows, mem.docs, mem.auto) : new Map();
      let made = null;
      const today = kstDate();
      const nb = input.notice ? noticeBlock({ ...input.notice, today }, nk, () => redraw()) : null;

      const ageSel = h('select', { id: 'fp-age', name: 'fp-age', disabled: wired },
        ['성인', '청소년'].map((a) => h('option', { value: a, selected: a === age }, a)));
      ageSel.addEventListener('change', () => {
        age = ageSel.value;
        redraw();
      });
      const storeSel = storeSelect('fp-store', conf, place);
      storeSel.addEventListener('change', () => {
        place = placeNum(storeSel.value);
        redraw();
      });
      const onBox = h('input', { id: 'fp-store-on', name: 'fp-store-on', type: 'checkbox', checked: storeOn });
      onBox.addEventListener('change', () => {
        storeOn = onBox.checked;
        redraw();
      });
      const list = h('ul', { class: 'fp-docs' });
      const notes = h('div', { class: 'fp-notes' });
      const status = h('p', { class: 'note fp-status', role: 'status' });
      const closeBtn = h('button', { type: 'button', on: { click: () => { if (!busy) done(null); } } }, '닫기');
      const printBtn = h('button', { type: 'button', class: 'primary', on: { click: go } }, '인쇄');

      clear(body).append(
        h('p', { class: 'fp-head' }, input.head || ''),
        h('div', { class: 'fp-opts' },
          h('label', { class: 'fp-opt', for: 'fp-age' }, '연령', ageSel),
          h('label', { class: 'fp-opt', for: 'fp-store' }, '매장', storeSel),
          h('label', { class: 'fp-opt chk', for: 'fp-store-on' }, onBox, '매장·판매사 찍기')),
        list, notes, ...(nb && nb.el ? [nb.el] : []),
        h('p', { class: 'note fp-tip' }, PRINT_MSG.TIP),
        status,
        h('div', { class: 'buttons' }, closeBtn, printBtn));
      redraw();
      // 다 받은 뒤 커서를 [인쇄]에 둬요(Enter로 바로 인쇄). 매장을 골라야 하면 매장 칸에, 인쇄할 장이 없으면 [닫기]에 둬요.
      (storeMissing(conf, storeOn, place) ? storeSel : printBtn.disabled ? closeBtn : printBtn).focus();

      /** 지금 고른 값으로 고르기 상태 · formVals 입력 · form을 만들어요. */
      function build(keys) {
        const b = buildForm(K, conf, { base: input.base, age, place, storeOn, docs: keys, carShort: input.carShort });
        return { st: stAt(input.st, age, auto), vin: b.vin, form: b.form };
      }

      function redraw() {
        const first = build([]);
        const L = listDocs(K.kit, first.st);
        made = build(keysOf(L.rows, manual));
        let total = 0;
        clear(list);
        for (const row of L.rows) {
          const on = manual.has(row.key) ? manual.get(row.key) : row.picked;
          const pages = drawnPages(K.kit, row.key, made.form);
          if (on) total += pages.length;
          let todo = 0;
          let fix = 0;
          for (const i of pages) {
            const ck = checks[row.key + '/' + i];
            if (!ck) todo += 1;
            else if (ck.state === 'fix') fix += 1;
            else if (ck.state !== 'ok') todo += 1;
          }
          const id = 'fp-doc-' + row.key;
          const box = h('input', { id, name: id, type: 'checkbox', checked: on });
          box.addEventListener('change', () => {
            manual.set(row.key, box.checked);
            redraw();
          });
          const st = [fix ? `고칠 것 ${fix}장` : '', todo ? `확인 전 ${todo}장` : ''].filter(Boolean).join(' · ');
          list.append(h('li', { class: 'fp-doc', 'data-doc': row.key },
            h('label', { class: 'chk', for: id }, box, `${row.name} (${pages.length}장)`),
            row.extra ? h('span', { class: 'fp-add' }, '(추가)') : null,
            st ? h('span', { class: fix ? 'fp-st fix' : 'fp-st' }, st) : null));
        }
        if (!L.rows.length) list.append(h('li', { class: 'fp-doc muted' }, '이 상품에 맞는 서식지가 위치표에 없어요'));
        clear(notes);
        for (const n of L.notes) notes.append(h('p', { class: 'notice fp-note' }, n));
        total += nb ? nb.count() : 0;
        const need = storeMissing(conf, storeOn, place);
        printBtn.textContent = `인쇄 (${total}장)`;
        printBtn.disabled = busy || total === 0 || need;
        storeAsk(status, need);
      }

      /** 바탕 그림을 여는 동안 고르기를 잠가요(인쇄되는 종이와 인쇄 기억이 갈라지지 않게, 전체 점검 F3-5). */
      function lockOpts(on) {
        ageSel.disabled = on || wired;
        storeSel.disabled = on || !conf.stores.length;
        onBox.disabled = on;
        for (const b of list.querySelectorAll('input[type=checkbox]')) b.disabled = on;
        if (nb) nb.lock(on);
      }

      async function go() {
        if (busy || !made) return;
        const docs = made.form.docs;
        const eps = nb ? nb.keys() : [];
        if (!docs.length && !eps.length) return;
        // 누른 때의 값을 찍어 둬요: 인쇄되는 것도, 돌려주는 기억도 이것이에요.
        const snap = {
          docs, auto: pickDocs(K.kit, made.st), age, place_id: place, storeOn, seller: printedSeller(K.kit, docs, made.form),
          input: made.vin, form: made.form,
        };
        const layer = printLayer();
        clear(layer);
        busy = true;
        printBtn.disabled = true;
        closeBtn.disabled = true;
        lockOpts(true);
        status.textContent = PRINT_MSG.WAIT;
        let res = 'cancelled';
        let failMsg = '';
        try {
          if (docs.length) drawPages(layer, K.kit, docs, snap.form, { bgs: K.bgs, checks });
          const ep = eps.length ? await noticeAfter(layer, eps, snap) : { over: [], failed: false };
          // 안내장을 못 그리면 서식지만 인쇄할지 물어요(안내장만 고른 인쇄는 멈춰요). 못 그린 글은 창 안 상태 줄에 남겨요.
          if (ep.failed) failMsg = EP_MSG.DRAW_FAIL;
          // 기다리는 사이 로그아웃으로 창이 치워졌으면(wipeScreen) 로그인 화면 위에 묻거나 인쇄하지 않아요(4차 점검 B8-floor-1).
          const alive = () => dlg.isConnected;
          let ok = alive() && (!ep.failed || (docs.length > 0 && (await askYes(EP_MSG.FORMS_ONLY))));
          if (ok && ep.over.length) ok = await askYes(overText(ep.over));
          if (ok) res = await printNow(layer, (n) => askYes(missingBgText(n)), undefined, alive);
        } finally {
          busy = false;
          closeBtn.disabled = false;
          lockOpts(false);
          status.textContent = '';
        }
        if (res !== 'printed') {
          clear(layer);
          redraw();
          status.textContent = failMsg;
          return;
        }
        done(docs.length ? snap : null);
      }

      /** 서식지 뒤에 견적서·안내장을 그려요(매장·판매사는 서식지와 같은 값, 날짜는 인쇄한 날). → {over, failed} */
      async function noticeAfter(layer, keys, snap) {
        const det = await detP;
        const who = snap.input.who || {};
        const store = { name: who.store || '', phone: who.phone || '', seller: who.seller || '', on: snap.storeOn };
        return guardNotice(layer, (root) => drawNotice(root, noticeModel(noticeInput(input.notice, det, store), nk.kit, keys)).over);
      }
    }
  });
}

const NO_CONF = Object.freeze({ stores: [], agencies: {}, here: null });

/**
 * [견적서·안내장] 창(판매 ③-2 설계 5-5-2): 체크 넷 + 매장 + 매장·판매사 찍기 + 인쇄. 위치표가 없어도 돼요(있으면 매장
 * 이름 꼴만 빌려요). input = {head, notice(상담 값, notice-vals 입력), place_id, seller}.
 * 서식지 인쇄 기억은 건드리지 않아요. → 인쇄했으면 'printed', 닫았으면 null
 */
export function openNotice(input) {
  return new Promise((resolve) => {
    let answered = false;
    const dlg = h('dialog', { class: 'ep-dlg', 'aria-label': '견적서·안내장' });
    const body = h('div', { class: 'fp-body' }, h('p', { class: 'muted' }, '안내장 문구를 불러오는 중이에요'));
    dlg.append(h('h3', { class: 'fp-title' }, '견적서·안내장'), body);
    const done = (value) => {
      if (answered) return;
      answered = true;
      if (dlg.open) dlg.close();
      dlg.remove();
      resolve(value);
    };
    let busy = false;
    dlg.addEventListener('cancel', (ev) => {
      ev.preventDefault();
      if (!busy) done(null);
    });
    document.body.appendChild(dlg);
    dlg.showModal();
    const closeOnly = (msg, bad) => {
      clear(body).append(
        h('p', { class: bad ? 'notice bad fp-msg' : 'notice fp-msg' }, msg),
        h('div', { class: 'buttons' }, h('button', { type: 'button', on: { click: () => done(null) } }, '닫기')));
    };
    const detP = noticeDetail(input.notice);
    (async () => {
      let nk;
      let conf;
      let K;
      try {
        [nk, conf, K] = await Promise.all([loadNotice(), loadConf().catch(() => NO_CONF), loadKit().catch(() => null)]);
      } catch (e) {
        return closeOnly(errText(e), true);
      }
      if (answered) return;
      if (!nk) return closeOnly(EP_MSG.NONE, false);
      fill(nk, conf, K);
    })();

    function fill(nk, conf, K) {
      const nin = { ...input.notice, today: kstDate() };
      let place = placeOf(conf, input.place_id);
      let storeOn = true;
      const storeSel = storeSelect('ep-store', conf, place);
      storeSel.addEventListener('change', () => {
        place = placeNum(storeSel.value);
        redraw();
      });
      const onBox = h('input', { id: 'ep-store-on', name: 'ep-store-on', type: 'checkbox', checked: storeOn });
      onBox.addEventListener('change', () => {
        storeOn = onBox.checked;
        redraw();
      });
      const nb = noticeBlock(nin, nk, () => redraw());
      const status = h('p', { class: 'note fp-status', role: 'status' });
      const closeBtn = h('button', { type: 'button', on: { click: () => { if (!busy) done(null); } } }, '닫기');
      const printBtn = h('button', { type: 'button', class: 'primary', on: { click: go } }, '인쇄');
      clear(body).append(
        h('p', { class: 'fp-head' }, input.head || ''),
        h('div', { class: 'fp-opts' },
          h('label', { class: 'fp-opt', for: 'ep-store' }, '매장', storeSel),
          h('label', { class: 'fp-opt chk', for: 'ep-store-on' }, onBox, '매장·판매사 찍기')),
        nb.el || h('p', { class: 'note fp-ep-none' }, EP_MSG.NOTHING),
        h('p', { class: 'note fp-tip' }, PRINT_MSG.TIP),
        status,
        h('div', { class: 'buttons' }, closeBtn, printBtn));
      redraw();
      // 다 받은 뒤 커서를 [인쇄]에 둬요(Enter로 바로 인쇄). 매장을 골라야 하면 매장 칸에, 인쇄할 장이 없으면 [닫기]에 둬요.
      (storeMissing(conf, storeOn, place) ? storeSel : printBtn.disabled ? closeBtn : printBtn).focus();

      function redraw() {
        const n = nb.count();
        const need = storeMissing(conf, storeOn, place);
        printBtn.textContent = `인쇄 (${n}장)`;
        printBtn.disabled = busy || n === 0 || need;
        storeAsk(status, need);
      }

      function lock(on) {
        storeSel.disabled = on || !conf.stores.length;
        onBox.disabled = on;
        nb.lock(on);
      }

      async function go() {
        const keys = nb.keys();
        if (busy || !keys.length) return;
        busy = true;
        printBtn.disabled = true;
        closeBtn.disabled = true;
        lock(true);
        status.textContent = EP_MSG.WAIT;
        const layer = printLayer();
        clear(layer);
        let res = 'cancelled';
        let failMsg = '';
        try {
          const det = await detP;
          const s = conf.stores.find((x) => x.place_id === place) || null;
          const name = s ? storeName(conf, K ? K.kit.store_fmt : '', place) || s.name || '' : '';
          const store = { name, phone: s ? s.phone || '' : '', seller: input.seller || '', on: storeOn };
          const ep = guardNotice(layer, (root) => drawNotice(root, noticeModel(noticeInput(input.notice, det, store), nk.kit, keys)).over);
          // 못 그리면 인쇄하지 않고 창 안 상태 줄에 알려요(모달 뒤 토스트는 흐리게 보여요).
          // 기다리는 사이 로그아웃으로 창이 치워졌으면(wipeScreen) 로그인 화면 위에 묻거나 인쇄하지 않아요(4차 점검 B8-floor-1).
          const alive = () => dlg.isConnected;
          if (ep.failed) failMsg = EP_MSG.DRAW_FAIL;
          else if (alive() && (!ep.over.length || (await askYes(overText(ep.over))))) res = await printNow(layer, (n) => askYes(missingBgText(n)), undefined, alive);
        } finally {
          busy = false;
          closeBtn.disabled = false;
          lock(false);
          status.textContent = '';
        }
        if (res !== 'printed') {
          clear(layer);
          redraw();
          status.textContent = failMsg;
          return;
        }
        done('printed');
      }
    }
  });
}

/** 다시 인쇄 글(판매 ③ 설계 5-7, 약속 3장 forms_no_form과 같은 글). */
export const REPRINT_MSG = Object.freeze({
  NO_FORM: '이 접수는 다시 인쇄할 값이 없어요. 상담 화면에서 인쇄해 주세요',
  NONE_LEFT: '지금 위치표에 이 접수의 서식이 없어요',
});
export const goneText = (n) => `지금 위치표에 없는 서식 ${n}개는 빠져요`;
/** 빠지는 서식이 있을 때 인쇄 전에 묻는 글. */
export const goneAskText = (n) => `${goneText(n)}. 그래도 인쇄할까요?`;

/** 접수 때 서식 목록 중 지금 위치표에 있는 것(차례 그대로)과 빠진 수. → {keys, gone} */
export function reprintDocs(kit, docs) {
  const all = Array.isArray(docs) ? docs.map(String) : [];
  const has = (k) => !!kit && !!kit.docs && Object.prototype.hasOwnProperty.call(kit.docs, k);
  const keys = all.filter(has);
  return { keys, gone: all.length - keys.length };
}

/**
 * 접수 뒤 다시 인쇄(설계 5-7): 접수에 붙은 인쇄 값(form, 약속 1-7) 그대로 지금 위치표로 그려 인쇄해요.
 * 서식은 form.docs 중 지금 위치표에 있는 것만이고, 빠진 것이 있으면 인쇄 전에 물어요([아니요]면 인쇄하지 않아요).
 * say(글) = 알림을 보일 곳(기본은 토스트). 접수 상세 창은 창 안 글 줄에 쓰는 함수를 줘요(모달 뒤 토스트는 가려져요).
 * alive()가 거짓이면(받거나 기다리는 사이 로그아웃함) 그리지도 인쇄하지도 않아요(4차 점검 B8-floor-1).
 * → 'printed' | 'cancelled' | null(위치표가 없거나 그릴 장이 없음, say로 알려요)
 */
export async function reprint(form, say = toast, alive = () => true) {
  let K;
  let checks;
  try {
    K = await loadKit();
    if (!K) {
      say(PRINT_MSG.NO_KIT);
      return null;
    }
    checks = await loadChecks();
  } catch (e) {
    say(errText(e));
    return null;
  }
  if (!alive()) return 'cancelled';
  const { keys, gone } = reprintDocs(K.kit, form && form.docs);
  const layer = printLayer();
  const drawn = keys.length ? drawPages(layer, K.kit, keys, form, { bgs: K.bgs, checks }) : { pages: 0 };
  if (!drawn.pages) {
    clear(layer);
    say(REPRINT_MSG.NONE_LEFT);
    return null;
  }
  // 빠지는 서식이 있으면 인쇄 전에 물어요(4초 토스트는 인쇄 미리 보기에 가려서 모르고 덜 뽑아요).
  if (gone && !(await askYes(goneAskText(gone)))) {
    clear(layer);
    return 'cancelled';
  }
  const res = await printNow(layer, (n) => askYes(missingBgText(n)), undefined, alive);
  if (res === 'printed') return 'printed';
  clear(layer);
  return 'cancelled';
}
