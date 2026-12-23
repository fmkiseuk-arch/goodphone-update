// 입고 1/3(거래처·받은 방식·송장·대수·위치·비고·통신사) → [찍기] → 2/3(폰 목록·판정·통신사·불량·다시 치기) → 3/3([등록]).
// 2/3의 폰 목록은 0단계 결과 화면의 카드·모델 이름·[이름 고치기]를 그대로 써요(gp0.renderPhones, 컨트롤러 결정 a).
import { call, lostScan, scanner } from './api.js';
import { $, brandCode, carrierName, choose, confirmOnce, confirmTwice, fill, h, say, show, showing, when } from './dom.js';
import { askPerson } from './login.js';
import { carrierFollow, fixFirst, intakeBar } from './app-extra.js';

/** 미리 검사 판정의 화면 글(약속 1-7). */
const VERDICT = {
  new: '새로 들어옴',
  blocked: '막힘',
  blocked_other_model: '같은 번호 다른 모델?',
  rejected_before: '예전에 반려',
  out_before: '예전에 나감',
  invalid: '번호 규칙에 안 맞음',
};
const BLOCKING = new Set(['blocked', 'blocked_other_model']);
/** 손으로 넣은 번호(한 번 더 쳐야 해요). */
const MANUAL = new Set(['직접', '고침']);
const NO_LISTS = { suppliers: [], carriers: [], places: [] };
/** 1/3·2/3에서 거래처·위치·통신사 목록의 답을 기다리는 동안의 글. */
const LISTS_WAIT = '목록을 받는 중이에요…';
const PLACE_WAIT = '고른 위치(이름을 아직 못 받았어요)';
const SUPPLIER_WAIT = '고른 거래처(이름을 아직 못 받았어요)';
/** 오늘 근무를 아직 못 받았을 때의 위치 글(첫 화면 근무 줄과 같아요). 위치를 안 골랐으면 서버가 [등록] 때 오늘 근무로 정해요(NO_TODAY). */
const NO_TODAY_WORK = '오늘 근무 위치를 아직 못 받았어요';
const NO_TODAY = `${NO_TODAY_WORK}(등록할 때 오늘 근무 매장으로 정해져요)`;
/** 오늘 출근을 아직 안 찍었을 때의 위치 글. 서버는 이때 제때 보낸 입고를 위치를 골랐어도 안 받아요(server/src/intake/place.rs의 decide_place). */
const NOT_IN = '아직 출근을 안 찍었어요. 출퇴근 앱에서 출근을 찍고 [등록]해 주세요';
const notIn = (work) => work.working === false && isToday(work.as_of);

let app = null;
let draft = null;
let lists = null;
/** 이 입고를 [등록]할 사람의 me(공용 폰은 시트에서 받은 것). */
let who = null;
/** 미리 검사의 답(못 했으면 null). */
let checked = null;
/** 미리 검사를 부른 차례: 앞 검사의 답이 뒤 검사의 답보다 늦게 오면 버려요(act.js의 lookGen처럼, APPSTOCK-X1). */
let checkGen = 0;
/** 위치 칸: office(늘 고름) · work(근무 위치, [매장이 달라요]면 고름) · unmapped(늘 고름) · unknown(보이지만 안 골라도 돼요: 서버가 소속으로 정해요). */
let placeNeed = 'work';
/** 1/3을 열 때의 통신사: 초안 값(stored, 찍은 폰이 받은 값)과 칸에 보인 값(shown, 바꿨는지 보려고요). */
let carrierFrom = null;
/** 고른 폰(brand|number). */
const picked = new Set();
/** 2/3 카드 차례(카드 data-i → 초안 phones 번호): 고칠 카드(막힘·번호 규칙·모델 모름)가 앞이에요(화면 U4). */
let order = [];
/** 3/3에 그려 둔 묶음과, [등록]을 보내고 답을 기다리는 묶음: 늦게 온 답이 그 사이에 시작한 다음 입고를 건드리지 않게 봐요(APPSTOCK-2). */
let at3 = null;
let registering = null;
/** 1/3을 연 차례: 늦게 온 목록의 답이 그 뒤에 다시 연 1/3을 건드리지 않게 봐요(APPSTOCK-4). */
let step1Gen = 0;
/** 1/3의 칸을 채운 묶음: 칸을 바꿀 때 저장하는 것은 이 묶음의 초안일 때만이에요(APPSTOCK-7). */
let filledFor = null;
/** 마지막 초안 저장: 다음 저장은 이것이 끝난 뒤에 해요. */
let saving = Promise.resolve();

const gp0 = () => window.gp0;
const keyOf = (dp) => `${dp.phone.brand}|${dp.phone.number}`;
const unitKey = (dp) => `${brandCode(dp.phone.brand)}|${dp.phone.number}`;

/** 그때(ms)가 오늘(한국 시간)인가요. */
function isToday(ms) {
  const day = (t) => Math.floor((t + 9 * 3_600_000) / 86_400_000);
  return day(ms) === day(Date.now());
}

/** [등록]할 사람의 me: 상태에 새로 온 것 먼저, 공용 폰은 시트에서 받은 것(who). 어제 받은 것일 수 있어서 근무는 as_of를 봐요. */
function meNow() {
  const now = app.status && app.status.me;
  return (now && now.person ? now : who) || {};
}

/** 지금 가진 목록(아직 못 받았으면 빈 목록). */
const ls = () => lists || NO_LISTS;
/** 목록을 한 번이라도 받았나요. */
const gotLists = () => !!lists && lists !== NO_LISTS;

/** 목록을 받아요. 못 받았으면 그 글을 돌려줘요(앞에서 받은 목록은 그대로 써요). */
async function loadLists() {
  try {
    lists = await call('inv_lists');
  } catch (e) {
    lists = ls();
    return `목록을 받지 못했어요: ${e.message}`;
  }
  redrawStep3(); // 3/3으로 간 뒤에 왔으면 거래처·위치 이름이 이제 보여요
  return null;
}

/** 초안을 차례대로 저장해요(늦게 끝난 앞 저장이 새 것을 덮거나 '찍는 중' 표시를 지우지 않게). */
function store(d) {
  const mine = saving.then(() => call('inv_draft_save', { draft: d }));
  saving = mine.catch(() => {});
  return mine;
}

