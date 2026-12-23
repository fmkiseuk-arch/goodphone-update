// PC 화면의 시작: 세션을 보고 화면 틀(왼쪽 메뉴 · 위 줄 · 알림 줄 · 본문) 또는 로그인 화면을 그려요.
// 직원은 왼쪽 메뉴 없이 위 줄에 [상담] 링크 하나예요. 틀을 그리면 메뉴 숫자·창 제목을 바로 한 번 고치고,
// 그 뒤 30초마다 숫자·제목·알림 줄과 (조용할 때) 목록 탭을 새로 그려요.
import { api } from './api.js';
import { h, clear, askYes, buzz, toast } from './dom.js';
import {
  titleFor, menuFor, tabsFor, parseHash, defaultTab, headTitle, badgeText, noticeLevel, idleOver, pendingDevices,
  activityStep, idleLogoutOn, idleMs, sameUser, pingDue, expiryNotice, loggedOutNote, endsAtLocal, leaveAsk, outNoteWithUnsure,
  serverOffNotice, lookupHash,
} from './logic.js';
import { VIEWS } from './tabs.js';
import { renderLogin } from './view-login.js';
import { slipClear, slipDirty, slipBusy, slipLogoutOk, slipUnsure } from './view-slip.js';
import { closeSlipDetails } from './view-slips.js';
import { printLayerClear, setServerNow } from './forms-print.js';
import { priceDraftClear, priceDirty } from './view-price.js';
import { cartClear, consultClear, consultStarted } from './view-consult.js';
import { costHand } from './view-cost.js';
import { lookupHand } from './view-lookup.js';
import { manySending } from './lookup-many.js';
import { intakeBusy, intakeClear, intakeForget, intakeHand, intakeLeft, intakeNames, intakeTorn } from './view-intake.js';
import { HAND_MS, REST_MS, endKey, seamOf } from './intake-list.js';
import { unHangul } from './paste-read.js';
import {
  LOOK_CELL, LOOK_MS, NO_ENTER, TORN, foundText, guestStayText, isGuest, isPhotoFile, isStock, isWaiting, keyChar, noScanText, readPaste, readScan, restFor, scanSpotter, stayText, stockPart, stockPartText,
  toIntakeText, tornBy, typeAhead, wholeScan,
} from './paste-everywhere.js';

const REFRESH_MS = 30_000;
/** 30초 새로 고침이 세션 답을 기다리는 시간: 줄이 멈춰도 다음 새로 고침 전에 '서버에 닿지 않아요'를 보여요(점검 PCADMIN-2). */
const REFRESH_WAIT_MS = 15_000;
// 자동 로그아웃(화면 U1, [설정] ⑨): 마지막으로 손댄 때를 이 브라우저에 적어서 탭끼리 나눠 써요.
// 손댄 것은 15초에 한 번까지만 적어요. 30초 새로 고침은 손댄 것으로 치지 않아요.
const ACTIVE_KEY = 'gp.pc.active';
const ACTIVE_EVERY_MS = 15_000;
// 로그인 · 로그아웃을 하면 바꾸는 값: 같은 브라우저의 다른 탭이 바로 앞 사람 화면을 비워요(새 눈 점검 2-1).
const AUTH_KEY = 'gp.pc.auth';
// 로그아웃을 서버에 알리지 못했으면 남겨요: 다음에 열 때 앞 사람 세션으로 들어가지 않고 로그아웃을 다시 해요(2-2).
const LOGOUT_KEY = 'gp.pc.logout_pending';
const LOGOUT_WAIT_MS = 8_000;
const LOGOUT_FAILED = '로그아웃을 서버에 알리지 못했어요. 인터넷 연결을 확인해 주세요. 이 화면을 다시 열면 로그아웃을 다시 해요.';
// 자동 로그아웃(손대지 않음) 뒤 로그인 화면에 남기는 까닭(2차 점검 MFLOWADMIN-5). 손님 값은 넣지 않아요.
const IDLE_OUT = '오래 손대지 않아 자동으로 로그아웃됐어요. 적던 접수가 있었다면 지워졌어요. 다시 로그인해 주세요.';
// 접수를 보내는 중에 [로그아웃]을 누르면 띄우는 글(2차 점검 MSEAMPC-1).
const LOGOUT_BUSY = '접수를 보내는 중이에요. 답을 받은 뒤 로그아웃해 주세요';
const INTAKE_BUSY = '[입고하기]에서 넣는 중이에요. 답을 받은 뒤 로그아웃해 주세요';
// 30초마다 (조용할 때) 새로 그리는 탭: 목록 셋과 [오늘].
const LIST_TABS = new Set(['pending', 'confirmed', 'rejected', 'today']);
const root = document.getElementById('app');

// 이 화면 파일을 준 서버의 판(점검 PCADMIN-1): 창을 며칠씩 켜 두면 서버가 밤에 업데이트돼도 화면은 옛 파일로 돌아요. 그래서
// 로그인한 뒤 판을 견줘 달라졌으면 새로 고쳐요(start). 창을 열고 이만큼(PAGE_FRESH_MS) 안에 처음 본 판이면 이 화면의 판으로 쳐요.
// 로그인 화면으로 더 오래 있었으면 그 사이 업데이트됐는지 알 수 없어서 새로 고쳐요.
const PAGE_FRESH_MS = 10 * 60_000;
const loadedAt = Date.now();
let pageVer = null;

// 지금 화면 틀: {session, endsAt, notices, links, badges, title, body, timer, current, gen, leave, hash, asking, okAt, off}. 로그인 화면이면 null.
// leave는 지금 화면이 맡긴 '저장 안 한 줄 수' 함수, hash는 그 화면의 주소, asking은 떠날지 묻는 중인지예요.
// okAt은 30초 새로 고침이 마지막으로 답을 받은 때, off는 지금 서버에 닿지 않는지예요.
// endsAt은 로그인이 끝나는 때를 이 브라우저 시계로 바꾼 값이에요(모르면 null, logic.js endsAtLocal).
// links는 메뉴 링크들, badges는 숫자 표시 열쇠('pending'·'cost'·'checks'·'devices') → 그 span. gen은 그리기마다 커요.
let frame = null;
// 묻지 않고 지운 입고 목록의 말. 다음 로그인 화면에 한 번 붙여요.
let lost = '';
// 다른 탭에서 로그인 · 로그아웃을 해서 세션을 다시 보는 중이에요. 로그아웃이었으면 이 탭의 입고 목록도 지워요. 저절로 끝난 로그인이면 같은
// 사람이 돌아와 이어서 하게, 서버에 못 물었으면 물을 때까지 남겨요.
let away = false;

