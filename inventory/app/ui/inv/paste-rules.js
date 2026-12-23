// [붙여넣기]로 입고(설계 5장) · 번호 붙여넣기 · 통신사 채우기의 순수 규칙이에요: 화면 · 저장소 · 시계를 쓰지 않아요(시각은 인자로 받아요).
// 붙인 글을 읽는 것은 paste-read.js(PC와 같은 파일)예요. 여기서는 읽은 것을 입고 초안의 모양으로 바꾸고, 안 넣는 것마다 할 말을 만들어요.
// 시험은 ui-test/app-extra.test.mjs에 있어요.
import { roParticle } from './app-extra.js';
import { inSerial, serialCols } from './customer-split.js';
import { LINE_MAX, numbersIn, oneNumber, readStock, splitCustomer, tidy, unHangul, unlisted, whysOf } from './paste-read.js';

/** 붙여 넣은 폰의 source(client/src/scan.rs의 PASTED와 같아요). */
const PASTED = '붙임';
/** 창의 칸에 손으로 친 번호의 source: 손으로 넣은 번호의 규칙(한 번 더 치기 · 라벨 사진)이 걸려요. */
const TYPED = '직접';
/** 붙이는 글의 길이(플러그인 read_clipboard의 PASTE_MAX와 같아요). */
export const PASTE_MAX = 40_000;
const NAME_MAX = 60;
const TEXT_MAX = 200;
const TRACKING_MAX = 40;
const BRAND = { samsung: '갤럭시', apple: '아이폰' };

/** 노란 글의 까닭(readStock의 doubt, typed는 typedIn, rrn은 plainIds의 maybe). PC 목록과 같은 글이에요. */
const DOUBT_TEXT = {
  typed: '직접 친 번호예요. 한 번 더 봐 주세요',
  zero: '앞의 0이 빠진 것 같아 채웠어요',
  money: '금액일 수도 있어요. 번호가 맞나요?',
  above: '다른 줄에 적힌 모델 · 통신사로 봤어요. 맞나요?',
  rrn: '주민번호일 수도 있어요. 폰 번호가 맞나요?',
  plus: '플러스(+) · 울트라(U) · 프로(P)인지 확실하지 않아요. 모델이 맞나요?',
  ask: '원래 글을 한 번 더 봐 주세요. 취소 · 반품이나 다른 거래처 이야기가 곁에 있거나, 번호 · 색 · 통신사 · 입고가가 확실하지 않아요',
};
/** 못 읽은 줄의 까닭(readStock의 why). */
const BAD_TEXT = { length: '자릿수가 달라요', none: '번호가 없어요', out: '이미 나간 폰이에요', tracking: '송장 번호가 하나 더 있어요. 첫 번호만 넣어요', rrn: '주민번호처럼 보여서 뺐어요',
  ship: '못 읽었어요. 송장 칸에 직접 적어 주세요', cell: '엑셀이 번호를 줄여 놨어요. 송장 칸에 직접 적어 주세요' };

/** 이름 견주기: 빈칸 · 기호 · 대소문자는 안 봐요(PC와 같아요). */
const squeeze = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9\uAC00-\uD7A3+]/g, '');
const same = (a, b) => (a ?? null) === (b ?? null);
const uniq = (list) => [...new Set(list)];
/** 같은 이름은 한 번만(처음 적힌 모양으로). */
const uniqNames = (list) => [...new Map(list.filter((s) => squeeze(s)).map((s) => [squeeze(s), String(s).trim()]).reverse()).values()].reverse();
// 손님 줄을 잘못 붙였을 때 주민번호 · 전화가 모델 글이나 비고로 폰과 서버에 남지 않게, 읽개가 뺀 뒤에도 한 번 더 빼요(PC와 같아요).
const PRIVATE = /(?<!\d)(?:\d{6}\s?-?\s?[1-8]\d{6}|01[016789][-. ]?\d{3,4}[-. ]?\d{4})(?!\d)/g;
/**
 * 서버가 받는 글로 다듬어요. 읽개가 전화번호 등을 뺀 자리에 남긴 표시 글자(U+E000~)도 빈칸이에요. 두 자리짜리 그림 글자의 반쪽만 남으면 초안을
 * 저장하지 못해서, 짝이 없는 것은 빼고 글자로 세어 잘라요.
 */
const clean = (s, max) => [...String(s ?? '').replace(PRIVATE, ' ').replace(/[\u0000-\u001f\u007f\ud800-\udfff\ue000-\uf8ff\s]+/gu, ' ').trim()].slice(0, max).join('').trim() || null;
const keyOf = (dp) => `${dp.phone.brand}|${dp.phone.number}`;
/** 못 읽은 줄 하나. 다듬어서 남는 글이 없으면 주민번호 · 전화뿐인 줄이에요. */
const badLine = (text, why) => ({ text: clean(text, TEXT_MAX) || '손님 정보로 보이는 글', why });
const titleOf = (n, none = '폰 번호가 없어요') => (n ? `${n}대를 읽었어요` : none);
/** 자리가 모자라 뒤가 잘렸을 수 있는 긴 글의 노란 글. */
const cutWarns = (text) => (text.length >= PASTE_MAX ? ['글이 길어서 뒤가 잘렸을 수 있어요. 나눠서 붙여 주세요'] : []);
/** 이미 있어 건너뛰는 번호의 알림. */
const skipInfos = (skipped, all) => (skipped ? [skipped === all ? '모두 이미 목록에 있어요' : `이미 목록에 있는 ${skipped}대는 건너뛰어요`] : []);

/** 찍은 폰에 글로 더하는 것의 이름(이 차례로 말해요). */
const ADDS = { name: '모델 이름', carrier: '통신사', note: '비고', defect: '불량' };
/** 글의 통신사로 바꿔도 되는 폰: 모르거나 저절로 채운 것, 그리고 이 입고에서 고른 통신사를 그대로 따라간 것이에요. 상자가 자급제인 것 · 그 폰만 따로 고른 것 · 앞의 글에 적혔던 것은 아니에요. */
const opensCarrier = (dp, d) => looseCarrier(dp) || (dp.carrier_by === 'hand' && d.carrier_by === 'hand' && dp.carrier === d.carrier);

/**
 * 이미 목록에 있는 폰(찍었거나 앞에서 붙인 폰)에 글이 더해 주는 것: 비어 있던 모델 이름 · 비고, 불량, 통신사. 붙이고 나서 찍은 것과 찍고 나서 붙인 것이 같게요.
 * `marks` `[{key, number, set: 바뀔 칸, adds: 더하는 것의 이름들}]`과, 통신사가 글과 달라도 그대로 두는 폰 `kept` `[[번호, 글의 통신사]]`를 돌려줘요.
 */
function marksOf(rows, d, lists, lines) {
  const own = new Map(d.phones.map((dp) => [keyOf(dp), dp]));
  const pairs = rows.map((r) => [r, own.get(`${BRAND[r.brand]}|${r.number}`)]).filter(([, dp]) => dp);
  const said = pairs.map(([r, dp]) => { const c = carrierIn(lists, r.carrier); return c && c !== dp.carrier ? c : null; });
  const open = pairs.map(([r, dp], i) => {
    const had = dp.phone.pasted || {};
    return (r.name && !had.name_text) || (r.note && !had.note) || (r.defect && !dp.defect) || (said[i] && opensCarrier(dp, d));
  });
  const { texts, guest, price } = cleanTexts(pairs.filter((_, i) => open[i]).map(([r]) => r), lines);
  const marks = [];
  const kept = [];
  let at = 0;
  pairs.forEach(([r, dp], i) => {
    if (said[i] && !opensCarrier(dp, d)) kept.push([dp.phone.number, said[i]]);
    if (!open[i]) return;
    const text = texts[at++];
    const had = { name_text: null, note: null, doubts: [], ...dp.phone.pasted };
    const name = had.name_text ? null : clean(text.name, NAME_MAX);
    const note = had.note ? null : clean(text.note, TEXT_MAX);
    const adds = { name, carrier: opensCarrier(dp, d) && said[i], note: note && `비고 ${note}`, defect: r.defect && !dp.defect && '불량' };
    const set = {};
    if (name || note) set.pasted = { ...had, name_text: had.name_text || name, note: had.note || note };
    if (adds.carrier) Object.assign(set, { carrier: adds.carrier, carrier_by: 'text' });
    if (adds.defect) set.defect = true;
    if (Object.keys(set).length) marks.push({ key: keyOf(dp), number: dp.phone.number, set, adds });
  });
  return { marks, kept, guest: guest && marks.length > 0, price: price && marks.length > 0 };
}
/** 이미 목록에 있는 폰 이야기: 더하는 것이 있으면 몇 대에 무엇을 더하는지, 나머지는 건너뛴다는 말. */
function oldInfos(marks, skipped, all) {
  if (!marks.length) return skipInfos(skipped, all);
  const what = Object.keys(ADDS).filter((k) => marks.some((m) => m.adds[k])).map((k) => ADDS[k]).join(' · ');
  return [`이미 목록에 있는 ${marks.length}대에 글의 내용을 더해요(${what})`, ...skipInfos(skipped - marks.length, all)];
}

/** 이름 뒤의 '였어요'/'이었어요'. */
const endsShut = (word) => (word.charCodeAt(word.length - 1) - 0xac00) % 28 > 0 && /[가-힣]$/.test(word); // 받침으로 끝나는지
const was = (word) => (endsShut(word) ? '이었어요' : '였어요');

// ---- 통신사(PA-통신사) ----

/** 저절로 채운 통신사: 거래처의 것 · 그 모델이 늘 쓰던 것 · 붙인 글의 폰이 모두 그것이라 위 칸에 채운 것(client/src/draft.rs와 같아요). */
const LOOSE = new Set(['supplier', 'model', 'guess']);

/**
 * 다시 정해도 되는 통신사인가요: 아직 모르거나 저절로 채운 것이에요. 사람이 고른 것 · 붙인 글에 적힌 것 · 상자가 자급제인 것은 그대로 둬요.
 * 누가 정했는지 없는 예전 초안의 아는 통신사는 사람이 고른 것으로 봐요.
 */
export function looseCarrier({ carrier, carrier_by: by }) {
  return by ? LOOSE.has(by) : !carrier || carrier === 'unknown';
}

/**
 * 통신사를 묻지 않고 다시 정할 폰들 `[{dp, carrier, carrier_by}]`: 거래처의 통신사(`own`)를 알면 그것, 모르면 그 모델이 지금까지 늘 쓰던
 * 통신사(`usualOf(dp)`, 미리 검사의 답). 앞 거래처의 통신사로 넣은 폰은 거래처를 바꿀 때 1/3에서 물어서(carrierFollow) 여기서는 안 바꿔요.
 * 붙인 글로 채운 통신사(guess)는 거래처의 것으로만 바꿔요: 모델이 늘 쓰던 것보다 그 글이 이 입고에 가까워요. 설정에 없는 통신사는 안 채워요.
 * 셈만 하고 폰은 안 바꿔요.
 */
export function carrierFills(phones, own, usualOf, carriers) {
  return phones.filter((dp) => looseCarrier(dp) && dp.carrier_by !== (own ? 'supplier' : 'guess'))
    .map((dp) => ({ dp, carrier: own || usualOf(dp), carrier_by: own ? 'supplier' : 'model' }))
    .filter((f) => f.carrier !== f.dp.carrier && (carriers || []).includes(f.carrier));
}

