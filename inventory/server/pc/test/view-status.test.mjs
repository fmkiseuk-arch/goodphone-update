// PC 화면 [서버 상태]의 [지금 업데이트](점검 OPS-10)를 가짜 화면 · 가짜 fetch로 눌러 봐요. 진짜 서버는 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderStatus } from '../view-status.js';

/** 가짜 화면 마디(요소 · 글). */
class FakeNode {
  constructor(tag, text = null) {
    this.tag = tag;
    this.text = text;
    this.children = [];
    this.attrs = {};
    this.handlers = {};
    this.parent = null;
    this.open = false;
  }
  setAttribute(key, value) { this.attrs[key] = value; }
  addEventListener(type, fn) { this.handlers[type] = fn; }
  appendChild(child) {
    child.parent = this;
    this.children.push(child);
    return child;
  }
  append(...kids) { for (const kid of kids) this.appendChild(kid); }
  removeChild(child) {
    this.children = this.children.filter(c => c !== child);
    child.parent = null;
  }
  remove() { if (this.parent) this.parent.removeChild(this); }
  get firstChild() { return this.children[0] ?? null; }
  get textContent() {
    return this.text !== null ? this.text : this.children.map(c => c.textContent).join('');
  }
  showModal() { this.open = true; }
  close() { this.open = false; }
  /** 이 마디 아래의 모든 요소. */
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
}

/** 가짜 화면에서 `work(page)`를 돌려요. `answer(method, path)` → `{status, data}`. */
async function withPage(answer, work) {
  const keep = {
    document: globalThis.document, Node: globalThis.Node, fetch: globalThis.fetch,
    setTimeout: globalThis.setTimeout,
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
    calls.push(`${init.method} ${url}`);
    const r = answer(init.method, url);
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.data };
  };
  // 띄운 글(toast)을 4초 뒤에 지우는 타이머는 돌리지 않아요.
  globalThis.setTimeout = () => 0;
  try {
    const root = new FakeNode('div');
    await renderStatus(root, {});
    const button = text => [...root.all(), ...body.all()]
      .filter(el => el.tag === 'button' && el.textContent === text).pop();
    const toasts = () => body.children.filter(el => el.attrs.class === 'toast').map(el => el.textContent);
    /** [지금 업데이트]를 누르고, 뜬 물음에 `reply` 단추로 답해요. 물음 글을 돌려줘요. */
    const pressUpdate = async reply => {
      const done = button('지금 업데이트').handlers.click();
      const dialog = body.children.find(el => el.tag === 'dialog');
      const question = dialog.children[0].textContent;
      button(reply).handlers.click();
      await done;
      return question;
    };
    await work({ root, calls, button, toasts, pressUpdate });
  } finally {
    Object.assign(globalThis, keep);
  }
}

const STATUS = { status: 200, data: { can_update_now: true, mode: 'normal', door: { state: 'ok' } } };

test('update_now_toast_says_when_it_switches', async () => {
  // 점검 OPS-10: [예]를 눌러도 바로 바뀌지 않아요. 1분 동안 입력이 없어야 바꾸고, 10분 안에 못 바꾸면 그만둬요.
  await withPage((method, url) => (url === '/pc/api/update-now' ? { status: 200, data: { started: true } } : STATUS),
    async page => {
      const question = await page.pressUpdate('예');
      assert.equal(question, '지금 업데이트할까요? 서버가 잠깐 멈춰요');
      assert.deepEqual(page.calls.filter(c => c.startsWith('POST')), ['POST /pc/api/update-now']);
      assert.deepEqual(page.toasts(), ['1분 동안 입력이 없으면 바꿔요. 10분 안에 안 바뀌면 다시 눌러요']);
      assert.ok(page.button('지금 업데이트'), '다시 그린 화면에도 단추가 있어요');
    });
});

test('update_now_no_sends_nothing', async () => {
  await withPage(() => STATUS, async page => {
    await page.pressUpdate('아니요');
    assert.deepEqual(page.calls.filter(c => c.startsWith('POST')), []);
    assert.deepEqual(page.toasts(), []);
  });
});

test('update_now_refusal_shows_the_server_words', async () => {
  const refused = { status: 409, data: { error: { code: 'bad_state', message: '지금은 할 수 없어요' } } };
  await withPage((method, url) => (url === '/pc/api/update-now' ? refused : STATUS), async page => {
    await page.pressUpdate('예');
    assert.deepEqual(page.toasts(), ['지금은 할 수 없어요']);
  });
});
