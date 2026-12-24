// 판매 ④ 단가표 계산 파일(정본). PC [상담]·[접수] 화면과 (계획 C) 앱이 같이 써요.
// 서버 `src/price/calc.rs`와 같은 규칙이고, 둘이 같은지는 정답 표 `pc/test/price-calc.json`으로 맞춰요.
// 화면(DOM)·저장소를 읽지 않아요. 돈은 원 단위 정수로 더하고 화면엔 '만'으로 보여요(0.5만 = 5,000원).
import { devNz, capOf, famOf } from './sales-calc.js';

export const REGIONS = ['서울', '충청', '세종'];
export const CARS = ['SK', 'KT', 'LG'];
export const TYPS = ['mnp', 'chg', 'new'];
const KEYS = ['table_id', 'region', 'car', 'typ', 'row', 'unjoined', 'conds', 'plan_fee'];
/** 안 든 부가·공통 조건 이름 수 한도(서버 PICK_MAX). */
export const PICK_MAX = 30;
const NAME_MAX = 80;
const MONEY_MAX = 100_000_000;
const NO_DEV = '단가표에서 이 기종을 찾지 못했어요';
const NO_CAP = '단가표에 이 용량이 없어요';

const isInt = v => typeof v === 'number' && Number.isInteger(v);
const own = (o, k) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);

function names(v) {
  if (!Array.isArray(v) || v.length > PICK_MAX) return null;
  const seen = new Set();
  for (const s of v) {
    if (typeof s !== 'string' || !s || [...s].length > NAME_MAX || /\p{Cc}/u.test(s) || seen.has(s)) return null;
    seen.add(s);
  }
  return [...v];
}

/** 고른 값 모양 검사(서버 `PriceReq::read`와 같아요). 틀리면 null. */
export function readReq(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
  const ks = Object.keys(v);
  if (ks.length !== KEYS.length || !KEYS.every(k => own(v, k))) return null;
  const { table_id: tid, region, car, typ, row, plan_fee: fee } = v;
  if (!isInt(tid) || tid < 1) return null;
  if (!REGIONS.includes(region) || !CARS.includes(car) || !TYPS.includes(typ)) return null;
  if (!isInt(row) || row < 1 || row > 0xffffffff) return null;
  if (!isInt(fee) || fee < 0 || fee >= MONEY_MAX) return null;
  const unjoined = names(v.unjoined);
  const conds = names(v.conds);
  if (!unjoined || !conds) return null;
  return { table_id: tid, region, car, typ, row, unjoined, conds, plan_fee: fee };
}

/** 원 → 만 글(부호는 음수만): -70000 → `-7만`, 5000 → `0.5만`, 0 → `0원`. */
export function manText(won) {
  if (!won) return '0원';
  const a = Math.abs(won);
  const whole = Math.floor(a / 10000);
  const rest = a % 10000;
  const t = rest ? `${whole}.${String(rest).padStart(4, '0').replace(/0+$/, '')}` : String(whole);
  return `${won < 0 ? '-' : ''}${t}만`;
}

/** 원 → 부호 붙은 만 글: 30000 → `+3만`, -5000 → `-0.5만`(서버 추가 조건 글과 같아요). */
export function signMan(won) {
  if (!won) return '+0만';
  const t = manText(won);
  return won < 0 ? t : `+${t}`;
}

