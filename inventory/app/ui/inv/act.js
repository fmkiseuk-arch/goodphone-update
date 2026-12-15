// [찍어서 처리](설계 4장): 박스를 찍으면 서버가 알려 준 할 일을 줄마다 눌러 처리해요. 줄 묶음·제목·번호 글은 Rust(look_view)가 만들어요.
// 찍기 초안(inv_act_*)은 찍다가 앱이 꺼져도 이어요. 일 번호는 Rust가 만들어요(inv_new_id). 글은 늘 textContent로만 넣어요.
import { call, scanner } from './api.js';
import { $, confirmOnce, fill, h, say, show } from './dom.js';
import { askPerson } from './login.js';

const gp0 = () => window.gp0;

/** 단추가 없는 줄(공용 폰도 [이름 넣고 처리]가 없어요). */
const NO_BUTTONS = ['customer_out_elsewhere', 'out_returned', 'unknown'];
const OFFLINE_HEAD = '서버에 못 닿았어요. 판매(개통)만 할 수 있어요';
const QUEUED = '보내기 대기에 넣었어요(연결되면 보내요)';
const QUEUED_SEND = '보내기 대기에 넣었어요(연결되면 보내요). 카톡은 받는 매장에 직접 알려 주세요';
const PERSON_TEXT = '이 일을 처리할 사람의 이름과 비밀번호를 넣어 주세요';
const emptyDraft = () => ({ units: [], place_id: null, place_reason: null });

let app = null;
let draft = emptyDraft();
/** 지금 보이는 look 보기 `{place, offline, shared, note, rows}`. */
let view = null;

/** 단추 글에서 ` k대`(줄의 일부)를 뺀 글. */
const baseLabel = (b) => b.label.replace(/ \d+대$/, '');
const sameUnit = (a, b) => a.brand === b.brand && a.number === b.number;
const bare = (u) => ({ brand: u.brand, number: u.number });

async function saveDraft() {
  await call('inv_act_set', { draft });
}

/** 한 번 찍기: 표시 적기 → 찍는 화면 → 초안에 붙이기 → 받았다고 알리기. 못 찍었으면 표시만 지우고 그 글을 던져요. */
async function scanRound() {
  await call('inv_act_begin_scan');
  let s;
  try {
    s = await scanner('scan_live');
  } catch (e) {
    await call('inv_act_attach', { scan: { phones: [] } }).catch(() => {});
    throw e;
  }
  try {
    draft = await call('inv_act_attach', { scan: s });
  } catch (e) {
    // 500대가 넘으면 다시 붙여도 안 돼요: 결과는 치워요.
    if (e.code === 'too_many') gp0().ack(s.ack);
    throw e;
  }
  gp0().ack(s.ack);
}

function renderHead() {
  $('act-head').textContent = view.offline ? OFFLINE_HEAD : view.place && view.place.name ? `${view.place.name}에서 처리해요` : '';
  say($('act-note'), view.note || '', '');
  $('btn-act-place').hidden = !!view.offline;
}

/** 초안의 번호로 다시 look해서 줄을 그려요. */
async function refreshLook() {
  const msg = $('act-msg');
  $('act-place-box').hidden = true;
  $('btn-act-more').textContent = draft.units.length ? '더 찍기' : '찍기';
  if (!draft.units.length) {
    view = null;
    $('act-head').textContent = '';
    say($('act-note'), '');
    $('btn-act-place').hidden = true;
    say(msg, '');
    fill($('act-rows'), h('p', { class: 'muted' }, '찍은 폰이 없어요.'));
    return;
  }
  say(msg, '알아보는 중이에요…', 'wait');
  try {
    view = await call('inv_look', { units: draft.units.map(bare), placeId: draft.place_id, actionId: null });
  } catch (e) {
    say(msg, e.message);
    return;
  }
  say(msg, '');
  renderHead();
  fill($('act-rows'), (view.rows || []).map((r) => rowCard(r, null)));
}

/** 번호 [빼기]: 초안에서 빼고 다시 봐요. */
async function dropUnit(u) {
  draft.units = draft.units.filter((x) => !sameUnit(x, u));
  try {
    await saveDraft();
  } catch (e) {
    say($('act-msg'), e.message);
    return;
  }
  await refreshLook();
}

