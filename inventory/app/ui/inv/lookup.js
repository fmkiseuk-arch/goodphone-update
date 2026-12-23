// 번호 찾기(여러 줄 또는 [찍기]) · 우리 매장 최근 입고.
// 화면 U4: 상태 줄은 나감 종류·날짜·확인 전/이동중 받을 곳(stateLine), 기록 줄은 PC와 같은 글(eventLine), 카드마다 [이 번호 처리].
import { call, scanner } from './api.js';
import { $, carrierName, fill, h, say, show, when } from './dom.js';
import { openAct } from './act.js';
import { eventLine, stateLine } from './app-extra.js';
import { numbersIn } from './paste-read.js';
import { askNumbers } from './paste-rules.js';

/** 묶음 상태(약속 1-4). */
const BATCH_STATE = { pending: '확인 대기', confirmed: '확인', rejected: '반려' };

const gp0 = () => window.gp0;

function modelText(m) {
  if (!m) return '모델 모름';
  return [m.pet_name || m.model_name, m.colour, m.capacity].filter(Boolean).join(' ');
}

function unitCard(u) {
  const events = (u.events || []).map((e) => h('li', {}, [when(e.at), e.actor, eventLine(e)].filter(Boolean).join(' · ')));
  return h('article', { class: 'card unit' },
    h('div', { class: 'title' }, `${u.number} · ${stateLine(u)}${u.test ? ' · 시험' : ''}`),
    h('div', {}, [u.place_name, modelText(u.model), `통신사 ${carrierName(u.carrier)}`, u.defect ? '불량' : null].filter(Boolean).join(' · ')),
    h('div', { class: 'small muted' }, [u.in_date ? `입고 ${u.in_date}` : null, u.supplier_name].filter(Boolean).join(' · ')),
    events.length ? h('ul', { class: 'small events' }, events) : null,
    u.brand && u.number
      ? h('div', { class: 'buttons' }, h('button', { onclick: () => openAct({ units: [{ brand: u.brand, number: u.number }] }) }, '이 번호 처리'))
      : null);
}

function answerBlock(a) {
  if (a && a.error) return h('div', { class: 'card' }, h('div', { class: 'error' }, a.error.message || '찾지 못했어요'));
  const units = (a && a.units) || [];
  return h('section', { class: 'answer' },
    h('h2', {}, a.query),
    units.length ? units.map(unitCard) : h('p', { class: 'muted' }, '서버에 없는 번호예요.'));
}

/** 찾은 차례: 마지막에 찾은 번호의 답만 그려요(늦게 온 앞 답이 새 번호의 카드를 덮지 않게, HANDAPP-11). */
let gen = 0;

/**
 * 안 찾고 뺀 것과 다음에 할 일을 말하는 글(없으면 빈 글). `dropped`: 서버에 안 묻는 글의 수(손님 이름 · 전화 등), 그 가운데 `won`은 번호 곁에 적힌 금액들, `rrn`은
 * 주민번호처럼 보이는 것마다 하나, `unsure`는 주민번호의 뒷자리일 수도 있는 번호의 수예요(손님 값이라 몇 개인지만 말해요).
 */
function leftOut(dropped, won, rrn, unsure) {
  const rest = rrn.length ? 0 : dropped - won.length - unsure; // 주민번호가 든 글이면 그 곁의 이름까지 손님 글이라 한 번만 말해요
  return [
    won.length ? `금액으로 보이는 숫자 ${won.length}개는 뺐어요: ${won.slice(0, 3).join(' · ')}${won.length > 3 ? ' …' : ''}. 폰 번호면 그 번호만 따로 넣어 주세요` : '',
    rrn.length ? `주민번호처럼 보여서 ${rrn.length}개는 뺐어요. 폰 번호면 뒤의 일곱 자리만 넣어 주세요` : '',
    unsure ? `주민번호일 수 있어서 ${unsure}개는 안 찾았어요. 폰 번호면 그 번호만 붙여 주세요` : '',
    rest > 0 ? `번호가 아닌 글 ${rest}개는 뺐어요` : '',
  ].filter(Boolean).join('. ');
}

/** `note`: 안 찾고 뺀 것을 말하는 글. 말없이 빼지 않아요. */
async function find(inputs, note = '') {
  const msg = $('lookup-msg');
  const mine = ++gen;
  const list = inputs.map((s) => s.trim()).filter(Boolean);
  if (!list.length) {
    if (note) fill($('lookup-results')); // 앞에 찾은 답을 이 글의 답으로 읽지 않게
    say(msg, note ? `폰 번호가 없어요. ${note}` : '찾을 번호를 넣어 주세요');
    return;
  }
  say(msg, '찾는 중이에요…', 'wait');
  fill($('lookup-results'));
  try {
    const answers = await call('inv_lookup', { inputs: list });
    if (mine !== gen) return;
    say(msg, note, '');
    fill($('lookup-results'), answers.map(answerBlock));
  } catch (e) {
    if (mine === gen) say(msg, e.message);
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

/** 앞에서 찾던 번호와 답은 치워요: 뒤로 나가도 앱은 그대로 있어서, 다음 날 다시 열면 어제의 상태를 오늘 것으로 읽어요(EMUREV-5). */
export function openLookup() {
  gen += 1;
  show('inv-lookup');
  $('lookup-text').value = '';
  say($('lookup-msg'), '');
  fill($('lookup-results'));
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
  $('btn-lookup-go').addEventListener('click', () => {
    const text = $('lookup-text').value;
    const { numbers, dropped, unsure } = askNumbers(text);
    const won = [];
    const rrn = [];
    numbersIn(text, { won, rrn }); // 무엇을 뺐는지 말할 것만 받아요. 서버에는 askNumbers가 고른 번호만 가요
    find(numbers, leftOut(dropped, won, rrn, unsure));
  });
  $('btn-lookup-scan').addEventListener('click', scanFind);
}
