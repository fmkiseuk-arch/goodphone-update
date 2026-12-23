// [접수] 목록(개통실 · 관리자)을 가짜 화면 · 가짜 fetch로 눌러 봐요. 진짜 서버는 부르지 않아요. 값은 모두 지어낸 것이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeSlipDetails, renderSlips } from '../view-slips.js';

/** 선택자 하나('tag', '.cls', '[open]', ':disabled', ':not(:disabled)', ':active')가 맞는지. */
function matchOne(node, sel) {
  const m = sel.match(/^([a-z0-9]*)((?:\.[\w-]+)*)(\[open\])?(:disabled|:not\(:disabled\)|:active)?$/);
  if (!m) throw new Error(`가짜 화면이 모르는 선택자예요: ${sel}`);
  const [, tag, classes, open, state] = m;
  if (node.tag === '#text' || (tag && node.tag !== tag)) return false;
  if (!classes.split('.').filter(Boolean).every(name => node.classList.contains(name))) return false;
  if (open && !node.open) return false;
  if (state === ':active') return false; // 마우스 단추를 누르고 있지 않아요.
  return !state || node.disabled === (state === ':disabled');
}

/** 가짜 화면 마디(요소 · 글). 문서(body)에 붙었는지도 알아요. */
class FakeNode {
  constructor(tag, text = null) {
    this.tag = tag;
    this.text = text;
    this.kids = [];
    this.attrs = {};
    this.handlers = {};
    this.parent = null;
    this.value = '';
    this.disabled = false;
    this.open = false;
    this.classList = { contains: name => (this.attrs.class || '').split(/\s+/).includes(name) };
  }
  get tagName() { return this.tag.toUpperCase(); }
  get id() { return this.attrs.id ?? ''; }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  addEventListener(type, fn) { (this.handlers[type] ||= []).push(fn); }
  appendChild(kid) {
    kid.parent = this;
    this.kids.push(kid);
    return kid;
  }
  append(...kids) { for (const kid of kids) this.appendChild(kid instanceof FakeNode ? kid : new FakeNode('#text', String(kid))); }
  removeChild(kid) {
    this.kids = this.kids.filter(k => k !== kid);
    kid.parent = null;
  }
  remove() { if (this.parent) this.parent.removeChild(this); }
  get firstChild() { return this.kids[0] ?? null; }
  get isConnected() { return globalThis.document.body.contains(this); }
  contains(node) {
    for (let at = node; at; at = at.parent) if (at === this) return true;
    return false;
  }
  get textContent() { return this.text ?? this.kids.map(k => k.textContent).join(''); }
  set textContent(value) {
    this.kids = [];
    this.append(String(value));
  }
  focus() { globalThis.document.activeElement = this; }
  all() { return this.kids.flatMap(k => [k, ...k.all()]); }
  matches(sel) { return matchOne(this, sel); }
  closest(sel) {
    for (let at = this; at; at = at.parent) if (at.matches(sel)) return at;
    return null;
  }
  querySelectorAll(sel) { return this.all().filter(n => matchOne(n, sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}

/** 가짜 화면에서 `work(page)`를 돌려요. `route(method, path)` → 답(약속이어도 돼요). page.turn()은 30초마다 스스로 읽는 차례예요. */
async function withPage(route, work) {
  const keep = Object.fromEntries(['document', 'Node', 'fetch', 'setTimeout', 'setInterval', 'clearInterval'].map(k => [k, globalThis[k]]));
  const body = new FakeNode('body');
  const calls = [];
  const timers = new Map();
  globalThis.document = {
    body,
    activeElement: body,
    createElement: tag => new FakeNode(tag),
    createTextNode: text => new FakeNode('#text', text),
    querySelector: sel => body.querySelector(sel),
    querySelectorAll: sel => body.querySelectorAll(sel),
    getSelection: () => null,
  };
  globalThis.Node = FakeNode;
  globalThis.fetch = async (url, init) => {
    const path = url.replace('/pc/api', '');
    calls.push(`${init.method} ${path}`);
    const data = await route(init.method, path);
    return { ok: true, status: 200, json: async () => structuredClone(data) };
  };
  globalThis.setTimeout = () => 0; // 띄운 글(toast)을 지우는 타이머는 돌리지 않아요.
  globalThis.setInterval = fn => {
    timers.set(timers.size + 1, fn);
    return timers.size;
  };
  globalThis.clearInterval = id => timers.delete(id);
  const settle = async () => {
    for (let i = 0; i < 20; i += 1) await new Promise(done => setImmediate(done));
  };
  try {
    await work({
      calls,
      settle,
      toasts: () => body.kids.filter(el => el.attrs.class === 'toast').map(el => el.textContent),
      /** 메뉴를 눌러 화면을 바꿔요: 앞 화면은 문서에서 빠지고, 새 화면에 view를 그려요(없으면 빈 화면). */
      open: async view => {
        for (const old of body.querySelectorAll('.view')) old.remove();
        const root = new FakeNode('section');
        root.setAttribute('class', 'view');
        body.append(root);
        if (view) await view(root);
        await settle();
        return root;
      },
      turn: async () => {
        for (const fn of [...timers.values()]) fn();
        await settle();
      },
    });
  } finally {
    Object.assign(globalThis, keep);
  }
}

test('resend_answer_goes_to_the_list_on_the_screen', async () => {
  // SEAMPC-3: [다시 넣기]를 누르고 다른 메뉴에 다녀오면, 답은 옛 화면만 다시 읽어서 새 목록의 단추가 막힌 채 남았어요. 막힌 단추가 있으면
  // 30초 새로 보기도 쉬어서, 장부에 들어갔는데도 화면은 영영 '못 넣었어요'였어요.
  for (const after of ['sent', 'stuck']) {
    let ledger = { state: 'stuck', err: 'ledger_heads' };
    let answer;
    const late = new Promise(done => { answer = done; });
    const route = (method, path) => {
      if (method === 'POST') return late;
      if (path === '/slips/lists') return { as: { places: [] } };
      return { rows: [{ no: 'T-1', at: 0, store: '가상매장', seller: '가상직원', goods: '가상폰 A', serial: 'T0000001', ledger }] };
    };
    await withPage(route, async page => {
      const show = root => renderSlips(root, { session: { role: 'admin' } });
      const button = root => root.querySelector('button.slip-resend');
      const reads = () => page.calls.filter(c => c.startsWith('GET /slips?')).length;
      const first = await page.open(show);
      button(first).handlers.click[0]();
      assert.equal(button(first).disabled, true);
      await page.open(null); // 다른 메뉴
      const shown = await page.open(show);
      assert.equal(button(shown).disabled, true, '답을 기다리는 동안에는 돌아온 목록의 단추도 꺼 둬요');
      let before = reads();
      await page.turn();
      assert.equal(reads(), before, '답을 기다리는 동안에는 목록을 바꾸지 않아요');

      ledger = { state: after, err: after === 'stuck' ? 'ledger_heads' : null };
      answer({ slip: { ledger } });
      await page.settle();
      const text = shown.querySelector('.slip-state').textContent;
      if (after === 'sent') {
        assert.equal(button(shown), null, `장부에 들어갔는데 [다시 넣기]가 남았어요(${text})`);
      } else {
        assert.equal(button(shown).disabled, false, '답이 왔는데 [다시 넣기]가 막힌 채예요');
      }
      assert.equal(page.toasts().length, 1);
      before = reads();
      await page.turn();
      assert.equal(reads(), before + 1, '답이 온 뒤에도 30초 새로 보기가 멈춰 있어요');
    });
  }
});

test('resend_answer_keeps_the_30_second_turns_going', async () => {
  // SEAMPC-3: 답이 왔으면 단추가 아직 꺼져 있어도 30초 차례를 거르지 않아요. 답 뒤의 다시 읽기가 멈춰 있고 다음 차례도 말없이 실패하면, 그다음
  // 차례에 읽어서 단추가 살아나요(꺼진 단추를 보고 쉬면 멈춘 읽기를 끝없이 기다려요).
  let answer;
  const late = new Promise(done => { answer = done; });
  let read = rows => rows;
  const route = (method, path) => {
    if (method === 'POST') return late;
    if (path === '/slips/lists') return { as: { places: [] } };
    return read({ rows: [{ no: 'T-1', at: 0, store: '가상매장', seller: '가상직원', goods: '가상폰 A', serial: 'T0000001', ledger: { state: 'stuck', err: 'ledger_heads' } }] });
  };
  await withPage(route, async page => {
    const shown = await page.open(root => renderSlips(root, { session: { role: 'admin' } }));
    const button = () => shown.querySelector('button.slip-resend');
    const reads = () => page.calls.filter(c => c.startsWith('GET /slips?')).length;
    button().handlers.click[0]();
    read = () => new Promise(() => {}); // 답 뒤의 다시 읽기가 멈췄어요.
    answer({ slip: { ledger: { state: 'stuck', err: 'ledger_heads' } } });
    await page.settle();
    const before = reads();
    read = () => { throw new TypeError('끊김'); };
    await page.turn();
    assert.deepEqual([reads(), button().disabled], [before + 1, true], '답이 왔는데 30초 차례를 걸렀어요');
    read = rows => rows;
    await page.turn();
    assert.deepEqual([reads(), button().disabled], [before + 2, false], '[다시 넣기]가 꺼진 채 남았어요');
  });
});

test('resend_answer_after_logout_reads_nothing', async () => {
  // 답을 기다리는 사이 로그아웃하면(app.js가 closeSlipDetails를 불러요) 늦게 온 답이 앞 사람의 목록을 다시 읽지 않고, 그 목록을 더 붙들지도 않아요.
  let answer;
  const late = new Promise(done => { answer = done; });
  const route = (method, path) => {
    if (method === 'POST') return late;
    if (path === '/slips/lists') return { as: { places: [] } };
    return { rows: [{ no: 'T-1', at: 0, store: '가상매장', seller: '가상직원', goods: '가상폰 A', serial: 'T0000001', ledger: { state: 'stuck', err: 'ledger_heads' } }] };
  };
  await withPage(route, async page => {
    const shown = await page.open(root => renderSlips(root, { session: { role: 'admin' } }));
    shown.querySelector('button.slip-resend').handlers.click[0]();
    closeSlipDetails();
    await page.open(null);
    const before = page.calls.length;
    answer({ slip: { ledger: { state: 'sent', err: null } } });
    await page.settle();
    assert.deepEqual(page.calls.slice(before), [], '로그아웃한 뒤에 앞 사람의 목록을 다시 읽었어요');
  });
});
