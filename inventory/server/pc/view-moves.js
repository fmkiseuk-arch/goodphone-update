// 이동 탭: 위에 확인할 것(열린 것·최근 확인한 것), 아래에 이동 목록(이동중·최근 끝난 이동). '#moves/<번호>'는 이동 보기예요.
// 서버가 준 글(사유·비고·이름)은 모두 h(=textContent)로만 넣어요.
import { api } from './api.js';
import { h, clear, askText, toast } from './dom.js';
import {
  fmtKst, modelText, moveStateText, moveCountText, resultText, checkKindText, checkCanDone, checkDetailText,
  checkUnitsText, lookupHash,
} from './logic.js';

/** 두 갈래 단추: 누른 쪽이 'on'이에요. */
function toggle(choices, current, onPick) {
  return h('div', { class: 'choices' }, choices.map(([value, label]) => h('button', {
    type: 'button', class: value === current ? 'on' : null, on: { click: () => onPick(value) },
  }, label)));
}

/** 이동 한 줄의 머리 글: '이동 · 창동→다산 · 12-15 14:05 · 다산 김시험 · 창동'. */
function moveHead(m) {
  return [m.phoneclick, `${m.from?.name ?? ''}→${m.to?.name ?? ''}`, fmtKst(m.sent_at), m.sent_by]
    .filter(Boolean).join(' · ');
}

/** 이동 줄의 표시들: 상태 · 24시간 넘음 · 시험. */
function moveMarks(m) {
  return [moveStateText(m.state), m.late ? '24시간 넘음' : null, m.test ? '시험' : null].filter(Boolean).join(' · ');
}

/** 확인할 것 한 줄. onDone은 [확인했어요] 뒤에 불러요. */
function checkRow(c, ctx, onDone) {
  const numbers = (c.units || []).map(u => u.number);
  const head = [checkKindText(c.kind), fmtKst(c.at), c.actor, c.place_name].filter(Boolean).join(' · ');
  const detail = checkDetailText(c);
  const buttons = [];
  if (checkCanDone(c)) {
    buttons.push(h('button', {
      type: 'button', class: 'primary',
      on: {
        click: async () => {
          const note = await askText('확인했어요', { label: '메모(없어도 돼요)', optional: true });
          if (note === null) return;
          try {
            await api('POST', `/checks/${encodeURIComponent(c.check_id)}/done`, { note: note || null });
            toast('확인했어요');
          } catch (e) {
            toast(e.message);
          }
          await onDone();
          ctx.refreshTitle();
        },
      },
    }, '확인했어요'));
  }
  if (c.kind === 'move_late' && c.action_id) {
    buttons.push(h('button', { type: 'button', on: { click: () => ctx.go(`#moves/${encodeURIComponent(c.action_id)}`) } },
      '이동 보기'));
  }
  if (numbers.length) {
    buttons.push(h('button', { type: 'button', on: { click: () => ctx.go(lookupHash(numbers)) } }, '번호 찾기'));
  }
  return h('div', { class: 'check-row' },
    h('p', { class: 'check-head' }, head, c.test ? h('span', { class: 'tag' }, '시험') : null),
    c.reason ? h('p', {}, `사유: ${c.reason}`) : null,
    detail ? h('p', { class: 'muted' }, detail) : null,
    numbers.length ? h('p', { class: 'numbers' }, checkUnitsText(c.units).join(', ')) : null,
    c.done_at ? h('p', { class: 'muted' },
      `확인: ${[c.done_by, fmtKst(c.done_at), c.note].filter(Boolean).join(' · ')}`) : null,
    buttons.length ? h('div', { class: 'row' }, buttons) : null);
}

/** 이동 보기('#moves/<번호>'). */
async function renderMove(root, ctx, moveId) {
  let m;
  try {
    m = await api('GET', `/moves/${encodeURIComponent(moveId)}`);
  } catch (e) {
    if (e.status === 404 || e.status === 400) {
      root.append(
        h('p', { class: 'empty' }, '이동을 찾지 못했어요'),
        h('button', { type: 'button', on: { click: () => ctx.go('#moves') } }, '목록으로'));
      return;
    }
    throw e;
  }
  const units = m.units || [];
  root.append(h('div', {},
    h('h2', {}, moveHead(m)),
    h('p', {}, `${moveCountText(m)} · ${moveMarks(m)}`),
    m.note ? h('p', {}, `비고: ${m.note}`) : null,
    h('div', { class: 'scroll' }, h('table', { class: 'move-units' },
      h('thead', {}, h('tr', {}, ['번호', '모델', '결과', '결과 때', ''].map(t => h('th', {}, t)))),
      h('tbody', {}, units.map(u => h('tr', {},
        h('td', { class: 'number' }, u.number),
        h('td', {}, modelText(u.model)),
        h('td', {}, resultText(u.result)),
        h('td', {}, u.result_at ? fmtKst(u.result_at) : ''),
        h('td', {}, h('button', { type: 'button', on: { click: () => ctx.go(lookupHash([u.number])) } }, '번호 찾기'))))))),
    h('div', { class: 'row' },
      units.length ? h('button', {
        type: 'button', on: { click: () => ctx.go(lookupHash(units.map(u => u.number))) },
      }, '모두 번호 찾기') : null,
      h('button', { type: 'button', on: { click: () => ctx.go('#moves') } }, '목록으로'))));
}

