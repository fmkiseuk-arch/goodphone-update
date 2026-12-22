// 입고 화면 규칙(화면 U3, 설계 5-4): 작업 줄 요약, 입고가 안내, 모델별 입고가 무리, [표 복사] 글, 통신사 한꺼번에의
// 처음 값, [다음 묶음], 폰클 넣음 글, 최근 확인의 날짜 단추, 원가 대기 합치기, 사유 단추.
// 화면·저장소·지금 시각을 쓰지 않아요(지금 시각은 화면 파일이 넘겨요). 받은 값은 고치지 않아요.
import { fmtWon, fmtKst, modelText, carrierText } from './logic.js';

/** 사유 단추 글(누르면 사유 칸을 채우기만 해요). '확인'이라는 글은 쓰지 않아요. */
export const REASONS = Object.freeze({
  remove: Object.freeze(['중복으로 찍음', '다른 묶음 폰', '불량으로 돌려보냄', '수량 착오']),
  reject: Object.freeze(['명세서와 다름', '다른 매장 폰', '중복 등록', '잘못 등록']),
  place: Object.freeze(['다른 매장으로 감', '매장을 잘못 고름']),
});

/** 확인 전이거나 재고인 폰(요약의 입고가 수가 세는 폰). */
const live = u => u.state === 'pending' || u.state === 'stock';

/** [번호 복사]·[표 복사]·모델별 입고가에 들어가는 폰: 반려만 빼고 모두(판매·이동중·고객분출도 들어온 폰이에요, 대량입고 파일과 같아요). */
const arrived = u => u.state !== 'rejected';

/** 폰 줄의 입고가·통신사·비고 칸을 고칠 수 있는지: 반려만 빼고 어느 상태든(서버 `PATCH /units`와 같아요). */
export function unitEditable(u) {
  return u.state !== 'rejected';
}

/**
 * [이름 붙이기]·[이름 바꾸기]와 '통신사 한꺼번에'가 닿는 폰: 확인 전·재고, 그리고 확인 전에 팔린 폰
 * (그 폰도 [확인]이 모델·통신사를 봐요. 서버 이름 붙이기·통신사 넣기와 같아요).
 */
export function unitNameable(u) {
  return live(u) || (u.state === 'out' && u.confirmed === false);
}

/**
 * 입고가 빈 칸의 안내: 확인 전(확인 전에 팔린 폰도, [확인]이 그 폰에도 넣어요) + 거래처 '출고가' + 출고가를 알면
 * '확인하면 319,000원', 재고면 '원가 대기', 아니면 ''.
 */
export function costHint(u, rule) {
  if (u.cost !== null && u.cost !== undefined) return '';
  const price = u.model ? u.model.release_price : null;
  const toConfirm = u.state === 'pending' || (u.state === 'out' && u.confirmed === false);
  if (toConfirm && rule === 'release_price' && price !== null && price !== undefined) {
    return `확인하면 ${fmtWon(price)}`;
  }
  if (u.state === 'stock') return '원가 대기';
  return '';
}

/** 차례를 지키며 세요: [{label, n}]. */
function countBy(items, labelOf) {
  const out = [];
  const at = new Map();
  for (const it of items) {
    const label = labelOf(it);
    if (!at.has(label)) {
      at.set(label, out.length);
      out.push({ label, n: 0 });
    }
    out[at.get(label)].n += 1;
  }
  return out;
}

/**
 * 작업 줄 요약: 모델(처음 나온 차례, 이름 없는 폰은 끝에 '이름 없음'), 통신사, 빈 입고가(손으로 넣어야 하는 칸),
 * 확인하면 출고가가 들어갈 칸, 넣은 입고가 합계. 모델·통신사는 [확인]이 보는 폰(확인 전에 팔린 폰도, 점검
 * MFLOWSTOCK-2)을 세서 막힘 글과 맞고, 입고가 수는 확인 전·재고 폰만 세요.
 */
export function batchSummary(units, rule) {
  const alive = (units || []).filter(live);
  const toName = (units || []).filter(unitNameable);
  const named = toName.filter(u => u.model);
  const models = countBy(named, u => u.model.model_id).map(m => ({
    label: modelText(named.find(u => u.model.model_id === m.label).model), n: m.n,
  }));
  const unnamed = toName.length - named.length;
  if (unnamed) models.push({ label: '이름 없음', n: unnamed });
  const carriers = countBy(toName, u => carrierText(u.carrier));
  let empty = 0;
  let auto = 0;
  let sum = 0;
  for (const u of alive) {
    if (u.cost === null || u.cost === undefined) {
      if (costHint(u, rule).startsWith('확인하면')) auto += 1;
      else empty += 1;
    } else {
      sum += u.cost;
    }
  }
  return { models, carriers, empty, auto, sum };
}

/** 요약 글 셋: 모델 · 통신사 · 입고가. */
export function summaryText(s) {
  const list = items => items.map(x => `${x.label} ${x.n}대`).join(' · ');
  const cost = [`빈 입고가 ${s.empty}`];
  if (s.auto > 0) cost.push(`확인하면 출고가 ${s.auto}`);
  cost.push(`합계 ${fmtWon(s.sum)}`);
  return { models: list(s.models), carriers: list(s.carriers), cost: cost.join(' · ') };
}

