// [찍어서 처리](설계 4장): 박스를 찍으면 서버가 알려 준 할 일을 줄마다 눌러 처리해요. 줄 묶음·제목·번호 글은 Rust(look_view)가 만들어요.
// 찍기 초안(inv_act_*)은 찍다가 앱이 꺼져도 이어요. 일 번호는 Rust가 만들어요(inv_new_id). 글은 늘 textContent로만 넣어요.
import { call, lostScan, scanner } from './api.js';
import { REASONS, confirmDetail, expectLeft, expectProgress, moreLabel, openCount } from './app-extra.js';
import { $, choose, confirmOnce, fill, h, say, show } from './dom.js';
import { askPerson } from './login.js';
import { pasteSheet } from './paste.js';
import { pastedText, pastedUnits } from './paste-rules.js';

const gp0 = () => window.gp0;

/** 단추가 없는 줄(공용 폰도 [이름 넣고 처리]가 없어요). */
const NO_BUTTONS = ['customer_out_elsewhere', 'out_returned', 'unknown'];
const OFFLINE_HEAD = '서버에 못 닿았어요. 판매(개통)만 할 수 있어요';
const QUEUED = '보내기 대기에 넣었어요(연결되면 보내요)';
const QUEUED_SEND = '보내기 대기에 넣었어요(연결되면 보내요). 카톡은 받는 매장에 직접 알려 주세요';
const PERSON_TEXT = '이 일을 처리할 사람의 이름과 비밀번호를 넣어 주세요';
/** 막힌 일의 결과 칸 한 줄: [더 찍기]·[다시 알아보기]로 줄이 다시 그려져도 그 일은 남아 있어요(전체 점검 U4-9). */
const FIX_WAIT = '이 일은 보내지 못한 채 [보내기 대기]에 남아 있어요. 거기서 고치거나 버려 주세요';
/** 받은 판매 줄의 결과 칸 한 줄: 앱에는 판매를 되돌리는 단추가 없어요(나감 취소는 PC의 관리자만, 설계 그대로). */
const SELL_UNDO = '잘못 눌렀으면 관리자에게 PC [번호 찾기]의 [나감 취소]를 부탁해 주세요';
const LISTS_WAIT = '위치 목록을 받는 중이에요…';
/** 방금 [빼기]한 폰이 든 단추를 눌렀어요(LEFT-13). */
const PULLED = '방금 뺀 폰이 있어서 보내지 않았어요. 줄을 새로 그린 뒤 다시 눌러 주세요';
/** 보내는 중에 나갔다가 새로 연 목록에 그 폰이 또 찍혔어요(LEFT-15). */
const SENT_WAIT = '방금 보낸 폰이에요. 답을 기다리는 중이에요';
const emptyDraft = () => ({ units: [], place_id: null, place_reason: null, expect: null });

let app = null;
let draft = emptyDraft();
/** 지금 보이는 look 보기 `{place, offline, shared, note, rows}`. */
let view = null;
/** 이 화면을 연 뒤 처리한 일이 있어요(초안이 비면 주 단추가 [다음 손님 찍기]). */
let doneAny = false;
/** [다시 알아보기]를 보여요: 못 닿았거나 출근 확인 글이 있거나 물어보기에 실패했을 때. */
let relookable = false;
/** 알아보기 차례: 늦게 온 예전 답은 버려요(그 뒤의 화면을 덮지 않게, 전체 다시 점검 A2). */
let lookGen = 0;
/**
 * 보내는 중이거나 방금 답이 온 줄: `{ctx, card, units, done}`(`done`은 답이 온 차례, 보내는 중이면 null). 일마다 서버가 근무를 물어봐서 답이 몇 초
 * 걸려요. 그사이 [빼기] · [더 찍기] · [매장이 달라요]로 줄을 다시 그려도 이 카드는 남겨요: 파는 중인 폰이 단추가 살아 있는 줄로 다시 뜨거나,
 * 답(했어요 · 거절 글)이 지워진 카드에 적혀 안 보이지 않게(HANDAPP-7 · X1). 새로 연 목록에는 그 폰이 또 찍혔을 때만 다시 보여요(LEFT-15).
 */
let busy = [];
/** 다시 그리는 일이 시작된 때와 답이 온 때의 차례(늘기만 해요). */
let tick = 0;
/** 지금 보이는 줄을 그린 차례. 찍지 않고 돌아왔으면 이 차례로 다시 그려서, 끝난 줄과 그 줄의 [카톡으로 보내기]를 지우지 않아요. */
let drawn = 0;

