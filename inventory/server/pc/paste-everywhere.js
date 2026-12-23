// PC 어디서나 붙이기 · 찍기(설계 4-2 ~ 4-4)의 셈. 화면도 서버도 부르지 않아요: 글쇠와 붙이기를 듣는 것은 app.js예요.
import { FAST_MS, REST_MS, keyMeter } from './intake-list.js';
import { numbersIn, scan, splitCustomer, tidy, unHangul } from './paste-read.js';
import { cleanField, minorAsAdult, phoneShape, rrnOk } from './slip-fields.js';

// ───────── 찍개 알아보기 ─────────

/** 50ms 안에 이만큼 이어 친 글쇠는 사람 손이 아니에요: 여기서부터 붙잡아서 단추 · 바로 가기로 안 가게 해요. */
const SURE_KEYS = 3;
/** 끝의 Enter 뒤에 Enter나 Ctrl+J를 한 번 더 치는 찍개가 있어요. */
const TRAIL_MS = 100;
const SIGNS = { Space: ' ', Minus: '-', Period: '.', Slash: '/', NumpadSubtract: '-', NumpadDecimal: '.', NumpadDivide: '/', NumpadAdd: '+' };
const SHIFTED = { Digit4: '$', Digit5: '%', Equal: '+' };

/** 통째로 한 번 찍은 글인지. 숫자만 든 것도 하나로 봐요: 긴 바코드의 뒤 7자리만 떼면 갤럭시 번호처럼 보여요. */
export const wholeScan = text => /^\d+$/.test(text) || Boolean(scan(text));

/** 글쇠의 글자. 한글 자판이면(자모나 'Process'로 와요) 눌린 자리의 영어 글자예요. 글자가 아니면 ''. */
export function keyChar(ev) {
  const key = ev.key || '';
  if (/^[ -~]$/.test(key)) return key;
  if (key.length === 1 && unHangul(key) !== key) return unHangul(key);
  if (key !== 'Process' && key !== 'Unidentified') return '';
  const [, sign] = /^(?:Key|Digit|Numpad)([A-Z0-9])$/.exec(ev.code || '') || [];
  return (ev.shiftKey && SHIFTED[ev.code]) || sign || SIGNS[ev.code] || '';
}

/**
 * 글쇠를 하나씩 들어 찍개를 알아봐요. down(글쇠, cell, own)의 답: stop = 찍개가 친 것이라 막아요, text = 찍기가 끝났어요, cells = 그 글자가
 * 들어간 칸들이에요. 사람이 친 글쇠는 답이 늘 비어 있어요. up(글쇠)은 막은 글쇠를 뗄 때도 막을지예요(Space는 뗄 때 단추를 눌러요).
 * cell은 번호를 적으면 안 되는 칸(입고가 · 사유)에 커서가 있을 때 그 글쇠를 누르기 전의 칸이에요: 사람이 친 금액일 수 있어서 글자는 못 막고,
 * 찍기로 끝나면 되돌리라고 돌려줘요. own은 스스로 듣는 글 칸에 커서가 있는지예요: 다른 데서 시작된 찍기(running)만 넘겨요.
 */
export function scanSpotter() {
  const meter = keyMeter();
  const stopped = new Set();
  let text = '';
  let cells = [];
  let last = -Infinity;
  let quick = 0;
  let ended = -Infinity;
  let heard = -Infinity;
  const reset = () => {
    meter.reset();
    text = '';
    cells = [];
    quick = 0;
  };
  const whole = at => wholeScan(text.slice(at));
  const keyOf = ev => (ev.key === 'Process' ? ev.code : ev.key);
  /** 찍기 끝에 덤으로 온 글쇠인지. 다음 번호의 글자가 이미 왔으면 그 번호의 끝이에요. */
  const spare = ev => !text && ev.timeStamp - ended < TRAIL_MS && (['Enter', 'Tab'].includes(keyOf(ev)) || (ev.ctrlKey && ev.code === 'KeyJ'));
  const shot = (time, ok = () => true) => {
    const at = meter.fast(time, whole) ? meter.at(whole) : -1;
    return at < 0 || !ok(at) ? null : { text: text.slice(at), cells: cells.slice(at).filter(Boolean) };
  };

  function finish(time) {
    const got = shot(time);
    const cut = !cells[0] && quick >= SURE_KEYS && time - last < FAST_MS;
    reset();
    if (!got && !cut) return {};
    ended = time;
    return { stop: true, ...got };
  }

  function judge(ev, cell, own) {
    const time = ev.timeStamp;
    if (ev.key === 'Shift' || ev.key === 'CapsLock') return {};
    if (spare(ev)) return { stop: true };
    const plain = !ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.repeat;
    if (plain && ['Enter', 'Tab'].includes(keyOf(ev))) return finish(time);
    if (time - last > REST_MS) reset();
    const char = plain ? keyChar(ev) : '';
    // 찍은 글은 빈칸으로 시작하지 않아요: 쪽 넘기기 · 단추 누르기예요
    if (!char || (char === ' ' && !text)) {
      reset();
      return {};
    }
    // 이미 찍개의 글이면 잠깐 멈칫한 글쇠도 그 글의 것이에요
    const more = meter.fast(time, whole);
    quick = text && time - last < FAST_MS ? quick + 1 : 1;
    const inCell = text ? Boolean(cells[0]) : Boolean(cell);
    meter.hit(time, text.length);
    text += char;
    cells.push(inCell ? cell : null);
    last = time;
    heard = performance.now();
    return !inCell && (own || cell || more || quick >= SURE_KEYS) ? { stop: true } : {};
  }

  return {
    down(ev, cell = null, own = false) {
      const got = judge(ev, cell, own);
      if (got.stop) stopped.add(ev.code || ev.key);
      else stopped.delete(ev.code || ev.key);
      return got;
    },
    up: ev => stopped.delete(ev.code || ev.key),
    /** 스스로 듣는 칸에 새로 친 글쇠예요. 글자가 왔으니 이제 오는 Enter는 앞의 찍기에 덤으로 온 것이 아니에요. */
    pass(ev) {
      if (['Shift', 'CapsLock', 'Control', 'Alt', 'Meta'].includes(ev.key)) return;
      reset();
      ended = -Infinity;
    },
    /** 이 글쇠가 찍기에 바로 이어지는지(끝에 덤으로 오는 Enter까지). 그사이 커서가 글 칸으로 옮겨졌어도 같은 찍기예요. */
    running: ev => (text !== '' && ev.timeStamp - last < FAST_MS) || spare(ev),
    /** 아직 치는 중일 수 있는지. */
    busy: () => text !== '' && performance.now() - heard <= REST_MS,
    /** 끝 글쇠가 안 온 찍기 {text, cells}를 꺼내요(없으면 null). 칸 안의 글은 통째로 번호일 때만이에요: 글을 대신 쳐 주는 프로그램도 있어요. */
    late() {
      if (performance.now() - heard < REST_MS) return null;
      const got = shot(last, at => !cells[0] || whole(at));
      if (got) reset();
      return got;
    },
  };
}