/**
 * 모델별 입고가 무리: 모델 있는 반려 아닌 폰(판매·이동중·고객분출도)을 모델마다(처음 나온 차례). `empty`는 빈 칸 폰
 * 번호예요. 서버 [원가 대기]·목록 표시와 같은 폰이라 [넣기]가 팔린 폰의 빈 칸도 채워요(점검 MFLOWSTOCK-1).
 */
export function modelGroups(units) {
  const out = [];
  const at = new Map();
  for (const u of (units || []).filter(x => arrived(x) && x.model)) {
    const id = u.model.model_id;
    if (!at.has(id)) {
      at.set(id, out.length);
      out.push({ model: u.model, units: [], empty: [] });
    }
    const g = out[at.get(id)];
    g.units.push(u);
    if (u.cost === null || u.cost === undefined) g.empty.push(u.unit_id);
  }
  return out;
}

/** 모델별 [번호 복사]에 들어가는 폰: 묶음에서 그 모델이 붙은 반려 아닌 폰 모두(무리의 `units`와 같아요). */
export function modelUnits(units, model) {
  return (units || []).filter(u => arrived(u) && u.model && u.model.model_id === model.model_id);
}

/** 그 모델의 지난 입고가 `{cost, at}`(모델명으로 찾아요), 없으면 null. */
export function lastCostOf(lastCosts, model) {
  if (!model || !Array.isArray(lastCosts)) return null;
  const hit = lastCosts.find(x => x.model_name_id === model.model_name_id);
  return hit ? { cost: hit.cost, at: hit.at } : null;
}

/** 지난 입고가 글: '지난번 290,000원 (12월 3일)'(한국 날짜), 없으면 ''. */
export function lastText(last) {
  if (!last) return '';
  const d = new Date(last.at + 9 * 3600 * 1000);
  return `지난번 ${fmtWon(last.cost)} (${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일)`;
}

/** [표 복사] 글: 반려 아닌 폰 줄마다 '번호⇥모델명⇥색상⇥통신사⇥입고가⇥결제'(없는 칸은 빈칸), 머리 줄 없이. */
export function copyTable(units) {
  const cell = v => (v === null || v === undefined ? '' : String(v));
  return (units || []).filter(arrived).map(u => [
    u.number, cell(u.model && u.model.model_name), cell(u.model && u.model.colour), carrierText(u.carrier),
    cell(u.cost), cell(u.payment),
  ].join('\t')).join('\n');
}

/** 통신사 한꺼번에의 처음 값: 거래처 기본 통신사가 목록에 있으면 그것, 아니면 목록 첫 값(빈 목록이면 ''). */
export function bulkCarrier(supplier, carriers) {
  const list = carriers || [];
  const own = supplier ? supplier.default_carrier : null;
  if (own && list.includes(own)) return own;
  return list.length ? list[0] : '';
}

/**
 * [다음 묶음]: 대기 목록(오래된 것부터)에서 내 묶음도 지금 묶음도 아닌 묶음 번호, 없으면 null.
 * currentAt(지금 묶음을 등록한 때)을 주면 그때나 그 뒤에 등록된 첫 묶음부터 찾고, 없으면 처음으로 돌아가요
 * (막혀서 남은 옛 묶음으로만 계속 가지 않게, 점검).
 */
export function nextPending(rows, currentId, currentAt) {
  const open = (rows || []).filter(r => !r.mine && r.batch_id !== currentId);
  const after = currentAt === null || currentAt === undefined ? null : open.find(r => r.registered_at >= currentAt);
  const hit = after || open[0];
  return hit ? hit.batch_id : null;
}

/** 이름을 바꾼 뒤: 저절로 들어간 입고가가 지금 모델 출고가와 다르면 알릴 글, 아니면 ''. */
export function staleAutoCost(u) {
  if (!u || !u.cost_auto || u.cost === null || u.cost === undefined) return '';
  const price = u.model ? u.model.release_price : null;
  if (price === u.cost) return '';
  return `입고가 ${fmtWon(u.cost)}은 바꾸기 전 모델 출고가로 저절로 들어간 값이에요. 맞는지 봐 주세요`;
}

/** 폰클 넣음 글: '폰클 넣음 · 누가 · MM-DD HH:mm', 표시가 없으면 ''. */
export function pkText(v) {
  if (!v || v.pk_done_at === null || v.pk_done_at === undefined) return '';
  return `폰클 넣음 · ${v.pk_done_by ?? ''} · ${fmtKst(v.pk_done_at)}`;
}

/**
 * '폰클 넣음'을 찍은 뒤에 다시 확인한 묶음이면 알림 글, 아니면 ''. 되돌리기([빼기 취소] · [확인 취소]) 뒤 다시 [확인]해도
 * 예전 표시는 그대로라, 이번 폰을 폰클에 따로 넣으라고 알려요(최종 점검 SRVOFFICE-2). 시험 묶음은 폰클에 넣지 않아서 ''예요.
 */
