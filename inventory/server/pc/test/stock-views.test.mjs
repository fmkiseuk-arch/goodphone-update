// 재고 PC 화면([원가 대기] · [거래처] · [모델 표])을 가짜 화면 · 가짜 fetch로 눌러 봐요. 진짜 서버는 부르지 않아요.
// 값은 모두 지어낸 것이에요(가상폰 A, 가상대리점).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderCost } from '../view-cost.js';

/** 선택자 하나(꼴: 'tag', '.cls', '#id', 'tag.cls', 'tag[data-x="v"]', 'tag[data-x]')가 맞는지. */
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
  append(...kids) { for (const kid of kids) this.appendChild(kid); }
  prepend(kid) {
    if (kid.parent) kid.parent.removeChild(kid);
    kid.parent = this;
    this.children.unshift(kid);
  }
  removeChild(child) {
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
    if (kid.parent) kid.parent.removeChild(kid);
    kid.parent = p;
    p.children[p.children.indexOf(this)] = kid;
    this.parent = null;
  }
  get firstChild() { return this.children[0] ?? null; }
  get textContent() {
    return this.text !== null ? this.text : this.children.map(c => c.textContent).join('');
  }
  set textContent(value) {
    for (const c of this.children) c.parent = null;
    this.children = [];
    if (this.tag === '#text') this.text = String(value);
    else this.appendChild(new FakeNode('#text', String(value)));
  }
  focus() { this.focused = true; }
  select() {}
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
  };
  const body = new FakeNode('body');
  const calls = [];
  globalThis.document = {
    body,
    createElement: tag => new FakeNode(tag),
    createTextNode: text => new FakeNode('#text', text),
  };
  globalThis.Node = FakeNode;
  globalThis.fetch = async (url, init) => {
    const sent = init.body === undefined ? undefined : JSON.parse(init.body);
    const path = url.replace('/pc/api', '');
    calls.push({ method: init.method, path, body: sent });
    const r = await route(init.method, path, sent);
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.data };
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
    assert.deepEqual(page.sends(), [{ method: 'POST', path: '/cost-wait/apply', body: { unit_ids: [100, 101], cost: 9500000 } }]);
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

// ── [모델 표] (점검 MFLOWSTOCK-8 · MFLOWSTOCK-6) ───────────────────────────

/** 모델명 줄 하나(가상폰 A, 색상 목록). */
function modelName(colours) {
  return {
    model_name_id: 3, model_name: 'SM-T001N', pet_name: '가상폰 A', capacity: null, kind: '휴대폰', release_price: 1000000,
    colours: colours.map((colour, i) => ({ model_id: 7 + i, colour })),
  };
}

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