async function save(msgEl) {
  try {
    await store(draft);
    return true;
  } catch (e) {
    const msg = msgEl || $('intake2-msg');
    // 보이는 글이 같은 까닭으로 시작하면 그대로 둬요: 찍다가 꺼진 목록 알림의 뒷말('앱을 완전히 껐다가 …')이 지워지지 않게(LEFT-6).
    if (msg.hidden || !msg.textContent.startsWith(e.message)) say(msg, e.message);
    return false;
  }
}

/** 거래처의 기본 통신사(지금 목록에 있을 때만). */
function defaultCarrier(supplierId) {
  const s = (ls().suppliers || []).find((x) => x.supplier_id === supplierId);
  return s && s.default_carrier && (ls().carriers || []).includes(s.default_carrier) ? s.default_carrier : null;
}

/** 번호로 고르는 칸(거래처·위치)을 목록으로 채우고 `chosen`을 골라요. 목록을 아직 못 받았으면 고른 것을 한 줄로 둬요(빈 칸이 초안에 옮겨져 지워지지 않게). */
function fillPick(sel, head, rows, chosen, waiting) {
  const v = chosen == null ? '' : String(chosen);
  fill(sel, h('option', { value: '' }, head), rows.map(([id, name]) => h('option', { value: id }, name)),
    v && !gotLists() ? h('option', { value: v }, waiting) : null);
  sel.value = [...sel.options].some((o) => o.value === v) ? v : '';
}

function fillSuppliers(chosen) {
  fillPick($('in-supplier'), '거래처를 골라 주세요', (ls().suppliers || []).map((s) => [s.supplier_id, s.name]), chosen, SUPPLIER_WAIT);
}

function fillPlaces(chosen) {
  fillPick($('in-place'), '위치를 골라 주세요', (ls().places || []).map((p) => [p.place_id, p.name]), chosen, PLACE_WAIT);
}

function fillCarriers(sel, chosen) {
  const cs = gotLists() || !chosen || chosen === 'unknown' ? ls().carriers || [] : [chosen];
  fill(sel, cs.map((c) => h('option', { value: c }, c)), h('option', { value: 'unknown' }, '모름'));
  sel.value = cs.includes(chosen) ? chosen : 'unknown';
}

// ---- 1/3 ----

/** 위치 줄의 글. 다른 위치를 골랐으면 그 위치로 들어가니 '오늘 근무 매장으로 정해져요'는 빼요. */
function placeText() {
  const me = meNow();
  const work = me.work || {};
  if (me.person && me.person.role === 'office') return '개통실은 입고 위치를 골라요';
  if (notIn(work)) return NOT_IN;
  if (work.unmapped) return `출퇴근 매장 '${work.store || ''}'이 재고 위치와 이어지지 않았어요. 위치와 사유를 넣어 주세요`;
  if (work.place_id && isToday(work.as_of)) return `근무 위치: ${work.place_name}`;
  return draft.place_id != null ? NO_TODAY_WORK : NO_TODAY;
}

/**
 * 1/3을 보고 있으면 위치 줄의 글만 새로 써요: 열어 둔 사이에 근무 매장 · 날짜 · 고른 위치가 바뀌었을 때 불러요(APPSTOCK-3). 고른 위치와 치던
 * 사유는 그대로예요. 위치를 꼭 골라야 하던 칸(office · unmapped)은 줄도 그대로 둬요: [찍기]는 고르라고 하는데 줄이 다른 말을 하지 않게요.
 */
function redrawPlaceLine() {
  if (showing() !== 'inv-intake1' || !draft || draft.batch_id !== filledFor) return;
  if (placeNeed === 'work' || placeNeed === 'unknown') $('place-line').textContent = placeText();
}

function fillPlace() {
  const me = meNow();
  const office = !!(me.person && me.person.role === 'office');
  const work = me.work || {};
  fillPlaces(draft.place_id != null ? draft.place_id : office ? me.default_place_id : null);
  $('in-place-reason').value = draft.place_reason || '';
  const pick = (on, reason) => {
    $('place-pick').hidden = !on;
    $('place-reason-box').hidden = !reason;
  };
  placeNeed = office ? 'office' : !work.place_id ? (work.unmapped ? 'unmapped' : 'unknown') : 'work';
  $('place-line').textContent = placeText();
  if (office) {
    $('btn-place-other').hidden = true;
    pick(true, false);
  } else if (!work.place_id) {
    $('btn-place-other').hidden = true;
    pick(true, true);
  } else {
    const differs = draft.place_id != null;
    $('btn-place-other').hidden = differs;
    pick(differs, differs);
  }
}

function fillStep1() {
  const d = draft;
  fillSuppliers(d.supplier_id);
  $('supplier-name-box').hidden = !(d.supplier_name && d.supplier_id == null);
  $('in-supplier-name').value = d.supplier_name || '';
  $('in-method').value = d.receive_method || 'parcel';
  $('in-tracking').value = d.tracking_no || '';
  $('in-declared').value = d.declared_count != null ? String(d.declared_count) : '';
  $('in-note').value = d.note || '';
  fillCarriers($('in-carrier'), d.carrier || defaultCarrier(d.supplier_id) || 'unknown');
  fillPlace();
  filledFor = d.batch_id;
  carrierFrom = { stored: d.carrier, shown: $('in-carrier').value };
  // 찍은 폰이 있으면(2/3에서 돌아왔으면) 다시 찍지 않고 2/3으로 갈 수 있어요.
  $('btn-to-2').hidden = !d.phones.length;
}

/**
 * 1/3의 통신사를 초안에 옮겨요. 바꿨으면, 전 통신사로 찍은 폰도 바꿀지 한 번 물어요(점검 MFLOWAPP-2).
 * 폰마다 찍을 때 통신사를 받으니 1/3 칸만 바꾸면 찍은 폰은 그대로예요. [바꾸기]면 초안만 고치고 저장은 부른 쪽이 해요.
 * 칸이 빠져 다시 눌러도, 물은 뒤 저장이 안 돼 다시 눌러도 같은 바뀜은 한 번만 물어요.
 * 답 없이 닫았으면(뒤로 가기) 거짓: 아무것도 바꾸지 않고 부른 쪽도 멈춰요. 다음에 다시 물어요(APPSTOCK-8).
 */
async function followCarrier() {
  const from = carrierFrom;
  const to = $('in-carrier').value;
  const changed = !!from && to !== from.shown;
  const f = changed ? carrierFollow(draft.phones, from.stored, to) : null;
  const yes = f ? await choose(f.question, '바꾸기', '그대로 두기') : true;
  if (yes === null) return false;
  draft.carrier = to;
  if (changed) carrierFrom = { stored: to, shown: to };
  if (f && yes) for (const dp of f.phones) dp.carrier = to;
  return true;
}

