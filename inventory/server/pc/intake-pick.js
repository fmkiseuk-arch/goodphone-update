// [입고하기]의 모델 고르는 칸: 후보 단추 · 찾기(치고 ↓↑ Enter) · [새 모델 만들기].
// [골라 주세요] · 목록의 줄 · [모델 고정]이 같이 써요. 고른 것은 {model} 또는 {new_model}로 돌려줘요.
import { api } from './api.js';
import { h, clear } from './dom.js';
import { listStep } from './consult-extra.js';
import { FAST_MS, REST_MS, endKey, exactModel, keyMeter, modelLine, personal, shotEnded } from './intake-list.js';
import { again, wholeScan } from './paste-everywhere.js';

const WAIT_MS = 120;
const FIND_MS = 10_000;
/** 고르기 칸에서 이만큼 안에 이어 친 글자는 한 낱말이에요(브라우저처럼). */
const WORD_MS = 1_000;
const NEW_KIND = '휴대폰';
let made = 0;

/** 두 번 딸깍한 둘째 것은 안 들어요: 첫 번에 화면이 바뀌면, 그 자리에 새로 온 것이 눌리거나 연 것이 도로 닫혀요. 글쇠로 누르면 detail이 0이에요. */
const once = run => ev => { if (!(ev.detail > 1)) run(ev); };
export const button = (text, attrs, click) => h('button', { type: 'button', ...attrs, on: { click: once(click) } }, text);

/** 글자를 치는 글쇠인지. 한글을 조합하는 중에는 key가 'Process'로 와요. */
export const letter = ev => (ev.key === 'Process' || ev.key.length === 1) && !ev.ctrlKey && !ev.altKey && !ev.metaKey;

/** 칸의 그 자리부터 커서(to)까지가 통째로 한 번 찍은 글인지(wholeScan). */
export const wholeIn = el => (from, to = el.selectionStart, front = '') => wholeScan(el.value.slice(from, to), front);

/**
 * 끝 글쇠가 안 와도 넣게 해요: 조용해지면 app.js가 late()로 찍은 글을 보고(없으면 null), 다 온 글이면 end()를 불러요. 통째로 바코드가 아닌 글은
 * 번호만 적는 칸(only)에서, 빈칸 없이 한 덩어리일 때만이에요: 글을 대신 쳐 주는 프로그램도 있어요.
 */
export function hearLate(keys, el, whole, end, only = false) {
  keys.late = () => {
    const at = keys.fast(keys.last(), whole) ? keys.at(whole) : -1;
    const text = at < 0 ? '' : el.value.slice(at, el.selectionStart);
    return text && (whole(at) || (only && /^\S{7,}$/.test(text))) ? { text, again: again(keys, whole), joined: keys.joined(whole) } : null;
  };
  keys.end = () => {
    const got = keys.late();
    if (got) endKey.told(got.text, keys.last(), keys.pace());
    end();
  };
}

/**
 * 칸에 찍은 것(at부터 커서까지)을 done(true, 시작된 자리, 몇째인지)로 넘겨요. 바로 앞에 끝 글쇠 없이 찍은 것들(left: [시작, 끝, 나머지인지])이 붙어
 * 있으면 그것부터 하나씩 따로 넘겨요: 한 줄로 붙은 번호는 못 읽고 말없이 없어져요. 저절로 먼저 넣은 글의 나머지는 지우기만 해요.
 */
export function eachScan(el, at, left, done) {
  if (!left.length) {
    done(true, at);
    return;
  }
  const caret = to => el.setSelectionRange(to, to);
  const end = el.selectionStart;
  let moved = 0;
  let nth = 0;
  for (const [from, to, torn] of left) {
    const rest = el.value.slice(to + moved);
    el.value = el.value.slice(0, to + moved);
    caret(to + moved);
    if (torn) cutScan(el, from + moved);
    else {
      done(true, from + moved, nth);
      nth += 1;
    }
    moved = el.value.length - to;
    el.value += rest;
  }
  caret(end + moved);
  done(true, at + moved, nth);
}

/**
 * 글 칸의 Enter를 들어요: done(찍개로 친 것인지, 찍은 글이 시작된 자리). 끝에 Tab을 치는 찍개도 있어요. 한글을 조합하는 중의 Enter는
 * 조합이 끝난 뒤에 불러요. 그 뒤에 Enter가 한 번 더 오는 브라우저도 있고 안 오는 브라우저도 있어서, 먼저 온 쪽이 한 번만 불러요.
 * only: 번호만 적는 칸이에요(hearLate).
 */
