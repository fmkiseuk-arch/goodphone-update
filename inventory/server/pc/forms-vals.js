// 판매 ③ 서식지에 찍는 값(약속 1-5) · 지문(설계 5-6) · 시험 값(설계 5-8) · 유선 표준안내서 금액.
// 순수 ES 모듈(DOM 없음), PC만 써요. 계산은 판매 ① 파일의 것을 가져와 쓰고 고치지 않아요.
// 손님 값(이름·전화·주민번호·주소·대리인)은 받지도 돌려주지도 않아요. 손님 구분(kind)은 글 하나예요.
import { won } from './sales-calc.js';
import { normSerial } from './slip-fields.js';
import { pkName } from './forms-kit.js';

const W = (x) => won(x);
const num = (x) => +x || 0;
const nz = (s) => pkName(s).toLowerCase().replace(/\s+/g, '');
const join = (arr, sep) => arr.filter(Boolean).join(sep);

/** 인쇄 값 열쇠가 이것으로 시작하면 안 돼요(대소문자 무시). */
export const CUSTOMER_PREFIX = ['name', 'phone', 'rrn', 'addr', 'cust', 'agent'];

// ---------------- 유선 표준안내서 표 (사본 그대로, 3사 공식 홈페이지 2026-12) ----------------

/** 유선 해지 위약금 할인율 [이용 개월까지, 비율] — 3년 약정, 36개월부터 0(wPen). */
export const WPEN_R = [[8, 0], [12, 0.1], [16, 0.65], [20, 0.9], [24, 1], [28, 1.15], [32, 1.5], [34, 1.8], [36, 2.7]];

/**
 * 무약정(월정액) 요금표. 줄 = [이름 패턴(빈칸 뺀 소문자), 무약정 요금, 장비 무약정, 장비 3년].
 * 무약정 0 = 모름(약정할인 없이 약정가 그대로). i 인터넷 · t TV · s 셋톱.
 */
export const WBASE = {
  SKB: {
    i: [
      [/^패밀리/, 0], [/광랜.*윙즈/, 57200], [/라이트윙즈/, 70400], [/기가인터넷윙즈/, 75900],
      [/x10/, 104500, 11000, 0], [/x5/, 77000, 11000, 0], [/x2\.5/, 71500, 11000, 0],
      [/광랜.*와이파이/, 47300], [/기가라이트.*와이파이/, 60500], [/기가인터넷.*와이파이/, 66000],
      [/광랜/, 36300], [/기가라이트/, 49500], [/기가인터넷/, 55000],
    ],
    t: [],
    s: [[/^스마트3셋톱$/, 9900], [/^ai5셋톱$/, 13200], [/^ai4vision$/, 22000], [/^ai셋톱$|^ai스피커형$/, 12100]],
  },
  KT: {
    i: [
      [/^패밀리|토탈안심|팩[sm]$|와이드|가족안심/, 0], [/슈퍼프리미엄/, 110000, 22000, 0], [/프리미엄플러스/, 82500, 22000, 0],
      [/프리미엄와이파이/, 70400, 22000, 0], [/프리미엄/, 60500, 22000, 0],
      [/에센스와이파이/, 64900, 4400, 0], [/베이직와이파이/, 56100, 4400, 0], [/슬림와이파이/, 49500, 4400, 0],
      [/슬림플러스/, 41800, 4400, 0], [/에센스/, 55000, 4400, 0], [/베이직/, 46200, 4400, 0], [/슬림/, 39600, 4400, 0],
    ],
    t: [
      [/스카이라이프/, 0], [/넷플릭스초이스hd/, 38800], [/vod초이스/, 31020], [/^지니tv모든g$/, 28930],
      [/에센스플러스/, 28160], [/^지니tv에센스$/, 25300], [/^지니tv라이트$/, 19800], [/^지니tv베이직$/, 18150],
    ],
    s: [[/^일반셋톱$/, 7700], [/^기가지니2$/, 9900], [/^기가지니4$/, 12100], [/^기가지니a2(케어)?$/, 13200], [/사운드바/, 22000]],
  },
  LGUPLUS: {
    i: [
      [/광랜안심100m/, 42900], [/와이파이기본_안심200m/, 46200], [/기가slim안심500m/, 56100], [/와이파이기본_기가안심1g/, 64900],
      [/^프리미엄안심보상100m/, 60500], [/^프리미엄안심보상200m/, 63800], [/^프리미엄안심보상500m/, 74800], [/^프리미엄안심보상1g/, 82500],
      [/^프리미엄안심100m/, 56100], [/^프리미엄안심500m/, 68200], [/^프리미엄안심1기가/, 78100],
    ],
    t: [[/^실속형$/, 22000], [/^기본형$/, 23100], [/^프리미엄$/, 22000], [/^프리미엄플러스$/, 25300], [/^프리미엄넷플릭스hd$/, 35500]],
    s: [[/사운드바2/, 29700], [/^u\+tv사운드바$/, 22000], [/^4kuhd\d셋톱$/, 9900], [/^고급형셋톱$/, 8800]],
  },
};