/**
 * 고르기 칸에서 사람이 이어 친 글자로 고를 줄의 자리(없으면 -1). 찍개인지 보느라 붙잡은 글자를 브라우저가 하던 그대로 해 줘요:
 * 낱말이면 그 말로 시작하는 줄, 같은 글자만 치면 그 글자의 다음 줄이에요.
 */
export function typeAhead(options, at, word) {
  const key = word.toUpperCase();
  const again = [...key].every(c => c === key[0]);
  for (let i = again ? 1 : 0; i < options.length + (again ? 1 : 0); i += 1) {
    const k = (Math.max(at, 0) + i) % options.length;
    if (!options[k].disabled && options[k].textContent.trim().toUpperCase().startsWith(again ? key[0] : key)) return k;
  }
  return -1;
}

// ───────── 찍은 것 · 붙인 것 읽기 ─────────

/** 일련번호가 확실한 글인지. */
export const isSerial = text => (scan(text) || {}).kind === 'unit';

/** 상자의 다른 바코드(IMEI · 상품 바코드)면 그 말, 아니면 null. */
export function notSerial(text) {
  const { kind, why } = scan(text) || {};
  const what = kind === 'ean' ? '상품 바코드예요' : why === 'imei' ? 'IMEI예요' : null;
  return what && `${what}. 일련번호 바코드를 찍어 주세요`;
}

/**
 * 찍은 글 하나 → number(번호). 번호가 아니면 null이고 say가 무엇을 찍었는지예요. code는 번호인지 모르는 글(옛 아이폰의 12자 등)이에요:
 * 서버에 있으면 그 번호예요.
 */
export function readScan(text) {
  const plain = unHangul(tidy(text)).trim().toUpperCase();
  const got = scan(text) || scan(plain);
  if (got && got.kind === 'unit') return { number: got.number };
  return {
    number: null,
    code: !got && /^[A-Z0-9]{4,20}$/.test(plain) ? plain : null,
    say: notSerial(plain) || '번호를 못 읽었어요. 일련번호 바코드를 찍어 주세요',
  };
}

/** 글에서 번호가 하나도 없는 줄들. 번호만 꺼내 쓸 때 빼놓은 글을 말해 줘요. */
export function leftLines(text, numbers) {
  const has = line => {
    const bare = line.replace(/[\s-]/g, '').toUpperCase();
    const typed = unHangul(bare);
    // 시트가 앞의 0을 지운 번호는 채워서 돌려받아요
    const words = line.split(/\D+/).filter(w => w && w.length < 7).map(w => w.padStart(7, '0'));
    return numbers.some(n => bare.includes(n) || typed.includes(n) || words.includes(n));
  };
  return tidy(text).split('\n').map(line => line.trim()).filter(line => line && !has(line));
}

// 손님 글은 [입고하기](목록이 이 PC의 기억에 남아요)와 주소창에 넘기면 안 돼요. 번호를 찾는 동안에도 손님의 숫자는 빼요.