export function onEnter(el, keys, done, only = false) {
  el.meter = keys;
  let late = null;
  let composing = false;
  const whole = wholeIn(el);
  // 금액 칸의 일곱 자리는 사람이 빨리 친 것일 수 있어서, 느린 찍개로 안 봐요
  const money = () => el.inputMode === 'numeric' || el.classList.contains('money');
  const run = (time, auto = false) => {
    const [fast, at, left] = [keys.fast(time, whole, !auto && !money()), keys.at(whole), keys.left(whole)];
    late = null;
    if (fast) shotEnded(keys.last(), auto ? null : time, keys.pace());
    keys.reset();
    if (fast) eachScan(el, at, left, done);
    else done(fast, at);
  };
  hearLate(keys, el, whole, () => {
    // 조합하던 글자까지 칸에 들어온 뒤에 읽어요. 안 그러면 읽고 비운 칸에 그 글자가 다시 들어와요
    if (composing) { el.blur(); el.focus({ preventScroll: true }); }
    run(keys.last(), true);
  }, only);
  el.addEventListener('compositionstart', () => { composing = true; });
  el.addEventListener('compositionend', () => { composing = false; });
  el.addEventListener('keydown', ev => {
    const enter = ev.key === 'Enter' || (ev.isComposing && ev.code === 'Enter');
    if (enter && (ev.shiftKey || ev.ctrlKey || ev.metaKey)) return;
    if (enter && ev.isComposing) { late = ev.timeStamp; return; }
    // 누르고 있어서 이어지는 글쇠는 찍개가 아니고, 이어지는 Enter는 두 번째 고르기가 아니에요
    if (ev.repeat) {
      keys.reset();
      if (enter) ev.preventDefault();
    } else if (enter || (ev.key === 'Tab' && !ev.shiftKey && keys.fast(ev.timeStamp, whole, !money()))) {
      ev.preventDefault();
      run(ev.timeStamp);
    } else if (letter(ev)) keys.hit(ev.timeStamp, el.selectionStart);
  });
  el.addEventListener('compositionend', () => {
    if (late !== null) setTimeout(() => { if (late !== null) run(late); }, 0);
  });
}

/**
 * 고르기 칸(select)에서 친 글자를 들어요. 브라우저에 맡기면 찍개의 글자가 값을 바꿔서, 잠깐 기다려 보고 사람이 친 것이면 그 글자로 시작하는
 * 줄을 골라요(pick(값)). 찍개의 글과 그런 줄이 없는 글자는 away([글자, 때]들, 커서도 옮길지)로 넘겨요.
 */
export function onLetters(el, { pick, away }) {
  // text: 한 낱말로 이어 친 글자, held: 아직 안 고른 것
  let typed = null;
  let timer = null;
  const rowOf = text => [...el.children].find(o => !o.disabled && o.textContent.toUpperCase().startsWith(text));
  const settle = (move = true) => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    const { text, held } = typed;
    typed.held = [];
    const hit = rowOf(text);
    if (!hit) {
      typed = null;
      away(held, move);
    } else if (hit.value !== el.value) pick(hit.value);
  };
  el.addEventListener('keydown', ev => {
    if (ev.key === 'Shift') return;
    // 한글 자판이면 글쇠의 자리로 봐요
    const key = /^[!-~]$/.test(ev.key) ? ev.key : (/^(?:Key|Digit)(.)$/.exec(ev.code) || [])[1];
    if (!letter(ev) || !key) { settle(); return; }
    const gap = typed ? ev.timeStamp - typed.last : Infinity;
    if (gap < FAST_MS && !ev.repeat) {
      const { held } = typed;
      clearTimeout(timer);
      timer = typed = null;
      away(held, true);
      return;
    }
    ev.preventDefault();
    if (ev.repeat) return;
    if (gap > WORD_MS) typed = { text: '', held: [] };
    typed.text += key.toUpperCase();
    typed.held.push([key, ev.timeStamp]);
    typed.last = ev.timeStamp;
    clearTimeout(timer);
    // 찍개도 첫 글자 뒤에 이만큼은 멈칫해요
    timer = setTimeout(settle, REST_MS);
    // 그 말로 시작하는 줄이 없으면 고르는 글이 아니에요: 느린 찍개의 나머지 글자가 큰 칸에 바로 이어지게 지금 넘겨요
    if (typed.held.length > 1 && !rowOf(typed.text)) settle();
  });
  el.addEventListener('blur', () => settle(false));
}

/** 칸에서 막 찍은 글(시작된 자리부터 커서까지)을 빼서 돌려줘요. 적던 글은 남아요. */
export function cutScan(el, at) {
  const { value, selectionStart: end } = el;
  el.value = `${value.slice(0, at)}${value.slice(end)}`;
  return value.slice(at, end);
}

