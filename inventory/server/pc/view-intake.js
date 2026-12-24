// [입고하기](설계 2026-12-23 4-1): 붙이거나 찍으면 바로 목록이 되고, 눈으로 본 뒤 [입고 완료] 한 번이에요.
// 목록은 이 모듈의 S에 있어서 다른 화면에 다녀와도 남아요. 셈은 intake-list.js가 하고, 여기는 글쇠 · 붙이기 · 서버 · 그리기만 해요.
// 서버와 사람이 준 글은 모두 h(=textContent)와 value로만 넣어요.
import { api } from './api.js';
import { buzz, buzzOn, buzzSet, h, clear, toast } from './dom.js';
import { receiveMethodText, shouldLogout } from './logic.js';
import { REASONS } from './intake-extra.js';
import { readStock, scan } from './paste-read.js';
import { readPhotos } from './barcode.js';
import * as L from './intake-list.js';
import { button, cutScan, findModels, letter, onEnter, onLetters, pickBox } from './intake-pick.js';
import { GLUED, TORN, gluedScan, restFor } from './paste-everywhere.js';
import { copyOut, zeroNote } from './view-batch.js';

const LISTS_MS = 15_000;
/** 새로 넣기 시작할 때, 받은 지 이만큼 지난 목록은 다시 받아요. */
const LISTS_OLD_MS = 60_000;
const READ_MS = 20_000;
/** 답을 이만큼 기다려도 안 오면 그만 기다리고 [다시 보내기]를 보여요(같은 batch_id라 두 번 들어가지 않아요). */
const SEND_MS = 30_000;
const PHOTO_MS = 30_000;
/** 한 번에 읽고 묻는 사진 수, 사진 한 장의 바코드 수와 바코드 하나의 길이(3-6). */
const PHOTO_MAX = 20;
const CODE_MAX = 200;
const FLASH_MS = 1_500;
/** 넣을지 묻는 말이 떠 있을 때, 앞서 누르고 이만큼도 안 쉬고 또 누른 Ctrl+Enter는 답이 아니에요: 볼 틈 없이 들어가지 않게요. */
const ASK_MS = 700;
/** 다른 묶음도 똑같이 안 될 까닭: 뒤의 묶음은 보내지 않아요. */
const STOP = new Set(['not_working', 'place_unmapped']);
/** 서버가 안 받은 칸(오류의 field) → [이름, 위 줄의 자리]. CELLS는 폰마다의 칸이에요. */
const FIELDS = {
  supplier_id: ['거래처', 'supplier'], supplier_name: ['거래처', 'supplier'], place_id: ['매장', 'place'], place_reason: ['매장이 다른 사유', 'reason'],
  receive_method: ['받은 방법', 'method'], tracking_no: ['운송장 번호', 'tracking'], note: ['비고', 'note'],
};
const CELLS = { number: '번호', name: '글', model_id: '모델', new_model: '새 모델', carrier: '통신사', note: '비고', cost: '입고가', raw: '찍은 글', gtin: '상품 바코드', code: '모델 코드' };
/** 이 탭의 목록(사람 하나 것만, 손님 값은 없어요), 지워진 목록의 임자가 돌아왔을 때 할 말, 이 PC의 이 사람이 지난번에 쓴 거래처 · 통신사 · 받은 방법. */
const LIST_KEY = 'gp.pc.intake';
const GONE_KEY = 'gp.pc.intake_gone.';
const LAST_KEY = 'gp.pc.intake_last.';
/** 아직 안 고른 칸의 줄. 이름은 칸 위에 있어요(길게 적으면 좁은 폭에서 잘려요). */
const PICK = ['', '골라 주세요', true];
/** 목록에 섞여 있을 때만 줄마다 따로 고르는 칸들. */
const OWN = { supplier: '거래처', place: '매장' };
/** [골라 주세요]에 한 번에 펴 두는 가짓수. 더 펴면 목록이 화면 밖으로 밀려요. */
const GROUPS_MAX = 3;
/** 아래 띠(.it-bar)의 위 여백. */
const BAR_GAP = 10;
/** 줄에 바로 보이는 다른 폰클 이름의 수. 나머지는 모델을 누르면 다 있어요. */
const OTHERS_MAX = 2;
/** 기억해 둔 것의 종류 → 부르는 말. */
const KNOWN = { text: '글', gtin: '바코드' };
/** 뺀 번호를 결과에 바로 적는 수. 나머지는 [모두 보기]로 봐요. */
const GONE_MAX = 5;
/** 찍은 글이 이 줄보다 길면 줄마다 다시 읽어 보지 않아요(큰 칸에 적던 글에 이어 찍은 것이에요). */
const LOST_MAX = 30;
const NO_LISTS = '목록을 못 받았어요';
const BAD_TEXT = {
  length: '자릿수가 달라요', glued: '둘이 붙어서 못 읽었어요', none: '번호가 없어요', out: '이미 나간 폰이에요', rrn: '주민번호처럼 보여서 뺐어요. 폰 번호면 뒤의 일곱 자리만 다시 붙여 주세요', full: `한 번에 ${L.LIST_MAX}대까지예요`,
  ship: '못 읽었어요. 운송장 칸에 직접 적어 주세요', cell: '엑셀이 번호를 줄여 놨어요. 칸을 숫자 서식으로 바꿔 다시 복사해 주세요',
};
/** 붙인 글 그대로가 아니라서 칸에 다시 넣어도 고칠 것이 없는 까닭. */
const NO_FIX = ['rrn', 'ship', 'cell'];
const NO_CODE = '바코드를 못 읽었어요. 상자 앞에서 더 가까이, 흔들리지 않게 찍어 주세요';
const NO_NUMBER = '바코드는 읽었는데 폰 번호가 없어요. 일련번호(S/N) 바코드가 보이게 찍어 주세요';
const NO_ENV = { suppliers: [], carriers: [], receive_methods: [], places: [], work: null, default_place_id: null, names: [] };

/** 사진 읽기. 시험이 가짜로 갈아 끼워요. */
export const reader = { read: readPhotos };

/** 읽을 사진들. jobs: 남은 일({files} 아직 안 읽음 · {photos} 읽었는데 서버가 못 본 바코드). undo: 되돌릴 것들. ids: 넣은 번호들. blank: 폰 번호가 안 나온 사진들 [까닭, 이름]. stop: 읽던 사진을 바로 멈춰요. 나머지는 끝에 알릴 셈이에요. */
const freshShots = () => ({ on: false, stop: new AbortController(), jobs: [], undo: [], ids: [], blank: [], total: 0, done: 0, added: 0, same: 0, over: 0, none: 0, failed: 0, other: 0, boxes: 0, kept: 0, why: '' });

/**
 * 화면이 바뀌어도 남는 상태. waiting: 거래처 · 통신사 목록을 받기 전에 붙이거나 찍은 것 [글, how, 저장소에 적어 둘 것](받은 뒤 차례대로 읽어요).
 * asked: 목록을 몇 번째 받는지. told: 목록을 적어 둘 수 없다고 말했는지. more: [더 적기]를
 * 손으로 열거나 닫았는지(null이면 적힌 것이 있을 때만 열어요). other: 직원이 [매장이 달라요]를 눌렀는지. results: 마지막에 넣은 결과들.
 * last: 이 PC의 이 사람이 지난번에 쓴 거래처 · 통신사 · 받은 방법. listsAt: 목록을 마지막으로 물은 때. shots: 읽는 사진들, kept: 서버가 아직 못 본 사진의 바코드.
 * saved: 저장소에 적어 둔 글(같은 글을 또 적지 않아요). undos: 되돌릴 수 있는 일들 {what, back}(뒤의 것부터 하나씩 되돌려요).
 * wish: 번호를 보는 중에 누른 [입고 완료] {made: 그때의 목록, seen: 그때 보이던 알림}(다 보면 이어서 넣어요).
 * named: 손으로 적고 아직 [입고 완료]를 안 누른 거래처 이름(비슷한 거래처가 있으면 새로 만들기 전에 한 번 물어요).
 * turn: 글을 붙여서 다음 번호가 들어갈 거래처 · 매장이 바뀌었으면 {home: 앞의 것, from: 그때의 번호표, said: 그 뒤에 찍은 번호에서 말했는지}.
 * readTo: 이 번호표(list.seq)보다 뒤에 온 줄이 있으면 결과를 접어요. left: [빼고 넣기]로 빼서, 넣은 결과에 적을 번호들 {number, why}.
 * filling: 확인 대기에 있는 폰에 넣는 중인 줄들의 번호(아니면 null).
 */
const blank = () => ({
  who: null, list: L.newList(), lists: null, listsErr: '', listsAt: 0, loading: false, asked: 0, waiting: [], draining: false, looking: false, told: false,
  more: null, other: false, say: { text: '', acts: [] }, sending: false, results: [], last: null,
  shots: freshShots(), kept: [], saved: null, undos: [], wish: null, named: null, turn: null, readTo: 0, left: [], filling: null,
});
let S = blank();
/** 지울 때마다 커져서, 늦게 온 답이 다음 사람 화면에 들어가지 않아요. */
let gen = 0;
/** 지금 그린 화면의 조각들. */
let cur = null;
/** 붙이기 · 글쇠를 듣는 문서(한 번만 달아요). */
let wired = null;
/** 큰 칸의 글쇠 사이. */
const keys = L.keyMeter();
/** 다른 화면이 넘긴 글 · 그림(intakeHand). 이 화면을 열면 읽어요. */
let handed = [];

const whoOf = session => `${session.role}:${session.name ?? ''}`;
const env = () => ({ ...NO_ENV, role: cur ? cur.ctx.session.role : null, ...S.lists, last: S.last, other: S.other });
const onScreen = () => Boolean(cur && cur.root.isConnected);
const office = () => cur.ctx.session.role !== 'staff';
const rowOf = id => S.list.rows.find(r => r.id === id) || null;
/** 보낸 것의 답을 기다리는 줄인지: 그동안은 못 바꿔요. */
const locks = row => Boolean(row.send) || (S.filling !== null && S.filling.has(row.id));

// ───────── 남겨 두기 ─────────

const tab = () => sessionStorage;
const pc = () => localStorage;
/** 브라우저 기억이 막혔거나 꽉 찬 PC에서 대신 쓰는 자리. 새로 고치면 없어져요. */
const held = new Map();
/** 이보다 긴 글(백 대쯤)은 저장소에 적는 데 몇 ms씩 걸려요. */
const LONG_SAVE = 100_000;
let late = null;
function recall(area, key) {
  if (held.has(key)) return held.get(key);
  try {
    return area().getItem(key);
  } catch {
    return null;
  }
}
/** 브라우저에 적었으면 참이에요. */
function keep(area, key, value) {
  held.delete(key);
  const put = () => (value === null ? area().removeItem(key) : area().setItem(key, value));
  try {
    try {
      put();
    } catch {
      // 꽉 차서 못 적었으면 앞서 적은 옛 목록부터 지워요: 자리가 나면 적고, 안 나도 옛 목록이 남지 않게요
      area().removeItem(key);
      put();
    }
    return true;
  } catch {
    if (value !== null) held.set(key, value);
    return false;
  }
}

function save() {
  if (!S.who) return;
  const text = L.pack(S.list, S.who, S.waiting);
  if (text === S.saved) return;
  S.saved = text;
  clearTimeout(late);
  late = null;
  if (text.length < LONG_SAVE) { write(text); return; }
  // 긴 목록은 적는 데만 화면이 멈칫해요: 줄을 먼저 보여 주고 적어요. 그동안은 held에 있어요
  held.set(LIST_KEY, text);
  late = setTimeout(saveNow, 0);
}
/** 미뤄 둔 목록을 적어요. 새로 고치거나 창을 닫기 바로 앞에도 불러요. */
function saveNow() {
  clearTimeout(late);
  const text = late === null ? undefined : held.get(LIST_KEY);
  late = null;
  if (text !== undefined) write(text);
}
function write(text) {
  if (keep(tab, LIST_KEY, text) || S.told || !(S.list.rows.length || S.waiting.length)) return;
  S.told = true;
  toast('이 브라우저에는 목록을 적어 둘 수 없어요. 새로 고치거나 창을 닫으면 없어지니 먼저 넣어 주세요');
}

function fresh() {
  gen += 1;
  dropShots();
  S = blank();
  cur = null;
}

/** 이 사람으로 새로 시작해요. 새로 고치기 전의 목록이 있으면 이어 가요. */
function begin(who) {
  fresh();
  S.who = who;
  const text = recall(tab, LIST_KEY);
  S.list = L.unpack(text, who) || S.list;
  S.waiting = L.waitsOf(text, who);
  const { n } = L.leftOf(L.newList(), S.waiting);
  S.say.text = recall(tab, GONE_KEY + who) || (n ? `앞에 붙이거나 찍은 ${n}대는 목록을 받은 뒤에 읽을게요` : '');
  keep(tab, GONE_KEY + who, null);
  try {
    S.last = JSON.parse(recall(pc, LAST_KEY + who));
  } catch {
    S.last = null;
  }
}

/** 앞 사람의 목록을 이 화면의 기억에서 지워요(화면 틀이 화면을 비울 때). 저장소의 것은 intakeForget이 지워요. */
export function intakeClear() {
  fresh();
  handed = [];
}

/**
 * 저장소의 목록을 지우고, 그래서 할 말을 돌려줘요(지운 폰이 없으면 ''). session은 지금 로그인한 사람이에요: 그 사람의 것은 남겨요(로그인이 저절로
 * 끝나 같은 사람이 다시 들어올 때). asked: 지워도 되는지 물어봤어요. 안 물어봤으면 임자가 돌아와 이 화면을 열 때도 한 번 말해요.
 */
export function intakeForget(session = null, asked = false) {
  const text = recall(tab, LIST_KEY);
  if (session && L.unpack(text, whoOf(session))) return '';
  keep(tab, LIST_KEY, null);
  const left = L.keptOf(text);
  if (asked || !left || !left.n) return '';
  const said = `[입고하기]에 안 넣은 폰 ${left.n}대가 지워졌어요`;
  const more = left.sent ? `. 그 가운데 ${left.sent}대는 답을 못 받은 것이라, 벌써 들어갔으면 다시 붙일 때 알려 줘요` : '';
  keep(tab, GONE_KEY + left.who, `${said}. 다시 붙여 주세요${more}`);
  return session ? `앞에 쓰던 사람이 ${said}` : `${said}. 다시 붙여 주세요${more}.`;
}

export const intakeBusy = () => S.sending || S.filling !== null;

/** [로그아웃] 전에 물을 글. 안 넣은 것이 없으면 null이에요. 새로 고친 뒤 이 화면을 아직 안 열었어도 저장소를 봐요. */
export function intakeLeft(session) {
  const who = whoOf(session);
  const mine = S.who === who;
  const text = mine ? null : recall(tab, LIST_KEY);
  const list = mine ? S.list : L.unpack(text, who);
  if (!list) return null;
  const { n, sent } = L.leftOf(list, mine ? S.waiting : L.waitsOf(text, who));
  if (sent) return `[입고하기]에 답을 못 받은 폰이 ${sent}대 있어요. 들어갔는지 모르니 [다시 보내기]를 먼저 눌러 보는 것이 좋아요. 그래도 로그아웃할까요?`;
  const what = n ? `안 넣은 폰이 ${n}대` : mine && (S.shots.on || S.kept.length) ? '다 못 읽은 사진이' : '';
  return what ? `[입고하기]에 아직 ${what} 있어요. 로그아웃하면 지워져요. 로그아웃할까요?` : null;
}

/** 아는 거래처 · 매장의 이름들(목록을 아직 못 받았으면 없어요). */
export const intakeNames = () => { const e = env(); return [...e.suppliers, ...e.places].map(x => x.name); };

/** 다른 화면에서 붙이거나 찍은 것을 넘겨받아요. 부른 쪽이 주소를 #intake로 바꾸면 그때 읽어요. how: 글은 'paste' · 'scan', 그림 파일들은 'photo'. */
export function intakeHand(given, how = 'paste') {
  // 브라우저의 파일 목록은 배열이 아니고, 붙이기가 끝나면 비어요
  const got = how === 'photo' ? [...given] : given;
  if (!onScreen()) handed.push([got, how]);
  else if (how === 'photo') takePhotos(got);
  else take(got, how);
}

// ───────── 틀 ─────────

const field = (text, el, cls = null) => h('div', { class: cls }, h('label', { for: el.id }, text), el);

/** 고르기 칸 하나. done(값)은 고른 뒤에 할 일이에요. */
function select(attrs, done) {
  const el = h('select', { ...attrs, on: { change: () => done(el.value) } });
  onLetters(el, { away: toBox, pick: value => { el.value = value; done(value); } });
  // 고르는 동안은 고른 값을 보이다가, 커서가 나가면 목록대로(섞였으면 섞였다고) 보여요
  el.addEventListener('blur', () => {
    if (!cur.choosing || cur.choosing.el !== el) return;
    cur.choosing = null;
    draw();
  });
  return el;
}

const sigs = new WeakMap();
/** 고르기 칸의 줄들 [값, 글, 보기만 하는 줄인지]을 바뀐 때만 다시 넣어요(열어 둔 칸이 닫히지 않게). */
function options(sel, rows, value) {
  // 목록의 줄마다 같은 것을 써서 글로 바꾸는 것은 한 번만 해요
  if (!sigs.has(rows)) sigs.set(rows, JSON.stringify(rows));
  const sig = sigs.get(rows);
  if (sel.sig !== sig) {
    sel.sig = sig;
    clear(sel).append(...rows.map(([v, text, idle]) => h('option', { value: v, disabled: idle }, text)));
  }
  if (sel.value !== value) sel.value = value;
}

/** 바뀐 칸만 다시 그려요. 그 안에 커서가 있었으면 같은 일을 하는 단추로 돌려줘요. */
function patch(el, sig, fill) {
  const now = JSON.stringify(sig);
  if (el.sig === now) return;
  el.sig = now;
  const at = el.contains(document.activeElement) ? document.activeElement.dataset.act : null;
  clear(el);
  fill(el);
  const back = at && el.querySelector(`[data-act="${at}"]`);
  if (back) back.focus();
}

