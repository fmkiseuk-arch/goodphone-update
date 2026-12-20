// 재고조사(설계 8장): 위치·거래처를 고르고 여러 번 이어 찍은 뒤 [끝내기]하면 서버가 기록과 비교해요. 재고를 저절로 고치지 않아요.
// 조사 초안(inv_stocktake_*)은 찍다가 앱이 꺼져도 이어요. 결과 글은 Rust(stocktake_lines)가 만들어요. 글은 늘 textContent로만 넣어요.
// 화면 U4: 찍은 목록을 모델별로 보이고 번호마다 [빼기], 찍을 때마다 새로·이미 찍음, 없는 것은 모델 차례,
// 끝낸 뒤 [없는 것 다시 찾기](찾음·아직 표시)와 [찾은 것 알리기](공용 폰은 조사 번호로 이름을 받고 다시 보내요).
import { call, lostScan, scanner } from './api.js';
import { $, choose, confirmOnce, confirmTwice, fill, h, say, show, showing } from './dom.js';
import { openAct } from './act.js';
import { askPerson } from './login.js';
import { byModel, missingSorted, openCount, roundText } from './app-extra.js';

const gp0 = () => window.gp0;
const PERSON_TEXT = '재고조사를 끝낼 사람의 이름과 비밀번호를 넣어 주세요';
const FOUND_PERSON_TEXT = '찾은 폰을 알릴 사람의 이름과 비밀번호를 넣어 주세요';

let app = null;
/** 하던 조사 `{stocktake_id, place_id, supplier_id, started_at, units:[{brand, number, name?, manual?}]}` 또는 null. */
let draft = null;
let busy = false;
/** 마지막 찍기의 `{added, dup}`(조사가 없으면 null). */
let round = null;
/** 결과의 없는 것 줄(모델 차례) `[{line, unit:{brand, number}}]`: 다시 찾기 표시를 붙여요. */
let missing = [];

const sameUnit = (a, b) => !!a && !!b && a.brand === b.brand && String(a.number).trim().toUpperCase() === String(b.number).trim().toUpperCase();
/** 찍기 결과의 번호 수(같은 번호는 한 번). */
const scannedCount = (s) => new Set((s.phones || []).filter((p) => p.number).map((p) => `${p.brand}|${String(p.number).trim().toUpperCase()}`)).size;

/** 찍은 목록: 모델별 묶음(3대까지는 펼쳐 둬요), 번호마다 [빼기]. 박스를 찍지 않고 손으로 치거나 고친 번호(`manual`)에는 '손입력'. */
function renderList() {
  const units = draft ? draft.units || [] : [];
  fill($('stocktake-list'), byModel(units).map((g) => h('details', { class: 'card stocktake-model', open: openCount(g.units.length) ? '' : null },
    h('summary', { class: 'title' }, g.name, ' ', h('span', { class: 'model-count' }, String(g.units.length))),
    h('ul', { class: 'stocktake-units' }, g.units.map((u) => h('li', {},
      h('span', { class: 'num' }, u.number),
      u.manual ? h('span', { class: 'typed-mark' }, '손입력') : null,
      h('button', { class: 'link', onclick: () => removeUnit(u) }, '빼기')))))));
}

/** 초안에 맞춰 찍은 수·단추·고르기를 바꿔요(조사 중에도 위치·거래처를 다시 고를 수 있어요: setPlace). */
function renderDraft() {
  const has = !!draft;
  const place = $('stocktake-place');
  const supplier = $('stocktake-supplier');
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
  if (!has) round = null;
  const r = $('stocktake-round');
  r.textContent = round ? roundText(round) : '';
  r.hidden = !round;
  renderList();
}

/** [빼기]: 잘못 찍은 번호 하나를 조사 초안에서 빼요. */
async function removeUnit(u) {
  if (busy || !draft) return;
  busy = true;
  const msg = $('stocktake-msg');
  try {
    draft = await call('inv_stocktake_remove', { brand: u.brand, number: u.number });
    say(msg, `뺐어요: ${u.number}`, '');
  } catch (e) {
    if (e.code === 'no_stocktake') draft = null;
    say(msg, e.message);
  } finally {
    busy = false;
    renderDraft();
  }
}

/**
 * 조사 중에 위치·거래처를 다시 골랐어요: 초안의 그 두 칸만 바꿔요(찍은 번호·조사 번호는 그대로). 서버는 [끝내기] 때만 위치를 읽어요.
 * 못 바꿨으면 고르기를 초안 값으로 되돌려요. 조사를 시작하기 전에는 [찍기] 때 고른 값을 읽어요.
 */