/** 1/3의 칸을 초안에 옮겨요(`id`를 주면 그 칸만). 빠진 것은 collect1이 따지고, 통신사는 followCarrier가 옮겨요. */
function copyStep1(d, id) {
  const on = (...ids) => !id || ids.includes(id);
  if (on('in-supplier', 'in-supplier-name')) {
    const sid = $('in-supplier').value;
    const other = $('supplier-name-box').hidden ? '' : $('in-supplier-name').value.trim();
    d.supplier_id = sid ? Number(sid) : null;
    d.supplier_name = !sid && other ? other : null;
  }
  if (on('in-method')) d.receive_method = $('in-method').value;
  if (on('in-tracking')) d.tracking_no = $('in-tracking').value.trim() || null;
  // 9999가 넘는 대수는 옮기지 않아요(앞의 대수 그대로 두고 collect1이 알려요).
  if (on('in-declared') && !(declaredNow() > 9999)) d.declared_count = declaredNow() > 0 ? declaredNow() : null;
  if (on('in-note')) d.note = $('in-note').value.trim() || null;
  if (on('in-place', 'in-place-reason')) {
    d.place_id = !$('place-pick').hidden && $('in-place').value ? Number($('in-place').value) : null;
    d.place_reason = !$('place-reason-box').hidden && d.place_id != null ? $('in-place-reason').value.trim() || null : null;
  }
}

/** '몇 대 왔나요'에 적은 수(비었으면 NaN). */
const declaredNow = () => parseInt($('in-declared').value, 10);

/**
 * 1/3의 칸을 바꾸면 그 칸을 초안에 바로 저장해요: [처음]·뒤로 가기로 나가거나 앱이 꺼져도 적은 것이 남아요(APPSTOCK-7).
 * 통신사는 찍은 폰에도 줄지 물어봐야 해서, 찍은 폰이 있으면 [찍기]·[2/3으로]에서만 저장해요(followCarrier).
 */
async function keepStep1(id) {
  const d = draft;
  if (!d || d.batch_id !== filledFor) return;
  if (!d.phones.length) d.carrier = $('in-carrier').value;
  else if (id === 'in-carrier') return;
  copyStep1(d, id);
  redrawPlaceLine(); // 다른 위치를 골랐거나 도로 비웠을 수 있어요
  await save($('intake1-msg'));
}

/** 1/3의 글을 화면 가운데에 보여요: 칸 맨 아래 줄이라, 작은 폰에서는 아래 띠에 가려 [찍기]가 고장 난 것처럼 보였어요(HANDAPP-2). */
function say1(text) {
  const msg = $('intake1-msg');
  say(msg, text);
  msg.scrollIntoView({ block: 'center' });
}

/**
 * 1/3을 연 뒤에 근무가 재고 위치와 이어지지 않은 매장으로 바뀌었으면, 위치와 사유를 꼭 받는 칸(unmapped)으로 바꾸고 참이에요:
 * 그대로 두면 폰을 다 찍고 [등록]을 눌러야 막혀요(LEFT-7). 근무를 모르면 그대로 둬요.
 */
function cutOff() {
  const work = meNow().work || {};
  if ((placeNeed !== 'work' && placeNeed !== 'unknown') || work.place_id || !work.unmapped) return false;
  placeNeed = 'unmapped';
  $('place-line').textContent = placeText();
  $('btn-place-other').hidden = true;
  $('place-pick').hidden = false;
  $('place-reason-box').hidden = false;
  return true;
}

/** 1/3의 칸을 초안에 옮겨요. 빠진 것이 있으면 그 글. */
function collect1() {
  const d = draft;
  if (!d) return '이 입고는 끝났어요. [처음]을 누르고 [입고]를 다시 눌러 주세요';
  copyStep1(d);
  const cut = cutOff();
  const picking = !$('place-pick').hidden;
  const reasoning = !$('place-reason-box').hidden;
  if (d.supplier_id == null && !d.supplier_name) return '거래처를 골라 주세요(목록에 없으면 [목록에 없어요]를 누르고 이름을 넣어 주세요)';
  // [등록]이 받는 대수는 1~9999예요(Rust register와 같은 범위·같은 글).
  if (declaredNow() > 9999) return '몇 대 왔는지는 1~9999로 넣어 주세요';
  if (!d.declared_count) return '몇 대 왔는지 넣어 주세요';
  if (picking && d.place_id == null && placeNeed !== 'unknown') return cut ? placeText() : '위치를 골라 주세요';
  if (reasoning && d.place_id != null && !d.place_reason) return '매장이 다른 사유를 넣어 주세요';
  return null;
}

/** 새로 온 목록으로 고르는 칸의 목록만 바꿔요. 그 사이에 고른 것과 적은 글은 그대로예요(APPSTOCK-4). */
function refillLists() {
  const sel = $('in-carrier');
  const now = sel.value;
  const same = now === carrierFrom.shown;
  fillSuppliers($('in-supplier').value);
  fillPlaces($('in-place').value);
  fillCarriers(sel, same ? draft.carrier || defaultCarrier(Number($('in-supplier').value)) || 'unknown' : now);
  // 통신사를 안 바꿨을 때만 보인 값을 새로 적어 둬요. 바꿨으면 처음 값 그대로여야 찍은 폰도 바꿀지 물어요(followCarrier).
  if (same) carrierFrom.shown = sel.value;
}

/**
 * 1/3을 열어요: 앞에서 받은 목록으로 칸부터 채우고(앞 입고의 값이 남지 않게), 새 목록이 오면 고르는 목록만 바꿔요.
 * `note`(찍다가 꺼진 목록의 알림)는 화면과 같이 보여요: 목록을 기다렸다 보이면 단추가 먼저 눌려서 못 보고 지나가요(APPSTOCK-4).
 */
async function openStep1(note = null) {
  const msg = $('intake1-msg');
  const mine = ++step1Gen;
  const id = draft.batch_id;
  show('inv-intake1');
  fillStep1();
  if (note) say1(note);
  else say(msg, gotLists() ? '' : LISTS_WAIT, 'wait');
  const had = JSON.stringify(ls());
  const err = await loadLists();
  // 답이 늦는 사이에 다른 화면으로 갔거나 다음 입고를 시작했으면 그 화면은 그대로 둬요.
  if (mine !== step1Gen || showing() !== 'inv-intake1' || !draft || draft.batch_id !== id) return;
  if (err) {
    say(msg, note && msg.textContent === note ? `${note} · ${err}` : err); // 아직 보이는 알림을 가리지 않게
    return;
  }
  if (msg.textContent === LISTS_WAIT) say(msg, '');
  if (JSON.stringify(lists) !== had) refillLists();
}