/** 거래처로 몰라서 모델이 늘 쓰던 통신사로 채운 폰의 노란 글(PC [입고하기]와 같은 말). */
export const GUESS_CARRIER = '거래처로는 몰라서 모델로 짐작했어요. 통신사가 맞나요?';

/**
 * 평소 통신사(`usual`)와 다를 때의 노란 글. 같거나 모르면 ''. `who`는 '이 거래처는' · '이 모델은'이에요.
 * `how`: 'few'면 아직 몇 대뿐이고 'most'면 다른 것도 섞여 있어서 '늘'이라고 하지 않아요(PC와 같은 말. 예전 서버는 안 줘요).
 */
export function usualText(who, usual, now, how) {
  const often = { few: '지난번에', most: '지금까지 거의' }[how] || '지금까지 늘';
  return usual && usual !== now ? `${who} ${often} ${usual}${was(usual)}` : '';
}

// ---- 붙인 글 → 입고 초안 ----

function carrierIn(lists, text) {
  const key = squeeze(text);
  return (key && ((lists && lists.carriers) || []).find((c) => squeeze(c) === key || squeeze(c).replace('+', '') === key.replace('+', ''))) || null;
}

const supplierIn = (lists, name) => ((lists && lists.suppliers) || []).find((s) => squeeze(s.name) === squeeze(name)) || null;

/** 거래처: 비어 있고, 글에 하나뿐이고, 목록에 있을 때만 채워요. 아니면 까닭을 말해요. 목록에 없는 이름은 `unknown`으로 돌려줘요. */
function supplierPlan(d, names, lists) {
  const chosen = d.supplier_id != null ? ((lists && lists.suppliers) || []).find((s) => s.supplier_id === d.supplier_id) : d.supplier_name ? { name: d.supplier_name } : null;
  if (chosen || d.supplier_id != null) {
    const others = chosen ? names.filter((n) => squeeze(n) !== squeeze(chosen.name)) : [];
    return { warn: others.length ? `거래처가 달라요: 글에는 ${others.join(' · ')}, 고른 것은 ${chosen.name}. 고른 대로 넣어요` : '' };
  }
  if (names.length > 1) return { warn: `글에 거래처가 ${names.length}곳이에요(${names.join(' · ')}). 한 입고에는 한 거래처만 넣어요. 거래처마다 나눠서 붙여 주세요` };
  if (!names.length) return {};
  const own = supplierIn(lists, names[0]);
  return own ? { id: own.supplier_id } : { unknown: clean(names[0], NAME_MAX), warn: `거래처 '${names[0]}'은(는) 목록에 없어요. 거래처를 골라 주세요` };
}

// ---- 손님 정보 · 금액(폰의 글에 남으면 초안에 저장되고 서버로 가요) ----

/**
 * 태어난 날(19 · 20이 앞에 있거나 점 · 줄표로 나눈 것도)과 그 뒤의 일곱 자리. 사이는 빈칸 · 기호나 '뒷자리'라는 말이에요. 시트의 칸(탭)은 안 넘어요.
 */
