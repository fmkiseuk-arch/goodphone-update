// 묶음 목록 셋(확인 대기 · 최근 확인 · 최근 반려): 첫 칸은 묶음 링크이고 줄을 눌러도 묶음 보기로 가요.
// [최근 확인]은 날짜(최근 2주·오늘·어제·이번 주·직접)·거래처·'폰클 안 넣음만' 거르기와 합계, '폰클' 칸이 있어요.
// '폰클 안 넣음만'이면 [이 목록 대량입고 파일]과 받은 뒤 [이 목록 모두 폰클에 넣었어요]가 나와요(받은 파일의 묶음만 표시해요).
// 고른 거르기는 이 모듈의 CONF에 두어 30초 새로 고침이 그대로 써요.
import { api } from './api.js';
import { h, clear, askYes, toast } from './dom.js';
import { fmtKst, fmtAgo, fmtWon, supplierText, receiveText, countText, markText, flagText } from './logic.js';
import { rangeDates, minDate, pkListPick, pkCellText, nothingLeft } from './intake-extra.js';
import { downloadPkFile } from './view-pkimport.js';
import { pkListNote, pkGotPick } from './pk-logic.js';

const EMPTY = {
  pending: '확인 대기 묶음이 없어요',
  confirmed: '최근 2주 동안 확인한 묶음이 없어요',
  rejected: '최근 2주 동안 반려한 묶음이 없어요',
};

const RANGES = [['recent', '최근 2주'], ['today', '오늘'], ['yesterday', '어제'], ['week', '이번 주'], ['custom', '직접']];

/** 최근 확인 거르기: range는 RANGES 값, from·to는 직접 고른 한국 날짜, supplier는 거래처 번호 글('' = 모두). */
const CONF = { range: 'recent', from: '', to: '', supplier: '', pk: false };

/** 마지막에 받은 거래처 목록: 목록을 못 받았을 때도 거르기 줄의 거래처 고르기가 그대로 남게요(최종 점검 HANDOFFICE-10). */
let SUPPLIERS = [];

/** 지금 거르기가 처음 값(최근 2주 · 모든 거래처 · 폰클 모두)과 다른지. */
const filtered = () => CONF.range !== 'recent' || CONF.supplier !== '' || CONF.pk;

/** 최근 확인 질의 글: 날짜(단추나 직접 고른 둘) · 거래처 · 폰클. */
function confirmedQuery(nowMs) {
  const q = new URLSearchParams({ state: 'confirmed' });
  const dates = CONF.range === 'custom'
    ? (CONF.from && CONF.to ? { from: CONF.from, to: CONF.to } : null)
    : rangeDates(CONF.range, nowMs);
  if (dates) {
    q.set('from', dates.from);
    q.set('to', dates.to);
  }
  if (CONF.supplier) q.set('supplier_id', CONF.supplier);
  if (CONF.pk) q.set('pk', 'todo');
  return q.toString();
}

/** 최근 확인의 거르기 줄. 바꾸면 redraw()로 목록을 다시 그려요. */
function filterBar(nowMs, redraw) {
  const chips = RANGES.map(([value, text]) => {
    const on = CONF.range === value;
    return h('button', {
      type: 'button', class: on ? 'chip on' : 'chip', 'aria-pressed': String(on),
      on: {
        click: () => {
          CONF.range = value;
          redraw();
        },
      },
    }, text);
  });
  let custom = null;
  if (CONF.range === 'custom') {
    const min = minDate(nowMs);
    const max = rangeDates('today', nowMs).to;
    const from = h('input', { id: 'lf-from', type: 'date', min, max, value: CONF.from, 'aria-label': '시작 날짜' });
    const to = h('input', { id: 'lf-to', type: 'date', min, max, value: CONF.to, 'aria-label': '끝 날짜' });
    const note = h('span', { class: 'error' });
    custom = h('span', { class: 'lf-custom' }, from, '~', to,
      h('button', {
        type: 'button',
        on: {
          click: () => {
            if (!from.value || !to.value) {
              note.textContent = '시작과 끝 날짜를 골라 주세요';
              return;
            }
            if (from.value > to.value) {
              note.textContent = '끝 날짜가 시작 날짜보다 앞이에요';
              return;
            }
            CONF.from = from.value;
            CONF.to = to.value;
            redraw();
          },
        },
      }, '보기'),
      note);
  }
  const sel = h('select', { id: 'lf-supplier', 'aria-label': '거래처' },
    h('option', { value: '' }, '모든 거래처'),
    SUPPLIERS.map(s => h('option', { value: String(s.supplier_id) }, s.name)));
  sel.value = CONF.supplier;
  if (sel.value !== CONF.supplier) sel.value = ''; // 목록에서 빠진 거래처면 모두로 보여요.
  sel.addEventListener('change', () => {
    CONF.supplier = sel.value;
    redraw();
  });
  const pk = h('input', { id: 'lf-pk', type: 'checkbox', checked: CONF.pk });
  pk.addEventListener('change', () => {
    CONF.pk = pk.checked;
    redraw();
  });
  return h('div', { class: 'list-filter' },
    h('div', { class: 'row' }, chips),
    custom,
    sel,
    h('label', { for: 'lf-pk', class: 'inline' }, pk, ' 폰클 안 넣음만'));
}