/** 이름 → [무약정, 장비 무약정, 장비 3년]. 표에 없거나 무약정이 0이면 null. */
export function wBase(car, k, name, T = WBASE) {
  const tb = T[car];
  const n = String(name == null ? '' : name).toLowerCase().replace(/\s+/g, '');
  if (!tb || !n) return null;
  const hit = (tb[k] || []).find((r) => r[0].test(n));
  return hit && hit[1] ? [hit[1], hit[2] || 0, hit[3] || 0] : null;
}

const tvRows = (o) => [
  [o.tv, o.tvF, o.stb, o.stbF],
  [o.tv2, o.tv2F, o.stb2, o.stb2F],
];

/** 표준안내서 줄: 월정액 = 무약정, 장비 = 장비 무약정, 할인 = 약정할인 + 장비할인 + 결합, 납부 = 약정가 + 장비 3년 − 결합. */
export function wStd(car, o, T = WBASE) {
  const ib = o.inet ? wBase(car, 'i', o.inet, T) : null;
  const iP = num(o.iF);
  const I = { F: ib ? ib[0] : iP, R: ib ? ib[1] : 0, R3: ib ? ib[2] : 0 };
  I.dc = I.F - iP + (I.R - I.R3) + (o.iDc || 0);
  I.A = iP + I.R3 - (o.iDc || 0);
  const TV = { F: 0, R: 0, dc: o.tDc || 0, A: 0, P: 0 };
  for (const [t, tf0, s, sf0] of tvRows(o)) {
    if (!t) continue;
    const tf = num(tf0);
    const sf = s ? num(sf0) : 0;
    const tb = wBase(car, 't', t, T);
    const sb = s ? wBase(car, 's', s, T) : null;
    TV.F += tb ? tb[0] : tf;
    TV.R += sb ? sb[0] : sf;
    TV.P += tf + sf;
  }
  TV.dc += TV.F + TV.R - TV.P;
  TV.A = TV.P - (o.tDc || 0);
  return { I, T: TV };
}

/**
 * 해지 위약금 예시. 월 할인액 = 인터넷·TV 약정할인 + 결합할인 + 장비 약정할인(SKB는 표준안내서가
 * '장비임대료 위약금 미포함'이라 장비를 빼요). 인터넷도 TV도 없으면 null.
 */
export function wPen(car, o, st, T = WBASE, P = WPEN_R) {
  if (!(o.inet || o.tv)) return null;
  const sk = car === 'SKB';
  const iS = st.I.F - num(o.iF);
  const eqI = st.I.R - st.I.R3;
  let tS = 0;
  let eqT = 0;
  for (const [t, tf, s, sf] of tvRows(o)) {
    if (!t) continue;
    const tb = wBase(car, 't', t, T);
    const sb = s ? wBase(car, 's', s, T) : null;
    if (tb) tS += tb[0] - num(tf);
    if (sb) eqT += sb[0] - num(sf);
  }
  const d = Math.max(0, iS + tS + (o.dc || 0) + (sk ? 0 : eqI + eqT));
  const pen = (m) => {
    if (m >= 36) return 0;
    let s = 0;
    for (let k = 1; k <= m; k++) s += 1 - P.find((r) => k <= r[0])[1];
    return Math.max(0, Math.round((d * s) / 10) * 10);
  };
  return { d, pen };
}