/** 모델 찾기(3-5). q가 비면 최근에 들어온 차례예요. row(서버에 묻는 한 줄)를 주면 그 줄에 고를 때 글을 기억하는지(keeps)도 와요. */
export async function findModels(q, row = null) {
  if (personal(q)) throw new Error('모델 이름이 아니라서 찾지 않았어요. 손님 정보는 여기에 넣지 말아 주세요');
  const ask = row ? ['POST', '/intake/read', { rows: [row], find: q }] : ['GET', `/intake/models?q=${encodeURIComponent(q)}`, undefined];
  const got = await api(...ask, { timeoutMs: FIND_MS });
  return Array.isArray(got.models) ? got.models : [];
}

/** 글에서 용량만('256기가' → '256G'). 없으면 ''. */
function capacityIn(text) {
  const m = /(\d+)\s*(TB?|테라|GB?|기가)(?![A-Z0-9])/i.exec(String(text || ''));
  return m ? `${m[1]}${/^(T|테)/i.test(m[2]) ? 'T' : 'G'}` : '';
}

/**
 * 고르는 칸 하나.
 * opt.candidates · suggest: 서버가 준 후보와 새 모델의 이름 · 색(3-4). split: 서버가 글을 이름 · 색 · 용량으로 나눈 것. said: 붙인 글(새 모델 칸을
 * 채울 때). canMake: 새 모델을 만들 수 있는지.
 * opt.about(): 찾을 때 findModels에 줄 row. opt.query: 찾기 칸에 처음 적어 둘 글. first: 열자마자 찾을 글(null이면 치기 전에는 안 찾아요). found: 이미 찾아 둔 것.
 * opt.onPick(choice, byKey): 골랐어요. onScan(글): 찾기 칸에 커서가 있을 때 찍개로 찍은 글. onClose(): Esc(없으면 찾던 것만 지워요).
 */
