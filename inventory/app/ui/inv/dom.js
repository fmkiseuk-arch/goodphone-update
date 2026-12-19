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

/** 물음 차례: 둘째 물음의 [확인] 잠금을 그 물음에서만 풀어요. */
let askGen = 0;
/** 둘째 물음의 [확인]을 잠가 두는 시간: 같은 자리를 두 번 톡 해도 넘어가지 않게(전체 다시 점검 A3). */
const SECOND_WAIT_MS = 600;

function ask(text, step) {
  const sheet = $('confirm-sheet');
  const t = $('confirm-text');
  const ok = $('btn-confirm-ok');
  const cancel = $('btn-confirm-cancel');
  t.textContent = text;
  t.dataset.step = step;
  const mine = ++askGen;
  ok.disabled = step === '2';
  if (ok.disabled) {
    setTimeout(() => {
      if (askGen === mine) ok.disabled = false;
    }, SECOND_WAIT_MS);
  }
  sheet.hidden = false;
  return new Promise((resolve) => {
    const done = (v) => {
      sheet.hidden = true;
      ok.removeEventListener('click', yes);
      cancel.removeEventListener('click', no);
      resolve(v);
    };
    const yes = () => done(true);
    const no = () => done(false);
    ok.addEventListener('click', yes);
    cancel.addEventListener('click', no);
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

/** 두 갈래로 물어요: [yes]면 참, [no]나 뒤로 가기면 거짓(지우지 않는 쪽을 `no`에 둬요). 물은 뒤 단추 글은 [확인]·[취소]로 돌아와요. */
export async function choose(text, yes, no) {
  const ok = $('btn-confirm-ok');
  const cancel = $('btn-confirm-cancel');
  const before = [ok.textContent, cancel.textContent];
  ok.textContent = yes;
  cancel.textContent = no;
  try {
    return await ask(text, '1');
  } finally {
    ok.textContent = before[0];
    cancel.textContent = before[1];
  }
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