/** 단추 글에서 ` k대`(줄의 일부)를 뺀 글. */
const baseLabel = (b) => b.label.replace(/ \d+대$/, '');
const sameUnit = (a, b) => a.brand === b.brand && a.number === b.number;
/** 보내기 대기에 넣은 줄의 글. 앱이 옛 판이라 서버가 안 받으면 연결돼도 못 보내요(APPSTOCK-9). 상태를 새로 받은 뒤에 불러요. */
function queued(kind) {
  const text = kind === 'send' ? QUEUED_SEND : QUEUED;
  return app.status && app.status.update_needed ? text.replace('연결되면', '앱을 업데이트하면') : text;
}
const bare = (u) => ({ brand: u.brand, number: u.number });

async function saveDraft() {
  await call('inv_act_set', { draft });
}

/** 지금 보내는 중인 번호. */
const sending = () => busy.filter((x) => x.done === null && x.card.isConnected).flatMap((x) => x.units);
/** 찍은 번호: 초안과 보내는 중인 번호(보내는 번호는 초안에서 바로 빼지만, 답이 올 때까지는 찍은 번호로 세요). */
const scanned = () => [...draft.units, ...sending()];

/**
 * 줄을 다시 그려도 맨 위에 남을 줄: 아직 보내는 중이거나, 그 다시 그리기가 시작된 뒤(`since`)에 답이 온 것(카메라를 여는 사이에 온 답도
 * 돌아와서 한 번은 봐요). 그 전에 답을 본 줄은 전처럼 사라져요.
 */
const stays = (x, since) => x.card.isConnected && (x.done === null || x.done > since);

/** 줄을 다시 그릴 때 맨 위에 남길 카드. 새 목록을 열어 화면에 없는 줄도 답이 올 때까지는 기억해요(LEFT-15). */
function keptCards(since) {
  const kept = busy.filter((x) => stays(x, since));
  busy = busy.filter((x) => x.done === null || kept.includes(x));
  return kept.map((x) => x.card);
}

/** 그 카드의 단추([번호] · [빼기]까지)를 모두 숨기거나 다시 보여요. */
function hideButtons(ctx, on) {
  for (const x of ctx.card.querySelectorAll('button')) x.hidden = on;
}

/**
 * [처음]으로 나갔다가 새로 연 목록에 보내는 중인 폰이 또 찍혔으면, 단추가 살아 있는 새 줄 대신 그 줄을 단추 없이 다시 보여요. 답은 전처럼 그 줄에
 * 적혀요(LEFT-15). 카메라를 연 사이에 온 답도 못 본 답이라 보여요.
 */
function showAgain(since) {
  for (const x of busy) {
    if (x.card.isConnected || (x.done !== null && x.done <= since) || !x.units.some((u) => draft.units.some((d) => sameUnit(d, u)))) continue;
    $('act-rows').prepend(x.card);
    if (x.done !== null) continue;
    hideButtons(x.ctx, true);
    say(x.ctx.msgEl, SENT_WAIT, 'wait');
  }
}

/**
 * 맨 위에 남을 줄의 박스가 앞에 그대로 놓여 또 찍혔으면 초안에서 빼요. 폰에 남은 초안에서도 빼야, 답을 본 뒤의 [더 찍기]나 첫 화면 '하던 일'에 단추가
 * 살아 있는 줄로 되살아나지 않아요.
 */
async function dropHeld(since) {
  showAgain(since);
  const held = busy.filter((x) => stays(x, since)).flatMap((x) => x.units);
  const fresh = draft.units.filter((x) => !held.some((u) => sameUnit(u, x)));
  if (fresh.length === draft.units.length) return;
  draft.units = fresh;
  await saveDraft();
}

/**
 * 한 번 찍기: 표시 적기 → 찍는 화면 → 초안에 붙이기 → 받았다고 알리기. 못 찍었으면 표시만 지우고 그 글을 던져요. `since`는 이 찍기가 시작된
 * 차례예요.
 */
async function scanRound(since, fresh = null) {
  if (fresh) await fresh();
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
  await dropHeld(since);
}

/** 복사한 글의 번호를 찍은 것처럼 초안에 붙여요(PA-3). 넣은 뒤의 글을 돌려줘요. 창을 그냥 닫았으면 null이고 아무것도 안 바꿔요. */
async function pasteRound(since, fresh) {
  const got = await pasteSheet((text, pasted) => pastedUnits(text, scanned(), pasted));
  if (!got) return null;
  await fresh();
  draft = await call('inv_act_attach', { scan: { phones: got.phones } });
  await dropHeld(since);
  return pastedText(got);
}

