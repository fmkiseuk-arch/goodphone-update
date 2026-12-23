// 접수 칸에 붙이거나 찍은 글을 들어요(설계 2026-12-23 4-3 · 4-4). 셈은 paste-everywhere.js, 접수 값은 view-slip.js에 있어요.
// 손님 글은 어디에도 적어 두지 않아요(기록 · 저장소 · 오류 글), 서버로도 안 보내요.
import { askChoice, h, toast } from './dom.js';
import { kstDate } from './forms-print.js';
import { keyMeter } from './intake-list.js';
import { cutScan, onEnter } from './intake-pick.js';
import { numbersIn, oneNumber } from './paste-read.js';
import { customerPlan, customerUndo, isSerial, leftLines, notSerial, readScan } from './paste-everywhere.js';
import { minorAsAdult } from './slip-fields.js';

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
  input.addEventListener('change', ev => {
    const number = oneNumber(input.value);
    if (number && number !== input.value) put(input, number);
    const other = notSerial(input.value);
    if (!other) return;
    ev.stopImmediatePropagation();
    say(other);
  });
  onEnter(input, keyMeter(), (fast, at) => {
    const shot = fast ? readScan(cutScan(input, at)) : null;
    if (shot) put(input, shot.number || shot.code || input.value);
    if (shot && !shot.number && !shot.code) say(shot.say);
    else check();
  });
  input.addEventListener('paste', ev => {
    const text = ev.clipboardData.getData('text/plain');
    const all = numbersIn(text);
    const many = all.length > 1 && all.some(isSerial);
    const no = many ? `번호가 ${all.length}개 있어요. 한 대만 붙여 주세요` : notSerial(text);
    const number = oneNumber(text) || (all.length === 1 && isSerial(all[0]) ? all[0] : null);
    // 번호를 못 알아본 글은 지금처럼 그대로 들어가요(워치 · 태블릿)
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

/** 붙인 글을 나눠 넣는 칸들. 특이사항 · 판매 메모 · 돈 칸에 붙인 글은 나누지 않아요. */
const CUST_BOXES = ['name', 'phone', 'rrn', 'addr', 'agent', 'agent_rel', 'agent_phone', 'agent_rrn', 'bank', 'account', 'holder'];
const groupOf = key => (['bank', 'account', 'holder', 'serial', 'usim'].includes(key) ? 'deal' : 'cust');
const boxOf = key => document.getElementById(`slip-${groupOf(key)}-${key}`);
/** 그 칸에 들어가는 글자 수. 지금 없거나 잠긴 칸이면 0이에요. */
const roomOf = key => {
  const box = boxOf(key);
  return box && !box.disabled ? Number(box.getAttribute('maxlength')) : 0;
};

/** [접수]를 눌렀을 때: 구분은 미성년자인데 손님의 주민번호가 어른의 것이면 물어요(부모의 번호를 손님 칸에 적기 쉬워요) → 그대로 접수할지. */
export async function grownOk(cust) {
  if (cust.kind !== '미성년자' || minorAsAdult({ ...cust, kind: '개인' }, kstDate())) return true;
  const pick = await askChoice('주민번호로 보면 어른이에요. 부모님 번호면 대리인 칸에 적고, 손님이 어른이면 구분을 바꿔 주세요', [['fix', '고치기'], ['keep', '그대로 접수']]);
  if (pick === 'fix') boxOf('rrn').focus();
  return pick === 'keep';
}

/** 지금 보이는 알림 {at(): 알림을 둘 칸, lines, undo: 되돌리기(없으면 null)}. 손님 값이라 이 메모리에만 있고, 접수 칸을 비울 때 지워요. */
let split = null;
export function splitClear() {
  split = null;
}

/** 붙인 칸 바로 아래에 둘 알림(다른 칸이면 빈 목록). */
export function splitNote(fid) {
  if (!split || fid.split('.')[1] !== split.at()) return [];
  return [h('div', { class: 'notice slip-split', role: 'status' }, split.lines.map(text => h('p', {}, text)),
    split.undo ? h('button', { type: 'button', on: { click: split.undo } }, '되돌리기') : null)];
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
  const show = (key, lines, undo) => {
    // 구분을 개인으로 바꾸면 대리인 칸이 없어져요
    split = { at: () => (key.startsWith('agent') && slip.cust.kind === '개인' ? 'name' : key), lines, undo };
    draw();
  };
  panel.addEventListener('paste', ev => {
    const at = CUST_BOXES.find(key => boxOf(key) === ev.target);
    if (!at) return;
    const text = ev.clipboardData.getData('text/plain');
    const { value, selectionStart, selectionEnd } = ev.target;
    const plan = over => customerPlan(text, at, now(), roomOf, over);
    // 칸의 글을 통째로 골라 덮어 붙였으면 그 칸은 빈 칸이에요
    let over = value !== '' && selectionStart === 0 && selectionEnd === value.length;
    let got = plan(over);
    if (!got) return;
    ev.preventDefault();
    if (idle()) {
      over = false;
      got = plan(over);
    }
    const old = over ? { [at]: value } : {};
    for (const [key, v] of got.puts) set(key, v);
    // 하나도 안 넣었으면 앞에 넣은 것을 되돌릴 수 있어요: 새 손님이면 그것부터 비워야 해요
    show(at, got.lines, got.puts.length ? () => {
      const { keys, line } = customerUndo(got.puts, now(), old);
      for (const key of keys) set(key, old[key] || '');
      show(at, [line], null);
      boxOf(split.at()).focus();
    } : split && split.undo);
  });
}
