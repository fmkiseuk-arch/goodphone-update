// 묶음 목록 셋(확인 대기 · 최근 확인 · 최근 반려): 첫 칸은 묶음 링크이고 줄을 눌러도 묶음 보기로 가요.
// [최근 확인]은 날짜(최근 2주·오늘·어제·이번 주·직접)·거래처·'폰클 안 넣음만' 거르기와 합계, '폰클' 칸이 있어요.
// '폰클 안 넣음만'이면 [이 목록 대량입고 파일]과 받은 뒤 [이 목록 모두 폰클에 넣었어요]가 나와요.
// 고른 거르기는 이 모듈의 CONF에 두어 30초 새로 고침이 그대로 써요.
import { api } from './api.js';
import { h, clear, askYes, toast } from './dom.js';
import { fmtKst, fmtAgo, fmtWon, supplierText, receiveText, countText, markText, flagText } from './logic.js';
import { rangeDates, minDate, pkListPick } from './intake-extra.js';
import { downloadPkFile } from './view-pkimport.js';
import { pkListNote } from './pk-logic.js';

const EMPTY = {
  pending: '확인 대기 묶음이 없어요',
  confirmed: '최근 2주 동안 확인한 묶음이 없어요',
  rejected: '최근 2주 동안 반려한 묶음이 없어요',
};

const RANGES = [['recent', '최근 2주'], ['today', '오늘'], ['yesterday', '어제'], ['week', '이번 주'], ['custom', '직접']];

/** 최근 확인 거르기: range는 RANGES 값, from·to는 직접 고른 한국 날짜, supplier는 거래처 번호 글('' = 모두). */
const CONF = { range: 'recent', from: '', to: '', supplier: '', pk: false };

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
function filterBar(suppliers, nowMs, redraw) {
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
    suppliers.map(s => h('option', { value: String(s.supplier_id) }, s.name)));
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

/** 대량입고 파일을 받은 목록(묶음 번호를 이은 글). 30초 새로 고침 뒤에도 [모두 폰클에 넣었어요]가 남아요. */
const PK_GOT = { key: '' };

/**
 * '폰클 안 넣음만' 목록의 줄(설계 4-3): [이 목록 대량입고 파일] → 받은 뒤 [이 목록 모두 폰클에 넣었어요].
 * 시험 묶음은 둘 다에서 빼요(줄은 목록에 남아요). 시험 묶음뿐이면 단추를 꺼 둬요.
 */
function pkListRow(rows, redraw) {
  const { ids, note: testNote } = pkListPick(rows);
  const key = ids.join(',');
  const tooMany = pkListNote(ids.length);
  const note = [tooMany, testNote].filter(Boolean).join(' · ');
  const fileBtn = h('button', { id: 'lf-pk-file', type: 'button', disabled: !ids.length || Boolean(tooMany) }, '이 목록 대량입고 파일');
  const doneBtn = h('button', { id: 'lf-pk-done', type: 'button', class: 'primary' }, '이 목록 모두 폰클에 넣었어요');
  doneBtn.hidden = !ids.length || PK_GOT.key !== key;
  fileBtn.addEventListener('click', async () => {
    fileBtn.disabled = true;
    try {
      await downloadPkFile(ids);
      PK_GOT.key = key;
      doneBtn.hidden = false;
    } catch (e) {
      toast(e.message);
    } finally {
      fileBtn.disabled = false;
    }
  });
  doneBtn.addEventListener('click', async () => {
    if (!(await askYes(`${ids.length}묶음 모두 폰클에 넣었다고 표시할까요?`))) return;
    doneBtn.disabled = true;
    let ok = 0;
    for (const id of ids) {
      try {
        await api('POST', `/batches/${encodeURIComponent(id)}/pk-done`, { done: true });
        ok += 1;
      } catch (e) {
        toast(`${ok}묶음을 표시하고 멈췄어요: ${e.message}`);
        break;
      }
    }
    if (ok === ids.length) toast(`${ok}묶음을 폰클 넣음으로 표시했어요`);
    PK_GOT.key = '';
    redraw();
  });
  return h('div', { class: 'row pk-list-row' }, fileBtn, doneBtn, note ? h('span', { class: 'muted' }, note) : null);
}

/** 최근 확인 합계 글. */
function totalText(t) {
  const base = `${t.batch_count}묶음 · ${t.unit_count}대 · 입고가 합계 ${fmtWon(t.cost_sum)}`;
  return t.cost_wait > 0 ? `${base} · 원가 대기 ${t.cost_wait}대` : base;
}

/** 목록 화면(VIEWS.pending·confirmed·rejected, ctx.tab으로 갈라요). */
export async function renderList(root, ctx) {
  const tab = ctx.tab;
  const now = Date.now();
  let r;
  let top = [];
  if (tab === 'confirmed') {
    const redraw = () => {
      clear(root);
      renderList(root, ctx).catch(e => root.append(h('p', { class: 'error' }, e.message)));
    };
    let suppliers;
    try {
      [r, suppliers] = await Promise.all([api('GET', `/batches?${confirmedQuery(now)}`), api('GET', '/suppliers')]);
    } catch (e) {
      if (e.status !== 400) throw e;
      // 서버가 날짜·거래처를 받지 않았어요(오래된 날짜 등): 거르기 줄은 두고 글을 보여요.
      root.append(filterBar([], now, redraw), h('p', { class: 'error' }, e.message));
      return;
    }
    top = [filterBar(suppliers.suppliers || [], now, redraw)];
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
    const marks = [markText(b.marks), flagText(b.flags)].filter(Boolean).join(' · ');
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
    if (tab === 'confirmed') cells.push(b.pk_done_at === null || b.pk_done_at === undefined ? '안 넣음' : '넣음');
    // 링크를 누른 것은 링크가 가요(줄 누르기는 건너뛰어요).
    return h('tr', { class: 'click', on: { click: e => { if (!e.target.closest('a')) ctx.go(href); } } },
      cells.map(c => h('td', {}, c)));
  });
  if (tab === 'confirmed' && r.totals) top.push(h('p', { class: 'list-total' }, totalText(r.totals)));
  if (tab === 'confirmed' && CONF.pk) {
    top.push(pkListRow(rows, () => {
      clear(root);
      renderList(root, ctx).catch(e => root.append(h('p', { class: 'error' }, e.message)));
    }));
  }
  root.append(...top,
    h('div', { class: 'scroll' }, h('table', { class: 'list' },
      h('thead', {}, h('tr', {}, head.map(t => h('th', {}, t)))),
      h('tbody', {}, body))));
  ctx.refreshTitle();
}
