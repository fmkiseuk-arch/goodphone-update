// 상담 덧 규칙(화면 U2, 설계 5-3): 카드 차례·접는 묶음, 누름 단추, 용량 단추, 목록 키보드, 기기값 글, 오늘 자료 아님,
// 최근 견적·[담기] 목록, [손님 보기] 글. 계산은 sales-calc.js가 하고 여기는 그 결과를 고르고 글로 만들기만 해요.
// 순수 파일이라 앱이 같은 바이트로 써요(U4): PC 쪽에서만 고치고 inventory/scripts/sync-sales-calc.sh로 옮겨요.
// 화면·저장소·지금 시각을 쓰지 않아요(저장소 읽기·쓰기와 지금 시각은 화면 파일이 넘겨요). 받은 값은 고치지 않아요.
import * as calc from './sales-calc.js';
import { wonText, todayKst, asofText } from './sales-text.js';

// ---------- 카드 판 ----------

/** 입력 카드 차례(설계 5-3): 개통 정보 · 단말 · 요금제·부가 · 할인·결제, 그 아래 유선·카드·결합·변경. */
export const CARD_ORDER = ['판매 정보', '단말', '요금제·혜택·부가', '단말 대금', '유선 상품', '카드', '결합할인',
  '요금제 변경 시', '부가서비스 변경', '유선 변경 시'];

/** 카드 머리 글(없으면 묶음 이름 그대로). */
export const CARD_TITLE = { '판매 정보': '개통 정보', '요금제·혜택·부가': '요금제·부가', '단말 대금': '할인·결제' };

/** 쓰지 않으면 접혀 있는 묶음. */
export const FOLD = ['카드', '결합할인', '요금제 변경 시', '부가서비스 변경', '유선 변경 시'];

const changed = v => v !== undefined && v !== null && v !== '-';

/** 그 묶음에 고른 값이 있는지(접는 묶음만 따져요, 나머지는 늘 참). */
export function groupUsed(g, S) {
  const s = S || {};
  switch (g) {
    case '카드': return !!s.card && s.card !== '없음';
    case '결합할인': return !!s.csComb;
    case '요금제 변경 시': return !!s.chPlan;
    case '부가서비스 변경': return Array.isArray(s.chOff) && s.chOff.length > 0;
    case '유선 변경 시': return ['chInet', 'chTv', 'chTv2', 'chComb'].some(k => changed(s[k])) || !!s.chWx;
    default: return true;
  }
}

// ---------- 누름 단추 · 목록 키보드 ----------

/** 누름 단추 묶음으로 보이는 고르기 칸. */
export const SEG_IDS = ['sk', 'car', 'wcar', 'typ', 'dcT', 'dcM', 'pay', 'mons'];
/** 단추로 보일 항목 수의 끝(넘으면 고르기 칸 그대로). */
export const SEG_MAX = 5;

/** 그 칸을 누름 단추로 보일지: 정한 칸이고 항목이 2~5개. */
export function segOk(id, opts) {
  return SEG_IDS.includes(id) && Array.isArray(opts) && opts.length >= 2 && opts.length <= SEG_MAX;
}

/** 목록에서 ↓·↑로 옮긴 줄 번호(끝에서 처음으로 돌아요). 다른 키는 그대로, 빈 목록은 -1. */
export function listStep(i, n, key) {
  if (!(n > 0)) return -1;
  if (key === 'ArrowDown') return i < 0 || i >= n - 1 ? 0 : i + 1;
  if (key === 'ArrowUp') return i <= 0 || i >= n ? n - 1 : i - 1;
  return i < n ? i : -1;
}

// ---------- 용량 단추 ----------

/** 용량 글 → GB 수(TB는 ×1024). 모르면 맨 끝(Infinity). */
export function capBytes(cap) {
  const m = /^(\d+(?:\.\d+)?)\s*(GB|TB)$/i.exec(String(cap || '').trim());
  if (!m) return Infinity;
  return Number(m[1]) * (m[2].toUpperCase() === 'TB' ? 1024 : 1);
}

