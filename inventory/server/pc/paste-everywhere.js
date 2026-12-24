// PC 어디서나 붙이기 · 찍기(설계 4-2 ~ 4-4)의 셈. 화면도 서버도 부르지 않아요: 글쇠와 붙이기를 듣는 것은 app.js예요.
import { FAST_MS, HAND_MS, REST_MS, cutShots, endKey, keyMeter, readLong, seamOf, shotEnded } from './intake-list.js';
import { SERIAL_WORD, inSerial, joinIds, serialCols, shortName } from './customer-split.js';
import { numbersIn, placeNamed, readStock, scan, splitCustomer, tidy, unHangul } from './paste-read.js';

// ───────── 찍개 알아보기 ─────────

/** 50ms 안에 이만큼 이어 친 글쇠는 사람 손이 아니에요: 여기서부터 붙잡아서 단추 · 바로 가기로 안 가게 해요. */
const SURE_KEYS = 3;
/** 찍은 것인지 아직 모르는 느린 일곱 자리를, 글 칸 밖에서 이만큼 남겨 둬요. */
const HALF_MS = 10_000;
const SIGNS = { Space: ' ', Minus: '-', Period: '.', Slash: '/', BracketRight: ']', NumpadSubtract: '-', NumpadDecimal: '.', NumpadDivide: '/', NumpadAdd: '+' };
const SHIFTED = { Digit4: '$', Digit5: '%', Digit8: '*', Equal: '+' };

/** 찍개가 친 글이 무엇인지(scan). 한글 자판에서 친 번호도 글쇠의 영어 글자로 봐요. */
const kindOf = text => scan(text) || scan(unHangul(text));
/** 이렇게 긴 숫자 바코드는 유심 번호 · EID(89), 상품 바코드와 날짜를 같이 적은 것(01), 택배(99)뿐이에요. 나머지는 둘이 붙은 글이에요. */
const twoDigits = text => /^\d{17,}$/.test(text) && !/^(?:89|01|99)/.test(text);
/** 우리가 찍는 상품 바코드(한국 · 애플 · 샤오미)와 IMEI의 앞자리. 송장도 열에 하나는 검사 숫자가 맞아요. */
const ODD_FRONT = /^(?!0?(?:880|019|088[58]|69|19|88[58])|(?:35|86|01|49|99)\d{13}$)\d{12,}$/;
/**
 * 통째로 한 번 찍은 글인지: 2 아는 바코드(번호 · 상품 바코드 · IMEI) · 1.5 앞자리가 낯선 상품 바코드와 IMEI · 1 숫자뿐이라 모르는 것 · 0 아니에요. 숫자만 든 것도 하나로 봐요: 긴
 * 바코드의 뒤 7자리만 떼면 갤럭시 번호처럼 보여요. front를 주면, 저절로 먼저 넣은 그 글의 나머지일 수 있는지예요(아니면 -1).
 */
export function wholeScan(text, front = '') {
  if (front) return tornScan(front, text) ? Number(/^\d+$/.test(front + text)) : -1;
  const got = kindOf(text);
  if (got) return got.why === 'long' ? Number(!twoDigits(text)) : ODD_FRONT.test(text) ? 1.5 : 2;
  return /^\d+$/.test(text) && !twoDigits(text) ? 1 : 0;
}

/** 끝 글쇠가 안 온 찍기를 처음 살펴보는 때이자 가장 짧은 기다림이에요. */
export const LOOK_MS = 120;
/** 더 긴 바코드의 앞부분일 수 있는 글: 상품 바코드(880 · 019 · 088[58] · 69, 앞의 0이 빠지기도 해요) · IMEI · 유심 번호의 앞 일곱 자리 · 상품 바코드처럼 보이는 IMEI의 앞 열두세 자리 · 애플 'S' + 아홉 자 · 갤럭시 원문의 앞. */
const FRONT = /^(?:(?:35|86|01|49|99)\d{10,11}|(?=\d{7}$)(?:0?880|0?19|0?88[58]|69|35|86|01|49|99|89)\d+|S.{9}|SM[A-Z]\d.*)$/;
/**
 * 끝 글쇠가 안 온 글을 얼마나 조용할 때 넣을지(ms). 끝의 검사 글자까지 온 갤럭시 원문은 잘린 것일 수 없어서 짧게, 나머지는 0.4초, 숫자 일곱
 * 자리는 0.6초예요. 더 긴 바코드의 앞부분일 수 있는 글은 한 번 찍은 것이 갈라질 수 있는 1초까지 기다려요: 먼저 넣으면 틀린 번호예요. 끝 글쇠를
 * 보내는 찍개였으면 안 온 것이 멈칫한 것이에요. again: 바로 앞에도 끝 글쇠 없이 찍은 것이 있어요(다른 찍개로 바꿨어요). joined: 멈칫해서 갈라진
 * 조각들을 이은 글이에요: 남의 조각끼리 붙어도 번호처럼 보일 수 있어서, 더 이어지는지 끝까지 기다려요.
 */
