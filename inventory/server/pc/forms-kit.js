// 판매 ③ 서식지: 위치표(약속 1-1) 검사 · 서식 고르기(1-4, 설계 5-3) · 칸 조건과 칸 글(1-2·1-3) ·
// 연령 · 매장명 · 인쇄 바뀜(설계 5-6). DOM 없는 순수 함수예요.
// 검사는 서버(src/forms/kit.rs check)와 같은 차례·같은 글이고, 화면은 조건 안의 정규식(ins:·dev:·comb:)이
// 열리는지도 봐요. 정답은 pc/test/forms-kit-check.json.

export const KIT_MSG = Object.freeze({
  KIND: '위치표 파일이 아니에요',
  UNKNOWN: '모르는 열쇠예요',
  NEED: '꼭 있어야 해요',
  SHAPE: '모양이 틀렸어요',
  LONG: '너무 길어요',
  MANY: '너무 많아요',
  RANGE: '범위를 벗어났어요',
  PATH: '그림 경로가 틀렸어요',
  NO_DOC: '없는 서식이에요',
  CAR: '통신사가 서식과 달라요',
  REGEX: '정규식을 열 수 없어요',
});

export const KIT_CARS = Object.freeze(['SKT', 'KT', 'LGUPLUS', 'WSKB', 'WKT', 'WLGUPLUS']);

const KIND = 'gp-forms';
const TOP_KEYS = ['kind', 'v', 'store_fmt', 'docs', 'rules'];
const DOC_KEYS = ['n', 'car', 'youth', 'only', 'p'];
const PAGE_SET_KEYS = ['top', 'if'];
const LIM = {
  docs: 300, docPages: 20, pages: 1000, pageItems: 300, items: 20000, rules: 500,
  only: 10, v: 40, name: 80, k: 200, col: 80, path: 200, fmt: 40,
};
const RE_WORDS = ['ins:', 'dev:', 'comb:'];

class Fault {
  constructor(field, msg) {
    this.field = field;
    this.msg = msg;
  }
}

function bad(field, msg) {
  throw new Fault(field, msg);
}

const at = (base, key) => (base === '' ? String(key) : base + '.' + key);
const chars = (s) => [...s].length;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// 서버의 열쇠 차례(UTF-8 바이트 차례 = 코드 포인트 차례)와 같게 늘어놓아요.
function cmpCp(a, b) {
  const A = [...a];
  const B = [...b];
  for (let i = 0; i < Math.min(A.length, B.length); i++) {
    const d = A[i].codePointAt(0) - B[i].codePointAt(0);
    if (d !== 0) return d;
  }
  return A.length - B.length;
}
const keysOf = (o) => Object.keys(o).sort(cmpCp);

// 어디든 유한하지 않은 수(1e999 같은)가 있으면 서버는 읽지 못해요 → 화면도 ('', 모양).
function allFinite(root) {
  const stack = [root];
  while (stack.length) {
    const v = stack.pop();
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) return false;
    } else if (Array.isArray(v)) {
      for (const x of v) stack.push(x);
    } else if (isObj(v)) {
      for (const k of Object.keys(v)) stack.push(v[k]);
    }
  }
  return true;
}

export const isDocKey = (s) => typeof s === 'string' && /^[A-Z][A-Z0-9_]{1,39}$/.test(s);
const isV = (s) => /^[A-Za-z0-9._-]+$/.test(s);

function pathOk(s) {
  if (s.startsWith('/') || s.includes('..') || s.includes('//')) return false;
  const i = s.indexOf('?');
  const head = i < 0 ? s : s.slice(0, i);
  if (!/^[A-Za-z0-9_./-]+$/.test(head)) return false;
  return i < 0 || /^[A-Za-z0-9_.=&-]{1,40}$/.test(s.slice(i + 1));
}

// 정규식을 열어 봐요. 사본처럼 대소문자를 가려요(깃발 없음). 못 열면 null.
function reOf(src) {
  try {
    return new RegExp(src);
  } catch {
    return null;
  }
}

// 조건 글 조각마다 ins:·dev:·comb: 뒤를 정규식으로 열어 봐요. seps: 규칙은 '&', 칸·장은 ',' '&'.
function reOk(cond, seps) {
  for (const raw of cond.split(seps)) {
    const t = raw.startsWith('!') ? raw.slice(1) : raw;
    const w = RE_WORDS.find((p) => t.startsWith(p));
    if (!w) continue;
    if (!reOf(t.slice(w.length))) return false;
  }
  return true;
}
const SEP_ITEM = /[,&]/;
const SEP_RULE = '&';

