// 판매 ④ [상담] 단가표 칸(설계 5-5): 계산 칸 아래. 판 · 지역 · 고른 줄 · 부가 체크 · 공통 조건 체크를 칸 안에 두고
// 상담이 바뀌면 다시 그려요. 모바일 견적이 있을 때만 보여요(세컨 · 유선 · 기타 · 단말 고르기 전은 숨김). 처음 받은 판을 지키고, 새 판은 알림 줄만 보여요
// ([새로 보기]를 누르거나 새 상담일 때 바꿔요). 설정(추가 조건 · 공통 조건)은 늘 가장 새것을 써요(서버가 접수 때 지금
// 설정으로 다시 계산해요). DOM은 h로만 만들고, 서버 글은 모두 글자로만 넣어요.
// 앱(ui/inv)도 같은 바이트로 써요(계획 C): 그래서 둘이 같이 가진 h만 쓰고(PC h의 on 속성 · clear 함수 없이
// addEventListener · replaceChildren), 받기는 각자의 price-data.js(loadPrice)가 해요.
import { h } from './dom.js';
import { loadPrice } from './price-data.js';
import {
  REGIONS, typOf, rowsFor, allDevs, pickRow, addonInit, condsFor, regionOf, quote, readReq, manText, signMan, paidWarn,
} from './price-calc.js';

