// 재고조사 탭: 최근 30일 조사 목록, '#stocktakes/<번호>'는 조사 보기예요(설계 8장).
// 없는 것 줄에는 [번호 찾기]만 둬요(분실·판매 누락은 번호 찾기의 한 대 버튼으로 풀어요).
// 서버가 준 글(이름·번호)은 모두 h(=textContent)로만 넣어요.
import { api } from './api.js';
import { h } from './dom.js';
import {
  fmtKst, modelText, lookupHash, stocktakeCountsText, stocktakePendingText, extraNowText,
} from './logic.js';

const seenText = line => (line.seen ? '찍힘' : '안 찍힘');

/** 조사 중에 바뀐 폰 표시(찍기를 시작한 뒤 판매·이동됨). */
const changedTag = line => (line.changed ? h('span', { class: 'tag' }, '조사 중 바뀜') : null);

/** 조사 머리 글: '12-15 14:05 · 창동 · 전체 · 김시험'. */
function stocktakeHead(s) {
  return [fmtKst(s.done_at), s.place?.name, s.supplier ? s.supplier.name : '전체 거래처', s.actor]
    .filter(Boolean).join(' · ');
}

/** 묶음 하나: 제목(대수) + 표, 비었으면 '없음'. cols는 [머리 글, 줄 → 칸] 들이에요. */
function group(title, lines, cols, extra) {
  return h('div', { class: 'stocktake-group' },
    h('h3', {}, `${title} ${lines.length}`),
    extra || null,
    lines.length
      ? h('table', { class: 'stocktake-lines' },
        h('thead', {}, h('tr', {}, cols.map(([head]) => h('th', {}, head)))),
        h('tbody', {}, lines.map(line => h('tr', {}, cols.map(([, cell]) => h('td', {}, cell(line)))))))
      : h('p', { class: 'empty' }, '없음'));
}

/** 조사 보기('#stocktakes/<번호>'). */
async function renderOne(root, ctx, id) {
  let s;
  try {
    s = await api('GET', `/stocktakes/${encodeURIComponent(id)}`);
  } catch (e) {
    if (e.status === 404 || e.status === 400) {
      root.append(
        h('p', { class: 'empty' }, '재고조사를 찾지 못했어요'),
        h('button', { type: 'button', on: { click: () => ctx.go('#stocktakes') } }, '목록으로'));
      return;
    }
    throw e;
  }
  const counts = s.counts || {};
  const missing = s.missing || [];
  const findOne = line => h('button', {
    type: 'button', on: { click: () => ctx.go(lookupHash([line.number])) },
  }, '번호 찾기');
  const number = line => [line.number, changedTag(line)];
  const pendingText = stocktakePendingText(counts);
  root.append(h('div', {},
    h('h2', {}, stocktakeHead(s), s.test ? h('span', { class: 'tag' }, '시험') : null),
    h('p', { class: 'muted' }, `찍기 시작 ${fmtKst(s.started_at)} · 끝낸 때 ${fmtKst(s.done_at)}`),
    h('p', { class: 'stocktake-counts' }, stocktakeCountsText(counts)),
    counts.changed > 0
      ? h('p', { class: 'error' }, `조사 중에 바뀐 폰 ${counts.changed}대(찍기를 시작한 뒤 판매·이동됨)`)
      : null,
    group('없는 것', missing, [
      ['번호', number],
      ['모델', line => modelText(line.model)],
      ['상태', line => (line.defect ? '불량' : '재고')],
      ['입고일', line => line.in_date ?? ''],
      ['', findOne],
    ], missing.length > 1 ? h('div', { class: 'row' }, h('button', {
      type: 'button', on: { click: () => ctx.go(lookupHash(missing.map(l => l.number))) },
    }, '모두 번호 찾기')) : null),
    group('확인 대기', s.pending || [], [
      ['번호', number],
      ['모델', line => modelText(line.model)],
      ['찍힘', seenText],
    ], pendingText ? h('p', { class: 'muted' }, pendingText) : null),
    group('고객분출', s.customer_out || [], [
      ['번호', number],
      ['모델', line => modelText(line.model)],
      ['나간 지', line => `${line.days ?? 0}일째`],
      ['찍힘', seenText],
    ], (s.customer_out || []).length ? h('p', { class: 'muted' }, '고객분출은 매장에 없어도 돼요') : null),
    group('오는 중', s.incoming || [], [
      ['번호', number],
      ['모델', line => modelText(line.model)],
      ['보낸 곳', line => line.from?.name ?? ''],
      ['찍힘', seenText],
    ]),
    group('남는 것', s.extra || [], [
      ['번호', number],
      ['지금 기록', extraNowText],
    ]),
    h('div', { class: 'row' },
      h('button', { type: 'button', on: { click: () => ctx.go('#stocktakes') } }, '목록으로'))));
}

/** 재고조사 탭(VIEWS.stocktakes). */
export async function renderStocktakes(root, ctx) {
  if (ctx.sub) {
    await renderOne(root, ctx, ctx.sub);
    return;
  }
  const r = await api('GET', '/stocktakes');
  const list = r.stocktakes || [];
  root.append(h('div', {},
    h('h2', {}, '재고조사'),
    h('p', { class: 'muted' }, '매장에서 앱으로 한 재고조사예요(최근 30일). 누르면 없는 것·남는 것이 나와요.'),
    list.length
      ? h('table', { class: 'stocktakes' },
        h('thead', {}, h('tr', {}, ['끝낸 때', '위치', '거래처', '누가', '결과', ''].map(t => h('th', {}, t)))),
        h('tbody', {}, list.map(s => h('tr', {},
          h('td', {}, fmtKst(s.done_at)),
          h('td', {}, s.place?.name ?? ''),
          h('td', {}, s.supplier ? s.supplier.name : '전체'),
          h('td', {}, s.actor ?? ''),
          h('td', {}, stocktakeCountsText(s.counts), s.test ? h('span', { class: 'tag' }, '시험') : null),
          h('td', {}, h('button', {
            type: 'button', on: { click: () => ctx.go(`#stocktakes/${encodeURIComponent(s.stocktake_id)}`) },
          }, '보기'))))))
      : h('p', { class: 'empty' }, '최근 30일에 한 재고조사가 없어요'),
    h('div', { class: 'row' },
      h('button', { type: 'button', on: { click: () => ctx.go('#stocktakes') } }, '새로 고침'))));
}
