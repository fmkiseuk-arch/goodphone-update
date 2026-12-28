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
    // 추가판매를 적으면 그 월 요금 칸(이 묶음 안)이 보이게 열어요(전체 점검 2차 CONSULT-16).
    case '유선 변경 시': return ['chInet', 'chTv', 'chTv2', 'chComb'].some(k => changed(s[k])) || !!s.chWx || !!String(s.wx || '').trim();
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

/**
 * 용량 단추로 같은 기종의 다른 용량을 골라요(전체 점검 CONSULT-6). 단말 검색(`apply('devq')`)은 요금제 · 보험 ·
 * 추가지원금을 기본값으로 되돌리지만, 용량만 바꿀 때는 손으로 고른 요금제(그 용량에도 있을 때) · 보험(목록에 있을 때) ·
 * 손으로 넣은 추가지원금 · 제휴카드 카드가(새 출고가 안일 때, 카드가는 설치 전 점검 PCCONSULT-7)를 그대로 둬요. 자동이던
 * 칸은 자동 그대로예요. 해지 체크 · 해지일은 단말 검색이 기본 보험을 거치며 지우니, 끝에 이름이 그대로인 줄만 되살려요
 * (설치 전 점검 PCCONSULT-9). `apply`처럼 `{ S, say }`.
 */
export function capSwitch(D, S, v) {
  const was = {
    devc: S.devc, plan: S.plan, planAuto: S.planAuto, ins: S.ins, insAuto: S.insAuto, ext: +S.ext || 0, extMan: S.extMan,
    cardAmt: +S.cardAmt || 0, cardAuto: S.cardAuto,
    chOff: S.chOff || [], chOffD: { ...S.chOffD }, off: { a1: S.a1, a2: S.a2, a3: S.a3, ins: S.ins },
  };
  const r = calc.apply(D, S, 'devq', v);
  const C = D.car && D.car[S.car];
  const dev = C && Array.isArray(C.list) ? C.list.find(d => d.code === S.devc) : null;
  if (!dev || S.devc === was.devc) return r;
  if (!was.planAuto && calc.avail(D, S, dev).some(x => x.p[0] === was.plan)) {
    S.plan = was.plan;
    S.planAuto = false;
  }
  if (!was.insAuto && (!was.ins || calc.insList(D, S).some(x => x.n === was.ins))) {
    S.ins = was.ins;
    S.insAuto = false;
  }
  if (was.extMan && !S.extOff && was.ext <= (+dev.price || 0)) {
    S.ext = was.ext;
    S.extMan = true;
    S.extAuto = false;
  }
  if (S.card === '제휴카드' && !was.cardAuto && was.cardAmt <= (+dev.price || 0)) {
    S.cardAmt = was.cardAmt;
    S.cardAuto = false;
  }
  const same = k => S[k] === was.off[k];
  S.chOff = was.chOff.filter(same);
  S.chOffD = Object.fromEntries(Object.entries(was.chOffD).filter(([k]) => same(k)));
  return r;
}

// ---------- 색상 (단말이 바뀐 뒤) ----------

/**
 * 단말이 바뀐 뒤의 색상 칸(전체 점검 CONSULT-1): 새 단말의 색상 목록 `[[이름, 그림]…]`에 그 이름이 있으면 그대로,
 * 없거나 목록을 아직 모르면 빈 글이에요(앞 단말의 색 이름이 접수 · 견적서에 실리지 않게).
 */
export function colorKeep(colors, name) {
  const v = String(name == null ? '' : name).trim();
  return v && Array.isArray(colors) && colors.some(x => Array.isArray(x) && x[0] === v) ? v : '';
}

// ---------- 부가3: 목록에서만 골라요 ----------

const a3Nz = s => String(s == null ? '' : s).toLowerCase().replace(/\s/g, '');

/**
 * 부가3으로 고를 수 있는 전체 목록 `[[이름, '부가N · X원']…]`(모바일 · 세컨만). 계산 파일 `choices().a3`와 같은 글 ·
 * 같은 차례인데 150줄에서 끊지 않아요(뒤쪽 이름도 찾고 고를 수 있게).
 */
