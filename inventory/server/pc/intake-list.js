// [입고하기]의 셈(화면 없음): 줄 합치기 · 찍개 짝짓기 · 모델 묶음 · 대수 · 거래처와 매장마다 나누기 · 보낸 묶음 · 적어 둔 목록.
// 목록(list)은 그대로 적어 둘 수 있는 객체예요. env는 서버의 목록(약속 3-3)에 이 PC의 지난번 값(last)을 얹은 것이에요.
import { MANY_WON, costsSaid, countWhys, looksText, mendsText } from './cost-paste.js';
import { LINE_MAX, carrierOf, huesIn, pair, placeNamed, readStock, scan, tableText, tidy, unlisted, whysOf } from './paste-read.js';
import { GUESS_CARRIER, LAST_CARRIER, fmtWon, iga, usualCarrierText } from './logic.js';

/** 한 번에 묻고 넣을 수 있는 대수(서버와 같아요). 목록이 더 길면 나눠서 해요. */
export const MAX_UNITS = LINE_MAX;
/** 목록에 둘 수 있는 대수. */
export const LIST_MAX = 1000;
const NAME_MAX = 120;
/** 확인 대기의 폰에 붙인 글로 적을 수 있는 길이(3-11). */
const FILL_NAME_MAX = 60;
const TEXT_MAX = 200;
const SUPPLIER_MAX = 60;
const TRACKING_MAX = 40;
const OUT = new Set(['blocked', 'blocked_other_model', 'invalid']);
/** 못 넣는 까닭(서버의 where.state)마다 아래 줄에서 할 말. 모르는 것은 재고로 봐요. */
const OUT_TEXT = { stock: '이미 재고에 있어요', pending: '이미 확인 대기에 있어요', transit: '매장 사이를 옮기는 중이에요', customer_out: '고객분출이에요', invalid: '번호 규칙에 안 맞아요' };
const stateOf = a => (a.where && Object.hasOwn(OUT_TEXT, a.where.state || '') ? a.where.state : null);

const squeeze = s => String(s ?? '').toUpperCase().replace(/[^A-Z0-9\uAC00-\uD7A3+]/g, '');
/** 서버가 받는 글: 보이지 않는 글자는 빈칸으로, 길이는 max까지. */
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max).trim();
// 손님 줄을 잘못 붙였을 때 주민번호 · 전화가 모델 글이나 비고로 서버와 저장소에 가지 않게 빼요.
const PRIVATE = /(?<!\d)(?:(?:19)?\d{6}\s?(?:--?|[._/~·ㅡ:])?\s?[1-8]\d{6}|01[016789][-. ]?\d{3,4}[-. ]?\d{4})(?!\d)/g;
const plain = (s, max) => clean(String(s ?? '').replace(PRIVATE, ' ').replace(/ {2,}/g, ' '), max);
/** 모델 이름일 리 없는 글: 긴 숫자나 끊어 적은 전화 · 주민번호 · 계좌가 들었어요. 손님 글일 수 있어서 모델 찾기로 보내지 않아요. */
export const personal = text => /\d{5}|\d{4}[-. ]\d{4}|\d{2,4}[-.]\d{2,4}[-.]\d{2}|\b0\d{1,2}[-. ]\d{3}/.test(text);
const uniq = list => [...new Set(list)];

export function newList() {
  return {
    v: 1, seq: 0, rows: [], bad: [], mends: [], tips: [], picks: {}, rebind: [], pin: null, sends: [], scans: [], way: null, papers: [], trackingWas: '', fresh: [], was: null,
    head: { supplier: null, supplierSure: false, supplierHand: false, carrier: '', carrierAt: 0, method: '', place: null, placeSure: false, reason: '', tracking: '', trackingHand: false, note: '' },
  };
}

const byId = (list, id) => list.rows.find(r => r.id === id) || null;
/** 한 번 고르면 같이 바뀌는 묶음. 폰클 이름이 거래처마다 다른 폰은 거래처도 같아야 해요: 한 거래처의 이름을 골랐다고 다른 거래처의 폰까지 바뀌면 안 돼요. */
export function groupOf({ seen }) {
  if (!seen || !seen.group) return null;
  return seen.by_supplier ? `${seen.group}@${seen.supplier_id ?? ''}` : seen.group;
}
/** 서버가 준 그대로의 묶음 글. held는 묶음이 바뀌기 전의 것이라 덧붙인 거래처를 떼요. */
const sentGroup = (rows, g) => (rows.find(r => groupOf(r) === g) || { seen: { group: g.replace(/@\d*$/, '') } }).seen.group;
/** 다음부터도 이 모델로 하라고 한 것 가운데 이 줄들의 것(서버에 보낼 모양). */
const rebindOf = (list, rows) => {
  const groups = new Set(rows.flatMap(r => [groupOf(r), r.held]));
  return list.rebind.filter(g => groups.has(g)).map(g => sentGroup(rows, g));
};
/** 서버가 받지 않을 번호가 아니면 true(보는 중 · 못 찾아본 번호도 넣을 수 있어요). */
export const canSend = row => !(row.seen && OUT.has(row.seen.verdict));
/** 확인 대기에 있는 그 폰 {unit_id, batch_id, supplier_id, left, carrier, cost, warn, place}. 서버는 그 폰을 채울 수 있는 개통실 · 관리자에게만 말해요. 없으면 null. */
export const thereOf = row => (row.seen && row.seen.there) || null;
/** 그 폰의 이 칸(model · carrier · cost)이 비어 있어서 글의 것을 넣을 수 있는지. 글이 다른 폰이라고 하면(warn) 아니에요. */
export function lacks(row, cell) {
  const at = thereOf(row);
  return Boolean(at) && !row.send && !at.warn && at.left.includes(cell);
}

// ───────── 거래처 · 통신사 · 매장 ─────────

function supplierIn(env, text) {
  const key = squeeze(text);
  if (!key) return null;
  const s = (env.suppliers || []).find(x => squeeze(x.name) === key);
  return s ? { id: s.supplier_id } : { name: clean(text, SUPPLIER_MAX) };
}

function carrierIn(env, text) {
  const key = squeeze(text);
  return (key && (env.carriers || []).find(c => squeeze(c) === key || squeeze(c).replace('+', '') === key.replace('+', ''))) || '';
}

function placeIn(env, text) {
  const places = env.places || [];
  const name = placeNamed(text, places.map(x => x.name));
  return name ? places.find(x => x.name === name).place_id : null;
}

const supplierName = (env, s) => (s ? s.name || ((env.suppliers || []).find(x => x.supplier_id === s.id) || {}).name || '' : '');
const placeName = (env, id) => ((env.places || []).find(x => x.place_id === id) || {}).name
  || (env.work && env.work.place_id === id ? env.work.place_name : '') || '';

/** 줄에 적힌 거래처의 값. guess는 아직 맞는지 묻고 있는 지난번 거래처라는 표예요(guessRows). */
const settled = s => (s && s.guess ? { id: s.id } : s);
/** 확인 대기에 있는 폰은 그 묶음의 거래처예요: 폰클 이름이 거래처마다 달라요. */
export function supplierOf(list, row) {
  const { supplier_id: id } = thereOf(row) || {};
  return id ? { id } : settled(row.supplier) || list.head.supplier;
}
/** 넣을 때의 거래처: 직접 적은 이름이 목록에 있는 거래처면 그 거래처예요. */
function realSupplier(list, row, env) {
  const own = supplierOf(list, row);
  return own && !own.id ? supplierIn(env, own.name) || own : own;
}

/** 그 거래처가 서버 목록의 어느 것인지 {…목록의 칸들, key: 같은 거래처인지 견줄 것}. 직접 적은 이름이 목록에 있으면 그 거래처로 들어가요(batchesOf). */
const ownSupplier = (env, s) => {
  const { id, name } = (s && !s.id && supplierIn(env, s.name)) || s || {};
  return { ...((id && (env.suppliers || []).find(x => x.supplier_id === id)) || {}), key: id ? `#${id}` : squeeze(name) };
};
/** 지난번에 넣은 거래처(at)가 그 거래처(key)인지. 새 거래처로 적은 이름은, 개통실이 그 묶음을 목록의 거래처로 정한 뒤에도 같은 거래처예요. */
const lastAt = (env, at, key) => Boolean(at && key) && [{ id: at.id }, { name: at.name }].some(s => ownSupplier(env, s).key === key);
/** 위에서 고른 통신사 가운데 이 줄도 따르는 것, 없으면 ''. 확인 대기에 있는 폰은 고를 때(carrierAt) 있던 것만 따라요: 뒤에 붙인 글의 폰은 그것을 보고 고른 것이 아니에요. */
const headCarrier = ({ head }, row) => (thereOf(row) && row.id > head.carrierAt ? '' : head.carrier);

/** 이 줄의 모델이 늘 쓰던 통신사 {usual, how}. 모르면 usual이 ''예요. */
const modelUsual = (list, row, env) => {
  const { usual_carrier, usual_how } = (modelOf(list, row) || {}).model || {};
  return { usual: carrierIn(env, usual_carrier), how: usual_how };
};

/**
 * 줄마다 통신사를 정하는 함수를 줘요: 줄 → {carrier, by, own: 그 거래처}. 차례는 by의 이름으로 줄에 적힌 것(row) → 위에서 고른 것(head) → 사람이 정한
 * 거래처의 기본(set) → 이 거래처에 지난번에 넣은 것(last) → 거래처의 평소(usual) → 이 모델의 평소(model) → 다른 거래처에 지난번에 넣은 것(guess).
 * 없으면 carrier가 ''예요. 지난번에 넣은 것은 사람이 보고 넣은 것이라 서버가 센 평소보다 먼저예요: 고쳐 넣은 다음 묶음이 고치기 전으로 돌아가지 않아요.
 * 한 거래처의 폰은 통신사가 하나라서, 모델로는 그 거래처 폰들의 모델이 모두 한 통신사를 가리킬 때만 짐작해요. 갈리면 비워 두고 물어요.
 * 글에 통신사 말이 있는데 어느 폰의 것인지 몰랐으면(row.heard) 저절로 채우지 않고 물어요. 그 말이 채울 것과 같으면(said) 물을 것이 없어요.
 * 거래처가 여럿인 글 전체의 말(row.among: 합계 줄의 SKT 2대 KT 2대)은 그 가운데 하나라는 뜻이라, 채울 것이 그 안에 있으면 채우고 맞는지만 물어요.
 * 이미 확인 대기에 있는 폰의 통신사는 짐작하지 않아요: 글에 적혔거나 사람이 고른 것만 그 폰에 넣어요.
 * 줄마다 새로 만들면 느려요: 여러 줄을 볼 때는 한 번 만들어 넘겨요. 목록을 바꾼 뒤에는 새로 만들어요.
 */
export function carriersOf(list, env) {
  let models = null;
  /** 그 거래처 폰들의 모델이 늘 쓰던 통신사들. */
  const modelsOf = key => {
    if (!models) {
      models = new Map();
      for (const r of live(list)) {
        const { usual } = modelUsual(list, r, env);
        const who = usual && ownSupplier(env, supplierOf(list, r)).key;
        if (usual) models.set(who, (models.get(who) || new Set()).add(usual));
      }
    }
    return models.get(key) || new Set();
  };
  return row => {
    const own = ownSupplier(env, supplierOf(list, row));
    const by = (carrier, name) => ({ carrier, by: carrier ? name : '', own });
    if (row.carrier) return by(row.carrier, 'row');
    if (headCarrier(list, row)) return by(list.head.carrier, 'head');
    const auto = () => {
      const set = carrierIn(env, own.default_carrier);
      if (set && !own.default_auto) return by(set, 'set');
      const last = carrierIn(env, row.guess);
      if (last && lastAt(env, row.guessAt, own.key)) return by(last, 'last');
      if (set) return by(set, 'usual');
      const all = modelsOf(own.key);
      return all.size ? by(all.size === 1 ? modelUsual(list, row, env).usual : '', 'model') : by(last, 'guess');
    };
    const found = auto();
    const heard = row.heard || [];
    if (!heard.length) return thereOf(row) ? by('', '') : found;
    const hit = found.carrier && heard.some(w => carrierIn(env, w) === found.carrier);
    if (hit && heard.length < 2) return { ...found, by: 'said' };
    return hit && row.among && !thereOf(row) ? found : by('', '');
  };
}
export const carrierOfRow = (list, row, env, of = carriersOf(list, env)) => of(row).carrier;

const PICK_CARRIER = '통신사를 골라 주세요';
/** 글에 적힌 통신사 말들 → "글에 SKT · '알뜰'이 적혀 있어요". */
const heardText = heard => `글에 ${heard.slice(0, 3).join(' · ')}${heard.length > 3 ? ' 등이' : /^[A-Z]/.test(heard.at(-1)) ? '가' : iga(heard.at(-1).replace(/'/g, ''))} 적혀 있어요`;

/**
 * 통신사가 맞는지 물을 말. 없으면 ''. 모델이나 다른 거래처의 지난번 것으로 짐작한 것이면 그렇다고 하고, 글에 적히거나 사람이 고르거나 지난번에 넣은 것이면 사람이 정한 거래처의 기본,
 * 없으면 거래처의 평소와 견줘요. 통신사는 거래처로 정해져서, 거래처로 모를 때만 모델과 견줘요.
 */
function oddCarrier(list, row, env, of) {
  const { carrier, by, own } = of(row);
  const heard = row.heard || [];
  if (heard.length && !carrier) return `${heardText(heard)}. ${PICK_CARRIER}`;
  // 모르는 말('알뜰')은 사람이 고른 것이 답이에요. 사람이 안 정한 것(among)은 그 말 안에 있어도 물어요
  if (heard.length && by !== 'said' && (!['row', 'head'].includes(by) || !heard.some(w => w.startsWith("'") || carrierIn(env, w) === carrier))) return `${heardText(heard)}. 통신사가 맞나요?`;
  // 거래처를 아직 안 골랐으면 고른 뒤에 달라져요
  if (by === 'model' || by === 'guess') return !own.key ? '' : by === 'model' ? GUESS_CARRIER : LAST_CARRIER;
  if (!['row', 'head', 'last', 'said'].includes(by)) return '';
  const set = !own.default_auto && carrierIn(env, own.default_carrier);
  const model = modelUsual(list, row, env);
  const [usual, whose, how] = set ? [set, 'default'] : own.usual_carrier ? [own.usual_carrier, 'supplier', own.usual_how] : [model.usual, 'model', model.how];
  return usual && usual !== carrier ? usualCarrierText(usual, whose, how) : '';
}

/** 매장: 직원은 고른 매장이 없으면 오늘 근무 매장이에요(글의 매장은 쓰지 않아요). */
export function placeOf(list, row, env) {
  if (env.role === 'staff') return list.head.place ?? ((env.work && env.work.place_id) ?? null);
  return row.place ?? list.head.place;
}

// 넷째 값(of)은 carriersOf가 준 것이에요: 여러 줄을 볼 때 넘겨요.
const VALUE = {
  supplier: supplierOf,
  carrier: carrierOfRow,
  place: placeOf,
};
// 아직 비어 있는지: 하나라도 비면 넣을 수 없어요.
const EMPTY = {
  supplier: (list, row, env) => !supplierName(env, supplierOf(list, row)).trim(),
  carrier: (list, row, env, of) => !carrierOfRow(list, row, env, of),
  place: (list, row, env) => placeOf(list, row, env) === null,
};
// 지난번 통신사와 그것을 넣은 거래처(짐작한 채 넣었으면 그 거래처의 것이라고 하지 않아요). 줄마다 들고 있어서, 앞서 보낸 묶음이 들어가 지난번 것이 바뀌어도 보고 있던 줄은 그대로예요.
const lastTime = ({ last }) => ({ guess: (last && last.carrier) || null, guessAt: !last || last.guess ? null : { id: last.whose || last.supplier_id || null, name: last.supplier_name || null } });
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** 정해진 거래처 · 매장인지. 직접 적기를 고르고 이름을 비워 둔 것은 아직 안 정한 것이에요. */
const decided = v => v !== null && (v.name === undefined || v.name.trim() !== '');
const loose = list => list.rows.filter(r => !r.send);
const live = list => loose(list).filter(canSend);
/** 모델을 고를 줄들: 넣을 번호와, 모델이 빈 채 확인 대기에 있는 폰. */
const nameable = list => loose(list).filter(r => canSend(r) || lacks(r, 'model'));
/** 위 칸을 따라 바뀌는 줄인지. 확인 대기에 있는 폰은 거래처가 그 묶음의 것이고, 통신사는 비어 있을 때만 넣어요. */
function follows(row, field) {
  const at = thereOf(row);
  return !at || (field === 'supplier' ? !at.supplier_id : field !== 'carrier' || lacks(row, 'carrier'));
}

/** 이 번호가 들어갈 묶음 {key, supplier, place}. row가 없으면 다음에 넣을 번호예요. */
function homeOf(list, row, env) {
  const at = row || { supplier: null, place: null };
  const own = supplierOf(list, at);
  // 직접 적은 이름이 목록에 있는 거래처면 그 거래처예요
  const supplier = own && !own.id ? supplierIn(env, own.name) || own : own;
  const place = placeOf(list, at, env);
  return { key: JSON.stringify([supplier, place]), supplier, place };
}
const named = (home, env) => ({ ...home, supplierName: supplierName(env, home.supplier), placeName: placeName(env, home.place) });

/** 넣을 번호를 거래처와 매장마다 나눈 것들(처음 나온 차례). */
function groupsOf(list, env) {
  const out = new Map();
  for (const row of live(list)) {
    const home = homeOf(list, row, env);
    if (!out.has(home.key)) out.set(home.key, { ...named(home, env), rows: [] });
    out.get(home.key).rows.push(row);
  }
  return [...out.values()];
}

/** 처음 값: 지난번 거래처 · 받은 방법, 기본 매장. 정해 둔 것은 바꾸지 않고, 서버 목록에서 없어진 것은 비워요. */
export function defaults(list, env) {
  const { head } = list;
  const last = env.last || {};
  const known = id => (env.suppliers || []).some(s => s.supplier_id === id);
  const open = id => (env.places || []).some(p => p.place_id === id);
  for (const x of [head, ...loose(list)]) if (x.carrier !== 'unknown') x.carrier = carrierIn(env, x.carrier);
  if (head.supplier && head.supplier.id && !known(head.supplier.id)) Object.assign(head, { supplier: null, supplierSure: false });
  if (!head.supplier && known(last.supplier_id)) head.supplier = { id: last.supplier_id };
  const ways = env.receive_methods || [];
  if (!ways.includes(head.method)) head.method = [last.method, 'parcel'].find(m => ways.includes(m)) || ways[0] || '';
  if (head.place !== null && !open(head.place)) Object.assign(head, { place: null, placeSure: false });
  if (head.place === null && env.role !== 'staff' && open(env.default_place_id)) head.place = env.default_place_id;
  for (const row of loose(list)) {
    if (row.supplier && row.supplier.id && !known(row.supplier.id)) row.supplier = null;
    if (row.place !== null && !open(row.place)) row.place = null;
  }
}

/**
 * 위 줄에서 손으로 고른 값(supplier · carrier · place)을 목록에 써요. 비어 있던 줄이 있으면 그것을 채우려고 고른 것이라 정해져 있던 줄은 그대로 두고,
 * 없으면 모두 바꿔요. 통신사는 글에 적혔거나 사람 · 거래처로 정해진 것만 정해져 있던 것이에요: 모델로 짐작했거나 지난번 것으로 보이던 줄은 고른 것을 따라요.
 * 맞는지 묻고 있는 지난번 거래처(guessRows)도 짐작이에요: 고른 것이 그 답이라 그 줄들을 채워요.
 * filled: 채운 대수(모두 바꿨으면 0). guessed: 그 가운데 짐작이던 것. had: 그대로 둔(모두 바꿨으면 바뀐) 줄들 [번호, 앞 값](되돌릴 때 putBack).
 * 지난번 것 · 거래처의 기본으로 보이던 것도 세요: 사람은 보이는 대로 믿고 찍어요. carriers: 거래처를 따라 바뀐 통신사들(비게 됐으면 '').
 */
export function setHead(list, field, value, env) {
  const rows = loose(list).filter(r => follows(r, field));
  const of = carriersOf(list, env);
  const now = r => VALUE[field](list, r, env, of);
  const before = rows.map(r => of(r).carrier);
  // 직원의 매장은 위 줄 하나뿐이라 줄마다 남겨 둘 수 없어요
  const own = field === 'place' && env.role === 'staff' ? [] : rows.filter(r => !EMPTY[field](list, r, env, of) && !same(now(r), value));
  const open = rows.filter(r => (canSend(r) || lacks(r, field)) && EMPTY[field](list, r, env, of));
  // 그 거래처의 다른 줄이 비어 있으면, 거기에 지난번에 넣은 것도 짐작이에요. 확인 대기의 폰은 짐작을 안 해서 빈 것이라 아니에요
  const asked = new Set(open.filter(canSend).map(r => of(r).own.key));
  const soft = r => field === 'carrier' && (of(r).by === 'last' ? asked.has(of(r).own.key) : ['model', 'guess'].includes(of(r).by));
  // 못 넣는 번호도 지난번 것이던 줄이면 같이 따라가요. 대수에는 안 세요
  const guess = field === 'supplier' ? guessRows(list, rows) : [];
  const asks = guess.filter(canSend).length;
  const firm = open.length + asks ? own.filter(r => !soft(r) && !guess.includes(r)) : [];
  const guessed = firm.length ? asks + own.filter(r => canSend(r) && soft(r)).length : 0;
  const filled = firm.length ? open.length + guessed : 0;
  const had = (filled ? firm : own).map(r => [r.id, now(r)]);
  if (filled) putBack(list, field, had);
  list.head[field] = value;
  if (field === 'carrier') list.head.carrierAt = list.seq; else list.head[`${field}Sure`] = decided(value);
  // 빈 줄만 채우려고 고른 것은 다음 대화의 것까지 고른 것이 아니에요
  if (field === 'supplier') list.head.supplierHand = !filled;
  for (const row of filled ? guess : rows) row[field] = field === 'carrier' ? '' : null;
  for (const b of filled ? [] : badLines(list)) if (!b.kept) b[field] = null;
  const later = carriersOf(list, env);
  const after = rows.map(r => later(r).carrier);
  return { had, filled, guessed, carriers: field === 'carrier' ? [] : uniq(after.filter((c, i) => before[i] && before[i] !== c)) };
}

/** 위 칸 하나와 줄들의 지금 값. 여러 번 고쳐 골라도 처음에서 한 번 고른 것이 되게, setHead를 다시 부르기 전에 headBack으로 돌려요. */
export const headNow = (list, field) => ({ value: list.head[field], sure: list.head[`${field}Sure`], at: list.head.carrierAt, rows: list.rows.map(r => [r.id, r[field]]) });
export function headBack(list, field, was) {
  Object.assign(list.head, { [field]: was.value, carrierAt: was.at });
  if (was.sure !== undefined) list.head[`${field}Sure`] = was.sure;
  putBack(list, field, was.rows);
}

export function putBack(list, field, had) {
  for (const [id, value] of had) {
    const row = byId(list, id);
    if (row && !row.send) row[field] = value;
  }
}

const keyOf = u => `${u.brand}:${u.number}`;

/** 위 칸이 바뀌어도 앞의 줄에 남길 값. 맞는지 묻고 있는 지난번 거래처면 그 표도 남겨요: 안 그러면 답을 못 들은 채 정해진 것이 돼요. */
const stays = ({ head }, field) => (field === 'supplier' && !head.supplierSure ? { ...head.supplier, guess: true } : head[field]);

/**
 * 글에서 찾은 거래처 · 매장이 하나면 뒤에 넣을 번호도 그것이에요. 앞의 줄은 위 칸을 보고 넣은 것이라 그 값을 지켜요. 이 글에 든 번호(told)만은,
 * 지난번 것이나 기본으로 보이던 것이면 글을 따라요.
 */
function found(list, field, value, told) {
  const { head } = list;
  const sure = `${field}Sure`;
  // 사람이 고른 거래처가 글에도 적혀 있으면 그대로 사람이 고른 것이에요
  if (field === 'supplier' && !(head[sure] && same(head[field], value))) head.supplierHand = false;
  if (!same(head[field], value)) {
    if (decided(head[field])) {
      for (const row of loose(list)) if (row[field] === null && (head[sure] || !told.has(keyOf(row)))) row[field] = stays(list, field);
      for (const b of badLines(list)) if (!b.kept) b[field] ??= stays(list, field);
    }
    head[field] = value;
  }
  head[sure] = true;
}
/** 거래처 · 매장이 비어 있는 줄들의 id. 직원의 매장은 위 줄 하나뿐이라 세지 않아요. */
const opens = (list, env) => ['supplier', 'place'].map(field => [field, field === 'place' && env.role === 'staff' ? [] : live(list).filter(r => EMPTY[field](list, r, env)).map(r => r.id)]);
/** 글의 거래처 · 매장을 따라온 앞의 줄들(addRead의 followed)을 다시 비워요. 위 칸도 비어서, 고르면 이 줄들과 뒤에 넣는 번호에 들어가요. */
export function unfollow(list, followed) {
  for (const [field, ids] of Object.entries(followed)) {
    if (!ids.length) continue;
    for (const row of loose(list)) if (!ids.includes(row.id)) row[field] ??= list.head[field];
    Object.assign(list.head, { [field]: null, [`${field}Sure`]: false });
  }
}

/** 위 줄에 보일 값: 넣을 번호가 모두 같으면 그 값, 다르면 mixed예요. */
export function shown(list, field, env) {
  const rows = loose(list).filter(r => canSend(r) || (field === 'carrier' && lacks(r, 'carrier')));
  const blank = { supplier: null, carrier: '', place: null, ...lastTime(env) };
  const of = carriersOf(list, env);
  const all = (rows.length ? rows : [blank]).map(r => VALUE[field](list, r, env, of));
  return all.every(v => same(v, all[0])) ? { mixed: false, value: all[0] } : { mixed: true, value: null };
}

/**
 * 지난번 거래처로 넣고 있는 줄들. 글에도 없고 고르지도 않아서 맞는지 물어요: 위 칸의 지난번 것을 따르는 줄과, 그러다가 뒤의 글이나 [○○ 것으로]가 위 칸을
 * 바꿔서 줄에 남은 것(guess)이에요. 제 거래처가 적힌 줄은 정해진 것이라 안 세요.
 */
export const guessRows = (list, rows = live(list)) => rows.filter(r => (r.supplier ? r.supplier.guess : !list.head.supplierSure && decided(list.head.supplier)));
/** 그 거래처의 이름. 물을 줄이 없으면 ''. */
export const guessedSupplier = (list, env) => uniq(guessRows(list).map(r => supplierOf(list, r).id)).map(id => supplierName(env, { id })).filter(Boolean).join(' · ');
/** 그 줄들의 거래처가 맞아요. 위 칸이 지난번 것이던 줄이 있으면 뒤에 넣는 번호도 그 거래처라 다시 안 물어요. */
export function sureSupplier(list) {
  for (const row of guessRows(list)) {
    if (row.supplier) row.supplier = settled(row.supplier);
    else list.head.supplierSure = true;
  }
}

/** 직접 적는 이름 칸에 보일 이름: 넣을 번호가 모두 그 이름이거나, 위에서 [목록에 없어요]를 고른 것을 따르는 번호가 있으면 그 이름. 없으면 null. */
export function freeName(list, env) {
  const { mixed, value } = shown(list, 'supplier', env);
  const own = mixed && live(list).some(r => !r.supplier) ? list.head.supplier : value;
  return own && !own.id ? own.name : null;
}

/** 직접 적은 거래처 이름을 고쳐요. 그 이름이던 번호가 모두 따라와요. */
export function renameSupplier(list, name, env) {
  const old = { name: freeName(list, env) };
  for (const row of loose(list)) if (same(row.supplier, old)) row.supplier = null;
  Object.assign(list.head, { supplier: { name }, supplierSure: decided({ name }) });
}

/** 다음에 넣을 번호가 들어갈 묶음 {key, supplier, supplierName, place, placeName}. */
export const nextOf = (list, env) => named(homeOf(list, null, env), env);
/**
 * 다음 번호가 들어갈 곳을 말해야 할 때 {...nextOf, text, others: 목록에 있는 다른 묶음들}. 위 칸에는 목록에 있는 번호들의 것이 보여서, 그것과 다를 때만이에요.
 * 같으면 null.
 */
export function nextHome(list, env) {
  const next = nextOf(list, env);
  const groups = groupsOf(list, env);
  const differ = key => groups.some(g => !same(g[key], next[key]));
  const text = [differ('supplier') && (next.supplierName || '거래처 없음'), differ('place') && (next.placeName || '매장 없음')].filter(Boolean).join(' · ');
  return text ? { ...next, text, others: groups.filter(g => g.key !== next.key) } : null;
}
/** 다음에 넣을 번호가 이 묶음으로 가게 해요. 목록에 있는 번호는 그대로이고, ids의 것만 같이 옮겨요. */
export function nextTo(list, { supplier, place }, env, ids = []) {
  const { head } = list;
  const rows = loose(list);
  const moved = rows.filter(r => ids.includes(r.id));
  // 직원의 매장은 위 줄 하나뿐이에요
  for (const [field, value] of Object.entries({ supplier, ...(env.role === 'staff' ? {} : { place }) })) {
    if (decided(head[field])) for (const row of rows) row[field] ??= stays(list, field);
    for (const row of moved) row[field] = null;
    Object.assign(head, { [field]: value, [`${field}Sure`]: decided(value) });
  }
  // 그 묶음에 따로 온 운송장은 두고 가요
  const papers = list.papers.map(p => p.text);
  for (const row of moved) row.tracking = tracksOf(row).filter(t => !papers.includes(t)).join(', ');
  shareTracking(list, moved, env);
}

/** 한 줄의 거래처 · 통신사 · 매장만 바꿔요. */
export function setRow(list, id, field, value) {
  putBack(list, field, [[id, value]]);
}

