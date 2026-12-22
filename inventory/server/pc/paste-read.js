// 붙여 넣은 글(시트 · 카톡 · 폰클 · 바코드 찍개)에서 폰을 꺼내는 규칙. 화면도 서버도 부르지 않는 순수 함수뿐이에요.
// PC 정본(inventory/server/pc/)이고, 앱은 같은 바이트를 복사해 써요(inventory/scripts/sync-sales-calc.sh).
//
// 생각: 실무자는 있는 글을 그대로 붙여 넣기만 해요. 번호로 보이는 것만 번호로 세고(IMEI · 상품 바코드 · 금액 · 전화 ·
// 날짜는 빼요), 남은 글은 모델 이름으로 서버에 보내요. 헷갈리는 것은 넣지 않거나 표시(doubt)를 붙여 화면이 물어요.
// 바코드 원문의 규칙은 core의 number_of와 같아요(정답을 같이 읽어요: pc/test/paste-number.json).

/** 한 번에 읽는 줄 수. 한 입고에 넣을 수 있는 대수와 같아요. */
export const LINE_MAX = 500;
const NAME_MAX = 120;
const NOTE_MAX = 200;
const TEXT_MAX = 60;

const CODE39 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%';

/** 복사할 때 딸려 온 것을 정리해요: 안 보이는 글자, 전각 글자, 여러 빈칸 글자, 긴 줄표, 자모가 나뉜 한글, 줄바꿈. */
export function tidy(s) {
  return String(s ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000\v\f]/g, ' ')
    .replace(/[\u2010-\u2015\u2212\uFE63]/g, '-')
    .normalize('NFC');
}

// ───────── 바코드 원문 ─────────

/** 삼성 박스 바코드의 끝 검사 글자(Code 39 값의 합 mod 43)가 맞는지. */
function samsungCheck(v) {
  let sum = 0;
  for (const c of v.slice(0, -1)) {
    const i = CODE39.indexOf(c);
    if (i < 0) return false;
    sum += i;
  }
  return v.length > 1 && CODE39[sum % 43] === v[v.length - 1];
}

const mixed = (v) => /[A-Z]/.test(v) && /\d/.test(v);

/** 바코드 원문 하나 → `{brand, number}` 또는 null. core `number_of`와 같은 규칙이에요. `format`을 모르면(null)
 *  네모 코드 → 줄 바코드 차례로 읽어 봐요. 원문은 다듬지 않은 그대로예요(갤럭시 검사 글자가 빈칸일 수 있어요). */
export function numberOfRaw(raw, format = null) {
  if (format == null) return numberOfRaw(raw, 'DATA_MATRIX') || numberOfRaw(raw, 'CODE_128');
  const exact = String(raw ?? '').toUpperCase();
  if (/[^\x00-\x7F]/.test(exact)) return null;
  if (format === 'DATA_MATRIX') {
    return /^[A-Z]{3}\d{7}[^]$/.test(exact) && samsungCheck(exact) ? { brand: 'samsung', number: exact.slice(3, 10) } : null;
  }
  if (format === 'QR_CODE' || format === 'AZTEC' || format === 'PDF417') return null;
  if (/^[A-Z][A-Z0-9]{3,11}\d{7}[^]$/.test(exact) && samsungCheck(exact)) return { brand: 'samsung', number: exact.slice(-8, -1) };
  const v = exact.trim();
  if (/^S(?:[A-Z0-9]{10}|[A-Z0-9]{12})$/.test(v) && mixed(v.slice(1))) return { brand: 'apple', number: v.slice(1) };
  return null;
}

/** 갤럭시 줄 바코드 앞부분의 모델 코드("SMA175AA"). 없으면 null. */
export function codeOfRaw(raw) {
  const v = String(raw ?? '').toUpperCase();
  const hit = numberOfRaw(v, 'CODE_128');
  const head = v.slice(0, -8);
  return hit && hit.brand === 'samsung' && head.startsWith('SM') && head.length >= 6 ? head : null;
}

const sumDigits = (v, w) => [...v].reduce((n, c, i) => n + w(Number(c), i), 0);

/** 상품 바코드(13자리, 앞의 0이 빠진 12자리) → 13자리 글, 아니면 null. */
export function eanOf(v) {
  const s = /^\d{12}$/.test(v) ? `0${v}` : v;
  return /^\d{13}$/.test(s) && sumDigits(s, (d, i) => (i % 2 ? d * 3 : d)) % 10 === 0 ? s : null;
}

/** IMEI(15자리, 검사 숫자까지 맞는 것)인지. */
export function imeiOk(v) {
  if (!/^\d{15}$/.test(v)) return false;
  return sumDigits(v, (d, i) => (i % 2 ? (d * 2 > 9 ? d * 2 - 9 : d * 2) : d)) % 10 === 0;
}

// 한글 자판 상태에서 찍개가 친 글(ㄴㅂㅈ3ㄱㅅ…)을 눌린 글쇠로 되돌려요. 두벌식 글쇠 차례는 모여 쓴 글자에서도 그대로예요.
const CHO = ['r', 'R', 's', 'e', 'E', 'f', 'a', 'q', 'Q', 't', 'T', 'd', 'w', 'W', 'c', 'z', 'x', 'v', 'g'];
const JUNG = ['k', 'o', 'i', 'O', 'j', 'p', 'u', 'P', 'h', 'hk', 'ho', 'hl', 'y', 'n', 'nj', 'np', 'nl', 'b', 'm', 'ml', 'l'];
const JONG = ['', 'r', 'R', 'rt', 's', 'sw', 'sg', 'e', 'f', 'fr', 'fa', 'fq', 'ft', 'fx', 'fv', 'fg', 'a', 'q', 'qt', 't', 'T', 'd', 'w', 'c', 'z', 'x', 'v', 'g'];
const JAMO = ['r', 'R', 'rt', 's', 'sw', 'sg', 'e', 'E', 'f', 'fr', 'fa', 'fq', 'ft', 'fx', 'fv', 'fg', 'a', 'q', 'Q', 'qt', 't', 'T', 'd', 'w', 'W', 'c', 'z', 'x', 'v', 'g',
  'k', 'o', 'i', 'O', 'j', 'p', 'u', 'P', 'h', 'hk', 'ho', 'hl', 'y', 'n', 'nj', 'np', 'nl', 'b', 'm', 'ml', 'l'];

/** 한글로 잘못 쳐진 글 → 눌린 영어 글쇠(대문자). 한글이 없으면 그대로예요. */
export function unHangul(s) {
  let out = '';
  for (const c of String(s ?? '')) {
    const n = c.charCodeAt(0);
    if (n >= 0xac00 && n <= 0xd7a3) {
      const k = n - 0xac00;
      out += CHO[Math.floor(k / 588)] + JUNG[Math.floor((k % 588) / 28)] + JONG[k % 28];
    } else if (n >= 0x3131 && n <= 0x3163) out += JAMO[n - 0x3131];
    else out += c;
  }
  return out === String(s ?? '') ? out : out.toUpperCase();
}

// ───────── 낱말 하나 ─────────

const squeeze = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9\uAC00-\uD7A3+]/g, '');

const CAP = '(?:32|64|128|256|512|1024|1T|2T|1TB|2TB)';
// 붙여 쓰면 일련번호처럼 보이는 모델명(UIP17PR256 · SMS948N256 · IPHONE17PR). 이 모양은 번호로 세지 않아요.
const MODEL_LIKE = [
  new RegExp(`^[A-Z]{0,2}IP(?:HONE)?\\d{1,2}(?:E|SE|P|PL|PLUS|PR|PRO|PM|PRM|PROMAX|MI|MINI|A|AIR)?${CAP}?(?:GB|G)?$`),
  /^SM[A-Z]\d{3}[A-Z]{0,6}\d{0,4}$/,
  new RegExp(`^[A-Z]{0,3}[A-Z]\\d{3}[A-Z]{1,3}${CAP}(?:GB|G)?$`),
  /^(?:GALAXY|IPHONE|IPAD|APPLEWATCH|WATCH|BUDS|AIRPODS?)[A-Z0-9]*$/,
];
const modelLike = (v) => v.length < 40 && MODEL_LIKE.some((r) => r.test(v));

const CARRIER = new Map([
  ...['SKT', 'SK', 'SK텔레콤', 'SKTELECOM', '에스케이', '에스케이티'].map((k) => [k, 'SKT']),
  ...['KT', '케이티', '올레'].map((k) => [k, 'KT']),
  ...['LGU+', 'LGU', 'LG', 'U+', 'LGUPLUS', 'UPLUS', 'LG유플러스', '유플러스', '유플', '엘지', '엘지유플러스'].map((k) => [k, 'LG U+']),
  ...['자급제', '자급', '자급제폰', '언락', '언락폰', '공기계'].map((k) => [k, '자급제']),
]);

