// 로그인 화면과 공용 폰의 이름·비밀번호 시트(askPerson). 실패하면 그 글을 보이고 비밀번호 칸을 비워요. 저절로 다시 보내지 않아요.
import { call } from './api.js';
import { $, say, show } from './dom.js';

export const WAITING = '로그인하는 중이에요. 같은 매장 폰이 같이 로그인하면 차례로 해서 1분까지 걸릴 수 있어요.';
const WAIT_EVERY_MS = 30_000;

/** 실패 글: 잠겼으면 몇 분 뒤에 하라고 붙여요(올림). */
export function failText(e) {
  if (e.code === 'login_locked' && e.retry_after_s) return `${e.message} (${Math.ceil(e.retry_after_s / 60)}분 뒤에 다시 해 주세요)`;
  return e.message;
}

let app = null;
let waitTimer = null;

function stopWaiting() {
  if (waitTimer) clearInterval(waitTimer);
  waitTimer = null;
}

/** 관리자 승인 기다리기: 30초마다 물어요. */
function startWaiting() {
  stopWaiting();
  waitTimer = setInterval(async () => {
    try {
      const r = await call('inv_login_wait');
      if (r.state === 'ok') {
        stopWaiting();
        app.loggedIn();
      } else if (r.message) {
        say($('login-msg'), r.message, 'wait');
      }
    } catch (e) {
      stopWaiting();
      say($('login-msg'), failText(e));
    }
  }, WAIT_EVERY_MS);
}

async function submit() {
  const msg = $('login-msg');
  const btn = $('btn-login');
  const name = $('login-name').value.trim();
  const pin = $('login-pin').value.trim();
  if (!name || !pin) {
    say(msg, '이름과 비밀번호를 넣어 주세요');
    return;
  }
  stopWaiting();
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
    btn.disabled = false;
  }
}

export function showLogin() {
  show('inv-login');
}

export function initLogin(a) {
  app = a;
  $('btn-login').addEventListener('click', submit);
  $('login-pin').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
  });
  $('btn-login-stage0').addEventListener('click', () => app.toStage0());
}

/**
 * 공용 폰: 이 입고를 [등록]할 사람의 이름·비밀번호를 물어 그 묶음 하나의 열쇠를 받아요(inv_login의 batchId).
 * 됐으면 그 사람의 me, [취소]면 null.
 */
export function askPerson(batchId) {
  const sheet = $('person-sheet');
  const msg = $('person-msg');
  const ok = $('btn-person-ok');
  const cancel = $('btn-person-cancel');
  $('person-name').value = '';
  $('person-pin').value = '';
  say(msg, '');
  sheet.hidden = false;
  return new Promise((resolve) => {
    const close = (v) => {
      sheet.hidden = true;
      ok.removeEventListener('click', go);
      cancel.removeEventListener('click', stop);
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
        $('person-pin').value = '';
        if (r.state === 'ok') close(r.me);
        else say(msg, r.message, 'wait');
      } catch (e) {
        say(msg, failText(e));
        $('person-pin').value = '';
      } finally {
        ok.disabled = false;
      }
    }
    function stop() {
      close(null);
    }
    ok.addEventListener('click', go);
    cancel.addEventListener('click', stop);
  });
}
