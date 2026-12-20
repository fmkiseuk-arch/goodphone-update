// 입고 1/3(거래처·받은 방식·송장·대수·위치·비고·통신사) → [찍기] → 2/3(폰 목록·판정·통신사·불량·다시 치기) → 3/3([등록]).
// 2/3의 폰 목록은 0단계 결과 화면의 카드·모델 이름·[이름 고치기]를 그대로 써요(gp0.renderPhones, 컨트롤러 결정 a).
import { call, lostScan, scanner } from './api.js';
import { $, brandCode, carrierName, choose, confirmOnce, confirmTwice, fill, h, say, show } from './dom.js';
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

let app = null;
let draft = null;
let lists = null;
/** 이 입고를 [등록]할 사람의 me(공용 폰은 시트에서 받은 것). */
let who = null;
/** 미리 검사의 답(못 했으면 null). */
let checked = null;
/** 위치 칸: office(늘 고름) · work(근무 위치, [매장이 달라요]면 고름) · unmapped(늘 고름) · unknown(보이지만 안 골라도 돼요: 서버가 소속으로 정해요). */
let placeNeed = 'work';
/** 1/3을 열 때의 통신사: 초안 값(stored, 찍은 폰이 받은 값)과 칸에 보인 값(shown, 바꿨는지 보려고요). */
let carrierFrom = null;
/** 고른 폰(brand|number). */
const picked = new Set();
/** 2/3 카드 차례(카드 data-i → 초안 phones 번호): 고칠 카드(막힘·번호 규칙·모델 모름)가 앞이에요(화면 U4). */
let order = [];

const gp0 = () => window.gp0;
const keyOf = (dp) => `${dp.phone.brand}|${dp.phone.number}`;
const unitKey = (dp) => `${brandCode(dp.phone.brand)}|${dp.phone.number}`;

async function loadLists(msgEl) {
  try {
    lists = await call('inv_lists');
  } catch (e) {
    lists = lists || NO_LISTS;
    if (msgEl) say(msgEl, `목록을 받지 못했어요: ${e.message}`);
  }
}

async function save(msgEl) {
  try {
    await call('inv_draft_save', { draft });
    return true;
  } catch (e) {
    say(msgEl || $('intake2-msg'), e.message);
    return false;
  }
}

/** 거래처의 기본 통신사(지금 목록에 있을 때만). */
function defaultCarrier(supplierId) {
  const s = (lists.suppliers || []).find((x) => x.supplier_id === supplierId);
  return s && s.default_carrier && (lists.carriers || []).includes(s.default_carrier) ? s.default_carrier : null;
}

function fillCarriers(sel, chosen) {
  const cs = lists.carriers || [];
  fill(sel, cs.map((c) => h('option', { value: c }, c)), h('option', { value: 'unknown' }, '모름'));
  sel.value = cs.includes(chosen) ? chosen : 'unknown';
}

// ---- 1/3 ----

function fillPlace() {
  const me = who || (app.status && app.status.me) || {};
  const office = !!(me.person && me.person.role === 'office');
  const work = me.work || {};
  fill($('in-place'), h('option', { value: '' }, '위치를 골라 주세요'), (lists.places || []).map((p) => h('option', { value: p.place_id }, p.name)));
  const chosen = draft.place_id != null ? draft.place_id : office ? me.default_place_id : null;
  $('in-place').value = chosen != null ? String(chosen) : '';
  $('in-place-reason').value = draft.place_reason || '';
  const pick = (on, reason) => {
    $('place-pick').hidden = !on;
    $('place-reason-box').hidden = !reason;
  };
  placeNeed = office ? 'office' : !work.place_id ? (work.unmapped ? 'unmapped' : 'unknown') : 'work';
  if (office) {
    $('place-line').textContent = '개통실은 입고 위치를 골라요';
    $('btn-place-other').hidden = true;
    pick(true, false);
  } else if (!work.place_id) {
    $('place-line').textContent = work.unmapped
      ? `출퇴근 매장 '${work.store || ''}'이 재고 위치와 이어지지 않았어요. 위치와 사유를 넣어 주세요`
      : '오늘 근무 위치를 몰라요. 고르지 않으면 소속 매장으로 넣어요. 고르면 사유도 넣어 주세요';
    $('btn-place-other').hidden = true;
    pick(true, true);
  } else {
    $('place-line').textContent = `근무 위치: ${work.place_name}`;
    const differs = draft.place_id != null;
    $('btn-place-other').hidden = differs;
    pick(differs, differs);
  }
}