/** 통신사 글 → 설정의 처음 이름(SKT · KT · LG U+ · 자급제), 모르면 null. */
export function carrierOf(s) {
  return CARRIER.get(squeeze(s)) ?? null;
}

// 이름에도 비고에도 안 남기는 말(이름표 · 상태 · 세는 말)
const DROP = new Set(['정상', '양품', '새상품', '새제품', '새것', '신품', '미개봉', '미개봉새상품', '개봉', '입고', '재고', '완료', '확인', '대', '개', '원', '및', '총', '합계',
  'NO', 'SERIAL', 'SERIALNO', 'SERIALNUMBER', 'SN', '시리얼', '시리얼번호', '일련번호', '번호', '기기번호', '단말기번호', '단말번호', '기기일련번호', '단말기일련번호',
  '모델', '모델명', '기종', '기종명', '단말기', '단말기명', '기기명', '상품명', '품명', '제품명', '색상', '색', '컬러', 'COLOR', 'COLOUR', '용량', '통신사', 'MODEL',
  '오늘', '금일', '이상', '총수량', '입고요', '입고분', '입고합니다', '입고했습니다', '입고했어요', '입니다', '이에요', '예요', '입고분입니다', '부탁드립니다', '부탁드려요', '부탁해요', '부탁합니다', '감사합니다', '감사해요', '안녕하세요', '네', '넵', '넹', '요',
  'IMEI', 'IMEI1', 'IMEI2', 'IMEIMEID', 'IMEISV', 'MEID', 'EID', 'EAN', 'UPC', '바코드', '상품바코드']);

const HAS_JAMO = /[\u3131-\u3163]/;
const DIGITS = /^\d+$/;
const APPLISH = /(?:^|[^A-Z])(?!FLIP)[A-Z]{0,2}IP(?:HONE|AD)?\s?\d|IPHONE|IPAD|APPLE|아이폰|애플|아이패드/i;
const SAMSUNGISH = /(?:^|[^A-Z])SM-?[A-Z]\d|(?:^|[^A-Z0-9])(?:[A-Z]{0,2}-?[SAZFMXG]\d{2,3}(?=[A-Z가-힣\s+]|$))|GALAXY|SAMSUNG|갤럭시|삼성|버즈|워치|갤탭|갤\s?[SAZ]\s?\d|울트라(?!마린)|폴드|플립|퀀텀|점프|와이드|버디/i;

// 낱말의 갈래: 색 → C, 용량·짧은 숫자·한 글자 계열(S · Z) → D, 모델 이름의 한 부분 → M, 나머지 → O
const COLOUR = /실버|블랙|화이트|골드|그레이|그래파이트|그라파이트|블루|네이비|퍼플|바이올렛|핑크|그린|민트|레드(?!미)|오렌지|옐로|크림|베이지|라벤더|티타늄|내추럴|데저트|코발트|미드나이트|스타라이트|울트라마린|세이지|라임|브론즈|코랄|아이보리|카키|브라운|버건디|섀도우|문라이트|인디고|SILVER|BLACK|WHITE|GOLD|GR[AE]Y|BLUE|NAVY|PURPLE|VIOLET|PINK|GREEN|MINT|RED(?!MI)|ORANGE|YELLOW|CREAM|BEIGE|LAVENDER|TITANIUM|ULTRAMARINE|SAGE|TEAL|STARLIGHT|MIDNIGHT/i;
const COLOUR_PART = new Set(['딥', '틸', '로즈', '스카이', '스페이스', '클라우드', '코스믹', '미스트', '아이시', '제트', '라이트', '어썸', '팬텀', '퍼시픽', '시에라', '알파인', '크래프티드', '샌드', '피치', '와인', 'DEEP', 'SKY', 'SPACE', 'CLOUD', 'COSMIC', 'MIST', 'ICY', 'JET', 'LIGHT', 'AWESOME', 'PHANTOM']);
const SIZE = /^(?:\d{1,4}(?:GB?|기가)?|[12](?:TB?|테라))$/i;
const CAPACITY = /^(?:(?:32|64|128|256|512|1024)(?:GB?|기가)?|[12](?:TB?|테라))$/i;
const MODEL_WORD = /아이폰|아이패드|애플|에어팟|갤럭시|갤[SAZ]|삼성|폴드|플립|울트라(?!마린)|플러스|프로|맥스|에어|미니|엣지|노트|버즈|워치|패드|퀀텀|점프|와이드|버디|스타일|레드미|샤오미|포코|모토|픽셀|낫싱|키즈|폴더폰|IPHONE|IPAD|APPLE|GALAXY|PRO|MAX|PLUS|ULTRA(?!MARINE)|MINI(?!UM)|AIR|EDGE|FOLD|FLIP|NOTE|BUDS|WATCH|REDMI|XIAOMI|PIXEL|MOTO|[A-Z][-_]?\d|\d[A-Z]{2}|^1\d[PE]$/i;

function classOf(word, names) {
  if (names.has(squeeze(word))) return 'M';
  if (SIZE.test(word) || /^[SZAFMX]$/i.test(word)) return 'D'; // 'Z Flip7'의 Z도 이름의 한 조각
  if (MODEL_WORD.test(word)) return 'M';
  return COLOUR.test(word) || COLOUR_PART.has(word.toUpperCase()) ? 'C' : 'O';
}

/** 네모 코드의 끝 검사 글자가 빈칸이라 잘려 나간 것(글자 셋 + 숫자 일곱)이면 원래 원문, 아니면 null. 그대로 두면 아이폰 번호 모양이에요. */
function cutBlank(u) {
  return /^[A-Z]{3}\d{7}$/.test(u) && numberOfRaw(`${u} `, 'DATA_MATRIX') ? `${u} ` : null;
}

const unitOf = (hit, raw, format) => ({ k: 'unit', ...hit, raw, format, code: raw ? codeOfRaw(raw) : null });

/** 낱말 하나 → `{k, …}`. k: unit(번호) · ean · zero(다섯·여섯 자리) · short(자릿수가 안 맞는 번호 같은 것) · skip(버릴 것) · name. */
function wordOf(word, names, alone) {
  const full = (HAS_JAMO.test(word) ? unHangul(word) : word).toUpperCase();
  const u = full.replace(/^[-:.]+|[-:.]+$/g, '').replace(/^(\d+)\.0+$/, '$1');
  if (names.has(squeeze(u))) return { k: 'name', text: word };
  for (const v of [full, u, cutBlank(u)]) {
    for (const format of v ? ['DATA_MATRIX', 'CODE_128'] : []) {
      const hit = numberOfRaw(v, format);
      if (hit) return unitOf(hit, v, format);
    }
  }
  if (DIGITS.test(u)) {
    const gtin = u.length === 13 || (alone && u.length === 12) ? eanOf(u) : null;
    if (gtin) return { k: 'ean', gtin };
    if (u.length === 7) return unitOf({ brand: 'samsung', number: u }, null, null);
    if (u.length === 5 || u.length === 6) return { k: 'zero', digits: u };
    if (u.length === 8 || u.length === 9) return { k: 'short', brand: 'samsung', text: u };
    return u.length > 9 ? { k: 'skip' } : { k: 'name', text: word };
  }
  if (/^[A-Z0-9]+$/.test(u) && mixed(u) && !modelLike(u)) {
    if (u.length === 10) return unitOf({ brand: 'apple', number: u }, null, null);
    const digits = u.replace(/\D/g, '').length;
    if (u.length >= 8 && u.length <= 13 && digits >= 2 && u.length - digits >= 2) return { k: 'short', brand: 'apple', text: word };
  }
  if (/^\d(?:\.\d+)?E\+\d+$/.test(u)) return { k: 'skip' };
  return { k: 'name', text: word };
}

