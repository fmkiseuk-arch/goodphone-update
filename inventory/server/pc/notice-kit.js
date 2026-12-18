// 판매 ③-2 견적서·안내장: 안내장 문구 파일(설계 5-2) 검사 · 통신사 고르기 · 숫자 항목 · 글 꾸미기와 토큰 풀기.
// DOM 없는 순수 함수예요. 검사는 서버(src/notice/kit.rs check)와 같은 차례·같은 글이고, 화면은 그다음
// 글마다 { } 짝 → 토큰 이름 → 꾸미기 표지 짝을 더 봐요. 정답은 pc/test/notice-kit-check.json.
import { addDays, won } from './sales-calc.js';

export const NOTICE_MSG = Object.freeze({
  KIND: '안내장 문구 파일이 아니에요',
  UNKNOWN: '모르는 열쇠예요',
  ITEM: '모르는 항목이에요',
  CAR: '모르는 통신사예요',
  NEED: '꼭 있어야 해요',
  SHAPE: '모양이 틀렸어요',
  LONG: '너무 길어요',
  MANY: '너무 많아요',
  RANGE: '범위를 벗어났어요',
  TOKEN: '모르는 토큰이에요',
  BRACE: '{ } 짝이 안 맞아요',
  MARK: '꾸미기 표지 짝이 안 맞아요',
});

const N = 'num';
const T = 'text';
const L = 'list';
/** 문구 파일 크기(UTF-8 바이트) 한도: 서버 limits::NOTICE_KIT_MAX(256KB)와 같아요. */
export const NOTICE_MAX_BYTES = 262144;

/** 항목 이름 → 종류(설계 5-2 표, 서버 ITEMS와 같아요). */
export const NOTICE_ITEMS = Object.freeze({
  '휴대폰 약정 개월': N, '인터넷TV 약정 개월': N, '휴대폰 유지일': N, '계약서 인터넷TV 유지일': N,
  '교환 가능 일수': N, '가이드라인': N,
  '회사 이름': T, '개인정보 보관': T, '손해 배상': T, '요금제 미유지 위약금': T, '부가 미유지 위약금': T,
  '카톡 채널': T, 'DC카드 보증금': T, '제휴카드 할부 수수료': T, '보험 가입 기한': T,
  '유심 새것': T, '유심 eSIM': T, '유심 기존': T, '견적 동의': T,
  '안내장 제목': T, '안내장 휴대폰': T, '안내장 인터넷TV': T, '안내장 요금제 주의': T, '안내장 요금제 유지': T,
  '요금제 안내': T, '안내장 가이드라인': T, '부가 주의': T, '부가서비스': T, '부가 경고': T, '안내장 아래 띠': T,
  '동의서 제목': T, '동의서 머리말': T, '동의서 경고': T, '동의서 동의': T,
  'DC 본문': T, 'DC 동의': T, '제휴 머리': T, '제휴 지원금': T, '제휴 동의': T,
  '견적 유의사항': L, '안내사항': L, '동의서 질문': L, 'DC 인정 조건': L, 'DC 미인정 조건': L,
  '제휴 조건': L, '제휴 안내사항': L, '선택약정 요금제': L, '공통지원 요금제': L,
});

/** 관리 값에 있는 날 수 셋(설계 5-1): 토큰으로 읽어요. */
export const ADM_NUMS = Object.freeze(['요금제 유지일', '부가 해지 가능일', '인터넷TV 유지일']);
/** 숫자 항목이 없거나 0일 때의 값(사본과 같아요). */
const NUM_DEF = Object.freeze({ '휴대폰 약정 개월': 24, '인터넷TV 약정 개월': 36, '교환 가능 일수': 14 });
const CARS = ['*', 'SKT', 'KT', 'LGUPLUS'];
const KIND = 'gp-notice';
const TOP_KEYS = ['kind', 'v', 'vals'];
const LIM = { v: 40, num: 10000000, text: 1500, list: 12, line: 600 };
const FIXED = ['매장', '오늘', '통신사', '빈칸', '카드 이름', '카드사', '카드 실적', '카드 월할인', '카드가', '카드 월할부', '카드 월할부 만원'];
const MARKS = { '**': 'red', '!!': 'b', '==': 'mark', '__': 'u' };

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const len = (s) => [...s].length;
const keys = (o) => Object.keys(o).sort();
const fault = (field, msg) => ({ field, msg });