function stopFrame() {
  if (frame && frame.timer !== null) clearInterval(frame.timer);
  frame = null;
  root.className = '';
}

/** 브라우저 기억 읽기 · 쓰기(막힌 PC에서는 아무것도 안 해요). value가 null이면 지워요. */
function remembered(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function remember(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // 기억이 막힌 PC: 이 탭 안에서만 돌아가요.
  }
}

/** 다른 탭에 로그인 · 로그아웃을 알려요(그 탭의 storage 이벤트). */
function announceAuth() {
  remember(AUTH_KEY, `${Date.now()}-${Math.random()}`);
}

/**
 * 앞 사람 화면을 모두 비워요: 틀 · 판매 접수 칸의 손님 값(모듈 값, 약속 6-2) · 접수 상세 창 · 적던 단가표 설정 · 담은 견적
 * (앞 사람 견적이 다음 사람의 [한 번에 복사]에 섞이지 않게, 2차 점검 FLOWS-5) · 지금 상담(고른 단말 · 금액) · [입고하기]의 목록 · 본문.
 * 최근 견적은 이 브라우저에 남겨요(설계). 저장소에 적어 둔 입고 목록은 로그아웃할 때와 다른 사람이 들어올 때 지우고 말해요(intakeForget).
 */
function wipeScreen() {
  stopFrame();
  // 떠 있는 물음([로그아웃] · [새 상담] · [비우기] …)은 [아니요]로 닫아요: 로그인 화면이나 다음 사람 화면 위에 남아 다음 사람이
  // 답하지 않게(2차 점검 MSEAMPC-3). 물음을 기다리던 쪽은 모두 '아니요' 길로 가요.
  for (const d of document.querySelectorAll('dialog.ask')) d.dispatchEvent(new Event('cancel', { cancelable: true }));
  // body에 붙는 다른 창(서식지 인쇄 · 견적서·안내장 · 사진 · 이름 붙이기 …)도 앞 사람 견적 값이 남지 않게 닫아요(3차 점검
  // A7-logout-7). [닫기]를 받지 않는 창(인쇄 중)도 닫고 치워요.
  for (const d of document.querySelectorAll('dialog[open]')) {
    d.dispatchEvent(new Event('cancel', { cancelable: true }));
    if (d.isConnected && d.open) {
      d.close();
      d.remove();
    }
  }
  slipClear('all');
  closeSlipDetails();
  // 인쇄를 기다리던 층도 비워요: 그림을 기다리던 인쇄는 창이 치워진 것을 보고 멈춰요(4차 점검 B8-floor-1).
  printLayerClear();
  priceDraftClear();
  cartClear();
  consultClear();
  intakeClear();
  trip = null;
  clear(root);
}

function showLogin(note = '') {
  wipeScreen();
  if (away) lost ||= intakeForget();
  const said = [note, lost].filter(Boolean).join(' ');
  lost = '';
  away = false;
  // 로그인 화면에서 막 로그인했으면 지금을 마지막으로 손댄 때로 적어요(예전 때가 남아 바로 로그아웃되지 않게).
  // 서버에도 바로 알려요: 서버는 한 번이라도 알린 세션의 손 놓은 시간만 세요(AUTH-1).
  renderLogin(root, () => {
    remember(LOGOUT_KEY, null);
    announceAuth();
    markActive(true);
    pingActive(true);
    start();
  }, said);
}

// 브라우저 기억이 막힌 PC에서는 이 탭 안에서만 세요.
let memActive = null;
let lastMark = 0;
// 서버에 '손댔어요'를 마지막으로 알린 때(이 탭). 0이면 아직 안 알렸거나 못 알렸어요.
let lastPing = 0;

/**
 * 손댄 것을 서버에도 알려요(AUTH-1: 탭을 닫고 떠난 PC에서 주소를 직접 쳐도 못 들어오게, 자동 로그아웃을 서버도 세요).
 * force가 아니면 1분에 한 번까지예요. 답을 기다리지 않고, 못 알렸으면 다음에 손댈 때 다시 알려요. 이 요청의 401로는
 * 화면을 바꾸지 않아요(keepScreen: 끝난 세션은 다음 요청이 로그인 화면으로 돌려요).
 */
function pingActive(force = false) {
  const now = Date.now();
  if (!force && !pingDue(lastPing, now)) return;
  lastPing = now;
  api('POST', '/session/active', {}, { keepScreen: true }).catch(() => {
    if (lastPing === now) lastPing = 0;
  });
}

/** 마지막으로 손댄 때를 적어요. force가 아니면 15초에 한 번까지. 틀이 떠 있으면 서버에도 알려요(자동 로그아웃을 껐어도
 *  알려서, 나중에 켜도 일하던 사람이 바로 끊기지 않아요). 30초 새로 고침(tick)은 여기를 부르지 않아요. */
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
  if (frame) pingActive();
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

/** 이 세션이 고른 시간(처음 30분) 동안 손대지 않았나요? 그 역할의 자동 로그아웃을 껐으면([설정] ⑨) 늘 거짓이에요. */
function sessionIdle(session) {
  return idleLogoutOn(session) && idleOver(lastActive(), Date.now(), idleMs(session));
}

// 손대면: 자동 로그아웃을 켠 세션이 고른 시간 넘게 손 놓았으면(PC가 잠들어 tick이 멈췄어도) 이 손으로 이어 가지 않고
// 바로 로그아웃해요.
// 이 손은 아래로 보내지 않고(stopImmediatePropagation) 화면도 먼저 비워서 그 아래 단추에 닿지 않아요.
function onActivity(e) {
  if (!frame) return;
  const s = frame.session;
  const step = activityStep(s.role, lastActive(), Date.now(), idleLogoutOn(s), idleMs(s));
  if (step === 'logout') {
    e.stopImmediatePropagation();
    stopFrame();
    clear(root);
    logout(IDLE_OUT);
  } else if (step === 'mark') {
    markActive();
  }
}
for (const type of ['pointerdown', 'keydown', 'wheel', 'input']) {
  window.addEventListener(type, onActivity, { capture: true, passive: true });
}

/** 로그인 확인 답이 이보다 오래 걸렸으면(기다리는 사이 PC가 잠듦) 그 답의 시각은 쓰지 않아요. 30초 뒤 다음 답이 맞춰요. */
const SLOW_MS = 10_000;
/** 종이 · [상담]의 날짜를 서버 시각에 맞춰요(매장 PC 시계가 틀려도, 설치 전 점검 TIME-1). asked는 물은 때(이 PC 시계)예요. */
function syncClock(session, asked) {
  const got = Date.now();
  if (got - asked < SLOW_MS) setServerNow(session.now, got);
}

