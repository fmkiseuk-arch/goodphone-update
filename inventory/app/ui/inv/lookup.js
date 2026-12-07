// 번호 찾기(여러 줄 또는 [찍기]) · 우리 매장 최근 입고.
import { call, scanner } from './api.js';
import { $, carrierName, fill, h, say, show, when } from './dom.js';

/** 폰 상태(약속 1-3). */
const UNIT_STATE = {
  pending: '확인대기',
  stock: '재고',
  transit: '이동중',
  customer_out: '고객분출',
  out: '나감',
  rejected: '반려',
};
/** 묶음 상태(약속 1-4). */
const BATCH_STATE = { pending: '확인 대기', confirmed: '확인', rejected: '반려' };
/** 기록 종류(약속 1-8). */
const EVENT = {
  batch_registered: '등록',
  batch_confirmed: '확인',
  unit_removed: '빼기',
  batch_rejected: '반려',
  undone: '되돌림',
};

const gp0 = () => window.gp0;

function modelText(m) {
  if (!m) return '모델 모름';
  return [m.pet_name || m.model_name, m.colour, m.capacity].filter(Boolean).join(' ');
}

function unitCard(u) {
  const events = (u.events || []).map((e) => h('li', {}, [when(e.at), EVENT[e.kind] || e.kind, e.actor, e.reason].filter(Boolean).join(' · ')));
  return h('article', { class: 'card unit' },
    h('div', { class: 'title' }, `${u.number} · ${UNIT_STATE[u.state] || u.state}${u.test ? ' · 시험' : ''}`),
    h('div', {}, [u.place_name, modelText(u.model), `통신사 ${carrierName(u.carrier)}`, u.defect ? '불량' : null].filter(Boolean).join(' · ')),
    h('div', { class: 'small muted' }, [u.in_date ? `입고 ${u.in_date}` : null, u.supplier_name].filter(Boolean).join(' · ')),
    events.length ? h('ul', { class: 'small events' }, events) : null);
}

function answerBlock(a) {
  if (a && a.error) return h('div', { class: 'card' }, h('div', { class: 'error' }, a.error.message || '찾지 못했어요'));
  const units = (a && a.units) || [];
  return h('section', { class: 'answer' },
    h('h2', {}, a.query),
    units.length ? units.map(unitCard) : h('p', { class: 'muted' }, '서버에 없는 번호예요.'));
}

async function find(inputs) {
  const msg = $('lookup-msg');
  const list = inputs.map((s) => s.trim()).filter(Boolean);
  if (!list.length) {
    say(msg, '찾을 번호를 넣어 주세요');
    return;
  }
  say(msg, '찾는 중이에요…', 'wait');
  fill($('lookup-results'));
  try {
    const answers = await call('inv_lookup', { inputs: list });
    say(msg, '');
    fill($('lookup-results'), answers.map(answerBlock));
  } catch (e) {
    say(msg, e.message);
  }
}

/** [찍기]: 찍은 폰 번호들로 찾아요(초안과 상관없어요). 번호를 꺼내자마자 결과를 받았다고 알려 다음 시작에 0단계 결과로 되살아나지 않게 해요. */
async function scanFind() {
  const btn = $('btn-lookup-scan');
  btn.disabled = true;
  try {
    const s = await scanner('scan_live');
    const numbers = [...new Set((s.phones || []).map((p) => p.number))];
    gp0().ack(s.ack);
    if (!numbers.length) {
      say($('lookup-msg'), '찍은 번호가 없어요');
      return;
    }
    $('lookup-text').value = numbers.join('\n');
    await find(numbers);
  } catch (e) {
    say($('lookup-msg'), e.message);
  } finally {
    btn.disabled = false;
  }
}

export function openLookup() {
  show('inv-lookup');
  say($('lookup-msg'), '');
}

// ---- 최근 입고 ----

function recentRow(b) {
  const state = BATCH_STATE[b.state] || b.state;
  const line = `${when(b.registered_at)} · ${b.supplier_name || '거래처 모름'} · ${b.unit_count}대 · ${state}${b.reason ? ` · ${b.reason}` : ''}${b.test ? ' · 시험' : ''}`;
  return h('article', { class: 'card row-card' },
    h('div', {}, line),
    b.registered_by ? h('div', { class: 'small muted' }, b.registered_by) : null);
}

export async function openRecent() {
  show('inv-recent');
  const msg = $('recent-msg');
  say(msg, '불러오는 중이에요…', 'wait');
  $('recent-place').textContent = '';
  fill($('recent-list'));
  try {
    const r = await call('inv_recent');
    say(msg, '');
    $('recent-place').textContent = r.place ? `${r.place.name} · 최근 14일` : '내가 등록한 입고 · 최근 14일';
    const rows = r.batches || [];
    fill($('recent-list'), rows.length ? rows.map(recentRow) : h('p', { class: 'muted' }, '최근 입고가 없어요.'));
  } catch (e) {
    say(msg, e.message);
  }
}

export function initLookup() {
  $('btn-lookup-go').addEventListener('click', () => find($('lookup-text').value.split('\n')));
  $('btn-lookup-scan').addEventListener('click', scanFind);
}