/** box의 자식을 items와 같게 맞춰요: 남는 것은 그대로 두고(커서 · 열어 둔 칸), 없어진 것만 빼고 새것만 넣어요. */
function keyed(box, items, keyOf, make, fill) {
  const have = new Map([...box.children].map(el => [el.dataset.key, el]));
  const want = items.map(it => String(keyOf(it)));
  const stay = new Set(want);
  for (const [key, el] of have) if (!stay.has(key)) el.remove();
  items.forEach((it, i) => {
    const el = have.get(want[i]) || make(it, want[i]);
    if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
    fill(el, it);
  });
}

function build(root, ctx) {
  const box = h('textarea', { id: 'intake-text', rows: 2, autocomplete: 'off', placeholder: '여기에 붙여넣기(Ctrl+V) · 바코드 찍기 · 라벨 사진 끌어다 놓기\n사진은 상자를 가지런히 놓고 정면에서 찍어 주세요' });
  box.setAttribute('spellcheck', 'false');
  onEnter(box, keys, readBox, true);
  const status = h('span', { id: 'intake-status', role: 'status' });
  status.setAttribute('aria-live', 'polite');
  const text = (id, max, onInput) => {
    const el = h('input', { id, type: 'text', maxlength: max, autocomplete: 'off', on: { input: () => onInput(el.value) } });
    // 이 칸에 커서를 둔 채 찍은 폰은 목록으로 보내요. 운송장 칸에서는 폰이 아니면 송장이에요(열에 하나는 상품 바코드처럼 보여요): 이어서 찍은 것이 앞의
    // 번호에 붙어 한 덩어리가 되지 않게 따로 더해요
    onEnter(el, L.keyMeter(), (fast, at, nth) => {
      if (!fast) return;
      const shot = el.value.slice(at, el.selectionStart);
      const hit = scan(shot);
      // 바로 앞의 것에 이어 찍은 것은(nth) 송장일 때만 여기 두고, 나머지는 큰 칸에 찍은 것처럼 읽어요
      const paper = el === cur.tracking && !gluedScan(shot) && (nth ? /^\d{10,14}$/.test(shot.trim()) && hit.why === 'long' : !(hit && (hit.kind === 'unit' || hit.why === 'imei')));
      if (el !== cur.tracking && (!hit || hit.why === 'long')) return;
      const said = cutScan(el, at);
      onInput(el.value);
      if (paper) putTracking(said.trim());
      else take(said, 'scan');
    }, id === 'intake-tracking');
    el.onText = onInput;
    return el;
  };
  cur = {
    root, ctx, box, status,
    acts: h('span', { class: 'it-acts' }),
    lists: h('p', { class: 'notice bad it-lists' }),
    supplier: select({ id: 'intake-supplier' }, pickSupplier),
    supplierName: text('intake-supplier-name', 60, v => { S.named = v; L.renameSupplier(S.list, v, env()); sayFollowed(); changed(); }),
    carrier: select({ id: 'intake-carrier' }, v => choose(cur.carrier, 'carrier', v, carrierText(v))),
    method: select({ id: 'intake-method' }, v => { S.list.head.method = v; draw(); }),
    today: h('p', { class: 'it-today' }),
    place: select({ id: 'intake-place', 'aria-label': '매장' }, pickPlace),
    reason: text('intake-reason', 200, v => { S.list.head.reason = v; draw(); }),
    guess: h('p', { class: 'wide it-guess' }),
    next: h('p', { class: 'wide it-next' }),
    more: button('더 적기', { class: 'it-more-btn' }, () => { S.more = !moreOpen(); draw(); }),
    // 칸은 40자까지 받지만, 더 긴 것을 브라우저가 말없이 자르지 않게 넉넉히 둬요(넘친 것은 drawBad가 알려요)
    tracking: text('intake-tracking', 200, v => { L.setTracking(S.list, v); draw(); }),
    note: text('intake-note', 200, v => { S.list.head.note = v; draw(); }),
    pin: h('section', { id: 'intake-pin', class: 'it-pin', 'aria-label': '모델 고정' }),
    fill: h('section', { id: 'intake-fill', class: 'it-fill', 'aria-label': '확인 대기에 있는 폰' }),
    groups: h('section', { id: 'intake-groups', class: 'it-groups', 'aria-label': '골라 주세요' }),
    groupRows: h('div', {}),
    groupsMore: h('p', { class: 'it-groups-more' }, button('', { class: 'link' }, () => { cur.allGroups = true; draw(); })),
    allGroups: false, most: GROUPS_MAX, shot: null, yellows: [], yellowAt: 0, pressed: 0,
    rows: h('tbody', {}),
    open: null, pinBox: null, choosing: null,
    bad: h('section', { id: 'intake-bad', class: 'it-bad', 'aria-label': '못 읽은 줄' }),
    result: h('div', { id: 'intake-result', class: 'it-result', role: 'status' }),
    serials: h('section', { id: 'intake-serials', class: 'it-serials', 'aria-label': '일련번호만 모음' }),
    serialText: h('pre', { class: 'it-numbers' }),
    // 복사가 막혔을 때 글을 골라 복사하는 칸(copyOut)
    copyArea: h('div', {}),
    copy: button('일련번호 복사', { id: 'intake-copy' }, () => copySerials(serialsOf(S.list.rows))),
    out: h('span', { class: 'it-out' }),
    badGo: button('', { class: 'link it-bad-go' }, () => { cur.bad.scrollIntoView({ block: 'center' }); cur.bad.querySelector('ul').querySelector('button').focus(); }),
    parts: h('p', { class: 'it-parts' }),
    // 두 번 이어 눌러도 한 번이에요: 막힌 번호를 뺀 나머지가 묻지 않고 들어가지 않게요
    go: button('입고 완료', { id: 'intake-go', class: 'primary' }, ev => { if (ev.detail < 2) go(); }),
    photo: button('사진으로 입고', { class: 'it-photo' }, () => cur.file.click()),
    file: h('input', { id: 'intake-file', type: 'file', on: { change: e => { const files = [...e.target.files]; e.target.value = ''; takePhotos(files); } } }),
  };
  Object.assign(cur.file, { multiple: true, hidden: true });
  cur.file.setAttribute('accept', 'image/*');
  cur.supplierName.setAttribute('aria-label', '거래처 이름(목록에 없을 때)');
  // 적는 동안 미룬 물음(supplierAsks)을 보여요. 단추를 누르는 중이면 그 일이 그려요: 물음이 끼어들어 단추가 밀리면 안 눌려요
  cur.supplierName.addEventListener('blur', ev => { if (!ev.relatedTarget || ev.relatedTarget.tagName !== 'BUTTON') draw(); });
  cur.nameBox = h('div', { class: 'it-free' }, cur.supplierName);
  cur.reasonBox = h('div', { class: 'wide it-reason' },
    h('label', { for: 'intake-reason' }, '매장이 다른 사유'), cur.reason,
    h('div', { class: 'ask-choices' }, REASONS.place.map(t => button(t, { class: 'chip' }, () => {
      S.list.head.reason = cur.reason.value = t;
      draw();
      cur.box.focus();
    }))));
  const ring = h('input', { id: 'intake-buzz', type: 'checkbox', checked: buzzOn(), on: { change: () => {
    buzzSet(ring.checked);
    // 켜면 한 번 들려줘요: 이 PC에서 소리가 나는지 바로 알아요
    if (ring.checked) buzz();
    cur.box.focus();
  } } });
  cur.moreBox = h('div', { class: 'fields it-more' }, field('운송장 번호', cur.tracking), field('비고', cur.note, 'it-note-box'), h('label', { class: 'it-buzz' }, ring, '안 들어간 찍기는 소리로 알리기'));
  cur.ownHead = h('th', { class: 'it-own-head' });
  cur.table = h('table', { class: 'units it-table' },
    h('thead', {}, h('tr', {}, ['번호', '모델 · 색', '통신사'].map(t => h('th', {}, t)), cur.ownHead, ['알림', ''].map(t => h('th', {}, t)))), cur.rows);
  cur.scroll = h('div', { class: 'it-scroll', role: 'region', 'aria-label': '넣을 폰 목록' }, cur.table);
  cur.groups.append(
    h('h3', {}, '골라 주세요'),
    cur.groupsSaid = h('p', { class: 'muted' }),
    cur.groupRows, cur.groupsMore);
  cur.empty = h('p', { class: 'empty it-empty' }, '아직 넣을 폰이 없어요. 시트나 카톡에서 복사한 글을 그대로 붙여도 돼요. 상자 사진은 상자를 가지런히 놓고 정면에서 찍은 것이 잘 읽혀요.');
  cur.in = h('div', { class: 'it-in' },
    h('div', { class: 'it-box' }, h('label', { for: 'intake-text' }, '붙여넣기 · 찍기'), box),
    h('div', { class: 'it-tools' }, cur.photo, cur.file, button('모델 고정', {}, () => openPin('', null)), button('비우기', {}, clearList)));
  cur.yellowText = h('span', {});
  cur.yellow = h('span', { class: 'it-yellow' }, cur.yellowText, ' ', button('보기', { class: 'link', 'data-act': 'yellow' }, nextYellow));
  cur.bar = h('div', { class: 'it-bar' }, cur.result, h('div', { class: 'row' }, cur.go, cur.out, cur.yellow, cur.badGo, h('span', { class: 'muted it-keyhint' }, 'Ctrl+Enter'), cur.copy), cur.parts);
  root.append(
    cur.lists,
    cur.in,
    h('p', { class: 'it-say' }, status, cur.acts),
    cur.pin,
    h('div', { class: 'fields it-head' },
      h('div', {}, h('label', { for: 'intake-supplier' }, '거래처'), cur.supplier, cur.nameBox),
      field('통신사', cur.carrier), field('받은 방법', cur.method),
      h('div', { class: 'it-place' }, h('label', { for: 'intake-place' }, '매장'), cur.today, cur.place),
      h('div', { class: 'it-more-slot' }, cur.more), cur.guess, cur.reasonBox, cur.next),
    cur.moreBox, cur.fill, cur.groups, cur.empty, cur.scroll, cur.bad, cur.serials, cur.bar,
  );
  cur.serialHead = h('h3', {});
  cur.serials.append(
    h('div', { class: 'row' }, cur.serialHead, button('복사', {}, () => copySerials(serialsOf(S.list.rows))), h('span', { class: 'muted' }, '한 줄에 하나씩이에요. 번호를 누르면 모두 골라져요')),
    cur.serialText, cur.copyArea);
}

// ───────── 알림 한 줄 ─────────

/** 큰 칸 아래 한 줄: 화면 읽기도 읽어요. acts는 옆에 둘 단추 [글, 할 일]들이에요. 되돌리는 단추가 없는 말이 뜨면 그 앞의 것은 더 못 되돌려요. */
function say(text, ...acts) {
  S.say = { text, acts };
  if (!acts.some(([, run]) => run === undoOne)) S.undos = [];
  drawSay();
}

/** 저절로 온 말(more: 그 말의 단추). 그사이 뜬 말에 단추([되돌리기] 등)가 있으면 그 말과 단추를 뒤에 그대로 둬요. */
function sayFirst(text, ...more) {
  const { text: was, acts, yellow, asked, askedFill } = S.say;
  const both = acts.length > 0 && !acts.includes(STOP_SHOTS);
  say([text, both ? was : ''].filter(Boolean).join(' · '), ...more, ...acts.filter(a => a !== STOP_SHOTS));
  if (both) Object.assign(S.say, { yellow, asked, askedFill });
}

/** 되돌릴 수 있는 일을 한 뒤의 말. back은 되돌리는 일이나 L.track이 준 것이고, 바뀐 것이 없었으면(null) 단추도 없어요. */
function sayBack(text, what, back, ...acts) {
  if (back) S.undos.push({ what, back: typeof back === 'function' ? back : () => L.undo(S.list, back) });
  say(text, ...acts, ...(back ? [['되돌리기', undoOne]] : []));
}

function undoOne() {
  S.undos.pop().back();
  const next = S.undos.at(-1);
  say('되돌렸어요', ...(next ? [[`하나 더 되돌리기(${next.what})`, undoOne]] : []));
  changed();
  cur.box.focus();
}

/** 단추 하나로 목록을 바꾸는 일: 바꾸고, 알리고, 되돌릴 수 있게 해요. */
function doBack(what, run, text) {
  const { out, token } = L.track(S.list, run);
  sayBack([text(out), followedText()].filter(Boolean).join(' · '), what, token);
  changed();
}

/**
 * 지금 할 말. 글을 붙인 뒤에는 노란 글이 몇 대인지도 말해요: 서버의 답이 오면 달라져서, 그릴 때마다 세요. yellow는 그 말이 이미 한 줄들이에요
 * (적힌 값이 달라요). 노란 글이 그 줄들뿐이면 두 번 말하지 않아요.
 */
function sayText() {
  const { text, yellow } = S.say;
  const more = yellow && cur.yellows.some(id => !yellow.includes(id));
  return [text, more ? `노란 글 ${cur.yellows.length}대는 봐 주세요` : ''].filter(Boolean).join(' · ');
}

function drawSay() {
  if (!onScreen()) return;
  cur.status.textContent = sayText();
  // 서버의 답이 와서 바꿀 수 있는 줄이 없어졌으면 [새 값으로 바꾸기]도 할 일이 없어요
  const acts = S.say.acts.filter(a => a !== TAKE_NEW || L.changedText(S.list));
  clear(cur.acts).append(...acts.map(([text, run]) => button(text, { class: 'link' }, run)));
}

// ───────── 위 줄(거래처 · 통신사 · 받은 방법 · 매장) ─────────

const EMPTIED = '통신사는 비었으니 다시 골라 주세요';
/** 다른 것을 따라 바뀐 통신사들의 말(비게 됐으면 ''). */
const carriersText = carriers => (!carriers.length ? '' : carriers.includes('') ? EMPTIED : `통신사도 ${carriers.map(carrierText).join(' · ')}(으)로 바뀌었어요`);

function setHead(key, value, text) {
  if (key !== 'carrier') S.turn = null;
  const { had, filled, guessed, carriers } = L.setHead(S.list, key, value, env());
  const also = carriersText(carriers);
  const bits = (...all) => all.filter(Boolean).join(' · ');
  if (filled) {
    say(bits(`비어 있${guessed ? '거나 짐작했' : ''}던 ${filled}대만 ${text}(으)로 넣었어요. 정해져 있던 ${had.length}대는 그대로예요`, also), ['모두 바꾸기', () => { setHead(key, value, text); cur.box.focus(); }]);
  } else if (had.length) {
    say(bits(`목록의 ${had.length}대도 ${text}(으)로 바꿨어요`, also), ['앞으로 넣는 것만', () => {
      L.putBack(S.list, key, had);
      say(`앞으로 넣는 것만 ${text}(으)로 들어가요. 목록에 있던 ${had.length}대는 그대로예요`);
      changed();
      cur.box.focus();
    }]);
  } else if (also) say(also);
  changed();
}

const carrierText = c => (c === 'unknown' ? '모름' : c);

/**
 * 위 칸에서 고른 것. 화살표로 지나가는 줄마다, 잘못 골라 고칠 때마다 불려요: 커서가 그 칸에서 나갈 때까지는 처음 값으로 돌린 뒤에 써서, 마지막
 * 것을 한 번 고른 것과 같아요. 안 그러면 두 번째부터는 글에 적혀 있던 값까지 덮어요.
 */
function choose(el, key, value, text) {
  const { say: before } = S;
  if (cur.choosing && cur.choosing.el === el) {
    L.headBack(S.list, key, cur.choosing.was);
    if (before === cur.choosing.said) say('');
  } else cur.choosing = el === document.activeElement ? { el, was: L.headNow(S.list, key), said: null } : null;
  const { choosing } = cur;
  if (choosing) choosing.value = el.value;
  setHead(key, value, text);
  if (choosing && S.say !== before) choosing.said = S.say;
}

function pickSupplier(value) {
  if (value === 'new') {
    choose(cur.supplier, 'supplier', { name: '' }, '새 거래처');
    cur.supplierName.focus();
    return;
  }
  choose(cur.supplier, 'supplier', { id: Number(value) }, optionText(cur.supplier));
}

const optionText = sel => ([...sel.children].find(o => o.value === sel.value) || {}).textContent || '';

/** 직원의 매장은 위 줄 하나뿐이라, 답을 기다리는 묶음이 있으면 바꾸지 않아요: 안 들어가서 돌아온 번호가 다른 매장으로 들어가지 않게요. */
function placeHeld() {
  if (office() || !S.list.sends.length) return false;
  say('보낸 것의 답을 받은 뒤에 매장을 바꿀 수 있어요');
  draw();
  return true;
}

function pickPlace(value) {
  if (placeHeld()) return;
  if (value === 'today') {
    S.other = false;
    S.list.head.reason = '';
    choose(cur.place, 'place', null, '오늘 매장');
    return;
  }
  choose(cur.place, 'place', Number(value), optionText(cur.place));
}

/** turn 뒤에 글을 붙이지 않고 넣은 번호들. */
const since = turn => S.list.rows.filter(r => r.id > turn.from && r.via !== 'paste');

/** 글을 붙인 뒤에 불러요. was: 붙이기 전에 다음 번호가 들어갈 곳. */
function noteTurn(was) {
  const { list, turn } = S;
  const next = L.nextHome(list, env());
  if (!next || next.key === was.key) return;
  // 찍던 곳이에요: 앞서 바뀐 뒤로 더 안 찍었으면 그때의 것이에요
  const home = turn && !since(turn).length ? turn.home : was;
  S.turn = next.others.some(g => g.key === home.key) ? { home, from: list.seq, said: false } : null;
}

