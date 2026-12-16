// [상담] 화면(판매 ① 계획 3D). PC [상담] 탭(3C)과 같은 바이트의 계산 파일·글 도우미·입력 칸 표만 보고 폰 모양으로
// 한 줄로 쌓아 그려요(계산·자동 값 규칙을 다시 쓰지 않아요). 입력 칸은 처음 한 번 만들고 바뀔 때마다 값만 바꿔 끼워요:
// 손가락이 있는 칸은 건드리지 않아요. 자료·사람이 준 글(단말·요금제·카드·부가 이름)은 모두 h(…)의 글 마디로만 넣어요.
import { call, scanner } from './api.js';
import { $, h, fill, show } from './dom.js';
import * as calc from './sales-calc.js';
import { asofText, needCheck, salesErrorText, todayKst, wonText, cmpVerdict, csCell, estimateClip } from './sales-text.js';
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
    $('consult-band').hidden = true;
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

/** 화면 한 벌(정한 배치): 기준 줄·알림 → 입력 묶음 → 견적 칸 → 월 납부 표 → 3사 비교 → 단추 줄, 맨 아래 월 합계 띠. */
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


  // ---------- 결과: 견적 칸 · 월 납부 표 · 3사 비교 · 기준 글 (PC [상담] 3C 그대로, 폰에서는 한 줄로) ----------
  const result = h('div', { class: 'cs-result', id: 'csResult' });
  const btnBox = h('div', { class: 'cs-btns' });
  const band = $('consult-band');
  let lastQW = null;
  const MINUS = '−';
  const neg = (n) => (n ? MINUS + wonText(n) : '0');
  /** 내역 줄 한 쌍(이름 · 금액). */
  const brk = (k, v, cls) => [h('span', { class: cls || null }, k), h('span', { class: cls ? `n ${cls}` : 'n' }, v)];

  /** 모바일·세컨 견적 칸(사본 render0). */
  function quoteBox(Q) {
    const { A, B, sel, n, H, bw, dev, pl } = Q;
    const cur = Q.cur;
    const gs = S.dc === '공시';
    const opt = (title, tot, P, win, pick) => h('div', { class: win ? 'win' : null },
      h('span', { class: 'k' }, title, pick ? h('span', { class: 'pick' }, '고름') : null),
      h('strong', null, `${wonText(tot)}원`),
      h('span', { class: 'd' }, `할부원금 ${wonText(P)}`));
    const r = Q.card;
    const rows = [
      ...brk('출고가', wonText(dev.price)),
      ...brk(`공시지원금 (${Q.typ}${calc.supOk(S) ? ' · 고침' : ''})`, gs ? neg(sel.s) : '0 (선약)'),
      ...brk('추가지원금', neg(cur.ext)),
      ...(sel.card ? brk(`카드가 (${r ? r[1] : '제휴카드'})`, MINUS + wonText(sel.card)) : []),
      ...brk(n ? '선납 현금' : '현금가', wonText(sel.cash)),
      ...brk('할부원금', wonText(sel.P)),
      ...brk(`월 할부금${n ? ` (${n}개월)` : ''}`, wonText(sel.m)),
      ...brk(`요금제${sel.disc ? ` (선약 ${MINUS}${wonText(sel.disc)})` : ''}`, wonText(sel.f)),
    ];
    ['a1', 'a2', 'a3'].forEach((k, i) => {
      if (S[k]) rows.push(...brk(`부가${i + 1} · ${S[k]}`, wonText(cur[`${k}Fee`])));
    });
    if (S.ins) rows.push(...brk(`보험 · ${S.ins}`, wonText(Q.inf)));
    rows.push(h('span', null, h('strong', null, '월 납부 합계')), h('span', { class: 'n' }, h('strong', null, wonText(cur.total))));
    if (Q.cardDisc) rows.push(...brk('카드 할인 (실적 채우면)', MINUS + wonText(Q.cardDisc), 'sub'));
    if (Q.cardM) rows.push(...brk('카드사 할부 월 약 (24개월)', wonText(Q.cardM), 'sub'));
    return h('section', { class: 'cs-quote' },
      h('div', { class: 'dev' }, dev.name),
      h('div', { class: 'sub' },
        `${calc.MODE_NAME[S.mode]} · ${Q.carName} · ${Q.typ} · ${pl[1]} (${wonText(pl[2])}원) · ${cur.code}`),
      h('div', { class: 'cs-opt' },
        opt('공시지원금 · 월', Q.tA, A.P, bw === '공시', gs),
        opt('선택약정 25% · 월', Q.tB, B.P, bw === '선약', !gs)),
      h('div', { class: 'cs-verdict' },
        bw === '비슷'
          ? `${H}개월 총액이 거의 같아요`
          : `${H}개월 기준 ${bw === '공시' ? '공시지원금' : '선택약정'}이 ${wonText(Q.diff)}원 유리`),
      h('div', { class: 'brk' }, rows));
  }

  /** 유선 견적 칸(사본 renderWired). */
  function wiredBox(W) {
    const cur = W.cur;
    const re = S.wtyp === '재약정';
    const wx = String(S.wx || '').trim();
    const rows = [];
    for (const x of W.items) rows.push(...brk(`${x.nm} · ${x.name}`, wonText(x.fee)));
    if (wx) rows.push(...brk('추가판매', wx));
    rows.push(...brk('결합할인', neg(W.disc)));
    if (W.bunM) rows.push(...brk('인터넷+TV 번들 할인', MINUS + wonText(W.bunM)));
    rows.push(h('span', null, h('strong', null, '월 요금 합계')), h('span', { class: 'n' }, h('strong', null, wonText(cur.total))));
    if (cur.cardName) rows.push(...brk(`카드 할인 · ${cur.cardName} (실적 채우면)`, MINUS + wonText(cur.cardDisc), 'sub'));
    return h('section', { class: 'cs-quote' },
      h('div', { class: 'dev' }, `${S.wcar === 'SKB' ? 'SK T' : cur.car} 유선 · ${S.wtyp}`),
      h('div', { class: 'sub' },
        `${cur.benefit ? `결합: ${cur.benefit}` : '결합 안 함'} · 원스톱 ${S.onestop === 'ON' ? '적용' : '미적용'}${wx ? ` · 추가판매 ${wx}` : ''}`),
      h('div', { class: 'cs-opt' },
        h('div', { class: 'win' },
          h('span', { class: 'k' }, '월 요금'),
          h('strong', null, `${wonText(cur.total)}원`),
          h('span', { class: 'd' }, `상품 ${wonText(W.sum)} ${MINUS} 결합 ${wonText(W.disc)}${W.bunM ? ` ${MINUS} 번들 ${wonText(W.bunM)}` : ''}`)),
        h('div', null,
          h('span', { class: 'k' }, '설치비'),
          h('strong', null, `${wonText(W.inst)}원`),
          h('span', { class: 'd' }, re
            ? '재약정 — 설치비 없음'
            : W.instDc ? `표준 ${wonText(W.inst0)} ${MINUS} 인터넷+TV 할인 ${wonText(W.instDc)} (주중)` : '표준 설치비'))),
      h('div', { class: 'brk' }, rows));
  }

  /** 3사 비교(모바일만, 사본 tables): 통신사마다 카드 한 장. 누르면 그 통신사로 바뀌어요. */
  function compareBox(Q) {
    const rows = calc.compare3(D, S, Q);
    if (!rows.length) return null;
    const name = (c) => (calc.CARS.find((x) => x[0] === c) || [c, c])[1];
    const cards = rows.map((row) => {
      if (row.none) {
        return h('div', { class: 'cs-cmpcard none', 'data-c': row.car },
          h('span', { class: 't' }, name(row.car)), h('span', { class: 'sub' }, '이 기종이 없어요'));
      }
      return h('button', {
        type: 'button',
        class: row.own ? 'cs-cmpcard on' : 'cs-cmpcard',
        'data-c': row.car,
        'aria-pressed': row.own ? 'true' : 'false',
        onclick: () => {
          S = calc.plan3(D, S, row);
          draw();
        },
      },
      h('span', { class: 't' }, `${name(row.car)} · `, row.planName),
      h('span', { class: 'm' },
        h('span', { class: row.w === '공시' ? 'w' : null }, `공시 월 ${wonText(row.mA)}원`), ' · ',
        h('span', { class: row.w === '선약' ? 'w' : null }, `선약 월 ${wonText(row.mB)}원`)),
      h('span', { class: 'sub' }, `출고가 ${wonText(row.price)} · 공시 ${wonText(row.sup)} · `, cmpVerdict(row)));
    });
    return h('section', { class: 'cs-cmp' },
      h('h3', null, '통신사 3곳 비교 ', h('span', { class: 'sub' }, `${Q.dev.fam} ${Q.dev.cap}`)),
      cards,
      h('p', { class: 'sub' },
        '월납은 단말 할부금 + 요금이에요(부가·보험 빼고). 추가지원금·현금가는 위와 같게 넣었고, 제휴카드는 지금 통신사 줄에만 들어가요. ' +
        '다른 통신사는 월 요금이 가장 가까운 기본 요금제(혜택이 안 붙은 것 먼저)로 맞췄어요. 기변이면 다른 통신사는 번호이동으로 계산했어요. ' +
        '카드를 누르면 그 통신사로 바뀌어요.'));
  }

  /** 머리 칸 '26.01.15 요금제 변경' → 날짜 + 작은 글. */
  function headCell(t) {
    const m = /^(\d{2}\.\d{2}\.\d{2}|날짜 없음) (.+)$/.exec(String(t));
    return m ? h('th', { class: 'n' }, m[1], h('small', null, m[2])) : h('th', { class: 'n' }, String(t));
  }

  /** 월 납부 표(변경 계획, 사본 csRender + csTot). 가로로 밀어 봐요. */
  function planBox(C, wired) {
    const multi = C.head.length > 2;
    const title = wired ? '월 요금 · 개통 시 → 변경 후' : multi ? '월 납부 · 날짜별' : '월 납부 · 개통 시 → 변경 후';
    const body = h('tbody');
    for (const [t, vals, names] of C.rows) {
      const tt = t === '월 합계';
      body.append(h('tr', { class: tt ? 'tt' : null },
        h('th', { class: 'l' }, t),
        vals.map((v, i) => {
          const nm = names && names[i] != null ? names[i] : null;
          const chg = i > 0 && (v !== vals[i - 1] || nm != null);
          return h('td', { class: chg ? 'n chg' : 'n' },
            tt ? wonText(Math.max(0, v)) : csCell(v),
            nm != null ? h('span', { class: 'nm' }, csCell(nm)) : null);
        })));
    }
    const [t1, t2] = C.tot;
    const d = t1 - t2;
    const parts = [h('h3', null, title)];
    if (C.warn && C.warn.length) parts.push(h('div', { class: 'cs-warn', role: 'note' }, C.warn.map((w) => h('div', null, w))));
    parts.push(
      h('div', { class: 'scroll' }, h('table', { class: 'cs-plan' },
        h('thead', null, h('tr', null, h('th', { class: 'l' }, '항목'), C.head.map(headCell))),
        body)),
      h('div', { class: 'cs-tot' },
        h('div', null,
          h('span', { class: 'l' }, '월 합계'),
          h('span', { class: 'v' }, `${wonText(t1)} → `, h('strong', null, wonText(t2)), '원')),
        h('span', { class: d > 0 ? 'dl dn' : d < 0 ? 'dl up' : 'dl' },
          d > 0 ? `월 ${wonText(d)}원 줄어요` : d < 0 ? `월 ${wonText(-d)}원 늘어요` : '변동 없음')));
    if (C.dates && C.dates.length) {
      parts.push(h('div', { class: 'cs-date' }, C.dates.map(([k, ts]) => h('div', null,
        k ? [h('strong', null, k), '부터 '] : null,
        h('span', null, ts.join(' · '))))));
    }
    const ch = (k) => (S[k] == null ? '-' : String(S[k]));
    const untouched = wired
      ? !C.dates.length && ['chInet', 'chTv', 'chTv2', 'chComb'].every((k) => ch(k) === '-') && !S.chWx
      : !S.chPlan && !(S.chOff && S.chOff.length);
    if (untouched) {
      parts.push(h('p', { class: 'sub cs-hint' }, wired
        ? '[유선 변경 시]에서 고르면 변경 후 금액이 바뀌어요.'
        : '[요금제 변경 시]·[부가서비스 변경]에서 고르면 변경 후 금액이 바뀌어요.'));
    }
    return h('section', { class: 'cs-planbox' }, parts);
  }

  /** 단추 줄: [견적 문구 복사] [새 상담] [이어서 세컨 상담] [이어서 유선 상담]. 복사는 카톡 보내기와 같은 길이에요. */
  function drawButtons(QW) {
    const status = h('span', { class: 'sub', id: 'csCopied', role: 'status' });
    const btn = (label, cls, fn) => h('button', { type: 'button', class: cls || null, onclick: fn }, label);
    const list = [];
    if (QW) {
      list.push(btn('견적 문구 복사', 'primary', async () => {
        status.textContent = '';
        const text = estimateClip(calc.estimateText(D, S, lastQW));
        try {
          await scanner('share', { text, paths: [], title: '견적 문구 보내기', copy: true });
          status.textContent = '복사했어요';
        } catch (e) {
          status.textContent = (e && e.message) || '복사하지 못했어요';
        }
      }));
    }
    list.push(btn('새 상담', null, () => {
      S = calc.apply(D, S, 'csClr').S;
      setNote('devNote', '');
      setNote('preNote', '');
      draw();
    }));
    if (S.mode === 'm' && QW) {
      for (const [next, label] of [['s', '이어서 세컨 상담'], ['w', '이어서 유선 상담']]) {
        list.push(btn(label, null, () => {
          S = calc.nextSale(D, S, lastQW, next);
          setNote('devNote', '');
          setNote('preNote', '');
          draw();
          window.scrollTo(0, 0);
        }));
      }
    }
    btnBox.replaceChildren(...list, status);
  }

  function drawResult(QW, C) {
    result.replaceChildren();
    const wired = S.mode === 'w';
    if (!QW) {
      const dev = !wired && lastF && lastF.value.devq;
      result.append(h('p', { class: 'sub cs-empty' }, wired
        ? '인터넷·TV·추가판매 중 하나는 골라 주세요.'
        : dev ? '요금제를 골라 주세요.' : '단말을 검색해서 골라 주세요.'));
    } else {
      result.append(wired ? wiredBox(QW) : quoteBox(QW));
      if (C) result.append(planBox(C, wired));
      if (S.mode === 'm') {
        const cmp = compareBox(QW);
        if (cmp) result.append(cmp);
      }
    }
    const when = asofText(D).line.replace(/ 기준$/, '');
    result.append(h('p', { class: 'cs-foot' }, wired
      ? `유선 상품·요금·설치비는 ${when} 기준, 결합은 [자료] 탭 관리 값 기준이에요.`
      : `단말·요금제·공시지원금·부가서비스·보험·카드는 ${when} 기준이에요. 월납은 할부 수수료 연 5.9%(원리금균등)로 계산했어요.`));
    drawButtons(QW);
  }

  /** 맨 아래 고정 띠(정한 것): 모바일·세컨은 공시·선약 월 합계(유리한 쪽 굵게), 유선은 월 요금, 없으면 숨겨요. */
  function drawBand(QW) {
    band.replaceChildren();
    if (QW && S.mode !== 'w') {
      const part = (k, v) => (QW.bw === k ? h('strong', null, `${k} ${wonText(v)}원`) : `${k} ${wonText(v)}원`);
      band.append('월 합계 · ', part('공시', QW.tA), ' · ', part('선약', QW.tB));
    } else if (QW) {
      band.append(`월 합계 ${wonText(QW.cur.total)}원`);
    }
    band.hidden = !QW;
  }

  /** 바뀐 뒤 한 번(약속 5-2의 차례): 금액 → 변경 계획 → 칸 상태 → 칸 맞추기 → 결과 · 띠. */
  function draw() {
    const today = todayKst(Date.now());
    const wired = S.mode === 'w';
    const QW = wired ? calc.quoteWired(D, S) : calc.quote(D, S);
    const C = wired ? calc.consultWired(D, S, QW, today) : calc.consult(D, S, QW, today);
    const F = calc.form(D, S, QW, today);
    lastF = F;
    lastQW = QW;
    syncFields(F);
    if (els.devq !== document.activeElement) devqApplied = els.devq.value;
    syncGroups();
    drawResult(QW, C);
    drawBand(QW);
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

  root.append(head, form, result, btnBox);
  return { D, draw, notice };
}
