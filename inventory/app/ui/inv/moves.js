// 받을 이동(설계 6장): 우리 매장으로 오는 이동마다 제목·상태 줄(글은 Rust의 move_lines), 제목을 누르면 폰마다 결과.
// [찍어서 받기]는 [찍어서 처리]를 그 이동 번호와 맞춰 보며 바로 찍기로 열어요(받기 단추는 그 화면의 '우리 매장으로 오는 중' 줄에 있어요).
import { openAct } from './act.js';
import { call } from './api.js';
import { $, fill, h, say, show } from './dom.js';
import { askPerson } from './login.js';

const PERSON_TEXT = '받을 이동을 볼 사람의 이름과 비밀번호를 넣어 주세요';

let app = null;

function moveCard(m) {
  const list = h('ul', { class: 'small act-units', hidden: true }, (m.units || []).map((u) => h('li', {}, u.line)));
  const title = h('button', {
    class: 'link act-title',
    'aria-expanded': 'false',
    onclick: () => {
      list.hidden = !list.hidden;
      title.setAttribute('aria-expanded', list.hidden ? 'false' : 'true');
    },
  }, m.title || '');
  return h('article', { class: 'card row-card move-row' },
    title,
    h('div', { class: 'small muted' }, m.sub || ''),
    list,
    h('div', { class: 'row-buttons' }, h('button', { class: 'primary', onclick: () => openAct({ scan: true, expect: expectOf(m) }) }, '찍어서 받기')));
}

/** [찍어서 받기]가 맞춰 볼 그 이동의 아직 안 받은 번호(화면 U4). 받은 번호는 Rust act()가 done에 더해요. */
function expectOf(m) {
  const units = (m.units || []).filter((u) => u && u.open !== false).map((u) => ({ brand: u.brand, number: u.number, line: u.line }));
  return { move_id: m.move_id, title: m.title || '', units, done: [] };
}

/**
 * 받을 이동 화면을 열어요(열 때마다 서버에 다시 물어요). 공용 폰은 기기 열쇠에 사람이 없어 서버가 보여 주지 않아요: 볼 사람의 이름을 먼저 묻고
 * 그 번호의 열쇠로 물어요(닫으면 첫 화면 그대로, 전체 점검 APPCLIENT-1). 개인 폰은 묻지 않아요.
 */
export async function openMoves() {
  const me = app.status && app.status.me;
  let id = null;
  if (me && me.device && me.device.shared) {
    try {
      id = await call('inv_new_id');
    } catch (e) {
      say($('home-msg'), e.message);
      return;
    }
    if (!(await askPerson(id, PERSON_TEXT))) return;
  }
  show('inv-moves');
  const msg = $('moves-msg');
  say($('moves-note'), '');
  fill($('moves-list'));
  say(msg, '알아보는 중이에요…', 'wait');
  let v;
  try {
    v = await call('inv_incoming', { actionId: id });
    // 근무 매장을 모르면(출근 전에 앱을 켠 사람) 오늘 근무를 한 번 새로 묻고 다시 봐요: 서버의 이 답은 저장된 근무만 봐요(FLOWALL-1).
    if (v.note && !id) {
      await call('inv_me').catch(() => {});
      v = await call('inv_incoming', { actionId: id });
    }
  } catch (e) {
    say(msg, e.message);
    return;
  }
  say(msg, '');
  say($('moves-note'), v.note || '', '');
  const moves = v.moves || [];
  fill($('moves-list'), moves.length ? moves.map(moveCard) : h('p', { class: 'muted' }, '받을 이동이 없어요.'));
  await app.refresh();
}

export function initMoves(a) {
  app = a;
}
