// 카톡 등의 [공유]로 온 글(PA-5): 안드로이드(TextShareActivity)가 맡아 둔 글을 앱이 앞에 올 때 가져와 [붙여넣기] 창으로 열어요.
// 바로 못 열면(로그인 전 · 다른 창이 떠 있음 · 찍거나 등록하는 중) 들고 있다가 열 수 있을 때 열어요. 글은 메모리에만 있고, 넣는 것은 [넣기]를 누를 때뿐이에요.
import { scanner } from './api.js';
import { $, say, showing } from './dom.js';
import { intakeBusy, pasteShared } from './intake.js';
import { showLogin } from './login.js';

const WAITING = '받은 글이 있어요. 로그인하면 붙여넣기 창이 열려요';
const DROPPED = '받은 글은 30분이 지나서 지웠어요. 다시 [공유]해 주세요';
/** 못 열었으면 이만큼 뒤에 다시 봐요. */
const AGAIN_MS = 500;
/** 로그인을 기다리는 글은 이만큼만 들고 있어요: 나중에 로그인한 다른 사람에게 열리지 않게요(접수 칸을 지우는 30분과 같아요). */
const KEEP_MS = 30 * 60_000;

let app = null;
/**
 * 아직 못 연 글 { text, at(받은 때), told(로그인 화면으로 알렸어요) }. 오래돼서 지운 글이면 text가 ''예요(로그인할 때까지 그 알림을 둬요). 없으면 null.
 */
let held = null;
let timer = 0;
/** 창으로 연 글: 그 뒤의 일까지 끝나면 ''예요. */
let opening = '';
/** 기다렸다 여는 것이면 한 번 더 보고 열어요: 화면이 바뀌며 걷는 기록(popstate → 첫 화면)이 막 뜬 창을 닫지 않게요. */
let calm = 0;

/** 지금 창을 띄워도 되나요. 로그인 전이면 로그인 화면이 글이 있다고 말해요: 받은 때 한 번만 열어서, [그냥 찍기(0단계 시험)]로 나가면 그대로 써요. */
function ready() {
  const here = showing();
  if (app.signedIn() && here !== 'inv-login') return !intakeBusy();
  if (here === 'result') return false; // 0단계 결과는 나가면 다시 못 봐요. 보고 나가면 로그인 화면을 열어요
  if (here !== 'inv-login' && held.text && !held.told) showLogin();
  held.told = true;
  const text = held.text ? WAITING : DROPPED;
  if ($('login-shared').textContent !== text) say($('login-shared'), text, ''); // 볼 때마다 새로 쓰면 읽어 주는 기능이 되풀이해요
  return false;
}

/** 앞에서 못 연 글이 있으면 이어서 들고 있어요. */
const hold = (first, next) => { held = { text: [first, next].filter(Boolean).join('\n'), at: Date.now(), told: false }; };

/** 로그인이 끝나서 떠 있던 창을 닫기 전에 불러요: 받은 글이면 버리지 않고, 다시 로그인하면 열어요. */
export function keepShared() {
  if (opening) hold(opening, held && held.text);
}

async function open() {
  const { text } = held;
  held = null;
  say($('login-shared'), '');
  if (!text) return;
  opening = text;
  try {
    if ((await pasteShared(text)) === false) {
      hold(text, held && held.text);
      calm = 1;
    }
  } catch (e) {
    await app.homeSay(`받은 글을 넣지 못했어요. 다시 [공유]해 주세요 · ${e.message}`);
  } finally {
    opening = '';
    look();
  }
}

/** 들고 있는 글을 열 수 있으면 열고, 아니면 조금 뒤에 다시 봐요. */
function look() {
  clearTimeout(timer);
  if (!held || opening) return;
  if (!app.signedIn() && Date.now() - held.at > KEEP_MS) held.text = '';
  if (!ready()) calm = 1;
  else if (calm) calm -= 1;
  else {
    open();
    return;
  }
  timer = setTimeout(look, AGAIN_MS);
}

/** 앱이 앞에 있을 때 공유로 온 글이 있는지 물어요. 앞의 글을 아직 못 열었으면 이어 붙여요. */
async function take() {
  if (document.visibilityState !== 'visible' || app.off) return;
  const { text } = await scanner('take_shared_text').catch(() => ({ text: '' }));
  if (!text.trim()) return;
  hold(held && held.text, text);
  look();
}

/** 앱을 켜는 일(되살리기 · 첫 화면)이 끝난 다음에 불러요: 그 전에 창을 띄우면 첫 화면으로 가며 닫혀요. */
export function initShareIn(a) {
  app = a;
  document.addEventListener('visibilitychange', take);
  window.addEventListener('focus', take); // 화면을 나눠 쓰면 앱이 가려진 적이 없어서 이것만 와요
  take();
}