function renderHead() {
  $('act-head').textContent = view.offline ? OFFLINE_HEAD : view.place && view.place.name ? `${view.place.name}에서 처리해요` : '';
  say($('act-note'), view.note || '', '');
  $('btn-act-place').hidden = !!view.offline;
}

/**
 * 아래 띠 주 단추: 남은 번호가 있으면 [더 찍기], 다 처리했으면 [다음 손님 찍기](새 초안), 아직 안 찍었으면 [찍기].
 * 다 처리했어도 받을 이동에 남은 폰이 있으면 [남은 폰 찍기]예요(새 초안도 그 이동을 맞춰 봐요, 전체 점검 U4-4).
 */
function setMore() {
  $('btn-act-more').textContent = moreLabel(scanned().length, doneAny, draft.expect);
  $('btn-act-relook').hidden = !(relookable && draft.units.length);
}

/** 받을 이동을 맞춰 보는 중이면(초안의 expect) 찍음·안 찍힘 또는 받음·남음과 그 번호 줄(설계 5-6). */
function renderExpect() {
  const p = expectProgress(draft.expect, scanned());
  $('act-expect-box').hidden = !p;
  $('act-expect').textContent = p ? p.text : '';
  fill($('act-expect-missing'), p ? p.missing.map((t) => h('li', {}, t)) : null);
}

/** 받기를 처리했으면 받음·보내기 대기를 Rust(act_draft_view)에서 다시 받아요: 서버가 막은 받기는 받음이 아니에요. */
async function reloadExpect(b) {
  if (!draft.expect || !['receive', 'receive_other'].includes(b.kind)) return;
  try {
    const fresh = await call('inv_act_draft');
    if (fresh && fresh.expect) draft.expect = fresh.expect;
  } catch {
    // 못 읽으면 전 글을 그대로 둬요(다음에 열 때 맞춰져요).
  }
}

/**
 * 초안의 번호로 다시 look해서 줄을 그려요. `since`는 이 다시 그리기가 시작된 차례예요(찍기처럼 앞에 한 일이 있으면 그 일이 시작된 때).
 * `note`(못 꺼낸 목록 · 못 찍은 까닭)는 서버 답을 기다리지 않고 바로 보이고, 답이 와도 남아요(LEFT-6). `askWork`면 오늘 근무를 먼저 새로
 * 물어요: 서버의 look은 저장된 근무만 봐서, 출근 전에 앱을 켠 사람은 출근을 찍고 다시 알아봐도 단추가 없었어요(FLOWALL-1). 못 물어도 이어 가요.
 */
async function refreshLook(since = ++tick, note = '', askWork = false) {
  drawn = since;
  const gen = ++lookGen;
  const msg = $('act-msg');
  const noted = (text) => [note, text].filter(Boolean).join(' · ');
  $('act-place-box').hidden = true;
  relookable = false;
  setMore();
  renderExpect();
  if (!draft.units.length) {
    view = null;
    $('act-head').textContent = '';
    say($('act-note'), '');
    $('btn-act-place').hidden = true;
    say(msg, note);
    const kept = keptCards(since);
    fill($('act-rows'), kept.length ? kept : h('p', { class: 'muted' }, '찍은 폰이 없어요.'));
    return;
  }
  say(msg, noted('알아보는 중이에요…'), note ? 'error' : 'wait');
  const asked = draft.units.map(bare);
  let fresh;
  if (askWork) {
    await call('inv_me').catch(() => {});
    if (gen !== lookGen) return;
  }
  try {
    fresh = await call('inv_look', { units: asked, placeId: draft.place_id, actionId: null });
  } catch (e) {
    if (gen !== lookGen) return;
    say(msg, noted(e.message));
    relookable = true;
    setMore();
    return;
  }
  if (gen !== lookGen) return;
  // 알아보는 사이에 어떤 줄을 처리했으면(번호가 초안에서 빠짐) 그 폰이 든 답은 그리지 않고 지금 번호로 다시 물어요.
  if (asked.length !== draft.units.length || asked.some((u) => !draft.units.some((x) => sameUnit(x, u)))) {
    await refreshLook(since, note);
    return;
  }
  view = fresh;
  say(msg, note);
  // 끊겼을 때·출근 확인 글이 있을 때 [다시 알아보기]: 같은 번호로 다시 물어봐요(설계 5-6).
  relookable = !!view.offline || (!view.shared && !!view.note);
  setMore();
  renderHead();
  fill($('act-rows'), keptCards(since), (view.rows || []).map((r) => rowCard(r, null)));
}

