// 판매 ③-2: 견적서 · 고객 안내장 · 필수 동의서 · 카드 안내장의 장 모형(순수, 설계 5-1 · 5-4).
// 상담 값(견적 · 상담 상태 · 자료)과 안내장 문구 파일로 장마다 그릴 값을 만들어요. 금액 · 날짜 · 일할 식은 사본과
// 같아요. 손님 값(이름 · 번호 · 주민번호 · 주소)은 읽지도 돌려주지도 않아요(손으로 적어요).
import { addDays, won, inst, cardRow, cardTierNow, cardDiscNow, cardMeta, W2CAR, GRP, newState, settle, apply, quote } from './sales-calc.js';
import { pickColor, cardFmt } from './sales-text.js';
import { pkName } from './forms-kit.js';
import { ADM_NUMS, nv, num, fill, ymdK, ymdD } from './notice-kit.js';

export const NOTICE_DOCS = Object.freeze([['est', '견적서'], ['n1', '고객 안내장'], ['n3', '필수 동의서'], ['card', '카드 안내장']]);

const W = (x) => `${won(x)}원`;
const minus = (v) => (v ? `− ${W(v)}` : '0원');
const TYP_FULL = { 이동: '번호이동', 기변: '기기변경', 신규: '신규가입' };
const CARD_KINDS = ['DC카드', '제휴카드'];

const mobile = (input) => !!input && (input.mode === 'm' || input.mode === 's');
const wired = (input) => !!input && input.mode === 'w';
const hasCard = (input) => !!(input.S && CARD_KINDS.includes(input.S.card) && cardRow(input.D, input.S));

/** 체크로 보일 장(모바일 · 세컨만, 카드 안내장은 DC카드 · 제휴카드일 때만). */
export function noticeShow(input) {
  if (!mobile(input)) return [];
  return NOTICE_DOCS.map((x) => x[0]).filter((k) => k !== 'card' || hasCard(input));
}

/** 기본으로 켤 장: 모바일 · 세컨은 보이는 장 다(설계 7-1), 유선은 카드를 고르면 카드 발급 안내만(체크 없이). */
export function noticeDefault(input) {
  if (mobile(input)) return noticeShow(input);
  if (wired(input) && hasCard(input)) return ['card'];
  return [];
}

/** 오늘부터 그날(상담 날짜 칸 값 `YYYY-MM-DD`)까지 며칠. 모양이 틀리거나 없는 날(2027-13-40)이면 0. */
function daysTo(today, d) {
  const s = String(d == null ? '' : d);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return 0;
  const [y, mo, dd] = String(today).split('-').map(Number);
  const n = Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(y, mo - 1, dd)) / 86400000);
  return addDays(today, n) === s ? n : 0;
}

const OFF_KEYS = ['a1', 'a2', 'a3', 'ins'];
/**
 * 상담 [부가서비스 변경]에서 해지를 체크한 줄의 해지일(고친 날이 없으면 관리 값 `ak`일). 고친 줄이 하나도 없으면
 * 빈 배열(관리 값 그대로 찍어요). → [{n: 오늘부터 며칠, name}] (부가1 · 2 · 3 · 보험 차례)
 */
function offDays(input, ak) {
  const S = input.S || {};
  const cur = input.cur || {};
  const on = Array.isArray(S.chOff) ? S.chOff : [];
  const od = S.chOffD && typeof S.chOffD === 'object' ? S.chOffD : {};
  const rows = OFF_KEYS.filter((k) => on.includes(k) && S[k]).map((k) => {
    const e = daysTo(input.today, od[k]);
    return { n: e >= 1 ? e : ak, ed: e >= 1, name: pkName(cur[k] || S[k]) };
  });
  return rows.some((r) => r.ed) ? rows.filter((r) => r.n > 0).map(({ n, name }) => ({ n, name })) : [];
}

