// [상담] 탭(판매 ① 계획 3C). 계산 파일의 form·apply·quote·quoteWired만 보고 그려요(계산·자동 값 규칙을 다시 쓰지
// 않아요). 입력 칸은 처음 한 번 만들고 바뀔 때마다 값만 바꿔 끼워요: 커서가 있는 칸은 건드리지 않아요.
// 자료·사람이 준 글(단말·요금제·카드·부가 이름)은 모두 h(=textContent)로만 넣어요.
import { h, clear } from './dom.js';
import * as calc from './sales-calc.js';
import { sales, load } from './sales-data.js';
import { asofText, salesErrorText, todayKst } from './sales-text.js';
import { FIELDS, PLAIN, GROUPS, NOTES } from './consult-fields.js';

/** 상담 상태: 모듈 안에 둬서 다른 탭에 갔다 와도 이어져요. 새로 고침(F5)하면 새 상담이에요. */
let S = null;
/** S를 맞춘 자료(자료가 바뀌면 다시 맞춰요). */
let SD = null;

const LIST_MAX = 150;
const TEXT_KINDS = new Set(['text', 'money', 'search', 'date', 'readonly']);

/** 칸 아래 목록(단말 검색·부가3). 하나만 열려요. */
let openList = null;
function closeList() {
  if (openList) {
    openList.hidden = true;
    clear(openList);
    openList = null;
  }
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeList();
});
document.addEventListener('mousedown', e => {
  if (openList && !openList.parentElement.contains(e.target)) closeList();
});

/** 자료가 없을 때: 까닭 글과 [다시 확인]. */
function noData(root, ctx) {
  const again = h('button', {
    type: 'button',
    on: {
      click: async () => {
        await load({ force: true });
        ctx.go('consult');
      },
    },
  }, '다시 확인');
  root.append(h('div', { class: 'cs-nodata' },
    h('p', { class: 'error' }, salesErrorText(sales.lastError, false, null)), again));
}

export async function renderConsult(root, ctx) {
  await load();
  const D = sales.D;
  if (!D) {
    noData(root, ctx);
    return;
  }
  if (!S || SD !== D) {
    S = calc.settle(D, S || calc.newState());
    SD = D;
  }
  build(root, ctx, D).draw();
}