// ---------------- 날짜 ----------------

function dateVals(date, time) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  const y = m ? Number(m[1]) : 0;
  const mo = m ? Number(m[2]) : 0;
  const d = m ? Number(m[3]) : 0;
  if (!m) return { y: '', mo: '', d: '', y1: '', yy: '', d2: '', ykr: '', mokr: '', dkr: '', ymd: '', time: String(time || '') };
  const ys = String(y);
  return {
    y: ys, mo: String(mo), d: String(d), y1: ys.slice(-1), yy: ys.slice(-2), d2: (d < 10 ? '0' : '') + d,
    ykr: y + '년', mokr: mo + '월', dkr: d + '일', ymd: `${y}.${mo}.${d}`, time: String(time || ''),
  };
}

// ---------------- 모바일·세컨 ----------------

const KT_INS = /^(폴드|VVIP|고급|일반|파손)$/;
const USIM_WORDS = ['eSIM', '기존'];

function usimOf(u) {
  const s = String(u == null ? '' : u).trim();
  return { usimN: s !== '' && !USIM_WORDS.includes(s), usimO: s === '기존', esim: s === 'eSIM', num: s !== '' && !USIM_WORDS.includes(s) ? s : '' };
}

function prevOf(p) {
  const s = String(p == null ? '' : p).trim().toUpperCase();
  if (!s) return '';
  if (s === 'SK' || s === 'KT' || s === 'LG') return s;
  return 'MV'; // '알뜰'과 그 밖 글은 알뜰폰(사본과 같음)
}

function storeVals(input) {
  const on = !!input.storeOn;
  const who = input.who || {};
  return { store: on ? String(who.store || '') : '', seller: on ? String(who.seller || '') : '', sphone: on ? String(who.phone || '') : '' };
}

function cardInfo(card) {
  if (!card || !card.kind) return '';
  const amt = num(card.amt);
  const disc = num(card.disc);
  const third =
    card.kind === '제휴카드' && amt
      ? '카드가 ' + W(amt) + '원'
      : disc
        ? '월 ' + W(disc) + '원 할인' + (card.tier ? ' (실적 ' + card.tier + '만원)' : '')
        : '';
  return join([card.kind, card.name, third], ' · ');
}