/**
 * 마지막에 받은 대량입고 파일에 든 묶음 가운데 아직 '폰클 넣음'을 안 찍은 것. 30초 새로 고침으로 목록이 바뀌어도(다른
 * PC가 한 묶음을 더 확인하는 등) 단추가 남고, 파일에 든 묶음만 표시해요(최종 점검 SRVOFFICE-1 · PCSTOCK-5).
 */
const PK_GOT = { ids: [] };

/**
 * '폰클 안 넣음만' 목록의 줄(설계 4-3): [이 목록 대량입고 파일] → 받은 뒤 [이 목록 모두 폰클에 넣었어요].
 * 목록이 받은 파일과 다르면 단추 글이 '받은 파일의 n묶음 …'이고, 파일에 없는 묶음 수를 옆에 적어요.
 * 시험 묶음은 이 목록에 오지 않지만(서버가 빼요), 섞여 와도 둘 다에서 빼요. 시험 묶음뿐이면 단추를 꺼 둬요.
 */
function pkListRow(rows, redraw) {
  const { ids, note: testNote } = pkListPick(rows);
  let mine = [];
  const tooMany = pkListNote(ids.length);
  const note = [tooMany, testNote].filter(Boolean).join(' · ');
  const fileBtn = h('button', { id: 'lf-pk-file', type: 'button', disabled: !ids.length || Boolean(tooMany) }, '이 목록 대량입고 파일');
  const doneBtn = h('button', { id: 'lf-pk-done', type: 'button', class: 'primary' });
  const rest = h('span', { class: 'muted' });
  /** 받은 파일에 든 묶음으로 단추와 글을 맞춰요. */
  const show = () => {
    mine = pkGotPick(ids, PK_GOT.ids);
    const left = mine.length ? ids.length - mine.length : 0;
    doneBtn.hidden = !mine.length;
    doneBtn.textContent = left ? `받은 파일의 ${mine.length}묶음 폰클에 넣었어요` : '이 목록 모두 폰클에 넣었어요';
    rest.hidden = !left;
    rest.textContent = left ? `나머지 ${left}묶음은 받은 파일에 없어요` : '';
  };
  show();
  fileBtn.addEventListener('click', async () => {
    fileBtn.disabled = true;
    try {
      await downloadPkFile(ids);
      PK_GOT.ids = [...ids];
      show();
    } catch (e) {
      toast(e.message);
    } finally {
      fileBtn.disabled = false;
    }
  });
  doneBtn.addEventListener('click', async () => {
    const want = mine;
    if (!(await askYes(`${want.length}묶음 모두 폰클에 넣었다고 표시할까요?`))) return;
    doneBtn.disabled = true;
    let ok = 0;
    for (const id of want) {
      try {
        await api('POST', `/batches/${encodeURIComponent(id)}/pk-done`, { done: true });
        PK_GOT.ids = PK_GOT.ids.filter(x => x !== id); // 표시한 것만 빼서, 멈추면 남은 묶음의 단추가 그대로 있어요.
        ok += 1;
      } catch (e) {
        toast(`${ok}묶음을 표시하고 멈췄어요: ${e.message}`);
        break;
      }
    }
    if (ok === want.length) toast(`${ok}묶음을 폰클 넣음으로 표시했어요`);
    redraw();
  });
  return h('div', { class: 'row pk-list-row' }, fileBtn, doneBtn, rest, note ? h('span', { class: 'muted' }, note) : null);
}

/** 최근 확인 합계 글. */
function totalText(t) {
  const base = `${t.batch_count}묶음 · ${t.unit_count}대 · 입고가 합계 ${fmtWon(t.cost_sum)}`;
  return t.cost_wait > 0 ? `${base} · 원가 대기 ${t.cost_wait}대` : base;
}

/**
 * 30초 새로 보기는 화면 밖 새 칸에 목록을 그린 뒤 통째로 바꿔 끼워요(app.js route). 칸이 바뀌어도 앞 칸에서 한 일이 남게 셋을 적어 둬요:
 * redraws는 다시 그리기를 부른 수(읽는 사이 늘었으면 그 답은 옛것이에요), hosts는 목록을 그린 칸의 수, shown은 지금 떠 있는
 * [최근 확인] 목록의 칸 번호와 다시 그리기예요.
 */
let redraws = 0;
let hosts = 0;
let shown = { host: 0, redraw: () => {} };

