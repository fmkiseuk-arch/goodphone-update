// 재고조사(설계 8장): 위치·거래처를 고르고 여러 번 이어 찍은 뒤 [끝내기]하면 서버가 기록과 비교해요. 재고를 저절로 고치지 않아요.
// 조사 초안(inv_stocktake_*)은 찍다가 앱이 꺼져도 이어요. 결과 글은 Rust(stocktake_lines)가 만들어요. 글은 늘 textContent로만 넣어요.
import { call, scanner } from './api.js';
import { $, confirmOnce, confirmTwice, fill, h, say, show } from './dom.js';
import { openAct } from './act.js';
import { askPerson } from './login.js';

const gp0 = () => window.gp0;
const PERSON_TEXT = '재고조사를 끝낼 사람의 이름과 비밀번호를 넣어 주세요';

let app = null;
/** 하던 조사 `{stocktake_id, place_id, supplier_id, started_at, units}` 또는 null. */
let draft = null;
let busy = false;

/** 초안에 맞춰 찍은 수·단추·고르기를 바꿔요(조사 중에는 위치·거래처를 못 바꿔요). */
function renderDraft() {
  const has = !!draft;
  const place = $('stocktake-place');
  const supplier = $('stocktake-supplier');
  place.disabled = has;
  supplier.disabled = has;
  if (has) {
    place.value = String(draft.place_id);
    supplier.value = draft.supplier_id == null ? '' : String(draft.supplier_id);
  }
  const n = has ? (draft.units || []).length : 0;
  const count = $('stocktake-count');
  count.textContent = has ? `찍은 수 ${n}` : '';
  count.hidden = !has;
  $('btn-stocktake-scan').textContent = n ? '더 찍기' : '찍기';
  $('btn-stocktake-finish').hidden = !has;
  $('btn-stocktake-drop').hidden = !has;
}

/** 위치(기본: 근무 매장)·거래처(`전체` + 목록) 고르기를 채워요. */
async function fillSelects() {
  let lists = null;
  try {
    lists = await call('inv_lists');
  } catch (e) {
    say($('stocktake-msg'), `위치 목록을 받지 못했어요: ${e.message}`);
  }
  const places = (lists && lists.places) || [];
  const suppliers = (lists && lists.suppliers) || [];
  fill($('stocktake-place'), places.map((p) => h('option', { value: String(p.place_id) }, p.name)));
  fill($('stocktake-supplier'), h('option', { value: '' }, '전체'), suppliers.map((s) => h('option', { value: String(s.supplier_id) }, s.name)));
  const me = app.status && app.status.me;
  const here = (me && me.work && me.work.place_id) || (me && me.default_place_id);
  if (here != null && places.some((p) => p.place_id === here)) $('stocktake-place').value = String(here);
}

/** 결과 글: 머리 · 셈 · 확인 대기 · 바뀐 폰(⚠) · 묶음마다 줄. 남는 것에는 [남는 것 처리]([찍어서 처리]로 그 번호만). */
function renderResult(r) {
  const out = $('stocktake-result');
  if (!r) {
    fill(out);
    return;
  }
  fill(out,
    r.head ? h('h2', {}, r.head) : null,
    h('p', { class: 'work-line' }, r.counts || ''),
    r.pending ? h('p', { class: 'small' }, r.pending) : null,
    r.changed ? h('p', { class: 'notice' }, h('span', { 'aria-hidden': 'true' }, '⚠ '), r.changed) : null,
    (r.groups || []).map((g) => h('article', { class: 'card row-card stocktake-group', 'data-kind': g.kind || '' },
      h('div', { class: 'title' }, g.title || ''),
      g.note ? h('div', { class: 'small muted' }, g.note) : null,
      h('ul', { class: 'small' }, (g.lines || []).map((l) => h('li', {}, l))),
      g.kind === 'extra' && (g.numbers || []).length
        ? h('button', { onclick: () => openAct({ units: g.numbers }) }, '남는 것 처리')
        : null)));
}

/** 한 번 찍기: 표시 → 카메라 → 조사 초안에 붙이기 → 받았다고 알리기. */
async function scanRound() {
  await call('inv_stocktake_begin_scan');
  let s;
  try {
    s = await scanner('scan_live');
  } catch (e) {
    await call('inv_stocktake_attach', { scan: { phones: [] } }).catch(() => {});
    throw e;
  }
  try {
    draft = await call('inv_stocktake_attach', { scan: s });
  } catch (e) {
    // 2,000대가 넘거나 조사가 없으면 다시 붙여도 안 돼요: 결과는 치워요.
    if (e.code === 'too_many' || e.code === 'no_stocktake') gp0().ack(s.ack);
    throw e;
  }
  gp0().ack(s.ack);
}