/** 줄 안의 칸에 고르기·사유를 열고 [취소]면 null. */
function askInBox(box, msgEl, field, input, goText, read) {
  return new Promise((resolve) => {
    const done = (v) => {
      box.hidden = true;
      fill(box);
      resolve(v);
    };
    const go = h('button', {
      class: 'primary',
      onclick: () => {
        const v = read();
        if (v === null) return;
        say(msgEl, '');
        done(v);
      },
    }, goText);
    const cancel = h('button', { onclick: () => done(null) }, '취소');
    fill(box, h('label', { class: 'field' }, field, input), h('div', { class: 'row-buttons' }, go, cancel));
    box.hidden = false;
  });
}

/** [다른 매장으로 보내기]의 받을 곳(위치 목록에서 일하는 곳을 뺀 것). */
async function pickPlace(box, msgEl) {
  let lists;
  try {
    lists = await call('inv_lists');
  } catch (e) {
    say(msgEl, `위치 목록을 받지 못했어요: ${e.message}`);
    return null;
  }
  const here = view && view.place ? view.place.place_id : null;
  const places = (lists.places || []).filter((p) => p.place_id !== here);
  const sel = h('select', {}, h('option', { value: '' }, '받을 곳을 골라 주세요'), places.map((p) => h('option', { value: p.place_id }, p.name)));
  return askInBox(box, msgEl, '받을 곳', sel, '보내기', () => {
    if (!sel.value) {
      say(msgEl, '받을 곳을 골라 주세요');
      return null;
    }
    return Number(sel.value);
  });
}

function askReason(box, msgEl) {
  const input = h('input', { maxlength: 200, autocomplete: 'off' });
  return askInBox(box, msgEl, '사유', input, '처리하기', () => {
    const r = input.value.trim();
    if (!r) {
      say(msgEl, '사유를 넣어 주세요');
      return null;
    }
    return r;
  });
}

/** 처리한 줄: 그 자리에서 글이 바뀌어요. */
function showResult(b, r, ctx) {
  const row = (r && r.row) || {};
  const n = b.units.length;
  ctx.box.hidden = true;
  fill(ctx.result);
  if (row.state === 'received') {
    say(ctx.msgEl, `${baseLabel(b)} ${n}대 했어요`, '');
    // 받은 보내기만: 받는 매장에 보낼 카톡 글(설계 4-4).
    fill(ctx.buttons, b.kind === 'send' && row.batch_id
      ? h('button', { onclick: () => kakaoMove(row.batch_id, ctx) }, '카톡으로 보내기')
      : null);
  } else if (row.state === 'needs_fix') {
    const fix = row.fix || {};
    const units = Array.isArray(fix.units) ? fix.units.filter((u) => u && typeof u === 'object') : [];
    fill(ctx.result,
      h('div', { class: 'error' }, fix.message || ''),
      units.length ? h('ul', { class: 'small' }, units.map((u) => h('li', {}, [u.number, u.message].filter(Boolean).join(' · ')))) : null);
    say(ctx.msgEl, '');
    const drop = (row.actions || []).includes('drop_blocked')
      ? h('button', { onclick: () => dropBlocked(b, row, ctx) }, '안 되는 번호 빼고 다시 보내기')
      : null;
    fill(ctx.buttons, drop);
  } else {
    fill(ctx.buttons);
    say(ctx.msgEl, b.kind === 'send' ? QUEUED_SEND : QUEUED, '');
  }
}

/** 받은 보내기의 [카톡으로 보내기]: Rust가 만든 글을 공유 창으로 보내고 복사도 해 둬요. 알림 글은 결과 칸에 써요. */
async function kakaoMove(actionId, ctx) {
  const note = h('p', { class: 'small' });
  fill(ctx.result, note);
  try {
    const text = await call('inv_kakao_move', { actionId });
    if (!text) {
      say(note, '보낼 글을 만들지 못했어요');
      return;
    }
    await scanner('share', { text, paths: [], title: '이동 카톡으로 보내기', copy: true });
    say(note, '보낼 곳을 골라 주세요. 글은 복사도 해 뒀어요', '');
  } catch (e) {
    say(note, e.message);
  }
}

/** 고칠 것 있음의 [안 되는 번호 빼고 다시 보내기]: 같은 일 번호로 다시 보내고 그 줄의 새 상태를 보여요. */
async function dropBlocked(b, row, ctx) {
  say(ctx.msgEl, '하는 중이에요…', 'wait');
  try {
    await call('inv_fix', { batchId: row.batch_id, action: { DropBlocked: { count_reason: null } } });
    const rows = await call('inv_outbox');
    const now = rows.find((x) => x.batch_id === row.batch_id) || { state: 'sending' };
    const left = b.units.filter((u) => !((row.fix && row.fix.units) || []).some((x) => x && sameUnit(x, u)));
    showResult({ ...b, units: left }, { row: now }, ctx);
    await app.refresh();
  } catch (e) {
    say(ctx.msgEl, e.message);
  }
}

