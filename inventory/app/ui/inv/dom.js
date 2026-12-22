// 화면 조각 만들기. 글은 늘 textContent로만 넣어요(HTML로 넣지 않아요: 서버·거래처·바코드 글에 < 같은 글자가 있어도 글자 그대로).
import { navStep } from './app-extra.js';

export const $ = (id) => document.getElementById(id);

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** 요소 하나: 글은 textContent, 속성은 setAttribute, on…은 addEventListener. */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  return append(el, children);
}

/** 안을 비우고 새로 채워요. */
export function fill(el, ...children) {
  el.replaceChildren();
  return append(el, children);
}

/** 알림 줄: 글이 없으면 숨겨요. kind = 'error' · 'wait' · ''. */
export function say(el, text, kind = 'error') {
  el.textContent = text || '';
  el.hidden = !text;
  el.classList.toggle('msg-error', kind === 'error');
  el.classList.toggle('msg-wait', kind === 'wait');
}

/**
 * 화면 하나만 보여요(0단계 화면도 가려요). 폰 뒤로 가기가 첫 화면으로 오게 기록을 한 칸만 둬요(화면 U4):
 * 다른 화면은 첫 화면 위에 한 칸(push, 이미 있으면 replace), 첫 화면으로 갈 때는 그 칸을 걷어요(back → popstate는 main.js).
 */
export function show(id) {
  for (const m of document.querySelectorAll('main')) m.hidden = m.id !== id;
  window.scrollTo(0, 0);
  const step = navStep(history.state && history.state.s, id);
  if (step === 'push') history.pushState({ s: id }, '');
  else if (step === 'replace') history.replaceState({ s: id }, '');
  else if (step === 'back') history.back();
}

/** 지금 보이는 화면의 id. */
export function showing() {
  const m = [...document.querySelectorAll('main')].find((x) => !x.hidden);
  return m ? m.id : '';
}

/**
 * 시트(물음 · 이름 넣기)를 열 때 불러요. 첫 화면에는 걷을 기록이 없어서 그대로 두면 폰 뒤로 가기가 시트를 닫지 않고 앱을 나가요: 한 칸을
 * 둬서 시트만 닫고 첫 화면에 있게 해요(전체 점검 APPSTOCK-11). 단추로 닫을 때 걷지는 않아요: 걷는 일은 나중에 와서(popstate) 바로 뒤에
 * 뜬 물음까지 닫아요. 남은 한 칸은 다음 화면이 이어 써요(navStep).
 */
export function sheetStep() {
  if (showing() === 'inv-home' && !history.state) history.pushState({ s: 'sheet' }, '');
}

/** 물음 차례: 둘째 물음의 [확인] 잠금을 그 물음에서만 풀어요. */
let askGen = 0;
/** 둘째 물음의 [확인]을 잠가 두는 시간: 같은 자리를 두 번 톡 해도 넘어가지 않게(전체 다시 점검 A3). */
const SECOND_WAIT_MS = 600;

/**
 * 떠 있는 물음을 닫는 함수(없으면 null). 물음 시트는 하나라서, 앞 물음에 답하기 전에 새 물음이 오면 앞 물음을 먼저 닫아요(답은
 * 어느 쪽도 아닌 null): 한 번 톡이 보이지 않는 앞 물음에도 '예'로 답하거나(손님 값을 지움) 앞 물음의 단추 글이 남지 않게요
 * (전체 점검 MSEAMAPP-1).
 */
let pending = null;

/**
 * 떠 있는 물음을 답 없이 닫아요(폰 뒤로 가기 · [처음], main.js). 기다리던 쪽은 null을 받아요: [취소](false)와 달라서, 두 단추가
 * 모두 일을 하는 물음(미성년 물음)이 닫힘에 아무것도 바꾸지 않아요(전체 점검 2차 MFLOWAPP-3). 떠 있는 물음이 없으면 아무 일도 없어요.
 */
export function dismissAsk() {
  if (pending) pending(null);
}

/** 묻기. yes · no는 이 물음의 단추 글이고, 닫을 때 단추 글은 늘 [확인]·[취소]로 돌아와요. */
function ask(text, step, yes = '확인', no = '취소') {
  const sheet = $('confirm-sheet');
  const t = $('confirm-text');
  const ok = $('btn-confirm-ok');
  const cancel = $('btn-confirm-cancel');
  if (pending) pending(null);
  t.textContent = text;
  t.dataset.step = step;
  ok.textContent = yes;
  cancel.textContent = no;
  const mine = ++askGen;
  ok.disabled = step === '2';
  if (ok.disabled) {
    setTimeout(() => {
      if (askGen === mine) ok.disabled = false;
    }, SECOND_WAIT_MS);
  }
  sheet.hidden = false;
  sheetStep();
  return new Promise((resolve) => {
    const done = (v) => {
      if (pending === done) pending = null;
      sheet.hidden = true;
      ok.textContent = '확인';
      cancel.textContent = '취소';
      ok.removeEventListener('click', onYes);
      cancel.removeEventListener('click', onNo);
      resolve(v);
    };
    const onYes = () => done(true);
    const onNo = () => done(false);
    ok.addEventListener('click', onYes);
    cancel.addEventListener('click', onNo);
    pending = done;
  });
}

/** 두 번 물어요(지우거나 버리는 일). 두 번 다 [확인]이어야 참이에요. `more`는 둘째 물음에만 붙여요. */
export async function confirmTwice(text, more = '') {
  if (!(await ask(text, '1'))) return false;
  return ask(`한 번 더 확인해요. ${text}${more ? ` ${more}` : ''}`, '2');
}

/** 한 번 물어요([찍어서 처리]의 단추). [확인]이면 참이에요. */
export function confirmOnce(text) {
  return ask(text, '1');
}

/**
 * 두 갈래로 물어요: [yes]면 참, [no]면 거짓, 답 없이 닫히면(뒤로 가기 · [처음] · 새 물음) null(지우지 않는 쪽을 `no`에 둬요: 거짓과
 * null은 둘 다 '아니요'로 읽혀요). 물은 뒤 단추 글은 [확인]·[취소]로 돌아와요(앞 글로 되돌리지 않아요: 겹친 물음의 글이 남지 않게,
 * 전체 점검 MSEAMAPP-1).
 */
export function choose(text, yes, no) {
  return ask(text, '1', yes, no);
}

const pad = (n) => String(n).padStart(2, '0');

/** 한국 시간(UTC+9) `M/D HH:mm`. 폰의 시간대와 상관없어요. */
export function when(ms) {
  if (typeof ms !== 'number') return '';
  const d = new Date(ms + 9 * 3_600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** 약속 1-6의 통신사 글: unknown → 모름. */
export const carrierName = (c) => (!c || c === 'unknown' ? '모름' : c);

/** 스캐너 브랜드 글 → 약속의 brand. */
export const brandCode = (b) => ({ 갤럭시: 'samsung', 아이폰: 'apple' }[b] || b);
