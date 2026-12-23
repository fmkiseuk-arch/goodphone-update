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
const AGENT_KEYS = ['agent', 'agent_rrn', 'agent_phone', 'agent_rel'];
const BANK_KEYS = ['account', 'bank', 'holder'];
/** 못 넣은 글은 이만큼 보여요. */
const LOST_LONG = 300;

const bare = value => String(value || '').replace(/[\s-]/g, '');
/** 만 19세가 안 된 사람의 주민번호인지(없거나 못 읽는 번호면 아니에요). */
const young = (rrn, today) => minorAsAdult({ kind: '개인', rrn }, today);
/** 적힌 것과 붙인 것이 다른 사람(계좌) 것이면 그 칸, 아니면 null. 둘 다 있는 첫 칸만 견줘요. */
function clash(keys, values, now) {
  const key = keys.find(k => values[k] !== undefined && bare(now[k]));
  return key && bare(values[key]) !== bare(now[key]) ? key : null;
}

/**
 * 접수의 at 칸에 붙인 손님 글 → {puts: [[칸, 값]…], lines: 알림 줄들}. 두 가지 넘는 정보가 아니면 null이에요(그 칸에 그대로 붙어요).
 * now는 지금 적힌 값들(구분 kind까지)과 오늘(today), room(칸)은 그 칸에 들어가는 글자 수(지금 없거나 잠긴 칸이면 0)예요.
 */
export function customerPlan(text, at, now, room) {
  const { values, rest } = splitCustomer(text);
  if (Object.keys(values).length < 2) return null;
  for (const key of Object.keys(values)) values[key] = (key.endsWith('phone') && phoneShape(values[key])) || cleanField(key, values[key]);
  // 대리인 이름 아래에 적힌 주민번호여도 어린 사람의 것이면 손님 것이에요
  if (values.rrn === undefined && young(values.agent_rrn, now.today)) {
    values.rrn = values.agent_rrn;
    delete values.agent_rrn;
  }
  // 미성년자의 부모처럼 대리인 칸에 붙인 다른 사람의 글은 대리인 것이에요. 손님을 아직 안 적었어도 어른이면 미성년자가 아니에요
  const grown = now.kind === '미성년자' && rrnOk(values.rrn) && !young(values.rrn, now.today);
  if (at.startsWith('agent') && !AGENT_KEYS.some(k => values[k]) && (grown || clash(Object.keys(TO_AGENT), values, now))) {
    for (const [mine, his] of Object.entries(TO_AGENT)) {
      if (values[mine] !== undefined) values[his] = values[mine];
      delete values[mine];
    }
  }
  const names = custNames(now.kind);
  const shut = [AGENT_KEYS, BANK_KEYS].flatMap(keys => (clash(keys, values, now) ? keys : []));
  // 주민번호와 법인번호는 같은 칸이에요. 글의 이름표가 지금 구분과 다르면 넣지 않아요
  const said = /법인\s?(?:등록)?\s?번호/.test(text) ? '법인번호' : /주민/.test(text) && !values.agent_rrn ? '주민번호' : names.rrn;
  const [puts, kept, lost, missing] = [[], [], [], new Set()];
  for (const [key, label] of Object.entries(names)) {
    const value = values[key];
    if (value === undefined) continue;
    const odd = key === 'rrn' && said !== label;
    if (odd) missing.add(said);
    else if (!room(key) && AGENT_KEYS.includes(key)) missing.add('대리인');
    if (!odd && room(key) && bare(now[key])) kept.push(label);
    else if (odd || shut.includes(key) || value.length > room(key)) lost.push(`${odd ? said : label} ${value}`);
    else puts.push([key, value]);
  }
  const list = labels => labels.join(' · ');
  const put = list(puts.map(([key]) => names[key]));
  const other = puts.length && clash(Object.keys(TO_AGENT), values, now);
  const left = [...lost, ...rest].join(', ');
  const none = list([...missing]);
  return {
    puts,
    lines: [
      put && `${put}${josa(put, '을', '를')} ${puts.length > 1 ? '나눠 ' : ''}넣었어요`,
      other && `${names[other]}${josa(names[other], '이', '가')} 적힌 것과 달라요. 다른 손님의 글이면 [되돌리기]를 눌러 주세요`,
      kept.length && `${list(kept)}${josa(list(kept), '은', '는')} 이미 적혀 있어서 그대로 뒀어요`,
      left && `이 글은 못 넣었어요: ${left.length > LOST_LONG ? `${left.slice(0, LOST_LONG)}…` : left}`,
      none && `구분이 ${now.kind}${josa(now.kind, '이라', '라')} ${none} 칸이 없어요. 구분을 바꾸고 다시 붙여 주세요`,
    ].filter(Boolean),
  };
}

/** [되돌리기]: puts(넣은 [칸, 값]들) 가운데 그 뒤에 고치지 않은 칸만 비워요 → {keys: 비울 칸, line: 알림}. */
export function customerUndo(puts, now) {
  const keys = puts.filter(([key, value]) => now[key] === value).map(([key]) => key);
  const fixed = puts.filter(([key]) => !keys.includes(key)).map(([key]) => custNames(now.kind)[key]).join(' · ');
  return {
    keys,
    line: [keys.length ? '넣은 칸을 비웠어요' : '', fixed && `${fixed}${josa(fixed, '은', '는')} 그 뒤에 고쳐서 그대로 뒀어요`].filter(Boolean).join('. '),
  };
}