/** 그 줄의 처리 단추를 막거나 풀어요(막힌 단추는 흐려 보여요). */
function lockRow(ctx, on) {
  for (const x of ctx.buttons.querySelectorAll('button')) x.disabled = on;
}

/** 줄을 그릴 때 초안에 있던 폰(`ctx.mine`) 가운데 그 뒤에 [빼기]한 것이 `units`에 있나. */
const pulled = (ctx, units) => units.some((u) => ctx.mine.some((x) => sameUnit(x, u)) && !draft.units.some((x) => sameUnit(x, u)));

/** 번호 [빼기]: 초안에서 빼고 다시 봐요. 줄을 새로 그릴 때까지 그 줄의 처리 단추를 막아요: 옛 줄의 단추는 뺀 폰까지 보내요(LEFT-13). */
async function dropUnit(u, ctx) {
  const since = ++tick;
  const had = draft.units.some((x) => sameUnit(x, u));
  draft.units = draft.units.filter((x) => !sameUnit(x, u));
  if (had && !busy.some((x) => x.card === ctx.card)) {
    lockRow(ctx, true);
    ctx.box.hidden = true; // 열어 둔 받을 곳 · 사유 칸의 단추도 옛 줄의 단추예요
    fill(ctx.box);
    say(ctx.msgEl, '');
  }
  try {
    await saveDraft();
  } catch (e) {
    // 폰에 못 남겼으면 빼지 못한 것이에요: 줄을 새로 그리지 않으니 번호를 되돌리고, 그 줄에서 뺀 폰이 없으면 단추를 풀어요.
    if (had && ctx.card.isConnected && !draft.units.some((x) => sameUnit(x, u))) draft.units.push(bare(u));
    if (!pulled(ctx, ctx.mine)) lockRow(ctx, false);
    say($('act-msg'), e.message);
    return;
  }
  await refreshLook(since);
}

/** 줄 안의 칸에 고르기·사유를 열고 [취소]면 null. `above`는 칸 위에 두는 것(사유 단추). */
function askInBox(box, msgEl, field, input, goText, read, above = null) {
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
    fill(box, above, h('label', { class: 'field' }, field, input), h('div', { class: 'row-buttons' }, go, cancel));
    box.hidden = false;
  });
}

/**
 * [다른 매장으로 보내기]의 받을 곳(위치 목록에서 일하는 곳을 뺀 것): `{id, name}`, [취소]면 null. 개통실·공용 폰은 보기에 일하는 곳이
 * 없어서 그 줄의 지금 위치(`row.place`)를 빼요: 지금 있는 곳을 고르면 서버가 거절해요(전체 점검 SRVSTOCK-2). 둘 다 없으면(옛 답) 모두 보여요.
 */
async function pickPlace(ctx) {
  const { box, msgEl, row } = ctx;
  let lists = null;
  let why = '';
  // 목록을 받는 동안 그 줄의 단추를 막고 글을 보여요: 글이 없으면 안 눌린 줄 알고 또 눌러요(HANDAPP-14).
  lockRow(ctx, true);
  say(msgEl, LISTS_WAIT, 'wait');
  try {
    lists = await call('inv_lists');
  } catch (e) {
    why = `위치 목록을 받지 못했어요: ${e.message}`;
  }
  // 기다리는 사이에 이 줄을 다른 단추로 보냈으면 칸을 열지 않아요(파는 폰의 일이 또 나가지 않게).
  if (busy.some((x) => x.card.contains(box))) return null;
  // 그사이 이 줄에서 [빼기]했으면 막힌 채로 둬요(LEFT-13).
  if (pulled(ctx, ctx.mine)) {
    say(msgEl, PULLED);
    return null;
  }
  lockRow(ctx, false);
  say(msgEl, why);
  if (!lists) return null;
  const here = view && view.place ? view.place.place_id : row.place;
  const places = (lists.places || []).filter((p) => p.place_id !== here);
  const sel = h('select', {}, h('option', { value: '' }, '받을 곳을 골라 주세요'), places.map((p) => h('option', { value: p.place_id }, p.name)));
  return askInBox(box, msgEl, '받을 곳', sel, '보내기', () => {
    const p = places.find((x) => String(x.place_id) === sel.value);
    if (!p) {
      say(msgEl, '받을 곳을 골라 주세요');
      return null;
    }
    return { id: p.place_id, name: p.name };
  });
}