/** 끝없는 수(JSON의 1e999)가 있으면 서버처럼 모양 틀림이에요(서버는 읽지 못해요). */
function badNum(x) {
  if (typeof x === 'number') return !Number.isFinite(x);
  if (Array.isArray(x)) return x.some(badNum);
  if (isObj(x)) return Object.values(x).some(badNum);
  return false;
}

function checkValue(field, kind, v) {
  if (kind === N) {
    if (typeof v !== 'number') return fault(field, NOTICE_MSG.SHAPE);
    return Number.isInteger(v) && v >= 0 && v <= LIM.num ? null : fault(field, NOTICE_MSG.RANGE);
  }
  if (kind === T) {
    if (typeof v !== 'string') return fault(field, NOTICE_MSG.SHAPE);
    return len(v) > LIM.text ? fault(field, NOTICE_MSG.LONG) : null;
  }
  if (!Array.isArray(v)) return fault(field, NOTICE_MSG.SHAPE);
  if (v.length > LIM.list) return fault(field, NOTICE_MSG.MANY);
  for (let i = 0; i < v.length; i += 1) {
    if (typeof v[i] !== 'string') return fault(`${field}.${i}`, NOTICE_MSG.SHAPE);
    if (len(v[i]) > LIM.line) return fault(`${field}.${i}`, NOTICE_MSG.LONG);
  }
  return null;
}

/** 검사를 지난 파일의 (점 경로, 글) 전부를 서버 차례로. */
function* texts(vals) {
  for (const name of keys(vals)) {
    const v = vals[name];
    const each = isObj(v) ? keys(v).map((c) => [`vals.${name}.${c}`, v[c]]) : [[`vals.${name}`, v]];
    for (const [f, x] of each) {
      if (typeof x === 'string') yield [f, x];
      else if (Array.isArray(x)) for (let i = 0; i < x.length; i += 1) yield [`${f}.${i}`, x[i]];
    }
  }
}

/** 토큰 안 글의 종류: 'fixed' | 'num' | 'date' | 'text' | null(모름). */
function tokenKind(inner) {
  if (FIXED.includes(inner)) return 'fixed';
  const isNum = (n) => NOTICE_ITEMS[n] === N || ADM_NUMS.includes(n);
  const d = /^[Dd]\+(.+)$/.exec(inner);
  if (d) {
    if (/^\d{1,5}$/.test(d[1])) return 'date';
    const p = /^(.+)\+(\d{1,5})$/.exec(d[1]);
    return isNum(p ? p[1] : d[1]) ? 'date' : null;
  }
  if (isNum(inner)) return 'num';
  const p = /^(.+)\+(\d{1,5})$/.exec(inner);
  if (p && isNum(p[1])) return 'num';
  return NOTICE_ITEMS[inner] === T ? 'text' : null;
}

/** 한 글의 { } 짝 → 토큰 이름 → 꾸미기 표지 짝. */
function checkText(field, s) {
  let open = -1;
  const inner = [];
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '{') {
      if (open >= 0) return fault(field, NOTICE_MSG.BRACE);
      open = i;
    } else if (s[i] === '}') {
      if (open < 0) return fault(field, NOTICE_MSG.BRACE);
      inner.push(s.slice(open + 1, i));
      open = -1;
    }
  }
  if (open >= 0) return fault(field, NOTICE_MSG.BRACE);
  if (inner.some((t) => !tokenKind(t))) return fault(field, NOTICE_MSG.TOKEN);
  const on = {};
  for (const piece of s.split(/\{[^{}]*\}/)) {
    for (let i = 0; i < piece.length - 1; i += 1) {
      const m = MARKS[piece.slice(i, i + 2)];
      if (m) {
        on[m] = !on[m];
        i += 1;
      }
    }
  }
  return Object.values(on).some(Boolean) ? fault(field, NOTICE_MSG.MARK) : null;
}