// 칸 값 k(약속 1-2) 안의 조건들.
function kCondsOk(k) {
  if (k.startsWith('?')) return reOk(k.slice(1), SEP_ITEM);
  if (k.startsWith('#') || k.startsWith('=')) return true;
  if (k.indexOf('>') > 0) {
    for (const piece of k.split(',')) {
      const j = piece.lastIndexOf('>');
      if (j > 0 && !reOk(piece.slice(0, j), SEP_ITEM)) return false;
    }
  }
  return true;
}

function unknown(o, allowed, base) {
  const k = keysOf(o).find((x) => !allowed.includes(x));
  if (k !== undefined) bad(at(base, k), KIT_MSG.UNKNOWN);
}

function needText(o, key, field, max, emptyMsg) {
  if (!has(o, key)) bad(field, KIT_MSG.NEED);
  const s = o[key];
  if (typeof s !== 'string') bad(field, KIT_MSG.SHAPE);
  if (s === '') bad(field, emptyMsg);
  if (chars(s) > max) bad(field, KIT_MSG.LONG);
  return s;
}

function optText(v, field, max) {
  if (v === undefined || v === null) return;
  if (typeof v !== 'string') bad(field, KIT_MSG.SHAPE);
  if (chars(v) > max) bad(field, KIT_MSG.LONG);
}

function num(v, field, lo, hi) {
  if (typeof v !== 'number') bad(field, KIT_MSG.SHAPE);
  if (!Number.isFinite(v) || v < lo || v > hi) bad(field, KIT_MSG.RANGE);
}

function checkItem(a, base) {
  if (!Array.isArray(a) || a.length < 6 || a.length > 8) bad(base, KIT_MSG.SHAPE);
  for (let i = 0; i < 4; i++) num(a[i], at(base, i), -50, 2000);
  if (!(a[4] === null || ['', 'l', 'c', 'r'].includes(a[4]))) bad(at(base, 4), KIT_MSG.SHAPE);
  const kf = at(base, 5);
  const k = a[5];
  if (typeof k !== 'string') bad(kf, KIT_MSG.SHAPE);
  if (k === '') bad(kf, KIT_MSG.NEED);
  if (chars(k) > LIM.k) bad(kf, KIT_MSG.LONG);
  if (!kCondsOk(k)) bad(kf, KIT_MSG.REGEX);
  optText(a[6], at(base, 6), LIM.k);
  if (k.startsWith('#') && typeof a[6] === 'string' && !reOk(a[6], SEP_ITEM)) {
    bad(at(base, 6), KIT_MSG.REGEX);
  }
  optText(a[7], at(base, 7), LIM.col);
}

function checkPage(a, base) {
  if (!Array.isArray(a) || (a.length !== 2 && a.length !== 3)) bad(base, KIT_MSG.SHAPE);
  const pf = at(base, 0);
  if (typeof a[0] !== 'string') bad(pf, KIT_MSG.SHAPE);
  if (chars(a[0]) > LIM.path) bad(pf, KIT_MSG.LONG);
  if (!pathOk(a[0])) bad(pf, KIT_MSG.PATH);
  const itf = at(base, 1);
  const items = a[1];
  if (!Array.isArray(items)) bad(itf, KIT_MSG.SHAPE);
  if (items.length > LIM.pageItems) bad(itf, KIT_MSG.MANY);
  items.forEach((it, j) => checkItem(it, at(itf, j)));
  if (a.length === 3) {
    const sf = at(base, 2);
    const set = a[2];
    if (!isObj(set)) bad(sf, KIT_MSG.SHAPE);
    unknown(set, PAGE_SET_KEYS, sf);
    if (has(set, 'top')) num(set.top, at(sf, 'top'), -200, 400);
    if (has(set, 'if')) {
      const c = set.if;
      const cf = at(sf, 'if');
      if (typeof c !== 'string') bad(cf, KIT_MSG.SHAPE);
      if (chars(c) > LIM.k) bad(cf, KIT_MSG.LONG);
      if (!reOk(c, SEP_ITEM)) bad(cf, KIT_MSG.REGEX);
    }
  }
  return items.length;
}

