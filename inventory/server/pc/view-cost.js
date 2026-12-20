// 원가 대기: 무리(거래처 × 입고일 × 모델, 화면 U3)마다 입고가를 한 번에 넣고, 엑셀에서 '일련번호 ⇥ 입고가'를 붙여
// 넣어요. 무리 하나에 넣으면 그 무리만 빼고 숫자를 줄여요(화면을 다시 그리지 않아 쓰던 자리가 그대로예요).
import { api } from './api.js';
import { h, clear, toast, askYes } from './dom.js';
import { fmtWon, parseMoney, modelText, carrierText, costAskText, pasteAskText } from './logic.js';
import { mergeCostGroups } from './intake-extra.js';

/** 무리의 묶음 링크는 5개까지 보여요. */
const LINKS = 5;

/** 원가 대기 화면(VIEWS.cost). */
export async function renderCost(root, ctx) {
  const r = await api('GET', '/cost-wait');
  const redraw = async () => {
    clear(root);
    try {
      await renderCost(root, ctx);
    } catch (e) {
      root.append(h('p', { class: 'error' }, e.message));
    }
  };

  let total = r.total;
  const head = h('h2', {}, `원가 대기 ${total}대`);
  const groups = mergeCostGroups(r.groups).map((g, i) => {
    const id = `cost-g${i}`;
    const input = h('input', { id, type: 'text', inputmode: 'numeric', autocomplete: 'off', class: 'money' });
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
        a = await api('POST', '/cost-wait/apply', { unit_ids: g.units.map(u => u.unit_id), cost });
      } catch (e) {
        toast(e.message);
        busy = false;
        return;
      }
      const skipped = (a.skipped || []).length;
      toast(`${a.updated}대에 넣었어요${skipped ? ` · 건너뜀 ${skipped}대` : ''}`);
      // 넣은 폰도 건너뛴 폰(이미 값이 있음·반려)도 이제 원가 대기가 아니라 무리째 빼요. 다음 무리 칸에 초점을 줘요.
      const all = [...root.querySelectorAll('section.cost-group')];
      const k = all.indexOf(section);
      const next = all[k + 1] || all[k - 1] || null;
      section.remove();
      total = Math.max(0, total - g.units.length);
      head.textContent = `원가 대기 ${total}대`;
      if (next) next.querySelector('input.money').focus();
      else head.after(h('p', { class: 'empty' }, '원가 대기 폰이 없어요'));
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
  // 다시 미리 봐야 넣을 수 있어요(turn: 답을 기다리는 사이 칸이 바뀌었거나 다시 눌렀으면 그 답은 버려요).
  const text = h('textarea', { id: 'cost-paste', rows: 8, placeholder: '일련번호 ⇥ 입고가' });
  const result = h('div', { class: 'paste-result' });
  let turn = 0;
  text.addEventListener('input', () => {
    turn += 1;
    clear(result);
  });
  const showAnswer = (a, sent) => {
    clear(result);
    const bad = a.bad_lines || [];
    result.append(h('p', {},
      `맞음 ${a.matched.length} · 이미 있음 ${a.has_value.length} · 못 찾음 ${a.not_found.length} · 못 읽음 ${bad.length}`));
    const rows = [
      ...a.matched.map(m => [m.number, fmtWon(m.cost), '맞음']),
      ...a.has_value.map(m => [m.number, fmtWon(m.cost), '이미 있음']),
      ...a.not_found.map(n => [n, '', '못 찾음']),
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
            btn.disabled = true; // 두 번 눌러도 한 번만 보내요(다시 그릴 때까지 꺼 둬요).
            const ask = pasteAskText(a.matched);
            if (ask && !(await askYes(ask))) {
              btn.disabled = false;
              return;
            }
            try {
              const done = await api('POST', '/cost-wait/paste', { text: sent, apply: true });
              toast(`${done.matched.length}대에 넣었어요`);
            } catch (e) {
              toast(e.message);
            }
            await redraw();
          },
        },
      }, '넣기'));
    }
  };
  const preview = async () => {
    clear(result);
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
}
