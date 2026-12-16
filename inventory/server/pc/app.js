// PC 화면의 시작: 세션을 보고 화면 틀(머리 · 알림 줄 · 탭 · 본문) 또는 로그인 화면을 그려요.
// 틀을 그리면 제목을 바로 한 번 고치고, 그 뒤 30초마다 제목·알림 줄과 (조용할 때) 목록 탭을 새로 그려요.
import { api } from './api.js';
import { h, clear } from './dom.js';
import { titleFor, tabsFor, parseHash, defaultTab, headTitle } from './logic.js';
import { VIEWS } from './tabs.js';
import { renderLogin } from './view-login.js';

const REFRESH_MS = 30_000;
const LIST_TABS = new Set(['pending', 'confirmed', 'rejected']);
const root = document.getElementById('app');

// 지금 화면 틀: {session, notices, nav, body, timer, current, gen}. 로그인 화면이면 null. gen은 그리기마다 커요.
let frame = null;

function stopFrame() {
  if (frame && frame.timer !== null) clearInterval(frame.timer);
  frame = null;
}

function showLogin() {
  stopFrame();
  renderLogin(root, start);
}

/** 켤 때와 로그인한 뒤: 세션이 있으면 틀, 401이면 로그인 화면. */
async function start() {
  stopFrame();
  let session;
  try {
    session = await api('GET', '/session', undefined, { keepScreen: true });
  } catch (e) {
    if (e.status === 401) {
      showLogin();
      return;
    }
    clear(root);
    root.append(
      h('p', { class: 'error' }, e.message),
      h('button', { type: 'button', on: { click: start } }, '다시 해 보기'),
    );
    return;
  }
  drawFrame(session);
}

async function logout() {
  try {
    await api('POST', '/logout');
  } catch {
    // 답이 무엇이든 로그인 화면으로 가요.
  } finally {
    showLogin();
  }
}

function drawFrame(session) {
  clear(root);
  const notices = h('div', { class: 'notices' });
  const nav = h('nav', { class: 'tabs' });
  const body = h('section', { class: 'view' });
  root.append(
    h('header', { class: 'top' },
      h('h1', {}, headTitle(session.role)),
      h('span', { class: 'who' }, session.display),
      h('button', { type: 'button', class: 'logout', on: { click: logout } }, '로그아웃')),
    notices, nav, body,
  );
  frame = { session, notices, nav, body, timer: null, current: { tab: defaultTab(session.role), batchId: null }, gen: 0 };
  drawNotices(session.notices);
  for (const t of tabsFor(session.role)) {
    nav.append(h('a', { href: `#${t.id}`, class: 'tab', 'data-tab': t.id }, t.label));
  }
  route();
  refreshTitle();
  frame.timer = setInterval(tick, REFRESH_MS);
}

function drawNotices(list) {
  if (!frame) return;
  clear(frame.notices);
  for (const n of list || []) frame.notices.append(h('p', { class: 'notice' }, n.message));
}

function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

/** 주소의 '#…'대로 본문을 그려요. 그릴 때마다 새 칸에 그려서, 늦게 끝난 예전 그리기는 보이지 않아요.
 *  refresh(30초 새로 고침)면 지금 화면을 둔 채 화면 밖에서 다 그린 뒤 한 번에 바꾸고 스크롤 자리를 지켜요. 그 사이
 *  다른 그리기가 시작됐거나 실패하면 지금 화면을 그대로 둬요. */
function route(refresh = false) {
  const f = frame;
  if (!f) return;
  // 그 역할에 없는 탭(직원이 '#stock'을 친 것 등)은 parseHash가 기본 탭으로 돌려줘요.
  const { tab, batchId, sub } = parseHash(location.hash, f.session.role);
  f.current = { tab, batchId };
  const gen = ++f.gen;
  for (const a of f.nav.children) a.classList.toggle('on', a.dataset.tab === tab);
  const host = h('div', { class: 'view-body' });
  if (!refresh) {
    clear(f.body);
    f.body.append(host);
  }
  const view = batchId ? VIEWS.batch : VIEWS[tab];
  if (!view) {
    host.append(h('p', { class: 'empty' }, '준비 중이에요'));
    if (refresh) f.body.replaceChildren(host);
    return;
  }
  const ctx = { session: f.session, tab, batchId, sub, go, refreshTitle };
  Promise.resolve()
    .then(() => view(host, ctx))
    .then(() => {
      if (!refresh || frame !== f || f.gen !== gen) return;
      const x = window.scrollX;
      const y = window.scrollY;
      f.body.replaceChildren(host);
      window.scrollTo(x, y);
    })
    .catch(e => {
      if (host.isConnected) host.append(h('p', { class: 'error' }, (e && e.message) || '화면을 그리지 못했어요'));
    });
}

/** 제목 = 확인 대기 묶음 수 · 확인할 것 수(확인할 것을 못 읽으면 0으로 봐요). 직원은 늘 '굳폰 상담'이고 서버를 부르지 않아요. */
async function refreshTitle() {
  const f = frame;
  if (!f) return;
  if (f.session.role === 'staff') {
    document.title = headTitle('staff');
    return;
  }
  try {
    const [r, checks] = await Promise.all([
      api('GET', '/batches?state=pending'),
      api('GET', '/checks').catch(() => ({ open_count: 0 })),
    ]);
    if (frame === f) document.title = titleFor(r.pending_count, checks.open_count);
  } catch {
    // 다음 차례에 다시 해요.
  }
}

/** 사람이 무언가를 고치고 있는지: 열린 대화 상자나 커서가 있는 글 칸. */
function busyEditing() {
  if (document.querySelector('dialog[open]')) return true;
  const el = document.activeElement;
  if (!el) return false;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  if (el.tagName === 'INPUT') return !['checkbox', 'radio', 'button', 'submit'].includes(el.type);
  return false;
}

async function tick() {
  const f = frame;
  if (!f) return;
  await refreshTitle();
  let session;
  try {
    session = await api('GET', '/session');
  } catch {
    return; // 세션이 끝났으면 api가 gp-logout을 보내요.
  }
  if (frame !== f) return;
  f.session = session;
  drawNotices(session.notices);
  if (LIST_TABS.has(f.current.tab) && f.current.batchId === null && !busyEditing()) route(true);
}

window.addEventListener('hashchange', () => route());
window.addEventListener('gp-logout', () => {
  if (frame) showLogin();
});

start();