const RRN_PAIR = /(?<![\d-])(?<cen>19|20)?(?<yy>\d{2})(?<dot>[.-]?)(?<mm>0[1-9]|1[0-2])\k<dot>(?<dd>0[1-9]|[12]\d|3[01])(?<gap>(?:[^\p{L}\p{N}\n\t]|ㅡ){1,4}|[^\S\t]{0,3}\(?(?:뒷|뒤)\s?(?:자리|번호)?[^\S\t]?[:=]?[^\S\t]?)(?<no>[1-8]\d{6})(?!\d)/gu;
/**
 * 앞뒤를 말(90년 1월 1일 · 900101생 · 남 · 여 · (뒤) · 뒷자리)이나 줄 · 탭으로 떼어 적은 주민번호. 말로 적었으면 번호를 나열한 글이 아니라서 빼고, 줄 ·
 * 탭으로 나눴거나 태어난 날을 띄어 적은 것(90 01 01)은 손님의 이름이나 전화가 있을 때만 물어봐요(설치 전 점검 LASTGUEST-2).
 */
const RRN_APART = /(?<![\d-])(?<cen>19|20)?(?<yy>\d{2})(?:(?<mm>0[1-9]|1[0-2])(?<dd>0[1-9]|[12]\d|3[01])|(?<sep>[^\S\n\t]?[년./ -])[^\S\n\t]?(?<m2>0?[1-9]|1[0-2])[^\S\n\t]?[월./ -][^\S\n\t]?(?<d2>0?[1-9]|[12]\d|3[01])(?:[^\S\n\t]?일)?)(?!\d)(?<gap>(?:[^\p{L}\p{N}]|ㅡ|생|남[자성]?|여[자성]?|(?:뒷|뒤)\s?(?:(?:7|일곱)\s?)?(?:자리|번호)?(?:에?[는은]|[에이가])?){0,12}?)(?<no>[1-8]\d{6})(?!\d)/gu;
/** 하나로 이어 적는 기호: 태어난 날과 이걸로 이었으면 주민번호예요. */
const JOINED = /^[-_ㅡ~.·•ㆍ∙+=]+$/;
/** 나눠 적는 기호(없으면 빈칸이에요): 번호나 칸을 나열할 때도 써요. */
const APART = /^[/,:;|(→]*$/;
/** 뒤를 가린 주민번호(가림 글자 둘부터. '#1234567'은 폰 번호예요)와 성별 숫자까지만 적은 것. 요즘 날짜 뒤의 것('261223-1')은 차례예요. */
const HIDDEN_RRN = /(?<![\d-])\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?<!2[4-9]\d{4})(?: ?[-_ㅡ~.·•ㆍ∙/]{0,2} ?(?=(?:\d*[*●○◯xX#※×]){2})(?![*●○◯xX#※×]*\d{7})[\d*●○◯xX#※×]{5,8}(?![\dA-Za-z])|[-_ㅡ][1-8](?![\d-]))/g;
/** 읽개가 지우는 모양의 지어낸 주민번호: 앞이나 뒤가 없는 것을 이것으로 바꿔요. */
const SOME_RRN = '900101-1000000';
/** '주민번호 뒷자리 1234567' · '주민번호: 뒤7자리는 1234567'. 접수의 일련번호 칸(slip-paste.js)도 써요. */
export const BACK_RRN = /주민(?:등록)?\s?(?:번호)?\s?[:=]?\s?\(?(?:뒷|뒤)\s?(?:(?:7|일곱)\s?)?(?:자리|번호)?\)?\s?[이가는은]?\s?[:=]?\s?[1-8]\d{6}(?!\d)/g;
/** 띄어 이은 휴대폰 번호('010 - 1234 - 5678'). */
const ODD_TEL = /(?<!\d)(01[016789]) {0,2}[-.~·_ ] {0,2}(\d{3,4}) {0,2}[-.~·_ ] {0,2}(\d{4})(?!\d)/g;

/** 폰이 들어왔다는 말, 날짜 바로 앞에 적은 그 이름표(입고일:), 태어난 날 · 주민번호라는 말. */
const CAME = /입고|매입|반입|들어온/, CAME_AT = /(?:입고|매입|반입|들어온)\s?(?:일자?|날짜?)?\s?[:=(]?\s?$/, BORN = /생년|생일|(?:뒷|뒤)\s?(?:자리|번호)|주민/;
/** 모델 · 용량의 숫자 바로 뒤. 전화 번호 뒤는 아니에요. */
const AFTER_SIZE = /(?<![\d-])\d{1,4}(?:[GT]B?)?\s?$/i;
const TEL = /(?<!\d)0\d{1,2}[-. )]{0,2}\d{3,4}[-. ]?\d{4}(?!\d)/;

/** 두 숫자 사이에 쓴 기호(없으면 빈칸 둘)가 바로 앞이나 뒤에도 있나요: 번호나 칸을 나열한 글이에요. */
const listed = (mark, before, after) => (mark ? before.trimEnd().endsWith(mark[0]) || after.trimStart().startsWith(mark[0]) : before.endsWith('  ') || after.startsWith('  '));

/**
 * 주민번호 · 전화를 읽개가 아는 모양으로 고친 글(`plain`: 읽개가 곁의 이름과 같이 지워요)과, 주민번호를 고친 것이 있는지(`odd`). 그대로 두면 그 속의
 * 여섯 자리 · 일곱 자리가 폰 번호가 돼요. 폰 번호를 나열한 것일 수도 있으면 고치지 않고 `maybe`에 담아 물어봐요. 요즘 날짜와 이은 번호(261223.1234567)는
 * 떼어 놔요. `came`은 maybe 가운데 폰이 들어온 날(점 · 줄표로 적은 20년대 날짜) 뒤의 것이에요: 아이의 태어난 날과 모양이 같아서, 폰의 글이라는 증거가 있을
 * 때만이에요.
 */
function plainIds(text) {
  let odd = false;
  const maybe = new Set();
  const came = new Set();
  const tidied = tidy(text);
  const kind = memo((name) => nameKind([name], isPerson));
  /** 글에 적힌 사람: 틀림없는 이름이면 2, 두 글자라 매장(홍대)일 수도 있으면 1, 없으면 0. 모델 · 용량 바로 뒤의 말(S26 256 하늘)은 색이에요. */
  const who = (t) => [...t.matchAll(/(?<![가-힣])([가-힣]{2,5}?)(?:님|씨)?(?![가-힣])/g)].filter((m) => !AFTER_SIZE.test(t.slice(0, m.index)))
    .reduce((most, m) => Math.max(most, { sure: 2, ask: 1 }[kind(m[1])] || 0), 0);
  /** 머리글이 '입고일'인 칸들: `[몇째 칸, 글에서의 자리]`. */
  const cameCols = memo(() => {
    let from = 0;
    return tidied.split('\n').flatMap((line) => {
      const at = from;
      from += line.length + 1;
      return CAME.test(line) ? line.split('\t').flatMap((cell, i) => (CAME.test(cell) ? [[i, at]] : [])) : [];
    });
  });
  const isStock = (t) => readStock(t).rows.some((r) => r.name && /\d/.test(r.name));
  const ask = (no, day, sep, all, at, end) => {
    maybe.add(no).add(`0${day}`);
    if (!/[./-]/.test(sep) || !/^2/.test(day) || BORN.test(tidied)) return;
    const from = all.lastIndexOf('\n', at - 1) + 1;
    const left = all.slice(from, at), right = all.slice(end).split('\n', 1)[0], line = all.slice(from, end) + right;
    const sheet = line.includes('\t');
    if (CAME_AT.test(left) || (sheet && cameCols().some(([i, top]) => top < from && i === left.split('\t').length - 1))) { came.add(no); return; }
    const [, name] = left.match(/([가-힣]{2,4})[^가-힣A-Za-z\d]*$/) || [];
    if (who(left) === 2 || (name && kind(name) && !AFTER_SIZE.test(left.slice(0, left.lastIndexOf(name))))) return;
    // 시트의 줄은 모델 · 날짜 · 번호 다음에 산 손님을 적기도 해요
    if (sheet && isStock(`${left} ${no}`)) { came.add(no); return; }
    const seen = Math.max(who(left), who(right));
    if (seen < (sheet || TEL.test(left) || TEL.test(right) ? 1 : 2) && (CAME.test(line) || isStock(line))) came.add(no);
  };
  const cols = serialCols(tidied);
  const guest = memo(() => { // 손님의 전화나 틀림없는 이름이 적힌 글
    const seen = noTown(tidied.replace(RRN_APART, SOME_RRN));
    const { values } = splitCustomer(seen);
    return !!(values.phone || values.agent_phone) || guestNames(seen, values, memo((name) => nameKind(name.split(' '), isPerson))).sure.size > 0;
  });
  const plain = tidied.replace(RRN_APART, (m, ...rest) => {
    const [at, all, { cen, yy, mm, dd, sep, m2, d2, gap, no }] = rest.slice(-3);
    const day = yy + (mm || m2.padStart(2, '0')) + (dd || d2.padStart(2, '0'));
    if (isLate(day) || !bornSo(cen, yy, no) || inSerial(all, gap, at + m.length, cols)) return m;
    const split = /[\n\t]/.test(gap);
    // 년 · 월 · 일로만 적은 20년대 날짜는 들어온 날일 수도 있어요
    if (!split && (/[가-힣]/.test(gap) || (/년/.test(sep) && !/^2/.test(day)))) {
      odd = true;
      return `${day}-${no}`;
    }
    if ((split || sep) && m.search(RRN_PAIR) < 0 && guest()) ask(no, day, sep || '', all, at, at + m.length);
    return m;
  }).replace(RRN_PAIR, (m, ...rest) => {
    const [at, all, { cen, yy, dot, mm, dd, gap, no }] = rest.slice(-3);
    const day = yy + mm + dd;
    const mark = gap.replace(/\s/g, '');
    const joined = JOINED.test(mark);
    if (isLate(day)) return joined && mark !== '-' ? `${m.slice(0, -gap.length - no.length)} ${no}` : m;
    const fits = bornSo(cen, yy, no);
    const bare = !cen && !dot;
    const split = bare && APART.test(mark) && !/^2/.test(day) && !listed(mark, all.slice(0, at), all.slice(at + m.length)); // 20년대 날짜는 들어온 날일 수도 있어요
    if (joined ? bare || fits : fits && (split || /뒷|뒤/.test(mark))) {
      odd = true;
      return `${day}-${no}`;
    }
    if (fits) ask(no, day, dot, all, at, at + m.length);
    return m;
  }).replace(HIDDEN_RRN, SOME_RRN).replace(BACK_RRN, SOME_RRN).replace(ODD_TEL, '$1-$2-$3');
  return { plain, odd: odd || plain.includes(SOME_RRN), maybe, came };
}
const isLate = (day) => /^2[4-9]/.test(day);
/** 태어난 해와 뒷자리의 첫 숫자가 맞아요(읽개와 같아요). */
const bornSo = (cen, yy, no) => (cen ? cen === '19' : yy > 29) !== '3478'.includes(no[0]);

/** 읽개와 같은 줄들(줄 번호는 1부터): 시트의 한 칸 안에서 바꾼 줄은 한 줄이에요. */
const linesOf = (text) => (text.includes('\t') ? text.replace(/(^|[\t\n])"((?:[^"]|"")*)"(?=[\t\n]|$)/g, (m) => m[0] + m.slice(1).replace(/\n/g, ' ')) : text).split('\n');

const memo = (f) => { const had = new Map(); return (k) => { if (!had.has(k)) had.set(k, f(k)); return had.get(k); }; };
const wordsOf = (s) => s.split(/[\s,/|()[\]:;·]+/).filter(Boolean);
const GUEST = ['name', 'phone', 'rrn', 'addr', 'account', 'holder', 'agent', 'agent_phone', 'agent_rrn'];
/** 집 · 가게 전화. splitCustomer는 누구 것인지 몰라서 안 넣지만, 곁의 이름은 빼요. */
const LAND = /(?<!\d)0\d{1,2}[-. )]{1,2}\d{3,4}[-. ]\d{4}(?!\d)/;
const STREET = /[가-힣](?:로|길|동|리|읍|면)\s?\d/;
/** 태어난 날로 보이는 여섯 자리(요즘 날짜는 아니에요). 곁의 이름만 빼요. */
const BIRTH = /(?<!\d)(?!2[4-9])\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?!\d)/;
const NEAR_ID = new RegExp(`${LAND.source}|${PRIVATE.source}|${BIRTH.source}`, 'g');
/** 전화 · 주민번호가 적힌 줄인가요(요즘 날짜 뒤의 번호는 아니에요). */
const hasId = (line) => LAND.test(line) || (line.match(PRIVATE) || []).some((m) => !isLate(m));
/** 읽개가 이름으로 보는 색 · 물건 말. */
const THINGS = new Set('오닉스 모서리 모퉁이 유리막 안테나 전면부 상단부 하단부 공단말 신단말 선개통 사용감 최상급 노박스 설명서 노트북 마스크'.split(' '));
/** 틀림없는 손님 이름인가요: 읽개가 주민번호 곁에서 지우는 말이에요. 동네(부천) · 물건 말(한정판)과 헷갈리는 것은 아니에요. */
const isPerson = (w) => {
  const text = (s) => readStock(`QW3RT5YU8P ${s}`).rows.map((r) => `${r.name} ${r.note}`).join(' ');
  return /^[가-힣]{2,5}$/.test(w) && !THINGS.has(w) && text(w).includes(w) && !text(`${w} 900101-1234567`).includes(w);
};

/** 영문 이름이 아닌 말(색 · 모델 · 통신사는 읽개가 알아요). */
const NOT_LATIN = /^(?:NEW|BOX|VIP|LTE|USIM|ESIM|OK|AS|TEST|DEMO|USED|CASE|WIFI|VAT|NFC|NEGO|LILAC|PEACH)$/;
/** 전화 곁의 이 낱말들이 손님 이름인가요: 틀림없으면 'sure', 이름인지 모르면 'ask'(두 글자 이름은 부천 · 정품과 모양이 같아요), 아니면 ''. 읽개에 물어봐요. */
function nameKind(words, person) {
  const said = (s) => splitCustomer(`${s} 010-0000-0000`).values.name === s;
  const text = words.join(' ');
  if (words.every((w) => /^[A-Za-z][A-Za-z.'-]*$/.test(w))) {
    const caps = words.map((w) => w.replace(/\./g, '').toUpperCase().replace(/^.$/, '$&$&')); // 읽개는 두 글자부터 이름으로 봐요('VAN A')
    if (caps.some((w) => NOT_LATIN.test(w))) return '';
    return said(caps.length > 1 ? caps.join(' ') : `KIM ${caps[0]}`) ? (caps.length > 1 ? 'sure' : 'ask') : '';
  }
  const joined = words.join('');
  if (!/^[가-힣]{2,8}$/.test(joined) || THINGS.has(joined) || /[품판퀵발만음됨림]$/.test(joined)) return person(joined) ? 'sure' : '';
  if (joined.length < 3) return said(joined) ? 'ask' : '';
  // '김 가상' · '응우옌 반 가상' · '응우옌반가상'
  if (words.length > 1 ? said(text) || (joined.length > 3 && said(joined)) : person(joined) || (joined.length > 4 && said(joined))) return 'sure';
  return words.length === 1 && said(joined) ? 'ask' : '';
}

const NAME_LABEL = '(?:이름|성함|성명|고객명?|가입자|명의자?|예금주)';
/** 이름과 번호 사이에 오는 말. */
const LABEL = new RegExp(`^(?:${NAME_LABEL}|고객님|손님|님|씨|연락처|전화(?:번호)?|(?:휴대|핸드)폰(?:번호)?|번호|주민(?:등록)?(?:번호)?|생년월일|주소|(?:법정)?대리인|보호자)$`);
/** 줄의 손님 이름 `{sure, ask}`(낱말들): 전화 · 주민번호 · 태어난 날 · 주소의 앞뒤 네 낱말 안과, splitCustomer가 이름으로 본 것(`values`)에서 찾아요. `kind`는 nameKind예요. */
function guestNames(text, values, kind) {
  const out = { sure: new Set(), ask: new Set() };
  const isName = (words, near) => {
    const name = words.map((w) => w.replace(/(?:고객)?님$|씨$/, '')).join(' ');
    let k = kind(name);
    if (k === 'ask' && new RegExp(`${NAME_LABEL}\\s?[:=]?\\s?${name}`).test(text)) k = 'sure';
    if (k !== 'sure' && !(k && near)) return false;
    for (const w of words) for (const x of wordsOf(w)) out[k].add(x);
    return true;
  };
  /** `side`는 번호에서 가까운 낱말부터예요(번호의 앞이면 `back`: 적힌 차례의 거꾸로). */
  const look = (side, back) => {
    const some = side.filter((w) => w && !LABEL.test(w)).slice(0, 4);
    const end = some.findIndex((w) => !/^[A-Za-z가-힣.'-]+$/.test(w));
    const run = end < 0 ? some : some.slice(0, end);
    for (let i = 0; i < run.length; i++) {
      for (let n = run.length - i; n > 0; n--) {
        const words = run.slice(i, i + n);
        if (isName(back ? words.reverse() : words, i === 0)) { i += n - 1; break; }
      }
    }
  };
  for (const v of [values.name, values.holder, values.agent]) if (v) isName(v.split(' '), true);
  const spots = [...text.matchAll(NEAR_ID)].filter((m) => !isLate(m[0])).map((m) => [m.index, m.index + m[0].length]);
  const street = (values.addr || '').split(' ');
  const [from, to] = [text.indexOf(street[0]), text.lastIndexOf(street[street.length - 1])];
  if (values.addr && from >= 0 && to >= from) spots.push([from, to + street[street.length - 1].length]);
  for (const [a, b] of spots) {
    look(text.slice(0, a).replace(/[\s/|,:;()·-]+$/, '').split(/[/|,;()·\t]/).pop().split(/[\s:]+/).reverse(), true);
    look(text.slice(b).replace(/^[\s/|,:;()·-]+/, '').split(/[/|,;()·\t]/)[0].split(/[\s:]+/), false);
  }
  return out;
}

/** 뒤의 수가 금액인 말(날짜와 단위가 붙은 수는 아니에요). */
const MONEY = '(?:실|세금|최종|합계|매입|공급|입금|정산|결제)?(?:(?:매입|도매|소매|매출|공급|납품|입금|정산|결제|넘김|현금)가?|(?:입고|출고|판매|구매|할인|중고|최종|넘긴|특|정|단|원)가|공급(?:가액|대가)'
  + '|(?:기기|단말기?)값|가격|금액|계산서|대금|잔금|정산금|원금|할원|합계|총액|현완|완납|시세|네고|리베(?:이트)?|마진|장려금|차비|부가세|vat)(?:\\s?(?:포함|별도))?\\s?[:=]?\\s?';
/** 돈 말 뒤의 날짜(12/23 · 12.23 · 2026-12-23). */
const MONEY_DAY = '(?:20)?\\d\\d[-./]\\d{1,2}[-./]\\d|(?:0?[1-9]|1[0-2])(?:\\/|\\.(?=\\d\\d))(?:0?[1-9]|[12]\\d|3[01])(?!\\d)';
const SUM = '[₩\\\\]?(?:\\d{1,3}(?:[,.]\\d{3})+|[1-9]\\d{2,4}00|[1-9]\\d{1,3}(?:\\.\\d{1,4})?)(?:\\s?만(?!료|기|족)(?:\\s?\\d\\s?천)?(?:\\s?\\d{1,4}(?=\\s?원))?|\\s?천(?!안))?(?:\\s?원)?';
const NAMED_SUM = `${MONEY}(?!${MONEY_DAY})${SUM}(?:\\s?[-/~]\\s?${SUM})*(?!-\\d)`;
/** 수 뒤의 단위('개통' · '대리점' · '일시불' 같은 말의 첫 글자는 아니에요). */
const UNIT = '인치|형|개(?!통|봉|인)|대(?!금|리|납|여|기|체)|일(?!요|시|반|괄)|월(?!요)|년|차(?!액|비|감)|번(?!호)|호(?!환)|명(?!의)|건|회(?!수|사)|시(?!세|재|작)|분(?!할|실)|층';
const priceOf = (...shapes) => new RegExp(`(?<![\\dA-Za-z,.]|iOS |버전 )(?:${shapes.join('|')})(?![\\dA-Za-z,%]|\\.\\d|\\s?(?:${UNIT}))`, 'gi');
const NAMED_PRICE = priceOf(NAMED_SUM);
/**
 * 비고 · 모델 글에 적힌 금액: 쉼표 · 원 · 만 · 천이 있는 것, 00으로 끝나는 여섯 자리부터, 만 원으로 줄인 것(115.5 · 85+15), 돈 말 뒤의 수예요.
 * 날짜(12.23 · 26.03까지) · 98.5% · 12.9인치 · 24개월 · 256만과 16+256(용량)은 아니에요.
 */
const PRICE = priceOf(
  NAMED_SUM,
  '(?:입고|출고|판매|구매)\\s?[:=]?\\s?(?!(?:0\\d|1[0-2])(?:[0-2]\\d|3[01])(?!\\d))(?:[1-9]\\d{2,3}|[4-9]\\d)(?:\\.\\d{1,2})?', // 40보다 작은 수나 1223은 날짜일 수 있어요
  '[₩\\\\]\\s?\\d[\\d,.]*',
  '\\d{1,3}(?:,\\d{3})+(?:\\s?원)?',
  '(?!(?:128|256|512)\\s?만(?!\\s?\\d{0,4}\\s?[천원]))\\d{1,4}(?:\\.\\d{1,4})?\\s?만(?!료|기|족)(?:\\s?\\d\\s?천)?(?:\\s?\\d{1,4})?(?:\\s?원)?',
  '\\d{1,9}\\s?천?\\s?원',
  '\\d{3,5}\\s?천(?![가-힣])',
  '[1-9]\\d{3,6}00',
  '\\d{2,3}(?:\\.\\d)?\\+(?!(?:64|128|256|512)(?!\\d))\\d{1,3}(?:\\.\\d)?',
  '(?!2\\d\\.(?:(?:0[1-9]|1[0-2])(?!\\d)|\\d\\s?(?:까지|부터|만[료기])))(?:[2-9]\\d|\\d{3})\\.\\d{1,2}',
);
/** 금액 같은데 어디까지인지 · 맞는지 몰라서 지워 달라고 하는 것: 한글로 적은 금액('백십오만오천원')과 뒤의 말로만 아는 것('105에 드려요'). */
const MAYBE_PRICE = /[일이삼사오육칠팔구십백]{1,6}만(?:\s?[이삼사오육칠팔구]?천)?(?:\s?[이삼사오육칠팔구]?백)?\s?원(?!하|래)|[일이삼사오육칠팔구십백]{2,6}만(?:\s?[이삼사오육칠팔구]?천)?(?![가-힣])|(?<![\dA-Za-z,.])(?:\d{3,4}|[4-9]\d)(?:\.\d{1,2})?(?:에|까지)\s?(?:매입|넘기|넘김|넘겨|드려|드림|드릴|가져|가능)/;

/** splitCustomer가 '갤럭시 … 배터리 98'을 '○○시 … ○○리 98'이라는 주소로 보지 않게 사이를 점으로 이어요(wordsOf는 점에서도 나눠요). */
const noTown = (s) => s.replace(/갤럭시\s|배터리\s?(?=\d)/g, (m) => `${m.trim()}·`);

/**
 * 폰마다 남길 모델 글과 비고 `[{name, note}]`. 전화 · 주민번호 · 주소 · 계좌가 적힌 줄이면 그것과 곁의 이름을 빼고, 금액도 빼요. 전화 등은 읽개가 먼저 빼서
 * 이름만 남으니, 비고가 아니라 그 줄(`lines`)을 보고 정해요. 이름만 적은 비고('김가상 급함')는 손님 것인지 몰라서 그대로예요.
 * `guest` · `price`는 뺀 것이 있는지, `asks`는 금액 · 이름이 남은 것 같아서 물어볼 `[어디에 무엇이, 번호]`들이에요.
 */
function cleanTexts(rows, lines) {
  const person = memo(isPerson);
  const kind = memo((s) => nameKind(s.split(' '), person));
  const guestless = memo((text) => {
    const { values, rest } = splitCustomer(noTown(text));
    const { sure, ask } = guestNames(text, values, kind);
    const isGuest = (w) => person(w) || sure.has(w);
    if (!GUEST.some((k) => values[k] !== undefined) && !LAND.test(text) && !(BIRTH.test(text) && wordsOf(text).some(isGuest))) return null;
    return { left: wordsOf([...rest, values.name, values.holder, values.agent].join(' ')).filter((w) => !isGuest(w)), isGuest, ask };
  });
  const out = { texts: [], guest: false, price: false, asks: [] };
  const priceless = (s) => { const v = s.replace(PRICE, ' '); out.price = out.price || v !== s; return v; };
  for (const r of rows) {
    const line = (lines[r.line - 1] || '').replace(NAMED_PRICE, ' '); // '공급가 105'를 주소로 보지 않게요
    let name = priceless(r.name || '');
    let note = priceless(r.note || '');
    const guest = note || hasId(line) || BIRTH.test(line) || STREET.test(line) || name.split(' ').some(person) ? guestless(line) : null;
    if (guest) {
      note = note.split(/\s+/).filter((w) => wordsOf(w).length && wordsOf(noTown(w)).every((x) => guest.left.includes(x))).join(' ');
      name = name.split(' ').filter((w) => !guest.isGuest(w)).join(' ');
    }
    const own = guestless(name);
    if (own) name = own.left.join(' ');
    out.guest = out.guest || !!guest || !!own || hasId(line);
    out.texts.push({ name, note: /[\p{L}\p{N}]/u.test(note) ? note : '' });
    for (const [where, text] of [['비고', note], ['모델 글', name]]) {
      if (MAYBE_PRICE.test(text)) out.asks.push([`${where}에 금액이`, r.number]);
      if (guest && wordsOf(text).some((w) => guest.ask.has(w))) out.asks.push([`${where}에 손님 이름이`, r.number]);
    }
  }
  return out;
}

// ---- 띄어 쓴 번호 ----

const SPACED_WHY = '한 번호면 띄지 말고 붙여 써 주세요';

/** 세 자리와 네 자리로 띄어 쓴 번호('765 4321', 다른 번호 뒤에서도요). 용량 뒤의 수(256 1155)와 전화의 뒤(010 123 4567)는 아니에요. */
const SPACED = /(?:(?<![\dA-Za-z][ -]?)|(?<=(?<![\d-])\d{7} ))(?!(?:128|256|512)[ -])(?:\d{3}[ -]\d{4}|\d{4}[ -]\d{3})(?![ -]?[\dA-Za-z])/g;

/** 못 읽은 줄들 `[{line, text, why}]`에 띄어 쓴 번호를 까닭과 같이 더해요: 읽개는 이것을 번호로 안 읽고 말없이 넘어가기도 해요. */
function withSpaced(bad, lines, rows) {
  const read = new Set(rows.map((r) => r.number));
  const spaced = lines.flatMap((l, i) => {
    const some = (l.match(SPACED) || []).filter((n) => !read.has(n.replace(/\D/g, '')));
    return some.length ? [{ line: i + 1, text: some.join(' · '), why: SPACED_WHY }] : [];
  });
  const at = new Set(spaced.map((b) => b.line));
  return [...bad.filter((b) => !at.has(b.line)), ...spaced].sort((a, b) => a.line - b.line);
}

// ---- 붙인 번호와 친 번호 ----

/**
 * 창의 칸에 이번에 들어온 글 가운데 붙인 글(손으로 친 것이면 ''). `was`는 들어오기 전의 글과 바뀔 자리 `{text, from, to}`, `text`는 들어온 뒤의 글,
 * `type`은 들어온 방법(inputType)이에요. 자판의 클립보드는 붙이기라고 안 알려 줘서, 한 번에 두 글자 이상 들어오면 붙인 것으로 봐요: 치는 글은 한 글자씩
 * 늘어요. 글자를 조합하는 자판은 칠 때마다 치던 낱말을 통째로 다시 넣어서, 그 낱말에서 늘어난 글만 봐요.
 */
export function pastedPiece(was, text, type) {
  if (/^history/.test(type)) return ''; // 되돌리기 · 다시 하기는 앞에 들어온 글이에요: 붙인 것이면 그때 세었어요
  const got = text.slice(was.from, text.length - (was.text.length - was.to));
  const had = type === 'insertCompositionText' ? was.text.slice(was.from, was.to) : '';
  let a = 0; // 앞이 같은 만큼
  while (a < had.length && had[a] === got[a]) a++;
  let b = 0; // 뒤가 같은 만큼
  while (a + b < had.length && had[had.length - 1 - b] === got[got.length - 1 - b]) b++;
  const grown = got.slice(a, Math.max(a, got.length - b));
  return grown.length > 1 ? grown : '';
}

/**
 * 창의 칸에 손으로 친 번호인가요(번호를 주면 참 · 거짓이에요). `pasted`는 붙인 글, `read`는 거기서 읽힌 번호예요. 읽혔거나 그대로 적혀 있으면(번호 안의
 * 빈칸 · 줄표만 다른 것도) 붙인 번호이고, 나머지는 치거나 고친 번호예요.
 */
function typedIn(pasted, read) {
  const got = new Set(read);
  const whole = pasted.toUpperCase();
  return (n) => !got.has(n) && !new RegExp(`(?<![A-Z0-9])${[...n].join('[ \\t-]*')}(?![A-Z0-9])`).test(whole);
}
const never = () => false;

// ---- 글에 적힌 대수 ----

/** '총' 없이 적은 대수: '블랙 3대 보냅니다' · '3대입니다'. '1대당' · '2대씩' · '2대는' · '3대리점' · 'S26대'는 아니에요. */
const COUNT = /(?<![A-Za-z](?<!SK|KT|LG)|\d|\d[.,]|아이폰|플립|폴드|노트|제)(\d{1,3})\s?대(?:입니다|이에요|예요|이요|요|임|를|가|만)?(?![\p{L}\d])/gu;
/**
 * 이번에 온 폰을 센 말이 아니에요: 앞의 말('나머지 2대' · '내일 2대' · '불량 1대' · '퀵 1대' · '버즈3 1대')과 뒤의 말('3대 중' · '2대 내일' · '1대 취소' ·
 * '1대 100만원' · '1대 박스 찌그러졌어요').
 */
const NOT_BEFORE = /(?:나머지|남은|추가|불량|취소|반품|교환|기존|어제|그제|내일|모레|지난\s?번?|다음|퀵|(?<!\d)차|차량|오토바이|(?:워치|버즈|패드|태블릿|탭)[^,/·()대]{0,20})\s*$/;
const NOT_AFTER = /^(?:\s*(?:중(?!고)|더(?!\p{L})|이상|이하|미만|한정|내일|모레|다음|남(?:았|은|아|음)|쓰|사용|[\d,.]+\s?[만천원])|[^\d.,(·/]*?(?:불량|취소|반품|교환|추가|빼|제외|파손|고장|하자|찌그|누락|분실|보류|환불|반납|회수))/u;
/**
 * 주문 · 재고처럼 온 것과 다를 수 있는 수('주문 5대 / 출고 3대' · '재고 S26 5대' · '5대 주문하신 것'). 그 줄에 보낸다는 말이 이어지면('주문하신 3대 보냅니다')
 * 온 대수예요. 보낸다는 말 뒤에 다른 수가 있으면('출고 3대') 그 수의 말이에요.
 */
const ORDER = '(?:주문|예약|요청|부탁|발주|신청|입금|미납|재고|잔여|품절|미출고|개통)';
const SEND = '(?:보내|보냅|보냈|보낸|발송|(?<!미)출고|배송|출발|나갑|나갔|입고|도착|드립)';
const ORDER_BEFORE = new RegExp(`${ORDER}(?:(?!${SEND}).)*$`);
const ORDER_AFTER = new RegExp(`^\\s?${ORDER}`);
const SENT = new RegExp(`^(?:(?!${ORDER}).)*?${SEND}(?!\\s?(?:수량|대수)?\\s?[:=]?\\s?\\d)`);
const ORDER_SENT = new RegExp(`^[^\\d]*?${SEND}(?!\\s?(?:수량|대수)?\\s?[:=]?\\s?\\d)`);
/** 나이의 앞뒤 말('고객님 30대' · '20대 여성'). */
const AGE_BEFORE = /(?:나이|연령대?|고객님?|손님|남성|여성|남자|여자|[남여])\s?[:=]?\s*$/;
const AGE_AFTER = /^\s?(?:[초중후]반|[남여](?:성|자|학생|$|[\s,/)])|고객|손님|부부|커플|어르신|학생|요금)/;
/** 수의 앞뒤 글은 이만큼만 봐요: 줄을 안 바꾼 긴 글도 느려지지 않아요. */
const NEAR = 60;
/** 이번에 온 폰을 센 수인가요: `before` · `after`는 그 줄의 앞뒤 글이에요. */
function isCame(n, before, after) {
  if (NOT_BEFORE.test(before) || NOT_AFTER.test(after)) return false;
  if (ORDER_AFTER.test(after) ? !ORDER_SENT.test(after) : ORDER_BEFORE.test(before) && !SENT.test(after)) return false;
  return !(n < 100 && n % 10 === 0 && (AGE_BEFORE.test(before) || AGE_AFTER.test(after)));
}
const sum = (ns) => ns.reduce((a, b) => a + b, 0);

/**
 * 수 앞의 말이 무엇의 수인지 `{label, model, brand}`: 폰 이름 · 색 · 용량 · 통신사 · 매장이면 그 말이고('S26 블랙 2대' · '본점 1대'), 아니면 ''예요
 * ('오늘 5대' · '1차 3대'). 읽개는 이름 옆의 모르는 말도 이름으로 봐서('S26 발송'), 낱말마다 다시 물어봐요.
 */
function labelOf(s, names) {
  const brand = (s.match(/갤럭시|아이폰/) || [])[0];
  const name = readStock(`${s}\n1234567\n${s}\nQW3RT5YU8P`).rows.map((r) => r.name).find(Boolean) || brand;
  if (name) {
    const words = wordsOf(name);
    return { label: words.length > 1 ? words.filter((w) => labelOf(w, names).label).join(' ') : name, model: true, brand };
  }
  const [r] = readStock(`${s}\n1234567`, names).rows;
  return { label: (r && (r.note || r.carrier || r.place)) || '', model: false };
}

/** '총' 없이 적은 대수 `{told, every}`: told는 이번에 온 폰을 센 수(줄 → `[{n, head: 앞의 말}]`), every는 주문 · 내일처럼 뺀 것까지 모두예요. */
function toldIn(lines) {
  const every = [];
  const told = new Map();
  lines.forEach((line, i) => {
    let from = 0;
    for (const m of line.matchAll(COUNT)) {
      const n = Number(m[1]);
      const to = m.index + m[0].length;
      every.push(n);
      if (n && isCame(n, line.slice(Math.max(0, m.index - NEAR), m.index), line.slice(to, to + NEAR))) {
        if (!told.has(i)) told.set(i, []);
        told.get(i).push({ n, head: line.slice(Math.max(from, m.index - NEAR), m.index).trim() });
      }
      from = to;
    }
  });
  return { told, every };
}

/**
 * '총' 없이 적은 대수를 읽은 폰과 견줘요 → `{said, asks}`(읽개의 `said`는 '총 3대' · 시트의 합계만 봐요). said: 글에 적힌 온 대수(안 적혔거나 읽은 폰과
 * 맞으면 0), asks: 수가 서로 다르거나 읽은 것보다 적어서 사람에게 물어볼 수들. 무엇의 수인지 적힌 것('S26 2대' · '블랙 1대 1234567')은 그 줄이나 바로 아래의
 * 폰과 견줘요: 몇 줄에만 적힌 수나 상관없는 수를 온 대수로 보면, 폰을 다 읽고도 온 대수가 틀려요.
 */
function countIn(lines, { rows, bad, cut }, names) {
  const read = rows.length + (cut || 0);
  const { told, every } = toldIn(lines);
  const label = memo((s) => labelOf(s, names));
  const on = new Map(); // 줄마다 읽은 폰
  for (const r of rows) on.set(r.line - 1, [...(on.get(r.line - 1) || []), r]);
  const lost = new Set(bad.map((b) => b.line - 1));
  const within = (s, text) => { const has = new Set(wordsOf(text)); return wordsOf(s).every((w) => has.has(w)); };
  /**
   * 그 줄의 폰 수, 그 줄에 번호가 없으면 바로 아래에 이어진 폰(다음 이름이나 다음 수까지)의 수(`n`). 폰 사이에 다른 글이 있으면 거기까지의 수도
   * 줘요(`at`). `miss`: 거기에 못 읽은 번호가 있어요. `inner`: 그 폰들의 줄에도 수가 적혀 있어요('S26 3대' 아래의 '블랙 1대 1234567').
   */
  const under = memo((i) => {
    const at = [];
    if (on.has(i) || lost.has(i)) return { n: (on.get(i) || []).length, at, miss: lost.has(i), inner: false };
    let n = 0;
    let miss = false;
    let inner = false;
    const heads = told.get(i).map((x) => label(x.head)).filter((x) => x.model);
    for (let j = i + 1, gap = 0; j < lines.length && gap < 5; j++) {
      const its = on.get(j) || [];
      if (!its.length && lost.has(j)) { miss = true; continue; }
      // 번호를 뺀 글에 적힌 이름만 봐요: 읽개가 붙인 이름은 이름이 여럿 이어질 때 짐작이에요.
      const own = label(its.reduce((s, r) => s.replace(r.number, ' '), lines[j].slice(0, NEAR).toUpperCase()).trim());
      const mine = [own.label, ...its.map((r) => BRAND[r.brand])].join(' ');
      const next = own.model && heads.length > 0 && !heads.some((x) => within(x.label.toUpperCase(), mine)); // 다른 폰 이름('S26 3대' 아래의 'A17 1234567')
      if (its.length ? n && !inner && (told.has(j) || next) : lines[j].trim() && (!n || told.has(j) || own.label)) break;
      if (n && (!its.length || told.has(j) || own.label)) at.push(n);
      gap = its.length ? 0 : gap + 1;
      n += its.length;
      inner = inner || (its.length > 0 && told.has(j));
    }
    return { n, at, miss, inner };
  });
  const having = (s) => rows.filter((r) => within(s, [BRAND[r.brand], r.name, r.carrier, r.place].join(' '))).length;
  /** 아래에 폰과 같이 한 번 더 적은 수예요('S26 블랙 2대, 실버 1대'라고 적고, 밑에 'S26 블랙 2대'와 번호들). */
  const again = (x) => [...told].some(([j, ns]) => (under(j).n || under(j).miss) && ns.some((y) => y.n === x.n && within(x.label, label(y.head).label)));

  const totals = []; // 온 대수를 적은 말일 수 있는 수
  const short = new Map(); // 이름마다 적힌 것보다 덜 읽은 수
  let fit = 0; // 적힌 수와 맞은 폰
  let vague = false; // 어느 폰이 어느 이름의 것인지 몰라요(적힌 수보다 폰이 많은 이름 · 이름이 여럿 이어져 읽개가 짐작한 이름)
  const loose = new Map(); // 읽개가 이름을 못 붙인 폰의 것일 수 있는 수
  for (const [i, ns] of told) {
    const { n, at, miss, inner } = under(i);
    const fits = (q) => n > 0 && (q === n || at.includes(q));
    const all = sum(ns.map((x) => x.n));
    if (fits(all)) {
      if (all === read && ns.some((x) => !label(x.head).label)) totals.push(all);
      else fit += all;
      continue;
    }
    let its = ns.map((x) => ({ ...x, ...label(x.head) }));
    // 앞의 수를 나눠 적은 것이면('5대(갤럭시 3대, 아이폰 2대)' · 'S26 3대 블랙 2대 실버 1대') 앞의 수만 봐요.
    const top = its.find((x, k) => {
      const rest = its.filter((y) => y !== x);
      if (x.n !== sum(rest.map((y) => y.n))) return false;
      return /^[(:=[-]/.test((its[k + 1] || x).head) || (rest.length > 1 && x.model && !rest.some((y) => y.model));
    });
    if (top) its = [top];
    const bare = its.filter((x) => !x.label).map((x) => x.n);
    if (n || !miss) totals.push(...bare);
    else loose.set(i, sum(bare)); // 못 읽은 그 폰의 수일 수 있어요
    its = its.filter((x) => x.label);
    const q = sum(its.map((x) => x.n));
    if ((n || miss) && its.length) {
      if (fits(q)) fit += q;
      else if (q > n && !inner) short.set(squeeze(its.map((x) => x.label).join('')), q - n);
      else vague = true;
      continue;
    }
    for (const x of its.filter((y) => !again(y))) {
      const k = having(x.label);
      const none = x.model && ((x.brand && !rows.some((r) => BRAND[r.brand] === x.brand)) || rows.every((r) => r.name)); // 그 폰이 정말 없어요
      if (k === x.n) continue;
      if (k === read) totals.push(x.n); // 폰이 모두 그 이름이라 온 대수를 적은 말이에요
      else if (!k && !none) loose.set(squeeze(x.label), x.n);
      else if (k < x.n && (!k || x.label === x.brand)) short.set(squeeze(x.label), x.n - k);
      else vague = true;
    }
  }

  const kept = [...told.values()].flat().map((x) => x.n);
  const asks = uniq(kept);
  const maybe = sum([...loose.values()]);
  const lack = sum([...short.values()]) + (fit === read ? maybe : 0);
  if (totals.includes(read) || (read && fit === read && !lack)) return { said: 0, asks: totals.some((t) => t > read) ? asks : [] };
  if (maybe && fit !== read) totals.push(maybe);
  if (lack) totals.push(read + lack);
  const [one = 0, ...others] = uniq(totals);
  const clear = !vague && !others.length && (!one || one > read);
  // 적힌 수(나 한 줄의 수)를 더하면 읽은 대수일 때('블랙 2대, 실버 1대')는, 모자란 이름이 뚜렷할 때만 물어봐요.
  const adds = [kept, every, ...[...told.values()].filter((ns) => ns.length > 1).map((ns) => ns.map((x) => x.n))].some((ns) => sum(ns) === read);
  if (adds) return { said: 0, asks: (clear && one) || totals.some((t) => t > read && t !== read + lack) ? asks : [] };
  return clear ? { said: one, asks: [] } : { said: 0, asks };
}

// ---- 글에 적힌 매장 ----

/**
 * 넣을 폰(`put`)에 다른 매장 것이 섞여 있으면 몇 대가 어디로 들어가는지 말해요(없으면 ''). 위치는 글로 안 바꿔요: 잘못 읽으면 다른 매장 재고가 돼요.
 * `here`는 지금 등록하면 들어갈 위치의 번호(모르면 null)예요. 매장을 이미 골랐으면(`picked`) 1/3에 [매장이 달라요] 대신 위치 칸이 보여요.
 */
function placeWarn(put, places, here, picked) {
  const at = (places.find((p) => p.place_id === here) || {}).name;
  const others = put.filter((r) => squeeze(r.place) && !(at && squeeze(r.place) === squeeze(at)));
  if (!others.length) return '';
  const names = uniqNames(others.map((r) => r.place));
  const list = names.map((n) => `${n} ${others.filter((r) => squeeze(r.place) === squeeze(n)).length}대`).join(' · ');
  if (!at) return `글에 적힌 매장은 ${list}예요. ${names.length > 1 ? '한 입고는 한 매장이라, 매장마다 나눠서 붙이고 위치를' : '위치는 저절로 안 바뀌니'} 골라 주세요`;
  const into = `${at}${roParticle(at)} 들어가요. ${names.join(' · ')} 것`;
  const apart = names.length > 1 ? '매장마다 나눠서 붙이고 ' : '나눠서 붙이고 '; // 한 입고는 한 매장이에요
  const how = `${picked ? '위치를 바꿔서' : '[매장이 달라요]로'} 넣어 주세요`;
  if (others.length < put.length) return `${list}도 ${into}은 ${apart}${how}`;
  return `글에 적힌 ${list}가 ${into}이면 ${names.length > 1 ? apart : ''}${how}`;
}

const carrierText = (c) => (!c || c === 'unknown' ? '모름' : c);
/** 통신사마다 몇 대: 'KT 2대 · SKT 1대'. */
const perCarrier = (list) => uniq(list).map((c) => `${c} ${list.filter((x) => x === c).length}대`).join(' · ');

/**
 * 붙인 글로 이 초안(`d`)에 무엇을 넣을지. 초안은 안 바꿔요([넣기]를 눌러야 applyPaste가 넣어요).
 * `lists`: 서버의 목록(아직 못 받았으면 null), `defaultOf(거래처 번호)`: 그 거래처의 통신사, `here`: 지금 등록하면 들어갈 위치 번호(모르면 null),
 * `pasted`: `text` 가운데 붙인 글(나머지는 창에서 손으로 친 글이에요).
 * 돌려줘요: `title`(창의 제목), `phones`(넣을 폰, 초안의 모양), `fills`(같이 채울 칸), `warns`(노란 글: 확인할 것 · 안 넣는 것), `infos`(그냥 알림),
 * `bad`(못 읽은 줄 `[{text, why}]`), `skipped`(이미 있어 건너뛰는 대수), `left`(500대가 넘어 못 넣는 대수)와 `next`(그 폰들이 시작하는 자리) · `limit`(몇 대까지인지),
 * `supplier`(목록에 없는 거래처 이름), `found`(번호를 읽었나요), `canPut`(넣을 것이 있나요), `marks`(이미 있는 폰에 더하는 것, marksOf).
 */
export function pastePlan(text, d, { lists, defaultOf, here, pasted = text }) {
  const got = String(text ?? '');
  const named = (list) => (list || []).map((x) => x.name);
  const names = { suppliers: named(lists && lists.suppliers), places: named(lists && lists.places) };
  const { plain, odd, maybe } = plainIds(got);
  const read = readStock(plain, names);
  const lines = linesOf(plain);
  const typed = pasted === text ? never : typedIn(pasted, readStock(plainIds(pasted).plain, names).rows.map((r) => r.number));
  const warns = [];
  const infos = [];
  const fills = {};
  const had = new Set(d.phones.map(keyOf));
  const fresh = read.rows.filter((r) => !had.has(`${BRAND[r.brand]}|${r.number}`));
  const skipped = read.rows.length - fresh.length;
  const put = fresh.slice(0, Math.max(0, LINE_MAX - d.phones.length));
  const left = fresh.length - put.length + (read.cut || 0);
  const next = put.length ? `${put[put.length - 1].number} 다음 줄부터` : '';
  const limit = `한 입고는 ${LINE_MAX}대까지라`;

  const total = read.rows.length + (read.cut || 0);
  const { said, asks: counts } = read.said ? { said: read.said, asks: [] } : countIn(lines, read, names);
  const hand = d.count_auto ? null : d.declared_count; // 사람이 적은 온 대수
  const unsure = counts.length > 0 && put.length > 0;
  if (said && said !== total) warns.push(`글에는 ${said}대라고 적혀 있는데 ${read.rows.length}대를 읽었어요`);
  if (unsure && !counts.includes(hand)) {
    const [n] = counts;
    const what = counts.length > 1 ? `글에 대수가 여러 개 있어요(${counts.slice(0, 5).map((x) => `${x}대`).join(' · ')})` : n === total ? `글에 적힌 ${n}대가 모두인지 모르겠어요` : `글에는 ${n}대라고 적혀 있는데 ${read.rows.length}대를 읽었어요`;
    warns.push(`${what}. ${hand ? `적어 둔 ${hand}대가 맞는지 봐` : '몇 대 왔는지 넣어'} 주세요`);
  }
  if (left) {
    warns.push(`${limit} ${next ? '뒤의 ' : ''}${left}대는 안 들어가요. 이 입고를 등록한 다음에 ${next ? `${next} ` : ''}붙여 주세요`);
  }
  warns.push(...cutWarns(got));
  const old = marksOf(read.rows, d, lists, lines);
  infos.push(...oldInfos(old.marks, skipped, read.rows.length));
  if (read.dup) infos.push(`같은 번호가 ${read.dup}번 더 있어서 한 번만 넣어요`);

  // 거래처
  const from = uniqNames(read.rows.map((r) => r.supplier));
  const saidCarriers = uniq(put.map((r) => r.carrier).filter(Boolean));
  let supplier = null;
  if (!lists) {
    // 카톡 글의 거래처 이름은 목록이 있어야 알아봐요(모르는 낱말은 읽개가 그냥 넘어가요). 번호뿐인 글이 아니면 말해요.
    const seen = [...from, ...saidCarriers].join(' · ');
    const numbers = new Set(read.rows.map((r) => r.number));
    if (numbers.size && got.split(/\s+/).some((w) => /\p{L}/u.test(w) && !numbers.has(w))) warns.push(`거래처 · 통신사 목록을 아직 못 받아서 글에 적힌 것은 안 넣었어요${seen && `: ${seen}`}`);
  } else {
    const s = supplierPlan(d, from, lists);
    if (s.id != null) fills.supplier_id = s.id;
    if (s.warn) warns.push(s.warn);
    else if (s.id == null && d.supplier_id == null && read.rows.some((r) => r.stranger)) warns.push('보낸 사람 이름으로 거래처를 못 찾았어요. 거래처를 골라 주세요');
    supplier = s.unknown || null;
    for (const { name, as } of unlisted(plain, read.rows, names)) warns.push(`글에 적힌 '${name}'은(는) 거래처 목록에 없어요. 그 아래 폰은 ${as} 것으로 읽었어요. 다르면 나눠서 붙여 주세요`);
  }

  // 통신사: 글에 적힌 것은 그 줄의 폰에만 들어가요. 안 적힌 폰과 뒤에 찍을 폰은 위 칸의 것이고, 위 칸은 사람이 고른 것 → 거래처의 것 → 지금 것이에요.
  // 위 칸을 아직 모르고 글의 폰이 모두 같은 통신사일 때만 그것으로 채우고 말해요(거래처를 고르면 다시 정해요).
  const told = put.map((r) => carrierIn(lists, r.carrier));
  let head = { carrier: d.carrier || 'unknown', carrier_by: d.carrier_by ?? null };
  if (looseCarrier(d)) {
    const own = defaultOf(fills.supplier_id ?? d.supplier_id ?? null);
    if (own) head = { carrier: own, carrier_by: 'supplier' };
    else if (head.carrier === 'unknown' && told[0] && told.every((c) => c === told[0])) {
      head = { carrier: told[0], carrier_by: 'guess' };
      warns.push(`뒤에 찍는 폰도 ${told[0]}${roParticle(told[0])} 들어가요`);
    }
    if (head.carrier !== (d.carrier || 'unknown') || !same(head.carrier_by, d.carrier_by)) Object.assign(fills, head);
  } else if (d.carrier_by === 'hand') {
    const others = [...told, ...old.marks.map((m) => m.set.carrier)].filter((c) => c && c !== head.carrier);
    if (others.length) warns.push(`글에 적힌 통신사로 넣는 폰이 있어요: ${perCarrier(others)}(고른 통신사는 ${carrierText(head.carrier)})`);
  }
  if (old.kept.length) {
    const some = old.kept.slice(0, 3).map(([n, c]) => `${n}(글에는 ${c})`).join(' · ');
    warns.push(`통신사가 글과 다른 폰이 ${old.kept.length}대 있어요. 그대로 뒀어요: ${some}${old.kept.length > 3 ? ' …' : ''}`);
  }
  if (lists) for (const c of saidCarriers.filter((x) => !carrierIn(lists, x))) warns.push(`통신사 '${c}'는 설정에 없어서 안 넣었어요`);

  // 송장
  const { tracking } = read;
  if (tracking && tracking.length > TRACKING_MAX) warns.push(`송장 번호가 길어서 안 넣었어요: ${tracking}`);
  else if (tracking && !d.tracking_no) fills.tracking_no = tracking;
  else if (tracking && !squeeze(d.tracking_no).includes(squeeze(tracking))) warns.push(`송장 번호는 이미 적혀 있어서 그대로 뒀어요(글에는 ${tracking})`);

  // 온 대수: 사람이 적은 수는 안 바꿔요. 비어 있으면 글에 적힌 대수(안 적혔으면 읽은 대수)로 채우고, 저절로 채운 수에는 글을 더 붙인 만큼만 더해요.
  // 그 뒤에 찍거나 뺀 폰은 안 따라가요: 따라가면 2/3의 대수 확인이 늘 맞아 보여서, 잘못 적힌 번호나 빠진 폰을 못 찾아요. 글의 수로 모르겠으면 비워요.
  // 찍은 폰은 있는데 대수가 비었으면(되돌린 뒤) 글에 그 폰까지 다 있을 때만 채워요: 찍은 폰 수를 더하면 아무도 안 넣은 수예요. 비면 2/3에서 물어봐요.
  const open = d.count_auto || (d.declared_count == null && skipped === d.phones.length);
  if (unsure && d.count_auto) Object.assign(fills, { declared_count: null, count_auto: false });
  else if (put.length && !unsure && open) {
    const more = (said || total) - skipped - left;
    const short = d.declared_count == null ? 0 : d.declared_count - d.phones.length; // 앞의 글에 적혔는데 아직 못 넣은 대수
    if (short > 0 && more <= short) {
      warns.push(`앞에서 못 넣은 ${short}대에 드는 폰으로 봐서 온 대수는 ${d.declared_count} 그대로예요. 더 온 폰이면 '몇 대 왔나요'를 고쳐 주세요`);
    } else Object.assign(fills, { declared_count: Math.max(1, (d.declared_count ?? d.phones.length) + more), count_auto: true });
  }

  // 말만 하는 것
  const place = placeWarn(put, (lists && lists.places) || [], here, d.place_id != null);
  if (place) warns.push(place);
  const shops = put.some((r) => !squeeze(r.place)) ? read.shops : [];
  if (shops.length) warns.push(`매장이 ${shops.length > 2 ? '여럿' : '둘'} 적혀 있어요: ${shops.join(' · ')}. 위치를 확인하고, 나눠 갈 폰은 따로 붙여 주세요`);
  // 매장을 비운 폰은 지금 위치로 가요. 그 위치가 아닌 매장이 글에 적혀 있으면 말해요
  const at = (((lists && lists.places) || []).find((p) => p.place_id === here) || {}).name, stray = put.some((r) => !squeeze(r.place)) ? read.unplaced.filter((n) => squeeze(n) !== squeeze(at)) : [];
  if (stray.length) warns.push(`글에 매장 '${stray.join(' · ')}'${endsShut(stray[stray.length - 1]) ? '이' : '가'} 적혀 있는데 어느 폰의 매장인지 몰라서 안 넣었어요. 위치를 확인해 주세요`);
  if (put.some((r) => r.cost != null)) infos.push('입고가는 개통실이 PC에서 넣어요. 빼고 읽었어요');
  const { texts, guest, price, asks } = cleanTexts(put, lines);
  if (guest || odd || old.guest) infos.push('손님 정보로 보이는 글은 빼고 넣어요');
  if (price || old.price) infos.push('글에 적힌 금액은 빼고 넣어요');
  for (const what of uniq(asks.map(([w]) => w))) {
    const ns = asks.filter(([w]) => w === what).map(([, n]) => n);
    warns.push(`${what} 있는 것 같아요(${ns.slice(0, 3).join(' · ')}${ns.length > 3 ? ' …' : ''}). [글 고치기]로 지워 주세요`);
  }

  const phones = put.map((r, i) => ({
    phone: {
      brand: BRAND[r.brand], number: r.number, source: typed(r.number) ? TYPED : PASTED, code: r.code || null, gtin: r.gtin || null,
      // 라벨을 읽은 폰(0.0.14 결과)처럼 봐요: 이름표에 있는 상품 바코드 · 모델 코드의 이름이 바로 나와요.
      doubt: false, label_doubt: false,
      pasted: { name_text: clean(texts[i].name, NAME_MAX), note: clean(texts[i].note, TEXT_MAX), doubts: [...(typed(r.number) ? ['typed'] : []), ...whysOf(r), ...(maybe.has(r.number) ? ['rrn'] : [])] },
    },
    ...(told[i] ? { carrier: told[i], carrier_by: 'text' } : head),
    defect: !!r.defect, retyped: null, shown: null,
  }));
  return {
    title: titleOf(read.rows.length, tracking ? '송장 번호를 읽었어요' : undefined),
    phones, fills, warns, infos, skipped, supplier, left, next, limit, marks: old.marks,
    serials: read.rows.map((r) => r.number),
    bad: withSpaced(read.bad, lines, read.rows).map((b) => badLine(b.text, BAD_TEXT[b.why] || b.why)),
    found: read.rows.length > 0 || !!tracking,
    canPut: phones.length > 0 || Object.keys(fills).length > 0 || old.marks.length > 0,
  };
}

/** 일련번호만 모아 복사한 뒤의 말. 시트는 0으로 시작하는 숫자의 앞 0을 지워요. */
export const copiedText = (numbers) => `일련번호 ${numbers.length}개를 복사했어요${numbers.some((n) => /^0\d+$/.test(n)) ? '. 0으로 시작하는 번호는 시트에 붙이면 앞의 0이 빠져요' : ''}`;

/** 그 폰의 노란 글(없으면 ''). 창과 2/3 카드가 같이 써요. */
export const doubtText = (p) => ((p.pasted && p.pasted.doubts) || []).map((k) => DOUBT_TEXT[k]).filter(Boolean).join(' · ');

/** 창에 보일 폰 줄들 `[{number, text, warn}]`: 모델 글 · 글에 적힌 통신사 · 불량 · 비고와 노란 글. */
export function planRows({ phones, marks = [] }) {
  const old = marks.map(({ number, adds }) => ({ number, text: ['목록에 있는 폰', ...Object.keys(ADDS).map((k) => adds[k])].filter(Boolean).join(' · '), warn: '' }));
  return phones.map(({ phone: p, carrier, carrier_by: by, defect }) => ({
    number: p.number,
    text: [p.pasted.name_text || (p.gtin && `상품 바코드 ${p.gtin}`) || '모델 모름', by === 'text' && carrier, defect && '불량', p.pasted.note && `비고 ${p.pasted.note}`].filter(Boolean).join(' · '),
    warn: doubtText(p),
  })).concat(old);
}

/** 폰과 같이 채우는 칸을 말하는 글(없으면 ''). 통신사는 글에 안 적힌 폰이 있으면 위 칸이 그대로여도 말해요: 무엇으로 들어가는지 모르고 넣지 않게요. */
export function fillsText({ fills, phones }, lists, head = '같이 넣어요') {
  const name = fills.supplier_id != null ? ((lists.suppliers || []).find((s) => s.supplier_id === fills.supplier_id) || {}).name : null;
  const bare = phones.filter((dp) => dp.carrier_by !== 'text');
  const some = bare.length && bare.length < phones.length ? `(안 적힌 ${bare.length}대)` : '';
  const parts = [
    name && `거래처 ${name}`,
    (bare.length || fills.carrier) && `통신사 ${carrierText(bare.length ? bare[0].carrier : fills.carrier)}${some}`,
    fills.tracking_no && `송장 번호 ${fills.tracking_no}`,
    fills.declared_count && `온 대수 ${fills.declared_count}`,
  ].filter(Boolean);
  return parts.length ? `${head}: ${parts.join(' · ')}` : '';
}

/** [넣기]: 초안에 넣고, 되돌릴 때 쓸 것(undoPaste)을 돌려줘요. */
export function applyPaste(d, plan, now) {
  const before = Object.fromEntries(Object.keys(plan.fills).map((k) => [k, d[k] ?? null]));
  if (plan.phones.length && !d.phones.length) d.created_at = now; // 첫 폰을 넣는 날이 이 입고를 시작한 날이에요(찍기와 같아요)
  const own = new Map(d.phones.map((dp) => [keyOf(dp), dp]));
  const marks = [];
  for (const { key, set } of plan.marks || []) {
    const dp = own.get(key);
    if (!dp) continue;
    marks.push({ key, before: markNow(dp, set), after: set });
    putMark(dp, set);
  }
  d.phones.push(...plan.phones);
  Object.assign(d, plan.fills);
  return { batch: d.batch_id, keys: plan.phones.map(keyOf), marks, before, after: { ...plan.fills } };
}

/** 글을 더한 폰의 지금 값(`set`에 있는 칸만). 붙인 글(`pasted`)은 폰의 것이고 나머지는 초안 줄의 것이에요. */
const markNow = (dp, set) => Object.fromEntries(Object.keys(set).map((k) => [k, k === 'pasted' ? dp.phone.pasted : dp[k]]));
function putMark(dp, set) {
  for (const [k, v] of Object.entries(set)) {
    if (k !== 'pasted') dp[k] = v;
    else if (v) dp.phone.pasted = v;
    else delete dp.phone.pasted;
  }
}

/** 이 붙이기로 글을 더한 폰 가운데 더한 그대로인 것(그 뒤에 고치거나 빼지 않은 것). */
export function marksLeft(d, undo) {
  const own = new Map(d.phones.map((dp) => [keyOf(dp), dp]));
  return ((undo && undo.batch === d.batch_id && undo.marks) || []).filter(({ key, after }) => own.has(key) && JSON.stringify(markNow(own.get(key), after)) === JSON.stringify(after));
}

/** 이 붙이기로 들어온 폰 가운데 아직 그대로인 것(박스를 찍은 폰은 붙인 것만이 아니라서 남겨요. 창에서 친 번호는 라벨 사진이 생기면 찍은 것이에요). */
export function pastedLeft(d, undo) {
  const mine = new Set(undo && undo.batch === d.batch_id ? undo.keys : []);
  return d.phones.filter((dp) => (dp.phone.source === PASTED || (dp.phone.source === TYPED && !dp.phone.photo)) && mine.has(keyOf(dp)));
}

/** 폰이 없는 글(송장 번호만)을 이어 붙였으면 앞의 되돌리기에 채운 칸만 더해요: 덮으면 방금 붙인 폰을 되돌릴 수 없어요. */
export function joinUndo(last, undo) {
  if (undo.keys.length || !last || last.batch !== undo.batch) return undo;
  return { ...last, marks: [...(last.marks || []), ...(undo.marks || [])], before: { ...undo.before, ...last.before }, after: { ...last.after, ...undo.after } };
}

/** 찍은 폰과 섞여 있으면 붙이기만 하고 박스를 안 찍은 번호를 말해요: 글에 잘못 적힌 번호는 진짜 박스를 찍어도 그대로 남아요. 없으면 ''. */
export function unscannedText(phones) {
  const left = phones.filter((dp) => dp.phone.source === PASTED);
  if (!left.length || left.length === phones.length) return '';
  return `붙였지만 안 찍은 폰 ${left.length}대(${left.slice(0, 3).map((dp) => dp.phone.number).join(' · ')}${left.length > 3 ? ' …' : ''})`;
}

/**
 * 붙이기를 되돌려요: 들어온 폰을 빼고, 같이 채운 칸은 그 값 그대로일 때만 앞의 값으로 돌려요. 다만 다른 폰이 남아 있으면 거래처 · 통신사 · 송장은
 * 그대로 두고 `kept`로 돌려줘요: 빼면 남은 폰이 거래처 없이 남아요. 온 대수는 돌려요: 남은 폰 수로 채우면 늘 맞아 보여요(비면 2/3에서 물어봐요).
 * `all`은 저장이 안 돼 붙인 것을 없던 일로 할 때예요(모두 돌려요).
 */
export function undoPaste(d, undo, all = false) {
  const own = new Map(d.phones.map((dp) => [keyOf(dp), dp]));
  for (const { key, before: was } of marksLeft(d, undo).reverse()) putMark(own.get(key), was);
  const gone = new Set(pastedLeft(d, undo));
  d.phones = d.phones.filter((dp) => !gone.has(dp));
  const { before, after } = undo;
  const kept = {};
  for (const pair of [['supplier_id'], ['carrier', 'carrier_by'], ['tracking_no'], ['declared_count', 'count_auto']]) {
    if (!pair.every((k) => k in after && same(d[k], after[k]))) continue;
    if (all || !d.phones.length || pair[0] === 'declared_count') for (const k of pair) d[k] = before[k];
    else for (const k of pair) kept[k] = after[k];
  }
  return { gone: gone.size, kept };
}

// ---- 번호만 붙이기(재고조사 · 찍어서 처리, PA-3) · 번호 찾기 ----

/** 번호의 모양으로 본 브랜드(core/src/label.rs의 number_ok와 같아요). 어느 쪽도 아니면 ''. */
const brandOf = (n) => (/^\d{7}$/.test(n) ? BRAND.samsung : /^(?=.*\d)(?=.*[A-Z])[A-Z0-9]{10}$/.test(n) ? BRAND.apple : '');

/** 번호만 붙일 때의 노란 글: 입고할 폰이 아니라서 말이 달라요. `look`은 읽개가 폰으로 안 본 번호예요. */
const UNIT_DOUBT = {
  typed: DOUBT_TEXT.typed,
  zero: DOUBT_TEXT.zero,
  money: DOUBT_TEXT.money,
  rrn: DOUBT_TEXT.rrn,
  ask: '맞는 폰인가요? 판매 · 취소 · 반품 같은 말이 곁에 있거나 다른 번호일 수 있어요',
  out: '글에는 이미 나간 폰이라고 적혀 있어요. 맞나요?',
  look: '폰 번호가 맞나요? 한 번 더 봐 주세요',
};
/** 원까지 적은 금액의 모양(번호와 자릿수가 같아요). */
const WON = /^[1-9]\d{4}00$/;

/**
 * 번호마다 읽개가 한 말(번호 → 까닭들, 나간 폰이라고 적힌 줄의 번호는 'out'). 없는 번호는 폰으로 안 본 것이에요: numbersIn은 번호의 모양만 봐서, 곁의 금액 ·
 * 나간 폰을 안 가려요. 읽개는 500대에서 멈춰서 긴 글은 나눠 읽고, 시트의 첫 줄(머리)은 조각마다 붙여요.
 */
function judge(text) {
  const [first, ...rest] = linesOf(text);
  const [head, body] = text.includes('\t') ? [[first], rest] : [[], [first, ...rest]];
  const said = new Map();
  const put = (n, doubts) => { if (brandOf(n) && !said.has(n)) said.set(n, doubts); };
  const read = (part) => {
    const { rows, bad, cut } = readStock([...head, ...part].join('\n'));
    if (cut && part.length > 1) {
      const size = Math.ceil(part.length / (Math.ceil((rows.length + cut) / LINE_MAX) + 1));
      for (let i = 0; i < part.length; i += size) read(part.slice(i, i + size));
      return;
    }
    for (const b of bad.filter((x) => x.why === 'out')) {
      const ns = numbersIn(b.text);
      for (const n of ns) if (ns.length < 2 || !WON.test(n)) put(n, ['out']);
    }
    for (const r of rows) put(r.number, whysOf(r));
  };
  read(body);
  return said;
}

/** 주민번호를 띄어 쓰거나 두 칸에 나눠 적은 줄(900101 ⇥ 1234567)은 한 번호로 이어요. 읽개가 폰 번호로 읽은 것(요즘 날짜 옆의 번호 등)은 그대로예요. */
const joinRrn = (text, said) => text.replace(/(?<!\d)(\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))[ \t]{1,3}([1-8]\d{6})(?!\d)/g,
  (m, day, no) => (said.has(no) ? m : `${day}-${no}`));
/** 빈칸 · 줄표를 뺀 글: 번호가 정말 적혀 있는지 볼 때 써요(numbersIn은 카톡의 우리말도 영문으로 바꿔 읽어요: '3시쯤요ㅎㅎ' → 3TLWMADYGG). */
const flatOf = (text) => text.toUpperCase().replace(/[\s-]/g, '');

/**
 * 붙인 글에서 번호만 꺼내요(줄을 통째로 붙여도 돼요). `had`는 이미 있는 번호 `[{number}]`, `pasted`는 pastePlan과 같고, `max`는 있는 것까지 몇 대까지인지예요.
 * 번호로 못 읽은 글은 `bad`에 그대로 있고, 금액으로 보이는 숫자는 빼고 말해요. 나간 폰 · 확실하지 않은 번호는 노란 글로 물어봐요: 찍어서 처리에는 판 폰의
 * 목록도 붙여서, 빼지는 않아요.
 * 돌려주는 모양은 pastePlan과 같고(paste.js의 look), `phones`는 찍은 결과의 폰 모양이에요: 박스를 찍지 않은 번호라 손으로 넣은 것으로 세요.
 */
export function pastedUnits(text, had, pasted = text, max = LINE_MAX) {
  const got = String(text ?? '');
  const typed = pasted === text ? never : typedIn(pasted, numbersIn(plainIds(pasted).plain));
  const { plain, maybe } = plainIds(got);
  const said = judge(plain);
  const flat = flatOf(plain);
  const all = numbersIn(joinRrn(plain, said));
  const sure = [];
  const won = [];
  const bad = [];
  for (const n of all) {
    if (said.has(n)) sure.push(n);
    else if (!brandOf(n) || oneNumber(n) !== n) bad.push(n);
    else if (WON.test(n)) won.push(n);
    else if (flat.includes(n)) sure.push(n);
    else bad.push(plain.split(/\s+/).find((w) => w.includes(n.slice(1)) || unHangul(w).toUpperCase() === n) || n);
  }
  const spaced = (plain.match(SPACED) || []).filter((s) => !all.some((n) => n.includes(flatOf(s))));
  const known = new Set(had.map((u) => u.number));
  const fresh = sure.filter((n) => !known.has(n));
  const skipped = sure.length - fresh.length;
  const put = fresh.slice(0, Math.max(0, max - had.length));
  const left = fresh.length - put.length;
  const next = put.length ? `${put[put.length - 1]} 다음 줄부터` : '';
  const limit = `한 번에 ${max.toLocaleString('ko-KR')}대까지라`;
  return {
    title: titleOf(sure.length),
    warns: [...(left ? [`${limit} ${next ? '뒤의 ' : ''}${left}대는 안 들어가요. 넣은 폰부터 끝낸 다음에 ${next ? `${next} ` : ''}붙여 주세요`] : []), ...cutWarns(got)],
    infos: [...skipInfos(skipped, sure.length), ...(won.length ? [`금액으로 보이는 숫자 ${won.length}개는 뺐어요: ${won.slice(0, 3).join(' · ')}${won.length > 3 ? ' …' : ''}`] : [])],
    rows: put.map((n) => ({ number: n, text: brandOf(n), warn: [...(typed(n) ? ['typed'] : said.get(n) || ['look']), ...(maybe.has(n) ? ['rrn'] : [])].map((k) => UNIT_DOUBT[k]).filter(Boolean).join(' · ') })),
    bad: [...bad.map((t) => badLine(t, '번호 모양이 아니에요')), ...spaced.map((t) => badLine(t, SPACED_WHY))],
    phones: put.map((n) => ({ brand: brandOf(n), number: n, source: PASTED })),
    serials: sure,
    fills: {}, skipped, left, next, limit, found: sure.length > 0, canPut: put.length > 0,
  };
}

/** 서버에 물을 번호의 꼴: 갤럭시 일곱 자리(앞의 0이 빠졌거나 하나 더 친 것까지) · 아이폰 열 자 · 옛 번호(영문과 숫자가 섞인 11~15자). */
const ASKED = /^(?:\d{6,8}|(?=.*\d)(?=.*[A-Z])[A-Z0-9]{10,15})$/;
/** 날짜 · 태어난 날(여섯 자리 · 여덟 자리). */
const DAY = /^(?:19|20)?\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/;

/** 시트에서 이 번호의 바로 옆 칸이 모델 이름인가요: 그러면 그 폰의 번호예요. 탭 없이 이어 적은 것('김가상 90.01.01 1234567 S26')은 주민번호일 때가 많아서 안 봐요. */
const byModel = (plain, no) => plain.split('\n').some((line) => {
  const cells = line.split('\t').map((c) => c.trim()).filter(Boolean);
  const i = cells.indexOf(no);
  return i >= 0 && [cells[i - 1], cells[i + 1]].some((c) => c && readStock(`${c} ${no}`).rows.some((r) => r.number === no && r.name && /\d/.test(r.name)));
});

/**
 * [번호 찾기] 칸의 글 → `{ numbers(서버에 물을 번호들), dropped(안 묻고 뺀 글의 수), unsure(그 가운데 주민번호의 뒷자리일 수도 있는 번호의 수) }`. 손님 줄을 잘못
 * 붙여도 이름 · 전화 · 주민번호 · 계좌 · 메일 주소는 서버로 안 가요. 띄어 쓴 여덟 자리(1234-5678)는 010을 뺀 전화예요.
 */
export function askNumbers(text) {
  const { plain, maybe, came } = plainIds(text);
  const said = judge(plain);
  const flat = flatOf(plain);
  // 줄 · 쉼표마다 읽어요(금액의 쉼표는 빼고): 통째로 읽으면 알아본 번호가 있는 글의 이름 · 전화가 안 와서, 몇 개를 뺐는지 못 말해요
  const won = [];
  const all = [...new Set(joinRrn(plain, said).split(/[\n;]|,(?!\d{3}(?!\d))/).flatMap((piece) => numbersIn(piece, { won })))];
  const mails = (plain.match(/[^\s@]+@[^\s@]+/g) || []).length; // numbersIn은 메일 주소를 안 돌려줘요
  const asked = (n) => ASKED.test(n) && !DAY.test(n) && !WON.test(n) && (n.length === 8 ? plain : flat).includes(n);
  const numbers = all.filter((n) => (!maybe.has(n) || came.has(n) || byModel(plain, n)) && (said.has(n) || asked(n)) && !flat.includes(`${n}@`));
  const unsure = [...maybe].filter((n) => n[0] !== '0' && !numbers.includes(n)).length; // 0으로 시작하는 것은 태어난 날이에요
  return { numbers, dropped: all.length - numbers.length + won.length + mails, unsure };
}

/** 넣은 뒤의 글: 몇 대를 넣었고, 무엇이 왜 안 들어갔는지. */
export function pastedText({ phones, skipped, left, next, limit, bad, fills, marks = [] }) {
  const parts = [];
  if (phones.length) parts.push(`${phones.length}대를 넣었어요`);
  if (marks.length) parts.push(`이미 있던 ${marks.length}대에 글의 내용을 더했어요`);
  if (!phones.length && (!marks.length || Object.keys(fills).length)) parts.push(fills.tracking_no ? '송장 번호를 넣었어요' : '비어 있던 칸을 채웠어요');
  if (skipped > marks.length) parts.push(`이미 있던 ${skipped - marks.length}대는 건너뛰었어요`);
  if (left) parts.push(`${limit} ${left}대는 못 넣었어요${next ? `(${next})` : ''}`);
  if (bad.length) {
    const some = bad.slice(0, 3).map((b) => `${b.text.slice(0, 40)}(${b.why})`).join(', ');
    parts.push(`못 넣은 줄 ${bad.length}개: ${some}${bad.length > 3 ? ' …' : ''}`);
  }
  return parts.join(' · ');
}