/** 한 라운드 찍기: 초안 저장 → 통신사·scanning 저장 → **그다음에** 찍는 화면 → 결과 붙이기 → 받았다고 알리기. */
async function scanRound(carrier, msgEl) {
  // 첫 폰을 찍는 날이 이 입고를 '찍기 시작한' 날이에요(3/3의 글). [입고]만 눌러 둔 날이 아니에요.
  if (!draft.phones.length) draft.created_at = Date.now();
  if (!(await save(msgEl))) return false;
  draft = await call('inv_draft_begin_scan', { carrier });
  let s;
  try {
    s = await scanner('scan_live');
  } catch (e) {
    draft.scanning = false;
    await save(msgEl);
    throw e;
  }
  draft = await call('inv_draft_attach', { scan: s });
  gp0().ack(s.ack);
  return true;
}

// ---- 2/3 ----

/** 모든 폰의 보이는 이름(shown)을 다시 정해 라벨 표시와 함께 저장해요. 폰을 빼거나 더 찍은 것도 여기서 저장돼서, 안 되면 까닭을 보여요. */
async function saveShown() {
  for (const dp of draft.phones) dp.shown = gp0().nameOf(dp.phone, draft.label_keys, draft.label_marks).name || null;
  if (!(await save())) show2(true); // 이어지는 검사에 글의 자리가 바뀌어요
}

async function onMarks(marks) {
  draft.label_marks = marks;
  await saveShown();
}

const checkedUnits = () => new Map(((checked && checked.units) || []).map((u) => [`${u.brand}|${u.number}`, u]));
const badVerdict = (u) => !!u && (BLOCKING.has(u.verdict) || u.verdict === 'invalid');

/** 지금 '한 번 더 쳐 주세요' 칸을 치는 중이면 그 폰과 커서 자리(아니면 null). */
function retyping() {
  const el = document.activeElement;
  const dp = el && el.classList.contains('retype-box') ? draft.phones[Number(el.dataset.i)] : null;
  return dp ? { key: keyOf(dp), from: el.selectionStart, to: el.selectionEnd } : null;
}

/** 카드를 다시 그려 없어진 칸 대신 같은 폰의 새 칸으로 커서를 돌려놔요(자판이 닫히지 않고 이어 칠 수 있게, APPSTOCK-5). */
function backToRetyping(at) {
  const i = at ? draft.phones.findIndex((dp) => keyOf(dp) === at.key) : -1;
  const box = i === -1 ? null : $('intake-phones').querySelector(`.retype-box[data-i="${i}"]`);
  if (!box) return;
  box.focus();
  box.setSelectionRange(at.from, at.to);
}

/** 카드 아래 줄: 고르기·통신사·불량·판정·서버 모델·다시 치기·[이 폰 빼기]. 입력·단추의 data-i는 초안 phones 번호예요. */
function decorate() {
  const typing = retyping();
  const units = checkedUnits();
  for (const card of $('intake-phones').querySelectorAll('article.card[data-i]')) {
    const i = order[Number(card.dataset.i)] ?? Number(card.dataset.i);
    const dp = draft.phones[i];
    if (!dp) continue;
    const old = card.querySelector('.inv-extra');
    if (old) old.remove();
    const u = units.get(unitKey(dp));
    const bad = u && (BLOCKING.has(u.verdict) || u.verdict === 'invalid');
    const model = u && u.model ? [u.model.pet_name || u.model.model_name, u.model.colour, u.model.capacity].filter(Boolean).join(' ') : '';
    card.append(h('div', { class: 'inv-extra' },
      h('label', { class: 'pick' }, h('input', { type: 'checkbox', class: 'pick-box', 'data-i': i, checked: picked.has(keyOf(dp)) }), '고르기'),
      h('span', { class: 'carrier' }, `통신사 ${carrierName(dp.carrier)}`),
      dp.defect ? h('span', { class: 'defect' }, '불량') : null,
      u ? h('div', { class: bad ? 'verdict bad' : 'verdict' }, `${VERDICT[u.verdict] || u.verdict}${u.message ? ` · ${u.message}` : ''}`) : null,
      model ? h('div', { class: 'server small muted' }, `서버: ${model}`) : null,
      MANUAL.has(dp.phone.source)
        ? h('label', { class: 'field retype' }, '손으로 넣은 번호를 한 번 더 쳐 주세요',
          h('input', { class: 'retype-box', 'data-i': i, value: dp.retyped || '', autocomplete: 'off', maxlength: 40 }))
        : null,
      // class는 0단계 카드 단추(app.js cardClick: drop·fix·save·cancel·only·reject·chip)와 겹치면 안 돼요.
      h('button', { type: 'button', class: 'link take-out', 'data-i': i }, '이 폰 빼기')));
  }
  backToRetyping(typing);
}

function counts() {
  const by = new Map();
  for (const dp of draft.phones) {
    const c = carrierName(dp.carrier);
    by.set(c, (by.get(c) || 0) + 1);
  }
  $('carrier-line').textContent = draft.phones.length ? `통신사별 · ${[...by].map(([c, n]) => `${c} ${n}대`).join(' · ')}` : '';
  const n = draft.phones.length;
  const m = draft.declared_count;
  $('count-line').textContent = `찍은 ${n} / 넣은 ${m != null ? m : '-'}`;
  const units = checkedUnits();
  const blocked = draft.phones.filter((dp) => { const u = units.get(unitKey(dp)); return !!u && BLOCKING.has(u.verdict); }).length;
  $('count-bar').textContent = intakeBar({ scanned: n, put: m, blocked });
  $('count-reason-box').hidden = !(m != null && m !== n);
  // 치는 중인 사유는 건드리지 않아요(검사 답이 와도 치던 글이 지워지지 않게, APPSTOCK-5).
  if (document.activeElement !== $('in-count-reason')) $('in-count-reason').value = draft.count_reason || '';
}