/** 한글이나 하이픈에 붙어 있는 번호를 떼요: "실버GPTEST0001" · "UIP17PR-256-실버-GPTEST0001" · "SM-S948N-1234567". */
function unglue(w, names) {
  if (w.length < 8 || w.length > 200) return [w];
  const isUnit = (p) => /^(?:[A-Za-z0-9]{10}|\d{7})$/.test(p) && wordOf(p, names).k === 'unit';
  if (/[\uAC00-\uD7A3]/.test(w)) {
    const m = [...w.matchAll(/[A-Za-z0-9]+/g)].find((x) => isUnit(x[0]));
    if (m) return [w.slice(0, m.index), m[0], w.slice(m.index + m[0].length)].filter(Boolean);
  }
  if (/[-_]/.test(w) && !HAS_JAMO.test(w)) {
    const at = [Math.max(w.lastIndexOf('-'), w.lastIndexOf('_')), w.search(/[-_]/)];
    const cut = [[w.slice(0, at[0]), w.slice(at[0] + 1)], [w.slice(at[1] + 1), w.slice(0, at[1])]].find(([rest, n]) => isUnit(n) && /[A-Za-z\uAC00-\uD7A3]/.test(rest));
    if (cut) return cut;
  }
  return [w];
}

// ───────── 줄 하나 ─────────

const CHAT_HEAD = [
  /^\[[^\]\n]{1,30}\]\s?\[(?:오전|오후|AM|PM)?\s?\d{1,2}:\d{2}(?:\s?(?:AM|PM))?\]\s?/i,
  /^\d{4}\s?[년.]\s?\d{1,2}\s?[월.]\s?\d{1,2}\s?[일.]?\s?(?:오전|오후)?\s?\d{1,2}:\d{2}\s?,\s?[^:\n]{1,30}\s:\s?/,
];
const OUR_HEAD = /^굳폰 재고 (\d+)대(?:\s?\(|$)/;
const SAID = /(?:^|\s)(?:총|합계|이상|전체|모두|입고)\s?(\d{1,3})\s?대/;
const OUR_SUM = '모델별 대수';
const OUR_MARK = /\((?:직접 넣음|고침(?:, 읽힌 번호 [^)]{0,40})?|고쳐 넣음[^)]{0,60})\)/g;
const TRACKING = /(?:운송장|송장)\s?(?:번호)?\s?[:.]?\s?(\d[\d\s-]{7,20}\d)/;

// 줄에서 먼저 지우는 것(이름에도 번호에도 들어가면 안 되는 것)
const PHONE = [/(?<![\dA-Za-z])(?:\+?82[-. ]?|0)(?:1[016789]|2|[3-6][1-5]|50\d?|70)[-. ]\d{3,4}[-. ]\d{4}(?!\d)/g, /(?<![\dA-Za-z])0(?:1[016789]\d{7,8}|2\d{7,8}|[3-7]\d{8,9})(?![\dA-Za-z])/g];
const DATES = [
  /(?<![\dA-Za-z])(?:20)?\d{2}\s?[-./년]\s?\d{1,2}\s?[-./월]\s?\d{1,2}\s?(?:일|\.)?(?:\s?\(?[월화수목금토일](?:요일)?\)?(?![가-힣]))?(?![\dA-Za-z])/g,
  /(?<!\d)\d{1,2}\s?월\s?\d{1,2}\s?일(?:\s?\(?[월화수목금토일](?:요일)?\)?(?![가-힣]))?/g,
  /(?<![\dA-Za-z/])\d{1,2}\/\d{1,2}(?![\dA-Za-z/])/g,
  /(?<![\dA-Za-z])20[2-4]\d[01]\d[0-3]\d(?![\dA-Za-z])/g,
  /(?:오전|오후)?\s?(?<!\d)\d{1,2}:\d{2}(?::\d{2})?(?!\d)/g,
];
const SHORT_DATE = /^2[4-9](?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/;
const MONEY = /(?<![\dA-Za-z,.])[₩\\]?\s?(?:\d{1,3}(?:,\d{3})+\s?원?|\d{4,9}\s?원|\d{1,4}(?:\.\d{1,4})?\s?만\s?(?:\d{1,4}\s?)?원?)(?![\dA-Za-z,])/g;

/** 금액 글(1,250,000원 · 125만원 · 1250000) → 원, 아니면 null. */
export function moneyOf(s) {
  const v = tidy(s).replace(/[₩\\,\s원]/g, '');
  const man = v.match(/^(\d{1,4}(?:\.\d{1,4})?)만(\d{1,4})?$/);
  if (man) return Math.round(Number(man[1]) * 10000) + Number(man[2] || 0);
  const n = v.replace(/\.0+$/, '');
  return /^\d{1,9}$/.test(n) ? Number(n) : null;
}

/** 탭으로 나뉜 줄: 칸마다 낱말을 봐요. 모델 · 색 말이 하나도 없는 칸(거래처 · 매장 …)은 이름에 섞지 않아요(N). 다만 색을 아직 못 봤으면
 *  모델 칸 바로 뒤의 칸은 처음 보는 색일 수 있어서 그대로 둬요. */
function cellWords(cells, names) {
  if (cells.length > 1 && /^\d{1,3}$/.test(cells[0])) cells = cells.slice(1);
  const per = cells.map((c) => wordsOf(c, names));
  const has = (ws, k) => ws.some((w) => w.k === 'name' && w.c === k);
  const coloured = per.some((ws) => has(ws, 'C'));
  return per.flatMap((ws, i) => {
    const other = ws.every((w) => w.k !== 'name' || w.c === 'O') && !(!coloured && i > 0 && has(per[i - 1], 'M'));
    return other ? ws.map((w) => (w.k === 'name' ? { ...w, c: 'N' } : w)) : ws;
  });
}

/** 1, 2, 3 …으로 줄마다 번호를 매긴 글이면 그 차례 숫자를 떼요("1.17 프로"의 17은 남아요). 한 줄뿐이면 그대로 둬요. */
function unnumber(lines) {
  const at = [];
  lines.forEach((l, i) => {
    const m = l.slice(0, 40).match(/^\s*(\d{1,3})(?:\s?[.)]\s?|\s?번\s|[ \u00A0]+)(?=\S)/);
    if (m && Number(m[1]) === at.length + 1) at.push([i, m[0].length]);
  });
  if (at.length < 2) return lines;
  const out = lines.slice();
  for (const [i, n] of at) out[i] = out[i].slice(n);
  return out;
}