/** 두 글이 같아지게 고칠 글자 수. */
function apart(a, b) {
  let row = [...Array(b.length + 1).keys()];
  [...a].forEach((c, i) => {
    const now = [i + 1];
    for (let j = 0; j < b.length; j += 1) now.push(Math.min(now[j] + 1, row[j + 1] + 1, row[j] + (c === b[j] ? 0 : 1)));
    row = now;
  });
  return row.at(-1);
}

/** 이 이름과 비슷한 거래처들(가까운 것부터 셋까지): 세 글자에 하나까지 다르거나, 한쪽이 다른 쪽을 품은 것이에요. */
function suppliersLike(env, name) {
  const key = squeeze(name);
  return (env.suppliers || []).map(s => {
    const own = squeeze(s.name);
    const [short, long] = own.length < key.length ? [own, key] : [key, own];
    const n = apart(own, key);
    return { s, n, near: short.length > 1 && (long.includes(short) || n <= Math.floor(long.length / 3)) };
  }).filter(x => x.near).sort((a, b) => a.n - b.n).slice(0, 3).map(x => x.s);
}
/** 목록에 없는 거래처 이름 가운데 비슷한 거래처가 있는 것들 [{name, like}]. 새 거래처라고 답한 이름(fresh)은 빼요. */
export function likeSuppliers(list, env) {
  const names = uniq(live(list).map(r => supplierOf(list, r)).filter(s => s && !s.id && squeeze(s.name)).map(s => s.name));
  return names.filter(name => !supplierIn(env, name).id && !list.fresh.includes(name)).map(name => ({ name, like: suppliersLike(env, name) })).filter(x => x.like.length);
}
export function takeSupplier(list, name, id) {
  const old = { name };
  for (const x of [list.head, ...loose(list)]) if (same(x.supplier, old)) x.supplier = { id };
}
export function newSupplier(list, name) {
  list.fresh = uniq([...list.fresh, name]);
}

/** 운송장들을 칸(40자)에 담아요: [담은 글, 못 담은 것들]. 번호 가운데를 자르지 않아요. */
const fit = parts => parts.reduce(([kept, lost], t) => {
  const more = kept ? `${kept}, ${t}` : t;
  return more.length > TRACKING_MAX ? [kept, [...lost, t]] : [more, lost];
}, ['', []]);
const tracksOf = row => row.tracking.split(', ').filter(Boolean);
const rowTrackings = rows => uniq(rows.flatMap(tracksOf));
const addTo = (row, text) => { row.tracking = uniq([...tracksOf(row), text]).join(', '); };
const digitsIn = text => text.replace(/\D/g, '').length;
/** 빈칸에서 나눈 것 가운데, 네 자리쯤씩 끊어 적은 번호는 열 자리가 될 때까지 도로 이어요. */
const joined = (out, t) => (out.length && digitsIn(out.at(-1)) < 10 && digitsIn(t) < 6 ? [...out.slice(0, -1), `${out.at(-1)} ${t}`] : [...out, t]);
/** 적은 글을 운송장마다 나눠요. 쉼표 · 빗금이 있으면 거기서만, 없으면 칸보다 길 때만 빈칸에서요: 번호를 빈칸으로 끊어 적기도 해요. */
const words = text => (/[,;/]/.test(text) ? text.split(/[,;/]+/) : text.length > TRACKING_MAX ? text.split(' ').reduce(joined, []) : [text]).map(x => x.trim()).filter(Boolean);
/** 손으로 적은 운송장. 칸보다 길 때만 번호마다 나눠요. */
function handTrackings(list) {
  const text = clean(list.head.tracking, TEXT_MAX);
  return text.length > TRACKING_MAX ? words(text) : text ? [text] : [];
}

// 운송장은 셋이에요: 글에 있던 것은 그 글의 번호(row.tracking)에, 손으로 적은 것은 위 칸(head)에 있고 적을 때 있던 번호 모두의 것이에요(글에 있던 것을 고쳤으면
// 그 번호만의 것이에요). 글 없이 붙이거나 찍은 것(papers {id, text, sure})은 다음 번호가 들어갈 거래처 · 매장의 번호에 붙이고, 그런 번호가 아직 없으면 뒤에 오는 번호에 붙여요.

/** 위 칸에 보일, 손으로 적지 않은 운송장들. */
const foundTrackings = list => fit(uniq([...rowTrackings(live(list)), ...list.papers.map(p => p.text)]))[0];
/** 위 줄의 운송장: 손으로 적은 것, 없으면 넣을 번호들의 것과 따로 온 것. */
export const trackingShown = list => (list.head.trackingHand ? list.head.tracking : foundTrackings(list));
export function setTracking(list, text) {
  const found = foundTrackings(list);
  // 손대기 전에 칸에 보이던 글을 적어 둬요: 무엇을 고치고 지웠는지는 이것과 견줘야 알아요
  if (!list.head.trackingHand) list.trackingWas = found;
  Object.assign(list.head, { tracking: text, trackingHand: text !== found });
}
/** 고친 칸의 운송장(now)마다 고치기 전(old)의 어느 것이었는지: 그대로 둔 것(known) 사이에서 하나를 하나로 고쳤거나, 그것 하나와만 비슷한 것이에요. */
function cameFrom(old, now, known) {
  const from = new Map(now.filter(t => known.has(t)).map(t => [t, t])), kept = old.filter(t => from.has(t));
  const near = (a, b) => apart(a, b) <= Math.max(a.length, b.length) / 3;
  const gapOf = (parts, t) => parts.slice(0, parts.indexOf(t)).filter(x => kept.includes(x)).length;
  for (let gap = 0; gap <= kept.length; gap += 1) {
    const [gone, fresh] = [old, now].map(parts => parts.filter(t => !from.has(t) && gapOf(parts, t) === gap));
    const inPlace = gone.length === fresh.length && gone.every((t, i) => kept.length || near(t, fresh[i]));
    fresh.forEach((t, i) => {
      const like = inPlace ? [gone[i]] : gone.filter(g => near(g, t) && ![...from.values()].includes(g));
      if (like.length === 1) from.set(t, like[0]);
    });
  }
  return from;
}
/**
 * 지금 넣으면 적힐 운송장: of(rows)는 그 번호들의 것, more(rows)는 그 가운데 칸에 안 보이는 것, free는 다음 번호를 기다리는 것이에요. 칸을 고쳤으면 고친 것은 제
 * 번호에만 두고, 누구 것인지 모르는 새 번호만 모두(added는 빼고)에 적어요.
 */
function tracksNow(list, added = []) {
  const { tracking, trackingHand } = list.head;
  if (!trackingHand) return { of: rowTrackings, more: () => [], free: waiting(list) };
  const all = loose(list), rows = all.filter(r => !added.includes(r));
  const old = (list.trackingWas || '').split(', ').filter(Boolean), now = old.length ? uniq(words(clean(tracking, TEXT_MAX))) : handTrackings(list);
  const from = cameFrom(old, now, new Set([...old, ...rowTrackings(all)]));
  const held = list.papers.filter(p => !rows.some(r => r.id > p.id || tracksOf(r).includes(p.text))).map(p => p.text);
  const free = now.filter(t => !rows.length || held.includes(from.get(t)));
  const at = new Map(now.map(t => {
    const own = all.filter(r => tracksOf(r).includes(from.get(t)));
    return [t, new Set(own.length ? own : free.includes(t) ? [] : rows)];
  }));
  return { of: some => now.filter(t => some.some(r => at.get(t).has(r))), more: some => rowTrackings(some).filter(t => !old.includes(t) && !now.includes(t)), free };
}
/** 번호 하나의 운송장 글 · 다음 번호를 기다리는 운송장들: 손으로 고친 칸을 비우기 전에 옮겨 적을 것이에요. */
const ownText = ({ of, more }, row) => uniq([...of([row]), ...more([row])].flatMap(words)).join(', ');
const papersOf = (list, { free }) => uniq(free.flatMap(words)).map(text => list.papers.find(p => p.text === text) || { id: list.seq += 1, text });
/** 손으로 적은 운송장을 지금 있는 번호들(added는 빼고)의 것으로 옮겨 적어요. 번호가 없으면 다음 번호에 붙게 둬요. */
function settleTracking(list, added = []) {
  if (!list.head.trackingHand) return;
  const now = tracksNow(list, added);
  for (const r of loose(list)) r.tracking = ownText(now, r);
  list.papers = papersOf(list, now);
  Object.assign(list.head, { tracking: '', trackingHand: false });
}
/**
 * 새로 넣은 번호(added)에 따로 온 운송장을 붙여요: 아직 아무 번호에도 안 붙은 것과, 같은 거래처 · 매장의 번호에 붙은 것이에요. 손으로 적은 운송장은 다른
 * 거래처 · 매장의 번호가 오면 앞의 번호들의 것이에요.
 */
function shareTracking(list, added, env) {
  if (!added.length || !(list.head.trackingHand || list.papers.length)) return;
  const key = r => homeOf(list, r, env).key;
  const late = new Set(added);
  const before = loose(list).filter(r => !late.has(r));
  if (list.head.trackingHand) {
    const keys = new Set(before.map(key));
    if (!before.length || added.every(r => keys.has(key(r)))) return;
    settleTracking(list, added);
  }
  const homes = new Map(list.papers.map(p => [p.text, new Set(before.filter(r => tracksOf(r).includes(p.text)).map(key))]));
  for (const r of added) {
    const own = [...homes].filter(([, at]) => !at.size || at.has(key(r))).map(([text]) => text);
    r.tracking = uniq([...own, ...tracksOf(r)]).join(', ');
  }
}
/**
 * 따로 온 운송장 하나를 더해요: 앞의 것을 덮지 않아요. 거래처나 매장이 섞였으면 다음 번호가 들어갈 묶음의 것이에요(거래처마다 제 운송장이 가게).
 * {n: 그 묶음의 운송장이 모두 몇 개인지, at: 섞였을 때 그 묶음, others: 다른 묶음들}
 */
export function addTracking(list, text, env) {
  settleTracking(list);
  const groups = groupsOf(list, env);
  const next = homeOf(list, null, env);
  const last = live(list).at(-1);
  // 거래처를 정한 적이 없으면(한 글에 여럿이 적혔어요) 마지막에 넣은 번호의 묶음이에요
  const at = !list.head.supplierSure && last ? homeOf(list, last, env)
    : groups.find(g => g.key === next.key) || groups.filter(g => same(g.supplier, next.supplier)).at(-1) || next;
  const rows = loose(list).filter(r => homeOf(list, r, env).key === at.key);
  for (const r of rows) addTo(r, text);
  if (!list.papers.some(p => p.text === text)) list.papers.push({ id: list.seq += 1, text });
  const others = groups.filter(g => g.key !== at.key);
  return { n: (rows.length ? rowTrackings(rows) : waiting(list)).length, at: others.length ? named(at, env) : null, others };
}
/** 따로 왔는데 아직 아무 번호에도 안 붙은 운송장들. */
const waiting = list => list.papers.map(p => p.text).filter(text => !loose(list).some(r => tracksOf(r).includes(text)));
/** 운송장 하나를 그 묶음(key)의 것으로 정해요. */
export function moveTracking(list, text, key, env) {
  settleTracking(list);
  for (const r of loose(list)) {
    if (homeOf(list, r, env).key === key) addTo(r, text);
    else r.tracking = tracksOf(r).filter(t => t !== text).join(', ');
  }
  for (const p of list.papers) if (p.text === text) p.sure = true;
}
/** 그 운송장(여럿일 수 있어요)이 든 묶음에 이것만 남겨요. */
export function onlyTracking(list, ...texts) {
  const text = texts.join(', ');
  settleTracking(list);
  const rows = loose(list).filter(r => tracksOf(r).some(t => texts.includes(t)));
  const gone = rows.length ? rowTrackings(rows) : waiting(list);
  for (const r of rows) r.tracking = text;
  list.papers = list.papers.filter(p => texts.includes(p.text) || !gone.includes(p.text));
}
/**
 * 어느 묶음의 것인지 물을 운송장들 [{text, at: 지금 든 묶음, next: 바로 뒤에 넣은 번호의 묶음}]. 송장을 먼저 찍고 폰을 찍는 사람이면 뒤의 것이에요. 뒤의
 * 번호에 제 운송장이 있으면 안 물어요.
 */
export function looseTrackings(list, env) {
  if (list.head.trackingHand || !list.papers.length) return [];
  const groups = groupsOf(list, env);
  return list.papers.filter(p => !p.sure).flatMap(({ id, text }) => {
    const after = live(list).find(r => r.id > id);
    const next = after && !after.tracking && groups.find(g => g.rows.includes(after));
    const own = groups.filter(g => g.rows.some(r => tracksOf(r).includes(text)));
    return next && own.length === 1 && own[0] !== next ? [{ text, at: own[0], next }] : [];
  });
}
/** 그 번호들과 함께 떠난 운송장은 잊어요. */
const dropPapers = (list, rows) => {
  const gone = new Set(rowTrackings(rows));
  list.papers = list.papers.filter(p => !gone.has(p.text));
};
/** 칸에 다 못 담아서 빠지는 운송장들. 비고에 적힌 것은 빠지는 것이 아니에요. */
export function trackingLost(list, env) {
  const { note } = list.head;
  return uniq([...batchesOf(list, env).flatMap(b => b.lost), ...fit(tracksNow(list).free)[1]]).filter(t => !note.includes(t));
}
export function trackingToNote(list, env) {
  const { head } = list;
  const mark = '운송장 더: ';
  for (const t of trackingLost(list, env)) {
    const more = head.note.includes(mark) ? `${head.note}, ${t}` : [head.note.trim(), mark + t].filter(Boolean).join(' · ');
    if (more.length <= TEXT_MAX) head.note = more;
  }
}

// ───────── 긴 글 읽기 ─────────

/** readStock이 읽은 폰 하나의 운송장들. */
const shipsOf = r => (r.tracking ? r.tracking.split(', ') : []);
/** 이어 읽을 때 앞의 것과 겹쳐 읽는 대수. */
const BACK = 20;
/** 시트의 칸 안 줄바꿈 자리. 그 칸은 읽개가 한 줄로 세요. */
const BREAK = '\u0001';

/**
 * 앞에서 읽은 번호(from번째 줄 위의 것)를 뺀 글 둘: 번호만 빼서 모양을 지킨 것과, 첫 번호 위의 줄들에 from부터 바로 이은 것. 시트는 그 줄에 합친 칸의
 * 모델 · 거래처가 있을 수 있어 번호 칸과 그 폰의 송장 칸만 비우고, 글은 잇단 번호의 첫 줄을 남겨요(다 빼면 모델 줄끼리 붙어서 달리 읽혀요).
 */
function shorter(lines, rows, from) {
  const at = new Map();
  for (const r of rows) if (r.line < from) at.set(r.line, [...(at.get(r.line) || []), r.number, ...shipsOf(r)]);
  const head = lines.slice(0, from - 1);
  const rest = lines.slice(from - 1);
  const empty = (line, numbers) => line.split('\t').map(c => (numbers.some(x => squeeze(c).includes(x)) ? '' : c)).join('\t');
  const bare = lines.some(l => l.includes('\t'))
    ? head.map((l, i) => (at.has(i + 1) ? empty(l, at.get(i + 1)) : l))
    : head.filter((_, i) => !(at.has(i + 1) && at.has(i)));
  return [[...bare, ...rest], [...head.slice(0, Math.min(...rows.map(r => r.line)) - 1), ...rest]];
}

// ───────── 어느 폰의 것인지 모르는 통신사 말 ─────────

/** 글 속의 통신사 말. 뒤에 붙은 말(SKT로 · KT망 · 2대)은 안 봐요. 읽개가 모르는 말(알뜰 · MVNO · 3사 공용)도 통신사 이야기예요. */
const CARRIER_SAID = /(?<![A-Z0-9])(?:SKT?|KT|LG(?:U\+?|T)?|U\+)(?=\d{1,3}\s?대|[^A-Z0-9+]|$)|(?<![가-힣])(?:에스케이티?|케이티|올레(?!드)|엘지|유플|자급|언락|공기계|알뜰폰?(?![하한히]))|(?<![A-Z0-9])(?:MVNO(?![A-Z])|3\s?사\s?공용)/gi;
const CARRIER_HEAD = /^(?:이동|개통|입고)?통신(?:사|망)?명?$|^이통사$|^망$/;
/** '통신사 : …'의 값(다음 칸 · 다음 이름표 앞까지)과, 통신사를 아직 모른다고 적은 말. */
const CARRIER_LABEL = /(?:통신사|이통사)\s?[:：]\s?([^\t,/|]+?)(?=\s*(?:[\t,/|]|\s[^\s:：]{1,8}\s?[:：]|$))/;
/** 그 이름표에 적힌 것 모두(쉼표 · 빗금 뒤도. 다음 칸 · 다음 이름표 앞까지). */
const CARRIER_LABELS = /(?:통신사|이통사)\s?[:：]\s?([^\t]+?)(?=\s*(?:\t|[\s,/|][^\s,/|:：]{1,8}\s?[:：]|$))/g;
const CARRIER_UNSURE = /통신사(?:는|은|가|이)?\s?[^\t,/|:：]{0,12}?(?:미정|모름|모르|몰라|미확인)/;
/** 어느 통신사인지 없이 통신사를 말하는 줄(통신사 확인 중이에요 · 섞여 있어요). 늘 같다는 말 · 빈 이름표 · 상호(통신사랑)는 아니에요. */
const CARRIER_TALK = /(?<![가-힣])(?:이동)?(?:통신사|이통사)(?!랑|\s*[:：]?\s*$|.*(?:같(?!지)|동일|그대로|변(?:경|동)\s?없)).+/;
/** 탭 없이 붙은 머리줄의 말들. */
const HEAD_WORD = /^(?:(?:거래|입고|매입|출고|공급)처|모델명?|기종|상품명?|품명|단말기명?|기기명|색상?|컬러|용량|일련번호|번호|시리얼|IMEI|매장|위치|[입출]고[가일]|매입가|원가|단가|금액|수량|비고|메모|상태|구분|날짜)$/i;
const HEARD_MAX = 12;
/** 한 거래처의 구역에 적혔어도 글 전체의 이야기예요. */
const EVERY = /모두|전부|전체|모든|(?<![가-힣])다(?![가-힣])|총\s?\d/;
const saidIn = text => uniq((text.match(CARRIER_SAID) || []).map(w => carrierOf(w) || `'${w}'`));
/** 못 읽은 통신사 글 → 따옴표로 싼 말 하나. 빈 글 · 없다고 적은 글이면 없어요. */
function unread(text) {
  const w = plain(text, HEARD_MAX);
  return !w || /^(?:[-.?~]+|없음|해당\s?없음|#?N\/A)$/i.test(w) ? [] : [`'${w}'`];
}

/**
 * 이름표 한 줄에 통신사가 둘 이상이면(통신사: SKT, KT) 읽개는 그 가운데 하나를 그 폰들에 붙여요. 적힌 것이 그 폰들에 모두 나뉘어 붙지 않았으면 하나로
 * 뭉뚱그린 것이라 믿지 않아요: 그런 폰마다 [폰, 이름표의 통신사들]. said의 both가 그 줄의 이름표들에 적힌 통신사예요.
 */
function tear(rows, said, on, lines) {
  if (!said.some(x => x.both.length > 1)) return [];
  const all = lines.map((_, i) => i);
  const at = new Map(on.flatMap((x, i) => x.map(r => [r, i])));
  const tags = all.filter(i => said[i].words.length && !on[i].length);
  // 읽개처럼 위에서 가장 가까운 이름표를 봐요. 글이 폰으로 시작해 이름표로 끝나면 아래에서 찾아요. 다른 폰의 줄은 시트의 합친 칸만이에요
  const down = tags[0] > Math.min(...at.values()) && tags.at(-1) > Math.max(...at.values());
  const from = r => {
    const mine = at.get(r);
    const sides = [all.slice(0, mine).reverse(), all.slice(mine + 1)];
    return [mine, ...(down ? sides.reverse() : sides).flat()].find(i => said[i].words.includes(r.carrier) && (i === mine || !on[i].length || [i, mine].every(k => lines[k].includes('\t'))));
  };
  const groups = new Map();
  for (const r of rows.filter(x => x.carrier)) {
    const i = from(r);
    if (i !== undefined && said[i].both.length > 1) groups.set(i, [...(groups.get(i) || []), r]);
  }
  return [...groups].filter(([i, mine]) => !said[i].both.every(w => mine.some(r => r.carrier === w))).flatMap(([i, mine]) => mine.map(r => [r, said[i].both]));
}

/** 통신사를 말하는데 어느 것인지 없는 줄(CARRIER_TALK)의 말. 길면 낱말에서 끊어요. */
function talk(line) {
  const said = plain((CARRIER_TALK.exec(line) || [''])[0], TEXT_MAX);
  const words = line.split(/[\s·,/|]+/).filter(Boolean);
  const heads = words.filter(w => HEAD_WORD.test(w)).length;
  if (heads > 1 || (heads && heads === words.length - 1)) return '';
  return said.length > HEARD_MAX ? said.slice(0, HEARD_MAX + 1).replace(/\s\S*$/, '') : said;
}

/**
 * 글에 통신사 말이 있는데 읽개가 어느 폰에도 안 붙인 것을, 통신사가 없는 폰들의 heard에 적어요: ['KT', "'알뜰'"](따옴표는 모르는 말). 번호가 있는
 * 줄의 말은 그 줄의 폰 것이고, 번호가 없는 줄의 말은 누구 것인지 몰라서 모두에게 적어요. 거래처가 여럿이면 그 줄이나 그 위의 제목에 적힌 거래처의
 * 폰에만 적고, 어느 거래처의 것인지도 모르면(시트의 합계 줄) among과 함께 모두에게 적어요. 곁의 폰에 이미 붙은 말 · 상호 속의 이름(SK 가상유통)은 빼요.
 */
function hear(read, text, opt) {
  if (read.rows.every(r => r.carrier) && !/(?:통신사|이통사)\s?[:：]/.test(text)) return read;
  const lines = linesOf(text);
  const names = uniq([...(opt.suppliers || []), ...(opt.places || []), ...read.rows.flatMap(r => [r.supplier, r.place])]).filter(n => n && !carrierOf(n) && (saidIn(n).length || /통신사|이통사/.test(n)));
  const shops = names.length ? new RegExp(names.map(n => [...squeeze(n)].map(c => (c === '+' ? '\\+' : c)).join('[^A-Z0-9가-힣+]*')).join('|'), 'gi') : null;
  // 통신사 칸(머리줄 아래)의 글. 합친 칸은 위의 것이에요
  let head = -1;
  let above = '';
  const said = lines.map(whole => {
    const cells = whole.split('\t');
    const at = cells.length > 1 ? cells.findIndex(c => CARRIER_HEAD.test(squeeze(c))) : -1;
    if (at >= 0) [head, above] = [at, ''];
    else if (cells.length > 1) above = cells[head] || above;
    const line = shops ? whole.replace(shops, ' ') : whole;
    const words = saidIn(line);
    const [, label] = CARRIER_LABEL.exec(line) || [];
    const both = uniq([...line.matchAll(CARRIER_LABELS)].flatMap(m => saidIn(m[1]))).filter(w => !w.startsWith("'"));
    return { words: words.length ? words : unread(label || (CARRIER_UNSURE.exec(line) || [''])[0] || talk(cells.length > 1 ? '' : line)), both, cell: cells.length > 1 ? above : '' };
  });
  if (!said.some(x => x.words.length || x.cell)) return read;
  // 줄마다의 폰들. 폰은 나온 차례라서 앞 폰의 줄부터 찾아요
  const keys = lines.map(squeeze);
  const on = lines.map(() => []);
  let from = 0;
  for (const r of read.rows) {
    const at = keys.findIndex((k, i) => i >= from && k.includes(r.number));
    if (at >= 0) from = at;
    // 앞의 0이 빠진 번호는 글에 그대로 없어요
    on[at >= 0 ? at : Math.min(r.line, lines.length) - 1].push(r);
  }
  const torn = tear(read.rows, said, on, lines);
  for (const [r] of torn) r.carrier = null;
  const heard = new Map(read.rows.filter(r => !r.carrier).map(r => [r, []]));
  for (const [r, words] of torn) heard.get(r).push(...words);
  const among = new Map(read.rows.map(r => [r, []]));
  const add = (rows, words, to = heard) => rows.forEach(r => heard.has(r) && to.get(r).push(...words));
  const lost = new Set(read.bad.filter(b => b.why !== 'none' && b.why !== 'tracking').map(b => b.line - 1));
  const owner = new Map(read.rows.map(r => [r, squeeze(r.supplier)]));
  const owners = uniq([...owner.values()]);
  /** 지금 구역의 거래처(제목 줄에 적힌 이름). 소계 줄처럼 그 아래에 그 거래처의 폰이 안 이어지면 제목이 아니에요. */
  let part = [];
  said.forEach(({ words, both, cell }, i) => {
    const named = owners.length > 1 ? owners.filter(n => n && keys[i].includes(n)) : [];
    if (named.length) part = !on[i].length && named.includes(owner.get((on.slice(i).find(x => x.length) || [])[0])) ? named : [];
    if (on[i].length) {
      add(on[i], words.filter(w => !on[i].some(r => r.carrier === w)));
      // 하나로 못 정한 칸의 글(알뜰 · SKT/KT)은 읽개가 비고로 옮겨요(합친 칸이면 그 아래 줄에도). '미정'은 빈칸으로 봐요
      const own = saidIn(cell);
      add(on[i].filter(r => /^(?:미정|모름)$/.test(cell) || (cell && r.note.includes(plain(cell, HEARD_MAX)))), own.length ? own : unread(cell));
    } else if (words.length && !lost.has(i)) {
      // 바로 위나 아래 폰이 이 줄의 통신사를 받았으면 그 폰의 말이에요. 통신사가 둘인 이름표는 하나만 빼면 나머지가 답처럼 보여요
      const near = [on.slice(0, i).filter(x => x.length).at(-1), on.slice(i).find(x => x.length)].flatMap(x => x || []);
      const left = words.filter(w => both.length > 1 || !near.some(r => r.carrier === w && !said[on.findIndex(x => x.includes(r))].words.includes(w)));
      const whose = named.length ? named : EVERY.test(lines[i]) ? [] : part;
      add(read.rows.filter(r => !whose.length || whose.includes(owner.get(r))), left, owners.length > 1 && whose.length !== 1 ? among : heard);
    }
  });
  const told = r => {
    const [own, all] = [heard.get(r) || [], among.get(r)].map(uniq);
    if (!own.length) return all.length ? { heard: all, among: true } : null;
    // 제 거래처의 말과 글 전체의 말이 어긋나면 둘 다 물어요
    return { heard: own.some(w => all.includes(w)) ? own : uniq([...own, ...all]) };
  };
  return { ...read, rows: read.rows.map(r => ({ ...r, ...told(r) })) };
}

/** 글의 줄들. 시트의 칸 안 줄바꿈은 읽개처럼 한 줄로 세요. */
function linesOf(text) {
  const all = tidy(text);
  return (all.includes('\t') ? all.replace(/(^|[\t\n])"((?:[^"]|"")*)"(?=[\t\n]|$)/g, (_, a, b) => `${a}"${b.split('\n').join(BREAK)}"`) : all).split('\n');
}

/** 그 폰을 안 받을 수 있다는 말. 입고할 폰이 맞는지 묻는 까닭(ask)은 이 말 말고도 있어요(번호의 이름표를 몰라요 · 통신사가 둘이에요). */
const CANCEL_SAID = /취소|정정|반품|반납|회수|교품|교환(?!권)|보류|제외|분실/;

/**
 * 번호 곁에 '입고가 95만'처럼 적은 금액을 그 폰의 입고가로 넣고, 안 넣은 것은 세어 둬요(unpriced: lost 어느 폰의 것인지 몰라요 · maybe 입고가인지 몰라요 ·
 * no 넣으면 안 돼요: [까닭, 수]들 · told 넣은 입고가를 고치는 것일 수 있는 줄들 · look 넣은 폰의 비고나 줄에 있는 다른 금액들). 시트의 입고가 칸에서 읽은 금액도 부가세가 빠졌거나 어느 칸이 입고가인지 모르면 빼요.
 * 한 번호의 입고가가 여러 개면(many) 읽개는 앞의 것만 줘서, 비우고 의심(costs)을 달아요.
 */
function price(read, text, opt) {
  const { costs, looks, lost, maybe, no: whys, table, many, told } = costsSaid(tableText(text, opt) || text);
  if (!costs.size && !lost && !maybe && !whys.length && !table.size && !many.size && !told.length) return read;
  const bare = r => r.number.replace(/^0+/, '');
  const said = r => costs.get(r.number) ?? costs.get(bare(r)) ?? null;
  const twice = r => many.has(bare(r));
  const no = [...whys], look = [];
  const add = why => no.push(why);
  let open = 0;
  const rows = read.rows.map(r => {
    if (twice(r)) return { ...r, cost: null, doubt: [...r.doubt, 'costs'] };
    const at = table.get(r.line);
    const here = (at && at.nos.has(bare(r)) ? at : [...table.values()].find(x => x.own.has(bare(r)))) || {}, had = r.cost ?? null;
    if (blank(had)) {
      const v = here.won ?? said(r);
      if (here.why) add(here.why);
      if (here.open) open += 1;
      if (v !== null) look.push(here.look || looks.get(r.number) || looks.get(bare(r)));
      return v === null ? r : { ...r, cost: v };
    }
    const why = here.why || here.none || (here.won !== undefined && here.won !== had && !here.two ? MANY_WON : null);
    if (why) add(why);
    else look.push(here.look);
    return why ? { ...r, cost: null } : here.two ? { ...r, cost: here.won } : r;
  });
  // 같은 번호를 두 번 적은 표는 앞줄만 rows에 있어요. 뒷줄의 다른 금액도 말해요
  for (const [line, x] of table) {
    if (x.look && !rows.some(r => r.line === line) && rows.some(r => !blank(r.cost ?? null) && x.own.has(bare(r)) && !(table.get(r.line) || {}).look)) look.push(x.look);
  }
  // 이름 없이 적은 금액(119만)은 넣은 입고가가 없으면 그 폰의 값일 수 있고, 넣은 입고가나 그 합과 같으면 같은 말이에요
  const put = rows.map(r => r.cost ?? null).filter(v => !blank(v)), same = new Set([...put, put.reduce((a, b) => a + b, 0)]);
  const loose = put.length ? 0 : told.filter(t => t.won !== null).length;
  return { ...read, unpriced: { lost, maybe: maybe + open + loose, no: countWhys(no), told: put.length ? told.filter(t => !same.has(t.won ?? t.only)) : [], look: look.filter(Boolean) }, rows };
}

