// 묶음 목록 셋(확인 대기 · 최근 확인 · 최근 반려): 줄을 누르면 묶음 보기로 가요.
import { api } from './api.js';
import { h } from './dom.js';
import { fmtKst, fmtAgo, supplierText, receiveText, countText, markText, flagText } from './logic.js';

const EMPTY = {
  pending: '확인 대기 묶음이 없어요',
  confirmed: '최근 2주 동안 확인한 묶음이 없어요',
  rejected: '최근 2주 동안 반려한 묶음이 없어요',
};

/** 목록 화면(VIEWS.pending·confirmed·rejected, ctx.tab으로 갈라요). */
export async function renderList(root, ctx) {
  const tab = ctx.tab;
  const r = await api('GET', `/batches?state=${encodeURIComponent(tab)}`);
  const rows = r.batches || [];
  if (!rows.length) {
    root.append(h('p', { class: 'empty' }, EMPTY[tab] || '묶음이 없어요'));
    ctx.refreshTitle();
    return;
  }
  const now = Date.now();
  const done = tab === 'confirmed' ? '확인' : tab === 'rejected' ? '반려' : null;
  const head = ['매장', '등록한 사람', '시각', '거래처', '받은 방식', '대수', '표시'];
  if (done) head.push(done);
  const body = rows.map(b => {
    const when = tab === 'pending'
      ? `${fmtKst(b.registered_at)} · ${fmtAgo(now, b.registered_at)}`
      : fmtKst(b.registered_at);
    const marks = [markText(b.marks), flagText(b.flags)].filter(Boolean).join(' · ');
    const cells = [b.place.name, b.registered_by, when, supplierText(b), receiveText(b), countText(b), marks];
    if (done) {
      const last = tab === 'confirmed' ? b.confirmed : b.rejected;
      cells.push(last
        ? [last.by, fmtKst(last.at), last.reason].filter(x => x !== null && x !== undefined && x !== '').join(' · ')
        : '');
    }
    return h('tr', { class: 'click', on: { click: () => ctx.go(`#batch/${b.batch_id}`) } },
      cells.map(c => h('td', {}, c)));
  });
  root.append(h('div', { class: 'scroll' }, h('table', { class: 'list' },
    h('thead', {}, h('tr', {}, head.map(t => h('th', {}, t)))),
    h('tbody', {}, body))));
  ctx.refreshTitle();
}
