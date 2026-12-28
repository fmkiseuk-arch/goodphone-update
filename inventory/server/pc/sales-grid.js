// [자료] 관리 값 표 고치기 도구(판매 ① 3C Task 8). 칸은 logic.js GRID_COLS 꼴이에요.
// 줄은 모두 글이고, 칸 글은 입력 칸 값(value)으로만 넣어요(나쁜 글도 글자 그대로 보여요).
import { h, rowDirty, once } from './dom.js';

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
 * 표 고치기: { cols, rows, onSave(rows, saved), fixedRows, ph } → 요소. ph는 줄마다 칸의 흐린 글(없으면 null).
 * fixedRows면 [줄 더하기]·[지우기]가 없어요. [저장]은 지금 표의 줄(모두 글)을 onSave에 넘기고, 끝날 때까지 다시 눌러도 무시해요.
 * 저장되면 onSave가 saved()를 불러요: 보낸 줄을 저장된 줄로 보고, 그래도 남은(저장하는 사이 고친) 줄 수를 돌려줘요.
 * 고친 줄은 표시하고(모델 표와 같아요) 표 위에 '저장 안 한 줄 n개'를 적어요. 요소의 unsaved()가 그 수예요(점검 PCADMIN-4).
 */
export function gridEditor({ cols, rows, onSave, fixedRows = false, ph = null }) {
  const tbody = h('tbody', {});
  const note = h('p', { class: 'dirty-note' });
  const lines = [];
  // 저장된 줄 가운데 지우고 아직 저장하지 않은 수.
  let gone = 0;
  const readLine = line => cols.map((c, i) => cellRead(c, line.cells[i]));
  const unsaved = () => tbody.querySelectorAll('tr.dirty').length + gone;
  const sync = () => {
    const n = unsaved();
    note.textContent = n ? `저장 안 한 줄 ${n}개` : '';
  };
  tbody.addEventListener('gp-dirty', sync);
  // stored: 저장된 줄(새로 더한 줄은 거짓). base: 견줄 칸 글(저장된 글 · 새 줄은 처음 글).
  const addLine = (r, p, stored) => {
    const cells = cols.map((c, i) => cellInput(c, r[i] ?? '', p ? p[i] : null));
    const tr = h('tr', {}, cells.map(el => h('td', {}, el)));
    const line = { tr, cells, stored };
    line.base = readLine(line);
    line.sync = rowDirty(tr, cols.flatMap((c, i) => (c.t === 'fixed' ? []
      : [[cells[i], () => cellRead(c, cells[i]).trim() !== line.base[i].trim()]])));
    if (!fixedRows) {
      tr.append(h('td', {}, h('button', {
        type: 'button', class: 'g-del',
        on: {
          click: () => {
            tr.remove();
            lines.splice(lines.indexOf(line), 1);
            if (line.stored) gone += 1;
            sync();
          },
        },
      }, '지우기')));
    }
    lines.push(line);
    tbody.append(tr);
    return line;
  };
  rows.forEach((r, k) => addLine(r, ph ? ph[k] : null, true));
  const head = h('tr', {}, cols.map(c => h('th', {}, c.n)), fixedRows ? null : h('th', {}, ''));
  const buttons = [];
  if (!fixedRows) {
    buttons.push(h('button', {
      type: 'button',
      on: {
        click: () => {
          const line = addLine(cols.map(c => c.def ?? ''), null, false);
          const first = line.cells.find(el => el.tagName !== 'SPAN');
          if (first) first.focus();
        },
      },
    }, '줄 더하기'));
  }
  const save = once(() => {
    const sent = lines.map(line => [line, readLine(line)]);
    return onSave(sent.map(([, r]) => r), () => {
      for (const [line, r] of sent) {
        line.stored = true;
        line.base = r;
        line.sync();
      }
      gone = sent.filter(([line]) => !lines.includes(line)).length;
      sync();
      return unsaved();
    });
  });
  buttons.push(h('button', { type: 'button', class: 'primary', on: { click: () => save() } }, '저장'));
  const box = h('div', { class: 'grid-box' },
    note,
    h('div', { class: 'grid-wrap' }, h('table', { class: 'grid' }, h('thead', {}, head), tbody)),
    h('div', { class: 'row' }, buttons));
  box.unsaved = unsaved;
  return box;
}