/** 생일 여섯 자리와 뒤 일곱 자리(가린 것도). 사이는 줄표 · 점 · 밑줄 · 빗금 · 빈칸이거나, 시트의 다른 칸이거나, 없어요. */
const ID_SHAPE = /(?<![\d-])(\d\d)\.?(\d\d)\.?(\d\d)([^\S\n]*[-._/~·ㅡ][^\S\n]*|[^\S\n]{0,3})([1-8]\d{6}(?!\d)|[1-8]?[*xX●○•]{5,7})/g;
const DATE = '(?:19|20)?\\d\\d[.\\-/년]?\\s?(?:0?[1-9]|1[0-2])[.\\-/월]?\\s?(?:0?[1-9]|[12]\\d|3[01])일?';
/** 손님 글에서 번호로 보면 안 되는 숫자: 생일 뒤에 나눠 적은 일곱 자리(다음 줄이어도)와 생일. */
const BORN = new RegExp(`(?<![\\d-])${DATE}(?:(?:[\\s.\\-_/~·,:()]|주민|번호|뒷?자리)*[1-8]\\d{6})?(?![\\d-])`, 'g');
/** 일련번호가 아니라고 적은 일곱 자리(전화 1234567 · 송장번호: 1234567). */
const OTHER_NO = /(?:전화|연락처|팩스|송장|운송장|계좌|금액|가격|단가|[입출]고가|합계|총액|입금|잔금|뒷자리|(?:등기|택배|주문|접수|예약|인증|고객|회원|관리|사업자)번호)(?:번호)?[은는이가]?(?: ?[:=]? ?|(?<=번호)\t)\d{7}(?!\d)/g;
/** 폰이 이보다 많은 글이면 폰이 적힌 줄만 봐요: 거래처가 재고 글에 제 연락처와 계좌를 적어요. */
const FEW = 2;
/** 손님 글인지 보는 길이(splitCustomer가 읽는 만큼). */
const GUEST_LONG = 20_000;

/** ID_SHAPE로 찾은 것이 주민번호인지. 줄표가 없으면 살아 있는 사람의 나이여야 해요: '251201 1234567'은 입고일과 갤럭시 번호예요. */
function rrnLike([whole, yy, mm, dd, gap, tail], now) {
  if (gap.includes('-') && /\d$/.test(tail)) return true;
  if (mm < '01' || mm > '12' || dd < '01' || dd > '31') return false;
  if (!/\d$/.test(tail)) return true;
  const age = now.getFullYear() - ('1256'.includes(tail[0]) ? 1900 : 2000) - yy;
  return gap ? age > 3 && age < 100 : age >= 0 && age < 120 && (scan(whole) || {}).kind !== 'ean';
}

/** 생일로 보이는 날짜를 주민번호 꼴로 바꿔요(splitCustomer는 이름만 적힌 글에서 주민번호 곁의 이름만 알아봐요). 요 몇 해의 날짜는 입고일이에요. */
const asIds = (plain, now) => plain.replace(/(?<![\d.-])(19|20)?(\d\d)([.\-/]?)(0[1-9]|1[0-2])\3(0[1-9]|[12]\d|3[01])(?![\d-])/g, (day, century, yy, gap, mm, dd) => {
  const ago = (now.getFullYear() - yy) % 100;
  return century === '19' || (ago > 3 && ago < 96) ? `${yy}${mm}${dd}-1000000` : day;
});

/** 주민번호가 든 글인지. */
export const hasRrn = text => [...tidy(text).matchAll(ID_SHAPE)].some(m => rrnLike(m, new Date()));

/** 손님 글인지: 주민번호가 있거나, 이름 · 생일 · 전화 · 주소 · 대리인 · 계좌 가운데 두 가지가 넘어요. */
export function isGuest(text) {
  const plain = tidy(text).slice(0, GUEST_LONG);
  if (hasRrn(plain)) return true;
  // 번호만 한 줄에 하나씩이면 더 볼 것이 없어요: [번호 찾기]에 상자를 찍을 때마다 쌓인 번호를 다 다시 읽어요
  if (/^[\dA-Z]*(?:\n[\dA-Z]*)*$/i.test(plain) && !/\d{9}/.test(plain)) return false;
  const rows = plain.split('\n').filter(line => numbersIn(line).some(isSerial));
  const part = rows.length > FEW ? rows.join('\n') : plain;
  const born = asIds(part, new Date());
  const v = splitCustomer(born).values;
  return [v.name, born !== part, v.phone, v.addr, v.agent || v.agent_phone, v.account || v.holder].filter(Boolean).length > 1;
}

/** 찾을 번호들. 손님 글이면(guest) 생일 · 주민번호 · 전화의 숫자는 빼고 일련번호가 확실한 것만이에요. found는 이미 numbersIn으로 읽은 것이에요. */
export function numbersOf(text, guest = isGuest(text), found = null) {
  const plain = tidy(text);
  return guest ? numbersIn(plain.replace(ID_SHAPE, ' ').replace(BORN, ' ')).filter(isSerial) : found || numbersIn(plain);
}

/**
 * 글 칸 밖에 붙인 글 → ask: 일련번호가 확실한 것(서버에 있는지 물어요), all: 찾을 번호(글자가 섞인 옛 번호 같은 것도), left: 번호가 없는 줄
 * 수, guest: 손님 글이에요(번호가 없을 수도 있어요). 일련번호처럼 보이는 것이 없으면 폰의 글이 아니라서 null이에요.
 */