/** 문구 · 토큰에 쓰는 바탕(notice-kit `fill`의 ctx). */
function ctxOf(input, kit, car) {
  const { S, D } = input;
  const cur = input.cur || {};
  const store = input.store || {};
  const note = (D && D.adm && D.adm.notice) || {};
  const adm = {};
  for (const k of ADM_NUMS) adm[k] = +((note[k] || {})[car]) || 0;
  // 상담 화면에서 고친 날짜는 그 상담의 날 수로 바꿔 찍어요(사장님 2026-12-19 "종이에도 고친 날짜 찍히게").
  // 요금제 변경일 E → 요금제 유지일 = (E − 오늘) − 1, 해지 줄들의 해지일(다르면 가장 늦은 날) → 부가 해지 가능일.
  // 그래서 견적서 줄 · 고객 안내장 · 문구 토큰({D+요금제 유지일+1} 등)이 모두 같은 날을 찍어요. 오늘 · 지난 날 ·
  // 잘못된 날은 안 써요(요금제는 내일 바꾸는 것도 유지일 0일이라 안 써요).
  const offs = mobile(input) ? offDays(input, adm['부가 해지 가능일']) : [];
  const pd = mobile(input) && S ? daysTo(input.today, S.chPlanD) : 0;
  if (pd >= 2) adm['요금제 유지일'] = pd - 1;
  if (offs.length) adm['부가 해지 가능일'] = Math.max(...offs.map((o) => o.n));
  const r = S && CARD_KINDS.includes(S.card) ? cardRow(D, S) : null;
  const t = r ? cardTierNow(S, r) : null;
  const amt = +cur.cardAmt || 0;
  return {
    kit, car, adm, today: input.today, store: store.on === false ? '' : String(store.name || ''), carName: String(cur.car || ''),
    card: {
      name: String(cur.cardName || (r ? r[1] : '') || ''), tier: t ? String(t[0]) : '', disc: r ? cardDiscNow(D, S) : 0,
      amt, m: amt && r ? Math.round(inst(amt, 24, (parseFloat(r[3]) || 0) / 100) / 10) * 10 : 0,
    },
    r, t, offs,
  };
}

const hasText = (lines) => lines.some((l) => l.parts.some((p) => p.blank || p.s.trim()));
/** 글 항목 → 줄(비었으면 빈 배열). */
function tx(ctx, name) {
  const v = nv(ctx.kit, name, ctx.car);
  if (typeof v !== 'string') return [];
  const lines = fill(v, ctx);
  return hasText(lines) ? lines : [];
}
/** 목록 항목 → 줄 묶음(빈 것은 빼요). */
function lx(ctx, name) {
  const v = nv(ctx.kit, name, ctx.car);
  return (Array.isArray(v) ? v : []).map((s) => fill(String(s), ctx)).filter(hasText);
}
const line = (s) => [{ small: false, parts: [{ s, red: false, b: false, mark: false, u: false }] }];

function headOf(input, kick, h1, date) {
  const st = input.store || {};
  const on = st.on !== false;
  return {
    kick, h1, store: on ? String(st.name || '') : '',
    // 매장 전화가 비어 있어도 판매사 이름은 찍어요(있는 것만 한 칸 띄워 이어요).
    who: on ? [st.seller, st.phone].map((x) => String(x || '').trim()).filter(Boolean).join(' ') : '', date,
  };
}

function usimRow(ctx, u) {
  const s = String(u == null ? '' : u).trim();
  if (!s) return { k: '유심', pairs: [['—', '']] };
  const name = s === 'eSIM' ? '유심 eSIM' : s === '기존' ? '유심 기존' : '유심 새것';
  const lines = tx(ctx, name);
  return lines.length ? { k: '유심', lines } : { k: '유심', pairs: [['—', '']] };
}