/** 이동 탭(VIEWS.moves). */
export async function renderMoves(root, ctx) {
  if (ctx.sub) {
    await renderMove(root, ctx, ctx.sub);
    return;
  }
  let checksDone = false;
  let movesDone = false;
  const checksArea = h('div', { class: 'checks' });
  const movesArea = h('div', { class: 'moves' });
  // 두 갈래 단추를 빨리 오가면 늦게 온 앞 목록이 뒤에 누른 단추 아래에 그려졌어요. 가장 나중 답만 그려요(점검 RACE-3).
  let checksGen = 0;
  let movesGen = 0;

  async function loadChecks() {
    const my = ++checksGen;
    let r;
    try {
      r = await api('GET', `/checks?done=${checksDone ? 1 : 0}`);
    } catch (e) {
      if (my !== checksGen) return;
      clear(checksArea).append(h('p', { class: 'error' }, e.message));
      return;
    }
    if (my !== checksGen) return;
    const list = r.checks || [];
    // 목록·빈 값(null)은 h()가 받아요(네이티브 append는 배열·null을 글로 바꿔요).
    clear(checksArea).append(h('div', {},
      h('h2', {}, '확인할 것'),
      toggle([[false, `열린 것 ${r.open_count ?? 0}`], [true, '최근 확인한 것']], checksDone, v => {
        checksDone = v;
        loadChecks();
      }),
      list.length
        ? list.map(c => checkRow(c, ctx, loadChecks))
        : h('p', { class: 'empty' }, checksDone ? '최근 14일에 확인한 것이 없어요' : '확인할 것이 없어요')));
  }

  async function loadMoves() {
    const my = ++movesGen;
    let r;
    try {
      r = await api('GET', `/moves?state=${movesDone ? 'done' : 'open'}`);
    } catch (e) {
      if (my !== movesGen) return;
      clear(movesArea).append(h('p', { class: 'error' }, e.message));
      return;
    }
    if (my !== movesGen) return;
    const list = r.moves || [];
    clear(movesArea).append(h('div', {},
      h('h2', {}, '이동'),
      toggle([[false, '이동중'], [true, '최근 끝난 이동']], movesDone, v => {
        movesDone = v;
        loadMoves();
      }),
      list.length
        ? h('div', { class: 'scroll' }, h('table', { class: 'moves' },
          h('thead', {}, h('tr', {}, ['', '보낸 곳→받을 곳', '보낸 때', '보낸 사람', '대수', '상태', '비고', ''].map(t => h('th', {}, t)))),
          h('tbody', {}, list.map(m => h('tr', {},
            h('td', {}, m.phoneclick ?? ''),
            h('td', {}, `${m.from?.name ?? ''}→${m.to?.name ?? ''}`),
            h('td', {}, fmtKst(m.sent_at)),
            h('td', {}, m.sent_by ?? ''),
            h('td', {}, moveCountText(m)),
            h('td', { class: m.late ? 'state' : null }, moveMarks(m)),
            h('td', {}, m.note ?? ''),
            h('td', {}, h('button', {
              type: 'button', on: { click: () => ctx.go(`#moves/${encodeURIComponent(m.move_id)}`) },
            }, '보기')))))))
        : h('p', { class: 'empty' }, movesDone ? '최근 14일에 끝난 이동이 없어요' : '이동중인 폰이 없어요')));
  }

  root.append(checksArea, movesArea,
    h('div', { class: 'row' }, h('button', {
      type: 'button',
      on: {
        click: async () => {
          await Promise.all([loadChecks(), loadMoves()]);
          ctx.refreshTitle();
        },
      },
    }, '새로 고침')));
  await Promise.all([loadChecks(), loadMoves()]);
}
