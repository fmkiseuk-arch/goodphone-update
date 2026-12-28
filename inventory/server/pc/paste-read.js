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
    .replace(/((?:[0-9]\uFE0F?\u20E3)+)/g, (m) => `${m.replace(/\D/g, '')}) `)
    .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000\v\f]/g, ' ')
    .replace(/ {9,}/g, '        ') // 빈칸이 수만 개 이어지면 아래 규칙들이 그 제곱만큼 느려져요
    .replace(/[\u2010-\u2015\u2212\uFE63]/g, '-')
    .replace(/[\u207A\u2795\uFE62]\uFE0F?/g, '+')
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

const HAS_JAMO = /[\u3131-\u3163]/;
const HANGUL = /[\uAC00-\uD7A3]/;
const DIGITS = /^\d+$/;

const CAP = '(?:32|64|128|256|512|1024|1T|2T|1TB|2TB)';
const TINT = 'BLACK|WHITE|SILVER|GOLD|GR[AE]Y|BLUE|NAVY|GREEN|PINK|PURPLE|VIOLET|MINT|RED|ORANGE|BLK|WHT|SVR|GLD|GRY|BLU|NVY|GRN|PNK|BK|WH|SV|GD|GY|BL|NV|GN|PK';
const HUES = 'SILVER|BLACK|WHITE|GOLD|GR[AE]Y|GRAPHITE|BLUE|NAVY|PURPLE|VIOLET|PINK|GREEN|MINT|RED|ORANGE|YELLOW|CREAM|BEIGE|LAVENDER|TITANIUM|ULTRAMARINE|SAGE|TEAL|STARLIGHT|MIDNIGHT|NATURAL|DESERT|COBALT|BRONZE|SHADOW|DEEP|SKY|SPACE|CLOUD|COSMIC|MIST|ICY|JET|LIGHT|AWESOME|PHANTOM|ROSE|CORAL|ICE|PEACH|LIME|IVORY|KHAKI|BROWN|BURGUNDY|WINE|INDIGO|LILAC|CHARCOAL|CHAMPAGNE|COPPER|OLIVE|LEMON|MOONLIGHT|PACIFIC|SIERRA|ALPINE|CRAFTED|SAND(?:STONE)?|MYSTIC|AURA|PRISM|ONYX|MARBLE|AMBER|JADE|SAPPHIRE';
// 붙여 쓴 모델명 뒤에 더 붙는 것: 용량과 영어 색(어느 쪽이 먼저든). 용량 뒤의 색 줄임말(OR · CV)은 사람마다 달라서 어떤 글자든 봐요
const TAIL = `(?:${CAP}?(?:GB|G)?(?:${TINT}|(?:${HUES})+)?|(?:${TINT}|(?:${HUES})+)${CAP}(?:GB|G)?|${CAP}(?:GB|G)?(?!(?:SKT?|KT|LGU?)$)[A-Z]{1,5})$`;
// 붙여 쓰면 일련번호처럼 보이는 모델명(UIP17PR256 · 17PROMAX256 · S26ULTRA256 · ZFOLD7256G · SMS948NK256)과 색 · 용량(BLACK256GB). 이 모양은 번호로 세지 않아요.
const MODEL_LIKE = [
  `^[A-Z]{0,2}IP(?:HONE)?\\d{1,2}(?:E|SE|P|PL|PLUS|PR|PRO|PM|PRM|PROMAX|MAX|MI|MINI|A|AIR)?${TAIL}`,
  `^1\\d(?:E|P|PL|PLUS|PR|PRO|PM|PRM|PROMAX|MAX|MINI|AIR)?${TAIL}`,
  `^(?:[SAFM]\\d{2}(?:ULTRA|PLUS|EDGE|FE|U|P)?|\\d{2}(?:ULTRA|PLUS|EDGE|FE)|Z?(?:FOLD|FLIP)\\d(?:FE)?|(?:NOTE|TAB[SAE]?)\\d{1,2}(?:ULTRA|PLUS|LITE|FE|U|P)?)${TAIL}`,
  `^(?:PRO|PROMAX|MAX|PLUS|ULTRA|MINI|AIR|EDGE|FOLD|FLIP)?${CAP}(?:GB|G)?(?:${TINT}|(?:${HUES})+)?$`,
  `^(?:${HUES})+${CAP}(?:GB|G)?$`,
  `^[AKSU]?[SAFMZ]\\d{3}(?:(?:N[A-Z]{0,2}|[A-Z])${TAIL}|N[A-Z]{3,5}KOO$)`,
  `^SM[A-Z]\\d{3}[A-Z]{0,10}(?:5G)?(?:${CAP}(?:GB|G)?)?(?:${TINT})?$`,
  '^(?:GALAXY|IPHONE|IPAD|APPLEWATCH|WATCH|BUDS|AIRPODS?|PIXEL|REDMI|XIAOMI|POCO|MOTO|NOTHING|XCOVER)[A-Z0-9]*$',
].map((r) => new RegExp(r));
const modelLike = (v) => v.length < 40 && !DIGITS.test(v) && MODEL_LIKE.some((r) => r.test(v));

const CARRIER = new Map([
  ...['SKT', 'SK', 'SK텔레콤', 'SKTELECOM', '에스케이', '에스케이티'].map((k) => [k, 'SKT']),
  ...['KT', '케이티', '올레'].map((k) => [k, 'KT']),
  ...['LGU+', 'LGU', 'LG', 'LGT', 'U+', 'LGUPLUS', 'UPLUS', 'LG유플러스', 'LGU플러스', 'LG플러스', '유플러스', '유플', '엘지', '엘지유플러스', '엘지유플'].map((k) => [k, 'LG U+']),
  ...['자급제', '자급', '자급제폰', '언락', '언락폰', '공기계'].map((k) => [k, '자급제']),
]);

/** 통신사 글 → 설정의 처음 이름(SKT · KT · LG U+ · 자급제), 모르면 null. */
export function carrierOf(s) {
  return CARRIER.get(squeeze(s)) ?? null;
}
// 말투가 붙은 통신사: KT향 · SKT용 · LG건
const carrierSaid = (w) => carrierOf(w) || (/[가-힣]$/.test(w) ? carrierOf(w.replace(/(?:향|용|건|꺼|거|것|쪽|발|전용|물건|물량|개통)?(?:입니다|이에요|예요|이요|으로|로|은|는|요|임)?$/, '')) : null);

// 이름에도 비고에도 안 남기는 말(이름표 · 상태 · 세는 말 · 인사)
const DROP = new Set(['정상', '양품', '새상품', '새제품', '새것', '새거', '신품', '미개봉', '미개통', '미판매', '미개봉새상품', '입고', '재고', '완료', '확인', '대', '개', '원', '및', '총', '합계', '수량', '물건', '물량', '둘다', '모두', '전부', '각', '각각',
  'NO', 'SERIAL', 'SERIALNO', 'SERIALNUMBER', 'SN', '시리얼', '시리얼번호', '일련번호', '번호', '기기번호', '단말기번호', '단말번호', '기기일련번호', '단말기일련번호', '제조번호', '제품번호', '고유번호', '식별번호',
  '모델', '모델명', '기종', '기종명', '단말기', '단말기명', '기기명', '상품명', '품명', '제품명', '색상', '색', '컬러', 'COLOR', 'COLOUR', '용량', '통신사', 'MODEL',
  '휴대폰', '핸드폰', '스마트폰', '폰', '오늘', '금일', '이상', '총수량', '입고요', '입고분', '입고합니다', '입고했습니다', '입고했어요', '입니다', '이에요', '예요', '입고분입니다', '부탁드립니다', '부탁드려요', '부탁해요', '부탁합니다', '감사합니다', '감사해요', '안녕하세요', '네', '넵', '넹', '요',
  '보냅니다', '보냈습니다', '보냈어요', '보내요', '보내드립니다', '보내드려요', '들어왔습니다', '들어왔어요', '왔습니다', '왔어요', '도착', '도착했습니다', '도착했어요', '물건입니다', '물량입니다', '건입니다',
  'IMEI', 'IMEI1', 'IMEI2', 'IMEIMEID', 'IMEISV', 'MEID', 'EID', 'EAN', 'UPC', '바코드', '상품바코드']);

// 샤오미 · 레드미노트에도 14프로 · 15프로가 있어요
const APPLISH = /(?:^|[^A-Z])(?!FLIP)[A-Z]{0,2}IP(?:HONE|AD)?\s?\d|IPHONE|IPAD|APPLE|아이폰|애플|아이패드|(?:^|[^\dA-Z])(?<!(?:샤오미|레드미|홍미|포코|모토|픽셀|낫싱|노트|갤럭시|XIAOMI|REDMI|POCO|MOTO|PIXEL|NOTHING|NOTE|GALAXY).{0,20})1[1-9][\s-]?(?:프로|프맥|플러스|맥스|에어|미니|PRO|PLUS|MAX|AIR|MINI|PM|PR|PL|E(?![A-Z]))/i;
const SAMSUNGISH = /(?:^|[^A-Z])SM-?[A-Z]\d|(?:^|[^A-Z0-9])(?:[A-Z]{0,2}-?[SAZFMXG]\d{2,3}(?=[A-Z가-힣\s+]|$))|GALAXY|SAMSUNG|FOLD|FLIP|갤럭시|삼성|버즈|워치|갤탭|갤\s?[SAZ]?\s?\d|울트라(?!마린)|폴드|플립|[폴플]\d|퀀텀|점프|와이드|버디/i;

// 낱말의 갈래: 색 → C, 용량·짧은 숫자·한 글자 계열(S · Z) → D, 모델 이름의 한 부분 → M, 숫자 섞인 모르는 말 → W, 나머지 → O.
// 한글은 낱말이 통째로 모델 · 색 말일 때만이에요('골드번호' · '블루투스' · '프로모션' · '가상플러스'는 모르는 말이에요)
const COLOURS = '울트라마린|실버|블랙|화이트|골드|그레이|그래파이트|그라파이트|블루|네이비|퍼플|바이올렛|핑크|그린|민트|레드(?!미)|오렌지|옐로우?|크림|베이지|라벤더|티타늄|티타니움|내추럴|데저트|코발트|미드나이트|미드나잇|스타라이트|세이지|라임|브론즈|코랄|아이보리|카키|브라운|버건디|섀도우|쉐도우|문라이트|인디고|딥|틸|로즈|스카이|스페이스|클라우드|코스믹|미스트|아이시|아이스|제트|라이트|어썸|팬텀|퍼시픽|시에라|알파인|크래프티드|샌드(?:스톤)?|피치|와인|차콜|샴페인|코퍼|카퍼|라일락|올리브|레몬|미스틱|아우라|프리즘|글로우|오닉스|마블|앰버|제이드|사파이어|(?:하늘|검정|검은|흰|회|은|금|파란|노란|빨간|보라|분홍|초록|연두|주황|남)색|검정|파랑|노랑|빨강|보라|분홍|초록|연두|주황';
const COLOUR_EN = new RegExp(`^(?:(?:${HUES})[-_]?)+$|^(?:${TINT})$`, 'i');
const HUE_CAP = new RegExp(`^(?:((?:${HUES})+|${TINT})(${CAP}(?:GB|G)?)|(${CAP}(?:GB|G)?)((?:${HUES})+|${TINT}))$`, 'i'); // BLACK256GB · 256GBK
const SIZE = /^(?:\d{1,4}(?:GB?|기가)?|[12](?:TB?|테라))$/i;
const CAPACITY = /^(?:(?:32|64|128|256|512|1024)(?:GB?|기가)?|[12](?:TB?|테라))$/i;
const SIZED = /(?<!\d)(?:32|64|128|256|512|1024|[12](?:T|테라))(?!\d)/i; // 이름 어딘가에 용량이 있는지(UIP17PR-256)
const MODELS = '아이폰|아이패드|애플워치|애플|에어팟|갤럭시|갤탭|갤|삼성|폴드|플립|폴더폰|울트라|플러스|프로맥스|프로|프맥|맥스|에어|미니|엣지|노트|버즈|워치|패드|탭|퀀텀|점프|와이드|버디|스타일|레드미|홍미|샤오미|포코|모토로라|모토|픽셀|낫싱|키즈폰|키즈|[폴플](?=\\d)|(?<=\\d)(?:울|플|맥|프)';
const MODEL_EN = /^(?:(?:128|256|512)-)?(?:[A-Z]{0,2}IP(?:HONE|AD)?[-_]?\d.*|SM[-_]?[A-Z]\d.*|[SAZFMXG]\d{2,3}(?:(?:ULTRA|PLUS|EDGE|FE|U|P|N[A-Z]{0,8})?(?:[-_].*)?|\+(?:-.*)?)|IPHONE|IPAD|APPLE|GALAXY|SAMSUNG|PRO|PROMAX|MAX|PLUS|ULTRA|MINI|AIR|EDGE|Z?FOLD\d?|Z?FLIP\d?|NOTE\d{0,2}|BUDS\d?|WATCH\d?|REDMI|XIAOMI|PIXEL\d*|MOTO|(?:SE\d?|FE)(?:-(?:128|256|512))?|1\d(?:[PE](?:-(?:128|256|512))?|-(?:E|PL|PLUS|PR|PRO|PM|PRM|PRO-?MAX|MAX|MINI|AIR)(?:-.*)?)|(?:1[1-9]|2[5-9])-?(?:128|256|512)|(?:1[3-9]|2[3-9])\+)$/i;
const BIT = new RegExp(`(${COLOURS})|(${MODELS})|(\\d{1,4}(?:기가|테라)|[A-Za-z0-9+]+)|([-_./]+)`, 'y');
// 끝에 붙은 말투: 실버입니다 · 블랙색 · 256만
const ENDING = /^(?:색상?)?(?:입니다|이에요|예요|이요|이고요?|임|요|은|는|이|가|을|를|도|만|이?랑|하고|와|과|으?로)?$/;

// 앞말을 붙여 쓴 색(메탈릭실버 · 다크블루). 앞말이 한 글자면 사람 이름(김그린)일 수 있어요
const HUE_END = /^[가-힣]{2,5}(?:실버|블랙|화이트|골드|그레이|블루|네이비|퍼플|바이올렛|핑크|그린|레드|오렌지|옐로우?|브론즈)$/;

/** 영어 · 숫자 낱말의 갈래. */
function classOf(word, names) {
  if (names.has(squeeze(word))) return 'M';
  if (SIZE.test(word) || /^[SZAFMX]$/i.test(word)) return 'D'; // 'Z Flip7'의 Z도 이름의 한 조각
  if (modelLike(word.toUpperCase()) || MODEL_EN.test(word)) return 'M';
  if (COLOUR_EN.test(word)) return 'C';
  return /[A-Z][-_]?\d|\d[A-Z]{2}/i.test(word) ? 'W' : 'O';
}

// 낱말 전체가 모델이름인 것(트라이폴드 · 신비키즈폰 · LG폴더2 · 갤럭시핏3 · 낫싱폰3)
const PHONE_NAME = /(?:폴드|플립|키즈폰|(?:스타일|갤럭시|LG)폴더|스타일폰)\d{0,2}$|폴더\d$|^(?:폴드|플립)(?:스페셜|칠|육)$|^(?:갤럭시|갤)(?:링|핏)\d{0,2}$|^(?:갤럭시|갤|낫싱|샤오미|레드미|홍미|포코|모토)[가-힣A-Z]{1,6}\d{1,2}$/i;
// 모델 말에 붙여 쓰는 말투 · 폰이 아닌 것(17프로케이스 · S26단가)
const HABIT = /^(?:건|용|꺼|거|것|짜리|폰|쪽)(?:입니다|이에요|예요|이요|요)?$/;
const NOT_PHONE = /케이스|필름|충전기|(?<!엑스)커버|이어폰|사은품|악세|액세서리|스트랩|키링|거치대|어댑터|케이블|젠더|단가|시세|가격|정책|요금|고객|손님|문의/;
const ALL_KNOWN = new RegExp(`^(?:${COLOURS}|${MODELS})+(?:색상?)?$`);

/** 모델 말에 붙여 쓴 모르는 말(S26일반의 '일반') → 조각들. 통신사 · 상태 · 말투는 이름이 아니에요. 폰을 적은 말이 아니면 null.
 *  `sure`: 제 세대가 있는 모델 뒤인지. 아니면(17중고 · 에어자급제) 아는 말일 때만이에요. */
function tailOf(text, sure) {
  const carrier = carrierSaid(text);
  if (carrier) return [{ k: 'carrier', carrier }];
  if ((DROP.has(text) && (sure || text.length > 1)) || (sure && HABIT.test(text)) || /^불량/.test(text)) return [];
  if (ASK.test(text)) return [{ k: 'ask', text }];
  if (STATE.test(text)) return [{ k: 'name', text, c: 'N', state: true }];
  return sure && !NOT_PHONE.test(text) ? [{ k: 'name', text, c: 'M' }] : null;
}

// 숫자로 적은 날짜 · 시각 · 층 · 차수(23일 · 12월분 · 26년형)와, 자리 · 상자 · 때에 매긴 번호(창고2 · 가상매장12 · 오전11). 처음 보는 모델이 아니라 비고예요
const COUNTED = new RegExp('^\\d{1,2}(?:(?:년[도형식산]?|월[분말초중달자호]?|일[자분차날]?|시|차[분수]?|주차?|회차?)(?:입고|출고|도착|발송|개통|판매)?|개월분?|시[간경쯤반]|분|초|층|호[실기점차]?|번[째대방칸]?|기수?|칸|단|열|줄|행|구역|상자|박스|세트|묶음|팩|매장|창고|반|조|팀|급|도|점|명|건|장|통|부)$'
  + '|^[가-힣]{0,4}(?:창고|매장|지점|본점|호점|진열[대장]?|상자|박스|선반|구역|서랍|테이블|책상|금고|층|칸|라인|자리|위치|팔레트|팔렛|묶음|봉투|가방|바구니|회차|차수|순번|오전|오후|저녁|재고|수량|입고|출고|반품|회수|주문|예약)\\d{1,3}$');

/** 낱말 → 갈래마다의 조각들(`S26울트라256블랙` → S26 · 울트라 · 256 · 블랙). 이어 붙이면 적힌 그대로예요. 모르는 말이 섞였으면 통째로 하나. */
function bitsOf(word, names) {
  if (!HANGUL.test(word) || names.has(squeeze(word))) {
    const two = names.has(squeeze(word)) ? null : word.match(HUE_CAP);
    return two ? two.slice(1).filter(Boolean).map((text, at) => ({ k: 'name', text, c: /^\d/.test(text) ? 'D' : 'C', of: word, at, pre: '' })) : [{ k: 'name', text: word, c: classOf(word, names) }];
  }
  const bits = [];
  let at = 0, pre = '', n = 0;
  while (at < word.length) {
    BIT.lastIndex = at;
    const m = BIT.exec(word);
    if (!m) {
      const run = (word.slice(at).match(/^[가-힣]+/) || [''])[0];
      const sure = grown(bits), lone = bits.length === 1 && (AGE.test(bits[0].text) || bits[0].text === '에어'); // 17자급제 · 에어자급제
      if (!run || run.length > 12 || ENDING.test(word.slice(at)) || !(sure || lone) || PHONE_NAME.test(word)) break;
      // S26일반블랙의 블랙은 색이에요
      const ends = [...run].map((c, i) => i + 1).filter((i) => i === run.length || ALL_KNOWN.test(run.slice(i))), k = ends.find((i) => carrierSaid(run.slice(0, i))) || ends[0];
      const tail = tailOf(run.slice(0, k), sure || (AGE.test(bits[0].text) && HABIT.test(run.slice(0, k))));
      if (!tail) break;
      for (const t of tail) bits.push(t.c === 'M' ? { ...t, of: word, at: n, pre } : t);
      at += k; n += 1; pre = '';
      continue;
    }
    const text = m[3] ? m[3].replace(/(?<=\d(?:GB?)?)(?:SKT?|KT|LGU?\+?)$/i, '') : m[0]; // 폴드7SKT
    at += text.length;
    if (m[4]) { pre = m[4]; continue; }
    const carrier = m[3] && bits.length ? carrierOf(text) : null; // S26울트라SKT
    bits.push(carrier ? { k: 'carrier', carrier } : { k: 'name', text, c: m[1] ? 'C' : m[2] ? 'M' : classOf(text, names), of: word, at: n, pre });
    n += 1; pre = '';
  }
  const odd = bits.filter((x) => x.c === 'O' || x.c === 'W');
  if (bits.length && ENDING.test(word.slice(at)) && (!odd.length || bits.some((x) => x.c === 'M'))) {
    for (const x of odd) x.c = 'M'; // 갤럭시XCover7: 모델 말에 붙여 쓴 영어
    return bits;
  }
  // 아이펀17 · 홍미14처럼 숫자로 끝나는 모르는 말은 처음 보는 모델일 수 있어요
  const novel = HUE_END.test(word) && !hueless(word);
  return [{ k: 'name', text: word, c: PHONE_NAME.test(word) ? 'M' : COUNTED.test(word) ? 'N' : /^[가-힣]{2,6}\d{1,2}$|^\d{2}[가-힣]{1,3}$/.test(word) ? 'W' : novel ? 'C' : 'O' }];
}

// 같은 낱말 · 칸이 줄마다 되풀이돼서 한 번 읽은 것은 기억해 둬요. 아는 모델명(names)이 다르면 답도 달라서 names마다 따로예요
const MEMO = new WeakMap();
function once(names, kind, key, make) {
  let kinds = MEMO.get(names);
  if (!kinds) MEMO.set(names, kinds = {});
  const memo = kinds[kind] || (kinds[kind] = new Map());
  let v = memo.get(key);
  if (v === undefined) { v = make(); if (memo.size < 3000 && key.length < 60) memo.set(key, v); }
  return v;
}

/** 갤럭시 바코드의 끝 검사 글자가 빈칸이라 잘려 나간 것(글자 셋이나 SM… · CT85M + 숫자 일곱)이면 원래 원문, 아니면 null. 그대로 두면 아이폰 번호 모양이에요. */
function cutBlank(u) {
  return /^(?:[A-Z]{3}|SM[A-Z0-9]{3,10}|C[A-Z][A-Z0-9]{2}M)\d{7}$/.test(u) && numberOfRaw(`${u} `) ? `${u} ` : null;
}

/** 아이폰 모델의 번호인데 `cutBlank`가 갤럭시 원문으로 본 것(GEN1234567)을 아이폰 번호로 되돌려요. */
const asApple = (u) => (/^[A-Z]{3}\d{7} $/.test(u.raw || '') ? { ...u, brand: 'apple', number: u.raw.trim(), raw: null, format: null, code: null } : u);

const unitOf = (hit, raw, format) => ({ k: 'unit', ...hit, raw, format, code: raw ? codeOfRaw(raw) : null });

/** 바코드 원문이면 번호, 아니면 null. */
function rawUnit(v) {
  for (const format of ['DATA_MATRIX', 'CODE_128']) {
    const hit = numberOfRaw(v, format);
    if (hit) return unitOf(hit, v, format);
  }
  return null;
}

// 상품 바코드로 볼 앞자리: 국내(880) · 애플(019 · 0885 · 0888) · 중국(69). 아무 13자리나 검사 숫자가 우연히 맞을 수 있어요(열에 하나)
const shopCode = (v) => { const s = eanOf(v); return s && /^(?:880|019|088[58]|69)/.test(s) ? s : null; };

// 용량으로 끝나는 열 글자는 모르는 모델명(OPPOX8P256)일 수 있어서 물어요
const capEnd = (v) => /(?:128|256|512)(?:GB|G)?$/.test(v);

/** 번호에 붙인 웃음 글자를 떼요(1234567ㅋㅋ · ㅇ1234567). */
const calmOf = (w) => w.replace(/[ㅋㅎㅠㅜㅇㄷ]+$/, '').replace(/^[ㅇㅁ]+(?=[A-Za-z0-9])/, '');

/** 낱말 하나 → `{k, …}`. k: unit(번호) · ean · zero(다섯·여섯 자리) · short(자릿수가 안 맞는 번호 같은 것) · skip(버릴 것) · name. */
function wordOf(word, names, alone) {
  const calm = calmOf(word);
  // 웃음 글자를 떼고도 낱자가 남아야 한글 자판으로 친 글이에요. 번호의 맨 끝 글쇠 하나일 수도 있어서(…9ㅎ) 그때만 더 봐요
  const typed = HAS_JAMO.test(calm) || (word.length - calm.length === 1 && /^[A-Za-z0-9]{9}$/.test(calm)) ? unHangul(word) : calm;
  const full = typed.toUpperCase();
  let u = full.replace(/^[-:.]+|[-:.]+$/g, '').replace(/^(\d+)\.0+$/, '$1');
  // 모델명이 먼저예요: S26ULTRA256은 'S + 열 글자' 바코드 원문 모양이기도 해요
  if (names.has(squeeze(u)) || modelLike(u)) return { k: 'name', text: calm };
  for (const v of [cutBlank(u), full, u]) {
    const hit = v && rawUnit(v);
    if (hit) return hit.brand === 'apple' && capEnd(hit.number) ? { ...hit, doubt: ['ask'] } : hit;
  }
  u = u.replace(/[+$/%]+$/, '');
  if (DIGITS.test(u)) {
    if (/^(?:1[1-9]|2[5-9])(?:128|256|512)$/.test(u)) return { k: 'name', text: calm }; // 17256: 세대와 용량을 붙여 쓴 것
    const gtin = u.length === 13 || (alone && u.length === 12) ? shopCode(u) : null;
    if (gtin) return { k: 'ean', gtin };
    if (u.length === 7) return unitOf({ brand: 'samsung', number: u }, null, null);
    if (u.length === 5 || u.length === 6) return { k: 'zero', digits: u };
    if (u.length === 8 || u.length === 9) return { k: 'short', brand: 'samsung', text: u };
    return u.length > 9 ? { k: 'skip' } : { k: 'name', text: calm };
  }
  // 소문자 뒤에 큰 글자가 오는 말(MagSafe15W)은 번호를 옮겨 적은 것이 아니에요
  if (/^[A-Z0-9]+$/.test(u) && !/[a-z][A-Z]/.test(word)) {
    if (mixed(u)) {
      if (u.length === 10) return { ...unitOf({ brand: 'apple', number: u }, null, null), ...(capEnd(u) && { doubt: ['ask'] }) };
      const digits = u.replace(/\D/g, '').length;
      if (u.length === 7 && digits > 4) return { k: 'short', brand: 'samsung', text: calm };
      if (u.length >= 8 && u.length <= 13 && digits >= 2 && u.length - digits >= 2) return { k: 'short', brand: 'apple', text: calm };
    } else if (/^[A-Z]{10}$/.test(word) && !COLOUR_EN.test(word)) return { k: 'short', brand: 'apple', text: word, shy: true };
  }
  if (/^\d{2,5}-\d{2,5}$/.test(u) && u.length === 8) return { k: 'short', brand: 'samsung', text: calm };
  if (/^\d(?:\.\d+)?E\+\d+$/.test(u)) return /E\+0?[56]$/.test(u) ? { k: 'short', brand: 'samsung', text: calm } : { k: 'skip' };
  if (/^SM[A-Z0-9]{3,10}\d{7}[A-Z0-9]?$/.test(u)) return { k: 'short', brand: 'samsung', text: calm }; // 끝 검사 글자가 어긋났거나 빠진 바코드. 모델 줄이 아니에요
  return { k: 'name', text: calm };
}

const GLUE = `SKT|SK|KT|LGU\\+?|LG|U\\+|${TINT}`;
const GLUED = new RegExp(`^(${GLUE}|SN|NO|SERIAL)(\\d{7}|20[2-4]\\d[01]\\d[0-3]\\d)$|^(\\d{7})(${GLUE})$`, 'i');
const SAID_CARRIER = /^(SKT|SK|KT|LGU\+?|LG|유플러스|자급제?)[-_]?(?=[\d가-힣])/i;

const RANGE = /^\d{7}~\d{7}$/;

/** 말이나 기호에 붙어 있는 번호를 떼요: "실버GPTEST0001" · "UIP17PR-256-실버-GPTEST0001" · "1-1234567" · "1234567SKT" · "1234567블랙7654321화이트". */
function unglue(w, names) {
  const s = carrierOf(w) || PHONE_NAME.test(w) ? null : w.match(SAID_CARRIER);
  if (s) {
    // KT17프로 · SKT2대 · SKT블랙
    const after = w.slice(s[0].length);
    if (/^\d{1,3}대/.test(after) || (HANGUL.test(after) && bitsOf(after, names).every((x) => x.c !== 'O' && x.c !== 'W'))) return [s[1], after];
  }
  const m = w.length < 40 && !modelLike(w.toUpperCase()) && w.match(/^([A-Z0-9][A-Z0-9-]*?)-?(SKT|SK|KT|LGU\+?|LG)$/i); // S26SKT · 17PRO-KT
  if (m && (AGE.test(m[1]) || MODEL_EN.test(m[1]) || modelLike(m[1].toUpperCase()))) return [m[1], m[2]];
  if (w.length < 8 || w.length > 200 || RANGE.test(w)) return [w];
  const g = w.match(GLUED);
  if (g) return g[3] ? [g[3], g[4]] : g[2].length === 7 ? [g[1], g[2]] : [g[1]];
  const n = w.match(/^(?:SN|SERIAL)([A-Z0-9]{10})$/i);
  if (n && wordOf(n[1], names).k === 'unit') return [n[1]];
  if (wordOf(w, names).k !== 'name') return [w];
  if (w.includes('\u3163')) return w.split('\u3163').flatMap((p) => (p ? unglue(p, names) : []));
  if (/[A-Za-z0-9]{7}[ㅋㅎㅠㅜㅇㄷ]{2,}[A-Za-z0-9]{7}/.test(w)) return w.split(/[ㅋㅎㅠㅜㅇㄷ]{2,}/).flatMap((p) => unglue(p, names));
  if (HAS_JAMO.test(calmOf(w))) return [w];
  const runs = [...w.matchAll(/[A-Za-z0-9]+/g)];
  const isUnit = (p) => /^(?:[A-Za-z0-9]{10}|\d{7})$/.test(p) && wordOf(p, names).k === 'unit';
  // 곁에 붙은 것이 말 · 모델 · 용량 · 차례 숫자 · 요즘 날짜 · 다른 번호일 때만 떼요. 계좌 · 전화의 한 토막은 그대로 둬요
  const free = (y, gap) => !y || HANGUL.test(gap) || /[A-Za-z]/.test(y[0]) || /^(?:[1-9]\d?|32|64|128|256|512|1024)$/.test(y[0]) || SHORT_DATE.test(y[0]) || isUnit(y[0]);
  const out = [];
  let from = 0;
  runs.forEach((x, i) => {
    const y = runs[i - 1], z = runs[i + 1], end = x.index + x[0].length;
    const before = w.slice(y ? y.index + y[0].length : 0, x.index), after = w.slice(end, z ? z.index : w.length);
    const cut = isUnit(x[0]) ? free(y, before) && free(z, after)
      : (HANGUL.test(before.slice(-1)) || HANGUL.test(after[0] || '')) && /\d{5}|\d[A-Za-z0-9]*[A-Za-z]/.test(x[0]) && ['short', 'zero'].includes(wordOf(x[0], names).k);
    if (!cut) return;
    out.push(w.slice(from, x.index), x[0]);
    from = end;
  });
  return out.length ? [...out, w.slice(from)].map((p) => p.replace(/^[-_.:+&]+|[-_.:+&]+$/g, '')).filter(Boolean) : [w];
}

// ───────── 줄 하나 ─────────

const AIM = /^\][A-Za-zㄱ-ㅎ]\d(?=.)/; // 찍개가 앞에 붙이는 바코드 종류(]C1 · ]d1, 한글 자판이면 ]ㅊ1). 사람은 줄을 ]로 시작하지 않아요
// 대화를 복사한 글의 머리(보낸 사람 · 날짜 · 시각). 카톡 PC · 폰 · 텔레그램마다, 판마다 차례와 기호가 달라요
const CLOCK = '(?:(?:오전|오후|AM|PM)\\s?)?\\d{1,2}:\\d{2}(?::\\d{2})?(?:\\s?[AP]M)?';
const MONTH = '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]{0,6}\\.?', EN_DAY = `(?:${MONTH}\\s\\d{1,2}|\\d{1,2}\\s${MONTH}),?\\s20\\d{2}(?:,|\\sat)?\\s`; // December 23, 2026 at · 23 Dec 2026 at
const CHAT_DAY = `(?:${EN_DAY}|(?:(?:20)?\\d{2}\\s?[년.\\-/]\\s?\\d{1,2}\\s?[월.\\-/]\\s?\\d{1,2}|\\d{1,2}[./-]\\d{1,2}[./-]20\\d{2})\\s?[일.]?\\s?(?:\\(?[월화수목금토일](?:요일)?\\)?)?,?\\s?)`;
// 앞의 숫자가 클수록 머리가 아닌 글일 수 있어서 이름 자리를 더 따져요(isNick). 4부터는 이름과 시각만 한 줄이라, 다른 모양의 머리가 있는 대화에서는 안
// 봐요(도착 예정 오후 3:12)
const CHAT_HEADS = [
  [0, `\\[([^\\n]{1,60}?)\\]\\s?\\[(?:${CHAT_DAY})?${CLOCK}\\]`], // [이름] [오후 3:12] 글
  [1, `(?=\\d{4}\\s?[년.]|${EN_DAY})${CHAT_DAY}${CLOCK}\\s?,\\s?([^:\\n]{1,60}?)\\s:`], // 2026. 12. 23. 오후 3:12, 이름 : 글
  [1, `([^\\t\\n]{1,60}?),\\s\\[(?:${CHAT_DAY}|\\d[\\d.\\-/ ]{5,12}\\s)${CLOCK}\\](?:\\s?:(?=\\s|$))?`], // 이름, [2026. 12. 23. 오후 3:12] ↵ 글
  [2, `(?:\\[${CHAT_DAY}${CLOCK}\\]|${CHAT_DAY}${CLOCK}\\s?,)\\s?([^:\\t\\n]{1,60}?)(?:\\s:|:(?=\\s|$))`], // [2026. 12. 23. 오후 3:12] 이름: 글
  [2, `([^:\\t\\n]{1,60}?)\\s?,\\s?${CHAT_DAY}${CLOCK}\\s?:(?=\\s|$)`], // 이름, 2026. 12. 23. 오후 3:12 : 글
  [3, `(?:\\[${CLOCK}\\]|${CLOCK}\\s?,)\\s?([^:\\t\\n]{1,60}?)(?:\\s:|:(?=\\s|$))`], // [오후 3:12] 이름 : 글
  [3, `([^:\\t\\n]{1,60}?)(?:\\s?,\\s?|\\s)\\[(?:${CHAT_DAY})?${CLOCK}\\](?:\\s?:(?=\\s|$))?`], // 이름 [오후 3:12] 글
  [3, `${CHAT_DAY}${CLOCK},"([^"\\n]{1,60})",`], // 맥 카톡의 저장본: 2026-12-23 15:12:05,"이름","글"
  [3, `(?:${CHAT_DAY})?${CLOCK}\\t([^:\\t\\n]{1,60})\\t`, true], // 라인의 저장본(맥 카톡을 엑셀로 열어도 이래요): 15:12⇥이름⇥글. 대화인 줄 알 때만 봐요(isSaved)
  [4, `([^:\\t\\n]{1,60}?)\\s?,\\s?${CHAT_DAY}${CLOCK}$`], // 이름, 2026. 12. 23. 오후 3:12 ↵ 글
  [5, '([^\\t\\n]{1,60}?)\\s(?:오전|오후)\\s?\\d{1,2}:\\d{2}$'], // 이름 오후 3:12 ↵ 글(폰에서 복사하면 이래요)
].map(([level, r, tab]) => [level, new RegExp(`^${r}\\s?`, 'i'), tab]);
const SAVED = new RegExp(`^(?:${CHAT_DAY})?${CLOCK}\\t([^:\\t\\n]{1,60})\\t([^\\n]*)`, 'i'), SAVED_TOP = /^(?:\[LINE\]\s|Date\tUser\tMessage\s*$)/im;
// 저장본은 여러 줄짜리 말을 따옴표로 싸요(15:12⇥이름⇥"글 ↵ 글")
const WRAPPED = new RegExp(`^(${CHAT_DAY}${CLOCK},"[^"\\n]{1,60}",|(?:${CHAT_DAY})?${CLOCK}\\t[^\\t\\n]{1,60}\\t)"((?:[^"]|"")*)"(?=\\n|$)`, 'gim');
// 손님 글에서는 틀림없는 머리만 떼요: 그 밖의 모양은 손님 칸의 이름표([오후 3:12] 연락처: …)일 수 있어요
const CUST_HEADS = CHAT_HEADS.filter(([level]) => level < 2 || level > 4).map(([, r]) => r);
// 카톡이 끼워 넣는 알림(과 저장본의 칸 이름)과 대화 제목. 누가 한 말이 아니에요
const CHAT_NOTICE = /[^\s]님(?:이|을|께서) (?:.{1,120}님을 )?(?:들어왔|나갔|초대했|내보냈)습니다|^Date([,\t])User\1Message\s*$/i, CHAT_TITLE = /님과 카카오톡 대화\s*$|KakaoTalk Chats?(?:\s|$)|^\[LINE\]\s/;
// 폰에서 저장한 대화는 알림에도 날짜가 붙어요(2026. 12. 23. 오후 3:11, 이가상님이 들어왔습니다). 누가 한 말이면 이름 뒤에 콜론이 있어요
const CHAT_STAMP = new RegExp(`^(?=\\d{4}\\s?[년.]|${EN_DAY})${CHAT_DAY}${CLOCK}\\s?,\\s?`, 'i');
const isNotice = (l) => { const rest = l.replace(CHAT_STAMP, ''); return (rest === l ? CHAT_NOTICE.test(l) : !rest.includes(':')) && !/\d{4}/.test(rest); };
const OUR_HEAD = /^굳폰 재고 (\d+)대(?:\s?\(|$)/;
const SAID = /(?:^|[\s([])(?:총|합계|이상|전체|모두|입고)\s?(\d{1,3})\s?대/;
const OUR_SUM = '모델별 대수';
const OUR_MARK = /\((?:직접 넣음|고침(?:, 읽힌 번호 [^)]{0,40})?|고쳐 넣음[^)]{0,60})\)/g;
// 사이에 낀 말은 택배 회사이거나 '번호'라고 적었을 때만이에요(택배 김가상 010…의 전화는 운송장이 아니에요)
const TRACKING = /(?:운송장|송장|택배)\s?(?:번호\s?(?:은|는)?\s?(?:[가-힣A-Za-z]{2,8}\s){0,2}|(?:은|는)?\s?(?:(?:CJ|대한통운|한진|롯데|로젠|우체국|경동|대신|일양|쿠팡|천일|합동|건영|CU|GS)[가-힣A-Za-z\d]{0,6}\s)?)[:.]?\s?(?!01[016789]\d{7,8}(?!\d))(\d{4}[\s-]?\d{4}[\s-]?\d{2,4}(?!\d)|(?:(?!0)\d{3}|\d{5})[\s-]\d{4}[\s-]\d{4}(?!\d)|\d{9,14}(?!\d))(?!-\d| \d{4}(?![\d-]))/g;
// 송장번호와 번호 사이에 적은 받는 사람 이름. 빼고 봐요: 번호를 여럿 적었을 수 있어요
const SHIP_FOR = /((?:운?송장|택배)\s?번호\s?(?:은|는)?\s?)(?:[가-힣A-Za-z]{2,8}\s){1,2}(?=\d[\d -]{6,}\d)/g;
// 송장번호라고 적었는데 위의 모양이 아닌 것(12345678 · 1234-5678-9012-3456 · 12-3456-7890). 가운데가 두 자리면(3333-01-… · 2026-12-23) 계좌나 날짜예요
const SHIP_ODD = /(?:운?송장\s?(?:번호|NO\.?|넘버)?|(?:등기|택배|배송)\s?(?:번호|NO\.?|넘버))(?:은|는)?[\s:.]{0,6}(\d{2,6}(?:-\d{3,5}){0,4}-\d{1,12}|\d{4}(?: \d{4}){1,4}|\d{8,24})(?![\dA-Za-z]|-\d|\s?[원만])/gi;
// '송장번호'라고 적은 값이 운송장 모양이 아닌 것(국제 우편 EB123456789KR · 8901 · 1234/5678/9012). 뒤에서 다른 것의 번호로 빠져서(OTHER_NO), 여기서 못 읽었다고 말해요
const SHIP_ELSE = (() => {
  const no = '(?:번호|넘버|코드|NO\\.?)', is = '\\s?(?:은|는|이|가)?\\s?[:=.]?\\s?', odd = '(?<![A-Za-z])[A-Z]{2} ?\\d{3} ?\\d{3} ?\\d{3} ?[A-Z]{2}|\\d{2,6}(?:[/_.]\\d{2,6}){2,}|\\d(?: \\d){8,}';
  return new RegExp(`(?:(?:운?송장|등기|택배|배송)\\s?${no}(?:\\s?(?:뒷|뒤|끝)\\s?\\d?\\s?자리)?${is}(${odd}|(?=[A-Z0-9-]*\\d{4})[A-Z0-9][A-Z0-9-]{3,})|운?송장${is}(${odd}))(?![\\dA-Za-z])`, 'gi');
})();
const NOT_SHIP = /^(?:0(?![\d-]*(?:\d-?){12})|\d{6}-\d{7}$|1[568]\d\d[ -]\d{4}$|20[2-4]\d[01]\d[0-3]\d$)/; // 전화 · 주민번호 · 대표 번호 · 날짜
// 택배사 · 송장 말(m[1])이나 운송장 번호 모양. 이름 뒤에 다른 말이 붙으면(롯데카드 · 경동시장 · 대신증권) 택배사가 아니에요
const SHIP_WORD = '택배|화물|소포|등기|우편|대한통운|통운|로지스틱스?|로지스|글로벌|익스프레스|특송|편의점|반값|알뜰|끼리|GLS|CLS|LOGISTICS|LOGIS|EXPRESS|운?송장|번호|넘버|NO\\.?', SHIP_END = '입니다|이에요|예요|이고요?|으로|[로편은는이가임요]';
// '현금 대신 110-…'의 대신은 택배사가 아니라서, 앞에 다른 말이 있으면 대신택배 · 대신화물이라고 적은 것만요
const SHIP = new RegExp(`((?<![가-힣A-Za-z]|\\d(?=[A-Za-z]))(?:CJ|씨제이|대한통운|한진|로젠|롯데|우체국|경동|대신(?=\\s?(?:택배|화물|정기화물|통운))|(?<![가-힣A-Za-z] {0,3})대신|일양|합동|건영|천일|쿠팡|CU|씨유|GS(?:\\s?25)?|등기|소포|운?송장|[가-힣A-Za-z]{0,8}택배)(?:\\s?(?:${SHIP_WORD})){0,3}(?:${SHIP_END})?(?![가-힣A-Za-z]))`
  + '|(?<!\\d|\\d ?- ?|[+₩\\\\]|[A-Za-z](?<!CJ))(?:\\d{10,14}|(?!1[568]\\d\\d \\d{4}(?! \\d{4}(?!\\d)))\\d{3,5} \\d{4} \\d{2,6}|\\d{3,5}( ?- ?)\\d{3,5}\\2\\d{2,6}(?:\\2\\d{1,4})?)(?![\\dA-Za-z]|-\\d|\\s?[원만])', 'gi');
// 택배사와 번호 사이에 있어도 되는 말(로젠택배로 오늘 보냈습니다 123-… · 한진 2박스 1234-…). 사람 이름 같은 다른 말이 끼면 무엇의 번호인지 몰라요
const SHIP_TALK = new RegExp(`^(?:(?:총|모두|전체)?(?:\\d{0,3}|[한두세네])(?:박스|상자|건|개|대|BOX)?|(?:${SHIP_WORD}|발송|출고|출발|배송|접수|조회|완료|오늘|금일|방금|보냈|보냄|보냅|보내|보낸|부쳤|나갔|알려|안내|착불|선불|후불|신용)[가-힣]{0,5}|${SHIP_END})$`, 'i');
const isTalk = (text) => text.split(/[^\p{L}\p{N}]+/u).every((w) => SHIP_TALK.test(w));
// 바로 앞의 말이 이러면 다른 것의 번호예요(주문번호 12345678901234 / 로젠 …)
const SHIP_NOT = /(?:번호|계좌|통장|전화|문의|연락처|팩스|FAX|TEL|주문|고객센터)(?:은|는)?[^\p{L}\p{N}]*$/iu;
const POST = /^우체국(?:으로|[은는이가])?$/, PASSBOOK = /계좌|예금|통장|입금|송금|이체|은행|뱅크/;
// 못 읽었다고 말할 만큼 틀림없는 운송장 모양(123-4567-8901 · 1234 5678 9012 · 열에서 열세 자리). 다른 모양과 은행 말이 있는 줄의 것은 계좌일 때가 많아요
const SHIP_PLAIN = /^(?:\d{3,5}( ?- ?| )\d{4}\1\d{4}(?:\1\d{1,2})?|\d{10,13})$/, BANKISH = /은행|뱅크|금고|계좌|통장|예금|입금|송금|이체|신한|국민|농협|신협|수협|새마을|카뱅|토스|토뱅|케뱅|IBK|씨티|제일/i;
// 엑셀이 긴 숫자를 줄여 보여 준 것(1.23457E+11)
const SHRUNK = /(?<![\dA-Za-z.])\d(?:\.\d{1,14})?E\+\d{1,3}(?![\dA-Za-z])/gi, isShrunk = (s) => s.search(SHRUNK) >= 0;
const SHIP_HEAD = /^(?:(?:택배|배송)?(?:운?송장|등기|택배|배송)(?:번호|NO|넘버)|(?:택배|배송)?운?송장)$/, isShip = (cell) => SHIP_HEAD.test(squeeze(cell.replace(/\([^)]{0,30}\)/g, ''))); // 시트의 송장번호 칸

// 줄에서 먼저 지우는 것(이름에도 번호에도 들어가면 안 되는 것)
const PHONE = [/(?<![\dA-Za-z])(?:\+?82[-. ]?|0)(?:1[016789]|2|[3-6][1-5]|50\d?|70)[-. ]\d{3,4}[-. ]\d{4}(?!\d)/g, /(?<![\dA-Za-z])0(?:1[016789]\d{7,8}|2\d{7,8}|[3-7]\d{8,9})(?![\dA-Za-z])/g,
  // '25.12.02 7654321 · 12/02 7654321'의 02는 들어온 날이에요
  /(?<![\dA-Za-z])(?<!(?<!\d)(?:20)?\d{2}[./-])(?<!(?<!\d)(?:20)?\d{2} ?[./-] ?\d{1,2} ?[./-] ?)\(?0(?:2|[3-6][1-5])\)?[-. ]?\d{7,8}(?![\dA-Za-z])/g];
const DATES = [
  /(?<![\dA-Za-z])(?:20)?\d{2}\s?[-./년]\s?\d{1,2}\s?[-./월]\s?\d{1,2}\s?(?:일|\.)?(?:\s?\(?[월화수목금토일](?:요일)?\)?(?![가-힣]))?(?![\dA-Za-z])/g,
  /(?<![\dA-Za-z/])\d{1,2}\/\d{1,2}\/(?:20)?\d{2}(?![\dA-Za-z/])|(?<![\dA-Za-z])(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]{0,6}[-. ]\d{1,2}(?:[-., ]{1,2}(?:20)?\d{2})?(?![\dA-Za-z])/gi,
  /(?<!\d)\d{1,2}\s?월\s?\d{1,2}\s?일(?:\s?\(?[월화수목금토일](?:요일)?\)?(?![가-힣]))?/g,
  /(?<![\dA-Za-z/])\d{1,2}\/\d{1,2}(?:\s?\([월화수목금토일](?:요일)?\))?(?![\dA-Za-z/])/g,
  /(?<![\dA-Za-z])20[2-4]\d[01]\d[0-3]\d(?![\dA-Za-z])/g,
  /(?:오전|오후)?\s?(?<!\d)\d{1,2}:\d{2}(?::\d{2})?(?!\d)/g,
];
const SHORT_DATE = /^2[4-9](?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/;
// '256만 3대'의 256만은 용량이고, '1234567 원박스'의 원은 금액이 아니에요
const WON = '원(?:(?:입니다|이에요|예요|이요|이고|인데|이며|으로|정|씩|대|짜리|임|요|에|은|는|이|을|도|만)(?:이?요|임|은|는|이|에)?)?(?![가-힣])';
const MONEY = new RegExp(`(?<![\\dA-Za-z,.])(?:[₩\\\\]\\s?\\d{4,9}|[₩\\\\]?\\s?(?!(?:128|256|512)\\s?만(?!\\s?\\d{0,4}\\s?원))(?:\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,2})?\\s?(?:${WON})?|\\d{4,9}\\s?${WON}|\\d{1,4}(?:\\.\\d{1,4})?\\s?만\\s?(?:\\d\\s?천\\s?(?:\\d{1,3}\\s?)?|\\d{1,4}\\s?)?(?:${WON})?))(?![\\dA-Za-z,])`, 'g');

// 주민번호 모양의 날짜 여섯 자리 + 일곱 자리. 태어난 해와 뒷자리 첫 숫자가 맞지 않으면(261222 1234567) 날짜와 번호예요. 줄표로 바로 이은 것은
// 요즘 날짜여도 아이의 주민번호일 수 있어서 번호로 안 읽어요
// 앞뒤를 끊는 말. 줄표나 빈칸이 아니라 점 · 밑줄 · 빗금 · 물결로 끊거나 태어난 해를 네 자리(19900101)로 적은 것도 주민번호예요. 탭(시트의 칸)은 안 넘어요
const ID_GAP = '[^\\S\\t]?(?:--?|[._/~\\u00B7\\u3161:])[^\\S\\t]?|[^\\S\\t]?';
const RRN_LIKE = new RegExp(`(?<!\\d)(?:19(?=\\d{6}\\D))?((\\d{2})(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\\d|3[01]))(${ID_GAP})([1-8])\\d{6}(?!\\d)`, 'g');
const BIRTH = /^\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/;
const isRrn = (all, day, yy, gap, sex) => {
  if (/^8806/.test(all) && eanOf(all)) return false; // 삼성 상품 바코드
  if (gap === '-' || (/-/.test(gap) && !SHORT_DATE.test(day))) return true;
  return '3478'.includes(sex) ? Number(yy) < 30 && !(gap && SHORT_DATE.test(day)) : Number(yy) > 29;
};
/** 주민번호일 수도, 폰이 들어온 날에 이은 번호일 수도 있는 것(261223-1234567)이 든 글인지. 줄표로 이은 옛 날짜(900101-1…)나 태어난 해와 뒷자리가 맞는 몇 해 전
 * 날짜(231223-4…)는 틀림없는 주민번호예요. 빗금 · 점으로 끊은 것(900101/1…)은 옛 날짜여도 말해요. */
const isVague = (line) => [...line.matchAll(RRN_LIKE)].some(([all, day, yy, gap, sex]) => isRrn(all, day, yy, gap, sex)
  && (/-/.test(gap) ? SHORT_DATE.test(day) || (yy[0] === '2' && !'3478'.includes(sex)) : /\S/.test(gap)));
const LINKS = /(?:https?:\/\/|www\.)\S+|(?<!\S)\S{1,120}\.(?:jpe?g|png|gif|heic|webp|pdf|xlsx?|csv|docx?|pptx?|hwpx?|zip|mp4|mov|txt)(?![A-Za-z])/gi;
const MAIL = /(?<![\w.%+-])[\w.%+-]{1,64}@[A-Za-z\d-]{1,63}(?:\.[A-Za-z\d-]{1,63}){0,5}\.[A-Za-z]{2,}/g;
// 지운 자리 · 끊는 자리 표시(글에 쓰이지 않는 글자)
const [CUT, SPLIT, OPEN, SHUT, GONE, OTHER, LINK, KNOWN, ARROW] = '\uE001\uE002\uE003\uE004\uE005\uE006\uE007\uE008\uE009', PLUS = '\uE00B';
// 화살표. '>'만 적은 것은 아는 이름과 매장 사이나 번호 둘 사이에 있을 때만이고, '<시험점> 가상점'의 '>'는 닫는 꺾쇠예요. 세모(▶)와 양쪽 화살표(↔)는 번호 둘 사이에
// 있을 때만이고, 번호마다 앞에 붙인 세모(▶번호 ▶번호)는 글머리예요
const LINE_TO = '[-=~\u3161]>+|[\u2192\u21D2\u21E8\u2794\u279C-\u279E\u27A1\u27F6]', BOTH_TO = '[\u2194\u21C4\u21D4]', WEDGE = '[\u25B6\u25B7\u25BA]', NAMED = '\uE008\\d+p?[ft]?\uE008'; // NAMED: 아는 이름의 자리(knownIn의 mark). p는 매장이에요
const TO = new RegExp(`\\s*(?:${LINE_TO}|(?<=\uE008\\s{0,2})(?:(?<!<\\s{0,2}${NAMED}\\s{0,2})|(?=>+\\s{0,2}${NAMED}[^<>]{0,20}>))>+(?=\\s{0,2}\uE008\\d+p)|(?<=[A-Z0-9]{7}\\s{0,2})(?:>+|${BOTH_TO}|${WEDGE})(?=\uFE0F?\\s{0,2}[A-Z0-9]{7}))\uFE0F?\\s*`, 'gi');
const WEDGES = new RegExp(`(?<![A-Z0-9]{7}\\s{0,2})${WEDGE}\uFE0F?\\s{0,2}[A-Z0-9]{7,14}\\s{0,2}${WEDGE}`, 'i'), WEDGE_ANY = new RegExp(`${WEDGE}\uFE0F?`, 'g');
const KNOWN_MARK = new RegExp(NAMED, 'g');

const BESIDE_ID = new RegExp(`(?<![가-힣])([가-힣]{2,4})?( {0,3})((?:주민(?:등록)?\\s?(?:번호)?\\s?:?\\s?)?)((?<!\\d)(?:19(?=\\d{6}\\D))?\\d{6}(?:${ID_GAP})[1-8]\\d{6}(?!\\d))`, 'g');

/** 손님 값(주민번호 · 계좌 · 전화 · 메일)과 링크 · 파일 이름을 맨 먼저 지워요. 그 속의 일곱 자리가 번호가 되거나, 비고 · 못 읽은 줄에 남으면 안 돼요. */
function hide(line) {
  let s = line.replace(LINKS, LINK).replace(MAIL, GONE)
    // 주민번호 곁에 적힌 손님 이름도 같이요
    .replace(BESIDE_ID, (m, name, gap, label, no) => {
      const gone = no.replace(RRN_LIKE, (all, day, yy, mid, sex) => (isRrn(all, day, yy, mid, sex) ? '' : all));
      return gone ? m : `${name && !isGuest(name) ? name : ''}${gap}${GONE}`;
    })
    .replace(RRN_LIKE, (all, day, yy, mid, sex) => (isRrn(all, day, yy, mid, sex) ? GONE : all));
  for (const r of PHONE) s = s.replace(r, GONE);
  s = s.replace(/(?<![\dA-Za-z])8982(?:[ -]?\d){14,16}(?![ -]?\d)/g, GONE); // 유심 일련번호
  // 숫자 덩이 셋 넘게 줄표로 이은 것(3333-01-…)과 은행 말 뒤의 긴 숫자는 계좌예요. 용량이 낀 것(17-256-…)과 날짜에 이은 번호(26-12-23-1234567)는 아니고요
  return s.replace(/(?<![\dA-Za-z-])(?!(?:\d+-)?(?:128|256|512|1024)-)(?!20\d\d-|(?:2[4-9]-)?(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])-\d{7}(?![\d-]))\d{2,6}(?:-\d{2,8}){2,4}(?![\dA-Za-z])/g, GONE)
    .replace(/((?:은행|뱅크|금고|카뱅|토뱅|케뱅|계좌\s?(?:번호)?)\s?:?\s?)(?!\d{7}(?!\d))\d[\d -]{8,22}\d(?!\d)/g, `$1${GONE}`);
}

/** 운송장 번호일 수 있는 글인지. 전화 · 주민번호 · 삼성과 애플 상자의 상품 바코드는 아니에요. */
function isParcel(text) {
  const n = text.replace(/\D/g, '');
  return n.length > 9 && n.length < 15 && !(n[0] === '0' && n.length < 13) && !/^8210\d{8}$/.test(text) && !(/^(?:880\d{10}$|019|088)/.test(n) && eanOf(n))
    && (/[ -]/.test(text) || n.replace(RRN_LIKE, (all, day, yy, gap, sex) => (isRrn(all, day, yy, gap, sex) ? '' : all)) === n);
}

const hasParcel = (cell = '') => [...cell.matchAll(SHIP)].some((m) => !m[1] && isParcel(m[0]));
/** 송장번호 칸의 글. 번호면 앞에 '송장'을 붙여요(자릿수가 틀린 것 · 엑셀이 줄인 것도요: 못 읽었다고 말해야 해요). */
const shipCell = (cell = '') => (hasParcel(cell) || isShrunk(cell) || /^\s*(?:\d[ -]?){8,}\s*$/.test(cell) ? `송장 ${cell}` : cell);
/** 송장번호 칸에 번호가 덜 적혔는지(8901 · EB123456789KR). 전화 · 날짜 · 금액은 아니에요. */
const shipShort = (cell = '') => shipCell(cell) === cell && /\d{4}/.test([...PHONE, ...DATES, MONEY].reduce((t, r) => t.replace(r, ' '), cell));
/** 택배사 · 택배 말 · 날짜만 적은 칸인지. */
const shipTalk = (cell) => isTalk(DATES.reduce((t, r) => t.replace(r, ' '), cell.replace(SHIP, (m, who) => (who ? ' ' : m))));
/**
 * 머리줄(top)이 있는 표의 한 줄을 운송장을 찾을 덩이로 나눠요. 택배사와 번호를 두 칸에 적은 줄(송장번호 | 123-… · 로젠 | 123-…)이 있어서 이어서 보되, 머리줄이 다른
 * 것의 번호라고 한 칸(택배 | 주문번호)은 따로예요. 폰의 줄이면 일련번호 칸도 따로고(자릿수가 틀린 번호예요), '송장'이라고 적은 줄은 모두 이어서 봐요.
 */
function shipParts(cells, top) {
  if (cells.some((c) => /송장/.test(c) && shipTalk(c))) return [cells.join('\t')];
  const only = cells.every((c) => hasParcel(c) || shipTalk(c)), out = [];
  let open = false;
  cells.forEach((c, i) => {
    const h = top[i] || '', own = h && hasParcel(c) && !/송장|택배|배송|등기/.test(h) && (only ? /^other$/ : /^(?:other|serial|maybe)$/).test(headKey(h) || 'other');
    if (own || !open) out.push(c); else out[out.length - 1] += `\t${c}`;
    open = !own;
  });
  return out;
}

/** 운송장을 지운 자리. 시트의 칸(탭)과 몇 대인지 적은 말은 남겨요. */
const hole = (text) => GONE + (text.match(/\t|(?:총|모두|전체)\s?\d{1,3}\s?대(?![가-힣])/g) || []).map((x) => (x === '\t' ? x + GONE : ` ${x} `)).join('');

const end = (m) => (m ? m.index + m[0].length : 0);
/** 한 줄의 택배사 · 송장 말(m[1])과 운송장 번호일 수 있는 글들. 카드 번호와 다른 것의 번호(주문번호 …)는 빼요. */
function shipHits(line) {
  const all = [...line.matchAll(SHIP)];
  return all.filter((m, i) => {
    if (m[1]) return true;
    const before = line.slice(Math.max(end(all[i - 1]), m.index - 20), m.index), after = line.slice(end(m), end(m) + 20);
    // 네 자리가 넷 이어지면 카드 번호예요
    const card = / /.test(m[0]) && !m[0].includes('-') && ((/^ \d{4}(?![\d-])/.test(after) && !/^ \d{4} \d{4} \d{2,6}(?!\d)/.test(after)) || /(?<!\d)\d{4} $/.test(before));
    return !card && isParcel(m[0]) && (!SHIP_NOT.test(before) || isTalk(before));
  });
}
/** 줄에 운송장이 틀림없는 번호가 있는지. 읽은 것은 지운 줄이라, 있으면 못 읽은 거예요(로젠 김과장님 123-4567-8901). */
const shipLeft = (line) => /\d{4}[ -]{1,3}\d{4}|\d{10}/.test(line) && !BANKISH.test(line) && shipHits(line).some((m) => !m[1] && SHIP_PLAIN.test(m[0]));
// 운송장 뒤에 뒷자리만 이어 적은 것(로젠 123-4567-8901, 8902, 8903)
const SHIP_TAIL = new RegExp(`(?<=${GONE}[ )\\]]?)(?:(?:\\s?[,/·~]\\s?| )\\d{4}(?![\\dA-Za-z]|[-.]\\d|\\s?(?:[원만대개장건]|박스)))+`, 'g');

/** 한 줄에서 택배사 · 송장 말과 이어 적은 운송장 번호들을 `take`에 주고, 그 말까지 지운 줄을 돌려줘요(로젠 123-4567-8901 · 1234-5678-9012 CJ대한통운). */
function shipIn(line, take) {
  const hits = shipHits(line);
  let out = '', from = 0;
  for (let i = 0, j; i < hits.length; i = j + 1) {
    for (j = i; hits[j + 1] && hits[j + 1].index - end(hits[j]) < 40 && isTalk(line.slice(end(hits[j]), hits[j + 1].index));) j += 1;
    const run = hits.slice(i, j + 1), who = run.filter((m) => m[1]);
    // '우체국'은 은행이기도 해요: 그것만 적었으면 우체국 계좌 모양은 빼요
    const bank = who.every((m) => POST.test(m[1])), nos = run.filter((m) => !m[1] && !(bank && (/^\d{14}$|[ -]\d{6}$/.test(m[0]) || PASSBOOK.test(line))));
    if (!who.length || !nos.length) continue;
    for (const m of nos) take(m[0]);
    out += line.slice(from, run[0].index) + hole(line.slice(run[0].index, end(hits[j])));
    from = end(hits[j]);
  }
  return out + line.slice(from);
}

// 은행 이름으로 시작하는 글(신한 김가상입니다 · 카카오뱅크). [이름, '은행', 그 뒤의 글]
const BANK_HEAD = /^[^\p{L}\p{N}\t]{0,6}([가-힣A-Za-z]{2,12}?)(\s?(?:은행|뱅크|금고))?(?:입니다|이에요|예요|이요|으로|[로은는])?(?![가-힣A-Za-z\d])([^\t]*)$/u;
const SURE_BANK = /^(?:신한|국민|KB국민|농협|NH농협|신협|수협|새마을|카뱅|토스|토뱅|케뱅|IBK|씨티|SC제일)$/i, MAYBE_BANK = /^(?:우리|하나|기업|제일|산업|카카오|KB|NH)$/i; // 뒤엣것은 다른 말이기도 해서 사람 이름이 이어질 때만이에요
/** 글이 은행 이름으로 시작하면 그 이름, 아니면 ''. 제 계좌번호가 따로 적혔으면 위의 번호 것이 아니에요. */
function bankAhead(text) {
  const m = text.match(BANK_HEAD);
  if (!m || /\d(?:[ -]?\d){7}/.test(m[3])) return '';
  const man = m[3].match(/^[\s(:/,]{0,3}([가-힣]{3,4}?)(?:\s?(?:사장님|님|씨))?(?:입니다|이에요|예요|이요|임)?(?![가-힣])/);
  return (m[2] ? bankOf(m[1] + m[2]) : SURE_BANK.test(m[1]) || (MAYBE_BANK.test(m[1]) && man && isGuest(man[1]))) ? m[1] : '';
}
const PAID = /신한|국민|농협|신협|수협|새마을|카뱅|토스|토뱅|케뱅|IBK|씨티|제일|우리|하나|기업|산업|카카오|KB|NH|은행|뱅크|금고|계좌|통장|입금|송금|이체|예금주/i;
/** 번호의 위(-1)나 아래(1), 바로 뒤(1)에 적은 글이 그 번호를 계좌라고 하는지: 3 그래요(신한 김가상 · 예금주 김가상 · 위 계좌로 …) · 2 은행 이름이 든 부탁이에요(국민은행으로 부탁드려요) ·
 *  1 돈 이야기뿐이에요(입금 부탁드려요) · 0 아니에요. 보냈거나 보내겠다는 말(토스로 보냈어요)의 은행은 보내는 쪽의 것이에요. */
function accountSaid(l, step) {
  if (l.length > 199 || !PAID.test(l) || /\d(?:[ -]?\d){7}/.test(l)) return 0;
  const talk = /계좌|통장|입금|송금|이체|예금주/.test(l), bank = bankAhead(l), rest = bank && l.match(BANK_HEAD)[3];
  if (/[했됐냈쐈셨]|넣었|완료|보냄|[할낼릴]게|겠습|예정/.test(l)) return talk ? 1 : 0;
  const man = bank && rest.match(/^[\s(:/,]{0,3}([가-힣]{2,4}?)(?:\s?(?:사장님|님|씨))?(?:입니다|이에요|예요|이요|임)?[^\p{L}\p{N}]*$/u);
  if (bank && (!/[\p{L}\p{N}]/u.test(rest) || (man && isGuest(man[1])))) return 3;
  const its = step > 0 ? /예금주|위\s?(?:의\s?)?(?:계좌|통장)|(?:계좌|통장)(?:번호)?(?:입니다|이에요|예요|임)[^\p{L}\p{N}]*$/u : /예금주|(?:아래|밑)\s?(?:의\s?)?(?:계좌|통장)|(?:계좌|통장)\s?(?:번호)?(?:입니다|이에요|예요|임|[은는])?[^\p{L}\p{N}]*$/u;
  if (its.test(l)) return 3;
  if (bank ? talk || /부탁|주세요|주시|바랍|요망/.test(rest) : talk && /신한|국민|농협|신협|수협|새마을|카뱅|토스|토뱅|케뱅|IBK|씨티|[가-힣]은행|뱅크|금고/i.test(l)) return 2;
  return talk ? 1 : 0;
}
/** 은행 이름이 바로 뒤나 위아래 줄에 적힌 긴 숫자는 돈 받을 계좌예요(로젠택배로 보냈습니다 ↵ 110-123-456789 ↵ 신한 김가상). 운송장으로 읽지 않게 지워요.
 *  송장번호라고 적은 것과, 은행이 다른 줄에 있고 택배사 번호 모양(123-4567-8901)인 것은 그대로 둬요. 돈 이야기뿐이면 택배사나 송장번호를 곁에 적은 것도 그대로 두고, 어느
 *  쪽인지 모르겠으면 지우되 그 줄들을 돌려줘요. 시트의 위아래 줄은 다른 폰의 것이라 안 봐요. */
function hideAccounts(lines) {
  const was = [...lines], odd = [], short = (l) => !!l && l.length < 20;
  // 칸마다 한 줄씩 붙은 표에 송장번호 칸이 있으면, 그 아래 번호만 적은 줄도 송장번호라고 적은 것이에요
  const flat = was.findIndex((l, i) => short(l) && isShip(l) && [was[i - 1], was[i + 1]].some((x) => short(x) && headKey(x)));
  const courier = (i, step) => { let k = nearBy(was, i, step); while (onlyShips(was[k])) k = nearBy(was, k, step); return shipWho(was[k]); };
  was.forEach((l, i) => {
    if (!/\d{4}/.test(l)) return;
    const near = (step) => { const t = was[nearBy(was, i, step)] || '', n = l.includes('\t') || t.includes('\t') ? 0 : accountSaid(t, step); return n && { n, bank: bankAhead(t) }; };
    const up = near(-1), down = near(1);
    if (!up && !down && !PAID.test(l)) return;
    const here = [...l.matchAll(SHIP)].some((x) => x[1]) || (flat >= 0 && i > flat && onlyShips(l)), beside = here || courier(i, -1) || courier(i, 1);
    lines[i] = l.replace(SHIP, (m, who, dash, at) => {
      const before = l.slice(0, at), after = l.slice(at + m.length);
      if (who || !isParcel(m) || /운?송장\s?(?:번호|넘버|NO\.?)?(?:은|는)?[\s:.]*$/i.test(before)) return m;
      const own = bankAhead(after) && accountSaid(after, 1), other = [!/[\p{L}\p{N}]/u.test(after) && down, !/[\p{L}\p{N}]/u.test(before) && up].filter(Boolean).sort((x, y) => y.n - x.n)[0];
      const split = /^\d{3,5}([ -])\d{4}\1\d{2,4}$/.test(m), fits = split || /^\d{10,14}$/.test(m);
      if (!own && (!other || (split && !/^(?:토스|토뱅)$/.test(other.bank)))) return m;
      const n = own || other.n;
      if (n === 1 && fits && beside) return m;
      if (n === 1 ? here : fits && (n === 2 ? beside : here && !own)) odd.push(i + 1);
      return GONE;
    });
  });
  return odd;
}

const noParcel = (l) => l.replace(SHIP, (m, who) => (!who && isParcel(m) ? ' ' : m));
/** 운송장 번호일 수 있는 것만 적은 줄인지. */
const onlyShips = (l = '') => /^[\d /,·-]{10,200}$/.test(l.trim()) && !/\d/.test(noParcel(l));
/** 택배사와 택배 말, 운송장 번호만 적은 줄이면 그 택배사, 아니면 ''. */
function shipWho(l = '') {
  const t = l.length < 200 && !l.includes('\t') ? noParcel(l.replace(/^\s*(?:택배|배송|운송)(?:사|회사|업체)명?\s?:?/, '')) : '', m = [...t.matchAll(SHIP)].find((x) => x[1]);
  return m && isTalk(t.replace(SHIP, (x, w) => (w ? ' ' : x))) ? m[1] : '';
}
// 번호로 끝난 줄(칸) · 번호로 시작하는 줄 · 화살표로 끝나거나 시작하는 줄(칸) · 화살표만 든 줄(칸)
const SOME_ID = '(?=[A-Z]*\\d)[A-Z0-9]{7,14}', ANY_TO = `(?:${LINE_TO}|${BOTH_TO}|${WEDGE})\uFE0F?`;
const ID_END = new RegExp(`(?:^|[^A-Z0-9])${SOME_ID}[^A-Z0-9]{0,12}$`, 'i'), ID_ON = new RegExp(`^\\s*${SOME_ID}(?![A-Z0-9])`, 'i');
const TO_END = new RegExp(`${ANY_TO}\\s*$`), TO_ON = new RegExp(`^\\s*(?:${LINE_TO}|${BOTH_TO})\uFE0F?\\s*`), ONLY_TO = new RegExp(`^(?:${ANY_TO}|>+|[\u2193\u21E9\u2B07]\uFE0F?)$`);
// 번호를 바꾼 시트의 두 칸: 변경전 | 변경후 · 교환전 | 교환후 · 기존 | 신규 · 일련번호 | 변경 일련번호
const ID_NAME = '(?:일련번호|번호|시리얼(?:번호)?|단말기?|기기|폰|IMEI|SN)', when = (word) => `^${ID_NAME}?(?:변경|교환|교체)${word}${ID_NAME}?$`;
const WAS_ID = new RegExp(`${when('전')}|^(?:기존|이전)${ID_NAME}?$`, 'i'), NOW_ID = new RegExp(`${when('후')}|^(?:신규|이후)${ID_NAME}?$|^(?:변경|교환|교체|새|바뀐|바꾼)된?${ID_NAME}$`, 'i');
/** 바로 위(-1)나 아래(1) 줄의 자리. 빈 줄 하나는 건너뛰어요. */
const nearBy = (lines, i, step) => (lines[i + step] !== undefined && !lines[i + step].trim() ? i + 2 * step : i + step);
const [WAS_LINE, NOW_LINE] = ['전', '후'].map((when) => new RegExp(`^[^가-힣A-Za-z0-9]*변경\\s?${when}(?![가-힣])[^A-Z0-9]*${SOME_ID}(?![A-Z0-9])`, 'i'));
/** 줄을 바꿔 적은 번호 둘의 줄 [앞, 뒤]들: QW3… → ↵ GPT… · QW3… ↵ → GPT… · QW3… ↵ → ↵ GPT… · 변경전 QW3… ↵ 변경후 GPT… . 번호를 바꿨다는 말이라 둘 다 물어야 해요.
 *  잇단 줄마다 붙은 화살표는 글머리나 아직 안 적은 곳이에요. `both`: 앞 글이 번호로 끝나고 뒤 글이 번호로 시작하는지(UIP17PR-256 · S26ULTRA는 번호가 아니라 모델이에요). */
function swapLines(lines, turns, both) {
  const at = (i) => lines[i] || '', tail = (i) => ID_END.test(at(i)) && TO_END.test(at(i)), lead = (i) => TO_ON.test(at(i)) && ID_ON.test(at(i).replace(TO_ON, ''));
  return lines.flatMap((a, i) => {
    const near = nearBy(lines, i, 1), arrow = at(near).trim(), only = ONLY_TO.test(arrow) && !/^>/.test(arrow) && ID_END.test(a), k = only ? nearBy(lines, near, 1) : near, b = at(k);
    if (!b || turns[i] !== turns[k] || /\t/.test(a + b)) return [];
    const pair = WAS_LINE.test(a) && NOW_LINE.test(b), swap = pair || (only || (tail(i) && !tail(k) && !tail(nearBy(lines, i, -1))) ? ID_ON.test(b) : ID_END.test(a) && !TO_ON.test(a) && !TO_END.test(a) && lead(k) && !lead(nearBy(lines, k, 1)));
    return swap && both(a, b.replace(pair ? /^.*?변경\s?후/ : TO_ON, '')) ? [[i + 1, k + 1]] : [];
  });
}
/** 번호만 적은 줄들의 바로 위나 아래가 택배사(나 '송장번호') 줄이면(로젠택배 ↵ 123-4567-8901 ↵ 123-4567-8902) 그 말을 번호 줄마다 붙여요. */
function shipLines(lines) {
  const near = (i, step) => nearBy(lines, i, step), used = [];
  for (let i = 0, end; i < lines.length; i = end + 1) {
    end = i;
    if (!onlyShips(lines[i])) continue;
    for (let k = near(i, 1); onlyShips(lines[k]); k = near(k, 1)) end = k;
    const at = [near(i, -1), near(end, 1)].filter((k) => shipWho(lines[k])), word = at.length ? shipWho(lines[at[0]]) : '';
    if (!word) continue;
    for (let k = i; k <= end; k += 1) if (lines[k].trim()) lines[k] = `${word} ${lines[k]}`;
    used.push(...at.filter((k) => !/\d{4}/.test(lines[k])));
  }
  for (const k of used) lines[k] = GONE;
}

// 길 · 동네 이름 뒤에 번지가 있는 주소
const STREET = /[가-힣\d](?:로|길|동|리|읍|면|가)\s?(?:산|지하)?\s?\d{1,5}(?!\d)|\d\s?번지/;
// 번지 없이 동 이름 뒤에 건물과 호 · 층 · 단지를 적은 집 주소(서울 가상구 시험동 시험빌라 202호. '…점 3층'은 매장이에요), 띄어 적은 길(시험로 12길 34)
const ROOM = /^(?!.*[가-힣]점(?![가-힣]))[\d\s,()]*[가-힣]+(?:\s[가-힣]{1,5}[시군구]){0,2}\s[가-힣\d]{1,8}(?:동|읍|면|리|\d가)\s[^,/]{0,30}?\d{1,5}\s?(?:호|층|단지|동)(?!점)/, SIDE_ROAD = /([가-힣]로)\s?(\d{1,5})\s?((?:번|가)?길)(?=\s?\d)/;
// 주소에 붙은 우편번호(12345 · (우)12345 · 우편번호: 12345). 탭(시트의 칸)은 안 넘어요
const ZIP_AS = '(?:(?<![가-힣])[(\\[]? ?우(?:편 ?번호)? ?[)\\].:]{0,2} ?)?', ZIP = '[(\\[]?(?<!\\d)\\d{5}(?!\\d)[)\\]]?', ZIP_ENDS = new RegExp(`^${ZIP}[ ,]*|[ ,]*${ZIP_AS}${ZIP}$`, 'g'), ZIP_BEFORE = new RegExp(`${ZIP_AS}(?:${ZIP})?[ ,]*$`), ZIP_AFTER = new RegExp(`^[ ,]*${ZIP_AS}${ZIP}`);
// 집 주소 끝의 동네: (시험동) · (시험동, 시험아파트) · (시험동2가). HOME_END: 길 번호와 그 동네 사이에 건물 이름을 적은 것(시험로 34 시험아파트 (시험동))
const HOOD = '\\( ?(?!(?:이|자|수|변|작|진|공)동[ ,)])[가-힣]{1,6}(?: ?\\d{1,2}[동가]|동(?: ?\\d가)?)(?=[ ,)])[^()\\t]{0,30}\\)', HOODS = new RegExp(HOOD, 'g'), HOME_END = new RegExp(`^([ ,]*(?:[가-힣A-Za-z0-9·]{1,15} ?){1,3})${HOOD}`);
// 시 · 구를 안 적은 주소(시험로 34 시험아파트 (시험동)). '17프로 256 (시험동)'은 아니에요
const LOT_HOOD = new RegExp(`((?:[가-힣\\d](?:동|리|읍|면|길)|\\d가|[가-힣](?<!프)로)\\s?(?:산|지하)?\\s?\\d{1,5}(?:-\\d{1,5})?(?![\\d대개])[ ,]*(?:[가-힣A-Za-z·][가-힣A-Za-z0-9·]{0,14} ?){0,3})(${HOOD})`, 'g');
// 지운 손님 값(GONE) 바로 앞뒤에 적은 이름. 탭(시트의 칸)은 안 넘어요
const SIR = '(?:[^\\S\\t]?(?:고객님?|손님|님|씨))?', NEAR = '[^\\S\\t]{0,3}[,/|():·]?[^\\S\\t]{0,3}';
const GUEST_BEFORE = new RegExp(`(^|[^가-힣A-Za-z0-9])([가-힣]{2,4}?)${SIR}(${NEAR}${GONE})`, 'g'), GUEST_AFTER = new RegExp(`(${GONE}${NEAR})([가-힣]{2,4}?)${SIR}(?![가-힣A-Za-z0-9])`, 'g');

// 폰의 번호가 아닌 것(주문번호 1234567 · 아이디 shop123 · IMEI 뒷자리 …)은 값까지 빼요
const OTHER_NO = [
  /IMEI\s?\d?\s?(?:\/\s?MEID)?\s?(?:번호)?\s?(?:(?:뒷|뒤|끝)\s?\d?\s?자리)?\s?[:.]?\s?\d{4,16}(?![\dA-Za-z])/gi,
  new RegExp('(?:(?:주문|접수|유심|USIM|예약|회원|고객|가입자?|사업자(?:등록)?|주민(?:등록)?|계좌|카드|우편|인증|승인|거래|문의|상담|개통|신청|택배|배송|운송장|송장|영수증|차량|사번|법인|통장|대기|문서|내선|현관|비밀|결제|입금|전표|관리|견적|계약|청약|참조|쿠폰|전화|휴대폰|핸드폰|연락)\\s?(?:번호|코드|NO)(?:\\s?(?:뒷|뒤|끝)\\s?\\d?\\s?자리)?|(?:유심|전화|주민|카드|계좌|폰|핸드폰|휴대폰)\\s?(?:뒷|뒤|끝)\\s?\\d?\\s?자리|아이디|(?<![A-Za-z0-9])(?:ID|PW)(?![A-Za-z0-9])|비번|패스워드|암호|쿠폰)'
    + '\\s?(?:은|는|이|가)?\\s?[:=]?\\s?(?=[A-Za-z0-9-]*\\d)[A-Za-z0-9][A-Za-z0-9-]{3,}', 'gi'),
];
// 공시 · 정산은 가입 갈래이기도 해서, 바로 뒤가 폰 번호 모양이면 번호예요. 'S26 공시 256 블랙'의 256은 용량이고요
// 금액의 끝 숫자는 뒤에 이어 적은 번호(125만 1234567 · 155만 5615QW3RT5)의 앞자리가 아닐 때만이에요
const COST = /(?:(?<![가-힣])총|출고가|입고가|매입가|판매가|도매가|소매가|구매가|정산가|현금가|카드가|매출가|소비자가|실(?:입금|입고)가|단가|원가|공급(?:가액?|대가)|공시지원금|추가지원금|지원금|장려금|할부원금|할부금|기기값|단말기?값|가격|금액|총액|합계|세액|(?:입금|이체|송금)액|리베이트|정산금|보증금|위약금|잔금|미(?:수|지급)금|대금|차액|잔액|부가세|(?:공시|정산)(?!(?:은|는|이|가)?\s?[:=]?\s?(?:\d{5}(?!00)\d\d(?!\s?[원만])|(?=\d*[A-Z])[A-Z0-9]{10})(?![\dA-Za-z,])))(?:은|는|이|가)?\s?[:=]?\s?[₩\\]?\s?(?!(?:128|256|512)(?![\d,.]|\s?만))(?:\d[\d,.]{0,10}\s?만\s?(?:\d\s?천\s?(?:\d{1,3}(?!\d|[A-Za-z\d]{6,11}(?![A-Za-z\d])))?|\d{1,4}(?!\d|[A-Za-z\d]{6,11}(?![A-Za-z\d])))?|\d[\d,.]{2,10}(?!\d|[A-Za-z\d]{6,11}(?![A-Za-z\d])))\s?원?/g;
// 한 대 값(1대당 · 대당 · 한 대에 · 개당)과 그 뒤의 금액. 원 · 만이 없는 일곱 자리여도 번호가 아니에요. 끝자리가 금액 같지 않으면(대당 1234567) 번호일 수도 있어서
// 안 버려요. '에'는 번호를 이어 적기도 하는 말이라(3대에 1234567 7654321) 백 원 단위로 떨어질 때만이에요
const EACH = (() => {
  const some = '(?:(?<![\\dA-Za-z.,])\\d{1,3}|(?<![가-힣])[한두세네])\\s?(?:대|개|폰|건|EA)\\s?';
  const price = (end) => '\\s?[)\\]]?\\s?(?:(?:단|원|매입|입고|공급|도매|판매|출고)?가격?|금액|값)?(?:은|는|이|가)?\\s?[:=]?\\s?(?!(?:128|256|512)(?![\\d,.]|\\s?만))'
    + '(?:[₩\\\\]?\\s?(?:\\d{1,4}(?:\\.\\d{1,4})?\\s?만(?:\\s?\\d\\s?천)?(?:\\s?\\d{1,4}(?!\\d|[A-Za-z\\d]{6,11}(?![A-Za-z\\d])|\\s?(?:대|개|폰|건|박스)))?|\\d{1,3}(?:,\\d{3})+(?!\\d))'
    + `|(?:[₩\\\\]\\s?\\d{3,9}|\\d{3,9}(?=\\s?${WON})|\\d{3,4}|[1-9]${end})(?![\\dA-Za-z]))(?:\\s?${WON})?`;
  return new RegExp(`(?:(?<![가-힣])각\\s)?(?:(?:${some}|(?<![가-힣A-Za-z\\d])(?:대|개|폰|건|EA|기기|단말기?)\\s?)(?:당|마다)${price('\\d{2,5}0')}|${some}에${price('\\d{2,6}00')})`, 'gi');
})();
// '3대에 7654300 1234567 7654321'의 7654300: 금액으로 보고 빼면 번호가 적힌 대수보다 하나 모자라요
const EACH_FEW = /^\s*(?:각\s)?(\d{1,3}|[한두세네])\s?(?:대|개|폰|건|EA)\s?에\s?[)\]]?\s?[1-9]\d{4}00$/i;
const EACH_WORD = /^(?:(?:\d{1,3}|[한두세네각])?(?:대|개|폰|건|EA|기기|단말기?))?(?:당|마다)[은는이가]?$/i;
/** '매입 · 사입 · 도매' 바로 뒤가 시각 · 용량과 색 · 번호면(도매 12시 도착 · 사입 256 실버 · 도매 7711203 교환품) 금액이 아니에요. 금액일 수도 있으면(도매 128 · 1195 · 1045440 · 부가세를 뺀 1136364) 지워요. */
const NOT_WON = String.raw`(?!\s?[:=]?\s?(?:\d{1,2}\s?[시분]|\d{1,2}:\d|(?:32|64|128|256|512|1024)\s?(?:[GT]B?(?![A-Za-z])|기가|테라|${COLOURS})|(?:[04-9]\d{4,7}(?:[1-9]\d|\d[1-9])|\d{7,9}[1-9]|[1-3]\d{5}[1-9](?=번?\s?(?:교환|교품|반품|회수|불량|건|폰|재입고|개통)))(?!\d|[,.]\d|\s?[만천원])))`;
// 비고 칸에 적은 원가. 직원 화면에 보이면 안 돼요
const COST_NOTE = new RegExp(String.raw`(?:(?:입고|매입|사입|구매|구입|납품|도매|공급)\s?(?:가격?|단가|금액|원가|액)(?:\s?(?:변경|조정|정정|수정))?|(?:원가|단가)\s?(?:변경|조정|정정|수정)|입고가|매입가|(?:매입|사입|도매)${NOT_WON}(?!\s?[:=]?\s?(?:(?:20)?\d\d[-./]\d{1,2}[-./]\d{1,2}(?!\d)|(?:0?[1-9]|1[0-2])[./](?:0?[1-9]|[12]\d|3[01])(?![\d.,]|\s?만)))|원가|단가|공급가액?|도매가)(?:은|는|이|가)?\s?[:=]?\s?[₩\\]?\s?(?:\d[\d,.]{0,10}\s?만\s?(?:\d\s?천\s?(?:\d{1,3}(?!\d|[A-Za-z\d]{6,11}(?![A-Za-z\d])))?|\d{1,4}(?!\d|[A-Za-z\d]{6,11}(?![A-Za-z\d])))?|\d[\d,.]{3,10}(?!\d|[A-Za-z\d]{6,11}(?![A-Za-z\d])))\s?원?`, 'g');
/** 줄여 적은 원가(원가 95 · 단가 117 · 원가 백십만). 얼마인지 몰라서 넣지는 않지만, 비고에 남으면 직원 화면에 보여요. 날짜 · 대수 · 비율 · 용량(12/20 · 3대 · 10% · 256GB)은 아니에요. */
const SMALL_COST = new RegExp(String.raw`(?:(?:입고|매입|사입|구매|구입|납품|도매|공급)\s?(?:가격?|단가|금액|원가|액)(?:\s?(?:변경|조정|정정|수정))?|(?:원가|단가)\s?(?:변경|조정|정정|수정)|입고가|매입가|(?:매입|사입|도매)${NOT_WON}(?!\s?[:=]?\s?(?:(?:20)?\d\d[-./]\d{1,2}[-./]\d{1,2}(?!\d)|(?:0?[1-9]|1[0-2])[./](?:0?[1-9]|[12]\d|3[01])(?![\d.,]|\s?만)))|원가|단가|공급가액?|도매가)(?:은|는|이|가)?\s?[:=]?\s?[₩\\]?\s?(?:\d{2,3}(?:\.\d{1,2})?(?!\d|[.,]\d|\s?(?:[/%~]|-\s?\d|월|일(?![가-힣])|년|대(?![가-힣])|개|호|차|번|회|프로|[GT]B?(?![A-Za-z])|기가|테라))(?:\s?원(?![가-힣]))?|[일이삼사오육칠팔구]?[십백천][일이삼사오육칠팔구십백천]{0,6}(?:\s?만)?(?:\s?원)?(?![가-힣]))`, 'g');
export const smallCost = (text) => text.search(SMALL_COST) >= 0;
// 아래에 적은 폰의 수가 아닐 수 있는 대수: 각 1대 · 2대씩 · 1대 더 · 2~3대 · 3대+1대
const NOT_ALL = /각|씩|마다|추가|더(?![가-힣])|이상|까지|가격|기준|남[았음은]|~|[대개]\s?\+/;
// 앞에서 적은 대수 말고 더 보낸다는 말
const MORE = /추가|재입고|교환(?!권)|교품|(?<![가-힣])(?:더|또)(?![가-힣])|더\s?(?:요|있|보[내냅]|드[려리립]|왔|갑|가요|넣)|[것거폰]도(?:요|\s|$)/;
// 지금 여기 없는 폰을 말하는 글(품절이에요 · 다음주 입고 예정). 값을 같이 적은 단가 줄은 아니에요
const AWAY = /없(?:어|습|네|다|는|고)|품절|부족|예정|미입고|미도착|다음\s?(?:주|달|번)|내일|모레|언제|문의|주문\s?(?:할|하|드|해)|올랐|내렸|인상|인하|(?:가격|단가|시세|정산)(?!\s?:?\s?\d)|남았|때문|연락|늦/;
// 입고할 폰이 아닐 수 있는 말. 저절로 빼지 않고 물어요
const ASK = /^(?:취소|정정|수정|교품|교환(?!권)|회수|반품|반납|판매(?!처|점|가|용|량|자|원|사원|직원|담당|장려|수수료|실적|왕)|출고(?!가|처|일|분|량)|개통(?:완료|됨|했|되)|분출|분실|보류|제외|잘못|빼|아니고|아니라|아니에요|아닙니다|말고|바꿔)/;
const ASKING = /\?\s*$|(?:있나요|있을까요|있습니까|되나요|될까요|가능할까요|가능한가요|인가요|없나요|없죠|맞나요|맞죠)\s*[?.!~]*\s*$/;
// 교환 · 반품의 조건을 적은 안내 토막(교환 반품 불가 · 초도불량 시 교환 가능 · 수정사항 있으면 …)은 이 폰들에 생긴 일이 아니에요.
// 그 토막을 빼고도 반품 · 교환 같은 말이 남으면(개통 불가라 반품합니다) 물어요
const BACK = '(?:취소|교품|교환|환불|회수|반품|반납)';
const DEALS = `(?:${BACK}(?:[\\s/·,]{0,3}(?:및|와|과)?\\s?${BACK}){0,4}|(?:분실|파손|불량|하자)(?:[\\s/·,]{0,3}(?:분실|파손|불량|하자)){0,3}|정정|수정|판매|출고|개통|보류)`;
const END = '(?=[^가-힣]|$)';
const TERMS = new RegExp([
  `${DEALS}(?:은|는|이|가)?\\s?(?:처리)?\\s?(?:불가(?:능)?|가능|금지)(?:합니다|해요|함|입니다|이에요|하[며고])?${END}`,
  `${DEALS}(?:은|는|이|가)?\\s?(?:절대|전혀)?\\s?안\\s?(?:됩니다|돼요|되요|됨|받(?:아요|습니다|아드립니다))${END}`,
  `${DEALS}\\s?(?:접수|신청|신고|처리|요청|진행|발생|완료|확인)?\\s?시(?:에|에는)?${END}`,
  `${DEALS}\\s?(?:완료)?\\s?(?:(?:되|하)시?면(?!\\s?(?:됩|돼|되|좋|감사|고맙))|해\\s?주시?면\\s?안)`,
  `(?:판매|출고|개통)\\s?(?:완료)?\\s?(?:된|한)?\\s?이?후(?:에|에는)?${END}`,
  `(?:${DEALS}|잘못|빠진|누락)(?:(?!했|합니|할게)[가-힣\\s]){0,9}(?:있|없)으[면시]`,
  `${DEALS}(?:은|는)(?=[^\\n]{0,60}(?:이내(?!라)|가능|불가|문의해|않|한(?:해|하여|정)|부담|안\\s?(?:됩|돼|되|받)))`,
  `${DEALS}\\s?(?:관련)?\\s?(?:문의(?:는|처)|(?:규정|정책|조건|기준|기간|기한|약관)(?!으로)|지\\s?주소|주소\\s?(?:[:은는]|안내)|(?:은|는)?\\s?책임|보험|용\\s?(?:박스|상자|봉투))`,
  '(?:세|VAT|비|료|유심|휴일|주말|요일|금액)\\s?제외',
  '(?:불량|하자|파손|침수|중고|해지|분실|전시|개봉|리퍼|가개통)\\s?(?:폰|품|제품|상품)?(?:은|는|이)?\\s?(?:아니에요|아닙니다|아니고|아니라)',
].join('|'), 'g');
// 불량의 조건 · 부탁을 적은 말(불량이면 말씀 주세요 · 불량 확인 부탁드려요). 이 폰이 불량이라는 말이 아니에요
const NO_FLAW = /불량(?:률|율)|불량[가-힣\s\d]{0,8}(?:아니|아닌|아님|아닙|없|유무|여부|문의|경우|이내|불가)|불량[가-힣\s]{0,8}(?:이|하|되|오|기|으|시)면(?![가-힣])|불량\s?(?:품|폰|제품)?\s?(?:발생|발견|확인|판정|접수)?\s?시(?![가-힣])|(?:확인|점검|체크|검수)\s?(?:좀\s?)?(?:부탁|해\s?(?:주|보(?!니))|요청|바랍|바람|필요|필수|요망|후|요)/;
// 불량이면 · 며칠 이내면 해 준다는 말
const IF_BAD = /(?:불량|하자|파손)은|(?:불량|하자|파손|이상|문제|발생|확인)\s?시(?![가-힣])|(?:일|할|될|된|한|난)\s?경우|이내(?![라여이])/;
const OFFER = new RegExp(`${DEALS}\\s?(?:처리)?\\s?(?:(?:해\\s?)?(?:드립니다|드려요|드리[고며]|드림|주셔야)|\\s*$)`, 'g');

/** 금액 글(1,250,000원 · 125만원 · 1250000 · 천 단위를 점으로 끊은 1.250.000) → 원, 아니면 null. */
export function moneyOf(s) {
  const v = tidy(s).replace(/[₩\\,\s원]/g, '');
  const man = v.match(/^(\d{1,4}(?:\.\d{1,4})?)만(?:(\d)천)?(\d{1,4})?$/);
  if (man) return Math.round(Number(man[1]) * 10000) + Number(man[2] || 0) * 1000 + Number(man[3] || 0);
  const n = /^\d{1,4}(?:\.\d{3})+$/.test(v) ? v.replace(/\./g, '') : v.replace(/\.0+$/, '');
  return /^\d{1,9}$/.test(n) ? Number(n) : null;
}

/** 입고가 칸 → 원. 곁의 말(VAT포함 · 약 · /카드)은 빼고 금액만 읽어요. 금액이 둘이거나 못 읽은 숫자가 남으면 null. */
function costOf(s) {
  const v = tidy(s).replace(/\d+(?:\.\d+)?\s?%/g, ' ').replace(/(?<=\d),(?=\d{3})/g, ''), found = new Set();
  const left = v.replace(/\d{1,4}(?:\.\d{1,4})?\s?만(?:\s?\d\s?천(?:\s?\d{1,3})?|\s?\d{3,4})?(?!\d)|(?<![\d.])(?:\d{1,4}(?:\.\d{3})+|\d{1,9}(?:\.0+)?)(?![\d.])/g, (m) => { found.add(moneyOf(m)); return ''; });
  return found.size === 1 && !/\d|^\s*[-△▲]/.test(left) ? [...found][0] : null;
}

/** 1, 2, 3 …으로 줄마다 번호를 매긴 글이면 그 차례 숫자를 떼요("1.17 프로"의 17은 남아요). 어디서 시작하든 이어지면 차례고, 1로 돌아가면 새 목록이에요. */
function unnumber(lines) {
  const out = lines.slice();
  let run = [];
  const flush = () => { if (run.length > 1) for (const [i, , n] of run) out[i] = out[i].slice(n); run = []; };
  lines.forEach((l, i) => {
    // 빈 칸(탭)은 건너뛰지 않고, 1,550,000의 1은 차례가 아니에요
    const m = l.slice(0, 40).match(/^[^\S\t]*[-*•·▶▷■□◆●○]?\s?(?:[[(]\s?(\d{1,3})\s?[\])]\s?|#?(\d{1,3})(?:\s?(?:[.):-]|,(?!\d{3}(?!\d)))\s?|\s?번\s|[ \u00A0]+))(?=\S)/);
    if (!m) return;
    const v = Number(m[1] || m[2]), soft = /\d[ \u00A0]+$/.test(m[0]);
    if (run.length && v === run[run.length - 1][1] + 1) run.push([i, v, m[0].length]);
    // 빈칸만 있는 큰 숫자(17 256 실버)는 세대 숫자예요
    else if (v === 1 || (!run.length && (v < 11 || !soft))) { flush(); run.push([i, v, m[0].length]); }
  });
  flush();
  // 혼자 있어도 뒤에 세대 숫자가 오면 차례예요: 1.17 프로 …
  return out.map((l) => l.replace(/^\s*\d{1,3}[.)]\s?(?=(?:1[1-9]|2\d)\s?(?:프로|프맥|플러스|에어|맥스|울트라|엣지|미니|(?:128|256|512)(?!\d)))/, ''));
}

const SENDER = /보내는|보낸|출발|발송|출고/; // 매장 이름 곁에 있으면 그 매장은 폰이 떠난 곳이에요
const APART = /\d\s?[대개]|나눠|나누|각각|씩|보내|보냅|보낼|받는|갑니다|갈게|가요|도착|배송|입고|출고|물건|물량|으로/; // 매장 둘을 적은 줄이 폰을 나눠 보내는 말인지

const LEFT = /에서|보내는|보낸|출발/; // 매장이 보낸 곳이라고 똑똑히 적은 말
const AWAY_SHOP = /말고|제외|아니|빼|취소|없(?:어|습|네|다|는|고)/; // 이 말이 있는 줄의 매장 · 거래처는 폰의 것이 아니에요
const NAME_NEXT = /^(?:출고|발송|입고|물건|물량)|^(?:건|분|도매|대리점|통신|본사|택배|퀵)$/; // 거래처 이름 뒤에 올 만한 말
const NO_NAMES = new Set();
// 거래처 이름 뒤에 붙여 쓴 말: '…예요'와 '…물건이에요'(시험도매예요 · 시험도매꺼예요)
const IS_IT = '이에요|예요|에요|이요|이?고요|요|임', ITS = `(?:물건|물량|물품|제품|상품|폰|꺼|거|것|건)(?:입니다|${IS_IT})|껍니다|겁니다|물건|물량|건`;
const IS_TAIL = new RegExp(`^(?:${IS_IT})$`), NAME_TAILS = `에서|으로|로|꺼|님|이고|입니다|은|는|이|가|${IS_IT}|${ITS}`;
// 매장 이름에만 붙는 말. '과 · 하고'는 뒤가 매장일 때만(시험점과 가상점), '에'는 그리로 간다는 말이 이어질 때만이에요(시험점에 2대)
const JOINT = '하고|이?랑|과|와|에는?', IS_JOINT = new RegExp(`^(?:${JOINT})$`), INTO = /^\s*(?:\d{1,3}\s?[대개](?![가-힣])|[,/)]|$|보(?:내(?!던)|냅|낼|냈)|입고|도착|배송)/;

/** 등록한 이름에서 회사 말을 뗀 이름((주)새벽텔레콤 → 새벽텔레콤)도 그 거래처예요. 떼고 나서 다른 곳과 같아지거나, 두 글자뿐이거나, 모델 · 통신사 말이면 안 봐요. */
function plainNames({ supplier, place }) {
  const all = [...new Set([...(supplier || []), ...(place || [])].map(String))], count = new Map();
  for (const n of all) for (const k of new Set([squeeze(n), squeeze(bareFirm(n))])) count.set(k, (count.get(k) || 0) + 1);
  return [...new Set((supplier || []).map(String))].map((name) => ({ key: 'supplier', name, said: bareFirm(name), short: false })).filter(({ name, said }) => {
    const k = squeeze(said);
    return k !== squeeze(name) && k.length > 2 && count.get(k) === 1 && said.replace(STORE, '') && wordsOf(said, NO_NAMES).every((w) => w.k === 'name' && w.c === 'O');
  });
}

// 매장 이름 끝에 붙이기도 하고 빼기도 하는 말
const SHOP_END = /(?:지점|매장|점)$/;
/** 그 말을 뗀 매장 이름(시험점 → 시험). 떼고 한 글자만 남으면(본점) 그대로예요. */
const shopKey = (s) => { const k = squeeze(s), own = k.replace(SHOP_END, ''); return own.length > 1 ? own : k; };

/** 글에 적힌 매장 → 등록한 이름. 글자가 같은 매장이 먼저고, 없으면 끝의 '점 · 지점 · 매장'만 다른 하나뿐인 매장이에요. 모르거나 둘이면 ''. */
export function placeNamed(said, places) {
  const key = squeeze(said), same = key && places.find((p) => squeeze(p) === key);
  const near = same ? [same] : places.filter((p) => shopKey(p) === shopKey(said));
  return key && near.length === 1 ? near[0] : '';
}

// '점'을 뺀 매장 말(bare)은 동네 · 길 이름이기도 해요: 시험 123-4 · 시험 3층 · 시험 2가. 받침 뒤의 '로'(시험로)도 말끝이 아니라 길이에요
// 줄 맨 앞에 적었으면 뒤의 말로 알아요: 시험으로 갑니다 · 시험 도착 · 시험 재고 3대
const SHOP_NEXT = /^\s*(?:도착|완료|재고|확인|오늘|보[냈냅]|총(?=\s?\d)|수량|부탁|감사)/, GOING = /^\s*(?:갑|가[는요]|간|보[내낸냅]|이동|입고|배송|발송|출발)/;
const LOTS = /^\s?(?:산\s?)?\d{1,5}(?:-\d{1,5}|\s?(?:번지|번?가?길|가|동|층|단지|호)|\s(?:[가-힣]{1,10}\s?|B)?\d{1,4}\s?(?:단지|동|호|층))/, ROADS = /[로길]$/;
const takesRo = (s) => [0, 8].includes((s.charCodeAt(s.length - 1) - 0xAC00) % 28);
// '점'을 뺀 매장 말 뒤에 오면 거기까지가 처음 보는 거래처의 이름이에요(시험 총판)
const FIRM_NEXT = /^\s*(?:총판|통신(?!사)|텔레콤|모바일|유통(?!기)|상사|상회|도매|대리점|본사)/;
// 이름 뒤의 숫자가 대수 · 때인지(2대 · 3건 · 24일 · 3시 · 12/24 · 14:00)
const COUNT_NEXT = /^\s?\d{1,5}(?:[대개시월]|일(?!원)|:\d\d|\s?\/\s?\d{1,2}(?!\d|\s?[층동호])|(?:\s?(?:[대개건]|박스|상자|세트)|차)(?![가-힣]))/;
/** 이름 뒤의 숫자가 폰의 말인지(17프로 · 17-256 · 17 256 · 256 실버). 길 이름 뒤의 번지(시험로 34 · 시험로 17 101동)는 아니에요. */
function phoneNext(rest) {
  const [, n = '', tail = '', next = ''] = rest.match(/^\s?(\d{1,5})(?!\d)([^\s,/]*)[\s,/]*([^\s,/]*)/) || [], word = tail ? n + tail : AGE.test(n) || CAPACITY.test(n) ? next : '';
  const own = word ? bitsOf(word, NO_NAMES) : [], phone = (x) => x.k === 'carrier' || x.c === 'M' || x.c === 'C' || hasCap(x);
  return (AGE.test(n) && SHORT_KIND.test(tail || next)) || !!(word && (carrierSaid(word) || /^\d{1,3}대/.test(word))) || (own.some(phone) && own.every((x) => phone(x) || AGE.test(x.text)));
}
const isLot = (rest) => /^\s?\d{1,5}(?!\d)/.test(rest) && !COUNT_NEXT.test(rest) && !phoneNext(rest);

/** 등록한 매장을 그 말(점 · 지점 · 매장)을 붙이거나(stem) 빼고 적은 것. 그렇게 부를 매장이 둘이면 안 봐요. 뺀 것이 거래처의 이름이거나 흔한 말이면(하나점 → 하나)
 *  붙인 것만 봐요. 말 속에 나오는 말(오늘 · 전시)은 띄어 적은 것(오늘 매장으로 갑니다)도 아니에요. */
function plainPlaces({ supplier, place }) {
  const taken = new Set((supplier || []).flatMap((n) => [squeeze(n), squeeze(bareFirm(String(n)))])), places = [...new Set((place || []).map(String))];
  return places.flatMap((name) => {
    const said = shopKey(name), whole = said === squeeze(name), item = { key: 'place', name, said };
    if (said.length < 2 || places.filter((p) => shopKey(p) === said).length > 1) return [];
    const ws = wordsOf(said, NO_NAMES), talk = !ws.length || [STATE, PLAIN, SIDE_NOTE].some((r) => r.test(said));
    const common = talk || ws.some((w) => w.k !== 'name' || (w.c !== 'O' && w.c !== 'W'));
    return [{ ...item, said: `${said}점`, stem: said, tight: talk && !whole, short: false }, ...(taken.has(said) || common || whole ? [] : [{ ...item, short: said.length < 4, bare: true }])];
  });
}

/** 아는 이름들(입고처 · 매장) → 글에서 찾는 규칙 `{items, mark, has}`. 띄어쓰기가 달라도, 말투(…에서 · …꺼)가 붙어도 같은 이름이에요.
 *  세 글자까지의 거래처 이름(제일 · 오늘폰)은 말 속의 낱말일 수 있어서(제일 급한 거 · 오늘 폰 두 대), 적힌 그대로이고 말투(…에서 · …입니다)가 붙었거나 뒤에 처음 보는
 *  우리말이 안 올 때만이에요. `anywhere`(사람 이름 속에서 찾을 때)면 그것도 안 가려요. */
function knownIn(lists, end = `(${NAME_TAILS}|${JOINT})?(?=$|[^가-힣A-Za-z0-9]|\\d{1,3}대(?!리))`, anywhere = false) {
  const items = Object.entries(lists).flatMap(([key, list]) => (list || []).map(String).filter((n) => squeeze(n).length > 1 && !carrierOf(n)).map((name) => ({ key, name, said: name, short: !anywhere && key === 'supplier' && squeeze(name).length < 4 })));
  if (!items.length) return null;
  if (!anywhere) items.push(...plainNames(lists), ...plainPlaces(lists));
  items.sort((a, b) => b.said.length - a.said.length);
  const letters = (name, short) => (short ? name.split(/[\s()._·-]+/).filter(Boolean) : [...name.replace(/[\s()._·-]+/g, '')]).map((c) => c.replace(/[\\^$*+?.()|[\]{}/]/g, '\\$&')).join('[\\s()._·-]{0,3}');
  const one = ({ said, stem, tight, short }) => (stem ? `(${letters(stem)}${tight ? '' : '[^\\S\\n]?'}(?:지점|매장|점))` : `(${letters(said, short)})`);
  const re = new RegExp(`(?<![가-힣A-Za-z0-9])(?:${items.map(one).join('|')})${end}`, 'gi'), first = new RegExp(`\\s*${re.source}`, 'iy'), which = (m) => m.slice(1).findIndex((x, i) => i < items.length && x !== undefined);
  const real = (m, rest, before, deep = 0) => {
    const tail = m[items.length + 1] || '', { key, short, bare, said } = items[which(m)];
    if (tail === '로' && isLot(rest)) return false; // 시험로 34
    if (IS_JOINT.test(tail)) return key === 'place' && (tail[0] === '에' ? INTO.test(rest) : deep > 8 || (nextIn(rest, deep + 1) || {}).key === 'place');
    if (bare && !tail && isLot(rest) && (before + rest).includes(GONE)) return false; // 손님 전화 곁의 '시험 34 시험빌딩'은 주소예요
    if (bare && (tail ? tail === '로' && !takesRo(said) : (FIRM_NEXT.test(rest) && !nextIn(rest)) || (LOTS.test(rest) && !phoneNext(rest)) || (ROADS.test(said) && isLot(rest)))) return false;
    if (!short) return true;
    if (bare && !/[\p{L}\p{N}]/u.test(before) && (tail ? tail === '으로' || (tail === '로' && GOING.test(rest)) : SHOP_NEXT.test(rest))) return true;
    if (tail && !/^(?:으?로|은|는|이|가)$/.test(tail)) return !IS_TAIL.test(tail); // 블랙 하나예요
    const next = (rest.match(/^[^\S\n]+([가-힣][^\s,/]*)/) || [])[1];
    return !next || NAME_NEXT.test(next) || items.some((x) => squeeze(next).startsWith(squeeze(x.said))) || bitsOf(next, NO_NAMES).every((x) => x.c !== 'O' && x.c !== 'W');
  };
  /** 바로 뒤에 이어 적은 아는 이름(시험점과 가상점의 가상점). */
  const nextIn = (rest, deep) => { first.lastIndex = 0; const m = first.exec(rest); return m && real(m, rest.slice(m[0].length), '-', deep) ? items[which(m)] : null; };
  /** 글에서 찾은 이름들. 쉼표 · 빗금 · '과'로 이어 적은 매장(시험, 가상으로 보냅니다)은 맨 앞의 것이 줄 맨 앞이면 모두 줄 맨 앞에 적은 거예요. */
  const hits = (s) => {
    const out = [];
    let from = 0, end = -1;
    for (const m of s.matchAll(re)) {
      const at = m.index, to = at + m[0].length, item = items[which(m)], start = end >= 0 && /^[\s,/·&+]{0,4}$/.test(s.slice(end, at)) ? from : at;
      if (!real(m, s.slice(to), s.slice(0, start))) continue;
      out.push({ item, at, to, tail: m[items.length + 1] || '', no: which(m) });
      [from, end] = item.key === 'place' ? [start, to] : [0, -1];
    }
    return out;
  };
  return {
    items,
    has: (s) => items.some((x) => squeeze(x.said) === squeeze(s)),
    mark: (s) => {
      let out = '', done = 0;
      for (const { item, at, to, tail, no } of hits(s)) {
        out += `${s.slice(done, at)} ${KNOWN}${no}${item.key === 'place' ? 'p' : ''}${tail === '에서' ? 'f' : /로$|^에/.test(tail) ? 't' : ''}${KNOWN} ${IS_JOINT.test(tail) && tail[0] !== '에' ? '· ' : ''}`;
        done = to;
      }
      return out + s.slice(done);
    },
    all: (s) => [...new Set(hits(s).map((x) => x.item))],
  };
}

// 쉼표 · 빗금 · '과'나 대수만으로 이은 매장들(시험점, 가상점으로 · 시험점으로 1대 가상점 1대). 하나에만 '으로'를 붙였어도 모두 받는 곳이에요.
// 보낸 곳(본점에서)과, 사이에 다른 말이 있는 것(본점 재고, 시험점으로)은 아니에요
const SHOP_AT = '\uE008\\d+pt?\uE008', NEXT_TO = '[\\s()[\\]<>]{0,4}', SOME = '\\d{1,3}\\s?[대개]씩?', AND = `${NEXT_TO}(?:${SOME}${NEXT_TO})?(?:[,/·ㆍ&+|]|하고|이?랑|[과와및]|그리고)${NEXT_TO}(?:${SOME}${NEXT_TO})?`;
const CHAIN = new RegExp(`${SHOP_AT}(?:(?:${AND}|${NEXT_TO}${SOME}${NEXT_TO})${SHOP_AT})+(?=${NEXT_TO}${SOME})|${SHOP_AT}(?:${AND}${SHOP_AT})+`, 'g');

/** 빈칸으로 나눈 글 한 토막 → 낱말들: 물결 · 빗금 · 붙여 쓴 번호에서 나누고 앞뒤 기호를 떼요. */
function partsOf(word, names) {
  return (RANGE.test(word) ? [word] : word.split('~'))
    .map((w) => w.replace(/^[^\p{L}\p{N}\uE001-\uE009]+|[^\p{L}\p{N}\-.$/+%\uE001-\uE009]+$/gu, ''))
    .flatMap((w) => (/^[A-Z0-9]{5,8}\/A$/i.test(w) || numberOfRaw(w, 'DATA_MATRIX') || numberOfRaw(w, 'CODE_128') ? [w] : w.split('/').flatMap((p, i) => (i ? [SPLIT, p] : [p]))))
    .flatMap((w) => (/^[1-9]-(?:128|256|512)$/.test(w) ? w.split('-') : [w])) // 폴드 7-256
    .flatMap((w) => (/^[A-Za-z0-9]{7,}[+&][A-Za-z0-9]{7,}/.test(w) ? w.split(/[+&]/) : [w])) // 번호 + 번호. LGU+ · S26+의 +는 그대로예요
    .flatMap((w) => unglue(w, names)).filter((w) => /[\p{L}\p{N}\uE001-\uE009]/u.test(w));
}

/** 줄(칸) 하나 → 낱말들(이름에도 번호에도 안 쓰는 것은 뺀 차례). 끊는 자리(쉼표 · 빗금 · 화살표)는 cut, 괄호 속 말은 `in`. */
function wordsOf(line, names, known = null) {
  let s = ` ${line.slice(0, 40000).replace(/\s+/g, ' ')} `;
  if (known) s = known.mark(s).replace(CHAIN, (all) => (/t\uE008/.test(all) ? all.replace(/p(?=\uE008)/g, 'pt') : all));
  s = s.replace(/\s\+\s?(?:모델|기종)(?![가-힣])/g, ' 플러스 ');
  const marks = /[^\w\s가-힣-]/.test(s); // 기호가 하나도 없는 줄은 기호를 다루는 규칙을 건너뛰어요(긴 글이 빨라요)
  if (marks && WEDGES.test(s)) s = s.replace(WEDGE_ANY, ' ');
  if (marks) s = s.replace(/^\s*[^\w\s가-힣]+\s?(NEW)\s?[^\w\s가-힣]+/i, ' ($1) ').replace(/\(\s?S\s?\)\s?Serial\s?No\.?|(?<![A-Za-z])S\s?\/\s?N(?![A-Za-z])/gi, ' 일련번호 ').replace(OUR_MARK, ' ')
    .replace(/(?<=\s)\+\s?(?=[₩\\]?\s?(?:\d{1,3}(?:,\d{3})+|(?!(?:128|256|512)\s?만)\d[\d.]*\s?[만천원]))/g, ''); // S26 + 5만원
  for (const r of OTHER_NO) s = s.replace(r, ` ${OTHER} `);
  s = s.replace(/(?<![가-힣])새\s?(?:제품|상품|것|거)(?:입니다|이에요|예요|이요|임)?(?![가-힣])/g, ' ').replace(/(?<![가-힣])사전\s(?=예약)/g, '사전');
  let others = -1;
  s = s.replace(EACH, (all) => {
    const m = EACH_FEW.exec(all), n = m && ('한두세네'.indexOf(m[1]) + 1 || Number(m[1]));
    if (!(n > 1)) return ' ';
    if (others < 0) others = wordsOf(line.replace(EACH, ' '), names).filter((w) => w.k === 'unit').length;
    return others === n - 1 ? all : ' ';
  }).replace(COST, ' ').replace(/불량\s?(?:은|는|이|도)?\s?(?:아님|아니|아닌|아닙|없|무(?![가-힣])|X(?![A-Za-z]))[가-힣]*/gi, ' ');
  for (const r of DATES) s = s.replace(r, ' ');
  s = s.replace(MONEY, ' ').replace(/수량\s?:?\s?\d{1,3}(?![\dA-Za-z])/g, ' ');
  if (marks) s = s.replace(/\(\s?(?!(?:32|64|128|256|512)\s?\))\d{1,3}\s?\)/g, ' ');
  s = s
    // 줄 맨 앞의 차례 표시: 1. 2) ③ - ·
    .replace(/^\s*(?:[-*•·▶▷■□◆●○]\s?)?(?:\d{1,3}\s?[.)](?=\s|[^\d.\s])|[\u2460-\u2487\u2776-\u277F]|\d{1,3}\s?번(?=\s))?\s?/, ' ');
  if (marks) s = s
    // 한 줄에 이어 쓴 차례 표시: … 2)UIP17 …
    .replace(/ (?:\d{1,3}\s?\)|\d{1,2}\.(?=[^\d\s])|[\u2460-\u2487\u2776-\u277F])/g, (m, i, all) => (m.endsWith(')') && all.lastIndexOf('(', i) > all.lastIndexOf(')', i) ? m : ' '))
    // 이어지는 번호 둘 사이의 물결은 구간이에요(사이 번호를 지어내지 않고 물어요). 멀면 그냥 두 번호예요
    .replace(/(?<![\dA-Za-z])(\d{7})\s?~\s?(\d{7})(?![\dA-Za-z])/g, (m, a, b) => (Number(b) > Number(a) && Number(b) - Number(a) < 500 ? ` ${a}~${b} ` : ` ${a} ${b} `))
    .replace(TO, ` ${ARROW} `).replace(/;|\s\/+|(?<![A-Z][A-Z0-9]{2,11}\d{7})\/+(?=\s)/gi, ` ${SPLIT} `).replace(/,/g, ` ${CUT} `)
    .replace(/[([{<]/g, ` ${OPEN} `).replace(/[)\]}>]/g, ` ${SHUT} `);
  let list = [];
  for (let w of s.split(/[\s|:·•*#"'=\u2502\u318D\u30FB\uFF65\u2027\u2219\u22C5]+/)) {
    // 혼자 있거나 뒷말에 붙은 것(+256). '+1대 · +SKT'는 더 왔다는 말이라 앞의 모델 것이 아니에요
    if (/^\+\d{1,3}(?:대|개|폰|건)/.test(w)) w = w.replace(/^\+(\d+)[폰건]/, '$1대').replace('+', ''); else if (w[0] === '+' && !carrierSaid(w.slice(1))) list.push(PLUS);
    if (/^\d{7}$/.test(w)) list.push(w); else if (w) list.push(...once(names, 'parts', w, () => partsOf(w, names)));
  }
  list = list.slice(list.findIndex((w) => w !== PLUS)); // 줄 앞의 글머리
  // 점 없이 적은 차례 숫자(3 UIP17PR-256 …). 바로 뒤가 제 세대 숫자가 있는 모델 말일 때만이라 "17 프로 256" · "17 256실버"는 그대로예요
  if (/^(?!128$|256$|512$)\d{1,3}$/.test(list[0]) && /^(?:[A-Z]{0,2}IP(?:HONE)?-?\d|SM-?[A-Z]\d|[SAFM]\d{2}|아이폰|갤럭시|IPHONE|GALAXY)/i.test(list[1] || '')) list = list.slice(1);
  const alone = list.filter((w) => w !== PLUS).length === 1;
  /** 화살표 뒤에 다른 곳을 적었는지(본점 → 시험점 · 본점 → 새매장). 번호나 모델이 오거나 아무것도 없으면(시험점 → QW3…) 앞의 매장이 그 폰들의 매장이에요. */
  const sentOn = (rest) => {
    for (const x of rest) if (/[\p{L}\p{N}]/u.test(x)) {
      const ts = x[0] === KNOWN ? [] : once(names, alone ? 'alone' : 'token', x, () => tokensOf(x, names, alone));
      if (ts.every((t) => t.k === 'ask' || (t.k === 'name' && (t.c === 'O' || t.c === 'W')))) return true;
      if (!ts.every((t) => t.k === 'count' || t.k === 'carrier')) return false;
    }
    return false;
  };
  const out = [];
  let box = null, about = '', kinds = false; // box: 지금 열려 있는 괄호(up: 그 바깥 괄호)
  const push = (t) => out.push(box ? { ...t, in: box } : t);
  for (let i = 0; i < list.length; i++) {
    const w = list[i];
    const label = about;
    about = '';
    if (w === ARROW && out.length && out[out.length - 1].k === 'known' && sentOn(list.slice(i + 1))) out[out.length - 1].way = 'from';
    if (w === PLUS) { push({ k: 'plus' }); kinds = true; continue; }
    if (w === CUT || w === SPLIT || w === ARROW) { push({ k: 'cut', arrow: w === ARROW, comma: w === CUT }); continue; }
    if (w === OPEN) { box = { up: box }; continue; }
    if (w === SHUT) { box = box && box.up; continue; }
    // 보낸 곳(가상1호점에서 · 보내는 매장)인지 받는 곳(시험점으로)인지도 적어 둬요
    if (w[0] === KNOWN) { push({ k: 'known', ...known.items[parseInt(w.slice(1), 10)], way: w.includes('t') ? 'to' : w.includes('f') || SENDER.test(line) ? 'from' : /받는|받을|도착/.test(line) ? 'to' : '' }); continue; }
    if (w.includes(OTHER)) { push({ k: 'other' }); continue; }
    if (/^(?:정상|양품)(?:품|폰)?$/.test(w) && /불량/.test(line)) { push({ k: 'fine' }); continue; } // 불량 번호 정상 번호
    if (/^[\uE001-\uE009]+$/.test(w)) { if (w.includes(LINK)) push({ k: 'link' }); continue; }
    // 무엇의 번호인지 모르는 이름표(박스번호 1234567)
    if (/[가-힣](?:번호|코드)[은는]?$/.test(w) && !DROP.has(squeeze(w))) { about = w; continue; }
    // 둘로 갈라 적은 열 글자(QW3RT 5YU8P)
    const two = `${w}${list[i + 1] || ''}`;
    if (two.length === 10 && /^[A-Z0-9]+$/.test(two) && [w, list[i + 1]].every((x) => mixed(x) && classOf(x, names) !== 'M') && !modelLike(two)) { push({ k: 'short', brand: 'apple', text: `${w} ${list[i + 1]}` }); i += 1; continue; }
    const why = label ? 'ask' : /^정산[은는이가]?$/.test(list[i - 1]) || (/^\d{7}$/.test(w) && EACH_WORD.test(list[i - 1])) ? 'money' : '';
    for (const t of once(names, alone ? 'alone' : 'token', w, () => tokensOf(w, names, alone))) push(why && t.k === 'unit' ? { ...t, doubt: [why] } : t);
    kinds = kinds || SHORT_KIND.test(w);
  }
  return kinds ? joinKinds(out) : out;
}

// 세대 바로 뒤에 떨어져 적은 갈래의 줄임말(폴드8 U · 17 PM · A17 LTE)
const SHORT_KIND = /^(?:[UEP울플프맥]|P[MLR]|PRM|LTE)$/i;
const KIND_CELL = /^\(?(?:\+|울트라|플러스|프로\s?맥스|프로|프맥|맥스|에어|미니|엣지|ULTRA|PLUS|PRO\s?MAX|PRO|MAX|AIR|MINI|EDGE|FE|[UEP울플프맥]|P[MLR]|PRM|LTE)\)?$/i;
/** '+' 갈래가 있는 세대: 갤럭시 S · 탭 S, 아이폰 14~16. */
const HAS_PLUS = /(?:S\d\d|(?:아이폰|IPHONE|^)1[4-6])$/i;
const KINDS = /울트라(?!마린)|플러스|프로|프맥|맥스|에어|미니|엣지|ULTRA|PLUS|PRO|MAX|AIR|MINI|EDGE|FE$|SE$|\+$/i;
// 폰과 같이 온 다른 것(S26 + 케이스). 이 말 앞의 '+'는 모델의 것이 아니에요
const GIFT = /유심|USIM|ESIM|펜|키보드|보험|인터넷|결합|카드|상품권|쿠폰|증정|선물|헤드셋|스피커|충전|글라스|배터리|택배|퀵|할부|약정|세트|CASE|FILM|PENCIL|^(?:TV|링|서비스)$/i;

/** `ws[i]`가 갈래 없이 세대까지만 적은 이름의 끝인지: S26 · 17 · 폴드 8 · 탭 S11 · S 26. 코드(SM-S942)와 갈래까지 적은 말(17PM)은 아니에요. */
function genAt(ws, i) {
  const x = ws[i], y = ws[i - 1];
  if (!x || !isName(x)) return false;
  if (x.c === 'M') return /^(?!SM)[^\d]{1,14}(?!(?:32|64)$)\d{1,2}$/i.test(x.text);
  if (x.c !== 'D' || !/^\d{1,2}$/.test(x.text)) return false;
  if (y && isName(y) && (y.c === 'M' ? !/\d/.test(y.text) && !KINDS.test(y.text) : y.c === 'D' && /^[A-Z]$/i.test(y.text))) return true;
  // 숫자만 적은 세대. 곁에 다른 세대가 있으면(S26 12 + 256) 램이에요
  return /^(?:1[3-9]|2[3-9])$/.test(x.text) && !ws.slice(Math.max(0, i - 8), i + 9).some((z) => z !== x && aged(z));
}

/** 떨어져 적은 갈래를 앞의 세대에 붙여요: `S26 + 256` → S26+, `폴드8 U`의 U → 모델 말. 비고로 가거나 버려지면 S26+가 말없이 S26으로 들어가요.
 *  잇는 표시(블랙 + 256 · S26 + 버즈)는 버리고, 어느 쪽인지 모르면 붙이고 물어요(apart). */
function joinKinds(ws) {
  const out = [], joined = [], slash = (x) => !!x && x.k === 'cut' && !x.comma && !x.arrow;
  let links = false; // '+'로 용량 · 색을 이은 글인지(S26 + 256 + 블랙)
  ws.forEach((x, i) => {
    const plus = x.k === 'plus', k = slash(ws[i + 1]) ? i + 2 : i + 1, next = ws[k];
    if (!plus && !(isName(x) && x.c === 'O' && SHORT_KIND.test(x.text))) { out.push(x); return; }
    const split = slash(out[out.length - 1]), at = out.length - (split ? 2 : 1), gen = out[at];
    if (!plus) { out.push(genAt(out, at) ? { ...x, c: 'M', ...(split && x.text.length < 2 && { apart: true }) } : x); return; }
    const spec = (y) => !!y && (y.k === 'unit' || y.k === 'carrier' || y.c === 'C' || hasCap(y));
    if (gen && gen.c === 'M' && /^U$/i.test(gen.text)) out[at] = { ...gen, apart: true }; // S26 U + 256: 유플러스일 수도 있어요
    if (!genAt(out, at) && !(gen && /^S\d\dU$/i.test(gen.text))) { links = links || (spec(gen) && spec(next)); return; }
    // 용량 · 색 없이 대수나 통신사만 이으면(S26 + 1대) S26+인지 더 온 것인지 몰라요
    if (next && (next.k === 'count' || next.k === 'carrier') && !ws.slice(k + 1).some((y) => y.c === 'C' || hasCap(y))) { out[at] = { ...gen, apart: true }; return; }
    let sure = true;
    if (next && isName(next) && !hasCap(next) && next.c !== 'C') {
      const more = ws.slice(k + 1, k + 3);
      // 다른 모델 · 다른 물건이 오거나, 숫자끼리 더한 것(15 + 85)
      if (next.c === 'M' || NOT_PHONE.test(next.text) || GIFT.test(next.text) || (next.c === 'D' && (gen.c === 'D' || /^[A-Z]$/i.test(next.text) || (more[0] && more[0].c === 'M')))) return;
      sure = next.c === 'D' ? /G/i.test(next.text) || more.some(hasCap) : STATE.test(next.text) || /^LTE$/i.test(next.text);
    } else if (next && gen.c === 'D' && !spec(next)) return;
    if (split) out.pop();
    out[at] = { ...gen, text: `${gen.text}+`, c: 'M', ...(!sure && { apart: true }) };
    joined.push(at);
  });
  if (links) for (const i of joined) out[i] = { ...out[i], apart: true };
  return out;
}

/** 낱말 하나 → 낱말 조각들(버릴 말이면 없음). */
function tokensOf(w, names, alone) {
  const key = squeeze(w);
  if ((!key && !HAS_JAMO.test(w)) || DROP.has(key)) return [];
  const n = w.match(/^(\d{1,3})(?:대|개|(?:EA|PCS)(?![A-Za-z0-9]))/i) || w.match(/^x(\d{1,3})$/i);
  if (n) return [{ k: 'count', n: Number(n[1]) }];
  const out = [];
  if (/불량/.test(w)) {
    out.push({ k: 'defect' });
    if (/^불량(?:품|폰|건)?(?:임|이고?|입니다|이에요|예요|이요|요)?$/.test(w)) return out;
    if (/^(?:초도|초기)불량(?:품|폰|건)?(?:임|입니다|이에요|예요|이요|요)?$/.test(w)) return [...out, { k: 'name', text: w, c: 'N' }];
  }
  const carrier = carrierSaid(w);
  if (carrier) return [...out, { k: 'carrier', carrier }];
  if (ASK.test(w)) return [...out, { k: 'ask', text: w }];
  const t = RANGE.test(w) ? { k: 'short', brand: 'samsung', text: w } : wordOf(w, names, alone);
  if (t.k !== 'name') return t.k === 'skip' ? out : [...out, t];
  const text = t.text.replace(/^[-:.]+|[-:.]+$/g, '');
  if (!text || /^[\u3131-\u3163]+$/.test(text)) return out;
  const c = text.match(/^(.*[^\d])(\d{1,3})대$/); // 실버2대
  out.push(...bitsOf(c ? c[1] : text, names));
  if (c) out.push({ k: 'count', n: Number(c[2]) });
  return out;
}

const isRound = (u) => !u.raw && u.brand === 'samsung' && u.number.endsWith('00');
const isName = (x) => x.k === 'name';
const hasCap = (x) => x.c === 'D' && CAPACITY.test(x.text);
const isModel = (xs) => xs.some((x) => x.c === 'M') || (xs.some(hasCap) && xs.some((x) => x.c === 'D' && !hasCap(x)));
const isPart = (xs) => xs.length > 0 && xs.length <= 6 && xs.every((x) => x.c === 'C' || x.c === 'D') && xs.some((x) => x.c === 'C' || hasCap(x) || x.dial);
/** 조각들 → 이름 글. 붙여 쓴 것은 붙여 쓴 대로예요. */
const textOf = (xs, max = NAME_MAX) => xs.reduce((s, x, i) => s + (i ? (x.at && x.of === xs[i - 1].of && x.at === xs[i - 1].at + 1 ? x.pre : ' ') : '') + x.text, '').slice(0, max).trim();
/** 견줄 때의 색 · 용량 글(256 · 256GB · 256기가는 같아요). */
/** 줄표로 끊어 적은 일련번호(GPTEST-0001). SM- · EP-처럼 두 글자로 시작하는 것은 제품 코드이고, 떼어도 모델 말이면(S26-256-BLUE) 아니에요. */
const isDashed = (x) => {
  const v = isName(x) && /^(?!SM|[A-Z]{2}-)[A-Z0-9]+(?:-[A-Z0-9]+)+$/i.test(x.text) ? squeeze(x.text) : '';
  return v.length === 10 && mixed(v) && !modelLike(v);
};
const plainOf = (x) => (hasCap(x) ? x.text.replace(/테라/, 'T').replace(/(?:GB?|B|기가)$/i, '') : squeeze(x.text));
/** 모델 줄의 낱말에서 새로 적힌 것(색이면 색, 용량이면 용량)만 바꿔요. */
const recolour = (base, part) => {
  const hue = part.some((y) => y.c === 'C'), size = part.some(hasCap), dial = part.some((y) => y.dial);
  let end = base.length; // 용량 뒤에 적은 처음 보는 색(256 다크 체리)도 새 색에 자리를 내줘요
  while (hue && end && maybeHue(base[end - 1])) end -= 1;
  const kept = end && hasCap(base[end - 1]) ? base.slice(0, end) : base;
  return [...kept.filter((x) => !(hue && x.c === 'C') && !(size && hasCap(x)) && !(dial && x.dial)).map((x) => {
    const bare = size && x.c === 'M' ? x.text.replace(/[-_]?(?:64|128|256|512|1TB?|2TB?)(?:GB?)?$/i, '') : x.text;
    return bare === x.text || bare.length < 3 ? x : { ...x, text: bare };
  }), ...part];
};

const YEAR = /^20[23]\d$/; // 이름에 적는 해(아이폰 17 2026)
const AGE = /^(?:1[1-9]|2\d)$/; // 세대 숫자일 수 있는 수(아이폰 17 · 갤럭시 26)
const aged = (x) => x.c === 'M' && /\d/.test(x.text); // 제 세대 숫자가 붙은 모델 말(S26 · 17e)
/** 세대까지 적힌 모델이 있는지. 나눠 읽은 것(17 프로 · 폴드 7)도요. */
const grown = (xs) => xs.some((x, i) => aged(x) || (x.c === 'D' && /^\d{1,2}$/.test(x.text) && [xs[i - 1], xs[i + 1]].some((y) => y && y.c === 'M')));
/** 세대 숫자와 색만 적은 말(17 블랙)이 위에 적은 그냥 모델(아이폰 17 256)의 것인지. 17프로의 것은 아니에요. */
const sameAge = (base, own) => {
  const age = own.find((w) => w.lone), model = age && squeeze(textOf(base.filter((w) => (w.c === 'M' || w.c === 'D') && !hasCap(w))));
  return !!age && model.replace(/^(?:애플|삼성|APPLE|SAMSUNG)?(?:아이폰|갤럭시|IPHONE|GALAXY)?S?(?=\d)/, '') === age.text;
};
const NEEDS_AGE = /^(?:아이폰|애플|프로|프맥|맥스|플러스|미니|IPHONE|APPLE|PRO|MAX|PLUS|MINI)/i; // 세대가 있어야 모델이 되는 말
const AFTER_AGE = /^(?:프로|프맥|맥스|플러스|미니|울트라|엣지|일반$|기본$|노[멀말]$|PRO|MAX|PLUS|MINI|ULTRA|EDGE|FE|P[MLR]$|PRM$|[UEP울플프맥]$)/i; // 세대 바로 뒤에 오는 말. 폴드 · 워치 · 에어 앞의 작은 숫자는 대수예요
const WATCH = /워치|WATCH/i, DIAL = /^(?:3[89]|4\d)(?:mm)?$/i; // 워치의 크기(40 · 44)

/** 워치의 크기에 `dial`을 적어요. 모델 없이 크기만 다시 적은 말(40 블랙 번호)은 앞 폰의 모델이나 윗줄의 모델(`watch`)이 워치일 때만이에요. */
function dialsOf(ws, watch) {
  const out = [];
  let seg = []; // 앞 번호 다음부터 이 번호까지의 말
  const flush = (unit) => {
    const named = seg.some((x) => x.c === 'M');
    if (named) watch = seg.some((x) => WATCH.test(x.text));
    // 맨 끝 번호 뒤의 숫자는 대수나 금액이에요. 한 줄에 덩그러니 적힌 44도 그럴 수 있어서 물어요(guess)
    const dial = watch && (named || !!unit || !out.length), guess = !unit && seg.length === 1;
    for (const x of seg) out.push(dial && DIAL.test(x.text) ? { ...x, c: 'D', dial, guess: guess && DIGITS.test(x.text) } : x);
    if (unit) out.push(unit);
    seg = [];
  };
  for (const x of ws) if (x.k === 'unit') flush(x); else seg.push(x);
  flush();
  return out;
}

/** 이름이 될 수 없는 작은 숫자(대수 · 만원)를 빼요: 색 뒤의 숫자, 제 세대 숫자가 있는 모델 뒤의 숫자. '배터리효율 87'처럼 모르는 말 뒤의 숫자는 그 말의 것이에요. */
function trimCounts(ws, watch) {
  ws = dialsOf(ws, watch);
  // 세대 뒤에서만 모델 말인 것(17 일반 · 17 PM). 11 · 12 PM은 시각일 수 있어요
  ws = ws.map((x, i) => (i && x.c === 'O' && (/^P[MLR]$/i.test(x.text) ? /^1[3-9]$/ : /^(?:일반|기본|노[멀말])$/.test(x.text) ? AGE : /^(?!)/).test(ws[i - 1].text) ? { ...x, c: 'M' } : x));
  const out = [];
  let gen = false; // 이 이름에 세대 숫자가 이미 나왔는지
  // 번호와 번호 사이의 말에서 본 것. model: 다른 모델이 나왔는지, open: 그 모델의 용량이 아직 안 나왔는지, caps: 용량의 수, hue: 색이 나왔는지
  let seen = {};
  // 뒤에서 먼저 나오는 것: 용량('cap', 17 / 블랙 / 256) · 제 세대가 있는 다른 모델('model') · 그 밖의 이름 말('word')
  const ahead = (i) => {
    let what = '', model = false;
    for (let k = i + 1; k < ws.length && ws[k].k !== 'unit'; k++) {
      const y = ws[k];
      if (hasCap(y)) return 'cap';
      if (aged(y) || (isName(y) && DIGITS.test(y.text) && (model || AGE.test(y.text)))) return 'model';
      if (isName(y)) what = 'word';
      if (y.k !== 'cut') model = y.c === 'M';
    }
    return what;
  };
  // 색 바로 앞에 맨 먼저 적은 숫자(17 블랙 · 17 / 블랙). 세대일 수 없는 숫자(5 실버)도 그렇게 적은 줄이면 대수를 앞에 적는 줄이에요
  const leads = (i) => {
    let k = i + 1;
    while (k < ws.length && !isName(ws[k]) && ws[k].k !== 'unit') k += 1;
    return !(ws[i - 1] && isName(ws[i - 1])) && !!ws[k] && ws[k].c === 'C';
  };
  const few = ws.some((x, i) => isName(x) && x.c === 'D' && !x.dial && /^(?:\d|[3-9]\d)$/.test(x.text) && leads(i));
  ws.forEach((x, i) => {
    if (x.k === 'unit') seen = {};
    if (x.k === 'unit' || x.k === 'cut') gen = false;
    if (isName(x) && YEAR.test(x.text) && seen.model) { out.push({ ...x, c: 'O' }); return; }
    if (!isName(x) || x.c !== 'D' || CAPACITY.test(x.text) || !DIGITS.test(x.text) || x.dial) {
      if (aged(x)) gen = true;
      if (aged(x) || (x.c === 'M' && !NEEDS_AGE.test(x.text))) seen = { ...seen, model: true, open: !/(?:64|128|256|512|1T)/i.test(x.text) };
      if (hasCap(x)) seen = { ...seen, open: false, caps: (seen.caps || 0) + 1 };
      if (x.c === 'C') seen = { ...seen, hue: true };
      out.push(x);
      return;
    }
    const next = ws[i + 1], prev = out[out.length - 1], age = AGE.test(x.text) && !gen;
    const after = !!prev && isName(prev) && prev.c === 'C' && !!next && next.k === 'cut'; // 실버 12, …
    const what = age && !after ? ahead(i) : 'model';
    // 17 프로 · 26 울트라 · 폴드 7 · S 26 · 17 256 · 17 / 블랙 / 256
    if ((next && next.c === 'M' && (AFTER_AGE.test(next.text) || (age && /^(?:에어|AIR)/i.test(next.text)))) || (!gen && prev && isName(prev) && (prev.c === 'M' || (prev.c === 'D' && /^[A-Z]$/i.test(prev.text)))) || (what === 'cap' && !seen.open)) { gen = true; seen = { ...seen, model: true, open: true }; out.push(x); return; }
    // 17 블랙은 모델이에요. 앞에 다른 폰을 적은 줄이면 쉼표 뒤에서만이에요
    if (age && !few && leads(i) && (seen.hue ? prev.comma : !seen.model && !seen.caps)) { gen = true; seen = { ...seen, model: true, open: true, hue: false }; out.push({ ...x, c: 'M', lone: true }); return; }
    // 256 17 블랙 · 256 블랙 17: 다른 모델이 없으면 이 숫자가 모델이에요. 맨 끝이면 대수일 수도 있어서 물어요(guess)
    if (what !== 'model' && !seen.model && seen.caps === 1) { gen = true; seen.model = true; out.push(what ? x : { ...x, guess: true }); return; }
    if (prev && isName(prev) && prev.c === 'O' && !(x.text.length < 2 && next && aged(next))) out.push({ ...x, c: 'O' });
    else if (ws.length === 1) out.push(x);
    else out.push({ k: 'count', n: Number(x.text), bare: true });
  });
  return out;
}

/** 줄의 번호 후보: 갤럭시 줄이면 다섯 · 여섯 자리는 앞의 0이 빠진 번호예요(물어봐요). */
function fillZeros(ws) {
  const text = textOf(ws.filter(isName));
  if (APPLISH.test(text) || !(SAMSUNGISH.test(text) || ws.some((w) => w.k === 'unit' && w.brand === 'samsung' && !w.raw)) || ws.some((w) => w.k === 'unit' && w.brand === 'apple')) return ws;
  return ws.map((w) => (w.k === 'zero' && !w.digits.endsWith('00') && !SHORT_DATE.test(w.digits) ? zeroUnit(w.digits) : w));
}
const zeroUnit = (digits) => ({ ...unitOf({ brand: 'samsung', number: digits.padStart(7, '0') }, null, null), doubt: ['zero'] });

// 다른 색에 붙어 한 색이 되는 말(스카이 블루 · 블루 쉐도우)
const HUE_PART = /^(?:딥|틸|로즈|스카이|스페이스|클라우드|코스믹|미스트|아이시|아이스|제트|라이트|어썸|팬텀|퍼시픽|시에라|알파인|크래프티드|샌드(?:스톤)?|피치|와인|샴페인|라일락|미스틱|아우라|프리즘|오닉스|마블|앰버|제이드|사파이어|코발트|코랄|섀도우|쉐도우|티타늄|티타니움|내추럴|데저트|COBALT|DEEP|SKY|SPACE|CLOUD|COSMIC|MIST|ICY|JET|LIGHT|AWESOME|PHANTOM|ROSE|CORAL|ICE|PEACH|WINE|LILAC|CHAMPAGNE|PACIFIC|SIERRA|ALPINE|CRAFTED|SAND(?:STONE)?|MYSTIC|AURA|PRISM|ONYX|MARBLE|AMBER|JADE|SAPPHIRE|SHADOW|TITANIUM|NATURAL|DESERT)$/i;
const HUE_AFTER = /^(?:섀도우|쉐도우|티타늄|티타니움|SHADOW|TITANIUM)$/i;
/** 조각들 속의 색마다 한 묶음: "블랙 화이트 스카이 블루" → [[블랙], [화이트], [스카이, 블루]]. */
function huesOf(xs) {
  const hues = [];
  let main = null; // null: 새로 시작 · false: 아직 앞말뿐 · true: 색 이름까지 나옴
  for (const x of xs) {
    if (x.c !== 'C') { main = null; continue; }
    const part = HUE_PART.test(x.text);
    if (main !== null && (x.at || !main || HUE_AFTER.test(x.text))) hues[hues.length - 1].push(x); else { hues.push([x]); main = false; }
    main = main || !part;
  }
  return hues;
}

/** 짧은 글 속의 색들(적힌 그대로)과 나머지 말: '실버 딥 블루 번' → {hues: ['실버', '딥 블루'], rest: ['번']}. 이미 읽은 비고 · 모델 글에서 색만 가려요. */
export function huesIn(text) {
  const xs = tidy(text).split(/[\s,/·()[\]]+/).filter(Boolean).flatMap((w) => bitsOf(w, new Set()));
  const said = (hue) => hue.map((x, i) => (i ? (x.at ? x.pre : ' ') : '') + x.text).join('');
  return { hues: huesOf(xs).map(said), rest: xs.filter((x) => x.c !== 'C').map((x) => x.text || x.carrier || '') };
}

// 괄호는 한 덩이예요. i가 괄호 속이면 그 괄호가 시작하는 자리 · 끝나는 자리
const openAt = (xs, i) => { while (xs[i] && xs[i].in && xs[i - 1] && xs[i - 1].in === xs[i].in) i -= 1; return i; };
const shutAt = (xs, i) => { while (xs[i] && xs[i].in && xs[i + 1] && xs[i + 1].in === xs[i].in) i += 1; return i; };

const INSTEAD = /^(?:에서|[을를]|대신에?)$/;
/** 번호와 번호 사이에 화살표(A → B)나 '에서 · 대신'(A에서 B로 · A 대신 B)이 있는지. 바꿨다는 말이라, 정정이라는 말이 없어도 둘 다 물어요. */
function swapped(ws) {
  let was = -1;
  return ws.some((w, i) => {
    if (w.k !== 'unit') return false;
    const gap = was < 0 ? [] : ws.slice(was + 1, i);
    was = i;
    return gap.some((x) => x.arrow || INSTEAD.test(x.text)) && gap.every((x) => x.arrow || x.k === 'defect' || (isName(x) && x.c !== 'M' && x.c !== 'D'));
  });
}

/** 낱말들 → 이름과 번호의 짝들. 한 줄에 여러 대면 말마다 자기 번호를 찾아 줘요: 쉼표 · 빗금이 끊는 자리고, 괄호 속 말은 바로 앞 번호의 것이에요(괄호를 번호 앞에 적는 글이면 뒤 번호의 것). */
function groupsOf(ws, watch) {
  ws = fillZeros(trimCounts(ws, watch));
  // 번호까지 든 괄호는 묶어 적은 것일 뿐이에요. 번호가 없는 괄호는 한 덩이라 그 속의 쉼표가 두 폰을 가르지 않아요
  const wide = new Set();
  for (const w of ws) if (w.k === 'unit') for (let b = w.in; b && !wide.has(b); b = b.up) wide.add(b);
  const flat = ws.filter((w) => w.k !== 'cut' || !w.in || wide.has(w.in)).map((w) => (wide.has(w.in) ? { ...w, in: null } : w));
  const runs = []; // 이어진 번호들(사이에 끊는 자리만 있어도)
  const gaps = [[]]; // gaps[i]: runs[i] 앞의 말, 맨 끝은 마지막 번호 뒤의 말
  for (const w of flat) {
    const gap = gaps[gaps.length - 1];
    if (w.k !== 'unit') { gap.push(w); continue; }
    if (runs.length && gap.every((x) => x.k === 'cut' && !x.arrow)) { runs[runs.length - 1].push(...gap, gap.some((x) => x.comma) ? { ...w, listed: true } : w); gap.length = 0; } else { runs.push([w]); gaps.push([]); }
  }
  const words = (xs) => xs.filter((w) => w.k !== 'cut');
  const unitsIn = (run) => run.filter((w) => w.k === 'unit'), askOn = (units, on = true) => (on ? units.map((u) => ({ ...u, doubt: [...(u.doubt || []), 'ask'] })) : units);
  const sort = (x) => (isName(x) ? (x.c !== 'D' ? x.c : hasCap(x) ? 'cap' : 'M') : x.k === 'known' ? x.key : x.k === 'fine' ? 'defect' : x.k), kind = (x) => (maybeHue(x) ? 'C' : sort(x)); // 말의 갈래. kind는 처음 보는 색까지요
  // 번호 앞과 뒤에 적은 색이나 용량이 서로 다르면(실버 번호 블랙) 어느 것이 맞는지 몰라요. 번호가 여럿이면(17프로 번호 / 번호 16프로) 모델과 불량도 봐요
  const clash = (a, b, many) => ['C', 'cap', ...(many ? ['M', 'defect'] : [])].some((k) => {
    const of = (xs) => xs.filter((x) => (many ? kind(x) : sort(x)) === k).map((x) => (isName(x) ? plainOf(x) : x.k)), had = of(a);
    return had.length > 0 && of(b).some((x) => !had.includes(x));
  });
  // 번호가 한 묶음뿐이면 줄의 말이 모두 그 번호들의 것이에요. 여러 번호 뒤에 색을 여럿 적었거나 (불량)을 적었을 때만 갈라요
  const alone = runs.length ? unitsIn(runs[0]) : [], several = alone.length > 1, behindAll = gaps[1] || [];
  const split = several && (huesOf(behindAll.filter(isName)).length > 1 || (behindAll.some((x) => x.k === 'defect' && x.in) && !behindAll.some((x) => x.k === 'count')));
  if (runs.length < 2 && !split) return [{ words: words([...gaps[0], ...(gaps[0].some((x) => isName(x) && x.c !== 'O') ? gaps.slice(1).flat().map((x) => ({ ...x, late: true })) : gaps.slice(1).flat())]), units: askOn(alone, clash(gaps[0], behindAll, several)) }];

  const names = (xs) => xs.filter(isName), known = (xs) => xs.filter((x) => x.c !== 'O' && x.c !== 'N' && x.c !== 'W');
  const has = (xs, c) => xs.some((x) => x.c === c);
  const head = gaps[0], tail = gaps[gaps.length - 1];
  const numberFirst = !names(head).length && names(tail).length > 0; // 번호 이름 번호 이름
  // 한쪽에만 적은 갈래(색 · 용량 · 모델 · 통신사 · 매장 …)는 어느 번호의 것인지 확실해요: 맨 앞에만 적었으면 뒤 번호의 것(실버 번호 블랙 번호), 맨 끝에만 적었으면 앞 번호의 것(번호 실버 번호 블랙).
  // 맨 끝의 처음 보는 말은 색일 수도 비고일 수도 있어서, 앞에 색이 없을 때만 색으로 쳐요
  const strange = (x) => x.c === 'O' && !hueless(x.text), odd = words(head).slice(-1).some(strange); // 처음 보는 색을 번호 바로 앞에 적었어요(CHERRY 번호)
  const first = new Set([...head.map(kind), ...(odd ? ['C'] : [])]), last = new Set(tail.map(sort)), lastish = new Set(tail.map(kind)), sided = (k) => /^(?:C|cap|M|carrier|supplier|place|defect)$/.test(k);
  const toNext = (k) => sided(k) && first.has(k) && !last.has(k), toPrev = (k) => sided(k) && !first.has(k) && lastish.has(k);
  // 아는 색과 처음 보는 색을 섞어 적으면(실버 번호 체리 번호 · 번호 실버 번호 체리) 그 말이 색인지 비고인지 몰라서, 색으로 보고 물어요
  const newHues = (xs) => { // 뒤 번호의 처음 보는 색과, 그 뒤에 이어 적은 용량 · 비고
    const list = has(xs, 'C') ? [] : names(xs); let from = list.length;
    for (let i = from - 1; i >= 0; i -= 1) {
      if (!maybeHue(list[i])) continue;
      if (list[i + 1] && /^(?:없음|훼손|교체|포함|부착|누락|손상|(?:고객|손)님?|님|씨)$/.test(list[i + 1].text)) break; // 충전기 없음 · 김가상 고객
      from = i;
    }
    return list.slice(openAt(list, from));
  };
  const hueLast = toPrev('C') && !has(tail, 'C') && gaps.slice(1, -1).some((g) => has(g, 'C'));
  // 괄호를 번호 앞에 적는 글(17프로 256 (실버) 번호 (블랙) 번호): 맨 앞 괄호와 같은 갈래(색 · 통신사 · 모델)를 적은 괄호는 뒤 번호의 것이에요
  const boxFirst = new Set(head.filter((x) => x.in).map(kind));
  for (const x of tail) if (x.in) boxFirst.delete(sort(x));
  // 매장 · 거래처를 맨 앞 · 번호 사이 · 맨 뒤에 다 적었으면 어느 것인지 몰라서 모두에게 줘요(이름이 여럿이면 비워요)
  const between = new Set(gaps.slice(1, -1).flat().map(sort)), mixedUp = ['supplier', 'place'].filter((key) => first.has(key) && between.has(key) && last.has(key));

  // 한 번호의 말에 용량 · 색 · 모델이 떨어져서 두 번 나오면(17 에어 256 17프로맥스) 두 폰의 말이 섞인 거예요
  const mixed = (xs) => ['C', 'cap', 'M'].some((k) => {
    const parts = names(xs).map((x) => (sort(x) === k ? plainOf(x) : ' ')).join('').split(' ').filter((s) => s && (k !== 'M' || !/^\d+G?$/.test(s)));
    return new Set(parts).size > 1;
  });
  let unsure = false; // 앞뒤 어느 번호의 것인지 알 길이 없는 말이 있었는지
  /** 번호 둘 사이의 말 → [앞 번호의 것, 뒤 번호의 것]. */
  const share = (xs) => {
    // 두 번호의 말 사이를 끊어 적었으면(… 실버, 17프로 …) 거기서 갈라요
    const isCut = xs.map((x) => x.k === 'cut'), cutAt = isCut.indexOf(true), cutEnd = isCut.lastIndexOf(true);
    if (cutAt > 0 && cutEnd < xs.length - 1 && !words(xs.slice(cutAt, cutEnd)).length) return [words(xs.slice(0, cutAt)), words(xs.slice(cutEnd))];
    let n = 0; // 번호 바로 뒤의 괄호들
    while (n < xs.length && xs[n].in) n += 1;
    const [sure, maybe] = [sort, kind].map((of) => xs.slice(0, n).findIndex((x) => boxFirst.has(of(x)))), box = openAt(xs, sure < 0 ? maybe : sure);
    if (box >= 0 && !xs.slice(n).some((x) => x.k === 'cut')) return [words(xs.slice(0, box)), words(xs.slice(box))];
    let rest = xs.slice(n);
    const closed = isCut[isCut.length - 1] && !isCut[0]; // 뒤에만 쉼표가 있으면(번호 노박, 번호) 그 앞의 말은 앞 번호의 것
    const left = xs.slice(0, n), right = [], fresh = toNext('C') && !closed ? newHues(rest) : [];
    if (fresh.length) { let keep = names(xs).length - fresh.length; const [a, b] = share(xs.filter((x) => !isName(x) || keep-- > 0)); return [a, [...b, ...fresh]]; }
    if (left.some((x) => toNext(sort(x)))) unsure = true; // 색을 번호보다 먼저 적는 줄의 번호 뒤 괄호 색(실버 번호 (블랙) 번호)
    // 갈래로 가를 수 있는 자리까지 먼저 갈라요. 남은 말(비고)은 끊는 자리를 보고요
    const from = openAt(rest, rest.findIndex((x) => toNext(sort(x)))), upto = shutAt(rest, rest.map((x) => toPrev((has(rest, 'C') ? sort : kind)(x))).lastIndexOf(true)), far = from > upto ? words(rest.slice(from)) : [];
    if (from < 0 || from > upto) { left.push(...words(rest.slice(0, upto + 1))); rest = rest.slice(upto + 1, from < 0 ? rest.length : from); }
    const cuts = rest.map((x, i) => (x.k === 'cut' ? i : -1)).filter((i) => i >= 0);
    let loose = rest;
    if (cuts.length) {
      const before = rest.slice(0, cuts[0]), after = rest.slice(cuts[cuts.length - 1] + 1);
      if (before.length || after.length) { left.push(...before); right.push(...after); loose = rest.slice(cuts[0], cuts[cuts.length - 1]); if (numberFirst && !after.length) { left.push(...loose); loose = []; } }
    }
    const mid = words(loose);
    if (mid.some((x) => (isName(x) || x.k === 'carrier') && sided(sort(x)) && !left.some((y) => sort(y) === sort(x)))) unsure = true;
    if (!cuts.length) right.push(...mid.filter((x) => x.k === 'ask'));
    // 남은 말은 갈래로 못 가른 것이에요. 모델부터는 뒤 번호에, 모델이 없으면 색 · 용량만 뒤 번호에 줘요
    const at = numberFirst ? -1 : openAt(mid, mid.findIndex((x) => sort(x) === 'M')), own = !numberFirst && (isPart(names(mid)) || (odd && !names(tail).some(strange) && !far.some((x) => sort(x) === 'M') && names(mid).every(strange)));
    left.push(...mid.filter((x, i) => !(at < 0 ? own && isName(x) : i >= at)));
    right.unshift(...mid.filter((x, i) => (at < 0 ? own && isName(x) : i >= at)));
    return [left, [...right, ...far]];
  };

  const groups = [];
  let base = names(head), next = words(head), seenHue = false; // seenHue: 앞에 아는 색을 적은 폰이 있었는지
  const shared = head.filter((x) => (x.k === 'known' ? !toNext(x.key) || !between.has(x.key) : x.k === 'carrier' && toNext('carrier') && !between.has('carrier'))); // 맨 앞에만 적은 입고처 · 매장 · 통신사는 줄 모두의 것
  runs.forEach((run, i) => {
    const before = i && sameAge(base, names(next)) ? next.filter((x) => !x.lone) : next;
    const [behind, right] = i + 1 < runs.length ? share(gaps[i + 1]) : [words(tail), []];
    next = right;
    // 번호 뒤에 적은 모르는 말은 이름이 아니라 비고예요
    const after = behind.map((x) => (isName(x) && x.c === 'O' && !numberFirst ? { ...x, c: 'N' } : x));
    const own = [...names(before), ...names(after)];
    seenHue = seenHue || has(base, 'C');
    const news = i > 0 ? newHues(before).filter(maybeHue) : [], hued = news.length > 0 && (seenHue || news.length > 1 || (toNext('C') && names(tail).some(strange))), from = known(base).filter((x) => !hued || x.c !== 'C');
    const units = askOn(unitsIn(run), hued || hueLast || clash(before, behind, unitsIn(run).length > 1) || mixed(before) || mixed(behind));
    const mine = isModel(own) || !base.length ? own : isPart(known(own)) ? [...recolour(from, known(own)), ...own.filter((x) => !known([x]).length)] : [...from, ...own];
    if (isModel(names(before))) base = names(before);
    else if (isPart(known(names(before)))) base = recolour(from, known(names(before)));
    else if (hued) base = from;
    else if (!base.length && isModel(names(after)) && !numberFirst) base = names(after);
    const other = [...before, ...after].filter((x) => !isName(x));
    const extra = mixedUp.length ? ws.filter((x) => x.k === 'known' && mixedUp.includes(x.key)) : [];
    if (i) extra.push(...shared);
    // 번호 여럿 뒤에 색을 여럿 몰아 적었으면 수가 맞을 때 차례대로 짝짓고, 안 맞으면 색을 비워요. 어느 쪽이든 물어요
    const hues = huesOf(names(after).filter((x) => !x.in));
    if (units.length > 1 && hues.length > 1) {
      const bare = mine.filter((x) => x.c !== 'C');
      units.forEach((u, k) => groups.push({ words: [...(hues.length === units.length ? [...bare, ...hues[k]] : bare), ...other, ...extra], units: [{ ...u, doubt: [...(u.doubt || []), 'above'] }] }));
      return;
    }
    // 여러 번호 뒤의 불량 · 비고 · 괄호 말은 바로 앞 번호 하나의 것이에요. 색과 통신사는 같이 적은 번호 모두의 것
    const near = after.filter((x) => x.in || x.k === 'defect' || (isName(x) && (x.c === 'O' || x.c === 'N')));
    if (units.length > 1 && near.length) {
      const far = (x) => !near.includes(x);
      groups.push({ words: [...mine.filter(far), ...other.filter(far), ...extra], units: units.slice(0, -1) }, { words: [...mine, ...other, ...extra], units: units.slice(-1) });
    } else groups.push({ words: [...mine, ...other, ...extra], units });
  });
  if (unsure) for (const g of groups) g.units = askOn(g.units);
  // 'A → B 정정합니다': 둘 다 물어요
  const ask = ws.find((w) => w.k === 'ask');
  if (ask && ws.some((w) => w.arrow)) for (const g of groups) if (!g.words.includes(ask)) g.words.push(ask);
  if (!ask && swapped(ws)) for (const g of groups) g.units = askOn(g.units);
  return groups;
}

const BRAND = /^(?:아이폰|애플|갤럭시|삼성|IPHONE|APPLE|GALAXY|SAMSUNG)$/i;
const COMPANY = /^(?:삼성(?:전자)?|애플|SAMSUNG|APPLE)$/i;
// 모르는 말이어도 상호로 끝나면 색 이름이 아니에요(파스텔은 색, 키즈폰은 폰이에요)
const STORE = /(?<!파스|키즈|효도|폴더)(?:통신|텔레콤|모바일|유통|상사|도매|총판|스토어|(?<=[가-힣\d]{2})[점텔폰샵숍])$/;
// 그것만으로 폰의 이름이 시작되는 말. 버즈 · 워치 · 플러스는 사은품 · 요금제일 수도 있어서 빼요
const SERIES = /^(?:키즈|폴더폰|스타일|퀀텀|점프|와이드|버디|레드미|홍미|샤오미|포코|모토|픽셀|낫싱|폴드|플립|REDMI|XIAOMI|PIXEL|MOTO|Z?FOLD|Z?FLIP)/i;
// 폰의 상태를 적은 말. 색이 아니라서 색을 안 적은 줄에서도 비고예요(뒤에 이어지는 말까지: 박스 없음 · 배터리 교체)
const STATE = /^(?:(?:단순|박스)?개봉|전시|진열|리퍼|중고|가개통|급매|특가|행사|(?:사전)?예약|선약|공시|정산|벌크|데모|시연|[SABC]급|박스[가-힣]*|기스|찍힘|흠집|스크래치|파손|침수|하자|구성품[가-힣]*|배터리[가-힣]*|해외판|직수입|병행수입|정발)(?:폰|품|건|분|상품|제품)?$/i;

// 깨졌다는 말이 든 낱말(액정파손 · 뒷판깨짐). 사람 이름 자리에 있어도 이름이 아니에요. 고장○은 이름일 수 있어요
const HURT = /파손|깨[짐진졌]|찍[힘힌]|기스|흠집|스크래치|잔상|번인|먹통|침수|불량|(?:고장|하자)(?:[폰품난남있]|$)/;

// 모델 · 색 줄에 흔히 덧붙이는 말. 처음 보는 색도 모델도 아니에요(화이트 한대 더 추가 · 이건 512)
const PLAIN = /^(?:[이그저요](?:건|거|것)[은는]?|아래|것은?|그리고|나머지는?|한|[한두세네]대|하나|둘|더|또|추가[로요분]?|같이|함께|상태|아주|매우|좋음|양호|급함|보냄|넣음|있음|변경|단순|(?:주문|요청|말씀)하신)$/;

// 색이 아니라 딸린 것을 적은 말(충전기없음 · 필름부착)
const HAS_OR_NOT = /(?:없음|훼손|교체|포함|부착|누락|손상)$/;
// 폰에 딸린 것 · 파는 조건 · 일 · 때와 곳 · 사람을 적은 흔한 말(충전기 · 선입금 · 배송완료 · 월요일 · 본사 · 김가상님). 처음 보는 색이 아니에요
const SIDE_NOTE = /^(?:완납|미납|요금제|충전기|케이[스블]|어댑터|이어폰|이어버드|필름|유심|액정|화면|카메라|스피커|잔상|대기|검수|점검|수리|보관|창고|개인|해외|통관|직구|단가|마진|급처|출하|발송|반[출입]|실사|대조|보증|보험|영수증|별도|포함가|할인|쿠폰|적립|회신|답장|참[고조]|메모|특이사항|불?합격|테스트|미사용|한정판?|스페셜|에디션|일반|저장|노트북|시계|풀박|생활기스|본사|본점|지점|아침|점심|저녁|명일|익일|금일|당일|(?:다음|이번|지난)주|급급|빨리|먼저|이상무|학생|외국인|효도폰|현완|보상|품절|단종|[한두세네]개|소계|합계|수고|오케이|주의|필독)$|^(?:택배|퀵)|(?:완료|예정|배송|발송|수령|부탁|참고|있음|[함됨음건히]|요일|번째|대기|예약|으로|에서?|에게|까지|부터|변경|판매|무이자|영수증|용|[정교신본제리체]품|중|케어|계산서|지원금|입금|이동|결합|약정|기변|드림|박스|님|씨)$/;

/** 상태 · 상호 · 딸린 물건 · 덧붙이는 말 · 사람을 부르는 말처럼 색일 수 없는 말인지. */
const hueless = (text) => [STATE, STORE, PLAIN, HAS_OR_NOT, SIDE_NOTE, NOT_PHONE].some((r) => r.test(text)) || NOT_NAME.has(text);
/** 처음 보는 색일 수 있는 모르는 말(체리 · 노을)인지. */
const maybeHue = (w) => w.c === 'O' && /^[가-힣]{2,6}(?<![요다죠까네])$/.test(w.text) && !hueless(w.text);

// 갈래를 품은 말(플러스급 · 팬에디션 · LTE폰)과 갈래의 다른 이름(PM · 슬림), 흔히 잘못 적는 말. 홈플러스 · 프로모션 · 에어팟 · 플러그는 갈래가 아니에요
const KIND_PART = /울트|(?<!홈)플러스|프로(?!모(?!델)|그램|필|젝트)|프맥|맥스|에어(?!팟|컨|백|캡)|엣지|에디션|미니(?!멈|멀)|^(?:ULT|PLUS|PRO(?!MO|DU|GR|F|J)|MAX|EDGE|MINI|LTE|EDITION)|^(?:P[MLR]|PRM|에[프스]이|엘티이|슬림|SLIM|프라스|푸라스|뿌라스|푸로|프러|애어|에여)$/i;
const KIND_KEYS = ['울트라', '플러스', '맥스', '엣지', '에디션', 'ULTRA', 'PLUS', 'EDGE'].map((w) => unHangul(w));

/** 갈래를 품었거나, 갈래를 글쇠 하나만 잘못 친(빠뜨림 · 더 누름 · 다른 글쇠 · 앞뒤 바뀜) 말인지: 울트러 · 멕스 · ULTAR. 첫 글쇠까지 다르면(팩스) 아니에요. */
function likeKind(text) {
  if (KIND_PART.test(text)) return true;
  const a = unHangul(text).toUpperCase();
  return text !== '플러그' && KIND_KEYS.some((b) => {
    let i = 0, x = a.length, y = b.length;
    while (i < x && i < y && a[i] === b[i]) i += 1;
    while (x > i && y > i && a[x - 1] === b[y - 1]) { x -= 1; y -= 1; }
    return i > 0 && (Math.max(x, y) - i < 2 || (x - i === 2 && y - i === 2 && a[i] === b[i + 1] && a[i + 1] === b[i]));
  });
}
// 폰클 이름을 가르는 말(-NEW · -NP · LTE · 2026)
const NAME_TAIL = /^(?:NEW|NP|LTE|20[23]\d)$/i;
// 그 가운데 NEW는 '새 폰'이라는 말이기도 해요. 상태를 적는 칸(상품상태 · 신품여부 · 등급)과 글머리의 [NEW]는 이름이 아니에요(`aside`)
const IS_NEW = /^NEW$/i, STATE_HEAD = /(?:상태|현황|구분|유형|등급|컨디션|여부)$/;
// 용량까지 붙여 쓴 폰클의 코드(UIP17PR-256 · SM-S942N_256G)
const CODED = /^(?:[A-Z]{0,2}IP\d|SM-?[A-Z]\d).*(?:64|128|256|512|1TB?|2TB?)G?B?$/i;

// 처음 보는 폰의 이름일 수 있는 말(엑스커버7 · ZEM폰). 색만 곁에 있으면 위 줄 모델인지 이 폰의 모델인지 몰라요
const STRANGER = /^[가-힣]{2,6}\d{1,2}$|^(?!(?:해지|미납|법인|분실|공|새|세컨|업무|테스트|고객|선물|여분|예비|교환|반품)폰)[가-힣A-Z]{1,8}폰\d{0,2}$/i;

// 상자 · 자리 표시(BOX1 · NO1 · A-1). 위에 모델 줄이 있으면(`under`) 모델이 아니에요
const SPOT = /^[A-Z]{1,3}[-.]?\d{1,2}$/i, BOXED = /^(?:BOX|NO)[-.]?\d{1,3}$/i;

/** 짝 하나를 마무리해요: 이름 · 비고 · 통신사를 가르고, 그 이름의 폰이 가질 수 없는 번호(아이폰 줄의 일곱 자리 …)를 빼요.
 *  `titled`: 모델을 따로 한 줄에 적은 글의 번호 줄인지. 처음 보는 말만 곁에 있으면(엑스커버7 1234567) 그 말의 폰인지 위 모델인지 몰라서, 위 모델로 보고 물어요. */
function finish({ words, units, sheet, under, titled }) {
  let xs = words.filter(isName);
  // 숫자 섞인 모르는 말은 용량 · 색과 같이 있거나 번호 옆에 그것만 있을 때 모델이에요(B1 창고 · GS25 택배는 아니에요)
  const maybe = !xs.some((x) => x.c === 'M') && (xs.some(hasCap) || (xs.some((x) => x.c === 'C') && xs.some((x) => x.c === 'W' && !HANGUL.test(x.text))) || (units.length > 0 && !xs.some((x) => x.c === 'O')));
  const vague = titled && units.length > 0 && xs.every((x) => x.c === 'W' || x.c === 'O' || x.c === 'N') && xs.some((x) => x.c === 'W' && HANGUL.test(x.text));
  const spot = (x) => vague || BOXED.test(x.text) || (under && SPOT.test(x.text) && !xs.some(hasCap));
  let state = false;
  // 상태 A · 등급 B · 외관 S · 상태 NEW: 갤럭시의 A · S나 폰클 이름이 아니라 폰의 상태예요
  const start = xs.findIndex((x) => 'MCD'.includes(x.c) && !IS_NEW.test(x.text));
  const aside = (x, i) => (x.in && i < start && IS_NEW.test(x.text)) || (i && /^(?:[SABC]|NEW)$/i.test(x.text) && /^(?:상태|등급|외관|컨디션)$/.test(xs[i - 1].text));
  xs = xs.map((x, i) => (aside(x, i) ? { ...x, c: 'N', aside: true } : x));
  xs = xs.map((x) => (x.c === 'W' ? { ...x, c: spot(x) ? 'N' : maybe ? 'M' : 'O' } : x.c === 'O' && ((state = state || STATE.test(x.text)) || STORE.test(x.text) || PLAIN.test(x.text)) ? { ...x, c: 'N', state } : x));
  const known = xs.filter((x) => x.c !== 'O' && x.c !== 'N');
  const alien = xs.some((x) => x.c === 'O' && STRANGER.test(x.text));
  // 회사 이름뿐이면(아이폰 2대) 모델이 아니에요
  const maker = known.length > 0 && known.every((x) => BRAND.test(x.text)) ? textOf(known) : '';
  const model = !maker && isModel(xs), part = !maker && !model && isPart(known);
  const novel = part && xs.some((x) => x.c === 'O'); // 모델 없이 섞인 모르는 말. 처음 보는 색이나 다른 모델일 수 있어요(512 다크 체리)
  // 이름은 모델 말부터 색까지예요. 색을 모르면 뒷말도 이름이에요(처음 보는 색일 수 있어요). N은 이름이 될 수 없는 칸의 말
  const from = xs.indexOf(known[0]), to = xs.some((x) => x.c === 'C') ? xs.lastIndexOf(known[known.length - 1]) : xs.length;
  // 색이나 용량을 두 칸에 적었으면(모델 칸과 색 칸) 한 번만
  const fresh = (x, i, all) => !(x.c === 'C' || hasCap(x)) || !all.slice(0, i).some((y) => y.c === x.c && plainOf(y) === plainOf(x));
  const name = (model ? xs.slice(from, to + 1).filter((x) => x.c !== 'N') : part ? known : []).filter(fresh);
  const note = textOf(xs.filter((x) => !name.includes(x) && !((maker || name.length) && known.includes(x))), NOTE_MAX);
  // 색 뒤에 따로 적은 갈래 같은 말(울트러 · NEW)은 다른 폰이라는 말일 수 있어요. 비고로만 보내면 남은 글의 폰이 저절로 붙어서 이름에도 이어요.
  // 나머지 모르는 말(외상 · 부천)과 번호 뒤의 말, 폰클의 코드를 적은 글의 말은 비고예요
  const coded = xs.some((x) => x.c === 'M' && CODED.test(x.text)), e = (x) => /^E$/i.test(x.text) && APPLISH.test(textOf(name)); // 아이폰17 256 블랙 e
  const kind = (x) => x.c === 'O' && !x.late && !coded && (e(x) || likeKind(x.text));
  if (model) name.push(...xs.filter((x, i) => !name.includes(x) && ((NAME_TAIL.test(x.text) && !x.aside) || (i > to && kind(x)))));
  const text = textOf(name);
  const apple = APPLISH.test(text || maker), samsung = !apple && SAMSUNGISH.test(text || maker);
  if (apple) units = units.map(asApple);
  // '2대 중 1대 불량' · '불량 포함 2대'면 어느 것이 불량인지 몰라요
  const counts = words.filter((w) => w.k === 'count' && !w.bare).map((w) => w.n), bad = words.findIndex((w) => w.k === 'defect');
  const few = bad >= 0 ? [words[bad + 1], words[bad - 1]].find((w) => w && w.k === 'count') : null;
  const some = bad >= 0 && (words.some((w) => w.text === '포함') || (!!few && few.n < Math.max(units.length, ...counts)));
  const told = some && counts.length ? Math.max(...counts) : counts[0];
  // 다른 회사 폰의 번호 모양은 이 모델의 것이 아니에요(아이폰 줄의 일곱 자리는 금액). 원문이 있으면 바코드라 믿어요
  let keep = model && (apple || samsung) ? units.filter((x) => x.raw || x.brand === (apple ? 'apple' : 'samsung')) : units;
  // 갤럭시 줄에 아이폰 번호만 있으면 모델과 번호 가운데 하나가 틀린 거예요. 물어요
  const odd = model && samsung && !keep.length;
  if (odd) keep = units;
  const gone = units.filter((x) => !keep.includes(x));
  // 모델 · 번호 · 값을 한 대씩 적은 줄이면 맨 끝의 00은 금액이에요. 번호를 쉼표로 이었거나, 여럿이거나, 폰 값(330만 원)보다 크면 번호일 수 있어서 넣고 물어요
  if (!sheet && model && keep.length === 2 && !isRound(keep[0]) && isRound(keep[1]) && !keep[1].listed && Number(keep[1].number) <= 3300000 && told !== 2) keep = [keep[0]];
  // 이름이 둘이면(가상1호점, 시험점) 어느 것인지 몰라요. 매장은 받는 곳만요. shops: 그렇게 둘 넘게 적힌 매장들
  const namesOf = (key, way = /^/) => [...new Set(words.filter((w) => w.k === 'known' && w.key === key && way.test(w.way || '')).map((w) => w.name))], only1 = (list) => (list.length === 1 ? list[0] : '');
  const into = [/^to$/, /^(?!from)/].map((way) => namesOf('place', way)).find((x) => x.length) || [], shops = into.length ? into : namesOf('place');
  const asked = words.some((w) => w.k === 'ask');
  const nets = [...new Set(words.filter((w) => w.k === 'carrier').map((w) => w.carrier))]; // 다른 통신사가 둘이면 어느 것인지 몰라요
  const lone = words.filter((w) => w.k === 'short').some((w) => !w.shy || (words.length === 1)) || (!units.length && words.some(isDashed));
  return {
    units: keep.map((x) => ({ ...x, doubt: [...(x.doubt || []), ...(!sheet && isRound(x) ? ['money'] : []), ...(asked || odd || some || (nets.length > 1 && !sheet) || name.some((w) => w.guess) ? ['ask'] : []), ...kindDoubt(name), ...(vague ? ['above'] : [])] })),
    name, text, model, part, novel, alien: part && alien, maker, note, apple, samsung, supplier: only1(namesOf('supplier')), place: only1(into), shops: shops.length > 1 ? shops : null, asked, told, some,
    carrier: nets.length === 1 ? nets[0] : null, nets,
    defect: bad >= 0 && !some,
    state: textOf(xs.filter((x) => x.state), NOTE_MAX),
    eans: words.filter((w) => w.k === 'ean').map((w) => w.gtin),
    zeros: words.filter((w) => w.k === 'zero'),
    // 번호여야 할 것 같은데 자릿수나 모양이 다른 것
    wrong: lone || gone.some((x) => !isRound(x)),
    gone: gone.map((x) => x.number),
    // 모델은 있는데 다른 것의 번호만 적힌 줄
    none: model && !units.length && words.some((w) => w.k === 'other'),
  };
}

// ───────── 시트의 칸 ─────────

// 돈을 적는 칸의 이름. 부가세를 뺀 금액은 일곱 자리를 다 채워서(1045455) 갤럭시 번호와 꼴이 같아요. 값으로도 적는 말(입금 · 협의 · 완납 · 할인)은 아니에요
const WON_HEAD = /^(?:공급(?:가액?|대가|금액)|부가(?:가치)?세액?|세액|합계(?:금?액)?|총(?:액|합계|금액|계)|금액|가격|정산(?:가|금액?|액)|할부(?:원금|금액?)|(?:현금|카드|소비자|도매|소매|매출|판매|출고|완납|이체|입금|할인|정정|협의)가격?|(?:결제|이체|입금|매출|판매|반품|할인|차감|잔여|선입)금?액|잔[금액]|미(?:수|지급)금|차액|대금|(?:공통|추가|판매|전환|기타|매장)?지원금|(?:판매)?장려금|리베이트|보조금|수수료|마진|이익금?|실(?:입금|구매|입고|매입|판매)?(?:가|금?액)|최종(?:입고|매입|판매)?(?:가격?|금액|단가)|(?:입고|매입)(?:총액|합계)|PRICE|AMOUNT|TOTAL|VAT|TAX)$/;
const HEAD = [
  ['serial', /^(?:단말기?|기기|제품|상품|휴대폰|핸드폰|폰|입고)?(?:일련(?:번호|NO)?|시리얼(?:번호|넘버|NO)?|SERIAL(?:NO|NUMBER)?|SN)(?:(?:뒤|뒷|끝)?\d{1,2}자리)?$|^(?:단말기?|기기|제품|폰|제조|고유|식별)번호$|^IMEI일련번호$/],
  ['maybe', /^(?:번호|NO|바코드)$/], // 차례 숫자일 수도, 폰 번호일 수도 있어서 값을 보고 정해요
  ['model', /^(?:단말기?|기기|상품|제품|휴대폰|핸드폰|폰|입고)?(?:모델|기종|품명|품목)(?:명|코드|번호)?$|^(?:단말기?|기기|상품|제품|휴대폰|핸드폰|폰)(?:명|종류|모델명?)?$|^펫네임$|^MODEL(?:NAME|NO)?$/],
  ['colour', /^(?:단말기?|기기|상품|제품|외장|본체)?(?:색상?|색깔|컬러|칼라)명?$|^COLOU?R$/],
  ['capacity', /^(?:저장|내장)?(?:용량|공간|메모리)$|^규격$|^GB$/],
  ['carrier', /^(?:이동|개통|입고)?통신(?:사|망)?명?$|^이통사$|^망$/],
  ['cost', /^(?:입고|매입)(?:가격?|단가|금액|원가)$|^원가$|^단가$/],
  ['supplier', /^(?:입고|매입|거래|공급|구매|도매)(?:처|선|사|업체)명?$|^업체명?$|^대리점명?$/],
  ['sent', /^출고(?:처|매장)명?$/], // 폰클 [현황]의 출고처: 보낸 매장이에요
  ['place', /^(?:입고|보관|보유|받는|현재)?(?:매장|지점|점포|창고|위치)명?$|^(?:보관|보유)처$|^소속$/],
  ['note', /^(?:비고|메모|특이사항|참고|적요)란?$/],
  ['kind', /^(?:종류|제조사|브랜드)$/],
  ['status', /^(?:재고)?(?:현황|상태|구분)$/],
  ['sold', /^(?:판매|개통|분출|반품|분실|해지)일자?$/],
  ['other', WON_HEAD],
  ['other', /^(?:순번|연번|입고일자?|날짜|일자|결제(?:방식|방법)?|출고가|판매가|공시(?:지원금)?|출고일자?|IMEI\d?|연락처|전화(?:번호)?|고객명?|생년월일|주민번호|담당(?:자|사원)|처리직원|수량|(?:택배|배송)?(?:운?송장|등기|택배|배송)(?:번호|NO|넘버)|(?:택배|배송)?운?송장|(?:택배|배송|운송)(?:사|회사|업체)명?|[가-힣]{0,6}주소지?|우편번호)$/],
];
// 사람 이름 칸. 사람 말이 들었어도 다른 것을 적는 칸(고객지역 · 담당매장)은 아니에요
const PEOPLE = /^(?!.*(?:점|매장|지역|구역|부서|팀|처|업체|센터|메모|비고|구분|유형|상태|요청|관리|등급|종류|여부|내용|사항)$).*(?:고객|손님|이름|성명|성함|담당|직원|사원|(?:가입|구매|판매|예약|신청|명의|계약|개통|주문|등록|작성|처리|검수|입고|수령|사용)[자인]|(?:받는|보낸|보내는|사는|파는)(?:분|사람))/;
const keyOf = (v) => {
  const name = (v || '').replace(/(?<=.)(?:이름|명칭)$/, '명'); // 거래처이름 · 색상 명칭도 거래처명 · 색상명이에요
  return name && name.length <= 12 ? (HEAD.find(([, r]) => r.test(name)) || [null])[0] : null;
};
const headKey = (cell) => (/\p{L}/u.test(cell) ? once(HEAD, 'head', cell, () => headOfCell(cell)) : null);
const headOfCell = (cell) => {
  const text = tidy(cell).slice(0, 80);
  const v = keyOf(squeeze(text.replace(/\([^)]{0,30}\)/g, '')) || squeeze(text));
  if (v || !text.includes('/')) return v;
  // 모델명/색상 · IMEI/일련번호처럼 여럿을 적은 칸. 모델과 번호가 한 칸이면 값을 보고 정해요
  const keys = text.split('/').map((p) => keyOf(squeeze(p))).filter(Boolean);
  return keys.includes('serial') ? (keys.includes('model') ? null : 'serial') : keys[0] || null;
};

/** 머리줄이면 칸마다의 쓰임(모르는 이름은 null), 아니면 null. 아는 칸 이름이 둘 넘고, 그 가운데 번호나 모델이 있어야 해요. 번호 칸 곁에 다른 번호를
 *  적는 칸뿐이어도(일련번호 | 관리번호) 머리줄이에요. */
function headOf(cells) {
  const keys = cells.slice(0, 60).map(headKey);
  if (!keys.some((k) => k === 'serial' || k === 'maybe' || k === 'model')) return null;
  return keys.filter(Boolean).length >= 2 || (keys.includes('serial') && onlyFigures(cells, keys)) ? keys : null;
}
/** 이름을 모르는 칸이 있고, 모두 돈이나 다른 번호를 적는 칸(관리번호 · 손님할인)인지. */
const onlyFigures = (cells, keys) => { const others = cells.filter((c, i) => c && !keys[i]); return others.length > 0 && others.every((c) => c.length <= 12 && !/\d/.test(c) && isFigure(c)); };

// 폰의 번호가 아니어도 긴 숫자를 적는 칸(관리번호 · 판매가 · 연락처)
const FIGURES = /번호|코드|넘버|NO$|ID$|KEY|키$|[가금액세]$|합계|정산|수수료|마진|할인|공시|IMEI|연락처|전화|생년|주민|송장|등기|택배|배송/;
const isFigure = (head) => { const name = squeeze(head.replace(/\([^)]{0,30}\)/g, '')) || squeeze(head); return FIGURES.test(name) || WON_HEAD.test(name); };
const notNumber = (key, head) => !!head && !/^(?:serial|maybe|cost)$/.test(key) && !((!key || key === 'other') && isFigure(head));

const NEWLINE = '\uE00A'; // 칸 안의 줄바꿈
const MIXED = '\uE00C'; // 표에서 떼어 줄 글로 읽는 줄 끝에: 숫자 가운데 금액이나 관리번호가 있을 수 있어요

/** 쉼표나 세로줄로 나눈 표(CSV · 글로 적은 표)를 탭으로 나눈 시트로 바꿔요. 번호 칸이 있는 머리줄부터 그 기호가 이어지는 줄까지예요.
 *  번호가 다른 칸에 있는 줄(칸이 모자라거나 번호를 여럿 적은 줄)은 그대로 둬요. 줄 글로 읽으면 다 읽혀요. */
function sheeted(all, names) {
  const lines = all.split('\n');
  const isNumber = (c) => c.length > 4 && /\d/.test(c) && once(names, 'stray', c, () => wordsOf(hide(c), names).some((w) => (w.k === 'unit' && !isRound(w)) || (w.k === 'zero' && !SHORT_DATE.test(w.digits))));
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].length > 2000) continue;
    const bar = /^\s*\|/.test(lines[i]), cut = {
      '|': (l) => (bar ? l.replace(/^\s*\||\|\s*$/g, '') : l).replace(/\|/g, '\t'),
      ',': (l, money) => l.replace(money ? /"(?:[^"]|"")*"|(?<!\d)\d{1,3}(?:,\d{3})+(?!\d)|,/g : /"(?:[^"]|"")*"|,/g, (m) => (m === ',' ? '\t' : m)),
    };
    const by = Object.keys(cut).find((c) => {
      const cells = lines[i].includes(c) ? cellsOf(cut[c](lines[i])) : [], keys = headOf(cells);
      return keys && keys.some((k) => k === 'serial' || k === 'maybe') && (keys.filter(Boolean).length * 2 > keys.length || onlyFigures(cells, keys));
    });
    if (!by) continue;
    const heads = cellsOf(cut[by](lines[i])), keys = headOf(heads), width = heads.length, own = keys.includes('serial') ? 'serial' : 'maybe';
    const unsure = heads.some((h, k) => h && !/^(?:serial|maybe)$/.test(keys[k]) && (!keys[k] || !notNumber(keys[k], h)));
    // 색상 칸의 7654300과, 사백만 원이 넘는데 끝자리까지 적은 입고가(7654321)도 금액이 아니에요
    const odd = (c, k) => (keys[k] === 'cost' || /가$/.test(heads[k]) ? /^[4-9]\d{4}(?!00)\d\d$/.test(c) : k < width && notNumber(keys[k], heads[k]) && (keys[k] === 'note' ? /^[A-Za-z\d]+$/.test(c) && isNumber(c) : isNumber(c) || (/^(?:colour|capacity|carrier|supplier|place|kind)$/.test(keys[k]) && /^\d{7}$/.test(c))));
    for (; i < lines.length && lines[i].includes(by) && !lines[i].includes('\t'); i += 1) {
      let line = cut[by](lines[i]);
      if (/^[\s:-]+$/.test(line)) { lines[i] = '\t'; continue; } // 마크다운 표의 줄표 줄은 비워요
      // 금액의 쉼표(1,550,000)를 따옴표로 싸지 않은 줄은 칸이 남아요
      if (line.split('\t').length > width) line = cut[by](lines[i], true);
      const cells = cellsOf(line), more = keys[width - 1] === own && isNumber(cells[width - 1] || ''); // more: 번호 칸에 이어 적은 번호들
      const stray = cells.some((c, k) => odd(c, k) || (k >= width && !more && isNumber(c)));
      const short = !stray && cells.some(isNumber) && !cells.some((c, k) => keys[k] === own); // 번호 칸까지 못 간 줄(모델명, 입고가, 일련번호 ⏎ S26 블랙, 1234567)
      if (!stray && !short) lines[i] = line + '\t'.repeat(Math.max(0, width - cells.length));
      else if (unsure && (short || cells.filter(isNumber).length > 1)) lines[i] += MIXED;
    }
  }
  return lines.join('\n');
}
const cellsOf = (line) => line.split('\t').map((c) => c.trim().replace(/^"([^]*)"$/, '$1').replace(/""/g, '"').trim());
const SUM = /^(?:합계|소계|총계|총합계?|총액|계|TOTAL|SUM|총\d{1,4}(?:대|개))$/i;
// 이미 나간 폰의 상태. '출고'는 매장으로 보냈다는 말일 수도 있어서 따로 봐요
const OUT = /(?<!미)(?:판매(?!중|가능|용|처|점|취소|대기|예정)|개통(?!전|가능|취소|용|대기|예정)|분출|반품|분실|해지|매각|이동중)/;
const SOLD_HEAD = /^(?:판매|개통|분출|반품|분실|해지)(?:여부|완료|상태|유무)?$/; // 이미 나갔는지 표시하는 칸(판매여부 O · TRUE · 12/20)
const YES = /^(?:[OVY○◯●✓✔☑유1]|YES|TRUE|있음|완료?)$|^\d{1,4}\s?[-./년월]\s?\d{1,2}/i;
const MARK = /^(?:TRUE|FALSE|YES|NO|있음|[OXVYN○◯●✓✔☑유무])$/i; // 체크 표시뿐인 칸
// 아직 값이 없다고 적은 입고가 칸
const NO_COST = /^(?:[x×/_ㅡ]+|0+(?:\.0+)?\s?원?|(?:가격\s?)?(?:협의|별도|미정|추후|나중|문의|무료|무상|서비스|미입력|미확인|확인|공란|빈칸)[가-힣\s]*)$/i;
const NOTHING = /^(?:[-.?~]+|#(?:N\/A|REF!|VALUE!|NAME\?|DIV\/0!|ERROR!|NUM!|NULL!)|N\/A|없음|해당\s?없음|미정|모름)$/i; // 값이 없다고 적은 칸 · 시트의 셈 오류
const COMMA = /^\d(?:,\d{3}){2}$/;
const TOLD = /^(?:S[./]?N|SERIAL|일련\s?번호|시리얼)(?![A-Za-z])/i; // 칸 안에 번호라고 적혀 있어요
const BROKEN = /^#{3,}$|^\d{2,4}\s\d{3,5}$/; // 칸이 좁아 가려진 번호 · 빈칸으로 갈라진 번호

/** 이름을 모르는 칸들에서 번호 칸을 골라요: `{serial, unsure, amounts}`. rows는 칸마다의 낱말, apple은 아이폰 모델이 적힌 줄인지.
 *  일곱 자리 칸은 금액 · 관리번호일 수도 있어서, 모두 0으로 끝나거나 되풀이되거나 하나씩 커지면 다른 칸을 먼저 봐요. */
function serialColumns(rows, cols, apple) {
  const sure = [], seven = [], tail = [], zeros = [], comma = [], broken = [];
  for (const i of cols) {
    const found = [];
    let named = false, z = 0, b = 0, c = 0;
    rows.forEach((r, k) => {
      const ws = r.words[i] || [];
      for (const w of ws) if (w.k === 'unit') found.push({ u: w, k });
      named = named || (ws.some((w) => w.k === 'unit') && ws.some((w) => w.k === 'name' && w.c !== 'O'));
      if (ws.some((w) => w.k === 'zero' && !w.digits.endsWith('00') && !BIRTH.test(w.digits)) && !apple[k][i]) z += 1;
      if (ws.some((w) => w.k === 'short') || BROKEN.test(r.cells[i] || '')) b += 1;
      if (COMMA.test(r.cells[i] || '') && !/00$/.test(r.cells[i])) c += 1;
    });
    if (named || found.some(({ u }) => u.raw || u.brand === 'apple')) sure.push(i);
    else if (found.length) {
      const v = found.map(({ u }) => u.number);
      // 폰 값은 330만 원을 안 넘어요. 우연히 모두 0으로 끝난 번호(8069850 · 6267250)는 금액이 아니에요
      const money = v.length > 1 ? v.every((n) => n.endsWith('0') && (n.endsWith('00') || Number(n) < 3300000)) || new Set(v).size < v.length || v.every((n, k) => !k || Number(n) - Number(v[k - 1]) === 1) : v[0].endsWith('00');
      // 아이폰 줄에도 있는 일곱 자리는 금액이에요
      if (found.some(({ k }) => apple[k][i])) continue;
      (money ? tail : seven).push({ i, round: v.every((n) => n.endsWith('00')), n: v.length });
    } else if (z) zeros.push(i);
    else if (b) broken.push(i);
    else if (c) comma.push(i);
  }
  const best = [...sure, ...seven.map((x) => x.i)];
  const amounts = tail.map((x) => x.i);
  if (best.length) return { serial: best, unsure: new Set(best.length > 1 ? seven.map((x) => x.i) : []), many: true, amounts };
  if (zeros.length === 1 && tail.every((x) => x.round)) return { serial: zeros, unsure: new Set(), amounts };
  // 0으로 끝나는 칸뿐이에요. 여러 줄이 모두 00으로 끝나거나 번호 칸이 비어 있으면 금액이에요
  const left = tail.filter((x) => !x.round || (x.n < 2 && !rows.some((r) => r.cells.some((c, i) => i !== x.i && i < r.cells.length && (!c || /^\d{1,3}$/.test(c))))));
  if (left.length) return { serial: left.map((x) => x.i), unsure: new Set(left.filter((x) => x.round || left.length > 1).map((x) => x.i)) };
  if (tail.length) return { serial: [], unsure: new Set(), amounts };
  if (broken.length) return { serial: broken.slice(0, 1), unsure: new Set() };
  return { serial: comma.slice(0, 1), unsure: new Set(comma) };
}

// ───────── 글 전체 ─────────

const LABEL = /^\s*(모델명?|기종|단말기명?|기기명|상품명|색상|컬러|용량)\s?:\s?(.{1,120})$/;
const LABEL_KEY = { 입고처: 'supplier', 매입처: 'supplier', 거래처: 'supplier', 통신사: 'carrier', 매장: 'place', 위치: 'place' };
const LABELS = new RegExp(`(?<![가-힣])(${Object.keys(LABEL_KEY).join('|')})\\s?:\\s?`, 'g');
const LABEL_CELL = /^\s*(?:거래처|입고처|매입처|통신사|매장|위치|모델명?|기종|단말기명?|기기명|상품명|색상|컬러|용량|일련번호)\s?:/;
const DOUBTS = ['zero', 'money', 'above', 'ask'];
/** 떨어져 적은 갈래가 든 이름의 까닭: 'plus'는 물어요. 'dot'은 글머리 표시일 때가 많은 '+' 칸이라 노란 글만이에요. */
const kindDoubt = (own) => (own.some((w) => w.apart) ? ['plus'] : own.some((w) => w.dot) ? ['dot'] : []);
/** 그 줄에 보여 줄 까닭들. `asks`가 있으면 'ask' 대신 그것이에요: 취소 · 반품 이야기인 줄 알고 넘기면 S26+가 S26으로 들어가요. 글에 그런 말도 있으면(cancel) 둘 다예요. */
export const whysOf = ({ doubt = [], asks, cancel }) => (asks ? [...doubt.filter((d) => d !== 'ask'), ...new Set([...asks, ...(cancel ? ['ask'] : [])])] : doubt);

/**
 * 붙여 넣은 글 → `{rows, bad, dup, cut, tracking, said, few, shops, unplaced}`. dup: 겹친 번호 수, cut: 한도를 넘어 못 넣은 수, tracking: 처음 찾은 운송장 번호, said: 글에 적힌 모두 몇 대,
 *   shops: 한 줄에 둘 넘게 적혀 어느 것인지 모르는 매장들(매장을 비운 폰이 있을 때만). unplaced: 글에 적혔는데 그리로 간 폰이 없는 매장들(매장을 비운 폰이 있을 때만).
 *   few: 모델 줄에 적힌 대수와 그 아래에서 읽은 수가 다른 모델들 `[{text, said, got}]`(said가 있으면 비워요). 다른 색 · 용량과, 나중에 더 보낸 번호는 안 세요.
 * rows: `{line, brand, number, raw, format, code, gtin, name, carrier, defect, cost, supplier, place, note, doubt}`(나온 차례, 같은 번호는 한 번).
 *   name은 모델·색으로 보이는 말만이고, 나머지 말은 note예요. 거래처를 카톡의 보낸 사람 이름에서 찾은 줄에는 `sender: true`가, 카톡 대화인데 보낸 사람으로 거래처를 못
 *   정한 줄에는 `stranger: true`가 더 있어요(지난번 거래처로 말없이 넣지 말고 물어 주세요). 어느 폰의 운송장인지 알면 그 줄에 `tracking`이 더 있어요(여럿이면 ', '로 이어요).
 *   글에는 있는데 어느 줄의 `tracking`에도 없는 운송장만 모두의 것으로 보세요. 표의 비고 칸에 글이 있으면 그 글만 `noteCell`에도 있어요(note에는 줄에 덧붙인 말과 다른 칸의 모르는 말도 섞여요).
 *   doubt: 'zero'(앞의 0이 빠진 것 같아 채웠어요) · 'money'(금액일 수도 있어요) · 'above'(모델이 안 적혀서 위 줄 모델로 봤어요. 위 줄의 모델을 못 읽었으면 name이 비어요) ·
 *   'ask'(취소 · 정정 · 문의 같은 말이나 다른 거래처 이야기가 곁에 있거나, 통신사 · 색 · 원가를 하나로 못 정해 비웠거나, 다른 것의 번호일 수 있어요. 원래 글을 봐야 해요).
 *   떨어져 적은 '+' · U가 모델의 것인지(S26 · S26+) 모르는 줄에는 `asks`가 더 있어요: ['plus'], 다른 까닭도 있으면 ['plus', 'ask']. 보여 줄 까닭은 whysOf가 골라요.
 * bad: `{line, text, why}` 번호가 있어야 하는데 못 읽은 줄. why: 'length'(자릿수가 달라요) · 'none'(번호 칸이 비었어요) · 'out'(이미 나간 폰이에요) ·
 *   'tracking'(둘째부터의 운송장 번호. text는 '운송장 '과 숫자예요) · 'ship'(운송장으로 보이는데 못 읽은 것이 있어요. text는 '운송장 번호') · 'cell'(엑셀이 1.23457E+11로 줄인
 *   송장번호 칸. text는 '송장번호 칸'). 둘 다 글마다 한 번이에요 · 'rrn'(주민번호처럼 보여서 뺐어요. 손님 값일 수 있어서 text는 모델 말과 몇 번째 줄인지만이에요: 'S26 256 블랙 · 2번째 줄(글은 가렸어요)').
 * opt.names: 서버가 아는 모델명들(모양이 일련번호 같아도 모델명이면 번호로 세지 않아요). opt.suppliers · opt.places: 아는 입고처 · 매장
 *   이름들(글에 있으면 supplier · place로 가요).
 */
export function readStock(text, opt = {}) {
  return readAll(text, opt, null);
}

/** 모델명을 괄호와 빈칸에서 나눈 조각도 모델 말이에요. '256G)'처럼 용량인 조각은 빼요. */
const namesOf = (opt) => new Set((opt.names || []).flatMap((n) => [n, String(n).split('(')[0], ...String(n).split(/[\s()]+/).filter((w) => w.length > 4)]).map(squeeze).filter((w) => w && !SIZE.test(w)));
const startOf = (text) => tidy(text).slice(0, 1000000).replace(/[\uE000-\uF8FF]/g, ' ');
/** 따옴표로 싼 칸의 줄바꿈을 `by`로 이은 글. */
const joined = (all, by) => all.replace(/(^|[\t\n])"((?:[^"]|"")*)"(?=[\t\n]|$)/g, (m, a, b) => a + b.trim().replace(/\s*\n\s*/g, by).replace(/""/g, '"'));

/** 붙인 글을 시트로 바꾼 글(쉼표 · 세로줄로 나눈 표도 탭으로 나뉘어요). 줄 차례는 `rows[].line`과 같고, 표가 없으면 빈 글이에요. */
export function tableText(text, opt = {}) {
  const all = sheeted(startOf(text), namesOf(opt));
  return all.includes('\t') ? joined(all, ' ') : '';
}

/** `readStock`의 속. `box`(번호 칸이 주는 빈 배열)가 있으면 금액 · 이미 나간 폰을 가리지 않고, 줄마다 번호(`unit`)와 못 읽은 글을 나온 차례로 담아요. */
function readAll(text, opt, box) {
  const names = namesOf(opt);
  const known = knownIn({ supplier: opt.suppliers, place: opt.places });
  let all = sheeted(startOf(text), names);
  const saved = isSaved(all, names, known);
  if (all.includes('"')) all = all.replace(WRAPPED, (m, head, said) => { const h = headOfChat(`${head}.`, names, known, true, true, saved); return h && h.n ? head + said.replace(/""/g, '"') : m; });
  // 시트의 칸 안 줄바꿈: 따옴표로 싸인 칸이라 한 줄로 이어요
  if (all.includes('\t')) all = joined(all, NEWLINE);
  // turns: 줄마다 몇 번째 사람 차례인지(카톡 대화에서 말한 사람이 바뀔 때마다 하나씩 늘어요), whos: 줄마다 보낸 사람(대화 제목은 undefined)
  const turns = [], whos = [], notices = [], rough = all.split('\n').map((l) => l.replace(AIM, ''));
  let who = null, turn = 0, from = null, last = rough.length - 1;
  while (last > 0 && !rough[last].trim()) last -= 1;
  const headed = (l, i, sure) => headOfChat(l, names, known, sure, i < last, saved), sure = rough.some((l, i) => { const head = headed(l, i, false); return head && head.n && head.level < 4; });
  const lines = unnumber(rough.map((l, i) => {
    const head = headed(l, i, sure);
    if (head && head.n) {
      if (who !== null && head.who !== who) turn += 1;
      who = head.who;
      l = l.slice(head.n);
    } else if (isNotice(l)) notices.push(i);
    if (head) from = head.level === 5 && head.who.includes(':') ? '' : head.who;
    turns.push(turn);
    whos.push(!head && CHAT_TITLE.test(l) ? undefined : from);
    return l;
  }));
  if (who !== null) for (const i of notices) lines[i] = GONE;
  const either = box ? [] : hideAccounts(lines); // 송장인지 계좌인지 모르는 번호가 있는 줄들
  shipLines(lines);
  const swaps = box ? [] : swapLines(lines, turns, (a, b) => {
    const end = wordsOf(a, names, known).filter((w) => w.k === 'unit' || w.c === 'M').pop(), on = wordsOf(b, names, known);
    return !!end && end.k === 'unit' && !!on.length && on[0].k === 'unit' && !on.some((w) => w.c === 'M'); // 제 모델이 적힌 번호는 따로 온 폰이에요
  });
  const seq = [];
  const bad = [];
  const labels = [];
  const saids = [];
  let skipSum = false, ours = null;
  const forms = []; // 줄마다 모델:이면 'M', 일련번호:면 'N'
  const parcels = new Set(), ships = []; // ships: 적힌 줄마다의 운송장
  let taken = 0;
  const parcel = (no, text) => {
    const n = text.replace(/\D/g, ''), more = parcels.size && !parcels.has(n);
    parcels.add(n);
    ships.push({ line: no, n });
    taken += 1;
    if (more) bad.push({ line: no, text: `운송장 ${n}`, why: 'tracking' });
  };
  // 운송장으로 보이는데 못 읽은 것이 있다고 한 번만 말해요. 계좌일 수도 있어서 숫자는 안 적어요. cell: 엑셀이 줄인 칸
  const oddShip = (no, why) => {
    taken += 1;
    if (!bad.some((b) => b.why === why)) bad.push({ line: no, text: why === 'cell' ? '송장번호 칸' : '운송장 번호', why });
  };
  const shipOf = (no, cell) => { if (shipShort(cell)) oddShip(no, 'ship'); return shipCell(cell); };
  for (const no of either) oddShip(no, 'ship');
  let heard = null; // 다른 모델을 이야기한 줄(S26 512 하나 더 보내 주세요). 그 아래 번호가 위 모델을 물려받으면 물어요
  // 못 읽은 줄은 줄마다 하나예요
  const missed = new Set();
  const miss = (line, s, why) => { if (!missed.has(line)) { missed.add(line); bad.push({ line, text: clean(s), why }); } };
  const unit = (line, u, more) => seq.push({ ...blankUnit(line, u), turn: turns[line - 1], heard, ...more, doubt: [...(u.doubt || []), ...((more && more.doubt) || [])] });

  const talked = new Set(); // 이야기에 나온 매장들. 그리로 간 폰이 없으면 unplaced로 말해요
  const twos = [], shopsIn = (s) => (known ? [...new Set(known.all(s).filter((x) => x.key === 'place').map((x) => x.name))] : []); // twos: 한 줄(칸)에 매장이 둘이라 어느 것인지 모르는 줄 [줄, 매장들]
  // 짝들을 차례에 넣어요. 번호가 하나라도 들어갔으면 true
  function place(no, groups, line, asking = ASKING.test(line)) {
    let any = false;
    for (const g of groups) {
      for (const u of g.units) unit(no, u, { name: g.text, own: g.name, part: g.part, novel: g.novel && g.name.some(hasCap), alien: g.alien, maker: g.maker, carrier: g.carrier, defect: g.defect, note: g.note, supplier: g.supplier, place: g.shops ? '-' : g.place, gtin: g.eans.length === 1 ? g.eans[0] : null, doubt: asking ? ['ask'] : [] });
      if (g.shops && g.units.length) twos.push([no, g.shops]);
      any = any || g.units.length > 0;
    }
    if (any && groups.some((g) => g.wrong)) miss(no, line, 'length');
    return any;
  }

  /** 손님 값과 링크를 지운 줄. 운송장 번호는 꺼내 둬요. top: 표의 머리줄. */
  function safe(no, line, top) {
    const alone = !line.includes('\t');
    const dig = (s) => {
      // 택배사나 '송장'을 이 줄(시트면 그 칸)이나 바로 위아래 줄에 적었는지
      const said = () => [...s.matchAll(SHIP)].some((m) => m[1]) || (alone && [-1, 1].some((step) => shipWho(lines[nearBy(lines, no - 1, step)])));
      let out = shipIn(s.replace(SHIP_FOR, '$1'), (n) => parcel(no, n)).replace(TRACKING, (all, n) => { parcel(no, n); return hole(all); }).replace(SHIP_ODD, (all, n) => {
        const digits = n.replace(/\D/g, '');
        if (digits.length < 8 || NOT_SHIP.test(n)) return all;
        if (isParcel(n)) parcel(no, n); else { taken += 1; bad.push({ line: no, text: `운송장 ${digits}`, why: 'length' }); }
        return hole(all);
      }).replace(SHIP_ELSE, (all, a, b) => {
        if (NOT_SHIP.test(a || b) || !/\d{4}|\d(?:\D?\d){8}/.test(DATES.reduce((t, r) => t.replace(r, ' '), a || b))) return all;
        oddShip(no, 'ship');
        return hole(all);
      }).replace(SHIP_TAIL, () => { oddShip(no, 'ship'); return GONE; });
      if (shipLeft(out) && said()) oddShip(no, 'ship');
      if (isShrunk(out) && said()) { oddShip(no, 'cell'); out = out.replace(SHRUNK, GONE); }
      return out;
    };
    line = top ? shipParts(line.split('\t'), top).map(dig).join('\t') : dig(line);
    if (isVague(line)) {
      // 어느 폰인지 알게 모델 · 용량 · 색으로 읽히는 말만 남겨요. 모르는 말은 손님 이름일 수도 있어요
      const phone = textOf(wordsOf(hide(line), names, known).filter((w) => isName(w) && (w.c === 'M' || w.c === 'C' || (w.c === 'D' && (hasCap(w) || /^\d{1,2}$/.test(w.text))))), 60);
      miss(no, `${phone ? `${phone} · ` : ''}${no}번째 줄(글은 가렸어요)`, 'rrn');
      // 번호 칸에는 적힌 그대로 줘요: 화면이 가리고 뺐다고 말해요
      if (box) for (const [text] of line.matchAll(RRN_LIKE)) if (isVague(text)) box.push({ line: no, after: 0, text });
    }
    line = hide(line);
    // 집 주소와, 지운 값 바로 곁의 손님 이름. 비고에 남으면 재고와 폰클 파일까지 가요
    const road = line.replace(SIDE_ROAD, '$1$2$3'), h = (STREET.test(road) || /\d\s?(?:[호층동]|단지)/.test(road)) && addrIn(road, false, false);
    // 주소 속의 동네 · 길 이름이 매장 이름과 같을 수 있어요(시험점 · 시험로 34). '점'까지 적었거나 숫자가 든 이름(시험동 2호점)은 진짜 매장이에요
    const area = (w) => w.key === 'place' && !/\d|[점장]$/.test(w.said), inHome = (w) => w.k === 'cut' || (w.k === 'known' ? area(w) : isName(w) && w.c !== 'M' && w.c !== 'C' && !hasCap(w));
    // 주소 뒤에 남은 (시험동)이 매장 이름과 같으면 그 집의 동네예요. 주소보다 앞에 적은 것은 매장이에요
    const noHood = (s) => (known ? s.replace(HOODS, (all) => (known.all(all).some(area) ? ' ' : all)) : s);
    if (h && (STREET.test(h.v) || ROOM.test(h.v))) {
      if (wordsOf(h.v.replace(ZIP_ENDS, ''), names, known).every(inHome)) {
        const rest = road.slice(h.b).replace(/^(?:호실?|층|동)(?![가-힣])/, '').replace(HOME_END, (all, home) => (wordsOf(home, names, known).every((w) => w.k === 'cut' || (isName(w) && (w.c === 'O' || w.c === 'W') && (BUILDING.test(w.text) ? !/점$/.test(w.text) : !hueless(w.text)))) ? '' : all));
        line = road.slice(0, h.a).replace(ZIP_BEFORE, '') + GONE + noHood(rest.replace(ZIP_AFTER, ''));
      } else if (noHood(road.slice(h.a)) !== road.slice(h.a)) line = road.slice(0, h.a) + noHood(road.slice(h.a));
    } else if (line.includes(GONE) || SIDE_ROAD.test(line) || /(?<!\d)\d{5}(?!\d)/.test(line)) line = line.replace(LOT_HOOD, (all, lot, hood) => lot + noHood(hood));
    if (!line.includes(GONE)) return line;
    const drop = (name) => isGuest(name) && !(known && known.has(name));
    return line.replace(GUEST_BEFORE, (m, a, name, b) => (drop(name) ? `${a}${b}` : m)).replace(GUEST_AFTER, (m, a, name) => (drop(name) ? a : m));
  }

  /** 위에 모델이 적힌 줄이 있는지. 줄마다 묻는 것이라 이미 본 곳은 다시 안 봐요. */
  let looked = 0, modelled = false, watch = false, titled = false; // watch: 바로 위의 모델이 워치인지, titled: 그 모델을 번호 없이 따로 한 줄에 적었는지
  function modelAbove() {
    for (; looked < seq.length; looked += 1) {
      const own = seq[looked].own || [];
      modelled = modelled || own.length > 0;
      if (own.some((x) => x.c === 'M')) { watch = own.some((x) => WATCH.test(x.text)); titled = seq[looked].t === 'name'; }
    }
    return modelled;
  }

  function textRow(no, rawLine) {
    const mixed = rawLine.endsWith(MIXED);
    let line = unfence(mixed ? rawLine.slice(0, -1) : rawLine);
    if (!line.trim()) return;
    line = line.trim();
    const mark = line.match(OUR_HEAD);
    if (mark) { ours = Number(mark[1]); return; }
    if (line === OUR_SUM) { skipSum = true; return; }
    if (skipSum && line.startsWith('·')) return;
    skipSum = false;
    // 갈래만 한 줄에 적은 글(S26 ↵ + ↵ 256 ↵ 블랙)
    const last = KIND_CELL.test(line) && seq[seq.length - 1];
    if (last && last.t === 'name' && !last.part && genAt(last.own, last.own.length - 1)) {
      last.own = joinKinds([...last.own, ...(line.includes('+') ? [{ k: 'plus' }] : wordsOf(line, names))]).map((w) => (/^[A-Z]$/i.test(line) && w.text === line ? { ...w, apart: true } : w));
      return;
    }
    const below = modelAbove();
    // 02 1234567은 서울 전화 모양이지만, 모델 아래 줄의 맨 앞에 적은 두 자리는 차례예요. 전화일 수도 있어서 물어요
    const order = below && /^0[1-9] \d{7}(?!\d)/.test(line);
    line = safe(no, order ? line.slice(3) : line).replace(/(:)?\s*\t+/g, (m, colon) => (colon ? ': ' : ' / ')); // '거래처:'의 옆 칸은 그 값이에요
    if (!/[\p{L}\p{N}]/u.test(line)) {
      const buried = !box && below && BURIED.test(rawLine);
      if (buried || /#{4,}/.test(line)) seq.push({ t: 'short', line: no, turn: turns[no - 1], text: buried ? rawLine.replace(/\d{7}/, '') : line, sure: true });
      return;
    }
    // 한 줄에 쉼표 찍힌 일곱 자리만 있으면(시트의 한 칸) 번호예요. 00으로 끝나면 금액이고요
    const comma = line.trim();
    if (COMMA.test(comma) && (box || !comma.endsWith('00'))) { unit(no, unitOf({ brand: 'samsung', number: comma.replace(/,/g, '') }, null, null), { doubt: ['money'] }); return; }

    line = takeLabels(no, line);
    if (!/[^\s\uE000-\uF8FF]/.test(line)) return;
    const label = line.match(LABEL);
    const key = label && (/^(?:색상|컬러|용량)$/.test(label[1]) ? 'C' : 'M');
    if (key === 'M' || /^\s*(?:일련\s?번호|시리얼|S\/?N)\s?:/i.test(line)) forms[no] = key || 'N';
    let words = wordsOf(label ? label[2] : line, names, known);
    // 이름표가 붙은 값은 모르는 말이어도 그 칸의 말이에요
    const age = key === 'M' && !words.some(aged) ? words.find((w) => isName(w) && w.c === 'D' && AGE.test(w.text)) : null; // 모델: 17
    if (key) words = words.map((w) => (w.k === 'name' && (w.c === 'O' || w.c === 'W' || w === age) ? { ...w, c: key } : w));
    // 보낸 곳(시험점에서)이거나, 묻고 빼는 말이거나, 연락처면 아니에요. 화살표 앞의 매장은 받는 매장이 따로 없을 때만이에요(시험점 → 거래처). '시험점 출고'는 어느 쪽인지 몰라요
    if (known && !box && !line.includes(GONE) && !ASKING.test(line) && !AWAY_SHOP.test(line)) words.forEach((w, k) => {
      if (w.key !== 'place') return;
      const next = words[k + 1];
      if (next && next.arrow ? !words.slice(k + 2).some((x) => x.key === 'place') : w.way !== 'from' || !LEFT.test(line)) talked.add(w.name);
    });
    const under = words.some((w) => w.c === 'W' && SPOT.test(w.text)) && below;
    const groups = groupsOf(words, watch).map((g) => finish({ ...g, sheet: !!box, under, titled: below && titled }));
    if (box) loosen(no, words, new Set(groups.flatMap((g) => g.gone)));
    if (place(no, groups, line, order || mixed || undefined)) return;
    // 모델이 적힌 줄이나 모델 아래 줄이면, 같은 모델이 다른 줄에 있어도 못 읽었다고 알려요
    const g = groups[0];
    if (!box && (g.wrong || BURIED.test(rawLine) || (g.model && ORDERED.test(rawLine)) || leftover(words)) && (g.model || below)) g.wrong = g.lost = true;
    textLine(no, line, words, g);
  }

  /** 번호 칸에서 못 읽은 글(자릿수가 다른 숫자 · R58N12 같은 옛 번호)을 `box`에 담아요. `after`: 그 줄에서 앞에 나온 번호 수.
   *  쉼표로 나눈 토막마다 봐요: 번호 같은 것뿐이면 짧은 조각은 띄어 쓴 하나로(r58 n12), 긴 것은 저마다, 다른 말이 섞였으면 번호 같은 낱말만요.
   *  읽은 번호가 같이 있으면 번호 같은 것뿐인 토막에서만 담아요(모델 · 창고 자리와 헷갈려요). `gone`: 그 줄의 모델과 어긋나 뺀 번호들(아이폰17 0000001). */
  function loosen(no, words, gone) {
    let after = 0, part = [];
    const add = (text, weak = false) => box.push({ line: no, after, text, weak });
    const flush = () => {
      const rest = part.filter((w) => w.k !== 'unit'), plainly = rest.every(bitOf), sure = rest.length < part.length || rest.some((w) => solid(bitOf(w)));
      const one = sure ? '' : !plainly ? spaced(rest) : rest.length === 1 || rest.some((w) => bitOf(w).length < 5) ? rest.map(bitOf).join('') : '';
      const more = sure && plainly ? spaced(rest.filter((w) => !solid(bitOf(w)))) : ''; // 0000001 000 0002
      if (one) { if (one.length > 2) add(one); } else {
        for (const w of part) {
          const t = bitOf(w);
          if (w.k === 'unit') { if (gone.has(w.number)) add(w.number, isRound(w)); else after += 1; }
          else if (!sure && plainly) add(t);
          else if (w.k === 'zero' ? !t.endsWith('00') && !SHORT_DATE.test(t) : w.k === 'short' || solid(t) || ((!sure || plainly) && t.length > 4 && /\d.*\d/.test(t))) add(t);
        }
        if (more) add(more);
      }
      part = [];
    };
    for (const w of words) if (w.k === 'cut') flush(); else part.push(w);
    flush();
  }

  // 탭으로 나뉜 줄이 이어지면 표예요. 이름표가 든 줄(거래처: … 탭 …)은 표가 아니고요
  const tabbed = (l) => l.includes('\t') && !l.split('\t').some((c) => LABEL_CELL.test(c));
  let sheet = null; // 앞 표의 칸 쓰임. 빈 줄 뒤에 머리줄 없이 이어지는 표가 있어요
  for (let i = 0; i < lines.length; i++) {
    const flat = flatTable(i);
    if (flat) { readTable(flat.rows); i = flat.end; } else if (tabbed(lines[i])) {
      const rows = [];
      let ship = -1, top = null; // ship: 송장번호 칸, top: 머리줄
      for (; i < lines.length && tabbed(lines[i]); i += 1) {
        const cells = lines[i].split('\t');
        // 운송장이 든 줄은 머리줄이 아니라 이름과 값을 번갈아 적은 줄이에요(일련번호 | … | 송장번호 | …)
        if (topOf(cells) && !cells.some(hasParcel)) { ship = cells.findIndex(isShip); top = cells; } else if (cells[ship]) cells[ship] = shipOf(i + 1, cells[ship]);
        const before = taken, got = lines[i].trim() ? rowsOf(i + 1, cells.join('\t'), top) : [];
        // 송장만 적은 줄은 폰의 줄이 아니라서, 번호가 없다고 하지 않아요
        if (taken === before || !got.every((r) => r.cells.every(shipTalk))) rows.push(...got);
      }
      i -= 1;
      readTable(rows);
    } else textRow(i + 1, lines[i]);
  }

  /** 표의 한 줄 → `[{no, cells}]`. 두 줄 칸끼리 줄 수가 같으면(색 두 줄 · 번호 두 줄) 줄마다 나눠요. */
  function rowsOf(no, line, top) {
    const cells = cellsOf(safe(no, line, top));
    const parts = cells.map((c) => c.split(NEWLINE).map((x) => x.trim()).filter(Boolean));
    const n = Math.max(...parts.map((p) => p.length));
    const same = parts.filter((p) => p.length === n);
    if (n > 1 && same.length > 1 && same.some((p) => p.every((x) => wordOf(x, names).k === 'unit'))) return Array.from({ length: n }, (_, k) => ({ no, cells: parts.map((p) => (p.length === n ? p[k] : p.join(' '))) }));
    return [{ no, cells: parts.map((p) => p.join(' ')) }];
  }

  /** 칸마다 한 줄씩 붙은 표(머리줄 말이 셋 넘게 한 줄씩 이어진 글). 줄 수가 맞고 번호 칸 자리에 번호가 있는 데까지만 표로 봐요. */
  function flatTable(i) {
    let n = 0;
    while (n < 20 && i + n < lines.length && lines[i + n].length < 20 && !lines[i + n].includes('\t') && headKey(lines[i + n])) n += 1;
    const keys = n > 2 ? headOf(lines.slice(i, i + n)) : null;
    const at = keys ? keys.indexOf('serial') : -1;
    if (at < 0) return null;
    const rows = [{ no: i + 1, cells: lines.slice(i, i + n).map((l) => l.trim()) }];
    let end = i + n - 1;
    const values = [], ship = lines.slice(i, i + n).findIndex(isShip);
    for (let k = i + n; k < lines.length && !lines[k].includes('\t'); k++) if (lines[k].trim()) values.push(k);
    for (let k = 0; k + n <= values.length; k += n) {
      const chunk = values.slice(k, k + n);
      if (wordOf(lines[chunk[at]].trim(), names).k !== 'unit') break;
      const had = ships.length;
      rows.push({ no: chunk[at] + 1, cells: chunk.map((c, x) => safe(c + 1, x === ship ? shipOf(c + 1, lines[c]) : lines[c]).trim()) });
      for (const x of ships.slice(had)) x.line = chunk[at] + 1; // 그 폰의 칸이에요
      end = chunk[n - 1];
    }
    return rows.length > 1 ? { rows, end } : null;
  }

  /** 이어진 표 줄들. 머리줄이 나올 때마다 새 표예요. 이름과 값을 번갈아 적은 줄은 이름 | 값 줄들로 펴요(tag: 이름의 쓰임). */
  function readTable(rows) {
    let from = 0, head = null, cards = [];
    const flat = [], flush = () => { for (const c of cards) flat.push(...(c || [])); cards = []; };
    rows.forEach((r, k) => {
      const pairs = pairsOf(r, rows[k + 1], head);
      if (!pairs) { flush(); flat.push(r); head = topOf(r.cells) || head; return; }
      let n = -1; // 같은 이름이 한 줄에 또 나오면(모델 | … | 모델 | …) 나란한 두 폰이에요
      for (const [key, name, value] of pairs) {
        if (name === pairs[0][1]) n += 1;
        if (value || !key) (cards[n] = cards[n] || []).push({ no: r.no, tag: key, cells: value ? [name, value] : [name] });
      }
    });
    flush();
    rows = flat;
    if (!rows.length) return;
    const again = (k) => rows[k].tag && rows[k].cells[0] === rows[from].cells[0] && rows.slice(from, k).some((r) => r.tag === 'serial'); // 다음 폰의 이름 | 값
    for (let k = 1; k <= rows.length; k++) if (k === rows.length || topOf(rows[k].cells) || again(k)) { onePart(rows.slice(from, k)); from = k; }
  }

  /** 머리줄의 칸 쓰임. 번호가 든 줄은 칸 이름 같은 말(매장 · 번호)이 섞였어도 머리줄이 아니에요. */
  function topOf(cells) {
    const keys = headOf(cells);
    return keys && !cells.some((c, i) => c && !keys[i] && wordsOf(c, names, known).some((w) => w.k === 'unit' && !isRound(w))) ? keys : null;
  }

  /** 이름과 값을 번갈아 적은 줄(거래처 | 가상거래처 | 입고일 | 날짜)이면 `[[쓰임, 이름, 값]…]`, 아니면 null. 머리줄이나 폰이 적힌 줄(매장 | 17프로 | QW3…)과 헷갈리지 않게,
   *  이름에 맞는 값이 하나라도 있거나 이름 바로 아래가 다른 글이 아닐 때만요. `head`: 위 머리줄의 칸 쓰임. */
  function pairsOf(row, next, head) {
    const at = row.cells.map((c, i) => i).filter((i) => row.cells[i]), out = [];
    const cell = (k) => row.cells[at[k]] || '', lettered = (s) => /\p{L}/u.test(s), is = (key, list) => list.split(' ').includes(key), named = (s) => (SUM.test(s) ? null : headKey(s)), titled = (s) => named(s) || PEOPLE.test(squeeze(s)); // 합계 줄은 이름과 값이 아니에요
    const look = (s) => { const ws = wordsOf(s, names, known), some = (t) => ws.some(t); return { some, model: some((w) => w.c === 'M'), phone: some((w) => w.k === 'zero' || w.k === 'short' || (w.k === 'unit' && !isRound(w))) }; };
    let fit = false, clear = !headOf(row.cells), last = null;
    for (let k = 0; at.length > 1 && k < at.length; k++) {
      const name = cell(k), value = titled(cell(k + 1)) ? '' : cell(k + 1);
      // 모델이나 번호가 든 칸(S26 256 블랙 7654321 고객 김가상)은 '고객'이 적혔어도 이름표가 아니라 폰이에요
      const key = named(name) || (PEOPLE.test(squeeze(name)) && (isPerson(value) || value.includes(GONE)) && !look(name).phone && !look(name).model ? 'other' : null);
      if (key && ((head && head[at[k]] === key) || (!value && at[k + 1] === at[k] + 1))) return null; // 칸 이름이 나란하면 머리줄이에요
      if (!key) {
        // 이름이 아닌 칸은 제목이나 모르는 이름(작성일 | 날짜), 거래처 뒤의 날짜만요. 값이 여럿이면(매장 | 1호점 | 2호점) 어느 것인지 몰라요
        const { model, phone } = look(name);
        if (model || phone || (lettered(name) ? lettered(value) || k + 1 >= at.length : !is(last, 'supplier carrier place'))) return null;
      }
      last = key;
      const below = (next && key && next.cells[at[k]]) || '';
      if (below && !titled(below) && (value ? lettered(below) && !wordsOf(below, names, known).some((w) => w.k === 'unit' || w.c === 'M') : true)) clear = false;
      if (!value) { out.push([key, name, '']); continue; }
      const { some, model, phone } = look(value);
      if ((phone && !is(key, 'serial maybe cost')) || (model && !is(key, 'model kind note')) || (key === 'carrier' && !carrierSaid(value) && !NOTHING.test(value))) return null;
      fit = fit || (key === 'model' ? model : is(key, 'serial maybe') ? phone : key === 'colour' ? some((w) => w.c === 'C') : key === 'capacity' ? some(hasCap) : key === 'carrier' || (key === 'other' ? !lettered(value) : some((w) => w.k === 'known' && w.key === key)));
      out.push([key, name, value]);
      k += 1;
    }
    return (fit || clear) && out.some(([key, , value]) => key && value) ? out : null;
  }

  /** 표의 위아래나 사이에 적은 거래처 · 통신사 · 매장 줄이면 이름표로 적어 두고 true. 입고일 · 담당 같은 줄도 폰이 아니라서 true예요. */
  function isTag({ no, tag, cells: [, value] }) {
    if (tag === 'other') return true;
    if (tag !== 'supplier' && tag !== 'carrier' && tag !== 'place') return false;
    if (!NOTHING.test(value)) labels.push({ line: no, key: tag, value: tag === 'carrier' ? carrierSaid(value) : clean(value).slice(0, TEXT_MAX) });
    return true;
  }

  /** 이름이 왼쪽에 있는 세로 표를 돌린 줄들, 세로 표가 아니면 null. */
  function turned(rows) {
    const side = rows.map((r) => headKey(r.cells[0])), full = (r) => r.cells.slice(1).some(Boolean);
    // 이름을 모르는 줄(결제 | 외상)이나 값이 빈 줄(비고 |)이 섞였어도, 아는 이름과 값이 있는 줄이 더 많으면 세로 표예요
    const plain = (c) => /^\p{L}\D{0,11}$/u.test(c) && wordsOf(c, names, known).every((w) => w.k === 'name' && w.c === 'O');
    const most = (test) => rows.filter(test).length * 2 > rows.length;
    if (!rows.every((r, k) => (side[k] || plain(r.cells[0])) && !r.cells.slice(1).some(headKey)) || !most((r, k) => side[k]) || !most(full) || !headOf(rows.map((r) => r.cells[0]))) return null;
    // 번호가 딴 이름의 줄에 있으면(매장 | QW3…) 줄마다 폰인 표예요
    if (rows.some((r, k) => !/^(?:serial|maybe|cost|other)$/.test(side[k]) && r.cells.some((c, i) => i && c && wordsOf(c, names, known).some((w) => w.k === 'unit' && !isRound(w))))) return null;
    const at = Math.max(0, side.findIndex((k) => k === 'serial' || k === 'maybe')), width = Math.max(...rows.map((r) => r.cells.length));
    return [{ no: rows[0].no, cells: rows.map((r) => r.cells[0]) }, ...Array.from({ length: width - 1 }, (_, k) => ({ no: rows[at].no, cells: rows.map((r) => r.cells[k + 1] || '') })).filter((r) => r.cells.some(Boolean))];
  }

  function onePart(rows) {
    let keys = topOf(rows[0].cells), heads = keys && rows[0].cells;
    // 세로 표에 번호가 있으면 거래처 · 통신사 줄도 그 폰의 칸이고, 없으면 아래 번호들의 이름표예요
    const tall = !keys && rows.some((r) => /^(?:serial|maybe)$/.test(headKey(r.cells[0]))) && turned(rows);
    if (!tall) rows = rows.filter((r) => !isTag(r));
    const side = tall || (!keys && rows.length > 0 && turned(rows));
    if (side) onePart(side);
    if (side || !rows.length) return;
    let body = keys ? rows.slice(1) : rows;
    for (const r of rows) r.words = r.cells.map((c) => (c && !NOTHING.test(c) ? once(names, 'cell', c, () => wordsOf(c, names, known)).map((w) => ({ ...w })) : []));
    // 번호를 바꾼 두 칸(변경전 | 변경후)과, 화살표만 든 칸의 양쪽(번호 | → | 번호)은 둘 다 물어요
    const idIn = (r, i) => (r.words[i] || []).some((w) => w.k === 'unit' && !isRound(w)), ask = (r, at) => { if (at.every((i) => idIn(r, i))) for (const i of at) r.words[i] = r.words[i].map((w) => (w.k === 'unit' ? { ...w, doubt: [...(w.doubt || []), 'ask'] } : w)); };
    const said = (c) => c.replace(/[^가-힣A-Za-z]/g, ''), top = keys ? 0 : rows.findIndex((r) => r.cells.some((c) => NOW_ID.test(said(c)))), title = top < 0 ? [] : rows[top].cells.map(said);
    const now = title.findIndex((c) => NOW_ID.test(c)), was = title.findIndex((c, i) => i !== now && (WAS_ID.test(c) || (keys && keys[i] === 'serial')));
    if (now >= 0 && was >= 0 && rows.slice(top + 1).some((r) => idIn(r, was) && idIn(r, now))) {
      // 두 칸에 모델까지 적었으면 칸 이름은 두고 묻기만 해요
      if (!rows.some((r) => [was, now].some((i) => (r.words[i] || []).some((w) => w.c === 'M')))) {
        if (!keys) { heads = rows[top].cells; body = rows.filter((r, i) => i !== top); keys = heads.map(headKey); }
        keys = keys.map((k, i) => (i === was || i === now ? 'serial' : k));
      }
      for (const r of body) ask(r, [was, now]);
    }
    for (const r of body) {
      const at = r.cells.map((c, i) => i).filter((i) => r.cells[i] && !ONLY_TO.test(r.cells[i]));
      at.slice(1).forEach((k, n) => { if (r.cells.slice(at[n] + 1, k).some((c) => ONLY_TO.test(c)) || TO_END.test(r.cells[at[n]]) || TO_ON.test(r.cells[k])) ask(r, [at[n], k]); });
    }
    // 주소 칸은 칸째 버려요. 모두 매장 이름만 적은 칸이면 받는 매장이에요
    const shops = (i) => { const all = body.filter((r) => r.cells[i] && !NOTHING.test(r.cells[i])); return all.length > 0 && all.every((r) => r.words[i].length === 1 && r.words[i][0].key === 'place'); };
    if (keys) keys = keys.map((k, i) => (k === 'other' && /주소/.test(heads[i]) && shops(i) ? null : k));
    if (!keys) {
      heads = capsOf(rows);
      // 모퉁이 칸의 이름(구분 · 매장)은 옆으로 적힌 것의 이름일 수도 있어서, 아래 값이 모델 · 통신사 · 아는 매장이면 값을 믿어요
      if (heads) { body = rows.slice(1); keys = rows[0].cells.map((c, i) => (body.some((r) => (r.words[i] || []).some((w) => w.c === 'M' || w.k === 'known' || w.k === 'carrier')) ? null : headKey(c))); } else if (sheet && fits(sheet, rows)) ({ keys, heads } = sheet);
    }
    if (keys) sheet = { keys, heads, width: rows[0].cells.length };
    // 틀림없는 이름이 반을 넘는 열은 이름 칸이에요(앞줄의 이름을 지우기 전 칸으로 세요)
    const before = body.map((r) => r.cells), crowds = [];
    const crowd = (i) => {
      if (crowds[i] === undefined) { const all = before.map((cs) => cs[i]).filter(Boolean); crowds[i] = all.filter(isGuest).length * 2 > all.length; }
      return crowds[i];
    };
    for (const r of body) {
      // 손님이 적힌 줄(전화 · 주민번호가 있는 줄)이면 이름과, 칸을 나눠 적은 주민번호도 빼요. 칸 이름이 있거나 아는 말(민트 · 매장 이름)이면 그대로 둬요
      const born = (c) => BIRTH.test(c || '') && !SHORT_DATE.test(c);
      const guest = (c, i) => isPerson(c) && c.length < 4 && !(keys && keys[i]) && r.words[i].every((w) => w.k === 'name' && w.c === 'O') && (isGuest(c) || crowd(i));
      const back = r.cells.map((c, i, all) => !(keys && keys[i]) && /^[1-8]\d{6}$/.test(c) && born(all[i - 1]) && isRrn(all[i - 1] + c, all[i - 1], all[i - 1].slice(0, 2), ' ', c[0]));
      const person = r.cells.some(guest), other = r.words.some((ws, i) => !back[i] && ws.some((w) => w.k === 'unit' && !isRound(w)));
      // 생년월일 옆의 일곱 자리가 하나뿐인 번호면 주민번호 뒷자리인지 폰인지 몰라요. 모델이 적힌 줄이면 물어요
      const mystery = back.some(Boolean) && !other && r.words.some((ws) => ws.some((w) => w.c === 'M'));
      if (person ? r.cells.some((c) => c.includes(GONE) || born(c)) : back.some(Boolean) && !other && !mystery) {
        const gone = r.cells.map((c, i) => guest(c, i) || (!(keys && keys[i]) && born(c)) || (back[i] && !mystery));
        r.cells = r.cells.map((c, i) => (gone[i] ? '' : c));
        r.words = r.words.map((w, i) => (gone[i] ? [] : w));
      }
      if (mystery) r.words = r.words.map((ws, i) => (back[i] ? ws.map((w) => ({ ...w, doubt: ['ask'] })) : ws));
    }
    const plan = planOf(keys || [], heads || [], body);
    const nets = new Set(body.flatMap((r) => r.cells.map((c, i) => (/^(?:[SKL]|SKT?|KT|LGU?\+?)$/i.test(c) ? i : -1)))); // S · K · U로 적은 통신사 칸
    const kinds = new Set(body.flatMap((r) => r.cells.map((c, i) => (KIND_CELL.test(c) && !/^\(?[A-Z+]\)?$/i.test(c) ? i : -1)))); // 울트라 · 플러스를 적은 갈래 칸
    // 못 읽은 줄의 글은 적힌 그대로예요: 갈래 칸을 합친 뒤의 글이면 번호만 고쳐 다시 읽을 때 기본 모델이 돼요
    for (const r of body) { r.line = r.cells.filter(Boolean).join(' '); joinCells(r, keys || [], heads || [], nets, kinds); }
    const states = plan.map(() => ({ above: null, last: {} }));
    for (const r of body) {
      const ws = r.words.flat();
      // 표 위에 적은 글(구분 | 반품 · 제목 | 불량 폰)은 한 칸짜리 제목처럼 읽어요
      if (!keys && ws.some((w) => w.k === 'ask' || w.k === 'defect') && !ws.some((w) => w.k === 'unit' || w.k === 'zero' || w.k === 'short' || w.c === 'M' || w.c === 'C')) textRow(r.no, r.cells.filter(Boolean).join(' '));
      else tableRow(r, plan, states);
    }
  }

  /** 갈래만 적은 칸(S26 | 울트라 | 256 · S26 | + | 256)을 그 줄 모델의 세대 뒤에 붙여요. 비고로 가거나 버려지면 말없이 S26으로 들어가요.
   *  바로 옆 칸이 아니거나 한 글자뿐이면(U는 유플러스이기도 해요) 물어요. 모델 칸보다 앞의 '+'는 글머리 표시일 때가 많아서, 칸 이름이나 같은 칸의 다른 갈래(kinds)가
   *  있을 때만 붙이고 물어요. 없으면 봐 달라고만 해요. */
  function joinCells(r, keys, heads, nets, kinds) {
    if (r.cells.length < 60) r.cells.forEach((c, i) => {
      if (c.length > 8 || !KIND_CELL.test(c) || !(keys[i] == null || /^(?:model|status|kind|note)$/.test(keys[i])) || (nets.has(i) && /^U$/i.test(c))) return;
      // 세대까지만 적은 칸. 왼쪽에서 가까운 것부터 봐요
      const bare = (j) => { const ws = r.words[j] || [], g = ws.findIndex((w, k) => genAt(ws, k)); return ws.some((w) => isName(w) && KINDS.test(w.text)) || (ws[g + 1] && ws[g + 1].c === 'M') ? -1 : g; };
      const side = (step) => { let j = i + step; while (j >= 0 && j < r.cells.length && !r.cells[j]) j += step; return j; };
      const left = side(-1), right = side(1), short = c === '+' || SHORT_KIND.test(c);
      const j = [left, right, ...r.cells.keys()].find((k, n) => (n !== 1 || !short) && k !== i && bare(k) >= 0);
      const plus = /\+/.test(c), early = plus && j > i;
      if (j === undefined || (/^[A-Z]$/i.test(c) && j !== left)) return;
      const ws = r.words[j], g = bare(j);
      if (early && !heads[i] && !kinds.has(i)) { if (HAS_PLUS.test(ws[g].text)) ws[g] = { ...ws[g], dot: true }; return; }
      const apart = early || /^[A-Z]$/i.test(c) || !(j === left || j === right) || g < ws.length - 1 ? { apart: true } : null;
      const mine = plus ? [{ ...ws[g], text: `${ws[g].text}+`, c: 'M', ...apart }] : [ws[g], ...r.words[i].map((w) => ({ ...w, c: 'M', ...apart }))];
      const all = [...ws.slice(0, g), ...mine, ...ws.slice(g + 1)], at = keys[i] === 'model' ? i : j;
      r.words = r.words.map((w, k) => (k === at ? all : k === i || k === j ? [] : w));
      r.cells = r.cells.map((x, k) => (k === at ? r.cells[j] : k === i || k === j ? '' : x));
    });
  }

  /** 맨 윗줄이 열마다의 모델 · 통신사 · 매장 이름인 표인지(그 아래가 번호들이에요). 맞으면 윗줄의 칸들, 아니면 null. */
  function capsOf(rows) {
    const top = rows[0], at = top.cells.map((c, i) => i).filter((i) => top.cells[i]);
    if (rows.length < 2 || !at.length || top.words.some((ws) => ws.some((w) => w.k === 'unit' || w.k === 'zero' || w.k === 'short'))) return null;
    // 한 칸만 적혔고 아래 줄에 모델이 따로 있으면 그 줄들의 머리예요(■ SKT)
    if (at.length < 2 && rows.slice(1).some((r) => r.words.some((ws, i) => i !== at[0] && ws.some((w) => w.c === 'M')))) return null;
    let caps = 0;
    for (const i of at) {
      const below = rows.slice(1).map((r) => r.words[i] || []).filter((ws) => ws.length);
      const isCap = below.length > 0 && below.every((ws) => ws.every((w) => w.k === 'unit')) && capOf(top.words[i]);
      if (isCap) caps += 1; else if (!headKey(top.cells[i]) && (i !== at[0] || top.words[i].some((w) => w.c === 'M' || w.c === 'C'))) return null;
    }
    return caps ? top.cells : null;
  }

  /** 칸 이름이 모델 · 색 · 용량 · 통신사 · 매장 · 거래처면 그 값, 아니면 null. */
  function capOf(ws) {
    const g = finish({ words: ws || [], units: [] });
    return g.model || g.part || g.maker || g.carrier || g.place || g.supplier ? g : null;
  }

  /** 머리줄 없이 이어진 표가 앞 표와 같은 칸 차례인지: 칸 수가 같고, 번호 칸에 번호가 있어요. */
  function fits(s, rows) {
    const at = s.keys.map((k, i) => (k === 'serial' ? i : -1)).filter((i) => i >= 0), full = rows.filter((r) => r.cells.some(Boolean));
    if (rows[0].cells.length !== s.width || !at.length || !full.length) return false;
    const good = full.filter((r) => at.some((i) => (r.words[i] || []).some((w) => (w.k === 'unit' && !isRound(w)) || (w.k === 'zero' && !w.digits.endsWith('00'))))).length;
    const model = s.keys.indexOf('model');
    const blank = full.filter((r) => at.every((i) => !r.cells[i]) && model >= 0 && (r.words[model] || []).some((w) => w.c === 'M')).length;
    return good + blank > 0 && good + blank >= full.length / 2;
  }

  /** 칸마다의 쓰임을 정해요 → 나란한 표마다 하나씩 `{at: {model: [칸], …}, serial: [{i, unsure, cap}], rest: [칸]}`. */
  function planOf(keys, heads, body) {
    const width = Math.max(keys.length, ...body.map((r) => r.cells.length));
    const all = Array.from({ length: width }, (_, i) => i);
    const some = body.slice(0, 2000);
    // 칸마다 가장 가까운(왼쪽 먼저) 모델 칸이 아이폰인지. 나란한 두 표가 한 줄일 수 있어요
    const apple = some.map((r) => {
      const kind = r.words.map((ws) => (ws.some((w) => w.c === 'M') ? APPLISH.test(textOf(ws.filter(isName))) : null)), first = kind.find((x) => x !== null) || false;
      let now = null;
      return kind.map((x) => (now = x === null ? now : x) ?? first);
    });
    const has = (i) => some.some((r) => (r.words[i] || []).some((w) => w.k === 'unit' || w.k === 'zero' || w.k === 'short') || COMMA.test(r.cells[i] || ''));
    const isM = (i) => { const f = some.filter((r) => r.cells[i]); return f.length > 0 && f.filter((r) => finish({ words: r.words[i].filter((w) => w.k === 'name'), units: [] }).model).length * 2 > f.length; };
    // 모델 칸이 없거나 비었으면, 모델이 적힌 칸이 이름이 무엇이든(구분 · 내용 · 비고) 모델 칸이에요
    if (keys.length && !all.some((i) => keys[i] === 'model' && some.some((r) => (r.words[i] || []).some(isName)))) keys = all.map((i) => (keys[i] && keys[i] !== 'serial' && isM(i) ? 'model' : keys[i]));
    // 이름이 번호 칸이면 그 칸, 없으면 '번호' · '바코드' 칸, 그래도 없으면 이름을 모르는 칸(모델과 번호가 한 칸이면 모델 칸)에서 골라요
    const named = all.filter((i) => keys[i] === 'serial' || (!keys[i] && some.some((r) => TOLD.test(r.cells[i] || '') && (r.words[i] || []).some((w) => w.k === 'unit' || w.k === 'zero' || w.k === 'short')))), maybe = all.filter((i) => keys[i] === 'maybe');
    let picked = { serial: named.filter(has), unsure: new Set() };
    const real = (i) => some.some((r) => (r.words[i] || []).some((w) => w.k === 'unit' && !isRound(w)));
    // 여러 칸을 합쳐 '일련번호'라고 적은 표: 바로 옆의 이름 없는 칸에 적은 번호도요
    for (const i of picked.serial.filter((x) => keys[x])) for (let j = i + 1; j < width && !keys[j] && !heads[j]; j++) {
      const one = serialColumns(some, [j], apple);
      if (one.serial.length && real(j)) { picked.serial.push(j); for (const x of one.unsure) picked.unsure.add(x); }
    }
    // 맨 위에 모델 · 통신사 · 매장을 적은 열은 모두 0으로 끝나도 번호예요
    if (!picked.serial.length) picked.serial = all.filter((i) => !keys[i] && heads[i] && real(i) && capOf(wordsOf(heads[i], names, known)));
    if (!picked.serial.length) picked.serial = maybe.filter((i) => some.some((r) => (r.words[i] || []).some((w) => w.k === 'unit')));
    if (!picked.serial.length) picked = named.length ? { serial: named, unsure: new Set() } : serialColumns(some, all.filter((i) => !keys[i]), apple);
    if (!picked.serial.length && keys.length) picked = serialColumns(some, all.filter((i) => keys[i] === 'model'), apple);
    // 나란한 표의 한쪽 번호가 모두 0으로 끝나 금액으로 보였으면: 모델 칸에서 떨어진 자리가 다른 쪽 번호 칸과 같을 때 번호로 되돌리고 물어요
    const again = new Set();
    if (picked.serial.length && (picked.amounts || []).length) {
      const models = all.filter((i) => keys[i] === 'model' || (!keys[i] && isM(i))), own = (i) => models.filter((m) => m < i).pop();
      for (const i of picked.amounts) if (picked.serial.some((s) => own(s) !== own(i) && s - own(s) === i - own(i)) && !picked.serial.some((s) => own(s) === own(i))) { picked.serial.push(i); again.add(i); }
      picked.amounts = picked.amounts.filter((i) => !again.has(i));
    }
    picked.serial.sort((x, y) => x - y);
    const isSerial = new Set(picked.serial);
    const caps = all.map((i) => (!keys[i] && isSerial.has(i) && heads[i] ? capOf(wordsOf(heads[i], names, known)) : null));
    if (picked.serial.some((i) => caps[i])) picked.unsure = new Set();

    // 나란한 표: 모델 칸과 번호 칸이 되풀이되면 나눠요
    const kinds = all.map((i) => (isSerial.has(i) ? 'S' : keys[i] === 'model' || (!keys[i] && isM(i)) ? 'M' : '')), order = all.filter((i) => kinds[i]);
    let starts = order.filter((i, k) => kinds[i] === kinds[order[0]] && k > 0 && kinds[order[k - 1]] !== kinds[order[0]]);
    const cutAt = (list) => [0, ...list].map((from, k) => all.slice(from, k < list.length ? list[k] : width));
    if (cutAt(starts).some((p) => !p.some((i) => kinds[i] === 'S') || !p.some((i) => kinds[i] === 'M'))) starts = [];

    // 모델을 적는 칸: 모델 칸이거나, 이름이 없어도 다른 줄에 모델을 적은 칸. 여기에 숫자로만 적은 세대(17 · 16)는 모델이에요
    const kin = new Set(all.filter((i) => keys[i] === 'model' || (!keys[i] && !isSerial.has(i) && some.some((r) => grown(r.words[i] || [])))));
    // 세대 숫자만 적은 열(아이폰 | 17 | 프로). 세대가 붙은 모델이 따로 있거나 하나씩 커지면(차례) 아니에요
    const digits = (i) => some.map((r) => r.cells[i]).filter((c) => c && !NOTHING.test(c));
    const plain = !some.some((r) => r.words.some((ws, i) => !isSerial.has(i) && grown(ws)));
    const nth = all.find((i) => { const v = digits(i); return v.length > 2 && v.every((c, k) => !k || c - v[k - 1] === 1); }); // 차례를 적은 열
    const ages = new Set(all.filter((i) => { const v = plain && !keys[i] && i !== nth ? digits(i) : []; return v.length > 0 && v.every((c) => AGE.test(c)); }));

    return cutAt(starts).map((cols) => {
      const at = {};
      for (const i of cols) if (keys[i] && !isSerial.has(i)) (at[keys[i]] = at[keys[i]] || []).push(i);
      const rest = cols.filter((i) => !keys[i] && !isSerial.has(i));
      // 칸 이름이 없어도 값이 모두 통신사 · 아는 거래처 · 매장이면 그 칸이에요
      for (const i of [...rest]) {
        const kind = (r) => { const ws = r.words[i]; return ws.length === 1 ? (ws[0].k === 'carrier' ? 'carrier' : ws[0].k === 'known' ? ws[0].key : '') : ''; };
        const full = some.filter((r) => r.cells[i] && !NOTHING.test(r.cells[i])), k = full.length ? kind(full[0]) : '';
        if (k && !(k === 'place' && SENDER.test(heads[i] || '')) && full.every((r) => kind(r) === k)) { (at[k] = at[k] || []).push(i); rest.splice(rest.indexOf(i), 1); }
      }
      // 합친 칸: 이어진 줄이 같은 값을 되풀이하지 않는 칸이면 빈 칸은 위 줄 것이에요
      const merged = {};
      for (const k of ['supplier', 'carrier', 'place']) merged[k] = (at[k] || []).length === 1 && !some.some((r, n) => n && r.cells[at[k][0]] && r.cells[at[k][0]] === some[n - 1].cells[at[k][0]]);
      const serial = cols.filter((i) => isSerial.has(i));
      return { at, rest, merged, heads, kin, ages, amounts: picked.amounts || [], serial: serial.map((i) => ({ i, unsure: again.has(i) || (picked.unsure.has(i) && (!picked.many || serial.length > 1)), cap: caps[i], named: named.includes(i) || maybe.includes(i) })) };
    });
  }

  function tableRow(row, plan, states) {
    const { no, cells, words, line } = row;
    const filled = cells.filter(Boolean);
    if (!filled.length) return;
    if (SUM.test(squeeze(filled[0]))) {
      const n = line.match(/(\d{1,4})\s?(?:대|개)/), bare = filled.filter((c) => /^\d{1,3}$/.test(c));
      if (n || bare.length === 1) saids.push({ n: Number(n ? n[1] : bare[0]), at: seq.length });
      return;
    }
    // 통신사 · 매장 · 거래처 · 판매처럼 한 칸만 적힌 줄은 그 아래 줄들의 머리예요
    if (filled.length === 1 && !words.some((ws) => ws.some((w) => w.k === 'unit' || w.k === 'zero' || w.k === 'short' || w.c === 'M' || w.c === 'C'))) { textRow(no, filled[0]); return; }
    plan.forEach((part, k) => partRow(row, part, states[k], line));
  }

  function partRow({ no, cells, words }, { at, rest, merged, heads, kin, ages, serial, amounts }, state, line) {
    if (!words.some(grown)) words = words.map((ws, i) => (kin.has(i) ? ws.map((w) => (w.k === 'name' && w.c === 'D' && AGE.test(w.text) ? { ...w, c: 'M' } : w)) : ws));
    const texts = (key) => (at[key] || []).map((i) => cells[i] || '').filter((c) => c && !NOTHING.test(c));
    const said = (key) => (at[key] || []).flatMap((i) => words[i] || []);
    if (![...Object.values(at).flat(), ...rest, ...serial.map((s) => s.i)].some((i) => cells[i])) return;
    const status = texts('status').join(' '), sent = texts('sent').join(' ');
    const out = rest.some((i) => SOLD_HEAD.test(squeeze(heads[i])) && (YES.test(cells[i] || '') || OUT.test(cells[i] || '')));
    if (!box && (out || OUT.test(status) || texts('sold').length || /분출/.test(sent) || (/출고/.test(status) && !at.sent))) { miss(no, line, 'out'); return; }

    // 이름: 모델 칸(비었으면 종류 칸) → 용량 → 색 → 이름을 모르는 칸
    const as = (ws, c) => { let state = false; return ws.map((w) => (w.k !== 'name' || (w.c !== 'O' && w.c !== 'W') ? w : { ...w, c: (state = state || STATE.test(w.text)) ? 'N' : c })); };
    // 회사 이름뿐인 칸(삼성 · APPLE)은 다른 칸에 모델이 없을 때만 이름이에요
    const company = (i) => COMPANY.test(cells[i] || ''), makers = [...(at.kind || []), ...rest].filter(company).flatMap((i) => words[i] || []);
    const kind = (at.kind || []).filter((i) => !company(i)).flatMap((i) => words[i] || []);
    const inName = [...as(texts('model').length ? said('model') : kind, 'M'), ...as(said('capacity'), 'D'), ...as(said('colour'), 'C')];
    // 숫자만 적은 칸은 줄 글처럼 읽어서(17 / 256 / 블랙 · 워치8 / 44) 세대나 워치의 크기일 때만 이름이에요. 같은 숫자를 다른 칸(일 · 재고)에도 적을 수 있어서 칸(col)째 봐요
    const bare = rest.filter((i) => ages.has(i) || (DIAL.test(cells[i] || '') && !inName.some((w) => DIAL.test(w.text))));
    if (bare.length) {
      const read = trimCounts([...inName, ...rest.flatMap((col) => [{ k: 'cut' }, ...(words[col] || []).map((w) => ({ ...w, col }))])], !!state.above && state.above.some((w) => WATCH.test(w.text))).filter((w) => isName(w) && (w.c === 'D' || w.lone));
      words = words.map((ws, i) => (bare.includes(i) ? ws.flatMap((w) => (w.c === 'M' ? [w] : read.filter((v) => v.col === i && v.text === w.text).slice(0, 1).map((v) => ({ ...v, age: true })))) : ws));
    }
    const kinds = rest.map((i) => { const ws = words[i] || []; return ws.some((w) => w.age || w.c === 'M' || w.c === 'C' || hasCap(w)) ? 'name' : ws.length && ws.every((w) => w.k === 'carrier') ? 'carrier' : ''; });
    const coloured = [...inName, ...rest.flatMap((i) => words[i] || [])].some((w) => w.c === 'C');
    // 상태 칸의 교환 · 보류는 묻고, 모르는 상태(예약 · 침수)는 비고예요. 폰클의 입고 · 출고 · 회수와 판매중은 그냥 재고예요
    const others = said('status').filter((w) => (w.k === 'ask' ? /^(?:교환|교품|보류|취소|반납|제외)/.test(w.text) : w.k === 'name')).map((w) => (w.k === 'name' ? { ...w, c: 'N', aside: IS_NEW.test(w.text) } : w));
    rest.forEach((i, k) => {
      if (company(i) || (isPerson(cells[i] || '') && PEOPLE.test(squeeze(heads[i])))) return; // 손님 · 직원 이름은 폰의 비고가 아니에요
      const mark = MARK.test(cells[i] || ''); // 표시뿐이면 칸 이름이 뜻이에요(불량 TRUE)
      let ws = (mark ? (YES.test(cells[i]) ? wordsOf(heads[i] || '', names) : []) : words[i] || []).filter((w) => !['unit', 'zero', 'short', 'cut'].includes(w.k));
      if (kinds[k] !== 'name') {
        // 모델 칸 바로 뒤의 모르는 말은 처음 보는 색일 수 있어요. 그 밖의 칸은 이름이 될 수 없고, 숫자만 있는 칸(수량 · 차례)은 버려요
        const hue = !mark && !coloured && k > 0 && rest[k - 1] === i - 1 && !company(i - 1) && (words[i - 1] || []).some((w) => w.c === 'M');
        // 상호 속의 통신사 말(SK 가상유통)은 이 폰의 통신사가 아니에요
        if ((kinds[k] !== 'carrier' && ws.some((w) => w.k === 'carrier')) || (SENDER.test(heads[i] || '') && ws.some((w) => w.k === 'known'))) ws = [{ k: 'name', text: clean(cells[i]), c: 'N' }];
        else if (!hue) ws = ws.filter((w) => w.c !== 'D').map((w) => (w.k === 'name' ? { ...w, c: 'N' } : w));
        if (STATE_HEAD.test(squeeze(heads[i]))) ws = ws.map((w) => (IS_NEW.test(w.text) ? { ...w, c: 'N', aside: true } : w));
      }
      others.push(...ws);
    });
    let mine = [...inName, ...others];
    const apple = APPLISH.test(textOf([...makers, ...mine].filter(isName))), ms = mine.filter((w) => w.c === 'M');
    // 합친 모델 칸 옆에 '아이폰'만 적힌 줄도 위 줄 모델이에요('아이폰 | 17'은 새 모델)
    if (state.above && ms.every((w) => BRAND.test(w.text)) && !mine.some((w) => w.c === 'D' && !hasCap(w))) mine = mine.filter((w) => !ms.includes(w));
    else if (!ms.length) mine.unshift(...makers);

    // 번호 칸
    const units = [], beside = [];
    let broken = false, number = false;
    const lose = (text) => { broken = true; if (box) box.push({ line: no, after: units.length, text }); };
    for (const { i, unsure, cap, named } of serial) {
      const cell = cells[i] || '';
      if (!cell || /^(?:serial|maybe)$/.test(headKey(cell))) continue; // 다른 칸 이름을 몰라서 머리줄로 못 본 줄이에요
      number = true;
      const before = units.length, swap = swapped(words[i] || []);
      for (const w of words[i] || []) {
        if (w.k === 'unit') units.push({ ...w, cap, doubt: [...(w.doubt || []), ...(swap ? ['ask'] : []), ...(unsure && !w.raw && w.brand === 'samsung' ? ['money'] : [])] });
        else if (w.k === 'zero') { if (!apple && (named || (!w.digits.endsWith('00') && !SHORT_DATE.test(w.digits)))) units.push({ ...zeroUnit(w.digits), cap }); else lose(w.digits); } else if (w.k === 'short') lose(bitOf(w));
        else if (w.k !== 'cut') beside.push(named && w.k === 'name' ? { ...w, c: 'N' } : w);
      }
      if (units.length === before && COMMA.test(cell)) units.push({ ...unitOf({ brand: 'samsung', number: cell.replace(/,/g, '') }, null, null), cap, doubt: named ? [] : ['money'] });
      else if (units.length === before && !(words[i] || []).some((w) => w.k === 'zero' || w.k === 'short') && (BROKEN.test(cell) || /\d{2}/.test(cell))) lose(cell);
    }

    // 번호와 한 칸에 적은 모델은 용량 · 색 칸보다 앞이에요. 그 뒤의 모르는 말(S26 울트러)이 비고로 떨어지지 않아요
    const lead = beside.some((w) => w.c === 'M') && !mine.some((w) => w.c === 'M');
    const g = finish({ words: (lead ? [...beside, ...mine] : [...mine, ...beside]).filter((w) => w.k !== 'cut'), units, sheet: true });
    if (box) {
      const lost = g.units.length ? units.filter((u) => g.gone.includes(u.number)) : words.flat().filter((w) => w.k === 'unit' || w.k === 'short');
      for (const u of lost) box.push({ line: no, after: g.units.length, text: u.number || bitOf(u), weak: u.k === 'short' || isRound(u) });
    }
    const doubt = [];
    let own = g.name;
    const above = state.above, iphone = above && !g.model && APPLISH.test(textOf(above));
    if (iphone) g.units = g.units.map(asApple);
    const unknown = (at.model || []).some((i) => NOTHING.test(cells[i] || '')); // 모델이 '없음'인 줄은 위 줄 모델이 아니에요
    if (g.model) { state.above = own; state.from = null; }
    else if (above && g.units.length && !unknown && !g.alien && !(iphone ? g.units.some((u) => u.brand === 'samsung') : SAMSUNGISH.test(textOf(above)) && g.units.some((u) => u.brand === 'apple'))) {
      // 합친 칸: 모델이 비었으면 위 줄 모델이고, 적힌 색 · 용량만 달라요
      state.above = own = recolour(above, g.name);
      if (state.from) state.from.used = true;
      doubt.push('above');
    }
    // 지운 손님 값의 자리와, 그 자리에 남은 괄호 · 쉼표는 비고가 아니에요
    const notes = texts('note').map((t) => t.replace(COST_NOTE, ' ').replace(EACH, ' ')).map((t) => (/[\uE000-\uF8FF]/.test(t) ? t.replace(/[\uE000-\uF8FF]+/g, ' ').replace(/\(\s*\)|\[\s*\]/g, ' ').replace(/^[\s,/|·:]+|[\s,/|·:]+$/g, '') : t).replace(/\s+/g, ' ').trim());
    const more = { note: [g.note, ...notes].filter(Boolean), carrier: g.carrier, defect: g.defect || /불량/.test(status) };
    if (said('note').some((w) => w.k === 'defect')) more.defect = true;
    const inNote = said('note');
    if (inNote.length && inNote.every((w) => w.k === 'carrier')) { more.carrier = more.carrier || inNote[0].carrier; more.note = more.note.filter((t) => !notes.includes(t)); }
    for (const key of ['supplier', 'carrier', 'place']) {
      let v = clean(key === 'place' && sent ? sent : texts(key)[0] || '');
      if (v || (at[key] || []).some((i) => cells[i])) state.last[key] = v; // '-'라고 적은 칸은 합친 칸이 아니라 없는 거예요
      else if (merged[key] && state.last[key] && units.length) { v = state.last[key]; if (!doubt.includes('above')) doubt.push('above'); }
      if (key !== 'carrier') more[key] = v.slice(0, TEXT_MAX) || g[key];
      else if (v) { more.carrier = carrierSaid(v) || more.carrier; if (!carrierSaid(v)) more.note.push(v); }
    }
    if (!more.place && g.shops && g.units.length) twos.push([no, g.shops]);
    if (new Set(texts('carrier').map(carrierSaid).filter(Boolean)).size > 1) more.carrier = null;
    if (!more.carrier && (g.nets.length > 1 || texts('carrier').filter(carrierSaid).length > 1)) doubt.push('ask');
    const cost = texts('cost')[0] || '', won = costOf(cost);
    more.cost = won !== null && won >= 10000 && won < 10000000 ? won : null;
    // 155(만 원 단위) · 백오십만처럼 얼마인지 모르는 값은 물어요. 비고에 남기면 직원 화면에 원가가 보여요
    if (cost && more.cost === null && !NO_COST.test(cost)) doubt.push('ask');
    const cell = notes.filter((t) => t && more.note.includes(t)).join(' ').slice(0, NOTE_MAX);
    if (cell) more.noteCell = cell;
    more.note = more.note.join(' ').slice(0, NOTE_MAX);
    if (own.length) own = [...own, ...inNote.filter((w) => isName(w) && NAME_TAIL.test(w.text))]; // 비고 칸의 NEW · LTE도 이 폰의 이름을 말해요

    if (!g.units.length) {
      const looks = broken || g.wrong || (!serial.length && rest.some((i) => !amounts.includes(i) && ((words[i] || []).some((w) => w.k === 'zero' || w.k === 'short') || (/^\d{3,4}$/.test(cells[i] || '') && !CAPACITY.test(cells[i])))));
      if (looks) miss(no, line, 'length');
      // 번호 칸이 빈 모델 줄. 아래에 번호만 있는 줄이 오면 그 모델이 되고, 안 오면 못 읽은 줄이에요
      else if (g.model) seq.push(state.from = { t: 'name', line: no, turn: turns[no - 1], own, carrier: more.carrier, defect: more.defect, row: cells.filter(Boolean).length > 1 || own.some((x) => x.c === 'C' || hasCap(x)) || /\d{3}/.test(g.text), text: line });
      // 번호 칸이 아닌 칸에만 번호 같은 글이 있으면 무엇의 번호인지 몰라요. 말없이 넘기지 않아요
      else if (own.length || number || words.some((ws) => ws.some((w) => w.k === 'unit' && !isRound(w)))) miss(no, line, 'none');
      return;
    }
    // 번호 칸이 아닌 칸에 또 적힌 번호(색상 칸의 1234567)는 무엇의 번호인지 몰라요. 비고 칸의 것은 비고에 남아요
    const stray = !box && Object.keys(at).some((key) => key !== 'note' && at[key].some((i) => notNumber(key, heads[i]) && (words[i] || []).some((w) => w.k === 'unit' && !isRound(w))));
    if (broken || g.wrong || stray) miss(no, line, 'length');
    for (const { cap, ...u } of g.units) {
      const c = cap || {}, name = own.length && cap && cap.part ? recolour(own, cap.name) : own.length || !cap || !cap.model ? own : cap.name;
      unit(no, u, { ...more, name: textOf(name), own: name, part: !g.model && !doubt.includes('above') && g.part, alien: g.alien, maker: g.maker && !doubt.includes('above') ? g.maker : c.maker || (unknown ? '-' : ''), carrier: more.carrier || c.carrier || null,
        supplier: more.supplier || c.supplier || '', place: more.place || c.place || '', gtin: g.eans.length === 1 ? g.eans[0] : null, doubt });
    }
  }

  /** 거래처 : … · 통신사 : … · 매장 : …을 `to`에 떼어 두고 남은 글을 돌려줘요. 값 뒤에 폰이 이어지면(거래처: 가상거래처 UIP17PR …) 모르는 말까지만 값이에요. */
  function takeLabels(no, line, to = labels) {
    const at = line.includes(':') ? [...line.matchAll(LABELS)] : [];
    if (!at.length) return line;
    let rest = line.slice(0, at[0].index);
    at.forEach((m, k) => {
      const key = LABEL_KEY[m[1]];
      let value = line.slice(m.index + m[0].length, at[k + 1] ? at[k + 1].index : line.length), more = '';
      // 통신사: SKT 3대, KT 2대 → 어느 폰이 어디 것인지 몰라요. 이름표 없이 적은 것처럼 읽어요
      if (key === 'carrier' && /\d\s?[대개]/.test(value) && new Set(value.split(/[\s,/·&]+/).map(carrierSaid).filter(Boolean)).size > 1) { rest += ` ${value}`; return; }
      const stop = value.search(/\t|\s\/\s|,/);
      if (stop >= 0) { more = value.slice(stop); value = value.slice(0, stop); }
      const parts = value.trim().split(/\s+/);
      let n = 0;
      while (n < parts.length && (key === 'carrier' ? !n || carrierOf(parts.slice(0, n + 1).join('')) : wordsOf(parts[n], names).every((w) => w.k === 'name' ? w.c === 'O' : w.k !== 'unit' && w.k !== 'short'))) n += 1;
      if (key !== 'carrier' && known && known.has(value)) n = parts.length;
      const own = parts.slice(0, n).join(' ').slice(0, TEXT_MAX);
      if (key !== 'place' || !SENDER.test(line.slice(Math.max(0, m.index - 5), m.index))) to.push({ line: no, key, value: key === 'carrier' ? carrierSaid(own) : own, colon: true });
      rest += ` ${parts.slice(n).join(' ')} ${more}`;
    });
    return rest.replace(/^[\s/,]+|[\s/,]+$/g, '');
  }

  /** `no`째 줄 바로 아래가 제 모델 없이 번호를 적은 줄인지. 빈 줄 · 이름표 줄 · 통신사 줄 · 상품 바코드 줄은 건너뛰고 봐요. */
  function numberNext(no) {
    for (; no < lines.length; no += 1) {
      const ws = wordsOf(takeLabels(no, lines[no], []), names, known);
      if (ws.some((w) => w.k === 'unit')) return !ws.some((w) => w.c === 'M');
      if (ws.some(isName)) return false;
    }
    return false;
  }

  /** 번호가 없는 줄: 모델 줄 · 색 줄 · 상품 바코드 줄 · 이름표 줄 · 취소 같은 말. */
  function textLine(no, line, words, g) {
    const at = { line: no, turn: turns[no - 1] };
    const odd = words.filter((w) => w.k === 'name' && (w.c === 'O' || w.c === 'W')).length;
    if (!g.name.length && SAID.test(line)) saids.push({ n: Number(line.match(SAID)[1]), at: seq.length });
    if (g.eans.length) { for (const gtin of g.eans) seq.push({ t: 'ean', gtin }); return; }
    if (g.zeros.length === 1 && !g.name.length && !g.note) { seq.push({ t: 'zero', ...at, digits: g.zeros[0].digits, text: line, carrier: g.carrier, defect: g.defect, supplier: g.supplier, place: g.place }); return; }
    if (g.none) miss(no, line, 'none');
    if (g.wrong) seq.push({ t: 'short', ...at, text: line, sure: g.model || !odd || g.lost });
    // 덩그러니 적힌 서너 자리(7654)는 앞이 잘린 번호일 수 있어요
    if (words.length === 1 && words[0].k === 'name' && /^\d{3,4}$/.test(words[0].text) && !hasCap(words[0]) && !/^20[2-4]\d$/.test(words[0].text)) { seq.push({ t: 'short', ...at, text: line }); return; }
    // 17만 적은 줄: 모델일 수도 차례나 대수일 수도 있어서 글을 다 보고 정해요(settle)
    if (words.length === 1 && words[0].k === 'name' && words[0].c === 'D' && /^[12]?\d$/.test(words[0].text)) { seq.push({ t: 'age', ...at, word: { ...words[0], c: 'M', lone: true }, text: line }); return; }
    // 묻거나 고치는 말 속의 이름은 아래 폰의 것이 아니에요. 매장은 대화에 자주 나와서, 다른 말이 없거나 받는 곳이라고 적혔을 때만요
    const head = !ASKING.test(line) && (g.model || !AWAY_SHOP.test(line)), sent = words.some((w) => w.k === 'known' && w.key === 'place' && w.way === 'to') || words.some((w) => w.k === 'cut' && w.arrow);
    for (const k of ['supplier', 'place']) if (g[k] && head && (k === 'supplier' || !odd || g.model || sent)) labels.push({ line: no, key: k, value: g[k], told: g.told, talk: true });
    // 매장이 둘인 줄: 매장과 대수뿐이면(창동점 3대 + 강남점 2대) 어느 것인지 몰라서 그 아래는 비워요. 나눠 간다는 말이면 위의 매장은 두고 말만 해요. 연락처 · 인사 · 문의는 아니에요
    if (g.shops) {
      const plainly = !line.includes(GONE) && (g.model || !/[가-힣A-Za-z]/.test(known.mark(line).replace(KNOWN_MARK, ' ').replace(/\d+\s?[대개]|각각?|씩|및|이?랑|하고|[와과]/g, ' ')));
      if (plainly || APART.test(line)) twos.push([no, g.shops]);
      if (plainly && head) labels.push({ line: no, key: 'place', value: '-', two: true, talk: true });
    }
    const carriers = new Set(words.filter((w) => w.k === 'carrier').map((w) => w.carrier));
    if (head && carriers.size === 1 && !g.name.length && (!odd || g.told || g.supplier)) labels.push({ line: no, key: 'carrier', value: g.carrier, told: g.told });
    // S26 256 블랙 3대 (SKT 2, KT 1)
    const few = carriers.size > 1 && g.model ? words.flatMap((w, k) => { const n = w.k === 'carrier' && words[k + 1]; return !n ? [] : n.k === 'count' ? [[w.carrier, n.n]] : isName(n) && /^\d{1,3}$/.test(n.text) ? [[w.carrier, Number(n.text)]] : []; }) : [], split = few.length > 1 && few.length === words.filter((w) => w.k === 'carrier').length;
    if (split) for (const [value, told] of few) labels.push({ line: no, key: 'carrier', value, told });
    // 물음 · 링크 · 모르는 말이 여럿인 줄은 대화예요. 모델이나 색이 섞여 있어도 아래 번호의 것이 아니에요
    const sized = g.name.some(hasCap) || /\d{3}/.test(g.text), aside = ASKING.test(line) || words.some((w) => w.k === 'link');
    const strange = words.filter((w) => isName(w) && (w.c === 'O' || w.c === 'W') && !PLAIN.test(w.text)), plain = !strange.length && (g.name.length > 0 || !!g.maker);
    let talk = aside || (!plain && odd > (sized && g.name.some((x) => x.c === 'C') ? 3 : 1)), weak = g.wrong, novel = g.novel && sized;
    // 그래도 모델을 적은 줄이면 아래 번호가 위의 다른 모델을 말없이 물려받지 않아요
    const alone = talk && !aside && (!!g.maker || g.part) && numberNext(no); // 상표나 색과 모르는 말뿐인 줄(갤럭시 ZEM 에디션)은 바로 아래가 번호일 때만이에요
    if (talk && !aside && (g.model || g.alien || alone || novel) && !AWAY.test(line) && (sized || (!g.defect && !g.some && (g.alien || alone || grown(g.name) || g.name.some((x) => SERIES.test(x.text)))))) {
      const state = strange.findIndex((w) => STATE.test(w.text)), first = words.find((w) => isName(w) && !STATE.test(w.text));
      const ends = (w) => /[요다죠까]$/.test(w.text) && !/(?:입니다|이에요|예요|이요)$/.test(w.text), noted = state === 0 && !strange.some(ends); // noted: 상태만 적은 줄(플립7 블랙 박스 없음)
      if (state >= 0) strange.length = state; // 상태를 적은 말(박스 훼손)부터는 비고예요
      if (strange.some(ends) || (!sized && NOT_PHONE.test(line)) || (g.novel && strange.length > 3)) heard = { line: no, own: g.name }; // 문장이거나 폰이 아닌 것(충전기)을 적은 줄이면 이야기예요
      else if ((sized || g.novel || noted) && strange.length < 4) { talk = false; weak = weak || strange.includes(first); novel = g.novel; } // 18프로 256 다크 체리
      else seq.push({ t: 'name', ...at, own: [], maker: '?', lost: true, carrier: g.carrier, text: line }); // 갤럭시 A25 ZEM 에디션
    }
    const undoes = (s) => /취소|정정|수정|제외|잘못|빼|아니|말고|바꿔/.test(s), undo = undoes(line);
    // 보냈다는 말(출고했습니다)과 인사(많은 판매 부탁드립니다)는 물을 일이 아니에요
    let left = line;
    if (!ASKING.test(line)) { left = left.replace(TERMS, ' '); if (IF_BAD.test(line)) left = left.replace(OFFER, ' '); }
    const asks = left === line ? words.filter((w) => w.k === 'ask').map((w) => w.text) : left.split(/[^가-힣]+/).filter((w) => ASK.test(w));
    const idle = !undoes(left) && asks.every((w) => /^출고/.test(w) || (/^판매/.test(w) && /많은\s?판매(?:\s|$)|판매\s?(?:많이|잘)?\s?(?:부탁|대박|[파화]이팅)/.test(line)));
    // 불량만 적은 줄. 긴 말에 섞였거나 살펴봤다는 말이면 이 폰이 불량인지 몰라요
    const looked = talk || /확인|점검|체크|검수/.test(line), flaw = (g.defect || g.some) && (talk || (!g.model && !g.part)) && /불량/.test(left) && !NO_FLAW.test(line) && { t: 'flaw', ...at, told: g.told, some: g.some, weak: odd > 0 || looked || g.some, ask: looked || g.some };
    if (g.asked && (undo || talk || !g.model)) { if (!idle) askLine(no, line, !undo && !talk); else if (flaw) seq.push(flaw); return; }
    if (talk && flaw) { seq.push(flaw); return; }
    // 번호 바로 아래의 모르는 말 한두 마디(체리 · 다크 체리 · 17 체리)는 처음 보는 색일 수 있어요
    const up = seq[seq.length - 1], hues = words.filter((w) => w.k !== 'count' && !(w.k === 'name' && w.c === 'D' && /^\d{1,2}$/.test(w.text)));
    if (!aside && hues.length && hues.length < 3 && hues.every(maybeHue)) { if (up && (up.t === 'unit' || up.t === 'zero')) up.hued = true; return; }
    if (talk) { if (/(?:마지막|\d\s?번째?|첫)/.test(line) && words.some((w) => w.c === 'C' || w.c === 'M')) askLine(no, line, false); return; }
    if (g.maker) { seq.push({ t: 'name', ...at, own: [], maker: g.maker }); return; }
    if (g.model) {
      heard = null;
      const owns = modelsIn(words, g), only = owns.length === 1 && words.filter((w) => w.k === 'count').length === 1 && !g.some && !g.asked && !g.note && huesOf(g.name).length < 2 && !NOT_ALL.test(line);
      for (const own of owns) seq.push({ t: 'name', ...at, own, carrier: g.carrier, defect: g.defect, state: own.state, told: own.told, only: only && own.told, weak, asked: (g.asked && !idle) || g.some || (carriers.size > 1 && !split), away: AWAY.test(line), text: line });
    } else if (g.alien) seq.push({ t: 'name', ...at, own: [], maker: '?', lost: true, carrier: g.carrier, text: line });
    else if (g.part) seq.push({ t: 'name', part: true, novel, ...at, own: g.name, told: g.told, carrier: g.carrier, defect: g.defect, state: g.state, asked: g.some, vague: huesOf(g.name).length > 1 });
    else if (g.defect || g.some) { if (flaw) seq.push(flaw); }
    else if (/^\W*(?:정상|양품)/.test(line)) seq.push({ t: 'flaw', ...at, off: true });
  }

  /** 취소 · 정정 줄은 가리키는 번호(없으면 그 위 모두)를, 판매 · 반품 같은 제목 줄은 그 아래를 물어요. 말로 적은 줄(이거 반품이에요)은 위아래 모두요. */
  function askLine(no, line, title) {
    const m = line.match(/(\d{1,2})\s?번/);
    seq.push({ t: 'ask', line: no, title, said: /(?:[요다죠]|[가-힣][임함됨])[^가-힣A-Za-z0-9]*$|이거|위에|\u2191/.test(line), nth: /마지막|맨\s?(?:끝|아래|밑)/.test(line) ? -1 : /첫\s?번?\s?째?/.test(line) ? 1 : m ? Number(m[1]) : 0 });
    if (!title) miss(no, line, 'none');
  }

  /** 모델 줄의 모델마다 이름 조각들(한 줄에 "… 1대, … 1대"로 여럿일 수 있어요). told: 그 모델의 대수. */
  function modelsIn(words, g) {
    if (!words.some((w) => w.k === 'cut')) return [Object.assign(g.name, { told: g.told, state: g.state })];
    const segs = [[]];
    for (const w of words) if (w.k === 'cut') segs.push([]); else segs[segs.length - 1].push(w);
    const done = segs.map((s) => finish({ words: trimCounts(s), units: [] })).filter((g) => g.name.length);
    // 블랙 2대, 화이트 1대: 뒤에는 색이나 용량만 적었어요
    if (done.length > 1 && done[0].model && done.every((g, i) => g.told && huesOf(g.name).length < 2 && (!i || g.part))) for (const g of done.slice(1)) { g.name = recolour(done[0].name, g.name); g.model = true; }
    const list = done.filter((g) => g.model).length > 1 && done.every((g) => g.model) ? done : [finish({ words: trimCounts(words.filter((w) => w.k !== 'cut')), units: [] })];
    return list.map((g) => Object.assign(g.name, { told: g.told, state: g.state }));
  }

  // gapped: 두 줄 사이에 빈 줄(선만 그은 줄도)이 있는지
  const holes = [0];
  for (const l of lines) holes.push(holes[holes.length - 1] + (/[\p{L}\p{N}]/u.test(l) ? 0 : 1));
  for (const l of labels) if (l.value) l.value = unmark(l.value) || '-'; // 거래처: 010-…처럼 이름이 없으면 없다고 적은 것과 같아요
  // 매장: 창동점, 강남점
  for (const l of labels) if (l.key === 'place' && l.value) { const here = shopsIn(labels.filter((x) => x.line === l.line && x.key === 'place').map((x) => x.value).join(', ')); if (here.length > 1) twos.push([l.line, here]); }
  // 모델 줄의 대수에 안 든 번호가 그 아래로 이어질 수 있는 줄: 하나 더 있어요 · 추가 · 새 거래처나 매장 제목
  const fresh = new Set([...lines.flatMap((l, i) => (MORE.test(l) ? [i + 1] : [])), ...labels.map((l) => l.line)]);
  const counted = toldOf(seq, (a, b) => { while (a < b) if (fresh.has(a += 1)) return true; return false; });
  if (swaps.length) {
    const ends = new Map(); // 줄마다 첫 번호와 끝 번호
    for (const x of seq) if (x.t === 'unit') ends.set(x.line, [(ends.get(x.line) || [x])[0], x]);
    for (const [i, k] of swaps) for (const u of [(ends.get(i) || [])[1], (ends.get(k) || [])[0]]) if (u && !u.doubt.includes('ask')) u.doubt.push('ask');
  }
  const { rows, dup, cut, places } = settle(seq, miss, labels, box, forms, (a, b) => holes[b - 1] > holes[a]);
  for (const r of rows) {
    for (const k of ['supplier', 'place']) if (NOTHING.test(r[k])) r[k] = ''; // 거래처: 없음
    r.place = placeNamed(r.place, (opt.places || []).map(String)) || r.place;
    const here = r.place ? shopsIn(r.place) : [];
    if (here.length > 1) { twos.push([r.line, here]); r.place = ''; } // 매장: 창동점/강남점 · 매장 칸의 '창동점, 강남점'
    for (const k of ['name', 'note']) if (/[\uE000-\uF8FF]/.test(r[k])) r[k] = unmark(r[k]);
  }
  // 그 줄(과 그 아래)에 매장을 비운 폰이 있으면 그 매장들을 말해요. 아래에 폰이 없으면(맨 끝의 요약) 위의 폰이에요
  const shops = [...new Set(twos.filter(([line]) => {
    const below = places.filter(([n]) => n >= line);
    return (below.length ? below : places).some(([, r]) => !squeeze(r.place));
  }).flatMap(([, names]) => names))];
  const open = talked.size > 0 && rows.some((r) => !squeeze(r.place)), went = new Set(open ? [...shops, ...rows.flatMap((r) => (r.place ? shopsIn(r.place) : []))] : []), unplaced = open ? [...talked].filter((n) => !went.has(n)) : [];
  const shopAt = !box && known ? fromSenders(rows, lines, whos, labels, known, names, opt) : () => '';
  // 번호를 못 읽은 줄의 송장은 그 줄의 글에 도로 붙여요: 번호만 고쳐 다시 읽으면 그 폰의 것이 돼요
  if (ships.length && rows.length) {
    const unread = (b) => /^(?:length|none|out)$/.test(b.why) && !/^운송장 \d/.test(b.text);
    for (const { line, n, free } of ownShips(places, ships, labels, whos, shopAt, new Set(bad.filter(unread).map((b) => b.line)))) {
      const b = bad.find((x) => x.line === line && unread(x));
      b.text += ` 송장 ${n}`;
      if (free) parcels.delete(n);
    }
  }
  const [first = null] = parcels, more = (n) => parcels.has(n) && n !== first;
  for (const u of rows) for (const k of ['note', 'noteCell']) if (u[k] && smallCost(u[k])) u[k] = u[k].replace(SMALL_COST, ' ').replace(/\s+/g, ' ').replace(/^[\s,/|·:]+|[\s,/|·:]+$/g, '');
  const said = saidOf(saids, seq, ours), put = new Set(rows.map((r) => r.number));
  return { rows, bad: bad.filter((b) => b.why !== 'tracking' || more(b.text.replace(/\D/g, ''))).sort((x, y) => x.line - y.line), dup, cut, tracking: first, said, shops, unplaced,
    few: said ? [] : counted.filter((x) => !bad.some((b) => b.line >= x.from && b.line < x.to)).flatMap(({ text, said, units, ends, stop }) => {
      const seen = new Set(), sums = [0]; // sums[i]: 앞의 i줄에서 읽은 대수
      for (const u of units) { if (cut || put.has(u.number)) seen.add(u.number); sums.push(seen.size); }
      const got = sums[stop];
      return !got || [...ends, stop, units.length].some((i) => sums[i] === said) ? [] : [{ text, said, got }];
    }) };
}

// 금액이나 전화로 보고 지웠지만 폰의 번호일 수도 있는 것(공시 1234500 · IMEI 1234567, 모델 줄의 02 1234567)
const BURIED = /(?:공시|정산)(?:은|는|이|가)?\s?[:=]?\s?\d{5}00(?![\d,]|\s?[원만])|IMEI\s?:?\s?\d{7}(?!\d)|^\s*0[3-6][1-5] \d{7}\s*$/i, ORDERED = /(?<!\d)0(?:2|[3-6][1-5]) \d{7}(?!\d)/;
/** 번호를 못 꺼낸 줄에 번호 같은 덩이가 남았는지: QW3RT-5YU8P · 101-1234567 · S1234567 · 갈라 적은 123 4567. */
function leftover(words) {
  const near = (t) => (t.toUpperCase().match(/[A-Z0-9][A-Z0-9._:-]{4,}/g) || []).some((x) => {
    const v = x.replace(/[-._:]/g, ''), n = v.replace(/\D/g, '').length;
    return /^.{6,14}$/.test(v) && !/[A-Z]{6}/.test(v) && !/^1[568]\d{6}$/.test(v) && !modelLike(v) && (n > 4 || (v.length > 7 && n > 1 && v.length - n > 1));
  });
  const odd = (w) => w && isName(w) && (w.c === 'O' || w.c === 'W'), digits = (w) => (w && isName(w) && /^\d{3,4}$/.test(w.text) && !hasCap(w) ? w.text.length : 0);
  return words.some((w, i) => {
    const y = words[i + 1];
    return (odd(w) && near(w.text)) || (odd(w) && odd(y) && mixed(w.text) && mixed(y.text) && near(w.text + y.text)) || digits(w) + digits(y) === 7;
  });
}

/** 줄표로 꾸민 줄(--- SKT ---)의 속. 줄표가 아주 길어도 멈추지 않게 끝에서부터 하나씩 떼요. */
function unfence(line) {
  let a = 0, b = line.length;
  if (!/^\s{0,20}---/.test(line)) return line;
  while (a < b && /[\s-]/.test(line[a])) a += 1;
  while (b > a && /[\s-]/.test(line[b - 1])) b -= 1;
  return line.slice(a, b);
}

/** 전화 · 송장을 지운 자리의 표시를 뺀 글(거래처: 가상통신 010-… → 가상통신). */
const unmark = (s) => s.replace(/[\uE000-\uF8FF]+/g, ' ').replace(/\(\s*\)|\[\s*\]/g, ' ').replace(/\s+/g, ' ').trim();
const clean = (s) => s.slice(0, 4000).replace(/[\uE000-\uF8FF]/g, ' ').replace(/\(\s*\)|\[\s*\]/g, ' ').trim().replace(/\s+/g, ' ').slice(0, NAME_MAX);

/** 대화 줄의 머리 → `{who, n, level}`(보낸 사람, 머리의 길이). 머리 같은데 이름 자리가 이상하면 글을 그대로 두고(`n` 0) 누가 보냈는지는 모르는 것으로 해요. */
function headOfChat(l, names, known, sure, more, saved) {
  if (!/\d:\d\d/.test(l.slice(0, 150))) return null;
  let odd = null;
  for (const [level, r, tab] of CHAT_HEADS) {
    const m = (level > 3 && sure) || (tab && !saved) ? null : l.match(r);
    if (!m) continue;
    // 글이 이어지지 않는 맨 끝 줄은 보낸 사람이 아니라 덧붙인 말이에요(가상통신, 2026. 12. 23. 오후 3:12)
    const ended = !more && level > 1 && level < 5 && m[0].length === l.length;
    if (!level || (!ended && once(names, `nick${level}`, `${sure} ${m[1]}`, () => isNick(m[1], level, sure, names, known)))) return { who: m[1], n: m[0].length, level };
    odd = { who: '', n: 0 };
  }
  return odd;
}
/** 이 모양(CHAT_HEADS)의 이름 자리에 올 만한 글인지. 매장 이름만 적은 줄은 매장을 적은 것일 수 있어서, 대화인 것이 틀림없을 때만 이름이에요. */
function isNick(name, level, sure, names, known) {
  const ws = wordsOf(name, names, known), called = ws.some((w) => w.c === 'O' || w.k === 'known'), last = (known ? known.mark(name) : name).split(/[\s,/]+/).filter(Boolean).pop() || '';
  if (level === 1) return called || !(ws.some((w) => w.k === 'unit' || w.k === 'ean') || (ws.some((w) => w.c === 'M') && ws.some(hasCap)));
  if (level === 5) return !/\d{4}/.test(name) && ws.every((w) => w.k === 'known' || (w.k === 'name' && w.c === 'O'));
  if (!called || (headKey(last) && !/담당자$/.test(last))) return false;
  if (level === 2) return ws.every((w) => ['name', 'known', 'cut', 'carrier', 'skip'].includes(w.k) && !hasCap(w) && !(w.c === 'M' && /\d/.test(w.text)));
  return !/\d{4}/.test(name) && ws.every((w) => (w.k === 'known' ? w.key === 'supplier' || sure : w.k === 'cut' || (w.k === 'name' && (w.c === 'O' || (w.c === 'W' && /^[가-힣]/.test(w.text))) && !STATE.test(w.text) && !HURT.test(w.text))));
}

// 직함과, 거래처 이름 바로 뒤에 붙여 쓴 직함(가상통신김과장)
const RANK = '과장|차장|부장|팀장|실장|본부장|지사장|소장|점장|대리|주임|사원|직원|이사|상무|전무|대표|사장|매니저', RANKED = new RegExp(`[가-힣]\\s?(?:${RANK})님?$`);
const SENDER_END = `()(?=$|[^가-힣A-Za-z0-9]|님|[가-힣]{0,4}(?:${RANK}|담당자?|영업|본사)님?(?![가-힣]))`;
/** 이름 칸이 거래처 · 매장 · 직함 · 사람 이름뿐인지(가상통신 김과장). 다른 말(액정파손)이 있거나 거래처와 매장을 같이 적었으면 시트의 칸이에요. */
const NICKS = new RegExp(`^(?:[가-힣]{0,4}(?:${RANK}|담당자?|영업|본사)(?:\\d{0,2}[팀부])?)?님?$|^[A-Z]{2,}$`, 'i');
function isNamed(s, known) {
  if (RANKED.test(s)) return true;
  if (known && new Set(known.all(s).map((x) => x.key)).size > 1) return false;
  return bareFirm(known ? known.mark(s).replace(KNOWN_MARK, ' ') : s).split(/[^가-힣A-Za-z0-9]+/).every((w) => {
    const v = w.replace(/님$/, ''), at = SURNAME.indexOf(v[0]);
    // 성씨는 흔한 것만 봐요(선결제)
    return NICKS.test(w) || STORE.test(w) || (/^[가-힣]{3}$/.test(v) && at >= 0 && at < 50 && !/[폰품급됨짐함음제금]$|기계$|박스$/.test(v) && !NOT_NAME.has(v) && !hueless(v));
  });
}
/** 탭으로 나뉜 줄이 라인이 저장한 대화(15:12 | 이름 | 글)인지. 시각 칸이 있는 시트(15:12 | 액정파손 | S26 1234567)와 꼴이 같아서, 파일의 첫 줄이 있거나, 머리줄이 없고 세 칸짜리 줄의
 *  글 칸이 숫자 없는 말이거나, 이름 칸에 거래처나 직함이 들었고 모든 이름 칸이 거래처 · 직함 · 사람 이름뿐일 때만요. 아니면 시트의 칸에 적힌 말이 말없이 빠져요. */
function isSaved(all, names, known) {
  if (!all.includes('\t')) return false;
  // 따옴표로 싼 글에 탭이 들었으면 시트의 칸이 아니라 대화로 보낸 시트예요
  if (SAVED_TOP.test(all) || [...all.matchAll(WRAPPED)].some((m) => m[2].includes('\t'))) return true;
  let talk = false, shop = false, odd = false;
  for (const l of all.split('\n')) {
    const m = l.includes('\t') && l.match(SAVED);
    if (!m) { if (l.includes('\t') && headOf(l.split('\t'))) return false; continue; }
    if (talk || m[2].includes('\t')) continue;
    const nick = () => once(names, 'nick3', `false ${m[1]}`, () => isNick(m[1], 3, false, names, known));
    if (/\p{L}/u.test(m[2]) && !/\d/.test(m[2])) { talk = nick(); if (talk) continue; }
    if (!once(names, 'named', m[1], () => isNamed(m[1], known))) odd = true;
    else shop = shop || ((RANKED.test(m[1]) || !!(known && known.all(m[1]).length)) && nick());
  }
  return talk || (shop && !odd);
}
// 거래처라고 적은 말과 그 뒤의 말(거래처는 새업체입니다 · 매입처 새업체)
const SHOP_SAID = /(?<![가-힣])(?:(?:거래|매입|입고|공급|구매|구입|도매)처|업체명)(?:명|이름)?(?:\s?(?:[:=→]|-+>?)\s?|[은는]? )([^\n\t,|]{1,60})/g;
// 회사 이름의 앞뒤에 붙는 말. 등록한 이름과 카톡 이름의 한쪽에만 적기도 해요
const FIRM = /\(\s?[주유]\s?\)|[㈜㈲]|(?:주식|유한)\s?(?:책임\s?)?회사/g;
const bareFirm = (s) => s.replace(FIRM, ' ').replace(/\([^()]*\)\s*$/, ' ').trim();
// 뒤에 붙은 말을 다 몰라도 이 폰들이 그 거래처 것이라는 말일 수 있어요(시험도매껀데요 · 시험도매한테 받은 거라서요)
const ITS_LIKE = '(?=(?:한테서?|에게서?|에서)\\s?(?:받|온|산|가져)|[꺼껀거것건]|물건|물량|물품|폰|제품|상품)()';
// '시험도매 물건이에요'처럼 다른 말 없이 이 폰들이 그 거래처 것이라고만 적은 글(거래처 이름을 빼고 남은 말)과, 폰 이야기일 수도 있는 말
const ITS_OWN = /^(?:[이그저요](?:거|건|것)들?|여기|위|아래|밑|오늘|금일|전부|모두|다|는|은|도|의|에|에서|한테서?|온|받은|산|보낸|가져온|물건|물량|물품|폰|핸드폰|휴대폰|단말기?|기기|제품|상품|꺼|거|것|건|껍니다|겁니다|입고|매입|분|들|\d{1,3}대|총|합계|으?로|입니다|이에요|예요|에요|이요|이고요?|임|요|부탁|드립니다|드려요|합니다|해요?|주세요|할게요|잡아|넣어|올려)*$/;
const MAYBE_OWN = /물건|물량|물품|폰|단말|기기|제품|상품|[꺼껀껍]|(?<![가-힣])[거건것](?![가-힣])|입고|매입|출고|\d\s?대(?![가-힣])|로\s?(?:잡|넣|올|해|처리)/;
/** 거래처가 안 적힌 폰은 카톡에서 그 줄을 보낸 사람의 거래처예요(`sender`). 글에 적힌 것이 먼저라서, 그 사람이나 대화 밖의 글이 다른 거래처를 물었거나 모르는 이름을
 *  거래처라고 적었으면 비워 둬요. 위아래로 이어져 붙은 다른 거래처는 이름표를 붙였거나(거래처: 시험도매) 그 폰의 줄에 적었거나, 그 사람이나 대화 밖의 글이
 *  '시험도매 물건이에요'라고 적은 것만 그대로 둬요. 지나가는 말(시험도매 도착했어요)이나 다른 거래처 사람의 말이면 보낸 사람 것이고, 이 폰들의 것이라는 말일 수 있으면 물어요.
 *  보낸 사람으로 거래처를 못 정한 폰에는 `stranger`를 달아요. */
function fromSenders(rows, lines, whos, labels, known, names, opt) {
  const ours = new Set((opt.places || []).map(squeeze));
  // 등록한 이름과 회사 말을 뗀 이름 → 등록한 이름들. 뗀 이름이 같은 곳이 둘이면 어디인지 몰라요
  const firms = new Map(), nicks = [];
  for (const s of (opt.suppliers || []).map(String)) for (const n of new Set([s, bareFirm(s)])) {
    const k = squeeze(n);
    if (k.length > 2 && !ours.has(squeeze(s)) && !ours.has(k)) { firms.set(k, (firms.get(k) || new Set()).add(s)); nicks.push(n); }
  }
  const real = (v) => { const s = firms.get(v); return s && s.size === 1 ? squeeze([...s][0]) : v; };
  const find = knownIn({ supplier: nicks, place: opt.places }, SENDER_END, true), like = knownIn({ supplier: nicks }, ITS_LIKE, true), vague = new Set();
  // 두세 글자 이름에 '예요'만 붙은 말은 다른 말일 수 있어서(하나예요) 그 거래처로 안 적어요. 글이 그 말뿐이면 비워 두고 물어요
  const few = new Map();
  for (const s of (opt.suppliers || []).map(String)) for (const k of [s, bareFirm(s)].map(squeeze)) if (k.length > 1 && k.length < 4 && !ours.has(k) && !carrierOf(k)) few.set(k, [...(few.get(k) || []), squeeze(s)]);
  const brief = few.size ? new RegExp(`^(?:네|넵|예)?(?:[이그저요](?:거|건|것)들?[은는]?|전부|모두|다)?(${[...few.keys()].map((k) => k.replace(/\+/g, '\\+')).join('|')})(?:${IS_IT}|${ITS}|입니다)$`) : null;
  const shopOf = (who) => {
    const [hits] = [who, who.replace(FIRM, ' ')].map((w) => new Set(find.all(w).filter((x) => x.key === 'supplier').flatMap((x) => [...firms.get(squeeze(x.name))]))).filter((x) => x.size);
    return hits && hits.size === 1 ? [...hits][0] : '';
  };
  // 보낸 사람 → 거래처. 모르는 사람은 '', 대화 밖의 줄(null)과 대화 제목(undefined)은 그대로예요
  const shops = new Map([[null, null], [undefined, undefined]]);
  for (const who of new Set(whos)) if (!shops.has(who)) shops.set(who, find ? shopOf(who) : '');
  const shopAt = (line) => shops.get(whos[line - 1]), lost = (r) => { if (!r.supplier && whos[r.line - 1]) r.stranger = true; };
  if (!whos.includes(undefined) && !rows.some((r) => shopAt(r.line))) { rows.forEach(lost); return shopAt; }
  // 그 사람들이 말한 거래처들. how: 그 말이 이 폰들의 것이라는 말인지(3 이름표 · 2 그 말뿐 · 1 그럴 수도 · 0 지나가는 말)
  const said = new Map([null, '', ...shops.values()].map((shop) => [shop, new Set()])), how = new Map(), texts = new Map([...said.keys()].map((shop) => [shop, []]));
  const hear = (shop, v, n) => { said.get(shop).add(v); how.set(`${shop}|${v}`, Math.max(n, how.get(`${shop}|${v}`) || 0)); };
  const alone = (text) => unmark(hide(text).replace(SHIP, ' ')); // 전화 · 송장을 뺀 글
  // 등록되지 않은 이름을 거래처라고 적었으면 어디인지 몰라요('?'). '거래처는 내일 연락드릴게요' 같은 말은 아니고요
  const strange = (x) => {
    const ws = known.all(x).length ? [] : wordsOf(x, names);
    return ws.length > 0 && ws.every((w) => w.k === 'name' && w.c === 'O') && !NOTHING.test(x) && !headKey(x.split(' ')[0]) && !/^(?:공지|안내|단가|정책|명단|목록|코드|주문|발주|정산|입금|결제|여러|전체|모든)|(?:[요다죠까네]|완료|부탁|확인|문의)[.!?~\s]*$/.test(x);
  };
  lines.forEach((l, i) => {
    const shop = shopAt(i + 1), hits = known.all(l).filter((x) => x.key === 'supplier'), rest = hits.length ? squeeze(alone(known.mark(l).replace(KNOWN_MARK, ' '))) : '';
    for (const x of hits) hear(shop, squeeze(x.name), ITS_OWN.test(rest) ? 2 : MAYBE_OWN.test(rest) ? 1 : 0);
    if (!hits.length && like && /한테|에게|에서|[꺼껀거것건폰]|물량|물품|제품|상품/.test(l)) for (const x of like.all(l)) { const v = real(squeeze(x.name)); hear(shop, v, 1); if (shop === '') vague.add(v); }
    const told = !hits.length && brief && brief.exec(squeeze(l));
    if (told) { const at = few.get(told[1]), v = at.includes(squeeze(shop)) ? squeeze(shop) : at[0]; hear(shop, v, 1); if (shop === '') vague.add(v); }
    texts.get(shop).push(l);
  });
  for (const [shop, ls] of texts) for (const m of ls.join('\n').matchAll(SHOP_SAID)) {
    const x = alone(m[1].split(' / ')[0]).replace(/(?:입니다|이에요|예요|이요|임)[.!~]*$/, ''), v = squeeze(x);
    if (firms.has(v) || known.all(x).some((k) => k.key === 'supplier' && squeeze(k.name) === v)) hear(shop, real(v), 3); else if (strange(x)) said.get(shop).add('?');
  }
  for (const l of labels) if (l.key === 'supplier' && squeeze(l.value) && !NOTHING.test(l.value)) hear(shopAt(l.line), real(squeeze(l.value)), l.talk ? 0 : 3);
  const wrote = (r, l) => [r.supplier, bareFirm(r.supplier)].map(squeeze).some((v) => v && squeeze(l).includes(v));
  for (const r of rows) if (r.supplier && [(l) => l, alone].some((f) => wrote(r, f(lines[r.line - 1])))) hear(shopAt(r.line), real(squeeze(r.supplier)), 2);
  const titled = (v) => said.has(undefined) && said.get(undefined).has(v) && ![...said].some(([shop, s]) => shop !== undefined && s.has(v)); // 대화 제목에만 있는 이름
  for (const r of rows) {
    const shop = shopAt(r.line), v = real(squeeze(r.supplier)), mine = [said.get(shop), said.get(null)], at = (who) => (how.has(`${who}|${v}`) ? how.get(`${who}|${v}`) : -1);
    if (titled(v)) Object.assign(r, mine.some((s) => s.has('?')) ? { supplier: '' } : { sender: true });
    if (shop && v === squeeze(shop)) r.supplier = shop;
    // 아무도 말로 적지 않은 거래처는 그 폰의 칸(칸마다 한 줄씩 붙은 표)에 적힌 것이에요
    else if (shop && (v ? at(shop) < 2 && at(null) < 2 && at('') < 3 && [...said.values()].some((x) => x.has(v)) : !mine.some((s) => [...s].some((x) => x !== squeeze(shop))))) {
      const ask = v ? at(shop) >= 0 || at(null) >= 0 || at('') > 0 : [...vague].some((x) => x !== squeeze(shop));
      Object.assign(r, { supplier: shop, sender: true }, ask && { doubt: [...new Set([...r.doubt, 'ask'])] }, ask && r.asks && { asks: ['plus', 'ask'] });
    }
    lost(r);
  }
  return shopAt;
}

// 거래처 이름의 끝말. 통신사 · 알뜰폰의 이름(KT모바일 · 에스케이텔레콤)은 그렇게 끝나도 거래처가 아니에요
const FIRM_END = '(?:통신|텔레콤|모바일|유통|상사|상회|네트웍스|샵)', IS_FIRM = new RegExp(`.${FIRM_END}$`), FIRM_APART = new RegExp(`(?<=[가-힣A-Za-z0-9])(?<!점|매장) (?=${FIRM_END}(?![가-힣]))`, 'g');
// 통신사 · 알뜰폰 이름이에요. '○○모바일'이라는 거래처도 있어서 아는 이름만이에요
const NET_FIRM = /^(?:(?:SK|KT|LG|U\+|에스케이|케이티|엘지|유플러스)(?:엠|M|세븐|7|유|U|헬로)?(?:통신|텔레콤|모바일)|(?:헬로|유|U|엠|M|세븐|7|인스|코드|찬스|조이|에이|A|토스|리브|프리티|알뜰|이야기|티플러스|아이즈|모빙|스노우맨|핀다이렉트|쉐이크|이지|스마텔)모바일|프리텔레콤)$/i;
// 제목 줄에서 거래처 이름 곁에 적는 말: 차례 · 대수 · 날짜 · 전화 · 사람(박과장님)
const BESIDE = new RegExp(`^(?:\\d{1,4}[대개번차월일]?|0\\d{8,10}|[가-힣]|(?:거래|입고|매입)처|[가-힣]{0,4}(?:${RANK}|담당자?|영업)님?)$`);
const TALKER = /^\[[^\]]{1,40}\]\s?\[[^\]]{0,10}\d{1,2}:\d{2}\]\s?/; // 카톡에서 복사한 [보낸 사람] [시각]

/** 거래처 이름만 적은 줄의, 목록에 없는 이름. 회사 이름처럼 끝나거나 등록한 이름을 줄여 적은 것(라온 → 라온텔레콤)이에요. 아니면 ''. */
function firmIn(line, suppliers, known) {
  if (line.length > 60 || (known && known.all(line).some((x) => x.key === 'supplier'))) return '';
  const own = line.replace(FIRM_APART, ''); // 강남 통신: 매장(강남점) 이름보다 거래처 이름이 먼저예요
  const words = (known ? known.mark(own).replace(KNOWN_MARK, ' ') : own).replace(TALKER, '').replace(FIRM, ' ').split(/[^\p{L}\p{N}+&]+/u)
    .filter((w) => w && !BESIDE.test(w) && !NAME_NEXT.test(w) && !DROP.has(squeeze(w)) && !carrierSaid(w));
  if (words.length !== 1) return '';
  const isFirm = (s) => {
    const k = squeeze(s);
    if (IS_FIRM.test(s)) return k.length > 2 && k.length < 13 && !NET_FIRM.test(s);
    return k.length > 1 && suppliers.some((x) => squeeze(bareFirm(x)).startsWith(k)) && wordsOf(s, NO_NAMES).every((w) => w.k === 'name' && w.c === 'O');
  };
  return [words[0], words[0].replace(new RegExp(`(?:${NAME_TAILS})$`), '')].find(isFirm) || '';
}

/**
 * 폰들 사이의 제목 줄에 적힌, 목록에 없는 거래처들 `[{name, as}]`. 읽개는 모르는 이름을 그냥 지나가서 그 아래 폰은 앞에 적힌 거래처나 글에 하나뿐인 거래처(as)의
 * 것이 돼요. 그 이름이 목록에 있었으면 달리 읽혔을 폰이 있을 때만이에요. rows: 그 글에서 읽은 폰들, read: 그것을 읽은 함수.
 */
export function unlisted(text, rows, opt = {}, read = readStock) {
  const suppliers = (opt.suppliers || []).map(String), known = knownIn({ supplier: suppliers, place: opt.places });
  const names = [...new Set(startOf(text).split('\n').map((l) => firmIn(l, suppliers, known)))].filter(Boolean);
  if (!names.length || !rows.length) return [];
  const all = new Set(rows.map((r) => r.supplier).filter(Boolean)), only = all.size === 1 && !rows.some((r) => r.sender) ? [...all][0] : '';
  const mine = new Map(rows.map((r) => [`${r.brand} ${r.number}`, r.supplier || only])), out = [];
  for (const { brand, number, supplier: name } of read(text, { ...opt, suppliers: [...suppliers, ...names] }).rows) {
    const as = mine.get(`${brand} ${number}`), [a, b] = [as, name].map(squeeze);
    if (as && names.includes(name) && !a.includes(b) && !b.includes(a) && !out.some((x) => x.name === name && x.as === as)) out.push({ name, as });
  }
  return out;
}

/** 어느 폰의 것인지 아는 운송장을 그 폰의 `tracking`에 적어요. 매장이나 거래처가 섞인 글에서 남의 운송장이 붙으면 안 돼요: 같은 줄 → 그 사람이 보낸 폰(안 보냈으면 그
 *  사람의 거래처 폰) → 그 가운데 매장 · 거래처 이름표로 나뉜 덩이나, 폰과 송장을 번갈아 적은 차례. 누구 것인지 모르는 것은 안 적어요.
 *  unread: 번호를 못 읽은 줄들. 그 줄의 송장은 송장이 안 적힌 폰이 한 곳의 것뿐일 때만(합친 칸) 그 폰들에 적고, 아니면 돌려줘요(`free`: 다른 폰의 것이 아니에요). */
function ownShips(places, ships, labels, whos, shopAt, unread) {
  const own = new Map(places.map(([, r]) => [r, new Set()])), rows = [...own.keys()], at = new Map(), who = (x) => whos[x.line - 1], byLine = (x, y) => x.line - y.line;
  for (const [line, r] of places) { if (!at.has(line)) at.set(line, []); at.get(line).push(r); }
  const give = (list, n) => { for (const r of list) own.get(r).add(n); };
  const single = (list) => new Set(list.map((r) => `${squeeze(r.supplier)}|${squeeze(r.place)}`)).size === 1, lost = [];
  for (const s of ships) give(at.get(s.line) || [], s.n);
  const bare = rows.filter((r) => !own.get(r).size); // 제 줄에 송장이 없는 폰들
  const rest = ships.filter((s) => {
    if (at.has(s.line) || !unread.has(s.line)) return !at.has(s.line);
    const open = bare.filter((r) => who(r) === who(s));
    if (single(open)) give(open, s.n); else lost.push(s);
    return false;
  }).sort(byLine);
  const marks = labels.filter((l) => l.key !== 'carrier').sort(byLine), is = (m) => (r) => squeeze(r[m.key]) === squeeze(m.value);
  for (const p of new Set(rest.map(who))) {
    const mine = rows.filter((r) => who(r) === p), said = rest.filter((s) => who(s) === p);
    // 송장 줄에 매장이나 거래처를 적었으면 그 폰들. 그 사람이 보낸 폰에 없으면 다른 사람이 보낸 것에서 찾아요
    const told = (s) => { const at = marks.filter((m) => m.line === s.line); return at.length > 0 && [mine, rows].map((list) => list.filter((r) => at.every((m) => is(m)(r)))).find((list) => list.length); };
    if (!mine.length) { for (const s of said) { const shop = squeeze(shopAt(s.line)); give(told(s) || (shop ? rows.filter((r) => squeeze(r.supplier) === shop) : []), s.n); } continue; }
    if (single(mine)) { for (const s of said) give(told(s) || mine, s.n); continue; }
    // 폰과 송장이 나온 차례. 송장으로 시작해 폰으로 끝나면 바로 아래, 폰으로 시작해 송장으로 끝나면 바로 위의 폰들이 그 송장의 것이에요. zone: 바로 위 이름표의 차례
    const runs = [], run = new Map(), zone = new Map();
    let k = -1;
    for (const x of [...mine, ...said].sort(byLine)) {
      if (!runs.length || own.has(x) !== own.has(runs[runs.length - 1][0])) runs.push([]);
      runs[runs.length - 1].push(x);
      run.set(x, runs.length - 1);
      while (marks[k + 1] && marks[k + 1].line <= x.line) k += 1;
      zone.set(x, k);
    }
    const ends = [runs[0], runs[runs.length - 1]].map((x) => own.has(x[0])), step = ends[0] === ends[1] ? 0 : ends[0] ? -1 : 1;
    const near = (s) => (step ? runs[run.get(s) + step] : mine), used = new Set(said.map((s) => zone.get(s)));
    const lead = step > 0 && said.every((s) => zone.get(near(s)[0]) > zone.get(s)); // 송장을 이름표 앞마다 적은 글(송장 ↵ 매장 ↵ 폰 ↵ 송장 ↵ 매장 ↵ 폰)
    for (const s of said) {
      const z = zone.get(s), block = z < 0 || lead ? [] : mine.filter((r) => zone.get(r) === z && is(marks[z])(r));
      // 송장보다 위에 제 송장이 없는 덩이가 더 있으면 어느 덩이 것인지 몰라요
      const open = block.length && step < 0 ? near(s).filter((r) => !used.has(zone.get(r))) : [];
      give(told(s) || (block.length ? [...block, ...open] : near(s)), s.n);
    }
  }
  for (const [r, set] of own) if (set.size) r.tracking = [...set].join(', ');
  return lost.map((s) => ({ ...s, free: !rows.some((r) => own.get(r).has(s.n)) }));
}

/** 글에 적힌 모두 몇 대. 묶음마다 적었으면(SKT 총 2대 · KT 총 1대) 더하고, 같은 말을 위아래로 되풀이했으면 한 번만 세요. */
function saidOf(saids, seq, ours) {
  if (ours !== null) return ours;
  if (!saids.length) return null;
  let n = 0, k = 0, blocks = 0; // 'n대' 줄로 나뉜, 번호가 있는 묶음의 수
  seq.forEach((x, i) => {
    if (k < saids.length && saids[k].at <= i) { while (k < saids.length && saids[k].at <= i) k += 1; n = 0; }
    if (x.t === 'unit' || x.t === 'zero') { if (!n) blocks += 1; n += 1; }
  });
  return blocks >= saids.length ? saids.reduce((sum, s) => sum + s.n, 0) : Math.max(...saids.map((s) => s.n));
}

/** 대수를 적은 모델 줄마다 그 대수(only)와 그 아래 다음 모델까지의 번호들 `[{text, said, units, ends, stop, from, to}]`(from · to: 그 모델의 줄들). 모델이나 색을 몰아 적었거나 번호가
 *  하나도 없으면 무엇의 대수인지 몰라서 빼요. stop: 모델 줄에 적은 것과 다른 색 · 용량의 번호가 나오는 자리. 거기까지만 세요. ends: 그 앞까지만 센 대수일 수도 있는 자리(later: 두 줄
 *  사이에 '하나 더 있어요'나 새 거래처 · 매장 제목이 있는지). 거기까지나 모두 센 것이 적은 대수와 같으면 맞는 글이에요. */
function toldOf(seq, later) {
  const out = [], unit = (x) => x.t === 'unit', head = (x) => (x.t === 'name' || (unit(x) && x.name)) && !x.part;
  let top = null, was = true; // was: 바로 앞의 모델에 번호가 있었어요
  const close = (to) => { if (top && top.only && top.units.length) out.push({ text: textOf(top.own), said: top.only, units: top.units, ends: top.ends, stop: Math.min(top.stop, top.units.length), from: top.line, to }); };
  /** 모델 줄에 적은 것과 다른 색 · 용량인지. 모델 줄에 안 적었으면 아래의 색은 모두 그 모델의 것이에요. */
  const other = (w) => (w.c === 'C' ? top.own.some((x) => x.c === 'C') && !top.own.some((x) => plainOf(x) === plainOf(w)) : hasCap(w) && SIZED.test(textOf(top.own)) && !textOf(top.own).includes(plainOf(w)));
  for (const x of seq) {
    if (head(x)) {
      close(x.line);
      was = !top || top.units.length > 0;
      top = { own: unit(x) ? [] : x.own, only: was && x.only, line: x.line, seen: x.line, turn: x.turn, units: unit(x) ? [x] : [], ends: [], stop: Infinity };
    } else if (!top) { if (unit(x)) return []; } // 번호를 모델보다 먼저 적는 글
    else if (unit(x) ? x.turn !== top.turn : x.t !== 'flaw' && (x.t !== 'name' || x.told)) top.only = 0;
    else {
      const n = top.units.length;
      if (x.own && x.own.some(other)) top.stop = Math.min(top.stop, n);
      if (!unit(x)) continue;
      if (x.note || (n && top.units[n - 1].hued) || later(top.seen, x.line)) top.ends.push(n);
      top.seen = x.line;
      top.units.push(x);
    }
  }
  close(Infinity);
  return out;
}

const blankUnit = (line, u) => ({ t: 'unit', line, turn: 0, brand: u.brand, number: u.number, raw: u.raw, format: u.format, code: u.code, gtin: null,
  name: '', carrier: null, defect: false, cost: null, supplier: '', place: '', note: '', own: [], doubt: [] });

/** 폰마다 세로로 적은 글(모델: · 일련번호: · 통신사:)을 폰으로 나눠서 번호와 이름표에 card(폰 번호)를 적어요 → `{cards: 그런 글인지, seq: 색 · 용량 줄을 제 폰의 모델과 번호 사이로 옮긴 것}`.
 *  폰의 첫 칸은 글의 첫 칸과 같아요: 모델이 나올 때마다, 번호를 먼저 적는 글이면 번호가 나올 때마다 새 폰이에요. 모델까지 한 줄에 적은 폰은 따로예요(card 0).
 *  이름표에는 after(그 폰의 번호 뒤에 적었어요) · edge(그 폰의 칸이 끝났어요) · up · down(빈 줄로 보아 위 폰 · 아래 폰의 것이에요) · lone(위아래가 다 비어서 몰라요)도 적어요. */
function cardsOf(seq, labels, forms, gapped) {
  // M: 모델 줄 · N: 번호 · one: 모델까지 한 줄에 적은 폰 · L: 이름표
  const kind = (x) => (!x.t ? 'L' : x.t === 'unit' ? forms[x.line] || (x.name && !x.part ? 'one' : 'N') : x.t === 'name' && !x.part ? 'M' : '');
  const rows = [...seq.filter((x) => x.line), ...labels].sort((x, y) => x.line - y.line).map((x) => ({ x, k: kind(x) }));
  const firsts = rows.filter(({ k }) => k === 'M' || k === 'N').map(({ k }) => k), byNumber = firsts[0] === 'N' && firsts[firsts.length - 1] === 'M';
  let card = 0, count = 0, was = null, wait = [], after = false, loose = false; // loose: 줄마다 띄어 적은 글
  for (const { x, k } of rows) {
    const hole = !!was && gapped(was.x.line, x.line);
    if (!k && wait.length) { was = { x, k }; continue; } // 색 · 용량 줄만 보고는 어느 폰의 이름표인지 몰라요. 다음 모델이나 번호까지 기다려요
    if (k === 'L') { Object.assign(x, { card, after, gap: hole, edge: true, up: false, down: false, lone: false }); wait.push(x); continue; }
    const next = k === 'one' || (byNumber ? k === 'N' && (!was || was.k !== 'N') : (k === 'M' && !(was && was.x.line === x.line && x.t === 'unit')) || (k === 'N' && !card && forms[x.line] === 'N'));
    for (const l of wait) { const far = gapped(l.line, x.line); Object.assign(l, { edge: next, up: !l.gap && far, down: l.gap && !far && (next || x.t === 'unit'), lone: l.gap && far && !loose }); }
    if (next) { card = k === 'one' ? 0 : count += 1; after = false; } else if (hole) loose = true;
    if (x.t === 'unit') { x.card = card; after = true; }
    was = { x, k };
    wait = [];
  }
  return { cards: forms.some(Boolean), seq: inOrder(seq, rows, gapped) };
}

/** 모델과 번호가 하나씩 번갈아 나오는 글이면, 그 사이와 앞뒤에 적은 칸이 어느 폰의 것인지 가려요 → 색 · 용량 줄을 제 폰의 모델과 번호 사이로 옮긴 seq. 이름표에는
 *  그 폰의 card를 적어요. 두 폰 사이의 칸은 앞 폰의 뒤인지 다음 폰의 앞인지를 이렇게 봐요: 폰마다 하나씩 적은 칸은 차례대로, 아니면 빈 줄로, 그래도 모르면
 *  같은 칸이 글의 맨 앞에 있는지(다음 폰) 맨 뒤에 있는지(앞 폰)로요. 다음 폰의 것 뒤에 적은 칸은 다음 폰의 것이고, 앞 폰의 것 앞에 적은 칸은 앞 폰의 것이에요. */
function inOrder(seq, rows, gapped) {
  const main = rows.filter(({ k }) => k && k !== 'L'), byModel = main.length > 0 && main[0].k === 'M', n = main.length / 2, end = main.length;
  if (!n || n % 1 || !main.every(({ x, k }, i) => (k === 'M' ? x.t === 'name' : k === 'N' && (!x.name || x.part)) && (k === 'M') === (byModel === (i % 2 === 0)))) return seq;
  const phones = Array.from({ length: n }, (_, i) => { const [a, b] = [main[2 * i].x, main[2 * i + 1].x]; return { model: byModel ? a : b, unit: byModel ? b : a, parts: [], inner: {} }; });
  const is = { hue: (w) => w.c === 'C', cap: (w) => hasCap(w) || (w.c === 'M' && capEnd(w.text)) }, value = (x, kind) => squeeze(textOf(x.own.filter(is[kind])));
  const kinds = {}, spots = Array.from({ length: end + 1 }, () => []), moved = new Set(); // spots: 앞에 나온 모델과 번호의 수(p)마다 그 자리에 적은 칸들
  let p = 0;
  for (const { x, k } of rows) {
    if (k && k !== 'L') { p += 1; continue; }
    // 번호 뒤에 숫자만 적은 줄(워치의 40)은 크기가 아니라 대수나 금액이에요
    if (k ? !x.colon : !x.part || (byModel && p && p % 2 === 0 && !x.own.some((w) => is.hue(w) || is.cap(w)))) continue;
    const far = p > 0 && gapped(main[p - 1].x.line, x.line), near = p < end && gapped(x.line, main[p].x.line);
    const kind = k ? x.key : x.own.some(is.hue) ? 'hue' : 'cap', cell = { x, p, kind, gap: far - near, side: 0 }; // side · gap: 1 다음 폰, -1 앞 폰, 0 몰라요
    (kinds[kind] = kinds[kind] || []).push(cell);
    spots[p].push(cell);
    if (!k) moved.add(x);
    if (p % 2) phones[p >> 1].inner[kind] = true;
  }
  for (const cells of Object.values(kinds)) {
    const top = !cells[0].p, last = cells[cells.length - 1].p === end;
    const even = cells.length === n && cells.every((c, i) => c.p === 2 * i + 1 || (c.p === 2 * i && (!i || c.gap >= 0)) || (c.p === 2 * i + 2 && (c.p === end || c.gap <= 0)));
    cells.forEach((c, i) => { c.side = even ? 2 * i + 1 - c.p : !c.x.part ? 0 : !c.p ? 1 : c.p === end ? -1 : c.gap || top - last; });
  }
  spots.forEach((cells, at) => {
    const next = cells.findIndex((c) => c.side > 0), prev = cells.map((c) => c.side).lastIndexOf(-1), inner = at % 2 === 1, up = phones[(at - 1) >> 1], down = phones[at >> 1];
    cells.forEach(({ x, kind, side }, i) => {
      if (!side && !inner) side = next >= 0 && i > next ? 1 : i < prev ? -1 : 0;
      if (!x.part) { if (side || inner) Object.assign(x, { card: (inner || side < 0 ? up : down).unit.card, edge: false, down: false }); return; }
      if (!side && !inner) {
        // 색을 이미 적은 폰의 것은 아니에요. 번호를 먼저 적는 글이면 모델 줄에 이어 적은 것이고, 아니면 몰라서 물어요
        const [a, b] = [up, down].map((c) => !!(c.inner[kind] || value(c.model, kind)));
        side = a !== b ? a - b : byModel || spots[0].length ? 0 : -1;
        if (!side) x.asked = down.model.asked = true;
      }
      const { model, parts } = side > 0 ? down : up, had = value(model, kind);
      if (!inner && had && had !== value(x, kind)) x.asked = true;
      if (!parts.some((y) => textOf(y.own) === textOf(x.own))) parts.push(x);
    });
  });
  // 모델이 먼저면 모델 바로 뒤로, 번호가 먼저면 모델까지 번호 앞으로 옮겨요
  const before = new Map(), after = new Map();
  for (const { model, unit, parts } of phones) if (byModel) after.set(model, parts); else { model.turn = unit.turn; before.set(unit, [model, ...parts]); moved.add(model); }
  return seq.flatMap((x) => (moved.has(x) ? [] : [...(before.get(x) || []), x, ...(after.get(x) || [])]));
}

/** 줄에 붙지 않은 것(모델 줄 · 색 줄 · 상품 바코드 줄 · 이름표 줄)을 번호에 붙이고, 겹친 번호를 하나로 세요. */
function settle(seq, miss, labels, box, forms, gapped) {
  const isUnit = (x) => x.t === 'unit';
  // 다섯·여섯 자리만 있는 줄: 다른 줄이 일곱 자리거나 위가 갤럭시 모델 줄이면 앞의 0이 빠진 것
  const seven = seq.some((x) => isUnit(x) && x.brand === 'samsung' && !x.raw), any = seq.some(isUnit);
  // 숫자만 적은 줄(17)은 바로 아래가 색 · 용량 줄이거나, 폰마다 칸(색 · 통신사 …)을 한 줄씩 적은 글의 모델 자리면 모델이에요. 10, 11, 12로 이어진 차례는 아니에요
  const main = seq.filter((x) => isUnit(x) || x.t === 'age' || (x.t === 'name' && !x.part));
  const paired = main.length % 2 === 0 && main.every((x, i) => isUnit(x) === (isUnit(main[0]) === (i % 2 === 0))) && (seq.filter((x) => x.part).length + labels.length) * 2 >= main.length;
  let last = null, was = 0, listed = false;
  seq = seq.flatMap((x, i) => {
    if (x.t === 'age') {
      const { word, ...at } = x, n = Number(word.text), y = seq[i + 1];
      listed = n < 11 || (listed && n === was + 1);
      was = n;
      return !listed && (paired || (y && y.t === 'name' && y.part)) ? [{ ...at, t: 'name', own: [word] }] : [];
    }
    if (x.t === 'name') last = x;
    if (x.t === 'short') { if (x.sure || any) miss(x.line, x.text, 'length'); return []; }
    if (x.t !== 'zero') return [x];
    if (!x.digits.endsWith('00') && !SHORT_DATE.test(x.digits) && (seven || (last && SAMSUNGISH.test(textOf(last.own))))) {
      const { t, digits, text, ...more } = x;
      return [{ ...blankUnit(x.line, zeroUnit(digits)), ...more, doubt: ['zero'] }];
    }
    miss(x.line, x.text, 'length');
    return [];
  });

  // '256 블랙 17'의 17은 위에 용량을 안 적은 모델 줄(17프로)이 있으면 그 모델의 대수예요. '17 블랙'의 17도 위의 번호가 같은 모델(아이폰 17 256)이거나, 아래 번호의
  // 수와 같거나, 색 없이 적은 모델 줄 바로 아래면(17프로 256 ⏎ 12 블랙) 모델이 아니에요. 맨 뒤 것은 새 모델일 수도 있어서 물어요
  let top = null, few = false;
  const down = (i) => { let n = 0; while (seq[i + n + 1] && isUnit(seq[i + n + 1])) n += 1; return n; };
  for (const [i, x] of seq.entries()) if ((x.t === 'name' || (isUnit(x) && x.name)) && !x.part && !x.maker) {
    const age = top && x.own.find((w) => w.lone), plain = !!age && ((i && isUnit(seq[i - 1]) && sameAge(top.own, x.own)) || down(i) === Number(age.text));
    few = !!age && (few || (seq[i - 1] === top && !isUnit(top) && !top.own.some((w) => w.c === 'C')));
    if (!plain && !few && !(top && x.t === 'name' && x.own.some((w) => w.guess) && !top.own.some(hasCap))) { top = x; continue; }
    x.part = true;
    x.own = x.own.filter((w) => !w.guess && !w.lone);
    if (few && !plain) x.asked = true;
    if (isUnit(x)) { x.name = textOf(x.own); if (x.asked) x.doubt.push('ask'); }
  }

  // 칸마다 한 줄씩 붙은 글(모델 · 색 · 번호 · 금액이 되풀이): 모델마다 맨 끝에 00으로 끝나는 번호가 하나씩 있으면 그것은 금액이에요
  const blocks = [];
  for (const x of seq) if (x.t === 'name' && !x.part) blocks.push({ own: x.own, units: [] }); else if (isUnit(x) && blocks.length) blocks[blocks.length - 1].units.push(x);
  const priced = ({ own, units: us }) => us.length > 1 && !us.some((u) => u.name) && us.filter(isRound).length === 1 && isRound(us[us.length - 1]) && (blocks.length > 1 || APPLISH.test(textOf(own)));
  if (!box && blocks.length && blocks.every(priced)) { const cost = new Set(blocks.map((b) => b.units[b.units.length - 1])); seq = seq.filter((x) => !cost.has(x)); }

  // 없거나 나중에 온다는 모델을 말한 줄은, 바로 곁에 다른 모델 줄이 있으면 번호의 모델이 아니에요
  for (let i = 0; i < seq.length; i++) {
    const run = [];
    while (i < seq.length && seq[i].t === 'name' && !seq[i].part) run.push(seq[i++]);
    if (run.some((x) => !x.away)) for (const x of run) if (x.away) x.t = 'away';
  }

  // 모델 줄. 번호가 먼저이고 글이 모델 줄로 끝나면 아래 모델이 위 번호들의 것이에요
  const open = (x) => isUnit(x) && !x.maker && (!x.name || x.part);
  const isModelLine = (x) => x.t === 'name' && !x.part;
  const told = seq, { cards, seq: flow } = cardsOf(seq, labels, forms, gapped);
  seq = flow; // 이름은 고친 차례로 붙이고, 나머지(불량 · 취소 · 바코드)는 적힌 차례로 봐요
  const firstUnit = seq.findIndex(isUnit), firstName = seq.findIndex((x) => x.t === 'name');
  let lastUnit = -1, lastName = -1;
  seq.forEach((x, i) => { if (isUnit(x)) lastUnit = i; else if (x.t === 'name') lastName = i; });
  const back = firstName >= 0 && firstUnit >= 0 && open(seq[firstUnit]) && firstUnit < firstName && lastName > lastUnit;
  const doubt = (u, d) => { if (!u.doubt.includes(d)) u.doubt.push(d); };
  const hue = (m) => m.own.some((w) => w.c === 'C');
  // 모르는 말이 섞였으면 그 말이 색일 수 있어서, 위의 색은 물려주지 않아요
  const noHue = (own) => own.filter((w) => w.c !== 'C');
  const onto = (base, x) => recolour(x.novel ? noHue(base.own) : base.own, x.vague ? noHue(x.own) : x.own);
  const merge = (base, x) => ({ ...base, t: 'name', own: onto(base, x), novel: x.novel, carrier: x.carrier || base.carrier, defect: x.defect || base.defect, asked: x.asked || base.asked, faded: false, lent: !hue(x) && base.lent, toned: hue(x) || !!base.toned, sub: x.state, vague: x.vague || base.vague, src: [...(base.src || [base]).filter((m) => !m.part), x] });
  const give = (u, tag, unsure) => {
    for (const m of tag.src || [tag]) m.used = true;
    if (tag.lost || u.alien) { u.carrier = u.carrier || (isUnit(tag) ? null : tag.carrier); doubt(u, 'above'); return; }
    const text = textOf(tag.own);
    if (APPLISH.test(text)) Object.assign(u, asApple(u));
    if (APPLISH.test(text) ? u.brand === 'samsung' : SAMSUNGISH.test(text) && u.brand === 'apple') return;
    const own = u.part ? onto(tag, u) : tag.own;
    u.name = textOf(own);
    u.own = own;
    u.part = false;
    u.carrier = u.carrier || (isUnit(tag) ? null : tag.carrier) || null;
    u.defect = u.defect || (!isUnit(tag) && !!tag.defect);
    for (const s of isUnit(tag) ? [] : [tag.state, tag.sub]) if (s && !u.note.includes(s)) u.note = `${u.note} ${s}`.trim().slice(0, NOTE_MAX);
    if (tag.asked || tag.faded || own.some((w) => w.guess)) doubt(u, 'ask');
    for (const d of kindDoubt(own)) doubt(u, d);
    if (unsure || isUnit(tag) || tag.weak || tag.vague || tag.novel || u.novel || tag.turn !== u.turn || (u.heard && u.heard.line > tag.line && u.heard.own.some((w) => (w.c === 'M' || hasCap(w)) && !tag.own.some((y) => squeeze(y.text) === squeeze(w.text))))) doubt(u, 'above');
  };

  if (back) {
    let from = null, parts = [];
    for (const x of [...seq].reverse()) {
      if (x.t === 'name' && x.part) parts.push(x);
      else if (x.t === 'name') { from = x.maker && !x.lost ? null : parts.reduceRight(merge, x); parts = []; } else if (open(x)) {
        if (parts.length && from) from = parts.reduceRight(merge, from);
        parts = [];
        if (from) give(x, { ...from, turn: x.turn });
      }
    }
  } else {
    let from = null, count = 0;
    /** 몰아 적은 이름들과 그 아래의 번호들 → 이름마다의 대수(적은 대수의 합이나 이름의 수가 번호 수와 맞을 때만). */
    const split = (list, units) => { const counts = list.map((m) => m.told || 0), sum = counts.reduce((a, b) => a + b, 0); return sum === units.length && counts.every(Boolean) ? counts : list.length === units.length ? list.map(() => 1) : null; };
    const deal = (list, units, each) => each.reduce((k, n, m) => { for (const u of units.slice(k, k + n)) give(u, list[m], true); return k + n; }, 0);
    const opens = (k) => { const units = []; for (; k < seq.length && open(seq[k]); k++) units.push(seq[k]); return units; };
    for (let i = 0; i < seq.length; i++) {
      const x = seq[i];
      if (x.t === 'name') {
        // 색이나 용량만 적은 줄이 번호 없이 잇따라요(블랙 2대 ⏎ 화이트 1대). 짝을 못 지으면 그 색 · 용량을 비우고 물어요
        let last = i;
        const hued = x.part && hue(x), sized = x.part && x.own.some(hasCap);
        for (let y = seq[i + 1]; y && y.part && y.t === 'name' && ((hued && hue(y)) || (sized && y.own.some(hasCap))); y = seq[last + 1]) last += 1;
        if (last > i && from && !from.maker) {
          const parts = seq.slice(i, last + 1), units = opens(last + 1), each = split(parts, units);
          if (each) deal(parts.map((y) => merge(from, y)), units, each);
          from = { ...from, src: from.src || [from], own: from.own.filter((w) => !(hued && w.c === 'C') && !(sized && w.c === 'D' && hasCap(w))), faded: true };
          count = 0;
          i = last + (each ? units.length : 0);
          continue;
        }
        if (x.part) { from = from && !from.maker ? merge(from, x) : from || { ...x }; count = 0; continue; }
        // 모델을 몰아 적고 번호를 몰아 적은 글
        const list = [x];
        let j = i + 1;
        while (j < seq.length && isModelLine(seq[j]) && seq[j].turn === x.turn) list.push(seq[j++]);
        const real = list.filter((m, k) => !m.maker && (k === list.length - 1 || m.own.some((w) => w.c === 'C' || hasCap(w)) || /\d{3}/.test(textOf(m.own))));
        const units = real.length > 1 ? opens(j) : [];
        if (units.length) {
          const each = split(real, units);
          if (each) deal(real, units, each);
          else if (real.every((m) => textOf(noHue(m.own)) === textOf(noHue(x.own)))) for (const u of units) give(u, { ...x, own: noHue(x.own), faded: true }); // 모델은 하나이고 색마다의 대수가 안 맞아요
          for (const m of list) m.used = true;
          i = j + units.length - 1;
          from = null;
          continue;
        }
        const was = from;
        from = list[list.length - 1];
        // 모델 줄 바로 아래의 못 읽는 모델 줄은 그 모델의 설명일 수 있어요
        if (from.lost && real.length) { from = real[real.length - 1]; from = { ...from, weak: true, src: [from] }; }
        if (from.away && was && !was.maker) from = { ...from, weak: true, src: [from] };
        count = 0;
        i = j - 1;
        // 색이 번호 다음 줄에 오는 글: 모델 줄에 색이 없고, 다음 모델까지 번호 · 색이 번갈아 있어요
        if (from.maker || hue(from)) continue;
        const pairs = [], cap = (m) => m.own.some(hasCap);
        let run = [], k = j, base = from;
        while (seq[k] && seq[k].t === 'name' && seq[k].part && !hue(seq[k])) base = merge(base, seq[k++]); // 용량을 따로 적은 줄까지가 모델이에요
        for (; k < seq.length && !isModelLine(seq[k]) && (seq[k].t !== 'unit' || (open(seq[k]) && !seq[k].part)); k++) {
          const end = pairs[pairs.length - 1];
          if (isUnit(seq[k])) { run.push(seq[k]); if (seq[k].hued) { pairs.push([run, []]); run = []; } } else if (seq[k].t === 'name') {
            if (!run.length && (!end || end[1].some(hue(seq[k]) ? hue : cap))) break;
            if (run.length) pairs.push([run, [seq[k]]]); else end[1].push(seq[k]);
            run = [];
          }
        }
        const caps = pairs.filter(([, parts]) => parts.some(cap)).length; // 용량도 번호 뒤에 적는 글이면 번호마다 적어요
        if (pairs.some(([, parts]) => parts.length) && pairs.every(([, parts]) => !parts.length || parts.some(hue)) && (!caps || (base === from && caps === pairs.length)) && !run.length && (k === seq.length || isModelLine(seq[k]))) {
          for (const [us, parts] of pairs) for (const u of us) give(u, parts.length ? parts.reduce(merge, base) : { ...base, faded: true });
          i = k - 1;
        }
      } else if (open(x)) {
        if (from && (from.lost || x.alien)) give(x, from);
        if (from && x.alien) from = { t: 'name', turn: x.turn, own: [], maker: '?', lost: true };
        if (!from || from.maker) continue;
        if (from.part) { x.own = x.part ? recolour(from.own, x.own) : from.own; x.name = textOf(x.own); x.part = true; continue; }
        count += 1;
        const own = x.part;
        give(x, from, (!!from.told && count > from.told) || (from.lent && !own));
        // 색을 새로 적은 번호 아래의 번호만 있는 줄은 그 색으로 보고 물어요
        if (own) from = { ...from, own: x.own, lent: true };
        // 아래에 모르는 말이 낀 번호 다음부터는 물어요. 색을 한 줄씩 적는 글이면 앞의 색도 물려주지 않아요
        if (x.hued) from = from.toned ? { ...from, own: noHue(from.own), faded: true } : { ...from, lent: true };
      } else if (isUnit(x)) { from = x; count = 0; }
    }
  }

  seq = told;
  seq.forEach((x, i) => { if (isUnit(x)) lastUnit = i; });

  // 번호를 못 받은 모델 줄. 제목(17프로 입고분)과, 아래에 같은 이름의 폰이 있는 요약 줄은 아니에요. 표의 줄(row)은 언제나 번호가 있어야 해요. 한 대 값을 적은 줄은
  // 글에 번호가 하나도 없어도 말해요: 뒤의 금액을 번호로 안 본 것이에요
  const named = new Set(seq.filter(isUnit).map((u) => squeeze(u.name)));
  for (const [i, x] of seq.entries()) {
    // 모델을 못 읽은 줄은 아래 번호가 비어 있거나 글이 그 줄로 끝날 때 알려요. 바로 아래가 모델 줄이면 제목(S26 시리즈 입고 안내)이에요
    if (x.lost ? !any || !(x.used || i > lastUnit) : (!isModelLine(x) && x.t !== 'away') || x.used || x.maker || !x.own.length) continue;
    if (!x.lost && !x.row && ((!any && x.text.search(EACH) < 0) || !(hue(x) || x.own.some(hasCap) || /\d{3}/.test(textOf(x.own))) || named.has(squeeze(textOf(x.own))))) continue;
    miss(x.line, x.text, 'none');
    // 맨 끝의 모델 줄은 바로 위 번호의 것일 수도 있어요
    const u = seq[lastUnit];
    if (u && !x.row && !x.away && i > lastUnit && !back && u.name && u.line !== x.line) doubt(u, 'above');
  }

  // 상품 바코드 줄. 먼저 나온 것이 머리예요. 모델이 다른 폰까지 이어지지 않아요
  const firstEan = seq.findIndex((x) => x.t === 'ean');
  if (firstEan >= 0) {
    const up = seq.findIndex(isUnit) < firstEan && (() => { for (let i = seq.length - 1; i >= 0; i--) { if (seq[i].t === 'ean') return true; if (isUnit(seq[i])) return false; } return false; })();
    let gtin = null, name = null;
    for (const x of up ? [...seq].reverse() : seq) {
      if (x.t === 'ean') { gtin = x.gtin; name = null; } else if (isUnit(x)) {
        if (name === null) name = x.name;
        if (!x.gtin && x.name === name) x.gtin = gtin;
      }
    }
  }

  // 모델이나 색이 다른 폰들에 같은 상품 바코드가 붙어 있으면(송장 번호를 끌어 채운 칸 …) 안 믿어요
  const shops = new Map();
  for (const x of seq) if (isUnit(x) && x.gtin && x.name) shops.set(x.gtin, (shops.get(x.gtin) || new Set()).add(squeeze(x.name)));
  for (const x of seq) if (isUnit(x) && x.gtin && (shops.get(x.gtin) || []).size > 1) x.gtin = null;

  // 이름표 줄(입고처 · 통신사 · 매장): 위에서 가장 가까운 것이에요. 첫 이름표가 첫 번호보다 아래이고 글이 이름표로 끝나면 아래에서 가장 가까운 것
  const group = (xs, by) => { const m = new Map(); for (const x of xs) if (m.has(x[by])) m.get(x[by]).push(x); else m.set(x[by], [x]); return m; };
  const units = seq.filter(isUnit), lines = group(units, 'line'), phones = group(units, 'card');
  phones.delete(0);
  const attach = (key, xs, has, card) => {
    const open = xs.filter((u) => !u[key]); // 자기 줄에 값을 적은 폰은 위아래를 가리는 데서 빼요
    if (!open.length || !has.length) return;
    const end = has[has.length - 1], one = card && has.every((l) => l.value === end.value && !l.down);
    const late = has[0].line > open[0].line, last = end.line > open[open.length - 1].line && !end.down, below = late && (one || last || has.every((l) => l.up && l.edge)), mine = has.map(() => []), busy = new Set();
    let k = below ? 0 : -1;
    for (const x of xs) {
      while (k + 1 < has.length && (below ? has[k].line < x.line : has[k + 1].line <= x.line)) k += 1;
      if (k >= 0 && (one || !(below && has[k].line < x.line))) { if (x[key]) busy.add(has[k]); else mine[k].push(x); }
    }
    has.forEach((l, i) => {
      // 번호 없이 이어진 대수 줄(SKT 3대 · KT 2대)은 아래 번호들의 요약이에요. 한 줄에 둘을 적은 것(통신사: SKT / KT)은 한 대씩이고요. 대수의 합이 맞으면 차례대로
      // 보고 물어요, 안 맞으면 어느 것인지 몰라요. 제 폰이 있는 줄(busy: 폰마다 값을 따로 적은 묶음)은 요약이 아니에요
      const us = mine[i], run = [l], step = below ? 1 : -1, joins = (r) => r && !busy.has(r) && (l.told ? r.told : r.line === l.line);
      if (us.length && (l.told !== us.length || has.some((r) => r !== l && r.line === l.line))) for (let j = i + step; joins(has[j]) && !mine[j].length; j += step) if (below) run.push(has[j]); else run.unshift(has[j]);
      const many = new Set(run.map((r) => r.value)).size > 1, turns = run.flatMap((r) => Array(Math.min(l.told ? r.told : 1, LINE_MAX)).fill(r.value));
      us.forEach((x, n) => {
        if (x[key]) return;
        if (many && turns.length !== us.length) { if (!l.told) doubt(x, 'ask'); return; }
        x[key] = many ? turns[n] : l.value;
        // 첫 폰에 이름표가 없으면 위의 것인지 아래의 것인지 몰라요. 통신사는 폰마다 달라서, 다른 폰에 붙여 적은 것이면 물어요
        const stray = key === 'carrier' && phones.has(l.card) && x.card !== l.card && (below || !l.edge);
        if (l.ask || many || stray || (late && !last && !l.down && !l.two && !(one && x.line < l.line))) doubt(x, 'above');
      });
    });
  };
  for (const key of ['supplier', 'carrier', 'place']) {
    let has = labels.filter((l) => l.key === key && l.value);
    // 번호와 한 줄에 적은 것은 그 줄의 폰 것이에요(폰마다 적었으면 차례대로). 거래처 · 매장은 그 아래 줄로도 이어져요
    for (const [no, ls] of group(has.filter((l) => lines.has(l.line)), 'line')) {
      const us = lines.get(no), same = ls.every((l) => l.value === ls[0].value);
      us.forEach((u, n) => { if (same || ls.length === us.length) u[key] = ls[same ? 0 : n].value; else doubt(u, 'ask'); });
    }
    if (key === 'carrier') has = has.filter((l) => !lines.has(l.line));
    if (!has.length || !units.length) continue;
    // 폰마다 세로로 적은 글(cards)의 이름표는 그 폰의 것만이에요. 폰의 칸이 끝나고 적은 것(edge)은, 글이 이름표로 끝나면 그 폰의 것이고 첫 이름표가 첫 폰보다 위면(head) 다음
    // 폰의 머리예요. 빈 줄이 달리 말하면 빈 줄을 따라요. 맨 끝에 한 번만 적은 거래처 · 매장은 모두의 것이에요
    const tail = has[has.length - 1].line > units[units.length - 1].line, head = !phones.has(has[0].card), lead = new Set(has.filter((l) => !l.after).map((l) => l.card));
    const own = new Set(has.filter((l) => cards && phones.has(l.card) && (!l.edge || (!lead.has(l.card) && (tail ? has.length > 1 || (key === 'carrier' && !l.gap) : head ? l.up : !l.down)))));
    const torn = head && [...own].some((l) => l.edge);
    for (const l of has) { l.ask = torn || (own.has(l) && l.edge && l.lone && !tail); if (own.has(l) && l.edge) l.down = false; }
    for (const [id, ls] of group(own, 'card')) attach(key, phones.get(id), ls, true);
    attach(key, units, has.filter((l) => !own.has(l)), false);
  }

  // 불량만 적힌 줄은 그 아래 번호의 것이에요(적힌 대수까지, 없으면 다음 모델 줄이나 '정상' 줄까지). 아래에 번호가 없으면 위 번호의 것이고, 어느 것인지
  // 모르면 물어요. 다른 말이 섞인 줄(화면 불량)이 가운데 있으면 바로 위아래를 물어요
  let flaw = null;
  // 판매 · 반품 같은 제목 아래, 취소 · 정정 줄 위의 번호는 물어요
  let title = false;
  const above = [], count = seq.filter(isUnit).length;
  let asked = 0; // 위 모두를 물을 때, 이미 물은 앞쪽은 다시 훑지 않아요(취소 줄이 수천 개인 글)
  const askAll = () => { for (; asked < above.length; asked += 1) doubt(above[asked], 'ask'); };
  for (const x of seq) {
    if (x.t === 'flaw') {
      flaw = x.off ? null : { left: x.told || (x.weak && above.length ? 1 : Infinity), ask: x.weak };
      if (!x.off && above.length === count) for (const u of above) { if (!x.ask && (count === 1 || x.told === count)) u.defect = true; else doubt(u, 'ask'); }
      else if (x.weak) for (const u of above.slice(-((x.some && x.told) || 1))) doubt(u, 'ask');
    } else if (x.t === 'name') { if (flaw && (flaw.ask || flaw.left === Infinity) && above.length) flaw = null; } else if (x.t === 'ask') {
      if (x.title) {
        title = true;
        if (x.said || above.length === count) askAll();
      } else {
        const one = x.nth < 0 ? above[above.length - 1] : above[x.nth - 1];
        if (one) doubt(one, 'ask'); else askAll();
        if (!above.length) title = true;
      }
    } else if (isUnit(x)) {
      above.push(x);
      if (title) doubt(x, 'ask');
      if (flaw && flaw.left > 0) { if (flaw.ask) doubt(x, 'ask'); else x.defect = true; flaw.left -= 1; }
    }
  }

  const rows = [], places = []; // places: 번호가 적힌 자리마다 [줄, 폰](겹친 번호는 앞의 것, 한도를 넘은 것도 있어요)
  const seen = new Map();
  let dup = 0, cut = 0;
  for (const x of seq) {
    if (!isUnit(x)) continue;
    const { t, own, part, novel, alien, turn, maker, heard, card, hued, ...u } = x;
    if (part) { u.note = `${u.name} ${u.note}`.trim(); u.name = ''; }
    const key = `${u.brand}/${u.number}`;
    const had = seen.get(key);
    places.push([x.line, had || u]);
    if (had) {
      dup += 1;
      // 뒤에 다시 적은 내용이 다르면 어느 쪽이 맞는지 물어요. 빈 칸은 채워요
      if ((had.name && u.name && !u.doubt.includes('above') && squeeze(had.name) !== squeeze(u.name)) || (had.carrier && u.carrier && had.carrier !== u.carrier) || u.doubt.includes('ask')) doubt(had, 'ask');
      for (const d of ['plus', 'dot']) if (u.doubt.includes(d)) doubt(had, d);
      if (!had.note && u.noteCell) had.noteCell = u.noteCell;
      for (const k of ['name', 'gtin', 'carrier', 'supplier', 'place', 'note', 'cost']) if (!had[k]) had[k] = u[k];
      had.defect = had.defect || u.defect;
      continue;
    }
    if (!box && rows.length >= LINE_MAX) { cut += 1; continue; }
    seen.set(key, u);
    rows.push(u);
  }
  for (const u of rows) {
    const why = new Set(u.doubt);
    if (why.has('plus') || why.has('dot')) u.asks = why.has('ask') ? ['plus', 'ask'] : ['plus'];
    u.doubt = DOUBTS.filter((d) => why.has(d) || (d === 'ask' && why.has('plus')));
  }
  return { rows, dup, cut, places };
}

// ───────── 바코드 찍개 ─────────

/** 찍개가 앞뒤에 붙이는 것(탭 · 빈칸 · 제어 글자 · 바코드 종류 표시 ]C1 · 별표)을 뗀 글. */
const bare = (s) => s.replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, '').replace(AIM, '').replace(/^\*(.+)\*$/, '$1');

// 한글로 적은 모델 · 색 말. 들어 있으면 찍개가 아니라 사람이 적은 글이에요(S26울트라256도 글쇠로는 바코드 원문 모양이에요)
const KO_NAME = new RegExp(`(?!딥|틸)(?:${COLOURS}|${MODELS}|기가|테라)`);
/** 한글 자판 상태에서 찍힌 바코드 원문(ㄴㅃㅉ3… · 나1가2…) → 눌린 글쇠, 아니면 null. 원문만 되돌려요: 사람이 적은 '1234567번'도 글쇠로는 열 글자예요. */
function typedRaw(s) {
  if (!(HANGUL.test(s) || HAS_JAMO.test(s)) || s.length > 40 || /\s\S/.test(s.trim()) || KO_NAME.test(s)) return null;
  const v = bare(unHangul(s));
  return rawUnit(v) || cutBlank(v) ? v : null;
}

/** 찍개가 친 한 줄(Enter까지) → `{kind:'unit', brand, number, raw, format, code}` · `{kind:'ean', gtin}` ·
 *  `{kind:'skip', why:'imei'|'long'}` · 모르는 글은 null. 한글 자판 상태에서 찍혀도 읽어요. */
export function scan(line) {
  const typed = String(line ?? '');
  if (typed.length > 300) return null;
  let v = bare(typed);
  if (HANGUL.test(v) || HAS_JAMO.test(v)) v = typedRaw(v) || '';
  const up = tidy(v).trim().toUpperCase();
  // 모델명이 먼저예요: S26ULTRA256은 'S + 열 글자' 원문 모양이기도 해요
  if (!up || modelLike(up)) return null;
  // 끝의 빈칸은 갤럭시 원문의 검사 글자일 수 있어서 떼지 않은 글부터 봐요
  for (const raw of [typed.replace(/^[\x00-\x1F]+|[\x00-\x1F]+$/g, ''), cutBlank(up), v]) {
    const hit = raw && rawUnit(raw);
    if (hit) return { kind: 'unit', brand: hit.brand, number: hit.number, raw, format: hit.format, code: hit.code };
  }
  if (DIGITS.test(up)) {
    const gtin = eanOf(up);
    if (gtin) return { kind: 'ean', gtin };
    if (up.length === 15) return { kind: 'skip', why: 'imei' };
    if (up.length === 7) return { kind: 'unit', brand: 'samsung', number: up, raw: null, format: null, code: null };
    return up.length > 9 ? { kind: 'skip', why: 'long' } : null;
  }
  if (/^[A-Z0-9]{10}$/.test(up) && mixed(up)) return { kind: 'unit', brand: 'apple', number: up, raw: null, format: null, code: null };
  return null;
}

// 애플 상자의 상품 바코드(앞자리 019 · 0885 · 0888)는 갤럭시의 것이 아니에요
const canTake = (u, gtin) => u.brand !== 'samsung' || !/^0(?:19|88[58])/.test(gtin);

/** 찍은 차례(상품 바코드 글 · 폰) → 폰마다의 상품 바코드. 어느 바코드의 것인지 모르면 null이고, 아직 바코드를 안 찍은 폰은 빠져 있어요. */
function matchEans(seq) {
  const got = new Map(), runs = []; // runs: 잇달아 찍은 바코드들과 폰들이 번갈아
  for (const x of seq) {
    const ean = typeof x === 'string';
    if (!runs.length || runs[runs.length - 1].ean !== ean) runs.push({ ean, list: [] });
    runs[runs.length - 1].list.push(x);
  }
  if (runs.length < 2) return got;
  const give = (us, gtin) => { for (const u of us) if (!got.has(u)) got.set(u, gtin && canTake(u, gtin) ? gtin : null); };
  const [first, last] = [runs[0].ean, runs[runs.length - 1].ean];
  if (!(first && last) && runs.every((r) => !r.ean || r.list.length === 1)) {
    // 바코드 먼저(끝이 폰) 또는 폰 먼저가 처음부터 끝까지 같은 차례예요
    runs.forEach((r, i) => { const e = r.ean ? null : runs[first ? i - 1 : i + 1]; if (e) give(r.list, e.list[0]); });
    return got;
  }
  // 섞인 차례: 바코드마다 바로 곁의 폰 하나와 짝이에요. 고를 폰이 하나뿐인 바코드부터 정해요
  const eans = [];
  runs.forEach((r, i) => {
    if (!r.ean) return;
    const before = runs[i - 1], after = runs[i + 1];
    r.list.forEach((gtin, k) => eans.push({ gtin, near: [k === 0 && before && before.list[before.list.length - 1], k === r.list.length - 1 && after && after.list[0]].filter((u) => u && canTake(u, gtin)) }));
    r.sides = [before, after].filter(Boolean).length;
  });
  const free = (e) => (e.u ? [] : e.near.filter((u) => !got.has(u)));
  for (let e; (e = eans.find((x) => free(x).length === 1));) { [e.u] = free(e); got.set(e.u, e.gtin); }
  // 남은 폰은 곁의 바코드 가운데 이 묶음에서 짝을 찾은 것이 하나뿐일 때만 그것이고, 바코드만 몰아 찍은 자리의 곁은 모두 몰라요
  runs.forEach((r, i) => {
    if (r.ean) return;
    if ([runs[i - 1], runs[i + 1]].some((e) => e && new Set(e.list).size > e.sides)) { for (const u of r.list) got.set(u, null); return; }
    const mine = eans.filter((e) => r.list.includes(e.u)), open = eans.some((e) => free(e).some((u) => r.list.includes(u)));
    give(r.list, mine.length === 1 && !open ? mine[0].gtin : null);
  });
  return got;
}

/** 찍은 차례 → 폰 목록(`gtin`이 붙은 `scan` 답, 같은 번호는 한 번). 상품 바코드를 먼저 찍었으면 그 뒤 번호들에, 번호를 먼저
 *  찍었으면 아직 상품 바코드가 없는 앞 번호들에, 차례가 섞였으면 바코드마다 바로 곁의 번호에 붙여요. 어느 바코드의 것인지 모르는
 *  번호는 `gtin`을 비우고 `gtin_doubt: true`를 달아요. */
export function pair(items) {
  const out = [], seq = [];
  for (const x of items || []) {
    if (x && x.kind === 'ean') seq.push(x.gtin);
    if (!x || x.kind !== 'unit') continue;
    const had = out.find((u) => u.brand === x.brand && u.number === x.number);
    if (had) { if (!had.raw && x.raw) Object.assign(had, { raw: x.raw, format: x.format, code: x.code }); continue; }
    const u = { ...x, gtin: null };
    out.push(u);
    seq.push(u);
  }
  // 같은 바코드가 잇달아 있으면 한 상자를 두 번 찍은 것일 수도, 같은 폰 두 상자일 수도 있어요. 두 가지로 읽어 답이 같을 때만 믿어요
  const once = matchEans(seq.filter((x, i) => x !== seq[i - 1])), each = matchEans(seq);
  for (const u of out) {
    const gtin = once.get(u);
    if (gtin === each.get(u) && gtin !== null) u.gtin = gtin || null; else u.gtin_doubt = true;
  }
  return out;
}

// ───────── 번호 칸 ─────────

const plain = (s) => tidy(HAS_JAMO.test(s) ? unHangul(s) : s).replace(/[\s-]/g, '').toUpperCase();
/** 혼자서 번호 꼴인 글인지: 일곱 자리 · 열 글자 일련번호 · 규칙 밖의 옛 번호(11~15자) · 이어진 번호(1234567~1234569) */
const solid = (t) => /^(?:\d{7}(?:~\d{7})?|(?=.*\d)(?=.*[A-Za-z])[A-Za-z\d]{10,15})$/.test(t.replace(/-/g, ''));
/** 낱말 속의 번호 같은 글. 모델 말 · 용량 · 우리말이면 ''. */
const bitOf = (w) => (w.k === 'short' ? w.text.replace(/[^A-Za-z\d]+$/, '') : w.k === 'zero' ? w.digits : isName(w) && !hasCap(w) && w.c !== 'M' && /^[A-Za-z0-9-]*\d[A-Za-z0-9-]*$/.test(w.text) ? w.text : '');

/** 말과 같이 띄어 쓴 번호 하나: 000 0001번 · 아이폰17 000 0001 · R58 N12 345AB번. 앞에 모델 · 색이 아닌 말이 있으면(시험아파트 101 1204) 번호가 아니에요. */
function spaced(ws) {
  const bits = ws.map((w, i) => (i && ws[i - 1].c === 'M' && /^\d\d?$/.test(w.text) ? '' : bitOf(w) || (isName(w) && w.c === 'O' && (/^([A-Za-z\d-]*\d[A-Za-z\d-]*)(?:번|건|폰|[은는이가을를도와과요임]|이?랑|하고|입니다|이에요|예요|이요)$/.exec(w.text) || [])[1]) || ''));
  for (let i = 0; i < ws.length; i += 1) {
    if (!bits[i] && isName(ws[i]) && !/^[MCD]$/.test(ws[i].c)) return '';
    for (let n = 2; bits[i] && n < 6 && bits[i + n - 1]; n += 1) {
      const all = bits.slice(i, i + n).join('').replace(/-/g, '');
      if (/^\d+$/.test(all) ? all.length === 7 && !all.endsWith('00') : solid(all) && !bits[i + n]) return all;
    }
  }
  return '';
}

// 만 원 단위로 떨어지는 백만 원대
const PRICE = /^[1-9]\d\d0000$/;

/** 번호 칸에 붙인 글 → 후보들 `[{n, sure}]`(나온 차례, 겹치면 한 번). `sure`가 아닌 것은 번호로 못 읽어서 적힌 그대로(빈칸·하이픈만 빼고 대문자로)예요. */
function boxOf(text, opt) {
  const one = scan(text);
  if (one && one.kind === 'unit') return [{ n: one.number, sure: true }];
  // 물음표 · 느낌표에서 말이 끝나요: 그 뒤는 다른 번호예요(C8PTESTSN012?/0000002)
  let all = tidy(text).replace(MAIL, ' ').replace(/\s?(?<![?!])[?!]+(?=[\s/,]|$)/g, ',').split('\n').map((l) => typedRaw(l) || l).join('\n');
  // 주민번호처럼 보이는 것. 담을 곳을 준 칸은 뺐다고 말할 수 있는 칸이에요. 손님 값이라 숫자 말고 몇 번째 줄인지만 담아요
  const hid = new Map(), rid = (s, line, gone) => s.replace(RRN_LIKE, (no, ...m) => {
    if (!isRrn(no, ...m)) return no;
    const n = no.replace(/\D/g, '');
    if (!hid.has(n)) hid.set(n, line);
    return gone;
  });
  if (opt.rrn) all = all.split('\n').map((l, i) => rid(l, i + 1, ', ')).join('\n');
  const hidden = new Set(hid.values());
  // 시트의 가로 한 줄만 붙였고 칸마다 번호 같은 글뿐이면 저마다 한 번호예요. 줄이 여럿이면 열을 보고 번호 칸을 찾아요
  const wide = all.split('\n').filter((l) => l.includes('\t'));
  const like = (c) => /^(?=.*[A-Za-z])(?=.*\d.*\d)[A-Za-z0-9]{6,12}$/.test(c) || (/^\d{6,9}$/.test(c) && !/00$|^20[2-4]\d[01]\d[0-3]\d$/.test(c) && !SHORT_DATE.test(c));
  if (wide.length === 1 && wide[0].split(/[\s,/;]+/).every((c) => !c || like(c))) all = all.replace(/\t/g, ',');
  const asIs = (s) => { const p = plain(/[\uE000-\uF8FF]/.test(s) ? unmark(s).replace(/^[\s,/]+|[\s,/]+$/g, '') : s), hit = scan(p); return { n: hit && hit.kind === 'unit' ? hit.number : p, sure: false }; };
  const box = [];
  const { rows } = readAll(all, opt, box);
  // 한 대 값을 적는 말 뒤라서 번호로 안 읽은 일곱 자리(1대당 1155000)
  const costs = all.split('\n').flatMap((l, i) => [...l.matchAll(EACH)].flatMap(([m]) => { const n = /(?<![\d,.₩\\]\s?)[1-9]\d{6}$/.exec(m); return n ? [{ line: i + 1, at: 0, n: n[0], cost: true }] : []; }));
  let list;
  if (rows.length) {
    const count = new Map(), got = new Set(rows.map((r) => `${r.line}/${r.number}`));
    list = rows.map((r) => { const k = count.get(r.line) || 0; count.set(r.line, k + 1); return { line: r.line, at: k + 0.5, n: r.number, sure: true }; });
    list.push(...box.filter((x) => !x.weak && !got.has(`${x.line}/${x.text.padStart(7, '0')}`)).map((x) => ({ line: x.line, at: x.after, ...asIs(x.text) })));
    list.sort((x, y) => x.line - y.line || x.at - y.at);
  } else {
    // 혼자서 번호 꼴인 것이 있는 줄은 그것만(아이폰17 0000001). 없으면 줄 · 쉼표마다 빈칸을 빼고 이어 붙여요: 띄어 쓴 번호 하나일 수 있어요
    // weak(금액일 때가 많은 끝이 00인 일곱 자리 · 번호 칸 밖의 것)는 그 줄에 다른 번호가 없을 때만 봐요
    const own = new Map();
    for (const x of box) { const key = `${x.line}${x.weak ? '?' : ''}`; if (!own.has(key)) own.set(key, []); own.get(key).push(x.text); }
    // 주민번호나 금액을 뺀 줄의 다른 말은 손님 이름 · 값을 적는 말이라서, 이어 붙이지 않고 번호 같은 낱말만 봐요
    const bare = new Set([...hidden, ...costs.map((x) => x.line)]);
    list = all.split('\n').flatMap((l, i) => {
      const mine = [`${i + 1}`, `${i + 1}?`].map((key) => own.get(key) || []);
      return (mine.find((xs) => xs.some(solid)) || (bare.has(i + 1) ? mine.flat() : l.split(/[,\t;]/))).map((s) => ({ ...asIs(s), line: i + 1 }));
    }).filter((x) => x.n);
    if (hidden.size || list.some((x) => /\d/.test(x.n))) list = list.filter((x) => /\d/.test(x.n));
  }
  if (opt.rrn) {
    list = list.filter((x) => x.sure || rid(x.n, x.line, '') === x.n); // 이어 붙이고서야 보이는 것(90 0101-…)
    opt.rrn.push(...hid.values());
  }
  if (costs.length) {
    const got = new Set(list.map((x) => `${x.line}/${x.n}`));
    list = [...costs.filter((x) => !got.has(`${x.line}/${x.n}`)), ...list].sort((x, y) => x.line - y.line);
  }
  // 다른 번호와 한 줄에 있는 금액. 담을 곳을 준 칸은 뺐다고 말할 수 있는 칸이에요. 안 준 칸에서는 말없이 빠지지 않게 그대로 둬요
  if (opt.won) {
    const cost = (x) => x.cost || PRICE.test(x.n), lines = new Set(list.filter((x) => !cost(x)).map((x) => x.line)), isWon = (x) => cost(x) && lines.has(x.line);
    const won = [...list, ...box.map(({ text: n, line }) => ({ n, line }))].filter(isWon).sort((x, y) => x.line - y.line).map((x) => x.n);
    list = list.filter((x) => !isWon(x));
    opt.won.push(...new Set(won.filter((n) => !list.some((x) => x.n === n))));
  }
  const seen = new Set();
  return list.filter((x) => x.n && !seen.has(x.n) && seen.add(x.n));
}

/** 번호 칸(번호 찾기 · 재고조사 · 이동 …)에 붙인 글 → 번호들(나온 차례, 겹치면 한 번, 500을 넘어도 모두). 번호 모양이 아닌 것(R58N12 · 자릿수가
 *  다른 숫자)도 적힌 그대로 같이 돌려줘요: 규칙 밖의 옛 번호를 찾을 수 있고, 못 읽은 줄이 말없이 사라지지 않게요. 메일 주소는 빼요.
 *  opt.won: 빈 배열을 주면, 다른 번호와 한 줄에 있는 만 원 단위의 백만 원대(1234567 1250000)와 한 대 값(1대당 1155000)은 금액으로 보고 거기에 담고 돌려주는 번호에서는
 *  빼요(뺐다고 말해 주세요). 안 주면 번호들과 같이 있어요.
 *  opt.rrn: 빈 배열을 주면, 주민번호처럼 보이는 것과 그 곁의 이름은 돌려주지 않고 뺀 것마다 몇 번째 줄인지를 거기에 담아요(숫자는 손님 값이라 안
 *  담아요. 몇 개를 뺐고 폰 번호면 뒤의 일곱 자리만 넣으라고 말해 주세요). 안 주면 숫자만 이어 붙여 같이 돌려줘요. */
export function numbersIn(text, opt = {}) {
  return boxOf(text, opt).map((x) => x.n);
}

/** 번호 하나만 넣는 칸(접수 일련번호)에 붙인 글 → 알아본 번호가 꼭 하나고 다른 번호 같은 것이 없으면 그 번호, 아니면 null. */
export function oneNumber(text, opt = {}) {
  const list = boxOf(text, opt);
  return list.length === 1 && list[0].sure ? list[0].n : null;
}

// ───────── 손님 정보 ─────────
// 카톡·시트의 손님 글을 접수 칸으로 나눠요. 값은 손님 것이라 어디에도 적어 두지 않아요. 화면이 넣기 전에 한 번 보여 줘요.
// 줄마다 알아본 것(전화 · 계좌 · 이름 …)의 자리를 적어 두고, 누구 것인지 정해 칸에 넣은 다음, 넣은 자리만 뺀 글이 rest예요.
// 그래서 못 넣은 글이 말없이 사라지지 않아요.

/** 이름표 낱말의 빈칸은 있어도 없어도 돼요(성 명 · 주민 번호). */
const airy = (r) => r.replace(/\[[^\]]*\]|[가-힣](?=[가-힣])/g, (m) => (m[0] === '[' ? m : `${m}_`)).replace(/_/g, '\\s?');
const PARENT = '어머니|아버지|어머님|아버님|엄마|아빠|모친|부친|모|부';
// 누구의: 대리인(agent · parent) · 손님(own) · 손님이 따로 없을 때만 손님(weak) · 가족(kin) · 직원과 추천인(man. 주민번호는 안 적는 사람) · 다른 쓰임(use)
// 식구 · 직원을 부르는 말. 손님인지 다른 사람인지는 뒤에 오는 글을 보고 정해요(calledAs)
const FOLK = '[가-힣]{0,2}(?:아들|아드님|딸|따님|동생|누나|언니|오빠|삼촌|할머니|할머님|할아버지|할아버님)|(?:시|큰|작은|친정)(?:어머니|어머님|아버지|아버님|엄마|아빠)|(?:사촌)?형|형수|사촌|부인|이모부?|고모부?|조카|손자|손녀|손주|며느리|사위|장모|장인(?:어른)?|[첫둘셋넷]째|처제|처남|처형|형부|매형|매제|올케|시누이?|사돈|동서|막내|신랑|신부|[집안]사람|노모|[애아]기?(?:아빠|엄마)|애인|(?:남자|여자)?친구|[남여]친|지인', STAFF = '(?:실|점|팀|부|과|차)장|주임|매니저|직원|상담[원사]';
const WHO = {
  agent: '법정대리인|대리인|법대|보호자|부모|대표이사|대표자?|친권자', parent: PARENT,
  own: '고객|손님|가입자|가입|명의자?|신청[자인]|개통자|계약자|구매자|회원|본인|미성년자?|자녀', weak: '실?사용자|받는_(?:분|사람)|수령[인자]',
  kin: '배우자|남편|아내|와이프|동거인', man: '담당자?|추천인|소개[인자]|판매[자사]|택배_기사', call: `${FOLK}|누(?=님)|${STAFF}`,
  use: '비상|추가|집|자택|직장|회사|매장|대리점|판매점|판매_직원|지점|사장|점장|기사|희망|원하는|신규|세컨|서브',
};
// 무엇: 개통할 번호(line)는 그냥 연락처(tel)보다 먼저예요. 긴 이름표를 앞에 적어요
const LINE = '(?:개통|가입|번호이동|이동|기기변경|기변|현재|사용_중인|사용|쓰시는|쓰는)_(?:하실|할)?_(?:전화|휴대폰|핸드폰)?_번호|번호이동';
const WHAT = {
  rel: '관계', info: '정보|인적사항',
  rrn: '(?:생년월일_/_)?(?:(?:주민|외국인|법인)_(?:등록)?|등록|신분증)_번호|주민_(?:NO)?|주번',
  serial: '(?:모델_/_)?(?:(?:휴대폰|핸드폰|단말기?|기기|폰)_)?(?:일련|시리얼|제조|제품|단말기?|기기)_(?:번호|넘버|NO)|시리얼|S[./]?N|SERIAL_(?:NO|NUMBER)?',
  usim: '(?:나노)?_(?:유심|USIM)_(?:칩|카드)?_(?:일련)?_(?:번호|NO)?|심카드|ICCID',
  tel: '(?:휴대|손)?전화_(?:번호)?|(?:휴대폰|핸드폰|폰)_(?:번호)?|모바일|연락_(?:처|망|번호)|(?:연락|통화|수신)_(?:가능_(?:한|하신)?|되는|받[을으]실?)_(?:번호|연락처|전화_(?:번호)?|휴대폰|핸드폰)|H\\.?P\\.?|M\\.?P\\.?|TEL|PHONE|MOBILE|번호',
  more: '(?:상세|나머지)_주소',
  addr: '(?:택배|배송지?|받는|받[을으]실?|택배_받을|수령지?|실?거주지?|집|자택|직장|회사|현|도로명|등본|청구지?|우편물)?_주소지?|(?:택배|배송|수령|도착|실?거주|청구)지|(?:택배)?_받[는을으]실?_곳|우편번호',
  holder: '예금주_(?:명의|명|성함|성명|이름)?|계좌주|통장주|계좌_명의|입금자_명?',
  account: '(?:은행_[/·]?_)?(?:환불|환급|입금|송금|이체|페이백|지원금|자동이체|받[을으]실?)?_(?:계좌|통장)_(?:번호|정보)?|자동이체',
  bank: '(?:거래|입금|환불)?_은행_명?',
  name: '성함|성명|이름|본명|상호|법인명|업체명|명|동의자?',
};
const IS_STAFF = new RegExp(`^(?:${STAFF})$`);
const named = (o) => Object.entries(o).map(([k, r]) => `(?<${k}>${r})`).join('|');
// 글머리의 'o · 가.'는 줄 맨 앞일 때만이에요. 줄 가운데의 O는 대답이나 표시예요
const CUST_LABEL = new RegExp(airy('(?:(?:[①-⑳❶-❿•·ㆍ▶▷►■□●○◆◇★☆※*✔✓☑▪◦>-]|[ㅇㅁㅡ](?![ㄱ-ㅣ])|(?<=^\\s{0,9})(?:o(?=\\s)|[가나다라마바사아자차카타파하][.)])|\\(?\\d{1,2}[.)])_){0,2}(?<open>[\\[(<{【「])?_'
  + `(?:(?<line>${LINE})|(?:(?:${named(WHO)})[님분]?(?:_\\((?<tagB>${PARENT})\\))?(?:[과와]의?|의|[은는이가도](?=\\s))?)?_(?:${named(WHAT)})?님?)`
  + `(?:_\\((?:(?<tagA>대리인|법정대리인|보호자|부모|대표자?|${PARENT})|(?<tagO>배우자|남편|아내|비상|직장|집|회사|매장)|필수|선택|본명|한글|영문|전체|숫자만?|신규|기존|고객|본인|명의자|가입자|자녀|미성년자?)님?\\))?(?:_\\d(?=_[:=]))?`
  + '_(?<shut>[\\])>}】」])?(?=[^가-힣A-Za-z]|[은는이가도]\\s|$)(?:_(?:(?<join>[:=;→>])|(?<dash>-)(?=_[^\\s-])|[은는이가도](?=\\s)))?_'), 'iy');
// '번호이동 · 쓰는 번호' 앞에 적은 다른 사람(남편도 · 엄마 폰도 · 아이가)이나 '안 · 못 · 작년'. '형님'처럼 님을 붙여 부르는 말은 손님일 수 있어서 빼요
const NOT_HIS = new RegExp(`(?:^|[\\s,/|(])(?:안|못|같이|함께|(?:지난|저번)\\s?(?:달|주|해)|작년|(?:회사|직장|집)에서|(?:${airy(`아이|애|자녀|사람|${PARENT}|${WHO.kin}|${FOLK}|${STAFF}`)})(?:(?<=장모)님|분)?[은는이가도만의]?(?:\\s(?:폰|번호|전화|휴대폰|핸드폰|회선|[것거꺼])[은는이가도만]?)?(?:\\s(?:같이|함께|따로))?)\\s*$`);
// 이름표처럼 적어도 가입 유형 · 신청하는 일이라 rest에 남기는 말
const KEEP = /^(?:번호이동|자동이체)$/;
// 무엇을 하라는 말(택배: · 입금:). 값은 모양을 보고 읽어요
const DOING = /^(?:택배|배송|발송|수령|입금|환불|환급|송금|이체|페이백|캐시백|신청|접수|개통)$/;
// 모르는 이름표(통신사: · 요금제:). 앞의 값이 여기서 끊겨요
const STRANGE = /([가-힣A-Za-z][가-힣A-Za-z0-9]{0,11})\s?:(?!\/\/)\s?/y;

/** '동생 · 실장' 같은 말이 가리키는 사람(WHO의 열쇠). 이름이 오면 다른 손님이 없을 때만 손님이고(weak: 동생 김가상 · 실장님 김가상 010…), 번호나 '연락처'가 오면
 *  그 사람 것이에요(동생 010… · 실장 번호 010…). '실장님 010…' · '형님 성함'처럼 님을 붙여 부르기만 한 말이면 ''. */
function calledAs(word, staff, what, colon, next) {
  const other = staff ? 'man' : 'kin', nim = /(?<!장모|[드따머버])님/.test(word); // 아드님 · 따님 · 할머님 · 장모님은 부르는 말이 아니에요
  if (what) return nim ? '' : staff || what === 'info' ? other : 'weak';
  if (/^[(+]?\d/.test(next)) return nim && !colon ? '' : other;
  const p = personAt(next, false);
  if (!p || (p.short && (nim || !/^[\s,/|(]*\d/.test(next.slice(p.n))))) return '';
  return !staff || (!colon && /^[\s,/|(]*\d/.test(next.slice(p.n))) ? 'weak' : 'man'; // '점장 이시험'이라고만 적은 것은 보낸 직원이에요
}

/** `s`의 `i`에서 시작하는 이름표. `key`는 무엇(모르면 'who'), `who`는 누구(own · agent · other · 안 적혔으면 null). `staff`: 직함, `aside`: 값만 쓰고 그 말(동생 · 실장, `kept`면 번호이동 · 자동이체)은 남겨요, `shy`: 식구 말이나 '안' 뒤의 번호이동 · 쓰는 번호. */
function labelAt(s, i) {
  CUST_LABEL.lastIndex = i;
  const m = CUST_LABEL.exec(s), g = m && m.groups, to = CUST_LABEL.lastIndex; // 아래의 calledAs도 이름표를 찾아서 자리가 바뀌어요
  const what = g && Object.keys(WHAT).find((k) => g[k]);
  let said = g && Object.keys(WHO).find((k) => g[k]);
  if (said === 'agent' && /^대표(?!이사)/.test(g.agent) && /(?:결합|인터넷|회선)\s?$/.test(s.slice(0, i))) said = 'man'; // 결합을 묶는 대표자는 법정대리인이 아니에요
  const staff = said === 'call' && IS_STAFF.test(g.call.replace(/\s/g, '')), person = said === 'call' ? calledAs(m[0], staff, what, !!g.join, s.slice(to, to + 60)) : said;
  if (person === '' || (said === 'call' && g.shut && !g.open)) return null; // '김가상(아들)'의 아들은 이름 뒤에 적은 사이예요
  if (!g || !(g.line || what || person) || (g.name === '명' && !person) || (/^동의/.test(g.name) && (person !== 'agent' || !g.join)) || (person === 'use' && !what) || (what === 'info' && !person)) return null;
  // 매장 주소 말고는 어디 주소든 손님이 받을 곳이에요
  const home = (what === 'addr' || what === 'more') && !/^(?:매장|대리점|판매|지점)/.test(m[0]);
  const kin = person === 'kin' || /^(?:배우자|남편|아내)$/.test(g.tagO || '');
  const who = g.tagO || ((kin || person === 'man' || person === 'use' || (person === 'weak' && (what === 'tel' || what === 'rrn'))) && !home) ? 'other' : g.tagA || person === 'agent' || person === 'parent' ? 'agent' : person ? 'own' : null;
  const colon = !!(g.join || g.dash), kept = KEEP.test((g.line || g.account || '').replace(/\s/g, ''));
  return { from: i, to, key: g.line ? 'tel' : what && what !== 'info' ? what : 'who', who, line: !!g.line, weak: person === 'weak', kin, folk: kin || person === 'man', colon,
    staff, kept, aside: (said === 'call' && !what) || kept, shy: !!g.line && NOT_HIS.test(s.slice(0, i)),
    strong: colon || !!(g.open && g.shut), rel: (g.tagB || g.tagA || g.parent || '').match(`^(?:${PARENT})$`)?.[0].replace(/\s/g, '') || '' };
}

const BANKS = [
  ['국민은행', '국민|KB|KB국민'], ['신한은행', '신한'], ['우리은행', '우리'], ['하나은행', '하나|KEB하나'], ['농협은행', '농협|NH농협|NH|농협중앙회?|단위농협|지역농협'], ['기업은행', '기업|IBK|IBK기업'],
  ['카카오뱅크', '카카오|카뱅'], ['토스뱅크', '토스|토뱅'], ['케이뱅크', '케이|K|케뱅'], ['새마을금고', '새마을금고|새마을|MG|MG새마을|MG새마을금고'], ['신협', '신협'], ['우체국', '우체국'],
  ['SC제일은행', 'SC제일|제일|SC'], ['씨티은행', '씨티|한국씨티'], ['수협은행', '수협'], ['산업은행', '산업|KDB|KDB산업'], ['iM뱅크', 'IM|대구|DGB대구'],
  ['부산은행', '부산|BNK부산'], ['경남은행', '경남|BNK경남'], ['광주은행', '광주'], ['전북은행', '전북'], ['제주은행', '제주'],
  ['미래에셋증권', '미래에셋'], ['한국투자증권', '한국투자|한투'], ['키움증권', '키움'], ['삼성증권', '삼성'], ['NH투자증권', 'NH투자'],
];
/** 은행 글("카뱅" · "KB국민은행") → 은행 이름. 모르는 은행도 '…은행'·'…뱅크'·'…금고'로 끝나면 적힌 그대로, 아니면 ''. */
function bankOf(s) {
  const v = String(s || '').replace(/\s/g, '');
  const head = v.toUpperCase().replace(/(?:은행|뱅크)$/, '');
  const hit = BANKS.find(([name, r]) => v === name || new RegExp(`^(?:${r})$`, 'i').test(head));
  return hit ? hit[0] : /^[가-힣A-Za-z]{1,12}(?:은행|뱅크|금고|증권)$/.test(v) ? v : '';
}

const SURNAME = '김이박최정강조윤장임한오서신권황안송류유전홍고문양손배백허남심노하곽성차주우구민진지엄채원천방공현함변염여추도소석선설마길연위표명기반라나왕금옥육인맹제모탁국어은편용예경봉사부가복태목형두감음빈동온호범좌팽승간상시갈단견당피계';
// 성으로 시작하지만 이름이 아닌 말. 낱말 전체가 같을 때만이에요(이상○ · 정지○처럼 앞 글자가 같은 이름이 있어요)
const NOT_NAME = new Set(`고객 고객님 손님 사장 사장님 점장 실장 팀장 부장 과장 차장 주임 매니저 기사 기사님 직원 남편 남자 여자 남성 여성 동생 남동생 여동생 형님 누님 오빠 부인 이모 고모 조카 손자 손녀 사위 장모 장인 지인 가족 부모 부모님 모친 부친 어머니 어르신 어린이 본인 명의 명의자 가입자 신청자 신청인
 구매자 구매인 보호자 배우자 사용자 예금주 예약자 방문자 주문자 계약자 소비자 추천인 소개인 동거인 사람이 사람은 사람도 상담원 상담사 임직원 장애인 차상위 한부모 고령자 단골 고객용 성인용
 신한 우리 하나 국민 기업 농협 신협 수협 우체국 현금 이체 송금 계좌 계좌주 은행명 환불 입금 지급 정산 부탁 감사 예정 전용 주거 우대 공과 여기 저축 주거래 계약 계약금 계약서 계산서 명세서 견적서 신청서 동의서 위임장 주문서 정산서
 서울 부산 인천 경기 경남 경북 강원 전남 전북 제주 광주 강남 강북 강동 강서 서초 송파 경기도 강원도 제주도 경상도 전라도 강남구 강북구 강동구 강서구 서초구 송파구 구로구 마포구 용산구 성북구 도봉구 은평구 양천구 금천구 동작구 동대문 남양주 부평구 연수구
 유심 유심비 유심칩 유심만 이심 심카드 공시 선약 지원 지원금 지원비 위약금 보증금 추가금 추가비 선납금 연체금 가입비 배송비 설치비 부가세 할부 요금 조건 조건부 한도 성함 성명 이름 연락 연락망 안내 안내문 안내장 이동 신규 기변 번이 개통 가개통 선개통 선약정 원박스 주소 주소지 주소록 주민 주번 전화 전화기 손전화 번호 문의 문의건
 안녕 안심 이상 이하 오늘 내일 모레 지금 정상 정상품 정지 해지 가입 가입일 가입건 확인 배송 배송지 배송중 배송일 도착 도착지 도로명 택배 현재 현주소 기존 기종 모델 모델명 모바일 모니터 색상 용량 구매 구매일 구형 신형 신제품 신상품 전시품 구성품 상품권 상품명 제품명 상담 상담중 상담건 예약 예약건 예약금 예정일 방문 방문일
 매장 고급 고급형 최신 최대 최소 최저 전체 전부 전단지 이번 이번달 이번주 지난달 지난주 저번 지난 주말 주문 주문건 주차장 오전 오후 이거 그거 하고 하나만 하나요 한번 한번만 한달 한시간 마지막 나머지 시간대 시작일 마감일 금요일 목요일 공휴일 당일날 오전중 진행중 진행건 사용중 부재중 이용중
 공기계 사은품 사진 사진첩 서류 서류함 여권 신분증 등본 도장 인감 제휴 카드 결합 이벤트 이메일 배터리 태블릿 단말 단말기 기기 기기만 기기비 경비실 사무실 민원실 고시원 문앞 현관문 현관앞 우편함 우편물 지하철 지하층 정보 정책 정책표 시세표 구분 비고 서명 소개 소개비 추천 추가 변경 변경일 변경건 변경전 변경후 동일 동일인 동의 동행 두명 두사람
 사업자 법인 서비스 시니어 주니어 단가표 고지서 청구서 공과금 현황표 계획표 최종본 복사본 이통사 제조사 이동중 연회비 이자율 도우미 상담용 가게용 사용량 사용법 전화함
 지정 연동 소유 기재 기입 명시 표시 배정 부여 구입 송신 도용 도난 공유 공용 임시 주사
 이전 이후 이유 이미 이제 이건 이걸 이것 이달 이사 이용 이자 이틀 이력 이관 이월 인기 인원 인쇄 인증 인정 전액 전달 전송 전월 전일 전날 전후 전환 전원 전산 전문 전혀 정기 정도 정리 정말 정식 제목 제안 제품 제출 제일 제공 조금 조회 조합 조사 종료 종류 주간 주변 주차 주일 주인 주중 중간 중고 지방 지역 지연 진단 진짜
 진행 차례 차액 차이 차후 차단 최초 최종 최근 최고 추석 추후 하루 하위 한글 한국 한참 현장 현황 현대 가격 가능 가정 간격 강제 견적 경고 경우 경조 계속 계열 계정 고장 고정 공간 공동 공백 공식 공용 공유 공제 공지 공짜 구독 구성 구조 국내 금방 금지 기간 기계 기념 기능 기반 기본 기준 기초 기타 기한 길이
 남은 단계 단위 단일 단체 단품 당월 당일 도입 도중 동안 동작 동원 마감 명단 명부 명절 모두 모든 모름 모임 문구 문서 문자 문제 박스 반경 반대 반려 반환 방금 방법 방송 방식 방향 배경 배분 배치 변동 변화 복귀 복사 봉투 부분 부족 부품 부호 사기 사람 사례 사무 사본 사실 사양 사용 사유 사이 사정 사항 상대
 상세 상자 상품 상한 상황 서버 석식 선납 선물 선불 선택 설명 설정 설치 성공 성별 성인 소리 소멸 소속 손상 손해 송장 시간 시각 시기 시대 시도 시작 신고 신입 신청 신호 안전 안정 양도 양식 어디 어제 여기 여덟 여름 여부 여섯 여유 여자 여행 연간 연결 연계 연구 연도 연말 연속 연휴 예고 예비 예산 예상 예외 예전
 오류 오타 오픈 왕복 우선 우주 원금 원래 원문 원본 원인 원일 원칙 위도 위임 위치 위험 유급 유명 유무 유선 유지 유형 음성 공휴
 만원 이모부 고모부 시누이 시누 사모님 손주 신랑 신부 남친 여친 동서 막내 명변 이분 한테 장려금 안내서 서식지 단톡방 채팅방 이름표 승인 백업 명단 목록 기록 권한 계획 이만원 오만원 육만원 사만원 백만원 이개월 육개월 두개월 가정용 가족들 복지 복구 상태 선주문 오배송 신논현 우리집 노인정 경로당 봉인지 연분홍 연보라 라일락 시세 온라인 인터넷 온라인용 선착순 선물용 마이너스 하이마트`.split(/\s+/));
const COMPOUND = /^(?:남궁|황보|제갈|사공|선우|서문|독고|동방)/;
// 가게 · 상호는 사람이 아니에요(우리텔 · 부산폰 · 강남점). 희망 · 복점으로 끝나는 이름은 있어요
const SHOP = /(?:[텔폰샵숍몰톡트컴왕가]|(?<![희소])망|(?<![복순옥금말막])점)$/;
const isPerson = (s) => (COMPOUND.test(s) ? /^[가-힣]{3,4}$/.test(s) : /^[가-힣]{2,3}$/.test(s) && SURNAME.includes(s[0])) && !NOT_NAME.has(s) && !SHOP.test(s) && !(labelAt(s, 0) || { to: 0 }).to;
const FOREIGN = /^(?:응우옌|응우엔|응웬|응오|쩐|짠|팜|부이|호앙|즈엉|레티|레반)/;
/** 이름표 없는 낱말이 사람 이름인지. 성 + 두 글자(두 글자 성이면 네 글자까지)만 보고, 색 · 모델 말과 말끝(…요 · …점 · …폰)은 아니에요. */
const looksName = (v) => (isPerson(v) || (FOREIGN.test(v) && /^[가-힣]{3,8}$/.test(v))) && !/^.(?:번호|주소|이름|전화|계좌|성함)$|^(?:엄마|어머[니님]|아빠|아버[지님])/.test(v) && !/[요다죠까줘네야게면는를의와과에들때께데역시증색액값넷처료로번째쪽개]$/.test(v)
  && (/^정정[^건본요함임할된중후전분]$/.test(v) || wordsOf(v, new Set()).every((w) => w.k === 'name' && w.c === 'O')); // 정정○은 '정정'이라는 말이 아니라 이름이에요
/** 재고 글의 전화 · 주민번호 곁에서 지워도 되는, 틀림없는 손님 이름인지. 지우면 말없이 사라지니까 동네(부천 · 신림동) · 물건 말(방문건 · 한정판)과 헷갈리는 두 글자나 끝 글자는 남겨요. */
const isGuest = (s) => (s.length === 3 || (s.length === 4 && COMPOUND.test(s))) && !/[동구건분품용만판님형발장중무퀵빛]$/.test(s) && looksName(s);
// 값이 아닌 채움말
const FILLER = /^(?:본인|상동|.{0,8}동일(?:함|해요|합니다)?|위와.{0,10}|없음|없어요|없습니다|해당\s?없음|무|미정|모름|미기재|추후.{0,12}|나중.{0,12}|확인.{0,10}|[-.xX]+)$/;
const KIN = /(?:어머니|아버지|어머님|아버님|아드님|따님|엄마|아빠|모친|부친|남편|아내|배우자|부인|와이프|아들|자녀|동생|누나|언니|오빠|명의)/;
const POLITE = '(?:입니다|이에요|이예요|예요|이고요?|이구요?|인데요?|이요|이며)';

/** `t`의 맨 앞에 적힌 사람 이름 → `{v, n}`(n: 님 · 입니다까지의 길이). `sure`: 이름표가 있어서 이름인 것은 아는 글. */
function personAt(t, sure) {
  const end = '(?![가-힣A-Za-z0-9])';
  let m = t.match(new RegExp(`^([A-Z][A-Za-z'-]+(?:\\s[A-Z][A-Za-z'-]+){1,4})${end}`));
  if (m) return !bankOf(m[1]) && wordsOf(m[1], new Set()).every((w) => w.k === 'name' && w.c === 'O') ? { v: m[1], n: m[0].length } : null;
  m = t.match(new RegExp(`^([김박최정강조윤장임오서권황송류유홍양손배백허남심노곽차우민진엄채원천방공함변염추석설]|남궁|황보|제갈|사공|선우|서문|독고|동방|이|한|신|안|전|고|문|주|구|지|현|성|하|여)\\s([가-힣]{2})(?:\\s?(?:고객님?|님|씨|${POLITE}))?${end}`));
  if (m && !NOT_NAME.has(m[2]) && (sure || looksName(`김${m[2]}`))) return { v: `${m[1]} ${m[2]}`, n: m[0].length };
  m = t.match(new RegExp(`^(?:([가-힣]{2,8}?)\\s?(?:고객님?|손님|님|씨|입니다|이에요|이예요|예요)|([가-힣]{3,8}?)${POLITE}|([가-힣]{2,8}))${end}`));
  const v = m && (m[1] || m[2] || m[3]);
  if (!v || !(sure ? (SURNAME.includes(v[0]) || FOREIGN.test(v)) && v.length < 6 : looksName(v))) return null;
  return { v, n: m[0].length, short: v.length < 3, told: m[0].length > v.length };
}

// 이름 · 번호 뒤에 적은 사이: 김시험(모) · 김시험(배우자) · 010…(엄마) · 010… 본인
const TIE = airy(`(?:(?<rel>${PARENT})|(?<agent>법정대리인|대리인|보호자)|(?<kid>[가-힣]?(?:아들|딸|아드님|따님))|(?<kin>(?:${FOLK})(?!님)|${WHO.kin})|(?<man>${WHO.man})|(?<own>본인|고객|가입자|명의자|개통자))(?:[님분]|_(?:번호|폰|휴대폰|연락처|전화))?`);
const ASIDE = new RegExp(`^\\s?\\(\\s?${TIE}\\s?\\)`), BEHIND = new RegExp(`^\\s?${TIE}(?<name>\\s[가-힣]{2,4})?(?=\\s*(?:[,/|)]|$))`);
/** `t`의 맨 앞에 적힌 사이 → `{who, kin, rel, name, n}`. `bare`: 괄호가 없어도 토막이 거기서 끝나면 돼요(010… 엄마 · 010… 엄마 김시험). */
function tieAt(t, bare) {
  const m = ASIDE.exec(t) || (bare && BEHIND.exec(t)), g = m && m.groups;
  if (!m || (g.kid && !bare) || (g.name && !personAt(g.name.trim(), false))) return null; // '김가상(아들)'은 아이가 손님이라는 말이에요
  return { who: g.rel || g.agent ? 'agent' : g.own ? 'own' : 'other', kin: !!(g.kin || g.kid), rel: (g.rel || '').replace(/\s/g, ''), name: !!g.name, n: m[0].length };
}
// '번호' 앞에 와서 이름처럼 보이는 말: 변경할 · 정지된 · 안쓰는 · 남기실 · 주신
const VERB = /^(?:[가-힣]{1,2}[할될된는던쓸쓴갈]|[가-힣]?[하기오지으주][실신]|가져올)$/;
// 이름 뒤에 붙여 적는 생일 · 나이 · 성별 · 학년 · 통신사 · 가입 유형
const ABOUT = /^(?:\s*(?:만\s?)?(?:\d{6}(?:\s?-\s?[\d*]{1,7})?|\d{2,4}[.\-년]\s?\d{1,2}[.\-월]\s?\d{1,2}일?|\d{2,4}년생|\d{1,3}세|남[자성]?|여[자성]?|[초중고]\s?[1-6]|(?:초등|중|고등|대)?학생|미성년자?|번이|기변|기기변경|신규|SKT?|KT|LG\s?(?:U\+?|유플러스)?|유플러스|알뜰폰?|자급제))+$/i;

// ── 값의 모양 ──
const GAP = '[\\s.\\-_ㅡ~]{0,3}';
// 82로 시작하는 열세 자리(82년생의 붙여 쓴 주민번호)는 나라 번호가 붙은 전화가 아니에요
const MOBILE = `(?<![\\d-])(?:\\(?(?:(?:\\+|00)\\s?|(?!82\\d{4}[1256]\\d{6}(?!\\d)))82\\)?[\\s.-]{0,2}\\(?0?\\)?|\\(?0)1[016789]\\)?${GAP}\\d{3,4}${GAP}\\d{4}(?!\\d|[-.]\\d)`;
const LAND = `(?<![\\d-])\\(?0(?:2|[3-6][1-5]|70|80|50\\d)\\)?${GAP}\\d{3,4}${GAP}\\d{4}(?!\\d|[-.]\\d)`;
const NO_ZERO = `(?<![\\d-])1[016789]${GAP}\\d{3,4}${GAP}\\d{4}(?!\\d|[-.]\\d)`; // 시트가 앞의 0을 지운 전화
const telText = (v) => {
  const d = String(v).replace(/\D/g, '').replace(/^(?:00)?82(?=0?[1-7])/, '0').replace(/^00/, '0').replace(/^1(?=[016789]\d{7,8}$)/, '01');
  return /^(?:010\d{8}|01[16789]\d{7,8}|0(?:2|[3-6][1-5]|70|80|50\d)\d{7,8})$/.test(d) ? d : '';
};
const RRN = '(?<![\\d-])\\d{2}\\.?(?:0[1-9]|1[0-2])\\.?(?:0[1-9]|[12]\\d|3[01])\\s{0,2}-?\\s{0,2}[1-8]\\d{6}(?![\\d-])';
const ANY_ID = new RegExp(`${MOBILE}|${LAND}|${RRN}`);
const HIS_ID = new RegExp(`^[\\s(]*[가-힣]{2,5}[\\s,/|()]*(?:[가-힣]{2,6}\\s?:?\\s?){0,2}(?:${MOBILE}|${LAND}|${RRN})`); // 이름 바로 뒤에 이어 적은 그 사람의 번호
const rrnText = (v) => {
  const d = String(v).replace(/\D/g, '');
  return d.length === 13 ? `${d.slice(0, 6)}-${d.slice(6)}` : '';
};
// 줄표로 이은 계좌는 빈칸에서 끝나요. 빈칸으로 나눠 적은 계좌는 줄표가 없을 때만이에요
const ACCOUNT = /(?<![\d-])(?:\d{2,8}(?:\s?-\s?\d{1,8}){1,5}|\d{8,16}|\d{2,8}(?:\s\d{2,8}){1,4})(?!\d|,\d{3}(?![\d-])|-\d|원|\s?만?\s?원(?![가-힣])|\s?만(?![가-힣]))/g;
const DAY = /^(?:19|20)\d\d\s?-\s?\d{1,2}\s?-\s?\d{1,2}$/;
const CARD = /^\d{4}([\s-])\d{4}\1\d{4}\1\d{4}$/;
// 은행 이름 곁에 있어도 계좌가 아닌 숫자(농협 010-… · 우체국 1588-…): 그 은행이 있는 건물이에요
const NOT_ACCOUNT = new RegExp(`^(?:${MOBILE}|${LAND}|1[568]\\d\\d[\\s-]?\\d{4}|(?=[\\d\\s]{6,8}-)${RRN})$`);
// 뒤에 아무 글자나 붙이면 '강원○' · '전라○' 같은 이름이 주소에 들어가요
const REGION = '(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|충청|전북|전남|전라|경북|경남|경상|제주)(?:(?:특별|광역)?(?:자치)?[시도]|[남북]도)?(?:[가-힣]{1,5}[시군구])?';
// 도 이름 없이 시작하는 주소(○○시 · ○○구). '다시' · '친구'는 아니에요
const TOWN = '(?!(?:다|혹|역|잠|즉|임|반드|일|몇|동|무|상|갤럭)시|(?:친|가|입|출|야|농|축|공|도|요|연|지|누|복|기|용)구)[가-힣]{1,5}[시군구]';
const PLACE_END = '(?=번?가?길|번지|[동호층]|[\\s,()/|;\\uE000-\\uF8FF]|입니다|이에요|$)';
// 길 이름 · 동 이름 뒤에 번지 숫자가 있어야 주소예요
const ADDRESS = new RegExp(`(?<![\\d가-힣])(?:\\(?\\d{5}\\)?[\\s,]{1,2})?(?:${REGION}|${TOWN})\\s[^\\uE000-\\uF8FF|\\t]{0,40}?(?:[가-힣\\d]{1,12}(?:로|길|동|(?<!배터|모서|테두)리|읍|면|가)\\s?(?:산|지하)?\\s?\\d{1,5}(?:-\\d{1,5}){0,3}${PLACE_END}|\\d{1,5}\\s?(?:동|호|층|번지|단지)(?![가-힣]))`);
const MORE_LINE = /^(?:[가-힣A-Za-z0-9]{1,12}\s?){0,3}?(?:지하\s?)?[A-Za-z가-하]?\d{1,5}(?:-\d{1,5})?\s?(?:동|호실?|층|단지)(?:[\s,(].{0,30})?$/; // 주소의 둘째 줄
const UNIT = '(?:동|호실?|층|단지|번지|번?가?길|관|차|블[록럭])';
const OVER = `(?![\\dA-Za-z]|(?!${POLITE}|이고|으?로\\s|에\\s)[가-힣])`;
// 번지 뒤에 이어지는 주소(101동 202호 · 101-1203 · (가상동) · 가상아파트 101동)
const ADDR_STEP = new RegExp(`^[\\s,]*(?:\\((?!주\\))[^()\\uE000-\\uF8FF]{0,60}\\)|\\d{1,5}(?:-\\d{1,5}){0,3}(?:\\s?${UNIT})?${OVER}|(?:[가-힣A-Za-z0-9·]{1,15}\\s){0,3}?[가-힣A-Za-z0-9·]{0,15}?(?<!\\d)\\d{1,5}\\s?${UNIT}${OVER}|[A-Za-z가-하]동${OVER})`);
const BUILDING = /(?:빌라?|아파트|타워|상가|주택|맨션|하우스|마을|타운|센터|[프플]라자|캐슬|자이|텔|병원|약국|마트|교회|학교|회사|사무실|건물|[가-힣][점역관실]|[앞옆뒤])$/;

/** 글에서 전화 하나. `far`면 앞에 다른 말이 있어도 찾아요. 앞의 0이 빠진 것은 맨 앞에 있을 때만이에요. */
function telIn(t, far) {
  const skip = t.match(/^[\s(]*/)[0].length;
  for (const m of t.matchAll(new RegExp(`${MOBILE}|${LAND}`, 'g'))) {
    if (!far && m.index > skip) break;
    if (telText(m[0])) return { v: telText(m[0]), a: m.index, b: m.index + m[0].length };
  }
  const m = t.slice(skip).match(new RegExp(`^${NO_ZERO}`));
  return m && telText(m[0]) ? { v: telText(m[0]), a: skip, b: skip + m[0].length } : null;
}

/** 이름표 뒤의 이름. `sure`: 쌍점처럼 값이 온다는 표시가 있어요(성으로 시작하지 않는 이름 · 회사 이름도 그대로 받아요). */
function nameIn(t, sure) {
  const a = t.match(/^\s*(?:\((?!주\)))?\s*/)[0].length, x = t.slice(a), head = x.match(/^[^,/|\t\uE000-\uF8FF]*/)[0].trim();
  if (!head || FILLER.test(head)) return null;
  // 이름에 바로 붙은 생년 · 전화 · 주민번호(김가상85년생 · 김가상010…)는 떼고 봐요. 빈칸은 이름 뒤에만 들어가서 자리는 그대로예요
  const y = x.replace(/^(?:주식회사\s?)?[가-힣]{2,10}(?=0\d{1,2}[-. ]?\d{3}|\d{6}|\d{2,4}\s?년\s?(?:생|\d|$|[,/)])|\d{1,3}\s?세(?![가-힣]))/, '$& ');
  const p = personAt(y, sure);
  if (p && !/주식회사|유한회사|\(주\)|㈜/.test(head)) {
    // '김가상 어머니 명의'는 어머니 얘기예요. '김가상 배우자 연락처 010…'처럼 다른 사람의 칸이 이어진 것이면 이름은 이름이고요
    const kin = head.slice(p.n).match(new RegExp(`^\\s?(?=${KIN.source})`)), next = kin && labelAt(x, p.n + kin[0].length);
    if (kin && !(next && TAKE[next.key](x.slice(next.to, next.to + 40), { ...next, strong: false }))) return null;
    return !sure && p.short && !/^[\s(,/|]*\d{2,}/.test(x.slice(p.n)) ? null : { v: p.v, a, b: a + p.n };
  }
  const m = sure && y.match(/^(?:\(주\)|㈜)?[^\d,/|\t()\uE000-\uF8FF]{2,40}(?:\(주\))?/);
  // 숫자가 바로 붙은 것(김가상2 · 주식회사 가상24)은 어디까지가 이름인지 몰라요. 잘라 넣지 않고 못 넣은 글로 남겨요
  if (m && /\S$/.test(m[0]) && /^\d/.test(y.slice(m[0].length))) return null;
  return m && !/^(?:.*\s)?(?:어머니|아버지|엄마|아빠|모친|부친|남편|아내|배우자)$/.test(m[0].trim()) ? { v: m[0].trim(), a, b: a + m[0].trimEnd().length } : null;
}

/** 계좌 하나와 곁의 은행 · 예금주 → `{account, bank, holder}`(칸마다 `[처음, 끝, 값]`). 이름표가 없으면 은행이 바로 곁에 있어야 계좌예요. */
function bundleIn(t, labelled) {
  for (const m of t.matchAll(ACCOUNT)) {
    const [a, b] = [m.index, m.index + m[0].length], n = m[0].replace(/\D/g, '').length;
    if (n < 8 || n > 16 || DAY.test(m[0]) || (!labelled && (CARD.test(m[0]) || NOT_ACCOUNT.test(m[0])))) continue;
    const from = b + (t.slice(b).match(/^\s*\d[\d,.]*\s?만?\s?원(?=\s)/) || [''])[0].length; // 300,000원 김가상
    const before = t.slice(0, a).match(/[^\d\uE000-\uF8FF]*$/)[0], after = t.slice(from).match(/^[^\d\uE000-\uF8FF]*/)[0];
    const got = { account: [a, b, m[0].replace(/\s*-\s*/g, '-').replace(/\s+/g, ' ')] };
    let left = [...before.matchAll(/[가-힣A-Za-z]+/g)].map((w) => ({ w: w[0], a: a - before.length + w.index, b: a - before.length + w.index + w[0].length }));
    const takeBank = () => {
      const [y, z] = [left[left.length - 2], left[left.length - 1]];
      if (z && y && z.w === '은행' && bankOf(y.w)) { left = left.slice(0, -2); return [y.a, z.b, bankOf(y.w)]; }
      if (z && bankOf(z.w)) { left = left.slice(0, -1); return [z.a, z.b, bankOf(z.w)]; }
      return null;
    };
    const takeName = () => {
      const z = left[left.length - 1];
      if (!z || !looksName(z.w)) return null;
      left = left.slice(0, -1);
      return [z.a, z.b, z.w];
    };
    got.bank = takeBank();
    if (!got.bank && left.length > 1) {
      const all = left, h = takeName(), bank = h && takeBank(); // 국민은행 김가상 123…
      if (bank) Object.assign(got, { holder: h, bank }); else left = all;
    }
    if (labelled && !got.holder) got.holder = takeName();
    let p = after.match(/^[\s,/|:()·-]*/)[0].length;
    // 뒤에 적힌 은행 바로 다음에 계좌가 또 있으면 그 계좌의 은행이에요
    const lent = after.slice(p).match(/^[가-힣A-Za-z]+(?:\s은행)?[\s:]*$/) && /^\d[\d\s-]{7,}/.test(t.slice(from + after.length));
    if (!got.bank && !lent) {
      const w = after.slice(p).match(/^[가-힣A-Za-z]+(?:\s은행(?![가-힣]))?/);
      if (w && bankOf(w[0])) { got.bank = [from + p, from + p + w[0].length, bankOf(w[0])]; p += w[0].length; } else p = 0;
    } else p = 0;
    // 은행을 닮은 말 곁의 짧은 숫자는 아파트의 동 · 호수예요(삼성 1101-1202)
    if (!labelled && (!got.bank || (n < 10 && !/은행|뱅크|금고/.test(t.slice(got.bank[0], got.bank[1]))))) continue;
    if (!got.holder) {
      const gap = after.slice(p).match(/^[\s,/|:()·-]*/)[0], x = after.slice(p + gap.length), one = x.split(/[/|,)\t]/)[0];
      const h = (labelled || /^[ (]*$/.test(gap)) && !KIN.test(one) && personAt(x, false);
      if (h && !(h.short && h.n < one.trim().length)) got.holder = [from + p + gap.length, from + p + gap.length + h.n, h.v];
    }
    return got;
  }
  return null;
}

/** 주소의 자리와 글 → `{v, a, b}`. `sure`: 이름표와 쌍점이 있어서 남은 글도 주소예요. `labelled`: 이름표 바로 뒤예요. */
function addrIn(t, labelled, sure) {
  const m = t.match(ADDRESS);
  let a = t.match(/^[\s:]*/)[0].length, from = a;
  if (!labelled) { if (!m) return null; a = m.index; from = a + m[0].length; }
  else if (m && m.index === a) from = a + m[0].length;
  else if (!sure || !(new RegExp(`[로길동리읍면가]\\s?\\d|\\d\\s?${UNIT}|^\\s*(?:\\(?\\d{5}\\)?\\s)?(?:${REGION}|${TOWN})\\s+\\S`).test(t.slice(a).split(/[|\t\uE000-\uF8FF]/)[0]))) return null;
  const line = t.slice(from).match(/^(?:[^/|;\t\uE000-\uF8FF]|\/(?=\s?(?:[가-힣A-Za-z0-9]{1,12}\s)?\d{1,5}\s?(?:동|호|층)))*/)[0], id = line.search(ANY_ID);
  // 이름표가 있어도 이어 적은 은행 · 계좌부터는 주소가 아니에요
  const money = sure && bundleIn(line, false), stop = from + Math.min(id < 0 ? line.length : id, ...(money ? [money.account[0], money.bank[0]] : []));
  let b = from;
  for (let x; (x = t.slice(b, stop).match(ADDR_STEP)) && x[0].trim();) b += x[0].length;
  let tail = t.slice(b, stop);
  if (new RegExp(`^${POLITE}`).test(tail)) tail = '';
  else {
    // 주소 뒤에 이어 적은 이름은 주소가 아니에요
    const w = tail.match(/(?:^|[\s,(]+)([^\s,(]+)[\s,]*$/), p = w && personAt(w[1], false);
    if (p && p.n === w[1].length && (t[stop] === CUT || (w.index === 0 && /[호층실]$/.test(t.slice(a, b))))) tail = tail.slice(0, w.index);
    if (!sure && (!BUILDING.test(tail.trim()) || /부재|경비|현관|문\s?앞|비번|맡/.test(tail))) tail = '';
  }
  b += tail.trimEnd().length;
  const v = t.slice(a, b).replace(/[\s,(]+$/, '');
  return { v: v.replace(/\s+/g, ' ').slice(0, 200), a, b: a + v.length };
}

// 이름표의 값을 읽어요 → `[[칸, 값, 처음, 끝], …]`. 그 칸 모양이 아니면 null이에요
const TAKE = {
  tel: (t, l) => { const h = telIn(t, l.strong); return h && [['phone', h.v, h.a, h.b]]; },
  rrn: (t, l) => {
    const m = t.match(new RegExp(`${l.strong ? '' : '^[\\s(]*'}((?<![\\d-])\\d{6}\\s{0,2}-?\\s{0,2}\\d{7}(?![\\d-])|${RRN})`));
    return m && [['rrn', rrnText(m[1]), m.index + m[0].length - m[1].length, m.index + m[0].length]];
  },
  rel: (t, l) => {
    const m = t.match(/^[\s(]*([가-힣]{1,10})(?=[\s,/|)\t]|$)/);
    return m && !FILLER.test(m[1]) && (l.strong || new RegExp(`^(?:${PARENT}|부모)$`).test(m[1])) ? [['rel', m[1], m[0].length - m[1].length, m[0].length]] : null;
  },
  addr: (t, l) => {
    const zip = t.match(/^[\s(]*(\d{5})[\s)]*$/), h = addrIn(t, true, l.strong);
    return zip ? [['zip', zip[1], zip.index, zip[0].length]] : h && [['addr', h.v, h.a, h.b]];
  },
  more: (t) => (/\S/.test(t) ? [['more', t.trim().slice(0, 100), t.length - t.trimStart().length, t.trimEnd().length]] : null),
  account: (t, l) => {
    const g = bundleIn(t, true);
    if (!g) return null;
    const list = ['account', 'bank', 'holder'].filter((k) => g[k]).map((k) => [k, g[k][2], g[k][0], g[k][1]]);
    // 쌍점이 없으면 계좌 앞에 은행 · 이름 말고 다른 말이 없어야 해요
    const other = list.reduce((x, [, , a, b]) => x.slice(0, a) + ' '.repeat(b - a) + x.slice(b), t).slice(0, g.account[0]);
    return l.strong || !/[\p{L}\p{N}]/u.test(other) ? list : null;
  },
  bank: (t, l) => {
    const m = t.match(/^[\s(]*([가-힣A-Za-z]{1,12}(?:\s은행)?)(?![가-힣A-Za-z])/), g = TAKE.account(t, l);
    if (g && (l.strong || g.some(([k]) => k === 'bank'))) return g;
    if (m && bankOf(m[1])) return [['bank', bankOf(m[1]), m[0].length - m[1].length, m[0].length]];
    const x = l.strong && t.trim();
    return x && !/\d/.test(x) && !FILLER.test(x) ? [['bank', x.slice(0, 40), t.length - t.trimStart().length, t.trimEnd().length]] : null;
  },
  holder: (t, l) => { const h = nameIn(t, l.strong); return h && [['holder', h.v, h.a, h.b]]; },
  name: (t, l) => {
    const h = nameIn(t, l.strong);
    if (!h) return null;
    const m = l.who === 'agent' && t.slice(h.b).match(new RegExp(`^\\s?\\(\\s?(${PARENT})\\s?\\)`)), rel = m ? m[1] : l.rel;
    return [['name', h.v, h.a, h.b], ...(rel ? [['rel', rel, h.b, h.b + (m ? m[0].length : 0)]] : [])];
  },
  // 고객 · 보호자처럼 누구인지만 적은 이름표: 이름이 오거나, 이름 없이 전화 · 주민번호부터 와요
  who: (t, l) => TAKE.name(t, l) || (telIn(t, false) || TAKE.rrn(t, {}) || (l.strong && /\d{4}/.test(t)) ? [] : null),
  serial: (t, l) => {
    const words = [...t.matchAll(/[^\s,/|()\t]+/g)].map((w) => [w[0], w.index, w.index + w[0].length]);
    const n = oneNumber(l.strong || words.length < 3 ? t : t.slice(0, words[1][2])); // 쌍점이 없으면 바로 뒤의 말만 봐요
    if (n) {
      const w = words.find(([x]) => oneNumber(x) === n) || [t.trim(), t.length - t.trimStart().length, t.trimEnd().length];
      return l.strong || w[1] === t.match(/^[\s(]*/)[0].length ? [['serial', n, w[1], w[2]]] : null;
    }
    const tel = TAKE.tel(t, {}), old = l.strong && !tel && words.length === 1 ? plain(words[0][0]) : ''; // 전화번호를 단말기 번호라고도 해요
    return /^(?=.*\d)[A-Z0-9]{4,20}$/.test(old) && !modelLike(old) ? [['serial', old, words[0][1], words[0][2]]] : tel;
  },
  usim: (t, l) => {
    const m = t.match(/^[\s(]*(?:(이심|e-?\s?sim|e심)|(기존)(?:\s?유심)?|((?:\d[\s-]?){5,23}\d|(?=[A-Za-z]*\d)[A-Za-z0-9]{6,24}))(?![가-힣A-Za-z0-9])/i);
    const v = m && (m[1] ? 'eSIM' : m[2] || m[3].replace(/[\s-]/g, ''));
    return v && !telIn(t, false) && (l.strong || !/^\d{1,9}$/.test(v)) ? [['usim', v, t.match(/^[\s(]*/)[0].length, m[0].length]] : null;
  },
};

/** 줄 하나에서 알아본 것들(나온 차례). `k`는 칸 이름이고, 'who'는 누구 얘기인지만 알리는 이름표, 'none'은 값이 없는 이름표 · 글머리예요. `who`는 글에 누구 것인지 적혀 있을 때만 있어요. */
function factsIn(s) {
  let m = s; // 알아본 자리는 표시 글자로 덮어서 두 번 읽지 않아요
  const facts = [], marks = [], banks = [];
  const cover = (a, b, c) => { m = m.slice(0, a) + c.repeat(b - a) + m.slice(b); };
  const add = (k, v, spans, more) => {
    const last = spans[spans.length - 1], glue = /^(?:phone|rrn|account|addr|serial)$/.test(k) && s.slice(last[1]).match(new RegExp(`^\\s?${POLITE}(?![가-힣])`));
    if (glue) last[1] += glue[0].length;
    for (const [a, b] of spans) cover(a, b, k === 'phone' || k === 'rrn' ? CUT : GONE);
    facts.push({ k, v, spans, at: spans[0][0], ...more });
    const f = facts[facts.length - 1], tie = (k === 'name' || k === 'phone' || k === 'rrn') && !f.who && tieAt(s.slice(last[1]), k !== 'name');
    if (!tie || (f.lab && (tie.who === 'other' || tie.name))) return; // '연락처: 010… (남편)'은 손님 연락처 칸에 적은 것이고, '연락처 010… 보호자 김시험'의 보호자는 다른 칸이에요
    f.who = tie.who; // 김시험(모) · 010…(엄마)
    f.tied = tie.name;
    if (k === 'name') f.kin = tie.kin;
    if (tie.who !== 'other' && !tie.name) { facts.push({ k: tie.rel ? 'rel' : 'none', v: tie.rel, spans: [[last[1], last[1] + tie.n]], at: last[1], who: tie.who }); cover(last[1], last[1] + tie.n, GONE); }
  };

  // 1. 이름표. 쌍점이 없는 이름표는 바로 뒤에 그 칸 모양의 값이 있을 때만이에요('주소 불러주세요'는 이름표가 아니에요)
  const whole = (l) => l.from === s.search(/\S/) && l.to >= s.trimEnd().length;
  const holderHere = (i, w) => { // 계좌 바로 뒤의 '(모 김시험)' · '엄마 김시험'은 예금주 얘기예요. 그 사람 번호가 이어지면 그 사람의 칸이고요
    if (!(w.rel || w.kin || /명의/.test(s.slice(w.from, w.to))) || HIS_ID.test(s.slice(w.to, w.to + 60))) return false;
    const x = s.slice(Math.max(0, i - 60), i).replace(/[\s(,/]+$/, ''), l = marks[marks.length - 1];
    if (!/\d$/.test(x) || new RegExp(`(?:${MOBILE}|${LAND}|${RRN})$`).test(x)) return false;
    const g = bundleIn(x, !!l && /^(?:account|bank)$/.test(l.key));
    return !!g && g.account[1] === x.length;
  };
  for (let i = 0; i < s.length;) {
    const last = marks[marks.length - 1];
    let l = null;
    if (/\s/.test(s[i])) { i += 1; continue; }
    if (i === 0 || /[\s,/|;:·~()[\]<>{}【】「」]/.test(s[i - 1])) {
      // '관계: 부 휴대폰: …'의 '부'와 김시험(모)의 '모'는 이름표가 아니에요
      const tail = s.slice(0, i).match(/[가-힣\d](\s?\(\s?)$/);
      l = (last && last.key === 'rel' && !s.slice(last.to, i).trim()) || (tail && tieAt(s.slice(i - tail[1].length))) ? null : labelAt(s, i);
      if (l && !l.colon && !(whole(l) && l.key === 'who') && (!TAKE[l.key](s.slice(l.to), { ...l, strong: l.strong && i === s.search(/\S/) }) || (l.key === 'who' && (holderHere(i, l) || (l.staff && personAt((s.slice(0, i).match(/[가-힣]{2,4}(?=\s*$)/) || [''])[0], false) && !personAt(s.slice(l.to, l.to + 60), false)))))) l = null; // '김가상 과장 010…'의 과장은 김가상이에요
      STRANGE.lastIndex = i;
      const x = !l && STRANGE.exec(s);
      const glued = x && last && last.colon && i === last.to && [...x[1]].some((_, j) => { const g = j && labelAt(s, i + j); return g && g.colon && g.key !== 'who'; }); // 성함:김가상연락처:010…
      if (x && !glued && !DOING.test(x[1]) && !personAt(x[1], false)) l = { from: i, to: STRANGE.lastIndex, key: 'strange', who: 'other', colon: true };
    } else if (last && last.colon && !/[\s,/|]/.test(s.slice(last.to, i))) {
      l = labelAt(s, i);
      if (l && (!l.colon || l.key === 'who')) l = null;
    }
    if (l) marks.push(l);
    i = l ? Math.max(l.to, i + 1) : i + 1;
  }
  marks.forEach((l, i) => {
    const end = i + 1 < marks.length ? marks[i + 1].from : s.length, t = s.slice(l.to, end);
    const said = t.trim(), blank = !said && l.colon; // '추천인:'처럼 비워 둔 칸
    if (l.who === 'other') {
      // 모르는 이름표의 값이 낱말뿐이면 빗금 뒤부터는 다른 얘기예요(통신사: KT / 010…)
      const word = l.key === 'strange' && t.match(/^[^\d/|,\t]*(?=[/|,\t])/);
      // 배우자 · 담당자 · 실장: 다음 줄에 적은 번호도 그 사람 것이에요
      if (l.key === 'strange' ? /[자인장원님]\s?:\s?$/.test(s.slice(l.from, l.to)) && personAt(said, false) : l.folk && /^(?:who|name)$/.test(l.key) && !FILLER.test(said)) {
        facts.push({ k: 'who', who: 'other', kin: l.kin, bare: !said, loose: !l.strong && l.kin, blank, has: { phone: !!telIn(t, true), rrn: new RegExp(RRN).test(t) }, spans: [], at: l.from });
      }
      cover(l.from, word && !personAt(word[0].trim(), false) ? l.to + word[0].length : end, OTHER);
      return;
    }
    if (!said) {
      if (l.key === 'who') { facts.push({ k: 'who', who: l.who, rel: l.rel, bare: true, loose: !l.strong && !!l.rel, blank, has: {}, spans: [], at: l.from }); cover(l.from, l.to, OTHER); } else add('none', '', [[l.from, l.to]]);
      return;
    }
    const got = TAKE[l.key](t, l);
    if (!got) { cover(l.from, end, OTHER); return; }
    if (!got.length) add('who', '', [[l.from, l.to]], { who: l.who, has: {} });
    // '동생 김가상'의 동생 · 번호이동 · 자동이체는 손님 칸에 못 넣는 말이라 남겨요
    got.forEach(([k, v, a, b], j) => add(k, v, [...(j || l.aside ? [] : [[l.from, l.to]]), [l.to + a, l.to + b]], { ...(l.who ? { who: l.who } : {}), lab: true, line: l.line, shy: l.shy, weak: l.weak, grp: l }));
    if (l.kept) cover(l.from, l.to, l.key === 'tel' ? CUT : GONE);
    const w = l.key === 'account' && !got.some(([k]) => k === 'bank') && m.slice(0, l.from).match(/(?:^|[\s,/|(])((?:[가-힣A-Za-z]{1,12}\s)?은행|[가-힣A-Za-z]{1,12})([\s,/|]*)$/); // 국민은행 계좌번호 123…
    if (w && bankOf(w[1])) add('bank', bankOf(w[1]), [[l.from - w[2].length - w[1].length, l.from - w[2].length]], { grp: l });
  });

  // 2. 이름표 없는 글: 모양이 뚜렷한 것부터
  // 'ㅇ · ㅁ' 하나는 글머리이고, 'ㅇㅇ · ㅇㅋ'은 대답이에요. '사)가상협회'의 '사)'는 사단법인이라 이름표 앞에서만 글머리예요
  const dot = s.match(/^(?:\(?\d{1,2}[.)](?!\d)|[①-⑳❶-❿•ㆍ▶▷►■□●○◆◇★☆※*✔✓☑▪-]|[ㅇㅁㅡ](?![ㄱ-ㅣ])|[oO](?=\s)|[가나다라마바사아자차카타파하]\.(?!\.))\s*(?=\S)/);
  if (dot && m[0] === s[0]) add('none', '', [[0, dot[0].length]]);
  for (const x of m.matchAll(new RegExp(MOBILE, 'g'))) if (telText(x[0])) add('phone', telText(x[0]), [[x.index, x.index + x[0].length]]);
  const rrns = (dash) => {
    for (const x of m.matchAll(new RegExp(RRN, 'g'))) {
      const v = rrnText(x[0]), old = Number(v.slice(0, 2)) > 29;
      if (dash ? /-/.test(x[0]) : old !== /[3478]/.test(v[7])) add('rrn', v, [[x.index, x.index + x[0].length]]);
    }
  };
  rrns(true);
  for (let g; (g = bundleIn(m, false));) {
    const list = ['account', 'bank', 'holder'].filter((k) => g[k]);
    banks.push(Math.max(...list.map((k) => g[k][1])));
    for (const k of list) add(k, g[k][2], [[g[k][0], g[k][1]]], { grp: g });
  }
  rrns(false);
  for (let h; (h = addrIn(m, false, false));) add('addr', h.v, [[h.a, h.b]]);
  for (const x of m.matchAll(new RegExp(NO_ZERO, 'g'))) {
    // 0이 빠진 전화는 그 토막에 이름 말고 다른 말이 없을 때만이에요(주문번호 1012…)
    const piece = `${m.slice(0, x.index).match(/[^/|,;\t]*$/)[0]} ${m.slice(x.index + x[0].length).match(/^[^/|,;\t]*/)[0]}`.replace(/[\uE000-\uF8FF()\s]+/g, ' ').trim();
    const p = piece && personAt(piece, false);
    if (telText(x[0]) && (!piece || (p && p.n === piece.length))) add('phone', telText(x[0]), [[x.index, x.index + x[0].length]]);
  }
  // 3. 이름: 토막이 통째로 이름이거나, 전화 · 주민번호 바로 곁이거나, '김가상입니다'처럼 말한 것
  m = m.replace(/\s[-–—]\s/g, ' / ');
  for (const x of m.matchAll(/[^\uE000-\uF8FF/|,;\t()[\]<>:·]+/g)) {
    const seg = x[0].trim(), from = x.index + x[0].length - x[0].trimStart().length;
    if (!seg || KIN.test(seg)) continue;
    const words = [...seg.matchAll(/\S+/g)].map((w) => w.index);
    const near = (r, i) => (r.match(i ? /^[\s()]*(\S)/ : /(\S)[\s()]*$/) || [])[1] === CUT;
    const prev = near(m.slice(Math.max(0, from - 40), from), 0), next = near(m.slice(from + seg.length), 1);
    const verb = (p, after) => /^\s?(?:번호|연락처|전화|휴대폰|핸드폰)/.test(after) && (VERB.test(p.v) || (/[한인용]$/.test(p.v) && NOT_NAME.has(p.v.slice(0, 2)))); // 변경할 번호 · 신청한 번호
    const at = (i) => { const p = personAt(seg.slice(i), false); return p && !verb(p, s.slice(from + i + p.n)) && { ...p, a: from + i, b: from + i + p.n, end: i + p.n === seg.length }; };
    let p = at(0);
    if (!(p && (p.end || prev || ABOUT.test(seg.slice(p.n))))) p = (next && words.slice(-2).map(at).reverse().find((q) => q && q.end)) || words.map(at).find((q) => q && q.told);
    if (!p || (p.short && !(m.includes(CUT) && p.b - p.a === seg.length))) continue;
    add('name', p.v, [[p.a, p.b]], { near: banks.some((b) => b <= p.a && /^[\s,/|]*$/.test(s.slice(b, p.a))) });
  }
  return facts.sort((a, b) => a.at - b.at);
}

/** 손님 글 → 읽을 줄들 `[{s, other}]`. 시트의 표(머리줄 + 값, 이름표 칸과 값 칸이 번갈아)와 이름표만 적힌 줄은 '이름표: 값'으로 바꿔요.
 *  `other`: 우리 칸이 아닌 열 · 다른 손님의 줄이라 읽지 않고 그대로 남겨요. */
function custLines(text) {
  let all = tidy(text).slice(0, 20000).replace(/[\uE000-\uF8FF]/g, ' ');
  if (all.includes('\t')) all = all.replace(/(^|[\t\n])"((?:[^"]|"")*)"(?=[\t\n]|$)/g, (m, a, b) => a + b.trim().replace(/\s*\n\s*/g, ' ').replace(/""/g, '"'));
  const lines = all.split('\n').map((l) => unfence(CUST_HEADS.reduce((x, r) => x.replace(r, ''), l.trim())).trim())
    .filter((l) => l && !/^\d{4}년\s?\d{1,2}월\s?\d{1,2}일\s?[월화수목금토일]요일$/.test(l));
  const out = [], put = (s, other) => out.push({ s, other: !!other });
  const label = (c) => { const l = c && labelAt(c, 0); return l && l.to >= c.length ? l : null; };
  const fits = (l, v) => l.who !== 'other' && TAKE[l.key](v, { ...l, strong: false });
  const join = (c, v) => `${c.replace(/[\s:]+$/, '')}: ${v}`;
  for (let i = 0; i < lines.length; i++) {
    const cells = lines[i].split('\t').map((c) => c.trim()), heads = cells.map(label), below = lines[i + 1] || '', next = below.split('\t').map((c) => c.trim());
    if (cells.length < 2) {
      // 이름표만 적힌 줄은 다음 줄이 그 값이에요. 누구인지만 적힌 줄(고객 정보 · [법정대리인])은 묶음의 머리말이고요
      const l = heads[0];
      if (l && l.key !== 'who' && next.length < 2 && below && !label(below) && TAKE[l.key](below, { ...l, strong: false })) { put(join(cells[0], below)); i += 1; } else put(lines[i]);
      continue;
    }
    // 머리줄이면 값이 아래에, 이름표와 값이 번갈아 있는 줄이면 값이 옆에 있어요
    const down = heads.filter((l, j) => l && next[j] && fits(l, next[j])).length, side = heads.filter((l, j) => l && cells[j + 1] && !heads[j + 1] && fits(l, cells[j + 1])).length;
    if (heads.filter(Boolean).length > 1 && next.length > 1 && down > side) {
      next.forEach((c, j) => { if (c) put(cells[j] ? join(cells[j], c) : c, cells[j] && !heads[j]); });
      // 그 아래 줄들은 다른 손님이에요
      for (i += 1; lines[i + 1] && lines[i + 1].includes('\t') && lines[i + 1].split('\t').filter((c) => label(c.trim())).length < 2; i++) put(lines[i + 1], true);
      continue;
    }
    let loose = [];
    const flush = () => { if (loose.length) put(loose.join('\t')); loose = []; };
    for (let j = 0; j < cells.length; j++) {
      const l = heads[j], v = cells[j + 1];
      if (l && (v ? fits(l, v) || !heads[j + 1] : l.key !== 'who')) { flush(); put(join(cells[j], v || '')); j += 1; } else if (cells[j]) loose.push(cells[j]);
    }
    flush();
  }
  return out;
}

// 전화 바로 앞에 적으면 손님이 아니라 그곳의 번호인 말
const ELSEWHERE = /(?:퀵|(?:퀵|택배|배송|배달)?\s?기사|택배|배송|사무실|본사|매장|대리점|판매점|지점|가게|회사|창고|센터|경비실|통신|(?<!SK\s?)텔레콤|모바일|유통|상사|도매|총판|스토어|[가-힣\d]{2}[점텔샵숍])님?[\s:(]*$/i;

const isId = (f) => f.k === 'phone' || f.k === 'rrn', isMan = (f) => f.k === 'who' || f.k === 'name';

/**
 * 알아본 것이 누구 것인지 `f.by`에 적고(모르면 null) 손님과 대리인을 골라요 → `{main, agent}`. 그 두 사람 것이 아니면 `f.out`이에요.
 * 이름이나 '[법정대리인]'처럼 누구인지 적은 글이 나오면 그 사람의 묶음이 시작돼요. 전화 · 주민번호는 묶음의 사람 것이고, 주소 · 계좌 같은 것은 가장 가까운 손님 것이에요.
 */
function whose(facts) {
  const folks = [], bare = (v) => v.replace(/\s/g, ''), holders = facts.filter((f) => f.k === 'holder').map((f) => bare(f.v));
  const add = (q) => { folks.push(q); return q; };
  const person = (who, v, kin) => (v && folks.find((q) => q.who === who && q.v === v)) || add({ who, v, kin, has: {}, rows: [] });
  const ids = (q) => q.has.phone || q.has.rrn, free = (f) => f && f.k === 'name' && (!f.who || f.who === 'own') && !f.weak;
  const told = facts.some((f) => f.lab && f.who === 'agent' && isId(f)); // '대리인 연락처'처럼 따로 적은 글이면 그냥 '연락처'는 손님 것이에요
  const first = facts.find((f) => isId(f) || isMan(f)), back = first && isId(first) && !first.who && !first.row.facts.some(isMan); // 번호를 이름보다 먼저 적는 글
  // 번호 앞에 모르는 말이 있으면(김가상 블랙으로 010… 엄마 이시험) 번호를 먼저 적은 줄이 아니에요
  const led = (f) => /[가-힣A-Za-z]/.test(f.row.facts.flatMap((x) => x.spans).reduce((t, [a, b]) => t.slice(0, a) + ' '.repeat(b - a) + t.slice(b), f.row.s).slice(0, f.at));
  let p = null, own = null, form = null; // 지금 묶음의 사람 · 가장 가까운 손님 · 이름표로 적은 신청서의 손님
  const heads = new Map(); // 줄마다의 사람과, 맨 먼저 적은 사람 · 번호. 한 줄에 이름표가 수천 개여도 한 번만 찾아요
  const headsOf = (r) => { if (!heads.has(r)) heads.set(r, { men: r.facts.filter(isMan), lead: r.facts.find((x) => isId(x) || isMan(x)) }); return heads.get(r); };
  for (const f of facts) f.man = f.by = null;

  const meet = (f, i) => {
    if (f.k === 'who') { p = f.man = add({ who: f.who, v: '', kin: f.who === 'agent' || f.kin, rel: f.rel, bare: f.bare, blank: f.blank, has: f.has, rows: [f.row] }); return; }
    const v = bare(f.v), more = facts.slice(i + 1), end = more.findIndex(isMan), block = end < 0 ? more : more.slice(0, end);
    // '[법정대리인]' 아래의 이름은 그 사람이에요. '엄마 010…'처럼 번호가 이미 있으면 다음 이름은 손님이고요
    const open = p && !p.v && (p.bare ? (!ids(p) || (!p.rel && !block.some((x) => isId(x) && p.has[x.k]))) && !(f.lab && p.blank && !p.kin) : p.who === 'agent' && !f.lab && p.rows.includes(f.row));
    const who = f.weak ? 'weak' : f.who || (open ? p.who : 'own');
    f.man = person(who, v, who === 'other' ? f.kin : who !== 'own');
    if (f.near && own) return; // 계좌 뒤의 이름은 예금주예요
    // 번호 없이 이름만 이어지면 예금주와 같은 이름이 손님이에요
    if (who === 'own' && !f.lab && p && p === own && !p.lab && !ids(p) && holders.includes(p.v) && !f.row.facts.some(isId)) return;
    if (open && p.who === who) {
      if (!f.man.rows.length) { folks.splice(folks.indexOf(f.man), 1); f.man = Object.assign(p, { v }); }
      f.man.lab = true;
    }
    p = f.man;
    Object.assign(p, { blank: false, lab: p.lab || f.lab || f.who === 'own' });
    p.rows.push(f.row);
    if (who !== 'own') return;
    own = p;
    if (p.lab && !form) form = p;
  };

  const turn = (f) => { if (!f.man) meet(f, facts.indexOf(f)); return f.man; };
  const owner = (f, i) => {
    if (f.k === 'rel') return p && p.who === 'agent' ? p : null;
    // 같은 줄의 앞(b) · 뒤(a)에 적힌 사람. wait: '[법정대리인]'만 나오고 이름은 아직이에요
    const { men, lead } = headsOf(f.row), b = men.filter((x) => x.at < f.at).pop(), a = men.find((x) => x.at > f.at && !(x.near && own));
    const wait = p && !p.v && p.bare && p.who !== 'own';
    if (f.tied && (b ? free(b) || b.who === 'own' : led(f))) f.who = null; // '김가상 150101-… 엄마 김시험' · '고객님 010… 엄마 김시험'의 번호는 앞에 적은 손님 것이에요
    // 번호를 먼저 적은 줄이면 뒤에 적은 사람의 것이에요: 010… 김가상 · 010… 800101-… 보호자 김시험(빗금으로 나눈 '010… / 담당자 이시험'과 '전화 010… 보호자 김시험'은 아니에요)
    const after = free(a) ? !b || (isId(lead) && free(b)) : a && !b && isId(f) && !f.lab && !led(f) && !(a.has && (a.has.phone || a.has.rrn)) && !/[/|,\t]/.test(f.row.s.slice(f.at, a.at)) && !f.row.facts.some((x) => isId(x) && x.at > a.at);
    if (after && !wait && (isId(f) ? !f.who || f.who === (a.who || 'own') : !(f.lab && own))) return turn(a); // '주소: … 이시험'은 신청서 손님이 받을 곳이에요
    if (isId(f) && f.who) {
      if (f.who === 'own') p = own = own && own.lab ? own : form || own;
      return f.who === 'own' ? own : p && p.who === f.who && f.who === 'agent' ? p : person(f.who, '');
    }
    const here = isId(f) && !f.lab && f.row.facts.filter((x) => isId(x) && x.who && x.at < f.at && (!b || x.at > b.at)).pop();
    if (here) return here.by; // 대리인 연락처: 010… / 800101-…
    const next = back && !men.length && facts.slice(i + 1).find(isMan);
    if (free(next) && !wait && !next.row.facts.some(isId)) return turn(next);
    let q = isId(f) ? p : own;
    if (q && q.who === 'own' && f.lab && form && q !== form && !q.lab) {
      // 이름표로 적은 신청서 사이에 끼어든 사람: 새 칸이면 신청서가 이어지는 것이고, 같은 칸이 또 나오면 그 사람의 신청서예요
      if (q.form || form.has[f.k]) q.form = true; else { if (p === q) p = form; q = own = form; }
    }
    if (!q || q.who === 'own') return q;
    // 대리인 · 배우자 · 담당자의 번호인지. 한 사람에게 전화 하나 · 주민번호 하나씩이에요
    const his = q.has[f.k] ? !f.lab && !!b && b.man === q : !f.lab ? q.kin || f.k === 'phone' : q.who === 'agent' && !q.blank ? !told : q.bare && !q.blank ? true
      : (q.kin || f.k === 'phone') && (!own || ids(own)); // '배우자: 김시험' 다음의 '연락처:'는 손님 칸이 이름뿐이면 손님 것이에요
    if (!his) p = own;
    return p;
  };

  facts.forEach((f, i) => {
    if (isMan(f)) { turn(f); return; }
    f.by = owner(f, i);
    if (f.by) f.by.has[f.k] = true;
  });
  const mine = folks.filter((q) => q.who === 'own' && q.v), lab = mine.filter((q) => q.lab), full = (q) => Object.keys(q.has).some((k) => q.has[k]), id = facts.find((f) => isId(f) && mine.includes(f.by));
  const weak = folks.filter((q) => q.who === 'weak'), helpers = folks.filter((q) => q.who === 'agent' && q.v);
  const main = lab.find(full) || lab[0] || (id && id.by) || (!mine.length && weak.find(ids)) || mine.find((q) => holders.includes(q.v)) || mine[0] || weak[0] || null;
  const agent = helpers.find(ids) || helpers[0] || null;
  for (const f of facts) {
    const q = f.man || f.by;
    // 이름만 적은 사람은 받는 사람일 수 있어서 다음 줄의 주소는 막지 않아요
    f.out = !!q && q !== main && q !== agent && (q.who === 'own' ? !!q.v && (!!f.man || isId(f) || !!q.lab || !!ids(q) || q.rows.includes(f.row)) : q.who !== 'agent' || !!q.v);
  }
  return { main, agent };
}

/**
 * 손님 글 → `{values, rest}`. values의 열쇠: name · phone · rrn · addr · agent · agent_rel · agent_phone · agent_rrn · bank · account · holder ·
 * serial · usim(찾은 것만). rest: 어느 칸에도 안 넣은 글(줄마다). 같은 칸에 둘이 나오면 처음 것만 넣고 나머지는 rest예요.
 * 누구 것인지 모르는 것(다른 사람의 전화, 둘째 손님, 둘째 계좌)도 넣지 않고 rest로 가요.
 */
export function splitCustomer(text) {
  const rows = custLines(text);
  for (const r of rows) { r.facts = r.other ? [] : factsIn(r.s); for (const f of r.facts) f.row = r; }
  rows.forEach((r, i) => { // 주소의 둘째 줄(101동 202호)
    const f = r.facts[r.facts.length - 1];
    if (!f || f.k !== 'addr' || /[\p{L}\p{N}]/u.test(r.s.slice(f.spans[f.spans.length - 1][1]))) return;
    for (let j = i + 1; j < i + 3 && rows[j] && !rows[j].other && !rows[j].facts.length && MORE_LINE.test(rows[j].s); j++) { f.v = `${f.v} ${rows[j].s}`.slice(0, 200); (f.lines = f.lines || []).push(rows[j]); }
  });
  let facts = rows.flatMap((r) => r.facts), { main, agent } = whose(facts);
  // 손님 번호가 따로 있으면 '남편도 번호이동 · 안 쓰는 번호'는 다른 사람(안 쓰는) 번호예요
  if (facts.some((f) => f.shy) && facts.some((f) => f.k === 'phone' && !f.shy && !f.out && !(f.by && f.by.who === 'agent'))) {
    for (const f of facts) if (f.shy) f.who = 'other';
    ({ main, agent } = whose(facts));
  }
  // '엄마' · '남편'만 적은 줄 아래의 사람은, 다른 사람이 아무도 없으면 손님이에요
  if (!main && facts.some((f) => f.loose && f.man.v) && !facts.some((f) => isId(f) && !f.out && !(f.by && f.by.who === 'agent'))) ({ main, agent } = whose(facts = facts.filter((f) => !f.loose)));
  const names = facts.filter((f) => f.k === 'name'), head = names.find((f) => f.man === main);

  const values = {};
  const fill = (key, list) => { if (list.length) values[key] = list[0].v; for (const f of list) if (f.v === values[key]) f.used = true; };
  // 손님(대리인) 묶음에 있는 것부터, 그다음은 누구 것인지 안 적힌 것. 전화는 개통할 번호 > 휴대폰 > 집 전화가 먼저이고, 이름표를 붙이거나 이름과 한 줄에 적은 것이
  // 그냥 적은 것보다 먼저예요. 바로 앞에 퀵 · 매장이라고 적은 번호는 맨 나중이에요
  const rank = (f, q) => (f.k !== 'phone' ? 0 : !f.lab && ELSEWHERE.test(f.row.s.slice(0, f.at)) ? -8 : f.line ? 8 : /^01/.test(f.v) ? 4 : 0)
    + (q && (f.by === q || (f.by && f.by.who === 'own' && q.who === 'own' && !f.by.v)) ? 2 : 0) + (f.who || f.lab || (head && f.row === head.row) ? 1 : 0);
  const pool = (k, q, helper) => facts.filter((f) => f.k === k && !f.out && !!(f.by && f.by.who === 'agent') === !!helper).sort((a, b) => rank(b, q) - rank(a, q));
  for (const k of ['phone', 'rrn', 'serial', 'usim', 'addr']) fill(k, pool(k, main));
  fill('agent', names.filter((f) => agent && f.man === agent));
  fill('agent_rel', facts.filter((f) => f.k === 'rel' && !f.out));
  fill('agent_phone', pool('phone', agent, true));
  fill('agent_rrn', pool('rrn', agent, true));
  // 은행 · 계좌 · 예금주는 한 묶음이에요. 둘째 계좌가 나오면 그 묶음은 통째로 남겨요
  let shut = false;
  for (const f of facts) {
    if (!/^(?:bank|account|holder)$/.test(f.k) || f.out) continue;
    const acc = facts.find((x) => x.k === 'account' && x.grp === f.grp);
    if (acc && values.account !== undefined && values.account !== acc.v) shut = true;
    if (f.k === 'bank' && !acc && values.bank !== undefined && values.bank !== f.v) shut = true;
    if (shut) continue;
    if (values[f.k] === undefined) values[f.k] = f.v;
    f.used = values[f.k] === f.v;
  }
  // 이름표 없는 이름은 전화 · 주민번호 · 주소처럼 손님 것인 값이 같이 있을 때만이에요. 계좌만 있으면 누구인지 몰라요
  if (main && (main.lab || ['phone', 'rrn', 'addr', 'serial', 'usim', 'agent_phone', 'agent_rrn'].some((k) => values[k] !== undefined))) fill('name', names.filter((f) => f.man === main));
  const holder = values.holder === undefined && values.account !== undefined && names.find((f) => f.near && f !== head);
  if (holder) fill('holder', [holder]);
  for (const f of facts) {
    if (f.used && f.lines) for (const r of f.lines) r.taken = true;
    if (values.addr === undefined || f.out) continue;
    if (f.k === 'zip' && !/^\(?\d{5}/.test(values.addr)) { values.addr = `${f.v} ${values.addr}`; f.used = true; }
    if (f.k === 'more') { values.addr = `${values.addr} ${f.v}`.slice(0, 200); f.used = true; }
  }

  const rest = [];
  for (const r of rows) {
    if (r.taken) continue;
    r.facts.forEach((f, i) => { if (f.k === 'who' && f.spans.length) f.used = !!r.facts[i + 1] && !!r.facts[i + 1].used; });
    const none = r.facts.filter((f) => f.k === 'none'), used = r.facts.filter((f) => f.used);
    const cuts = [...none, ...used].flatMap((f) => f.spans).sort((a, b) => a[0] - b[0]);
    const pieces = [];
    let at = 0;
    for (const [a, b] of [...cuts, [r.s.length, r.s.length]]) { if (a > at) pieces.push(r.s.slice(at, a)); at = Math.max(at, b); }
    const left = pieces.map(trimPiece).filter(Boolean);
    if (left.length) rest.push(...(used.length ? left : [r.s.replace(/\s*\t\s*/g, ' ')])); // 하나도 못 넣은 줄은 적힌 그대로 남겨요
  }
  return { values, rest };
}

/** 넣고 남은 토막의 앞뒤 나눔표와 짝 잃은 괄호를 떼요. 글자가 없으면 ''. */
function trimPiece(s) {
  let v = s.replace(/\s*\t\s*/g, ' ').replace(/^[\s,/|:;·=>→~.-]+|[\s,/|:;·=>→~-]+$/g, '');
  if (!v.includes(')')) v = v.replace(/^[([]\s*|\s*[([]$/g, '');
  if (!v.includes('(')) v = v.replace(/^[)\]][\s,]*|[\s,]*[)\]]$/g, '');
  return /[\p{L}\p{N}]/u.test(v) ? v.trim() : '';
}