async function setPlace() {
  if (!draft) return;
  const msg = $('stocktake-msg');
  const place = Number($('stocktake-place').value);
  const sv = $('stocktake-supplier').value;
  if (busy || !place) {
    say(msg, place ? '잠시 뒤에 다시 골라 주세요' : '위치를 골라 주세요');
    renderDraft();
    return;
  }
  busy = true;
  try {
    draft = await call('inv_stocktake_set_place', { placeId: place, supplierId: sv ? Number(sv) : null });
    say(msg, '위치·거래처를 바꿨어요. 찍은 번호는 그대로예요', '');
  } catch (e) {
    if (e.code === 'no_stocktake') draft = null;
    say(msg, e.message);
  } finally {
    busy = false;
    renderDraft();
  }
}

/** 위치(기본: 근무 매장, 모르면 '위치를 골라 주세요')·거래처(`전체` + 목록) 고르기를 채워요. */
async function fillSelects() {
  let lists = null;
  try {
    lists = await call('inv_lists');
  } catch (e) {
    say($('stocktake-msg'), `위치 목록을 받지 못했어요: ${e.message}`);
  }
  const places = (lists && lists.places) || [];
  const suppliers = (lists && lists.suppliers) || [];
  const me = app.status && app.status.me;
  const here = (me && me.work && me.work.place_id) || (me && me.default_place_id);
  const known = here != null && places.some((p) => p.place_id === here);
  // 근무 매장도 소속 매장도 모르면 목록의 첫 매장을 저절로 고르지 않아요: 빈 칸을 두고 고르게 해요.
  fill($('stocktake-place'), known ? null : h('option', { value: '' }, '위치를 골라 주세요'),
    places.map((p) => h('option', { value: String(p.place_id) }, p.name)));
  fill($('stocktake-supplier'), h('option', { value: '' }, '전체'), suppliers.map((s) => h('option', { value: String(s.supplier_id) }, s.name)));
  $('stocktake-place').value = known ? String(here) : '';
}

/** 없는 것 묶음: 줄은 모델 차례, 그 아래 [없는 것 다시 찾기]·[찾은 것 알리기]·알림 글. */
function missingGroup(g) {
  const lines = g.lines || [];
  const numbers = g.numbers || [];
  missing = missingSorted(lines).map((line) => ({ line, unit: numbers[lines.indexOf(line)] || null }));
  return h('article', { class: 'card row-card stocktake-group', 'data-kind': 'missing' },
    h('div', { class: 'title' }, g.title || ''),
    g.note ? h('div', { class: 'small muted' }, g.note) : null,
    h('ul', { id: 'refind-list', class: 'small' }, missing.map((m) => h('li', {}, h('span', { class: 'refind-line' }, m.line)))),
    h('div', { class: 'row-buttons' },
      h('button', { id: 'btn-refind', onclick: refind }, '없는 것 다시 찾기'),
      h('button', { id: 'btn-found-send', class: 'primary', hidden: true, onclick: foundSend }, '찾은 것 알리기')),
    h('p', { id: 'refind-msg', class: 'small', hidden: true }));
}

/** 결과 글: 머리 · 셈 · 확인 대기 · 바뀐 폰(⚠) · 묶음마다 줄. 남는 것에는 [남는 것 처리]([찍어서 처리]로 그 번호만). */
function renderResult(r) {
  const out = $('stocktake-result');
  missing = [];
  if (!r) {
    fill(out);
    return;
  }
  fill(out,
    r.head ? h('h2', {}, r.head) : null,
    h('p', { class: 'work-line' }, r.counts || ''),
    r.pending ? h('p', { class: 'small' }, r.pending) : null,
    r.changed ? h('p', { class: 'notice' }, h('span', { 'aria-hidden': 'true' }, '⚠ '), r.changed) : null,
    (r.groups || []).map((g) => (g.kind === 'missing' ? missingGroup(g) : h('article', { class: 'card row-card stocktake-group', 'data-kind': g.kind || '' },
      h('div', { class: 'title' }, g.title || ''),
      g.note ? h('div', { class: 'small muted' }, g.note) : null,
      h('ul', { class: 'small' }, (g.lines || []).map((l) => h('li', {}, l))),
      g.kind === 'extra' && (g.numbers || []).length
        ? h('button', { onclick: () => openAct({ units: g.numbers }) }, '남는 것 처리')
        : null))));
}

