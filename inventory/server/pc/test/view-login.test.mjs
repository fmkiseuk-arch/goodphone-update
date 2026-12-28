// PC 로그인 화면의 처음 커서(2차 점검 MFLOWADMIN-3 · MSEC-6)를 가짜 화면으로 봐요. 진짜 서버는 부르지 않아요.
// 같이 쓰는 PC에서 앞 사람 이름이 채워져 있어도 다음 사람이 바로 자기 이름을 쳐서 바꿀 수 있어야 해요. 이름은 지어낸 것.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderLogin } from '../view-login.js';

/** 가짜 화면 마디(요소 · 글). focus · select는 가짜 document의 activeElement · 고른 범위를 맞춰요. */
class FakeNode {
  constructor(doc, tag, text = null) {
    this.doc = doc;
    this.tag = tag;
    this.text = text;
    this.children = [];
    this.attrs = {};
    this.handlers = {};
    this.parent = null;
    this.value = '';
    this.selectionStart = null;
    this.selectionEnd = null;
    const cls = new Set();
    this.classList = { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)) };
  }
  get id() { return this.attrs.id || ''; }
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
  get firstChild() { return this.children[0] ?? null; }
  get isConnected() { return this.parent ? this.parent.isConnected : this.tag === 'root'; }
  focus() { this.doc.activeElement = this; }
  select() {
    this.selectionStart = 0;
    this.selectionEnd = this.value.length;
  }
  /** 이 마디 아래의 모든 요소. */
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
}

/** 가짜 화면에 로그인 화면을 그려요. stored = 브라우저 기억(localStorage) 값들. */
function draw(stored) {
  const keep = { document: globalThis.document, Node: globalThis.Node, localStorage: globalThis.localStorage };
  const doc = { activeElement: null, title: '' };
  doc.createElement = tag => new FakeNode(doc, tag);
  doc.createTextNode = text => new FakeNode(doc, '#text', text);
  const mem = new Map(Object.entries(stored));
  globalThis.document = doc;
  globalThis.Node = FakeNode;
  globalThis.localStorage = {
    getItem: k => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
  };
  try {
    const root = new FakeNode(doc, 'root');
    renderLogin(root, () => {});
    const byId = id => root.all().find(el => el.id === id) || null;
    return { doc, byId };
  } finally {
    Object.assign(globalThis, keep);
  }
}

test('login_remembered_name_is_selected: 기억한 이름이 있으면 이름 칸에서 그 이름을 모두 골라 둔 채 시작해요', () => {
  const { doc, byId } = draw({ 'gp.pc.role': 'office', 'gp.pc.name.office': '가나다' });
  const name = byId('login-name');
  assert.equal(name.value, '가나다', '기억한 이름은 그대로 채워요');
  assert.equal(doc.activeElement, name, '커서가 이름 칸이 아니에요');
  assert.deepEqual([name.selectionStart, name.selectionEnd], [0, 3], '이름 전체가 골라져 있지 않아요');
  // 다음 사람이 바로 치면 골라 둔 이름이 바뀌어요(앞 사람 이름 뒤에 붙지 않아요).
  name.value = name.value.slice(0, name.selectionStart) + '라마바' + name.value.slice(name.selectionEnd);
  assert.equal(name.value, '라마바');
});

test('login_remembered_name_staff: 직원 역할도 같아요', () => {
  const { doc, byId } = draw({ 'gp.pc.role': 'staff', 'gp.pc.name.staff': '가나' });
  const name = byId('login-name');
  assert.equal(doc.activeElement, name);
  assert.deepEqual([name.selectionStart, name.selectionEnd], [0, 2]);
});

test('login_first_focus_without_name: 기억한 이름이 없으면 빈 이름 칸, 관리자는 관리자 비밀번호 칸에서 시작해요', () => {
  const office = draw({});
  assert.equal(office.doc.activeElement, office.byId('login-name'));
  assert.equal(office.byId('login-name').value, '');
  const admin = draw({ 'gp.pc.role': 'admin' });
  assert.equal(admin.doc.activeElement, admin.byId('login-admin-pin'));
});

test('login_pins_not_offered_to_browser: 비밀번호 칸은 브라우저가 저장하자고 묻지 않는 칸이에요(점검 PCADMIN-3 · WEBREAL-1)', () => {
  // 같이 쓰는 PC에서 브라우저가 비밀번호를 저장하면 다음 사람이 [로그인]만 눌러도 앞 사람으로 들어가요. autocomplete가 'off'면
  // 크롬이 그래도 저장할지 물어요('one-time-code'면 묻지 않아요). 글자를 가리는 칸(password)은 그대로예요.
  for (const [role, id] of [['office', 'login-pin'], ['staff', 'login-pin'], ['admin', 'login-admin-pin']]) {
    const pin = draw({ 'gp.pc.role': role }).byId(id);
    assert.equal(pin.attrs.type, 'password', role);
    assert.equal(pin.attrs.autocomplete, 'one-time-code', role);
  }
});