export function readPaste(text) {
  const plain = tidy(text).replace(OTHER_NO, ' ');
  const found = numbersIn(plain);
  if (!found.some(isSerial)) return null;
  const guest = isGuest(plain);
  // 숫자뿐인 모르는 글은 안 찾아요: 주소창에 남는 번호예요
  const all = numbersOf(plain, guest, found).filter(n => isSerial(n) || /^(?=\d*[A-Z])[A-Z0-9]{4,20}$/.test(n));
  return { ask: all.filter(isSerial), all, left: leftLines(text, all).length, guest };
}

export const isPhotoFile = f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|bmp|gif|hei[cf])$/i.test(f.name);

// ───────── 알림 한 줄(how: 'scan' 찍기 · 'paste' 붙이기 · 'photo' 사진 붙이기 · 'guest' 손님 글 붙이기) ─────────

/** 끝 글쇠가 안 온 찍기예요. */
export const NO_ENTER = '찍개가 끝에 Enter를 안 보내요. 찍개 설정에서 Enter를 켜 주세요';

/** 손님 글이라 [입고하기]로 안 옮겼어요. */
export const GUEST_STAY = '손님 정보가 든 글이라 [입고하기]로 안 가져왔어요. 접수의 손님 칸에 붙여 주세요';

/**
 * 이 화면에서는 안 옮겨요. where: 'sending' [번호 찾기]에서 한꺼번에 바꾸는 가운데 · 'dialog' 창이 떠 있어요 · 'slip' 접수를 적는 중 ·
 * 'bare' 일련번호 칸이 없는 접수를 적는 중 · '' 다른 화면.
 */
export function stayText(how, where) {
  const act = how === 'scan' ? '찍어' : '붙여';
  if (where === 'sending') return `바꾸는 중이에요. 끝난 뒤 ${act} 주세요`;
  if (where === 'dialog') return `창을 닫은 뒤 ${act} 주세요`;
  if (where && how === 'photo') return '접수에서는 사진을 못 읽어요. 일련번호를 찍거나 적어 주세요';
  if (where && how === 'guest') return '접수의 손님 칸을 누르고 붙여 주세요';
  if (where) return `${where === 'slip' ? '일련번호' : '넣을'} 칸을 누르고 ${act} 주세요`;
  if (how === 'guest') return '손님 정보가 든 글이에요. 접수의 손님 칸에 붙여 주세요';
  if (how === 'scan') return '여기서는 찍은 번호를 쓰지 않아요. [입고하기]에서 찍어 주세요';
  return `여기서는 붙인 ${how === 'photo' ? '사진을' : '번호를'} 쓰지 않아요. [입고하기]에 붙여 주세요`;
}

/** 번호를 적으면 안 되는 칸에 찍었어요(칸은 찍기 전으로 되돌렸어요). where: 'cost' 입고가 칸, 나머지는 stayText와 같아요. */
export function noScanText(where) {
  if (where === 'dialog') return stayText('scan', where);
  return `여기는 ${where === 'cost' ? '입고가' : '숫자를 적는'} 칸이에요. ${where && where !== 'cost' ? stayText('scan', where) : '번호는 칸 밖을 누르고 찍어 주세요'}`;
}

/** [번호 찾기]로 옮겼어요. stay: 본래 [번호 찾기]에 있었어요(결과가 보여서 뺀 줄만 말해요). 할 말이 없으면 ''. */
export function foundText(how, count, left, stay) {
  const moved = stay ? '' : `${how === 'scan' ? '찍은' : '붙인'} 번호${count > 1 ? ` ${count}개` : ''}를 [번호 찾기]에서 찾았어요`;
  return [moved, left ? `번호가 없는 줄 ${left}개는 뺐어요` : ''].filter(Boolean).join(' · ');
}

/** [입고하기]로 옮겼어요. missing: 서버에 없는 번호가 있어서예요(직원은 까닭 없이 늘 여기예요). */
export function toIntakeText(how, missing) {
  if (how === 'photo') return '붙인 사진을 [입고하기]로 가져왔어요';
  const what = how === 'scan' ? `${missing ? '서버에 없는 번호라' : '찍은 번호를'} [입고하기] 목록에 올렸어요`
    : `${missing ? '서버에 없는 번호가 있어서 ' : ''}붙인 글을 [입고하기]로 가져왔어요`;
  return `${what}. [입고 완료]를 눌러야 들어가요`;
}

// ───────── 접수의 손님 글 나눠 넣기(설계 4-4) ─────────

/** 낱말에 맞는 조사(받침이 있으면 앞 것). 한글로 안 끝나면 '을(를)'처럼 둘 다 써요. */
export function josa(word, closed, open) {
  const c = word.charCodeAt(word.length - 1) - 0xac00;
  const ro = closed === '으로';
  if (c < 0 || c >= 11172) return ro ? '(으)로' : `${closed}(${open})`;
  return c % 28 === 0 || (ro && c % 28 === 8) ? open : closed;
}