/**
 * 다시 찾기 표시 `{found:[{brand, number, sent}], still}`: 하나라도 찾았으면 줄마다 '찾음'(알렸으면 '찾음 · 알림')·'아직'을 붙여요.
 * 아직 알리지 않은 찾음이 있으면 [찾은 것 알리기]를 보여요.
 */
function renderRefind(view) {
  const list = $('refind-list');
  if (!list || !view) return;
  const found = view.found || [];
  [...list.children].forEach((li, i) => {
    const m = missing[i];
    const f = m && found.find((x) => sameUnit(x, m.unit));
    const old = li.querySelector('.refind-mark');
    if (old) old.remove();
    if (!found.length) {
      li.removeAttribute('data-state');
      return;
    }
    li.setAttribute('data-state', f ? 'found' : 'still');
    li.append(h('span', { class: f ? 'refind-mark found' : 'refind-mark' }, f ? (f.sent ? '찾음 · 알림' : '찾음') : '아직'));
  });
  $('btn-found-send').hidden = !found.some((f) => !f.sent);
}

/** [없는 것 다시 찾기]: 표시 → 카메라 → 없는 것과 맞춰 '찾음' → 받았다고 알리기. 찍은 번호는 조사 초안에 넣지 않아요. */
async function refind() {
  if (busy) return;
  busy = true;
  const msg = $('refind-msg');
  say(msg, '');
  try {
    await call('inv_stocktake_refind_begin');
    let s;
    try {
      s = await scanner('scan_live');
    } catch (e) {
      await call('inv_stocktake_refind_attach', { scan: { phones: [] } }).catch(() => {});
      throw e;
    }
    let view;
    try {
      view = await call('inv_stocktake_refind_attach', { scan: s });
    } finally {
      gp0().ack(s.ack);
    }
    renderRefind(view);
    const found = (view.found || []).length;
    say(msg, found ? `찾음 ${found} · 아직 ${(view.still || []).length}` : '없는 것 중에 찍힌 폰이 없어요', found ? '' : 'error');
  } catch (e) {
    say(msg, e.message);
  } finally {
    busy = false;
  }
}

/** [찾은 것 알리기]: 찾은 번호를 서버에 알려요. 사람이 필요하면(공용 폰) 조사 번호로 이름을 받고 한 번 더 보내요. */
async function foundSend() {
  if (busy) return;
  busy = true;
  // 없는 것 묶음이 그려지지 않았으면(하던 조사를 버린 뒤 [찍기] → [먼저 알리기]) 위 글 줄에 써요(전체 점검 새 눈 I1).
  const msg = $('refind-msg') || $('stocktake-msg');
  try {
    say(msg, '알리는 중이에요…', 'wait');
    let a;
    try {
      a = await call('inv_stocktake_found_send');
    } catch (e) {
      if (e.code !== 'no_person') throw e;
      const view = await call('inv_stocktake_refind_view');
      say(msg, '');
      if (!(await askPerson(view.stocktake_id, FOUND_PERSON_TEXT))) return;
      say(msg, '알리는 중이에요…', 'wait');
      a = await call('inv_stocktake_found_send');
    }
    const told = (a.found || []).length + (a.already || 0);
    const gone = (a.not_missing || []).length;
    say(msg, `알렸어요(${told}대)${gone ? ` · 기록에서 이미 빠진 폰 ${gone}대` : ''}`, '');
    renderRefind(await call('inv_stocktake_refind_view').catch(() => null));
  } catch (e) {
    say(msg, e.message);
  } finally {
    busy = false;
  }
}

/** 찍은 폰마다 화면이 읽은 모델 글(`shown_text`, 입고와 같은 nameOf)을 붙여요: 찍은 목록을 모델별로 묶어요. 이름이 없으면 null. */
function named(s) {
  for (const p of (s && s.phones) || []) {
    try {
      const info = gp0().nameOf(p, s.label_keys);
      p.shown_text = info.state === 'NAMED' ? info.text : null;
    } catch {
      p.shown_text = null;
    }
  }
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
  named(s);
  const before = draft ? (draft.units || []).length : 0;
  try {
    draft = await call('inv_stocktake_attach', { scan: s });
    const added = (draft.units || []).length - before;
    round = { added, dup: Math.max(0, scannedCount(s) - added) };
  } catch (e) {
    // 2,000대가 넘거나 조사가 없으면 다시 붙여도 안 돼요: 결과는 치워요.
    if (e.code === 'too_many' || e.code === 'no_stocktake') gp0().ack(s.ack);
    throw e;
  }
  gp0().ack(s.ack);
}