function fillStep1() {
  const d = draft;
  fill($('in-supplier'), h('option', { value: '' }, '거래처를 골라 주세요'), (lists.suppliers || []).map((s) => h('option', { value: s.supplier_id }, s.name)));
  $('in-supplier').value = d.supplier_id != null ? String(d.supplier_id) : '';
  $('supplier-name-box').hidden = !(d.supplier_name && d.supplier_id == null);
  $('in-supplier-name').value = d.supplier_name || '';
  $('in-method').value = d.receive_method || 'parcel';
  $('in-tracking').value = d.tracking_no || '';
  $('in-declared').value = d.declared_count != null ? String(d.declared_count) : '';
  $('in-note').value = d.note || '';
  fillCarriers($('in-carrier'), d.carrier || defaultCarrier(d.supplier_id) || 'unknown');
  fillPlace();
  carrierFrom = { stored: d.carrier, shown: $('in-carrier').value };
  // 찍은 폰이 있으면(2/3에서 돌아왔으면) 다시 찍지 않고 2/3으로 갈 수 있어요.
  $('btn-to-2').hidden = !d.phones.length;
}

/**
 * 1/3에서 통신사를 바꿨으면, 전 통신사로 찍은 폰도 바꿀지 한 번 물어요(점검 MFLOWAPP-2).
 * 폰마다 찍을 때 통신사를 받으니 1/3 칸만 바꾸면 찍은 폰은 그대로예요. [바꾸기]면 초안만 고치고 저장은 부른 쪽이 해요.
 * 칸이 빠져 다시 눌러도, 물은 뒤 저장이 안 돼 다시 눌러도 같은 바뀜은 한 번만 물어요.
 */
async function followCarrier() {
  const from = carrierFrom;
  if (!from || draft.carrier === from.shown) return;
  carrierFrom = { stored: draft.carrier, shown: draft.carrier };
  const f = carrierFollow(draft.phones, from.stored, draft.carrier);
  if (f && (await choose(f.question, '바꾸기', '그대로 두기'))) {
    for (const dp of f.phones) dp.carrier = draft.carrier;
  }
}

/** 1/3의 칸을 초안에 옮겨요. 빠진 것이 있으면 그 글. */
function collect1() {
  const d = draft;
  const sid = $('in-supplier').value;
  const other = $('supplier-name-box').hidden ? '' : $('in-supplier-name').value.trim();
  d.supplier_id = sid ? Number(sid) : null;
  d.supplier_name = !sid && other ? other : null;
  d.receive_method = $('in-method').value;
  d.tracking_no = $('in-tracking').value.trim() || null;
  const n = parseInt($('in-declared').value, 10);
  // [등록]이 받는 대수는 1~9999예요(Rust register와 같은 범위·같은 글).
  const tooMany = Number.isFinite(n) && n > 9999;
  d.declared_count = Number.isFinite(n) && n > 0 && !tooMany ? n : null;
  d.note = $('in-note').value.trim() || null;
  d.carrier = $('in-carrier').value;
  const picking = !$('place-pick').hidden;
  const reasoning = !$('place-reason-box').hidden;
  d.place_id = picking && $('in-place').value ? Number($('in-place').value) : null;
  d.place_reason = reasoning && d.place_id != null ? $('in-place-reason').value.trim() || null : null;
  if (d.supplier_id == null && !d.supplier_name) return '거래처를 골라 주세요(목록에 없으면 [목록에 없어요]를 누르고 이름을 넣어 주세요)';
  if (tooMany) return '몇 대 왔는지는 1~9999로 넣어 주세요';
  if (!d.declared_count) return '몇 대 왔는지 넣어 주세요';
  if (picking && d.place_id == null && placeNeed !== 'unknown') return '위치를 골라 주세요';
  if (reasoning && d.place_id != null && !d.place_reason) return '매장이 다른 사유를 넣어 주세요';
  return null;
}