/** 카드를 고칠 것 먼저(fixFirst) 그려요. 기술 줄·사진은 접어 둬요(fold). */
function renderList() {
  const units = checkedUnits();
  order = fixFirst(draft.phones.map((dp, i) => ({
    i,
    blocked: badVerdict(units.get(unitKey(dp))),
    unnamed: gp0().nameOf(dp.phone, draft.label_keys, draft.label_marks).state !== 'NAMED',
  }))).map((x) => x.i);
  gp0().renderPhones($('intake-phones'), { phones: order.map((i) => draft.phones[i].phone), label_keys: draft.label_keys, marks: draft.label_marks, fold: true }, onMarks);
  decorate();
}

async function drawPhones() {
  await gp0().ensureBook(); // 이름표를 읽어야 보이는 이름이 정해져요
  renderList();
  counts();
  await saveShown();
}

async function runCheck() {
  const line = $('check-line');
  const mine = ++checkGen;
  say(line, '서버에 검사하는 중이에요…', 'wait');
  let got;
  try {
    got = await call('inv_check');
  } catch (e) {
    if (!draft || mine !== checkGen) return;
    checked = null;
    say(line, '서버에 못 닿아 검사 못 했어요');
    decorate();
    return;
  }
  // 검사 답을 기다리는 사이에 입고를 버렸으면(2/3의 [이 입고 버리기]) 지운 초안을 다시 그리지 않아요. 그 사이에 다시 검사했으면
  // (폰을 뺐거나 더 찍었으면) 이 답은 옛 목록의 것이라 버려요.
  if (!draft || mine !== checkGen) return;
  checked = got;
  const c = checked.counts || {};
  const parts = [`새로 들어옴 ${c.new || 0}대`];
  if (c.blocked) parts.push(`막힘 ${c.blocked}대`);
  if (c.blocked_other_model) parts.push(`같은 번호 다른 모델? ${c.blocked_other_model}대`);
  if (c.rejected_before) parts.push(`예전에 반려 ${c.rejected_before}대`);
  if (c.out_before) parts.push(`예전에 나감 ${c.out_before}대`);
  if (c.invalid) parts.push(`번호 규칙에 안 맞음 ${c.invalid}대`);
  if (c.new_model) parts.push(`새 모델 ${c.new_model}대`);
  say(line, parts.join(' · '), c.blocked || c.blocked_other_model || c.invalid ? 'error' : '');
  // [이름 고치기]를 열어 두었거나 번호를 다시 치는 중이면 목록을 다시 그리지 않아요(적던 글이 지워지지 않게, 전체 점검 U4-3 · APPSTOCK-5).
  // 판정 줄·셈만 새로 해요.
  if ($('intake-phones').querySelector('.fix-form') || retyping()) decorate();
  else renderList(); // 막힌 카드를 맨 위로
  counts();
}

/** 2/3에서 목록을 받아요: 오면 통신사 칸의 목록만 바꿔요. 고른 통신사와 그 사이에 나온 다른 글은 그대로예요(APPSTOCK-4). */
async function listsAt2(note) {
  const msg = $('intake2-msg');
  const sel = $('in-carrier2');
  const id = draft.batch_id;
  if (!note) say(msg, LISTS_WAIT, 'wait');
  const err = await loadLists();
  // 답이 늦는 사이에 다른 화면으로 갔거나 다음 입고를 시작했으면 그 화면은 그대로 둬요.
  if (showing() !== 'inv-intake2' || !draft || draft.batch_id !== id) return;
  // 이 답은 못 받았어도 1/3이 물은 목록이 와 있으면 그것으로 채워요.
  if (gotLists()) fillCarriers(sel, sel.value);
  if (msg.hidden || msg.textContent === LISTS_WAIT) say(msg, gotLists() ? '' : err);
  else if (note && msg.textContent === note && !gotLists()) say(msg, `${note} · ${err}`); // 아직 보이는 알림을 가리지 않게
}

/**
 * 2/3의 글을 화면 가운데에 보여요: '대수가 다른 사유' 칸 아래 줄이라, 작은 폰에서는 아래 띠에 가려 단추가 고장 난 것처럼 보였어요(HANDAPP-2).
 * 이미 넉넉히 보이면(검사 줄이 세 줄 더 늘어도 띠에 안 가리면) 화면을 그대로 둬요: 움직이면 누른 단추가 손가락 밑에서 비켜나고, 이어서 누른 톡이 그
 * 자리에 온 아래 줄의 [막힌 번호 빼기] · [더 찍기]를 눌러요. `always`는 글의 자리가 곧 바뀌는 때(2/3을 열거나 폰을 다시 그릴 때)예요.
 */
function show2(always = false) {
  const msg = $('intake2-msg');
  if (msg.hidden) return;
  const { top, bottom, height } = msg.getBoundingClientRect();
  const seen = top >= 0 && bottom + 3 * height <= $('inv-intake2').querySelector('.bar').getBoundingClientRect().top;
  if (always || !seen) msg.scrollIntoView({ block: 'center' });
}

/** 2/3을 열어요([d]가 있으면 그 초안으로). `note`(찍다가 꺼진 목록의 알림)는 1/3처럼 화면과 같이 보여요: 서버 검사를 기다리지 않아요(LEFT-6). */
export async function openStep2(d, note = null) {
  if (d) draft = d;
  if (!who && app.status && app.status.me && app.status.me.person) who = app.status.me;
  show('inv-intake2');
  say($('intake2-msg'), note);
  // 목록을 기다리지 않고 통신사 칸과 폰 카드부터 그려요: 빈 칸으로 [더 찍기]를 하면 빈 통신사가 붙어 서버가 등록을 받지 않아요(APPSTOCK-4).
  fillCarriers($('in-carrier2'), draft.carrier || 'unknown');
  if (!gotLists()) listsAt2(note);
  checked = null;
  picked.clear();
  await drawPhones();
  if (note) show2(true); // 사유 칸이 그려진 뒤라야 자리가 맞아요
  await runCheck();
}

function chosen() {
  return draft.phones.filter((dp) => picked.has(keyOf(dp)));
}

async function setCarrier() {
  const sel = chosen();
  if (!sel.length) {
    say($('intake2-msg'), '바꿀 폰을 먼저 골라 주세요');
    show2();
    return;
  }
  for (const dp of sel) dp.carrier = $('in-carrier2').value;
  say($('intake2-msg'), '');
  if (!(await save())) show2();
  decorate();
  counts();
}