function mobileVals(input) {
  const S = input.S || {};
  const c = input.cur || {};
  const deal = input.deal || {};
  const pl = input.planRow || [];
  const ins = pkName(c.ins);
  const insP = (S.car === 'KT' && KT_INS.test(ins) ? '365 폰케어 ' : '') + ins;
  const n = num(S.mon);
  const disc = c.disc || 0;
  const f = c.fee - disc;
  const card = num(c.cardAmt);
  const intr = n ? Math.max(0, c.m * n - c.P) : 0;
  const gs = S.dc === '공시';
  const s12 = S.dc === '선12';
  const sv = storeVals(input);
  const agency = String(input.agencyForm || '');
  const serial = deal.serial_later ? '' : normSerial(deal.serial);
  const u = usimOf(deal.usim);
  // 현금 결제는 10원 아래를 버려요(화면 현금가 · 접수와 같게, 전체 점검 2차 CALC-9): 화면의 현금가 + 카드가예요.
  // 할부는 버리지 않아요(10원 아래는 할부원금에 들어가요).
  const cash0 = Math.max(0, c.price - c.sup - c.ext);
  const cash = n ? cash0 : Math.min(cash0, num(c.cash) + card);
  const pv = S.typ === 'mnp' ? prevOf(deal.prev_car) : '';
  const minor = input.kind === '미성년자' || input.age === '청소년';
  const plan = String(c.plan || '');
  const insPlan = ins + ' ' + plan;
  const vals = {
    ...sv,
    agency,
    agstore: join([agency, sv.store], ' / '),
    model: String(c.code || ''),
    serial,
    model_serial: join([c.code, serial], ' / '),
    usim: u.num,
    plan: c.planFull || join([c.plan, c.benefit], ' '),
    fee: W(c.fee),
    dcAll: W(card + (c.cash || 0)),
    term: s12 ? '12' : '24',
    preCard: W(c.cash || 0) + ' / ' + W(card),
    cardAmt: card ? W(card) : '',
    cardMons: card ? '24' : '',
    monsK: n ? n + '개월' : '',
    adds: join([insP, pkName(c.a1), pkName(c.a2), pkName(c.a3)], ' / '),
    adds3: join([pkName(c.a1), pkName(c.a2), pkName(c.a3)], ' / '),
    pdata: String(pl[3] || ''),
    pvoice: String(pl[4] || ''),
    psms: '기본제공',
    price: W(c.price),
    sup: W(c.sup),
    ext: W(c.ext),
    supTot: W(c.sup + c.ext),
    card: W(card),
    pre: W(c.cash),
    P: W(c.P),
    devAmt: n ? W(Math.max(0, c.price - c.sup - c.ext - card)) : W(c.cash),
    mons: n ? String(n) : '',
    m: W(c.m),
    intr: W(intr),
    f: W(f),
    disc: W(disc),
    dcTot: gs ? '' : W(Math.floor((c.fee * 0.25) / 10) * 10 * (s12 ? 12 : 24)),
    tot: W(c.m + f),
    ...dateVals(input.date, input.time),
    usimFee: u.usimN ? '7,700' : u.esim ? '2,750' : '',
    dev: String(c.dev || ''),
    dcLabel: gs ? '공시지원금' : '선택약정',
    payType: n ? '할부개통' : '현금개통',
    insName: insP,
    a1: pkName(c.a1),
    a2: pkName(c.a2),
    a3: pkName(c.a3),
    gsAmt: W(c.gsAmt || 0),
    dc24: W((c.syDisc || 0) * 24),
    mH: W(n ? c.m : 0),
    PH: W(n ? c.P : 0),
    intrH: W(intr),
    monsH: n ? String(n) : '',
    mon1: n ? '1' : '',
    preC: W(c.cash),
    supGs: W(c.sup + c.ext),
    cashPrice: W(cash),
    gsSup: gs ? W(c.sup) : '',
    gsExt: gs ? W(c.ext) : '',
    gsTot: gs ? W(c.sup + c.ext) : '',
    syExt: gs ? '' : W(c.ext),
    buy: n ? W(c.P) : W(cash),
    cashH: n ? '' : W(cash),
    pen12g: gs ? W(Math.round(((c.sup + c.ext) * 12) / 18)) : '',
    pen18g: gs ? W(Math.round(((c.sup + c.ext) * 6) / 18)) : '',
    pen12s: gs ? '' : W(disc * 12),
    pen18s: gs ? '' : W(disc * 18),
  };
  const tab = /[태테]블릿\s*(29|45)/.test(plan);
  const lte = /LTE\s*데이터\s*(함께쓰기|전용)/i.test(plan);
  const safe = /안심\s*패스/.test(ins);
  const chgP = /폰\s*교체/.test(insPlan);
  const ck = {
    new: S.typ === 'new', mnp: S.typ === 'mnp', chg: S.typ === 'chg',
    gs, sy: !gs, s12, s24: S.dc === '선24',
    hal: n > 0, hyun: !n, 1: true,
    card: card > 0, ext: num(c.ext) > 0,
    tabT24: tab && !s12, tabT12: tab && s12, tabL24: lte && !s12, tabL12: lte && s12,
    lgSafe: safe, lgSafe0: !safe, lgChg: chgP, lgChg0: !chgP,
    pSK: pv === 'SK', pKT: pv === 'KT', pLG: pv === 'LG', pMV: pv === 'MV',
    me: !minor, minor,
    usimN: u.usimN, usimO: u.usimO, esim: u.esim,
  };
  return { vals, c: ck, n: { ins: nz(c.ins) }, card_info: cardInfo(input.card) };
}

// ---------------- 유선 ----------------

