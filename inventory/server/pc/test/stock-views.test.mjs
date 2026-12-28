// 재고 PC 화면([원가 대기] · [거래처] · [모델 표])을 가짜 화면 · 가짜 fetch로 눌러 봐요. 진짜 서버는 부르지 않아요.
// 값은 모두 지어낸 것이에요(가상폰 A, 가상대리점).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderCost } from '../view-cost.js';

/** 선택자가 맞는지. 빈칸으로 이은 꼴('ul.checks input[data-x]')은 앞의 것이 위쪽 어딘가에 있어야 맞아요. */
function matches(node, sel) {
  const parts = sel.trim().split(/\s+/);
  if (!matchOne(node, parts.pop())) return false;
  for (let at = node.parent; at && parts.length; at = at.parent) {
    if (matchOne(at, parts[parts.length - 1])) parts.pop();
  }
  return parts.length === 0;
}

/** 선택자 하나(꼴: 'tag', '.cls', '#id', 'tag.cls', 'tag[data-x="v"]', 'tag[data-x]')가 맞는지. */
function matchOne(node, sel) {
  if (node.tag === '#text') return false;
  const m = sel.match(/^([a-z0-9]*)((?:[.#][\w-]+)*)(?:\[([\w-]+)(?:="([^"]*)")?\])?$/);
  if (!m) throw new Error(`가짜 화면이 모르는 선택자예요: ${sel}`);
  const [, tag, rest, attr, value] = m;
  if (tag && node.tag !== tag) return false;
  for (const part of rest.match(/[.#][\w-]+/g) || []) {
    if (part[0] === '.' && !node.classList.contains(part.slice(1))) return false;
    if (part[0] === '#' && node.attrs.id !== part.slice(1)) return false;
  }
  if (attr && !(attr in node.attrs)) return false;
  if (attr && value !== undefined && node.attrs[attr] !== value) return false;
  return true;
}

/** 가짜 화면 마디(요소 · 글). */
class FakeNode {
  constructor(tag, text = null) {
    this.tag = tag;
    this.text = text;
    this.children = [];
    this.attrs = {};
    this.handlers = {};
    this.parent = null;
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this.open = false;
    this.focused = false;
    const node = this;
    this.classList = {
      contains: name => (node.attrs.class || '').split(/\s+/).includes(name),
      add: name => node.classList.toggle(name, true),
      remove: name => node.classList.toggle(name, false),
      toggle(name, on) {
        const list = (node.attrs.class || '').split(/\s+/).filter(Boolean).filter(x => x !== name);
        if (on) list.push(name);
        node.attrs.class = list.join(' ');
      },
    };
    this.dataset = new Proxy({}, {
      get: (_, key) => node.attrs[`data-${String(key).replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`],
    });
  }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return this.attrs[key] ?? null; }
  addEventListener(type, fn) { (this.handlers[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.handlers[type] = (this.handlers[type] || []).filter(f => f !== fn); }
  dispatchEvent(ev) {
    if (!('target' in ev)) ev.target = this;
    for (const fn of this.handlers[ev.type] || []) fn(ev);
    if (ev.bubbles && this.parent) this.parent.dispatchEvent(ev);
    return true;
  }
  appendChild(child) {
    if (child.parent) child.parent.removeChild(child);
    child.parent = this;
    this.children.push(child);
    return child;
  }
  append(...kids) { for (const kid of kids) this.appendChild(typeof kid === 'string' ? new FakeNode('#text', kid) : kid); }
  prepend(kid) {
    if (kid.parent) kid.parent.removeChild(kid);
    kid.parent = this;
    this.children.unshift(kid);
  }
  removeChild(child) {
    // 브라우저처럼 커서가 있던 칸을 떼면 커서는 body로 가고, 떼기 바로 앞에 focusout이 나요.
    const at = globalThis.document.activeElement;
    if (child.contains(at)) {
      globalThis.document.activeElement = globalThis.document.body;
      at.dispatchEvent({ type: 'focusout', bubbles: true });
    }
    this.children = this.children.filter(c => c !== child);
    child.parent = null;
  }
  remove() { if (this.parent) this.parent.removeChild(this); }
  after(kid) {
    const p = this.parent;
    if (kid.parent) kid.parent.removeChild(kid);
    kid.parent = p;
    p.children.splice(p.children.indexOf(this) + 1, 0, kid);
  }
  replaceWith(kid) {
    const p = this.parent;
    if (!p) return;
    if (kid.parent) kid.parent.removeChild(kid);
    kid.parent = p;
    p.children[p.children.indexOf(this)] = kid;
    this.parent = null;
  }
  get firstChild() { return this.children[0] ?? null; }
  get childNodes() { return [...this.children]; }
  get parentNode() { return this.parent; }
  get previousSibling() { return this.parent ? this.parent.children[this.parent.children.indexOf(this) - 1] ?? null : null; }
  get nextSibling() { return this.parent ? this.parent.children[this.parent.children.indexOf(this) + 1] ?? null : null; }
  contains(node) { return node === this || this.all().includes(node); }
  get tagName() { return this.tag.toUpperCase(); }
  get type() { return this.attrs.type; }
  get id() { return this.attrs.id ?? ''; }
  set id(value) { this.attrs.id = value; }
  get className() { return this.attrs.class ?? ''; }
  set className(value) { this.attrs.class = value; }
  get placeholder() { return this.attrs.placeholder ?? ''; }
  set placeholder(value) { this.attrs.placeholder = value; }
  get textContent() {
    return this.text !== null ? this.text : this.children.map(c => c.textContent).join('');
  }
  set textContent(value) {
    for (const c of this.children) c.parent = null;
    this.children = [];
    if (this.tag === '#text') this.text = String(value);
    else this.appendChild(new FakeNode('#text', String(value)));
  }
  replaceChildren(...nodes) {
    for (const c of [...this.children]) c.remove();
    for (const n of nodes) this.appendChild(n);
  }
  focus() {
    const from = globalThis.document.activeElement;
    if (from !== this) from?.blur();
    this.focused = true;
    globalThis.document.activeElement = this;
  }
  blur() {
    if (globalThis.document.activeElement !== this) return;
    globalThis.document.activeElement = null;
    this.dispatchEvent({ type: 'blur' });
  }
  select() { this.picked = this.value; }
  setSelectionRange(from, to) { this.caret = [from, to]; }
  click() { if (!this.disabled) this.dispatchEvent({ type: 'click', currentTarget: this, preventDefault() {}, bubbles: true }); }
  showModal() { this.open = true; }
  close() { this.open = false; }
  /** 이 마디 아래의 모든 요소. */
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
  querySelectorAll(sel) { return this.all().filter(n => matches(n, sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  closest(sel) { return matches(this, sel) ? this : this.parent?.closest(sel) ?? null; }
}

/** 가짜 화면에서 `work(page)`를 돌려요. `route(method, path, body)` → `{status, data}`(data가 함수면 불러서 기다려요). */
async function withPage(route, work) {
  const keep = {
    document: globalThis.document, Node: globalThis.Node, fetch: globalThis.fetch, setTimeout: globalThis.setTimeout,
    window: globalThis.window,
  };
  const body = new FakeNode('body');
  const calls = [];
  globalThis.document = {
    body,
    activeElement: body,
    createElement: tag => new FakeNode(tag),
    createTextNode: text => new FakeNode('#text', text),
  };
  globalThis.Node = FakeNode;
  globalThis.window = { scrollX: 0, scrollY: 0, scrollTo() {} };
  globalThis.fetch = async (url, init) => {
    const sent = init.body === undefined ? undefined : JSON.parse(init.body);
    const path = url.replace('/pc/api', '');
    calls.push({ method: init.method, path, body: sent });
    const r = await route(init.method, path, sent);
    return {
      ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.data,
      blob: async () => new Blob([]), headers: { get: () => null },
    };
  };
  // 띄운 글(toast)을 4초 뒤에 지우는 타이머는 돌리지 않아요.
  globalThis.setTimeout = () => 0;
  try {
    const root = new FakeNode('div');
    const page = {
      root,
      body,
      calls,
      /** 보낸 요청(GET 빼고). */
      sends: () => calls.filter(c => c.method !== 'GET'),
      /** 화면이나 대화 상자에서 그 글의 단추(마지막 것). */
      button: (text, inside = null) => [...(inside || root).all(), ...(inside ? [] : body.all())]
        .filter(el => el.tag === 'button' && el.textContent === text).pop(),
      /** 떠 있는 대화 상자(없으면 null). */
      dialog: () => body.children.find(el => el.tag === 'dialog') ?? null,
      toasts: () => body.children.filter(el => el.attrs.class === 'toast').map(el => el.textContent),
      /** 단추를 눌러요(누른 일이 끝나기를 기다리지 않아요: 물음 창이 뜬 채로 돌아와요). */
      click: el => {
        const ev = { type: 'click', currentTarget: el, target: el, preventDefault() {} };
        return Promise.all((el.handlers.click || []).map(fn => fn(ev)));
      },
      /** 칸에 글을 적어요(beforeinput · input 이벤트까지). */
      type: (el, text) => {
        el.dispatchEvent({ type: 'beforeinput', bubbles: true });
        el.value = text;
        el.dispatchEvent({ type: 'input', bubbles: true });
      },
      /** 기다리는 일(약속)을 모두 돌려요. */
      settle: async () => {
        for (let i = 0; i < 30; i += 1) await new Promise(done => setImmediate(done));
      },
    };
    await work(page);
  } finally {
    Object.assign(globalThis, keep);
  }
}

// ── [원가 대기] (점검 SRVREST-4) ───────────────────────────────────────────

const MODEL_A = {
  model_id: 7, model_name_id: 3, model_name: 'SM-T001N', pet_name: '가상폰 A', colour: '블랙', capacity: null,
  kind: '휴대폰', release_price: 1000000,
};

/** 원가 대기 무리 하나(가상폰 A n대, 출고가 1,000,000원). */
function costWait(n) {
  const units = Array.from({ length: n }, (_, i) => ({
    unit_id: 100 + i, brand: 'samsung', number: `T00000${i}`, carrier: 'SKT',
  }));
  return {
    total: n,
    groups: [{ supplier: { supplier_id: 1, name: '가상대리점' }, in_date: '2026-12-01', batch_id: 'b-1', model: MODEL_A, units }],
  };
}

/** [원가 대기] 화면을 띄워요. apply는 보낸 입고가를 모두 넣은 것처럼 답해요. */
function costRoute(n, extra = () => null) {
  return (method, path, sent) => {
    const hit = extra(method, path, sent);
    if (hit) return hit;
    if (method === 'GET' && path === '/cost-wait') return { status: 200, data: costWait(n) };
    if (method === 'POST' && path === '/cost-wait/apply') return { status: 200, data: { updated: sent.unit_ids.length, skipped: [] } };
    throw new Error(`모르는 요청이에요: ${method} ${path}`);
  };
}

const CTX = { refreshTitle() {}, go() {} };

/** 서버가 바쁜 답(503). 글은 서버의 기본 글과 같아요. */
const BUSY = { status: 503, data: { error: { code: 'busy', message: '잠깐 뒤 다시 해 주세요' } } };

test('cost_zero_asks_first_and_no_sends_nothing', async () => {
  await withPage(costRoute(40), async page => {
    await renderCost(page.root, CTX);
    page.type(page.root.querySelector('input.money'), '0');
    const done = page.click(page.button('넣기'));
    const dlg = page.dialog();
    assert.ok(dlg, '0원이면 먼저 물어야 해요');
    assert.equal(dlg.children[0].textContent, '40대에 입고가 0원을 넣을까요? (출고가 1,000,000원)');
    await page.click(page.button('아니요', dlg));
    await done;
    await page.settle();
    assert.deepEqual(page.sends(), [], '아니요면 아무것도 보내지 않아요');
    assert.ok(page.root.querySelector('section.cost-group'), '무리가 화면에 그대로 남아요');
  });
});

test('cost_far_from_release_price_asks_and_yes_sends', async () => {
  // 0을 하나 더 친 값(출고가의 150%를 넘음)도 물어요. [예]면 그대로 넣어요.
  await withPage(costRoute(2), async page => {
    await renderCost(page.root, CTX);
    page.type(page.root.querySelector('input.money'), '9,500,000');
    const done = page.click(page.button('넣기'));
    const dlg = page.dialog();
    assert.ok(dlg, '출고가와 많이 다르면 먼저 물어야 해요');
    assert.equal(dlg.children[0].textContent, '2대에 입고가 9,500,000원을 넣을까요? (출고가 1,000,000원)');
    await page.click(page.button('예', dlg));
    await done;
    await page.settle();
    assert.deepEqual(page.sends(), [{ method: 'POST', path: '/cost-wait/apply', body: { unit_ids: [100, 101], cost: 9500000, model_id: 7 } }]);
    assert.deepEqual(page.toasts(), ['2대에 넣었어요']);
  });
});

test('cost_too_small_for_release_price_asks', async () => {
  // '95'(95만원을 줄여 친 값)는 출고가의 10%보다 작아요.
  await withPage(costRoute(3), async page => {
    await renderCost(page.root, CTX);
    page.type(page.root.querySelector('input.money'), '95');
    const done = page.click(page.button('넣기'));
    assert.ok(page.dialog(), '출고가의 10%보다 작으면 먼저 물어야 해요');
    await page.click(page.button('아니요', page.dialog()));
    await done;
    assert.deepEqual(page.sends(), []);
  });
});

test('cost_plausible_sends_without_asking', async () => {
  await withPage(costRoute(2), async page => {
    await renderCost(page.root, CTX);
    page.type(page.root.querySelector('input.money'), '900000');
    await page.click(page.button('넣기'));
    await page.settle();
    assert.equal(page.dialog(), null, '출고가 가까운 값은 묻지 않아요');
    assert.deepEqual(page.sends().map(c => c.body.cost), [900000]);
  });
});

// 최종 점검 RACE-2: 화면을 열어 둔 사이 동료가 모델을 고친 폰은 서버가 넣지 않아요(changed). 무리의 모델을 같이 보내고, 안 넣은
// 폰은 아직 원가 대기라 숫자에 남아요. 다른 무리에 치던 값이 지워지지 않게 화면은 다시 그리지 않아요.
test('cost_sends_the_model_and_tells_when_it_changed', async () => {
  const changed = ids => ({ status: 200, data: { updated: 3 - ids.length, skipped: ids.map(unit_id => ({ unit_id, why: 'changed' })) } });
  await withPage(costRoute(3, (method, path) => (path === '/cost-wait/apply' ? changed([102]) : null)), async page => {
    await renderCost(page.root, CTX);
    page.type(page.root.querySelector('input.money'), '900000');
    await page.click(page.button('넣기'));
    await page.settle();
    assert.deepEqual(page.sends().map(c => c.body), [{ unit_ids: [100, 101, 102], cost: 900000, model_id: 7 }]);
    assert.deepEqual(page.toasts(), ['2대에 넣었어요 · 모델이 바뀐 1대는 넣지 않았어요. [원가 대기]를 다시 열어 주세요']);
    assert.equal(page.root.querySelector('h2').textContent, '원가 대기 1대');
    assert.equal(page.root.querySelectorAll('section.cost-group').length, 0);
    assert.equal(page.root.querySelector('p.empty').textContent, '모델이 바뀐 폰이 남아 있어요. [원가 대기]를 다시 열어 주세요');
  });
  // 모델이 없는 무리는 null을 보내요. 값이 있던 폰(건너뜀)은 예전처럼 숫자에서 빼고 따로 말해요.
  const none = costWait(3);
  none.groups[0].model = null;
  const mixed = { updated: 1, skipped: [{ unit_id: 101, why: 'has_value' }, { unit_id: 102, why: 'changed' }] };
  await withPage(costRoute(3, (method, path) => {
    if (path === '/cost-wait') return { status: 200, data: none };
    return path === '/cost-wait/apply' ? { status: 200, data: mixed } : null;
  }), async page => {
    await renderCost(page.root, CTX);
    page.type(page.root.querySelector('input.money'), '900000');
    await page.click(page.button('넣기'));
    await page.settle();
    assert.equal(page.sends()[0].body.model_id, null);
    assert.deepEqual(page.toasts(), ['1대에 넣었어요 · 건너뜀 1대 · 모델이 바뀐 1대는 넣지 않았어요. [원가 대기]를 다시 열어 주세요']);
    assert.equal(page.root.querySelector('h2').textContent, '원가 대기 1대');
  });
});

/** 모델이 다른 무리 n개(폰 한 대씩)의 원가 대기. */
function costGroups(n) {
  const [g] = costWait(1).groups;
  const groups = Array.from({ length: n }, (_, i) => ({
    ...g, batch_id: `b-${i}`, model: { ...MODEL_A, model_id: 70 + i, model_name: `SM-T00${i}N` },
    units: [{ unit_id: 300 + i, brand: 'samsung', number: `T00003${i}`, carrier: 'SKT' }],
  }));
  return { total: n, groups };
}

test('cost_answer_leaves_the_cursor_where_someone_types', async () => {
  // SEAMPC-2: [넣기]의 답이 늦게 오면 커서가 다음 무리로 튀어서, 다른 무리에 치던 250000이 '25000'과 '0'으로 갈라졌어요. 다른 무리의
  // 칸이나 붙여넣기 칸에 치고 있으면 커서를 두고, 가만히 있었으면(Enter를 친 칸 · 누른 [넣기] · 아무 데도 없음) 다음 무리로 가요.
  const boxes = page => page.root.querySelectorAll('input.money');
  for (const [where, spot] of [
    ['다른 무리의 칸', page => boxes(page)[2]],
    ['붙여넣기 칸', page => page.root.querySelector('textarea')],
    ['누른 칸', null],
    ['누른 단추', page => page.root.querySelectorAll('button.primary')[0]],
    ['아무 데도 없음', page => page.body],
  ]) {
    const late = heldAnswer();
    await withPage(costRoute(3, (method, path) => {
      if (path === '/cost-wait') return { status: 200, data: costGroups(3) };
      return path === '/cost-wait/apply' ? late.wait : null;
    }), async page => {
      await renderCost(page.root, CTX);
      const [first, second] = boxes(page);
      first.focus();
      page.type(first, '950000');
      pressEnter(first);
      await page.settle();
      const box = spot && spot(page);
      if (box) box.focus();
      const typing = Boolean(box) && ['input', 'textarea'].includes(box.tag);
      if (typing) page.type(box, '25000');
      late.give({ status: 200, data: { updated: 1, skipped: [] } });
      await page.settle();
      assert.equal(page.root.querySelectorAll('section.cost-group').length, 2);
      const at = globalThis.document.activeElement;
      if (typing) {
        assert.ok(at === box, `${where}: 치던 칸에서 커서를 빼앗았어요`);
        assert.deepEqual([box.value, second.value], ['25000', ''], where);
      } else {
        assert.ok(at === second, `${where}: 다음 무리로 가지 않았어요`);
      }
    });
  }
});

test('cost_paste_zero_asks_before_apply', async () => {
  // 붙여넣기에서 0원 줄도 [넣기] 전에 물어요. [아니요]면 넣지 않아요.
  const answer = apply => ({
    status: 200,
    data: {
      applied: apply,
      matched: [
        { unit_id: 100, number: 'T000000', cost: 0, release_price: 1000000 },
        { unit_id: 101, number: 'T000001', cost: 300000, release_price: 1000000 },
      ],
      has_value: [], not_found: [], bad_lines: [],
    },
  });
  await withPage(costRoute(2, (method, path, sent) => (path === '/cost-wait/paste' ? answer(sent.apply) : null)), async page => {
    await renderCost(page.root, CTX);
    page.type(page.root.querySelector('textarea'), 'T000000\t0\nT000001\t300000');
    await page.click(page.button('미리 보기'));
    await page.settle();
    const put = page.root.querySelector('div.paste-result').querySelectorAll('button').pop();
    assert.equal(put.textContent, '넣기');
    const done = page.click(put);
    const dlg = page.dialog();
    assert.ok(dlg, '0원 줄이 있으면 먼저 물어야 해요');
    assert.equal(dlg.children[0].textContent, '입고가가 0원이거나 출고가와 많이 다른 줄이 1개 있어요(T000000). 그래도 넣을까요?');
    await page.click(page.button('아니요', dlg));
    await done;
    await page.settle();
    assert.deepEqual(page.sends().map(c => c.body.apply), [false], '아니요면 넣기 요청을 보내지 않아요');
    assert.equal(put.disabled, false, '아니요 뒤 [넣기]를 다시 누를 수 있어요');
  });
});

test('cost_paste_shortened_value_asks_before_apply', async () => {
  // 엑셀 입고가 열이 만원 단위라 '번호⇥95'로 붙여 넣었어요. 출고가 1,000,000원이면 [넣기] 전에 물어요.
  const answer = apply => ({
    status: 200,
    data: {
      applied: apply,
      matched: [
        { unit_id: 100, number: 'T000000', cost: 95, release_price: 1000000 },
        { unit_id: 101, number: 'T000001', cost: 95, release_price: 1000000 },
      ],
      has_value: [], not_found: [], bad_lines: [],
    },
  });
  await withPage(costRoute(2, (method, path, sent) => (path === '/cost-wait/paste' ? answer(sent.apply) : null)), async page => {
    await renderCost(page.root, CTX);
    page.type(page.root.querySelector('textarea'), 'T000000\t95\nT000001\t95');
    await page.click(page.button('미리 보기'));
    await page.settle();
    const put = page.root.querySelector('div.paste-result').querySelectorAll('button').pop();
    const done = page.click(put);
    const dlg = page.dialog();
    assert.ok(dlg, '출고가보다 너무 작은 줄이 있으면 먼저 물어야 해요');
    assert.equal(dlg.children[0].textContent,
      '입고가가 0원이거나 출고가와 많이 다른 줄이 2개 있어요(T000000, T000001). 그래도 넣을까요?');
    await page.click(page.button('아니요', dlg));
    await done;
    await page.settle();
    assert.deepEqual(page.sends().map(c => c.body.apply), [false], '아니요면 넣기 요청을 보내지 않아요');
  });
});

test('cost_paste_plausible_applies_without_asking', async () => {
  const answer = apply => ({
    status: 200,
    data: {
      applied: apply, matched: [{ unit_id: 100, number: 'T000000', cost: 950000, release_price: 1000000 }],
      has_value: [], not_found: [], bad_lines: [],
    },
  });
  await withPage(costRoute(1, (method, path, sent) => (path === '/cost-wait/paste' ? answer(sent.apply) : null)), async page => {
    await renderCost(page.root, CTX);
    page.type(page.root.querySelector('textarea'), 'T000000\t950000');
    await page.click(page.button('미리 보기'));
    await page.settle();
    await page.click(page.root.querySelector('div.paste-result').querySelectorAll('button').pop());
    await page.settle();
    assert.equal(page.dialog(), null, '출고가 가까운 값은 묻지 않아요');
    assert.deepEqual(page.sends().map(c => c.body.apply), [false, true]);
  });
});

// ── 붙여넣기 [넣기] 뒤에 남는 것 (최종 점검 PCSTOCK-6) ─────────────────────────

/** 모델이 다른 두 무리와, 번호 하나를 찾고 하나는 못 찾은 붙여넣기. apply(보통 답)는 넣기 요청의 답이에요. */
function pasteRoute(apply = ok => ok) {
  let done = false;
  const other = { ...MODEL_A, model_id: 8, model_name_id: 4, model_name: 'SM-T002N', pet_name: '가상폰 B' };
  const paste = applied => ({
    status: 200,
    data: {
      applied, matched: [{ unit_id: 100, number: 'T000000', cost: 950000, release_price: 1000000 }],
      has_value: [], not_found: ['T000009'], bad_lines: [],
    },
  });
  return costRoute(2, (method, path, sent) => {
    if (method === 'GET' && path === '/cost-wait') {
      const [g] = costWait(2).groups;
      const units = done ? g.units.slice(1) : g.units; // 넣은 폰은 원가 대기에서 빠져요.
      const b = { ...g, batch_id: 'b-2', model: other, units: [{ unit_id: 200, brand: 'samsung', number: 'T000020', carrier: 'KT' }] };
      return { status: 200, data: { total: units.length + 1, groups: [{ ...g, units }, b] } };
    }
    if (path !== '/cost-wait/paste') return null;
    if (!sent.apply) return paste(false);
    const answer = apply(paste(true));
    done = answer.status === 200;
    return answer;
  });
}

/** 화면을 띄우고(ctx가 null이면 이미 띄운 화면에서) 둘째 무리에 870000을 치다 두고, 두 줄을 붙여 넣어 미리 본 뒤 [넣기]를 눌러요. */
async function pasteAndPut(page, ctx = CTX) {
  if (ctx) await renderCost(page.root, ctx);
  page.type(page.root.querySelectorAll('input.money')[1], '870000');
  page.type(page.root.querySelector('textarea'), 'T000000\t950000\nT000009\t950000');
  await page.click(page.button('미리 보기'));
  await page.settle();
  const put = page.root.querySelector('div.paste-result').querySelectorAll('button').pop();
  assert.equal(put.textContent, '넣기');
  await page.click(put);
  await page.settle();
  return put;
}

test('cost_paste_keeps_leftovers_and_typed_values_after_apply', async () => {
  let titles = 0;
  let cut = false;
  const route = pasteRoute();
  await withPage((method, path, sent) => {
    if (cut) throw new Error('끊김');
    return route(method, path, sent);
  }, async page => {
    await pasteAndPut(page, { ...CTX, refreshTitle() { titles += 1; } });
    assert.deepEqual(page.toasts(), ['1대에 넣었어요']);
    assert.equal(page.root.querySelector('h2').textContent, '원가 대기 2대', '새 목록으로 다시 그려요');
    const result = page.root.querySelector('div.paste-result');
    assert.ok(result.textContent.includes('T000009') && result.textContent.includes('못 찾음'), `못 찾은 번호가 사라졌어요(${result.textContent})`);
    assert.ok(result.textContent.startsWith('넣음 1 · 이미 있음 0 · 못 찾음 1 · 못 읽음 0'), result.textContent);
    assert.equal(result.querySelectorAll('button').length, 0, '넣은 뒤에 [넣기]가 또 있어요');
    assert.equal(page.root.querySelector('textarea').value, '', '넣은 글이 칸에 남아 있어요');
    assert.deepEqual(page.root.querySelectorAll('input.money').map(x => x.value), ['', '870000'], '다른 무리에 치던 입고가가 사라졌어요');
    assert.equal(titles, 1, '메뉴의 원가 대기 수를 다시 세지 않았어요');

    // 마저 넣을 것을 치는 동안에도 남아요(그 번호를 보며 쳐요). 다시 미리 보면 그 답이나 오류이고, 그것은 글을 고치면 지워요.
    const text = page.root.querySelector('textarea');
    page.type(text, '0');
    assert.ok(result.textContent.includes('T000009'), '붙여넣기 칸에 한 글자 치자 못 찾은 번호가 사라졌어요');
    for (cut of [true, false]) {
      await page.click(page.button('미리 보기'));
      await page.settle();
      assert.deepEqual([result.querySelectorAll('p.error').length, result.textContent.startsWith('맞음 1 · ')], cut ? [1, false] : [0, true]);
      page.type(text, '00');
      assert.equal(result.textContent, '', '글을 고쳤는데 옛 미리 보기나 오류가 남아 있어요');
    }
  });
});

test('cost_paste_typing_goes_on_in_the_redrawn_box', async () => {
  // [넣기] 답을 기다리는 사이 다른 무리 칸에 치기 시작했어요: 다시 그린 뒤에도 그 칸에 커서와 다 친 값이 있어요.
  let box = null;
  await withPage(pasteRoute(ok => {
    box.focus();
    box.value = '8712';
    return ok;
  }), async page => {
    await renderCost(page.root, CTX);
    box = page.root.querySelectorAll('input.money')[1];
    await pasteAndPut(page, null);
    const now = page.root.querySelectorAll('input.money')[1];
    assert.notEqual(now, box, '새 목록으로 다시 그려요');
    assert.equal(now.value, '8712');
    assert.equal(document.activeElement, now, '치던 칸에서 커서가 빠졌어요');
  });
});

test('cost_paste_apply_failure_keeps_everything', async () => {
  await withPage(pasteRoute(() => ({ status: 500, data: null })), async page => {
    const put = await pasteAndPut(page);
    assert.equal(page.toasts().length, 1, '못 넣은 까닭을 알려야 해요');
    assert.equal(page.root.querySelector('textarea').value, 'T000000\t950000\nT000009\t950000', '붙여 넣은 글이 사라졌어요');
    assert.ok(page.root.querySelector('div.paste-result').textContent.includes('T000009'), '미리 보기가 사라졌어요');
    assert.equal(put.disabled, false, '다시 누를 수 없어요');
    assert.deepEqual(page.root.querySelectorAll('input.money').map(x => x.value), ['', '870000']);
    assert.equal(page.calls.filter(c => c.method === 'GET').length, 1, '못 넣었는데 화면을 다시 그렸어요');
  });
});

test('cost_leaving_asks_while_typed_values_are_not_in', async () => {
  // SEAMPC-9: 여러 무리에 입고가를 적어 두거나 엑셀 글을 붙여 두고 메뉴를 잘못 누르면 묻지 않고 다 사라졌어요. 안 넣은 칸 수와 붙인 글을 화면
  // 틀에 맡겨서 떠나기 전에 물어요. 빈 칸이나 이미 넣은 것은 세지 않아요.
  for (const cut of [false, true]) {
    let left = () => null;
    let gets = 0;
    const route = pasteRoute();
    await withPage((method, path, sent) => {
      if (method === 'GET' && (gets += 1) > 1 && cut) throw new Error('끊김');
      return route(method, path, sent);
    }, async page => {
      await renderCost(page.root, { ...CTX, setLeave: fn => { left = fn; } });
      assert.equal(left(), 0, '아무것도 안 적었는데 물어요');
      page.type(page.root.querySelectorAll('input.money')[0], '  ');
      page.type(page.root.querySelector('textarea'), ' \n');
      assert.equal(left(), 0, '빈칸뿐인데 물어요');
      page.type(page.root.querySelectorAll('input.money')[0], '950000');
      assert.equal(left(), 1);
      page.type(page.root.querySelectorAll('input.money')[1], '870000');
      page.type(page.root.querySelector('textarea'), 'T000000\t950000');
      assert.equal(left(), 3);
      page.type(page.root.querySelectorAll('input.money')[0], '');
      await pasteAndPut(page, null);
      assert.equal(left(), 1, cut ? '넣은 글이 칸에 남았다고 또 물어요' : '넣은 뒤 남은 것은 둘째 무리의 값뿐이에요');
      page.type(page.root.querySelector('textarea'), 'T000009\t950000');
      assert.equal(left(), 2);
      await page.click(page.button('넣기', page.root.querySelectorAll('section.cost-group')[1]));
      await page.settle();
      assert.equal(left(), 1, '넣은 무리를 아직 세고 있어요');
    });
  }
});

test('cost_leaving_asks_for_pasted_text_changed_while_it_goes_in', async () => {
  // SEAMPC-9: [넣기]의 답을 기다리는 사이 붙인 글을 고치고 새 목록을 못 받으면 고친 글이 칸에 남아요. 넣은 글은 누른 때의 글이라, 고친 글은 물어요.
  const late = heldAnswer();
  const paste = applied => ({ status: 200, data: { applied, matched: [{ unit_id: 100, number: 'T000000', cost: 950000, release_price: 1000000 }], has_value: [], not_found: [], bad_lines: [] } });
  let gets = 0;
  let left = () => null;
  await withPage(costRoute(1, (method, path, sent) => {
    if (method === 'GET' && (gets += 1) > 1) throw new Error('끊김');
    if (path !== '/cost-wait/paste') return null;
    return sent.apply ? late.wait : paste(false);
  }), async page => {
    await renderCost(page.root, { ...CTX, setLeave: fn => { left = fn; } });
    const text = page.root.querySelector('textarea');
    page.type(text, 'T000000\t950000');
    await page.click(page.button('미리 보기'));
    page.click(page.button('넣기', page.root.querySelector('div.paste-result')));
    await page.settle();
    page.type(text, 'T000000\t950000\nT000009\t950000');
    late.give(paste(true));
    await page.settle();
    assert.equal(text.value, 'T000000\t950000\nT000009\t950000');
    assert.equal(left(), 1, '넣는 사이 고친 글인데 떠날 때 묻지 않아요');
    page.type(text, 'T000000\t950000');
    assert.equal(left(), 0, '넣은 글이 칸에 남았다고 또 물어요');
  });
});

test('cost_paste_keeps_what_was_added_while_it_went_in', async () => {
  // [넣기]의 답이나 새 목록을 기다리는 사이 이어 붙이거나 고친 글이, 새로 그린 빈 칸으로 바뀌어 말없이 없어졌어요. 넣은 줄까지 그대로 옮겨서
  // 다시 미리 봐요(머리줄이 있어야 어느 칸이 입고가인지 알고, 이미 넣은 줄은 '이미 있음'이에요).
  const late = heldAnswer();
  const paste = applied => ({ status: 200, data: { applied, matched: [{ unit_id: 100, number: 'T000000', cost: 950000, release_price: 1000000 }], has_value: [], not_found: ['T000008'], bad_lines: [] } });
  let left = () => null;
  await withPage(costRoute(1, (method, path, sent) => {
    if (path !== '/cost-wait/paste') return null;
    return sent.apply ? late.wait : paste(false);
  }), async page => {
    await renderCost(page.root, { ...CTX, setLeave: fn => { left = fn; } });
    const text = page.root.querySelector('textarea');
    const result = () => page.root.querySelector('div.paste-result');
    page.type(text, 'T000000\t950000\nT000008\t950000');
    await page.click(page.button('미리 보기'));
    page.click(page.button('넣기', result()));
    await page.settle();
    const more = `${text.value}\nT000009\t950000`;
    page.type(text, more);
    text.focus();
    late.give(paste(true));
    await page.settle();
    const now = page.root.querySelector('textarea');
    assert.notEqual(now, text, '새 목록으로 다시 그리지 않았어요');
    assert.equal(now.value, more, '답을 기다리는 사이 더 붙인 글이 말없이 지워졌어요');
    assert.equal(document.activeElement, now, '치던 칸에서 커서가 빠졌어요');
    assert.deepEqual(costPaste(page).at(-1), { text: more, apply: false }, '남은 글을 다시 미리 보지 않아요');
    assert.ok(page.button('넣기', result()), '더 붙인 글을 넣을 단추가 없어요');
    assert.equal(left(), 1, '안 넣은 글이 있는데 떠날 때 묻지 않아요');
  });
});

test('cost_paste_keeps_leftovers_when_new_list_fails', async () => {
  // 넣기는 됐는데 새 목록을 못 받으면 옛 목록 아래에 넣은 답이 남아요(빈 화면이 되지 않아요).
  const route = pasteRoute();
  let gets = 0;
  await withPage((method, path, sent) => {
    if (method === 'GET' && (gets += 1) > 1) throw new Error('끊김');
    return route(method, path, sent);
  }, async page => {
    await pasteAndPut(page);
    const result = page.root.querySelector('div.paste-result');
    assert.ok(result.textContent.startsWith('넣음 1 · 이미 있음 0 · 못 찾음 1'), result.textContent);
    assert.equal(result.querySelectorAll('button').length, 0);
    assert.deepEqual(page.root.querySelectorAll('input.money').map(x => x.value), ['', '870000']);
    assert.equal(page.toasts().length, 2, '넣었다는 알림과 새 목록을 못 받았다는 알림이 있어야 해요');
    page.type(page.root.querySelector('textarea'), '0');
    assert.ok(result.textContent.includes('T000009'), '붙여넣기 칸에 한 글자 치자 못 찾은 번호가 사라졌어요');
  });
});

// ── 시트의 줄을 통째로 붙인 원가 (설계 2026-12-23 4-3) ────────────────────────

const COST_SHEET = '모델\t일련번호\t출고가\t입고가\n가상폰 A\tT000000\t1000000\t95만\n가상폰 A\tT000009\t1000000\t950,000\n합계\t\t2000000\t1900000\n합계\t\t1\t1';
const costPaste = page => page.sends().filter(c => c.path === '/cost-wait/paste').map(c => c.body);

test('cost_paste_reads_whole_rows_and_sends_only_number_and_cost', async () => {
  await withPage(pasteRoute(), async page => {
    await renderCost(page.root, CTX);
    page.type(page.root.querySelector('textarea'), COST_SHEET);
    await page.click(page.button('미리 보기'));
    await page.settle();
    const sent = '\nT000000\t950000\nT000009\t950000\n\n';
    assert.deepEqual(costPaste(page), [{ text: sent, apply: false }]);
    const result = page.root.querySelector('div.paste-result');
    assert.equal(result.querySelector('p').textContent, '맞음 1 · 이미 있음 0 · 못 찾음 1 · 못 읽음 2');
    assert.deepEqual(result.querySelectorAll('li').map(li => li.textContent), ['4~5번째 줄: 번호가 없어요']);
    // 붙인 글은 칸에 그대로 두고, [넣기]는 미리 본 것만 보내요. 못 넣은 줄은 넣은 뒤에도 남아요.
    assert.equal(page.root.querySelector('textarea').value, COST_SHEET);
    await page.click(result.querySelectorAll('button').pop());
    await page.settle();
    assert.deepEqual(costPaste(page)[1], { text: sent, apply: true });
    assert.deepEqual(page.root.querySelectorAll('li').map(li => li.textContent), ['4~5번째 줄: 번호가 없어요']);
  });
});

test('cost_paste_refuses_money_that_may_not_be_the_cost', async () => {
  const none = { applied: false, matched: [], has_value: [], not_found: [], bad_lines: [] };
  await withPage(costRoute(1, (method, path) => (path === '/cost-wait/paste' ? { status: 200, data: none } : null)), async page => {
    await renderCost(page.root, CTX);
    page.type(page.root.querySelector('textarea'), '일련번호\t출고가\nT000000\t1000000');
    await page.click(page.button('미리 보기'));
    await page.settle();
    assert.deepEqual(costPaste(page), [{ text: '\n', apply: false }]);
    const result = page.root.querySelector('div.paste-result');
    assert.deepEqual(result.querySelectorAll('li').map(li => li.textContent),
      ["2번째 줄: 머리줄에 입고가가 없어서 넣지 않았어요(출고가). 입고가가 맞으면 머리줄을 '입고가'로 고쳐 붙여 주세요"]);
    assert.equal(result.querySelectorAll('button').length, 0, '넣을 것이 없는데 [넣기]가 있어요');
  });
});

test('cost_paste_says_other_money_in_yellow_and_keeps_it_after_apply', async () => {
  const said = '비고에 다른 금액이 있어요(특가 93만). 넣은 입고가가 맞는지 봐 주세요';
  const paste = applied => ({ status: 200, data: { applied, matched: [{ unit_id: 100, number: 'T000000', cost: 950000, release_price: 1000000 }], has_value: [], not_found: [], bad_lines: [] } });
  await withPage(costRoute(1, (method, path, sent) => (path === '/cost-wait/paste' ? paste(sent.apply) : null)), async page => {
    const yellow = () => page.root.querySelector('div.paste-result').querySelectorAll('span.it-yellow').map(x => x.textContent);
    await renderCost(page.root, CTX);
    page.type(page.root.querySelector('textarea'), '일련번호\t입고가\t비고\nT000000\t950000\t특가 93만');
    await page.click(page.button('미리 보기'));
    await page.settle();
    assert.deepEqual(yellow(), [said]);
    await page.click(page.button('넣기', page.root.querySelector('div.paste-result')));
    await page.settle();
    assert.deepEqual([page.toasts(), yellow()], [['1대에 넣었어요'], [said]], '넣고 나니 봐 달라는 말이 사라졌어요');
  });
});

test('cost_paste_previews_as_soon_as_it_is_pasted', async () => {
  await withPage(pasteRoute(), async page => {
    await renderCost(page.root, CTX);
    const box = page.root.querySelector('textarea');
    box.value = 'T000000\t950000';
    box.dispatchEvent({ type: 'input', bubbles: true, inputType: 'insertFromPaste' });
    await page.settle();
    assert.deepEqual(costPaste(page), [{ text: 'T000000\t950000', apply: false }], '붙이기만 했는데 넣었거나, 미리 보기가 안 나왔어요');
    assert.ok(page.button('넣기', page.root.querySelector('div.paste-result')));
  });
});

// 엑셀이 앞의 0을 지운 갤럭시 번호: 적힌 그대로 없으면 0을 채운 번호로 한 번 더 찾아봐요. 넣기 전에 사람이 봐요.
test('cost_paste_looks_again_with_the_lost_zeros', async () => {
  const answer = text => {
    const lines = text.split('\n').filter(Boolean).map(l => l.split('\t'));
    const has = ([number]) => number === '0012345';
    return {
      status: 200,
      data: {
        applied: false, has_value: [], bad_lines: [], not_found: lines.filter(l => !has(l)).map(([n]) => n),
        matched: lines.filter(has).map(([number, cost]) => ({ unit_id: 100, number, cost: Number(cost), release_price: null })),
      },
    };
  };
  await withPage(costRoute(1, (method, path, sent) => (path === '/cost-wait/paste' ? answer(sent.text) : null)), async page => {
    await renderCost(page.root, CTX);
    page.type(page.root.querySelector('textarea'), '12345\t950000\n101\t950000\n7777\t950000');
    await page.click(page.button('미리 보기'));
    await page.settle();
    assert.deepEqual(costPaste(page).map(b => b.text), ['12345\t950000\n101\t950000\n7777\t950000', '0012345\t950000\n101\t950000\n0007777\t950000']);
    const rows = page.root.querySelector('div.paste-result').querySelectorAll('tr').map(tr => tr.textContent).slice(1);
    assert.deepEqual(rows, ['0012345950,000원맞음 · 앞의 0을 채워 찾았어요', '101못 찾음 · 앞의 0이 빠졌을 수 있어요', '0007777못 찾음']);
    await page.click(page.button('넣기', page.root.querySelector('div.paste-result')));
    await page.settle();
    assert.deepEqual(costPaste(page).at(-1), { text: '0012345\t950000\n101\t950000\n0007777\t950000', apply: true });
  });
});

// ── 엑셀에서 앞의 0이 빠진 번호 (최종 점검 PCSTOCK-7) ─────────────────────────

test('short_number_not_found_hints_at_lost_zero', async () => {
  const paste = { applied: false, matched: [], has_value: [], not_found: ['101', '1000999'], bad_lines: [] };
  await withPage(costRoute(1, (method, path) => (path === '/cost-wait/paste' ? { status: 200, data: paste } : null)), async page => {
    await renderCost(page.root, CTX);
    page.type(page.root.querySelector('textarea'), '101\t300000\n1000999\t300000');
    await page.click(page.button('미리 보기'));
    await page.settle();
    const why = page.root.querySelector('div.paste-result').querySelectorAll('tr').map(tr => tr.textContent).slice(1);
    assert.deepEqual(why, ['101못 찾음 · 앞의 0이 빠졌을 수 있어요', '1000999못 찾음']);
  });

  const { renderLookup } = await import('../view-lookup.js');
  const route = (method, path, sent) => ({ status: 200, data: { results: sent.numbers.map(query => ({ query, units: [] })) } });
  await withPage(route, async page => {
    await renderLookup(page.root, { sub: '101,1000999,T101', go() {} });
    assert.deepEqual(page.root.querySelectorAll('p.empty').map(p => p.textContent),
      ['찾지 못했어요. 갤럭시 번호는 7자리예요. 엑셀에서 앞의 0이 빠졌는지 봐요', '찾지 못했어요', '찾지 못했어요']);
  });
});

// ── [번호 찾기]는 500개씩 나눠 보내요 (최종 점검 TEXT-3) ──────────────────────

test('lookup_sends_500_at_a_time_and_joins', async () => {
  const { renderLookup } = await import('../view-lookup.js');
  const numbers = Array.from({ length: 501 }, (_, i) => String(1000000 + i));
  const route = (method, path, sent) => ({ status: 200, data: { results: sent.numbers.map(query => ({ query, units: [] })) } });
  await withPage(route, async page => {
    await renderLookup(page.root, { sub: numbers.join(','), go() {} });
    assert.deepEqual(page.sends().map(c => [c.path, c.body.numbers.length]), [['/lookup', 500], ['/lookup', 1]]);
    assert.deepEqual(page.root.querySelectorAll('h3').map(n => n.textContent), numbers);
  });
  // 너무 긴 줄이 하나 섞이면 몇 번째인지 말해요. 500개 뒤에 있어도 온 목록의 차례예요.
  await withPage(route, async page => {
    await renderLookup(page.root, { sub: [...numbers, 'A'.repeat(41)].join(','), go() {} });
    assert.equal(page.root.querySelector('p.error').textContent, '502번째 번호가 너무 길어요. 40자까지예요');
    assert.equal(page.root.querySelectorAll('h3').length, 0);
    page.type(page.root.querySelector('#lookup-text'), 'A'.repeat(40));
    await page.click(page.button('찾기'));
    assert.deepEqual(page.root.querySelectorAll('h3').map(n => n.textContent), ['A'.repeat(40)]);
  });
  // 뒤쪽 500개를 찾다가 끊기면 반만 보여 주지 않고 까닭을 말해요.
  await withPage((method, path, sent) => (sent.numbers.length === 500 ? route(method, path, sent) : BUSY), async page => {
    await renderLookup(page.root, { sub: numbers.join(','), go() {} });
    assert.equal(page.root.querySelector('p.error').textContent, BUSY.data.error.message);
    assert.equal(page.root.querySelectorAll('h3').length, 0);
  });
});

// ── [설정]의 [승인]은 화면에 보인 사람에게만 (최종 점검 ROLE-2) ─────────────────

test('approve_sends_the_person_on_the_screen', async () => {
  // 묻는 동안 다른 사람이 그 폰으로 로그인하면 서버가 이름을 견줘 거절해요. 그러면 까닭을 보이고 목록을 다시 읽어요.
  const { renderSettings } = await import('../view-settings.js');
  const device = {
    device_id: 9, kind: 'app', person: '가상직원1', state: 'pending', shared: false, model: null, first_seen_at: 0,
    last_seen_at: 0, approved_by: null, replaces: null, as: null, requested_at: 0, app_version: null,
  };
  const why = '그 사이 다른 사람이 이 폰으로 승인을 요청했어요. 목록을 다시 보고 눌러 주세요';
  const route = (method, path) => {
    if (path.endsWith('/approve')) return { status: 409, data: { error: { code: 'bad_state', message: why } } };
    if (path === '/devices') return { status: 200, data: { devices: [device] } };
    return method === 'GET' ? BUSY : { status: 200, data: {} };
  };
  await withPage(route, async page => {
    await renderSettings(page.root, { ...CTX, session: { public_url: null } });
    const box = () => page.root.querySelector('section.wait-box');
    const reads = page.calls.length;
    await page.click(page.button('승인', box()));
    await page.settle();
    assert.deepEqual(page.sends(), [{ method: 'POST', path: '/devices/9/approve', body: { person: '가상직원1' } }]);
    assert.deepEqual(page.toasts(), [why]);
    assert.ok(page.calls.slice(reads).some(c => c.path === '/devices'), '목록을 다시 읽지 않았어요');
  });
});

// ── 묶음 보기 폰클 줄 (점검 MFLOWSTOCK-7) ───────────────────────────────────

/** 확인한 빈 묶음 보기(표시 flags). */
function confirmedBatch(flags) {
  return {
    batch_id: 'b-1', state: 'confirmed', place: { place_id: 1, name: '가상매장' }, registered_by: '가상 직원',
    registered_at: 0, in_date: '2026-12-01', declared_count: 0, unit_count: 0, count_reason: null,
    supplier: null, supplier_name: null, receive_method: 'parcel', tracking_no: null, payment: null, payment_own: false,
    note: null, marks: {}, flags, units: [], events: [], confirm_blockers: ['not_pending'], last_costs: [],
    pk_done_at: null, pk_done_by: null, mine: false,
  };
}

function batchRoute(flags) {
  return method => {
    if (method !== 'GET') throw new Error('보내는 요청이 없어야 해요');
    return { status: 200, data: { ...confirmedBatch(flags), suppliers: [], batches: [], receive_methods: ['parcel'] } };
  };
}

/** 이름을 바꿀 폰 한 대(확인 대기). auto는 저절로 들어간 입고가(없으면 null). */
function unitToName(model, auto) {
  return {
    unit_id: 1, brand: 'samsung', number: 'T0000001', state: 'pending', confirmed: false, place_id: 1, photos: [],
    app_model: null, model, model_source: 'new', carrier: 'SKT', defect: false, cost: auto, cost_auto: auto !== null,
    note: null, read: 'scan', original_number: null, removed_reason: null,
  };
}

/**
 * [이름 바꾸기] → 새로 만들기(출고가 price 원)로 붙인 뒤 화면에 남은 알림 글들. was는 바꾸기 전 모델의 출고가, now는 붙은 모델에 이미
 * 있는 출고가(없으면 null), auto는 그 폰에 저절로 들어간 입고가, busy면 출고가 저장이 503, stuck이면 붙인 뒤 묶음을 다시 읽는 것이
 * 503이에요. 출고가를 고친 모델명 주소는 patched에 담아요.
 */
async function toastsAfterNaming({ price, was = 290000, now, auto, busy = false, stuck = false, patched = [] }) {
  const { renderBatch } = await import('../view-batch.js');
  const ctx = { batchId: 'b-1', session: { role: 'office' }, go() {}, refreshTitle() {} };
  let model = { ...MODEL_A, release_price: was };
  let bound = false;
  const route = (method, path, sent) => {
    if (method === 'PATCH') patched.push(path);
    if (method === 'GET' && path === '/batches/b-1') {
      if (stuck && bound) return BUSY;
      return { status: 200, data: { ...confirmedBatch([]), state: 'pending', confirm_blockers: [], units: [unitToName(model, auto)] } };
    }
    if (method === 'GET' && path === '/batches?state=pending') return { status: 200, data: { batches: [] } };
    if (method === 'GET' && path === '/lists') return { status: 200, data: { receive_methods: ['parcel'], carriers: ['SKT', 'KT'] } };
    if (method === 'GET' && path === '/suppliers') return { status: 200, data: { suppliers: [] } };
    if (method === 'GET' && path.startsWith('/models')) return { status: 200, data: { model_names: [] } };
    if (method === 'POST' && path === '/units/1/model') {
      bound = true;
      model = { ...MODEL_A, model_id: 8, model_name_id: 4, model_name: 'SM-T002N', pet_name: '가상폰 B', release_price: now };
      return { status: 200, data: { applied_unit_ids: [1] } };
    }
    if (method === 'PATCH') {
      if (busy) return BUSY;
      model = { ...model, ...sent };
      return { status: 200, data: model };
    }
    throw new Error(`모르는 요청이에요: ${method} ${path}`);
  };
  let left = null;
  await withPage(route, async page => {
    await renderBatch(page.root, ctx);
    await page.click(page.button('이름 바꾸기'));
    const dlg = page.dialog();
    dlg.querySelector('#naming-new-name').value = 'SM-T002N';
    dlg.querySelector('#naming-new-colour').value = '블랙';
    dlg.querySelector('#naming-new-price').value = String(price);
    await page.click(page.button('만들고 붙이기', dlg));
    await page.settle();
    // 이어 뜬 알림은 앞 알림을 지우지 않고 쌓여요: 이름을 붙였다는 글이 먼저 있고, 그 뒤에 더 할 말이 와요.
    const [first, ...rest] = page.toasts();
    assert.equal(first, '1대에 이름을 붙였어요');
    left = rest;
  });
  return left;
}

test('naming_says_price_and_auto_cost_in_one_toast', async () => {
  // 설치 전 점검 SRVSLIP-X2: 이름을 붙인 뒤 할 말이 둘이면 한 알림에 모아요(4초 안에 알림이 여럿 뜨면 다 읽기 어려워요).
  const stale = '입고가 290,000원은 바꾸기 전 모델 출고가로 저절로 들어간 값이에요. 맞는지 봐 주세요';
  // 붙은 모델에 이미 다른 출고가가 있어요.
  assert.deepEqual(await toastsAfterNaming({ price: 500000, now: 319000, auto: 290000 }),
    [`이 모델은 출고가가 이미 319,000원이에요. 모델 표에서 고쳐 주세요 · ${stale}`]);
  // 출고가를 못 넣었어요(서버가 바쁨): 무엇을 못 넣었는지 말해요. '잠깐 뒤 다시'만 보이면 이름을 못 붙인 줄 알아요.
  assert.deepEqual(await toastsAfterNaming({ price: 500000, now: null, auto: 290000, busy: true }),
    [`출고가 500,000원을 못 넣었어요: 잠깐 뒤 다시 해 주세요 · ${stale}`]);
  assert.deepEqual(await toastsAfterNaming({ price: 500000, now: null, auto: null, busy: true }),
    ['출고가 500,000원을 못 넣었어요: 잠깐 뒤 다시 해 주세요']);
  // 출고가를 넣었고 저절로 들어간 입고가와 달라요.
  assert.deepEqual(await toastsAfterNaming({ price: 500000, now: null, auto: 290000 }), [`출고가 500,000원을 넣었어요 · ${stale}`]);
  // 할 말이 하나뿐이면 지금까지와 같은 글이에요.
  assert.deepEqual(await toastsAfterNaming({ price: 500000, now: null, auto: null }), ['출고가 500,000원을 넣었어요']);
  assert.deepEqual(await toastsAfterNaming({ price: 319000, now: 319000, auto: 290000 }), [stale]);
  // 할 말이 없으면 이름을 붙였다는 글뿐이에요.
  assert.deepEqual(await toastsAfterNaming({ price: 319000, now: 319000, auto: null }), []);
  // 새로 적은 출고가는 새로 붙은 모델(4번)에 넣어요.
  const patched = [];
  await toastsAfterNaming({ price: 500000, now: null, auto: null, patched });
  assert.deepEqual(patched, ['/model-names/4']);
});

test('renaming_many_counts_every_automatic_cost', async () => {
  // 같은 글의 네 대를 한 번에 바꾸면 모두 새 모델인데, 누른 폰의 입고가만 봐서 나머지가 앞 모델 출고가로 남아도 아무 말이 없었어요.
  const { renderBatch } = await import('../view-batch.js');
  const said = async autos => {
    const model = { 1: MODEL_A, 2: MODEL_A, 3: MODEL_A, 4: MODEL_A, 5: MODEL_B };
    const units = () => Object.keys(model).map(Number).map(id => pendingUnit(id, model[id], {
      state: 'stock', confirmed: true, name_text: id < 5 ? '가상폰 블랙' : null, cost: 290000, cost_auto: autos.includes(id),
    }));
    const route = liveBatch(() => ({ ...confirmedBatch([]), units: units() }), (method, path, sent) => {
      assert.deepEqual([method, path], ['POST', '/units/1/model']);
      const ids = sent.same ? [1, 2, 3, 4] : [1];
      for (const id of ids) model[id] = MODEL_B;
      return { status: 200, data: { model_id: 8, applied_unit_ids: ids, same_text_unit_ids: sent.same ? [] : [2, 3, 4], same_text_model_id: sent.same ? null : 7 } };
    });
    let left = null;
    await withPage((method, path, sent) => {
      if (method === 'GET' && path === '/units/1/model') {
        const hit = { model_id: 8, model_name: 'SM-T002N', pet_name: '가상폰 B', colour: '블랙', capacity: null };
        return { status: 200, data: { candidates: [hit], suggest: null, pet_name: null, warn: null } };
      }
      if (method === 'GET' && path.startsWith('/models?')) return { status: 200, data: { model_names: [] } };
      return route(method, path, sent);
    }, async page => {
      await renderBatch(page.root, BATCH_CTX);
      await page.click(page.root.querySelector('tr[data-unit="1"]').querySelectorAll('button').find(b => b.textContent === '이름 바꾸기'));
      const dlg = page.dialog();
      await page.settle();
      page.click(page.button('블랙', dlg));
      await page.settle();
      const ask = page.body.children.filter(el => el.tag === 'dialog' && el !== dlg).pop();
      assert.equal(ask.children[0].textContent, '같은 글의 폰 3대도 지금 같은 모델이에요. 4대를 모두 바꿀까요?');
      page.click(page.button('예', ask));
      await page.settle();
      assert.equal(page.sends().length, 2, '입고가는 저절로 바꾸지 않아요');
      const [first, ...rest] = page.toasts();
      assert.equal(first, '4대에 이름을 붙였어요');
      left = rest;
    });
    return left;
  };
  const many = n => `${n}대의 입고가는 바꾸기 전 모델 출고가로 저절로 들어간 값이에요. 맞는지 봐 주세요`;
  // 누른 폰은 손으로 넣은 입고가예요. 이번에 바뀌지 않은 5번은 세지 않아요.
  assert.deepEqual(await said([2, 3, 4, 5]), [many(3)]);
  assert.deepEqual(await said([1, 2, 3, 4]), [many(4)]);
  // 한 대면 지금까지의 글 그대로예요.
  const one = '입고가 290,000원은 바꾸기 전 모델 출고가로 저절로 들어간 값이에요. 맞는지 봐 주세요';
  assert.deepEqual(await said([1]), [one]);
  assert.deepEqual(await said([3]), [one]);
  assert.deepEqual(await said([5]), []);
});

test('naming_reread_fail_leaves_old_model_price', async () => {
  // 이름을 붙인 뒤 묶음을 다시 읽지 못하면 화면에는 바꾸기 전 모델이 남아 있어요. 새 모델 출고가를 그 모델에 넣지 않고, 못 읽은 까닭이 남아요.
  const patched = [];
  assert.deepEqual(await toastsAfterNaming({ price: 500000, was: null, now: null, auto: null, stuck: true, patched }), ['잠깐 뒤 다시 해 주세요']);
  assert.deepEqual(patched, []);
  // 앞 모델에 출고가가 있으면 그 값을 새 모델 것처럼 말하지 않아요.
  assert.deepEqual(await toastsAfterNaming({ price: 500000, was: 319000, now: null, auto: null, stuck: true, patched }), ['잠깐 뒤 다시 해 주세요']);
  assert.deepEqual(patched, []);
});

test('test_batch_page_offers_no_pk_buttons', async () => {
  const { renderBatch } = await import('../view-batch.js');
  const ctx = { batchId: 'b-1', session: { role: 'office' }, go() {}, refreshTitle() {} };
  await withPage(batchRoute(['test']), async page => {
    await renderBatch(page.root, ctx);
    assert.equal(page.button('폰클에 넣었어요'), undefined, '시험 묶음에 [폰클에 넣었어요]가 있어요');
    assert.equal(page.button('대량입고 파일'), undefined);
    const note = page.root.querySelector('p.pk-row');
    assert.ok(note, '시험 묶음 알림 줄이 없어요');
    assert.equal(note.textContent, '시험 묶음은 폰클에 넣지 않아요');
  });
  // 진짜 묶음은 그대로예요.
  await withPage(batchRoute([]), async page => {
    await renderBatch(page.root, ctx);
    assert.ok(page.button('폰클에 넣었어요'));
    assert.ok(page.button('대량입고 파일'));
  });
});

test('test_batch_with_old_pk_mark_offers_clear_only', async () => {
  // 이번 판 전에 '폰클 넣음'이 찍힌 시험 묶음: 알림 줄 옆에 [표시 지우기]만 있어요(넣기 단추 · 파일은 없어요).
  const { renderBatch } = await import('../view-batch.js');
  const ctx = { batchId: 'b-1', session: { role: 'office' }, go() {}, refreshTitle() {} };
  const marked = { ...confirmedBatch(['test']), pk_done_at: Date.UTC(2026, 11, 17, 6), pk_done_by: '사무실 박시험' };
  const route = (method, path, sent) => {
    if (method === 'GET') return { status: 200, data: { ...marked, suppliers: [], batches: [], receive_methods: ['parcel'] } };
    if (method === 'POST' && path === '/batches/b-1/pk-done' && sent.done === false) {
      return { status: 200, data: { ...confirmedBatch(['test']) } };
    }
    throw new Error(`모르는 요청이에요: ${method} ${path}`);
  };
  await withPage(route, async page => {
    await renderBatch(page.root, ctx);
    const row = page.root.querySelector('.pk-row');
    assert.ok(row.textContent.startsWith('시험 묶음은 폰클에 넣지 않아요'), row.textContent);
    assert.ok(row.textContent.includes('폰클 넣음 · 사무실 박시험'), '찍혀 있는 표시를 보여 줘요');
    assert.equal(page.button('폰클에 넣었어요'), undefined);
    assert.equal(page.button('대량입고 파일'), undefined);
    const clearBtn = page.button('표시 지우기');
    assert.ok(clearBtn, '시험 묶음에 남은 표시를 지울 단추가 없어요');
    const done = page.click(clearBtn);
    await page.click(page.button('예', page.dialog()));
    await done;
    await page.settle();
    assert.deepEqual(page.sends(), [{ method: 'POST', path: '/batches/b-1/pk-done', body: { done: false } }]);
    assert.equal(page.root.querySelector('p.pk-row').textContent, '시험 묶음은 폰클에 넣지 않아요');
    assert.equal(page.button('표시 지우기'), undefined);
  });
});

test('batch_reconfirmed_after_pk_mark_says_so', async () => {
  // 폰클에 넣은 뒤 되돌리고 다시 확인한 묶음은 예전 표시가 그대로라, 이번 폰을 따로 넣으라고 알려요(최종 점검 SRVOFFICE-2).
  const { renderBatch } = await import('../view-batch.js');
  const ctx = { batchId: 'b-1', session: { role: 'office' }, go() {}, refreshTitle() {} };
  const marked = Date.UTC(2026, 11, 17, 6);
  const show = async (at, flags = []) => {
    const v = {
      ...confirmedBatch(flags), confirmed: { by: '사무실 박시험', at }, pk_done_at: marked, pk_done_by: '사무실 박시험',
      suppliers: [], batches: [], receive_methods: ['parcel'],
    };
    let seen = null;
    await withPage(() => ({ status: 200, data: v }), async page => {
      await renderBatch(page.root, ctx);
      const bar = page.root.querySelector('.batch-bar').querySelector('p.bar-done');
      seen = [page.root.querySelector('p.pk-again')?.textContent ?? null, bar.textContent, bar.classList.contains('notice')];
      assert.equal(page.root.querySelector('.pk-done').textContent, '폰클 넣음 · 사무실 박시험 · 12-17 15:00');
      assert.ok(page.button('표시 지우기'));
      assert.equal(Boolean(page.button('대량입고 파일')), !flags.length);
    });
    return seen;
  };
  const [line, ...bar] = await show(marked + 60_000);
  assert.match(line ?? '', /^폰클에 넣은 뒤에 다시 확인한 묶음이에요/);
  // 그 알림은 폰 표 아래라 화면 밖이에요. 늘 보이는 작업 줄에서도 눈에 띄게 알려요.
  assert.deepEqual(bar, ['폰클에 넣은 뒤에 다시 확인한 묶음이에요. 아래 폰클 줄을 봐 주세요', true]);
  const usual = [null, '이미 확인한 묶음이에요', false];
  assert.deepEqual(await show(marked - 60_000), usual, '보통 묶음에 다시 확인 알림이 있어요');
  assert.deepEqual(await show(marked + 60_000, ['test']), usual, '폰클에 넣지 않는 시험 묶음에 다시 확인 알림이 있어요');
});

test('confirmed_batch_bar_counts_every_arrived_phone', async () => {
  // 다 확인한 묶음의 작업 줄: 빨간 막힘 글 대신 흐린 한 줄, 요약은 이동중 폰까지 세서 [최근 확인]의 합계와 같아요(최종 점검 HANDOFFICE-11).
  const { renderBatch } = await import('../view-batch.js');
  const unit = (id, state, more = {}) => pendingUnit(id, MODEL_A, { state, cost: 319000, confirmed: true, ...more });
  const show = async (units, blockers) => {
    const v = {
      ...confirmedBatch([]), confirmed: { by: '사무실 박시험', at: 0 }, units, unit_count: units.length, confirm_blockers: blockers,
      suppliers: [], batches: [], receive_methods: ['parcel'],
    };
    let seen = null;
    await withPage(() => ({ status: 200, data: v }), async page => {
      await renderBatch(page.root, BATCH_CTX);
      const bar = page.root.querySelector('div.batch-bar');
      seen = {
        sum: bar.querySelector('p.bar-sum').textContent, red: bar.querySelectorAll('ul.blocked').map(ul => ul.textContent),
        done: bar.querySelectorAll('p.muted').map(p => p.textContent), confirm: page.button('확인').disabled,
      };
    });
    return seen;
  };

  const done = await show([unit(1, 'transit'), unit(2, 'stock'), unit(3, 'stock'), unit(4, 'rejected')], ['not_pending']);
  assert.ok(done.sum.includes('블랙 3대') && done.sum.includes('SKT 3대'), done.sum);
  assert.ok(done.sum.includes('빈 입고가 0 · 합계 957,000원'), done.sum);
  assert.deepEqual([done.red, done.done, done.confirm], [[], ['이미 확인한 묶음이에요'], true]);

  // 아직 확인할 폰이 있으면(되돌린 폰, 확인 전에 팔린 폰) 지금까지의 작업 줄 그대로예요.
  const back = await show([unit(1, 'transit'), unit(2, 'stock'), unit(3, 'pending', { cost: null, confirmed: false })], []);
  assert.ok(back.sum.includes('블랙 2대') && back.sum.includes('합계 319,000원'), back.sum);
  assert.deepEqual([back.red, back.done, back.confirm], [[], [], false]);
  const sold = await show([unit(1, 'stock'), unit(2, 'out', { confirmed: false, carrier: 'unknown' })], ['carrier_unknown']);
  assert.deepEqual([sold.red, sold.done], [["통신사 '모름'을 채워 주세요"], []]);
});

// ── 묶음을 다시 그릴 때 치던 칸 지키기 (최종 점검 HANDOFFICE-1 · PCSTOCK-1) ─────

const MODEL_B = { ...MODEL_A, model_id: 8, model_name_id: 4, model_name: 'SM-T002N', pet_name: '가상폰 B', release_price: 500000 };

/** 확인 전 폰 한 대(빈 입고가). */
function pendingUnit(unitId, model, more = {}) {
  return {
    unit_id: unitId, number: `T00000${unitId}`, brand: 'samsung', state: 'pending', place_id: 1, model, model_source: 'table',
    app_model: null, carrier: 'SKT', defect: false, cost: null, cost_auto: false, note: null, read: 'auto', original_number: null,
    photos: [], removed_reason: null, payment: null, ...more,
  };
}

/** 확인 대기 묶음 보기. */
function pendingBatch(units, more = {}) {
  return { ...confirmedBatch([]), state: 'pending', confirm_blockers: [], units, unit_count: units.length, ...more };
}

/** 묶음 화면의 요청: GET은 now()의 묶음, 나머지는 send가 답해요. */
function liveBatch(now, send) {
  return (method, path, sent) => {
    if (method !== 'GET') return send(method, path, sent);
    if (path === '/batches/b-1') return { status: 200, data: now() };
    return { status: 200, data: { suppliers: [], batches: [], receive_methods: ['parcel'], carriers: ['SKT'], places: [], payment_methods: [] } };
  };
}

const BATCH_CTX = { batchId: 'b-1', session: { role: 'office' }, go() {}, refreshTitle() {} };

/** 머리의 송장을 고쳐요(그 답으로 묶음을 통째로 다시 그려요). */
function editTracking(page) {
  const box = page.root.querySelector('#b-tracking');
  box.value = 'T-1';
  box.dispatchEvent({ type: 'change' });
}

test('batch_redraw_keeps_the_typing_box_with_its_model', async () => {
  // 치는 사이 무리 차례가 바뀌어도(이름을 붙이면 새 무리가 앞에 와요) 치던 칸은 제 모델 줄에 남고, [넣기]는 그 모델의 폰에만 넣어요.
  const { renderBatch } = await import('../view-batch.js');
  const first = pendingBatch([pendingUnit(1, MODEL_A), pendingUnit(2, MODEL_B)]);
  const flipped = pendingBatch([pendingUnit(2, MODEL_B), pendingUnit(1, MODEL_A)], { tracking_no: 'T-1' });
  const route = liveBatch(() => flipped, (method, path, sent) => {
    if (method === 'PATCH' && path === '/batches/b-1') return { status: 200, data: flipped };
    if (path === '/cost-wait/apply') return { status: 200, data: { updated: sent.unit_ids.length, skipped: [] } };
    throw new Error(`모르는 요청이에요: ${method} ${path}`);
  });
  let opened = false;
  await withPage((method, path, sent) => {
    if (method === 'GET' && path === '/batches/b-1' && !opened) {
      opened = true;
      return { status: 200, data: first };
    }
    return route(method, path, sent);
  }, async page => {
    await renderBatch(page.root, BATCH_CTX);
    const box = page.root.querySelector('#mc-0');
    assert.ok(box.parentNode.textContent.includes('가상폰 A'));
    editTracking(page);
    box.focus();
    page.type(box, '9500');
    await page.settle();
    assert.ok(page.root.contains(box), '치던 칸을 화면에서 뗐어요');
    assert.equal(globalThis.document.activeElement, box);
    assert.equal(box.value, '9500');
    assert.ok(box.parentNode.textContent.includes('가상폰 A'), '치던 칸이 다른 모델 줄로 갔어요');
    assert.equal(page.root.querySelector('#mc-1'), box, '칸의 차례 이름이 줄과 달라요');
    assert.equal(page.root.querySelectorAll('div.mc-row').length, 2);
    assert.equal(page.root.querySelectorAll('div.batch-head').length, 1);
    page.type(box, '950000');
    await page.click(page.button('넣기', box.parentNode));
    await page.settle();
    assert.deepEqual(page.sends().map(c => c.body), [{ tracking_no: 'T-1' }, { unit_ids: [1], cost: 950000, model_id: 7 }]);
    assert.equal(box.value, '', '넣은 뒤에도 적은 값이 남아 있어요');
  });
});

test('batch_late_answer_never_hides_a_cost_saved_meanwhile', async () => {
  // 묶음을 통째로 주는 답(다시 읽기 · 송장 저장)이 그 뒤에 넣은 입고가의 답보다 늦게 오면, 방금 저장한 입고가가 화면에서 사라졌어요(깃허브 화면
  // 시험 8-1b가 가끔 떨어진 까닭). 사라진 것처럼 보여서 또 적거나, 빈 채로 [확인]한 줄 알아요. 이제 한 번 더 읽어서 그려요.
  const { renderBatch } = await import('../view-batch.js');
  for (const [what, answer] of [['송장 저장의 답', now => now], ['다시 읽기', () => ({ ok: true })]]) {
    let cost = null;
    const now = () => pendingBatch([pendingUnit(1, MODEL_A, { cost }), pendingUnit(2, MODEL_B)], { tracking_no: 'T-1' });
    const late = heldAnswer();
    let reads = 0;
    const route = liveBatch(now, (method, path, sent) => {
      if (path === '/units/1') {
        cost = sent.cost;
        return { status: 200, data: pendingUnit(1, MODEL_A, { cost }) };
      }
      return what === '다시 읽기' ? { status: 200, data: answer() } : late.wait;
    });
    await withPage((method, path, sent) => {
      if (method === 'GET' && path === '/batches/b-1') {
        reads += 1;
        if (what === '다시 읽기' && reads === 2) return late.wait;
      }
      return route(method, path, sent);
    }, async page => {
      await renderBatch(page.root, BATCH_CTX);
      const old = now(); // 입고가를 넣기 전에 서버가 읽어 둔 묶음이에요.
      editTracking(page);
      await page.settle();
      const box = page.root.querySelector('#u1-cost');
      box.focus();
      page.type(box, '910000');
      box.dispatchEvent({ type: 'change' });
      await page.settle();
      page.root.querySelector('#u2-cost').focus();
      late.give({ status: 200, data: old });
      await page.settle();
      assert.equal(page.root.querySelector('#u1-cost').value, '910000', `${what}: 저장한 입고가 자리에 옛 값이 보여요`);
      // 이어서 고치면 서버의 값을 보고 보내요(옛 값을 보내면 서버가 '그사이 다른 사람이 바꿨어요'라고 해요).
      const again = page.root.querySelector('#u1-cost');
      again.focus();
      page.type(again, '920000');
      again.dispatchEvent({ type: 'change' });
      await page.settle();
      assert.deepEqual(page.sends().filter(c => c.path === '/units/1').map(c => c.body.was.cost), [null, 910000], what);
    });
  }
});

test('batch_redraw_refused_value_goes_back_but_new_typing_stays', async () => {
  // 맨 아랫줄에서 Enter로 보낸 값이 거절되면(커서는 그 칸에 있어요) 저장된 값으로 돌아가고, 그사이 새로 친 값이면 그대로예요.
  const { renderBatch } = await import('../view-batch.js');
  const now = () => pendingBatch([pendingUnit(1, MODEL_A, { cost: 900000 })]);
  const refuse = () => ({ status: 400, data: { error: { code: 'bad_request', message: '보낸 내용이 맞지 않아요' } } });
  await withPage(liveBatch(now, refuse), async page => {
    await renderBatch(page.root, BATCH_CTX);
    const box = page.root.querySelector('#u1-cost');
    box.focus();
    page.type(box, '910000');
    box.dispatchEvent({ type: 'change' });
    await page.settle();
    assert.ok(page.root.contains(box));
    assert.equal(box.value, '900000', '거절된 값이 그대로 보여요');
    assert.equal(box.picked, '900000', '이어서 치면 저장된 값 뒤에 붙어요');
    page.type(box, '920000');
    box.dispatchEvent({ type: 'change' });
    page.type(box, '80');
    await page.settle();
    assert.equal(box.value, '80', '거절 답이 오자 새로 치던 글이 사라졌어요');
    assert.equal(page.sends().length, 2, '치다 만 값을 보냈어요');
  });
});

/** 커서 자리에 이어 쳐요. 칸의 글이 모두 골라져 있으면 브라우저처럼 그 글을 지우고 쳐요. */
function typeOn(page, box, text) {
  page.type(box, (box.picked === box.value ? '' : box.value) + text);
  box.picked = undefined;
}

test('batch_redraw_keeps_text_that_differs_only_by_blanks', async () => {
  // 빈칸으로 끝난 글을 Enter로 보내면 서버는 앞뒤 빈칸을 떼고 저장해요. 답이 온 뒤 이어 친 글이 저장된 앞 글을 지우면 안 돼요.
  const { renderBatch } = await import('../view-batch.js');
  for (const [box, key] of [['b-note', 'note'], ['b-tracking', 'tracking_no']]) {
    let saved = {};
    const now = () => pendingBatch([pendingUnit(1, MODEL_A)], saved);
    const save = (method, path, sent) => {
      saved = sent;
      return { status: 200, data: now() };
    };
    await withPage(liveBatch(now, save), async page => {
      await renderBatch(page.root, BATCH_CTX);
      const el = page.root.querySelector(`#${box}`);
      el.focus();
      typeOn(page, el, 'A-1 ');
      el.dispatchEvent({ type: 'change' });
      await page.settle();
      typeOn(page, el, 'B-2');
      el.dispatchEvent({ type: 'change' });
      await page.settle();
      assert.deepEqual(page.sends().map(c => c.body), [{ [key]: 'A-1' }, { [key]: 'A-1 B-2' }], `${key}: 이어 친 글이 앞 글을 지웠어요`);
      assert.equal(el.value, 'A-1 B-2');
    });
  }
});

test('batch_cut_save_goes_back_to_the_saved_value_and_sends_again', async () => {
  // SEAMPC-1: 저장도 그 뒤 다시 읽기도 끊기면 친 값이 저장된 것처럼 남았어요. 같은 글을 다시 쳐도 브라우저는 바뀐 것이 없다고 보고 알리지
  // 않아서 안 보냈고, [확인]이 출고가를 입고가로 넣었어요. 이제 마지막으로 아는 서버 값으로 돌아가서, 다시 치면 보내요.
  const { renderBatch } = await import('../view-batch.js');
  const lists = {
    receive_methods: ['parcel', 'quick'], carriers: ['SKT', 'KT'], payment_methods: ['카드', '현금'],
    places: [{ place_id: 1, name: '가상매장' }],
  };
  const suppliers = [{ supplier_id: 5, name: '가상대리점', active: true, cost_rule: null, default_carrier: null }];
  let unit = {};
  let head = {};
  const now = () => pendingBatch([pendingUnit(1, MODEL_A, unit)], head);
  const live = liveBatch(now, (method, path, sent) => {
    if (path === '/units/1') unit = { ...unit, ...sent };
    else if (sent.supplier_id) head = { ...head, supplier: suppliers[0] };
    else head = { ...head, ...sent, ...('payment' in sent ? { payment_own: true } : {}) };
    return { status: 200, data: path === '/units/1' ? now().units[0] : now() };
  });
  let cut = false;
  await withPage((method, path, sent) => {
    if (cut) throw new TypeError('끊김');
    if (path === '/lists') return { status: 200, data: lists };
    if (path === '/suppliers') return { status: 200, data: { suppliers } };
    return live(method, path, sent);
  }, async page => {
    await renderBatch(page.root, BATCH_CTX);
    const box = id => page.root.querySelector(`#${id}`);
    const shown = id => (id === 'u1-defect' ? box(id).checked : box(id).value);
    const pick = async (id, value) => {
      if (id === 'u1-defect') box(id).checked = value;
      else box(id).value = value;
      box(id).dispatchEvent({ type: 'change' });
      await page.settle();
    };
    for (const [id, value, path, body] of [
      ['u1-cost', '250000', '/units/1', { cost: 250000, was: { cost: null, state: 'pending' } }],
      ['u1-carrier', 'KT', '/units/1', { carrier: 'KT' }],
      ['u1-defect', true, '/units/1', { defect: true }],
      ['u1-note', '모서리 눌림', '/units/1', { note: '모서리 눌림' }],
      ['b-supplier', '5', '/batches/b-1', { supplier_id: 5 }],
      ['b-receive', 'quick', '/batches/b-1', { receive_method: 'quick' }],
      ['b-tracking', 'T-7', '/batches/b-1', { tracking_no: 'T-7' }],
      ['b-payment', '현금', '/batches/b-1', { payment: '현금' }],
      ['b-note', '상자 두 개', '/batches/b-1', { note: '상자 두 개' }],
    ]) {
      const before = shown(id);
      assert.notEqual(before, value);
      cut = true;
      await pick(id, value);
      assert.equal(shown(id), before, `${id}: 저장이 안 됐는데 친 값이 저장된 것처럼 남았어요`);
      assert.equal(page.toasts().pop(), '서버에 닿지 않아요. 잠깐 뒤 다시 해 주세요');
      cut = false;
      const sends = page.sends().length;
      await pick(id, value);
      assert.deepEqual(page.sends().slice(sends), [{ method: 'PATCH', path, body }], `${id}: 다시 넣은 값을 보내지 않았어요`);
      assert.equal(shown(id), value);
    }
  });
});

test('batch_cut_redraw_keeps_what_someone_types_in_another_box', async () => {
  // SEAMPC-1: 끊겨서 앞 칸이 서버 값으로 돌아가도, 그사이 치던 다른 칸의 글 · 커서와 모델별 입고가에 적어 둔 값은 그대로예요. 맨 아랫줄에서
  // Enter로 보낸 칸은 커서가 남아 있어도 서버 값으로 돌아가고, 이어서 치면 그 값 뒤에 붙지 않아요.
  const { renderBatch } = await import('../view-batch.js');
  const now = () => pendingBatch([pendingUnit(1, MODEL_A), pendingUnit(2, MODEL_B, { cost: 400000 })]);
  let wait = null;
  await withPage(async (method, path, sent) => {
    if (wait) {
      await wait;
      throw new TypeError('끊김');
    }
    return liveBatch(now, () => ({ status: 200, data: {} }))(method, path, sent);
  }, async page => {
    await renderBatch(page.root, BATCH_CTX);
    page.type(page.root.querySelector('#mc-0'), '950000');
    const late = heldAnswer();
    wait = late.wait;
    const first = page.root.querySelector('#u1-cost');
    page.type(first, '250000');
    first.dispatchEvent({ type: 'change' });
    const box = page.root.querySelector('#u2-cost');
    box.focus();
    page.type(box, '41');
    late.give();
    await page.settle();
    assert.equal(page.root.querySelector('#u1-cost').value, '');
    assert.equal(page.root.querySelector('#u2-cost'), box, '치던 칸을 화면에서 뗐어요');
    assert.equal(globalThis.document.activeElement, box);
    assert.deepEqual([box.value, box.picked], ['41', undefined], '치던 글이 바뀌었어요');
    assert.equal(page.root.querySelector('#mc-0').value, '950000', '모델별 입고가에 적어 둔 값이 사라졌어요');
    page.type(box, '410000');
    box.dispatchEvent({ type: 'change' });
    await page.settle();
    assert.equal(page.root.querySelector('#u2-cost'), box);
    assert.deepEqual([box.value, box.picked], ['400000', '400000'], '커서가 남은 칸이 서버 값으로 돌아가지 않았어요');
  });
});

/** 브라우저처럼 쳐요: 그 칸을 고치기 전의 글(before)을 기억해 둬요. */
function edit(page, box, text) {
  box.before ??= box.value;
  page.type(box, text);
}

/** 브라우저처럼 그 칸을 떠나 next로 가요: 커서가 먼저 빠지고, 고치기 전과 글이 다를 때만 change, 그 뒤 focusout이에요. */
function leave(box, next) {
  const { before } = box;
  delete box.before;
  globalThis.document.activeElement = globalThis.document.body;
  if (before !== undefined && before !== box.value) box.dispatchEvent({ type: 'change', bubbles: true });
  box.dispatchEvent({ type: 'focusout', bubbles: true });
  next.focus();
}

/**
 * 저장한 것을 기억하는 묶음을 띄우고 글 칸 넷(입고가 · 폰 비고 · 송장 · 묶음 비고)에서 하나씩 work를 해요. work가 받는 것: net(patch · read에 답을
 * 넣으면 고치는 요청 · 묶음 읽기가 그 답이에요), box()(그 칸), other()(다른 칸), value(칠 글), hit(그 글이 보낼 [주소, 몸]), sends()(보낸 것들).
 */
async function withTextBoxes(work) {
  const { renderBatch } = await import('../view-batch.js');
  for (const [id, value, path, body] of [
    ['u1-cost', '250000', '/units/1', { cost: 250000, was: { cost: null, state: 'pending' } }],
    ['u1-note', '모서리 눌림', '/units/1', { note: '모서리 눌림' }],
    ['b-tracking', 'T-7', '/batches/b-1', { tracking_no: 'T-7' }], ['b-note', '상자 두 개', '/batches/b-1', { note: '상자 두 개' }],
  ]) {
    let unit = {};
    let head = {};
    const net = { patch: null, read: null };
    // 출고가는 칠 값들(250,000 · 2,500,000)을 묻지 않을 만큼이에요.
    const now = () => pendingBatch([pendingUnit(1, { ...MODEL_A, release_price: 2000000 }, unit), pendingUnit(2, MODEL_B, { cost: 400000 })], head);
    const live = liveBatch(now, (method, at, sent) => {
      if (at === '/units/1') unit = { ...unit, ...sent };
      else head = { ...head, ...sent };
      return { status: 200, data: at === '/units/1' ? now().units[0] : now() };
    });
    await withPage((method, at, sent) => {
      if (method === 'PATCH' && net.patch) return net.patch();
      if (method === 'GET' && at === '/batches/b-1' && net.read) return net.read();
      return live(method, at, sent);
    }, async page => {
      await renderBatch(page.root, BATCH_CTX);
      const find = name => () => page.root.querySelector(`#${name}`);
      await work({ page, net, id, value, box: find(id), other: find('u2-cost'), sends: () => page.sends().map(c => [c.path, c.body]), hit: [path, body] });
    });
  }
}

const cutOff = () => { throw new TypeError('끊김'); };
const tunnel = () => ({ status: 502, data: null });
const refused = () => ({ status: 409, data: { error: { code: 'bad_state', message: '지금은 바꿀 수 없어요' } } });

test('batch_unsaved_box_with_the_cursor_back_in_it_goes_back_too', async () => {
  // SEAMPC-1: 답이 오기 전에 그 칸으로 돌아와 있으면(맞게 쳤나 ↑로 다시 봐요) 안 들어간 값이 저장된 것처럼 남았어요. 저장만 실패하고 다시 읽기는
  // 될 때도 같아요. 이제 그 칸도 서버 값으로 돌아가고, 같은 글을 다시 치면 보내요.
  for (const [fail, readFails] of [[cutOff, true], [tunnel, false], [refused, false]]) {
    await withTextBoxes(async ({ page, net, id, value, box, other, sends, hit }) => {
      const late = heldAnswer();
      net.patch = () => late.wait.then(fail);
      net.read = readFails ? cutOff : null;
      const at = box();
      at.focus();
      edit(page, at, value);
      leave(at, other());
      leave(other(), at);
      late.give();
      await page.settle();
      assert.equal(box(), at, `${id}: 커서가 있는 칸을 화면에서 뗐어요`);
      assert.deepEqual([at.value, at.picked], ['', ''], `${id}: 커서가 돌아온 칸에 안 들어간 값이 저장된 것처럼 남았어요`);
      net.patch = null;
      net.read = null;
      leave(at, other());
      await page.settle();
      assert.deepEqual(sends(), [hit], `${id}: 다시 치지 않았는데 보냈어요`);
      leave(other(), box());
      edit(page, box(), value);
      leave(box(), other());
      await page.settle();
      assert.deepEqual(sends(), [hit, hit], `${id}: 다시 친 값을 보내지 않았어요`);
      assert.equal(box().value, value);
    });
  }
});

test('batch_unsaved_value_typed_again_is_sent', async () => {
  // SEAMPC-1: 알림을 보고 바로 그 칸으로 돌아와 같은 글을 다시 쳐요. 묶음을 다시 읽는 답은 치는 도중에(또는 다 친 뒤에) 와요. 브라우저는 고치기
  // 전과 글이 같다고 change를 안 내지만, 칸을 떠나면 꼭 한 번 보내요. 다르게 고쳐 쳤을 때도 한 번이에요.
  for (const [when, last] of [['치는 도중', value => value], ['다 친 뒤', value => value], ['치는 도중', value => `${value}0`]]) {
    await withTextBoxes(async ({ page, net, id, value, box, other, sends, hit }) => {
      const late = heldAnswer();
      net.patch = tunnel;
      net.read = () => late.wait.then(cutOff);
      box().focus();
      edit(page, box(), value);
      leave(box(), other());
      await page.settle();
      assert.equal(page.toasts().length, 1, '저장이 안 된 것을 알려야 해요');
      net.patch = null;
      const at = box();
      leave(other(), at);
      edit(page, at, value.slice(0, 2));
      if (when === '치는 도중') {
        late.give();
        await page.settle();
        assert.deepEqual([box(), at.value], [at, value.slice(0, 2)], `${id}: 치던 글이 사라졌어요`);
      }
      edit(page, at, last(value));
      leave(at, other());
      late.give();
      await page.settle();
      const [path, body] = hit;
      const [key] = Object.keys(body);
      const want = { ...body, [key]: key === 'cost' ? Number(last(value)) : last(value) };
      assert.deepEqual(sends(), [hit, [path, want]], `${id}: ${when} 다시 그린 뒤 다시 친 값을 한 번 보내지 않았어요`);
      assert.equal(box().value, last(value));
    });
  }
});

test('batch_refused_box_that_went_away_is_not_sent_again', async () => {
  // 답을 기다리는 사이 다른 PC가 묶음을 반려하면 치던 칸이 없어져요. 칸을 떼면서 거절된 값을 또 보내지 않아요(같은 알림이 두 번 떠요).
  const { renderBatch } = await import('../view-batch.js');
  const late = heldAnswer();
  let state = 'pending';
  const now = () => pendingBatch([pendingUnit(1, MODEL_A, { state })], { state });
  await withPage(liveBatch(now, () => late.wait.then(refused)), async page => {
    await renderBatch(page.root, BATCH_CTX);
    const find = name => page.root.querySelector(name);
    const box = find('#u1-cost');
    box.focus();
    edit(page, box, '250000');
    leave(box, find('#u1-note'));
    leave(find('#u1-note'), box);
    state = 'rejected';
    late.give();
    await page.settle();
    assert.deepEqual([find('#u1-cost'), page.sends().length, page.toasts()], [null, 1, ['지금은 바꿀 수 없어요']]);
  });
});

test('batch_redraw_untouched_box_follows_the_server', async () => {
  // 커서만 두고 아직 안 친 칸은 커서를 둔 채 새 값 · 새 안내로 맞춰요(옛 값이 남으면 화면과 서버가 달라요).
  const { renderBatch } = await import('../view-batch.js');
  let unit = pendingUnit(1, null);
  const now = () => pendingBatch([unit], { supplier: { supplier_id: 5, name: '가상대리점' } });
  const base = liveBatch(now, () => ({ status: 200, data: now() }));
  const route = (method, path, sent) => (path === '/suppliers'
    ? { status: 200, data: { suppliers: [{ supplier_id: 5, name: '가상대리점', active: true, cost_rule: 'release_price', default_carrier: null }] } }
    : base(method, path, sent));
  await withPage(route, async page => {
    await renderBatch(page.root, BATCH_CTX);
    const box = page.root.querySelector('#u1-cost');
    assert.ok(box.classList.contains('need'), '이름 없는 폰의 빈 칸은 채울 칸 표시예요');
    box.focus();
    unit = pendingUnit(1, MODEL_A);
    editTracking(page);
    await page.settle();
    assert.equal(page.root.querySelector('#u1-cost'), box);
    assert.equal(box.placeholder, '확인하면 1,000,000원');
    assert.equal(box.classList.contains('need'), false);
    // 쳤다가 지워도 새 안내대로예요(옛 안내로 채울 칸 표시를 하지 않아요).
    page.type(box, '9');
    page.type(box, '');
    assert.equal(box.classList.contains('need'), false, '안내가 있는 빈 칸에 채울 칸 표시를 했어요');
    page.root.querySelector('#u1-note').focus();
    await page.settle();
    // 다른 PC가 입고가를 넣었어요. 커서만 둔 칸도 그 값이 보여요.
    const fresh = page.root.querySelector('#u1-cost');
    fresh.focus();
    unit = pendingUnit(1, MODEL_A, { cost: 700000 });
    editTracking(page);
    await page.settle();
    assert.equal(page.root.querySelector('#u1-cost').value, '700000');
  });
});

test('batch_carrier_note_says_the_usual_one', async () => {
  // PS2-3: 통신사가 평소와 다르다고 서버가 말한 폰만 그 칸에 노란 글이 보여요. 통신사를 고르면 커서가 그 칸에 남아 있어도 그 글과 위의 표시 줄이
  // 바로 맞고, 거래처를 바꾸면 그 답대로 다시 보여요.
  const { renderBatch } = await import('../view-batch.js');
  const lists = { receive_methods: ['parcel'], carriers: ['SKT', 'KT', 'LG U+'], places: [], payment_methods: [] };
  const suppliers = [{ supplier_id: 5, name: '가상대리점', active: true, cost_rule: null, default_carrier: null }];
  const usual = (carrier, by, how) => ({ carrier_usual: carrier, carrier_usual_by: by, carrier_usual_how: how });
  let first = { carrier: 'KT', ...usual('LG U+', 'supplier', 'all') };
  const now = () => pendingBatch([
    pendingUnit(1, MODEL_A, first), pendingUnit(2, MODEL_A), pendingUnit(3, MODEL_B, { carrier: 'unknown', ...usual('KT', 'model', 'few') }),
    pendingUnit(4, MODEL_B, { carrier: 'KT', carrier_guess: true }),
  ], { marks: { carrier_odd: first.carrier_usual ? 1 : 0, carrier_guess: 1 } });
  const live = liveBatch(now, (method, path, sent) => {
    if (path === '/units/1') first = { ...sent, ...(sent.carrier === 'LG U+' ? {} : usual('LG U+', 'supplier', 'most')) };
    else first = { carrier: first.carrier, carrier_usual: 'KT', carrier_usual_by: 'default' };
    return { status: 200, data: path === '/units/1' ? now().units[0] : now() };
  });
  await withPage((method, path, sent) => {
    if (path === '/lists') return { status: 200, data: lists };
    if (path === '/suppliers') return { status: 200, data: { suppliers } };
    return live(method, path, sent);
  }, async page => {
    page.root.isConnected = true; // 표 밖(표시 줄)은 이 화면이 아직 떠 있을 때만 다시 그려요.
    await renderBatch(page.root, BATCH_CTX);
    const notes = () => [1, 2, 3, 4].map(n => page.root.querySelectorAll(`tr[data-unit="${n}"] .it-note`).map(el => [el.textContent, el.classList.contains('warn')]));
    const pick = async (id, value) => {
      const sel = page.root.querySelector(id);
      sel.focus();
      sel.value = value;
      sel.dispatchEvent({ type: 'change' });
      await page.settle();
      return sel;
    };
    const marks = () => page.root.querySelector('.marks').textContent;
    assert.equal(page.root.querySelector('#b-bulk-carrier').value, 'KT', '[통신사 한꺼번에]가 모름인 3번 줄의 노란 글과 다르게 시작해요');
    const rest = [[], [['이 모델은 지난번에 KT였어요', true]], [['거래처로는 몰라서 짐작으로 넣은 통신사예요. 맞나요?', true]]];
    assert.deepEqual(notes(), [[['이 거래처는 지금까지 늘 LG U+였어요', true]], ...rest]);
    assert.equal(marks(), '표시: 통신사가 평소와 달라요 1대 · 통신사를 짐작으로 넣었어요 1대');
    const sel = await pick('#u1-carrier', 'LG U+');
    assert.equal(globalThis.document.activeElement, sel, '고르던 칸을 화면에서 뗐어요');
    assert.deepEqual(notes(), [[], ...rest]);
    assert.equal(marks(), '표시: 통신사를 짐작으로 넣었어요 1대');
    await pick('#u1-carrier', 'SKT');
    assert.deepEqual(notes()[0], [['이 거래처는 지금까지 거의 LG U+였어요', true]]);
    assert.equal(marks(), '표시: 통신사가 평소와 달라요 1대 · 통신사를 짐작으로 넣었어요 1대');
    await pick('#b-supplier', '5');
    assert.deepEqual(notes()[0], [['이 거래처의 기본은 KT예요', true]]);
  });
});

test('batch_marks_line_follows_a_fix', async () => {
  // PS2-3: 하나 남은 표시를 고치면 위의 표시 줄이 없어지고, 표시가 새로 생기면 나타나요. 다시 그리지 않는 고침(폰 한 대)에서도요.
  const { renderBatch } = await import('../view-batch.js');
  const lists = { receive_methods: ['parcel'], carriers: ['SKT', 'KT'], places: [], payment_methods: [] };
  let carrier = 'KT';
  const now = () => pendingBatch([pendingUnit(1, MODEL_A, { carrier })], { marks: { carrier_odd: carrier === 'KT' ? 1 : 0 } });
  const live = liveBatch(now, (method, path, sent) => {
    carrier = sent.carrier;
    return { status: 200, data: now().units[0] };
  });
  await withPage((method, path, sent) => (path === '/lists' ? { status: 200, data: lists } : live(method, path, sent)), async page => {
    page.root.isConnected = true;
    await renderBatch(page.root, BATCH_CTX);
    const shown = () => page.root.querySelectorAll('.marks').filter(p => !p.hidden).map(p => p.textContent);
    const pick = async value => {
      const sel = page.root.querySelector('#u1-carrier');
      sel.value = value;
      sel.dispatchEvent({ type: 'change' });
      await page.settle();
      return shown();
    };
    assert.deepEqual(shown(), ['표시: 통신사가 평소와 달라요 1대']);
    assert.deepEqual(await pick('SKT'), []);
    assert.deepEqual(await pick('KT'), ['표시: 통신사가 평소와 달라요 1대']);
  });
});

test('batch_redraw_keeps_the_picked_bulk_carrier', async () => {
  // LEFT-3: 통신사를 고르고 누르기 바로 전에 앞선 저장의 답이 오면 화면을 다시 그리며 [통신사 한꺼번에]가 처음 값으로 돌아가서, 그대로 누르면
  // 엉뚱한 통신사가 들어갔어요. 고른 통신사와 '모름만'은 넣을 때까지 남고, 넣으면 처음 값이에요.
  const { renderBatch } = await import('../view-batch.js');
  const now = () => pendingBatch([pendingUnit(1, MODEL_A, { carrier: 'unknown' })]);
  let answer = null;
  const live = liveBatch(now, (method, path) => {
    if (path !== '/batches/b-1' && path !== '/batches/b-1/carrier') throw new Error(`모르는 요청이에요: ${method} ${path}`);
    return answer;
  });
  const lists = { receive_methods: ['parcel'], carriers: ['SKT', 'KT', 'LG'], places: [], payment_methods: [] };
  await withPage((method, path, sent) => (path === '/lists' ? { status: 200, data: lists } : live(method, path, sent)), async page => {
    await renderBatch(page.root, BATCH_CTX);
    const sel = () => page.root.querySelector('#b-bulk-carrier');
    const only = () => page.root.querySelector('#b-bulk-only');
    const pick = (value, unknown) => {
      sel().value = value;
      sel().dispatchEvent({ type: 'change' });
      only().checked = unknown;
      only().dispatchEvent({ type: 'change' });
    };
    const shown = () => [sel().value, only().checked];
    const press = async () => {
      page.click(page.button('통신사 넣기'));
      await page.settle();
    };
    const tracking = heldAnswer();
    answer = tracking.wait;
    editTracking(page);
    pick('KT', false);
    tracking.give({ status: 200, data: now() });
    await page.settle();
    assert.deepEqual(shown(), ['KT', false], '앞선 저장의 답이 오자 고른 통신사가 처음 값으로 돌아갔어요');
    // 못 넣었으면 고른 것이 그대로라 다시 누르면 돼요.
    answer = BUSY;
    await press();
    assert.deepEqual(shown(), ['KT', false]);
    // 넣으면 처음 값이에요.
    answer = { status: 200, data: { updated: 1 } };
    await press();
    assert.deepEqual(shown(), ['SKT', true], '넣은 뒤에도 고른 값이 남아 있어요');
    // 답을 기다리는 사이 새로 고른 것은 그대로예요.
    pick('KT', true);
    const late = heldAnswer();
    answer = late.wait;
    await press();
    pick('LG', false);
    late.give({ status: 200, data: { updated: 1 } });
    await page.settle();
    assert.deepEqual(shown(), ['LG', false], '답을 기다리는 사이 고른 통신사가 사라졌어요');
    assert.deepEqual(page.sends().filter(c => c.path.endsWith('/carrier')).map(c => c.body),
      [{ carrier: 'KT', only_unknown: false }, { carrier: 'KT', only_unknown: false }, { carrier: 'KT', only_unknown: true }]);
  });
});

// ── 붙여넣은 폰을 확인하는 화면 (붙여넣기 입고 PS3) ────────────────────────────

test('batch_table_shows_what_was_pasted', async () => {
  // 모델을 못 찾은 폰은 무슨 글로 왔는지, 손입력 칸은 들어온 길을 말해요. 붙인 폰을 손으로 친 것처럼 적지 않아요.
  const { renderBatch } = await import('../view-batch.js');
  const long = `가상폰 ${'블랙 '.repeat(40)}`.trim();
  const now = () => pendingBatch([
    pendingUnit(1, null, { model_source: 'app_guess', name_text: 'UIP17PR-256 실버', read: 'manual', via: 'paste' }),
    pendingUnit(2, MODEL_A, { name_text: '가상폰 A 화이트', read: 'manual', via: 'photo' }),
    pendingUnit(3, MODEL_A, { name_text: 'SM-T001N 블랙', read: 'manual', via: 'scan' }),
    pendingUnit(4, null, { model_source: 'new', name_text: long, read: 'manual', via: 'typed' }),
    pendingUnit(5, MODEL_A, { read: 'corrected', via: 'paste', original_number: 'T0000009' }),
    pendingUnit(6, MODEL_A),
  ], { text_differs: [2] });
  await withPage(liveBatch(now, () => { throw new Error('보내는 요청이 없어야 해요'); }), async page => {
    await renderBatch(page.root, BATCH_CTX);
    const cell = (unitId, k) => page.root.querySelector(`tr[data-unit="${unitId}"]`).children[k];
    const lines = (unitId, k) => cell(unitId, k).children.filter(el => el.tag === 'div').map(el => el.textContent);
    assert.deepEqual([1, 2, 3, 6].map(n => lines(n, 2)), [
      ['모델 없음', '붙인 글: UIP17PR-256 실버'],
      ['SM-T001N · 가상폰 A · 블랙', '글과 다른 모델이에요 · 붙인 글: 가상폰 A 화이트'],
      ['SM-T001N · 가상폰 A · 블랙'],
      ['SM-T001N · 가상폰 A · 블랙', '서버 표'],
    ]);
    // 글과 다른 모델이 붙은 줄만 눈에 띄고, 나머지 글은 흐려요. 비고 칸이 줄어드는 것은 붙인 글이 있는 표뿐이에요(style.css).
    const looks = unitId => cell(unitId, 2).querySelectorAll('.unit-said').map(el => ['muted', 'unit-paste', 'differs'].filter(c => el.classList.contains(c)));
    assert.deepEqual([1, 2, 3, 6].map(looks), [[['muted', 'unit-paste']], [['unit-paste', 'differs']], [], [['muted']]]);
    // 긴 글은 줄여 보이고(style.css) 마우스를 올리면 다 보여요.
    const said = cell(4, 2).querySelector('.unit-said');
    assert.deepEqual([said.attrs.title, said.textContent], [`붙인 글: ${long}`, `붙인 글: ${long}`]);
    assert.deepEqual([1, 2, 3, 4, 5].map(n => lines(n, 7)), [['붙여넣음'], ['사진'], ['찍음'], ['손입력'], ['손입력', '처음 읽힘: T0000009']]);
  });
  // 붙인 글이 없는 표의 비고 칸까지 줄이면 안 돼요: 앱으로 찍은 묶음의 비고가 180에서 120으로, 폭 1366에서는 240에서 180으로 좁아졌어요.
  const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  const rules = [...css.matchAll(/@media \(max-width: (\d+)px\) \{ table\.units(:has\(\.unit-paste\))? input\[id\$="-note"\] \{ width: (\d+)px; \} \}/g)];
  const note = (screen, pasted) => {
    const on = rules.filter(([, max, has]) => screen <= max && (pasted || !has));
    return (on.filter(([, , has]) => has).at(-1) || on.at(-1))?.[3] ?? '그대로';
  };
  assert.deepEqual([1280, 1340, 1341, 1366, 1440].map(w => note(w, false)), ['180', '180', '그대로', '그대로', '그대로']);
  assert.deepEqual([1280, 1340, 1366, 1440, 1441].map(w => note(w, true)), ['120', '120', '180', '180', '그대로']);
  assert.ok(!css.includes(':has(.unit-said)'));
});

test('batch_table_says_when_the_barcode_means_another_model', async () => {
  // 바코드만 찍은 폰은 견줄 글이 없어요. 앞 묶음에서 그 바코드의 모델을 고쳤으면 그 줄과 표시 줄이 말하고, [확인]은 막지 않아요.
  const { renderBatch } = await import('../view-batch.js');
  const now = () => pendingBatch([pendingUnit(1, MODEL_A, { via: 'scan' }), pendingUnit(2, MODEL_A, { via: 'scan' })],
    { key_differs: [2], marks: { key_differs: 1 } });
  await withPage(liveBatch(now, () => { throw new Error('보내는 요청이 없어야 해요'); }), async page => {
    await renderBatch(page.root, BATCH_CTX);
    const notes = unitId => page.root.querySelector(`tr[data-unit="${unitId}"]`).querySelectorAll('.unit-said')
      .map(el => [el.textContent, ...['muted', 'unit-paste', 'differs'].filter(c => el.classList.contains(c))]);
    // 붙인 글이 없는 표라서 비고 칸은 줄이지 않아요(unit-paste).
    assert.deepEqual([notes(1), notes(2)], [[], [['바코드와 다른 모델이에요', 'differs']]]);
    assert.equal(page.root.querySelector('.marks').textContent, '표시: 바코드와 다른 모델 1대');
    assert.equal(page.root.querySelector('.batch-bar button.primary').disabled, false);
  });
});

test('batch_model_notes_follow_a_fix', async () => {
  // 묶음을 열어 둔 사이 앞 묶음을 고치거나 반려하면, 칸 하나를 고쳤을 때 위의 표시 줄만 '바코드와 다른 모델 2대'라고 하고 어느 폰인지는 안 보였어요.
  // 달라진 폰의 모델 칸도 같이 바뀌고, 나머지 칸은 치던 글과 커서까지 그대로예요.
  const { renderBatch } = await import('../view-batch.js');
  let note = null;
  let second = MODEL_A;
  let over = {};
  const now = () => pendingBatch([
    pendingUnit(1, MODEL_A, { via: 'scan', note }), pendingUnit(2, second, { via: 'scan' }),
    pendingUnit(3, MODEL_A, { via: 'paste', name_text: '가상폰 A 화이트' }),
  ], { supplier: { supplier_id: 5, name: '가상대리점' }, ...over });
  const live = liveBatch(now, (method, path, sent) => {
    ({ note } = sent);
    return { status: 200, data: now().units[0] };
  });
  const suppliers = [{ supplier_id: 5, name: '가상대리점', active: true, cost_rule: 'release_price', default_carrier: null }];
  await withPage((method, path, sent) => (path === '/suppliers' ? { status: 200, data: { suppliers } } : live(method, path, sent)), async page => {
    page.root.isConnected = true; // 표 밖(표시 줄)은 이 화면이 아직 떠 있을 때만 다시 그려요.
    await renderBatch(page.root, BATCH_CTX);
    const row = n => page.root.querySelector(`tr[data-unit="${n}"]`);
    const said = () => [1, 2, 3].map(n => row(n).querySelectorAll('.unit-said').map(el => el.textContent));
    const marks = () => page.root.querySelectorAll('.marks').filter(p => !p.hidden).map(p => p.textContent);
    const write = async text => {
      const box = page.root.querySelector('#u1-note');
      box.value = text;
      box.dispatchEvent({ type: 'change' });
      await page.settle();
    };
    assert.deepEqual([marks(), said()], [[], [[], [], ['붙인 글: 가상폰 A 화이트']]]);

    over = { key_differs: [1, 2], text_differs: [3], marks: { key_differs: 2, text_differs: 1 } };
    const typing = page.root.querySelector('#u2-cost');
    typing.focus();
    page.type(typing, '95');
    await write('상자 눌림');
    assert.deepEqual(marks(), ['표시: 글과 다른 모델 1대 · 바코드와 다른 모델 2대']);
    assert.deepEqual(said(), [['바코드와 다른 모델이에요'], ['바코드와 다른 모델이에요'], ['글과 다른 모델이에요 · 붙인 글: 가상폰 A 화이트']]);
    assert.equal(page.root.querySelector('#u2-cost'), typing, '치던 칸을 화면에서 뗐어요');
    assert.deepEqual([globalThis.document.activeElement === typing, typing.value], [true, '95']);

    // 옆 사람이 2번 폰의 이름을 바꿨어요. 노란 글만 지우면 옛 모델이 맞는 것처럼 보여서 그 줄을 새 모델로 그려요. 단추에 있던 커서도 남아요.
    page.type(typing, '');
    second = MODEL_B;
    over = {};
    const rename = () => row(2).children[2].querySelector('button');
    rename().focus();
    await write('상자 눌림 · 봤음');
    assert.deepEqual([marks(), said()], [[], [[], [], ['붙인 글: 가상폰 A 화이트']]]);
    assert.equal(row(2).children[2].textContent, 'SM-T002N · 가상폰 B · 블랙이름 바꾸기');
    assert.equal(globalThis.document.activeElement, rename());
    assert.deepEqual(page.root.querySelectorAll('.mc-name').map(el => el.textContent),
      ['SM-T001N · 가상폰 A · 블랙 · 2대 · 빈 2', 'SM-T002N · 가상폰 B · 블랙 · 1대 · 빈 1']);
    assert.deepEqual([1, 2].map(n => page.root.querySelector(`#u${n}-cost`).placeholder), ['확인하면 1,000,000원', '확인하면 500,000원'],
      '새 모델 옆에 옛 모델의 출고가가 남았어요');
  });
});

const PRO_NAME = 'UIP17PR-256 (아이폰 17 프로 256G)';
/** 서버가 주는 비슷한 모델의 모양 그대로예요(t103_intake_pc가 봐요): 이름의 번호(`model_name_id`)는 없어요. */
const PRO = (model_id, colour) => ({ model_id, model_name: PRO_NAME, pet_name: '아이폰 17 프로', colour, capacity: '256G' });
const HIT_A = { model_id: 7, model_name: 'SM-T001N', pet_name: '가상폰 A', colour: '블랙', capacity: null };

/** 시계를 손으로 돌리며 work(later)를 해요. later(ms)를 부르면 그만큼 지나요. */
async function withClock(work) {
  const clock = Object.getOwnPropertyDescriptor(performance, 'now');
  let at = 1000;
  performance.now = () => at;
  try {
    await work(ms => { at += ms; });
  } finally {
    if (clock) Object.defineProperty(performance, 'now', clock);
    else delete performance.now;
  }
}

/** 이름 없는 확인 대기 폰인 줄 아는 화면이 보내는 was. */
const BLANK = { model_id: null, state: 'pending' };

/**
 * 폰 1번의 [이름 붙이기] 창(unit에 모델이 있으면 [이름 바꾸기])에서 work를 해요. unit은 폰에 더할 칸, hints는 `GET /units/1/model`의 답(함수면 불러요),
 * found는 모델 표에서 찾은 것, bind(보낸 것)는 이름 붙이기의 답, patch(보낸 것)는 모델명 고치기의 답, later는 다시 읽을 때 폰에 더할 칸이에요.
 */
async function withNaming({ unit, hints = { candidates: [], suggest: null, pet_name: null, warn: null }, found = [], bind, patch, later = () => ({}) }, work) {
  const { renderBatch } = await import('../view-batch.js');
  const pasted = pendingUnit(1, null, { model_source: 'app_guess', read: 'manual', via: 'paste', ...unit });
  const base = liveBatch(() => pendingBatch([{ ...pasted, ...later() }]), (method, path, sent) => {
    if (method === 'POST' && path === '/units/1/model') return bind ? bind(sent) : { status: 200, data: { model_id: 7, applied_unit_ids: [1, 2], same_text_unit_ids: [] } };
    if (method === 'PATCH' && path.startsWith('/model-names/') && patch) return patch(sent);
    throw new Error(`모르는 요청이에요: ${method} ${path}`);
  });
  const route = (method, path, sent) => {
    if (method === 'GET' && path === '/units/1/model') return typeof hints === 'function' ? hints() : { status: 200, data: hints };
    if (method === 'GET' && path.startsWith('/models?')) return { status: 200, data: { model_names: found } };
    return base(method, path, sent);
  };
  await withPage(route, async page => {
    await renderBatch(page.root, BATCH_CTX);
    await page.click(page.button('이름 붙이기') || page.button('이름 바꾸기'));
    const dlg = page.dialog();
    await work(page, dlg, {
      cell: name => dlg.querySelector(`#naming-new-${name}`),
      values: () => ['name', 'pet', 'cap', 'colour'].map(name => dlg.querySelector(`#naming-new-${name}`).value),
      bad: () => dlg.querySelectorAll('input').filter(el => el.attrs['aria-invalid'] === 'true').map(el => el.id),
      error: () => dlg.querySelector('p.error').textContent,
      /** 창 위에 뜬 물음에 대답하고, 물었던 글을 돌려줘요. 안 물었으면 null이에요. */
      say: async answer => {
        const ask = page.body.children.filter(el => el.tag === 'dialog' && el !== dlg).pop();
        if (!ask) return null;
        page.click(page.button(answer, ask));
        await page.settle();
        return ask.children[0].textContent;
      },
      /** 창의 단추를 눌러요(물음이 뜨면 거기서 멈춰 있어서 기다리지 않아요). */
      press: async name => {
        page.click(page.button(name, dlg));
        await page.settle();
      },
      /** 커서가 있는 곳에서 글쇠를 차례로 누르고, 커서가 간 곳을 말해요. */
      go: (...keys) => {
        const here = () => globalThis.document.activeElement;
        for (const key of keys) here().dispatchEvent({ type: 'keydown', key, bubbles: true, preventDefault() {} });
        return here().id || here().textContent;
      },
    });
  });
}

const CODE_UNIT = { name_text: 'UIP18PR-256 실버', app_model: { model: 'UIP18PR-256', colour: '실버', capacity: '256GB' } };
const CODE_HINTS = { candidates: [], suggest: { model_name: 'UIP18PR-256', colour: '실버' }, pet_name: null, warn: null };

test('naming_offers_similar_models_on_top', async () => {
  // 표에 비슷한 모델이 있으면 창 맨 위의 단추를 한 번만 누르면 돼요.
  const unit = { name_text: '아이폰 17 프로 256 새벽빛', app_model: { model: '아이폰 17 프로', colour: '새벽빛', capacity: '256GB' } };
  const hints = {
    candidates: [PRO(31, '실버'), PRO(32, '딥블루'), HIT_A],
    suggest: { model_name: PRO_NAME, colour: '새벽빛' }, warn: '번호는 갤럭시인데 같이 온 모델은 아이폰이에요. 모델을 확인해 주세요',
  };
  await withNaming({ unit, hints }, async (page, dlg, at) => {
    await page.settle();
    assert.equal(dlg.children[1].textContent, '붙인 글: 아이폰 17 프로 256 새벽빛');
    assert.equal(dlg.querySelector('p.notice').textContent, hints.warn);
    const rows = dlg.querySelectorAll('.it-cand-row').map(row => row.children.map(el => el.textContent));
    assert.deepEqual(rows, [[PRO_NAME, '실버', '딥블루'], ['SM-T001N · 가상폰 A', '블랙']]);
    // 이름만 비슷한 모델도 섞여 있어서, 모델이 맞다고 말하지 않고 물어요.
    assert.equal(dlg.querySelector('.naming-similar p.muted').textContent, '맞는 모델이 있으면 색을 눌러 주세요. 바로 붙어요');
    assert.ok(dlg.all().indexOf(dlg.querySelector('.it-cand-row')) < dlg.all().indexOf(dlg.querySelector('#naming-q')), '찾기 칸보다 위에 있어요');
    assert.equal(dlg.querySelector('.naming-results').textContent, '', '비슷한 모델이 있는데 못 찾았다고 했어요');
    // 표에 있는 이름의 새 색이면 새로 만들 때도 그 모델명이에요.
    assert.deepEqual(at.values(), [PRO_NAME, '아이폰 17 프로', '256G', '새벽빛']);
    assert.equal(globalThis.document.activeElement.id, 'naming-q', '고를 것이 있는데 새로 만들 칸으로 갔어요');
    await page.click(page.button('딥블루', dlg));
    await page.settle();
    assert.deepEqual(page.sends().map(c => [c.path, c.body]), [['/units/1/model', { model_id: 32, rebind: false, was: BLANK }]]);
    assert.equal(page.dialog(), null);
    assert.deepEqual(page.toasts(), ['2대에 이름을 붙였어요']);
  });
});

test('naming_is_filled_from_the_pasted_text', async () => {
  // 폰클 코드는 모델명 칸에 들어가고, 채울 것이 없으면 출고가로 가서 Enter 한 번으로 만들어요.
  await withNaming({ unit: CODE_UNIT, hints: CODE_HINTS }, async (page, dlg, at) => {
    assert.deepEqual(at.values(), ['UIP18PR-256', '', '256G', '실버'], '답이 오기 전에도 채워져 있어요');
    await page.settle();
    assert.deepEqual(at.values(), ['UIP18PR-256', '', '256G', '실버']);
    assert.equal(dlg.querySelector('.naming-results').textContent, '찾지 못했어요');
    const price = at.cell('price');
    assert.equal(globalThis.document.activeElement, price);
    // 창을 열 때 두 번 눌린 Enter로 만들지 않아요.
    pressEnter(price);
    await page.settle();
    assert.deepEqual(page.sends(), []);
    page.type(price, '1,900,000');
    pressEnter(price, { repeat: true });
    await page.settle();
    assert.deepEqual(page.sends(), [], '누르고 있는 Enter로 만들었어요');
    pressEnter(price);
    await page.settle();
    const made = { model_name: 'UIP18PR-256', pet_name: null, capacity: '256G', kind: '휴대폰', colour: '실버' };
    assert.deepEqual(page.sends().map(c => c.body), [{ new: made, rebind: false, was: BLANK }]);
  });
  // 앱이 읽은 이름은 지금처럼이에요.
  const read = { name_text: null, via: null, app_model: { model: '갤럭시 A17', colour: '그레이', capacity: '128GB' } };
  await withNaming({ unit: read }, async (page, dlg, at) => {
    await page.settle();
    assert.equal(dlg.children[1].textContent, '앱이 읽은 이름: 갤럭시 A17 그레이 128GB');
    assert.deepEqual(at.values(), ['', '갤럭시 A17', '128GB', '그레이']);
    assert.equal(globalThis.document.activeElement.id, 'naming-new-name', '비어 있는 모델명 칸으로 가지 않았어요');
  });
});

test('naming_marks_the_cell_that_stops_it', async () => {
  // 빈 칸 때문에 못 만들면 그 칸에 표시하고 칸으로 가요. 서버가 짚어 준 칸도 같아요.
  const refuse = () => ({ status: 400, data: { error: { code: 'bad_request', message: '이미 있는 모델명이에요', field: 'model_name' } } });
  await withNaming({ unit: { name_text: '블랙', app_model: null }, bind: refuse }, async (page, dlg, at) => {
    await page.settle();
    await page.click(page.button('만들고 붙이기', dlg));
    assert.deepEqual([at.error(), at.bad()], ['모델명과 색상을 넣어 주세요', ['naming-new-name', 'naming-new-colour']]);
    assert.equal(globalThis.document.activeElement.id, 'naming-new-name');
    page.type(at.cell('name'), 'SM-T009N');
    assert.deepEqual(at.bad(), ['naming-new-colour'], '적은 칸에 표시가 남아 있어요');
    pressEnter(at.cell('name'));
    assert.deepEqual([at.error(), globalThis.document.activeElement.id], ['색상을 넣어 주세요', 'naming-new-colour']);
    page.type(at.cell('colour'), '블랙');
    page.type(at.cell('price'), '삼십만');
    pressEnter(at.cell('colour'));
    assert.deepEqual([at.error(), at.bad()], ['출고가는 숫자로 넣어 주세요', ['naming-new-price']]);
    page.type(at.cell('price'), '');
    assert.deepEqual(page.sends(), []);
    pressEnter(at.cell('price'));
    await page.settle();
    assert.equal(page.sends().length, 1);
    assert.deepEqual([at.error(), at.bad(), globalThis.document.activeElement.id], ['이미 있는 모델명이에요', ['naming-new-name'], 'naming-new-name']);
    // 모델명만 비었을 때
    page.type(at.cell('name'), ' ');
    pressEnter(at.cell('pet'));
    assert.equal(at.error(), '모델명을 넣어 주세요');
  });
});

test('naming_asks_about_a_price_that_looks_wrong', async () => {
  // 셋째 점검 PASTEOFFICE-4: 출고가를 만 단위로 치면(125만을 125로) 125원이 그 모델의 출고가가 되고, [확인]이 폰마다 입고가 125원을 넣었어요.
  const question = '출고가 125원이 맞나요? 원 단위로 적어 주세요';
  for (const [typed, asked, price] of [['125', question, 125], ['1,250,000', null, 1250000], ['', null, null]]) {
    let model = null;
    const late = heldAnswer();
    const bind = async () => {
      await late.wait;
      model = { ...MODEL_A, release_price: null };
      return { status: 200, data: { model_id: 7, applied_unit_ids: [1], same_text_unit_ids: [] } };
    };
    const patch = sent => {
      model = { ...model, ...sent };
      return { status: 200, data: model };
    };
    const sent = page => page.sends().map(c => [c.method, c.path, c.body.new?.model_name ?? c.body.release_price]);
    await withClock(pass => withNaming({ unit: CODE_UNIT, hints: CODE_HINTS, bind, patch, later: () => ({ model }) }, async (page, dlg, at) => {
      await page.settle();
      const cell = at.cell('price');
      page.type(cell, typed);
      pressEnter(cell);
      if (asked) {
        await page.settle();
        assert.deepEqual([page.sends(), page.body.children.includes(dlg)], [[], true], '묻기 전에 만들었어요');
        // 칸에서 누른 Enter가 두 번 눌려도 대답한 것이 아니에요.
        assert.deepEqual([globalThis.document.activeElement.textContent, pressEnter(globalThis.document.activeElement)], ['아니요', true]);
        pass(600);
        assert.equal(await at.say('아니요'), asked);
        assert.deepEqual([page.sends(), page.dialog() === dlg, globalThis.document.activeElement, cell.value], [[], true, cell, typed]);
        // [아니요]를 누른 Enter가 두 번 눌려도 또 묻지 않아요.
        pressEnter(cell);
        await page.settle();
        assert.equal(await at.say('아니요'), null);
        pass(600);
        await at.press('만들고 붙이기');
        assert.equal(await at.say('예'), asked, '정말 싼 물건은 [예]로 넣어요');
        pass(600);
        pressEnter(cell);
      }
      await page.settle();
      assert.equal(await at.say('아니요'), null, '붙이는 답을 기다리는 사이 또 물었어요');
      late.give();
      await page.settle();
      assert.deepEqual(sent(page), [['POST', '/units/1/model', 'UIP18PR-256'], ...(price === null ? [] : [['PATCH', '/model-names/3', price]])]);
      assert.equal(page.dialog(), null);
    }));
  }
});

test('naming_does_not_take_a_scanned_code_as_a_name_or_price', async () => {
  // 커서가 출고가 칸에 있을 때 상자를 찍으면, 그 번호가 금액이나 이름으로 만들어지면 안 돼요. 손으로 친 같은 숫자는 만들어요.
  await withNaming({ unit: CODE_UNIT, hints: () => ({ status: 200, data: CODE_HINTS }) }, async (page, dlg, at) => {
    await page.settle();
    const key = (gap, text, box) => {
      let t = performance.now();
      box.focus();
      for (const c of text) {
        box.selectionStart = box.value.length;
        box.dispatchEvent({ type: 'keydown', key: c, timeStamp: t += gap, preventDefault() {} });
        page.type(box, box.value + c);
      }
      box.selectionStart = box.value.length;
      box.dispatchEvent({ type: 'keydown', key: 'Enter', timeStamp: t += gap, preventDefault() {} });
    };
    key(8, '7700101', at.cell('price'));
    await page.settle();
    assert.deepEqual([page.sends(), at.cell('price').value], [[], '']);
    assert.equal(at.error(), '찍은 글은 넣지 않았어요. 이 칸은 손으로 적어 주세요');
    page.type(at.cell('name'), '');
    key(8, 'GPTEST0001', at.cell('name'));
    await page.settle();
    assert.deepEqual([page.sends(), at.cell('name').value], [[], '']);
    page.type(at.cell('name'), 'SM-T009N');
    key(120, '1254000', at.cell('price'));
    await page.settle();
    assert.deepEqual(page.sends().map(c => c.body.new.model_name), ['SM-T009N']);
  });
});

test('naming_late_answer_keeps_what_was_typed', async () => {
  // 비슷한 모델의 답이 늦어도 그사이 고친 칸은 그대로고, 커서도 빼앗지 않아요. 답을 못 받아도 창은 그대로 쓸 수 있어요.
  const late = heldAnswer();
  await withNaming({ unit: CODE_UNIT, hints: () => late.wait }, async (page, dlg, at) => {
    at.cell('colour').focus();
    page.type(at.cell('colour'), '코스믹');
    late.give({ status: 200, data: { ...CODE_HINTS, suggest: { model_name: 'UIP18PR-256G', colour: '실버' } } });
    await page.settle();
    assert.deepEqual(at.values(), ['UIP18PR-256G', '', '256G', '코스믹']);
    assert.equal(globalThis.document.activeElement, at.cell('colour'));
  });
  await withNaming({ unit: CODE_UNIT, hints: () => { throw new Error('끊김'); }, found: [{ model_name: 'SM-T001N', pet_name: null, capacity: null, colours: [{ model_id: 7, colour: '블랙' }] }] }, async (page, dlg, at) => {
    await page.settle();
    assert.deepEqual([at.values()[0], at.error(), dlg.querySelectorAll('.it-cand-row').length], ['UIP18PR-256', '', 0]);
    await page.click(page.button('고르기', dlg));
    await page.settle();
    assert.deepEqual(page.sends().map(c => c.body), [{ model_id: 7, rebind: false, was: BLANK }]);
  });
});

test('naming_reaches_the_candidates_with_the_arrow_keys', async () => {
  // 커서가 찾기 칸에 있어서, 바로 위의 후보를 고르려고 마우스를 잡아야 했어요.
  const found = [{ model_name: 'SM-T002N', pet_name: null, capacity: null, colours: [{ model_id: 8, colour: '블랙' }] }];
  const unit = { name_text: '아이폰 17 프로 256', app_model: { model: '아이폰 17 프로', colour: null, capacity: '256GB' } };
  await withNaming({ unit, hints: { candidates: [PRO(31, '실버'), PRO(32, '딥블루')], suggest: null, pet_name: '아이폰 17 프로', warn: null }, found }, async (page, dlg, { go }) => {
    await page.settle();
    assert.equal(go(), 'naming-q');
    assert.deepEqual([go('ArrowDown'), go('ArrowRight'), go('ArrowDown'), go('ArrowDown')], ['실버', '딥블루', '고르기', '고르기']);
    assert.deepEqual([go('ArrowUp'), go('ArrowLeft'), go('ArrowUp'), go('ArrowUp')], ['딥블루', '실버', 'naming-q', 'naming-q']);
    // 글을 치는 칸에서는 좌우로 글자 사이를 다녀요.
    assert.equal(go('ArrowRight'), 'naming-q');
  });
});

test('naming_goes_down_to_what_the_person_searched', async () => {
  // 찾기 칸에 직접 쳐서 찾은 뒤 ↓ Enter를 누르면 위의 후보가 묻지 않고 붙었어요. 후보는 붙인 글과 맞는 모델이라 '글과 다른 모델' 표시도 안 떠요.
  const found = [{ model_name: 'SM-T002N', pet_name: null, capacity: null, colours: [{ model_id: 8, colour: '크림' }] }];
  const unit = { name_text: '아이폰 17 프로 256', app_model: { model: '아이폰 17 프로', colour: null, capacity: '256GB' } };
  const start = { unit, hints: { candidates: [PRO(31, '실버'), PRO(32, '딥블루')], suggest: null, pet_name: '아이폰 17 프로', warn: null }, found };
  await withNaming(start, async (page, dlg, { go }) => {
    await page.settle();
    page.type(dlg.querySelector('#naming-q'), '크림');
    go('Enter');
    await page.settle();
    assert.equal(go('ArrowDown'), '고르기');
    // 보이는 대로예요: 위의 후보는 ↑로 가요.
    assert.deepEqual([go('ArrowUp'), go('ArrowUp'), go('ArrowUp'), go('ArrowUp')], ['naming-q', '딥블루', '실버', '실버']);
    assert.deepEqual([go('ArrowDown'), go('ArrowRight'), go('ArrowLeft'), go('ArrowRight')], ['딥블루', 'naming-q', 'naming-q', 'naming-q']);
    go('ArrowDown');
    globalThis.document.activeElement.click();
    await page.settle();
    assert.deepEqual(page.sends().map(c => c.body.model_id), [8]);
  });
  // 치기만 하고 아직 안 찾은 글이면 ↓는 그 글을 찾아요. 앞 글의 목록으로 가면 친 것과 다른 모델이 붙어요.
  await withNaming(start, async (page, dlg, { go }) => {
    await page.settle();
    const query = dlg.querySelector('#naming-q');
    const asked = () => page.calls.filter(c => c.path.startsWith('/models?')).map(c => decodeURIComponent(c.path.slice(10)));
    page.type(query, '크림');
    assert.equal(go('ArrowDown', 'ArrowDown'), 'naming-q');
    assert.deepEqual(asked(), ['아이폰 17 프로', '크림']);
    await page.settle();
    assert.equal(go('ArrowDown'), '고르기');
    // 위의 후보는 찾은 것과 상관없어서 ↑로 바로 가요.
    query.focus();
    page.type(query, '민트');
    assert.deepEqual([go('ArrowUp'), go('ArrowDown', 'ArrowDown'), asked().slice(2)], ['딥블루', 'naming-q', ['민트']]);
  });
});

test('naming_shows_a_model_once', async () => {
  // 위의 단추에 있는 모델이 아래 표에 또 나오면 무엇이 다른지 헷갈려요. 사람이 찾으면 다 보여요.
  const found = [{ model_name: 'SM-T001N', pet_name: '가상폰 A', capacity: null, colours: [{ model_id: 7, colour: '블랙' }, { model_id: 9, colour: '화이트' }] }];
  const unit = { name_text: '가상폰 A', app_model: { model: '가상폰 A', colour: null, capacity: null } };
  await withNaming({ unit, hints: { candidates: [HIT_A], suggest: null, pet_name: null, warn: null }, found }, async (page, dlg) => {
    await page.settle();
    const rows = () => dlg.querySelector('.naming-results').querySelectorAll('tr').map(tr => tr.children[0].textContent);
    assert.deepEqual(rows(), ['SM-T001N · 가상폰 A · 화이트']);
    // 창을 연 Enter를 아직 누르고 있어도 찾은 것이 아니에요.
    pressEnter(dlg.querySelector('#naming-q'), { repeat: true });
    await page.settle();
    assert.equal(rows().length, 1);
    await page.click(page.button('찾기', dlg));
    await page.settle();
    assert.deepEqual(rows(), ['SM-T001N · 가상폰 A · 블랙', 'SM-T001N · 가상폰 A · 화이트']);
  });
});

test('naming_asks_once_for_the_phones_with_the_same_text', async () => {
  // 'S26 블랙'처럼 다 적지 않은 글은 기억하지 않아요. 그래도 '1가지 · 5대'라고 세어 놓고 말없이 한 대만 붙이면 다섯 번을 해야 해요.
  const unit = { name_text: 'S26 블랙', app_model: { model: 'S26', colour: '블랙', capacity: null } };
  const hints = { candidates: [HIT_A], suggest: null, pet_name: null, warn: null };
  const answer = (sent, model_id = 7) => ({
    status: 200,
    data: { model_id, saved_keys: [], applied_unit_ids: sent.same ? [1, 2, 3] : [1], same_text_unit_ids: sent.same ? [] : [2, 3], same_text_model_id: null },
  });
  const first = { model_id: 7, rebind: false, was: BLANK };
  const rest = { model_id: 7, rebind: false, same: true, same_text_model_id: null, was: { model_id: 7, state: 'pending' } };
  await withNaming({ unit, hints, bind: answer }, async (page, dlg, { press, say }) => {
    await page.settle();
    await press('블랙');
    // 후보를 고른 Enter가 두 번 눌려도 대답한 것이 아니에요. 기다렸다 누르면 '예'예요.
    const yes = globalThis.document.activeElement;
    assert.deepEqual([yes.textContent, pressEnter(yes)], ['예', true]);
    yes.dispatchEvent({ type: 'keydown', key: ' ' });
    assert.equal(globalThis.document.activeElement, yes, '창의 단추는 스페이스로도 눌러요');
    assert.equal(await say('예'), '같은 글의 폰이 2대 더 있어요. 3대에 모두 붙일까요?');
    assert.deepEqual(page.sends().map(c => c.body), [first, rest]);
    assert.deepEqual([page.toasts(), page.dialog()], [['3대에 이름을 붙였어요'], null]);
  });
  await withNaming({ unit, hints, bind: answer }, async (page, dlg, { press, say }) => {
    await page.settle();
    await press('블랙');
    await say('아니요');
    assert.deepEqual([page.sends().length, page.toasts(), page.dialog()], [1, ['1대에 이름을 붙였어요'], null]);
  });
  // 나머지를 못 붙였으면 한 대는 붙었다고 말해요.
  await withNaming({ unit, hints, bind: sent => (sent.same ? BUSY : answer(sent)) }, async (page, dlg, { press, say }) => {
    await page.settle();
    await press('블랙');
    await say('예');
    assert.deepEqual([page.toasts(), page.dialog()], [['1대에 이름을 붙였어요 · 나머지 2대에는 못 붙였어요: 잠깐 뒤 다시 해 주세요'], null]);
  });
  // 새로 만든 모델이면 나머지에는 그 모델을 붙여요(또 만들지 않아요).
  await withNaming({ unit, bind: sent => answer(sent, 55) }, async (page, dlg, at) => {
    await page.settle();
    page.type(at.cell('name'), 'SM-T009N');
    await at.press('만들고 붙이기');
    await at.say('예');
    assert.deepEqual(page.sends().map(c => [c.body.new?.model_name, c.body.model_id, c.body.was]), [['SM-T009N', undefined, BLANK], [undefined, 55, { model_id: 55, state: 'pending' }]]);
  });
});

test('renaming_asks_about_the_phones_that_had_the_same_name', async () => {
  // 'S26 블랙' 다섯 대에 한 번에 잘못 붙인 이름을 한 대에서 고치면, 나머지 네 대는 묻지도 말하지도 않고 틀린 채로 [확인]됐어요.
  const bind = sent => ({
    status: 200,
    data: sent.same ? { model_id: 7, applied_unit_ids: [1, 2, 3, 4, 5], same_text_unit_ids: [], same_text_model_id: null }
      : { model_id: 7, applied_unit_ids: [1], same_text_unit_ids: [2, 3, 4, 5], same_text_model_id: 8 },
  });
  const start = { unit: { name_text: 'S26 블랙', model: MODEL_B }, hints: { candidates: [HIT_A], suggest: null, pet_name: null, warn: null }, bind };
  await withNaming(start, async (page, dlg, { press, say }) => {
    await page.settle();
    await press('블랙');
    // 이미 붙은 이름을 덮는 것이라, 이름 없는 폰에 붙일 때와 다르게 커서는 [아니요]예요.
    assert.equal(globalThis.document.activeElement.textContent, '아니요');
    assert.equal(await say('예'), '같은 글의 폰 4대도 지금 같은 모델이에요. 5대를 모두 바꿀까요?');
    assert.deepEqual(page.sends().map(c => c.body), [
      { model_id: 7, rebind: false, was: { model_id: 8, state: 'pending' } },
      { model_id: 7, rebind: false, same: true, same_text_model_id: 8, was: { model_id: 7, state: 'pending' } },
    ]);
    assert.deepEqual([page.toasts(), page.dialog()], [['5대에 이름을 붙였어요'], null]);
  });
  await withNaming(start, async (page, dlg, { press, say }) => {
    await page.settle();
    await press('블랙');
    await say('아니요');
    assert.deepEqual([page.sends().length, page.toasts(), page.dialog()], [1, ['1대에 이름을 붙였어요 · 같은 글의 폰 4대는 그대로예요'], null]);
  });
});

test('naming_says_how_many_phones_of_the_barcode_it_left_alone', async () => {
  // [확인]한 재고와 다른 묶음의 폰에는 표시가 안 보여서, 말하지 않으면 틀린 이름이 남은 줄 몰라요.
  const hints = { candidates: [HIT_A], suggest: null, pet_name: null, warn: null };
  const one = { model_id: 7, saved_keys: [], applied_unit_ids: [1], same_text_unit_ids: [], same_text_model_id: null };
  const more = { ...one, same_text_unit_ids: [2, 3], same_text_model_id: 8, gtin_kept: 2 };
  const kept = n => ` · 같은 바코드의 ${n}대는 안 바꿨어요. 상자를 보고 이름을 확인해 주세요`;
  const said = async (first, rest, word) => {
    let toasts;
    const bind = sent => (sent.same ? rest : { status: 200, data: first });
    await withNaming({ unit: { model: MODEL_B }, hints, bind }, async (page, dlg, { press, say }) => {
      await page.settle();
      await press('블랙');
      if (word) await say(word);
      toasts = page.toasts();
    });
    return toasts;
  };
  assert.deepEqual(await said({ ...one, gtin_kept: 2 }), [`1대에 이름을 붙였어요${kept(2)}`]);
  // 글이 같은 폰까지 바꾸고 나면 남은 수는 나중 답의 것이에요.
  const all = { ...one, applied_unit_ids: [1, 2, 3] };
  assert.deepEqual(await said(more, { status: 200, data: { ...all, gtin_kept: 1 } }, '예'), [`3대에 이름을 붙였어요${kept(1)}`]);
  assert.deepEqual(await said(more, { status: 200, data: all }, '예'), ['3대에 이름을 붙였어요']);
  assert.deepEqual(await said(more, null, '아니요'), [`1대에 이름을 붙였어요 · 같은 글의 폰 2대는 그대로예요${kept(2)}`]);
  assert.deepEqual(await said(more, BUSY, '예'), [`1대에 이름을 붙였어요 · 나머지 2대에는 못 붙였어요: 잠깐 뒤 다시 해 주세요${kept(2)}`]);
});

test('naming_asks_before_changing_what_someone_else_named', async () => {
  // 창을 연 사이 옆 사람이 이름을 붙였거나 확인했는데 말없이 바꾸면, 확인이 끝난 재고의 모델이 바뀌어요.
  const question = '그사이 다른 사람이 확인까지 했어요. 지금 모델은 SM-T002N 화이트예요. 바꿀까요?';
  const now = { model_id: 8, state: 'stock' };
  const bound = { status: 409, data: { error: { code: 'key_bound', message: '이 바코드는 지금 SM-T002N 화이트예요. 바꿀까요?' } } };
  const bind = sent => {
    if (sent.was.model_id !== 8) return { status: 409, data: { error: { code: 'changed', message: question, now } } };
    return sent.rebind ? { status: 200, data: { model_id: 7, applied_unit_ids: [1], same_text_unit_ids: [] } } : bound;
  };
  const start = { unit: CODE_UNIT, hints: { ...CODE_HINTS, candidates: [HIT_A] }, bind };
  await withNaming(start, async (page, dlg, { press, say }) => {
    await page.settle();
    await press('블랙');
    // 후보를 고른 Enter가 두 번 눌리면 물음을 보기도 전에 '아니요'가 돼요.
    const no = globalThis.document.activeElement;
    assert.deepEqual([no.textContent, pressEnter(no)], ['아니요', true]);
    assert.equal(await say('예'), question);
    assert.equal(await say('예'), '이 바코드는 지금 SM-T002N 화이트예요. 바꿀까요?');
    assert.deepEqual(page.sends().map(c => c.body), [
      { model_id: 7, rebind: false, was: BLANK }, { model_id: 7, rebind: false, was: now }, { model_id: 7, rebind: true, was: now },
    ]);
    assert.deepEqual([page.toasts(), page.dialog()], [['1대에 이름을 붙였어요'], null]);
  });
  // '아니요'면 그대로 두고, 옆 사람이 붙인 이름이 보이게 다시 읽어요.
  let theirs = {};
  await withNaming({ ...start, later: () => theirs }, async (page, dlg, { press, say }) => {
    await page.settle();
    theirs = { model: MODEL_B };
    const before = page.calls.filter(c => c.path === '/batches/b-1').length;
    await press('블랙');
    await say('아니요');
    assert.deepEqual([page.sends().length, page.toasts(), page.dialog()], [1, [], null]);
    assert.equal(page.calls.filter(c => c.path === '/batches/b-1').length, before + 1);
    assert.ok(page.root.querySelector('tr[data-unit="1"]').textContent.includes('SM-T002N'));
  });
});

test('naming_asks_whose_product_barcode_it_is', async () => {
  // 상품 바코드만 다른 모델의 것이면 답이 둘이에요: 잘못 기억한 바코드면 옮기고, 옆 상자의 바코드면 이 폰의 이름만 붙여요.
  const question = '이 상품 바코드는 지금 SM-T002N 화이트로 기억돼 있어요. 이 상자의 바코드가 맞으면 [바코드도 바꾸기], 옆 상자의 것이면 [이 폰만 이름 붙이기]를 눌러 주세요';
  const mine = { status: 409, data: { error: { code: 'key_bound', gtin_only: true, message: question } } };
  const label = { status: 409, data: { error: { code: 'key_bound', message: '이 바코드는 지금 SM-T003N 블랙이에요. 바꿀까요?' } } };
  const named = { status: 200, data: { model_id: 7, applied_unit_ids: [1], same_text_unit_ids: [] } };
  const bind = sent => (!sent.gtin ? mine : sent.gtin === 'leave' && !sent.rebind ? label : named);
  const start = { unit: CODE_UNIT, hints: { ...CODE_HINTS, candidates: [HIT_A] }, bind };
  const body = { model_id: 7, rebind: false, was: BLANK };
  await withNaming(start, async (page, dlg, { press, say }) => {
    await page.settle();
    await press('블랙');
    // 모르고 누른 Enter가 다른 폰의 바코드를 옮기면 안 돼요.
    const here = globalThis.document.activeElement;
    assert.deepEqual([here.textContent, pressEnter(here)], ['이 폰만 이름 붙이기', true]);
    assert.equal(await say('이 폰만 이름 붙이기'), question);
    // 제 라벨의 코드도 다른 모델에 붙어 있으면 그것은 따로 물어요.
    assert.equal(await say('예'), label.data.error.message);
    assert.deepEqual(page.sends().map(c => c.body), [body, { ...body, gtin: 'leave' }, { ...body, gtin: 'leave', rebind: true }]);
    assert.deepEqual([page.toasts(), page.dialog()], [['1대에 이름을 붙였어요'], null]);
  });
  await withNaming(start, async (page, dlg, { press, say }) => {
    await page.settle();
    await press('블랙');
    await say('바코드도 바꾸기');
    assert.deepEqual(page.sends().map(c => c.body), [body, { ...body, gtin: 'move' }]);
    assert.equal(page.dialog(), null);
  });
  // [취소]면 아무것도 안 하고 창에 남아요.
  await withNaming(start, async (page, dlg, { press, say }) => {
    await page.settle();
    await press('블랙');
    await say('취소');
    assert.deepEqual([page.sends().length, page.toasts(), page.dialog()], [1, [], dlg]);
  });
});

test('naming_asks_before_a_model_of_another_galaxy', async () => {
  const question = '번호 바코드는 SM-S942인데 SM-A175 모델을 골랐어요. 그래도 붙일까요?';
  const bind = sent => (sent.other_code ? { status: 200, data: { model_id: 7, applied_unit_ids: [1], same_text_unit_ids: [] } }
    : { status: 409, data: { error: { code: 'code_differs', message: question } } });
  const start = { unit: CODE_UNIT, hints: { ...CODE_HINTS, candidates: [HIT_A] }, bind };
  const body = { model_id: 7, rebind: false, was: BLANK };
  await withNaming(start, async (page, dlg, { press, say }) => {
    await page.settle();
    await press('블랙');
    assert.equal(globalThis.document.activeElement.textContent, '아니요');
    assert.equal(await say('아니요'), question);
    assert.deepEqual([page.sends().length, page.toasts(), page.dialog()], [1, [], dlg], '다른 모델을 고를 수 있게 창에 남아요');
    await press('블랙');
    await say('예');
    assert.deepEqual(page.sends().map(c => c.body), [body, body, { ...body, other_code: true }]);
    assert.equal(page.dialog(), null);
  });
});

test('naming_says_when_the_phone_is_gone', async () => {
  // 그사이 빼거나 반려한 폰이면 이 창에서 할 수 있는 것이 없어요. '지금 상태에서는 할 수 없어요'만 말하고 창에 남아 있었어요.
  const cases = [
    [{ state: 'pending' }, { state: 'rejected' }, 409, 'bad_state', '빼거나 반려했어요'],
    [{ state: 'pending' }, { state: 'rejected' }, 404, 'not_found', '빼거나 반려했어요'],
    [{ state: 'stock' }, { state: 'transit' }, 409, 'bad_state', '옮기거나 내보냈어요'],
    [{ state: 'out', confirmed: false }, { confirmed: true }, 409, 'bad_state', '확인했어요'], // 확인 전에 팔린 폰
  ];
  for (const [first, then, status, code, what] of cases) {
    let now = {};
    const bind = () => {
      now = then;
      return { status, data: { error: { code, message: '지금 상태에서는 할 수 없어요' } } };
    };
    const start = { unit: { ...CODE_UNIT, ...first }, hints: { ...CODE_HINTS, candidates: [HIT_A] }, bind, later: () => now };
    await withNaming(start, async (page, dlg, { press }) => {
      await page.settle();
      await press('블랙');
      assert.deepEqual([page.dialog(), page.toasts()], [null, [`그사이 다른 사람이 이 폰을 ${what}. 묶음을 다시 읽었어요`]], `${first.state} ${code}`);
      assert.ok(page.button('이름 붙이기') === undefined, '못 붙이는 폰에 [이름 붙이기]가 남아 있어요');
    });
  }
});

test('naming_says_why_where_it_can_be_seen', async () => {
  // 못 붙인 까닭이 찾은 표 아래, 창 맨 밑에 있어서 눌러도 아무 일도 없는 것처럼 보였어요.
  await withNaming({ unit: CODE_UNIT, hints: { ...CODE_HINTS, candidates: [HIT_A] }, bind: () => BUSY }, async (page, dlg, { press, error }) => {
    await page.settle();
    await press('블랙');
    assert.equal(error(), '잠깐 뒤 다시 해 주세요');
    const order = dlg.all();
    const at = sel => order.indexOf(dlg.querySelector(sel));
    assert.ok(at('p.error') < at('.naming-similar') && at('p.error') < at('.naming-results'), '까닭이 후보와 표보다 아래에 있어요');
  });
  // 아래로 내려가 '새로 만들기'를 채우는 중에도 까닭이 보이고, 찾은 것이 많아도 그 칸들이 밀려나지 않아요.
  const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  const rule = sel => css.slice(css.indexOf(`${sel} {`)).split('}')[0];
  assert.match(rule('dialog.naming .naming-say'), /position: sticky; top: -20px/);
  assert.match(rule('.naming-results'), /max-height: \d+px; overflow-y: auto/);
});

test('batch_opens_with_the_cursor_on_what_to_press_next', async () => {
  // 묶음을 열거나 [다음 묶음]으로 오면 커서가 아무 데도 없어서, 볼 것이 없는 묶음도 마우스로 [확인]을 찾아야 했어요.
  const { renderBatch } = await import('../view-batch.js');
  const here = () => globalThis.document.activeElement;
  const open = (batch, work, before = () => {}) => withClock(later => withPage(liveBatch(() => batch, () => { throw new Error('보내는 요청이 없어야 해요'); }), async page => {
    before(page);
    await renderBatch(page.root, BATCH_CTX);
    await page.settle();
    const bar = page.root.querySelector('.batch-bar');
    work({ later, name: bar.querySelector('.name-next'), confirm: bar.querySelector('button.primary') });
  }));
  const ready = pendingBatch([pendingUnit(1, MODEL_A)]);
  await open(ready, ({ later, confirm }) => {
    assert.equal(here(), confirm);
    // 묶음을 연 Enter가 두 번 눌리거나 아직 눌려 있어도, 이 화면에서 상자를 찍어도 확인되지 않아요.
    assert.equal(pressEnter(confirm), true);
    later(600);
    assert.equal(pressEnter(confirm, { repeat: true }), true);
    for (const key of '1234567') {
      confirm.dispatchEvent({ type: 'keydown', key });
      later(8);
    }
    assert.equal(pressEnter(confirm), true, '찍개의 Enter로 확인했어요');
    later(600);
    assert.equal(pressEnter(confirm), false, '사람이 누른 Enter까지 막았어요');
    // 화면을 내리려고 누른 스페이스로 확인되지 않아요. 커서를 떼면 브라우저가 원래대로 화면을 내려요.
    confirm.dispatchEvent({ type: 'keydown', key: ' ' });
    assert.equal(here(), null, '스페이스가 [확인]을 눌러요');
  });
  // 사람이 떠났다가 돌아온 단추는 여느 단추라 스페이스로도 눌러요. 다른 창에 다녀온 것은 커서를 옮긴 것이 아니에요.
  await open(ready, ({ confirm }) => {
    confirm.dispatchEvent({ type: 'blur' }); // 다른 창으로 가도 activeElement는 그대로예요.
    assert.equal(pressEnter(confirm), true, '다른 창에 다녀오니 두 번 눌린 Enter로 확인했어요');
    new FakeNode('button').focus();
    confirm.focus();
    confirm.dispatchEvent({ type: 'keydown', key: ' ' });
    assert.equal(here(), confirm, '돌아온 단추에서 스페이스가 커서만 떼요');
    assert.equal(pressEnter(confirm), false);
  });
  const said = { name_text: 'S26 블랙', via: 'paste' };
  await open(pendingBatch([pendingUnit(1, null, said)], { to_name: [[1]], confirm_blockers: ['model_missing'] }), ({ name }) => assert.equal(here(), name));
  // [확인]이 막혀 있으면 가지 않고, 다른 칸(화면 위의 번호 찾기)을 치고 있으면 빼앗지 않아요.
  await open(pendingBatch([pendingUnit(1, MODEL_A)], { confirm_blockers: ['supplier_missing'] }), () => assert.equal(here(), globalThis.document.body));
  const box = new FakeNode('input');
  await open(ready, () => assert.equal(here(), box), page => {
    page.body.appendChild(box);
    box.focus();
  });
});

/**
 * 두 가지 글의 폰 네 대(1 · 2번 '갤럭시 가상폰 블랙', 3 · 4번 'UIP18PR-256 실버')에 이름을 붙이는 화면에서 work를 해요. 진짜 서버(t103)와
 * 같게, 용량까지 다 적은 3 · 4번은 한 대에 붙이면 저절로 다 붙고, 1 · 2번은 나머지를 알려만 주고 물은 뒤(same)에 붙여요. blockers는 이름
 * 말고 [확인]을 막는 것이에요.
 */
async function withFourToName(work, blockers = []) {
  const { renderBatch } = await import('../view-batch.js');
  const said = { 1: '갤럭시 가상폰 블랙', 2: '갤럭시 가상폰 블랙', 3: 'UIP18PR-256 실버', 4: 'UIP18PR-256 실버' };
  const made = { ...MODEL_A, model_id: 31, model_name_id: 9, model_name: 'UIP18PR-256', pet_name: null, colour: '실버', capacity: '256G' };
  let left = [1, 2, 3, 4];
  const model = id => (left.includes(id) ? null : id < 3 ? MODEL_A : made);
  const kinds = () => [[1, 2], [3, 4]].map(ids => ids.filter(id => left.includes(id))).filter(ids => ids.length);
  const now = () => pendingBatch(
    [1, 2, 3, 4].map(id => pendingUnit(id, model(id), { name_text: said[id], app_model: { model: said[id].split(' ')[0], colour: said[id].split(' ').pop(), capacity: id < 3 ? null : '256GB' }, via: 'paste', read: 'manual' })),
    { to_name: kinds(), confirm_blockers: [...blockers, ...(left.length ? ['model_missing'] : [])] });
  const send = (method, path, sent) => {
    const id = Number((/^\/units\/(\d)\/model$/.exec(path) || [])[1]);
    if (method !== 'POST' || !id) throw new Error(`모르는 요청이에요: ${method} ${path}`);
    const others = left.filter(x => x !== id && said[x] === said[id]);
    const named = [id, ...(id > 2 || sent.same ? others : [])];
    left = left.filter(x => !named.includes(x));
    return { status: 200, data: { model_id: model(id).model_id, saved_keys: [], applied_unit_ids: named, same_text_unit_ids: others.filter(x => !named.includes(x)) } };
  };
  const route = liveBatch(now, send);
  await withClock(later => withPage((method, path, sent) => {
    const id = Number((/^\/units\/(\d)\/model$/.exec(path) || [])[1]);
    if (method === 'GET' && id) {
      const found = id < 3 ? { candidates: [HIT_A], suggest: null } : { candidates: [], suggest: { model_name: 'UIP18PR-256', colour: '실버' } };
      return { status: 200, data: { ...found, pet_name: null, warn: null } };
    }
    if (method === 'GET' && path.startsWith('/models?')) return { status: 200, data: { model_names: [] } };
    return route(method, path, sent);
  }, async page => {
    await renderBatch(page.root, BATCH_CTX);
    await page.settle();
    await work(page, {
      later,
      /** 떠 있는 이름 붙이기 창에서 붙여요: 비슷한 모델이 있으면 그 색을 누르고(같은 글에도 붙일지 물으면 answer), 없으면 채워진 대로 새로 만들어요. */
      pick: async (answer = '예') => {
        const dlg = page.dialog();
        await page.settle();
        page.click(dlg.querySelector('.it-cand-row button') ?? page.button('만들고 붙이기', dlg));
        await page.settle();
        const ask = page.body.children.filter(el => el.tag === 'dialog' && el !== dlg).pop();
        if (ask) page.click(page.button(answer, ask));
        await page.settle();
      },
      /** 창이 닫히고 알림이 뜬 때(묶음은 아직 다시 읽는 중이에요) fn을 해요. */
      whenClosed: fn => {
        page.body.appendChild = child => {
          if (child.attrs.class === 'toast') fn();
          return FakeNode.prototype.appendChild.call(page.body, child);
        };
      },
    });
  }));
}

test('naming_goes_on_to_the_next_text_and_ends_at_confirm', async () => {
  await withFourToName(async (page, { later, pick }) => {
    const next = () => page.root.querySelector('.batch-bar .name-next');
    const here = () => globalThis.document.activeElement;
    // 표를 훑지 않아도 위의 단추로 첫 글의 창이 열려요.
    assert.equal(next().textContent, '다음 이름 붙이기 (갤럭시 가상폰 블랙 2대)');
    await page.click(next());
    assert.equal(page.dialog().children[0].textContent, '이름 붙이기 · T000001');
    await pick();
    assert.deepEqual(page.toasts(), ['2대에 이름을 붙였어요']);
    assert.equal(next().textContent, '다음 이름 붙이기 (UIP18PR-256 실버 2대)');
    assert.equal(here(), next(), '다음 글의 단추로 가지 않았어요');
    // 앞 창을 끝낸 Enter가 두 번 눌리거나 아직 눌려 있어도 다음 창이 저절로 열리지 않아요.
    assert.equal(pressEnter(here()), true);
    later(600);
    assert.equal(pressEnter(here(), { repeat: true }), true);
    assert.equal(pressEnter(here()), false, '기다렸다 누른 Enter까지 막았어요');
    await page.click(next());
    assert.equal(page.dialog().children[0].textContent, '이름 붙이기 · T000003');
    await pick();
    // 다 붙였으면 [확인]이고, 여기서도 이어 눌린 Enter로 확인되지 않아요.
    assert.equal(next(), null);
    assert.equal(here(), page.root.querySelector('.batch-bar button.primary'));
    assert.equal(here().disabled, false);
    assert.equal(pressEnter(here()), true);
    later(600);
    assert.equal(pressEnter(here()), false);
    assert.equal(page.sends().length, 3, "'갤럭시 가상폰 블랙'은 물은 뒤 한 번 더 보내요");
  });
  // 한 대만 붙였으면 남은 폰의 이름을 이어서 붙여요.
  await withFourToName(async (page, { pick }) => {
    await page.click(page.root.querySelector('.batch-bar .name-next'));
    await pick('아니요');
    assert.deepEqual(page.toasts(), ['1대에 이름을 붙였어요']);
    assert.equal(page.root.querySelector('.batch-bar .name-next').textContent, '다음 이름 붙이기 (갤럭시 가상폰 블랙 1대)');
  });
});

test('naming_leaves_no_button_to_press_again_while_it_rereads', async () => {
  // 창이 닫히면 브라우저가 연 단추로 초점을 돌려줘요. 묶음을 다시 읽는 사이 두 번 눌린 Enter가 그 단추를 또 누르면 같은 창이 다시 떠요.
  await withFourToName(async (page, { pick, whenClosed }) => {
    const opener = page.root.querySelector('.batch-bar .name-next');
    await page.click(opener);
    page.dialog().close = () => opener.focus();
    let seen;
    whenClosed(() => { seen = globalThis.document.activeElement; });
    await pick();
    assert.equal(seen, null);
  });
});

test('naming_does_not_move_to_a_blocked_confirm_or_steal_the_typing', async () => {
  // [확인]이 아직 막혀 있으면 가지 않고, 그사이 다른 칸을 치고 있으면 커서를 빼앗지 않아요.
  await withFourToName(async (page, { pick, whenClosed }) => {
    const next = () => page.root.querySelector('.batch-bar .name-next');
    const cost = page.root.querySelector('#u4-cost');
    await page.click(next());
    whenClosed(() => {
      cost.focus();
      page.type(cost, '31');
    });
    await pick();
    assert.equal(globalThis.document.activeElement, cost);
    assert.equal(cost.value, '31');
    whenClosed(() => {});
    globalThis.document.activeElement = null;
    await page.click(next());
    await pick();
    assert.equal(page.root.querySelector('.batch-bar button.primary').disabled, true);
    assert.equal(page.root.contains(globalThis.document.activeElement), false, '막힌 [확인]으로 갔어요');
  }, ['supplier_missing']);
});

/** 그사이 달라진 폰에 서버가 하는 답(409). 진짜 답의 모양은 t24가 봐요. */
const CHANGED = { status: 409, data: { error: { code: 'changed', message: '그사이 다른 사람이 바꿨어요. 다시 열어서 봐 주세요' } } };

/**
 * 확인 대기 폰 네 대(1234567 · 1234568 · 1234569 · QW3RT5YU8P, 입고가는 costs)의 묶음에서 work를 해요. 입고가를 고친 것은 server에 남고,
 * 화면이 알던 값(was)과 다르면 진짜 서버처럼 안 바꿔요. server의 값을 바로 고치면 옆 사람이 고친 것이에요.
 *  - fail(폰 번호): 그 폰만 503. lost(폰 번호나 'confirm'): 저장은 되고 답만 끊겨요. gone(폰 번호): 뺀 폰.
 *  - cut: lost나 [확인] 뒤로는 아무 데도 안 닿아요(off가 참이 돼요). done: [확인]한 묶음, again이면 또 확인할 것이 있어요.
 *  - wait는 고친 답을, hold는 다시 읽는 답을 붙들어 둬요.
 */
async function withCosts(costs, work) {
  const { renderBatch } = await import('../view-batch.js');
  const server = { costs: [...costs], fail: null, lost: null, cut: false, off: false, wait: null, hold: null, gone: null, done: false, again: false };
  const row = i => pendingUnit(i + 1, null, {
    number: ['1234567', '1234568', '1234569', 'QW3RT5YU8P'][i], cost: server.costs[i],
    state: server.gone === i + 1 ? 'rejected' : server.done ? 'stock' : 'pending',
  });
  const now = () => pendingBatch([0, 1, 2, 3].map(row), server.done ? { state: 'confirmed', confirm_blockers: server.again ? [] : ['not_pending'] } : {});
  const live = liveBatch(now, async (method, path, sent) => {
    if (method === 'POST' && path === '/batches/b-1/confirm') {
      server.done = true;
      server.off = server.cut;
      if (server.lost === 'confirm') throw new TypeError('끊김');
      return { status: 200, data: { state: 'confirmed', stock_count: 4, sold_count: 0, cost_wait_count: 0 } };
    }
    const id = Number((/^\/units\/(\d)$/.exec(path) || [])[1]);
    if (method !== 'PATCH' || !id) throw new Error(`모르는 요청이에요: ${method} ${path}`);
    if (server.wait) await server.wait;
    if (server.fail === id) return BUSY;
    const { cost, state } = row(id - 1);
    if (state === 'rejected') return { status: 409, data: { error: { code: 'bad_state', message: '지금 상태에서는 할 수 없어요' } } };
    if (sent.was && (sent.was.cost !== cost || sent.was.state !== state)) return CHANGED;
    server.costs[id - 1] = sent.cost;
    if (server.lost === id) {
      server.off = server.cut;
      throw new TypeError('끊김');
    }
    return { status: 200, data: row(id - 1) };
  });
  const route = async (method, path, sent) => {
    if (server.off) throw new TypeError('끊김');
    if (method === 'GET' && server.hold) await server.hold;
    return live(method, path, sent);
  };
  await withPage(route, async page => {
    let unsaved = () => 0;
    await renderBatch(page.root, { ...BATCH_CTX, setLeave: fn => { unsaved = fn; } });
    await page.settle();
    const note = () => page.root.querySelector('.batch-bar .cost-note');
    const back = () => page.button('되돌리기', note());
    await work(page, server, {
      /** 그 폰의 입고가 칸에 커서를 두고 글을 붙여요 → 브라우저가 넣지 않게 막았는지. */
      paste: async (id, text) => {
        const box = page.root.querySelector(`#u${id}-cost`);
        box.focus();
        let stopped = false;
        box.dispatchEvent({ type: 'paste', clipboardData: { getData: () => text }, preventDefault: () => { stopped = true; } });
        await page.settle();
        return stopped;
      },
      /** 떠 있는 물음에 대답하고 물었던 글을 돌려줘요. */
      say: async answer => {
        const ask = page.dialog();
        await page.click(page.button(answer, ask));
        await page.settle();
        return ask.children[0].textContent;
      },
      sent: () => page.sends().map(c => [Number(c.path.split('/').pop()), c.body.cost]),
      shown: () => [1, 2, 3, 4].map(id => page.root.querySelector(`#u${id}-cost`).value),
      note,
      back,
      takeBack: async () => {
        await page.click(back());
        await page.settle();
      },
      confirm: () => page.root.querySelector('.batch-bar button.primary'),
      /** 메뉴로 떠나거나 창을 닫을 때 물을, 아직 안 넣은 수. */
      unsaved: () => unsaved(),
    });
  });
}

test('cost_sheet_paste_puts_by_number_after_asking_and_takes_back', async () => {
  await withCosts([null, null, 800000, null], async (page, server, { paste, say, sent, shown, note, takeBack, confirm }) => {
    assert.equal(await paste(2, 'QW3RT5YU8P\t1500000\n1234569\t900000\n7654321\t910000\n'), true);
    assert.deepEqual(sent(), [], '묻기 전에 보냈어요');
    assert.equal(await say('예'), '이미 적힌 1대의 입고가도 바꿀까요?');
    assert.deepEqual(sent(), [[4, 1500000], [3, 900000]]);
    assert.deepEqual(page.sends().map(c => c.body.was), [{ cost: null, state: 'pending' }, { cost: 800000, state: 'pending' }]);
    assert.deepEqual(shown(), ['', '', '900000', '1500000']);
    assert.ok(note().textContent.startsWith('2대에 넣었어요 · 이 묶음에 없는 번호 1개(7654321)'), note().textContent);
    assert.equal(confirm().disabled, false);
    // [되돌리기]는 넣기 전의 값으로. 그 뒤에 손으로 고친 칸은 두어요.
    const box = page.root.querySelector('#u3-cost');
    page.type(box, '905000');
    box.dispatchEvent({ type: 'change' });
    await page.settle();
    await takeBack();
    assert.deepEqual(server.costs, [null, null, 905000, null]);
    assert.deepEqual(shown(), ['', '', '905000', '']);
    assert.equal(note(), null);
    assert.deepEqual(page.toasts(), ['1대의 입고가를 되돌렸어요 · 그사이 바뀐 1대는 그대로 뒀어요']);
  });
});

test('cost_sheet_paste_asks_with_what_the_server_has_now', async () => {
  // 묶음을 열어 둔 사이 옆 사람이 넣은 입고가는 화면에 없어요. 다시 읽고 나서 물어야 말없이 덮지 않아요.
  await withCosts([null, null, null, null], async (page, server, { paste, say, sent, shown }) => {
    server.costs[1] = 800000;
    await paste(1, '900000\n910000');
    assert.deepEqual([sent(), shown()], [[], ['', '800000', '', '']], '물을 때는 지금 값이 보여야 해요');
    assert.equal(await say('아니요'), '이미 적힌 1대의 입고가도 바꿀까요?');
    assert.deepEqual([sent(), page.toasts()], [[], ['입고가를 넣지 않았어요']]);
    // 붙이기 전에 옆 사람이 그 폰을 뺐으면 그 아래가 한 칸씩 밀려요.
    server.gone = 2;
    await paste(1, '900000\n910000');
    assert.equal(await say('닫기'), '입고가를 하나도 넣지 않았어요');
    // 붙인 칸의 폰이 그사이 빠졌으면 그렇다고 말해요.
    server.gone = 1;
    await paste(1, '900000\n910000');
    assert.deepEqual([page.dialog(), sent()], [null, []]);
    assert.equal(page.root.querySelector('.cost-note').textContent, '입고가를 넣지 못했어요: 그사이 이 폰이 빠졌어요. 다른 칸에 다시 붙여 주세요');
  });
});

test('cost_sheet_paste_keeps_what_someone_else_changes_while_it_saves', async () => {
  await withCosts([null, null, null, null], async (page, server, { paste, sent, shown, note }) => {
    const late = heldAnswer();
    server.wait = late.wait;
    await paste(1, '900000\n910000\n920000');
    server.costs[1] = 250000; // 옆 사람이 먼저 넣었어요.
    server.wait = null;
    late.give();
    await page.settle();
    assert.deepEqual(sent(), [[1, 900000], [2, 910000], [3, 920000]]);
    assert.deepEqual([server.costs, shown()], [[900000, 250000, 920000, null], ['900000', '250000', '920000', '']]);
    assert.ok(note().textContent.startsWith('2대에 넣었어요 · 그사이 바뀐 1대는 그대로 뒀어요되돌리기'), note().textContent);
  });
  // 넣는 사이 옆 사람이 뺀 폰에서 멈추지 않아요.
  await withCosts([null, null, null, null], async (page, server, { paste, note }) => {
    const late = heldAnswer();
    server.wait = late.wait;
    await paste(1, '900000\n910000\n920000');
    server.gone = 2;
    server.wait = null;
    late.give();
    await page.settle();
    assert.deepEqual(server.costs, [900000, null, 920000, null]);
    assert.ok(note().textContent.startsWith('2대에 넣었어요 · 그사이 바뀐 1대는 그대로 뒀어요되돌리기'), note().textContent);
  });
});

test('cost_sheet_paste_takes_back_only_what_is_still_mine', async () => {
  // 되돌리기 전에 옆 사람이 고쳤거나 [확인]했으면 이 화면은 몰라요. 말없이 지우면 돈이 틀려요.
  await withCosts([null, null, null, null], async (page, server, { paste, shown, note, takeBack }) => {
    await paste(1, '900000\n910000');
    server.costs[0] = 250000;
    await takeBack();
    assert.deepEqual([server.costs, shown()], [[250000, null, null, null], ['250000', '', '', '']]);
    assert.deepEqual([page.toasts(), note()], [['1대의 입고가를 되돌렸어요 · 그사이 바뀐 1대는 그대로 뒀어요'], null]);
  });
  await withCosts([null, null, null, null], async (page, server, { paste, shown, note, takeBack }) => {
    await paste(1, '900000\n910000');
    server.done = true;
    await takeBack();
    assert.deepEqual([server.costs, shown()], [[900000, 910000, null, null], ['900000', '910000', '', '']], '확인한 묶음의 입고가를 지웠어요');
    assert.deepEqual([page.toasts(), note()], [['되돌릴 입고가가 없어요 · 그사이 바뀐 2대는 그대로 뒀어요'], null]);
  });
  // [확인]한 뒤에 붙인 것(원가 대기를 채우는 일)은 되돌릴 수 있어요.
  await withCosts([null, null, null, null], async (page, server, { paste, takeBack }) => {
    server.done = true;
    await paste(1, '900000\n910000');
    assert.deepEqual(server.costs, [900000, 910000, null, null]);
    await takeBack();
    assert.deepEqual([server.costs, page.toasts()], [[null, null, null, null], ['2대의 입고가를 되돌렸어요']]);
  });
});

test('cost_sheet_paste_result_goes_away_when_confirmed', async () => {
  // [확인]한 뒤에도 [되돌리기]가 남아 있으면 재고의 입고가를 지워요. 옆 사람이 확인한 것도 다시 읽으면 알아요.
  await withCosts([null, null, null, null], async (page, server, { paste, note, confirm }) => {
    await paste(1, '900000\n910000');
    assert.ok(note());
    await page.click(confirm());
    await page.settle();
    assert.equal(note(), null, '확인한 묶음에 [되돌리기]가 남아 있어요');
  });
  await withCosts([null, null, null, null], async (page, server, { paste, note }) => {
    await paste(1, '900000\n910000');
    server.done = true;
    const box = page.root.querySelector('#u4-cost');
    page.type(box, '930000');
    server.fail = 4; // 다른 칸을 고치다 실패하면 묶음을 다시 읽어요.
    box.dispatchEvent({ type: 'change' });
    await page.settle();
    assert.equal(note(), null, '옆 사람이 확인한 묶음에 [되돌리기]가 남아 있어요');
  });
  // 확인 전에 팔린 폰이 남아서 다시 [확인]하는 묶음은 상태가 그대로예요.
  await withCosts([null, null, null, null], async (page, server, { paste, note, confirm }) => {
    Object.assign(server, { done: true, again: true });
    await paste(1, '900000\n910000');
    assert.ok(note());
    await page.click(confirm());
    await page.settle();
    assert.equal(Boolean(note()), false, '다시 확인한 묶음에 [되돌리기]가 남아 있어요');
  });
  // [확인]은 됐는데 다시 읽기가 끊겨도 앞에 읽은 것으로 다시 그려서 단추가 없어져요.
  await withCosts([null, null, null, null], async (page, server, { paste, note, confirm }) => {
    await paste(1, '900000\n910000');
    server.cut = true;
    await page.click(confirm());
    await page.settle();
    assert.equal(note(), null, '다시 읽기가 끊기자 [되돌리기]가 남았어요');
  });
  // [확인]의 답까지 끊기면 된 줄 몰라서 단추가 화면에 남아요. 눌러도 아무것도 바꾸지 않아요.
  await withCosts([null, null, null, null], async (page, server, { paste, note, confirm, takeBack }) => {
    await paste(1, '900000\n910000');
    Object.assign(server, { cut: true, lost: 'confirm' });
    await page.click(confirm());
    await page.settle();
    server.off = false;
    await takeBack();
    assert.deepEqual(server.costs, [900000, 910000, null, null]);
    assert.equal(note(), null, '확인한 묶음에 [되돌리기]가 또 남았어요');
  });
});

test('cost_sheet_paste_goes_down_from_the_box_in_order', async () => {
  await withCosts([null, null, null, 930000], async (page, server, { paste, say, sent, shown, note }) => {
    page.type(page.root.querySelector('#u2-cost'), '9'); // 치다 만 글 위에 붙여도 붙인 금액이 남아요.
    await paste(2, '입고가\r\n910000\r\n920000\r\n930000\r\n940000\r\n');
    // 줄이 폰보다 많으면 시트와 표가 달라요. 빠진 폰이 있으면 그 아래가 한 칸씩 틀려서 먼저 물어요.
    assert.deepEqual(sent(), []);
    assert.equal(await say('예'), '금액은 4줄인데 이 칸부터 폰은 3대예요. 빠진 폰이 있으면 그 아래가 한 칸씩 틀려요. 그래도 차례로 넣을까요?');
    assert.deepEqual(sent(), [[2, 910000], [3, 920000]], '이미 같은 금액이면 보내지 않아요');
    assert.deepEqual(shown(), ['', '910000', '920000', '930000'], '붙인 칸에도 금액이 보여야 해요');
    assert.ok(note().textContent.startsWith('2대에 넣었어요 · 1대는 이미 같은 금액이에요 · 남은 1줄은 넣지 않았어요'), note().textContent);
    assert.equal(globalThis.document.activeElement, page.root.querySelector('#u2-cost'));
  });
  await withCosts([null, null, null, null], async (page, server, { paste, say, sent, note }) => {
    await paste(1, '900000\n910000\n920000\n930000\n940000');
    await say('아니요');
    assert.deepEqual([sent(), note(), page.toasts()], [[], null, ['입고가를 넣지 않았어요']]);
  });
});

test('cost_sheet_paste_points_to_intake_only_when_that_page_can_take_the_text', async () => {
  const sheet = (head, ...rows) => [head, ...rows].map(r => r.join('\t')).join('\n');
  const named = sheet(['모델명', '일련번호', '통신사'], ['S26 256 블랙', '1234567', 'KT'], ['S26 256 블랙', '1234568', 'KT']);
  await withCosts([null, null, null, null], async (page, server, { paste, say }) => {
    /** 그 글을 붙이면 뜨는 창에 [입고하기]로 가라는 말이 있는지. */
    const points = async text => {
      await paste(1, text);
      const said = page.dialog().textContent;
      assert.equal(await say('닫기'), '입고가를 하나도 넣지 않았어요');
      return said.includes('[입고하기]에 붙이면 모델 이름까지 같이 넣을 수 있어요');
    };
    assert.equal(await points(named), true);
    assert.equal(await points('S26 256 블랙 1234567 KT 110만\n1234568 S26 256 블랙 110만'), true);
    assert.equal(await points(named.replace('1234567', '7654321').replace('1234568', '7654322')), true, '다른 확인 대기 묶음의 폰이에요');
    // 금액이 이상해서 안 넣은 글을 거기서 넣으면 안 돼요
    const COST = ['모델명', '일련번호', '통신사', '입고가'];
    assert.equal(await points(sheet(COST, ['S26 256 블랙', '1234567', 'KT', '950,000'], ['S26 256 블랙', '1234567', 'KT', '970,000'])), false);
    assert.equal(await points(sheet([...COST, '부가세', '합계'], ['S26 256 블랙', '1234567', 'KT', '863,637', '86,363', '950,000'])), false);
    // 모델 이름이 없는 글이에요
    assert.equal(await points('1234567\n1234568'), false);
    assert.equal(await points(sheet(['일련번호', '통신사'], ['1234567', 'KT'], ['1234568', 'KT'])), false);
    // [확인]이 끝난 묶음의 폰은 [입고하기]에서 못 채워요
    server.done = true;
    assert.equal(await points(named), false);
  });
});

test('cost_sheet_paste_puts_nothing_when_unsure', async () => {
  await withCosts([null, 800000, null, null], async (page, server, { paste, say, sent, shown, note }) => {
    assert.equal(await paste(1, '900000\n미정\n920000'), true);
    const dlg = page.dialog();
    assert.ok(dlg.textContent.includes('입고가를 하나도 넣지 않았어요'), dlg.textContent);
    assert.deepEqual(dlg.querySelectorAll('li').map(li => li.textContent), ["2번째 줄 '미정': 금액이 아니에요"]);
    await say('닫기');
    assert.equal(page.dialog(), null);
    // 치다 만 글 위에 붙였다가 안 넣으면 저장된 값이 보여요. 남아 있으면 칸을 떠날 때 그 숫자가 입고가로 저장돼요.
    page.type(page.root.querySelector('#u2-cost'), '9');
    await paste(2, '900000\n미정');
    assert.deepEqual(shown(), ['', '800000', '', '']);
    await say('닫기');
    // 줄이 많으면 앞의 몇 줄만 보여도 몇 줄인지는 말해요.
    await paste(1, Array.from({ length: 12 }, () => '미정').join('\n'));
    assert.deepEqual(page.dialog().querySelectorAll('li').length, 9);
    assert.equal(page.dialog().querySelectorAll('li')[8].textContent, '그 밖에 4줄');
    await say('닫기');
    // '아니요'면 빈 칸에도 넣지 않아요.
    await paste(1, '900000\n910000');
    await say('아니요');
    assert.deepEqual([sent(), shown(), note()], [[], ['', '800000', '', ''], null]);
    assert.deepEqual(page.toasts(), ['입고가를 넣지 않았어요']);
  });
});

test('cost_sheet_paste_leaves_one_value_to_the_browser', async () => {
  await withCosts([null, null, null, null], async (page, server, { paste, sent, note }) => {
    for (const text of ['900000', '900,000원\r\n', '미정']) assert.equal(await paste(1, text), false, text);
    assert.deepEqual([sent(), note(), page.dialog()], [[], null, null]);
  });
});

test('cost_sheet_paste_works_in_the_model_cost_box_too', async () => {
  // 표보다 위에 있어서 눈에 먼저 띄는 칸이에요. 시트를 여기에 붙여도 번호마다 나눠 넣고, 여러 줄이 이 칸의 글이 되지 않아요.
  const { renderBatch } = await import('../view-batch.js');
  const costs = { 1: null, 2: null };
  const unit = id => pendingUnit(id, id === 1 ? MODEL_A : MODEL_B, { number: ['0234567', 'QW3RT5YU8P'][id - 1], cost: costs[id] });
  const route = liveBatch(() => pendingBatch([unit(1), unit(2)]), (method, path, sent) => {
    const id = Number(path.slice(-1));
    costs[id] = sent.cost;
    return { status: 200, data: unit(id) };
  });
  await withPage(route, async page => {
    await renderBatch(page.root, BATCH_CTX);
    const paste = async text => {
      const box = page.root.querySelector('#mc-0');
      box.focus();
      let stopped = false;
      box.dispatchEvent({ type: 'paste', clipboardData: { getData: () => text }, preventDefault: () => { stopped = true; } });
      await page.settle();
      return stopped;
    };
    // 값 하나는 브라우저가 지금처럼 이 칸에 넣어요
    for (const text of ['900,000', '900000원\r\n']) assert.equal(await paste(text), false, text);
    // 금액만 여러 줄이면 어느 폰의 것인지 몰라요: 넣지 않고 어디에 붙이면 되는지 말해요
    assert.equal(await paste('900000\n1500000\n'), true);
    assert.deepEqual(page.sends(), []);
    assert.deepEqual(page.toasts(), ['번호가 없어서 어느 폰의 입고가인지 알 수 없어요. 금액만 있으면 아래 표의 첫 폰 입고가 칸에 붙여 주세요']);
    // 앞의 0이 빠진 번호가 든 시트도 돼요
    assert.equal(await paste('일련번호\t입고가\n234567\t280000\nQW3RT5YU8P\t450000\n'), true);
    assert.deepEqual(page.sends().map(c => [c.path, c.body.cost]), [['/units/1', 280000], ['/units/2', 450000]]);
    assert.equal(page.root.querySelector('#mc-0').value, '', '시트의 글이 이 칸에 남았어요');
    assert.ok(page.root.querySelector('.batch-bar .cost-note').textContent.startsWith('2대에 넣었어요'));
  });
});

test('cost_sheet_paste_stops_at_a_failure_and_says_how_far', async () => {
  const four = '900000\n910000\n920000\n930000';
  await withCosts([null, null, null, null], async (page, server, { paste, sent, shown, note, takeBack, confirm }) => {
    server.fail = 3;
    await paste(1, four);
    assert.deepEqual(sent(), [[1, 900000], [2, 910000], [3, 920000]], '실패한 뒤에도 이어서 보냈어요');
    assert.deepEqual(shown(), ['900000', '910000', '', '']);
    assert.ok(note().textContent.startsWith('4대 가운데 2대(1234568까지)에 넣고 멈췄어요: 잠깐 뒤 다시 해 주세요. 다시 붙여 넣으면 이어서 넣어요'), note().textContent);
    assert.equal(confirm().disabled, false);
    // 다시 붙이면 남은 것만 가고, 묻지 않아요. 붙인 것은 하나라서 [되돌리기]는 앞에 넣은 것까지예요.
    server.fail = null;
    await paste(1, four);
    assert.deepEqual(sent().slice(3), [[3, 920000], [4, 930000]]);
    assert.ok(note().textContent.startsWith('4대에 넣었어요되돌리기'), note().textContent);
    // 되돌리다 끊겨도 남은 것은 다시 되돌릴 수 있어요.
    server.fail = 3;
    await takeBack();
    assert.deepEqual(shown(), ['', '', '920000', '930000']);
    assert.equal(page.toasts().at(-1), '4대 가운데 2대를 되돌리고 멈췄어요: 잠깐 뒤 다시 해 주세요');
    server.fail = null;
    await takeBack();
    assert.deepEqual([shown(), note()], [['', '', '', ''], null]);
    assert.equal(page.toasts().at(-1), '2대의 입고가를 되돌렸어요');
  });
  await withCosts([null, null, null, null], async (page, server, { paste, note }) => {
    server.fail = 1;
    await paste(1, '900000\n910000');
    assert.equal(note().textContent, '입고가를 넣지 못했어요: 잠깐 뒤 다시 해 주세요');
  });
  // 멈춘 뒤 시트를 고쳐서 다시 붙였어도, 되돌리면 처음 붙이기 전의 값이에요.
  await withCosts([null, null, null, null], async (page, server, { paste, say, takeBack }) => {
    server.fail = 3;
    await paste(1, four);
    server.fail = null;
    await paste(1, four.replace('900000', '905000'));
    await say('예');
    assert.deepEqual(server.costs, [905000, 910000, 920000, 930000]);
    await takeBack();
    assert.deepEqual(server.costs, [null, null, null, null]);
  });
});

test('cost_sheet_paste_keeps_taking_back_when_nothing_changed', async () => {
  // 넣은 시트를 한 번 더 붙이면 바뀐 것이 없는데 [되돌리기]가 없어져서, 틀린 시트였으면 한 대씩 손으로 지워야 했어요.
  await withCosts([null, null, null, null], async (page, server, { paste, note, takeBack }) => {
    const four = '900000\n910000\n920000\n930000';
    await paste(1, four);
    await paste(1, four);
    assert.equal(note().textContent, '모두 이미 같은 금액이에요되돌리기');
    await takeBack();
    assert.deepEqual([server.costs, note()], [[null, null, null, null], null]);
  });
  // 하나도 못 넣고 멈춘 것도 같아요. 다 넣은 시트에 이어 붙인 것은 아니라서, 새로 넣고 나면 [되돌리기]는 새로 넣은 것만이에요.
  await withCosts([null, null, null, null], async (page, server, { paste, note, takeBack }) => {
    await paste(1, '900000\n910000');
    const again = () => paste(3, '920000\n930000');
    server.off = true;
    await again();
    assert.equal(note().textContent, '입고가를 넣지 못했어요: 서버에 닿지 않아요. 잠깐 뒤 다시 해 주세요되돌리기');
    Object.assign(server, { off: false, fail: 3 });
    await again();
    assert.equal(note().textContent, '입고가를 넣지 못했어요: 잠깐 뒤 다시 해 주세요되돌리기');
    server.fail = null;
    await again();
    assert.equal(note().textContent, '2대에 넣었어요되돌리기');
    await takeBack();
    assert.deepEqual(server.costs, [900000, 910000, null, null]);
  });
});

test('cost_sheet_paste_counts_a_cost_that_went_in_without_an_answer', async () => {
  // 저장은 됐는데 답만 끊긴 폰을 빼면, [되돌리기]를 눌러도 그 폰의 입고가가 남아요.
  await withCosts([null, null, null, null], async (page, server, { paste, shown, note, takeBack }) => {
    server.lost = 2;
    await paste(1, '900000\n910000\n920000');
    assert.deepEqual(shown(), ['900000', '910000', '', '']);
    assert.ok(note().textContent.startsWith('3대 가운데 2대(1234568까지)에 넣고 멈췄어요: 서버에 닿지 않아요'), note().textContent);
    await takeBack(); // 이번에는 되돌린 답이 끊겨요.
    assert.deepEqual(server.costs, [null, null, null, null]);
    assert.equal(note(), null, '다 되돌렸는데 [되돌리기]가 남아 있어요');
    assert.equal(page.toasts().at(-1), '2대의 입고가를 되돌렸어요');
  });
  // 마지막 폰의 답만 끊겼으면 다 넣은 것이에요.
  await withCosts([null, null, null, null], async (page, server, { paste, note }) => {
    server.lost = 2;
    await paste(1, '900000\n910000');
    assert.equal(note().textContent, '2대에 넣었어요되돌리기');
  });
  // 다시 읽기도 끊기면 이어서 붙일 때 알아요. 그사이 옆 사람이 고친 폰은 그 사람이 고친 값으로 되돌려요.
  await withCosts([700000, null, null, null], async (page, server, { paste, say, note, takeBack }) => {
    const four = '900000\n910000\n920000\n930000';
    Object.assign(server, { lost: 3, cut: true });
    await paste(1, four);
    await say('예');
    assert.deepEqual(server.costs, [900000, 910000, 920000, null]);
    assert.ok(note().textContent.startsWith('4대 가운데 2대(1234568까지)에 넣고 멈췄어요: 서버에 닿지 않아요'), note().textContent);
    // 아직 안 닿으면 앞의 [되돌리기]를 잃지 않아요.
    await paste(1, four);
    assert.ok(note().textContent.startsWith('입고가를 넣지 못했어요: 서버에 닿지 않아요. 잠깐 뒤 다시 해 주세요되돌리기'), note().textContent);
    Object.assign(server, { lost: null, off: false });
    server.costs[1] = 910500;
    await paste(1, four);
    assert.equal(await say('예'), '이미 적힌 1대의 입고가도 바꿀까요?');
    assert.ok(note().textContent.startsWith('4대에 넣었어요되돌리기'), note().textContent);
    await takeBack();
    assert.deepEqual(server.costs, [700000, 910500, null, null], '붙이기 전의 값으로 돌아가지 않았어요');
  });
});

test('cost_sheet_paste_holds_confirm_until_it_is_done', async () => {
  // 넣는 사이 [확인]을 누르면 빈 칸이 출고가로 채워질 수 있어요. 또 붙여도 섞이지 않고, 다른 칸에 치는 글은 그대로예요.
  await withCosts([null, null, null, null], async (page, server, { paste, sent, shown, back, confirm }) => {
    const late = heldAnswer();
    server.wait = late.wait;
    await paste(1, '900000\n910000');
    assert.equal(confirm().disabled, true, '넣는 중인데 [확인]이 눌려요');
    assert.equal(await paste(3, '920000\n930000'), true);
    assert.deepEqual(page.toasts(), ['앞에 붙인 입고가를 넣는 중이에요. 잠깐 뒤에 다시 붙여 주세요']);
    const other = page.root.querySelector('#u4-cost');
    other.focus();
    page.type(other, '95');
    server.wait = null;
    late.give();
    await page.settle();
    assert.deepEqual(sent(), [[1, 900000], [2, 910000]]);
    assert.deepEqual(shown(), ['900000', '910000', '', '95']);
    assert.equal(globalThis.document.activeElement, other);
    assert.deepEqual([confirm().disabled, back().disabled], [false, false]);
    // 되돌리는 사이에도 [확인]과 [되돌리기]가 안 눌려요.
    const slow = heldAnswer();
    server.wait = slow.wait;
    page.click(back());
    await page.settle();
    assert.deepEqual([confirm().disabled, back().disabled], [true, true]);
    server.wait = null;
    slow.give();
    await page.settle();
    assert.deepEqual([confirm().disabled, server.costs], [false, [null, null, null, null]]);
  });
});

test('cost_sheet_paste_asks_before_leaving_and_stops_when_left', async () => {
  // 넣는 사이 묶음을 나갔다 들어오면 앞 화면이 계속 넣어서, 새 화면에서 손으로 고친 입고가를 덮었어요.
  await withCosts([null, null, null, null], async (page, server, { paste, sent, unsaved }) => {
    assert.equal(unsaved(), 0);
    const late = heldAnswer();
    server.wait = late.wait;
    await paste(1, '900000\n910000\n920000');
    assert.equal(unsaved(), 3, '안 넣은 것이 있는데 묻지 않아요');
    server.wait = null;
    page.root.isConnected = false; // 묻는 창에서 [예]를 눌러 떠났어요.
    late.give();
    await page.settle();
    assert.deepEqual(sent(), [[1, 900000]], '떠난 화면이 계속 넣어요');
    assert.deepEqual(page.toasts(), ['3대 가운데 1대(1234567까지)에 넣고 멈췄어요: 다른 화면으로 갔어요. 다시 붙여 넣으면 이어서 넣어요']);
    assert.equal(unsaved(), 0);
  });
  // 다시 읽는 사이에 떠났으면 다른 화면에서 묻지 않아요.
  await withCosts([800000, null, null, null], async (page, server, { paste, sent }) => {
    const late = heldAnswer();
    server.hold = late.wait;
    await paste(1, '900000\n910000');
    page.root.isConnected = false;
    late.give();
    await page.settle();
    assert.deepEqual([page.dialog(), sent(), page.toasts()], [null, [], ['입고가를 넣지 못했어요: 다른 화면으로 갔어요']]);
  });
  // 떠난 뒤에 끝나면 작업 줄이 안 보여서 결과를 알림으로 말해요.
  await withCosts([null, null, null, null], async (page, server, { paste, sent }) => {
    const [first, last] = [heldAnswer(), heldAnswer()];
    server.wait = first.wait;
    await paste(3, '900000\n910000');
    server.wait = last.wait;
    first.give();
    await page.settle();
    page.root.isConnected = false;
    last.give();
    await page.settle();
    assert.deepEqual([sent(), page.toasts()], [[[3, 900000], [4, 910000]], ['2대에 넣었어요']]);
  });
});

test('cost_sheet_paste_leaves_what_is_typed_while_it_saves', async () => {
  // 한 대씩 저장하는 사이 아래 칸을 손으로 고치면 그 값이 남아요. 말없이 붙인 금액으로 바뀌면 돈이 틀려요. 치는 중인 칸도 같아요.
  await withCosts([null, null, null, null], async (page, server, { paste, sent, shown, note }) => {
    const late = heldAnswer();
    server.wait = late.wait;
    await paste(1, '900000\n910000\n920000\n930000');
    const box = id => page.root.querySelector(`#u${id}-cost`);
    box(3).focus();
    page.type(box(3), '955000');
    server.wait = null; // 손으로 고친 것이 먼저 저장돼요.
    box(3).dispatchEvent({ type: 'change' });
    await page.settle();
    box(4).focus();
    page.type(box(4), '96');
    late.give();
    await page.settle();
    assert.deepEqual(sent(), [[1, 900000], [3, 955000], [2, 910000]]);
    assert.deepEqual(shown(), ['900000', '910000', '955000', '96']);
    assert.ok(note().textContent.startsWith('2대에 넣었어요 · 그사이 바뀐 2대는 그대로 뒀어요되돌리기'), note().textContent);
  });
});

test('cost_sheet_paste_takes_back_before_the_screen_is_read_again', async () => {
  // 붙인 칸에는 커서가 있어서 묶음을 다시 읽을 때까지 옛 값이 보여요. 그사이 [되돌리기]를 눌러도 그 폰까지 되돌려요.
  await withCosts([null, null, null, null], async (page, server, { paste, shown, back }) => {
    const [put, late] = [heldAnswer(), heldAnswer()];
    server.wait = put.wait;
    await paste(1, '900000\n910000');
    server.hold = late.wait;
    server.wait = null;
    put.give();
    await page.settle();
    assert.deepEqual(server.costs, [900000, 910000, null, null]);
    const pressed = page.click(back());
    await page.settle();
    server.hold = null;
    late.give();
    await pressed;
    await page.settle();
    assert.deepEqual(server.costs, [null, null, null, null]);
    assert.deepEqual(shown(), ['', '', '', '']);
    assert.deepEqual(page.toasts(), ['2대의 입고가를 되돌렸어요']);
  });
});

test('cost_sheet_paste_takes_back_past_a_removed_phone', async () => {
  // 넣은 뒤에 [빼기]한 폰은 고칠 수 없어요. 거기서 멈추면 나머지를 영영 못 되돌려요.
  await withCosts([null, null, null, null], async (page, server, { paste, sent, note, takeBack }) => {
    await paste(1, '900000\n910000\n920000');
    server.gone = 1;
    server.fail = 4; // 다른 칸을 고치다 실패하면 묶음을 다시 읽어요.
    const other = page.root.querySelector('#u4-cost');
    page.type(other, '930000');
    other.dispatchEvent({ type: 'change' });
    await page.settle();
    assert.equal(page.root.querySelector('#u1-cost'), null, '뺀 폰의 칸이 남아 있어요');
    // 도중에 실패하면 남은 것만 다시 되돌려요.
    server.fail = 3;
    await takeBack();
    assert.deepEqual(sent().slice(4), [[2, null], [3, null]], '뺀 폰에도 보냈거나 나머지를 못 되돌렸어요');
    server.fail = null;
    await takeBack();
    assert.deepEqual(sent().slice(6), [[3, null]], '이미 되돌린 폰에 또 보냈어요');
    assert.equal(note(), null);
    assert.equal(page.toasts().at(-1), '1대의 입고가를 되돌렸어요');
  });
});

test('cost_sheet_paste_leaves_the_cursor_somewhere_after_taking_back', async () => {
  // 누른 [되돌리기]가 없어지면 커서도 없어져서, 다시 붙이려면 마우스로 칸을 찾아야 했어요. 붙였던 칸으로 가요.
  await withCosts([null, null, null, null], async (page, server, { paste, back, takeBack }) => {
    const here = () => globalThis.document.activeElement;
    await paste(2, '900000\n910000');
    back().focus();
    await takeBack();
    assert.equal(here(), page.root.querySelector('#u2-cost'));
    // 되돌리다 멈추면 다시 누를 [되돌리기]예요.
    await paste(2, '900000\n910000');
    back().focus();
    server.fail = 3;
    await takeBack();
    assert.equal(here(), back());
    // 그사이 다른 칸을 치고 있으면 빼앗지 않아요.
    server.fail = null;
    const late = heldAnswer();
    server.wait = late.wait;
    page.click(back());
    await page.settle();
    const other = page.root.querySelector('#u4-cost');
    other.focus();
    page.type(other, '95');
    server.wait = null;
    late.give();
    await page.settle();
    assert.deepEqual([here(), other.value], [other, '95']);
  });
});

// ── 모델별 입고가에 적고 안 넣은 값 (최종 점검 PCSTOCK-2) ────────────────────

/** 그 칸에서 Enter를 눌러요. preventDefault를 불렀는지 돌려줘요. */
function pressEnter(el, more = {}) {
  let stopped = false;
  el.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault: () => { stopped = true; }, ...more });
  return stopped;
}

test('model_cost_enter_applies_like_the_button', async () => {
  const { renderBatch } = await import('../view-batch.js');
  let cost = null;
  const now = () => pendingBatch([pendingUnit(1, MODEL_A, { cost }), pendingUnit(2, MODEL_B)]);
  const send = (method, path, sent) => {
    if (path !== '/cost-wait/apply') throw new Error(`모르는 요청이에요: ${method} ${path}`);
    if (sent.unit_ids.includes(1)) cost = sent.cost;
    return { status: 200, data: { updated: sent.unit_ids.length, skipped: [] } };
  };
  await withPage(liveBatch(now, send), async page => {
    await renderBatch(page.root, BATCH_CTX);
    const box = page.root.querySelector('#mc-0');
    box.focus();
    page.type(box, '950000');
    assert.equal(pressEnter(box, { isComposing: true }), false, '한글 조합 중 Enter는 두어요');
    assert.deepEqual(page.sends(), []);
    assert.equal(pressEnter(box), true);
    pressEnter(box); // 답을 기다리는 사이 한 번 더 눌러도 한 번만 보내요.
    await page.settle();
    assert.deepEqual(page.sends().map(c => c.body), [{ unit_ids: [1], cost: 950000, model_id: 7 }]);
    assert.deepEqual(page.toasts(), ['1대에 넣었어요']);
    assert.equal(globalThis.document.activeElement, page.root.querySelector('#mc-1'), '다음 모델 칸으로 가지 않았어요');
    // 그 칸에 다시 적고 Enter를 눌러도 먹어요(빈 칸이 없으면 그렇다고 알려요).
    const again = page.root.querySelector('#mc-0');
    again.focus();
    page.type(again, '1000');
    pressEnter(again);
    await page.settle();
    assert.equal(page.toasts().pop(), '빈 입고가가 없어요');
    assert.equal(page.sends().length, 1);
  });
});

test('model_cost_sends_the_model_and_tells_when_it_changed', async () => {
  // 최종 점검 RACE-2: 묶음을 열어 둔 사이 동료가 모델을 고친 폰은 넣지 않아요. 바로 다시 읽어서 그 폰이 바뀐 모델 줄로 가요.
  const { renderBatch } = await import('../view-batch.js');
  let model = MODEL_A;
  const now = () => pendingBatch([pendingUnit(1, MODEL_A), pendingUnit(2, model)]);
  const send = (method, path) => {
    if (path !== '/cost-wait/apply') throw new Error(`모르는 요청이에요: ${method} ${path}`);
    model = MODEL_B;
    return { status: 200, data: { updated: 1, skipped: [{ unit_id: 2, why: 'changed' }] } };
  };
  await withPage(liveBatch(now, send), async page => {
    await renderBatch(page.root, BATCH_CTX);
    const box = page.root.querySelector('#mc-0');
    page.type(box, '950000');
    pressEnter(box);
    await page.settle();
    assert.deepEqual(page.sends().map(c => c.body), [{ unit_ids: [1, 2], cost: 950000, model_id: 7 }]);
    assert.deepEqual(page.toasts(), ['1대에 넣었어요 · 모델이 바뀐 1대는 넣지 않았어요. 바뀐 모델 줄에서 넣어 주세요']);
    assert.equal(page.root.querySelectorAll('div.mc-row').length, 2);
  });
});

/** 붙잡아 둔 답: route가 wait를 돌려주면 give(답)을 부를 때까지 그 요청이 안 끝나요. */
function heldAnswer() {
  const held = {};
  held.wait = new Promise(done => { held.give = done; });
  return held;
}

test('model_cost_answer_leaves_the_cursor_where_someone_types', async () => {
  // [넣기] 답을 기다리는 사이 다른 줄 입고가를 치고 있으면 커서를 다음 모델 칸으로 빼앗지 않아요(빼앗으면 치다 만 '310'이 저장돼요).
  const { renderBatch } = await import('../view-batch.js');
  const late = heldAnswer();
  const now = () => pendingBatch([pendingUnit(1, MODEL_A), pendingUnit(2, MODEL_B)]);
  await withPage(liveBatch(now, () => late.wait), async page => {
    await renderBatch(page.root, BATCH_CTX);
    const first = page.root.querySelector('#mc-0');
    first.focus();
    page.type(first, '950000');
    pressEnter(first);
    await page.settle();
    const box = page.root.querySelector('#u2-cost');
    box.focus();
    page.type(box, '310');
    late.give({ status: 200, data: { updated: 1, skipped: [] } });
    await page.settle();
    assert.deepEqual(page.toasts(), ['1대에 넣었어요']);
    assert.equal(globalThis.document.activeElement.id, 'u2-cost', '치던 칸에서 커서를 빼앗았어요');
    assert.deepEqual([box.value, page.root.contains(box)], ['310', true]);
  });
});

test('model_cost_retyped_while_waiting_stays_in_its_box', async () => {
  // 넣은 뒤 답이 오기 전에 같은 칸을 다시 치고 있으면 그 칸에 남아요(다음 모델로 가면 나머지 글자가 다른 모델 칸에 들어가요).
  // 못 넣었을 때도 적은 값이 있는 그 칸이에요.
  const { renderBatch } = await import('../view-batch.js');
  const now = () => pendingBatch([pendingUnit(1, MODEL_A), pendingUnit(2, MODEL_B)]);
  const put = { status: 200, data: { updated: 1, skipped: [] } };
  const refused = { status: 503, data: { error: { code: 'busy', message: '지금은 넣을 수 없어요' } } };
  for (const [answer, retyped, left] of [[put, '29', '29'], [refused, null, '300000']]) {
    const late = heldAnswer();
    await withPage(liveBatch(now, () => late.wait), async page => {
      await renderBatch(page.root, BATCH_CTX);
      const box = page.root.querySelector('#mc-0');
      box.focus();
      page.type(box, '300000');
      pressEnter(box);
      await page.settle();
      if (retyped) page.type(box, retyped);
      late.give(answer);
      await page.settle();
      assert.equal(globalThis.document.activeElement.id, 'mc-0', `${answer.status}: 커서가 다른 모델 칸으로 갔어요`);
      assert.deepEqual([box.value, page.root.querySelector('#mc-1').value], [left, '']);
    });
  }
});

/** 입고가 칸 하나에 값을 치고 그 칸을 떠나요(브라우저의 change). */
function putCost(page, unitId, text) {
  const box = page.root.querySelector(`#u${unitId}-cost`);
  box.focus();
  page.type(box, text);
  box.dispatchEvent({ type: 'change' });
  return box;
}

test('confirm_waits_for_the_saves_under_way', async () => {
  // 입고가를 치자마자 [확인]을 누르면 저장과 확인이 같이 떠나요. 확인이 먼저 닿거나 저장만 실패하면 빈 칸에 출고가가 들어가서, 저장이 끝난 뒤에 보내요.
  const { renderBatch } = await import('../view-batch.js');
  const saves = {
    '폰의 입고가': [page => putCost(page, 1, '300000'), '/units/1', { status: 200, data: pendingUnit(1, MODEL_A, { cost: 300000 }) }],
    '송장 번호': [page => editTracking(page), '/batches/b-1', { status: 200, data: pendingBatch([pendingUnit(1, MODEL_A)], { tracking_no: 'T-1' }) }],
    '모델별 입고가': [page => {
      page.type(page.root.querySelector('#mc-0'), '300000');
      page.click(page.button('넣기', page.root.querySelector('.model-costs')));
    }, '/cost-wait/apply', { status: 200, data: { updated: 1, skipped: [], changed: 0 } }],
  };
  for (const [what, [save, path, answer]] of Object.entries(saves)) {
    const late = heldAnswer();
    const now = () => pendingBatch([pendingUnit(1, MODEL_A)]);
    const route = liveBatch(now, (method, to) => (to === '/batches/b-1/confirm'
      ? { status: 200, data: { state: 'confirmed', stock_count: 1, sold_count: 0, cost_wait_count: 0 } } : late.wait));
    await withPage(route, async page => {
      await renderBatch(page.root, BATCH_CTX);
      save(page);
      const bar = () => page.root.querySelector('.batch-bar');
      page.click(page.button('확인', bar()));
      await page.settle();
      assert.deepEqual(page.sends().map(c => c.path), [path], `${what}: 저장이 끝나기 전에 [확인]을 보냈어요`);
      const wait = bar().querySelector('button.primary');
      assert.deepEqual([wait.textContent, wait.disabled], ['저장을 기다리는 중…', true], what);
      late.give(answer);
      await page.settle();
      assert.deepEqual(page.sends().map(c => c.path), [path, '/batches/b-1/confirm'], what);
    });
  }
});

test('confirm_waits_for_the_price_of_a_new_model', async () => {
  // [다음 이름 붙이기]로 새 모델을 만들고 바로 [확인]을 누르면 출고가보다 확인이 먼저 닿아서, 값을 아는데도 원가 대기로 들어갔어요. 줄의 단추는
  // 전부터 기다렸어요.
  const { renderBatch } = await import('../view-batch.js');
  for (const opener of ['.batch-bar .name-next', 'tr[data-unit="1"] button']) {
    const late = heldAnswer();
    let model = null;
    const now = () => pendingBatch([pendingUnit(1, model, { name_text: 'SM-T001N 블랙', via: 'paste' })], model ? {} : { to_name: [[1]], confirm_blockers: ['model_missing'] });
    const route = liveBatch(now, (method, to) => {
      if (to === '/units/1/model') {
        model = { ...MODEL_A, release_price: null };
        return { status: 200, data: { model_id: 7, applied_unit_ids: [1], same_text_unit_ids: [] } };
      }
      return to === '/model-names/3' ? late.wait : { status: 200, data: { state: 'confirmed', stock_count: 1, sold_count: 0, cost_wait_count: 0 } };
    });
    await withPage((method, path, sent) => {
      if (method === 'GET' && path === '/units/1/model') return { status: 200, data: { candidates: [], suggest: null, pet_name: null, warn: null } };
      if (method === 'GET' && path.startsWith('/models?')) return { status: 200, data: { model_names: [] } };
      return route(method, path, sent);
    }, async page => {
      await renderBatch(page.root, BATCH_CTX);
      const open = page.root.querySelectorAll(opener).find(b => /이름 붙이기/.test(b.textContent));
      await page.click(open);
      const dlg = page.dialog();
      await page.settle();
      dlg.querySelector('#naming-new-name').value = 'SM-T001N';
      dlg.querySelector('#naming-new-colour').value = '블랙';
      dlg.querySelector('#naming-new-price').value = '1300000';
      page.click(page.button('만들고 붙이기', dlg));
      await page.settle();
      const sent = () => page.sends().map(c => `${c.method} ${c.path}`);
      const named = ['POST /units/1/model', 'PATCH /model-names/3'];
      assert.deepEqual(sent(), named, opener);
      const button = () => page.root.querySelector('.batch-bar').querySelector('button.primary');
      page.click(button());
      await page.settle();
      assert.deepEqual(sent(), named, `${opener}: 출고가가 들어가기 전에 [확인]을 보냈어요`);
      assert.deepEqual([button().textContent, button().disabled], ['저장을 기다리는 중…', true], opener);
      late.give({ status: 200, data: { ...model, release_price: 1300000 } });
      await page.settle();
      assert.deepEqual(sent(), [...named, 'POST /batches/b-1/confirm'], opener);
    });
  }
});

test('confirm_stops_when_the_price_of_a_new_model_was_not_saved', async () => {
  // 새 모델에 친 출고가를 서버가 안 받았거나, 묶음을 다시 읽지 못해서 보내지도 못했으면 확인하지 않아요: 값을 쳤는데도 원가 대기가 돼요.
  const { renderBatch } = await import('../view-batch.js');
  const made = { ...MODEL_B, release_price: null };
  const named = 'POST /units/1/model';
  for (const [late, sent, said] of [
    ['PATCH /model-names/4', [named, 'PATCH /model-names/4'], '출고가 1,300,000원을 못 넣었어요: 잠깐 뒤 다시 해 주세요'],
    ['GET /batches/b-1', [named], '잠깐 뒤 다시 해 주세요'],
  ]) {
    const answer = heldAnswer();
    let model = MODEL_A;
    const route = liveBatch(() => pendingBatch([pendingUnit(1, model)]), () => {
      model = made;
      return { status: 200, data: { model_id: 8, applied_unit_ids: [1], same_text_unit_ids: [] } };
    });
    await withPage((method, path, body) => {
      if (model === made && `${method} ${path}` === late) return answer.wait;
      if (method === 'GET' && path === '/units/1/model') return { status: 200, data: { candidates: [], suggest: null, pet_name: null, warn: null } };
      if (method === 'GET' && path.startsWith('/models?')) return { status: 200, data: { model_names: [] } };
      return route(method, path, body);
    }, async page => {
      await renderBatch(page.root, BATCH_CTX);
      await page.click(page.button('이름 바꾸기'));
      const dlg = page.dialog();
      await page.settle();
      dlg.querySelector('#naming-new-name').value = 'SM-T002N';
      dlg.querySelector('#naming-new-colour').value = '블랙';
      dlg.querySelector('#naming-new-price').value = '1300000';
      page.click(page.button('만들고 붙이기', dlg));
      await page.settle();
      const button = () => page.root.querySelector('.batch-bar').querySelector('button.primary');
      page.click(button());
      await page.settle();
      assert.equal(button().textContent, '저장을 기다리는 중…', late);
      answer.give(BUSY);
      await page.settle();
      assert.deepEqual(page.sends().map(c => `${c.method} ${c.path}`), sent, `${late}: 출고가를 못 넣었는데 [확인]했어요`);
      assert.deepEqual(page.toasts(), ['1대에 이름을 붙였어요', said, '방금 고친 것이 저장되지 않아서 확인하지 않았어요. 고친 칸을 보고 다시 눌러 주세요']);
      assert.deepEqual([button().textContent, button().disabled], ['확인', false], late);
    });
  }
});

test('confirm_stops_when_a_save_failed', async () => {
  // 앞의 저장이 실패했으면 확인하지 않아요. 까닭을 알리고, 다시 누르면 그대로 확인해요.
  const { renderBatch } = await import('../view-batch.js');
  const late = heldAnswer();
  const route = liveBatch(() => pendingBatch([pendingUnit(1, MODEL_A)]), (method, to) => (to === '/batches/b-1/confirm'
    ? { status: 200, data: { state: 'confirmed', stock_count: 1, sold_count: 0, cost_wait_count: 0 } } : late.wait));
  await withPage(route, async page => {
    await renderBatch(page.root, BATCH_CTX);
    putCost(page, 1, '300000');
    const button = () => page.root.querySelector('.batch-bar').querySelector('button.primary');
    page.click(button());
    await page.settle();
    late.give({ status: 503, data: { error: { code: 'busy', message: '잠시 뒤에 다시 해 주세요' } } });
    await page.settle();
    assert.deepEqual(page.sends().map(c => c.path), ['/units/1'], '저장이 실패했는데 [확인]했어요');
    assert.deepEqual(page.toasts(), ['잠시 뒤에 다시 해 주세요', '방금 고친 것이 저장되지 않아서 확인하지 않았어요. 고친 칸을 보고 다시 눌러 주세요']);
    assert.deepEqual([button().textContent, button().disabled], ['확인', false]);
    page.click(button());
    await page.settle();
    assert.deepEqual(page.sends().map(c => c.path), ['/units/1', '/batches/b-1/confirm']);
  });
});

test('value_put_back_before_the_answer_is_sent_too', async () => {
  // 저장하는 사이 처음 값으로 되돌리면 그것도 보내요. 화면이 아는 값은 아직 처음 값이라, 그것과만 견주면 안 보내고 앞의 값이 서버에 남아요.
  const { renderBatch } = await import('../view-batch.js');
  const first = heldAnswer();
  let cost = 250000;
  let carrier = 'SKT';
  const unit = () => pendingUnit(1, MODEL_A, { cost, carrier });
  const lists = { suppliers: [], batches: [], receive_methods: ['parcel'], carriers: ['SKT', 'KT'], places: [], payment_methods: [] };
  let n = 0;
  const route = async (method, path, sent) => {
    if (method === 'GET') return { status: 200, data: path === '/batches/b-1' ? pendingBatch([unit()]) : lists };
    n += 1;
    if (n === 1) await first.wait;
    if ('cost' in sent) cost = sent.cost;
    if ('carrier' in sent) carrier = sent.carrier;
    return { status: 200, data: unit() };
  };
  await withPage(route, async page => {
    await renderBatch(page.root, BATCH_CTX);
    const pickCarrier = value => {
      const box = page.root.querySelector('#u1-carrier');
      box.value = value;
      box.dispatchEvent({ type: 'change' });
    };
    putCost(page, 1, '300000');
    pickCarrier('KT');
    putCost(page, 1, '250000');
    pickCarrier('SKT');
    await page.settle();
    first.give();
    await page.settle();
    const was = n => ({ cost: n, state: 'pending' });
    assert.deepEqual(page.sends().map(c => c.body), [{ cost: 300000, was: was(250000) }, { carrier: 'KT' }, { cost: 250000, was: was(300000) }, { carrier: 'SKT' }]);
    assert.deepEqual([cost, carrier], [250000, 'SKT'], '친 차례대로 보내서 마지막 값이 남아요');
    putCost(page, 1, '250000');
    await page.settle();
    assert.equal(page.sends().length, 4, '바뀐 것이 없으면 안 보내요');
  });
});

// ── 입고가 칸 하나에 잘못 친 값 (셋째 점검 PASTEOFFICE-3) ─────────────────────

/** 떠 있는 물음의 글. */
const asks = page => page.dialog()?.children[0].textContent ?? null;

/** 떠 있는 물음에 대답해요. */
async function reply(page, text) {
  await page.click(page.button(text, page.dialog()));
  await page.settle();
}

/** 폰 두 대(둘 다 model, 1번의 입고가는 cost)의 묶음. 고친 것은 남아요. */
async function withTwoCosts(model, cost, work) {
  const { renderBatch } = await import('../view-batch.js');
  const costs = [cost, null];
  const row = i => pendingUnit(i + 1, model, { cost: costs[i] });
  const route = liveBatch(() => pendingBatch([row(0), row(1)]), (method, path, sent) => {
    if (path === '/batches/b-1/confirm') return { status: 200, data: { state: 'confirmed', stock_count: 2, sold_count: 0, cost_wait_count: 0 } };
    if (path === '/batches/b-1') return { status: 200, data: pendingBatch([row(0), row(1)], sent) };
    const i = Number(path.split('/').pop()) - 1;
    costs[i] = sent.cost;
    return { status: 200, data: row(i) };
  });
  await withPage(route, async page => {
    await renderBatch(page.root, BATCH_CTX);
    await work(page, id => page.root.querySelector(`#u${id}-cost`));
  });
}

const sentCosts = page => page.sends().map(c => [c.path, c.body.cost]);

test('cost_cell_asks_before_a_value_that_looks_wrong', async () => {
  // 95만원을 95로 치거나 번호 칸을 복사해 붙인 한 칸이 말없이 들어가서, 확인한 재고의 원가가 95원 · 7,720,003원이 됐어요. 모델별 입고가 ·
  // 붙인 시트 · [원가 대기]와 같은 말로 먼저 물어요.
  const noPrice = { ...MODEL_A, release_price: null };
  for (const [model, was, typed, question, cost] of [
    [MODEL_A, null, '95', '1대에 입고가 95원을 넣을까요? (출고가 1,000,000원)', 95],
    [MODEL_A, 900000, '0', '1대에 입고가 0원을 넣을까요? (출고가 1,000,000원)', 0],
    [MODEL_A, 900000, '9,500,000', '1대에 입고가 9,500,000원을 넣을까요? (출고가 1,000,000원)', 9500000],
    [MODEL_A, null, '1234567', '폰 번호처럼 생긴 금액이 1개 있어요(1234567). 그래도 넣을까요?', 1234567],
    [MODEL_A, 900000, '0000002', '폰 번호처럼 생긴 금액이 1개 있어요(0000002). 그래도 넣을까요?', 2],
    [noPrice, null, '95', '1대에 입고가 95원을 넣을까요?', 95],
    [null, null, '7720003', '폰 번호처럼 생긴 금액이 1개 있어요(7720003). 그래도 넣을까요?', 7720003],
  ]) {
    await withTwoCosts(model, was, async (page, box) => {
      const old = was === null ? '' : String(was);
      putCost(page, 1, typed);
      await page.settle();
      assert.deepEqual([asks(page), sentCosts(page)], [question, []], `${typed}: 묻기 전에 보냈거나 안 물었어요`);
      const no = globalThis.document.activeElement;
      assert.equal(no.textContent, '아니요');
      assert.equal(pressEnter(no), true, '칸에서 누른 Enter가 두 번 눌려서 대답이 됐어요');
      await reply(page, '아니요');
      assert.deepEqual([page.dialog(), sentCosts(page)], [null, []], `${typed}: '아니요'인데 보냈어요`);
      const at = globalThis.document.activeElement;
      assert.deepEqual([at, at.value, at.picked], [box(1), old, old], `${typed}: 앞의 값으로 돌아간 그 칸에 커서가 있어야 해요`);
      assert.equal(at.classList.contains('need'), !old && !at.placeholder);
      putCost(page, 1, typed);
      await reply(page, '예');
      assert.deepEqual([sentCosts(page), box(1).value, page.toasts()], [[['/units/1', cost]], String(cost), []], `${typed}: '예'면 한 번 보내요`);
      assert.deepEqual(page.sends()[0].body.was, { cost: was, state: 'pending' });
    });
  }
});

test('cost_cell_does_not_ask_about_an_ordinary_value', async () => {
  // 하루에 수십 번 치는 칸이에요. 제대로 친 값 · 이미 적힌 값을 고친 것 · 지운 것은 묻지 않아요.
  for (const [model, was, typed, cost] of [
    [MODEL_A, null, '950000', 950000], [MODEL_A, 900000, '950000', 950000], [MODEL_A, 900000, '', null], [MODEL_A, null, '1,155,000', 1155000], [MODEL_A, null, '1234560', 1234560],
    [{ ...MODEL_A, release_price: null }, null, '7720000', 7720000], [null, 900000, '95000', 95000],
  ]) {
    await withTwoCosts(model, was, async page => {
      putCost(page, 1, typed);
      assert.equal(page.dialog(), null, `${typed}: 물었어요`);
      await page.settle();
      assert.deepEqual(sentCosts(page), [['/units/1', cost]], typed);
      putCost(page, 1, typed);
      await page.settle();
      assert.equal(page.sends().length, 1, `${typed}: 바뀐 것이 없으면 안 보내요`);
    });
  }
});

/** 그 칸에서 Enter를 눌러요. 브라우저처럼 다음 칸으로 가기 전에 change가 나고, 그때 창이 뜨면 커서는 창에 있어요. */
function enterOn(page, box, next) {
  next.focus = () => {
    delete next.focus;
    globalThis.document.activeElement = globalThis.document.body;
    box.dispatchEvent({ type: 'change', bubbles: true });
    box.dispatchEvent({ type: 'focusout', bubbles: true });
    if (!page.dialog()) next.focus();
  };
  pressEnter(box, { currentTarget: box });
}

test('cost_cell_yes_goes_on_to_the_next_phone', async () => {
  // Enter로 다음 폰에 가려던 것이에요. 커서가 그 칸에 남으면 다음 폰의 입고가를 이 폰에 적어요. 칸이 아닌 데를 누르던 것이면 커서를 두지 않아요.
  await withTwoCosts(MODEL_A, null, async (page, box) => {
    box(1).focus();
    page.type(box(1), '95');
    enterOn(page, box(1), box(2));
    assert.equal(asks(page), '1대에 입고가 95원을 넣을까요? (출고가 1,000,000원)');
    await reply(page, '아니요');
    assert.equal(globalThis.document.activeElement, box(1), "'아니요'면 고쳐 칠 그 칸이에요");
    page.type(box(1), '96');
    enterOn(page, box(1), box(2));
    await reply(page, '예');
    assert.deepEqual([globalThis.document.activeElement.id, sentCosts(page)], ['u2-cost', [['/units/1', 96]]]);
    box(1).focus();
    page.type(box(1), '950000');
    enterOn(page, box(1), box(2));
    await page.settle();
    assert.deepEqual([page.dialog(), globalThis.document.activeElement.id, sentCosts(page)],
      [null, 'u2-cost', [['/units/1', 96], ['/units/1', 950000]]], '제대로 친 값이면 묻지 않고 가요');
  });
  await withTwoCosts(MODEL_A, null, async (page, box) => {
    box(1).focus();
    pressEnter(box(1), { currentTarget: box(1) });
    const at = globalThis.document.activeElement;
    assert.equal(at, box(2));
    page.type(at, '95');
    globalThis.document.activeElement = globalThis.document.body; // 다른 칸을 눌렀어요
    at.dispatchEvent({ type: 'change', bubbles: true });
    await reply(page, '예');
    assert.equal(page.root.contains(globalThis.document.activeElement), false, '누르던 칸이 아닌 이 폰의 칸에 커서가 있으면 그 금액을 여기에 적어요');
    assert.deepEqual(sentCosts(page), [['/units/2', 95]]);
  });
});

test('confirm_waits_for_the_answer_about_a_typed_cost', async () => {
  // [확인]을 눌러 두고 다른 칸에 95를 쳤어요. 대답 전에 확인하면 그 폰에 출고가가 들어가요. '아니요'면 [확인]도 멈춰요.
  const { renderBatch } = await import('../view-batch.js');
  for (const [answer, sent, toasts] of [
    ['예', ['/units/2', '/units/1', '/batches/b-1/confirm'], ['확인했어요. 재고 2대, 원가 대기 0대']],
    ['아니요', ['/units/2'], ['방금 고친 것이 저장되지 않아서 확인하지 않았어요. 고친 칸을 보고 다시 눌러 주세요']],
  ]) {
    const late = heldAnswer();
    const units = [pendingUnit(1, MODEL_A), pendingUnit(2, MODEL_A)];
    const route = liveBatch(() => pendingBatch(units), async (method, path, body) => {
      if (path === '/batches/b-1/confirm') return { status: 200, data: { state: 'confirmed', stock_count: 2, sold_count: 0, cost_wait_count: 0 } };
      if (path === '/units/2') await late.wait;
      const i = Number(path.split('/').pop()) - 1;
      units[i] = { ...units[i], cost: body.cost };
      return { status: 200, data: units[i] };
    });
    await withPage(route, async page => {
      await renderBatch(page.root, BATCH_CTX);
      putCost(page, 2, '950000');
      const press = page.click(page.button('확인', page.root.querySelector('.batch-bar')));
      await page.settle();
      putCost(page, 1, '95');
      late.give();
      await page.settle();
      assert.deepEqual(page.sends().map(c => c.path), ['/units/2'], '대답하기 전에 [확인]을 보냈어요');
      await reply(page, answer);
      await press;
      assert.deepEqual([page.sends().map(c => c.path), page.toasts()], [sent, toasts], answer);
    });
  }
});

test('cost_cell_question_survives_a_redraw_and_a_failed_save', async () => {
  const { renderBatch } = await import('../view-batch.js');
  // 묻는 사이 송장의 답으로 표를 다시 그려도(커서가 창에 있어서 칸이 모두 새것이에요) 대답은 지금 칸에 해요.
  for (const answer of ['아니요', '예']) {
    const [late, slow] = [heldAnswer(), heldAnswer()];
    let cost = 900000;
    const now = () => pendingBatch([pendingUnit(1, MODEL_A, { cost })], { tracking_no: 'T-1' });
    await withPage(liveBatch(now, async (method, path, body) => {
      if (path === '/batches/b-1') {
        await late.wait;
        return { status: 200, data: now() };
      }
      await slow.wait;
      cost = body.cost;
      return { status: 200, data: now().units[0] };
    }), async page => {
      await renderBatch(page.root, BATCH_CTX);
      editTracking(page);
      const old = putCost(page, 1, '95');
      late.give();
      await page.settle();
      const box = () => page.root.querySelector('#u1-cost');
      assert.notEqual(box(), old);
      assert.equal(box().value, '900000', '대답하기 전에는 저장된 값이에요');
      await reply(page, answer);
      assert.equal(box().value, answer === '예' ? '95' : '900000', '저장하는 동안에도 넣기로 한 값이 보여야 해요');
      if (answer === '아니요') assert.equal(globalThis.document.activeElement, box(), '없어진 칸에 커서를 두었어요');
      slow.give();
      await page.settle();
      assert.deepEqual([box().value, cost], answer === '예' ? ['95', 95] : ['900000', 900000]);
    });
  }
  // '아니요'로 되돌린 칸은 사람이 친 글이 아니에요. 커서가 있어도 다시 그릴 때 그사이 옆 사람이 넣은 값을 보여요.
  let theirs = 900000;
  const seen = () => pendingBatch([pendingUnit(1, MODEL_A, { cost: theirs })]);
  const late = heldAnswer();
  await withPage(liveBatch(seen, () => late.wait), async page => {
    await renderBatch(page.root, BATCH_CTX);
    editTracking(page);
    putCost(page, 1, '95');
    await reply(page, '아니요');
    theirs = 700000;
    late.give({ status: 200, data: seen() });
    await page.settle();
    const at = globalThis.document.activeElement;
    assert.deepEqual([at.id, at.value], ['u1-cost', '700000']);
  });
  // 저장이 안 된 칸(다시 치면 꼭 보내는 칸)이어도 창이 커서를 가져갈 때 또 묻지 않아요.
  let cut = true;
  const live = liveBatch(() => pendingBatch([pendingUnit(1, MODEL_A)]), (method, path, body) => ({ status: 200, data: pendingUnit(1, MODEL_A, { cost: body.cost }) }));
  await withPage((method, path, body) => {
    if (cut && method === 'PATCH') throw new TypeError('끊김');
    return live(method, path, body);
  }, async page => {
    await renderBatch(page.root, BATCH_CTX);
    const box = page.root.querySelector('#u1-cost');
    const proto = Object.getPrototypeOf(box);
    const { showModal } = proto;
    proto.showModal = function show() {
      showModal.call(this);
      globalThis.document.activeElement.dispatchEvent({ type: 'focusout', bubbles: true }); // 창이 커서를 가져가요
    };
    try {
      box.focus();
      page.type(box, '950000');
      box.dispatchEvent({ type: 'change', bubbles: true });
      page.type(box, '95'); // 답이 오기 전에 이어서 고쳐 쳐서, 그 칸에 치던 글이 남아요
      await page.settle();
      assert.equal(page.root.querySelector('#u1-cost'), box);
      cut = false;
      box.dispatchEvent({ type: 'change', bubbles: true });
      assert.equal(page.body.children.filter(el => el.tag === 'dialog').length, 1, '창이 뜨며 같은 칸을 또 물었어요');
      await reply(page, '예');
      assert.deepEqual([page.dialog(), sentCosts(page)], [null, [['/units/1', 950000], ['/units/1', 95]]]);
    } finally {
      proto.showModal = showModal;
    }
  });
});

// ── 입고가 칸 하나: 그사이 옆 사람이 넣은 값 (셋째 점검 PASTEOFFICE-9) ───────────────

/** 그 폰의 입고가 칸에 쳐요(엔터를 치기 전). */
function typeCost(page, id, text) {
  const box = page.root.querySelector(`#u${id}-cost`);
  if (globalThis.document.activeElement !== box) box.focus();
  edit(page, box, text);
}

/** 그 폰의 입고가를 다 치고 다른 폰의 칸으로 가요. */
function costDone(page, id, text, next) {
  typeCost(page, id, text);
  leave(page.root.querySelector(`#u${id}-cost`), page.root.querySelector(`#u${next}-cost`));
}

/** 잠깐 뒤에 다시 보는 타이머를 모아 둬요(4초 알림은 빼고). 부르면 그만큼 지난 것이에요. */
function holdTimers(page) {
  let timers = [];
  globalThis.setTimeout = (fn, ms) => {
    if (ms < 1000) timers.push(fn);
    return 0;
  };
  return async () => {
    const due = timers;
    timers = [];
    for (const fn of due) fn();
    await page.settle();
  };
}

test('cost_cell_asks_before_covering_what_a_colleague_saved', async () => {
  // 묶음을 연 뒤 옆 사람이 넣은 입고가는 이 화면에 없어요. 그 칸에 치면 말없이 덮었어요. 시트를 붙일 때처럼 지금 값을 보여 주고 물어요.
  for (const [was, theirs, text, mine, question] of [
    [null, 1110000, '1050000', 1050000, '1234569의 입고가가 그사이 1,110,000원으로 바뀌었어요. 1,050,000원으로 바꿀까요?'],
    [900000, null, '1050000', 1050000, '1234569의 입고가가 그사이 빈칸으로 바뀌었어요. 1,050,000원으로 바꿀까요?'],
    [900000, 1110000, '', null, '1234569의 입고가가 그사이 1,110,000원으로 바뀌었어요. 빈칸으로 바꿀까요?'],
  ]) {
    const cell = n => (n === null ? '' : String(n));
    for (const answer of ['아니요', '예']) {
      await withCosts([null, null, was, null], async (page, server, { shown }) => {
        server.costs[2] = theirs;
        costDone(page, 3, text, 4);
        await page.settle();
        assert.deepEqual([asks(page), server.costs[2], shown()[2]], [question, theirs, cell(theirs)], '옆 사람이 넣은 값을 말없이 덮었어요');
        const no = globalThis.document.activeElement;
        assert.deepEqual([no.textContent, pressEnter(no)], ['아니요', true], '칸에서 누른 Enter가 두 번 눌려서 대답이 됐어요');
        await reply(page, answer);
        const left = answer === '예' ? mine : theirs;
        const first = { cost: mine, was: { cost: was, state: 'pending' } };
        const bodies = answer === '예' ? [first, { cost: mine, was: { cost: theirs, state: 'pending' } }] : [first];
        assert.deepEqual([page.sends().map(c => c.body), server.costs[2], shown()[2]], [bodies, left, cell(left)], answer);
        // 저장 안 된 칸(다시 치면 꼭 보내는 칸)으로 남지 않아요: 그 칸에 들렀다 떠나도 또 보내거나 묻지 않아요.
        page.root.querySelector('#u3-cost').focus();
        leave(page.root.querySelector('#u3-cost'), page.root.querySelector('#u4-cost'));
        await page.settle();
        assert.deepEqual([page.sends().length, page.dialog(), page.toasts()], [bodies.length, null, []], answer);
      });
    }
  }
});

test('cost_cell_does_not_ask_about_what_this_screen_saved', async () => {
  // 느린 서버: 첫 답이 오기 전에 같은 칸을 또 고쳐요. 줄을 설 때의 값을 보내면 제가 앞서 넣은 값과 부딪쳐서, 떠날 때의 값을 보내요.
  await withCosts([null, null, null, null], async (page, server, { shown }) => {
    const late = heldAnswer();
    server.wait = late.wait;
    typeCost(page, 1, '30'); // 한 글자씩 쳐요. 치기 전에 보이던 값은 '30'이 아니라 빈칸이에요.
    costDone(page, 1, '300000', 2);
    costDone(page, 1, '310000', 2);
    await page.settle();
    assert.equal(page.sends().length, 1, '앞의 답이 오기 전에 보냈어요');
    server.wait = null;
    late.give();
    await page.settle();
    assert.deepEqual(page.sends().map(c => c.body), [
      { cost: 300000, was: { cost: null, state: 'pending' } }, { cost: 310000, was: { cost: 300000, state: 'pending' } },
    ]);
    assert.deepEqual([page.dialog(), server.costs[0], shown()[0]], [null, 310000, '310000']);
  });
  // 끊긴 줄: 저장은 됐는데 답도 다시 읽기도 끊겨서 화면은 옛 값이에요. 다시 친 값이 제가 넣은 값과 부딪쳐도 묻지 않고 넣어요.
  for (const again of ['300000', '310000']) {
    await withCosts([null, null, null, null], async (page, server, { shown }) => {
      Object.assign(server, { lost: 1, cut: true });
      costDone(page, 1, '300000', 2);
      await page.settle();
      assert.deepEqual([server.costs[0], shown()[0]], [300000, '']);
      Object.assign(server, { lost: null, cut: false, off: false });
      costDone(page, 1, again, 2);
      await page.settle();
      assert.deepEqual([page.dialog(), server.costs[0], shown()[0]], [null, Number(again), again], again);
      assert.equal(page.toasts().length, 2, '끊겼을 때의 알림뿐이에요(저장 · 다시 읽기)');
    });
  }
  // 옆 사람이 그사이 [확인]했어요. 입고가는 그대로라 묻지 않고, 전처럼 고쳐요. [확인]이 채운 입고가면 물어요.
  await withCosts([null, null, null, null], async (page, server, { shown }) => {
    server.done = true;
    costDone(page, 1, '300000', 2);
    await page.settle();
    assert.deepEqual([page.dialog(), server.costs[0], shown()[0], page.toasts()], [null, 300000, '300000', []]);
    assert.deepEqual(page.sends().map(c => c.body.was), [{ cost: null, state: 'pending' }, { cost: null, state: 'stock' }]);
    server.costs[1] = 1254000;
    costDone(page, 2, '310000', 3);
    await page.settle();
    assert.equal(asks(page), '1234568의 입고가가 그사이 1,254,000원으로 바뀌었어요. 310,000원으로 바꿀까요?');
  });
});

test('cost_cell_does_not_ask_about_what_this_screen_put_in_at_once', async () => {
  // [넣기]나 붙인 시트의 답을 기다리는 사이 그 폰의 칸을 치면, 그사이 바뀐 값은 제가 넣은 값이에요. 묻지 않고 마지막에 친 값을 넣어요.
  const { renderBatch } = await import('../view-batch.js');
  const costs = [null, null];
  const late = heldAnswer();
  const now = () => pendingBatch([1, 2].map(id => pendingUnit(id, MODEL_A, { cost: costs[id - 1] })));
  await withPage(liveBatch(now, async (method, path, sent) => {
    if (path === '/cost-wait/apply') {
      for (const id of sent.unit_ids) costs[id - 1] = sent.cost;
      await late.wait;
      return { status: 200, data: { updated: 2, skipped: [] } };
    }
    const id = Number(path.split('/').pop());
    if (sent.was.cost !== costs[id - 1]) return CHANGED;
    costs[id - 1] = sent.cost;
    return { status: 200, data: now().units[id - 1] };
  }), async page => {
    await renderBatch(page.root, BATCH_CTX);
    edit(page, page.root.querySelector('#mc-0'), '900000');
    const put = page.click(page.button('넣기'));
    typeCost(page, 2, '95');
    late.give();
    await put;
    await page.settle();
    costDone(page, 2, '950000', 1);
    await page.settle();
    assert.deepEqual([page.dialog(), costs], [null, [900000, 950000]], '[넣기]로 넣은 제 값을 물었어요');
  });
  await withCosts([null, null, null, null], async (page, server, { paste, shown }) => {
    const wait = heldAnswer();
    server.wait = wait.wait;
    await paste(1, '1234567\t900000\n1234568\t910000\n');
    assert.equal(page.sends().length, 1);
    typeCost(page, 1, '95');
    server.wait = null;
    wait.give();
    await page.settle();
    costDone(page, 1, '950000', 3);
    await page.settle();
    assert.deepEqual([page.dialog(), server.costs, shown()], [null, [950000, 910000, null, null], ['950000', '910000', '', '']], '붙인 시트로 넣은 제 값을 물었어요');
  });
});

test('cost_clash_with_a_cut_line_says_so_and_asks_next_time', async () => {
  // 옆 사람이 넣은 값과 부딪친 뒤 줄이 끊겨서 그 값을 못 읽었어요. 덮지도 묻지도 않고 알린 뒤, 다시 치면 그때 물어요.
  await withCosts([null, null, null, null], async (page, server, { shown }) => {
    server.costs[0] = 1110000;
    server.hold = { then: (_, cut) => cut(new TypeError('끊김')) };
    costDone(page, 1, '1050000', 2);
    await page.settle();
    assert.deepEqual([page.dialog(), server.costs[0], shown()[0], page.toasts().length], [null, 1110000, '', 2]);
    server.hold = null;
    costDone(page, 1, '1050000', 2);
    await page.settle();
    // '예'인데 저장이 안 되면 알리고, 옆 사람이 넣은 값이 보여요.
    server.fail = 1;
    await reply(page, '예');
    assert.deepEqual([page.dialog(), server.costs[0], shown()[0], page.toasts().pop()], [null, 1110000, '1110000', '잠깐 뒤 다시 해 주세요']);
    server.fail = null;
    // 이제 본 값이라 고치면 그대로 들어가요.
    costDone(page, 1, '1050000', 2);
    await page.settle();
    assert.deepEqual([page.dialog(), server.costs[0], shown()[0]], [null, 1050000, '1050000']);
  });
});

test('cost_clash_question_waits_until_the_typing_is_done', async () => {
  // 느린 서버: 다음 폰의 입고가를 치는 도중에 창이 뜨면, 커서를 뺏긴 칸의 치다 만 '98'이 저장돼요. 다 치고 나서 물어요.
  await withCosts([null, null, null, null], async (page, server, { shown }) => {
    const later = holdTimers(page);
    const late = heldAnswer();
    server.wait = late.wait;
    server.costs[0] = 1110000;
    server.costs[1] = 1120000;
    costDone(page, 1, '1050000', 2);
    typeCost(page, 2, '98');
    server.wait = null;
    late.give();
    await page.settle();
    await later();
    const box = page.root.querySelector('#u2-cost');
    assert.deepEqual([page.dialog(), globalThis.document.activeElement, shown()], [null, box, ['1110000', '98', '', '']], '치는 도중에 물었어요');
    costDone(page, 2, '980000', 3);
    await page.settle();
    // 둘째 폰도 부딪쳤어요. 물음은 하나씩만 떠요: 창이 겹치면 앞의 창을 누르던 것이 뒤의 대답이 돼요.
    await later();
    const open = () => page.body.children.filter(el => el.tag === 'dialog').length;
    const said = [];
    for (let i = 0; i < 2; i += 1) {
      assert.equal(open(), 1);
      said.push(asks(page));
      await reply(page, '예');
      await later();
    }
    assert.deepEqual(said.sort(), [
      '1234567의 입고가가 그사이 1,110,000원으로 바뀌었어요. 1,050,000원으로 바꿀까요?',
      '1234568의 입고가가 그사이 1,120,000원으로 바뀌었어요. 980,000원으로 바꿀까요?',
    ]);
    assert.deepEqual([open(), server.costs, shown()], [0, [1050000, 980000, null, null], ['1050000', '980000', '', '']]);
  });
  // 물음이 뜨기 전에 그 칸을 또 고쳤으면 마지막에 친 값만 물어요.
  await withCosts([null, null, null, null], async (page, server) => {
    const later = holdTimers(page);
    const late = heldAnswer();
    server.wait = late.wait;
    server.costs[3] = 1110000;
    const box = page.root.querySelector('#u4-cost');
    typeCost(page, 4, '1050000');
    delete box.before;
    box.dispatchEvent({ type: 'change', bubbles: true }); // 맨 아랫줄에서 Enter
    typeCost(page, 4, '1060');
    server.wait = null;
    late.give();
    await page.settle();
    assert.deepEqual([page.dialog(), box.value], [null, '1060']);
    costDone(page, 4, '1060000', 1);
    await page.settle();
    await later();
    assert.equal(asks(page), 'QW3RT5YU8P의 입고가가 그사이 1,110,000원으로 바뀌었어요. 1,060,000원으로 바꿀까요?');
    await reply(page, '예');
    await later();
    assert.deepEqual([page.dialog(), server.costs[3]], [null, 1060000]);
  });
});

test('cost_clash_question_does_not_wait_when_nobody_is_typing', async () => {
  // 맨 아랫줄에서 Enter를 치면 커서는 그 칸에 남아 있어도 다 친 거예요. 그 칸을 떠나기를 기다리지 않고 물어요.
  const enter = box => {
    delete box.before;
    box.dispatchEvent({ type: 'change', bubbles: true });
  };
  for (const [clash, again, question] of [
    [0, [], '1234567의 입고가가 그사이 1,110,000원으로 바뀌었어요. 1,050,000원으로 바꿀까요?'], // 윗줄 폰의 물음
    [3, ['90000', '900000'], 'QW3RT5YU8P의 입고가가 그사이 1,110,000원으로 바뀌었어요. 900,000원으로 바꿀까요?'], // 하나 지웠다가 같은 값을 다시 쳤어요
  ]) {
    await withCosts([null, null, null, null], async (page, server) => {
      const late = heldAnswer();
      server.wait = late.wait;
      server.costs[clash] = 1110000;
      costDone(page, 1, '1050000', 4);
      const box = page.root.querySelector('#u4-cost');
      typeCost(page, 4, '900000');
      enter(box);
      for (const text of again) typeCost(page, 4, text);
      server.wait = null;
      late.give();
      await page.settle();
      assert.deepEqual([asks(page), globalThis.document.activeElement.textContent], [question, '아니요']);
    });
  }
});

test('cost_clash_seen_only_after_the_typing_began_asks_too', async () => {
  // 치는 사이 다른 칸의 답으로 표를 다시 그리면 화면은 옆 사람이 넣은 값을 알지만, 치던 칸은 그대로라 사람은 못 봤어요.
  for (const [before, question] of [['1', '1234569의 입고가가 그사이 1,110,000원으로 바뀌었어요. 1,050,000원으로 바꿀까요?'], ['', null]]) {
    await withCosts([null, null, null, null], async (page, server) => {
      const late = heldAnswer();
      server.wait = late.wait;
      server.fail = 1;
      costDone(page, 1, '900000', 3);
      if (before) typeCost(page, 3, before);
      server.costs[2] = 1110000;
      server.wait = null;
      late.give();
      await page.settle();
      const box = page.root.querySelector('#u3-cost');
      assert.equal(box.value, before || '1110000', '커서만 둔 칸이면 그 값이 보여요');
      costDone(page, 3, '1050000', 4);
      await page.settle();
      assert.deepEqual([asks(page), server.costs[2]], [question, question ? 1110000 : 1050000], before);
    });
  }
});

test('cost_clash_in_the_last_row_shows_what_was_saved', async () => {
  // 맨 아랫줄에서 Enter를 치면 커서가 그 칸에 남고, 물음이 닫히면 그 칸으로 돌아와요. 그 칸에도 저장된 값이 보여야 해요.
  for (const [answer, left] of [['아니요', 1110000], ['예', 1050000]]) {
    await withCosts([null, null, null, null], async (page, server) => {
      const box = page.root.querySelector('#u4-cost');
      const proto = Object.getPrototypeOf(box);
      const { showModal, close } = proto;
      proto.showModal = function show() {
        this.back = globalThis.document.activeElement;
        showModal.call(this);
      };
      proto.close = function shut() {
        close.call(this);
        this.back.focus();
      };
      try {
        server.costs[3] = 1110000;
        typeCost(page, 4, '1050000');
        box.dispatchEvent({ type: 'change', bubbles: true });
        await page.settle();
        assert.deepEqual([asks(page), box.value], ['QW3RT5YU8P의 입고가가 그사이 1,110,000원으로 바뀌었어요. 1,050,000원으로 바꿀까요?', '1110000']);
        await reply(page, answer);
        assert.deepEqual([page.root.querySelector('#u4-cost'), globalThis.document.activeElement], [box, box]);
        assert.deepEqual([server.costs[3], box.value], [left, String(left)], answer);
      } finally {
        Object.assign(proto, { showModal, close });
      }
    });
  }
});

test('cost_clash_in_the_last_row_asks_when_the_first_value_comes_back', async () => {
  // 맨 아랫줄(한 대짜리 묶음도요)은 Enter를 쳐도 커서가 그 칸에 남아요. 저장한 뒤 옆 사람이 처음 값으로 되돌려 놓았으면, 그 칸을 이어서 고칠 때 물어요.
  const question = 'QW3RT5YU8P의 입고가가 그사이 400,000원으로 바뀌었어요. 310,000원으로 바꿀까요?';
  for (const [again, fail, want] of [
    ['답이 온 뒤', null, [question, 400000]], ['답이 오기 전', null, [question, 400000]],
    ['답이 오기 전', 4, [null, 310000]], // 앞의 것이 저장되지 않았으면 처음 값은 되돌린 것이 아니라 그대로예요
  ]) {
    await withCosts([null, null, null, 400000], async (page, server) => {
      const box = page.root.querySelector('#u4-cost');
      const enter = () => {
        delete box.before;
        box.dispatchEvent({ type: 'change', bubbles: true });
      };
      const late = heldAnswer();
      Object.assign(server, { wait: late.wait, fail });
      typeCost(page, 4, '300000');
      enter();
      if (again === '답이 오기 전') typeCost(page, 4, '310000');
      server.wait = null;
      late.give();
      await page.settle();
      assert.equal(server.costs[3], fail ? 400000 : 300000);
      server.fail = null;
      server.costs[3] = 400000;
      if (again === '답이 온 뒤') typeCost(page, 4, '310000');
      enter();
      await page.settle();
      assert.deepEqual([asks(page), server.costs[3]], want, `${again}, 저장 안 됨: ${fail !== null}`);
    });
  }
});

test('cost_clash_asks_when_a_colleague_clears_what_my_sheet_put_in', async () => {
  // 빈칸을 치기 시작한 뒤에 제가 붙인 시트가 그 칸을 채웠어요. 친 값이 저장되지 않았어도 빈칸은 이제 본 값이 아니에요: 옆 사람이 비운 거예요.
  await withCosts([null, null, null, null], async (page, server, { paste, shown }) => {
    const late = heldAnswer();
    server.wait = late.wait;
    await paste(1, '1234567\t900000\n');
    typeCost(page, 1, '95');
    server.wait = null;
    late.give();
    await page.settle();
    server.fail = 1;
    costDone(page, 1, '950000', 3);
    await page.settle();
    assert.deepEqual([server.costs[0], shown()[0]], [900000, '900000']);
    server.fail = null;
    server.costs[0] = null;
    costDone(page, 1, '960000', 3);
    await page.settle();
    assert.deepEqual([asks(page), server.costs[0]], ['1234567의 입고가가 그사이 빈칸으로 바뀌었어요. 960,000원으로 바꿀까요?', null]);
  });
});

test('cost_clash_question_gives_the_cursor_back', async () => {
  // Enter로 다음 칸에 와 있어요. 마우스로 대답하면 브라우저는 그 칸에 초점만 돌려주고 글 넣을 자리는 안 돌려줘서, 이어서 친 입고가가 안 들어가요.
  // 묻는 사이 다른 폰의 답으로 표를 다시 그렸으면 그 칸은 새것이에요.
  for (const redrawn of [false, true]) {
    await withCosts([null, null, null, null], async (page, server) => {
      const late = heldAnswer();
      if (redrawn) {
        Object.assign(server, { wait: late.wait, fail: 4 });
        costDone(page, 4, '900000', 1);
        await page.settle();
        server.wait = null;
      }
      server.costs[0] = 1110000;
      costDone(page, 1, '1050000', 2);
      const cell = globalThis.document.activeElement;
      Object.assign(cell, { selectionStart: 2, selectionEnd: 3 });
      await page.settle();
      assert.ok(asks(page));
      late.give();
      await page.settle();
      assert.equal(page.root.querySelector('#u2-cost') === cell, !redrawn);
      await reply(page, '아니요');
      const at = globalThis.document.activeElement;
      assert.deepEqual([at.id, at.caret, page.root.contains(at)], ['u2-cost', [2, 3], true], `다시 그림: ${redrawn}`);
    });
  }
});

test('cost_clash_asks_again_when_it_changed_again_and_tells_after_leaving', async () => {
  // 묻는 사이 옆 사람이 또 고쳤으면 그 값으로 다시 물어요.
  await withCosts([null, null, null, null], async (page, server) => {
    server.costs[0] = 1110000;
    costDone(page, 1, '1050000', 2);
    await page.settle();
    server.costs[0] = 1120000;
    await reply(page, '예');
    assert.deepEqual([asks(page), server.costs[0]], ['1234567의 입고가가 그사이 1,120,000원으로 바뀌었어요. 1,050,000원으로 바꿀까요?', 1120000]);
    // 묻는 사이 [확인]만 했으면 이미 '예'라고 한 값이라 또 묻지 않아요.
    server.done = true;
    await reply(page, '예');
    assert.deepEqual([page.dialog(), server.costs[0]], [null, 1050000]);
  });
  // 다 저장한 뒤에 다시 보이는 앞의 값은 제가 넣은 값이 아니라 옆 사람이 되돌려 놓은 값이에요.
  await withCosts([null, null, null, null], async (page, server) => {
    for (const text of ['300000', '310000']) {
      costDone(page, 1, text, 2);
      await page.settle();
    }
    server.costs[0] = 300000;
    costDone(page, 1, '320000', 2);
    await page.settle();
    assert.deepEqual([asks(page), server.costs[0]], ['1234567의 입고가가 그사이 300,000원으로 바뀌었어요. 320,000원으로 바꿀까요?', 300000]);
  });
  // 서버가 까닭 없이 자꾸 바뀌었다고 하면 몇 번만 해 보고 알려요(끝없이 보내지 않아요).
  const { renderBatch } = await import('../view-batch.js');
  await withPage(liveBatch(() => pendingBatch([pendingUnit(1, null)]), () => CHANGED), async page => {
    await renderBatch(page.root, BATCH_CTX);
    putCost(page, 1, '900000');
    await page.settle();
    assert.deepEqual([page.sends().length, page.dialog(), page.toasts()],
      [4, null, ['T000001의 입고가를 넣지 못했어요: 그사이 다른 사람이 바꿨어요. 다시 열어서 봐 주세요']]);
  });
  // 다른 화면으로 갔으면 그 화면 위에 묻지 않아요. 덮지 않고, 어느 폰인지 알려요.
  await withCosts([null, null, null, null], async (page, server) => {
    server.costs[0] = 1110000;
    costDone(page, 1, '1050000', 2);
    page.root.isConnected = false;
    await page.settle();
    assert.deepEqual([page.dialog(), server.costs[0], page.sends().length, page.toasts()],
      [null, 1110000, 1, ['1234567의 입고가를 넣지 못했어요: 그사이 다른 사람이 바꿨어요. 다시 열어서 봐 주세요']]);
  });
});

test('confirm_waits_for_the_answer_about_a_cost_clash', async () => {
  // 입고가를 치자마자 [확인]을 눌렀는데 옆 사람이 넣은 값과 부딪쳤어요. 대답 전에는 확인하지 않고, '아니요'면 멈춰요.
  for (const [answer, left, confirmed] of [['예', 1050000, true], ['아니요', 1110000, false]]) {
    await withCosts([null, 900000, 900000, 900000], async (page, server, { confirm }) => {
      server.costs[0] = 1110000;
      costDone(page, 1, '1050000', 2);
      const press = page.click(confirm());
      await page.settle();
      assert.deepEqual([page.dialog() !== null, server.done], [true, false], '대답하기 전에 [확인]을 보냈어요');
      await reply(page, answer);
      await press;
      await page.settle();
      assert.deepEqual([server.costs[0], server.done], [left, confirmed], answer);
      if (!confirmed) assert.deepEqual(page.toasts(), ['방금 고친 것이 저장되지 않아서 확인하지 않았어요. 고친 칸을 보고 다시 눌러 주세요']);
    });
  }
});

test('confirm_next_button_waits_for_typing', async () => {
  // [확인] 뒤 [다음 묶음] 목록이 늦게 오는 사이 입고가를 치고 있으면 커서를 그 단추로 빼앗지 않아요. 안 치고 있으면 그 단추로 가요.
  const { renderBatch } = await import('../view-batch.js');
  for (const typing of [true, false]) {
    const late = heldAnswer();
    let state = 'pending';
    const now = () => pendingBatch([pendingUnit(1, MODEL_A, { state: state === 'pending' ? 'pending' : 'stock', cost: 900000 })],
      { state, confirm_blockers: state === 'pending' ? [] : ['not_pending'] });
    const base = liveBatch(now, () => {
      state = 'confirmed';
      return { status: 200, data: { state, stock_count: 1, sold_count: 0, cost_wait_count: 0 } };
    });
    const route = (method, path, sent) => (state === 'confirmed' && path === '/batches?state=pending' ? late.wait : base(method, path, sent));
    await withPage(route, async page => {
      page.root.isConnected = true; // [다음 묶음]은 이 화면이 아직 떠 있을 때만 그려요.
      await renderBatch(page.root, BATCH_CTX);
      await page.click(page.button('확인', page.root.querySelector('.batch-bar')));
      await page.settle();
      const box = page.root.querySelector('#u1-cost');
      if (typing) {
        box.focus();
        page.type(box, '330');
      }
      late.give({ status: 200, data: { batches: [{ batch_id: 'b-2', registered_at: 1, mine: false }] } });
      await page.settle();
      const next = page.button('다음 묶음');
      assert.ok(next, '[다음 묶음]이 없어요');
      const at = globalThis.document.activeElement;
      if (typing) assert.ok(at === box, '치던 칸에서 커서를 빼앗았어요');
      else {
        assert.ok(at === next, '[다음 묶음]으로 가지 않았어요');
        assert.equal(pressEnter(next), true, '[확인]의 Enter가 두 번 눌려서 다음 묶음까지 넘어가요');
      }
    });
  }
});

test('confirm_and_apply_can_be_pressed_again_after_a_cut', async () => {
  // 요청도 그 뒤 다시 읽기도 끊기면 마지막으로 아는 값으로 다시 그려요. 다시 이어지면 [넣기](Enter도) · [확인]을 다시 누를 수 있어야 해요.
  const { renderBatch } = await import('../view-batch.js');
  let cut = false;
  const base = liveBatch(() => pendingBatch([pendingUnit(1, MODEL_A)]), (method, path, sent) => ({
    status: 200,
    data: path === '/cost-wait/apply' ? { updated: sent.unit_ids.length, skipped: [] }
      : { state: 'confirmed', stock_count: 1, sold_count: 0, cost_wait_count: 1 },
  }));
  const route = (method, path, sent) => {
    if (cut) throw new TypeError('끊김');
    return base(method, path, sent);
  };
  await withPage(route, async page => {
    await renderBatch(page.root, BATCH_CTX);
    page.type(page.root.querySelector('#mc-0'), '950000');
    for (const [name, press, done] of [
      ['넣기', () => pressEnter(page.root.querySelector('#mc-0')), '1대에 넣었어요'],
      ['확인', () => page.button('확인', page.root.querySelector('.batch-bar')).click(), '확인했어요. 재고 1대, 원가 대기 1대'],
    ]) {
      cut = true;
      press();
      await page.settle();
      assert.equal(page.button(name).disabled, false, `끊긴 뒤 [${name}] 단추가 꺼진 채로 남았어요`);
      cut = false;
      press();
      await page.settle();
      assert.equal(page.toasts().pop(), done);
    }
    assert.deepEqual(page.sends().map(c => c.path), ['/cost-wait/apply', '/cost-wait/apply', '/batches/b-1/confirm', '/batches/b-1/confirm']);
  });
});

test('batch_confirm_asks_when_a_typed_model_cost_was_not_applied', async () => {
  const { renderBatch } = await import('../view-batch.js');
  const ask = '모델별 입고가에 적은 값을 아직 안 넣었어요. 그대로 확인할까요?';
  const now = () => pendingBatch([pendingUnit(1, MODEL_A), pendingUnit(2, MODEL_B, { cost: 400000 })]);
  const send = () => ({ status: 200, data: { state: 'confirmed', stock_count: 2, sold_count: 0, cost_wait_count: 1 } });
  await withPage(liveBatch(now, send), async page => {
    await renderBatch(page.root, BATCH_CTX);
    const press = async answer => {
      const done = page.click(page.button('확인', page.root.querySelector('.batch-bar')));
      const dlg = page.dialog();
      const question = dlg && dlg.children[0].textContent;
      if (dlg) await page.click(page.button(answer, dlg));
      await done;
      await page.settle();
      return question;
    };
    page.type(page.root.querySelector('#mc-0'), '950000');
    assert.equal(await press('아니요'), ask);
    assert.deepEqual(page.sends(), [], '아니요면 확인하지 않아요');
    assert.equal(page.root.querySelector('#mc-0').value, '950000');
    assert.equal(await press('예'), ask);
    assert.deepEqual(page.sends().map(c => c.path), ['/batches/b-1/confirm']);
    // 빈 칸이 없는 모델에 남은 글이나 빈칸뿐인 글은 묻지 않아요.
    page.type(page.root.querySelector('#mc-0'), '  ');
    page.type(page.root.querySelector('#mc-1'), '410000');
    assert.equal(await press('예'), null, '넣을 데가 없는 값까지 물어요');
    assert.equal(page.sends().length, 2);
  });
});

test('batch_leaving_asks_while_a_typed_model_cost_is_not_in', async () => {
  // SEAMPC-9: 모델별 입고가에 적고 [넣기]를 안 한 채 [목록으로]나 메뉴를 누르면 묻지 않고 사라졌어요. [확인]이 묻는 것과 같은 값만 세고,
  // [확인]에서 그대로 두기로 한 값은 [다음 묶음]으로 갈 때 또 묻지 않아요.
  const { renderBatch } = await import('../view-batch.js');
  let done = false;
  const units = () => [
    pendingUnit(1, MODEL_A, done ? { state: 'stock', confirmed: true } : {}),
    pendingUnit(2, MODEL_B, { cost: 400000, ...(done ? { state: 'stock', confirmed: true } : {}) }),
  ];
  const now = () => (done ? { ...confirmedBatch([]), units: units(), unit_count: 2 } : pendingBatch(units()));
  let left = () => null;
  await withPage(liveBatch(now, (method, path) => {
    if (path === '/cost-wait/apply') return { status: 200, data: { updated: 1, skipped: [] } };
    done = true;
    return { status: 200, data: { state: 'confirmed', stock_count: 2, sold_count: 0, cost_wait_count: 1 } };
  }), async page => {
    await renderBatch(page.root, { ...BATCH_CTX, setLeave: fn => { left = fn; } });
    const type = (i, text) => page.type(page.root.querySelector(`#mc-${i}`), text);
    assert.equal(left(), 0, '아무것도 안 적었는데 물어요');
    type(1, '410000');
    assert.equal(left(), 0, '넣을 데가 없는 값까지 물어요');
    type(0, '  ');
    assert.equal(left(), 0, '빈칸뿐인데 물어요');
    type(0, '950000');
    assert.equal(left(), 1);
    const press = async answer => {
      const wait = page.click(page.button('확인', page.root.querySelector('.batch-bar')));
      await page.click(page.button(answer, page.dialog()));
      await wait;
      await page.settle();
    };
    await press('아니요');
    assert.equal(left(), 1, '[확인]을 그만뒀는데 묻지 않아요');
    await press('예');
    assert.ok(done);
    assert.equal(page.root.querySelector('#mc-0').value, '950000', '적은 값은 그대로 남아요');
    assert.equal(left(), 0, '[확인]에서 물은 값을 다음 묶음으로 갈 때 또 물어요');
    type(0, '960000');
    assert.equal(left(), 1, '[확인] 뒤에 새로 적은 값인데 묻지 않아요');
    await page.click(page.button('넣기', page.root.querySelector('#mc-0').parentNode));
    await page.settle();
    assert.equal(left(), 0, '넣은 값을 아직 세고 있어요');
  });
});

test('batch_leaving_asks_again_for_costs_the_confirm_did_not_cover', async () => {
  // SEAMPC-9: [확인]에서 그대로 두기로 한 값이라도 [확인]이 안 됐으면 떠날 때 물어요. [확인]의 답을 기다리는 사이 새로 적은 값도 물어요(물은 적이 없어요).
  const { renderBatch } = await import('../view-batch.js');
  const late = heldAnswer();
  let confirm = () => { throw new Error('끊김'); };
  let left = () => null;
  await withPage(liveBatch(() => pendingBatch([pendingUnit(1, MODEL_A)]), () => confirm()), async page => {
    await renderBatch(page.root, { ...BATCH_CTX, setLeave: fn => { left = fn; } });
    const type = text => page.type(page.root.querySelector('#mc-0'), text);
    const press = async () => {
      page.click(page.button('확인', page.root.querySelector('.batch-bar')));
      await page.click(page.button('예', page.dialog()));
      await page.settle();
    };
    type('950000');
    await press();
    assert.equal(left(), 1, '[확인]이 안 됐는데 떠날 때 묻지 않아요');
    confirm = () => late.wait;
    await press();
    type('960000');
    late.give({ status: 200, data: { state: 'confirmed', stock_count: 1, sold_count: 0, cost_wait_count: 1 } });
    await page.settle();
    assert.equal(page.toasts().length, 2, '[확인]은 두 번째에 돼야 해요');
    assert.equal(left(), 1, '[확인]의 답을 기다리는 사이 새로 적은 값을 묻지 않아요');
    type('950000');
    assert.equal(left(), 0, '[확인]에서 물은 값을 또 물어요');
  });
});

test('typed_model_cost_goes_with_the_phones_when_the_supplier_moves_their_names', async () => {
  // 폰클 이름은 거래처마다 달라서 거래처를 바로잡으면 폰의 모델도 바뀌어요. 적고 [넣기]를 안 한 값이 앞 모델에 남아 사라지면, [확인]이 묻지도 않고
  // 출고가로 넣어요.
  const { renderBatch } = await import('../view-batch.js');
  const NEW = { ...MODEL_A, model_id: 9, model_name_id: 5, model_name: 'SM-T001N-NEW' };
  const list = [1, 2, 3].map(n => ({ supplier_id: n, name: `가상대리점${n}`, active: true, cost_rule: 'release_price' }));
  const named = new Map([[1, MODEL_A], [2, NEW], [3, null]]); // 셋째는 처음 온 거래처라 이름을 몰라요
  let supplier = list[0];
  let own = null; // 1번 폰에 사람이 붙인 이름(거래처를 따라가지 않아요)
  const now = () => pendingBatch([
    pendingUnit(1, own || named.get(supplier.supplier_id)), pendingUnit(2, named.get(supplier.supplier_id)), pendingUnit(3, MODEL_B, { cost: 400000 }),
  ], { supplier });
  const live = liveBatch(now, (method, path, sent) => {
    if (sent.supplier_id) supplier = list.find(x => x.supplier_id === sent.supplier_id);
    return { status: 200, data: now() };
  });
  let left = () => null;
  await withPage((method, path, sent) => (path === '/suppliers' ? { status: 200, data: { suppliers: list } } : live(method, path, sent)), async page => {
    await renderBatch(page.root, { ...BATCH_CTX, setLeave: fn => { left = fn; } });
    const cell = id => page.root.querySelector(`input[data-model="${id}"]`);
    const cells = () => [7, 9, 8].map(id => (cell(id) ? cell(id).value : null));
    const turn = async id => {
      page.root.querySelector('#b-supplier').value = String(id);
      page.root.querySelector('#b-supplier').dispatchEvent({ type: 'change' });
      await page.settle();
      return cells();
    };
    page.type(cell(7), '777000');
    assert.deepEqual(await turn(2), [null, '777000', ''], '새 이름의 칸에 그대로 있어요');
    const done = page.click(page.button('확인', page.root.querySelector('.batch-bar')));
    assert.equal(page.dialog()?.children[0].textContent, '모델별 입고가에 적은 값을 아직 안 넣었어요. 그대로 확인할까요?');
    await page.click(page.button('아니요', page.dialog()));
    await done;
    // 이름이 비면 넣을 칸이 없어요. 그 폰에 맡아 두었다고 말하고, 떠날 때도 묻고, 이름이 붙으면 그 칸에 적어요
    assert.deepEqual(await turn(3), [null, null, '']);
    const said = () => page.root.querySelector('.model-costs').textContent.includes('이름이 없는 폰 2대에 적어 둔 입고가는 이름을 붙이면 그 모델의 칸에 적어요: 777,000원');
    assert.deepEqual([said(), left() > 0], [true, true]);
    own = MODEL_A;
    editTracking(page);
    await page.settle();
    assert.deepEqual(cells(), ['777000', null, '']);
    own = null;
    assert.deepEqual(await turn(1), ['777000', null, '']);
    assert.equal(said(), false);
    // 사람이 이름을 붙인 폰은 남고 나머지만 바뀌면 두 칸에 다 있어요. 새 이름의 칸에 이미 적은 값은 그대로예요
    own = MODEL_A;
    assert.deepEqual(await turn(2), ['777000', '777000', '']);
    page.type(cell(9), '650000');
    own = null;
    editTracking(page);
    await page.settle();
    assert.deepEqual(cells(), [null, '650000', '']);
    // 거래처는 그대로인데 한 대만 다른 이름을 붙이면 다른 폰일 수 있어서 값은 앞 모델에만 둬요
    own = MODEL_A;
    editTracking(page);
    await page.settle();
    assert.deepEqual(cells(), ['', '650000', '']);
  });
});

test('supplier_change_that_moves_names_says_so', async () => {
  // 붙여넣기 입고 3-2: 폰클 이름은 거래처마다 달라서, 확인 전에 거래처를 바로잡으면 서버가 이름도 맞춰요(names_moved). 말없이 바뀌면 안 돼요.
  const { renderBatch } = await import('../view-batch.js');
  const list = [1, 2, 3, 4].map(n => ({ supplier_id: n, name: `가상대리점${n}`, active: true, cost_rule: 'release_price' }));
  let supplier = list[0];
  const now = () => pendingBatch([pendingUnit(1, MODEL_A)], { supplier });
  const counts = { 1: [0, 0, 0], 2: [3, 0, 0], 3: [0, 4, 0], 4: [1, 2, 5] };
  const live = liveBatch(now, (method, path, sent) => {
    supplier = list.find(x => x.supplier_id === sent.supplier_id);
    const [moved, cleared, kept] = counts[sent.supplier_id];
    return { status: 200, data: { ...now(), cost_cleared: 0, names_moved: moved, names_cleared: cleared, names_kept: kept } };
  });
  await withPage((method, path, sent) => (path === '/suppliers' ? { status: 200, data: { suppliers: list } } : live(method, path, sent)), async page => {
    await renderBatch(page.root, BATCH_CTX);
    const turn = async id => {
      const before = page.toasts().length;
      page.root.querySelector('#b-supplier').value = id;
      page.root.querySelector('#b-supplier').dispatchEvent({ type: 'change' });
      await page.settle();
      return page.toasts().slice(before);
    };
    assert.deepEqual(await turn('2'), ['거래처를 따라 모델 이름이 3대 바뀌었어요. 한 번 봐 주세요']);
    assert.deepEqual(await turn('1'), []);
    // 새 거래처의 이름을 몰라서 비운 것은 바뀐 것이 아니에요: 사람이 골라야 [확인]할 수 있어요
    assert.deepEqual(await turn('3'), ['이 거래처의 이름을 몰라서 4대의 모델 이름을 비웠어요. [이름 붙이기]로 골라 주세요']);
    // 사람이 골랐거나 이미 [확인]한 이름은 그대로 두고, 이 거래처의 이름과 다를 수 있다고 말해요
    assert.deepEqual(await turn('4'), [
      '거래처를 따라 모델 이름이 1대 바뀌었어요. 한 번 봐 주세요',
      '이 거래처의 이름을 몰라서 2대의 모델 이름을 비웠어요. [이름 붙이기]로 골라 주세요',
      '이미 정한 모델 이름 5대는 그대로 뒀어요. 이 거래처의 이름과 다르면 [이름 바꾸기]로 고쳐 주세요',
    ]);
  });
});

test('supplier_change_that_clears_costs_asks_first', async () => {
  // 설치 전 점검 NEWEYE-5: 확인한 묶음에서 거래처를 '입고가 나중에' 거래처로 잘못 고르면(칸에서 ↓ 한 번이면 돼요) 저절로 들어간 입고가가 모두
  // 지워지고 나서야 알려 줬어요. 이제 몇 대가 지워지는지 말하고 먼저 물어요. 지워질 것이 없으면 묻지 않아요.
  const { renderBatch } = await import('../view-batch.js');
  const list = [
    { supplier_id: 1, name: '가상대리점', active: true, cost_rule: 'release_price' },
    { supplier_id: 2, name: '가상대리점2', active: true, cost_rule: 'cost_wait' },
    { supplier_id: 3, name: '가상대리점3', active: true, cost_rule: 'release_price' },
  ];
  const auto = { state: 'stock', confirmed: true, cost: 319000, cost_auto: true };
  // 저절로 든 것 셋(반려된 폰의 것도 서버가 지워요), 손으로 넣은 것 하나, 빈 것 하나.
  let units = [
    pendingUnit(1, MODEL_A, auto), pendingUnit(2, MODEL_A, auto), pendingUnit(3, MODEL_A, { ...auto, state: 'rejected' }),
    pendingUnit(4, MODEL_A, { ...auto, cost_auto: false }), pendingUnit(5, MODEL_A, { state: 'stock', confirmed: true }),
  ];
  let supplier = list[0];
  const now = () => ({ ...confirmedBatch([]), units, unit_count: units.length, supplier: { supplier_id: supplier.supplier_id, name: supplier.name } });
  const live = liveBatch(now, (method, path, sent) => {
    if (method !== 'PATCH' || path !== '/batches/b-1') throw new Error(`모르는 요청이에요: ${method} ${path}`);
    supplier = list.find(x => x.supplier_id === sent.supplier_id);
    const gone = supplier.cost_rule === 'cost_wait' ? units.filter(u => u.cost_auto) : [];
    units = units.map(u => (gone.includes(u) ? { ...u, cost: null, cost_auto: false } : u));
    return { status: 200, data: { ...now(), cost_cleared: gone.length } };
  });
  const route = (method, path, sent) => (path === '/suppliers' ? { status: 200, data: { suppliers: list } } : live(method, path, sent));
  await withPage(route, async page => {
    await renderBatch(page.root, BATCH_CTX);
    const sel = () => page.root.querySelector('#b-supplier');
    const pick = async id => {
      sel().value = String(id);
      sel().dispatchEvent({ type: 'change' });
      await page.settle();
    };
    const say = async text => {
      await page.click(page.button(text, page.dialog()));
      await page.settle();
    };
    await pick(2);
    assert.deepEqual(page.sends(), [], '묻지 않고 거래처를 바꿨어요');
    assert.equal(page.dialog().querySelector('p.ask-title').textContent, '저절로 들어간 입고가 3대가 지워져요. 거래처를 바꿀까요?');
    await say('아니요');
    assert.deepEqual(page.sends(), []);
    assert.equal(sel().value, '1', '[아니요]인데 고른 거래처가 칸에 남아 있어요');
    // 지워질 것이 없는 거래처는 묻지 않아요.
    await pick(3);
    assert.equal(page.dialog(), null);
    assert.deepEqual(page.sends().map(c => c.body), [{ supplier_id: 3 }]);
    await pick(2);
    await say('예');
    assert.deepEqual(page.sends().map(c => c.body), [{ supplier_id: 3 }, { supplier_id: 2 }]);
    assert.deepEqual(page.toasts(), ['저절로 들어간 입고가 3대를 지웠어요']);
    assert.equal(sel().value, '2');
    // 저절로 든 것이 하나도 없으면 같은 거래처여도 묻지 않아요(손으로 넣은 입고가는 지워지지 않아요).
    await pick(1);
    await pick(2);
    assert.equal(page.dialog(), null);
    assert.equal(page.sends().length, 4);
  });
  // 거래처를 아직 안 고른 묶음에서 [아니요]면 '거래처를 골라 주세요'로 돌아가요.
  const none = { ...confirmedBatch([]), units: [pendingUnit(1, MODEL_A, auto)], unit_count: 1 };
  const bare = liveBatch(() => none, () => { throw new Error('보내는 요청이 없어야 해요'); });
  await withPage((method, path, sent) => (path === '/suppliers' ? { status: 200, data: { suppliers: list } } : bare(method, path, sent)), async page => {
    await renderBatch(page.root, BATCH_CTX);
    const sel = page.root.querySelector('#b-supplier');
    sel.value = '2';
    sel.dispatchEvent({ type: 'change' });
    await page.settle();
    await page.click(page.button('아니요', page.dialog()));
    await page.settle();
    assert.equal(sel.value, '');
    assert.deepEqual(page.sends(), []);
  });
});

// ── [최근 확인]의 받은 파일 · 폰클 넣음 (최종 점검 SRVOFFICE-1 · PCSTOCK-5) ───

/** [최근 확인] 목록의 줄 하나. */
function listRow(id, more = {}) {
  return {
    batch_id: id, state: 'confirmed', place: { place_id: 1, name: '가상매장' }, registered_by: '가상 직원', registered_at: 0,
    in_date: '2026-12-01', declared_count: 1, unit_count: 1, count_reason: null, supplier: null, supplier_name: null,
    receive_method: 'parcel', tracking_no: null, marks: {}, flags: [], confirmed: { by: '사무실 박시험', at: 0 }, mine: false,
    pk_done_at: null, pk_done_by: null, ...more,
  };
}

const LIST_CTX = { tab: 'confirmed', session: { role: 'office' }, go() {}, refreshTitle() {} };

/** 목록 화면의 요청: 줄은 rows()가, 폰클 넣음 표시는 mark(묶음)이 답해요. */
function listRoute(rows, mark = () => ({ status: 200, data: {} })) {
  return (method, path) => {
    if (method === 'GET' && path.startsWith('/batches?')) return { status: 200, data: { batches: rows() } };
    if (method === 'GET' && path === '/suppliers') return { status: 200, data: { suppliers: [{ supplier_id: 5, name: '가상대리점', active: true }] } };
    if (method === 'POST' && path === '/pk-file') return { status: 200, data: {} };
    const hit = /^\/batches\/([^/]+)\/pk-done$/.exec(path);
    if (method === 'POST' && hit) return mark(hit[1]);
    throw new Error(`모르는 요청이에요: ${method} ${path}`);
  };
}

/** '폰클 안 넣음만'을 켜거나 꺼요. */
async function tickPkOnly(page, on) {
  const box = page.root.querySelector('#lf-pk');
  box.checked = on;
  box.dispatchEvent({ type: 'change' });
  await page.settle();
}

/** [최근 2주]를 눌러 목록을 새로 받아요(30초 새로 고침처럼 다시 그려요). */
async function refreshList(page) {
  await page.click(page.button('최근 2주'));
  await page.settle();
}

test('list_drawn_twice_at_once_stays_one_list', async () => {
  // SEAMPC-4: [… 폰클에 넣었어요]가 도는 사이 조건을 바꾸면 다시 그리기가 둘 겹쳐서 조건 줄과 표가 두 벌씩 그려졌어요. 앞선 그리기의
  // 답은 늦게 오든(목록 · 빈 목록 · 거절 · 끊김) 버리고, 마지막 것만 그려요.
  const { renderList } = await import('../view-list.js');
  const list = (...ids) => ({ status: 200, data: { batches: ids.map(id => listRow(id)) } });
  for (const [what, early] of [
    ['목록', list('a', 'b')],
    ['빈 목록', list()],
    ['거절', { status: 400, data: { error: { code: 'bad_request', message: '보낸 내용이 맞지 않아요' } } }],
    ['끊김', { status: 500, data: null }],
  ]) {
    const mark = heldAnswer();
    const lists = [];
    let hold = false;
    const route = listRoute(() => [listRow('a')], () => mark.wait);
    await withPage((method, path, sent) => {
      if (!hold || !path.startsWith('/batches?')) return route(method, path, sent);
      lists.push(heldAnswer());
      return lists[lists.length - 1].wait;
    }, async page => {
      await renderList(page.root, LIST_CTX);
      await tickPkOnly(page, true);
      await page.click(page.root.querySelector('#lf-pk-file'));
      await page.settle();
      const marking = page.click(page.root.querySelector('#lf-pk-done'));
      hold = true;
      await page.click(page.button('예', page.dialog()));
      await page.settle();
      await page.click(page.button('오늘')); // 표시하는 사이 조건을 바꿔요.
      mark.give({ status: 200, data: {} });
      await marking;
      await page.settle();
      assert.equal(lists.length, 2, '다시 그리기 둘이 겹쳐야 해요');
      lists[1].give(list('c'));
      await page.settle();
      lists[0].give(early);
      await page.settle();
      assert.equal(lists.length, 2, `${what}: 버린 답 때문에 목록을 또 읽었어요`);
      const count = sel => page.root.querySelectorAll(sel).length;
      assert.deepEqual([count('div.list-filter'), count('table.list'), count('p.empty'), count('p.error')], [1, 1, 0, 0], `${what}: 화면이 겹쳐 그려졌어요`);
      assert.deepEqual(page.root.querySelectorAll('a.row-link').map(a => a.attrs.href), ['#batch/c'], what);
      assert.equal(page.button('오늘').attrs['aria-pressed'], 'true');
      hold = false;
      await tickPkOnly(page, false);
      await refreshList(page);
    });
  }
});

// 30초 새로 보기는 화면 밖 새 칸에 목록을 그린 뒤 통째로 바꿔 끼워요(app.js route). 아래 두 시험의 new FakeNode('div')가 그 새 칸이에요.
const hrefs = root => root.querySelectorAll('a.row-link').map(a => a.attrs.href);

/** 목록(root)의 파일을 받고 [이 목록 모두 폰클에 넣었어요] → [예]를 눌러요. 표시가 다 끝나면 이행되는 약속을 done에 담아 줘요. */
async function markAll(page, root) {
  await page.click(root.querySelector('#lf-pk-file'));
  await page.settle();
  const done = page.click(root.querySelector('#lf-pk-done'));
  await page.click(page.button('예', page.dialog()));
  await page.settle();
  return { done };
}

test('list_marking_redraws_the_list_on_the_screen', async () => {
  // SEAMPC-4 다시 검토: 폰클 넣음은 묶음마다 하나씩 표시해요. 그 사이 새로 보기가 끝나면 마지막 다시 그리기가 떼어진 옛 칸에 그려져서, 이미 표시한
  // 묶음이 '안 넣음'으로 남고 [이 목록 대량입고 파일]도 눌렸어요(다시 올리면 폰클에 두 번 들어가요). 새로 보기가 언제 끝나든 보이는 목록을 다시 읽어요.
  const { renderList } = await import('../view-list.js');
  for (const when of ['표시하는 사이', '표시가 끝난 뒤', '조건을 바꾸고 다른 메뉴에 다녀온 뒤']) {
    let rows = [listRow('a'), listRow('b')];
    const second = heldAnswer();
    const route = listRoute(() => rows, async id => {
      if (id === 'b') await second.wait;
      rows = rows.filter(x => x.batch_id !== id);
      return { status: 200, data: {} };
    });
    const late = heldAnswer();
    let hold = false;
    await withPage((method, path, sent) => {
      const now = route(method, path, sent);
      if (!hold || !path.startsWith('/batches?')) return now;
      hold = false;
      return late.wait.then(() => now); // 물은 때의 목록이 늦게 와요.
    }, async page => {
      await renderList(page.root, LIST_CTX);
      await tickPkOnly(page, true);
      const { done } = await markAll(page, page.root);
      let shown = new FakeNode('div');
      hold = when !== '표시하는 사이';
      const refresh = renderList(shown, LIST_CTX);
      await page.settle();
      if (when === '조건을 바꾸고 다른 메뉴에 다녀온 뒤') { // 새로 보기의 칸은 버려지고, 돌아와서 연 목록이 보여요.
        await page.click(page.button('오늘'));
        await page.settle();
        shown = new FakeNode('div');
        await renderList(shown, LIST_CTX);
        late.give();
        await refresh;
      }
      assert.deepEqual(hrefs(shown), when === '표시가 끝난 뒤' ? [] : ['#batch/b'], when);
      second.give();
      await done;
      await page.settle();
      late.give();
      await refresh;
      await page.settle();
      assert.deepEqual(hrefs(shown), [], `${when}: 이미 표시한 묶음이 보이는 목록에 남았어요`);
      assert.equal(shown.querySelector('p.empty').textContent, '고른 조건에 맞는 묶음이 없어요', when);
      assert.equal(shown.querySelectorAll('div.list-filter').length, 1, when);
      await tickPkOnly(page, false);
      await page.click(page.button('최근 2주'));
      await page.settle();
    });
  }
});

test('list_refresh_that_read_before_a_filter_change_reads_again', async () => {
  // SEAMPC-4 다시 검토: 새로 보기가 읽는 사이 조건을 바꾸면, 조건 줄은 새 조건인데 표 · 합계 · [이 목록 대량입고 파일]은 옛 조건이었어요(이미 넣은
  // 묶음도 파일에 들어가요). 옛 답(거절도)은 버리고 새 조건으로 다시 읽어요.
  const { renderList } = await import('../view-list.js');
  for (const old of [
    { status: 200, data: { batches: [listRow('a', { pk_done_at: 1 }), listRow('c')] } },
    { status: 400, data: { error: { code: 'bad_request', message: '보낸 내용이 맞지 않아요' } } },
  ]) {
    const late = heldAnswer();
    const last = heldAnswer();
    let reads = 0;
    let rows = [listRow('c')];
    const route = listRoute(() => rows, id => {
      rows = rows.filter(x => x.batch_id !== id);
      return { status: 200, data: {} };
    });
    await withPage((method, path, sent) => {
      const now = route(method, path, sent);
      if (!path.startsWith('/batches?')) return now;
      reads += 1;
      if (reads === 2) return late.wait.then(() => old); // 새로 보기가 옛 조건으로 물은 것
      return reads === 3 ? last.wait.then(() => now) : now; // 조건을 바꾼 옛 칸의 답은 맨 나중에 와요.
    }, async page => {
      await renderList(page.root, LIST_CTX);
      const shown = new FakeNode('div');
      const refresh = renderList(shown, LIST_CTX);
      await tickPkOnly(page, true);
      late.give();
      await refresh;
      assert.deepEqual([shown.querySelector('#lf-pk').checked, hrefs(shown)], [true, ['#batch/c']], '조건 줄과 표가 서로 달라요');
      assert.deepEqual([shown.querySelectorAll('div.list-filter').length, shown.querySelectorAll('p.error').length], [1, 0]);
      last.give();
      await page.settle();
      // 그 뒤에 폰클 넣음을 표시해도 옛 칸이 아니라 보이는 목록을 다시 읽어요.
      const { done } = await markAll(page, shown);
      await done;
      await page.settle();
      assert.deepEqual(page.sends().map(c => c.body), [{ batch_ids: ['c'] }, { done: true }]);
      assert.deepEqual(hrefs(shown), [], '표시한 묶음이 보이는 목록에 남았어요');
      await tickPkOnly(page, false);
    });
  }
});

test('pk_list_marks_only_what_was_in_the_downloaded_file', async () => {
  const { renderList } = await import('../view-list.js');
  let rows = [listRow('a'), listRow('b')];
  let broken = null;
  const mark = id => {
    if (id === broken) throw new Error('끊김');
    rows = rows.filter(x => x.batch_id !== id);
    return { status: 200, data: {} };
  };
  await withPage(listRoute(() => rows, mark), async page => {
    const done = () => page.root.querySelector('#lf-pk-done');
    const row = () => page.root.querySelector('div.pk-list-row').textContent;
    const press = async () => {
      const wait = page.click(done());
      const question = page.dialog().children[0].textContent;
      await page.click(page.button('예', page.dialog()));
      await wait;
      await page.settle();
      return question;
    };
    const marked = () => page.sends().map(c => c.path).filter(p => p.endsWith('/pk-done'));
    await renderList(page.root, LIST_CTX);
    await tickPkOnly(page, true);
    assert.equal(done().hidden, true, '파일을 받기 전에 넣음 단추가 보여요');
    await page.click(page.root.querySelector('#lf-pk-file'));
    await page.settle();
    assert.equal(done().hidden, false);
    assert.equal(done().textContent, '이 목록 모두 폰클에 넣었어요');

    // 파일을 받은 뒤 다른 PC가 c를 확인했어요: 단추는 남고, 받은 파일의 둘만 표시해요.
    rows = [listRow('c'), ...rows];
    await refreshList(page);
    assert.equal(done().hidden, false, '목록이 바뀌자 넣음 단추가 사라졌어요');
    assert.equal(done().textContent, '받은 파일의 2묶음 폰클에 넣었어요');
    assert.ok(row().includes('나머지 1묶음은 받은 파일에 없어요'), row());

    // b에서 끊겨도 단추가 남아서 b만 마저 표시해요.
    broken = 'b';
    assert.equal(await press(), '2묶음 모두 폰클에 넣었다고 표시할까요?');
    assert.deepEqual(marked(), ['/batches/a/pk-done', '/batches/b/pk-done']);
    assert.equal(done().hidden, false, '끊긴 뒤 남은 묶음을 표시할 단추가 없어요');
    assert.equal(done().textContent, '받은 파일의 1묶음 폰클에 넣었어요');
    broken = null;
    assert.equal(await press(), '1묶음 모두 폰클에 넣었다고 표시할까요?');
    assert.deepEqual(marked().slice(2), ['/batches/b/pk-done'], '받은 파일에 없는 c까지 표시했어요');
    assert.equal(done().hidden, true);
    assert.ok(!row().includes('받은 파일'), row());
    await tickPkOnly(page, false);
  });
});

test('pending_list_says_when_nothing_is_left_to_do', async () => {
  // 확인 대기 목록만 봐도 바로 확인할 묶음과 손댈 묶음이 갈려요(붙여넣기 입고 PS3-6).
  const { renderList } = await import('../view-list.js');
  const supplier = { supplier_id: 5, name: '가상대리점' };
  const rows = [
    listRow('a', { supplier, marks: { new_model: 4, name_kinds: 2, cost_wait: 4, cost_left: 4 } }),
    listRow('b', { supplier, marks: { cost_wait: 1, cost_left: 0, photos_want: 1, photos_have: 1 } }),
    // 표시가 있어서 열어 볼 묶음이어도, [확인]이 넣을 입고가는 말하지 않아요
    listRow('h', { supplier, marks: { carrier_odd: 1, cost_wait: 1, cost_left: 0 } }),
    listRow('c', { supplier, marks: {}, flags: ['place_guess'] }),
    // 모델은 다 붙었어도 글과 다른 것이 있으면 바로 확인하라고 하지 않아요
    listRow('d', { supplier, marks: { text_differs: 3 } }),
    listRow('g', { supplier, marks: { key_differs: 2 } }),
    // 열어 보면 노란 글이 있는 묶음이에요
    listRow('e', { supplier, marks: { carrier_odd: 1 } }),
    listRow('f', { supplier, marks: { carrier_guess: 2 } }),
  ];
  const marks = page => page.root.querySelector('table.list').querySelectorAll('tr.click').map(tr => tr.children[6].textContent);
  await withPage(listRoute(() => rows), async page => {
    await renderList(page.root, { ...LIST_CTX, tab: 'pending' });
    assert.deepEqual(marks(page), [
      '모델 이름 붙일 것 2가지 · 원가 대기 4', '바로 확인하면 돼요', '통신사가 평소와 달라요 1대', '짐작', '글과 다른 모델 3대', '바코드와 다른 모델 2대', '통신사가 평소와 달라요 1대', '통신사를 짐작으로 넣었어요 2대',
    ]);
  });
  // 이미 확인한 묶음에는 그 말이 없어요. 남은 입고가는 모두 사람이 넣을 것이에요.
  const done = [listRow('b', { supplier, marks: { cost_wait: 1, cost_left: 1, photos_want: 1, photos_have: 1 } })];
  await withPage(listRoute(() => done), async page => {
    await renderList(page.root, LIST_CTX);
    assert.deepEqual(marks(page), ['사진 1/1 · 원가 대기 1']);
  });
});

// ── [최근 확인] 거르기가 안 될 때 (최종 점검 HANDOFFICE-10) ─────────────────────

const gets = page => page.calls.filter(c => c.method === 'GET').length;
const supplierNames = page => page.root.querySelector('#lf-supplier').querySelectorAll('option').map(o => o.textContent);

test('list_wrong_dates_say_why', async () => {
  const { renderList } = await import('../view-list.js');
  const route = listRoute(() => [listRow('a')]);
  const old = { status: 400, data: { error: { code: 'bad_request', message: '보낸 내용이 맞지 않아요', field: 'from' } } };
  await withPage((method, path, sent) => (path.includes('from=2026-08-01') ? old : route(method, path, sent)), async page => {
    await renderList(page.root, LIST_CTX);
    await page.click(page.button('직접'));
    await page.settle();
    /** 두 날짜를 넣고 [보기] → [화면의 오류 글들, 보낸 GET 수]. */
    const pick = async (from, to) => {
      const before = gets(page);
      page.root.querySelector('#lf-from').value = from;
      page.root.querySelector('#lf-to').value = to;
      await page.click(page.button('보기'));
      await page.settle();
      return [page.root.querySelectorAll('.error').map(e => e.textContent).filter(Boolean), gets(page) - before];
    };
    assert.deepEqual(await pick('2026-12-05', '2026-12-01'), [['끝 날짜가 시작 날짜보다 앞이에요'], 0]);
    // 너무 오래된 날은 서버 날짜로 가려요(이 PC의 시계가 틀려도 되는 날짜를 막지 않게). 그 까닭을 쉬운 글로 알려요.
    assert.deepEqual(await pick('2026-08-01', '2026-12-01'), [['최근 92일 안에서 골라 주세요'], 2]);
    assert.equal(page.root.querySelector('#lf-from').value, '2026-08-01', '고친 날짜가 칸에 남아야 해요');
    assert.deepEqual(supplierNames(page), ['모든 거래처', '가상대리점']);
    assert.deepEqual(await pick('2026-12-01', '2026-12-01'), [[], 2], '하루만 골라도 돼요');
    assert.ok(page.root.querySelector('table.list'));
    await refreshList(page);
  });
});

test('list_failed_filter_keeps_the_bar_and_offers_retry', async () => {
  const { renderList } = await import('../view-list.js');
  let refuse = null;
  const route = listRoute(() => [listRow('a')]);
  await withPage((method, path, sent) => {
    if (refuse && method === 'GET' && path.startsWith('/batches?')) return refuse();
    return route(method, path, sent);
  }, async page => {
    const cut = () => { throw new Error('끊김'); };
    const retry = async () => {
      refuse = null;
      await page.click(page.button('다시 해 보기'));
      await page.settle();
      assert.ok(page.root.querySelector('table.list'), '다시 해 봤는데 목록이 없어요');
      assert.equal(page.button('다시 해 보기'), undefined);
      assert.equal(page.root.querySelectorAll('div.list-filter').length, 1);
    };
    await renderList(page.root, LIST_CTX);
    // 거르기를 누를 때 끊겨도 거르기 줄과 거래처 목록이 남고, 고른 것 그대로 다시 할 수 있어요.
    refuse = cut;
    await page.click(page.button('오늘'));
    await page.settle();
    assert.ok(page.root.querySelector('div.list-filter'), '끊기자 거르기 줄이 사라졌어요');
    assert.deepEqual(supplierNames(page), ['모든 거래처', '가상대리점']);
    assert.ok(page.root.querySelector('p.error').textContent.startsWith('서버에 닿지 않아요'));
    assert.equal(page.button('오늘').attrs['aria-pressed'], 'true');
    await retry();
    assert.match(page.calls.filter(c => c.path.startsWith('/batches?')).pop().path, /&from=/, '고른 날짜로 다시 해야 해요');

    // 서버가 거절해도 거래처 목록은 남아요.
    refuse = () => ({ status: 400, data: { error: { code: 'bad_request', message: '보낸 내용이 맞지 않아요' } } });
    await page.click(page.button('어제'));
    await page.settle();
    assert.deepEqual(supplierNames(page), ['모든 거래처', '가상대리점'], '거절되자 거래처 목록이 사라졌어요');
    refuse = null;
    await refreshList(page);

    // [폰클에 넣었어요] 뒤 새 목록을 못 받아도 같아요.
    await tickPkOnly(page, true);
    await page.click(page.root.querySelector('#lf-pk-file'));
    await page.settle();
    const wait = page.click(page.root.querySelector('#lf-pk-done'));
    refuse = cut;
    await page.click(page.button('예', page.dialog()));
    await wait;
    await page.settle();
    assert.ok(page.root.querySelector('div.list-filter'), '넣음을 표시한 뒤 끊기자 거르기 줄이 사라졌어요');
    await retry();
    await tickPkOnly(page, false);
  });
});

// ── [폰클 가져오기]에서 답이 끊겼을 때 (최종 점검 HANDOFFICE-5) ─────────────────

const PK_CHOICES = { stores: { 가상출고처1: 1, 가상출고처2: 1 } };

/**
 * [폰클 가져오기] 화면을 띄우고 파일 하나를 고른 뒤 work(page, net)를 돌려요. 모르는 출고처가 둘이에요. net.cut은 다음 요청을
 * 끊을 주소의 끝('' = 안 끊음), net.refuse는 그 주소에 줄 거절 답, net.imports는 지난 들여오기 줄, net.commit은 들여오기 답이에요.
 */
async function withImport(work) {
  const { renderPkImport } = await import('../view-pkimport.js');
  const net = { cut: '', refuse: {}, imports: [], commit: () => ({ status: 200, data: { units: 2, batches: 1 } }) };
  await withPage((method, path, sent) => {
    const name = path.split('/').pop();
    if (net.cut && (net.cut === name || net.cut === '*')) throw new Error('끊김');
    if (net.refuse[name]) return net.refuse[name];
    if (path === '/places') return { status: 200, data: { places: [{ place_id: 1, name: '가상매장', active: true }] } };
    if (method === 'GET' && path === '/pk-import') return { status: 200, data: { imports: net.imports } };
    if (name === 'preview') {
      const ready = Object.keys(sent.choices.stores).length === 2;
      return {
        status: 200,
        data: {
          add: 2, batches: 1, skipped: {}, bad_rows: [], by_place: [], need_home: false, new_model_names: [], new_colours: 0,
          stores_unknown: [{ store: '가상출고처1', count: 1 }, { store: '가상출고처2', count: 1 }], new_suppliers: [],
          carriers_unknown: [], ready, plan: 'p-1',
        },
      };
    }
    if (name === 'commit') return net.commit();
    throw new Error(`모르는 요청이에요: ${method} ${path}`);
  }, async page => {
    await renderPkImport(page.root);
    page.pick = async bytes => {
      const input = page.root.querySelector('#pk-file');
      input.files = [{ name: 'pk.xlsx', arrayBuffer: async () => new Uint8Array(bytes).buffer }];
      input.dispatchEvent({ type: 'change' });
      await page.settle();
    };
    page.choose = async (i, value) => {
      const sel = page.root.querySelector(`#pk-store-${i}`);
      sel.value = value;
      sel.dispatchEvent({ type: 'change' });
      await page.settle();
    };
    page.say = () => page.root.querySelector('#pk-msg').textContent;
    page.press = async text => {
      const wait = page.click(page.button(text));
      if (page.dialog()) await page.click(page.button('예', page.dialog()));
      await wait;
      await page.settle();
    };
    await page.pick([1, 2, 3]);
    await work(page, net);
  });
}

test('pk_import_network_error_keeps_the_choices', async () => {
  await withImport(async (page, net) => {
    await page.choose(0, '1');
    net.cut = 'preview';
    await page.choose(1, '1');
    assert.equal(page.root.querySelector('#pk-store-0')?.value, '1', '끊기자 고른 위치가 모두 사라졌어요');
    assert.equal(page.root.querySelector('#pk-store-1').value, '1');
    assert.equal(page.root.querySelector('#pk-commit').disabled, true, '미리 본 것이 아닌데 들여올 수 있어요');
    assert.ok(page.say().startsWith('서버에 닿지 않아요'), page.say());

    // [다시 해 보기]는 고른 것을 그대로 다시 보내요.
    net.cut = '';
    await page.press('다시 해 보기');
    const last = page.sends().pop();
    assert.equal(last.path, '/pk-import/preview');
    assert.deepEqual(last.body.choices, PK_CHOICES);
    assert.equal(page.say(), '');
    assert.equal(page.button('다시 해 보기'), undefined);
    assert.equal(page.root.querySelector('#pk-commit').disabled, false);

    // 다른 파일을 고르다 끊기면 앞 파일의 표를 남기지 않아요(고를 것이 새 파일 것이 아니에요).
    net.cut = 'preview';
    await page.pick([4, 5, 6]);
    assert.equal(page.root.querySelector('#pk-store-0'), null, '새 파일인데 앞 파일의 고르기가 남아 있어요');
    assert.ok(page.button('다시 해 보기'));
    net.cut = '';
    await page.press('다시 해 보기');
    assert.deepEqual(page.sends().pop().body.choices, { stores: {} });
    assert.ok(page.root.querySelector('#pk-store-0'));

    // 끊긴 것이 아니라 서버가 거절한 파일은 지금처럼 표를 지우고 까닭만 보여요.
    net.refuse.preview = { status: 400, data: { error: { code: 'pk_file', reason: 'too_many', message: '파일이 맞지 않아요' } } };
    await page.choose(0, '1');
    assert.equal(page.root.querySelector('#pk-store-0'), null);
    assert.equal(page.say(), '줄이 너무 많아요(5,000줄까지)');
  });
});

test('pk_import_lost_answer_points_at_the_past_list', async () => {
  await withImport(async (page, net) => {
    await page.choose(0, '1');
    await page.choose(1, '1');
    // 들여오기는 됐는데 답이 끊겼고, 바로 뒤 목록 요청도 끊겼어요.
    net.commit = () => {
      net.imports = [{ import_id: 'i-1', at: 0, by_display: '관리자', units: 2, batches: 1, undone_at: null, can_undo: true }];
      net.cut = '*';
      throw new Error('끊김');
    };
    await page.press('들여오기');
    const asked = '답을 받지 못했어요. 들어갔을 수 있으니 아래 지난 들여오기를 먼저 봐 주세요';
    assert.equal(page.say(), asked);
    const list = page.root.querySelector('#pk-list');
    assert.ok(!list.textContent.includes('아직 들여온 적이 없어요'), '들어갔을 수 있는데 들여온 적이 없다고 해요');
    net.cut = '';
    await page.click(page.button('다시 해 보기', list));
    await page.settle();
    assert.ok(page.root.querySelector('table.pk-imports').textContent.includes('2대'), '들어간 것이 지난 들여오기에 없어요');
    assert.equal(page.say(), asked);
    assert.equal(page.sends().filter(c => c.path === '/pk-import/commit').length, 1, '들여오기를 저절로 다시 보냈어요');
  });
});

test('pk_import_tunnel_error_counts_as_a_cut', async () => {
  // 서버가 다시 켜지는 사이 터널이 대신 준 답(502, 서버의 오류 글이 없어요)도 끊긴 것과 같아요: 고른 위치가 남고, 들여오기면 지난 들여오기부터 보라고 해요.
  const tunnel = { status: 502, data: null };
  await withImport(async (page, net) => {
    await page.choose(0, '1');
    net.refuse.preview = tunnel;
    await page.choose(1, '1');
    assert.equal(page.root.querySelector('#pk-store-0')?.value, '1', '502 한 번에 고른 위치가 모두 사라졌어요');
    assert.equal(page.root.querySelector('#pk-commit').disabled, true, '미리 본 것이 아닌데 들여올 수 있어요');
    assert.ok(page.say().startsWith('서버가 답하지 못했어요(502)'), page.say());
    delete net.refuse.preview;
    await page.press('다시 해 보기');
    assert.deepEqual(page.sends().pop().body.choices, PK_CHOICES);

    net.commit = () => tunnel;
    await page.press('들여오기');
    assert.equal(page.say(), '답을 받지 못했어요. 들어갔을 수 있으니 아래 지난 들여오기를 먼저 봐 주세요');
    // 서버가 까닭을 말한 오류는 들어가지 않은 것이라 그 글 그대로예요.
    net.commit = () => ({ status: 503, data: { error: { code: 'busy', message: '잠깐 뒤 다시 해 주세요' } } });
    await page.press('들여오기');
    assert.equal(page.say(), '잠깐 뒤 다시 해 주세요');
  });
});

test('pk_import_used_row_says_why_it_cannot_be_undone', async () => {
  // 들여온 폰을 한 대라도 썼으면 [되돌리기]가 없어요. 안내서에 적힌 그 까닭을 그 자리에 보여요(최종 점검 GUIDE2-4).
  const { renderPkImport } = await import('../view-pkimport.js');
  const row = (id, more) => ({ import_id: id, at: 0, by_display: '관리자', units: 2, batches: 1, undone_at: null, can_undo: false, ...more });
  const imports = [row('i-3', { can_undo: true }), row('i-2', {}), row('i-1', { undone_at: 5 })];
  await withPage((method, path) => ({ status: 200, data: path === '/places' ? { places: [] } : { imports } }), async page => {
    await renderPkImport(page.root);
    const last = page.root.querySelector('table.pk-imports').querySelectorAll('tr').slice(1).map(tr => tr.children.at(-1).textContent);
    assert.deepEqual(last, ['되돌리기', '이미 쓴 폰이 있어서 되돌릴 수 없어요', '']);
  });
});

test('pk_import_plan_changed_refreshes_the_past_list', async () => {
  const changed = { status: 409, data: { error: { code: 'pk_plan_changed', message: '그사이 바뀐 것이 있어요' } } };
  await withImport(async (page, net) => {
    await page.choose(0, '1');
    await page.choose(1, '1');
    net.commit = () => {
      net.imports = [{ import_id: 'i-1', at: 0, by_display: '관리자', units: 2, batches: 1, undone_at: null, can_undo: true }];
      return changed;
    };
    await page.press('들여오기');
    assert.equal(page.say(), '그사이 바뀐 것이 있어요');
    assert.ok(page.root.querySelector('table.pk-imports'), '지난 들여오기를 다시 읽지 않았어요');

    // 바뀐 것을 다시 미리 보다 끊기면 그 까닭과 [다시 해 보기]가 남아요.
    net.commit = () => {
      net.cut = 'preview';
      return changed;
    };
    await page.press('들여오기');
    assert.ok(page.say().startsWith('서버에 닿지 않아요'), page.say());
    assert.ok(page.button('다시 해 보기'));
  });
});

// ── [모델 표] (점검 MFLOWSTOCK-8 · MFLOWSTOCK-6) ───────────────────────────

/** 모델명 줄 하나(가상폰 A, 색상 목록). */
function modelName(colours) {
  return {
    model_name_id: 3, model_name: 'SM-T001N', pet_name: '가상폰 A', capacity: null, kind: '휴대폰', release_price: 1000000,
    colours: colours.map((colour, i) => ({ model_id: 7 + i, colour })),
  };
}

test('model_paste_fill_says_how_many_models_failed', async () => {
  // 설치 전 점검 SRVSLIP-X2: 원가 대기를 출고가로 채우다 일부 모델이 실패하면, 몇 대에 넣었고 모델 몇 개를 못 넣었는지 한 알림으로 말해요.
  const { renderModels } = await import('../view-models.js');
  const wait = (id, n, supplier) => ({
    supplier: { supplier_id: supplier, name: '가상대리점' }, in_date: '2026-12-01', batch_id: `b-${id}`,
    model: { ...MODEL_A, model_id: 10 + id, model_name_id: id },
    units: Array.from({ length: n }, (_, i) => ({ unit_id: id * 100 + i, brand: 'samsung', number: `T0000${id}${i}`, carrier: 'SKT' })),
  });
  // 가상폰 둘(3대 · 2대)은 출고가로 채우는 거래처, 하나(4대)는 원가 대기로 두는 거래처예요.
  const groups = [wait(3, 3, 1), wait(4, 2, 1), wait(5, 4, 2)];
  /** busy = 채우기가 503인 모델명 번호들. 끝난 뒤 화면에 남은 알림 글들과 보낸 채우기 주소를 돌려줘요. */
  const fill = async busy => {
    const route = (method, path, sent) => {
      if (method === 'GET' && path.startsWith('/models')) return { status: 200, data: { model_names: [] } };
      if (method === 'GET' && path === '/cost-wait') return { status: 200, data: { total: 9, groups } };
      if (method === 'GET' && path === '/suppliers') {
        return { status: 200, data: { suppliers: [{ supplier_id: 1, cost_rule: 'release_price' }, { supplier_id: 2, cost_rule: 'cost_wait' }] } };
      }
      if (method === 'POST' && path === '/models/import') {
        return { status: 200, data: sent.apply ? { applied: true } : { add_names: 2, add_colours: 2, change: 0, same: 0, bad: [] } };
      }
      const m = method === 'POST' && path.match(/^\/model-names\/(\d+)\/fill-cost$/);
      if (m) return busy.includes(Number(m[1])) ? BUSY : { status: 200, data: { updated: groups.find(g => g.model.model_name_id === Number(m[1])).units.length } };
      throw new Error(`모르는 요청이에요: ${method} ${path}`);
    };
    let out = null;
    await withPage(route, async page => {
      await renderModels(page.root, CTX);
      page.type(page.root.querySelector('#models-paste'), 'SM-T001N | 가상폰 A | 블랙 | 1000000');
      await page.click(page.button('미리 보기'));
      await page.settle();
      const done = page.click(page.root.querySelector('div.paste-result').querySelectorAll('button').pop());
      await page.settle();
      const dlg = page.dialog();
      assert.equal(dlg.children[0].textContent, '원가 대기 5대를 출고가로 채울까요?');
      await page.click(page.button('예', dlg));
      await done;
      await page.settle();
      out = { toasts: page.toasts(), sent: page.sends().map(c => c.path).filter(p => p.endsWith('/fill-cost')) };
    });
    // 한 모델이 실패해도 나머지 모델은 그대로 채워요.
    assert.deepEqual(out.sent, ['/model-names/3/fill-cost', '/model-names/4/fill-cost']);
    // 표를 넣었다는 글이 먼저 있고(쌓여요), 그 뒤에 채운 결과가 와요.
    assert.equal(out.toasts[0], '넣었어요');
    return out.toasts.slice(1);
  };
  assert.deepEqual(await fill([4]), ['3대에 넣었어요 · 모델 1개는 못 넣었어요: 잠깐 뒤 다시 해 주세요']);
  assert.deepEqual(await fill([3]), ['2대에 넣었어요 · 모델 1개는 못 넣었어요: 잠깐 뒤 다시 해 주세요']);
  assert.deepEqual(await fill([3, 4]), ['0대에 넣었어요 · 모델 2개는 못 넣었어요: 잠깐 뒤 다시 해 주세요']);
  // 실패가 없으면 지금까지와 같은 글이에요.
  assert.deepEqual(await fill([]), ['5대에 넣었어요']);
});

test('model_paste_keeps_lines_typed_while_sending', async () => {
  const { renderModels } = await import('../view-models.js');
  let release = null;
  const route = (method, path, sent) => {
    if (method === 'GET' && path.startsWith('/models')) return { status: 200, data: { model_names: [] } };
    if (method === 'GET' && path === '/cost-wait') return { status: 200, data: { total: 0, groups: [] } };
    if (method === 'GET' && path === '/suppliers') return { status: 200, data: { suppliers: [] } };
    if (method === 'POST' && path === '/models/import' && !sent.apply) {
      return { status: 200, data: { add_names: 1, add_colours: 1, change: 0, same: 0, bad: [] } };
    }
    if (method === 'POST' && path === '/models/import') {
      // 넣기 답은 시험이 풀어 줄 때까지 기다려요.
      return new Promise(done => { release = () => done({ status: 200, data: { applied: true } }); });
    }
    throw new Error(`모르는 요청이에요: ${method} ${path}`);
  };
  await withPage(route, async page => {
    await renderModels(page.root, CTX);
    const paste = page.root.querySelector('#models-paste');
    page.type(paste, 'SM-T001N | 가상폰 A | 블랙 | 1000000');
    await page.click(page.button('미리 보기'));
    await page.settle();
    const put = page.root.querySelector('div.paste-result').querySelectorAll('button').pop();
    const done = page.click(put);
    await page.settle();
    assert.ok(release, '넣기 요청을 보내지 않았어요');
    // 넣는 사이 다음 줄을 붙여 넣어요.
    page.type(paste, 'SM-T002N | 가상폰 B | 블랙 | 900000');
    release();
    await done;
    await page.settle();
    assert.deepEqual(page.toasts(), ['넣었어요']);
    assert.equal(paste.value, 'SM-T002N | 가상폰 B | 블랙 | 900000', '넣는 사이 적은 줄이 지워졌어요');
  });
  // 그사이 칸을 고치지 않았으면 넣은 뒤 칸을 비워요(지금과 같아요).
  release = null;
  await withPage(route, async page => {
    await renderModels(page.root, CTX);
    const paste = page.root.querySelector('#models-paste');
    page.type(paste, 'SM-T001N | 가상폰 A | 블랙 | 1000000');
    await page.click(page.button('미리 보기'));
    await page.settle();
    const done = page.click(page.root.querySelector('div.paste-result').querySelectorAll('button').pop());
    await page.settle();
    release();
    await done;
    await page.settle();
    assert.equal(paste.value, '');
  });
});

const DUP = { status: 409, data: { error: { code: 'duplicate', message: '이미 있는 이름이에요', field: 'colour' } } };

/** [모델 표]를 띄워요. 고치기(PATCH)는 늘 '이미 있음'이에요. */
function dupRoute(method, path) {
  if (method === 'GET' && path.startsWith('/models')) return { status: 200, data: { model_names: [modelName(['블랙', '블랙 2'])] } };
  if (method === 'PATCH') return DUP;
  throw new Error(`모르는 요청이에요: ${method} ${path}`);
}

/** 떠 있는 대화 상자의 칸에 답을 적고 [확인]을 눌러요. */
async function answer(page, value) {
  const dlg = page.dialog();
  assert.ok(dlg, '묻는 창이 없어요');
  dlg.querySelector(dlg.querySelector('select') ? 'select' : 'input').value = value;
  await page.click(page.button('확인', dlg));
  await page.settle();
}

test('model_colour_rename_onto_existing_explains_and_stays', async () => {
  const { renderModels } = await import('../view-models.js');
  await withPage(dupRoute, async page => {
    await renderModels(page.root, CTX);
    const done = page.click(page.button('색상 고치기'));
    await answer(page, '8');
    await answer(page, '블랙');
    await done;
    await page.settle();
    assert.deepEqual(page.sends(), [{ method: 'PATCH', path: '/models/8', body: { colour: '블랙' } }]);
    const row = page.root.querySelector('tr[data-model-name="3"]');
    const note = row.querySelector('p.error');
    assert.ok(note, '합칠 수 없다는 글이 줄에 남지 않았어요');
    // 3차 점검 A6-stock-2: [이름 바꾸기]는 재고·확인 대기 폰에만 있어요. 찾는 길([재고 현황])과, 팔렸거나 옮겨진 폰은
    // 그대로 둬도 된다는 말을 같이 해요.
    assert.equal(note.textContent,
      '같은 색상이 이미 있어요. 둘을 합칠 수는 없어요. 재고·확인 대기 폰은 [재고 현황]에서 찾아 [번호 찾기] → [묶음 보기]의 '
      + '[이름 바꾸기]로 옮겨 주세요. 이미 팔렸거나 이동중·고객분출인 폰은 그대로 둬도 돼요');
    assert.ok(note.textContent.includes('[재고 현황]') && note.textContent.includes('그대로 둬도 돼요'), note.textContent);
    assert.deepEqual(page.toasts(), [], '4초 뒤 사라지는 글로만 알리지 않아요');
    // 다시 해도 글은 하나예요.
    const again = page.click(page.button('색상 고치기'));
    await answer(page, '8');
    await answer(page, '블랙');
    await again;
    await page.settle();
    assert.equal(row.querySelectorAll('p.error').length, 1);
  });
});

test('model_name_rename_onto_existing_explains_and_stays', async () => {
  const { renderModels } = await import('../view-models.js');
  await withPage(dupRoute, async page => {
    await renderModels(page.root, CTX);
    const done = page.click(page.button('모델명 고치기'));
    await answer(page, 'SM-T009N');
    await done;
    await page.settle();
    assert.deepEqual(page.sends(), [{ method: 'PATCH', path: '/model-names/3', body: { model_name: 'SM-T009N' } }]);
    const note = page.root.querySelector('tr[data-model-name="3"]').querySelector('p.error');
    assert.ok(note, '합칠 수 없다는 글이 줄에 남지 않았어요');
    // 3차 점검 A6-stock-2: [이름 바꾸기]는 재고·확인 대기 폰에만 있어요. 찾는 길([재고 현황])과, 팔렸거나 옮겨진 폰은
    // 그대로 둬도 된다는 말을 같이 해요.
    assert.equal(note.textContent,
      '같은 모델명이 이미 있어요. 둘을 합칠 수는 없어요. 재고·확인 대기 폰은 [재고 현황]에서 찾아 [번호 찾기] → [묶음 보기]의 '
      + '[이름 바꾸기]로 옮겨 주세요. 이미 팔렸거나 이동중·고객분출인 폰은 그대로 둬도 돼요');
    assert.ok(note.textContent.includes('[재고 현황]') && note.textContent.includes('그대로 둬도 돼요'), note.textContent);
    assert.deepEqual(page.toasts(), []);
  });
});

test('model_rename_other_errors_still_toast', async () => {
  const { renderModels } = await import('../view-models.js');
  const route = (method, path) => (method === 'PATCH'
    ? { status: 409, data: { error: { code: 'bad_state', message: '지금은 할 수 없어요' } } } : dupRoute(method, path));
  await withPage(route, async page => {
    await renderModels(page.root, CTX);
    const done = page.click(page.button('모델명 고치기'));
    await answer(page, 'SM-T009N');
    await done;
    await page.settle();
    assert.deepEqual(page.toasts(), ['지금은 할 수 없어요']);
    assert.equal(page.root.querySelector('p.error'), null);
  });
});

/** [모델 표]를 띄워요(가상폰 A 한 줄). 고치면 고친 줄과 채울 수 있는 원가 대기 수(fill)를 답해요. */
function modelsRoute(fill = 0) {
  return (method, path, sent) => {
    if (method === 'GET' && path.startsWith('/models')) return { status: 200, data: { model_names: [modelName(['블랙'])] } };
    if (method === 'PATCH' && path === '/model-names/3') {
      return { status: 200, data: { ...modelName(['블랙']), ...sent, cost_wait_fill: fill } };
    }
    if (method === 'POST' && path === '/model-names') {
      return { status: 200, data: { model_name_id: 9, capacity: null, ...sent, colours: [], cost_wait_fill: 0 } };
    }
    if (method === 'POST' && path === '/models/import') {
      return { status: 200, data: { add_names: 1, add_colours: 1, change: 0, same: 0, bad: [] } };
    }
    throw new Error(`모르는 요청이에요: ${method} ${path}`);
  };
}

test('models_register_unsaved_count_for_menu_leave', async () => {
  // 설치 전 점검 PCADMIN-4 · PCSTOCK-4 · HANDOFFICE-2: [거래처]처럼 저장 안 한 줄 수를 맡겨서, 메뉴 · [로그아웃] · 창 닫기 때 물어요.
  // 붙여넣기 칸의 글과 새 모델명 칸에 적은 것도 하나씩 세요. 저장했거나 비웠으면 세지 않아요(거짓으로 묻지 않게).
  const { renderModels } = await import('../view-models.js');
  await withPage(modelsRoute(), async page => {
    let leave = null;
    await renderModels(page.root, { ...CTX, setLeave: fn => { leave = fn; } });
    assert.equal(typeof leave, 'function');
    assert.equal(leave(), 0);
    page.type(page.root.querySelector('input[data-field="release_price"]'), '1200000');
    assert.equal(leave(), 1);
    await page.click(page.button('저장'));
    await page.settle();
    assert.deepEqual(page.sends(), [{ method: 'PATCH', path: '/model-names/3', body: { release_price: 1200000 } }]);
    assert.equal(leave(), 0, '저장한 줄은 세지 않아요');
    const paste = page.root.querySelector('#models-paste');
    page.type(paste, 'SM-T002N | 가상폰 B | 블랙 | 900000');
    assert.equal(leave(), 1, '붙여넣기 칸에 적은 글');
    page.type(paste, '  \n');
    assert.equal(leave(), 0);
    for (const id of ['new-model-name', 'new-model-pet', 'new-model-cap', 'new-model-price']) {
      const input = page.root.querySelector(`#${id}`);
      page.type(input, '가');
      assert.equal(leave(), 1, `${id}에 적은 글`);
      page.type(input, '');
    }
    assert.equal(leave(), 0);
    // 새 모델명을 만들면 칸이 비어서 묻지 않아요.
    page.type(page.root.querySelector('#new-model-name'), 'SM-T003N');
    assert.equal(leave(), 1);
    await page.click(page.button('새 모델명'));
    await page.settle();
    assert.equal(leave(), 0);
  });
  await withPage(modelsRoute(), async page => {
    await renderModels(page.root, CTX);
    assert.equal(page.root.querySelector('p.error'), null);
  });
});

test('model_paste_over_500_lines_says_to_split', async () => {
  // 설치 전 점검 PCADMIN-11: 서버는 빈 줄이 아닌 줄을 500개까지 받아요. 넘으면 보내지 않고 나눠 넣으라고 말해요(전에는
  // '보낸 내용이 맞지 않아요'뿐이라 틀린 줄을 찾았어요).
  const { renderModels } = await import('../view-models.js');
  await withPage(modelsRoute(), async page => {
    await renderModels(page.root, CTX);
    const label = page.root.querySelectorAll('label').find(el => el.attrs.for === 'models-paste');
    assert.equal(label.textContent, '한 줄에 모델명 | 펫네임 | 색상 | 출고가 (한 번에 500줄까지)');
    const lines = n => Array.from({ length: n }, (_, i) => `SM-T${String(i).padStart(3, '0')}N | 가상폰 | 블랙 | 900000`);
    const paste = page.root.querySelector('#models-paste');
    page.type(paste, lines(501).join('\n'));
    await page.click(page.button('미리 보기'));
    await page.settle();
    assert.deepEqual(page.sends(), [], '500줄이 넘으면 보내지 않아요');
    const out = page.root.querySelector('div.paste-result');
    assert.equal(out.textContent, '한 번에 500줄까지 넣을 수 있어요(지금 501줄). 나눠서 넣어 주세요');
    assert.equal(paste.value.split('\n').length, 501, '붙여 넣은 글은 그대로 있어요');
    // 빈 줄은 세지 않아요(서버와 같아요).
    const ok = `\n${lines(500).join('\r\n')}\n  \n\n`;
    page.type(paste, ok);
    await page.click(page.button('미리 보기'));
    await page.settle();
    assert.deepEqual(page.sends(), [{ method: 'POST', path: '/models/import', body: { text: ok, apply: false } }]);
  });
});

test('model_blank_new_name_says_and_sends_nothing', async () => {
  // 설치 전 점검 HANDOFFICE-9 · TEXT-4: 모델명이나 종류를 비우고 [새 모델명]을 누르면 무엇을 넣어야 하는지 말하고 그 칸으로 가요. 보내지 않아요.
  const { renderModels } = await import('../view-models.js');
  await withPage(modelsRoute(), async page => {
    await renderModels(page.root, CTX);
    const name = page.root.querySelector('#new-model-name');
    const kind = page.root.querySelector('#new-model-kind');
    page.type(name, '   ');
    page.type(page.root.querySelector('#new-model-price'), '900000');
    await page.click(page.button('새 모델명'));
    await page.settle();
    assert.deepEqual(page.sends(), []);
    assert.deepEqual(page.toasts(), ['모델명을 넣어 주세요']);
    assert.equal(globalThis.document.activeElement, name, '빈 모델명 칸으로 가지 않았어요');
    assert.equal(page.root.querySelector('#new-model-price').value, '900000', '적던 다른 칸은 그대로예요');
    page.type(name, 'SM-T003N');
    page.type(kind, ' ');
    await page.click(page.button('새 모델명'));
    await page.settle();
    assert.deepEqual(page.sends(), []);
    assert.equal(page.toasts().at(-1), '종류를 넣어 주세요');
    assert.equal(globalThis.document.activeElement, kind, '빈 종류 칸으로 가지 않았어요');
    page.type(kind, '태블릿');
    await page.click(page.button('새 모델명'));
    await page.settle();
    assert.deepEqual(page.sends().map(c => c.body), [
      { model_name: 'SM-T003N', pet_name: null, capacity: null, kind: '태블릿', release_price: 900000 },
    ]);
  });
});

test('model_price_that_looks_wrong_asks_before_saving', async () => {
  // 셋째 점검 PASTEOFFICE-4: [모델 표]의 출고가도 만 단위로 치면(125만을 125로) 저장하기 전에 물어요. 앞으로 들어올 폰의 입고가가 되는 값이에요.
  const { renderModels } = await import('../view-models.js');
  const question = '출고가 125원이 맞나요? 원 단위로 적어 주세요';
  await withPage(modelsRoute(), async page => {
    await renderModels(page.root, CTX);
    const cell = field => page.root.querySelector(`input[data-field="${field}"]`);
    page.type(cell('release_price'), '125');
    const no = page.click(page.button('저장'));
    await page.settle();
    assert.deepEqual([asks(page), page.sends()], [question, []], '묻기 전에 저장했어요');
    await reply(page, '아니요');
    await no;
    assert.deepEqual([page.sends(), page.dialog(), globalThis.document.activeElement, cell('release_price').value], [[], null, cell('release_price'), '125']);
    const yes = page.click(page.button('저장'));
    await page.settle();
    await reply(page, '예');
    await yes;
    assert.deepEqual([page.sends(), page.toasts()], [[{ method: 'PATCH', path: '/model-names/3', body: { release_price: 125 } }], ['저장했어요']]);
    // 이제 정말 싼 물건이에요. 출고가를 안 고쳤으면 다른 칸을 고칠 때 묻지 않아요. 제대로 친 값 · 지운 것도 묻지 않아요.
    page.type(cell('pet_name'), '가상 부속');
    await page.click(page.button('저장'));
    for (const price of ['1250000', '']) {
      page.type(cell('release_price'), price);
      await page.click(page.button('저장'));
    }
    assert.equal(page.dialog(), null);
    assert.deepEqual(page.sends().slice(1).map(c => c.body), [{ pet_name: '가상 부속' }, { release_price: 1250000 }, { release_price: null }]);

    // [새 모델명]도 같아요.
    page.type(page.root.querySelector('#new-model-name'), 'SM-T003N');
    const price = page.root.querySelector('#new-model-price');
    page.type(price, '125');
    const before = page.sends().length;
    const stop = page.click(page.button('새 모델명'));
    await page.settle();
    assert.equal(asks(page), question);
    await reply(page, '아니요');
    await stop;
    assert.deepEqual([page.sends().length, globalThis.document.activeElement, price.value, page.root.querySelector('#new-model-name').value], [before, price, '125', 'SM-T003N']);
    const make = page.click(page.button('새 모델명'));
    await page.settle();
    await reply(page, '예');
    await make;
    page.type(page.root.querySelector('#new-model-name'), 'SM-T004N');
    page.type(price, '1,250,000');
    await page.click(page.button('새 모델명'));
    assert.deepEqual([page.dialog(), page.sends().slice(before).map(c => [c.body.model_name, c.body.release_price])], [null, [['SM-T003N', 125], ['SM-T004N', 1250000]]]);
  });
});

test('model_blank_kind_in_row_says_and_sends_nothing', async () => {
  // 설치 전 점검 TEXT-4: 표의 종류 칸을 지우고 [저장]하면 '보낸 내용이 맞지 않아요'뿐이라 어느 칸이 문제인지 몰랐어요. 이제 종류를 넣으라고 말하고
  // 그 칸으로 가요. 보내지 않고, 같이 고친 칸도 그대로예요.
  const { renderModels } = await import('../view-models.js');
  await withPage(modelsRoute(), async page => {
    await renderModels(page.root, CTX);
    const cell = field => page.root.querySelector(`input[data-field="${field}"]`);
    page.type(cell('kind'), '  ');
    page.type(cell('capacity'), '512GB');
    await page.click(page.button('저장'));
    await page.settle();
    assert.deepEqual(page.sends(), []);
    assert.deepEqual(page.toasts(), ['종류를 넣어 주세요']);
    assert.equal(globalThis.document.activeElement, cell('kind'), '빈 종류 칸으로 가지 않았어요');
    assert.equal(cell('capacity').value, '512GB');
    page.type(cell('kind'), '태블릿');
    await page.click(page.button('저장'));
    await page.settle();
    assert.deepEqual(page.sends().map(c => c.body), [{ capacity: '512GB', kind: '태블릿' }]);
  });
});

test('model_double_clicks_do_one_thing', async () => {
  // 설치 전 점검 HANDOFFICE-6: 빨리 두 번 눌러도 한 번만 보내고 물음 창도 하나예요. [찾기]를 두 번 눌러도 표는 하나예요.
  const { renderModels } = await import('../view-models.js');
  await withPage(modelsRoute(3), async page => {
    await renderModels(page.root, CTX);
    page.type(page.root.querySelector('input[data-field="release_price"]'), '1200000');
    const save = page.button('저장');
    const first = page.click(save);
    const second = page.click(save);
    await page.settle();
    assert.equal(page.sends().filter(c => c.method === 'PATCH').length, 1);
    assert.equal(page.body.children.filter(el => el.tag === 'dialog').length, 1, '원가 대기를 묻는 창은 하나예요');
    await page.click(page.button('아니요', page.dialog()));
    await Promise.all([first, second]);
    await page.settle();
    assert.equal(page.dialog(), null);
    assert.deepEqual(page.toasts(), ['저장했어요']);
    // 끝난 뒤에는 다시 누를 수 있어요.
    page.type(page.root.querySelector('input[data-field="release_price"]'), '1300000');
    const again = page.click(page.button('저장'));
    await page.settle();
    await page.click(page.button('아니요', page.dialog()));
    await again;
    assert.equal(page.sends().filter(c => c.method === 'PATCH').length, 2);
  });
  await withPage(modelsRoute(), async page => {
    await renderModels(page.root, CTX);
    page.type(page.root.querySelector('#new-model-name'), 'SM-T003N');
    const create = page.button('새 모델명');
    await Promise.all([page.click(create), page.click(create)]);
    await page.settle();
    assert.equal(page.sends().length, 1);
    assert.deepEqual(page.toasts(), ['새 모델명을 만들었어요']);
    const find = page.button('찾기');
    await Promise.all([page.click(find), page.click(find)]);
    await page.settle();
    assert.equal(page.root.querySelectorAll('table.models').length, 1);
  });
});

test('model_late_search_answer_is_dropped', async () => {
  // 설치 전 점검 RACE-3: 낱말을 바꿔 다시 찾았는데 앞 낱말의 답(또는 실패)이 나중에 와도 표는 하나고 뒤 낱말의 모델만 있어요.
  const { renderModels } = await import('../view-models.js');
  const waiting = [];
  const route = (method, path) => {
    if (method !== 'GET') throw new Error('보내는 요청이 없어야 해요');
    if (path === '/models') return { status: 200, data: { model_names: [] } };
    return new Promise(done => waiting.push({ path, done }));
  };
  const found = name => ({ status: 200, data: { model_names: [{ ...modelName(['블랙']), model_name: name }] } });
  for (const late of [found('SM-T001N'), BUSY]) {
    await withPage(route, async page => {
      await renderModels(page.root, CTX);
      const q = page.root.querySelector('#models-q');
      for (const word of ['T001', 'T002']) {
        page.type(q, word);
        pressEnter(q);
        await page.settle();
      }
      const [first, second] = waiting.splice(0);
      assert.deepEqual([first.path, second.path], ['/models?q=T001', '/models?q=T002']);
      second.done(found('SM-T002N'));
      await page.settle();
      first.done(late);
      await page.settle();
      assert.equal(page.root.querySelectorAll('table.models').length, 1, '표가 하나가 아니에요');
      assert.deepEqual(page.root.querySelectorAll('td.number').map(td => td.textContent), ['SM-T002N']);
      assert.equal(page.root.querySelector('p.error'), null, '늦게 온 앞 낱말의 실패가 보여요');
    });
  }
});

/** 보내는 요청(method)의 답을 붙드는 route. route.saveHeld(page, more, text): 단추(처음은 [저장])를 누르고, 답을 기다리는 사이 more()를
 *  한 뒤 답해요. 물음 창이 뜨는 단추면 more()가 창에 답해요. */
function heldRoute(method, answer) {
  let held = null;
  const route = async (m, path, sent) => {
    if (m === method) await held;
    return answer(m, path, sent);
  };
  route.saveHeld = async (page, more, text = '저장') => {
    let release;
    held = new Promise(done => { release = done; });
    const saving = page.click(page.button(text));
    await page.settle();
    await more();
    release();
    await saving;
    await page.settle();
  };
  return route;
}

test('model_typed_while_saving_stays', async () => {
  // 설치 전 점검 PCADMIN-5: [저장]의 답을 기다리는 사이 그 줄에 더 적은 칸은 새 줄에 그대로 옮겨요(전에는 말없이 옛 값으로 돌아가고
  // 떠날 때도 묻지 않았어요). 다음 [저장]은 남은 칸만 보내요.
  const { renderModels } = await import('../view-models.js');
  let saved = modelName(['블랙']);
  const route = heldRoute('PATCH', (method, path, sent) => {
    if (method === 'GET') return { status: 200, data: { model_names: [saved] } };
    saved = { ...saved, ...sent };
    return { status: 200, data: { ...saved, cost_wait_fill: 0 } };
  });
  await withPage(route, async page => {
    let leave = null;
    await renderModels(page.root, { ...CTX, setLeave: fn => { leave = fn; } });
    const cell = field => page.root.querySelector(`input[data-field="${field}"]`);
    const sent = () => page.sends().at(-1).body;
    page.type(cell('release_price'), '1200000');
    await route.saveHeld(page, () => {
      page.type(cell('capacity'), '512GB');
      globalThis.document.activeElement = cell('capacity');
    });
    assert.deepEqual(sent(), { release_price: 1200000 });
    assert.equal(cell('capacity').value, '512GB', '저장하는 사이 적은 용량이 옛 값으로 돌아갔어요');
    assert.equal(cell('capacity').focused, true, '적던 칸에서 커서가 빠졌어요');
    assert.equal(cell('release_price').value, '1200000');
    assert.equal(leave(), 1, '떠날 때 묻지 않아요');
    assert.equal(page.root.querySelector('p.dirty-note').textContent, '저장 안 한 줄 1개');
    // 같은 칸을 더 고쳐도 남아요.
    await route.saveHeld(page, () => page.type(cell('capacity'), '1TB'));
    assert.deepEqual(sent(), { capacity: '512GB' });
    assert.equal(cell('capacity').value, '1TB');
    assert.equal(leave(), 1);
    // 누른 뒤 손대지 않은 칸은 저장된 값이에요(그사이 다른 PC에서 바꾼 펫네임). 저장 안 한 것으로 세지 않아요.
    saved = { ...saved, pet_name: '가상폰 A2' };
    await route.saveHeld(page, () => {});
    assert.deepEqual(sent(), { capacity: '1TB' });
    assert.equal(cell('pet_name').value, '가상폰 A2');
    assert.equal(leave(), 0);
    assert.equal(page.root.querySelector('p.dirty-note').textContent, '');
  });
});

test('model_typed_while_saving_is_not_hidden_by_no_price_filter', async () => {
  // '출고가가 없는 것만'을 켠 채 출고가를 저장하면 그 줄은 숨어요. 저장하는 사이 더 적은 칸이 있으면 숨기지 않아요(보이지 않는 줄을 저장
  // 안 했다고 묻지 않게).
  const { renderModels } = await import('../view-models.js');
  let saved = { ...modelName(['블랙']), release_price: null };
  const route = heldRoute('PATCH', (method, path, sent) => {
    if (method === 'GET') return { status: 200, data: { model_names: [saved] } };
    saved = { ...saved, ...sent };
    return { status: 200, data: { ...saved, cost_wait_fill: 0 } };
  });
  await withPage(route, async page => {
    await renderModels(page.root, CTX);
    const cell = field => page.root.querySelector(`input[data-field="${field}"]`);
    const hidden = () => page.root.querySelector('tr[data-model-name="3"]').classList.contains('gone');
    const only = page.root.querySelector('#models-noprice');
    only.checked = true;
    only.dispatchEvent({ type: 'change', bubbles: true });
    assert.equal(hidden(), false);
    page.type(cell('release_price'), '1200000');
    await route.saveHeld(page, () => page.type(cell('capacity'), '512GB'));
    assert.equal(cell('capacity').value, '512GB');
    assert.equal(hidden(), false, '저장 안 한 칸이 있는 줄을 숨겼어요');
    await route.saveHeld(page, () => {});
    assert.equal(hidden(), true, '모두 저장했으면 전처럼 숨어요');
  });
});

test('new_model_typed_while_creating_stays', async () => {
  // 설치 전 점검 PCADMIN-5: [새 모델명]의 답을 기다리는 사이 적기 시작한 다음 모델명은 지우지 않아요. 손대지 않은 칸만 비워요.
  const { renderModels } = await import('../view-models.js');
  const route = heldRoute('POST', modelsRoute());
  await withPage(route, async page => {
    let leave = null;
    await renderModels(page.root, { ...CTX, setLeave: fn => { leave = fn; } });
    const cell = id => page.root.querySelector(`#new-model-${id}`);
    page.type(cell('name'), 'SM-T003N');
    page.type(cell('price'), '900000');
    page.type(cell('kind'), '태블릿');
    await route.saveHeld(page, () => page.type(cell('name'), 'SM-T004N'), '새 모델명');
    assert.equal(page.sends()[0].body.model_name, 'SM-T003N');
    assert.equal(cell('name').value, 'SM-T004N', '만드는 사이 적은 다음 모델명이 지워졌어요');
    assert.deepEqual([cell('price').value, cell('kind').value], ['', '휴대폰']);
    assert.equal(leave(), 1);
    await route.saveHeld(page, () => page.type(cell('kind'), '워치'), '새 모델명');
    assert.deepEqual([cell('name').value, cell('kind').value], ['', '워치']);
    assert.equal(leave(), 0);
  });
});

/** 가상폰 A(3번) 한 줄뿐인 [모델 표]에서 붙여넣기를 해 봐요. db.names는 다음에 읽을 표, db.down(method, path)이 참이면 그 요청만 503이에요.
 *  page.put(more, asks): 가상폰 B(4번)를 붙여 넣고 [넣기]를 누른 뒤, 답이 오기 전에 more()를 해요(asks면 고친 줄을 버릴지 묻는 창에 [예]). */
async function pasteOnModels(work) {
  const { renderModels } = await import('../view-models.js');
  const added = { ...modelName(['블랙']), model_name_id: 4, model_name: 'SM-T002N', pet_name: '가상폰 B' };
  const db = { added, names: [modelName(['블랙'])], down: () => false };
  const route = heldRoute('POST', (method, path, sent) => {
    if (db.down(method, path)) return { status: 503, data: { error: { code: 'busy', message: '잠깐 뒤 다시 해 주세요' } } };
    if (method === 'GET' && path.startsWith('/models')) return { status: 200, data: { model_names: db.names } };
    if (method === 'GET' && path === '/cost-wait') return { status: 200, data: { total: 0, groups: [] } };
    if (method === 'GET' && path === '/suppliers') return { status: 200, data: { suppliers: [] } };
    return modelsRoute()(method, path, sent);
  });
  await withPage(route, async page => {
    await renderModels(page.root, { ...CTX, setLeave: fn => { page.leave = fn; } });
    page.row = id => page.root.querySelector(`tr[data-model-name="${id}"]`);
    page.cell = (field, id = 3) => page.row(id).querySelector(`input[data-field="${field}"]`);
    page.order = () => page.root.querySelectorAll('tr[data-model-name]').map(tr => tr.dataset.modelName);
    page.put = async (more, asks = false) => {
      page.type(page.root.querySelector('#models-paste'), 'SM-T002N | 가상폰 B | 블랙 | 900000');
      await page.click(page.button('미리 보기'));
      await page.settle();
      await route.saveHeld(page, async () => {
        assert.equal(page.dialog() !== null, asks, '고친 줄을 버릴지 묻는 창');
        if (asks) await page.click(page.button('예', page.dialog()));
        await page.settle();
        more();
      }, '넣기');
    };
    await work(page, db);
  });
}

test('model_typed_while_pasting_stays', async () => {
  // 설치 전 점검 PCADMIN-5: 붙여넣기 [넣기]가 끝나면 표를 다시 읽어요. 누른 뒤 표에 적은 칸은 새 표의 그 줄에 그대로 있어요(전에는 말없이
  // 사라졌고 떠날 때도 묻지 않았어요). 누르기 전에 고친 값은 전처럼 먼저 묻고, [예]면 버려요.
  await pasteOnModels(async (page, db) => {
    page.type(page.cell('pet_name'), '버릴 이름');
    await page.put(() => {
      page.type(page.cell('capacity'), '512GB');
      globalThis.document.activeElement = page.cell('capacity');
      db.names = [db.added, { ...modelName(['블랙']), release_price: 1100000 }];
    }, true);
    assert.deepEqual(page.toasts(), ['넣었어요']);
    assert.deepEqual(page.order(), ['4', '3'], '넣은 모델이 표에 없어요');
    assert.equal(page.cell('capacity').value, '512GB', '넣는 사이 적은 용량이 사라졌어요');
    assert.equal(page.cell('capacity').focused, true, '적던 칸에서 커서가 빠졌어요');
    assert.equal(page.cell('pet_name').value, '가상폰 A', '[예]로 버린 값이에요');
    assert.equal(page.cell('release_price').value, '1100000', '손대지 않은 칸은 새로 읽은 값이에요');
    assert.equal(page.leave(), 1, '떠날 때 묻지 않아요');
    assert.equal(page.root.querySelector('p.dirty-note').textContent, '저장 안 한 줄 1개');
    await page.click(page.button('저장', page.row(3)));
    await page.settle();
    assert.deepEqual(page.sends().at(-1).body, { capacity: '512GB' });
    assert.equal(page.leave(), 0);
  });
});

test('model_typed_while_pasting_stays_when_its_row_is_not_in_the_new_table', async () => {
  // 찾는 글을 바꿔 적어 둔 채 [넣기]를 누르면 새 표에 그 줄이 없을 수 있어요. 적던 줄은 맨 위에 그대로 남고, 저장도 돼요.
  await pasteOnModels(async (page, db) => {
    await page.put(() => {
      page.type(page.cell('capacity'), '512GB');
      db.names = [db.added];
    });
    assert.deepEqual(page.order(), ['3', '4']);
    assert.equal(page.cell('capacity').value, '512GB', '새 표에 없는 줄에 적은 용량이 사라졌어요');
    assert.equal(page.leave(), 1);
    await page.click(page.button('저장', page.row(3)));
    await page.settle();
    assert.deepEqual(page.sends().at(-1).body, { capacity: '512GB' });
    assert.equal(page.leave(), 0);
    // 적은 것이 없는 줄은 남기지 않아요.
    await page.put(() => {});
    assert.deepEqual(page.order(), ['4']);
  });
});

test('model_paste_failures_keep_what_was_typed', async () => {
  // 넣기는 됐는데 표를 다시 읽지 못하면: 적던 줄이 있는 앞 표를 그대로 두고 까닭을 띄워요.
  const why = '잠깐 뒤 다시 해 주세요';
  await pasteOnModels(async (page, db) => {
    await page.put(() => {
      page.type(page.cell('capacity'), '512GB');
      db.down = method => method === 'GET';
    });
    assert.deepEqual(page.toasts(), ['넣었어요', why]);
    assert.equal(page.cell('capacity').value, '512GB', '표를 다시 읽지 못하니 적던 용량이 사라졌어요');
    assert.equal(page.leave(), 1);
  });
  // 넣지 못했으면 [예]로 버리기로 한 값도 버리지 않아요.
  await pasteOnModels(async (page, db) => {
    page.type(page.cell('pet_name'), '버릴 이름');
    await page.put(() => { db.down = method => method === 'POST'; }, true);
    assert.deepEqual(page.toasts(), [why]);
    assert.equal(page.cell('pet_name').value, '버릴 이름', '넣지 못했는데 고친 값이 사라졌어요');
    assert.equal(page.button('넣기').disabled, false, '다시 누를 수 없어요');
  });
  // 저장 안 한 것이 없는데 표를 읽지 못하면 전처럼 그 자리에 까닭을 적어요.
  await pasteOnModels(async (page, db) => {
    await page.put(() => { db.down = method => method === 'GET'; });
    assert.deepEqual(page.order(), []);
    assert.equal(page.root.querySelector('p.error').textContent, why);
  });
});

// ── 한 대 단추 (설치 전 점검 HANDOFFICE-6) ─────────────────────────────────

test('unit_buttons_double_click_opens_one_dialog', async () => {
  const { unitActionBar } = await import('../unit-actions.js');
  const unit = { unit_id: 'u-1', state: 'stock', defect: false, place_id: 1, supplier: { supplier_id: 5 } };
  const route = (method, path) => {
    if (method === 'GET' && path === '/suppliers') {
      return { status: 200, data: { suppliers: [{ supplier_id: 5, name: '가상대리점', active: true }] } };
    }
    if (method === 'GET' && path === '/lists') {
      return { status: 200, data: { places: [{ place_id: 1, name: '가상매장' }, { place_id: 2, name: '가상창고' }] } };
    }
    if (method === 'POST' && path === '/units/u-1/return') return { status: 200, data: {} };
    throw new Error(`모르는 요청이에요: ${method} ${path}`);
  };
  await withPage(route, async page => {
    let drawn = 0;
    page.root.append(unitActionBar(unit, { session: { role: 'office' } }, { onDone: async () => { drawn += 1; } }));
    const back = page.button('반품');
    // [반품]을 두 번 누르고, 거래처를 읽는 사이 [위치 고치기]도 눌러요.
    const runs = [page.click(back), page.click(back), page.click(page.button('위치 고치기'))];
    await page.settle();
    const dialogs = () => page.body.children.filter(el => el.tag === 'dialog');
    assert.equal(dialogs().length, 1, '물음 창은 하나예요');
    assert.deepEqual(page.calls.map(c => c.path), ['/suppliers']);
    page.dialog().querySelector('select').value = '5';
    await page.click(page.button('확인', page.dialog()));
    await page.settle();
    const reason = page.dialog().querySelector('input');
    page.type(reason, '가상 사유');
    await page.click(page.button('확인', page.dialog()));
    await Promise.all(runs);
    await page.settle();
    assert.equal(dialogs().length, 0, '답한 뒤 같은 물음이 남지 않아요');
    assert.deepEqual(page.sends(), [{ method: 'POST', path: '/units/u-1/return', body: { supplier_id: 5, reason: '가상 사유' } }]);
    assert.equal(drawn, 1);
    // 끝난 뒤에는(취소했어도) 다시 누를 수 있어요.
    const cancel = page.click(page.button('위치 고치기'));
    await page.settle();
    await page.click(page.button('취소', page.dialog()));
    await cancel;
    const more = page.click(back);
    await page.settle();
    assert.equal(dialogs().length, 1);
    await page.click(page.button('취소', page.dialog()));
    await more;
  });
});

// ── [거래처] (점검 FLOWS-3) ────────────────────────────────────────────────

const SUPPLIER = {
  supplier_id: 5, name: '가상대리점', cost_rule: 'cost_wait', default_payment: '여신', default_carrier: null, active: true,
};

/** [거래처]를 띄워요. PATCH는 보낸 칸을 넣은 줄과 pending(확인 대기 묶음 수)을 답해요. */
function supplierRoute(pending) {
  return (method, path, sent) => {
    if (method === 'GET' && path === '/suppliers') return { status: 200, data: { suppliers: [SUPPLIER] } };
    if (method === 'GET' && path === '/lists') return { status: 200, data: { payment_methods: ['여신'], carriers: ['SKT', 'KT'] } };
    if (method === 'PATCH' && path === '/suppliers/5') {
      return { status: 200, data: { ...SUPPLIER, ...sent, ...(pending === undefined ? {} : { pending_batches: pending }) } };
    }
    throw new Error(`모르는 요청이에요: ${method} ${path}`);
  };
}

test('supplier_rule_change_tells_pending_batches', async () => {
  const { renderSuppliers } = await import('../view-suppliers.js');
  await withPage(supplierRoute(2), async page => {
    await renderSuppliers(page.root, CTX);
    page.root.querySelector('select[data-field="cost_rule"]').value = 'release_price';
    await page.click(page.button('저장'));
    await page.settle();
    assert.deepEqual(page.sends(), [{ method: 'PATCH', path: '/suppliers/5', body: { cost_rule: 'release_price' } }]);
    assert.deepEqual(page.toasts(), ['저장했어요. 확인 대기 2묶음은 [확인] 때 새 방법으로 입고가가 정해져요']);
  });
  // 입고가 정하는 법을 안 바꿨거나, 확인 대기 묶음이 없거나, 옛 서버(수 없음)면 '저장했어요'만이에요.
  for (const [pending, field, value] of [[2, 'name', '가상대리점2'], [0, 'cost_rule', 'release_price'],
    [undefined, 'cost_rule', 'release_price']]) {
    await withPage(supplierRoute(pending), async page => {
      await renderSuppliers(page.root, CTX);
      page.root.querySelector(`[data-field="${field}"]`).value = value;
      await page.click(page.button('저장'));
      await page.settle();
      assert.deepEqual(page.toasts(), ['저장했어요'], `${field} · ${pending}`);
    });
  }
});

test('supplier_blank_name_says_and_sends_nothing', async () => {
  // 점검 FLOWS-6: 이름을 지우고 [저장]하면 '보낸 내용이 맞지 않아요' 대신 무엇을 할지 말하고, 보내지 않고, 이름을 되돌려요.
  const { renderSuppliers } = await import('../view-suppliers.js');
  await withPage(supplierRoute(0), async page => {
    await renderSuppliers(page.root, CTX);
    const name = page.root.querySelector('input[data-field="name"]');
    page.type(name, '  ');
    page.root.querySelector('select[data-field="cost_rule"]').value = 'release_price';
    assert.equal(page.root.querySelector('p.dirty-note').textContent, '저장 안 한 줄 1개');
    await page.click(page.button('저장'));
    await page.settle();
    assert.deepEqual(page.sends(), []);
    assert.deepEqual(page.toasts(), ['거래처 이름을 적어 주세요']);
    assert.equal(name.value, '가상대리점');
    assert.equal(name.classList.contains('changed'), false, '되돌린 이름 칸은 고친 칸이 아니에요');
  });
});

test('supplier_registers_unsaved_count_for_menu_leave', async () => {
  // 점검 FLOWS-6: 메뉴를 누를 때 물을 수 있게, 저장 안 한 줄 수를 세는 함수를 ctx.setLeave로 맡겨요(ctx에 없으면 맡기지 않아요).
  const { renderSuppliers } = await import('../view-suppliers.js');
  await withPage(supplierRoute(0), async page => {
    let leave = null;
    await renderSuppliers(page.root, { ...CTX, setLeave: fn => { leave = fn; } });
    assert.equal(typeof leave, 'function');
    assert.equal(leave(), 0);
    const pay = page.root.querySelector('select[data-field="cost_rule"]');
    pay.value = 'release_price';
    pay.dispatchEvent({ type: 'change', bubbles: true });
    assert.equal(leave(), 1);
    await page.click(page.button('저장'));
    await page.settle();
    assert.equal(leave(), 0, '저장한 줄은 세지 않아요');
  });
  await withPage(supplierRoute(0), async page => {
    await renderSuppliers(page.root, CTX);
    assert.equal(page.root.querySelector('p.error'), null);
  });
});

test('supplier_typed_while_saving_stays_and_double_click_saves_once', async () => {
  // 설치 전 점검 PCADMIN-5: [저장]의 답을 기다리는 사이 그 줄에 더 고친 칸은 그대로 남고, 떠날 때 세요. HANDOFFICE-6: 두 번 눌러도 한
  // 번만 보내요.
  const { renderSuppliers } = await import('../view-suppliers.js');
  let saved = { ...SUPPLIER };
  const route = heldRoute('PATCH', (method, path, sent) => {
    if (method === 'GET' && path === '/suppliers') return { status: 200, data: { suppliers: [saved] } };
    if (method === 'GET') return { status: 200, data: { payment_methods: ['여신', '현금'], carriers: ['SKT', 'KT'] } };
    saved = { ...saved, ...sent };
    return { status: 200, data: { ...saved, pending_batches: 0 } };
  });
  await withPage(route, async page => {
    let leave = null;
    await renderSuppliers(page.root, { ...CTX, setLeave: fn => { leave = fn; } });
    const cell = field => page.root.querySelector(`[data-field="${field}"]`);
    const pick = (field, value) => {
      cell(field).value = value;
      cell(field).dispatchEvent({ type: 'change', bubbles: true });
    };
    page.type(cell('name'), ' 가상대리점2 ');
    await route.saveHeld(page, () => {
      pick('default_carrier', 'KT');
      page.click(page.button('저장'));
    });
    assert.deepEqual(page.sends(), [{ method: 'PATCH', path: '/suppliers/5', body: { name: '가상대리점2' } }]);
    assert.equal(page.toasts().length, 1);
    assert.equal(cell('default_carrier').value, 'KT', '저장하는 사이 고른 통신사가 옛 값으로 돌아갔어요');
    assert.equal(cell('name').value, '가상대리점2', '저장한 칸은 저장된 글이에요');
    assert.equal(leave(), 1);
    // 누른 뒤 손대지 않은 칸은 저장된 값이에요(그사이 다른 PC에서 바꾼 것). 저장 안 한 것으로 세지 않아요.
    saved = { ...saved, cost_rule: 'release_price', default_payment: '현금', active: false };
    await route.saveHeld(page, () => {});
    assert.deepEqual(page.sends().at(-1).body, { default_carrier: 'KT' });
    assert.deepEqual([cell('cost_rule').value, cell('default_payment').value, cell('active').checked], ['release_price', '현금', false]);
    assert.equal(leave(), 0);
    assert.equal(page.root.querySelector('p.dirty-note').textContent, '');
    // 이 화면을 연 뒤 다른 PC가 새로 만든 결제 방법 · 통신사도 고르는 칸에 끼워 넣어요(없으면 칸이 비어서 다음 [저장]이 '없음'을 보내요).
    saved = { ...saved, default_payment: '가상결제', default_carrier: '가상통신' };
    page.type(cell('name'), '가상대리점3');
    await route.saveHeld(page, () => {});
    for (const [field, value] of [['default_payment', '가상결제'], ['default_carrier', '가상통신']]) {
      assert.equal(cell(field).value, value);
      const options = cell(field).querySelectorAll('option').map(o => o.value);
      assert.equal(options.filter(v => v === value).length, 1, `${field} 칸에 '${value}'이(가) 없어요: ${options}`);
    }
    assert.equal(leave(), 0);
  });
});

test('new_supplier_adds_its_row_and_keeps_what_was_typed', async () => {
  // 설치 전 점검 PCADMIN-5: [새 거래처]는 만든 줄만 맨 위에 더해요. 적던 줄도, 답을 기다리는 사이 적은 줄도 그대로라서 '사라져요'라고
  // 묻지 않아요(전에는 화면을 다시 그려서 기다리는 사이 적은 이름이 말없이 사라졌고, '이미 있는 이름이에요'일 때도 그랬어요).
  const { renderSuppliers } = await import('../view-suppliers.js');
  let taken = false;
  const route = heldRoute('POST', (method, path, sent) => {
    if (method !== 'POST') return supplierRoute(0)(method, path, sent);
    return taken ? DUP : { status: 200, data: { ...SUPPLIER, supplier_id: 6, name: sent.name, cost_rule: 'release_price' } };
  });
  await withPage(route, async page => {
    let leave = null;
    await renderSuppliers(page.root, { ...CTX, setLeave: fn => { leave = fn; } });
    const names = () => page.root.querySelectorAll('input[data-field="name"]');
    const [first] = names();
    page.type(first, '적던 이름');
    // [새 거래처] → 이름을 적고 [확인] → 답이 오기 전에 첫 줄에 더 적어요.
    const make = (name, typed) => route.saveHeld(page, async () => {
      assert.equal(page.dialog().querySelector('p.ask-title').textContent, '거래처 이름', '잃을 것이 없는데 물어요');
      await answer(page, name);
      page.type(first, typed);
    }, '새 거래처');
    await make('가상대리점 새것', '적던 이름 둘');
    assert.deepEqual(page.sends(), [{ method: 'POST', path: '/suppliers', body: { name: '가상대리점 새것' } }]);
    assert.deepEqual(page.toasts(), ['새 거래처를 만들었어요']);
    assert.deepEqual(names().map(el => el.value), ['가상대리점 새것', '적던 이름 둘'], '만드는 사이 적은 이름이 사라졌어요');
    assert.ok(names()[1] === first, '적던 칸이 새 칸으로 바뀌어 커서가 빠져요');
    assert.equal(leave(), 1);
    assert.equal(page.root.querySelector('p.dirty-note').textContent, '저장 안 한 줄 1개');
    taken = true;
    await make('가상대리점 새것', '적던 이름 셋');
    assert.equal(page.toasts().at(-1), '이미 있는 이름이에요');
    assert.deepEqual(names().map(el => el.value), ['가상대리점 새것', '적던 이름 셋'], '못 만들었는데 적던 이름이 사라졌어요');
    assert.equal(leave(), 1);
  });
});

test('first_supplier_replaces_the_empty_text', async () => {
  // 새 서버에는 거래처가 없어요(설치하는 날). 첫 거래처를 만들면 '거래처가 없어요' 대신 표가 나오고, 둘째도 그 표에 더해져요.
  const { renderSuppliers } = await import('../view-suppliers.js');
  const made = [];
  const route = (method, path, sent) => {
    if (method === 'GET' && path === '/suppliers') return { status: 200, data: { suppliers: [...made] } };
    if (method !== 'POST') return supplierRoute(0)(method, path, sent);
    made.push({ ...SUPPLIER, supplier_id: made.length + 1, name: sent.name });
    return { status: 200, data: made.at(-1) };
  };
  await withPage(route, async page => {
    await renderSuppliers(page.root, CTX);
    assert.equal(page.root.querySelector('p.empty').textContent, '거래처가 없어요');
    for (const name of ['가상대리점', '가상대리점2']) {
      const making = page.click(page.button('새 거래처'));
      await answer(page, name);
      await making;
      await page.settle();
    }
    assert.equal(page.root.querySelector('p.empty'), null);
    assert.equal(page.root.querySelectorAll('table.suppliers').length, 1);
    assert.deepEqual(page.root.querySelectorAll('input[data-field="name"]').map(el => el.value).sort(), ['가상대리점', '가상대리점2']);
    assert.equal(page.button('새 거래처', page.root).textContent, '새 거래처');
  });
});

// ── [이동]의 두 갈래 단추 (점검 RACE-3) ───────────────────────────────────

/** 이동 한 줄(보낸 곳 → 받을 곳, 1대). */
function moveRow(id, from, to, state) {
  return {
    move_id: id, phoneclick: '이동', from: { place_id: 1, name: from }, to: { place_id: 2, name: to }, sent_at: 0,
    sent_by: '김시험', count: 1, state, note: null, late: false, test: false,
  };
}

test('moves_toggles_draw_only_the_last_pressed_list', async () => {
  // 설치 전 점검 RACE-3: [최근 끝난 이동]을 누르고 답이 오기 전에 [이동중]으로 돌아오면, 늦게 온 답 때문에 [이동중]에 불이 켜진 채 끝난 이동이
  // 보였어요(없으면 '이동중인 폰이 없어요'라고 했어요). 이제 가장 나중에 누른 쪽만 그려요. 늦은 실패도 그린 목록을 덮지 않아요.
  // [최근 확인한 것] · [열린 것]도 같아요.
  const { renderMoves } = await import('../view-moves.js');
  const check = { check_id: 1, kind: 'take_over', at: 0, actor: '김시험', place_name: '다산', units: [], test: false };
  const answers = {
    '/checks?done=0': { checks: [{ ...check, reason: '열린 사유' }], open_count: 1 },
    '/checks?done=1': { checks: [{ ...check, reason: '확인한 사유', done_at: 0, done_by: '박시험' }], open_count: 1 },
    '/moves?state=open': { moves: [moveRow('m-1', '창동', '다산', 'open')] },
    '/moves?state=done': { moves: [moveRow('m-2', '다산', '창동', 'done')] },
  };
  const cases = [
    { area: 'div.moves', other: '최근 끝난 이동', back: '이동중', late: '/moves?state=done', want: '창동→다산', not: '다산→창동' },
    { area: 'div.checks', other: '최근 확인한 것', back: '열린 것 1', late: '/checks?done=1', want: '열린 사유', not: '확인한 사유' },
  ];
  for (const { area, other, back, late, want, not } of cases) {
    for (const answer of [{ status: 200, data: answers[late] }, BUSY]) {
      let release = null;
      const route = (method, path) => {
        if (method !== 'GET' || !(path in answers)) throw new Error(`모르는 요청이에요: ${method} ${path}`);
        if (path === late) return new Promise(done => { release = () => done(answer); });
        return { status: 200, data: answers[path] };
      };
      await withPage(route, async page => {
        await renderMoves(page.root, { ...CTX, sub: null });
        const box = page.root.querySelector(area);
        const lit = () => box.querySelectorAll('button.on').map(b => b.textContent);
        page.click(page.button(other, box));
        await page.settle();
        page.click(page.button(back, box));
        await page.settle();
        assert.equal(typeof release, 'function', '시험 준비: 앞 단추의 답을 붙들지 못했어요');
        release();
        await page.settle();
        assert.deepEqual(lit(), [back]);
        assert.ok(box.textContent.includes(want), `${back}: 그 목록이 안 보여요(${box.textContent})`);
        assert.ok(!box.textContent.includes(not), `${back}: 늦게 온 ${other}이 보여요`);
        assert.equal(box.querySelector('p.error'), null);
        // 다시 누르면 그쪽을 보여요(답을 버리기만 하고 단추가 먹통이 되지 않아요).
        page.click(page.button(other, box));
        await page.settle();
        release();
        await page.settle();
        if (answer === BUSY) assert.equal(box.querySelector('p.error').textContent, '잠깐 뒤 다시 해 주세요');
        else {
          assert.deepEqual(lit(), [other]);
          assert.ok(box.textContent.includes(not) && !box.textContent.includes(want));
        }
      });
    }
  }
});

// ── [재고조사] 보기 (점검 MFLOWSTOCK-5) ────────────────────────────────────

/** 다산 재고조사 하나: 남는 것 둘(모델이 있는 다른 매장 재고 · 등록 안 된 번호), 하나는 조사 중에 바뀜. */
function stocktakeOne() {
  return {
    stocktake_id: 's-1', place: { place_id: 2, name: '다산' }, supplier: null, actor: '이시험',
    started_at: 0, done_at: 0, test: false,
    counts: { expected: 0, seen: 0, missing: 0, extra: 2, manual: 0, manual_known: true },
    missing: [], pending: [], customer_out: [], incoming: [], manual: [],
    extra: [
      {
        brand: 'samsung', number: 'T0000001', state: 'out', out_kind: 'sale', out_date: '2026-12-01',
        place: { place_id: 1, name: '창동' }, model: { model_name: 'SM-T001N', pet_name: '가상폰 A', colour: '블랙' }, changed: true,
      },
      { brand: 'samsung', number: 'T0000009', state: 'unknown', place: null, model: null, changed: false },
    ],
  };
}

test('stocktake_extra_lines_show_model', async () => {
  const { renderStocktakes } = await import('../view-stocktakes.js');
  const route = method => {
    if (method !== 'GET') throw new Error('보내는 요청이 없어야 해요');
    return { status: 200, data: stocktakeOne() };
  };
  await withPage(route, async page => {
    await renderStocktakes(page.root, { ...CTX, sub: 's-1', session: { role: 'office' } });
    const extra = page.root.querySelectorAll('div.stocktake-group').find(g => g.textContent.startsWith('남는 것 2'));
    assert.ok(extra, '남는 것 묶음이 없어요');
    assert.deepEqual(extra.querySelectorAll('th').map(th => th.textContent), ['번호', '모델', '지금 기록']);
    const rows = extra.querySelectorAll('tr').slice(1).map(tr => tr.querySelectorAll('td').map(td => td.textContent));
    assert.deepEqual(rows[0].slice(0, 2), ['T0000001조사 중 바뀜', 'SM-T001N · 가상폰 A · 블랙']);
    // 등록 안 된 번호는 모델 칸이 비어요('등록 안 됨'은 지금 기록 칸에 있어요).
    assert.deepEqual(rows[1], ['T0000009', '', '등록 안 됨']);
    // 조사 중에 바뀐 남는 것이 있으면 처리하지 않아도 된다고 알려요(앱과 같은 글).
    const note = extra.querySelector('p.muted');
    assert.ok(note, '남는 것 알림 줄이 없어요');
    assert.equal(note.textContent, '조사 중에 바뀜이 붙은 폰은 찍은 뒤에 팔리거나 옮겨진 폰이에요. 처리하지 않아도 돼요');
  });
});

// 셋째 점검 FLOWALL-5: 매장이 나중에 찾았다고 알려도 목록은 계속 '없는 것 2'라서, 어느 매장이 아직 못 찾았는지 알려면 조사를 하나씩 열어야
// 했어요. 결과 칸의 없는 것 뒤에 찾은 수를 붙여요(찾은 것이 없으면 전과 똑같아요).
test('stocktake_list_shows_found_later', async () => {
  const { renderStocktakes } = await import('../view-stocktakes.js');
  const counts = { expected: 5, seen: 3, missing: 2, extra: 1 };
  const take = more => ({ stocktake_id: 's-1', place: { place_id: 1, name: '창동' }, supplier: null, actor: '이시험', done_at: 0, counts, test: false, ...more });
  const stocktakes = [take({ found: 1 }), take({ found: 0 }), take({}), take({ found: 2, counts: { ...counts, missing: 12, manual: 1 } })];
  const route = (method, path) => {
    if (method !== 'GET' || path !== '/stocktakes') throw new Error(`부르면 안 되는 주소예요: ${method} ${path}`);
    return { status: 200, data: { stocktakes, ever: true } };
  };
  await withPage(route, async page => {
    await renderStocktakes(page.root, { ...CTX, session: { role: 'office' } });
    const rows = page.root.querySelectorAll('tbody tr');
    assert.deepEqual(rows.map(tr => tr.querySelectorAll('td')[4].textContent), [
      '기록 5대 중 찍힘 3 · 없는 것 2(찾음 1) · 남는 것 1',
      '기록 5대 중 찍힘 3 · 없는 것 2 · 남는 것 1',
      '기록 5대 중 찍힘 3 · 없는 것 2 · 남는 것 1',
      '기록 5대 중 찍힘 3 · 없는 것 12(찾음 2) · 남는 것 1 · 손으로 넣음 1',
    ]);
  });
});