/** 다음 번호가 들어갈 곳을 바꾸는 단추. ids: 같이 옮길, 방금 넣은 번호들. */
function turnTo(home, name, ids = []) {
  const from = ids.length ? rowOf(ids[0]).number : '다음 번호';
  return [`${name} 것으로`, () => {
    const back = S.turn && S.turn.home.key === home.key && !ids.length;
    // 줄에서 거래처나 매장을 따로 고른 것은 그대로 둬요
    const late = back ? since(S.turn).filter(r => !r.supplier && r.place === null).map(r => r.id) : [];
    S.turn = null;
    const { token } = L.track(S.list, () => L.nextTo(S.list, home, env(), ids));
    const also = [`붙인 뒤에 찍은 ${late.length}대도`, () => { doBack('거래처 · 매장', () => L.nextTo(S.list, home, env(), late), () => `${late.length}대도 ${name} 것으로 옮겼어요`); cur.box.focus(); }];
    sayBack(`${from}부터 ${name} 것이에요`, '다음 번호가 갈 곳', token, ...(late.length ? [also] : []));
    changed();
    cur.box.focus();
  }];
}

/** 방금 찍거나 사진으로 넣은 번호들이 들어간 곳 [말, 단추들]: 위 칸에 보이는 것과 다를 때만요. 글을 붙여서 바뀐 뒤 처음이면 앞의 것으로 돌릴 수 있어요. */
function whereTo(ids) {
  const next = ids.length && L.nextHome(S.list, env());
  if (!next) return ['', []];
  const { turn } = S;
  const first = turn && !turn.said && turn.home.key !== next.key;
  if (turn) turn.said = true;
  return [` · ${next.text} 것이에요`, first ? [turnTo(turn.home, naming([next, ...next.others])(turn.home), ids)] : []];
}

const moreOpen = () => S.more ?? Boolean(L.trackingShown(S.list) || S.list.head.note);

function drawHead() {
  const e = env();
  const { list } = S;
  const now = (el, value) => (cur.choosing && cur.choosing.el === el ? cur.choosing.value : value);
  const mix = (field, text, rows) => {
    const at = L.shown(list, field, e);
    return [at, at.mixed ? [['mixed', text, true], ...rows] : rows];
  };
  const [sup, sups] = mix('supplier', '여러 거래처', [PICK, ...e.suppliers.map(s => [String(s.supplier_id), s.name]), ['new', '목록에 없어요(직접 적기)']]);
  const free = L.freeName(list, e);
  options(cur.supplier, sups, now(cur.supplier, sup.mixed ? 'mixed' : free !== null ? 'new' : sup.value ? String(sup.value.id) : ''));
  cur.nameBox.hidden = free === null;
  if (free !== null && cur.supplierName.value !== free) cur.supplierName.value = free;
  // 글에서 거래처를 못 찾은 폰은 지난번 것으로 들어가요. 고르기 칸에서 같은 것을 다시 골라서는 답이 안 돼서 단추가 있어요
  const last = L.guessedSupplier(list, e);
  const own = L.guessRows(list).length;
  const ask = last && (sup.mixed ? `${own}대는 지난번 거래처(${last})예요. 맞나요?` : '지난번 거래처예요. 맞나요?');
  cur.guess.hidden = !ask;
  patch(cur.guess, ask, el => {
    if (ask) el.append(ask, ' ', button('맞아요', { class: 'link', 'data-act': 'guess' }, () => { L.sureSupplier(S.list); draw(); cur.box.focus(); }));
  });
  const [car, cars] = mix('carrier', '여러 통신사', [PICK, ...e.carriers.map(c => [c, c]), ['unknown', '모름']]);
  options(cur.carrier, cars, now(cur.carrier, car.mixed ? 'mixed' : car.value || ''));
  options(cur.method, e.receive_methods.map(m => [m, receiveMethodText(m)]), list.head.method);

  const staff = e.role === 'staff';
  const work = e.work || {};
  const other = staff && (S.other || list.head.place !== null || Boolean(work.unmapped));
  const today = staff && !other;
  cur.today.hidden = !today;
  cur.place.hidden = today;
  cur.reasonBox.hidden = !other;
  if (today) {
    const text = !S.lists ? '' : work.working === false ? '출근부터 찍어 주세요' : work.place_name || '근무 매장을 몰라요';
    patch(cur.today, [text], el => el.append(h('b', {}, text), ' ', button('매장이 달라요', { class: 'link', 'data-act': 'other' }, () => {
      if (placeHeld()) return;
      S.other = true;
      draw();
      cur.place.focus();
    })));
  } else {
    const rows = e.places.filter(p => !staff || p.place_id !== work.place_id).map(p => [String(p.place_id), p.name]);
    const back = staff && !work.unmapped ? [['today', `오늘 매장으로${work.place_name ? `(${work.place_name})` : ''}`]] : [];
    const [place, all] = staff ? [{ value: list.head.place }, [PICK, ...rows, ...back]] : mix('place', '여러 매장', [PICK, ...rows]);
    options(cur.place, all, now(cur.place, place.mixed ? 'mixed' : String(place.value ?? '')));
    if (cur.reason.value !== list.head.reason) cur.reason.value = list.head.reason;
  }

  // 위 칸에는 목록에 있는 번호들의 것이 보여요. 다음에 넣을 번호가 다른 곳으로 가면 따로 말해요
  const next = L.nextHome(list, e);
  const turns = next ? next.others.slice(-3).map(g => turnTo(g, naming([next, ...next.others])(g))) : [];
  cur.next.hidden = !next;
  patch(cur.next, next && [next.text, turns.map(([t]) => t)], el => {
    if (next) el.append('다음 번호: ', h('b', {}, next.text), ...turns.flatMap(([t, run], i) => [' ', button(t, { class: 'link', 'data-act': `turn${i}` }, run)]));
  });

  cur.moreBox.hidden = !moreOpen();
  cur.more.setAttribute('aria-expanded', String(!cur.moreBox.hidden));
  const tracking = L.trackingShown(list);
  if (cur.tracking.value !== tracking) cur.tracking.value = tracking;
  if (cur.note.value !== list.head.note) cur.note.value = list.head.note;
}

// ───────── 목록 ─────────

function drawRows() {
  const e = env();
  const { list } = S;
  const of = L.carriersOf(list, e);
  cur.empty.hidden = list.rows.length > 0;
  cur.scroll.hidden = !list.rows.length;
  const { open } = cur;
  const at = open && rowOf(open.row);
  if (open && (!at || locks(at) || !(L.canSend(at) || L.lacks(at, 'model')))) cur.open = null;
  const owns = ownCells(e);
  cur.ownHead.hidden = !owns.length;
  cur.ownHead.textContent = owns.map(o => OWN[o.key]).join(' · ');
  if (cur.open) cur.open.el.children[0].setAttribute('colspan', owns.length ? '6' : '5');
  cur.yellows = [];
  const carriers = [['', '통신사'], ...e.carriers.map(c => [c, c]), ['unknown', '모름']];
  keyed(cur.rows, list.rows.flatMap(r => (cur.open && cur.open.row === r.id ? [r, cur.open] : [r])), r => r.key || r.id, (r, key) => (r.key ? r.el : makeRow(r, key)), (tr, row) => {
    if (row.key) return;
    const locked = locks(row);
    const can = L.canSend(row);
    const wait = row.look === 'wait';
    // 확인 대기에 있는 폰이면 비어 있는 칸만 고를 수 있어요
    const edit = !locked && (can || L.lacks(row, 'model'));
    const pick = !locked && (can || L.lacks(row, 'carrier'));
    const there = L.thereOf(row);
    const off = !can && !L.fillOf(list, row, of);
    const [, name, carrier, own, notes, act] = tr.parts ||= [...tr.children];
    // 칸의 모양은 바뀐 줄만 고쳐요: 목록이 길면 찍을 때마다 화면이 멈칫해요
    const state = [off, can, pick, wait, locked, ...owns.map(o => o.key)].join(' ');
    if (tr.state !== state) {
      tr.state = state;
      tr.classList.toggle('off', off);
      tr.classList.toggle('wait', !locked && wait);
      tr.classList.toggle('locked', locked);
      own.hidden = !owns.length;
      for (const el of own.children) {
        el.hidden = !owns.some(o => o.key === el.dataset.own);
        el.disabled = locked || !can;
      }
      carrier.firstChild.disabled = !pick;
      act.children[0].disabled = locked;
    }
    const m = L.modelOf(list, row);
    const model = m ? L.modelLine(m.model || m.new_model) : '';
    patch(name, [model, m && (m.from === 'pin' ? '고정' : m.new_model ? '새 모델' : ''), row.name, wait, edit], el => {
      const text = model || (wait ? row.name || '…' : edit ? '모델 고르기' : row.name || '모델 없음');
      el.append(edit ? button(text, { class: `link it-model${model || wait ? '' : ' need'}`, 'data-act': 'model', ...(model && row.name ? { title: `붙인 글: ${row.name}` } : {}) }, () => openRow(row.id)) : h('span', { class: 'it-model' }, text));
      if (m && (m.new_model || m.from === 'pin')) el.append(h('span', { class: 'tag' }, m.new_model ? '새 모델' : '고정'));
      if (!model && row.name && !wait && edit) el.append(h('span', { class: 'muted it-said' }, row.name));
    });
    options(carrier.firstChild, carriers, L.carrierOfRow(list, row, e, of));
    for (const o of owns) options([...own.children].find(el => el.dataset.own === o.key), o.rows, o.of(row));
    const said = L.notesOf(list, row, e, of);
    // 어디에도 안 넣는 폰의 노란 글은 빨간 까닭과 같이 줄에 있어요. 넣을 폰만 세요
    if (!off && said.some(n => n.tone === 'warn')) cur.yellows.push(row.id);
    const others = edit && m && m.from === 'auto' ? L.otherNames(list, row).slice(0, OTHERS_MAX) : [];
    const known = office() && L.forgettable(list, row);
    patch(notes, [said, row.look === 'fail', others, known, there && there.batch_id], el => {
      el.append(...said.map(n => h('span', { class: `it-note ${n.tone}` }, n.text)));
      el.append(...others.map(({ model: to, text }) => button(`${text}(으)로 바꾸기`, { class: 'link quiet', 'data-act': `to${to.model_id}`, 'aria-label': `${row.number} ${L.modelLine(to)}(으)로 바꾸기` },
        ev => pickedRow(row.id, { model: to }, !ev.detail))));
      if (known) el.append(button(`이 ${KNOWN[known.kind]} 잊기`, { class: 'link quiet', 'data-act': 'forget', 'aria-label': `${row.number} 이 ${KNOWN[known.kind]} 잊기` }, () => forget(known)));
      if (row.look === 'fail' && !locked) el.append(button('다시', { class: 'link', 'data-act': 'again' }, () => { L.askAgain(S.list); changed(); }));
      if (there) el.append(h('a', { class: 'link', href: batchHref([there.batch_id]), 'data-act': 'batch', 'aria-label': `${row.number} 묶음 보기` }, '묶음 보기'));
    });
  });
}

function makeRow(row, key) {
  const id = row.id;
  const own = Object.keys(OWN).map(k => {
    const el = select({ class: `it-own it-own-${k}`, 'data-own': k, 'aria-label': `${row.number} ${OWN[k]}` }, v => pickOwn(id, k, v));
    // 커서가 옮겨 간 뒤에 봐요: 옆 줄의 같은 칸으로 갔으면 그대로 둬요
    el.addEventListener('blur', () => setTimeout(draw, 0));
    return el;
  });
  return h('tr', { 'data-row': id, 'data-key': key },
    h('td', {}, h('span', { class: 'number' }, row.number)),
    h('td', { class: 'it-name' }),
    h('td', {}, select({ class: 'it-carrier', 'aria-label': `${row.number} 통신사` }, v => { L.setRow(S.list, id, 'carrier', v); changed(); })),
    h('td', { class: 'it-own-box' }, own),
    h('td', { class: 'it-notes' }),
    h('td', { class: 'it-act' }, button('빼기', { class: 'it-del', 'data-act': 'del', 'aria-label': `${row.number} 빼기` }, ev => removeRow(id, ev))));
}

/** 줄마다 보일 거래처 · 매장 칸 [{key, rows: 고를 줄들, of(줄): 지금 값}]: 섞였을 때만요. 글쇠로 지나가며 고르는 동안 없어지지 않게, 그 칸에 커서가 있어도 보여요. */
function ownCells(e) {
  const { list } = S;
  const at = document.activeElement;
  const ids = { supplier: s => (!s ? '' : s.id ? String(s.id) : s.name && `n:${s.name}`), place: p => String(p ?? '') };
  const now = { supplier: r => L.supplierOf(list, r), place: r => L.placeOf(list, r, e) };
  return Object.keys(OWN).filter(key => L.shown(list, key, e).mixed || (cur.rows.contains(at) && at.dataset.own === key)).map(key => {
    const of = row => ids[key](now[key](row));
    const known = key === 'place' ? e.places.map(p => [String(p.place_id), p.name]) : e.suppliers.map(s => [String(s.supplier_id), s.name]);
    // 직접 적은 거래처는 목록에 없어서, 줄에 있는 이름들로 만들어요
    const names = key === 'place' ? [] : [...new Set(list.rows.map(of).filter(v => v.startsWith('n:')))].map(v => [v, v.slice(2)]);
    return { key, of, rows: [PICK, ...known, ...names] };
  });
}

/** 섞인 목록에서 한 줄만 바꿔요. 거래처의 기본 통신사를 따라가던 줄이면 통신사도 바뀌어서 말해요. */
function pickOwn(id, key, value) {
  const row = rowOf(id);
  const was = L.carrierOfRow(S.list, row, env());
  L.setRow(S.list, id, key, key === 'place' ? Number(value) : value.startsWith('n:') ? { name: value.slice(2) } : { id: Number(value) });
  const now = L.carrierOfRow(S.list, row, env());
  if (now !== was) say(now ? `${row.number}의 통신사도 ${carrierText(now)}(으)로 바뀌었어요` : `${row.number}의 통신사는 비었으니 다시 골라 주세요`);
  changed();
}

/** 한 줄을 빼요. 손가락 · 쥐로 눌렀으면 큰 칸으로, 글쇠로 눌렀으면 다음 줄의 [빼기]로 커서가 가요. */
function removeRow(id, ev) {
  const at = S.list.rows.findIndex(r => r.id === id);
  const number = at < 0 ? '' : S.list.rows[at].number;
  const gone = L.removeRow(S.list, id);
  if (!gone) return;
  sayBack(`${number}을(를) 뺐어요`, `${number} 빼기`, gone);
  changed();
  const next = !ev.detail && cur.rows.children[Math.min(at, cur.rows.children.length - 1)];
  const to = next && next.querySelector('.it-del');
  (to || cur.box).focus();
}

// ───────── 모델 고르기 ─────────

/** 고른 모델이나 바꾼 거래처, 다시 받은 거래처 목록을 따라 통신사가 보이던 것과 달라졌으면 그 말. 없으면 ''. 다시 그리기 전에 물어요: 칸에는 아직 앞의 것이 있어요. */
function followedText() {
  const e = env();
  // 비었다고 말해 둔 것이 다시 찼으면 그것도 말해야, 비었다는 말이 안 남아요
  const emptied = S.say.text.startsWith(EMPTIED);
  const of = L.carriersOf(S.list, e);
  const moved = [...cur.rows.querySelectorAll('tr[data-row]')].flatMap(tr => {
    const was = tr.querySelector('.it-carrier').value;
    const row = rowOf(Number(tr.dataset.row));
    const now = L.carrierOfRow(S.list, row, e, of);
    return (was || emptied) && was !== now && !row.carrier ? [now] : [];
  });
  return carriersText([...new Set(moved)]);
}

/** 그 말을 지금 말 앞에 해요. 앞서 한 이 말은 새것으로 바꿔요: 고를 때마다 길어지지 않게. */
function sayFollowed() {
  const also = followedText();
  if (!also) return;
  const { base = S.say.text } = S.say;
  S.say.text = base;
  sayFirst(also);
  S.say.base = base;
}

/** 고른 뒤: 글쇠로 골랐고 더 고를 것이 있으면 다음 것으로, 아니면 큰 칸으로 커서가 가요. */
function afterPick(byKey) {
  changed();
  const next = byKey && !cur.groups.hidden && cur.groupRows.children[0];
  (next ? next.querySelector('.it-q') : cur.box).focus();
}

/** 모델을 모르던 글 · 바코드의 모델을 골랐어요. 따라 바뀐 통신사도 말해요(text는 그 앞에 할 말). 고르기만 해서는 서버가 기억하지 않는 것이면(keeps: false) 다음부터도 할지 그 줄(id) 아래에서 물어요. */
function pickedGroup(id, key, choice, byKey, text = '') {
  const { list } = S;
  const all = L.pickGroup(list, key, choice);
  if (text) say([text, followedText()].filter(Boolean).join(' · ')); else sayFollowed();
  const teach = () => {
    // 상품 바코드와 글이 달라서 그 폰들만 고른 것이면 가르칠 것이 없어요
    if (!all || !office() || !choice.model || choice.model.keeps !== false) { afterPick(byKey); return; }
    askMore(id, '다음부터도 이 모델로 할까요?', [['이번만', null], ['다음부터도', () => L.teach(list, key)]], () => afterPick(byKey));
  };
  // 잊을 때 그대로 둔 같은 글의 폰은 고른 대수에 안 들어 있어요. 말없이 안 바꾸고 물어요
  const left = all ? L.leftAs(list, key).length : 0;
  if (left) askMore(id, `이 ${key.startsWith('gtin:') ? '바코드를' : '글을'} 잊을 때 그대로 둔 ${left}대도 이 모델로 할까요?`, [['그대로 두기', null], [`${left}대도 바꾸기`, () => L.takeAlong(list, key)]], teach);
  else teach();
}

/** 찾을 때 같이 보낼 줄. 가르칠 수 없는 사람이거나 가르칠 글 · 바코드가 없으면 null이에요. */
const teaching = row => (office() && row && L.groupOf(row) ? L.askRow(S.list, row, env()) : null);

