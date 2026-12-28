// 판매 ② [내 접수](설계 5-4, 약속 2-3·2-6): 내가 낸 접수(오늘 포함 7일, 새것 먼저)와 그 상세.
// 접수는 고칠 수 없어요(사장님 결정): 목록·상세 어디에도 고치기·취소 단추가 없고, 고칠 것은 개통실과 카톡으로 해요.
// 손님 값은 가리지 않고 서버가 준 그대로 보여요(사장님 결정 2026-12-19). 장부 상태 글은 PC와 같은 바이트 파일(slip-fields.js의 ledgerText)로 만들어요.
import { slipApi } from './slip.js';
import { $, fill, h, say, show, when } from './dom.js';
import { ledgerText } from './slip-fields.js';
import { priceFacts } from './price-box.js';

const FIRST_NOTE = '판매사가 처음 입력한 기록이에요. 장부에서 고친 값과 다를 수 있어요.';
const KAKAO_NOTE = '고칠 것은 개통실에 카톡으로 알려 주세요.';

const str = (v) => (v == null ? '' : String(v));
const list = (v) => (Array.isArray(v) ? v : []);

/** 손님: '손님일 · 010-1111-2222'. */
function custText(s) {
  const c = s.cust || {};
  return [str(c.name), str(c.phone)].filter(Boolean).join(' · ');
}

/** 일련번호 칸(PC와 같은 글): 유심만 바꿈 → '유심만', 개통실이 채울 것 → '개통실이 채워요'. */
function serialCell(s) {
  if (s.usim_only) return '유심만';
  if (s.serial_later && !s.serial) return '개통실이 채워요';
  return str(s.serial);
}

/** 경고 줄들(PC와 같은 글): 서버 경고 · 장부에 없던 칸 · 알고 넣은 겹침. */
function warnLines(s) {
  const out = list(s.warn).map((w) => str(w));
  const missing = list(s.ledger && s.ledger.missing).map((m) => str(m)).filter(Boolean);
  if (missing.length) out.push(`장부에 없는 칸이라 못 넣었어요: ${missing.join(', ')}`);
  if (s.dup_of) out.push(`겹친 일련번호를 알고 넣었어요(앞 접수 ${str(s.dup_of)})`);
  return out;
}

/** 로그아웃마다 커져요: 로그아웃 전에 부른 목록·상세가 늦게 와도 그리지 않아요. */
let gen = 0;

function row(s) {
  const warns = warnLines(s).length;
  return h(
    'button',
    { type: 'button', class: 'slip-row', 'data-no': str(s.no), onclick: () => openDetail(str(s.no)) },
    h('span', { class: 'slip-row-top' }, h('b', {}, `접수 ${str(s.no)}`), h('span', { class: 'muted' }, when(s.at))),
    h('span', { class: 'slip-row-line' }, custText(s)),
    h('span', { class: 'slip-row-line' }, [str(s.goods), serialCell(s)].filter(Boolean).join(' · ')),
    h('span', { class: `slip-row-state ${str(s.ledger && s.ledger.state)}` }, ledgerText(s.ledger), warns ? h('span', { class: 'slip-row-warn' }, ` · 경고 ${warns}`) : null),
  );
}

function showList(on) {
  $('myslips-list').hidden = !on;
  $('myslips-detail').hidden = on;
}

async function loadList() {
  const g = ++gen;
  showList(true);
  fill($('myslips-detail'));
  const msg = $('myslips-msg');
  say(msg, '불러오는 중이에요…', 'wait');
  let r;
  try {
    r = await slipApi.mine();
  } catch (e) {
    if (g === gen) {
      say(msg, e.message);
      fill($('myslips-list'));
    }
    return;
  }
  if (g !== gen) return;
  say(msg, '');
  const rows = list(r && r.rows);
  fill($('myslips-list'), rows.length ? rows.map(row) : h('p', { class: 'muted' }, '최근 7일에 낸 접수가 없어요'));
}

async function openDetail(no) {
  const g = ++gen;
  const msg = $('myslips-msg');
  say(msg, '불러오는 중이에요…', 'wait');
  let r;
  try {
    r = await slipApi.get(no);
  } catch (e) {
    if (g === gen) say(msg, e.code === 'not_found' ? '접수를 찾지 못했어요' : e.message);
    return;
  }
  if (g !== gen) return;
  say(msg, '');
  const s = (r && r.slip) || {};
  const facts = [
    ['접수번호', str(s.no)],
    ['때', when(s.at)],
    ['매장', str(s.store)],
    ['판매자', s.by && s.by !== s.seller ? `${str(s.seller)} (누른 사람 ${str(s.by)})` : str(s.seller)],
    ['손님', custText(s)],
    ['상품', str(s.goods)],
    ['일련번호', serialCell(s)],
    ['장부', ledgerText(s.ledger)],
  ];
  const first = list(s.first);
  // 판매 ④: 서버가 접수 때 다시 계산해 남긴 단가표 값(없으면 표도 없어요).
  const pf = priceFacts(s.price, when);
  const table = (pairs, cls) => h('table', { class: cls }, h('tbody', {}, pairs.map(([k, v]) => h('tr', {}, h('th', {}, str(k)), h('td', {}, str(v))))));
  fill(
    $('myslips-detail'),
    h('h2', {}, `접수 ${str(s.no)}`),
    table(facts, 'slip-sum-t'),
    warnLines(s).map((w) => h('p', { class: 'notice' }, w)),
    pf.length ? h('h3', {}, '단가표 기준') : null,
    pf.length ? table(pf, 'slip-sum-t slip-price') : null,
    h('h3', {}, '처음 입력한 기록'),
    h('p', { class: 'small muted' }, FIRST_NOTE),
    first.length ? table(first.map((p) => [p && p[0], p && p[1]]), 'slip-sum-t') : h('p', { class: 'muted' }, '기록이 없어요'),
    h('p', { class: 'myslips-kakao' }, KAKAO_NOTE),
    h('button', { type: 'button', class: 'big', onclick: () => backToList() }, '목록으로'),
  );
  showList(false);
  window.scrollTo(0, 0);
}

function backToList() {
  gen += 1;
  fill($('myslips-detail'));
  say($('myslips-msg'), '');
  showList(true);
}

/** 첫 화면 [내 접수]. */
export function openMySlips() {
  show('inv-myslips');
  return loadList();
}

/** 로그아웃·열쇠 없어짐: 목록과 상세의 손님 값을 지워요(로그인 화면 뒤에 남지 않게). */
export function closeMySlips() {
  gen += 1;
  fill($('myslips-list'));
  fill($('myslips-detail'));
  say($('myslips-msg'), '');
  showList(true);
}

export function initMySlips() {
  $('btn-myslips-reload').addEventListener('click', () => loadList());
}