/**
 * 가짜 화면에 로그인 화면을 그리고 [로그인](submit)까지 눌러 봐요. 가짜 fetch는 부른 횟수와 보낸 몸을 세고 400을
 * 돌려줘요. fill(byId)로 칸을 채운 뒤 보내고, 끝나면 브라우저 값들을 되돌려요.
 */
async function submitWith(stored, fill) {
  const keep = {
    document: globalThis.document, Node: globalThis.Node, localStorage: globalThis.localStorage, fetch: globalThis.fetch,
  };
  const doc = { activeElement: null, title: '' };
  doc.createElement = tag => new FakeNode(doc, tag);
  doc.createTextNode = text => new FakeNode(doc, '#text', text);
  const mem = new Map(Object.entries(stored));
  const sent = [];
  globalThis.document = doc;
  globalThis.Node = FakeNode;
  globalThis.localStorage = {
    getItem: k => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
  };
  globalThis.fetch = async (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) });
    return {
      ok: false,
      status: 400,
      json: async () => ({ error: { code: 'bad_request', message: '보낸 내용이 맞지 않아요', field: 'pin' } }),
    };
  };
  try {
    const root = new FakeNode(doc, 'root');
    renderLogin(root, () => {});
    const byId = id => root.all().find(el => el.id === id) || null;
    fill(byId);
    const form = root.all().find(el => el.tag === 'form');
    form.handlers.submit({ preventDefault() {} });
    for (let i = 0; i < 5; i += 1) await new Promise(r => setTimeout(r, 0));
    const message = root.all().find(el => el.attrs.class === 'login-message');
    return { doc, byId, sent, text: String(message.textContent || '') };
  } finally {
    Object.assign(globalThis, keep);
  }
}

test('login_digits_in_name_not_sent: 습관대로 이름 칸에 친 6자리는 보내지 않고 기억한 이름을 골라 둔 이름 칸으로 돌아가요', async () => {
  // 3차 점검 A3-auth-3 · A7-logout-2: 이름 칸에서 시작하니 전처럼 바로 친 6자리 비밀번호가 보이는 이름 칸에 들어갔어요.
  // 커서는 비밀번호 칸이 아니라 이름 칸이에요(새 눈 검토: 같이 쓰는 PC에서 앞사람 이름이 돌아온 채 비밀번호 칸으로 가면,
  // 다음 사람이 안내대로 자기 비밀번호를 앞사람 이름으로 보내 앞사람의 틀림이 쌓여요). 골라 둔 상태가 풀린 채 이름 뒤에
  // 붙은 6자리('가나다123456')도 비밀번호를 친 것으로 봐요(틀림 줄에 이름 자리로 남지 않게).
  for (const role of ['office', 'staff']) {
    for (const [typed, pin] of [['123456', ''], [' 123 456 ', ''], ['가나다123456', ''], ['가나다 123 456', '135790']]) {
      const r = await submitWith({ 'gp.pc.role': role, [`gp.pc.name.${role}`]: '가나다' }, byId => {
        const name = byId('login-name');
        name.value = typed;
        name.selectionStart = typed.length;
        name.selectionEnd = typed.length;
        byId('login-pin').value = pin;
      });
      assert.equal(r.sent.length, 0, `${role} ${typed}: 숫자가 든 이름을 서버로 보냈어요`);
      const name = r.byId('login-name');
      assert.equal(name.value, '가나다', '이름 칸이 기억한 이름으로 돌아오지 않았어요');
      assert.equal(r.byId('login-pin').value, '');
      assert.equal(r.doc.activeElement, name, `${typed}: 커서가 이름 칸이 아니에요`);
      assert.deepEqual([name.selectionStart, name.selectionEnd], [0, 3], '돌아온 이름이 골라져 있지 않아요');
      assert.match(r.text, /같은 사람이면 Tab/);
      assert.match(r.text, /비밀번호는 아래 칸/);
    }
  }
  // 기억한 이름이 없으면 이름 칸을 비우고 이름 칸에서 다시 시작해요(빈 이름으로 보내지 않게).
  const fresh = await submitWith({}, byId => {
    byId('login-name').value = '123456';
  });
  assert.equal(fresh.sent.length, 0);
  assert.equal(fresh.byId('login-name').value, '');
  assert.equal(fresh.doc.activeElement, fresh.byId('login-name'));
  assert.match(fresh.text, /비밀번호는 아래 칸/);
  // 숫자가 조금 붙은 이름(명단에 있을 수 있어요)은 그대로 보내요.
  const short = await submitWith({ 'gp.pc.role': 'staff' }, byId => {
    byId('login-name').value = '가나다2';
    byId('login-pin').value = '135790';
  });
  assert.equal(short.sent.length, 1);
  assert.equal(short.sent[0].body.name, '가나다2');
});