export function restFor(text, pace, again = false, joined = false) {
  if ((endKey.sends && !again) || joined) return seamOf(pace);
  const got = kindOf(text) || {};
  // 앞뒤의 별표(Code 39)까지 온 것도 다 온 글이에요. 검사 글자가 빈칸이라 안 보이는 원문은 아직 안 온 것일 수도 있어요
  if ((got.brand === 'samsung' && /[A-Z]\d{7}\S$/i.test(got.raw || '')) || /\*.+\*$/.test(text)) return Math.min(REST_MS, Math.max(LOOK_MS, pace * 4));
  const bare = unHangul(text).toUpperCase().replace(/^\][A-Z]\d/, '');
  if (FRONT.test(bare) || wholeScan(text) <= 1) return seamOf(pace);
  return /^\d{7}$/.test(bare) ? 600 : 400;
}

/**
 * 끝 글쇠 없이 저절로 넣은 글(front) 바로 뒤에 이어 온 글자들(more)을 보고, 앞의 것이 긴 바코드의 앞부분이었는지 봐요: 송장처럼 앞자리로는 모르는 긴
 * 숫자의 앞 일곱 자리, 옛 아이폰 열두 자의 앞 열 자(S가 붙었으면 열한 자)예요. 이어 온 것도 번호가 될 만큼 길면 따로 찍은 것으로 봐요.
 */
export const tornScan = (front, more) => (/^\d{7}$/.test(front) ? /^\d{1,6}$/ : /^S?[A-Z0-9]{10}$/i.test(front) ? /^[A-Z0-9]{1,6}$/i : /^$/).test(more) && more !== '';
export const TORN = '덜 읽혔어요. 다시 찍어 주세요';
/**
 * 저절로 넣은 글(front) 뒤에 1초 안씩 이어 온 조각들(rest)에서, 앞의 몇이 front의 나머지인지(0이면 따로 찍은 것이에요). 다음 것까지 온 뒤에 봐요:
 * 오자마자 보면, 막 찍고 있는 다음 바코드의 앞 여섯 자가 나머지처럼 보여요.
 */
export function tornBy(front, rest) {
  if (rest.length < 2) return Number(tornScan(front, rest[0] || ''));
  const text = (i, j) => rest.slice(i, j + 1).join('');
  const parts = [{ n: front.length, cost: 0.2 }, ...rest.map(t => ({ n: t.length }))];
  return cutShots(parts, (i, j) => (i ? wholeScan(text(i - 1, j - 1)) : wholeScan(text(0, j - 1), front)))[0][1];
}
/** 끝 글쇠 없이 이어 찍은 둘을 못 나눈 글인지. 유심 번호 · 상품 바코드와 날짜(89 · 01 · 99)는 하나가 이만큼 길고, 갤럭시 원문은 열여섯 자예요.
 * 빈칸은 원문의 검사 글자일 때만이에요: 띄어 쓴 줄은 한 줄로 읽어요. */
export const gluedScan = text => /^(?!(?:89|01|99)\d+$|01\d{14}|HTTP|SM.{15,16}$)(?:[A-Z0-9/.$+%-]|(?<=[A-Z]\d{7}) ){17,}$/i.test(unHangul(String(text)).trim()) && wholeScan(text) < 2;
export const GLUED = '둘이 붙어서 못 읽었어요. 둘 다 다시 찍어 주세요';

/** 이번 글(meter) 바로 앞에도 끝 글쇠 없이 통째로 찍은 것이 있는지. */
export const again = (meter, whole) => meter.left(whole).some(([from, to, rest]) => !rest && to - from > 6);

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
 * 들어간 칸들, before = 바로 앞에 끝 글쇠 없이 찍은 것들 {text, cells}이에요. 사람이 친 글쇠는 답이 늘 비어 있어요. up(글쇠)은 막은 글쇠를 뗄 때도 막을지예요(Space는 뗄 때 단추를 눌러요).
 * cell은 번호를 적으면 안 되는 칸(입고가 · 사유)에 커서가 있을 때 그 글쇠를 누르기 전의 칸이에요: 사람이 친 금액일 수 있어서 글자는 못 막고,
 * 찍기로 끝나면 되돌리라고 돌려줘요(free: 숫자를 적는 칸이 아니에요). own은 스스로 듣는 글 칸에 커서가 있는지예요: 다른 데서 시작된 찍기(running)만 넘겨요.
 */