/**
 * 같은 기종(펫네임 기본 이름 `fam`)의 다른 용량 단말 → 용량 차례 `[{ code, cap, v, on }]`. `v`는 단말 칸 글
 * (`devLabel`, `apply('devq', v)`로 그 단말을 골라요). 같은 용량이 둘이면 지금 단말을 남겨요. 하나뿐이면 [].
 */
export function capSiblings(list, dev) {
  if (!dev || !Array.isArray(list)) return [];
  const byCap = new Map();
  for (const d of list) {
    if (!d || d.fam !== dev.fam) continue;
    const k = String(d.cap || '');
    if (!byCap.has(k) || d.code === dev.code) byCap.set(k, d);
  }
  if (byCap.size < 2) return [];
  return [...byCap.values()]
    .sort((a, b) => capBytes(a.cap) - capBytes(b.cap) || String(a.code).localeCompare(String(b.code)))
    .map(d => ({ code: d.code, cap: d.cap || calc.shortPet(d.name), v: calc.devLabel(d), on: d.code === dev.code }));
}

/** 지금 상담(모바일·세컨)의 용량 단추. 단말이 없거나 유선이면 []. */
export function capsFor(D, S) {
  if (!D || !S || S.mode === 'w' || S.mode === 'x') return [];
  const C = D.car && D.car[S.car];
  if (!C || !Array.isArray(C.list)) return [];
  const grp = calc.GRP[S.mode] || calc.GRP.m;
  const list = C.list.filter(d => grp.includes(d.grp));
  return capSiblings(list, list.find(d => d.code === S.devc));
}

// ---------- 기기값 글 · 오늘 자료 아님 ----------

/** 견적 한 쪽(`calc`의 A·B·sel)의 기기값: 현금(n=0)이면 현금가, 할부면 할부원금. */
export function payShow(x, n) {
  const o = x || {};
  return +n ? { k: '할부원금', v: o.P || 0 } : { k: '현금가', v: o.cash || 0 };
}

/** 3사 비교 줄의 기기값 칸: 지금 고른 쪽(공시/선약)의 할부원금, 현금이면 현금가. */
export function cmpDevice(row, S) {
  const a = (S && S.dc) === '공시';
  const r = row || {};
  return +(S && S.mon)
    ? { k: '할부원금', v: (a ? r.PA : r.PB) || 0 }
    : { k: '현금가', v: (a ? r.cashA : r.cashB) || 0 };
}

/** 자료 기준 날짜가 한국 오늘이 아니면 노란 줄 글, 오늘이면 빈 글. */
export function staleText(D, nowMs) {
  const v = D && D.v ? String(D.v) : '';
  if (!/^\d{4}-\d{2}-\d{2}/.test(v)) return '';
  if (v.slice(0, 10) === todayKst(nowMs)) return '';
  return `오늘 자료가 아니에요 (${asofText(D).line})`;
}

// ---------- 최근 견적 ----------

/** 상담 칸 값 복사(손님 정보는 상담 칸에 없어요). */
export function snapOf(S) {
  return JSON.parse(JSON.stringify(S || {}));
}

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);

/** 저장된 최근 견적 목록 다듬기: 모양이 맞는 `{ o, label, total, at }`만, 깨진 값이면 []. */
export function recentClean(v) {
  if (!Array.isArray(v)) return [];
  return v.filter(x => isObj(x) && isObj(x.o) && typeof x.label === 'string'
    && Number.isFinite(x.total) && Number.isFinite(x.at));
}

/** 같은 견적인지 볼 글: 자동 표시 넷은 빼요(불러오면 모두 꺼지므로, 같은 견적이 두 줄이 되지 않게 — 전체 점검 S1-4). */
const recentSig = o => JSON.stringify({ ...(o || {}), planAuto: false, insAuto: false, addAuto: false, combAuto: false });

/** 맨 위에 넣어요. 같은 칸 값이 있으면 그것을 빼고(옮기기), `max`개까지. */
export function recentPut(list, item, max = 10) {
  const sig = recentSig(item.o);
  return [item, ...recentClean(list).filter(x => recentSig(x.o) !== sig)].slice(0, max);
}

