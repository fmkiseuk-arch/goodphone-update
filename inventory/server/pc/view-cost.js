// 원가 대기: 무리(거래처 × 입고일 × 모델, 화면 U3)마다 입고가를 한 번에 넣고, 엑셀에서 '일련번호 ⇥ 입고가'를 붙여
// 넣어요. 무리 하나에 넣으면 그 무리만 빼고 숫자를 줄여요(화면을 다시 그리지 않아 쓰던 자리가 그대로예요).
// 붙여넣기로 넣은 뒤에는 새 목록으로 다시 그리되 못 찾은 번호와 다른 무리에 치던 입고가를 남겨요.
import { api } from './api.js';
import { h, clear, toast, askYes } from './dom.js';
import { fmtWon, parseMoney, modelText, carrierText, costAskText, pasteAskText } from './logic.js';
import { mergeCostGroups, lostZero, costChanged, costDoneText } from './intake-extra.js';

/** 무리의 묶음 링크는 5개까지 보여요. */
const LINKS = 5;

/**
 * 원가 대기 화면(VIEWS.cost). kept는 붙여넣기 [넣기] 뒤 다시 그릴 때 남길 것이에요: answer는 넣은 답(못 찾은 번호 등),
 * boxes는 옛 화면의 입고가 칸들(무리 열쇠 → 칸)이라 치던 값과 커서를 새 칸으로 옮겨요(최종 점검 PCSTOCK-6).
 */
export async function renderCost(root, ctx, kept = { answer: null, boxes: new Map() }) {
  const r = await api('GET', '/cost-wait');
  const typing = [...kept.boxes.keys()].find(key => kept.boxes.get(key) === document.activeElement);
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

  // 붙여넣기: 미리 보기 → [넣기]. [넣기]는 미리 본 글(sent)만 보내요. 칸을 고치면 옛 미리 보기와 [넣기]를 지워서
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
  text.addEventListener('input', () => {
    turn += 1;
    if (!applied) clear(result);
  });
  const showAnswer = (a, sent) => {
    clear(result);
    applied = a.applied;
    const bad = a.bad_lines || [];
    const hit = a.applied ? '넣음' : '맞음';
    result.append(h('p', {},
      `${hit} ${a.matched.length} · 이미 있음 ${a.has_value.length} · 못 찾음 ${a.not_found.length} · 못 읽음 ${bad.length}`));
    const rows = [
      ...a.matched.map(m => [m.number, fmtWon(m.cost), hit]),
      ...a.has_value.map(m => [m.number, fmtWon(m.cost), '이미 있음']),
      ...a.not_found.map(n => [n, '', lostZero(n) ? '못 찾음 · 앞의 0이 빠졌을 수 있어요' : '못 찾음']),
    ];
    if (rows.length) {
      result.append(h('div', { class: 'scroll' }, h('table', {},
        h('thead', {}, h('tr', {}, ['번호', '입고가', ''].map(t => h('th', {}, t)))),
        h('tbody', {}, rows.map(cells => h('tr', {}, cells.map(c => h('td', {}, c))))))));
    }
    if (bad.length) {
      result.append(h('ul', { class: 'blocked' }, bad.map(b => h('li', {}, `${b.line}번째 줄: ${b.why}`))));
    }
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
              done = await api('POST', '/cost-wait/paste', { text: sent, apply: true });
            } catch (e) {
              toast(e.message); // 못 넣었으면 붙여 넣은 글 · 미리 보기 · 치던 입고가를 그대로 둬요.
              btn.disabled = false;
              return;
            }
            toast(`${done.matched.length}대에 넣었어요`);
            pasted = said;
            try {
              await renderCost(root, ctx, { answer: done, boxes });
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
    const sent = text.value;
    try {
      const a = await api('POST', '/cost-wait/paste', { text: sent, apply: false });
      if (mine === turn) showAnswer(a, sent);
    } catch (e) {
      if (mine === turn) result.append(h('p', { class: 'error' }, e.message));
    }
  };
  root.append(
    h('h2', {}, '붙여넣기'),
    h('label', { for: 'cost-paste' }, '엑셀에서 일련번호와 입고가 두 칸을 복사해 붙여 넣어요'),
    text,
    h('div', { class: 'row' }, h('button', { type: 'button', on: { click: preview } }, '미리 보기')),
    result);
  // 붙여넣기로 넣은 뒤: 못 찾음 · 못 읽음 · 이미 있음이 있으면 마저 처리하게 그 답을 남겨 둬요.
  const a = kept.answer;
  if (a && (a.not_found.length || a.has_value.length || (a.bad_lines || []).length)) showAnswer(a);
  boxes.get(typing)?.focus();
}