/** 나눠 넣는 칸(splitCustomer의 열쇠)과 알림에 쓰는 이름. 법인이면 주민번호 칸에 법인번호를 적어요. */
const custNames = kind => ({
  name: '이름', phone: '전화', rrn: kind === '법인' ? '법인번호' : '주민번호', addr: '주소', agent: '대리인', agent_rel: '관계',
  agent_phone: '대리인 연락처', agent_rrn: '대리인 주민번호', bank: '은행', account: '계좌', holder: '예금주', serial: '일련번호', usim: '유심',
});
/** 손님 → 대리인의 같은 칸. */
const TO_AGENT = { name: 'agent', rrn: 'agent_rrn', phone: 'agent_phone' };
/** 한 사람(한 계좌)의 칸들: 섞이면 안 돼요. */
const AGENT_KEYS = ['agent', 'agent_rel', 'agent_phone', 'agent_rrn'];
const BANK_KEYS = ['bank', 'account', 'holder'];
/** 못 넣은 글은 이만큼 보여요. */
const LOST_LONG = 300;

const bare = value => String(value || '').replace(/[\s-]/g, '');
/** 칸 이름을 keys대로 바꿔요. 바꿀 칸에 값이 이미 있으면 그대로 둬요. */
const rename = (values, keys) => Object.fromEntries(Object.entries(values).map(([key, value]) => [keys[key] && values[keys[key]] === undefined ? keys[key] : key, value]));
/** 만 19세가 안 된 사람의 주민번호인지(없거나 못 읽는 번호면 아니에요). */
const young = (rrn, today) => minorAsAdult({ kind: '개인', rrn }, today);
/** 어른의 주민번호인지. 법인번호는 11 ~ 22로 시작해서, 사람으로 읽으면 어린이거나 백 살이 넘어요. */
const grown = (rrn, today) => rrnOk(rrn) && !young(rrn, today) && !(/^\d{6}[1256]/.test(bare(rrn)) && bare(rrn).slice(0, 2) < today.slice(2, 4));

// ── 적힌 것과 견주기: 같은 사람 · 은행 · 사이를 다르게 적은 것은 같은 것이에요 ──

/** 글의 낱말이 은행 이름이면 그 은행의 이름(국민 → 국민은행), 아니면 ''. */
const bankOf = word => splitCustomer(`은행 ${word}`).values.bank || '';
const who = name => name.replace(/\(주\)|주식회사|\(유\)|유한회사/g, '').replace(/([가-힣]{2})(?:고객님?|손님|님|씨)$/, '$1').toLowerCase();
const SAME = {
  name: who, agent: who, holder: who, bank: v => bankOf(v) || v,
  agent_rel: v => (/^(?:모친?|엄마|어머[니님])$/.test(v) ? '모' : /^(?:부친?|아빠|아버[지님])$/.test(v) ? '부' : v),
};
const flat = (key, value) => {
  const v = bare(cleanField(key, value));
  return SAME[key] ? SAME[key](v) : (/phone|rrn|account/.test(key) && v.replace(/\D/g, '')) || v;
};
const both = (key, values, now) => values[key] !== undefined && bare(now[key]) !== '';
const agrees = (key, values, now) => both(key, values, now) && flat(key, values[key]) === flat(key, now[key]);
const differs = (key, values, now) => both(key, values, now) && !agrees(key, values, now);

/** 적힌 손님과 다른 사람의 글이면 그렇게 보는 칸, 아니면 ''. 전화는 한 사람이 둘일 수 있어서, 견줄 이름도 주민번호도 없을 때만 봐요. */
function stranger(values, now) {
  if (differs('name', values, now)) return 'name';
  if (rrnOk(now.rrn, now.kind === '법인') && differs('rrn', values, now)) return 'rrn';
  return !agrees('name', values, now) && !agrees('rrn', values, now) && differs('phone', values, now) ? 'phone' : '';
}

// ── 누구의 글인지 ──
// 빈칸은 아홉 개까지만 봐요({0,9}): 시트의 빈 칸 수천 개가 이어진 글에서 화면이 멈추지 않게요.