function wiredVals(input) {
  const S = input.S || {};
  const c = input.cur || {};
  const sv = storeVals(input);
  const inet = pkName(c.plan);
  const tv = pkName(c.ins);
  const stb = pkName(c.a1);
  const tv2 = pkName(c.a2);
  const stb2 = pkName(c.a3);
  const comb = pkName(c.benefit);
  const re = S.wtyp === '재약정';
  const tvs = (t, s) => (t ? t + (s ? ` (셋톱 ${s})` : '') : '');
  const wsum = join(
    [
      inet && '인터넷 ' + inet,
      tv && 'TV ' + tvs(tv, stb),
      tv2 && 'TV2 ' + tvs(tv2, stb2),
      comb && '결합 ' + comb,
      c.wextra && '추가 ' + c.wextra,
      '월 ' + W(c.total) + '원' + (c.install ? ` · 설치비 ${W(c.install)}원` : ''),
    ],
    ' · ',
  );
  const dc = num(c.benefitFee);
  const bI = num(c.bunI);
  const bT = num(c.bunT);
  const wo = {
    inet, tv, tv2, stb, stb2,
    iF: inet ? num(c.fee) : 0,
    iDc: (inet ? dc : 0) + bI,
    tDc: (inet ? 0 : dc) + bT,
    dc: dc + bI + bT,
    tvF: num(c.insFee), stbF: num(c.a1Fee), tv2F: num(c.a2Fee), stb2F: num(c.a3Fee),
  };
  const st = wStd(S.wcar, wo);
  const I = st.I;
  const TV = st.T;
  const tvN = join([tv, tv2], ' / ');
  const wp = wPen(S.wcar, wo, st);
  const pens = {};
  for (const m of [12, 18, 24, 36, 48]) pens['wp' + m] = wp ? W(wp.pen(m)) : '';
  const dv = dateVals(input.date, input.time);
  const minor = input.kind === '미성년자';
  const vals = {
    ...sv,
    sellerPh: join([sv.seller, sv.sphone], ' / '),
    wsum: `[${S.wtyp || ''}] ` + wsum,
    wstore: join([sv.store && '판매점 ' + sv.store, sv.seller && '판매자 ' + sv.seller, sv.sphone], ' · '),
    inet, tv, stb, tv2, stb2, comb,
    y: dv.y, yy: dv.yy, mo: dv.mo, d: dv.d, ymd: dv.ymd,
    wiF: inet ? W(I.F) : '',
    wiR: inet && I.R ? W(I.R) : '',
    wiDc: inet && I.dc ? W(I.dc) : '',
    wiA: inet ? W(Math.max(0, I.A)) : '',
    wtN: tvN,
    wtF: tvN ? W(TV.F) : '',
    wtR: tvN && TV.R ? W(TV.R) : '',
    wtDc: tvN && TV.dc ? W(TV.dc) : '',
    wtA: tvN ? W(Math.max(0, TV.A)) : '',
    wtot: W(c.total || 0),
    winst: c.install ? W(c.install) : '',
    wterm: '36',
    ...pens,
    osI: inet ? '1' : '',
    osT: tv ? String(tv2 ? 2 : 1) : '',
    wifiEtc: /기가프리미엄/.test(inet) ? '프리미엄' : '',
    wifiName: /와이파이/.test(inet) ? '와이파이 기본' : '',
  };
  const ck = {
    1: true, me: !minor, minor,
    inet: !!inet, tv: !!tv, tv2: !!tv2, comb: !!comb,
    wnew: !re, wre: re,
    inetNew: !!inet && !re, inetRe: !!inet && re, tvNew: !!tv && !re, tvRe: !!tv && re,
    wifi: /와이파이|윙즈/.test(inet), wifiEtc: /기가프리미엄/.test(inet), wings: /윙즈/.test(inet),
  };
  const names = { inet: nz(inet), tv: nz(tv), stb: nz(stb), tv2: nz(tv2), stb2: nz(stb2), comb: nz(comb) };
  return { vals, c: ck, n: names, card_info: '' };
}

/** 서식지에 찍는 값(약속 1-5). 모바일·세컨은 Q.cur, 유선(mode 'w')은 QW.cur. */
export function formVals(input) {
  const mode = (input && (input.mode || (input.S && input.S.mode))) || 'm';
  return mode === 'w' ? wiredVals(input) : mobileVals(input);
}

