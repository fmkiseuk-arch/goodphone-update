// [붙여넣기] 창(설계 5장): 누른 그때 클립보드를 한 번 읽어 무엇을 넣을지 보여 주고, [넣기]를 눌러야 넣어요. 읽을 글이 없으면 붙이는 칸이 떠요.
// 입고 · 재고조사 · 찍어서 처리가 같이 써요: 글을 어떻게 읽는지는 부른 쪽의 look이 정해요.
// 붙인 글은 이 창이 떠 있는 동안 창에만 있어요. 닫으면 지우고, 저장소 · 기록 · 오류 글에 남기지 않아요(손님 글을 잘못 붙일 수 있어요).
import { scanner } from './api.js';
import { $, copyText, fill, h, sheetStep, showing } from './dom.js';
import { copiedText, pastedPiece } from './paste-rules.js';

const NONE = '복사한 글이 없어요. 카톡이나 시트에서 먼저 복사한 다음 [다시 붙여넣기]를 누르거나, 아래 칸에 붙여 주세요';
const FAILED = '복사한 글을 못 읽었어요. 아래 칸을 길게 눌러 붙여 주세요';
/** 칸의 글이 이만큼 그대로면 다시 읽어요(글자마다 읽지 않게요). */
const REDO_MS = 200;

/** 떠 있는 창: { look, done, shown(지금 보이는 셈), why(클립보드를 못 읽은 까닭), timer, pasted(칸에 붙인 글: 나머지는 손으로 친 글이에요) }. 없으면 null. */
let now = null;
/** 클립보드를 읽는 중: 두 번 눌러도 한 번만 읽어요. */
let reading = false;

/** 복사해 둔 글을 한 번 읽어요: { text, why }. */
async function readClip() {
  reading = true;
  try {
    const { text } = await scanner('read_clipboard');
    return text.trim() ? { text, why: '' } : { text: '', why: NONE };
  } catch {
    return { text: '', why: FAILED };
  } finally {
    reading = false;
  }
}

/** 창이 떠 있거나(이름 · 물음 창도) 클립보드를 읽는 중이에요. */
export const pasteBusy = () => reading || !!document.querySelector('.sheet:not([hidden])');

const lines = (el, list, cls) => fill(el, list.map((t) => h('p', { class: cls }, t)));

/** 칸의 글을 읽어 창을 그려요. */
function draw() {
  clearTimeout(now.timer);
  const text = $('in-paste').value;
  const got = text.trim() ? now.look(text, now.pasted) : null;
  now.shown = got;
  $('paste-infos').style.paddingBottom = '';
  $('paste-title').textContent = got ? got.title : '복사한 글을 붙여 주세요';
  lines($('paste-warns'), got ? got.warns : now.why ? [now.why] : [], 'notice');
  lines($('paste-infos'), got ? got.infos : [], 'small');
  $('btn-paste-ok').hidden = !(got && got.canPut);
  $('btn-paste-ok').disabled = false;
  $('btn-paste-again').hidden = !$('btn-paste-ok').hidden;
  const bad = got ? got.bad : [];
  fill($('paste-bad'), bad.length ? h('p', { class: 'error small' }, `못 읽은 줄 ${bad.length}개`) : null,
    bad.map((b) => h('p', { class: 'small' }, `${b.text} · ${b.why}`)));
  const rows = got ? got.rows : [];
  fill($('paste-rows'), rows.map((r) => h('li', {}, h('b', {}, r.number), ` ${r.text}`, r.warn ? h('p', { class: 'notice' }, r.warn) : null)));
  const doubts = rows.filter((r) => r.warn).length;
  $('btn-paste-check').hidden = !doubts;
  $('btn-paste-check').textContent = `확인할 줄 ${doubts}개 보기`;
  drawSerials(got ? got.serials : []);
}

/** 맨 아래: 글의 일련번호만 한 줄에 하나씩. 이미 목록에 있는 폰도 같이예요. */
function drawSerials(serials) {
  $('paste-serials').hidden = $('btn-paste-copy').hidden = !serials.length;
  const text = serials.join('\n');
  if ($('paste-numbers').textContent === text) return;
  $('paste-numbers').textContent = text;
  $('paste-serials-title').textContent = `일련번호만 모음 ${serials.length}개`;
  $('btn-paste-copy').textContent = `일련번호 ${serials.length}개 복사`;
  $('paste-copied').textContent = '';
}

