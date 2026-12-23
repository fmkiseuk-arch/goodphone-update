// 재고 PC 화면([원가 대기] · [거래처] · [모델 표])을 가짜 화면 · 가짜 fetch로 눌러 봐요. 진짜 서버는 부르지 않아요.
// 값은 모두 지어낸 것이에요(가상폰 A, 가상대리점).
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
    this.focused = true;
    globalThis.document.activeElement = this;
  }
  select() { this.picked = this.value; }
  click() { if (!this.disabled) this.dispatchEvent({ type: 'click', currentTarget: this, preventDefault() {}, bubbles: true }); }
  showModal() { this.open = true; }
  close() { this.open = false; }
  /** 이 마디 아래의 모든 요소. */
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
  querySelectorAll(sel) { return this.all().filter(n => matches(n, sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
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
      /** 칸에 글을 적어요(input 이벤트까지). */
      type: (el, text) => {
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

test('batch_redraw_refused_value_goes_back_but_new_typing_stays', async () => {
  // 맨 아랫줄에서 Enter로 보낸 값이 거절되면(커서는 그 칸에 있어요) 저장된 값으로 돌아가고, 그사이 새로 친 값이면 그대로예요.
  const { renderBatch } = await import('../view-batch.js');
  const now = () => pendingBatch([pendingUnit(1, MODEL_A, { cost: 900000 })]);
  const refuse = () => ({ status: 400, data: { error: { code: 'bad_request', message: '보낸 내용이 맞지 않아요' } } });
  await withPage(liveBatch(now, refuse), async page => {
    await renderBatch(page.root, BATCH_CTX);
    const box = page.root.querySelector('#u1-cost');
    box.focus();
    page.type(box, '9000000000');
    box.dispatchEvent({ type: 'change' });
    await page.settle();
    assert.ok(page.root.contains(box));
    assert.equal(box.value, '900000', '거절된 값이 그대로 보여요');
    assert.equal(box.picked, '900000', '이어서 치면 저장된 값 뒤에 붙어요');
    page.type(box, '8000000000');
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
      ['u1-cost', '250000', '/units/1', { cost: 250000 }],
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
    ['u1-cost', '250000', '/units/1', { cost: 250000 }], ['u1-note', '모서리 눌림', '/units/1', { note: '모서리 눌림' }],
    ['b-tracking', 'T-7', '/batches/b-1', { tracking_no: 'T-7' }], ['b-note', '상자 두 개', '/batches/b-1', { note: '상자 두 개' }],
  ]) {
    let unit = {};
    let head = {};
    const net = { patch: null, read: null };
    const now = () => pendingBatch([pendingUnit(1, MODEL_A, unit), pendingUnit(2, MODEL_B, { cost: 400000 })], head);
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
      const want = { [key]: key === 'cost' ? Number(last(value)) : last(value) };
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
      else assert.ok(at === next, '[다음 묶음]으로 가지 않았어요');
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