/** 줄(칸) 하나 → 낱말들(이름에도 번호에도 안 쓰는 것은 뺀 차례). */
function wordsOf(line, names) {
  let s = ` ${line.slice(0, 40000).replace(/\s+/g, ' ')} `;
  for (const r of PHONE) s = s.replace(r, ' ');
  s = s.replace(/\(\s?S\s?\)\s?Serial\s?No\.?|(?<![A-Za-z])S\s?\/\s?N(?![A-Za-z])/gi, ' 일련번호 ')
    .replace(/IMEI\s?\d?\s?(?:\/\s?MEID)?\s?[:.]?\s?\d{14,16}/gi, ' ').replace(OUR_MARK, ' ');
  for (const r of DATES) s = s.replace(r, ' ');
  s = s.replace(MONEY, ' ').replace(/\(\s?\d{1,3}\s?\)/g, ' ')
    // 줄 맨 앞의 차례 표시: 1. 2) ③ - ·
    .replace(/^\s*(?:[-*•·▶▷■□◆●○]\s?)?(?:\d{1,3}\s?[.)](?=\s|[^\d.\s])|[\u2460-\u2487]|\d{1,3}\s?번(?=\s))?\s?/, ' ')
    // 한 줄에 이어 쓴 차례 표시: … 2)UIP17 …
    .replace(/ (?:\d{1,3}\s?\)|\d{1,2}\.(?=[^\d\s])|[\u2460-\u2487])/g, ' ');
  let list = s.split(/[\s|;,()[\]{}<>·•→*#"'=]+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}\-.$/+%]+$/gu, ''))
    .flatMap((w) => (/^[A-Z0-9]{5,8}\/A$/i.test(w) || numberOfRaw(w, 'DATA_MATRIX') || numberOfRaw(w, 'CODE_128') ? [w] : w.split('/')))
    .flatMap((w) => unglue(w, names)).filter((w) => /[\p{L}\p{N}]/u.test(w));
  // 점 없이 적은 차례 숫자(1 UIP17PR-256 …). 바로 뒤가 숫자 섞인 모델 말일 때만이라 "17 프로 256"은 그대로예요
  if (list.length > 1 && list[0] === '1' && classOf(list[1], names) === 'M') list = list.slice(1);
  else if (list.length > 1 && /^\d{1,3}$/.test(list[0]) && /\d/.test(list[1]) && /[A-Za-z\uAC00-\uD7A3]/.test(list[1]) && !SIZE.test(list[1])) list = list.slice(1);
  const alone = list.length === 1;
  const out = [];
  for (const w of list) {
    const key = squeeze(w);
    if (!key || DROP.has(key) || /^\d{1,3}(?:대|개|EA|PCS)/i.test(w) || /^x\d{1,3}$/i.test(w)) continue;
    if (key === '불량' || key === '불량품') { out.push({ k: 'defect' }); continue; }
    const carrier = carrierOf(w);
    if (carrier) { out.push({ k: 'carrier', carrier }); continue; }
    const t = wordOf(w, names, alone);
    if (t.k === 'name') {
      const text = w.replace(/^[-:.]+|[-:.]+$/g, '');
      if (text) out.push({ k: 'name', text, c: classOf(text, names) });
    } else if (t.k !== 'skip') out.push(t);
  }
  return out;
}

const isModel = (xs) => xs.some((x) => x.c === 'M') || (xs.some((x) => CAPACITY.test(x.text)) && xs.filter((x) => x.c === 'D').length > 1);
const isPart = (xs) => xs.length > 0 && xs.length <= 4 && xs.every((x) => x.c !== 'O') && xs.some((x) => x.c === 'C' || CAPACITY.test(x.text));
const textOf = (xs) => xs.map((x) => x.text).join(' ').slice(0, NAME_MAX).trim();
/** 모델 줄의 낱말에서 색(그리고 새로 적힌 것이 용량이면 용량)을 뺀 것 + 새로 적힌 색 · 용량. */
const recolour = (base, part) => [...base.filter((x) => x.c !== 'C' && !(CAPACITY.test(x.text) && part.some((y) => CAPACITY.test(y.text)))), ...part];

/** 낱말들 → 이름과 번호의 짝들. 한 줄에 짝이 여럿이면(줄바꿈이 사라진 글) 나눠요. */
function groupsOf(ws) {
  const runs = [];
  for (const w of ws) {
    const unit = w.k === 'unit';
    if (!runs.length || runs[runs.length - 1].unit !== unit) runs.push({ unit, xs: [] });
    runs[runs.length - 1].xs.push(w);
  }
  if (runs.filter((r) => r.unit).length < 2) return [{ words: ws.filter((w) => w.k !== 'unit'), units: ws.filter((w) => w.k === 'unit') }];
  const endsWithWords = !runs[runs.length - 1].unit;
  const groups = [];
  if (runs[0].unit && endsWithWords) {
    for (let i = 0; i < runs.length; i += 2) groups.push({ units: runs[i].xs, words: runs[i + 1].xs });
    return groups;
  }
  const names = (xs) => xs.filter((x) => x.k === 'name');
  const hasColour = (xs) => names(xs).some((x) => x.c === 'C');
  // "모델 번호 색 번호 색": 색이 번호 뒤에 적히는 글
  const colourLast = endsWithWords && !runs[0].unit && !hasColour(runs[0].xs) && isPart(names(runs[runs.length - 1].xs));
  let open = { words: [], units: [] };
  const close = () => { if (open.words.length || open.units.length) groups.push(open); };
  for (const r of runs) {
    if (r.unit) { open.units.push(...r.xs); continue; }
    if (!open.units.length) { open.words.push(...r.xs); continue; }
    let at = r.xs.findIndex((x) => x.k === 'name' && x.c === 'M');
    // "… 네이비 1234567, 17 프로 256 …"의 17도 뒤 모델의 것이에요
    while (at > 0 && r.xs[at - 1].c === 'D' && !CAPACITY.test(r.xs[at - 1].text)) at -= 1;
    if (at >= 0) {
      open.words.push(...r.xs.slice(0, at));
      const next = { words: r.xs.slice(at), units: [] };
      if (r === runs[runs.length - 1]) { open.words.push(...next.words); continue; }
      close();
      open = next;
    } else if (isPart(names(r.xs)) && !(colourLast || r === runs[runs.length - 1])) {
      const base = names(open.words);
      close();
      open = { words: [...recolour(base, names(r.xs)), ...r.xs.filter((x) => x.k !== 'name')], units: [] };
    } else if (colourLast && isPart(names(r.xs)) && hasColour(open.words)) {
      open.words.push(...r.xs);
    } else if (colourLast && isPart(names(r.xs))) {
      const base = names(open.words);
      open.words.push(...r.xs);
      close();
      open = { words: [...base], units: [] };
    } else open.words.push(...r.xs);
  }
  if (open.units.length) close();
  return groups;
}

/** 낱말들에서 아는 이름(입고처 · 매장)을 꺼내요. 띄어 쓴 이름도 네 낱말까지 이어 봐요. */
function takeKnown(xs, lists) {
  const got = {};
  for (const [key, map] of Object.entries(lists)) {
    for (let n = Math.min(4, xs.length); map.size && n > 0 && !got[key]; n--) {
      for (let i = 0; i + n <= xs.length; i++) {
        const name = map.get(squeeze(xs.slice(i, i + n).map((x) => x.text).join('')));
        if (name) { got[key] = name; xs = [...xs.slice(0, i), ...xs.slice(i + n)]; break; }
      }
    }
  }
  return { xs, supplier: got.supplier || '', place: got.place || '' };
}

/** 짝 하나를 마무리해요: 이름 · 비고 · 통신사를 가르고, 그 이름의 폰이 가질 수 없는 번호(아이폰 줄의 일곱 자리 …)를 빼요. */
function finish({ words, units }, lists) {
  const { xs, supplier, place } = takeKnown(words.filter((w) => w.k === 'name'), lists);
  const known = xs.filter((x) => x.c !== 'O' && x.c !== 'N');
  const model = isModel(xs), part = !model && isPart(known);
  // 이름은 모델 말부터 색까지예요. 색을 모르면 뒷말도 이름이에요(처음 보는 색일 수 있어요). N은 이름이 될 수 없는 칸의 말
  const from = xs.indexOf(known[0]), to = xs.some((x) => x.c === 'C') ? xs.indexOf(known[known.length - 1]) : xs.length;
  const name = model ? xs.slice(from, to + 1).filter((x) => x.c !== 'N') : part ? known : [];
  const note = xs.filter((x) => !name.includes(x)).map((x) => x.text).join(' ').slice(0, NOTE_MAX);
  const text = textOf(name);
  const apple = units.some((x) => x.brand === 'apple') || APPLISH.test(text);
  const samsung = !apple && SAMSUNGISH.test(text);
  let keep = apple ? units.filter((x) => x.brand === 'apple' || x.raw) : units;
  // 이름이 있는 줄에 일곱 자리가 여럿이면 00으로 끝나는 쪽이 금액이에요
  if (model && keep.length > 1) {
    const real = keep.filter((x) => x.brand === 'apple' || x.raw || !x.number.endsWith('00'));
    if (real.length) keep = real;
  }
  const zeros = words.filter((w) => w.k === 'zero' && !w.digits.endsWith('00') && !SHORT_DATE.test(w.digits));
  if (!keep.length && samsung && zeros.length === 1) keep = [{ ...unitOf({ brand: 'samsung', number: zeros[0].digits.padStart(7, '0') }, null, null), doubt: ['zero'] }];
  return {
    units: keep.map((x) => ({ ...x, doubt: x.doubt || (!x.raw && x.brand === 'samsung' && x.number.endsWith('000') ? ['money'] : []) })),
    name, text, model, part, note, apple, samsung, supplier, place,
    carrier: (words.find((w) => w.k === 'carrier') || {}).carrier || null,
    defect: words.some((w) => w.k === 'defect'),
    eans: words.filter((w) => w.k === 'ean').map((w) => w.gtin),
    zeros,
    // 번호여야 할 것 같은데 자릿수가 다른 것
    wrong: (!keep.length && (model || !xs.length) && words.some((w) => w.k === 'short')) || (apple && !keep.length && units.some((x) => !x.number.endsWith('00'))),
  };
}

// ───────── 시트의 머리줄 ─────────

const HEAD = [
  ['serial', /^(?:단말기?|기기|제품|상품)?일련(?:번호|NO)$|^시리얼(?:번호|넘버|NO)?$|^SERIAL(?:NO|NUMBER)?$|^SN$|^(?:기기|단말기?)번호$/],
  ['model', /^(?:단말기?|기기|상품|제품|폰)?(?:모델|기종|품명)(?:명|코드|번호)?$|^단말기?(?:명|모델명?)?$|^(?:기기|상품|제품)명$|^펫네임$|^MODEL(?:NAME)?$/],
  ['colour', /^(?:단말기?|기기|상품|제품)?(?:색상?|컬러)명?$|^COLOU?R$/],
  ['capacity', /^(?:저장)?용량$|^메모리$/],
  ['carrier', /^(?:이동)?통신사명?$|^이통사$/],
  ['cost', /^(?:입고|매입)(?:가격?|단가|금액|원가)$|^원가$|^단가$/],
  ['supplier', /^(?:입고|매입|거래|공급)처명?$|^(?:거래|공급)업체명?$/],
  ['place', /^(?:입고|보관|보유)?(?:매장|지점|점포)명?$|^(?:현재)?위치$|^(?:보관|보유)처$/],
  ['note', /^(?:비고|메모|특이사항|참고|적요)란?$/],
  ['kind', /^(?:종류|제조사|브랜드)$/],
  ['status', /^(?:재고)?현황$|^재고상태$/],
  ['other', /^(?:번호|NO|순번|연번|입고일자?|날짜|일자|상태|결제(?:방식|방법)?|출고가|판매가|공시(?:지원금)?|출고처|출고일자?|판매일자?|반품일자?|분실일자?|IMEI\d?|연락처|전화(?:번호)?|고객명?|담당(?:자|사원)|처리직원|수량|구분)$/],
];
const headKey = (cell) => {
  const v = squeeze(tidy(cell).replace(/\([^)]{0,30}\)/g, '')) || squeeze(cell);
  return v && v.length <= 12 ? (HEAD.find(([, r]) => r.test(v)) || [null])[0] : null;
};