function checkDoc(d, base) {
  if (!isObj(d)) bad(base, KIT_MSG.SHAPE);
  unknown(d, DOC_KEYS, base);
  needText(d, 'n', at(base, 'n'), LIM.name, KIT_MSG.NEED);
  const cf = at(base, 'car');
  if (!has(d, 'car')) bad(cf, KIT_MSG.NEED);
  if (!KIT_CARS.includes(d.car)) bad(cf, KIT_MSG.SHAPE);
  if (has(d, 'youth') && typeof d.youth !== 'boolean') bad(at(base, 'youth'), KIT_MSG.SHAPE);
  if (has(d, 'only')) {
    const of = at(base, 'only');
    const list = d.only;
    if (!Array.isArray(list) || list.length === 0) bad(of, KIT_MSG.SHAPE);
    if (list.length > LIM.only) bad(of, KIT_MSG.MANY);
    list.forEach((t, i) => {
      if (typeof t !== 'string' || !/^[a-z]{1,12}$/.test(t)) bad(at(of, i), KIT_MSG.SHAPE);
    });
  }
  const pf = at(base, 'p');
  if (!has(d, 'p')) bad(pf, KIT_MSG.NEED);
  const pages = d.p;
  if (!Array.isArray(pages)) bad(pf, KIT_MSG.SHAPE);
  if (pages.length === 0) bad(pf, KIT_MSG.NEED);
  if (pages.length > LIM.docPages) bad(pf, KIT_MSG.MANY);
  let items = 0;
  pages.forEach((p, i) => {
    items += checkPage(p, at(pf, i));
  });
  return { car: d.car, pages: pages.length, items };
}

function checkRule(a, base, cars) {
  if (!Array.isArray(a) || a.length !== 5) bad(base, KIT_MSG.SHAPE);
  const oneOf = (i, list) => {
    if (typeof a[i] !== 'string' || !list.includes(a[i])) bad(at(base, i), KIT_MSG.SHAPE);
    return a[i];
  };
  const car = oneOf(0, KIT_CARS);
  oneOf(1, ['*', 'new', 'mnp', 'chg']);
  oneOf(2, ['*', 'gs', 'sy']);
  const df = at(base, 3);
  if (typeof a[3] !== 'string') bad(df, KIT_MSG.SHAPE);
  if (!cars.has(a[3])) bad(df, KIT_MSG.NO_DOC);
  if (cars.get(a[3]) !== car) bad(df, KIT_MSG.CAR);
  const cf = at(base, 4);
  if (typeof a[4] !== 'string') bad(cf, KIT_MSG.SHAPE);
  if (chars(a[4]) > LIM.k) bad(cf, KIT_MSG.LONG);
  if (!reOk(a[4], SEP_RULE)) bad(cf, KIT_MSG.REGEX);
}

function walk(o) {
  if (!isObj(o) || !allFinite(o)) bad('', KIT_MSG.SHAPE);
  if (o.kind !== KIND) bad('kind', KIT_MSG.KIND);
  unknown(o, TOP_KEYS, '');
  const v = needText(o, 'v', 'v', LIM.v, KIT_MSG.SHAPE);
  if (!isV(v)) bad('v', KIT_MSG.SHAPE);
  if (!has(o, 'store_fmt')) bad('store_fmt', KIT_MSG.NEED);
  const fmt = o.store_fmt;
  if (typeof fmt !== 'string') bad('store_fmt', KIT_MSG.SHAPE);
  if (chars(fmt) > LIM.fmt) bad('store_fmt', KIT_MSG.LONG);
  if (fmt.split('{매장}').length - 1 > 1) bad('store_fmt', KIT_MSG.SHAPE);
  if (!has(o, 'docs')) bad('docs', KIT_MSG.NEED);
  const docs = o.docs;
  if (!isObj(docs)) bad('docs', KIT_MSG.SHAPE);
  const keys = keysOf(docs);
  if (keys.length === 0) bad('docs', KIT_MSG.NEED);
  if (keys.length > LIM.docs) bad('docs', KIT_MSG.MANY);
  const cars = new Map();
  let pages = 0;
  let items = 0;
  for (const key of keys) {
    const base = at('docs', key);
    if (!isDocKey(key)) bad(base, KIT_MSG.SHAPE);
    const r = checkDoc(docs[key], base);
    cars.set(key, r.car);
    pages += r.pages;
    items += r.items;
  }
  if (pages > LIM.pages || items > LIM.items) bad('docs', KIT_MSG.MANY);
  if (!has(o, 'rules')) bad('rules', KIT_MSG.NEED);
  const rules = o.rules;
  if (!Array.isArray(rules)) bad('rules', KIT_MSG.SHAPE);
  if (rules.length > LIM.rules) bad('rules', KIT_MSG.MANY);
  rules.forEach((r, i) => checkRule(r, at('rules', i), cars));
}