async function copySerials() {
  const { serials } = now.shown;
  let told = copiedText(serials);
  try { await copyText(serials.join('\n')); } catch { told = '복사가 안 됐어요. 위의 번호를 길게 눌러 복사해 주세요'; }
  if (now) $('paste-copied').textContent = told;
}

/** 붙이는 칸을 보여요. 글이 있으면 골라 둬서, 새로 붙이면 앞의 글과 바뀌어요. */
function showBox(on) {
  $('paste-box').hidden = !on;
  $('btn-paste-edit').hidden = on;
  if (on) {
    $('in-paste').focus();
    $('in-paste').select();
  }
}

function put({ text, why }) {
  $('in-paste').value = text;
  now.pasted = $('in-paste').value;
  now.why = why;
  draw();
  showBox(!(now.shown && now.shown.found));
}

function close(v) {
  if (!now) return;
  const { done, timer } = now;
  clearTimeout(timer);
  now = null;
  $('paste-sheet').hidden = true;
  $('in-paste').value = '';
  for (const id of ['paste-title', 'paste-warns', 'paste-infos', 'paste-bad', 'paste-rows']) fill($(id));
  drawSerials([]);
  done(v);
}

/** 창이 떠 있으면 다시 읽어요(그 사이에 거래처 목록이 왔을 때). 사람이 누른 것이 아니라서, 알림이 줄어도 단추는 그 자리에 둬요: 누르려던 [넣기]가 달아나요. */
export function redrawPaste() {
  if (!now) return;
  const row = $('btn-paste-ok').parentElement;
  const was = row.offsetTop;
  draw();
  $('paste-infos').style.paddingBottom = `${Math.max(0, was - row.offsetTop)}px`;
}

/**
 * [붙여넣기] 창. `look(글, 붙인 글)`은 보여 줄 것이에요: { title, warns, infos, bad: [{text, why}], rows: [{number, text, warn}], serials(글의 일련번호 모두), found(번호를 읽었나요), canPut }.
 * [넣기]를 누르면 그때 보이던 look의 답을, 닫으면 null을 돌려줘요. `given`(다른 앱이 [공유]로 준 글)이 있으면 클립보드를 읽지 않아요.
 */
export async function pasteSheet(look, given = null) {
  if (reading) return null;
  const at = showing();
  const got = given == null ? await readClip() : { text: given, why: '' };
  if (showing() !== at) return null; // 읽는 사이에 다른 화면으로 갔어요
  if (now) close(null);
  if (given != null && document.activeElement) document.activeElement.blur(); // 저절로 뜬 창이라, 뒤의 칸에 이어 쳐지지 않게요
  return new Promise((done) => {
    now = { look, done, shown: null, why: '', timer: 0, pasted: '' };
    $('paste-sheet').hidden = false;
    sheetStep();
    put(got);
    $('paste-list').scrollTop = 0;
  });
}

export function initPaste() {
  $('btn-paste-ok').addEventListener('click', () => close(now && now.shown));
  $('btn-paste-cancel').addEventListener('click', () => close(null));
  $('btn-paste-edit').addEventListener('click', () => showBox(true));
  $('btn-paste-copy').addEventListener('click', copySerials);
  $('btn-paste-check').addEventListener('click', () => $('paste-rows').querySelector('.notice').parentElement.scrollIntoView({ block: 'nearest' }));
  $('btn-paste-again').addEventListener('click', async () => {
    if (reading) return;
    const mine = now;
    const got = await readClip();
    if (now && now === mine) put(got);
  });
  // 붙인 글과 손으로 친 글을 갈라요(친 번호는 한 번 더 치고 라벨 사진이 있어야 해요).
  let was = { text: '', from: 0, to: 0 };
  $('in-paste').addEventListener('beforeinput', ({ target: t }) => {
    was = { text: t.value, from: t.selectionStart, to: t.selectionEnd };
  });
  $('in-paste').addEventListener('input', ({ target: t, inputType }) => {
    if (!now) return;
    const got = pastedPiece(was, t.value, inputType);
    if (got) now.pasted += `\n${got}`;
    $('btn-paste-ok').disabled = true; // 다시 읽기 전의 셈을 넣지 않게요
    clearTimeout(now.timer);
    now.timer = setTimeout(draw, REDO_MS);
  });
}
