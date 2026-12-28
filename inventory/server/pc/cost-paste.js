// [원가 대기]에 붙인 글에서 번호와 입고가를 꺼내요(설계 2026-12-23 4-3). 화면도 서버도 부르지 않아요.
// 돈이 틀리면 안 돼요: 입고가인지 모르거나 조금이라도 헷갈리는 금액은 넣지 않고 까닭을 말해요.
import { COST_HIGH, COST_LOW, fmtWon } from './logic.js';
import { isSerial, josa } from './paste-everywhere.js';
import { numbersIn, oneNumber, smallCost, tableText, tidy } from './paste-read.js';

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
const TWO_HEADS = '머리줄이 두 줄이라 어느 칸이 입고가인지 몰라요. 입고가 칸 하나만 남기고 붙여 주세요';
export const LESS_WON = "'부가세 별도' 같은 말이 있어서 입고가인지 알 수 없어요. 입고가가 맞으면 그 말을 빼고 붙여 주세요";
const TENTH = '부가세 칸이 입고가의 10%라 부가세를 뺀 금액으로 보여요. 맞는 입고가 하나만 남기고 붙여 주세요';
export const EACH_NO = '번호가 한 칸에 여러 개라 넣지 않았어요. 한 줄에 번호 하나씩 적어 붙여 주세요';
const rivalsOf = names => `입고가 칸이 여러 개라(${names.join(' · ')}) 넣지 않았어요. 하나만 남기고 붙여 주세요`;
const sumOver = won => `합계(${fmtWon(won)})가 입고가를 더한 것보다 딱 10% 많아요. 부가세를 뺀 금액인지 봐 주세요`;
const offWon = said => `할인하거나 정정한 금액이 따로 있어요(${said}). 맞는 입고가 하나만 남기고 붙여 주세요`;
const eachOf = n => `수량이 ${n}${/[2459]$/.test(n) ? '라서' : '이라서'} 한 대 값인지 알 수 없어요. 한 대 값만 남기고 붙여 주세요`;
const MENDS = '할인 · 정정 이야기예요. 위 입고가가 맞는지 봐 주세요';
const sumOff = won => `합계(${fmtWon(won)})가 입고가를 더한 것과 달라요. 위 입고가가 맞는지 봐 주세요`;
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
const lettersOf = cell => cell.replace(/[^0-9A-Za-z가-힣+%]/g, '').toUpperCase();
const outside = cell => lettersOf(cell.replace(/[([<][^)\]>]*[)\]>]?/g, ''));
/** 칸의 이름: 괄호와 기호는 빼요. 괄호뿐이면([입고가]) 그 속이에요. 읽개가 아는 이름을 여기서 모르면 멀쩡한 시트의 입고가를 막아요. */
const headName = cell => (outside(cell) || lettersOf(cell)).replace(/(가격?|단가|금액|원가)[만천]?원$/, '$1');
const nameKey = cell => (HEADS.find(([, r]) => r.test(headName(cell))) || [null])[0];
/** 칸의 쓰임. '입고가/비고'도 읽개처럼 입고가 칸이에요. 다른 돈도 적은 칸(입고가/출고가)은 어느 금액인지 몰라요. */
const headKey = cell => {
  const key = nameKey(cell);
  if (key || !cell.includes('/')) return key;
  const keys = cell.split('/').map(nameKey).filter(Boolean);
  return keys[0] === 'cost' && keys.every(k => k === 'cost') ? 'cost' : null;
};
/** 말이 더 붙은 입고가의 이름(최종입고가 · 입고가 변경): 입고가 칸과 같이 있으면 어느 것이 맞는지 몰라요. */
const MORE_COST = /.(?:입고|매입|사입)(?:가격?|단가|금액|원가)$|^(?:입고|매입|사입)(?:가격?|단가|금액|원가)(?:최종|변경|수정|조정|할인|인하|확정|\d)/;

/** 부가세까지 더한 금액일 수 있는 칸의 이름. */
const TOTAL = /^(?:(?:총|합|총합)(?:계)?(?:금?액)?|소?계|(?:세금)?계산서(?:금?액)?|공급대가|(?:결제|입금|청구|지급|지불|송금)(?:금?액)?)$/;

/**
 * 입고가 칸의 괄호 속 말 가운데 단위와 '부가세 포함'이 아닌 것. 남는 말이 있으면 무슨 돈인지 몰라요(VAT별도 · 출고가 · 12월). 빈칸으로 나눈
 * 머리줄에서는 '입고가 (VAT별도)'의 괄호가 다음 칸이에요.
 */
function asideOf(cells, i, tab) {
  const name = tab ? cells[i] : cells.slice(i).join(' ').replace(/ (?![([<]).*/, '');
  return outside(name) ? oddWords((name.match(/[([<][^)\]>]*[)\]>]?/g) || []).join('')) : '';
}
/** 단위 · 단가 · '부가세 포함'을 뺀 나머지 말. */
const oddWords = said => said.replace(/\s/g, '').replace(/[()[\]<>,·/]|단위[:=]?|단가|[만천]?원|[만천]|[₩￦\\]|KRW|(?:VAT|부[가과](?:가치)?세)(?:10%)?포함가?/gi, '');

/** 부가세나 할인을 빼기 전의 금액이라는 칸 이름(공급가액 · 할인전 · 기존가). */
const BEFORE = /공급가액|세전|(?:할인|인하|변경|정정|수정|조정|네고) ?전|^이전|^기존|^정상 ?가|^정가|소매/;
/**
 * 머리줄 바로 아랫줄이 입고가 칸을 말로 또 갈랐는지(단가 아래의 '출고 · 입고' · '할인전 · 할인후'). 단위 · '부가세 포함' · 입고가라는 말과, 번호를 아직 안
 * 적은 폰의 줄(버즈 · 미정)은 아니에요. 말이 한마디뿐이면(현금가 · 대당 · 필수) 그 칸을 풀어 적은 것이고, 다른 돈(출고)이나 '별도 · 공급가액 · 할인전'만 까닭이에요.
 */
function splits(head, { tab, cells }) {
  const word = oddWords(cells[head.cost] || ''), under = cells.filter((c, i) => c && (i === head.cost || !head.cells[i] || MONEY_HEADS.includes(head.keys[i]))).length;
  return tab && head.tab && (under > 1 || Boolean(word.match(NAMED)) || LESS.test(word) || BEFORE.test(word)) && /[A-Za-z가-힣]/.test(word) && !/^(?:입고|매입|사입)$/.test(word) && headKey(word) !== 'cost' && !cells.some(c => /\d/.test(c))
    && cells.every((c, i) => !c || !head.cells[i] || MONEY_HEADS.includes(head.keys[i]) || headKey(c));
}

/** 번호로 보이는 칸. 규칙 밖의 옛 번호(T101)도요. */
const isNo = cell => isSerial(cell) || /^(?=.*\d)(?=.*[A-Za-z])[A-Za-z0-9-]{4,40}$/.test(cell);
/** 번호이거나, 앞의 0이 빠진 번호일 수 있는 칸. */
const likeNo = cell => isNo(cell) || /^\d{4,7}$/.test(cell);
/** 번호 칸에 폰의 번호가 있는지(4100199 · GPTEST0002 불량 · 4100199 외 1대 · 끝 0199). 계좌 · 날짜 · '총 2대' 같은 메모의 숫자는 아니에요. */
const phoneIn = cell => likeNo(cell) || numbersIn(cell).some(isSerial) || /(?:끝|뒤|뒷자리|뒷번호)[^\S\n]*\d{3,7}(?!\d)/.test(cell);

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
  if (!known || cells.filter(Boolean).length < 2 || cells.some(c => isSerial(c) || readWon(c) !== null) || (!tab && [...said.matchAll(AMOUNT)].some(m => wonsIn(m[2]).length))) return null; // '단가 115만으로 변경'은 말이에요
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
    why = rivalsOf(rivals);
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

/** 표의 단위만 적은 줄('(단위: 천원)')이면 그 단위, 아니면 null. 숫자에 붙은 만원 · 천원(3만원 할인 (구두) · 총 366만3천원 (3대))은 금액이지 단위가 아니에요. */
function unitLine({ said, cells }) {
  const beside = cells.filter(c => /^[([<].*[)\]>]$/.test(c));
  if (cells.some(isNo) || !(/단위/.test(said) || beside.length)) return null;
  // 깎는 말이 있으면(만원 할인 (구두)) 괄호 안의 단위만 봐요
  return unitSaid(/단위/.test(said) ? said : (CUT_SAID.test(said) ? beside.join(' ') : said).replace(/(?:\d[\d,.]*|[일이삼사오육칠팔구십]+) ?[천백십]?[만천백](?: ?\d[\d,천백십]*)*원?/g, ' '));
}

// ───────── 번호와 입고가 짝짓기 ─────────