/** 위치표 객체를 검사해요. 맞으면 null, 틀리면 처음 걸린 곳 하나 {field, msg}. */
export function checkKit(obj) {
  try {
    walk(obj);
    return null;
  } catch (e) {
    if (e instanceof Fault) return { field: e.field, msg: e.msg };
    throw e;
  }
}

// ---------------- 고르기 (약속 1-4 · 설계 5-3) ----------------

/** 이름 다듬기(약속 1-5 pkName): 앞뒤 빈칸을 빼고, '없음'·'미가입'·'-'·'.'·빈 글이면 ''. */
export function pkName(v) {
  const s = String(v == null ? '' : v).trim();
  return /^(없음|미가입|-|\.)?$/.test(s) ? '' : s;
}

const reTest = (src, text) => {
  const re = reOf(src);
  return !!re && re.test(text);
};

// '&'로 나눈 것이 모두 맞아야 해요. 앞에 '!'면 반대. 빈 글은 늘 맞아요.
const ruleOk = (s, one) => !s || s.split('&').every((p) => (p[0] === '!' ? !one(p.slice(1)) : one(p)));

function mobileOne(st, youth) {
  const ins = pkName(st.ins);
  const dev = String(st.devCode == null ? '' : st.devCode);
  return (w) => {
    if (w === 'hal') return !!st.hal;
    if (w === 'hyun') return !st.hal;
    if (w === 'apple') return !!st.apple;
    if (w === 'tablet') return !!st.tablet;
    if (w === 'sec') return st.mode === 's' || !!st.sec;
    if (w === 'g5') return !!st.g5;
    if (w === 'youth') return youth;
    if (w.startsWith('ins:')) return !!ins && reTest(w.slice(4), ins);
    if (w.startsWith('dev:')) return reTest(w.slice(4), dev);
    return false;
  };
}

function wiredOne(st) {
  const comb = pkName(st.comb);
  return (w) => {
    if (w === 'inet') return !!st.inet;
    if (w === 'tv') return !!st.tv;
    if (w === 'tv2') return !!st.tv2;
    if (w === 'comb') return !!comb;
    if (w === 'wnew') return !st.wre;
    if (w === 'wre') return !!st.wre;
    if (w === 'os') return !!st.os;
    if (w.startsWith('comb:')) return !!comb && reTest(w.slice(5), comb);
    return false;
  };
}

const kitCar = (st) => (st.mode === 'w' ? 'W' + (st.wcar || '') : st.car || '');
const docsOf = (kit) => (kit && isObj(kit.docs) ? kit.docs : {});
const rulesOf = (kit) => (kit && Array.isArray(kit.rules) ? kit.rules : []);

// 그 통신사에 청소년 서식이 있는지. 없으면 청소년도 성인 서식으로 골라요(설계 5-3).
function hasYouth(kit, car) {
  const docs = docsOf(kit);
  return Object.keys(docs).some((k) => docs[k].car === car && docs[k].youth === true);
}

function pickWith(kit, st, youth) {
  const car = kitCar(st);
  const one = st.mode === 'w' ? wiredOne(st) : mobileOne(st, youth);
  const out = [];
  for (const r of rulesOf(kit)) {
    if (r[0] !== car) continue;
    if (st.mode !== 'w') {
      if (r[1] !== '*' && r[1] !== st.typ) continue;
      if (r[2] !== '*' && r[2] !== st.dc) continue;
    }
    if (!ruleOk(r[4], one)) continue;
    if (!out.includes(r[3]) && has(docsOf(kit), r[3])) out.push(r[3]);
  }
  return out;
}

const youthOf = (kit, st) => st.mode !== 'w' && !!st.youth && hasYouth(kit, kitCar(st));