/** 처리 단추를 눌렀어요: (받을 곳·사유) → 한 번 확인 → 일 번호 → inv_act. */
async function press(b, ctx) {
  say(ctx.msgEl, '');
  let to = null;
  let reason = null;
  if (b.kind === 'send') {
    to = await pickPlace(ctx.box, ctx.msgEl);
    if (to === null) return;
  }
  if (b.reason) {
    reason = await askReason(ctx.box, ctx.msgEl);
    if (reason === null) return;
  }
  if (!(await confirmOnce(`${baseLabel(b)} ${b.units.length}대를 처리할까요?`))) return;
  for (const x of ctx.buttons.querySelectorAll('button')) x.disabled = true;
  say(ctx.msgEl, '보내는 중이에요…', 'wait');
  try {
    const id = ctx.bound ? ctx.bound.id : await call('inv_new_id');
    const req = {
      action_id: id, kind: b.kind, units: b.units, to_place_id: to, reason, note: null,
      place_id: draft.place_id, place_reason: draft.place_reason,
    };
    const r = await call('inv_act', { req });
    showResult(b, r, ctx);
    // 공용 폰: 그 일 열쇠는 이 일 하나에만 써요. 같이 받은 다른 줄은 다시 물어요.
    if (ctx.bound) for (const c of ctx.bound.cards) if (c.card !== ctx.card) rearm(c);
    await app.refresh();
  } catch (e) {
    for (const x of ctx.buttons.querySelectorAll('button')) x.disabled = false;
    say(ctx.msgEl, e.message);
  }
}

function actButton(b, ctx) {
  return h('button', { class: b.warn ? 'act-do warn' : 'act-do', onclick: () => press(b, ctx) },
    b.warn ? h('span', { 'aria-hidden': 'true' }, '⚠ ') : null,
    b.label);
}

/** 공용 폰의 [이름 넣고 처리]: 새 일 번호 → 이름·비밀번호 → 그 줄 번호만 그 열쇠로 다시 look → 그 줄을 단추 있는 줄로 바꿔요. */
async function named(row, card, msgEl) {
  say(msgEl, '');
  let id;
  try {
    id = await call('inv_new_id');
  } catch (e) {
    say(msgEl, e.message);
    return;
  }
  if (!(await askPerson(id, PERSON_TEXT))) return;
  let v;
  try {
    v = await call('inv_look', { units: row.units.map(bare), placeId: draft.place_id, actionId: id });
  } catch (e) {
    say(msgEl, e.message);
    return;
  }
  const bound = { id, cards: [] };
  const cards = (v.rows || []).map((r) => rowCard(r, bound));
  if (cards.length) card.replaceWith(...cards);
}

function rearm(c) {
  if (NO_BUTTONS.includes(c.row.group)) fill(c.buttons);
  else fill(c.buttons, h('button', { onclick: () => named(c.row, c.card, c.msgEl) }, '이름 넣고 처리'));
}

/** 한 줄: 제목(누르면 번호마다 [빼기]가 펼쳐져요) · 아래 글 · 단추 · 결과. `bound`는 공용 폰에서 받은 일 열쇠의 줄. */
function rowCard(row, bound) {
  const msgEl = h('p', { class: 'small act-msg', hidden: true });
  const box = h('div', { class: 'inv-extra', hidden: true });
  const result = h('div', { class: 'act-result' });
  const list = h('ul', { class: 'small act-units', hidden: true },
    (row.units || []).map((u) => h('li', {}, h('span', {}, u.line), ' ', h('button', { class: 'link', onclick: () => dropUnit(u) }, '빼기'))));
  const title = h('button', {
    class: 'link act-title',
    'aria-expanded': 'false',
    onclick: () => {
      list.hidden = !list.hidden;
      title.setAttribute('aria-expanded', list.hidden ? 'false' : 'true');
    },
  }, row.title);
  const buttons = h('div', { class: 'row-buttons act-buttons' });
  const card = h('article', { class: 'card row-card act-row', 'data-group': row.group },
    title,
    list,
    row.note ? h('div', { class: 'small muted act-note' }, row.note) : null,
    buttons,
    box,
    result,
    msgEl);
  const ctx = { card, row, buttons, box, result, msgEl, bound };
  if (bound) bound.cards.push(ctx);
  if (view && view.shared && !bound) rearm(ctx);
  else fill(buttons, (row.buttons || []).map((b) => actButton(b, ctx)));
  return card;
}

