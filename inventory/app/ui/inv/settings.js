// 설정: 서버 주소(글 칸 또는 [QR 찍기]) · 로그인한 이름 · [로그아웃](안 보낸 입고·판매·이동이 있으면 빨간 단추 + 두 번 확인) · 판 번호 · 다시 보낸 영수증.
import { call, scanner } from './api.js';
import { $, confirmOnce, confirmTwice, say, show, when } from './dom.js';
import { slipBusy, slipLogoutAsk } from './slip.js';

// 접수를 보내는 중에 [로그아웃]을 누르면 띄우는 글(PC와 같은 글, 3차 점검 A8-slip-2 · A9-seams-2).
const LOGOUT_BUSY = '접수를 보내는 중이에요. 답을 받은 뒤 로그아웃해 주세요';
// 사진 한 장을 올리는 중이면 그것이 끝나야 답이 와요(보통 1초, 연결이 멎으면 길게는 2분). 글이 없으면 안 눌린 줄 알고 또 눌러요(HANDAPP-14 · LEFT-1).
const LOGOUT_WAIT = '로그아웃하는 중이에요…';

let app = null;

function render(status) {
  const s = status || {};
  $('set-address').textContent = s.base_url || '없어요';
  const me = s.me || {};
  $('set-name').textContent = me.person ? me.person.display || me.person.name : s.signed_in ? '공용 폰(사람 없음)' : '로그인 안 했어요';
  $('set-version').textContent = s.version || '';
  const r = s.resent || {};
  $('set-resent').textContent = `다시 보낸 영수증 ${r.count || 0}건${r.last ? ` · 마지막 ${when(r.last)}` : ''}`;
  $('btn-logout').hidden = !s.signed_in;
}

export function openSettings() {
  show('inv-settings');
  $('address-box').hidden = true;
  $('btn-logout-force').hidden = true;
  say($('address-msg'), '');
  say($('logout-msg'), $('btn-logout').disabled ? LOGOUT_WAIT : '', 'wait'); // 기다리는 중에 다시 열어도 그 글이 보여요
  render(app.status);
}

async function setAddress(input) {
  const msg = $('address-msg');
  if (!input.trim()) {
    say(msg, '주소를 넣어 주세요');
    return;
  }
  try {
    const url = await call('inv_set_address', { input: input.trim() });
    say(msg, `주소를 바꿨어요: ${url}`, '');
    $('address-box').hidden = true;
    await app.refresh();
    render(app.status);
  } catch (e) {
    say(msg, e.message);
  }
}

async function scanAddress() {
  const msg = $('address-msg');
  try {
    const r = await scanner('scan_photo');
    const qr = ((r && r.reads) || []).find((x) => x.format === 'QR_CODE');
    if (!qr) {
      say(msg, 'QR을 읽지 못했어요. 다시 찍어 주세요');
      return;
    }
    $('in-address').value = qr.raw;
    await setAddress(qr.raw);
  } catch (e) {
    say(msg, e.message);
  }
}

async function logout(confirms) {
  const msg = $('logout-msg');
  const btns = [$('btn-logout'), $('btn-logout-force')];
  for (const b of btns) b.disabled = true;
  say(msg, LOGOUT_WAIT, 'wait');
  try {
    await call('inv_logout', { confirms });
    say(msg, '');
    $('btn-logout-force').hidden = true;
    await app.loggedOut();
  } catch (e) {
    say(msg, e.message);
    const force = $('btn-logout-force');
    force.hidden = e.code !== 'unsent';
    // 버릴 것 수: 입고 + 판매·이동 + 읽지 못한 입고(두 번 확인하면 모두 지워요).
    const n = (Number(e.unsent) || 0) + (Number(e.actions) || 0) + (Number(e.unreadable) || 0);
    force.textContent = `안 보낸 입고·판매·이동 ${n}건을 버려요`;
  } finally {
    for (const b of btns) b.disabled = false;
  }
}

export function initSettings(a) {
  app = a;
  $('btn-address').addEventListener('click', () => {
    $('address-box').hidden = false;
    $('in-address').value = (app.status && app.status.base_url) || '';
    $('in-address').focus();
  });
  $('btn-address-save').addEventListener('click', () => setAddress($('in-address').value));
  $('btn-address-qr').addEventListener('click', scanAddress);
  // 적던 접수가 있으면 손으로 누른 [로그아웃]은 한 번 물어요(잘못 눌러 손님 값을 잃지 않게, PC와 같은 글 — 전체 점검 2차 MSEAMAPP-4).
  // 답을 못 받은 접수가 있으면 [내 접수]부터 보라고 묻고, 보내는 중이면 묻지도 로그아웃하지도 않고 알려요(답을 버리면 접수했는지
  // 모른 채 또 접수해요, PC와 같게 — 3차 점검 A8-slip-2 · A9-seams-2 · A10-docs-3).
  // 열쇠가 없어져 저절로 로그아웃될 때는 묻지 않고 지워요. [안 보낸 … 버려요]는 이미 두 번 물어요.
  $('btn-logout').addEventListener('click', async () => {
    if (slipBusy()) {
      say($('logout-msg'), LOGOUT_BUSY);
      return;
    }
    const q = slipLogoutAsk();
    if (q && !(await confirmOnce(q))) return;
    if (slipBusy()) return;
    await logout(0);
  });
  $('btn-logout-force').addEventListener('click', async () => {
    if (!(await confirmTwice('보내지 않은 입고·판매·이동을 모두 버리고 로그아웃해요'))) return;
    await logout(2);
  });
}