async function openStep1() {
  show('inv-intake1');
  say($('intake1-msg'), '');
  await loadLists($('intake1-msg'));
  fillStep1();
}

/** 한 라운드 찍기: 초안 저장 → 통신사·scanning 저장 → **그다음에** 찍는 화면 → 결과 붙이기 → 받았다고 알리기. */
async function scanRound(carrier, msgEl) {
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

/** 모든 폰의 보이는 이름(shown)을 다시 정해 라벨 표시와 함께 저장해요. */
async function saveShown() {
  for (const dp of draft.phones) dp.shown = gp0().nameOf(dp.phone, draft.label_keys, draft.label_marks).name || null;
  await save();
}

async function onMarks(marks) {
  draft.label_marks = marks;
  await saveShown();
}

const checkedUnits = () => new Map(((checked && checked.units) || []).map((u) => [`${u.brand}|${u.number}`, u]));
const badVerdict = (u) => !!u && (BLOCKING.has(u.verdict) || u.verdict === 'invalid');

/** 카드 아래 줄: 고르기·통신사·불량·판정·서버 모델·다시 치기·[이 폰 빼기]. 입력·단추의 data-i는 초안 phones 번호예요. */
function decorate() {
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
  $('in-count-reason').value = draft.count_reason || '';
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
  say(line, '서버에 검사하는 중이에요…', 'wait');
  try {
    checked = await call('inv_check');
  } catch (e) {
    checked = null;
    if (!draft) return;
    say(line, '서버에 못 닿아 검사 못 했어요');
    decorate();
    return;
  }
  // 검사 답을 기다리는 사이에 입고를 버렸으면(2/3의 [이 입고 버리기]) 지운 초안을 다시 그리지 않아요.
  if (!draft) return;
  const c = checked.counts || {};
  const parts = [`새로 들어옴 ${c.new || 0}대`];
  if (c.blocked) parts.push(`막힘 ${c.blocked}대`);
  if (c.blocked_other_model) parts.push(`같은 번호 다른 모델? ${c.blocked_other_model}대`);
  if (c.rejected_before) parts.push(`예전에 반려 ${c.rejected_before}대`);
  if (c.out_before) parts.push(`예전에 나감 ${c.out_before}대`);
  if (c.invalid) parts.push(`번호 규칙에 안 맞음 ${c.invalid}대`);
  if (c.new_model) parts.push(`새 모델 ${c.new_model}대`);
  say(line, parts.join(' · '), c.blocked || c.blocked_other_model || c.invalid ? 'error' : '');
  // [이름 고치기]를 열어 두었으면 목록을 다시 그리지 않아요(적던 글이 지워지지 않게, 전체 점검 U4-3). 판정 줄·셈만 새로 해요.
  if ($('intake-phones').querySelector('.fix-form')) decorate();
  else renderList(); // 막힌 카드를 맨 위로
  counts();
}

/** 2/3을 열어요([d]가 있으면 그 초안으로). */
export async function openStep2(d) {
  if (d) draft = d;
  if (!who && app.status && app.status.me && app.status.me.person) who = app.status.me;
  show('inv-intake2');
  say($('intake2-msg'), '');
  if (!lists) await loadLists($('intake2-msg'));
  fillCarriers($('in-carrier2'), draft.carrier || 'unknown');
  checked = null;
  picked.clear();
  await drawPhones();
  await runCheck();
}

function chosen() {
  return draft.phones.filter((dp) => picked.has(keyOf(dp)));
}

async function setCarrier() {
  const sel = chosen();
  if (!sel.length) {
    say($('intake2-msg'), '바꿀 폰을 먼저 골라 주세요');
    return;
  }
  for (const dp of sel) dp.carrier = $('in-carrier2').value;
  say($('intake2-msg'), '');
  await save();
  decorate();
  counts();
}

async function toggleDefect() {
  const sel = chosen();
  if (!sel.length) {
    say($('intake2-msg'), '불량인 폰을 먼저 골라 주세요');
    return;
  }
  const on = !sel.every((dp) => dp.defect);
  for (const dp of sel) dp.defect = on;
  say($('intake2-msg'), '');
  await save();
  decorate();
}

async function dropBlocked() {
  const msg = $('intake2-msg');
  if (!checked) {
    say(msg, '검사를 못 해서 막힌 번호를 몰라요');
    return;
  }
  const blocked = new Set(checked.units.filter((u) => BLOCKING.has(u.verdict)).map((u) => `${u.brand}|${u.number}`));
  const gone = draft.phones.filter((dp) => blocked.has(unitKey(dp))).map((dp) => dp.phone.number);
  if (!gone.length) {
    say(msg, '막힌 번호가 없어요', '');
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
  try {
    if (await scanRound($('in-carrier2').value, $('intake2-msg'))) {
      await drawPhones();
      await runCheck();
    }
  } catch (e) {
    say($('intake2-msg'), e.message);
  } finally {
    btn.disabled = false;
  }
}

// ---- 3/3 ----

function openStep3() {
  show('inv-intake3');
  say($('register-msg'), '');
  fill($('register-numbers'));
  $('register-done').hidden = true;
  $('btn-register').hidden = false;
  $('btn-register').disabled = false;
  $('btn-back-2').hidden = false;
  const supplier = draft.supplier_id != null
    ? ((lists && (lists.suppliers || []).find((s) => s.supplier_id === draft.supplier_id)) || {}).name
    : draft.supplier_name;
  const by = new Map();
  for (const dp of draft.phones) by.set(carrierName(dp.carrier), (by.get(carrierName(dp.carrier)) || 0) + 1);
  const defects = draft.phones.filter((dp) => dp.defect).length;
  fill($('register-summary'),
    h('div', { class: 'title' }, supplier || '거래처 모름'),
    h('div', {}, `${draft.phones.length}대 · ${[...by].map(([c, n]) => `${c} ${n}`).join(' · ')}`),
    defects ? h('div', { class: 'error' }, `불량 ${defects}대`) : null);
}

function registered(row) {
  const sent = row.state === 'received';
  const fixing = row.state === 'needs_fix';
  draft = null;
  picked.clear();
  say($('register-msg'), '');
  $('btn-register').hidden = true;
  $('btn-back-2').hidden = true;
  $('register-done').hidden = false;
  $('register-done-line').textContent = sent
    ? `등록했어요 · 확인 대기 ${row.units}대`
    : fixing
      ? `서버가 받지 않았어요. 고칠 것이 있어요: ${(row.fix && row.fix.message) || ''} · [보내기 대기]에서 고쳐 주세요`
      : '보내기 대기에 넣었어요. 연결되면 저절로 보내요';
  // 서버가 받지 않은 묶음: 어느 번호가 왜 막혔는지(보내기 대기의 줄과 같은 글)와 바로 가는 단추를 보여요.
  const fixUnits = fixing && row.fix && Array.isArray(row.fix.units) ? row.fix.units.filter((u) => u && typeof u === 'object') : [];
  fill($('register-numbers'), fixUnits.map((u) => h('li', {}, [u.number, u.message].filter(Boolean).join(' · '))));
  $('btn-register-outbox').hidden = !fixing;
  $('btn-kakao').hidden = !sent;
  $('btn-kakao').dataset.batch = row.batch_id;
  say($('kakao-msg'), '', '');
  say($('register-warning'), '', '');
  call('inv_take_warning').then((w) => say($('register-warning'), w || '', '')).catch(() => {});
  app.refresh();
}

async function register() {
  const btn = $('btn-register');
  const msg = $('register-msg');
  btn.disabled = true;
  say(msg, '등록하는 중이에요…', 'wait');
  fill($('register-numbers'));
  try {
    // 화면이 Rust에 넘기는 초안(본문은 Rust가 이것으로 만들어요)
    await call('inv_draft_save', { draft });
    const retyped = {};
    for (const dp of draft.phones) if (dp.retyped) retyped[dp.phone.number] = dp.retyped;
    registered(await call('inv_register', { retyped }));
  } catch (e) {
    if (e.code === 'no_person' || e.code === 'register_window') {
      say(msg, e.message);
      const got = await askPerson(draft.batch_id);
      if (got) {
        who = got;
        return await register();
      }
      return undefined;
    }
    say(msg, e.message);
    fill($('register-numbers'), (e.numbers || []).map((n) => h('li', {}, n)));
  } finally {
    btn.disabled = false;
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
    draft = await call('inv_draft_new');
  } catch (e) {
    say($('home-msg'), e.message);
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
      const note = [e.message, '앱을 껐다 켜면 찍던 목록을 다시 불러와요'].filter(Boolean).join(' · ');
      const two = Array.isArray(draft.phones) && draft.phones.length > 0;
      return async () => {
        if (two) await openStep2();
        else await openStep1();
        say($(two ? 'intake2-msg' : 'intake1-msg'), note);
      };
    }
    gp0().ack(live.ack);
    return () => openStep2();
  }
  draft.scanning = false;
  await save($('intake1-msg'));
  const lost = lostScan(pending);
  return async () => {
    await openStep1();
    if (lost) say($('intake1-msg'), lost);
  };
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
  });
  $('btn-place-other').addEventListener('click', () => {
    $('btn-place-other').hidden = true;
    $('place-pick').hidden = false;
    $('place-reason-box').hidden = false;
  });
  $('btn-scan').addEventListener('click', async () => {
    const msg = $('intake1-msg');
    const err = collect1();
    if (err) {
      say(msg, err);
      return;
    }
    const btn = $('btn-scan');
    btn.disabled = true;
    say(msg, '');
    try {
      await followCarrier();
      if (await scanRound(draft.carrier, msg)) await openStep2();
    } catch (e) {
      say(msg, e.message);
    } finally {
      btn.disabled = false;
    }
  });
  // [이 입고 버리기]는 1/3과 2/3에 있어요(찍은 뒤에도 버릴 수 있게).
  const discard = async () => {
    if (!(await confirmTwice('만들던 입고를 버려요. 찍은 폰 목록도 지워져요'))) return;
    await call('inv_draft_drop').catch(() => {});
    draft = null;
    app.goHome();
  };
  $('btn-intake-drop').addEventListener('click', discard);
  $('btn-intake-drop2').addEventListener('click', discard);
  // 2/3 → 1/3: 고친 것(통신사·불량·다시 친 번호)을 저장하고 1/3의 칸을 초안으로 다시 채워요.
  $('btn-back-1').addEventListener('click', async () => {
    if (await save()) await openStep1();
  });
  // 1/3 → 2/3(찍은 폰이 있을 때만 보여요): 칸을 초안에 옮기고, 빠진 것이 없으면 다시 찍지 않고 2/3으로 가요.
  $('btn-to-2').addEventListener('click', async () => {
    const msg = $('intake1-msg');
    const err = collect1();
    if (err) {
      say(msg, err);
      return;
    }
    say(msg, '');
    await followCarrier();
    if (await save(msg)) await openStep2();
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
    draft.count_reason = $('in-count-reason').value.trim() || null;
    await save();
  });
  $('btn-carrier-set').addEventListener('click', setCarrier);
  $('btn-defect').addEventListener('click', toggleDefect);
  $('btn-drop-blocked').addEventListener('click', dropBlocked);
  $('btn-more').addEventListener('click', scanMore);
  $('btn-to-register').addEventListener('click', async () => {
    if (await save()) openStep3();
  });
  $('btn-back-2').addEventListener('click', () => openStep2());
  $('btn-register').addEventListener('click', register);
  $('btn-kakao').addEventListener('click', kakao);
  $('btn-done-home').addEventListener('click', () => app.goHome());
  $('btn-register-outbox').addEventListener('click', () => app.outbox());
}