/** [매장이 달라요]: 위치와 사유를 고르면 그 위치로 다시 봐요. 이 화면의 일은 모두 그 위치·사유로 보내요. */
async function choosePlace() {
  const box = $('act-place-box');
  const msg = $('act-msg');
  let lists;
  try {
    lists = await call('inv_lists');
  } catch (e) {
    say(msg, `위치 목록을 받지 못했어요: ${e.message}`);
    return;
  }
  const sel = h('select', {}, h('option', { value: '' }, '위치를 골라 주세요'), (lists.places || []).map((p) => h('option', { value: p.place_id }, p.name)));
  if (draft.place_id != null) sel.value = String(draft.place_id);
  const reason = h('input', { maxlength: 200, autocomplete: 'off' });
  reason.value = draft.place_reason || '';
  const set = async (placeId, why) => {
    draft.place_id = placeId;
    draft.place_reason = why;
    try {
      await saveDraft();
    } catch (e) {
      say(msg, e.message);
      return;
    }
    await refreshLook();
  };
  const go = h('button', {
    class: 'primary',
    onclick: () => {
      if (!sel.value) return say(msg, '위치를 골라 주세요');
      if (!reason.value.trim()) return say(msg, '매장이 다른 사유를 넣어 주세요');
      return set(Number(sel.value), reason.value.trim());
    },
  }, '이 위치로 보기');
  const back = draft.place_id != null ? h('button', { onclick: () => set(null, null) }, '원래 매장으로') : null;
  fill(box, h('label', { class: 'field' }, '위치', sel), h('label', { class: 'field' }, '사유', reason), h('div', { class: 'row-buttons' }, go, back));
  box.hidden = false;
}

/**
 * [찍어서 처리]를 열어요. `scan: true`면 새 초안으로 바로 찍고, `units`면 그 번호로 초안을 채워요. 둘 다 없으면 남은 초안을 봐요.
 */
export async function openAct({ scan = false, units = null } = {}) {
  show('inv-act');
  say($('act-msg'), '');
  fill($('act-rows'));
  let err = null;
  try {
    if (units) {
      draft = { ...emptyDraft(), units: units.map(bare) };
      await saveDraft();
    } else if (scan) {
      draft = emptyDraft();
      await saveDraft();
      await scanRound();
    } else {
      draft = { ...emptyDraft(), ...(await call('inv_act_draft')) };
    }
  } catch (e) {
    err = e;
  }
  await refreshLook();
  if (err) say($('act-msg'), err.message);
}

/**
 * 켤 때 [찍어서 처리]를 찍다가 앱이 꺼졌으면(status.scan_for == 'act'): 남은 결과를 그 초안에 붙이고 받았다고 알려요.
 * 돌려주는 것은 그 화면을 여는 일이에요(로그인이 먼저 필요하면 로그인 뒤에).
 */
export async function resumeActScan() {
  let pending = null;
  try {
    pending = await scanner('pending_result');
  } catch {
    pending = null;
  }
  const live = pending && pending.live;
  let err = null;
  try {
    draft = await call('inv_act_attach', { scan: live || { phones: [] } });
    if (live) gp0().ack(live.ack);
  } catch (e) {
    err = e;
    if (live && e.code === 'too_many') gp0().ack(live.ack);
  }
  return async () => {
    await openAct();
    if (err) say($('act-msg'), err.message);
  };
}

export function initAct(a) {
  app = a;
  $('btn-act-more').addEventListener('click', async () => {
    const btn = $('btn-act-more');
    btn.disabled = true;
    let err = null;
    try {
      await scanRound();
    } catch (e) {
      err = e;
    }
    await refreshLook();
    if (err) say($('act-msg'), err.message);
    btn.disabled = false;
  });
  $('btn-act-place').addEventListener('click', choosePlace);
  // [← 처음으로]는 초안을 비워요(첫 화면으로 가는 일은 main.js가 해요).
  $('inv-act').querySelector('.back').addEventListener('click', () => {
    draft = emptyDraft();
    call('inv_act_set', { draft }).catch(() => {});
  });
}
