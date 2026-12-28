// 접수 칸에 붙이거나 찍은 글을 들어요(설계 2026-12-23 4-3 · 4-4). 셈은 paste-everywhere.js · customer-split.js, 접수 값은 view-slip.js에 있어요.
// 손님 글은 어디에도 적어 두지 않아요(기록 · 저장소 · 오류 글), 서버로도 안 보내요.
import { CUST_BOXES, GROWN_ASK, customerBack, customerNotice, customerPaste, customerPicked, customerSwitch, grownAsMinor } from './customer-split.js';
import { askChoice, buzz, h, toast } from './dom.js';
import { kstDate } from './forms-print.js';
import { keyMeter } from './intake-list.js';
import { cutScan, onEnter } from './intake-pick.js';
import { oneNumber } from './paste-read.js';
import { isGuest, isSerial, leftLines, notSerial, numbersOf, readScan, stayText } from './paste-everywhere.js';

/** 칸의 값을 바꾸고, 사람이 친 것처럼 view-slip.js에 알려요. */
function put(input, value) {
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

/**
 * 접수의 일련번호 칸: 시트의 줄을 붙이거나 상자 바코드를 찍어도 번호만 남겨요. say(글)는 칸 아래 한 줄이에요. 번호를 넣은 뒤 재고인지 묻는
 * 것은 칸의 'change'를 듣는 view-slip.js가 해요.
 */
export function hearSerial(input, say) {
  const check = () => input.dispatchEvent(new Event('change'));
  /** 칸에 넣을 번호, 아니면 왜 안 되는지(no). 손님 글이면 확실한 번호만이에요. 번호를 못 알아본 글은 둘 다 없어요(워치 · 태블릿). */
  const read = text => {
    const guest = isGuest(text);
    const all = numbersOf(text, guest);
    if (all.length > 1 && all.some(isSerial)) return { no: `번호가 ${all.length}개 있어요. 한 대만 붙여 주세요` };
    if (guest && !all.length) return { no: stayText('guest', '') };
    return { no: notSerial(text), number: (!guest && oneNumber(text)) || (all.length === 1 && isSerial(all[0]) ? all[0] : null) };
  };
  input.addEventListener('change', ev => {
    const { no, number } = isGuest(input.value) ? read(input.value) : { no: notSerial(input.value), number: oneNumber(input.value) };
    if (number && number !== input.value) put(input, number);
    if (!no) return;
    ev.stopImmediatePropagation();
    say(no);
  });
  onEnter(input, keyMeter(), (fast, at) => {
    const shot = fast ? readScan(cutScan(input, at)) : null;
    if (shot) put(input, shot.number || shot.code || input.value);
    if (shot && !shot.number && !shot.code) {
      say(shot.say);
      buzz();
    } else check();
  }, true);
  input.addEventListener('paste', ev => {
    const text = ev.clipboardData.getData('text/plain');
    const { no, number } = read(text);
    // 번호를 못 알아본 글은 지금처럼 그대로 들어가요
    if (!no && !number) return;
    ev.preventDefault();
    if (no) {
      say(no);
      return;
    }
    put(input, number);
    check();
    const left = leftLines(text, [number]).length;
    if (left) toast(`번호만 넣었어요. 번호가 없는 줄 ${left}개는 뺐어요`);
  });
}

const groupOf = key => (['bank', 'account', 'holder', 'serial', 'usim'].includes(key) ? 'deal' : 'cust');
const boxOf = key => document.getElementById(`slip-${groupOf(key)}-${key}`);
/** 그 칸에 들어가는 글자 수. 지금 없거나 잠긴 칸이면 0이에요. */
const roomOf = key => {
  const box = boxOf(key);
  return box && !box.disabled ? Number(box.getAttribute('maxlength')) : 0;
};

/** [접수]를 눌렀을 때: 구분은 미성년자인데 손님의 주민번호가 어른의 것이면 물어요 → 그대로 접수할지. */
export async function grownOk(cust) {
  if (!grownAsMinor(cust, kstDate())) return true;
  const pick = await askChoice(GROWN_ASK, [['fix', '고치기'], ['keep', '그대로 접수']]);
  if (pick === 'fix') boxOf('rrn').focus();
  return pick === 'keep';
}

/** 지금 보이는 알림(customer-split.js의 split). 손님 글이라 이 메모리에만 있고, 접수 칸을 비우거나 접수가 되면 지워요. */
let split = null;
/** 셈(customerSwitch · customerBack)을 해서 접수 칸에 쓰기(hearCustomer가 넣어요). press는 알림의 단추를 눌렀을 때예요. */
let write = null;
let press = null;
export function splitClear() {
  split = null;
}

/** 구분을 손으로 골랐어요(구분 칸 · [구분 바꾸기]). 단추가 바꾸려던 구분이면 단추를 누른 것처럼 넣어요. */
export function kindPicked(kind) {
  if (customerPicked(split, kind)) write(customerSwitch);
}

/** 붙인 칸 바로 아래에 둘 알림(다른 칸이면 빈 목록). kind는 지금 구분이에요. */
export function splitNote(fid, kind) {
  const note = split && customerNotice(split, kind);
  if (!note || fid.split('.')[1] !== note.at) return [];
  // 두 번 딸깍한 둘째 것은 안 들어요: 첫 번에 그 자리로 온 [되돌리기]가 눌려요
  const button = (text, how) => h('button', { type: 'button', on: { click: ev => { if (!(ev.detail > 1)) press(how); } } }, text);
  return [h('div', { class: 'notice slip-split', role: 'status' }, note.lines.map(text => h('p', {}, text)),
    note.button ? button(note.button, customerSwitch) : null,
    split.undo ? button('되돌리기', customerBack) : null)];
}

/**
 * 접수의 손님 칸에 붙인 글을 들어요. 두 가지 넘는 정보가 든 글이면 빈 칸마다 나눠 넣고 [되돌리기]를 줘요. slip은 접수 값(cust · deal),
 * idle()은 30분 지난 앞 손님 것 지우기(지웠으면 true), draw()는 접수 칸 다시 그리기예요.
 */
export function hearCustomer(panel, slip, idle, draw) {
  const now = () => ({ ...slip.cust, ...slip.deal, today: kstDate() });
  const set = (key, value) => {
    const box = boxOf(key);
    if (!box) {
      slip[groupOf(key)][key] = value; // 구분이나 판매구분을 바꿔 지금은 없는 칸
      return;
    }
    put(box, value);
    if (key === 'serial') box.dispatchEvent(new Event('change'));
  };
  /** 셈한 것을 써요. 구분마다 칸이 달라서, 구분부터 사람이 고른 것처럼 바꿔요. */
  const take = ({ kind, cells, split: next }) => {
    if (kind) {
      split = null; // 구분 칸의 'change'를 들은 kindPicked가 또 넣지 않게요
      boxOf('kind').value = kind;
      boxOf('kind').dispatchEvent(new Event('change'));
    }
    for (const [key, value] of cells) set(key, value);
    split = next;
    draw();
  };
  write = how => take(how(split, now(), roomOf));
  press = how => {
    if (idle()) return; // 앞 손님 것이 되살아나면 안 돼요
    write(how);
    boxOf(customerNotice(split, slip.cust.kind).at).focus();
  };
  panel.addEventListener('paste', ev => {
    const at = CUST_BOXES.find(key => boxOf(key) === ev.target);
    if (!at) return;
    const { value, selectionStart, selectionEnd } = ev.target;
    const plan = over => customerPaste(ev.clipboardData.getData('text/plain'), at, now(), roomOf, over, split);
    // 칸의 글을 통째로 골라 덮어 붙였으면 그 칸은 빈 칸이에요
    let got = plan(value !== '' && selectionStart === 0 && selectionEnd === value.length);
    if (!got) return;
    ev.preventDefault();
    if (idle()) got = plan(false);
    if (got) take(got);
  });
}
