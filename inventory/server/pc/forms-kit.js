// 판매 ③ 서식지: 위치표(약속 1-1) 검사. 서버(src/forms/kit.rs check)와 같은 차례·같은 글이고,
// 화면은 조건 안의 정규식(ins:·dev:·comb:)이 열리는지도 봐요. 정답은 pc/test/forms-kit-check.json.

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
  only: 10, v: 40, name: 80, k: 200, col: 40, path: 200, fmt: 40,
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

// 조건 글 조각마다 ins:·dev:·comb: 뒤를 정규식으로 열어 봐요. seps: 규칙은 '&', 칸·장은 ',' '&'.
function reOk(cond, seps) {
  for (const raw of cond.split(seps)) {
    const t = raw.startsWith('!') ? raw.slice(1) : raw;
    const w = RE_WORDS.find((p) => t.startsWith(p));
    if (!w) continue;
    try {
      new RegExp(t.slice(w.length), 'i');
    } catch {
      return false;
    }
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