/** 잘못 기억한 글 · 상품 바코드를 잊어요(3-8). 그것으로 정한 이번 폰들의 모델은 그대로 둬요. */
async function forget(known) {
  const g = gen;
  const release = L.forgetting(S.list, known);
  changed();
  let failed = null;
  try {
    await api('POST', '/model-keys/forget', known, { timeoutMs: READ_MS });
  } catch (e) {
    // 기억하고 있지 않아요: 그사이 다른 사람이 잊은 거예요
    if (e.status !== 404) failed = e;
  }
  if (g !== gen) return;
  release();
  if (failed) {
    // 기다리던 [입고 완료]를 이어서 하면 잊으려던 것을 또 가르쳐요
    say(`${S.wish ? '못 잊어서 아직 안 넣었어요' : '못 잊었어요'}. ${failed.message}`);
    S.wish = null;
    changed();
    return;
  }
  L.forgot(S.list, known);
  const [what, more] = known.kind === 'text' ? ['글을', '(글에 모델이 다 적혀 있으면 적힌 대로 붙어요)'] : ['바코드를', ''];
  say(`이 ${what} 잊었어요. 이번 폰은 지금 모델 그대로 두고, 다음부터는 다시 물어요${more}`);
  changed();
}

function drawGroups() {
  const groups = L.openGroups(S.list, env());
  cur.groups.hidden = !groups.length;
  // 확인 대기에 있는 폰은 고를 때까지 안 넣어요. 새 폰은 안 고르고 넣어도 돼요
  if (groups.length <= cur.most) cur.most = GROUPS_MAX;
  const { most } = cur;
  const more = groups.length - most;
  if (more <= 0) cur.allGroups = false;
  // 폰클 이름이 여럿인 폰은 한 번 골라도, 처음 온 거래처의 것이거나 LTE · 5G를 안 적은 글이면 또 물어요
  const said = office() ? `한 번 고르면 용량 · 색까지 적힌 글과 상품 바코드는 다음부터 저절로 붙어요.${groups.some(g => g.own) ? ' 폰클 이름이 여럿인 폰은 거래처를 보고 정해서, 모르면 또 물어요.' : ''} ${groups.some(g => g.fresh) ? '안 고르고 넣어도 [확인]할 때 정할 수 있어요.' : '안 고르면 그 폰에는 안 넣어요.'}` : '안 골라도 돼요. 개통실이 확인할 때 정해요.';
  patch(cur.groupsSaid, [said], el => el.append(said));
  cur.groupsMore.hidden = more <= 0 || cur.allGroups;
  cur.groupsMore.children[0].textContent = most ? `나머지 ${more}가지 더 보기` : `${more}가지 보기`;
  keyed(cur.groupRows, cur.allGroups ? groups : groups.slice(0, most), g => g.key, makeGroup, (el, g) => {
    el.querySelector('.it-group-n').textContent = `${g.count}대`;
    el.pick.update(g.candidates, g.suggest, g.split);
  });
}

function makeGroup(g, key) {
  const label = g.kind === 'gtin' ? `상품 바코드 ${g.label}` : g.kind === 'code' ? `모델 코드 ${g.label}` : g.label;
  // 앞의 줄을 뺐을 수 있어서 그때마다 봐요
  const first = () => (L.openGroups(S.list, env()).find(x => x.key === g.key) || g).id;
  const pick = pickBox({
    candidates: g.candidates, suggest: g.suggest, split: g.split, said: g.kind === 'text' ? g.label : '', canMake: office(), onScan: text => take(text, 'scan'),
    about: () => teaching(rowOf(first())),
    onPick: (choice, byKey) => {
      pickedGroup(first(), g.key, choice, byKey, `${label} → ${L.modelLine(choice.model || choice.new_model)}`);
    },
  });
  const el = h('div', { class: 'it-group', 'data-key': key, role: 'group', 'aria-label': [label, g.whose].filter(Boolean).join(' · ') },
    h('p', { class: 'it-group-head' }, h('b', { class: 'it-group-name' }, label), ' ', g.whose && `${g.whose} `, h('span', { class: 'it-group-n' })), pick.el);
  el.pick = pick;
  return el;
}

/** 줄 아래에 칸 하나를 열어요(고르는 칸이나 물음). 한 번에 하나만 열려요. */
function openUnder(id, inner) {
  const cell = h('td', {}, inner);
  cell.setAttribute('colspan', '5');
  const key = `open${id}-${S.list.seq += 1}`;
  cur.open = { row: id, key, el: h('tr', { class: 'it-pick', 'data-key': key }, cell) };
}

function closeRow(id) {
  cur.open = null;
  draw();
  const tr = rowAt(id);
  const back = tr && tr.querySelector('.it-model');
  (back || cur.box).focus();
}

function openRow(id) {
  const row = rowOf(id);
  if (!row) return;
  if (cur.open && cur.open.row === id) { closeRow(id); return; }
  const m = L.modelOf(S.list, row);
  const { candidates = [], suggest = null, split = null } = row.seen || {};
  const pick = pickBox({
    candidates: m ? L.otherNames(S.list, row).map(x => x.model) : candidates, suggest, split, said: row.name, canMake: office(), onScan: text => take(text, 'scan'),
    // 모델이 있으면 같은 모델의 다른 색부터, 없으면 최근 모델부터 보여요
    first: m && m.model ? m.model.model_name : m || !candidates.length ? '' : null, about: () => (m && !(row.seen && row.seen.by_supplier) ? null : teaching(row)),
    onPick: (choice, byKey) => pickedRow(id, choice, byKey), onClose: () => closeRow(id),
  });
  openUnder(id, pick.el);
  draw();
  pick.input.focus();
}


/** 줄에서 고른 모델: 먼저 이 번호만 바꾸고, 더 넓게 할 수 있으면 물어요. 아직 모델을 모르던 글 · 바코드면 [골라 주세요]처럼 같은 것이 모두 바뀌어요. */
function pickedRow(id, choice, byKey) {
  const { list } = S;
  const row = rowOf(id);
  cur.open = null;
  if (!row) { draw(); return; }
  const had = L.modelOf(list, row);
  const group = L.groupOf(row);
  const same = L.sameModel(had, choice);
  // 잊은 글 · 바코드의 모델을 그대로 다시 고르면 또 기억할지 물어요
  if (same && !had.forgot) {
    // 맞는지 물은 것을 그대로 다시 골랐으면 맞다는 뜻이에요
    if (L.oddPick(list, row)) L.pickRow(list, id, choice, 'row');
    closeRow(id);
    return;
  }
  if (group && (!had || had.from === 'pin')) { pickedGroup(id, group, choice, byKey); return; }
  L.pickRow(list, id, choice, 'row');
  sayFollowed();
  const n = L.sameGroup(list, id);
  const all = (scope) => () => L.pickRow(list, id, choice, scope);
  const blanks = L.blanksLike(list, id);
  // 폰클 이름이 거래처마다 다른 폰이면 색을 가르칠 때만 물어요(keeps: false). 이름은 거래처가 정해요
  if (group && office() && (!row.seen.by_supplier || (choice.model && choice.model.keeps === false))) {
    askMore(id, `다음부터도 이 모델로 할까요?${n > 1 ? ` 같은 글 · 바코드가 ${n}대예요.` : ''}`, [[n > 1 ? '이 번호만' : '이번만', null], ...(n > 1 ? [[`이번만 ${n}대`, all('group')]] : []), ['다음부터도', all('always')]]);
  } else if (group && n > 1) {
    askMore(id, `같은 글 · 바코드인 ${n}대도 이 모델로 할까요?`, [['이 번호만', null], [`${n}대 모두`, all('group')]]);
  } else if (blanks.length) {
    askMore(id, `모델 없는 ${L.KIND_TEXT[row.brand][0]} ${blanks.length}대도 이 모델로 할까요?`, [['이 번호만', null], [`${blanks.length}대 모두`, () => L.pickRows(list, blanks, choice)]]);
  } else {
    changed();
    cur.box.focus();
  }
}

/** 줄 아래에서 물어요. then: 답한 뒤에 할 일. */
function askMore(id, text, acts, then = () => { changed(); cur.box.focus(); }) {
  const done = run => {
    if (run) run();
    sayFollowed();
    cur.open = null;
    then();
  };
  const buttons = acts.map(([t, run]) => button(t, {}, () => done(run)));
  const box = h('div', { class: 'row it-ask', role: 'group', 'aria-label': text, on: { keydown: ev => { if (ev.key === 'Escape') { ev.preventDefault(); done(null); } } } }, h('span', {}, text), buttons);
  openUnder(id, box);
  changed();
  buttons[0].focus();
}

// ───────── 이미 확인 대기에 있는 폰에 넣기(3-11) ─────────

const batchHref = batches => (batches.length === 1 ? `#batch/${batches[0]}` : '#pending');

/** 목록 위의 상자: 글에 적힌 것을 확인 대기에 있는 그 폰에 넣을지 물어요. 넣을 것도, 모델을 고르면 넣을 것도 없으면 안 보여요. */
function drawFill() {
  const all = L.fillsOf(S.list, env());
  const { puts: { length: n }, asks } = all;
  const { text, blank, more } = L.fillText(all);
  const going = S.filling ? S.filling.size : 0;
  const href = batchHref(all.batches);
  cur.fill.hidden = !n && !asks;
  patch(cur.fill, [n, text, blank, more, href, going], el => {
    if (cur.fill.hidden) return;
    const go = button(going ? `넣는 중이에요… (${going}대)` : `확인 대기 ${n}대에 넣기`, { id: 'intake-fill-go', class: 'primary', 'data-act': 'fill', disabled: going > 0 }, ev => { if (ev.detail < 2) fillThere(); });
    el.append(...[
      h('p', {}, text), blank && h('p', { class: 'muted' }, h('span', { class: 'it-note warn' }, blank)), more && h('p', { class: 'muted' }, more),
      h('div', { class: 'row' }, n || going ? go : null, h('a', { href, 'data-act': 'fill-batch' }, '묶음 보기')),
    ].filter(Boolean));
  });
}

/** 서버가 안 받은 까닭. body는 보낸 것이에요. */
function fillWhy(e, body) {
  if (L.unsureError(e, 0)) return '답을 못 받았어요. 다시 눌러 주세요. 들어갔더라도 두 번 들어가지 않아요';
  if (e.code === 'bad_carrier') return '안 넣었어요. 이제 못 쓰는 통신사예요. 다시 골라 주세요';
  const [, i, cell] = /^rows\[(\d+)\]\.(\w+)$/.exec(e.field || '') || [];
  return `안 넣었어요. ${e.message}${Object.hasOwn(CELLS, cell || '') && body.rows[i] ? `: ${body.rows[i].number}의 ${CELLS[cell]}` : ''}`;
}

/** 물은 폰들을 목록에서 빼고 나머지만 넣어요. 뺀 폰은 확인 대기에 그대로 있어서, 빼기만 되돌릴 수 있어요. */
function fillRest(ids) {
  const { n, back } = takeOut(ids);
  if (L.fillsOf(S.list, env()).puts.length) { fillThere(() => sayBack(`${n}대는 뺐어요`, '빼기', back)); return; }
  sayBack(`${n}대를 뺐어요. 이제 넣을 폰이 없어요`, '빼기', back);
  changed();
}

/**
 * [확인 대기 n대에 넣기]. 넣은 줄은 목록에서 빠지고 앞의 것은 더 못 되돌려요: 되돌리기가 넣은 줄을 되살리면 안 들어간 줄 알아요. 답을 못 받으면 줄은
 * 그대로예요. 서버가 빈 칸만 채워서 다시 눌러도 괜찮아요. tell: 넣은 말 뒤에 덧붙일 것을 말해요.
 */
async function fillThere(tell = () => {}) {
  if (S.filling) return;
  // 물음이 그대로 떠 있을 때 또 누른 것은 같이 넣으라는 답이에요. [입고 완료]가 묻는 폰들(asked)과는 따로예요
  if (S.say.askedFill) L.answered(S.list, S.say.askedFill);
  const going = L.fillsOf(S.list, env()).puts.map(([row]) => row);
  // 찍은 상품 바코드의 짝이 하나씩 밀렸으면 모델도 옆 상자의 것이에요
  if (going.some(row => row.paired) && askPairs()) return;
  const doubted = L.takeDoubted(S.list, going);
  if (doubted.ids.length) {
    askDoubted(doubted, () => fillRest(doubted.ids), () => { L.answered(S.list, doubted.ids); cur.box.focus(); fillThere(); });
    S.say.askedFill = doubted.ids;
    return;
  }
  const jobs = L.startFill(S.list, env());
  if (!jobs.length) return;
  const g = gen;
  const { ctx } = cur;
  const all = { done: 0, part: 0, todo: 0, kept: 0, clash: 0 };
  const blank = { model: 0, carrier: 0, cost: 0 };
  const batches = new Set();
  let why = '';
  let top = '';
  // 번호를 보는 중에 누른 [입고 완료]도 넣는 사이에 이어서 하지 않아요(go). 다 넣은 뒤에 다시 누르라고 해요
  const wished = Boolean(S.wish);
  S.wish = null;
  S.filling = new Set(jobs.flatMap(({ puts }) => puts.map(x => x.id)));
  say(`확인 대기에 있는 ${S.filling.size}대에 넣고 있어요…`);
  draw();
  for (const { puts, body } of jobs) {
    try {
      const got = L.putFilled(S.list, puts, await api('POST', '/intake/fill', body, { timeoutMs: SEND_MS }).then(r => (g === gen ? r : Promise.reject(r))), env());
      for (const k of Object.keys(all)) all[k] += got[k];
      for (const k of Object.keys(blank)) blank[k] += got.blank[k];
      got.batches.forEach(id => batches.add(id));
      top = got.top || top;
    } catch (e) {
      if (g !== gen) return;
      why = fillWhy(e, body);
      // 통신사 목록이 바뀌었어요: 새로 받아야 못 쓰는 것이 비워져요
      if (e.code === 'bad_carrier') await loadLists({ quiet: true });
      if (g !== gen) return;
      break;
    }
  }
  S.filling = null;
  if (all.done && !why && S.list.rows.length) top = L.ended(S.list, env());
  if (S.lists) L.defaults(S.list, env());
  if (all.done) ctx.refreshTitle();
  const text = [
    all.done && `${all.done}대에 넣었어요`,
    all.kept && `${all.kept}대는 그사이 바뀌어서 안 넣었어요`,
    all.clash && `${all.clash}대는 상자 바코드나 번호가 다른 모델이라 안 넣었어요. 모델을 다시 골라 주세요`,
    all.part && `${all.part}대는 그사이 적힌 칸이 있어서 그 칸은 그대로 뒀어요`,
    L.blankText(blank, true),
    all.todo && `${all.todo}대는 묶음에서 더 볼 것이 있어요. 번호는 아래 [확인할 것]에 적어 뒀어요`,
    top && `위에 적은 ${top}는 안 넣었어요. 묶음에서 적어 주세요`,
    why,
    wished && L.tally(S.list).send > 0 && '새 폰은 아직 안 넣었어요. 목록을 보고 [입고 완료]를 다시 눌러 주세요',
  ].filter(Boolean).join('. ');
  tell();
  const stay = new Set(S.list.rows.map(r => r.id));
  const numbers = serialsOf(going.filter(row => !stay.has(row.id)));
  // 앞의 [입고 완료] 결과 줄에도 [일련번호 복사]가 있어서 치워요: 앞 묶음의 번호를 방금 넣은 것으로 알고 복사해요. 다시 보낼 것이 남았으면 둬요. 뺀 번호의 줄은 여기밖에 없어서 남겨요
  if (numbers && !unsureSends().length && !S.results.some(r => r.tone === 'bad')) S.results = S.results.filter(r => r.tone !== 'ok');
  sayFirst(text, ...(batches.size ? [['묶음 보기', () => cur.ctx.go(batchHref([...batches]))]] : []),
    ...(numbers ? [['일련번호 복사', () => copySerials(numbers, () => cur.root.insertBefore(cur.copyArea, cur.pin))]] : []));
  if (!onScreen()) toast(text);
  changed();
}

// 모델 고정: 뒤에 찍거나 붙인, 제 모델이 없는 번호에 붙어요.

function drawPin() {
  const { pin } = S.list;
  cur.pin.hidden = !pin && !cur.pinBox;
  patch(cur.pin, [pin, cur.pinBox && cur.pinBox.key], el => {
    if (pin) {
      el.append(h('p', { class: 'it-pinned' }, '모델 고정: ', h('b', {}, L.modelLine(pin.model || pin.new_model)), ' ',
        button('✕', { class: 'it-unpin', 'aria-label': '모델 고정 풀기' }, () => {
          L.setPin(S.list, null);
          say('모델 고정을 풀었어요. 이미 붙은 번호는 그대로예요');
          changed();
          cur.box.focus();
        })));
    }
    if (cur.pinBox) el.append(h('p', { class: 'muted' }, '고른 모델은 뒤에 찍거나 붙이는 번호 가운데 모델이 없는 것에 붙어요. Esc를 누르면 닫혀요.'), cur.pinBox.el);
  });
}

/** 고정할 모델을 고르는 칸. found가 있으면 이미 찾아 둔 것이에요. */
function openPin(query, found) {
  const close = () => { cur.pinBox = null; draw(); };
  if (cur.pinBox && !query) { close(); cur.box.focus(); return; }
  // 이름을 찾는 사이에 찍기 시작했으면 커서를 안 가져가요: 가져가면 번호가 두 칸으로 갈라져요
  const free = !query || (document.activeElement === cur.box && !cur.box.value);
  const pick = pickBox({
    candidates: [], suggest: null, split: null, said: query, query, found, first: query ? null : '', canMake: office(), onScan: text => take(text, 'scan'),
    onPick: choice => { cur.pinBox = null; pinTo(choice); cur.box.focus(); }, onClose: () => { close(); cur.box.focus(); },
  });
  cur.pinBox = { key: S.list.seq += 1, el: pick.el };
  draw();
  if (free) pick.input.focus();
}

function pinTo(choice) {
  L.setPin(S.list, choice);
  const kind = L.kindOf(choice.model || choice.new_model);
  // 이름으로 갈래를 모르면 갈래마다 따로 물어요: 한 모델이 아이폰이면서 갤럭시일 수는 없어요
  const asks = Object.keys(L.KIND_TEXT).filter(b => !kind || b === kind).map(b => [b, L.blanksOf(S.list, b)]).filter(([, ids]) => ids.length);
  say(`모델을 고정했어요: ${L.modelLine(choice.model || choice.new_model)}`, ...asks.map(([brand, ids]) => [`모델 없는 ${L.KIND_TEXT[brand][0]} ${ids.length}대에도`, () => {
    L.pickRows(S.list, ids, choice);
    L.setPin(S.list, choice, brand);
    say([`${ids.length}대에도 붙였어요`, followedText()].filter(Boolean).join(' · '));
    changed();
    cur.box.focus();
  }]));
  changed();
}