/**
 * 켤 때와 로그인한 뒤: 세션이 있으면 틀, 401이면 로그인 화면. unsure는 다른 탭 로그아웃으로 이 탭을 지우기 전에 읽은 '답을 못 받은
 * 접수가 있었는지'예요: 로그인 화면(401)이나 다시 하는 로그아웃 글에 [내 접수]부터 보라는 말을 붙여요(3차 점검 A7-logout-4 다시 검토).
 * 세션이 있으면(다른 사람이 로그인함) 붙이지 않아요.
 */
async function start(unsure = false) {
  stopFrame();
  // 앞에서 로그아웃을 서버에 못 알렸으면 그 세션으로 들어가지 않고 로그아웃부터 다시 해요(새 눈 점검 2-2).
  if (remembered(LOGOUT_KEY)) {
    logout('', unsure);
    return;
  }
  let session;
  const asked = Date.now();
  try {
    session = await api('GET', '/session', undefined, { keepScreen: true });
  } catch (e) {
    if (e.status === 401) {
      showLogin(outNoteWithUnsure('', unsure));
      return;
    }
    clear(root);
    root.append(
      h('p', { class: 'error' }, e.message),
      h('button', { type: 'button', on: { click: () => start(unsure) } }, '다시 해 보기'),
    );
    return;
  }
  // 서버가 그 사이 업데이트됐으면 새 화면 파일을 받아요(점검 PCADMIN-1). 여기는 창을 열 때와 로그인한 바로 뒤(화면이 비어 있을
  // 때)뿐이라 적던 것이 사라지지 않아요. 새로 고친 화면은 처음 본 판을 자기 판으로 쳐서 되풀이하지 않아요.
  const ver = session.server_version ?? null;
  if (pageVer === null && Date.now() - loadedAt < PAGE_FRESH_MS) {
    pageVer = ver;
  } else if (ver !== null && ver !== pageVer) {
    location.reload();
    return;
  }
  if (lastActive() === null) markActive(true);
  if (sessionIdle(session)) {
    logout(IDLE_OUT);
    return;
  }
  syncClock(session, asked);
  drawFrame(session);
}

/**
 * 로그아웃: 화면을 먼저 비우고(답을 기다리는 동안에도 손님 값이 보이지 않게) 서버에 알려요. 서버가 세션을 끝냈거나
 * 이미 끝난 세션(401)이거나 쓰기 멈춤으로 쿠키만 지웠으면(503) 끝이에요. 닿지 못했으면 로그인 화면에 알리고,
 * 다음에 열 때 다시 해요. 어느 쪽이든 다른 탭에 알려요. note는 끝났을 때 로그인 화면에 남기는 까닭이에요(자동 로그아웃).
 * 지운 것에 답을 못 받은 접수가 있었으면 그 글에 [내 접수]부터 보라는 말을 붙여요(지우기 전에 읽어요, 3차 점검 A7-logout-4 · A9-seams-3).
 * 서버에 알리지 못했을 때(LOGOUT_FAILED)도 붙여요: 답을 못 받은 접수는 대개 인터넷이 끊겨서 생겨요. wasUnsure는 이미 지운 뒤에
 * 부를 때(다른 탭 로그아웃 → start) 지우기 전에 읽어 둔 값이에요.
 */
async function logout(note = '', wasUnsure = false) {
  const unsure = wasUnsure || slipUnsure();
  wipeScreen();
  lost = intakeForget();
  root.append(h('p', { class: 'sub' }, '로그아웃하는 중이에요…'));
  let done = false;
  // 답을 기다리는 동안(8초까지) 창을 닫아도 다음에 열 때 로그아웃을 다시 하게 먼저 적어 둬요(점검 PCADMIN-6).
  remember(LOGOUT_KEY, '1');
  try {
    await api('POST', '/logout', undefined, { keepScreen: true, timeoutMs: LOGOUT_WAIT_MS });
    done = true;
  } catch (e) {
    done = e.status === 401 || e.status === 503;
  }
  remember(LOGOUT_KEY, done ? null : '1');
  announceAuth();
  showLogin(outNoteWithUnsure(done ? note : LOGOUT_FAILED, unsure));
}

function drawFrame(session) {
  away = false;
  const gone = intakeForget(session);
  if (gone) toast(gone);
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
  // 손으로 누른 [로그아웃]은 적던 접수나 저장하지 않은 단가표 설정이 있으면 지워지는 것을 말하며 한 번 물어요(잘못 눌러 손님 값 ·
  // 설정을 잃지 않게, 전체 점검 UX-12 · 2차 점검 MSEAMPC-1 · MSEAMPC-2). 접수를 보내는 중이면 로그아웃하지 않고 알려요(답을
  // 버리면 접수했는지 모른 채 또 접수해요). 저절로 하는 로그아웃(입력 없음 · 다른 탭 · 서버가 세션을 끝냄)은 묻지 않고 바로 지워요.
  // 화면이 맡긴 '저장 안 한 줄'([거래처] 등, ctx.setLeave)이 있으면 메뉴로 떠날 때처럼 먼저 물어요(3차 점검 A7-logout-3).
  const onLogout = async () => {
    if (slipBusy()) {
      toast(LOGOUT_BUSY);
      return;
    }
    if (intakeBusy()) {
      toast(INTAKE_BUSY);
      return;
    }
    const f0 = frame;
    const rows = f0 && f0.leave ? f0.leave() : 0;
    if (rows > 0 && !(await askYes(leaveAsk(false, rows)))) return;
    if (frame !== f0) return;
    const left = intakeLeft(session);
    if (left && !(await askYes(left))) return;
    if (frame !== f0 || intakeBusy()) return;
    if (!(await slipLogoutOk(priceDirty())) || slipBusy()) return;
    // 안 넣은 폰의 목록은 물어보고 지우는 것이라, 로그인 화면에서 또 말하지 않아요
    intakeForget(null, true);
    logout();
  };
  const out = h('button', { type: 'button', class: 'logout', on: { click: onLogout } }, '로그아웃');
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
    session, endsAt: endsAtLocal(session, Date.now()), notices, links, badges, title, body, timer: null,
    current: { tab: defaultTab(session.role), batchId: null }, gen: 0, leave: null, hash: '', asking: false,
    okAt: Date.now(), off: false,
  };
  drawNotices(noticesOf(frame));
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

