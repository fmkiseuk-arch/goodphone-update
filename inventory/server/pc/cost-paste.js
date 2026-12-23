// [원가 대기]에 붙인 글에서 번호와 입고가를 꺼내요(설계 2026-12-23 4-3). 화면도 서버도 부르지 않아요.
// 돈이 틀리면 안 돼요: 입고가인지 모르거나 조금이라도 헷갈리는 금액은 넣지 않고 까닭을 말해요.
import { COST_HIGH, COST_LOW, fmtWon } from './logic.js';
import { isSerial, josa } from './paste-everywhere.js';
import { numbersIn, oneNumber, smallCost, tidy } from './paste-read.js';

const WITH_HEAD = '머리줄(일련번호 · 입고가)까지 같이 복사해 붙여 주세요';
const WHICH_WON = `입고가인지 출고가인지 알 수 없어서 넣지 않았어요. ${WITH_HEAD}`;
const WHICH_NO = `번호가 여러 개로 보여서 넣지 않았어요. ${WITH_HEAD}`;
const WHICH_CELL = `어느 칸이 번호인지 알 수 없어서 넣지 않았어요. ${WITH_HEAD}`;
const NO_NUMBER = '번호가 없어요';
const NOT_NUMBER = '일련번호가 아니에요. 일련번호와 입고가를 붙여 주세요';
const NO_WON = '입고가가 없어요';
const NOT_DIGITS = '입고가가 숫자가 아니에요';
const TOO_MUCH = '입고가가 너무 커요';
const NO_UNIT = '입고가 단위를 알 수 없어요. 원으로 고쳐 붙여 주세요';
export const MANY_WON = '금액이 여러 개라 넣지 않았어요. 입고가 하나만 남기고 붙여 주세요';
export const LESS_WON = "'부가세 별도' 같은 말이 있어서 입고가인지 알 수 없어요. 입고가가 맞으면 그 말을 빼고 붙여 주세요";
const tooSmall = (won, how) => `입고가로 보기에는 너무 작아요(${fmtWon(won)}). ${how}`;
const aDate = cell => `날짜로 보여서 넣지 않았어요(${cell}). ${WITH_HEAD}`;
const notRead = cell => `금액을 못 읽었어요(${cell}). 1250000처럼 숫자로 고쳐 붙여 주세요`;

// ───────── 금액 하나 읽기 ─────────

/** 글 속의 금액 하나. 만 뒤의 숫자는 붙여 적었거나 천 · 원으로 끝날 때만 같은 금액이에요(125만 256의 256은 용량이에요). 탭은 안 넘어요. */
const WON = '[₩￦\\\\]? ?\\d[\\d,.]*(?: ?만(?: ?\\d ?천| ?\\d[\\d,]*(?= ?원(?![가금]))|\\d[\\d,]*)?| ?천)?(?: ?원(?![가금]))?';
/** 숫자와 금액 글자뿐인 칸. 못 읽더라도 금액을 적은 칸이에요. */
const WON_CELL = /^[₩￦\\]?\s?\d[\d,.\s만천백원]*$/;
/** 서버가 받는 가장 큰 금액(limits.rs MONEY_MAX). */
const WON_MAX = 100_000_000;
/** 금액이라고 적은 글(쉼표만으로는 몰라요: 천원 단위의 1,250일 수 있어요). */
const SAYS_WON = /[만천원₩￦\\]/;
const DATE = /^(?:20)?2\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/;

/** 금액 글 → 원. 조금이라도 헷갈리면(1,25,000 · 125만 256) null이에요. 950.000은 950,000원이고, 버리는 소수는 .0과 .00뿐이에요. */
export function readWon(text) {
  const said = tidy(text).trim().replace(/^[₩￦\\] ?/, '');
  const num = s => Number((s || '0').replace(/[,. ]/g, ''));
  const man = /^(\d{1,4}(?:\.\d{1,4})?|\d,\d{3}) ?만(?: ?(\d) ?천| ?(\d{1,4}|\d,\d{3})(?= ?원$)|(\d{1,2}00))? ?원?$/.exec(said);
  if (man) return Math.round(Number(man[1].replace(',', '')) * 10_000) + num(man[2]) * 1_000 + num(man[3] || man[4]);
  const thousand = /^([1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*) ?천 ?원?$/.exec(said);
  if (thousand) return num(thousand[1]) * 1_000;
  const digits = said.replace(/ ?원$/, '').replace(/\.00?$/, '');
  return /^(?:0|[1-9]\d*|[1-9]\d{0,2}(?:(?:,\d{3})+|(?:\.\d{3})+|(?: \d{3})* 000))$/.test(digits) ? num(digits) : null;
}

/** 단위가 만원 · 천원인 표의 칸 → 원. 만 · 천 · 원을 적은 칸과 이미 원으로 적은 큰 금액은 그대로예요. */
function wonIn(cell, unit) {
  if (unit === 1 || SAYS_WON.test(cell)) return readWon(cell);
  const v = /^(?:[1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.\d{1,2}|\.\d{4})?$/.test(cell) ? Number(cell.replace(/,/g, '')) : NaN;
  if (v * unit <= COST_HIGH) return Math.round(v * unit);
  return v >= 10 * COST_LOW ? readWon(cell) : null;
}

/** 적힌 금액 단위(만원 → 10000). 안 적었으면 null, 모르는 단위면 NaN이에요. */
function unitSaid(text) {
  const m = /([백십천]?만|[천백])\s?원|단위\s*[:=]?\s*([백십천]?만|[천백])|[([<]\s*([백십천]?만|[천백])\s*[)\]>]/.exec(text);
  if (m) return { 만: 10_000, 천: 1_000 }[m[1] || m[2] || m[3]] ?? NaN;
  if (/USD|\$|달러|엔화|¥|€|위안/i.test(text)) return NaN;
  if (/단위\s*[:=]?\s*(?:대|개|EA|건|명)\s*[)\]>]?$/i.test(text)) return null;
  return /단위/.test(text) ? (/원|KRW|₩/i.test(text) ? 1 : NaN) : /[([<]\s*원/.test(text) ? 1 : null;
}

// ───────── 줄과 머리줄 ─────────

/**
 * 머리줄의 칸 이름 → 쓰임. unit은 번호일 때가 많지만 모델 코드일 수도 있는 이름, maybe는 차례 숫자일 수도 있는 이름, money는 입고가가 아니거나
 * 입고가인지 모르는 금액이에요. '폰번호'는 손님 전화일 때가 많아서 없어요.
 */
const HEADS = [
  ['serial', /^(?:단말기?|기기|제품|상품|휴대폰|핸드폰|폰|입고)?(?:일련(?:번호|NO)?|시리얼(?:번호|넘버|NO)?|SERIAL(?:NO|NUMBER)?|SN)$/],
  ['unit', /^(?:단말기?|기기|제품|제조|고유|식별)번호$/],
  ['maybe', /^(?:번호|NO|바코드)$/],
  ['cost', /^(?:입고|매입|사입)(?:가격?|단가|금액|원가)$|^원가$|^단가$/],
  ['tax', /^(?:부[가과]세|부가가치세|세액|VAT)$/],
  ['money', /(?:가격?|단가|[금가]액|지원금|할부금|원금|대금|값|시세|리베이트|정산금?|마진|수수료|합계|총액|잔액)$/],
];
const MONEY_HEADS = ['cost', 'money', 'tax'];
const headName = cell => cell.replace(/[([<][^)\]>]*[)\]>]?/g, '').replace(/[\s.:·/_*-]/g, '').toUpperCase().replace(/(가격?|단가|금액|원가)[만천]?원$/, '$1');
const headKey = cell => (HEADS.find(([, r]) => r.test(headName(cell))) || [null])[0];
/** 말이 더 붙은 입고가의 이름(최종입고가 · 입고가 변경): 입고가 칸과 같이 있으면 어느 것이 맞는지 몰라요. */
const MORE_COST = /.(?:입고|매입|사입)(?:가격?|단가|금액|원가)$|^(?:입고|매입|사입)(?:가격?|단가|금액|원가)(?:최종|변경|수정|조정|할인|인하|확정|\d)/;