/** 머리줄이면 `{serial: 3, model: 1, …}`(칸 번호), 아니면 null. 아는 칸 이름이 둘 넘고, 그 가운데 일련번호나 모델이 있어야 해요. */
function headOf(cells) {
  const at = {};
  let known = 0;
  cells.slice(0, 60).forEach((c, i) => {
    const k = headKey(c);
    if (!k) return;
    known += 1;
    if (k !== 'other' && at[k] === undefined) at[k] = i;
  });
  return known >= 2 && (at.serial !== undefined || at.model !== undefined) ? at : null;
}

const cellsOf = (line) => line.split('\t').map((c) => c.trim().replace(/^"([^]*)"$/, '$1').replace(/""/g, '"').trim());

/** 머리줄 없는 표: 칸마다 번호 같은 값을 세어 일련번호 칸을 골라요. 못 고르면 -1. */
function serialColumn(rows, names) {
  const width = Math.min(60, Math.max(...rows.map((r) => r.length)));
  let best = -1, score = 0;
  for (let i = 0; i < width; i++) {
    let n = 0;
    for (const r of rows) {
      const c = (r[i] || '').trim();
      if (!c || c.length > 40 || /\s/.test(c)) continue;
      const t = wordOf(c, names);
      if (t.k === 'unit') n += t.brand === 'apple' || t.raw ? 1.2 : t.number.endsWith('00') ? 0.3 : 1;
      else if (t.k === 'zero' && !t.digits.endsWith('00')) n += 0.5;
      else if (t.k === 'short') n += 0.3;
    }
    if (n > score) { best = i; score = n; }
  }
  return score >= rows.length / 3 ? best : -1;
}

// ───────── 글 전체 ─────────

const LABEL = /^\s*(모델명?|기종|단말기명?|기기명|상품명|색상|컬러|용량|입고처|매입처|거래처|통신사|매장|위치)\s?:\s?(.{1,120})$/;
const LABEL_KEY = { 입고처: 'supplier', 매입처: 'supplier', 거래처: 'supplier', 통신사: 'carrier', 매장: 'place', 위치: 'place', 색상: 'part', 컬러: 'part', 용량: 'part' };

/**
 * 붙여 넣은 글 → `{rows, bad, dup, cut, tracking, said}`. dup: 겹친 번호 수, cut: 한도를 넘어 못 넣은 수, tracking: 운송장 번호, said: 글에 적힌 모두 몇 대.
 * rows: `{line, brand, number, raw, format, code, gtin, name, carrier, defect, cost, supplier, place, note, doubt}`(나온 차례, 같은 번호는 한 번).
 *   name은 모델·색으로 보이는 말만이고, 나머지 말은 note예요.
 *   doubt: 'zero'(앞의 0이 빠진 것 같아 채웠어요) · 'money'(금액일 수도 있어요) · 'above'(모델이 안 적혀서 위 줄 모델로 봤어요).
 * bad: `{line, text, why}` 번호가 있어야 하는데 못 읽은 줄. why: 'length'(자릿수가 달라요) · 'none'(번호 칸이 비었어요) · 'out'(이미 나간 폰이에요).
 * opt.names: 서버가 아는 모델명들(모양이 일련번호 같아도 모델명이면 번호로 세지 않아요). opt.suppliers · opt.places: 아는 입고처 · 매장
 *   이름들(글에 있으면 supplier · place로 가요).
 */