/** 사유 칸. 칸 위 자주 쓰는 사유 단추(REASONS)를 누르면 칸을 채워요(고칠 수 있어요). */
function askReason(box, msgEl, kind) {
  const input = h('input', { maxlength: 200, autocomplete: 'off' });
  const chips = (REASONS[kind] || []).map((t) => h('button', {
    class: 'chip',
    onclick: () => {
      input.value = t;
      input.focus();
    },
  }, t));
  return askInBox(box, msgEl, '사유', input, '처리하기', () => {
    const r = input.value.trim();
    if (!r) {
      say(msgEl, '사유를 넣어 주세요');
      return null;
    }
    return r;
  }, chips.length ? h('div', { class: 'chips' }, chips) : null);
}

/** 처리한 줄: 그 자리에서 글이 바뀌어요. */
function showResult(b, r, ctx) {
  const row = (r && r.row) || {};
  const n = b.units.length;
  hideButtons(ctx, false);
  ctx.box.hidden = true;
  fill(ctx.result);
  if (row.state === 'received') {
    say(ctx.msgEl, `${baseLabel(b)} ${n}대 했어요`, '');
    if (b.kind === 'sell') fill(ctx.result, h('p', { class: 'small muted' }, SELL_UNDO));
    // 받은 보내기만: 받는 매장에 보낼 카톡 글(설계 4-4).
    fill(ctx.buttons, b.kind === 'send' && row.batch_id
      ? h('button', { onclick: () => kakaoMove(row.batch_id, ctx) }, '카톡으로 보내기')
      : null);
  } else if (row.state === 'needs_fix') {
    const fix = row.fix || {};
    const units = Array.isArray(fix.units) ? fix.units.filter((u) => u && typeof u === 'object') : [];
    fill(ctx.result,
      h('div', { class: 'error' }, fix.message || ''),
      units.length ? h('ul', { class: 'small' }, units.map((u) => h('li', {}, [u.number, u.message].filter(Boolean).join(' · ')))) : null,
      h('p', { class: 'small act-fix-wait' }, FIX_WAIT));
    say(ctx.msgEl, '');
    const drop = (row.actions || []).includes('drop_blocked')
      ? h('button', { onclick: () => dropBlocked(b, row, ctx) }, '안 되는 번호 빼고 다시 보내기')
      : null;
    fill(ctx.buttons, drop);
  } else {
    fill(ctx.buttons);
    say(ctx.msgEl, queued(b.kind), '');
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
  const left = b.units.filter((u) => !((row.fix && row.fix.units) || []).some((x) => x && sameUnit(x, u)));
  const buttons = ctx.buttons.querySelectorAll('button');
  for (const x of buttons) x.disabled = true;
  say(ctx.msgEl, '하는 중이에요…', 'wait');
  // 이 답도 몇 초 걸려요: press()처럼 그사이 [더 찍기]로 줄을 다시 그려도 이 카드와 답이 남아요. 벌써 또 찍은 폰은 초안에서 빼요.
  const going = { ctx, card: ctx.card, units: left, done: null };
  busy.push(going);
  setMore();
  try {
    await dropHeld(tick);
    await call('inv_fix', { batchId: row.batch_id, action: { DropBlocked: { count_reason: null } } });
    const rows = await call('inv_outbox');
    const now = rows.find((x) => x.batch_id === row.batch_id) || { state: 'sending' };
    await reloadExpect(b);
    await app.refresh();
    showResult({ ...b, units: left }, { row: now }, ctx);
  } catch (e) {
    hideButtons(ctx, false);
    for (const x of buttons) x.disabled = false;
    say(ctx.msgEl, e.message);
  }
  going.done = ++tick;
  setMore();
  renderExpect();
}

/** 처리 단추를 눌렀어요: (받을 곳·사유) → 한 번 확인 → 일 번호 → inv_act. */
async function press(b, ctx) {
  say(ctx.msgEl, '');
  let to = null;
  let reason = null;
  if (b.kind === 'send') {
    to = await pickPlace(ctx);
    if (to === null) return;
  }
  if (b.reason) {
    reason = await askReason(ctx.box, ctx.msgEl, b.kind);
    if (reason === null) return;
  }
  if (pulled(ctx, b.units)) return say(ctx.msgEl, PULLED);
  // 확인 글 둘째 줄: 보내기는 모델과 받을 매장, '오는 중' 줄의 판매는 받기와 헷갈리지 않게(설계 5-6), 나머지는 모델 요약.
  const question = `${baseLabel(b)} ${b.units.length}대를 처리할까요?`;
  const detail = confirmDetail(b.kind, ctx.row.group, b.units, to ? to.name : null);
  if (!(await confirmOnce(detail ? `${question}\n${detail}` : question))) return;
  // 묻는 사이에 늦게 온 알아보기가 줄을 새로 그렸으면 보내지 않아요: 이 카드는 화면에 없어서 답을 볼 수 없어요.
  if (!ctx.card.isConnected) {
    say($('act-msg'), '줄을 새로 그려서 보내지 않았어요. 그 줄에서 다시 눌러 주세요');
    return;
  }
  if (pulled(ctx, b.units)) return say(ctx.msgEl, PULLED);
  // 공용 폰: 이름을 한 번 넣고 받은 일 번호는 일 하나에만 써요. 누르는 순간 같이 받은 다른 줄은 다시 이름을 물어요. 답을 기다리는 사이에 그
  // 줄을 누르거나 열어 둔 사유 칸으로 이어 가면, 같은 번호라 서버에 가지 않은 일이 '했어요'로 보여요(RACE-1).
  if (ctx.bound) {
    if (ctx.bound.used) {
      rearm(ctx);
      say(ctx.msgEl, '이 줄은 이름을 다시 넣고 처리해 주세요');
      return;
    }
    ctx.bound.used = true;
    for (const c of ctx.bound.cards) if (c.card !== ctx.card) rearm(c);
  }
  for (const x of ctx.buttons.querySelectorAll('button')) x.disabled = true;
  ctx.box.hidden = true; // 다른 단추로 열어 둔 칸도 닫아요
  fill(ctx.box);
  say(ctx.msgEl, '보내는 중이에요…', 'wait');
  // 보내는 번호는 바로 초안에서 빼요(Rust act()도 보내기 전에 빼요): 그사이 다시 그리거나 저장하는 초안에 들지 않게. 못 남겼으면 되돌려요.
  const going = { ctx, card: ctx.card, units: b.units, done: null };
  busy.push(going);
  const taken = draft.units.filter((x) => b.units.some((u) => sameUnit(u, x)));
  draft.units = draft.units.filter((x) => !taken.includes(x));
  try {
    const id = ctx.bound ? ctx.bound.id : await call('inv_new_id');
    const req = {
      action_id: id, kind: b.kind, units: b.units, to_place_id: to ? to.id : null, reason, note: null,
      place_id: draft.place_id, place_reason: draft.place_reason,
    };
    const r = await call('inv_act', { req });
    // 처리한 번호는 초안에서 빠져요(Rust act()와 같은 규칙): 다시 볼 때 판 폰이 '⚠ 철회 재입고'로 뜨지 않아요.
    draft.units = draft.units.filter((x) => !b.units.some((u) => sameUnit(u, x)));
    await reloadExpect(b);
    doneAny = true;
    await app.refresh();
    showResult(b, r, ctx);
    going.done = ++tick;
  } catch (e) {
    // 폰에 남기기 전에 막힌 것이라 보낸 것이 없어요: 번호를 초안에 되돌리고(그사이 새로 연 목록이면 그대로 둬요) 다시 누를 수 있게 해요.
    busy = busy.filter((x) => x !== going);
    hideButtons(ctx, false);
    if (ctx.card.isConnected) draft.units.push(...taken.filter((u) => !draft.units.some((x) => sameUnit(x, u))));
    if (ctx.bound && e.code === 'action_used') {
      rearm(ctx); // 이미 쓴 일 번호예요: 그 단추를 그대로 두면 같은 글만 되풀이돼요
    } else {
      if (ctx.bound) ctx.bound.used = false;
      for (const x of ctx.buttons.querySelectorAll('button')) x.disabled = false;
    }
    say(ctx.msgEl, e.message);
  }
  setMore();
  renderExpect();
}

/** 처리 단추. '오는 중' 줄은 [받기]가 줄 너비 파란 단추, 나머지는 그 아래 작은 단추(설계 5-6). */
function actButton(b, ctx) {
  const cls = ['act-do'];
  if (b.warn) cls.push('warn');
  if (ctx.row.group === 'incoming_here') cls.push(b.kind === 'receive' ? 'primary act-main' : 'act-sub');
  return h('button', { class: cls.join(' '), onclick: () => press(b, ctx) },
    b.warn ? h('span', { 'aria-hidden': 'true' }, '⚠ ') : null,
    b.label);
}

/** 공용 폰의 [이름 넣고 처리]: 새 일 번호 → 이름·비밀번호 → 그 줄 번호만 그 열쇠로 다시 look → 그 줄을 단추 있는 줄로 바꿔요. */
async function named(ctx) {
  const { row, card, msgEl } = ctx;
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
  // 그사이 이 줄에서 [빼기]했으면 뺀 폰이 든 채로 단추 달린 줄이 되지 않게 해요(LEFT-13). 줄은 [빼기]가 새로 그려요.
  if (pulled(ctx, ctx.mine)) return say(msgEl, PULLED);
  const bound = { id, cards: [] };
  const cards = (v.rows || []).map((r) => rowCard(r, bound));
  if (cards.length) card.replaceWith(...cards);
}

/** 그 줄을 [이름 넣고 처리]로 되돌려요. 열어 둔 사유 · 받을 곳 칸도 닫아요. */
function rearm(c) {
  c.box.hidden = true;
  fill(c.box);
  say(c.msgEl, '');
  if (NO_BUTTONS.includes(c.row.group)) fill(c.buttons);
  else fill(c.buttons, h('button', { onclick: () => named(c) }, '이름 넣고 처리'));
  if (pulled(c, c.mine)) lockRow(c, true); // [빼기]한 줄은 새로 그릴 때까지 막아 둬요
}

/** 한 줄: 제목과 [번호 ▾](번호마다 [빼기], 3대까지는 펼쳐 둬요) · 아래 글 · 단추 · 결과. `bound`는 공용 폰에서 받은 일 열쇠의 줄. */
function rowCard(row, bound) {
  const msgEl = h('p', { class: 'small act-msg', hidden: true });
  const box = h('div', { class: 'inv-extra', hidden: true });
  const result = h('div', { class: 'act-result' });
  const open = openCount((row.units || []).length);
  const list = h('ul', { class: 'small act-units', hidden: !open },
    (row.units || []).map((u) => h('li', {}, h('span', {}, u.line), ' ', h('button', { class: 'link', onclick: () => dropUnit(u, ctx) }, '빼기'))));
  const toggle = h('button', {
    class: 'link act-toggle',
    'aria-expanded': open ? 'true' : 'false',
    onclick: () => {
      list.hidden = !list.hidden;
      toggle.setAttribute('aria-expanded', list.hidden ? 'false' : 'true');
      toggle.textContent = list.hidden ? '번호 ▾' : '번호 ▴';
    },
  }, open ? '번호 ▴' : '번호 ▾');
  const buttons = h('div', { class: 'row-buttons act-buttons' });
  const card = h('article', { class: 'card row-card act-row', 'data-group': row.group },
    h('div', { class: 'act-head-row' }, h('span', { class: 'act-title' }, row.title), toggle),
    list,
    row.note ? h('div', { class: 'small muted act-note' }, row.note) : null,
    buttons,
    box,
    result,
    msgEl);
  const mine = (row.units || []).filter((u) => draft.units.some((x) => sameUnit(x, u)));
  const ctx = { card, row, buttons, box, result, msgEl, bound, mine };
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
  $('btn-act-place').disabled = true; // 기다리는 동안 또 누르면 목록을 또 받아요(HANDAPP-14)
  try {
    lists = await call('inv_lists');
  } catch (e) {
    say(msg, `위치 목록을 받지 못했어요: ${e.message}`);
    return;
  } finally {
    $('btn-act-place').disabled = false;
  }
  const sel = h('select', {}, h('option', { value: '' }, '위치를 골라 주세요'), (lists.places || []).map((p) => h('option', { value: p.place_id }, p.name)));
  if (draft.place_id != null) sel.value = String(draft.place_id);
  const reason = h('input', { maxlength: 200, autocomplete: 'off' });
  reason.value = draft.place_reason || '';
  const set = async (placeId, why) => {
    const since = ++tick;
    draft.place_id = placeId;
    draft.place_reason = why;
    try {
      await saveDraft();
    } catch (e) {
      say(msg, e.message);
      return;
    }
    await refreshLook(since);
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
 * [찍어서 처리]를 열어요. `scan: true`면 새 초안으로 바로 찍고(`expect`면 그 받을 이동과 맞춰 봐요), `units`면 그 번호로 초안을 채워요.
 * 둘 다 없으면 남은 초안을 봐요. `note`는 화면과 같이 보이는 알림이에요(찍다가 꺼진 목록).
 */
export async function openAct({ scan = false, units = null, expect = null, note = '' } = {}) {
  // 하던 처리(찍은 번호)가 남아 있으면 말없이 지우지 않고 먼저 물어요. [이어서 하기]·뒤로 가기는 그 초안을 열어요.
  if (scan || units) {
    let kept = 0;
    try {
      const cur = await call('inv_act_draft');
      kept = cur && Array.isArray(cur.units) ? cur.units.length : 0;
    } catch {
      kept = 0;
    }
    if (kept) {
      const fresh = units
        ? await choose(`하던 처리 ${kept}대가 있어요. 지우고 이 번호로 새로 할까요?`, '새로 하기', '이어서 하기')
        : await choose(`하던 처리 ${kept}대가 있어요. 지우고 새로 찍을까요?`, '새로 찍기', '이어서 하기');
      if (!fresh) return openAct();
    }
  }
  show('inv-act');
  doneAny = false;
  say($('act-msg'), note);
  fill($('act-rows'));
  const since = ++tick;
  let err = null;
  // 처음 찍은 것이 초안에 들어가기 전에 [더 찍기]가 눌리면 빈 초안이 그것을 덮어요(마지막 확인 LASTAPP-4)
  $('btn-act-more').disabled = true;
  try {
    if (units) {
      draft = { ...emptyDraft(), units: units.map(bare) };
      await saveDraft();
    } else if (scan) {
      draft = { ...emptyDraft(), expect };
      await saveDraft();
      await scanRound(since);
    } else {
      draft = { ...emptyDraft(), ...(await call('inv_act_draft')) };
    }
    if (!scan) await dropHeld(since);
  } catch (e) {
    err = e;
  } finally {
    $('btn-act-more').disabled = false;
  }
  await refreshLook(since, [note, err && err.message].filter(Boolean).join(' · '));
}

/**
 * 켤 때 [찍어서 처리]를 찍다가 앱이 꺼졌으면(status.scan_for == 'act'): 남은 결과를 그 초안에 붙이고 받았다고 알려요.
 * 돌려주는 것은 그 화면을 여는 일이에요(로그인이 먼저 필요하면 로그인 뒤에).
 */
export async function resumeActScan() {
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
    draft = await call('inv_act_attach', { scan: live || { phones: [] } });
    if (live) gp0().ack(live.ack);
  } catch (e) {
    err = e;
    if (live && e.code === 'too_many') gp0().ack(live.ack);
  }
  const note = [err && err.message, lost].filter(Boolean).join(' · '); // 붙이기 오류를 못 꺼낸 목록 알림이 가리지 않게
  return () => openAct({ note });
}

export function initAct(a) {
  app = a;
  const more = async (one) => {
    const btn = $('btn-act-more');
    if (btn.disabled) return;
    const before = drawn;
    const since = ++tick;
    btn.disabled = true;
    // [다음 손님 찍기]: 다 처리한 초안은 새 초안으로(다른 위치·사유도 지워요). 받을 이동에 남은 폰이 있으면([남은 폰 찍기])
    // 그 이동은 새 초안에 이어 둬요(나눠 받기, 전체 점검 U4-4).
    const fresh = async () => {
      if (scanned().length) return;
      draft = { ...emptyDraft(), expect: expectLeft(draft.expect) ? draft.expect : null };
      await saveDraft();
    };
    let err = null;
    let note = '';
    try {
      note = await one(since, fresh);
    } catch (e) {
      err = e;
    }
    if (note === null) { // 붙여넣기 창을 그냥 닫았어요
      btn.disabled = false;
      return;
    }
    await refreshLook(err ? before : since, err ? err.message : '');
    if (!err && note && $('act-msg').hidden) say($('act-msg'), note, ''); // 알아보지 못한 까닭이 보이면 가리지 않아요
    btn.disabled = false;
  };
  $('btn-act-more').addEventListener('click', () => more(scanRound));
  $('btn-act-paste').addEventListener('click', () => more(pasteRound));
  $('btn-act-place').addEventListener('click', choosePlace);
  // 출근 확인 글이 떠 있으면(직원) 오늘 근무부터 새로 물어요.
  $('btn-act-relook').addEventListener('click', () => refreshLook(undefined, '', !!view && !view.shared && !!view.note));
  // [처음]·폰 뒤로 가기는 초안을 지우지 않아요(첫 화면 '하던 일'에 남아요, 화면 U4). 첫 화면으로 가는 일은 main.js가 해요.
}
