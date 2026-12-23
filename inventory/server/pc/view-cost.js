// 원가 대기: 무리(거래처 × 입고일 × 모델, 화면 U3)마다 입고가를 한 번에 넣고, 엑셀에서 '일련번호 ⇥ 입고가'를 붙여
// 넣어요. 무리 하나에 넣으면 그 무리만 빼고 숫자를 줄여요(화면을 다시 그리지 않아 쓰던 자리가 그대로예요).
// 붙여넣기로 넣은 뒤에는 새 목록으로 다시 그리되 못 찾은 번호와 다른 무리에 치던 입고가를 남겨요.
import { api } from './api.js';
import { h, clear, toast, askYes } from './dom.js';
import { fmtWon, parseMoney, modelText, carrierText, costAskText, pasteAskText } from './logic.js';
import { mergeCostGroups, lostZero, costChanged, costDoneText } from './intake-extra.js';
import { badTexts, costPlan, isOneCell, looksText, pasteInto, zeroFilled } from './cost-paste.js';
import { isGuest, stayText } from './paste-everywhere.js';

/** 무리의 묶음 링크는 5개까지 보여요. */
const LINKS = 5;

/** 넣을 줄이 하나도 없는 손님 글인지: 붙여넣기 칸에도 서버에도 안 보내고 말만 해요. 손님 칸이 같이 있는 입고가 표는 번호와 입고가만 보내요. */
const onlyGuest = said => isGuest(said) && !costPlan(said).text.trim();
const GUEST_SAID = stayText('guest', '');

/** 붙인 글을 붙여넣기 칸의 from~to 자리에 넣고 바로 미리 보여요. */
function addPaste(box, from, to, said) {
  const { value, at } = pasteInto(box.value, from, to, said);
  box.value = value;
  box.setSelectionRange(at, at);
  box.dispatchEvent(Object.assign(new Event('input'), { inputType: 'insertFromPaste' }));
}

/** 글 칸 밖에 붙인 글: [원가 대기] 화면이면 붙여넣기 칸에 이어 넣고 미리 보여요. 그 화면이 아니면 false예요. */
export function costHand(said) {
  const box = document.getElementById('cost-paste');
  if (!box) return false;
  if (onlyGuest(said)) {
    toast(GUEST_SAID);
    return true;
  }
  addPaste(box, box.value.length, box.value.length, said);
  box.focus();
  box.scrollIntoView(); // 미리 본 것이 칸 아래에 나와요
  return true;
}

/**
 * 원가 대기 화면(VIEWS.cost). kept는 붙여넣기 [넣기] 뒤 다시 그릴 때 남길 것이에요: answer는 넣은 답(못 찾은 번호 등),
 * boxes는 옛 화면의 입고가 칸들(무리 열쇠 → 칸)이라 치던 값과 커서를 새 칸으로 옮겨요(최종 점검 PCSTOCK-6). text는 옛 붙이는 칸, said는 넣은
 * 글이에요: 기다리는 사이 더 붙이거나 고친 글도 옮겨요.
 */