export function a3All(D, S) {
  if (!D || !S || (S.mode !== 'm' && S.mode !== 's')) return [];
  return calc.addRows(D, S).slice()
    .sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'ko') || String(a[2]).localeCompare(String(b[2]), 'ko'))
    .map(x => [String(x[2]), `${x[1]} · ${calc.won(x[3])}원`]);
}

/**
 * 부가3 칸에 친 글이 목록 이름과 같으면(띄어쓰기 · 대소문자는 봐줘요) 그 목록 이름, 아니면 빈 글이에요
 * (전체 점검 CONSULT-2 · CALC-1 · PAPER-3: 찾으려고 친 글이 0원짜리 부가로 남지 않게).
 */
export function a3Pick(list, text) {
  const t = String(text == null ? '' : text).trim();
  const n = a3Nz(t);
  if (!n || !Array.isArray(list)) return '';
  const hit = list.find(x => Array.isArray(x) && String(x[0]) === t) || list.find(x => Array.isArray(x) && a3Nz(x[0]) === n);
  return hit ? String(hit[0]) : '';
}

/** 부가3 칸 아래 목록 줄 `[{ v, t, s }]`: 이름과 '부가N · X원' 글 그대로(전체 점검 CALC-2). `q`는 이름 · 글에서 찾아요. */
export function a3Items(list, q) {
  const n = a3Nz(q);
  return (Array.isArray(list) ? list : [])
    .filter(x => Array.isArray(x) && (!n || a3Nz(x[0]).includes(n) || a3Nz(x[1]).includes(n)))
    .map(x => ({ v: String(x[0]), t: String(x[0]), s: String(x[1] == null ? '' : x[1]) }));
}