/** 알림 줄에 그릴 것: 서버가 준 알림에, 로그인이 끝나기 15분 전부터는 '곧 끝나요' 줄을 붙여요(SLIP-6 · UX-2).
 *  끝나는 때(f.endsAt)는 세션 답의 남은 시간으로 셈해 둔 값이고, 12시간 규칙과 끝날 때 화면을 비우는 것은 그대로예요.
 *  서버에 닿지 않는 동안에는 맨 위에 빨간 줄을 둬요: 아래 숫자가 언제 것인지 말해요(점검 PCADMIN-2). */
function noticesOf(f) {
  const list = Array.isArray(f.session.notices) ? f.session.notices : [];
  const off = f.off ? [serverOffNotice(f.session.role, f.okAt, Date.now())] : [];
  const ending = expiryNotice(f.endsAt, Date.now());
  return [...off, ...list, ...(ending ? [{ code: 'login_ending', message: ending }] : [])];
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

/**
 * 지금 화면에 저장 안 한 줄이 있으면(화면이 ctx.setLeave로 맡긴 수) 떠나기 전에 한 번 물어요(점검 FLOWS-6). 물었으면 참이고
 * 그동안 그리지 않아요. [예]면 지금 주소대로 그리고, [아니요]면 주소만 그 화면의 주소로 되돌려요(hashchange 없이).
 * 30초 새로 고침은 묻지 않아요.
 */
function askLeave(f, refresh) {
  if (refresh) return false;
  if (f.asking) return true;
  const question = leaveAsk(refresh, f.leave ? f.leave() : 0);
  if (!question) return false;
  f.asking = true;
  askYes(question).then(yes => {
    f.asking = false;
    if (frame !== f) return;
    if (yes) {
      f.leave = null;
      route();
    } else if (location.hash !== f.hash) {
      history.replaceState(null, '', f.hash || location.pathname + location.search);
    }
  });
  return true;
}

/** 주소의 '#…'대로 본문을 그려요. 그릴 때마다 새 칸에 그려서, 늦게 끝난 예전 그리기는 보이지 않아요.
 *  refresh(30초 새로 고침)면 지금 화면을 둔 채 화면 밖에서 다 그린 뒤 한 번에 바꾸고 스크롤 자리를 지켜요. 그 사이
 *  다른 그리기가 시작됐거나 실패하면 지금 화면을 그대로 둬요. */
function route(refresh = false) {
  const f = frame;
  if (!f) return;
  if (askLeave(f, refresh)) return;
  if (!refresh) {
    f.leave = null;
    f.hash = location.hash;
  }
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
  // 저장 안 한 줄이 있는 화면은 ctx.setLeave(수를 세는 함수)로 맡겨요: 메뉴로 떠날 때 물어요(askLeave).
  const setLeave = fn => {
    if (frame === f && f.gen === gen) f.leave = fn;
  };
  const ctx = { session: f.session, tab, batchId, sub, go, refreshTitle: refreshCounts, setLeave };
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
  if (sessionIdle(f.session)) {
    logout(IDLE_OUT);
    return;
  }
  // 세션부터 봐요: 줄이 멈춘 PC에서 메뉴 숫자의 답을 기다리느라 여기까지 못 오던 것을 막아요(점검 PCADMIN-2).
  let session;
  const asked = Date.now();
  try {
    session = await api('GET', '/session', undefined, { timeoutMs: REFRESH_WAIT_MS });
  } catch (e) {
    // 세션이 끝났으면 api가 gp-logout을 보내요. 서버에 닿지 못했을 뿐이면 화면은 그대로 두고, 닿지 않는다는 빨간 줄과
    // (아는 값으로) '곧 끝나요' 줄만 고쳐요.
    if (frame !== f) return;
    if (e.code === 'network' || e.status >= 500) f.off = true;
    drawNotices(noticesOf(f));
    return;
  }
  if (frame !== f) return;
  // 다른 탭에서 로그아웃하고 다른 사람이 로그인했으면(쿠키가 바뀌어도 401이 오지 않아요) 앞 사람 화면을 비우고
  // 새 사람으로 다시 그려요(새 눈 점검 2-1, 브라우저 기억이 막혀 storage 알림이 없을 때도).
  if (!sameUser(f.session, session)) {
    wipeScreen();
    start();
    return;
  }
  f.session = session;
  f.endsAt = endsAtLocal(session, Date.now());
  f.off = false;
  f.okAt = Date.now();
  syncClock(session, asked);
  drawNotices(noticesOf(f));
  refreshCounts();
  if (LIST_TABS.has(f.current.tab) && f.current.batchId === null && !busyEditing()) route(true);
}

// ───────── 어디서나 붙이기 · 찍기(설계 2026-12-23 4-2) ─────────

/** 아직 안 보내서 화면을 떠나면 사라지는 것: 입고가 칸([원가 대기] · 묶음)과 [원가 대기]의 붙여넣기 칸. 다른 화면은 ctx.setLeave로 알려 줘요. */
const UNSENT = '.cost-group input.money, input[data-model], #cost-paste';
/** 찍은 번호를 적으면 안 되는 칸: 금액 · 숫자 칸(일곱 자리 번호가 입고가로 저장돼요)과 까닭을 묻는 창의 글 칸. 그 가운데 입고가 칸. */
const NO_SCAN = 'input.money, input[inputmode="numeric"], #ask-text';
/** 접수에서 찍은 번호를 적는 글 칸. 나머지 글 칸(주소 · 계좌 · 전화번호 …)은 손님 값이라 찍은 번호가 섞이면 안 돼요. */
const SLIP_SCAN = ['slip-deal-serial', 'slip-deal-usim', 'slip-deal-route'];
const COST_CELL = '.cost-group input.money, input[data-model], table.units input.money';
/** 서버에 묻는 수(한 번에 받는 만큼)와 기다리는 시간, 찾는 중이라고 말하는 때. */
const ASK_MAX = 500;
const ASK_MS = 15_000;
const SLOW_ASK_MS = 1_000;
/** 고르기 칸에서 이어 친 글자를 한 낱말로 보는 시간(브라우저와 같아요). */
const WORD_MS = 1_000;
const spotter = scanSpotter();
/** 서버에 묻는 중인 것 {items: [{text, how, ask, all, left, say}]}. 이어서 찍은 것은 같이 묻고, 그사이 화면이 바뀌면 그만둬요. */
let trip = null;
/** 찍거나 붙인 것을 가지고 스스로 옮겨 가는 주소. */
let heading = null;
/** 찍는 글의 끝 글쇠를 기다리는 타이머. */
let ending = null;
/** 고르기 칸에서 사람이 친 글자 {el, word, done, at, timer}. */
let picking = null;

/** 글을 적는 칸인지(고르기 · 체크 · 단추와 잠긴 칸은 아니에요). */
function typingIn(el) {
  if (!el || el.readOnly) return false;
  return el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'file'].includes(el.type));
}