/** 문구 파일 검사(서버와 같은 차례 + 화면만 보는 글 검사). 맞으면 null, 아니면 {field, msg}. */
export function checkNotice(obj) {
  if (badNum(obj) || !isObj(obj)) return fault('', NOTICE_MSG.SHAPE);
  if (obj.kind !== KIND) return fault('kind', NOTICE_MSG.KIND);
  const extra = keys(obj).find((k) => !TOP_KEYS.includes(k));
  if (extra !== undefined) return fault(extra, NOTICE_MSG.UNKNOWN);
  if (!('v' in obj)) return fault('v', NOTICE_MSG.NEED);
  if (typeof obj.v !== 'string' || !/^[0-9A-Za-z._-]+$/.test(obj.v)) return fault('v', NOTICE_MSG.SHAPE);
  if (len(obj.v) > LIM.v) return fault('v', NOTICE_MSG.LONG);
  if (!('vals' in obj)) return fault('vals', NOTICE_MSG.NEED);
  if (!isObj(obj.vals)) return fault('vals', NOTICE_MSG.SHAPE);
  for (const name of keys(obj.vals)) {
    const field = `vals.${name}`;
    const kind = Object.prototype.hasOwnProperty.call(NOTICE_ITEMS, name) ? NOTICE_ITEMS[name] : undefined;
    if (!kind) return fault(field, NOTICE_MSG.ITEM);
    const v = obj.vals[name];
    if (isObj(v)) {
      if (!Object.keys(v).length) return fault(field, NOTICE_MSG.SHAPE);
      for (const car of keys(v)) {
        if (!CARS.includes(car)) return fault(`${field}.${car}`, NOTICE_MSG.CAR);
        const f = checkValue(`${field}.${car}`, kind, v[car]);
        if (f) return f;
      }
    } else {
      const f = checkValue(field, kind, v);
      if (f) return f;
    }
  }
  for (const [f, s] of texts(obj.vals)) {
    const bad = checkText(f, s);
    if (bad) return bad;
  }
  return null;
}

const empty = (x) => x === undefined || x === null || x === '' || (Array.isArray(x) && !x.length);

/** 항목 값: 통신사 값 → 없거나 비면 `*` → 없으면 undefined. */
export function nv(kit, name, car) {
  const v = kit && kit.vals ? kit.vals[name] : undefined;
  if (!isObj(v)) return v;
  return empty(v[car]) ? v['*'] : v[car];
}

/** 숫자 항목(문구 파일 · 관리 값 셋): 없으면 기본값 또는 0. ctx = {kit, car, adm}. */
export function num(ctx, name) {
  let n;
  if (ADM_NUMS.includes(name)) n = ctx.adm ? ctx.adm[name] : undefined;
  else n = nv(ctx.kit, name, ctx.car);
  n = Number.isFinite(+n) ? +n : 0;
  if (!n && name === '계약서 인터넷TV 유지일') return num(ctx, '인터넷TV 유지일');
  return n || NUM_DEF[name] || 0;
}

/** `YYYY-MM-DD` → `YYYY년 M월 D일` · `YYYY.M.D`. */
export function ymdK(d) {
  const [y, m, dd] = String(d).split('-').map(Number);
  return `${y}년 ${m}월 ${dd}일`;
}
export function ymdD(d) {
  const [y, m, dd] = String(d).split('-').map(Number);
  return `${y}.${m}.${dd}`;
}

const BLANK = Symbol('blank');
const nz = (x) => (x === undefined || x === null || x === '' || x === 0 ? BLANK : String(x));