/** 번호 없이 모델 이름만 적은 한 줄: 하나로 정해지면 고정하고, 아니면 고르게 해요('프로'를 치면 '프로맥스'도 찾아져요). 비우거나 사람이 바뀌면 S.waiting이 새것이 되어, 늦게 온 답은 버려요. */
async function pinByText(text) {
  if (L.personal(text)) { say('폰 번호도 모델 이름도 아니에요. 손님 정보는 여기에 넣지 말아 주세요'); return; }
  const { waiting } = S;
  say('모델을 찾고 있어요…');
  let found = [];
  let why = '번호도 없고 맞는 모델이 없어요. 다시 찾아 주세요';
  try {
    found = await findModels(text);
  } catch (e) {
    why = `모델을 못 찾아봤어요. ${e.message}`;
  }
  if (S.waiting !== waiting) return;
  const one = L.exactModel(text, found);
  if (one) { pinTo({ model: one }); return; }
  const away = !onScreen();
  // 다른 화면에 가 있어요: 돌아오면 큰 칸에 친 글이 있어서 Enter만 다시 누르면 돼요
  if (away) cur.box.value ||= text;
  // [모델 고정]에서 따로 고르고 있으면 그 칸을 그대로 둬요
  if (away || (cur.pinBox && cur.pinBox.el.contains(document.activeElement))) { say(''); return; }
  openPin(text, found);
  say(found.length ? '어느 모델인지 골라 주세요. 그 뒤에 찍는 번호에 붙어요' : why);
}

/** 상품 바코드를 찍은 차례만으로는 몰라서 물을 것: [{text, ids, acts}]. 답하거나 넣을 때까지 남아요. */
function pairAsks() {
  const { list } = S;
  const act = (text, run, said) => [text, () => { run(); say(said); changed(); cur.box.focus(); }];
  const asks = L.shared(list).map(({ last, rows }) => {
    const numbers = rows.map(r => r.number);
    const left = rows.some(r => last.endsWith(`:${r.number}`));
    return {
      ids: rows.map(r => r.id),
      text: `상품 바코드 하나를 앞의 ${rows.length}대에 붙였어요(${numbers.length > 3 ? `${numbers[0]} … ${numbers.at(-1)}` : numbers.join(' · ')})`,
      acts: [act('마지막 번호에만', () => L.onlyLast(list, last), left ? `상품 바코드를 ${numbers.at(-1)}에만 남겼어요` : '앞의 번호에서 상품 바코드를 뗐어요')],
    };
  });
  const settle = (text, missed, said) => act(text, () => L.settlePairs(list, missed), said);
  const again = '짝을 다시 맞췄어요';
  const turned = settle('상품 바코드를 먼저 찍고 있어요', false, again);
  // 어느 상자의 것인지는 화면만 보고 몰라도, 어느 것을 먼저 찍는지는 찍는 사람이 알아요
  const habit = (unit, ean) => [settle('번호를 먼저 찍어요', true, unit), settle('상품 바코드를 먼저 찍어요', false, ean)];
  const ask = {
    turn: () => ['상품 바코드가 잇달아 찍혀서 그 뒤의 짝을 몰라요', [settle('번호를 하나 빠뜨렸어요', true, `${again}. 빠뜨린 상자의 번호와 상품 바코드를 찍어 주세요`), turned]],
    twice: () => ['같은 상품 바코드가 두 번 찍혀서 그 뒤의 짝을 몰라요', [settle('두 번 찍었거나 번호를 빠뜨렸어요', true, `${again}. 빠뜨린 상자가 있으면 그 번호와 상품 바코드를 찍어 주세요`), turned]],
    maybe: () => ['첫 상품 바코드가 어느 번호의 것인지 몰라요. 상자마다 어느 것을 먼저 찍어요?', habit(again, again)],
    spare: () => ['번호 없이 남은 상품 바코드가 있어서 앞의 짝을 몰라요. 상자마다 어느 것을 먼저 찍었어요?', habit(`${again}. 번호를 못 찍은 상자가 있으면 그 번호와 상품 바코드를 찍어 주세요`, '마지막 상자의 번호를 찍어 주세요. 나머지 짝은 그대로예요')],
    bare: () => ['마지막 번호에 상품 바코드가 없어서 앞의 짝을 몰라요. 상자마다 어느 것을 먼저 찍었어요?', habit('짝은 그대로예요. 마지막 번호의 상품 바코드를 찍어 주세요', `${again}. 첫 번호의 모델을 골라 주세요`)],
  }[L.pairAsk(list)];
  if (!ask) return asks;
  const [text, acts] = ask();
  const papers = L.waybills(list).map(gtin => [gtin, L.waybillOf(list, gtin)]);
  asks.push({ text, acts: [...acts, ...papers.map(([gtin, digits]) => asTracking(papers.length > 1 ? `송장 바코드였어요: ${digits}` : '송장 바코드였어요(운송장 번호로)', digits, gtin))] });
  return asks;
}

/** 이미 있는 번호에 다르게 적힌 글을 붙였을 때 누르는 단추. */
const TAKE_NEW = ['새 값으로 바꾸기', () => {
  doBack('바꾼 값', () => L.takeChanged(S.list, r => !locks(r)), n => (n ? `${n}대를 새로 붙인 글대로 바꿨어요` : S.filling ? '넣는 중인 폰은 못 바꿔요. 다 넣으면 무엇이 다른지 아래에 적어 둘게요' : '바꿀 것이 없어요'));
  cur.box.focus();
}];

/** 목록에 없는 거래처 이름 가운데 비슷한 거래처가 있는 것들의 물음: [{name, text, acts}]. */
function supplierAsks() {
  const { list } = S;
  return L.likeSuppliers(list, env()).map(({ name, like }) => ({
    name,
    text: `거래처 '${name}'은(는) 목록에 없어요. 비슷한 거래처로 바꿀까요?`,
    acts: [
      ...like.map(s => [`${s.name}(으)로 바꾸기`, () => { doBack('거래처', () => L.takeSupplier(list, name, s.supplier_id), () => `거래처를 ${s.name}(으)로 바꿨어요`); cur.box.focus(); }]),
      ['새 거래처로 넣기', () => { L.newSupplier(list, name); say(`'${name}'을(를) 새 거래처로 넣을게요`); changed(); cur.box.focus(); }],
    ],
  }));
}

/** 목록에서 저절로 나오는 물음과 알림 [{text, acts}]: 답하거나 풀릴 때까지 있어요. */
function openAsks() {
  const { list } = S;
  const asks = pairAsks();
  const differ = L.changedText(list);
  if (differ) asks.push({ text: `${differ}. 앞의 값을 그대로 뒀어요`, acts: [TAKE_NEW, ['앞의 값 그대로', () => { doBack('그대로 둔 값', () => L.keepChanged(list), n => `앞의 값을 그대로 뒀어요${n ? '. 새 글의 입고가는 안 넣었어요' : ''}`); cur.box.focus(); }]] });
  // 이름을 적는 중에는 안 물어요: 한 글자 칠 때마다 물음이 나왔다 없어져요
  if (document.activeElement !== cur.supplierName) asks.push(...supplierAsks());
  const lost = L.trackingLost(list, env());
  for (const { text, at, next } of L.looseTrackings(list, env())) {
    const name = naming([at, next]);
    const put = (g, said) => () => { doBack('운송장 번호', () => L.moveTracking(list, text, g.key, env()), () => said); cur.box.focus(); };
    asks.push({
      text: `운송장 번호 ${text}은(는) ${name(at)} 것으로 뒀어요. 바로 뒤에 넣은 ${name(next)} 것이면 바꿔 주세요`,
      acts: [[`${name(next)} 것으로`, put(next, `운송장 번호를 ${name(next)} 것으로 옮겼어요`)], [`${name(at)} 것이 맞아요`, put(at, `그대로 ${name(at)} 것이에요`)]],
    });
  }
  if (lost.length) asks.push({ text: `운송장 번호 ${lost.length}개가 칸(40자)에 안 들어가서 빠져요: ${lost.join(', ')}`, acts: [['비고에 적기', () => { doBack('비고', () => L.trackingToNote(list, env()), () => '비고에 적었어요'); cur.box.focus(); }]] });
  return asks;
}

function drawBad() {
  const { bad } = S.list;
  const tips = L.tipsOf(S.list, env());
  const kept = S.kept.reduce((n, photos) => n + photos.length, 0);
  const asks = openAsks();
  // 목록이 길면 이 칸이 화면 아래로 밀려서, 늘 보이는 아래 줄에서도 알려요
  const rest = tips.length + asks.length + (kept ? 1 : 0);
  cur.bad.hidden = cur.badGo.hidden = !bad.length && !rest;
  cur.badGo.textContent = [bad.length ? `못 읽은 줄 ${bad.length}개` : '', rest ? `확인할 것 ${rest}개` : ''].filter(Boolean).join(' · ');
  patch(cur.bad, [bad, tips, kept, asks], el => {
    if (cur.bad.hidden) return;
    const dropKept = () => {
      const had = S.kept;
      S.kept = [];
      sayBack(`사진 ${kept}장을 지웠어요`, '지운 사진', () => { S.kept = [...had, ...S.kept]; });
      changed();
    };
    // 지운 글은 되풀이하지 않아요: 손님 값이 든 줄일 수 있어요
    const drop = (id, i, what) => button('지우기', { class: 'link', 'data-act': `drop${i}` }, () => doBack(`지운 ${what}`, () => L.dropBad(S.list, id), () => `${what} 하나를 지웠어요`));
    const dropAll = () => {
      doBack('지운 줄들', () => Object.assign(S.list, { bad: [], tips: [] }), () => '못 읽은 줄과 알림을 모두 지웠어요');
      cur.box.focus();
    };
    el.append(
      h('div', { class: 'row' }, h('h3', {}, bad.length ? `못 읽은 줄 ${bad.length}개` : '확인해 주세요'),
        bad.length + tips.length > 1 ? button('모두 지우기', { class: 'link', 'data-act': 'dropall' }, dropAll) : null),
      h('ul', {},
        kept ? h('li', {}, h('span', {}, `사진 ${kept}장의 번호를 아직 못 알아봤어요`), ' ',
          button('다시', { class: 'link', 'data-act': 'kept' }, askKept), ' ', button('지우기', { class: 'link', 'data-act': 'unkept' }, dropKept)) : null,
        asks.map((a, i) => h('li', {}, h('span', {}, a.text), a.acts.flatMap(([text, run], k) => [' ', button(text, { class: 'link', 'data-act': `pair${i}${k}` }, run)]))),
        tips.map((t, i) => h('li', {}, h('span', {}, t.file ? `${t.file}: ${t.text}` : t.text), ' ',
          t.batch && [h('a', { class: 'link', href: batchHref([t.batch].flat()), 'data-act': `tip${i}` }, '묶음 보기'), ' '], drop(t.id, i, '알림'))),
        bad.map((b, i) => h('li', {}, h('span', { class: 'it-line' }, b.text), h('b', {}, BAD_TEXT[b.why] || BAD_TEXT.none), ' ',
          !NO_FIX.includes(b.why) && button('고치기', { class: 'link', 'data-act': `fix${i}` }, () => {
            L.fixBad(S.list, b.id);
            cur.box.value = cur.box.value.trim() ? `${cur.box.value}\n${b.text}` : b.text;
            changed();
            cur.box.focus();
          }), ' ', drop(b.id, tips.length + i, '못 읽은 줄')))));
  });
}

// ───────── 일련번호만 모음 ─────────

/** 그 줄들의 일련번호만, 한 줄에 하나씩: 폰클 · 시트 · 카톡에 그대로 붙여요. */
const serialsOf = rows => rows.map(r => r.number).join('\n');

/**
 * 일련번호를 복사하고 말해요. 다음에 찍는 것이 누른 단추로 가지 않게 커서는 큰 칸으로 돌려요(복사가 막혀 글을 골라 둔 때는 그대로). show: 복사가
 * 막혔을 때의 글을 누른 단추 곁에 둬요. 모음 칸 아래고, 넣은 뒤라 모음 칸이 없으면 결과 칸 아래예요.
 */
async function copySerials(text, show = () => (cur.serials.hidden ? cur.result : cur.serials).append(cur.copyArea)) {
  show();
  await copyOut(text, cur.copyArea, '일련번호', n => `일련번호 ${n}개를 복사했어요${zeroNote(text)}`);
  if (onScreen() && !cur.copyArea.children.length) cur.box.focus();
}

function drawSerials() {
  const n = S.list.rows.length;
  const text = serialsOf(S.list.rows);
  cur.serials.hidden = cur.copy.hidden = !n;
  if (cur.serialText.textContent === text) return;
  cur.serialText.textContent = text;
  cur.serialHead.textContent = `일련번호만 모음 ${n}개`;
  cur.copy.textContent = `일련번호 ${n}개 복사`;
  clear(cur.copyArea);
}

// ───────── 아래 줄 ─────────

const unsureSends = () => S.list.sends.filter(s => s.state === 'unsure');
const count = sends => sends.reduce((n, s) => n + s.count, 0);
const sendText = s => `${s.supplierName} ${s.count}대${s.placeName ? ` · ${s.placeName}` : ''}`;
/** 서버의 답이 말하는 묶음의 지금. 다시 보내 받은 답이면 그사이 다른 분이 이미 확인하거나 반려했을 수도 있어요. */
function stateText(r) {
  if (r.state === 'confirmed') return '이미 확인돼서 재고가 됐어요';
  if (r.state === 'rejected') return `그사이 반려됐어요. ${office() ? '까닭을 봐 주세요' : '까닭은 개통실에 물어봐 주세요'}`;
  const mine = r.can_confirm === false ? ' 내가 넣은 묶음이라 다른 개통실 분이나 관리자가 [확인]해요' : '';
  return `확인 대기에 들어갔어요.${office() ? mine : ' 개통실이 확인하면 재고가 돼요'}`;
}

/** 묶음들의 이름을 적는 일: 매장이 섞였으면 매장까지 적어요. */
function naming(parts) {
  const places = new Set(parts.map(p => p.placeName)).size > 1;
  return p => `${p.supplierName || '거래처 없음'}${places ? ` · ${p.placeName || '매장 없음'}` : ''}`;
}

/** 이번에 뺀 번호들을 서버가 말한 까닭마다 묶은 글. most대까지만 번호를 적어요. */
function goneText(gone, most) {
  const by = new Map();
  for (const { number, why } of gone.slice(0, most)) by.set(why, [...(by.get(why) || []), number]);
  const bits = [...by].map(([why, numbers]) => `${numbers.join(', ')} — ${why}`);
  return `뺀 번호 ${gone.length}대: ${[...bits, ...(gone.length > most ? [`그 밖에 ${gone.length - most}대`] : [])].join(' / ')}`;
}

/** 보낸 결과들. 그 뒤에 다음 것을 넣기 시작했으면 잘 들어간 것은 한 줄로 접어요: 아래 막대가 목록을 가리지 않게요. */
function results() {
  const done = S.results.filter(r => r.tone === 'ok');
  if (S.sending || !done.length || !S.list.rows.some(r => r.id > S.readTo)) return S.results;
  return [{ tone: 'ok', fold: true, text: `앞에서 ${done.length > 1 ? `${done.length}묶음 ` : ''}${count(done)}대를 넣었어요` }, ...S.results.filter(r => r.tone !== 'ok')];
}

function drawBar() {
  const { on, done, total } = S.shots;
  cur.photo.textContent = on ? `사진 읽는 중 ${done}/${total}` : '사진으로 입고';
  const sum = L.tally(S.list);
  const unsure = unsureSends();
  cur.go.textContent = S.sending ? `넣는 중이에요… (${count(S.list.sends)}대)` : unsure.length ? `다시 보내기 (${count(unsure)}대)` : sum.send ? `입고 완료 (${sum.send}대)` : '입고 완료';
  cur.go.disabled = S.sending || (!sum.send && !unsure.length);
  cur.out.textContent = sum.outText;
  // 목록이 길면 노란 글이 화면 밖에 있어요. 막지는 않고 몇 대인지 늘 보여 줘요
  cur.yellow.hidden = !cur.yellows.length;
  cur.yellowText.textContent = `노란 글 ${cur.yellows.length}대`;
  if (cur.status.textContent !== sayText()) cur.status.textContent = sayText();
  const parts = L.batchesOf(S.list, env());
  cur.parts.hidden = parts.length < 2;
  const name = naming(parts);
  const trackings = new Set(parts.map(p => p.tracking)).size > 1;
  cur.parts.textContent = cur.parts.hidden ? '' : `묶음 ${parts.length}개로 들어가요: ${parts.map(p => `${name(p)} ${p.count}대${trackings ? `(운송장 ${p.tracking || '없음'})` : ''}`).join(' / ')}`;
  // 답을 못 받은 묶음은 새로 고쳐도 남아서, 결과가 아니라 목록에서 봐요
  const lines = [...results(), ...(S.sending ? [] : unsure).map(s => ({ tone: 'bad', back: s.tries > 1 && s.batch_id, text: `${sendText(s)} — 답을 못 받았어요. 들어갔을 수도 있어서 같은 것을 다시 보내야 해요(두 번 들어가지 않아요)` }))];
  cur.result.hidden = !lines.length;
  patch(cur.result, [lines, sum.send], el => {
    for (const r of lines) {
      el.append(h('p', { class: `notice ${r.tone}` }, r.open ? r.all : r.text, ' ',
        r.batch && office() ? h('a', { href: `#batch/${r.batch}` }, r.can ? '묶음 보고 확인하기' : '묶음 보기') : null,
        r.serials ? [office() ? ' ' : null, button('일련번호 복사', { class: 'link', 'data-act': `copy${r.batch}` }, () => copySerials(r.serials))] : null,
        r.fold ? button('자세히', { class: 'link', 'data-act': 'unfold' }, () => { S.readTo = S.list.seq; draw(); }) : null,
        r.all && !r.open ? button('모두 보기', { class: 'link', 'data-act': 'all' }, () => { r.open = true; draw(); }) : null,
        r.again && sum.send ? button(`나머지 ${sum.send}대 넣기`, { 'data-act': 'rest' }, go) : null,
        r.back ? button('목록으로 돌려놓기', {}, () => {
          L.giveBack(S.list, r.back);
          say('목록으로 돌려놨어요. 이미 들어간 번호면 재고에 있다고 나와요');
          changed();
          cur.box.focus();
        }) : null));
    }
  });
}

