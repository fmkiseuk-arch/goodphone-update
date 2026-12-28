// 보내기 대기: 아직 서버가 받지 않은 줄(입고 묶음·[찍어서 처리]의 일; 보내는 중·고칠 것 있음·넘김)마다 상태·서버 글·고치는 단추
// (inv_outbox의 actions 그대로). 일 줄은 Rust가 준 제목(title)을 쓰고, 넘긴 일은 단추 없는 회색 줄이에요.
import { call } from './api.js';
import { $, confirmTwice, fill, h, say, show, showing, when } from './dom.js';
import { askPerson } from './login.js';

const HOLD = {
  login: '로그인하면 보내요',
  batch_login: '이름·비밀번호를 넣으면 보내요',
};

let app = null;
/** 줄마다 글 칸 하나(묶음 번호 → 글 칸): 목록을 다시 그려도 그 칸을 새 줄에 옮겨서, 기다리던 일의 답이 새 줄에 나와요. */
const msgs = new Map();
/** 답을 기다리는 줄(묶음 번호): 그사이 목록을 다시 그려도 단추는 막힌 채예요. */
const going = new Set();

/** 글 칸이 든 줄의 단추를 모두 막거나 풀어요(막힌 단추는 흐려 보여요). */
function lockCard(msgEl, on) {
  for (const x of msgEl.closest('article').querySelectorAll('button')) x.disabled = on;
}

/** 글 칸이 든 줄의 넣는 칸(위치 · 사유). 기다리는 사이에 목록을 다시 그렸으면 새 줄의 칸이에요. */
const boxOf = (msgEl) => msgEl.closest('article').querySelector('.inv-extra');

/** 답을 기다려요: 그 줄의 단추를 모두 막고 글을 보여요. 막지 않으면 안 눌린 줄 알고 또 눌러서 또 보내요(HANDAPP-14). */
function hold(row, msgEl, text) {
  going.add(row.batch_id);
  lockCard(msgEl, true);
  say(msgEl, text, 'wait');
}

/** 답이 왔어요: 단추를 풀고 까닭을 보여요(없으면 글을 지워요). */
function release(row, msgEl, why) {
  going.delete(row.batch_id);
  lockCard(msgEl, false);
  say(msgEl, why);
}

/** 상태를 새로 받고, 보내기 대기를 아직 보고 있으면 다시 그려요. 답이 늦는 사이에 [상담] 같은 다른 화면으로 갔으면 그 화면은 그대로 둬요(APPSTOCK-6). */
async function redraw() {
  await app.refresh();
  if (showing() === 'inv-outbox') await openOutbox();
}

/** 단추 하나의 일: 됐으면 목록을 다시 그려요. 실패면 그 글. */
async function run(row, action, msgEl) {
  hold(row, msgEl, '하는 중이에요…');
  try {
    await call('inv_fix', { batchId: row.batch_id, action });
    going.delete(row.batch_id);
    say(msgEl, '');
    await redraw();
    return true;
  } catch (e) {
    release(row, msgEl, e.message);
    return e;
  }
}

/** [위치 고르기]: 위치와 사유를 넣는 칸을 카드 안에 열어요. */
async function choosePlace(row, msgEl) {
  let lists = null;
  let why = '';
  hold(row, msgEl, '위치 목록을 받는 중이에요…');
  try {
    lists = await call('inv_lists');
  } catch (e) {
    why = `위치 목록을 받지 못했어요: ${e.message}`;
  }
  release(row, msgEl, why);
  if (!lists) return;
  const box = boxOf(msgEl);
  const sel = h('select', {}, h('option', { value: '' }, '위치를 골라 주세요'), (lists.places || []).map((p) => h('option', { value: p.place_id }, p.name)));
  const reason = h('input', { maxlength: 200, autocomplete: 'off' });
  const go = h('button', { class: 'primary' }, '이 위치로 보내기');
  go.addEventListener('click', () => {
    if (!sel.value) {
      say(msgEl, '위치를 골라 주세요');
      return;
    }
    if (!reason.value.trim()) {
      say(msgEl, '위치를 바꾸는 사유를 넣어 주세요');
      return;
    }
    run(row, { ChoosePlace: { place_id: Number(sel.value), reason: reason.value.trim() } }, msgEl);
  });
  fill(box, h('label', { class: 'field' }, '위치', sel), h('label', { class: 'field' }, '사유', reason), go);
  box.hidden = false;
}

