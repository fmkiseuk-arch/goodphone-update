// [입고하기] 화면을 가짜 화면 · 가짜 서버로 눌러 봐요: 붙이기 · 찍개 · 모델 고르기 · 넣기 · 놓치지 않기. 진짜 서버는 부르지 않아요.
// 서버 답은 약속(2026-12-23-paste-intake-design.md 3-3 ~ 3-7)의 모양 그대로예요. 값은 모두 지어낸 것이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderIntake, intakeClear, reader } from '../view-intake.js';

// ───────── 가짜 화면 ─────────

/** 선택자 하나('tag' · '.cls' · '#id' · 'tag[data-x="v"]')가 맞는지. */
function matches(node, sel) {
  if (node.tag === '#text') return false;
  const m = sel.match(/^([a-z0-9]*)((?:[.#][\w-]+)*)(?:\[([\w-]+)(?:="([^"]*)")?\])?$/);
  if (!m) throw new Error(`가짜 화면이 모르는 선택자예요: ${sel}`);
  const [, tag, rest, attr, value] = m;
  if (tag && node.tag !== tag) return false;
  for (const part of rest.match(/[.#][\w-]+/g) || []) {
    if (part[0] === '.' && !node.classList.contains(part.slice(1))) return false;
    if (part[0] === '#' && node.attrs.id !== part.slice(1)) return false;
  }
  if (attr === 'open' || attr === 'hidden') return node[attr];
  if (attr && !(attr in node.attrs)) return false;
  return !(attr && value !== undefined && node.attrs[attr] !== value);
}

/** 가짜 화면 마디. 커서(activeElement) · 떼어 내면 커서를 잃음 · 이벤트가 위로 올라감까지 브라우저처럼 해요. */
class FakeNode {
  constructor(tag, text = null) {
    Object.assign(this, { tag, text, children: [], attrs: {}, handlers: {}, parent: null, said: '', selectionStart: 0, selectionEnd: 0, value: '', disabled: false, hidden: false, open: false, checked: false, tabIndex: 0, files: [], scrolled: 0 });
    const node = this;
    this.style = {};
    this.classList = {
      contains: name => (node.attrs.class || '').split(/\s+/).includes(name),
      add: name => node.classList.toggle(name, true),
      remove: name => node.classList.toggle(name, false),
      toggle(name, on = !node.classList.contains(name)) {
        const list = (node.attrs.class || '').split(/\s+/).filter(x => x && x !== name);
        if (on) list.push(name);
        node.attrs.class = list.join(' ');
      },
    };
    this.dataset = new Proxy({}, {
      get: (_, key) => node.attrs[`data-${String(key).replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`],
    });
  }
  /** 글이 바뀌면 커서는 끝으로 가요. */
  get value() { return this.said; }
  set value(v) {
    if (v === this.said) return;
    this.said = v;
    this.selectionStart = this.selectionEnd = String(v).length;
  }
  /** 커서 자리에 글을 넣어요(고른 글은 바뀌어요). */
  put(text) {
    const [from, to] = [this.selectionStart, this.selectionEnd];
    this.value = `${this.value.slice(0, from)}${text}${this.value.slice(to)}`;
    this.setSelectionRange(from + text.length, from + text.length);
  }
  get tagName() { return this.tag.toUpperCase(); }
  get id() { return this.attrs.id ?? ''; }
  get type() { return this.attrs.type ?? ''; }
  get className() { return this.attrs.class ?? ''; }
  set className(v) { this.attrs.class = v; }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  removeAttribute(key) { delete this.attrs[key]; }
  getAttribute(key) { return this.attrs[key] ?? null; }
  hasAttribute(key) { return key in this.attrs; }
  addEventListener(type, fn) { (this.handlers[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.handlers[type] = (this.handlers[type] || []).filter(f => f !== fn); }
  dispatchEvent(ev) {
    if (!ev.target) ev.target = this;
    ev.currentTarget = this;
    for (const fn of this.handlers[ev.type] || []) fn(ev);
    const up = this.parent || (this === globalThis.document.body ? globalThis.document : null);
    if (ev.bubbles && !ev.stopped && up) up.dispatchEvent(ev);
    return !ev.defaultPrevented;
  }
  insertBefore(child, before) {
    if (child.parent) child.parent.removeChild(child);
    child.parent = this;
    const at = before ? this.children.indexOf(before) : -1;
    if (at < 0) this.children.push(child);
    else this.children.splice(at, 0, child);
    return child;
  }
  appendChild(child) { return this.insertBefore(child, null); }
  append(...kids) { for (const kid of kids) this.appendChild(kid instanceof FakeNode ? kid : new FakeNode('#text', String(kid))); }
  removeChild(child) {
    this.children = this.children.filter(c => c !== child);
    child.parent = null;
    const at = globalThis.document.activeElement;
    if (at && (at === child || child.contains(at))) globalThis.document.activeElement = globalThis.document.body;
  }
  remove() { if (this.parent) this.parent.removeChild(this); }
  replaceChildren(...kids) {
    for (const c of [...this.children]) this.removeChild(c);
    this.append(...kids);
  }
  replaceWith(kid) {
    const p = this.parent;
    p.insertBefore(kid, this);
    p.removeChild(this);
  }
  contains(other) {
    for (let n = other; n; n = n.parent) if (n === this) return true;
    return false;
  }
  closest(sel) {
    for (let n = this; n; n = n.parent) if (n.attrs && matches(n, sel)) return n;
    return null;
  }
  get isConnected() { return globalThis.document.body.contains(this); }
  get parentNode() { return this.parent; }
  get childNodes() { return this.children; }
  get firstChild() { return this.children[0] ?? null; }
  get textContent() { return this.text !== null ? this.text : this.children.map(c => c.textContent).join(''); }
  set textContent(value) {
    if (this.tag === '#text') { this.text = String(value); return; }
    this.replaceChildren(...(String(value) === '' ? [] : [new FakeNode('#text', String(value))]));
  }
  get off() { for (let n = this; n; n = n.parent) if (n.hidden) return true; return this.disabled; }
  /** 커서가 옮겨 가면 있던 칸에 blur가 와요(그동안은 아무 데도 없어요). 그때 다른 칸으로 옮겼으면 그쪽이 이겨요. */
  focus() {
    const doc = globalThis.document;
    if (!this.isConnected || this.off || doc.activeElement === this) return;
    if (doc.activeElement instanceof FakeNode) doc.activeElement.blur();
    if (doc.activeElement === doc.body) doc.activeElement = this;
  }
  blur() {
    const doc = globalThis.document;
    if (doc.activeElement !== this || this === doc.body) return;
    doc.activeElement = doc.body;
    this.dispatchEvent(makeEvent('blur', { bubbles: false }));
  }
  select() {}
  setSelectionRange(from, to) { this.selectionStart = from; this.selectionEnd = to; }
  scrollIntoView() { this.scrolled += 1; }
  /** 자리 [창에서 위, 높이, 칸 안에서 위]: 시험이 document.lay로 정해 둔 것이고, 없으면 모두 0이에요. */
  get spot() { return (globalThis.document.lay && globalThis.document.lay(this)) || [0, 0, 0]; }
  getBoundingClientRect() { const [top, high] = this.spot; return { top, bottom: top + high }; }
  get offsetTop() { return this.spot[2] ?? 0; }
  get offsetHeight() { return this.spot[1]; }
  get clientHeight() { return this.spot[1]; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  click() { if (!this.disabled) this.dispatchEvent(makeEvent('click', { bubbles: true, detail: 0 })); }
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
  querySelectorAll(sel) { return this.all().filter(n => sel.split(',').some(s => matches(n, s.trim()))); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}

function makeEvent(type, more = {}) {
  return {
    type, target: null, bubbles: true, defaultPrevented: false, stopped: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; },
    stopImmediatePropagation() { this.stopped = true; },
    ...more,
  };
}

const storage = () => {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => { m.delete(k); }, clear: () => m.clear(), dump: () => Object.fromEntries(m) };
};

// ───────── 가짜 서버(약속의 모양) ─────────

const M = {
  silver: { model_id: 7, model_name: 'UIP17PR-256 (아이폰 17 프로 256G)', pet_name: '아이폰 17 프로 256G', colour: '실버', capacity: '256G' },
  orange: { model_id: 8, model_name: 'UIP17PR-256 (아이폰 17 프로 256G)', pet_name: '아이폰 17 프로 256G', colour: '코스믹 오렌지', capacity: '256G' },
  s26: { model_id: 9, model_name: 'SM-S942N_256G', pet_name: '갤럭시 S26 256G', colour: '블랙', capacity: '256G' },
};
const LISTS = {
  role: 'office',
  suppliers: [{ supplier_id: 1, name: '가상거래처', default_carrier: 'SKT' }, { supplier_id: 2, name: '시험도매', default_carrier: null }],
  carriers: ['SKT', 'KT', 'LG U+', '자급제'],
  receive_methods: ['parcel', 'quick', 'direct', 'other'],
  places: [{ place_id: 1, name: '가상1호점' }, { place_id: 2, name: '가상2호점' }],
  work: null,
  default_place_id: 1,
  names: [M.silver.model_name, M.silver.pet_name, M.s26.model_name, M.s26.pet_name],
};
const STAFF_LISTS = { ...LISTS, role: 'staff', default_place_id: null, work: { working: true, place_id: 1, place_name: '가상1호점', store: '가상1호점', guess: false, unmapped: false, source: 'live', as_of: 1 } };

/** 서버의 split_name을 흉내 내요: 색 · 용량을 뗀 나머지가 이름이에요(코드에 든 용량은 이름에도 남아요). */
const splitOf = name => {
  const words = name.split(' ').filter(Boolean);
  const isColour = w => /^(?:실버|블랙|화이트|블루|오렌지|코스믹)$/.test(w);
  const cap = /(?:^|\D)(?:(128|256|512)(?:GB?)?|1TB?)(?:\D|$)/.exec(name);
  const part = list => list.join(' ') || null;
  return { model: part(words.filter(w => !isColour(w) && !/^(?:\d{3}(?:GB?)?|1TB?)$/.test(w))), colour: part(words.filter(isColour)), capacity: cap ? (cap[1] ? `${cap[1]}GB` : '1TB') : null };
};
/** 묶음은 진짜 서버의 차례예요: 상품 바코드 → 한 색인 코드 → 글. */
const groupOf = r => (r.gtin && !r.gtin_doubt ? `gtin:${r.gtin}` : r.code && r.code_one_colour ? `code:${r.code}` : r.name ? `text:${r.name.replace(/\s/g, '').toUpperCase()}` : null);
const seen = (r, more = {}) => ({ brand: r.brand, number: r.number, verdict: 'new', message: null, where: null, group: groupOf(r), model: null, how: null, candidates: [], suggest: null, kind_warn: false, split: r.name ? splitOf(r.name) : null, ...more });
const okAnswer = body => ({ batch_id: body.batch_id, unit_count: body.units.length, place: { place_id: body.place_id ?? 1, name: '가상1호점' }, registered_by: '시험', registered_label: null, registered_at: 1, in_date: '2026-12-22', flags: [], receipt: 'R', state: 'pending', can_confirm: true, missing_photos: [] });

/** 답하는 함수들. 시험마다 몇 개만 바꿔요. */
const server = (more = {}) => async (method, path, body) => {
  const key = `${method} ${path.split('?')[0]}`;
  if (more[key]) return more[key](body, path);
  if (key === 'GET /intake/lists') return { status: 200, data: more.lists || LISTS };
  if (key === 'POST /intake/read') {
    const data = { rows: body.rows.map(r => seen(r, more.see ? more.see(r) : {})) };
    if (body.find === undefined) return { status: 200, data };
    // 그 줄에 고를 모델 찾기: 찾는 규칙은 GET과 같고, 진짜 서버처럼 고르면 기억하는지(keeps)도 줘요
    const got = await server(more)('GET', `/intake/models?q=${encodeURIComponent(body.find)}`);
    const keeps = more.keeps ? more.keeps(body.rows[0]) : true;
    return got.status === 200 ? { status: 200, data: { ...data, models: got.data.models.map(m => ({ ...m, keeps })) } } : got;
  }
  if (key === 'GET /intake/models') return { status: 200, data: { models: Object.values(M) } };
  if (key === 'POST /intake') return { status: 200, data: okAnswer(body) };
  throw new Error(`가짜 서버가 모르는 주소예요: ${key}`);
};

const refuse = (status, code, message, more = {}) => ({ status, data: { error: { code, message, ...more } } });
const OFFICE = { role: 'office', name: '김가상', display: '김가상' };
const STAFF = { role: 'staff', name: '박가상', display: '박가상' };

/** 가짜 화면에 [입고하기]를 띄우고 work(page)를 돌려요. opt.view = 다시 불러온 화면 파일(새로 고침 흉내), opt.session · opt.stores. */
async function withPage(route, work, opt = {}) {
  const names = ['document', 'Node', 'fetch', 'setTimeout', 'clearTimeout', 'window', 'sessionStorage', 'localStorage'];
  const keep = Object.fromEntries(names.map(k => [k, globalThis[k]]));
  const stores = opt.stores || { session: storage(), local: storage() };
  const body = new FakeNode('body');
  const doc = new FakeNode('#document');
  Object.assign(doc, {
    body,
    activeElement: body,
    createElement: tag => new FakeNode(tag),
    createTextNode: text => new FakeNode('#text', text),
    querySelector: sel => body.querySelector(sel),
    querySelectorAll: sel => body.querySelectorAll(sel),
    getElementById: id => body.querySelector(`#${id}`),
    visibilityState: 'visible',
  });
  globalThis.document = doc;
  globalThis.Node = FakeNode;
  globalThis.window = { handlers: {}, addEventListener(t, f) { (this.handlers[t] ||= []).push(f); }, dispatchEvent(e) { for (const f of this.handlers[e.type] || []) f(e); }, scrollX: 0, scrollY: 0, scrollTo() {} };
  globalThis.sessionStorage = stores.session;
  globalThis.localStorage = stores.local;
  const timers = new Map();
  let nextTimer = 1;
  globalThis.setTimeout = (fn, ms = 0) => { timers.set(nextTimer, { fn, ms }); return nextTimer++; };
  globalThis.clearTimeout = id => { timers.delete(id); };
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const sent = init.body === undefined ? undefined : JSON.parse(init.body);
    const path = decodeURIComponent(url.replace('/pc/api', ''));
    const call = { method: init.method, path, body: sent };
    calls.push(call);
    const r = await route(init.method, path, sent, call);
    if (r === null) throw new TypeError('fetch failed');
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => { if (r.broken) throw new SyntaxError('x'); return r.data; } };
  };
  const view = opt.view || { renderIntake, intakeClear };
  let clock = 1000;
  const page = {
    body, doc, calls, stores, timers,
    session: opt.session || OFFICE,
    went: [],
    titles: 0,
    $: sel => body.querySelector(sel),
    $$: sel => body.querySelectorAll(sel),
    text: sel => (page.$(sel) ? page.$(sel).textContent : null),
    box: () => page.$('#intake-text'),
    active: () => doc.activeElement,
    /** 글로 단추 찾기(보이는 것만, 앞쪽부터). */
    button: (text, inside = body) => inside.all().find(el => el.tag === 'button' && !el.off0 && el.textContent === text && !el.hiddenUp()),
    posts: path => calls.filter(c => c.method === 'POST' && c.path === path),
    open: async () => {
      const host = new FakeNode('div');
      body.replaceChildren(host);
      page.host = host;
      const ctx = { session: page.session, tab: 'intake', batchId: null, sub: null, go: hash => page.went.push(hash), refreshTitle: () => { page.titles += 1; }, setLeave() {} };
      const done = view.renderIntake(host, ctx);
      await page.settle();
      return done;
    },
    settle: async () => { for (let i = 0; i < 20; i += 1) await new Promise(done => setImmediate(done)); },
    /** 기다리는 타이머를 모두 울려요(찾기 칸의 기다림 등). ms보다 긴 것(시간 넘김)은 그대로 둬요. */
    ring: async (ms = 1000) => {
      for (const [id, t] of [...timers]) if (t.ms <= ms) { timers.delete(id); t.fn(); }
      await page.settle();
    },
    fire: (el, type, more) => { const ev = makeEvent(type, more); el.dispatchEvent(ev); return ev; },
    click: async el => {
      assert.ok(el, '누를 것이 없어요');
      assert.ok(!el.disabled, `잠긴 단추예요: ${el.textContent}`);
      page.fire(el, 'pointerdown', {});
      if (el.tag === 'button') el.focus();
      page.fire(el, 'click', { detail: 1 });
      await page.settle();
    },
    /** 사람이나 찍개가 글쇠를 하나씩 눌러요. gap = 글쇠 사이(ms). 커서가 있는 칸에 들어가고, Enter는 단추면 누르고 글 칸이면 줄을 바꿔요. */
    keys: (text, gap = 5) => {
      for (const ch of [...text]) {
        clock += gap;
        const enter = ch === '\n';
        const ev = page.fire(doc.activeElement, 'keydown', { key: enter ? 'Enter' : ch, isComposing: false, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, timeStamp: clock });
        const el = doc.activeElement;
        if (ev.defaultPrevented) continue;
        if (el.tag === 'button') { if (enter || ch === ' ') el.click(); continue; }
        if (el.tag === 'textarea' || (el.tag === 'input' && !enter)) {
          el.put(ch);
          page.fire(el, 'input', { inputType: enter ? 'insertLineBreak' : 'insertText', data: enter ? null : ch, timeStamp: clock });
        }
      }
    },
    /** 손을 멈춘 사이. */
    rest: ms => { clock += ms; },
    key: (key, more = {}) => { clock += 200; return page.fire(doc.activeElement, 'keydown', { key, isComposing: false, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, timeStamp: clock, ...more }); },
    /** 찍개: 5ms 간격으로 치고 Enter. */
    scan: line => page.keys(`${line}\n`),
    /** 사람 손: 180ms 간격으로 치고 Enter. */
    typeIn: text => page.keys(`${text}\n`, 180),
    paste: async (text, el = doc.activeElement, files = []) => {
      const ev = page.fire(el, 'paste', { clipboardData: { getData: t => (t === 'text/plain' || t === 'text' ? text : ''), files, items: [], types: text ? ['text/plain'] : ['Files'] } });
      if (!ev.defaultPrevented && text && (el.tag === 'textarea' || el.tag === 'input')) { el.put(text); page.fire(el, 'input', { inputType: 'insertFromPaste' }); }
      await page.settle();
      return ev;
    },
    choose: async (el, value) => { page.fire(el, 'pointerdown', {}); el.focus(); el.value = value; page.fire(el, 'change', {}); await page.settle(); },
    write: async (el, text) => { el.focus(); el.value = text; page.fire(el, 'input', { inputType: 'insertText' }); await page.settle(); },
    /** 목록 줄들: [번호, 모델 글, 통신사, 알림 글]. */
    rows: () => page.$$('tr[data-row]').map(tr => ({
      tr, number: tr.querySelector('.number').textContent, model: tr.querySelector('.it-model').textContent, carrier: tr.querySelector('.it-carrier').value,
      note: tr.querySelector('.it-notes').textContent, off: tr.classList.contains('off'), wait: tr.classList.contains('wait'), locked: tr.classList.contains('locked'),
    })),
    numbers: () => page.rows().map(r => r.number),
    status: () => page.text('#intake-status'),
    go: () => page.$('#intake-go'),
  };
  FakeNode.prototype.hiddenUp = function hiddenUp() { for (let n = this; n; n = n.parent) if (n.hidden) return true; return false; };
  try {
    view.intakeClear();
    if (opt.open !== false) await page.open();
    await work(page);
  } finally {
    // 창을 닫는 것과 같아요: 미뤄 둔 목록을 이 저장소에 적어요
    window.dispatchEvent({ type: 'pagehide' });
    for (const k of names) { if (keep[k] === undefined) delete globalThis[k]; else globalThis[k] = keep[k]; }
  }
}

/** 화면 틀(app.js)까지 띄워요. who.now: 지금 로그인한 사람(null이면 로그인이 끝났고, 'down'이면 서버에 안 닿아요). */
let apps = 0;
async function withApp(who, more, work, opt = {}) {
  const ok = data => () => ({ status: 200, data });
  const route = server({
    see: byName,
    'GET /session': () => (who.now === 'down' ? null : who.now ? { status: 200, data: who.now } : refuse(401, 'login', '로그인해 주세요')),
    'GET /batches': ok({ batches: [], pending_count: 0 }), 'GET /cost-wait': ok({ total: 0 }), 'GET /checks': ok({ open_count: 0 }),
    'POST /logout': ok({}), 'POST /session/active': ok({}), ...more,
  });
  await withPage(route, async page => {
    const fake = { setInterval: () => 1, clearInterval() {}, location: { hash: '#intake', pathname: '/', search: '' }, history: { replaceState() {} } };
    const keep = Object.fromEntries(Object.keys(fake).map(k => [k, globalThis[k]]));
    Object.assign(globalThis, fake);
    page.doc.documentElement = new FakeNode('html');
    /** 새로 고침: 화면 틀을 처음부터 다시 띄워요. */
    page.reload = async () => {
      const root = new FakeNode('div');
      root.setAttribute('id', 'app');
      page.body.replaceChildren(root);
      window.handlers = {};
      apps += 1;
      await import(`../app.js?app=${apps}`);
      await page.settle();
    };
    /** 다른 탭에서 로그아웃(null)하거나 로그인(사람)했어요. */
    page.other = async now => { who.now = now; window.dispatchEvent({ type: 'storage', key: 'gp.pc.auth' }); await page.settle(); };
    page.note = () => page.text('.login-box');
    page.toasts = () => page.$$('.toast').splice(0).map(el => { el.remove(); return el.textContent; });
    try {
      await page.reload();
      await work(page);
    } finally {
      Object.assign(globalThis, keep);
    }
  }, { ...opt, open: false });
}

const APPLE1 = 'QW3RT5YU8P';
const APPLE2 = 'GPTEST0001';
const APPLE3 = 'GPTEST0002';
const EAN = '8806097679431';
const EAN2 = '0194253000006';
const EAN3 = '8801643000004';
const IMEI = '490154203237518';

// ───────── PW-1 틀 ─────────

test('open: 화면을 열면 큰 칸에 커서가 있고 목록을 한 번 받아요', async () => {
  await withPage(server(), async page => {
    assert.equal(page.active(), page.box(), '커서가 큰 칸이 아니에요');
    assert.equal(page.box().tag, 'textarea');
    // 둘째 줄: 비스듬히 찍으면 어느 상자의 상품 바코드인지 몰라서 묻게 돼요
    assert.equal(page.box().attrs.placeholder, '여기에 붙여넣기(Ctrl+V) · 바코드 찍기 · 라벨 사진 끌어다 놓기\n사진은 상자를 가지런히 놓고 정면에서 찍어 주세요');
    assert.deepEqual(page.calls.map(c => `${c.method} ${c.path}`), ['GET /intake/lists']);
    assert.ok(page.button('사진으로 입고'));
    assert.match(page.text('.it-empty'), /상자 사진은 상자를 가지런히 놓고 정면에서 찍은 것이 잘 읽혀요/);
    assert.ok(page.button('비우기'));
    assert.ok(page.go().disabled, '넣을 것이 없는데 [입고 완료]가 눌려요');
    assert.equal(page.$('#intake-text').closest('div').querySelector('label').attrs.for, 'intake-text');
  });
});

test('open: 목록을 못 받으면 까닭과 [다시 받기], 큰 칸은 그대로 쓸 수 있어요', async () => {
  let n = 0;
  await withPage(server({ 'GET /intake/lists': () => { n += 1; return n === 1 ? null : { status: 200, data: LISTS }; } }), async page => {
    assert.match(page.text('.it-lists'), /목록을 못 받았어요/);
    assert.equal(page.active(), page.box());
    await page.click(page.button('다시 받기'));
    assert.equal(n, 2);
    assert.ok(page.$('.it-lists').hidden);
    assert.deepEqual(page.$('#intake-supplier').children.map(o => o.textContent).slice(0, 3), ['골라 주세요', '가상거래처', '시험도매']);
  });
});

/** 답을 손으로 풀어 주는 약속: 늦게 오는 답을 흉내 내요. */
const hold = () => {
  let go;
  const wait = new Promise(done => { go = done; });
  return { wait, go };
};
const SHEET = [
  '모델명\t일련번호\t통신사',
  `UIP17PR-256 실버\t${APPLE1}\tSKT`,
  `UIP17PR-256 실버\t${APPLE2}\tKT`,
  'SM-S942N 블랙\t1234567\tLGU+',
].join('\n');
/** 입고가 칸이 있는 시트(입고가는 머리줄이 있을 때만 읽어요). */
const COST_SHEET = `모델명\t일련번호\t통신사\t입고처\t입고가\nUIP17PR-256 실버\t${APPLE1}\tSKT\t가상거래처\t1,550,000`;
const byName = r => (/S942/.test(r.name || '') ? { model: M.s26, how: 'name' } : /오렌지/.test(r.name || '') ? { model: M.orange, how: 'name' } : /17PR/.test(r.name || '') ? { model: M.silver, how: 'name' } : {});

// ───────── PW-2 붙이고 읽기 ─────────

test('paste: 붙이면 바로 목록이 되고, 칸은 비고, 커서는 그대로 큰 칸이에요', async () => {
  await withPage(server({ see: byName }), async page => {
    const ev = await page.paste(SHEET);
    assert.ok(ev.defaultPrevented);
    assert.equal(page.box().value, '');
    assert.equal(page.active(), page.box());
    assert.deepEqual(page.rows().map(r => [r.number, r.model, r.carrier, r.note]), [
      [APPLE1, 'UIP17PR-256 (아이폰 17 프로 256G) · 실버', 'SKT', ''],
      [APPLE2, 'UIP17PR-256 (아이폰 17 프로 256G) · 실버', 'KT', ''],
      ['1234567', 'SM-S942N_256G · 갤럭시 S26 256G · 블랙', 'LG U+', ''],
    ]);
    assert.equal(page.posts('/intake/read').length, 1);
    assert.deepEqual(page.posts('/intake/read')[0].body.rows.map(r => [r.brand, r.number, r.name]), [['apple', APPLE1, 'UIP17PR-256 실버'], ['apple', APPLE2, 'UIP17PR-256 실버'], ['samsung', '1234567', 'SM-S942N 블랙']]);
    assert.equal(page.posts('/intake').length, 0, '붙이기만 했는데 넣었어요');
    assert.match(page.status(), /3대를 읽었어요/);
    assert.equal(page.go().textContent, '입고 완료 (3대)');
    assert.ok(!page.go().disabled);
  });
});

test('paste: 큰 칸에서 고른 글 위에 붙이면 그 글이 바뀌고, 줄 가운데에 붙인 번호는 그 줄의 것이에요', async () => {
  await withPage(server({ see: byName }), async page => {
    const box = page.box();
    // 잘못 친 번호를 모두 고르고 붙였어요
    page.keys(APPLE3, 180);
    box.setSelectionRange(0, APPLE3.length);
    await page.paste(APPLE1);
    assert.deepEqual(page.numbers(), [APPLE1], '지우려던 번호도 들어갔어요');
    // [고치기]로 큰 칸에 온 줄에서 틀린 번호만 고르고 붙였어요
    await page.paste('UIP17PR-256 실버 GPTEST001');
    await page.click(page.button('고치기'));
    box.setSelectionRange(box.value.indexOf('GPTEST'), box.value.length);
    await page.paste(APPLE2);
    assert.deepEqual(page.rows().slice(1).map(r => [r.number, r.model.split(' · ').at(-1), r.note]), [[APPLE2, '실버', '']]);
    assert.ok(page.$('#intake-bad').hidden);
    // 치다 만 번호에 바로 이어 붙인 것은 다른 줄이에요
    page.keys('1234567', 180);
    await page.paste(APPLE3);
    assert.deepEqual(page.numbers(), [APPLE1, APPLE2, '1234567', APPLE3]);
    // 커서가 다른 데 있을 때 붙인 것은 큰 칸에 남은 글을 바꾸지 않아요
    page.keys('7654321', 180);
    box.setSelectionRange(0, 7);
    page.$('#intake-carrier').focus();
    await page.paste('GPTEST0003');
    assert.deepEqual(page.numbers().slice(4), ['7654321', 'GPTEST0003']);
    // 모델을 치고 번호 여럿을 붙이면 모두 그 모델이에요
    page.keys('UIP17PR-256 오렌지 ', 180);
    await page.paste('GPTEST0004\nGPTEST0005');
    assert.deepEqual(page.rows().slice(6).map(r => [r.model.split(' · ').at(-1), r.note]), [['코스믹 오렌지', ''], ['코스믹 오렌지', '']]);
  });
});

test('paste: 그사이 줄은 보는 중이고 뺄 수 있어요. 늦은 답은 남은 줄에만 들어가요', async () => {
  const h1 = hold();
  await withPage(server({ 'POST /intake/read': async body => { await h1.wait; return { status: 200, data: { rows: body.rows.map(r => seen(r, byName(r))) } }; } }), async page => {
    await page.paste(SHEET);
    assert.deepEqual(page.rows().map(r => r.wait), [true, true, true]);
    assert.match(page.rows()[0].note, /보는 중/);
    await page.click(page.rows()[0].tr.querySelector('.it-del'));
    assert.deepEqual(page.numbers(), [APPLE2, '1234567']);
    h1.go();
    await page.settle();
    assert.deepEqual(page.rows().map(r => [r.number, r.wait, r.model.split(' · ').at(-1)]), [[APPLE2, false, '실버'], ['1234567', false, '블랙']]);
  });
});

test('paste: 이미 있는 번호는 한 번이고, 새 글에 모델 · 통신사가 더 있으면 빈 칸만 채워요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste(`${APPLE1}\n${APPLE2}`);
    assert.deepEqual(page.rows().map(r => r.model), ['모델 고르기', '모델 고르기']);
    await page.paste(`UIP17PR-256 실버 ${APPLE1} KT\n${APPLE3}`);
    assert.deepEqual(page.numbers(), [APPLE1, APPLE2, APPLE3]);
    assert.match(page.rows()[0].model, /실버/);
    assert.equal(page.rows()[0].carrier, 'KT');
    // 채워진 줄과 새 줄만 다시 물어요
    assert.deepEqual(page.posts('/intake/read')[1].body.rows.map(r => r.number), [APPLE1, APPLE3]);
    await page.paste(`UIP17PR-256 오렌지 ${APPLE1} SKT`);
    assert.equal(page.rows()[0].carrier, 'KT', '있던 통신사를 바꿨어요');
    assert.match(page.rows()[0].model, /실버/);
    assert.match(page.status(), /이미 목록에 있어요/);
    assert.equal(page.posts('/intake/read').length, 2);
  });
});

test('paste: 못 읽은 줄과 적힌 대수가 다르면 보이고, 하나씩 지울 수 있어요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste(`총 3대\nUIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 GPTEST001\nUIP17PR-256 오렌지\n`);
    const bad = page.text('#intake-bad');
    assert.match(bad, /UIP17PR-256 실버 GPTEST001/);
    assert.match(bad, /자릿수가 달라요/);
    assert.match(bad, /글에는 3대라고 적혀 있는데 1대를 읽었어요/);
    assert.match(page.status(), /못 읽은 줄/);
    const n = page.$('#intake-bad').querySelectorAll('li').length;
    await page.click(page.button('지우기'));
    assert.equal(page.$('#intake-bad').querySelectorAll('li').length, n - 1);
    while (page.button('지우기')) await page.click(page.button('지우기'));
    assert.ok(page.$('#intake-bad').hidden);
  });
});

test('bad: 갈래가 따로 칸인 시트의 못 읽은 줄은 갈래까지 보여요. [고치기]로 번호만 고치면 그 갈래로 물어요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste('모델\t구분\t용량\t색상\t일련번호\nS26\t울트라\t256\t블랙\t123456789');
    assert.match(page.text('#intake-bad'), /S26 울트라 256 블랙 123456789자릿수가 달라요/);
    await page.click(page.button('고치기'));
    const box = page.box();
    box.setSelectionRange(box.value.indexOf('123456789'), box.value.length);
    await page.paste('1234567');
    assert.deepEqual(page.posts('/intake/read').flatMap(c => c.body.rows.map(r => [r.number, r.name])), [['1234567', 'S26 울트라 256 블랙']]);
  });
});

test('paste: 주민번호처럼 보여서 뺀 줄은 글을 가린 채 알려요. 그 글은 화면 · 저장소 · 서버 어디에도 안 남아요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste('SM-S948N256 블랙 7654321\nSM-S948N256 블랙 261223-1234567\n261223-3234567 급함\n');
    assert.equal(page.status(), '1대를 읽었어요 · 못 읽은 줄 2개는 아래에 있어요');
    // 어느 폰인지 알게 모델은 남기고, 다음에 할 일까지 말해요
    const told = (...lines) => assert.deepEqual(page.$('#intake-bad').querySelectorAll('li').map(x => x.textContent.trim()), lines.map(x => `${x}번째 줄(글은 가렸어요)주민번호처럼 보여서 뺐어요. 폰 번호면 뒤의 일곱 자리만 다시 붙여 주세요  지우기`));
    told('SM-S948N256 블랙 · 2', '3');
    assert.equal(page.button('고치기'), undefined, '가린 글은 칸에 다시 넣어도 고칠 수 없어요');
    for (const left of [page.host.textContent, page.box().value, page.stores.session.dump(), page.stores.local.dump(), page.calls]) assert.doesNotMatch(JSON.stringify(left), /261223|[13]234567/);
    await page.click(page.button('지우기'));
    await page.click(page.button('지우기'));
    assert.ok(page.$('#intake-bad').hidden);
    // 따로 붙인 글의 같은 줄도 저마다 남아요. 하나로 합치면 한 대가 말없이 사라져요
    await page.paste('S26 256 블랙 261223-1234567');
    await page.paste('S26 256 화이트 261223-2345678');
    told('S26 256 블랙 · 1', 'S26 256 화이트 · 1');
    assert.match(page.text('#intake-bad'), /못 읽은 줄 2개/);
  });
});

test('bad: 못 읽은 운송장은 어떻게 할지 말해요. 칸에 다시 넣을 글이 없어서 [고치기]는 없고, 여러 번이어도 하나예요', async () => {
  await withPage(server({ see: byName }), async page => {
    const told = () => page.$('#intake-bad').querySelectorAll('li').map(x => x.textContent.trim());
    const ship = '운송장 번호못 읽었어요. 운송장 칸에 직접 적어 주세요  지우기', cell = '송장번호 칸엑셀이 번호를 줄여 놨어요. 칸을 숫자 서식으로 바꿔 다시 복사해 주세요  지우기';
    await page.paste('SM-S948N256 블랙 7654321\n로젠 123-4567-8901, 8902, 8903');
    assert.deepEqual([told(), page.$('#intake-tracking').value, page.status()], [[ship], '12345678901', '1대를 읽었어요 · 못 읽은 줄 1개는 아래에 있어요']);
    await page.paste('한진 김과장님 1234-5678-9012');
    assert.deepEqual([told(), page.$('#intake-tracking').value], [[ship], '12345678901']);
    await page.paste('모델명\t일련번호\t송장번호\nSM-S948N256 블랙\t1234567\t1.23457E+11\nSM-S948N256 블랙\t1234568\t1.23457E+11');
    assert.deepEqual([told(), page.button('고치기')], [[ship, cell], undefined]);
  });
});

/** 보이는 [되돌리기]나 [하나 더 되돌리기(…)]. */
const backs = page => page.$('.it-acts').querySelectorAll('button').filter(b => /되돌리기/.test(b.textContent));

test('undo: 잘못 붙인 글은 [되돌리기]나 Ctrl+Z로 넣은 줄 · 채운 칸 · 위 칸 · 운송장 · 못 읽은 줄까지 돌아가고, 이어서 그 앞의 것도 돼요', async () => {
  const see = r => (r.number === '1234567' ? { verdict: 'blocked', message: '창동 재고에 이미 있어요' } : byName(r));
  await withPage(server({ see }), async page => {
    page.scan(APPLE1);
    await page.settle();
    await page.paste(`UIP17PR-256 실버 ${APPLE2} SKT`);
    const now = () => [page.rows().map(r => [r.number, r.model, r.carrier]), page.$('#intake-supplier').value, page.$('#intake-tracking').value, page.$('#intake-bad').hidden];
    const was = now();
    await page.paste(`거래처: 시험 도매\n운송장 1234-5678-9012\nUIP17PR-256 실버 ${APPLE1} KT\nUIP17PR-256 실버 ${APPLE3} KT\nSM-S942N 블랙 1234567\nUIP17PR-256 실버 GPTEST001`);
    assert.deepEqual([page.numbers(), page.$('#intake-supplier').value], [[APPLE1, APPLE2, APPLE3, '1234567'], '2']);
    // 막힌 번호로 밝혀진 말이 저절로 와도 단추는 그대로 있어요
    assert.equal(page.status(), '2대를 읽었어요 · 1대는 빈 칸을 채웠어요 · 못 읽은 줄 1개는 아래에 있어요 · 앞에 넣은 1대도 시험도매 것으로 넣어요 · 1234567은(는) 못 넣어요: 창동 재고에 이미 있어요');
    await page.click(page.button('되돌리기'));
    assert.deepEqual([now(), page.status(), page.active()], [was, '되돌렸어요', page.box()]);
    assert.deepEqual(backs(page).map(b => b.textContent), ['하나 더 되돌리기(붙인 글)']);
    assert.ok(page.key('z', { ctrlKey: true, code: 'KeyZ' }).defaultPrevented);
    await page.settle();
    assert.deepEqual([page.numbers(), backs(page).length], [[APPLE1], 0]);
    // 되돌릴 것이 없거나 글을 치는 중이면 브라우저의 Ctrl+Z예요
    assert.ok(!page.key('z', { ctrlKey: true, code: 'KeyZ' }).defaultPrevented);
    await page.paste(TWO2);
    await page.click(page.button('더 적기'));
    for (const el of [page.$('#intake-note'), page.box()]) {
      await page.write(el, '치던 글');
      assert.ok(!page.key('z', { ctrlKey: true, code: 'KeyZ' }).defaultPrevented);
    }
    page.box().value = '';
    // 한글 자판이어도 돼요
    assert.ok(page.key('ㅋ', { ctrlKey: true, code: 'KeyZ' }).defaultPrevented);
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE1]);
    // 그사이 하나씩 찍었으면 앞의 것까지 되돌리지는 않아요
    await page.paste(TWO2);
    page.scan(APPLE2);
    await page.settle();
    assert.equal(backs(page).length, 0);
    // 바뀐 것이 없는 붙이기의 [되돌리기]가 앞의 것을 되돌리지도 않아요
    await page.paste(`UIP17PR-256 실버 ${APPLE3}`);
    await page.paste(`UIP17PR-256 실버 ${APPLE3}`);
    assert.deepEqual([page.status(), backs(page).length], ['이미 목록에 있어요', 0]);
  });
});

test('undo: 친 글 여러 줄 · 다른 화면에서 넘겨받은 글도 되돌려요. 큰 칸에 남아 있던 글을 [입고 완료]가 먼저 읽은 때도요', async () => {
  const view = await reloaded();
  await withPage(server({ see: byName }), async page => {
    view.intakeHand(SHEET);
    await page.open();
    assert.equal(page.numbers().length, 3);
    await page.click(page.button('되돌리기'));
    assert.deepEqual(page.numbers(), []);
    page.scan(APPLE1);
    await page.settle();
    await page.write(page.box(), `UIP17PR-256 실버 ${APPLE2}`);
    await page.click(page.go());
    assert.deepEqual([page.numbers(), page.status()], [[APPLE1, APPLE2], '큰 칸에 남은 글을 먼저 읽었어요. 목록을 보고 다시 눌러 주세요']);
    await page.click(page.button('되돌리기'));
    assert.deepEqual(page.numbers(), [APPLE1]);
  }, { view, stores: stores(), open: false });
});

test('paste: 고친 시트를 다시 붙이면 달라진 값을 말하고, 눌러서 새 값으로 바꾸거나 그대로 둘 수 있어요. 직원에게는 입고가 얘기를 안 해요', async () => {
  const sheet = (carrier, cost) => `모델명\t일련번호\t통신사\t입고처\t입고가\nUIP17PR-256 실버\t${APPLE1}\t${carrier}\t가상거래처\t${cost}`;
  await withPage(server({ see: byName }), async page => {
    await page.paste(sheet('SKT', '1,550,000'));
    await page.paste(sheet('KT', '1,500,000'));
    assert.equal(page.status(), '이미 목록에 있어요 · 1대는 적힌 값이 달라요');
    assert.match(page.text('#intake-bad'), /QW3RT5YU8P이\(가\) 새로 붙인 글과 달라요: 통신사 · 입고가/);
    const cells = () => [page.rows()[0].carrier, /입고가 ([\d,]+)원$/.exec(page.rows()[0].note)[1]];
    assert.match(page.rows()[0].note, /새로 붙인 글: 통신사 KT · 입고가 1,500,000원/);
    assert.deepEqual(cells(), ['SKT', '1,550,000']);
    await page.click(page.button('새 값으로 바꾸기'));
    assert.deepEqual([cells(), page.status(), page.$('#intake-bad').hidden], [['KT', '1,500,000'], '1대를 새로 붙인 글대로 바꿨어요', true]);
    await page.click(page.button('되돌리기'));
    assert.deepEqual(cells(), ['SKT', '1,550,000']);
    await page.click(page.button('새 값으로 바꾸기', page.$('#intake-bad')));
    await page.click(page.button('되돌리기'));
    await page.click(page.button('앞의 값 그대로'));
    assert.deepEqual([cells(), page.$('#intake-bad').hidden], [['SKT', '1,550,000'], true]);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake')[0].body.units.map(u => [u.carrier, u.cost]), [['SKT', 1550000]]);
  });
  await withPage(server({ see: byName, lists: STAFF_LISTS }), async page => {
    await page.paste(sheet('SKT', '1,550,000'));
    await page.paste(sheet('SKT', '1,500,000'));
    assert.equal(page.status(), '이미 목록에 있어요');
    await page.paste(sheet('KT', '1,500,000'));
    assert.match(page.text('#intake-bad'), /새로 붙인 글과 달라요: 통신사/);
    assert.doesNotMatch(`${page.body.textContent}${JSON.stringify(page.calls)}`, /1,5[05]0,000|15[05]0000/);
  }, { session: STAFF });
  // 비고 칸만 고친 표도 같아요. 누르면 새 비고로 들어가요
  const noted = note => `모델명\t일련번호\t통신사\t입고처\t비고\nUIP17PR-256 실버\t${APPLE1}\tSKT\t가상거래처\t${note}`;
  await withPage(server({ see: byName }), async page => {
    await page.paste(noted('박스 찌그러짐'));
    await page.paste(noted('박스 교체함'));
    assert.equal(page.status(), '이미 목록에 있어요 · 1대는 적힌 값이 달라요');
    assert.match(page.rows()[0].note, /새로 붙인 글: 비고 박스 교체함/);
    await page.click(page.button('새 값으로 바꾸기'));
    assert.doesNotMatch(page.rows()[0].note, /새로 붙인 글|찌그러짐/);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake')[0].body.units.map(u => u.note), ['박스 교체함']);
  });
});

test('paste: 카톡으로 붙인 폰의 단가표를 뒤에 붙이면 모델을 영어로 적었어도 입고가가 들어가요. 다른 모델로 적힌 글의 입고가는 안 넣었다고 말해요', async () => {
  const start = async (page, name) => {
    await page.paste(`거래처: 가상거래처\n17프로 256 실버 ${APPLE1} SKT`);
    await page.paste(`모델\t일련번호\t입고가\n${name}\t${APPLE1}\t1,170,000`);
  };
  const costs = page => page.posts('/intake').map(({ body }) => body.units.map(u => u.cost ?? null));
  const see = () => ({ model: M.silver, how: 'name' });
  await withPage(server({ see }), async page => {
    await start(page, '아이폰 17 PRO 256GB 실버');
    assert.ok(page.$('#intake-bad').hidden, '같은 폰인데 다르다고 했어요');
    await page.click(page.go());
    assert.deepEqual([costs(page), page.status()], [[[1170000]], '1대를 넣었어요']);
  });
  for (const keep of [true, false]) {
    await withPage(server({ see }), async page => {
      await start(page, '17프로맥스 256 실버');
      if (keep) await page.click(page.button('앞의 값 그대로'));
      if (keep) assert.equal(page.status(), '앞의 값을 그대로 뒀어요. 새 글의 입고가는 안 넣었어요');
      await page.click(page.go());
      assert.deepEqual([costs(page), page.status()], [[[null]], keep ? '1대를 넣었어요' : '1대를 넣었어요. 새로 붙인 글의 입고가는 안 넣었어요']);
      assert.equal(/입고가\(새로 붙인 글은 1,170,000원\): QW3RT5YU8P/.test(page.text('#intake-bad')), !keep);
    });
  }
});

test('paste: 못 바꾸는 줄(재고에 있는 폰)이 다르게 적혔으면 [새 값으로 바꾸기]를 안 보여 줘요. 답이 늦게 와서 못 바꾸게 돼도요', async () => {
  const see = r => ({ ...byName(r), ...(r.number === APPLE1 ? { verdict: 'blocked', message: '본점 재고에 이미 있어요', where: { state: 'stock', place_name: '본점', in_date: '2026-12-01' } } : {}) });
  const [first, fixed] = ['실버', '코스믹 오렌지'].map(colour => `거래처: 가상거래처\nUIP17PR-256 ${colour} ${APPLE1} SKT\nUIP17PR-256 실버 ${APPLE2} SKT`);
  const has = page => Boolean(page.button('새 값으로 바꾸기'));
  await withPage(server({ see }), async page => {
    await page.paste(first);
    await page.paste(fixed);
    assert.deepEqual([page.status(), has(page), page.$('#intake-bad').hidden], ['이미 목록에 있어요', false, true]);
  });
  // 첫 답이 오기 전에 붙였어요: 그때는 새 폰인 줄 알았어요
  const late = hold();
  await withPage(server({ 'POST /intake/read': async body => { await late.wait; return { status: 200, data: { rows: body.rows.map(r => seen(r, see(r))) } }; } }), async page => {
    await page.paste(first);
    await page.paste(fixed);
    const take = page.button('새 값으로 바꾸기');
    assert.ok(take);
    late.go();
    await page.settle();
    assert.ok(!has(page), '할 일이 없는 단추가 남았어요');
    // 누르는 사이에 답이 왔어요
    take.click();
    await page.settle();
    assert.equal(page.status(), '바꿀 것이 없어요');
  });
});

test('paste: 거래처가 고쳐 보낸 글의 모델 · 색도 말없이 버리지 않아요. 새 값으로 바꾸면 그 모델로 들어가요', async () => {
  const text = colour => `거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1} SKT\nUIP17PR-256 ${colour} ${APPLE2} SKT`;
  const fixed = async page => {
    await page.paste(text('실버'));
    await page.paste(text('실버'));
    assert.deepEqual([page.status(), page.$('#intake-bad').hidden], ['이미 목록에 있어요', true]);
    await page.paste(text('코스믹 오렌지'));
    assert.equal(page.status(), '이미 목록에 있어요 · 1대는 적힌 값이 달라요');
    assert.match(page.text('#intake-bad'), /GPTEST0001이\(가\) 새로 붙인 글과 달라요: 모델\. 앞의 값을 그대로 뒀어요/);
    assert.deepEqual(page.rows().map(r => /새로 붙인 글: 모델 UIP17PR-256 코스믹 오렌지/.test(r.note)), [false, true]);
  };
  const models = calls => calls.map(c => (c.body.units || c.body.rows).map(u => [u.number, u.model_id]));
  await withPage(server({ see: byName }), async page => {
    await fixed(page);
    await page.click(page.button('새 값으로 바꾸기'));
    assert.deepEqual([page.status(), /코스믹 오렌지/.test(page.rows()[1].model), page.$('#intake-bad').hidden], ['1대를 새로 붙인 글대로 바꿨어요', true, true]);
    await page.click(page.go());
    assert.deepEqual(models(page.posts('/intake')), [[[APPLE1, 7], [APPLE2, 8]]]);
  });
  const at = waiting({ [APPLE1]: [...LACKS], [APPLE2]: [...LACKS] }, { at: () => ({ supplier_id: 1 }) });
  await withPage(at.route, async page => {
    await fixed(page);
    await page.click(page.button('새 값으로 바꾸기'));
    await page.click(fillGo(page));
    assert.deepEqual(models(fills(page)), [[[APPLE1, 7], [APPLE2, 8]]]);
  });
  // 새 글의 모델을 물어보는 사이에 넣으면 기다렸다가 넣고, 끝내 못 물어봤으면 앞의 모델로 넣지 않고 말해요
  for (const ok of [true, false]) {
    const h1 = hold();
    let n = 0;
    const read = async body => { n += 1; if (n === 2) { await h1.wait; if (!ok) return null; } return { status: 200, data: { rows: body.rows.map(r => seen(r, byName(r))) } }; };
    await withPage(server({ 'POST /intake/read': read }), async page => {
      await fixed(page);
      await page.click(page.button('새 값으로 바꾸기'));
      await page.click(page.go());
      assert.deepEqual([page.posts('/intake').length, page.rows()[1].wait], [0, true]);
      h1.go();
      await page.settle();
      assert.deepEqual(models(page.posts('/intake')), ok ? [[[APPLE1, 7], [APPLE2, 8]]] : []);
      if (!ok) assert.match(page.status(), /아직 안 넣었어요/);
    });
  }
});

test('tracking: 운송장이 여럿이면 앞의 것을 덮지 않고 더하고 개수를 말해요. 칸에 못 들어가는 것은 비고로 옮길 수 있어요', async () => {
  await withPage(server({ see: byName }), async page => {
    const field = () => page.$('#intake-tracking').value;
    await page.paste(TWO);
    await page.paste('운송장 1112223334');
    assert.deepEqual([page.status(), field()], ['운송장 번호를 넣었어요', '1112223334']);
    page.scan('2112223334');
    await page.settle();
    await page.click(page.button('운송장 번호로'));
    assert.deepEqual([page.status(), field()], ['운송장 번호를 더 넣었어요 · 모두 2개', '1112223334, 2112223334']);
    // 앞의 것이 지난 택배의 것이면 이것만 남겨요
    await page.click(page.button('이 번호만 남기기'));
    assert.deepEqual([page.status(), field()], ['운송장 번호를 하나만 남겼어요', '2112223334']);
    await page.click(page.button('되돌리기'));
    assert.equal(field(), '1112223334, 2112223334');
    for (const t of ['3112223334', '4112223334']) await page.paste(`운송장 ${t}`);
    assert.equal(page.status(), '운송장 번호를 더 넣었어요 · 모두 4개');
    assert.match(page.text('#intake-bad'), /운송장 번호 1개가 칸\(40자\)에 안 들어가서 빠져요: 4112223334/);
    await page.click(page.button('비고에 적기'));
    assert.deepEqual([page.$('#intake-note').value, page.$('#intake-bad').hidden], ['운송장 더: 4112223334', true]);
    await page.click(page.go());
    const { body } = page.posts('/intake')[0];
    assert.deepEqual([body.tracking_no, body.note], ['1112223334, 2112223334, 3112223334', '운송장 더: 4112223334']);
    // 칸에 길게 붙인 것도 브라우저가 말없이 자르지 않아요
    assert.ok(Number(page.$('#intake-tracking').attrs.maxlength) > 40);
  });
});

test('tracking: 거래처마다 제 운송장이 있는데 하나를 더 넣으면 어느 거래처의 것으로 넣었는지 말하고, 다른 거래처의 것으로 옮길 수 있어요', async () => {
  const [T1, T2, T3] = ['1112223334', '2112223334', '3112223334'];
  const parts = page => page.text('.it-parts');
  for (const how of ['글', '송장']) {
    await withPage(server({ see: byName }), async page => {
      await page.paste(`${TWO}\n운송장 ${T1}`);
      await page.paste(`${TWO2}\n운송장 ${T2}`);
      if (how === '글') await page.paste(`운송장 ${T3}`);
      else {
        page.scan(T3);
        await page.settle();
        await page.click(page.button('운송장 번호로'));
      }
      assert.equal(page.status(), '운송장 번호를 시험도매 것으로 더 넣었어요 · 모두 2개', how);
      const given = `묶음 2개로 들어가요: 가상거래처 1대(운송장 ${T1}) / 시험도매 1대(운송장 ${T2}, ${T3})`;
      assert.equal(parts(page), given);
      await page.click(page.button('가상거래처 것으로'));
      assert.equal(page.status(), '운송장 번호를 가상거래처 것으로 옮겼어요');
      assert.equal(parts(page), `묶음 2개로 들어가요: 가상거래처 1대(운송장 ${T1}, ${T3}) / 시험도매 1대(운송장 ${T2})`);
      await page.click(page.button('되돌리기'));
      assert.equal(parts(page), given);
      await page.click(page.go());
      assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.tracking_no]), [[1, T1], [2, `${T2}, ${T3}`]]);
      assert.equal(page.$('#intake-tracking').value, '');
    });
  }
});

test('tracking: 묶음마다 제 운송장이 있을 때 칸에서 하나를 고치면 그 묶음의 것만 바뀌어요. 칸에 다 안 보이던 것도 그대로 들어가고 묶음 줄에 보여요', async () => {
  const [a, b, c, d] = [1, 2, 3, 4].map(n => `11112222333${n}`), fixed = '111122223339';
  await withPage(server({ see: byName }), async page => {
    const at = [['가상거래처', 1, a], ['가상거래처', 2, b], ['시험도매', 1, c], ['시험도매', 2, d]];
    await page.paste(['모델명\t일련번호\t통신사\t거래처\t매장\t송장번호', ...at.map(([who, n, t], i) => `UIP17PR-256 실버\t${[APPLE1, APPLE2, APPLE3, 'QW3RT5YU8Q'][i]}\tSKT\t${who}\t가상${n}호점\t${t}`)].join('\n'));
    assert.equal(page.$('#intake-tracking').value, [a, b, c].join(', '));
    await page.write(page.$('#intake-tracking'), [a, fixed, c].join(', '));
    assert.deepEqual([page.$('#intake-tracking').value, page.$('#intake-bad').hidden], [[a, fixed, c].join(', '), true]);
    assert.equal(page.text('.it-parts'), `묶음 4개로 들어가요: ${at.map(([who, n, t]) => `${who} · 가상${n}호점 1대(운송장 ${t === b ? fixed : t})`).join(' / ')}`);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(x => [x.body.supplier_id, x.body.place_id, x.body.tracking_no]), [[1, 1, a], [1, 2, fixed], [2, 1, c], [2, 2, d]]);
  });
});

test('tracking: 송장을 찍고 다른 거래처의 글을 붙이면 어느 쪽의 송장인지 [확인해 주세요]에서 물어요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste(`${TWO}\n운송장 1112223334`);
    page.scan('2112223334');
    await page.settle();
    await page.click(page.button('운송장 번호로'));
    assert.ok(page.$('#intake-bad').hidden);
    await page.paste(TWO2);
    assert.match(page.text('#intake-bad'), /운송장 번호 2112223334은\(는\) 가상거래처 것으로 뒀어요. 바로 뒤에 넣은 시험도매 것이면 바꿔 주세요/);
    await page.click(page.button('시험도매 것으로'));
    assert.deepEqual([page.status(), page.active(), page.$('#intake-bad').hidden], ['운송장 번호를 시험도매 것으로 옮겼어요', page.box(), true]);
    assert.equal(page.text('.it-parts'), '묶음 2개로 들어가요: 가상거래처 1대(운송장 1112223334) / 시험도매 1대(운송장 2112223334)');
    await page.click(page.button('되돌리기'));
    await page.click(page.button('가상거래처 것이 맞아요'));
    assert.deepEqual([page.status(), page.$('#intake-bad').hidden], ['그대로 가상거래처 것이에요', true]);
    assert.equal(page.text('.it-parts'), '묶음 2개로 들어가요: 가상거래처 1대(운송장 1112223334, 2112223334) / 시험도매 1대(운송장 없음)');
  });
});

test('tracking: 운송장 칸에서 송장을 이어서 찍으면 한 덩어리로 안 붙고, 같은 것은 한 번이에요', async () => {
  await withPage(server({ see: byName }), async page => {
    const field = page.$('#intake-tracking');
    await page.click(page.button('더 적기'));
    field.focus();
    // 둘째 것은 상품 바코드처럼 읽히는 송장이에요(열에 하나는 그래요)
    for (const [t, all, said] of [['123456789013', '123456789013', '운송장 번호를 넣었어요'], [PAPER, `123456789013, ${PAPER}`, '운송장 번호를 더 넣었어요 · 모두 2개'], ['123456789013', `123456789013, ${PAPER}`, '이미 있는 운송장 번호예요']]) {
      page.scan(t);
      page.rest(900);
      await page.settle();
      assert.deepEqual([field.value, page.status(), page.active()], [all, said, field]);
    }
    assert.deepEqual([page.numbers(), page.$('#intake-bad').hidden], [[], true]);
    // 적던 글의 뒤에 찍어도, 가운데에 찍어도 앞의 것을 안 가르고 더해요
    await page.write(field, '가상택배 1112223334');
    page.scan('2112223334');
    await page.settle();
    assert.equal(field.value, '가상택배 1112223334, 2112223334');
    page.rest(900);
    field.setSelectionRange(4, 4);
    page.scan('3112223334');
    await page.settle();
    assert.equal(field.value, '가상택배 1112223334, 2112223334, 3112223334');
    await page.paste(TWO, page.box());
    await page.click(page.go());
    assert.equal(page.posts('/intake')[0].body.tracking_no, '가상택배 1112223334, 2112223334, 3112223334');
  });
});

test('bad: [지우기]도 지웠다고 말하고 되돌릴 수 있어요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste(`총 5대\nUIP17PR-256 실버 GPTEST001\nUIP17PR-256 실버 GPTEST003\nUIP17PR-256 실버 ${APPLE1}`);
    const items = () => page.$('#intake-bad').querySelectorAll('li').map(li => li.children[0].textContent);
    const all = items();
    assert.equal(all.length, 3);
    await page.click(page.button('지우기'));
    assert.deepEqual([items(), page.status()], [all.slice(1), '알림 하나를 지웠어요']);
    // 지운 글은 되풀이하지 않아요(손님 값이 든 줄일 수 있어요)
    await page.click(page.button('지우기'));
    assert.deepEqual([items(), page.status()], [all.slice(2), '못 읽은 줄 하나를 지웠어요']);
    for (const left of [1, 0]) {
      await page.click(backs(page)[0]);
      assert.deepEqual(items(), all.slice(left));
    }
    assert.deepEqual(backs(page).map(b => b.textContent), ['하나 더 되돌리기(붙인 글)']);
  });
});

test('paste: 못 읽은 줄이 여럿이면 한꺼번에 지우고, 되돌릴 수 있어요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste(`UIP17PR-256 실버 GPTEST001`);
    assert.ok(!page.button('모두 지우기'), '하나뿐인데 [모두 지우기]가 있어요');
    // 폰클 [현황]이 재고가 아닌 줄은 수백 줄일 수 있어요
    await page.paste(['입고일\t현황\t일련번호\t모델명', ...[1, 2, 3].map(i => `2026-12-01\t판매\tGPTEST010${i}\tUIP17PR-256`), `2026-12-01\t재고\t${APPLE1}\tUIP17PR-256`].join('\n'));
    assert.match(page.text('#intake-bad'), /못 읽은 줄 4개/);
    await page.click(page.button('모두 지우기'));
    assert.ok(page.$('#intake-bad').hidden);
    assert.equal(page.status(), '못 읽은 줄과 알림을 모두 지웠어요');
    assert.equal(page.active(), page.box());
    assert.deepEqual(page.numbers(), [APPLE1]);
    await page.click(page.button('되돌리기'));
    assert.match(page.text('#intake-bad'), /못 읽은 줄 4개/);
  });
});

test('paste: 헷갈리는 번호는 노란 글로 알리고 막지 않아요', async () => {
  const see = r => ({ [APPLE1]: { model: M.s26, how: 'gtin', kind_warn: true }, 1234567: { verdict: 'out_before', message: '예전에 나감: 12/4 판매' } })[r.number] || {};
  await withPage(server({ see }), async page => {
    await page.paste(`UIP17PR-256 실버 ${APPLE1}`);
    await page.paste('SM-S942N 블랙 1234567\nSM-S942N 블랙 193407\nSM-S942N 블랙 7654321');
    const rows = Object.fromEntries(page.rows().map(r => [r.number, r]));
    assert.match(rows[APPLE1].note, /번호는 아이폰인데 모델은 갤럭시예요/);
    assert.match(rows['1234567'].note, /예전에 나감: 12\/4 판매/);
    assert.match(rows['0193407'].note, /앞의 0이 빠진 것 같아 채웠어요/);
    assert.ok(rows[APPLE1].tr.querySelector('.it-note.warn'));
    assert.equal(page.go().textContent, '입고 완료 (4대)');
  });
});

test("paste: 'S26 + 자급제'처럼 S26+인지 모르는 폰은 노란 글로 모델을 보라고 하고, 넣기 전에 물어요. 글머리 표시일 때가 많은 '+' 칸은 노란 글만이에요", async () => {
  const PLUS = '플러스(+) · 울트라(U) · 프로(P)인지 확실하지 않아요. 모델이 맞나요?';
  for (const text of ['S26 + 자급제 1234567', 'S26 + 1대 1234567', '+\tS26 256 블랙\t1234567\n울트라\tS26 256 블랙\t7654321']) await withPage(server({ see: () => ({ model: M.s26, how: 'name' }) }), async page => {
    await page.paste(`가상거래처\n${text}`);
    const notes = page.rows().map(r => r.note);
    assert.ok(notes.every(x => x.includes(PLUS) && !x.includes('취소')), JSON.stringify([text, notes]));
    await page.click(page.go());
    assert.deepEqual([page.posts('/intake').length, page.status()], [0, `아직 안 넣었어요. 원래 글을 한 번 더 봐야 할 폰이 ${notes.length}대 있어요. 같이 넣을까요?`], text);
  });
  await withPage(server({ see: () => ({ model: M.s26, how: 'name' }) }), async page => {
    await page.paste('가상거래처\n+\tS26 256 블랙\t1234567');
    assert.ok(page.rows()[0].note.includes(PLUS), page.rows()[0].note);
    await page.click(page.go());
    assert.equal(page.posts('/intake').length, 1);
  });
});

test('paste: 재고에 있는 번호는 흐리게 두고 대수에서 빼요', async () => {
  const see = r => (r.brand === 'apple' ? { verdict: 'blocked', message: '창동 재고에 이미 있어요(12/4 입고)', where: '가상1호점' } : {});
  await withPage(server({ see }), async page => {
    await page.paste(SHEET);
    assert.deepEqual(page.rows().map(r => r.off), [true, true, false]);
    assert.match(page.rows()[0].note, /창동 재고에 이미 있어요/);
    assert.equal(page.go().textContent, '입고 완료 (1대)');
    assert.equal(page.text('.it-out'), '2대는 빼고 넣어요 · 이미 재고에 있어요');
  });
});

test('tracking: 한 번에 붙인 운송장이 둘이면 모두 넣고, 이번 것만 남길 때도 둘 다 남겨요', async () => {
  await withPage(server({ see: byName }), async page => {
    const field = () => page.$('#intake-tracking').value;
    const both = '로젠 311-222-3334\n4112223334 한진택배';
    await page.paste(both);
    assert.deepEqual([page.status(), field(), page.button('이 번호만 남기기') ?? null], ['운송장 번호 2개를 넣었어요', '3112223334, 4112223334', null]);
    await page.click(page.button('되돌리기'));
    await page.paste('운송장 1112223334');
    await page.paste(both);
    assert.deepEqual([page.status(), field()], ['운송장 번호를 더 넣었어요 · 모두 3개', '1112223334, 3112223334, 4112223334']);
    await page.click(page.button('이 번호들만 남기기'));
    assert.deepEqual([page.status(), field()], ['운송장 번호를 이번 것 2개만 남겼어요', '3112223334, 4112223334']);
  });
});

test('paste: 운송장 · 거래처 · 매장이 저절로 들어가고, 손으로 바꾸면 그것이 먼저예요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste(`거래처: 시험 도매\n매장: 가상2호점\n운송장 1234-5678-9012\nUIP17PR-256 실버 ${APPLE1} KT`);
    assert.equal(page.$('#intake-supplier').value, '2');
    assert.equal(page.$('#intake-place').value, '2');
    assert.equal(page.$('#intake-carrier').value, 'KT');
    assert.equal(page.$('#intake-tracking').value, '123456789012');
    assert.ok(!page.$('#intake-tracking').hiddenUp(), '찾은 운송장 번호가 안 보여요');
    await page.choose(page.$('#intake-supplier'), '1');
    assert.equal(page.$('#intake-supplier').value, '1');
    // 앞서 정해진 값이 달랐던 줄이 있으면, 앞으로 넣는 것만 바꿀 수도 있어요
    assert.match(page.status(), /목록의 1대도 가상거래처/);
    await page.click(page.button('앞으로 넣는 것만'));
    // 위 칸은 목록에 있는 번호의 것으로 돌아와서, 고른 것이 어디에 들어가는지 글로 말해요
    assert.equal(page.$('#intake-supplier').value, '2');
    assert.equal(page.status(), '앞으로 넣는 것만 가상거래처(으)로 들어가요. 목록에 있던 1대는 그대로예요');
    await page.paste(`UIP17PR-256 실버 ${APPLE2} KT`);
    assert.equal(page.$('#intake-supplier').value, 'mixed');
    assert.match(page.text('.it-parts'), /시험도매 1대/);
    assert.match(page.text('.it-parts'), /가상거래처 1대/);
  });
});

test('paste: 거래처 없이 먼저 붙인 번호가 뒤에 붙인 글의 거래처로 들어가면 몇 대인지 말하고, 단추 하나로 다시 비워 둘 수 있어요', async () => {
  const at = page => page.rows().map(r => `${r.number} ${r.tr.querySelector('.it-own-supplier').value}`);
  await withPage(server({ see: byName }), async page => {
    await page.paste(`UIP17PR-256 실버 ${APPLE1} SKT\nUIP17PR-256 실버 ${APPLE2} SKT`);
    await page.paste(`거래처: 시험 도매\nUIP17PR-256 실버 ${APPLE3} SKT`);
    assert.equal(page.$('#intake-supplier').value, '2');
    assert.equal(page.status(), '1대를 읽었어요 · 앞에 넣은 2대도 시험도매 것으로 넣어요');
    await page.click(page.button('앞의 2대는 비워 두기'));
    assert.deepEqual([page.status(), page.active()], ['앞의 2대는 거래처를 비워 뒀어요. 위에서 골라 주세요', page.box()]);
    await page.click(page.go());
    assert.equal(page.posts('/intake').length, 0);
    await page.choose(page.$('#intake-supplier'), '1');
    assert.deepEqual(at(page), [`${APPLE1} 1`, `${APPLE2} 1`, `${APPLE3} 2`]);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.units.length]), [[1, 2], [2, 1]]);
  });
  // [되돌리기]를 누르면 다시 따라가고, 앞의 번호가 없거나 거래처가 정해져 있었으면 아무 말도 안 해요
  await withPage(server({ see: byName }), async page => {
    await page.paste(`UIP17PR-256 실버 ${APPLE1} SKT`);
    await page.paste(`거래처: 시험 도매\nUIP17PR-256 실버 ${APPLE2} SKT`);
    await page.click(page.button('앞의 1대는 비워 두기'));
    await page.click(page.button('되돌리기'));
    assert.equal(page.$('#intake-supplier').value, '2');
    await page.paste(`거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE3} SKT`);
    assert.equal(page.status(), '1대를 읽었어요');
    assert.deepEqual(at(page), [`${APPLE1} 2`, `${APPLE2} 2`, `${APPLE3} 1`]);
  });
});

/** 카톡 대화의 한 줄을 복사한 모양들(PC · 폰). */
const TALKS = {
  PC: (who, s) => `[${who}] [오후 3:12] ${s}`,
  폰: (who, s) => `2026. 12. 23. 오후 3:12, ${who} : ${s}`,
  '다른 폰': (who, s) => `${who}, [2026. 12. 23. 오후 3:12]\n${s}`,
};

test('paste: 카톡 대화를 붙이면 보낸 사람 이름의 거래처와 택배사 곁의 운송장이 저절로 들어가고, 왜 그 거래처인지 말해요', async () => {
  for (const [name, says] of Object.entries(TALKS)) {
    await withPage(server({ see: byName }), async page => {
      const who = '시험도매 김가상';
      await page.paste(['--------------- 2026년 12월 23일 수요일 ---------------', says(who, `UIP17PR-256 실버 ${APPLE1} KT`), says(who, '사진'), says('이가상', '네 확인했습니다'), says(who, '로젠 123-4567-8901'), says('이가상', '삭제된 메시지입니다.')].join('\n'));
      assert.deepEqual([page.numbers(), page.$('#intake-supplier').value, page.$('#intake-tracking').value, page.$('#intake-bad').hidden], [[APPLE1], '2', '12345678901', true], name);
      assert.ok(!page.$('#intake-tracking').hiddenUp(), '찾은 운송장 번호가 안 보여요');
      assert.equal(page.status(), '1대를 읽었어요 · 카톡 보낸 사람: 시험도매', name);
      // 이어서 다른 거래처의 대화를 붙이면 그 폰만 그 거래처예요
      await page.paste(says('가상거래처', `UIP17PR-256 실버 ${APPLE2} KT`));
      // 그 거래처의 기본은 SKT인데 글은 KT라 노란 글이 붙어요
      assert.equal(page.status(), '1대를 읽었어요 · 카톡 보낸 사람: 가상거래처 · 노란 글 1대는 봐 주세요', name);
      await page.click(page.go());
      assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.tracking_no, c.body.units.map(u => u.number)]), [[2, '12345678901', [APPLE1]], [1, null, [APPLE2]]], name);
    });
  }
});

test('paste: 두 거래처가 보낸 대화는 줄마다 자기 거래처예요. 거래처를 모르는 사람이 보낸 폰은 비워 두고 물어요', async () => {
  await withPage(server({ see: byName }), async page => {
    const lines = [['시험도매 김가상', APPLE1], ['가상거래처', APPLE2], ['이가상', APPLE3]].map(([who, number]) => TALKS.PC(who, `UIP17PR-256 실버 ${number} KT`));
    await page.paste(lines.join('\n'));
    assert.deepEqual([page.status(), page.$('#intake-supplier').value], ['3대를 읽었어요 · 카톡 보낸 사람: 시험도매, 가상거래처 · 노란 글 1대는 봐 주세요', 'mixed']);
    assert.equal(page.text('.it-parts'), '묶음 3개로 들어가요: 시험도매 1대 / 가상거래처 1대 / 거래처 없음 1대');
    await page.click(page.go());
    assert.deepEqual([page.posts('/intake').length, page.status()], [0, '거래처를 골라 주세요']);
  });
});

test('paste: 카톡 보낸 사람 이름에 (주)가 빠졌어도 그 거래처로 넣고, 거래처를 못 찾으면 지난번 거래처로 말없이 넣지 않고 확인하라고 해요', async () => {
  const st = stores();
  const lists = { ...LISTS, suppliers: [{ supplier_id: 5, name: '(주)가상통신', default_carrier: null }, { supplier_id: 2, name: '시험도매', default_carrier: null }] };
  await withPage(server({ see: byName, lists }), async page => {
    // 지난번에 시험도매로 넣은 PC예요
    await page.choose(page.$('#intake-supplier'), '2');
    await page.paste(`UIP17PR-256 실버 ${APPLE1} KT`);
    await page.click(page.go());
    await page.paste(TALKS.PC('가상통신 김과장', `UIP17PR-256 실버 ${APPLE2} KT`));
    assert.equal(page.status(), '1대를 읽었어요 · 카톡 보낸 사람: (주)가상통신');
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => c.body.supplier_id), [2, 5]);
  }, { stores: st });
  await withPage(server({ see: byName, lists }), async page => {
    assert.equal(page.$('#intake-supplier').value, '5', '지난번 거래처가 안 보여요');
    await page.paste(TALKS.PC('이가상', `UIP17PR-256 실버 ${APPLE3} KT`));
    assert.equal(page.status(), '1대를 읽었어요 · 보낸 사람 이름으로 거래처를 못 찾았어요. 거래처를 확인해 주세요 · 거래처는 지난번 것이에요: (주)가상통신');
    assert.match(page.text('#intake-bad'), /거래처를 못 찾았어요/);
    await page.choose(page.$('#intake-supplier'), '2');
    assert.ok(page.$('#intake-bad').hidden, '거래처를 골랐는데 알림이 남았어요');
  }, { stores: st });
});

test('paste: 우리 직원이 다른 거래처를 지나가며 말해도 보낸 사람의 거래처로 넣고, 이 폰들의 것이라는 말이면 노란 글로 물어요', async () => {
  const net = '이 거래처의 기본은 SKT예요';
  for (const [said, note] of [['시험도매 도착했어요', net], ['시험도매 물건이에요', `원래 글을 한 번 더 봐 주세요. 취소 · 반품이나 다른 거래처 이야기가 곁에 있거나, 번호 · 색 · 통신사 · 입고가가 확실하지 않아요${net}`]]) {
    await withPage(server({ see: byName }), async page => {
      await page.paste(`${TALKS.PC('이가상', said)}\n${TALKS.PC('가상거래처 김과장', `UIP17PR-256 실버 ${APPLE1} KT`)}`);
      assert.deepEqual([page.$('#intake-supplier').value, page.rows().map(r => r.note)], ['1', [note]], said);
      await page.click(page.go());
      // 노란 글로 묻는 폰은 [입고 완료]를 눌러도 한 번 더 물어요
      if (note !== net) {
        assert.equal(page.posts('/intake').length, 0, said);
        await page.click(page.button('같이 넣기'));
      }
      assert.deepEqual(page.posts('/intake').map(c => c.body.supplier_id), [1], said);
    });
  }
});

test('paste: 먼저 고른 거래처 · 적은 운송장은 카톡 대화를 붙여도 그대로예요. 보낸 사람이 다르면 물어서 그 폰만 바꿔요', async () => {
  await withPage(server({ see: byName }), async page => {
    const supplier = () => page.$('#intake-supplier').value;
    await page.choose(page.$('#intake-supplier'), '1');
    await page.write(page.$('#intake-tracking'), '1112223334');
    await page.paste(`${TALKS.PC('시험도매 김가상', `UIP17PR-256 실버 ${APPLE1} KT`)}\n${TALKS.PC('시험도매 김가상', '로젠 123-4567-8901')}`);
    assert.deepEqual([supplier(), page.$('#intake-tracking').value], ['1', '1112223334, 12345678901']);
    assert.equal(page.status(), '1대를 읽었어요 · 1대는 적힌 값이 달라요 · 카톡 보낸 사람: 시험도매');
    assert.match(page.text('#intake-bad'), /1대는 거래처가 카톡 보낸 사람\(시험도매\)과 달라요. 앞의 값을 그대로 뒀어요/);
    await page.click(page.button('새 값으로 바꾸기'));
    assert.deepEqual([page.status(), supplier(), page.$('#intake-bad').hidden], ['1대를 새로 붙인 글대로 바꿨어요', '2', true]);
    await page.click(page.button('되돌리기'));
    assert.equal(supplier(), '1');
    await page.click(page.button('앞의 값 그대로'));
    assert.deepEqual([supplier(), page.$('#intake-bad').hidden], ['1', true]);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.tracking_no]), [[1, '1112223334, 12345678901']]);
  });
});

test('paste: 목록에 없는 거래처면 이름을 그대로 적어 두고, 비우면 넣을 수 없어요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste(`거래처: 처음거래처\nUIP17PR-256 실버 ${APPLE1} KT`);
    assert.equal(page.$('#intake-supplier').value, 'new');
    assert.equal(page.$('#intake-supplier-name').value, '처음거래처');
    await page.write(page.$('#intake-supplier-name'), ' ');
    await page.click(page.go());
    assert.equal(page.active(), page.$('#intake-supplier-name'));
    assert.match(page.status(), /거래처를 골라 주세요/);
    assert.equal(page.posts('/intake').length, 0);
  });
});

test('paste: 모델을 못 찾아봐도 넣을 수 있고, [다시]로 다시 물어요', async () => {
  let n = 0;
  await withPage(server({ 'POST /intake/read': body => { n += 1; return n === 1 ? null : { status: 200, data: { rows: body.rows.map(r => seen(r, byName(r))) } }; } }), async page => {
    await page.paste(SHEET);
    assert.match(page.rows()[0].note, /모델을 못 찾아봤어요/);
    assert.ok(!page.go().disabled);
    await page.click(page.button('다시', page.rows()[0].tr));
    assert.equal(n, 2);
    assert.match(page.rows()[0].model, /실버/);
    assert.doesNotMatch(page.rows()[2].note, /못 찾아/);
  });
});

test('paste: 단추나 고르기 칸에 커서가 있어도 붙고, 다른 글 칸에 붙인 글은 그 칸의 것이에요', async () => {
  await withPage(server({ see: byName }), async page => {
    page.go().disabled = false;
    page.$('#intake-supplier').focus();
    await page.paste(`UIP17PR-256 실버 ${APPLE1}`);
    assert.deepEqual(page.numbers(), [APPLE1]);
    page.active().blur();
    await page.paste(`UIP17PR-256 실버 ${APPLE2}`, page.body);
    assert.deepEqual(page.numbers(), [APPLE1, APPLE2]);
    await page.click(page.button('더 적기'));
    page.$('#intake-tracking').focus();
    const ev = await page.paste('1234567');
    assert.ok(!ev.defaultPrevented);
    assert.equal(page.$('#intake-tracking').value, '1234567');
    assert.equal(page.numbers().length, 2);
  });
});

test('paste: 사유 · 운송장 · 비고 칸에 커서가 있어도 시트 · 카톡의 여러 줄이나 그림은 목록으로 가고, 한 줄 글은 그 칸의 것이에요', async () => {
  const got = [];
  const photo = { status: 200, data: { rows: [], skipped: { imei: 0, other: 0 } } };
  await withPage(server({ see: byName, lists: STAFF_LISTS, 'POST /intake/photo': () => photo }), async page => {
    reader.read = async files => { got.push(files.map(f => f.name)); return { photos: [[code('A')]], failed: [] }; };
    // 사유 단추를 누른 다음은 붙이거나 찍을 차례예요
    await page.click(page.button('매장이 달라요'));
    await page.choose(page.$('#intake-place'), '2');
    await page.click(page.button('다른 매장으로 감'));
    assert.equal(page.$('#intake-reason').value, '다른 매장으로 감');
    assert.equal(page.active(), page.box(), '붙인 시트가 사유 칸으로 들어가요');
    await page.click(page.button('더 적기'));
    const note = page.$('#intake-note');
    const put = async (el, text, files) => { el.focus(); return page.paste(text, el, files); };
    for (const text of [`${APPLE3} 액정 확인`, '상자 두 개\n오전 도착']) {
      note.value = '';
      assert.ok(!(await put(note, text)).defaultPrevented, text);
      assert.equal(note.value, text);
    }
    assert.ok((await put(note, SHEET)).defaultPrevented);
    assert.deepEqual([page.numbers(), note.value, page.active() === page.box()], [[APPLE1, APPLE2, '1234567'], '상자 두 개\n오전 도착', true]);
    // 시트에서 복사한 한 줄(탭으로 나뉜 칸들)
    await put(page.$('#intake-tracking'), `UIP17PR-256 실버\t${APPLE3}\tSKT`);
    assert.deepEqual([page.numbers().at(-1), page.$('#intake-tracking').value], [APPLE3, '']);
    await page.click(page.button('모델 고정'));
    for (const el of [note, page.$('.it-q')]) {
      assert.ok((await put(el, '', [PNG('a.png')])).defaultPrevented);
      assert.equal(page.active(), page.box());
    }
    assert.deepEqual(got, [['a.png'], ['a.png']]);
    // 글도 그림도 아닌 것(파일 이름만 든 것 등)을 붙이면 아무 일도 없어요
    assert.ok(!(await put(note, '')).defaultPrevented);
    assert.equal(page.active(), note);
    // 모델 찾기 칸에 붙인 상품 바코드는 이름이 아니라서, 찍은 것과 똑같이 목록의 번호에 붙어요
    page.scan('GPTEST0003');
    await page.settle();
    assert.ok((await put(page.$('.it-q'), EAN)).defaultPrevented);
    assert.equal(page.status(), 'GPTEST0003에 상품 바코드를 붙였어요');
  }, { session: STAFF });
});

test('paste: 치던 글이 있으면 붙인 글과 같이 읽어요', async () => {
  await withPage(server({ see: byName }), async page => {
    page.keys('UIP17PR-256 실버', 180);
    await page.paste(`${APPLE1}\n${APPLE2}`);
    assert.deepEqual(page.rows().map(r => [r.number, r.model.split(' · ').at(-1)]), [[APPLE1, '실버'], [APPLE2, '실버']]);
    assert.equal(page.box().value, '');
  });
});

test('paste: 목록(거래처 · 통신사)을 받기 전에 붙인 글도 차례대로 읽어요', async () => {
  const h1 = hold();
  await withPage(server({ see: byName, 'GET /intake/lists': async () => { await h1.wait; return { status: 200, data: LISTS }; } }), async page => {
    const done = page.open();
    await page.settle();
    await page.paste(`거래처: 시험도매\nUIP17PR-256 실버 ${APPLE1} LGU+`);
    page.scan(APPLE2);
    await page.settle();
    assert.deepEqual(page.numbers(), []);
    assert.match(page.status(), /목록을 받는 중/);
    h1.go();
    await done;
    await page.settle();
    assert.deepEqual(page.rows().map(r => [r.number, r.carrier]), [[APPLE1, 'LG U+'], [APPLE2, '']]);
    assert.equal(page.$('#intake-supplier').value, '2');
  }, { open: false });
});

test('paste: 번호가 없는 글은 넣지 않고 말해요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste('안녕하세요\n오늘 물건 보냈어요\n감사합니다');
    assert.deepEqual(page.numbers(), []);
    assert.match(page.status(), /폰 번호가 없어요/);
    assert.equal(page.posts('/intake/read').length, 0);
    assert.equal(page.box().value, '');
  });
});

test('paste: 운송장 번호만 붙이면 운송장 칸에 들어가요', async () => {
  await withPage(server(), async page => {
    await page.paste('운송장 1234-5678-9012');
    assert.equal(page.$('#intake-tracking').value, '123456789012');
    assert.match(page.status(), /운송장 번호를 넣었어요/);
  });
  // 자릿수가 안 맞는 것은 앞의 일부만 넣지 않고, 못 읽은 줄에 남겨요
  await withPage(server(), async page => {
    await page.paste('송장번호 1234-5678-9012-3456');
    assert.deepEqual([page.$('#intake-tracking').value, page.numbers()], ['', []]);
    assert.match(page.text('#intake-bad'), /운송장 1234567890123456 ?자릿수가 달라요/);
  });
});

test('paste: 500대가 넘으면 나눠 묻고 나눠 넣고, 1000대가 넘어 못 넣은 것은 넣은 뒤에도 어디부터 다시 붙일지 말해요', async () => {
  await withPage(server({ see: byName }), async page => {
    const lines = Array.from({ length: 1003 }, (_, i) => `SM-S942N 블랙 ${3000000 + i}`);
    await page.paste(lines.join('\n'));
    assert.equal(page.numbers().length, 1000);
    assert.deepEqual(page.posts('/intake/read').map(c => c.body.rows.length), [500, 500]);
    assert.equal(page.status(), '1000대를 읽었어요 · 붙인 글의 뒤 3대는 안 들어갔어요 · 노란 글 10대는 봐 주세요');
    const said = /한 번에 1000대까지라 붙인 글의 뒤 3대는 안 들어갔어요. 이것을 넣은 다음에 3000999 다음 줄부터 골라서 붙여 주세요/;
    assert.match(page.text('#intake-bad'), said);
    await page.choose(page.$('#intake-supplier'), '1');
    assert.equal(page.text('.it-parts'), '묶음 2개로 들어가요: 가상거래처 500대 / 가상거래처 500대');
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => [c.body.units.length, c.body.units[0].number]), [[500, '3000000'], [500, '3000500']]);
    assert.deepEqual(page.numbers(), []);
    assert.equal(page.status(), '1000대를 넣었어요. 붙인 글의 뒤 3대는 안 들어갔어요');
    assert.match(page.text('#intake-bad'), said, '넣은 뒤에 말없이 없어졌어요');
    // 나머지를 붙여 넣은 뒤에는 상태 글에서 되풀이하지 않아요
    await page.paste(lines.slice(1000).join('\n'));
    await page.click(page.go());
    assert.equal(page.status(), '3대를 넣었어요');
  });
});

test('paste: 글의 거래처가 목록의 것과 한 글자 다르면 말없이 새 거래처를 만들지 않고, 그 거래처로 바꿀 수 있어요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste(`거래처: 시험도메\nUIP17PR-256 실버 ${APPLE1} KT`);
    assert.equal(page.status(), "1대를 읽었어요 · 거래처 '시험도메'은(는) 목록에 없어요");
    assert.match(page.text('#intake-bad'), /거래처 '시험도메'은\(는\) 목록에 없어요. 비슷한 거래처로 바꿀까요\?/);
    await page.click(page.button('시험도매(으)로 바꾸기'));
    assert.deepEqual([page.status(), page.$('#intake-supplier').value, page.$('#intake-bad').hidden], ['거래처를 시험도매(으)로 바꿨어요', '2', true]);
    await page.click(page.button('되돌리기'));
    assert.equal(page.$('#intake-supplier-name').value, '시험도메');
    // 이름을 고쳐 적는 동안에는 묻지 않아요: 한 글자 칠 때마다 물음이 나왔다 없어져요
    await page.write(page.$('#intake-supplier-name'), '시험도');
    assert.ok(page.$('#intake-bad').hidden, '적는 중에 물었어요');
    await page.write(page.$('#intake-supplier-name'), '시험도메');
    page.box().focus();
    page.scan(APPLE2);
    await page.settle();
    await page.click(page.button('새 거래처로 넣기'));
    assert.deepEqual([page.status(), page.$('#intake-bad').hidden], ["'시험도메'을(를) 새 거래처로 넣을게요", true]);
    await page.choose(page.$('#intake-carrier'), 'KT');
    await page.click(page.go());
    const { supplier_id, supplier_name } = page.posts('/intake')[0].body;
    assert.deepEqual([supplier_id, supplier_name], [null, '시험도메']);
  });
});

test('head: 직접 적은 거래처 이름이 목록의 것과 한 글자 다르면, 이름 칸에서 바로 [입고 완료]를 눌러도 새 거래처를 만들기 전에 한 번 물어요', async () => {
  const ask = "거래처 '시험도메'은(는) 목록에 없어요. 비슷한 거래처로 바꿀까요?";
  const typed = async (page, name) => {
    await page.paste(`UIP17PR-256 실버 ${APPLE1} KT`);
    await page.choose(page.$('#intake-supplier'), 'new');
    assert.equal(page.active(), page.$('#intake-supplier-name'));
    page.keys(name, 150);
    await page.settle();
    assert.ok(page.$('#intake-bad').hidden, '적는 중에 물었어요');
  };
  const submit = [page => page.key('Enter', { ctrlKey: true }), page => page.click(page.go())];
  for (const press of submit) {
    await withPage(server({ see: byName }), async page => {
      await typed(page, '시험도메');
      await press(page);
      await page.settle();
      assert.equal(page.posts('/intake').length, 0, '묻지 않고 새 거래처를 만들었어요');
      assert.equal(page.status(), `아직 안 넣었어요. ${ask}`);
      assert.equal(page.active(), page.box());
      await page.click(page.button('시험도매(으)로 바꾸기'));
      await press(page);
      await page.settle();
      assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.supplier_name]), [[2, null]]);
    });
    // 두 번째 누르면 적은 대로 새 거래처예요. 비슷한 것이 없는 이름은 안 물어요
    for (const [name, times] of [['시험도메', 2], ['처음거래처', 1]]) {
      await withPage(server({ see: byName }), async page => {
        await typed(page, name);
        for (let i = 0; i < times; i += 1) { await press(page); await page.settle(); }
        assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.supplier_name]), [[null, name]]);
      });
    }
  }
  // 이름 칸에서 나오기만 해도 물어요
  await withPage(server({ see: byName }), async page => {
    await typed(page, '시험도메');
    page.box().focus();
    assert.ok(page.text('#intake-bad').includes(ask), '칸에서 나왔는데 안 물었어요');
  });
});

test('paste: 직원은 오늘 근무 매장이 글로 보이고, 글에 적힌 매장은 알려만 줘요', async () => {
  await withPage(server({ see: byName, lists: STAFF_LISTS }), async page => {
    assert.match(page.text('.it-place'), /가상1호점/);
    assert.ok(page.$('#intake-place').hiddenUp(), '직원에게 매장 고르기가 열려 있어요');
    await page.paste(`매장: 가상2호점\nUIP17PR-256 실버 ${APPLE2} KT`);
    await page.paste(COST_SHEET);
    assert.match(page.text('#intake-bad'), /글에 적힌 매장: 가상2호점/);
    // 입고가 칸을 뺀 것은 말해 주되, 값은 안 보여요
    assert.equal(page.status(), '1대를 읽었어요 · 입고가는 개통실이 넣어요. 빼고 읽었어요 · 앞에 넣은 1대도 가상거래처 것으로 넣어요 · 노란 글 1대는 봐 주세요');
    assert.doesNotMatch(page.body.textContent, /1,550,000|1550000/, '직원 화면에 입고가가 보여요');
    // 글에 적힌 매장으로 바꾸면 그 말도 없어져요
    await page.click(page.button('매장이 달라요'));
    await page.choose(page.$('#intake-place'), '2');
    assert.ok(page.$('#intake-bad').hidden, '매장을 바꿨는데 오늘 근무 매장으로 넣는대요');
    assert.doesNotMatch(JSON.stringify(page.stores.session.dump()), /1550000/, '직원 화면이 입고가를 적어 뒀어요');
  }, { session: STAFF });
});

// ───────── PW-3 찍기 ─────────

test('scan: 찍으면 한 대씩 목록에 들어가고, 손으로 친 번호는 한 번 더 보라고 해요', async () => {
  await withPage(server(), async page => {
    page.scan(APPLE1);
    page.scan('1234567');
    page.typeIn(APPLE2);
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE1, '1234567', APPLE2]);
    assert.equal(page.box().value, '');
    assert.deepEqual(page.rows().map(r => r.note), ['', '', '직접 친 번호예요. 한 번 더 봐 주세요']);
    assert.match(page.status(), new RegExp(`${APPLE2}.*3대`));
    // 손으로 친 번호를 찍개로 다시 찍으면(앞 글자까지 있는 바코드) 의심이 풀려요
    page.scan(`S${APPLE2}`);
    await page.settle();
    assert.equal(page.numbers().length, 3);
    assert.equal(page.rows()[2].note, '');
  });
});

test('scan: 0.1초 간격으로 50번 찍어도 하나도 안 빠지고 차례가 그대로예요', async () => {
  const gate = [];
  await withPage(server({ 'POST /intake/read': async body => { const g = hold(); gate.push(g); await g.wait; return { status: 200, data: { rows: body.rows.map(r => seen(r, { model: M.s26, how: 'recent' })) } }; } }), async page => {
    const list = Array.from({ length: 50 }, (_, i) => String(3000001 + i * 7));
    for (const x of list) {
      page.scan(x);
      page.rest(100);
      await new Promise(done => setImmediate(done));
    }
    assert.deepEqual(page.numbers(), list);
    assert.equal(gate.length, 1, '답이 오기 전에 또 물었어요');
    gate[0].go();
    await page.settle();
    assert.equal(gate.length, 2);
    gate[1].go();
    await page.settle();
    assert.deepEqual(page.numbers(), list);
    assert.ok(page.rows().every(r => !r.wait && /블랙/.test(r.model)));
    assert.deepEqual(page.posts('/intake/read').flatMap(c => c.body.rows.map(r => r.number)), list);
    assert.equal(page.go().textContent, '입고 완료 (50대)');
  });
});

test('scan: 상품 바코드는 찍는 차례대로 앞이나 뒤의 번호에 붙어요', async () => {
  await withPage(server({ see: r => (r.gtin ? { model: M.silver, how: 'gtin', group: `gtin:${r.gtin}` } : {}) }), async page => {
    page.scan(APPLE1);
    page.scan(EAN2);
    page.scan(APPLE2);
    await page.settle();
    assert.deepEqual(page.rows().map(r => /실버/.test(r.model)), [true, false]);
    page.scan(EAN2);
    await page.settle();
    assert.deepEqual(page.rows().map(r => /실버/.test(r.model)), [true, true]);
    assert.deepEqual(page.posts('/intake/read').at(-1).body.rows.map(r => [r.number, r.gtin, r.gtin_doubt]), [[APPLE2, EAN2, false]]);
  });
  await withPage(server(), async page => {
    page.scan(EAN2);
    assert.match(page.status(), /다음에 찍는 번호/);
    page.scan(APPLE1);
    page.scan(APPLE2);
    page.scan(EAN);
    page.scan('1234567');
    await page.settle();
    assert.deepEqual(page.posts('/intake/read').flatMap(c => c.body.rows.map(r => [r.number, r.gtin])), [[APPLE1, EAN2], [APPLE2, EAN2], ['1234567', EAN]]);
  });
});

test('scan: 번호만 여러 대 찍은 뒤의 상품 바코드는 모두에 붙고, 단추 하나로 마지막 번호에만 남겨요', async () => {
  await withPage(server({ see: r => (r.gtin ? { model: M.silver, how: 'gtin', group: `gtin:${r.gtin}` } : {}) }), async page => {
    for (const x of [APPLE1, APPLE2, APPLE3]) page.scan(x);
    page.scan(EAN2);
    await page.settle();
    assert.equal(page.status(), '앞의 3대에 상품 바코드를 붙였어요');
    assert.deepEqual(page.rows().map(r => /실버/.test(r.model)), [true, true, true]);
    // 더 찍어도 노란 글과 단추가 넣을 때까지 남아요. 한 대에만 붙은 것은 물을 것이 없어요
    page.scan('1234567');
    page.scan(EAN);
    await page.settle();
    assert.deepEqual(page.rows().map(r => /상품 바코드 하나로 함께 정한 모델/.test(r.note)), [true, true, true, false]);
    assert.match(page.text('#intake-bad'), /상품 바코드 하나를 앞의 3대에 붙였어요\(QW3RT5YU8P · GPTEST0001 · GPTEST0002\)/);
    await page.click(page.button('마지막 번호에만'));
    assert.match(page.status(), /GPTEST0002에만 남겼어요/);
    assert.deepEqual(page.rows().map(r => /실버/.test(r.model)), [false, false, true, true]);
    assert.doesNotMatch(page.rows().map(r => r.note).join(), /함께/);
    assert.equal(page.active(), page.box());
    assert.equal(page.button('마지막 번호에만'), undefined);
    assert.equal(page.$('#intake-bad').hidden, true);
  });
});

test('scan: 뒤에 찍은 바코드 때문에 앞 번호의 짝을 모르게 되면, 다시 맞췄다고 하지 않고 모른다고 해요', async () => {
  // 짝을 모르게 되는 차례가 읽기 파일마다 달라서 둘 다 찍어 봐요
  const said = [];
  for (const order of [[IMEI, EAN, EAN2, IMEI, APPLE1, EAN2, EAN3], [APPLE1, EAN, EAN2]]) {
    await withPage(server(), async page => {
      for (const x of order) page.scan(x);
      said.push(page.status());
      await page.settle();
    });
  }
  assert.ok(said.some(t => t.includes(`${APPLE1}의 상품 바코드는 이제 몰라요`)), said.join('\n'));
  assert.ok(!said.some(t => /맞췄어요/.test(t)), said.join('\n'));
});

test('scan: 같은 상품 바코드가 두 번 오면 두 번 찍었는지 차례가 바뀌었는지 물어요', async () => {
  for (const [text, want, said] of [['두 번 찍었거나 번호를 빠뜨렸어요', EAN2, /다시 맞췄어요. 빠뜨린 상자가 있으면/], ['상품 바코드를 먼저 찍고 있어요', EAN, /다시 맞췄어요$/]]) {
    await withPage(server(), async page => {
      for (const x of [APPLE1, EAN, EAN]) page.scan(x);
      assert.match(page.status(), /앞에서 찍은 상품 바코드예요/);
      assert.equal(page.button(text), undefined);
      for (const x of [APPLE3, EAN2]) page.scan(x);
      await page.settle();
      assert.match(page.status(), /짝을 모르겠어요/);
      await page.click(page.button(text));
      assert.match(page.status(), said);
      assert.deepEqual(page.posts('/intake/read').at(-1).body.rows.map(r => [r.number, r.gtin]), [[APPLE3, want]]);
      assert.equal(page.$('#intake-bad').hidden, true);
    });
  }
});

test('scan: 번호를 하나 못 찍어서 상품 바코드가 잇달아 오면 짝을 모른다고 하고, 단추 하나로 다시 맞춰요', async () => {
  const see = r => (r.gtin === EAN2 ? { model: M.orange, how: 'gtin', group: `gtin:${r.gtin}` } : r.gtin ? { model: M.silver, how: 'gtin', group: `gtin:${r.gtin}` } : {});
  const slip = async page => {
    for (const x of [APPLE1, EAN, EAN2, APPLE3, EAN3]) page.scan(x);
    await page.settle();
    assert.match(page.status(), /짝을 모르겠어요/);
    assert.deepEqual(page.rows().map(r => r.model === '모델 고르기'), [false, true]);
    assert.match(page.rows()[1].note, /어느 상자의 상품 바코드인지 몰라요. 모델을 골라 주세요/);
    page.scan(IMEI);
    await page.settle();
  };
  await withPage(server({ see }), async page => {
    await slip(page);
    await page.click(page.button('번호를 하나 빠뜨렸어요'));
    assert.match(page.status(), /다시 맞췄어요/);
    assert.deepEqual(page.posts('/intake/read').at(-1).body.rows.map(r => [r.number, r.gtin, r.gtin_doubt]), [[APPLE3, EAN3, false]]);
    assert.doesNotMatch(page.rows()[1].note, /상품 바코드/);
    assert.equal(page.active(), page.box());
    assert.equal(page.$('#intake-bad').hidden, true);
  });
  await withPage(server({ see }), async page => {
    await slip(page);
    await page.click(page.button('상품 바코드를 먼저 찍고 있어요'));
    assert.deepEqual(page.posts('/intake/read').at(-1).body.rows.map(r => [r.number, r.gtin, r.gtin_doubt]), [[APPLE3, EAN2, false]]);
    assert.equal(page.$('#intake-bad').hidden, true);
  });
});

test('scan: 번호 대신 IMEI나 다른 바코드를 찍거나 찍은 번호를 빼도, 그 상자의 상품 바코드가 다음 번호에 안 붙어요', async () => {
  for (const [slip, said] of [[IMEI, /번호를 못 읽은 상자의 상품 바코드예요/], ['1PMU793KH/A', /번호를 못 읽은 상자의 상품 바코드예요/], [APPLE2, /앞에서 넣었거나 뺀 번호라 붙이지 않았어요/]]) {
    await withPage(server(), async page => {
      for (const x of [APPLE1, EAN, slip]) page.scan(x);
      await page.settle();
      if (slip === APPLE2) await page.click(page.$$('.it-del')[1]);
      page.scan(EAN2);
      assert.match(page.status(), said, slip);
      page.scan(APPLE3);
      page.scan(EAN3);
      await page.settle();
      const told = new Map(page.posts('/intake/read').flatMap(c => c.body.rows.map(r => [r.number, r.gtin])));
      assert.deepEqual([page.numbers(), told.get(APPLE1), told.get(APPLE3)], [[APPLE1, APPLE3], EAN, EAN3], slip);
    });
  }
});

test('scan: 번호 하나만 넣은 뒤에 찍은 상품 바코드는 앞 상자의 것인지 다음 번호의 것인지 몰라서, 어느 것을 먼저 찍는지 물어요', async () => {
  for (const [answer, gtin] of [['번호를 먼저 찍어요', EAN2], ['상품 바코드를 먼저 찍어요', EAN]]) {
    await withPage(server({ see: r => (r.gtin || r.number === APPLE1 ? { model: M.silver, how: 'gtin' } : {}) }), async page => {
      page.scan(APPLE1);
      await page.settle();
      await page.click(page.go());
      page.scan(EAN);
      assert.match(page.status(), /앞 상자의 것인지 다음 번호의 것인지는 아직 몰라요/);
      page.scan(APPLE2);
      page.scan(EAN2);
      await page.settle();
      assert.match(page.text('#intake-bad'), /첫 상품 바코드가 어느 번호의 것인지 몰라요. 상자마다 어느 것을 먼저 찍어요\?/);
      await page.click(page.button(answer));
      assert.equal(page.status(), '짝을 다시 맞췄어요');
      assert.deepEqual(page.posts('/intake/read').at(-1).body.rows.map(r => [r.number, r.gtin]), [[APPLE2, gtin]], answer);
    }, { stores: lastTime() });
  }
});

/** 상품 바코드마다 모델이 하나인 서버. [번호, 모델] 줄들을 보기 좋게 줄여요. */
const byGtin = r => (r.gtin && !r.gtin_doubt && GTINS[r.gtin] ? { model: GTINS[r.gtin], how: 'gtin' } : {});
const GTINS = { [EAN]: M.s26, [EAN2]: M.silver, [EAN3]: M.orange };
const kinds = page => page.rows().map(r => `${r.number} ${/실버/.test(r.model) ? '실버' : /오렌지/.test(r.model) ? '오렌지' : /블랙/.test(r.model) ? '블랙' : '모름'}`);
const unitsOf = call => call.body.units.map(u => `${u.number} ${u.gtin && !u.gtin_doubt ? { [EAN]: '블랙', [EAN2]: '실버', [EAN3]: '오렌지' }[u.gtin] || u.gtin : '모름'}`);
/** 상품 바코드의 검사 숫자까지 맞는 운송장 번호(열에 하나는 그래요). */
const PAPER = '501234567814';

test('scan: 송장이 상품 바코드로 읽혀서 첫 택배의 짝이 밀렸으면 [입고 완료] 때 물어요. 송장이었다고 답하면 짝도 운송장도 맞아요', async () => {
  await withPage(server({ see: byGtin }), async page => {
    const parcel = async (...codes) => { for (const x of codes) page.scan(x); await page.settle(); };
    await parcel(PAPER, APPLE1, EAN, APPLE2, EAN2, APPLE3, EAN3);
    await page.click(page.go());
    assert.equal(page.posts('/intake').length, 0, '짝이 밀린 채로 들어갔어요');
    assert.match(page.status(), /아직 안 넣었어요. 번호 없이 남은 상품 바코드가 있어서 앞의 짝을 몰라요. 상자마다 어느 것을 먼저 찍었어요\?/);
    assert.deepEqual([page.active(), kinds(page)], [page.box(), [APPLE1, APPLE2, APPLE3].map(x => `${x} 모름`)]);
    assert.ok(page.button('번호를 먼저 찍어요') && page.button('상품 바코드를 먼저 찍어요'));
    await page.click(page.button('송장 바코드였어요(운송장 번호로)'));
    assert.match(page.status(), /운송장 번호를 넣었어요/);
    assert.deepEqual([kinds(page), page.$('#intake-tracking').value, page.$('#intake-bad').hidden], [[`${APPLE1} 블랙`, `${APPLE2} 실버`, `${APPLE3} 오렌지`], PAPER, true]);
    // 되돌리면 도로 물어요
    await page.click(page.button('되돌리기'));
    assert.deepEqual([kinds(page)[1], page.$('#intake-tracking').value], [`${APPLE2} 모름`, '']);
    await page.click(page.button('송장 바코드였어요(운송장 번호로)'));
    await page.click(page.go());
    assert.deepEqual([unitsOf(page.posts('/intake')[0]), page.posts('/intake')[0].body.tracking_no], [[`${APPLE1} 블랙`, `${APPLE2} 실버`, `${APPLE3} 오렌지`], PAPER]);
    // 다음 택배도 송장부터 찍었어요: 잇달아 찍힌 것을 바로 물어요
    await parcel(PAPER, APPLE1.replace('8P', '9P'), EAN2, '1234567', EAN);
    assert.match(page.text('#intake-bad'), /상품 바코드가 잇달아 찍혀서/);
    await page.click(page.button('송장 바코드였어요(운송장 번호로)'));
    await page.click(page.go());
    assert.deepEqual([unitsOf(page.posts('/intake')[1]), page.posts('/intake')[1].body.tracking_no], [[`${APPLE1.replace('8P', '9P')} 실버`, '1234567 블랙'], PAPER]);
  }, { stores: lastTime() });
});

test('scan: 송장 같은 상품 바코드는 찍자마자 운송장 번호로 넣을 수 있어요. 폰 상자의 것에는 그 단추가 없어요', async () => {
  await withPage(server({ see: byGtin }), async page => {
    page.scan(EAN);
    assert.equal(page.button('운송장 번호로'), undefined);
    page.scan(EAN2);
    assert.equal(page.button('운송장 번호로'), undefined);
    await page.click(page.button('비우기'));
    page.scan(PAPER);
    assert.match(page.status(), /상품 바코드를 읽었어요/);
    await page.click(page.button('운송장 번호로'));
    assert.deepEqual([page.status(), page.$('#intake-tracking').value], ['운송장 번호를 넣었어요', PAPER]);
    for (const x of [APPLE1, EAN, APPLE2, EAN2]) page.scan(x);
    await page.settle();
    await page.click(page.go());
    assert.deepEqual(unitsOf(page.posts('/intake')[0]), [`${APPLE1} 블랙`, `${APPLE2} 실버`]);
  }, { stores: lastTime() });
});

test('scan: 상품 바코드를 먼저 찍는데 첫 것을 못 찍었어도, 첫 택배부터 물어보고 다음 택배는 맞아요', async () => {
  await withPage(server({ see: byGtin }), async page => {
    for (const x of [APPLE1, EAN, APPLE2, EAN2, APPLE3]) page.scan(x);
    await page.settle();
    await page.click(page.go());
    assert.equal(page.posts('/intake').length, 0);
    assert.match(page.status(), /마지막 번호에 상품 바코드가 없어서 앞의 짝을 몰라요/);
    await page.click(page.button('상품 바코드를 먼저 찍어요'));
    assert.match(page.status(), /다시 맞췄어요. 첫 번호의 모델을 골라 주세요/);
    assert.deepEqual(kinds(page), [`${APPLE1} 모름`, `${APPLE2} 블랙`, `${APPLE3} 실버`]);
    await page.click(page.go());
    for (const x of [EAN3, '1234567', EAN, '7654321']) page.scan(x);
    await page.settle();
    assert.equal(page.$('#intake-bad').hidden, true);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(unitsOf), [[`${APPLE1} 모름`, `${APPLE2} 블랙`, `${APPLE3} 실버`], ['1234567 오렌지', '7654321 블랙']]);
  }, { stores: lastTime() });
  // 번호를 먼저 찍는데 마지막 것만 못 찍은 것이면 짝이 그대로예요. 한 번 답했으면 다음 택배에서 안 물어요
  await withPage(server({ see: byGtin }), async page => {
    for (const x of [APPLE1, EAN, APPLE2]) page.scan(x);
    await page.settle();
    await page.click(page.go());
    await page.click(page.button('번호를 먼저 찍어요'));
    assert.match(page.status(), /짝은 그대로예요. 마지막 번호의 상품 바코드를 찍어 주세요/);
    await page.click(page.go());
    for (const x of ['1234567', EAN3, '7654321']) page.scan(x);
    await page.settle();
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(unitsOf), [[`${APPLE1} 블랙`, `${APPLE2} 모름`], ['1234567 오렌지', '7654321 모름']]);
  }, { stores: lastTime() });
});

test('scan: 상품 바코드를 먼저 찍는데 마지막 상자의 번호가 안 맞으면, 그 번호를 다시 찍으라고 하고 찍으면 붙어요', async () => {
  await withPage(server({ see: byGtin }), async page => {
    for (const x of [EAN, APPLE1, APPLE2, EAN2]) page.scan(x);
    await page.settle();
    await page.click(page.go());
    await page.click(page.button('상품 바코드를 먼저 찍어요'));
    assert.equal(page.status(), '마지막 상자의 번호를 찍어 주세요. 나머지 짝은 그대로예요');
    assert.equal(kinds(page)[0], `${APPLE1} 블랙`);
    page.scan(APPLE2);
    await page.settle();
    assert.deepEqual(kinds(page), [`${APPLE1} 블랙`, `${APPLE2} 실버`]);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(unitsOf), [[`${APPLE1} 블랙`, `${APPLE2} 실버`]]);
  }, { stores: lastTime() });
  // 새 상품 바코드와 함께 다시 찍은 번호에는 앞의 것이 그대로라고 말해요
  await withPage(server({ see: byGtin }), async page => {
    for (const x of [EAN, APPLE1, EAN2, APPLE1]) page.scan(x);
    await page.settle();
    assert.equal(page.status(), `이미 목록에 있어요: ${APPLE1}. 다른 상품 바코드가 붙어 있어요. 바꾸려면 그 줄을 빼고 다시 찍어 주세요`);
  });
});

test('scan: 짝을 물은 채로 또 누르면 모르는 채로 들어가요. 막지는 않아요', async () => {
  await withPage(server({ see: byGtin }), async page => {
    for (const x of [EAN, APPLE1, EAN2, APPLE2, EAN3]) page.scan(x);
    await page.settle();
    await page.click(page.go());
    assert.equal(page.posts('/intake').length, 0);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(unitsOf), [[`${APPLE1} 모름`, `${APPLE2} 모름`]]);
  }, { stores: lastTime() });
});

test('scan: 상자마다 IMEI → 상품 바코드 → 번호로 찍으면 한 번만 묻고, 답한 뒤로는 안 물어요', async () => {
  await withPage(server({ see: byGtin }), async page => {
    for (const x of [IMEI, EAN, APPLE1, IMEI, EAN2, APPLE2]) page.scan(x);
    await page.settle();
    await page.click(page.button('상품 바코드를 먼저 찍어요'));
    assert.deepEqual(kinds(page), [`${APPLE1} 블랙`, `${APPLE2} 실버`]);
    await page.click(page.go());
    for (const x of [IMEI, EAN3, APPLE3, IMEI, EAN, '1234567']) page.scan(x);
    await page.settle();
    assert.equal(page.$('#intake-bad').hidden, true);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(unitsOf), [[`${APPLE1} 블랙`, `${APPLE2} 실버`], [`${APPLE3} 오렌지`, '1234567 블랙']]);
  }, { stores: lastTime() });
});

test('scan: 화면이 말한 대로 그 줄을 빼고 다시 찍으면 새 상품 바코드가 붙어요', async () => {
  const told = /다른 상품 바코드가 붙어 있어요. 바꾸려면 그 줄을 빼고 다시 찍어 주세요/;
  for (const [codes, again, said] of [[[APPLE1, EAN, APPLE1, EAN2], [APPLE1, EAN2], told], [[APPLE1, EAN, EAN2], [APPLE1, EAN2]], [[APPLE1, EAN], [APPLE1, EAN2]], [[EAN, APPLE1], [EAN2, APPLE1]]]) {
    await withPage(server({ see: byGtin }), async page => {
      for (const x of codes) page.scan(x);
      await page.settle();
      if (said) assert.match(page.status(), said);
      // 둘을 잇달아 찍으면 모른다고 하는 읽기 파일도 있어요
      assert.ok([`${APPLE1} 블랙`, `${APPLE1} 모름`].includes(kinds(page)[0]), kinds(page)[0]);
      await page.click(page.$('.it-del'));
      for (const x of again) page.scan(x);
      await page.settle();
      assert.deepEqual(kinds(page), [`${APPLE1} 실버`]);
      await page.click(page.go());
      assert.deepEqual(unitsOf(page.posts('/intake')[0]), [`${APPLE1} 실버`]);
    }, { stores: lastTime() });
  }
});

test('scan: IMEI는 넣지 않고 알려요', async () => {
  await withPage(server(), async page => {
    page.scan(IMEI);
    await page.settle();
    assert.equal(page.status(), 'IMEI는 넣지 않아요');
    assert.deepEqual(page.numbers(), []);
    page.scan(APPLE1);
    page.scan(IMEI);
    page.scan(EAN2);
    await page.settle();
    assert.equal(page.posts('/intake/read').at(-1).body.rows[0].gtin, EAN2, 'IMEI가 짝짓기를 끊었어요');
  });
});

test('scan: 이미 목록에 있는 번호를 또 찍으면 그 줄이 반짝이고 다시 묻지 않아요', async () => {
  await withPage(server(), async page => {
    page.scan(APPLE1);
    page.scan(APPLE2);
    await page.settle();
    await page.ring(2000);
    const asked = page.posts('/intake/read').length;
    page.scan(`S${APPLE1}`);
    await page.settle();
    assert.equal(page.status(), `이미 목록에 있어요: ${APPLE1}`);
    page.scan(`S${APPLE1}`);
    await page.settle();
    assert.deepEqual(page.rows().map(r => r.tr.classList.contains('flash')), [true, false]);
    assert.deepEqual(page.numbers(), [APPLE1, APPLE2]);
    assert.equal(page.posts('/intake/read').length, asked);
    await page.ring(2000);
    assert.ok(!page.rows()[0].tr.classList.contains('flash'));
  });
});

test('scan: 커서가 단추나 고르기 칸에 있어도 큰 칸으로 들어가고, 단추 · 고른 값은 그대로예요', async () => {
  await withPage(server(), async page => {
    page.scan(APPLE1);
    await page.settle();
    const del = page.rows()[0].tr.querySelector('.it-del');
    del.focus();
    page.scan(APPLE2);
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE1, APPLE2], '찍개의 Enter가 [빼기]를 눌렀어요');
    page.$('#intake-carrier').focus();
    page.scan(APPLE3);
    await page.settle();
    assert.equal(page.$('#intake-carrier').value, '');
    page.active().blur();
    page.scan('1234567');
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE1, APPLE2, APPLE3, '1234567']);
    assert.equal(page.active(), page.box());
    // 빈칸 · Enter로 단추를 누르는 것은 그대로 돼요
    del.focus();
    page.keys(' ', 200);
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE2, APPLE3, '1234567']);
  });
});

test('scan: 운송장 칸 같은 다른 글 칸에 찍은 것은 그 칸의 것이에요', async () => {
  await withPage(server(), async page => {
    await page.click(page.button('더 적기'));
    page.$('#intake-tracking').focus();
    page.scan('123456789012');
    await page.settle();
    assert.equal(page.$('#intake-tracking').value, '123456789012');
    assert.deepEqual(page.numbers(), []);
    assert.equal(page.active(), page.$('#intake-tracking'));
  });
});

test('scan: 비고나 운송장 칸에 커서를 둔 채 폰을 찍어도 목록으로 가고, 적던 글은 그대로예요', async () => {
  await withPage(server(), async page => {
    await page.click(page.button('더 적기'));
    const [note, tracking] = [page.$('#intake-note'), page.$('#intake-tracking')];
    note.focus();
    page.keys('급한 것', 180);
    page.rest(900);
    page.scan(APPLE1);
    page.rest(100);
    page.scan(APPLE2);
    await page.settle();
    assert.deepEqual([page.numbers(), note.value], [[APPLE1, APPLE2], '급한 것'], '찍은 번호가 비고에 들어갔어요');
    page.scan(EAN);
    await page.settle();
    assert.match(page.status(), /상품 바코드를 붙였어요/);
    tracking.focus();
    for (const parcel of ['123456789012', '123456789013']) {
      tracking.value = '';
      page.scan(parcel);
      assert.equal(tracking.value, parcel, '송장 번호가 운송장 칸에서 빠졌어요');
      page.rest(900);
    }
    page.scan(APPLE3);
    page.rest(100);
    page.scan(IMEI);
    await page.settle();
    assert.deepEqual([page.numbers(), tracking.value, page.status()], [[APPLE1, APPLE2, APPLE3], '123456789013', 'IMEI는 넣지 않아요']);
    // 손으로 적은 번호는 그 칸의 글이에요
    note.focus();
    page.typeIn(` ${APPLE1}`);
    await page.settle();
    assert.equal(note.value, `급한 것 ${APPLE1}`);
  });
});

test('scan: "넣었어요"라고 한 뒤에 막힌 번호로 밝혀지면 큰 칸 아래에서도 말해요. 다시 열어도 되풀이하지 않고, [되돌리기]도 안 가려요', async () => {
  const see = r => (r.number === APPLE2 ? { verdict: 'blocked', message: '창동 재고에 이미 있어요' } : byName(r));
  await withPage(server({ see }), async page => {
    page.scan(APPLE1);
    await page.settle();
    assert.equal(page.status(), 'QW3RT5YU8P 넣었어요 · 모두 1대');
    page.scan(APPLE2);
    assert.equal(page.status(), 'GPTEST0001 넣었어요 · 모두 2대');
    await page.settle();
    assert.equal(page.status(), 'GPTEST0001은(는) 못 넣어요: 창동 재고에 이미 있어요');
    await page.open();
    assert.equal(page.status(), 'GPTEST0001은(는) 못 넣어요: 창동 재고에 이미 있어요');
    await page.click(page.button('비우기'));
    await page.paste(`${APPLE1}\n${APPLE2}`);
    assert.equal(page.status(), '2대를 읽었어요 · GPTEST0001은(는) 못 넣어요: 창동 재고에 이미 있어요');
    await page.click(page.rows()[1].tr.querySelector('.it-del'));
    page.scan(APPLE2);
    page.rows()[0].tr.querySelector('.it-del').click();
    await page.settle();
    assert.equal(page.status(), 'QW3RT5YU8P을(를) 뺐어요 · GPTEST0001은(는) 못 넣어요: 창동 재고에 이미 있어요');
    assert.ok(page.button('되돌리기'));
  });
});

test('scan: 글 가운데에 커서를 두거나 글을 고른 채 찍어도 번호가 잘리지 않고, 적던 글만 남아요', async () => {
  await withPage(server({ see: byName }), async page => {
    const box = page.box();
    page.keys('UIP17PR-256 실버', 180);
    box.setSelectionRange(3, 3);
    page.rest(900);
    page.scan(`S${APPLE1}`);
    await page.settle();
    assert.deepEqual([page.numbers(), page.$('#intake-bad').hidden, box.value], [[APPLE1], true, '']);
    assert.match(page.rows()[0].model, /실버/);
    // 모두 고르고 찍으면 그 글은 찍은 것으로 바뀐 것이에요
    page.keys('치던 글', 180);
    box.setSelectionRange(0, 4);
    page.rest(900);
    page.scan(APPLE2);
    await page.settle();
    assert.deepEqual([page.numbers(), page.$('#intake-bad').hidden, box.value], [[APPLE1, APPLE2], true, '']);
    const note = page.$('#intake-note');
    await page.click(page.button('더 적기'));
    await page.write(note, '상자 찌그러짐');
    note.setSelectionRange(2, 2);
    page.rest(900);
    page.scan('1234567');
    await page.settle();
    assert.deepEqual([page.numbers(), note.value], [[APPLE1, APPLE2, '1234567'], '상자 찌그러짐']);
    note.setSelectionRange(0, 3);
    page.rest(900);
    page.scan(APPLE3);
    await page.settle();
    assert.deepEqual([page.numbers(), note.value], [[APPLE1, APPLE2, '1234567', APPLE3], '찌그러짐']);
  });
});

test('scan: 끝에 Enter를 안 치는 찍개면, 손으로 Enter나 [입고 완료]를 누를 때 통째로 읽어요. 그사이 커서를 옮겼어도 안 잘려요', async () => {
  await withPage(server({ see: byName }), async page => {
    page.keys(`S${APPLE1}`);
    page.box().setSelectionRange(3, 3);
    page.rest(900);
    page.key('Enter');
    await page.settle();
    assert.deepEqual([page.numbers(), page.$('#intake-bad').hidden], [[APPLE1], true]);
    page.keys(`S${APPLE2}`);
    page.box().setSelectionRange(3, 3);
    await page.click(page.go());
    assert.deepEqual([page.numbers(), page.$('#intake-bad').hidden, page.box().value], [[APPLE1, APPLE2], true, '']);
    assert.equal(page.posts('/intake').length, 0);
  });
});

test('scan: 글쇠를 누르고 있어서 빨리 이어진 글은 찍은 것이 아니에요', async () => {
  await withPage(server(), async page => {
    const box = page.box();
    page.keys(APPLE1, 180);
    for (let i = 1; i <= 9; i += 1) { page.fire(box, 'keydown', { key: ' ', repeat: i > 1, timeStamp: 9000 + i * 30 }); box.value += ' '; }
    page.fire(box, 'keydown', { key: 'Enter', timeStamp: 9300 });
    const ev = page.fire(box, 'keydown', { key: 'Enter', repeat: true, timeStamp: 9330 });
    assert.ok(ev.defaultPrevented, '큰 칸에 빈 줄이 쌓여요');
    await page.settle();
    assert.match(page.rows()[0].note, /직접 친 번호예요/);
  });
});

test('scan: 끝에 Tab을 치는 찍개도 되고, 손으로 누른 Tab은 다음 칸으로 가요', async () => {
  await withPage(server(), async page => {
    page.keys(APPLE1);
    let ev = page.fire(page.active(), 'keydown', { key: 'Tab', timeStamp: 1000 + APPLE1.length * 5 + 5 });
    await page.settle();
    assert.ok(ev.defaultPrevented);
    assert.deepEqual(page.numbers(), [APPLE1]);
    page.keys('UIP17', 180);
    ev = page.key('Tab');
    assert.ok(!ev.defaultPrevented);
    assert.equal(page.box().value, 'UIP17');
  });
});

test('scan: 한글을 조합하는 중에 친 Enter도 한 번만 읽어요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.write(page.box(), `실버 UIP17PR-256 ${APPLE1} 은`);
    let ev = page.key('Enter', { isComposing: true });
    assert.ok(!ev.defaultPrevented, '조합 중인 Enter를 막으면 글자가 깨져요');
    page.fire(page.box(), 'compositionend', {});
    await page.ring(0);
    assert.deepEqual(page.numbers(), [APPLE1]);
    assert.equal(page.box().value, '');
    // 조합이 끝난 뒤 Enter가 한 번 더 오는 브라우저
    await page.write(page.box(), `${APPLE2} 은`);
    page.key('Enter', { isComposing: true });
    page.fire(page.box(), 'compositionend', {});
    ev = page.key('Enter');
    assert.ok(ev.defaultPrevented);
    await page.ring(0);
    assert.deepEqual(page.numbers(), [APPLE1, APPLE2]);
    assert.equal(page.box().value, '');
  });
});

test('scan: 한글 자판인 채로 찍어도 번호로 읽어요', async () => {
  await withPage(server(), async page => {
    page.scan('ㄴㅂㅈ3ㄱㅅ5ㅛㅕ8ㅔ');
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE1]);
    assert.equal(page.rows()[0].note, '');
  });
});

test('scan: Shift+Enter는 줄만 바꾸고, Enter를 누르면 여러 줄을 한꺼번에 읽어요', async () => {
  await withPage(server({ see: byName }), async page => {
    page.keys('UIP17PR-256 실버', 180);
    const ev = page.key('Enter', { shiftKey: true });
    assert.ok(!ev.defaultPrevented);
    page.box().value += '\n';
    page.keys(`${APPLE1}\n`, 180);
    await page.settle();
    assert.deepEqual(page.rows().map(r => [r.number, /실버/.test(r.model), r.note]), [[APPLE1, true, '직접 친 번호예요. 한 번 더 봐 주세요']]);
  });
});

test('scan: 치다 만 글 뒤에 찍어도 번호를 놓치지 않아요', async () => {
  await withPage(server({ see: byName }), async page => {
    page.keys('UIP17PR-256 실버', 180);
    page.rest(900);
    page.scan(APPLE1);
    await page.settle();
    assert.deepEqual(page.rows().map(r => [r.number, /실버/.test(r.model)]), [[APPLE1, true]]);
    assert.doesNotMatch(page.rows()[0].note, /직접 친/);
  });
});

test('scan: 손으로 한 글자 친 바로 뒤에 찍어도 번호만 목록으로 가요. 숫자만 든 바코드는 찍개가 멈칫해도 뒤를 안 잘라요', async () => {
  await withPage(server(), async page => {
    await page.click(page.button('더 적기'));
    const note = page.$('#intake-note');
    note.focus();
    page.keys('가', 180);
    page.rest(100);
    page.scan(APPLE1);
    await page.settle();
    assert.deepEqual([page.numbers(), note.value], [[APPLE1], '가'], '찍은 번호가 비고에 남았어요');
    page.rest(900);
    page.box().focus();
    page.keys('A', 180);
    page.rest(100);
    page.scan(APPLE2);
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE1, APPLE2], '앞 글자가 번호에 붙었어요');
    page.rest(900);
    page.keys('12');
    page.rest(150);
    page.scan('3456789');
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE1, APPLE2], '아홉 자리 바코드의 뒤만 갤럭시 번호로 넣었어요');
  });
});

test('scan: 바쁜 PC에서 한 번 찍는 사이에 두 번 멈칫해도, 번호가 잘리거나 엉뚱한 번호가 안 들어가요', async () => {
  await withPage(server(), async page => {
    /** 조각 사이마다 0.15초씩 멈칫해요. */
    const slip = async (...parts) => {
      page.rest(900);
      parts.forEach((x, i) => { if (i) page.rest(150); page.keys(x); });
      page.keys('\n');
      await page.settle();
    };
    await slip('QW3R', 'T5', 'YU8P');
    assert.deepEqual([page.numbers(), page.rows()[0].note], [[APPLE1], '']);
    await slip('88', '0609', '7679431');
    assert.deepEqual([page.numbers(), page.text('#intake-bad')], [[APPLE1], ''], '상품 바코드의 뒤 7자리가 갤럭시 번호로 들어갔어요');
    assert.match(page.status(), /상품 바코드를 붙였어요/);
    // 비고에 커서를 두고 찍어도 같아요
    await page.click(page.button('더 적기'));
    page.$('#intake-note').focus();
    await slip('GPT', 'EST', '0001');
    await slip('4', '9015420', '3237518');
    assert.deepEqual([page.numbers(), page.$('#intake-note').value, page.status()], [[APPLE1, APPLE2], '', 'IMEI는 넣지 않아요']);
    // 끝에 Tab을 치는 찍개
    page.box().focus();
    page.rest(900);
    page.keys('GPT');
    page.rest(150);
    page.keys('EST0');
    page.rest(150);
    page.keys('002');
    assert.ok(page.key('Tab').defaultPrevented, '찍개의 Tab이 커서를 옮겼어요');
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE1, APPLE2, APPLE3]);
  });
});

test('scan: 못 알아본 바코드는 못 읽은 줄에 남고, 긴 숫자는 운송장 번호로 넣을 수 있어요', async () => {
  await withPage(server(), async page => {
    page.scan('GPTEST001XX9');
    await page.settle();
    assert.match(page.text('#intake-bad'), /GPTEST001XX9/);
    page.scan('123456789013');
    await page.settle();
    assert.match(page.status(), /폰 번호가 아니라서 넣지 않았어요: 123456789013/);
    await page.click(page.button('운송장 번호로'));
    assert.equal(page.$('#intake-tracking').value, '123456789013');
    assert.equal(page.active(), page.box());
    assert.deepEqual(page.numbers(), []);
  });
});

test('scan: 1000대가 찬 뒤에 찍은 번호는 넣지 않고 못 읽은 줄에 남겨요', async () => {
  await withPage(server(), async page => {
    await page.paste(Array.from({ length: 1000 }, (_, i) => String(3000000 + i)).join('\n'));
    page.scan(APPLE1);
    await page.settle();
    assert.equal(page.numbers().length, 1000);
    assert.match(page.text('#intake-bad'), new RegExp(`${APPLE1}.*한 번에 1000대까지예요`));
    assert.match(page.status(), /이것부터 넣은 다음에/);
  });
});

test('scan: 물음 창이 떠 있으면 아무 일도 안 해요', async () => {
  await withPage(server(), async page => {
    const dlg = new FakeNode('dialog');
    page.body.appendChild(dlg);
    dlg.showModal();
    page.active().blur();
    page.scan(APPLE1);
    const ev = await page.paste(APPLE1, page.body);
    assert.ok(!ev.defaultPrevented);
    assert.deepEqual(page.numbers(), []);
    assert.equal(page.box().value, '');
    // 놓은 사진은 읽지 않아요. 브라우저가 사진을 열어 이 화면이 사라지지는 않게 막아요
    let reads = 0;
    reader.read = async () => { reads += 1; return { photos: [], failed: [] }; };
    const drop = page.fire(page.body, 'drop', { dataTransfer: { types: ['Files'], files: [PNG('a.png')], getData: () => '' } });
    await page.settle();
    assert.deepEqual([drop.defaultPrevented, reads, page.status()], [true, 0, '']);
  });
});

// ───────── PW-4 모델 고르기 ─────────

const finder = (body, path) => {
  const q = new URLSearchParams(path.split('?')[1]).get('q');
  const words = q.toUpperCase().split(/\s+/).filter(Boolean);
  return { status: 200, data: { models: Object.values(M).filter(m => words.every(w => `${m.model_name} ${m.pet_name} ${m.colour} ${m.capacity}`.toUpperCase().includes(w))) } };
};
const QUANTUM = '퀀텀9 블루 1234567\n퀀텀9 블루 7654321';
/** 모델 찾기: 줄에 고를 것은(개통실 · 관리자) 그 줄과 같이 보내요. */
const asks = page => page.calls.filter(c => c.path.startsWith('/intake/models') || (c.body && c.body.find !== undefined));
const query = c => (c.body ? c.body.find : new URLSearchParams(c.path.split('?')[1]).get('q'));

test('pick: 모르는 이름은 한 줄이고, 후보를 한 번 누르면 같은 글이 모두 바뀌어요', async () => {
  await withPage(server({ see: () => ({ candidates: [M.s26, M.silver] }) }), async page => {
    assert.ok(page.$('#intake-groups').hidden);
    await page.paste(QUANTUM);
    const box = page.$('#intake-groups');
    assert.ok(!box.hidden);
    assert.equal(box.querySelectorAll('.it-group').length, 1);
    assert.match(box.textContent, /골라 주세요/);
    assert.match(box.textContent, /퀀텀9 블루/);
    assert.match(box.textContent, /2대/);
    assert.equal(asks(page).length, 0, '찾지도 않았는데 모델을 물었어요');
    await page.click(page.button('블랙', box));
    assert.ok(box.hidden);
    assert.deepEqual(page.rows().map(r => /블랙/.test(r.model)), [true, true]);
    assert.equal(page.active(), page.box());
    await page.paste('퀀텀9 블루 1112899');
    assert.match(page.rows()[2].model, /블랙/, '뒤에 온 같은 글에 안 붙었어요');
    assert.ok(box.hidden);
  });
});

test('pick: 모르는 모델이 여러 가지면 앞의 셋만 펴서 목록이 안 밀려나요. 나머지는 눌러서 보고, 하나를 고르면 다음 것이 올라와요', async () => {
  const names = ['가상폰1', '가상폰2', '가상폰3', '가상폰4', '가상폰5'];
  await withPage(server({ see: r => ({ group: `text:${r.name}`, candidates: [M.silver] }) }), async page => {
    await page.paste(['모델명\t일련번호', ...names.map((x, i) => `${x} 블랙\t100000${i + 1}`)].join('\n'));
    const shown = () => page.$$('.it-group').map(g => g.querySelector('.it-group-name').textContent.slice(0, 4));
    assert.deepEqual(shown(), names.slice(0, 3));
    assert.ok(page.button('나머지 2가지 더 보기'));
    await page.click(page.$('.it-group').querySelector('.it-cand'));
    assert.deepEqual(shown(), names.slice(1, 4));
    await page.click(page.button('나머지 1가지 더 보기'));
    assert.deepEqual([shown(), page.$('.it-groups-more').hidden], [names.slice(1), true]);
    await page.click(page.$('.it-group').querySelector('.it-cand'));
    assert.equal(shown().length, 3);
    // 다 펴 본 것은 그때뿐이에요: 다음에 붙인 것이 많으면 다시 셋만 펴요
    await page.paste('모델명\t일련번호\n가상폰6 블랙\t1000006\n가상폰7 블랙\t1000007');
    assert.deepEqual([shown().length, Boolean(page.button('나머지 2가지 더 보기'))], [3, true]);
  });
});

/**
 * 화면의 자리를 흉내 내요(진짜 화면에서 잰 것): 창의 높이는 high, 목록 위 236(운송장 칸 · 다음 번호 줄이 열렸으면 그 높이 more만큼 더), [골라 주세요] 65 + 한 가지 79 +
 * 더 보기 36, 머리줄 33, 줄 35, 아래 띠 61. 돌려주는 것은 그 번호가 목록 칸 안에, 아래 띠 위에 보이는지예요.
 */
function screen(page, high, more = 0) {
  const scroll = page.$('.it-scroll');
  const trs = () => page.$$('tr[data-row]');
  const top = () => {
    const n = page.$$('.it-group').length;
    return 236 + more + (page.$('#intake-groups').hidden ? 0 : 65 + 79 * n + (page.$('.it-groups-more').hiddenUp() ? 0 : 36));
  };
  const tall = () => Math.min(33 + 35 * trs().length, parseInt(scroll.style.maxHeight, 10) || Math.max(240, high - 332));
  const bar = () => Math.min(high - 61, top() + tall() + 10);
  scroll.scrollTop = 0;
  page.doc.lay = el => {
    if (el === scroll) return [top(), tall()];
    if (el.classList.contains('it-bar')) return [bar(), 61];
    if (el.tag === 'tbody') return [top() + 33 - scroll.scrollTop, 35 * trs().length, 33];
    const at = 33 + 35 * trs().indexOf(el);
    return at < 33 ? null : [top() + at - scroll.scrollTop, 35, at];
  };
  return number => {
    const row = page.rows().find(r => r.number === number).tr.getBoundingClientRect();
    return row.top >= top() + 33 && row.bottom <= Math.min(top() + tall(), bar());
  };
}

test('show: [골라 주세요]가 길어 목록이 아래 띠 밑으로 내려가도, 방금 찍은 줄은 보여요. 좁으면 한 가지씩만 펴요', async () => {
  const four = head => [1, 2, 3, 4].map(i => `${head}${i} 블랙 ${head === '퀀텀' ? 1 : 2}00000${i}`).join('\n');
  const scan = async (page, ...numbers) => { for (const x of numbers) { page.scan(x); page.rest(900); await page.settle(); } };
  const some = n => Array.from({ length: n }, (_, i) => `GPTEST01${10 + i}`);
  const open = page => page.$$('.it-group').length;
  const fit = page => page.$('.it-scroll').style.maxHeight || '';
  for (const [high, left] of [[768, 1], [1080, 3]]) {
    await withPage(server({ see: () => ({ candidates: [M.s26] }) }), async page => {
      const visible = screen(page, high);
      await page.paste(four('퀀텀'));
      assert.deepEqual([open(page), fit(page)], [3, ''], '붙인 뒤에는 고를 것부터 넉넉히 보여요');
      for (const x of some(14)) {
        await scan(page, x);
        assert.ok(visible(x), `${high}: ${x}이(가) 가려졌어요`);
      }
      assert.equal(open(page), left);
      // 이미 있는 번호를 또 찍어도 그 줄이 보여요
      await scan(page, '1000001');
      assert.ok(visible('1000001'));
      // 찍기를 멈추고 줄을 고치면 목록은 처음 높이예요
      await page.click(page.rows()[0].tr.querySelector('.it-model'));
      assert.equal(fit(page), '');
      // 다 고른 뒤에 또 붙이면 다시 셋씩 펴요
      while (open(page)) await page.click(page.$('.it-group').querySelector('.it-cand'));
      await page.paste(four('버디'));
      assert.deepEqual([open(page), fit(page)], [3, '']);
    });
  }
  // 작은 노트북에서 운송장 칸까지 열려 한 줄도 안 남으면, 고를 것을 모두 접어 둬요
  await withPage(server({ see: () => ({ candidates: [M.s26] }) }), async page => {
    const visible = screen(page, 625, 89);
    await page.paste(four('퀀텀'));
    for (const x of some(5)) {
      await scan(page, x);
      assert.ok(visible(x), `625: ${x}이(가) 가려졌어요`);
    }
    assert.deepEqual([open(page), page.$('.it-groups-more').textContent], [0, '4가지 보기']);
    await page.click(page.button('4가지 보기'));
    assert.deepEqual([open(page), page.$('.it-groups-more').hiddenUp()], [4, true]);
    while (open(page)) await page.click(page.$('.it-group').querySelector('.it-cand'));
    await page.paste(four('버디'));
    assert.equal(open(page), 3);
  });
  // 찍은 번호의 답이 와서 고를 것이 새로 생겨도, 밀려난 줄이 다시 보여요
  await withPage(server({ see: r => (r.gtin ? {} : { model: M.silver, how: 'name' }) }), async page => {
    const visible = screen(page, 768);
    await scan(page, ...some(12), EAN);
    assert.equal(open(page), 1);
    assert.ok(visible('GPTEST0121'));
  });
});

test('show: 목록의 끝 줄에서 모델을 찾으면, 답이 온 뒤 찾은 것까지 보이게 굴러요. 그사이 큰 칸으로 갔으면 안 굴러요', async () => {
  for (const away of [false, true]) {
    const gate = hold();
    await withPage(server({ 'GET /intake/models': async (body, path) => { await gate.wait; return finder(body, path); } }), async page => {
      await page.paste('GPTEST0001\nGPTEST0002');
      await page.click(page.rows()[1].tr.querySelector('.it-model'));
      const input = page.$('.it-scroll').querySelector('.it-q');
      if (away) page.$('#intake-text').focus();
      gate.go();
      await page.settle();
      assert.ok(page.$('.it-scroll').querySelector('.it-opt'));
      assert.equal(input.scrolled > 0, !away);
    });
  }
});

test('show: 모델 찾기 칸에 커서가 가면, 그 밑에 열리는 찾은 모델까지 아래 띠 위로 오게 굴러요', () => {
  const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const px = (rule, key) => Number((new RegExp(`\\n${rule} \\{[^}]* ${key}: (?:min\\()?(\\d+)px`).exec(css) || [])[1]);
  assert.ok(px('\\.it-find \\.it-q', 'scroll-margin-bottom') >= px('\\.it-opts', 'max-height') + 61);
});

test('pick: 두 번 딸깍해도 한 번만 눌려요: 같은 자리로 올라온 다음 묶음의 색 · 다음 줄의 [빼기]는 안 눌리고, 연 칸도 안 닫혀요', async () => {
  await withPage(server({ see: () => ({ candidates: [M.silver, M.orange] }), 'GET /intake/models': finder }), async page => {
    /** 두 번 딸깍: 첫 번에 화면이 바뀌면, 두 번째는 그 자리에 새로 온 것이 받아요. */
    const twice = async find => {
      await page.click(find());
      page.fire(find(), 'click', { detail: 2 });
      await page.settle();
    };
    const picked = () => page.rows().map(r => /실버|오렌지|블랙/.test(r.model));
    await page.paste(`퀀텀7 ${APPLE1}\n퀀텀8 ${APPLE2}\n퀀텀9 ${APPLE3}`);
    await twice(() => page.$('#intake-groups').querySelector('.it-cand'));
    assert.deepEqual(picked(), [true, false, false]);
    for (const g of page.$$('.it-group')) {
      g.querySelector('.it-q').focus();
      page.key('ArrowDown');
      await page.settle();
    }
    await twice(() => page.$('#intake-groups').querySelector('.it-opt'));
    assert.deepEqual(picked(), [true, true, false]);
    await twice(() => page.button('모델 고정'));
    assert.equal(page.$('#intake-pin').hidden, false);
    await twice(() => page.button('더 적기'));
    assert.equal(page.$('.it-more').hidden, false);
    await twice(() => page.$('.it-model'));
    assert.ok(page.$('tr.it-pick'), '연 칸이 도로 닫혔어요');
    await twice(() => page.$('.it-del'));
    assert.deepEqual(page.numbers(), [APPLE2, APPLE3]);
    // 글쇠로는 이어서 눌러도 돼요
    page.$('.it-del').click();
    page.$('.it-del').click();
    assert.deepEqual(page.numbers(), []);
  });
});

test('pick: 찾기 칸에서 치고 화살표 · Enter로 골라요', async () => {
  await withPage(server({ 'GET /intake/models': finder }), async page => {
    await page.paste(QUANTUM);
    const input = page.$('#intake-groups').querySelector('.it-q');
    input.focus();
    page.keys('17 프로', 180);
    await page.settle();
    assert.equal(asks(page).length, 0, '글쇠마다 물었어요');
    await page.ring(200);
    assert.deepEqual(asks(page).map(query), ['17 프로']);
    const opts = () => page.$('#intake-groups').querySelectorAll('.it-opt');
    assert.equal(opts().length, 2);
    // 여럿이면 저절로 고르지 않아요: 첫 Enter는 첫 줄을 짚기만 해요
    page.key('Enter');
    await page.settle();
    assert.equal(opts().length, 2);
    assert.equal(opts()[0].attrs['aria-selected'], 'true');
    assert.equal(input.attrs['aria-activedescendant'], opts()[0].attrs.id);
    page.key('ArrowDown');
    assert.equal(opts()[1].attrs['aria-selected'], 'true');
    page.key('ArrowUp');
    page.key('ArrowDown');
    page.key('Enter');
    await page.settle();
    assert.deepEqual(page.rows().map(r => /오렌지/.test(r.model)), [true, true]);
    assert.equal(page.active(), page.box());
  });
});

test('pick: 하나로 좁혀지면 Enter 한 번이고, 답이 오기 전에 누른 Enter도 기다렸다가 골라요', async () => {
  await withPage(server({ 'GET /intake/models': finder }), async page => {
    await page.paste(QUANTUM);
    page.$('#intake-groups').querySelector('.it-q').focus();
    page.keys('17 프로 256 오렌지\n', 180);
    await page.settle();
    assert.deepEqual(asks(page).map(query), ['17 프로 256 오렌지']);
    assert.match(page.rows()[0].model, /오렌지/);
  });
});

test('pick: 여럿이 찾아져도 적은 글과 꼭 맞는 것이 하나면 그것을 짚어요. 맨 위의 프로맥스를 고르지 않아요', async () => {
  const max = { ...M.silver, model_id: 33, model_name: 'UIP17PM-256 (아이폰 17 프로맥스 256G)', pet_name: '아이폰 17 프로맥스 256G' };
  await withPage(server({ 'GET /intake/models': () => ({ status: 200, data: { models: [max, M.orange, M.silver] } }) }), async page => {
    const find = () => page.$('#intake-groups').querySelector('.it-q');
    const marked = () => page.$('#intake-groups').querySelectorAll('.it-opt').map(o => o.attrs['aria-selected']).indexOf('true');
    await page.paste(QUANTUM);
    find().focus();
    page.keys('아이폰17프로 256 실버', 180);
    await page.ring(200);
    assert.equal(marked(), 2);
    page.key('Enter');
    await page.settle();
    assert.deepEqual(page.rows().map(r => /프로 256G.*실버/.test(r.model)), [true, true]);
    // 답이 오기 전에 누른 Enter도요
    await page.paste(`퀀텀8 ${APPLE3}`);
    find().focus();
    page.keys('17 프로 256 오렌지\n', 180);
    await page.settle();
    assert.match(page.rows()[2].model, /프로 256G.*오렌지/);
    // 색을 안 적었으면 고르게 해요
    await page.paste('퀀텀9 GPTEST0003');
    find().focus();
    page.keys('아이폰17프로 256', 180);
    await page.ring(200);
    assert.equal(marked(), -1);
  });
});

test('pick · pin: 찾은 것이 하나뿐이어도 적은 글과 갈래 · 용량 · 색이 다르면 저절로 고르지 않아요. 미리 누른 Enter도 짚기만 해요', async () => {
  const ultra = { ...M.s26, model_id: 31, model_name: 'SM-S948N_512G', pet_name: '갤럭시 S26 울트라 512G', colour: '화이트', capacity: '512G' };
  const black = { ...M.silver, model_id: 32, model_name: 'UIP17-256 (아이폰 17 256G)', pet_name: '아이폰 17 256G', colour: '블랙' };
  for (const [text, m] of [['S26 화이트', ultra], ['S26 512 블랙', M.s26], ['아이폰17 화이트', black], ['17 프로 오렌지', M.orange]]) {
    await withPage(server({ 'GET /intake/models': () => ({ status: 200, data: { models: [m] } }) }), async page => {
      const opt = box => page.$(box).querySelector('.it-opt').attrs['aria-selected'];
      // 큰 칸에 친 것
      page.typeIn(text);
      await page.settle();
      assert.equal(page.$('.it-pinned'), null, text);
      assert.match(page.status(), /어느 모델인지 골라 주세요/);
      assert.equal(opt('#intake-pin'), 'false');
      page.key('Enter');
      await page.settle();
      assert.deepEqual([page.$('.it-pinned'), opt('#intake-pin')], [null, 'true'], text);
      assert.match(page.text('#intake-pin'), /맞으면 Enter를 한 번 더 눌러 주세요/);
      page.key('Enter');
      await page.settle();
      assert.ok(page.$('.it-pinned'), text);
      // 찾기 칸에 치고 답이 오기 전에 누른 Enter
      await page.paste(QUANTUM);
      page.$('#intake-groups').querySelector('.it-q').focus();
      page.keys(`${text}\n`, 180);
      await page.settle();
      assert.deepEqual([page.rows()[0].model, opt('#intake-groups')], ['모델 고르기', 'true'], text);
    });
  }
});

test('pick: 늦게 온 찾기 답은 새로 친 글의 것을 덮지 않아요', async () => {
  const gates = {};
  await withPage(server({ 'GET /intake/models': async (body, path) => { const q = new URLSearchParams(path.split('?')[1]).get('q'); gates[q] = hold(); await gates[q].wait; return finder(body, path); } }), async page => {
    await page.paste(QUANTUM);
    const input = page.$('#intake-groups').querySelector('.it-q');
    input.focus();
    await page.write(input, '오렌지');
    await page.ring(200);
    await page.write(input, 'S26');
    await page.ring(200);
    gates.S26.go();
    await page.settle();
    gates['오렌지'].go();
    await page.settle();
    const opts = page.$('#intake-groups').querySelectorAll('.it-opt');
    assert.deepEqual(opts.map(o => /블랙/.test(o.textContent)), [true]);
  });
});

test('pick: Enter를 누르고 답을 기다리는 사이 후보를 눌러 고르거나 그 칸을 닫으면, 늦게 온 답이 모델을 안 바꿔요', async () => {
  for (const [how, leave, model] of [
    ['후보를 누름', page => page.click(page.button('블랙', page.$('#intake-groups'))), /블랙/],
    ['줄을 뺌', page => page.click(page.rows()[0].tr.querySelector('.it-del')), null],
  ]) {
    const h1 = hold();
    await withPage(server({ see: () => ({ candidates: [M.s26] }), 'GET /intake/models': async (b, p) => { await h1.wait; return finder(b, p); } }), async page => {
      await page.paste('퀀텀9 블루 1234567');
      page.$('#intake-groups').querySelector('.it-q').focus();
      page.keys('17 프로 256 오렌지\n', 180);
      await page.settle();
      await leave(page);
      const before = [page.status(), page.rows().map(r => r.model)];
      h1.go();
      await page.settle();
      assert.deepEqual([page.status(), page.rows().map(r => r.model)], before, how);
      if (model) assert.match(page.rows()[0].model, model);
      // 같은 글이 다시 와도 버린 답이 붙지 않아요
      await page.paste('퀀텀9 블루 7654321');
      assert.doesNotMatch(page.rows().at(-1).model, /오렌지/, how);
    });
  }
});

test('pick: 찾기가 안 되거나 맞는 것이 없으면 말해요', async () => {
  let ok = false;
  await withPage(server({ 'GET /intake/models': (body, path) => (ok ? finder(body, path) : null) }), async page => {
    await page.paste(QUANTUM);
    const box = page.$('#intake-groups');
    const input = box.querySelector('.it-q');
    await page.write(input, '오렌지');
    await page.ring(200);
    assert.match(box.querySelector('.it-found').textContent, /못 찾아봤어요/);
    ok = true;
    await page.write(input, '없는모델');
    await page.ring(200);
    assert.match(box.querySelector('.it-found').textContent, /맞는 모델이 없어요/);
    page.key('Escape');
    await page.settle();
    assert.equal(input.value, '');
    assert.equal(box.querySelector('.it-found').textContent, '');
  });
});

test('pick: 글을 보고 고른 모델은 그 상자의 상품 바코드를 찍어도 그대로고, 서버가 다른 모델로 알고 있으면 물어요', async () => {
  let known = null;
  await withPage(server({ see: r => (r.gtin && known ? { model: known, how: 'gtin' } : {}) }), async page => {
    await page.paste(QUANTUM);
    await page.write(page.$('#intake-groups').querySelector('.it-q'), 'S942N');
    await page.ring(200);
    await page.click(page.$$('.it-opt').find(o => /S942N/.test(o.textContent)));
    const [a, b] = page.numbers();
    page.scan(a);
    page.scan(EAN);
    await page.settle();
    assert.deepEqual(page.rows().map(r => /S942N/.test(r.model)), [true, true]);
    assert.ok(page.$('#intake-groups').hidden, '고른 모델을 또 물었어요');
    assert.doesNotMatch(page.rows()[0].note, /맞나요/);
    known = M.silver;
    page.scan(b);
    page.scan(EAN);
    await page.settle();
    assert.match(page.rows()[1].model, /S942N/, '고른 모델이 말없이 바뀌었어요');
    assert.match(page.rows()[1].note, /바코드로 찾은 모델은 달라요\(UIP17PR-256 .* · 실버\)\. 고른 모델이 맞나요\?/);
    // 같은 모델을 다시 고르면 맞다는 뜻이에요
    await page.click(page.rows()[1].tr.querySelector('.it-model'));
    await page.ring(200);
    await page.click(page.$$('.it-opt').find(o => /S942N/.test(o.textContent)));
    assert.match(page.rows()[1].model, /S942N/);
    assert.doesNotMatch(page.rows()[1].note, /맞나요/);
  });
});

test('pick: 상품 바코드도 한 줄이고 그 번호가 보여요', async () => {
  await withPage(server({ see: r => (r.gtin ? { group: `gtin:${r.gtin}` } : {}) }), async page => {
    page.scan(APPLE1);
    page.scan(EAN2);
    await page.settle();
    assert.match(page.text('#intake-groups'), new RegExp(`상품 바코드.*${EAN2}`));
  });
});

test('pick: 줄의 모델을 누르면 바꿀 수 있고, 다음부터도 할지 물어요', async () => {
  await withPage(server({ see: r => ({ ...byName(r), group: 'text:UIP17PR256실버' }), 'GET /intake/models': finder }), async page => {
    await page.paste(`UIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}`);
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    const pick = page.$('.it-pick');
    assert.ok(pick);
    assert.equal(page.active(), pick.querySelector('.it-q'));
    // 열자마자 같은 모델의 다른 색이 보여요
    assert.deepEqual(asks(page).map(query), [M.silver.model_name]);
    const opts = pick.querySelectorAll('.it-opt');
    assert.equal(opts.length, 2);
    await page.click(opts[1]);
    assert.deepEqual(page.rows().map(r => /오렌지/.test(r.model)), [true, false], '이 번호만 먼저 바뀌어야 해요');
    assert.match(page.text('.it-pick'), /다음부터도 이 모델로 할까요\?/);
    await page.click(page.button('다음부터도'));
    assert.deepEqual(page.rows().map(r => /오렌지/.test(r.model)), [true, true]);
    assert.equal(page.$('.it-pick'), null);
    assert.equal(page.active(), page.box());
    // 지금 모델을 그대로 다시 고르면 또 묻지 않고 닫아요
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    await page.click(page.$('.it-pick').querySelectorAll('.it-opt').find(o => /오렌지/.test(o.textContent)));
    assert.deepEqual([page.$('.it-pick'), page.active()], [null, page.rows()[0].tr.querySelector('.it-model')]);
  });
});

test('pick: 모델을 모르던 줄에서 골라도 [골라 주세요]처럼 같은 글이 모두 바뀌고, 더 묻지 않아요', async () => {
  await withPage(server({ see: () => ({ candidates: [M.s26, M.silver] }), 'GET /intake/models': finder }), async page => {
    await page.paste(QUANTUM);
    await page.click(page.rows()[1].tr.querySelector('.it-model'));
    await page.click(page.button('블랙', page.$('.it-pick')));
    assert.deepEqual([page.rows().map(r => /블랙/.test(r.model)), page.$('.it-pick'), page.$('#intake-groups').hidden], [[true, true], null, true]);
  });
});

test('pick: [이 번호만] · [이번만 2대]', async () => {
  const see = r => ({ ...byName(r), group: 'text:UIP17PR256실버' });
  for (const [text, want] of [['이 번호만', [true, false]], ['이번만 2대', [true, true]]]) {
    await withPage(server({ see, 'GET /intake/models': finder }), async page => {
      await page.paste(`UIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}`);
      await page.click(page.rows()[0].tr.querySelector('.it-model'));
      await page.click(page.$('.it-pick').querySelectorAll('.it-opt')[1]);
      await page.click(page.button(text));
      assert.deepEqual(page.rows().map(r => /오렌지/.test(r.model)), want);
      assert.equal(page.$('.it-pick'), null);
    });
  }
});

test('pick: 직원에게는 다음부터를 묻지 않고, 새 모델도 만들지 않아요', async () => {
  await withPage(server({ see: r => ({ ...byName(r), group: r.name ? `text:${r.name}` : null }), 'GET /intake/models': finder, lists: STAFF_LISTS }), async page => {
    await page.paste(`UIP17PR-256 실버 ${APPLE1}\n퀀텀9 블루 1234567`);
    assert.match(page.text('#intake-groups'), /안 골라도 돼요. 개통실이 확인할 때 정해요/);
    assert.equal(page.button('새 모델 만들기'), undefined);
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    assert.equal(page.button('새 모델 만들기'), undefined);
    await page.click(page.$('.it-pick').querySelectorAll('.it-opt')[1]);
    assert.match(page.rows()[0].model, /오렌지/);
    assert.equal(page.$('.it-pick'), null, '직원에게 다음부터를 물었어요');
    assert.equal(page.active(), page.box());
  }, { session: STAFF });
});

// keeps(서버가 후보마다 줘요): true면 고르기만 해도 그 글을 기억하고, false면 [다음부터도]라고 해야 기억하고, null이면 그래도 안 기억해요.
const keeping = keeps => ({ candidates: [{ ...M.s26, keeps }, { ...M.silver, keeps }] });

test('teach: 고르기만 해서는 기억하지 않는 글이면, 처음 고를 때 그 줄 아래에서 다음부터도 할지 물어요', async () => {
  for (const [text, rebind] of [['다음부터도', ['text:퀀텀9블루']], ['이번만', []]]) {
    for (const where of ['골라 주세요', '줄']) {
      await withPage(server({ see: () => keeping(false) }), async page => {
        await page.paste(`거래처: 가상거래처\n${QUANTUM}`);
        if (where === '줄') await page.click(page.rows()[1].tr.querySelector('.it-model'));
        await page.click(page.button('블랙', where === '줄' ? page.$('.it-pick') : page.$('#intake-groups')));
        assert.deepEqual(page.rows().map(r => /블랙/.test(r.model)), [true, true], where);
        assert.equal(page.text('.it-pick'), '다음부터도 이 모델로 할까요?이번만다음부터도', where);
        const under = page.$('#intake-groups').hidden && page.$('.it-pick').parent.children.indexOf(page.$('.it-pick'));
        assert.deepEqual([under, page.active().textContent], [where === '줄' ? 2 : 1, '이번만'], '그 글의 줄 아래에서 물어야 해요');
        await page.click(page.button(text));
        assert.deepEqual([page.$('.it-pick'), page.active()], [null, page.box()]);
        await page.click(page.go());
        const [{ body }] = page.posts('/intake');
        assert.deepEqual([body.rebind, body.units.map(u => [u.model_id, u.picked])], [rebind, [[9, true], [9, true]]], `${where} ${text}`);
      });
    }
  }
});

test('teach: 저절로 기억할 글이거나 말해도 안 기억할 글이면 안 물어요. 직원에게도 안 물어요', async () => {
  for (const [keeps, session] of [[true, OFFICE], [null, OFFICE], [undefined, OFFICE], [false, STAFF]]) {
    await withPage(server({ see: () => keeping(keeps), lists: session === STAFF ? STAFF_LISTS : LISTS }), async page => {
      await page.paste(QUANTUM);
      await page.click(page.button('블랙', page.$('#intake-groups')));
      assert.deepEqual([page.$('.it-pick'), page.active(), page.rows().every(r => /블랙/.test(r.model))], [null, page.box(), true], `${keeps}`);
    }, { session });
  }
});

test('teach: 찾아서 고른 모델도 기억하지 않는 글이면 물어요. 글쇠로 골랐으면 답한 뒤에 다음 글로 가요', async () => {
  await withPage(server({ see: () => ({}), 'GET /intake/models': finder, keeps: () => false }), async page => {
    await page.paste('거래처: 가상거래처\n퀀텀9 블루 1234567\n퀀텀8 블루 7654321');
    page.$('#intake-groups').querySelector('.it-q').focus();
    page.keys('S942N_256G 블랙', 180);
    page.key('Enter');
    await page.settle();
    // 붙인 글은 주소에 안 적고 그 줄과 같이 보내요
    const [{ path, body }] = asks(page);
    assert.deepEqual([path, body.find, body.rows.map(r => [r.brand, r.number, r.name, r.supplier_id])], ['/intake/read', 'S942N_256G 블랙', [['samsung', '1234567', '퀀텀9 블루', 1]]]);
    page.key('Enter');
    await page.settle();
    assert.equal(page.text('.it-pick'), '다음부터도 이 모델로 할까요?이번만다음부터도');
    page.keys('\n', 180);
    await page.settle();
    const [next] = page.$('#intake-groups').querySelectorAll('.it-group');
    assert.deepEqual([page.$('.it-pick'), next.querySelector('.it-group-name').textContent, page.active()], [null, '퀀텀8 블루', next.querySelector('.it-q')]);
    // 모델이 있는 줄을 바꿀 때는 어차피 묻고, [모델 고정]은 기억하지 않아서 줄을 안 보내요
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    await page.click(page.button('모델 고정'));
    assert.deepEqual(asks(page).slice(1).map(c => c.path.split('?')[0]), ['/intake/models', '/intake/models']);
  });
  await withPage(server({ see: () => ({}), 'GET /intake/models': finder, lists: STAFF_LISTS }), async page => {
    await page.paste('퀀텀9 블루 1234567');
    page.$('#intake-groups').querySelector('.it-q').focus();
    page.keys('S942N', 180);
    page.key('Enter');
    await page.settle();
    assert.deepEqual(asks(page).map(c => c.path), ['/intake/models?q=S942N'], '가르칠 수 없는 직원이에요');
  }, { session: STAFF });
});

test('teach: 묻고 있는 글의 첫 줄을 뺐으면 남은 줄 아래에서 물어요', async () => {
  await withPage(server({ see: () => keeping(false) }), async page => {
    await page.paste(`거래처: 가상거래처\n${QUANTUM}`);
    await page.click(page.rows()[0].tr.querySelector('.it-del'));
    await page.click(page.button('블랙', page.$('#intake-groups')));
    assert.deepEqual([page.numbers(), page.text('.it-pick')], [['7654321'], '다음부터도 이 모델로 할까요?이번만다음부터도']);
    await page.click(page.button('다음부터도'));
    await page.click(page.go());
    const [{ body }] = page.posts('/intake');
    assert.deepEqual([body.rebind, body.units.map(u => [u.number, u.model_id])], [['text:퀀텀9블루'], [['7654321', 9]]]);
  });
});

test('teach: 모델을 모르는 줄을 열어 찾아서 골라도 물어요. 찾을 때 그 줄도 같이 보내요', async () => {
  await withPage(server({ see: () => ({}), 'GET /intake/models': finder, keeps: () => false }), async page => {
    await page.paste('거래처: 가상거래처\n퀀텀9 블루 1234567');
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    page.$('.it-pick').querySelector('.it-q').focus();
    page.keys('S942N', 180);
    page.key('Enter');
    await page.settle();
    assert.deepEqual(asks(page).map(c => [query(c), c.body && c.body.rows.map(r => [r.number, r.name])]), ['', 'S942N'].map(q => [q, [['1234567', '퀀텀9 블루']]]));
    page.key('Enter');
    await page.settle();
    assert.equal(page.text('.it-pick'), '다음부터도 이 모델로 할까요?이번만다음부터도');
    await page.click(page.button('다음부터도'));
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => c.body.rebind), [['text:퀀텀9블루']]);
  });
});

test('teach: 폰클 이름이 거래처마다 다른 폰도 색을 별명으로 적은 글이면, 고를 때도 줄에서 바꿀 때도 다음부터도 할지 물어요', async () => {
  const see = () => ({ by_supplier: true, candidates: [{ ...M.silver, keeps: false }, { ...AIP, keeps: false }] });
  for (const [keeps, asked] of [[false, true], [null, false]]) {
    await withPage(server({ see, 'GET /intake/models': finder, keeps: () => keeps }), async page => {
      await page.paste(`거래처: 가상거래처\n아이폰 17 프로 256 새벽빛 ${APPLE1}`);
      await page.click(page.button('실버', page.$('#intake-groups')));
      assert.equal(page.text('.it-pick'), '다음부터도 이 모델로 할까요?이번만다음부터도');
      await page.click(page.button('이번만'));
      // 잘못 골라서 그 줄에서 다시 골라요. 찾을 때 그 줄도 같이 보내서, 고르면 기억하는지 알아요
      await page.click(page.rows()[0].tr.querySelector('.it-model'));
      await page.click(page.$('.it-pick').querySelectorAll('.it-opt').find(o => /오렌지/.test(o.textContent)));
      assert.match(page.rows()[0].model, /오렌지/);
      assert.equal(page.text('.it-pick'), asked ? '다음부터도 이 모델로 할까요?이번만다음부터도' : null, `${keeps}`);
      if (asked) await page.click(page.button('다음부터도'));
      await page.click(page.go());
      const [{ body }] = page.posts('/intake');
      assert.deepEqual([body.rebind, body.units.map(u => [u.model_id, u.picked])], asked ? [['text:아이폰17프로256새벽빛'], [[8, true]]] : [[], [[8, false]]]);
    });
  }
  // 그렇게 가르친 글로 온 줄은 이름을 거래처가 정했어도 그 글을 잊을 수 있어요
  const known = () => ({ by_supplier: true, model: M.silver, how: 'supplier', told_by: 'text', candidates: [AIP] });
  await withPage(server({ see: known, 'POST /model-keys/forget': () => ({ status: 200, data: { model_id: 7, forgot_keys: [] } }) }), async page => {
    await page.paste(`아이폰 17 프로 256 새벽빛 ${APPLE1}`);
    assert.equal(page.rows()[0].note, '이 거래처에서 늘 들어오던 이름이에요AIP17PR-256(으)로 바꾸기이 글 잊기');
    await page.click(page.button('이 글 잊기'));
    assert.deepEqual(page.posts('/model-keys/forget').map(c => c.body), [{ kind: 'text', key: '아이폰 17 프로 256 새벽빛' }]);
  });
});

/** 서버가 기억해 둔 글 · 바코드를 잊는 셈 치기. */
const memory = (more = {}) => {
  const known = new Set(['퀀텀9블루', EAN]);
  const at = r => (r.gtin ? r.gtin : (r.name || '').replace(/\s/g, ''));
  const see = r => (known.has(at(r)) ? { model: M.s26, how: r.gtin ? 'gtin' : 'text' } : at(r) === '퀀텀9블루' ? keeping(false) : byName(r));
  const forget = body => {
    const key = body.key.replace(/\s/g, '');
    return known.delete(key) ? { status: 200, data: { model_id: 9, forgot_keys: [{ kind: body.kind, key }] } } : refuse(404, 'not_found', '없는 것이에요');
  };
  return { see, 'POST /model-keys/forget': forget, 'GET /intake/models': finder, ...more };
};

test('forget: 기억한 글 · 상품 바코드로 정한 줄에만 잊는 단추가 있어요. 잊으면 이번 폰의 모델은 그대로 두고 다시 물어요', async () => {
  await withPage(server(memory()), async page => {
    await page.paste(`거래처: 가상거래처\n${QUANTUM}\nUIP17PR-256 실버 ${APPLE1}`);
    page.scan('1112899');
    page.scan(EAN);
    await page.settle();
    assert.deepEqual(page.rows().map(r => r.note), ['이 글 잊기', '이 글 잊기', '', '이 바코드 잊기']);
    const reads = looks(page).length;
    await page.click(page.button('이 글 잊기'));
    assert.deepEqual(page.posts('/model-keys/forget').map(c => c.body), [{ kind: 'text', key: '퀀텀9 블루' }]);
    assert.equal(page.status(), '이 글을 잊었어요. 이번 폰은 지금 모델 그대로 두고, 다음부터는 다시 물어요(글에 모델이 다 적혀 있으면 적힌 대로 붙어요)');
    assert.deepEqual(looks(page).slice(reads).map(rows => rows.map(([number]) => number)), [['1234567', '7654321']], '같은 글의 번호만 다시 물어요');
    assert.deepEqual([page.rows().map(r => r.note), codes(page)], [['', '', '', '이 바코드 잊기'], ['SM-S942N_256G', 'SM-S942N_256G', 'UIP17PR-256', 'SM-S942N_256G']]);
    assert.deepEqual([page.$('#intake-groups').hidden, page.active()], [true, page.box()]);
    await page.click(page.button('이 바코드 잊기'));
    assert.equal(page.status(), '이 바코드를 잊었어요. 이번 폰은 지금 모델 그대로 두고, 다음부터는 다시 물어요');
    // 뒤에 온 같은 글은 다시 물어요
    await page.paste('퀀텀9 블루 0193407');
    assert.equal(page.text('.it-group-name'), '퀀텀9 블루');
    // 잘못 눌렀으면 지금 모델을 다시 골라 또 가르칠 수 있어요
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    await page.click(page.$('.it-pick').querySelectorAll('.it-opt').find(o => /S942N/.test(o.textContent)));
    assert.match(page.text('.it-pick'), /다음부터도 이 모델로 할까요\?/);
    await page.click(page.button('다음부터도'));
    await page.click(page.go());
    const [{ body }] = page.posts('/intake');
    assert.deepEqual(body.rebind, ['text:퀀텀9블루']);
    assert.deepEqual(body.units.map(u => [u.number, u.model_id, u.picked, u.gtin_doubt]), [['1234567', 9, true, false], ['7654321', 9, true, false], [APPLE1, 7, false, false], ['1112899', 9, false, true], ['0193407', 9, true, false]]);
  });
});

test('forget: 잊었다는 답이 오기 전에 [입고 완료]를 눌러도 기다려요. 그 바코드를 그 모델로 또 가르치면 안 돼요', async () => {
  const gone = { status: 200, data: { model_id: 9, forgot_keys: [] } };
  for (const [answer, sent, said] of [[gone, [[['1112899', 9, true]]], null], [null, [], '못 잊어서 아직 안 넣었어요. 서버에 닿지 않아요. 잠깐 뒤 다시 해 주세요']]) {
    const h = hold();
    await withPage(server(memory({ 'POST /model-keys/forget': async () => { await h.wait; return answer; } })), async page => {
      await page.choose(page.$('#intake-supplier'), '1');
      page.box().focus();
      page.scan('1112899');
      page.scan(EAN);
      await page.settle();
      await page.click(page.button('이 바코드 잊기'));
      // 눌렀다는 것이 보이고, 두 번 안 눌려요. 서버가 답을 안 하면 그만둬요
      assert.deepEqual([page.rows()[0].wait, page.rows()[0].note, codes(page)], [true, '보는 중이에요', ['SM-S942N_256G']]);
      assert.ok([...page.timers.values()].some(t => t.ms === 20_000), '답이 안 오면 끝없이 기다려요');
      await page.click(page.go());
      assert.deepEqual([page.posts('/intake').length, page.status()], [0, '번호를 보고 있어요. 다 보면 이어서 넣을게요']);
      h.go();
      await page.settle();
      assert.deepEqual(page.posts('/intake').map(c => c.body.units.map(u => [u.number, u.model_id, u.gtin_doubt])), sent);
      if (!said) return;
      assert.equal(page.status(), said);
      assert.deepEqual([page.rows()[0].wait, page.rows()[0].note], [false, '이 바코드 잊기']);
    });
  }
});

test('forget: 그대로 둔 폰은 뒤에 온 같은 글의 모델을 골라도 말없이 안 바뀌어요. 같이 바꿀지 줄 아래에서 물어요', async () => {
  for (const [answer, teach, want, rebind] of [['그대로 두기', '다음부터도', [9, 9, 7], ['text:퀀텀9블루']], ['2대도 바꾸기', '이번만', [7, 7, 7], []]]) {
    await withPage(server(memory()), async page => {
      await page.paste(`거래처: 가상거래처\n${QUANTUM}`);
      await page.click(page.button('이 글 잊기'));
      await page.paste('퀀텀9 블루 0193407');
      const group = page.$('#intake-groups');
      assert.equal(group.querySelector('.it-group-n').textContent, '1대');
      await page.click(group.querySelectorAll('.it-cand')[1]);
      assert.deepEqual([page.text('.it-pick'), page.rows().map(r => r.model.split(' ')[0])], ['이 글을 잊을 때 그대로 둔 2대도 이 모델로 할까요?그대로 두기2대도 바꾸기', ['SM-S942N_256G', 'SM-S942N_256G', 'UIP17PR-256']]);
      await page.click(page.button(answer));
      // 다음부터도 할지는 그다음에 물어요. 그대로 두기로 한 폰까지 바꾸지 않아요
      assert.match(page.text('.it-pick'), /^다음부터도 이 모델로 할까요\?/);
      await page.click(page.button(teach));
      assert.deepEqual([page.$('.it-pick'), page.active()], [null, page.box()]);
      await page.click(page.go());
      const [{ body }] = page.posts('/intake');
      assert.deepEqual([body.units.map(u => u.model_id), body.rebind], [want, rebind]);
    });
  }
});

test('forget: 못 잊었으면 까닭을 말하고 그대로 둬요. 그사이 벌써 잊은 것이면 잊은 것이에요. 직원에게는 단추가 없어요', async () => {
  for (const [answer, said, left] of [[null, '못 잊었어요. 서버에 닿지 않아요. 잠깐 뒤 다시 해 주세요', '이 글 잊기'], [refuse(404, 'not_found', '없는 것이에요'), /^이 글을 잊었어요/, '']]) {
    await withPage(server(memory({ 'POST /model-keys/forget': () => answer })), async page => {
      await page.paste('퀀텀9 블루 1234567');
      await page.click(page.button('이 글 잊기'));
      if (typeof said === 'string') assert.equal(page.status(), said); else assert.match(page.status(), said);
      assert.deepEqual([page.rows()[0].note, codes(page)], [left, ['SM-S942N_256G']]);
    });
  }
  await withPage(server(memory({ lists: STAFF_LISTS })), async page => {
    await page.paste('퀀텀9 블루 1234567');
    assert.deepEqual([page.rows()[0].note, codes(page)], ['', ['SM-S942N_256G']]);
  }, { session: STAFF });
});

test('forget: 답을 기다리는 사이 그 줄을 빼거나 사람이 바뀌어도 탈이 없어요', async () => {
  const h1 = hold();
  await withPage(server(memory({ 'POST /model-keys/forget': async () => { await h1.wait; return { status: 200, data: { model_id: 9, forgot_keys: [] } }; } })), async page => {
    await page.paste(QUANTUM);
    await page.click(page.button('이 글 잊기'));
    await page.click(page.button('빼기'));
    const carrier = page.rows()[0].tr.querySelector('.it-carrier');
    carrier.focus();
    h1.go();
    await page.settle();
    assert.deepEqual([page.rows().map(r => [r.number, r.note]), codes(page)], [[['7654321', '']], ['SM-S942N_256G']], '같은 글의 다른 번호도 잊은 것이에요');
    assert.equal(page.active(), carrier, '그사이 간 칸에서 커서를 가져가면 안 돼요');
  });
  const h2 = hold();
  await withPage(server(memory({ 'POST /model-keys/forget': async () => { await h2.wait; return { status: 200, data: { model_id: 9, forgot_keys: [] } }; } })), async page => {
    await page.paste('퀀텀9 블루 1234567');
    await page.click(page.button('이 글 잊기'));
    page.session = { role: 'office', name: '이가상', display: '이가상' };
    await page.open();
    h2.go();
    await page.settle();
    assert.equal(page.status(), '');
  });
});

// 같은 폰도 폰클 이름은 거래처마다 달라요. 서버처럼: 거래처 1은 UIP…, 2는 AIP…로 넣어 왔고, 모르면 물어요.
const AIP = { ...M.silver, model_id: 17, model_name: 'AIP17PR-256 (아이폰 17 프로 256G)', pet_name: null };
const CALLED = '아이폰 17 프로 256 실버';
const usual = r => (r.name !== CALLED ? byName(r) : {
  1: { by_supplier: true, model: M.silver, how: 'supplier', candidates: [AIP] }, 2: { by_supplier: true, model: AIP, how: 'supplier', candidates: [M.silver] },
}[r.supplier_id] || { by_supplier: true, candidates: [M.silver, AIP] });
const codes = page => page.rows().map(r => r.model.split(' ')[0]);
const looks = page => page.posts('/intake/read').map(c => c.body.rows.map(r => [r.number, r.supplier_id]));

test('usual: 부르는 이름으로 붙이면 그 거래처가 늘 넣던 이름으로 저절로 고르고 까닭을 보여요. 거래처를 바꾸면 따라 바뀌어요', async () => {
  await withPage(server({ see: usual }), async page => {
    await page.paste(`거래처: 가상거래처\n${CALLED} ${APPLE1}\n${CALLED} ${APPLE2}\nUIP17PR-256 실버 ${APPLE3}`);
    assert.deepEqual(codes(page), ['UIP17PR-256', 'UIP17PR-256', 'UIP17PR-256']);
    assert.deepEqual(page.rows().map(r => r.note), ['이 거래처에서 늘 들어오던 이름이에요AIP17PR-256(으)로 바꾸기', '이 거래처에서 늘 들어오던 이름이에요AIP17PR-256(으)로 바꾸기', '']);
    // 저절로 붙은 모델에 마우스를 올리면 무엇을 보고 붙였는지 보여요
    assert.equal(page.rows()[0].tr.querySelector('.it-model').getAttribute('title'), `붙인 글: ${CALLED}`);
    await page.choose(page.$('#intake-supplier'), '2');
    assert.deepEqual(codes(page), ['AIP17PR-256', 'AIP17PR-256', 'UIP17PR-256']);
    assert.match(page.rows()[0].note, /늘 들어오던 이름이에요UIP17PR-256\(으\)로 바꾸기/);
    assert.deepEqual(looks(page), [[[APPLE1, 1], [APPLE2, 1], [APPLE3, 1]], [[APPLE1, 2], [APPLE2, 2]]], '거래처와 상관없는 줄까지 다시 물었어요');
    assert.ok(page.$('#intake-groups').hidden);
    // 처음 넣는 거래처를 직접 적으면 물어보고, 적은 이름이 목록의 것이면 그 거래처예요
    await page.choose(page.$('#intake-supplier'), 'new');
    const name = page.active();
    await page.write(name, '처음거래처');
    assert.deepEqual(codes(page), ['모델', '모델', 'UIP17PR-256']);
    assert.equal(page.$('#intake-groups').querySelectorAll('.it-cand').length, 2);
    await page.write(name, '가상거래처');
    assert.deepEqual(codes(page), ['UIP17PR-256', 'UIP17PR-256', 'UIP17PR-256']);
    assert.deepEqual([page.active(), looks(page).length], [name, 4], '글자마다 물었어요');
    // 되돌려도 따라가요
    await page.choose(page.$('#intake-supplier'), '2');
    await page.click(page.button('앞으로 넣는 것만'));
    assert.deepEqual(codes(page), ['UIP17PR-256', 'UIP17PR-256', 'UIP17PR-256']);
  });
});

test('usual: 거래처를 바꾸고 바로 [입고 완료]를 눌러도, 앞 거래처의 이름이 아니라 그 거래처의 이름으로 들어가요', async () => {
  const waits = [];
  const read = async body => {
    if (body.rows[0].supplier_id === 2) await new Promise(done => waits.push(done));
    return { status: 200, data: { rows: body.rows.map(r => seen(r, usual(r))) } };
  };
  await withPage(server({ 'POST /intake/read': read }), async page => {
    await page.paste(`거래처: 가상거래처\n${CALLED} ${APPLE1} SKT`);
    await page.choose(page.$('#intake-supplier'), '2');
    assert.ok(page.rows()[0].wait);
    await page.click(page.go());
    assert.deepEqual([page.posts('/intake').length, page.status()], [0, '번호를 보고 있어요. 다 보면 이어서 넣을게요']);
    waits.splice(0).forEach(done => done());
    await page.settle();
    assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.rebind, c.body.units.map(u => [u.model_id, u.picked])]), [[2, [], [[17, false]]]]);
  });
});

test('usual: 한 번 눌러 다른 폰클 이름으로 바꿔요. 이 글을 기억할지는 안 묻고, 같은 글이 더 있으면 같이 바꿀지만 물어요', async () => {
  for (const session of [OFFICE, STAFF]) {
    await withPage(server({ see: usual, 'GET /intake/models': finder, lists: session === STAFF ? STAFF_LISTS : LISTS }), async page => {
      await page.paste(`거래처: 가상거래처\n${CALLED} ${APPLE1}`);
      const to = page.button('AIP17PR-256(으)로 바꾸기');
      assert.equal(to.getAttribute('aria-label'), `${APPLE1} AIP17PR-256 (아이폰 17 프로 256G) · 실버(으)로 바꾸기`);
      await page.click(to);
      assert.deepEqual([codes(page), page.rows()[0].note, page.$('.it-pick'), page.active()], [['AIP17PR-256'], '', null, page.box()]);
      // 사람이 고른 것은 거래처를 바꿔도 그대로고, 뒤에 온 같은 글은 그 거래처의 이름이에요
      await page.choose(page.$('#intake-supplier'), '2');
      await page.choose(page.$('#intake-supplier'), '1');
      await page.paste(`${CALLED} ${APPLE2}`);
      assert.deepEqual([codes(page), looks(page)], [['AIP17PR-256', 'UIP17PR-256'], [[[APPLE1, 1]], [[APPLE2, 1]]]]);
      await page.click(page.button('AIP17PR-256(으)로 바꾸기'));
      assert.equal(page.text('.it-pick'), '같은 글 · 바코드인 2대도 이 모델로 할까요?이 번호만2대 모두');
      await page.click(page.button('2대 모두'));
      assert.deepEqual(codes(page), ['AIP17PR-256', 'AIP17PR-256']);
      // 줄을 열면 그 폰의 다른 이름이 맨 앞에 있어요
      await page.click(page.rows()[1].tr.querySelector('.it-model'));
      assert.deepEqual(page.$('.it-pick').querySelectorAll('.it-cand').map(c => c.getAttribute('aria-label')), ['UIP17PR-256 (아이폰 17 프로 256G) · 실버']);
    }, { session });
  }
});

test('usual: 저절로 붙은 줄마다 보이는 단추는 옅은 글이에요. 노란 글 · 못 넣는 줄 · [다시]가 묻히지 않아요', async () => {
  const told = r => ({ by_supplier: true, model: M.silver, how: 'supplier', told_by: 'text', candidates: [AIP], ...(r.number === APPLE2 ? { verdict: 'blocked', message: '이미 재고에 있어요' } : {}) });
  await withPage(server({ see: told }), async page => {
    await page.paste(`거래처: 가상거래처\n아이폰 17 프로 256 새벽빛 ${APPLE1}`);
    for (const text of ['AIP17PR-256(으)로 바꾸기', '이 글 잊기']) assert.ok(page.button(text).classList.contains('quiet'), text);
    // 막힌 줄에는 바꿀 것이 없어요
    await page.paste(`아이폰 17 프로 256 새벽빛 ${APPLE2}`);
    assert.equal(page.rows()[1].note, '이미 재고에 있어요');
  });
  await withPage(server({ 'POST /intake/read': () => null }), async page => {
    await page.paste(`${CALLED} ${APPLE1}`);
    assert.equal(page.button('다시').classList.contains('quiet'), false);
  });
  const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.match(css, /\n\.it-notes \.link\.quiet \{[^}]*color: var\(--muted\);[^}]*font-weight: 400;/);
  assert.match(css, /@container \(min-width: \d+px\) \{\n {2}\.it-table \.it-name \{ min-width: \d+px; \}/, '넓은 화면에서 모델이 두 줄로 접히면 모든 줄이 높아져요');
});

test('usual: 이름을 거래처마다 고르는 폰은 거래처마다 따로 묻고, 어느 거래처의 것인지 보여요', async () => {
  const lists = { ...LISTS, suppliers: [...LISTS.suppliers, { supplier_id: 3, name: '가상거래처3', default_carrier: null }, { supplier_id: 4, name: '가상거래처4', default_carrier: null }] };
  await withPage(server({ see: usual, lists }), async page => {
    await page.paste(`거래처: 가상거래처3\n${CALLED} ${APPLE1}`);
    await page.paste(`거래처: 가상거래처4\n${CALLED} ${APPLE2}\n${CALLED} ${APPLE3}\n퀀텀9 블루 1234567`);
    const groups = page.$('#intake-groups').querySelectorAll('.it-group');
    assert.deepEqual(groups.map(g => [g.querySelector('.it-group-head').textContent, g.getAttribute('aria-label')]), [
      [`${CALLED} 가상거래처3 1대`, `${CALLED} · 가상거래처3`], [`${CALLED} 가상거래처4 2대`, `${CALLED} · 가상거래처4`], ['퀀텀9 블루 1대', '퀀텀9 블루'],
    ]);
    await page.click(groups[1].querySelectorAll('.it-cand').find(c => /AIP/.test(c.getAttribute('aria-label'))));
    assert.deepEqual(codes(page), ['모델', 'AIP17PR-256', 'AIP17PR-256', '모델'], '다른 거래처의 폰까지 바뀌었어요');
    // 이름이 여럿인 폰은 고른 뒤에도 모르는 거래처면 또 물어요. 늘 저절로 붙는다고 말하면 안 돼요
    const said = () => page.$('#intake-groups').querySelector('.muted').textContent;
    assert.equal(said(), '한 번 고르면 용량 · 색까지 적힌 글과 상품 바코드는 다음부터 저절로 붙어요. 폰클 이름이 여럿인 폰은 거래처를 보고 정해서, 모르면 또 물어요. 안 고르고 넣어도 [확인]할 때 정할 수 있어요.');
    await page.click(page.rows()[0].tr.querySelector('.it-del'));
    assert.equal(said(), '한 번 고르면 용량 · 색까지 적힌 글과 상품 바코드는 다음부터 저절로 붙어요. 안 고르고 넣어도 [확인]할 때 정할 수 있어요.', '그런 폰이 없으면 짧게요');
  });
});

test('pick: Esc면 닫고 그 단추로 커서가 돌아가요. 그 줄을 빼도 탈이 없어요', async () => {
  await withPage(server({ see: byName, 'GET /intake/models': finder }), async page => {
    await page.paste(SHEET);
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    page.key('Escape');
    await page.settle();
    assert.equal(page.$('.it-pick'), null);
    assert.equal(page.active(), page.rows()[0].tr.querySelector('.it-model'));
    await page.click(page.rows()[1].tr.querySelector('.it-model'));
    // 다른 줄의 답 · 새 줄이 와도 고르던 칸은 그대로예요
    const input = page.$('.it-pick').querySelector('.it-q');
    await page.write(input, '오렌');
    page.scan(APPLE3);
    await page.settle();
    assert.equal(page.$('.it-pick').querySelector('.it-q'), input);
    assert.equal(input.value, '오렌');
    await page.click(page.rows()[1].tr.querySelector('.it-del'));
    assert.equal(page.$('.it-pick'), null);
    assert.equal(page.numbers().length, 3);
  });
});

test('pick: 찾기 칸에 커서가 있을 때 찍거나 붙인 번호도 목록으로 가요', async () => {
  await withPage(server({ 'GET /intake/models': finder }), async page => {
    await page.paste(QUANTUM);
    const input = page.$('#intake-groups').querySelector('.it-q');
    input.focus();
    page.keys('오렌', 180);
    page.rest(900);
    page.scan(APPLE1);
    await page.settle();
    assert.deepEqual(page.numbers(), ['1234567', '7654321', APPLE1]);
    assert.equal(input.value, '오렌', '찍은 글이 찾기 칸에 남았어요');
    const ev = await page.paste(`${APPLE2}\n${APPLE3}`, input);
    assert.ok(ev.defaultPrevented);
    assert.equal(page.numbers().length, 5);
    const ev2 = await page.paste('프로 256', input);
    assert.ok(!ev2.defaultPrevented, '찾을 글을 붙이지 못해요');
  });
});

/** 한글 자판인 채로 찍은 것: 글쇠는 'Process'로 오고, 글자는 조합되면서 들어오고, 끝의 Enter도 조합하는 중에 와요. */
async function scanHangul(page, el, text) {
  const had = el.value;
  let at = 50_000;
  for (let i = 0; i < 10; i += 1) page.fire(el, 'keydown', { key: 'Process', code: 'KeyQ', isComposing: i > 0, timeStamp: at += 5 });
  el.value = had + text;
  page.fire(el, 'input', { isComposing: true });
  const ev = page.fire(el, 'keydown', { key: 'Process', code: 'Enter', isComposing: true, timeStamp: at + 5 });
  assert.ok(!ev.defaultPrevented);
  page.fire(el, 'compositionend', {});
  await page.ring(0);
}

test('pick: 한글 자판인 채로 찾기 칸에 찍어도 목록으로 가고, 손으로 친 한글의 Enter는 한 번만 골라요', async () => {
  await withPage(server({ 'GET /intake/models': finder }), async page => {
    await page.paste('퀀텀9 블루 1234567');
    const input = page.$('#intake-groups').querySelector('.it-q');
    input.focus();
    page.keys('오렌', 180);
    await scanHangul(page, input, 'ㅂㅉ3ㄲㅆ5ㅛㅕ8ㅖ');
    assert.deepEqual([page.numbers(), input.value], [['1234567', APPLE1], '오렌']);
    // 조합하던 중의 Enter: 조합이 끝난 뒤 Enter가 한 번 더 와도 한 번이에요(두 번이면 첫 모델이 골라져요)
    await page.write(input, '프로');
    await page.ring(200);
    page.key('Process', { code: 'Enter', isComposing: true });
    page.fire(input, 'compositionend', {});
    page.key('Enter');
    await page.ring(200);
    assert.equal(page.rows()[0].model, '모델 고르기');
    page.key('Enter');
    await page.settle();
    assert.match(page.rows()[0].model, /실버/);
  });
});

test('new: 새 모델 칸에 커서를 둔 채 찍어도 모델 이름에 번호가 섞이지 않아요', async () => {
  await withPage(server({ see: () => ({ suggest: { model_name: '퀀텀9', colour: '블루' } }) }), async page => {
    await page.paste('퀀텀9 블루 1234567');
    await page.click(page.button('새 모델 만들기'));
    const model = page.active();
    assert.equal(model.value, '퀀텀9');
    page.rest(900);
    page.scan(APPLE1);
    await page.settle();
    assert.deepEqual([page.numbers(), model.value], [['1234567', APPLE1], '퀀텀9']);
    assert.ok(page.button('이 모델로'), '찍개의 Enter가 새 모델을 골랐어요');
    page.key('Enter');
    await page.settle();
    assert.match(page.rows()[0].model, /퀀텀9 · 블루/);
  });
});

test('new: 서버가 나눠 준 이름 · 용량 · 색으로 칸을 채우고, 꼭 넣을 빈 칸에 커서를 둬요', async () => {
  await withPage(server(), async page => {
    await page.paste('S26 울트라 512 블랙 1234567');
    const values = box => box.querySelector('.it-new').querySelectorAll('input').map(x => x.value);
    const box = page.$('#intake-groups');
    await page.click(page.button('새 모델 만들기', box));
    // 이름에 용량이 없으면 목록에서 256G와 512G가 똑같아 보여요
    assert.deepEqual(values(box), ['S26 울트라 512G', '', '512G', '블랙']);
    await page.click(page.button('이 모델로', box));
    assert.match(page.rows()[0].model, /^S26 울트라 512G · 블랙/);
    // 줄에서 열어도 같아요. 색을 모르는 글이면 색 칸부터 적어요
    await page.paste('퀀텀9 256 7654321');
    await page.click(page.rows()[1].tr.querySelector('.it-model'));
    const pick = page.$('tr.it-pick');
    await page.click(page.button('새 모델 만들기', pick));
    assert.deepEqual(values(pick), ['퀀텀9 256G', '', '256G', '']);
    assert.equal(page.active(), pick.querySelector('.it-new').querySelectorAll('input')[3]);
    // 코드에 든 용량은 두 번 적지 않아요
    page.box().focus();
    await page.paste(`UIP18PM-256 실버 ${APPLE1}`);
    await page.click(page.rows()[2].tr.querySelector('.it-model'));
    await page.click(page.button('새 모델 만들기', page.$('tr.it-pick')));
    assert.deepEqual(values(page.$('tr.it-pick')), ['UIP18PM-256', '', '256G', '실버']);
    page.box().focus();
    await page.paste(`아이폰 17 프로 1T 실버 ${APPLE2}`);
    await page.click(page.rows()[3].tr.querySelector('.it-model'));
    await page.click(page.button('새 모델 만들기', page.$('tr.it-pick')));
    assert.deepEqual(values(page.$('tr.it-pick')), ['아이폰 17 프로 1T', '', '1T', '실버']);
  });
});

test('new: 새 모델은 글에서 채워 두고, 이름과 색이 있어야 돼요', async () => {
  await withPage(server({ see: () => ({ suggest: { model_name: '퀀텀9', colour: '블루' } }) }), async page => {
    await page.paste(QUANTUM);
    const box = page.$('#intake-groups');
    await page.click(page.button('새 모델 만들기', box));
    const [name, pet, cap, colour] = box.querySelector('.it-new').querySelectorAll('input');
    assert.deepEqual([name.value, pet.value, cap.value, colour.value], ['퀀텀9', '', '', '블루']);
    assert.equal(page.active(), name);
    await page.write(colour, ' ');
    await page.click(page.button('이 모델로', box));
    assert.match(box.querySelector('.it-new').textContent, /모델명과 색상을 넣어 주세요/);
    await page.write(cap, '256G');
    await page.write(colour, '블루');
    page.key('Enter');
    await page.settle();
    assert.ok(box.hidden);
    assert.deepEqual(page.rows().map(r => r.model), ['퀀텀9 · 256G · 블루', '퀀텀9 · 256G · 블루']);
    assert.match(page.rows()[0].tr.textContent, /새 모델/);
  });
});

test('pin: 모델 이름만 치고 Enter를 누르면 그 뒤에 찍은 번호에 붙고, ✕로 풀어요', async () => {
  await withPage(server({ 'GET /intake/models': finder }), async page => {
    page.typeIn('17 프로 256 오렌지');
    // 찾는 사이에 찍은 것도 기다렸다가 그 모델이 붙어요
    page.scan(APPLE1);
    await page.settle();
    assert.match(page.text('#intake-pin'), /코스믹 오렌지/);
    assert.match(page.rows()[0].model, /오렌지/);
    page.scan('1234567');
    await page.settle();
    assert.doesNotMatch(page.rows()[1].model, /오렌지/, '아이폰 모델이 갤럭시 번호에 붙었어요');
    await page.click(page.$('#intake-pin').querySelector('.it-unpin'));
    assert.ok(page.$('#intake-pin').hidden);
    page.scan(APPLE2);
    await page.settle();
    assert.deepEqual(page.rows().map(r => /오렌지/.test(r.model)), [true, false, false]);
    assert.equal(page.active(), page.box());
  });
});

test('pin: 붙인 글과 손님 정보 · 긴 숫자는 모델 찾기로 나가지 않고, 찾기 칸에도 안 남아요', async () => {
  const lines = ['김가상 900101-1234567 010-1234-5678', '김가상 010 1234 5678', '900101-1234567', '예금주 김가상 가상은행 110-123-456789', '김가상 1234-5678'];
  await withPage(server({ see: byName }), async page => {
    for (const text of [...lines, '김가상', '17 프로 오렌지']) {
      await page.paste(text);
      assert.equal(page.status(), '붙인 글에 폰 번호가 없어요', text);
    }
    for (const text of lines) {
      page.typeIn(text);
      await page.settle();
      assert.equal(page.status(), '폰 번호도 모델 이름도 아니에요. 손님 정보는 여기에 넣지 말아 주세요', text);
      assert.deepEqual([page.$('#intake-pin').hidden, page.box().value], [true, '']);
    }
    await page.click(page.button('모델 고정'));
    const box = page.$('#intake-pin');
    for (const text of [...lines, '123456']) {
      await page.write(box.querySelector('.it-q'), text);
      await page.ring(200);
      assert.match(box.textContent, /모델 이름이 아니라서 찾지 않았어요\. 손님 정보는 여기에 넣지 말아 주세요/, text);
    }
    await page.click(page.button('새 모델 만들기', box));
    assert.doesNotMatch(box.all().map(el => (el.tag === 'input' && el.id.endsWith('-model') ? el.value : '')).join(''), /\d{5}/);
    // 최근 것을 보여 주는 빈 찾기만 나갔어요
    assert.deepEqual([...new Set(page.calls.map(c => c.path).filter(p => p.startsWith('/intake/models')))], ['/intake/models?q=']);
    // 모델 이름은 그대로 찾아요
    await page.write(box.querySelector('.it-q'), 'SM-S942N_256G 블랙');
    await page.ring(200);
    assert.equal(page.calls.at(-1).path, '/intake/models?q=SM-S942N_256G 블랙');
  });
});

test('pin: 모델을 찾는 사이에 다른 화면에 가도, 정해지면 고정돼 있고 아니면 친 글이 큰 칸에 돌아와 있어요', async () => {
  for (const [text, box, pin] of [['17 프로 256 오렌지', '', /코스믹 오렌지/], ['17 프로', '17 프로', null]]) {
    const h1 = hold();
    await withPage(server({ 'GET /intake/models': async (b, p) => { await h1.wait; return finder(b, p); } }), async page => {
      page.typeIn(text);
      page.body.replaceChildren(new FakeNode('div'));
      h1.go();
      await page.settle();
      await page.open();
      assert.equal(page.box().value, box);
      assert.doesNotMatch(page.status(), /찾고 있어요/, '찾는 중이라는 글이 그대로 남았어요');
      assert.equal(page.$('#intake-pin').hidden, !pin);
      if (pin) assert.match(page.text('#intake-pin'), pin);
    });
  }
});

test('pin: 모델을 찾은 답이 번호를 찍는 도중에 와도 번호가 잘리지 않아요. 커서는 찍던 칸에 있어요', async () => {
  const h1 = hold();
  await withPage(server({ 'GET /intake/models': async (b, p) => { await h1.wait; return finder(b, p); } }), async page => {
    page.typeIn('17 프로');
    page.rest(900);
    page.keys(APPLE1.slice(0, 5), 5);
    h1.go();
    await page.settle();
    // 고르는 칸은 열리지만 커서를 가져가지 않아요
    assert.equal(page.$('#intake-pin').querySelectorAll('.it-opt').length, 2);
    page.keys(`${APPLE1.slice(5)}\n`, 5);
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE1]);
    assert.equal(page.$('.it-pinned'), null, '찍은 글의 Enter가 모델을 골랐어요');
    assert.equal(page.active(), page.box());
  });
});

test('pin: 모델을 찾는 사이에 다른 칸을 적고 있으면, 답이 와도 커서가 그 칸에 있어요', async () => {
  const h1 = hold();
  await withPage(server({ 'GET /intake/models': async (b, p) => { await h1.wait; return finder(b, p); } }), async page => {
    page.typeIn('17 프로');
    await page.click(page.button('더 적기'));
    const note = page.$('#intake-note');
    note.focus();
    page.keys('급한', 180);
    h1.go();
    await page.settle();
    page.keys(' 것', 180);
    assert.equal(note.value, '급한 것');
    assert.equal(page.$('#intake-pin').querySelector('.it-q').value, '17 프로');
  });
});

test('pin: 모델을 찾는 사이에 [모델 고정]을 열어 따로 찾고 있으면, 늦게 온 답이 그 칸을 바꾸지 않아요', async () => {
  const h1 = hold();
  let n = 0;
  await withPage(server({ 'GET /intake/models': async (b, p) => { n += 1; if (n === 1) await h1.wait; return finder(b, p); } }), async page => {
    page.typeIn('17 프로');
    await page.click(page.button('모델 고정'));
    const q = page.active();
    page.keys('S26', 180);
    h1.go();
    await page.settle();
    assert.equal(page.active(), q);
    assert.equal(q.value, 'S26');
    assert.equal(page.status(), '');
  });
});

test('scan: 찍는 도중에 늦은 답이 와서 그 칸이 없어져도, 찍던 글자까지 큰 칸으로 와서 번호가 그대로 들어가요', async () => {
  // 1: 첫 글자만 친 뒤, 5: 가운데, 9: 마지막 글자 앞에서 칸이 없어져요
  for (const cut of [1, 5, 9]) {
    const h1 = hold();
    let n = 0;
    const read = async body => {
      n += 1;
      if (n === 1) await h1.wait;
      return { status: 200, data: { rows: body.rows.map(r => seen(r, r.number === APPLE2 ? { verdict: 'blocked', message: '이미 재고에 있어요' } : {})) } };
    };
    await withPage(server({ 'POST /intake/read': read, 'GET /intake/models': finder }), async page => {
      page.scan(APPLE2);
      await page.settle();
      await page.click(page.rows()[0].tr.querySelector('.it-model'));
      const q = page.active();
      assert.ok(q.classList.contains('it-q'));
      page.box().value = '메모';
      page.rest(900);
      page.keys(APPLE1.slice(0, cut), 5);
      h1.go();
      await page.settle();
      assert.equal(page.active(), page.box(), '못 넣는 번호인데 고르는 칸이 남았어요');
      page.keys(`${APPLE1.slice(cut)}\n`, 5);
      await page.settle();
      assert.deepEqual(page.numbers(), [APPLE2, APPLE1], `${cut}글자에서 끊겼어요`);
      assert.equal(page.box().value, '');
    });
  }
});

test('scan: 찾기 칸에 치던 글 뒤에 찍다가 칸이 없어지면, 찍던 글자만 큰 칸으로 와요', async () => {
  const h1 = hold();
  const read = async body => {
    if (body.rows.some(r => r.number === APPLE2)) await h1.wait;
    return { status: 200, data: { rows: body.rows.map(r => seen(r, r.number === APPLE2 ? { verdict: 'blocked', message: '이미 재고에 있어요' } : {})) } };
  };
  await withPage(server({ 'POST /intake/read': read, 'GET /intake/models': finder }), async page => {
    page.scan(APPLE2);
    await page.settle();
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    page.keys('실버', 180);
    page.rest(900);
    page.keys(APPLE1.slice(0, 5), 5);
    h1.go();
    await page.settle();
    assert.deepEqual([page.active(), page.box().value], [page.box(), APPLE1.slice(0, 5)]);
    page.keys(`${APPLE1.slice(5)}\n`, 5);
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE2, APPLE1]);
    assert.ok(page.$('#intake-bad').hidden);
  });
});

test('pin: [모델 고정]이 열려 있어도 큰 칸에 모델 이름을 치고 Enter를 누르면 그 이름으로 찾은 것이 보여요', async () => {
  await withPage(server({ see: byName, 'GET /intake/models': finder }), async page => {
    await page.click(page.button('모델 고정'));
    page.keys('실버', 180);
    page.box().focus();
    page.rest(900);
    page.keys('아이폰 17 프로', 180);
    page.key('Enter');
    await page.settle();
    assert.match(page.status(), /어느 모델인지 골라 주세요/);
    const q = page.$('.it-pin').querySelector('.it-q');
    assert.equal(page.active(), q);
    assert.equal(q.value, '아이폰 17 프로');
    assert.equal(page.$('.it-pin').querySelectorAll('.it-opt').length, 2);
  });
});

test('pick: 찾기 칸에서 Enter를 누르고 답이 오기 전에 [새 모델 만들기]를 열면, 늦게 온 하나를 저절로 고르지 않아요', async () => {
  const h1 = hold();
  const find = async (b, p) => { if (query({ path: p }) === '17 프로 256 오렌지') await h1.wait; return finder(b, p); };
  await withPage(server({ see: r => ({ group: `text:${r.name}` }), 'GET /intake/models': find }), async page => {
    await page.paste(`아이폰 처음기종 골드 ${APPLE1} SKT`);
    const box = page.$('#intake-groups');
    box.querySelector('.it-q').focus();
    page.keys('17 프로 256 오렌지', 180);
    page.key('Enter');
    await page.click(page.button('새 모델 만들기'));
    const name = page.active();
    h1.go();
    await page.settle();
    assert.equal(page.active(), name);
    assert.equal(box.querySelectorAll('.it-opt').length, 1, '찾은 것은 보여요');
    assert.equal(page.rows()[0].model, '모델 고르기');
  });
});

test('scan: 찾기 칸에서 Enter를 누르고 다른 칸에서 찍는 도중에 답이 와도, 모델은 골라지고 커서와 번호는 그대로예요', async () => {
  for (const [where, open] of [['모델 고정', null], ['줄', APPLE2], ['골라 주세요', '1234567']]) {
    const h1 = hold();
    let n = 0;
    const find = async (b, p) => { if (query({ path: p }) === '17 프로 256 오렌지') { n += 1; await h1.wait; } return finder(b, p); };
    await withPage(server({ see: r => ({ group: r.name ? `text:${r.name}` : null }), 'GET /intake/models': find }), async page => {
      await page.paste('SM-S942N 밤하늘 1234567 SKT');
      page.scan(APPLE2);
      await page.settle();
      if (where === '모델 고정') await page.click(page.button('모델 고정'));
      else if (where === '줄') await page.click(page.rows().find(r => r.number === open).tr.querySelector('.it-model'));
      else page.$('#intake-groups').querySelector('.it-q').focus();
      page.keys('17 프로 256 오렌지', 180);
      page.key('Enter');
      await page.click(page.button('더 적기'));
      const note = page.$('#intake-note');
      note.focus();
      page.keys('급한 것', 180);
      page.rest(900);
      page.keys(APPLE1.slice(0, 5), 5);
      assert.equal(n, 1, where);
      h1.go();
      await page.settle();
      assert.equal(page.active(), note, `${where}: 커서를 가져갔어요`);
      assert.match(page.body.textContent, /코스믹 오렌지/, where);
      page.keys(`${APPLE1.slice(5)}\n`, 5);
      await page.settle();
      assert.deepEqual(page.numbers(), ['1234567', APPLE2, APPLE1], where);
      assert.equal(note.value, '급한 것', where);
    });
  }
});

test('pin: 아직 찾아보는 중인 번호도, 고정으로 붙은 모델을 눌러 다른 색으로 바꿀 수 있어요', async () => {
  const h1 = hold();
  const read = async body => { await h1.wait; return { status: 200, data: { rows: body.rows.map(r => seen(r)) } }; };
  await withPage(server({ 'POST /intake/read': read, 'GET /intake/models': finder }), async page => {
    page.typeIn('17 프로 256 오렌지');
    await page.settle();
    page.scan(APPLE1);
    assert.match(page.rows()[0].model, /오렌지/);
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    const silver = page.$('.it-pick').querySelectorAll('.it-opt').find(o => /실버/.test(o.textContent));
    assert.ok(silver, page.text('.it-pick'));
    await page.click(silver);
    assert.match(page.rows()[0].model, /실버/);
    h1.go();
    await page.settle();
    assert.match(page.rows()[0].model, /실버/, '늦게 온 답이 고른 모델을 되돌렸어요');
  });
});

test('scan: 사람이 찾기 칸에 천천히 치던 글은 칸이 없어져도 큰 칸으로 안 옮겨요', async () => {
  const h1 = hold();
  const read = async body => { await h1.wait; return { status: 200, data: { rows: body.rows.map(r => seen(r, { verdict: 'blocked', message: '이미 재고에 있어요' })) } }; };
  await withPage(server({ 'POST /intake/read': read, 'GET /intake/models': finder }), async page => {
    page.scan(APPLE2);
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    page.rest(900);
    page.keys('17 프', 180);
    h1.go();
    await page.settle();
    assert.equal(page.active(), page.box());
    assert.equal(page.box().value, '');
  });
});

test('pin: 모델을 찾는 사이에 비우면, 늦게 온 답이 비운 목록에 모델을 고정하지 않아요', async () => {
  for (const text of ['17 프로 256 오렌지', '17 프로']) {
    const h1 = hold();
    await withPage(server({ 'GET /intake/models': async (b, p) => { await h1.wait; return finder(b, p); } }), async page => {
      page.typeIn(text);
      await page.click(page.button('비우기'));
      page.scan(APPLE1);
      h1.go();
      await page.settle();
      assert.ok(page.$('#intake-pin').hidden, text);
      assert.deepEqual(page.rows().map(r => [r.number, /오렌지|실버/.test(r.model)]), [[APPLE1, false]]);
      assert.equal(page.active(), page.box());
    });
  }
});

test('pin: 여럿이 찾아져도 적은 글과 이름 · 색이 똑같은 것이 하나면 바로 고정해요', async () => {
  const max = { ...M.silver, model_id: 30, model_name: 'UIP17PM-256 (아이폰 17 프로맥스 256G)', pet_name: '아이폰 17 프로맥스 256G' };
  await withPage(server({ 'GET /intake/models': () => ({ status: 200, data: { models: [max, M.silver] } }) }), async page => {
    page.typeIn('아이폰 17 프로 256 실버');
    await page.settle();
    assert.match(page.text('#intake-pin'), /모델 고정: UIP17PR-256/);
    assert.equal(page.active(), page.box());
  });
});

test('pin: 여럿이면 고르게 하고, 먼저 찍어 둔 모델 없는 번호에도 붙일 수 있어요', async () => {
  await withPage(server({ 'GET /intake/models': finder }), async page => {
    page.scan(APPLE1);
    page.scan('1234567');
    await page.settle();
    page.typeIn('17 프로');
    await page.settle();
    const pin = page.$('#intake-pin');
    assert.equal(pin.querySelectorAll('.it-opt').length, 2);
    assert.equal(page.active(), pin.querySelector('.it-q'));
    assert.equal(page.active().value, '17 프로');
    page.key('ArrowDown');
    page.key('Enter');
    await page.settle();
    assert.match(pin.textContent, /실버/);
    await page.click(page.button('모델 없는 아이폰 1대에도'));
    assert.deepEqual(page.rows().map(r => /실버/.test(r.model)), [true, false]);
  });
});

test('pin: 갈래를 모르는 모델은 먼저 찍어 둔 번호에도 갈래마다 따로 붙이고, 그 뒤로는 그 갈래에만 붙어요', async () => {
  const odd = { ...M.silver, model_id: 40, model_name: '가상폰', pet_name: null, colour: '검정', capacity: null };
  await withPage(server({ 'GET /intake/models': () => ({ status: 200, data: { models: [odd] } }) }), async page => {
    for (const x of [APPLE1, '1234567', '7654321']) page.scan(x);
    await page.settle();
    page.typeIn('가상폰 검정');
    await page.settle();
    assert.ok(page.button('모델 없는 아이폰 1대에도'));
    await page.click(page.button('모델 없는 갤럭시 2대에도'));
    page.scan(APPLE2);
    page.scan('1112899');
    await page.settle();
    assert.deepEqual(page.rows().map(r => /가상폰/.test(r.model)), [false, true, true, false, true]);
    assert.match(page.rows()[3].note, /고정한 모델은 갤럭시에 붙이고 있어서 안 붙였어요/);
  });
});

test('pin: [모델 고정]은 최근 모델부터 보여 주고, 맞는 것이 없는 글이면 말해요', async () => {
  await withPage(server({ 'GET /intake/models': finder }), async page => {
    await page.click(page.button('모델 고정'));
    assert.match(page.text('#intake-pin'), /뒤에 찍거나 붙이는 번호 가운데 모델이 없는 것에 붙어요/);
    assert.deepEqual(asks(page).map(query), ['']);
    assert.equal(page.$('#intake-pin').querySelectorAll('.it-opt').length, 3);
    page.key('Escape');
    await page.settle();
    assert.ok(page.$('#intake-pin').hidden);
    page.typeIn('없는모델');
    await page.settle();
    assert.match(page.status(), /맞는 모델이 없어요/);
    assert.equal(page.active().value, '없는모델');
    assert.deepEqual(page.numbers(), []);
  });
});

test('pick: 모델 없는 번호가 더 있으면 한꺼번에 붙일 수 있어요', async () => {
  await withPage(server({ 'GET /intake/models': finder }), async page => {
    for (const x of [APPLE1, APPLE2, APPLE3, '1234567']) page.scan(x);
    await page.settle();
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    await page.click(page.$('.it-pick').querySelectorAll('.it-opt')[0]);
    assert.match(page.text('.it-pick'), /모델 없는 아이폰 2대도 이 모델로 할까요\?/);
    await page.click(page.button('2대 모두'));
    assert.deepEqual(page.rows().map(r => /실버/.test(r.model)), [true, true, true, false]);
  });
});

// ───────── PW-5 넣기 ─────────

const UUID4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TWO = `거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1} SKT`;
const TWO2 = '거래처: 시험도매\nSM-S942N 블랙 1234567 KT';
const blockedReply = (...units) => refuse(409, 'batch_blocked', '이미 재고에 있는 번호가 있어요', { units });

test('send: 넣으면 무엇이 어디로 들어갔는지 말하고, 목록이 비고, 커서가 큰 칸으로 돌아와요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste(COST_SHEET);
    assert.match(page.rows()[0].note, /입고가 1,550,000원/);
    await page.click(page.go());
    const [c] = page.posts('/intake');
    assert.match(c.body.batch_id, UUID4);
    assert.deepEqual(c.body, {
      batch_id: c.body.batch_id, supplier_id: 1, supplier_name: null, receive_method: 'parcel', tracking_no: null, note: null, place_id: 1, place_reason: null, rebind: [],
      units: [{ brand: 'apple', number: APPLE1, via: 'paste', raw: null, format: null, gtin: null, gtin_doubt: false, code: null, code_one_colour: false, name: 'UIP17PR-256 실버', model_id: 7, picked: false, new_model: null, carrier: 'SKT', defect: false, note: null, cost: 1550000 }],
    });
    assert.match(page.text('#intake-result'), /가상거래처 1대 · 가상1호점 — 확인 대기에 들어갔어요/);
    assert.equal(page.$('#intake-result').attrs.role, 'status', '화면 읽기가 결과를 안 읽어요');
    assert.equal(page.status(), '1대를 넣었어요');
    const link = page.$('#intake-result').querySelector('a');
    assert.deepEqual([link.textContent, link.attrs.href], ['묶음 보고 확인하기', `#batch/${c.body.batch_id}`]);
    assert.deepEqual(page.numbers(), []);
    assert.equal(page.active(), page.box());
    assert.equal(page.titles, 1, '메뉴의 확인 대기 숫자를 고치지 않았어요');
    assert.equal(page.$('#intake-supplier').value, '1', '거래처는 지난번 것으로 남아요');
    // 다음 것을 바로 붙일 수 있어요
    await page.paste(`UIP17PR-256 실버 ${APPLE2}`);
    assert.equal(page.go().textContent, '입고 완료 (1대)');
    assert.equal(page.$('#intake-carrier').value, 'SKT');
  });
});

// ───────── 일련번호만 모아 복사하기 ─────────

/** 복사한 글을 받아 두는 클립보드. no면 브라우저가 복사를 막아요. */
async function withClipboard(work, no = false) {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const got = [];
  const clipboard = { writeText: async t => { if (no) throw new Error('막혔어요'); got.push(t); } };
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard }, configurable: true, writable: true });
  try { await work(got); } finally { Object.defineProperty(globalThis, 'navigator', had); }
}

test('serials: 글을 붙이면 맨 아래에 일련번호만 모아 보여 주고, 한 번 눌러 모두 복사해요. 한 대여도 같아요', async () => {
  await withClipboard(got => withPage(server({ see: byName }), async page => {
    const box = () => page.$('#intake-serials');
    assert.ok(box().hidden && page.$('#intake-copy').hidden, '넣을 폰이 없는데 일련번호 칸이 보여요');
    await page.paste(`가상거래처 입고\nUIP17PR-256 실버 ${APPLE1} KT\n010-1234-5678 김가상`);
    assert.deepEqual([box().hidden, box().querySelector('h3').textContent, box().querySelector('pre').textContent], [false, '일련번호만 모음 1개', APPLE1]);
    assert.equal(page.$('#intake-copy').textContent, '일련번호 1개 복사');
    // 여러 대면 한 줄에 하나씩, 목록의 차례예요
    await page.paste(`UIP17PR-256 딥블루 ${APPLE2} 95만\nS26 256 블랙 0001234`);
    const all = `${APPLE1}\n${APPLE2}\n0001234`;
    assert.deepEqual([box().querySelector('h3').textContent, box().querySelector('pre').textContent], ['일련번호만 모음 3개', all]);
    await page.click(page.$('#intake-copy'));
    await page.click(box().querySelector('button'));
    assert.deepEqual(got, [all, all]);
    // 앞의 0은 시트에서 지워져서 미리 말해요. 다음 찍기가 단추를 누르지 않게 커서는 큰 칸으로 와요
    assert.ok(page.$$('.toast').some(t => t.textContent === "일련번호 3개를 복사했어요. 0으로 시작하는 번호가 있어요: 시트 칸을 '일반 텍스트'로 바꾸고 붙여야 0이 안 빠져요"));
    assert.equal(page.active(), page.box());
  }));
});

test('serials: 넣은 뒤에도 그 묶음의 결과 줄에서 일련번호를 복사해요. 복사가 막히면 골라서 복사할 글을 보여 줘요', async () => {
  await withClipboard(got => withPage(server({ see: byName }), async page => {
    await page.paste(`가상거래처\nUIP17PR-256 실버 KT\n${APPLE1}\n${APPLE2}`);
    await page.click(page.go());
    assert.ok(page.$('#intake-serials').hidden, '목록이 비었는데 일련번호 칸이 남았어요');
    await page.click(page.button('일련번호 복사'));
    assert.deepEqual(got, [`${APPLE1}\n${APPLE2}`]);
    assert.equal(page.active(), page.box());
  }));
  await withClipboard(() => withPage(server({ see: byName }), async page => {
    await page.paste(`UIP17PR-256 실버 ${APPLE1} KT`);
    await page.click(page.$('#intake-copy'));
    const area = page.$('#intake-serials').querySelector('textarea');
    assert.deepEqual([area.value, page.$('#intake-serials').querySelector('.error').textContent], [APPLE1, '복사가 안 됐어요. 아래 일련번호를 직접 골라 주세요']);
  }), true);
});

test('send: 내가 넣은 묶음이라 확인을 못 하면 누가 하는지 말하고, 누르면 [묶음 보기]예요', async () => {
  const mine = ' 내가 넣은 묶음이라 다른 개통실 분이나 관리자가 [확인]해요';
  const ADMIN = { role: 'admin', name: null, display: '관리자' };
  // 옛 서버의 답에는 can_confirm이 없어요
  for (const [session, more, tail, link] of [
    [OFFICE, { can_confirm: false }, mine, '묶음 보기'],
    [OFFICE, { can_confirm: true }, '', '묶음 보고 확인하기'],
    [ADMIN, { can_confirm: true }, '', '묶음 보고 확인하기'],
    [OFFICE, { can_confirm: undefined }, '', '묶음 보기'],
    [STAFF, { can_confirm: false }, ' 개통실이 확인하면 재고가 돼요', null],
  ]) {
    await withPage(server({ see: byName, lists: session === STAFF ? STAFF_LISTS : LISTS, 'POST /intake': body => ({ status: 200, data: { ...okAnswer(body), ...more } }) }), async page => {
      await page.paste(TWO);
      await page.click(page.go());
      const a = page.$('#intake-result').querySelector('a');
      assert.deepEqual([page.text('#intake-result'), a && a.textContent], [`가상거래처 1대 · 가상1호점 — 확인 대기에 들어갔어요.${tail} ${link ? `${link} ` : ''}일련번호 복사`, link]);
    }, { session });
  }
});

test('send: 답이 끊겨 다시 보낸 묶음이 그사이 확인되거나 반려됐으면, 확인 대기라고 하지 않고 그렇다고 말해요', async () => {
  const past = '안 들어간 것이 있어요. 까닭은 아래에 있어요';
  for (const [session, state, text, link, status] of [
    [OFFICE, 'confirmed', '이미 확인돼서 재고가 됐어요', '묶음 보기', '1대를 넣었어요'],
    [STAFF, 'confirmed', '이미 확인돼서 재고가 됐어요', null, '1대를 넣었어요'],
    [OFFICE, 'rejected', '그사이 반려됐어요. 까닭을 봐 주세요', '묶음 보기', past],
    [STAFF, 'rejected', '그사이 반려됐어요. 까닭은 개통실에 물어봐 주세요', null, past],
  ]) {
    let n = 0;
    const answer = body => { n += 1; return n === 1 ? null : { status: 200, data: { ...okAnswer(body), can_confirm: false, state } }; };
    const st = stores();
    await withPage(server({ see: byName, lists: session === STAFF ? STAFF_LISTS : LISTS, 'POST /intake': answer }), async page => {
      const kept = () => st.local.getItem(`gp.pc.intake_last.${session.role}:${session.name}`);
      await page.paste(TWO);
      await page.click(page.go());
      const before = kept();
      await page.click(page.go());
      const a = page.$('#intake-result').querySelector('a');
      const said = [page.text('#intake-result'), a && a.textContent, page.status(), page.rows().length];
      assert.deepEqual(said, [`가상거래처 1대 · 가상1호점 — ${text} ${link ? `${link} ` : ''}일련번호 복사`, link, status, 0], `${session.role} ${state}`);
      assert.equal(kept() !== before, state === 'confirmed', '반려된 통신사를 지난번 것으로 기억했어요');
    }, { session, stores: st });
  }
});

test('send: Ctrl+Enter로도 넣고, 두 번 눌러도 한 번만 가요. 넣는 동안 찍은 것은 다음 묶음이에요', async () => {
  const h1 = hold();
  await withPage(server({ see: byName, 'POST /intake': async body => { await h1.wait; return { status: 200, data: okAnswer(body) }; } }), async page => {
    await page.paste(TWO);
    page.key('Enter', { ctrlKey: true });
    page.key('Enter', { ctrlKey: true });
    page.go().click();
    await page.settle();
    assert.equal(page.posts('/intake').length, 1);
    assert.match(page.go().textContent, /넣는 중이에요/);
    assert.ok(page.go().disabled);
    assert.ok(page.rows()[0].locked);
    assert.ok(page.rows()[0].tr.querySelector('.it-del').disabled);
    page.scan(APPLE2);
    await page.settle();
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    assert.equal(page.posts('/intake').length, 1);
    h1.go();
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE2]);
    assert.match(page.text('#intake-result'), /확인 대기에 들어갔어요/);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => c.body.units.map(u => u.number)), [[APPLE1], [APPLE2]]);
    assert.notEqual(page.posts('/intake')[0].body.batch_id, page.posts('/intake')[1].body.batch_id);
  });
});

test('send: 빈 칸이 있으면 그 칸으로 커서를 옮기고 까닭을 말해요', async () => {
  await withPage(server({ see: byName, lists: { ...LISTS, default_place_id: null } }), async page => {
    await page.paste(`UIP17PR-256 실버 ${APPLE1}`);
    const tries = [['#intake-supplier', '거래처를 골라 주세요', '2'], ['#intake-carrier', '통신사를 골라 주세요', 'KT'], ['#intake-place', '매장을 골라 주세요', '2']];
    for (const [id, why, value] of tries) {
      await page.click(page.go());
      assert.equal(page.active(), page.$(id), why);
      assert.equal(page.status(), why);
      await page.choose(page.$(id), value);
    }
    assert.equal(page.posts('/intake').length, 0);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.place_id, c.body.units[0].carrier]), [[2, 2, 'KT']]);
  });
});

test('head: 통신사가 빈 줄이 있어서 고르면 그 줄만 채우고, 글에 적힌 통신사는 그대로예요. 모두 바꿀 수도 있어요', async () => {
  const lists = { ...LISTS, suppliers: LISTS.suppliers.map(s => ({ ...s, default_carrier: null })) };
  await withPage(server({ see: byName, lists }), async page => {
    await page.paste(`거래처: 시험도매\nUIP17PR-256 실버 ${APPLE1} SKT\nUIP17PR-256 실버 ${APPLE2} SKT\nUIP17PR-256 실버 ${APPLE3}`);
    await page.click(page.go());
    assert.equal(page.status(), '통신사를 골라 주세요');
    assert.equal(page.active(), page.$('#intake-carrier'));
    await page.choose(page.$('#intake-carrier'), 'KT');
    assert.deepEqual(page.rows().map(r => r.carrier), ['SKT', 'SKT', 'KT']);
    assert.equal(page.status(), '비어 있던 1대만 KT(으)로 넣었어요. 정해져 있던 2대는 그대로예요');
    await page.click(page.button('모두 바꾸기'));
    assert.deepEqual(page.rows().map(r => r.carrier), ['KT', 'KT', 'KT']);
    assert.equal(page.status(), '목록의 2대도 KT(으)로 바꿨어요');
    await page.click(page.button('앞으로 넣는 것만'));
    assert.deepEqual(page.rows().map(r => r.carrier), ['SKT', 'SKT', 'KT']);
  });
});

/** 지난번에 시험도매 · SKT로 넣은 PC. 가상거래처의 기본 통신사는 KT예요. */
const lastTime = () => {
  const stores = { session: storage(), local: storage() };
  stores.local.setItem('gp.pc.intake_last.office:김가상', JSON.stringify({ supplier_id: 2, carrier: 'SKT', method: 'parcel' }));
  return stores;
};
/** 지난번에 SKT로 넣었는데 거래처는 이제 목록에 없어요. */
const gone = () => {
  const stores = lastTime();
  stores.local.setItem('gp.pc.intake_last.office:김가상', JSON.stringify({ supplier_id: 99, carrier: 'SKT', method: 'parcel' }));
  return stores;
};
const KT_LISTS = { ...LISTS, suppliers: [{ supplier_id: 1, name: '가상거래처', default_carrier: 'KT' }, { supplier_id: 2, name: '시험도매', default_carrier: null }] };

test('head: 지난번 거래처로 보이던 채로 찍은 뒤 거래처를 바꾸면, 앞의 것까지 바뀐 것과 따라 바뀐 통신사를 말하고 되돌릴 수 있어요', async () => {
  await withPage(server({ see: byName, lists: KT_LISTS }), async page => {
    for (let i = 1; i <= 5; i += 1) page.scan(`GPTEST001${i}`);
    await page.settle();
    assert.equal(page.$('#intake-supplier').value, '2');
    await page.choose(page.$('#intake-supplier'), '1');
    assert.equal(page.status(), '목록의 5대도 가상거래처(으)로 바꿨어요 · 통신사도 KT(으)로 바뀌었어요');
    await page.click(page.button('앞으로 넣는 것만'));
    page.scan('GPTEST0021');
    page.scan('GPTEST0022');
    await page.settle();
    assert.deepEqual(page.rows().map(r => r.carrier), ['SKT', 'SKT', 'SKT', 'SKT', 'SKT', 'KT', 'KT']);
    assert.equal(page.text('.it-parts'), '묶음 2개로 들어가요: 시험도매 5대 / 가상거래처 2대');
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.units.map(u => u.carrier).join()]), [[2, 'SKT,SKT,SKT,SKT,SKT'], [1, 'KT,KT']]);
  }, { stores: lastTime() });
  // 새 거래처에 기본 통신사가 없어서 비게 되는 것도, 거래처가 비어 있다가 통신사가 바뀌는 것도 말해요
  await withPage(server({ see: byName, lists: KT_LISTS }), async page => {
    await page.choose(page.$('#intake-supplier'), '1');
    page.scan(APPLE1);
    await page.settle();
    await page.choose(page.$('#intake-supplier'), '2');
    assert.equal(page.status(), '목록의 1대도 시험도매(으)로 바꿨어요 · 통신사는 비었으니 다시 골라 주세요');
  });
  const stores = lastTime();
  stores.local.setItem('gp.pc.intake_last.office:김가상', JSON.stringify({ supplier_id: null, carrier: 'SKT', method: 'parcel' }));
  await withPage(server({ see: byName, lists: KT_LISTS }), async page => {
    page.scan(APPLE1);
    await page.settle();
    await page.choose(page.$('#intake-supplier'), '1');
    assert.equal(page.status(), '통신사도 KT(으)로 바뀌었어요');
  }, { stores });
});

/** 지난번 거래처가 맞는지 묻는 노란 줄. 안 보이면 ''. */
const guessLine = page => { const el = page.$('.it-guess'); return el && !el.hiddenUp() ? el.textContent : ''; };

test('head: 글에서 거래처를 못 찾아 지난번 거래처로 넣으면 그렇다고 말하고 물어요. [맞아요]를 누르거나 거래처를 고르면 그 목록을 넣을 때까지 다시 안 물어요', async () => {
  const asked = '지난번 거래처예요. 맞나요? 맞아요';
  const answers = [
    async page => { await page.click(page.button('맞아요')); assert.equal(page.active(), page.box()); },
    page => page.choose(page.$('#intake-supplier'), '1'),
  ];
  for (const [i, answer] of answers.entries()) {
    await withPage(server({ see: byName }), async page => {
      assert.equal(guessLine(page), '', '넣을 폰이 없는데 물어요');
      // 새가게는 목록에 없는 이름이라 읽개가 못 알아봐요
      await page.paste(`새가게 출고\nUIP17PR-256 실버 ${APPLE1}`);
      assert.deepEqual([page.status(), guessLine(page)], ['1대를 읽었어요 · 거래처는 지난번 것이에요: 시험도매', asked]);
      await answer(page);
      assert.equal(guessLine(page), '');
      await page.paste(`UIP17PR-256 실버 ${APPLE2}`);
      assert.deepEqual([page.status(), guessLine(page)], ['1대를 읽었어요', '']);
      page.scan(APPLE3);
      await page.settle();
      assert.equal(guessLine(page), '');
      await page.click(page.go());
      assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.units.length]), [[i ? 1 : 2, 3]]);
      // 다 넣었어요: 다음 목록에서는 다시 물어요
      assert.equal(guessLine(page), '');
      await page.paste('UIP17PR-256 실버 GPTEST0009');
      assert.deepEqual([page.status(), guessLine(page)], [`1대를 읽었어요 · 거래처는 지난번 것이에요: ${i ? '가상거래처' : '시험도매'}`, asked]);
    }, { stores: lastTime() });
  }
});

test('head: 글에 거래처가 적혀 있으면 지난번 거래처를 안 물어요. 둘이라 못 정한 폰은 지난번 것으로 넣는다고 말하고, 아는 만큼 까닭도 말해요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste(`가상거래처\nUIP17PR-256 실버 ${APPLE1}`);
    assert.deepEqual([page.status(), guessLine(page)], ['1대를 읽었어요', '']);
  }, { stores: lastTime() });
  // 한 줄에 둘이면 읽개가 어느 것인지 몰라서 비워 둬요
  await withPage(server({ see: byName }), async page => {
    await page.paste(`가상거래처 시험도매\nUIP17PR-256 실버 ${APPLE1}`);
    assert.deepEqual([page.status(), guessLine(page)], ['1대를 읽었어요 · 거래처는 지난번 것이에요: 시험도매', '지난번 거래처예요. 맞나요? 맞아요']);
    await page.click(page.button('맞아요'));
    assert.equal(guessLine(page), '');
  }, { stores: lastTime() });
  // 줄마다 적혀 있으면 안 적힌 폰만 지난번 것이에요. 위 칸은 '여러 거래처'라 이름까지 말해요
  const lists = { ...LISTS, suppliers: [...LISTS.suppliers, { supplier_id: 3, name: '마루시험', default_carrier: null }] };
  await withPage(server({ see: byName, lists }), async page => {
    await page.paste(`가상거래처 UIP17PR-256 실버 ${APPLE1}\n마루시험 UIP17PR-256 실버 ${APPLE2}`);
    assert.deepEqual([page.status(), guessLine(page)], ['2대를 읽었어요 · 노란 글 1대는 봐 주세요', '']);
    await page.paste(`가상거래처 UIP17PR-256 실버 GPTEST0003\n마루시험 UIP17PR-256 실버 GPTEST0004\nUIP17PR-256 실버 ${APPLE3}`);
    assert.deepEqual([page.status(), guessLine(page)], ['3대를 읽었어요 · 1대의 거래처는 지난번 것이에요: 시험도매 · 글에 거래처가 둘 있어요: 가상거래처 · 마루시험 · 노란 글 2대는 봐 주세요', '1대는 지난번 거래처(시험도매)예요. 맞나요? 맞아요']);
    await page.click(page.button('맞아요'));
    assert.deepEqual([guessLine(page), page.rows().map(r => r.tr.querySelector('.it-own-supplier').value)], ['', ['1', '3', '1', '3', '2']]);
  }, { stores: lastTime() });
  // 아니라서 거래처를 고르면 물은 폰에만 들어가요. 고르기 칸을 지나가며 고쳐 골라도 그래요
  await withPage(server({ see: byName, lists }), async page => {
    await page.paste(`가상거래처 UIP17PR-256 실버 ${APPLE1}\n마루시험 UIP17PR-256 실버 ${APPLE2}\nUIP17PR-256 실버 ${APPLE3}`);
    const at = () => page.rows().map(r => r.tr.querySelector('.it-own-supplier').value);
    assert.deepEqual([at(), guessLine(page)], [['1', '3', '2'], '1대는 지난번 거래처(시험도매)예요. 맞나요? 맞아요']);
    for (const id of ['1', '2', '3']) {
      await page.choose(page.$('#intake-supplier'), id);
      assert.deepEqual([at(), guessLine(page)], [['1', '3', id], '']);
    }
    assert.equal(page.status(), '비어 있거나 짐작했던 1대만 마루시험(으)로 넣었어요. 정해져 있던 1대는 그대로예요');
    assert.equal(page.$('#intake-supplier').value, '3');
    page.box().focus();
    assert.equal(page.$('#intake-supplier').value, 'mixed');
    await page.click(page.button('모두 바꾸기'));
    assert.deepEqual([page.status(), page.$('#intake-supplier').value], ['목록의 1대도 마루시험(으)로 바꿨어요', '3']);
  }, { stores: lastTime() });
});

test('head: 지난번 거래처로 찍던 폰은 뒤에 붙인 글에 다른 거래처가 적혀 있어도 몇 대인지 계속 물어요. [맞아요]나 고른 거래처가 답이에요', async () => {
  const lists = { ...LISTS, suppliers: [...LISTS.suppliers, { supplier_id: 3, name: '마루시험', default_carrier: null }] };
  const at = page => page.rows().map(r => r.tr.querySelector('.it-own-supplier').value);
  const answers = [
    [async page => { await page.click(page.button('맞아요')); assert.equal(page.active(), page.box()); }, '2'],
    [page => page.choose(page.$('#intake-supplier'), '3'), '3'],
  ];
  for (const [answer, to] of answers) {
    await withPage(server({ see: byName, lists }), async page => {
      for (const number of [APPLE1, APPLE2]) page.scan(number);
      await page.settle();
      assert.equal(guessLine(page), '지난번 거래처예요. 맞나요? 맞아요');
      await page.paste(`거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE3}`);
      assert.deepEqual([page.status(), guessLine(page), at(page)], ['1대를 읽었어요', '2대는 지난번 거래처(시험도매)예요. 맞나요? 맞아요', ['2', '2', '1']]);
      // 글 뒤에 찍은 것은 글의 거래처라 물을 것이 없어요
      page.scan('1234567');
      await page.settle();
      assert.equal(guessLine(page), '2대는 지난번 거래처(시험도매)예요. 맞나요? 맞아요');
      await answer(page);
      assert.deepEqual([guessLine(page), at(page)], ['', [to, to, '1', '1']]);
      if (to === '3') assert.equal(page.status(), '비어 있거나 짐작했던 2대만 마루시험(으)로 넣었어요. 정해져 있던 2대는 그대로예요');
      await page.choose(page.$('#intake-carrier'), 'KT');
      await page.click(page.go());
      assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.units.map(u => u.number)]), [[Number(to), [APPLE1, APPLE2]], [1, [APPLE3, '1234567']]]);
    }, { stores: lastTime() });
  }
  // 앞의 폰을 아직 묻고 있어도, 앞 글의 거래처로 들어가는 새 폰을 지난번 거래처로 넣었다고 하지 않아요
  await withPage(server({ see: byName, lists }), async page => {
    page.scan(APPLE1);
    await page.settle();
    await page.paste(`거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE2}`);
    await page.paste(`UIP17PR-256 실버 ${APPLE3}`);
    assert.deepEqual([page.status(), guessLine(page), at(page)], ['1대를 읽었어요', '1대는 지난번 거래처(시험도매)예요. 맞나요? 맞아요', ['2', '1', '1']]);
  }, { stores: lastTime() });
});

test('head: 지난번 거래처로 보이던 목록에 못 넣는 번호가 섞여 있어도, 거래처를 고르면 모두 바꿨다고 해요', async () => {
  const see = r => (r.number === APPLE2 ? { verdict: 'blocked', message: '창동 재고에 이미 있어요' } : byName(r));
  await withPage(server({ see }), async page => {
    for (const number of [APPLE1, APPLE2, APPLE3]) page.scan(number);
    await page.settle();
    await page.choose(page.$('#intake-supplier'), '1');
    assert.equal(page.status(), '목록의 3대도 가상거래처(으)로 바꿨어요');
    page.box().focus();
    assert.deepEqual([page.$('#intake-supplier').value, guessLine(page)], ['1', '']);
  }, { stores: lastTime() });
});

test('head: 찍개로 이어 찍는 사람에게는 지난번 거래처라는 노란 줄 하나뿐이고, 한 대마다 말하지 않아요. 사진으로 넣어도 그래요', async () => {
  const rows = [{ brand: 'samsung', number: '7654321', raw: null, format: null, gtin: null, gtin_doubt: false, code: null, code_one_colour: false }];
  await withPage(server({ see: byName, 'POST /intake/photo': () => ({ status: 200, data: { rows, skipped: { imei: 0, other: 0 } } }) }), async page => {
    const said = [];
    for (const number of [APPLE1, APPLE2, APPLE3]) {
      page.scan(number);
      await page.settle();
      said.push(page.status());
      assert.equal(guessLine(page), '지난번 거래처예요. 맞나요? 맞아요');
    }
    assert.deepEqual(said, [`${APPLE1} 넣었어요 · 모두 1대`, `${APPLE2} 넣었어요 · 모두 2대`, `${APPLE3} 넣었어요 · 모두 3대`]);
    page.typeIn('1234567');
    await page.settle();
    reader.read = async () => ({ photos: [[{ raw: '7654321', format: 'CODE_128', bbox: [0, 0, 10, 10] }]], failed: [] });
    await page.paste('', page.box(), [{ name: 'a.png', type: 'image/png' }]);
    assert.deepEqual([page.status(), page.$$('.it-guess').length, guessLine(page)], ['1대를 읽었어요', 1, '지난번 거래처예요. 맞나요? 맞아요']);
    await page.click(page.button('비우기'));
    assert.equal(guessLine(page), '');
  }, { stores: lastTime() });
});

/** 가상거래처는 늘 LG U+였고 시험도매는 아직 몰라요. 아이폰 실버는 늘 KT, 오렌지는 늘 LG U+였고, 갤럭시는 아직 몰라요. */
const USUAL_LISTS = { ...LISTS, suppliers: [{ supplier_id: 1, name: '가상거래처', default_carrier: 'LG U+', default_auto: true, usual_carrier: 'LG U+' }, { supplier_id: 2, name: '시험도매', default_carrier: null, default_auto: false, usual_carrier: null }] };
const U = { silver: { ...M.silver, usual_carrier: 'KT' }, orange: { ...M.orange, usual_carrier: 'LG U+' }, s26: { ...M.s26, usual_carrier: null } };
const usually = r => ({ 7: { model: U.silver, how: 'name' }, 8: { model: U.orange, how: 'name' }, 9: { model: U.s26, how: 'name' } }[(byName(r).model || {}).model_id] || { candidates: [U.orange, U.silver] });
const optionOf = el => (el.children.find(o => o.value === el.value) || {}).textContent;

test('head: 통신사를 안 적어도 거래처의 평소로, 거래처로 모르면 모델의 평소로 채워져서 붙이고 누르면 바로 들어가요', async () => {
  await withPage(server({ see: usually, lists: USUAL_LISTS }), async page => {
    const shown = () => [page.rows().map(r => r.carrier), optionOf(page.$('#intake-carrier')), page.rows().map(r => r.note).join('')];
    await page.paste(`거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1}`);
    assert.deepEqual(shown(), [['LG U+'], 'LG U+', '']);
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.units.map(u => u.carrier)]), [[1, ['LG U+']]]);
    // 거래처로 모르면 모델로 짐작하고, 짐작이라고 말해요
    await page.paste(`거래처: 시험도매\nUIP17PR-256 실버 ${APPLE2}\nUIP17PR-256 실버 ${APPLE3}`);
    assert.deepEqual(shown(), [['KT', 'KT'], 'KT', GUESS + GUESS]);
    await page.choose(page.rows()[1].tr.querySelector('.it-carrier'), 'LG U+');
    assert.deepEqual(shown().slice(0, 2), [['KT', 'LG U+'], '여러 통신사']);
    // 모두 같아지면 위 칸도 그 통신사예요
    await page.choose(page.rows()[1].tr.querySelector('.it-carrier'), 'KT');
    assert.deepEqual(shown().slice(0, 2), [['KT', 'KT'], 'KT']);
    // 거래처를 바꾸면 그 거래처로 따라가고, 사람이 고른 줄은 그대로예요
    await page.choose(page.$('#intake-supplier'), '1');
    assert.deepEqual(shown().slice(0, 2), [['LG U+', 'KT'], '여러 통신사']);
    assert.match(page.status(), /통신사도 LG U\+\(으\)로 바뀌었어요/);
  });
});

const GUESS = '거래처로는 몰라서 모델로 짐작했어요. 통신사가 맞나요?';

test('send: 통신사를 KT로 고쳐 넣으면 바로 다음 묶음도 KT예요. 넣은 뒤에는 거래처 목록을 다시 받아서 새로 확인된 것도 알아요', async () => {
  let lists = USUAL_LISTS;
  const third = usual => ({ ...USUAL_LISTS, suppliers: [...USUAL_LISTS.suppliers, { supplier_id: 3, name: '마루시험', default_carrier: usual, default_auto: Boolean(usual), usual_carrier: usual }] });
  const asked = page => page.calls.filter(c => c.path === '/intake/lists').length;
  const put = body => { if (body.supplier_name) lists = third(null); return { status: 200, data: okAnswer(body) }; };
  await withPage(server({ see: usually, 'GET /intake/lists': () => ({ status: 200, data: lists }), 'POST /intake': put }), async page => {
    const seen = () => page.rows().map(r => [r.carrier, r.note]);
    await page.paste(`거래처: 마루시험\nUIP17PR-256 오렌지 ${APPLE1}`);
    assert.deepEqual(seen(), [['LG U+', GUESS]]);
    await page.choose(page.$('#intake-carrier'), 'KT');
    await page.click(page.go());
    assert.equal(asked(page), 2, '넣은 뒤에 거래처 목록을 다시 안 받았어요');
    // 다음 묶음: 고쳐 넣은 KT로 이어지고, 평소와 다르다고 말해요
    await page.paste(`거래처: 마루시험\nUIP17PR-256 오렌지 ${APPLE2}`);
    assert.deepEqual([seen(), page.$('#intake-supplier').value], [[['KT', '이 모델은 지금까지 늘 LG U+였어요']], '3']);
    // 그사이 첫 묶음이 확인됐어요: 다른 거래처를 넣은 뒤에도 이 거래처는 KT인 것을 알아요
    lists = third('KT');
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    await page.paste(TWO2);
    await page.click(page.go());
    await page.paste(`거래처: 마루시험\nUIP17PR-256 오렌지 ${APPLE3}`);
    assert.deepEqual(seen(), [['KT', '']]);
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    assert.deepEqual(page.posts('/intake').map(c => c.body.units.map(u => u.carrier).join()), ['KT', 'KT', 'KT', 'KT']);
  });
});

test('send: 모델로 짐작한 통신사 그대로 넣었으면 다음 묶음도, 새로 연 화면에서도 짐작이라고 말하고 개통실에 알려요', async () => {
  const st = stores();
  const sent = page => page.posts('/intake').map(c => c.body.units.map(u => [u.carrier, u.carrier_guess]));
  await withPage(server({ see: usually, lists: USUAL_LISTS }), async page => {
    for (const n of [APPLE1, APPLE2]) {
      await page.paste(`거래처: 시험도매\nUIP17PR-256 오렌지 ${n}`);
      assert.deepEqual(page.rows().map(r => [r.carrier, r.note]), [['LG U+', GUESS]]);
      page.key('Enter', { ctrlKey: true });
      await page.settle();
    }
    assert.deepEqual(sent(page), [[['LG U+', true]], [['LG U+', true]]]);
  }, { stores: st });
  await withPage(server({ see: usually, lists: USUAL_LISTS }), async page => {
    await page.paste(`거래처: 시험도매\nUIP17PR-256 오렌지 ${APPLE3}`);
    assert.deepEqual(page.rows().map(r => [r.carrier, r.note]), [['LG U+', GUESS]]);
    // 사람이 고르면 그다음부터는 물을 것이 없어요
    await page.choose(page.$('#intake-carrier'), 'LG U+');
    await page.click(page.go());
    await page.paste(`거래처: 시험도매\nUIP17PR-256 오렌지 GPTEST0003`);
    assert.deepEqual(page.rows().map(r => [r.carrier, r.note]), [['LG U+', '']]);
    await page.click(page.go());
    assert.deepEqual(sent(page), [[['LG U+', undefined]], [['LG U+', undefined]]]);
  }, { stores: st, view: await reloaded() });
});

/** 지난번에 넣은 묶음의 지금을 아는 서버. now는 답의 last(3-4)예요: 처음에는 넣은 그대로이고, 시험이 개통실 대신 바꿔요. */
function officeSide(lists = USUAL_LISTS) {
  const side = { now: null, lists };
  side.route = server({
    'GET /intake/lists': () => ({ status: 200, data: side.lists }),
    'POST /intake/read': body => ({ status: 200, data: { rows: body.rows.map(r => seen(r, usually(r))), last: body.last === side.id ? side.now : null } }),
    'POST /intake': body => {
      const [u] = body.units;
      Object.assign(side, { id: body.batch_id, now: { supplier_id: body.supplier_id, carrier: u.carrier, guess: u.carrier_guess === true } });
      return { status: 200, data: okAnswer(body) };
    },
  });
  return side;
}
const carriersSent = page => page.posts('/intake').map(c => c.body.units.map(u => u.carrier).join());
const LINE_OF = (supplier, ...numbers) => `거래처: ${supplier}\n${numbers.map(n => `UIP17PR-256 오렌지 ${n}`).join('\n')}`;

test('send: 한 번 틀리게 넣은 통신사를 개통실이 고쳤거나 반려했으면, 다음 묶음은 맞는 통신사로 채워져요', async () => {
  for (const [what, fix, want] of [
    ['고치고 확인', side => { side.now = { supplier_id: 1, carrier: 'LG U+', guess: false }; }, 'LG U+'],
    ['반려', side => { side.now = null; }, 'LG U+'],
    // 그 뒤에 다른 분들이 넣은 것이 확인됐어요
    ['새로 확인됨', side => { side.now = { supplier_id: 1, carrier: 'KT', guess: false }; }, 'KT'],
  ]) {
    const side = officeSide();
    const st = stores();
    await withPage(side.route, async page => {
      await page.paste(LINE_OF('가상거래처', APPLE1));
      assert.equal(page.posts('/intake/read')[0].body.last, undefined, '넣은 것이 없는데 물었어요');
      await page.choose(page.$('#intake-carrier'), 'SKT');
      await page.click(page.go());
      fix(side);
      // 화면을 열어 둔 채로 둘째 · 셋째 묶음
      for (const n of [APPLE2, APPLE3]) {
        const { id } = side;
        await page.paste(LINE_OF('가상거래처', n));
        assert.equal(page.posts('/intake/read').at(-1).body.last, id);
        assert.deepEqual(page.rows().map(r => r.carrier), [want], what);
        page.key('Enter', { ctrlKey: true });
        await page.settle();
      }
      assert.deepEqual(carriersSent(page), ['SKT', want, want], what);
    }, { stores: st });
    // 화면을 새로 열어도 같아요
    await withPage(side.route, async page => {
      await page.paste(LINE_OF('가상거래처', 'GPTEST0003'));
      assert.deepEqual(page.rows().map(r => r.carrier), [want], what);
    }, { stores: st, view: await reloaded() });
  }
});

test('send: 새 거래처를 짐작한 통신사로 넣었는데 개통실이 고쳐 확인했으면, 다음 묶음부터 고친 통신사이고 짐작이 아니에요', async () => {
  for (const reopen of [false, true]) {
    const side = officeSide();
    const st = stores();
    const second = async page => {
      await page.paste(LINE_OF('마루시험', APPLE2));
      assert.deepEqual(page.rows().map(r => [r.carrier, r.note]), [['KT', '이 모델은 지금까지 늘 LG U+였어요']]);
      page.key('Enter', { ctrlKey: true });
      await page.settle();
      assert.deepEqual(page.posts('/intake').at(-1).body.units.map(u => [u.carrier, u.carrier_guess]), [['KT', undefined]]);
    };
    await withPage(side.route, async page => {
      await page.paste(LINE_OF('마루시험', APPLE1));
      assert.deepEqual(page.rows().map(r => [r.carrier, r.note]), [['LG U+', GUESS]]);
      await page.click(page.go());
      // 개통실이 거래처를 만들고 통신사를 고쳐 확인했어요. 이 화면의 목록에는 그 거래처가 아직 없어요
      side.now = { supplier_id: 9, carrier: 'KT', guess: false };
      if (!reopen) await second(page);
    }, { stores: st });
    if (reopen) await withPage(side.route, second, { stores: st, view: await reloaded() });
  }
});

test('send: 지난번 것이 바뀐 줄 모르고 붙이자마자 [입고 완료]를 누르면, 새로 정해진 통신사를 보여 주고 멈춰요. 찍던 목록의 것이 바뀌어도 말해요', async () => {
  const side = officeSide();
  await withPage(side.route, async page => {
    await page.paste(LINE_OF('가상거래처', APPLE1));
    await page.choose(page.$('#intake-carrier'), 'SKT');
    await page.click(page.go());
    side.now = { supplier_id: 1, carrier: 'LG U+', guess: false };
    const { doc } = page;
    page.fire(doc.activeElement, 'paste', { clipboardData: { getData: () => LINE_OF('가상거래처', APPLE2, APPLE3), files: [], items: [], types: ['text/plain'] } });
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    assert.deepEqual([carriersSent(page), page.status()], [['SKT'], '통신사가 새로 정해진 번호 2대가 있어서 아직 안 넣었어요. 목록을 보고 다시 눌러 주세요']);
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    assert.deepEqual(carriersSent(page), ['SKT', 'LG U+,LG U+']);
    // 찍는 사이에 개통실이 방금 넣은 것을 고쳤어요
    await page.choose(page.$('#intake-supplier'), '1');
    page.scan('GPTEST0003');
    await page.settle();
    assert.deepEqual(page.rows().map(r => r.carrier), ['LG U+']);
    side.now = { supplier_id: 1, carrier: 'KT', guess: false };
    page.scan('GPTEST0004');
    await page.settle();
    assert.deepEqual([page.rows().map(r => r.carrier), page.status()], [['KT', 'KT'], '통신사도 KT(으)로 바뀌었어요']);
  });
});

test('lists: 화면을 오래 열어 뒀으면 새로 넣기 시작할 때 목록을 조용히 다시 받아서, 그사이 확인된 거래처의 평소를 알아요', async () => {
  const { now } = Date;
  let time = now();
  Date.now = () => time;
  try {
    const side = officeSide();
    await withPage(side.route, async page => {
      const asked = () => page.calls.filter(c => c.path === '/intake/lists').length;
      time += 50_000;
      await page.paste(LINE_OF('시험도매', APPLE1));
      assert.deepEqual([asked(), page.rows().map(r => [r.carrier, r.note])], [1, [['LG U+', GUESS]]], '방금 받은 목록을 또 받았어요');
      // 넣던 중에는 위 칸이 바뀌지 않게 다시 받지 않아요
      time += 50_000;
      side.lists = { ...USUAL_LISTS, suppliers: [USUAL_LISTS.suppliers[0], { ...USUAL_LISTS.suppliers[1], default_carrier: 'KT', default_auto: true, usual_carrier: 'KT' }] };
      page.scan(APPLE2);
      await page.settle();
      assert.equal(asked(), 1);
      await page.click(page.button('비우기'));
      await page.paste(LINE_OF('시험도매', APPLE1));
      assert.deepEqual([asked(), page.rows().map(r => [r.carrier, r.note])], [2, [['KT', '']]]);
      // 못 받아도 앞에 받은 것으로 하고, 찍을 때마다 되풀이하지 않아요
      await page.click(page.button('비우기'));
      side.lists = null;
      time += 70_000;
      for (const n of [APPLE1, APPLE2]) {
        await page.paste(LINE_OF('시험도매', n));
        assert.deepEqual([asked(), page.rows().map(r => r.carrier), page.$('.it-lists').hidden], [3, ['KT'], true]);
        await page.click(page.button('비우기'));
      }
    });
  } finally {
    Date.now = now;
  }
});

test('send: 넣은 뒤에 거래처 목록을 다시 못 받아도, 앞에 받은 것으로 말없이 이어 가요. 보고 있던 통신사가 바뀌면 말해요', async () => {
  const answers = [() => ({ status: 200, data: USUAL_LISTS }), () => null, () => ({ status: 200, data: { ...USUAL_LISTS, suppliers: [USUAL_LISTS.suppliers[0], { ...USUAL_LISTS.suppliers[1], default_carrier: 'KT', default_auto: true, usual_carrier: 'KT' }] } })];
  const h1 = hold();
  let n = 0;
  const put = async body => { n += 1; if (n === 2) await h1.wait; return { status: 200, data: okAnswer(body) }; };
  await withPage(server({ see: usually, 'GET /intake/lists': () => answers.shift()(), 'POST /intake': put }), async page => {
    await page.paste(TWO);
    await page.click(page.go());
    assert.deepEqual([answers.length, page.$('.it-lists').hidden, page.status()], [1, true, '1대를 넣었어요']);
    await page.paste(`거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE2} LGU+`);
    await page.click(page.go());
    await page.paste(`거래처: 시험도매\nUIP17PR-256 오렌지 ${APPLE3}`);
    assert.deepEqual(page.rows().map(r => r.carrier), ['LG U+', 'LG U+']);
    h1.go();
    await page.settle();
    assert.deepEqual(page.rows().map(r => [r.carrier, r.note]), [['KT', '']]);
    assert.match(page.status(), /^통신사도 KT\(으\)로 바뀌었어요 · 1대를 넣었어요/);
  });
});

test('head: 처음 보는 거래처의 모델들이 늘 쓰던 통신사가 갈리면 물어요. 짐작한 줄과 빈 줄은 위에서 고른 통신사를 함께 따라요', async () => {
  for (const stores of [undefined, lastTime()]) {
    await withPage(server({ see: usually, lists: USUAL_LISTS }), async page => {
      const carriers = () => page.rows().map(r => r.carrier);
      await page.paste(`거래처: 마루시험\nUIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 오렌지 ${APPLE2}`);
      page.key('Enter', { ctrlKey: true });
      await page.settle();
      assert.deepEqual([page.posts('/intake').length, carriers(), page.status(), page.active() === page.$('#intake-carrier')], [0, ['', ''], '통신사를 골라 주세요', true]);
      await page.click(page.button('비우기'));
      // 짐작 1대 + 모르는 모델 1대: 위에서 고르면 둘 다예요
      await page.paste(`거래처: 마루시험\nUIP17PR-256 오렌지 ${APPLE1}\nSM-S942N 블랙 1234567`);
      assert.deepEqual(page.rows().map(r => [r.carrier, r.note]), [['LG U+', GUESS], ['', '']]);
      await page.click(page.go());
      assert.equal(page.status(), '통신사를 골라 주세요');
      await page.choose(page.$('#intake-carrier'), 'KT');
      assert.deepEqual([carriers(), page.status()], [['KT', 'KT'], '목록의 1대도 KT(으)로 바꿨어요']);
      await page.click(page.button('비우기'));
      // 글에 적힌 것이 섞였으면 그것만 그대로예요
      await page.paste(`거래처: 마루시험\nUIP17PR-256 오렌지 ${APPLE1}\nSM-S942N 블랙 1234567\nSM-S942N 블랙 1234568 SKT`);
      await page.choose(page.$('#intake-carrier'), 'KT');
      assert.deepEqual([carriers(), page.status()], [['KT', 'KT', 'SKT'], '비어 있거나 짐작했던 2대만 KT(으)로 넣었어요. 정해져 있던 1대는 그대로예요']);
      await page.click(page.button('모두 바꾸기'));
      assert.deepEqual(carriers(), ['KT', 'KT', 'KT']);
    }, { stores });
  }
});

test('head: 글에 다른 통신사가 말로 적혀 있으면 거래처의 평소로 말없이 채우지 않아요. 무엇이 적혀 있는지 말하고, 고르면 들어가요', async () => {
  await withPage(server({ see: usually, lists: USUAL_LISTS }), async page => {
    const rows = () => page.rows().map(r => [r.carrier, r.note]);
    const ask = '글에 SKT가 적혀 있어요. 통신사를 골라 주세요';
    await page.paste(`가상거래처\n오늘 SKT로 두 대 보내드려요\nUIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}`);
    assert.deepEqual(rows(), [['', ask], ['', ask]]);
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    assert.deepEqual([page.posts('/intake').length, page.status(), page.active() === page.$('#intake-carrier')], [0, ask, true]);
    await page.choose(page.$('#intake-carrier'), 'SKT');
    const odd = '이 거래처는 지금까지 늘 LG U+였어요';
    assert.deepEqual(rows(), [['SKT', odd], ['SKT', odd]]);
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    assert.deepEqual(page.posts('/intake').map(c => c.body.units.map(u => u.carrier)), [['SKT', 'SKT']]);
    // 지난번에 SKT를 넣은 곳이라 이번에는 LG U+라고 적힌 것이 달라요
    await page.paste(`가상거래처\n오늘 LG U+로 두 대 보내드려요\nUIP17PR-256 실버 GPTEST0091\nUIP17PR-256 실버 GPTEST0092`);
    assert.deepEqual(rows()[0], ['', '글에 LG U+가 적혀 있어요. 통신사를 골라 주세요']);
  });
  // 글에 적힌 말이 거래처의 평소와 같으면 묻지 않고 바로 들어가요
  await withPage(server({ see: usually, lists: USUAL_LISTS }), async page => {
    await page.paste(`가상거래처\n오늘 LG U+로 두 대 보내드려요\nUIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}`);
    assert.deepEqual(page.rows().map(r => [r.carrier, r.note]), [['LG U+', ''], ['LG U+', '']]);
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    assert.deepEqual(page.posts('/intake').map(c => c.body.units.map(u => u.carrier)), [['LG U+', 'LG U+']]);
  });
});

test('head: 비슷한 거래처로 바꾸거나 직접 적은 이름이 목록의 거래처가 되면 그 거래처의 통신사로 따라가고, 따라간 것을 말해요', async () => {
  await withPage(server({ see: usually, lists: USUAL_LISTS }), async page => {
    const carrier = () => [page.rows()[0].carrier, optionOf(page.$('#intake-carrier'))];
    await page.paste('거래처: 가상거래저\nSM-S942N 블랙 1234567');
    assert.deepEqual(carrier(), ['SKT', 'SKT'], '거래처도 모델도 모르면 지난번 것이에요');
    await page.click(page.button('가상거래처(으)로 바꾸기'));
    assert.deepEqual([carrier(), page.status()], [['LG U+', 'LG U+'], '거래처를 가상거래처(으)로 바꿨어요 · 통신사도 LG U+(으)로 바뀌었어요']);
    await page.click(page.button('되돌리기'));
    assert.deepEqual(carrier(), ['SKT', 'SKT']);
    const name = page.$('#intake-supplier-name');
    await page.write(name, '가상거래');
    assert.doesNotMatch(page.status(), /통신사도/);
    await page.write(name, '가상거래처');
    assert.deepEqual([carrier(), page.active()], [['LG U+', 'LG U+'], name]);
    assert.match(page.status(), /^통신사도 LG U\+\(으\)로 바뀌었어요/);
    // 이어서 쳐서 다른 이름이 되면 통신사도 돌아가고, 말도 새것 하나예요
    await page.write(name, '가상거래처둘');
    assert.deepEqual([carrier(), page.status().match(/통신사도 [^ ]+/g)], [['SKT', 'SKT'], ['통신사도 SKT(으)로']]);
  }, { stores: lastTime() });
  // 거래처만 달라진 글을 다시 붙이고 새 값으로 바꿔도요
  await withPage(server({ see: usually, lists: USUAL_LISTS }), async page => {
    for (const name of ['시험도매', '가상거래처']) await page.paste(`거래처: ${name}\nSM-S942N 블랙 1234567`);
    assert.equal(page.rows()[0].carrier, 'SKT');
    await page.click(page.button('새 값으로 바꾸기'));
    assert.deepEqual([page.rows()[0].carrier, page.status()], ['LG U+', '1대를 새로 붙인 글대로 바꿨어요 · 통신사도 LG U+(으)로 바뀌었어요']);
  }, { stores: lastTime() });
});

test('note: 글에 적히거나 사람이 고른 통신사가 평소와 다르면 노란 글로 알리고, 막지는 않아요', async () => {
  await withPage(server({ see: usually, lists: USUAL_LISTS }), async page => {
    await page.paste(`거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1} KT`);
    const notes = () => page.rows()[0].tr.querySelectorAll('.it-note').map(n => [n.classList.contains('warn'), n.textContent]);
    assert.deepEqual(notes(), [[true, '이 거래처는 지금까지 늘 LG U+였어요']]);
    await page.choose(page.rows()[0].tr.querySelector('.it-carrier'), 'LG U+');
    assert.deepEqual(notes(), []);
    await page.choose(page.$('#intake-supplier'), '2');
    assert.deepEqual(notes(), [[true, '이 모델은 지금까지 늘 KT였어요']]);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.units[0].carrier]), [[2, 'LG U+']]);
  });
});

test('pick: 고른 모델을 따라 보이던 통신사가 바뀌면 말해요. 사람이 고른 통신사와 거래처의 평소는 그대로예요', async () => {
  const route = () => server({ see: r => (r.name ? usually(r) : {}), lists: USUAL_LISTS, 'GET /intake/models': () => ({ status: 200, data: { models: [U.orange, U.silver] } }) });
  const carriers = page => page.rows().map(r => r.carrier);
  await withPage(route(), async page => {
    await page.paste(`가상폰9 ${APPLE1}\n가상폰9 ${APPLE2}\n가상폰9 ${APPLE3} 자급제`);
    assert.deepEqual(carriers(page), ['SKT', 'SKT', '자급제']);
    await page.click(page.button('코스믹 오렌지', page.$('#intake-groups')));
    assert.deepEqual(carriers(page), ['LG U+', 'LG U+', '자급제']);
    assert.equal(page.status(), '가상폰9 → UIP17PR-256 (아이폰 17 프로 256G) · 코스믹 오렌지 · 통신사도 LG U+(으)로 바뀌었어요');
    // 줄에서 고를 때: 이 번호만 바꾼 동안은 모델마다 달라서 비워요 → 같은 글을 모두 바꾸면 다시 채우고 말해요
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    await page.click(page.$('.it-pick').querySelectorAll('.it-opt')[1]);
    assert.deepEqual([carriers(page), page.status()], [['', '', '자급제'], '통신사는 비었으니 다시 골라 주세요']);
    await page.click(page.button('이번만 3대'));
    assert.deepEqual([carriers(page), page.status()], [['KT', 'KT', '자급제'], '통신사도 KT(으)로 바뀌었어요']);
    // 통신사가 적힌 줄에서 골라도 나머지의 통신사가 바뀌면 말해요
    await page.click(page.rows()[2].tr.querySelector('.it-model'));
    await page.click(page.$('.it-pick').querySelectorAll('.it-opt')[0]);
    await page.click(page.button('이번만 3대'));
    assert.deepEqual([carriers(page), page.status()], [['LG U+', 'LG U+', '자급제'], '통신사도 LG U+(으)로 바뀌었어요']);
    // 거래처의 평소가 있으면 모델이 바뀌어도 그대로라 말할 것이 없어요
    await page.choose(page.$('#intake-supplier'), '1');
    const was = page.status();
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    await page.click(page.$('.it-pick').querySelectorAll('.it-opt')[1]);
    assert.match(page.rows()[0].model, /실버/);
    assert.deepEqual([carriers(page), page.status()], [['LG U+', 'LG U+', '자급제'], was]);
  }, { stores: gone() });
  // 모델 없이 찍어 둔 번호: 줄에서 고르고 나머지 모두에 · 고정하고 나머지에도
  await withPage(route(), async page => {
    for (const n of [APPLE1, APPLE2]) page.scan(n);
    await page.settle();
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    await page.click(page.$('.it-pick').querySelectorAll('.it-opt')[0]);
    // 한 거래처의 폰이라, 아직 모델이 없는 번호에 다른 거래처의 지난번 통신사를 섞어 두지 않아요
    assert.deepEqual([carriers(page), page.status()], [['LG U+', ''], '통신사는 비었으니 다시 골라 주세요']);
    await page.click(page.button('1대 모두'));
    assert.deepEqual([carriers(page), page.status()], [['LG U+', 'LG U+'], '통신사도 LG U+(으)로 바뀌었어요']);
  }, { stores: gone() });
  // 이름 모르는 글을 줄에서 고르면 같은 글이 다 따라가요. 붙인 말과 [되돌리기]는 뒤에 그대로 있고, 같은 말을 두 번 하지 않아요
  await withPage(route(), async page => {
    await page.paste(`가상폰9 ${APPLE1}\n가상폰9 ${APPLE2}`);
    const said = page.status();
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    await page.click(page.button('코스믹 오렌지', page.$('.it-pick')));
    assert.deepEqual([carriers(page), page.status()], [['LG U+', 'LG U+'], `통신사도 LG U+(으)로 바뀌었어요 · ${said}`]);
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    await page.click(page.$('.it-pick').querySelectorAll('.it-opt')[1]);
    await page.click(page.button('이번만 2대'));
    assert.deepEqual([carriers(page), page.status()], [['KT', 'KT'], `통신사도 KT(으)로 바뀌었어요 · ${said}`]);
    assert.ok(page.button('되돌리기'));
  }, { stores: gone() });
  await withPage(route(), async page => {
    page.scan(APPLE1);
    await page.settle();
    await page.click(page.button('모델 고정'));
    await page.click(page.$('#intake-pin').querySelectorAll('.it-opt')[0]);
    await page.click(page.button('모델 없는 아이폰 1대에도'));
    assert.deepEqual([carriers(page), page.status()], [['LG U+'], '1대에도 붙였어요 · 통신사도 LG U+(으)로 바뀌었어요']);
  }, { stores: gone() });
});

test('paste: 지난번 거래처 · 기본 매장으로 찍어 둔 번호는, 다른 거래처 · 매장이 적힌 글을 붙여도 그대로예요', async () => {
  await withPage(server({ see: byName, lists: KT_LISTS }), async page => {
    for (let i = 1; i <= 3; i += 1) page.scan(`GPTEST001${i}`);
    await page.settle();
    await page.paste(`거래처: 가상거래처\n매장: 가상2호점\nUIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}`);
    assert.equal(page.text('.it-parts'), '묶음 2개로 들어가요: 시험도매 · 가상1호점 3대 / 가상거래처 · 가상2호점 2대');
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.place_id, c.body.units.map(u => u.carrier).join()]), [[2, 1, 'SKT,SKT,SKT'], [1, 2, 'KT,KT']]);
  }, { stores: lastTime() });
});

test('head: 고르기 칸을 화살표로 지나가거나 고쳐 골라도, 커서가 나갈 때까지는 처음 값에서 한 번 고른 것이에요', async () => {
  const lists = { ...LISTS, suppliers: LISTS.suppliers.map(s => ({ ...s, default_carrier: null })) };
  await withPage(server({ see: byName, lists }), async page => {
    await page.paste(`거래처: 시험도매\nUIP17PR-256 실버 ${APPLE1} SKT\nUIP17PR-256 실버 ${APPLE2} LG U+\nUIP17PR-256 실버 ${APPLE3}`);
    const car = page.$('#intake-carrier');
    const at = () => page.rows().map(r => r.carrier);
    for (const c of ['SKT', 'KT', 'LG U+', 'KT']) {
      await page.choose(car, c);
      assert.deepEqual(at(), ['SKT', 'LG U+', c]);
      assert.equal(car.value, c, '위 칸이 고른 값이 아니면 화살표가 다음 줄로 못 가요');
    }
    assert.equal(page.status(), '비어 있던 1대만 KT(으)로 넣었어요. 정해져 있던 2대는 그대로예요');
    // 커서가 나가면 위 칸은 섞였다고 보이고, 다시 들어와 고르면 새로 고르는 것이에요
    page.box().focus();
    assert.equal(car.value, 'mixed');
    await page.choose(car, 'KT');
    assert.deepEqual(at(), ['KT', 'KT', 'KT']);
    assert.equal(page.status(), '목록의 2대도 KT(으)로 바꿨어요');
    // 여럿을 지나온 뒤의 [앞으로 넣는 것만]도 처음 값으로 돌려요
    await page.choose(car, '자급제');
    assert.equal(page.status(), '목록의 3대도 자급제(으)로 바꿨어요');
    await page.click(page.button('앞으로 넣는 것만'));
    assert.deepEqual(at(), ['SKT', 'LG U+', 'KT']);
  });
  // 처음 값으로 돌아왔으면 바뀐 것이 없어서, 바꿨다는 글도 없어져요. 거래처를 따라 바뀐 통신사도 돌아와요
  await withPage(server({ see: byName, lists: KT_LISTS }), async page => {
    page.scan(APPLE1);
    await page.settle();
    const sup = page.$('#intake-supplier');
    await page.choose(sup, '1');
    assert.match(page.status(), /목록의 1대도 가상거래처/);
    await page.choose(sup, '2');
    assert.deepEqual([page.status(), page.button('앞으로 넣는 것만'), page.rows()[0].carrier], ['', undefined, 'SKT']);
  }, { stores: lastTime() });
});

test('head: 고르기 칸에서 사람이 친 글자는 그 글자로 시작하는 것을 고르고, 없는 글자와 찍개의 글은 큰 칸으로 가요', async () => {
  await withPage(server({ see: byName, lists: KT_LISTS }), async page => {
    page.scan(APPLE1);
    page.scan(APPLE2);
    await page.settle();
    const car = page.$('#intake-carrier');
    const at = () => page.rows().map(r => r.carrier);
    car.focus();
    page.keys('k', 200);
    assert.equal(page.box().value, '', '사람이 친 글자가 큰 칸으로 갔어요');
    await page.ring(300);
    assert.deepEqual([car.value, at(), page.active()], ['KT', ['KT', 'KT'], car]);
    assert.equal(page.status(), '목록의 2대도 KT(으)로 바꿨어요');
    page.rest(2000);
    page.keys('l', 200);
    page.key('Tab');
    assert.deepEqual(at(), ['LG U+', 'LG U+'], '다음 글쇠를 바로 누르면 고른 것이 빠져요');
    page.rest(2000);
    page.keys('s', 200);
    page.box().focus();
    assert.deepEqual([at(), page.active()], [['SKT', 'SKT'], page.box()], '커서가 바로 나가면 고른 것이 빠져요');
    // 찍개는 첫 글자 뒤에 멈칫해도, 그 글자로 고르지 않고 번호로 읽어요
    await page.choose(car, 'KT');
    page.rest(2000);
    page.keys('S', 200);
    page.rest(250);
    page.scan(APPLE3);
    await page.settle();
    assert.deepEqual([page.numbers(), page.rows()[0].carrier, page.box().value], [[APPLE1, APPLE2, APPLE3], 'KT', '']);
    // 찍개는 큰 글자마다 Shift를 먼저 눌러요. 애플 바코드는 S로 시작해서, 그때 골라 버리면 SKT가 돼요
    car.focus();
    page.rest(2000);
    for (const ch of 'SGPTEST0003') {
      page.fire(page.active(), 'keydown', { key: 'Shift', isComposing: false, ctrlKey: false, altKey: false, metaKey: false, shiftKey: true });
      page.keys(ch);
    }
    page.keys('\n');
    await page.settle();
    assert.deepEqual([page.numbers().at(-1), page.rows().map(r => r.carrier), page.box().value], ['GPTEST0003', ['KT', 'KT', 'KT', 'KT'], '']);
    // 손으로 천천히 친 번호는 고를 것이 없으니 큰 칸으로 가요
    car.focus();
    page.rest(2000);
    page.keys('1', 200);
    await page.ring(300);
    assert.deepEqual([page.active(), page.box().value], [page.box(), '1']);
    page.typeIn('234567');
    await page.settle();
    assert.deepEqual([page.numbers().at(-1), page.rows()[0].carrier], ['1234567', 'KT']);
    // 줄의 통신사 칸도 같아요. 누르고 있어서 이어진 글쇠는 찍개가 아니에요
    const row = page.rows()[1].tr.querySelector('.it-carrier');
    row.focus();
    page.rest(2000);
    page.key('l');
    page.key('l', { repeat: true });
    await page.ring(300);
    assert.deepEqual([page.rows().map(r => r.carrier), page.active()], [['KT', 'LG U+', 'KT', 'KT', 'KT'], row]);
  }, { stores: lastTime() });
});

test('head: 찍는 도중에 다른 거래처의 글을 붙이면, 뒤에 찍는 번호가 어디로 들어가는지 말하고 한 번에 앞의 거래처로 돌릴 수 있어요', async () => {
  const B = '거래처: 시험도매\n매장: 가상2호점\nSM-S942N 블랙 1234567 KT';
  const at = page => page.rows().map(r => `${r.number} ${['supplier', 'place'].map(k => r.tr.querySelector(`.it-own-${k}`).value).join(' ')}`);
  const next = page => (page.$('.it-next').hiddenUp() ? null : page.$('.it-next').querySelector('b').textContent);
  const scan = async (page, ...numbers) => { for (const x of numbers) { page.scan(x); page.rest(900); await page.settle(); } };
  const start = async page => {
    await page.choose(page.$('#intake-supplier'), '1');
    await scan(page, APPLE1);
    assert.deepEqual([page.status(), next(page)], [`${APPLE1} 넣었어요 · 모두 1대`, null]);
    await page.paste(B);
    assert.equal(next(page), '시험도매 · 가상2호점');
    await scan(page, APPLE2);
    assert.equal(page.status(), `${APPLE2} 넣었어요 · 모두 3대 · 시험도매 · 가상2호점 것이에요`);
  };
  await withPage(server({ see: byName }), async page => {
    await start(page);
    // 처음 찍은 번호의 말에 있는 단추 하나로, 그 번호와 뒤에 찍는 것이 모두 앞의 거래처로 가요
    await page.click(page.button('가상거래처 · 가상1호점 것으로', page.$('.it-say')));
    assert.deepEqual([page.status(), page.active(), next(page)], [`${APPLE2}부터 가상거래처 · 가상1호점 것이에요`, page.box(), '가상거래처 · 가상1호점']);
    await scan(page, APPLE3);
    assert.equal(page.status(), `${APPLE3} 넣었어요 · 모두 4대 · 가상거래처 · 가상1호점 것이에요`);
    assert.equal(page.$('.it-say').querySelectorAll('button').length, 0);
    assert.deepEqual(at(page), [`${APPLE1} 1 1`, '1234567 2 2', `${APPLE2} 1 1`, `${APPLE3} 1 1`]);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.place_id, c.body.units.length]), [[1, 1, 3], [2, 2, 1]]);
  }, { stores: lastTime() });
  // 늦게 알아챘으면 위 줄의 단추로 다음 것부터 바꾸고, 그사이 찍은 것도 옮길 수 있어요. 붙인 글의 것은 그대로예요
  await withPage(server({ see: byName }), async page => {
    await start(page);
    await scan(page, APPLE3);
    assert.equal(page.$('.it-say').querySelectorAll('button').length, 0);
    await page.click(page.button('가상거래처 · 가상1호점 것으로', page.$('.it-next')));
    assert.deepEqual([page.status(), at(page).slice(2)], ['다음 번호부터 가상거래처 · 가상1호점 것이에요', [`${APPLE2} 2 2`, `${APPLE3} 2 2`]]);
    await page.click(page.button('붙인 뒤에 찍은 2대도'));
    assert.deepEqual([page.status(), at(page)], ['2대도 가상거래처 · 가상1호점 것으로 옮겼어요', [`${APPLE1} 1 1`, '1234567 2 2', `${APPLE2} 1 1`, `${APPLE3} 1 1`]]);
    await page.click(page.button('되돌리기'));
    await page.click(page.button('하나 더 되돌리기(다음 번호가 갈 곳)'));
    assert.deepEqual([next(page), at(page).slice(2)], ['시험도매 · 가상2호점', [`${APPLE2} 2 2`, `${APPLE3} 2 2`]]);
  }, { stores: lastTime() });
  // 거래처를 손으로 골랐으면 안 물어요. 하나뿐이면 말도 줄도 없어요
  await withPage(server({ see: byName }), async page => {
    await page.choose(page.$('#intake-supplier'), '1');
    await scan(page, APPLE1);
    await page.paste(B);
    await page.choose(page.$('#intake-supplier'), '2');
    await page.click(page.button('앞으로 넣는 것만'));
    await scan(page, APPLE2);
    assert.equal(page.$('.it-say').querySelectorAll('button').length, 0);
  }, { stores: lastTime() });
  // 찍던 곳은 바로 앞에 찍은 번호가 들어간 곳이에요: 그 뒤에 또 다른 글을 붙였으면 처음의 거래처가 아니에요. 바뀐 뒤 안 찍었으면 그 앞의 것이고요
  await withPage(server({ see: byName }), async page => {
    await start(page);
    await page.paste('거래처: 처음도매\nSM-S942N 블랙 2222221 KT');
    await scan(page, APPLE3);
    assert.equal(page.status(), `${APPLE3} 넣었어요 · 모두 5대 · 처음도매 · 가상2호점 것이에요`);
    assert.deepEqual(page.$('.it-say').querySelectorAll('button').map(b => b.textContent), ['시험도매 · 가상2호점 것으로']);
    await page.paste(TWO.replace(APPLE1, 'GPTEST0003'));
    await page.paste('거래처: 둘째도매\nSM-S942N 블랙 2222222 KT');
    await scan(page, 'GPTEST0004');
    assert.deepEqual(page.$('.it-say').querySelectorAll('button').map(b => b.textContent), ['처음도매 · 가상2호점 것으로']);
  }, { stores: lastTime() });
});

test('head: 다른 거래처의 글을 붙인 뒤 사진으로 넣은 번호도 어디로 들어가는지 말하고 앞의 거래처로 돌릴 수 있어요', async () => {
  const unit = number => ({ brand: 'samsung', number, raw: null, format: null, gtin: null, gtin_doubt: false, code: null, code_one_colour: false });
  await withPage(server({ see: byName, 'POST /intake/photo': () => ({ status: 200, data: { rows: [unit('2222221'), unit('2222222')], skipped: { imei: 0, other: 0 } } }) }), async page => {
    reader.read = async files => ({ photos: files.map(() => [code('2222221')]), failed: [] });
    await page.choose(page.$('#intake-supplier'), '1');
    page.scan(APPLE1);
    page.rest(900);
    await page.settle();
    await page.paste('거래처: 시험도매\nSM-S942N 블랙 1234567 KT');
    await page.paste('', page.box(), [PNG('a.png')]);
    await page.settle();
    assert.equal(page.status(), '2대를 읽었어요 · 시험도매 것이에요');
    await page.click(page.button('가상거래처 것으로', page.$('.it-say')));
    assert.deepEqual([page.status(), page.rows().map(r => r.tr.querySelector('.it-own-supplier').value)], ['2222221부터 가상거래처 것이에요', ['1', '2', '1', '1']]);
    await page.click(page.button('되돌리기'));
    await page.click(page.button('하나 더 되돌리기(사진)'));
    assert.deepEqual(page.numbers(), [APPLE1, '1234567']);
  }, { stores: lastTime() });
});

test('head: 거래처가 섞인 글의 빈 줄에 새 거래처 이름을 적을 수 있어요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste(`입고처\t일련번호\t통신사\n\t${APPLE3}\tSKT\n가상거래처\t${APPLE1}\tSKT\n시험도매\t${APPLE2}\tSKT`);
    await page.choose(page.$('#intake-supplier'), 'new');
    const name = page.$('#intake-supplier-name');
    assert.equal(page.active(), name);
    page.keys('처음도매', 150);
    await page.settle();
    assert.equal(name.value, '처음도매');
    assert.match(page.text('.it-parts'), /묶음 3개로 들어가요: 처음도매 1대 \/ 가상거래처 1대 \/ 시험도매 1대/);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.supplier_name]), [[null, '처음도매'], [1, null], [2, null]]);
  });
});

test('head: 고르라는 줄과 여러 거래처 줄은 고를 수 없어요(고른 값이 말없이 지워지지 않게)', async () => {
  await withPage(server({ see: byName }), async page => {
    const locked = id => page.$(id).children.filter(o => o.disabled || 'disabled' in o.attrs).map(o => o.textContent);
    assert.deepEqual(['#intake-supplier', '#intake-carrier', '#intake-place'].map(locked), [['골라 주세요'], ['골라 주세요'], ['골라 주세요']]);
    await page.paste(TWO);
    await page.paste(TWO2);
    assert.deepEqual(locked('#intake-supplier'), ['여러 거래처', '골라 주세요']);
    await page.choose(page.$('#intake-supplier'), '2');
    assert.equal(page.status(), '목록의 1대도 시험도매(으)로 바꿨어요');
  });
});

test('send: 직원은 오늘 매장으로 들어가고, 다른 매장이면 사유가 꼭 있어야 해요. 값 · 새 모델 · 기억하기는 안 나가요', async () => {
  await withPage(server({ see: byName, lists: STAFF_LISTS }), async page => {
    await page.paste(COST_SHEET);
    await page.click(page.button('매장이 달라요'));
    assert.equal(page.active(), page.$('#intake-place'));
    // [매장이 달라요]만 누르고 안 골랐으면 오늘 매장으로 말없이 보내지 않아요
    await page.click(page.go());
    assert.equal(page.posts('/intake').length, 0);
    assert.equal(page.status(), '매장을 골라 주세요');
    assert.ok(!page.$('#intake-place').children.some(o => o.textContent === '가상1호점'), '오늘 매장이 다른 매장으로 보여요');
    await page.choose(page.$('#intake-place'), '2');
    await page.click(page.go());
    assert.equal(page.active(), page.$('#intake-reason'));
    assert.match(page.status(), /사유/);
    await page.click(page.button('다른 매장으로 감'));
    await page.click(page.go());
    const { body } = page.posts('/intake')[0];
    assert.deepEqual([body.place_id, body.place_reason, body.rebind], [2, '다른 매장으로 감', []]);
    assert.ok(!('cost' in body.units[0]));
    assert.equal(body.units[0].new_model, null);
    assert.match(page.text('#intake-result'), /개통실이 확인하면 재고가 돼요/);
    assert.equal(page.$('#intake-result').querySelector('a'), null, '직원에게 묶음 보기가 보여요');
    // 다음 것은 다시 오늘 매장이에요
    assert.ok(page.$('#intake-place').hiddenUp());
    await page.paste(`UIP17PR-256 실버 ${APPLE2}`);
    await page.click(page.go());
    assert.deepEqual([page.posts('/intake')[1].body.place_id, page.posts('/intake')[1].body.place_reason], [null, null]);
    // 앞에 적은 사유는 칸에도 안 남아요(보이는데 안 적었다고 하지 않게)
    await page.click(page.button('매장이 달라요'));
    await page.choose(page.$('#intake-place'), '2');
    assert.equal(page.$('#intake-reason').value, '');
  }, { session: STAFF });
});

test('send: 거래처와 매장마다 묶음 하나씩 가고, 안 된 것만 까닭과 함께 남아요', async () => {
  await withPage(server({ see: byName, 'POST /intake': body => (body.supplier_id === 1 ? refuse(400, 'bad_request', '보낸 내용이 맞지 않아요', { field: 'note' }) : { status: 200, data: okAnswer(body) }) }), async page => {
    await page.paste(TWO);
    await page.paste(TWO2);
    assert.match(page.text('.it-parts'), /묶음 2개로 들어가요: 가상거래처 1대 \/ 시험도매 1대/);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => c.body.supplier_id), [1, 2]);
    assert.deepEqual(page.numbers(), [APPLE1]);
    assert.ok(!page.rows()[0].locked);
    const text = page.text('#intake-result');
    assert.match(text, /가상거래처 1대 · 가상1호점 — 안 들어갔어요. 보낸 내용이 맞지 않아요/);
    assert.match(text, /시험도매 1대 · 가상1호점 — 확인 대기에 들어갔어요/);
    assert.equal(page.go().textContent, '입고 완료 (1대)');
  });
});

test('bar: 묶음마다 운송장이 다르면 어느 묶음의 것인지 보여요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste(`${TWO}\n운송장 1234-5678-9012`);
    await page.paste(TWO2);
    assert.equal(page.text('.it-parts'), '묶음 2개로 들어가요: 가상거래처 1대(운송장 123456789012) / 시험도매 1대(운송장 없음)');
    await page.write(page.$('#intake-tracking'), '999');
    assert.equal(page.text('.it-parts'), '묶음 2개로 들어가요: 가상거래처 1대 / 시험도매 1대');
  });
});

test('head: 거래처나 매장이 섞이면 줄마다 보이고 한 줄씩 고칠 수 있어요. 하나로 같아지면 안 보여요', async () => {
  const own = (page, cls) => page.$$(`.it-own-${cls}`).filter(el => !el.hiddenUp()).map(el => el.value);
  await withPage(server({ see: byName }), async page => {
    await page.paste(`${TWO}\nUIP17PR-256 실버 ${APPLE2} SKT`);
    assert.deepEqual([own(page, 'supplier'), own(page, 'place'), page.$('.it-own-head').hidden], [[], [], true]);
    await page.paste('거래처: 처음도매\n매장: 가상2호점\nSM-S942N 블랙 1234567 KT');
    assert.deepEqual([own(page, 'supplier'), own(page, 'place')], [['1', '1', 'n:처음도매'], ['1', '1', '2']]);
    assert.deepEqual([page.$('.it-own-head').hidden, page.text('.it-own-head')], [false, '거래처 · 매장']);
    const cell = (i, cls) => page.rows()[i].tr.querySelector(`.it-own-${cls}`);
    assert.equal(cell(1, 'supplier').attrs['aria-label'], 'GPTEST0001 거래처');
    // 줄 아래에 연 칸은 넓어진 표에 맞아요
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    assert.equal(page.$('.it-pick').children[0].attrs.colspan, '6');
    page.key('Escape');
    await page.choose(cell(1, 'supplier'), '2');
    assert.equal(page.text('.it-parts'), '묶음 3개로 들어가요: 가상거래처 · 가상1호점 1대 / 시험도매 · 가상1호점 1대 / 처음도매 · 가상2호점 1대');
    await page.choose(cell(0, 'place'), '2');
    await page.choose(cell(1, 'place'), '2');
    // 글쇠로 고르는 중일 수 있어서, 그 칸에 커서가 있는 동안은 그대로 있어요
    assert.deepEqual([page.active() === cell(1, 'place'), own(page, 'place')], [true, ['2', '2', '2']]);
    await page.choose(cell(0, 'supplier'), 'n:처음도매');
    assert.deepEqual([own(page, 'place'), page.text('.it-own-head')], [[], '거래처']);
    await page.choose(cell(1, 'supplier'), '1');
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.supplier_name, c.body.place_id, c.body.units.map(u => u.number)]), [[null, '처음도매', 2, [APPLE1, '1234567']], [1, null, 2, [APPLE2]]]);
  });
  // 직원의 매장은 하나뿐이에요
  await withPage(server({ see: byName, lists: STAFF_LISTS }), async page => {
    await page.paste(`${TWO}\n매장: 가상2호점`);
    await page.paste(TWO2);
    assert.deepEqual([own(page, 'supplier'), own(page, 'place'), page.text('.it-own-head')], [['1', '2'], [], '거래처']);
  }, { session: STAFF });
});

test('head: 한 줄의 거래처를 바꿔서 통신사까지 바뀌면 말해요', async () => {
  await withPage(server({ see: byName, lists: KT_LISTS }), async page => {
    await page.paste(`거래처: 가상거래처\n아이폰 17 프로 256 실버 ${APPLE1}`);
    await page.paste(`거래처: 시험도매\n아이폰 17 프로 256 실버 ${APPLE2}`);
    const own = i => page.rows()[i].tr.querySelector('.it-own-supplier');
    assert.deepEqual(page.rows().map(r => r.carrier), ['KT', '']);
    await page.choose(own(0), '2');
    assert.equal(page.status(), 'QW3RT5YU8P의 통신사는 비었으니 다시 골라 주세요');
    await page.choose(own(0), '1');
    assert.equal(page.status(), 'QW3RT5YU8P의 통신사도 KT(으)로 바뀌었어요');
    assert.deepEqual(page.rows().map(r => r.carrier), ['KT', '']);
  });
});

test('bar: 알림과 물음도 아래 줄에서 세고, 대수가 다르거나 매장을 못 찾은 것은 바로 말해요(목록이 길면 알림이 화면 아래로 밀려요)', async () => {
  const rows = Array.from({ length: 15 }, (_, i) => `UIP17PR-256 실버\tGPTEST01${String(i).padStart(2, '0')}\t없는매장`);
  await withPage(server({ see: byName }), async page => {
    await page.paste(['총 20대', '모델명\t일련번호\t매장', ...rows, rows[0]].join('\n'));
    assert.equal(page.status(), '15대를 읽었어요 · 글에는 20대라고 적혀 있어요 · 매장이 목록에 없어요: 없는매장');
    assert.ok(page.button('확인할 것 3개'), page.text('.it-bar'));
    await page.paste('UIP17PR-256 실버 GPTEST001');
    await page.click(page.button('못 읽은 줄 1개 · 확인할 것 3개'));
    // 커서는 첫 줄로 가요: 이어서 누른 Enter가 [모두 지우기]가 되지 않게요
    assert.equal(page.active() === page.button('지우기', page.$('#intake-bad')), true);
    await page.click(page.button('모두 지우기'));
    // 상품 바코드의 짝을 묻는 것도 세요
    for (const x of [APPLE1, EAN, EAN2, APPLE3, EAN3]) page.scan(x);
    await page.settle();
    assert.ok(page.button('확인할 것 1개'), page.text('.it-bar'));
  });
});

test('bar: 못 읽은 줄이 있으면 늘 보이는 아래 줄에서도 알려 주고, 누르면 그 줄로 가요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste(TWO);
    assert.equal(page.button('못 읽은 줄 1개'), undefined);
    await page.paste('아이폰 17 QW3RT5YU');
    page.scan(APPLE2);
    await page.settle();
    await page.click(page.button('못 읽은 줄 1개'));
    assert.equal(page.active(), page.button('고치기'));
    await page.click(page.button('지우기'));
    assert.equal(page.button('못 읽은 줄 1개'), undefined);
  });
});

/** 마흔 줄: 스물다섯째 줄(4100125)에는 '취소'가 있고, 서른셋째 줄은 앞의 0이 빠져서 채워요(0410033). */
const FORTY = `가상거래처\n${Array.from({ length: 40 }, (_, i) => `SM-S942N 블랙 ${i === 32 ? '410033' : 4100101 + i}${i === 24 ? ' 취소' : ''}`).join('\n')}`;
/** 아래 줄의 노란 글 대수. 안 보이면 ''. */
const yellow = page => { const el = page.$('.it-yellow'); return el && !el.hiddenUp() ? el.textContent : ''; };
const flashed = page => page.rows().filter(r => r.tr.classList.contains('flash')).map(r => r.number);

test('bar: 화면 밖의 노란 글도 붙인 뒤의 말과 아래 줄에서 세고, [보기]를 누를 때마다 다음 줄로 가요', async () => {
  await withPage(server({ see: byName }), async page => {
    const visible = screen(page, 768);
    await page.paste(FORTY);
    assert.deepEqual([page.status(), yellow(page)], ['40대를 읽었어요 · 노란 글 2대는 봐 주세요', '노란 글 2대 보기']);
    assert.ok(!visible('4100125'));
    for (const number of ['4100125', '0410033', '4100125']) {
      await page.click(page.button('보기'));
      assert.deepEqual([visible(number), flashed(page)], [true, [number]]);
      await page.ring(3000);
    }
    assert.equal(page.active(), page.button('보기'));
    // 뺀 줄은 안 세고, 그다음 줄로 이어져요. 다 봤으면 없어져요
    const drop = number => page.click(page.rows().find(r => r.number === number).tr.querySelector('.it-del'));
    await drop('4100125');
    assert.equal(yellow(page), '노란 글 1대 보기');
    await page.click(page.button('보기'));
    assert.deepEqual(flashed(page), ['0410033']);
    await drop('0410033');
    assert.equal(yellow(page), '');
    // 폰이 없는 글을 붙였을 때는 앞의 노란 글을 또 말하지 않아요
    await page.click(page.button('되돌리기'));
    await page.paste('안녕하세요');
    assert.deepEqual([page.status(), yellow(page)], ['붙인 글에 폰 번호가 없어요', '노란 글 1대 보기']);
  });
});

test('bar: [골라 주세요]가 길어 목록이 아래 띠 밑에 있어도 [보기]는 그 줄을 보여요. 그 뒤에 찍은 것은 큰 칸으로 가요', async () => {
  await withPage(server({ see: () => ({ candidates: [M.s26] }) }), async page => {
    const visible = screen(page, 625);
    await page.paste('가상거래처\n퀀텀1 블랙 1000001\n퀀텀2 블랙 1000002 취소\n퀀텀3 블랙 1000003');
    const { tr } = page.rows()[1];
    assert.deepEqual([visible('1000002'), tr.scrolled], [false, 0]);
    await page.click(page.button('보기'));
    assert.deepEqual([tr.scrolled, flashed(page)], [1, ['1000002']], '창을 굴려야 보이는데 안 굴렸어요');
    // 보이는 줄이면 창은 그대로예요
    while (page.$$('.it-group').length) await page.click(page.$('.it-group').querySelector('.it-cand'));
    assert.ok(visible('1000002'));
    await page.click(page.button('보기'));
    assert.equal(tr.scrolled, 1);
    page.scan(APPLE1);
    await page.settle();
    assert.equal(page.numbers().at(-1), APPLE1);
  });
});

test('bar: 서버의 답이 와서 노란 글이 늘거나 줄면 붙인 뒤의 말도 같이 바뀌어요. 그사이 다른 말을 했으면 그 말에는 안 붙어요', async () => {
  const out = r => ({ ...byName(r), message: '예전에 나감: 12/4 판매', verdict: 'out_before' });
  const see = r => ({ 4100125: () => ({ verdict: 'blocked', message: '창동 재고에 이미 있어요' }), 4100101: out, 4100102: out }[r.number] || byName)(r);
  const no = '4100125은(는) 못 넣어요: 창동 재고에 이미 있어요';
  for (const [scan, said] of [[null, `40대를 읽었어요 · ${no} · 노란 글 3대는 봐 주세요`], [APPLE1, `${APPLE1} 넣었어요 · 모두 41대 · ${no}`]]) {
    const h1 = hold();
    await withPage(server({ 'POST /intake/read': slowRead(h1, see) }), async page => {
      await page.paste(FORTY);
      assert.deepEqual([page.status(), yellow(page)], ['40대를 읽었어요 · 노란 글 2대는 봐 주세요', '노란 글 2대 보기']);
      if (scan) page.scan(scan);
      h1.go();
      await page.settle();
      assert.deepEqual([page.status(), yellow(page)], [said, '노란 글 3대 보기']);
    });
  }
});

test('send: 취소 · 반품 같은 말이 있는 폰은 [입고 완료]에서 한 번만 물어요. 빼고 넣으면 뺀 번호가 결과에 남아요', async () => {
  const ask = n => `아직 안 넣었어요. 취소 · 반품 같은 말이 있는 폰이 ${n}대 있어요. 같이 넣을까요?`;
  const sent = page => page.posts('/intake').map(c => c.body.units.map(u => u.number));
  await withPage(server({ see: byName }), async page => {
    const visible = screen(page, 768);
    await page.paste(FORTY);
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    // 앞의 0을 채운 줄은 안 물어요. 어느 폰인지 보여 줘요
    assert.deepEqual([page.status(), sent(page), visible('4100125'), flashed(page), page.active() === page.box()], [ask(1), [], true, ['4100125'], true]);
    await page.click(page.button('빼고 넣기'));
    assert.deepEqual([sent(page).map(x => [x.length, x.includes('4100125')]), page.numbers(), page.status()], [[[39, false]], [], '39대를 넣었어요']);
    assert.match(page.text('#intake-result'), /뺀 번호 1대: 4100125 — \[빼고 넣기\]로 뺐어요 ?$/);
    // 다음 것의 결과에는 앞에서 뺀 번호가 없어요
    await page.paste(TWO);
    await page.click(page.go());
    assert.doesNotMatch(page.text('#intake-result'), /뺀 번호/);
  });
  // [같이 넣기]도, 또 누른 [입고 완료]도 모두 넣어요. 그 말은 비고로 안 가요
  for (const answer of [page => page.button('같이 넣기'), page => page.go()]) {
    await withPage(server({ see: byName }), async page => {
      await page.paste(FORTY);
      await page.click(page.go());
      assert.deepEqual([page.status(), sent(page)], [ask(1), []]);
      await page.click(answer(page));
      assert.deepEqual([sent(page)[0].length, page.posts('/intake')[0].body.units.some(u => u.note)], [40, false]);
      assert.doesNotMatch(page.text('#intake-result'), /뺀 번호/);
    });
  }
  // 번호를 보는 중이어도 바로 묻고, 답한 뒤에는 다 보면 이어서 넣어요
  const h1 = hold();
  await withPage(server({ 'POST /intake/read': slowRead(h1) }), async page => {
    await page.paste(FORTY);
    await page.click(page.go());
    assert.equal(page.status(), ask(1));
    await page.click(page.button('빼고 넣기'));
    assert.deepEqual([page.status(), page.numbers().length], ['번호를 보고 있어요. 다 보면 이어서 넣을게요', 39]);
    h1.go();
    await page.settle();
    assert.deepEqual([sent(page).map(x => x.length), page.status()], [[39], '39대를 넣었어요']);
    assert.match(page.text('#intake-result'), /뺀 번호 1대: 4100125/);
  });
  // 기다리는 사이 그만두고 그 번호를 다시 붙여 넣었으면 뺀 번호가 아니에요
  const h2 = hold();
  await withPage(server({ 'POST /intake/read': slowRead(h2) }), async page => {
    await page.paste(FORTY);
    await page.click(page.go());
    await page.click(page.button('빼고 넣기'));
    await page.click(page.button('그만두기'));
    await page.paste('SM-S942N 블랙 4100125');
    h2.go();
    await page.settle();
    await page.click(page.go());
    assert.deepEqual([sent(page).map(x => [x.length, x.at(-1)]), page.status()], [[[40, '4100125']], '40대를 넣었어요']);
    assert.doesNotMatch(page.text('#intake-result'), /뺀 번호/);
  });
});

test('send: 물을 폰뿐이면 [빼고 넣기]는 빼기만 하고 되돌릴 수 있어요. 다른 까닭의 폰이면 취소 · 반품 같은 말이 있다고 단정하지 않아요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste('가상거래처\nSM-S942N 블랙 4100101 취소\nSM-S942N 블랙 4100102 반품');
    await page.click(page.go());
    await page.click(page.button('빼고 넣기'));
    assert.deepEqual([page.posts('/intake').length, page.numbers(), page.status()], [0, [], '2대를 뺐어요. 이제 넣을 폰이 없어요']);
    await page.click(page.button('되돌리기'));
    assert.deepEqual(page.numbers(), ['4100101', '4100102']);
    // 도로 넣은 것이라 다시 안 물어요
    await page.click(page.go());
    assert.equal(page.posts('/intake')[0].body.units.length, 2);
    assert.doesNotMatch(page.text('#intake-result'), /뺀 번호/);
  });
  // 그런 말이 안내에만 있어도 그래요
  for (const more of ['', '\n교환 반품 불가합니다']) {
    await withPage(server({ see: byName }), async page => {
      await page.paste(`가상거래처\nSM-S942N 블랙 4100101\n박스번호 4100102${more}`);
      await page.click(page.go());
      assert.equal(page.status(), '아직 안 넣었어요. 원래 글을 한 번 더 봐야 할 폰이 1대 있어요. 같이 넣을까요?');
    });
  }
});

/** 두 번째 폰에 '취소'가 있는 두 대. */
const CANCELLED = '가상거래처\nSM-S942N 블랙 4400001\nSM-S942N 블랙 4400002 취소';
const askSaid = n => `아직 안 넣었어요. 취소 · 반품 같은 말이 있는 폰이 ${n}대 있어요. 같이 넣을까요?`;
const sentNumbers = page => page.posts('/intake').map(c => c.body.units.map(u => u.number));

test('send: 묻는 말에 답하기 전에 더 찍거나 붙이거나 통신사를 고르면, 다음 [입고 완료]가 답을 못 들은 폰을 모두 다시 물어요', async () => {
  for (const [n, left, more] of [
    [1, ['4400001', APPLE1], page => page.scan(APPLE1)],
    [2, ['4400001'], page => page.paste('SM-S942N 블랙 4400003 반품')],
    [1, ['4400001'], page => page.choose(page.$('#intake-carrier'), 'KT')],
  ]) {
    await withPage(server({ see: byName }), async page => {
      const press = async () => { page.rest(1000); page.key('Enter', { ctrlKey: true }); await page.settle(); };
      await page.paste(CANCELLED);
      await press();
      assert.equal(page.status(), askSaid(1));
      await more(page);
      await page.settle();
      await press();
      assert.deepEqual([page.status(), sentNumbers(page)], [askSaid(n), []], '답을 못 들은 폰을 넣었어요');
      await page.click(page.button('빼고 넣기'));
      assert.deepEqual(sentNumbers(page), [left]);
      assert.ok(page.text('#intake-result').includes(`뺀 번호 ${n}대: ${n > 1 ? '4400002, 4400003' : '4400002'} — [빼고 넣기]로 뺐어요`));
    });
  }
  // [같이 넣기]라고 답한 폰은, 큰 칸에 남은 글을 먼저 읽느라 그때 못 넣었어도 다시 안 물어요
  await withPage(server({ see: byName }), async page => {
    await page.paste(CANCELLED);
    await page.click(page.go());
    page.keys('SM-S942N 블랙 4400003', 180);
    await page.click(page.button('같이 넣기'));
    assert.deepEqual([page.status(), sentNumbers(page)], ['큰 칸에 남은 글을 먼저 읽었어요. 목록을 보고 다시 눌러 주세요', []]);
    await page.click(page.go());
    assert.deepEqual(sentNumbers(page), [['4400001', '4400002', '4400003']]);
  });
});

test('send: 넣기 전에 물을 때, [골라 주세요]가 떠서 목록이 아래 띠 밑으로 내려가 있어도 물은 폰이 보여요', async () => {
  for (const high of [768, 1080]) {
    await withPage(server({ see: () => ({ candidates: [M.s26] }) }), async page => {
      const visible = screen(page, high);
      await page.paste(['가상거래처', ...Array.from({ length: 40 }, (_, i) => `퀀텀1 블랙 ${4400001 + i}${i === 24 ? ' 취소' : ''}`)].join('\n'));
      assert.equal(visible('4400025'), false, '붙인 뒤에는 위의 줄부터 보여요');
      await page.click(page.go());
      assert.deepEqual([page.status(), flashed(page), visible('4400025')], [askSaid(1), ['4400025'], true], `${high}: 물은 폰이 가려졌어요`);
    });
  }
});

test('send: 물음이 뜨자마자 이어 누른 Ctrl+Enter는 답이 아니에요. 보고 나서 다시 누르면 같이 넣어요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste(CANCELLED);
    // 글쇠 사이는 0.2초예요. 이어 누르는 동안은 모두 답이 아니에요
    for (let i = 0; i < 5; i += 1) page.key('Enter', { ctrlKey: true });
    await page.settle();
    assert.deepEqual([page.status(), sentNumbers(page)], [askSaid(1), []], '볼 틈 없이 넣었어요');
    page.rest(600);
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    assert.deepEqual(sentNumbers(page), [['4400001', '4400002']]);
  });
});

test('send: 묻는 사이 저절로 온 말이 앞뒤에 붙어도, 보이는 물음에 다시 누른 것은 답이에요', async () => {
  // 번호를 다 봤더니 못 넣는 것이 있어요: 뒤에 붙어요
  const h1 = hold();
  const see = r => (r.number === APPLE1 ? { verdict: 'blocked', message: '창동 재고에 이미 있어요' } : byName(r));
  await withPage(server({ 'POST /intake/read': slowRead(h1, see) }), async page => {
    await page.paste(`${CANCELLED}\nUIP17PR-256 실버 ${APPLE1}`);
    await page.click(page.go());
    h1.go();
    await page.settle();
    assert.equal(page.status(), `${askSaid(1)} · ${APPLE1}은(는) 못 넣어요: 창동 재고에 이미 있어요`);
    await page.click(page.go());
    assert.deepEqual(sentNumbers(page), [['4400001', '4400002']]);
  });
  // 앞의 것을 넣고 다시 받은 거래처 목록에서 기본 통신사가 정해졌어요: 앞에 붙어요
  const h2 = hold();
  let n = 0;
  const lists = { ...LISTS, suppliers: [LISTS.suppliers[0], { ...LISTS.suppliers[1], default_carrier: 'KT' }] };
  await withPage(server({ see: byName, 'GET /intake/lists': async () => { n += 1; if (n > 1) await h2.wait; return { status: 200, data: n > 1 ? lists : LISTS }; } }), async page => {
    await page.paste(TWO);
    await page.click(page.go());
    await page.paste(CANCELLED.replace('가상거래처', '시험도매'));
    await page.click(page.go());
    assert.equal(page.status(), askSaid(1));
    h2.go();
    await page.settle();
    assert.equal(page.status(), `통신사도 KT(으)로 바뀌었어요 · ${askSaid(1)}`);
    await page.click(page.go());
    assert.deepEqual(sentNumbers(page).at(-1), ['4400001', '4400002']);
  });
});

test('send: 시트의 비고 칸에 적힌 취소도 넣기 전에 물어요. 줄마다 적힌 교환 불가 · 반품X는 안 물어요', async () => {
  const sheet = note => `거래처\t모델명\t색상\t일련번호\t비고\n${Array.from({ length: 40 }, (_, i) => `가상거래처\tSM-S942N\t블랙\t${4100101 + i}\t${note(i)}`).join('\n')}`;
  await withPage(server({ see: byName }), async page => {
    await page.paste(sheet(i => ({ 24: '취소', 30: '개통취소건' }[i] || '')));
    assert.deepEqual([page.status(), yellow(page)], ['40대를 읽었어요 · 노란 글 2대는 봐 주세요', '노란 글 2대 보기']);
    await page.click(page.go());
    assert.deepEqual([page.status(), sentNumbers(page), flashed(page)], [askSaid(2), [], ['4100125']]);
    await page.click(page.button('빼고 넣기'));
    assert.deepEqual(sentNumbers(page).map(x => [x.length, x.includes('4100125') || x.includes('4100131')]), [[38, false]]);
  });
  await withPage(server({ see: byName }), async page => {
    await page.paste(sheet(i => (i % 2 ? '교환 불가' : '반품X')));
    assert.deepEqual([page.status(), yellow(page)], ['40대를 읽었어요', '']);
    await page.click(page.go());
    assert.deepEqual(sentNumbers(page).map(x => x.length), [40]);
  });
});

test('send: 막힌 번호는 빼고 보내고, 다 들어가면 목록에서도 치우고 알려요', async () => {
  const see = r => (r.number === APPLE2 ? { verdict: 'blocked', message: '창동 재고에 이미 있어요' } : byName(r));
  await withPage(server({ see }), async page => {
    await page.paste(`${TWO}\n${APPLE2}`);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake')[0].body.units.map(u => u.number), [APPLE1]);
    assert.deepEqual(page.numbers(), []);
    assert.match(page.text('#intake-result'), new RegExp(`뺀 번호 1대: ${APPLE2} — 창동 재고에 이미 있어요 ?$`));
  });
});

test('send: 뺀 번호가 많아도 까닭마다 모두 볼 수 있어요. 까닭은 서버의 글 그대로예요', async () => {
  const no = i => `GPTEST01${String(i).padStart(2, '0')}`;
  const why = i => (i < 3 ? '창동 재고에 이미 있어요(12/4 입고)' : i < 7 ? '창동 확인 대기에 이미 있어요(12/4 입고)' : '다산으로 이동 중이에요(창동에서)');
  const see = r => (r.number.startsWith('GPTEST01') ? { verdict: 'blocked', message: why(Number(r.number.slice(-2))) } : byName(r));
  await withPage(server({ see }), async page => {
    await page.paste(`${TWO}\n${Array.from({ length: 8 }, (_, i) => no(i)).join('\n')}`);
    await page.click(page.go());
    const text = () => page.text('#intake-result');
    assert.ok(text().includes(`뺀 번호 8대: ${no(0)}, ${no(1)}, ${no(2)} — ${why(0)} / ${no(3)}, ${no(4)} — ${why(3)} / 그 밖에 3대`), text());
    await page.click(page.button('모두 보기'));
    assert.ok(text().includes(`뺀 번호 8대: ${no(0)}, ${no(1)}, ${no(2)} — ${why(0)} / ${[3, 4, 5, 6].map(no).join(', ')} — ${why(3)} / ${no(7)} — ${why(7)}`), text());
    assert.equal(page.button('모두 보기'), undefined);
  });
});

test('result: 다음 것을 찍기 시작하면 잘 들어간 결과는 한 줄로 접고, 안 들어간 까닭은 그대로 둬요', async () => {
  let during = '';
  const put = body => {
    if (body.supplier_id !== 2) return { status: 200, data: okAnswer(body) };
    during = document.querySelector('#intake-result').textContent;
    return refuse(400, 'bad_request', '보낸 내용이 맞지 않아요', { field: 'note' });
  };
  await withPage(server({ see: byName, 'POST /intake': put }), async page => {
    const text = () => page.text('#intake-result');
    await page.paste(TWO);
    await page.paste('거래처: 처음도매\nUIP17PR-256 실버 GPTEST0001 SKT\nUIP17PR-256 실버 GPTEST0002 SKT');
    await page.paste(TWO2);
    await page.click(page.go());
    assert.match(text(), /가상거래처 1대 · 가상1호점 — 확인 대기에.*처음도매 2대 · 가상1호점 — 확인 대기에.*시험도매 1대 · 가상1호점 — 안 들어갔어요/);
    // 보내는 중의 줄은 다음 것이 아니에요
    assert.match(during, /^가상거래처 1대 · 가상1호점 — 확인 대기에/);
    page.scan('7654321');
    await page.settle();
    assert.match(text(), /^앞에서 2묶음 3대를 넣었어요 자세히시험도매 1대 · 가상1호점 — 안 들어갔어요/);
    await page.click(page.button('자세히'));
    assert.match(text(), /가상거래처 1대 · 가상1호점 — 확인 대기에/);
    page.scan('7654322');
    await page.settle();
    assert.match(text(), /^앞에서 2묶음 3대를 넣었어요/);
    // 빼거나 고치기만 할 때는 그대로예요
    await page.click(page.button('자세히'));
    await page.click(page.rows()[0].tr.querySelector('.it-del'));
    assert.match(text(), /가상거래처 1대 · 가상1호점 — 확인 대기에/);
  });
});

test('send: 409면 그 번호를 빼는 번호로 바꾸고, 나머지를 새 묶음 번호로 넣을지 물어요', async () => {
  let n = 0;
  await withPage(server({ see: byName, 'POST /intake': body => { n += 1; return n === 1 ? blockedReply({ brand: 'apple', number: APPLE1, verdict: 'blocked', message: '창동 재고에 이미 있어요', where: '가상1호점' }) : { status: 200, data: okAnswer(body) }; } }), async page => {
    await page.paste(`${TWO}\nUIP17PR-256 실버 ${APPLE2} SKT`);
    await page.click(page.go());
    assert.deepEqual(page.rows().map(r => [r.off, r.locked]), [[true, false], [false, false]]);
    assert.match(page.rows()[0].note, /창동 재고에 이미 있어요/);
    assert.equal(page.posts('/intake').length, 1, '묻지 않고 다시 보냈어요');
    await page.click(page.button('나머지 1대 넣기'));
    const [a, b] = page.posts('/intake').map(c => c.body);
    assert.notEqual(a.batch_id, b.batch_id);
    assert.deepEqual(b.units.map(u => u.number), [APPLE2]);
    assert.deepEqual(page.numbers(), []);
  });
});

test('send: Ctrl+Enter를 누르고 있거나 단추를 두 번 이어 눌러도, 막힌 뒤의 나머지는 다시 눌러야 들어가요', async () => {
  const units = [{ brand: 'apple', number: APPLE1, verdict: 'blocked', message: '창동 재고에 이미 있어요' }];
  await withPage(server({ see: byName, 'POST /intake': body => (body.units.some(u => u.number === APPLE1) ? blockedReply(...units) : { status: 200, data: okAnswer(body) }) }), async page => {
    await page.paste(`${TWO}\nUIP17PR-256 실버 ${APPLE2} SKT`);
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    const held = page.key('Enter', { ctrlKey: true, repeat: true });
    page.fire(page.go(), 'click', { detail: 2 });
    await page.settle();
    assert.ok(held.defaultPrevented);
    assert.deepEqual([page.posts('/intake').length, page.go().textContent], [1, '입고 완료 (1대)']);
    await page.click(page.go());
    assert.deepEqual([page.posts('/intake').length, page.numbers()], [2, []]);
  });
});

test('send: 넣는 중이거나 막힌 줄에는 눌리지 않는 [모델 고르기]가 안 보여요', async () => {
  const h1 = hold();
  await withPage(server({ 'POST /intake': async () => { await h1.wait; return blockedReply({ brand: 'apple', number: APPLE1, verdict: 'blocked', message: '창동 재고에 이미 있어요', where: null }); } }), async page => {
    page.scan(APPLE1);
    page.scan(APPLE2);
    await page.settle();
    await page.choose(page.$('#intake-supplier'), '1');
    await page.click(page.go());
    assert.deepEqual(page.rows().map(r => [r.locked, r.model]), [[true, '모델 없음'], [true, '모델 없음']]);
    h1.go();
    await page.settle();
    assert.deepEqual(page.rows().map(r => [r.off, r.model]), [[true, '모델 없음'], [false, '모델 고르기']]);
  });
});

test('send: 답을 못 받으면 같은 묶음 번호로 같은 것을 다시 보내요(두 번 들어가지 않게)', async () => {
  let n = 0;
  await withPage(server({ see: byName, 'POST /intake': body => { n += 1; return n === 1 ? null : n === 2 ? { status: 200, broken: true } : { status: 200, data: okAnswer(body) }; } }), async page => {
    await page.paste(TWO);
    await page.paste(TWO2);
    await page.click(page.go());
    assert.equal(page.posts('/intake').length, 1, '답을 못 받았는데 다음 묶음을 보냈어요');
    assert.deepEqual(page.rows().map(r => r.locked), [true, false]);
    assert.match(page.text('#intake-result'), /가상거래처 1대 · 가상1호점 — 답을 못 받았어요/);
    assert.equal(page.go().textContent, '다시 보내기 (1대)');
    // 그사이 거래처를 바꾸거나 더 찍어도 처음 보낸 그대로 가요
    await page.choose(page.$('#intake-supplier'), '2');
    page.scan(APPLE3);
    await page.settle();
    await page.click(page.go());
    assert.equal(page.go().textContent, '다시 보내기 (1대)', '2xx인데 몸이 깨진 답은 아직 모르는 거예요');
    await page.click(page.go());
    const bodies = page.posts('/intake').map(c => JSON.stringify(c.body));
    assert.equal(bodies.length, 3);
    assert.equal(new Set(bodies).size, 1);
    assert.match(page.text('#intake-result'), /가상거래처 1대 · 가상1호점 — 확인 대기에 들어갔어요/);
    assert.deepEqual(page.numbers(), ['1234567', APPLE3]);
    assert.equal(page.go().textContent, '입고 완료 (2대)');
  });
});

test('send: 답을 기다리는 동안 다음 택배를 붙이고 찍어도, 안 들어가서 돌아온 번호는 보낼 때의 거래처로, 찍어 둔 번호는 보이던 통신사로 들어가요', async () => {
  const answers = [() => null, () => refuse(409, 'batch_blocked', '1대는 넣을 수 없어요', { units: [{ brand: 'apple', number: APPLE1, verdict: 'blocked', message: '창동 재고에 이미 있어요' }] })];
  const st = stores();
  st.local.setItem('gp.pc.intake_last.office:김가상', JSON.stringify({ supplier_id: 2, carrier: '자급제', method: 'parcel' }));
  await withPage(server({ see: byName, 'POST /intake': body => (answers.shift() || (() => ({ status: 200, data: okAnswer(body) })))() }), async page => {
    await page.paste(`거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1} SKT\nUIP17PR-256 실버 ${APPLE2} SKT`);
    await page.click(page.go());
    await page.paste(`거래처: 시험도매\nUIP17PR-256 실버 ${APPLE3} KT`);
    await page.click(page.go());
    await page.click(page.button('나머지 2대 넣기'));
    assert.deepEqual(page.posts('/intake').slice(2).map(c => [c.body.supplier_id, c.body.units.map(u => [u.number, u.carrier])]), [[1, [[APPLE2, 'SKT']]], [2, [[APPLE3, 'KT']]]]);
    // 넣는 동안 찍은 번호: 지난번 통신사로 보이던 것이, 앞 묶음이 들어갔다고 말없이 바뀌지 않아요
    const h1 = hold();
    answers.push(async () => { await h1.wait; return { status: 200, data: okAnswer({ batch_id: 'b', units: [1] }) }; });
    await page.paste(`UIP17PR-256 실버 GPTEST0003 LGU+`);
    await page.click(page.go());
    page.scan('GPTEST0004');
    await page.settle();
    const before = page.rows()[1].carrier;
    h1.go();
    await page.settle();
    assert.deepEqual(page.rows().map(r => [r.number, r.carrier]), [['GPTEST0004', before]]);
  }, { stores: st });
});

test('send: 저절로 채운 통신사로 보냈다가 돌아온 번호도, 거래처를 고치면 통신사가 따라가고 따라간 것을 말해요', async () => {
  const [first, second] = USUAL_LISTS.suppliers;
  const lists = { ...USUAL_LISTS, suppliers: [first, { ...second, default_carrier: 'SKT', default_auto: true, usual_carrier: 'SKT' }] };
  const no = () => refuse(409, 'batch_blocked', '1대는 넣을 수 없어요', { units: [{ brand: 'apple', number: APPLE1, verdict: 'blocked', message: '창동 재고에 이미 있어요' }] });
  const answers = [no];
  await withPage(server({ see: usually, lists, 'POST /intake': body => (answers.shift() || (() => ({ status: 200, data: okAnswer(body) })))() }), async page => {
    await page.paste(`거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}`);
    await page.click(page.go());
    await page.settle();
    assert.equal(page.rows().at(-1).carrier, 'LG U+');
    await page.choose(page.$('#intake-supplier'), '2');
    assert.equal(page.rows().at(-1).carrier, 'SKT');
    assert.match(page.status(), /통신사도 SKT\(으\)로 바뀌었어요/);
    await page.click(page.button('나머지 1대 넣기'));
    await page.settle();
    assert.deepEqual(page.posts('/intake').map(c => [c.body.supplier_id, c.body.units.map(u => [u.number, u.carrier])]), [[1, [[APPLE1, 'LG U+'], [APPLE2, 'LG U+']]], [2, [[APPLE2, 'SKT']]]]);
  });
});

test('send: 답을 기다리는 사이 다음 것으로 고르거나 적은 것은, 앞 묶음이 들어가도 그대로예요', async () => {
  const h1 = hold();
  let n = 0;
  const put = async body => { n += 1; if (n === 1) await h1.wait; return { status: 200, data: okAnswer(body) }; };
  await withPage(server({ see: byName, 'POST /intake': put }), async page => {
    await page.paste(TWO);
    await page.click(page.go());
    await page.choose(page.$('#intake-supplier'), 'new');
    page.keys('처음도매', 180);
    await page.choose(page.$('#intake-carrier'), 'KT');
    await page.choose(page.$('#intake-place'), '2');
    await page.click(page.button('더 적기'));
    page.$('#intake-tracking').focus();
    page.keys('5556667778', 180);
    const note = page.$('#intake-note');
    note.focus();
    page.keys('다음 것', 180);
    page.rest(900);
    page.scan(EAN);
    await page.settle();
    h1.go();
    await page.settle();
    assert.match(page.text('#intake-result'), /가상거래처 1대 · 가상1호점 — 확인 대기에 들어갔어요/);
    assert.equal(page.active(), note);
    assert.deepEqual(['supplier', 'supplier-name', 'carrier', 'place', 'tracking', 'note'].map(k => page.$(`#intake-${k}`).value), ['new', '처음도매', 'KT', '2', '5556667778', '다음 것']);
    page.scan(APPLE2);
    await page.settle();
    await page.click(page.go());
    const { body } = page.posts('/intake')[1];
    assert.deepEqual([body.supplier_id, body.supplier_name, body.place_id, body.tracking_no, body.note], [null, '처음도매', 2, '5556667778', '다음 것']);
    assert.deepEqual(body.units.map(u => [u.number, u.carrier, u.gtin]), [[APPLE2, 'KT', EAN]]);
    // 이것까지 들어가면 비어요(통신사는 지난번 것이 보여요)
    assert.deepEqual(['supplier', 'carrier', 'place', 'tracking', 'note'].map(k => page.$(`#intake-${k}`).value), ['', 'KT', '1', '', '']);
    assert.ok(note.hiddenUp());
  });
});

test('send: 답이 와도 [더 적기] 안에 커서가 있으면 안 닫고, 그사이 뺀 줄의 [되돌리기]도 안 가려요', async () => {
  const h1 = hold();
  let n = 0;
  const put = async body => { n += 1; if (n === 1) await h1.wait; return { status: 200, data: okAnswer(body) }; };
  await withPage(server({ see: byName, 'POST /intake': put }), async page => {
    await page.paste(TWO);
    await page.click(page.go());
    page.scan(APPLE2);
    await page.settle();
    await page.click(page.rows().find(r => r.number === APPLE2).tr.querySelector('.it-del'));
    await page.click(page.button('더 적기'));
    const note = page.$('#intake-note');
    note.focus();
    h1.go();
    await page.settle();
    assert.match(page.text('#intake-result'), /확인 대기에 들어갔어요/);
    assert.equal(page.active(), note);
    assert.ok(!note.hiddenUp(), '적으려던 칸이 닫혔어요');
    await page.click(page.button('되돌리기'));
    assert.deepEqual(page.numbers(), [APPLE2]);
  });
});

test('scan: 직접 적는 거래처 칸에서 찍는 도중에 그 칸이 없어져도, 반쯤 찍힌 번호가 거래처 이름으로 안 남아요', async () => {
  const h1 = hold();
  const read = async body => {
    if (body.rows.some(r => r.number === APPLE2)) await h1.wait;
    return { status: 200, data: { rows: body.rows.map(r => seen(r, r.number === APPLE2 ? { verdict: 'blocked', message: '이미 재고에 있어요' } : byName(r))) } };
  };
  await withPage(server({ 'POST /intake/read': read }), async page => {
    await page.paste(TWO);
    await page.choose(page.$('#intake-supplier'), 'new');
    await page.click(page.button('앞으로 넣는 것만'));
    page.scan(APPLE2);
    await page.settle();
    const name = page.$('#intake-supplier-name');
    name.focus();
    page.keys('처음도매', 180);
    page.rest(900);
    page.keys(APPLE3.slice(0, 5), 5);
    h1.go();
    await page.settle();
    assert.ok(name.hiddenUp());
    page.keys(`${APPLE3.slice(5)}\n`, 5);
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE1, APPLE2, APPLE3]);
    assert.equal(page.text('.it-parts'), '묶음 2개로 들어가요: 가상거래처 1대 / 처음도매 1대');
  });
});

test('place: 직원은 답을 기다리는 묶음이 있으면 매장을 못 바꾸고, 비워도 그 매장 그대로예요(돌아온 번호가 다른 매장으로 들어가지 않게)', async () => {
  let n = 0;
  const route = body => {
    n += 1;
    return n === 1 ? null : n === 2 ? refuse(409, 'batch_blocked', '1대는 넣을 수 없어요', { units: [{ brand: 'apple', number: APPLE1, verdict: 'blocked', message: '창동 재고에 이미 있어요' }] }) : { status: 200, data: okAnswer(body) };
  };
  await withPage(server({ see: byName, lists: STAFF_LISTS, 'POST /intake': route }), async page => {
    const place = () => page.$('#intake-place');
    await page.paste(`거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1} SKT\nUIP17PR-256 실버 ${APPLE2} SKT`);
    await page.click(page.button('매장이 달라요'));
    await page.choose(place(), '2');
    await page.click(page.button('다른 매장으로 감'));
    await page.click(page.go());
    await page.choose(place(), 'today');
    assert.equal(place().value, '2');
    assert.equal(page.status(), '보낸 것의 답을 받은 뒤에 매장을 바꿀 수 있어요');
    await page.click(page.button('비우기'));
    assert.deepEqual([place().value, page.$('#intake-reason').value, place().hiddenUp()], ['2', '다른 매장으로 감', false]);
    await page.click(page.go());
    await page.click(page.button('나머지 1대 넣기'));
    const { body } = page.posts('/intake')[2];
    assert.deepEqual([body.units.map(u => u.number), body.place_id, body.place_reason], [[APPLE2], 2, '다른 매장으로 감']);
    // 다 들어갔으면 다시 오늘 매장이에요. 오늘 매장으로 보낸 것의 답을 기다릴 때도 못 바꿔요
    n = 0;
    await page.paste(`UIP17PR-256 실버 ${APPLE3} SKT`);
    await page.click(page.go());
    await page.click(page.button('매장이 달라요'));
    assert.ok(place().hiddenUp());
    assert.equal(page.status(), '보낸 것의 답을 받은 뒤에 매장을 바꿀 수 있어요');
  }, { session: STAFF });
});

test('send: 여러 번 보내도 답이 없으면 목록으로 돌려놓을 수 있어요. 들어갔던 것이면 다시 볼 때 막혀요', async () => {
  let inStock = false;
  const see = r => (inStock ? { ...byName(r), verdict: 'blocked', message: '창동 재고에 이미 있어요' } : byName(r));
  await withPage(server({ see, 'POST /intake': () => { inStock = true; return refuse(500, 'internal', '서버에서 오류가 났어요'); } }), async page => {
    await page.paste(TWO);
    await page.click(page.go());
    assert.equal(page.button('목록으로 돌려놓기'), undefined, '한 번 만에 돌려놓게 하면 안 돼요');
    await page.click(page.go());
    assert.equal(page.status(), '답을 못 받았어요. [다시 보내기]를 눌러 주세요');
    await page.click(page.button('목록으로 돌려놓기'));
    assert.deepEqual(page.rows().map(r => [r.locked, r.off]), [[false, true]]);
    assert.match(page.rows()[0].note, /창동 재고에 이미 있어요/);
    assert.ok(page.go().disabled);
    // 새로 찍은 것은 그대로 넣을 수 있어요
    inStock = false;
    page.scan(APPLE2);
    await page.settle();
    assert.equal(page.go().textContent, '입고 완료 (1대)');
  });
});

test('send: 출퇴근에 못 물으면(503) 안 들어간 것이라 줄이 풀리고 까닭이 보여요. 나머지는 보내지 않아요', async () => {
  let ok = false;
  await withPage(server({ see: byName, lists: STAFF_LISTS, 'POST /intake': body => (ok ? { status: 200, data: okAnswer(body) } : refuse(503, 'attendance_down', '출퇴근 확인이 안 돼요')) }), async page => {
    await page.paste(TWO);
    await page.paste(TWO2);
    await page.click(page.go());
    assert.equal(page.posts('/intake').length, 1);
    assert.deepEqual(page.rows().map(r => r.locked), [false, false]);
    assert.match(page.text('#intake-result'), /출퇴근 확인이 안 돼요/);
    assert.equal(page.status(), '안 들어간 것이 있어요. 까닭은 아래에 있어요');
    ok = true;
    await page.click(page.go());
    assert.equal(page.posts('/intake').length, 3);
    assert.notEqual(page.posts('/intake')[0].body.batch_id, page.posts('/intake')[1].body.batch_id);
    assert.deepEqual(page.numbers(), []);
  }, { session: STAFF });
});

test('send: 출근 전이면 안 들어가고, 출근을 찍은 뒤 다시 누르면 돼요', async () => {
  let at = false;
  const lists = () => ({ status: 200, data: { ...STAFF_LISTS, work: at ? STAFF_LISTS.work : { working: false, place_id: null, place_name: null, unmapped: false } } });
  await withPage(server({ see: byName, 'GET /intake/lists': lists, 'POST /intake': body => (at ? { status: 200, data: okAnswer(body) } : refuse(409, 'not_working', '출근부터 찍어 주세요')) }), async page => {
    assert.match(page.text('.it-place'), /출근부터 찍어 주세요/);
    await page.paste(TWO);
    at = true;
    // 화면을 연 뒤에 출근을 찍었어요: 화면은 막지 않고 서버에 맡겨요
    await page.click(page.go());
    assert.deepEqual(page.numbers(), []);
    at = false;
    await page.paste(TWO);
    await page.click(page.go());
    assert.match(page.text('#intake-result'), /출근부터 찍어 주세요/);
    assert.equal(page.calls.filter(c => c.path === '/intake/lists').length, 3, '근무 매장을 다시 읽지 않았어요');
  }, { session: STAFF });
});

test('send: 서버가 넣은 매장이 화면의 오늘 매장과 다르면(하루가 지난 화면) 목록을 다시 받아요', async () => {
  let place = '가상1호점';
  const lists = () => ({ status: 200, data: { ...STAFF_LISTS, work: { ...STAFF_LISTS.work, place_name: place } } });
  await withPage(server({ see: byName, 'GET /intake/lists': lists, 'POST /intake': b => ({ status: 200, data: { ...okAnswer(b), place: { place_id: 2, name: place } } }) }), async page => {
    const got = () => page.calls.filter(c => c.path === '/intake/lists').length;
    await page.paste(SHEET);
    await page.choose(page.$('#intake-supplier'), '1');
    await page.click(page.go());
    assert.match(page.text('.it-today'), /가상1호점/);
    place = '가상2호점';
    await page.paste(`UIP17PR-256 실버 ${APPLE3}`);
    await page.click(page.go());
    assert.match(page.text('#intake-result'), /1대 · 가상2호점/);
    assert.equal(got(), 3);
    assert.match(page.text('.it-today'), /가상2호점/);
  }, { session: STAFF });
});

test('send: 찍는 도중에 매장을 고르라는 답이 와도 커서를 안 가져가요', async () => {
  for (const where of ['#intake-note', '#intake-text']) {
    const h1 = hold();
    const put = async () => { await h1.wait; return refuse(409, 'place_unmapped', '매장 짝이 없어요. 매장을 골라 주세요'); };
    await withPage(server({ see: byName, lists: STAFF_LISTS, 'POST /intake': put }), async page => {
      await page.paste(TWO);
      await page.click(page.button('더 적기'));
      await page.click(page.go());
      const el = page.$(where);
      el.focus();
      page.keys(APPLE2.slice(0, 5), 5);
      h1.go();
      await page.settle();
      assert.match(page.text('#intake-result'), /매장 짝이 없어요/);
      assert.equal(page.active(), el, where);
      page.keys(`${APPLE2.slice(5)}\n`, 5);
      await page.settle();
      assert.deepEqual(page.numbers(), [APPLE1, APPLE2], where);
    }, { session: STAFF });
  }
});

test('send: 앞 묶음의 매장이 달랐으면, 뒤 묶음이 안 들어가도 목록을 다시 받아요', async () => {
  let place = '가상1호점';
  const lists = () => ({ status: 200, data: { ...STAFF_LISTS, work: { ...STAFF_LISTS.work, place_name: place } } });
  const put = b => (b.supplier_id === 1 ? { status: 200, data: { ...okAnswer(b), place: { place_id: 2, name: place } } } : refuse(409, 'batch_blocked', '이미 있는 번호가 있어요'));
  await withPage(server({ see: byName, 'GET /intake/lists': lists, 'POST /intake': put }), async page => {
    await page.paste(TWO);
    await page.paste(TWO2);
    place = '가상2호점';
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => c.body.supplier_id), [1, 2]);
    assert.match(page.text('.it-today'), /가상2호점/, '근무 매장을 다시 읽지 않았어요');
  }, { session: STAFF });
});

test('send: 매장 짝이 없다고 하면 매장을 고르는 칸이 열려요', async () => {
  await withPage(server({ see: byName, lists: STAFF_LISTS, 'POST /intake': body => (body.place_id ? { status: 200, data: okAnswer(body) } : refuse(409, 'place_unmapped', '매장 짝이 없어요. 매장을 골라 주세요')) }), async page => {
    await page.paste(TWO);
    await page.click(page.go());
    assert.equal(page.active(), page.$('#intake-place'));
    assert.ok(!page.$('#intake-place').hiddenUp());
    assert.match(page.text('#intake-result'), /매장 짝이 없어요/);
  }, { session: STAFF });
});

/** 처음 묻는 답만 손으로 풀어 줘요. */
const slowRead = (h1, see = byName) => {
  let first = true;
  return async body => { if (first) { first = false; await h1.wait; } return { status: 200, data: { rows: body.rows.map(r => seen(r, see(r))) } }; };
};

test('send: 붙이고 바로 누르면 기억했다가, 번호를 다 본 뒤에 이어서 한 번 넣어요', async () => {
  for (const press of [page => page.click(page.go()), async page => { page.key('Enter', { ctrlKey: true }); page.key('Enter', { ctrlKey: true }); await page.settle(); }]) {
    const h1 = hold();
    await withPage(server({ 'POST /intake/read': slowRead(h1) }), async page => {
      await page.paste(TWO);
      await press(page);
      assert.equal(page.posts('/intake').length, 0);
      assert.equal(page.status(), '번호를 보고 있어요. 다 보면 이어서 넣을게요');
      h1.go();
      await page.settle();
      assert.equal(page.posts('/intake').length, 1);
      assert.deepEqual([page.numbers(), page.status()], [[], '1대를 넣었어요']);
    });
  }
  // 그만두거나 비우면 안 넣어요
  for (const text of ['그만두기', '비우기']) {
    const h1 = hold();
    await withPage(server({ 'POST /intake/read': slowRead(h1) }), async page => {
      await page.paste(TWO);
      await page.click(page.go());
      await page.click(page.button(text));
      h1.go();
      await page.settle();
      assert.equal(page.posts('/intake').length, 0);
      assert.match(page.status(), text === '비우기' ? /^비웠어요$/ : /^안 넣었어요/);
    });
  }
});

test('send: 기다리는 사이 막힌 번호 · 모르는 모델 · 노란 글이 새로 생기면 넣지 않고 말해요. 누를 때 이미 보이던 것은 다시 안 물어요', async () => {
  const see = r => ({
    '1234567': { verdict: 'blocked', message: '창동 재고에 이미 있어요' }, '7654321': { group: 'text:X' }, '0193407': { ...byName(r), message: '예전에 나감: 12/4 판매', verdict: 'out_before' },
  }[r.number] || byName(r));
  for (const [line, text] of [['SM-S942N 블랙 1234567', '못 넣는 번호 1대'], ['퀀텀9 블루 7654321', '모델을 모르는 번호 1대'], ['SM-S942N 블랙 0193407', '다시 볼 번호 1대']]) {
    const h1 = hold();
    await withPage(server({ 'POST /intake/read': slowRead(h1, see) }), async page => {
      await page.paste(`${TWO}\n${line} SKT`);
      await page.click(page.go());
      h1.go();
      await page.settle();
      assert.equal(page.posts('/intake').length, 0, text);
      assert.equal(page.status(), `${text}가 있어서 아직 안 넣었어요. 목록을 보고 다시 눌러 주세요`);
      await page.click(page.go());
      assert.equal(page.posts('/intake').length, 1);
    });
  }
  // 직접 친 번호라는 노란 글은 누를 때 이미 보였어요
  const h1 = hold();
  await withPage(server({ 'POST /intake/read': slowRead(h1), lists: KT_LISTS }), async page => {
    await page.choose(page.$('#intake-supplier'), '1');
    page.box().focus();
    page.typeIn(`UIP17PR-256 실버 ${APPLE1}`);
    await page.settle();
    await page.click(page.go());
    h1.go();
    await page.settle();
    assert.equal(page.posts('/intake').length, 1);
  });
  // 서버가 못 봤으면 이미 있는 번호인지 몰라요
  await withPage(server({ 'POST /intake/read': async () => null }), async page => {
    page.fire(page.box(), 'paste', { clipboardData: { getData: () => TWO, files: [], items: [], types: ['text/plain'] } });
    page.go().click();
    await page.settle();
    assert.equal(page.posts('/intake').length, 0);
    assert.match(page.status(), /다시 볼 번호 1대가 있어서/);
  });
});

test('send: 누른 뒤에 모델을 알고 통신사가 새로 정해지면 넣지 않고 보여 줘요. 거래처의 평소로 채운 것이면 바로 들어가요', async () => {
  const press = async (text, stores, work) => {
    const h1 = hold();
    await withPage(server({ 'POST /intake/read': slowRead(h1, usually), lists: USUAL_LISTS }), async page => {
      await page.paste(text);
      await page.click(page.go());
      assert.deepEqual([page.posts('/intake').length, page.status()], [0, '번호를 보고 있어요. 다 보면 이어서 넣을게요']);
      await work(page, async () => { h1.go(); await page.settle(); });
    }, { stores });
  };
  const sent = page => page.posts('/intake').map(c => c.body.units.map(u => u.carrier).join());
  // 거래처의 평소는 붙일 때 이미 보여요
  await press(`거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1}`, undefined, async (page, answer) => {
    await answer();
    assert.deepEqual([sent(page), page.status()], [['LG U+'], '1대를 넣었어요']);
  });
  // 지난번 것이 보이다가 바뀌었거나, 비어 있다가 채워졌어요
  for (const stores of [gone(), undefined]) {
    await press(`거래처: 시험도매\nUIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2} KT`, stores, async (page, answer) => {
      await answer();
      assert.deepEqual([sent(page), page.rows().map(r => r.carrier)], [[], ['KT', 'KT']]);
      assert.equal(page.status(), '통신사가 새로 정해진 번호 1대가 있어서 아직 안 넣었어요. 목록을 보고 다시 눌러 주세요');
      await page.click(page.go());
      assert.deepEqual(sent(page), ['KT,KT']);
    });
  }
  // 이 거래처에 지난번에 넣은 통신사면 그대로예요. 이 모델의 평소와 다른 것은 보여 주고 물어요
  await press(`거래처: 시험도매\nUIP17PR-256 실버 ${APPLE1}`, lastTime(), async (page, answer) => {
    await answer();
    assert.deepEqual([sent(page), page.rows().map(r => [r.carrier, r.note])], [[], [['SKT', '이 모델은 지금까지 늘 KT였어요']]]);
    assert.equal(page.status(), '다시 볼 번호 1대가 있어서 아직 안 넣었어요. 목록을 보고 다시 눌러 주세요');
  });
  // 모델을 봐도 모르면 그 칸으로 가요. 그사이 찍고 있으면 커서를 안 가져가요
  const unknown = `거래처: 시험도매\nSM-S942N 블랙 1234567`;
  await press(unknown, undefined, async (page, answer) => {
    await answer();
    assert.deepEqual([sent(page), page.status(), page.active() === page.$('#intake-carrier')], [[], '통신사를 골라 주세요', true]);
  });
  await press(unknown, undefined, async (page, answer) => {
    page.keys('GPTE');
    await answer();
    assert.deepEqual([page.status(), page.active() === page.box(), page.box().value], ['통신사를 골라 주세요', true, 'GPTE']);
  });
  // 다른 화면에 가 있으면 거기서 알려요
  await press(unknown, undefined, async (page, answer) => {
    page.host.remove();
    await answer();
    assert.deepEqual([sent(page), page.text('.toast')], [[], '통신사를 골라 주세요']);
  });
});

test('send: 누른 뒤에 목록이나 위 칸을 바꿨으면 이어서 넣지 않고 말해요', async () => {
  const acts = [
    async page => { page.scan(APPLE2); await page.settle(); },
    page => page.write(page.$('#intake-note'), '급한 것'),
    page => page.choose(page.$('#intake-method'), 'quick'),
    page => page.choose(page.rows()[0].tr.querySelector('.it-carrier'), 'KT'),
  ];
  for (const act of acts) {
    const h1 = hold();
    await withPage(server({ 'POST /intake/read': slowRead(h1) }), async page => {
      await page.paste(TWO);
      await page.click(page.go());
      await act(page);
      h1.go();
      await page.settle();
      assert.equal(page.posts('/intake').length, 0, `${act}`);
      assert.match(page.status(), /누른 뒤에 바뀐 것이 있어서 아직 안 넣었어요/);
    });
  }
  // 다른 화면에 가 있어도 이어서 넣고, 멈췄으면 거기서도 알려요
  for (const see of [byName, () => ({ group: 'text:X' })]) {
    const h1 = hold();
    await withPage(server({ 'POST /intake/read': slowRead(h1, see) }), async page => {
      await page.paste(TWO);
      await page.click(page.go());
      page.host.remove();
      h1.go();
      await page.settle();
      assert.equal(page.posts('/intake').length, see === byName ? 1 : 0);
      assert.match(page.text('.toast'), see === byName ? /확인 대기에 들어갔어요/ : /모델을 모르는 번호 1대가 있어서 아직 안 넣었어요/);
    });
  }
});

test('send: 누른 뒤에 지난번 거래처가 [맞아요]라고 답한 것은 바꾼 것이 아니라서, 다 보면 이어서 넣어요', async () => {
  const h1 = hold();
  await withPage(server({ 'POST /intake/read': slowRead(h1) }), async page => {
    await page.paste(`UIP17PR-256 실버 ${APPLE1} SKT`);
    await page.click(page.go());
    await page.click(page.button('맞아요'));
    assert.equal(page.posts('/intake').length, 0);
    h1.go();
    await page.settle();
    assert.deepEqual([page.posts('/intake').map(c => c.body.supplier_id), page.status()], [[2], '1대를 넣었어요']);
  }, { stores: lastTime() });
});

test('send: 비고처럼 적던 칸에서 Ctrl+Enter를 눌러도 커서가 큰 칸으로 와서, 다음에 붙인 것이 그 칸에 안 들어가요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste(TWO);
    await page.click(page.button('더 적기'));
    const note = page.$('#intake-note');
    await page.write(note, '오전');
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    assert.deepEqual([page.posts('/intake')[0].body.note, page.active()], ['오전', page.box()]);
    await page.paste(APPLE2);
    assert.deepEqual(page.numbers(), [APPLE2]);
  });
});

test('send: 서버가 안 받은 칸이 무엇인지 말해요. 거래처 · 매장 · 통신사면 목록을 다시 받아 그 칸으로 가요', async () => {
  const gone = { supplier_id: { suppliers: LISTS.suppliers.slice(1) }, place_id: { places: LISTS.places.slice(1), default_place_id: null }, carrier: { carriers: LISTS.carriers.filter(c => c !== 'SKT') } };
  for (const [field, id, name] of [['supplier_id', 'supplier', '거래처'], ['place_id', 'place', '매장'], ['carrier', 'carrier', '통신사']]) {
    let more = {};
    const no = field === 'carrier' ? refuse(400, 'bad_carrier', '통신사를 골라 주세요', { units: [{ brand: 'apple', number: APPLE1, verdict: 'new', message: '통신사를 골라 주세요' }] }) : refuse(400, 'bad_request', '보낸 내용이 맞지 않아요', { field });
    await withPage(server({ see: byName, 'GET /intake/lists': () => ({ status: 200, data: { ...LISTS, ...more } }), 'POST /intake': () => { more = gone[field]; return no; } }), async page => {
      await page.paste(TWO);
      await page.click(page.go());
      assert.match(page.text('#intake-result'), new RegExp(`안 들어갔어요. 이제 못 쓰는 ${name}예요|안 들어갔어요. 이제 못 쓰는 ${name}이에요`));
      const el = page.$(`#intake-${id}`);
      assert.deepEqual([page.active(), el.value], [el, ''], field);
      assert.equal(page.calls.filter(c => c.path === '/intake/lists').length, 2);
      await page.click(page.go());
      assert.equal(page.posts('/intake').length, 1, '비어 있는데 또 보냈어요');
    });
  }
  // 그 밖의 칸은 어느 번호의 무엇인지 말해요
  for (const [field, text] of [['units[1].model_id', `${APPLE2}의 모델`], ['units[0].cost', `${APPLE1}의 입고가`], ['tracking_no', '운송장 번호'], ['units', ''], ['???', '']]) {
    await withPage(server({ see: byName, 'POST /intake': () => refuse(400, 'bad_request', '보낸 내용이 맞지 않아요', { field }) }), async page => {
      await page.paste(`${TWO}\nUIP17PR-256 실버 ${APPLE2} SKT`);
      await page.click(page.go());
      assert.ok(page.text('#intake-result').includes(`안 들어갔어요. 보낸 내용이 맞지 않아요${text ? `: ${text}` : ''}`), page.text('#intake-result'));
      assert.deepEqual([page.numbers().length, page.active()], [2, page.box()]);
    });
  }
});

test('send: 큰 칸에 안 읽은 글이 있으면 먼저 읽고, 넣지 않아요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste(TWO);
    page.keys(`UIP17PR-256 실버 ${APPLE2} SKT`, 180);
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE1, APPLE2]);
    assert.equal(page.posts('/intake').length, 0, '눈으로 못 본 번호까지 넣었어요');
    assert.match(page.status(), /남은 글을 먼저 읽었어요/);
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    assert.equal(page.posts('/intake')[0].body.units.length, 2);
  });
});

test('send: 친 모델 이름을 찾는 동안에는 넣지 않고 알려요(그 뒤에 찍은 번호가 아직 목록에 없어요)', async () => {
  const h1 = hold();
  await withPage(server({ see: byName, 'GET /intake/models': async (b, p) => { await h1.wait; return finder(b, p); } }), async page => {
    await page.paste(TWO);
    page.typeIn('17 프로 256 오렌지');
    page.scan(APPLE2);
    await page.settle();
    await page.click(page.go());
    assert.deepEqual([page.posts('/intake').length, page.status()], [0, '앞에 친 글을 읽고 있어요. 다 읽은 뒤에 다시 눌러 주세요']);
    h1.go();
    await page.settle();
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => c.body.units.map(u => [u.number, u.model_id])), [[[APPLE1, M.silver.model_id], [APPLE2, M.orange.model_id]]]);
  });
});

test('send: 다음부터도 고른 것은 rebind와 picked로, 새 모델은 그대로 가요', async () => {
  const see = r => (r.brand === 'apple' ? { model: M.silver, how: 'text', group: 'text:A' } : { group: 'text:B' });
  await withPage(server({ see, 'GET /intake/models': finder }), async page => {
    await page.paste(TWO);
    await page.paste('거래처: 가상거래처\n퀀텀9 블루 1234567 KT');
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    await page.click(page.$('.it-pick').querySelectorAll('.it-opt')[1]);
    await page.click(page.button('다음부터도'));
    await page.click(page.button('새 모델 만들기'));
    const inputs = page.$('.it-new').querySelectorAll('input');
    await page.write(inputs[0], '퀀텀9');
    await page.write(inputs[3], '블루');
    await page.click(page.button('이 모델로'));
    await page.click(page.go());
    const { body } = page.posts('/intake')[0];
    assert.deepEqual(body.rebind, ['text:A']);
    assert.deepEqual(body.units.map(u => [u.model_id, u.picked, u.new_model]), [[8, true, null], [null, true, { model_name: '퀀텀9', pet_name: null, capacity: null, colour: '블루', kind: '휴대폰' }]]);
  });
});

test('send: 로그인이 끝났으면(401) 로그인 화면으로 가고, 안 넣은 목록은 잃지 않아요', async () => {
  let ended = 0;
  await withPage(server({ see: byName, 'POST /intake': () => refuse(401, 'unauthorized', '로그인이 끝났어요') }), async page => {
    globalThis.window.addEventListener('gp-logout', () => { ended += 1; });
    await page.paste(TWO);
    await page.click(page.go());
    assert.equal(ended, 1);
    assert.deepEqual(page.rows().map(r => [r.number, r.locked]), [[APPLE1, false]]);
  });
});

test('send: 다른 화면에 가 있는 동안 끝나도 결과가 남아 있어요', async () => {
  const h1 = hold();
  await withPage(server({ see: byName, 'POST /intake': async body => { await h1.wait; return { status: 200, data: okAnswer(body) }; } }), async page => {
    await page.paste(TWO);
    await page.click(page.go());
    page.body.replaceChildren(new FakeNode('div'));
    h1.go();
    await page.settle();
    assert.match(page.body.textContent, /가상거래처 1대 · 가상1호점 — 확인 대기에 들어갔어요/, '다른 화면에서 알려 주지 않았어요');
    await page.open();
    assert.deepEqual(page.numbers(), []);
    assert.match(page.text('#intake-result'), /확인 대기에 들어갔어요/);
    assert.ok(page.go().disabled);
  });
});

// ───────── 이미 확인 대기에 있는 폰에 넣기(3-11) ─────────

const LACKS = ['model', 'carrier', 'cost'];
/**
 * 매장이 폰 앱으로 먼저 올려 확인 대기에 있는 폰들의 가짜 서버. left: 번호 → 비어 있는 칸들. 진짜 서버처럼 빈 칸만 채우고, 보낸 것이 벌써 그대로 있으면
 * same이에요. at: 번호 → where에 얹을 칸, more: 다른 답들.
 */
function waiting(left, { at = () => ({}), see = byName, ...more } = {}) {
  const ids = Object.keys(left);
  const had = {};
  const id = number => (ids.includes(number) ? ids.indexOf(number) + 11 : ids.push(number) + 10);
  const where = number => ({ state: 'pending', place_name: '다산', in_date: '2026-12-05', unit_id: id(number), batch_id: 'b1', supplier_id: 2, left: [...left[number]], warn: null, ...at(number) });
  const fill = body => {
    const out = { filled: [], kept: [], same: [], clash: [], batches: [] };
    for (const row of body.rows) {
      const { unit_id, number } = row;
      assert.equal(id(number), unit_id);
      const cells = Object.fromEntries([['model', row.model_id || row.new_model], ['carrier', row.carrier], ['cost', row.cost]].filter(([, v]) => v));
      const now = Object.keys(cells).filter(k => left[number].includes(k));
      if (now.length) {
        had[number] = { ...had[number], ...cells };
        left[number] = left[number].filter(k => !now.includes(k));
        out.filled.push({ unit_id, model: now.includes('model'), carrier: now.includes('carrier'), cost: now.includes('cost') });
        if (!out.batches.includes(where(number).batch_id)) out.batches.push(where(number).batch_id);
      } else {
        out.kept.push(unit_id);
        if (Object.entries(cells).every(([k, v]) => had[number] && had[number][k] === v)) out.same.push(unit_id);
      }
    }
    return { status: 200, data: out };
  };
  return { had, fill, route: server({
    see: r => ({ ...see(r), ...(left[r.number] ? { verdict: 'blocked', message: '다산 확인 대기에 이미 있어요(12/5 입고)', where: where(r.number) } : {}) }),
    'POST /intake/fill': fill, ...more,
  }) };
}
const COSTS = (...numbers) => ['모델명\t일련번호\t통신사\t입고가', ...numbers.map(x => `UIP17PR-256 실버\t${x}\tKT\t950,000`)].join('\n');
const FOUR = [APPLE1, APPLE2, APPLE3, 'GPTEST0003'];
const four = () => Object.fromEntries(FOUR.map(x => [x, [...LACKS]]));
const fillBox = page => page.$('#intake-fill');
const fillGo = page => fillBox(page).querySelector('#intake-fill-go');
const fills = page => page.posts('/intake/fill');

test('fill: 매장이 먼저 올린 폰에 거래처 글을 붙이면 상자 하나가 물어요. 누르면 모델 · 통신사 · 입고가가 한 번에 들어가고, 묶음으로 갈 수 있어요', async () => {
  const at = waiting(four());
  await withPage(at.route, async page => {
    assert.ok(fillBox(page).hidden);
    await page.paste(COSTS(...FOUR));
    assert.equal(fillBox(page).querySelector('p').textContent, '이미 확인 대기에 있는 폰 4대예요(다산). 글에 적힌 모델 이름 4 · 통신사 4 · 입고가 4를 그 폰에 넣을까요?');
    assert.equal(fillGo(page).textContent, '확인 대기 4대에 넣기');
    assert.deepEqual(fillBox(page).querySelectorAll('a').map(a => [a.textContent, a.attrs.href]), [['묶음 보기', '#batch/b1']]);
    assert.equal(page.status(), '4대를 읽었어요 · 4대는 이미 확인 대기에 있어요', '넣을 수 있는데 못 넣는다고 했어요');
    assert.deepEqual(page.rows().map(r => [r.off, r.note]), Array(4).fill([false, '다산 확인 대기에 이미 있어요(12/5 입고)넣을 것: 모델 이름 · 통신사 KT · 입고가 950,000원묶음 보기']));
    assert.ok(page.go().disabled);
    assert.equal(fills(page).length, 0, '누르지도 않았는데 넣었어요');
    await page.click(fillGo(page));
    assert.deepEqual(fills(page).map(c => c.body), [{ rows: FOUR.map((number, i) => ({ unit_id: 11 + i, number, model_id: 7, name: 'UIP17PR-256 실버', carrier: 'KT', cost: 950000 })) }]);
    assert.deepEqual([page.numbers(), fillBox(page).hidden, page.status(), page.titles], [[], true, '4대에 넣었어요', 1]);
    assert.equal(page.active(), page.box());
    await page.click(page.button('묶음 보기'));
    assert.deepEqual(page.went, ['#batch/b1']);
    assert.equal(page.posts('/intake').length, 0);
  });
});

test('fill: 새 폰과 섞여 있으면 확인 대기의 폰은 상자로, 새 폰은 [입고 완료]로 넣어요. 어느 것을 먼저 눌러도 나머지가 안 없어져요', async () => {
  const NEW = ['GPTEST0008', 'GPTEST0009'];
  for (const first of ['fill', 'go']) {
    const at = waiting(four());
    await withPage(at.route, async page => {
      await page.choose(page.$('#intake-supplier'), '1');
      await page.paste(COSTS(...FOUR, ...NEW));
      assert.deepEqual([page.go().textContent, fillGo(page).textContent], ['입고 완료 (2대)', '확인 대기 4대에 넣기']);
      const steps = [() => page.click(fillGo(page)), () => page.click(page.go())];
      await steps[first === 'fill' ? 0 : 1]();
      assert.deepEqual(page.numbers(), first === 'fill' ? NEW : FOUR);
      assert.equal(fillBox(page).hidden, first === 'fill');
      await steps[first === 'fill' ? 1 : 0]();
      assert.deepEqual([page.numbers(), Object.keys(at.had)], [[], FOUR]);
      assert.deepEqual(page.posts('/intake').map(c => c.body.units.map(u => [u.number, u.carrier, u.cost])), [NEW.map(x => [x, 'KT', 950000])]);
      assert.doesNotMatch(page.text('#intake-result'), /뺀 번호/);
    });
  }
});

test('fill: 취소 · 반품 이야기가 있는 폰은 그 폰에 넣기 전에도 한 번 물어요. 그 답은 [입고 완료]의 답이 아니에요', async () => {
  const line = (number, more = '') => `UIP17PR-256 실버 ${number} KT 입고가 95만${more}`;
  const TALK = [line(APPLE1), line(APPLE2, ' 취소'), line('GPTEST0009', ' 취소')].join('\n');
  const ASK = '아직 안 넣었어요. 취소 · 반품 같은 말이 있는 폰이 1대 있어요. 같이 넣을까요?';
  const sent = page => fills(page).map(c => c.body.rows.map(r => r.number));
  const each = async work => {
    const at = waiting({ [APPLE1]: [...LACKS], [APPLE2]: [...LACKS] });
    await withPage(at.route, async page => {
      await page.choose(page.$('#intake-supplier'), '2');
      await page.paste(TALK);
      await page.click(fillGo(page));
      assert.deepEqual([page.status(), sent(page), flashed(page)], [ASK, [], [APPLE2]]);
      await work(page);
    });
  };
  await each(async page => {
    await page.click(page.button('빼고 넣기'));
    assert.deepEqual([sent(page), page.numbers(), page.status()], [[[APPLE1]], ['GPTEST0009'], '1대에 넣었어요 · 1대는 뺐어요']);
    // 뺀 폰은 확인 대기에 그대로 있어요. 되돌리면 넣은 것은 안 돌아오고 뺀 것만 돌아와요
    await page.click(page.button('되돌리기'));
    assert.deepEqual(page.numbers().sort(), [APPLE2, 'GPTEST0009'].sort());
  });
  for (const answer of [page => page.button('같이 넣기'), fillGo]) {
    await each(async page => {
      await page.click(answer(page));
      assert.deepEqual([sent(page), page.numbers(), page.status()], [[[APPLE1, APPLE2]], ['GPTEST0009'], '2대에 넣었어요']);
      // 새 폰의 것은 아직 안 물었어요
      await page.click(page.go());
      assert.deepEqual([page.status(), page.posts('/intake').length], [ASK, 0]);
    });
  }
  // 떠 있는 물음이 그 폰들의 것이라, 바로 누른 [입고 완료]는 새 폰을 따로 물어요
  await each(async page => {
    await page.click(page.go());
    assert.deepEqual([page.status(), page.posts('/intake').length, flashed(page).includes('GPTEST0009')], [ASK, 0, true]);
  });
});

test('fill: 물을 폰뿐이면 [빼고 넣기]는 빼기만 하고 되돌릴 수 있어요', async () => {
  const at = waiting({ [APPLE1]: [...LACKS] });
  await withPage(at.route, async page => {
    await page.paste(`UIP17PR-256 실버 ${APPLE1} KT 입고가 95만 취소`);
    await page.click(fillGo(page));
    await page.click(page.button('빼고 넣기'));
    assert.deepEqual([fills(page), page.numbers(), page.status()], [[], [], '1대를 뺐어요. 이제 넣을 폰이 없어요']);
    await page.click(page.button('되돌리기'));
    assert.deepEqual(page.numbers(), [APPLE1]);
  });
});

test('fill: 모델을 못 정한 확인 대기의 폰이 남아도 새 폰을 넣었으면 이번 것은 끝났어요: 매장은 처음으로 돌아가고 다음 글은 지난번 거래처가 맞는지 물어요', async () => {
  const at = waiting({ [APPLE1]: [...LACKS] });
  await withPage(at.route, async page => {
    await page.paste(`거래처: 가상거래처\n아이폰 17 ${APPLE1}\nUIP17PR-256 실버 GPTEST0008 KT`);
    await page.choose(page.$('#intake-place'), '2');
    await page.click(page.go());
    assert.deepEqual([page.numbers(), page.$('#intake-place').value], [[APPLE1], '1']);
    await page.paste('UIP17PR-256 실버 GPTEST0009 KT');
    assert.equal(guessLine(page), '지난번 거래처예요. 맞나요? 맞아요');
  });
});

test('fill: 재고에 이미 있는 폰이 한 대 섞여 있어도, 확인 대기에 넣고 나면 위에서 고른 통신사와 매장이 다음 거래처의 폰에 안 남아요', async () => {
  const at = waiting({ [APPLE1]: [...LACKS], [APPLE2]: [...LACKS] }, { see: r => ({ ...byName(r), ...(r.number === APPLE3 ? { verdict: 'blocked', message: '본점 재고에 이미 있어요', where: { state: 'stock', place_name: '본점', in_date: '2026-12-01' } } : {}) }) });
  await withPage(at.route, async page => {
    await page.paste(`거래처: 가상거래처\n${[APPLE1, APPLE2, APPLE3].map(x => `UIP17PR-256 실버 ${x}`).join('\n')}`);
    await page.choose(page.$('#intake-carrier'), 'KT');
    await page.choose(page.$('#intake-place'), '2');
    await page.click(fillGo(page));
    assert.deepEqual([fills(page)[0].body.rows.map(r => [r.number, r.carrier]), page.numbers(), page.$('#intake-place').value], [[[APPLE1, 'KT'], [APPLE2, 'KT']], [APPLE3], '1']);
    await page.paste('거래처: 시험도매\nUIP17PR-256 실버 GPTEST0008\nUIP17PR-256 실버 GPTEST0009');
    assert.deepEqual([page.$('#intake-carrier').value, page.$('#intake-place').value], ['', '1']);
    // 통신사를 물어요: 앞 거래처의 KT로 말없이 들어가지 않아요
    await page.click(page.go());
    assert.equal(page.posts('/intake').length, 0);
    await page.choose(page.$('#intake-carrier'), 'SKT');
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(({ body }) => [body.supplier_id, body.place_id, body.units.map(u => [u.number, u.carrier])]), [[2, 1, [['GPTEST0008', 'SKT'], ['GPTEST0009', 'SKT']]]]);
  });
});

test('fill: 그 폰에 적힌 입고가나 그 묶음의 거래처가 글과 다르면 이미 다 들어 있다고 하지 않아요', async () => {
  const OF = { [APPLE1]: { carrier: 'KT', cost: 950000 }, [APPLE2]: { carrier: 'KT', cost: 1170000 } };
  const at = waiting({ [APPLE1]: [], [APPLE2]: [] }, { at: number => OF[number] });
  await withPage(at.route, async page => {
    await page.paste(COSTS(APPLE1, APPLE2));
    assert.equal(page.status(), `2대를 읽었어요 · ${APPLE1}은(는) 모델 · 통신사 · 입고가가 이미 다 들어 있어요. [묶음 보기]에서 [확인]해 주세요 · ${APPLE2}은(는) 못 넣어요: 그 폰의 입고가는 1,170,000원이에요. 글(950,000원)과 다르니 묶음에서 봐 주세요`);
    await page.click(page.button('비우기'));
    await page.paste(`거래처: 가상거래처\n${COSTS(APPLE1)}`);
    assert.equal(page.status(), `1대를 읽었어요 · ${APPLE1}은(는) 못 넣어요: 그 묶음의 거래처는 시험도매예요. 여기 적힌 거래처(가상거래처)와 다르니 묶음에서 봐 주세요`);
  });
});

test('fill: 답이 안 오면 줄은 그대로이고 다시 누를 수 있어요. 벌써 들어가 있었으면 바뀌었다고 하지 않고 넣었다고 해요', async () => {
  const lost = new Set(['before', 'after']);
  const at = waiting(four(), { 'POST /intake/fill': body => {
    // 못 받은 요청 하나, 넣었는데 답만 못 받은 것 하나
    if (lost.delete('before')) return null;
    const got = at.fill(body);
    return lost.delete('after') ? { status: 502, broken: true } : got;
  } });
  await withPage(at.route, async page => {
    await page.paste(COSTS(...FOUR));
    for (let i = 0; i < 2; i += 1) {
      await page.click(fillGo(page));
      assert.equal(page.status(), '답을 못 받았어요. 다시 눌러 주세요. 들어갔더라도 두 번 들어가지 않아요');
      assert.deepEqual([page.numbers(), fillGo(page).textContent, fillGo(page).disabled], [FOUR, '확인 대기 4대에 넣기', false]);
    }
    await page.click(fillGo(page));
    assert.deepEqual([page.numbers(), page.status()], [[], '4대에 넣었어요']);
  });
});

test('fill: 그사이 바뀐 폰은 안 넣고 몇 대인지 말하고 다시 봐요. 일부만 비어 있던 폰도 말해요', async () => {
  const left = four();
  const at = waiting(left);
  await withPage(at.route, async page => {
    await page.paste(COSTS(...FOUR));
    // 다른 분이 하나는 다 채웠고 하나는 입고가만 넣었어요
    left[APPLE1] = [];
    left[APPLE2] = ['model', 'carrier'];
    await page.click(fillGo(page));
    assert.equal(page.status(), '3대에 넣었어요. 1대는 그사이 바뀌어서 안 넣었어요. 1대는 그사이 적힌 칸이 있어서 그 칸은 그대로 뒀어요');
    assert.deepEqual([page.numbers(), fillBox(page).hidden, page.rows()[0].off], [[APPLE1], true, true]);
    assert.equal(page.posts('/intake/read').length, 2, '바뀐 폰을 다시 안 봤어요');
    assert.ok(page.button('묶음 보기'));
  });
});

test('fill: 넣은 뒤에도 방금 넣은 번호만 [일련번호 복사]로 한 번에 복사해요. 앞의 [입고 완료] 결과 줄은 비워서 앞 묶음의 번호를 복사하지 않게 해요', async () => {
  const copies = page => page.$$('button').filter(b => b.textContent === '일련번호 복사' && !b.closest('[hidden]'));
  await withClipboard(async got => {
    const left = { [APPLE1]: [...LACKS], '0001234': [...LACKS], [APPLE3]: [...LACKS] };
    await withPage(waiting(left).route, async page => {
      await page.choose(page.$('#intake-supplier'), '1');
      await page.paste(`UIP17PR-256 실버 ${APPLE2} KT`);
      await page.click(page.go());
      assert.equal(copies(page).length, 1);
      await page.paste(`모델명\t일련번호\t통신사\t입고가\nUIP17PR-256 실버\t${APPLE3}\tKT\t950,000\nSM-S942N 블랙\t0001234\tKT\t950,000\nUIP17PR-256 실버\t${APPLE1}\tKT\t950,000`);
      // 한 대는 그사이 다 채워졌어요
      left[APPLE1] = [];
      await page.click(fillGo(page));
      assert.match(page.status(), /^2대에 넣었어요\. 1대는 그사이 바뀌어서 안 넣었어요/);
      assert.deepEqual([page.numbers(), page.$('#intake-result').hidden, copies(page).length], [[APPLE1], true, 1], '앞의 결과 줄이 남아서 앞 묶음의 번호를 복사할 수 있어요');
      await page.click(copies(page)[0]);
      assert.deepEqual(got, [`${APPLE3}\n0001234`]);
      assert.ok(page.$$('.toast').some(t => t.textContent.startsWith('일련번호 2개를 복사했어요. 0으로 시작하는 번호가 있어요')));
      assert.equal(page.active(), page.box());
      // 눌러도 말과 [묶음 보기]는 그대로 있어서 또 복사할 수 있어요
      assert.ok(page.button('묶음 보기') && copies(page).length === 1);
    });
  });
  // 한 대도 안 들어갔으면 복사할 것이 없고, 앞의 결과 줄도 그대로예요
  const left = { [APPLE1]: [...LACKS] };
  await withPage(waiting(left).route, async page => {
    await page.choose(page.$('#intake-supplier'), '1');
    await page.paste(COSTS(APPLE1, APPLE2));
    await page.click(page.go());
    left[APPLE1] = [];
    await page.click(fillGo(page));
    assert.match(page.status(), /^1대는 그사이 바뀌어서 안 넣었어요/);
    assert.deepEqual([copies(page).length, page.$('#intake-result').hidden], [1, false]);
  });
});

test('fill: [더 적기]에 손으로 적은 비고 · 운송장 번호는 안 넣었다고 말하고, 아래 [확인해 주세요]에 적은 값이 남아서 그 묶음으로 갈 수 있어요', async () => {
  const stock = r => ({ ...byName(r), ...(r.number === APPLE3 ? { verdict: 'blocked', message: '본점 재고에 이미 있어요', where: { state: 'stock', place_name: '본점', in_date: '2026-12-01' } } : {}) });
  // 재고의 폰이 남은 목록 · 다 넣어서 빈 목록
  for (const more of [[APPLE3], []]) {
    await withPage(waiting({ [APPLE1]: [...LACKS], [APPLE2]: [...LACKS] }, { see: stock }).route, async page => {
      await page.paste(COSTS(APPLE1, APPLE2, ...more));
      await page.click(page.button('더 적기'));
      await page.write(page.$('#intake-note'), '박스 눌림 확인');
      await page.write(page.$('#intake-tracking'), '5556667778');
      await page.click(fillGo(page));
      assert.equal(page.status(), '2대에 넣었어요. 위에 적은 비고 · 운송장 번호는 안 넣었어요. 묶음에서 적어 주세요');
      assert.deepEqual([page.numbers(), page.$('#intake-note').value, page.$('#intake-tracking').value], [more, '', '']);
      assert.match(page.text('#intake-bad'), /위에 적은 비고\(박스 눌림 확인\) · 운송장 번호\(5556667778\)는 안 넣었어요\. 묶음에서 적어 주세요 묶음 보기/);
      assert.equal(page.$('#intake-bad').querySelector('a').attrs.href, '#batch/b1');
      // 다음 것을 넣어도 남아 있어요
      await page.choose(page.$('#intake-supplier'), '1');
      await page.paste(COSTS('GPTEST0009'));
      await page.click(page.go());
      assert.deepEqual(page.posts('/intake').map(c => [c.body.note, c.body.tracking_no]), [[null, null]]);
      assert.match(page.text('#intake-bad'), /박스 눌림 확인/);
    });
  }
  // 넣을 새 폰이 남았으면 그 폰과 같이 갈 것이라 칸에 그대로예요
  await withPage(waiting({ [APPLE1]: [...LACKS] }).route, async page => {
    await page.choose(page.$('#intake-supplier'), '2');
    await page.paste(COSTS(APPLE1, APPLE2));
    await page.click(page.button('더 적기'));
    await page.write(page.$('#intake-note'), '박스 눌림 확인');
    await page.click(fillGo(page));
    assert.deepEqual([page.status(), page.$('#intake-note').value, page.$('#intake-bad').hidden], ['1대에 넣었어요', '박스 눌림 확인', true]);
    await page.click(page.go());
    assert.equal(page.posts('/intake')[0].body.note, '박스 눌림 확인');
  });
});

test('fill: 답을 기다리는 사이 다음 거래처의 글을 붙여도, 앞에서 고른 통신사 · 매장으로 말없이 안 들어가요. [입고 완료]도 같아요', async () => {
  for (const what of ['fill', 'go']) {
    const late = hold();
    const at = waiting(what === 'fill' ? { [APPLE1]: [...LACKS], [APPLE2]: [...LACKS] } : {});
    let n = 0;
    const slow = async (method, path, body, call) => {
      if (method === 'POST' && ['/intake/fill', '/intake'].includes(path)) { n += 1; if (n === 1) await late.wait; }
      return at.route(method, path, body, call);
    };
    await withPage(slow, async page => {
      await page.paste(`거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}`);
      await page.choose(page.$('#intake-carrier'), 'KT');
      await page.choose(page.$('#intake-place'), '2');
      await page.click(what === 'fill' ? fillGo(page) : page.go());
      await page.paste('거래처: 새별상사\nUIP17PR-256 실버 GPTEST0093\nUIP17PR-256 실버 GPTEST0094');
      late.go();
      await page.settle();
      assert.deepEqual([page.numbers(), page.$('#intake-carrier').value, page.$('#intake-place').value], [['GPTEST0093', 'GPTEST0094'], '', '1'], what);
      const sent = page.posts('/intake').length;
      await page.click(page.go());
      assert.equal(page.posts('/intake').length, sent, `${what}: 통신사를 안 묻고 넣었어요`);
      await page.choose(page.$('#intake-carrier'), 'SKT');
      await page.click(page.go());
      assert.deepEqual(page.posts('/intake').slice(sent).map(({ body }) => [body.supplier_name, body.place_id, body.units.map(u => [u.number, u.carrier])]), [['새별상사', 1, [['GPTEST0093', 'SKT'], ['GPTEST0094', 'SKT']]]], what);
    });
  }
});

test('fill: 확인 대기에 넣는 동안에는 [입고 완료]를 안 받아요: 앞에서 고른 매장과 적은 비고가 다음 거래처의 폰에 말없이 안 들어가요', async () => {
  const WAIT = '확인 대기에 있는 폰에 넣고 있어요. 다 넣은 뒤에 눌러 주세요';
  const sent = page => page.posts('/intake').map(({ body }) => [body.supplier_id, body.place_id, body.note ?? null, body.units.map(u => [u.number, u.carrier])]);
  // wish: 번호를 보는 중에 [입고 완료]를 먼저 눌러서, 다 보면 이어서 넣기로 한 것이에요. there: 다 보니 그 번호도 확인 대기에 있던 폰이에요
  for (const [wish, there] of [[false], [true], [true, true]]) {
    const [late, slow] = [hold(), hold()];
    let reads = 0;
    const at = waiting({ [APPLE1]: [...LACKS], [APPLE2]: [...LACKS], ...(there ? { GPTEST0093: [...LACKS] } : {}) }, { 'POST /intake/fill': async body => { await late.wait; return at.fill(body); } });
    const route = async (method, path, body, call) => {
      if (path === '/intake/read') { reads += 1; if (wish && reads === 2) await slow.wait; }
      return at.route(method, path, body, call);
    };
    await withPage(route, async page => {
      await page.paste(`거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}`);
      await page.choose(page.$('#intake-carrier'), 'KT');
      await page.choose(page.$('#intake-place'), '2');
      await page.click(page.button('더 적기'));
      await page.write(page.$('#intake-note'), '박스 눌림 확인');
      if (!wish) await page.click(fillGo(page));
      await page.paste('거래처: 시험도매\nUIP17PR-256 실버 GPTEST0093 SKT');
      await page.click(page.go());
      if (wish) assert.equal(page.status(), '번호를 보고 있어요. 다 보면 이어서 넣을게요');
      if (wish) await page.click(fillGo(page));
      slow.go();
      await page.settle();
      if (!wish) assert.equal(page.status(), WAIT);
      assert.deepEqual([fills(page).length, sent(page)], [1, []], '확인 대기에 다 넣기 전에 다음 것을 넣었어요');
      late.go();
      await page.settle();
      if (there) { assert.deepEqual([page.status().includes('새 폰은'), page.numbers()], [false, ['GPTEST0093']], page.status()); return; }
      // 확인 대기에 넣기 전부터 있던 폰이면(wish) 이번 것이라 위 칸의 것으로 들어가요. 넣는 사이에 붙였으면 다음 것이에요
      assert.match(page.status(), wish ? /^2대에 넣었어요\..* 새 폰은 아직 안 넣었어요\. 목록을 보고 \[입고 완료\]를 다시 눌러 주세요$/ : /^2대에 넣었어요\..* 위에 적은 비고는 안 넣었어요\. 묶음에서 적어 주세요$/);
      assert.deepEqual([page.numbers(), sent(page), page.$('#intake-place').value], [['GPTEST0093'], [], wish ? '2' : '1']);
      await page.click(page.go());
      assert.deepEqual(sent(page), [wish ? [2, 2, '박스 눌림 확인', [['GPTEST0093', 'SKT']]] : [2, 1, null, [['GPTEST0093', 'SKT']]]]);
    });
  }
});

test('fill: 자릿수가 달라 못 읽은 줄을 넣은 뒤에 고쳐도, 앞에서 고른 통신사 · 매장으로 들어가요. 위 칸은 다음 것을 받게 비어 있어요', async () => {
  await withPage(waiting({ [APPLE1]: [...LACKS], [APPLE2]: [...LACKS] }).route, async page => {
    await page.paste(`거래처: 시험도매\nUIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}\nUIP17PR-256 실버 GPTEST091`);
    await page.choose(page.$('#intake-carrier'), 'KT');
    await page.choose(page.$('#intake-place'), '2');
    await page.click(fillGo(page));
    assert.deepEqual([page.numbers(), page.$('#intake-place').value], [[], '1']);
    await page.click(page.button('고치기'));
    page.typeIn('2');
    await page.settle();
    assert.deepEqual([page.numbers(), page.rows()[0].carrier], [['GPTEST0912'], 'KT']);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(({ body }) => [body.supplier_id, body.place_id, body.units.map(u => [u.number, u.carrier])]), [[2, 2, [['GPTEST0912', 'KT']]]]);
  });
});

test('fill: 넣는 동안 고친 글을 붙이면 새 값은 안 들어갔다고 말하고, 어느 폰의 무엇인지 아래에 남아요. [입고 완료]도 같아요', async () => {
  for (const what of ['fill', 'go']) {
    const late = hold();
    const at = waiting(what === 'fill' ? { [APPLE1]: [...LACKS], [APPLE2]: [...LACKS] } : {}, { at: () => ({ supplier_id: 1 }) });
    const slow = async (method, path, body, call) => {
      if (method === 'POST' && ['/intake/fill', '/intake'].includes(path)) await late.wait;
      return at.route(method, path, body, call);
    };
    await withPage(slow, async page => {
      const text = colour => `거래처: 가상거래처\nUIP17PR-256 ${colour} ${APPLE1} KT\nUIP17PR-256 실버 ${APPLE2} KT`;
      await page.paste(text('실버'));
      await page.click(what === 'fill' ? fillGo(page) : page.go());
      await page.paste(text('코스믹 오렌지'));
      // 넣는 중인 폰은 못 바꿔요
      const take = page.button('새 값으로 바꾸기');
      if (take) { await page.click(take); assert.equal(page.status(), '넣는 중인 폰은 못 바꿔요. 다 넣으면 무엇이 다른지 아래에 적어 둘게요'); }
      late.go();
      await page.settle();
      assert.deepEqual([page.numbers(), page.rows().length], [[], 0]);
      assert.match(page.status(), what === 'fill' ? /1대는 묶음에서 더 볼 것이 있어요/ : /^2대를 넣었어요\. 넣는 사이에 붙인 글의 값은 안 들어갔어요/);
      assert.match(page.text('#intake-bad'), new RegExp(`모델\\(새로 붙인 글은 UIP17PR-256 코스믹 오렌지\\): ${APPLE1} 묶음 보기`));
      assert.ok(!page.button('새 값으로 바꾸기'));
    });
  }
});

test('fill: 넣은 뒤에도 앞 [입고 완료]의 뺀 번호와 그 까닭은 남아요. 치우는 것은 [일련번호 복사]가 있는 줄뿐이에요', async () => {
  const see = r => ({ ...byName(r), ...(r.number === APPLE2 ? { verdict: 'blocked', message: '본점 재고에 이미 있어요', where: { state: 'stock', place_name: '본점', in_date: '2026-12-01' } } : {}) });
  await withPage(waiting({ [APPLE1]: [...LACKS] }, { see }).route, async page => {
    await page.choose(page.$('#intake-supplier'), '1');
    await page.paste(COSTS(APPLE1, APPLE2, APPLE3));
    await page.click(page.go());
    assert.match(page.text('#intake-result'), new RegExp(`일련번호 복사.*뺀 번호 1대: ${APPLE2} — 본점 재고에 이미 있어요`, 's'));
    await page.click(fillGo(page));
    assert.match(page.status(), /^1대에 넣었어요/);
    assert.deepEqual([page.$('#intake-result').hidden, page.text('#intake-result').trim()], [false, `뺀 번호 1대: ${APPLE2} — 본점 재고에 이미 있어요`]);
  });
});

test('fill: 앞의 [입고 완료]에 다시 보낼 것이 남았으면, 확인 대기에 넣은 뒤에도 그 결과 줄은 안 치워요', async () => {
  const units = [{ brand: 'apple', number: APPLE2, verdict: 'blocked', message: '창동 재고에 이미 있어요' }];
  for (const [answer, told] of [[() => refuse(409, 'batch_blocked', '1대는 넣을 수 없어요', { units }), /안 들어갔어요/], [() => null, /답을 못 받았어요/]]) {
    await withPage(waiting({ [APPLE1]: [...LACKS] }, { 'POST /intake': answer }).route, async page => {
      await page.choose(page.$('#intake-supplier'), '1');
      await page.paste(COSTS(APPLE1, APPLE2, APPLE3));
      await page.click(page.go());
      assert.match(page.text('#intake-result'), told);
      await page.click(fillGo(page));
      assert.match(page.status(), /1대에 넣었어요/);
      assert.match(page.text('#intake-result'), told, '다시 보낼 것이 있다는 말이 없어졌어요');
    });
  }
  // 두 묶음 가운데 하나만 들어가고 하나는 답을 못 받았어요: 들어간 묶음의 줄도 다시 보낼 때까지 그대로예요
  const one = body => (body.supplier_id === 1 ? { status: 200, data: okAnswer(body) } : null);
  await withPage(waiting({ [APPLE1]: [...LACKS] }, { 'POST /intake': one }).route, async page => {
    await page.paste(`거래처: 가상거래처\n${COSTS(APPLE1, APPLE2)}`);
    await page.paste(`거래처: 시험도매\n${COSTS(APPLE3)}`);
    await page.click(page.go());
    const result = page.text('#intake-result');
    assert.match(result, /1대를? .*일련번호 복사.*답을 못 받았어요/s);
    await page.click(fillGo(page));
    assert.match(page.status(), /1대에 넣었어요/);
    assert.equal(page.text('#intake-result'), result);
  });
});

test('fill: 넣은 뒤 복사가 막힌 브라우저면 누른 단추 바로 아래에 골라서 복사할 글을 보여 줘요', async () => {
  for (const more of [[], [APPLE3]]) {
    await withClipboard(() => withPage(waiting({ [APPLE1]: [...LACKS], [APPLE2]: [...LACKS] }).route, async page => {
      await page.paste(COSTS(APPLE1, APPLE2, ...more));
      await page.click(fillGo(page));
      await page.click(page.button('일련번호 복사'));
      const area = page.$$('textarea').filter(t => t.attrs.id !== 'intake-text');
      assert.deepEqual([area.map(t => t.value), Boolean(area[0].closest('[hidden]'))], [[`${APPLE1}\n${APPLE2}`], false], '보이지 않는 자리에 적었어요');
      const kids = page.$('.it-say').parentNode.children;
      assert.equal(kids[kids.indexOf(page.$('.it-say')) + 1], area[0].parentNode);
    }), true);
  }
});

test('fill: 매장이 고른 통신사가 거래처 글과 다르면 안 바꾸고, 넣은 뒤에도 어느 폰인지 남아서 그 묶음으로 갈 수 있어요', async () => {
  const at = waiting(Object.fromEntries(FOUR.map(x => [x, ['model', 'cost']])), { at: number => ({ carrier: number === APPLE1 ? 'SKT' : 'KT' }) });
  await withPage(at.route, async page => {
    await page.paste(COSTS(...FOUR));
    assert.deepEqual(page.rows().map(r => /그 폰의 통신사는 SKT예요\. 글과 다르니 묶음에서 봐 주세요/.test(r.note)), [true, false, false, false]);
    await page.click(fillGo(page));
    assert.deepEqual(fills(page)[0].body.rows.map(r => 'carrier' in r), Array(4).fill(false), '있는 통신사를 바꾸려고 보냈어요');
    assert.deepEqual([page.numbers(), page.status()], [[], '4대에 넣었어요. 1대는 묶음에서 더 볼 것이 있어요. 번호는 아래 [확인할 것]에 적어 뒀어요']);
    await page.click(page.button('묶음 보기'));
    assert.deepEqual(page.went, ['#batch/b1']);
    // 넣은 줄은 없어졌어도 번호가 남아 있어요. 다른 화면에 다녀와도, 다음 것을 붙여도 그대로예요
    const tip = () => page.$('#intake-bad').querySelector('ul').querySelector('li');
    const TOLD = `글에 적힌 것 가운데 안 넣은 것이 있어요(다산). 묶음에서 봐 주세요. 통신사(글은 KT): ${APPLE1} 묶음 보기 지우기`;
    assert.deepEqual([tip().textContent, tip().querySelector('a').attrs.href, page.$('.it-bad-go').textContent], [TOLD, '#batch/b1', '확인할 것 1개']);
    await page.open();
    await page.paste('GPTEST0009');
    assert.equal(tip().textContent, TOLD);
    await page.click(page.button('지우기', tip()));
    assert.ok(page.$('#intake-bad').hidden);
  });
});

test('fill: 두 번 눌러도 한 번이고, 넣는 동안 열려 있던 모델 고르기는 닫혀요. 다 넣으면 위 칸의 매장은 처음 값으로 돌아와요', async () => {
  const h1 = hold();
  const at = waiting(four(), { 'POST /intake/fill': async body => { await h1.wait; return at.fill(body); } });
  await withPage(at.route, async page => {
    const place = page.$('#intake-place');
    const first = place.value;
    await page.paste(COSTS(...FOUR));
    // 앞의 단추가 없어진 자리를 이어 누른 것이에요
    page.fire(fillGo(page), 'click', { detail: 2 });
    await page.settle();
    assert.equal(fills(page).length, 0, '이어 누른 것으로 넣었어요');
    await page.choose(place, '2');
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    assert.ok(page.$('.it-pick'));
    await page.click(fillGo(page));
    assert.equal(page.$('.it-pick'), null, '넣는 중인 폰의 모델을 고를 수 있어요');
    h1.go();
    await page.settle();
    assert.deepEqual([page.numbers(), place.value], [[], first]);
  });
});

test('fill: 확인 대기의 폰은 빈 통신사만 줄에서 고를 수 있고, 거래처와 매장은 그 묶음의 것이라 못 바꿔요', async () => {
  const at = waiting({ [APPLE1]: [...LACKS], [APPLE2]: ['model', 'cost'] });
  await withPage(at.route, async page => {
    await page.choose(page.$('#intake-supplier'), '1');
    await page.paste(`거래처: 가상거래처\n매장: 가상1호점\nUIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}\nUIP17PR-256 실버 GPTEST0008`);
    await page.paste('거래처: 시험도매\n매장: 가상2호점\nUIP17PR-256 실버 GPTEST0009');
    assert.deepEqual(page.rows().map(r => [r.number, r.tr.querySelector('.it-carrier').disabled]), [[APPLE1, false], [APPLE2, true], ['GPTEST0008', false], ['GPTEST0009', false]]);
    assert.deepEqual(page.rows().map(r => r.tr.querySelectorAll('.it-own').map(el => [el.hidden, el.disabled])), [...Array(2).fill([[false, true], [false, true]]), ...Array(2).fill([[false, false], [false, false]])]);
  });
});

test('fill: 새 폰은 들어가고 나머지는 매장이 먼저 올려 막혔으면, 막힌 폰은 치우지 않고 무엇이 비었는지 다시 봐요', async () => {
  const left = {};
  const at = waiting(left, { 'POST /intake': body => {
    if (body.supplier_id === 1) return { status: 200, data: okAnswer(body) };
    left[APPLE2] = [...LACKS];
    return blockedReply({ brand: 'apple', number: APPLE2, verdict: 'blocked', message: '다산 확인 대기에 이미 있어요(12/5 입고)', where: { state: 'pending', place_name: '다산', in_date: '2026-12-05' } });
  } });
  await withPage(at.route, async page => {
    await page.paste(`거래처: 가상거래처\nUIP17PR-256 실버 ${APPLE1} KT`);
    await page.paste(`거래처: 시험도매\nUIP17PR-256 실버 ${APPLE2} KT`);
    await page.click(page.go());
    assert.deepEqual([page.posts('/intake').length, page.numbers()], [2, [APPLE2]]);
    assert.equal(fillGo(page).textContent, '확인 대기 1대에 넣기');
  });
});

test('fill: 두 번 이어 누르거나 보내는 동안 눌러도 한 번만 보내요. 그동안 그 줄은 못 바꿔요', async () => {
  const h1 = hold();
  const at = waiting(four(), { 'POST /intake/fill': async body => { await h1.wait; return at.fill(body); } });
  await withPage(at.route, async page => {
    await page.paste(COSTS(...FOUR, 'GPTEST0009'));
    page.fire(fillGo(page), 'click', { detail: 1 });
    page.fire(fillGo(page), 'click', { detail: 1 });
    await page.settle();
    assert.deepEqual([fillGo(page).textContent, fillGo(page).disabled, page.status()], ['넣는 중이에요… (4대)', true, '확인 대기에 있는 4대에 넣고 있어요…']);
    const ends = page.rows();
    assert.deepEqual(ends.map(r => [r.locked, r.tr.querySelector('.it-del').disabled, r.tr.querySelector('.it-carrier').disabled, r.tr.querySelector('.it-model').tag]), [...Array(4).fill([true, true, true, 'span']), [false, false, false, 'button']]);
    h1.go();
    await page.settle();
    assert.deepEqual([fills(page).length, page.numbers(), page.status()], [1, ['GPTEST0009'], '4대에 넣었어요']);
  });
});

test('fill: 넣는 동안 비우거나 다음 것을 붙여도 넣는 줄은 남고, 그동안 한 것은 다 넣은 뒤에도 되돌려져요', async () => {
  const h1 = hold();
  const at = waiting(four(), { 'POST /intake/fill': async body => { await h1.wait; return at.fill(body); } });
  await withPage(at.route, async page => {
    await page.paste(COSTS(...FOUR, 'GPTEST0009'));
    await page.click(fillGo(page));
    await page.click(page.button('비우기'));
    assert.deepEqual([page.numbers(), page.status()], [FOUR, '비웠어요 · 넣는 중인 4대는 남겼어요']);
    h1.go();
    await page.settle();
    assert.deepEqual([page.numbers(), page.status()], [[], '4대에 넣었어요 · 비웠어요 · 넣는 중인 4대는 남겼어요']);
    assert.ok(page.button('묶음 보기'));
    await page.click(page.button('되돌리기'));
    assert.deepEqual(page.numbers(), ['GPTEST0009'], '넣은 줄이 살아나거나 비운 줄이 안 돌아왔어요');
  });
});

test('fill: 넣은 뒤에는 [되돌리기]나 Ctrl+Z가 앞의 붙이기를 되돌리지 않고, 그 뒤에 한 것만 되돌려요. 넣은 줄은 안 살아나요', async () => {
  const at = waiting(four());
  await withPage(at.route, async page => {
    await page.paste(COSTS(...FOUR, 'GPTEST0009'));
    await page.click(page.rows()[0].tr.querySelector('.it-del'));
    assert.ok(page.button('되돌리기'));
    await page.click(page.button('되돌리기'));
    assert.deepEqual(page.numbers(), [...FOUR, 'GPTEST0009'], '넣기 전에는 되돌려져요');
    await page.click(fillGo(page));
    assert.deepEqual([page.numbers(), page.button('되돌리기') ?? null], [['GPTEST0009'], null]);
    page.key('z', { ctrlKey: true, code: 'KeyZ' });
    await page.settle();
    assert.deepEqual([page.numbers(), page.status()], [['GPTEST0009'], '4대에 넣었어요']);
    await page.paste('GPTEST0010');
    page.key('z', { ctrlKey: true, code: 'KeyZ' });
    await page.settle();
    assert.deepEqual([page.numbers(), page.button('하나 더 되돌리기(붙인 글)') ?? null], [['GPTEST0009'], null]);
    // 같은 글을 다시 붙여도 이미 다 찬 폰이라 또 넣자고 하지 않아요
    await page.paste(COSTS(...FOUR));
    assert.deepEqual([page.numbers().length, fillBox(page).hidden], [5, true]);
  });
});

test('fill: 모르는 모델은 [골라 주세요]에서 고르면 그 폰도 넣어요. 새 폰처럼 다음부터도 할지 묻고, 고른 것을 기억하게 보내요', async () => {
  const at = waiting({ [APPLE1]: [...LACKS], [APPLE2]: [...LACKS], [APPLE3]: ['cost'] }, { see: () => ({ candidates: [{ ...M.silver, keeps: false }, { ...M.orange, keeps: false }] }) });
  const text = ['모델명\t일련번호\t통신사\t입고가', ...[APPLE1, APPLE2, APPLE3].map(x => `가상폰9 실버\t${x}\tKT\t950,000`)].join('\n');
  await withPage(at.route, async page => {
    await page.paste(text);
    assert.deepEqual(fillBox(page).querySelectorAll('p').map(p => p.textContent), ['이미 확인 대기에 있는 폰 3대예요(다산). 글에 적힌 입고가 1을 그 폰에 넣을까요?', '2대는 모델을 골라 주시면 그 폰도 넣어요']);
    assert.equal(fillGo(page).textContent, '확인 대기 1대에 넣기');
    const groups = page.$('#intake-groups');
    assert.match(groups.textContent, /가상폰9 실버 2대/);
    // 안 고르면 그 폰에는 안 넣어요: 새 폰처럼 '안 고르고 넣어도'라고 하면 기다려요
    assert.equal(groups.querySelector('p').textContent, '한 번 고르면 용량 · 색까지 적힌 글과 상품 바코드는 다음부터 저절로 붙어요. 안 고르면 그 폰에는 안 넣어요.');
    await page.click(page.button('실버', groups));
    assert.ok(groups.hidden);
    assert.deepEqual([page.$('.it-ask').attrs['aria-label'], page.$('.it-ask').querySelectorAll('button').map(b => b.textContent)], ['다음부터도 이 모델로 할까요?', ['이번만', '다음부터도']]);
    await page.click(page.button('다음부터도'));
    assert.deepEqual(fillBox(page).querySelectorAll('p').map(p => p.textContent), ['이미 확인 대기에 있는 폰 3대예요(다산). 글에 적힌 모델 이름 2 · 통신사 2 · 입고가 3을 그 폰에 넣을까요?']);
    // 줄에서 고쳐도 새 폰과 똑같이 물어요
    await page.click(page.rows()[1].tr.querySelector('.it-model'));
    await page.click(page.$('.it-pick').querySelectorAll('.it-opt').find(o => /오렌지/.test(o.textContent)) || page.button('코스믹 오렌지', page.$('.it-pick')));
    assert.deepEqual(page.$('.it-ask').querySelectorAll('button').map(b => b.textContent), ['이 번호만', '이번만 2대', '다음부터도']);
    await page.click(page.button('이 번호만'));
    await page.click(fillGo(page));
    assert.deepEqual(fills(page)[0].body.rows.map(r => [r.number, r.model_id, r.picked]), [[APPLE1, 7, true], [APPLE2, 8, undefined], [APPLE3, undefined, undefined]]);
    assert.deepEqual(fills(page)[0].body.rebind, ['text:가상폰9실버']);
  });
  // 새 폰의 모델도 물으면 안 고르고 넣을 수 있다는 말 그대로예요
  for (const [known, said] of [[false, /안 고르고 넣어도 \[확인\]할 때 정할 수 있어요\.$/], [true, /안 고르면 그 폰에는 안 넣어요\.$/]]) {
    const mixed = waiting({ [APPLE1]: [...LACKS] }, { see: r => (known && r.number === APPLE2 ? { model: M.silver, how: 'name' } : { candidates: [M.silver] }) });
    await withPage(mixed.route, async page => {
      await page.paste(`가상폰9 실버 ${APPLE1} KT\n가상폰9 실버 ${APPLE2} KT`);
      assert.match(page.$('#intake-groups').querySelector('p').textContent, said);
    });
  }
  // 고를 것뿐이면 넣기 단추 없이 말과 [묶음 보기]만 있어요
  const two = waiting({ [APPLE1]: [...LACKS] }, { see: () => ({ candidates: [M.silver] }) });
  await withPage(two.route, async page => {
    await page.paste(`가상폰9 실버 ${APPLE1} KT`);
    assert.deepEqual(fillBox(page).querySelectorAll('p').map(p => p.textContent), ['이미 확인 대기에 있는 폰 1대예요(다산).', '모델을 골라 주시면 그 폰도 넣어요']);
    assert.deepEqual([fillGo(page), fillBox(page).querySelectorAll('a').length], [null, 1]);
  });
});

test('fill: 짐작한 통신사는 칸에도 안 보이고 안 넣어요. 위에서나 그 줄에서 고르면 같이 넣어요', async () => {
  const at = waiting({ [APPLE1]: [...LACKS], [APPLE2]: [...LACKS] }, { at: () => ({ supplier_id: 1 }) });
  await withPage(at.route, async page => {
    await page.choose(page.$('#intake-supplier'), '1');
    await page.paste(`UIP17PR-256 실버 ${APPLE1}\nUIP17PR-256 실버 ${APPLE2}`);
    const said = () => fillBox(page).querySelectorAll('p').map(p => p.textContent);
    const has = '이미 확인 대기에 있는 폰 2대예요(다산). 글에 적힌 모델 이름 2';
    assert.deepEqual(said(), [`${has}를 그 폰에 넣을까요?`, '통신사 2 · 입고가 2는 글에 없거나 확실하지 않아서 못 넣어요. 통신사는 위에서 고르면 같이 넣어요']);
    assert.deepEqual([page.rows().map(r => r.carrier), page.$('#intake-carrier').value], [['', ''], '']);
    await page.choose(page.$('#intake-carrier'), 'SKT');
    assert.deepEqual(said(), [`${has}와 위에서 고른 통신사 SKT(2대)를 그 폰에 넣을까요?`, '입고가 2는 글에 없거나 확실하지 않아서 못 넣어요. 묶음에서 적어 주세요']);
    await page.choose(page.rows()[1].tr.querySelector('.it-carrier'), 'KT');
    await page.click(fillGo(page));
    assert.deepEqual(fills(page)[0].body.rows.map(r => r.carrier), ['SKT', 'KT']);
    assert.equal(page.status(), '2대에 넣었어요. 입고가 2는 글에 없거나 확실하지 않아서 비어 있어요. 묶음에서 적어 주세요');
    // 다 넣어서 목록이 비었으니 고른 통신사도 다음 것에 안 남아요
    assert.equal(page.$('#intake-carrier').value, 'SKT', '거래처의 기본이에요');
    await page.choose(page.$('#intake-supplier'), '2');
    await page.paste('GPTEST0009');
    assert.equal(page.rows()[0].carrier, '');
  });
});

test('fill: 채울 것이 없는 확인 대기의 폰은 상자 없이 빨간 글과 [묶음 보기]예요. 직원에게는 지금 그대로예요', async () => {
  const at = waiting({ [APPLE1]: [], [APPLE2]: [...LACKS] }, { at: number => (number === APPLE2 ? { warn: '그 폰의 상자 바코드는 다른 모델이에요. 글과 달라서 여기서는 안 넣어요' } : {}) });
  await withPage(at.route, async page => {
    await page.paste(COSTS(APPLE1, APPLE2));
    assert.ok(fillBox(page).hidden);
    assert.equal(page.status(), `2대를 읽었어요 · ${APPLE1}은(는) 모델 · 통신사 · 입고가가 이미 다 들어 있어요. [묶음 보기]에서 [확인]해 주세요 · ${APPLE2}은(는) 못 넣어요: 그 폰의 상자 바코드는 다른 모델이에요. 글과 달라서 여기서는 안 넣어요`);
    await page.click(page.button('묶음 보기'));
    assert.deepEqual(page.went, ['#batch/b1']);
    assert.ok(page.button('되돌리기'), '붙인 것을 되돌릴 수 있어요');
    assert.deepEqual(page.rows().map(r => [r.off, r.note]), [
      [true, '다산 확인 대기에 이미 있어요(12/5 입고)묶음 보기'],
      [true, '다산 확인 대기에 이미 있어요(12/5 입고)그 폰의 상자 바코드는 다른 모델이에요. 글과 달라서 여기서는 안 넣어요묶음 보기'],
    ]);
    const link = page.rows()[0].tr.querySelector('.it-notes').querySelector('a');
    assert.deepEqual([link.attrs.href, link.attrs['aria-label']], ['#batch/b1', `${APPLE1} 묶음 보기`]);
    assert.deepEqual(page.rows().map(r => [r.tr.querySelector('.it-model').tag, r.tr.querySelector('.it-carrier').disabled]), [['span', true], ['span', true]]);
  });
  const see = r => ({ ...byName(r), verdict: 'blocked', message: '다산 확인 대기에 이미 있어요(12/5 입고)', where: { state: 'pending', place_name: '다산', in_date: '2026-12-05' } });
  await withPage(server({ see, lists: STAFF_LISTS }), async page => {
    await page.paste(`UIP17PR-256 실버 ${APPLE1} KT`);
    assert.deepEqual([fillBox(page).hidden, page.rows()[0].note, page.rows()[0].off, page.status()], [true, '다산 확인 대기에 이미 있어요(12/5 입고)', true, `1대를 읽었어요 · ${APPLE1}은(는) 못 넣어요: 다산 확인 대기에 이미 있어요(12/5 입고)`]);
  }, { session: STAFF });
});

test('fill: 다 찬 폰이 여럿이면 몇 대인지 말하고, 비어 있는데 글에 없는 폰은 무엇이 비었는지 말해요', async () => {
  const at = waiting({ [APPLE1]: [], [APPLE2]: [], [APPLE3]: ['cost'] }, { at: number => (number === APPLE2 ? { batch_id: 'b2' } : {}) });
  await withPage(at.route, async page => {
    await page.paste(COSTS(APPLE1, APPLE2));
    assert.equal(page.status(), '2대를 읽었어요 · 2대는 모델 · 통신사 · 입고가가 이미 다 들어 있어요. [묶음 보기]에서 [확인]해 주세요');
    assert.equal(page.$$('.it-say').flatMap(el => el.querySelectorAll('button')).filter(b => b.textContent === '묶음 보기').length, 1);
    await page.click(page.button('묶음 보기'));
    assert.deepEqual(page.went, ['#pending']);
    await page.paste(`UIP17PR-256 실버 ${APPLE3} KT`);
    assert.equal(page.status(), `1대를 읽었어요 · ${APPLE3}은(는) 못 넣어요: 입고가가 비어 있어요. 글에 없거나 확실하지 않아요`);
  });
});

test('fill: 여러 묶음의 폰이면 [묶음 보기]가 [확인 대기] 목록으로 가요', async () => {
  const at = waiting({ [APPLE1]: [...LACKS], [APPLE2]: [...LACKS] }, { at: number => (number === APPLE2 ? { batch_id: 'b2', place_name: '창동' } : {}) });
  await withPage(at.route, async page => {
    await page.paste(COSTS(APPLE1, APPLE2));
    assert.match(fillBox(page).textContent, /폰 2대예요\(다산 · 창동\)/);
    assert.equal(fillBox(page).querySelector('a').attrs.href, '#pending');
    await page.click(page.button('더 적기'));
    await page.write(page.$('#intake-note'), '박스 눌림 확인');
    await page.click(fillGo(page));
    await page.click(page.button('묶음 보기'));
    assert.deepEqual(page.went, ['#pending']);
    // 손으로 적은 비고의 알림도 어느 묶음에 적을지 몰라서 목록으로 가요
    assert.match(page.text('#intake-bad'), /위에 적은 비고\(박스 눌림 확인\)는 안 넣었어요/);
    assert.equal(page.$('#intake-bad').querySelector('a').attrs.href, '#pending');
  });
});

test('fill: 바코드가 다른 모델이라고 해서 안 들어간 폰은 까닭을 말하고, 모델을 다시 고르면 넣을 수 있어요', async () => {
  let no = true;
  const at = waiting({ [APPLE1]: [...LACKS], [APPLE2]: [...LACKS] }, { 'POST /intake/fill': body => {
    if (!no) return at.fill(body);
    no = false;
    const got = at.fill({ rows: body.rows.slice(1) });
    return { status: 200, data: { ...got.data, kept: [11], clash: [11] } };
  } });
  await withPage(at.route, async page => {
    await page.paste(COSTS(APPLE1, APPLE2));
    await page.click(fillGo(page));
    assert.equal(page.status(), '1대에 넣었어요. 1대는 상자 바코드나 번호가 다른 모델이라 안 넣었어요. 모델을 다시 골라 주세요');
    assert.deepEqual([page.numbers(), fillGo(page)], [[APPLE1], null]);
    await page.click(page.rows()[0].tr.querySelector('.it-model'));
    await page.click(page.$('.it-pick').querySelectorAll('.it-opt').find(o => /오렌지/.test(o.textContent)));
    await page.click(fillGo(page));
    assert.deepEqual([page.numbers(), at.had[APPLE1].model], [[], 8]);
  });
});

test('fill: 서버가 안 받으면 까닭을 말하고 줄은 그대로예요. 이제 못 쓰는 통신사면 다시 고르게 해요', async () => {
  let carriers = LISTS.carriers;
  const at = waiting({ [APPLE1]: [...LACKS], [APPLE2]: ['cost'] }, {
    'GET /intake/lists': () => ({ status: 200, data: { ...LISTS, carriers } }),
    'POST /intake/fill': body => (carriers.includes('KT') ? refuse(503, 'moving', '지금은 서버를 옮기는 중이에요') : body.rows.some(r => r.carrier) ? refuse(400, 'bad_carrier', '통신사를 골라 주세요', { field: 'rows[0].carrier' }) : at.fill(body)),
  });
  await withPage(at.route, async page => {
    await page.paste(COSTS(APPLE1, APPLE2));
    await page.click(fillGo(page));
    assert.equal(page.status(), '안 넣었어요. 지금은 서버를 옮기는 중이에요');
    assert.deepEqual([page.numbers(), fillGo(page).disabled], [[APPLE1, APPLE2], false]);
    carriers = ['SKT', 'LG U+'];
    // 이 화면은 아직 KT가 있는 줄 알아요
    await page.click(fillGo(page));
    assert.equal(page.status(), '안 넣었어요. 이제 못 쓰는 통신사예요. 다시 골라 주세요');
    assert.deepEqual([page.rows()[0].carrier, fillGo(page).textContent], ['', '확인 대기 2대에 넣기']);
    await page.click(fillGo(page));
    assert.deepEqual([page.numbers(), at.had[APPLE1]], [[], { model: 7, cost: 950000 }]);
  });
});

test('fill: 다른 화면에 가 있는 동안 끝나면 알려 주고, 돌아오면 넣은 줄은 없어요. 사람이 바뀌었으면 늦은 답은 버려요', async () => {
  for (const other of [false, true]) {
    const h1 = hold();
    const at = waiting(four(), { 'POST /intake/fill': async body => { await h1.wait; return at.fill(body); } });
    await withPage(at.route, async page => {
      await page.paste(COSTS(...FOUR));
      await page.click(fillGo(page));
      page.body.replaceChildren(new FakeNode('div'));
      if (other) { intakeClear(); page.stores.session.clear(); page.session = { ...OFFICE, name: '이가상' }; await page.open(); await page.paste('GPTEST0009'); }
      h1.go();
      await page.settle();
      if (other) { assert.deepEqual([page.numbers(), page.status()], [['GPTEST0009'], '1대를 읽었어요']); return; }
      assert.match(page.body.textContent, /4대에 넣었어요/);
      await page.open();
      assert.deepEqual([page.numbers(), page.status(), Boolean(page.button('묶음 보기'))], [[], '4대에 넣었어요', true]);
    });
  }
});

test('fill: 찍은 상품 바코드의 짝이 하나 남았으면 넣기 전에 한 번 멈춰서 물어요', async () => {
  const at = waiting({ [APPLE1]: [...LACKS], [APPLE2]: [...LACKS] }, { see: r => (r.gtin ? { model: r.gtin === EAN ? M.s26 : M.silver, how: 'gtin' } : {}) });
  await withPage(at.route, async page => {
    for (const x of [EAN2, APPLE1, EAN2, APPLE2, EAN]) { page.scan(x); page.rest(900); }
    await page.settle();
    assert.equal(fillGo(page).textContent, '확인 대기 2대에 넣기');
    await page.click(fillGo(page));
    assert.match(page.status(), /^아직 안 넣었어요\. 번호 없이 남은 상품 바코드가 있어서 앞의 짝을 몰라요/);
    assert.equal(fills(page).length, 0);
  });
});

test('fill: 넣을 새 번호가 없는데 Ctrl+Enter를 누르면 확인 대기의 폰은 어느 단추인지 알려 줘요. 저절로 넣지 않아요', async () => {
  const at = waiting(four());
  await withPage(at.route, async page => {
    await page.paste(COSTS(...FOUR));
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    assert.equal(page.status(), '넣을 새 번호가 없어요. 확인 대기에 있는 폰은 [확인 대기 4대에 넣기]를 눌러 주세요');
    assert.equal(fills(page).length, 0);
  });
});

test('fill: 붙여 둔 사이 매장이 먼저 올려서 [입고 완료]가 막혀도, 무엇이 비었는지 다시 보고 그 폰에 넣을 수 있어요', async () => {
  const left = {};
  const at = waiting(left, { 'POST /intake': () => {
    for (const x of [APPLE1, APPLE2]) left[x] = [...LACKS];
    return blockedReply(...[APPLE1, APPLE2].map(number => ({ brand: 'apple', number, verdict: 'blocked', message: '다산 확인 대기에 이미 있어요(12/5 입고)', where: { state: 'pending', place_name: '다산', in_date: '2026-12-05' } })));
  }, 'POST /intake/fill': body => { for (const r of body.rows) assert.ok(r.unit_id > 0); return { status: 200, data: { filled: body.rows.map(r => ({ unit_id: r.unit_id, model: true, carrier: true, cost: true })), kept: [], same: [], clash: [], batches: ['b1'] } }; } });
  await withPage(at.route, async page => {
    await page.choose(page.$('#intake-supplier'), '2');
    await page.paste(COSTS(APPLE1, APPLE2));
    assert.ok(fillBox(page).hidden);
    await page.click(page.go());
    assert.equal(fillGo(page).textContent, '확인 대기 2대에 넣기');
    await page.click(fillGo(page));
    assert.deepEqual([page.numbers(), page.status()], [[], '2대에 넣었어요']);
  });
});

// ───────── 비우기 ─────────

test('remove: 여러 줄을 잇달아 빼도 하나씩 모두 되돌리고, 보는 중에 뺐던 줄은 서버에 다시 물어요', async () => {
  const h1 = hold();
  let n = 0;
  const read = async body => { n += 1; if (n === 1) await h1.wait; return { status: 200, data: { rows: body.rows.map(r => seen(r, byName(r))) } }; };
  await withPage(server({ 'POST /intake/read': read }), async page => {
    await page.paste(SHEET);
    for (let i = 0; i < 3; i += 1) await page.click(page.rows()[0].tr.querySelector('.it-del'));
    assert.deepEqual([page.numbers(), page.status()], [[], '1234567을(를) 뺐어요']);
    for (const left of [['1234567'], [APPLE2, '1234567'], [APPLE1, APPLE2, '1234567']]) {
      await page.click(backs(page)[0]);
      assert.deepEqual([page.numbers(), page.status()], [left, '되돌렸어요']);
    }
    h1.go();
    await page.settle();
    assert.deepEqual(page.rows().map(r => r.wait), [false, false, false], '되돌린 줄이 늘 보는 중이에요');
    assert.deepEqual(page.posts('/intake/read')[1].body.rows.map(r => r.number), [APPLE1, APPLE2, '1234567']);
    // 되돌리는 단추가 없는 말이 뜬 뒤에는, 그 앞에 뺀 것까지 이어서 되돌리지 않아요
    await page.click(page.rows()[0].tr.querySelector('.it-del'));
    page.scan(APPLE3);
    await page.settle();
    await page.click(page.rows()[0].tr.querySelector('.it-del'));
    await page.click(page.button('되돌리기'));
    assert.deepEqual([page.numbers(), backs(page).length], [[APPLE2, '1234567', APPLE3], 0]);
  });
});

test('clear: [비우기]는 한 번에 비우고 되돌릴 수 있어요. 답을 기다리는 줄은 안 지워요', async () => {
  let n = 0;
  await withPage(server({ see: byName, 'POST /intake': body => { n += 1; return n === 1 ? null : { status: 200, data: okAnswer(body) }; } }), async page => {
    await page.paste(`총 9대\n${TWO}\n운송장 1234-5678-9012`);
    await page.click(page.button('비우기'));
    assert.deepEqual(page.numbers(), []);
    assert.ok(page.$('#intake-bad').hidden);
    assert.equal(page.$('#intake-tracking').value, '');
    assert.equal(page.active(), page.box());
    assert.equal(page.$('#intake-place').value, '1');
    await page.click(page.button('되돌리기'));
    assert.deepEqual(page.numbers(), [APPLE1]);
    assert.equal(page.$('#intake-tracking').value, '123456789012');
    await page.click(page.go());
    // 개통실은 답을 기다리는 동안에도 다음 것의 매장을 고를 수 있어요(보낸 줄은 제 매장을 들고 있어요). 비우면 다시 기본 매장이에요
    await page.choose(page.$('#intake-place'), '2');
    page.scan(APPLE2);
    await page.settle();
    assert.equal(page.$('#intake-place').value, '2');
    await page.click(page.button('비우기'));
    assert.deepEqual(page.numbers(), [APPLE1], '들어갔는지 모르는 줄을 지웠어요');
    assert.equal(page.$('#intake-place').value, '1');
    assert.match(page.status(), /답을 못 받은 1대는 남겼어요/);
    // 비운 뒤에 다시 보내면 처음 그대로예요
    await page.click(page.go());
    assert.deepEqual(page.numbers(), []);
    assert.equal(JSON.stringify(page.posts('/intake')[0].body), JSON.stringify(page.posts('/intake')[1].body));
  });
});

// ───────── 사진 ─────────

const PNG = name => ({ name, type: 'image/png' });
const code = raw => ({ raw, format: 'CODE_128', bbox: [0, 0, 10, 10] });

test('photo: 사진에서 읽은 번호가 목록에 들어가고, 읽는 동안과 다 읽은 뒤를 알려요', async () => {
  const h1 = hold();
  const asked = [];
  await withPage(server({ see: byName, 'POST /intake/photo': body => { asked.push(body); return { status: 200, data: { rows: [{ brand: 'apple', number: APPLE1, raw: `S${APPLE1}`, format: 'CODE_128', gtin: EAN2, gtin_doubt: false, code: null, code_one_colour: false }, { brand: 'samsung', number: '1234567', raw: null, format: null, gtin: null, gtin_doubt: true, code: null, code_one_colour: false }], skipped: { imei: 2, other: 0 } } }; } }), async page => {
    reader.read = async (files, { onProgress }) => { onProgress(0, files.length); await h1.wait; onProgress(1, files.length); return { photos: [[code(`S${APPLE1}`), code(EAN2)], [code('x'.repeat(201)), code('1234567')]], failed: [{ name: '흔들림.jpg', why: '20초를 넘어 그만뒀어요' }] }; };
    const file = page.$('#intake-file');
    Object.assign(file, { files: [PNG('a.png'), PNG('b.png'), PNG('흔들림.jpg')], value: 'a.png' });
    page.fire(file, 'change', {});
    assert.equal(file.value, '', '같은 사진을 다시 고를 수 없어요');
    await page.settle();
    assert.equal(page.status(), '사진 3장에서 바코드를 읽고 있어요');
    assert.ok(page.button('사진 읽는 중 0/3'));
    // 읽는 동안에도 찍을 수 있어요
    page.scan(APPLE2);
    await page.settle();
    h1.go();
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE2, APPLE1, '1234567']);
    assert.match(page.status(), /2대를 읽었어요/);
    assert.ok(page.button('사진으로 입고'));
    assert.match(page.text('#intake-bad'), /흔들림.jpg: 20초를 넘어 그만뒀어요/);
    assert.deepEqual(asked[0].photos.map(p => p.map(c => c.raw)), [[`S${APPLE1}`, EAN2], ['1234567']], '서버가 받지 않는 긴 글까지 보냈어요');
  });
});

test('photo: 그만 읽거나 비우거나 사람이 바뀌면 읽던 사진도 바로 멈춰서, 다음 사진이 앞의 것을 기다리지 않아요', async () => {
  const seen = [];
  const h1 = hold();
  await withPage(server({ see: byName }), async page => {
    reader.read = async (files, { signal } = {}) => { seen.push(signal); await h1.wait; return { photos: [[code('1234567')]], failed: [], unsure: [] }; };
    const photo = () => page.paste('', page.box(), [PNG('a.png')]);
    await photo();
    assert.equal(seen[0]?.aborted, false, '사진 읽기에 멈추라고 알릴 길이 없어요');
    await page.click(page.button('사진 그만 읽기'));
    assert.equal(seen[0].aborted, true, '[사진 그만 읽기]를 눌러도 읽던 사진을 끝까지 읽어요');
    await photo();
    assert.equal(seen[1].aborted, false, '그 뒤의 사진까지 멈춰요');
    await page.click(page.button('비우기'));
    assert.equal(seen[1].aborted, true, '[비우기]를 눌러도 읽던 사진을 끝까지 읽어요');
    await photo();
    intakeClear();
    assert.equal(seen[2].aborted, true, '사람이 바뀌어도 앞 사람의 사진을 끝까지 읽어요');
    h1.go();
    await page.settle();
  });
});

test('photo: 또렷하지 않아 뺀 바코드가 있으면 어느 사진에서 몇 개인지 알려요', async () => {
  const rows = [{ brand: 'samsung', number: '1234567', raw: null, format: null, gtin: null, gtin_doubt: false, code: null, code_one_colour: false }];
  await withPage(server({ see: byName, 'POST /intake/photo': () => ({ status: 200, data: { rows, skipped: { imei: 0, other: 0 } } }) }), async page => {
    reader.read = async () => ({ photos: [[code('1234567')], []], failed: [], unsure: [{ name: 'a.png', count: 2 }, { name: 'b.png', count: 1 }] });
    await page.paste('', page.box(), [PNG('a.png'), PNG('b.png')]);
    assert.deepEqual(page.numbers(), ['1234567']);
    assert.match(page.text('#intake-bad'), /a\.png: 바코드 2개는 또렷하지 않아서 뺐어요\. 곧게, 조금 더 가까이서 흔들리지 않게 다시 찍어 주세요/);
    assert.match(page.text('#intake-bad'), /b\.png: 바코드 1개는 또렷하지 않아서 뺐어요/);
    // 되돌리면 같이 없어져요
    await page.click(page.button('되돌리기'));
    assert.doesNotMatch(page.text('#intake-bad') ?? '', /또렷하지/);
  });
});

test('photo: 여러 장 가운데 폰 번호가 없는 사진이 있거나, 번호를 못 읽은 상자가 있는 것 같으면 말없이 지나가지 않아요', async () => {
  const unit = number => ({ brand: 'samsung', number, raw: null, format: null, gtin: null, gtin_doubt: false, code: null, code_one_colour: false });
  const answers = [];
  const asked = [];
  await withPage(server({ see: byName, 'POST /intake/photo': body => { asked.push(body.photos.map(p => p.map(c => c.raw))); return answers.shift(); } }), async page => {
    const shoot = async (files, got, rows, skipped, boxes) => {
      reader.read = async () => got;
      answers.push({ status: 200, data: { rows: rows.map(unit), skipped: { imei: 0, other: 1, photos: 0, boxes: 0, ...skipped }, boxes } });
      await page.paste('', page.box(), files.map(PNG));
      return page.status();
    };
    const two = { photos: [[code('1234567')], [code(EAN)]], names: ['a.png', 'b.png'], failed: [], unsure: [] };
    assert.equal(await shoot(['a.png', 'b.png'], two, ['1234567'], { photos: 1 }, [0, null]), '1대를 읽었어요 · 사진 1장에서는 폰 번호를 못 읽었어요');
    // 어느 사진을 다시 찍을지 이름과 까닭도 있어요
    const why = '바코드는 읽었는데 폰 번호가 없어요. 일련번호(S/N) 바코드가 보이게 찍어 주세요';
    assert.match(page.text('#intake-bad'), /확인해 주세요/);
    const lines = () => page.$('#intake-bad').querySelectorAll('li').map(li => li.querySelector('span').textContent);
    assert.deepEqual(lines(), [`b.png: ${why}`]);
    await page.click(page.button('지우기'));
    // 또렷하지 않은 바코드가 있어 이미 다시 찍어 달라고 한 사진은 두 번 말하지 않아요
    const blurry = { photos: [[code('1234567')], [code(EAN)], []], names: ['a.png', 'b.png', 'c.png'], failed: [], unsure: [{ name: 'b.png', count: 1 }, { name: 'c.png', count: 2 }] };
    assert.equal(await shoot(['a.png', 'b.png', 'c.png'], blurry, ['1234567'], { photos: 1 }, [0, null]), '이미 목록에 있어요 · 사진 2장에서는 폰 번호를 못 읽었어요');
    assert.deepEqual(lines(), [1, 2].map(n => `${'abc'[n]}.png: 바코드 ${n}개는 또렷하지 않아서 뺐어요. 곧게, 조금 더 가까이서 흔들리지 않게 다시 찍어 주세요`));
    await page.click(page.button('모두 지우기'));
    // 그런 사진뿐이면 지금처럼 어떻게 찍을지만 말해요: 어느 사진인지 말할 것이 없어요
    const one = { photos: [[code(EAN)]], names: ['b.png'], failed: [], unsure: [] };
    assert.equal(await shoot(['b.png'], one, [], { photos: 1 }, [null]), why);
    assert.equal(await shoot(['b.png', 'c.png'], { ...two, photos: [[code(EAN)], []] }, [], { photos: 1 }, [null]), why);
    assert.equal(page.$('#intake-bad').hidden, true);
    // 상품 바코드가 번호보다 많은 사진은 이름도 말해요. 못 연 사진이 끼어도 이름이 안 밀려요
    const said = n => `상품 바코드가 폰 번호보다 ${n}개 많아요. 번호를 못 읽은 상자가 있으면 그 상자만 따로 찍어 주세요`;
    const four = { photos: [[code('2222222')], [], [code('3333333'), code(EAN)], [code('4444444'), code(EAN)]], names: ['c.png', 'd.png', 'f.png', 'g.png'], failed: [{ name: 'e.png', why: '20초를 넘어 그만뒀어요' }], unsure: [] };
    assert.equal(await shoot(['c.png', 'd.png', 'e.png', 'f.png', 'g.png'], four, ['2222222', '3333333', '4444444'], { boxes: 3 }, [0, 1, 2]),
      `3대를 읽었어요 · 못 읽은 사진 1장은 아래에 있어요 · 사진 1장에서는 폰 번호를 못 읽었어요 · ${said(3)}`);
    assert.deepEqual(asked.at(-1), [['2222222'], ['3333333', EAN], ['4444444', EAN]]);
    const tips = page.text('#intake-bad');
    for (const tip of [`f.png: ${said(1)}`, `g.png: ${said(2)}`, 'd.png: 바코드를 못 읽었어요. 상자 앞에서 더 가까이, 흔들리지 않게 찍어 주세요']) assert.ok(tips.includes(tip), tips);
    assert.doesNotMatch(tips, /[cde]\.png: 상품|[cefg]\.png: 바코드/);
    // 되돌리면 같이 없어져요
    await page.click(page.button('되돌리기'));
    assert.deepEqual([page.numbers(), page.$('#intake-bad').hidden], [['1234567'], true]);
    // 서버가 못 봐서 다시 물을 때도 어느 사진인지 알아요
    const last = { photos: [[code('5555555'), code(EAN)]], names: ['h.png'], failed: [], unsure: [] };
    reader.read = async () => last;
    answers.push(null, { status: 200, data: { rows: [unit('5555555')], skipped: { imei: 0, other: 1, photos: 0, boxes: 1 }, boxes: [1] } });
    await page.paste('', page.box(), [PNG('h.png')]);
    assert.match(page.text('#intake-bad'), /사진 1장의 번호를 아직 못 알아봤어요/);
    await page.click(page.button('다시'));
    assert.equal(page.status(), `1대를 읽었어요 · ${said(1)}`);
    assert.ok(page.text('#intake-bad').includes(`h.png: ${said(1)}`));
  });
});

test('photo: 사진을 읽는 동안에는 넣지 않고 알려요. 그만 읽거나 비우면 늦게 온 사진의 번호는 안 들어와요', async () => {
  const waits = [];
  const rows = [{ brand: 'samsung', number: '1234567', raw: null, format: null, gtin: null, gtin_doubt: false, code: null, code_one_colour: false }];
  await withPage(server({ see: byName, 'POST /intake/photo': () => ({ status: 200, data: { rows, skipped: { imei: 0, other: 0 } } }) }), async page => {
    reader.read = async () => { const h1 = hold(); waits.push(h1.go); await h1.wait; return { photos: [[code('1234567')]], failed: [] }; };
    await page.paste(TWO);
    await page.paste('', page.box(), [PNG('a.png')]);
    assert.ok(page.button('사진 그만 읽기'), '읽는 동안 바로 그만둘 수 없어요');
    await page.click(page.go());
    assert.equal(page.posts('/intake').length, 0);
    assert.match(page.status(), /사진을 읽고 있어요/);
    await page.click(page.button('사진 그만 읽기'));
    waits.shift()();
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE1]);
    await page.paste('', page.box(), [PNG('a.png')]);
    await page.click(page.button('비우기'));
    waits.shift()();
    await page.settle();
    assert.deepEqual(page.numbers(), []);
    // 그 뒤의 사진은 다시 읽혀요
    await page.paste('', page.box(), [PNG('a.png')]);
    waits.shift()();
    await page.settle();
    assert.deepEqual(page.numbers(), ['1234567']);
    // 다른 화면에 가 있는 동안 다 읽어도 돌아오면 있어요. 사람이 바뀌면 버려요
    await page.click(page.button('비우기'));
    await page.paste('', page.box(), [PNG('a.png')]);
    page.body.replaceChildren(new FakeNode('div'));
    waits.shift()();
    await page.settle();
    await page.open();
    assert.deepEqual(page.numbers(), ['1234567']);
    await page.click(page.button('비우기'));
    await page.paste('', page.box(), [PNG('a.png')]);
    intakeClear();
    page.session = STAFF;
    await page.open();
    waits.shift()();
    await page.settle();
    assert.deepEqual(page.numbers(), []);
  });
});

test('photo: 그만 읽어도, 그때까지 읽은 사진 가운데 폰 번호가 안 나온 것은 어느 사진인지 남아요', async () => {
  const unit = { brand: 'samsung', number: '1234567', raw: null, format: null, gtin: null, gtin_doubt: false, code: null, code_one_colour: false };
  const why = '바코드는 읽었는데 폰 번호가 없어요. 일련번호(S/N) 바코드가 보이게 찍어 주세요';
  // 셋째 것만 안 나왔거나, 읽은 것이 모두 안 나왔어요(사진이 21장이라 스무 장씩 두 번 읽어요)
  for (const none of [i => i === 2, () => true]) {
    const gates = [];
    await withPage(server({ see: byName, 'POST /intake/photo': ({ photos }) => {
      const boxes = photos.map((_, i) => (none(i) ? null : 0));
      return { status: 200, data: { rows: boxes.includes(0) ? [unit] : [], skipped: { imei: 0, other: 1, photos: boxes.filter(n => n === null).length, boxes: 0 }, boxes } };
    } }), async page => {
      reader.read = async files => { const h1 = hold(); gates.push(h1.go); await h1.wait; return { photos: files.map((_, i) => [code(none(i) ? EAN : '1234567')]), names: files.map(f => f.name), failed: [], unsure: [] }; };
      await page.paste('', page.box(), Array.from({ length: 21 }, (_, i) => PNG(`${i}.png`)));
      gates.shift()();
      await page.settle();
      await page.click(page.button('사진 그만 읽기'));
      assert.equal(page.status(), '사진은 그만 읽었어요');
      assert.deepEqual(page.$('#intake-bad').querySelectorAll('li').map(li => li.querySelector('span').textContent), Array.from({ length: 20 }, (_, i) => i).filter(none).map(i => `${i}.png: ${why}`));
      // 되돌리면 같이 없어져요
      await page.click(page.button('되돌리기'));
      assert.deepEqual([page.numbers(), page.$('#intake-bad').hidden], [[], true]);
    });
  }
});

test('photo: 그만 읽은 사진의 늦은 답은 안된 것도 안 쓰고 나머지도 더 안 읽어요. 그 뒤에 넣은 사진은 그대로 읽혀요', async () => {
  const gates = [];
  const later = async run => { const h1 = hold(); gates.push(h1.go); await h1.wait; return run(); };
  const found = { photos: [[code('1234567')]], failed: [] };
  const rows = [{ brand: 'samsung', number: '1234567', raw: null, format: null, gtin: null, gtin_doubt: false, code: null, code_one_colour: false }];
  for (const [how, read, ask] of [
    ['다 읽음', () => later(() => found)],
    ['못 읽은 사진', files => later(() => ({ photos: [], failed: files.map(f => ({ name: f.name, why: '20초를 넘어 그만뒀어요' })) }))],
    ['못 읽는 PC', () => later(() => { throw new Error('이 PC에서는 사진을 못 읽어요'); })],
    ['서버가 못 봄', async () => found, () => later(() => null)],
  ]) {
    let answer = ask;
    const reads = [];
    await withPage(server({ 'POST /intake/photo': () => (answer ? answer() : { status: 200, data: { rows, skipped: { imei: 0, other: 0 } } }) }), async page => {
      reader.read = async files => { reads.push(files[0].name); return read(files); };
      await page.paste('', page.box(), Array.from({ length: 21 }, (_, i) => PNG(`${i}.png`)));
      await page.click(page.button('사진 그만 읽기'));
      answer = null;
      reader.read = async files => { reads.push(files[0].name); return later(() => found); };
      await page.paste('', page.box(), [PNG('새것.png')]);
      gates.shift()();
      await page.settle();
      assert.deepEqual([page.numbers(), page.$('#intake-bad').hidden, page.status(), Boolean(page.button('사진 읽는 중 0/1'))], [[], true, '사진 1장에서 바코드를 읽고 있어요', true], how);
      gates.shift()();
      await page.settle();
      assert.deepEqual([page.numbers(), reads, Boolean(page.button('사진으로 입고')), page.$('#intake-bad').hidden], [['1234567'], ['0.png', '새것.png'], true, true], how);
    });
  }
});

test('photo: 번호를 아직 못 알아본 사진을 지워도 말하고 되돌릴 수 있어요', async () => {
  await withPage(server({ 'POST /intake/photo': () => null }), async page => {
    reader.read = async () => ({ photos: [[code('1234567')]], failed: [] });
    await page.paste('', page.box(), [PNG('a.png')]);
    assert.match(page.text('#intake-bad'), /사진 1장의 번호를 아직 못 알아봤어요/);
    await page.click(page.button('지우기'));
    assert.deepEqual([page.status(), page.$('#intake-bad').hidden], ['사진 1장을 지웠어요', true]);
    await page.click(page.button('되돌리기'));
    assert.match(page.text('#intake-bad'), /사진 1장의 번호를 아직 못 알아봤어요/);
  });
});

test('photo: 사진에서 읽은 것도 되돌려요. 도중에 그만둔 것도요', async () => {
  const waits = [];
  const unit = number => ({ brand: 'samsung', number, raw: null, format: null, gtin: null, gtin_doubt: false, code: null, code_one_colour: false });
  let n = 0;
  await withPage(server({ see: byName, 'POST /intake/photo': () => { n += 1; return { status: 200, data: { rows: [unit('1234567'), unit(`222222${n}`)], skipped: { imei: 0, other: 0 } } }; } }), async page => {
    reader.read = async files => { const h1 = hold(); waits.push(h1.go); await h1.wait; return { photos: files.map(() => [code('1234567')]), failed: [{ name: '흔들림.jpg', why: '20초를 넘어 그만뒀어요' }] }; };
    await page.paste(TWO);
    await page.paste('', page.box(), Array.from({ length: 21 }, (_, i) => PNG(`${i}.png`)));
    waits.shift()();
    await page.settle();
    // 읽는 사이에 뺀 것은 뺀 것대로 되돌려요
    await page.click(page.rows()[0].tr.querySelector('.it-del'));
    waits.shift()();
    await page.settle();
    assert.deepEqual([page.numbers(), page.$('#intake-bad').hidden], [['1234567', '2222221', '2222222'], false]);
    await page.click(page.button('되돌리기'));
    assert.deepEqual([page.numbers(), page.$('#intake-bad').hidden], [[], true]);
    await page.click(page.button(`하나 더 되돌리기(${APPLE1} 빼기)`));
    assert.deepEqual(page.numbers(), [APPLE1]);
    // 그만 읽어도 그때까지 넣은 것을 되돌릴 수 있어요
    await page.paste('', page.box(), Array.from({ length: 21 }, (_, i) => PNG(`${i}.png`)));
    waits.shift()();
    await page.settle();
    assert.equal(page.numbers().length, 3);
    await page.click(page.button('사진 그만 읽기'));
    assert.equal(page.status(), '사진은 그만 읽었어요');
    await page.click(page.button('되돌리기'));
    assert.deepEqual(page.numbers(), [APPLE1]);
    // 번호를 못 읽은 사진의 말이 저절로 와도, 그사이 한 일의 [되돌리기]는 그대로예요
    reader.read = async () => { const h1 = hold(); waits.push(h1.go); await h1.wait; return { photos: [[]], failed: [] }; };
    waits.length = 0;
    await page.paste('', page.box(), [PNG('a.png')]);
    await page.click(page.rows()[0].tr.querySelector('.it-del'));
    waits.shift()();
    await page.settle();
    assert.match(page.status(), /^바코드를 못 읽었어요.* · QW3RT5YU8P을\(를\) 뺐어요$/);
    await page.click(page.button('되돌리기'));
    assert.deepEqual(page.numbers(), [APPLE1]);
  });
});

test('photo: 목록이 차서 못 넣은 것은 모두 몇 대인지 말하고, 앞의 것을 넣은 뒤에도 남아요', async () => {
  const unit = number => ({ brand: 'samsung', number, raw: null, format: null, gtin: null, gtin_doubt: false, code: null, code_one_colour: false });
  let n = 0;
  await withPage(server({ see: byName, 'POST /intake/photo': () => { n += 1; return { status: 200, data: { rows: [unit(`222222${n}`), unit(`333333${n}`)], skipped: { imei: 0, other: 0 } } }; } }), async page => {
    reader.read = async files => ({ photos: files.map(() => [code('1234567')]), failed: [] });
    await page.paste(Array.from({ length: 999 }, (_, i) => String(4000000 + i)).join('\n'));
    // 21장이라 두 번에 나눠 물어요: 네 대 가운데 하나만 들어가요
    await page.paste('', page.box(), Array.from({ length: 21 }, (_, i) => PNG(`${i}.png`)));
    assert.equal(page.numbers().length, 1000);
    assert.equal(page.status(), '1대를 읽었어요 · 사진의 3대는 안 들어갔어요');
    const said = '한 번에 1000대까지라 사진의 3대는 안 들어갔어요. 이것을 넣은 다음에 다시 넣어 주세요';
    assert.ok(page.text('#intake-bad').includes(said));
    // 하나도 못 넣었을 때 바코드를 못 읽었다고 하지 않아요
    await page.paste('', page.box(), [PNG('a.png')]);
    assert.equal(page.status(), '사진의 2대는 안 들어갔어요');
    await page.click(page.button('되돌리기'));
    await page.choose(page.$('#intake-supplier'), '1');
    await page.click(page.go());
    assert.equal(page.status(), '1000대를 넣었어요. 사진의 3대는 안 들어갔어요');
    assert.ok(page.text('#intake-bad').includes(said), '넣은 뒤에 말없이 없어졌어요');
  });
});

test('photo: 끌어다 놓기와 그림 붙이기도 되고, 글이 같이 있으면 글이 먼저예요', async () => {
  const got = [];
  await withPage(server({ see: byName, 'POST /intake/photo': () => ({ status: 200, data: { rows: [], skipped: { imei: 0, other: 0 } } }) }), async page => {
    reader.read = async files => { got.push(files.map(f => f.name)); return { photos: files.map(() => []), failed: [] }; };
    const over = page.fire(page.body, 'dragover', { dataTransfer: { types: ['Files'], files: [] } });
    assert.ok(over.defaultPrevented, '놓으면 브라우저가 사진을 열어 화면이 사라져요');
    const drop = page.fire(page.body, 'drop', { dataTransfer: { types: ['Files'], files: [PNG('c.png'), { name: '메모.txt', type: 'text/plain' }], getData: () => '' } });
    assert.ok(drop.defaultPrevented);
    await page.settle();
    assert.equal(page.status(), '바코드를 못 읽었어요. 상자 앞에서 더 가까이, 흔들리지 않게 찍어 주세요');
    assert.match(page.text('#intake-bad'), /메모.txt: 사진 파일이 아니에요/);
    await page.paste('', page.box(), [PNG('d.png')]);
    await page.paste(`UIP17PR-256 실버 ${APPLE1}`, page.box(), [PNG('e.png')]);
    assert.deepEqual(got, [['c.png'], ['d.png']]);
    assert.deepEqual(page.numbers(), [APPLE1]);
    page.fire(page.body, 'drop', { dataTransfer: { types: ['text/plain'], files: [], getData: () => APPLE2 } });
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE1, APPLE2]);
    page.fire(page.body, 'drop', { dataTransfer: { types: ['Files'], files: [{ name: '메모.txt', type: 'text/plain' }], getData: () => '' } });
    await page.settle();
    assert.equal(page.status(), '사진 파일만 넣을 수 있어요: 메모.txt');
    // 다른 글 칸에 끌어다 놓는 글은 브라우저가 그 칸에 넣게 둬요. 사진이면 그 칸에 놓아도 읽어요
    const note = page.$('#intake-note');
    for (const type of ['dragover', 'drop']) assert.ok(!page.fire(note, type, { dataTransfer: { types: ['text/plain'], files: [], getData: () => APPLE3 } }).defaultPrevented, type);
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE1, APPLE2]);
    for (const type of ['dragover', 'drop']) assert.ok(page.fire(note, type, { dataTransfer: { types: ['Files'], files: [PNG('f.png')], getData: () => '' } }).defaultPrevented, type);
    await page.settle();
    assert.deepEqual(got.at(-1), ['f.png']);
  });
});

test('photo: 사진을 못 읽는 PC면 까닭을 말하고, 서버가 못 봤으면 다시 사진을 읽지 않고 다시 물어요', async () => {
  let n = 0;
  let reads = 0;
  await withPage(server({ see: byName, 'POST /intake/photo': () => { n += 1; return n === 1 ? null : { status: 200, data: { rows: [{ brand: 'apple', number: APPLE1, raw: `S${APPLE1}`, format: 'CODE_128', gtin: null, gtin_doubt: false, code: null, code_one_colour: false }], skipped: { imei: 0, other: 0 } } }; } }), async page => {
    reader.read = async () => { throw new Error('이 PC에서는 사진을 못 읽어요'); };
    await page.paste('', page.box(), [PNG('a.png')]);
    assert.match(page.status(), /이 PC에서는 사진을 못 읽어요/);
    reader.read = async () => { reads += 1; return { photos: [[code(`S${APPLE1}`)]], failed: [] }; };
    await page.paste('', page.box(), [PNG('a.png')]);
    assert.match(page.status(), /사진은 읽었는데 번호를 못 알아봤어요/);
    // 그사이 다른 것을 찍어도 사진의 바코드를 잃지 않아요
    page.scan(APPLE2);
    await page.settle();
    assert.match(page.text('#intake-bad'), /사진 1장의 번호를 아직 못 알아봤어요/);
    await page.click(page.button('다시'));
    assert.deepEqual([page.numbers(), reads, n], [[APPLE2, APPLE1], 1, 2]);
    assert.doesNotMatch(page.text('#intake-bad'), /못 알아봤어요/);
  });
});

test('photo: 사진이 많으면 20장씩 읽고 묻고, 먼저 넣은 사진부터 차례대로 읽어요', async () => {
  const asked = [];
  const read = [];
  const h1 = hold();
  const drop = (page, names) => page.fire(page.body, 'drop', { dataTransfer: { types: ['Files'], files: names.map(PNG), getData: () => '' } });
  await withPage(server({ 'POST /intake/photo': body => { asked.push(body.photos.length); return { status: 200, data: { rows: [], skipped: { imei: 0, other: 1 } } }; } }), async page => {
    reader.read = async (files, { onProgress }) => { read.push([files[0].name, files.length]); if (read.length === 1) await h1.wait; onProgress(files.length, files.length); return { photos: files.map(() => [code('Q')]), failed: [] }; };
    drop(page, Array.from({ length: 45 }, (_, i) => `첫${i}.png`));
    drop(page, ['둘째.png']);
    await page.settle();
    assert.deepEqual(read, [['첫0.png', 20]]);
    assert.ok(page.button('사진 읽는 중 0/46'));
    h1.go();
    await page.settle();
    assert.deepEqual(read, [['첫0.png', 20], ['첫20.png', 20], ['첫40.png', 5], ['둘째.png', 1]]);
    assert.deepEqual(asked, [20, 20, 5, 1]);
    assert.equal(page.status(), '바코드는 읽었는데 폰 번호가 없어요. 일련번호(S/N) 바코드가 보이게 찍어 주세요');
  });
});

// ───────── PW-6 놓치지 않기 ─────────

const KEY = 'gp.pc.intake';
/** 새로 고침 흉내: 화면 파일을 새로 불러와요(기억은 비고 저장소만 남아요). */
let reloads = 0;
const reloaded = () => import(`../view-intake.js?again=${reloads += 1}`);
const stores = () => ({ session: storage(), local: storage() });

test('keep: 다른 화면에 다녀와도 목록과 치던 글이 남고, 돌아오면 번호를 다시 봐요', async () => {
  let inStock = true;
  const see = r => (r.number === APPLE2 && inStock ? { verdict: 'blocked', message: '창동 재고에 이미 있어요' } : byName(r));
  await withPage(server({ see }), async page => {
    await page.paste(`${TWO}\n${APPLE2}`);
    page.keys('치던 글', 180);
    page.body.replaceChildren(new FakeNode('div'));
    inStock = false;
    await page.open();
    assert.equal(page.box().value, '치던 글');
    assert.equal(page.active(), page.box());
    assert.deepEqual(page.rows().map(r => [r.number, r.off]), [[APPLE1, false], [APPLE2, false]], '그사이 풀린 번호가 계속 막혀 있어요');
    assert.equal(page.$('#intake-supplier').value, '1');
  });
});

test('keep: 새로 고쳐도 목록 · 고른 것 · 고정 · 적은 것이 그대로예요', async () => {
  const st = stores();
  await withPage(server({ see: byName, 'GET /intake/models': finder }), async page => {
    await page.paste(`총 5대\n${TWO}\n운송장 1234-5678-9012`);
    await page.paste('퀀텀9 블루 1234567 KT');
    await page.click(page.button('새 모델 만들기'));
    const inputs = page.$('.it-new').querySelectorAll('input');
    await page.write(inputs[0], '퀀텀9');
    await page.write(inputs[3], '블루');
    await page.click(page.button('이 모델로'));
    await page.choose(page.$('#intake-method'), 'quick');
  }, { stores: st });
  await withPage(server({ see: byName }), async page => {
    assert.deepEqual(page.rows().map(r => [r.number, r.model, r.carrier]), [[APPLE1, 'UIP17PR-256 (아이폰 17 프로 256G) · 실버', 'SKT'], ['1234567', '퀀텀9 · 블루', 'KT']]);
    assert.equal(page.$('#intake-method').value, 'quick');
    assert.equal(page.$('#intake-tracking').value, '123456789012');
    assert.match(page.text('#intake-bad'), /글에는 5대라고/);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake')[0].body.units[1].new_model.model_name, '퀀텀9');
  }, { stores: st, view: await reloaded() });
});

test('keep: 보내는 중에 새로 고쳐도 같은 묶음 번호로 다시 보내서 두 번 들어가지 않아요', async () => {
  const st = stores();
  let sent;
  await withPage(server({ see: byName, 'POST /intake': body => { sent = body; return new Promise(() => {}); } }), async page => {
    await page.paste(TWO);
    await page.paste(TWO2);
    await page.click(page.go());
  }, { stores: st });
  await withPage(server({ see: byName }), async page => {
    assert.deepEqual(page.rows().map(r => r.locked), [true, false], '아직 안 보낸 묶음은 풀려야 해요');
    assert.match(page.text('#intake-result'), /답을 못 받았어요/);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake')[0].body, sent);
    assert.deepEqual(page.numbers(), ['1234567']);
  }, { stores: st, view: await reloaded() });
});

test('keep: 새로 고친 뒤 거래처 목록을 못 받았으면 까닭을 말해요. 답을 못 받은 것은 그래도 다시 보낼 수 있어요', async () => {
  const st = stores();
  await withPage(server({ see: byName, 'POST /intake': () => null }), async page => {
    await page.paste(TWO);
    await page.click(page.go());
    await page.paste(TWO2);
  }, { stores: st });
  let up = false;
  await withPage(server({ see: byName, 'GET /intake/lists': () => (up ? { status: 200, data: LISTS } : null) }), async page => {
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => c.body.units.map(u => u.number)), [[APPLE1]]);
    assert.deepEqual(page.numbers(), ['1234567']);
    await page.click(page.go());
    assert.equal(page.status(), '목록을 받은 뒤에 넣을 수 있어요. [다시 받기]를 눌러 주세요');
    assert.equal(page.posts('/intake').length, 1);
    up = true;
    await page.click(page.button('다시 받기'));
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake')[1].body.supplier_id, 2, '목록을 못 받은 동안 거래처가 지워졌어요');
    assert.deepEqual(page.numbers(), []);
  }, { stores: st, view: await reloaded() });
});

test('lists: 겹쳐 받은 목록은 나중에 부른 것만 써요. 앞의 늦은 답이나 실패가 새 목록을 안 덮어요', async () => {
  for (const late of [{ status: 200, data: { ...LISTS, suppliers: [{ supplier_id: 9, name: '옛거래처', default_carrier: null }] } }, null]) {
    const h1 = hold();
    let n = 0;
    await withPage(server({ 'GET /intake/lists': async () => { n += 1; if (n > 1) return { status: 200, data: LISTS }; await h1.wait; return late; } }), async page => {
      page.open();
      await page.settle();
      await page.open();
      h1.go();
      await page.settle();
      assert.match(page.text('#intake-supplier'), /가상거래처/);
      assert.doesNotMatch(page.body.textContent, /옛거래처|목록을 못 받았어요/);
    }, { open: false });
  }
});

test('lists: 처음 목록이 오는 중에 [다시 보내기]가 들어가도 그 목록을 써요. 다시 받다가 못 받아서 목록도 [다시 받기]도 없는 화면이 되지 않아요', async () => {
  const st = stores();
  await withPage(server({ see: byName, 'POST /intake': () => null }), async page => {
    await page.paste(TWO);
    await page.click(page.go());
  }, { stores: st });
  const h1 = hold();
  let n = 0;
  const lists = async () => { n += 1; if (n > 1) return null; await h1.wait; return { status: 200, data: LISTS }; };
  await withPage(server({ see: byName, 'GET /intake/lists': lists }), async page => {
    page.open();
    await page.settle();
    await page.click(page.go());
    assert.deepEqual([page.posts('/intake').length, page.status()], [1, '1대를 넣었어요']);
    h1.go();
    await page.settle();
    await page.paste(TWO2);
    assert.deepEqual([page.numbers(), page.status()], [['1234567'], '1대를 읽었어요']);
    await page.click(page.go());
    assert.deepEqual(page.posts('/intake').map(c => c.body.units.length), [1, 1]);
  }, { stores: st, view: await reloaded(), open: false });
});

test('keep: 목록을 받기 전에 붙이거나 찍은 것도 세고, 새로 고쳐도 이어 읽어요. 글 그대로는 안 적어 둬요', async () => {
  const st = stores();
  const view = await reloaded();
  const down = { see: byName, 'GET /intake/lists': () => null };
  await withPage(server(down), async page => {
    await page.paste(`시험도매\n김가상 900101-1234567 UIP17PR-256 실버 ${APPLE1} SKT\n010-1234-5678\n서울시 가상구 시험로 12`);
    await page.paste(`거래처\t일련번호\t입고가\t통신사\n시험도매\t${APPLE2}\t1,350,000\tKT`);
    page.scan('1234567');
    page.scan(EAN);
    page.typeIn('17 프로 실버');
    await page.settle();
    assert.deepEqual(page.numbers(), []);
    assert.match(view.intakeLeft(OFFICE), /안 넣은 폰이 3대 있어요/);
    const kept = st.session.getItem(KEY);
    for (const n of [APPLE1, APPLE2, '1234567', EAN]) assert.match(kept, new RegExp(n));
    assert.doesNotMatch(kept, /900101|010-1234|서울시/);
  }, { stores: st, view });
  // 또 못 받아도 남아 있고, 받으면 붙인 차례대로 들어가요. 두 번 들어가지는 않아요
  for (const [lists, want] of [[() => null, []], [() => ({ status: 200, data: LISTS }), [APPLE1, APPLE2, '1234567']], [() => ({ status: 200, data: LISTS }), [APPLE1, APPLE2, '1234567']]]) {
    const again = await reloaded();
    await withPage(server({ see: byName, 'GET /intake/lists': lists }), async page => {
      assert.deepEqual(page.numbers(), want);
      assert.match(again.intakeLeft(OFFICE), /안 넣은 폰이 3대 있어요/);
      if (!want.length) { assert.equal(page.status(), '앞에 붙이거나 찍은 3대는 목록을 받은 뒤에 읽을게요'); return; }
      const [first, sheet] = page.rows();
      assert.deepEqual([first.model, first.carrier, sheet.carrier], ['UIP17PR-256 (아이폰 17 프로 256G) · 실버', 'SKT', 'KT']);
      assert.match(sheet.note, /입고가 1,350,000원/);
      // 이름표 없이 적힌 거래처는 목록이 있어야 알아봐서, 맞는지 봐 달라고 해요
      assert.match(page.text('#intake-bad'), /앞에 붙인 글을 이어 읽었어요. 거래처가 맞는지 봐 주세요/);
    }, { stores: st, view: again });
  }
  // 직원의 것에는 입고가를 안 적어 둬요. 뺐다는 말은 이어 읽을 때도 해요
  const mine = stores();
  await withPage(server(down), async page => {
    await page.paste(`거래처\t일련번호\t입고가\n시험도매\t${APPLE2}\t1,350,000`);
    assert.match(mine.session.getItem(KEY), new RegExp(APPLE2));
    assert.doesNotMatch(mine.session.getItem(KEY), /1,?350,?000/);
  }, { stores: mine, view: await reloaded(), session: STAFF });
  await withPage(server({ see: byName, lists: STAFF_LISTS }), async page => {
    assert.deepEqual([page.numbers(), page.status()], [[APPLE2], '1대를 읽었어요 · 입고가는 개통실이 넣어요. 빼고 읽었어요']);
    assert.doesNotMatch(page.text('#intake-bad'), /거래처가 맞는지/, '거래처가 적힌 글인데 봐 달라고 해요');
  }, { stores: mine, view: await reloaded(), session: STAFF });
});

test('keep: 목록을 적어 둘 수 없는 브라우저면 한 번 알려요. 로그인이 저절로 끝나도 같은 사람이면 이어서 하고, 로그아웃하면 없어져요', async () => {
  // 꽉 찬 저장소에는 앞서 적은 것이 남아 있어요
  const old = {};
  const full = { getItem: k => old[k] ?? null, setItem(k, v) { if (v.includes(APPLE2)) throw new Error('꽉 참'); old[k] = v; }, removeItem(k) { delete old[k]; } };
  const shut = { getItem() { throw new Error('막힘'); }, setItem() { throw new Error('막힘'); }, removeItem() { throw new Error('막힘'); } };
  for (const session of [full, shut]) {
    const view = await reloaded();
    await withPage(server({ see: byName }), async page => {
      const told = () => page.$$('.toast').filter(el => /목록을 적어 둘 수 없어요. 새로 고치거나 창을 닫으면 없어지니 먼저 넣어 주세요/.test(el.textContent)).length;
      assert.equal(told(), 0, '넣을 것이 없는데 알렸어요');
      await page.paste(TWO);
      await page.paste(TWO2);
      page.scan(APPLE2);
      await page.settle();
      const all = page.numbers();
      assert.deepEqual([told(), all.length], [1, 3]);
      view.intakeClear();
      view.intakeForget(OFFICE);
      await page.open();
      assert.deepEqual(page.numbers(), all);
      view.intakeClear();
      assert.match(view.intakeForget(), /안 넣은 폰 3대가 지워졌어요/);
      await page.open();
      assert.deepEqual(page.numbers(), []);
    }, { stores: { session, local: storage() }, view });
  }
});

test('app: 다른 탭에서 로그아웃하면 지운 폰이 몇 대인지 로그인 화면이 말해요. 서버에 못 물었으면 지우지 않아요', async () => {
  const st = stores();
  const who = { now: OFFICE };
  const h1 = hold();
  await withApp(who, { 'POST /intake': async () => { await h1.wait; return null; } }, async page => {
    await page.paste(TWO);
    await page.other('down');
    assert.match(st.session.getItem(KEY), new RegExp(APPLE1), '같은 사람인지 아직 모르는데 지웠어요');
    who.now = OFFICE;
    await page.click(page.button('다시 해 보기'));
    assert.deepEqual(page.numbers(), [APPLE1]);
    await page.other('down');
    who.now = null;
    await page.click(page.button('다시 해 보기'));
    assert.match(page.note(), /\[입고하기\]에 안 넣은 폰 1대가 지워졌어요\. 다시 붙여 주세요\./);
    assert.equal(st.session.getItem(KEY), null);
    // 같은 사람이 다른 탭에서 다시 로그인한 것이면 그대로 이어서 해요
    who.now = OFFICE;
    await page.reload();
    await page.paste(TWO);
    await page.other(OFFICE);
    assert.deepEqual([page.numbers(), page.toasts()], [[APPLE1], []]);
    // 넣는 중이었으면 들어갔을 수 있어요
    await page.click(page.go());
    await page.other(null);
    assert.match(page.note(), /안 넣은 폰 1대가 지워졌어요\. 다시 붙여 주세요\. 그 가운데 1대는 답을 못 받은 것이라, 벌써 들어갔으면 다시 붙일 때 알려 줘요/);
    h1.go();
  }, { stores: st });
});

test('app: 다른 사람이 로그인해서 앞 사람 목록을 지우면 그 자리에서 말하고, 앞 사람이 돌아왔을 때도 한 번 말해요', async () => {
  const who = { now: OFFICE };
  await withApp(who, { 'GET /intake/lists': () => ({ status: 200, data: who.now === STAFF ? STAFF_LISTS : LISTS }) }, async page => {
    await page.paste(`${TWO}\n${APPLE2}`);
    page.toasts();
    await page.other(STAFF);
    assert.deepEqual([page.numbers(), page.toasts()], [[], ['앞에 쓰던 사람이 [입고하기]에 안 넣은 폰 2대가 지워졌어요']]);
    assert.equal(page.status(), '');
    await page.other(OFFICE);
    assert.deepEqual([page.status(), page.toasts()], ['[입고하기]에 안 넣은 폰 2대가 지워졌어요. 다시 붙여 주세요', []]);
    await page.other(STAFF);
    await page.other(OFFICE);
    assert.deepEqual([page.status(), page.toasts()], ['', []]);
    // [로그아웃]을 누른 것은 물어보고 지워서 또 말하지 않아요
    await page.paste(TWO);
    await page.click(page.button('로그아웃'));
    who.now = null;
    await page.click(page.button('예'));
    assert.doesNotMatch(page.note(), /지워졌어요/);
    who.now = OFFICE;
    await page.reload();
    assert.deepEqual([page.numbers(), page.status()], [[], '']);
  });
});

test('app: 로그아웃을 서버에 못 알렸어도 지운 폰을 말하고, 안 넣은 폰이 있으면 새로 고침 · 창 닫기 전에 물어요', async () => {
  const who = { now: OFFICE };
  const h1 = hold();
  await withApp(who, { 'POST /logout': () => null, 'POST /intake': async body => { await h1.wait; return { status: 200, data: okAnswer(body) }; } }, async page => {
    const asks = () => { const ev = makeEvent('beforeunload'); window.dispatchEvent(ev); return ev.defaultPrevented; };
    assert.equal(asks(), false, '빈 목록인데 물었어요');
    await page.paste(TWO);
    assert.equal(asks(), true, '안 넣은 폰이 있는데 안 물어요');
    await page.click(page.go());
    assert.equal(asks(), true, '넣는 중인데 안 물어요');
    h1.go();
    await page.settle();
    assert.equal(asks(), false, '다 넣었는데 물어요');
    // 다른 탭의 로그아웃이 서버에 안 닿았으면 이 탭이 다시 로그아웃해요
    await page.paste(TWO2);
    page.stores.local.setItem('gp.pc.logout_pending', '1');
    await page.other(OFFICE);
    assert.match(page.note(), /로그아웃을 서버에 알리지 못했어요.*안 넣은 폰 1대가 지워졌어요/);
    assert.equal(asks(), false);
  });
});

test('keep: 다른 사람이 로그인하면 앞 사람 목록은 안 보이고 지워져요', async () => {
  const st = stores();
  await withPage(server({ see: byName }), async page => { await page.paste(COST_SHEET); }, { stores: st });
  assert.match(st.session.getItem(KEY), new RegExp(APPLE1));
  const view = await reloaded();
  await withPage(server({ see: byName, lists: STAFF_LISTS }), async page => {
    view.intakeForget(STAFF);
    assert.equal(st.session.getItem(KEY), null, '앞 사람 목록(입고가까지)이 남아 있어요');
    await page.open();
    assert.deepEqual(page.numbers(), []);
  }, { stores: st, view, session: STAFF, open: false });
  // 화면 틀이 안 불러도(다른 길로 들어와도) 앞 사람 것은 쓰지 않아요
  await withPage(server({ see: byName }), async page => { await page.paste(COST_SHEET); }, { stores: st, view: await reloaded() });
  await withPage(server({ see: byName, lists: STAFF_LISTS }), async page => {
    assert.deepEqual(page.numbers(), []);
    assert.doesNotMatch(st.session.getItem(KEY) || '', new RegExp(APPLE1));
  }, { stores: st, view: await reloaded(), session: STAFF });
});

test('keep: 로그아웃하면 지우고, 같은 사람의 로그인이 저절로 끝난 것이면 남겨요', async () => {
  const st = stores();
  const view = await reloaded();
  await withPage(server({ see: byName }), async page => {
    await page.paste(TWO);
    // 12시간이 지나 저절로 끝남: 기억만 비워요. 같은 사람이 다시 들어오면 있어요
    view.intakeClear();
    assert.equal(view.intakeForget(OFFICE), '');
    await page.open();
    assert.deepEqual(page.numbers(), [APPLE1]);
    view.intakeClear();
    assert.equal(view.intakeForget(), '[입고하기]에 안 넣은 폰 1대가 지워졌어요. 다시 붙여 주세요.', '자동 로그아웃 뒤 로그인 화면에서 말해요');
    assert.equal(view.intakeForget(), '');
    assert.equal(st.session.getItem(KEY), null);
    await page.open();
    assert.deepEqual(page.numbers(), []);
  }, { stores: st, view });
});

test('keep: 사람이 바뀐 뒤 늦게 온 답은 다음 사람 화면에도 저장소에도 안 들어가요', async () => {
  for (const [name, more, act] of [
    ['목록', h1 => { let n = 0; return { 'GET /intake/lists': async () => { n += 1; if (n === 1) await h1.wait; return { status: 200, data: n === 1 ? { ...LISTS, places: [{ place_id: 9, name: '앞사람점' }] } : STAFF_LISTS }; } }; }, async page => { await page.paste(TWO); }],
    ['보기', h1 => ({ 'POST /intake/read': async body => { await h1.wait; return { status: 200, data: { rows: body.rows.map(r => seen(r, byName(r))) } }; } }), async page => { await page.paste(TWO); }],
    ['넣기', h1 => ({ see: byName, 'POST /intake': async body => { await h1.wait; return { status: 200, data: okAnswer(body) }; } }), async page => { await page.paste(TWO); await page.click(page.go()); }],
    ['넣기 안 됨', h1 => ({ see: byName, 'POST /intake': async () => { await h1.wait; return refuse(400, 'bad_request', '앞 사람 까닭'); } }), async page => { await page.paste(TWO); await page.click(page.go()); }],
    ['모델 찾기', h1 => ({ 'GET /intake/models': async () => { await h1.wait; return { status: 200, data: { models: [M.silver] } }; } }), async page => { page.typeIn('17 프로 실버'); await page.settle(); }],
  ]) {
    const h1 = hold();
    const st = stores();
    const view = await reloaded();
    let staff = false;
    const base = more(h1);
    const route = server({ ...base, lists: LISTS });
    await withPage((m, p, b, c) => (staff && p === '/intake/lists' ? { status: 200, data: STAFF_LISTS } : route(m, p, b, c)), async page => {
      page.open();
      await page.settle();
      await act(page);
      view.intakeClear();
      view.intakeForget(STAFF);
      staff = true;
      page.session = STAFF;
      await page.open();
      const before = [page.numbers(), page.status(), page.text('#intake-result'), page.text('#intake-pin')];
      h1.go();
      await page.settle();
      assert.deepEqual([page.numbers(), page.status(), page.text('#intake-result'), page.text('#intake-pin')], before, name);
      assert.deepEqual(before[0], [], name);
      assert.match(page.text('.it-place'), /가상1호점/, name);
      assert.doesNotMatch(st.session.getItem(KEY) || '', new RegExp(APPLE1), name);
      assert.doesNotMatch(page.body.textContent, /앞 ?사람/, name);
      // 다음 사람은 그대로 쓸 수 있어요
      await page.paste(`UIP17PR-256 실버 ${APPLE3}`);
      assert.deepEqual(page.numbers(), [APPLE3], name);
    }, { stores: st, view, open: false });
  }
});

test('keep: 앞 사람의 늦은 답이 다음 사람의 같은 자리 줄이나 사진에 붙지 않아요', async () => {
  const rows = [{ brand: 'samsung', number: '1234567', raw: null, format: null, gtin: null, gtin_doubt: false, code: null, code_one_colour: false }];
  for (const bad of [null, () => null]) {
    const waits = [];
    const view = await reloaded();
    // 앞 사람의 것 둘은 안된 답으로도 늦게 와 봐요
    const answer = async data => { const h1 = hold(); const mine = waits.push(h1.go) <= 2; await h1.wait; return mine && bad ? bad() : { status: 200, data }; };
    await withPage(server({
      'POST /intake/read': body => answer({ rows: body.rows.map(r => seen(r, { model: r.number === APPLE1 ? M.orange : M.silver, how: 'name' })) }),
      'POST /intake/photo': () => answer({ rows, skipped: { imei: 0, other: 0 } }),
    }), async page => {
      view.reader.read = async () => ({ photos: [[code('1234567')]], failed: [] });
      await page.paste(`아이폰 17 ${APPLE1}`);
      await page.paste('', page.box(), [PNG('a.png')]);
      view.intakeClear();
      view.intakeForget();
      page.session = { ...OFFICE, name: '최가상' };
      await page.open();
      await page.paste(`아이폰 17 ${APPLE2}`);
      const [read1, photo1, read2] = waits;
      read1();
      photo1();
      await page.settle();
      assert.deepEqual(page.rows().map(r => [r.number, r.wait]), [[APPLE2, true]], '앞 사람의 답이 다음 사람 줄에 붙었어요');
      assert.ok(page.$('#intake-bad').hidden, '앞 사람의 사진이 다음 사람에게 보여요');
      // 앞 사람의 것이 끝났다고 다음 사람의 것을 두 번 묻지 않아요
      page.scan('1234567');
      await page.settle();
      assert.equal(page.posts('/intake/read').length, 2);
      read2();
      await page.settle();
      assert.match(page.rows()[0].model, /실버/);
    }, { view, stores: stores() });
  }
});

test('keep: 앞 사람이 친 모델 이름을 늦게 찾아도, 다음 사람이 찍은 것은 다음 사람의 모델이 정해진 뒤에 읽어요', async () => {
  const gates = [];
  const view = await reloaded();
  await withPage(server({ 'GET /intake/models': async (b, p) => { const h1 = hold(); gates.push(h1.go); await h1.wait; return finder(b, p); } }), async page => {
    page.typeIn('17 프로 256 실버');
    await page.settle();
    view.intakeClear();
    view.intakeForget();
    page.session = { ...OFFICE, name: '최가상' };
    await page.open();
    page.typeIn('17 프로 256 오렌지');
    page.scan(APPLE1);
    await page.settle();
    const [first, second] = gates;
    first();
    await page.settle();
    assert.deepEqual([page.numbers(), page.status()], [[], '모델을 찾고 있어요…'], '모델이 정해지기 전에 읽었어요');
    page.scan(APPLE2);
    await page.settle();
    assert.deepEqual(page.numbers(), []);
    second();
    await page.settle();
    assert.deepEqual(page.rows().map(r => [r.number, /오렌지/.test(r.model)]), [[APPLE1, true], [APPLE2, true]]);
  }, { view, stores: stores() });
});

test('keep: 저장소가 막힌 PC에서도 그대로 되고, 망가진 저장 글은 버려요', async () => {
  const broken = { getItem() { throw new Error('막힘'); }, setItem() { throw new Error('막힘'); }, removeItem() { throw new Error('막힘'); } };
  const view = await reloaded();
  await withPage(server({ see: byName }), async page => {
    await page.paste(TWO);
    page.body.replaceChildren(new FakeNode('div'));
    await page.open();
    assert.deepEqual(page.numbers(), [APPLE1]);
    view.intakeForget();
    await page.click(page.go());
    assert.deepEqual(page.numbers(), []);
  }, { stores: { session: broken, local: broken }, view });
  const st = stores();
  st.session.setItem(KEY, '{"v":1,"who":"office:김가상","list":{"v":1');
  st.local.setItem('gp.pc.intake_last.office:김가상', '[');
  await withPage(server({ see: byName }), async page => {
    await page.paste(TWO);
    assert.deepEqual(page.numbers(), [APPLE1]);
  }, { stores: st, view: await reloaded() });
});

test('keep: 지난번 거래처 · 통신사 · 받은 방법은 이 PC의 이 사람만 이어 써요', async () => {
  const st = stores();
  await withPage(server({ see: byName }), async page => {
    await page.paste(TWO2);
    await page.choose(page.$('#intake-method'), 'direct');
    await page.click(page.go());
  }, { stores: st });
  await withPage(server({ see: byName }), async page => {
    assert.deepEqual(['#intake-supplier', '#intake-carrier', '#intake-method'].map(id => page.$(id).value), ['2', 'KT', 'direct']);
  }, { stores: st, view: await reloaded() });
  await withPage(server({ see: byName }), async page => {
    assert.deepEqual(['#intake-supplier', '#intake-carrier', '#intake-method'].map(id => page.$(id).value), ['', '', 'parcel']);
  }, { stores: st, view: await reloaded(), session: { ...OFFICE, name: '최가상' } });
});

test('keep: 손님 줄을 잘못 붙여도 주민번호 · 전화는 서버로도 저장소로도 안 가요', async () => {
  const st = stores();
  await withPage(server({ see: byName }), async page => {
    await page.paste([
      '거래처: 가상거래처', `김가상 900101-1234567 UIP17PR-256 실버 ${APPLE1} SKT`,
      'S26 울트라 512 12345 010-1234-5678 900101-1234567 KT', '아이폰 17 QW3RT5YU 010-1234-5678',
    ].join('\n'));
    assert.deepEqual(page.numbers(), [APPLE1, '0012345']);
    assert.match(page.text('#intake-bad'), /자릿수가 달라요/);
    const kept = JSON.stringify(st.session.dump()) + JSON.stringify(st.local.dump());
    assert.match(kept, new RegExp(APPLE1));
    await page.click(page.go());
    assert.equal(page.posts('/intake')[0].body.units.length, 2);
    assert.doesNotMatch(kept + JSON.stringify(page.calls.map(c => [c.path, c.body])), /900101|1234-5678|QW3RT5YU 010/);
  }, { stores: st });
});

test('keep: 사진 파일 이름에는 손님 이름이 있을 수 있어서 화면에만 보이고 저장소에는 안 적어요', async () => {
  const st = stores();
  await withPage(server(), async page => {
    reader.read = async () => ({ photos: [], failed: [{ name: '김가상.jpg', why: '20초를 넘어 그만뒀어요' }, { name: '박가상.jpg', why: '20초를 넘어 그만뒀어요' }] });
    page.fire(page.body, 'drop', { dataTransfer: { types: ['Files'], files: [PNG('김가상.jpg'), PNG('박가상.jpg'), { name: '최가상.pdf', type: 'application/pdf' }], getData: () => '' } });
    await page.settle();
    assert.match(page.text('#intake-bad'), /최가상\.pdf: 사진 파일이 아니에요.*김가상\.jpg: 20초를.*박가상\.jpg: 20초를/);
    page.scan(APPLE1);
    await page.settle();
    assert.doesNotMatch(JSON.stringify([st.session.dump(), st.local.dump()]), /가상\.(jpg|pdf)/);
  }, { stores: st });
  // 새로 고친 뒤에도 못 읽은 것이 있었다는 것은 남아요
  await withPage(server(), async page => {
    assert.deepEqual(page.numbers(), [APPLE1]);
    assert.equal(page.$('#intake-bad').querySelectorAll('li').length, 3);
    assert.match(page.text('#intake-bad'), /파일: 사진 파일이 아니에요.*파일: 20초를/);
  }, { stores: st, view: await reloaded() });
});

test('keep: 로그아웃 전에 화면 틀이 물을 글과, 보내는 중인지를 알려 줘요', async () => {
  const st = stores();
  const h1 = hold();
  const view = await reloaded();
  let n = 0;
  await withPage(server({ see: byName, 'POST /intake': async () => { n += 1; if (n === 1) { await h1.wait; return null; } return null; } }), async page => {
    assert.deepEqual([view.intakeBusy(), view.intakeLeft(OFFICE)], [false, null]);
    await page.paste(TWO);
    assert.equal(view.intakeLeft(OFFICE), '[입고하기]에 아직 안 넣은 폰이 1대 있어요. 로그아웃하면 지워져요. 로그아웃할까요?');
    await page.click(page.go());
    assert.equal(view.intakeBusy(), true);
    h1.go();
    await page.settle();
    assert.equal(view.intakeBusy(), false);
    assert.equal(view.intakeLeft(OFFICE), '[입고하기]에 답을 못 받은 폰이 1대 있어요. 들어갔는지 모르니 [다시 보내기]를 먼저 눌러 보는 것이 좋아요. 그래도 로그아웃할까요?');
  }, { stores: st, view });
  // 읽는 중인 사진과, 읽었는데 서버가 아직 못 본 사진도 없어져요
  const [h2, photos] = [hold(), await reloaded()];
  await withPage(server({ 'POST /intake/photo': () => null }), async page => {
    photos.reader.read = async files => { await h2.wait; return { photos: files.map(() => [code(APPLE1)]), failed: [] }; };
    await page.paste('', page.box(), [PNG('a.png')]);
    for (const when of ['읽는 중', '서버가 못 봄']) {
      assert.equal(photos.intakeLeft(OFFICE), '[입고하기]에 아직 다 못 읽은 사진이 있어요. 로그아웃하면 지워져요. 로그아웃할까요?', when);
      h2.go();
      await page.settle();
    }
    await page.click(page.button('지우기', page.$('#intake-bad')));
    assert.equal(photos.intakeLeft(OFFICE), null);
  }, { view: photos });
  // 새로 고친 뒤 [입고하기]를 아직 안 열었어도 물어요. 다른 사람 것은 묻지 않아요
  const again = await reloaded();
  await withPage(server(), async () => {
    assert.match(again.intakeLeft(OFFICE), /답을 못 받은 폰이 1대/);
    assert.equal(again.intakeLeft(STAFF), null);
  }, { stores: st, view: again, open: false });
});

test('say: 못 넣는 번호라는 답이 늦게 와도, 그사이 한 말(IMEI · 다음 번호)을 지우지 않아요. 넣었다고 한 그 번호면 바꿔 말해요', async () => {
  const see = r => ([APPLE2, '1234567'].includes(r.number) ? { verdict: 'blocked', message: '창동 재고에 이미 있어요' } : {});
  const why = `${APPLE2}은(는) 못 넣어요: 창동 재고에 이미 있어요`;
  await withPage(server({ see }), async page => {
    page.scan(APPLE2);
    page.scan(IMEI);
    assert.equal(page.status(), 'IMEI는 넣지 않아요');
    await page.settle();
    assert.equal(page.status(), `IMEI는 넣지 않아요 · ${why}`);
    await page.click(page.button('비우기'));
    page.scan(APPLE2);
    page.scan(APPLE1);
    await page.settle();
    assert.equal(page.status(), `${APPLE1} 넣었어요 · 모두 2대 · ${why}`);
    await page.click(page.button('비우기'));
    // 두 대를 한꺼번에 물었어도, 마지막에 넣었다고 한 번호가 못 넣는 것이면 바꿔 말해요
    page.scan(APPLE3);
    page.scan(APPLE1);
    page.scan(APPLE2);
    await page.settle();
    assert.equal(page.status(), why);
    // 앞 번호의 답을 뒤에 붙인 다음에도, 마지막 번호가 못 넣는 것이면 "넣었어요"는 남지 않아요
    await page.click(page.button('비우기'));
    page.scan(APPLE2);
    page.scan('1234567');
    await page.settle();
    assert.equal(page.status(), '1234567은(는) 못 넣어요: 창동 재고에 이미 있어요');
  });
});

test('head: 거래처를 직접 적으려다 이름을 비워 둔 번호는 정해져 있던 번호로 세지 않아요', async () => {
  await withPage(server({ see: byName }), async page => {
    await page.paste(TWO);
    await page.choose(page.$('#intake-supplier'), 'new');
    await page.click(page.button('앞으로 넣는 것만'));
    await page.paste(`${APPLE2} SKT\n${APPLE3} SKT`);
    assert.equal(page.$('#intake-supplier').value, 'mixed');
    await page.choose(page.$('#intake-supplier'), '2');
    assert.equal(page.status(), '비어 있던 2대만 시험도매(으)로 넣었어요. 정해져 있던 1대는 그대로예요');
    assert.equal(page.text('.it-parts'), '묶음 2개로 들어가요: 가상거래처 1대 / 시험도매 2대');
    await page.click(page.button('모두 바꾸기'));
    assert.equal(page.$('#intake-supplier').value, '2');
  });
  // 모두 비어 있었으면 바뀐 번호가 없는 것이라 말하지 않아요
  await withPage(server({ see: byName }), async page => {
    await page.paste(`${APPLE2} SKT\n${APPLE3} SKT`);
    await page.choose(page.$('#intake-supplier'), 'new');
    const was = page.status();
    await page.choose(page.$('#intake-supplier'), '1');
    assert.equal(page.status(), was);
    assert.equal(page.button('앞으로 넣는 것만'), undefined);
  });
});

test('cursor: 다시 그려서 커서가 있던 단추가 없어지거나 잠기거나 숨으면 큰 칸으로 와요. 화면 밖에 있던 커서는 안 옮겨요', async () => {
  let down = true;
  const gates = [];
  const work = {
    'POST /intake/read': async body => {
      if (down) return refuse(500, 'internal', '안 돼요');
      return { status: 200, data: { rows: body.rows.map(r => seen(r)) } };
    },
    'POST /intake': async body => { await new Promise(done => gates.push(done)); return { status: 200, data: okAnswer(body) }; },
  };
  await withPage(server(work), async page => {
    const home = why => assert.equal(page.active(), page.box(), why);
    await page.paste(`${APPLE1} SKT\n${APPLE2} SKT\n아이폰 17 QW3RT5YU\n아이폰 17 QW3RT5YV`);
    assert.equal(page.$('#intake-bad').querySelector('h3').textContent, '못 읽은 줄 2개');
    down = false;
    await page.click(page.button('다시'));
    home('[다시]를 누른 뒤에 커서가 없어졌어요');
    // 지울 것이 더 있으면 다음 [지우기]에, 다 지웠으면 큰 칸에 있어요
    await page.click(page.button('지우기', page.$('#intake-bad')));
    assert.equal(page.active(), page.button('지우기', page.$('#intake-bad')));
    await page.click(page.button('지우기', page.$('#intake-bad')));
    home('[지우기]로 다 지운 뒤에 커서가 없어졌어요');
    // 단추에 커서를 둔 채 넣어도, 답을 기다리는 동안 바로 이어서 칠 수 있어요
    await page.choose(page.$('#intake-supplier'), '1');
    page.rows()[0].tr.querySelector('.it-del').focus();
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    assert.equal(gates.length, 1);
    home('줄이 잠긴 뒤에 커서가 없어졌어요');
    // 위의 메뉴에 커서가 있으면 답이 와도 그대로예요
    const menu = new FakeNode('button');
    page.body.append(menu);
    page.scan(APPLE3);
    menu.focus();
    await page.settle();
    assert.equal(page.active(), menu, '늦게 온 답이 화면 밖의 커서를 가져가요');
    gates.shift()();
    await page.settle();
  });
  await withPage(server({ lists: STAFF_LISTS }), async page => {
    await page.click(page.button('매장이 달라요'));
    assert.equal(page.active(), page.$('#intake-place'));
    await page.choose(page.$('#intake-place'), 'today');
    assert.equal(page.active(), page.box(), '매장 칸이 숨은 뒤에 커서가 없어졌어요');
  }, { session: STAFF });
});

test('hand: 다른 화면에서 붙이거나 찍은 글을 넘겨받아요. 화면을 열기 전이든 열린 뒤든 한 번만 들어가요', async () => {
  const view = await reloaded();
  await withPage(server({ see: byName }), async page => {
    view.intakeHand(TWO);
    view.intakeHand(APPLE2, 'scan');
    await page.open();
    assert.deepEqual(page.numbers(), [APPLE1, APPLE2]);
    assert.deepEqual(page.posts('/intake/read').flatMap(c => c.body.rows.map(r => r.number)), [APPLE1, APPLE2]);
    view.intakeHand(APPLE3, 'scan');
    await page.settle();
    assert.deepEqual(page.numbers(), [APPLE1, APPLE2, APPLE3]);
    await page.open();
    assert.deepEqual(page.numbers(), [APPLE1, APPLE2, APPLE3]);
    // 로그아웃하면 넘겨받은 글도 다음 사람에게 안 가요
    page.body.replaceChildren(new FakeNode('div'));
    view.intakeHand('1234567', 'scan');
    view.intakeClear();
    view.intakeForget();
    page.session = STAFF;
    await page.open();
    assert.deepEqual(page.numbers(), []);
  }, { view, stores: stores(), open: false });
});

test('hand: 다른 화면에서 붙인 그림도 넘겨받아 사진 읽기로 가요', async () => {
  const [got, view] = [[], await reloaded()];
  await withPage(server({ see: byName, 'POST /intake/photo': () => ({ status: 200, data: { rows: [{ brand: 'apple', number: APPLE1, raw: `S${APPLE1}`, format: 'CODE_128', gtin: null, gtin_doubt: false, code: null, code_one_colour: false }], skipped: { imei: 0, other: 0 } } }) }), async page => {
    view.reader.read = async files => { got.push(files.map(f => f.name)); return { photos: files.map(() => [code(`S${APPLE1}`)]), failed: [] }; };
    // 브라우저의 파일 목록(FileList)은 배열이 아니고, 붙이기가 끝나면 비어요
    const files = { 0: PNG('image.png'), length: 1, * [Symbol.iterator]() { for (let i = 0; i < this.length; i += 1) yield this[i]; } };
    view.intakeHand(files, 'photo');
    files.length = 0;
    view.intakeHand(APPLE2, 'scan');
    assert.deepEqual(got, []);
    await page.open();
    assert.deepEqual([got, page.numbers().sort()], [[['image.png']], [APPLE1, APPLE2].sort()]);
    view.intakeHand([PNG('둘.png')], 'photo');
    await page.settle();
    assert.equal(got.length, 2);
  }, { view, open: false });
});

test('빠르기: 긴 목록은 줄을 먼저 보여 주고 나서 브라우저에 적어요. 창을 닫거나 새로 고치면 그 자리에서 적어요', async () => {
  const view = await reloaded();
  await withPage(server(), async page => {
    await page.open();
    const kept = () => JSON.parse(page.stores.session.getItem('gp.pc.intake') || '{"list":{"rows":[]}}').list.rows.map(r => r.number);
    await page.paste('1234567\n7654321');
    assert.deepEqual(kept(), ['1234567', '7654321'], '짧은 목록은 바로 적어요');
    await page.paste(Array.from({ length: 300 }, (_, i) => String(3000000 + i * 3)).join('\n'));
    await page.ring();
    assert.equal(kept().length, 302);
    page.box().focus();
    page.scan('GPTEST0001');
    await page.settle();
    assert.deepEqual([page.rows().at(-1).number, kept().length], ['GPTEST0001', 302], '긴 목록을 찍을 때마다 바로 적었어요');
    await page.ring();
    assert.deepEqual([kept().length, kept().at(-1)], [303, 'GPTEST0001']);
    page.scan('GPTEST0002');
    window.dispatchEvent({ type: 'pagehide' });
    assert.deepEqual([kept().length, kept().at(-1)], [304, 'GPTEST0002'], '새로 고치기 전에 안 적었어요');
    await page.settle();
    // 새로 고쳐도 다 있어요
    await withPage(server(), async again => {
      await again.open();
      assert.deepEqual([again.rows().length, again.rows().at(-1).number], [304, 'GPTEST0002']);
    }, { view: await reloaded(), stores: page.stores });
    // 적기 전에 로그아웃하면 그 목록이 뒤늦게 다시 적히지 않아요
    page.scan('GPTEST0003');
    await page.settle();
    view.intakeForget();
    await page.ring();
    assert.equal(page.stores.session.getItem('gp.pc.intake'), null, '로그아웃한 사람의 목록이 남았어요');
  }, { view });
});

test('빠르기: 하나 더 찍을 때 안 바뀐 줄의 칸은 다시 안 건드려요. 잠기거나 못 넣는 줄이 되면 바꿔요', async () => {
  const h1 = hold();
  const route = async (method, path, body) => { if (`${method} ${path}` !== 'POST /intake') return server()(method, path, body); await h1.wait; return refuse(400, 'bad', '다시 해 주세요'); };
  await withPage(route, async page => {
    await page.open();
    await page.choose(page.$('#intake-supplier'), '1');
    await page.paste('SK 1234567\nSK 7654321');
    const [first] = page.rows();
    const sel = first.tr.querySelector('.it-carrier');
    const wrote = [];
    let now = sel.disabled;
    Object.defineProperty(sel, 'disabled', { configurable: true, get: () => now, set: v => { now = v; wrote.push(v); } });
    page.box().focus();
    page.scan('GPTEST0001');
    await page.settle();
    assert.deepEqual([page.rows().length, wrote], [3, []], '안 바뀐 줄을 다시 그렸어요');
    page.key('Enter', { ctrlKey: true });
    await page.settle();
    assert.deepEqual([wrote, page.rows()[0].locked], [[true], true], '보내는 줄을 안 잠갔어요');
    h1.go();
    await page.settle();
    assert.deepEqual([wrote, page.rows()[0].locked], [[true, false], false], '못 보낸 줄을 안 풀었어요');
  }, { view: await reloaded() });
});

test('wiring: 화면 틀이 로그아웃 · 사람 바뀜 때 [입고하기]를 비우고, 로그아웃 전에 물어요', () => {
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  const part = (from, to) => app.slice(app.indexOf(from), app.indexOf(to));
  assert.ok(part('function wipeScreen()', 'function showLogin(').includes('intakeClear();'));
  const out = part('async function logout(', 'function drawFrame(');
  assert.ok(out.indexOf('wipeScreen()') < out.indexOf('intakeForget('), '로그아웃해도 목록이 남아요');
  const ask = part('const onLogout = async () => {', "const out = h('button'");
  assert.ok(ask.indexOf('intakeBusy()') > 0 && ask.indexOf('intakeBusy()') < ask.indexOf('f0.leave'));
  assert.match(ask, /const left = intakeLeft\(session\);\s*if \(left && !\(await askYes\(left\)\)\) return;\s*if \(frame !== f0 \|\| intakeBusy\(\)\) return;/);
});
