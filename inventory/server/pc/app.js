// PC 화면의 시작: 세션을 보고 화면 틀(왼쪽 메뉴 · 위 줄 · 알림 줄 · 본문) 또는 로그인 화면을 그려요.
// 직원은 왼쪽 메뉴 없이 위 줄에 [상담] 링크 하나예요. 틀을 그리면 메뉴 숫자·창 제목을 바로 한 번 고치고,
// 그 뒤 30초마다 숫자·제목·알림 줄과 (조용할 때) 목록 탭을 새로 그려요.
import { api } from './api.js';
import { h, clear } from './dom.js';
import {
  titleFor, menuFor, tabsFor, parseHash, defaultTab, headTitle, badgeText, noticeLevel, idleOver, pendingDevices,
  activityStep, idleLogoutOn,
} from './logic.js';
import { VIEWS } from './tabs.js';
import { renderLogin } from './view-login.js';
import { slipClear } from './view-slip.js';
import { closeSlipDetails } from './view-slips.js';

const REFRESH_MS = 30_000;
// 관리자 30분 자동 로그아웃(화면 U1): 마지막으로 손댄 때를 이 브라우저에 적어서 탭끼리 나눠 써요.
// 손댄 것은 15초에 한 번까지만 적어요. 30초 새로 고침은 손댄 것으로 치지 않아요.
const ACTIVE_KEY = 'gp.pc.active';
const ACTIVE_EVERY_MS = 15_000;
// 30초마다 (조용할 때) 새로 그리는 탭: 목록 셋과 [오늘].
const LIST_TABS = new Set(['pending', 'confirmed', 'rejected', 'today']);
const root = document.getElementById('app');

// 지금 화면 틀: {session, notices, links, badges, title, body, timer, current, gen}. 로그인 화면이면 null.
// links는 메뉴 링크들, badges는 숫자 표시 열쇠('pending'·'cost'·'checks'·'devices') → 그 span. gen은 그리기마다 커요.
let frame = null;

function stopFrame() {
  if (frame && frame.timer !== null) clearInterval(frame.timer);
  frame = null;
  root.className = '';
}

function showLogin() {
  stopFrame();
  // 판매 접수 칸의 손님 값은 로그아웃하면 지워요(약속 6-2). 모듈 값이라 로그인 화면으로 와도 남아 있어요.
  slipClear('all');
  closeSlipDetails();
  // 로그인 화면에서 막 로그인했으면 지금을 마지막으로 손댄 때로 적어요(예전 때가 남아 바로 로그아웃되지 않게).
  renderLogin(root, () => {
    markActive(true);
    start();
  });
}

// 브라우저 기억이 막힌 PC에서는 이 탭 안에서만 세요.
let memActive = null;
let lastMark = 0;

/** 마지막으로 손댄 때를 적어요. force가 아니면 15초에 한 번까지. */
function markActive(force = false) {
  const now = Date.now();
  if (!force && now - lastMark < ACTIVE_EVERY_MS) return;
  lastMark = now;
  memActive = now;
  try {
    localStorage.setItem(ACTIVE_KEY, String(now));
  } catch {
    // 기억이 막혔으면 memActive만 써요.
  }
}

/** 마지막으로 손댄 때(ms). 모르면 null. */
function lastActive() {
  let stored = null;
  try {
    const v = Number(localStorage.getItem(ACTIVE_KEY));
    if (Number.isFinite(v) && v > 0) stored = v;
  } catch {
    stored = null;
  }
  if (stored === null) return memActive;
  return memActive === null ? stored : Math.max(stored, memActive);
}

/** 관리자 세션이 30분 손대지 않았나요? 관리자가 아니거나 자동 로그아웃을 껐으면([설정] ⑨) 늘 거짓이에요. */
function adminIdle(session) {
  return session.role === 'admin' && idleLogoutOn(session) && idleOver(lastActive(), Date.now());
}