async function toggleDefect() {
  const sel = chosen();
  if (!sel.length) {
    say($('intake2-msg'), '불량인 폰을 먼저 골라 주세요');
    show2();
    return;
  }
  const on = !sel.every((dp) => dp.defect);
  for (const dp of sel) dp.defect = on;
  say($('intake2-msg'), '');
  if (!(await save())) show2();
  decorate();
}

async function dropBlocked() {
  const msg = $('intake2-msg');
  if (!checked) {
    say(msg, '검사를 못 해서 막힌 번호를 몰라요');
    show2();
    return;
  }
  const blocked = new Set(checked.units.filter((u) => BLOCKING.has(u.verdict)).map((u) => `${u.brand}|${u.number}`));
  const gone = draft.phones.filter((dp) => blocked.has(unitKey(dp))).map((dp) => dp.phone.number);
  if (!gone.length) {
    say(msg, '막힌 번호가 없어요', '');
    show2();
    return;
  }
  draft.phones = draft.phones.filter((dp) => !blocked.has(unitKey(dp)));
  const marks = draft.label_marks || { dropped: [], rejected: [] };
  draft.label_marks = { dropped: marks.dropped.filter((n) => !gone.includes(n)), rejected: marks.rejected.filter((n) => !gone.includes(n)) };
  say(msg, `막힌 번호 ${gone.length}개를 뺐어요`, '');
  await drawPhones();
  await runCheck();
}

/** [이 폰 빼기]: 잘못 찍은 폰 하나를 한 번 묻고 초안에서 빼요(라벨 표시에서도). 뺀 뒤 다시 검사해요. */
async function takeOut(i) {
  const dp = draft && draft.phones[i];
  if (!dp) return;
  const key = keyOf(dp);
  const number = dp.phone.number;
  if (!(await confirmOnce(`${number} · 이 폰을 입고에서 뺄까요?`))) return;
  if (!draft) return;
  draft.phones = draft.phones.filter((x) => keyOf(x) !== key);
  const marks = draft.label_marks || { dropped: [], rejected: [] };
  draft.label_marks = { dropped: marks.dropped.filter((n) => n !== number), rejected: marks.rejected.filter((n) => n !== number) };
  picked.delete(key);
  say($('intake2-msg'), `뺐어요: ${number}`, '');
  await drawPhones();
  await runCheck();
}

async function scanMore() {
  const btn = $('btn-more');
  btn.disabled = true;
  say($('intake2-msg'), ''); // 1/3의 [찍기]처럼 앞 알림은 지우고 찍어요
  try {
    if (await scanRound($('in-carrier2').value, $('intake2-msg'))) {
      await drawPhones();
      await runCheck();
    } else show2();
  } catch (e) {
    say($('intake2-msg'), e.message);
    show2();
  } finally {
    btn.disabled = false;
  }
}

// ---- 3/3 ----

/** [등록]하면 들어갈 위치의 이름: 고른 위치, 아니면 오늘 받은 근무 위치(1/3의 fillPlace와 같은 규칙). 어제 받은 근무 매장은 말하지 않아요. */
function placeName() {
  if (draft.place_id != null) return ((ls().places || []).find((p) => p.place_id === draft.place_id) || {}).name || PLACE_WAIT;
  const { work } = meNow();
  if (!work || work.unmapped || (work.working && !work.place_name)) return '근무 위치를 몰라요';
  if (notIn(work)) return NOT_IN;
  return work.place_name && isToday(work.as_of) ? work.place_name : NO_TODAY;
}

/** 찍기 시작한 날이 오늘(한국 시간)이 아니면 그 날의 글: 남아 있던 입고를 오늘 것으로 알고 등록하지 않게요(APPSTOCK-3). */
function startedText(ms) {
  return ms && !isToday(ms) ? `${when(ms).split(' ')[0]}에 찍기 시작한 입고예요` : '';
}

function openStep3() {
  show('inv-intake3');
  at3 = draft.batch_id;
  say($('register-msg'), '');
  fill($('register-numbers'));
  $('register-done').hidden = true;
  $('btn-register').hidden = false;
  $('btn-register').disabled = false;
  $('btn-back-2').hidden = false;
  drawSummary();
}

/** 3/3의 요약: 거래처 · 대수 · 위치 · 불량 · 찍기 시작한 날. */
function drawSummary() {
  const supplier = draft.supplier_id != null
    ? ((ls().suppliers || []).find((s) => s.supplier_id === draft.supplier_id) || {}).name || (gotLists() ? '' : SUPPLIER_WAIT)
    : draft.supplier_name;
  const by = new Map();
  for (const dp of draft.phones) by.set(carrierName(dp.carrier), (by.get(carrierName(dp.carrier)) || 0) + 1);
  const defects = draft.phones.filter((dp) => dp.defect).length;
  const started = startedText(draft.created_at);
  fill($('register-summary'),
    h('div', { class: 'title' }, supplier || '거래처 모름'),
    h('div', {}, `${draft.phones.length}대 · ${[...by].map(([c, n]) => `${c} ${n}`).join(' · ')}`),
    h('div', { id: 'register-place' }, `위치: ${placeName()}`),
    defects ? h('div', { class: 'error' }, `불량 ${defects}대`) : null,
    started ? h('div', { class: 'notice' }, started) : null);
}

/**
 * 3/3을 보고 있고 아직 등록 전이면 요약을 다시 그려요. 열어 둔 사이에 근무 매장 · 날짜 · 등록할 사람 · 목록이 바뀌었을 때 불러요:
 * 옛 매장 이름이 [등록] 위에 남지 않게요(APPSTOCK-3).
 */
function redrawStep3() {
  if (showing() === 'inv-intake3' && draft && draft.batch_id === at3) drawSummary();
}

/** 근무 매장 · 날짜가 바뀌었을 때 불러요(main.js): 보고 있는 1/3의 위치 줄과 3/3의 요약이 같은 매장을 말하게 해요(APPSTOCK-3). */
export function redrawIntake() {
  redrawPlaceLine();
  redrawStep3();
}

/** [등록]의 결과 한 줄. 앱이 옛 판이라 서버가 안 받으면 연결돼도 못 보내요(APPSTOCK-9). 라벨 사진이 빠진 폰이 있으면 뒤에 붙여요(NEWEYE-4). */
function doneText(row) {
  const lost = row.photos_lost ? ` · ${row.photos_lost}대는 라벨 사진이 빠졌어요(폰에서 읽거나 저장하지 못했어요). 저장 공간을 확인해 주세요` : '';
  if (row.state === 'received') return `등록했어요 · 확인 대기 ${row.units}대${lost}`;
  if (row.state === 'needs_fix') return `서버가 받지 않았어요. 고칠 것이 있어요: ${(row.fix && row.fix.message) || ''} · [보내기 대기]에서 고쳐 주세요${lost}`;
  if (app.status && app.status.update_needed) return `보내기 대기에 넣었어요. 앱을 업데이트하면 보내요${lost}`;
  return `보내기 대기에 넣었어요. 연결되면 저절로 보내요${lost}`;
}