/** 번호 칸과 금액 칸 → 보낼 줄이나 까닭. 번호와 금액으로 읽은 것만 보내요: 손님의 이름 · 전화 · 주민번호가 섞여 있을 수 있어요. */
function put(cell, won, unit) {
  const number = oneNumber(cell) || (isNo(cell) || /^\d(?:-?\d){0,6}$/.test(cell) ? cell : null);
  const v = wonIn(won, unit);
  if (!number) return { why: numbersIn(cell).filter(isSerial).length > 1 ? EACH_NO : v !== null && /\d/.test(cell) ? NOT_NUMBER : NO_NUMBER };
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

/**
 * 여러 대의 값이라는 말(2대 합계 · 2EA 총액 · 3대분입니다 · 두 대 값 · 합계(2대))이면 그 대수, 아니면 0. 그냥 대수(2대 입고)와 한 대 값이라는 말(2대 가격 동일 · 2대 금액
 * 확인), 유심 · 케이스의 값(유심 2개 가격)은 아니에요.
 */
const MANY = '([2-9]|[1-9]\\d|[두세네]) ?(?:대|개|EA)', SAME = '(?! ?(?:금액|가격)? ?(?:이|은|는|가|도)? ?(?:동일|같|맞|확인))';
const SUMS = new RegExp([`(?<![\\d./-])${MANY} ?(?:(?:도|총)?합(?:계|산(?! ?[배발]송))?(?![가-힣])${SAME}|(?:도|총)?합(?:계|산)(?=임|입|이|예)|합[친쳐]|총 ?금?액|(?:값|가격|금액)${SAME}|[분치](?=[^가-힣]|입니|이에|이라|임|예요|$)(?! ?(?:금액|가격)? ?(?:동일|같|중(?![가-힣])|배송|발송)))`,
  `(?:합계 ?\\(|총 ?금?액 ?\\(?) ?${MANY}(?![가-힣])`].join('|'), 'i');
/** 대수를 센 말인지 더한 값인지 모르는 말(합계 3대 · 2대 합계 확인). 넣고 말해요. */
const COUNTED = new RegExp(`합계 ?${MANY}(?![가-힣])|(?<![\\d./-])${MANY} ?합계`, 'i');
const phonesOf = said => said.replace(SIDE_COUNT, ' ');
const sumOf = said => {
  const [, one, two] = SUMS.exec(phonesOf(said)) || [], n = one || two;
  return n ? Number(n) || '두세네'.indexOf(n) + 2 : 0;
};

/** 수량을 적은 칸(oddIn의 look): 다른 금액이 아니라 대수라서 말이 달라요. */
const COUNTS = '수량 칸에';
/** 두 금액이 같은지. 만 원에서 반올림한 표도 있어서, 10원과 0.5% 가운데 큰 것까지예요. */
const close = (won, want) => Math.abs(won - want) <= Math.max(10, want * 0.005);

/**
 * 머리줄이 있는 줄들 → {table: 그 표의 줄, got: 줄마다의 답, wons: 번호가 있는 줄의 입고가들}. 칸이 더 많거나 번호가 다른 칸에 있는 줄은 다른 시트의 줄이라 빼요.
 * 답의 odd는 번호가 아니라 돈이 이상하다는 까닭이라는 표시예요.
 */
function byHead(rows, head, unit) {
  const { keys, cost } = head;
  // 탭이 없는 글은 빈칸으로 나눠서, 두 칸일 때만 어느 칸인지 알아요
  const near = cost === undefined ? [] : rows.filter(r => r.tab === head.tab && (r.tab ? r.cells.slice(keys.length).every(c => !c) : keys.length === 2 && r.cells.length === 2));
  const no = serialCell(near, keys);
  const table = near.filter(({ cells }) => no < 0 || likeNo(cells[no] || '')
    || !cells.some((c, i) => !MONEY_HEADS.includes(keys[i]) && isSerial(c)));
  const twins = keys.flatMap((k, i) => (k === 'serial' ? [i] : []));
  const numbered = ({ cells }) => (no < 0 ? cells.some(isSerial) : /\d/.test(cells[no] || '') && !SUM_CELL.test(cells[no]));
  const why = oddIn(table, head, unit, no);
  return {
    table,
    wons: table.filter(numbered).map(r => wonIn(r.cells[cost] || '', unit)).filter(v => v > 0),
    got: table.map(r => {
      const { cells } = r;
      // 번호 없는 합계 줄의 수량 · 금액은 어느 폰의 이야기도 아니에요
      const odd = numbered(r) && cells[cost] ? why(r) : null;
      if (odd && odd.why) return { ...odd, odd: true, same: cells[no] };
      if (no < 0) return { why: "번호 칸을 못 찾았어요. 머리줄을 '일련번호'로 고쳐 붙여 주세요" };
      if (keys[no] === 'serial' && new Set(twins.map(i => oneNumber(cells[i] || '')).filter(Boolean)).size > 1) {
        return { why: `번호 칸이 여러 개라(${twins.map(i => head.cells[i]).join(' · ')}) 넣지 않았어요. 하나만 남기고 붙여 주세요` };
      }
      if (!/\d/.test(cells[no] || '')) return { why: NO_NUMBER };
      return cells[cost] ? { ...put(cells[no], cells[cost], unit), ...odd } : { why: NO_WON };
    }),
  };
}

/** 한 표(table)의 줄마다 입고가 칸의 금액을 넣으면 안 되는 까닭을 주는 함수: 부가세를 뺐거나, 할인 · 정정하기 전이거나, 여러 대의 값이에요. no: 번호 칸. */
function oddIn(table, head, unit, no) {
  const { keys, cost } = head, names = head.cells.map(headName);
  const wonAt = (r, i) => wonIn(r.cells[i] || '', unit);
  const known = head.cells.map(c => Boolean(c.match(NAMED)));
  const other = head.cells.map((c, i) => known[i] || SIDE.test(c) || /고객|손님/.test(c)); // 다른 돈 · 손님의 칸이에요
  const open = head.cells.map((c, i) => i !== cost && i !== no && (!other[i] || /^(?:정산(?!금$)|차액)/.test(names[i])) && (!keys[i] || keys[i] === 'money') && !NOTE_HEAD.test(names[i]) && !TOTAL.test(names[i]) && !NOT_OPEN.test(names[i]));
  // 부가세 이야기를 적는 칸(부가세 포함 여부 · VAT포함가). 출고가(VAT포함)는 다른 금액이에요
  const taxes = head.cells.map((c, i) => i !== cost && !known[i] && (keys[i] === 'tax' || Boolean(c.match(VAT))));
  // 한 줄에 적은 폰의 수: 수량 칸이거나, 한 칸에 이어 적은 번호의 수예요
  const count = names.findIndex(n => /^(?:(?:입고|매입|주문|발주|판매|단위|총|출고|납품|공급|발송|거래)?(?:수량|대수|댓수|개수|갯수)(?:EA|대|개)?|EA|QTY|매수|수|대|개)$/.test(n)), model = names.findIndex((n, i) => !keys[i] && /모델|기종|품[명목]|상품|제품/.test(n));
  const inCell = new Map(table.map(r => [r, countNo(r.cells[no] || '')]));
  const phones = new Map(table.map(r => [r, Math.max(Number((/^(?:x ?)?(\d{1,3})(?:\.0+)? ?(?:대|개|EA)?$/i.exec(r.cells[count] || '') || [])[1] || 1), inCell.get(r))]));
  const owed = names.some(n => /미수|잔금|잔액|외상|미납/.test(n)); // 일부만 보낸 돈을 적는 표예요
  const both = i => table.filter(r => wonAt(r, cost) > 0 && wonAt(r, i) > 0);
  // 'VAT포함가'나 부가세 칸 곁의 합계가 더 크면 입고가 칸은 부가세를 뺀 금액이에요
  const more = i => both(i).some(r => wonAt(r, i) > wonAt(r, cost) * phones.get(r));
  // 부가세 칸이 없으면 여러 대의 합계일 수 있어서, 딱 10% 더 클 때만이에요. 이름이 합계가 아니면(+VAT · 이름 없는 칸) 모든 줄이 그럴 때만이에요
  const isTenth = i => r => [1, phones.get(r)].some(n => close(wonAt(r, i), wonAt(r, cost) * n * 1.1));
  const tenth = (i, total) => !known[i] && !/소매|권장/.test(names[i]) && (total || /^(?:금액|가격)$/.test(names[i]) ? both(i).some(isTenth(i)) : i !== no && !/번호|코드|일자|날짜/.test(names[i]) && both(i).length > 0 && both(i).every(isTenth(i)));
  const isFull = (c, i) => {
    const total = TOTAL.test(names[i]);
    return i !== cost && ((((taxes[i] && /포함/.test(c)) || (total && keys.includes('tax'))) && more(i)) || tenth(i, total));
  };
  const said = /포함/.test(head.cells[cost]), full = said ? -1 : head.cells.findIndex(isFull);
  return r => {
    const { cells } = r, won = wonAt(r, cost), n = phones.get(r);
    let look = null;
    if (full >= 0) return { why: rivalsOf([head.cells[cost], head.cells[full] || '이름 없는 칸']) };
    // 부가세가 든 금액의 부가세는 11분의 1이에요
    if (!said && won > 0 && taxes.some((t, i) => t && [1, n].some(k => close(wonAt(r, i), won * k * 0.1)))) return { why: TENTH, row: true };
    for (const [i, c] of cells.entries()) {
      if (i === cost || i === no || !c) continue;
      const off = offAt(head.cells[i] || '', c, won, unit, owed);
      if (off) return { why: offWon(`${head.cells[i]} ${fmtWon(off)}`), row: true };
      if (open[i] && won > 0) {
        const v = wonsIn(plainly(c.replace(/^[-+△▲▼(\s]+|[)\s]+$/g, '')))[0] || 0;
        if (v && v !== won && !close(v * 1.1, won) && (!known[i] || /^차액/.test(names[i]) || v > won * 0.85)) look = { where: `${head.cells[i]} 칸에`, said: fmtWon(v) };
      }
      if (keys[i] || !(won > 0)) continue;
      const told = costIn(c, won);
      if (told) return { why: told.why, row: true, ...(told.turned && { turned: oneNumber(cells[no] || '') || '' }) };
      if (sumOf(c)) return { why: eachOf(sumOf(c)), row: true };
      if (COUNTED.test(phonesOf(c))) look = look || { where: COUNTS, said: brief(c) };
      const says = other[i] ? '' : noteSays(c, won);
      if (says === 'off' && !taxOut(c)) return { why: offWon(brief(c)), row: true };
      if (says && NOTE_HEAD.test(names[i])) look = { where: '비고에', said: brief(c) };
    }
    // 한 대 값이라고 적었거나(단가), 다른 칸이 그 금액 × 수량이면 한 대 값이에요
    const unitPrice = /단가/.test(head.cells[cost]) || cells.some((c, i) => i !== cost && i !== no && close(wonAt(r, i), won * n));
    // 수량을 비운 아랫줄의 폰에도 금액이 있으면 그 모델의 대수예요. 아랫줄이 다른 모델이면 이 줄의 대수고요
    const each = () => { const next = table[table.indexOf(r) + 1]; return inCell.get(r) < 2 && next && !next.cells[count] && (!next.cells[model] || next.cells[model] === cells[model]) && wonAt(next, cost) > 0 && /\d/.test(next.cells[no] || ''); };
    // 그 모델의 대수를 줄마다 적은 표(세 줄이 모두 3): 줄의 수가 그 대수와 똑같으면 한 줄이 한 대예요. 그래도 합계일 수 있어서 말해요
    const whole = () => { const same = table.filter(x => phones.get(x) === n && inCell.get(x) < 2 && (model < 0 || x.cells[model] === cells[model])); return same.length === n && same.every(x => { const next = table[table.indexOf(x) + 1]; return wonAt(x, cost) > 0 && /\d/.test(x.cells[no] || '') && !(next && !next.cells[count] && (!next.cells[model] || next.cells[model] === x.cells[model]) && !wonAt(next, cost) && phoneIn(next.cells[no] || '')); }); };
    // 표가 스스로 여러 대의 값이라고 해요: '…금액' 칸(단가 × 수량) · 옆 칸 × 대수가 이 금액 · 출고가보다 큼 · 합계 줄이 그 위의 줄들을 더한 것보다 훨씬 작음(택배비 · 할인 · 케이스 · 번호 없는 폰의 줄은 합계가 아니에요)
    const bundled = () => {
      let sum = 0, once = 0, rest = 0, short = false, fits = false;
      for (const x of table) {
        // 반품 · 선입금을 뺐거나 번호 없는 폰을 더한 합계면(even) 줄마다 적은 금액이 한 대 값이 맞아요. 한 번씩만 더한 것(once)이 더 잘 맞으면 아니에요
        const v = wonAt(x, cost), words = x.cells.join('').replace(/[^A-Za-z가-힣]/g, ''), even = rest > 0 && [rest, -rest].some(y => close(v, sum + y) && [rest, -rest].every(z => Math.abs(v - sum - y) < Math.abs(v - once - z)));
        if (/\d/.test(x.cells[no] || '')) { sum += v || 0; once += (v || 0) / phones.get(x); }
        else if (v > 0 && (!words || /합계|총|소계|^계(?![좌약정산])|^합$|TOTAL|SUM|토탈|도합/i.test(words))) { short = short || v < sum * 0.85 || (!even && Math.abs(v - once) < Math.abs(v - sum)); fits = fits || (sum > 0 && close(v, sum)); sum = once = rest = 0; }
        // 청구금액 · 입금하실 금액은 선입금을 빼고 적기도 해서, 한 번씩만 더한 금액과 똑같을 때만 여러 대의 값이에요
        else if (v > 0 && /청구|입금하실|입금할|보내실/.test(words)) { short = short || (!even && once < sum && close(v, once)); fits = fits || (sum > 0 && close(v, sum)); }
        else rest += Math.abs(wonIn((x.cells[cost] || '').replace(/^[-△▲▼(\s]+|[)\s]+$/g, ''), unit) || 0);
      }
      return short || (!fits && /[금가]?액$/.test(names[cost])) || cells.some((c, i) => i !== cost && i !== no && i !== count && wonAt(r, i) > 0
        && ((!known[i] && close(wonAt(r, i) * n, won)) || (/^(?:출고|소비자)(?:가|단가|금액)/.test(names[i]) && wonAt(r, i) < won)));
    };
    if (n > 1 && !unitPrice && !each() && (won === null || won > 0) && (cells[count] || /[금가]?액$/.test(names[cost]))) {
      if (bundled() || !whole()) return { why: eachOf(n), row: true };
      look = look || { where: COUNTS, said: String(n) };
    }
    // 비고 칸의 'VAT별도'와 부가세 칸의 '별도' · 'X' · '아니오'는 그 폰의 입고가 이야기예요. 이름 없는 칸이나 '과세' 칸에 '별도'만 적기도 해요
    const less = cells.some((c, i) => taxOut(c) || (LESS.test(c) && (head.cells[i] || '').match(VAT)) || (/^(?:(?:과세|세금|TAX)(?:여부|구분)?|(?:세금)?계산서)?$/.test(names[i]) && /^(?:별도|따로|미포함|불포함|제외)$/.test(c))
      || (/^(?:부가(?:가치)?세액?|세액|세금|VAT|TAX|(?:세금)?계산서)$/.test(names[i]) && /^10 ?%$/.test(c)) || (taxes[i] && c === '무') || (taxes[i] && !WON_CELL.test(c) && taxOut(`부가세 포함 ${c.replace(/^포함/, '')}`)));
    return less ? { why: LESS_WON, row: true } : look && { look };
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
/** 깎거나 고친 금액의 칸 이름. 리베이트일 때가 많은 '정산금'은 아니에요. */
const OFF = /할인|정정|변경|수정|조정|차감|인[하상]|최종|정산(?:가|단가)|실(?:입금|결제|지급)|(?:적용|확정|실)단가|확정가|네고|에누리|공제|감액|(?<![A-Z])DC/;
/** 그 낱말이 있어도 입고가를 고친 금액이 아닌 칸: 다른 돈(출고가할인 · 요금할인) · 깎기 전 · 날짜 · 사유 · 번호 · 사람. */
const NOT_OFF = new RegExp(`${NAMED.replace('정산|', '')}|카드|약정|결합|제휴|고객|손님|유심|보험|선약|월할인|가족|복지|정산금|세액|소득|전(?:가격?|단가|금액)?$|일시?$|일자|날짜|사유|여부|번호|코드|쿠폰|색|모델|율$|%|[자처]$|매장|횟수|차수`);
/** 폰 값이 아닌 것(유심비 할인 · 정책 · 버즈). */
const SIDE = /유심|택배|퀵|배송|케이스|필름|보험|충전|카드|요금|약정|결합|제휴|적립|포인트|쿠폰|정책|기변|번이|버즈|워치|패드/;
const SIDE_COUNT = new RegExp(`(?:${SIDE.source})[가-힣]* ?${MANY}`, 'gi');
/** 말을 적는 칸의 이름. 이름 없는 칸도 비고예요. */
const NOTE_HEAD = /^$|비고|메모|특이|참고|내용|기타|사유|설명|전달|상세|상태|확인|REMARK|NOTE|MEMO|COMMENT/;
/** 이 폰의 다른 입고가가 아닌 줄 아는 돈 칸(입고가와 달라도 말하지 않아요): 매입가 · 정가 · 안 낸 돈 · 매출 · 이익 · 다른 때의 값 · 비율 · 번호 · 날짜. */
const NOT_OPEN = /^(?:매입|사입)(?:가격?|단가|금액|원가)?$|^(?:월|신규|개통|유지비|가입비|부가서비스)|^매출액?$|[이수손]익|재고(?!보상)|누적|누계|잔고|사은품|물류|중고|최[저고]가|평균|전일|전주|전월|이전|직전|소매|권장|(?<![가-힣])정가|시중|미수|잔금|잔액|외상|미납|선납|선금|입금|(?<![가-힣])출금|보증|수수료|율$|%|번호|코드|일자|날짜|[일월]$|시간|색|모델|용량|수량|대수|개수|갯수/;
/** 화면에 보일 만큼 자른 글. 전화 같은 긴 숫자는 가려요. */
const brief = said => { const t = said.replace(/\d{2,4}-\d{3,4}-\d{4}|\d{8,}/g, '…').replace(/\s+/g, ' ').trim(); return t.length > 30 ? `${t.slice(0, 29)}…` : t; };
/**
 * 할인 · 정산가 칸(head)에 적은, 입고가(won)와 다른 금액. 합계 · 금액이 입고가보다 작아도(절반은 넘게) 깎은 금액이에요: 부가세를 뺀 금액이거나 괄호에 다른
 * 돈이라고 적었거나(금액(출고가)) 미수금 칸이 있는 표(owed)의 입금액이면 아니에요. 없으면 0.
 */
function offAt(head, cell, won, unit, owed) {
  const name = headName(head), total = (TOTAL.test(name) || name === '금액') && !head.match(NAMED) && !(owed && /^(?:결제|입금|청구|지급|지불|송금)/.test(name));
  if (!total && (!OFF.test(name) || NOT_OFF.test(lettersOf(head)))) return 0;
  const bare = cell.replace(/^[-+△▲▼(\s]+|[)\s]+$/g, '').replace(/ ?(?:할인|차감|인하|DC)$/i, '');
  // 돈의 이름(합계 · 할인 · …가 · …액)이면 작은 금액도, 끝이 00이 아닌 금액도 봐요. '최종확인 1223'은 날짜, '변경 1234567'은 번호예요
  const sure = total || /할인|차감|인[하상]|DC|[가액금]$/.test(name);
  if (!sure && (DATE.test(bare) || (isSerial(bare) && !/00$/.test(bare)))) return 0;
  const v = wonIn(bare, unit);
  if (!(v > 0) || !(won > 0) || v === won) return 0;
  if (total) return v < won && v > won * (/^(?:입금|청구|지급|지불|송금)/.test(name) ? 0.85 : 0.5) && !close(v * 1.1, won) ? v : 0; // 입금액은 일부만 보낸 돈일 때가 많아요
  return sure || v >= COST_LOW || /[,만천원]/.test(bare) ? v : 0;
}
/** 금액에 안 든 돈이 있다는 말. 금액 바로 곁에서만 봐요(유심 별도). */
const LESS = /별도|제외|미포함|불포함/;
/**
 * 부가세라는 말(줄여 적은 '부가 별도' · '세금 별도'와 흔히 틀리게 적는 '부과세'도요)과, 바로 뒤의 '포함'(까지 포함 · (10%) 포함 · 모두 포함).
 * 괄호 속의 'VAT X'는 띄어쓰기를 떼서 VATX예요.
 */
const VAT = /부[가과](?:가치)?세|(?<![가-힣])세액(?!공제)|(?<![A-Z])V\.?A\.?T(?![A-WYZ])|(?<![가-힣])(?:부가|세금?)(?= ?(?:별도|따로|제외|[미불]?포함))/gi;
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
/**
 * 부가세를 뺐다고 다르게 적는 말: 세전 · V별도 · 부별 · V- · 10% 별도 · 계산서 별도(발행 시 10%) · 공급가액 기준. 모델(V50 · TV+)과 '계산서 별도 발행', '10% 추가
 * 할인'은 아니에요.
 */
const TAX_OFF = new RegExp(['(?<![가-힣])세전', '(?<![A-Z\\d])V ?(?:별도?(?=[^가-힣]|입|이|예|임|$)|-(?![\\dA-Z]))', '(?<![가-힣\\d]|\\d )부 ?별도?(?=[^가-힣]|입|이|예|임|$)', '(?<![A-Z])TAX ?(?:별도|따로)',
  '(?<![\\d가-힣])(?:10|십) ?(?:%|프로|퍼센트) ?(?:별도|따로|추가(?! ?(?:할인|적립|쿠폰|증정|지원)))', '\\+ ?10 ?(?:%|프로)(?! ?(?:할인|적립|쿠폰|증정|지원|마진|인상))',
  '계산서 ?(?:별도(?=[^가-힣 ]|입|이|예|임| ?\\d| ?$)|[가-힣 ]{0,8}(?:VAT|부가세|추가|별도)? ?\\+? ?10 ?(?:%|프로|퍼센트))', '공급가액? ?기준', '공급가액 ?(?:임(?![가-힣])|입니다|이에요|예요)'].join('|'), 'i');
/** 카드로 낼 때만 더하는 10%. 적은 입고가의 부가세 이야기가 아니에요. */
const CARD_TEN = /카드[가-힣]{0,6} ?(?:결제)?[가-힣]{0,4} ?(?:시|하시면)?[는엔]? ?\+? ?10 ?(?:%|프로|퍼센트) ?(?:별도|추가)?/g;
const says10 = text => TAX_OFF.test(text.replace(CARD_TEN, ' '));
/** 부가세가 들었다고 하지 않은 부가세 이야기나 세전이 있는지. 줄 어디에 적어도 그 금액 이야기예요. */
export const taxOut = text => says10(text) || [...text.matchAll(VAT)].some(m => {
  const rest = text.slice(m.index + m[0].length);
  const has = VAT_IN.exec(rest);
  return !has || NOT_IN.some(r => r.test(rest.slice(has[0].length)));
});
/** 부가세가 빠졌다고 또렷이 적은 말인지(VAT별도 · 세전). 머리줄의 '부가세' · '부가세 포함 여부'는 칸의 이름이에요. */
const saysLess = text => says10(text) || (taxOut(text) && (LESS.test(text) || /비포함/.test(text)));
/** 부가세 금액만 적은 줄(세액 190,000)이면 그 금액, 아니면 null. 표 아래의 세액은 입고가의 10%일 수도, 부가세가 든 금액의 11분의 1일 수도 있어요. */
function taxIn({ tab, said: row, cells }) {
  const full = cells.filter(Boolean), said = tab && full.length === 2 && WON_CELL.test(full[0]) ? `${full[1]} ${full[0]}` : row; // 입고가 칸이 맨 앞인 표
  const m = new RegExp(`(?:부[가과](?:(?:가치)?세)?|세액|세금|(?<![A-Z])TAX|V\\.?A\\.?T|^\\+)(?:금?액)?\\s*[:=]?\\s*(${WON})`, 'i').exec(said);
  return m && !taxOut(said.replace(m[0], ' ')) && !LESS.test(said) ? readWon(m[1].replace(/[.,]+$/, '')) : null;
}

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
    // '5만 할인된 금액임' · '고객 할인 5만'은 이 금액을 바꾼다는 말이 아니에요
    const change = !/에서|부터|까지|[→⇒➡▶↑↓~]|[-=]>/.test(near) && (DONE.test(x.tail) || NOT_OURS.test(near)) ? null : CHANGE.exec(near) || /^ ?\(? ?[-△▲▼] ?\d[\d.]*(?:,\d{3}| ?[만천원])+\)?/.exec(near);
    if (change) return { turned: number, why: `금액이 바뀐다는 말이 있어서 넣지 않았어요(${x.won}${near.slice(0, change.index + change[0].length)}). 입고가 하나만 남기고 붙여 주세요` };
    // 입고가의 금액은 빼고 봐요: '부가세 포함 입고가 28만'은 부가세가 든 금액이에요
    if (LESS.test(x.aside + near) || taxOut(more) || said.some(y => taxOut(y.aside))) return { why: LESS_WON, same: number };
    x.v = wonIn(x.won, x.unit);
    if (x.v === null || !ENDS.test(x.tail)) return { why: notRead(glued) };
    if (restOf(x)) return { why: notRead(x.won + restOf(x)) };
    wons.add(x.v);
  }
  const [{ won, v }] = costs;
  const sum = [...more.matchAll(new RegExp(`(?:합계|총액|총금액|소계|계산서금액|결제금액|입금액)(?:은|는)? ?[:=]? ?(${WON})`, 'g'))].map(m => readWon(m[1].replace(/[.,]+$/, ''))).find(x => Math.abs(x - v * 1.1) <= 10);
  if (sum) return { why: sumOver(sum), odd: true, same: number };
  if (sumOf(more)) return { why: eachOf(sumOf(more)), odd: true, same: number };
  // 줄의 나머지(단가 5만 인하 · 수정가 115만)를 비고처럼 봐요. '5만 할인해서 입고가 120만'은 이미 깎은 금액이에요
  const parts = more.replace(new RegExp(more.split(/[\s,/|:()]+/).find(w => isSerial(w) && oneNumber(w) === number) || '$^'), ' | ').split(' | ').map(x => x.trim()).filter(Boolean);
  const lead = line.slice(0, line.indexOf(costs[0].all)).trim();
  const told = parts.filter(x => !(lead.endsWith(x) && /(?:해서|하여|빼[고서]|뺀|후)$/.test(x))).map(x => [noteSays(x, v), brief(x)]), off = told.find(x => x[0] === 'off');
  // '최종입고가 125만'처럼 앞에 말이 붙은 입고가가 또 있으면 어느 것이 맞는지 몰라요. 다른 금액이 있어도 다른 돈이거나 이미 깎은 말이면 괜찮아요
  if (new Set(costs.map(x => x.v)).size > 1 || (wons.size > 1 && told.some(x => x[0])) || /(?:입고|매입|사입) ?(?:가|단가|금액)/.test(more)) return { why: MANY_WON };
  if (off) return { why: offWon(off[1]), odd: true, same: number };
  const looks = [...told.filter(x => x[0]).map(x => x[1]), ...said.filter(x => x.won && !costs.includes(x) && wonIn(x.won, x.unit) !== v).map(x => `${x.word} ${x.won}`)];
  return v < COST_LOW && v > 0 && !SAYS_WON.test(won) ? { why: tooSmall(v, '125만처럼 단위까지 적어 붙여 주세요') }
    : { sent: `${number}\t${v}`, ...(looks.length ? { look: { where: '입고가 곁에', said: looks[0] } } : COUNTED.test(phonesOf(more)) && { look: { where: COUNTS, said: '' } }) };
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
 * {line, why}예요(한 번호에 입고가가 여러 개면 number도 있어요). look은 넣지만 비고나 그 줄에 다른 금액이 있는 것들(looksText로 말해요)이고, 없으면 없어요. 못 읽은 글은 서버로 안 보내요(손님의 글일 수 있어요). 빈 줄로 나눈 글은 따로 붙인 글이라 앞의 머리줄 · 단위를 안 써요.
 * note는 빈 줄로 나눈 글 하나에 있는 것이에요: tab 시트의 글 · phones 머리줄이나 폰 번호 · less 부가세가 빠졌다는 말.
 */
export function costPlan(text) {
  const { text: sent, bad, look } = planOf(asSheet(text));
  return { text: sent, bad: bad.map(({ odd, row, ...b }) => b), ...(look.size && { look: [...look.values()] }) };
}

/** 쉼표 · 세로줄로 나눈 표는 탭으로 나눈 글로 바꿔요. 칸 안에서 줄을 바꾼 표는 까닭을 말할 줄 자리가 달라져서 받은 글 그대로 봐요. */
function asSheet(text) {
  const sheet = text.includes('\t') ? '' : tableText(text).replace(/[\uE000-\uF8FF]/g, '');
  return sheet && sheet.split('\n').length === tidy(text).split('\n').length ? sheet : text;
}

/** costPlan의 속: heads(Map: 줄 → 그 줄의 머리줄)와 look(Map: 줄 → 다른 금액 {where, said})도 줘요. bad의 odd는 돈이 이상하다는 까닭, row는 그 가운데 그 줄만의 이야기예요. */
function planOf(text) {
  const lines = linesOf(text);
  const start = () => ({ head: null, unit: null, rows: [], note: {} });
  const parts = [start()];
  const taxed = []; // 부가세 금액만 적은 줄: 그 금액과 그 줄이 있는 글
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
    else if (taxIn(r)) taxed.push({ note: now.note, tax: taxIn(r) });
    else if (taxOut(r.said)) now.note.less = true;
    // 머리줄이 이어서 두 줄이면(단가 아래의 '출고가 · 입고가') 아랫줄의 이름이 맞아요
    if (head) parts.push({ head: now.head && !now.rows.length ? { ...head, two: true } : head, unit: now.unit, note: now.note, rows: [] });
    else if (unit !== null) now.unit = unit;
    else if (now.head && !now.rows.length && !taxOut(r.said) && splits(now.head, r)) now.head = { ...now.head, why: now.head.why || TWO_HEADS };
    else now.rows.push(r);
  }
  const read = parts.map(({ head, unit: above, note, rows }) => {
    const unit = head?.unit ?? above ?? 1;
    const why = (head && head.why) || (Number.isNaN(unit) ? NO_UNIT : null);
    if (why) {
      const no = head && head.why ? serialCell(rows, head.keys) : -1;
      return { head, note, unit, rows, why, got: rows.map(r => ({ why, odd: Boolean(head && head.why), same: r.cells[no] })), wons: [] };
    }
    const { table, got, wons } = head ? byHead(rows, head, unit) : { table: [], got: [], wons: [] };
    const loose = rows.filter(r => !table.includes(r));
    const pairs = byPair(loose, unit, loose.concat(head || []).some(r => r.tab && r.cells.length > 2));
    return { head, note, unit, rows: [...table, ...loose], got: [...got, ...pairs], wons: [...wons, ...pairs.flatMap(g => (g.sent ? [Number(g.sent.split('\t')[1])] : []))] };
  });
  // 폰의 줄은 합계 줄이 아니에요. 읽개가 느려서 한 번만 봐요
  for (const p of read) p.totals = p.rows.map((r, i) => (p.got[i].sent ? [] : totalsIn(r, p.head, p.unit)));
  const sums = sumsOf(read);
  // 표 아래의 세액이 입고가의 11분의 1이면 부가세가 든 금액이에요. 아니면(10%거나 다른 폰까지의 세액) 몰라요
  for (const { note, tax } of taxed) if (!sums.some(s => (s.full && s.parts.every(p => p.note === note)) || close(tax, s.sum / 11) || Math.abs(tax - s.sum / 11) <= 10 * s.n)) note.less = true;
  // 폰 없이 그 말만 띄어 적었으면('부가세 별도입니다') 모든 글의 이야기로 봐요. 카톡은 한 글도 모델마다 띄어 적어서, 다른 카톡 글의 말도 봐요
  const says = parts.map(p => p.note).filter(n => n.less);
  const isLess = note => says.some(n => n === note || !n.phones || !(n.tab || note.tab));
  const over = overSums(read, sums), near = sumsNear(read, sums);
  const sent = lines.map(() => '');
  const bad = [], look = new Map();
  const heads = new Map(parts.flatMap(({ head, rows }) => (head ? rows.map(r => [r.line, head]) : [])));
  for (const p of read) {
    const less = isLess(p.note) && !(p.head && p.head.why) ? { why: LESS_WON, odd: true } : null;
    p.rows.forEach((r, i) => {
      const g = less || (p.got[i].sent && over.has(p) ? { why: sumOver(over.get(p)), odd: true } : p.got[i]);
      const again = () => {
        const told = mends(r, lines) || {};
        return near.has(r.line) ? sumOff(near.get(r.line)) : told.says && !sums.some(x => x.sum === told.only) && (g.why === NO_NUMBER || told.only) ? MENDS : g.why;
      };
      if (g.why) bad.push({ line: r.line, why: [NO_NUMBER, NO_WON, WHICH_CELL, WHICH_WON].includes(g.why) || (g.why === NOT_DIGITS && CUT_SAID.test(r.said)) ? again() : g.why, ...(g.turned && { turned: g.turned }), same: g.same, odd: Boolean(g.odd), row: Boolean(g.row) });
      else sent[r.line - 1] = g.sent;
      if (!g.why && g.look) look.set(r.line, g.look);
    });
  }
  // 고쳐서 다시 붙인 글이 뒤에 있을 수 있어요: 서버는 먼저 나온 금액을 넣어서 여기서 막아요. 시트가 앞의 0을 지운 줄이 섞여도 같은 번호예요
  const wons = new Map();
  sent.forEach((said, i) => {
    const [number, won] = said.split('\t');
    if (won === undefined) return;
    const key = keyOf(number);
    wons.set(key, [...(wons.get(key) || []), { i, won }]);
  });
  // '119만으로 정정'이라고 다시 적은 번호는 먼저 적은 금액도 틀린 것이에요
  for (const b of bad.slice()) {
    const again = b.turned ? { number: b.turned, off: true } : sameNo(lines[b.line - 1]), key = keyOf(again ? again.number : '');
    delete b.turned;
    if (!wons.has(key)) continue;
    // '7711201 3만 할인'이라고 다시 적은 줄은 비고처럼 봐요
    const [{ i: first, won: had }] = wons.get(key), says = again.off ? 'off' : noteSays(again.rest, Number(had));
    if (says === 'look') look.set(first + 1, { where: '같은 번호의 줄에', said: brief(again.rest) });
    if (says !== 'off') continue;
    b.number = key;
    for (const { i, won } of wons.get(key)) {
      sent[i] = '';
      bad.push({ line: i + 1, number: key, why: `같은 번호의 입고가를 바꾼다는 말이 있어요(${fmtWon(Number(won))}). 맞는 입고가 하나만 남기고 붙여 주세요` });
    }
    wons.delete(key);
  }
  // 같은 번호의 다른 줄에만 할인이나 VAT별도를 적었어도 그 번호의 금액은 몰라요
  for (const b of bad.slice()) {
    const key = keyOf(oneNumber(b.same || '') || '');
    delete b.same;
    for (const { i } of wons.get(key) || []) {
      sent[i] = '';
      bad.push({ line: i + 1, why: b.why, odd: true, row: true });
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
  for (const line of look.keys()) if (!sent[line - 1]) look.delete(line);
  return { text: sent.join('\n'), bad: bad.sort((a, b) => a.line - b.line), heads, look, near };
}

/** 글들(read)의 입고가를 더한 것들 → [{parts, sum, n: 대수, full: 부가세가 들었다고 적었어요}]. 하나씩, 이어진 여럿(여러 표를 더한 합계 · 누적)도요. */
function sumsOf(read) {
  const some = read.filter(p => p.wons.length), few = some.length <= 20;
  const spans = some.flatMap((p, i) => (few ? some.slice(i).map((_, k) => some.slice(i, i + k + 1)) : [[p]]));
  return (few || !some.length ? spans : [...spans, some]).map(parts => {
    const wons = parts.flatMap(p => p.wons);
    return { parts, sum: wons.reduce((a, b) => a + b, 0), n: wons.length, full: parts.every(p => p.head && p.head.cost !== undefined && /포함/.test(p.head.cells[p.head.cost])) };
  });
}

/** 금액(won)이 입고가를 더한 것(s)의 k배인지. 한 대에 10원까지는 반올림이에요. */
const isSum = (won, s, k) => Math.abs(won - s.sum * k) <= 10 * s.n;
/** 번호 없는 합계 줄의 금액이 입고가를 더한 것보다 딱 10% 많은 글들 → Map(글 → 그 합계). 그 글의 입고가는 부가세를 뺀 금액이에요. 더한 것과 같으면 그냥 합계예요. */
function overSums(read, sums) {
  const over = new Map();
  for (const won of read.flatMap(p => p.totals.flat())) {
    if (sums.some(s => isSum(won, s, 1))) continue;
    for (const s of sums) if (!s.full && isSum(won, s, 1.1)) for (const p of s.parts) over.set(p, won);
  }
  return over;
}

/**
 * 합계가 입고가를 더한 것과 조금 다른 줄들 → Map(줄 → 그 금액): 조금 적거나(할인했을 수 있어요) 10%쯤 많아요(만원에서 반올림한 부가세). 그 글이나 바로 위의 글, 모든 글을 더한
 * 것과 견줘요. 부가세를 뺀 금액(11분의 10)과 남은 돈은 아니에요.
 */
function sumsNear(read, sums) {
  const near = new Map(), whole = read.filter(p => p.wons.length);
  read.forEach((p, i) => p.rows.forEach((r, k) => {
    const won = p.totals[k].at(-1);
    if (!won || /미수|잔금|잔액|외상|선금|계약금/.test(r.said) || sums.some(s => isSum(won, s, 1) || isSum(won * 1.1, s, 1))) return;
    const mine = p.wons.length ? p : read.slice(0, i).filter(q => q.wons.length).at(-1);
    const some = sums.filter(s => (s.parts.length === 1 && s.parts[0] === mine) || s.parts.length === whole.length).filter(s => s.n > 1 || SUM_SAID.test(r.said));
    if (some.some(s => (won >= s.sum * 0.85 && won < s.sum) || (won > s.sum * 1.08 && won < s.sum * 1.12))) near.set(r.line, won);
  }));
  return near;
}
/** 금액을 빼면 합계라는 말뿐인 칸(토탈 · 3대 합 · 보내실 금액 · 3대). '합격품 · 모두 정상'은 폰의 줄이에요. */
const SUM_CELL = /^(?:(?:[2-9]|[1-9]\d|[두세네]) ?대 ?)?(?:도?합|토탈|모두|전부|보내[가-힣 ]*|받[가-힣]{0,2} ?(?:금액|돈)|(?<=대 ?)) ?[:=]?$/;
/** 번호 없는 합계 줄에 적은 금액들. 카톡의 줄은 말이 끝이 없어서(보내 주세요 · 토탈 · 받을 금액) 낱말을 안 봐요. 이름을 아는 다른 돈(판매가 합계 · 출고가 칸)과 번호를 아직 안 적은 폰의 줄은 아니에요. */
function totalsIn({ tab, said, cells }, head, unit) {
  const words = said.replace(new RegExp(WON, 'g'), ' ');
  const total = /합계|총|소계|(?<![가-힣])계(?![가-힣])|TOTAL|SUM|입금|결제|청구|송금|공급대가|계산서|명세|대금|이체|지[급불]/i.test(words) || (tab && cells.some(c => SUM_CELL.test(c.replace(/\d[\d,.]*(?: ?[만천백원])+|\d{1,3}(?:,\d{3})+|\d{5,}/g, ' ').trim()))), inCost = i => tab && head && head.tab && i === head.cost;
  if (words.match(NAMED) || (tab && !total && (/[A-Za-z가-힣]/.test(words) || cells.some((c, i) => !inCost(i) && isSerial(c) && !/00$/.test(c)))) || (!tab && numbersIn(said).some(n => isSerial(n) && (!/00$/.test(n) || (!total && !/^[1-3]/.test(n)))))) return [];
  // 탭이 없는 줄은 통째로 봐요: '366만 3천원'은 한 금액이에요
  return (tab ? cells : [said.trim(), ...cells.filter(c => /^\d+$/.test(c))]).filter((c, i) => !(tab && head && head.tab && (head.cells[i] || '').match(NAMED)))
    .flatMap(c => ((WON_CELL.test(c) && wonIn(c, Number.isNaN(unit) ? 1 : unit)) || wonsIn(c))).filter(v => v > 0);
}

/** 견주는 번호: 쉼표 · 빈칸 · 줄표와 앞의 0은 안 봐요. */
const keyOf = number => number.replace(/[\s,-]/g, '').replace(/^0+/, '').toUpperCase();
/**
 * 칸들에 든 번호들(견주는 꼴). 시트가 앞의 0을 지운 번호도요. 칸마다 읽개를 부르면 큰 시트가 몇 초씩 걸려서, 한 낱말인 칸은 그대로 쓰고 나머지도 같은 글은 한 번만 읽어요
 * (seen: Map(칸의 글 → 번호들)).
 */
function numbersOf(cells, seen) {
  const read = c => {
    if (!/\d/.test(c) || /^[₩\d,.\s]*[만천원][\d,.\s만천원]*$/.test(c)) return [];
    if (/^(?:[0-9A-Za-z-]{3,40}|\d{1,3}(?:,\d{3})+)$/.test(c)) return [c];
    if (!seen.has(c)) seen.set(c, numbersIn(c));
    return seen.get(c);
  };
  return new Set(cells.flatMap(read).map(keyOf));
}
/** 번호 칸에 이어 적은 일련번호의 수(7711201 / 7711202). */
const countNo = cell => (/[0-9A-Za-z][^0-9A-Za-z-]+[0-9A-Za-z]/.test(cell) ? numbersIn(cell).filter(isSerial).length : 1);

/**
 * 입고가라는 말 없이 번호 하나를 다시 적은 줄 → {number, rest: 번호를 뺀 글, off: 고친다고 했어요}, 아니면 null. 이름이 있는 다른 금액(출고가 155만으로 변경)은 고친다는
 * 말이 아니에요.
 */
function sameNo({ tab, said }) {
  if (SAID_COST.test(said)) return null;
  const numbers = numbersIn(said).filter(isSerial);
  if (numbers.length !== 1) return null;
  return { number: numbers[0], rest: tab ? '' : said.split(/\s+/).filter(w => oneNumber(w) !== numbers[0]).join(' '), off: TURNED.test(said) && !SAID_OTHER.test(said) && hasWon(said) };
}

/**
 * 머리줄이 있는 시트에서 돈이 이상해서 못 넣는 줄들(부가세를 뺐거나 할인 · 정정하기 전이거나 여러 대의 값이에요) → {doubts: [{line, why, head, row}], looks: 넣지만 다른
 * 금액이 있는 줄들 [{line, where, said}]}. head는 머리줄이 한 말이라 그
 * 표가 다 그렇다는 뜻이에요: 부가세를 따로 적은 칸(VAT별도 · 부가세 포함 여부 X · 더 큰 VAT포함가)이 있으면 입고가 칸은 부가세를 뺀 금액이에요. row는 그 줄만의 이야기예요.
 * 입고가라는 칸이 없는 표는 여기서 안 봐요.
 */
export function taxDoubts(text) {
  const { bad, heads, look } = planOf(text);
  const doubts = bad.filter(({ line }) => heads.has(line) && heads.get(line).cost !== undefined).map(({ line, why, odd, row }) => ({ line, why, odd, row, head: heads.get(line).why === why }))
    .filter(({ why, head, odd }) => why === LESS_WON || why === TWO_HEADS || /^부가세 칸/.test(why) || (!head && odd)).map(({ odd, ...d }) => d);
  return { doubts, looks: [...look].map(([line, x]) => ({ line, ...x })) };
}

const SAID_COST = new RegExp(`${COST.source}${WON}`); // '입고가 950,000원'
const SAID_OTHER = new RegExp(OTHER.source); // '출고가 155만'
/** 글 속의 금액들(5만 · 1,150,000 · 끝이 00인 1150000). 용량 · 대수 · 폰 번호는 아니에요. */
const ALL_WON = new RegExp(`(?<![\\d.,A-Za-z-])${WON}(?![\\dA-Za-z%-])`, 'g');
const wonsIn = said => [...said.matchAll(ALL_WON)].map(m => m[0].trim().replace(/[.,]+$/, ''))
  .filter(w => (SAYS_WON.test(w) || /\d,\d{3}/.test(w) || /^[1-3]?\d{4}00$/.test(w)) && !(isSerial(w) && !/00$/.test(w))).map(readWon).filter(v => v >= 1000 && v <= COST_HIGH);
/** 이름을 아는 다른 돈 · 폰 값이 아닌 것과 그 금액(출고가 155만에서 150만 · 판매가 할인 5만 · 케이스값 15,000원). */
const KNOWN_WON = new RegExp(`(?:${NAMED}|${SIDE.source})[가-힣]*(?: ?(?:할인|인하|인상|변경|조정|차감|추가))?(?: ?[:=])? ?\\t?${WON}(?: ?(?:에서|→|[-=]>|~) ?${WON})?`, 'g');
// ───────── 비고와 카톡 한 줄의 다른 금액 ─────────

/** 우리말로 적은 금액(만원 할인 · 십오만원 · 오천원): 십 · 만 · 천 앞의 숫자들. '5 만원 · 이번만 할인'은 아니에요. */
const TOLD_WON = /(?<![가-힣]|(?<!\/\d?)\d ?(?=[만천]))(?:(?:([일이삼사오육칠팔구])?(십))?([일이삼사오육칠팔구])?만(?:([일이삼사오육칠팔구])천)?|([일이삼사오육칠팔구])?천)(?= ?원(?![가금권])|(?<=[일이삼사오육칠팔구십][만천]) ?(?:할인|공제|차감|감액|네고|인하|DC))/g;
const toldWon = (m, tens, ten, ones, more, only) => {
  const n = c => (c ? '일이삼사오육칠팔구'.indexOf(c) + 1 : 0);
  return m.includes('만') ? `${(ten ? (n(tens) || 1) * 10 : 0) + n(ones) || 1}만${more ? `${n(more)}천` : ''}` : `${n(only) || 1}천`;
};
/** 붙여 적은 말을 띄우고(할인50000 · DC5만 · 125만-5만 · 5만(할인)) '오만원 · 50000 · 할인 5000 · 1.15백만'도 금액으로 읽게 고친 글. 숫자 사이의 x(120만 x 2대)는 곱하기예요. */
const plainly = said => said.replace(/D[/.]C|디씨/gi, 'DC').replace(/([\d만천원]) ?\(((?:할인|인하|차감|공제|감액|네고|DC|정정|변경|수정|최종)가?)\)/gi, '$1 $2 ').replace(/(?<=\d|[만천원대개]) ?x ?(?=\d)/gi, ' × ').replace(/(?<=[만천원]|\d{3},\d{3})(?=[-△▲▼]\d)/g, ' ').replace(/(?<![\d.,A-Za-z])(\d(?:\.\d{1,3})?) ?(?:M|백만)(?= ?원|[^A-Za-z가-힣\d]|$)/g, (m, n) => `${Math.round(n * 100)}만`)
  .replace(TOLD_WON, toldWon).replace(/(할인|공제|차감|감액|네고|인하|DC)(?=\d)/gi, '$1 ').replace(/([\d만천원])(?=DC(?![A-Za-z]))/gi, '$1 ')
  .replace(/(?<![\d,.]|\d-)([1-9]\d)(000)(?![\d-]|[,.]\d)/g, '$1,$2').replace(/(?<![\d,.]|\d-)([1-9])(000)(?= ?원? ?(?:할인|공제|차감|감액|네고|인하|DC))|(?<=(?:할인|공제|차감|감액|네고|인하|DC) )([1-9])(000)(?![\d-]|[,.]\d)/gi, '$1$3,$2$4');
/** 다른 돈인 줄 아는 말과 그 금액: 바로 앞의 이름(공시 50만→55만 · 출고가 155만(-5만) · 기변 -5만) · 삼성카드 24개월 할인 48만 · 월 5만원 · 5만원 할인쿠폰. */
const PLAN_WON = '카드|요금|약정|결합|제휴|적립|포인트|쿠폰';
const NAMED_WON = new RegExp(`((?:${NAMED}|${SIDE.source})[가-힣]*)( ?(?:할인|인하|인상|변경|조정|차감|추가|같이|결제 ?시?))?(?: ?[:=])? ?\\t?(${WON})(?: ?(?:에서|→|[-=]>|~) ?${WON})?(?: ?\\( ?[-△▲▼] ?${WON}\\))?(?= ?(할인|인하|차감|공제|감액|깎|네고|빼|DC)?)`, 'gi');
const OTHER_WON = new RegExp([`(?:정책|기변|번이|공시|지원금|추지|리베|판매가|출고가|소비자가|${PLAN_WON})[가-힣]* ?[-+△▲▼] ?${WON}`, `(?:${PLAN_WON})[^,/()·|\\t]{0,14}할인[가-힣]* ?${WON}`,
  `(?:개월|(?<![가-힣\\d])월) ?${WON}`, `${WON} ?(?:할인 ?)?(?:쿠폰|상품권|적립|포인트|기프트)`].join('|'), 'g');
/** 그 말이 있어도 이 폰의 값 이야기인 이름: 까닭(시세하락으로 · 기기하자 · 리베이트대신)이거나, 폰 값일 수도 있는 말(정산 · 차액 · 시세 · 기기)에 깎는 말이 붙었어요. */
const WHY_NAME = /(?:로|때문에?|대신|하락|하자|불량|파손|누락|없음|이력|용)$/, MAYBE_NAME = /^(?:정산|차액|시세|기기)/;
/** 폰의 값이 아닌 할인: 손님에게 깎아 주는 돈 · 매장 행사 · 개통한 뒤의 일. 가개통 · 고객반품 · 매장전시 · 개통 후 반품은 깎은 까닭이에요. */
const NOT_OURS = /(?:고객|손님)(?:에게|께|한테|용|님)? ?(?:추가 ?)?(?:할인|행사|혜택|부담|지원|\d{1,2}(?:,?000)?(?![\d,]))|매장 ?(?:할인|행사|이벤트)|(?<![가미])개통 ?(?:후|시(?!세)|하[면실]|할)(?! ?(?:\d+ ?일 ?(?:이?내)? ?)?(?:반품|취소|철회|반납|회수|불량|하자|교환|변심))/;
/** 거래처가 우리를 부르는 말일 수도 있는 '고객님 5만원 할인해 드렸습니다'. */
const TO_US = /고객님/;
/** 벌써 깎였는지 모르는 할인: 앞으로의 일이거나 손님 이야기일 수 있거나, 조건을 적은 말(미개통시 5만 차감 · 2대 이상 5만 할인)이에요. */
const IF = /(?:개통|반품|취소|철회|교환|반납|불량|하자|개봉|파손|훼손|분실|회수|신규|기변|번이|가입|해지|결제|입금|구매|사용|적발|하향|변경|위반|이행) ?시(?![세점킨켜켰연리]| ?(?:불량|하자))|(?:하|않으|못하|되|이)면(?![가-힣])|경우|\d ?대 ?이상/;
const SOON = /예정|다음 ?[주달]|담주|내일|내[달년]|익월|(?:[월일]|\/\d{1,2}) ?부터|(?:고객|손님)(?! ?(?:반품|변심))/;
/** 깎는 것 자체가 나중인 말(내일부터 5만 인하 · 다음달 5만 할인 예정). 입금 · 발송 · 계산서가 내일이라는 말과, 언제인지 없는 '5만 차감 예정'은 아니에요. */
const LATER = /(?:[월일주달년]|\/\d{1,2}) ?부터|(?:다음 ?[주달]|담주|내일|내[달년]|익월|\d ?[월일]|\/\d{1,2})(?![가-힣]).*(?:할인|인하|인상|차감|올릴|내릴)[가-힣]{0,3} ?예정/;
/** 이미 깎은 금액이라는 말과, 깎았다는 것인지 깎으라는 것인지 모르는 말. */
const DONE = /(?:(?:할인|인하|차감|공제|감액|네고) ?(?:된|한|받은|후|포함된?|들어간)|깎은) ?(?:금액|가격|단가|값|거)|(?:할인|차감|네고) ?포함(?! ?(?:안|전|X))|(?:적용|반영)(?:된|됨|되[어었]|돼|됐|가)|이미/i;
/** 그 금액으로 보내라는 말(5만 차감 후 금액 입금 부탁드립니다)이거나 할인이 안 들었다는 말(5만 할인 포함되지 않음)이라서, 이미 깎은 금액이라는 말이 아니에요. */
const UNDONE = /(?:금액|가격|단가|값)(?:으로|로|을|를|만)? ?(?:입금|결제|송금|이체|보내|청구|계산|부탁|주[세시])|(?:포함|금액|가격|단가|값) ?(?:되지|하지|아[니닌님]|여부|인지|못|해서|하여)/;
const MAYBE_DONE = /반영|적용|완료|[됨됐]|되[어었]|뺀 ?(?:금액|가격|단가|값|거)|(?:할인|인하|차감|공제|감액|네고)(?:가|함|했음|했어요|했습니다)(?![가-힣])|[\d만천원] ?(?:할인|인하|차감|공제|감액|네고) ?(?:금액|가격)(?![가-힣]* ?[:=]? ?\d)/;
/** 깎은 것이 아니라는 말(5만 인상 · 5만 할인 취소 · 할인 없음 · 할인 미적용). */
const NO_CUT = /인상|(?:할인|인하|차감|공제|감액|네고|DC)[은는이가을를]? ?(?:취소|철회|종료|끝|없|불가|안 ?[되됨돼된]|미(?:적용|반영))/i;
/** 단가 뒤에서 금액과 날짜(12/23)를 빼면 깎는 말뿐인 글(단가 125만 할인 5만). 다른 말(별도 · 취소 · 예정 · 추가 · 하자)이나 만 없는 숫자(네고 2)가 하나라도 붙으면 다 깎았는지 몰라요. */
const JUST_CUT = /^(?:할인|인하|차감|공제|감액|네고|에누리|DC|적용|반영|완료|에서|금액|함|됨|깎음|뺌|뺀|빼드림|[↓▼\s,.원:=()/·])+$/i;
/** 뒤의 금액이 여러 대의 값이라는 말(2대 결제금액 · 총 결제금액). */
const NOTE_DAY = /(?<![\d./])(?:1[0-2]|0?[1-9])\/(?:3[01]|[12]\d|0?[1-9])(?![\d/])/g;
const FOR_ALL = /총(?!판)|합[계산쳐해]|도합|(?<![가-힣])합(?![가-힣])|모두|전부|토탈|TOTAL|(?:[두세네]|[2-9]|\d\d) ?(?:대|개|EA)(?![가-힣])|(?:[두세네]|[2-9]|\d\d) ?대분/i;
const CUTS = '할인|인하|인상|차감|공제|감액|네고|에누리|(?<![A-Z])DC', FIXES = '정정|변경|수정|조정|최종|바꿔|바뀌|바뀜';
/** 금액의 앞뒤에 붙은 말: 옛 금액(기존 120만 · 120만에서 · 120만은 오타) · 고치거나 깎은 금액(115만으로 정정 · 할인 후 115만 · 단가 115만 · 5만 할인) · 화살표. */
const OLD_HEAD = /(?:기존|원래|본래|당초|정상 ?가|(?<![가-힣])정가|시트|명세서?|장부|지난[번주달]?|이전|종전|저번|전번|예전|(?<![가-힣\d)] ?)전|(?:할인|인하|인상|차감|네고|조정|정정|변경|수정|공제|DC) ?전)(?:의|에)?(?: ?(?:입고가|매입가|단가|가격|금액|가|값))?(?:은|는|이|가|엔)? ?[:=]? ?$|← ?$/i;
const OLD_TAIL = /^(?: ?(?:에서|→|[-=]>|기준|짜리)|(?:은|는|이|가)? ?(?:오타|잘못|아님|아니|아닌|취소)| ?X(?![A-Za-z]))/i, FIX_TAIL = /^ ?(?:으로|로|에(?!서)) ?(?:정정|변경|수정|조정|할인|인하)/;
const NEW_HEAD = new RegExp(`(?:(?:${CUTS}|${FIXES}|${OFF.source})[가-힣]*(?: ?[가-힣]{1,4})?|(?:단가|결제금액)[은는이가]?)(?: ?[:=])? ?$`, 'i');
const NEW_TAIL = new RegExp(`^(?:(?:으로|로|에(?!서))(?: ?[가-힣]{1,4})?|정도|씩|만)? ?(?:추가 ?)?(?:${CUTS}|${FIXES}|깎|빼|뺌|뺀|빠[지집짐졌]|↓|▼|-(?=[\\s)]|$))`, 'i');
/** 새 금액이라고 또렷이 적은 말. '단가 · 결제금액'만으로는 몰라요. */
const FIXED = new RegExp(`${CUTS}|${FIXES}|${OFF.source}`, 'i');
const ARROW = /(?:→|[-=]>) ?$/, FROM = /(?:에서|해서|하여|빼[고면서]|에|후) ?$/;
/** 원 · 만 없이 줄여 적은 새 금액(115로 정정 · 120→115 · 1150 · 할인 5 · -5). 용량은 아니에요. */
const SHORT = new RegExp(`(?:(?:${FIXES})[가-힣]* ?[:=]? ?|→ ?|[-=]> ?)(\\d{2,4})(?![\\d.,:/%A-Za-z-]| ?[가-힣])|(?<![\\d.,:/A-Za-z-])(\\d{2,4}) ?(?:으?로)? ?(?:${FIXES})|^(\\d{2,3}0?)$`, 'g');
const shortWon = (said, won) => /^-\d{1,2}$|(?:할인|네고|차감|공제|DC) ?\d{1,2}$/i.test(said) || [...said.matchAll(SHORT)]
  .map(m => m[1] || m[2] || m[3]).some(n => !/^(?:32|64|128|256|512|1024)$/.test(n) && [1_000, 10_000].some(k => n * k !== won && n * k > won * 0.7 && n * k < won * 1.3));

/** 글의 금액 하나와 그 앞의 부호. 날짜 · 시각 · 전화 · 용량 · 모델(12/23 · 12:30 · 010-1234 · 256GB)의 숫자는 아니에요. 말 뒤의 쌍점 · 쉼표는 괜찮아요(할인:5만 · 반품건,115만). */
const AMOUNT = new RegExp(`(?<![\\dA-Za-z]|\\d[.,/:]|[\\dA-Za-z]-)([-+△▲▼]?) ?(${WON})(?![\\dA-Za-z%:]|[-/]\\d)`, 'g');
const PARTS = /[()·|;\t]|,(?!\d{3})|(?<!\d)\/|\/(?!\d)/;
/** 입고가 칸의 금액에서 아직 안 깎았다는 말(할인 전 금액 · 할인 미적용). 출고가 · 요금 · 선약 할인 이야기는 아니에요. */
const UNCUT = new RegExp(`(?<!(?:${NAMED}|${SIDE.source}|선약|복지|가족|(?<![가-힣])월)[가-힣]{0,2} ?)(?:할인|인하|차감|네고|공제|DC) ?(?:(?:적용|반영) ?)?(?:전 ?(?:금액|가격|단가)|미(?:적용|반영))`, 'i');
/** 부가세를 뺀 값인지 모르는 말. 도매처의 공급가는 부가세가 든 값일 때도 많아서 막지는 않아요. */
const SUPPLY = /공급가 ?(?:임(?![가-힣])|입니다|이에요|예요)/;
/** 다른 돈인 줄 아는 금액을 뺀 글. won: 그 폰의 입고가 */
const knownOut = (said, won) => said.replace(OTHER_WON, ' ').replace(NAMED_WON, (m, name, more, one, cut) => (WHY_NAME.test(name)
  || (MAYBE_NAME.test(name) && (cut || more || (/^(?:정산|기기)/.test(name) && readWon(one.trim().replace(/[.,]+$/, '')) >= (won === Infinity ? 500_000 : won * 0.85)))) ? m : ' '));

/**
 * 비고나 카톡 한 줄(note)의 금액을 입고가(won)와 견줘요 → 'off' 깎거나 고친 금액이 따로 있어서 넣으면 안 돼요 · 'look' 무슨 돈인지 모르는 다른 금액이라 넣고 봐 달라고 해요 ·
 * '' 할 말이 없어요(다른 돈이거나, 입고가가 이미 고친 금액이에요). 낱말은 끝이 없어서, 모르는 금액은 모두 look이에요.
 */
function noteSays(note, won) {
  const uncut = UNCUT.test(note) && !NOT_OURS.test(note) ? 'look' : '';
  if (!/\d|[만천]|공급가/.test(note)) return uncut;
  const said = knownOut(plainly(note), won);
  const list = said.split(PARTS).flatMap(part => {
    const wons = [...part.matchAll(AMOUNT)]
      .map(m => ({ at: m.index, end: m.index + m[0].length, minus: /[-△▲▼]/.test(m[1]) && !/^. /.test(m[0]), v: wonsIn(m[2])[0] })).filter(x => x.v);
    // 두 금액 사이의 말은 깎은 금액(5만 할인 120만)이나 뒤 금액(120만 할인가 115만)의 것이에요. '으로 · 에'가 붙었으면(115만으로 정정 120만) 앞 금액의 것이고요
    const gap = i => (i ? part.slice(wons[i - 1].end, wons[i].at) : ''), ahead = i => i > 0 && (wons[i - 1].v < won / 2 || /^(?:으로|로|에(?!서))/.test(gap(i)) || OLD_TAIL.test(gap(i)));
    // 손님 할인 이야기는 폰 값이 아니에요. 그래도 입고가만 한 다른 금액(고객 할인 후 115만)이나, 우리를 부르는 말일 수 있는 '고객님 5만원'은 무엇인지 몰라요
    if (NOT_OURS.test(part)) return wons.filter(x => x.v >= won / 2 || TO_US.test(part)).map(x => ({ ...x, is: '', part }));
    return wons.map((x, i) => {
      const from = i ? wons[i - 1].end : 0, [mine] = (ahead(i) && NEW_TAIL.exec(gap(i))) || [''], head = part.slice(from + (/최종/.test(mine) ? 0 : mine.length), x.at), tail = i + 1 === wons.length ? part.slice(x.end) : ahead(i + 1) ? gap(i + 1) : '', few = x.v < won / 2;
      const is = OLD_HEAD.test(head) && !few && !FIX_TAIL.test(tail) ? (NEW_TAIL.test(tail) && x.v !== won ? '' : 'old') : x.minus && few ? 'cut' : NEW_HEAD.test(head) || NEW_TAIL.test(tail) ? (few ? 'cut' : 'new')
        : ARROW.test(head) || (i && FROM.test(head)) ? 'to' : OLD_TAIL.test(tail) && !few ? 'old' : /(?:총|합계?|총액)[가-힣]{0,2} ?[:=]? ?$/.test(head) && x.v > won * 1.15 ? 'sum' : '';
      return { ...x, is, part, few, weak: is === 'new' && !FIXED.test(head) && !FIXED.test(tail), all: !head.trim() && !tail.trim(), before: /(?:할인|인하|차감|네고|조정|정정|변경|수정|공제|DC) ?전/i.test(head), denied: OLD_TAIL.test(tail) && !/^ ?(?:기준|짜리)/.test(tail), paper: /시트|명세|장부/.test(head) };
    });
  });
  // 뒤에 더 작은 새 금액이 있으면 앞의 금액은 옛 금액이에요(단가 120만 최종 115만)
  list.forEach((x, i) => { if (!x.few && (!x.is || x.weak) && list.slice(i + 1).some(y => y.part === x.part && y.is === 'new' && !y.weak && y.v < x.v)) x.is = 'old'; });
  const of = is => list.filter(x => x.is === is), look = list.some(x => (!x.is && (x.v !== won || x.minus)) || (x.paper && x.v !== won) || (x.denied && x.v === won)) || shortWon(said.trim(), won) || SUPPLY.test(said) ? 'look' : '';
  const sure = x => !SOON.test(x.part) && !IF.test(x.part) && (x.is !== 'to' || list.some(y => y.v === won) || (x.v > won / 2 && x.v < won * 1.5));
  const news = list.filter(x => x.is === 'new' || x.is === 'to'), cuts = of('cut'), odd = news.filter(x => x.v !== won);
  const other = list.some(x => !x.is && x.v !== won) ? 'look' : '', mine = list.findLast(x => x.v === won && x.is !== 'old');
  // 새 금액에서 깎은 돈을 뺀 것이 입고가예요(단가 125만-5만)
  // 단가와 깎은 금액 하나씩뿐이고, 그 뒤에 다른 말이 없을 때만이에요(단가 125만 할인 5만)
  const plainCut = (y, x) => y.weak && list.indexOf(x) > list.indexOf(y) && list.every(z => z === x || z === y || z.v === won) && !FOR_ALL.test(said.slice(0, said.indexOf(y.part) + y.at))
    && JUST_CUT.test(said.slice(said.indexOf(y.part) + y.end).replace(AMOUNT, (was, sign, w) => (wonsIn(w)[0] ? ' ' : was)).replace(NOTE_DAY, ' '));
  if (odd.length && odd.every(y => cuts.some(x => (x.minus || plainCut(y, x)) && y.v - x.v === won))) return '';
  // 고친 금액 뒤에 입고가와 같은 금액이 또 있으면 어느 것이 마지막인지 몰라요
  if (odd.length) return odd.some(sure) && !(mine && list.indexOf(mine) > list.indexOf(odd.at(-1))) ? 'off' : 'look';
  if (news.length) return cuts.some(x => list.indexOf(x) > list.indexOf(news.at(-1)) && x.part === news.at(-1).part) ? 'look' : other;
  if (cuts.length) {
    // 깎은 금액까지 적혀 있으면(5만 할인 후 금액 115만) 입고가 칸은 깎기 전이에요
    if (cuts.some(x => !/인상/.test(x.part) && !SOON.test(x.part) && !IF.test(x.part) && list.some(y => y !== x && y.v === won - x.v))) return 'off';
    if (cuts.every(x => !NO_CUT.test(x.part) && list.some(y => y.v - x.v === won))) return '';
    // '이미 5만 차감 (기존 120만)'인데 입고가도 120만이면 깎기 전 금액일 수 있어요
    if (cuts.every(x => (DONE.test(x.part) && !UNDONE.test(x.part)) || list.some(y => y.v - x.v === won))) return of('old').some(x => x.v === won) ? 'look' : other;
    // '120만(5만 할인)'은 깎아서 120만이라는 말일 때가 많아요
    const beside = list[0].v === won && list[0].all && /^[^()]*\([^()]*\)$/.test(said.trim());
    return beside || cuts.every(x => SOON.test(x.part) || IF.test(x.part) || MAYBE_DONE.test(x.part) || DONE.test(x.part) || list.some(y => !y.is && y.v === won && y.part === x.part)) ? 'look' : 'off';
  }
  return of('old').some(x => x.v === won && x.before) ? 'off' : look || (list.length ? '' : uncut);
}
/** 번호 없는 줄에서 위의 입고가를 고친다는 말: 깎거나 고친다는 말(CUT_SAID)과, 새 금액을 알려 주는 말. */
const CUT_SAID = /할인|인하|인상|추가|차감|공제|감액|정정|변경|수정|죄송|잘못|오타|오류|실수|빼|빠[지집짐져졌]|깎|네고|에누리|내[려렸리린립림]|올[라랐려렸리린립림]|오[르른릅름]|떨어|다운|하락|상승|환급|페이백|캐시백|(?<![A-Z])(?:DC|UP|DOWN)/i;
const AGAIN = new RegExp(`${CUT_SAID.source}|조정|최종|실제|실입금|바[꿔꿨뀌뀐뀜]|(?<![가-힣])드[려리릴렸]|맞[춰추]|할게|해 ?[드주]|가져가|반영|적용|아[니닌님]|더 ?[주붙]`, 'i');
/** 여러 대를 더한 돈이나 보낼 돈이라는 말. 낼 돈은 입고가를 고친다는 말이 아니에요. */
const SUM_SAID = /총|합(?![니의])|모두|전부|토탈|소계|(?<!실)입금|송금|이체|보내|(?<!실)결제|청구|대금|받을|[두세네\d] ?대(?![가-힣])|계좌/;
/** 표의 줄 하나가 통째로 할인 이야기인 이름(할인 · 매입할인 · 프로모션). */
const CUT_ROW = /^(?:[가-힣]{0,2} ?추가|매입|현금|특별|[A-Za-z\d가-힣 ]+ )?(?:할인|네고|에누리|DC|D\/C|차감|공제|감액|절사|조정|정정|인[하상]|프로모션|장려금|환급|보상)[가-힣]*$/i;
const GOODS = ['버즈', '워치', '패드', '노트북', '이어폰'];
/**
 * 넣은 입고가를 고치는 것일 수 있는 번호 없는 줄(대당 3만원 추가 할인 · 115만에 드릴게요) → {said, won: 금액만 적은 줄이면 그 금액, only: 금액이 하나면 그 금액, says: 고친다는 말이
 * 있는지}, 아니면 null.
 * 유심 · 카드 이야기일 수도 있어서 입고가를 막지는 않고, 사람이 보게 말만 해요. 이름을 아는 다른 돈(출고가 155만으로 변경)과 낼 돈(총 350만원 입금), 앞으로의 일, 붙인
 * 글(all)에 없는 버즈 · 워치의 할인은 아니에요.
 */
function mends({ tab, said, cells }, all = []) {
  const full = cells.filter(Boolean), told = { said: brief(said), won: null, says: true };
  if (SAID_COST.test(said)) return null;
  // 시트 아래의 줄은 이름이 할인뿐이거나 금액이 마이너스일 때만이에요: 번호를 아직 안 적은 폰의 줄도 있어요
  if (tab && full.length > 1) {
    const minus = full.some(c => /^[-△▲▼(]+ ?[\d₩]/.test(c) && wonIn(c.replace(/^[-△▲▼(\s]+|[)\s]+$/g, ''), 1) >= 1000);
    return !full.some(c => isSerial(c) && !/00$/.test(c)) && (minus || (CUT_ROW.test(full.find(c => /[A-Za-z가-힣]/.test(c)) || '') && full.some(c => wonsIn(c).length))) ? told : null;
  }
  if (numbersIn(said).some(n => isSerial(n) && !/00$/.test(n))) return null;
  const mine = GOODS.filter(g => said.includes(g) && all.some(r => r.said !== said && r.said.includes(g)));
  const text = mine.reduce((t, g) => t.replaceAll(g, '폰'), plainly(full.length === 1 ? full[0] : said.trim())), bare = /^[\d,.\s만천원₩]+(?:입니다|이에요|예요|이요|요|임|정)?[.!~\s]*$/.test(text);
  if (GOODS.some(g => text.includes(g))) return null;
  const rest = knownOut(text, Infinity).split(PARTS).filter(part => !(NOT_OURS.test(part) && !TO_US.test(part) && !wonsIn(part).some(v => v >= 700_000)) && !LATER.test(part)).join(' / '), wons = [...rest.matchAll(AMOUNT)].map(m => wonsIn(m[2])[0]).filter(Boolean);
  if (SUPPLY.test(text)) return told;
  if (!wons.length) return UNCUT.test(rest) || /(?<![\d.,A-Za-z-])(?!128|256|512)(?:[5-9]\d|\d{3})(?:으?로|에) ?(?:정정|변경|수정|할게|해|드[려릴]|맞춰)/.test(rest) ? told : null;
  const sums = SUM_SAID.test(rest.replace(/(?<!\d)1 ?대/g, ' '));
  const says = (sums ? CUT_SAID : AGAIN).test(rest) || /(?:^|[\s(:가-힣])[-△▲▼] ?\d|(?:→|[-=]>) ?\d|[\d만천원] ?[↓▼]/.test(rest)
    || (!sums && /[\d만천원] ?(?:(?:입니다|이에요|이예요|예요|이요|요|임)(?=[\s.!~^ㅎㅋ]|$)|(?:으로|에|만)? ?(?:부탁|주세요|주시|됩니다|돼요|가능|받겠)|에(?=\s|$))/.test(rest));
  return bare || says ? { ...told, won: bare ? wons[0] : null, says: says && !WON_CELL.test(text), only: wons.length === 1 && !/오타|잘못|아[니닌님]/.test(rest) ? wons[0] : null } : null;
}
/** 이름을 아는 다른 돈(출고가 155만 · 케이스값 15,000원)을 뺀 나머지에 금액이 있는지. 단가 · 구매가 · 도매가는 입고가일 수도 있어서 넣지는 않아도 말해요. */
const openWon = said => { const rest = said.replace(KNOWN_WON, m => (/^정산(?:가|단가)/.test(m) ? m : ' ')); return hasWon(rest) || /(?:가격?|단가|[금가]액|값|대금|매입|사입|입고|도매|공급|납품|구매|입금|결제|합계|총|최종|현금)(?:은|는)? ?[:=]? ?[1-3]?\d{4}00(?!\d)/.test(rest); };
/** 비고에 입고가라고 따로 적은 금액이 입고가 칸(won)과 다르거나 바뀐다고 적었으면 그 까닭, 아니면 null. 번호 이야기는 까닭이 아니에요. */
function costIn(note, won) {
  const said = note.replace(/(?:실제?|현재?) ?(?=(?:입고|매입|사입)(?:가|단가|금액))/g, ' '); // 실입고가도 입고가예요
  const word = SAID_COST.exec(said);
  if (/(?:(?<![가-힣])(?:지난|이전|종전|저번|전번|전)|(?:할인|인하|인상|차감|네고|조정|정정|변경|수정)전) ?$/.test(said.slice(0, word ? word.index : 0))) return null; // 지난 입고가 121만
  if (!word || NOT_COST.test(said.slice(word.index + word[0].length))) return null;
  const told = bySaying(`1234567 ${said}`, 1);
  if (!told || !told.why) return told && Number(told.sent.split('\t')[1]) !== won ? { why: MANY_WON } : null;
  return BY_NUMBER.test(told.why) ? null : told;
}
/** 글 속에서 돈이라고 알아볼 수 있는 금액(95만 · 950,000)이 있는지. 용량이나 쉼표를 찍은 폰 번호(1,234,567)는 아니에요. */
const hasWon = said => [...said.matchAll(new RegExp(`(?<![\\d.,A-Za-z가-힣-])${WON}(?![\\dA-Za-z-])`, 'g'))].map(m => m[0].trim().replace(/[.,]+$/, ''))
  .some(w => (SAYS_WON.test(w) || /\d,\d{3}/.test(w)) && readWon(w) >= COST_LOW && readWon(w) <= COST_HIGH && !(isSerial(w) && !/00$/.test(w)));

/**
 * [입고하기]에 붙인 글에서 금액을 꺼내요 → {costs: Map(번호 → 원), lost, maybe}. 돈이 틀리면 안 돼서 '입고가'라고 적고 번호와 한 줄에 있는 것만 넣어요.
 * lost: 입고가라고 적었는데 어느 폰의 것인지 모르는 줄의 수, no: 어느 폰의 것인지는 아는데 넣으면 안 되는 까닭들, maybe: 번호 곁의 금액인데 무슨 돈인지 안 적은 줄의 수. 시트(탭이 든 줄)는 읽개가 칸으로
 * 읽고, 여기서는 그 금액을 넣어도 되는지만 말해요. table: Map(줄 → {nos, own, won · why · none · open}). nos: 그 줄의 번호들, own: 그 가운데 번호만 적은 칸의 것
 * (견주는 꼴), why는 넣으면 안 되는 까닭이에요(부가세가 빠졌거나, 어느 칸이 입고가인지 몰라요). none: 머리줄에 입고가 칸이 없다는 까닭이에요. 번호를 몰라서 못 넣는 것은 까닭이 아니에요: 번호는 읽개가 더 잘 알아요. many: 입고가가 여러 개인 번호들(앞의 0은 뗐어요. 줄마다 말하지 않게 까닭에서는 빼요).
 * looks: Map(번호 → 그 줄의 다른 금액), table의 look도 같아요(looksText로 말해요).
 * told: 넣은 입고가를 고치는 것일 수 있는 번호 없는 줄들 [{said, won}](대당 3만원 추가 할인 · 금액만 적은 줄이면 won).
 */
export function costsSaid(text) {
  const costs = new Map(), looks = new Map(), table = new Map(), no = [], counted = new Set(), seen = new Map();
  let lost = 0;
  let maybe = 0;
  const all = linesOf(text).filter(r => r.said.trim());
  const rows = all.filter(r => r.tab || SAID_COST.test(r.said) || hasWon(r.said) || openWon(r.said) || smallCost(r.said));
  const plan = rows.some(r => r.tab || SAID_COST.test(r.said)) ? planOf(text) : null;
  const [sent, whys] = plan ? [plan.text.split('\n'), new Map(plan.bad.map(b => [b.line, b.why]))] : [[], new Map()];
  const odd = new Set((plan ? plan.bad : []).filter(b => b.odd).map(b => b.line));
  const twice = new Map((plan ? plan.bad : []).flatMap(b => (b.number ? [[b.line, b.number]] : [])));
  for (const r of rows) {
    const { line, tab, said, cells } = r;
    if (twice.has(line)) continue;
    if (tab) {
      const head = plan.heads.get(line), got = bySheet(said, cells, head, Number(sent[line - 1].split('\t')[1] || NaN), whys.get(line), odd.has(line));
      // 할 말이 없는 줄도 담아요: 없으면 금액이 빈 폰이 다른 줄의 금액을 받아요. 금액 칸과 비고의 번호(7700212 교환품)는 그 폰의 줄이 아니에요
      table.set(line, { ...got, look: (plan.look.get(line) || (got || {}).look), nos: numbersOf(cells, seen), own: numbersOf(cells.filter((c, i) => !/[가-힣]|,\d00$/.test(c) && !(head && MONEY_HEADS.includes(head.keys[i]))), seen) });
    } else if (SAID_COST.test(said)) {
      const [number, won] = sent[line - 1].split('\t');
      const why = whys.get(line);
      if (/^\d+$/.test(won || '')) {
        costs.set(number, Number(won));
        if (plan.look.has(line)) looks.set(number, plan.look.get(line));
      }
      else if (why && !BY_NUMBER.test(why)) no.push(why);
      else lost += 1;
    } else if ((openWon(said) || smallCost(said)) && (numbersIn(said).some(n => isSerial(n) && !/00$/.test(n)) || onNext(all, line))) {
      maybe += 1;
      counted.add(r);
    }
  }
  const mended = all.filter(r => !counted.has(r)).map(r => mends(r, all)).filter(Boolean);
  return { costs, looks, lost, maybe, no, table, many: new Set(twice.values()), told: mended.length || !plan ? mended : all.filter(r => plan.near.has(r.line)).map(r => ({ said: brief(r.said), won: null })) };
}

/** 모델과 금액만 적은 줄(S26 울트라 120만)의 폰이 바로 아랫줄에 번호로만 있는지. 카톡은 모델 줄 아래에 번호를 죽 적기도 해요. */
function onNext(all, line) {
  const next = all[all.findIndex(r => r.line === line) + 1];
  return Boolean(next) && !next.tab && !/[가-힣]/.test(next.said) && !hasWon(next.said) && numbersIn(next.said).some(isSerial);
}

/** 번호를 모르거나 헷갈린다는 까닭. 시트의 번호는 읽개가 더 잘 알아서, 그 줄의 금액은 읽개를 따라요. */
const BY_NUMBER = /^(?:번호|일련번호|어느 칸이 번호)/;
/** 입고가라는 말 뒤의 숫자가 금액이 아닌 것(원가 12월 확정 · 입고가 3대 같음 · 원가 256GB 기준 · 입고가 12/20). */
const NOT_COST = /^\s?(?:[/%~]|-\s?\d|월|일(?![가-힣])|년|대(?![가-힣])|개|호|차|번|회|프로|[GT]B?(?![A-Za-z])|기가|테라)/i;

/** 머리줄 없는 표의 줄에 폰 번호 말고 금액으로 보이는 숫자(1170000)가 있는지. 송장 · 전화와 끝이 00인 갤럭시 번호 하나는 아니에요(날짜는 00으로 안 끝나요). */
const plainWon = cells => cells.some(c => /^[1-9]\d{4,6}$/.test(c) && kindOf(c, 1) === 'round' && cells.some(n => n !== c && isSerial(n) && kindOf(n, 1) !== 'round'));

/** 무슨 돈인지 말하지 않는 머리글(공급가 · 구매가 · 금액 · 정산가 · 합계). 입고가일 수 있어서, 넣지는 않아도 말해요. */
const ANY_COST = /^(?:(?:실?구[매입]|공급|도매|납품|할인|매입|최종|확정|적용|실|순|현금|네고|특|행사|실?결제|정산|실?입금)(?:가격?|단가|금액|원가|가?액)|가격|금액|값|대금|매입|입고|NET|넷가|PRICE|COST)$/;
const isAny = name => ANY_COST.test(name) || MORE_COST.test(name) || TOTAL.test(name);

/**
 * 시트의 줄 하나 → {won} · {why} · {open: 입고가인지 모르는 금액이 있어요} · {none}, 할 말이 없으면 null. won: costPlan이 넣은 금액(없으면 NaN), why: 안 넣은 까닭.
 * none: 이 줄의 머리줄에는 입고가 칸이 없어요. 머리줄이 두 줄이면 읽개는 윗줄의 매입금액 칸에서 아랫줄의 공급가액을 읽어요. two: 그런 시트의 아랫줄에
 * 입고가 칸이 있어서, 읽개가 읽은 금액 대신 won이 맞아요. odd: why가 돈이 이상하다는 까닭이에요.
 */
function bySheet(said, cells, head, won, why, odd) {
  // 돈이 이상하다는 까닭이 먼저예요: 머리줄에 'VAT별도'라고 적은 표는 비고에 같은 금액을 또 적었어도 부가세를 뺀 금액이에요
  if (odd && head && head.cost !== undefined && cells[head.cost]) return { why };
  // 비고 칸에 '입고가 117만'이라고 적은 것: 그 줄의 금액이 모두 같아야 넣어요
  const word = head && cells[head.cost] && won ? null : SAID_COST.exec(said); // costPlan이 넣은 줄은 byHead가 비고 칸까지 이미 견줬어요
  const told = word && !NOT_COST.test(said.slice(word.index + word[0].length)) ? bySaying(said, 1) : null;
  if (told && told.sent) {
    const v = Number(told.sent.split('\t')[1]);
    return won && won !== v ? { why: MANY_WON } : { won: v, look: told.look };
  }
  if (told) return BY_NUMBER.test(told.why) ? null : { why: told.why };
  const open = smallCost(said) || (head ? !cells[head.cost] && cells.some((c, i) => isAny(headName(head.cells[i] || '')) && readWon(c) >= COST_LOW)
    : openWon(said) || (plainWon(cells) && !SAID_OTHER.test(said))) ? { open: true } : null;
  if (!head) return open;
  if (head.cost === undefined) return { ...open, none: head.why };
  if (won) return won < COST_LOW ? { why: tooSmall(won, '125만처럼 단위까지 적어 붙여 주세요') } : won < COST_HIGH ? { won, two: head.two } : { why: TOO_MUCH };
  return !why || BY_NUMBER.test(why) || !cells[head.cost] ? open : { why };
}

/** 까닭들 → [까닭, 수]들. 줄마다 금액 · 수량이 다른 까닭은 한 가지로 세요(할인 10,000원 등): 화면의 노란 글이 줄마다 늘면 안 돼요. */
export function countWhys(whys) {
  const kinds = new Map();
  for (const why of whys) {
    const kind = /^(?:할인하거나|합계\(|수량이)/.test(why) ? why.replace(/\(.*\)|\d+(?:이라서|라서)/g, '') : why;
    const was = kinds.get(kind);
    if (!was) kinds.set(kind, [why, 1]);
    else kinds.set(kind, [was[0] === why || /등\)|여럿/.test(was[0]) ? was[0] : was[0].replace(/\)(?=[.가])/, ' 등)').replace(/\d+(?:이라서|라서)/, '여럿이라'), was[1] + 1]);
  }
  return [...kinds.values()];
}

/** 넣은 입고가 곁의 다른 금액들 [{where, said}]을 보라는 글들. 같은 자리의 것은 한 줄로 묶어요. 직원에게는 보이면 안 돼요. */
export function looksText(looks) {
  return [...new Set(looks.map(x => x.where))].map(where => {
    const [{ said }, ...others] = looks.filter(x => x.where === where);
    if (where === COUNTS) return `수량이 2 이상인 줄이 ${others.length + 1}개 있어요. 넣은 입고가가 한 대 값인지 봐 주세요`;
    return `${where} 다른 금액이 있어요(${said}${others.length ? ` 등 ${others.length + 1}대` : ''}). 넣은 입고가가 맞는지 봐 주세요`;
  });
}

/** 넣은 입고가를 고치는 것일 수 있는 줄들(costsSaid의 told)을 보라는 글. */
export function mendsText([{ said }, ...others]) {
  const an = /[가-힣]$/.test(said) ? josa(said, '이라는', '라는') : '라는';
  return `'${said}'${others.length ? ` 같은 줄이 ${others.length + 1}개` : `${an} 줄이`} 있어요. 넣은 입고가가 맞는지 봐 주세요`;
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
