// 로그인 화면과 공용 폰의 이름·비밀번호 시트(askPerson). 실패하면 그 글을 보이고 비밀번호 칸을 비워요. 저절로 다시 보내지 않아요.
// 관리자 승인을 기다리는 동안은 이름·비밀번호 칸을 숨기고 어디서 승인하는지 보여요(화면 U4).
import { call } from './api.js';
import { $, fill, h, say, sheetStep, show } from './dom.js';

export const WAITING = '로그인하는 중이에요. 같은 매장 폰이 같이 로그인하면 차례로 해서 1분까지 걸릴 수 있어요.';
const WAIT_EVERY_MS = 30_000;

/** 실패 글: 잠겼으면 몇 분 뒤에 하라고 붙여요(올림). */
export function failText(e) {
  if (e.code === 'login_locked' && e.retry_after_s) return `${e.message} (${Math.ceil(e.retry_after_s / 60)}분 뒤에 다시 해 주세요)`;
  return e.message;
}

let app = null;
let waitTimer = null;

/** 기다리는 중이면 칸과 [로그인]을 숨기고 승인 안내를, 아니면 그 반대를 보여요. */
function setWaiting(on) {
  $('login-fields').hidden = on;
  $('login-approve').hidden = !on;
}

function stopWaiting() {
  if (waitTimer) clearInterval(waitTimer);
  waitTimer = null;
  setWaiting(false);
}

/** 기다림을 끝내는 답(대기표가 없음·기기 거절·대기표가 끝남). 연결 끊김·알아볼 수 없는 답·바쁨 같은 것은 글만 보이고 계속 물어요. */
const WAIT_ENDS = ['no_wait', 'device_rejected', 'unauthorized', 'forbidden'];
const WAIT_TEXT = '관리자 승인을 기다리고 있어요';
let asking = false;

/** 승인됐는지 한 번 물어요(앞의 물음이 아직이면 건너뛰어요). */
async function askOnce() {
  if (asking) return;
  asking = true;
  try {
    const r = await call('inv_login_wait');
    if (r.state === 'ok') {
      stopWaiting();
      say($('login-msg'), '');
      app.loggedIn();
    } else if (r.message) {
      say($('login-msg'), r.message, 'wait');
    }
  } catch (e) {
    if (WAIT_ENDS.includes(e.code)) stopWaiting();
    say($('login-msg'), failText(e));
  } finally {
    asking = false;
  }
}

/** 관리자 승인 기다리기: 30초마다 물어요. */
function startWaiting() {
  stopWaiting();
  setWaiting(true);
  waitTimer = setInterval(askOnce, WAIT_EVERY_MS);
}

/** 앱을 다시 켰을 때 승인을 기다리던 중이면(inv_status의 waiting): 비밀번호 없이 바로 한 번 묻고 30초마다 물어요. */
function resumeWaiting() {
  say($('login-msg'), WAIT_TEXT, 'wait');
  startWaiting();
  askOnce();
}

/** 로그인을 보내는 중(엔터·[로그인]이 두 번 보내지 않게). */
let busy = false;

async function submit() {
  const msg = $('login-msg');
  const btn = $('btn-login');
  if (busy || btn.disabled) return;
  const name = $('login-name').value.trim();
  const pin = $('login-pin').value.trim();
  if (!name || !pin) {
    say(msg, '이름과 비밀번호를 넣어 주세요');
    return;
  }
  stopWaiting();
  busy = true;
  btn.disabled = true;
  say(msg, WAITING, 'wait');
  try {
    const r = await call('inv_login', { name, pin, batchId: null });
    $('login-pin').value = '';
    if (r.state === 'pending') {
      say(msg, r.message, 'wait');
      startWaiting();
      return;
    }
    say(msg, '');
    app.loggedIn();
  } catch (e) {
    say(msg, failText(e));
    $('login-pin').value = '';
  } finally {
    busy = false;
    btn.disabled = false;
  }
}

/** 로그인 화면. `note`는 로그인이 저절로 끝난 까닭(main.js)이에요: 재고 쪽을 못 열었거나 승인을 기다리는 중이면 그 글이 먼저예요. */
export function showLogin(note = '') {
  show('inv-login');
  if (app && app.off) {
    say($('login-msg'), app.off);
    $('btn-login').disabled = true;
    return;
  }
  if (app && app.status && app.status.waiting && !waitTimer) resumeWaiting();
  else if (note && !waitTimer && !busy) say($('login-msg'), note);
}