/** 규칙으로 고른 서식 열쇠(규칙 차례, 겹치면 처음 것만). */
export function pickDocs(kit, st) {
  return pickWith(kit, st, youthOf(kit, st));
}

export const LIST_NOTE = Object.freeze({
  FALLBACK: '청소년 서식지가 아직 없어서 성인 서식지로 나가요',
  NO_YOUTH_INS: '청소년 보험 서식지가 없어요',
  AUTO: '연령은 손님 구분·주민번호로 골라 두었어요',
});

/**
 * 인쇄 창 목록: 고른 서식(규칙 차례, 체크) 다음 그 통신사의 나머지 '(추가)'(위치표 차례).
 * 성인: 청소년 서식이 아닌 것 중 only가 맞는 것. 청소년: 성인 전용('!youth' 규칙뿐)이 아닌 것 중 only가
 * 맞는 것 + 성인이면 골랐을 보험 서식(only에 ins). 유선: 그 유선 통신사의 서식 전부.
 */
export function listDocs(kit, st) {
  if (!kit) return { rows: [], notes: [] };
  const docs = docsOf(kit);
  const rules = rulesOf(kit);
  const car = kitCar(st);
  const youth = youthOf(kit, st);
  const pick = pickWith(kit, st, youth);
  let show;
  if (st.mode === 'w') {
    show = () => true;
  } else {
    const adultOnly = (k) => {
      const rs = rules.filter((r) => r[3] === k);
      return rs.length > 0 && rs.every((r) => /(^|&)!youth(&|$)/.test(r[4] || ''));
    };
    const insAdult = youth
      ? pickWith(kit, st, false).filter((k) => (docs[k].only || []).includes('ins'))
      : [];
    show = (k) => {
      if (insAdult.includes(k)) return true;
      const d = docs[k];
      if (d.only && !d.only.includes(st.typ)) return false;
      return youth ? !adultOnly(k) : d.youth !== true;
    };
  }
  const extra = Object.keys(docs).filter((k) => docs[k].car === car && !pick.includes(k) && show(k));
  const row = (k, picked) => ({
    key: k,
    name: docs[k].n,
    picked,
    extra: !picked,
    pages: Array.isArray(docs[k].p) ? docs[k].p.length : 0,
  });
  const rows = pick.map((k) => row(k, true)).concat(extra.map((k) => row(k, false)));
  const notes = [];
  if (st.mode !== 'w' && st.youth) {
    if (!youth) notes.push(LIST_NOTE.FALLBACK);
    const ins = pkName(st.ins);
    if (youth && ins && rules.some((r) => r[0] === car && /(^|&)ins:/.test(r[4] || '') && /!youth/.test(r[4] || ''))) {
      notes.push(LIST_NOTE.NO_YOUTH_INS);
    }
    if (st.ageAuto === '청소년') notes.push(LIST_NOTE.AUTO);
  }
  return { rows, notes };
}

// ---------------- 칸 조건 · 칸 글 (약속 1-2 · 1-3) ----------------

const NAME_COND = /^(\w+)([*!]?)=(.*)$/;

function condOne(s, vals, c, n, hit) {
  if (s.endsWith('~')) {
    const f = s.slice(0, -1);
    return !!(vals && vals[f]) && !(hit && hit[f]);
  }
  const m = NAME_COND.exec(s);
  if (!m) return !!(c && c[s]);
  const v = n ? n[m[1]] : '';
  if (!v) return false;
  const alts = m[3].split('|');
  if (m[2] === '*') return alts.some((a) => v.includes(a));
  if (m[2] === '!') return !alts.some((a) => v.includes(a));
  return alts.includes(v);
}

/** 조건 글(1-3): ','로 나눈 묶음 중 하나라도, 묶음 안은 '&'로 나눈 것이 모두. 빈 글은 거짓이에요. */
export function cond(s, vals, c, n, hit) {
  return String(s)
    .split(',')
    .some((g) => g.split('&').every((x) => condOne(x, vals, c, n, hit)));
}