/**
 * 지문(설계 5-6): 인쇄한 값 중 [접수] 때 다시 볼 것. 값은 찍는 글과 같은 모양이에요.
 * 모바일·세컨 21칸, 유선 11칸(이 차례). 보험 · 부가 · 카드 · 할부개월 · 원스톱 · 추가판매는 없을 때도 빈 글이 아니라 '없음' · '현금'이에요
 * (견주기 diffPrint가 인쇄 때 빈 칸은 건너뛰어서, 없이 인쇄한 뒤 생긴 것을 놓치지 않게). 전 통신사는 번호이동만 넣고, 비운 채 인쇄한
 * 뒤 고른 것은 묻지 않아요(대리점 · 일련번호 · 유심처럼).
 */
export function fingerprint(input) {
  const r = formVals(input);
  const v = r.vals;
  const c = input.cur || {};
  const S = input.S || {};
  const age = r.c.minor ? '청소년' : '성인';
  if ((input.mode || S.mode) === 'w') {
    return {
      연령: age, 통신사: String(c.car || ''), 유형: String(S.wtyp || c.typ || ''), 대리점: v.agency || String(input.agencyForm || ''),
      인터넷: v.inet, TV: v.tv, TV2: v.tv2, 결합: v.comb, 원스톱: S.onestop === 'ON' ? '원스톱' : '없음', 추가판매: String(c.wextra || '') || '없음',
      '월 요금': v.wtot,
    };
  }
  const usim = r.c.usimN ? v.usim : r.c.esim ? 'eSIM' : r.c.usimO ? '기존' : '';
  return {
    연령: age,
    통신사: String(c.car || ''),
    유형: String(c.typ || ''),
    '전 통신사': S.typ === 'mnp' ? String((input.deal && input.deal.prev_car) || '') : '',
    대리점: v.agency,
    단말: v.model,
    일련번호: v.serial,
    유심: usim,
    요금제: v.plan,
    '월 요금': v.fee,
    보험: v.insName || '없음',
    부가: v.adds3 || '없음',
    할인: String(c.dc || ''),
    출고가: v.price,
    지원금: v.sup,
    추가지원금: v.ext,
    카드: r.card_info || '없음',
    선납: v.pre,
    할부원금: v.P,
    할부개월: v.mons || '현금',
    '월 할부금': v.m,
  };
}

// ---------------- 시험 값(설계 5-8) ----------------

const MONEY = new Set(
  (
    'fee dcAll preCard cardAmt price sup ext supTot card pre P devAmt m intr f disc dcTot tot usimFee gsAmt dc24 ' +
    'mH PH intrH preC supGs cashPrice gsSup gsExt gsTot syExt buy cashH pen12g pen18g pen12s pen18s ' +
    'wiF wiR wiDc wiA wtF wtR wtDc wtA wtot winst wp12 wp18 wp24 wp36 wp48'
  ).split(' '),
);
const TEST_DATE = {
  y: '2026', mo: '12', d: '18', y1: '6', yy: '26', d2: '18', ykr: '2026년', mokr: '12월', dkr: '18일', ymd: '2026.12.18', time: '10:30',
};
const NAME_PART = /^(\w+)([*!]?)=(.*)$/;

/**
 * 서식 하나의 모든 칸이 보이도록 지은 값: 돈 칸 '1,234,567', 날짜 칸은 2026-12-18, 그 밖은 '[이름]'.
 * 조건에 나오는 체크는 모두 참, '<이름>=a|b'의 이름은 a('!='만 나오면 '[이름]'). 서식이 없으면 null.
 * 첫 장 오른쪽 위의 카드 줄도 견본으로 넣어요: 매장 프린터에서 그 줄이 잘리지 않는지 시험 인쇄로 봐요(설치 전 점검 WEBREAL-2).
 */
