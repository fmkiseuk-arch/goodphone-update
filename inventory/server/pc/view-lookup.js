// 번호 찾기: 번호마다 그 번호의 모든 폰과 기록을 보여 줘요(입고가·결제·사진까지).
import { api } from './api.js';
import { h } from './dom.js';
import {
  splitNumbers, unitStateText, modelText, carrierText, supplierText, eventLine, costText,
} from './logic.js';
import { lostZero } from './intake-extra.js';
import { photoCell } from './view-batch.js';
import { unitActionBar } from './unit-actions.js';

function unitBlock(u, ctx, again) {
  const rows = [
    ['상태', unitStateText(u)],
    ['모델', modelText(u.model)],
    ['통신사', carrierText(u.carrier)],
    ['위치', u.place_name],
    ['입고일', u.in_date],
    ['거래처', supplierText(u)],
    ['입고가', costText(u)],
    ['결제', u.payment ?? '없음'],
  ];
  if (u.state === 'rejected') rows.push(['반려 까닭', u.removed_reason ?? '']);
  const photos = photoCell(u.photos);
  return h('div', { class: 'lookup-unit' },
    h('table', { class: 'facts' }, h('tbody', {},
      rows.map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v))),
      h('tr', {}, h('th', {}, '사진'), h('td', { class: 'photos' }, photos.length ? photos : '없음')))),
    h('div', { class: 'row' },
      h('button', { type: 'button', on: { click: () => ctx.go(`#batch/${u.batch_id}`) } }, '묶음 보기')),
    // 한 대 버튼: 누른 뒤엔 성공이든 실패든 지난번에 찾은 번호로 다시 찾아 새 상태를 보여 줘요(화면 자리는 그대로).
    unitActionBar(u, ctx, { onDone: () => again() }),
    (u.events || []).length
      ? h('ul', { class: 'events' }, u.events.map(ev => h('li', {}, eventLine(ev))))
      : h('p', { class: 'empty' }, '기록이 없어요'));
}

/** 번호 찾기 화면(VIEWS.lookup). */
export async function renderLookup(root, ctx) {
  const text = h('textarea', { id: 'lookup-text', rows: 6, placeholder: '번호를 한 줄에 하나씩(쉼표로 나눠도 돼요)' });
  const out = h('div', { class: 'lookup-results' });
  let searched = [];
  let gen = 0;
  /** 번호들을 찾아 결과를 한 번에 바꿔요(다 받은 뒤 바꿔서 그 사이 화면이 줄지 않아요). 늦게 온 예전 답은 버려요. */
  const show = async (numbers, keepScroll) => {
    const my = ++gen;
    const y = window.scrollY;
    let nodes;
    try {
      const r = await api('POST', '/lookup', { numbers });
      nodes = [];
      for (const res of r.results || []) {
        nodes.push(h('h3', {}, res.query));
        const none = lostZero(res.query) ? '찾지 못했어요. 갤럭시 번호는 7자리예요. 엑셀에서 앞의 0이 빠졌는지 봐요' : '찾지 못했어요';
        if (!res.units.length) nodes.push(h('p', { class: 'empty' }, none));
        else nodes.push(...res.units.map(u => unitBlock(u, ctx, again)));
      }
    } catch (e) {
      nodes = [h('p', { class: 'error' }, e.message)];
    }
    if (my !== gen) return;
    out.replaceChildren(...nodes);
    if (keepScroll) window.scrollTo(0, y);
  };
  // 한 대 버튼 뒤: 글 칸이 아니라 지난번에 찾은 번호로 다시 찾고 화면 자리를 지켜요.
  const again = () => show(searched, true);
  const find = async () => {
    const numbers = splitNumbers(text.value);
    if (!numbers.length) {
      gen += 1;
      out.replaceChildren(h('p', { class: 'error' }, '번호를 넣어 주세요'));
      return;
    }
    searched = numbers;
    await show(numbers, false);
  };
  // Ctrl+Enter는 [찾기]예요. Enter만 누르면 지금처럼 새 줄이에요(번호를 여러 개 찍을 때 써요).
  text.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
      e.preventDefault();
      find();
    }
  });
  root.append(
    h('label', { for: 'lookup-text' }, '번호'),
    text,
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', on: { click: find } }, '찾기')),
    out);
  // '#lookup/번호,번호'로 왔으면 그 번호를 넣고 바로 찾아요.
  if (ctx.sub) {
    text.value = ctx.sub.split(',').join('\n');
    await find();
  } else {
    // 번호 없이 열면 바로 적을 수 있게 커서를 번호 칸에 둬요(화면에 붙은 뒤에).
    queueMicrotask(() => text.focus());
  }
}