/** 부가세까지 더한 금액일 수 있는 칸의 이름. */
const TOTAL = /^(?:(?:총|합|총합)(?:계)?(?:금?액)?|공급대가|(?:결제|입금|청구|지급|지불|송금)(?:금?액)?)$/;

/**
 * 입고가 칸의 괄호 속 말 가운데 단위와 '부가세 포함'이 아닌 것. 남는 말이 있으면 무슨 돈인지 몰라요(VAT별도 · 출고가 · 12월). 빈칸으로 나눈
 * 머리줄에서는 '입고가 (VAT별도)'의 괄호가 다음 칸이에요.
 */
function asideOf(cells, i, tab) {
  const name = tab ? cells[i] : cells.slice(i).join(' ').replace(/ (?![([<]).*/, '');
  return (name.match(/[([<][^)\]>]*[)\]>]?/g) || []).join('').replace(/\s/g, '')
    .replace(/[()[\]<>,·/]|단위[:=]?|[만천]?원|[만천]|[₩￦\\]|KRW|(?:VAT|부[가과](?:가치)?세)(?:10%)?포함가?/gi, '');
}

/** 번호로 보이는 칸. 규칙 밖의 옛 번호(T101)도요. */
const isNo = cell => isSerial(cell) || /^(?=.*\d)(?=.*[A-Za-z])[A-Za-z0-9-]{4,40}$/.test(cell);
/** 번호이거나, 앞의 0이 빠진 번호일 수 있는 칸. */
const likeNo = cell => isNo(cell) || /^\d{4,7}$/.test(cell);

/** 빈칸으로 나눈 줄에서 번호 하나와 금액 하나뿐이면 그 둘(125만 원 · 1,250,000 원은 한 금액), 아니면 낱말들. */
function wordsOf(line) {
  const m = new RegExp(`^(?:(\\S+) +(${WON})|(${WON}) +(\\S+))$`).exec(line);
  return m ? [m[1] || m[3], m[2] || m[4]] : line.split(' ');
}

/**
 * 글 → 줄마다 {line, tab, said, cells}. 빈 칸도 칸이에요. 빈 줄은 cells가 비어 있어요. 칸 안에서 줄을 바꾼 것(따옴표로 싸여요)은 이어요:
 * 탭이 끼었거나 속이 빈 따옴표는 '위와 같음'이라고 적은 칸이에요. 탭이 없는 줄은 맨 앞의 차례와 사이의 기호를 떼요.
 */
function linesOf(text) {
  const all = tidy(text).replace(/(^|[\t\n])"((?=[^"\t]*[^"\s])(?:[^"\t]|"")*)"(?=[\t\n]|$)/g, (m, before, cell) => before + cell.replace(/\n/g, ' ').replace(/""/g, '"'));
  return all.split('\n').map((row, i) => {
    if (row.includes('\t')) {
      const cells = row.split('\t').map(c => c.trim().replace(/ +/g, ' '));
      return { line: i + 1, tab: true, said: cells.join('\t'), cells };
    }
    const said = row.trim().replace(/\([^()]*\)/g, m => m.replace(/\s/g, '')).replace(/^(?:\d{1,3}[.)]|[①-⑳]|[-•*·])\s+/, '')
      .replace(/\s[/:|·-]\s/g, ' ').replace(/ +/g, ' ').trim();
    const words = said.replace(/,(?!\d{3}(?!\d))/g, ' ').replace(/ +/g, ' ').trim();
    return { line: i + 1, tab: false, said, cells: words ? wordsOf(words) : [] };
  });
}