/** [막힌 번호 빼기]: 빼고 나서 대수가 달라지면 사유를 물어 다시 해요. */
async function dropBlocked(row, msgEl) {
  const r = await run(row, { DropBlocked: { count_reason: null } }, msgEl);
  if (r === true || !r || r.code !== 'count_reason') return;
  const box = boxOf(msgEl);
  const reason = h('input', { maxlength: 200, autocomplete: 'off' });
  const go = h('button', { class: 'primary' }, '사유 넣고 빼기');
  go.addEventListener('click', () => {
    if (!reason.value.trim()) {
      say(msgEl, '대수가 다른 사유를 넣어 주세요');
      return;
    }
    run(row, { DropBlocked: { count_reason: reason.value.trim() } }, msgEl);
  });
  fill(box, h('label', { class: 'field' }, '대수가 다른 사유', reason), go);
  box.hidden = false;
}

async function backToDraft(row, msgEl) {
  const r = await run(row, 'BackToDraft', msgEl);
  if (r !== true) return;
  const d = await call('inv_draft_get').catch(() => null);
  // 그 사이에 다른 화면으로 갔으면 열지 않아요. 그 입고는 첫 화면의 하던 일에 있어요.
  if (d && showing() === 'inv-outbox') await app.openDraft(d);
}

/** 보내는 중이었거나 서버에 갔을 수도 있는 입고(inv_outbox의 maybe_on_pc)를 버릴 때 붙이는 글. */
const MAYBE_ON_PC = '서버에 이미 갔을 수도 있어요. 버리면 이 폰에서만 지워져요. 개통실 PC에서 확인해 주세요';

/** 늦게 와서 거절된 판매는 개통실(서버)에도 기록이 남아요(late_conflict). */
const LATE_ON_PC = '개통실에도 이 기록이 남아 있어요';

async function discard(row, msgEl) {
  const what = row.maybe_on_pc ? MAYBE_ON_PC : '서버에 보내지 않아요';
  const action = row.kind === 'action';
  const text = action ? `이 일(${row.title || ''})을 버려요. ${what}` : `이 입고(${row.units}대)를 버려요. ${what}`;
  const more = action && row.action === 'sell' && row.late ? LATE_ON_PC : '';
  if (!(await confirmTwice(text, more))) return;
  await run(row, { Discard: { confirms: 2 } }, msgEl);
}

function actionButtons(row, msgEl) {
  const b = (text, fn) => h('button', { onclick: fn }, text);
  const action = row.kind === 'action';
  const map = {
    resend: () => b('다시 보내기', () => run(row, 'Resend', msgEl)),
    choose_place: () => b('위치 고르기', () => choosePlace(row, msgEl)),
    drop_blocked: () => b(action ? '안 되는 번호 빼고 다시 보내기' : '막힌 번호 빼기', () => dropBlocked(row, msgEl)),
    as_me: () => b(action ? '내 이름으로 보내기' : '내 이름으로 등록', () => run(row, 'AsMe', msgEl)),
    back_to_draft: () => b('고치기', () => backToDraft(row, msgEl)),
    discard: () => b('버리기', () => discard(row, msgEl)),
  };
  return (row.actions || []).filter((a) => map[a]).map((a) => map[a]());
}

/** 넘긴 일(되살린 뒤 2시간 안에 못 들어간 일): 단추 없는 회색 줄. */
function passedCard(row) {
  return h('article', { class: 'card row-card passed' },
    h('div', { class: 'title' }, row.title || ''),
    h('div', { class: 'small' }, '개통실로 넘겼어요'));
}