/**
 * [등록]의 답: 그 묶음의 화면이 그대로면 3/3에 결과를 그려요. 답이 늦는 사이에 첫 화면으로 갔거나 다음 입고를 시작했으면
 * 그 화면·그 초안은 그대로 두고, 첫 화면이면 한 줄로 알려요(APPSTOCK-2).
 */
function registered(row) {
  const sent = row.state === 'received';
  const fixing = row.state === 'needs_fix';
  const same = !!draft && draft.batch_id === row.batch_id;
  const here = showing();
  if (same) {
    draft = null;
    picked.clear();
  }
  if (here !== 'inv-intake3' || at3 !== row.batch_id) {
    if (!same || (here !== 'inv-intake1' && here !== 'inv-intake2')) {
      app.refresh().then(() => {
        if (showing() === 'inv-home') say($('home-msg'), `앞의 입고: ${doneText(row)}`, fixing ? 'error' : '');
      });
      return;
    }
    show('inv-intake3');
  }
  say($('register-msg'), '');
  $('btn-register').hidden = true;
  $('btn-back-2').hidden = true;
  $('register-done').hidden = false;
  $('register-done-line').textContent = doneText(row);
  // 서버가 정한 매장이에요: 3/3이 알던 것과 달라도(늦게 온 근무) 진짜 들어간 매장이 보여요(APPSTOCK-3).
  const place = row.answer && row.answer.place && row.answer.place.name;
  if (place) $('register-place').textContent = `위치: ${place}`;
  // 서버가 받지 않은 묶음: 어느 번호가 왜 막혔는지(보내기 대기의 줄과 같은 글)와 바로 가는 단추를 보여요.
  const fixUnits = fixing && row.fix && Array.isArray(row.fix.units) ? row.fix.units.filter((u) => u && typeof u === 'object') : [];
  fill($('register-numbers'), fixUnits.map((u) => h('li', {}, [u.number, u.message].filter(Boolean).join(' · '))));
  $('btn-register-outbox').hidden = !fixing;
  $('btn-kakao').hidden = !sent;
  $('btn-kakao').dataset.batch = row.batch_id;
  say($('kakao-msg'), '', '');
  say($('register-warning'), '', '');
  call('inv_take_warning').then((w) => say($('register-warning'), w || '', '')).catch(() => {});
  // 이 [등록]에서 앱이 옛 판인 것을 알게 됐을 수 있어요: 상태를 새로 받으면 글을 다시 써요.
  app.refresh().then(() => {
    if (at3 === row.batch_id) $('register-done-line').textContent = doneText(row);
  });
}

async function register() {
  const btn = $('btn-register');
  const msg = $('register-msg');
  const d = draft;
  const mine = d.batch_id;
  btn.disabled = true;
  // 보내는 동안 2/3으로 돌아가 고치지 않게 해요(고친 것이 이 등록에 안 들어가요).
  $('btn-back-2').hidden = true;
  registering = mine;
  say(msg, '등록하는 중이에요…', 'wait');
  fill($('register-numbers'));
  try {
    // 화면이 Rust에 넘기는 초안(본문은 Rust가 이것으로 만들어요)
    await store(d);
    const retyped = {};
    for (const dp of d.phones) if (dp.retyped) retyped[dp.phone.number] = dp.retyped;
    registered(await call('inv_register', { retyped }));
  } catch (e) {
    const here = showing() === 'inv-intake3' && at3 === mine;
    if (here && (e.code === 'no_person' || e.code === 'register_window')) {
      say(msg, e.message);
      const got = await askPerson(mine);
      if (got) {
        who = got;
        redrawStep3(); // 위치는 이름을 다시 넣은 사람의 근무 매장이에요
        return await register();
      }
      return undefined;
    }
    if (at3 === mine) {
      say(msg, e.message);
      fill($('register-numbers'), (e.numbers || []).map((n) => h('li', {}, n)));
    }
    if (showing() === 'inv-home') say($('home-msg'), `앞의 입고를 등록하지 못했어요: ${e.message}`);
  } finally {
    if (registering === mine) registering = null;
    // 3/3이 이 묶음의 것일 때만 단추를 되돌려요. 등록이 안 됐으면(초안이 그대로면) 다시 2/3으로 갈 수 있어요.
    if (at3 === mine) {
      btn.disabled = false;
      $('btn-back-2').hidden = !draft || draft.batch_id !== mine;
    }
  }
  return undefined;
}

async function kakao() {
  const msg = $('kakao-msg');
  try {
    const text = await call('inv_kakao', { batchId: $('btn-kakao').dataset.batch });
    if (!text) {
      say(msg, '보낼 글을 만들지 못했어요');
      return;
    }
    await scanner('share', { text, paths: [], title: '입고 카톡으로 보내기', copy: true });
    say(msg, '보낼 곳을 골라 주세요. 글은 복사도 해 뒀어요', '');
  } catch (e) {
    say(msg, e.message);
  }
}

// ---- 시작 ----

/** 첫 화면의 [입고]: 초안(없으면 새로) → 공용 폰이면 이름·비밀번호 시트 → 찍은 폰이 있으면 2/3, 없으면 1/3. */
export async function startIntake() {
  say($('home-msg'), '');
  try {
    await saving; // 방금 1/3에 적고 나갔으면 그것까지 저장된 초안을 받아요
    draft = await call('inv_draft_new');
  } catch (e) {
    say($('home-msg'), e.message);
    return;
  }
  // 이 묶음의 [등록]이 아직 답을 기다리는 중이면 고치는 화면 말고 그 3/3으로 가요. 답이 오면 거기에 결과를 그려요(APPSTOCK-2).
  if (draft.batch_id === registering) {
    show('inv-intake3');
    redrawStep3();
    return;
  }
  const me = app.status && app.status.me;
  who = me && me.person ? me : null;
  if (!who) {
    const got = await askPerson(draft.batch_id);
    if (!got) return;
    who = got;
  }
  if (draft.phones.length) await openStep2();
  else await openStep1();
}