export async function renderCost(root, ctx, kept = { answer: null, boxes: new Map() }) {
  const r = await api('GET', '/cost-wait');
  const typing = [...kept.boxes.keys()].find(key => kept.boxes.get(key) === document.activeElement);
  const inText = kept.text === document.activeElement;
  clear(root); // 다시 그릴 때는 새 목록이 온 뒤에 지워요: 보던 자리가 그대로고, 못 받으면 옛 화면이 남아요.

  let total = r.total;
  const head = h('h2', {}, `원가 대기 ${total}대`);
  const boxes = new Map(); // 무리 열쇠 → 입고가 칸
  const groups = mergeCostGroups(r.groups).map((g, i) => {
    const id = `cost-g${i}`;
    const input = h('input', {
      id, type: 'text', inputmode: 'numeric', autocomplete: 'off', class: 'money', value: kept.boxes.get(g.key)?.value,
    });
    boxes.set(g.key, input);
    let section = null;
    let busy = false;
    const put = async () => {
      if (busy) return;
      const cost = parseMoney(input.value);
      if (cost === null || Number.isNaN(cost)) {
        toast('입고가는 숫자로 넣어 주세요');
        return;
      }
      // 0원 · 출고가와 너무 다른 값은 무리 전체에 넣기 전에 물어요(점검 SRVREST-4).
      busy = true;
      const ask = costAskText(g.units.length, cost, price);
      if (ask && !(await askYes(ask))) {
        busy = false;
        input.focus();
        return;
      }
      let a;
      try {
        a = await api('POST', '/cost-wait/apply',
          { unit_ids: g.units.map(u => u.unit_id), cost, model_id: g.model ? g.model.model_id : null });
      } catch (e) {
        toast(e.message);
        busy = false;
        return;
      }
      const again = '[원가 대기]를 다시 열어 주세요';
      toast(costDoneText(a, again));
      // 넣은 폰도 건너뛴 폰(이미 값이 있음·반려)도 이제 원가 대기가 아니라 무리째 빼요. 다음 무리 칸에 초점을 줘요. 그 사이
      // 모델이 바뀐 폰은 아직 원가 대기라 숫자에 남겨요. 다른 무리에 치던 값이 지워지지 않게 여기서 다시 그리지는 않아요.
      const all = [...root.querySelectorAll('section.cost-group')];
      const k = all.indexOf(section);
      const next = all[k + 1] || all[k - 1] || null;
      section.remove();
      boxes.delete(g.key);
      const changed = costChanged(a);
      total = Math.max(0, total - g.units.length + changed);
      head.textContent = `원가 대기 ${total}대`;
      // 답을 기다리는 사이 다른 무리나 붙여넣기 칸에 치고 있으면 커서를 두어요: 옮기면 치던 입고가가 두 무리로 갈라져요(설치 전 점검
      // SEAMPC-2). 이 무리의 칸 · 단추에 있던 커서는 위에서 무리를 빼며 body로 갔어요.
      if (next && document.activeElement === document.body) next.querySelector('input.money').focus();
      if (!next) head.after(h('p', { class: 'empty' }, total ? `모델이 바뀐 폰이 남아 있어요. ${again}` : '원가 대기 폰이 없어요'));
      ctx.refreshTitle();
    };
    input.addEventListener('keydown', ev => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        put();
      }
    });
    const supplier = g.supplier ? g.supplier.name : '거래처 없음';
    const price = g.model && g.model.release_price !== null && g.model.release_price !== undefined
      ? g.model.release_price : null;
    const links = g.batch_ids.slice(0, LINKS).map((b, k) => h('a', { href: `#batch/${b}` }, `묶음 ${k + 1}`));
    const more = g.batch_ids.length > LINKS ? h('span', {}, `외 ${g.batch_ids.length - LINKS}묶음`) : null;
    section = h('section', { class: 'cost-group' },
      h('h3', {}, `${supplier} · ${g.in_date} · ${modelText(g.model)} · ${g.units.length}대`),
      h('p', { class: 'cost-meta' }, price !== null ? h('span', {}, `출고가 ${fmtWon(price)}`) : null, links, more),
      h('p', { class: 'numbers' }, g.units.map(u => `${u.number} (${carrierText(u.carrier)})`).join(', ')),
      h('div', { class: 'row' },
        h('label', { for: id, class: 'inline' }, '입고가'), input,
        price !== null ? h('button', {
          type: 'button',
          on: {
            click: () => {
              input.value = String(price);
              input.focus();
            },
          },
        }, '출고가로') : null,
        h('button', { type: 'button', class: 'primary', on: { click: put } }, '넣기')));
    return section;
  });

  root.append(head);
  if (groups.length) root.append(...groups);
  else root.append(h('p', { class: 'empty' }, '원가 대기 폰이 없어요'));

  // 붙여넣기: 미리 보기 → [넣기]. [넣기]는 미리 본 것(plan: 번호와 입고가만 남긴 글)만 보내요. 칸을 고치면 옛 미리 보기와 [넣기]를 지워서
  // 다시 미리 봐야 넣을 수 있어요(turn: 답을 기다리는 사이 칸이 바뀌었거나 다시 눌렀으면 그 답은 버려요). 넣은 뒤 남긴 답은
  // (applied, [넣기]가 없어요) 그 번호를 보며 마저 칠 수 있게 다시 미리 볼 때까지 둬요.
  const text = h('textarea', { id: 'cost-paste', rows: 8, placeholder: '일련번호 ⇥ 입고가' });
  let pasted = null; // 이미 넣은 글. 새 목록을 못 받으면 칸에 그대로 남아 있어요.
  // 적고 안 넣은 입고가 칸과 붙인 글이 있으면 메뉴로 떠나기 전에 물어요(설치 전 점검 SEAMPC-9).
  if (ctx.setLeave) {
    ctx.setLeave(() => [...boxes.values()].filter(b => b.value.trim()).length + (text.value.trim() && text.value !== pasted ? 1 : 0));
  }
  const result = h('div', { class: 'paste-result' });
  let turn = 0;
  let applied = false;
  text.addEventListener('input', ev => {
    turn += 1;
    if (!applied) clear(result);
    // 붙이면 바로 미리 보여요. 넣는 것은 사람이 [넣기]로 해요.
    if (ev.inputType === 'insertFromPaste') preview();
  });
  text.addEventListener('paste', ev => {
    const said = ev.clipboardData ? ev.clipboardData.getData('text/plain') : '';
    if (onlyGuest(said)) {
      ev.preventDefault();
      toast(GUEST_SAID);
      return;
    }
    if (isOneCell(said)) return; // 브라우저가 커서 자리에 넣어요
    ev.preventDefault();
    addPaste(text, text.selectionStart, text.selectionEnd, said);
  });
  /** 보내고, 서버가 못 읽은 줄에 여기서 뺀 줄(plan.bad)을 더해 돌려줘요. short는 앞의 0을 채워 다시 찾은 번호예요. */
  const send = async (plan, apply) => {
    const a = await api('POST', '/cost-wait/paste', { text: plan.text, apply });
    return { ...a, bad_lines: [...(a.bad_lines || []), ...plan.bad], short: plan.short, look: plan.look };
  };
  const showAnswer = (a, plan) => {
    clear(result);
    applied = a.applied;
    const bad = a.bad_lines || [];
    const hit = a.applied ? '넣음' : '맞음';
    result.append(h('p', {},
      `${hit} ${a.matched.length} · 이미 있음 ${a.has_value.length} · 못 찾음 ${a.not_found.length} · 못 읽음 ${bad.length}`));
    const filled = a.short.map(n => n.padStart(7, '0'));
    const rows = [
      ...a.matched.map(m => [m.number, fmtWon(m.cost), filled.includes(m.number) ? `${hit} · 앞의 0을 채워 찾았어요` : hit]),
      ...a.has_value.map(m => [m.number, fmtWon(m.cost), '이미 있음']),
      ...a.not_found.map(n => [n, '', lostZero(n) ? '못 찾음 · 앞의 0이 빠졌을 수 있어요' : '못 찾음']),
    ];
    if (rows.length) {
      result.append(h('div', { class: 'scroll' }, h('table', {},
        h('thead', {}, h('tr', {}, ['번호', '입고가', ''].map(t => h('th', {}, t)))),
        h('tbody', {}, rows.map(cells => h('tr', {}, cells.map(c => h('td', {}, c))))))));
    }
    if (bad.length) {
      result.append(h('ul', { class: 'blocked' }, badTexts(bad).map(t => h('li', {}, t))));
    }
    for (const t of looksText(a.look || [])) result.append(h('p', {}, h('span', { class: 'it-yellow' }, t)));
    if (!a.applied && a.matched.length) {
      result.append(h('button', {
        type: 'button', class: 'primary',
        on: {
          click: async ev => {
            const btn = ev.currentTarget;
            const said = text.value; // 미리 본 글이에요: 칸을 고치면 이 단추가 없어져요.
            btn.disabled = true; // 두 번 눌러도 한 번만 보내요(다시 그리거나 못 넣을 때까지 꺼 둬요).
            const ask = pasteAskText(a.matched);
            if (ask && !(await askYes(ask))) {
              btn.disabled = false;
              return;
            }
            let done;
            try {
              done = await send(plan, true);
            } catch (e) {
              toast(e.message); // 못 넣었으면 붙여 넣은 글 · 미리 보기 · 치던 입고가를 그대로 둬요.
              btn.disabled = false;
              return;
            }
            toast(`${done.matched.length}대에 넣었어요`);
            pasted = said;
            try {
              await renderCost(root, ctx, { answer: done, boxes, text, said });
            } catch (e) {
              toast(e.message);
              showAnswer(done);
            }
            ctx.refreshTitle();
          },
        },
      }, '넣기'));
    }
  };
  const preview = async () => {
    clear(result);
    applied = false;
    turn += 1;
    const mine = turn;
    if (onlyGuest(text.value)) {
      result.append(h('p', { class: 'error' }, GUEST_SAID));
      return;
    }
    let plan = { ...costPlan(text.value), short: [] };
    try {
      let a = await send(plan, false);
      // 엑셀이 앞의 0을 지운 번호면 채워서 한 번 더 찾아봐요. 적힌 그대로 있는 번호가 먼저예요.
      const filled = { ...plan, text: zeroFilled(plan.text, a.not_found), short: a.not_found };
      if (filled.text !== plan.text) {
        const more = await send(filled, false);
        if (more.not_found.length < a.not_found.length) [a, plan] = [more, filled];
      }
      if (mine === turn) showAnswer(a, plan);
    } catch (e) {
      if (mine === turn) result.append(h('p', { class: 'error' }, e.message));
    }
  };
  root.append(
    h('h2', {}, '붙여넣기'),
    h('label', { for: 'cost-paste' }, '엑셀 · 시트에서 일련번호와 입고가를 복사해 붙여 넣어요. 다른 칸도 같이 복사했으면 머리줄(일련번호 · 입고가)까지 복사해 주세요'),
    text,
    h('div', { class: 'row' }, h('button', { type: 'button', on: { click: preview } }, '미리 보기')),
    result);
  // 붙여넣기로 넣은 뒤: 못 찾음 · 못 읽음 · 이미 있음 · 봐 달라는 말이 있으면 마저 처리하게 그 답을 남겨 둬요.
  const a = kept.answer;
  if (kept.text?.value.trim() && kept.text.value !== kept.said) {
    text.value = kept.text.value; // 넣은 줄은 '이미 있음'으로 나와요. 머리줄이 있어야 어느 칸이 입고가인지 알아서 통째로 옮겨요.
    preview();
  } else if (a && (a.not_found.length || a.has_value.length || (a.bad_lines || []).length || (a.look || []).length)) showAnswer(a);
  boxes.get(typing)?.focus();
  if (inText) {
    text.focus();
    text.setSelectionRange(kept.text.selectionStart, kept.text.selectionEnd);
  }
}