function estPage(input, ctx, car) {
  const { S, D } = input;
  const c = input.cur;
  const n = +S.mon || 0;
  const today = input.today;
  const card = +c.cardAmt || 0;
  const intr = n ? Math.max(0, c.m * n - c.P) : 0;
  const f = c.fee - (c.disc || 0);
  const cdc = S.card === 'DC카드' ? cardDiscNow(D, S) : 0;
  const cardM = S.card === '제휴카드' ? ctx.card.m : 0;
  const sf = c.addSum || 0;
  const inf = c.insFee || 0;
  const mon = c.m + f + sf + inf;
  const [y, mo, day] = String(today).split('-').map(Number);
  const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const left = dim - day + 1;
  const rt = left / dim;
  const nowM = Math.round(c.m * rt);
  const nowF = Math.round((f + sf + inf) * rt);
  const H = S.dc === '선12' ? 12 : 24;
  const row = (k, v, o = {}) => ({ k, ks: o.ks || '', v, vs: o.vs || '', sum: !!o.sum });

  const instRows = [
    row('출고가', W(c.price)),
    // 손으로 고친 공시지원금은 통신사 공시 금액으로 읽지 않게 '직접 입력'을 붙여요(카톡 견적 · 접수와 같게, 전체 점검 2차 MFLOWSALE-3).
    row(S.dc === '공시' ? (input.supEdit ? '공시지원금 (직접 입력)' : '공시지원금') : '공시지원금 (선택약정이라 없음)', minus(c.sup)),
    row('추가지원금', minus(c.ext)),
    ...(S.card === '제휴카드' ? [row(`제휴카드 할부 (${c.cardName || '카드'})`, minus(card))] : []),
    row(n ? '현금 선납' : '현금 결제', n ? minus(c.cash) : W(c.cash)),
    row('할부원금', W(c.P), { sum: true }),
    row('할부수수료', n ? W(intr) : '—', { vs: n ? `(${n}개월 합계)` : '' }),
  ];
  const feeRows = [
    row('기본요금', W(c.fee)),
    row('선택약정 할인', S.dc === '공시' ? '0원' : `− ${W(c.disc)}`, { vs: S.dc === '공시' ? '' : `(${H}개월 ${won(c.disc * H)}원)` }),
    ...(cdc ? [row('청구할인카드', `− ${W(cdc)}`, { ks: '(실적 충족 시)' })] : []),
    row('월 요금', W(f), { sum: true }),
  ];

  const keep = num(ctx, '휴대폰 유지일');
  const pKeep = num(ctx, '요금제 유지일');
  const aKeep = num(ctx, '부가 해지 가능일');
  // 1차 · 2차 요금제를 모두 골랐고 1차 줄이 찍히고 2차 변경일이 있으면 1차 · 2차 두 줄(1차를 지우면 상담 화면도 2차 칸을 숨겨요).
  // 해지 줄마다 해지일이 다르면 날짜마다 한 줄(이름과 함께).
  const p2 = S.chPlan && S.chPlan2 && pKeep ? daysTo(today, S.chPlanD2) : 0;
  const byDay = new Map();
  for (const o of ctx.offs) byDay.set(o.n, (byDay.get(o.n) || []).concat(o.name ? [o.name] : []));
  const offTips = byDay.size > 1
    ? [...byDay].sort((a, b) => a[0] - b[0]).map(([d, names]) => ['부가 해지', `${ymdD(addDays(today, d))}부터`, `(D+${d}${names.length ? ` · ${names.join(', ')}` : ''})`])
    : [['부가 해지', aKeep ? `${ymdD(addDays(today, aKeep))}부터` : '안내장 확인', aKeep ? `(D+${aKeep})` : '']];
  const tips = [
    ['회선 유지', keep ? `${ymdD(addDays(today, keep))}까지` : '', keep ? `(${keep}일)` : ''],
    [p2 >= 1 ? '요금제 1차' : '요금제 변경', pKeep ? `${ymdD(addDays(today, pKeep + 1))}부터` : '', pKeep ? `(D+${pKeep + 1})` : ''],
    ...(p2 >= 1 ? [['요금제 2차', `${ymdD(addDays(today, p2))}부터`, `(D+${p2})`]] : []),
    ...offTips,
  ].filter((x) => x[1]);

  const pl = input.planRow || [];
  const dev = input.dev || {};
  const code = dev.code || S.devc;
  const det = input.detail && typeof input.detail === 'object' ? input.detail : null;
  const own = D && D.colorImg && Object.prototype.hasOwnProperty.call(D.colorImg, code);
  const colors = own ? D.colorImg[code] : det && Array.isArray(det.colors) ? det.colors : [];
  const color = String(S.color || '').trim();
  const pk = pickColor(colors, color);

  const adds = [[c.a1, c.a1Fee], [c.a2, c.a2Fee], [c.a3, c.a3Fee]].filter((x) => pkName(x[0]));
  const extra = [
    usimRow(ctx, input.usim),
    { k: '보험', pairs: pkName(c.ins) ? [[pkName(c.ins), `월 ${W(inf)}`]] : [['—', '']] },
    { k: '부가서비스', pairs: adds.length ? adds.map((x) => [pkName(x[0]), `월 ${W(x[1])}`]) : [['—', '']] },
    ...(S.card === '제휴카드' && card ? [{ k: '제휴카드 할부', pairs: [[`${c.cardName || ''} 카드사 청구`, `월 ${W(cardM)} × 24개월`]] }] : []),
  ];

  return {
    key: 'est', title: '견적서', car,
    head: headOf(input, `${c.car} · 휴대폰`, '서비스 견적서', `상담일 ${ymdK(today)}`),
    chips: [
      c.car, TYP_FULL[c.typ] || c.typ, S.dc === '공시' ? '공시지원금' : `선택약정 ${H}개월`, n ? `할부 ${n}개월` : '현금 구매',
      S.mode === 's' ? '세컨' : '',
    ].filter(Boolean),
    dev: {
      img: pk && pk[1] ? String(pk[1]) : '', maker: String((det && det.maker) || dev.maker || ''), nm: c.dev,
      sub: c.code + (color ? ` · ${color}` : ''), spec: det && Array.isArray(det.spec) ? det.spec : [],
    },
    plan: {
      nm: c.planFull || c.plan, fee: `월 ${W(c.fee)}`,
      spec: [['데이터', pl[3]], ['음성', pl[4]], ['문자', '기본제공']].filter((x) => x[1]).map((x) => [x[0], String(x[1])]),
      tips,
    },
    inst: { rows: instRows, big: { k: '월 할부금', ks: n ? `(${n}개월)` : '', v: W(n ? c.m : 0) } },
    fee: {
      rows: feeRows, big: { k: '월 납부 요금', ks: '', v: W(f) },
      note: cdc ? `DC카드 ${c.cardName || ''} 실적을 채우면 카드사에서 월 ${W(cdc)} 할인돼요.` : '',
    },
    bill: {
      now: { k: '당월 청구금액', ks: `(${mo}월 ${left}일치 일할)`, v: W(nowM + nowF), sub: `단말 ${W(nowM)} + 요금·부가 ${W(nowF)}` },
      mon: { k: '월별 청구금액', v: W(mon), sub: `단말 ${W(c.m)} + 요금 ${W(f)}${sf + inf ? ` + 부가·보험 ${W(sf + inf)}` : ''}` },
    },
    extra: { head: `부가·보험 월 ${W(sf + inf)}`, rows: extra },
    cau: lx(ctx, '견적 유의사항'),
    agree: tx(ctx, '견적 동의'),
  };
}