/** 이름 칸의 엔터(자판의 [다음])는 비밀번호 칸으로 가요: 비밀번호 칸은 따로 <form>에 있어서(index.html) 자판이 스스로는 못 찾아요. */
function nameThenPin(name, pin) {
  $(name).addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    $(pin).focus();
  });
  // 비밀번호 칸의 엔터가 <form>을 보내지 않게 해요. 로그인은 그 칸의 keydown이 해요.
  $(pin).form.addEventListener('submit', (e) => e.preventDefault());
}

export function initLogin(a) {
  app = a;
  nameThenPin('login-name', 'login-pin');
  nameThenPin('person-name', 'person-pin');
  $('btn-login').addEventListener('click', submit);
  $('login-pin').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
  });
  $('btn-login-stage0').addEventListener('click', () => app.toStage0());
  // 기다림을 그만두고 다른 이름으로 로그인해요(칸이 다시 보여요).
  $('btn-login-other').addEventListener('click', () => {
    stopWaiting();
    say($('login-msg'), '');
    $('login-name').focus();
  });
}

/** 이 폰에서 로그인한 최근 이름 단추: 누르면 이름 칸만 채우고 비밀번호 칸으로 가요(비밀번호는 비워 둬요). */
function recentNames() {
  const box = $('person-recent');
  const names = (app && app.status && Array.isArray(app.status.recent_names) ? app.status.recent_names : [])
    .filter((n) => typeof n === 'string' && n);
  fill(box, names.map((n) => h('button', {
    class: 'chip',
    type: 'button',
    onclick: () => {
      $('person-name').value = n;
      $('person-pin').value = '';
      $('person-pin').focus();
    },
  }, n)));
  box.hidden = names.length === 0;
}

const PERSON_TEXT = '이 입고를 [등록]할 사람의 이름과 비밀번호를 넣어 주세요';
/** 떠 있는 이름 시트를 닫는 함수(없으면 null). */
let personPending = null;

/**
 * 공용 폰: 이 입고를 [등록]할 사람(또는 [찍어서 처리]의 일 하나를 할 사람)의 이름·비밀번호를 물어
 * 그 묶음(일) 하나의 열쇠를 받아요(inv_login의 batchId). 됐으면 그 사람의 me, [취소]면 null.
 */
export function askPerson(batchId, text = PERSON_TEXT) {
  // 단추를 두 번 눌러 앞 물음이 아직 떠 있으면 그것부터 [취소]해요: 두 물음이 [확인] 하나를 같이 들으면 로그인이 두 번 나가요(HANDAPP-8).
  if (personPending) personPending(null);
  const sheet = $('person-sheet');
  sheet.querySelector('.sheet-text').textContent = text;
  const msg = $('person-msg');
  const ok = $('btn-person-ok');
  const cancel = $('btn-person-cancel');
  const pinBox = $('person-pin');
  $('person-name').value = '';
  $('person-pin').value = '';
  recentNames();
  say(msg, '');
  sheet.hidden = false;
  // 앞에서 닫은 시트의 로그인이 아직 답을 기다려도 이 시트의 [확인]은 눌려요.
  ok.disabled = false;
  sheetStep();
  return new Promise((resolve) => {
    let open = true;
    const close = (v) => {
      open = false;
      personPending = null;
      sheet.hidden = true;
      ok.removeEventListener('click', go);
      cancel.removeEventListener('click', stop);
      pinBox.removeEventListener('keydown', enter);
      resolve(v);
    };
    async function go() {
      const name = $('person-name').value.trim();
      const pin = $('person-pin').value.trim();
      if (!name || !pin) {
        say(msg, '이름과 비밀번호를 넣어 주세요');
        return;
      }
      ok.disabled = true;
      say(msg, WAITING, 'wait');
      try {
        const r = await call('inv_login', { name, pin, batchId });
        // 기다리는 사이 닫았으면 늦은 답은 버려요: 그 뒤에 새로 연 시트를 닫거나 적던 것을 지우지 않아요.
        if (!open) return;
        $('person-pin').value = '';
        if (r.state === 'ok') close(r.me);
        else say(msg, r.message, 'wait');
      } catch (e) {
        if (!open) return;
        say(msg, failText(e));
        $('person-pin').value = '';
      } finally {
        if (open) ok.disabled = false;
      }
    }
    function stop() {
      close(null);
    }
    // 자판의 엔터도 [확인]이에요(로그인 화면과 같아요): 자판이 [확인]을 가리는 폰이 있어요(ANDREAL-2). 답을 기다리는 동안은 안 들어요.
    function enter(e) {
      if (e.key === 'Enter' && !ok.disabled) go();
    }
    ok.addEventListener('click', go);
    cancel.addEventListener('click', stop);
    pinBox.addEventListener('keydown', enter);
    personPending = close;
  });
}
