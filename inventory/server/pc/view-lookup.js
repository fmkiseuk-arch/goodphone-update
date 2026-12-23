// 번호 찾기: 번호마다 그 번호의 모든 폰과 기록을 보여 줘요(입고가·결제·사진까지).
import { api } from './api.js';
import { h, toast } from './dom.js';
import {
  splitNumbers, unitStateText, modelText, carrierText, supplierText, eventLine, costText,
} from './logic.js';
import { lostZero } from './intake-extra.js';
import { REST_MS, keyMeter } from './intake-list.js';
import { cutScan, letter } from './intake-pick.js';
import { NO_ENTER, isGuest, isSerial, leftLines, notSerial, numbersOf, readScan, wholeScan } from './paste-everywhere.js';
import { intakeHand } from './view-intake.js';
import { photoCell } from './view-batch.js';
import { unitActionBar } from './unit-actions.js';
import { manyPanel, manyRows, manySending, trimOff } from './lookup-many.js';

/** 서버가 한 번에 찾는 번호 수와 번호 하나의 글자 수(src/limits.rs UNITS_MAX, src/pc/lookup.rs NUMBER_MAX). */
const AT_ONCE = 500;
const NUMBER_MAX = 40;
/** 뺀 줄을 적어 주는 수와 한 줄의 글자 수. */
const LEFT_MAX = 3;
const LEFT_LONG = 30;

/** 번호가 없어서 뺀 줄의 글. */
function leftText(lines) {
  const some = lines.slice(0, LEFT_MAX).map(l => l.replace(/\s+/g, ' ')).map(l => (l.length > LEFT_LONG ? `${l.slice(0, LEFT_LONG)}…` : l));
  return `번호가 없는 줄 ${lines.length}개는 빼고 찾았어요: ${some.join(', ')}${lines.length > LEFT_MAX ? ' …' : ''}`;
}

/** 못 찾은 번호를 [입고하기] 목록에 올리는 단추: 있는 번호 하나를 찍고 이어서 새 상자들을 찍으면 모두 여기에 쌓여요. */
function freshRow(numbers, ctx) {
  const many = numbers.length > 1 ? ` ${numbers.length}개` : '';
  return h('div', { class: 'row lookup-fresh' }, h('button', { type: 'button', on: { click: () => {
    intakeHand(numbers.join('\n'), 'paste');
    ctx.go('#intake');
    toast(`번호${many}를 [입고하기] 목록에 올렸어요. [입고 완료]를 눌러야 들어가요`);
  } } }, `못 찾은 번호${many}를 [입고하기]에 올리기`));
}

function unitBlock(u, ctx, again) {
  const rows = [
    ['상태', unitStateText(u)],
    ['모델', modelText(u.model)],
    ['통신사', carrierText(u.carrier)],
    ['위치', u.place_name],
    ['입고일', u.in_date],
    ['거래처', supplierText(u)],
    ['입고가', costText(u)],
    ['결제', u.payment ?? '없음'],
  ];
  if (u.state === 'rejected') rows.push(['반려 까닭', u.removed_reason ?? '']);
  const photos = photoCell(u.photos);
  return h('div', { class: 'lookup-unit' },
    h('table', { class: 'facts' }, h('tbody', {},
      rows.map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v))),
      h('tr', {}, h('th', {}, '사진'), h('td', { class: 'photos' }, photos.length ? photos : '없음')))),
    h('div', { class: 'row' },
      h('button', { type: 'button', on: { click: () => ctx.go(`#batch/${u.batch_id}`) } }, '묶음 보기')),
    // 한 대 버튼: 누른 뒤엔 성공이든 실패든 지난번에 찾은 번호로 다시 찾아 새 상태를 보여 줘요(화면 자리는 그대로).
    unitActionBar(u, ctx, { onDone: () => again() }),
    (u.events || []).length
      ? h('ul', { class: 'events' }, u.events.map(ev => h('li', {}, eventLine(ev))))
      : h('p', { class: 'empty' }, '기록이 없어요'));
}

/** 떠 있는 화면의 칸에 번호를 더하는 함수와, 찍은 것을 가지고 막 옮겨 오는 중인지. */
let adder = null;
let arriving = false;

/**
 * 글 칸 밖에 찍거나 붙인 번호들. 이 화면에 이미 번호가 있으면 그 아래에 더해 찾고(뺀 체크 · 손으로 적던 번호도 그대로) 참이에요. 아니면 부른
 * 쪽이 '#lookup/번호'로 옮겨요: 찍은 것이면 커서를 번호 칸에 둬서, 이어 찍는 것이 거기 쌓여요.
 */
