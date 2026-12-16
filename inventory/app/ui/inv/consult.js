// [상담] 화면(판매 ① 계획 3D). PC [상담] 탭(3C)과 같은 바이트의 계산 파일·글 도우미·입력 칸 표만 보고 폰 모양으로
// 한 줄로 쌓아 그려요(계산·자동 값 규칙을 다시 쓰지 않아요). 입력 칸은 처음 한 번 만들고 바뀔 때마다 값만 바꿔 끼워요:
// 손가락이 있는 칸은 건드리지 않아요. 자료·사람이 준 글(단말·요금제·카드·부가 이름)은 모두 h(…)의 글 마디로만 넣어요.
import { call } from './api.js';
import { $, h, fill, show } from './dom.js';
import * as calc from './sales-calc.js';
import { asofText, needCheck, salesErrorText, todayKst } from './sales-text.js';
import { FIELDS, PLAIN, GROUPS, NOTES } from './consult-fields.js';

/** 앱이 켜져 있는 동안 이어지는 상태(다른 화면에 갔다 와도). 앱을 다시 켜면 새 상담이에요. */
let D = null;
let S = null;
/** 화면이 가진 자료 판·관리 값 판(Rust는 다를 때만 큰 값을 줘요). */
let id = null;
let rev = null;
let snap = null;
let values = null;
let checkedAt = 0;
let lastError = null;
/** 지금 그려 둔 화면 한 벌(D가 바뀌면 다시 만들어요). */
let ui = null;
let syncing = null;

/** 접어 두는 묶음(정한 것). 나머지는 펼쳐요. */
const FOLDED = new Set(['요금제 변경 시', '부가서비스 변경', '유선 변경 시']);
const LIST_MAX = 150;
const TEXT_KINDS = new Set(['text', 'money', 'search', 'date', 'readonly']);

/** 칸 아래 목록(단말 검색·부가3). 하나만 열려요. */
let openList = null;
function closeList() {
  if (openList) {
    openList.hidden = true;
    openList.replaceChildren();
    openList = null;
  }
}
document.addEventListener('pointerdown', (e) => {
  if (openList && !openList.parentElement.contains(e.target)) closeList();
});

/**
 * 자료·관리 값 확인(Rust `inv_sales_sync`). 새 `snap`·`values`가 오면 기억한 것과 합쳐 `prepare`하고 같은 상담으로
 * 다시 맞춰요(`settle`). 실패해도 가진 자료로 계속 계산해요.
 */
function sync() {
  if (syncing) return syncing;
  syncing = (async () => {
    let r;
    try {
      r = await call('inv_sales_sync', { haveId: id, haveRev: rev });
    } catch (e) {
      r = { error: e };
    }
    r = r || {};
    checkedAt = Date.now();
    lastError = r.error || null;
    let fresh = false;
    if (r.snap) {
      snap = r.snap;
      id = r.id;
      fresh = true;
    }
    if (r.values) {
      values = r.values;
      rev = r.rev;
      fresh = true;
    }
    const old = D;
    const before = S ? { ...S } : null;
    if (fresh && snap) {
      D = calc.prepare(snap, values);
      S = calc.settle(D, S || calc.newState());
    }
    return { changed: fresh && !!snap, old, before };
  })().finally(() => {
    syncing = null;
  });
  return syncing;
}

/** 화면을 지금 자료로: 자료가 없으면 까닭 글만, 자료가 바뀌었으면 새로 만들고, 아니면 알림 줄만 고쳐요. */
function render() {
  const root = $('consult-root');
  if (!D) {
    ui = null;
    fill(root, h('div', { class: 'cs-nodata' },
      h('p', { class: 'error' }, salesErrorText(lastError, false, null)),
      h('button', {
        type: 'button',
        onclick: async () => {
          await sync();
          render();
        },
      }, '다시 확인')));
    return;
  }
  if (!ui || ui.D !== D) {
    fill(root);
    ui = build(root, D);
  }
  ui.notice();
  ui.draw();
}

/** [상담]을 열어요. 앞 확인에서 60초가 지났으면 먼저 확인해요. */
export async function openConsult() {
  show('inv-consult');
  if (!D || needCheck(checkedAt, Date.now())) await sync();
  render();
}