export const PB_MSG = Object.freeze({
  LOADING: '단가표를 받는 중이에요…',
  NO_TABLE: '단가표가 아직 없어요',
  DOWN: '단가표를 받지 못했어요',
  NEW: '새 단가표가 있어요',
  NO_NEW: '단가표에 신규 가격이 없어요',
  NO_TYP: '이 유형은 단가표를 쓰지 않아요',
});
const TYP_NAME = Object.freeze({ 이동: '번호이동', 기변: '기기변경', 신규: '신규' });
const own = (o, k) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
const comma = n => String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** 판 저장 때 글(KST): `12월 18일 저장`. */
export function savedText(at) {
  const d = new Date(Number(at) + 9 * 3_600_000);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 저장`;
}

/** 판을 저장한 날부터 지금까지 지난 날 수(한국 달력 날). 오늘 저장한 판 · 이상한 값 · 이 기계 시계가 뒤로 가 있으면 0. */
export function tableDays(at, nowMs) {
  const day = ms => Math.floor((Number(ms) + 9 * 3_600_000) / 86_400_000);
  const n = day(nowMs) - day(at);
  return n > 0 ? n : 0;
}

/** 오늘 올린 판이 아닐 때 칸에 보일 한 줄(경고만), 오늘 판이면 빈 글. */
export function oldText(at, nowMs) {
  return tableDays(at, nowMs) >= 1 ? `오늘 올린 단가표가 아니에요 · ${savedText(at)}` : '';
}

/** 금액 대신 보일 까닭(계산의 why). */
export function whyText(why, typ) {
  if (why === '없음') return '단가표에 재고없음으로 적혀 있어요';
  if (why === '문의') return '단가표에 문의로 적혀 있어요';
  if (why === '가격 없음') return typ === 'new' ? PB_MSG.NO_NEW : '단가표에 이 가격이 없어요';
  return String(why || '');
}

/** 받을 금액: 만 글 + 음수면 돌려줄 금액 글. */
export function totalText(total) {
  return { value: manText(total), back: total < 0 ? `손님에게 돌려줄 금액 ${comma(total)}원` : '' };
}

/**
 * 상담 입력이 바뀐 뒤 칸 상태 {key, region, row, rowHand, joined, joinHand, init, conds}. 단말 · 통신사 · 유형(key)이 바뀌면
 * 줄 · 부가 · 조건을 처음 값으로 되돌려요. 지역이 바뀌면 줄 · 부가만. 손으로 고른 줄 · 체크는 요금제 · 상담 부가가 바뀌어도
 * 그대로예요(그 줄이 사라지면 다시 골라요). 손으로 체크한 뒤에도 상담에서 고르거나 뺀 바로 그 부가는 따라가요(init = 상담 값으로
 * 정한 앞 체크, 설치 전 점검 PCCONSULT-5).
 */
export function stateFor(prev, input, region, rows, addons) {
  const key = [input.car, input.typ, input.dev.name, input.dev.cap || ''].join('|');
  const s = prev && prev.key === key
    ? { ...prev, joined: { ...prev.joined }, conds: [...prev.conds] }
    : { key, region, row: null, rowHand: false, joined: {}, joinHand: false, conds: [] };
  if (s.region !== region) {
    s.region = region;
    s.rowHand = false;
    s.joinHand = false;
  }
  if (!s.rowHand || !rows.some(r => r.row === s.row)) {
    const p = pickRow(rows, input.planFee);
    s.row = p ? p.row : null;
    s.rowHand = false;
  }
  const init = addonInit(addons, input.car, input.consultAdds, input.hasIns);
  if (!s.joinHand) s.joined = { ...init };
  else for (const n of Object.keys(init)) if (s.init && s.init[n] !== init[n]) s.joined[n] = init[n];
  s.init = init;
  return s;
}

/** 칸 상태 → 접수에 보낼 고른 값(서버 `PriceReq` 모양). 못 만들면 null. */
export function reqOf(st, tableId, input, addons) {
  if (!st || !input) return null;
  const typ = typOf(input.typ);
  if (!typ || !st.row || !st.region) return null;
  const unjoined = [...new Set((addons || []).filter(a => a.car === input.car && !st.joined[a.name]).map(a => a.name))];
  return readReq({
    table_id: tableId, region: st.region, car: input.car, typ, row: st.row, unjoined, conds: [...st.conds],
    plan_fee: Math.round(Number(input.planFee) || 0),
  });
}

/**
 * 칸의 알림 줄(경고만, 막지 않아요): 상담 요금제 · 부가와 칸에서 고른 것이 어긋날 때. row = 고른 줄(rows 가운데 하나).
 * ① 맞는 조건이 없어 맨 위 줄을 저절로 골랐을 때 ② 상담 요금제가 고른 조건 요금제보다 낮을 때(조건 월정액을 알 때만. 이름과 블록
 * 머리의 월정액이 다른 줄(alt)에서 한쪽만 낮으면 어느 쪽이 맞는지 몰라 두 금액을 적힌 대로 알려요) ③ 상담에 없는 부가(addonInit이
 * 가입으로 보지 않는 부가)를 가입으로 체크했을 때. → 글 목록(없으면 []).
 */
export function boxNotes(input, row, rows, st, addons) {
  if (!input || !row || !st) return [];
  const out = [];
  const fee = Math.round(Number(input.planFee) || 0);
  if (!st.rowHand && (rows || []).length > 1 && !rows.some(r => r.fee === input.planFee || r.alt === input.planFee)) {
    out.push('요금제에 맞는 조건이 없어 맨 위 조건을 보여요. 조건을 확인해 주세요');
  }
  const under = v => typeof v === 'number' && fee < v;
  if (typeof row.alt === 'number' && under(row.fee) !== under(row.alt)) {
    out.push(`고른 단가표 줄은 이름에 월 ${comma(row.fee)}원, 조건에 월 ${comma(row.alt)}원으로 적혀 있어요. 상담 요금제에 맞는지 확인해 주세요`);
  } else if (under(row.fee)) {
    out.push(`상담 요금제(월 ${comma(fee)}원)가 조건 요금제(월 ${comma(row.fee)}원)보다 낮아요`);
  }
  const init = addonInit(addons, input.car, input.consultAdds, input.hasIns);
  const more = Object.keys(init).filter(n => !init[n] && st.joined && st.joined[n]);
  if (more.length) out.push(`상담에 없는 부가를 가입으로 체크했어요: ${more.join(' · ')}`);
  return out;
}

// ---- 접수(설계 5-6) ----
const TYP_LONG = Object.freeze({ mnp: '번호이동', chg: '기기변경', new: '신규' });
const SHORT_WHY = Object.freeze({ 없음: '재고없음', 문의: '문의' });
const SUM_KEY = '단가표 기준 받을 금액';

/** 받을 금액 한 줄: `-5만(손님에게 돌려줄 금액 50,000원)` · `13만` · 금액이 없으면 `금액 없음(재고없음)`. */
function amountText(q) {
  if (q.total === null || q.total === undefined) {
    const w = SHORT_WHY[q.why] || (q.typ === 'new' ? '신규 가격 없음' : '가격 없음');
    return `금액 없음(${w})`;
  }
  const t = totalText(q.total);
  return t.back ? `${t.value}(${t.back})` : t.value;
}

/** 받은 돈 = 현금 + 이체 + 추입(보낼 몸의 숫자). */
export function paidOf(deal) {
  if (!deal || typeof deal !== 'object') return 0;
  return ['cash_in', 'transfer', 'extra_in'].reduce((n, k) => n + (Number.isFinite(deal[k]) ? deal[k] : 0), 0);
}

/** 접수 매장의 지역: 개통실이 매장을 골랐으면 설정의 그 매장 지역(없으면 서울), 아니면 오늘 매장 지역(없으면 null). */
export function storeRegionOf(conf, myRegion, placeId) {
  if (placeId !== null && placeId !== undefined && placeId !== '') {
    const m = conf && conf.store_region;
    const k = String(placeId);
    return own(m, k) ? String(m[k]) : '서울';
  }
  return myRegion || null;
}

/**
 * 마지막 확인 한 장의 단가표 줄(설계 5-6). s = 칸의 {q, notes}(계산됨) 또는 {why}(못 함), 칸이 없으면 null.
 * → {rows, warns}. 경고는 막지 않아요(지역 다름 · 받은 돈 다름 · 칸의 알림 줄 boxNotes).
 */
export function sumLines(s, storeRegion, paid) {
  if (!s) return { rows: [], warns: [] };
  if (!s.q) return { rows: [[SUM_KEY, `금액 없음(${s.why || '단가표로 계산하지 못했어요'})`]], warns: [] };
  const q = s.q;
  const warns = [];
  if (storeRegion && storeRegion !== 'off' && q.region !== storeRegion) warns.push(`매장 지역(${storeRegion})과 다른 시세표(${q.region})예요`);
  const pw = paidWarn(q.total, paid);
  if (pw) warns.push(pw);
  if (Array.isArray(s.notes)) warns.push(...s.notes);
  return { rows: [[SUM_KEY, amountText(q)]], warns };
}

/** 접수 상세 '단가표 기준' 줄(서버가 다시 계산해 남긴 값). fmtAt(ms) → 때 글. 값이 없거나 깨졌으면 []. */
export function priceFacts(p, fmtAt) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return [];
  const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);
  const add = a => (a === null || a === undefined ? '추가금 문의' : signMan(a));
  const rows = [
    ['단가표', `${fmtAt(Number(p.table_at))} 저장 판 · ${String(p.region || '')}`],
    ['기종', `${String(p.car || '')} ${TYP_LONG[p.typ] || String(p.typ || '')} · ${String(p.name || '')}`],
  ];
  if (p.cond) rows.push(['조건', String(p.cond)]);
  rows.push(['단가', p.base === null || p.base === undefined ? whyText(p.why, p.typ) : manText(p.base)]);
  const un = list(p.unjoined);
  rows.push(['안 든 부가', un.length ? un.map(u => `${String(u.name)} ${add(u.add)}`).join(' · ') : '없음']);
  const ex = list(p.extra);
  if (ex.length) rows.push(['추가 조건', ex.map(x => `${String(x.text)}${x.memo ? ` (${String(x.memo)})` : ''}`).join(' · ')]);
  const cs = list(p.conds);
  if (cs.length) rows.push(['공통 조건', cs.map(c => `${String(c.name)} ${c.add === null || c.add === undefined ? '(설정에 없는 조건)' : signMan(c.add)}`).join(' · ')]);
  rows.push(['요금제 월정액', `${comma(Number(p.plan_fee) || 0)}원`]);
  rows.push(['받을 금액', amountText(p)]);
  return rows;
}

const capRank = c => {
  const m = /^(\d+)(GB|TB)$/.exec(String(c || ''));
  return m ? Number(m[1]) * (m[2] === 'TB' ? 1024 : 1) : 0;
};

/** 상담 단말 → 칸의 dev {name, cap, minCap}. minCap은 같은 무리(fam)에 더 작은 용량 단말이 없을 때(용량이 없으면 참). */
export function devOf(dev, list) {
  const me = capRank(dev.cap);
  const smaller = !!me && (list || []).some(d => d.fam === dev.fam && d.code !== dev.code && capRank(d.cap) && capRank(d.cap) < me);
  return { name: String(dev.name || ''), cap: String(dev.cap || ''), minCap: !smaller };
}

/** 상담 상태 → 칸 입력. 모바일 견적이 있을 때만 다 채우고, 아니면 {mode}만(칸은 숨어요). */
export function boxInput(D, S, Q) {
  const mode = S ? String(S.mode || '') : '';
  if (mode !== 'm' || !Q || !Q.dev || !Q.pl) return { mode };
  const C = D && D.car && D.car[S.car];
  return {
    mode,
    car: Q.carName,
    typ: Q.typ,
    dev: devOf(Q.dev, allDevs(C)),
    planFee: Math.round(Number(Q.pl[2]) || 0),
    consultAdds: [S.a1, S.a2, S.a3].map(x => String(x || '').trim()).filter(Boolean),
    hasIns: !!String(S.ins || '').trim(),
  };
}

/**
 * 조건 고르기 글: 단가표 이름 · 조건 글(블록 머리 줄 번호는 판매사에게 뜻이 없어요). 같은 글이 둘 넘으면 위에서부터
 * 차례를 붙여요. rows = rowsFor(…).rows → 글 목록(같은 차례).
 */
export function rowLabels(rows) {
  const base = rows.map(x => [x.name, x.cond].filter(Boolean).join(' · ') || '조건');
  const many = new Map();
  for (const b of base) many.set(b, (many.get(b) || 0) + 1);
  const nth = new Map();
  return base.map(b => {
    if (many.get(b) < 2) return b;
    const i = (nth.get(b) || 0) + 1;
    nth.set(b, i);
    return `${b} (${i}번째)`;
  });
}

/** 지역마다 마지막에 고른 지역(이 화면 메모리). */
let lastRegion = null;

/**
 * 단가표 칸. update(input)은 상담이 바뀔 때마다, check()는 [상담]이 다시 보일 때, reset()은 새 상담일 때 불러요.
 * input = boxInput(…): {mode, car: 'SK'|'KT'|'LG', typ: '이동'|'기변'|'신규', dev: {name, cap, minCap}, planFee, consultAdds,
 * hasIns}. 모바일이면 견적 전에도 판을 미리 받아 둬요.
 * opts.agency() = 접수 칸에서 고른 대리점(추가 조건 · 대리점 공통 조건), opts.onChange() = 판매사가 칸에서 고른 것을
 * 바꿨을 때(접수 칸이 확인 한 장을 닫게요).
 * → {el, update, check, reset, redraw, sum(), storeRegion(placeId)}
 */
export function priceBox(opts = {}) {
  /** 본 판(지키는 판) {tag, table, conf, my_region}. */
  let P = null;
  /** 가장 새로 받은 답(설정 · 새 판 알림). */
  let latest = null;
  /** idle · loading · ready · none · down */
  let phase = 'idle';
  let regionHand = false;
  let region = null;
  let st = null;
  let input = null;
  const agencyNow = () => String((opts.agency && opts.agency()) || '');
  /** 판매사가 칸에서 바꾼 뒤: 다시 그리고 접수 칸에 알려요. */
  const changed = () => {
    draw();
    if (opts.onChange) opts.onChange();
  };
  const el = h('section', { class: 'pb', id: 'csPrice', 'aria-label': '단가표' });
  el.hidden = true;

  /** 모바일 상담(판을 받아 둘 때). */
  const want = () => !!input && input.mode === 'm';
  /** 칸이 보일 때: 모바일 견적이 있어요. */
  const mobile = () => want() && !!input.dev;
  /** 겹쳐 묻지 않게(창 돌아옴 · 30초 · 다시 그림이 한꺼번에 올 수 있어요). */
  let checking = null;
  const conf = () => (latest && latest.conf) || (P && P.conf) || null;
  const data = () => (P && P.table && P.table.data) || null;
  const regions = () => REGIONS.filter(r => own(data() && data().regions, r));
  const addons = () => {
    const R = data() && region && own(data().regions, region) ? data().regions[region] : null;
    return (R && R.addons) || [];
  };

  /**
   * 판 받기(처음 · [다시 보기]). quiet(못 받은 채 30초 확인 · 창 돌아옴)면 '받는 중이에요…'를 그리지 않고,
   * 또 못 받으면 칸을 그대로 둬요(켜 둔 화면이 30초마다 깜빡이지 않게).
   */
  async function fetchFirst(quiet) {
    if (!quiet) {
      phase = 'loading';
      draw();
    }
    try {
      const r = await loadPrice();
      if (r.none) {
        phase = 'none';
      } else {
        P = r;
        latest = r;
        phase = 'ready';
      }
    } catch {
      if (quiet) return;
      phase = 'down';
    }
    draw();
  }

  /** 새 판이 있는지만 봐요(본 판은 그대로). 없던 판이 생겼으면 그 판을 써요. 못 받은 채면 조용히 다시 받아요. */
  function check() {
    if (phase === 'idle' || phase === 'loading') return Promise.resolve();
    if (!checking) checking = (phase === 'down' ? fetchFirst(true) : checkNow()).finally(() => { checking = null; });
    return checking;
  }

  async function checkNow() {
    try {
      const r = await loadPrice();
      if (r.none) {
        latest = null;
      } else {
        latest = r;
        if (phase === 'none') {
          P = r;
          phase = 'ready';
          st = null;
        }
      }
    } catch {
      return;
    }
    draw();
  }

  /** 새 판으로 바꿔요([새로 보기] · 새 상담). */
  function renew() {
    if (latest && P && latest.table.table_id !== P.table.table_id) {
      P = latest;
      st = null;
      regionHand = false;
    }
    draw();
  }

  /** 지금 상태로 계산. → {rows, why, req, q, notes} */
  function compute(ag) {
    if (!mobile() || phase !== 'ready') return null;
    const c = conf();
    if (!regionHand) {
      const ro = regionOf(latest ? latest.my_region : P.my_region, lastRegion, regions());
      region = ro.region;
      if (!region) return { why: ro.why };
    }
    if (!typOf(input.typ)) return { why: PB_MSG.NO_TYP };
    const found = rowsFor(data(), region, input.car, input.dev, c && c.matches);
    st = stateFor(st, input, region, found.rows, addons());
    if (!found.rows.length) return { why: found.why, rows: [] };
    const req = reqOf(st, P.table.table_id, input, addons());
    let q = null;
    try {
      q = req ? quote(data(), P.table.at, c, req, ag) : null;
    } catch {
      q = null;
    }
    const notes = boxNotes(input, found.rows.find(x => x.row === st.row) || null, found.rows, st, addons());
    return { rows: found.rows, req, q, notes };
  }

  const line = (k, v, cls) => h('div', { class: `pb-line${cls ? ` ${cls}` : ''}` }, h('span', { class: 'pb-k' }, k), h('span', { class: 'pb-v' }, v));

  /** 글 단추(누르면 fn). */
  const button = (label, fn) => {
    const b = h('button', { type: 'button', class: 'ghost' }, label);
    b.addEventListener('click', fn);
    return b;
  };

  /**
   * 칸을 다시 그려요. 고르기 · 체크가 모두 새것이 되므로, 커서(초점)가 이 칸 안에 있었으면 그린 뒤 같은 것(id · data-key)에
   * 돌려놓아요(설치 전 점검 PCCONSULT-11: 키보드로 하나 고를 때마다 화면 맨 위로 돌아가지 않게). 칸 밖의 커서는 건드리지 않아요.
   */
  function draw() {
    const nameOf = x => x.id || x.dataset.key || '';
    const at = el.contains(document.activeElement) ? nameOf(document.activeElement) : '';
    paint();
    const to = at ? [...el.querySelectorAll('select, input')].find(x => nameOf(x) === at) : null;
    if (to) to.focus({ preventScroll: true });
  }

  function paint() {
    el.replaceChildren();
    el.hidden = !mobile();
    if (!mobile()) return;
    const head = h('div', { class: 'pb-head' }, h('h3', {}, '단가표'));
    el.append(head);
    if (phase === 'idle' || phase === 'loading') {
      el.append(h('p', { class: 'sub pb-why' }, PB_MSG.LOADING));
      return;
    }
    if (phase === 'down') {
      el.append(h('p', { class: 'pb-why' }, PB_MSG.DOWN, ' ', button('다시 보기', () => fetchFirst())));
      return;
    }
    if (phase === 'none') {
      el.append(h('p', { class: 'pb-why' }, PB_MSG.NO_TABLE));
      return;
    }
    const r = compute(agencyNow());
    el.dataset.table = String(P.table.table_id);
    head.append(h('span', { class: 'sub' }, savedText(P.table.at)));
    if (region) {
      const sel = h('select', { 'aria-label': '단가표 지역', id: 'pb-region' }, regions().map(x => h('option', { value: x }, x)));
      sel.value = region;
      sel.addEventListener('change', () => {
        region = sel.value;
        lastRegion = region;
        regionHand = true;
        changed();
      });
      head.append(sel);
    }
    head.append(h('span', { class: 'pb-what' },
      `${input.car} ${TYP_NAME[input.typ] || input.typ} · ${r && r.q ? r.q.name : input.dev.name}`));
    if (latest && latest.table.table_id !== P.table.table_id) {
      el.append(h('p', { class: 'notice pb-new' }, PB_MSG.NEW, ' ', button('새로 보기', () => {
        renew();
        changed();
      })));
    }
    if (!r || r.why || !r.q) {
      el.append(h('p', { class: 'pb-why' }, (r && r.why) || '단가표로 계산하지 못했어요'));
      return;
    }
    const q = r.q;
    // 오늘 올린 판이 아니면 금액 위에 한 줄(경고만, 확인 한 장에는 넣지 않아요).
    const old = oldText(P.table.at, Date.now());
    if (old) el.append(h('p', { class: 'notice pb-old' }, old));
    el.append(line('단가', q.base === null ? whyText(q.why, q.typ) : manText(q.base), 'pb-base'));
    if (r.rows.length > 1) {
      const labels = rowLabels(r.rows);
      const sel = h('select', { 'aria-label': '단가표 조건', id: 'pb-row' }, r.rows.map((x, i) =>
        h('option', { value: String(x.row) }, labels[i])));
      sel.value = String(st.row);
      sel.addEventListener('change', () => {
        st = { ...st, row: Number(sel.value), rowHand: true };
        changed();
      });
      el.append(h('div', { class: 'pb-line' }, h('span', { class: 'pb-k' }, '조건'), sel));
    } else if (q.cond) {
      el.append(line('조건', q.cond));
    }
    const mine = addons().filter(a => a.car === input.car);
    if (mine.length) {
      el.append(h('div', { class: 'pb-checks', role: 'group', 'aria-label': '단가표 부가서비스' },
        h('span', { class: 'pb-k' }, '부가서비스'),
        mine.map(a => {
          const box = h('input', { type: 'checkbox', checked: !!st.joined[a.name], 'data-key': `add:${a.name}` });
          box.addEventListener('change', () => {
            st = { ...st, joined: { ...st.joined, [a.name]: box.checked }, joinHand: true };
            changed();
          });
          return h('label', { class: 'pb-check' }, box, `${a.name} (안 들면 ${a.add === null ? '추가금 문의' : signMan(a.add)})`);
        })));
      const sum = q.unjoined.reduce((n, u) => n + (u.add || 0), 0);
      const ask = q.unjoined.filter(u => u.add === null).length;
      el.append(line('안 든 부가', `${sum ? signMan(sum) : '0원'}${ask ? ` · 추가금 문의 ${ask}개` : ''}`, 'pb-unjoined'));
    }
    for (const x of q.extra) el.append(line('추가 조건', `${x.text}${x.memo ? ` · ${x.memo}` : ''}`, 'pb-extra'));
    const shown = condsFor(conf(), input.car, q.typ, agencyNow());
    const names = [...shown.map(c => c.name), ...st.conds.filter(n => !shown.some(c => c.name === n))];
    if (names.length) {
      el.append(h('div', { class: 'pb-checks', role: 'group', 'aria-label': '단가표 공통 조건' },
        h('span', { class: 'pb-k' }, '공통 조건'),
        names.map(n => {
          const c = q.conds.find(x => x.name === n) || shown.find(x => x.name === n) || { name: n, add: null, memo: '' };
          const box = h('input', { type: 'checkbox', checked: st.conds.includes(n), 'data-key': `cond:${n}` });
          box.addEventListener('change', () => {
            const conds = box.checked ? [...st.conds, n] : st.conds.filter(x => x !== n);
            st = { ...st, conds };
            changed();
          });
          const add = c.add === null ? '설정에 없는 조건' : signMan(c.add);
          return h('label', { class: 'pb-check', title: c.memo || null }, box, `${n} (${add})`);
        })));
    }
    if (q.total === null) {
      el.append(line('손님에게 받을 금액', whyText(q.why, q.typ), 'pb-total'));
    } else {
      const t = totalText(q.total);
      el.append(line('손님에게 받을 금액', t.value, 'pb-total'));
      if (t.back) el.append(h('p', { class: 'pb-back' }, `→ ${t.back}`));
    }
    // 상담 요금제 · 부가와 어긋난 것(경고만): 금액 바로 아래에 보여요.
    for (const n of r.notes) el.append(h('p', { class: 'notice pb-note' }, n));
  }

  return {
    el,
    update(next) {
      input = next;
      if (want() && phase === 'idle') fetchFirst();
      else draw();
    },
    check,
    /** 새 상담: 고른 것을 비우고 새 판이 있으면 그 판으로. */
    reset() {
      st = null;
      // 새 손님: 손으로 고른 지역은 버리고 매장 지역부터(개통실은 마지막에 고른 지역 lastRegion을 그대로 써요).
      regionHand = false;
      renew();
    },
    /** 대리점이 바뀌었을 때(접수 칸): 추가 조건 · 공통 조건을 다시 계산해 그려요. */
    redraw: () => draw(),
    /**
     * 접수에 붙일 값: 칸이 없으면(모바일 견적 아님) null, 계산했으면 {req, q, notes}(req = 서버에 보낼 고른 값,
     * notes = 칸의 알림 줄), 못 했으면 {why}(한 줄 까닭, 접수는 막지 않아요).
     */
    sum() {
      if (!mobile()) return null;
      if (phase !== 'ready') return { why: phase === 'none' ? PB_MSG.NO_TABLE : phase === 'down' ? PB_MSG.DOWN : PB_MSG.LOADING };
      const r = compute(agencyNow());
      if (!r || r.why || !r.q || !r.req) return { why: (r && r.why) || '단가표로 계산하지 못했어요' };
      return { req: r.req, q: r.q, notes: r.notes };
    },
    /** 접수 매장의 지역(storeRegionOf): 개통실이 고른 매장 placeId, 직원이면 null(오늘 매장 지역). */
    storeRegion(placeId) {
      const my = latest ? latest.my_region : P ? P.my_region : null;
      return storeRegionOf(conf(), my, placeId);
    },
  };
}