/**
 * 새 조사를 시작하기 전에: 지난 조사에서 찾았지만 알리지 않은 폰이 있으면 물어요. 새 조사를 끝내면 그 '찾음' 표시가 지워져요
 * (전체 점검 U4-2). [먼저 알리기]면 true. 없거나 못 읽었거나 [새로 시작]이면 false.
 */
async function tellFirst() {
  const view = await call('inv_stocktake_refind_view').catch(() => null);
  const n = ((view && view.found) || []).filter((f) => !f.sent).length;
  if (!n) return false;
  return !(await choose(`지난 재고조사에서 찾은 폰 ${n}대를 아직 알리지 않았어요. 새 조사를 끝내면 그 표시가 지워져요. 먼저 알릴까요?`,
    '새로 시작', '먼저 알리기'));
}

/** [찍기]/[더 찍기]: 조사가 없으면 고른 위치·거래처로 새로 만들고 찍어요(알리지 않은 '찾음'이 있으면 먼저 물어요). */
async function scan() {
  if (busy) return;
  if (!draft) {
    busy = true;
    let tell = false;
    try {
      tell = await tellFirst();
    } finally {
      busy = false;
    }
    if (tell) {
      // 뒤로 가기로 물음을 닫았으면(첫 화면으로 감) 알리지 않아요.
      if (showing() === 'inv-stocktake') await foundSend();
      return;
    }
  }
  busy = true;
  const msg = $('stocktake-msg');
  say(msg, '');
  renderResult(null);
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
  // 어느 매장을 끝내는지 물음에 보여요(초안의 위치 이름. 목록을 못 받아 이름을 모르면 빼요).
  const placeOption = [...$('stocktake-place').options].find((o) => o.value === String(draft.place_id));
  const where = placeOption ? `${placeOption.textContent} · ` : '';
  if (!(await confirmOnce(`${where}찍은 ${n}대로 재고조사를 끝낼까요?`))) return;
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
  renderResult(null);
  await fillSelects();
  try {
    draft = await call('inv_stocktake_get');
  } catch (e) {
    draft = null;
    say($('stocktake-msg'), e.message);
  }
  renderDraft();
  if (draft) return;
  renderResult(await call('inv_stocktake_last').catch(() => null));
  if (missing.length) renderRefind(await call('inv_stocktake_refind_view').catch(() => null));
}

/**
 * 켤 때 재고조사를 찍다가 앱이 꺼졌으면(status.scan_for == 'stocktake'): 남은 결과를 조사 초안에 붙이고 받았다고 알려요.
 * 돌려주는 것은 그 화면을 여는 일이에요(로그인이 먼저 필요하면 로그인 뒤에).
 */
export async function resumeStocktakeScan() {
  let pending = null;
  try {
    pending = await scanner('pending_result', { resume: true });
  } catch {
    pending = null;
  }
  const live = pending && pending.live;
  const lost = lostScan(pending);
  named(live);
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
    const note = [err && err.message, lost].filter(Boolean).join(' · '); // 붙이기 오류를 못 꺼낸 목록 알림이 가리지 않게
    if (note) say($('stocktake-msg'), note);
  };
}

/**
 * 켤 때 없는 것을 다시 찾다가 앱이 꺼졌으면(status.scan_for == 'refind'): 남은 결과를 찾음 표시에 붙이고 받았다고 알려요.
 * 돌려주는 것은 재고조사 화면을 여는 일이에요.
 */
export async function resumeRefindScan() {
  let pending = null;
  try {
    pending = await scanner('pending_result', { resume: true });
  } catch {
    pending = null;
  }
  const live = pending && pending.live;
  const lost = lostScan(pending);
  let err = null;
  try {
    await call('inv_stocktake_refind_attach', { scan: live || { phones: [] } });
  } catch (e) {
    err = e;
  }
  if (live) gp0().ack(live.ack);
  return async () => {
    await openStocktake();
    const note = [err && err.message, lost].filter(Boolean).join(' · ');
    if (note && $('refind-msg')) say($('refind-msg'), note);
    else if (note) say($('stocktake-msg'), note);
  };
}

export function initStocktake(a) {
  app = a;
  $('btn-stocktake-scan').addEventListener('click', scan);
  $('btn-stocktake-finish').addEventListener('click', finish);
  $('btn-stocktake-drop').addEventListener('click', drop);
  $('stocktake-place').addEventListener('change', setPlace);
  $('stocktake-supplier').addEventListener('change', setPlace);
}