function notePage(input, ctx, car) {
  const { S } = input;
  const c = input.cur;
  const nz = (s) => String(s).replace(/\s+/g, '').toLowerCase();
  const me = nz(c.planFull || c.plan || '');
  // 손님 요금제 줄 칠하기: 목록 이름(괄호 글 빼고)이 손님 요금제 글 안에 있으면 맞는 줄이에요.
  // 이름이 겹치면(짧은 이름이 긴 이름의 앞머리) 한 묶음에서 가장 길게 맞는 줄만 칠해요.
  const marks = (plans) => {
    const qs = plans.map((p) => nz(p).replace(/\(.*\)/, ''));
    const hits = qs.map((q) => !!q && me.includes(q));
    const top = Math.max(0, ...qs.filter((q, i) => hits[i]).map((q) => q.length));
    return plans.map((s, i) => ({ s, me: hits[i] && qs[i].length === top }));
  };
  const list = (name) => {
    const v = nv(ctx.kit, name, ctx.car);
    return (Array.isArray(v) ? v : []).map((s) => String(s).trim()).filter(Boolean);
  };
  const keep = tx(ctx, '안내장 요금제 유지');
  const blocks = [['선택약정', list('선택약정 요금제'), S.dc !== '공시'], ['공통지원', list('공통지원 요금제'), S.dc === '공시']]
    .filter((b) => b[1].length)
    .map(([tag, plans, on]) => ({ tag, on, plans: marks(plans), keep }));
  const ak = num(ctx, '부가 해지 가능일');
  const h1 = tx(ctx, '안내장 제목');
  return {
    key: 'n1', title: '고객 안내장', car, carName: c.car,
    h1: h1.length ? h1 : line(`${c.car} 고객 안내장`),
    phone: tx(ctx, '안내장 휴대폰'), wired: tx(ctx, '안내장 인터넷TV'), planNote: tx(ctx, '안내장 요금제 주의'),
    blocks, guide: tx(ctx, '요금제 안내'), gl: num(ctx, '가이드라인') > 0 ? tx(ctx, '안내장 가이드라인') : [],
    addNote: tx(ctx, '부가 주의'), addOff: ak ? { date: ymdK(addDays(input.today, ak)), d: ak } : null,
    adds: tx(ctx, '부가서비스'), mine: [c.ins, c.a1, c.a2, c.a3].map(pkName).filter(Boolean), warn: tx(ctx, '부가 경고'),
    tips: lx(ctx, '안내사항'), foot: tx(ctx, '안내장 아래 띠'),
  };
}