export function pickBox(opt) {
  const id = `it-pick-${made += 1}`;
  const cands = h('div', { class: 'it-cands' });
  const input = h('input', {
    id, type: 'text', class: 'it-q', maxlength: 60, autocomplete: 'off', role: 'combobox', placeholder: '모델 찾기(이름 · 용량 · 색)', 'aria-label': '모델 찾기', 'aria-expanded': 'false', value: opt.query ?? '',
  });
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', `${id}-list`);
  const note = h('span', { class: 'muted', role: 'status' });
  const list = h('div', { id: `${id}-list`, class: 'it-opts', role: 'listbox', 'aria-label': '찾은 모델' });
  const fresh = h('div', { class: 'it-new' });
  const makeBtn = opt.canMake ? button('새 모델 만들기', { class: 'link it-make' }, openNew) : null;
  const el = h('div', { class: 'it-pickbox' }, cands, h('div', { class: 'it-find' }, input, makeBtn), h('div', { class: 'it-found' }, note, list), fresh);
  let { suggest, split } = opt;
  let items = [];
  let at = -1;
  let token = 0;
  let timer = null;
  let busy = false;
  let enter = false;

  function mark(i) {
    at = i;
    [...list.children].forEach((o, k) => {
      o.setAttribute('aria-selected', String(k === i));
      o.classList.toggle('act', k === i);
    });
    if (i < 0) { input.removeAttribute('aria-activedescendant'); return; }
    input.setAttribute('aria-activedescendant', `${id}-o${i}`);
    list.children[i].scrollIntoView({ block: 'nearest' });
  }

  function put(got, text, q = '') {
    items = got;
    note.textContent = text;
    clear(list).append(...got.map((m, i) => h('div', { id: `${id}-o${i}`, class: 'it-opt', role: 'option', 'aria-selected': 'false', on: { click: once(() => opt.onPick({ model: m }, false)) } }, modelLine(m))));
    list.hidden = !got.length;
    input.setAttribute('aria-expanded', String(got.length > 0));
    // 목록의 끝 줄에서 열었으면 찾은 것이 목록 칸 밑에 있어요(밑에 비워 둘 만큼은 style.css의 scroll-margin-bottom)
    if (got.length && document.activeElement === input) input.scrollIntoView({ block: 'nearest' });
    // 적은 글과 다 맞는 것이 하나일 때만 저절로 짚어요. 아니면 Enter 한 번에 엉뚱한 모델이 돼요
    mark(got.indexOf(exactModel(q, got)));
  }

  function reset() {
    token += 1;
    clearTimeout(timer);
    timer = null;
    busy = enter = false;
    put([], '');
  }

  async function find(q) {
    reset();
    const mine = token;
    busy = true;
    note.textContent = '찾고 있어요…';
    let got = [];
    let text = '맞는 모델이 없어요';
    try {
      got = await findModels(q, opt.about && opt.about());
    } catch (e) {
      text = personal(q) ? e.message : `못 찾아봤어요. ${e.message}`;
    }
    if (mine !== token || !el.isConnected) return;
    busy = false;
    const pressed = enter;
    enter = false;
    put(got, got.length ? '' : text, q);
    if (!pressed) return;
    const at = document.activeElement;
    choose();
    // 답을 기다리는 사이 다른 칸으로 갔으면(찍는 중일 수도 있어요) 고른 뒤에도 커서는 그 칸에 있어요(고르는 칸은 고르면 없어져요)
    at.focus();
  }

  function choose() {
    if (timer !== null) { find(input.value.trim()); enter = true; } else if (busy) enter = true;
    else if (at >= 0) opt.onPick({ model: items[at] }, true);
    else if (items.length) {
      mark(0);
      note.textContent = '맞으면 Enter를 한 번 더 눌러 주세요';
    }
  }

  input.addEventListener('input', () => {
    const q = input.value.trim();
    reset();
    if (q) timer = setTimeout(() => { timer = null; find(q); }, WAIT_MS);
  });
  input.addEventListener('keydown', ev => {
    if (ev.isComposing) return;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (items.length) mark(listStep(at, items.length, ev.key));
      else if (!busy && timer === null) find(input.value.trim());
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      if (opt.onClose) { opt.onClose(); return; }
      input.value = '';
      reset();
    }
  });
  // 커서를 여기 둔 채 찍은 글은 목록으로 보내요
  onEnter(input, keyMeter(), (fast, at) => {
    if (!fast) { choose(); return; }
    const said = cutScan(input, at);
    reset();
    opt.onScan(said);
  }, true);

  function openNew() {
    // 새로 만들기로 했으니, 아까 누른 Enter로 늦게 찾은 것을 고르지 않아요
    enter = false;
    const text = (name, title, value) => {
      const box = h('input', { id: `${id}-${name}`, type: 'text', maxlength: name === 'model' ? 120 : 60, autocomplete: 'off', value });
      onEnter(box, keyMeter(), (fast, at) => { if (fast) opt.onScan(cutScan(box, at)); else done(true); });
      box.addEventListener('keydown', ev => {
        if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); clear(fresh); input.focus(); }
      });
      return [box, h('div', {}, h('label', { for: box.id }, title), box)];
    };
    const typed = input.value.trim();
    const parts = split || {};
    const size = capacityIn(parts.capacity || opt.said);
    // 서버가 주는 새 이름(suggest)처럼 이름에도 용량을 넣어요: 다른 화면은 이름과 색만 보여요
    const has = new RegExp(`(?:^|\\D)${parseInt(size, 10)}(?:\\D|$)`).test(parts.model);
    const named = parts.model && (has ? parts.model : `${parts.model} ${size}`.trim());
    const [model, a] = text('model', '모델명', (suggest && suggest.model_name) || named || opt.said || (personal(typed) ? '' : typed));
    const [pet, b] = text('pet', '펫네임', '');
    const [cap, c] = text('cap', '용량', size);
    const [colour, d] = text('colour', '색상', (suggest && suggest.colour) || parts.colour || '');
    const error = h('span', { class: 'error', role: 'status' });
    function done(byKey) {
      const v = [model, pet, cap, colour].map(x => x.value.trim());
      if (!v[0] || !v[3]) {
        error.textContent = '모델명과 색상을 넣어 주세요';
        (v[0] ? colour : model).focus();
        return;
      }
      opt.onPick({ new_model: { model_name: v[0], pet_name: v[1] || null, capacity: v[2] || null, colour: v[3], kind: NEW_KIND } }, byKey);
    }
    clear(fresh).append(h('div', { class: 'fields' }, a, b, c, d), h('div', { class: 'row' }, button('이 모델로', { class: 'primary' }, () => done(false)), button('그만두기', {}, () => { clear(fresh); input.focus(); }), error));
    (model.value && !colour.value ? colour : model).focus();
  }

  /** 서버가 새로 준 후보 · 이름으로 바꿔요(치던 글 · 찾은 것은 그대로). */
  function update(candidates, next, parts) {
    [suggest, split] = [next, parts];
    const sig = JSON.stringify(candidates);
    if (cands.sig === sig) return;
    cands.sig = sig;
    const names = new Map();
    for (const m of candidates || []) {
      const name = modelLine({ ...m, colour: null });
      names.set(name, [...(names.get(name) || []), m]);
    }
    clear(cands).append(...[...names].map(([name, models]) => h('div', { class: 'it-cand-row' }, h('span', { class: 'it-cand-name' }, name),
      models.map(m => button(m.colour || '이 모델', { class: 'chip it-cand', 'aria-label': modelLine(m) }, ev => opt.onPick({ model: m }, !ev.detail))))));
    cands.hidden = !names.size;
  }

  update(opt.candidates, suggest, split);
  put(opt.found || [], '', opt.query);
  // 화면에 붙은 뒤에 찾아요: 떨어진 칸의 답은 버려요
  if (!opt.found && typeof opt.first === 'string') queueMicrotask(() => find(opt.first));
  return { el, input, update };
}
