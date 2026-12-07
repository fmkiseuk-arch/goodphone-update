// 보내기 대기: 아직 서버가 받지 않은 묶음(보내는 중·고칠 것 있음)마다 상태·서버 글·고치는 단추(inv_outbox의 actions 그대로).
import { call } from './api.js';
import { $, confirmTwice, fill, h, say, show, when } from './dom.js';
import { askPerson } from './login.js';

const HOLD = {
  login: '로그인하면 보내요',
  batch_login: '이름·비밀번호를 넣으면 보내요',
};

let app = null;

/** 단추 하나의 일: 됐으면 목록을 다시 그려요. 실패면 그 글. */
async function run(row, action, msgEl) {
  say(msgEl, '하는 중이에요…', 'wait');
  try {
    await call('inv_fix', { batchId: row.batch_id, action });
    say(msgEl, '');
    await app.refresh();
    await openOutbox();
    return true;
  } catch (e) {
    say(msgEl, e.message);
    return e;
  }
}

/** [위치 고르기]: 위치와 사유를 넣는 칸을 카드 안에 열어요. */
async function choosePlace(row, box, msgEl) {
  let lists;
  try {
    lists = await call('inv_lists');
  } catch (e) {
    say(msgEl, `위치 목록을 받지 못했어요: ${e.message}`);
    return;
  }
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
async function dropBlocked(row, box, msgEl) {
  const r = await run(row, { DropBlocked: { count_reason: null } }, msgEl);
  if (r === true || !r || r.code !== 'count_reason') return;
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
  if (d) await app.openDraft(d);
}

/** 보내는 중이었거나 서버에 갔을 수도 있는 입고(inv_outbox의 maybe_on_pc)를 버릴 때 붙이는 글. */
const MAYBE_ON_PC = '서버에 이미 갔을 수도 있어요. 버리면 이 폰에서만 지워져요. 개통실 PC에서 확인해 주세요';

async function discard(row, msgEl) {
  const what = row.maybe_on_pc ? MAYBE_ON_PC : '서버에 보내지 않아요';
  if (!(await confirmTwice(`이 입고(${row.units}대)를 버려요. ${what}`))) return;
  await run(row, { Discard: { confirms: 2 } }, msgEl);
}

function actionButtons(row, box, msgEl) {
  const b = (text, fn) => h('button', { onclick: fn }, text);
  const map = {
    resend: () => b('다시 보내기', () => run(row, 'Resend', msgEl)),
    choose_place: () => b('위치 고르기', () => choosePlace(row, box, msgEl)),
    drop_blocked: () => b('막힌 번호 빼기', () => dropBlocked(row, box, msgEl)),
    as_me: () => b('내 이름으로 등록', () => run(row, 'AsMe', msgEl)),
    back_to_draft: () => b('고치기', () => backToDraft(row, msgEl)),
    discard: () => b('버리기', () => discard(row, msgEl)),
  };
  return (row.actions || []).filter((a) => map[a]).map((a) => map[a]());
}

function rowCard(row, status) {
  const msgEl = h('p', { class: 'small', hidden: true });
  const box = h('div', { class: 'inv-extra', hidden: true });
  const fixing = row.state === 'needs_fix';
  const lines = [];
  if (status && status.update_needed) lines.push(h('div', { class: 'notice' }, '앱을 업데이트하면 보내요'));
  if (fixing) lines.push(h('div', { class: 'error' }, `고칠 것이 있어요 · ${(row.fix && row.fix.message) || ''}`));
  else lines.push(h('div', { class: 'muted' }, row.hold ? HOLD[row.hold] || '보내는 중이에요' : '보내는 중이에요'));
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
          await app.refresh();
          await openOutbox();
        }
      },
    }, '이름·비밀번호 넣기');
  } else if (row.hold === 'login') {
    // 로그인하면 보내기 대기로 돌아와요.
    login = h('button', { onclick: () => app.toLogin(() => openOutbox()) }, '로그인');
  }
  return h('article', { class: 'card row-card' },
    h('div', { class: 'title' }, `${row.supplier || '거래처 모름'} · ${row.units}대`),
    h('div', { class: 'small muted' }, [when(row.registered_at), row.by].filter(Boolean).join(' · ')),
    lines,
    h('div', { class: 'row-buttons' }, actionButtons(row, box, msgEl), login),
    box,
    msgEl);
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
  const waiting = rows.filter((r) => r.state === 'sending' || r.state === 'needs_fix');
  fill($('outbox-list'), waiting.length ? waiting.map((r) => rowCard(r, status)) : h('p', { class: 'muted' }, '보낼 입고가 없어요.'));
  const unreadable = (status && status.outbox && status.outbox.unreadable) || 0;
  say($('outbox-unreadable'), unreadable > 0 ? `읽지 못한 입고 ${unreadable}건` : '');
}

export function initOutbox(a) {
  app = a;
}