/** 보내는 중인 줄의 글: 기다림 → 늦게 와서 다시 보내는 중 → 앞의 일 기다림 → 보내는 중. */
function sendingText(row) {
  if (row.hold) return HOLD[row.hold] || '보내는 중이에요';
  if (row.retrying) return '늦게 도착해서 다시 보내는 중이에요';
  if (row.behind) return '앞의 일이 끝나면 보내요';
  return '보내는 중이에요';
}

function rowCard(row, status) {
  if (row.state === 'passed') return passedCard(row);
  const msgEl = msgs.get(row.batch_id) || h('p', { class: 'small', hidden: true });
  msgs.set(row.batch_id, msgEl);
  if (!going.has(row.batch_id)) say(msgEl, '');
  const box = h('div', { class: 'inv-extra', hidden: true });
  const fixing = row.state === 'needs_fix';
  const action = row.kind === 'action';
  const lines = [];
  if (status && status.update_needed) lines.push(h('div', { class: 'notice' }, '앱을 업데이트하면 보내요'));
  if (fixing) lines.push(h('div', { class: 'error' }, `고칠 것이 있어요 · ${(row.fix && row.fix.message) || ''}`));
  else lines.push(h('div', { class: 'muted' }, sendingText(row)));
  const fixUnits = fixing && row.fix && Array.isArray(row.fix.units) ? row.fix.units.filter((u) => u && typeof u === 'object') : [];
  if (fixUnits.length) {
    lines.push(h('ul', { class: 'small' }, fixUnits.map((u) => h('li', {}, [u.number, u.message].filter(Boolean).join(' · ')))));
  }
  let login = null;
  if (row.hold === 'batch_login') {
    login = h('button', {
      onclick: async () => {
        if (await askPerson(row.batch_id)) {
          await call('inv_pump').catch(() => {});
          await redraw();
        }
      },
    }, '이름·비밀번호 넣기');
  } else if (row.hold === 'login') {
    // 로그인하면 보내기 대기로 돌아와요.
    login = h('button', { onclick: () => app.toLogin(() => openOutbox()) }, '로그인');
  }
  const card = h('article', { class: 'card row-card' },
    h('div', { class: 'title' }, action ? row.title || '' : `${row.supplier || '거래처 모름'} · ${row.units}대`),
    // 시각은 그 일을 한 때(at: 판매·이동은 한 때, 입고는 등록한 때), 둘째 줄은 모델(화면 U4).
    h('div', { class: 'small muted row-when' }, [when(row.at ?? row.registered_at), row.by].filter(Boolean).join(' · ')),
    row.models ? h('div', { class: 'small row-models' }, row.models) : null,
    lines,
    h('div', { class: 'row-buttons' }, actionButtons(row, msgEl), login),
    box,
    msgEl);
  if (going.has(row.batch_id)) lockCard(msgEl, true);
  return card;
}

/** 보내기 대기 화면을 열어요(이미 열려 있으면 다시 그려요). */
export async function openOutbox() {
  show('inv-outbox');
  const msg = $('outbox-msg');
  say(msg, '');
  let rows = [];
  try {
    rows = await call('inv_outbox');
  } catch (e) {
    say(msg, e.message);
  }
  const status = app.status;
  const waiting = rows.filter((r) => r.state === 'sending' || r.state === 'needs_fix' || r.state === 'passed');
  fill($('outbox-list'), waiting.length ? waiting.map((r) => rowCard(r, status)) : h('p', { class: 'muted' }, '보낼 것이 없어요.'));
  const unreadable = (status && status.outbox && status.outbox.unreadable) || 0;
  say($('outbox-unreadable'), unreadable > 0 ? `읽지 못한 것 ${unreadable}건` : '');
}

export function initOutbox(a) {
  app = a;
}
