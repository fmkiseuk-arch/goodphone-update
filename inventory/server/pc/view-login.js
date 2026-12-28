// 로그인 화면: [개통실]·[직원](이름 + 6자리 비밀번호) 또는 [관리자](관리자 비밀번호). 대기표를 받으면 3초마다 물어요.
// 직원은 판매 ① [상담]만 써요(약속 4-1).
// 로그인 요청은 모두 keepScreen이라 어떤 401도 이 화면을 지우지 않아요.
// 마지막으로 로그인한 역할을 이 브라우저에 기억해서 다음에 그 역할로 열어요(화면 U1). 기억을 못 읽으면 [개통실].
// 로그인에 성공한 이름도 역할마다(개통실 · 직원) 기억해서 다음에 채워 두고, 그 이름을 골라 둔 채 이름 칸에서 시작해요.
// 비밀번호는 기억하지 않아요.
import { api } from './api.js';
import { h, clear, PIN_AUTOCOMPLETE } from './dom.js';
import { lockedText, savedRole, loginRefusalText } from './logic.js';

const WAIT_MS = 3000;
/** [로그인]의 답을 기다리는 시간. 서버가 출퇴근을 기다리는 8초보다 넉넉해요(점검 PCADMIN-7). */
const LOGIN_WAIT_MS = 30_000;
const WAITING = '관리자 승인을 기다리고 있어요';
const ROLE_KEY = 'gp.pc.role';
/** 로그인에 성공한 이름: 이 글 + 역할(office · staff). 관리자는 이름이 없어요. */
const NAME_KEY = 'gp.pc.name.';
const NAME_MAX = 40;
/** 이름 칸에 비밀번호를 친 것 같을 때의 글: 기억한 이름이 돌아왔을 때와 이름 칸이 빈 때(3차 점검 A3-auth-3). */
const DIGITS_SAVED_NAME = '이름 칸에 숫자가 들어갔어요. 이름을 확인하고(같은 사람이면 Tab), 비밀번호는 아래 칸에 넣어 주세요';
const DIGITS_NO_NAME = '이름 칸에 숫자가 들어갔어요. 이름을 넣고, 비밀번호는 아래 칸에 넣어 주세요';

function readRole() {
  try {
    return localStorage.getItem(ROLE_KEY);
  } catch {
    return null;
  }
}

function saveRole(role) {
  try {
    localStorage.setItem(ROLE_KEY, role);
  } catch {
    // 브라우저 기억이 막혔으면 다음에도 [개통실]로 열려요.
  }
}

function readName(role) {
  try {
    return String(localStorage.getItem(NAME_KEY + role) || '').trim().slice(0, NAME_MAX);
  } catch {
    return '';
  }
}

function saveName(role, name) {
  try {
    localStorage.setItem(NAME_KEY + role, name);
  } catch {
    // 브라우저 기억이 막혔으면 다음에도 이름을 직접 적어요.
  }
}