function drawLists() {
  const el = cur.lists;
  el.hidden = !S.listsErr;
  patch(el, [S.listsErr, S.loading], () => {
    if (S.listsErr) el.append(`${NO_LISTS}. ${S.listsErr} `, button(S.loading ? '받는 중이에요…' : '다시 받기', { disabled: S.loading, 'data-act': 'lists' }, loadLists));
  });
}

function draw() {
  save();
  if (!onScreen()) return;
  const was = cur.root.contains(document.activeElement) ? document.activeElement : null;
  // 찍기를 멈추고 다른 것을 만지면 목록은 처음 높이예요(showShot)
  if (was !== cur.box) { cur.shot = null; setHigh(''); }
  drawLists();
  drawPin();
  drawHead();
  drawFill();
  drawGroups();
  drawRows();
  drawBad();
  drawSerials();
  drawBar();
  // 커서가 있던 단추나 칸이 없어지거나 잠기거나 숨었으면 큰 칸으로 와요
  const at = document.activeElement;
  if (!was || (cur.root.contains(at) && !at.disabled && !at.closest('[hidden]'))) return;
  bringScan(was);
  cur.box.focus();
}

/** 찍는 도중에 그 칸이 없어졌으면 찍던 글자도 큰 칸 끝으로 가져와요: 번호가 두 칸으로 갈라지지 않게요. */
function bringScan(el) {
  const at = el.meter ? el.meter.pass(keys, cur.box.value.length) : null;
  if (at === null) return;
  cur.box.value += cutScan(el, at);
  if (el.onText) el.onText(el.value);
}

/** 목록이 바뀐 뒤: 다시 그리고, 아직 안 물은 줄을 물어요. */
function changed() {
  L.askMoved(S.list, env());
  draw();
  look();
}

const rowAt = id => (onScreen() ? cur.rows.querySelector(`tr[data-row="${id}"]`) : null);

/** 목록 칸의 가장 큰 높이. ''이면 처음 높이예요(style.css). */
const setHigh = px => { cur.scroll.style.maxHeight = px; };

/** 목록 칸 안에서만 굴려요: 큰 칸은 늘 그대로 보여요. */
function roll(tr) {
  const box = cur.scroll;
  const top = tr.offsetTop;
  const head = cur.rows.offsetTop;
  if (top - head < box.scrollTop) box.scrollTop = top - head;
  else if (top + tr.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + tr.offsetHeight - box.clientHeight;
}

/** 그 줄이 보이게 해요. */
function show(id) {
  const tr = rowAt(id);
  if (!tr) return;
  cur.shot = null;
  setHigh('');
  roll(tr);
}

/**
 * 방금 찍은 줄이나 넣기 전에 물은 줄이 보이게 해요. [골라 주세요]가 길면 목록이 아래 띠 밑으로 내려가 있어요. 화면을 굴리면 찍을 때마다 큰 칸이 오르내려서, 목록을 띠 위까지로
 * 줄여요. 세 줄도 안 남으면 고를 것을 한 가지만 펴고(고르면 다음 것이 올라와요), 그래도 한 줄이 안 남으면 모두 접어요. 답이 와서 고를 것이 생기면 또 밀려서,
 * 그때 한 번 더 불러요(cur.shot).
 */
function showShot(id) {
  show(id);
  const tr = rowAt(id);
  if (!tr || document.activeElement !== cur.box) return;
  cur.shot = id;
  const top = el => el.getBoundingClientRect().top;
  if (tr.getBoundingClientRect().bottom <= top(cur.bar)) return;
  const room = () => Math.floor(top(cur.bar) - top(cur.scroll)) - BAR_GAP;
  const rows = n => cur.rows.offsetTop + n * tr.offsetHeight;
  for (const [most, need] of [[1, 3], [0, 1]]) {
    if (room() >= rows(need)) break;
    Object.assign(cur, { most, allGroups: false });
    drawGroups();
  }
  if (room() < rows(1)) return;
  setHigh(`${room()}px`);
  roll(tr);
}

/** 노란 글이 있는 다음 줄로 가요. 끝까지 봤으면 처음부터예요. 목록이 창 밖이나 아래 띠 밑에 있으면 창도 굴려요. */
function nextYellow() {
  const id = cur.yellows.find(x => x > cur.yellowAt) ?? cur.yellows[0];
  cur.yellowAt = id;
  show(id);
  const tr = rowAt(id);
  const { top, bottom } = tr.getBoundingClientRect();
  if (top < 0 || bottom > cur.bar.getBoundingClientRect().top) tr.scrollIntoView({ block: 'center' });
  flash(id);
}

function flash(id) {
  const tr = rowAt(id);
  if (!tr) return;
  tr.classList.remove('flash');
  void tr.offsetWidth;
  tr.classList.add('flash');
  setTimeout(() => tr.classList.remove('flash'), FLASH_MS);
}

// ───────── 서버에 묻기 ─────────

/** quiet: 넣은 뒤에 새로 확인된 것(거래처의 평소 통신사 · 새 거래처)을 알려고 받아요. 못 받아도 앞에 받은 것으로 할 수 있어서 말하지 않아요. */
async function loadLists({ quiet = false } = {}) {
  // 처음 목록이 아직 오는 중이면 그것을 써요: 버리고 다시 받다가 못 받으면 목록도 [다시 받기]도 없어요
  if (quiet && S.loading && !S.lists) return;
  const g = gen;
  // 앞에 부른 것의 늦은 답이나 실패가 새로 받은 목록을 덮지 않게, 마지막에 부른 것만 써요
  const n = S.asked += 1;
  const old = () => g !== gen || n !== S.asked;
  S.listsAt = Date.now();
  S.loading = true;
  draw();
  try {
    const got = await api('GET', '/intake/lists', undefined, { timeoutMs: LISTS_MS });
    if (old()) return;
    S.lists = got;
    S.listsErr = '';
    L.defaults(S.list, env());
    if (onScreen()) sayFollowed();
  } catch (e) {
    if (old()) return;
    if (!quiet) S.listsErr = e.message;
  }
  S.loading = false;
  drain();
  changed();
}

/** 새로 넣기 시작하는데 화면을 열어 둔 지 오래됐으면, 그사이 확인된 것도 알게 목록을 다시 받아요. 넣던 중에는 위 칸의 처음 값이 바뀌지 않게 안 받아요. */
function freshen() {
  if (S.lists && !S.list.rows.length && Date.now() - S.listsAt > LISTS_OLD_MS) loadLists({ quiet: true });
}

/** 지난번에 넣은 묶음(last)의 지금을 서버가 말해 주면 따라가요: 개통실이 고쳤거나 반려했을 수 있어요. 보고 있던 통신사가 바뀌면 말해요. */
function followLast(last, now) {
  if (!last || !last.batch_id || now === undefined) return;
  const next = L.lastNow(S.list, last, now);
  if (next === last) return;
  if (S.last === last) {
    S.last = next;
    keep(pc, LAST_KEY + S.who, JSON.stringify(next));
  }
  if (onScreen()) sayFollowed();
}

/** "넣었어요"라고 한 번호가 못 넣는 것으로 밝혀지면 바꿔 말하고, 그사이 다른 말을 했으면 뒤에 붙여요([되돌리기] 같은 단추는 그대로 둬요). */
function sayOut(out) {
  if (!out.length) return;
  // 상자가 넣을지 묻는 확인 대기의 폰은 못 넣는 것이 아니에요. 다 찬 폰은 묶음에서 할 일만 남았어요
  const of = L.carriersOf(S.list, env());
  const there = out.filter(r => L.fillOf(S.list, r, of));
  const full = out.filter(r => L.isFull(S.list, r, env()));
  const no = out.filter(r => !there.includes(r) && !full.includes(r));
  const who = rows => (rows.length > 1 ? `${rows.length}대는` : `${rows[0].number}은(는)`);
  const whyNot = r => { const [red, note] = L.notesOf(S.list, r, env()); return ((L.thereOf(r) && note) || red).text; };
  const why = [
    there.length && `${who(there)} 이미 확인 대기에 있어요`,
    full.length && `${who(full)} 모델 · 통신사 · 입고가가 이미 다 들어 있어요. [묶음 보기]에서 [확인]해 주세요`,
    no.length && `${who(no)} 못 넣어요${no.length > 1 ? '. 까닭은 목록에 있어요' : `: ${whyNot(no[0])}`}`,
  ].filter(Boolean).join(' · ');
  const { text, of: last, acts, yellow, asked, askedFill } = S.say;
  const wrong = !text || out.some(r => r.number === last);
  const batches = [...new Set(full.map(r => L.thereOf(r).batch_id))];
  say(wrong ? why : `${text} · ${why}`, ...(full.length ? [['묶음 보기', () => cur.ctx.go(batchHref(batches))]] : []), ...acts);
  if (!wrong) Object.assign(S.say, { of: last, yellow, asked, askedFill });
}

/** 새 줄을 서버에 물어요(3-4). 한 번에 하나만 묻고, 그사이 온 줄은 답을 받은 뒤 한꺼번에 물어요. */
async function look() {
  if (S.looking || !S.lists) return;
  const job = L.takeAsk(S.list, env());
  if (!job) return;
  const g = gen;
  const { last } = S;
  S.looking = true;
  try {
    const got = await api('POST', '/intake/read', last && last.batch_id ? { ...job.body, last: last.batch_id } : job.body, { timeoutMs: READ_MS });
    if (g !== gen) return;
    followLast(last, got.last);
    const out = L.putSeen(S.list, job, got);
    // 찍는 사람은 화면을 안 봐요: 넣었다고 한 번호가 못 넣는 것이었으면 소리로도 알려요
    if (out.some(r => r.via === 'scan')) buzz();
    sayOut(out);
  } catch {
    if (g !== gen) return;
    L.askFailed(S.list, job);
  }
  S.looking = false;
  changed();
  if (onScreen() && cur.shot) showShot(cur.shot);
  goOn();
}

// ───────── 붙이기 · 찍기 ─────────

/** 글 하나를 읽어요. how: 'paste' 붙임 · 'typed' 손으로 침 · 'scan' 찍개. 목록을 받기 전이면 받은 뒤에 차례대로 읽어요. */
function take(text, how) {
  freshen();
  const wait = !S.lists || S.draining;
  S.waiting.push([text, how, wait ? L.keepable(text, !office()) : null]);
  if (wait) save();
  if (S.lists) { drain(); return; }
  say(S.listsErr ? '목록을 받은 뒤에 읽을게요. [다시 받기]를 눌러 주세요' : '목록을 받는 중이에요. 곧 읽을게요');
}

/** 기다리던 글을 차례대로 읽어요. 모델 이름을 찾는 동안 찍은 것은 그 모델이 정해진 뒤에 읽어요(고정이 그 번호부터 붙게). */
async function drain() {
  if (S.draining) return;
  const g = gen;
  S.draining = true;
  while (S.lists && S.waiting.length) {
    const [text, how] = S.waiting.shift();
    try {
      const later = readText(text, how);
      if (later) await later;
    } catch {
      if (g !== gen) return;
      say(`이 글은 읽지 못했어요: ${String(text).slice(0, 60)}`);
    }
    if (g !== gen) return;
  }
  S.draining = false;
}

function readText(text, how) {
  // 적어 뒀던 것은 이미 읽어 낸 것이에요(L.keepable)
  if (typeof text !== 'string') return readLines(text, how, []);
  const lines = text.split(/\r\n?|\n/).filter(x => x.trim());
  const hit = lines.length === 1 ? scan(lines[0]) : null;
  if (how === 'scan' && lines.length === 1 && gluedScan(lines[0])) readGlued(lines[0].trim());
  else if (hit && hit.kind === 'skip') readSkip(hit, lines[0].trim(), how);
  else if (hit && hit.kind === 'ean') readEan(hit.gtin, how);
  else if (hit && how !== 'paste') readUnit(hit, how === 'scan' || hit.raw ? 'scan' : 'typed');
  else return readLines(text, how, lines);
  return null;
}

/** 이어 찍은 둘이 한 덩어리로 붙어서 못 나눈 글이에요. 어느 것들인지 보이게 못 읽은 줄에도 둬요. */
function readGlued(text) {
  buzz();
  L.scanOther(S.list);
  L.addBad(S.list, text, 'glued');
  say(GLUED);
  changed();
}

function readSkip(hit, digits, how) {
  if (how === 'scan') buzz();
  // 택배 상자의 송장 바코드를 찍은 것일 수 있어요. 그것 말고는 번호 자리에 잘못 찍은 것이라, 이어 오는 상품 바코드가 다음 번호에 안 붙게 해요
  const waybill = /^\d{10,14}$/.test(digits);
  if (how !== 'paste' && !waybill) { L.scanOther(S.list); changed(); }
  if (hit.why === 'imei') { say('IMEI는 넣지 않아요'); return; }
  say(`폰 번호가 아니라서 넣지 않았어요: ${digits}`, ...(waybill ? [asTracking('운송장 번호로', digits)] : []));
}

/** 따로 온 운송장 번호 하나를 넣고 말해요. gtin: 상품 바코드로 읽혔던 것이면 짝에서도 빼요. */
function putTracking(text, gtin = null) {
  const { out, token } = L.track(S.list, () => {
    if (gtin) L.dropEan(S.list, gtin);
    return L.addTracking(S.list, text, env());
  });
  sayTracking([text], out, token);
  changed();
}

/** 찍은 송장 바코드를 운송장 번호로 넣는 단추. */
const asTracking = (label, digits, gtin = null) => [label, () => { putTracking(digits, gtin); cur.box.focus(); }];

/**
 * 운송장 번호(texts, 한 글에 여럿일 수 있어요)를 더한 뒤의 말(L.addTracking이 준 것으로). 거래처나 매장이 섞였으면 어느 묶음에 넣었는지 말하고 옮길 수 있어요. 앞의 것이 지난 택배의
 * 것이면 이번 것만 남길 수 있어요.
 */
function sayTracking(texts, { n, at, others }, token) {
  const now = texts.length;
  const name = naming([...(at ? [at] : []), ...others]);
  const act = (label, run, said) => [label, () => { doBack('운송장 번호', run, () => said); cur.box.focus(); }];
  const said = `운송장 번호${n <= now && now > 1 ? ` ${now}개` : ''}를 ${at ? `${name(at)} 것으로 ` : ''}${n > now ? `더 넣었어요 · 모두 ${n}개` : '넣었어요'}`;
  sayBack(token ? said : '이미 있는 운송장 번호예요', '운송장 번호', token,
    ...others.slice(-3).map(g => act(`${name(g)} 것으로`, () => texts.forEach(t => L.moveTracking(S.list, t, g.key, env())), `운송장 번호를 ${name(g)} 것으로 옮겼어요`)),
    ...(n > now ? [act(now > 1 ? '이 번호들만 남기기' : '이 번호만 남기기', () => L.onlyTracking(S.list, ...texts), now > 1 ? `운송장 번호를 이번 것 ${now}개만 남겼어요` : '운송장 번호를 하나만 남겼어요')] : []));
}

const RESCAN = '바꾸려면 그 줄을 빼고 다시 찍어 주세요';

/** 이번에 찍은 것 때문에 짝이 바뀌었거나 모르게 된 앞의 번호들. */
function movedText(ids) {
  const rows = ids.map(rowOf).filter(Boolean);
  const text = (list, end) => (list.length ? ` · ${list.length > 1 ? `앞의 ${list.length}대` : list[0].number}의 상품 바코드${end}` : '');
  return text(rows.filter(r => r.gtin), '를 다시 맞췄어요') + text(rows.filter(r => !r.gtin), '는 이제 몰라요');
}

/**
 * 끝 글쇠 없이 저절로 넣은 글(text)이 긴 바코드의 앞부분이었어요(그 뒤에 more가 이어 왔어요). 방금 그것으로 넣은 줄이거나 아직 읽기를 기다리는
 * 글이면 빼고 참이에요. 큰 칸에 남은 more도 지워요. next: 그 뒤에 다음 것까지 와 있어요(곧 그것의 말이 떠서, 뺀 말은 알림으로도 남겨요).
 */
export function intakeTorn(text, more, next = false) {
  if (!next) {
    if (cur.box.value.endsWith(more)) cur.box.value = cur.box.value.slice(0, -more.length);
    keys.reset();
  }
  const { number } = scan(text) || {};
  const [said, how] = S.waiting.at(-1) || [];
  const row = S.newest && S.newest.number === number ? rowOf(S.newest.id) : null;
  if (number && how === 'scan' && (scan(said) || {}).number === number) {
    S.waiting.pop();
    save();
  } else if (!row || !L.removeRow(S.list, row.id)) return false;
  if (next) L.addTip(S.list, `${number}은(는) 덜 읽힌 번호라 뺐어요. 그 바코드를 다시 찍어 주세요`);
  say(`${TORN} · ${number}은(는) 뺐어요`);
  changed();
  return true;
}

function readUnit(hit, via) {
  const r = L.scanUnit(S.list, hit, via, env());
  S.newest = via === 'scan' && r.what === 'new' ? { id: r.id, number: hit.number } : null;
  if (via === 'scan' && r.what !== 'new') buzz();
  if (r.what === 'full') {
    L.addBad(S.list, hit.number, 'full');
    say(`한 번에 ${L.LIST_MAX}대까지예요. 이것부터 넣은 다음에 이어서 찍어 주세요`);
    changed();
    return;
  }
  const had = `이미 목록에 있어요: ${hit.number}${r.clash ? `. 다른 상품 바코드가 붙어 있어요. ${RESCAN}` : ''}`;
  const [to, acts] = whereTo(r.what === 'new' ? [r.id] : []);
  say((r.what === 'new' ? `${hit.number} 넣었어요 · 모두 ${S.list.rows.length}대${to}` : had) + movedText(r.moved), ...acts);
  if (r.what === 'new') S.say.of = hit.number;
  changed();
  showShot(r.id);
  if (r.what !== 'new') flash(r.id);
}

function readEan(gtin, how) {
  const r = L.scanEan(S.list, gtin);
  if (how === 'scan' && !['hold', 'maybe', 'pair'].includes(r.what)) buzz();
  const who = r.ids.length === 1 ? rowOf(r.ids[0]).number : `앞의 ${r.ids.length}대`;
  const asks = pairAsks();
  const ask = r.what === 'doubt' ? asks.at(-1) : r.what === 'pair' && asks.find(a => a.ids && a.ids.includes(r.ids[0]));
  // 운송장 번호는 열에 하나가 상품 바코드로 읽혀요. 짝을 묻는 말에는 그 단추가 이미 있어요
  const paper = r.what === 'doubt' ? '' : L.waybillOf(S.list, gtin);
  say({
    hold: '상품 바코드를 읽었어요. 다음에 찍는 번호에 붙어요',
    maybe: '상품 바코드를 읽었어요. 앞 상자의 것인지 다음 번호의 것인지는 아직 몰라요',
    pair: `${who}에 상품 바코드를 붙였어요`,
    doubt: '상품 바코드가 잇달아 찍혀서 짝을 모르겠어요',
    again: '앞에서 찍은 상품 바코드예요',
    has: `${who}에는 다른 상품 바코드가 붙어 있어요. ${RESCAN}`,
    lost: '번호를 못 읽은 상자의 상품 바코드예요. 그 상자의 번호와 상품 바코드를 다시 찍어 주세요',
    past: '목록에 없는 번호의 상품 바코드예요. 앞에서 넣었거나 뺀 번호라 붙이지 않았어요',
  }[r.what] + movedText(r.moved), ...(ask ? ask.acts : []), ...(paper ? [asTracking('운송장 번호로', paper, gtin)] : []));
  changed();
  for (const id of r.ids) {
    showShot(id);
    flash(id);
  }
}

/** 거래처 · 매장 없이 먼저 넣은 번호가 이 글의 것을 따라왔을 때의 [말, 단추들]. 다른 거래처의 폰이었을 수 있어서 말없이 두지 않아요. */
function followedRows(followed, e) {
  const { supplier, place } = followed;
  const n = new Set([...supplier, ...place]).size;
  if (!n) return ['', []];
  const next = L.nextOf(S.list, e);
  const whose = [supplier.length && next.supplierName, place.length && next.placeName].filter(Boolean).join(' · ');
  const what = !place.length ? '거래처를' : supplier.length ? '거래처와 매장을' : '매장을';
  return [`앞에 넣은 ${n}대도 ${whose} 것으로 넣어요`, [[`앞의 ${n}대는 비워 두기`, () => {
    doBack('비워 둔 것', () => L.unfollow(S.list, followed), () => `앞의 ${n}대는 ${what} 비워 뒀어요. 위에서 골라 주세요`);
    cur.box.focus();
  }]]];
}

/** 이번에 붙인 폰 가운데 거래처를 못 정해서 지난번 것으로 넣은 것이 있으면 그 말. 글에 여럿이 적혀서 못 정했으면 그것도요. */
function guessedText({ added, suppliers }, e) {
  const last = L.guessedSupplier(S.list, e);
  const n = L.guessRows(S.list, added.map(rowOf)).length;
  if (!last || !n) return [];
  const some = `${suppliers.slice(0, 3).join(' · ')}${suppliers.length > 3 ? ' 등' : ''}`;
  return [
    `${n < added.length ? `${n}대의 ` : ''}거래처는 지난번 것이에요: ${last}`,
    ...(suppliers.length > 1 ? [`글에 거래처가 ${suppliers.length > 2 ? '여럿' : '둘'} 있어요: ${some}`] : []),
  ];
}

/**
 * 찍은 글(read)에서 아무것도 안 읽힌 줄을 못 읽은 줄에 더해요: 찍는 사람은 화면을 안 봐서 말없이 버리면 몰라요. 앞의 0을 채운 다섯 · 여섯 자리도
 * 거기예요: 찍은 것이면 긴 바코드의 조각이지, 0이 빠진 번호가 아니에요.
 */
function unread(read, lines, opt) {
  const thin = read.rows.filter(r => r.doubt.includes('zero'));
  read.rows = read.rows.filter(r => !thin.includes(r));
  read.bad.push(...thin.map(r => ({ text: r.number.replace(/^0+/, ''), why: 'length' })));
  const look = list => JSON.stringify(L.readLong(list.join('\n'), opt), (k, v) => (k === 'line' ? undefined : v));
  const all = look(lines);
  // 그 줄을 빼도 읽은 것이 그대로면 못 읽은 줄이에요(앞에 친 모델 이름은 빼면 달라져요). 한 글자는 잘못 누른 글쇠예요
  const lost = lines.length > LOST_MAX ? [] : lines.filter((t, i) => t.trim().length > 1 && look(lines.filter((_, k) => k !== i)) === all);
  read.bad.push(...lost.map(t => ({ text: t.trim(), why: /^\d+$/.test(t.trim()) ? 'length' : 'none' })));
}

function readLines(text, how, lines) {
  const e = env();
  const kept = typeof text !== 'string';
  const opt = { names: e.names, suppliers: e.suppliers.map(s => s.name), places: e.places.map(p => p.name) };
  const read = kept ? text : L.readLong(text, opt);
  // 번호 없이 모델 이름만 친 한 줄이에요. 붙인 글은 다른 창에서 잘못 복사한 손님 줄일 수 있어서 찾지 않아요
  if (how === 'typed' && lines.length === 1 && !read.rows.length && !read.tracking && read.bad.every(b => b.why === 'none')) return pinByText(lines[0].trim().slice(0, 60));
  if (how === 'scan') unread(read, lines, opt);
  const was = L.nextOf(S.list, e);
  const { out: r, token } = L.track(S.list, () => {
    const out = L.addRead(S.list, read, how, e);
    // 거래처 목록 없이 읽어 둔 것이라, '거래처:' 없이 적힌 이름은 못 알아봤어요
    if (kept && read.rows.some(x => !x.supplier)) L.addTip(S.list, '앞에 붙인 글을 이어 읽었어요. 거래처가 맞는지 봐 주세요');
    return out;
  });
  if (how === 'scan' && (r.bad || r.same.length || !(r.added.length || r.filled.length || read.tracking))) buzz();
  const bits = [];
  if (r.added.length) bits.push(`${r.added.length}대를 읽었어요`);
  if (r.filled.length) bits.push(`${r.filled.length}대는 빈 칸을 채웠어요`);
  if (r.same.length) bits.push(bits.length ? `${r.same.length}대는 이미 목록에 있어요` : '이미 목록에 있어요');
  if (r.bad) bits.push(`못 읽은 줄 ${r.bad}개는 아래에 있어요`);
  if (r.differ.length) bits.push(`${r.differ.length}대는 적힌 값이 달라요`);
  bits.push(...r.warn);
  // 이어 읽은 글은 거래처가 맞는지 이미 알림으로 물었어요
  if (how === 'paste' && !kept) bits.push(...guessedText(r, e));
  const [ahead, leave] = followedRows(r.followed, e);
  if (ahead) bits.push(ahead);
  noteTurn(was);
  if (!bits.length && read.tracking) sayTracking(r.parcels, r.trackings, token);
  else sayBack(bits.join(' · ') || '붙인 글에 폰 번호가 없어요', { paste: '붙인 글', typed: '친 글', scan: '찍은 글' }[how], token, ...leave, ...(r.differ.length ? [TAKE_NEW] : []));
  const at = r.added[0] ?? r.filled[0] ?? r.same[0];
  S.say.yellow = how === 'paste' && at ? r.differ : null;
  changed();
  if (at) show(at);
  if (at && !r.added.length) flash(at);
  return null;
}

// ───────── 사진 ─────────

const isPhoto = f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|bmp|gif|hei[cf])$/i.test(f.name);