/**
 * 목록 화면(VIEWS.pending·confirmed·rejected, ctx.tab으로 갈라요). turn은 이 칸에 그린 차례예요(redraw만 넘겨요): 다시 그리기가
 * 겹치면 가장 나중 것만 그려요. 폰클 넣음을 표시하는 사이 거르기를 바꾸면 거르기 줄과 표가 두 벌씩 그려졌어요(설치 전 점검 SEAMPC-4).
 */
export async function renderList(root, ctx, turn = { n: 0, host: ++hosts }) {
  const my = ++turn.n;
  const began = redraws;
  const tab = ctx.tab;
  const now = Date.now();
  let r;
  let top = [];
  // 거르기를 바꾸거나 폰클 넣음을 표시한 뒤 다시 그려요. 못 받으면 고른 거르기를 그대로 두고 [다시 해 보기]를 내요.
  const redraw = () => {
    redraws += 1;
    clear(root);
    const next = turn.n + 1;
    renderList(root, ctx, turn).catch(e => {
      if (next !== turn.n) return;
      root.append(filterBar(Date.now(), redraw), h('p', { class: 'error' }, e.message),
        h('button', { type: 'button', on: { click: redraw } }, '다시 해 보기'));
    });
  };
  if (tab === 'confirmed') {
    let suppliers;
    let refused = null;
    try {
      [r, suppliers] = await Promise.all([api('GET', `/batches?${confirmedQuery(now)}`), api('GET', '/suppliers')]);
    } catch (e) {
      if (e.status !== 400) throw e;
      refused = e;
    }
    if (my !== turn.n) return;
    // 읽는 사이 거르기를 바꿨거나 폰클 넣음을 다 표시했어요: 옛 답은 버리고 다시 읽어요.
    if (began !== redraws) return renderList(root, ctx, turn);
    if (turn.host > shown.host) shown = { host: turn.host, redraw };
    if (refused) {
      // 서버가 날짜·거래처를 받지 않았어요: 거르기 줄은 두고 글을 보여요. 시작 날짜면 92일보다 오래된 거예요(손으로 친 날짜는
      // 칸의 min이 막지 않고, 이 PC의 시계가 틀릴 수 있어서 서버의 답으로 알려요).
      const why = refused.field === 'from' ? '최근 92일 안에서 골라 주세요' : refused.message;
      root.append(filterBar(now, redraw), h('p', { class: 'error' }, why));
      return;
    }
    SUPPLIERS = suppliers.suppliers || [];
    top = [filterBar(now, redraw)];
  } else {
    r = await api('GET', `/batches?state=${encodeURIComponent(tab)}`);
  }
  const rows = r.batches || [];
  if (!rows.length) {
    const empty = tab === 'confirmed' && filtered() ? '고른 조건에 맞는 묶음이 없어요' : EMPTY[tab] || '묶음이 없어요';
    root.append(...top, h('p', { class: 'empty' }, empty));
    ctx.refreshTitle();
    return;
  }
  const done = tab === 'confirmed' ? '확인' : tab === 'rejected' ? '반려' : null;
  const head = ['매장', '등록한 사람', '시각', '거래처', '받은 방식', '대수', '표시'];
  if (done) head.push(done);
  if (tab === 'confirmed') head.push('폰클');
  const body = rows.map(b => {
    const href = `#batch/${b.batch_id}`;
    const when = tab === 'pending'
      ? `${fmtKst(b.registered_at)} · ${fmtAgo(now, b.registered_at)}`
      : fmtKst(b.registered_at);
    const marks = tab === 'pending' && nothingLeft(b)
      ? h('span', { class: 'batch-ready' }, '바로 확인하면 돼요')
      : [markText(b.marks), flagText(b.flags)].filter(Boolean).join(' · ');
    const who = b.mine ? [b.registered_by, h('span', { class: 'tag' }, '내 묶음')] : b.registered_by;
    const cells = [
      h('a', { class: 'row-link', href }, b.place.name), who, when, supplierText(b), receiveText(b), countText(b), marks,
    ];
    if (done) {
      const last = tab === 'confirmed' ? b.confirmed : b.rejected;
      cells.push(last
        ? [last.by, fmtKst(last.at), last.reason].filter(x => x !== null && x !== undefined && x !== '').join(' · ')
        : '');
    }
    if (tab === 'confirmed') cells.push(pkCellText(b));
    // 링크를 누른 것은 링크가 가요(줄 누르기는 건너뛰어요).
    return h('tr', { class: 'click', on: { click: e => { if (!e.target.closest('a')) ctx.go(href); } } },
      cells.map(c => h('td', {}, c)));
  });
  if (tab === 'confirmed' && r.totals) top.push(h('p', { class: 'list-total' }, totalText(r.totals)));
  if (tab === 'confirmed' && CONF.pk) top.push(pkListRow(rows, () => shown.redraw()));
  root.append(...top,
    h('div', { class: 'scroll' }, h('table', { class: 'list' },
      h('thead', {}, h('tr', {}, head.map(t => h('th', {}, t)))),
      h('tbody', {}, body))));
  ctx.refreshTitle();
}