/** 내역의 부가3 줄 이름: 목록에 없는 이름(옛 견적 · 즐겨찾기에서 온 것)은 요금을 몰라 0원이라고 알려요(전체 점검 CALC-1). */
export function a3Label(list, name) {
  const known = Array.isArray(list) && list.some(x => Array.isArray(x) && String(x[0]) === String(name));
  return `부가3 · ${name}${known ? '' : ' (목록에 없음 · 0원)'}`;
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
 * 저장한 날이 오늘이 아니면(`sameDay`가 거짓) 그때 고른 변경일 · 해지일은 비워요: 날짜는 그날 기준이라, 며칠 뒤에
 * 그대로 쓰면 종이의 유지기간이 그만큼 짧게 찍혀요(전체 점검 PAPER-1). 고른 요금제 · 해지 체크는 그대로예요.
 */
export function recentState(D, o, sameDay = false) {
  const S = Object.assign(calc.newState(), JSON.parse(JSON.stringify(o || {})),
    { planAuto: false, insAuto: false, addAuto: false, combAuto: false });
  if (!sameDay) Object.assign(S, { chPlanD: '', chPlanD2: '', chOffD: {}, chWdI: '', chWdT: '', chWdT2: '', chWdX: '', chWdC: '' });
  return calc.settle(D, S);
}

/** 두 때(ms)가 한국 날짜로 같은 날인지: 최근 견적을 그날 다시 부르는지 볼 때 써요. 숫자가 아니면 아니라고 봐요(던지지 않아요). */
export function sameKstDay(aMs, bMs) {
  if (typeof aMs !== 'number' || typeof bMs !== 'number' || !Number.isFinite(aMs) || !Number.isFinite(bMs)) return false;
  const day = ms => Math.floor((ms + 9 * 3_600_000) / 86_400_000);
  return day(aMs) === day(bMs);
}

/**
 * 판매구분을 바꿔요(전체 점검 2차 CONSULT-7). 판매구분을 바꾸면 요금제 · 보험 · 부가 · 색상(세컨은 단말도)이 기본값으로
 * 돌아가요. 잘못 눌렀다가 바로 앞 판매구분으로 돌아오면 누르기 전 상담을 그대로 되살려요(한 걸음만).
 * `mem`은 바로 앞 걸음의 기억 `{ mode, snap }`(없으면 null)이에요. 화면은 판매구분이 아닌 칸이 바뀌거나 새 상담 ·
 * 이어서 · 불러오기처럼 상담이 바뀌면 기억을 버리고 null을 넘겨요.
 * → `{ S, say, mem, back }`: `back`이 참이면 되살린 것이에요(`S`는 기억의 복사본). 아니면 `apply('sk')` 그대로이고
 * `mem`에 이번 걸음(바꾸기 전 판매구분 · 칸 값)을 담아 줘요.
 */
export function skSwitch(D, S, mem, mode) {
  if (isObj(mem) && isObj(mem.snap) && mem.mode === mode && mem.snap.mode === mode && S.mode !== mode) {
    return { S: snapOf(mem.snap), say: '', mem: null, back: true };
  }
  const was = S.mode;
  const snap = snapOf(S);
  const r = calc.apply(D, S, 'sk', mode);
  return { S: r.S, say: r.say, mem: was === mode ? null : { mode: was, snap }, back: false };
}

/**
 * 즐겨찾기 불러오기(전체 점검 CONSULT-4): 쓰던 상담 위가 아니라 새 상담에 상품 칸만 얹어요. 앞 손님의 선납 ·
 * 추가지원금(끔 · 손으로 넣은 값) · 결합 · 변경 계획 · 색상이 섞이지 않게요. 연계 모바일 값(`mob` · `mobFee`)만
 * 이어 가고, 유선 즐겨찾기면 색상 칸에 연계 모델명을 둬요. 받은 `S` · `o`는 고치지 않아요.
 * 세컨 상담에서 세컨 즐겨찾기를 부르면 '모단말 요금제'(`pbenefit`, [이어서 세컨 상담]이 채운 연계 값)도 이어 가요.
 */
export function favState(D, S, o) {
  const mob = (S && S.mob) || '';
  const pbenefit = o && o.mode === 's' && S && S.mode === 's' ? String(S.pbenefit || '') : '';
  const base = Object.assign(calc.newState(), { mob, mobFee: (S && S.mobFee) || 0, color: o && o.mode === 'w' ? mob : '', pbenefit });
  return calc.favApply(D, base, JSON.parse(JSON.stringify(o || {})));
}

/**
 * 손으로 넣은 추가지원금이 다 들어가지 않았으면 칸 아래 안내 글, 아니면 빈 글(전체 점검 CALC-3). 계산(`quote`)은
 * '출고가 − 공시지원금'까지만 넣어요. 친 값은 그대로 남아서 선택약정으로 바꾸면 다 들어가요. 꺼 둔 추가지원금은 빈 글.
 */
export function extCut(S, Q) {
  if (!S || !Q || !Q.cur || S.mode === 'w' || S.mode === 'x' || S.extOff) return '';
  const typed = +S.ext || 0;
  if (!(typed > Q.cur.ext)) return '';
  return `추가지원금은 출고가${S.dc === '공시' ? ' − 공시지원금' : ''} ${wonText(Q.cur.ext)}원까지만 들어가요`;
}

/**
 * 공시지원금을 손으로 고쳤는지(전체 점검 CONSULT-15 · CALC-5): 자료 값과 다르게 고쳤으면 `{ auto, now }`(자료 값 ·
 * 고친 값), 아니면 null. `Q`는 모바일 · 세컨 `quote`예요.
 */
export function supEdit(S, Q) {
  if (!S || !Q || !Q.dev || S.mode === 'w' || S.mode === 'x' || !calc.supOk(S)) return null;
  const auto = calc.sup(Q.dev, Q.pi, S.typ) || 0;
  const now = +S.supOv || 0;
  return now === auto ? null : { auto, now };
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
  const lines = [verdict, `${p.k} ${wonText(p.v)}원`];
  // 할부면 선납은 오늘 현금으로 내는 돈이에요. 할부원금만 보면 낼 돈이 그만큼 적어 보여서 같이 알려요(설치 전 점검 PCCONSULT-8).
  if (Q.n > 0 && Q.sel.cash > 0) lines.push(`선납 현금 ${wonText(Q.sel.cash)}원`);
  // 제휴카드로 내는 기기값은 현금가 · 할부원금에서 빠져 0원으로 보여요. 손님이 공짜 폰으로 읽지 않게 카드 몫을 알려요(전체 점검 CALC-4).
  if (Q.sel.card > 0) lines.push(`제휴카드 할부 ${wonText(Q.sel.card)}원 (카드사 24개월 · 월 약 ${wonText(Q.cardM)}원)`);
  return {
    title: Q.dev.name,
    sub: `${Q.carName} ${Q.typ} · ${Q.pl[1]} · ${side}`,
    label: '월 납부',
    big: cur.total,
    lines,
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