/**
 * 찍다가 앱이 꺼졌던 초안(scanning): 남은 결과가 있으면 붙이고 받았다고 알려요. 돌려주는 것은 그 뒤에 열 화면(붙였으면 2/3, 없으면 1/3).
 * 화면은 부른 쪽이 열어요(로그인이 먼저 필요하면 로그인 뒤에).
 */
export async function resumeScan(d) {
  draft = d;
  let pending = null;
  try {
    pending = await scanner('pending_result', { resume: true });
  } catch {
    pending = null;
  }
  const live = pending && pending.live;
  if (live) {
    try {
      draft = await call('inv_draft_attach', { scan: live });
    } catch (e) {
      // 붙이기를 못 했으면(폰 저장 공간이 꽉 참 등) 말없이 첫 화면으로 가지 않고 입고 화면에서 알려요. 받았다고 알리지 않고
      // scanning도 그대로 둬서, 다음에 앱을 켤 때 다시 붙여 봐요(3차 점검 A2-scan-1).
      const note = [e.message, '앱을 완전히 껐다가(최근 앱 목록에서 밀어서 끄기) 다시 켜면 찍던 목록을 불러와요'].filter(Boolean).join(' · ');
      const two = Array.isArray(draft.phones) && draft.phones.length > 0;
      return async () => {
        if (!two) return openStep1(note);
        return openStep2(null, note);
      };
    }
    gp0().ack(live.ack);
    return () => openStep2();
  }
  draft.scanning = false;
  await save($('intake1-msg'));
  const lost = lostScan(pending);
  return () => openStep1(lost);
}

export function initIntake(a) {
  app = a;
  $('in-supplier').addEventListener('change', () => {
    const id = $('in-supplier').value ? Number($('in-supplier').value) : null;
    if (id != null) $('supplier-name-box').hidden = true;
    const c = defaultCarrier(id);
    if (c) $('in-carrier').value = c;
  });
  $('btn-supplier-other').addEventListener('click', () => {
    $('in-supplier').value = '';
    $('supplier-name-box').hidden = false;
    $('in-supplier-name').focus();
    keepStep1('in-supplier');
  });
  $('inv-intake1').addEventListener('change', (e) => keepStep1(e.target.id));
  $('btn-place-other').addEventListener('click', () => {
    $('btn-place-other').hidden = true;
    $('place-pick').hidden = false;
    $('place-reason-box').hidden = false;
  });
  $('btn-scan').addEventListener('click', async () => {
    const msg = $('intake1-msg');
    const btn = $('btn-scan');
    btn.disabled = true;
    say(msg, '');
    try {
      const err = collect1();
      if (err) {
        say1(err);
        return;
      }
      if (!(await followCarrier())) return;
      if (await scanRound(draft.carrier, msg)) await openStep2();
      else say1(msg.textContent);
    } catch (e) {
      say1(e.message);
    } finally {
      btn.disabled = false;
    }
  });
  // [이 입고 버리기]는 1/3과 2/3에 있어요(찍은 뒤에도 버릴 수 있게).
  const discard = async () => {
    if (!(await confirmTwice('만들던 입고를 버려요. 찍은 폰 목록도 지워져요'))) return;
    await saving; // 버린 뒤에 늦은 저장이 와서 되살아나지 않게요
    await call('inv_draft_drop').catch(() => {});
    draft = null;
    app.goHome();
  };
  $('btn-intake-drop').addEventListener('click', discard);
  $('btn-intake-drop2').addEventListener('click', discard);
  // 2/3 → 1/3: 고친 것(통신사·불량·다시 친 번호)을 저장하고 1/3의 칸을 초안으로 다시 채워요.
  $('btn-back-1').addEventListener('click', async () => {
    if (await save()) await openStep1();
    else show2();
  });
  // 1/3 → 2/3(찍은 폰이 있을 때만 보여요): 칸을 초안에 옮기고, 빠진 것이 없으면 다시 찍지 않고 2/3으로 가요.
  $('btn-to-2').addEventListener('click', async () => {
    const msg = $('intake1-msg');
    say(msg, '');
    try {
      const err = collect1();
      if (err) {
        say1(err);
        return;
      }
      if (!(await followCarrier())) return;
      if (await save(msg)) await openStep2();
      else say1(msg.textContent);
    } catch (e) {
      say1(e.message);
    }
  });
  $('intake-phones').addEventListener('click', (e) => {
    const b = e.target.closest('button.take-out');
    if (b) takeOut(Number(b.dataset.i));
  });
  $('intake-phones').addEventListener('change', async (e) => {
    const t = e.target;
    const dp = draft && draft.phones[Number(t.dataset.i)];
    if (!dp) return;
    if (t.classList.contains('pick-box')) {
      if (t.checked) picked.add(keyOf(dp));
      else picked.delete(keyOf(dp));
    } else if (t.classList.contains('retype-box')) {
      dp.retyped = t.value.trim() || null;
      await save();
    }
  });
  $('in-count-reason').addEventListener('change', async () => {
    if (!draft) return;
    draft.count_reason = $('in-count-reason').value.trim() || null;
    await save();
  });
  // 치는 동안에도 초안에 적어 둬요(카드·셈을 다시 그려도 그대로). 폰에 저장하는 것은 칸을 떠날 때(change)예요(APPSTOCK-5).
  $('in-count-reason').addEventListener('input', () => {
    if (draft) draft.count_reason = $('in-count-reason').value.trim() || null;
  });
  $('intake-phones').addEventListener('input', (e) => {
    const t = e.target;
    const dp = draft && draft.phones[Number(t.dataset.i)];
    if (dp && t.classList.contains('retype-box')) dp.retyped = t.value.trim() || null;
  });
  $('btn-carrier-set').addEventListener('click', setCarrier);
  $('btn-defect').addEventListener('click', toggleDefect);
  $('btn-drop-blocked').addEventListener('click', dropBlocked);
  $('btn-more').addEventListener('click', scanMore);
  $('btn-to-register').addEventListener('click', async () => {
    if (await save()) openStep3();
    else show2();
  });
  $('btn-back-2').addEventListener('click', () => openStep2());
  $('btn-register').addEventListener('click', register);
  $('btn-kakao').addEventListener('click', kakao);
  $('btn-done-home').addEventListener('click', () => app.goHome());
  $('btn-register-outbox').addEventListener('click', () => app.outbox());
}
