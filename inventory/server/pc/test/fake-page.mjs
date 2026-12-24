// 시험용 가짜 화면(시험 파일이 아니에요): 이벤트가 창 → 마디 → 창으로 지나가는 차례, 커서, 창(dialog), 고르기 칸까지 브라우저처럼 해요.
// 진짜 서버는 부르지 않아요. page.server(method, path, body)가 {status, data}로 답해요.
import assert from 'node:assert/strict';

/** 선택자 하나('tag' · '.cls' · '#id' · '[data-x="v"]')나 빈칸으로 이은 것(' ' 안쪽)이 맞는지. */
function matches(node, sel) {
  const parts = sel.trim().split(/\s+/);
  if (!one(node, parts.pop())) return false;
  let at = node.parent;
  while (parts.length) {
    while (at && !one(at, parts[parts.length - 1])) at = at.parent;
    if (!at) return false;
    parts.pop();
    at = at.parent;
  }
  return true;
}
function one(node, sel) {
  if (node.tag === '#text' || node.tag === '#document') return false;
  const m = sel.match(/^([a-z0-9]*)((?:[.#][\w-]+)*)((?:\[[^\]]+\])*)$/);
  if (!m) throw new Error(`가짜 화면이 모르는 선택자예요: ${sel}`);
  if (m[1] && node.tag !== m[1]) return false;
  for (const part of m[2].match(/[.#][\w-]+/g) || []) {
    if (part[0] === '.' ? !node.classList.contains(part.slice(1)) : node.attrs.id !== part.slice(1)) return false;
  }
  for (const part of m[3].match(/\[[^\]]+\]/g) || []) {
    const [, attr, value] = part.match(/^\[([\w-]+)(?:="?([^"]*)"?)?\]$/);
    if (attr === 'open' || attr === 'hidden') { if (!node[attr]) return false; continue; }
    if (!(attr in node.attrs) || (value !== undefined && node.attrs[attr] !== value)) return false;
  }
  return true;
}

export class FakeEvent {
  constructor(type, more = {}) {
    Object.assign(this, { bubbles: false, cancelable: true, defaultPrevented: false, stopped: 0, target: null, timeStamp: 0 }, more, { type });
  }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.stopped = Math.max(this.stopped, 1); }
  stopImmediatePropagation() { this.stopped = 2; }
}

/** 이벤트를 듣는 것: 창 · 문서 · 마디가 같이 써요. */
class Target {
  constructor() { this.heard = []; }
  addEventListener(type, fn, opt) { this.heard.push({ type, fn, capture: opt === true || Boolean(opt && opt.capture) }); }
  removeEventListener(type, fn) { this.heard = this.heard.filter(x => x.type !== type || x.fn !== fn); }
  tell(ev, capture) {
    ev.currentTarget = this;
    for (const x of [...this.heard]) {
      if (x.type !== ev.type || (capture !== null && x.capture !== capture)) continue;
      x.fn(ev);
      if (ev.stopped === 2) return;
    }
  }
  dispatchEvent(ev) {
    ev.target = this;
    const path = [];
    for (let n = this.up; n; n = n.up) path.push(n);
    for (const n of [...path].reverse()) { n.tell(ev, true); if (ev.stopped) return !ev.defaultPrevented; }
    this.tell(ev, null);
    if (ev.bubbles) for (const n of path) { if (ev.stopped) break; n.tell(ev, false); }
    return !ev.defaultPrevented;
  }
}

export class FakeNode extends Target {
  constructor(tag, text = null) {
    super();
    Object.assign(this, { tag, text, kids: [], attrs: {}, parent: null, said: '', selectionStart: 0, selectionEnd: 0, disabled: false, hidden: false, open: false, checked: false, readOnly: false, selected: false, scrolled: 0 });
    const node = this;
    this.style = {};
    this.classList = {
      contains: name => (node.attrs.class || '').split(/\s+/).includes(name),
      add: (...names) => names.forEach(n => node.classList.toggle(n, true)),
      remove: (...names) => names.forEach(n => node.classList.toggle(n, false)),
      toggle(name, on = !node.classList.contains(name)) {
        const list = (node.attrs.class || '').split(/\s+/).filter(x => x && x !== name);
        if (on) list.push(name);
        node.attrs.class = list.join(' ');
        return on;
      },
    };
    this.dataset = new Proxy({}, { get: (_, key) => node.attrs[`data-${String(key).replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`] });
  }
  get up() { return this.parent || (this === globalThis.document.body ? globalThis.document : null); }
  get children() { return this.kids.filter(k => k.tag !== '#text'); }
  get childNodes() { return this.kids; }
  get firstChild() { return this.kids[0] ?? null; }
  get options() { return this.all().filter(n => n.tag === 'option'); }
  get selectedIndex() { return this.options.findIndex(o => o.value === this.said); }
  set selectedIndex(i) { this.said = this.options[i] ? this.options[i].value : ''; }
  get value() {
    if (this.tag === 'option') return this.attrs.value ?? this.textContent;
    if (this.tag === 'select' && !this.options.some(o => o.value === this.said)) return (this.options.find(o => o.selected) || this.options[0] || { value: '' }).value;
    return this.said;
  }
  set value(v) {
    if (this.tag === 'option') { this.attrs.value = String(v); return; }
    this.said = String(v);
    this.selectionStart = this.selectionEnd = this.said.length;
  }
  /** 커서 자리에 글을 넣어요(고른 글은 바뀌어요). 칸의 maxlength를 지켜요. */
  put(text) {
    const [from, to] = [this.selectionStart, this.selectionEnd];
    const next = `${this.said.slice(0, from)}${text}${this.said.slice(to)}`;
    const max = Number(this.attrs.maxlength) || Infinity;
    this.said = next.slice(0, max);
    this.setSelectionRange(Math.min(from + text.length, this.said.length), Math.min(from + text.length, this.said.length));
  }
  setRangeText(text, from, to) { this.setSelectionRange(from, to); this.put(text); }
  /** 자리는 재지 않아요: 모두 화면 안에 있는 것으로 봐요. */
  getBoundingClientRect() { return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }; }
  get tagName() { return this.tag.toUpperCase(); }
  get id() { return this.attrs.id ?? ''; }
  set id(v) { this.attrs.id = v; }
  get type() { return this.attrs.type ?? (this.tag === 'input' ? 'text' : ''); }
  get className() { return this.attrs.class ?? ''; }
  set className(v) { this.attrs.class = v; }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  removeAttribute(key) { delete this.attrs[key]; }
  getAttribute(key) { return this.attrs[key] ?? null; }
  hasAttribute(key) { return key in this.attrs; }
  insertBefore(child, before) {
    if (child.parent) child.parent.removeChild(child);
    child.parent = this;
    const at = before ? this.kids.indexOf(before) : -1;
    if (at < 0) this.kids.push(child);
    else this.kids.splice(at, 0, child);
    return child;
  }
  appendChild(child) { return this.insertBefore(child, null); }
  append(...kids) { for (const kid of kids) this.appendChild(kid instanceof FakeNode ? kid : new FakeNode('#text', String(kid))); }
  prepend(...kids) { for (const kid of kids.reverse()) this.insertBefore(kid instanceof FakeNode ? kid : new FakeNode('#text', String(kid)), this.kids[0] ?? null); }
  after(...kids) { const { parent } = this; const next = parent.kids[parent.kids.indexOf(this) + 1] ?? null; for (const kid of kids) parent.insertBefore(kid instanceof FakeNode ? kid : new FakeNode('#text', String(kid)), next); }
  removeChild(child) {
    this.kids = this.kids.filter(c => c !== child);
    child.parent = null;
    const at = globalThis.document.activeElement;
    if (at && (at === child || child.contains(at))) globalThis.document.activeElement = globalThis.document.body;
    return child;
  }
  remove() { if (this.parent) this.parent.removeChild(this); }
  replaceChildren(...kids) {
    for (const c of [...this.kids]) this.removeChild(c);
    this.append(...kids);
  }
  contains(other) {
    for (let n = other; n; n = n.parent) if (n === this) return true;
    return false;
  }
  matches(sel) { return sel.split(',').some(s => matches(this, s)); }
  closest(sel) {
    for (let n = this; n; n = n.parent) if (n.matches(sel)) return n;
    return null;
  }
  get isConnected() { return globalThis.document.body.contains(this); }
  get parentNode() { return this.parent; }
  get parentElement() { return this.parent; }
  get nextSibling() { return this.parent ? this.parent.kids[this.parent.kids.indexOf(this) + 1] ?? null : null; }
  get previousSibling() { return this.parent ? this.parent.kids[this.parent.kids.indexOf(this) - 1] ?? null : null; }
  get textContent() { return this.text !== null ? this.text : this.kids.map(c => c.textContent).join(''); }
  set textContent(value) {
    if (this.tag === '#text') { this.text = String(value); return; }
    this.replaceChildren(...(String(value) === '' ? [] : [String(value)]));
  }
  focus() {
    const doc = globalThis.document;
    if (!this.isConnected || this.disabled || doc.activeElement === this) return;
    if (doc.activeElement instanceof FakeNode) doc.activeElement.blur();
    doc.activeElement = this;
    this.dispatchEvent(new FakeEvent('focusin', { bubbles: true }));
  }
  /** 고친 글이 있으면 떠날 때 change가 와요. */
  blur() {
    const doc = globalThis.document;
    if (doc.activeElement !== this || this === doc.body) return;
    doc.activeElement = doc.body;
    if (this.edited) { this.edited = false; this.dispatchEvent(new FakeEvent('change', { bubbles: true })); }
    this.dispatchEvent(new FakeEvent('blur'));
  }
  select() { this.setSelectionRange(0, this.said.length); }
  setSelectionRange(from, to) { this.selectionStart = from; this.selectionEnd = to; }
  scrollIntoView() { this.scrolled += 1; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  click() { if (!this.disabled) this.dispatchEvent(new FakeEvent('click', { bubbles: true, detail: 0 })); }
  all() { return this.kids.flatMap(c => [c, ...c.all()]); }
  querySelectorAll(sel) { return this.all().filter(n => n.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}

const storage = () => {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => { m.delete(k); }, dump: () => [...m.entries()].flat().join('\n') };
};

const CODES = { ' ': 'Space', Enter: 'Enter', Tab: 'Tab', '-': 'Minus', '.': 'Period', '/': 'Slash', '%': 'Digit5', '$': 'Digit4', '+': 'Equal' };
const codeOf = key => CODES[key] || (/^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key);

/** 브라우저 흉내를 켜요. 끝나면 page.off()로 꺼요. */
export function fakePage() {
  const names = ['document', 'window', 'location', 'history', 'Node', 'Event', 'CustomEvent', 'fetch', 'CSS', 'Image', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'sessionStorage', 'localStorage', 'performance'];
  const keep = Object.fromEntries(names.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const set = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  const win = new Target();
  const doc = new FakeNode('#document');
  const body = new FakeNode('body');
  Object.defineProperty(doc, 'up', { value: win });
  Object.assign(doc, {
    body, documentElement: new FakeNode('html'), activeElement: body, title: '', visibilityState: 'visible',
    createElement: tag => new FakeNode(tag),
    createTextNode: text => new FakeNode('#text', text),
    querySelector: sel => body.querySelector(sel),
    querySelectorAll: sel => body.querySelectorAll(sel),
    getElementById: id => body.querySelector(`#${id}`),
    hasFocus: () => true,
  });
  Object.assign(win, { scrollX: 0, scrollY: 0, scrollTo() {}, open: () => null });
  let hash = '';
  const place = { pathname: '/pc/', search: '', reload() {}, get hash() { return hash; }, set hash(v) { const next = v === '' || v[0] === '#' ? v : `#${v}`; if (next === hash) return; hash = next; setImmediate(() => win.dispatchEvent(new FakeEvent('hashchange'))); } };
  const timers = new Map();
  let nextTimer = 1;
  const page = {
    win, doc, body, timers, calls: [], copied: [], clip: true,
    server: () => ({ status: 404, data: { error: { code: 'not_found', message: '없어요' } } }),
    $: sel => body.querySelector(sel),
    $$: sel => body.querySelectorAll(sel),
    text: sel => (page.$(sel) ? page.$(sel).textContent : null),
    toasts: () => page.$$('.toast').map(n => n.textContent),
    hash: () => hash,
    posts: path => page.calls.filter(c => c.method !== 'GET' && (!path || c.path === path)),
    button: (text, inside = body) => inside.all().filter(n => n.tag === 'button' && n.textContent === text && !page.unseen(n)).pop() ?? null,
    unseen: el => { for (let n = el; n; n = n.parent) if (n.hidden) return true; return false; },
    settle: async (n = 40) => { for (let i = 0; i < n; i += 1) await new Promise(done => setImmediate(done)); },
    /** ms가 지난 것처럼 그 안의 타이머를 모두 울려요. */
    ring: async (ms = 1000) => { page.clock += ms; for (const [id, t] of [...timers]) if (t.ms <= ms) { timers.delete(id); t.fn(); } await page.settle(); },
    clock: 10_000,
    fire: (el, type, more = {}) => { const ev = new FakeEvent(type, { bubbles: true, timeStamp: page.clock, ...more }); el.dispatchEvent(ev); return ev; },
    /** 글쇠 하나(누르고 떼기). gap = 앞 글쇠와의 사이(ms). 막지 않았으면 브라우저가 할 일도 해요. */
    key: (key, gap = 200, more = {}) => {
      page.clock += gap;
      const at = doc.activeElement;
      const init = { key, code: codeOf(key), repeat: false, isComposing: false, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...more };
      const ev = page.fire(at, 'keydown', init);
      if (!ev.defaultPrevented && !init.ctrlKey) typed(doc.activeElement, key);
      page.fire(doc.activeElement, 'keyup', init);
      return ev;
    },
    /** 찍개: 5ms마다 치고 Enter. */
    scan: (text, end = 'Enter', gap = 5) => { page.clock += 1000; return [...text, ...(end ? [end] : [])].map(c => page.key(c, gap)); },
    /** 사람 손: 180ms마다. */
    hand: text => [...text].map(c => page.key(c === '\n' ? 'Enter' : c, 180)),
    paste: async (text, el = doc.activeElement, files = []) => {
      const ev = page.fire(el, 'paste', { clipboardData: { getData: t => (/^text(?:\/plain)?$/.test(t) ? text : ''), files, types: text ? ['text/plain'] : ['Files'] } });
      if (!ev.defaultPrevented && text && ['input', 'textarea'].includes(el.tag)) {
        el.put(el.tag === 'input' ? text.replace(/[\r\n]/g, '') : text);
        el.edited = true;
        page.fire(el, 'input', { inputType: 'insertFromPaste' });
      }
      await page.settle();
      return ev;
    },
    click: async el => {
      assert.ok(el, '누를 것이 없어요');
      assert.ok(!el.disabled, `잠긴 단추예요: ${el.textContent}`);
      page.fire(el, 'pointerdown');
      if (['button', 'input', 'select', 'textarea', 'a'].includes(el.tag)) el.focus();
      if (el.type === 'checkbox') { el.checked = !el.checked; page.fire(el, 'change'); }
      page.fire(el, 'click', { detail: 1 });
      if (el.tag === 'a' && el.attrs.href) place.hash = el.attrs.href;
      await page.settle();
    },
    choose: async (el, value) => { el.focus(); el.value = value; page.fire(el, 'change'); await page.settle(); },
    write: async (el, text) => { el.focus(); el.value = text; el.edited = true; page.fire(el, 'input', { inputType: 'insertText' }); await page.settle(); },
    dialog: () => page.$$('dialog[open]').pop() ?? null,
    off: () => {
      for (const k of names) if (keep[k]) Object.defineProperty(globalThis, k, keep[k]); else delete globalThis[k];
      if (nav) Object.defineProperty(globalThis, 'navigator', nav);
    },
  };
  /** 막지 않은 글쇠를 브라우저가 하는 대로 해요: 단추 누르기, 글 넣기, 고르기 칸에서 첫 글자로 고르기. */
  function typed(el, key) {
    if (el.tag === 'button' || el.tag === 'a') { if (key === 'Enter' || (key === ' ' && el.tag === 'button')) el.click(); return; }
    if (el.tag === 'select' && key.length === 1) {
      const hit = el.options.find(o => o.textContent.toUpperCase().startsWith(key.toUpperCase()));
      if (hit && hit.value !== el.value) { el.value = hit.value; page.fire(el, 'change'); }
      return;
    }
    const enter = key === 'Enter';
    if (enter && el.tag === 'input' && el.edited) { el.edited = false; page.fire(el, 'change'); return; }
    if (el.tag === 'textarea' ? key.length > 1 && !enter : el.tag !== 'input' || key.length > 1 || el.type === 'checkbox') return;
    el.put(enter ? '\n' : key);
    el.edited = true;
    page.fire(el, 'input', { inputType: enter ? 'insertLineBreak' : 'insertText' });
  }
  set('document', doc);
  set('window', win);
  set('location', place);
  set('history', { replaceState: (_, __, to) => { hash = to.includes('#') ? to.slice(to.indexOf('#')) : ''; } });
  set('Node', FakeNode);
  set('Event', FakeEvent);
  set('CustomEvent', FakeEvent);
  set('CSS', { escape: String });
  set('performance', { now: () => page.clock }); // 바쁜 기계에서도 시험이 같게 돌아요
  set('Image', function Image() { return new FakeNode('img'); });
  set('sessionStorage', storage());
  set('localStorage', storage());
  set('setTimeout', (fn, ms = 0) => { timers.set(nextTimer, { fn, ms }); return nextTimer++; });
  set('clearTimeout', id => { timers.delete(id); });
  set('setInterval', () => 0);
  set('clearInterval', () => {});
  set('navigator', { clipboard: { writeText: async text => { if (!page.clip) throw new Error('막힘'); page.copied.push(text); } } });
  Object.assign(win, { sessionStorage: globalThis.sessionStorage, localStorage: globalThis.localStorage });
  set('fetch', async (url, init) => {
    const call = { method: init.method, path: decodeURIComponent(url.replace('/pc/api', '')), body: init.body === undefined ? undefined : JSON.parse(init.body) };
    page.calls.push(call);
    const r = await page.server(call.method, call.path, call.body);
    if (r === null) throw new TypeError('fetch failed');
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.data };
  });
  return page;
}