/** [입고하기]는 그 화면이 스스로 들어요(view-intake.js). 창이 떠 있을 때는 안 들어서 여기서 막아요. */
const intakeHears = () => frame.current.tab === 'intake' && !document.querySelector('dialog[open]');

/** 접수 칸이 펼쳐져 있으면 'slip'(일련번호 칸이 없거나 잠겼으면 'bare'), 아니면 ''. */
function slipOpen() {
  if (!document.getElementById('slip-cust-name')) return '';
  const serial = document.getElementById('slip-deal-serial');
  return serial && !serial.disabled ? 'slip' : 'bare';
}

/** 화면을 옮기면 안 되는지: 창이 떠 있거나, 상담 · 접수를 적는 중이거나, 저장 안 한 것이 있거나, 한꺼번에 바꾸는 가운데예요. */
function holdHere() {
  const { tab } = frame.current;
  return Boolean(document.querySelector('dialog[open]') || document.getElementById('pk-commit'))
    || (tab === 'consult' && (consultStarted() || slipDirty() || slipOpen() !== ''))
    || (tab === 'salesdata' && priceDirty())
    || manySending()
    || Boolean(frame.leave && frame.leave() > 0)
    || [...document.querySelectorAll(UNSENT)].some(el => el.value.trim() !== '');
}

const tellStay = how => {
  toast(stayText(how, manySending() ? 'sending' : document.querySelector('dialog[open]') ? 'dialog' : slipOpen()));
  if (how === 'scan') buzz();
};

/** 접수의 손님 값을 적는 글 칸인지(메모처럼 긴 글 칸은 아니에요). */
const slipText = el => el.tagName === 'INPUT' && el.type === 'text' && Boolean(el.closest('section.slip')) && !SLIP_SCAN.includes(el.id) && !el.matches(NO_SCAN);

/** 커서가 번호를 적으면 안 되는 칸에 있으면 지금의 칸(찍은 것이면 이대로 되돌려요), 아니면 null이에요. */
function noScanCell(el) {
  if (!typingIn(el) || el.type === 'password' || !(el.matches(NO_SCAN) || slipText(el))) return null;
  return { el, value: el.value, from: el.selectionStart, to: el.selectionEnd, free: el.id === 'ask-text' };
}

/**
 * 찍은 글자가 들어간 칸들을 찍기 전으로 되돌려요. 한글을 조합하던 중(composing)이면 그 글자가 조금 뒤에 들어와요. 우리가 칸을 고쳐서 조합이 끝났다는
 * 알림이 없기도 해서, 0.3초 안에 그 칸에 들어오는 것은 모두 되돌려요.
 */
function putBack(cells, composing) {
  const first = new Map([...cells].reverse().map(c => [c.el, c]));
  const back = () => {
    backing = true;
    for (const { el, value, from, to } of first.values()) {
      el.value = value;
      el.setSelectionRange(from, to);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    backing = false;
  };
  back();
  if (!composing) return;
  const { el } = cells.at(-1);
  const till = performance.now() + REST_MS;
  const late = () => {
    if (performance.now() >= till) LATE_IN.forEach(type => el.removeEventListener(type, late));
    else if (!backing) setTimeout(back, 0);
  };
  LATE_IN.forEach(type => el.addEventListener(type, late));
}
const LATE_IN = ['input', 'compositionend'];
/** 지금 우리가 되돌리는 가운데인지(우리가 낸 알림에 또 되돌리지 않아요). */
let backing = false;

/** 번호를 적으면 안 되는 칸에 찍었을 때 말할 곳(noScanText). */
function cellPlace(el) {
  if (el.closest('dialog')) return 'dialog';
  return el.matches(COST_CELL) ? 'cost' : slipOpen();
}

/** 고르기 칸에서 붙잡아 둔 글자로 골라요. 브라우저처럼 한 글자씩 옮겨요. */
function pickNow() {
  const p = picking;
  if (!p) return;
  clearTimeout(p.timer);
  // 느린 찍개가 친 번호예요: 고를 말이 아니라, 끝 글쇠가 오거나 조용해지면 넣어요(scanEnded)
  if (wholeScan(p.word) > 1) return;
  let at = p.el.selectedIndex;
  while (p.done < p.word.length) {
    p.done += 1;
    const next = typeAhead([...p.el.options], at, p.word.slice(0, p.done));
    if (next >= 0) at = next;
  }
  if (at === p.el.selectedIndex || !p.el.isConnected) return;
  p.el.selectedIndex = at;
  for (const type of ['input', 'change']) p.el.dispatchEvent(new Event(type, { bubbles: true }));
}

/** 고르기 칸의 글자는 찍개의 첫 글자일 수 있어서 잠깐 붙잡아요: 고르자마자 저장되는 칸(통신사 · 위치)이 있어요. 붙잡았으면 참이에요. */
function heldForPick(ev, stopped) {
  const char = ev.ctrlKey || ev.altKey || ev.metaKey ? '' : keyChar(ev);
  const on = picking && picking.el === ev.target && ev.timeStamp - picking.at < WORD_MS;
  if (stopped) {
    if (picking) clearTimeout(picking.timer);
    picking = null;
  } else if (!char || (char === ' ' && !on)) {
    if (ev.key !== 'Shift') pickNow();
  } else {
    if (!on) picking = { el: ev.target, word: '', done: 0 };
    clearTimeout(picking.timer);
    Object.assign(picking, { word: picking.word + (ev.key.length === 1 ? ev.key : char), at: ev.timeStamp, timer: setTimeout(pickNow, REST_MS) });
    return true;
  }
  return false;
}

window.addEventListener('keydown', ev => {
  // 화면이 멈춰 있던 사이에 다음 번호를 찍으면 타이머보다 그 글쇠가 먼저 와요: 때가 지난 앞의 찍기부터 끝내야 둘이 한 줄로 안 붙어요
  const quiet = ev.timeStamp - armed;
  armed = ev.timeStamp;
  if (due && quiet >= LOOK_MS) {
    const look = due;
    noWait();
    look(quiet);
  }
  if (frame && goneAstray(ev)) {
    noWait();
    ev.preventDefault();
    ev.stopImmediatePropagation();
    return;
  }
  if (frame) hearRest(ev);
  const cell = noScanCell(ev.target);
  // 다른 글 칸과 [입고하기]는 스스로 들어요. 다른 데서 시작된 찍기만 끝까지 들어요
  const own = Boolean(frame) && !cell && (typingIn(ev.target) || intakeHears());
  if (!frame || (own && !spotter.running(ev))) {
    const { meter } = document.activeElement || {};
    // 찍는 가운데 섞여 오는 안 보이는 글자(GS · ETX)가 브라우저의 바로 가기로 새지 않게요
    if (own && ev.ctrlKey && !ev.altKey && !ev.metaKey && ev.key !== 'Control' && ev.key !== 'Enter' && meter && meter.going(ev.timeStamp)) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      return;
    }
    spotter.pass(ev);
    if (own && ev.target.meter) typedAt = ev.target;
    if (own && !spotter.busy()) waitEnd(boxEnded);
    return;
  }
  const got = spotter.down(ev, cell, own);
  if ((ev.target.tagName === 'SELECT' && heldForPick(ev, Boolean(got.stop))) || got.stop) {
    ev.preventDefault();
    ev.stopImmediatePropagation();
  }
  noWait();
  composed = ev.isComposing || ev.key === 'Process';
  if (got.text !== undefined) scanned(got, ev.isComposing);
  else if (spotter.busy()) waitEnd(scanEnded);
}, { capture: true });