export function scanSpotter() {
  const meter = keyMeter();
  const stopped = new Set();
  let text = '';
  let cells = [];
  let last = -Infinity;
  let quick = 0;
  let heard = -Infinity;
  const reset = () => {
    meter.reset();
    text = '';
    cells = [];
    quick = 0;
  };
  const whole = (at, end, front) => wholeScan(text.slice(at, end), front);
  const keyOf = ev => (ev.key === 'Process' ? ev.code : ev.key);
  const isMod = ev => ['Shift', 'CapsLock', 'Control'].includes(ev.key);
  /**
   * 찍기 끝에 덤으로 온 글쇠인지(둘째 Enter · Tab · Ctrl+J 같은 안 보이는 글쇠). 다음 번호의 글자가 이미 왔으면 그 번호의 끝이에요. 한참 뒤의
   * Tab은 사람이 다음 칸으로 가는 것이라 Enter처럼 오래 막지 않아요.
   */
  const spare = ev => !text && ev.timeStamp >= endKey.from && !isMod(ev)
    && (ev.ctrlKey ? keyOf(ev) !== 'Enter' && ev.timeStamp - endKey.from < HAND_MS
      : ['Enter', 'Tab'].includes(keyOf(ev)) && ev.timeStamp < (keyOf(ev) === 'Tab' ? Math.min(endKey.till, endKey.from + REST_MS) : endKey.till));
  const part = (from, to) => ({ text: text.slice(from, to), cells: cells.slice(from, to).filter(Boolean) });
  const shot = (time, ok = () => true, end = false) => {
    const at = meter.fast(time, whole, end) ? meter.at(whole) : -1;
    if (at < 0 || !ok(at)) return null;
    // 칸에 들어간 것은 넣을 것이 아니라 되돌릴 것이라, 앞에 이어 찍은 것까지 한꺼번에 줘요
    if (cells[0]) return { ...part(at), cells: cells.slice(meter.head(at)).filter(Boolean) };
    const before = meter.left(whole).filter(([, , rest]) => !rest).map(([from, to]) => part(from, to));
    return { ...part(at), ...(before.length ? { before } : {}) };
  };

  function finish(time) {
    // 금액 · 손님 값 칸의 일곱 자리는 사람이 빨리 친 것일 수 있어서, 느린 찍개로 안 봐요
    const got = shot(time, undefined, !cells[0] || cells[0].free);
    const cut = !cells[0] && quick >= SURE_KEYS && time - last < FAST_MS;
    if (got || cut) shotEnded(last, time, meter.pace());
    reset();
    return got || cut ? { stop: true, ...got } : {};
  }

  function judge(ev, cell, own) {
    const time = ev.timeStamp;
    if (isMod(ev)) return {};
    if (spare(ev)) return { stop: true };
    const plain = !ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.repeat;
    if (plain && ['Enter', 'Tab'].includes(keyOf(ev))) return finish(time);
    // 찍는 가운데 섞여 오는 안 보이는 글자(GS · ETX)는 Ctrl+글쇠예요: 글에 안 넣고, 브라우저의 바로 가기로도 안 보내요
    if (ev.ctrlKey && !ev.altKey && !ev.metaKey && keyOf(ev) !== 'Enter' && meter.going(time)) return { stop: true };
    const char = plain ? keyChar(ev) : '';
    // 한두 글자 치고 쉰 뒤의 빈칸은 찍은 글에 이어진 것이 아니라 사람이 단추를 누른 것이에요
    const on = meter.seam(time) && Boolean(cell) === Boolean(cells[0]) && (char !== ' ' || text.length > 2);
    // 느린 찍개의 일곱 자리는 하나 더 와야 찍은 것인 줄 알아요. 그때 같이 넘기게 남겨 둬요
    const kept = char && !cell && !cells[0] && meter.halfSure() && time - last < HALF_MS;
    if (time - last > REST_MS && !on && !kept) reset();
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
    // 한글 한 글자는 영어 글자 여럿이에요
    for (const _ of char) cells.push(inCell ? cell : null);
    last = time;
    heard = performance.now();
    return !inCell && (own || cell || more || quick >= SURE_KEYS) ? { stop: true } : {};
  }

  /** 끝 글쇠가 안 온 글을 얼마나 더 기다릴지(ms). 치던 글이 없으면 null이에요. quiet: 다음 글쇠가 이미 와서 아는, 그동안 조용했던 시간이에요. */
  const rest = (quiet = 0) => {
    if (!text) return null;
    const got = shot(last) || { text };
    return restFor(got.text, meter.pace(), again(meter, whole), meter.joined(whole)) - Math.max(performance.now() - heard, quiet);
  };
  return {
    rest,
    pace: () => meter.pace(),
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
      // Tab 뒤에 Enter를 또 치는 찍개가 있어요
      if (ev.key === 'Tab') return;
      endKey.till = -1;
      endKey.from = Infinity;
    },
    /** 이 글쇠가 찍기에 바로 이어지는지(끝에 덤으로 오는 Enter까지). 그사이 커서가 글 칸으로 옮겨졌어도 같은 찍기예요. */
    running: ev => (text !== '' && ev.timeStamp - last < FAST_MS) || spare(ev),
    /** 아직 치는 중일 수 있는지. */
    busy: () => text !== '' && performance.now() - heard <= REST_MS,
    /**
     * 끝 글쇠가 안 온 찍기 {text, cells}를 꺼내요(없으면 null). 칸 안의 글은 통째로 번호일 때만이에요: 글을 대신 쳐 주는 프로그램도 있어요. 글자와
     * 숫자가 섞인 한 덩어리면 다른 바코드일 수 있어서, 되돌리지는 말고 칸을 봐 달라고 하게 keep을 붙여 줘요.
     */
    late(quiet = 0) {
      if (rest(quiet) > 0) return null;
      let got = shot(last, at => !cells[0] || whole(at));
      if (!got && cells[0]) {
        const odd = shot(last);
        if (odd && /^(?=.*\d)(?=.*[A-Z])\S{7,}$/i.test(odd.text)) got = { ...odd, keep: true };
      }
      if (got) {
        shotEnded(last, null);
        reset();
      }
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
    say: notSerial(plain) || (gluedScan(plain) ? GLUED : '번호를 못 읽었어요. 일련번호 바코드를 찍어 주세요'),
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
/** 이름표까지 붙은 주민번호. 번호만 지우면 다음에 오는 폰의 번호가 '주민번호'의 값이 돼요. */
const ID_NAMED = new RegExp(`(?:주민\\s?(?:등록)?\\s?(?:번호)?[^\\S\\n]?[:=]?[^\\S\\n]?)?${ID_SHAPE.source}`, 'g');
/** 손님 글의 생일. */
const DATES = /(?<![\d-])(?:19|20)?\d\d(?:[^\S\n]?(?:0[1-9]|1[0-2])[^\S\n]?(?:0[1-9]|[12]\d|3[01])|[^\S\n]?[.\-/년][^\S\n]?(?:0?[1-9]|1[0-2])[^\S\n]?[.\-/월][^\S\n]?(?:0?[1-9]|[12]\d|3[01])(?:[^\S\n]?일)?)(?![\d-])/g;
/**
 * 앞자리 없이 뒷자리만 적은 주민번호: '주민번호 뒤 1234567'(첫 묶음이 있어요) · '뒷번호 1234567' · '뒤 1234567'(둘째 묶음이 있어요). '일련번호 · IMEI ·
 * 전화 뒷자리'는 아니에요.
 */
const TAIL = /(?:(주민[^\d\n]{0,8})[뒤뒷]|(?<!(?:번호|일련|시리얼|IMEI|전화|폰|단말기?|기기|유심|카드|계좌|바코드)[^\d\n]{0,3})(?:뒷\s?(?:번호|자리)|(뒤|끝\s?(?:번호|자리)|나머지)))[^\d\n]{0,8}(?:7\s?자리[^\d\n]{0,4})?([1-8]\d{6})(?!\d)/gi;
/** 일련번호가 아니라고 적은 일곱 자리(전화 1234567 · 송장번호: 1234567). */
const OTHER_NO = /(?:전화|연락처|팩스|송장|운송장|계좌|금액|가격|단가|[입출]고가|합계|총액|입금|잔금|(?:주민 ?(?:등록)? ?번호 ?)?뒷자리|(?:등기|택배|주문|접수|예약|인증|고객|회원|관리|사업자)번호)(?:번호)?[은는이가]?(?: ?[:=]? ?|(?<=번호)\t)\d{7}(?!\d)/g;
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
const asIds = (plain, now) => plain.replace(/(?<![\d.-])(19|20)?(\d\d)(?:([.\-/]?)(0[1-9]|1[0-2])\3(0[1-9]|[12]\d|3[01])(?![\d-])|년\s?(0?[1-9]|1[0-2])월\s?(0?[1-9]|[12]\d|3[01])일)/g, (day, century, yy, gap, mm, dd, month, date) => {
  const ago = (now.getFullYear() - yy) % 100;
  return century === '19' || (ago > 3 && ago < 96) ? `${yy}${(mm || month).padStart(2, '0')}${(dd || date).padStart(2, '0')}-1000000` : day;
});

/** 이 글에서 모델 이름과 같이 적힌 번호들. */
const withModel = line => new Set(readStock(line).rows.filter(r => r.name).map(r => r.number));
/** 이 글에 number가 폰의 번호라고 적혀 있는지: 일련번호라는 말이나 모델 이름이 있어요. */
const told = (line, number) => SERIAL_WORD.test(line) || withModel(line).has(number);

/**
 * 손님 글의 i째 줄에 적힌 숫자가 폰의 번호인지: 그 줄에(번호만 적힌 줄이면 바로 위의 글에) 그렇게 적혀 있거나, 시트의 그 칸 머리(heads)가
 * 일련번호예요.
 */
function ofPhone(lines, i, number, heads) {
  if ((heads.size && heads.has(lines[i].split('\t').findIndex(cell => numbersIn(cell).includes(number)))) || told(lines[i], number)) return true;
  const wordy = line => /[A-Za-z가-힣]/.test(line);
  const above = wordy(lines[i]) ? '' : lines.slice(0, i).reverse().find(wordy) || '';
  return above !== '' && !numbersIn(above).some(isSerial) && told(`${above} ${number}`, number);
}

/** 거래처 사람을 부르는 말(김실장). */
const TITLE = /(?:[실사부차과팀점소]장|대리|주임|매니저)$/;
/**
 * 뒷자리(TAIL로 찾은 것) 바로 곁에 사람의 이름이 있는지(splitCustomer는 주민번호 곁의 이름을 알아봐요). 신림동 · 이관건 · 진열처럼 이름을 닮은 말이
 * 재고 글에 많아서, 그런 꼴은 '님 · 고객 · 이름'이라고도 적혀 있을 때만이에요.
 */
function byName(line, { 0: all, 3: number, index }) {
  const end = index + all.length;
  const near = `${line.slice(Math.max(0, index - 30), index)} 900101-${number}${line.slice(end, end + 30)}`;
  const { name = '' } = splitCustomer(near).values;
  if (!name || TITLE.test(name)) return false;
  const [before, after = ''] = near.split(name);
  return (name.length > 2 && !/[동구건분품용만판형발장중무함군]$/.test(name)) || /(?:고객|손님|이름|성[함명]|가입자|명의)[^\n]{0,4}$/.test(before) || /^ ?(?:님|씨|고객|손님)/.test(after);
}
/** 주민번호의 뒷자리만 적은 줄인지. 그냥 '뒤'라고 했거나 폰의 번호라고도 적혀 있으면, 바로 곁에 사람의 이름이 있을 때만이에요. */
function hasTail(line) {
  const tails = [...line.matchAll(TAIL)];
  if (!tails.length) return false;
  const phones = SERIAL_WORD.test(line) ? null : withModel(line);
  return tails.some(m => m[1] || (!m[2] && phones && !phones.has(m[3])) || byName(line, m));
}

/** 읽개(readStock)가 곁의 이름과 같이 지우는 꼴의 지어낸 주민번호. */
const SOME_RRN = '900101-1000000';

/** 손님의 숫자(주민번호 · 생일)를 지운 글. 줄과 칸의 수는 그대로예요. 주민번호의 자리에는 as를 넣어요. */
function hideIds(plain, as = '') {
  const now = new Date();
  const joined = joinIds(plain, now.getFullYear(), true);
  const cols = serialCols(joined);
  return joined.replace(ID_NAMED, (...m) => (rrnLike(m, now) && !inSerial(joined, m[4], m[6] + m[0].length, cols) ? as + m[0].replace(/[^\t]/g, '') || ' ' : m[0]))
    .replace(DATES, ' ').replace(TAIL, (all, named) => (named ? as : '') + all.replace(/[^\t]/g, '') || ' ');
}

/** 주민번호가 든 글인지. */
export function hasRrn(text) {
  const now = new Date();
  const plain = joinIds(tidy(text), now.getFullYear());
  const cols = serialCols(plain);
  return [...plain.matchAll(ID_SHAPE)].some(m => rrnLike(m, now) && !inSerial(plain, m[4], m.index + m[0].length, cols));
}

/**
 * 이름 · 전화 · 계좌뿐인 글이 거래처의 것인지: 폰이 적힌 줄(rows)에는 사람이 없고, 이름이 '김실장'처럼 거래처 사람을 부르는 말이거나, 이름은 없이
 * 파는 폰(모델이나 금액)과 전화 · 계좌만 적혀 있어요.
 */
function fromDealer(plain, rows, v) {
  const own = splitCustomer(rows.join('\n')).values;
  if (!rows.length || own.name || own.phone || own.account || v.agent || v.agent_phone) return false;
  if (v.name) return TITLE.test(v.name);
  return !/고객|손님|가입자|명의|환불|환급|페이백|캐시백/.test(plain) && (/\d만|\d,\d{3}/.test(rows.join('\n')) || readStock(plain).rows.some(r => r.name));
}

/**
 * 손님 글인지: 'sure'는 주민번호가 있거나 생일 · 주소가 다른 것과 같이 있어요. 'maybe'는 이름 · 전화 · 대리인 · 계좌 가운데 두 가지가 넘어요: 거래처
 * 사람이 제 것을 적은 글일 수도 있어요. 손님 글이 아니면 ''예요.
 */
export function guestKind(text) {
  const plain = tidy(text).slice(0, GUEST_LONG);
  if (hasRrn(plain)) return 'sure';
  // 번호만 한 줄에 하나씩이면 더 볼 것이 없어요: [번호 찾기]에 상자를 찍을 때마다 쌓인 번호를 다 다시 읽어요
  if (/^[\dA-Z]*(?:\n[\dA-Z]*)*$/i.test(plain) && !/\d{9}/.test(plain)) return '';
  const lines = plain.split('\n');
  if (lines.some(hasTail)) return 'sure';
  const rows = lines.filter(line => numbersIn(line).some(isSerial));
  const part = rows.length > FEW ? rows.join('\n') : plain;
  const born = asIds(part, new Date());
  const v = splitCustomer(born).values;
  if ([v.name, born !== part, v.phone, v.addr, v.agent || v.agent_phone, v.account || v.holder].filter(Boolean).length < 2) return '';
  if (born !== part || v.addr) return 'sure';
  return fromDealer(plain, rows, v) ? '' : 'maybe';
}
export const isGuest = text => guestKind(text) !== '';

/**
 * 찾을 번호들. 손님 글이면(guest) 일련번호가 확실한 것만이에요: 글자가 섞였거나, 폰의 번호라고 적혀 있어요. 그냥 일곱 자리는 주민번호 뒷자리일 수
 * 있어요. found는 이미 numbersIn으로 읽은 것이에요.
 */
export function numbersOf(text, guest = isGuest(text), found = null) {
  const plain = tidy(text);
  if (!guest) return found || numbersIn(plain);
  const lines = hideIds(plain).replace(OTHER_NO, ' ').split('\n');
  const heads = serialCols(lines.join('\n'));
  const digits = new Set(lines.flatMap((line, i) => numbersIn(line).filter(n => /^\d+$/.test(n) && ofPhone(lines, i, n, heads))));
  return numbersIn(lines.join('\n')).filter(n => isSerial(n) && (/[A-Z]/.test(n) || digits.has(n)));
}

/**
 * 글 칸 밖에 붙인 글 → ask: 일련번호가 확실한 것(서버에 있는지 물어요), all: 찾을 번호(글자가 섞인 옛 번호 같은 것도), left: 번호가 없는 줄
 * 수, guest: 손님 글이에요(번호가 없을 수도 있어요). 일련번호처럼 보이는 것이 없으면 폰의 글이 아니라서 null이에요.
 */
export function readPaste(text) {
  const found = numbersIn(tidy(text).replace(OTHER_NO, ' '));
  if (!found.some(isSerial)) return null;
  const guest = isGuest(text);
  // 숫자뿐인 모르는 글은 안 찾아요: 주소창에 남는 번호예요
  const all = numbersOf(text, guest, found).filter(n => isSerial(n) || /^(?=\d*[A-Z])[A-Z0-9]{4,20}$/.test(n));
  return { ask: all.filter(isSerial), all, left: leftLines(text, all).length, guest };
}

/** 손님의 이름 · 전화 앞에 적는 이름표. */
const GUEST_LABEL = '(?:(?:고객|손님|가입자|명의자|개통자|예약자|신청[자인]|예금주|보호자|(?:법정 ?)?대리인)(?:명|[^\\S\\n\\t]?(?:이름|성함|성명|연락처|전화번호|전화))?|이름|성함|성명|연락처|(?:전화|휴대폰|핸드폰)(?:번호)?|HP)';
const TEL = '0\\d{1,2}[-. )]{0,2}\\d{3,4}[-. ]?\\d{4}(?!\\d)';
const LEFT_TEL = new RegExp(TEL);
/** 이름표만 남은 자리: 바로 뒤나 옆 칸이 전화이거나, 쌍점 뒤가 비었어요. 시트의 머리줄은 옆 칸도 이름표라서 그대로예요. */
const LEFT_LABEL = new RegExp(`(?<![가-힣])${GUEST_LABEL}[^\\S\\n\\t]{0,3}(?::[^\\S\\n\\t]{0,3}(?=[,/\\n]|$)|[:=]?(?=[^\\S\\n]{0,3}${TEL}))`, 'gm');

/** 두 글자 이름을 닮은 색 · 상태 · 부품의 말. */
const STOCK_WORD = /^(?:하[늘양급부판]|유[광백]|양호|[도소]매|공[기급]|지문|홍채|강화|방[수전]|차감|한[대정]|우수|장비|주력|신제|채널)$|품$/;
/** 읽개가 이름으로 본 말이 재고 글의 말인가요(이관건 · 선물용 · 이상무). 앞 두 글자까지 이름 같으면(김태용 · 박새건) 사람이에요. */
function isMemo(name) {
  if (name.length < 3) return !shortName(name) || STOCK_WORD.test(name);
  if (!/[건분품용중]$/.test(name)) return /^(?:(?:이상|하자|기스|유심)무|(?:조립|기본|고급|보급|최신)형|[연진](?:핑크|블루|그린|퍼플|그레이)|(?:한정|강화)판|(?:지방|금일)발|.(?:[상전]무|[반국원회조]장))$/.test(name);
  const head = name.slice(0, -1);
  if (/[가다로시의]$/.test(head)) return /^(?:[임전]시|문의)$/.test(head); // 읽개는 조사 같은 글자로 끝나는 두 글자(김시)를 이름으로 안 봐요
  return isMemo(head) || splitCustomer(`${head} ${SOME_RRN}`).values.name !== head;
}
const CALLED = '(?: ?(?:고객님|손님|고객|님|씨))?(?: ?\\((?:모친?|부친?|엄마|아빠|어머니|아버지|대표|본인)\\))?';
const BEFORE_ID = new RegExp(`(?<![가-힣])([가-힣]{2,5})${CALLED}[^가-힣A-Za-z\\d\\n]{0,4}$`);
const AFTER_ID = new RegExp(`^[^가-힣A-Za-z\\d\\n]{0,4}([가-힣]{2,5})${CALLED}(?![가-힣])`);

/** 폰의 것을 적는 칸의 머리글과 손님의 것을 적는 칸의 머리글. */
const STOCK_HEAD = '(?:매장|지점|점포|거래처|입고처|매입처|공급처|업체|도매|색|컬러|모델|기종|품명|상품|제품|단말|용량|통신사|상태|등급)', GUEST_HEAD = '(?:고객|손님|가입|명의|개통자|예약자|신청|구매자|예금주|보호자|대리인|주민|생년|연락처|전화)';
const OF_STOCK = new RegExp(`^(?!.*${GUEST_HEAD}).*${STOCK_HEAD}`), STOCK_SAID = new RegExp(`${STOCK_HEAD}명?[^\\S\\n]?[:=]?[^\\S\\n]?$`), HEAD_WORD = new RegExp(`${STOCK_HEAD}|${GUEST_HEAD}|일련|시리얼|번호|이름|성[함명]|비고|메모`);
/** 시트의 머리줄이면 그 칸들, 아니면 null. */
function headsOf(line) {
  const cells = line.split('\t').map(cell => cell.trim());
  return cells.length > 1 && !cells.some(cell => cell.length > 12 || /\d{3}/.test(cell)) && cells.filter(cell => HEAD_WORD.test(cell)).length > 1 ? cells : null;
}

/**
 * 읽개가 못 알아보고 비고에 남기는 손님 · 대리인 · 예금주의 이름(김가상님 · 남궁가상 · 이준)과 그 이름표를 지워요 → [글, 지운 이름의 수]. 거래처 사람(김실장)과
 * 이름을 닮은 물건 말(정품 · 이관건)은 그대로예요. 매장 · 거래처 · 색상 칸의 말과, 손님이 따로 적힌 줄의 아는 매장 · 거래처(known)도 그대로예요(홍대 · 한솔은
 * 이름을 닮았어요). 칸의 수도 그대로예요.
 */
function hideNames(plain, known) {
  let count = 0, heads = [];
  const all = splitCustomer(plain).values;
  const isKnown = name => known.some(own => placeNamed(name, [own]));
  const text = plain.split('\n').map(line => {
    heads = headsOf(line) || heads;
    const at = line.indexOf(SOME_RRN);
    const own = at < 0 && line.search(LEFT_TEL) < 0 ? {} : splitCustomer(line).values;
    // 주민번호 바로 곁의 말은 따로 떼어 물어요. 줄에 다른 숫자가 많으면 읽개가 두 글자 이름을 이름으로 안 봐요
    const near = at < 0 ? [] : [line.slice(0, at).match(BEFORE_ID), line.slice(at + SOME_RRN.length).match(AFTER_ID)].map(m => m && [m[1], m[1].replace(/(?:고객님|손님|고객|님|씨)$/, '')].map(w => splitCustomer(`${w} ${SOME_RRN}`).values.name)).flat();
    const names = new Set([...[all, own].flatMap(v => [v.name, v.agent, v.holder]), ...near].filter(name => name && /^[가-힣]{2,5}$/.test(name) && line.includes(name) && !TITLE.test(name)));
    // 아는 매장 · 거래처의 이름이 아니거나 손님이라고 적은 사람들이에요. 이런 사람이 없으면 손님의 이름이 거래처와 같은 것일 수 있어요
    const guests = [...names].filter(name => !isKnown(name) || new RegExp(`${GUEST_LABEL}[^\\S\\n]{0,3}[:=]?[^\\S\\n]{0,3}${name}|${name} ?(?:(?:고객)?님|씨)`).test(line));
    const apart = guests.length > 0 || (at < 0 && names.size > 0 && numbersIn(line).some(isSerial));
    for (const name of names) {
      const shop = apart && !guests.includes(name);
      const told = new RegExp(`${GUEST_LABEL}[^\\S\\n]{0,3}[:=]?[^\\S\\n]{0,3}${name}|${name} ?(?:님|씨|고객|손님)`).test(line);
      if (!told && isMemo(name)) continue;
      const word = new RegExp(`(?<![가-힣])(?:${GUEST_LABEL}[^\\S\\n]{0,3}[:=]?[^\\S\\n]{0,3})?${name}${CALLED}(?![가-힣])`, 'g');
      line = line.replace(word, (was, i, whole) => {
        const head = heads[whole.slice(0, i).split('\t').length - 1];
        if (head ? OF_STOCK.test(head) : shop || STOCK_SAID.test(whole.slice(0, i))) return was;
        count += 1;
        return was.replace(/[^\t]/g, '');
      });
    }
    // 읽개는 주민번호가 있는 줄을 사람의 줄로 봐서 거기 적힌 통신사를 폰에 안 붙여요. 한글이 안 남았으면 알아볼 이름도 없어요
    return /[가-힣]/.test(line) ? line : line.split(SOME_RRN).join(' ');
  }).join('\n').replace(LEFT_LABEL, '');
  return [text, count];
}

/**
 * [입고하기]에 바로 붙인 손님 글에서 손님의 숫자와 이름을 빼요 → {text: 폰의 번호가 남은 글(없으면 ''), cut: 누구의 것인지 몰라서 뺀 일곱 자리의 수,
 * names: 뺀 이름의 수}. 손님 글이 아니거나 거래처의 글일 수 있으면 null이에요(붙인 그대로 읽어요). known은 아는 거래처 · 매장의 이름들이에요.
 */
export function stockPart(text, known = []) {
  if (guestKind(text) !== 'sure') return null;
  const sure = numbersOf(text, true);
  // 주민번호를 그냥 지우면 읽개가 곁의 이름을 못 알아봐서 비고에 남겨요
  const left = hideIds(tidy(text), SOME_RRN);
  const other = numbersIn(left).filter(n => isSerial(n) && !sure.includes(n));
  // hideIds가 지운 '뒷번호 1234567'도 모델과 같이 적혀 있으면 폰의 것이었을 수 있어요
  const tails = line => [...line.matchAll(TAIL)].filter(m => !m[1] && withModel(line).has(m[3]));
  let cut = joinIds(tidy(text), new Date().getFullYear(), true).split('\n').flatMap(tails).length;
  const plain = left.replace(/(?<![\d-])\d{5,7}(?![\d-])/g, digits => {
    if (!other.includes(digits.padStart(7, '0'))) return digits;
    cut += 1;
    return '';
  });
  if (!sure.length) return { text: '', cut, names: 0 };
  const [part, names] = hideNames(plain, known);
  return { text: part, cut, names };
}

/** 폰의 글인지: 번호에 모델 이름이 될 말이나 입고가가 붙어 있어요. [번호 찾기]로 가면 그것을 버려요. */
export const isStock = text => readLong(text, {}).rows.some(r => r.name || r.cost !== null);

/** 찾은 폰(/lookup의 폰)이 [입고하기]에서 빈칸을 채울 수 있는 것인지: 확인 대기이거나 [확인] 전에 팔렸어요. */
export const isWaiting = u => u.state === 'pending' || (u.state === 'out' && u.confirmed === false);

export const isPhotoFile = f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|bmp|gif|hei[cf])$/i.test(f.name);

// ───────── 알림 한 줄(how: 'scan' 찍기 · 'paste' 붙이기 · 'photo' 사진 붙이기 · 'guest' 손님 글 붙이기) ─────────

/** 금액 · 손님 값 칸에 번호가 아닌 바코드를 찍었는데, 칸의 글을 우리가 되돌리지 못할 때예요. */
export const LOOK_CELL = '찍은 글이 이 칸에 들어갔어요. 칸을 봐 주세요';

/** 끝 글쇠를 안 보내는 찍개예요(이 PC에서 하루 한 번만 말해요). */
export const NO_ENTER = '끝에 Enter를 안 보내는 찍개예요. 그대로 써도 돼요. 찍개 설정에서 Enter를 켜면 조금 더 빨라요';

/** 손님 글이라 [입고하기]로 안 옮겼어요. 거래처의 글일 수도 있으면 그때 할 일도 말해요. */
export const guestStayText = text => `손님 정보가 든 글이라 [입고하기]로 안 가져왔어요. 접수의 손님 칸에 붙여 주세요${guestKind(text) === 'maybe' ? '. 거래처 글이면 [입고하기]를 열고 붙여 주세요' : ''}`;

/** [입고하기]에 바로 붙인 손님 글(stockPart의 답)에 할 말. 뺀 것이 손님의 숫자뿐이면 ''. */
export function stockPartText({ text, cut, names = 0 }) {
  if (!text) return '손님 정보가 든 글이라 넣지 않았어요. 폰을 넣으려면 일련번호만 붙여 주세요';
  return cut ? `손님 정보가 든 글이라 폰의 번호인지 모르는 숫자 ${cut}개는 뺐어요` : names ? '손님 정보로 보이는 글은 빼고 넣었어요' : '';
}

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

/**
 * [입고하기]로 옮겼어요. missing: 서버에 없는 번호가 있어서예요(직원은 까닭 없이 늘 여기예요). waits: [확인 대기]에서 온 그 폰의 글이에요: [입고 완료]가
 * 아니고, 빈칸이 없으면 누를 단추도 없어요.
 */
export function toIntakeText(how, missing, waits = false) {
  if (how === 'photo') return '붙인 사진을 [입고하기]로 가져왔어요';
  const what = how === 'scan' ? `${missing ? '서버에 없는 번호라' : '찍은 번호를'} [입고하기] 목록에 올렸어요`
    : `${missing ? '서버에 없는 번호가 있어서 ' : ''}붙인 글을 [입고하기]로 가져왔어요`;
  if (waits) return `${what}. 아직 안 넣었어요. 목록을 봐 주세요`;
  return `${what}. [입고 완료]를 눌러야 들어가요`;
}

// ───────── 접수의 손님 글 나눠 넣기(설계 4-4) ─────────

// 앱의 접수도 같이 쓰는 규칙이라 따로 뒀어요(같은 바이트).
export { customerPlan, customerUndo, josa } from './customer-split.js';
