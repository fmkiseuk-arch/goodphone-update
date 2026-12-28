// 관리자 화면([설정] · [자료])을 가짜 화면 · 가짜 fetch로 눌러 봐요(설치 전 점검: 적던 것을 잃지 않게). 진짜 서버는 부르지
// 않아요. 값은 모두 지어낸 것이에요(가상직원, 가상매장, 가상대리점).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderSettings } from '../view-settings.js';
import { renderSalesData } from '../view-salesdata.js';
import { priceDirty, priceDraftClear } from '../view-price.js';

/** 선택자 한 마디('tag', '.cls', '#id', '[data-x]', '[data-x="v"]', ':last-child')가 맞는지. */
function matchOne(node, sel) {
  if (node.tag === '#text') return false;
  const m = sel.match(/^([a-z0-9]*)((?:[.#][\w-]+|\[[\w-]+(?:="[^"]*")?\]|:last-child)*)$/);
  if (!m) throw new Error(`가짜 화면이 모르는 선택자예요: ${sel}`);
  if (m[1] && node.tag !== m[1]) return false;
  for (const part of m[2].match(/[.#][\w-]+|\[[^\]]+\]|:last-child/g) || []) {
    if (part[0] === '.' && !node.classList.contains(part.slice(1))) return false;
    if (part[0] === '#' && node.attrs.id !== part.slice(1)) return false;
    if (part === ':last-child') {
      const kids = node.parent ? node.parent.kids.filter(k => k.tag !== '#text') : [];
      if (kids[kids.length - 1] !== node) return false;
    }
    if (part[0] === '[') {
      const [, name, value] = part.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
      if (!(name in node.attrs) || (value !== undefined && node.attrs[name] !== value)) return false;
    }
  }
  return true;
}

/** 'a b'(후손)와 'a, b'까지 보는 선택자. */
function matches(node, selector) {
  return selector.split(',').some(one => {
    const parts = one.trim().split(/\s+/);
    if (!matchOne(node, parts.pop())) return false;
    let at = node.parent;
    while (parts.length) {
      while (at && !matchOne(at, parts[parts.length - 1])) at = at.parent;
      if (!at) return false;
      parts.pop();
      at = at.parent;
    }
    return true;
  });
}

/** 가짜 화면 마디(요소 · 글). 브라우저처럼 select의 값은 고른 줄이고, 문서(body)에 붙었는지도 알아요. */
class FakeNode {
  constructor(tag, text = null) {
    this.tag = tag;
    this.text = text;
    this.kids = [];
    this.attrs = {};
    this.handlers = {};
    this.parent = null;
    // 고르기 줄(option)은 값을 적지 않았을 때만 글이 값이에요(빈 값은 빈 값이에요).
    this.own = tag === 'option' ? null : '';
    this.checked = false;
    this.selected = false;
    this.disabled = false;
    this.hidden = false;
    this.open = false;
    this.style = {};
    const node = this;
    this.classList = {
      contains: name => (node.attrs.class || '').split(/\s+/).includes(name),
      add: name => node.classList.toggle(name, true),
      remove: name => node.classList.toggle(name, false),
      toggle(name, on) {
        const list = (node.attrs.class || '').split(/\s+/).filter(x => x && x !== name);
        if (on) list.push(name);
        node.attrs.class = list.join(' ');
      },
    };
    this.dataset = new Proxy({}, {
      get: (_, key) => node.attrs[`data-${String(key).replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`],
    });
  }
  get tagName() { return this.tag.toUpperCase(); }
  get id() { return this.attrs.id || ''; }
  set id(v) { this.attrs.id = String(v); }
  get options() { return this.all().filter(k => k.tag === 'option'); }
  get value() {
    if (this.tag === 'option') return this.own ?? this.textContent;
    if (this.tag !== 'select') return this.own;
    const list = this.options;
    return (list.find(o => o.selected) || list[0] || { value: '' }).value;
  }
  set value(v) {
    if (this.tag === 'select') for (const o of this.options) o.selected = o.value === String(v);
    else this.own = String(v);
  }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return this.attrs[key] ?? null; }
  removeAttribute(key) { delete this.attrs[key]; }
  addEventListener(type, fn) { (this.handlers[type] ||= []).push(fn); }
  dispatchEvent(ev) {
    for (const fn of this.handlers[ev.type] || []) fn(ev);
    if (ev.bubbles && this.parent) this.parent.dispatchEvent(ev);
    return true;
  }
  appendChild(kid) {
    if (kid.parent) kid.parent.removeChild(kid);
    kid.parent = this;
    this.kids.push(kid);
    return kid;
  }
  append(...kids) {
    for (const kid of kids) this.appendChild(kid instanceof FakeNode ? kid : new FakeNode('#text', String(kid)));
  }
  prepend(kid) {
    if (kid.parent) kid.parent.removeChild(kid);
    kid.parent = this;
    this.kids.unshift(kid);
  }
  removeChild(kid) {
    this.kids = this.kids.filter(k => k !== kid);
    kid.parent = null;
    return kid;
  }
  remove() { if (this.parent) this.parent.removeChild(this); }
  replaceWith(kid) {
    const p = this.parent;
    if (!p) return;
    if (kid.parent) kid.parent.removeChild(kid);
    kid.parent = p;
    p.kids[p.kids.indexOf(this)] = kid;
    this.parent = null;
  }
  replaceChildren(...kids) {
    for (const kid of [...this.kids]) this.removeChild(kid);
    this.append(...kids);
  }
  get childNodes() { return [...this.kids]; }
  get firstChild() { return this.kids[0] ?? null; }
  get isConnected() {
    let at = this;
    while (at.parent) at = at.parent;
    return at === globalThis.document.body;
  }
  contains(node) {
    for (let at = node; at; at = at.parent) if (at === this) return true;
    return false;
  }
  get textContent() { return this.text !== null ? this.text : this.kids.map(k => k.textContent).join(''); }
  set textContent(value) {
    if (this.tag === '#text') {
      this.text = String(value);
      return;
    }
    this.replaceChildren(...(String(value) === '' ? [] : [String(value)]));
  }
  focus() { this.focused = true; }
  select() {}
  click() {}
  /** 화면 안으로 불러온 때의 글이에요. */
  scrollIntoView() { this.shown = this.textContent; }
  /** 창(높이 800px)에서의 자리. 시험이 box를 바꾸지 않으면 화면 안이에요. */
  getBoundingClientRect() { return this.box || { top: 0, bottom: 20 }; }
  getContext() { return { measureText: () => ({ width: 0 }) }; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  all() { return this.kids.flatMap(k => [k, ...k.all()]); }
  querySelectorAll(sel) { return this.all().filter(n => matches(n, sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}

/** 가짜 화면에서 `work(page)`를 돌려요. `route(method, path, body)` → `{status, data}`(약속이어도 돼요). */
async function withPage(route, work) {
  const keep = {
    document: globalThis.document, Node: globalThis.Node, fetch: globalThis.fetch, setTimeout: globalThis.setTimeout,
    window: globalThis.window,
  };
  const body = new FakeNode('body');
  const calls = [];
  globalThis.document = {
    body,
    createElement: tag => new FakeNode(tag),
    createElementNS: (_, tag) => new FakeNode(tag),
    createTextNode: text => new FakeNode('#text', text),
    getElementById: id => body.querySelector(`#${id}`),
  };
  globalThis.Node = FakeNode;
  globalThis.window = { innerHeight: 800, dispatchEvent() {}, addEventListener() {} };
  globalThis.fetch = async (url, init) => {
    const sent = init.body === undefined ? undefined : JSON.parse(init.body);
    const path = url.replace('/pc/api', '');
    calls.push({ method: init.method, path, body: sent });
    const r = await route(init.method, path, sent);
    return {
      ok: r.status >= 200 && r.status < 300, status: r.status, headers: { get: () => null },
      json: async () => structuredClone(r.data),
    };
  };
  // 4초 글(toast) · 10초마다 보기는 돌리지 않아요.
  globalThis.setTimeout = () => 0;
  try {
    const root = new FakeNode('div');
    body.append(root);
    const fire = (el, type) => el.dispatchEvent({ type, bubbles: true, target: el, currentTarget: el, preventDefault() {} });
    const page = {
      root,
      body,
      calls,
      /** 보낸 요청(GET 빼고). */
      sends: () => calls.filter(c => c.method !== 'GET'),
      one: sel => {
        const el = root.querySelector(sel);
        assert.ok(el, `${sel}이(가) 화면에 없어요`);
        return el;
      },
      /** inside 안의 그 글의 단추(마지막 것). */
      button: (text, inside = root) => inside.all().filter(el => el.tag === 'button' && el.textContent === text).pop(),
      dialogs: () => body.kids.filter(el => el.tag === 'dialog'),
      toasts: () => body.kids.filter(el => el.attrs.class === 'toast').map(el => el.textContent),
      /** 단추를 눌러요. 누른 일이 끝나는 약속을 돌려줘요(물음 창이 뜨면 답할 때까지 끝나지 않아요). */
      click: el => {
        assert.ok(el, '누를 단추가 없어요');
        const ev = { type: 'click', currentTarget: el, target: el, preventDefault() {} };
        return Promise.all((el.handlers.click || []).map(fn => fn(ev)));
      },
      type: (el, text) => {
        el.value = text;
        fire(el, 'input');
      },
      check: (el, on) => {
        el.checked = on;
        fire(el, 'change');
      },
      pick: (el, value) => {
        el.value = value;
        fire(el, 'change');
      },
      /** 기다리는 일(약속)을 모두 돌려요. */
      settle: async () => {
        for (let i = 0; i < 40; i += 1) await new Promise(done => setImmediate(done));
      },
      /** 떠 있는 물음 창에 답해요. */
      answer: async text => {
        const [dlg] = body.kids.filter(el => el.tag === 'dialog');
        assert.ok(dlg, '묻는 창이 없어요');
        await page.click(page.button(text, dlg));
        await page.settle();
      },
    };
    await work(page);
  } finally {
    Object.assign(globalThis, keep);
  }
}

const OFF = { status: 503, data: { error: { code: 'not_active', message: '서버가 준비되지 않았어요' } } };

/** 그 요청의 답을 붙들어요(느린 서버). 돌려준 함수를 부르면 그때 답해요. */
function hold(db, method, path) {
  let release;
  const held = new Promise(done => { release = done; });
  db.before = async (m, p) => {
    if (m === method && p.split('?')[0] === path) await held;
  };
  return release;
}

// ── [설정] ─────────────────────────────────────────────────────────────────

/** 지어낸 [설정] 서버. db를 고치면 다음 답이 바뀌어요. fail(method, path)가 참이면 그 요청만 503이에요. */
function settingsServer(change = {}) {
  const db = {
    settings: {
      office_names: ['가상직원1'], payment_methods: ['여신', '현금'], carriers: ['SKT', 'KT'], min_app_version: '0.7.0',
      admin_idle_logout: true, office_staff_idle_logout: false, idle_logout_minutes: 30, app_hide_recents: false,
    },
    roster: { staff: [{ name: '가상직원1' }, { name: '가상직원2' }, { name: '가상직원3' }], fetched_at: null },
    places: [{ place_id: 1, name: '가상매장', sort: 1, active: true }],
    ledger: { set: true, tab: '굳폰', key: 'ok' },
    devices: [],
    aliases: [],
    unmapped: [],
    before: async () => {},
    fail: () => false,
    ...change,
  };
  const route = async (method, path, sent) => {
    await db.before(method, path, sent);
    if (db.fail(method, path)) return OFF;
    if (path === '/settings' && method === 'GET') return { status: 200, data: db.settings };
    if (path === '/settings' && method === 'PATCH') {
      Object.assign(db.settings, sent);
      return { status: 200, data: db.settings };
    }
    if (path === '/roster' && method === 'GET') return { status: 200, data: db.roster };
    if (path === '/roster/refresh') return { status: 200, data: { ended: 0 } };
    if (path === '/places' && method === 'GET') return { status: 200, data: { places: db.places } };
    if (path === '/places' && method === 'POST') {
      db.places.push({ place_id: db.places.length + 1, name: sent.name, sort: db.places.length + 1, active: true });
      return { status: 200, data: db.places.at(-1) };
    }
    const place = method === 'PATCH' && db.places.find(p => path === `/places/${p.place_id}`);
    if (place) return { status: 200, data: Object.assign(place, sent) };
    if (path === '/place-aliases' && method === 'GET') return { status: 200, data: { aliases: db.aliases, unmapped: db.unmapped } };
    if (path === '/place-aliases') {
      db.aliases = db.aliases.filter(a => a.store !== sent.store);
      db.unmapped = db.unmapped.filter(store => store !== sent.store);
      if (sent.place_id !== null) db.aliases.push(sent);
      return { status: 200, data: {} };
    }
    if (path === '/devices') return { status: 200, data: { devices: db.devices } };
    if (path.startsWith('/devices/')) return { status: 200, data: {} };
    if (path === '/ledger' && method === 'GET') return { status: 200, data: db.ledger };
    if (path === '/ledger') {
      Object.assign(db.ledger, { set: true, tab: sent.tab });
      return { status: 200, data: { missing: [] } };
    }
    if (path === '/ledger/key' || path === '/ledger/key/put') return { status: 200, data: {} };
    throw new Error(`모르는 요청이에요: ${method} ${path}`);
  };
  return { db, route };
}

/** [설정]을 띄워요. page.leave()는 화면이 맡긴 '저장 안 한 줄 수'예요. */
async function settingsPage(server, work) {
  await withPage(server.route, async page => {
    page.leave = null;
    await renderSettings(page.root, {
      session: { role: 'admin', public_url: null }, refreshTitle() {}, go() {}, setLeave: fn => { page.leave = fn; },
    });
    await page.settle();
    await work(page);
  });
}

/** 그 칸이 든 [저장]. */
function saveOf(page, sel) {
  let at = page.one(sel).parent;
  while (at && !page.button('저장', at)) at = at.parent;
  return at.all().find(el => el.tag === 'button' && el.textContent === '저장');
}

test('settings_saving_one_list_keeps_the_other_box', async () => {
  // PCADMIN-5 · HANDOFFICE-3: ②의 [저장]은 그 칸만 보내요. 옆 칸에 적던 글은 그대로 남고, 저장한 칸은 저장된 목록이에요.
  const server = settingsServer();
  await settingsPage(server, async page => {
    page.type(page.one('#set-carriers'), 'SKT\nKT\n가상통신');
    page.type(page.one('#set-payments'), ' 여신 \n현금\n\n가상결제');
    assert.equal(page.leave(), 2);
    await page.click(saveOf(page, '#set-payments'));
    await page.settle();
    assert.deepEqual(page.sends(), [{ method: 'PATCH', path: '/settings', body: { payment_methods: ['여신', '현금', '가상결제'] } }]);
    assert.deepEqual(page.toasts(), ['저장했어요']);
    assert.equal(page.one('#set-carriers').value, 'SKT\nKT\n가상통신', '옆 칸에 적던 글이 사라졌어요');
    assert.equal(page.one('#set-payments').value, '여신\n현금\n가상결제', '저장한 칸은 저장된 목록이에요');
    assert.equal(page.leave(), 1, '옆 칸만 아직 저장 안 했어요');
    await page.click(saveOf(page, '#set-carriers'));
    await page.settle();
    assert.deepEqual(server.db.settings.carriers, ['SKT', 'KT', '가상통신']);
    assert.equal(page.leave(), 0, '모두 저장했으면 묻지 않아요');
  });
});

test('settings_list_typed_while_saving_stays', async () => {
  // 저장하는 사이 같은 칸에 더 적은 글도 지우지 않아요(아직 저장 안 한 것으로 세요).
  const server = settingsServer();
  let release;
  const held = new Promise(done => { release = done; });
  const route = async (method, path, sent) => {
    if (method === 'PATCH') await held;
    return server.route(method, path, sent);
  };
  await settingsPage({ ...server, route }, async page => {
    const box = page.one('#set-payments');
    page.type(box, '여신\n현금\n가상결제');
    const saving = page.click(saveOf(page, '#set-payments'));
    await page.settle();
    page.type(box, '여신\n현금\n가상결제\n가상할부');
    release();
    await saving;
    await page.settle();
    assert.deepEqual(server.db.settings.payment_methods, ['여신', '현금', '가상결제']);
    assert.equal(page.one('#set-payments').value, '여신\n현금\n가상결제\n가상할부');
    assert.equal(page.leave(), 1);
  });
});

test('settings_list_other_window_saved_first_is_told_and_text_stays', async () => {
  // SEAMPC-6: 두 창에서 [설정]을 열어 두고 ②에 한 줄씩 더하면, 나중 [저장]이 앞 창이 더한 줄을 말없이 지웠어요. 보내기 바로 앞에 다시 읽어
  // 견줘서, 다르면 보내지 않고 알려요. 적던 글은 그대로고, 다시 열어 더하면 둘 다 남아요. 내가 보낸 것은 다른 곳으로 보지 않아요.
  const CHANGED = '다른 곳에서 먼저 저장했어요. 이 칸을 적어 둔 뒤 화면을 다시 열어 주세요';
  const server = settingsServer();
  await settingsPage(server, async page => {
    const save = async sel => {
      const before = page.toasts().length;
      await page.click(saveOf(page, sel));
      await page.settle();
      return page.toasts().slice(before);
    };
    page.type(page.one('#set-carriers'), 'SKT\nKT\n가상통신 둘');
    server.db.settings.carriers = ['SKT', 'KT', '가상통신 하나'];
    assert.deepEqual(await save('#set-carriers'), [CHANGED]);
    assert.deepEqual(page.sends(), [], '앞 창이 더한 통신사를 지우는 것을 보냈어요');
    assert.equal(page.one('#set-carriers').value, 'SKT\nKT\n가상통신 둘', '적던 글이 사라졌어요');
    assert.equal(page.leave(), 1);
    // 그 칸만 막아요. 견줄 값을 못 읽으면 보내지 않고 까닭을 알려요.
    page.type(page.one('#set-payments'), '여신\n현금\n가상결제');
    server.db.fail = method => method === 'GET';
    assert.deepEqual(await save('#set-payments'), [OFF.data.error.message]);
    assert.deepEqual(page.sends(), []);
    // 서버는 저장했는데 답만 못 받았으면 다시 눌러 저장돼요.
    server.db.fail = () => false;
    let lost = true;
    globalThis.fetch = (before => async (url, init) => {
      const r = await before(url, init);
      if (init.method !== 'PATCH' || !lost) return r;
      lost = false;
      throw new TypeError('끊겼어요');
    })(globalThis.fetch);
    assert.notDeepEqual(await save('#set-payments'), ['저장했어요']);
    assert.deepEqual(server.db.settings.payment_methods, ['여신', '현금', '가상결제']);
    page.type(page.one('#set-payments'), '여신\n현금\n가상결제\n가상할부');
    assert.deepEqual(await save('#set-payments'), ['저장했어요'], '답을 못 받은 내 저장을 다른 곳에서 저장했다고 해요');
    page.type(page.one('#set-payments'), '여신\n현금');
    assert.deepEqual(await save('#set-payments'), ['저장했어요'], '방금 내가 저장한 것을 다른 곳에서 저장했다고 해요');
    assert.deepEqual(server.db.settings.payment_methods, ['여신', '현금']);
    // 저장하는 사이 또 눌러도 한 번만 보내고, 헛말이 뜨지 않아요.
    page.type(page.one('#set-payments'), '여신\n현금\n가상할부');
    const release = hold(server.db, 'PATCH', '/settings');
    const [sent, said] = [page.sends().length, page.toasts().length];
    const runs = [page.click(saveOf(page, '#set-payments')), page.click(saveOf(page, '#set-payments'))];
    await page.settle();
    release();
    await Promise.all(runs);
    await page.settle();
    assert.equal(page.sends().length, sent + 1);
    assert.deepEqual(page.toasts().slice(said), ['저장했어요']);
  });
  await settingsPage(server, async page => {
    assert.equal(page.one('#set-carriers').value, 'SKT\nKT\n가상통신 하나');
    page.type(page.one('#set-carriers'), 'SKT\nKT\n가상통신 하나\n가상통신 둘');
    await page.click(saveOf(page, '#set-carriers'));
    await page.settle();
    assert.deepEqual(page.toasts(), ['저장했어요']);
    assert.deepEqual(server.db.settings.carriers, ['SKT', 'KT', '가상통신 하나', '가상통신 둘']);
  });
});

test('settings_changes_made_while_saving_stay_unsaved', async () => {
  // PCADMIN-5: ③ · ⑨ · ⑩도 [저장]의 답을 기다리는 사이 더 바꾼 칸은 그대로 남고, 저장 안 한 것으로 세요(전에는 다시 그려서 말없이
  // 옛 값으로 돌아갔어요).
  const server = settingsServer();
  await settingsPage(server, async page => {
    const saveHeld = async (sel, more) => {
      const release = hold(server.db, 'PATCH', '/settings');
      const saving = page.click(saveOf(page, sel));
      await page.settle();
      more();
      release();
      await saving;
      await page.settle();
    };
    // ③
    page.type(page.one('#set-min-version'), '0.7.1');
    await saveHeld('#set-min-version', () => page.type(page.one('#set-min-version'), '0.7.2'));
    assert.equal(server.db.settings.min_app_version, '0.7.1');
    assert.equal(page.one('#set-min-version').value, '0.7.2', '저장하는 사이 고친 판이 옛 값으로 돌아갔어요');
    assert.equal(page.leave(), 1);
    // ⑨: 시간을 저장하는 사이 관리자 칸을 껐어요.
    page.pick(page.one('#set-idle-minutes'), '60');
    await saveHeld('#set-idle-minutes', () => page.check(page.one('#set-idle-logout'), false));
    assert.equal(server.db.settings.idle_logout_minutes, 60);
    assert.equal(server.db.settings.admin_idle_logout, true);
    assert.equal(page.one('#set-idle-logout').checked, false, '저장하는 사이 끈 칸이 도로 켜졌어요');
    assert.equal(page.one('#set-idle-minutes').value, '60');
    assert.equal(page.leave(), 2, '③과 ⑨의 관리자 칸이에요');
    // ⑩
    page.check(page.one('#set-hide-recents'), true);
    await saveHeld('#set-hide-recents', () => page.check(page.one('#set-hide-recents'), false));
    assert.equal(server.db.settings.app_hide_recents, true);
    assert.equal(page.one('#set-hide-recents').checked, false, '저장하는 사이 끈 칸이 도로 켜졌어요');
    assert.equal(page.leave(), 3);
    // 마저 저장하면 남는 것이 없어요.
    for (const sel of ['#set-min-version', '#set-idle-logout', '#set-hide-recents']) {
      await page.click(saveOf(page, sel));
      await page.settle();
    }
    assert.equal(server.db.settings.min_app_version, '0.7.2');
    assert.equal(server.db.settings.admin_idle_logout, false);
    assert.equal(server.db.settings.app_hide_recents, false);
    assert.equal(page.leave(), 0);
  });
});

test('settings_place_typed_while_saving_stays', async () => {
  // PCADMIN-5: ④ 위치의 [저장] 답을 기다리는 사이 그 줄에 더 적은 칸은 그대로예요(적던 칸도 그 칸이라 커서가 빠지지 않아요).
  const server = settingsServer();
  await settingsPage(server, async page => {
    const name = page.one('input[data-field="name"]');
    const sort = page.one('tr[data-place="1"] input.money');
    page.type(name, ' 가상매장2 ');
    const release = hold(server.db, 'PATCH', '/places/1');
    const saving = page.click(saveOf(page, 'input[data-field="name"]'));
    await page.settle();
    page.type(sort, '7');
    release();
    await saving;
    await page.settle();
    assert.deepEqual(page.sends().at(-1).body, { name: '가상매장2' });
    assert.equal(page.one('tr[data-place="1"] input.money').value, '7', '저장하는 사이 적은 순서가 옛 값으로 돌아갔어요');
    assert.equal(page.one('input[data-field="name"]').value, '가상매장2', '저장한 칸은 저장된 글이에요');
    assert.ok(page.one('tr[data-place="1"] input.money') === sort, '적던 칸이 새 칸으로 바뀌어 커서가 빠져요');
    assert.equal(page.leave(), 1);
    assert.equal(page.one('p.dirty-note').textContent, '저장 안 한 줄 1개');
    // 같은 칸을 더 고쳐도 남아요. 다음 [저장]은 남은 것만 보내요.
    const again = hold(server.db, 'PATCH', '/places/1');
    const second = page.click(saveOf(page, 'input[data-field="name"]'));
    await page.settle();
    page.type(name, '가상매장3');
    again();
    await second;
    await page.settle();
    assert.deepEqual(page.sends().at(-1).body, { sort: 7 });
    assert.equal(name.value, '가상매장3');
    assert.equal(page.leave(), 1);
    await page.click(saveOf(page, 'input[data-field="name"]'));
    await page.settle();
    assert.deepEqual(page.sends().at(-1).body, { name: '가상매장3' });
    assert.equal(page.leave(), 0, '모두 저장했으면 묻지 않아요');
    assert.equal(page.one('p.dirty-note').textContent, '');
    // 그사이 다른 PC에서 바꾼 순서 · 쓰기는 저장된 값으로 보여요(손대지 않은 칸을 저장 안 한 것으로 세지 않아요).
    Object.assign(server.db.places[0], { sort: 3, active: false });
    page.type(name, '가상매장4');
    await page.click(saveOf(page, 'input[data-field="name"]'));
    await page.settle();
    assert.equal(sort.value, '3');
    assert.equal(page.one('tr[data-place="1"] input[type="checkbox"]').checked, false, '다른 PC에서 끈 쓰기가 켜진 채로 보여요');
    assert.equal(page.leave(), 0, '손대지 않은 칸인데 저장 안 한 것으로 세요');
  });
});

test('settings_new_place_adds_its_row_and_keeps_what_was_typed', async () => {
  // PCADMIN-5: ④ [새 위치]는 만든 줄만 맨 아래에 더해요. 적던 줄도, 답을 기다리는 사이 적은 줄도 그대로라서 '사라져요'라고 묻지 않아요
  // (전에는 표를 다시 그려서, 기다리는 사이 적은 이름이 말없이 사라졌어요). 못 만들었을 때도 적던 그대로예요.
  const server = settingsServer({ aliases: [{ store: '가상출퇴근', place_id: 1 }] });
  await settingsPage(server, async page => {
    const names = () => page.root.querySelectorAll('tr[data-place] input[data-field="name"]');
    const [first] = names();
    // [새 위치] → 이름을 적고 [확인]. 답이 오기 전에 첫 줄에 typed를 더 적어요.
    const make = async (name, typed) => {
      const release = hold(server.db, 'POST', '/places');
      const making = page.click(page.button('새 위치'));
      await page.settle();
      const [dlg] = page.dialogs();
      assert.equal(dlg.querySelector('p.ask-title').textContent, '위치 이름', '잃을 것이 없는데 물어요');
      dlg.querySelector('#ask-text').value = name;
      await page.answer('확인');
      page.type(first, typed);
      release();
      await making;
      await page.settle();
    };
    page.type(first, '적던 이름');
    await make('가상새매장', '적던 이름 둘');
    assert.deepEqual(page.sends(), [{ method: 'POST', path: '/places', body: { name: '가상새매장' } }]);
    assert.deepEqual(page.toasts(), ['새 위치를 만들었어요']);
    assert.deepEqual(names().map(el => el.value), ['적던 이름 둘', '가상새매장'], '만드는 사이 적은 이름이 사라졌어요');
    assert.ok(names()[0] === first, '적던 칸이 새 칸으로 바뀌어 커서가 빠져요');
    assert.equal(page.leave(), 1);
    assert.equal(page.one('p.dirty-note').textContent, '저장 안 한 줄 1개');
    // ⑤ 매장 짝에서 새 위치를 바로 고를 수 있어요(전에는 [설정]을 다시 열어야 보였어요).
    const pair = page.root.querySelectorAll('tr').find(tr => tr.textContent.includes('가상출퇴근')).querySelector('select');
    assert.ok(pair.options.some(o => o.textContent === '가상새매장'), `⑤에 새 위치가 없어요: ${pair.options.map(o => o.textContent)}`);
    // 새 줄도 그 줄만 저장돼요.
    page.type(names()[1], '가상새매장2');
    await page.click(page.button('저장', page.one('tr[data-place="2"]')));
    await page.settle();
    assert.deepEqual(page.sends().at(-1), { method: 'PATCH', path: '/places/2', body: { name: '가상새매장2' } });
    // 못 만들었으면(이미 있는 이름 …) 까닭만 알려요.
    server.db.fail = method => method === 'POST';
    await make('가상새매장2', '적던 이름 셋');
    assert.equal(page.toasts().at(-1), OFF.data.error.message);
    assert.deepEqual(names().map(el => el.value), ['적던 이름 셋', '가상새매장2']);
    assert.equal(page.leave(), 1);
  });
});

test('settings_failed_save_keeps_what_was_typed', async () => {
  // PCADMIN-5: 저장이 실패하면(인터넷 끊김 · 서버가 거절) 글만 알리고 칸은 그대로 둬요. 전에는 마디를 다시 그려서 적던 것이
  // 사라지고, 끊겨 있으면 칸과 단추까지 없어졌어요.
  const server = settingsServer();
  await settingsPage(server, async page => {
    server.db.fail = () => true;
    page.type(page.one('#set-payments'), '여신\n현금\n가상결제');
    page.type(page.one('#set-carriers'), 'SKT\nKT\n가상통신');
    page.type(page.one('#set-min-version'), '0.7.1');
    page.check(page.one('input[data-office="가상직원2"]'), true);
    page.pick(page.one('#set-idle-minutes'), '60');
    page.check(page.one('#set-hide-recents'), true);
    for (const sel of ['#set-payments', '#set-carriers', '#set-min-version', 'input[data-office="가상직원2"]', '#set-idle-minutes', '#set-hide-recents']) {
      await page.click(saveOf(page, sel));
      await page.settle();
    }
    assert.equal(page.one('#set-payments').value, '여신\n현금\n가상결제');
    assert.equal(page.one('#set-carriers').value, 'SKT\nKT\n가상통신');
    assert.equal(page.one('#set-min-version').value, '0.7.1');
    assert.equal(page.one('input[data-office="가상직원2"]').checked, true);
    assert.equal(page.one('#set-idle-minutes').value, '60');
    assert.equal(page.one('#set-hide-recents').checked, true);
    assert.equal(page.toasts().length, 6);
    assert.ok(page.toasts().every(t => t === OFF.data.error.message), page.toasts().join(' / '));
    assert.equal(page.root.querySelector('p.error'), null);
    assert.equal(page.leave(), 6);
    // 다시 되면 적어 둔 그대로 저장돼요.
    server.db.fail = () => false;
    await page.click(saveOf(page, '#set-min-version'));
    await page.settle();
    assert.equal(server.db.settings.min_app_version, '0.7.1');
    assert.equal(page.leave(), 5);
  });
});

test('settings_registers_unsaved_count_for_menu_leave', async () => {
  // PCADMIN-4 · HANDOFFICE-2: 저장 안 한 것을 세어 맡겨요(메뉴 · [로그아웃] · 창 닫기 때 물어요). 되돌려 적으면 세지 않아요.
  const server = settingsServer();
  await settingsPage(server, async page => {
    assert.equal(typeof page.leave, 'function');
    assert.equal(page.leave(), 0);
    const name = page.one('tr[data-place="1"]').querySelector('input[data-field="name"]');
    page.type(name, '가상매장2');
    assert.equal(page.leave(), 1);
    assert.equal(page.one('p.dirty-note').textContent, '저장 안 한 줄 1개');
    await page.click(saveOf(page, 'input[data-field="name"]'));
    await page.settle();
    assert.equal(page.leave(), 0, '저장한 줄은 세지 않아요');
    const both = [
      () => page.type(page.one('#set-payments'), '여신'), () => page.type(page.one('#set-payments'), '여신\n현금\n'),
      () => page.type(page.one('#set-min-version'), '0.8.0'), () => page.type(page.one('#set-min-version'), '0.7.0'),
      () => page.check(page.one('input[data-office="가상직원2"]'), true), () => page.check(page.one('input[data-office="가상직원2"]'), false),
      () => page.type(page.one('#ledger-link'), '가상 장부 링크'), () => page.type(page.one('#ledger-link'), ''),
      () => page.type(page.one('#ledger-tab'), '2026판매'), () => page.type(page.one('#ledger-tab'), '굳폰'),
      () => page.check(page.one('#set-idle-office'), true), () => page.check(page.one('#set-idle-office'), false),
      () => page.pick(page.one('#set-idle-minutes'), '60'), () => page.pick(page.one('#set-idle-minutes'), '30'),
      () => page.check(page.one('#set-hide-recents'), true), () => page.check(page.one('#set-hide-recents'), false),
    ];
    both.forEach((change, i) => {
      change();
      assert.equal(page.leave(), i % 2 === 0 ? 1 : 0, `${i}번째: ${change}`);
    });
    // 비밀번호 칸은 세지 않아요(남겨 둘 값이 아니에요).
    page.type(page.one('#ledger-pin'), '000000');
    assert.equal(page.leave(), 0);
  });
  // 맡길 곳이 없어도(옛 틀 · 시험) 그려요.
  await withPage(settingsServer().route, async page => {
    await renderSettings(page.root, { session: { role: 'admin', public_url: null } });
    await page.settle();
    assert.equal(page.root.querySelector('p.error'), null);
  });
});

test('settings_ledger_failure_keeps_link_and_tab', async () => {
  // PCADMIN-5: ⑧에서 [연결]이 실패하면 링크만이 아니라 탭도 적은 그대로예요(전에는 탭이 '굳폰'으로 돌아가 다른 탭에 연결했어요).
  const server = settingsServer({ ledger: { set: false, key: 'missing' } });
  await settingsPage(server, async page => {
    page.type(page.one('#ledger-link'), '가상 장부 링크');
    page.type(page.one('#ledger-tab'), '2026판매');
    page.type(page.one('#ledger-pin'), '000000');
    server.db.fail = (method, path) => method === 'PUT' && path === '/ledger';
    await page.click(page.button('연결'));
    await page.settle();
    assert.equal(page.one('#ledger-link').value, '가상 장부 링크');
    assert.equal(page.one('#ledger-tab').value, '2026판매');
    assert.equal(page.one('#ledger-pin').value, '', '비밀번호는 남기지 않아요');
    assert.equal(page.leave(), 1);
    // [열쇠 다시 받기]로 다시 그려도 적던 링크와 탭은 그대로예요.
    page.type(page.one('#ledger-link'), '가상 장부 링크 둘');
    page.type(page.one('#ledger-key-pin'), '000000');
    await page.click(page.button('열쇠 다시 받기'));
    await page.settle();
    assert.equal(page.one('#ledger-link').value, '가상 장부 링크 둘');
    assert.equal(page.one('#ledger-tab').value, '2026판매');
    // 서버에 아예 닿지 않아도 칸이 사라지지 않고 까닭이 보여요(전에는 마디가 통째로 끊김 글로 바뀌었어요).
    server.db.fail = () => true;
    page.type(page.one('#ledger-pin'), '000000');
    await page.click(page.button('연결'));
    await page.settle();
    assert.equal(page.one('#ledger-link').value, '가상 장부 링크 둘');
    assert.equal(page.one('#ledger-tab').value, '2026판매');
    assert.ok(page.one('p.ledger-note').classList.contains('bad'));
    // 연결되면 링크 칸을 비우고 탭은 서버가 가진 것이에요.
    server.db.fail = () => false;
    page.type(page.one('#ledger-pin'), '000000');
    await page.click(page.button('연결'));
    await page.settle();
    assert.deepEqual(page.sends().at(-1).body, { link: '가상 장부 링크 둘', tab: '2026판매', admin_pin: '000000' });
    assert.equal(page.one('#ledger-link').value, '');
    assert.equal(page.one('#ledger-tab').value, '2026판매');
    assert.equal(page.leave(), 0);
  });
});

test('settings_pins_not_offered_to_browser', async () => {
  // PCADMIN-3 · WEBREAL-1: 관리자 비밀번호 칸은 브라우저가 저장할지 묻지 않는 꼴이에요. 로그인 칸(64자)보다 짧게 자르지도 않아요.
  for (const ledger of [{ set: true, tab: '굳폰', key: 'missing' }, { set: true, tab: '굳폰', key: 'unescrowed', escrow_clash: true }]) {
    await settingsPage(settingsServer({ ledger }), async page => {
      for (const id of ['#ledger-pin', '#ledger-key-pin']) {
        const pin = page.one(id);
        assert.equal(pin.attrs.type, 'password');
        assert.equal(pin.attrs.autocomplete, 'one-time-code', `${id} · ${ledger.key}`);
        assert.equal(pin.attrs.maxlength, '64');
      }
    });
  }
});

test('settings_ledger_key_buttons_say_blank_pin', async () => {
  // LEFT-2: ⑧ 열쇠 단추 둘은 비밀번호 칸이 비면 '보낸 내용이 맞지 않아요'만 나왔어요. 이제 보내기 전에 무엇을 넣을지 말하고 그 칸에 커서를 둬요.
  // [이 PC 열쇠 맡기기]는 빈칸이면 바꿀지 묻지도 않아요.
  for (const [ledger, label, path] of [
    [{ set: true, tab: '굳폰', key: 'missing' }, '열쇠 다시 받기', '/ledger/key'],
    [{ set: true, tab: '굳폰', key: 'unescrowed', escrow_clash: true }, '이 PC 열쇠 맡기기', '/ledger/key/put'],
  ]) {
    await settingsPage(settingsServer({ ledger }), async page => {
      for (const blank of ['', '  ']) {
        page.type(page.one('#ledger-key-pin'), blank);
        page.one('#ledger-key-pin').focused = false;
        page.click(page.button(label));
        await page.settle();
        assert.deepEqual(page.sends(), [], `${label}: 빈칸을 보냈어요`);
        assert.equal(page.dialogs().length, 0, `${label}: 빈칸인데 물었어요`);
        assert.equal(page.toasts().pop(), '관리자 비밀번호를 넣어 주세요');
        assert.equal(page.one('#ledger-key-pin').focused, true, `${label}: 커서가 비밀번호 칸에 없어요`);
      }
      // 넣고 누르면 그대로 보내요.
      page.type(page.one('#ledger-key-pin'), '000000');
      page.click(page.button(label));
      await page.settle();
      if (path.endsWith('/put')) await page.answer('예');
      assert.deepEqual(page.sends(), [{ method: 'POST', path, body: { admin_pin: '000000' } }]);
    });
  }
});

test('settings_place_blank_name_says_and_sends_nothing', async () => {
  // HANDOFFICE-9: 위치 이름을 지우고 [저장]하면 무엇을 적어야 하는지 말하고 보내지 않아요.
  await settingsPage(settingsServer(), async page => {
    page.type(page.one('input[data-field="name"]'), '  ');
    await page.click(saveOf(page, 'input[data-field="name"]'));
    await page.settle();
    assert.deepEqual(page.sends(), []);
    assert.deepEqual(page.toasts(), ['위치 이름을 적어 주세요']);
  });
});

test('settings_blank_list_says_and_sends_nothing', async () => {
  // TEXT-4: ②에서 결제 방식이나 통신사를 모두 지우고 [저장]하면 '보낸 내용이 맞지 않아요'뿐이었어요. 이제 하나는 남기라고 말하고 그 칸으로 가요.
  await settingsPage(settingsServer(), async page => {
    for (const id of ['#set-payments', '#set-carriers']) {
      page.type(page.one(id), ' \n\n');
      await page.click(saveOf(page, id));
      await page.settle();
      assert.equal(page.toasts().at(-1), '하나는 남겨 주세요');
      assert.equal(page.one(id).focused, true, `${id} 칸으로 가지 않았어요`);
    }
    assert.deepEqual(page.sends(), []);
    assert.equal(page.toasts().length, 2);
    page.type(page.one('#set-carriers'), 'KT');
    await page.click(saveOf(page, '#set-carriers'));
    await page.settle();
    assert.deepEqual(page.sends().map(c => c.body), [{ carriers: ['KT'] }]);
  });
});

test('settings_office_save_keeps_people_saved_elsewhere', async () => {
  // PCADMIN-8: 화면을 연 뒤 다른 PC가 넣은 사람을 이 화면의 [저장]이 빼지 않아요. 여기서 바꾼 체크만 얹어요.
  const server = settingsServer();
  await settingsPage(server, async page => {
    // 다른 PC: 명단에 새로 온 사람을 넣고, 가상직원3도 넣었어요.
    server.db.roster.staff.push({ name: '가상직원4' });
    server.db.settings.office_names = ['가상직원1', '가상직원3', '가상직원4'];
    page.check(page.one('input[data-office="가상직원2"]'), true);
    await page.click(saveOf(page, 'input[data-office="가상직원2"]'));
    await page.settle();
    assert.deepEqual(page.sends(), [
      { method: 'PATCH', path: '/settings', body: { office_names: ['가상직원1', '가상직원2', '가상직원3', '가상직원4'] } }]);
    assert.deepEqual(page.toasts(), ['저장했어요']);
    // 다시 그린 화면은 저장된 그대로예요. 체크를 풀면 그 사람만 빠져요.
    assert.equal(page.one('input[data-office="가상직원4"]').checked, true);
    page.check(page.one('input[data-office="가상직원1"]'), false);
    await page.click(saveOf(page, 'input[data-office="가상직원1"]'));
    await page.settle();
    assert.deepEqual(server.db.settings.office_names, ['가상직원2', '가상직원3', '가상직원4']);
  });
});

test('settings_office_tick_made_while_saving_stays', async () => {
  const server = settingsServer();
  let release;
  const held = new Promise(done => { release = done; });
  const route = async (method, path, sent) => {
    if (method === 'PATCH') await held;
    return server.route(method, path, sent);
  };
  await settingsPage({ ...server, route }, async page => {
    page.check(page.one('input[data-office="가상직원2"]'), true);
    const saving = page.click(saveOf(page, 'input[data-office="가상직원2"]'));
    await page.settle();
    page.check(page.one('input[data-office="가상직원3"]'), true);
    release();
    await saving;
    await page.settle();
    assert.deepEqual(server.db.settings.office_names, ['가상직원1', '가상직원2']);
    assert.equal(page.one('input[data-office="가상직원2"]').checked, true);
    assert.equal(page.one('input[data-office="가상직원3"]').checked, true, '저장하는 사이 넣은 체크가 풀렸어요');
    assert.equal(page.leave(), 1);
  });
});

test('settings_office_unsaved_ticks_survive_roster_refresh', async () => {
  // [명단 새로 받기]로 다시 그려도 여기서 바꾼 체크만 얹어요: 그사이 다른 PC가 넣은 사람은 저장된 그대로 보여요(PCADMIN-8 · DOOR-3).
  const server = settingsServer();
  await settingsPage(server, async page => {
    page.check(page.one('input[data-office="가상직원2"]'), true);
    server.db.settings.office_names = ['가상직원1', '가상직원3'];
    await page.click(page.button('명단 새로 받기', page.one('input[data-office="가상직원2"]').parent.parent.parent.parent));
    await page.settle();
    assert.equal(page.one('input[data-office="가상직원2"]').checked, true, '저장 안 한 체크가 풀렸어요');
    assert.equal(page.one('input[data-office="가상직원3"]').checked, true, '다른 PC가 넣은 사람이 풀려 보여요');
    assert.equal(page.leave(), 1, '저장 안 한 체크를 세요');
    await page.click(saveOf(page, 'input[data-office="가상직원2"]'));
    await page.settle();
    assert.deepEqual(server.db.settings.office_names, ['가상직원1', '가상직원2', '가상직원3']);
  });
});

test('settings_roster_refresh_failure_keeps_ticks_and_says_why', async () => {
  // PCADMIN-5: [명단 새로 받기]를 못 하면 다시 그리지 않고 옆 글만 바꿔요. 서버에 아예 닿지 않아도 저장 안 한 체크와 [저장]이 남고,
  // 떠날 때 물어요(전에는 마디가 오류 한 줄로 바뀌었어요). 못 받은 글은 ① · ⑤에 다 남아요(5차 점검 G2-3).
  const server = settingsServer({ aliases: [{ store: '가상출퇴근', place_id: 1 }] });
  await settingsPage(server, async page => {
    const box = name => page.one(`input[data-office="${name}"]`);
    const bars = () => page.root.querySelectorAll('.roster-bar');
    page.check(box('가상직원2'), true);
    server.db.fail = () => true;
    for (const n of [0, 1]) {
      const btn = page.button('명단 새로 받기', bars()[n]);
      const seen = page.calls.length;
      await page.click(btn);
      await page.settle();
      assert.equal(page.root.querySelector('p.error'), null, '마디가 오류 한 줄로 바뀌었어요');
      assert.deepEqual(page.calls.slice(seen).map(c => c.path), ['/roster/refresh'], '못 받았는데 마디를 다시 읽었어요');
      assert.equal(btn.disabled, false, '다시 누를 수 없어요');
      assert.equal(page.toasts().at(-1), OFF.data.error.message);
      assert.equal(box('가상직원2').checked, true, '저장 안 한 체크가 사라졌어요');
      assert.ok(saveOf(page, 'input[data-office="가상직원2"]'));
      assert.equal(page.leave(), 1, '떠날 때 묻지 않아요');
      for (const bar of bars()) {
        assert.ok(bar.textContent.includes(`명단을 받지 못해 로그인을 끊지 못했어요: ${OFF.data.error.message}`), bar.textContent);
      }
    }
    // 다시 되면 새 명단에 그 체크를 얹어 그리고, 옆 글도 새 결과예요.
    server.db.fail = () => false;
    server.db.roster.staff.push({ name: '가상직원4' });
    await page.click(page.button('명단 새로 받기', bars()[0]));
    await page.settle();
    assert.equal(box('가상직원4').checked, false);
    assert.equal(box('가상직원2').checked, true);
    for (const bar of bars()) assert.ok(bar.textContent.includes('명단을 새로 받았어요') && !bar.textContent.includes('받지 못해'), bar.textContent);
    await page.click(saveOf(page, 'input[data-office="가상직원2"]'));
    await page.settle();
    assert.deepEqual(server.db.settings.office_names, ['가상직원1', '가상직원2']);
    assert.equal(page.leave(), 0);
  });
});

test('settings_office_unreadable_after_refresh_keeps_ticks', async () => {
  // 명단은 받았는데 마디를 다시 읽지 못했으면(그사이 끊김): 저장 안 한 체크가 있는 ①은 앞 몸 그대로 두고 까닭을 띄워요.
  const server = settingsServer();
  await settingsPage(server, async page => {
    page.check(page.one('input[data-office="가상직원2"]'), true);
    server.db.fail = method => method === 'GET';
    const press = async () => {
      const bar = page.root.querySelectorAll('.roster-bar')[0];
      await page.click(page.button('명단 새로 받기', bar));
      await page.settle();
      return bar;
    };
    const bar = await press();
    assert.equal(page.one('input[data-office="가상직원2"]').checked, true, '저장 안 한 체크가 사라졌어요');
    assert.ok(saveOf(page, 'input[data-office="가상직원2"]'));
    assert.equal(page.leave(), 1);
    assert.equal(page.button('명단 새로 받기', bar).disabled, false);
    assert.ok(bar.textContent.includes('명단을 새로 받았어요'), bar.textContent);
    assert.equal(page.toasts().at(-1), OFF.data.error.message);
    // 저장 안 한 것이 없으면 전처럼 그 자리에 까닭만 적어요.
    page.check(page.one('input[data-office="가상직원2"]'), false);
    await press();
    assert.equal(page.root.querySelectorAll('input[data-office]').length, 0);
    assert.equal(page.one('p.error').textContent, OFF.data.error.message);
  });
});

test('settings_place_save_double_click_asks_and_sends_once', async () => {
  // HANDOFFICE-6: 짝인 위치의 [쓰기]를 끄고 [저장]을 빨리 두 번 눌러도 묻는 창 하나, 저장 한 번이에요(묻기 전에 짝을 읽어요).
  const server = settingsServer({ aliases: [{ store: '가상출퇴근', place_id: 1 }] });
  await settingsPage(server, async page => {
    page.check(page.one('tr[data-place="1"] input[type="checkbox"]'), false);
    const release = hold(server.db, 'GET', '/place-aliases');
    const save = saveOf(page, 'input[data-field="name"]');
    const runs = [page.click(save), page.click(save)];
    await page.settle();
    release();
    await page.settle();
    assert.equal(page.dialogs().length, 1, '같은 물음 창이 두 개예요');
    await page.answer('예');
    await Promise.all(runs);
    await page.settle();
    assert.equal(page.dialogs().length, 0);
    assert.deepEqual(page.sends(), [{ method: 'PATCH', path: '/places/1', body: { active: false } }]);
    assert.deepEqual(page.toasts(), ['저장했어요']);
    assert.equal(page.leave(), 0);
    // 끝난 뒤에는 다시 누를 수 있어요.
    page.check(page.one('tr[data-place="1"] input[type="checkbox"]'), true);
    await page.click(saveOf(page, 'input[data-field="name"]'));
    await page.settle();
    assert.equal(server.db.places[0].active, true);
  });
});

test('settings_unpair_double_click_sends_once', async () => {
  // HANDOFFICE-6: ⑤ [짝 지우기]도 두 번 누르면 한 번만 묻고, 한 번만 보내고 한 번만 알려요.
  const server = settingsServer({ aliases: [{ store: '가상출퇴근', place_id: 1 }] });
  await settingsPage(server, async page => {
    const unpair = page.button('짝 지우기');
    const runs = [page.click(unpair), page.click(unpair)];
    await page.settle();
    assert.equal(page.dialogs().length, 1, '물음 창이 하나가 아니에요');
    await page.answer('예');
    await Promise.all(runs);
    await page.settle();
    assert.deepEqual(page.sends(), [{ method: 'PUT', path: '/place-aliases', body: { store: '가상출퇴근', place_id: null } }]);
    assert.deepEqual(page.toasts(), ['짝을 지웠어요']);
    assert.equal(page.button('짝 지우기'), undefined);
  });
});

test('settings_pair_change_asks_first', async () => {
  // 설치 전 점검 NEWEYE-5: ⑤에서 [짝 지우기]를 한 번 누르거나 위치를 잘못 고르면 바로 저장돼서, 그 매장 직원 모두의 접수가 막히거나 다른
  // 위치로 들어갔어요. 이제 매장 이름과 어떻게 되는지를 말하고 먼저 물어요. 처음 맞추는 짝은 묻지 않아요.
  const place = (id, name) => ({ place_id: id, name, sort: id, active: true });
  const server = settingsServer({
    places: [place(1, '가상매장'), place(2, '가상매장2')], aliases: [{ store: '가상출퇴근', place_id: 1 }], unmapped: ['가상출퇴근2'],
  });
  await settingsPage(server, async page => {
    const row = store => page.root.querySelectorAll('tr').find(tr => tr.querySelector('td')?.textContent === store);
    const sel = store => row(store).querySelector('select');
    const asked = () => page.dialogs().map(d => d.querySelector('p.ask-title').textContent);
    page.click(page.button('짝 지우기'));
    await page.settle();
    assert.deepEqual(page.sends(), [], '묻지 않고 짝을 지웠어요');
    assert.deepEqual(asked(),
      ["출퇴근 매장 '가상출퇴근'의 짝을 지우면 다시 맞출 때까지 그 매장 직원은 접수를 할 수 없고, 입고도 위치와 사유를 따로 넣어야 해요. 지울까요?"]);
    await page.answer('아니요');
    page.pick(sel('가상출퇴근'), '2');
    await page.settle();
    assert.deepEqual(page.sends(), [], '묻지 않고 짝을 바꿨어요');
    assert.deepEqual(asked(),
      ["출퇴근 매장 '가상출퇴근'의 짝을 '가상매장2'(으)로 바꾸면 이제부터 그 매장 직원의 입고와 접수가 그 위치로 들어가요. 바꿀까요?"]);
    await page.answer('아니요');
    assert.deepEqual(page.sends(), []);
    assert.equal(sel('가상출퇴근').value, '1', '[아니요]인데 고른 위치가 칸에 남아 있어요');
    assert.ok(page.button('짝 지우기', row('가상출퇴근')), '짝이 사라졌어요');
    page.pick(sel('가상출퇴근'), '2');
    await page.settle();
    await page.answer('예');
    assert.deepEqual(page.sends(), [{ method: 'PUT', path: '/place-aliases', body: { store: '가상출퇴근', place_id: 2 } }]);
    assert.equal(sel('가상출퇴근').value, '2');
    // 짝이 없던 매장을 처음 맞출 때는 지금까지처럼 바로 저장해요.
    page.pick(sel('가상출퇴근2'), '1');
    await page.settle();
    assert.equal(page.dialogs().length, 0);
    assert.deepEqual(page.sends().at(-1).body, { store: '가상출퇴근2', place_id: 1 });
    assert.deepEqual(page.toasts(), ['짝을 맞췄어요', '짝을 맞췄어요']);
  });
});

test('settings_device_approve_double_click_sends_once', async () => {
  // HANDOFFICE-6: [승인]을 빨리 두 번 눌러도 한 번만 보내요(전에는 '바꿨어요' 뒤에 '지금 상태에서는 할 수 없어요'가 나왔어요).
  const device = { device_id: 7, kind: 'app', state: 'pending', person: '가상직원2', model: '가상폰', requested_at: 1 };
  const server = settingsServer({ devices: [device] });
  await settingsPage(server, async page => {
    const approve = page.button('승인', page.one('section.wait-box'));
    await Promise.all([page.click(approve), page.click(approve)]);
    await page.settle();
    assert.deepEqual(page.sends().map(c => c.path), ['/devices/7/approve']);
    assert.deepEqual(page.toasts(), ['바꿨어요']);
    // 묻는 단추도 한 줄에서 하나만 떠요.
    const reject = page.button('거절', page.one('section.wait-box'));
    const runs = [page.click(reject), page.click(page.button('승인', page.one('section.wait-box')))];
    await page.settle();
    assert.equal(page.dialogs().length, 1);
    await page.answer('아니요');
    await Promise.all(runs);
    assert.equal(page.sends().length, 1);
  });
});

// ── [자료] ─────────────────────────────────────────────────────────────────

/** 지어낸 단가표 올린 결과: 충청 · 세종 탭이 없고 서울에 읽지 못한 줄이 둘이에요. */
const UPLOADED = {
  table_id: 7, summary: { 서울: { models: 3, cells: 9, out: 0, ask: 0, addons: 0, skipped: 2 } },
  skipped: { 서울: [{ row: 4, col: 'B', why: '기종 이름이 없어요' }, { row: 9, col: 'B', why: '기종 이름이 없어요' }] }, diff: null, same_as: null,
};

/** 지어낸 [자료] 서버(제로노트 자료 · 단가표 · 위치표는 아직 없는 세상). db를 고치면 다음 답이 바뀌어요. */
function salesServer(change = {}) {
  const db = {
    rev: 1,
    values: {
      set: { '주요요금제 5G': { SKT: '100000', KT: '', LGUPLUS: '' } }, note: {}, hide: {},
      adds: [['SK', '부가1', '가상부가1', 1000, false, true]], insfix: {}, combos: [], cardx: {}, xdev: [], xsup: [],
    },
    source: 'https://zn.example.com',
    price: { v: 0, store_region: {}, matches: [], extra: [], conds: [] },
    names: { store: [['1', '가상매장']] },
    conf: {
      stores: [{ place_id: 1, name: '가상매장', form_name: '', phone: '02-555-0101' }, { place_id: 2, name: '가상매장2', form_name: '', phone: '' }],
      agencies: { SK: [{ name: '가상대리점', form: '가상대리점 본점' }] },
    },
    kit: null,
    checks: [],
    before: async () => {},
    fail: () => false,
    ...change,
  };
  const route = async (method, path, sent) => {
    await db.before(method, path, sent);
    const off = db.fail(method, path);
    if (off) return off === true ? OFF : off;
    const at = path.split('?')[0];
    if (method === 'GET') {
      const answers = {
        '/sales/runs': { runs: [], running: null, source_set: true },
        '/sales/source': { base: db.source },
        '/sales/admin': { rev: db.rev, values: db.values },
        '/ledger/names': { names: db.names, lists: null, lists_at: null, needed: {} },
        '/slips/lists': { as: { places: [{ place_id: 1, name: '가상매장' }] }, agencies: { SK: ['가상대리점'] } },
        '/forms/status': { kit: db.kit ? { v: 't-1', docs: 4, pages: 5 } : null, bg: {}, checks: {}, notice: null },
        '/forms/kit': { v: 't-1', tag: 't-1', kit_text: db.kit, fps: {}, bgs: {} },
        '/forms/checks': { rows: db.checks },
        '/forms/conf': db.conf,
        '/places': { places: [{ place_id: 1, name: '가상매장', active: true }] },
        '/price-tables': { tables: [] },
        '/price/conf': db.price,
      };
      return at in answers ? { status: 200, data: answers[at] } : OFF;
    }
    if (method === 'PUT' && at.startsWith('/sales/admin/')) {
      db.values = { ...db.values, [at.split('/').pop()]: sent.value };
      db.rev += 1;
      return { status: 200, data: { rev: db.rev } };
    }
    if (method === 'PUT' && at === '/sales/source') {
      db.source = sent.base;
      return { status: 200, data: {} };
    }
    if (method === 'PUT' && at.startsWith('/forms/checks/')) {
      const [doc, page] = at.split('/').slice(3);
      const { fp, ...row } = sent;
      db.checks = [...db.checks.filter(r => r.doc !== doc || r.page !== Number(page)), { doc, page: Number(page), ...row }];
      return { status: 200, data: db.checks.at(-1) };
    }
    if (method === 'POST' && at === '/forms/bg/fetch') return { status: 200, data: { started: true } };
    if (method === 'PUT' && at.startsWith('/ledger/names/')) {
      // 진짜 서버처럼 같은 우리 이름은 하나로(나중 줄), 우리 이름 차례로 둬요.
      db.names = { ...db.names, [at.split('/').pop()]: [...new Map(sent.rows)].sort(([a], [b]) => (a < b ? -1 : 1)) };
      return { status: 200, data: { n: sent.rows.length } };
    }
    if (method === 'POST' && at === '/price-tables') return { status: 200, data: UPLOADED };
    if (method === 'PUT' && at === '/price/conf') {
      if (sent.v !== db.price.v) return { status: 409, data: { error: { code: 'price_conf_changed', message: '설정이 바뀌었어요' } } };
      db.price = { ...sent, v: sent.v + 1 };
      return { status: 200, data: db.price };
    }
    if (method === 'PUT' && at === '/notice/kit') return { status: 200, data: { v: sent.v, keys: Object.keys(sent.vals).length } };
    if (method === 'PUT' && at === '/forms/conf') {
      for (const x of sent.stores || []) Object.assign(db.conf.stores.find(y => y.place_id === x.place_id), x);
      for (const [car, list] of Object.entries(sent.agencies || {})) {
        for (const x of list) Object.assign(db.conf.agencies[car].find(y => y.name === x.name), x);
      }
      return { status: 200, data: db.conf };
    }
    throw new Error(`모르는 요청이에요: ${method} ${path}`);
  };
  return { db, route };
}

/** [자료]를 관리자로 띄워요. page.leave()는 화면이 맡긴 '저장 안 한 줄 수'예요. */
async function salesPage(server, work, role = 'admin') {
  await withPage(server.route, async page => {
    page.leave = null;
    await renderSalesData(page.root, { session: { role }, setLeave: fn => { page.leave = fn; } });
    await page.settle();
    page.msg = id => page.one(`#${id}Msg`).textContent;
    /** 그 표의 n째 줄(0부터)의 그 이름 칸. */
    page.cell = (id, n, label) => page.root.querySelectorAll(`#${id} table.grid tbody tr`)[n].all().find(el => el.attrs['aria-label'] === label);
    page.save = id => page.click(page.button('저장', page.one(`#${id}`)));
    await work(page);
  });
}

test('salesdata_grid_rows_counted_until_saved', async () => {
  // PCADMIN-4 · SRVSALES-X1 · HANDOFFICE-2: ④~⑫ 표에서 고친 줄을 세어 표 위에 적고, 떠날 때 물을 수 있게 맡겨요.
  const server = salesServer();
  await salesPage(server, async page => {
    assert.equal(typeof page.leave, 'function');
    assert.equal(page.leave(), 0, '연 뒤 아무것도 고치지 않았어요');
    const note = page.one('#sdSet p.dirty-note');
    page.type(page.cell('sdSet', 0, 'KT'), '90000');
    page.type(page.cell('sdSet', 0, 'LG'), '80000');
    assert.equal(page.leave(), 1, '한 줄의 두 칸은 한 줄이에요');
    assert.equal(note.textContent, '저장 안 한 줄 1개');
    page.type(page.cell('sdSet', 0, 'KT'), '');
    page.type(page.cell('sdSet', 0, 'LG'), ' ');
    assert.equal(page.leave(), 0, '되돌려 적은 줄은 세지 않아요');
    assert.equal(note.textContent, '');
    page.type(page.cell('sdSet', 0, 'KT'), '90000');
    page.type(page.cell('sdNote', 0, 'KT'), '93');
    assert.equal(page.leave(), 2);
    await page.save('sdSet');
    await page.settle();
    assert.equal(page.msg('sdSet'), '저장했어요');
    assert.equal(server.db.values.set['주요요금제 5G'].KT, '90000');
    assert.equal(page.cell('sdNote', 0, 'KT').value, '93', '옆 표에 적던 값은 그대로예요');
    assert.equal(page.leave(), 1, '저장한 표는 세지 않아요');
    await page.save('sdNote');
    await page.settle();
    assert.equal(page.leave(), 0);
    // ⑦: 새 줄만 더한 것은 세지 않고, 적으면 세요. 틀린 줄은 저장되지 않으니 계속 세요. 저장된 줄을 지우면 그것도 세요.
    await page.click(page.button('줄 더하기', page.one('#sdAdds')));
    assert.equal(page.leave(), 0, '빈 새 줄은 잃을 것이 없어요');
    page.type(page.cell('sdAdds', 1, '이름'), '가상부가2');
    page.type(page.cell('sdAdds', 1, '월요금'), 'abc');
    assert.equal(page.leave(), 1);
    await page.save('sdAdds');
    await page.settle();
    assert.equal(page.leave(), 1);
    assert.equal(page.sends().filter(c => c.path === '/sales/admin/adds').length, 0);
    const del = n => page.click(page.button('지우기', page.root.querySelectorAll('#sdAdds table.grid tbody tr')[n]));
    await del(1);
    assert.equal(page.leave(), 0, '더했다 지운 줄은 세지 않아요');
    await del(0);
    assert.equal(page.leave(), 1, '저장된 줄을 지우고 저장하지 않았어요');
    assert.equal(page.one('#sdAdds p.dirty-note').textContent, '저장 안 한 줄 1개');
    await page.save('sdAdds');
    await page.settle();
    assert.deepEqual(server.db.values.adds, []);
    assert.equal(page.leave(), 0);
  });
});

test('salesdata_other_places_counted_for_menu_leave', async () => {
  // ③ 주소 · ⑥ 보이기 · ⑭ 이름표 · ⑮ 서식지 설정에 적던 것도 세요. 단가표 설정은 메뉴에 다녀와도 남아서 세지 않아요(ADMIN-11).
  const snap = { car: { SKT: { devs: [['V-1', '가상폰 A']] } }, wired: {} };
  const server = salesServer();
  await salesPage(server, async page => {
    const { sales } = await import('../sales-data.js');
    page.type(page.one('#sdBase'), 'https://zn2.example.com');
    assert.equal(page.leave(), 1);
    page.type(page.one('#sdBase'), 'https://zn.example.com');
    assert.equal(page.leave(), 0);
    // ⑥: 자료가 있을 때의 목록(지어낸 단말 하나). 켰다가 도로 끄면 바뀐 것이 없어요.
    sales.snap = snap;
    try {
      page.pick(page.one('#sdHideCar'), 'SKT');
      const box = page.one('#sdHide ul.sd-hide input[type="checkbox"]');
      page.check(box, false);
      assert.equal(page.leave(), 1);
      page.check(box, true);
      assert.equal(page.leave(), 0, '도로 켠 체크는 저장된 그대로예요');
    } finally {
      sales.snap = null;
    }
    page.type(page.one('#sdForms input.fv-sphone'), '02-555-0199');
    assert.equal(page.leave(), 1);
    page.type(page.one('#sdForms input.fv-sphone'), '02-555-0101');
    assert.equal(page.leave(), 0);
    await page.click(page.button('공통 조건 줄 더하기'));
    page.type(page.one('#sdPrice .pv-conds input.pv-add'), '3');
    assert.equal(page.leave(), 0, '단가표 설정은 메뉴에 다녀와도 남아요');
    page.type(page.one('#sdNames input.ln-ledger'), '가상 장부 이름');
    assert.equal(page.leave(), 1);
  });
  await salesPage(salesServer(), async page => assert.equal(page.leave(), 0), 'office');
});

test('salesdata_other_pc_saved_first_is_told_and_rows_stay', async () => {
  // PCADMIN-8 · SRVSALES-9: 표를 연 뒤 다른 PC(또는 다른 탭)가 그 표를 저장했으면, 통째로 덮어쓰지 않고 알려요. 적던 줄은 그대로예요.
  const server = salesServer();
  const others = [['SK', '부가1', '가상부가1', 1000, false, true], ['KT', '부가1', '다른 PC 부가', 2000, false, true]];
  await salesPage(server, async page => {
    server.db.values = { ...server.db.values, adds: others, hide: { 단말: ['SK|V-1'] } };
    server.db.rev += 1;
    await page.click(page.button('줄 더하기', page.one('#sdAdds')));
    page.pick(page.cell('sdAdds', 1, '통신사'), 'LG');
    page.pick(page.cell('sdAdds', 1, '칸'), '부가1');
    page.type(page.cell('sdAdds', 1, '이름'), '여기 부가');
    page.type(page.cell('sdAdds', 1, '월요금'), '3000');
    await page.save('sdAdds');
    await page.settle();
    assert.equal(page.msg('sdAdds'), '다른 곳에서 먼저 저장했어요. 이 표를 적어 둔 뒤 화면을 다시 열어 주세요');
    assert.deepEqual(server.db.values.adds, others, '다른 PC가 넣은 줄이 사라졌어요');
    assert.equal(page.cell('sdAdds', 1, '이름').value, '여기 부가', '적던 줄이 사라졌어요');
    assert.equal(page.leave(), 1);
    assert.deepEqual(page.sends(), []);
    // 그 표만 막아요: 받기가 숨김(hide)만 바꾼 것과 다른 표의 저장은 막지 않아요.
    page.type(page.cell('sdSet', 0, 'KT'), '90000');
    await page.save('sdSet');
    await page.settle();
    assert.equal(page.msg('sdSet'), '저장했어요');
    assert.deepEqual(server.db.values.hide, { 단말: ['SK|V-1'] });
  });
});

test('salesdata_unsure_save_can_be_pressed_again', async () => {
  // 서버는 저장했는데 답만 못 받았으면(인터넷 끊김) 다시 눌러 저장돼요: 내가 보낸 값을 '다른 곳'으로 알리지 않아요.
  const server = salesServer();
  await salesPage(server, async page => {
    let lost = true;
    server.db.fail = (method, path) => method === 'GET' && path === '/sales/admin';
    page.type(page.cell('sdSet', 0, 'KT'), '90000');
    await page.save('sdSet');
    await page.settle();
    assert.equal(page.msg('sdSet'), OFF.data.error.message, '견줄 값을 못 읽으면 저장하지 않고 까닭을 알려요');
    assert.deepEqual(page.sends(), []);
    server.db.fail = () => false;
    globalThis.fetch = (before => async (url, init) => {
      const r = await before(url, init);
      if (init.method !== 'PUT' || !lost) return r;
      lost = false;
      throw new TypeError('끊겼어요');
    })(globalThis.fetch);
    await page.save('sdSet');
    await page.settle();
    assert.notEqual(page.msg('sdSet'), '저장했어요');
    assert.equal(page.cell('sdSet', 0, 'KT').value, '90000', '저장이 실패하면 적던 값은 그대로예요');
    assert.equal(page.leave(), 1);
    page.type(page.cell('sdSet', 0, 'LG'), '80000');
    await page.save('sdSet');
    await page.settle();
    assert.equal(page.msg('sdSet'), '저장했어요');
    assert.deepEqual(server.db.values.set['주요요금제 5G'], { SKT: '100000', KT: '90000', LGUPLUS: '80000' });
    assert.equal(page.leave(), 0);
  });
});

test('salesdata_double_click_saves_once_and_late_typing_stays', async () => {
  // HANDOFFICE-6 · PCADMIN-5: 저장이 끝나기 전에 또 눌러도 한 번만 보내고, 그 사이 적은 줄은 다시 그려서 지우지 않아요.
  const server = salesServer();
  let release = null;
  await salesPage(server, async page => {
    const held = new Promise(done => { release = done; });
    server.db.before = async (method, path) => {
      if (path.startsWith('/sales/data')) await held;
    };
    page.type(page.cell('sdSet', 0, 'KT'), '90000');
    const runs = [page.save('sdSet'), page.save('sdSet')];
    await page.settle();
    page.type(page.cell('sdSet', 1, 'SK'), '50000');
    release();
    await Promise.all(runs);
    await page.settle();
    assert.equal(page.sends().length, 1);
    assert.equal(page.msg('sdSet'), '저장했어요');
    assert.equal(page.cell('sdSet', 1, 'SK').value, '50000', '저장하는 사이 적은 값이 사라졌어요');
    assert.equal(page.leave(), 1, '아직 저장 안 한 줄은 그 줄 하나예요');
    await page.save('sdSet');
    await page.settle();
    assert.equal(server.db.values.set['주요요금제 LTE'].SKT, '50000');
    assert.equal(page.leave(), 0);
  });
});

test('salesdata_hide_ticks_made_or_kind_picked_while_saving', async () => {
  // PCADMIN-5: ⑥의 [저장]은 누른 때의 종류와 체크를 저장해요. 누른 바로 뒤 다른 종류를 골라도 그 체크가 저장되고(전에는 '저장했어요'라면서
  // 저장되지 않았어요), 답을 기다리는 사이 더 바꾼 체크는 그대로 남아요.
  const server = salesServer();
  await salesPage(server, async page => {
    const { sales } = await import('../sales-data.js');
    sales.snap = { car: { SKT: { devs: [['V-1', '가상폰 A'], ['V-2', '가상폰 B']], plans: [['P-1', '가상요금제']] } }, wired: {} };
    try {
      const boxes = () => page.root.querySelectorAll('#sdHide ul.sd-hide input[type="checkbox"]');
      page.pick(page.one('#sdHideCar'), 'SKT');
      page.check(boxes()[0], false);
      let release = hold(server.db, 'PUT', '/sales/admin/hide');
      let saving = page.save('sdHide');
      await page.settle();
      page.check(boxes()[1], false);
      release();
      await saving;
      await page.settle();
      assert.deepEqual(server.db.values.hide, { 단말: ['SK|V-1'] });
      assert.deepEqual(boxes().map(b => b.checked), [false, false], '저장하는 사이 끈 체크가 도로 켜졌어요');
      assert.equal(page.leave(), 1);
      release = hold(server.db, 'GET', '/sales/admin');
      saving = page.save('sdHide');
      await page.settle();
      page.pick(page.one('#sdHideKind'), '요금제');
      release();
      await saving;
      await page.settle();
      assert.equal(page.msg('sdHide'), '저장했어요');
      assert.deepEqual(server.db.values.hide, { 단말: ['SK|V-1', 'SK|V-2'] }, '저장했다면서 누른 때의 체크를 저장하지 않았어요');
      assert.deepEqual(boxes().map(b => b.attrs['aria-label']), ['보이기 가상요금제']);
      assert.equal(page.leave(), 0);
    } finally {
      sales.snap = null;
    }
  });
});

test('salesdata_import_redraws_only_its_tables', async () => {
  // SEAMPC-5: ⑬ [파일로 넣기]는 파일에 든 표만 다시 그려요. 다른 표에 적고 아직 저장하지 않은 줄 · 체크는 그대로예요(전에는 ④~⑫를 모두 다시
  // 그려서 말없이 사라졌어요). 파일에 든 표에 저장 안 한 것이 있으면 그 수를 먼저 물어요. 도중에 멈추면 넣은 표만 다시 그려요.
  const server = salesServer();
  const notes = JSON.stringify(server.db.values.note);
  await salesPage(server, async page => {
    const { sales } = await import('../sales-data.js');
    sales.snap = { car: { SKT: { devs: [['V-1', '가상폰 A'], ['V-2', '가상폰 B']] } }, wired: {} };
    try {
      const choose = async file => {
        page.one('#sdFile').files = [{ text: async () => JSON.stringify(file) }];
        page.pick(page.one('#sdFile'), 'admin.json');
        await page.settle();
        return page.dialogs()[0].all().find(el => el.tag === 'p').textContent;
      };
      const note = (id = 'sdNote') => page.one(`#${id} p.dirty-note`).textContent;
      const boxes = () => page.root.querySelectorAll('#sdHide ul.sd-hide input[type="checkbox"]').map(b => b.checked);
      page.pick(page.one('#sdHideCar'), 'SKT');
      page.check(page.one('#sdHide ul.sd-hide input[type="checkbox"]'), false);
      page.type(page.cell('sdNote', 0, 'KT'), '93');
      const base = names => `관리 값 ${names.length}가지(${names.join(', ')})를 파일 값으로 바꿀까요? [예]를 누르면 지금 값을 먼저 파일로 내려받아 둬요.`;
      // ⑦만 든 파일: ⑤에 적은 줄 · ⑥의 체크는 말하지도, 지우지도 않아요.
      const adds = [['SK', '부가1', '파일 부가', 2000, true, true]];
      assert.equal(await choose({ adds }), base(['⑦ 부가서비스 칸']));
      await page.answer('예');
      assert.equal(page.msg('sdImport'), '1가지를 넣었어요');
      assert.equal(page.cell('sdAdds', 0, '이름').value, '파일 부가');
      assert.equal(page.cell('sdNote', 0, 'KT').value, '93', '파일에 없는 ⑤에 적던 줄이 사라졌어요');
      assert.equal(note(), '저장 안 한 줄 1개');
      assert.deepEqual(boxes(), [false, true], '파일에 없는 ⑥의 체크가 사라졌어요');
      assert.equal(page.leave(), 2);
      // ⑥ · ⑦이 든 파일: ⑦의 저장 안 한 줄과 ⑥의 체크만 세요. [아니요]면 모두 그대로예요.
      page.type(page.cell('sdAdds', 0, '이름'), '적던 부가');
      const both = { hide: { 단말: ['SK|V-2'] }, adds };
      const asked = `${base(['⑥ 보이기·숨기기', '⑦ 부가서비스 칸'])} 저장 안 한 줄 2개가 없어져요.`;
      assert.equal(await choose(both), asked, '파일에 든 표의 저장 안 한 줄이 없어지는데 묻지 않아요');
      const sent = page.sends().length;
      await page.answer('아니요');
      assert.equal(page.sends().length, sent);
      assert.equal(page.cell('sdAdds', 0, '이름').value, '적던 부가');
      assert.equal(page.leave(), 3);
      assert.equal(await choose(both), asked);
      await page.answer('예');
      assert.equal(page.cell('sdAdds', 0, '이름').value, '파일 부가');
      page.pick(page.one('#sdHideCar'), 'SKT');
      assert.deepEqual(boxes(), [true, false], '⑥에 파일 값이 보이지 않아요');
      assert.equal(page.leave(), 1);
      // 도중에 멈추면(⑩을 넣지 못함) 넣은 ⑦만 다시 그려요. 넣지 못한 ⑩과 파일에 없는 ⑤에 적던 줄은 그대로예요.
      await page.click(page.button('줄 더하기', page.one('#sdCardx')));
      page.type(page.cell('sdCardx', 0, '카드'), 'SKT|신한카드|가상카드');
      page.type(page.cell('sdAdds', 0, '이름'), '적던 부가');
      server.db.fail = (method, path) => method === 'PUT' && path === '/sales/admin/cardx';
      await choose({ adds: [['SK', '부가1', '파일 부가 둘', 2000, true, true]], cardx: {} });
      await page.answer('예');
      assert.equal(page.msg('sdImport'), `cardx에서 멈췄어요: ${OFF.data.error.message} (앞의 1가지는 넣었어요)`);
      assert.equal(page.cell('sdAdds', 0, '이름').value, '파일 부가 둘');
      assert.equal(page.cell('sdCardx', 0, '카드').value, 'SKT|신한카드|가상카드', '넣지 못한 ⑩에 적던 줄이 사라졌어요');
      assert.equal(page.cell('sdNote', 0, 'KT').value, '93');
      assert.equal(page.leave(), 2);
      server.db.fail = () => false;
      // 남아 있던 줄은 그대로 저장돼요: 파일을 넣은 것을 다른 곳에서 먼저 저장한 것으로 보지 않아요.
      assert.equal(JSON.stringify(server.db.values.note), notes);
      await page.save('sdNote');
      await page.settle();
      assert.equal(page.msg('sdNote'), '저장했어요');
      assert.equal(page.leave(), 1);
    } finally {
      sales.snap = null;
    }
  });
});

test('salesdata_source_typed_while_saving_stays', async () => {
  // PCADMIN-5: ③ 주소의 답을 기다리는 사이 더 고친 글은 그대로 남고, '지금 값'은 저장된 주소예요.
  const server = salesServer();
  await salesPage(server, async page => {
    page.type(page.one('#sdBase'), 'https://zn2.example.com');
    const release = hold(server.db, 'PUT', '/sales/source');
    const saving = page.save('sdSource');
    await page.settle();
    page.type(page.one('#sdBase'), 'https://zn2.example.com/sub');
    release();
    await saving;
    await page.settle();
    assert.equal(server.db.source, 'https://zn2.example.com');
    assert.equal(page.one('#sdBase').value, 'https://zn2.example.com/sub', '저장하는 사이 고친 주소가 옛 값으로 돌아갔어요');
    assert.equal(page.one('#sdSource span.sd-now').textContent, 'https://zn2.example.com');
    assert.equal(page.msg('sdSource'), '저장했어요');
    assert.equal(page.leave(), 1);
    page.type(page.one('#sdBase'), 'https://zn2.example.com');
    assert.equal(page.leave(), 0, '저장된 주소로 되돌렸으면 묻지 않아요');
    page.type(page.one('#sdBase'), 'https://zn3.example.com');
    await page.save('sdSource');
    await page.settle();
    assert.equal(page.one('#sdSource span.sd-now').textContent, 'https://zn3.example.com');
    assert.equal(page.leave(), 0);
  });
});

test('names_typed_while_saving_stay_and_are_counted', async () => {
  // PCADMIN-5: ⑭ 이름표의 [저장] 답을 기다리는 사이 더 적은 줄은 다시 그려서 지우지 않아요(아직 저장 안 한 것으로 세요).
  const server = salesServer({
    names: { store: [['1', '가상매장']], plan: [['SK|가상요금제', '가상']], agency: [['SK|가상대리점', '가상대리점'], ['KT|가상대리점2', '가상대리점2']] },
  });
  await salesPage(server, async page => {
    const ledger = () => page.one('#sdNames input.ln-ledger');
    const kind = async text => {
      const run = page.click(page.button(text, page.one('#sdNames .ln-kinds')));
      await page.settle();
      if (page.dialogs().length) await page.answer('예');
      await run;
    };
    const saveHeld = async (path, more) => {
      const release = hold(server.db, 'PUT', path);
      const saving = page.save('sdNames');
      await page.settle();
      await more();
      release();
      await saving;
      await page.settle();
    };
    page.type(ledger(), '가상 장부 이름');
    await saveHeld('/ledger/names/store', () => page.type(ledger(), '가상 장부 이름 둘'));
    assert.deepEqual(server.db.names.store, [['1', '가상 장부 이름']]);
    assert.equal(page.msg('sdNames'), '저장했어요(1줄)');
    assert.equal(ledger().value, '가상 장부 이름 둘', '저장하는 사이 적은 이름이 옛 값으로 돌아갔어요');
    assert.equal(page.leave(), 1);
    // 그대로 다시 저장돼요([저장]이 잠긴 채 남지 않아요).
    assert.equal(page.button('저장', page.one('#sdNames')).disabled, false);
    await page.save('sdNames');
    await page.settle();
    assert.deepEqual(server.db.names.store, [['1', '가상 장부 이름 둘']]);
    assert.equal(page.leave(), 0);
    // 남은 것을 버리고 다른 종류에 다녀오면 앞에서 저장된 이름이에요(저장하기 전 이름이 아니에요).
    page.type(ledger(), '가상 장부 이름 셋');
    await saveHeld('/ledger/names/store', () => page.type(ledger(), '버릴 이름'));
    await kind('요금제');
    assert.equal(ledger().value, '가상');
    await kind('매장');
    assert.equal(ledger().value, '가상 장부 이름 셋');
    // 저장하는 사이에는 종류 단추도 잠겨요. 답이 오면(더 적은 줄이 있어도, 저장이 실패해도) 다시 눌려요.
    const locked = () => page.root.querySelectorAll('#sdNames .ln-kinds button').filter(b => b.disabled).length;
    page.type(ledger(), '가상 장부 이름 넷');
    await saveHeld('/ledger/names/store', () => {
      assert.equal(locked(), 10, '저장 답을 기다리는 사이 다른 종류를 누를 수 있어요');
      page.type(ledger(), '가상 장부 이름 다섯');
    });
    assert.deepEqual(server.db.names.store, [['1', '가상 장부 이름 넷']]);
    assert.equal(locked(), 0, '답이 왔는데 종류 단추가 잠겨 있어요');
    server.db.fail = method => method === 'PUT';
    await page.save('sdNames');
    await page.settle();
    assert.equal(page.msg('sdNames'), OFF.data.error.message);
    assert.equal(locked(), 0, '저장이 실패하니 종류 단추가 잠긴 채예요');
    assert.equal(ledger().value, '가상 장부 이름 다섯');
    server.db.fail = () => false;
    // 대리점 켜기도 같아요.
    await kind('대리점');
    const on = n => page.root.querySelectorAll('#sdNames table.ln-agency input[type="checkbox"]')[n];
    page.check(on(0), false);
    await saveHeld('/ledger/names/agency', () => page.check(on(1), false));
    assert.deepEqual(server.db.names.agency, [['KT|가상대리점2', '가상대리점2']]);
    assert.equal(on(1).checked, false, '저장하는 사이 끈 대리점이 도로 켜졌어요');
    assert.equal(page.leave(), 1);
  });
});

test('names_going_to_another_kind_while_saving_shows_the_saved_name', async () => {
  // PCADMIN-5: ⑭의 [저장] 답을 기다리는 사이 다른 종류에 다녀오려고 눌러도, 답이 온 뒤의 표는 저장된 이름이에요. 전에는 저장하기 전
  // 이름이 남아 있었고(서버에는 새 이름), 거기에 줄을 더해 저장하면 방금 저장한 이름까지 옛 이름으로 되돌아갔어요.
  const server = salesServer({ names: { store: [['1', '가상매장']], plan: [['SK|가상요금제', '가상']] } });
  await salesPage(server, async page => {
    const cells = cls => page.root.querySelectorAll(`#sdNames input.${cls}`);
    // 브라우저처럼 잠긴 단추는 눌리지 않아요. 물음 창이 뜨면 [예]예요.
    const kind = async text => {
      const btn = page.button(text, page.one('#sdNames .ln-kinds'));
      if (btn.disabled) return;
      page.click(btn);
      await page.settle();
      if (page.dialogs().length) await page.answer('예');
    };
    await kind('요금제');
    page.type(cells('ln-ledger')[0], '고친 요금제');
    const release = hold(server.db, 'PUT', '/ledger/names/plan');
    const saving = page.save('sdNames');
    await page.settle();
    await kind('매장');
    await kind('요금제');
    release();
    await saving;
    await page.settle();
    assert.deepEqual(server.db.names.plan, [['SK|가상요금제', '고친 요금제']]);
    assert.equal(cells('ln-ledger')[0].value, '고친 요금제', '저장했는데 저장하기 전 이름이 보여요');
    assert.equal(page.leave(), 0);
    await page.click(page.button('줄 더하기', page.one('#sdNames')));
    page.type(cells('ln-ours')[1], 'SK|가상요금제2');
    page.type(cells('ln-ledger')[1], '가상2');
    await page.save('sdNames');
    await page.settle();
    assert.deepEqual(server.db.names.plan, [['SK|가상요금제', '고친 요금제'], ['SK|가상요금제2', '가상2']], '앞에서 저장한 이름이 되돌아갔어요');
  });
});

test('names_saves_the_kind_on_screen_even_if_another_was_pressed_while_saving', async () => {
  // PCADMIN-5: [저장] 답을 기다리는 사이 누른 종류 단추의 물음 창이 떠 있을 때 답이 와도, [저장]은 늘 보이는 표를 보내요. 전에는 화면은
  // 매장인데 요금제 줄을 보내서, 고친 매장 이름은 저장되지 않고 사라졌어요.
  const server = salesServer({ names: { store: [['1', '가상매장']], plan: [['SK|가상요금제', '가상']] } });
  await salesPage(server, async page => {
    const ledger = () => page.one('#sdNames input.ln-ledger');
    page.type(ledger(), '가상 장부 이름');
    const release = hold(server.db, 'PUT', '/ledger/names/store');
    const saving = page.save('sdNames');
    await page.settle();
    const plan = page.button('요금제', page.one('#sdNames .ln-kinds'));
    if (!plan.disabled) page.click(plan);
    await page.settle();
    release();
    await saving;
    await page.settle();
    if (page.dialogs().length) await page.answer('예');
    assert.equal(page.one('#sdNames .ln-kinds button.on').textContent, '매장');
    page.type(ledger(), '가상 장부 이름 둘');
    await page.save('sdNames');
    await page.settle();
    assert.deepEqual(page.sends().map(c => c.path), ['/ledger/names/store', '/ledger/names/store'], '보이는 표가 아닌 종류를 보냈어요');
    assert.deepEqual(server.db.names, { store: [['1', '가상 장부 이름 둘']], plan: [['SK|가상요금제', '가상']] });
    assert.equal(page.leave(), 0);
  });
});

/** ⑭의 종류 고르기 · 줄 더하기 · 저장(끝난 뒤의 알림 글). */
function namesHands(page) {
  const box = () => page.one('#sdNames');
  const cells = cls => box().querySelectorAll(`input.${cls}`);
  return {
    kind: async text => {
      const run = page.click(page.button(text, page.one('#sdNames .ln-kinds')));
      await page.settle();
      if (page.dialogs().length) await page.answer('예');
      await run;
    },
    add: async (ours, ledger) => {
      await page.click(page.button('줄 더하기', box()));
      page.type(cells('ln-ours').at(-1), ours);
      page.type(cells('ln-ledger').at(-1), ledger);
    },
    save: async () => {
      await page.save('sdNames');
      await page.settle();
      return page.msg('sdNames');
    },
    /** 화면에 보이는 줄. */
    rows: () => cells('ln-ours').map((el, i) => [el.value, cells('ln-ledger')[i].value]),
    locked: () => box().all().filter(el => el.tag === 'button' && el.disabled).length,
  };
}

const NAMES_CHANGED = '다른 곳에서 먼저 저장했어요. 이 표를 적어 둔 뒤 화면을 다시 열어 주세요';

test('names_other_window_saved_first_is_told_and_rows_stay', async () => {
  // SEAMPC-6: 두 창에서 판매루트를 하나씩 더하면, 나중 [저장]이 앞 창이 더한 줄을 말없이 지웠어요(둘 다 '저장했어요'였어요). ④~⑫처럼 보내기 바로
  // 앞에 다시 읽어 견줘서, 다르면 보내지 않고 알려요. 적던 줄은 그대로고, 다시 열어 더하면 둘 다 남아요.
  const [one, two, three] = [1, 2, 3].map(n => [`가상루트${n}`, `장부루트${n}`]);
  const server = salesServer({ names: { store: [['1', '가상매장']], route: [one], agency: [['SK|가상대리점', '가상대리점']] } });
  await salesPage(server, async page => {
    const at = namesHands(page);
    await at.kind('판매루트');
    await at.add(...three);
    server.db.names = { ...server.db.names, route: [one, two] };
    assert.equal(await at.save(), NAMES_CHANGED);
    assert.deepEqual(page.sends(), [], '앞 창이 더한 줄을 지우는 것을 보냈어요');
    assert.deepEqual(at.rows(), [one, three], '적던 줄이 사라졌어요');
    assert.equal(page.leave(), 1);
    assert.equal(at.locked(), 0, '멈춘 뒤 단추가 잠겨 있어요');
    assert.equal(await at.save(), NAMES_CHANGED, '다시 누르니 앞 창이 더한 줄을 지워요');
    // 그 종류만 막아요: 앞 창이 바꾼 판매루트 때문에 매장 저장까지 막지 않아요.
    await at.kind('매장');
    page.type(page.one('#sdNames input.ln-ledger'), '고친 매장');
    assert.equal(await at.save(), '저장했어요(1줄)');
    // 다시 열면 둘 다 보이고, 이어서 더하면 셋 다 남아요.
    await reopenSales(page);
    const again = namesHands(page);
    await again.kind('판매루트');
    assert.deepEqual(again.rows(), [one, two]);
    await again.add(...three);
    assert.equal(await again.save(), '저장했어요(3줄)');
    assert.deepEqual(server.db.names.route, [one, two, three]);
    // 대리점 켜기도 같아요.
    await again.kind('대리점');
    server.db.names = { ...server.db.names, agency: [['KT|가상대리점2', '가상대리점2'], ['SK|가상대리점', '가상대리점']] };
    page.check(page.one('#sdNames table.ln-agency input[type="checkbox"]'), false);
    const sent = page.sends().length;
    assert.equal(await again.save(), NAMES_CHANGED);
    assert.equal(page.sends().length, sent, '다른 창이 켠 대리점을 끄는 것을 보냈어요');
  });
});

test('names_my_own_saves_are_not_taken_for_another_window', async () => {
  // SEAMPC-6: 서버는 우리 이름 차례로 주고 화면은 적은 차례라, 차례만 다른 것은 같은 것으로 봐요. 보냈는데 답을 못 받은 값도 내 것이에요. 견줄
  // 값을 못 읽으면 보내지 않고 까닭을 알려요.
  const server = salesServer({ names: { store: [['1', '가상매장']] } });
  await salesPage(server, async page => {
    const at = namesHands(page);
    await at.kind('판매루트');
    await at.add('나 루트', '장부 나');
    await at.add('가 루트', '장부 가');
    // 저장하는 사이 더 적으면 다시 그리지 않아서 화면은 적은 차례 그대로예요. 이어서 저장돼요.
    const release = hold(server.db, 'PUT', '/ledger/names/route');
    const saving = at.save();
    await page.settle();
    await at.add('다 루트', '장부 다');
    release();
    assert.equal(await saving, '저장했어요(2줄)');
    assert.deepEqual(server.db.names.route.map(r => r[0]), ['가 루트', '나 루트']);
    assert.deepEqual(at.rows().map(r => r[0]), ['나 루트', '가 루트', '다 루트']);
    assert.equal(await at.save(), '저장했어요(3줄)', '내가 저장한 것을 다른 곳에서 저장했다고 해요');
    // 서버는 저장했는데 답만 못 받았어요: 다시 누르면 저장돼요.
    let lost = true;
    globalThis.fetch = (before => async (url, init) => {
      const r = await before(url, init);
      if (init.method !== 'PUT' || !lost) return r;
      lost = false;
      throw new TypeError('끊겼어요');
    })(globalThis.fetch);
    await at.add('라 루트', '장부 라');
    assert.doesNotMatch(await at.save(), /저장했어요/);
    assert.equal(server.db.names.route.length, 4);
    await at.add('마 루트', '장부 마');
    assert.equal(await at.save(), '저장했어요(5줄)', '답을 못 받은 내 저장을 다른 곳에서 저장했다고 해요');
    // 견줄 값을 못 읽음.
    await at.add('바 루트', '장부 바');
    const sent = page.sends().length;
    server.db.fail = (method, path) => method === 'GET' && path === '/ledger/names';
    assert.equal(await at.save(), OFF.data.error.message);
    assert.equal(page.sends().length, sent, '견줄 값을 못 읽었는데 보냈어요');
    assert.equal(at.locked(), 0);
    assert.equal(at.rows().length, 6);
    assert.equal(page.leave(), 1);
  });
});

test('salesdata_answer_out_of_view_is_told_by_toast', async () => {
  // LEFT-18: [자료]의 긴 카드는 [저장]이 표 아래에, 답은 카드 맨 위에 있어요. 답이 화면 밖이면 같은 글을 잠깐 뜨는 알림으로도 보여요: 안 보이면
  // 저장됐는지 틀렸는지 몰라요. 화면 안이면 전처럼 그 자리 글만이에요. 저절로 바뀌는 글은 알림이 없어요. 진짜 자리는 pc.e2e.cjs의
  // salesdata_answer_in_view가 재요.
  priceDraftClear();
  const server = salesServer();
  await salesPage(server, async page => {
    /** 그 카드의 알림 글을 창(높이 800px)의 그 자리에 둬요. */
    const put = (top, ...ids) => ids.forEach(id => { page.one(`#${id}Msg`).box = { top, bottom: top + 20 }; });
    /** 그 일을 하는 사이 뜬 알림들 · 끝난 뒤 그 카드의 글. */
    const told = async (id, work) => {
      const before = page.toasts().length;
      await work();
      await page.settle();
      return [page.toasts().slice(before), page.msg(id)];
    };
    const both = text => [[text], text];
    const down = OFF.data.error.message;
    assert.deepEqual(page.toasts(), [], '처음 그리는데 알림이 떴어요');
    page.type(page.cell('sdSet', 0, 'KT'), '90000');
    assert.deepEqual(await told('sdSet', () => page.save('sdSet')), [[], '저장했어요'], '답이 화면에 보이는데 알림이 또 떠요');
    put(-300, 'sdSource', 'sdRuns', 'sdSet', 'sdAdds', 'sdHide', 'sdImport', 'sdNames', 'sdPrice');
    // ④: 저장됨 · 견줄 값을 못 읽음 · 저장하지 못함. 화면 아래로 벗어나도 같아요.
    page.type(page.cell('sdSet', 0, 'KT'), '80000');
    assert.deepEqual(await told('sdSet', () => page.save('sdSet')), both('저장했어요'), '저장했다는 말이 화면 밖에만 있어요');
    page.type(page.cell('sdSet', 0, 'KT'), '70000');
    server.db.fail = () => true;
    assert.deepEqual(await told('sdSet', () => page.save('sdSet')), both(down), '저장하지 못한 까닭이 화면 밖에만 있어요');
    server.db.fail = method => method === 'PUT';
    put(790, 'sdSet');
    assert.deepEqual(await told('sdSet', () => page.save('sdSet')), both(down));
    server.db.fail = () => false;
    // ⑦: 틀린 줄 · 다른 곳에서 먼저 저장함.
    await page.click(page.button('줄 더하기', page.one('#sdAdds')));
    page.pick(page.cell('sdAdds', 1, '통신사'), 'KT');
    page.pick(page.cell('sdAdds', 1, '칸'), '부가1');
    page.type(page.cell('sdAdds', 1, '이름'), '가상부가2');
    page.type(page.cell('sdAdds', 1, '월요금'), 'abc');
    assert.deepEqual(await told('sdAdds', () => page.save('sdAdds')), both('2번째 줄 월요금이 숫자가 아니에요'));
    page.type(page.cell('sdAdds', 1, '월요금'), '2000');
    server.db.values = { ...server.db.values, adds: [] };
    assert.deepEqual(await told('sdAdds', () => page.save('sdAdds')),
      both('다른 곳에서 먼저 저장했어요. 이 표를 적어 둔 뒤 화면을 다시 열어 주세요'));
    // ③ · ⑥ · ⑬.
    assert.deepEqual(await told('sdSource', () => page.save('sdSource')), both('저장했어요'));
    server.db.fail = method => method === 'PUT' && { status: 400, data: { error: { code: 'bad_request', message: '틀렸어요' } } };
    assert.deepEqual(await told('sdSource', () => page.save('sdSource')), both('주소 모양이 맞지 않아요 — https로 시작하는 사이트 주소만 적어요'));
    server.db.fail = () => false;
    assert.deepEqual(await told('sdHide', () => page.save('sdHide')), both('저장했어요'));
    server.db.fail = method => method === 'GET';
    assert.deepEqual(await told('sdHide', () => page.save('sdHide')), both(down));
    assert.deepEqual(await told('sdImport', () => page.click(page.one('#sdExport'))), both(`지금 값을 내려받지 못했어요: ${down}`));
    // ⑭: 저장됨 · 저장하지 못함 · [장부 목록 지금 받기].
    server.db.fail = () => false;
    assert.deepEqual(await told('sdNames', () => page.save('sdNames')), both('저장했어요(1줄)'));
    server.db.fail = method => method === 'PUT';
    assert.deepEqual(await told('sdNames', () => page.save('sdNames')), both(down));
    const lists = answer => {
      server.db.fail = (method, path) => path === '/ledger/lists/fetch' && answer;
      return told('sdNames', () => page.click(page.button('장부 목록 지금 받기')));
    };
    assert.deepEqual(await lists(OFF), both(down));
    assert.deepEqual(await lists({ status: 200, data: { lists: null, lists_at: 1000 } }), both('장부 목록을 받았어요'));
    // ⑯: 저장됨 · 틀린 칸 · 다른 곳에서 먼저 저장함.
    const price = () => told('sdPrice', () => page.click(page.one('#pv-save')));
    assert.deepEqual(await price(), both('단가표 설정을 저장했어요'));
    await page.click(page.button('공통 조건 줄 더하기'));
    page.type(page.one('#sdPrice .pv-conds input.pv-add'), 'abc');
    const [wrong, text] = await price();
    assert.deepEqual(wrong, [text]);
    assert.notEqual(text, '단가표 설정을 저장했어요');
    page.type(page.one('#sdPrice .pv-conds input.pv-name'), '할부');
    page.type(page.one('#sdPrice .pv-conds input.pv-add'), '3');
    server.db.price = { ...server.db.price, v: 9 };
    assert.deepEqual(await price(), both('다른 곳에서 먼저 저장했어요. 다시 불러와 주세요'));
    // 된 뒤 마디를 다시 읽지 못했으면 그 말도 떠요. 앞에 뜬 글은 또 뜨지 않아요.
    server.db.fail = method => method === 'GET';
    const upload = await told('sdPrice', () => uploadPrice(page));
    assert.equal(upload[0].length, 2, upload[0].join(' / '));
    assert.match(upload[0][0], /^단가표 판 7을\(를\) 올렸어요/);
    assert.equal(upload[0][1], `화면을 다시 읽지 못했어요: ${down}`);
    assert.equal(upload[1], upload[0].join(' · '));
    // ①: 누른 것의 답만 떠요. 받기가 끝나 저절로 바뀐 글은 그 자리 글만이에요.
    server.db.fail = (method, path) => path === '/sales/fetch' && { status: 200, data: { started: true } };
    assert.deepEqual(await told('sdRuns', () => page.click(page.button('지금 받기'))), [['받기를 시작했어요'], '받기가 끝났어요'], '저절로 바뀐 글이 알림으로 떴어요');
  });
  priceDraftClear();
  // 알림은 화면 아래 가운데에 떠서 칸이나 단추 위에 놓여요. 떠 있는 4초 동안에도 그 밑이 눌려야 해요(진짜 화면은 pc.e2e.cjs의 toast_lets_clicks_through).
  assert.match(fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8'), /\n\.toast \{[^}]*pointer-events: none;/, '알림이 가린 칸과 단추가 눌리지 않아요');
});

test('names_fetching_lists_keeps_the_box_being_typed_in', async () => {
  // SEAMPC-7과 같은 일: ⑭ [장부 목록 지금 받기]는 장부에 다녀오느라 몇 초 걸려요. 그 사이 줄을 적고 있으면, 답이 온 순간 표를 통째로 다시 그려서 커서가
  // 사라지고 이어 친 글이 들어가지 않았어요(받지 못해 바뀐 것이 없을 때도요). 적는 칸은 그대로 두고 고르는 목록만 바꿔요. 진짜 커서는 pc.e2e.cjs의
  // names_fetching_lists_keeps_typing이 봐요.
  const server = salesServer({ names: { store: [['1', '가상매장']], plan: [['SK|가상요금제', '가상']] } });
  await salesPage(server, async page => {
    const at = namesHands(page);
    const all = sel => page.root.querySelectorAll(`#sdNames ${sel}`);
    const boxes = () => all('table.ln-rows input');
    /** [장부 목록 지금 받기]의 답을 붙들어 둔 사이 work를 하고, 답을 풀어요. → 답이 오기 바로 앞의 find() */
    const fetching = async (answer, work, find = boxes) => {
      server.db.fail = (method, path) => path === '/ledger/lists/fetch' && answer;
      const release = hold(server.db, 'POST', '/ledger/lists/fetch');
      const run = page.click(page.button('장부 목록 지금 받기'));
      await page.settle();
      await work();
      const before = find();
      release();
      await run;
      await page.settle();
      return before;
    };
    const lists = (cols, agencies = []) => ({ status: 200, data: { lists: { plans: { heads: ['요금제'], cols: [cols] }, agencies }, lists_at: 1000 } });
    const picks = () => all('.ln-ledger-cell').map(cell => cell.querySelectorAll('select.ln-pick').map(el => el.options.map(o => o.value).filter(Boolean)));
    const same = (before, why, find = boxes) => assert.ok(find().length === before.length && find().every((el, i) => el === before[i]), why);
    await at.kind('요금제');
    // 받지 못했어요: 바뀐 것이 없으니 아무것도 새로 그리지 않고, 단추만 다시 눌려요.
    const everything = () => page.one('#sdNames').querySelectorAll('div, button, table, tr, input');
    same(await fetching(OFF, () => at.add('SK|가상요금제2', '가상 '), everything), '받지 못했는데 적던 칸을 새로 만들었어요', everything);
    assert.deepEqual([page.msg('sdNames'), at.locked(), picks()], [OFF.data.error.message, 0, [[], []]]);
    page.type(boxes().at(-1), '가상 둘');
    // 받았어요: 줄마다 고르는 목록이 생기고, 적던 칸과 덜 적은 칸의 빨간 표시는 그대로예요.
    await at.add('SK|가상요금제3', '');
    await at.save();
    const before = await fetching(lists(['목록하나', '목록둘']), () => page.type(boxes()[4], 'SK|가상요금제3 고'));
    same(before, '목록을 받으니 적던 칸을 새로 만들었어요');
    assert.equal(before[5].attrs['aria-invalid'], 'true', '어느 칸이 비었는지 표시가 없어졌어요');
    assert.deepEqual([page.msg('sdNames'), at.locked(), picks()], ['장부 목록을 받았어요', 0, Array(3).fill([['목록하나', '목록둘']])]);
    assert.match(page.one('#sdNames .ln-lists-at').textContent, /^장부 목록 받은 때: /);
    page.type(before[4], 'SK|가상요금제3 고침');
    page.pick(all('select.ln-pick')[2], '목록둘');
    assert.deepEqual([before[5].value, before[5].attrs['aria-invalid']], ['목록둘', undefined]);
    // 다시 받으면 새 목록으로 바뀌어요. 줄을 더하면 그 줄도 새 목록이에요.
    same(await fetching(lists(['목록셋']), () => {}), '다시 받으니 적던 칸을 새로 만들었어요');
    assert.deepEqual(picks(), Array(3).fill([['목록셋']]));
    await at.add('SK|가상요금제4', '넷');
    assert.deepEqual(picks(), Array(4).fill([['목록셋']]));
    assert.equal(await at.save(), '저장했어요(4줄)');
    assert.deepEqual(server.db.names.plan.map(r => r[1]), ['가상', '가상 둘', '목록둘', '넷']);
    // 받는 사이 [저장]까지 눌러 표가 새로 그려졌으면, 늦게 온 목록은 지금 보이는 표에 들어가요.
    await fetching(lists(['목록넷']), async () => {
      page.type(boxes()[1], '가상 하나');
      assert.equal(await at.save(), '저장했어요(4줄)');
      assert.deepEqual([at.locked(), picks()], [0, Array(4).fill([])]);
    });
    assert.deepEqual([page.msg('sdNames'), picks()], ['장부 목록을 받았어요', Array(4).fill([['목록넷']])], '받은 목록이 지금 보이는 표에 없어요');
    assert.match(page.one('#sdNames .ln-lists-at').textContent, /^장부 목록 받은 때: /);
    // 대리점 표는 받은 목록으로 줄이 생겨요. 켜 둔 것은 그대로예요.
    const agencies = () => all('table.ln-agency tbody tr').map(tr => [tr.kids[1].textContent, tr.querySelector('input').checked]);
    await at.kind('대리점');
    assert.deepEqual(agencies(), []);
    await fetching(lists([], [['SK', '가상대리점']]), () => {});
    assert.deepEqual(agencies(), [['가상대리점', false]]);
    page.check(all('table.ln-agency input')[0], true);
    await fetching(lists([], [['SK', '가상대리점'], ['SK', '가상대리점2']]), () => {});
    assert.deepEqual(agencies(), [['가상대리점', true], ['가상대리점2', false]]);
  });
});

test('names_half_blank_cell_is_marked_until_filled', async () => {
  // LEFT-18: ⑭에서 한쪽만 적은 줄이 있으면 말만으로는 긴 표의 어느 줄인지 몰라요. ⑮처럼 빈 칸을 빨간 테두리로 표시하고 커서를 넣어요. 그 칸을
  // 채우면(장부 목록에서 골라도) 표시를 지워요.
  const server = salesServer({ names: { store: [['1', '가상매장']], plan: [['SK|가상요금제', '가상']] } });
  server.db.fail = (method, path) => method === 'GET' && path === '/ledger/names' && {
    status: 200, data: { names: server.db.names, lists: { plans: { heads: ['요금제'], cols: [['가상', '가상둘']] } }, lists_at: 1000, needed: {} },
  };
  await salesPage(server, async page => {
    const HALF = '우리 이름과 장부 이름을 둘 다 적어 주세요';
    const lines = () => page.root.querySelectorAll('#sdNames table.ln-rows tbody tr');
    const cells = () => lines().flatMap((tr, n) => tr.all().filter(el => ['input', 'select'].includes(el.tag)).map(el => [`${n} ${el.attrs['aria-label']}`, el]));
    const cell = (cls, n) => lines()[n].querySelector(`.${cls}`);
    const save = async () => {
      cells().forEach(([, el]) => { el.focused = false; });
      await page.save('sdNames');
      await page.settle();
    };
    /** 표시한 칸들 · 커서를 넣은 칸들('줄 번호 칸 이름'). */
    const seen = () => [cells().filter(([, el]) => el.attrs['aria-invalid'] === 'true'), cells().filter(([, el]) => el.focused)]
      .map(list => list.map(([name]) => name).join(' / '));
    await page.click(page.button('요금제', page.one('#sdNames .ln-kinds')));
    await page.settle();
    const more = () => page.click(page.button('줄 더하기', page.one('#sdNames')));
    await more();
    await more();
    page.type(cell('ln-ours', 1), 'SK|가상요금제2');
    page.type(cell('ln-ledger', 2), '가상셋');
    await save();
    assert.equal(page.msg('sdNames'), HALF);
    assert.deepEqual(seen(), ['1 장부 이름', '1 장부 이름'], '어느 칸이 비었는지 보이지 않아요');
    page.type(cell('ln-ledger', 0), '가상 하나');
    assert.equal(seen()[0], '1 장부 이름', '다른 칸을 적었는데 빈 칸 표시가 없어졌어요');
    page.pick(cell('ln-pick', 1), '가상둘');
    assert.equal(seen()[0], '', '채운 칸이 아직 비었다고 해요');
    await save();
    assert.deepEqual(seen(), ['2 우리 이름', '2 우리 이름'], '앞의 표시가 남았거나 다른 칸을 표시했어요');
    page.type(cell('ln-ours', 2), 'SK|가상요금제3');
    assert.equal(seen()[0], '');
    assert.deepEqual(page.sends(), [], '덜 적은 줄이 있는데 보냈어요');
    await save();
    assert.deepEqual(server.db.names.plan, [['SK|가상요금제', '가상 하나'], ['SK|가상요금제2', '가상둘'], ['SK|가상요금제3', '가상셋']]);
    // 매장은 우리 이름이 고르는 칸이에요.
    await page.click(page.button('매장', page.one('#sdNames .ln-kinds')));
    await page.settle();
    page.pick(cell('ln-ours-store', 0), '');
    await save();
    assert.deepEqual(seen(), ['0 우리 매장', '0 우리 매장']);
    page.pick(cell('ln-ours-store', 0), '1');
    assert.equal(seen()[0], '');
  });
  assert.match(fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8'),
    /table\.ln-rows \[aria-invalid="true"\] \{ border-color: var\(--bad\); outline: 2px solid var\(--bad\); \}/, '표시한 칸이 다른 칸과 똑같아 보여요');
});

test('forms_conf_drafts_survive_redraw_and_only_changes_are_sent', async () => {
  // PCADMIN-5 · HANDOFFICE-4 · SRVSALES-8 · SRVSALES-9: ⑮ 서식지 설정에 적던 값은 마디를 다시 그려도 남고, [저장]은 바꾼 칸만 보내요.
  const server = salesServer();
  await salesPage(server, async page => {
    const phones = () => page.root.querySelectorAll('#sdForms input.fv-sphone');
    const redraw = () => page.click(page.button('지금 다 받기'));
    page.type(phones()[0], '02-555-0199');
    page.type(page.one('#sdForms input.fv-aform'), '가상대리점 새 이름');
    assert.equal(page.leave(), 2);
    const old = phones()[0];
    await redraw();
    await page.settle();
    assert.ok(phones()[0] !== old, '다시 그리지 않았어요');
    assert.equal(phones()[0].value, '02-555-0199', '다시 그려서 적던 전화가 사라졌어요');
    assert.equal(page.one('#sdForms input.fv-aform').value, '가상대리점 새 이름');
    assert.equal(page.root.querySelectorAll('#sdForms .fv-conf').length, 1);
    assert.equal(page.leave(), 2);
    // 그사이 다른 PC가 둘째 매장 전화를 저장했어요.
    server.db.conf.stores[1].phone = '02-555-0202';
    server.db.fail = () => true;
    await page.click(page.button('저장', page.one('#sdForms .fv-conf')));
    await page.settle();
    assert.equal(phones()[0].value, '02-555-0199', '저장이 실패해도 적던 값은 그대로예요');
    assert.equal(page.leave(), 2);
    server.db.fail = () => false;
    await page.click(page.button('저장', page.one('#sdForms .fv-conf')));
    await page.settle();
    assert.equal(page.msg('sdForms'), '서식지 설정을 저장했어요');
    assert.deepEqual(page.sends().at(-1).body, {
      stores: [{ place_id: 1, phone: '02-555-0199' }], agencies: { SK: [{ name: '가상대리점', form: '가상대리점 새 이름' }] },
    });
    assert.equal(server.db.conf.stores[1].phone, '02-555-0202', '다른 PC가 저장한 전화가 옛 값으로 돌아갔어요');
    assert.equal(page.leave(), 0);
    await redraw();
    await page.settle();
    assert.deepEqual(phones().map(el => el.value), ['02-555-0199', '02-555-0202']);
    assert.equal(page.leave(), 0);
  });
});

test('forms_fetch_failure_keeps_typed_settings', async () => {
  // PCADMIN-5 · HANDOFFICE-4: [지금 다 받기]가 실패하면 까닭만 적고 다시 그리지 않아요. 서버에 아예 닿지 않아도 ⑮에 적던 칸과 [저장]이
  // 그대로 있어요(전에는 오류 한 줄만 남아 적던 것을 볼 수도 저장할 수도 없었어요).
  const server = salesServer({ kit: fs.readFileSync(new URL('./forms-kit.json', import.meta.url), 'utf8') });
  await salesPage(server, async page => {
    const phone = () => page.one('#sdForms input.fv-sphone');
    const press = async () => {
      const btn = page.button('지금 다 받기');
      const seen = page.calls.length;
      await page.click(btn);
      await page.settle();
      return { btn, paths: page.calls.slice(seen).map(c => c.path) };
    };
    const stays = () => {
      assert.equal(page.root.querySelector('#sdForms p.error'), null, '⑮가 오류 한 줄로 바뀌었어요');
      assert.equal(phone().value, '02-555-0199', '적던 전화가 사라졌어요');
      assert.ok(page.button('저장', page.one('#sdForms .fv-conf')), '[저장]이 사라졌어요');
      assert.equal(page.leave(), 1);
    };
    page.type(phone(), '02-555-0199');
    server.db.fail = () => true;
    let got = await press();
    stays();
    assert.deepEqual(got.paths, ['/forms/bg/fetch'], '못 받았는데 다시 읽었어요');
    assert.equal(page.msg('sdForms'), OFF.data.error.message);
    assert.equal(got.btn.disabled, false, '다시 누를 수 없어요');
    // 받기는 시작됐는데 마디를 다시 읽지 못했어요: 앞 몸을 그대로 두고 까닭을 같이 적어요. 단추도 다시 눌려요.
    server.db.fail = method => method === 'GET';
    got = await press();
    stays();
    assert.equal(page.msg('sdForms'), `바탕 그림 받기를 시작했어요 · 화면을 다시 읽지 못했어요: ${OFF.data.error.message}`);
    assert.equal(got.btn.disabled, false, '다시 누를 수 없어요');
    // 설정만 못 읽어도(앞부분은 이미 그린 뒤) 앞 몸 그대로예요.
    server.db.fail = (method, path) => method === 'GET' && path === '/forms/conf';
    await press();
    stays();
    assert.equal(page.root.querySelectorAll('#sdForms .fv-head').length, 1, '마디가 두 번 그려졌어요');
    // 다시 되면 새로 그리고 적던 값을 얹어요. 그대로 저장돼요.
    server.db.fail = () => false;
    const old = phone();
    await press();
    assert.ok(phone() !== old, '다시 그리지 않았어요');
    stays();
    await page.click(page.button('저장', page.one('#sdForms .fv-conf')));
    await page.settle();
    assert.equal(server.db.conf.stores[0].phone, '02-555-0199');
    assert.equal(page.leave(), 0);
    // 저장 안 한 것이 없으면 전처럼 그 자리에 까닭만 적어요.
    server.db.fail = method => method === 'GET';
    await press();
    assert.equal(page.one('#sdForms p.error').textContent, OFF.data.error.message);
  });
});

test('forms_page_check_keeps_settings_text_and_page_edits_are_counted', async () => {
  // PCADMIN-5: 장을 [맞음] · [고칠 것]으로 저장해도 아래 서식지 설정에 적던 전화는 그대로예요.
  // PCADMIN-4: 저장하지 않은 장(옮긴 양 · 메모)도 떠날 때 물을 수 있게 세고, 저장하면 세지 않아요.
  const server = salesServer({ kit: fs.readFileSync(new URL('./forms-kit.json', import.meta.url), 'utf8') });
  await salesPage(server, async page => {
    const chip = n => page.root.querySelectorAll('#sdForms button.fv-pg')[n];
    const label = text => page.one('#sdForms').all().find(el => el.attrs['aria-label'] === text);
    const move = () => page.click(label('오른쪽으로'));
    await page.click(chip(0));
    assert.equal(page.leave(), 0, '장을 열기만 했어요');
    page.type(page.one('#sdForms input.fv-sphone'), '02-555-0199');
    await move();
    page.type(page.one('#fv-memo'), '칸이 밀려요');
    assert.equal(page.leave(), 2, '전화 한 칸과 고른 장 하나예요');
    await page.click(page.button('고칠 것', page.one('#sdForms .fv-edit')));
    await page.settle();
    assert.equal(page.msg('sdForms'), '가입신청서 (시험) 1장: 고칠 것(으)로 저장했어요');
    assert.deepEqual(server.db.checks, [{ doc: 'SKT_NEW', page: 0, state: 'fix', dx: 1, dy: 0, memo: '칸이 밀려요' }]);
    assert.equal(page.one('#sdForms input.fv-sphone').value, '02-555-0199', '장을 저장하니 적던 전화가 사라졌어요');
    assert.equal(page.leave(), 1, '저장한 장은 세지 않아요');
    // 보내는 사이 다른 장을 눌러도 저장한 장의 글 · 값이 그 장에 섞이지 않아요.
    let release;
    const held = new Promise(done => { release = done; });
    server.db.before = async method => {
      if (method === 'PUT') await held;
    };
    const run = page.click(page.button('맞음', page.one('#sdForms .fv-edit')));
    await page.click(chip(1));
    release();
    await run;
    await page.settle();
    assert.equal(page.msg('sdForms'), '가입신청서 (시험) 1장: 맞음(으)로 저장했어요');
    assert.equal(page.one('#fv-memo').value, '', '다른 장에 앞 장의 메모가 들어갔어요');
    assert.equal(page.leave(), 1, '열기만 한 장을 고친 것으로 세요');
    assert.deepEqual(server.db.checks.map(r => [r.page, r.state]), [[0, 'ok']]);
  });
});

/** ⑮ 장 확인을 띄워요. chip(n)은 n째 장 단추, press(글)는 고른 장의 [맞음] · [고칠 것], puts()는 보낸 장 확인들이에요. */
async function formsPage(work) {
  const server = salesServer({ kit: fs.readFileSync(new URL('./forms-kit.json', import.meta.url), 'utf8') });
  await salesPage(server, async page => {
    page.chip = n => page.root.querySelectorAll('#sdForms button.fv-pg')[n];
    page.act = text => page.button(text, page.one('#sdForms .fv-edit'));
    page.press = async text => {
      await page.click(page.act(text));
      await page.settle();
    };
    page.puts = () => page.sends().filter(c => c.method === 'PUT').map(c => c.body);
    await work(page, server);
  });
}

test('forms_page_check_stops_when_someone_saved_meanwhile', async () => {
  // 설치 전 점검 RACE-4: 둘이 나눠 장을 볼 때, 먼저 연 화면의 [맞음] · [고칠 것]이 그사이 다른 사람이 적은 옮긴 양과 메모를 말없이 지웠어요.
  // 이제 저장하기 전에 다시 읽어서, 다르면 보내지 않고 누가 저장했는지와 그 값을 보여 줘요. 보고 다시 누르면 그 값으로 저장해요.
  await formsPage(async (page, server) => {
    await page.click(page.chip(0));
    server.db.checks = [{ doc: 'SKT_NEW', page: 0, fp: 'f', state: 'fix', dx: 5, dy: 1, memo: '칸이 밀려요', by: '김시험', at: 1000 }];
    await page.press('맞음');
    assert.deepEqual(page.puts(), [], '다른 사람이 저장한 장을 덮어썼어요');
    assert.equal(page.msg('sdForms'), '가입신청서 (시험) 1장: 그 사이 김시험님이 이 장을 저장했어요. 새 값을 보고 다시 눌러 주세요');
    assert.equal(page.one('#fv-memo').value, '칸이 밀려요');
    assert.equal(page.one('#sdForms .fv-shift').textContent, '오른쪽 5 · 아래 1');
    assert.equal(page.chip(0).textContent, '1장 · 고칠 것');
    assert.equal(page.root.querySelectorAll('#sdForms .fv-fixlist li').length, 1);
    assert.equal(page.leave(), 0, '불러온 값을 고친 것으로 세요');
    // 보고 다시 누르면 그 값으로 한 번만 보내요.
    await page.press('맞음');
    assert.deepEqual(page.puts(), [{ fp: '', state: 'ok', dx: 5, dy: 1, memo: '칸이 밀려요' }]);
    assert.equal(page.msg('sdForms'), '가입신청서 (시험) 1장: 맞음(으)로 저장했어요');
    // 내가 저장한 줄은 다른 사람이 저장한 것으로 보지 않아요. 빨리 두 번 눌러도 한 번만 보내요.
    const again = page.act('고칠 것');
    await Promise.all([page.click(again), page.click(again)]);
    await page.settle();
    assert.equal(page.puts().length, 2);
    assert.equal(page.msg('sdForms'), '가입신청서 (시험) 1장: 고칠 것(으)로 저장했어요');
    // [맞음]을 잘못 누르고 바로 [고칠 것]을 누르면 나중에 누른 것이 남아요.
    await Promise.all([page.click(page.act('맞음')), page.click(page.act('고칠 것'))]);
    await page.settle();
    assert.deepEqual(server.db.checks.map(r => r.state), ['fix']);
    assert.equal(page.puts().length, 4);
  });
});

test('forms_page_check_quick_presses_go_in_order', async () => {
  // RACE-4: [맞음]을 잘못 누르고 바로 [고칠 것]을 누르면 앞 저장이 끝난 뒤에 해요. 앞 것의 다시 읽기가 늦어도 나중에 누른 것이 남고, 그사이 다른
  // 사람이 저장한 장이면 뒤에 누른 것도 보내지 않아요(그 값을 아직 못 봤어요).
  await formsPage(async (page, server) => {
    await page.click(page.chip(0));
    let release;
    const slow = new Promise(done => { release = done; });
    let reads = 0;
    server.db.before = async (method, path) => {
      if (method === 'GET' && path === '/forms/checks' && (reads += 1) === 1) await slow;
    };
    let runs = [page.click(page.act('맞음')), page.click(page.act('고칠 것'))];
    await page.settle();
    release();
    await Promise.all(runs);
    await page.settle();
    assert.deepEqual(page.puts().map(b => b.state), ['ok', 'fix'], '나중에 누른 것이 남지 않아요');
    assert.equal(page.msg('sdForms'), '가입신청서 (시험) 1장: 고칠 것(으)로 저장했어요');
    server.db.checks = [{ ...server.db.checks[0], state: 'fix', dx: 5, memo: '칸이 밀려요', by: '김시험', at: 1000 }];
    runs = [page.click(page.act('맞음')), page.click(page.act('고칠 것'))];
    await Promise.all(runs);
    await page.settle();
    assert.equal(page.puts().length, 2, '앞 단추가 보여 준 다른 사람의 값을 뒤 단추가 말없이 덮어썼어요');
    assert.match(page.msg('sdForms'), /그 사이 김시험님이 이 장을 저장했어요/);
    assert.equal(page.one('#fv-memo').value, '칸이 밀려요');
    // 앞 저장을 기다리는 사이 다른 장을 열어도, 뒤에 누른 것은 누를 때 열려 있던 장에 저장해요.
    runs = [page.click(page.act('맞음')), page.click(page.act('고칠 것'))];
    page.click(page.chip(1));
    await Promise.all(runs);
    await page.settle();
    assert.deepEqual(page.puts().slice(2), [{ fp: '', state: 'ok', dx: 5, dy: 0, memo: '칸이 밀려요' }, { fp: '', state: 'fix', dx: 5, dy: 0, memo: '칸이 밀려요' }]);
    assert.deepEqual(page.sends().filter(c => c.method === 'PUT').map(c => c.path), Array(4).fill('/forms/checks/SKT_NEW/0'));
  });
});

test('forms_page_check_reopened_while_saving_stays_mine', async () => {
  // RACE-4: 저장이 끝나기 전에 같은 장을 다시 누르면 옛 줄로 새로 열려서, 그다음 누른 것이 방금 내가 저장한 것을 다른 사람의 것으로 보고 막혔어요.
  // 막지만 않으면 옛 값(옮기지 않음 · 빈 메모)이 방금 저장한 것을 말없이 지워요. 그래서 저장하는 장을 다시 누르면 저장하던 값 그대로 열려요.
  await formsPage(async (page, server) => {
    /** 그 요청의 답이 오기 전에 할 일이에요. 같은 요청이 여러 번이면 차례대로 하나씩 해요. */
    const meanwhile = (what, ...steps) => {
      server.db.before = async (method, path) => {
        if (`${method} ${path}` === what && steps.length) await steps.shift()();
      };
    };
    const PUT = 'PUT /forms/checks/SKT_NEW/0';
    const reopen = () => page.click(page.chip(0));
    const write = text => page.type(page.one('#fv-memo'), text);
    const seen = () => [page.one('#sdForms .fv-shift').textContent, page.one('#fv-memo').value];
    const puts = () => page.puts().map(b => [b.state, b.dx, b.memo]);
    const SAVED = '가입신청서 (시험) 1장: 고칠 것(으)로 저장했어요';
    await reopen();
    await page.click(page.one('#sdForms').all().find(el => el.attrs['aria-label'] === '오른쪽으로'));
    write('메모 하나');
    meanwhile(PUT, reopen);
    await page.press('맞음');
    assert.deepEqual(seen(), ['오른쪽 1', '메모 하나'], '방금 저장한 값이 보이지 않아요');
    assert.equal(page.leave(), 0);
    write('메모 둘');
    await page.press('고칠 것');
    assert.equal(page.msg('sdForms'), SAVED, '내가 저장한 것을 다른 사람이 저장한 것으로 봤어요');
    assert.deepEqual(puts(), [['ok', 1, '메모 하나'], ['fix', 1, '메모 둘']]);
    // 다른 서식의 1장에 다녀와서 눌러도, 잇달아 누른 둘 가운데 뒤 것이 가는 사이에 다시 눌러도 같아요.
    let other;
    meanwhile(PUT, async () => {
      await page.click(page.chip(2));
      other = seen();
      await reopen();
      page.click(page.act('고칠 것'));
    }, reopen);
    await page.press('맞음');
    assert.deepEqual(other, ['옮기지 않음', ''], '다른 서식의 1장에 저장하는 장의 값이 보였어요');
    write('메모 셋');
    await page.press('고칠 것');
    assert.equal(page.msg('sdForms'), SAVED, '내가 저장한 것을 다른 사람이 저장한 것으로 봤어요');
    assert.deepEqual(puts().slice(2), [['ok', 1, '메모 둘'], ['fix', 1, '메모 둘'], ['fix', 1, '메모 셋']]);
    // 저장이 끝난 장을 다시 누르면 전처럼 저장된 값으로 열려요(저장하지 않은 메모는 버려요).
    write('버릴 메모');
    await reopen();
    assert.deepEqual(seen(), ['오른쪽 1', '메모 셋']);
    // 견주려고 다시 읽는 사이 같은 장을 다시 눌러도, 그사이 다른 사람이 저장한 장이면 보내지 않고 그 사람의 값을 보여 줘요.
    server.db.checks = [{ ...server.db.checks[0], dx: 5, memo: '칸이 밀려요', by: '김시험', at: 1000 }];
    meanwhile('GET /forms/checks', reopen);
    await page.press('맞음');
    assert.equal(puts().length, 5, '다른 사람이 저장한 장을 덮어썼어요');
    assert.match(page.msg('sdForms'), /그 사이 김시험님이 이 장을 저장했어요\. 새 값을 보고 다시 눌러 주세요/);
    assert.deepEqual(seen(), ['오른쪽 5', '칸이 밀려요'], '새 값을 보라면서 옛 값을 보여 줘요');
  });
});

test('forms_page_check_answer_keeps_the_box_being_typed_in', async () => {
  // SEAMPC-7: [맞음]을 누르고 답이 오기 전에 다음 장의 메모나 매장 전화를 치면, 답이 온 뒤 마디를 통째로 다시 그려서 커서가 사라지고 그 뒤에 친 글이
  // 없어졌어요. 이제 장 목록 · '고칠 것' · 확인 수 · 옮긴 양 글만 바꿔요: 치던 칸은 새 칸이 아니라 그 칸 그대로예요. 진짜 커서는 pc.e2e.cjs의
  // forms_check_typing_while_saving이 봐요.
  await formsPage(async (page, server) => {
    const memo = () => page.one('#fv-memo');
    const phone = () => page.one('#sdForms input.fv-sphone');
    const head = () => page.one('#sdForms .fv-head').textContent;
    const shift = () => page.one('#sdForms .fv-shift').textContent;
    /** 그 장의 답을 기다리는 사이 more를 하고 답을 풀어요. */
    const meanwhile = async (text, at, more) => {
      const release = hold(server.db, 'PUT', `/forms/checks/${at}`);
      const run = page.press(text);
      await page.settle();
      const kept = await more();
      release();
      await run;
      await page.settle();
      return kept.map(([find, el]) => find() === el && el.isConnected);
    };
    // 다른 사람이 그사이 확인한 장도 목록에 같이 보여요(저장하기 전에 다시 읽은 줄이에요).
    await page.click(page.chip(0));
    server.db.checks = [{ doc: 'SKT_INS', page: 0, state: 'fix', dx: 0, dy: 0, memo: '다른 사람 메모', by: '김시험', at: 1000 }];
    assert.deepEqual(await meanwhile('맞음', 'SKT_NEW/0', async () => {
      await page.click(page.chip(1));
      page.type(memo(), '이름');
      page.type(phone(), '02-');
      return [[memo, memo()], [phone, phone()]];
    }), [true, true], '치던 칸이 새 칸으로 바뀌어 커서가 사라졌어요');
    assert.equal(page.msg('sdForms'), '가입신청서 (시험) 1장: 맞음(으)로 저장했어요');
    assert.deepEqual([memo().value, phone().value], ['이름', '02-']);
    assert.deepEqual([page.chip(0).textContent, page.chip(1).attrs.class.includes('on')], ['1장 · 맞음', true]);
    assert.match(head(), / · 확인 1\/5장 · /);
    assert.equal(page.one('#sdForms button.fv-pg[data-doc="SKT_INS"]').textContent, '1장 · 고칠 것');
    assert.deepEqual(page.root.querySelectorAll('#sdForms .fv-fixlist li').map(el => el.textContent), ['보험 신청서 (시험) 1장 · 다른 사람 메모 · 옮기지 않음']);
    assert.equal(page.leave(), 2, '치던 메모와 전화예요');
    // 같은 장에 이어서 적어도 같아요. 저장한 옮긴 양은 '저장하지 않았어요'가 없어져요.
    await page.click(page.one('#sdForms').all().find(el => el.attrs['aria-label'] === '오른쪽으로'));
    assert.match(shift(), /^오른쪽 1 · .*저장하지 않았어요$/);
    assert.deepEqual(await meanwhile('고칠 것', 'SKT_NEW/1', async () => {
      page.type(memo(), '이름칸을 내려 주세요');
      return [[memo, memo()], [phone, phone()]];
    }), [true, true]);
    assert.deepEqual([memo().value, shift()], ['이름칸을 내려 주세요', '오른쪽 1']);
    assert.deepEqual(server.db.checks.find(r => r.doc === 'SKT_NEW' && r.page === 1), { doc: 'SKT_NEW', page: 1, state: 'fix', dx: 1, dy: 0, memo: '이름' });
    assert.equal(page.root.querySelectorAll('#sdForms .fv-fixlist li').length, 2);
    assert.equal(page.leave(), 2, '보낸 뒤 더 적은 메모와 전화예요');
    await page.press('고칠 것');
    page.type(phone(), '02-555-0101');
    assert.equal(page.leave(), 0);
    // 저장된 뒤 서버에 닿지 않아도 화면이 비지 않아요.
    let saved = false;
    server.db.before = async method => { saved ||= method === 'PUT'; };
    server.db.fail = method => saved && method === 'GET';
    await page.press('맞음');
    assert.equal(page.chip(1)?.textContent, '2장 · 맞음', '저장한 뒤 서버에 닿지 않으니 장 목록이 사라졌어요');
    assert.equal(page.root.querySelectorAll('#sdForms .fv-conf').length, 1);
    assert.equal(page.root.querySelectorAll('#sdForms p.error').length, 0);
    assert.match(head(), / · 확인 2\/5장 · /);
  });
});

test('forms_page_check_answer_during_redraw_shows_the_saved_state', async () => {
  // SEAMPC-7: 저장하는 사이 [지금 다 받기]로 마디를 다시 그리고 있으면, 저장하기 전에 읽어 둔 옛 줄이 목록에 남지 않게 처음부터 다시 그려요.
  await formsPage(async (page, server) => {
    await page.click(page.chip(0));
    const release = hold(server.db, 'PUT', '/forms/checks/SKT_NEW/0');
    const run = page.press('맞음');
    await page.settle();
    // 다시 그리기가 옛 줄을 받았는데 늦게 도착해요.
    let arrive;
    const late = new Promise(done => { arrive = done; });
    let slow = true;
    globalThis.fetch = (before => async (url, init) => {
      const r = await before(url, init);
      if (slow && url.endsWith('/forms/checks')) {
        slow = false;
        await late;
      }
      return r;
    })(globalThis.fetch);
    await page.click(page.button('지금 다 받기'));
    await page.settle();
    assert.equal(slow, false);
    release();
    await run;
    arrive();
    await page.settle();
    assert.equal(page.chip(0).textContent, '1장 · 맞음', '저장한 장이 확인 전으로 보여요');
    assert.equal(page.root.querySelectorAll('#sdForms .fv-conf').length, 1);
  });
});

test('forms_page_check_count_survives_a_status_answer_from_before', async () => {
  // SEAMPC-7: 바탕 그림을 받는 동안 5초마다 읽는 상태가 [맞음]과 엇갈리면, 저장하기 전에 센 옛 확인 수가 늦게 와서 머리 줄에 남아요(전에는 마디를
  // 통째로 다시 그려서 그 답을 버렸어요). 그 답은 버리고 다음 차례에 다시 읽어요: 마지막 답이었어도 옛 수로 끝나지 않아요.
  await formsPage(async (page, server) => {
    const polls = [];
    globalThis.setTimeout = (fn, ms) => {
      if (ms === 5000) polls.push(fn);
      return 0;
    };
    let fetching = true;
    let late = null;
    globalThis.fetch = (before => async (url, init) => {
      const r = await before(url, init);
      if (!url.endsWith('/forms/status')) return r;
      const st = { ...(await r.json()), bg: { all: 4, have: fetching ? 1 : 4, failed: 0, fetching }, checks: { ok: server.db.checks.filter(c => c.state === 'ok').length } };
      if (late) await late;
      return { ...r, json: async () => st };
    })(globalThis.fetch);
    const head = () => page.one('#sdForms .fv-head').textContent;
    await page.click(page.button('지금 다 받기'));
    await page.settle();
    assert.equal(head(), '위치표 t-1 · 서식 4 · 장 5 · 확인 0/5장 · 바탕 그림 1/4장 받아 둠 · 받는 중');
    assert.equal(polls.length, 1);
    await page.click(page.chip(0));
    // 다 받았다는 마지막 답이 [맞음]보다 먼저 떠나서 늦게 와요.
    let arrive;
    late = new Promise(done => { arrive = done; });
    fetching = false;
    polls.shift()();
    await page.settle();
    late = null;
    await page.press('맞음');
    assert.match(head(), / · 확인 1\/5장 · /);
    arrive();
    await page.settle();
    assert.match(head(), / · 확인 1\/5장 · /, '저장하기 전에 센 확인 수로 되돌아갔어요');
    assert.equal(polls.length, 1, '엇갈린 답을 버리고는 다시 읽지 않아요');
    polls.shift()();
    await page.settle();
    assert.equal(head(), '위치표 t-1 · 서식 4 · 장 5 · 확인 1/5장 · 바탕 그림 4/4장 받아 둠');
    assert.equal(polls.length, 0, '다 받았는데 계속 읽어요');
  });
});

test('forms_page_edits_ask_before_another_page_opens', async () => {
  // SEAMPC-8: 옮긴 양이나 메모를 저장하지 않은 채 다른 장을 누르면 말없이 사라졌어요(견주려고 2장을 보고 오면 1장이 '옮기지 않음'이었어요). 이제 먼저
  // 물어요: [아니요]면 그대로고 [예]면 버리고 가요. [맞음]을 누르고 바로 다음 장으로 가면 묻지 않아요(보내는 중이에요). 보낸 뒤 더 적은 것이 있으면
  // 물어요. 같은 장을 다시 누르면 전처럼 묻지 않고 저장된 값으로 열려요.
  await formsPage(async (page, server) => {
    const right = () => page.click(page.one('#sdForms').all().find(el => el.attrs['aria-label'] === '오른쪽으로'));
    const seen = () => [page.one('#sdForms .fv-title').textContent, page.one('#sdForms .fv-shift').textContent, page.one('#fv-memo').value];
    const [one, two] = [1, 2].map(n => `가입신청서 (시험) · ${n}장`);
    /** n째 장 단추를 누르고, 묻는 글들을 돌려줘요. */
    const turn = async n => {
      page.click(page.chip(n));
      await page.settle();
      return page.dialogs().map(d => d.all().find(el => el.tag === 'p').textContent);
    };
    const ASK = '가입신청서 (시험) 1장에 저장하지 않은 옮긴 양이나 메모가 있어요. 버리고 다른 장을 볼까요?';
    assert.deepEqual(await turn(0), []);
    await right();
    await right();
    page.type(page.one('#fv-memo'), '칸이 밀려요');
    const mine = [one, '오른쪽 2 · 옮긴 양을 아직 저장하지 않았어요', '칸이 밀려요'];
    assert.deepEqual(await turn(1), [ASK], '저장 안 한 옮긴 양과 메모가 말없이 사라졌어요');
    await page.answer('아니요');
    assert.deepEqual(seen(), mine, '[아니요]인데 다른 장으로 갔어요');
    assert.equal(page.leave(), 1);
    assert.deepEqual(await turn(1), [ASK]);
    await page.answer('예');
    assert.deepEqual(seen(), [two, '옮기지 않음', '']);
    assert.equal(page.leave(), 0);
    assert.deepEqual(page.puts(), []);
    // 고친 것이 없으면 묻지 않아요. 메모만 적어도 물어요. 같은 장을 다시 누르면 묻지 않아요.
    assert.deepEqual(await turn(0), []);
    page.type(page.one('#fv-memo'), '메모만');
    assert.deepEqual(await turn(0), []);
    assert.deepEqual(seen(), [one, '옮기지 않음', '']);
    page.type(page.one('#fv-memo'), '메모만');
    assert.deepEqual(await turn(2), [ASK]);
    await page.answer('아니요');
    // [고칠 것]을 누르고 바로 다음 장으로: 보내는 값 그대로면 묻지 않아요.
    let release = hold(server.db, 'PUT', '/forms/checks/SKT_NEW/0');
    let run = page.press('고칠 것');
    await page.settle();
    assert.deepEqual(await turn(1), [], '[고칠 것]을 누르고 다음 장으로 가는데 저장 안 했다고 물어요');
    assert.deepEqual(await turn(0), []);
    // 보낸 뒤 더 적은 것이 있으면 물어요.
    page.type(page.one('#fv-memo'), '메모만 더');
    assert.deepEqual(await turn(1), [ASK], '보낸 뒤 더 적은 메모가 말없이 사라져요');
    await page.answer('아니요');
    release();
    await run;
    assert.deepEqual(seen(), [one, '옮기지 않음', '메모만 더']);
    assert.equal(page.leave(), 1);
    await page.press('고칠 것');
    assert.deepEqual(server.db.checks.map(r => r.memo), ['메모만 더']);
    assert.deepEqual(await turn(1), []);
    assert.equal(page.leave(), 0);
  });
});

/** ⑮ 첫 서식의 장 확인 저장(PUT)의 답을 장마다 따로 붙들어요. 돌려준 함수를 부르면 n째 장(0부터)의 답이 와요. */
function holdPages(server) {
  const go = [];
  const held = [0, 1].map(n => new Promise(done => { go[n] = done; }));
  server.db.before = async (method, path) => {
    if (method === 'PUT' && path.startsWith('/forms/checks/SKT_NEW/')) await held[Number(path.split('/').pop())];
  };
  return n => go[n]();
}

test('forms_page_check_failed_after_leaving_says_which_page_and_what', async () => {
  // SEAMPC-8: [고칠 것]을 누르고 바로 다음 장으로 간 뒤 그 저장이 실패하면 앞 장의 옮긴 양과 메모는 화면에 없는데, 알림 글은 '서버에 닿지 않아요'뿐이라 어느
  // 장이 저장되지 않았는지 몰랐어요(글대로 다시 누르면 지금 열린 장이 저장돼요). 이제 장 이름과 적던 것을 적어요. 줄 서 있던 다음 장의 답이 그 글을 지우지
  // 않아요: 적던 것이 남은 곳은 그 글뿐이에요. 아직 그 장이면 전과 같은 글이에요.
  await formsPage(async (page, server) => {
    const note = page.one('#sdFormsMsg');
    const right = () => page.click(page.one('#sdForms').all().find(el => el.attrs['aria-label'] === '오른쪽으로'));
    const down = OFF.data.error.message;
    const [one, two] = [1, 2].map(n => `가입신청서 (시험) ${n}장: `);
    const typed = async () => {
      await page.click(page.chip(0));
      for (let i = 0; i < 3; i += 1) await right();
      page.type(page.one('#fv-memo'), '이름 칸 아래로');
    };
    const lost = `${one}${down} · 적던 것: 이름 칸 아래로 · 오른쪽 3`;
    server.db.fail = (method, path) => method === 'PUT' && path.endsWith('/0');
    await typed();
    let release = holdPages(server);
    let run = page.press('고칠 것');
    await page.click(page.chip(1));
    release(0);
    await run;
    assert.equal(note.textContent, lost, '어느 장의 무엇이 저장되지 않았는지 알 수 없어요');
    assert.deepEqual([note.shown, page.toasts()], [lost, [lost]]);
    // 적던 것이 없으면 장 이름과 까닭만이에요.
    await page.click(page.chip(0));
    release = holdPages(server);
    run = page.press('맞음');
    await page.click(page.chip(1));
    release(0);
    await run;
    assert.equal(note.textContent, one + down);
    // 아직 그 장이면 전과 같은 글이고, 적던 것도 그 자리에 있어요.
    await typed();
    await page.press('고칠 것');
    assert.deepEqual([note.textContent, page.one('#fv-memo').value], [down, '이름 칸 아래로']);
    // 두 장을 이어 눌러 앞 것만 실패해도, 뒤 장의 답이 앞 장의 글을 지우지 않아요.
    release = holdPages(server);
    run = [page.press('고칠 것')];
    await page.click(page.chip(1));
    run.push(page.press('맞음'));
    release(0);
    await page.settle();
    assert.equal(note.textContent, lost);
    release(1);
    await Promise.all(run);
    assert.equal(note.textContent, `${two}맞음(으)로 저장했어요 · ${lost}`, '뒤 장의 답이 앞 장이 저장되지 않았다는 글을 지웠어요');
    assert.deepEqual(server.db.checks.map(r => r.page), [1]);
    // 줄이 끝난 뒤 새로 누르면 그 장의 답만이에요.
    await page.press('맞음');
    assert.equal(note.textContent, `${two}맞음(으)로 저장했어요`);
    // 둘 다 실패하면 지금 장의 까닭 뒤에 앞 장의 글이 이어져요. 앞 장을 다시 저장하면 없어져요.
    server.db.fail = method => method === 'PUT';
    await typed();
    release = holdPages(server);
    run = [page.press('고칠 것')];
    await page.click(page.chip(1));
    run.push(page.press('맞음'));
    release(0);
    release(1);
    await Promise.all(run);
    assert.equal(note.textContent, `${down} · ${lost}`);
    server.db.fail = () => false;
    await typed();
    await page.press('고칠 것');
    assert.equal(note.textContent, `${one}고칠 것(으)로 저장했어요`);
    // 다른 사람이 먼저 저장해서 멈춘 장의 글도 뒤 장의 답이 지우지 않아요.
    await page.click(page.chip(0));
    page.type(page.one('#fv-memo'), '내 메모');
    server.db.checks = [{ doc: 'SKT_NEW', page: 0, fp: 'f', state: 'ok', dx: 0, dy: 2, memo: '', by: '김시험', at: 1000 }];
    const free = hold(server.db, 'GET', '/forms/checks');
    run = [page.press('맞음')];
    await page.click(page.chip(1));
    run.push(page.press('맞음'));
    free();
    await Promise.all(run);
    assert.equal(note.textContent, `${two}맞음(으)로 저장했어요 · ${one}그 사이 김시험님이 이 장을 저장했어요. 새 값을 보고 다시 눌러 주세요 · 적던 것: 내 메모 · 오른쪽 3`,
      '뒤 장의 답이 앞 장이 저장되지 않았다는 글을 지웠어요');
    // 답이 오기 전에 다른 메뉴로 가도 그 장의 칸은 화면에 없어요: 잠깐 뜨는 알림이 같은 글이에요.
    server.db.checks = [];
    await reopenSales(page);
    server.db.fail = method => method === 'PUT';
    await typed();
    release = holdPages(server);
    run = page.press('고칠 것');
    page.root.replaceChildren();
    release(0);
    await run;
    assert.equal(page.toasts().at(-1), lost, '다른 메뉴로 간 뒤에는 어느 장이 저장되지 않았는지 알 수 없어요');
  });
});

test('forms_page_check_failed_while_the_next_page_waits_still_asks', async () => {
  // SEAMPC-8: 두 장을 이어 눌러 앞 것이 실패했는데 뒤 것이 아직 가는 중이면, 앞 장은 보내는 중으로 남아 있었어요. 그래서 '옮긴 양을 아직 저장하지 않았어요'가 떠
  // 있는데도 다른 장을 누르면 묻지 않고 버렸어요. 실패한 값은 보낸 값으로 치지 않아요.
  await formsPage(async (page, server) => {
    const seen = () => [page.one('#sdForms .fv-title').textContent, page.one('#sdForms .fv-shift').textContent, page.one('#fv-memo').value];
    const mine = ['가입신청서 (시험) · 1장', '오른쪽 1 · 옮긴 양을 아직 저장하지 않았어요', '이름 칸 아래로'];
    await page.click(page.chip(0));
    await page.click(page.one('#sdForms').all().find(el => el.attrs['aria-label'] === '오른쪽으로'));
    page.type(page.one('#fv-memo'), '이름 칸 아래로');
    server.db.fail = (method, path) => method === 'PUT' && path.endsWith('/0');
    const release = holdPages(server);
    const run = [page.press('고칠 것')];
    await page.click(page.chip(1));
    run.push(page.press('맞음'));
    release(0);
    await page.settle();
    await page.click(page.chip(0));
    assert.deepEqual(seen(), mine);
    page.click(page.chip(1));
    await page.settle();
    assert.equal(page.dialogs().length, 1, '저장하지 못한 장을 떠나는데 묻지 않고 버려요');
    await page.answer('아니요');
    assert.deepEqual([seen(), page.leave()], [mine, 1]);
    // 뒤 장의 답을 기다리는 사이 다시 누르면 차례대로 저장돼요. 저장됐으니 저장되지 않았다는 앞 글은 없어요.
    server.db.fail = () => false;
    run.push(page.press('고칠 것'));
    release(1);
    await Promise.all(run);
    assert.deepEqual(server.db.checks.map(r => [r.page, r.state, r.dx, r.memo]), [[1, 'ok', 0, ''], [0, 'fix', 1, '이름 칸 아래로']]);
    assert.deepEqual([page.msg('sdForms'), page.leave()], ['가입신청서 (시험) 1장: 고칠 것(으)로 저장했어요', 0]);
  });
});

test('forms_page_question_open_during_redraw_never_saves_to_another_page', async () => {
  // SEAMPC-8: 묻는 창이 떠 있는 사이 앞 장의 저장이 끝나 마디가 다시 그려지면(그 사이 다른 사람이 저장함) [예]를 눌러도 보이는 장 그대로예요. 보이는
  // 칸과 고른 장이 달라지면 적던 메모가 다른 장에 저장돼요. 다시 누르면 가요.
  await formsPage(async (page, server) => {
    await page.click(page.chip(0));
    const release = hold(server.db, 'GET', '/forms/checks');
    const run = page.press('맞음');
    await page.settle();
    await page.click(page.chip(1));
    page.type(page.one('#fv-memo'), '2장 메모');
    page.click(page.chip(2));
    await page.settle();
    assert.equal(page.dialogs().length, 1);
    server.db.checks = [{ doc: 'SKT_NEW', page: 0, state: 'fix', dx: 5, dy: 0, memo: '다른 사람 메모', by: '김시험', at: 1000 }];
    release();
    await run;
    await page.answer('예');
    const title = () => page.one('#sdForms .fv-title').textContent;
    assert.deepEqual([title(), page.one('#fv-memo').value], ['가입신청서 (시험) · 2장', '2장 메모']);
    await page.press('고칠 것');
    assert.deepEqual(page.sends().filter(c => c.method === 'PUT').map(c => [c.path, c.body.memo]), [['/forms/checks/SKT_NEW/1', '2장 메모']], '보이는 장이 아닌 장에 저장했어요');
    await page.click(page.chip(2));
    assert.equal(title(), '청소년 가입신청서 (시험) · 1장');
  });
});

test('forms_page_check_brings_not_saved_text_into_view', async () => {
  // RACE-4: [맞음] · [고칠 것]은 맨 위 알림 글보다 한참 아래에 있어요. 저장되지 않았다는 말(그 사이 다른 사람이 저장함 · 서버에 닿지 않음)은 화면
  // 안으로 불러오고 잠깐 뜨는 알림으로도 보여요: 안 보이면 저장된 줄 알고 다음 장으로 가요. 저장되면 화면을 움직이지 않아요. 진짜 자리는
  // pc.e2e.cjs의 forms_check_two_windows가 재요.
  await formsPage(async (page, server) => {
    const note = page.one('#sdFormsMsg');
    await page.click(page.chip(0));
    page.type(page.one('#fv-memo'), '내 메모');
    await page.press('고칠 것');
    assert.equal(page.puts().length, 1);
    assert.equal(note.shown, undefined, '저장됐는데 화면을 움직였어요');
    assert.deepEqual(page.toasts(), []);
    server.db.checks = [{ ...server.db.checks[0], memo: '다른 메모', by: '김시험', at: 1000 }];
    await page.press('맞음');
    const told = '가입신청서 (시험) 1장: 그 사이 김시험님이 이 장을 저장했어요. 새 값을 보고 다시 눌러 주세요';
    assert.equal(note.shown, told, '저장되지 않았다는 말이 화면 밖에 있어요');
    assert.deepEqual(page.toasts(), [told]);
    server.db.fail = () => true;
    await page.press('맞음');
    assert.equal(note.shown, OFF.data.error.message, '저장하지 못한 까닭이 화면 밖에 있어요');
    assert.deepEqual(page.toasts(), [told, OFF.data.error.message]);
    assert.equal(page.puts().length, 1);
  });
});

test('forms_conf_save_answer_is_seen_at_the_button', async () => {
  // LEFT-8: ⑮ 서식지 설정의 [저장]도 맨 위 알림 글보다 한참 아래에 있어요. 저장되면 잠깐 뜨는 알림으로도 말하고 화면은 움직이지 않아요. 안 되면 까닭을
  // 잠깐 뜨는 알림으로도 말하고, 틀린 칸을 알면 그 칸을, 모르면 알림 글을 화면 안으로 불러와요. 글은 전과 같아요. 진짜 자리는 pc.e2e.cjs의
  // forms_conf_answer_in_view가 재요.
  const server = salesServer();
  await salesPage(server, async page => {
    const SAVED = '서식지 설정을 저장했어요';
    const note = page.one('#sdFormsMsg');
    const cells = () => page.root.querySelectorAll('#sdForms .fv-conf input');
    const save = async () => {
      await page.click(page.button('저장', page.one('#sdForms .fv-conf')));
      await page.settle();
    };
    /** 화면 안으로 불러온 칸들의 이름. */
    const brought = () => cells().filter(el => el.shown !== undefined).map(el => el.attrs['aria-label']);
    page.type(cells()[1], '02-555-0199');
    await save();
    assert.equal(page.msg('sdForms'), SAVED);
    assert.deepEqual(page.toasts(), [SAVED], '저장됐다는 말이 화면 밖에만 있어요');
    assert.equal(note.shown, undefined, '저장됐는데 화면을 움직였어요');
    assert.deepEqual(brought(), []);
    // 서버에 닿지 않는 것처럼 어느 칸인지 모르는 까닭은 알림 글을 불러와요. 적던 값은 그대로예요.
    page.type(cells()[2], '가상매장2\t02-555-0202');
    server.db.fail = () => true;
    await save();
    assert.equal(note.shown, OFF.data.error.message, '저장하지 못한 까닭이 화면 밖에 있어요');
    assert.deepEqual(page.toasts(), [SAVED, OFF.data.error.message]);
    assert.deepEqual(brought(), []);
    // 서버가 틀린 칸을 알려 주면(보낸 줄 번호라 화면의 줄 번호와 달라요) 그 칸을 불러와요.
    const wrong = field => {
      note.shown = undefined;
      cells().forEach(el => { el.shown = undefined; });
      server.db.fail = () => ({ status: 400, data: { error: { code: 'bad_request', message: '보낸 내용이 맞지 않아요', field } } });
      return save();
    };
    await wrong('stores.0.form_name');
    assert.deepEqual(page.sends().at(-1).body.stores, [{ place_id: 2, form_name: '가상매장2\t02-555-0202' }]);
    assert.equal(page.toasts().at(-1), '보낸 내용이 맞지 않아요 (stores.0.form_name)');
    assert.equal(page.msg('sdForms'), '보낸 내용이 맞지 않아요 (stores.0.form_name)');
    assert.deepEqual(brought(), ['가상매장2 서식지 매장명'], '틀린 칸이 아닌 곳을 보여 줘요');
    assert.equal(note.shown, undefined);
    // 그사이 꺼진 매장 · 대리점은 그 줄에서 보낸 칸이에요.
    page.type(cells()[2], '');
    page.type(cells()[3], '02-555-0202');
    await wrong('stores.0.place_id');
    assert.deepEqual(brought(), ['가상매장2 매장 전화']);
    page.type(cells()[4], '가상대리점 새 이름');
    await wrong('agencies.SK.0.name');
    assert.deepEqual(brought(), ['SK 가상대리점 서식지 이름']);
    // 모르는 자리면 알림 글이에요.
    await wrong('stores');
    assert.deepEqual([note.shown, brought()], ['보낸 내용이 맞지 않아요 (stores)', []]);
    assert.equal(page.leave(), 2, '저장하지 못한 칸은 그대로 남아요');
  });
});

test('forms_conf_pressed_twice_is_harmless', async () => {
  // LEFT-18: ⑮ 서식지 설정의 [저장]을 빨리 두 번 누르면 같은 값을 두 번 보내요. 이 저장에는 견줌 값이 없고 바꾼 칸만 보내서 둘째가 '다른 곳에서 먼저
  // 저장했어요'로 떨어지지 않아요(서버는 같은 값이면 아무것도 바꾸지 않고 기록도 남기지 않아요: t88_forms_conf의 put_records_settings_changed).
  // 답이 올 때까지 잠그면 그사이 틀린 칸을 고쳐 다시 누른 것이 보내지지 않아서(다음 시험의 끝) 잠그지 않아요.
  const server = salesServer();
  await salesPage(server, async page => {
    const press = () => page.click(page.button('저장', page.one('#sdForms .fv-conf')));
    page.type(page.one('#sdForms input.fv-sphone'), '02-555-0199');
    const go = hold(server.db, 'PUT', '/forms/conf');
    const runs = [press(), press()];
    await page.settle();
    // 답을 기다리는 사이 적은 다른 칸은 둘 다 건드리지 않아요.
    page.type(page.one('#sdForms input.fv-aform'), '가상대리점 새 이름');
    go();
    await Promise.all(runs);
    await page.settle();
    const body = { stores: [{ place_id: 1, phone: '02-555-0199' }], agencies: {} };
    assert.deepEqual(page.sends().map(c => c.body), [body, body]);
    assert.equal(page.msg('sdForms'), '서식지 설정을 저장했어요');
    assert.equal(server.db.conf.stores[0].phone, '02-555-0199');
    assert.equal(page.one('#sdForms input.fv-aform').value, '가상대리점 새 이름');
    assert.equal(page.leave(), 1, '저장한 전화는 세지 않고, 그 사이 적은 칸은 세요');
  });
});

test('forms_conf_wrong_cell_is_marked_until_fixed', async () => {
  // LEFT-8: 틀린 칸을 화면 안으로 불러오기만 하면 어느 칸인지 몰라요: 노트북에서는 설정이 한 화면에 다 보이고, 잠깐 뜨는 알림은 4초 뒤 사라지고, 글의 줄
  // 번호는 보낸 줄의 번호라 화면의 줄과 달라요. 그 칸 하나만 빨간 테두리로 표시하고 커서를 넣어요. 그 칸을 고치거나 다시 저장한 답이 오면 지워요.
  const server = salesServer();
  await salesPage(server, async page => {
    const cells = () => page.root.querySelectorAll('#sdForms .fv-conf input');
    const names = is => cells().filter(is).map(el => el.attrs['aria-label']);
    /** 표시한 칸 · 커서를 넣은 칸의 이름. */
    const seen = () => [names(el => el.attrs['aria-invalid'] === 'true'), names(el => el.focused)];
    const press = () => page.click(page.button('저장', page.one('#sdForms .fv-conf')));
    const refuse = field => ({ status: 400, data: { error: { code: 'bad_request', message: '보낸 내용이 맞지 않아요', field } } });
    /** [저장]의 답: answer(틀림 · 닿지 않음), 없으면 저장돼요. */
    const save = async (answer = false) => {
      cells().forEach(el => { el.focused = false; });
      server.db.fail = method => method === 'PUT' && answer;
      await press();
      return seen();
    };
    const [NAME, PHONE, FORM] = ['가상매장2 서식지 매장명', '가상매장2 매장 전화', 'SK 가상대리점 서식지 이름'];
    page.type(cells()[1], '02-555-0199');
    page.type(cells()[2], '가상매장2\t02-555-0202');
    page.type(cells()[4], '가상대리점 새 이름');
    assert.deepEqual(await save(refuse('stores.1.form_name')), [[NAME], [NAME]], '틀린 칸이 어느 것인지 보이지 않아요');
    page.type(cells()[3], '02-555-0202');
    assert.deepEqual(seen()[0], [NAME], '다른 칸을 적었는데 틀린 칸 표시가 없어졌어요');
    // 다음 답이 틀렸다고 한 칸만 표시해요. 그 칸을 고치면 바로 지워요.
    assert.deepEqual(await save(refuse('agencies.SK.0.form')), [[FORM], [FORM]], '앞 답의 표시가 남았어요');
    page.type(cells()[4], '가상대리점 둘');
    assert.deepEqual(seen()[0], [], '고친 칸이 아직 틀렸다고 해요');
    // 어느 칸인지 모르거나 저장됐으면 표시가 없어요.
    await save(refuse('stores.1.phone'));
    assert.deepEqual(await save(true), [[], []]);
    assert.deepEqual(await save(refuse('stores.1.phone')), [[PHONE], [PHONE]]);
    assert.deepEqual(await save(), [[], []], '저장된 칸을 틀렸다고 해요');
    assert.equal(page.leave(), 0);
    // 답을 기다리는 사이 다른 칸에 적고 있으면 커서를 빼앗지 않아요: 이어서 치는 글이 틀린 칸에 들어가요.
    page.type(cells()[2], '가상매장2\t1');
    document.activeElement = cells()[0];
    assert.deepEqual(await save(refuse('stores.0.form_name')), [[NAME], []], '적던 커서를 빼앗았어요');
    for (const at of [document.body, page.button('저장', page.one('#sdForms .fv-conf'))]) {
      document.activeElement = at;
      assert.deepEqual(await save(refuse('stores.0.form_name')), [[NAME], [NAME]]);
    }
    // 답이 늦어 그사이 고쳐 또 눌렀으면, 앞 답이 표시한 칸도 뒤 답이 저장됐다고 하면 지워요.
    const go = hold(server.db, 'PUT', '/forms/conf');
    let puts = 0;
    server.db.fail = method => method === 'PUT' && (puts += 1) === 1 && refuse('stores.0.form_name');
    const first = press();
    page.type(cells()[2], '가상매장2');
    const second = press();
    go();
    await Promise.all([first, second]);
    assert.deepEqual([puts, server.db.conf.stores[1].form_name, page.msg('sdForms'), seen()[0]], [2, '가상매장2', '서식지 설정을 저장했어요', []]);
  });
  assert.match(fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8'),
    /\.fv-conf \[aria-invalid="true"\] \{ border-color: var\(--bad\); outline: 2px solid var\(--bad\); \}/, '표시한 칸이 다른 칸과 똑같아 보여요');
});

test('forms_conf_wrong_cell_is_one_on_screen', async () => {
  // LEFT-8: 저장 답을 기다리는 사이 마디를 다시 그렸으면([지금 다 받기] · [맞음]) 치워진 옛 칸이 아니라 지금 보이는 칸을 불러와요. 아직 그리는 중이라
  // 그 칸이 없으면 알림 글을 불러와요.
  const server = salesServer();
  await salesPage(server, async page => {
    const WRONG = '보낸 내용이 맞지 않아요 (stores.0.phone)';
    const note = page.one('#sdFormsMsg');
    const phone = () => page.root.querySelector('#sdForms input.fv-sphone');
    const gates = {};
    server.db.before = async (method, path) => {
      if (path === '/forms/conf') await new Promise(done => { gates[method] = done; });
    };
    server.db.fail = method => method === 'PUT'
      && { status: 400, data: { error: { code: 'bad_request', message: '보낸 내용이 맞지 않아요', field: 'stores.0.phone' } } };
    /** [저장]을 누르고 답이 오기 전에 마디를 다시 그려요. drawn이 참이면 다 그린 뒤, 아니면 그리는 중에 답이 와요. */
    const savedWhileRedraw = async drawn => {
      const old = phone();
      page.type(old, '02-555-0199');
      const saving = page.click(page.button('저장', page.one('#sdForms .fv-conf')));
      await page.click(page.button('지금 다 받기'));
      await page.settle();
      if (drawn) {
        gates.GET();
        await page.settle();
      }
      note.shown = undefined;
      gates.PUT();
      await saving;
      assert.ok(phone() !== old, '다시 그리지 않았어요');
      assert.equal(old.shown, undefined);
      const got = [note.shown, phone() ? phone().shown : null];
      gates.GET();
      await page.settle();
      return got;
    };
    assert.deepEqual(await savedWhileRedraw(true), [undefined, ''], '치워진 칸을 불러와서 화면이 그대로예요');
    phone().shown = undefined;
    assert.deepEqual(await savedWhileRedraw(false), [WRONG, null], '치워진 칸을 불러와서 화면이 그대로예요');
    assert.deepEqual(page.toasts(), [WRONG, WRONG]);
  });
});

test('forms_notice_file_answer_is_seen_at_the_button', async () => {
  // LEFT-8: [안내장 문구 파일 넣기]도 맨 위 알림 글보다 아래에 있어요. 넣었으면 잠깐 뜨는 알림으로도 말하고, 못 넣었으면 까닭을 화면 안으로 불러와요.
  const kit = fs.readFileSync(new URL('./notice-kit.json', import.meta.url), 'utf8');
  const server = salesServer();
  await salesPage(server, async page => {
    const note = page.one('#sdFormsMsg');
    /** 파일을 골라요(묻는 창이 뜨면 [예]). 돌려주는 것은 화면 안으로 불러온 글 · 마지막 알림이에요. */
    const put = async read => {
      note.shown = undefined;
      const seen = page.toasts().length;
      const file = page.one('#fv-notice-file');
      file.files = [{ text: read }];
      file.dispatchEvent({ type: 'change', target: file, currentTarget: file });
      await page.settle();
      if (page.dialogs().length) await page.answer('예');
      return [note.shown, page.toasts().slice(seen)];
    };
    const same = text => [text, [text]];
    assert.deepEqual(await put(async () => { throw new Error('못 읽음'); }), same('파일을 읽지 못했어요'));
    const bad = JSON.parse(kit);
    bad.vals['모르는 항목'] = 1;
    assert.deepEqual(await put(async () => JSON.stringify(bad)), same('안내장 문구 파일을 확인해 주세요: vals.모르는 항목 모르는 항목이에요'));
    assert.deepEqual(page.sends(), [], '틀린 파일을 보냈어요');
    server.db.fail = method => method === 'PUT';
    assert.deepEqual(await put(async () => kit), same(OFF.data.error.message));
    server.db.fail = () => false;
    const done = `안내장 문구 t-1을 넣었어요(항목 ${Object.keys(JSON.parse(kit).vals).length})`;
    assert.deepEqual(await put(async () => kit), [undefined, [done]], '넣었다는 말이 화면 밖에만 있거나, 넣었는데 화면을 움직였어요');
    assert.equal(page.msg('sdForms'), done);
  });
});

test('forms_answer_out_of_view_is_told_by_toast', async () => {
  // LEFT-18: ⑮의 [글로 복사] · [이 장 시험 인쇄] · [맞음] · [고칠 것]도 맨 위 알림 글보다 한참 아래에 있어요. 답이 화면 밖이면 같은 글을 잠깐 뜨는
  // 알림으로도 한 번 보여요. 화면 안이면 그 자리 글만이에요. 그려지지 않는 장은 인쇄 창을 열기 전에 말하니 알림이 가려지지 않아요.
  const kit = JSON.parse(fs.readFileSync(new URL('./forms-kit.json', import.meta.url), 'utf8'));
  kit.docs.SKT_INS.p[0][2] = { if: 'ins=t하나&ins=t둘' }; // 시험 값으로는 그려지지 않는 장이에요.
  const server = salesServer({ kit: JSON.stringify(kit), checks: [{ doc: 'SKT_NEW', page: 0, state: 'fix', dx: 0, dy: 0, memo: '칸이 밀려요' }] });
  const keep = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let copied = null;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async text => { copied = text; } } } });
  try {
    await salesPage(server, async page => {
      const note = page.one('#sdFormsMsg');
      const press = async (text, inside = page.one('#sdForms')) => {
        const before = page.toasts().length;
        await page.click(page.button(text, inside));
        await page.settle();
        return [page.toasts().slice(before), note.textContent];
      };
      const both = text => [[text], text];
      assert.deepEqual(await press('글로 복사'), [[], '고칠 것 목록을 복사했어요'], '답이 화면에 보이는데 알림이 또 떠요');
      note.box = { top: -900, bottom: -880 };
      assert.deepEqual(await press('글로 복사'), both('고칠 것 목록을 복사했어요'));
      assert.equal(copied, 'SKT_NEW 1장 · 칸이 밀려요');
      navigator.clipboard.writeText = async () => { throw new Error('막혔어요'); };
      assert.deepEqual(await press('글로 복사'), both('복사하지 못했어요. 목록을 직접 골라 복사해 주세요'));
      await page.click(page.one('#sdForms button.fv-pg[data-doc="SKT_INS"]'));
      assert.deepEqual(await press('이 장 시험 인쇄'), both('이 장은 시험 값으로 그려지지 않아요'));
      assert.equal(page.body.querySelectorAll('#printLayer .fp-page').length, 0);
      assert.deepEqual(await press('맞음'), both('보험 신청서 (시험) 1장: 맞음(으)로 저장했어요'));
      server.db.fail = () => true;
      assert.deepEqual(await press('맞음'), both(OFF.data.error.message), '저장하지 못한 까닭이 두 번 떠요');
      assert.deepEqual(await press('지금 다 받기'), both(OFF.data.error.message));
    });
  } finally {
    Object.defineProperty(globalThis, 'navigator', keep || { configurable: true, value: undefined });
  }
});

test('forms_page_check_meanwhile_says_what_was_typed', async () => {
  // RACE-4: 내가 옮기거나 적던 것은 화면에서 그 사람의 값으로 바뀌니, 알림 글에 남겨 다시 적을 수 있게 해요. 다른 장을 누가 저장한 것은 막지 않아요.
  await formsPage(async (page, server) => {
    const right = () => page.one('#sdForms').all().find(el => el.attrs['aria-label'] === '오른쪽으로');
    const row = (n, more) => ({ doc: 'SKT_NEW', page: n, fp: 'f', state: 'ok', dx: 0, dy: 0, memo: '', by: '박시험', at: 1000, ...more });
    await page.click(page.chip(1));
    await page.click(right());
    await page.click(right());
    page.type(page.one('#fv-memo'), '내 메모');
    server.db.checks = [row(1, { dy: 3 })];
    await page.press('고칠 것');
    assert.deepEqual(page.puts(), []);
    assert.equal(page.msg('sdForms'),
      '가입신청서 (시험) 2장: 그 사이 박시험님이 이 장을 저장했어요. 새 값을 보고 다시 눌러 주세요 · 적던 것: 내 메모 · 오른쪽 2');
    assert.equal(page.one('#fv-memo').value, '');
    assert.equal(page.one('#sdForms .fv-shift').textContent, '아래 3');
    // 다른 장(1장)을 누가 저장했어도 이 장은 그대로 저장돼요.
    server.db.checks = [...server.db.checks, row(0, { memo: '다른 장' })];
    await page.press('맞음');
    assert.deepEqual(page.puts(), [{ fp: '', state: 'ok', dx: 0, dy: 3, memo: '' }]);
    // 그사이 마디를 다시 그려 왼쪽 목록이 새 값이어도, 오른쪽에 열어 둔 것은 앞 값이라 똑같이 막아요.
    server.db.checks = server.db.checks.map(r => (r.page === 1 ? row(1, { state: 'fix', dx: -4, memo: '왼쪽으로', by: '이시험', at: 2000 }) : r));
    await page.click(page.button('지금 다 받기'));
    await page.settle();
    assert.equal(page.chip(1).textContent, '2장 · 고칠 것');
    await page.press('맞음');
    assert.equal(page.puts().length, 1, '다시 그린 뒤에는 다른 사람의 값을 덮어썼어요');
    assert.match(page.msg('sdForms'), /그 사이 이시험님이 이 장을 저장했어요/);
    assert.equal(page.one('#fv-memo').value, '왼쪽으로');
    // 읽는 사이 다른 장을 눌렀으면 그 장은 건드리지 않아요.
    server.db.checks = server.db.checks.map(r => (r.page === 1 ? { ...r, memo: '또 고침', at: 3000 } : r));
    const run = page.click(page.act('맞음'));
    await page.click(page.chip(0));
    await run;
    await page.settle();
    assert.equal(page.puts().length, 1);
    assert.match(page.msg('sdForms'), /^가입신청서 \(시험\) 2장: 그 사이 이시험님이/);
    assert.equal(page.one('#fv-memo').value, '다른 장');
    assert.equal(page.leave(), 0);
    // 다시 읽지 못하면 보내지 않고 까닭을 말해요. 적던 메모는 그대로예요.
    page.type(page.one('#fv-memo'), '적던 메모');
    server.db.fail = (method, path) => method === 'GET' && path === '/forms/checks';
    await page.press('고칠 것');
    assert.equal(page.puts().length, 1, '견줄 줄을 못 읽었는데 저장했어요');
    assert.equal(page.msg('sdForms'), OFF.data.error.message);
    assert.equal(page.one('#fv-memo').value, '적던 메모');
  });
});

/** ⑯에서 단가표 파일을 골라 [예]까지 눌러요(올리기가 끝나기를 기다리지 않아요). */
async function uploadPrice(page) {
  const file = page.one('#pv-file');
  file.files = [{ name: '가상단가표.xlsx', size: 4, arrayBuffer: async () => new ArrayBuffer(4) }];
  file.dispatchEvent({ type: 'change', target: file, currentTarget: file });
  await page.settle();
  await page.answer('예');
}

/** 다른 메뉴에 다녀온 것처럼 [자료]를 새로 그려요. */
async function reopenSales(page) {
  page.root.replaceChildren();
  await renderSalesData(page.root, { session: { role: 'admin' }, setLeave: fn => { page.leave = fn; } });
  await page.settle();
}

test('price_upload_result_survives_menu_until_logout', async () => {
  // PCADMIN-9: 올린 결과의 경고와 읽지 못한 줄은 다른 메뉴에 다녀와도 남아요. 로그아웃하면(priceDraftClear) 비워요.
  await salesPage(salesServer(), async page => {
    await uploadPrice(page);
    await page.settle();
    const seen = () => page.root.querySelectorAll('#sdPrice p.pv-warn').map(el => el.textContent);
    const warns = seen();
    assert.equal(warns.length, 2, warns.join(' / '));
    assert.equal(page.root.querySelectorAll('#sdPrice details.pv-skip li').length, 2);
    await reopenSales(page);
    assert.deepEqual(seen(), warns, '다른 메뉴에 다녀오니 올린 결과의 경고가 사라졌어요');
    assert.equal(page.root.querySelectorAll('#sdPrice details.pv-skip li').length, 2);
    priceDraftClear();
    await reopenSales(page);
    assert.equal(page.root.querySelector('#sdPrice .pv-result'), null, '다음 사람에게 앞 사람이 올린 결과가 보여요');
  });
});

test('price_upload_finished_while_away_is_drawn', async () => {
  // PCADMIN-9: 올리는 사이 다른 메뉴에 다녀왔으면, 끝난 결과를 지금 보이는 [자료]에 그려요.
  const server = salesServer();
  let release;
  const held = new Promise(done => { release = done; });
  server.db.before = async (method, path) => {
    if (method === 'POST' && path === '/price-tables') await held;
  };
  await salesPage(server, async page => {
    await uploadPrice(page);
    await reopenSales(page);
    assert.equal(page.root.querySelector('#sdPrice .pv-result'), null);
    release();
    await page.settle();
    assert.equal(page.root.querySelectorAll('#sdPrice p.pv-warn').length, 2, '올리기가 끝났는데 결과가 보이지 않아요');
  });
  priceDraftClear();
});

test('price_upload_finished_after_logout_is_not_shown_to_next_person', async () => {
  // PCADMIN-9: 올리는 사이 로그아웃했으면(priceDraftClear) 늦게 온 결과를 다음 사람 화면에 그리지 않아요.
  const server = salesServer();
  let release;
  const held = new Promise(done => { release = done; });
  server.db.before = async (method, path) => {
    if (method === 'POST' && path === '/price-tables') await held;
  };
  await salesPage(server, async page => {
    await uploadPrice(page);
    priceDraftClear();
    await reopenSales(page);
    release();
    await page.settle();
    await reopenSales(page);
    assert.equal(page.root.querySelector('#sdPrice .pv-result'), null);
  });
  priceDraftClear();
});

test('price_big_add_asks_before_saving', async () => {
  // PCADMIN-10: 추가금을 원으로 적으면(5000) 5,000만 원이 돼요. 저장하기 전에 한 번 묻고, [아니요]면 적던 그대로예요.
  const server = salesServer();
  await salesPage(server, async page => {
    await page.click(page.button('공통 조건 줄 더하기'));
    page.type(page.one('#sdPrice .pv-conds input.pv-name'), '할부');
    page.type(page.one('#sdPrice .pv-conds input.pv-add'), '5000');
    let saving = page.click(page.one('#pv-save'));
    await page.settle();
    assert.equal(page.dialogs()[0].querySelector('.ask-title').textContent, '추가금 5,000만 원이 맞나요? 추가금은 만원 단위예요(5천 원은 0.5)');
    await page.answer('아니요');
    await saving;
    assert.deepEqual(page.sends(), []);
    assert.equal(page.one('#sdPrice .pv-conds input.pv-add').value, '5000');
    assert.equal(priceDirty(), true);
    page.type(page.one('#sdPrice .pv-conds input.pv-add'), '0.5');
    saving = page.click(page.one('#pv-save'));
    await page.settle();
    assert.equal(page.dialogs().length, 0, '보통 추가금은 묻지 않아요');
    await saving;
    await page.settle();
    assert.equal(server.db.price.conds[0].add, 5000);
    assert.equal(priceDirty(), false);
  });
  priceDraftClear();
});

test('price_conf_typed_while_saving_stays_and_saves_next', async () => {
  // PCADMIN-5: ⑯ [설정 저장]의 답을 기다리는 사이 더 적은 것은 그대로 남고, 다음 [설정 저장]이 '다른 곳에서 먼저 저장했어요'가 되지 않아요.
  const server = salesServer();
  await salesPage(server, async page => {
    const cond = cls => page.one(`#sdPrice .pv-conds input.${cls}`);
    await page.click(page.button('공통 조건 줄 더하기'));
    page.type(cond('pv-name'), '할부');
    page.type(cond('pv-add'), '3');
    const release = hold(server.db, 'PUT', '/price/conf');
    const saving = page.click(page.one('#pv-save'));
    await page.settle();
    page.type(cond('pv-memo'), '저장하는 사이 적은 메모');
    release();
    await saving;
    await page.settle();
    assert.deepEqual([server.db.price.v, server.db.price.conds[0].memo], [1, '']);
    assert.equal(cond('pv-memo').value, '저장하는 사이 적은 메모', '저장하는 사이 적은 메모가 사라졌어요');
    assert.equal(page.msg('sdPrice'), '단가표 설정을 저장했어요');
    assert.equal(priceDirty(), true);
    assert.equal(page.one('#pv-dirty').textContent, '저장하지 않은 설정이 있어요');
    assert.equal(page.one('#pv-save').disabled, false, '[설정 저장]이 잠긴 채예요');
    await page.click(page.one('#pv-save'));
    await page.settle();
    assert.equal(page.msg('sdPrice'), '단가표 설정을 저장했어요');
    assert.deepEqual([server.db.price.v, server.db.price.conds[0].memo], [2, '저장하는 사이 적은 메모']);
    assert.equal(priceDirty(), false);
    assert.equal(page.one('#pv-dirty').textContent, '');
    // 답을 기다리는 사이 [다시 불러오기]로 저장되기 전 설정을 불러와 적었으면, 방금 저장한 것을 말없이 덮지 않고 알려요.
    page.type(cond('pv-memo'), '셋째 메모');
    const again = hold(server.db, 'PUT', '/price/conf');
    const third = page.click(page.one('#pv-save'));
    await page.settle();
    const reload = page.click(page.button('다시 불러오기', page.one('#sdPrice')));
    await page.settle();
    await page.answer('예');
    await reload;
    page.type(cond('pv-memo'), '옛 설정에 적은 메모');
    again();
    await third;
    await page.settle();
    assert.equal(cond('pv-memo').value, '옛 설정에 적은 메모');
    await page.click(page.one('#pv-save'));
    await page.settle();
    assert.equal(server.db.price.conds[0].memo, '셋째 메모', '방금 저장한 설정을 말없이 덮었어요');
    assert.equal(cond('pv-memo').value, '옛 설정에 적은 메모');
  });
  priceDraftClear();
});

test('price_conf_saved_while_away_keeps_visible_form_live', async () => {
  // PCADMIN-5: 저장하는 사이 다른 메뉴에 다녀왔으면, 답이 온 뒤에도 지금 보이는 칸에 적는 것이 저장돼요(전에는 보이는 칸이 옛 줄에 묶여서
  // 적어도 저장되지 않았어요). 로그아웃했으면 늦게 온 답을 다음 사람에게 남기지 않아요.
  const server = salesServer();
  await salesPage(server, async page => {
    const cond = cls => page.one(`#sdPrice .pv-conds input.${cls}`);
    await page.click(page.button('공통 조건 줄 더하기'));
    page.type(cond('pv-name'), '할부');
    page.type(cond('pv-add'), '3');
    let release = hold(server.db, 'PUT', '/price/conf');
    let saving = page.click(page.one('#pv-save'));
    await page.settle();
    await reopenSales(page);
    release();
    await saving;
    await page.settle();
    assert.equal(priceDirty(), false);
    assert.equal(page.msg('sdPrice'), '단가표 설정을 저장했어요', '저장했다는 글이 보이지 않아요');
    page.type(cond('pv-memo'), '다녀와서 적은 메모');
    await page.click(page.one('#pv-save'));
    await page.settle();
    assert.deepEqual([server.db.price.v, server.db.price.conds[0].memo], [2, '다녀와서 적은 메모'], '보이는 칸에 적은 메모가 저장되지 않았어요');
    // 로그아웃 뒤에 온 답: 다음 사람의 저장 안 한 설정으로 남지 않아요.
    page.type(cond('pv-memo'), '앞 사람 메모');
    release = hold(server.db, 'PUT', '/price/conf');
    saving = page.click(page.one('#pv-save'));
    await page.settle();
    priceDraftClear();
    server.db.price = { ...server.db.price, conds: [] };
    await reopenSales(page);
    await page.click(page.button('공통 조건 줄 더하기'));
    page.type(cond('pv-name'), '다음 사람 조건');
    release();
    await saving;
    await page.settle();
    assert.equal(cond('pv-name').value, '다음 사람 조건');
    assert.equal(priceDirty(), true, '다음 사람이 적던 설정을 저장한 것으로 알아요');
    assert.equal(page.msg('sdPrice'), '', '저장하지 않은 다음 사람에게 저장했다고 해요');
  });
  priceDraftClear();
});

test('price_typed_conf_stays_when_redraw_after_upload_fails', async () => {
  // PCADMIN-5: 단가표를 올린 뒤 마디를 다시 읽지 못해도 ⑯에 적던 설정과 [설정 저장]이 남고, 다시 올릴 수도 있어요(전에는 오류 한 줄로
  // 바뀌었어요).
  const server = salesServer();
  await salesPage(server, async page => {
    const cond = cls => page.one(`#sdPrice .pv-conds input.${cls}`);
    await page.click(page.button('공통 조건 줄 더하기'));
    page.type(cond('pv-name'), '할부');
    page.type(cond('pv-add'), '3');
    server.db.fail = method => method === 'GET';
    await uploadPrice(page);
    await page.settle();
    assert.equal(page.root.querySelector('#sdPrice p.error'), null, '⑯이 오류 한 줄로 바뀌었어요');
    assert.equal(cond('pv-name').value, '할부');
    assert.ok(page.msg('sdPrice').endsWith(` · 화면을 다시 읽지 못했어요: ${OFF.data.error.message}`), page.msg('sdPrice'));
    assert.equal(page.one('#pv-upload').disabled, false, '다시 올릴 수 없어요');
    // 다른 메뉴에 다녀와서 처음부터 읽지 못했으면 보여 줄 앞 몸이 없어요: 전처럼 그 자리에 까닭을 적어요. 다시 읽히면 적던 설정이 있어요.
    await reopenSales(page);
    assert.equal(page.one('#sdPrice p.error').textContent, OFF.data.error.message);
    server.db.fail = () => false;
    await reopenSales(page);
    assert.equal(cond('pv-name').value, '할부');
    await page.click(page.one('#pv-save'));
    await page.settle();
    assert.equal(server.db.price.conds[0].name, '할부');
    assert.equal(priceDirty(), false);
    assert.ok(page.one('#sdPrice .pv-result'), '올린 결과가 보이지 않아요');
  });
  priceDraftClear();
});

test('price_upload_answer_keeps_the_box_being_typed_in', async () => {
  // SEAMPC-7과 같은 일: ⑯ 단가표를 올리는 사이(큰 파일은 몇 초예요) 설정을 적고 있으면, 답이 온 순간 설정 칸까지 통째로 다시 그려서 커서가 사라지고 이어 친 글이
  // 들어가지 않았어요. 설정 칸은 그대로 두고, 기종 이름 고르기 목록과 없는 이름 표시만 새 판에 맞춰요. 설정이나 대리점 목록이 바뀌었으면 전처럼 새로 그려요.
  // 진짜 커서는 pc.e2e.cjs의 price_upload_keeps_typing이 봐요.
  priceDraftClear();
  const cond = { name: '할부', car: '', agency: '', typ: 'all', add: 50000, memo: '' };
  const server = salesServer({
    price: {
      v: 3, store_region: {}, conds: [cond], matches: [{ dev: '가상 단말', name: '가상폰 A' }],
      extra: [{ car: 'SK', agency: '가상대리점', name: '가상폰 A', typ: 'all', fee: 77000, add: 30000, memo: '' }],
    },
  });
  // 지금 판: 번호와 그 판의 기종 이름.
  let now = { id: 6, name: '가상폰 A' };
  let agencies = { SK: ['가상대리점'] };
  const row = n => ({ table_id: n, at: 1, by: '가상관리자', file_name: '가상단가표.xlsx', file_size: 1, summary: {}, current: n === now.id });
  server.db.fail = (method, path) => {
    const data = {
      'GET /price': {
        tag: `t-${now.id}`, conf: {}, my_region: null,
        table: { table_id: now.id, at: 1, data: { regions: { 서울: { blocks: [{ rows: [{ names: { SK: now.name } }] }] } } } },
      },
      'GET /price-tables': { tables: [7, 6].map(row) },
      'GET /slips/lists': { as: { places: [] }, agencies },
      'POST /price-tables/6/use': {},
    }[`${method} ${path.split('?')[0]}`];
    return data && { status: 200, data };
  };
  await salesPage(server, async page => {
    const all = sel => page.root.querySelectorAll(`#sdPrice ${sel}`);
    const memo = () => page.one('#sdPrice .pv-conds input.pv-memo');
    /** 이름 고르기 목록(모두 · SK · KT)과 없는 이름 표시(기종 맞추기 · 추가 조건 줄). */
    const names = () => [['all', 'SK', 'KT'].map(k => page.one(`#pv-names-${k}`).options.map(o => o.value)), all('p.pv-stale').map(p => !p.hidden)];
    const upload = async () => {
      await uploadPrice(page);
      await page.settle();
    };
    assert.deepEqual(names(), [[['가상폰 A'], ['가상폰 A'], []], [false, false]]);
    // 올리는 사이와, 답이 온 뒤 다시 읽는 사이에도 적어요.
    let release = hold(server.db, 'POST', '/price-tables');
    await upload();
    const cell = memo();
    page.type(cell, '적던');
    now = { id: 7, name: '가상폰 B' };
    release();
    release = hold(server.db, 'GET', '/price/conf');
    await page.settle();
    assert.ok(cell.isConnected, '올린 답이 오니 적던 칸이 사라졌어요');
    page.type(cell, '적던 메');
    release();
    await page.settle();
    assert.ok(memo() === cell, '올린 뒤 적던 칸을 새로 만들었어요');
    page.type(cell, '적던 메모');
    assert.equal(all('.pv-result').length, 1, '올린 결과가 보이지 않아요');
    assert.deepEqual(all('tr.pv-now').map(tr => tr.attrs['data-table']), ['7']);
    assert.deepEqual(names(), [[['가상폰 B'], ['가상폰 B'], []], [true, true]], '기종 이름이 옛 판 그대로예요');
    assert.equal(priceDirty(), true);
    // [이 판 쓰기]도 같아요.
    const use = page.click(page.button('이 판 쓰기', page.one('#sdPrice')));
    await page.settle();
    now = { id: 6, name: '가상폰 A' };
    await page.answer('예');
    await use;
    await page.settle();
    assert.ok(memo() === cell, '판을 바꾸니 적던 칸을 새로 만들었어요');
    assert.deepEqual([names(), all('tr.pv-now').map(tr => tr.attrs['data-table'])], [[[['가상폰 A'], ['가상폰 A'], []], [false, false]], ['6']]);
    // 적던 것은 그대로 저장돼요. 저장한 뒤에는 저장된 값으로 새로 그려요: 다시 읽는 사이 옛 칸에 적으면 사라지니 옛 칸은 먼저 비워요.
    release = hold(server.db, 'GET', '/price/conf');
    await page.click(page.one('#pv-save'));
    await page.settle();
    assert.equal(cell.isConnected, false, '저장한 뒤 다시 읽는 사이 옛 칸에 적을 수 있어요');
    release();
    await page.settle();
    assert.deepEqual([server.db.price.v, server.db.price.conds[0].memo, priceDirty()], [4, '적던 메모', false]);
    assert.ok(memo() !== cell && memo().value === '적던 메모');
    // 적던 것이 없으면: 칸을 누르기만 한 채였어도 그 칸은 그대로예요. 다른 곳에서 바꾼 설정과 대리점은 새로 보여요.
    const idle = memo();
    await upload();
    assert.ok(memo() === idle, '바뀐 설정이 없는데 칸을 새로 만들었어요');
    server.db.price = { ...server.db.price, v: 5, conds: [{ ...cond, memo: '다른 사람 메모' }] };
    await upload();
    assert.equal(memo().value, '다른 사람 메모');
    const sellers = () => all('.pv-conds select').find(el => el.attrs['aria-label'] === '공통 조건 1 대리점').options.map(o => o.value);
    assert.deepEqual(sellers(), ['', '가상대리점']);
    page.type(memo(), '또 적던 메모');
    agencies = { SK: ['가상대리점', '가상대리점2'] };
    await upload();
    assert.deepEqual([sellers(), memo().value, priceDirty()], [['', '가상대리점', '가상대리점2'], '또 적던 메모', true]);
    // 적던 것이 있으면 다른 곳에서 설정을 바꿨어도 적던 칸이 그대로예요. [설정 저장]은 덮지 않고 알려요.
    const mine = memo();
    server.db.price = { ...server.db.price, v: 6 };
    await upload();
    assert.ok(memo() === mine, '다른 곳에서 설정을 바꾸니 적던 칸을 새로 만들었어요');
    await page.click(page.one('#pv-save'));
    await page.settle();
    assert.deepEqual([page.msg('sdPrice'), server.db.price.v], ['다른 곳에서 먼저 저장했어요. 다시 불러와 주세요', 6]);
  });
  priceDraftClear();
});

test('price_reload_asks_when_dirty_except_after_conflict', async () => {
  // PCADMIN-4: [다시 불러오기]는 저장하지 않은 설정이 있으면 먼저 물어요. '다시 불러와 주세요'(409) 뒤에는 묻지 않아요.
  const server = salesServer({ price: { v: 3, store_region: {}, matches: [], extra: [], conds: [{ name: '할부', car: '', agency: '', typ: 'all', add: 50000, memo: '' }] } });
  await salesPage(server, async page => {
    const memo = () => page.one('#sdPrice .pv-conds input.pv-memo');
    const reload = () => page.click(page.button('다시 불러오기'));
    await reload();
    await page.settle();
    assert.equal(page.dialogs().length, 0, '고치지 않았으면 묻지 않아요');
    page.type(memo(), '적던 메모');
    let run = reload();
    await page.settle();
    assert.equal(page.dialogs()[0].querySelector('.ask-title').textContent, '저장하지 않은 단가표 설정이 지워져요. 다시 불러올까요?');
    await page.answer('아니요');
    await run;
    assert.equal(memo().value, '적던 메모');
    assert.equal(priceDirty(), true);
    run = reload();
    await page.settle();
    await page.answer('예');
    await run;
    await page.settle();
    assert.equal(memo().value, '');
    // 다른 곳에서 먼저 저장해 409면 화면이 다시 불러오라고 했으니 바로 불러와요.
    page.type(memo(), '적던 메모');
    server.db.price = { ...server.db.price, v: 4 };
    await page.click(page.one('#pv-save'));
    await page.settle();
    assert.equal(page.msg('sdPrice'), '다른 곳에서 먼저 저장했어요. 다시 불러와 주세요');
    assert.equal(memo().value, '적던 메모');
    await reload();
    await page.settle();
    assert.equal(page.dialogs().length, 0);
    assert.equal(memo().value, '');
    assert.equal(priceDirty(), false);
  });
  priceDraftClear();
});