export function testForm(kit, key) {
  const doc = kit && kit.docs && Object.prototype.hasOwnProperty.call(kit.docs, key) ? kit.docs[key] : null;
  if (!doc) return null;
  const vals = {};
  const c = {};
  const n = {};
  const field = (f) => {
    if (!f || Object.prototype.hasOwnProperty.call(vals, f)) return;
    vals[f] = MONEY.has(f) ? '1,234,567' : Object.prototype.hasOwnProperty.call(TEST_DATE, f) ? TEST_DATE[f] : '[' + f + ']';
  };
  const condNames = (s) => {
    for (const g of String(s).split(',')) {
      for (const x of g.split('&')) {
        if (!x) continue;
        const m = NAME_PART.exec(x);
        if (m) {
          if (!Object.prototype.hasOwnProperty.call(n, m[1])) n[m[1]] = m[2] === '!' ? '[' + m[1] + ']' : m[3].split('|')[0];
        } else if (x.endsWith('~')) {
          field(x.slice(0, -1));
        } else {
          c[x] = true;
        }
      }
    }
  };
  for (const page of doc.p || []) {
    const set = page[2];
    if (set && set.if) condNames(set.if);
    for (const it of page[1] || []) {
      const k = String(it[5]);
      if (k[0] === '#') {
        if (it[6]) condNames(it[6]);
      } else if (k[0] === '?') {
        condNames(k.slice(1));
      } else if (k[0] === '=') {
        // 늘 그 글
      } else if (k.indexOf('>') > 0) {
        for (const p of k.split(',')) {
          const i = p.lastIndexOf('>');
          condNames(p.slice(0, i));
          const f = p.slice(i + 1);
          if (f[0] !== '=') field(f);
        }
      } else if (k.endsWith('~')) {
        field(k.slice(0, -1));
      } else {
        field(k);
      }
    }
  }
  return { vals, c, n, card_info: cardInfo({ kind: '제휴카드', name: '견본 카드', amt: 1234567 }) };
}

// ---------------- 인쇄 창: 고르는 상태 st · 머리 줄 ----------------

/**
 * 인쇄 창 입력 fi = {mode, cur, S, D, planRow, card, dev:{maker, grp, code}|null}에서
 * 규칙 고르기(forms-kit pickDocs·listDocs)에 쓰는 상태를 만들어요. age는 '성인'|'청소년'.
 * 유선은 연령을 보지 않아요(사본과 같이 성인 서식).
 */
export function stOf(fi, age, ageAuto = '') {
  const S = (fi && fi.S) || {};
  const c = (fi && fi.cur) || {};
  const dev = (fi && fi.dev) || null;
  const mode = (fi && fi.mode) || S.mode || 'm';
  const w = mode === 'w';
  return {
    mode,
    car: S.car || '',
    wcar: w ? S.wcar || '' : '',
    typ: S.typ || '',
    dc: S.dc === '공시' ? 'gs' : 'sy',
    hal: !w && +S.mon > 0,
    apple: !w && !!dev && dev.maker === '애플' && dev.grp === 'PHONE',
    tablet: !w && !!dev && dev.grp === 'TABLET',
    g5: !w && !/LTE/i.test(String(c.plan || '')),
    youth: !w && age === '청소년',
    sec: mode === 's',
    ins: w ? '' : String(c.ins || ''),
    devCode: !w && dev ? String(dev.code || '') : '',
    inet: w && !!pkName(c.plan),
    tv: w && !!pkName(c.ins),
    tv2: w && !!pkName(c.a2),
    comb: w ? pkName(c.benefit) : '',
    wre: w && S.wtyp === '재약정',
    os: w && S.onestop === 'ON',
    ageAuto: ageAuto || '',
  };
}

const TYP_NAME = { new: '신규', mnp: '번호이동', chg: '기기변경' };

/** 인쇄 창 머리 줄(설계 5-5): 무엇을 기준으로 골랐는지 한 줄. */
export function printHead(fi) {
  const S = (fi && fi.S) || {};
  const c = (fi && fi.cur) || {};
  const mode = (fi && fi.mode) || S.mode || 'm';
  let parts;
  if (mode === 'w') {
    const what = join([pkName(c.plan) && '인터넷', pkName(c.ins) && 'TV', pkName(c.benefit) && '결합'], '+');
    parts = [(c.car || '') + ' 유선', S.wtyp, what];
  } else {
    parts = [
      c.car,
      TYP_NAME[S.typ] || S.typ,
      S.dc === '공시' ? '공시지원금' : '선택약정',
      +S.mon > 0 ? `할부 ${+S.mon}개월` : '현금',
    ];
  }
  return join(parts, ' · ') + ' 기준으로 골랐어요';
}