/** 저장 때 월 납부와 지금이 다르면 '그때 ○원 → 지금 ○원'. */
export function recentDiff(saved, now) {
  return saved === now ? '' : `그때 ${wonText(saved)}원 → 지금 ${wonText(now)}원`;
}

/**
 * 칸 값으로 상담을 다시 맞춰요(오늘 자료로 계산). 고른 요금제·보험·부가·결합은 자동 기본값으로 바뀌지 않게 두고,
 * 추가지원금·카드가의 자동/고침은 그때 그대로예요. 그때 단말이 없으면 `settle`이 비워 견적이 없어요.
 */
export function recentState(D, o) {
  const S = Object.assign(calc.newState(), JSON.parse(JSON.stringify(o || {})),
    { planAuto: false, insAuto: false, addAuto: false, combAuto: false });
  return calc.settle(D, S);
}

// ---------- [담기] 묶음 ----------

/** 저장된 묶음 다듬기: `{ id, label, total, text }`만. */
export function cartClean(v) {
  if (!Array.isArray(v)) return [];
  return v.filter(x => isObj(x) && typeof x.id === 'string' && typeof x.label === 'string'
    && Number.isFinite(x.total) && typeof x.text === 'string');
}

/** 끝에 담아요. 꽉 찼으면(`max`줄) null. */
export function cartAdd(list, line, max = 20) {
  const L = cartClean(list);
  if (L.length >= max) return null;
  return [...L, line];
}

export function cartDrop(list, id) {
  return cartClean(list).filter(x => x.id !== id);
}

/** 담은 견적의 월 납부 합. */
export function cartTotal(list) {
  return cartClean(list).reduce((a, x) => a + x.total, 0);
}

/** [한 번에 복사] 글: 견적 글들을 빈 줄 하나로 이어요. */
export function cartText(list) {
  return cartClean(list).map(x => x.text).join('\n\n');
}

// ---------- [손님 보기] ----------

/** 큰 글씨 화면의 글: 제목 · 작은 글 · 이름표 · 큰 금액 · 줄들. `Q`는 모바일·세컨 `quote` 또는 유선 `quoteWired`. */
export function showView(S, Q) {
  const cur = Q.cur;
  if (S.mode === 'w') {
    return {
      title: `${cur.car} 유선 · ${S.wtyp}`,
      sub: Q.items.map(x => x.name).join(' + '),
      label: '월 요금',
      big: cur.total,
      lines: [`설치비 ${wonText(Q.inst)}원`],
    };
  }
  const side = S.dc === '공시' ? '공시지원금' : '선택약정';
  const verdict = Q.bw === '비슷'
    ? `두 방식이 거의 같아요 (${Q.H}개월 기준)`
    : `${Q.bw === '공시' ? '공시지원금' : '선택약정'}이 ${wonText(Q.diff)}원 유리해요 (${Q.H}개월 기준)`;
  const p = payShow(Q.sel, Q.n);
  return {
    title: Q.dev.name,
    sub: `${Q.carName} ${Q.typ} · ${Q.pl[1]} · ${side}`,
    label: '월 납부',
    big: cur.total,
    lines: [verdict, `${p.k} ${wonText(p.v)}원`],
  };
}

/**
 * 고르기 칸 묶음(사장님 기본 검사: 카드 종류를 카드사별로): 목록 [[값, 글]…]과 같은 차례의 묶음 이름 → [{label, items}…].
 * 묶음 이름이 없거나 길이가 다르거나 한 가지뿐이면 묶지 않아요({label: null}). 이어진 같은 이름끼리 한 묶음이에요.
 */
export function optGroups(list, groups) {
  const L = Array.isArray(list) ? list : [];
  if (!Array.isArray(groups) || groups.length !== L.length || new Set(groups).size < 2) return [{ label: null, items: L }];
  const out = [];
  L.forEach((x, i) => {
    const last = out[out.length - 1];
    if (last && last.label === groups[i]) last.items.push(x);
    else out.push({ label: groups[i], items: [x] });
  });
  return out;
}