/** 토큰 하나의 값: 글 · BLANK · {text}(글 항목, 꾸미기를 읽어요). */
function tokenValue(inner, ctx) {
  const card = ctx.card || {};
  switch (inner) {
    case '매장': return nz(ctx.store);
    case '오늘': return ymdK(ctx.today);
    case '통신사': return nz(ctx.carName);
    case '빈칸': return BLANK;
    case '카드 이름': return nz(card.name);
    case '카드사': return nz(String(card.name || '').replace(/카드$/, ''));
    case '카드 실적': return nz(card.tier);
    case '카드 월할인': return card.disc ? won(card.disc) : BLANK;
    case '카드가': return card.amt ? won(card.amt) : BLANK;
    case '카드 월할부': return card.m ? won(card.m) : BLANK;
    case '카드 월할부 만원': return card.m ? String(Math.round(card.m / 1000) / 10) : BLANK;
    default: break;
  }
  const kind = tokenKind(inner);
  if (kind === 'text') return { text: nv(ctx.kit, inner, ctx.car) };
  const d = /^([Dd])\+(.+)$/.exec(inner);
  const body = d ? d[2] : inner;
  let n;
  if (d && /^\d{1,5}$/.test(body)) n = Number(body);
  else {
    const p = /^(.+)\+(\d{1,5})$/.exec(body);
    const base = num(ctx, p && tokenKind(p[1]) === 'num' ? p[1] : body);
    if (!base) return BLANK;
    n = base + (p && tokenKind(p[1]) === 'num' ? Number(p[2]) : 0);
  }
  if (!d) return won(n);
  const day = addDays(ctx.today, n);
  return d[1] === 'D' ? ymdK(day) : ymdD(day);
}

/**
 * 글 → 줄: [{small, parts: [{s, red, b, mark, u} | {blank: true, …}]}]. 꾸미기 표지(**빨간 굵게** !!굵게!!
 * ==형광== __밑줄__)는 줄을 넘어가도 돼요. 값(매장·카드 이름…) 안의 표지는 꾸미기가 아니에요.
 * 글 항목 토큰은 한 번만 풀어요. 줄 첫 글자가 └ · ㄴ · *이면 작은 줄이에요.
 * ctx = {kit, car, adm, today, store, carName, card: {name, tier, disc, amt, m}}.
 */
export function fill(src, ctx) {
  const on = { red: false, b: false, mark: false, u: false };
  const parts = [];
  const push = (s) => {
    if (s) parts.push({ s, ...on });
  };
  const run = (s, depth) => {
    const str = String(s == null ? '' : s);
    let i = 0;
    let lit = '';
    while (i < str.length) {
      const two = str.slice(i, i + 2);
      if (MARKS[two]) {
        push(lit);
        lit = '';
        on[MARKS[two]] = !on[MARKS[two]];
        i += 2;
        continue;
      }
      if (str[i] === '{') {
        const end = str.indexOf('}', i);
        if (end > i) {
          push(lit);
          lit = '';
          const v = tokenValue(str.slice(i + 1, end), ctx);
          if (v === BLANK) parts.push({ blank: true, s: '', ...on });
          else if (typeof v === 'object') {
            if (depth === 0) run(v.text, 1);
          } else push(v);
          i = end + 1;
          continue;
        }
      }
      lit += str[i];
      i += 1;
    }
    push(lit);
  };
  run(src, 0);
  // 줄로 나눠요.
  const lines = [[]];
  for (const p of parts) {
    if (p.blank || !p.s.includes('\n')) {
      lines[lines.length - 1].push(p);
      continue;
    }
    p.s.split('\n').forEach((seg, k) => {
      if (k) lines.push([]);
      if (seg) lines[lines.length - 1].push({ ...p, s: seg });
    });
  }
  return lines.map((ps) => {
    const first = ps.length && !ps[0].blank ? ps[0].s : '';
    return { small: /^[└ㄴ*]/.test(first), parts: ps };
  });
}

/** 줄들의 글자만(빈칸은 빈 글): 견주개·시험·넘침 이름에 써요. */
export function plain(lines) {
  return lines.map((l) => l.parts.map((p) => (p.blank ? '' : p.s)).join('')).join('\n');
}