const ID13 = '\\d{6}\\s?-?\\s?\\d{7}(?!\\d)';
/** '법인(등록)번호'라고 적은 이름표. */
const CORP = '법인\\s?(?:등록)?\\s?번호';
/** 주민번호와 법인번호를 같이 적은 이름표: 어느 쪽인지는 번호를 봐요. */
const EITHER = /주민\s?(?:등록)?\s?(?:번호)?\s?[(/·,]\s?법인\s?(?:등록)?\s?(?:번호)?\)?(?:\s?(?:등록)?\s?번호)?/g;
/** 이름 뒤에 적은 관계(이시험 모 010-…). */
const TIE = /(?<![가-힣])(?!관계|보호자|대리인|친권자)([가-힣]{2,4})[^\S\n]{1,9}(모친?|부친?|엄마|아빠|어머[니님]|아버[지님])(?=[^\S\n]{0,9}(?:[\n,/|:(\d+]|$|연락처|전화|번호|휴대폰|핸드폰|주민))/g;
/** 손님 것이라고 적은 이름표(고객명: · [가입자] · 명의자 김가상). 대화방에서 붙인 글의 '[시험 손님]'처럼 앞에 다른 말이 있으면 아니에요. */
const OWN = '(?:^|\\n|[^가-힣\\w\\s])\\s{0,9}(?:고객|손님|가입자|명의자|개통자|신청[자인]|계약자|구매자|회원|본인|자녀|미성년자?|상호|법인명|업체명)(?:님|분)?의?\\s?(?:명|성함|성명|이름|정보|인적사항|연락처|전화번호|전화|휴대폰|핸드폰|번호)?\\s{0,9}';
const quote = name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** splitCustomer가 헷갈리는 글을 뜻이 같은 뚜렷한 꼴로 바꿔요. */
function ready(text, at, now) {
  let plain = tidy(text).replace(EITHER, '등록번호')
    .replace(/(임시|안심)\s?(?:전화\s?)?번호[^\S\n]{0,9}:?[^\S\n]{0,9}(?=\d)/g, '$1번호: ')
    .replace(/[^\S\n]{0,9},?[^\S\n]{0,9}(?=010\s?끝\s?(?:번호|자리))/g, '\n')
    .replace(/((?:법정\s?)?대리인|보호자|친권자)[^\S\n]{0,9}\(?(모친?|부친?|엄마|아빠|어머[니님]|아버[지님])\)?(?=[^\S\n]{0,9}:?[^\S\n]{0,9}\d)/g, '관계: $2\n$1');
  // 신청한 사람을 먼저 적었어도 개통할 사람이 손님이에요
  const asker = plain.search(/신청[자인]/);
  const opener = plain.search(/(?:개통자|명의자|가입자)(?:님|\s?(?:성함|성명|이름|명))?\s{0,9}[:=]?\s{0,9}(?!본인|동일|상동)[가-힣]{2,4}(?![가-힣])/);
  if (asker >= 0 && /[가-힣]{2}|\d{3}/.test(plain.slice(asker + 3, Math.max(opener, 0)))) plain = `${plain.slice(opener)}\n${plain.slice(0, opener)}`;
  // 대리인 칸에 붙인 '이시험 모'는 어머니 이시험이에요. 적힌 손님의 이름이면 그 손님의 어머니고요
  return at.startsWith('agent') ? plain.replace(TIE, (all, name, rel) => (flat('name', name) === flat('name', now.name) ? all : `${name}(${rel})`)) : plain;
}

/** 글에서 법인번호라고 적은 번호들(적힌 그대로): 이름표의 바로 뒤나 다음 줄, 표에서는 이름표 아래 칸이에요. */
function corpNumbers(plain) {
  const beside = new RegExp(`(?:${CORP}[^\\S\\n]{0,9}[:=]?[^\\S\\n]{0,9}|^[^\\S\\n]{0,9}${CORP}[^\\S\\n]{0,9}[:=]?\\n[^\\S\\n]{0,9})(${ID13})`, 'gm');
  const rows = plain.split('\n').map(line => line.split('\t'));
  const under = rows.slice(1).flatMap((row, i) => row.filter((cell, j) => new RegExp(`^\\s{0,9}${CORP}\\s{0,9}$`).test(rows[i][j] || '') && new RegExp(`^\\s{0,9}${ID13}\\s{0,9}$`).test(cell)));
  return [...new Set([...[...plain.matchAll(beside)].map(m => m[1]), ...under.map(cell => cell.trim())])];
}

/**
 * 손님 글을 읽고 구분과 붙인 칸(at)을 보고 누구의 것인지 정해요 → {values: 칸마다의 값, lost: 못 넣는 글들, missing: 지금 구분에 없는 칸들,
 * note: 왜 그 칸인지}. 잘못 넣으면 남의 번호로 개통하게 돼서, 모르는 것은 lost로 가요.
 */
function readCustomer(text, at, now) {
  const { kind, today } = now;
  const lost = [];
  const missing = new Set();
  let note = '';
  let plain = ready(text, at, now);
  const corp = corpNumbers(plain);
  const ofCorp = rrn => corp.some(number => bare(number) === bare(rrn));
  // 회사(손님) 것이라고 적어 두면 대표의 이름 뒤에 있어도 대표의 것이 안 돼요
  if (kind === '법인') plain = plain.replace(new RegExp(CORP, 'g'), '고객 $&');
  let read = splitCustomer(plain);
  if (kind !== '법인' && corp.length) {
    // 넣을 칸이 없는 번호예요. 빼고 읽어서 주민번호가 따로 있으면 그것을 써요
    const cut = splitCustomer(corp.reduce((left, number) => left.split(number).join(''), plain));
    if (cut.values.rrn !== undefined || cut.values.agent_rrn !== undefined) read = cut;
    for (const key of ['rrn', 'agent_rrn']) if (ofCorp(read.values[key])) delete read.values[key];
    lost.push(...corp.map(number => `법인번호 ${number}`));
    missing.add('법인번호');
  }
  let { values, rest } = read;
  rest = rest.map(line => line.replace(/고객 (?=법인)/g, ''));
  const told = () => ['agent', 'agent_phone', 'agent_rrn'].some(key => values[key] !== undefined);
  const drop = key => {
    const value = values[key];
    delete values[key];
    return value;
  };

  // 대리인 이름 아래에 적힌 번호여도 어린 사람의 것이면 손님 것이고, 법인이면 사람의 것이 아닌 번호가 법인번호예요(11 ~ 22로 시작해요)
  const human = rrn => !/^(?:1[1-9]|2[0-2])/.test(rrn) || (rrnOk(rrn) && new RegExp(`주민[^\\d\\n]{0,10}\\n?\\s{0,9}${bare(rrn).slice(0, 6)}[\\s-]{0,9}${bare(rrn).slice(6)}`).test(plain));
  if (values.rrn === undefined && values.agent_rrn !== undefined && (kind === '법인' ? !human(values.agent_rrn) : young(values.agent_rrn, today))) values.rrn = drop('agent_rrn');

  // 부모와 아이를 같이 적은 글: 어른의 주민번호 곁은 대리인, 어린 주민번호 곁은 손님이에요
  if (kind === '미성년자') {
    const more = splitCustomer(rest.map(line => line.replace(/^(?:자녀?|아이|학생|아들|딸|미성년자?)\s{0,9}[:=]\s{0,9}/, '')).join('\n'));
    const kid = young(more.values.rrn, today);
    const old = grown(values.rrn, today);
    let add = null;
    if (!told() && kid && (old || (values.agent_rel !== undefined && values.rrn === undefined))) {
      values = rename(values, TO_AGENT);
      add = more.values;
    } else if (values.agent === undefined && values.agent_rrn === undefined && !old && grown(more.values.rrn, today)) add = rename(more.values, TO_AGENT);
    else if (kid && values.rrn === undefined && (!told() || values.name === undefined)) {
      if (!told()) lost.push([drop('name'), drop('phone')].filter(Boolean).map(v => phoneShape(v) || v).join(' '));
      add = more.values;
    }
    if (add) {
      rest = more.rest;
      for (const [key, value] of Object.entries(add)) {
        if (values[key] === undefined) values[key] = value;
        else if (flat(key, values[key]) !== flat(key, value)) lost.push(`${custNames(kind)[key]} ${value}`);
      }
    }
  }

  // 대리인 칸에 붙인 글은 손님 것이라는 근거가 없으면 대리인 것이에요. 미성년자의 부모는 어느 칸에 붙여도요
  const same = agrees('name', values, now) || (values.name === undefined && ['rrn', 'phone'].some(key => agrees(key, values, now)));
  const box = at.startsWith('agent');
  // 대리인의 전화 · 주민번호만 알아본 글: 어른의 주민번호 바로 앞의 이름과, 대리인 칸에 붙인 이름 하나는 대리인의 이름이에요
  const nameless = kind === '미성년자' && values.name !== undefined && values.agent === undefined && ((box && values.rrn === undefined && values.phone === undefined && values.agent_rrn === undefined)
    || [values.rrn, values.agent_rrn].some(rrn => grown(rrn, today) && new RegExp(`${quote(values.name)}[^가-힣\\d]{0,9}${bare(rrn).slice(0, 6)}`).test(plain)));
  if (kind !== '개인' && (!told() || nameless) && !same) {
    const old = grown(values.rrn, today);
    const own = corp.length || ['serial', 'usim'].some(key => values[key] !== undefined) || new RegExp(`${OWN}(?:[:=\\])】>\\t]${values.name ? `|${quote(values.name)}` : ''})`).test(plain);
    if ((box && old) || (!own && (nameless || (box && values.rrn === undefined) || (kind === '미성년자' && old) || agrees('agent', rename(values, TO_AGENT), now)))) {
      values = rename(values, TO_AGENT);
      if (!box && old) note = '어른의 주민번호라 대리인 칸에 넣었어요';
    }
  }
  // 개인이면 '가상상사 대표 김가상'도 본인이에요
  if (kind === '개인' && told() && !corp.length && ['name', 'rrn', 'phone', 'agent_rel'].every(key => values[key] === undefined) && /대표/.test(plain) && !/대리인|보호자|부모|친권|법대/.test(plain)) {
    values = rename(values, { agent: 'name', agent_rrn: 'rrn', agent_phone: 'phone' });
  }
  // 법인번호 칸에 사람의 주민번호가 들어가면 안 돼요
  if (kind === '법인' && values.rrn !== undefined && !ofCorp(values.rrn) && human(values.rrn)) {
    lost.push(`주민번호 ${drop('rrn')}`);
    missing.add('주민번호');
  }
  // 전화번호를 계좌로 쓰는 은행이 있어요(기업은행 010-…)
  if (BANK_KEYS.includes(at) && values.phone !== undefined && ['account', 'rrn', 'addr'].every(key => values[key] === undefined) && !/연락처|전화|휴대폰|핸드폰/.test(plain)) {
    const bank = values.bank || rest.map(bankOf).find(Boolean);
    if (bank) {
      Object.assign(values, { bank, account: phoneShape(drop('phone')) });
      rest = rest.filter(line => bankOf(line) !== bank);
      if (values.name !== undefined && values.holder === undefined) values.holder = drop('name');
    }
  }
  // 택배를 받는 사람은 손님이 아닐 수 있어요
  const taker = values.name !== undefined && new RegExp(`(?:받는\\s?(?:분|사람)|수령[인자])(?:\\s?(?:성함|성명|이름))?\\s{0,9}[:=]?\\s{0,9}${quote(values.name)}`).test(plain);
  if (taker && !agrees('name', values, now) && (at === 'addr' || bare(now.name))) {
    lost.push(`받는 사람 ${drop('name')}`);
    if (values.phone !== undefined) lost.push(`전화 ${phoneShape(drop('phone'))}`);
  }
  for (const key of Object.keys(values)) values[key] = (key.endsWith('phone') && phoneShape(values[key])) || cleanField(key, values[key]);
  return { values, lost, rest, missing, note };
}

/**
 * 접수의 at 칸에 붙인 손님 글 → {puts: [[칸, 값]…], lines: 알림 줄들}. 두 가지 넘는 정보가 아니면 null이에요(그 칸에 그대로 붙어요).
 * now는 지금 적힌 값들(구분 kind까지)과 오늘(today), room(칸)은 그 칸에 들어가는 글자 수(지금 없거나 잠긴 칸이면 0), over는 at 칸의 글을
 * 통째로 골라 덮어 붙였는지예요. 적힌 손님과 다른 사람의 글이면 하나도 안 넣어요.
 */
export function customerPlan(text, at, now, room, over = false) {
  const { values, lost, rest, missing, note } = readCustomer(text, at, now);
  if (Object.keys(values).length + lost.length < 2) return null;
  const names = custNames(now.kind);
  const list = keys => keys.map(key => names[key]).join(' · ');
  // 덮어 붙인 칸은 빈 칸이에요. 남은 칸에 다른 사람의 것이 있으면 섞이니까 그대로 견줘요
  const left = keys => keys.some(key => key !== at && room(key) && bare(now[key]) && !agrees(key, values, now));
  const seen = over && values[at] !== undefined ? { ...now, [at]: '' } : now;
  const other = stranger(values, seen) || (seen !== now && at === 'name' && differs('name', values, now) && left(['phone', 'rrn', 'addr', ...AGENT_KEYS, ...BANK_KEYS]) ? 'name' : '');
  if (other) {
    const lines = [`적힌 손님과 ${names[other]}${josa(names[other], '이', '가')} 달라요. 새 손님이면 칸을 비우고 다시 붙여 주세요`];
    if (room('agent') && !AGENT_KEYS.some(key => values[key] !== undefined)) lines.push('대리인의 글이면 대리인 칸에 붙여 주세요');
    return { puts: [], lines };
  }

  const shut = [];
  const why = [];
  for (const [keys, all] of [[AGENT_KEYS, '대리인을'], [BANK_KEYS, '계좌를']]) {
    const off = keys.filter(key => room(key) && differs(key, values, left(keys) ? now : seen));
    if (!off.length) continue;
    shut.push(...keys);
    why.push(`${list(off)}${josa(list(off), '이', '가')} 적힌 것과 달라서 ${all} 넣지 않았어요. ${list(off)} 칸을 비우고 다시 붙여 주세요`);
  }
  const [puts, kept] = [[], []];
  for (const key of Object.keys(names).filter(k => values[k] !== undefined)) {
    if (!room(key) && AGENT_KEYS.includes(key)) missing.add('대리인');
    if (shut.includes(key) && agrees(key, values, now)) continue;
    if (!shut.includes(key) && room(key) && bare(seen[key])) kept.push(key);
    else if (shut.includes(key) || values[key].length > room(key)) lost.push(`${names[key]} ${values[key]}`);
    else puts.push([key, values[key]]);
  }
  const put = list(puts.map(([key]) => key));
  const no = [...lost, ...rest].join(', ');
  const none = [...missing].join(' · ');
  return {
    puts,
    lines: [
      put && `${put}${josa(put, '을', '를')} ${puts.length > 1 ? '나눠 ' : ''}넣었어요`,
      puts.length && note,
      now.kind === '미성년자' && puts.some(([key, value]) => key === 'rrn' && grown(value, now.today)) && '주민번호로 보면 어른이에요. 구분을 확인해 주세요',
      ...why,
      kept.length && `${list(kept)}${josa(list(kept), '은', '는')} 이미 적혀 있어서 그대로 뒀어요`,
      no && `이 글은 못 넣었어요: ${no.length > LOST_LONG ? `${no.slice(0, LOST_LONG)}…` : no}`,
      none && `구분이 ${now.kind}${josa(now.kind, '이라', '라')} ${none} 칸이 없어요. 구분을 바꾸고 다시 붙여 주세요`,
    ].filter(Boolean),
  };
}

/** [되돌리기]: puts(넣은 [칸, 값]들) 가운데 그 뒤에 고치지 않은 칸만 비워요 → {keys: 비울 칸, line: 알림}. old는 덮어 붙인 칸의 앞 글이에요(비우지 않고 돌려놔요). */
export function customerUndo(puts, now, old = {}) {
  const keys = puts.filter(([key, value]) => now[key] === value).map(([key]) => key);
  const fixed = puts.filter(([key]) => !keys.includes(key)).map(([key]) => custNames(now.kind)[key]).join(' · ');
  return {
    keys,
    line: [keys.length ? (keys.some(key => old[key]) ? '넣기 전으로 되돌렸어요' : '넣은 칸을 비웠어요') : '', fixed && `${fixed}${josa(fixed, '은', '는')} 그 뒤에 고쳐서 그대로 뒀어요`].filter(Boolean).join('. '),
  };
}