/** 비고에 있어도 그 폰의 취소 · 반품이 아닌 말: 딸린 것의 말(박스 분실 · 필름 교환)과 기한 · 없다는 말(교환 7일 이내 · 취소 없음 · 개통취소건 아님), 정정발행 · 미취소 · 일반품. */
const ASIDE = /(?:배터리|액정|필름|케이스|박스|충전기|유심|사은품)\s?(?:교환|제외|분실)|(?:취소|반품|교환)(?:은?\s?\d+\s?일\s?(?:이내|안|내|까지)|\s?(?:건|폰|이력)?\s?(?:없음|아님))|정정\s?발행|(?<![가-힣\d])(?:미취소|미반품|일반품)/g;
/** 안 된다고 적은 말(반품X · 교환/반품: X · 취소여부 N · 반품 안함). 앞의 취소나 앞말이 붙은 것(취소, 반품X · 고객반품, 교환X)은 그 폰에 생긴 일이라 남겨요. '반품 x 1'은 한 대예요. */
const REFUSED = /(?:(?<![가-힣])(?:(?:반품|교환|환불)[\s/·,및]{0,3}){1,3})?(?:취소|반품|교환|환불)(?:\s?(?:건|폰|이력|여부))?[은는이가]?(?:[x×❌n](?![a-z\d])|[\s:(]{1,3}[x×❌n](?![a-z]|\s?\d)|\s?안\s?(?:함|해요?|합니다|[돼되]|받[음아])(?![가-힣]))/gi;
/**
 * 비고에 그 폰을 안 받을 수 있다는 말이 있는지. 읽개는 시트의 비고 칸을 적힌 글로만 옮겨서, 지어낸 번호 아래에 한 줄로 적어 다시 읽혀 봐요: 조건을 적은
 * 말(반품 불가 · 취소 시 연락)은 읽개가 가려요. 모델이 든 말(17프로로 교환)은 그 회사의 번호에만 붙어서 갤럭시와 아이폰 번호로 한 번씩 봐요. 앞말에 붙여
 * 적은 것(개통취소건)은 띄워서, 띄어 적은 것(개통 취소건)과 똑같이 봐요. 그 폰에 생긴 일이 아닌 이름(개통취소이력 · 왕복반품비)은 안 띄워요.
 */
function noted(note) {
  if (!CANCEL_SAID.test(note)) return false;
  const line = note.replace(REFUSED, ' ').replace(ASIDE, ' ').replace(/(?<=\S)(?=(?:취소|반품)(?!이력|여부|(?:배송|택배)?비))/g, ' ');
  return ['1234567', 'ABCDE12345'].some(number => readStock(`${number}\n${line}`).rows.some(r => r.doubt.includes('ask')));
}

// 그 색이 아니라는 말(색 바로 뒤에 와요): 실버 아니고 · 실버 말고 · 실버 대신 · 실버 → · 실버에서 · 실버 X · 실버로 잘못 적었어요
const NOT_THIS = /^\s?(?:색상?)?\s?[은는이가도]?\s?(?:아[니닌님닙]|말고|대신|에서|→|➡|[-=]+>|\(?[x×❌]\)?(?![a-z\d])|(?:으?로\s?)?(?:잘못|적[었혔혀힌]))/i;
// 폰이 아니라 딸린 것의 색(블루 케이스)
const PARTS = /케이스|필름|박스|상자|커버|스트랩|충전|이어폰|유심|스티커|파우치|봉투|가방/;
// 색을 고쳐 적은 글에서 비고로 남길 것이 아닌 말: 고쳐 달라는 말(MEND)과 군말(IDLE). 말끝까지 맞는 꼴만이에요: 교체폰 · 맞교환건 · 확인필요 · 색상불량은 비고예요
const PLEASE = '(?:부탁(?:드려요|드립니다|드릴게요|해요|합니다)?|바랍니다|주세요|주십시오|줘요)', DONE = '(?:어요|습니다|네요|는데요?|음)';
const DOING = `(?:이?요|입니다|이?에요|예요|[합됩]니다|[함됨]|해(?:요|서)?|(?:했|됐|되었)${DONE})?${PLEASE}?`;
const MEND = new RegExp(`^(?:[xo×❌⭕]|대신|잘못|(?:색[상깔]?[은이]?)?(?:정정|수정|변경|교체|오류|오타)${DOING}|맞(?:아요?|습니다|음|네요|는데요?)|아(?:니(?:[고구]요?|라|요|에요|예요)|닌데요?|님|닙니다|녜요)`
  + `|바(?:꿔|꾸어)(?:요|서|${PLEASE})?|바(?:꿨|뀌었)${DONE}|바[꿈뀜뀐]|고쳐(?:요|서|${PLEASE})?|고쳤${DONE}|고침|적(?:혀|힘|음)|적어${PLEASE}|(?:잘못)?적(?:었|혔|혀있|어드렸)${DONE})$`, 'i');
const IDLE = new RegExp(`^(?:번|네{1,2}|넵|넹|예|아|앗|어|아이[고구]|[이그저요]|[이그요]거[는만]?|[이그]것[은만]?|[이요]건|폰[은이도]?|번호[는가]?|제가|저희가?|다시|보니까?|죄송(?:합니다|해요)?|${PLEASE}`
  + `|색[상깔]?(?:[은는이가을를도만]|으로|입니다|이에요|예요)?|(?:재?확인|입고|등록|처리)${DOING}|확인(?:해보|하)니까?|(?:해|넣어|올려)(?:요|서|${PLEASE})?|임|(?:보(?:냈|내드렸)|나갔|왔|됐|되었)${DONE}|나?갑니다|나?가요)$`);
const HUE_TAIL = /^(?:에서|인데|네|였|이었|이?라|폰|[이가은는도]?$)/;
/** 토씨를 붙여 적어서 읽개가 색으로 안 본 말의 색('실버에서' · '딥블루인데' → 실버 · 딥블루). '블루투스'처럼 다른 말이면 ''. */
function hueOf(word) {
  for (let n = word.length; n > 1; n -= 1) {
    const { hues, rest } = huesIn(word.slice(0, n));
    if (hues.length === 1 && !rest.length) return HUE_TAIL.test(word.slice(n)) ? hues[0] : '';
  }
  return '';
}
const huesSaid = note => { const { hues, rest } = huesIn(note); return uniq([...hues, ...rest.map(hueOf)].filter(Boolean)); };
/** 모델 말 없이 색이 적힌 폰마다 그 줄에서 아니라고 한 색들(off)을 적어 둬요: 읽개의 비고에는 '실버 아니고 딥블루'가 '실버 딥블루'로만 남아요. */
function denied(read, text) {
  const lines = linesOf(text), upper = lines.map(t => t.toUpperCase());
  // 500대가 넘는 글은 뒤를 다시 읽어서 줄 번호(line)가 안 맞아요. 앞의 0이 빠진 번호는 글에 그대로 없어서 읽은 줄을 봐요
  const own = ({ number, line }) => lines[(upper[line - 1] || '').includes(number) ? line - 1 : upper.findIndex(t => t.includes(number))] || lines[line - 1] || '';
  const not = (hue, line) => line.split(hue).some((after, i, all) => i > 0 && !/[가-힣a-z]$/i.test(all[i - 1]) && NOT_THIS.test(after));
  return { ...read, rows: read.rows.map(r => {
    const off = r.name || !r.note ? [] : huesSaid(r.note).filter(hue => not(hue, own(r)));
    return off.length ? { ...r, off } : r;
  }) };
}
/**
 * 모델 말 없이 색이 적힌 글(note)이 말하는 이 폰의 색 {to: 색 하나, 어느 색인지 모르면 '', said: 적힌 색들, note: 색과 고쳐 달라는 말을 뺀 비고, odd: 모르는 말도 있는지, mend: 고쳐
 * 달라는 말이 있는지}. 폰의 색 이야기가 아니면 null. 용량도 같이 적었으면(512 딥블루) 색만 바꿀 글이 아니라 to가 ''이에요.
 */
function hueSaid(note, off = []) {
  const all = huesSaid(note);
  if (!all.length || PARTS.test(note)) return null;
  const to = all.filter(hue => !off.includes(hue));
  const words = huesIn(note).rest.filter(w => !hueOf(w)), more = words.filter(w => !MEND.test(w) && !IDLE.test(w)), size = w => sizesOf(w).length > 0;
  const sized = more.some(size);
  return { to: to.length === 1 && !sized ? to[0] : '', said: sized ? note : all.join(' '), note: sized ? '' : more.join(' '), odd: !more.every(size), mend: words.some(w => MEND.test(w)) };
}

/**
 * 글을 끝까지 읽고(readOn), 어느 폰의 것인지 모르는 통신사 말도 들어 두고(hear), 글에 적힌 입고가도 넣어요(price). 물을 폰(ask)에는 cancel: 글에 취소 · 반품 같은 말이 있어요 · said: 그 말이
 * 그 폰의 줄이나 비고에 있어요(안내나 다른 폰의 말일 수도 있어서 따로예요). unlisted: 제목 줄에 적힌, 목록에 없는 거래처들 [{name, as}].
 */
export function readLong(text, opt) {
  const all = denied(price(hear(readOn(text, opt), text, opt), text, opt), text);
  const read = { ...all, unlisted: unlisted(text, all.rows, opt, readOn) };
  if (!CANCEL_SAID.test(text)) return read;
  const lines = linesOf(text);
  const told = lines.filter(t => CANCEL_SAID.test(t)).map(squeeze).join('\n');
  const notes = new Map(uniq(read.rows.map(r => r.note)).map(note => [note, noted(note)]));
  return { ...read, rows: read.rows.map(r => {
    const note = notes.get(r.note);
    // 앞의 0이 빠진 번호는 글에 그대로 없어서 읽은 줄도 봐요
    return note || r.doubt.includes('ask') ? { ...r, doubt: uniq([...r.doubt, 'ask']), cancel: true, said: note || told.includes(r.number) || CANCEL_SAID.test(lines[r.line - 1] || '') } : r;
  }) };
}

/**
 * 글을 끝까지 읽어요. readStock은 앞의 500대만 주고 나머지는 세기만 해서(cut), 읽은 번호를 뺀 글을 다시 읽어 이어요. 겹쳐 읽은 번호들이 앞에서와
 * 똑같이 읽힐 때만 믿어요: 다르면 뒤의 모델이나 거래처도 틀려요. 끝내 못 읽은 대수는 cut에 남아요.
 */
function readOn(text, opt) {
  const read = readStock(text, opt);
  if (!read.cut) return read;
  const got = new Map(read.rows.map(r => [keyOf(r), r]));
  let lines = linesOf(text);
  let { rows, cut } = read;
  const follow = () => {
    const back = rows.slice(-BACK);
    for (const some of shorter(lines, rows, Math.min(...back.map(r => r.line)))) {
      const more = readStock(some.join('\n').split(BREAK).join('\n'), opt);
      const now = new Map(more.rows.map(r => [keyOf(r), r]));
      const joined = back.slice(-BACK / 2).map(keyOf).every(k => now.has(k) && same({ ...now.get(k), line: 0, tracking: '' }, { ...got.get(k), line: 0, tracking: '' }));
      if (joined && (!more.cut || more.rows.some(r => !got.has(keyOf(r))))) return [some, more];
    }
    return null;
  };
  while (cut && got.size < LIST_MAX) {
    const next = follow();
    if (!next) break;
    [lines, { rows, cut }] = next;
    for (const r of rows) if (!got.has(keyOf(r))) got.set(keyOf(r), r);
  }
  return { ...read, rows: [...got.values()], dup: read.rows.length + read.dup + read.cut - got.size - cut, cut };
}

// ───────── 줄 넣기 ─────────

/** 갈래(아이폰 · 갤럭시)를 모델 이름 글로 봐요. 사람이 만든 모델은 'S26 울트라'처럼 이름뿐이기도 해요. 모르면 null이에요(서버의 kind_warn과 같은 뜻). */
export function kindOf(model) {
  const text = model ? `${model.model_name ?? ''} ${model.pet_name ?? ''}` : '';
  const apple = /아이폰|아이패드|애플|IPHONE|IPAD|APPLE|(?:^|[^A-Z])(?!FLIP)[A-Z]{0,2}IP\d/i.test(text);
  const samsung = /갤럭시|삼성|플립|폴드|퀀텀|점프|와이드|버디|GALAXY|SAMSUNG|FLIP|FOLD|QUANTUM|JUMP|WIDE|BUDDY|(?:^|[^A-Z])SM-?[A-Z]\d|(?:^|[^A-Z0-9])[SAF](?:\d{1,2}(?!\d)|\d{3}N)/i.test(text);
  return apple === samsung ? null : apple ? 'apple' : 'samsung';
}
const choiceModel = c => (c ? c.model || c.new_model : null);

/** 견주는 모델 글: 빈칸은 안 보고, 용량은 한 모양으로 봐요(256G · 256GB · 256기가 → 256, 1TB · 1테라 → 1T). */
const modelKey = text => squeeze(text).replace(/(\d)(?:GB?|기가)(?=\D|$)/g, '$1').replace(/(\d)(?:TB?|테라)/g, '$1T');

/** 모델 한 줄 글: 이름에 펫네임 · 용량이 이미 들어 있으면 두 번 적지 않아요. */
export function modelLine(m) {
  const pet = m.pet_name && !squeeze(m.model_name).includes(squeeze(m.pet_name)) ? m.pet_name : null;
  const cap = m.capacity && !modelKey(`${m.model_name} ${pet ?? ''}`).includes(modelKey(m.capacity)) ? m.capacity : null;
  return [m.model_name, pet, cap, m.colour].filter(Boolean).join(' · ');
}

/**
 * 모델의 용량(견주는 꼴). 모델 표에 붙여 넣은 모델처럼 용량 칸이 비었으면 이름에서 찾아요: 서버가 모델명에서 찾는 꼴(plan.rs의 capacity_of: _256G ·
 * _1T · -256 · -1T)과 사람이 적은 '256G'예요.
 */
const IN_NAME = [/(?:^|\D)((?:16|32|64|128|256|512)(?=\s?(?:G|기가))|[12]\s?T)/i, /-(16|32|64|128|256|512)(?=[ (-]|$)/];
const capacityOf = m => modelKey(m.capacity || (IN_NAME.map(re => re.exec(m.model_name || '')).find(Boolean) || [])[1]);

/** 이 모델을 다 적은 글들(이름 · 용량 · 색의 차례, 제조사 이름과 긴 색 이름의 앞말, 펫네임 대신 모델 코드는 사람마다 달라요). */
function spellings(m) {
  const cap = capacityOf(m);
  const [, code, inside] = /^([^(]+)\((.+)\)$/.exec(m.model_name || '') || [];
  const names = [m.pet_name, m.model_name, code, inside].map(modelKey).filter(Boolean);
  const colours = uniq([m.colour, String(m.colour ?? '').split(' ').at(-1)].map(modelKey));
  const out = new Set();
  for (const full of names.flatMap(n => uniq([n, n.replace(/^(?:아이폰|갤럭시)(?=.)/, '')]))) {
    const has = Boolean(cap) && full.includes(cap);
    const name = has ? full.replace(cap, '') : full;
    for (const c of colours) {
      const ways = [[name, cap, c], [name, c, cap], [c, name, cap], ...(has ? [[full, c]] : [])];
      ways.forEach(w => out.add(w.join('')));
    }
  }
  return out;
}

/**
 * 찾은 모델 가운데 적은 글과 갈래 · 용량 · 색이 모두 맞는 하나. 다르거나 덜 적었으면 하나뿐이어도 null이에요: 서버는 딱 맞는 것이 없으면 비슷한
 * 것을 줘요.
 */
export function exactModel(text, models) {
  const said = modelKey(text);
  const hit = models.filter(m => spellings(m).has(said));
  return hit.length === 1 ? hit[0] : null;
}

/** 고정한 모델. 다른 갈래의 번호에는 안 붙어요. 이름으로 갈래를 모르면 처음 붙은 번호의 갈래로 봐요. */
function pinFor({ pin }, brand) {
  if (!pin) return null;
  pin.brand = pin.brand || kindOf(choiceModel(pin)) || brand;
  return pin.brand === brand ? pin : null;
}

function rowOf(list, u, via, env) {
  const staff = env.role === 'staff';
  const name = plain(u.name, NAME_MAX);
  const pin = name ? null : pinFor(list, u.brand);
  return {
    id: list.seq += 1, brand: u.brand, number: u.number, via, raw: u.raw || null, format: u.format || null,
    gtin: u.gtin || null, gtin_doubt: Boolean(u.gtin_doubt), boxed: (via === 'photo' && !u.gtin_doubt && u.gtin) || null, paired: false, slipped: false, share: null, code: u.code || null, code_one_colour: Boolean(u.code && u.code_one_colour), name,
    carrier: carrierIn(env, u.carrier), heard: carrierIn(env, u.carrier) ? [] : u.carrier ? [u.carrier] : u.heard || [], among: Boolean(u.among), ...lastTime(env), defect: Boolean(u.defect), note: plain(u.note, TEXT_MAX), noted: plain(u.noteCell, TEXT_MAX), cost: staff ? null : u.cost ?? null,
    supplier: supplierIn(env, u.supplier), place: staff ? null : placeIn(env, u.place), tracking: u.tracking || '',
    doubt: uniq([...(u.doubt || []).filter(d => !(staff && d === 'costs')), ...(via === 'typed' ? ['typed'] : [])]), asks: u.asks || null, cancel: Boolean(u.cancel), said: Boolean(u.said), queried: false, next: null,
    look: 'wait', ask: 0, seen: null, held: null, pick: null, pin, unpinned: Boolean(list.pin && !name && !pin), send: null, sent: null,
  };
}

/** 화면을 다시 열 때: 그사이 재고가 바뀌었을 수 있어서 안 보낸 줄을 모두 다시 물어요. */
export function lookAll(list) {
  loose(list).forEach(lookAgain);
}

const lookAgain = row => Object.assign(row, { look: 'wait', ask: 0 });

/** 다시 붙인 글과 견줄 칸들. */
const CHANGED = { name: '모델', gtin: '상품 바코드', supplier: '거래처', carrier: '통신사', place: '매장', cost: '입고가', note: '비고' };
/** 빈 칸. 맞는지 묻고 있는 지난번 거래처(guess)도 아직 안 정해진 것이라, 새 글이 답이에요. */
const blank = v => v === null || v === '' || Boolean(v && v.guess);
/** 정해진 값: 줄의 것, 없으면 위 칸에서 고른 것. 지난번 것이나 기본으로 보이던 것은 null이에요(글이 먼저예요). */
function setValue(list, row, key) {
  const { head } = list;
  if (!blank(row[key])) return row[key];
  return key === 'carrier' ? headCarrier(list, row) || null : key !== 'cost' && !row[key] && head[`${key}Sure`] ? head[key] : null;
}
// 모델 글에 적은 용량(256 · 256GB · 256기가 · 1TB)과, 번호의 갈래로 이미 아는 제조사 이름
const SIZES = /(?<![\dA-Z])(?:(?:32|64|128|256|512|1024)\s?(?:GB?|기가)?|[12]\s?(?:TB?|테라))(?![\dA-Z])/gi;
const sizesOf = text => (text.match(SIZES) || []).map(modelKey);
const MAKERS = /아이폰|애플|갤럭시|삼성|IPHONE|APPLE|GALAXY|SAMSUNG/gi;
// 같은 폰을 부르는 영어와 우리말(서버의 names.rs도 같은 말로 봐요). 카톡으로 온 폰의 단가표는 이름 · 색을 영어로 적기도 해요
const KIN = Object.fromEntries(`PRO 프로 MAX 맥스 PLUS 플러스 ULTRA 울트라 AIR 에어 MINI 미니 FLIP 플립 FOLD 폴드 EDGE 엣지 BLACK 블랙 WHITE 화이트 SILVER 실버 GOLD 골드 GRAY 그레이 GREY 그레이 GRAPHITE 그래파이트
  BLUE 블루 NAVY 네이비 PURPLE 퍼플 VIOLET 바이올렛 PINK 핑크 GREEN 그린 MINT 민트 RED 레드 ORANGE 오렌지 YELLOW 옐로우 CREAM 크림 BEIGE 베이지 LAVENDER 라벤더 LILAC 라일락 TITANIUM 티타늄 NATURAL 내추럴 DESERT 데저트
  COBALT 코발트 MIDNIGHT 미드나이트 STARLIGHT 스타라이트 ULTRAMARINE 울트라마린 SAGE 세이지 CORAL 코랄 SHADOW 섀도우 DEEP 딥 DARK 다크 LIGHT 라이트 TEAL 틸 ROSE 로즈 SKY 스카이 SPACE 스페이스 CLOUD 클라우드 COSMIC 코스믹
  MIST 미스트 ICY 아이시 ICE 아이스 JET 제트 AWESOME 어썸 PHANTOM 팬텀`.split(/\s+/).flatMap((w, i, all) => (i % 2 ? [] : [[w, all[i + 1]]])));
const KIN_WORDS = new RegExp(Object.keys(KIN).sort((a, b) => b.length - a.length).join('|'), 'g');
/**
 * 견줄 모델 글: 줄이거나 영어로 적은 말을 한 말로 바꿔요(17PM · 17 PRO MAX → 17프로맥스, S26+ → S26플러스, Z Flip7 → 플립7). 14 · 15 · 16의 P는 플러스인지 프로인지
 * 몰라서 그대로예요. 5G는 5G로만 나온 S · 폴드 · 플립에서만 빼요: A16은 5G와 LTE가 다른 폰이에요.
 */
function kin(text) {
  const t = String(text ?? '').toUpperCase().replace(/SM-?(?=[A-Z]\d{3})/g, '').replace(/([A-Z]\d{3})N(?![A-Z])/g, '$1')
    .replace(/(1\d\s?)(?:PR?M|프맥)(?![A-Z])/g, '$1프로맥스').replace(/(1\d\s?)PR(?![A-Z])|(?<!\d)(1[1-37-9]\s?)P(?![A-Z])/g, '$1$2프로')
    .replace(/(S2\d\s?)U(?![A-Z])/g, '$1울트라').replace(/(S2\d\s?)P(?![A-Z])|(\d\s?)\+/g, '$1$2플러스')
    .replace(KIN_WORDS, w => KIN[w]).replace(/Z\s?(?=플립|폴드)/g, '');
  return /S2\d|플립|폴드/.test(t) ? t.replace(/5G/g, '') : t;
}
/** 글(said)이 이 모델을 적은 것인지: 다른 표기여도, 용량 · 색을 덜 적었어도요. 견주는 글에서는 A16 5G와 A165(LTE)가 같은 글이 될 수 있어서 5G는 따로 봐요. */
function speltAs(said, model) {
  if (!model) return false;
  const text = kin(said), m = { ...model, ...Object.fromEntries(['model_name', 'pet_name', 'colour'].map(k => [k, kin(model[k])])) };
  if (/5G/.test(text) !== /5G/.test(modelLine(m))) return false;
  const [all, cap] = [spellings(m), capacityOf(m)];
  return ['', m.colour, cap, `${cap} ${m.colour}`].some(rest => all.has(modelKey(`${text} ${rest}`)));
}
/**
 * 모델 글 둘(앞의 것 name · 새 것 said)이 같은 폰을 말하는지: 띄어쓰기 · 제조사 이름 · 줄이거나 영어로 적은 말만 다르거나, 용량 · 색을 덜 적었거나, 이 줄의 모델(m)을
 * 다르게 적은 것이에요. 빠지면 다른 폰이 되는 말(프로맥스 → 프로 · S26 울트라 → S26)을 덜 적은 것은 고친 글일 수 있어서 아니에요. 색은 서버가 앞의 글에서 찾은 것이에요.
 */
function samePhone(name, said, colour, m) {
  const hues = kin(colour).split(' ').map(squeeze).filter(Boolean);
  const bare = text => hues.reduce((t, w) => t.split(w).join(''), squeeze(kin(text).replace(SIZES, ' ').replace(MAKERS, ' ')));
  const had = sizesOf(name);
  return (['', bare(name)].includes(bare(said)) && sizesOf(said).every(x => had.includes(x))) || speltAs(said, m);
}
// 견준 답. 표는 같은 글 몇 가지가 되풀이돼요: 1000대를 고쳐 보낸 표를 그릴 때마다 줄마다 다시 견주면 찍기가 밀려요
const judged = new Map();
/** 새 글의 모델 말이 이 줄과 같은 폰을 말하는지. 번호가 같이 적힌 제 라벨이 말한 모델은 글로 못 바꾸는 것이라 견줄 것이 없어요. */
function sameName(list, row, said) {
  const { model, split } = row.seen || {};
  if (model && ['label_key', 'code'].includes(toldBy(row.seen))) return true;
  const colour = String((split && split.colour) || '');
  const m = choiceModel(modelOf(list, row));
  const key = JSON.stringify([row.name, said, colour, m && [m.model_name, m.pet_name, m.capacity, m.colour]]);
  if (judged.size > 2 * LIST_MAX) judged.clear();
  if (!judged.has(key)) judged.set(key, samePhone(row.name, said, colour, m));
  return judged.get(key);
}
/** 그 줄의 이 칸이 다른 글(from)과 같은지. 비고는 비고 칸에 적힌 글끼리 견줘요: note에는 다른 칸의 모르는 말도 섞여요. */
const agreed = (list, row, key, from) => (key === 'name' ? sameName(list, row, from.name) : key === 'note' ? squeeze(row.noted) === squeeze(from.noted) : same(setValue(list, row, key), from[key]));
/** 상품 바코드가 그 폰의 상자에서 온 것인지: 찍개로 찍은 짝(paired)이나, 사진에서 짝까지 확실하게 읽은 것(boxed: 그 바코드)이에요. */
const fromBox = row => row.paired || Boolean(row.gtin && !row.gtin_doubt && row.boxed === row.gtin);
/**
 * 새로 붙인 글의 이 칸이 다르면 새 값으로 바꿀지 물을지. 확인 대기에 있는 폰은 모델(글 · 상품 바코드)과, 비어 있어서 넣을 칸만이에요: 글이 다른 폰이라고 해서 못 넣고 있는
 * 폰도 모델을 고치면 같이 넣어요. 그 폰의 비고는 묶음에서 적으라고 하는 것이라 옛것이면 안 돼요. 상자에서 직접 찍은 상품 바코드는 글로 못 바꿔서 안 물어요(pairNotes가 말해요).
 * 그 폰에 벌써 있는 통신사 · 입고가는 새 글이 그 폰의 것과 다를 때 말해요: 새 글의 것으로 바꾸면 그 폰의 것과 다르다는 글과 넣은 뒤의 알림이 나와요.
 */
function tells(row, k) {
  const at = thereOf(row);
  // 사진을 다시 올린 것이면 그것도 상자의 것이라 물어요
  if (k === 'gtin') return !fromBox(row) || Boolean(!row.paired && row.next.boxed);
  if (!at || ['name', 'note'].includes(k) || at.left.includes(k)) return true;
  return (k === 'cost' || (k === 'carrier' && Boolean(at.carrier))) && row.next[k] !== at[k];
}
/** 새로 붙인 글(next)이 다르게 적은 칸들. */
const changedOf = (list, row) => (row.next ? Object.keys(CHANGED).filter(k => k in row.next && tells(row, k) && !agreed(list, row, k, row.next)) : []);
const changedRows = list => loose(list).filter(r => (canSend(r) || thereOf(r)) && changedOf(list, r).length);

/** 이미 있는 번호가 새로 붙인 글과 다르다는 글. 없으면 ''. */
export function changedText(list) {
  const rows = changedRows(list);
  if (!rows.length) return '';
  if (rows.every(r => r.next.sender && changedOf(list, r).join() === 'supplier')) return `${rows.length}대는 거래처가 카톡 보낸 사람(${uniq(rows.map(r => r.next.sender)).join(', ')})과 달라요`;
  const keys = new Set(rows.flatMap(r => changedOf(list, r)));
  return `${rows.length > 1 ? `이미 있는 ${rows.length}대가` : `${rows[0].number}이(가)`} 새로 붙인 글과 달라요: ${Object.keys(CHANGED).filter(k => keys.has(k)).map(k => CHANGED[k]).join(' · ')}`;
}
/** 새로 붙인 글의 값으로 바꿔요. 바꾼 대수를 돌려줘요. open: 지금 바꿔도 되는 줄인지(확인 대기에 넣는 중이면 안 돼요: 그 값은 넣은 뒤 알림으로 남아요). */
export function takeChanged(list, open = () => true) {
  const rows = changedRows(list).filter(open);
  for (const row of rows) {
    const { next } = row;
    const keys = changedOf(list, row);
    const { from, held } = modelOf(list, row) || {};
    for (const k of keys) row[k] = next[k];
    if (keys.includes('note')) row.noted = next.noted;
    if (keys.includes('gtin')) row.boxed = next.boxed || null;
    row.next = unasked(next);
    // 찍은 상품 바코드를 보고 사람이 고른 모델은 새 글이 못 이겨요: 그대로 두고 다르다고 말해요
    if (keys.includes('name')) Object.assign(row, { unlike: fromBox(row) && from === 'group' && !held });
    if (keys.includes('name')) renamed(row, next.why); else if (keys.includes('gtin')) recoded(row);
  }
  return rows.length;
}
/**
 * 모델 글을 새 글의 것으로 바꾼 줄. 고른 모델과 서버가 찾은 것은 앞의 글의 것이라 비우고 다시 물어요: 못 물어봐도 앞의 모델로 안 들어가요. 모델을 의심한 까닭도 새
 * 글의 것이에요. 서버는 글보다 상품 바코드를 먼저 봐서, 글에 있던 바코드는 새 글의 것으로 바꾸고 없으면 앞의 것은 짝을 모르는 것으로 둬요. 상자에서 찍은
 * 것(fromBox)은 글이 고칠 수 없는 것이라 그대로 둬요: 새 글과 다르면 서버가 모델을 비우고, 까닭은 pairNotes가 말해요.
 */
function renamed(row, { doubt, asks, gtin, gtin_doubt, code, code_one_colour }) {
  const ask = whysOf(row).includes('ask');
  Object.assign(row, {
    pick: null, held: null, queried: row.queried && !doubt.includes('ask'), asks: asks && ask ? uniq([...asks, 'ask']) : asks,
    doubt: uniq([...row.doubt.filter(d => d !== 'above' && (ask || d !== 'ask')), ...doubt]),
    ...(fromBox(row) ? {} : { gtin: gtin || row.gtin, gtin_doubt: gtin ? gtin_doubt : Boolean(row.gtin) || gtin_doubt, slipped: false, share: null }), ...(code ? { code, code_one_colour } : {}),
  });
  unsee(row);
}
/** 상품 바코드만 새 글의 것으로 바꾼 줄. 앞의 바코드를 보고 고른 모델은 그 바코드의 것이라 안 따라가고, 이 번호만 골라 둔 것은 그대로예요(late가 맞는지 물어요). */
function recoded(row) {
  Object.assign(row, { gtin_doubt: false, slipped: false, share: null, held: row.held && row.held.startsWith('gtin:') ? null : row.held });
  unsee(row);
}
/** 서버가 앞의 글 · 바코드로 찾은 것을 비우고 다시 물어요: 못 물어봐도 앞의 모델로 안 들어가요. */
function unsee(row) {
  if (row.seen) Object.assign(row.seen, { group: null, model: null, how: null, candidates: [], suggest: null, split: null, late: false });
  lookAgain(row);
}
/** 새 글이 모델에 대해 말한 나머지: 의심한 까닭과 상품 바코드 · 모델 코드(renamed가 써요). */
const whyOf = ({ doubt, asks, gtin, gtin_doubt, code, code_one_colour }) => ({ doubt: doubt.filter(d => ['above', 'ask'].includes(d)), asks, gtin, gtin_doubt, code, code_one_colour });
/** 물은 칸들을 답한 뒤에 남는 것: 어느 색인지 몰라 노란 글로만 말한 색(hue)은 안 물은 것이라, 모델을 고를 때까지 둬요. */
const unasked = next => (next && next.hue ? { hue: next.hue } : null);
/** 새로 붙인 글의 입고가가 있는데 이 줄의 입고가는 빈 채인지. */
const unpaid = (list, row) => blank(row.cost) && changedOf(list, row).includes('cost');
/** 앞의 값 그대로 둬요. 새 글의 입고가가 있었는데 빈 채로 둔 대수를 돌려줘요. */
export function keepChanged(list) {
  const { length } = changedRows(list).filter(r => unpaid(list, r));
  for (const row of loose(list)) row.next = unasked(row.next);
  return length;
}

/** 이 줄의 모델 글에서 색만 to로 바꾼 글. 어느 말이 색인지 모르면 ''. 모르는 색 이름(새벽빛)은 서버가 가려 줘요(split). */
function recoloured({ name, seen }, to) {
  const { colour = null } = (seen && seen.split) || { colour: '?' };
  const hues = uniq(huesIn(name).hues);
  const own = hues.length || !colour || !name.includes(colour) ? hues : [colour];
  if (own.length !== 1) return own.length || colour ? '' : `${name} ${to}`;
  return squeeze(own[0]) === squeeze(to) ? name : name.split(own[0]).join(to);
}
/** 어느 색인지 몰라서 노란 글로만 말한 것(next.hue)은 모델을 고르면 다 본 것이에요. */
const hueDone = row => { if (row.next) delete row.next.hue; };

/** 이미 있는 줄의 빈 칸만 채워요. 다르게 적힌 것은 안 바꾸고 next에 적어 둬요. 채운 것이 있으면 true. */
function fill(list, row, u, via, env) {
  const more = rowOf({ seq: 0, pin: null }, u, via, env);
  // 모델 글이 있는 줄에 색만 적힌 글이 왔으면 비고가 아니라 고친 색이에요. '원래 글을 봐 달라'는 의심(정정 · 아니고)도 그 말이라, 취소 이야기가 아니면 안 물어요
  const hue = row.name && !more.name && more.note ? hueSaid(more.note, u.off) : null;
  const cell = hue && more.noted && hueSaid(more.noted, u.off);
  const name = hue && hue.to && recoloured(row, hue.to);
  // 색 곁에 모르는 말이 있으면(화이트 그립톡 증정) 딸린 것이나 흠의 색일 수 있어요: 글은 비고에 그대로 두고 색은 노란 글로만 말해요. 표의 비고 칸은 고쳐 달라는 말이 없을 때만이에요
  const vague = Boolean(hue) && Boolean(more.noted ? cell && cell.odd && !cell.mend : hue.odd);
  if (hue) Object.assign(more, vague ? {} : { name, note: hue.note, noted: cell ? cell.note : more.noted }, more.cancel ? {} : { doubt: more.doubt.filter(d => d !== 'ask'), asks: null });
  // 어느 색으로 고친 것인지 몰라서 노란 글로만 말할 것. 이 폰의 색과 같으면 말할 것이 없어요
  const unsure = Boolean(hue) && !more.name && !(vague && name === row.name);
  let any = false;
  let again = false;
  if (!row.raw && more.raw) {
    // 바코드로 읽은 번호라 손으로 치거나 짐작한 것이라는 노란 글은 없애요
    Object.assign(row, { raw: more.raw, format: more.format, via: more.via, doubt: row.doubt.filter(d => !['typed', 'zero', 'money'].includes(d)) });
    any = true;
  }
  // 모델이 다르게 적힌 글이면 그 글의 상품 바코드 · 모델 코드도 안 채워요: 바코드가 먼저라, 바꾸겠다고 누르기 전에 모델이 바뀌어요
  const other = Boolean(row.name && more.name) && !sameName(list, row, more.name);
  for (const [key, side] of [['name', []], ['gtin', ['gtin_doubt']], ['code', ['code_one_colour']]]) {
    // 못 믿게 된 상품 바코드(gtin_doubt)는 빈 칸과 같아요
    if ((row[key] && !(key === 'gtin' && row.gtin_doubt)) || !more[key] || other) continue;
    for (const k of [key, ...side]) row[k] = more[k];
    if (key === 'name' && more.doubt.includes('above')) row.doubt.push('above');
    if (key === 'name' && more.asks) Object.assign(row, { asks: row.doubt.includes('ask') ? uniq([...more.asks, 'ask']) : more.asks, doubt: uniq([...row.doubt, ...more.doubt.filter(d => d === 'ask')]), queried: row.queried && !more.doubt.includes('ask') });
    any = again = true;
  }
  if (more.boxed && more.boxed === row.gtin) row.boxed = more.boxed;
  if (!row.note && more.note) { Object.assign(row, { note: more.note, noted: more.noted }); any = true; }
  // 목록에 있던 폰을 취소한다는 글이 뒤에 왔어요. 앞의 글에서는 그 폰의 말인지 몰랐으면 답했어도 다시 물어요
  if (more.cancel && !(row.cancel && row.doubt.includes('ask') && (row.said || !more.said))) Object.assign(row, { doubt: uniq([...row.doubt, 'ask']), cancel: true, said: row.said || more.said, queried: false });
  if (more.doubt.includes('costs') && !row.doubt.includes('costs')) row.doubt.push('costs');
  // 이 번호의 통신사를 적은 글이 답이에요. 못 붙인 말은 새 글의 것을 봐요
  if (more.carrier) row.heard = [];
  else if (more.heard.length && !same([row.heard, Boolean(row.among)], [more.heard, more.among])) { Object.assign(row, { heard: more.heard, among: more.among }); any = true; }
  if (more.tracking && !tracksOf(row).includes(more.tracking)) { addTo(row, more.tracking); any = true; }
  const next = { ...row.next };
  if (other) for (const k of ['gtin', 'boxed']) delete next[k]; // 새 글의 상품 바코드는 모델과 같이 적어 둬요(why)
  if (more.name) delete next.hue; else if (unsure) next.hue = hue.said;
  // 비고는 표의 비고 칸에서 온 것끼리만 견줘요: 카톡 줄에 덧붙인 말은 고친 비고가 아니에요
  const skip = { gtin: other || more.gtin_doubt, note: !(row.noted && more.noted) };
  for (const key of Object.keys(CHANGED).filter(k => !blank(more[k]) && !skip[k])) {
    const own = setValue(list, row, key);
    for (const k of [key, { supplier: 'sender', name: 'why', note: 'noted', gtin: 'boxed' }[key]]) delete next[k];
    // 빈 입고가에 적어 둔 것은 다른 모델로 적힌 글의 것이에요
    if (key === 'name' && row.cost === null) delete next.cost;
    // 입고가는 모델의 값이에요. 모델이 다르게 적혔거나 어느 색인지 모르는 글의 것은, 앞의 모델에 붙지 않게 비어 있어도 안 채우고 물어요
    if (own === null ? key === 'cost' && (other || unsure) : !agreed(list, row, key, more)) Object.assign(next, { [key]: more[key] }, { name: { why: whyOf(more) }, note: { noted: more.noted }, gtin: { boxed: more.boxed } }[key]);
    else if (blank(row[key])) { row[key] = more[key]; any = true; }
  }
  row.next = Object.keys(next).length ? next : null;
  if (!row.defect && more.defect) any = row.defect = true;
  if (again) lookAgain(row);
  return any;
}

/**
 * 넣는 중인 줄은 못 바꿔요. 새 글대로면 달라질 칸들은 따로 적어 둬요(late): 안 들어가서 돌아오면 그때 채우거나 다르다고 묻고(releaseSend), 들어가면 그 묶음의
 * 알림으로 남겨요(doneSend).
 */
function wait(list, row, u, via, env) {
  const twin = { ...copy(row), send: null, ...row.late };
  fill(list, twin, u, via, env);
  const late = CELLS.filter(k => !same(twin[k] ?? null, row[k] ?? null)).map(k => [k, twin[k]]);
  row.late = late.length ? Object.fromEntries(late) : null;
}
/** 들어간 줄에 못 넣은 late의 말들: 다르게 적힌 값, 비어 있던 모델 · 입고가, 불량 · 비고 · 운송장, 취소 이야기. */
function lateLost(list, { late, ...row }, env) {
  if (!late) return [];
  const { name, cost, next } = late;
  const was = aside(row);
  return [...newLost(list, { ...row, next: { ...(name ? { name } : {}), ...(blank(cost ?? null) ? {} : { cost }), ...next } }, env), ...aside({ ...row, ...late }).filter(x => !was.includes(x)), ...(late.cancel && !late.note ? ['취소 · 반품 이야기'] : [])];
}

/** 폰들을 목록에 합쳐요: 새 번호는 뒤에, 있는 번호는 빈 칸만. 돌려주는 것은 줄 번호(id)들과 넘친 대수예요. differ: 다르게 적혀서 물을 줄들. last: 넘치기 전의 끝 번호. */
export function addUnits(list, units, via, env) {
  const out = { added: [], filled: [], same: [], differ: [], over: 0, last: null };
  for (const u of units) {
    const had = list.rows.find(r => r.brand === u.brand && r.number === u.number);
    if (had) {
      if (had.send) wait(list, had, u, via, env);
      (!had.send && fill(list, had, u, via, env) ? out.filled : out.same).push(had.id);
      // 재고에 있는 폰처럼 여기서 못 바꾸는 줄은 물을 것이 없어요
      if (!had.send && (canSend(had) || thereOf(had)) && changedOf(list, had).length) out.differ.push(had.id);
    }
    else if (list.rows.length >= LIST_MAX) out.over += 1;
    else {
      const row = rowOf(list, u, via, env);
      if (via === 'typed' || (via === 'paste' && units.length <= list.mends.length)) mended(list, row, env);
      list.rows.push(row);
      out.added.push(row.id);
      if (u.hand && !same(row.supplier, u.hand)) {
        Object.assign(row, { supplier: u.hand, next: { supplier: row.supplier, sender: u.supplier } });
        out.differ.push(row.id);
      }
    }
    if (!out.over) out.last = u.number;
  }
  const added = new Set(out.added);
  shareTracking(list, list.rows.filter(r => added.has(r.id)), env);
  return out;
}

/** 알림 · 못 읽은 줄 하나를 모아 둬요. 같은 것은 하나예요(묶음이 다르면 같은 말이어도 저마다예요). 글을 가린 줄(rrn)은 줄 번호만 같아도 다른 폰이라서 저마다예요. */
const tell = (list, where, item) => {
  if (item.why === 'rrn' || !list[where].some(x => x.text === item.text && x.why === item.why && x.file === item.file && same(x.batch, item.batch))) list[where].push({ id: list.seq += 1, ...item });
};

/** 알려 줄 글 하나. file은 그 글이 말하는 파일의 이름이에요. stay: 앞의 것을 넣은 뒤에도 남겨 둘 때 짧게 한 말(안 들어간 것이 있어요). */
export const addTip = (list, text, file, stay) => tell(list, 'tips', { text, file, stay });
const endsShut = s => /[가-힣]$/.test(s) && (s.charCodeAt(s.length - 1) - 0xAC00) % 28 > 0; // 받침으로 끝나는지
const placeText = (said, to) => `글에 적힌 매장: ${said}. ${to ? `${to}(으)로` : '오늘 근무 매장으로'} 넣어요`;
/** 보일 알림들. 글에 적힌 매장(place)의 말은 직원이 매장을 바꾸면 따라 바뀌고, 그 매장으로 바꿨으면 없어져요. 거래처를 확인하라는 말(who)은 고르면 없어져요. */
export function tipsOf(list, env) {
  const { place, supplierHand, supplierSure } = list.head;
  const shut = t => (t.place && place !== null && placeIn(env, t.place) === place) || (t.who && supplierHand && supplierSure);
  return list.tips.filter(t => !shut(t)).map(t => (t.place && place !== null ? { ...t, text: placeText(t.place, placeName(env, place)) } : t));
}
/** 못 넣은 글 하나. */
export const addBad = (list, text, why) => tell(list, 'bad', { text, why });

/**
 * readStock이 읽은 글 하나를 목록에 합쳐요(못 읽은 줄 · 대수가 다름 · 겹친 번호도 모아 둬요). warn: 모아 두기만 하지 않고 바로 말할 것들이에요.
 * followed: 비어 있다가 이 글의 거래처 · 매장을 따라온 앞의 줄들 {supplier: [id], place: [id]}(이 글에 든 번호는 빼고). suppliers: 글에 적힌 거래처들.
 */
export function addRead(list, read, via, env) {
  const warn = [];
  // 붙인 번호는 찍은 차례에 안 들어가요. 번호를 먼저 찍는 중이면 이어지고, 상품 바코드를 먼저 찍던 것은 붙인 뒤의 번호에 안 붙어요
  if (via !== 'scan' && list.scans.length && list.scans[0].kind === 'ean' && !endPairs(list)) list.scans = carry(list);
  if (via === 'scan' && !read.rows.length && !read.tracking) scanOther(list);
  const told = field => new Set(read.rows.filter(r => squeeze(r[field])).map(keyOf));
  const { supplier, supplierSure, supplierHand } = list.head;
  // 카톡 보낸 사람의 거래처는 사람이 고른 것을 못 바꾸고(다르면 물어요), 거래처가 빈 다른 폰에도 안 번져요
  const hand = supplierHand && supplierSure ? supplier : null;
  const senders = uniq(read.rows.filter(r => r.sender).map(r => r.supplier));
  const spread = senders.length > 0 && [...read.rows, ...(decided(supplier) ? [] : loose(list))].some(r => !r.supplier);
  if (senders.length) warn.push(`카톡 보낸 사람: ${senders.join(', ')}`);
  const names = uniq(read.rows.filter(r => !(hand && r.sender)).map(r => r.supplier).filter(s => squeeze(s)));
  const known = new Set(likeSuppliers(list, env).map(x => x.name));
  const open = opens(list, env);
  if (names.length === 1 && !spread) found(list, 'supplier', supplierIn(env, names[0]), told('supplier'));
  // 보낸 사람으로 거래처를 못 정한 폰은 지난번 거래처로 들어갈 수 있어서 말해요. 다른 사람 것은 찾았는데 위 칸이 비었으면, 넣을 때 거래처를 고르라고 해요
  if (!hand && read.rows.some(r => r.stranger) && (!senders.length || decided(list.head.supplier))) {
    const text = '보낸 사람 이름으로 거래처를 못 찾았어요. 거래처를 확인해 주세요';
    tell(list, 'tips', { text, who: true });
    warn.push(text);
  }
  const places = uniq(read.rows.map(r => r.place).filter(p => squeeze(p)));
  const shops = read.shops || [];
  if (shops.length) {
    const text = `매장이 ${shops.length > 2 ? '여럿' : '둘'} 적혀 있어요: ${shops.join(' · ')}. 위 칸에서 고르고, 나눠 갈 폰은 따로 붙여 주세요`;
    tell(list, 'tips', { text });
    warn.push(text);
  }
  if (env.role === 'staff') {
    const today = placeOf(list, null, env);
    for (const p of places.map(x => clean(x, SUPPLIER_MAX))) if (placeIn(env, p) !== today || today === null) tell(list, 'tips', { text: placeText(p), place: p });
  } else {
    if (places.length === 1 && placeIn(env, places[0]) !== null) found(list, 'place', placeIn(env, places[0]), told('place'));
    for (const p of places.filter(x => placeIn(env, x) === null).map(x => clean(x, SUPPLIER_MAX))) {
      tell(list, 'tips', { text: `글에 적힌 매장이 목록에 없어요: ${p}` });
      warn.push(`매장이 목록에 없어요: ${p}`);
    }
  }
  // 매장을 비운 폰은 기본 매장으로 가요. 그 매장이 아닌 매장이 글에 적혀 있으면 말없이 넣지 않아요
  const ids = [placeOf(list, {}, env), ...places.map(p => placeIn(env, p))], stray = (read.unplaced || []).filter(p => !ids.includes(placeIn(env, p)));
  if (stray.length) {
    const text = `글에 매장 '${stray.join(' · ')}'${endsShut(stray[stray.length - 1]) ? '이' : '가'} 적혀 있는데 어느 폰의 매장인지 몰라서 안 넣었어요. 매장을 확인해 주세요`;
    tell(list, 'tips', { text });
    warn.push(text);
  }
  const left = Object.fromEntries(opens(list, env));
  const followed = Object.fromEntries(open.map(([field, ids]) => [field, ids.filter(id => !left[field].includes(id) && !told(field).has(keyOf(byId(list, id))))]));
  // 손으로 적은 운송장은 줄의 것보다 먼저라서, 번호마다 옮겨 적지 않으면 이 글의 운송장이 말없이 빠져요. 둘째부터의 운송장은 bad에 따로 와요
  const parcels = [read.tracking, ...read.bad.filter(b => b.why === 'tracking').map(b => b.text.replace(/\D/g, ''))].filter(Boolean);
  if (parcels.length && read.rows.length) settleTracking(list);
  const trackings = read.rows.length ? null : parcels.reduce((_, t) => addTracking(list, t, env), null);
  // 어느 폰의 것인지 아는 운송장(r.tracking)은 그 폰에만, 모르는 것은 모두에 적어요
  const taken = new Set(read.rows.flatMap(shipsOf)), anyone = parcels.filter(t => !taken.has(t));
  const shipOf = r => { const mine = new Set([...shipsOf(r), ...anyone]); return parcels.filter(t => mine.has(t)).join(', '); };
  const out = addUnits(list, read.rows.map(r => ({ ...r, tracking: shipOf(r), hand: r.sender ? hand : null })), via, env);
  out.suppliers = uniq(names.map(name => supplierName(env, supplierIn(env, name))));
  for (const { name } of likeSuppliers(list, env)) if (!known.has(name)) warn.push(`거래처 '${name}'은(는) 목록에 없어요`);
  for (const { name, as } of read.unlisted || []) tell(list, 'tips', { text: `글에 적힌 '${name}'은(는) 거래처 목록에 없어요. 그 아래 폰은 ${as} 것으로 읽었어요. 다르면 빼고 따로 붙여 주세요` });
  warn.push(...uniq((read.unlisted || []).map(x => `거래처 '${x.name}'은(는) 목록에 없어요`)));
  const { lost, maybe, no, told: mends, look } = { lost: 0, maybe: 0, no: [], told: [], look: [], ...read.unpriced };
  const many = read.rows.some(r => (r.doubt || []).includes('costs'));
  if (env.role === 'staff') {
    if (out.added.length && (lost || no.length || many || read.rows.some(r => !blank(r.cost ?? null)))) warn.push('입고가는 개통실이 넣어요. 빼고 읽었어요');
  } else if (read.rows.length && (lost || maybe || no.length || many)) {
    const WHERE = '[확인 대기]에서 적어 주세요';
    for (const [why, n] of no.slice(0, 3)) tell(list, 'tips', { text: `입고가 ${n}개는 안 넣었어요. ${why}` });
    const others = no.slice(3).reduce((sum, [, n]) => sum + n, 0);
    if (others) tell(list, 'tips', { text: `입고가 ${others}개도 안 넣었어요. ${WHERE}` });
    if (lost) tell(list, 'tips', { text: `글에 적힌 입고가 ${lost}개는 어느 폰의 것인지 몰라서 안 넣었어요. ${WHERE}` });
    if (maybe) tell(list, 'tips', { text: `번호 곁의 금액 ${maybe}개는 입고가인지 몰라서 안 넣었어요. 입고가면 ${WHERE}` });
    warn.push('입고가는 안 넣은 것이 있어요');
  }
  if (env.role !== 'staff') for (const text of [...looksText(look), ...(mends.length ? [mendsText(mends)] : [])]) tell(list, 'tips', { text });
  if (via === 'scan') {
    for (const r of read.rows) scanned(list, r);
    repair(list);
  }
  const bad = read.bad.filter(b => b.why !== 'tracking');
  // 글에 거래처 · 매장이 하나면 못 읽은 줄도 그것이에요. 고치다 또 틀린 줄은 앞의 줄의 것이에요
  const [supplier1, place1] = [names.length === 1 && !spread ? supplierIn(env, names[0]) : null, env.role !== 'staff' && places.length === 1 ? placeIn(env, places[0]) : null];
  for (const b of bad) {
    const { supplier: s = supplier1, carrier = null, place: at = place1, kept = false } = list.mends.find(m => apart(m.text, b.text) <= MEND_MAX) || {};
    tell(list, 'bad', { text: b.text, why: b.why, supplier: s, carrier, place: at, kept });
  }
  if (via === 'typed') list.mends = [];
  const cut = read.cut || 0;
  if (read.said && read.said !== read.rows.length + cut) {
    tell(list, 'tips', { text: `글에는 ${read.said}대라고 적혀 있는데 ${read.rows.length}대를 읽었어요` });
    warn.unshift(`글에는 ${read.said}대라고 적혀 있어요`);
  }
  const few = read.few || [];
  for (const f of few.slice(0, 3)) tell(list, 'tips', { text: `'${f.text}'에는 ${f.said}대라고 적혀 있는데 ${f.got}대를 읽었어요. 번호를 세어 보세요` });
  if (few.length > 3) tell(list, 'tips', { text: `모델 ${few.length - 3}개도 적힌 대수와 읽은 대수가 달라요. 번호를 세어 보세요` });
  if (read.dup) tell(list, 'tips', { text: `같은 번호가 ${read.dup}번 더 있어서 한 번만 넣었어요` });
  if (out.over + cut) {
    const [behind, from] = out.last ? ['뒤 ', `${out.last} 다음 줄부터 골라서 `] : ['', ''];
    const [why, when] = out.over ? [`한 번에 ${LIST_MAX}대까지라 `, '이것을 넣은 다음에 '] : ['', ''];
    const stay = `붙인 글의 ${behind}${out.over + cut}대는 안 들어갔어요`;
    addTip(list, `${why}${stay}. ${when}${from}붙여 주세요`, undefined, stay);
    warn.push(stay);
  }
  return { ...out, bad: bad.length, trackings, parcels, warn, followed };
}

export function dropBad(list, id) {
  for (const k of ['bad', 'tips']) list[k] = list[k].filter(x => x.id !== id);
}

// 못 읽은 줄도 줄처럼 제 거래처 · 통신사 · 매장이 있어요(없으면 위 칸의 것). 그 줄이 있던 묶음을 넣어서 위 칸을 비운 뒤에(kept) 고친 번호가 다음 것이나 본점으로
// 가지 않게요. [고치기]를 누르면 mends로 옮겨 두고, 고쳐 친 번호가 그것을 따라요.

/** 고친 글이 앞의 줄과 이만큼까지 다를 수 있어요. */
const MEND_MAX = 3;
const badLines = list => [...list.bad, ...list.mends];
/** [고치기]: 못 읽은 줄을 목록에서 빼고 고치는 줄로 적어 둬요. */
export function fixBad(list, id) {
  list.mends.push(...list.bad.filter(b => b.id === id));
  dropBad(list, id);
}
/** 고치는 줄의 번호로 온 줄(row)이면 그 줄의 것을 따라요. 번호가 비슷해야 해요: 칸을 비우고 다른 번호를 쳤을 수 있어요. */
function mended(list, row, env) {
  const near = m => {
    const words = m.text.toUpperCase().split(/[^\dA-Z]+/);
    // 번호를 빈칸 · 붙임표로 갈라 적어서 못 읽은 줄이면 이웃한 두 조각이 한 번호예요
    return [...words, ...words.slice(1).map((w, i) => words[i] + w)].some(w => w.length > 4 && apart(w, row.number) < MEND_MAX);
  };
  const from = list.mends.find(near);
  if (!from) return;
  const { supplier = null, carrier = null, place = null } = from;
  if (blank(row.supplier)) row.supplier = supplier;
  if (blank(row.carrier)) row.carrier = carrier || '';
  if (env.role !== 'staff') row.place ??= place;
  list.mends = list.mends.filter(m => m !== from);
}

// ───────── 찍개 ─────────

// 찍개는 글쇠 사이가 50ms보다 짧고 한 번에 7자 이상을 치고, 끝의 Enter도 바로 이어 쳐요(설계 4-2). 쉬었다 이어지면 새로 세요.
export const FAST_MS = 50;
const FAST_LEN = 7;
export const REST_MS = 300;
/** 사람 손은 글쇠 사이가 이만큼은 돼요. 찍개도 가운데서 한 번쯤은 이만큼 멈칫해요. */
export const HAND_MS = 100;
/**
 * 블루투스 찍개는 글쇠 사이가 90ms까지 벌어져요. 아주 빠른 손과 헷갈려서, 이만큼 길고 사이가 고르고 바코드로 읽히는 글만 찍개예요. 갤럭시 번호
 * 일곱 자리는 빨리 친 숫자와 같아서, 끝 글쇠도 같은 박자로 이어졌거나 그런 일곱 자리가 앞에도 있었을 때만 찍개예요.
 */
const SLOW_MS = 90;
const SLOW_LEN = 8;
const EVEN_MS = 40;
/** 0.3초 넘게 쉬었어도 이만큼 안에 이어지면 한 번 찍은 것이 갈라진 것일 수 있어요. 느린 찍개는 멈칫한 것에 글쇠 사이(pace)가 더해져요. */
export const SEAM_MS = 1_000;
export const seamOf = pace => SEAM_MS + (pace < FAST_MS ? 0 : pace);
/** 이어진 조각은 이만큼만 봐요: 글자마다 0.3초씩 쉬며 치는 사람의 글은 모두 조각이에요. */
const CHAIN_MAX = 16;
/** 이보다 긴 바코드는 없어요(날짜 · 일련번호까지 든 상품 바코드). */
const CODE_MAX = 48;
/** cutShots의 값: 사람이 친 것일 수 있는 맨 앞의 한두 글자 · 느린 찍개의 일곱 자리(둘이면 열네 자리 송장이 갈라진 것일 수 있어요). */
const TYPED = 0.3;
const SLOW_SEVEN = 0.6;

/**
 * 끝 글쇠(Enter · Tab)에 대해 아는 것. 글 칸 밖과 칸들이 같이 써요. sends: 마지막에 찍은 것이 끝 글쇠를 보냈는지(아직 모르면 null) ·
 * from ~ till: 이때 더 오는 끝 글쇠는 방금 끝난 찍기의 덤이에요(아직 안 찍었으면 덤도 없어요. 화면을 연 때가 0이라, 0부터로 두면 막 연 화면의 Ctrl+V가 막혀요) · front: 끝 글쇠 없이 저절로 넣은 글(마지막 글자의 때 at). 바로 뒤에 이어 오는
 * 조각은 그것의 나머지일 수 있어요(seam: 이만큼 안에) · told(글, at, pace): 칸이 그렇게 넣기 바로 앞에 알려요(app.js).
 */
export const endKey = { sends: null, from: -Infinity, till: -Infinity, front: '', at: -Infinity, seam: 0, told: () => {} };
/** 끝의 Enter 뒤에 Enter나 Ctrl+J를 한 번 더 치는 찍개가 있어요. 끝 글쇠를 기다리다 넣은 뒤에는, 멈칫한 그 글쇠가 늦게 와요. */
const TRAIL_MS = 100;
const LATE_MS = 700;
/** 찍기가 끝났어요. last: 마지막 글자의 때, time: 끝 글쇠의 때(안 와서 우리가 끝냈으면 null), pace: 글쇠 사이. */
export function shotEnded(last, time, pace = 0) {
  const trail = Math.max(TRAIL_MS, pace * 3);
  // 사람이 찍은 뒤에 손으로 친 Enter는 찍개의 것이 아니에요
  if (time === null) endKey.sends = false;
  else if (time - last < trail) endKey.sends = true;
  endKey.from = time ?? last;
  endKey.till = endKey.from + (time === null ? LATE_MS : trail);
}

/**
 * 1초 안에 이어진 조각들(parts: 글자 수 n)을 한 번씩 찍은 것으로 나눠요: [첫 조각, 끝 조각]들이에요. 멈칫해서 갈라진 것인지 따로 찍은 것인지는 때로는
 * 몰라서, 가장 그럴듯하게 읽히는 나누기(값이 가장 작은 것)를 골라요. ok(첫 조각, 끝 조각): 붙인 글이 무엇인지(wholeScan)예요. -1은 못 붙이는 것이에요.
 * 똑같이 그럴듯한 나누기가 둘이면 둘이 다시 만나는 곳까지 한 덩어리로 둬요: 하나를 고르면 틀린 번호일 수 있어요.
 */
export function cutShots(parts, ok) {
  const worth = (i, j, n, front) => {
    if (i === j && parts[i].cost) return parts[i].cost;
    const v = Number(ok(i, j));
    // S가 붙은 아이폰 번호나 검사 숫자가 맞는 긴 바코드는 그것으로 하나예요
    const sure = k => parts[k].n > 10 && ok(k, k) === 2;
    if (v === 2 && i === j) return n > 11 ? 0 : 0.2;
    // 검사 글자가 없는 일곱 자리 · 열 자 · 옛 아이폰의 열두 자는 남의 조각끼리 붙어도 번호처럼 보이고, 상품 바코드 앞의 한 글자는 찍개가 붙인 표시처럼
    // 보여요
    if (v === 2) return n < 11 ? 0.7 : n < 12 || (n > 13 && sure(j)) ? 0.2 : n < 14 ? 0.3 : 0;
    if (i < j) {
      // 열 자가 넘는 것 뒤에 이어져서 이렇게 긴 바코드는 없어요: 모르는 바코드를 찍고 바로 다음 것을 찍었어요
      if (v < 0 || (!v && front && n > 16)) return Infinity;
      if ((!v || n < 17) && parts.slice(i, j + 1).some((_, k) => sure(i + k))) return Infinity;
    }
    return n < 10 ? 3 : v ? 1 : n < 17 ? 1.5 : 2.9;
  };
  const blur = (a, b) => {
    const k = a.findIndex(x => b.some(y => y[1] === x[1]));
    return [[a[0][0], a[k][1]], ...a.slice(k + 1)];
  };
  const best = [];
  best[parts.length] = { cost: 0, cuts: [] };
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    let [top, n, front] = [{ cost: Infinity }, 0, false];
    for (let j = i; j < parts.length; j += 1) {
      n += parts[j].n;
      if (i < j && n > CODE_MAX) break;
      const cost = worth(i, j, n, front) + best[j + 1].cost;
      if (cost < top.cost - 0.01) top = { cost, cuts: [[i, j], ...best[j + 1].cuts] };
      else if (cost < top.cost + 0.01) top.cuts = blur(top.cuts, [[i, j], ...best[j + 1].cuts]);
      front = n > 9;
    }
    best[i] = top;
  }
  return best[0].cuts;
}

/**
 * 글쇠 사이를 재요. hit(때, 그때의 커서 자리)를 글쇠마다 부르면, fast(Enter를 친 때, ok)는 찍개로 친 것인지, at(ok)은 찍은 글이 시작된
 * 자리예요. ok(자리)는 그 자리부터가 통째로 번호인지예요: 2면 아는 바코드, 1이면 숫자뿐이라 몰라요. ok(자리, 끝, front)는 저절로 먼저 넣은 글(front)의
 * 나머지일 수 있는지예요(아니면 -1).
 */
export function keyMeter() {
  let last = 0;
  let heard = 0;
  // 쉬지 않고 이어 친 것 전부와, 그 끝의 빠른 것만(손으로 친 글에 바로 이어서 찍었을 때). slow: 손만큼 느린 사이의 수
  let all = null;
  let tail = null;
  /** 바로 앞에 끝 글쇠 없이 끝난 찍개의 글들(이른 것부터). slows: 그보다 앞에(1초 넘게 쉬고) 느린 찍개가 찍어 둔 일곱 자리들. */
  let seams = [];
  let slows = [];
  /** 이 조각들의 바로 앞에(1초 안) 저절로 넣은 글. 없으면 ''. */
  let front = '';
  /** 끝 글쇠가 마지막 글자 뒤 얼마 만에 왔는지. 안 왔으면 null. */
  let tap = null;
  // 가운데서 한 번 멈칫한 것은 빼고 봐요
  const speedy = r => {
    const stall = r.n > 2 ? Math.max(0, ...r.gaps.filter(g => g >= HAND_MS)) : 0;
    return r.n < 2 || (last - r.from - stall) / (r.n - (stall ? 2 : 1)) < FAST_MS;
  };
  const quick = r => r.slow < 2 && speedy(r);
  const run = () => (quick(all) ? all : tail);
  const no = () => false;
  /** 글쇠 사이가 고른지. */
  const even = list => {
    const gaps = [...list].sort((a, b) => a - b);
    const mid = gaps[gaps.length >> 1];
    return mid <= SLOW_MS && gaps.at(-1) < Math.min(HAND_MS, mid * 1.8);
  };
  /** 글쇠 사이가 고른 느린 찍개인지. 한 번 멈칫한 것은 빼고 봐요. */
  const steady = r => {
    if (r.n < SLOW_LEN || r.n > 48) return false;
    const most = r.gaps.indexOf(Math.max(...r.gaps));
    return even(r.gaps.filter((g, i) => i !== most || g < HAND_MS));
  };
  const level = gaps => even(gaps) && Math.max(...gaps) - Math.min(...gaps) < EVEN_MS;
  /** 1초 넘게 쉰 뒤에 따로 친, 사이가 아주 고른 일곱 자리인지. 바로 앞에 이어진 것은 긴 바코드의 뒷부분일 수 있어요. */
  const seven = (r, ...end) => r.n === FAST_LEN && r.alone && level([...r.gaps, ...end]);
  /** 멈칫하기 앞의 한두 자이거나 느린 찍개의 서너 자일 수 있는지. 사람이 친 것일 수도 있어서, 그 뒤의 것이 찍개일 때만 이어 봐요. */
  const bit = r => r.n < 3 || (r.n < FAST_LEN && !quick(r) && level(r.gaps));
  const pace = () => Math.max(0, ...all.gaps.filter(g => g < HAND_MS));
  /** 이때의 글쇠가, 쉬었어도 앞의 글에 이어질 만큼 가까운지. 느린 찍개가 꼭 1초를 쉰 것은 따로 찍은 것이에요. */
  const near = time => time - last <= SEAM_MS || time - last < seamOf(pace());
  /** 한 번 찍은 것일 수 있는 일곱 자리인지(느린 찍개). 앞뒤에 이어진 것이 있으면 긴 바코드의 조각일 수 있어요. */
  const seven7 = r => r.n === FAST_LEN && !quick(r) && level(r.gaps);
  /** 앞에 이어진 조각들까지 한 번씩 찍은 것으로 나눠요(cutShots). parts의 ghost는 저절로 먼저 넣은 글이에요. */
  const cutAll = ok => {
    const parts = [...(front ? [{ n: front.length, cost: 0.2, ghost: true }] : []), ...seams.slice(-CHAIN_MAX), { ...all, end: undefined }];
    if (parts.length < 2) return { parts, cuts: [[0, 0]] };
    return { parts, cuts: cutShots(parts, (i, j) => (parts[i].ghost ? ok(parts[1].start, parts[j].end, front) : ok(parts[i].start, parts[j].end))) };
  };
  // 쉰 곳이 있으면 멈칫한 찍개인지, 손으로 한두 글자 친 바로 뒤에 찍은 것인지 몰라요. 통째로 번호면 멈칫한 것이에요: 끝의 것부터 보면
  // 바쁜 PC에서 잘린 상품 바코드의 뒤 7자리가 갤럭시 번호로 들어가요
  const shot = ok => {
    const long = r => r.n >= FAST_LEN && speedy(r);
    if (!all) return null;
    const { parts, cuts } = cutAll(ok);
    const [i, j] = cuts.at(-1);
    const sure = ok(all.start);
    const calm = sure && steady(all) && (sure === 2 || all.n >= 12);
    // 바로 앞에 찍개가 찍은 것이 있으면 느린 일곱 자리도 찍은 것이에요. 일곱 자리 둘은 갈라진 열네 자리 송장일 수 있어요
    const after = () => cuts.slice(0, -1).some(([a, b]) => !parts[a].ghost && (parts.slice(a, b + 1).some(p => p.sure) || (parts[b].end - parts[a].start > FAST_LEN && ok(parts[a].start, parts[b].end) === 2)));
    const slow = sure === 2 && (tap === null ? ((slows.length > 0 || front !== '') && seven(all)) || (seven7(all) && after()) : seven(all, tap));
    const own = calm || slow || long(all) || long(tail);
    // 저절로 먼저 넣은 글의 나머지예요. 새로 찍은 것이 아니에요(app.js가 앞의 것을 도로 빼요)
    if (i < j && parts[i].ghost) return null;
    if (i < j) {
      const r = parts[i];
      const known = ok(r.start) > 1 && (!r.bit || steady(all) || long(all));
      return known || own || front || parts.slice(i, j).some(p => p.sure) ? { ...r, joined: true } : null;
    }
    if (!own) return null;
    if (sure) return all;
    if (long(tail) && ok(tail.start)) return tail;
    return long(run()) ? run() : null;
  };
  return {
    hit(time, caret) {
      const first = { n: 0, slow: 0, from: time, start: caret, gaps: [] };
      const gap = all ? time - last : Infinity;
      if (gap > REST_MS) {
        const alone = !all || !near(time);
        // 그사이 커서가 옮겨졌으면 앞의 자리를 못 믿어요
        if (all && caret !== all.start + all.n) slows = [];
        else if (all && alone && seven(all)) slows.push({ start: all.start, end: caret });
        if (this.seam(time)) {
          // 맨 앞의 한두 글자는 사람이 친 것일 수 있어요. 둘이 찍개 빠르기로 왔으면 찍개예요
          const typed = all.n < 3 && !(all.n === 2 && all.gaps[0] < FAST_MS) && seams.every(r => r.cost === TYPED);
          seams = [...seams, { ...all, end: caret, bit: bit(all), sure: all.n >= FAST_LEN && (quick(all) || steady(all)), cost: typed ? TYPED : seven7(all) ? SLOW_SEVEN : 0 }];
        } else {
          seams = [];
          front = time >= endKey.at && time - endKey.at <= endKey.seam ? endKey.front : '';
        }
        all = { ...first, gaps: [], alone };
      } else {
        all.gaps.push(gap);
        if (gap >= HAND_MS) all.slow += 1;
      }
      if (gap >= HAND_MS) tail = first;
      else tail.gaps.push(gap);
      all.n += 1;
      tail.n += 1;
      last = time;
      heard = performance.now();
    },
    /** end: 이때 친 것이 끝 글쇠(Enter · Tab)인지. */
    fast(time, ok = no, end = false) {
      tap = end ? time - last : null;
      return time - last <= REST_MS && Boolean(shot(ok));
    },
    at: (ok = no) => (shot(ok) || { start: 0 }).start,
    /** 이번 글이 멈칫해서 갈라진 조각들을 이은 것인지. */
    joined: (ok = no) => Boolean((shot(ok) || {}).joined),
    /** 이번 글과 따로인, 바로 앞에 끝 글쇠 없이 찍은 것들 [시작, 끝, 저절로 먼저 넣은 글의 나머지인지]. 무엇인지는 부르는 쪽이 말해요. */
    left(ok = no) {
      const now = shot(ok);
      if (!now) return [];
      const { parts, cuts } = cutAll(ok);
      return [
        ...slows.filter(r => r.end <= now.start).map(r => [r.start, r.end, false]),
        ...cuts.slice(0, -1).flatMap(([i, j]) => {
          if (parts[i].ghost) return j ? [[parts[1].start, parts[j].end, true]] : [];
          // 사람이 친 것일 수 있는 짧은 것은 칸에 둬요
          return i === j && parts[i].bit && ok(parts[i].start, parts[i].end) !== 2 ? [] : [[parts[i].start, parts[j].end, false]];
        }),
      ];
    },
    /** 그 자리의 찍기 앞에 쉬지 않고 이어 찍은 것이 있으면 그 맨 처음 자리. */
    head: at => Math.min(at, ...seams.filter(r => !r.bit).map(r => r.start)),
    /** 느린 찍개의 일곱 자리일 수 있는 글로 끝났는지: 그런 것이 하나 더 와야 찍은 것인 줄 알아요. */
    halfSure: () => Boolean(all) && !quick(all) && seven(all),
    /** 이때까지 안 끝난, 찍개 빠르기로 친 것이 시작된 자리. 없으면 null이에요. */
    open: time => (all && time - last <= SEAM_MS && ((all.n > 2 && quick(all)) || steady(all)) ? Math.min(all.start, ...seams.map(r => r.start)) : null),
    /** 이때 온 글쇠가 찍는 가운데의 것인지(사람은 글자 뒤에 이렇게 빨리 바로 가기를 못 눌러요). */
    going: time => Boolean(all) && all.n > 2 && time - last < HAND_MS,
    /** 이때 친 글쇠가, 0.3초 넘게 쉬었어도 앞의 찍은 글에 이어질 수 있는지. */
    seam: time => Boolean(all) && near(time) && (quick(all) || steady(all) || bit(all) || seven7(all)),
    /** 마지막 글자의 때 · 그 뒤로 조용한 시간(ms) · 지금 이어 친 글의 가장 긴 글쇠 사이. */
    last: () => last,
    quiet: () => (all ? performance.now() - heard : Infinity),
    pace: () => (all ? pace() : 0),
    reset() { all = tail = null; seams = []; slows = []; front = ''; },
    /** 지금 찍는 중이면(첫 글자뿐이라 아직 몰라도) 센 것을 다른 칸의 to에 caret 자리부터로 넘기고, 이 칸에서 시작된 자리를 돌려줘요. 아니면 null. */
    pass(to, caret) {
      const r = all && performance.now() - heard <= REST_MS ? run() : null;
      if (!r || !quick(r) || (r === tail && r.n < 3)) return null;
      to.join({ ...r, start: caret, gaps: [...all.gaps] }, { ...tail, start: caret + tail.start - r.start }, last);
      this.reset();
      return r.start;
    },
    join(whole, end, time) {
      all = whole;
      tail = end;
      last = time;
      heard = performance.now();
      seams = [];
      slows = [];
      front = '';
    },
  };
}

// list.scans는 찍은 차례예요: {kind:'unit', brand, number} · {kind:'ean', gtin}. number가 '?…'인 것은 번호가 있을 자리인데 다른 것을 찍은
// 것이에요(IMEI · 못 알아본 바코드, 이미 짝이 있는 번호(of)를 다시 찍음). past는 앞의 택배에서 이어 온 것이에요.
// 첫 것에 maybe가 있으면 어느 것을 먼저 찍는 사람인지 몰라요: true 앞에 넣은 번호의 자리예요. 이어 온 상품 바코드가 그 번호의 것일 수도, 다음
// 번호의 것일 수도 있어요 · 'spare' 번호 없는 상품 바코드가 끝에 남았어요 · 'bare' 마지막 번호에 상품 바코드가 없어요(둘 다 endPairs).
// 상품 바코드의 told는 그것의 번호를 못 찍었는지 물어보고 답을 들은 것이에요.
// list.way는 물음에 답한 차례예요: 'unit' 번호 먼저 · 'ean' 상품 바코드 먼저. 안 물어봤으면 null이에요.
const hole = (list, more = {}) => ({ kind: 'unit', brand: '', number: `?${list.seq += 1}`, ...more });
/** maybe가 [입고 완료]를 누를 때 물은 것(endPairs)인지. */
const ends = maybe => maybe === 'spare' || maybe === 'bare';
const rowOfScan = (list, x) => list.rows.find(r => keyOf(r) === (x.of || keyOf(x)));

/** 번호를 먼저 찍다가 상품 바코드 둘이 잇달아 온 자리(그 사이의 번호를 못 찍었거나, 이제 상품 바코드를 먼저 찍어요). 없으면 -1. */
const turnOf = scans => (scans.length && scans[0].kind === 'unit' ? scans.findIndex((x, i) => i > 0 && x.kind === 'ean' && scans[i - 1].kind === 'ean') : -1);
/** 그 자리의 둘이 같은 상품 바코드인지: 한 상자를 두 번 찍었거나, 같은 모델의 번호를 빠뜨렸거나, 이제 상품 바코드를 먼저 찍어요. */
const twiceAt = (scans, at) => at > 0 && scans[at].gtin === scans[at - 1].gtin;
/** 같은 상품 바코드가 잇달아 온 것을 하나로 봐요. */
const once = scans => scans.filter((x, i) => !i || !x.gtin || x.gtin !== scans[i - 1].gtin);

/** 차례를 한 가지로 읽은 짝: 번호 → 상품 바코드 · null(아직) · ''(모름) · false(하나씩 밀렸을 수 있어서 모름). */
function read(scans) {
  const at = turnOf(scans);
  if (twiceAt(scans, at)) {
    // 하나로 보고 읽은 짝과, 거기부터 상품 바코드를 먼저 찍은 것으로 읽은 짝이 다르면 몰라요
    const got = read(once(scans));
    for (const [key, gtin] of read(scans.slice(at))) if (got.get(key) && got.get(key) !== gtin) got.set(key, false);
    return got;
  }
  const got = new Map(pair(scans).map(u => [keyOf(u), u.gtin_doubt ? '' : u.gtin || null]));
  const spare = (x, i) => i >= at && x.kind === 'ean' && ![scans[i - 1], scans[i + 1]].some(n => n && got.get(keyOf(n)) === x.gtin);
  // 곁의 번호에 안 붙고 남은 상품 바코드가 있으면 그 자리 뒤로는 하나씩 밀렸을 수 있어요. 같은 모델이 이어지면 곁만 봐서는 몰라서 수도 견줘요
  const after = scans.slice(Math.max(at, 0));
  const more = after.filter(x => x.kind === 'ean').length > after.length / 2;
  if (at > 0 && (more || scans.some(spare))) for (const x of scans.slice(at)) if ((got.get(keyOf(x)) ?? null) !== null) got.set(keyOf(x), false);
  return got;
}
/** maybe인 차례를 상품 바코드를 먼저 찍은 것으로 읽을 때의 것: 앞의 이름 없는 자리를 빼요. 끝에 남아서 묻는 것이면 첫 상품 바코드 앞의 번호도 빼요. */
function eanFirst(scans) {
  const at = scans.findIndex(x => !x.past && (x.kind === 'ean' || (x.brand && !ends(scans[0].maybe))));
  return at < 0 ? [] : scans.slice(at);
}
/** 상품 바코드를 먼저 찍는데 마지막 것의 번호를 못 찍었다고 답했을 때, 그 바로 앞의 번호. 앞의 것 하나에 번호가 둘 이상이면 거꾸로 찍은 마지막 상자의 것일 수 있어요. 없으면 null. */
function flipped(scans) {
  const at = scans.map(x => x.kind).lastIndexOf('ean');
  if (at < 1 || scans[0].kind !== 'ean' || !scans[at].told || scans.slice(at).some(x => x.brand || x.of)) return null;
  const run = scans.slice(scans.slice(0, at).map(x => x.kind).lastIndexOf('ean') + 1, at).filter(x => x.brand);
  return run.length > 1 ? run.at(-1) : null;
}
function pairs(list) {
  const { scans } = list;
  const got = read(scans);
  const back = flipped(scans);
  if (back && got.get(keyOf(back)) !== scans.filter(x => x.gtin).at(-1).gtin) got.set(keyOf(back), '');
  if (scans.length && scans[0].maybe) {
    const other = read(eanFirst(scans));
    const keys = [...other.keys(), ...scans.filter(x => x.brand).map(keyOf)];
    for (const key of keys) if ((got.get(key) ?? null) !== (other.get(key) ?? null)) got.set(key, '');
  }
  const at = turnOf(scans);
  if (at < 0) return got;
  // 물음에 답하기 전에는 그 뒤에 찍은 번호도 몰라요. 지금은 맞아 보여도, 이어 찍는 상품 바코드 하나로 달라져요
  const rows = new Map(list.rows.map(r => [keyOf(r), r]));
  let open = false;
  for (const key of scans.slice(at).map(keyOf).filter(k => rows.has(k))) {
    open ||= rows.get(key).slipped || got.get(key) === '';
    if (open && got.get(key)) got.set(key, false);
  }
  return got;
}

/** 짝이 바뀐 줄만 고치고 다시 물어요. 글 · 사진에 있던 상품 바코드는 안 바꾸고, 밀렸을 수 있는 짝은 뒤에 찍은 것과 수가 맞아져도 저절로 믿지 않아요. */
function repair(list) {
  const got = pairs(list);
  const rows = new Map(loose(list).map(r => [keyOf(r), r]));
  const moved = [];
  for (const [key, row] of rows) {
    const now = got.get(key);
    if (now === undefined || (row.gtin && !row.paired)) continue;
    const slipped = row.slipped || now === false;
    const gtin = (!slipped && now) || null;
    if (gtin !== row.gtin) moved.push(lookAgain(row).id);
    Object.assign(row, { gtin, gtin_doubt: slipped || now === '', slipped, paired: Boolean(gtin), share: null });
  }
  // 번호 여럿 뒤에 온 상품 바코드 하나는 모두의 것일 수도, 마지막 상자의 것일 수도 있어요. share는 그 마지막 번호의 열쇠예요.
  // 상품 바코드를 먼저 찍는 사람이면 같은 바코드가 또 와도 앞의 번호들은 앞에 찍은 것과 짝이에요
  let run = [];
  let before = null;
  for (const x of list.scans) {
    if (x.kind === 'unit') { run.push(x); continue; }
    const keys = x.gtin === before && list.scans[0].kind === 'ean' ? [] : run.filter(u => u.brand).map(keyOf).filter(k => got.get(k) === x.gtin);
    const mine = keys.filter(k => rows.has(k) && rows.get(k).paired && rows.get(k).gtin === x.gtin);
    if (mine.some(k => k !== keys.at(-1))) for (const k of mine) rows.get(k).share = keys.at(-1);
    [run, before] = [[], x.gtin];
  }
  return moved;
}

/** 짝을 모르게 된 줄을 모두 뺐으면 그 차례는 잊어요: 그 상자들을 처음부터 다시 찍는 것이에요. */
function forget(list) {
  const { scans } = list;
  const gone = units => !units.some(x => loose(list).includes(rowOfScan(list, x)));
  if (scans.length && ends(scans[0].maybe) && gone(scans)) { list.scans = []; return; }
  const at = turnOf(scans);
  const units = at < 0 || scans.at(-1).kind === 'unit' ? [] : scans.slice(at).filter(x => x.kind === 'unit');
  if (units.length && gone(units)) list.scans = scans.slice(0, at);
}

/** 이 번호를 앞에서 찍은 자리들을 이름 없는 자리로 바꿔요: 이제 찍는 것이 이 번호의 것이고, 다른 번호의 짝은 안 밀려요. */
function nameless(list, key) {
  list.scans = list.scans.map(x => {
    if (x.kind !== 'unit' || (x.of || keyOf(x)) !== key) return x;
    const { of, redo, ...rest } = x;
    return { ...rest, ...hole(list) };
  });
}

function scanned(list, { brand, number }) {
  forget(list);
  const { scans } = list;
  const unit = { kind: 'unit', brand, number };
  const of = keyOf(unit);
  const got = pairs(list);
  if (!got.has(of)) { scans.push(unit); return; }
  if (got.get(of) === null) return;
  const back = flipped(scans);
  if (back && keyOf(back) === of) {
    // 거꾸로 찍은 마지막 상자의 번호를 다시 찍었어요: 남은 상품 바코드가 이 번호의 것이에요
    list.scans = [...scans.filter(x => x !== back), unit];
    return;
  }
  if (list.rows.some(r => keyOf(r) === of)) { scans.push(hole(list, { of })); return; }
  // 뺀 번호를 다시 찍었어요. 번호만 찍으면 마지막에 찍은 짝이 그대로지만, 바로 앞이나 뒤에 새로 찍은 상품 바코드가 있으면 그것이 이 번호의 것이에요
  const after = scans[0].kind === 'ean' || scans[0].maybe;
  const last = scans.at(-1);
  if (last.kind === 'ean' && (after || scans.at(-2).kind === 'ean')) {
    nameless(list, of);
    // 번호를 먼저 찍는 사람이 바꾸려고 이어 찍어 둔 것이면 번호 뒤로 옮겨요. 또 찍으면 그것으로 바꿔요
    if (after) list.scans.push(unit);
    else list.scans.splice(-1, 1, unit, { ...last, redo: true });
    return;
  }
  const at = scans.map(x => x.of === of && Boolean(got.get(keyOf(x)))).lastIndexOf(true);
  if (at >= 0) {
    nameless(list, of);
    list.scans[at] = unit;
  }
  list.scans.push(hole(list, { of, redo: unit }));
}

/**
 * 찍은 번호 하나. what: 'new' · 'filled' · 'same' · 'full'. moved는 이것 때문에 짝이 바뀐 앞의 줄들이에요. clash: 상품 바코드를 먼저 찍는데, 바로
 * 앞에 찍은 것과 다른 것이 이 번호에 붙어 있어요.
 */
export function scanUnit(list, hit, via, env) {
  const ean = list.scans.length && list.scans[0].kind === 'ean' && list.scans.at(-1).gtin;
  scanned(list, hit);
  const r = addUnits(list, [hit], via, env);
  if (via === 'typed') list.mends = [];
  const id = r.added[0] ?? r.filled[0] ?? r.same[0] ?? null;
  const moved = repair(list).filter(x => x !== id);
  const { gtin = null } = byId(list, id) || {};
  return { what: r.over ? 'full' : r.added.length ? 'new' : r.filled.length ? 'filled' : 'same', id, moved, clash: Boolean(ean && gtin && gtin !== ean) };
}

/**
 * 번호가 아닌 것(IMEI · 부품 번호 …)을 찍었어요. 번호 자리에 찍은 것일 수 있어서 차례에 남겨요. 상품 바코드를 먼저 찍는다고 답한 사람이 첫 상자에서
 * 찍은 것이면, 번호 자리가 아니라 그냥 지나가요(상자마다 IMEI → 상품 바코드 → 번호로 찍는 사람이에요).
 */
export function scanOther(list) {
  forget(list);
  if (list.scans.length) list.scans.push(hole(list));
  else if (list.way !== 'ean') list.scans.push(hole(list, { maybe: true }));
  repair(list);
}

/**
 * 찍은 상품 바코드 하나. what: 'pair' 앞의 번호들(ids)에 붙였어요 · 'hold' 다음 번호를 기다려요 · 'maybe' 앞 상자의 것일 수도 있어요 ·
 * 'doubt' 짝을 모르게 됐어요(ids) · 'again' 이미 붙은 것이에요 · 'has' 그 번호(ids)에는 다른 것이 붙어 있어요 · 'lost' 번호를 못 읽은 상자의
 * 것이에요 · 'past' 앞에 넣었거나 뺀 번호의 것이에요.
 */
export function scanEan(list, gtin) {
  forget(list);
  const tail = list.scans.at(-1);
  if (tail && tail.redo && list.scans[0].kind === 'unit') {
    // 뺀 번호를 다시 찍고 이어 찍었어요: 앞의 짝 말고 이것이 그 번호의 것이에요
    list.scans.pop();
    if (tail.of) {
      nameless(list, tail.of);
      list.scans.push(tail.redo);
    }
  }
  const { scans } = list;
  // 번호를 먼저 찍다가 바로 앞과 같은 것이 또 왔어요. 셋째부터의 것과, 두 번 찍은 것이라고 답한 뒤의 것은 안 모아요
  const twice = Boolean(scans.length) && scans[0].kind === 'unit' && scans.at(-1).gtin === gtin;
  if (twice && (scans.at(-2).gtin === gtin || scans.some(x => x.twice))) return { what: 'again', ids: [], moved: [] };
  const known = new Set(loose(list).filter(r => r.slipped).map(r => r.id));
  const start = scans.map(x => x.kind).lastIndexOf('ean') + 1;
  const run = scans.slice(start);
  scans.push({ kind: 'ean', gtin });
  const moved = repair(list);
  // 짝을 몰라서 묻고 있는 번호 바로 뒤에 찍은 것도 어느 번호의 것인지 몰라요
  const asked = run.map(x => rowOfScan(list, x)).filter(r => r && r.slipped).map(r => r.id);
  const slipped = loose(list).filter(r => r.slipped && (!known.has(r.id) || asked.includes(r.id))).map(r => r.id);
  if (slipped.length) return { what: 'doubt', ids: slipped, moved: [] };
  const got = pairs(list);
  const near = run.filter(x => got.get(keyOf(x)) === gtin);
  const rows = near.map(x => [x, rowOfScan(list, x)]).filter(([, r]) => r && !r.send);
  const ids = rows.filter(([x, r]) => !x.of && r.paired && r.gtin === gtin).map(([, r]) => r.id);
  const other = rows.filter(([, r]) => r.gtin && r.gtin !== gtin).map(([, r]) => r.id);
  const unsure = run.some(x => got.get(keyOf(x)) === '');
  const what = ids.length ? 'pair' : other.length ? 'has' : rows.length || twice ? 'again' : !near.length ? (unsure ? 'maybe' : 'hold') : near[0].maybe ? 'maybe' : near.some(x => x.brand || x.of) ? 'past' : 'lost';
  return { what, ids: ids.length ? ids : other, moved: moved.filter(id => !ids.includes(id)) };
}

/** 상품 바코드 하나로 함께 정한 번호들: [{last: 마지막 번호의 열쇠, rows}]. 모델을 모두 손으로 고른 것은 물을 것이 없어요. */
export function shared(list) {
  const rows = loose(list).filter(r => r.share);
  return uniq(rows.map(r => r.share)).map(last => ({ last, rows: rows.filter(r => r.share === last) })).filter(g => !g.rows.every(r => byHand(modelOf(list, r))));
}
/** 앞의 여러 번호에 함께 붙은 상품 바코드를 마지막 번호(last)에만 남겨요. 뗀 대수를 돌려줘요. */
export function onlyLast(list, last) {
  const rows = loose(list).filter(r => r.share === last && keyOf(r) !== last);
  const keys = new Set(rows.map(keyOf));
  list.scans = list.scans.filter(x => !keys.has(keyOf(x)));
  for (const row of rows) lookAgain(Object.assign(row, { gtin: null, paired: false, share: null }));
  repair(list);
  return rows.length;
}

/** 짝을 몰라서 모델을 짐작도 못 한 줄인지. 손으로 골랐거나 다른 것으로 알아냈으면 아니에요. */
function unpaired(list, row) {
  return Boolean(row.gtin_doubt) && !row.send && guessed(list, row);
}
/** 모델을 모르거나 짐작한 줄인지: 상품 바코드로 찾은 모델은, 그 짝을 모르게 되면 같이 몰라요. */
function guessed(list, row) {
  const m = modelOf(list, row);
  return !m || m.from === 'pin' || (m.from === 'auto' && row.seen.how === 'gtin');
}
/**
 * 사람이 한 번 알려 주면 풀리는 것: 'turn' 상품 바코드 둘이 잇달아 와서 밀렸을 수 있어요 · 'twice' 그 둘이 같은 것이에요 · 'maybe' 첫 바코드가
 * 앞 상자의 것일 수 있어요 · 'spare' · 'bare' [입고 완료]를 눌렀는데 짝이 하나 남았어요(endPairs). 없으면 null.
 */
export function pairAsk(list) {
  const { scans } = list;
  const rows = scans.map(x => rowOfScan(list, x)).filter(r => r && unpaired(list, r));
  if (!rows.length) return null;
  const { maybe } = scans[0];
  if (maybe) return maybe === true ? 'maybe' : maybe;
  const at = turnOf(scans);
  return !rows.some(r => r.slipped) ? null : twiceAt(scans, at) ? 'twice' : 'turn';
}
/** 마지막에 찍은 번호에 상품 바코드가 없는지. */
const lastOpen = (scans, got) => {
  const last = scans.filter(x => x.brand).at(-1);
  return Boolean(last) && got.get(keyOf(last)) === null;
};
/**
 * [입고 완료]를 누를 때 봐요. 제대로 찍었으면 번호와 상품 바코드가 짝이 맞아요. 하나가 남았으면 그 택배의 짝이 모두 하나씩 밀렸을 수 있어요: 번호를
 * 먼저 찍는데 첫 번호를 못 찍었거나 송장을 찍은 것과, 상품 바코드를 먼저 찍는데 마지막 번호를 못 찍은 것이 똑같아요. 그래서 달라지는 줄의 짝을
 * 비우고 true를 돌려줘요(한 번 멈춰서 물어요: pairAsk). 이미 물었거나 달라질 줄이 없으면 false예요.
 */
export function endPairs(list) {
  const { scans } = list;
  const own = scans.filter(x => !x.past);
  const at = own.map(x => x.kind).lastIndexOf('ean');
  if (at < 0 || pairAsk(list) || own[at].told) return false;
  const spare = scans[0].kind === 'ean' && !own.slice(at).some(x => x.brand || x.of);
  // 번호를 먼저 찍는다고 답한 적이 있고 이 택배도 번호부터 찍었으면, 마지막 것만 상품 바코드가 없는 것이에요
  const bare = scans[0].kind === 'unit' && !(list.way === 'unit' && own[0].brand) && lastOpen(own.filter(x => rowOfScan(list, x)), pairs(list));
  if (!spare && !bare) return false;
  const next = spare ? [{ ...hole({ seq: list.seq }), maybe: 'spare' }, ...scans] : [{ ...scans[0], maybe: 'bare' }, ...scans.slice(1)];
  const got = pairs({ ...list, scans: next });
  if (!loose(list).some(r => got.get(keyOf(r)) === '' && (!r.gtin || r.paired) && guessed(list, r))) return false;
  if (spare) list.seq += 1;
  list.scans = next;
  repair(list);
  return true;
}
/** 상품 바코드부터인 차례에서, 처음에 잇달아 온 것은 번호 바로 앞의 하나만 남겨요. 나머지의 번호는 못 찍었어요. */
const fromLast = scans => scans.slice(Math.max(scans.findIndex(x => x.kind !== 'ean'), 1) - 1);
/**
 * 그 물음의 답. missed: 번호를 먼저 찍어요(그 자리에 번호 하나가 더 있었거나, 마지막 상품 바코드를 못 찍었어요). 아니면 거기부터 상품 바코드를 먼저
 * 찍은 것이에요.
 */
export function settlePairs(list, missed) {
  const { scans } = list;
  const { maybe } = scans[0] || {};
  const at = maybe ? 0 : turnOf(scans);
  for (const x of scans) {
    const row = rowOfScan(list, x);
    if (row) Object.assign(row, { slipped: false, gtin_doubt: false });
  }
  list.way = missed ? 'unit' : 'ean';
  // 그 번호를 안 찍고 또 누르면 그대로 넣어요
  if (maybe === 'spare') scans.filter(x => x.gtin).at(-1).told = true;
  if (!missed) list.scans = fromLast(maybe ? eanFirst(scans) : scans.slice(at));
  else if (maybe) delete scans[0].maybe;
  else if (twiceAt(scans, at)) {
    scans[at - 1].twice = true;
    list.scans = once(scans);
  } else scans.splice(at, 0, hole(list));
  repair(list);
}

/**
 * 상품 바코드로 읽혔지만 송장 바코드일 수 있으면 찍은 숫자 그대로, 아니면 ''. 운송장 번호는 열에 하나가 상품 바코드의 검사 숫자까지 맞아요.
 * 폰 상자의 것처럼 생긴 것(88 · 0 · 19로 시작)과 서버가 아는 것은 아니에요.
 */
export function waybillOf(list, gtin) {
  const digits = gtin.replace(/^0/, '');
  return /^(?:88|0|19)/.test(digits) || list.rows.some(r => r.gtin === gtin && r.seen && r.seen.how === 'gtin') ? '' : digits;
}
/** 지금 묻는 것(pairAsk)이 송장 바코드를 찍어서일 수 있으면, 그렇게 읽힌 상품 바코드들. */
export function waybills(list) {
  const { scans } = list;
  const ask = pairAsk(list);
  const at = turnOf(scans);
  const eans = scans.filter(x => x.kind === 'ean' && !x.past);
  const near = ask === 'turn' ? [scans[at], scans[at - 1]] : ask === 'maybe' || ask === 'spare' ? [eans[0], eans.at(-1)] : [];
  return uniq(near.filter(Boolean).map(x => x.gtin)).filter(gtin => waybillOf(list, gtin));
}
/** 상품 바코드로 읽힌 것이 송장 바코드였어요: 찍은 차례에서 그것만 빼고 짝을 다시 맞춰요. */
export function dropEan(list, gtin) {
  const scans = list.scans.filter(x => x.gtin !== gtin);
  for (const x of list.scans) {
    const row = rowOfScan(list, x);
    if (row) Object.assign(row, { slipped: false, gtin_doubt: false });
  }
  // [입고 완료]를 눌러서 물은 것(endPairs)이면, 뺀 뒤의 것으로 처음부터 봐요
  const [first] = scans;
  if (first && first.maybe === 'spare') scans.shift();
  else if (first && first.maybe === 'bare') delete first.maybe;
  list.scans = scans;
  repair(list);
}

/**
 * 묶음을 보낸 뒤에도 이어질 차례. 번호를 먼저 찍는 사람이면 마지막 번호부터 남겨요: 늦게 찍은 그 번호의 상품 바코드가 다음 번호에 붙지 않게요.
 * 번호 없이 남았거나 짝을 묻고 있을 때 찍은 마지막 상품 바코드는 앞 상자의 것인지 다음 번호의 것인지 몰라서, 남겨 두고 물어요.
 */
function carry(list) {
  // 번호를 먼저 찍다가 같은 상품 바코드가 두 번 온 것은 하나로 봐요
  const scans = once(list.scans);
  if (!scans.length) return [];
  const got = pairs(list);
  const doubt = [...got.values()].some(x => x === '' || x === false);
  const at = scans.map(x => x.kind).lastIndexOf('ean');
  const [first, before, last] = [scans[0], scans[at - 1], scans.at(-1)];
  const took = x => Boolean(x) && got.get(keyOf(x)) === scans[at].gtin;
  const twice = first.kind === 'unit' && scans.length < list.scans.length;
  const ask = more => [hole(list, { maybe: true }), ...more];
  // 물어봤는데도 번호를 안 찍고 넣은 상품 바코드는 잊어요(endPairs)
  if (first.kind === 'ean' && at >= 0 && scans[at].told) return [];
  if (last.kind === 'ean' && (doubt || first.kind === 'ean' || before.kind === 'ean' || (first.maybe && scans[1].kind === 'ean'))) return ask([last]);
  if (first.maybe || doubt || at < 0 || (twice && last.kind === 'unit')) return ask([]);
  if (took(scans[at + 1])) return [];
  // 마지막 번호에 상품 바코드가 없으면, 상품 바코드를 먼저 찍는데 첫 것을 못 찍은 것과 똑같아요
  if (lastOpen(scans, got) && list.way !== 'unit') return ask([]);
  // 끝에 찍은 IMEI는 이 택배의 것이라, 다음 택배의 첫 상품 바코드를 받지 않아요
  return scans.slice(at - 1).filter((x, i) => i < 2 || x.brand).map(x => ({ ...x, past: true }));
}

// ───────── 서버가 본 것(3-4) ─────────

/** 그 줄의 거래처 번호. 아직 모르거나 새 거래처면 null. */
const supplierId = (list, row, env) => (realSupplier(list, row, env) || {}).id || null;

/** 서버에 물을 한 줄. 같은 폰도 폰클 이름은 거래처마다 달라서 거래처도 보내요. 통신사로는 고르지 않고, 물을 때 후보의 차례만 바꿔요. */
export const askRow = (list, r, env, of) => ({
  brand: r.brand, number: r.number, raw: r.raw, format: r.format, gtin: r.gtin, gtin_doubt: r.gtin_doubt, code: r.code, code_one_colour: r.code_one_colour, name: r.name || null,
  supplier_id: supplierId(list, r, env), carrier: carrierOfRow(list, r, env, of) || null,
});

/** 아직 안 물은 줄들을 물을 몸. 없으면 null. token은 늦게 온 답을 가리는 표예요. */
export function takeAsk(list, env = {}) {
  const rows = loose(list).filter(r => r.look === 'wait' && !r.ask).slice(0, MAX_UNITS);
  if (!rows.length) return null;
  const token = list.seq += 1;
  const of = carriersOf(list, env);
  for (const r of rows) r.ask = token;
  return {
    token, ids: rows.map(r => r.id),
    body: { rows: rows.map(r => askRow(list, r, env, of)) },
  };
}

/**
 * 거래처가 바뀐 뒤: 폰클 이름이 거래처마다 다른 줄은 앞 거래처의 이름을 버리고 다시 물어요. 사람이 고른 줄은 그대로예요. 이름을 아직 물어보는
 * 줄은 통신사만 바뀌어도 다시 물어요: 후보의 차례가 그 통신사의 것이 되게요. 못 물어봐도 되풀이하지 않게, 새로 물을 것을 먼저 적어 둬요.
 */
export function askMoved(list, env) {
  const of = carriersOf(list, env);
  for (const row of nameable(list)) {
    const { seen } = row;
    const supplier_id = supplierId(list, row, env);
    const carrier = carrierOfRow(list, row, env, of) || null;
    if (!seen || !seen.by_supplier || (seen.supplier_id === supplier_id && (seen.model || seen.carrier === carrier)) || byHand(modelOf(list, row))) continue;
    Object.assign(seen, { model: null, how: null, candidates: [], suggest: null, supplier_id, carrier });
    lookAgain(row);
  }
}

/**
 * 새 답(a)으로 아는, 이 줄의 상품 바코드가 말하는 모델 {gtin, model}. 모르면 null. 바코드와 글이 다른 모델이면 서버는 까닭 없이 모델을 비우고 바코드의 것을 후보의 맨
 * 앞에 둬요: 앞의 답이 바코드로 찾은 것이었거나, 글로 찾았던 모델이 바코드가 붙자 비었거나, 글과 딱 맞는 후보보다 용량 · 색이 다른 것이 앞에 있으면 그런 줄이에요. 번호 바코드의 기종이나
 * 번호의 갈래가 글과 달라서 비운 것이면 맨 앞은 상품 바코드의 것이 아니에요.
 */
function boxOf(row, a) {
  const { gtin, seen } = row;
  if (!gtin || row.gtin_doubt || a.code_warn || a.kind_warn) return null;
  if (a.model) return toldBy(a) === 'gtin' ? { gtin, model: a.model } : null;
  if (seen && seen.box && seen.box.gtin === gtin) return seen.box;
  const [first] = a.candidates || [];
  if (!first) return null;
  const exact = exactModel(row.name, a.candidates), kind = m => `${capacityOf(m)} ${modelKey(m.colour)}`;
  return (exact && kind(exact) !== kind(first)) || (seen && seen.model && !FROM_CODE.has(toldBy(seen))) ? { gtin, model: first } : null;
}

const asked = (list, ask) => ask.ids.map((id, i) => [byId(list, id), i]).filter(([r]) => r && r.ask === ask.token);

/** 답을 줄에 적어요. 이번에 못 넣는 것으로 밝혀진 줄들을 돌려줘요. */
export function putSeen(list, ask, answer) {
  const got = answer && Array.isArray(answer.rows) ? answer.rows : [];
  const out = [];
  for (const [row, i] of asked(list, ask)) {
    const a = got[i];
    const could = canSend(row);
    row.ask = 0;
    // 차례가 어긋난 답은 다른 폰의 모델이라 쓰지 않아요
    if (!a || a.brand !== row.brand || a.number !== row.number) { row.look = 'fail'; continue; }
    const m = modelOf(list, row);
    const g = groupOf(row);
    const { model: old = null, late = false, group: was } = row.seen || {};
    const { unit_id, batch_id, supplier_id = null, left = [], carrier = null, cost = null, warn = null, place_name: place = '' } = a.where || {};
    const there = unit_id ? { unit_id, batch_id, supplier_id, left, carrier, cost, warn, place } : null;
    row.look = 'ok';
    row.seen = {
      code_warn: a.code_warn || null,
      verdict: a.verdict || 'new', state: stateOf(a), message: a.message || null, group: a.group || null, model: a.model || null, how: a.how || null,
      candidates: a.model && a.how !== 'supplier' ? [] : a.candidates || [], suggest: a.suggest || null, split: a.split || null, kind_warn: Boolean(a.kind_warn),
      by_supplier: Boolean(a.by_supplier), told_by: a.told_by || null, supplier_id: supplier_id ?? ask.body.rows[i].supplier_id, carrier: ask.body.rows[i].carrier, there,
      box: boxOf(row, a),
      // 고른 뒤에 바코드로 다른 모델을 알게 됐어요: 고른 것을 말없이 바꾸지도, 말없이 두지도 않아요. 같은 폰의 다른 폰클 이름은 바코드가 다르다고 한 것이 아니에요
      late: byHand(m) && Boolean(a.model) && FROM_CODE.has(toldBy(a)) && (late || !sameModel({ model: old }, a))
        && ![a.model, ...(a.how === 'supplier' ? a.candidates || [] : [])].some(model => agrees(m, { model })),
    };
    // 글을 보고 고른 모델은 상품 바코드가 붙거나 거래처가 바뀌어 묶음이 바뀌어도 그 번호의 것이에요. 상품 바코드를 보고 고른 것은 그 바코드의 것이라, 바코드가 바뀌면 안 따라가요
    const kept = [g, row.held].find(k => k && Object.hasOwn(list.picks, k) && (was === row.seen.group || !k.startsWith('gtin:')));
    if (kept !== groupOf(row)) row.held = kept || null;
    if (could && !canSend(row)) out.push(row);
  }
  return out;
}

export function askFailed(list, ask) {
  for (const [row] of asked(list, ask)) Object.assign(row, { look: 'fail', ask: 0 });
}

export function askAgain(list) {
  for (const row of loose(list)) if (row.look === 'fail') lookAgain(row);
}

// ───────── 모델 ─────────

/** 서버가 글이 아니라 바코드로 찾은 모델(how). */
const FROM_CODE = new Set(['gtin', 'label_key', 'code']);
/** 어느 폰인지를 말한 것. 이름을 거래처가 정한 폰(how: supplier)은 told_by가 따로 말해요. */
const toldBy = seen => (seen.how === 'supplier' ? seen.told_by : seen.how);
const byHand = m => Boolean(m) && (m.from === 'row' || m.from === 'group');
export const sameModel = (a, b) => Boolean(a && b && a.model && b.model) && a.model.model_id === b.model.model_id;
/** 새로 만들기로 한 모델은 번호가 없어서 이름 · 색으로 봐요. */
const agrees = (m, seen) => sameModel(m, seen) || Boolean(m.new_model && seen.model && squeeze(modelLine(m.new_model)) === squeeze(modelLine(seen.model)));
/**
 * 이 줄의 모델 {model | new_model, from}: 이 번호만 고른 것 → 잊은 뒤에 두기만 한 것 → 같은 글 · 바코드로 고른 것(held: 묶음이 바뀌기 전의 글로 고른
 * 것) → 서버가 찾은 것 → 고정한 것(짐작이라 확인 대기에 있는 폰에는 안 붙여요). 없으면 null. 보낸 줄은 보낸 그대로예요.
 */
export function modelOf(list, row) {
  if (row.send) return row.sent;
  if (row.pick && !row.pick.kept) return { ...row.pick, from: 'row' };
  // 두기만 한 것도 뒤에 온 같은 글의 모델을 골랐다고 말없이 바뀌지 않아요(leftAs로 물어봐요). 잊은 바코드의 모델은 그 바코드의 것이라, 짝이 바뀌면 안 따라가요
  if (row.pick && (row.pick.forgot.kind === 'text' || row.pick.forgot.key === row.gtin)) return { ...row.pick, from: 'kept' };
  const g = groupOf(row);
  for (const k of [g, row.held]) if (k && Object.hasOwn(list.picks, k)) return { ...list.picks[k], from: 'group', ...(k === g ? {} : { held: true }) };
  if (row.seen && row.seen.model) return { model: row.seen.model, from: 'auto' };
  return row.pin && !thereOf(row) ? { ...row.pin, from: 'pin' } : null;
}

/** [골라 주세요]의 줄들: 모르는 이름 · 상품 바코드마다 하나({key, id: 첫 줄, kind, label, own, whose, count, fresh, brand, candidates, suggest}). own은 이름을 거래처마다 고르는 폰인지, whose는 그 거래처, fresh는 확인 대기에 없는 새 폰도 있는지예요. */
export function openGroups(list, env = {}) {
  const out = new Map();
  for (const row of nameable(list)) {
    const key = groupOf(row);
    if (!key || row.look !== 'ok' || modelOf(list, row)) continue;
    let g = out.get(key);
    if (!g) {
      const { group, by_supplier: own, supplier_id: id } = row.seen;
      const kind = group.slice(0, group.indexOf(':'));
      out.set(key, g = { key, id: row.id, kind, label: kind === 'text' ? row.name : group.slice(kind.length + 1), own, whose: own && id ? supplierName(env, { id }) : '', count: 0, fresh: false, brand: row.brand, candidates: [], suggest: null, split: null });
    }
    g.count += 1;
    g.fresh ||= canSend(row);
    if (g.brand !== row.brand) g.brand = null;
    if (!g.candidates.length) g.candidates = row.seen.candidates;
    g.suggest = g.suggest || row.seen.suggest;
    g.split = g.split || row.seen.split;
  }
  return [...out.values()];
}

/**
 * 한 번 고르면 같은 묶음이 모두(뒤에 들어올 것도) 그 모델이에요. choice는 {model} 또는 {new_model}. 아는 상품 바코드인데 글과 달라서 비워 둔 폰이면 그 폰들만
 * 바꾸고 false를 돌려줘요: 같은 바코드의 다른 폰까지 말없이 바꾸거나, 그 바코드를 새로 가르치면 안 돼요. all: 몇 대인지 물어서 모두 바꾸겠다고 한 것이에요(pickRow).
 */
export function pickGroup(list, key, choice, bind = true, all = false) {
  const mine = loose(list).filter(r => groupOf(r) === key);
  const odd = all ? [] : mine.filter(r => !modelOf(list, r) && boxModel(r));
  mine.forEach(hueDone);
  for (const r of odd) r.pick = choice;
  if (odd.length) return false;
  list.picks[key] = { ...choice, bind };
  for (const r of mine) { r.seen.late = false; r.unlike = false; }
  return true;
}
/** 고른 모델을 다음부터도 그 글 · 바코드의 것으로 하라고 서버에 알려요. */
export function teach(list, key) {
  list.picks[key].bind = true;
  list.rebind = [...list.rebind.filter(x => x !== key), key];
}
/** 잊은 뒤 그대로 둔 번호 가운데, 같은 글 · 바코드로 지금 고른 모델과 다른 것들. */
export const leftAs = (list, key) => live(list).filter(r => groupOf(r) === key && (modelOf(list, r) || {}).from === 'kept' && !sameModel(r.pick, list.picks[key]));
/** 그 번호들도 고른 모델로 바꿔요. */
export function takeAlong(list, key) {
  for (const r of leftAs(list, key)) r.pick = null;
}
/** 이 글 · 바코드로 고르면 바뀌는 줄들. */
const members = (list, g) => nameable(list).filter(r => groupOf(r) === g || (r.held === g && !Object.hasOwn(list.picks, groupOf(r))));
/** 번호 바코드(`SMA175AA`)나 모델 이름(`SM-F766N_256G`)에 적힌 갤럭시 기종(A175). 모르면 ''. */
const seriesOf = text => (/(?:^|[^A-Z])SM-?([A-Z]\d{3})(?!\d)/i.exec(text || '') || ['', ''])[1].toUpperCase();
/** 고르거나 고정한 모델이 번호 바코드에 적힌 기종과 다르면 그 까닭, 같으면 '', 견줄 수 없으면 null. 저절로 찾은 모델은 서버가 견줬어요. */
function otherSeries(row, m) {
  if (!byHand(m) && !(m && m.from === 'pin')) return null;
  const [own, mine] = [row.code, choiceModel(m).model_name].map(seriesOf);
  if (!own || !mine) return null;
  return own === mine ? '' : `번호 바코드는 SM-${own}인데 고른 모델은 달라요(SM-${mine}). 모델을 확인해 주세요`;
}
/** 고른 모델이 맞는지 다시 볼 까닭. 없으면 ''. */
export function oddPick(list, row) {
  const m = modelOf(list, row);
  if (m && m.from === 'kept' && row.seen.model && !agrees(m, row.seen)) return `다시 찾은 모델은 달라요(${modelLine(row.seen.model)}). 지금 모델이 맞나요?`;
  if (!byHand(m)) return '';
  if (row.seen && row.seen.late && !agrees(m, row.seen)) return `바코드로 찾은 모델은 달라요(${modelLine(row.seen.model)}). 고른 모델이 맞나요?`;
  const series = otherSeries(row, m);
  if (series) return series;
  return m.held && row.gtin && list.rows.some(r => r.held === row.held && r.gtin && r.gtin !== row.gtin) ? '같은 글인데 상품 바코드가 서로 달라요. 고른 모델이 맞나요?' : '';
}

/** 모델명의 앞 코드('AIP17PR-256 (아이폰 17 프로 256G)' → 'AIP17PR-256'). */
const codeOf = m => m.model_name.replace(/\s*\(.*$/, '') || m.model_name;
/** 거래처가 늘 넣던 이름으로 정한 폰의 다른 폰클 이름들 [{model, text: 짧은 이름}]. 지금 모델은 빼요. */
export function otherNames(list, row) {
  const { seen } = row;
  if (!seen || seen.how !== 'supplier') return [];
  const all = [seen.model, ...seen.candidates];
  const text = m => (all.filter(x => codeOf(x) === codeOf(m)).length > 1 ? m.model_name : codeOf(m));
  return all.map(model => ({ model, text: text(model) })).filter(x => !sameModel(x, modelOf(list, row)));
}

/** 이 번호와 같은 글 · 바코드인 대수(이 번호까지). 묶음이 없으면 1. */
export function sameGroup(list, id) {
  const g = groupOf(byId(list, id) || {});
  return g ? members(list, g).length : 1;
}

/** 한 줄의 모델을 바꿔요. scope: 'row' 이 번호만 · 'group' 이번만 같은 글 모두 · 'always' 다음부터도. */
export function pickRow(list, id, choice, scope) {
  const row = byId(list, id);
  if (!row || row.send) return;
  const g = groupOf(row);
  hueDone(row);
  if (scope === 'row' || !g) {
    // 잊은 뒤에 두기만 한 모델이 맞다고 해도, 잊은 바코드까지 그 모델이라는 뜻은 아니에요
    const { forgot: was } = sameModel(row.pick, choice) ? row.pick : {};
    row.pick = was ? { ...choice, forgot: was } : choice;
    if (row.seen) row.seen.late = false;
    return;
  }
  // 앞서 따로 고른 번호도 물을 때 센 대수(sameGroup)에 들어 있어요
  for (const r of members(list, g)) r.pick = null;
  pickGroup(list, g, choice, scope === 'always', true);
  list.rebind = list.rebind.filter(x => x !== g);
  if (scope === 'always') list.rebind.push(g);
}

/** 이 번호의 모델을 정한, 기억해 둔 글이나 상품 바코드 {kind, key}(3-8의 잊는 주소에 보내는 모양). 사람이 고른 모델이거나 잊을 것이 없으면 null. */
export function forgettable(list, row) {
  const m = !row.send && row.look === 'ok' && canSend(row) ? modelOf(list, row) : null;
  if (!m || m.from !== 'auto') return null;
  return { text: { kind: 'text', key: row.name }, gtin: { kind: 'gtin', key: row.gtin } }[toldBy(row.seen)] || null;
}

/** 그 글 · 바코드로 정한 번호들. */
const toldFrom = (list, { kind, key }) => loose(list).filter(row => {
  const mine = forgettable(list, row);
  return mine && mine.kind === kind && squeeze(mine.key) === squeeze(key);
});

/**
 * 잊는 동안: 그것으로 정한 번호들은 답이 올 때까지 '보는 중'이라 [입고 완료]가 기다려요. 먼저 들어가면 그 바코드를 그 모델로 또 가르쳐요. 답이 오면
 * 부를 함수를 돌려줘요: 번호들을 앞의 모습으로 돌려놔요.
 */
export function forgetting(list, known) {
  const token = list.seq += 1;
  const rows = toldFrom(list, known);
  for (const row of rows) Object.assign(row, { look: 'wait', ask: token });
  return () => { for (const row of rows) if (row.ask === token) Object.assign(row, { look: 'ok', ask: 0 }); };
}

/**
 * 잊은 뒤: 그것으로 정한 번호들은 지금 모델 그대로 두고 다시 물어요. 고른 것이 아니라 두기만 한 것(kept)이에요. forgot은 잊은 글 · 바코드예요: 그
 * 바코드의 모델이라고 하면, 이 폰이 들어간 뒤에 같은 바코드가 또 그 모델이 돼요(unitBody).
 */
export function forgot(list, known) {
  for (const row of toldFrom(list, known)) {
    row.pick = { model: row.seen.model, kept: true, forgot: forgettable(list, row) };
    lookAgain(row);
  }
}

/** 이 갈래(아이폰 · 갤럭시)의 번호 가운데 모델도 글도 바코드도 없는 것들(모델을 한꺼번에 채울 때). */
export function blanksOf(list, brand) {
  return nameable(list).filter(r => r.brand === brand && r.look !== 'wait' && !groupOf(r) && !modelOf(list, r)).map(r => r.id);
}

export function blanksLike(list, id) {
  const row = byId(list, id);
  return row ? blanksOf(list, row.brand).filter(x => x !== id) : [];
}

export function pickRows(list, ids, choice) {
  for (const id of ids) pickRow(list, id, choice, 'row');
}

/** brand: 이미 붙인 번호의 갈래(이름으로 모를 때 써요). */
export function setPin(list, choice, brand = null) {
  list.pin = choice && { ...choice, brand };
}

// ───────── 알림 글과 대수 ─────────

export const KIND_TEXT = { apple: ['아이폰', '아이폰이에요'], samsung: ['갤럭시', '갤럭시예요'] };
const DOUBT_TEXT = {
  zero: '앞의 0이 빠진 것 같아 채웠어요',
  money: '금액일 수도 있어요. 번호가 맞나요?',
  above: '다른 줄에 적힌 모델 · 통신사로 봤어요. 맞나요?',
  typed: '직접 친 번호예요. 한 번 더 봐 주세요',
  plus: '플러스(+) · 울트라(U) · 프로(P)인지 확실하지 않아요. 모델이 맞나요?',
  ask: '원래 글을 한 번 더 봐 주세요. 취소 · 반품이나 다른 거래처 이야기가 곁에 있거나, 번호 · 색 · 통신사 · 입고가가 확실하지 않아요',
  costs: '글에 이 번호의 입고가가 여러 개라 안 넣었어요. [확인 대기]에서 적어 주세요',
};
/** 지금 말할 의심들. 모델을 손으로 골랐거나(hand) 입고가를 채웠으면 그것의 의심은 빼요. */
const doubtsOf = (row, hand) => whysOf(row).filter(d => !(hand && ['above', 'plus'].includes(d)) && !(d === 'costs' && row.cost !== null));

/** 상품 바코드와 글이 서로 다른 모델이라 서버가 모델을 비워 둔 줄이면, 그 바코드의 모델. 아니면 null. 폰클 이름만 모르는 폰은 후보가 모두 같은 폰이라 아니에요. */
function boxModel(row) {
  const { box, candidates } = (row.look === 'ok' && row.seen) || {};
  if (!box || box.gtin !== row.gtin || !row.name || speltAs(row.name, box.model)) return null;
  const phone = m => modelKey(`${m.pet_name || (/\((.+)\)/.exec(m.model_name) || [])[1] || m.model_name} ${capacityOf(m)} ${m.colour}`);
  return candidates.some(m => phone(m) !== phone(box.model)) ? box.model : null;
}
/** 상품 바코드 때문에 이 줄의 모델(m, 없으면 null)이 비었거나 틀릴 수 있다는 노란 글들. */
const pairNotes = (list, row, m) => [
  !m && boxModel(row) && `${row.paired ? '상자에서 찍은 ' : ''}상품 바코드는 ${modelLine(boxModel(row))}${iga(modelLine(boxModel(row))) === '이' ? '이에요' : '예요'}. 글과 다르니 상자를 보고 모델을 골라 주세요`,
  fromBox(row) && row.next && row.next.gtin && row.next.gtin !== row.gtin && !tells(row, 'gtin') && '새로 붙인 글의 상품 바코드가 상자에서 찍은 것과 달라요. 상자를 봐 주세요',
  row.unlike && m && m.from === 'group' && '상자에서 찍은 상품 바코드로 고른 모델이라 새 글과 달라요. 상자를 봐 주세요',
  unpaired(list, row) && (m ? '상품 바코드 짝을 모르겠어요. 모델이 맞나요?' : '어느 상자의 상품 바코드인지 몰라요. 모델을 골라 주세요'),
  row.share && !byHand(m) && '상품 바코드 하나로 함께 정한 모델이에요',
].filter(Boolean);

/** 새로 붙인 글이 다르게 적은 것들 [[칸 이름, 값의 글]]. */
const newCells = (list, row, env) => changedOf(list, row).map(k => [CHANGED[k], ({ supplier: supplierName, place: placeName, cost: (_, v) => fmtWon(v) }[k] || ((_, v) => v))(env, row.next[k])]);
const newWords = (list, row, env) => newCells(list, row, env).map(x => x.join(' '));
/** 그 줄이 목록에서 없어질 때 남길 말들: 끝내 안 바꾼 값과, 어느 색인지 몰랐던 색. */
const newLost = (list, row, env) => [...newCells(list, row, env), ...(row.next && row.next.hue ? [['색', row.next.hue]] : [])].map(([k, v]) => `${k}(새로 붙인 글은 ${v})`);
/** 새로 붙인 글에 색이 적혔는데 어느 색으로 고친 것인지 모른다는 글. 모델이 벌써 붙은 확인 대기의 폰은 여기서 모델을 못 골라요. */
const hueWords = row => `새로 붙인 글: ${row.next.hue}. 색이 바뀐 것이면 ${thereOf(row) && !lacks(row, 'model') ? '묶음에서' : '모델을 눌러'} 고쳐 주세요`;

/** 한 줄의 알림 [{tone: 'bad' | 'warn' | 'info', text}]. of는 carriersOf가 준 것이에요. */
export function notesOf(list, row, env, of = carriersOf(list, env)) {
  const send = row.send && list.sends.find(s => s.batch_id === row.send);
  if (send) return [send.state === 'unsure' ? { tone: 'bad', text: '답을 못 받았어요' } : { tone: 'info', text: '넣는 중이에요' }];
  if (!canSend(row)) return [{ tone: 'bad', text: row.seen.message || '넣을 수 없는 번호예요' }, ...fillNotes(list, row, env, of)];
  const warn = [];
  const info = [];
  if (row.seen && row.seen.message) warn.push(row.seen.message);
  const m = modelOf(list, row);
  if (row.look === 'wait') info.push('보는 중이에요');
  if (row.look === 'fail') warn.push(m ? '이미 있는 번호인지 못 봤어요' : '모델을 못 찾아봤어요');
  const hand = byHand(m);
  const kind = kindOf(choiceModel(m));
  const other = row.brand === 'apple' ? 'samsung' : 'apple';
  if (row.unpinned && !m) warn.push(`고정한 모델은 ${KIND_TEXT[other][0]}에 붙이고 있어서 안 붙였어요. 모델을 골라 주세요`);
  // 고른 모델은 아래 oddPick이 견줘요. 서버가 모델을 비워 둔 까닭은 고르기 전에만 보여요: 고정한 모델의 기종이 맞으면 다 된 일이에요
  const apart = hand ? '' : otherSeries(row, m) ?? (row.seen && row.seen.code_warn);
  if (apart) warn.push(apart);
  if (m && (m.from === 'auto' ? row.seen.kind_warn : kind === other)) warn.push(`번호는 ${KIND_TEXT[row.brand][0]}인데 모델은 ${KIND_TEXT[other][1]}`);
  // 위 줄의 모델을 끝내 못 읽었으면 '그 모델로 봤다'가 아니라 골라 달라고 해요
  const lost = d => d === 'above' && !m && !row.name;
  for (const d of doubtsOf(row, hand)) warn.push(lost(d) ? '위 줄의 모델을 못 읽었어요. 모델을 골라 주세요' : DOUBT_TEXT[d] || '한 번 더 봐 주세요');
  warn.push(...pairNotes(list, row, m));
  const odd = oddPick(list, row);
  if (odd) warn.push(odd);
  const strange = oddCarrier(list, row, env, of);
  if (strange) warn.push(strange);
  const next = newWords(list, row, env);
  if (next.length) warn.push(`새로 붙인 글: ${next.join(' · ')}`);
  if (row.next && row.next.hue) warn.push(hueWords(row));
  if (row.defect) info.push('불량');
  if (row.note) info.push(`비고: ${row.note}`);
  if (row.cost !== null && env.role !== 'staff') info.push(`입고가 ${fmtWon(row.cost)}`);
  if (m && m.from === 'auto' && row.seen.how === 'supplier') info.push('이 거래처에서 늘 들어오던 이름이에요');
  if (!m && row.look === 'ok' && row.seen.suggest) info.push(`모델 표에 아직 없어요: ${modelLine(row.seen.suggest)}`);
  return [...warn.map(text => ({ tone: 'warn', text })), ...info.map(text => ({ tone: 'info', text }))];
}

/**
 * 사람이 봐야 하는 것들 [out: 못 넣는 번호 · model: 모델을 모르는 번호 · carrier: 지금 통신사(바뀌면 새것으로 나오게 늘 들어요) · warn: 노란 글, 줄,
 * 글]. 보는 중인 줄의 모델은 아직 몰라요.
 */
export function alarms(list, env) {
  const of = carriersOf(list, env);
  return loose(list).flatMap(r => {
    const can = canSend(r);
    const said = notesOf(list, r, env, of).filter(n => (can ? n.tone !== 'info' : n.tone === 'bad')).map(n => [can ? 'warn' : 'out', r.id, n.text]);
    if (can) said.push(['carrier', r.id, of(r).carrier]);
    return can && r.look === 'ok' && !modelOf(list, r) ? [...said, ['model', r.id, '']] : said;
  });
}

/**
 * [입고 완료]에서(all을 주면 그 폰들 가운데) 물을 폰들: 원래 글을 봐야 하는 것(ask) 가운데 아직 답을 못 들은 것. 보여 주기만 한 것은 답이 아니에요:
 * 답하기 전에 더 찍거나 붙이면 그 말이 없어져요. cancel: 모두 그 폰의 줄이나 비고에 그런 말이 있는지.
 */
export function takeDoubted(list, all = live(list)) {
  // 모델만 묻는 것은 사람이 모델을 골랐으면 풀렸어요
  const rows = all.filter(r => r.doubt.includes('ask') && !r.queried && (whysOf(r).includes('ask') || !byHand(modelOf(list, r))));
  return { ids: rows.map(r => r.id), cancel: rows.every(r => r.said) };
}
/** 물은 폰들의 답을 들었어요(queried). 답한 것은 다시 안 물어요. */
export function answered(list, ids) {
  for (const row of list.rows) if (ids.includes(row.id)) row.queried = true;
}

/** 사람이 정한 것들의 표: 달라졌으면 그사이 목록을 바꿨어요. 서버의 답으로 바뀌는 칸과, 보이는 거래처가 맞다고 한 답 · 잊은 뒤 두기만 한 모델은 안 들어 있어요. */
export const madeUp = list => JSON.stringify([{ ...list.head, supplierSure: null }, list.papers, list.picks, list.pin, loose(list).map(r => [r.id, { ...cellsOf(r), supplier: settled(r.supplier) }, r.pick && !r.pick.kept ? r.pick : null])]);

/** 대수: 모두 · 넣을 것 · 보는 중 · 보낸 것과, 빼는 번호의 글. */
export function tally(list) {
  const rows = loose(list);
  const ok = rows.filter(canSend).length;
  const out = rows.filter(r => !canSend(r)).map(r => (r.seen.verdict === 'invalid' ? 'invalid' : r.seen.state || 'stock'));
  const say = (n, why) => (n ? [ok ? `${n}대는 빼고 넣어요 · ${why}` : `${n}대는 ${why}`] : []);
  return {
    all: list.rows.length, send: ok, wait: rows.filter(r => r.look === 'wait').length, locked: list.rows.length - rows.length,
    outText: Object.keys(OUT_TEXT).flatMap(k => say(out.filter(x => x === k).length, OUT_TEXT[k])).join(' / '),
  };
}

// ───────── 넣기(3-7) ─────────

/** 넣을 번호를 거래처와 매장마다, 많으면 MAX_UNITS대씩 나눠요(처음 나온 차례). 이미 보낸 줄 · 막힌 번호는 빼요. lost: 칸에 못 담아서 빠지는 운송장들. */
export function batchesOf(list, env) {
  const cut = b => Array.from({ length: Math.ceil(b.rows.length / MAX_UNITS) }, (_, i) => ({ ...b, rows: b.rows.slice(i * MAX_UNITS, (i + 1) * MAX_UNITS) }));
  const groups = groupsOf(list, env), { of, more } = tracksNow(list);
  return groups.flatMap(cut).map(b => {
    // 묶음이 하나면 칸에 적힌 그대로 보내요. 칸에 안 보이는 것은 묶음마다 보여 줄 때만 넣고, 아니면 빠진다고 말해요
    const [own, rest] = [of(b.rows), more(b.rows)], [tracking, lost] = fit(groups.length > 1 ? [...own, ...rest] : own);
    return { ...b, count: b.rows.length, tracking, lost: groups.length > 1 ? lost : [...lost, ...rest] };
  });
}

/** [입고 완료] 전에 비어 있는 칸 {at, text}. 다 찼으면 null. */
export function lacking(list, env) {
  const rows = live(list);
  const { length: there } = rows.length ? [] : fillsOf(list, env).puts;
  if (!rows.length) return { at: 'text', text: there ? `넣을 새 번호가 없어요. 확인 대기에 있는 폰은 [확인 대기 ${there}대에 넣기]를 눌러 주세요` : '넣을 번호가 없어요' };
  const of = carriersOf(list, env);
  const empty = field => rows.some(r => EMPTY[field](list, r, env, of));
  if (empty('supplier')) return { at: 'supplier', text: '거래처를 골라 주세요' };
  // 보는 중인 번호의 통신사는 모델을 알면 채워질 수 있어요
  const open = rows.filter(r => r.look !== 'wait' && EMPTY.carrier(list, r, env, of));
  const heard = uniq(open.flatMap(r => r.heard || []));
  if (open.length) return { at: 'carrier', text: `${heard.length ? `${heardText(heard)}. ` : ''}${PICK_CARRIER}` };
  const staff = env.role === 'staff';
  // 직원의 근무 매장은 서버가 정해요. 출근 전 · 못 물음은 서버의 답에 맡기고, 매장 짝이 없을 때만 고르게 해요
  // [매장이 달라요]만 누르고 안 골랐으면 오늘 매장으로 말없이 보내지 않아요
  if (staff ? list.head.place === null && (env.other || (env.work && env.work.unmapped)) : empty('place')) return { at: 'place', text: '매장을 골라 주세요' };
  if (staff && list.head.place !== null && !clean(list.head.reason, TEXT_MAX)) return { at: 'reason', text: '매장이 다른 사유를 적어 주세요' };
  return null;
}

function unitBody(list, row, env, { carrier, by }) {
  const m = modelOf(list, row);
  const fresh = m && m.new_model && env.role !== 'staff' ? m.new_model : null;
  return {
    brand: row.brand, number: row.number, via: row.via, raw: row.raw, format: row.format, gtin: row.gtin, gtin_doubt: row.gtin_doubt || Boolean(m && m.forgot && m.forgot.kind === 'gtin'),
    code: row.code, code_one_colour: row.code_one_colour, name: row.name || null,
    model_id: m && m.model ? m.model.model_id : null, picked: Boolean(m && m.from === 'group' && m.bind && !oddPick(list, row)), new_model: fresh,
    // 저절로 붙은 폰클 이름은 [확인] 전에 거래처를 바로잡으면 따라가고, 사람이 고른 것은 그대로예요
    ...(m && m.from !== 'auto' ? { by_hand: true } : {}),
    carrier, ...(['model', 'guess'].includes(by) ? { carrier_guess: true } : {}), defect: row.defect, note: row.note || null, ...(env.role === 'staff' ? {} : { cost: row.cost }),
  };
}

/**
 * 넣을 묶음들을 만들어 줄을 잠가요. 몸은 여기서 굳어서, 답을 못 받아 다시 보낼 때도 처음 보낸 그대로예요. 모델 · 거래처 · 통신사 · 매장과 손으로
 * 적은 운송장 번호는 줄에도 적어요: 답을 기다리는 동안 다음 택배로 위 줄이 바뀌어도, 안 들어가서 돌아온 번호가 그것을 따라가지 않게요.
 * 직원의 매장은 위 줄 하나뿐이라 적지 않아요(그동안 화면이 못 바꾸게 해요). 비고는 안 들어가면 돌려놔요(releaseSend).
 */
export function startSends(list, env, uuid) {
  const staff = env.role === 'staff';
  const { trackingHand, note } = list.head;
  const { scans } = list, hand = tracksNow(list);
  // 줄을 잠그기 전에 모두 봐 둬요: 잠긴 줄은 다른 줄의 통신사를 짐작할 때 안 봐요
  const took = new Map(live(list).map((of => r => [r, of(r)])(carriersOf(list, env))));
  const made = batchesOf(list, env).map(b => {
    const batch_id = uuid();
    const send = {
      batch_id, state: 'new', tries: 0, note, scans, count: b.count, supplierName: b.supplierName, placeName: b.placeName, ids: b.rows.map(r => r.id),
      body: {
        batch_id, supplier_id: (b.supplier && b.supplier.id) || null, supplier_name: b.supplier && !b.supplier.id ? clean(b.supplier.name, SUPPLIER_MAX) : null,
        receive_method: list.head.method, tracking_no: b.tracking || null, note: clean(note, TEXT_MAX) || null,
        place_id: staff ? list.head.place : b.place, place_reason: staff && list.head.place !== null ? clean(list.head.reason, TEXT_MAX) : null,
        rebind: staff ? [] : rebindOf(list, b.rows), units: b.rows.map(r => unitBody(list, r, env, took.get(r))),
      },
    };
    for (const r of b.rows) {
      const { carrier, by } = took.get(r);
      Object.assign(r, { send: batch_id, sent: modelOf(list, r), supplier: b.supplier, carrier, auto: !['row', 'head'].includes(by) });
      if (!staff) r.place = b.place;
      if (trackingHand) r.tracking = ownText(hand, r);
    }
    return send;
  });
  list.sends.push(...made);
  if (!made.length) return made;
  if (trackingHand) list.papers = papersOf(list, hand);
  Object.assign(list.head, { tracking: '', trackingHand: false, note: '' });
  dropPapers(list, list.rows.filter(r => r.send));
  list.scans = carry(list);
  stamp(list);
  return made;
}

const sendOf = (list, id) => list.sends.find(s => s.batch_id === id) || {};
export function goSend(list, id) {
  const s = sendOf(list, id);
  Object.assign(s, { state: 'going', tries: (s.tries || 0) + 1 });
}
export function doubtSend(list, id) {
  sendOf(list, id).state = 'unsure';
}

/** 안 들어간 것이 확실한 묶음: 줄을 풀어요. 다음에는 새 batch_id로 보내요. */
export function releaseSend(list, id) {
  const { note, scans } = sendOf(list, id);
  const was = list.was || {};
  if (note && !list.head.note) list.head.note = was.note = note;
  // 그사이 더 찍지 않았으면 찍은 차례도 보내기 전으로요
  if (scans && was.scans === JSON.stringify(list.scans)) {
    list.scans = scans;
    was.scans = JSON.stringify(scans);
  }
  list.sends = list.sends.filter(s => s.batch_id !== id);
  for (const row of list.rows.filter(r => r.send === id)) {
    const { sent, auto, late } = row;
    Object.assign(row, { send: null, sent: null, auto: false, ...late, late: null });
    if (late && READ_CELLS.some(k => k in late)) lookAgain(row);
    // 저절로 채운 통신사는 다시 저절로예요: 줄에 굳으면 거래처를 고쳐도 안 따라가요. 그사이 다음 것의 통신사를 골랐으면 그것이 되지 않게 보낼 때 것으로 둬요
    if (auto && !list.head.carrier) row.carrier = '';
    const now = modelOf(list, row);
    // 기다리는 동안 비우거나 같은 글의 모델을 다시 골랐으면, 보낼 때의 모델을 이 번호에 적어 둬요. 고정한 것은 짐작이라 서버가 알아낸 것에 져요
    if (sent && sent.from !== 'pin' && [sent, now].some(m => m && m.from === 'group') && !same(choiceModel(sent), choiceModel(now))) row.pick = sent;
  }
}

/** 답을 끝내 못 받은 묶음을 목록으로 돌려놔요. 들어갔던 번호면 다시 물을 때(또는 넣을 때) 서버가 막아서, 두 번 들어가지 않아요. */
export function giveBack(list, id) {
  const { ids = [] } = sendOf(list, id);
  releaseSend(list, id);
  for (const row of list.rows) if (ids.includes(row.id)) lookAgain(row);
}

/**
 * 서버가 안 받은 묶음: 줄을 풀고, 막혔다고 한 번호는 빼는 번호로 바꿔요. 그사이 매장이 올려서 확인 대기에 있는 폰은 개통실 · 관리자면 다시 물어요: 무엇이
 * 비었는지 알아야 넣을 수 있어요(3-11).
 */
export function refuseSend(list, id, e, env = {}) {
  const ids = sendOf(list, id).ids || [];
  releaseSend(list, id);
  const verdict = { batch_blocked: 'blocked', bad_number: 'invalid' }[e && e.code];
  for (const u of (verdict && Array.isArray(e.units) && e.units) || []) {
    const row = list.rows.find(r => ids.includes(r.id) && r.brand === u.brand && r.number === u.number);
    if (!row) continue;
    const base = row.seen || { group: null, model: null, how: null, candidates: [], suggest: null, kind_warn: false };
    Object.assign(row, { look: 'ok', ask: 0, seen: { ...base, verdict: OUT.has(u.verdict) ? u.verdict : verdict, state: stateOf(u), message: u.message || OUT_TEXT[verdict === 'invalid' ? 'invalid' : 'stock'] } });
    if (tellsThere(env, row)) lookAgain(row);
  }
}

/**
 * 들어간 묶음: 그 줄만 목록에서 빼요. 다 비었으면 다음 묶음을 받을 수 있게 이번 것(운송장 · 비고 · 고른 것)을 비워요. 답하지 않고 넣어서 빈 채로 들어간 입고가와, 넣는 사이에
 * 붙인 고친 글(late)은 알림으로 남겨요.
 */
export function doneSend(list, id, env = {}) {
  const gone = list.rows.filter(r => r.send === id).map(r => [id, r]);
  noteAside(list, gone, env, true, r => (unpaid(list, r) && !(r.late && ('next' in r.late || 'cost' in r.late)) ? newLost(list, r, env) : []), '새로 붙인 글의 입고가는 안 넣었어요');
  noteAside(list, gone, env, true, r => lateLost(list, r, env), '넣는 사이에 붙인 글의 값은 안 들어갔어요');
  list.sends = list.sends.filter(s => s.batch_id !== id);
  list.rows = list.rows.filter(r => r.send !== id);
  if (!list.rows.length) rest(list, list.was); else ended(list, env);
}

/**
 * 넣은 뒤에 새로 넣을 수 없는 줄(이미 확인 대기 · 재고에 있는 폰 등)만 남았으면(하나도 안 남았어도) 이번 것은 끝났어요. 그 줄을 언제 치우든, 위 칸의 매장 · 통신사와
 * [이번만] 고른 모델이 다음 것에 말없이 이어지면 안 돼요. 남은 폰의 것은 그 줄에 적어 둬요. 고쳐서 같은 묶음에 넣을 번호(번호 규칙에 안 맞는 것)가 있으면 아직이에요.
 * 막혔던 줄을 다시 묻는 중이어도 안 기다려요: 그사이 반려돼서 새 번호가 되면 그 줄에 적어 둔 거래처 · 매장으로 들어가요. 답을 기다리는 사이에 붙인 다음 거래처의 폰(isNext)도
 * 안 기다려요. 안 넣고 비운 위 칸(leaveHead)의 이름을 돌려줘요.
 */
export function ended(list, env = {}) {
  const { was, rows, picks } = list;
  if (!was || rows.some(r => r.send || ((canSend(r) || r.seen.verdict === 'invalid') && !isNext(list, r, env)))) return '';
  const top = leaveHead(list);
  for (const r of rows) {
    const { from, bind, held, ...choice } = modelOf(list, r) || {};
    const key = held ? r.held : groupOf(r);
    // 앞의 것에서 [이번만] 고른 모델은 다음 것의 폰에 안 붙어요
    if (from === 'group' && !bind && !(isNext(list, r, env) && same(picks[key], (was.picks || {})[key]))) r.pick = choice;
    if (lacks(r, 'carrier') && !r.carrier) r.carrier = headCarrier(list, r);
    for (const k of r.id <= was.seq ? ['supplier', 'place'] : []) if (was[`${k}Sure`]) r[k] ??= was[k];
  }
  const mine = new Set(rows.flatMap(r => [groupOf(r), r.held]));
  const rebind = list.rebind.filter(g => mine.has(g));
  rest(list, was);
  Object.assign(list, { rebind, picks: Object.fromEntries(Object.entries(picks).filter(([g, m]) => m.bind && mine.has(g))) });
  return top;
}

/**
 * 다 넣고 재고에 있던 번호만 남았으면 목록에서 치워요(다음 것을 바로 붙이게). 번호 규칙에 안 맞는 것과, 넣을 것이 있거나 있는지 묻는 중이거나 글과
 * 다르다고 한 확인 대기의 폰은 남겨요. 치운 번호와 서버가 말한 까닭들을 돌려줘요.
 */
export function sweep(list, env = {}) {
  if (list.rows.some(r => r.send || canSend(r))) return [];
  const of = carriersOf(list, env);
  const stay = r => r.seen.verdict === 'invalid' || (r.look === 'wait' && tellsThere(env, r)) || differs(list, r, env) || Boolean(fillOf(list, r, of)) || Boolean(thereOf(r) && r.next && (r.next.hue || changedOf(list, r).length));
  const gone = list.rows.filter(r => !stay(r));
  list.rows = list.rows.filter(r => !gone.includes(r));
  // 치운 확인 대기의 폰에 글의 불량 · 비고가 있으면 번호를 남겨요: 안 그러면 그대로 [확인]해요
  noteAside(list, gone.filter(thereOf).map(r => [thereOf(r).batch_id, r]), env, false);
  dropPapers(list, gone);
  ended(list, env);
  return gone.map(r => ({ number: r.number, why: r.seen.message || OUT_TEXT.stock }));
}

/** 글이나 사람이 정한 이 줄의 거래처. 없으면(지난번 것뿐이면) null이에요. */
const ownSaid = ({ head }, { supplier }) => (supplier && !supplier.guess ? supplier : head.supplierSure ? head.supplier : null);
/**
 * 보낼 때의 위 줄과 상품 바코드 차례. 이 뒤에 바뀐 것은 답을 기다리는 사이 다음 것으로 고르거나 적거나 찍은 것이에요. whose · picks: 그때 있던 폰들의 거래처와
 * 묶어서 고른 모델이에요(isNext).
 */
function stamp(list) {
  const whose = uniq(list.rows.map(r => ownSaid(list, r) || supplierOf(list, r)).filter(Boolean).map(x => JSON.stringify(x))).map(x => JSON.parse(x));
  list.was = { ...list.head, scans: JSON.stringify(list.scans), seq: list.seq, whose, picks: { ...list.picks } };
}
/**
 * 답을 기다리는 사이에 붙인 다음 것의 줄인지: 보낸 뒤에 왔고 거래처가 보낸 것과 달라요. 거래처가 같거나 안 정해졌으면 이번 것의 나머지예요. 카톡을 보낸 사람이
 * 고른 거래처와 달라서 묻고 있으면 보낸 사람의 것으로 봐요: 다른 거래처의 글이에요.
 */
function isNext(list, row, env) {
  const { seq, whose = [] } = list.was;
  const at = row.next && row.next.sender ? row.next.supplier : ownSaid(list, row);
  const key = s => ownSupplier(env, s).key;
  return row.id > seq && Boolean(at) && whose.length > 0 && !whose.some(s => key(s) === key(at));
}

/** 이번 것을 비워요. was를 주면 그 뒤에 바뀐 것은 다음 것이라 그대로 둬요. */
function rest(list, was = null) {
  const { head } = list;
  const mine = key => !was || same(head[key], was[key]);
  if (mine('supplier')) Object.assign(head, { supplier: head.supplier && head.supplier.id ? head.supplier : null, supplierSure: false, supplierHand: false });
  if (mine('place')) Object.assign(head, { place: null, placeSure: false });
  if (mine('tracking')) Object.assign(head, { tracking: '', trackingHand: false });
  for (const key of ['carrier', 'note', 'reason']) if (mine(key)) head[key] = '';
  if (!was) Object.assign(list, { scans: [], way: null, papers: [] });
  else if (was.scans === JSON.stringify(list.scans)) list.scans = carry(list);
  // 못 읽은 채 남은 줄은 이번 것이에요: 고치면 이번 거래처 · 통신사 · 매장으로 가게 적어 둬요
  for (const b of was ? badLines(list).filter(x => x.id <= was.seq && !x.kept) : []) {
    b.supplier ??= was.supplierSure || !was.supplier ? was.supplier : { ...was.supplier, guess: true };
    b.place ??= was.place;
    Object.assign(b, { carrier: b.carrier || was.carrier, kept: true });
  }
  Object.assign(list, { picks: {}, rebind: [], tips: was ? list.tips.filter(t => t.stay || t.batch || t.id > was.seq) : [], was: null });
}

/**
 * 이 PC의 이 사람이 다음에 처음 값으로 볼 것(보낸 묶음에서). '모름'은 기억하지 않아요. 새 거래처는 아직 번호가 없어서 이름으로 기억해요.
 * guess: 통신사를 짐작한 채 넣었어요. 아무도 안 본 짐작이라, 다음 묶음에서 사람이 정한 것처럼 굳으면 안 돼요.
 */
export function lastOf(send) {
  const { batch_id, supplier_id, supplier_name, receive_method, units } = send.body;
  const carriers = uniq(units.map(u => u.carrier));
  return { batch_id, supplier_id, ...(supplier_id ? {} : { supplier_name }), carrier: carriers.length === 1 && carriers[0] !== 'unknown' ? carriers[0] : null, ...(units.some(u => u.carrier_guess) ? { guess: true } : {}), method: receive_method };
}

/**
 * 지난번에 넣은 묶음(last)의 지금(now, 3-4)을 따라가요: 개통실이 고쳤거나 반려했거나(null) 그 뒤에 같은 거래처로 새로 확인된 것이 있어요. 그것으로
 * 보이던 줄도 따라가요. whose: 그 통신사가 어느 거래처의 것인지(개통실이 고칠 수 있어요). 바뀐 것이 없으면 last 그대로예요.
 */
export function lastNow(list, last, now) {
  const { supplier_id, carrier = null, guess = false } = now || {};
  const next = { ...last, whose: supplier_id || last.whose, carrier, guess };
  const [was, to] = [last, next].map(x => lastTime({ last: x }));
  if (same(was, to)) return last;
  for (const r of loose(list)) if (same({ guess: r.guess, guessAt: r.guessAt }, was)) Object.assign(r, to);
  return next;
}

/**
 * 답을 알 수 없는 실패인지: 들어갔을 수 있어서 같은 batch_id로 같은 몸을 다시 보내야 해요. tries는 앞서 답을 못 받은 횟수예요.
 * 앞서 답을 못 받은 것을 다시 보낼 때는, 서버가 그 batch_id를 찾아본 뒤의 거절(400 · 409 …)만 '안 들어갔다'고 믿어요.
 */
export function unsureError(e, tries) {
  const status = Number(e && e.status) || 0;
  if (tries > 0) return !(status >= 400 && status < 500) || [401, 403, 408, 429].includes(status);
  if (status === 503) return !['attendance_down', 'moving', 'not_active', 'clock_wrong'].includes(e.code);
  return !(status >= 400 && status < 500);
}

// ───────── 이미 확인 대기에 있는 폰에 넣기(3-11) ─────────

/** 물으면 서버가 그 폰의 빈 칸까지 말해 줄 줄인지. */
const tellsThere = (env, { seen }) => Boolean(env.role) && env.role !== 'staff' && seen.state === 'pending';

/** 글과 다르게 그 폰에 벌써 적힌 통신사. 없으면 ''. 있는 값은 안 바꾸니 사람이 묶음에서 봐야 해요. */
function otherCarrier(row) {
  const { carrier } = thereOf(row) || {};
  return carrier && row.carrier && !['unknown', carrier].includes(row.carrier) ? carrier : '';
}
/** 글과 다르게 그 폰에 벌써 적힌 입고가. 없으면 null. */
function otherCost(row) {
  const { cost = null } = thereOf(row) || {};
  return cost !== null && row.cost !== null && row.cost !== cost ? cost : null;
}
/** 글이나 사람이 정한 거래처(목록에 있는 것만)가 그 폰의 묶음과 다르면 그 거래처, 아니면 null. 지난번 것이라 보이는 거래처는 짐작이라 아니에요. */
function otherSupplier(list, row, env) {
  const { supplier_id: id } = thereOf(row) || {};
  const own = row.supplier ? !row.supplier.guess && row.supplier : list.head.supplierSure && list.head.supplier;
  const said = own ? (env.suppliers || []).find(s => s.supplier_id === ownSupplier(env, own).supplier_id) : null;
  return id && said && said.supplier_id !== id ? said : null;
}
/** 글이 그 폰에 있는 것과 다르다고 말해 둔 줄인지. */
const differs = (list, row, env) => Boolean(thereOf(row) && (thereOf(row).warn || otherCarrier(row) || otherCost(row) !== null || otherSupplier(list, row, env)));
/** 채울 빈칸도, 글과 다르거나 묶음에서 따로 적을 것도 없는 확인 대기의 폰인지: 그대로 [확인]하면 돼요. */
export const isFull = (list, row, env) => Boolean(thereOf(row)) && !thereOf(row).left.length && !aside(row).length && !differs(list, row, env);

/** 여기서 못 넣어서 사람이 묶음에서 볼 것들. */
const aside = row => [row.defect && '불량', row.note && `비고(${row.note})`, row.tracking && `운송장(${row.tracking})`].filter(Boolean);

/**
 * 그 폰의 빈 칸에 넣을 것 {model | new_model, carrier, cost}(넣을 칸만). 글에 모델 말이 있는데 어느 모델인지 모르면 {ask: true}예요: 골라야 넣어요(먼저
 * 넣으면 글이 목록에서 없어져서 이름을 또 붙여야 해요). 넣을 것이 없으면 null이에요.
 */
export function fillOf(list, row, of) {
  if (row.look !== 'ok') return null;
  const named = lacks(row, 'model') ? modelOf(list, row) : null;
  const m = named && modelLine(choiceModel(named)) !== row.clash ? named : null;
  if (lacks(row, 'model') && !m && (named || groupOf(row) || row.name)) return { ask: true };
  const carrier = lacks(row, 'carrier') ? of(row).carrier : '';
  const put = {
    ...(m ? (m.model ? { model: m.model } : { new_model: m.new_model }) : {}),
    ...(carrier && carrier !== 'unknown' ? { carrier } : {}),
    ...(lacks(row, 'cost') && row.cost !== null ? { cost: row.cost } : {}),
  };
  return Object.keys(put).length ? put : null;
}

/** 이것(put)을 넣어도 그 폰에 비어 있을 칸들. [모름]으로 고른 통신사는 사람이 정한 것이라 아니에요. */
const stillBlank = (row, put, of) => [['model', put.model || put.new_model], ['carrier', of(row).carrier], ['cost', put.cost !== undefined]].filter(([cell, has]) => lacks(row, cell) && !has).map(([cell]) => cell);
const CELL_TEXT = { model: '모델 이름', carrier: '통신사', cost: '입고가' };
/** 칸마다 몇 대인지(cells: 폰마다의 칸들). */
const perCell = cells => Object.fromEntries(Object.keys(CELL_TEXT).map(k => [k, cells.filter(list => list.includes(k)).length]));

/**
 * 지금 넣을 것 {puts: [줄, 넣을 칸들]들, asks: 모델을 골라야 넣는 대수, model · carrier · cost: 그 칸을 넣을 대수, head: 그 통신사 가운데 위에서 고른 것
 * {carrier, n}, blank: 넣어도 빈 채일 칸마다의 대수, places · batches: 그 폰들의 매장 이름과 묶음}.
 */
export function fillsOf(list, env = {}) {
  const of = carriersOf(list, env);
  const all = loose(list).map(row => [row, fillOf(list, row, of)]).filter(([, put]) => put);
  const puts = all.filter(([, put]) => !put.ask);
  const n = has => puts.filter(([, put]) => has(put)).length;
  const at = key => uniq(all.map(([row]) => thereOf(row)[key]).filter(Boolean));
  const top = puts.filter(([row, put]) => put.carrier && of(row).by === 'head');
  return {
    puts, asks: all.length - puts.length, model: n(p => p.model || p.new_model), carrier: n(p => p.carrier), cost: n(p => p.cost !== undefined),
    head: top.length ? { carrier: list.head.carrier, n: top.length } : null, blank: perCell(puts.map(([row, put]) => stillBlank(row, put, of))), places: at('place'), batches: at('batch_id'),
  };
}

/** 칸마다의 대수 → '모델 이름 2 · 입고가 3'. 0대인 칸은 빼요. */
const cellsText = n => Object.keys(CELL_TEXT).filter(k => n[k]).map(k => `${CELL_TEXT[k]} ${n[k]}`).join(' · ');
/** 숫자로 끝난 말 뒤의 토씨: 이 · 사 · 오 · 구는 받침이 없어요. */
const numJosa = (text, open, shut) => `${text}${/[2459]$/.test(text) ? open : shut}`;

/** 빈 채로 남는 칸들(칸마다의 대수)의 말. done: 넣은 뒤인지. 없으면 ''. */
export function blankText(n, done = false) {
  const cells = cellsText(n);
  const how = n.carrier && !done ? '통신사는 위에서 고르면 같이 넣어요' : '묶음에서 적어 주세요';
  return cells && `${numJosa(cells, '는', '은')} 글에 없거나 확실하지 않아서 ${done ? '비어 있어요' : '못 넣어요'}. ${how}`;
}

/** 상자에 적을 말 {text, blank: 못 넣는 칸, more: 덧붙일 한 줄}. */
export function fillText({ puts, asks, model, carrier, cost, head, blank: lost, places }) {
  const said = cellsText({ model, carrier: carrier - (head ? head.n : 0), cost });
  const top = head && `위에서 고른 통신사 ${head.carrier}(${head.n}대)를`;
  const what = [said && `글에 적힌 ${top ? numJosa(said, '와', '과') : numJosa(said, '를', '을')}`, top].filter(Boolean).join(' ');
  return {
    text: [`이미 확인 대기에 있는 폰 ${puts.length + asks}대예요${places.length ? `(${places.join(' · ')})` : ''}.`, what && `${what} 그 폰에 넣을까요?`].filter(Boolean).join(' '),
    blank: blankText(lost),
    more: asks ? `${puts.length ? `${asks}대는 ` : ''}모델을 골라 주시면 그 폰도 넣어요` : '',
  };
}

/** 확인 대기에 있는 폰의 줄에 더할 글: 글이 다른 폰이라고 하는 까닭이나, 넣기 전에 볼 것과 넣을 것. */
function fillNotes(list, row, env, of) {
  const at = thereOf(row);
  if (!at || row.look !== 'ok') return [];
  const next = newWords(list, row, env);
  const fresh = next.length > 0 && `새로 붙인 글: ${next.join(' · ')}`;
  const hue = row.next && row.next.hue && hueWords(row);
  if (at.warn) return [at.warn, fresh, hue].filter(Boolean).map(text => ({ tone: 'warn', text }));
  const put = fillOf(list, row, of);
  const m = lacks(row, 'model') ? modelOf(list, row) : null;
  const other = row.brand === 'apple' ? 'samsung' : 'apple';
  const has = otherCarrier(row);
  const paid = otherCost(row);
  const shop = otherSupplier(list, row, env);
  const whose = shop && supplierName(env, { id: at.supplier_id });
  const rest = aside(row);
  // 글에 여러 개라 안 넣은 입고가는 글에 없는 것이 아니에요
  const unsaid = k => k !== 'cost' || !(row.doubt || []).includes('costs');
  const empty = put ? '' : stillBlank(row, {}, of).filter(unsaid).map(k => CELL_TEXT[k]).join(' · ');
  const warn = [
    kindOf(choiceModel(m)) === other && `번호는 ${KIND_TEXT[row.brand][0]}인데 모델은 ${KIND_TEXT[other][1]}`,
    m && modelLine(choiceModel(m)) === row.clash && '그 폰의 상자 바코드나 번호가 이 모델이 아니라고 해요. 모델을 다시 골라 주세요',
    ...doubtsOf(row, byHand(m)).filter(d => (d === 'costs' ? lacks(row, 'cost') : put && (d === 'plus' ? lacks(row, 'model') : ['above', 'ask'].includes(d)))).map(d => DOUBT_TEXT[d]),
    ...(lacks(row, 'model') ? pairNotes(list, row, m) : []),
    m && oddPick(list, row),
    // 위 칸의 거래처와 다른 묶음이면 '이 거래처'가 어느 것인지 몰라요
    lacks(row, 'carrier') && (whose ? oddCarrier(list, row, env, of).replace(/^이 거래처/, whose) : oddCarrier(list, row, env, of)),
    shop && `그 묶음의 거래처는 ${whose || '다른 곳'}${whose && iga(whose) === '이' || !whose ? '이에요' : '예요'}. 여기 적힌 거래처(${shop.name})와 다르니 묶음에서 봐 주세요`,
    has && `그 폰의 통신사는 ${has}${iga(has) === '이' ? '이에요' : '예요'}. 글과 다르니 묶음에서 봐 주세요`,
    paid !== null && `그 폰의 입고가는 ${fmtWon(paid)}이에요. 글(${fmtWon(row.cost)})과 다르니 묶음에서 봐 주세요`,
    fresh,
    hue,
    rest.length > 0 && `${rest.join(' · ')}${rest.at(-1).startsWith('비고') ? '는' : '은'} 묶음에서 따로 적어 주세요`,
    empty && `${empty}${iga(empty)} 비어 있어요${row.via === 'paste' ? '. 글에 없거나 확실하지 않아요' : ''}`,
  ];
  const what = put && [(put.model || put.new_model) && '모델 이름', put.carrier && `통신사 ${put.carrier}`, put.cost !== undefined && `입고가 ${fmtWon(put.cost)}`];
  const info = put && (put.ask ? '모델을 고르면 넣어요' : `넣을 것: ${what.filter(Boolean).join(' · ')}`);
  return [...warn.map(text => ({ tone: 'warn', text })), { tone: 'info', text: info }].filter(n => n.text);
}

/**
 * 고른 모델을 넣는 줄에 같이 보낼 것. by_hand: 사람이 고른 이름은 거래처를 바로잡아도 안 바뀌어요. picked: 서버가 새 폰에서 고른 것처럼 그 글 · 바코드를
 * 기억해요. 둘 다 아니면 비어 있어요.
 */
function taught(list, row, env) {
  const { by_hand, picked, brand, raw, format, gtin, gtin_doubt, code, code_one_colour } = unitBody(list, row, env, {});
  return { ...(by_hand ? { by_hand } : {}), ...(picked ? { picked, brand, raw, format, gtin, gtin_doubt, code, code_one_colour } : {}) };
}

/** [확인 대기 n대에 넣기]에 보낼 것들(MAX_UNITS대씩) [{puts, body}]. 이 뒤에 위 칸에서 바꾼 것은 다음 것이에요(stamp). */
export function startFill(list, env) {
  const { puts } = fillsOf(list, env);
  const of = carriersOf(list, env);
  if (!list.sends.length) { stamp(list); list.was.filled = []; }
  const rows = puts.map(([row, put]) => {
    const { unit_id, batch_id } = thereOf(row);
    const { model, new_model, carrier, cost } = put;
    const name = (model || new_model) && row.name && [...row.name].length <= FILL_NAME_MAX ? { name: row.name } : {};
    const cells = { ...(model ? { model_id: model.model_id } : new_model ? { new_model } : {}), ...name, ...(model || new_model ? taught(list, row, env) : {}), ...(carrier ? { carrier } : {}), ...(cost === undefined ? {} : { cost }) };
    const was = { name: row.name, carrier: row.carrier, cost: row.cost, note: row.note, cancel: row.cancel, left: thereOf(row).left };
    return { id: row.id, unit_id, batch_id, put, was, blank: stillBlank(row, put, of), body: { unit_id, number: row.number, ...cells } };
  });
  return Array.from({ length: Math.ceil(rows.length / MAX_UNITS) }, (_, i) => rows.slice(i * MAX_UNITS, (i + 1) * MAX_UNITS)).map(some => {
    const rebind = rebindOf(list, some.map(x => byId(list, x.id)));
    return { puts: some, body: { rows: some.map(x => x.body), ...(rebind.length ? { rebind } : {}) } };
  });
}

/** 글과 다르게 그 폰에 벌써 적혀 있거나, 글에 여러 개이거나, 고쳐 보낸 글대로 안 바꿔서, 안 넣고 말해 줄 것들. */
const oddOnes = (list, r, env) => {
  const shop = otherSupplier(list, r, env);
  return [
    shop && `거래처(글은 ${shop.name})`, otherCarrier(r) && `통신사(글은 ${r.carrier})`, otherCost(r) !== null && `입고가(글은 ${fmtWon(r.cost)})`,
    lacks(r, 'cost') && (r.doubt || []).includes('costs') && '입고가(글에 여러 개)', ...newLost(list, r, env),
  ].filter(Boolean);
};
/**
 * 넣은(put이 거짓이면 치운) 줄(rows: [묶음, 줄]들)은 목록에서 없어져서, 묶음에서 볼 것이 남은 폰의 번호를 묶음마다 알림 하나로 남겨 둬요(batch: 그 묶음). words: 줄마다
 * 말할 것들. stay: 넣은 뒤 짧게 할 말. 직원은 묶음을 못 열어요.
 */
function noteAside(list, rows, env, put = true, words = r => [...aside(r), ...oddOnes(list, r, env)], stay = undefined) {
  const staff = env.role === 'staff';
  for (const batch of uniq(rows.map(([id]) => id))) {
    const mine = rows.filter(([id]) => id === batch).map(([, row]) => row);
    const what = new Map();
    for (const r of mine) {
      for (const x of words(r)) what.set(x, [...(what.get(x) || []), r.number]);
    }
    const { place } = mine.map(thereOf).find(Boolean) || {};
    const who = numbers => (put && numbers.length > 1 && numbers.length === mine.length ? `넣은 ${numbers.length}대 모두` : numbers.join(', '));
    const text = [...what].map(([x, numbers]) => `${x}: ${who(numbers)}`).join(' / ');
    if (text) tell(list, 'tips', { text: `글에 적힌 것 가운데 안 넣은 것이 있어요${place ? `(${place})` : ''}. ${staff ? '개통실에 알려' : '묶음에서 봐'} 주세요. ${text}`, ...(staff ? {} : { batch }), ...(stay ? { stay } : {}) });
  }
}

/**
 * 위 칸에 손으로 적은 비고 · 운송장 번호는 새 폰의 묶음에 가는 것이라 확인 대기의 폰에는 안 넣어요. 다 넣어서 칸을 비우기 전에, 넣은 묶음들(was.filled)의 알림으로 남겨요.
 * 누른 뒤에 고쳐 적은 것은 다음 것이라 칸에 그대로 있어요. 남긴 것의 이름을 돌려줘요('비고 · 운송장 번호', 없으면 '').
 */
function leaveHead(list) {
  const { head, was } = list;
  const { filled = [] } = was;
  const note = head.note === was.note && head.note.trim();
  const tracking = head.trackingHand && head.tracking === was.tracking && head.tracking.trim();
  const what = filled.length ? [note && ['비고', note], tracking && ['운송장 번호', tracking]].filter(Boolean) : [];
  if (what.length) tell(list, 'tips', { text: `위에 적은 ${what.map(([k, v]) => `${k}(${v})`).join(' · ')}는 안 넣었어요. 묶음에서 적어 주세요`, batch: filled.length > 1 ? filled : filled[0] });
  return what.map(([k]) => k).join(' · ');
}

/** 보낸 뒤에(was: 그때의 줄) 붙인 글이 채운 칸들. 그 폰에는 안 들어갔어요. 보낸 것(put)과 같은 말이면 아니에요. */
const filledSince = (row, { was, put }) => ['name', 'carrier', 'cost'].filter(k => blank(was[k]) && !blank(row[k]) && was.left.includes(k === 'name' ? 'model' : k) && !(k === 'name' ? speltAs(row.name, choiceModel(put)) : row[k] === put[k]));

/**
 * 그 답을 목록에 적어요: 넣은 폰과 벌써 그대로 들어 있던 폰(same: 답을 못 받아 다시 눌렀을 때)의 줄은 빼고, 그사이 바뀐 폰은 다시 물어요. 바코드가 다른
 * 모델이라고 한 폰(clash)은 그 모델로 다시 권하지 않아요. {done, part: 넣었지만 그사이 찬 칸은 그대로 둔 대수, todo: 넣었지만 묶음에서 더 볼 것이 있는
 * 대수, kept, clash, blank: 넣었는데도 빈 칸마다의 대수, batches, top: 다 넣어서 비운 위 칸(leaveHead)}를 돌려줘요.
 */
export function putFilled(list, puts, { filled = [], same: had = [], clash = [], batches = [] }, env = {}) {
  const out = { done: 0, part: 0, todo: 0, kept: 0, clash: 0, batches: [...batches] };
  const gone = [];
  const left = [];
  const rows = [];
  const late = new Map(); // 줄 → 넣는 사이에 붙인 글이 말한 것들
  for (const { id, unit_id, batch_id, put, was, blank: cells } of puts) {
    const row = byId(list, id);
    const got = filled.find(x => x.unit_id === unit_id);
    if (got || had.includes(unit_id)) {
      const since = row ? filledSince(row, { was, put }) : [];
      if (row) late.set(row, [...since.map(k => `${CHANGED[k]}(새로 붙인 글은 ${k === 'cost' ? fmtWon(row.cost) : row[k]})`), ...(row.cancel && !was.cancel && row.note === was.note ? ['취소 · 반품 이야기'] : [])]);
      gone.push(id);
      left.push(cells.filter(cell => !since.includes(cell === 'model' ? 'name' : cell)));
      if (row) rows.push([batch_id, row]);
      out.done += 1;
      if (got && (((put.model || put.new_model) && !got.model) || (put.carrier && !got.carrier) || (put.cost !== undefined && !got.cost))) out.part += 1;
      if (row && (aside(row).length || oddOnes(list, row, env).length || late.get(row).length)) out.todo += 1;
      if (!out.batches.includes(batch_id)) out.batches.push(batch_id);
    } else if (clash.includes(unit_id)) {
      out.clash += 1;
      if (row) row.clash = modelLine(choiceModel(put));
    } else {
      out.kept += 1;
      if (row) lookAgain(row);
    }
  }
  noteAside(list, rows, env, true, r => [...aside(r), ...oddOnes(list, r, env), ...late.get(r)]);
  dropPapers(list, lift(list, r => gone.includes(r.id)).map(x => x.row));
  repair(list);
  if (gone.length && list.was && list.was.filled) list.was.filled = uniq([...list.was.filled, ...out.batches]);
  const top = gone.length && !list.rows.length && list.was ? leaveHead(list) : '';
  if (gone.length && !list.rows.length) rest(list, list.was);
  return { ...out, blank: perCell(left), ...(top ? { top } : {}) };
}

// ───────── 빼기 · 비우기 · 되돌리기 ─────────

const lift = (list, gone) => {
  const rows = list.rows.map((row, at) => ({ at, row })).filter(({ row }) => gone(row));
  list.rows = list.rows.filter(r => !gone(r));
  return rows;
};

/** 한 줄을 빼요. 되돌릴 것을 돌려주고, 보낸 줄이면 null이에요. */
export function removeRow(list, id) {
  const row = byId(list, id);
  if (!row || row.send) return null;
  // 칸을 손으로 고쳤어도 이 번호의 운송장은 같이 떠나요. 넣을 번호가 이것뿐이면 다시 찍을 번호의 것이라 칸에 둬요
  if (live(list).some(r => r !== row)) settleTracking(list);
  const rows = lift(list, r => r === row);
  repair(list);
  return { rows };
}

/** 보낸 줄(locked: 화면이 아는 보내는 중인 줄도)만 남기고 비워요. 직원의 매장은 위 줄 하나뿐이라, 보낸 줄이 있으면 그대로 둬요(안 들어가서 돌아오면 그 매장이어야 해요). */
export function clearAll(list, env, locked = r => Boolean(r.send)) {
  const { place, placeSure, reason } = list.head;
  const keep = { bad: list.bad, mends: list.mends, tips: list.tips, picks: list.picks, rebind: list.rebind, was: list.was, scans: list.scans, way: list.way, papers: list.papers, trackingWas: list.trackingWas, head: { ...list.head } };
  const rows = lift(list, r => !locked(r));
  Object.assign(list, { bad: [], mends: [] });
  rest(list);
  if (list.rows.length && env.role === 'staff') Object.assign(list.head, { place, placeSure, reason });
  defaults(list, env);
  if (list.rows.length) stamp(list);
  return { rows, keep };
}

/** 되돌리는 줄의 칸들(앞의 것이 바뀌면 서버에 다시 물어요). 서버의 답 · 보낸 것은 안 되돌려요. 고른 모델은 그 일이 푼 것만 되돌려요(track). */
const READ_CELLS = ['raw', 'format', 'name', 'gtin', 'gtin_doubt', 'code', 'code_one_colour'];
const CELLS = [...READ_CELLS, 'via', 'doubt', 'asks', 'cancel', 'said', 'queried', 'boxed', 'paired', 'slipped', 'share', 'carrier', 'heard', 'among', 'note', 'noted', 'tracking', 'cost', 'supplier', 'place', 'defect', 'next', 'unlike', 'late'];
/** 다른 칸에 딸린 칸: 그 칸을 뒤에 또 바꿨으면 이것도 안 되돌려요. */
const WITH = { unlike: 'name', noted: 'note', format: 'raw', gtin_doubt: 'gtin', boxed: 'gtin', paired: 'gtin', slipped: 'gtin', share: 'gtin', code_one_colour: 'code', supplierSure: 'supplier', supplierHand: 'supplier', carrierAt: 'carrier', placeSure: 'place', trackingHand: 'tracking' };
const copy = x => JSON.parse(JSON.stringify(x));
const cellsOf = row => copy(Object.fromEntries(CELLS.map(k => [k, row[k] ?? null])));

/** run이 목록에서 바꾼 것을 적어 둬요: {out: run이 돌려준 것, token}. undo(list, token)이 그것만 되돌려요. 바뀐 것이 없으면 token은 null이에요. */
export function track(list, run) {
  const all = r => ({ ...cellsOf(r), pick: copy(r.pick ?? null), held: r.held ?? null });
  const rows = new Map(list.rows.map(r => [r.id, all(r)]));
  const kept = () => copy({ head: list.head, scans: list.scans, papers: list.papers, pin: list.pin });
  const was = kept();
  const notes = { bad: list.bad, tips: list.tips };
  const had = new Set([list.rows, list.bad, list.tips].flat().map(x => x.id));
  const out = run();
  const added = [list.rows, list.bad, list.tips].flat().map(x => x.id).filter(id => !had.has(id));
  const cells = list.rows.filter(r => rows.has(r.id)).map(r => [r.id, rows.get(r.id), all(r)]).filter(([, a, b]) => !same(a, b));
  const gone = Object.entries(notes).flatMap(([k, items]) => items.map((item, at) => [k, at, item]).filter(([, , item]) => !list[k].includes(item)));
  const now = kept();
  const token = added.length || cells.length || gone.length || !same(was, now) ? { rows: [], added, cells, gone, head: [was.head, now.head], scans: [was.scans, now.scans], papers: [was.papers, now.papers], pin: [was.pin, now.pin] } : null;
  return { out, token };
}

/** was에서 now로 바뀐 칸을 도로 돌리고 그 칸들을 돌려줘요. 그 뒤에 또 바뀐 칸은 사람이 고친 것이라 그대로 둬요. */
function putCells(at, was, now) {
  const still = k => same(at[k], now[k]);
  const keys = Object.keys(now).filter(k => !same(was[k], now[k]) && still(k) && still(WITH[k] || k));
  for (const k of keys) at[k] = was[k];
  return keys;
}

export function undo(list, { rows, keep, added = [], cells = [], head, scans, papers, pin, gone = [] }) {
  const mine = new Set(added);
  list.rows = list.rows.filter(r => r.send || !mine.has(r.id));
  for (const [id, was, now] of cells) {
    const row = byId(list, id);
    // 넣는 중인 줄은 그사이 붙인 글에서 적어 둔 것(late)만 되돌려요
    if (row && row.send) putCells(row, { late: was.late }, { late: now.late });
    else if (row && putCells(row, was, now).some(k => READ_CELLS.includes(k))) lookAgain(row);
  }
  if (head) putCells(list.head, ...head);
  if (scans && same(list.scans, scans[1])) [list.scans] = scans;
  if (papers) {
    // 그 뒤에 온 운송장은 그대로 둬요
    const ids = new Set(papers[1].map(p => p.id));
    list.papers = [...papers[0], ...list.papers.filter(p => !ids.has(p.id))];
  }
  // 고정한 모델의 갈래도요(pinFor가 정해요). 그 모델이 붙은 번호가 남아 있으면 그 갈래 그대로예요
  if (pin && same(list.pin, pin[1]) && !list.rows.some(r => same(r.pin, list.pin))) [list.pin] = pin;
  for (const k of ['bad', 'tips']) list[k] = list[k].filter(x => !mine.has(x.id));
  for (const [k, at, item] of gone) if (!list[k].some(x => x.id === item.id)) list[k].splice(at, 0, item);
  for (const { at, row } of rows) {
    // 빠져 있던 동안 온 답은 버려졌어요. 보던 줄은 다시 물어요
    row.ask = 0;
    if (!list.rows.some(r => r.brand === row.brand && r.number === row.number)) list.rows.splice(Math.min(at, list.rows.length), 0, row);
  }
  if (keep) Object.assign(list, keep);
  repair(list);
}

// ───────── 적어 둔 목록(sessionStorage) ─────────

/** 못 읽은 줄은 붙인 글 그대로라, 주민번호나 전화가 든 줄은 적어 두지 않아요. */
const openBad = bad => bad.filter(b => b.why === 'tracking' || b.text.search(PRIVATE) < 0);

/**
 * 아직 못 읽고 기다리는 글(거래처 목록을 받기 전)에서 적어 둘 것. 글 그대로에는 손님 값이 있을 수 있어서, 읽어 낸 것만 남겨요. 찍은 번호나
 * 상품 바코드 하나는 그대로예요. 남길 것이 없으면 null이에요. staff: 입고가는 값을 안 적고, 적혀 있었다는 것만 남겨요.
 */
export function keepable(text, staff) {
  const hit = scan(text.trim());
  if (hit) return hit.kind === 'skip' ? null : text.trim();
  const read = readLong(text, {});
  if (!read.rows.length && !read.tracking && read.bad.every(b => b.why === 'none')) return null;
  const safe = r => Object.fromEntries(['name', 'note', 'noteCell', 'supplier', 'place'].filter(k => k in r).map(k => [k, plain(r[k], TEXT_MAX)]));
  return { ...read, rows: read.rows.map(r => ({ ...r, ...safe(r), cost: staff && !blank(r.cost ?? null) ? 0 : r.cost })), bad: openBad(read.bad) };
}

/** waiting: 기다리는 글들 [글, how, 적어 둘 것]. 파일 이름에는 손님 이름이 들어 있을 수 있어서 안 적어요. */
export const pack = (list, who, waiting = []) => JSON.stringify({
  v: 1, who, waits: waiting.filter(w => w[2]).map(([, how, safe]) => [safe, how]),
  list: { ...list, bad: openBad(list.bad), mends: openBad(list.mends), tips: list.tips.map(t => (t.file ? { ...t, file: '파일' } : t)) },
});

const okRow = r => Boolean(r) && ['apple', 'samsung'].includes(r.brand) && typeof r.number === 'string' && Array.isArray(r.doubt);

/** 적어 둔 글에서 기다리던 것들을 꺼내요(pack의 waiting 모양). */
export function waitsOf(text, who) {
  if (!unpack(text, who)) return [];
  const { waits } = JSON.parse(text);
  const ok = w => Array.isArray(w) && (typeof w[0] === 'string' || (w[0] && Array.isArray(w[0].bad) && Array.isArray(w[0].rows) && w[0].rows.every(okRow)));
  return (Array.isArray(waits) ? waits : []).filter(ok).map(([safe, how]) => [safe, how, safe]);
}

/** 아직 안 들어간 폰 수 {n, sent}. 기다리는 글의 것과 확인 대기의 폰에 아직 안 넣은 것도 세요. sent: 그 가운데 보내고 답을 못 받은 것. */
export function leftOf(list, waiting) {
  const had = new Set(list.rows.map(keyOf));
  const waits = waiting.flatMap(([, , safe]) => (typeof safe === 'string' ? [scan(safe)].filter(x => x && x.kind === 'unit') : safe ? safe.rows : []));
  const count = sends => sends.reduce((n, s) => n + s.count, 0);
  const { puts, asks } = fillsOf(list);
  return { n: tally(list).send + puts.length + asks + count(list.sends) + uniq(waits.map(keyOf)).filter(k => !had.has(k)).length, sent: count(list.sends.filter(s => s.state !== 'new')) };
}

/** 적어 둔 글이 누구 것이고 몇 대인지 {who, n, sent}. 못 읽으면 null이에요. */
export function keptOf(text) {
  try {
    const { who } = JSON.parse(text);
    return { who, ...leftOf(unpack(text, who), waitsOf(text, who)) };
  } catch {
    return null;
  }
}

/** 적어 둔 글 → 목록. 다른 사람 것 · 망가진 것이면 null. 보내던 묶음은 답을 못 받은 것으로 열어요. */
export function unpack(text, who) {
  let kept;
  try {
    kept = JSON.parse(text);
  } catch {
    return null;
  }
  const list = kept && kept.v === 1 && kept.who === who ? kept.list : null;
  const arrays = ['rows', 'bad', 'tips', 'rebind', 'sends'];
  if (!list || list.v !== 1 || arrays.some(k => !Array.isArray(list[k])) || !list.head || !list.picks) return null;
  if (!list.rows.every(okRow)) return null;
  for (const s of list.sends.filter(x => x.state === 'new')) releaseSend(list, s.batch_id);
  list.sends = list.sends.map(s => ({ ...s, state: 'unsure' }));
  for (const row of list.rows) {
    if (!list.sends.some(s => s.batch_id === row.send)) row.send = null;
    row.ask = 0;
  }
  const okScan = x => x && (x.kind === 'ean' ? typeof x.gtin === 'string' : x.kind === 'unit' && typeof x.number === 'string');
  list.scans = Array.isArray(list.scans) && list.scans.every(okScan) ? list.scans : [];
  list.way = ['unit', 'ean'].includes(list.way) ? list.way : null;
  list.papers = Array.isArray(list.papers) && list.papers.every(p => p && typeof p.text === 'string') ? list.papers : [];
  list.fresh = Array.isArray(list.fresh) ? list.fresh : [];
  list.mends = Array.isArray(list.mends) ? list.mends : [];
  return list;
}