const comma = n => `${n < 0 ? '-' : ''}${String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;

/** 접수 유형 → 단가표 유형 열쇠. */
export function typOf(saleTyp) {
  return { 이동: 'mnp', 기변: 'chg', 신규: 'new' }[String(saleTyp || '').trim()] || null;
}

/** 기종 이름 다듬기(설계 5-4): 상담 계산 파일의 devNz 뒤에 `galaxy`·`5g` 빼기. */
export function nz(name) {
  return devNz(name).replace(/galaxy|5g/g, '');
}

/** 이름 → [용량 뺀 다듬은 이름, 용량(`256GB` 꼴, 없으면 빈 글)]. */
function famCap(name) {
  const cap = capOf(String(name));
  const fam = String(name).replace(/(\d+)\s*(GB|TB)(?!\s*RAM)|\b(\d{3})G\b|\b([12])T\b/i, ' ');
  return [nz(fam), cap];
}

/** 단가표 이름 끝의 꼬리: `중가` · `저가` · `69,000원` · `중가 69,000원`(괄호 1 · 2 = 그 금액). */
const TIER = /\s+(?:(?:중가|저가)\s*(?:(\d{1,3}(?:,\d{3})+)원)?|(\d{1,3}(?:,\d{3})+)원)\s*$/;

/**
 * 단가표 이름 끝에 붙은 `중가` · `저가` · `69,000원` · `중가 69,000원`을 떼요(없으면 그대로). 시세표는 같은 기종을 중가 묶음에
 * '가상폰 FE 중가 69,000원'처럼 다른 이름으로 또 적어요(설계 5-2 10번).
 */
export const dropTier = name => String(name).replace(TIER, '');

/** 이름 끝에 적힌 요금제 월정액(원), 안 적혔으면 null. */
function tierFee(name) {
  const m = TIER.exec(String(name));
  const won = m && (m[1] || m[2]);
  return won ? Number(won.replace(/,/g, '')) : null;
}

/**
 * 그 통신사 단말 모두 → [{code, fam, cap}](가장 작은 용량인지 볼 때). 상담 목록에서 숨긴 단말(품절 …)도 들어요: 용량을 안 적은
 * 단가표 줄은 '남은 것 가운데'가 아니라 그 기종의 가장 작은 용량 값이에요(설치 전 점검 PCCONSULT-3).
 */
export function allDevs(C) {
  if (!C) return null;
  return [...(C.list || []), ...(C.devs || []).map(d => ({ code: d[0], fam: famOf(d[1]), cap: capOf(d[1]) }))];
}

/**
 * 상담 단말에 맞는 단가표 줄들(블록 차례). dev = {name, cap, minCap}. 짝(matches)이 있으면 그 이름이 같은 줄,
 * 없으면 다듬은 이름이 같고 용량이 같은 줄(단가표 이름에 용량이 없으면 그 기종의 가장 작은 용량일 때만). 둘 다 이름 끝의
 * 중가 · 저가 · 요금(dropTier)은 떼고도 견줘요: 싼 요금제 묶음의 줄도 조건으로 고를 수 있게(설치 전 점검 SRVSALES-3).
 * fee(조건 월정액)는 이름 끝에 적힌 금액이 먼저예요: 그 줄만의 조건이라 블록 머리의 월정액과 다르거나 머리에는 없을 수 있어요.
 * 둘 다 적혀 있고 다르면 머리의 월정액을 alt로 같이 줘요(아니면 null): 충청 · 세종은 통신사 셋이 이름 칸 하나를 같이 써서 이름의
 * 금액이 그 통신사 것이 아닐 수 있어요.
 * → {rows: [{row, name, head, cond, fee, alt}], why}
 */
export function rowsFor(book, region, car, dev, matches) {
  const R = book && book.regions && own(book.regions, region) ? book.regions[region] : null;
  const pair = (matches || []).find(m => m.dev === dev.name);
  const [dFam, dCapRaw] = famCap(dev.name);
  const dCap = dev.cap || dCapRaw;
  const rows = [];
  let famHit = false;
  for (const b of (R && R.blocks) || []) {
    for (const r of b.rows) {
      const name = r.names[car];
      if (!name) continue;
      let ok;
      if (pair) ok = name === pair.name || dropTier(name) === pair.name;
      else {
        const [tFam, tCap] = famCap(dropTier(name));
        if (tFam !== dFam) continue;
        famHit = true;
        ok = tCap ? tCap === dCap : !!dev.minCap;
      }
      if (!ok) continue;
      const top = own(b.fee, car) ? b.fee[car] : null;
      const fee = tierFee(name) ?? top;
      rows.push({ row: r.row, name, head: b.head, cond: own(b.cond, car) ? b.cond[car] : null, fee, alt: top !== fee ? top : null });
    }
  }
  if (rows.length) return { rows, why: null };
  return { rows: [], why: famHit ? NO_CAP : NO_DEV };
}

/** 처음 고를 줄: 조건 월정액(fee)이 상담 요금제 월정액과 같은 줄 → 머리의 다른 월정액(alt)이 같은 줄 → 맨 위. */
export function pickRow(rows, planFee) {
  if (!rows || !rows.length) return null;
  return rows.find(r => r.fee === planFee) || rows.find(r => r.alt === planFee) || rows[0];
}

const bare = s => String(s || '').replace(/\s+/g, '');

/** 부가 체크 처음 값(설계 5-5): {단가표 부가 이름: 가입했는지}. 그 통신사 부가만. */
export function addonInit(addons, car, consultNames, hasIns) {
  const mine = (consultNames || []).map(bare).filter(Boolean);
  const out = {};
  for (const a of addons || []) {
    if (a.car !== car) continue;
    const n = bare(a.name);
    out[a.name] = /보험/.test(a.name) ? !!hasIns : mine.some(m => m.includes(n) || n.includes(m));
  }
  return out;
}

/** 이름이 같은 공통 조건 중 이 통신사·대리점·유형에 맞는 줄(대리점 정한 줄 > 통신사 정한 줄 > 모두). */
function condFor(conf, name, car, agency, typ) {
  let best = null;
  let score = -1;
  for (const c of (conf && conf.conds) || []) {
    if (c.name !== name) continue;
    if (c.car && c.car !== car) continue;
    if (c.agency && c.agency !== agency) continue;
    if (c.typ !== 'all' && c.typ !== typ) continue;
    const s = (c.agency ? 2 : 0) + (c.car ? 1 : 0);
    if (s > score) {
      best = c;
      score = s;
    }
  }
  return best;
}

/** 상담 칸에 보일 공통 조건: 이름마다 하나(설정 차례). 대리점이 빈 글이면 대리점을 정하지 않은 줄만 맞아요. */
export function condsFor(conf, car, typ, agency) {
  const out = [];
  const seen = new Set();
  for (const c of (conf && conf.conds) || []) {
    if (seen.has(c.name)) continue;
    const hit = condFor(conf, c.name, car, agency || '', typ);
    if (!hit) continue;
    seen.add(c.name);
    out.push({ name: hit.name, add: hit.add, memo: hit.memo || '' });
  }
  return out;
}

/**
 * 단가표 지역 처음 값: 내 매장 지역 → 마지막에 고른 지역 → 서울. `off`면 쓰지 않아요.
 * 내 매장 지역이 판에 없으면 다른 지역 표로 넘어가지 않고 까닭을 돌려줘요(세종 매장이 서울 가격을 보면 안 돼요).
 * 오늘 매장이 없는 사람(개통실 · 관리자)만 판에 없으면 판의 첫 지역이에요.
 */
export function regionOf(myRegion, last, regions) {
  if (myRegion === 'off') return { region: null, why: '이 매장은 단가표를 쓰지 않아요' };
  const want = myRegion || last || '서울';
  const list = regions || [];
  if (myRegion && list.length && !list.includes(myRegion)) {
    return { region: null, why: `이 단가표에 ${myRegion} 시세표가 없어요. 관리자에게 알려 주세요` };
  }
  return { region: list.includes(want) ? want : list[0] || null, why: list.length ? null : '단가표가 아직 없어요' };
}

/** 받은 돈 경고(사장님 2026-12-19: 경고만): 받을 금액(음수면 0)과 받은 돈이 다르면 한 줄. */
export function paidWarn(total, paid) {
  if (total === null || total === undefined) return null;
  const want = Math.max(total, 0);
  const got = Number(paid) || 0;
  return want === got ? null : `단가표 기준 받을 금액 ${comma(want)}원과 받은 돈 ${comma(got)}원이 달라요`;
}

/** 판 하나로 계산(서버 `price::calc::quote`와 같아요). 판에 없는 지역·줄, 그 통신사 이름이 없는 줄, 그 통신사에 없는 부가는 throw. */
export function quote(book, tableAt, conf, req, agency) {
  const R = book && book.regions && own(book.regions, req.region) ? book.regions[req.region] : null;
  if (!R) throw new Error('region');
  let block = null;
  let prow = null;
  for (const b of R.blocks) {
    prow = b.rows.find(r => r.row === req.row);
    if (prow) {
      block = b;
      break;
    }
  }
  if (!prow) throw new Error('row');
  if (!own(prow.names, req.car)) throw new Error('car');
  const name = prow.names[req.car];
  const cell = own(prow.cells, req.car) && own(prow.cells[req.car], req.typ) ? prow.cells[req.car][req.typ] : undefined;
  let base = null;
  let why = null;
  if (typeof cell === 'number') base = cell;
  else if (cell === '없음' || cell === '문의') why = cell;
  else why = '가격 없음';
  let sum = 0;
  const unjoined = req.unjoined.map(u => {
    const a = R.addons.find(x => x.car === req.car && x.name === u);
    if (!a) throw new Error('unjoined');
    sum += a.add || 0;
    return { name: a.name, add: a.add };
  });
  const extra = [];
  for (const x of (conf && conf.extra) || []) {
    if (x.car === req.car && x.agency === agency && x.name === name && x.fee === req.plan_fee && (x.typ === 'all' || x.typ === req.typ)) {
      sum += x.add;
      extra.push({ text: `${comma(x.fee)} 요금제 ${signMan(x.add)}`, add: x.add, memo: x.memo || '' });
    }
  }
  const conds = req.conds.map(c => {
    const hit = condFor(conf, c, req.car, agency, req.typ);
    if (!hit) return { name: c, add: null, memo: '설정에 없는 조건' };
    sum += hit.add;
    return { name: c, add: hit.add, memo: hit.memo || '' };
  });
  return {
    table_id: req.table_id,
    table_at: tableAt,
    region: req.region,
    car: req.car,
    typ: req.typ,
    row: req.row,
    name,
    cond: own(block.cond, req.car) ? block.cond[req.car] : null,
    base,
    why,
    unjoined,
    extra,
    conds,
    plan_fee: req.plan_fee,
    total: base === null ? null : base + sum,
  };
}