function takePhotos(files) {
  const photos = files.filter(isPhoto);
  const others = files.filter(f => !isPhoto(f)).map(f => f.name);
  if (!photos.length) {
    if (others.length) say(`사진 파일만 넣을 수 있어요: ${others.slice(0, 3).join(', ')}`);
    return;
  }
  freshen();
  fromShots(S.shots, () => others.forEach(name => L.addTip(S.list, '사진 파일이 아니에요', name)));
  for (let i = 0; i < photos.length; i += PHOTO_MAX) S.shots.jobs.push({ files: photos.slice(i, i + PHOTO_MAX) });
  S.shots.total += photos.length;
  readShots(S.shots);
}

/** 사진에서 온 것들은 다 읽은 뒤에 한꺼번에 되돌려요. */
function fromShots(shots, run) {
  const { out, token } = L.track(S.list, run);
  if (token) shots.undo.unshift(token);
  return out;
}

/** 사진 읽기가 끝난 말: 넣은 것이 있으면 되돌릴 수 있어요. */
function sayShots(shots, said) {
  const { over, undo } = shots;
  const left = over ? `사진의 ${over}대는 안 들어갔어요` : '';
  if (left) fromShots(shots, () => L.addTip(S.list, `한 번에 ${L.LIST_MAX}대까지라 ${left}. 이것을 넣은 다음에 다시 넣어 주세요`, undefined, left));
  const [to, acts] = whereTo(shots.ids.filter(id => rowOf(id)));
  const text = [said, left].filter(Boolean).join(' · ') + to;
  if (undo.length) sayBack(text, '사진', () => undo.forEach(token => L.undo(S.list, token)), ...acts);
  else sayFirst(text);
}

function askKept() {
  S.shots.jobs.push(...S.kept.map(photos => ({ photos })));
  S.kept = [];
  readShots(S.shots);
}

/** 사진을 차례대로 읽고 서버에 물어요. 그만두거나 비우거나 사람이 바뀌면 S.shots가 새것이 되어, 늦게 온 답은 버려요. */
async function readShots(shots) {
  if (shots.total) say(`사진 ${shots.total}장에서 바코드를 읽고 있어요`, STOP_SHOTS);
  if (shots.on) { draw(); return; }
  shots.on = true;
  changed();
  while (shots.jobs.length) {
    const job = shots.jobs.shift();
    const photos = job.photos || await readJob(shots, job.files);
    if (photos.length) await askPhotos(shots, photos);
    if (S.shots !== shots) return;
    changed();
  }
  S.shots = freshShots();
  if (!allBlank(shots)) nameBlank(shots);
  sayShots(shots, shotText(shots));
  changed();
}

async function readJob(shots, files) {
  const before = shots.done;
  let got = {};
  try {
    got = await reader.read(files, { signal: shots.stop.signal, onProgress: done => { if (S.shots === shots) { shots.done = before + done; draw(); } } });
  } catch (e) {
    if (S.shots !== shots) return [];
    shots.why = e.message;
    shots.failed += files.length;
    fromShots(shots, () => L.addTip(S.list, `사진 ${files.length}장: ${e.message}`));
  }
  if (S.shots !== shots) return [];
  shots.done = before + files.length;
  for (const f of got.failed || []) {
    shots.failed += 1;
    fromShots(shots, () => L.addTip(S.list, f.why, f.name));
  }
  // 여러 상자를 찍었으면 한 대가 빠진 것일 수 있어요
  for (const u of got.unsure || []) {
    fromShots(shots, () => L.addTip(S.list, `바코드 ${u.count}개는 또렷하지 않아서 뺐어요. 곧게, 조금 더 가까이서 흔들리지 않게 다시 찍어 주세요`, u.name));
  }
  const { names = [], unsure = [] } = got;
  // told: 위에서 이름을 대며 다시 찍어 달라고 한 사진이라, 폰 번호가 안 나왔다고 또 적지 않아요
  const told = name => unsure.some(u => u.name === name);
  // 서버가 안 받는 긴 글은 폰 번호도 상품 바코드도 아니에요
  const photos = (got.photos || []).map((codes, i) => ({ name: names[i], told: told(names[i]), codes: codes.filter(c => c.raw && c.raw.length <= CODE_MAX).slice(0, CODE_MAX) }));
  const none = photos.filter(p => !p.codes.length);
  shots.none += none.length;
  shots.blank.push(...none.filter(p => !p.told).map(p => [NO_CODE, p.name]));
  return photos.filter(p => p.codes.length);
}

/** 상품 바코드가 폰 번호보다 많다는 말. 상품 바코드가 둘인 상자도 있을 수 있어서, 못 읽었다고 하지 않고 봐 달라고 해요. */
const boxText = n => `상품 바코드가 폰 번호보다 ${n}개 많아요. 번호를 못 읽은 상자가 있으면 그 상자만 따로 찍어 주세요`;

/** 사진들 {name, told, codes}의 바코드에서 폰을 찾아 달라고 서버에 물어요. */
async function askPhotos(shots, photos) {
  try {
    const got = await api('POST', '/intake/photo', { photos: photos.map(p => p.codes) }, { timeoutMs: PHOTO_MS });
    if (S.shots !== shots) return;
    const r = fromShots(shots, () => L.addUnits(S.list, got.rows, 'photo', env()));
    shots.added += r.added.length;
    shots.ids.push(...r.added);
    shots.same += r.filled.length + r.same.length;
    shots.other += got.skipped.photos ?? (got.rows.length ? 0 : photos.length);
    for (const [i, n] of (got.boxes || []).entries()) {
      if (n === null && !photos[i].told) shots.blank.push([NO_NUMBER, photos[i].name]);
      if (!n) continue;
      shots.boxes += n;
      fromShots(shots, () => L.addTip(S.list, boxText(n), photos[i].name));
    }
    shots.over += r.over;
    draw();
    if (r.added.length) show(r.added[0]);
  } catch (e) {
    if (S.shots !== shots) return;
    S.kept.push(photos);
    shots.kept += photos.length;
    shots.why = e.message;
  }
}

/** 폰이 나온 사진도 못 연 사진도 없어요: 넣은 사진이 모두 그래서, 어떻게 찍을지만 말하면 돼요. */
const allBlank = s => !(s.added || s.same || s.kept || s.failed);
/** 폰이 나온 사진이나 아직 안 읽은 사진과 섞여 있으면 어느 사진을 다시 찍을지 이름으로 알려요. */
const nameBlank = s => s.blank.forEach(([why, name]) => fromShots(s, () => L.addTip(S.list, why, name)));

function shotText(s) {
  const bits = [];
  if (s.added) bits.push(`${s.added}대를 읽었어요`);
  if (s.same) bits.push(bits.length ? `${s.same}대는 이미 목록에 있어요` : '이미 목록에 있어요');
  if (s.kept) bits.push(`사진은 읽었는데 번호를 못 알아봤어요. ${s.why}`);
  if (allBlank(s)) return s.over ? '' : s.other ? NO_NUMBER : NO_CODE;
  if (s.failed) bits.push(s.failed === s.total && s.why ? s.why : `못 읽은 사진 ${s.failed}장은 아래에 있어요`);
  const none = s.none + s.other;
  if (none) bits.push(`사진 ${none}장에서는 폰 번호를 못 읽었어요`);
  if (s.boxes) bits.push(boxText(s.boxes));
  return bits.join(' · ');
}

/** 읽던 사진을 버려요. 읽는 도구도 바로 멈춰서 다음에 넣은 사진이 기다리지 않아요. */
function dropShots() {
  S.shots.stop.abort();
  S.shots = freshShots();
}

function stopShots() {
  const { shots } = S;
  dropShots();
  nameBlank(shots);
  sayShots(shots, '사진은 그만 읽었어요');
  changed();
  cur.box.focus();
}

const STOP_SHOTS = ['사진 그만 읽기', stopShots];

const dialogOpen = () => Boolean(document.querySelector('dialog[open]'));
/** 다른 글 칸에 끌어다 놓는 글은 브라우저가 넣게 둬요. */
const theirs = (ev, files) => !files && typing(ev.target) && ev.target !== cur.box;

/** 사진을 화면 아무 데나 놓아도 읽어요. 막지 않으면 브라우저가 사진을 열어 이 화면이 사라져요. */
function onDragOver(ev) {
  if (!onScreen() || !ev.dataTransfer || theirs(ev, [...ev.dataTransfer.types].includes('Files'))) return;
  ev.preventDefault();
  cur.in.classList.toggle('over', !dialogOpen());
}

function onDragLeave(ev) {
  if (onScreen() && !ev.relatedTarget) cur.in.classList.remove('over');
}

function onDrop(ev) {
  if (!onScreen() || !ev.dataTransfer) return;
  cur.in.classList.remove('over');
  const files = [...ev.dataTransfer.files];
  if (theirs(ev, files.length > 0)) return;
  ev.preventDefault();
  if (dialogOpen()) return;
  const text = files.length ? '' : ev.dataTransfer.getData('text/plain');
  if (files.length) takePhotos(files);
  else if (text.trim()) take(text, 'paste');
  cur.box.focus();
}

// ───────── 비우기 ─────────

/** 목록 · 못 읽은 줄 · 적은 것을 비워요(되돌릴 수 있어요). 넣는 중이거나 답을 못 받은 줄은 남겨요. */
function clearList() {
  const typed = cur.box.value;
  const had = { more: S.more, other: S.other, kept: S.kept };
  const gone = L.clearAll(S.list, env(), locks);
  dropShots();
  Object.assign(S, { more: null, other: false, kept: [], waiting: [], results: [], wish: null, turn: null, left: [] });
  cur.box.value = '';
  keys.reset();
  const left = S.list.rows.length;
  sayBack(`비웠어요${left ? ` · ${intakeBusy() ? '넣는 중인' : '답을 못 받은'} ${left}대는 남겼어요` : ''}`, '비우기', () => {
    L.undo(S.list, gone);
    Object.assign(S, had);
    if (!cur.box.value) cur.box.value = typed;
  });
  changed();
  cur.box.focus();
}