export function initConsult(app) {
  $('btn-consult').addEventListener('click', () => app.consult());
}

/** 화면 한 벌: 기준 줄·알림 → 입력 묶음 → (결과는 Task 6). */
function build(root, D) {
  const els = {};
  const wraps = {};
  const notes = {};
  const sigs = {};
  const groups = [];
  let lastF = null;
  let devqApplied = null;

  // ---------- 기준 줄 · [다시 확인] · 알림 ----------
  const asof = asofText(D);
  const checkMsg = h('span', { class: 'small muted', id: 'cs-check', role: 'status' });
  const errLine = h('p', { class: 'error cs-err', role: 'status' });
  errLine.hidden = true;
  const head = h('div', { class: 'cs-head' },
    h('div', { class: 'cs-asof-row' },
      h('span', { class: 'cs-asof' }, asof.line),
      h('button', {
        type: 'button',
        class: 'cs-again',
        onclick: async () => {
          checkMsg.textContent = '';
          const r = await sync();
          render();
          if (r.changed || !checkMsg.isConnected) return;
          checkMsg.textContent = lastError ? salesErrorText(lastError, true, D) : '자료가 그대로예요';
        },
      }, '다시 확인')),
    checkMsg,
    asof.notes.map((n) => h('p', { class: 'cs-asof-note small' }, n)),
    errLine);

  function notice() {
    const t = lastError ? salesErrorText(lastError, true, D) : '';
    errLine.textContent = t;
    errLine.hidden = !t;
  }

  // ---------- 칸 하나 ----------
  function change(fid, value) {
    if (PLAIN.includes(fid)) {
      S[fid] = fid === 'inetXFee' || fid === 'tvXFee' ? calc.unum(value) : value;
    } else {
      const r = calc.apply(D, S, fid, value);
      S = r.S;
      if (fid === 'pre') setNote('preNote', r.say);
      else if (fid === 'devq' || r.say) setNote('devNote', r.say);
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
    box.replaceChildren();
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
        onmousedown: (e) => e.preventDefault(),
        onclick: () => {
          input.value = it.v;
          closeList();
          onPick(it.v);
        },
      }, h('span', { class: 't' }, it.t), it.s ? h('span', { class: 's' }, it.s) : null));
    }
    if (openList && openList !== box) closeList();
    box.hidden = false;
    openList = box;
  }

  function control(f) {
    const fid = f.id;
    let el;
    if (f.kind === 'select') {
      el = h('select', { id: fid, name: fid });
    } else if (f.kind === 'check') {
      el = h('input', { id: fid, name: fid, type: 'checkbox' });
    } else if (f.kind === 'toggle') {
      el = h('button', { id: fid, type: 'button', class: 'toggle', 'aria-pressed': 'false' }, f.label);
    } else if (f.kind === 'date') {
      el = h('input', { id: fid, name: fid, type: 'date' });
    } else {
      el = h('input', {
        id: fid,
        name: fid,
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
    els[fid] = el;
    if (f.kind === 'readonly') return el;
    if (f.kind === 'toggle') {
      el.addEventListener('click', () => change(fid, true));
    } else if (f.kind === 'check') {
      el.addEventListener('change', () => change(fid, el.checked));
    } else if (f.kind === 'search') {
      const box = h('div', { class: 'cs-list', role: 'listbox' });
      box.hidden = true;
      // 고르면 그 글을 기억해 두고, 칸을 떠날 때 같은 글로 한 번 더 고르지 않아요.
      const pick = (v) => {
        devqApplied = v;
        change(fid, v);
      };
      el.addEventListener('input', () => listUnder(el, box, calc.findDevices(D, S, el.value), pick));
      el.addEventListener('change', () => {
        if (el.value !== devqApplied) pick(el.value);
      });
      return h('div', { class: 'cs-search' }, el, box);
    } else if (fid === 'a3') {
      const box = h('div', { class: 'cs-list', role: 'listbox' });
      box.hidden = true;
      const a3Items = () => {
        const q = el.value.trim().toLowerCase();
        const L = (lastF && lastF.opts && lastF.opts.a3) || [];
        return L.filter(([v, t]) => !q || String(v).toLowerCase().includes(q) || String(t).toLowerCase().includes(q))
          .map(([v, t]) => ({ v, t: v, s: String(t).slice(String(v).length + 3) }));
      };
      el.addEventListener('input', () => {
        change(fid, el.value);
        listUnder(el, box, a3Items(), (v) => change(fid, v));
      });
      return h('div', { class: 'cs-search' }, el, box);
    } else {
      el.addEventListener(f.ev, () => change(fid, el.value));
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
      parts.push(ctl);
    } else {
      parts.push(h('label', { for: f.id }, f.label), ctl);
    }
    const nid = NOTES[f.id];
    if (nid) {
      const n = h('div', { class: nid === 'preNote' ? 'note error' : 'note', id: nid });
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
  let chEls = new Map();
  function syncChAdd(rows) {
    const list = rows || [];
    const sig = JSON.stringify(list.map((r) => [r[0], r[1], r[2], r[3]]));
    if (sig !== chAddSig) {
      chAddSig = sig;
      chAddBox.replaceChildren();
      chEls = new Map();
      if (!list.length) chAddBox.append(h('p', { class: 'small muted' }, '고른 부가서비스·보험이 없어요.'));
      for (const r of list) {
        const key = r[0];
        const box = h('input', { type: 'checkbox' });
        const date = h('input', { type: 'date', 'aria-label': `${r[1]} 해지일` });
        box.addEventListener('change', () => change('chOff', [key, box.checked]));
        date.addEventListener('change', () => change('chOffD', [key, date.value]));
        chEls.set(key, { box, date });
        chAddBox.append(h('div', { class: 'cs-chrow' },
          h('label', { class: 'chk' }, box, ' 해지'),
          h('span', { class: 't' }, h('strong', null, r[1]), ' ', String(r[2]), ' ',
            h('span', { class: 'small muted' }, `월 ${calc.won(r[3])}원`)),
          date));
      }
    }
    for (const r of list) {
      const e = chEls.get(r[0]);
      if (!e) continue;
      e.box.checked = !!r[4];
      e.date.disabled = !r[4];
      if (e.date !== document.activeElement) e.date.value = r[5] || '';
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
          el.replaceChildren();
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

  /** 묶음 안 칸이 모두 숨었으면 묶음도 숨겨요('부가서비스 변경'은 모바일·세컨만). */
  function syncGroups() {
    for (const g of groups) {
      if (g.dataset.m) {
        g.hidden = !g.dataset.m.includes(S.mode);
        continue;
      }
      const kids = [...g.querySelectorAll('.cs-f')];
      g.hidden = kids.length > 0 && kids.every((k) => k.hidden);
    }
  }

  /** 바뀐 뒤 한 번(약속 5-2의 차례): 금액 → 칸 상태 → 칸 맞추기. */
  function draw() {
    const today = todayKst(Date.now());
    const QW = S.mode === 'w' ? calc.quoteWired(D, S) : calc.quote(D, S);
    const F = calc.form(D, S, QW, today);
    lastF = F;
    syncFields(F);
    if (els.devq !== document.activeElement) devqApplied = els.devq.value;
    syncGroups();
  }

  // ---------- 짜기 ----------
  const form = h('form', { class: 'cs-form', autocomplete: 'off' });
  form.addEventListener('submit', (e) => e.preventDefault());
  for (const g of GROUPS) {
    const kids = [];
    if (g === '부가서비스 변경') kids.push(chAddBox, chAddNote);
    for (const f of FIELDS.filter((x) => x.group === g)) kids.push(field(f));
    const box = FOLDED.has(g)
      ? h('details', { class: 'cs-g', 'data-g': g }, h('summary', null, g), h('div', { class: 'cs-gbody' }, kids))
      : h('section', { class: 'cs-g', 'data-g': g }, h('h2', null, g), h('div', { class: 'cs-gbody' }, kids));
    if (g === '부가서비스 변경') box.dataset.m = 'ms';
    groups.push(box);
    form.append(box);
  }

  root.append(head, form);
  return { D, draw, notice };
}
