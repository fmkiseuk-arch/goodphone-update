// 원가 대기: 무리(묶음 × 모델)마다 입고가를 한 번에 넣고, 엑셀에서 '일련번호 ⇥ 입고가'를 붙여 넣어요.
import { api } from './api.js';
import { h, clear, toast } from './dom.js';
import { fmtWon, parseMoney, modelText, carrierText } from './logic.js';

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

  const groups = (r.groups || []).map((g, i) => {
    const id = `cost-g${i}`;
    const input = h('input', { id, type: 'text', inputmode: 'numeric', autocomplete: 'off', class: 'money' });
    const put = async () => {
      const cost = parseMoney(input.value);
      if (cost === null || Number.isNaN(cost)) {
        toast('입고가는 숫자로 넣어 주세요');
        return;
      }
      try {
        const a = await api('POST', '/cost-wait/apply', { unit_ids: g.units.map(u => u.unit_id), cost });
        const skipped = (a.skipped || []).length;
        toast(`${a.updated}대에 넣었어요${skipped ? ` · 건너뜀 ${skipped}대` : ''}`);
      } catch (e) {
        toast(e.message);
      }
      await redraw();
    };
    input.addEventListener('keydown', ev => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        put();
      }
    });
    const supplier = g.supplier ? g.supplier.name : '거래처 없음';
    return h('section', { class: 'cost-group' },
      h('h3', {}, `${supplier} · ${g.in_date} · ${modelText(g.model)} · ${g.units.length}대`),
      h('p', { class: 'numbers' }, g.units.map(u => `${u.number} (${carrierText(u.carrier)})`).join(', ')),
      h('div', { class: 'row' },
        h('label', { for: id, class: 'inline' }, '입고가'), input,
        h('button', { type: 'button', class: 'primary', on: { click: put } }, '넣기')));
  });

  root.append(h('h2', {}, `원가 대기 ${r.total}대`));
  if (groups.length) root.append(...groups);
  else root.append(h('p', { class: 'empty' }, '원가 대기 폰이 없어요'));

  // 붙여넣기: 미리 보기 → [넣기].
  const text = h('textarea', { id: 'cost-paste', rows: 8, placeholder: '일련번호 ⇥ 입고가' });
  const result = h('div', { class: 'paste-result' });
  const showAnswer = a => {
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
          click: async () => {
            try {
              const done = await api('POST', '/cost-wait/paste', { text: text.value, apply: true });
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
    try {
      showAnswer(await api('POST', '/cost-wait/paste', { text: text.value, apply: false }));
    } catch (e) {
      result.append(h('p', { class: 'error' }, e.message));
    }
  };
  root.append(
    h('h2', {}, '붙여넣기'),
    h('label', { for: 'cost-paste' }, '엑셀에서 일련번호와 입고가 두 칸을 복사해 붙여 넣어요'),
    text,
    h('div', { class: 'row' }, h('button', { type: 'button', on: { click: preview } }, '미리 보기')),
    result);
}