/** [찍기]/[더 찍기]: 조사가 없으면 고른 위치·거래처로 새로 만들고 찍어요. */
async function scan() {
  if (busy) return;
  busy = true;
  const msg = $('stocktake-msg');
  say(msg, '');
  fill($('stocktake-result'));
  try {
    if (!draft) {
      const place = Number($('stocktake-place').value);
      if (!place) {
        say(msg, '위치를 골라 주세요');
        return;
      }
      const sv = $('stocktake-supplier').value;
      draft = await call('inv_stocktake_new', { placeId: place, supplierId: sv ? Number(sv) : null });
      renderDraft();
    }
    await scanRound();
  } catch (e) {
    if (e.code === 'stocktake_exists') draft = await call('inv_stocktake_get').catch(() => draft);
    say(msg, e.message);
  } finally {
    busy = false;
    renderDraft();
  }
}

/** [끝내기]: 한 번 묻고(공용 폰은 이름·비밀번호도) 보내요. 못 보내면 초안은 그대로예요. */
async function finish() {
  if (busy || !draft) return;
  const msg = $('stocktake-msg');
  const n = (draft.units || []).length;
  if (!n) {
    say(msg, '찍은 폰이 없어요');
    return;
  }
  say(msg, '');
  if (!(await confirmOnce(`찍은 ${n}대로 재고조사를 끝낼까요?`))) return;
  const me = app.status && app.status.me;
  if (me && me.device && me.device.shared && !(await askPerson(draft.stocktake_id, PERSON_TEXT))) return;
  busy = true;
  say(msg, '기록과 비교하는 중이에요…', 'wait');
  try {
    const r = await call('inv_stocktake_finish');
    draft = null;
    say(msg, '');
    renderResult(r);
  } catch (e) {
    say(msg, e.message);
  } finally {
    busy = false;
    renderDraft();
  }
}

/** [버리기]: 두 번 묻고 조사 초안을 지워요(서버에는 아무것도 가지 않았어요). */
async function drop() {
  if (busy || !draft) return;
  if (!(await confirmTwice('하던 재고조사를 버릴까요? 찍은 번호가 지워져요.'))) return;
  try {
    await call('inv_stocktake_drop');
    draft = null;
    say($('stocktake-msg'), '');
  } catch (e) {
    say($('stocktake-msg'), e.message);
  }
  renderDraft();
}

/** 재고조사 화면을 열어요: 하던 조사가 있으면 그대로, 없으면 지난 결과를 보여요. */
export async function openStocktake() {
  show('inv-stocktake');
  say($('stocktake-msg'), '');
  fill($('stocktake-result'));
  await fillSelects();
  try {
    draft = await call('inv_stocktake_get');
  } catch (e) {
    draft = null;
    say($('stocktake-msg'), e.message);
  }
  renderDraft();
  if (!draft) renderResult(await call('inv_stocktake_last').catch(() => null));
}

/**
 * 켤 때 재고조사를 찍다가 앱이 꺼졌으면(status.scan_for == 'stocktake'): 남은 결과를 조사 초안에 붙이고 받았다고 알려요.
 * 돌려주는 것은 그 화면을 여는 일이에요(로그인이 먼저 필요하면 로그인 뒤에).
 */
export async function resumeStocktakeScan() {
  let pending = null;
  try {
    pending = await scanner('pending_result');
  } catch {
    pending = null;
  }
  const live = pending && pending.live;
  let err = null;
  try {
    await call('inv_stocktake_attach', { scan: live || { phones: [] } });
    if (live) gp0().ack(live.ack);
  } catch (e) {
    err = e;
    if (live && (e.code === 'too_many' || e.code === 'no_stocktake')) gp0().ack(live.ack);
  }
  return async () => {
    await openStocktake();
    if (err) say($('stocktake-msg'), err.message);
  };
}

export function initStocktake(a) {
  app = a;
  $('btn-stocktake-scan').addEventListener('click', scan);
  $('btn-stocktake-finish').addEventListener('click', finish);
  $('btn-stocktake-drop').addEventListener('click', drop);
}