function agreePage(input, ctx, car) {
  const h1 = tx(ctx, '동의서 제목');
  return {
    key: 'n3', title: '필수 동의서', car,
    h1: h1.length ? h1 : line('유 · 무선 개통 신청 시 필수 동의서'),
    lead: tx(ctx, '동의서 머리말'), qs: lx(ctx, '동의서 질문'), law: tx(ctx, '동의서 경고'), ok: tx(ctx, '동의서 동의'),
    date: ymdK(input.today),
  };
}

function cardPage(input, ctx, car) {
  const { S } = input;
  const k = ctx.card;
  if (S.card === 'DC카드') {
    return {
      key: 'card', title: 'DC카드 안내장', car, kind: 'dc',
      card: { nm: k.name, tier: k.tier, disc: k.disc ? won(k.disc) : '' },
      body: tx(ctx, 'DC 본문'), ok: lx(ctx, 'DC 인정 조건'), no: lx(ctx, 'DC 미인정 조건'), agree: tx(ctx, 'DC 동의'),
    };
  }
  return {
    key: 'card', title: '제휴카드 안내장', car, kind: 'partner',
    head: tx(ctx, '제휴 머리'), conds: lx(ctx, '제휴 조건'), mine: k.amt ? { amt: won(k.amt), m: won(k.m) } : null,
    tips: lx(ctx, '제휴 안내사항'), support: tx(ctx, '제휴 지원금'), agree: tx(ctx, '제휴 동의'),
  };
}

function issuePage(input, ctx, car) {
  const { S, D } = input;
  const { r, t } = ctx;
  const I = cardMeta(D, S, r);
  const dc = cardDiscNow(D, S);
  const lt = S.card === '제휴카드';
  const cur = input.cur || {};
  const how = [I.qr ? '위 발급 QR을 휴대폰 카메라로 찍어 신청' : '', r[11] ? `${r[11]} 로 전화 신청` : ''].filter(Boolean);
  const rows = [
    ['카드 신청 전화', String(r[11] || ''), true],
    ['발급 방법', String(r[12] || '')],
    ['결제 구분', String(I.auto || '')],
    ['연회비', String(I.fee || '')],
    ['최소 결제 금액', I.min ? W(I.min) : ''],
    ['전월 실적', t ? `${t[0]}만 원 이상` : ''],
    ['월 할인', dc ? W(dc) : ''],
    ['할부 기간', lt ? `24개월${r[3] ? ` (이자율 ${r[3]}%)` : ''}` : ''],
    ['할인 총액', lt && dc ? `${W(dc * 24)} (24개월)` : ''],
  ].filter((x) => x[1]);
  return {
    key: 'card-issue', title: '카드 발급 안내', car,
    head: headOf(input, `${cur.car || ''} · ${S.card}`, '카드 발급 안내', ymdK(input.today)),
    img: String(r[10] || ''), nm: String(r[1] || ''), qr: String(I.qr || ''), qe: String(I.qe || ''),
    line: dc ? `전월 실적 ${t ? `${t[0]}만 원` : ''} 채우면 월 ${W(dc)} 할인${lt ? ` · 24개월 총 ${W(dc * 24)}` : ''}` : '',
    rows,
    steps: [
      `카드 신청: ${how.length ? how.join(' 또는 ') : r[12] || '카드사에 발급 신청'}`,
      '카드를 받으면 매장에 알려 주세요 (카드 등록·할인 적용 확인)',
      // 할인이 없는 카드(할부만)는 '월 0원 할인' 줄을 빼요(새 눈 검토 2).
      dc ? `${t ? `매달 전월 실적 ${t[0]}만 원 이상 쓰면` : '카드 조건을 채우면'} 월 ${W(dc)} 할인${lt ? ' (24개월)' : ''}` : '',
      '실적에 들어가지 않는 사용처는 아래 [상세 내용]과 카드사 안내를 꼭 확인해 주세요',
    ].filter(Boolean),
    ben: r[4] ? cardFmt(String(r[4]).slice(0, 1400)) : '',
    more: r[13] ? cardFmt(String(r[13]).slice(0, 900)) : '',
    // 혜택 · 상세 글은 앞부분만 찍혀요(글자 수 · 상자 높이에서 잘려요). 두 상자 위(발급 순서 아래)에 한 줄로 알려요.
    cut: r[4] || r[13] ? '※ 아래 글은 일부예요. 전체 혜택·실적 제외 항목은 카드사 안내에서 확인해 주세요' : '',
  };
}