export function lookupHand(numbers, how) {
  if (adder && adder(numbers)) return true;
  arriving = how === 'scan';
  return false;
}

/** 번호 찾기 화면(VIEWS.lookup). */
export async function renderLookup(root, ctx) {
  const text = h('textarea', { id: 'lookup-text', rows: 6, placeholder: '번호를 한 줄에 하나씩 적거나, 시트 · 카톡의 글을 그대로 붙이거나, 상자 바코드를 찍어요' });
  const out = h('div', { class: 'lookup-results' });
  let searched = [];
  /** 이번 글에서 뺀 줄들과, 화면 주소로 온 번호를 넣어 둔 글(그 번호는 적힌 그대로 찾아요). */
  let left = [];
  let given = null;
  /** 요약표에서 체크를 뺀 번호들. */
  let off = new Set();
  let gen = 0;
  /** 번호들을 찾아 결과를 한 번에 바꿔요(다 받은 뒤 바꿔서 그 사이 화면이 줄지 않아요). 늦게 온 예전 답은 버려요.
   *  500개가 넘으면 나눠 찾아 이어 붙여요(실사의 [모두 번호 찾기]처럼 많은 번호로도 와요, 최종 점검 TEXT-3).
   *  said는 한꺼번에 바꾼 뒤의 글 줄이에요. */
  const show = async (numbers, keepScroll, said) => {
    const my = ++gen;
    const y = window.scrollY;
    let nodes = [];
    try {
      const long = numbers.findIndex(n => [...n].length > NUMBER_MAX);
      if (long >= 0) throw new Error(`${long + 1}번째 번호가 너무 길어요. ${NUMBER_MAX}자까지예요`);
      const results = [];
      for (let i = 0; i < numbers.length; i += AT_ONCE) {
        const r = await api('POST', '/lookup', { numbers: numbers.slice(i, i + AT_ONCE) });
        if (my !== gen) return;
        results.push(...(r.results || []));
      }
      if (left.length) nodes.push(h('p', { class: 'muted lookup-left' }, leftText(left)));
      const fresh = results.filter(res => !res.units.length && isSerial(res.query)).map(res => res.query);
      if (fresh.length) nodes.push(freshRow(fresh, ctx));
      const heads = new Map(results.map(res => [res.query, h('h3', {}, res.query)]));
      if (results.length > 1) {
        const rows = manyRows(results);
        off = trimOff(rows, off);
        nodes.push(manyPanel(rows, ctx, {
          host: root, off, said, jump: number => heads.get(number).scrollIntoView(),
          done: (told, past) => {
            for (const number of past) off.add(number);
            text.disabled = findBtn.disabled = false;
            show(searched, true, told);
          },
        }));
      }
      for (const res of results) {
        nodes.push(heads.get(res.query));
        const none = notSerial(res.query)
          || (lostZero(res.query) ? '찾지 못했어요. 갤럭시 번호는 7자리예요. 엑셀에서 앞의 0이 빠졌는지 봐요' : '찾지 못했어요');
        if (!res.units.length) nodes.push(h('p', { class: 'empty' }, none));
        else nodes.push(...res.units.map(u => unitBlock(u, ctx, again)));
      }
    } catch (e) {
      nodes = [said, h('p', { class: 'error' }, e.message)].filter(Boolean);
    }
    if (my !== gen) return;
    out.replaceChildren(...nodes);
    if (keepScroll) window.scrollTo(0, y);
  };
  // 한 대 버튼 뒤: 글 칸이 아니라 지난번에 찾은 번호로 다시 찾고 화면 자리를 지켜요. 한꺼번에 보내는 가운데면 끝난 뒤에 찾아요.
  const again = () => (manySending() ? null : show(searched, true));
  /** 칸의 글에서 번호만 꺼내 찾아요. pasted면 확실한 번호가 있을 때만이에요(다른 글을 붙인 것이면 그대로 둬요). */
  const find = async (pasted = false) => {
    const said = text.value;
    // 앞에 찾은 번호 아래에 붙인 글만 따로 봐요: 손님 글이면 거기서만 확실한 번호를 골라요
    const lines = said.split('\n');
    const more = lines.filter(line => !searched.includes(line)).join('\n');
    const guest = isGuest(more);
    const numbers = said === given ? splitNumbers(said)
      : guest ? [...new Set([...lines.filter(line => searched.includes(line)), ...numbersOf(more, true)])] : numbersOf(said, false);
    if (pasted && !numbers.some(isSerial)) return;
    if (!numbers.length) {
      gen += 1;
      out.replaceChildren(h('p', { class: 'error' }, guest ? '손님 정보가 든 글이에요. 찾을 일련번호만 넣어 주세요' : '번호를 넣어 주세요'));
      return;
    }
    // 이어서 찍거나 더 붙인 것이면 뺀 체크는 그대로 둬요
    const now = new Set(numbers);
    if (!searched.every(n => now.has(n))) off = new Set();
    searched = numbers;
    left = leftLines(said, numbers);
    // 찾은 번호만 남겨요. 이어서 찍거나 붙인 것이 끝 번호에 안 붙게 줄을 바꿔 둬요
    if (said !== given) text.value = numbers.map(n => `${n}\n`).join('');
    await show(numbers, false);
  };
  /** 칸의 번호 아래에 더해 찾아요. 주소로 온 번호는 더한 뒤에도 적힌 그대로예요. 빈 칸이면 거짓이에요(주소로 옮겨서 찾아요). */
  const add = numbers => {
    if (!root.isConnected || !text.value.trim()) return false;
    const more = numbers.map(n => `${n}\n`).join('');
    if (text.value === given) given = text.value = [...new Set([...splitNumbers(given), ...numbers])].map(n => `${n}\n`).join('');
    else text.value = `${text.value.trimEnd()}\n${more}`;
    find();
    return true;
  };
  adder = add;
  /** 칸에 막 찍은 글(at부터 커서까지): 번호면 제 줄에 두고 바로 찾아요. 번호가 아닌 바코드면 지우고 말해요. */
  const took = at => {
    const shot = cutScan(text, at);
    const { number, code, say } = readScan(shot);
    if (!number && !code) {
      toast(say);
      return;
    }
    if (text.value === given && add([number || code])) return;
    text.value = `${text.value.slice(0, at)}\n${number || code}\n${text.value.slice(at)}`;
    find();
  };
  const keys = keyMeter();
  const whole = at => wholeScan(text.value.slice(at, text.selectionStart));
  let ending = null;
  /** 끝 글쇠를 안 보내는 찍개면 말하고, 다음에 찍는 번호가 뒤에 안 붙게 줄을 바꿔 둬요. */
  const scanEnded = time => {
    if (!keys.fast(time, whole) || !whole(keys.at(whole))) return;
    keys.reset();
    text.setRangeText('\n', text.selectionStart, text.selectionEnd, 'end');
    toast(NO_ENTER);
  };
  // Ctrl+Enter는 [찾기]예요. 사람이 친 Enter는 지금처럼 새 줄이고, 찍개가 끝에 치는 Enter(Tab)면 바로 찾아요.
  text.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
      e.preventDefault();
      find();
    } else if (e.repeat) {
      keys.reset();
    } else if ((e.key === 'Tab' || e.key === 'Enter' || e.code === 'Enter') && !e.shiftKey) {
      if (!keys.fast(e.timeStamp, whole)) return;
      e.preventDefault();
      const at = keys.at(whole);
      keys.reset();
      // 조합하던 한글은 칸에 들어온 뒤에 읽어요. 아니면 바로 읽어요: 미루면 이어 찍는 번호가 뒤에 붙어요
      if (e.isComposing) setTimeout(() => took(at), 0);
      else took(at);
    } else if (letter(e)) {
      keys.hit(e.timeStamp, text.selectionStart);
      clearTimeout(ending);
      ending = setTimeout(() => scanEnded(e.timeStamp), REST_MS + 20);
    }
  });
  text.addEventListener('input', e => { if (e.inputType === 'insertFromPaste') find(true); });
  const findBtn = h('button', { type: 'button', class: 'primary', on: { click: () => find() } }, '찾기');
  root.append(
    h('label', { for: 'lookup-text' }, '번호'),
    text,
    h('div', { class: 'row' }, findBtn),
    out);
  // 번호 없이 열었거나 찍어서 왔으면 바로 적고 이어 찍을 수 있게 커서를 번호 칸에 둬요(화면에 붙은 뒤에).
  if (!ctx.sub || arriving) queueMicrotask(() => text.focus());
  arriving = false;
  // '#lookup/번호,번호'로 왔으면 그 번호를 넣고 바로 찾아요.
  if (ctx.sub) {
    given = `${ctx.sub.split(',').join('\n')}\n`;
    text.value = given;
    await find();
  }
}