/** 마지막 글쇠를 한글로 조합하는 가운데 쳤는지. */
let composed = false;
/** 조용해지면 부를 것과, 마지막 글쇠의 때 · 마지막으로 친 글 칸. */
let due = null;
let armed = 0;
let typedAt = null;
function noWait() {
  clearTimeout(ending);
  due = null;
}
function waitEnd(look, ms = LOOK_MS) {
  clearTimeout(ending);
  due = look;
  // 올림해요: 셈의 소수점이 남으면 0ms로 여러 번 되풀이해요
  ending = setTimeout(() => { due = null; look(); }, Math.ceil(ms));
}

/** 화면이 바빠서 아직 못 들은 글쇠가 있는지: 찍개가 아직 치는 중일 수 있어요. */
const unheard = () => Boolean(navigator.scheduling && navigator.scheduling.isInputPending && navigator.scheduling.isInputPending());

/**
 * 끝 글쇠 없이 우리가 끝낸 찍기 {text, at: 마지막 글자의 때, rest: 그 뒤에 이어 온 조각들}. 멈칫한 찍개의 나머지가 뒤늦게 오면 먼저 넣은 것은 긴
 * 바코드의 앞부분이라 틀린 번호예요: 도로 빼고 다시 찍으라고 해요.
 */
let ended = null;
let tearing = null;
function endedWith(text, at, pace) {
  torn();
  clearTimeout(tearing);
  ended = { text: unHangul(text), at, rest: [], seam: seamOf(pace) };
  Object.assign(endKey, { front: ended.text, at, seam: ended.seam });
}
// 칸에 찍은 것은 조용해졌을 때도, [입고 완료]를 눌렀을 때도 그 칸이 끝내요(intake-pick.js의 hearLate)
endKey.told = endedWith;
/** 끝낸 찍기에 찍개 빠르기로 이어 온 글쇠를 조각마다 모아요. 사람의 글쇠나 1초 넘게 지난 것이면 그만 봐요. */
function hearRest(ev) {
  if (!ended || ['Shift', 'CapsLock', 'Control', 'Alt', 'Meta'].includes(ev.key)) return;
  clearTimeout(tearing);
  const char = ev.ctrlKey || ev.altKey || ev.metaKey || ev.repeat ? '' : keyChar(ev);
  const { rest, seam } = ended;
  const gap = ev.timeStamp - ended.at;
  // 0.3초 넘게 쉬었으면 또 멈칫했거나 다음 것이에요. 한 글자씩 쉬며 치는 것은 사람이에요
  const next = !rest.length || (gap > REST_MS && rest.at(-1).length > 1);
  if (char && gap <= seam && (next || gap < HAND_MS)) {
    if (next) rest.push('');
    rest[rest.length - 1] += char;
    ended.at = ev.timeStamp;
    tearing = setTimeout(torn, seam);
  } else if (gap <= seam && rest.length && ['Enter', 'Tab'].includes(ev.key)) torn();
  else ended = null;
}
/** 끝낸 찍기가 덜 읽힌 것이었으면 도로 빼요. 다음 것을 넣기 전에 불러요: 넣은 뒤에는 방금 넣은 줄이 그것이 아니에요. */
function torn() {
  const { text, rest = [] } = ended || {};
  ended = null;
  const n = frame && text ? tornBy(text, rest) : 0;
  if (!n) return;
  endKey.front = '';
  // 서버의 답을 기다리는 번호면 아직 안 간 것이에요
  const at = trip ? trip.items.findLastIndex(x => x.how === 'scan' && unHangul(x.text) === text) : -1;
  if (at >= 0) trip.items.splice(at, 1);
  if (!intakeHears() || !intakeTorn(text, rest.slice(0, n).join(''), n < rest.length)) toast(TORN);
  buzz();
}

/**
 * 찍는 가운데 커서가 다른 칸으로 가면 바코드가 두 칸으로 갈라져서, 앞부분도 뒷부분도 번호처럼 보여요. 옮겨 간 칸에 찍개 빠르기로 둘째 글쇠가 오면 두 칸의
 * 것을 모두 버리고 다시 찍으라고 해요. {from: 찍던 칸, start: 찍기가 시작된 자리, at: 마지막 글쇠의 때, lost: 이미 버렸는지}
 */
