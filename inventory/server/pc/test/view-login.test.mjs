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