export function readStock(text, opt = {}) {
  const names = new Set((opt.names || []).flatMap((n) => [n, String(n).split('(')[0], ...String(n).split(/\s+/).filter((w) => w.length > 4)]).map(squeeze).filter(Boolean));
  const mapOf = (list) => new Map((list || []).map((n) => [squeeze(n), String(n)]).filter(([k]) => k.length > 1));
  const lists = { supplier: mapOf(opt.suppliers), place: mapOf(opt.places) };
  let all = tidy(text).slice(0, 1000000);
  // 시트의 칸 안 줄바꿈: 따옴표로 싸인 칸이라 한 줄로 이어요
  if (all.includes('\t')) all = all.replace(/(^|[\t\n])"((?:[^"]|"")*)"(?=[\t\n]|$)/g, (m, a, b) => a + b.replace(/\n/g, ' ').replace(/""/g, '"'));
  const lines = unnumber(all.split('\n').map((l) => CHAT_HEAD.reduce((x, r) => x.replace(r, ''), l)));
  const seq = [];
  const bad = [];
  const labels = [];
  let tracking = null, said = null, head = null, above = null, skipSum = false;
  const miss = (line, s, why) => bad.push({ line, text: s.trim().replace(/\s+/g, ' ').slice(0, NAME_MAX), why });
  const unit = (line, u, more) => seq.push({ t: 'unit', line, brand: u.brand, number: u.number, raw: u.raw, format: u.format, code: u.code, gtin: null,
    name: '', carrier: null, defect: false, cost: null, supplier: '', place: '', note: '', own: [], ...more, doubt: [...(u.doubt || []), ...((more && more.doubt) || [])] });

  // 머리줄 없는 표의 일련번호 칸(이어진 탭 줄 묶음마다)
  const column = new Map();
  for (let i = 0; i < lines.length; i++) {
    let j = i;
    while (j < lines.length && lines[j].includes('\t')) j++;
    if (j - i >= 2) {
      const rows = lines.slice(i, Math.min(j, i + 2000)).map(cellsOf);
      if (!headOf(rows[0])) { const c = serialColumn(rows, names); for (let k = i; k < j && c >= 0; k++) column.set(k, c); }
    }
    i = Math.max(i, j);
  }

  // 짝들을 차례에 넣어요. 번호가 하나라도 들어갔으면 true
  function place(no, groups, rawLine) {
    let any = false;
    for (const g of groups) {
      for (const u of g.units) unit(no, u, { name: g.text, own: g.name, part: g.part, carrier: g.carrier, defect: g.defect, note: g.note, supplier: g.supplier, place: g.place, gtin: g.eans.length === 1 ? g.eans[0] : null });
      any = any || g.units.length > 0;
      if (g.units.length && g.wrong) miss(no, rawLine, 'length');
    }
    return any;
  }

  lines.forEach((rawLine, i) => {
    const no = i + 1;
    let line = rawLine;
    const bare = line.trim();
    if (!bare || (bare.startsWith('---') && bare.endsWith('---'))) return;
    const ours = line.trim().match(OUR_HEAD);
    if (ours) { said = Number(ours[1]); return; }
    if (line.trim() === OUR_SUM) { skipSum = true; return; }
    if (skipSum && line.trim().startsWith('·')) return;
    skipSum = false;
    const track = line.match(TRACKING);
    if (track) {
      const d = track[1].replace(/\D/g, '');
      if (d.length >= 9 && d.length <= 14) { tracking = tracking || d; line = line.replace(TRACKING, ' '); if (!line.trim()) return; }
    }

    if (line.includes('\t')) {
      const cells = cellsOf(line);
      const h = headOf(cells);
      if (h) { head = h; above = null; return; }
      if (head) { sheetRow(no, cells, head); return; }
      const c = column.get(i);
      if (c !== undefined && cells[c]) {
        // 번호는 그 칸에서만 읽어요. 다른 칸의 일곱 자리는 금액이에요
        const words = [...cellWords(cells.filter((_, k) => k !== c), names).filter((w) => w.k !== 'unit' && w.k !== 'zero' && w.k !== 'short'), ...wordsOf(cells[c], names)];
        if (place(no, [finish({ words: words.filter((w) => w.k !== 'unit'), units: words.filter((w) => w.k === 'unit') }, lists)], rawLine)) return;
        if (/\d{2}/.test(cells[c])) { miss(no, rawLine, 'length'); return; }
      }
    } else if (!/\p{L}|\p{N}/u.test(line)) return;

    const label = line.match(LABEL);
    const key = label && (LABEL_KEY[label[1]] || 'model');
    if (key === 'supplier' || key === 'place') { labels.push({ line: no, key, value: label[2].trim().slice(0, TEXT_MAX) }); return; }
    if (key === 'carrier') { labels.push({ line: no, key, value: carrierOf(label[2]) }); return; }
    const words = line.includes('\t') ? cellWords(cellsOf(line), names) : wordsOf(label ? label[2] : line, names);
    const groups = groupsOf(words).map((g) => finish(g, lists));
    // 맞는 번호 바로 옆의 자릿수 다른 번호
    words.forEach((w, k) => {
      if (w.k === 'short' && [words[k - 1], words[k + 1]].some((x) => x && x.k === 'unit' && x.brand === w.brand)) for (const g of groups) if (g.units.length) g.wrong = true;
    });
    if (place(no, groups, rawLine)) return;
    const g = groups[0];
    if (!g.name.length && SAID.test(line)) said = Number(line.match(SAID)[1]);
    if (g.eans.length) { for (const gtin of g.eans) seq.push({ t: 'ean', gtin }); return; }
    if (!g.name.length && !g.note && words.length === 1 && words[0].k === 'zero') { seq.push({ t: 'zero', line: no, digits: words[0].digits, text: rawLine }); return; }
    if (g.wrong) miss(no, rawLine, 'length');
    // 입고처 · 매장 · 통신사만 적힌 줄은 그 아래 번호들의 것
    if (!g.name.length && !g.note) for (const k of ['supplier', 'place', 'carrier']) if (g[k]) labels.push({ line: no, key: k, value: g[k] });
    if (key === 'part' || g.part) seq.push({ t: 'name', part: true, own: g.name, carrier: g.carrier });
    else if (g.model && g.text.length <= 60) seq.push({ t: 'name', own: g.name, carrier: g.carrier, weak: g.wrong });
  });

  function sheetRow(no, cells, at) {
    const cell = (k) => (at[k] === undefined ? '' : (cells[at[k]] || '').replace(/\s+/g, ' ').trim());
    if (!cells.some((c) => c)) return;
    if (/^(?:합계|소계|총계|총합|계)$/.test(cells.find((c) => c) || '')) return;
    if (/판매|출고|반품|분실|개통|이동중/.test(cell('status'))) { miss(no, cells.filter(Boolean).join(' '), 'out'); return; }
    const word = (s) => s.split(' ').filter(Boolean).map((text) => ({ k: 'name', text, c: classOf(text, names) }));
    const colour = [...(cell('capacity') ? [{ k: 'name', text: cell('capacity'), c: 'D' }] : []), ...(cell('colour') ? [{ k: 'name', text: cell('colour'), c: 'C' }] : [])];
    const doubt = [];
    let own;
    if (at.model !== undefined && !cell('model') && above) {
      // 합친 칸: 모델이 비었으면 위 줄 모델이에요
      own = colour.length ? recolour(above, colour) : above;
      doubt.push('above');
    } else own = [...word(cell('model') || cell('kind')), ...colour];
    const text = textOf(own);
    const serial = (at.serial === undefined ? cells.filter((_, k) => !Object.values(at).includes(k)).join(' ') : cells[at.serial] || '').trim();
    const digits = serial.replace(/^(\d{1,3}(?:,\d{3})+)$/, (m) => m.replace(/,/g, '')).replace(/^(\d+)\.0+$/, '$1');
    let units = wordsOf(digits, names).filter((w) => w.k === 'unit');
    if (!units.length && at.serial !== undefined && /^\d{5,6}$/.test(digits) && !APPLISH.test(`${text} ${cell('kind')}`)) units = [{ ...unitOf({ brand: 'samsung', number: digits.padStart(7, '0') }, null, null), doubt: ['zero'] }];
    if (cell('model')) above = own;
    if (!units.length) {
      if (serial || cell('model')) miss(no, cells.filter(Boolean).join(' '), serial ? 'length' : 'none');
      return;
    }
    const cost = cell('cost') ? moneyOf(cell('cost')) : null;
    const more = { name: text, own, carrier: carrierOf(cell('carrier')), defect: /불량/.test(cell('note')), cost: cost !== null && cost >= 10000 && cost < 10000000 ? cost : null,
      supplier: cell('supplier').slice(0, TEXT_MAX), place: cell('place').slice(0, TEXT_MAX), note: cell('note').slice(0, NOTE_MAX), doubt };
    // 칸 이름이 일련번호인 칸의 값은 000으로 끝나도 번호예요
    for (const u of units) unit(no, { ...u, doubt: at.serial === undefined && !u.raw && u.brand === 'samsung' && u.number.endsWith('000') ? ['money'] : u.doubt }, more);
  }

  return { ...settle(seq, bad, labels), tracking, said };
}

/** 줄에 붙지 않은 것(모델 줄 · 색 줄 · 상품 바코드 줄 · 이름표 줄)을 번호에 붙이고, 겹친 번호를 하나로 세요. */
function settle(seq, bad, labels) {
  // 다섯·여섯 자리만 있는 줄: 다른 줄이 일곱 자리거나 위가 갤럭시 모델 줄이면 앞의 0이 빠진 것
  const seven = seq.some((x) => x.t === 'unit' && x.brand === 'samsung' && !x.raw);
  let last = null;
  seq = seq.flatMap((x) => {
    if (x.t === 'name') last = x;
    if (x.t !== 'zero') return [x];
    if (!x.digits.endsWith('00') && (seven || (last && SAMSUNGISH.test(textOf(last.own))))) {
      return [{ t: 'unit', line: x.line, ...unitOf({ brand: 'samsung', number: x.digits.padStart(7, '0') }, null, null), gtin: null, name: '', carrier: null, defect: false, cost: null, supplier: '', place: '', note: '', own: [], doubt: ['zero'] }];
    }
    bad.push({ line: x.line, text: x.text.trim(), why: 'length' });
    return [];
  });

  // 모델 줄. 번호가 먼저이고 글이 모델 줄로 끝나면 아래 모델이 위 번호들의 것이에요
  const open = (x) => x.t === 'unit' && (!x.name || x.part);
  const firstUnit = seq.findIndex((x) => x.t === 'unit'), firstName = seq.findIndex((x) => x.t === 'name');
  let lastUnit = -1, lastName = -1;
  seq.forEach((x, i) => { if (x.t === 'unit') lastUnit = i; else if (x.t === 'name') lastName = i; });
  const back = firstName >= 0 && firstUnit >= 0 && open(seq[firstUnit]) && firstUnit < firstName && lastName > lastUnit;
  let from = null;
  const give = (u, tag) => {
    const text = textOf(tag.own);
    if (APPLISH.test(text) && u.brand === 'samsung') return;
    u.name = u.part ? textOf(recolour(tag.own, u.own)) : text;
    u.own = u.part ? recolour(tag.own, u.own) : tag.own;
    u.part = false;
    u.carrier = u.carrier || tag.carrier || null;
    if (tag.t === 'unit' || tag.weak) u.doubt.push('above');
  };
  for (const x of back ? [...seq].reverse() : seq) {
    if (x.t === 'name') {
      if (x.part) { if (from) from = { ...x, t: 'name', part: false, own: recolour(from.own, x.own), carrier: x.carrier || from.carrier }; } else from = x;
    } else if (open(x)) { if (from) give(x, from); } else if (x.t === 'unit' && !back) from = x;
  }

  // 상품 바코드 줄. 먼저 나온 것이 머리예요
  const firstEan = seq.findIndex((x) => x.t === 'ean');
  if (firstEan >= 0) {
    const up = firstUnit < firstEan && (() => { for (let i = seq.length - 1; i >= 0; i--) { if (seq[i].t === 'ean') return true; if (seq[i].t === 'unit') return false; } return false; })();
    let gtin = null;
    for (const x of up ? [...seq].reverse() : seq) { if (x.t === 'ean') gtin = x.gtin; else if (x.t === 'unit') x.gtin = x.gtin || gtin; }
  }

  // 이름표 줄(입고처 · 통신사 · 매장): 위에서 가장 가까운 것, 없으면 아래 것
  for (const key of ['supplier', 'carrier', 'place']) {
    const has = labels.filter((l) => l.key === key && l.value);
    if (!has.length) continue;
    let k = 0;
    for (const x of seq) {
      if (x.t !== 'unit') continue;
      while (k + 1 < has.length && has[k + 1].line < x.line) k += 1;
      if (!x[key]) x[key] = has[k].value;
    }
  }

  const rows = [];
  const seen = new Map();
  let dup = 0, cut = 0;
  for (const x of seq) {
    if (x.t !== 'unit') continue;
    const { t, own, part, ...u } = x;
    if (part) { u.note = `${u.name} ${u.note}`.trim(); u.name = ''; }
    const key = `${u.brand}/${u.number}`;
    const had = seen.get(key);
    if (had) {
      dup += 1;
      if (!had.name) had.name = u.name;
      if (!had.gtin) had.gtin = u.gtin;
      continue;
    }
    if (rows.length >= LINE_MAX) { cut += 1; continue; }
    seen.set(key, u);
    rows.push(u);
  }
  bad.sort((x, y) => x.line - y.line);
  return { rows, bad, dup, cut };
}

