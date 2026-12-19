// [자료] 관리 값 표 고치기 도구(판매 ① 3C Task 8). 칸은 logic.js GRID_COLS 꼴이에요.
// 줄은 모두 글이고, 칸 글은 입력 칸 값(value)으로만 넣어요(나쁜 글도 글자 그대로 보여요).
import { h } from './dom.js';

/** 칸 하나: 고정 글 · 고르기 · 체크 · 글 칸. */
function cellInput(c, v, ph) {
  if (c.t === 'fixed') return h('span', { class: 'g-fixed' }, v);
  if (c.t === 'pick') {
    const opts = ['', ...c.o];
    if (v && !c.o.includes(v)) opts.push(v);
    return h('select', { 'aria-label': c.n }, opts.map(o => h('option', { value: o, selected: o === v }, o || '—')));
  }
  if (c.t === 'bool') return h('input', { type: 'checkbox', checked: v === 'true', 'aria-label': c.n });
  const num = c.t === 'int' || c.t === 'intOrNull' || c.t === 'money';
  return h('input', {
    type: 'text', value: v, 'aria-label': c.n, autocomplete: 'off', maxlength: 500,
    placeholder: ph || null, inputmode: num ? 'numeric' : null, class: num ? 'money' : null,
  });
}

function cellRead(c, el) {
  if (c.t === 'fixed') return el.textContent;
  if (c.t === 'bool') return el.checked ? 'true' : 'false';
  return el.value;
}

/**
 * 표 고치기: { cols, rows, onSave(rows), fixedRows, ph } → 요소. ph는 줄마다 칸의 흐린 글(없으면 null).
 * fixedRows면 [줄 더하기]·[지우기]가 없어요. [저장]은 지금 표의 줄(모두 글)을 onSave에 넘겨요.
 */
export function gridEditor({ cols, rows, onSave, fixedRows = false, ph = null }) {
  const tbody = h('tbody', {});
  const lines = [];
  const addLine = (r, p) => {
    const cells = cols.map((c, i) => cellInput(c, r[i] ?? '', p ? p[i] : null));
    const tr = h('tr', {}, cells.map(el => h('td', {}, el)));
    const line = { tr, cells };
    if (!fixedRows) {
      tr.append(h('td', {}, h('button', {
        type: 'button', class: 'g-del',
        on: {
          click: () => {
            tr.remove();
            lines.splice(lines.indexOf(line), 1);
          },
        },
      }, '지우기')));
    }
    lines.push(line);
    tbody.append(tr);
    return line;
  };
  rows.forEach((r, k) => addLine(r, ph ? ph[k] : null));
  const head = h('tr', {}, cols.map(c => h('th', {}, c.n)), fixedRows ? null : h('th', {}, ''));
  const buttons = [];
  if (!fixedRows) {
    buttons.push(h('button', {
      type: 'button',
      on: {
        click: () => {
          const line = addLine(cols.map(c => c.def ?? ''), null);
          const first = line.cells.find(el => el.tagName !== 'SPAN');
          if (first) first.focus();
        },
      },
    }, '줄 더하기'));
  }
  buttons.push(h('button', {
    type: 'button', class: 'primary',
    on: { click: () => onSave(lines.map(l => cols.map((c, i) => cellRead(c, l.cells[i])))) },
  }, '저장'));
  return h('div', { class: 'grid-box' },
    h('div', { class: 'grid-wrap' }, h('table', { class: 'grid' }, h('thead', {}, head), tbody)),
    h('div', { class: 'row' }, buttons));
}
