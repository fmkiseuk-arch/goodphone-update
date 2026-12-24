// 재고조사 탭: 최근 30일(과 이번 달) 조사 목록, '#stocktakes/<번호>'는 조사 보기예요(설계 8장).
// 없는 것 줄에는 [번호 찾기]만 둬요(분실·판매 누락은 번호 찾기의 한 대 버튼으로 풀어요).
// 서버가 준 글(이름·번호)은 모두 h(=textContent)로만 넣어요.
import { api } from './api.js';
import { h } from './dom.js';
import {
  fmtKst, modelText, lookupHash, stocktakeCountsText, stocktakePendingText, extraNowText, monthStocktakeNotes,
  unitStateText, foundText, stocktakeManualText,
} from './logic.js';

/** 없는 것의 지금 상태를 한 번에 볼 수 있는 번호 수(번호 찾기 한도와 같아요). */
const NOW_MAX = 500;

/** 없는 것 번호들의 지금 상태 Map(번호 → 글). 못 읽으면 null이에요. */
async function nowStates(numbers) {
  if (!numbers.length) return new Map();
  try {
    const r = await api('POST', '/lookup', { numbers: numbers.slice(0, NOW_MAX) });
    const out = new Map();
    for (const res of r.results || []) {
      const units = res.units || [];
      out.set(res.query, units.length ? units.map(u => unitStateText(u)).join(' · ') : '찾지 못했어요');
    }
    return out;
  } catch {
    return null;
  }
}

const seenText = line => (line.seen ? '찍힘' : '안 찍힘');

/** 조사 중에 바뀐 폰 표시(찍기를 시작한 뒤 판매·이동됨). */
const changedTag = line => (line.changed ? h('span', { class: 'tag' }, '조사 중 바뀜') : null);

/** 남는 것 묶음의 알림(앱과 같은 글): 찍은 뒤에 팔리거나 옮겨진 폰은 따로 처리하지 않아도 돼요(점검 MFLOWSTOCK-5). */
const EXTRA_CHANGED_NOTE = '조사 중에 바뀜이 붙은 폰은 찍은 뒤에 팔리거나 옮겨진 폰이에요. 처리하지 않아도 돼요';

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
      ? h('div', { class: 'scroll' }, h('table', { class: 'stocktake-lines' },
        h('thead', {}, h('tr', {}, cols.map(([head]) => h('th', {}, head)))),
        h('tbody', {}, lines.map(line => h('tr', {}, cols.map(([, cell]) => h('td', {}, cell(line))))))))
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
  const manualText = stocktakeManualText(s.manual);
  const states = await nowStates(missing.map(l => l.number));
  const nowCell = line => (states ? states.get(line.number) ?? '' : '');
  let missingNote = null;
  if (states === null && missing.length) missingNote = h('p', { class: 'muted' }, '지금 상태를 읽지 못했어요');
  else if (missing.length > NOW_MAX) missingNote = h('p', { class: 'muted' }, `앞 ${NOW_MAX}대만 지금 상태를 봤어요`);
  root.append(h('div', {},
    h('h2', {}, stocktakeHead(s), s.test ? h('span', { class: 'tag' }, '시험') : null),
    h('p', { class: 'muted' }, `찍기 시작 ${fmtKst(s.started_at)} · 끝낸 때 ${fmtKst(s.done_at)}`),
    h('p', { class: 'stocktake-counts' }, stocktakeCountsText(counts)),
    manualText ? h('p', { class: 'notice stocktake-manual' }, manualText) : null,
    counts.changed > 0
      ? h('p', { class: 'error' }, `조사 중에 바뀐 폰 ${counts.changed}대(찍기를 시작한 뒤 판매·이동됨)`)
      : null,
    group('없는 것', missing, [
      ['번호', number],
      ['모델', line => modelText(line.model)],
      ['상태', line => (line.defect ? '불량' : '재고')],
      ['입고일', line => line.in_date ?? ''],
      ['찾음', line => foundText(line.found)],
      ['지금 상태', nowCell],
      ['', findOne],
    ], [missingNote, missing.length > 1 ? h('div', { class: 'row' }, h('button', {
      type: 'button', on: { click: () => ctx.go(lookupHash(missing.map(l => l.number))) },
    }, '모두 번호 찾기')) : null]),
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
    // 남는 것도 모델을 보여요(앱과 같게). 등록 안 된 번호는 모델 칸이 비어요(점검 MFLOWSTOCK-5).
    group('남는 것', s.extra || [], [
      ['번호', number],
      ['모델', line => (line.state === 'unknown' ? '' : modelText(line.model))],
      ['지금 기록', extraNowText],
    ], (s.extra || []).some(l => l.changed) ? h('p', { class: 'muted' }, EXTRA_CHANGED_NOTE) : null),
    h('div', { class: 'row' },
      h('button', { type: 'button', on: { click: () => ctx.go('#stocktakes') } }, '목록으로'))));
}