// ───────── 바코드 찍개 ─────────

/** 찍개가 친 한 줄(Enter까지) → `{kind:'unit', brand, number, raw, format, code}` · `{kind:'ean', gtin}` ·
 *  `{kind:'skip', why:'imei'|'long'}` · 모르는 글은 null. 한글 자판 상태에서 찍혀도 읽어요. */
export function scan(line) {
  const typed = String(line ?? '').replace(/[\r\n]+$/, '');
  const exact = /[\u3131-\u3163\uAC00-\uD7A3]/.test(typed) && !/\s\S/.test(typed.trim()) ? unHangul(typed) : typed;
  for (const format of ['DATA_MATRIX', 'CODE_128']) {
    const hit = numberOfRaw(exact, format);
    if (hit) return { kind: 'unit', ...hit, raw: exact, format, code: codeOfRaw(exact) };
  }
  const v = tidy(exact).trim().toUpperCase();
  const whole = cutBlank(v);
  if (whole) return { kind: 'unit', ...numberOfRaw(whole, 'DATA_MATRIX'), raw: whole, format: 'DATA_MATRIX', code: null };
  if (DIGITS.test(v)) {
    const gtin = eanOf(v);
    if (gtin) return { kind: 'ean', gtin };
    if (v.length === 15) return { kind: 'skip', why: 'imei' };
    if (v.length === 7) return { kind: 'unit', brand: 'samsung', number: v, raw: null, format: null, code: null };
    return v.length > 9 ? { kind: 'skip', why: 'long' } : null;
  }
  if (/^[A-Z0-9]{10}$/.test(v) && mixed(v) && !modelLike(v)) return { kind: 'unit', brand: 'apple', number: v, raw: null, format: null, code: null };
  return null;
}

/** 찍은 차례 → 폰 목록(`gtin`이 붙은 `scan` 답, 같은 번호는 한 번). 상품 바코드를 먼저 찍었으면 그 뒤 번호들에, 번호를 먼저
 *  찍었으면 아직 상품 바코드가 없는 앞 번호들에 붙여요. */
export function pair(items) {
  const seq = (items || []).filter((x) => x && (x.kind === 'unit' || x.kind === 'ean'));
  const eanFirst = seq.length > 0 && seq[0].kind === 'ean';
  const out = [];
  let gtin = null, open = [];
  for (const x of seq) {
    if (x.kind === 'ean') {
      gtin = x.gtin;
      if (!eanFirst) { for (const u of open) u.gtin = u.gtin || gtin; open = []; }
      continue;
    }
    const had = out.find((u) => u.brand === x.brand && u.number === x.number);
    if (had) { if (!had.raw && x.raw) Object.assign(had, { raw: x.raw, format: x.format, code: x.code }); continue; }
    const u = { ...x, gtin: eanFirst ? gtin : null };
    out.push(u);
    open.push(u);
  }
  return out;
}

// ───────── 번호 칸 ─────────

const plain = (s) => tidy(HAS_JAMO.test(s) ? unHangul(s) : s).replace(/[\s-]/g, '').toUpperCase();

/** 번호 칸(번호 찾기 · 재고조사 · 이동 …)에 붙인 글 → 번호들(나온 차례, 겹치면 한 번). 알아보는 번호가 하나도 없으면 줄마다
 *  적힌 그대로(빈칸·하이픈만 빼고 대문자로) 돌려줘요: 규칙 밖의 옛 번호도 찾을 수 있게요. */
export function numbersIn(text, opt = {}) {
  const one = scan(text);
  if (one && one.kind === 'unit') return [one.number];
  const found = readStock(text, opt).rows.map((r) => r.number);
  const out = found.length ? found : tidy(text).split(/[\n,\t;]/).map((l) => {
    const p = plain(l);
    const s = scan(p);
    return s && s.kind === 'unit' ? s.number : p;
  }).filter(Boolean);
  const digits = out.filter((n) => /\d/.test(n));
  return [...new Set(digits.length ? digits : out)];
}

/** 번호 하나만 넣는 칸(접수 일련번호)에 붙인 글 → 알아본 번호가 꼭 하나면 그 번호, 아니면 null. */
export function oneNumber(text, opt = {}) {
  const one = scan(text);
  if (one) return one.kind === 'unit' ? one.number : null;
  const rows = readStock(text, opt).rows;
  return rows.length === 1 ? rows[0].number : null;
}

// ───────── 손님 정보 ─────────
// 카톡·시트의 손님 글을 접수 칸으로 나눠요. 값은 손님 것이라 어디에도 적어 두지 않아요. 화면이 넣기 전에 한 번 보여 줘요.

const AGENT = '(?:(?:법정)?\\s?대리인|보호자|부모님?|대표자?)';
const TEL = '(?:전화\\s?번호|휴대폰\\s?번호|핸드폰\\s?번호|연락처|휴대폰|핸드폰|전화)';
const RRN = '주민\\s?(?:등록)?\\s?번호';
// 긴 이름표가 먼저예요(대리인 연락처 > 연락처)
const CUST_LABELS = [
  ['agent_phone', `${AGENT}\\s?(?:의\\s?)?${TEL}`], ['agent_rrn', `${AGENT}\\s?(?:의\\s?)?${RRN}`], ['agent_rel', '(?:고객과의\\s?)?관계'],
  ['agent', `${AGENT}\\s?(?:성함|성명|이름)?`],
  ['rrn', `${RRN}|외국인\\s?(?:등록)?\\s?번호|법인\\s?(?:등록)?\\s?번호`],
  ['phone', `(?:개통|번호이동|가입)\\s?(?:전화)?\\s?번호|${TEL}|폰\\s?번호|H\\.?P\\.?`],
  ['addr', '(?:택배|배송지?|받는|실거주)?\\s?주소|배송지|택배지|받는\\s?곳'],
  ['holder', '예금주명?'], ['account', '(?:환불|환급|입금|본인)?\\s?계좌\\s?(?:번호)?'], ['bank', '은행명?'],
  ['serial', '일련\\s?번호|시리얼\\s?(?:번호)?|단말기?\\s?번호|S\\/N'], ['usim', '유심\\s?(?:일련)?(?:번호)?|USIM'],
  ['name', '(?:고객|가입자|명의자|신청자|개통자|손님)\\s?(?:명|성함|성명|이름)?|성함|성명|이름'],
];
const CUST_LABEL = () => new RegExp(`(^|[\\s,/|])(?:${CUST_LABELS.map(([, r]) => `(${r})`).join('|')})(?=\\s?:|\\s|$)\\s?:?\\s?`, 'gi');

const BANKS = [
  ['국민은행', '국민|KB|KB국민'], ['신한은행', '신한'], ['우리은행', '우리'], ['하나은행', '하나|KEB하나'], ['농협은행', '농협|NH농협|NH'], ['기업은행', '기업|IBK|IBK기업'],
  ['카카오뱅크', '카카오|카뱅'], ['토스뱅크', '토스|토뱅'], ['케이뱅크', '케이|K|케뱅'], ['새마을금고', '새마을금고|새마을'], ['신협', '신협'], ['우체국', '우체국'],
  ['SC제일은행', 'SC제일|제일|SC'], ['씨티은행', '씨티|한국씨티'], ['수협은행', '수협'], ['산업은행', '산업|KDB|KDB산업'], ['iM뱅크', 'IM'],
];
/** 은행 글("카뱅" · "KB국민은행") → 은행 이름. 모르는 은행도 '…은행'·'…뱅크'·'…금고'로 끝나면 적힌 그대로, 아니면 ''. */
function bankOf(s) {
  const v = String(s || '').replace(/\s/g, '');
  const head = v.toUpperCase().replace(/(?:은행|뱅크)$/, '');
  const hit = BANKS.find(([name, r]) => v === name || new RegExp(`^(?:${r})$`, 'i').test(head));
  return hit ? hit[0] : /^[가-힣A-Za-z]{1,12}(?:은행|뱅크|금고|증권)$/.test(v) ? v : '';
}

