// 화면 만들기 도구. 서버·사람이 준 글은 모두 글 마디(textContent)로만 넣어요. 속성은 정해 둔 이름만 받아요.

const PLAIN_ATTRS = new Set([
  'class', 'id', 'type', 'name', 'placeholder', 'title', 'alt', 'for', 'maxlength',
  'inputmode', 'autocomplete', 'rows', 'aria-label', 'aria-pressed', 'aria-hidden', 'aria-expanded', 'aria-selected', 'aria-modal', 'role',
]);
const BOOL_ATTRS = new Set(['disabled', 'checked', 'selected']);

function setAttr(el, key, value) {
  if (value === null || value === undefined || value === false) return;
  if (PLAIN_ATTRS.has(key) || key.startsWith('data-')) {
    el.setAttribute(key, String(value));
  } else if (BOOL_ATTRS.has(key)) {
    el[key] = Boolean(value);
  } else if (key === 'value') {
    el.value = String(value);
  } else if (key === 'href') {
    const v = String(value);
    if (!v.startsWith('#') && !v.startsWith('/pc/')) throw new Error(`받지 않는 주소예요: href`);
    el.setAttribute('href', v);
  } else if (key === 'src') {
    const v = String(value);
    if (!v.startsWith('/pc/')) throw new Error(`받지 않는 주소예요: src`);
    el.setAttribute('src', v);
  } else {
    throw new Error(`받지 않는 속성이에요: ${key}`);
  }
}

function append(el, child) {
  if (child === null || child === undefined || child === false) return;
  if (Array.isArray(child)) {
    for (const c of child) append(el, c);
  } else if (child instanceof Node) {
    el.appendChild(child);
  } else {
    el.appendChild(document.createTextNode(String(child)));
  }
}

/** 요소 하나: h('button', {class: 'x', on: {click: fn}}, '글', …). */
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key === 'on') {
      for (const [type, fn] of Object.entries(value || {})) el.addEventListener(type, fn);
    } else {
      setAttr(el, key, value);
    }
  }
  append(el, children);
  return el;
}

/** 자식을 모두 지워요. */
export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

/** 대화 상자를 띄우고, 닫히면 지워요. done(value)로 답을 정해요. */
function modal(build) {
  return new Promise(resolve => {
    let answered = false;
    const dlg = h('dialog', { class: 'ask' });
    const done = value => {
      if (answered) return;
      answered = true;
      if (dlg.open) dlg.close();
      dlg.remove();
      resolve(value);
    };
    dlg.addEventListener('cancel', ev => {
      ev.preventDefault();
      done(null);
    });
    build(dlg, done);
    document.body.appendChild(dlg);
    dlg.showModal();
  });
}

/** 글 한 줄을 물어요: [확인]이면 앞뒤 빈칸을 뺀 글, [취소]면 null. 빈 글이면 [확인]이 안 눌려요(opts.optional이면 돼요). */
export function askText(title, opts = {}) {
  const max = opts.max ?? 200;
  return modal((dlg, done) => {
    const input = h('input', {
      id: 'ask-text', type: 'text', maxlength: max, autocomplete: 'off', value: opts.value ?? '',
    });
    const ok = h('button', { type: 'button', class: 'primary' }, '확인');
    // optional이면 빈 글로도 [확인]이 되고 ''를 돌려줘요.
    const sync = () => { ok.disabled = !opts.optional && input.value.trim() === ''; };
    const submit = () => {
      const v = input.value.trim();
      if (v !== '' || opts.optional) done(v);
    };
    input.addEventListener('input', sync);
    input.addEventListener('keydown', ev => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        submit();
      }
    });
    ok.addEventListener('click', submit);
    sync();
    dlg.append(
      h('p', { class: 'ask-title' }, title),
      h('label', { for: 'ask-text' }, opts.label ?? title),
      input,
      h('div', { class: 'buttons' },
        h('button', { type: 'button', on: { click: () => done(null) } }, '취소'),
        ok),
    );
    queueMicrotask(() => input.focus());
  });
}

/** 예·아니요를 물어요. */
export function askYes(question) {
  return modal((dlg, done) => {
    dlg.append(
      h('p', { class: 'ask-title' }, question),
      h('div', { class: 'buttons' },
        h('button', { type: 'button', on: { click: () => done(false) } }, '아니요'),
        h('button', { type: 'button', class: 'primary', on: { click: () => done(true) } }, '예')),
    );
  }).then(v => v === true);
}

/** 목록에서 하나를 골라요: [확인]이면 고른 값, [취소]면 null. options는 [값, 글] 줄들이에요. */
export function askPick(title, options, current) {
  return modal((dlg, done) => {
    const sel = h('select', { id: 'ask-pick' }, options.map(([value, text]) => h('option', { value }, text)));
    if (current !== undefined && current !== null) sel.value = String(current);
    dlg.append(
      h('p', { class: 'ask-title' }, title),
      h('label', { for: 'ask-pick' }, title),
      sel,
      h('div', { class: 'buttons' },
        h('button', { type: 'button', on: { click: () => done(null) } }, '취소'),
        h('button', { type: 'button', class: 'primary', on: { click: () => done(sel.value) } }, '확인')),
    );
    queueMicrotask(() => sel.focus());
  });
}

/** 화면 아래에 잠깐(4초) 띄우는 글. */
export function toast(text) {
  const el = h('div', { class: 'toast' }, text);
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}