let astray = null;
function goneAstray(ev) {
  if (['Shift', 'CapsLock'].includes(ev.key)) return Boolean(astray && astray.lost);
  const time = ev.timeStamp;
  const char = ev.ctrlKey || ev.altKey || ev.metaKey || ev.repeat ? '' : keyChar(ev);
  // [입고하기]는 칸 밖의 글자를 큰 칸으로 옮겨요
  const to = typingIn(ev.target) || !intakeHears() ? ev.target : document.getElementById('intake-text');
  if (!astray || to === astray.from || time - astray.at >= HAND_MS || !(char || (astray.lost && ['Enter', 'Tab'].includes(ev.key)))) {
    const start = char && typedAt && typedAt !== to && typedAt.isConnected ? typedAt.meter.open(time) : null;
    astray = start === null ? null : { from: typedAt, start, at: time, lost: false };
    return false;
  }
  astray.at = time;
  if (astray.lost) return true;
  astray.lost = true;
  const cut = (el, from) => {
    if (el.meter) el.meter.reset();
    el.setRangeText('', from, el.selectionStart);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  cut(astray.from, astray.start);
  if (typingIn(to)) cut(to, Math.max(0, to.selectionStart - 1));
  toast(TORN);
  buzz();
  return true;
}

/** 끝 글쇠를 안 보내는 찍개예요: 조용해지면 끝 글쇠가 온 것과 똑같이 해요. quiet: 다음 글쇠가 이미 와서 아는, 그동안 조용했던 시간이에요. */
function scanEnded(quiet = 0) {
  // 찍는 사이에 로그아웃했어요
  if (!frame) return;
  const left = !quiet && unheard() ? LOOK_MS : spotter.rest(quiet);
  if (left === null) return;
  if (left > 0) {
    waitEnd(scanEnded, left);
    return;
  }
  const pace = spotter.pace();
  const got = spotter.late(quiet);
  if (!got) return;
  if (got.keep) {
    toast(LOOK_CELL);
    buzz();
  } else {
    endedWith(got.text, armed - quiet, pace);
    scanned(got, composed);
  }
  tellNoEnter();
}

/** 스스로 듣는 번호 칸(meter는 intake-pick.js의 hearLate가 준비해요)에 찍었는데 끝 글쇠가 안 왔을 때예요. 찍자마자 다른 곳을 눌렀어도 찍던 칸의 것을 끝내요. */
function boxEnded(quiet = 0) {
  const { meter } = [document.activeElement, typedAt, document.getElementById('intake-text')].find(el => el && el.isConnected && el.meter && el.meter.late && el.meter.late()) || {};
  if (!meter) return;
  const got = meter.late();
  const left = !quiet && unheard() ? LOOK_MS : restFor(got.text, meter.pace(), got.again, got.joined) - Math.max(meter.quiet(), quiet);
  if (left > 0) {
    waitEnd(boxEnded, left);
    return;
  }
  meter.end();
  tellNoEnter();
}

/** 끝 글쇠를 켜면 더 빠르다고 이 PC에서 하루 한 번만 말해요. */
const NO_ENTER_KEY = 'gp.pc.noenter';
let toldDay = '';
function tellNoEnter() {
  const day = new Date().toDateString();
  try {
    toldDay = localStorage.getItem(NO_ENTER_KEY);
    localStorage.setItem(NO_ENTER_KEY, day);
  } catch {
    // 브라우저 기억이 막힌 PC예요: 이 화면을 여는 동안만 기억해요
  }
  if (toldDay !== day) toast(NO_ENTER);
  toldDay = day;
}

window.addEventListener('keyup', ev => {
  if (!spotter.up(ev)) return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
}, { capture: true });

// [입고하기]에 바로 붙인 글은 그 화면이 스스로 읽는데, 손님 글이면 그 전에 손님의 숫자를 빼요: 목록 · 이 PC의 기억 · 서버에 남으면 안 돼요
window.addEventListener('paste', ev => {
  if (!frame || !ev.clipboardData || !intakeHears()) return;
  const text = ev.clipboardData.getData('text/plain');
  // 비고 같은 다른 글 칸에 붙인 한 줄은 그 칸의 것이에요
  const at = ev.target;
  if (typingIn(at) && at.id !== 'intake-text' && !at.matches('.it-q') && !/[\t\r\n]/.test(text.trim())) return;
  const got = stockPart(text, intakeNames());
  if (!got) return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
  if (got.text) intakeHand(got.text);
  const say = stockPartText(got);
  if (say) toast(say);
}, { capture: true });

window.addEventListener('paste', ev => {
  if (!frame || !ev.clipboardData || intakeHears()) return;
  const text = ev.clipboardData.getData('text/plain');
  // 엑셀은 글과 그림을 같이 줘요: 글이 있으면 글이 먼저예요. 그림은 글 칸에 못 들어가서, 커서가 어디 있든 사진으로 봐요
  const photos = text.trim() ? [] : [...ev.clipboardData.files].filter(isPhotoFile);
  const typing = typingIn(ev.target);
  if (typing && !photos.length) return;
  const got = photos.length ? {} : readPaste(text) || (slipOpen() && isGuest(text) && { guest: true });
  if (!got) return;
  ev.preventDefault();
  if (!photos.length && !document.querySelector('dialog[open]') && costHand(text)) return;
  if (holdHere() || (typing && ev.target.value)) {
    tellStay(photos.length ? 'photo' : got.guest ? 'guest' : 'paste');
  } else if (photos.length) {
    intakeHand(photos, 'photo');
    go('#intake');
    toast(toIntakeText('photo'));
  } else {
    carry({ text, how: 'paste', ...got });
  }
});

function scanned({ text, cells, before = [] }, composing) {
  for (const b of before) scanned(b, composing);
  if (cells.length) {
    putBack(cells, composing);
    const { el } = cells.at(-1);
    toast(slipText(el) ? stayText('scan', cellPlace(el)) : noScanText(cellPlace(el)));
    buzz();
    return;
  }
  // 막 옮겨 온 [입고하기]예요: 옮기기 전에 시작된 찍기라 여기서 넘겨요
  if (intakeHears()) {
    intakeHand(text, 'scan');
    return;
  }
  const { number, code, say } = readScan(text);
  const ask = number || (frame.session.role !== 'staff' && code);
  if (holdHere()) tellStay('scan');
  else if (ask) carry({ text, how: 'scan', ask: [ask], all: [ask], left: 0, say });
  else {
    toast(say);
    buzz();
  }
}

/** 붙이거나 찍은 것을 알맞은 화면으로 가져가요. 직원은 늘 [입고하기], 개통실 · 관리자는 서버에 다 있는 번호면 [번호 찾기]예요. */
async function carry(item) {
  // 손님 글에서 일련번호를 못 찾았으면 물을 것이 없어요
  if (frame.session.role === 'staff' || !item.ask.length) {
    toIntake([item], false);
    return;
  }
  if (trip) {
    trip.items.push(item);
    return;
  }
  const mine = { items: [item] };
  trip = mine;
  const has = new Map();
  const waiting = new Set();
  const slow = setTimeout(() => { if (trip === mine) toast('번호를 찾고 있어요…'); }, SLOW_ASK_MS);
  try {
    for (;;) {
      const ask = [...new Set(mine.items.flatMap(x => x.ask))].filter(n => !has.has(n)).slice(0, ASK_MAX);
      if (ask.length) {
        const r = await api('POST', '/lookup', { numbers: ask }, { timeoutMs: ASK_MS });
        ask.forEach((n, i) => {
          const { units } = r.results[i];
          has.set(n, units.length > 0);
          if (units.some(isWaiting)) waiting.add(n);
        });
      } else if (spotter.busy()) {
        // 찍는 가운데 옮기면 남은 글자가 새 화면의 칸에 들어가요
        await new Promise(done => { setTimeout(done, REST_MS); });
      } else break;
      if (trip !== mine) return;
    }
  } catch (e) {
    if (trip !== mine) return;
    trip = null;
    toast(e.code === 'network' ? `서버에 닿지 않아요. 잠깐 뒤 다시 ${item.how === 'scan' ? '찍어' : '붙여'} 주세요` : e.message);
    if (item.how === 'scan') buzz();
    return;
  } finally {
    clearTimeout(slow);
  }
  trip = null;
  // 묻는 사이에 덜 읽힌 것으로 밝혀져서 뺐어요
  if (!mine.items.length) return;
  // 묻는 사이에 앞의 것이 [입고하기]로 데려왔어요. 이어 찍은 것도 그 화면이 들어요
  if (intakeHears()) {
    toIntake(mine.items, true);
    return;
  }
  // 그사이 다른 글 칸을 누른 사람의 화면은 안 바꿔요. [번호 찾기]의 번호 칸은 찍은 것이 들어갈 곳이에요
  const at = document.activeElement;
  if (holdHere() || (typingIn(at) && at.id !== 'lookup-text')) {
    tellStay(item.guest ? 'guest' : item.how);
    return;
  }
  // 번호인지 모르는 것을 찍었는데 서버에도 없어요
  const lost = x => x.say && !has.get(x.ask[0]);
  mine.items.filter(lost).forEach(x => { toast(x.say); buzz(); });
  const items = mine.items.filter(x => !lost(x));
  if (!items.length) return;
  const stay = frame.current.tab === 'lookup';
  // [번호 찾기]에 있는 사람은 찾으려는 것이라, 없는 번호도 거기서 '없어요'로 보여 줘요
  const missing = !stay && !items.every(x => x.ask.every(n => has.get(n)));
  // 매장이 먼저 올린 폰의 거래처 글이에요: 모델까지 그 폰에 넣는 곳은 [입고하기]예요(3-11). [확인]이 끝난 폰은 거기서 채울 수 없어요
  const waits = frame.current.tab === 'pending' && items.some(x => !x.guest && x.ask.some(n => waiting.has(n)) && isStock(x.text));
  if (missing || waits) {
    toIntake(items, missing, waits);
    return;
  }
  const all = [...new Set(items.flatMap(x => x.all))];
  if (!lookupHand(all, item.how)) move(lookupHash(all));
  const said = foundText(items[0].how, all.length, items.reduce((n, x) => n + x.left, 0), stay);
  if (said) toast(said);
}

function toIntake(items, missing, waits) {
  const safe = items.filter(x => !x.guest);
  const guest = items.find(x => x.guest);
  if (guest) toast(guestStayText(guest.text));
  if (!safe.length) return;
  const there = intakeHears();
  for (const x of safe) intakeHand(x.text, x.how);
  // 그 화면이면 스스로 말해요. 옮겨 가는 중이면 다시 그리지 않아요: 그사이 찍는 글자를 놓쳐요
  if (there || location.hash === '#intake') return;
  move('#intake');
  toast(toIntakeText(safe[0].how, missing, waits));
}

/** 찍거나 붙인 것을 가지고 옮겨요. 사람이 화면을 바꾼 것과 갈라서, 옮기는 사이 이어 찍은 것을 버리지 않아요. */
function move(hash) {
  heading = hash;
  go(hash);
}

window.addEventListener('hashchange', () => {
  if (location.hash !== heading) trip = null;
  heading = null;
});
window.addEventListener('hashchange', () => route());
// 적던 접수가 있을 때 새로 고침(F5) · 창 닫기를 하면 브라우저가 '나갈까요?'를 물어요(전체 점검 UX-12). 손님 값은 어디에도
// 적어 두지 않아요: 묻기만 해요. 로그아웃은 화면을 먼저 비우니 묻지 않아요. 화면이 맡긴 '저장 안 한 줄'(ctx.setLeave)이 있을
// 때도 물어요(설치 전 점검 PCADMIN-4). 여러 대를 한꺼번에 바꾸는 가운데면 중간에 끊겨서 그때도요. 안 넣은 폰의 목록도
// 창을 닫으면 없어져서 물어요(새로 고침이면 남지만, 브라우저는 둘을 안 가려 줘요).
window.addEventListener('beforeunload', e => {
  if (!frame || !(slipDirty() || manySending() || (frame.leave && frame.leave() > 0) || intakeLeft(frame.session))) return;
  e.preventDefault();
  // 예전 브라우저는 이 값이 있어야 물어요.
  e.returnValue = true;
});
// 서버가 '로그인이 끝났어요'(401)라고 답했어요: 화면을 비우고 로그인 화면에 까닭을 적어요(SLIP-6 · UX-2). 12시간이 다
// 됐을 때만 그렇게 말하고, 다른 까닭([해제] · 다른 곳에서 로그아웃 등)이면 끝났다고만 해요. 손님 값은 적지 않아요.
// 답을 못 받은 접수가 있었으면 [내 접수]부터 보라는 말을 붙여요(지우기 전에 읽어요, 3차 점검 A7-logout-4 · A9-seams-3).
// 접수를 보내는 중이었어도 그래요: 서버는 저장한 뒤 장부를 몇 초 기다렸다 답해서, 그 사이 다른 요청이 먼저 401을 받으면
// 들어간 접수의 번호를 버려요(다른 탭 로그아웃 길과 같게, 5차 점검 G2-1).
window.addEventListener('gp-logout', () => {
  if (frame) showLogin(outNoteWithUnsure(loggedOutNote(frame.endsAt, Date.now()), slipUnsure() || slipBusy()));
});
// 다른 탭에서 로그인 · 로그아웃했어요: 이 탭이 화면을 띄워 두고 있으면 앞 사람 화면을 비우고 세션을 다시 봐요.
// 로그인 화면이면 그대로 둬요(두 탭이 서로 로그아웃을 다시 부르며 돌지 않게).
// 이 탭에 답을 못 받은 접수가 있었으면 지우기 전에 읽어 로그인 화면 글에 [내 접수]부터 보라고 해요(탭마다 접수 칸이 따로라 다른
// 탭의 [로그아웃]은 이 탭의 접수를 묻지 못해요, 3차 점검 A7-logout-4 다시 검토). 이 탭이 접수를 보내는 중이었어도 그래요:
// 답을 기다리는 사이 서버에 들어갔을 수 있는데, 지우면 늦게 온 접수번호를 버려요(4차 점검 B3-logout-2).
window.addEventListener('storage', e => {
  if (e.key === AUTH_KEY && frame) {
    const unsure = slipUnsure() || slipBusy();
    away = true;
    wipeScreen();
    start(unsure);
  }
});

start();
