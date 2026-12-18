// 판매 ③ 서식지 인쇄 창(설계 5-5). 위치표·설정·장 확인은 서버에서 받고, 고른 서식을 #printLayer에 그린 뒤
// window.print()로 인쇄해요(새 창 없음). DOM은 h와 CSSOM으로만 만들어요. 손님 값은 받지도 찍지도 않아요.
import { h, clear, askYes } from './dom.js';
import { api } from './api.js';
import { checkKit, listDocs, storeName, agencyForm } from './forms-kit.js';
import { formVals } from './forms-vals.js';
import { layout, drawPages, printNow } from './forms-draw.js';

export const PRINT_MSG = Object.freeze({
  NO_KIT: '서식지 위치표가 아직 없어요. 관리자가 [자료] → [서식지]에서 넣어 주세요',
  BAD_KIT: '위치표를 읽지 못했어요. 관리자가 [자료] → [서식지]에서 다시 넣어 주세요',
  OFFLINE: '서버에 연결된 뒤 인쇄할 수 있어요',
  TIP: '인쇄 창에서 배율은 기본(100%), 여백은 없음으로 해 주세요',
  WAIT: '바탕 그림을 여는 중이에요',
  NO_STORE: '매장 없음',
});
export const missingBgText = (n) => `바탕 그림 ${n}장을 못 받아 그 장은 바탕이 비어요. 그래도 인쇄할까요?`;

const DATE_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });
const TIME_FMT = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** 한국 날짜 'YYYY-MM-DD'. */
export const kstDate = (ms = Date.now()) => DATE_FMT.format(new Date(ms));
/** 한국 시각 'HH:MM'. */
export const kstTime = (ms = Date.now()) => TIME_FMT.format(new Date(ms));

/** 받아 둔 위치표 {v, kit, fps, bgs}(이 화면 메모리에만). */
let KIT = null;

const errText = (e) => (e && e.status === 0 ? PRINT_MSG.OFFLINE : (e && e.message) || PRINT_MSG.OFFLINE);

/** 위치표: 판이 같으면 받아 둔 것을, 바뀌었으면 새로 받아요. 위치표가 없으면 null. */
export async function loadKit() {
  let r;
  try {
    r = await api('GET', '/forms/kit' + (KIT ? '?have=' + encodeURIComponent(KIT.v) : ''));
  } catch (e) {
    if (e && e.code === 'forms_no_kit') {
      KIT = null;
      return null;
    }
    throw e;
  }
  if (r && r.same && KIT && r.v === KIT.v) return KIT;
  let kit = null;
  try {
    kit = JSON.parse(r.kit_text);
  } catch {
    kit = null;
  }
  if (!kit || checkKit(kit)) throw { status: 200, code: 'bad_kit', message: PRINT_MSG.BAD_KIT };
  KIT = { v: r.v, kit, fps: r.fps || {}, bgs: r.bgs || {} };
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

/** 인쇄 층: 인쇄 창이 닫히면 비워요(화면에는 늘 숨어 있어요). */
function printLayer() {
  let el = document.getElementById('printLayer');
  if (!el) {
    el = h('div', { id: 'printLayer' });
    el.hidden = true;
    document.body.appendChild(el);
  }
  if (!el.dataset.after) {
    el.dataset.after = '1';
    window.addEventListener('afterprint', () => {
      clear(el);
      el.hidden = true;
    });
  }
  return el;
}

/** 숫자 위치 번호(없으면 null). */
const placeNum = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * 인쇄 창(설계 5-5). input = {st, head, base, auto: {age, why}, place_id, carShort}.
 * base는 formVals에 넣을 값에서 연령·매장(who.store·who.phone)·storeOn·agencyForm을 뺀 것이에요.
 * 인쇄했으면 {docs, age, place_id, storeOn, input(그때 formVals 입력), form(약속 1-7 모양)}, 닫았으면 null.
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
    (async () => {
      let K;
      let conf;
      let checks;
      try {
        K = await loadKit();
        if (!K) return closeOnly(PRINT_MSG.NO_KIT, false);
        [conf, checks] = await Promise.all([loadConf(), loadChecks()]);
      } catch (e) {
        return closeOnly(errText(e), true);
      }
      if (answered) return;
      fill(K, conf, checks);
    })();

    function fill(K, conf, checks) {
      const wired = input.st && input.st.mode === 'w';
      const auto = (input.auto && input.auto.age) || '성인';
      let age = wired ? '성인' : auto;
      const known = (id) => conf.stores.some((s) => s.place_id === id);
      let place = [placeNum(input.place_id), conf.here, conf.stores.length ? conf.stores[0].place_id : null]
        .find((id) => id != null && known(id));
      if (place === undefined) place = null;
      let storeOn = true;
      const manual = new Map();
      let made = null;

      const ageSel = h('select', { id: 'fp-age', name: 'fp-age', disabled: wired },
        ['성인', '청소년'].map((a) => h('option', { value: a, selected: a === age }, a)));
      ageSel.addEventListener('change', () => {
        age = ageSel.value;
        redraw();
      });
      const storeSel = h('select', { id: 'fp-store', name: 'fp-store', disabled: !conf.stores.length },
        conf.stores.length
          ? conf.stores.map((s) => h('option', { value: String(s.place_id), selected: s.place_id === place }, s.name))
          : [h('option', { value: '' }, PRINT_MSG.NO_STORE)]);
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
        list, notes,
        h('p', { class: 'note fp-tip' }, PRINT_MSG.TIP),
        status,
        h('div', { class: 'buttons' }, closeBtn, printBtn));
      redraw();

      /** 지금 고른 값으로 formVals 입력과 form을 만들어요. */
      function build(keys) {
        const st = { ...input.st, youth: !wired && age === '청소년', ageAuto: !wired && age === auto ? auto : '' };
        const store = conf.stores.find((s) => s.place_id === place) || null;
        const base = input.base || {};
        const vin = {
          ...base,
          age,
          storeOn,
          who: { ...(base.who || {}), store: storeName(conf, K.kit.store_fmt, place), phone: store ? store.phone || '' : '' },
          agencyForm: agencyForm(conf, input.carShort || '', (base.deal && base.deal.agency) || ''),
        };
        const r = formVals(vin);
        const form = {
          kit_v: K.v, docs: keys, age, store_on: storeOn, date: vin.date || kstDate(),
          vals: r.vals, c: r.c, n: r.n, card_info: r.card_info,
        };
        return { st, vin, form };
      }

      function redraw() {
        const first = build([]);
        const L = listDocs(K.kit, first.st);
        const keys = L.rows.filter((row) => (manual.has(row.key) ? manual.get(row.key) : row.picked)).map((row) => row.key);
        made = build(keys);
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
        printBtn.textContent = `인쇄 (${total}장)`;
        printBtn.disabled = busy || total === 0;
      }

      async function go() {
        if (busy || !made || !made.form.docs.length) return;
        const keys = made.form.docs;
        const layer = printLayer();
        drawPages(layer, K.kit, keys, made.form, { bgs: K.bgs, checks });
        busy = true;
        printBtn.disabled = true;
        closeBtn.disabled = true;
        status.textContent = PRINT_MSG.WAIT;
        let res;
        try {
          res = await printNow(layer, (n) => askYes(missingBgText(n)));
        } finally {
          busy = false;
          closeBtn.disabled = false;
          status.textContent = '';
        }
        if (res !== 'printed') {
          clear(layer);
          redraw();
          return;
        }
        done({ docs: keys, age, place_id: place, storeOn, input: made.vin, form: made.form });
      }
    }
  });
}