/** 목록의 결과 칸: 매장이 나중에 찾았다고 알린 것이 있으면 없는 것 뒤에 '(찾음 1)'을 붙여요. 조사 때 센 수는 그대로예요(점검 FLOWALL-5). */
function listCountsText(s) {
  const text = stocktakeCountsText(s.counts);
  return s.found > 0 ? text.replace(/없는 것 \d+/, m => `${m}(찾음 ${s.found})`) : text;
}

/** 재고조사 탭(VIEWS.stocktakes). */
export async function renderStocktakes(root, ctx) {
  if (ctx.sub) {
    await renderOne(root, ctx, ctx.sub);
    return;
  }
  // 위치 목록은 관리자만 읽을 수 있어요. 관리자가 아니거나 못 읽으면 '이번 달 안 한 매장' 줄을 빼요.
  const admin = ctx.session && ctx.session.role === 'admin';
  const [r, places] = await Promise.all([
    api('GET', '/stocktakes'),
    admin ? api('GET', '/places').catch(() => null) : Promise.resolve(null),
  ]);
  const list = r.stocktakes || [];
  // 시험 계정의 조사·거래처로 좁힌 조사는 한 것으로 치지 않고, 몇 대만 찍은 매장은 따로 알려요(점검 STOCK-3).
  let monthLine = null;
  if (places) {
    monthLine = monthStocktakeNotes(places.places || [], list, Date.now()).map(n =>
      h('p', { class: `notice${n.ok ? ' ok' : ''} month-${n.kind}` }, n.text));
  }
  root.append(h('div', {},
    h('h2', {}, '재고조사'),
    monthLine,
    h('p', { class: 'muted' }, '매장에서 앱으로 한 재고조사예요(최근 30일과 이번 달). 누르면 없는 것·남는 것이 나와요.'),
    list.length
      ? h('div', { class: 'scroll' }, h('table', { class: 'stocktakes' },
        h('thead', {}, h('tr', {}, ['끝낸 때', '위치', '거래처', '누가', '결과', ''].map(t => h('th', {}, t)))),
        h('tbody', {}, list.map(s => h('tr', {},
          h('td', {}, fmtKst(s.done_at)),
          h('td', {}, s.place?.name ?? ''),
          h('td', {}, s.supplier ? s.supplier.name : '전체'),
          h('td', {}, s.actor ?? ''),
          h('td', {}, listCountsText(s), s.test ? h('span', { class: 'tag' }, '시험') : null),
          h('td', {}, h('button', {
            type: 'button', on: { click: () => ctx.go(`#stocktakes/${encodeURIComponent(s.stocktake_id)}`) },
          }, '보기')))))))
      : h('p', { class: 'empty' }, '최근 30일에 한 재고조사가 없어요'),
    h('div', { class: 'row' },
      h('button', { type: 'button', on: { click: () => ctx.go('#stocktakes') } }, '새로 고침'))));
}