/** 로그인 화면을 그려요. 세션이 열리면 onDone()을 불러요. */
export function renderLogin(root, onDone, note = '') {
  clear(root);
  document.title = '굳폰';
  let role = 'office';
  let busy = false;
  let waitGen = 0; // 바뀌면 지금 기다리기가 멈춰요.
  let waitTimer = null;
  let sentName = ''; // 마지막으로 보낸 이름(성공하면 이 이름을 기억해요).

  const message = h('p', { class: 'login-message' });
  const form = h('form', { class: 'login', autocomplete: 'off', on: { submit: ev => { ev.preventDefault(); submit(); } } });
  const officeBtn = h('button', { type: 'button', class: 'choice', on: { click: () => choose('office') } }, '개통실');
  const staffBtn = h('button', { type: 'button', class: 'choice', on: { click: () => choose('staff') } }, '직원');
  const adminBtn = h('button', { type: 'button', class: 'choice', on: { click: () => choose('admin') } }, '관리자');
  let nameInput = null;
  let pinInput = null;
  let loginBtn = null;

  root.append(
    h('section', { class: 'login-box' },
      h('h1', {}, '굳폰'),
      // 로그인 화면으로 온 까닭(로그아웃을 서버에 못 알렸어요 같은 것). 역할을 바꿔 골라도 남아요.
      note ? h('p', { class: 'error login-note', role: 'alert' }, note) : null,
      h('div', { class: 'choices' }, officeBtn, staffBtn, adminBtn),
      form,
      message),
  );

  // 이 화면이 아직 떠 있는지(다른 화면이 root를 지웠으면 기다리기를 멈춰요).
  const onScreen = () => form.isConnected;

  function stopWaiting() {
    waitGen += 1;
    if (waitTimer !== null) clearTimeout(waitTimer);
    waitTimer = null;
  }

  function show(text) {
    message.textContent = text;
  }

  function choose(next) {
    stopWaiting();
    role = next;
    officeBtn.classList.toggle('on', role === 'office');
    staffBtn.classList.toggle('on', role === 'staff');
    adminBtn.classList.toggle('on', role === 'admin');
    clear(form);
    show('');
    nameInput = null;
    if (role === 'office' || role === 'staff') {
      nameInput = h('input', { id: 'login-name', type: 'text', maxlength: NAME_MAX, autocomplete: 'off' });
      nameInput.value = readName(role);
      pinInput = h('input', {
        id: 'login-pin', type: 'password', inputmode: 'numeric', maxlength: 6, autocomplete: PIN_AUTOCOMPLETE,
      });
      form.append(
        h('label', { for: 'login-name' }, '이름'), nameInput,
        h('label', { for: 'login-pin' }, '비밀번호(6자리)'), pinInput,
      );
    } else {
      pinInput = h('input', { id: 'login-admin-pin', type: 'password', maxlength: 64, autocomplete: PIN_AUTOCOMPLETE });
      form.append(h('label', { for: 'login-admin-pin' }, '관리자 비밀번호'), pinInput);
    }
    loginBtn = h('button', { type: 'submit', class: 'primary' }, '로그인');
    form.append(loginBtn);
    // 이름 칸에서 시작해요. 기억한 이름이 채워져 있으면 그 이름을 골라 둬요: 같은 사람은 Tab으로 비밀번호 칸에 가고, 다른 사람은
    // 바로 자기 이름을 쳐서 바꿔요(같이 쓰는 PC에서 앞 사람 이름으로 비밀번호를 보내지 않게, 2차 점검 MFLOWADMIN-3 · MSEC-6).
    if (nameInput) {
      nameInput.focus();
      if (nameInput.value) nameInput.select();
    } else {
      pinInput.focus();
    }
  }

  function setBusy(on) {
    busy = on;
    if (loginBtn) loginBtn.disabled = on;
  }

  function fail(e) {
    stopWaiting();
    if (pinInput) {
      pinInput.value = '';
      pinInput.focus();
    }
    if (e && e.status === 429) {
      show(lockedText(e));
    } else {
      show(loginRefusalText(role, e));
    }
  }

  function answered(r, gen) {
    if (!onScreen() || gen !== waitGen) return;
    if (r.status === 'ok') {
      stopWaiting();
      saveRole(role);
      if (role !== 'admin' && sentName) saveName(role, sentName);
      onDone();
    } else if (r.status === 'pending') {
      show(WAITING);
      waitTimer = setTimeout(() => poll(r.wait_ticket, gen), WAIT_MS);
    } else {
      fail(null);
    }
  }

  async function poll(ticket, gen) {
    waitTimer = null;
    if (!onScreen() || gen !== waitGen) return;
    try {
      const r = await api('POST', '/login/wait', { wait_ticket: ticket }, { keepScreen: true });
      answered({ ...r, wait_ticket: ticket }, gen);
    } catch (e) {
      if (onScreen() && gen === waitGen) fail(e);
    }
  }

  // 개통실 · 직원은 보내기 전에 칸을 봐요(3차 점검 A3-auth-3 · A7-logout-2). 이름 칸에서 시작하니 전처럼 바로 친 6자리
  // 비밀번호가 글자가 보이는 이름 칸에 들어갈 수 있어요. 숫자뿐인 이름이나 숫자 6개 이상이 이어진 이름(이름 뒤에 친
  // 비밀번호, 명단에 없어요)은 보내지 않고 기억한 이름으로 되돌려요(서버도 받지 않아요). 커서는 그 이름을 골라 둔 이름
  // 칸이에요: 비밀번호 칸으로 보내면 같이 쓰는 PC의 다음 사람이 안내대로 자기 비밀번호를 앞사람 이름으로 보내 앞사람의
  // 틀림이 쌓여요(2차 점검 MFLOWADMIN-3 · MSEC-6과 같은 까닭). 빈 칸도 보내지 않고 무엇을 넣을지 말해요.
  function fieldsReady() {
    const name = nameInput.value.trim();
    const compact = name.replace(/\s/g, '');
    if (/^\d+$/.test(compact) || /\d{6}/.test(compact)) {
      nameInput.value = readName(role);
      pinInput.value = '';
      nameInput.focus();
      if (nameInput.value) nameInput.select();
      show(nameInput.value ? DIGITS_SAVED_NAME : DIGITS_NO_NAME);
      return false;
    }
    if (!name) {
      nameInput.focus();
      show('이름을 넣어 주세요');
      return false;
    }
    if (!pinInput.value.trim()) {
      pinInput.focus();
      show('비밀번호 6자리를 넣어 주세요');
      return false;
    }
    return true;
  }

  async function submit() {
    if (busy) return;
    if (role !== 'admin' && !fieldsReady()) return;
    stopWaiting();
    const gen = waitGen;
    sentName = role === 'admin' ? '' : nameInput.value.trim();
    const body = role === 'admin'
      ? { as: 'admin', pin: pinInput.value }
      : { as: role, name: sentName, pin: pinInput.value };
    // 답을 기다리는 동안 하는 일을 말해요(출퇴근 명단을 보느라 몇 초 걸려요). 줄이 멈췄으면 그만두고 까닭을 말해요(점검 PCADMIN-7).
    show('로그인하는 중이에요…');
    setBusy(true);
    try {
      const r = await api('POST', '/login', body, { keepScreen: true, timeoutMs: LOGIN_WAIT_MS });
      answered(r, gen);
    } catch (e) {
      if (onScreen() && gen === waitGen) fail(e);
    } finally {
      setBusy(false);
    }
  }

  choose(savedRole(readRole()));
}