/** 머리줄이면 {tab, keys, cells, cost: 입고가 칸, unit: 적힌 단위, why: 넣으면 안 되는 까닭}, 아니면 null. */
function headOf({ tab, said, cells }) {
  const keys = cells.map(headKey);
  const known = keys.filter(Boolean).length > 1 || ['serial', 'unit', 'cost'].some(k => keys.includes(k));
  if (!known || cells.filter(Boolean).length < 2 || cells.some(c => isSerial(c) || readWon(c) !== null)) return null;
  // 다른 칸에 적은 'VAT별도'도 입고가 이야기예요. 다른 금액의 칸(출고가(VAT별도))이면 그 금액 이야기고요
  const less = (tab ? cells.filter((c, i) => !keys[i] || keys[i] === 'tax') : [said]).some(saysLess);
  // '입고가 VAT별도' · '위 금액 부가세 별도' · 'VAT NO'는 번호 칸이 없어요: 머리줄이 아니라 그 글의 모든 금액 이야기예요
  const number = keys.includes('serial') || keys.includes('unit') || (keys.includes('maybe') && keys.some(k => k === 'cost' || k === 'money'));
  if (!number && (tab ? less && cells.filter(Boolean).length === 2 : taxOut(said))) return null;
  const named = key => cells.filter((c, i) => keys[i] === key).join(' · ');
  const costs = keys.flatMap((k, i) => (k === 'cost' ? [i] : []));
  const exact = costs.filter(i => headName(cells[i]) === '입고가');
  const [cost] = exact.length ? exact : costs;
  const fix = "머리줄을 '입고가'로 고쳐 붙여 주세요";
  const rivals = cells.filter((c, i) => (exact.length ? exact : costs).includes(i) || MORE_COST.test(headName(c)));
  let why = null;
  if (costs.length && rivals.length > 1) {
    why = `입고가 칸이 여러 개라(${rivals.join(' · ')}) 넣지 않았어요. 하나만 남기고 붙여 주세요`;
  } else if (!costs.length) {
    const other = named('money') || (cells.filter(Boolean).length === 2 ? named(null) : '');
    why = `머리줄에 입고가가 없어서 넣지 않았어요${other ? `(${other}). 입고가가 맞으면 ${fix}` : '. 입고가 칸까지 같이 복사해 붙여 주세요'}`;
  } else if (!exact.length && keys.includes('tax')) {
    why = `부가세 칸이 따로 있어서 ${cells[cost]}${josa(headName(cells[cost]), '이', '가')} 입고가인지 알 수 없어요. 맞으면 ${fix}`;
  }
  const unit = cost === undefined ? null : unitSaid(cells[cost]);
  // 모르는 단위면 단위부터 말해요
  if (!why && !Number.isNaN(unit) && asideOf(cells, cost, tab)) why = `괄호 속 말 때문에 입고가인지 알 수 없어요. 입고가가 맞으면 ${fix}`;
  if (!why && less) why = LESS_WON;
  return { tab, keys, cells, cost, unit, why };
}

/** 표의 단위만 적은 줄('(단위: 천원)')이면 그 단위, 아니면 null. */
function unitLine({ said, cells }) {
  if (cells.some(isNo) || !(/단위/.test(said) || cells.some(c => /^[([<].*[)\]>]$/.test(c)))) return null;
  return unitSaid(said);
}

// ───────── 번호와 입고가 짝짓기 ─────────

/** 번호 칸과 금액 칸 → 보낼 줄이나 까닭. 번호와 금액으로 읽은 것만 보내요: 손님의 이름 · 전화 · 주민번호가 섞여 있을 수 있어요. */
function put(cell, won, unit) {
  const number = oneNumber(cell) || (isNo(cell) || /^\d(?:-?\d){0,6}$/.test(cell) ? cell : null);
  const v = wonIn(won, unit);
  if (!number) return { why: v !== null && /\d/.test(cell) ? NOT_NUMBER : NO_NUMBER };
  if (v === null) return { why: WON_CELL.test(won) ? notRead(won) : NOT_DIGITS };
  return v > WON_MAX ? { why: TOO_MUCH } : { sent: `${number}\t${v}` };
}

/** 표의 번호 칸. 일련번호라고 적힌 칸이 먼저고(거기 순번뿐이면 아니에요), 그다음은 번호가 가장 많이 든 칸이에요. */
function serialCell(rows, keys) {
  const count = i => rows.filter(r => isSerial(r.cells[i] || '')).length;
  const most = list => list.reduce((a, b) => (count(b) > count(a) ? b : a), list[0]);
  const at = key => keys.flatMap((k, i) => (k === key ? [i] : []));
  const [serial, unit, open] = [at('serial'), at('unit'), keys.flatMap((k, i) => (MONEY_HEADS.includes(k) ? [] : [i]))].map(most);
  if (serial !== undefined && rows.some(r => !/^\d{0,3}$/.test(r.cells[serial] || ''))) return serial;
  return [unit, open].find(i => i !== undefined && count(i)) ?? serial ?? unit ?? at('maybe')[0] ?? -1;
}

/** 머리줄이 있는 줄들 → {table: 그 표의 줄, got: 줄마다의 답}. 칸이 더 많거나 번호가 다른 칸에 있는 줄은 다른 시트의 줄이라 빼요. */
function byHead(rows, head, unit) {
  const { keys, cost } = head;
  // 탭이 없는 글은 빈칸으로 나눠서, 두 칸일 때만 어느 칸인지 알아요
  const near = cost === undefined ? [] : rows.filter(r => r.tab === head.tab && (r.tab ? r.cells.slice(keys.length).every(c => !c) : keys.length === 2 && r.cells.length === 2));
  const no = serialCell(near, keys);
  const table = near.filter(({ cells }) => no < 0 || likeNo(cells[no] || '')
    || !cells.some((c, i) => !MONEY_HEADS.includes(keys[i]) && isSerial(c)));
  const twins = keys.flatMap((k, i) => (k === 'serial' ? [i] : []));
  // 부가세 이야기를 적는 칸(부가세 포함 여부 · VAT포함가). 출고가(VAT포함)는 다른 금액이에요
  const taxes = head.cells.map((c, i) => i !== cost && c.match(VAT) && !c.match(NAMED));
  // 'VAT포함가'나 부가세 칸 곁의 합계가 더 크면 입고가 칸은 부가세를 뺀 금액이에요
  const wonAt = (r, i) => wonIn(r.cells[i] || '', unit);
  const more = i => table.some(r => wonAt(r, cost) !== null && wonAt(r, i) > wonAt(r, cost));
  // 부가세 칸이 없으면 여러 대의 합계일 수 있어서, 딱 10% 더 클 때만이에요(원 아래를 버린 것까지)
  const tenth = i => table.some(r => wonAt(r, cost) > 0 && Math.abs(wonAt(r, i) - wonAt(r, cost) * 1.1) <= 10);
  const isFull = (c, i) => {
    const total = TOTAL.test(headName(c));
    return (((taxes[i] && /포함/.test(c)) || (total && keys.includes('tax'))) && more(i)) || ((total || headName(c) === '금액') && tenth(i));
  };
  const full = !/포함/.test(head.cells[cost]) && head.cells.find((c, i) => i !== cost && isFull(c, i));
  return {
    table,
    got: table.map(({ cells }) => {
      if (no < 0) return { why: "번호 칸을 못 찾았어요. 머리줄을 '일련번호'로 고쳐 붙여 주세요" };
      if (keys[no] === 'serial' && new Set(twins.map(i => oneNumber(cells[i] || '')).filter(Boolean)).size > 1) {
        return { why: `번호 칸이 여러 개라(${twins.map(i => head.cells[i]).join(' · ')}) 넣지 않았어요. 하나만 남기고 붙여 주세요` };
      }
      if (!/\d/.test(cells[no] || '')) return { why: NO_NUMBER };
      if (!cells[cost]) return { why: NO_WON };
      if (full) return { why: `입고가 칸이 여러 개라(${head.cells[cost]} · ${full}) 넣지 않았어요. 하나만 남기고 붙여 주세요` };
      // 비고 칸의 'VAT별도'와 부가세 칸의 '별도' · 'X' · '아니오'는 그 폰의 입고가 이야기예요
      const less = cells.some((c, i) => taxOut(c) || (LESS.test(c) && (head.cells[i] || '').match(VAT))
        || (taxes[i] && !WON_CELL.test(c) && taxOut(`부가세 포함 ${c.replace(/^포함/, '')}`)));
      return less ? { why: LESS_WON } : put(cells[no], cells[cost], unit);
    }),
  };
}