test('login_empty_fields_not_sent: 비밀번호나 이름이 비었으면 보내지 않고 그 칸으로 가요', async () => {
  const noPin = await submitWith({ 'gp.pc.role': 'office', 'gp.pc.name.office': '가나다' }, () => {});
  assert.equal(noPin.sent.length, 0, '빈 비밀번호를 서버로 보냈어요');
  assert.equal(noPin.doc.activeElement, noPin.byId('login-pin'));
  assert.equal(noPin.text, '비밀번호 6자리를 넣어 주세요');
  const noName = await submitWith({ 'gp.pc.role': 'staff' }, byId => {
    byId('login-pin').value = '135790';
  });
  assert.equal(noName.sent.length, 0, '빈 이름을 서버로 보냈어요');
  assert.equal(noName.doc.activeElement, noName.byId('login-name'));
  assert.equal(noName.text, '이름을 넣어 주세요');
  assert.equal(noName.byId('login-pin').value, '135790', '이름만 비었으면 친 비밀번호는 그대로 둬요');
});

test('login_normal_submit_sends_once: 이름과 비밀번호가 있으면 그대로 한 번 보내요', async () => {
  const r = await submitWith({ 'gp.pc.role': 'staff', 'gp.pc.name.staff': '가나다' }, byId => {
    byId('login-pin').value = '135790';
  });
  assert.equal(r.sent.length, 1);
  assert.deepEqual(r.sent[0].body, { as: 'staff', name: '가나다', pin: '135790' });
  // 관리자는 이름이 없어요(검사하지 않고 보내요).
  const admin = await submitWith({ 'gp.pc.role': 'admin' }, byId => {
    byId('login-admin-pin').value = 'abc12345';
  });
  assert.equal(admin.sent.length, 1);
  assert.deepEqual(admin.sent[0].body, { as: 'admin', pin: 'abc12345' });
});

test('login_says_it_is_working: 답을 기다리는 동안 로그인하는 중이라고 말하고, 30초 뒤에는 그만두고 까닭을 말해요(점검 PCADMIN-7)', async () => {
  const keep = {
    document: globalThis.document, Node: globalThis.Node, localStorage: globalThis.localStorage, fetch: globalThis.fetch,
    setTimeout: globalThis.setTimeout,
  };
  const doc = { activeElement: null, title: '' };
  doc.createElement = tag => new FakeNode(doc, tag);
  doc.createTextNode = text => new FakeNode(doc, '#text', text);
  globalThis.document = doc;
  globalThis.Node = FakeNode;
  globalThis.localStorage = { getItem: k => (k === 'gp.pc.role' ? 'staff' : null), setItem() {} };
  // 답이 오지 않는 줄: 그만두라는 신호(AbortController)가 와야 실패로 끝나요.
  let sent = 0;
  globalThis.fetch = (url, init) => new Promise((_, no) => {
    sent += 1;
    init.signal?.addEventListener('abort', () => no(new Error('abort')));
  });
  const timers = [];
  globalThis.setTimeout = (fn, ms) => timers.push([fn, ms]);
  const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise(r => keep.setTimeout.call(globalThis, r, 0)); };
  try {
    const root = new FakeNode(doc, 'root');
    renderLogin(root, () => {});
    const byId = id => root.all().find(el => el.id === id);
    byId('login-name').value = '가나다';
    byId('login-pin').value = '135790';
    const btn = root.all().find(el => el.tag === 'button' && el.attrs.type === 'submit');
    const message = root.all().find(el => el.attrs.class === 'login-message');
    root.all().find(el => el.tag === 'form').handlers.submit({ preventDefault() {} });
    await settle();
    assert.equal(sent, 1);
    assert.equal(message.textContent, '로그인하는 중이에요…');
    assert.equal(btn.disabled, true);
    // 시간 제한은 출퇴근을 기다리는 8초보다 넉넉한 30초예요.
    assert.deepEqual(timers.map(t => t[1]), [30_000]);
    timers[0][0]();
    await settle();
    assert.equal(message.textContent, '서버에 닿지 않아요. 잠깐 뒤 다시 해 주세요');
    assert.equal(btn.disabled, false);
  } finally {
    Object.assign(globalThis, keep);
  }
});