function readBox(fast = false, at = 0) {
  // 치다 만 글이 있는데 찍었으면 찍은 것은 다른 줄이에요
  const scanned = fast ? cutScan(cur.box, at) : '';
  const text = [cur.box.value, scanned].filter(x => x.trim()).join('\n');
  cur.box.value = '';
  keys.reset();
  if (text) take(text, fast ? 'scan' : 'typed');
}

/** 큰 칸 밖에서 누른 글쇠: 글자면 큰 칸으로 옮겨요. 찍개의 글자가 고르기 칸의 값을 바꾸거나 Enter가 단추를 누르지 않게요. */
function onKey(ev) {
  if (!onScreen()) return;
  // 큰 칸에 치는 글자는 여기서 할 일이 없어요: 글쇠마다 화면 전체에서 창을 찾으면 목록이 길 때 느려요
  if (ev.target === cur.box && !ev.ctrlKey && !ev.metaKey) return;
  if (dialogOpen()) return;
  if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
    ev.preventDefault();
    if (ev.repeat) return;
    const quick = S.say.asked && ev.timeStamp - cur.pressed < ASK_MS;
    cur.pressed = ev.timeStamp;
    if (!quick) go();
    return;
  }
  // 떠 있는 [되돌리기]의 글쇠예요. 치던 글이 있으면 브라우저가 그 글을 되돌리게 둬요
  const back = S.say.acts.find(([, run]) => run === undoOne);
  if (back && (ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && (ev.code === 'KeyZ' || ev.key === 'z') && (ev.target === cur.box ? !cur.box.value : !typing(ev.target))) {
    ev.preventDefault();
    if (!ev.repeat) undoOne();
    return;
  }
  if (ev.defaultPrevented || typing(ev.target) || !letter(ev) || ev.key === ' ') return;
  const end = cur.box.value.length;
  cur.box.focus();
  cur.box.setSelectionRange(end, end);
  keys.hit(ev.timeStamp, end);
}

/** 고르기 칸에서 넘어온 글자들 [글자, 때]을 큰 칸 끝에 붙여요. */
function toBox(held, move) {
  if (move) cur.box.focus();
  for (const [key, time] of held) {
    if (move) keys.hit(time, cur.box.value.length);
    cur.box.value += key;
  }
}

const typing = el => Boolean(el) && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'file'].includes(el.type)));

/** 큰 칸에 남은 글의 커서 자리에 붙인 글을 넣어요(고른 글은 바뀌어요). 여러 줄이거나 앞뒤 글자에 바로 이어지면 다른 줄이에요. */
function putIn(had, from, to, text) {
  const many = /[\r\n]/.test(text.trim());
  const gap = next => (!next || (!many && /\s/.test(next)) ? '' : '\n');
  return `${had.slice(0, from)}${gap(had[from - 1])}${text}${gap(had[to])}${had.slice(to)}`;
}

/** 다른 글 칸에 붙인 글이 목록의 것인지: 찾기 칸은 번호가 든 글이면, 운송장 · 비고 같은 칸은 한 줄로 못 담는 시트 · 카톡의 폰 줄들이면요. */
function ours(el, text) {
  const query = el.classList.contains('it-q');
  if (query && scan(text)) return true;
  return (query || /[\t\r\n]/.test(text.trim())) && readStock(text).rows.length > 0;
}

function onPaste(ev) {
  if (!onScreen() || dialogOpen() || !ev.clipboardData) return;
  const at = ev.target;
  const text = ev.clipboardData.getData('text/plain');
  const files = [...(ev.clipboardData.files || [])];
  // 엑셀은 글과 그림을 같이 줘요: 글이 있으면 글이 먼저예요. 그림은 글 칸에 못 들어가서, 커서가 어디 있든 사진으로 읽어요
  if (!text.trim()) {
    if (!files.length) return;
    ev.preventDefault();
    takePhotos(files);
    cur.box.focus();
    return;
  }
  if (typing(at) && at !== cur.box && !ours(at, text)) return;
  ev.preventDefault();
  const { value: had, selectionStart, selectionEnd } = cur.box;
  const [from, to] = at === cur.box ? [selectionStart, selectionEnd] : [had.length, had.length];
  cur.box.value = '';
  take(putIn(had, from, to, text), 'paste');
  cur.box.focus();
}

function wire() {
  if (wired === document) return;
  wired = document;
  document.addEventListener('paste', onPaste);
  document.addEventListener('keydown', onKey);
  document.addEventListener('dragover', onDragOver);
  document.addEventListener('dragleave', onDragLeave);
  document.addEventListener('drop', onDrop);
  window.addEventListener('pagehide', saveNow);
}

// ───────── 넣기 ─────────

/** 원래 글을 봐야 하는 폰들이 있어서 넣기 전에 멈춰서 물어요. out · all: [빼고 넣기] · [같이 넣기]가 할 일이에요. */
function askDoubted({ ids, cancel }, out, all) {
  S.wish = null;
  cur.box.focus();
  draw();
  say(`아직 안 넣었어요. ${cancel ? '취소 · 반품 같은 말이 있는' : '원래 글을 한 번 더 봐야 할'} 폰이 ${ids.length}대 있어요. 같이 넣을까요?`, ['빼고 넣기', out], ['같이 넣기', all]);
  showShot(ids[0]);
  flash(ids[0]);
}

/** 물은 폰들을 목록에서 빼요 {gone: 뺀 줄들, n, back: 되돌리는 일}. 되돌린 것은 넣겠다는 답이라 다시 안 물어요. */
function takeOut(ids) {
  L.answered(S.list, ids);
  const gone = ids.map(id => [rowOf(id), L.removeRow(S.list, id)]).filter(([, token]) => token);
  cur.box.focus();
  return { gone: gone.map(([row]) => row), n: gone.length, back: () => gone.reverse().forEach(([, token]) => L.undo(S.list, token)) };
}

/** 찍은 상품 바코드가 하나 남았으면 그 택배의 짝이 모두 밀렸을 수 있어서, 넣기 전에 멈춰서 물어요. 물었으면 참이에요. */
function askPairs() {
  if (!L.endPairs(S.list)) return false;
  S.wish = null;
  changed();
  const { text, acts } = pairAsks().at(-1);
  say(`아직 안 넣었어요. ${text}`, ...acts);
  cur.box.focus();
  return true;
}

/** [입고 완료] · Ctrl+Enter. 답을 못 받은 묶음이 있으면 그것부터 같은 batch_id로 다시 보내요. */
function go() {
  // 다 넣어야 위 칸이 비워져요: 그 전에 넣으면 이번 것의 매장 · 비고가 다음 거래처의 폰에 들어가요
  if (S.filling) { say('확인 대기에 있는 폰에 넣고 있어요. 다 넣은 뒤에 눌러 주세요'); return; }
  if (S.sending) return;
  // 끝 글쇠 없이 막 찍은 것이면 먼저 끝내요: 큰 칸에 남은 글로 읽으면 손으로 친 번호가 돼요. 아직 멈칫한 것일 수 있으면 조각이 서버까지 가지 않게
  // 기다려요
  for (const { meter } of cur.root.querySelectorAll('input, textarea')) {
    const got = meter && meter.late ? meter.late() : null;
    if (got && restFor(got.text, meter.pace(), got.again, got.joined) > meter.quiet()) {
      say('찍은 것을 읽고 있어요. 잠깐 뒤에 다시 눌러 주세요');
      return;
    }
    if (got) meter.end();
  }
  // 적던 칸에서 눌렀어도, 다음에 붙이는 것이 그 칸에 들어가지 않게 커서가 큰 칸으로 와요
  if (typing(document.activeElement)) cur.box.focus();
  const unsure = unsureSends();
  if (unsure.length) { send(unsure); return; }
  if (!S.lists) {
    say(S.loading ? '거래처 · 통신사 목록을 받고 있어요. 잠깐 뒤에 다시 눌러 주세요' : '목록을 받은 뒤에 넣을 수 있어요. [다시 받기]를 눌러 주세요');
    return;
  }
  if (cur.box.value.trim()) {
    say('');
    readBox();
    say('큰 칸에 남은 글을 먼저 읽었어요. 목록을 보고 다시 눌러 주세요', ...S.say.acts);
    return;
  }
  if (S.shots.on) { say('사진을 읽고 있어요. 다 읽은 뒤에 눌러 주세요', STOP_SHOTS); return; }
  if (S.draining) { say('앞에 친 글을 읽고 있어요. 다 읽은 뒤에 다시 눌러 주세요'); return; }
  if (askPairs()) return;
  const lack = L.lacking(S.list, env());
  if (lack) {
    say(lack.text);
    cellOf(lack.at).focus();
    return;
  }
  const typo = supplierAsks().find(a => a.name === S.named);
  S.named = null;
  if (typo) {
    cur.box.focus();
    draw();
    say(`아직 안 넣었어요. ${typo.text}`, ...typo.acts);
    return;
  }
  // 물음이 그대로 떠 있을 때 또 누른 것은 같이 넣으라는 답이에요
  if (S.say.asked) L.answered(S.list, S.say.asked);
  const doubted = L.takeDoubted(S.list);
  if (doubted.ids.length) {
    askDoubted(doubted, () => leaveOut(doubted.ids), () => { L.answered(S.list, doubted.ids); cur.box.focus(); go(); });
    S.say.asked = doubted.ids;
    return;
  }
  if (L.tally(S.list).wait) {
    S.wish = { made: L.madeUp(S.list), seen: new Set(L.alarms(S.list, env()).map(String)) };
    say('번호를 보고 있어요. 다 보면 이어서 넣을게요', ['그만두기', () => { S.wish = null; say('안 넣었어요. 넣으려면 다시 눌러 주세요'); cur.box.focus(); }]);
    return;
  }
  send(L.startSends(S.list, env(), () => crypto.randomUUID()));
}

/** 물은 폰들을 빼고 넣어요. 뺀 번호는 넣은 결과에 적어요. 넣을 것이 안 남으면 빼기만 하고, 되돌릴 수 있어요. */
function leaveOut(ids) {
  const { gone, n, back } = takeOut(ids);
  if (L.tally(S.list).send) {
    S.left.push(...gone.map(r => ({ number: r.number, why: '[빼고 넣기]로 뺐어요' })));
    draw();
    go();
    return;
  }
  sayBack(`${n}대를 뺐어요. 이제 넣을 폰이 없어요`, '빼기', back);
  changed();
}

/** 위 줄의 칸 하나(직접 적는 거래처면 이름 칸). 안 보이는 칸이면 큰 칸이에요. */
function cellOf(at) {
  const el = at === 'supplier' && !cur.nameBox.hidden ? cur.supplierName : at !== 'text' && cur[at];
  return el && !el.closest('[hidden]') ? el : cur.box;
}

/** 다른 칸을 적거나 큰 칸에 찍고 있는지: 그러면 답이 와도 커서를 안 가져가요. */
function busy() {
  const at = document.activeElement;
  return typing(at) && (at !== cur.box || Boolean(cur.box.value));
}

/** 보는 중에 누른 [입고 완료]를 이어서 해요. 누른 뒤에 바뀐 것이나 새로 볼 것이 있으면, 사람이 못 본 채 들어가지 않게 멈추고 말해요. */
function goOn() {
  const { wish, list } = S;
  if (!wish || S.sending || L.tally(list).wait) return;
  S.wish = null;
  const news = L.alarms(list, env()).filter(a => !wish.seen.has(String(a)));
  // 통신사가 새로 정해지면 노란 글도 같이 달라져요. 한 번호를 두 번 세지 않아요
  const moved = new Set(news.filter(([k]) => k === 'carrier').map(([, id]) => id));
  const bits = [['out', '못 넣는 번호'], ['model', '모델을 모르는 번호'], ['carrier', '통신사가 새로 정해진 번호'], ['warn', '다시 볼 번호']]
    .map(([kind, text]) => [text, new Set(news.filter(([k, id]) => k === kind && !(k === 'warn' && moved.has(id))).map(([, id]) => id)).size]).filter(([, n]) => n).map(([text, n]) => `${text} ${n}대`);
  const why = wish.made !== L.madeUp(list) ? '누른 뒤에 바뀐 것이' : bits.length ? `${bits.join(' · ')}가` : '';
  // 다 봐도 통신사가 비었을 수 있어요
  const lack = why ? null : L.lacking(list, env());
  if (!why && !lack) { send(L.startSends(list, env(), () => crypto.randomUUID())); return; }
  say(lack ? lack.text : `${why} 있어서 아직 안 넣었어요. 목록을 보고 다시 눌러 주세요`);
  if (!onScreen()) toast(S.say.text);
  else if (lack && !busy()) cellOf(lack.at).focus();
}

/** 서버가 안 받은 까닭 {text, at: 고칠 칸, listed: 서버의 목록이 바뀐 것인지}. */
function whyNot(s, e) {
  const [, i, cell] = /^units\[(\d+)\]\.(\w+)$/.exec(e.field || '') || [];
  const [name, at] = e.code === 'bad_carrier' ? ['통신사', 'carrier'] : cell ? [Object.hasOwn(CELLS, cell) && s.body.units[i] ? `${s.body.units[i].number}의 ${CELLS[cell]}` : ''] : (Object.hasOwn(FIELDS, e.field || '') && FIELDS[e.field]) || [''];
  const listed = ['supplier', 'place', 'carrier'].includes(at);
  return { at, listed, text: listed ? `이제 못 쓰는 ${name}${at === 'place' ? '이에요' : '예요'}. 다시 골라 주세요` : `${e.message}${name ? `: ${name}` : ''}` };
}

/** 묶음을 하나씩 보내요. 들어간 것만 목록에서 빠지고, 답을 못 받으면 멈춰요(아직 안 보낸 묶음은 풀어요). */
async function send(sends) {
  const g = gen;
  const { ctx } = cur;
  let stop = false;
  let ended = false;
  let at = null;
  // 서버가 본 출근 · 매장이 화면의 것과 달라요(그사이 출근했거나 하루가 지난 화면): 끝나고 목록을 다시 받아요
  let stale = false;
  let ok = 0;
  S.sending = true;
  S.turn = null;
  S.results = [];
  // 뺐다가 다시 붙인 번호는 뺀 번호가 아니에요
  S.left = S.left.filter(x => !S.list.rows.some(r => r.number === x.number));
  say(`${count(sends)}대를 넣고 있어요…`);
  for (const s of sends) {
    if (stop) {
      if (s.state === 'new') L.releaseSend(S.list, s.batch_id);
      continue;
    }
    L.goSend(S.list, s.batch_id);
    draw();
    try {
      const r = await api('POST', '/intake', s.body, { keepScreen: true, timeoutMs: SEND_MS });
      if (g !== gen) return;
      const no = r.state === 'rejected';
      // 반려된 것은 잘못 넣은 것일 수 있어서 지난번 것으로 기억하지 않아요
      if (!no) {
        ok += s.count;
        S.last = L.lastOf(s);
        keep(pc, LAST_KEY + S.who, JSON.stringify(S.last));
      }
      L.doneSend(S.list, s.batch_id, env());
      const place = r.place && r.place.name ? r.place.name : s.placeName;
      stale ||= place !== s.placeName;
      S.results.push({ tone: no ? 'bad' : 'ok', batch: s.batch_id, can: r.can_confirm === true, count: s.count, serials: s.body.units.map(u => u.number).join('\n'), text: `${sendText({ ...s, placeName: place })} — ${stateText(r)}` });
    } catch (e) {
      if (g !== gen) return;
      if (L.unsureError(e, s.tries - 1)) {
        L.doubtSend(S.list, s.batch_id);
        stop = true;
      } else {
        L.refuseSend(S.list, s.batch_id, e, env());
        const why = whyNot(s, e);
        at = at || why.at;
        S.results.push({ tone: 'bad', again: e.code === 'batch_blocked', text: `${sendText(s)} — 안 들어갔어요. ${why.text}` });
        stop = STOP.has(e.code) || ![400, 409, 413, 422].includes(e.status);
        stale ||= STOP.has(e.code) || why.listed;
        if (e.code === 'place_unmapped') S.other = true;
      }
      ended = shouldLogout(e.status, e.code);
    }
  }
  S.sending = false;
  finish(ok, ctx, at);
  if (ended) window.dispatchEvent(new Event('gp-logout'));
  else if (stale || ok) loadLists({ quiet: !stale });
}

function finish(ok, ctx, fix) {
  const gone = [...S.left.splice(0), ...(ok ? L.sweep(S.list, env()) : [])];
  if (gone.length) S.results.push({ tone: 'info', text: goneText(gone, GONE_MAX), all: gone.length > GONE_MAX && goneText(gone, gone.length) });
  const left = ok ? [...new Set(S.list.tips.filter(t => t.stay && t.id > S.readTo).map(t => t.stay))] : [];
  S.readTo = S.list.seq;
  // [더 적기]는 다음 것을 적으려고 커서를 뒀으면 안 닫아요
  if (!S.list.rows.length) Object.assign(S, { more: onScreen() && cur.moreBox.contains(document.activeElement) ? S.more : null, other: false });
  if (S.lists) L.defaults(S.list, env());
  if (ok) ctx.refreshTitle();
  const unsure = unsureSends();
  if (!onScreen()) toast([...S.results.map(r => r.text), ...unsure.map(s => `${sendText(s)} — 답을 못 받았어요`)].join(' / '));
  // 자세한 것은 아래의 결과 칸이 말해요
  sayFirst([ok ? `${ok}대를 넣었어요` : '', ...left, unsure.length ? '답을 못 받았어요. [다시 보내기]를 눌러 주세요' : S.results.some(r => r.tone === 'bad') ? '안 들어간 것이 있어요. 까닭은 아래에 있어요' : ''].filter(Boolean).join('. '));
  changed();
  if (!onScreen()) return;
  if (busy()) return;
  cellOf(fix || (S.other && S.list.head.place === null ? 'place' : 'text')).focus();
}

export async function renderIntake(root, ctx) {
  const who = whoOf(ctx.session);
  const typed = S.who === who && cur ? cur.box.value : '';
  if (S.who !== who) begin(who);
  L.lookAll(S.list);
  keys.reset();
  build(root, ctx);
  cur.box.value = typed;
  wire();
  draw();
  drawSay();
  cur.box.focus();
  handed.splice(0).forEach(x => intakeHand(...x));
  await loadLists();
}