/** 입고가라고 적은 말과, 그 말이 아닌 금액의 이름(출고가 155만). '총 입고가'처럼 다른 뜻이 붙은 말은 빼요. */
const COST = /(?<![가-힣]|(?:총|합계|기존|이전|종전|예상) ?)((?:입고|매입|사입) ?(?:단가|금액|원가|가격?)|원가)(?:은|는|이|가)?(?![가-힣])(?: ?(\([^()\t]*\)))? ?(?:[:=]|-(?= ))? ?\t?/g;
const NAMED = '출고|판매|소비자|공시|지원|추지|할부|정산|리베|기기|요금|시세|보조|위약|차액|마진';
const OTHER = new RegExp(`(?:[가-힣]*(?:${NAMED}|합계)[가-힣]*|[가-힣]+(?:가격?|단가|[금가]액|원금|원가|대금|값))(?:은|는)? ?[:=]? ?\\t?${WON}`, 'g');
/** 금액 바로 뒤에 붙여 적어도 되는 말. */
const ENDS = /^(?:입니다|이에요|이예요|예요|이요|이고요?|이며|임|에|으로|로|이|은|는|정|씩|짜리)?(?=[\s,./|;:()]|$)/;
const SAID_END = `(?=${ENDS.source.slice(1)})`;
const FEW_WON = '(?:\\d,\\d{3}|\\d{1,4})', SPELT = '[\\d일이삼사오육칠팔구]*[천백십][\\d일이삼사오육칠팔구천백십]*';
/** 금액 뒤에 띄어 쓴 나머지: 천 · 백 · 원이라고 적은 것(125만 5백원)과 숫자뿐인 것(125만 7300. 날짜 12/23 · 전화 010-…은 아니에요). */
const REST_WON = new RegExp(`^ (?:(?:${FEW_WON}|${SPELT}) ?원|${SPELT}${SAID_END})`);
const REST_NUM = new RegExp(`^ ${FEW_WON}(?![/.:-]\\d)${SAID_END}`);
/** 금액이 아닌 숫자: 용량(256 · 1 TB) · 세대(17 프로 · 17 256) · 대수(3 대). */
const NOT_WON = /^ (?:(?:[12]\d )?(?:32|64|128|256|512|1024)(?!\d)|[12]\d (?:프로|플러스|에어|맥스|울트라|엣지|미니|pro|plus|air|max|ultra|edge|mini|fe)|\d+ (?:대|개|테라|TB)(?![가-힣]))/i;
/** 금액(won) 바로 뒤의 글이 그 금액의 나머지로 보이면 그 글, 아니면 ''. 말없이 빼면 틀린 입고가가 들어가요. 원으로 끝난 금액 뒤의 숫자는 따로예요. */
function restOf({ won, tail }) {
  const rest = REST_WON.exec(tail) || (/[만천]$/.test(won) && !NOT_WON.test(tail) && REST_NUM.exec(tail));
  return rest ? rest[0] : '';
}
const CHANGE = /에서|부터|까지|[→⇒➡▶↑↓~]|[-=]>|인하|할인|인상|하락|상승|변경|정정|차감|추가|이상|이하|미만|초과|예정|협의|아니|아님|아닌/;
/** 앞에 적은 입고가를 고친다는 말. 입고가라는 말 없이 번호와 금액만 다시 적기도 해요. */
const TURNED = /정정|수정|변경|바꿔|바뀌|바뀜|바꿉|바꾸/;
/** 금액에 안 든 돈이 있다는 말. 금액 바로 곁에서만 봐요(유심 별도). */
const LESS = /별도|제외|미포함|불포함/;
/**
 * 부가세라는 말(줄여 적은 '부가 별도' · '세금 별도'와 흔히 틀리게 적는 '부과세'도요)과, 바로 뒤의 '포함'(까지 포함 · (10%) 포함 · 모두 포함).
 * 괄호 속의 'VAT X'는 띄어쓰기를 떼서 VATX예요.
 */
const VAT = /부[가과](?:가치)?세|(?<![A-Z])V\.?A\.?T(?![A-WYZ])|(?<![가-힣])(?:부가|세금?)(?= ?(?:별도|제외|[미불]?포함))/gi;
const VAT_IN = /^(?:[은는이가도를]|까지)?[^가-힣A-Z\d]*(?:10 ?(?:%|프로)[^가-힣A-Z\d]*)?(?:(?:이미|모두|다|전부) ?)?포함/i;
/**
 * '포함' 뒤에 오면 들었다는 말이 아니에요: 같은 토막 안의 아니라는 말과 물음표(포함된 금액이 아니에요), 바로 뒤의 X · 전 · 시 · 여부 · 별도(포함 시 110만).
 * 폰 이야기(개통 안 한 폰 · 전시폰 아님)는 빼요. 카톡의 괄호 속은 띄어쓰기를 떼고 와서, '전시폰' · '전기종' · '시세표'와 '전 시세' · '시 세금'은 다음 글자로 갈라요.
 */