/** 화면 한 벌: 머리(자료 기준) · 입력 칸 · 결과. */
function build(root, ctx, D) {
  const els = {};
  const wraps = {};
  const notes = {};
  const sigs = {};
  let lastF = null;
  let fieldsets = [];
  let devqApplied = null;

  // ---------- 머리: 자료 기준 · 다시 확인 ----------
  const asof = asofText(D);
  const head = h('div', { class: 'cs-head' },
    h('span', { class: 'cs-asof' }, asof.line),
    h('button', {
      type: 'button',
      class: 'ghost',
      on: {
        click: async () => {
          await load({ force: true });
          ctx.go('consult');
        },
      },
    }, '다시 확인'),
    asof.notes.map(n => h('p', { class: 'cs-asof-note' }, n)),
    sales.lastError ? h('p', { class: 'error' }, salesErrorText(sales.lastError, true, D)) : null);

  // ---------- 칸 하나 ----------
  function change(id, value) {
    if (PLAIN.includes(id)) {
      S[id] = id === 'inetXFee' || id === 'tvXFee' ? calc.unum(value) : value;
    } else {
      const r = calc.apply(D, S, id, value);
      S = r.S;
      if (id === 'pre') setNote('preNote', r.say);
      else if (id === 'devq' || r.say) setNote('devNote', r.say);
    }
    draw();
  }

  function setNote(nid, text) {
    const n = notes[nid];
    if (!n) return;
    n.textContent = text || '';
    n.hidden = !text;
  }

  function listUnder(input, box, items, onPick) {
    clear(box);
    if (!items.length) {
      closeList();
      return;
    }
    let g = null;
    for (const it of items.slice(0, LIST_MAX)) {
      if (it.g !== undefined && it.g !== g) {
        g = it.g;
        box.append(h('div', { class: 'cs-list-g' }, g));
      }
      box.append(h('button', {
        type: 'button',
        class: 'cs-list-item',
        on: {
          mousedown: e => e.preventDefault(),
          click: () => {
            input.value = it.v;
            closeList();
            onPick(it.v);
          },
        },
      }, h('span', { class: 't' }, it.t), it.s ? h('span', { class: 's' }, it.s) : null));
    }
    if (openList && openList !== box) closeList();
    box.hidden = false;
    openList = box;
  }

  function control(f) {
    const id = f.id;
    let el;
    if (f.kind === 'select') {
      el = h('select', { id, name: id });
    } else if (f.kind === 'check') {
      el = h('input', { id, name: id, type: 'checkbox' });
    } else if (f.kind === 'toggle') {
      el = h('button', { id, type: 'button', class: 'toggle', 'aria-pressed': 'false' }, f.label);
    } else if (f.kind === 'date') {
      el = h('input', { id, name: id, type: 'date' });
    } else {
      el = h('input', {
        id,
        name: id,
        type: 'text',
        autocomplete: 'off',
        inputmode: f.kind === 'money' ? 'numeric' : null,
        placeholder: f.ph || null,
        maxlength: f.max || null,
      });
      if (f.kind === 'readonly') {
        el.readOnly = true;
        el.tabIndex = -1;
      }
    }
    els[id] = el;
    if (f.kind === 'readonly') return el;
    if (f.kind === 'toggle') {
      el.addEventListener('click', () => change(id, true));
    } else if (f.kind === 'check') {
      el.addEventListener('change', () => change(id, el.checked));
    } else if (f.kind === 'search') {
      const box = h('div', { class: 'cs-list', role: 'listbox' });
      box.hidden = true;
      // 고르면 그 글을 기억해 두고, 칸을 떠날 때 같은 글로 한 번 더 고르지 않아요.
      const pick = v => {
        devqApplied = v;
        change(id, v);
      };
      el.addEventListener('input', () => listUnder(el, box, calc.findDevices(D, S, el.value), pick));
      el.addEventListener('change', () => {
        if (el.value !== devqApplied) pick(el.value);
      });
      return h('div', { class: 'cs-search' }, el, box);
    } else if (id === 'a3') {
      const box = h('div', { class: 'cs-list', role: 'listbox' });
      box.hidden = true;
      const a3Items = () => {
        const q = el.value.trim().toLowerCase();
        const L = (lastF && lastF.opts && lastF.opts.a3) || [];
        return L.filter(([v, t]) => !q || String(v).toLowerCase().includes(q) || String(t).toLowerCase().includes(q))
          .map(([v, t]) => ({ v, t: v, s: String(t).slice(String(v).length + 3) }));
      };
      el.addEventListener('input', () => {
        change(id, el.value);
        listUnder(el, box, a3Items(), v => change(id, v));
      });
      return h('div', { class: 'cs-search' }, el, box);
    } else {
      el.addEventListener(f.ev, () => change(id, el.value));
    }
    if (f.kind === 'money' || f.kind === 'text') {
      // 다 친 뒤에는 계산 파일이 정한 글(예: 50,000)로 다시 보여요.
      el.addEventListener('blur', () => {
        if (lastF) syncValue(f, lastF);
      });
    }
    return el;
  }

  function field(f) {
    const ctl = control(f);
    const parts = [];
    if (f.kind === 'check') {
      parts.push(h('label', { class: 'chk', for: f.id }, ctl, ' ', f.label));
    } else if (f.kind === 'toggle') {
      parts.push(h('span', { class: 'lb' }, ''), ctl);
    } else {
      parts.push(h('label', { for: f.id }, f.label), ctl);
    }
    const nid = NOTES[f.id];
    if (nid) {
      const n = h('div', { class: nid === 'preNote' ? 'note err' : 'note', id: nid });
      n.hidden = true;
      notes[nid] = n;
      parts.push(n);
    }
    const w = h('div', { class: 'cs-f', 'data-f': f.id }, parts);
    wraps[f.id] = w;
    return w;
  }

  // ---------- 부가서비스 변경 줄(F.chAdd) ----------
  const chAddBox = h('div', { class: 'cs-chadd' });
  const chAddNote = h('div', { class: 'note', id: 'chAddNote' });
  chAddNote.hidden = true;
  notes.chAddNote = chAddNote;
  let chAddSig = null;
  function syncChAdd(rows) {
    const sig = JSON.stringify((rows || []).map(r => [r[0], r[1], r[2], r[3]]));
    if (sig !== chAddSig) {
      chAddSig = sig;
      clear(chAddBox);
      if (!rows || !rows.length) {
        chAddBox.append(h('span', { class: 'sub' }, '고른 부가서비스·보험이 없어요.'));
      }
      for (const r of rows || []) {
        const key = r[0];
        const box = h('input', { type: 'checkbox', 'data-ch': key });
        const date = h('input', { type: 'date', 'data-chd': key, 'aria-label': `${r[1]} 해지일` });
        box.addEventListener('change', () => change('chOff', [key, box.checked]));
        date.addEventListener('change', () => change('chOffD', [key, date.value]));
        chAddBox.append(h('div', { class: 'cs-chrow' },
          h('label', { class: 'chk' }, box, ' 해지'),
          h('span', { class: 't' }, h('strong', null, r[1]), ' ', String(r[2]), ' ',
            h('span', { class: 'sub' }, `월 ${calc.won(r[3])}원`)),
          date));
      }
    }
    for (const r of rows || []) {
      const box = chAddBox.querySelector(`[data-ch="${CSS.escape(r[0])}"]`);
      const date = chAddBox.querySelector(`[data-chd="${CSS.escape(r[0])}"]`);
      if (box) box.checked = !!r[4];
      if (date) {
        date.disabled = !r[4];
        if (date !== document.activeElement) date.value = r[5] || '';
      }
    }
  }

  // ---------- 칸 맞추기 ----------
  function syncValue(f, F) {
    const el = els[f.id];
    const v = F.value[f.id];
    if (f.kind === 'check') {
      el.checked = !!v;
    } else if (f.kind === 'toggle') {
      const on = v !== undefined ? !!v : !!F.extOn;
      el.setAttribute('aria-pressed', on ? 'true' : 'false');
      el.classList.toggle('on', on);
    } else if (TEXT_KINDS.has(f.kind)) {
      if (el !== document.activeElement) el.value = v === undefined || v === null ? '' : String(v);
    } else {
      el.value = v === undefined || v === null ? '' : String(v);
    }
  }

  function syncFields(F) {
    for (const f of FIELDS) {
      const el = els[f.id];
      wraps[f.id].hidden = F.show[f.id] === false;
      const off = !!F.off[f.id];
      if (f.kind === 'readonly') el.readOnly = true;
      else if (f.kind === 'text' || f.kind === 'money' || f.kind === 'search') el.readOnly = off;
      else el.disabled = off;
      if (f.kind === 'select') {
        const list = (F.opts && F.opts[f.id]) || f.opts || [];
        const sig = JSON.stringify(list);
        if (sigs[f.id] !== sig) {
          sigs[f.id] = sig;
          clear(el);
          for (const [v, t] of list) el.append(h('option', { value: v }, t));
        }
      }
      syncValue(f, F);
    }
    for (const nid of ['supNote', 'insNote', 'combNote', 'csCombNote', 'chPlanNote', 'chPlanNote2', 'chAddNote', 'chWNote']) {
      setNote(nid, F.note[nid]);
    }
    syncChAdd(F.chAdd);
  }

  // ---------- 결과(Task 4에서 채워요) ----------
  const result = h('div', { class: 'cs-result', id: 'csResult' });
  function drawResult(QW) {
    clear(result);
    if (!QW) {
      result.append(h('p', { class: 'empty' },
        S.mode === 'w' ? '인터넷이나 TV를 고르면 금액이 보여요' : '단말과 요금제를 고르면 금액이 보여요'));
      return;
    }
    result.append(h('p', { class: 'cs-total' }, `월 ${calc.won(QW.cur.total)}원`));
  }

  /** 묶음 안 칸이 모두 숨었으면 묶음도 숨겨요('부가서비스 변경'은 모드로). */
  function syncSets() {
    for (const fs of fieldsets) {
      const kids = [...fs.querySelectorAll('.cs-f')];
      if (fs.dataset.m) fs.hidden = !fs.dataset.m.includes(S.mode);
      else fs.hidden = kids.length > 0 && kids.every(k => k.hidden);
    }
  }

  /** 바뀐 뒤 한 번: 금액 → 칸 상태 → 칸 맞추기 → 결과. */
  function draw() {
    const QW = S.mode === 'w' ? calc.quoteWired(D, S) : calc.quote(D, S);
    const F = calc.form(D, S, QW, todayKst(Date.now()));
    lastF = F;
    syncFields(F);
    if (els.devq !== document.activeElement) devqApplied = els.devq.value;
    syncSets();
    drawResult(QW);
  }

  // ---------- 짜기 ----------
  const form = h('form', { class: 'cs-form', autocomplete: 'off' });
  form.addEventListener('submit', e => e.preventDefault());
  for (const g of GROUPS) {
    const fs = h('fieldset', { class: 'cs-fs' }, h('legend', null, g));
    if (g === '부가서비스 변경') {
      fs.append(chAddBox, chAddNote);
      fs.dataset.m = 'ms';
    }
    for (const f of FIELDS.filter(x => x.group === g)) fs.append(field(f));
    form.append(fs);
  }
  fieldsets = [...form.querySelectorAll('fieldset')];

  root.append(head, h('div', { class: 'consult' }, form, result));
  return { draw };
}