const SURNAME = '김이박최정강조윤장임한오서신권황안송류유전홍고문양손배백허남심노하곽성차주우구민진지엄채원천방공현함변염여추도소석선설마길연위표명기반라나왕금옥육인맹제모탁국어은편용예경봉사부가복태목형두감음빈동온호범좌팽승간상시갈단견당';
const NOT_NAME = /^(?:신한|우리|하나|국민|농협|기업|신협|수협|서울|부산|인천|경기|경남|경북|강원|전남|전북|제주|광주|현금|이체|유심|공시|선약|지원|조건|성함|연락|안내|이동|신규|기변|번이|개통|주소|전화|이름|고객|문의|감사|안녕|이상|오늘|내일|정상|정지|해지|가입|확인|배송|택배|현재|기종|모델|색상|용량|구매|구형|신형|한도|상담|예약|방문|매장|고급|최신|최대|최소|전체|전부|이번|저번|지난|주말|오전|오후|남자|여자|부모|모친|부친|엄마|아빠|부탁|지금|이거|그거|하고|한번)/;
const isPerson = (s) => /^[가-힣]{2,4}$/.test(s) && SURNAME.includes(s[0]) && !NOT_NAME.test(s);

const REGION = '(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|충청|전북|전남|전라|경북|경남|경상|제주)';
const ADDRESS = new RegExp(`(?:\\(?\\d{5}\\)?\\s)?(${REGION}[가-힣]{0,7}\\s.{2,}?(?:로|길|동|리|읍|면|가)(?:\\s|\\d).*)$`);

const rrnText = (v) => {
  const d = String(v).replace(/\D/g, '');
  return d.length === 13 ? `${d.slice(0, 6)}-${d.slice(6)}` : '';
};
const telText = (v) => {
  const d = String(v).replace(/\D/g, '').replace(/^82(?=1|0)/, '0').replace(/^00/, '0');
  return /^0\d{8,10}$/.test(d) ? d : '';
};
const ACCOUNT = /(?<!\d)\d(?:[\d-]|\s(?=\d)){7,24}\d(?!\d)/;

/** 이름표가 붙은 값 하나를 칸 모양으로. 못 알아보면 null, 은행 · 계좌 · 예금주가 섞여 있으면 여러 칸이에요. */
function custValue(key, v) {
  if (key === 'phone' || key === 'agent_phone') { const t = telText(v); return t ? { [key]: t } : null; }
  if (key === 'rrn' || key === 'agent_rrn') { const t = rrnText(v); return t ? { [key]: t } : null; }
  if (key === 'serial') { const n = oneNumber(v) || plain(v); return /^(?=.*\d)[A-Z0-9]{4,20}$/.test(n) ? { serial: n } : null; }
  if (key === 'usim') { const n = v.replace(/[\s-]/g, ''); return /^[A-Za-z0-9]{4,24}$/.test(n) || /^(?:기존|eSIM|이심)$/i.test(n) ? { usim: n } : null; }
  if (key === 'bank' || key === 'account') {
    const m = v.match(ACCOUNT);
    if (!m) return key === 'bank' && v && !/\d/.test(v) ? { bank: bankOf(v) || v.slice(0, 40) } : null;
    const bank = bankOf(v.slice(0, m.index)), after = v.slice(m.index + m[0].length).replace(/[^가-힣A-Za-z()]/g, ' ').trim();
    return { ...(bank ? { bank } : {}), account: m[0].replace(/\s+/g, ' '), ...(isPerson(after) ? { holder: after } : {}) };
  }
  if (key === 'addr') return v.length > 4 ? { addr: v.slice(0, 200) } : null;
  return v && !/\d/.test(v) && v.length <= 40 ? { [key]: v } : null; // 이름 · 관계 · 예금주
}

/**
 * 손님 글 → `{values, rest}`. values의 열쇠: name · phone · rrn · addr · agent · agent_rel · agent_phone · agent_rrn · bank · account · holder ·
 * serial · usim(찾은 것만). rest: 어느 칸에도 안 넣은 글(줄마다). 같은 칸에 둘이 나오면 처음 것만 넣고 나머지는 rest예요.
 */
export function splitCustomer(text) {
  const lines = tidy(text).slice(0, 20000).split('\n').map((l) => CHAT_HEAD.reduce((x, r) => x.replace(r, ''), l.trim())).filter((l) => l && !(l.startsWith('---') && l.endsWith('---')));
  const values = {};
  const rest = [];
  const put = (got, source) => {
    const fresh = got && Object.entries(got).filter(([k, v]) => v && values[k] === undefined);
    if (!got || !fresh.length) { if (source.trim()) rest.push(source.trim()); return false; }
    for (const [k, v] of fresh) values[k] = v;
    return true;
  };
  const loose = []; // 이름표 없는 조각
  const labelsIn = (s) => [...s.matchAll(CUST_LABEL())].map((m) => ({ key: CUST_LABELS[m.slice(2).findIndex((x) => x !== undefined)][0], from: m.index + m[1].length, to: m.index + m[0].length }));

  // 시트의 머리줄 + 값 한 줄
  if (lines.length === 2 && lines[0].includes('\t') && lines[1].includes('\t')) {
    const head = lines[0].split('\t').map((c) => { const l = labelsIn(c.trim()); return l.length === 1 && l[0].from === 0 && l[0].to >= c.trim().length ? l[0].key : null; });
    if (head.filter(Boolean).length > 1) {
      lines[1].split('\t').forEach((c, i) => { if (c.trim()) { if (head[i]) put(custValue(head[i], c.trim()), c); else loose.push(c.trim()); } });
      lines.length = 0;
    }
  }

  for (const line of lines.flatMap((l) => (l.includes('\t') && !labelsIn(l).length ? l.split('\t') : [l.replace(/\t/g, ' ')]))) {
    const at = labelsIn(line);
    const before = (at.length ? line.slice(0, at[0].from) : line).replace(/[\s,/|]+$/, '');
    if (before.trim()) loose.push(before.trim());
    at.forEach((m, i) => {
      const end = at[i + 1] ? at[i + 1].from : line.length;
      const v = line.slice(m.to, end).replace(/^[\s,/|:]+|[\s,/|]+$/g, '');
      const colon = line.slice(m.from, m.to).includes(':');
      // 쌍점 없이 "명의 변경해 주세요"처럼 이어진 말은 이름이 아니에요
      const got = custValue(m.key, v);
      put(['name', 'agent', 'holder'].includes(m.key) && !colon && !isPerson(v) ? null : got, line.slice(m.from, end));
    });
  }

  const people = [];
  for (const piece of loose) {
    let s = ` ${piece} `;
    const take = (re, make) => {
      const m = s.match(re);
      const got = m && make(m);
      if (!got || Object.keys(got).every((k) => values[k] !== undefined)) return;
      put(got, '');
      s = s.replace(m[0], ' ');
    };
    take(/(?<!\d)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\s?-?\s?[1-9]\d{6}(?!\d)/, (m) => ({ rrn: rrnText(m[0]) }));
    take(new RegExp(`(?:^|\\s)([가-힣A-Za-z]{1,12})\\s?:?\\s?(${ACCOUNT.source})(?:\\s?([가-힣]{2,4})(?=\\s))?`), (m) => (bankOf(m[1]) ? { bank: bankOf(m[1]), account: m[2].replace(/\s+/g, ' '), ...(m[3] && isPerson(m[3]) ? { holder: m[3] } : {}) } : null));
    take(/(?<!\d)(?:\+?82[\s-]?)?0?1[016789][\s.-]?\d{3,4}[\s.-]?\d{4}(?!\d)/, (m) => ({ phone: telText(m[0].replace(/^\+?82[\s-]?0?/, '0')) }));
    take(ADDRESS, (m) => ({ addr: m[1].trim().slice(0, 200) }));
    s = s.trim().replace(/^[,/|]+|[,/|]+$/g, '').trim();
    if (!s) continue;
    if (isPerson(s)) people.push(s); else rest.push(s);
  }
  // 이름표 없는 이름은 전화나 주민번호가 같이 있을 때만
  if (people.length && values.name === undefined && Object.keys(values).length) values.name = people.shift();
  rest.push(...people);
  return { values, rest };
}