// 손대면: 관리자가 30분 넘게 손 놓았으면(PC가 잠들어 tick이 멈췄어도) 이 손으로 이어 가지 않고 바로 로그아웃해요.
// 이 손은 아래로 보내지 않고(stopImmediatePropagation) 화면도 먼저 비워서 그 아래 단추에 닿지 않아요.
function onActivity(e) {
  if (!frame) return;
  const step = activityStep(frame.session.role, lastActive(), Date.now(), idleLogoutOn(frame.session));
  if (step === 'logout') {
    e.stopImmediatePropagation();
    stopFrame();
    clear(root);
    logout();
  } else if (step === 'mark') {
    markActive();
  }
}
for (const type of ['pointerdown', 'keydown', 'wheel', 'input']) {
  window.addEventListener(type, onActivity, { capture: true, passive: true });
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
  if (session.role === 'admin') {
    if (lastActive() === null) markActive(true);
    if (adminIdle(session)) {
      logout();
      return;
    }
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
  const staff = session.role === 'staff';
  const notices = h('div', { class: 'notices' });
  const body = h('section', { class: 'view' });
  const title = h('h1', {}, headTitle(session.role));
  const links = [];
  const badges = new Map();
  const link = item => {
    const badge = item.badge ? h('span', { class: 'badge', 'aria-hidden': 'true' }) : null;
    if (badge) badges.set(item.badge, badge);
    // 지금 주소와 같은 메뉴를 누르면 hashchange가 없어서 다시 그려요(못 그린 화면에서 다시 누를 때, 전체 다시 점검 I1).
    const onClick = () => {
      closeMenu();
      if (location.hash === `#${item.id}`) route();
    };
    const a = h('a', { href: `#${item.id}`, class: 'tab', 'data-tab': item.id, on: { click: onClick } },
      h('span', { class: 'label' }, item.label), badge);
    links.push(a);
    return a;
  };
  const who = h('span', { class: 'who' }, session.display);
  const out = h('button', { type: 'button', class: 'logout', on: { click: logout } }, '로그아웃');
  if (staff) {
    // 직원: 왼쪽 메뉴 없이 위 줄에 [상담] 하나(판매 ① 약속 3-7).
    const nav = h('nav', { class: 'tabs' }, menuFor('staff').flatMap(g => g.items.map(link)));
    root.className = 'shell staff';
    root.append(h('div', { class: 'main' }, h('header', { class: 'top' }, title, nav, who, out), notices, body));
  } else {
    const side = h('nav', { class: 'side', 'aria-label': '메뉴' });
    for (const g of menuFor(session.role)) {
      if (g.group) side.append(h('p', { class: 'group' }, g.group));
      for (const item of g.items) side.append(link(item));
    }
    const menuBtn = h('button', {
      type: 'button', class: 'menu-btn', 'aria-label': '메뉴 열기', 'aria-expanded': 'false',
      on: { click: toggleMenu },
    }, '☰');
    const main = h('div', { class: 'main' }, h('header', { class: 'top' }, menuBtn, title, who, out), notices, body);
    // 좁은 화면에서 메뉴가 열린 채 본문을 누르면 닫아요.
    main.addEventListener('click', e => {
      if (root.classList.contains('menu-open') && !menuBtn.contains(e.target)) closeMenu();
    });
    root.className = 'shell';
    root.append(
      h('aside', { class: 'side' },
        h('div', { class: 'brand' }, h('span', { class: 'mark', 'aria-hidden': 'true' }, '굳'),
          h('div', {}, h('span', { class: 'brand-name' }, '굳폰'),
            h('small', {}, session.role === 'admin' ? '재고 · 관리자' : '재고 · 개통실'))),
        side),
      main);
  }
  frame = {
    session, notices, links, badges, title, body, timer: null,
    current: { tab: defaultTab(session.role), batchId: null }, gen: 0,
  };
  drawNotices(session.notices);
  route();
  refreshCounts();
  frame.timer = setInterval(tick, REFRESH_MS);
}

/** 좁은 화면(900px 아래)의 메뉴 열고 닫기. */
function toggleMenu() {
  const open = !root.classList.contains('menu-open');
  root.classList.toggle('menu-open', open);
  const btn = root.querySelector('.menu-btn');
  if (btn) btn.setAttribute('aria-expanded', String(open));
}

function closeMenu() {
  if (!root.classList.contains('menu-open')) return;
  root.classList.remove('menu-open');
  const btn = root.querySelector('.menu-btn');
  if (btn) btn.setAttribute('aria-expanded', 'false');
}

/** 알림 줄: 일이 멈추는 것은 빨강(bad), 나머지는 노랑(warn)이에요. */
function drawNotices(list) {
  if (!frame) return;
  clear(frame.notices);
  for (const n of list || []) frame.notices.append(h('p', { class: `notice ${noticeLevel(n.code)}` }, n.message));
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
  for (const a of f.links) {
    const on = a.dataset.tab === tab;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  if (f.session.role !== 'staff') {
    const t = tabsFor(f.session.role).find(x => x.id === tab);
    f.title.textContent = t ? t.label : headTitle(f.session.role);
  }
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
  // 화면들은 일을 한 뒤 ctx.refreshTitle()로 메뉴 숫자·창 제목을 바로 고쳐요.
  const ctx = { session: f.session, tab, batchId, sub, go, refreshTitle: refreshCounts };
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
      // 못 그렸으면 글 옆에 [다시 해 보기]: 같은 주소라 메뉴를 다시 눌러도 그대로이던 것을 바로 다시 그려요(전체 다시 점검 I1).
      if (host.isConnected) {
        host.append(h('p', { class: 'error' }, (e && e.message) || '화면을 그리지 못했어요'),
          h('button', { type: 'button', on: { click: () => route() } }, '다시 해 보기'));
      }
    });
}

/**
 * 메뉴 숫자(확인 대기 · 원가 대기 · 확인할 것 · 관리자의 승인 기다림)와 창 제목을 한 번에 고쳐요. 네 주소를 같이
 * 부르고, 읽은 것만 고쳐요(못 읽은 숫자는 그대로 둬요). 창 제목은 확인 대기를 읽었을 때만 고쳐요(확인할 것을 못
 * 읽으면 0으로 봐요). 직원은 늘 '굳폰 상담'이고 서버를 부르지 않아요.
 */
async function refreshCounts() {
  const f = frame;
  if (!f) return;
  if (f.session.role === 'staff') {
    document.title = headTitle('staff');
    return;
  }
  const admin = f.session.role === 'admin';
  const [pending, cost, checks, devices] = await Promise.allSettled([
    api('GET', '/batches?state=pending'),
    api('GET', '/cost-wait'),
    api('GET', '/checks'),
    admin ? api('GET', '/devices') : Promise.resolve(null),
  ]);
  if (frame !== f) return;
  const set = (key, n) => {
    const el = f.badges.get(key);
    if (el) el.textContent = badgeText(n);
  };
  const ok = r => r.status === 'fulfilled' && r.value;
  if (ok(pending)) set('pending', pending.value.pending_count);
  if (ok(cost)) set('cost', cost.value.total);
  if (ok(checks)) set('checks', checks.value.open_count);
  if (admin && ok(devices)) set('devices', pendingDevices(devices.value.devices).length);
  if (ok(pending)) document.title = titleFor(pending.value.pending_count, ok(checks) ? checks.value.open_count : 0);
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
  if (adminIdle(f.session)) {
    logout();
    return;
  }
  await refreshCounts();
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