/** 장마다 '?조건' 칸(‘~’ 없는 것) 중 맞는 묶음의 '<이름>=…' 조각 이름에 1. */
export function hitOf(items, vals, c, n) {
  const hit = {};
  for (const it of items || []) {
    const k = it && it[5];
    if (typeof k !== 'string' || k[0] !== '?' || k.includes('~')) continue;
    for (const g of k.slice(1).split(',')) {
      const parts = g.split('&');
      if (!parts.every((x) => condOne(x, vals, c, n, hit))) continue;
      for (const x of parts) {
        const m = /^(\w+)=/.exec(x);
        if (m) hit[m[1]] = 1;
      }
    }
  }
  return hit;
}

const textVal = (v) => (v == null ? '' : String(v));

/** 글자 칸에 찍을 글(1-2). 칠·체크 칸이거나 빈 값이면 null. */
export function textOf(k, vals, c, n, hit) {
  if (typeof k !== 'string' || k === '' || k[0] === '#' || k[0] === '?') return null;
  const V = vals || {};
  let t;
  if (k[0] === '=') {
    t = k.slice(1);
  } else if (k.indexOf('>') > 0) {
    t = k
      .split(',')
      .map((p) => {
        const i = p.lastIndexOf('>');
        const f = p.slice(i + 1);
        if (!cond(p.slice(0, i), V, c, n, hit)) return '';
        return f[0] === '=' ? f.slice(1) : textVal(V[f]);
      })
      .filter(Boolean)
      .join(' / ');
  } else if (k.endsWith('~')) {
    const f = k.slice(0, -1);
    t = hit && hit[f] ? '' : textVal(V[f]);
  } else {
    t = textVal(V[k]);
  }
  return t === '' ? null : t;
}

// ---------------- 연령 · 매장명 · 대리점 · 인쇄 바뀜 ----------------

/**
 * 인쇄 창 연령의 기본값(설계 5-3). 미성년자 → 청소년, 법인 → 성인(법인번호로 나이를 재지 않아요).
 * 그 밖은 주민번호 7번째 자리로 세기(1·2·5·6 → 1900, 3·4·7·8 → 2000, 9·0 → 1800)를 정해 만 19세
 * 아래면 청소년. 못 읽으면 성인. today는 'YYYY-MM-DD'(한국 날짜).
 */
export function ageOf(kind, rrn, today) {
  if (kind === '미성년자') return '청소년';
  if (kind === '법인') return '성인';
  const d = String(rrn == null ? '' : rrn).replace(/\D/g, '');
  const t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(today || ''));
  if (d.length < 7 || !t) return '성인';
  const g = Number(d[6]);
  const cen = [3, 4, 7, 8].includes(g) ? 2000 : g === 9 || g === 0 ? 1800 : 1900;
  // 사본처럼 날짜 넘침(13월 등)은 Date가 굴려요.
  const bd = new Date(Date.UTC(cen + Number(d.slice(0, 2)), Number(d.slice(2, 4)) - 1, Number(d.slice(4, 6))));
  const ty = Number(t[1]);
  const tm = Number(t[2]) - 1;
  const td = Number(t[3]);
  let age = ty - bd.getUTCFullYear();
  if (tm < bd.getUTCMonth() || (tm === bd.getUTCMonth() && td < bd.getUTCDate())) age -= 1;
  return age < 19 ? '청소년' : '성인';
}

/** 서식지 매장명(설계 5-4): 그 매장의 form_name, 비면 storeFmt의 {매장}에 위치 이름. 모르는 매장은 ''. */
export function storeName(conf, storeFmt, placeId) {
  const s = conf && Array.isArray(conf.stores) ? conf.stores.find((x) => x.place_id === placeId) : null;
  if (!s) return '';
  if (s.form_name) return s.form_name;
  return String(storeFmt || '').replace('{매장}', s.name || '');
}

/** 설정의 대리점 서식지 이름(carShort: SK·KT·LG 등). 없으면 ''. */
export function agencyForm(conf, carShort, agency) {
  const list = conf && conf.agencies && Array.isArray(conf.agencies[carShort]) ? conf.agencies[carShort] : [];
  const a = list.find((x) => x.name === agency);
  return a && a.form ? a.form : '';
}

/** 인쇄 지문 견주기(설계 5-6): a(인쇄 때)에서 값이 있던 이름 중 b(지금)와 다른 것, a의 차례. */
export function diffPrint(a, b) {
  const B = b || {};
  return Object.keys(a || {}).filter((k) => textVal(a[k]) !== '' && textVal(a[k]) !== textVal(B[k]));
}