const NOT_IN = [
  /^(?:[^,./|()<>[\]\t!~;·]{0,20}?|\s?[(/·:]\s?)(?:(?<!(?:[가-힣]폰|리퍼|중고|개통|개봉|사용|반품|교환|환불|유심|박스|불량|파손)[은는이가을를도]? ?)(?:안 ?[되된될됨됩됐돼한하했함해합할들시넣]|못|아[니닌님닙녜녀녔냐뇨])|않|\?)/,
  /^\s?[(/·:]?\s?(?:(?:[X×✕❌]|NO?|FALSE)(?![A-Z0-9])|(?:[되하]기 ?)?이?전(?![체부액화산달송국표용문량]|시(?!세)|자(?!급)|원(?![가금])|면(?!세)|기종|색상|(?:모델|상품|제품|품목)(?![가금단값]))|시(?!세(?!금)|작가|리즈|[켰킨켜킴트])|[가-힣]{1,3}야 ?[되돼됩하해합]|[할될](?![인부당])|[했됐]을|[되하이]시?면|[되하][실려]|(?:[된한]다|이라)면|일 ?(?:때|경우)|인 ?경우|여부|유무|인[지가]|없|별도|제외|[미불비]포함)/i,
  // 포함하려는 사람에게 하는 말(포함은 · 포함 원하시면 · 포함 가격은 별도 문의)이거나 아직 안 정한 말(포함 미정 · 포함 확인 필요). '원하시는 색상'은 폰 이야기예요
  /^은(?![색행])|^(?:[을를]|으로)? ?(?:(?:원하|희망|필요|요청)(?!하?시?[는한신] ?(?:색|수량|모델|기종|용량|제품|상품|물건|금액|단가|가격))|원할|미정|예정|불가|가능|협의|맞나|확인(?! ?(?:[했함한됐됨된]|완료)))|^(?:으로|해서|하여) ?[가-힣]{1,3}면|^일까|^ ?(?:가격?|단가|금액|견적)[은는] ?(?:별도|따로|문의)/,
  // 포함한 금액을 따로 적었거나(포함 308,000원 · 포함 30.8) 10%를 더하라는 말. 제 이름이 있는 금액(출고가 155만 · 배송비 4천원)은 아니에요
  new RegExp(`^가? ?[([<:=]? ?\\d{2,3}(?:\\.\\d)?(?= *(?:$|[)\\]>|\\t]))|^(?: ?[([<])?(?:(?!${NAMED}|유심|택배|퀵|[가-힣]비)[^,|()<>[\\]\\t]){0,30}?(?<![A-Za-z\\d-])(?:\\d[\\d,.]* ?(?:만|천?원(?![가금])|천(?![가-힣]))|\\d{1,3}(?:,\\d{3})+|[1-9]\\d{2,5}00(?![\\d-])|10 ?(?:%|프로)[을를이가은는]? ?(?:추가|더|별도))`),
];
/** 부가세가 들었다고 하지 않은 부가세 이야기나 세전이 있는지. 줄 어디에 적어도 그 금액 이야기예요. */
export const taxOut = text => /(?<![가-힣])세전/.test(text) || [...text.matchAll(VAT)].some(m => {
  const rest = text.slice(m.index + m[0].length);
  const has = VAT_IN.exec(rest);
  return !has || NOT_IN.some(r => r.test(rest.slice(has[0].length)));
});
/** 부가세가 빠졌다고 또렷이 적은 말인지(VAT별도 · 세전). 머리줄의 '부가세' · '부가세 포함 여부'는 칸의 이름이에요. */
const saysLess = text => taxOut(text) && (LESS.test(text) || /세전|비포함/.test(text));

/** 줄 안에 '입고가 125만'처럼 적은 금액 → 답. 입고가라는 말이 없는 줄이면 null이에요. */
function bySaying(line, unit) {
  const said = [...line.matchAll(COST)].map(m => {
    const rest = line.slice(m.index + m[0].length);
    const won = ((new RegExp(`^${WON}`).exec(rest) || [''])[0]).replace(/[.,]+$/, '');
    return { word: m[1], aside: m[2] || '', all: m[0] + won, won: won.trim(), tail: rest.slice(won.length).split('\t')[0], unit: unitSaid(m[2] || '') ?? unit };
  });
  if (!said.length) return null;
  const more = said.reduce((s, x) => s.replace(x.all, ' | '), line);
  const left = more.replace(OTHER, ' | ');
  // 끝이 00인 일곱 자리는 금액일 때가 많아서, 다른 번호가 있으면 번호로 안 세요
  const serials = [...new Set(left.split(/[\s,/|:()]+/).filter(isSerial).map(n => oneNumber(n)))];
  const [number, ...others] = serials.some(n => !/^\d{5}00$/.test(n)) ? serials.filter(n => !/^\d{5}00$/.test(n)) : serials.length ? serials : [oneNumber(left)];
  if (!number || others.length) return { why: serials.length || numbersIn(left).some(isSerial) ? WHICH_NO : NO_NUMBER };
  // 매입가 · 원가가 같이 있어도 입고가라고 적은 것이 먼저예요
  const exact = said.filter(x => /^입고 ?가$/.test(x.word));
  const costs = (exact.length ? exact : said).filter(x => x.won);
  const loose = [...left.matchAll(new RegExp(`(?<![\\d.,A-Za-z가-힣-])${WON}(?![\\dA-Za-z-])`, 'g'))].map(m => m[0].trim())
    .filter(w => oneNumber(w) !== number && !DATE.test(w)).map(w => readWon(w.replace(/[.,]+$/, ''))).filter(v => v >= COST_LOW && v <= COST_HIGH);
  if (!costs.length) return { why: loose.length ? WHICH_WON : NO_WON };
  const wons = new Set(loose);
  for (const x of costs) {
    const near = x.tail.split(' ').slice(0, 3).join(' ');
    const glued = `${x.won}${/^\S*/.exec(x.tail)[0]}`;
    const change = CHANGE.exec(near);
    if (change) return { turned: number, why: `금액이 바뀐다는 말이 있어서 넣지 않았어요(${x.won}${near.slice(0, change.index + change[0].length)}). 입고가 하나만 남기고 붙여 주세요` };
    // 입고가의 금액은 빼고 봐요: '부가세 포함 입고가 28만'은 부가세가 든 금액이에요
    if (LESS.test(x.aside + near) || taxOut(more) || said.some(y => taxOut(y.aside))) return { why: LESS_WON };
    x.v = wonIn(x.won, x.unit);
    if (x.v === null || !ENDS.test(x.tail)) return { why: notRead(glued) };
    if (restOf(x)) return { why: notRead(x.won + restOf(x)) };
    wons.add(x.v);
  }
  // '최종입고가 125만'처럼 앞에 말이 붙은 입고가가 또 있으면 어느 것이 맞는지 몰라요
  if (wons.size > 1 || /(?:입고|매입|사입) ?(?:가|단가|금액)/.test(more)) return { why: MANY_WON };
  const [{ won, v }] = costs;
  return v < COST_LOW && v > 0 && !SAYS_WON.test(won) ? { why: tooSmall(v, '125만처럼 단위까지 적어 붙여 주세요') } : { sent: `${number}\t${v}` };
}

/**
 * 머리줄이 없는 두 칸에서 칸의 모양: no 번호 · like 번호 같은 일곱 자리 · won 금액이라고 적은 것 · round 끝이 00인 만 원 넘는 숫자(금액일 때가 많아요) ·
 * num 다른 숫자(순번 · 0이 빠진 번호 · 줄여 친 금액) · '' 글.
 */
function kindOf(cell, unit) {
  if (!/^\d+$/.test(cell)) return WON_CELL.test(cell) ? 'won' : isNo(cell) ? 'no' : '';
  if (/^0\d{6}$/.test(cell)) return 'no';
  const round = unit > 1 ? cell.length < 7 && wonIn(cell, unit) >= COST_LOW : Number(cell) >= COST_LOW && cell.endsWith('00');
  return round ? 'round' : cell.length === 7 ? 'like' : 'num';
}

/**
 * 두 칸의 차례: 1 번호 먼저, -1 입고가 먼저, 0 몰라요. 입고가 먼저는 금액이 뚜렷할 때만이에요(앞 칸의 작은 숫자는 순번 · 용량이에요). 확실한 번호 뒤의
 * 일곱 자리는 부가세를 뺀 금액(1136364)이에요. 폰 한 대 값을 넘는 숫자는 번호일 때가 많아요.
 */
function orderOf([a, b], [number, cell]) {
  const no = ['no', 'like', 'num'], won = ['won', 'round'];
  if (no.includes(a) && (won.includes(b) || (b === 'num' && a !== 'num'))) return 1;
  if (a === 'no' && b === 'like' && isSerial(number) && Number(cell) < 4_000_000) return 1;
  return won.includes(a) && no.includes(b) ? -1 : 0;
}

/** 두 칸의 차례를 모르거나 넣을 수 없는 까닭. */
function whyNot([a, b], [x, y]) {
  const isNumber = k => k === 'no' || k === 'like';
  if (x === 'like' && y === 'like') return WHICH_CELL;
  if (isNumber(x) && isNumber(y)) return WHICH_NO;
  if (isNumber(y) || isNumber(x)) {
    const other = isNumber(y) ? a : b;
    if (!/\d/.test(other)) return NO_WON;
    if (DATE.test(other)) return aDate(other);
    return Number(other) < COST_LOW ? tooSmall(Number(other), WITH_HEAD) : WHICH_CELL;
  }
  return x === 'num' || y === 'num' || (x === 'round' && y === 'round') ? WHICH_CELL : NO_NUMBER;
}

/** 머리줄이 없는 줄들: 번호와 금액 두 칸이거나, 줄 안에 입고가라고 적은 금액만 넣어요. wide: 세 칸이 넘는 시트예요(빈 칸도 칸이에요). */
function byPair(rows, unit, wide) {
  const kinds = rows.map(r => (r.cells.length === 2 ? r.cells.map(c => kindOf(c, unit)) : null));
  const orders = kinds.map((k, i) => (k ? orderOf(k, rows[i].cells) : 0));
  const turn = orders.includes(1) - orders.includes(-1);
  return rows.map(({ tab, said, cells }, i) => {
    const got = bySaying(said, unit);
    if (got) return got;
    if (tab && (wide || cells.length > 2)) {
      const mine = cells.filter(likeNo);
      if (!mine.length) return { why: NO_NUMBER };
      return { why: cells.filter(c => mine.includes(c) || (readWon(c) >= COST_LOW && readWon(c) <= COST_HIGH)).length > 1 ? WHICH_WON : NO_WON };
    }
    if (cells.length > 2 && cells.some(isSerial)) return { why: WHICH_WON };
    if (cells.length !== 2) return { why: cells.some(likeNo) ? NO_WON : NO_NUMBER };
    const [a, b] = cells;
    if (!a || !b) return { why: a && kinds[i][0] !== 'won' ? NO_WON : NO_NUMBER };
    // 뒤 칸이 금액이 아니면(T101 ⇥ 없음) 그렇게 말해요. 우리말뿐인 앞 칸은 이름표나 합계예요
    if (!kinds[i][1] || (!kinds[i][0] && !/[가-힣]/.test(a))) return put(a, b, unit);
    // 끝이 00인 번호는 금액처럼 보여요: 다른 줄의 차례를 보고 알아요
    const seven = cell => /^\d{7}$/.test(cell);
    const order = orders[i] || (turn > 0 && kinds[i][0] === 'round' && seven(a) && ['won', 'round'].includes(kinds[i][1]) ? 1 : 0)
      || (turn < 0 && kinds[i][1] === 'round' && seven(b) && ['won', 'round'].includes(kinds[i][0]) ? -1 : 0);
    if (!order) return { why: whyNot(cells, kinds[i]) };
    const [number, cell] = order > 0 ? [a, b] : [b, a];
    if (DATE.test(cell)) return { why: aDate(cell) };
    if (order < 0 && unit === 1 && !SAYS_WON.test(cell) && readWon(cell) < COST_LOW && readWon(cell) !== null) return { why: tooSmall(readWon(cell), WITH_HEAD) };
    return put(number, cell, unit);
  });
}

/** 번호나 금액 하나만 든 글인지. 칸 안에 붙이면 줄에 채워 넣는 것이라 그 자리에 그대로 들어가야 해요. */
export const isOneCell = said => !/[\n\t]/.test(said.trim()) && (!/\s/.test(said.trim()) || readWon(said) !== null);

/**
 * 붙여넣기 칸의 글(value)에서 고른 자리(from~to)에 said를 넣은 글 → {value, at: 커서 자리}. 붙인 글마다 빈 줄로 나눠요: 앞 줄 끝에 이어 붙지 않고,
 * 다른 시트의 줄을 앞 표의 머리줄로 읽지 않아요.
 */
export function pasteInto(value, from, to, said) {
  const rows = said.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '');
  const before = value.slice(0, from).replace(/\n+$/, '');
  const after = value.slice(to).replace(/^\n+/, '');
  const head = `${before && `${before}\n\n`}${rows}\n`;
  return { value: head + (after && `\n${after}`), at: head.length };
}

/**
 * 붙인 글 → {text, bad}. text는 서버가 읽는 '번호 ⇥ 입고가' 글이에요: 줄 자리는 그대로고, 머리줄과 안 넣는 줄은 빈 줄이에요. bad는 안 넣은 줄
 * {line, why}예요(한 번호에 입고가가 여러 개면 number도 있어요). 못 읽은 글은 서버로 안 보내요(손님의 글일 수 있어요). 빈 줄로 나눈 글은 따로 붙인 글이라 앞의 머리줄 · 단위를 안 써요.
 * note는 빈 줄로 나눈 글 하나에 있는 것이에요: tab 시트의 글 · phones 머리줄이나 폰 번호 · less 부가세가 빠졌다는 말.
 */
export function costPlan(text) {
  const { text: sent, bad } = planOf(text);
  return { text: sent, bad };
}

/** costPlan의 속: heads(Map: 줄 → 그 줄의 머리줄)도 줘요. */
function planOf(text) {
  const lines = linesOf(text);
  const start = () => ({ head: null, unit: null, rows: [], note: {} });
  const parts = [start()];
  for (const r of lines) {
    const now = parts.at(-1);
    if (!r.cells.length) {
      if (now.rows.length) parts.push(start());
      continue;
    }
    if (!r.cells.some(Boolean)) continue;
    const head = headOf(r);
    const unit = head ? null : unitLine(r);
    if (r.tab) now.note.tab = true;
    // 표 위나 아래에 따로 적은 '(단위: 원, VAT별도)'는 그 글의 모든 금액 이야기예요. 끝이 00인 일곱 자리는 합계일 때가 많아서 폰 번호로 안 세요
    if (head || r.cells.some(c => isSerial(c) && !/^\d{5}00$/.test(c))) now.note.phones = true;
    else if (taxOut(r.said)) now.note.less = true;
    if (head) parts.push({ head, unit: now.unit, note: now.note, rows: [] });
    else if (unit !== null) now.unit = unit;
    else now.rows.push(r);
  }
  // 폰 없이 그 말만 띄어 적었으면('부가세 별도입니다') 모든 글의 이야기로 봐요. 카톡은 한 글도 모델마다 띄어 적어서, 다른 카톡 글의 말도 봐요
  const says = parts.map(p => p.note).filter(n => n.less);
  const isLess = note => says.some(n => n === note || !n.phones || !(n.tab || note.tab));
  const sent = lines.map(() => '');
  const bad = [];
  const heads = new Map(parts.flatMap(({ head, rows }) => (head ? rows.map(r => [r.line, head]) : [])));
  const done = (rows, got) => got.forEach((g, i) => {
    if (g.why) bad.push({ line: rows[i].line, why: g.why, ...(g.turned && { turned: g.turned }) });
    else sent[rows[i].line - 1] = g.sent;
  });
  for (const { head, unit: above, note, rows } of parts) {
    const unit = head?.unit ?? above ?? 1;
    const why = (head && head.why) || (isLess(note) ? LESS_WON : null) || (Number.isNaN(unit) ? NO_UNIT : null);
    if (why) {
      done(rows, rows.map(() => ({ why })));
      continue;
    }
    const { table, got } = head ? byHead(rows, head, unit) : { table: [], got: [] };
    const loose = rows.filter(r => !table.includes(r));
    done(table, got);
    done(loose, byPair(loose, unit, loose.concat(head || []).some(r => r.tab && r.cells.length > 2)));
  }
  // 고쳐서 다시 붙인 글이 뒤에 있을 수 있어요: 서버는 먼저 나온 금액을 넣어서 여기서 막아요. 시트가 앞의 0을 지운 줄이 섞여도 같은 번호예요
  const wons = new Map();
  const keyOf = number => number.replace(/[\s-]/g, '').replace(/^0+/, '').toUpperCase();
  sent.forEach((said, i) => {
    const [number, won] = said.split('\t');
    if (won === undefined) return;
    const key = keyOf(number);
    wons.set(key, [...(wons.get(key) || []), { i, won }]);
  });
  // '119만으로 정정'이라고 다시 적은 번호는 먼저 적은 금액도 틀린 것이에요
  for (const b of bad.slice()) {
    const key = keyOf(b.turned || turnedNo(lines[b.line - 1].said) || '');
    delete b.turned;
    if (!wons.has(key)) continue;
    b.number = key;
    for (const { i, won } of wons.get(key)) {
      sent[i] = '';
      bad.push({ line: i + 1, number: key, why: `같은 번호의 입고가를 바꾼다는 말이 있어요(${fmtWon(Number(won))}). 맞는 입고가 하나만 남기고 붙여 주세요` });
    }
    wons.delete(key);
  }
  for (const [number, list] of wons) {
    const many = [...new Set(list.map(x => x.won))];
    if (many.length < 2) continue;
    for (const { i } of list) {
      sent[i] = '';
      bad.push({ line: i + 1, number, why: `같은 번호에 입고가가 여러 개예요(${many.map(w => fmtWon(Number(w))).join(' · ')}). 하나만 남기고 붙여 주세요` });
    }
  }
  return { text: sent.join('\n'), bad: bad.sort((a, b) => a.line - b.line), heads };
}

/** 입고가라는 말 없이 번호 하나와 금액을 적고 고친다고 한 줄이면 그 번호, 아니면 null. 이름이 있는 다른 금액(출고가 155만으로 변경)은 아니에요. */
function turnedNo(said) {
  if (!TURNED.test(said) || SAID_OTHER.test(said) || !hasWon(said)) return null;
  const numbers = numbersIn(said).filter(isSerial);
  return numbers.length === 1 ? numbers[0] : null;
}

/**
 * 머리줄이 있는 시트에서 부가세 이야기 때문에 못 넣는 줄들 → [{line, why, head}]. head는 머리줄이 한 말이라 그 표가 다 그렇다는 뜻이에요: 부가세를 따로 적은
 * 칸(VAT별도 · 부가세 포함 여부 X · 더 큰 VAT포함가)이 있으면 입고가 칸은 부가세를 뺀 금액이에요. 입고가라는 칸이 없는 표는 여기서 안 봐요.
 */
export function taxDoubts(text) {
  const { bad, heads } = planOf(text);
  return bad.filter(({ line }) => heads.has(line) && heads.get(line).cost !== undefined).map(({ line, why }) => ({ line, why, head: heads.get(line).why === why }))
    .filter(({ why, head }) => why === LESS_WON || /^부가세 칸/.test(why) || (!head && /^입고가 칸/.test(why)));
}

const SAID_COST = new RegExp(`${COST.source}${WON}`); // '입고가 950,000원'
const SAID_OTHER = new RegExp(OTHER.source); // '출고가 155만'
/** 글 속에서 돈이라고 알아볼 수 있는 금액(95만 · 950,000)이 있는지. 용량이나 쉼표를 찍은 폰 번호(1,234,567)는 아니에요. */
const hasWon = said => [...said.matchAll(new RegExp(`(?<![\\d.,A-Za-z가-힣-])${WON}(?![\\dA-Za-z-])`, 'g'))].map(m => m[0].trim().replace(/[.,]+$/, ''))
  .some(w => (SAYS_WON.test(w) || /\d,\d{3}/.test(w)) && readWon(w) >= COST_LOW && readWon(w) <= COST_HIGH && !(isSerial(w) && !/00$/.test(w)));

/**
 * [입고하기]에 붙인 글에서 금액을 꺼내요 → {costs: Map(번호 → 원), lost, maybe}. 돈이 틀리면 안 돼서 '입고가'라고 적고 번호와 한 줄에 있는 것만 넣어요.
 * lost: 입고가라고 적었는데 어느 폰의 것인지 모르는 줄의 수, no: 어느 폰의 것인지는 아는데 넣으면 안 되는 까닭들, maybe: 번호 곁의 금액인데 무슨 돈인지 안 적은 줄의 수. 시트(탭이 든 줄)는 읽개가 칸으로
 * 읽고, 여기서는 그 금액을 넣어도 되는지만 말해요. table: Map(줄 → {said, won} 또는 {said, why}). why는 넣으면 안 되는 까닭이에요(부가세가 빠졌거나, 어느
 * 칸이 입고가인지 몰라요). 번호를 몰라서 못 넣는 것은 까닭이 아니에요: 번호는 읽개가 더 잘 알아요. many: 입고가가 여러 개인 번호들(앞의 0은 뗐어요. 줄마다 말하지 않게 까닭에서는 빼요).
 */
export function costsSaid(text) {
  const costs = new Map(), table = new Map(), no = [];
  let lost = 0;
  let maybe = 0;
  const rows = linesOf(text).filter(r => r.tab || SAID_COST.test(r.said) || hasWon(r.said) || smallCost(r.said));
  const plan = rows.some(r => r.tab || SAID_COST.test(r.said)) ? planOf(text) : null;
  const [sent, whys] = plan ? [plan.text.split('\n'), new Map(plan.bad.map(b => [b.line, b.why]))] : [[], new Map()];
  const twice = new Map((plan ? plan.bad : []).flatMap(b => (b.number ? [[b.line, b.number]] : [])));
  for (const { line, tab, said, cells } of rows) {
    if (twice.has(line)) continue;
    if (tab) {
      const got = bySheet(said, cells, plan.heads.get(line), Number(sent[line - 1].split('\t')[1] || NaN), whys.get(line));
      if (got) table.set(line, { ...got, said: said.replace(/[\s-]/g, '').toUpperCase() });
    } else if (SAID_COST.test(said)) {
      const [number, won] = sent[line - 1].split('\t');
      const why = whys.get(line);
      if (/^\d+$/.test(won || '')) costs.set(number, Number(won));
      else if (why && !BY_NUMBER.test(why)) no.push(why);
      else lost += 1;
    } else if ((!SAID_OTHER.test(said) || smallCost(said)) && numbersIn(said).some(isSerial)) maybe += 1;
  }
  return { costs, lost, maybe, no, table, many: new Set(twice.values()) };
}

/** 번호를 모르거나 헷갈린다는 까닭. 시트의 번호는 읽개가 더 잘 알아서, 그 줄의 금액은 읽개를 따라요. */
const BY_NUMBER = /^(?:번호|일련번호|어느 칸이 번호)/;
/** 입고가라는 말 뒤의 숫자가 금액이 아닌 것(원가 12월 확정 · 입고가 3대 같음 · 원가 256GB 기준 · 입고가 12/20). */
const NOT_COST = /^\s?(?:[/%~]|-\s?\d|월|일(?![가-힣])|년|대(?![가-힣])|개|호|차|번|회|프로|[GT]B?(?![A-Za-z])|기가|테라)/i;

/** 머리줄 없는 표의 줄에 폰 번호 말고 금액으로 보이는 숫자(1170000)가 있는지. 송장 · 전화와 끝이 00인 갤럭시 번호 하나는 아니에요(날짜는 00으로 안 끝나요). */
const plainWon = cells => cells.some(c => /^[1-9]\d{4,6}$/.test(c) && kindOf(c, 1) === 'round' && cells.some(n => n !== c && isSerial(n) && kindOf(n, 1) !== 'round'));

/** 무슨 돈인지 말하지 않는 머리글(공급가 · 구매가 · 금액). 입고가일 수 있어서, 넣지는 않아도 말해요. */
const ANY_COST = /^(?:(?:구매|공급|도매|납품)(?:가격?|단가|금액|원가|가?액)|가격|금액)$/;

/** 시트의 줄 하나 → {won} · {why} · {open: 입고가인지 모르는 금액이 있어요}, 할 말이 없으면 null. won: costPlan이 넣은 금액(없으면 NaN), why: 안 넣은 까닭. */
function bySheet(said, cells, head, won, why) {
  // 비고 칸에 '입고가 117만'이라고 적은 것: 그 줄의 금액이 모두 같아야 넣어요
  const word = SAID_COST.exec(said);
  const told = word && !NOT_COST.test(said.slice(word.index + word[0].length)) ? bySaying(said, 1) : null;
  if (told && told.sent) {
    const v = Number(told.sent.split('\t')[1]);
    return won && won !== v ? { why: MANY_WON } : { won: v };
  }
  if (told) return BY_NUMBER.test(told.why) ? null : { why: told.why };
  const open = smallCost(said) || (head ? head.cost === undefined && cells.some((c, i) => ANY_COST.test(headName(head.cells[i] || '')) && readWon(c) >= COST_LOW)
    : (hasWon(said) || plainWon(cells)) && !SAID_OTHER.test(said)) ? { open: true } : null;
  if (!head || head.cost === undefined) return open;
  if (won) return won < COST_LOW ? { why: tooSmall(won, '125만처럼 단위까지 적어 붙여 주세요') } : won < COST_HIGH ? { won } : { why: TOO_MUCH };
  return !why || BY_NUMBER.test(why) || !cells[head.cost] ? open : { why };
}

/** 못 찾은 번호(4~6자리 숫자) 앞에 시트가 지운 0을 채운 글. 채울 것이 없으면 받은 글 그대로예요. */
export function zeroFilled(text, missing) {
  const short = missing.filter(n => /^\d{4,6}$/.test(n));
  return text.split('\n').map(line => (short.includes(line.split('\t')[0]) ? line.padStart(line.length + 7 - line.indexOf('\t'), '0') : line)).join('\n');
}

/** 못 읽은 줄 [{line, why}]의 글. 까닭이 같은 줄이 이어지면 한 줄로 말해요. */
export function badTexts(bad) {
  const runs = [];
  for (const { line, why } of [...bad].sort((a, b) => a.line - b.line)) {
    const last = runs.at(-1);
    if (last && last.why === why && last.to === line - 1) last.to = line;
    else runs.push({ from: line, to: line, why });
  }
  return runs.map(r => `${r.from === r.to ? r.from : `${r.from}~${r.to}`}번째 줄: ${r.why}`);
}