/**
 * 고른 장(`keys`)의 모형 목록. 차례는 NOTICE_DOCS 차례이고 `card`는 카드 안내장 + 카드 발급 안내 두 장이에요.
 * 유선은 카드 발급 안내만 그려요. `kit`이 없으면 문구 칸은 비어요(카드 발급 안내는 문구를 쓰지 않아요).
 * input = {mode, cur, S, D, planRow, dev, detail, usim, store: {name, seller, phone, on}, today}.
 */
export function noticeModel(input, kit, keys) {
  if (!input || !input.S || !(mobile(input) || wired(input))) return [];
  const want = new Set(keys || []);
  const isW = wired(input);
  const car = isW ? W2CAR[input.S.wcar] || 'SKT' : input.S.car;
  const ctx = ctxOf(input, kit, car);
  const pages = [];
  for (const [k] of NOTICE_DOCS) {
    if (!want.has(k)) continue;
    if (k === 'card') {
      if (!ctx.r) continue;
      if (!isW) pages.push(cardPage(input, ctx, car));
      pages.push(issuePage(input, ctx, car));
      continue;
    }
    if (isW || !input.cur) continue;
    if (k === 'est') pages.push(estPage(input, ctx, car));
    if (k === 'n1') pages.push(notePage(input, ctx, car));
    if (k === 'n3') pages.push(agreePage(input, ctx, car));
  }
  return pages;
}

/** 미리 보기 견본의 유심 값(고른 것 → 상담 유심 칸 값). */
const SAMPLE_USIM = Object.freeze({ 새것: '새 유심', eSIM: 'eSIM', 기존: '기존' });

/**
 * [자료] 미리 보기의 지어낸 상담 값(설계 5-6): 그 통신사 첫 휴대폰 · 기기변경 · 할부 24 · 공시지원금 또는 선택약정 24 ·
 * 카드(그 통신사 첫 카드). 손님 값은 없어요. 자료에 단말이나 견적이 없으면 null.
 * o = {car: 'SKT'|'KT'|'LGUPLUS', card: '없음'|'DC카드'|'제휴카드', dc: '공시'|'선약', usim: '새것'(기본)|'eSIM'|'기존'}. D는 계산용 자료(prepare 결과)이고 고치지 않아요.
 */
export function noticeSample(D, o) {
  const C = D && D.car && D.car[o.car];
  const dev = C && (C.list || []).find((d) => GRP.m.includes(d.grp));
  if (!dev) return null;
  const S = settle(D, Object.assign(newState(), { car: o.car, devc: dev.code }));
  const steps = [['typ', 'chg'], ['pay', '할부']];
  if (o.dc === '선약') steps.push(['dcM', '24']);
  if (CARD_KINDS.includes(o.card)) steps.push(['card', o.card], ['cardSel', '0']);
  for (const [k, v] of steps) {
    apply(D, S, k, v);
    settle(D, S);
  }
  const Q = quote(D, S);
  if (!Q || !Q.cur) return null;
  const planRow = (C.plans || []).find((p) => p[0] === S.plan) || null;
  return { mode: 'm', cur: Q.cur, S, D, planRow, dev: { maker: dev.maker, grp: dev.grp, code: dev.code }, usim: Object.prototype.hasOwnProperty.call(SAMPLE_USIM, o.usim) ? SAMPLE_USIM[o.usim] : SAMPLE_USIM['새것'] };
}
