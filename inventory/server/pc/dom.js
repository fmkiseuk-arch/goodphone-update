// 화면 만들기 도구. 서버·사람이 준 글은 모두 글 마디(textContent)로만 넣어요. 속성은 정해 둔 이름만 받아요.

const PLAIN_ATTRS = new Set([
  'class', 'id', 'type', 'name', 'placeholder', 'title', 'alt', 'for', 'maxlength',
  'inputmode', 'autocomplete', 'rows', 'min', 'max', 'aria-label', 'aria-pressed', 'aria-hidden', 'aria-expanded', 'aria-selected', 'aria-modal', 'role',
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

/**
 * 비밀번호 칸의 autocomplete 값(점검 PCADMIN-3 · WEBREAL-1). 'off'면 크롬과 엣지가 그래도 '비밀번호를 저장할까요?'를 묻고, 누가
 * 저장하면 같이 쓰는 PC에서 다음 사람이 [로그인]만 눌러도 앞 사람으로 들어가요. 한 번 쓰는 번호 칸이면 묻지 않아요. 글자를
 * 가리는 것(type password)은 그대로 둬요.
 */
export const PIN_AUTOCOMPLETE = 'one-time-code';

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

/**
 * 글 한 줄을 물어요: [확인]이면 앞뒤 빈칸을 뺀 글, [취소]면 null. 빈 글이면 [확인]이 안 눌려요(opts.optional이면 돼요).
 * opts.choices(글 목록)가 있으면 칸 아래에 사유 단추를 둬요: 누르면 칸을 그 글로 채우기만 하고(보내지 않아요) 칸에 초점을 줘요.
 */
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
    const choices = (opts.choices || []).length
      ? h('div', { class: 'ask-choices' }, opts.choices.map(text => h('button', {
        type: 'button', class: 'chip',
        on: {
          click: () => {
            input.value = text;
            sync();
            input.focus();
          },
        },
      }, text)))
      : null;
    dlg.append(
      h('p', { class: 'ask-title' }, title),
      h('label', { for: 'ask-text' }, opts.label ?? title),
      input,
      ...(choices ? [choices] : []),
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

/** 단추 가운데 하나를 골라요: 누른 단추의 값, [취소]면 null. options는 [값, 글] 줄들이에요. */
export function askChoice(title, options) {
  return modal((dlg, done) => {
    dlg.append(
      h('p', { class: 'ask-title' }, title),
      h('div', { class: 'ask-choices' }, options.map(([value, text]) =>
        h('button', { type: 'button', class: 'primary', on: { click: () => done(value) } }, text))),
      h('div', { class: 'buttons' }, h('button', { type: 'button', on: { click: () => done(null) } }, '취소')),
    );
  });
}

/**
 * 누른 일(fn)이 끝날 때까지 다시 누른 것을 무시해요(점검 HANDOFFICE-6: 빨리 두 번 누르면 물음 창이 겹쳐 뜨거나, 된 바로 뒤에 '지금
 * 상태에서는 할 수 없어요'가 나왔어요). 단추 여러 개가 같은 것을 나눠 쓰면 서로도 막아요. 끝나면(틀려도) 다시 누를 수 있어요.
 */
export function once(fn) {
  let busy = false;
  return async arg => {
    if (busy) return;
    busy = true;
    try {
      await fn(arg);
    } finally {
      busy = false;
    }
  };
}

/** 받은 파일(Blob)을 내려받아요: 숨은 링크를 한 번 누르고 1분 뒤 주소를 버려요. */
export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', {});
  a.hidden = true;
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** 잠깐(4초) 뜨는 알림. 4초 안에 이어 뜨면 앞 알림을 지우지 않고 위로 쌓아요(style.css의 .toast): 앞 글도 끝까지 읽을 수 있어요. */
export function toast(text) {
  const el = h('div', { class: 'toast' }, text);
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

// 안 들어간 찍기를 알리는 소리. 찍는 사람은 상자를 봐서 화면의 글을 못 봐요. 잘 들어간 것은 조용해요.
const BUZZ_KEY = 'gp.pc.buzz';
let muted = null; // 브라우저 기억이 막힌 PC에서는 이 화면을 여는 동안만 기억해요
let ear = null;
/** 소리를 켜 뒀는지. 처음엔 켜져 있어요. */
export function buzzOn() {
  try {
    return !(muted ?? localStorage.getItem(BUZZ_KEY) === 'off');
  } catch {
    return true;
  }
}
/** 켜거나 꺼요(이 PC에 기억해요). */
export function buzzSet(on) {
  muted = !on;
  try {
    localStorage.setItem(BUZZ_KEY, on ? 'on' : 'off');
    muted = null;
  } catch {
    // muted로 기억해요
  }
}
/** 낮고 짧게(0.2초) 울려요. 소리를 못 내는 PC에서는 아무 일도 안 해요. */
export function buzz() {
  if (!buzzOn()) return;
  try {
    ear ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ear.state === 'suspended') ear.resume().catch(() => {});
    const [tone, soft, now] = [ear.createOscillator(), ear.createGain(), ear.currentTime];
    tone.type = 'square';
    tone.frequency.value = 170;
    soft.gain.setValueAtTime(0.15, now);
    soft.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    tone.connect(soft).connect(ear.destination);
    tone.start(now);
    tone.stop(now + 0.2);
  } catch {
    // 소리 장치가 없거나 막힌 PC예요
  }
}

/**
 * 표 한 줄의 '고친 칸' 표시: pairs는 [칸, 저장한 값과 다른지] 짝이에요. 칸이 바뀔 때마다 그 칸에 `changed`, 줄에 `dirty`를
 * 맞추고 거품 이벤트 `gp-dirty`를 보내요. 돌려주는 함수를 부르면 지금 값으로 다시 맞춰요.
 */
export function rowDirty(tr, pairs) {
  const sync = () => {
    let any = false;
    for (const [input, isChanged] of pairs) {
      const on = Boolean(isChanged());
      input.classList.toggle('changed', on);
      any = any || on;
    }
    tr.classList.toggle('dirty', any);
    tr.dispatchEvent(new CustomEvent('gp-dirty', { bubbles: true }));
  };
  for (const [input] of pairs) {
    input.addEventListener('input', sync);
    input.addEventListener('change', sync);
  }
  return sync;
}

/** box 안 고친 줄(`tr.dirty`) 수로 note 글을 맞춰요: '저장 안 한 줄 n개', 없으면 ''. 수를 돌려줘요. */
export function dirtyNote(box, note) {
  const n = box.querySelectorAll('tr.dirty').length;
  note.textContent = n ? `저장 안 한 줄 ${n}개` : '';
  return n;
}