export function pkAgainText(v) {
  if ((v.flags || []).includes('test')) return '';
  if (v.state !== 'confirmed' || !v.pk_done_at || !v.confirmed || !(v.confirmed.at > v.pk_done_at)) return '';
  return '폰클에 넣은 뒤에 다시 확인한 묶음이에요. 이번에 확인한 폰만 폰클에 따로 넣거나 고쳐 주세요(대량입고 파일에는 이 묶음의 폰이 다 들어 있어요). '
    + '다 했으면 [표시 지우기] 뒤 [폰클에 넣었어요]를 다시 눌러 주세요';
}

/** [최근 확인] 목록의 폰클 칸: 시험 묶음은 폰클에 넣지 않으니 '시험'(점검 MFLOWSTOCK-7), 아니면 '넣음' · '안 넣음'. */
export function pkCellText(b) {
  if ((b.flags || []).includes('test')) return '시험';
  return b.pk_done_at === null || b.pk_done_at === undefined ? '안 넣음' : '넣음';
}

/**
 * 대량입고 파일과 [모두 폰클에 넣었어요]에 넣을 묶음 → {ids, note}. 시험 묶음(표시 'test')은 빼요:
 * 줄은 '시험' 표시와 함께 목록에 남고, 폰클에 올릴 파일과 넣음 표시에는 들어가지 않아요. note는 뺀 수 알림('' = 없음).
 */
export function pkListPick(rows) {
  const ids = [];
  let test = 0;
  for (const b of rows || []) {
    if ((b.flags || []).includes('test')) test += 1;
    else ids.push(b.batch_id);
  }
  return { ids, note: test ? `시험 묶음 ${test}개는 파일과 폰클 넣음 표시에서 빼요` : '' };
}

const DAY_MS = 86_400_000;
const KST_MS = 9 * 3600 * 1000;
const pad2 = n => String(n).padStart(2, '0');

/** 1970-01-01(한국 날짜)부터 센 날 수. */
const kstDay = ms => Math.floor((ms + KST_MS) / DAY_MS);

/** 날 수 → 'YYYY-MM-DD'. */
function dayText(day) {
  const d = new Date(day * DAY_MS);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

/** 최근 확인의 날짜 단추 → {from, to}(한국 날짜): today · yesterday · week(이번 주 월요일부터 오늘), 그 밖(recent)은 null. */
export function rangeDates(range, nowMs) {
  const today = kstDay(nowMs);
  switch (range) {
    case 'today': return { from: dayText(today), to: dayText(today) };
    case 'yesterday': return { from: dayText(today - 1), to: dayText(today - 1) };
    case 'week': {
      const monday = today - ((today + 3) % 7); // 1970-01-01은 목요일이라 +3이면 월요일이 0이에요.
      return { from: dayText(monday), to: dayText(today) };
    }
    default: return null;
  }
}

/** 날짜 칸에서 고를 수 있는 가장 앞 날(오늘 − 92일, 서버 RECENT_MAX_DAYS와 같아요). */
export function minDate(nowMs) {
  return dayText(kstDay(nowMs) - 92);
}

/** 못 찾은 번호가 7자리보다 짧은 숫자뿐이면 true: 엑셀을 거치며 앞의 0이 빠진 갤럭시 번호일 수 있어요(최종 점검 PCSTOCK-7). */
export function lostZero(number) {
  return /^\d{1,6}$/.test(String(number));
}

/** 입고가 [넣기] 답({updated, skipped})에서, 그 사이 동료가 모델을 고쳐 넣지 않은 폰 수(최종 점검 RACE-2). */
export function costChanged(answer) {
  return (answer.skipped || []).filter(s => s.why === 'changed').length;
}

/** 입고가 [넣기] 뒤의 글. next는 모델이 바뀐 폰이 있을 때 이어서 할 일이에요(화면마다 달라요). */
export function costDoneText(answer, next) {
  const changed = costChanged(answer);
  const skipped = (answer.skipped || []).length - changed;
  return `${answer.updated}대에 넣었어요${skipped ? ` · 건너뜀 ${skipped}대` : ''}`
    + (changed ? ` · 모델이 바뀐 ${changed}대는 넣지 않았어요. ${next}` : '');
}

/** 원가 대기 무리를 거래처·입고일·모델로 합쳐요(처음 나온 차례). 열쇠는 'supplier_id|in_date|model_id', 없는 값은 '-'. */
export function mergeCostGroups(groups) {
  const out = [];
  const at = new Map();
  for (const g of groups || []) {
    const key = [g.supplier ? g.supplier.supplier_id : '-', g.in_date, g.model ? g.model.model_id : '-'].join('|');
    if (!at.has(key)) {
      at.set(key, out.length);
      out.push({ key, supplier: g.supplier || null, in_date: g.in_date, model: g.model || null, units: [], batch_ids: [] });
    }
    const m = out[at.get(key)];
    m.units.push(...g.units);
    if (!m.batch_ids.includes(g.batch_id)) m.batch_ids.push(g.batch_id);
  }
  return out;
}
