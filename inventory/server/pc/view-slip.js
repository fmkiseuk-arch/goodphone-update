// [상담] 아래 판매 접수 칸(판매 ② 설계 5-2, 약속 6-2). 손님·접수 정보는 이 모듈의 메모리(SL)에만 있어요:
// 저장소·쿠키·주소창에 두지 않고, [새 상담]·로그아웃·30분 동안 입력 없음이면 지워요. 고치기·취소 단추는 없어요.
// 차례: [접수](펼치기) → 칸 채우기 → [접수](검사 → 확인 한 장) → [접수 확정](보내기) → 결과 한 줄.
// 손님·사람이 준 글은 모두 h(=textContent)로만 넣어요.
import { h, clear, askYes, askChoice } from './dom.js';
import { api } from './api.js';
import * as F from './slip-fields.js';
import { openPrint, openNotice, formNow, formFits, kstDate, kstTime } from './forms-print.js';
import { fingerprint, stOf, printHead } from './forms-vals.js';
import { ageOf, diffPrint } from './forms-kit.js';
import { sumLines, paidOf } from './price-box.js';
import { grownOk, hearCustomer, hearSerial, kindPicked, splitClear, splitNote } from './slip-paste.js';
import { slipListWord, shouldLogout } from './logic.js';

const IDLE_MS = 30 * 60_000;
const TICK_MS = 60_000;
const OFFLINE = '서버에 연결된 뒤 접수할 수 있어요';
const NO_SALE = '상담에서 상품을 먼저 골라 주세요';
const NO_ANSWER = '서버의 답을 받지 못했어요. [다시 보내기]를 눌러 주세요';
/** 접수 답을 이만큼 기다려도 안 오면 그만 기다리고 [다시 보내기]를 보여요(같은 req라 두 번 접수되지 않아요, 전체 점검 SLIP-3). */
const SEND_MS = 30_000;
const SENDING = '보내는 중이에요…';
const CHECKING = '확인하는 중이에요…';
/** [접수]에 붙일 인쇄 값은 이만큼만 기다려요. 넘으면 인쇄 값 없이 가요(멈춘 연결에서 [접수]가 끝없이 잠기지 않게, 전체 점검 UX-9). */
const FORM_WAIT_MS = 8_000;
/** 개통실 · 관리자: 매장 · 판매자를 고르기 전에는 [접수]가 잠겨 있어요. 그 까닭을 단추 아래에 알려요(전체 점검 SLIP-12). */
const AS_NEED = '위에서 매장과 판매자를 먼저 골라 주세요';
/** 30분 지운 뒤의 알림 줄은 적어도 이만큼 보인 뒤의 입력부터 치워요(치던 중에 지워졌을 때 한 글자 만에 사라지지 않게). */
const IDLE_NOTE_MS = 5_000;
/** 답을 못 받은 뒤 값을 고치면 새 접수가 되므로, 앞 접수가 들어갔는지 먼저 보라고 남겨 두는 줄(전체 점검 S2D-3). */
const UNSURE = '앞에서 보낸 접수가 들어갔을 수 있어요. 값을 고쳐 다시 보내기 전에 [내 접수]에서 먼저 확인해 주세요';
const LOCK_NOTE = '접수하면 고칠 수 없어요. 고칠 것은 개통실에 카톡으로 알려 주세요.';
const AGENT = ['cust.agent', 'cust.agent_rel', 'cust.agent_phone', 'cust.agent_rrn'];
const MOBILE_ONLY = ['deal.serial', 'deal.serial_later', 'deal.usim_only', 'deal.usim'];
const MONEY = ['cash_in', 'transfer', 'extra_in'];
const FORM_NO_QUOTE = '단말과 요금제를 먼저 골라 주세요';
const FORM_ETC = '기타는 서식지가 없어요';
const FORM_SUM = ['서식지', '인쇄 값 함께 보냄'];
/** 인쇄 값을 붙이려다 못 붙였을 때 확인 한 장에 보이는 줄(말없이 빼지 않게, 전체 점검 UX-9). */
const FORM_LOST = ['서식지', '인쇄 값을 붙이지 못해 빼고 보내요. 이 접수는 서식지 다시 인쇄가 안 돼요'];
/** 서버가 인쇄 값만 받지 않아 빼고 접수했을 때 끝난 칸에 남기는 한 줄(이미 들어간 뒤라 지난 일로, 전체 점검 2차 새 눈 MDOCSB-6). */
const FORM_DROPPED = '인쇄 값은 서버가 받지 않아 빼고 접수했어요. 이 접수는 서식지 다시 인쇄가 안 돼요';

const blankCust = () => ({
  kind: '개인', name: '', phone: '', rrn: '', agent: '', agent_rel: '', agent_phone: '', agent_rrn: '', addr: '',
});
const blankDeal = () => ({
  agency: '', prev_car: '', serial: '', serial_later: false, usim_only: false, usim: '', route: '', note: '', memo: '',
  cash_in: '', transfer: '', extra_in: '', bank: '', account: '', holder: '',
});

/**
 * 접수 칸 상태(상담 S처럼 탭을 다시 그려도 남아요). stage: edit(입력) · sum(확인 한 장) · fail(답을 못 받음) · done(접수됨).
 * req: 보낼 요청 번호(값이 바뀌면 null). body: [접수] 때 찍은 몸(확인 한 장 = 보낼 몸). gen: 지울 때마다 커져서 늦게 온 답을 버려요.
 */
const SL = {
  open: false, loading: false, cust: blankCust(), deal: blankDeal(), as: { place_id: '', seller: '' },
  req: null, body: null, stage: 'edit', busy: false, err: '', sent: null, serialNote: '',
  lists: null, listsErr: '', lastInput: 0, gen: 0, unsure: false, psum: null,
  // errAt: 문제 글을 칸 아래에도 보일 칸 id(없으면 ''). idleNote: 30분 지우기 알림 줄을 보인 때(ms, 없으면 0).
  // idleUnsure: 그때 지운 것에 답을 못 받은 접수가 있었어요(알림 줄이 [내 접수]부터 보라고 해요).
  // agencyAuto: 대리점이 하나뿐이라 화면이 저절로 고른 값(사람이 고르면 ''. 적어 둔 것으로 세지 않아요, 전체 점검 UX-8).
  // agencyOff: 사람이 일부러 [고르기]로 되돌린 하나뿐인 대리점(다시 저절로 고르지 않아요).
  // formLost: [접수] 때 인쇄 값을 붙이려다 못 붙였어요(답이 늦음 · 못 받음 · 너무 큼. 확인 한 장에 한 줄로 알려요).
  // formDrop: 서버가 인쇄 값만 받지 않아 빼고 다시 보냈어요(끝난 칸에 한 줄로 알려요, 2차 점검 MDOCSB-6).
  // wextra: 확인 한 장을 만들 때의 유선 추가판매 글(body.sale에 없는 값이라 따로 둬요, 설치 전 점검 PCSLIP-2).
  // said: 확인 한 장을 만들 때 상담에 있던 약속 글(변경판매 · 유선 추가판매, 판매구분을 바꿔 안 보이는 칸도). words: 접수가 들어간 손님의
  // 그 글(없으면 null). wordsNote: 그 글을 상담에서 지웠다는 알림 줄(없으면 '').
  errAt: '', idleNote: 0, idleUnsure: false, agencyAuto: '', agencyOff: '', formLost: false, formDrop: false,
  wextra: '', said: null, words: null, wordsNote: '',
};
/**
 * 인쇄 기억(판매 ③ 설계 5-6): 지문 fp · 첫 인쇄 날 · 마지막에 고른 서식(auto = 그때 규칙이 고른 서식)·연령(ageAuto = 그때 저절로 고른
 * 연령)·매장·찍기 · 종이에 찍힌 판매사 이름(seller). 이 메모리에만 있고 접수 칸을 비울 때(무엇이든)·접수가 되면 지워요.
 */
const blankPR = () => ({ fp: null, date: '', docs: null, auto: null, age: '', ageAuto: '', place_id: null, storeOn: true, seller: '' });
let PR = blankPR();
/** 지금 그린 접수 칸: {el, ctx, getSale, hooks, saleKey, act, serialNote}. */
let cur = null;
let ticking = false;

/**
 * 접수 칸을 만들어요. getSale()은 지금 견적의 saleOf 값(없으면 null),
 * hooks = {nexts(), goNext(mode), newConsult(), formsInput(), price(), priceRegion(placeId), priceAgency(), supEdit(), wextra(), words(),
 * forget(words)}.
 * formsInput()은 서식지 값의 바탕(없으면 null, 기타면 {etc}). 판매 ④: price()는 단가표 칸의 {req, q} · {why} · null,
 * priceRegion(placeId)는 접수 매장의 지역, priceAgency()는 고른 대리점이 바뀌었다고 칸에 알려요.
 * supEdit()은 공시지원금을 손으로 고친 견적이면 {auto, now}(자료 값 · 고친 값), 아니면 null이에요.
 * wextra()는 유선 견적의 추가판매 글(없으면 '')이에요.
 * words()는 상담에 지금 적힌 약속 글(slip-fields.js wordsOf, 판매구분을 바꿔 안 보이는 칸도)이에요.
 * forget(words)는 손님이 바뀔 수 있다고 알려요: 상담이 앞 손님의 기억을 버리고, 그 손님 접수 때의 약속 글(words)이 칸에 그대로면 비운 뒤 알림
 * 줄을 줘요.
 */
export function slipPanel(ctx, getSale, hooks) {
  const el = h('section', { class: 'slip', 'aria-label': '판매 접수' });
  cur = { el, ctx, getSale, hooks: hooks || {}, saleKey: '', act: null, serialNote: null };
  hearCustomer(el, SL, idleTick, render);
  if (!ticking) {
    ticking = true;
    setInterval(idleTick, TICK_MS);
    // 화면을 다시 볼 때도 바로 확인해요(멈춰 있던 1분 확인을 기다리지 않게).
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') idleTick();
    });
  }
  render();
  return el;
}

/** 'deal': 접수 정보·결과만 비워요(손님·매장 고르기는 둬요). 'all': 손님까지 비우고 접어요(목록도 다시 받아요). */
export function slipClear(what) {
  splitClear();
  SL.gen += 1;
  PR = blankPR();
  SL.deal = blankDeal();
  SL.agencyAuto = '';
  SL.agencyOff = '';
  SL.req = null;
  SL.body = null;
  SL.stage = 'edit';
  SL.busy = false;
  SL.err = '';
  SL.errAt = '';
  SL.idleNote = 0;
  SL.idleUnsure = false;
  SL.sent = null;
  SL.said = null;
  SL.words = null;
  SL.wordsNote = '';
  SL.serialNote = '';
  SL.unsure = false;
  SL.psum = null;
  SL.priceDrop = false;
  SL.formLost = false;
  SL.formDrop = false;
  if (what === 'all') {
    // 손님을 비우면 열어 둔 주소 창 값도 받지 않아요(늦게 온 주소가 다음 손님 칸에 들어가지 않게).
    if (addrBc) addrBc.close();
    addrBc = null;
    SL.cust = blankCust();
    SL.as = { place_id: '', seller: '' };
    SL.open = false;
    SL.lists = null;
    SL.listsErr = '';
    SL.lastInput = 0;
  }
  render();
}

/** 손님이 바뀔 수 있다고 상담에 알려요(접수가 들어감 · 다음 손님). 상담이 앞 손님 약속 글을 지웠으면 그 알림 줄, 아니면 ''이에요. */
const forget = words => (cur && cur.hooks.forget ? cur.hooks.forget(words) : '');

/**
 * 다음 손님을 받게 접수 칸을 모두 비워요([새 손님 접수] · 30분 지우기). 앞 손님 접수 때의 변경판매 · 추가판매 글이 상담 칸에 그대로면 그 글도
 * 비우고 한 줄 알려요: 그대로 두면 다음 손님 장부에 앞 손님의 약속이 붙어요(설치 전 점검 HANDSELL-2 다시 검토). 로그아웃은 상담도 비워서
 * slipClear만 불러요(앱은 이 일을 slipClear 안에서 해요).
 */
function clearForNext() {
  const { words } = SL;
  slipClear('all');
  SL.wordsNote = forget(words);
}

/** 접수 칸에서 고른 대리점(단가표 칸이 추가 조건 · 대리점 공통 조건을 맞춰요). */
export function slipAgency() {
  return SL.deal.agency;
}

/** 단가표 칸에 알린 마지막 대리점. */
let agencySeen = '';
/** 고른 대리점이 바뀌었으면(고름 · 지움 · 목록에서 빠짐) 단가표 칸에 알려요(계획 B Review Focus 4). */
function agencyChanged() {
  if (SL.deal.agency === agencySeen) return;
  agencySeen = SL.deal.agency;
  if (cur && cur.hooks.priceAgency) cur.hooks.priceAgency();
}

/** 접수를 보내는 중이면 true예요. [새 상담]·[이어서 …]는 그동안 아무것도 하지 않아요(답을 버리면 접수했는지 모른 채 또 접수해요). */
export function slipBusy() {
  return SL.busy;
}

/**
 * 답을 못 받은 접수(서버에 들어갔을 수 있음)가 있는지: 지금 칸이 못 받음 · 들어갔는지 모름이거나, 30분 지우기가 그런 접수를 지우고
 * [내 접수] 줄을 띄워 둔 채예요. 저절로 하는 로그아웃이 지우기 전에 읽어 로그인 화면에 [내 접수]부터 보라고 해요(3차 점검
 * A7-logout-4 · A9-seams-3).
 */
export function slipUnsure() {
  return SL.stage === 'fail' || !!SL.unsure || !!(SL.idleNote && SL.idleUnsure);
}

/**
 * 접수 칸에 적어 둔 것이 있는지(손님까지). [로그아웃]과 새로 고침 · 창 닫기가 말없이 지우지 않게 화면 틀이 물어봐요
 * (전체 점검 UX-12). 저절로 하는 로그아웃(입력 없음 · 다른 탭)은 묻지 않고 그대로 지워요.
 */
export function slipDirty() {
  return F.dirty(SL, 'all');
}

/** 지우기 전 물음이 떠 있는 중(두 번 눌러도 한 번만 물어요). */
let leaving = false;
/**
 * [새 상담]('all')·[이어서 …]('deal')가 접수 칸을 지워도 되는지: 적어 둔 것이 없으면 바로 true, 있으면 한 번 물어요
 * (말없이 지우지 않게, 전체 점검 UX-1). 접수가 끝난 뒤·빈 칸은 묻지 않아요. 30분 지우기·로그아웃은 이 물음을 거치지 않아요.
 */
export async function slipLeaveOk(what) {
  if (leaving) return false;
  // 30분이 지났으면 먼저 지워요(지운 뒤엔 물을 것이 없어요). 답을 못 받은 접수를 지워 '[내 접수]부터 보세요' 줄을 띄웠으면 넘어가지
  // 않고 그 자리에 둬요: 부른 쪽이 곧바로 칸을 비우면 그 줄까지 지워져, 들어갔을지 모르는 접수를 다시 적게 돼요(전체 점검 2차 새 눈
  // MFLOWSALE-1). 한 번 더 누르면 넘어가요.
  if (idleTick() && SL.idleNote && SL.idleUnsure) return false;
  if (!F.dirty(SL, what)) return true;
  leaving = true;
  try {
    return await askYes(listWord(F.leaveAsk(SL, what)));
  } finally {
    leaving = false;
  }
}

/**
 * [로그아웃]이 지워도 되는지(2차 점검 MSEAMPC-1 · MSEAMPC-2): 접수 칸에 적어 둔 것이나 price(저장하지 않은 단가표 설정)가
 * 있으면 지워지는 것을 말하며 한 번 물어요. 답을 못 받은 접수가 있으면 [내 접수]부터 보라고 해요. 보내는 중이면 묻지 않고
 * false예요(화면 틀이 알려요). 저절로 하는 로그아웃은 이 물음을 거치지 않아요.
 */
export async function slipLogoutOk(price) {
  if (leaving || SL.busy) return false;
  const slip = F.dirty(SL, 'all');
  if (!slip && !price) return true;
  leaving = true;
  try {
    return await askYes(listWord(F.leaveAsk(slip ? SL : null, 'logout', price)));
  } finally {
    leaving = false;
  }
}

/** [같은 손님으로 …]: 접수 정보만 비우고 손님 칸은 둔 채 펼쳐요. */
export function slipNext() {
  slipClear('deal');
  SL.open = true;
  render();
}

/**
 * 상담이 다시 그려질 때: 보일 칸이 바뀌면 다시 그리고, 확인 한 장이 떠 있는데 견적이 바뀌면 닫아요(새 req).
 * fromBox = 판매사가 단가표 칸에서 손으로 바꿨을 때(true). 저절로 다시 그릴 때(새 자료 · 칸이 늦게 판을 받음)는 false.
 */
export function slipSaleChanged(fromBox = false) {
  if (!cur || !cur.el.isConnected) return;
  // 상담을 만지는 것도 손댄 것으로 쳐요(설계 5-2 '아무것도 안 하면' — 손님을 먼저 적고 상담하는 동안 지우지 않게).
  // 다만 이미 30분이 지났으면 먼저 지워요(전체 점검 S2D-2).
  idleTick();
  if (SL.lastInput) SL.lastInput = Date.now();
  const sale = cur.getSale();
  let again = viewKey(sale) !== cur.saleKey;
  // 단가표 칸에서 고른 것(지역 · 줄 · 부가 · 공통 조건)이 바뀌어도 보낼 값이 바뀌어요(판매 ④ 설계 5-6). 다만 못 보낸 뒤(fail)에는
  // 판매사가 칸을 손으로 바꿨을 때만: 칸이 늦게 판을 받아 저절로 값이 생겼다고 닫으면 [다시 보내기](같은 req)를 잃어, 앞 접수가
  // 들어갔을 때 같은 접수가 또 생길 수 있어요(마지막 점검 1).
  const priceMoved = (SL.stage === 'sum' || fromBox)
    && JSON.stringify(priceReqOf(sale)) !== JSON.stringify((SL.body && SL.body.price) || null);
  // 유선 추가판매 글은 sale이 아니라 특이사항 맨 앞 표시로 가요: 그 글만 고쳐도 확인 한 장을 닫아요(설치 전 점검 PCSLIP-2).
  const wextraMoved = wextraOf(sale) !== SL.wextra;
  if ((SL.stage === 'sum' || SL.stage === 'fail') && !SL.busy
    && (JSON.stringify(sale) !== JSON.stringify(SL.body && SL.body.sale) || priceMoved || wextraMoved)) {
    toEdit();
    again = true;
  }
  if (again) render();
}

const keyOf = sale => (sale ? [sale.sk, sale.typ, F.carShort(sale)].join('|') : '');
const formsOf = () => (cur && cur.hooks.formsInput ? cur.hooks.formsInput() : null);
const formsKey = fi => (!fi ? 'none' : fi.etc ? 'etc' : 'ok');
/** 다시 그릴지 볼 열쇠: 보일 칸(판매구분·유형·통신사)과 [서식지 인쇄]를 켤지. */
const viewKey = sale => keyOf(sale) + '#' + formsKey(formsOf());
const office = () => !!cur && cur.ctx.session.role !== 'staff';
/** 접수 칸 글의 [내 접수]를 지금 역할의 메뉴 이름으로(개통실·관리자는 왼쪽 메뉴 [접수] 목록, 5차 점검 G2-2 · B7-seam-office-words). */
const listWord = text => slipListWord(cur ? cur.ctx.session.role : '', text);
const wiredOf = sale => !!sale && sale.sk === '유선';
const idOf = fid => 'slip-' + fid.replace('.', '-');

function toEdit() {
  SL.stage = 'edit';
  SL.body = null;
  SL.req = null;
  SL.psum = null;
  SL.priceDrop = false;
  SL.formLost = false;
  SL.formDrop = false;
  SL.errAt = '';
}

/** 단가표 칸의 지금 값(모바일 견적만, 유심만 접수는 빼요): {req, q} · {why} · null. */
function priceOf(sale) {
  return F.priceWanted(sale, SL.deal) && cur && cur.hooks.price ? cur.hooks.price() : null;
}

/** 공시지원금을 손으로 고친 접수면 {auto, now}, 아니면 null(전체 점검 CONSULT-15 · CALC-5: 알리기만 해요, 접수는 막지 않아요). */
function supEditOf(sale) {
  return sale && !wiredOf(sale) && cur && cur.hooks.supEdit ? cur.hooks.supEdit() : null;
}

/**
 * 접수에 따라가는 공시 고침(확인 한 장의 알림 줄 · 특이사항 맨 앞 표시): 유심만 접수는 단말 돈을 보내지 않으니 없어요
 * (2차 점검 MSEAMPC-5). 깨끗이 다듬기 전의 SL.deal.usim_only를 봐요.
 */
function sentSupOf(sale) {
  return SL.deal.usim_only ? null : supEditOf(sale);
}

/** 상담에서 적은 유선 추가판매 글(유선이 아니면 ''). 접수 몸의 sale에는 칸이 없어요. */
function wextraOf(sale) {
  return (wiredOf(sale) && cur && cur.hooks.wextra && cur.hooks.wextra()) || '';
}

/** 이 접수의 특이사항 맨 앞에 붙일 표시들: 공시 고침 · 변경판매 · 제휴카드 카드가 · 유선 추가판매 · TV2 셋톱(slip-fields.js noteMarks). */
function marksOf(sale) {
  return F.noteMarks(sale, SL.deal, { sup: sentSupOf(sale), wextra: wextraOf(sale) });
}

/** 접수 몸에 붙일 단가표 값(서버 `price`). 계산하지 못했으면 null(접수는 막지 않아요). */
function priceReqOf(sale) {
  const p = priceOf(sale);
  return (p && p.req) || null;
}

/**
 * 30분 동안 손대지 않았으면 손님·접수 정보를 지워요. 1분마다, 화면을 다시 볼 때, 그리고 손대기 직전에 봐요(1분 확인이
 * 멈춰 있던 사이에 손대도 앞 손님 값이 남지 않게, 전체 점검 S2D-2). 지웠으면 true.
 */
function idleTick() {
  if (SL.busy || !SL.lastInput || Date.now() - SL.lastInput < IDLE_MS) return false;
  // 손님·접수 정보만 지우고, 펼침과 받아 둔 목록은 그대로 둬요(목록은 뒤에서 다시 받아요).
  const { open, lists } = SL;
  // 적어 둔 것을 지웠으면 그 자리에 까닭을 한 줄 남겨요(값이 말없이 사라지지 않게, 전체 점검 UX-3 · SLIP-7). 답을 못 받은 접수가
  // 있었으면 다시 적기 전에 [내 접수]부터 보라고 해요(다시 적어 보내면 두 번 들어갈 수 있어요, 전체 점검 2차 MFLOWSALE-1).
  const had = F.dirty(SL, 'all');
  const unsure = SL.stage === 'fail' || SL.unsure;
  clearForNext();
  SL.open = open;
  SL.lists = lists;
  SL.idleNote = had ? Date.now() : 0;
  SL.idleUnsure = unsure;
  render();
  if (lists) refreshLists().then(() => { if (cur && cur.el.isConnected) render(); });
  return true;
}

/** 값을 하나 바꿨을 때: 새 req, 확인 한 장·실패 줄은 닫아요. 30분이 지났으면 먼저 지우고 끝내요. */
function touched() {
  if (idleTick()) return;
  SL.lastInput = Date.now();
  if (SL.idleNote && SL.lastInput - SL.idleNote >= IDLE_NOTE_MS) {
    SL.idleNote = 0;
    if (cur) for (const n of cur.el.querySelectorAll('.slip-idle')) n.remove();
  }
  SL.req = null;
  if (SL.stage !== 'edit' || SL.err) {
    toEdit();
    SL.err = '';
    renderAct();
  }
}

/** 답을 기다리는 동안 칸 묶음을 잠가요(보낸 몸과 화면 값이 갈라지거나 같은 req를 잃지 않게). */
function lockFields(on) {
  if (!cur) return;
  for (const fs of cur.el.querySelectorAll('fieldset.slip-g, fieldset.slip-as')) fs.disabled = on;
}

function btn(label, cls, onClick, extra) {
  return h('button', { type: 'button', class: cls || null, on: { click: onClick }, ...(extra || {}) }, label);
}

/** 칸을 새로 그리기 전에 치고 있던 칸(id)과 커서 자리를 기억해요. 없으면 null. */
function focusOf() {
  const a = document.activeElement;
  if (!cur || !a || !a.id || !cur.el.contains(a)) return null;
  let s = null;
  try {
    s = typeof a.selectionStart === 'number' ? [a.selectionStart, a.selectionEnd] : null;
  } catch {
    s = null;
  }
  return { id: a.id, s };
}

/** 새로 그린 같은 칸으로 커서를 되돌려요(뒤에서 목록을 받아 다시 그려도 치던 글자가 빠지지 않게). */
function refocus(f) {
  if (!f || !cur) return;
  const n = document.getElementById(f.id);
  if (!n || !cur.el.contains(n) || n.disabled) return;
  n.focus();
  if (f.s) {
    try {
      n.setSelectionRange(f.s[0], f.s[1]);
    } catch {
      // 고를 수 없는 칸
    }
  }
}

function render() {
  if (!cur) return;
  const keep = focusOf();
  draw();
  refocus(keep);
  agencyChanged();
}

function draw() {
  const sale = cur.getSale();
  cur.saleKey = viewKey(sale);
  cur.act = null;
  cur.serialNote = null;
  const el = clear(cur.el);
  el.append(h('h2', { class: 'slip-h' }, '판매 접수'));
  if (SL.idleNote) el.append(h('p', { class: 'notice slip-idle', role: 'status' }, listWord(SL.idleUnsure ? F.IDLE_UNSURE : F.IDLE_NOTE)));
  if (SL.wordsNote) el.append(h('p', { class: 'notice slip-words', role: 'status' }, SL.wordsNote));
  if (!SL.open) {
    const pr = printBtn();
    el.append(h('div', { class: 'slip-closed' },
      h('p', { class: 'muted' }, '손님 정보를 넣어 개통실로 보내요. 상담하면서 미리 적어도 돼요.'),
      h('div', { class: 'buttons slip-btns' }, pr.b, btn('접수', 'primary', openPanel)),
      pr.off ? h('p', { class: 'note slip-print-off' }, pr.off) : null));
    return;
  }
  if (SL.loading) {
    el.append(h('p', { class: 'muted' }, '목록을 불러오는 중이에요'));
    return;
  }
  if (SL.stage === 'done' && SL.sent) {
    el.append(doneBox(SL.sent));
    return;
  }
  if (SL.listsErr) el.append(h('p', { class: 'notice bad slip-off' }, SL.listsErr));
  if (office()) el.append(asBox());
  el.append(groupBox('손님', 'cust', sale), groupBox('접수 정보', 'deal', sale));
  cur.act = h('div', { class: 'slip-act' });
  el.append(cur.act);
  renderAct();
}

async function openPanel() {
  idleTick();
  SL.open = true;
  SL.lastInput = Date.now();
  if (!SL.lists) {
    SL.loading = true;
    render();
    await loadLists();
    SL.loading = false;
  }
  render();
  const name = document.getElementById('slip-cust-name');
  if (name) name.focus();
}

/** 대리점·판매루트 목록과 개통실의 매장·판매자(약속 2-5). 못 받으면 칸은 그대로 두고 알림 줄을 보여요. */
async function loadLists() {
  try {
    SL.lists = await api('GET', '/slips/lists');
    SL.listsErr = '';
  } catch (e) {
    SL.lists = null;
    SL.listsErr = e.status === 0 ? OFFLINE : e.message || OFFLINE;
  }
}

/**
 * 받아 둔 목록을 다시 받아요(대리점·매장·판매자 거절 뒤, 30분 지운 뒤 — 그 사이 [자료]에서 바뀌었을 수 있어요, 전체 점검
 * 이음새 4). 못 받으면 받아 둔 것을 그대로 둬요.
 */
async function refreshLists() {
  try {
    SL.lists = await api('GET', '/slips/lists');
    SL.listsErr = '';
  } catch {
    // 받아 둔 목록으로 계속해요.
  }
}

/** 개통실이 고른 매장 이름(일련번호 글의 '이 매장'). 직원이거나 고르지 않았으면 ''. */
function asPlaceName() {
  const p = ((SL.lists && SL.lists.as && SL.lists.as.places) || []).find(x => String(x.place_id) === String(SL.as.place_id));
  return p ? String(p.name) : '';
}

/** [일련번호는 개통실이 채워요]·유심만을 켜면 일련번호 알림 줄을 지우고, 끄면 다시 물어요(전체 점검 S2C-7). */
function serialFlagChanged(key) {
  if (key !== 'serial_later' && key !== 'usim_only') return;
  setSerialNote('');
  if (!SL.deal.serial_later && !SL.deal.usim_only && SL.deal.serial) serialCheck(SL.deal.serial);
}

/** 개통실·관리자: 맨 위의 매장·판매자 고르기(설계 5-8). 고르기 전엔 [접수]가 잠겨요. */
function asBox() {
  const a = (SL.lists && SL.lists.as) || { places: [], sellers: [] };
  const pick = (id, label, options, value, onPick) => {
    const sel = h('select', { id, name: id },
      options.map(([v, t]) => h('option', { value: v, selected: v === value }, t)));
    sel.addEventListener('change', () => {
      onPick(sel.value);
      touched();
      render();
      const again = document.getElementById(id);
      if (again) again.focus();
    });
    return h('div', { class: 'cs-f' }, h('label', { for: id }, label), sel);
  };
  const place = SL.as.place_id;
  const sellers = a.sellers.slice().sort((x, y) =>
    Number(String(y.place_id) === place) - Number(String(x.place_id) === place) || x.name.localeCompare(y.name, 'ko'));
  return h('fieldset', { class: 'cs-fs slip-as', disabled: SL.busy },
    h('legend', { class: 'cs-fsh' }, '누구의 접수인가요'),
    h('div', { class: 'cs-fsb' },
      pick('slip-as-place', '매장', [['', '매장 고르기'], ...a.places.map(p => [String(p.place_id), p.name])], place,
        v => {
          SL.as.place_id = v;
          if (SL.deal.serial && !SL.deal.serial_later && !SL.deal.usim_only) serialCheck(SL.deal.serial);
        }),
      pick('slip-as-seller', '판매자', [['', '판매자 고르기'], ...sellers.map(s => [s.name, s.name])], SL.as.seller,
        v => { SL.as.seller = v; })));
}

/** 이 칸을 지금 보일지(설계 5-2): 대리인은 미성년자·법인, 일련번호·유심은 유선이 아닐 때, 전 통신사는 이동일 때. */
function shown(fid, sale) {
  if (AGENT.includes(fid)) return SL.cust.kind === '미성년자' || SL.cust.kind === '법인';
  if (MOBILE_ONLY.includes(fid)) return !wiredOf(sale);
  if (fid === 'deal.prev_car') return !!sale && !wiredOf(sale) && sale.typ === '이동';
  return true;
}

function groupBox(title, group, sale) {
  const body = h('div', { class: 'cs-fsb' });
  for (const f of F.SLIP_FIELDS.filter(x => x.group === group && shown(x.id, sale))) body.append(field(f, sale), ...splitNote(f.id, SL.cust.kind));
  return h('fieldset', { class: 'cs-fs slip-g', 'data-g': group, disabled: SL.busy }, h('legend', { class: 'cs-fsh' }, title), body);
}

function field(f, sale) {
  const id = idOf(f.id);
  const key = f.id.split('.')[1];
  const obj = f.group === 'cust' ? SL.cust : SL.deal;
  const label = f.id === 'cust.rrn' && SL.cust.kind === '법인' ? '법인번호' : f.label;
  const wrap = h('div', { class: 'cs-f slip-f', 'data-f': f.id });
  /** 다시 그려야 하는 칸(보일 칸이 바뀜): 그린 뒤 같은 칸에 초점을 돌려줘요. */
  const redraw = () => {
    render();
    const again = document.getElementById(id);
    if (again) again.focus();
  };
  if (f.kind === 'flag') {
    if (key === 'serial_later') {
      const on = !!obj[key];
      wrap.append(h('span', { class: 'lb' }), btn(f.label, on ? 'toggle on' : 'toggle', () => {
        obj[key] = !obj[key];
        touched();
        serialFlagChanged(key);
        redraw();
      }, { id, 'aria-pressed': on ? 'true' : 'false', disabled: !!SL.deal.usim_only }));
    } else {
      const box = h('input', { id, name: id, type: 'checkbox', checked: !!obj[key] });
      box.addEventListener('change', () => {
        obj[key] = box.checked;
        touched();
        serialFlagChanged(key);
        redraw();
      });
      wrap.append(h('label', { class: 'chk', for: id }, box, f.label));
    }
    return wrap;
  }
  // 꼭 채울 칸은 이름 옆에 '필수'를 붙여요([접수]는 빠진 칸을 한 번에 하나씩만 알려 줘요, 전체 점검 SLIP-12).
  const need = F.mustFill(f.id, SL.deal);
  wrap.append(h('label', { for: id }, label, need ? h('span', { class: 'slip-req' }, '필수') : null));
  const choices = f.id === 'cust.kind' ? F.CUST_KINDS
    : f.id === 'deal.prev_car' ? F.PREV_CARS
      : f.id === 'deal.agency' ? agencies(sale) : null;
  if (choices) {
    const opts = f.id === 'cust.kind' ? choices.map(c => [c, c]) : [['', '고르기'], ...choices.map(c => [c, c])];
    // 목록에 없는 값(통신사를 바꿈)은 비워요. 대리점은 목록을 받고 견적이 있을 때만 봐요(상담이 처음 그려지기
    // 전에는 견적이 없어서, [상담]에 돌아올 때마다 고른 대리점이 지워지지 않게).
    if (obj[key] && !choices.includes(obj[key]) && (f.id !== 'deal.agency' || (SL.lists && sale))) obj[key] = '';
    if (f.id === 'deal.agency') {
      // 이 통신사의 대리점이 하나뿐이면 저절로 골라요(접수마다 다시 고르지 않게, 전체 점검 UX-8). 사람이 손댄 것이 아니라서
      // touched()는 부르지 않아요(30분 지우기 시계 · 요청 번호는 그대로). 단가표 칸에는 render()가 알려요.
      const auto = SL.lists && sale ? F.autoAgency(choices, obj[key], SL.agencyOff) : '';
      if (auto) {
        obj[key] = auto;
        SL.agencyAuto = auto;
      }
    }
    const sel = h('select', { id, name: id }, opts.map(([v, t]) => h('option', { value: v, selected: v === obj[key] }, t)));
    if (need) sel.setAttribute('aria-required', 'true');
    sel.addEventListener('change', () => {
      obj[key] = sel.value;
      if (f.id === 'deal.agency') {
        SL.agencyAuto = '';
        SL.agencyOff = sel.value ? '' : F.autoAgency(choices, '');
      }
      touched();
      if (f.id === 'cust.kind') {
        kindPicked(sel.value);
        redraw();
      }
      if (f.id === 'deal.agency') agencyChanged();
    });
    wrap.append(sel);
    if (f.id === 'deal.agency' && !choices.length) {
      wrap.append(h('p', { class: 'note slip-agency-note' }, F.agencyEmptyNote(!!SL.lists, !!sale)));
    }
    return wrap;
  }
  const attrs = { id, name: id, autocomplete: 'off', maxlength: f.max || null, placeholder: f.ph || null };
  if (f.kind === 'money') Object.assign(attrs, { type: 'text', inputmode: 'numeric', placeholder: '0' });
  else if (f.kind === 'phone') Object.assign(attrs, { type: 'text', inputmode: 'tel' });
  else if (f.kind !== 'area') attrs.type = 'text';
  if (f.kind === 'area') attrs.rows = 2;
  const input = h(f.kind === 'area' ? 'textarea' : 'input', attrs);
  input.value = obj[key] == null ? '' : String(obj[key]);
  if (need) input.setAttribute('aria-required', 'true');
  if (key === 'serial') input.disabled = !!(SL.deal.serial_later || SL.deal.usim_only);
  // 이름 칸(고객명·대리인·관계·은행·예금주)은 숫자를, 계좌는 숫자·하이픈 말고를 칠 때 바로 빼요(한글 조합 중엔 기다려요).
  // 법인이면 고객명 · 예금주의 숫자는 빼지 않아요(등록된 법인 이름에는 숫자가 들어갈 수 있어요, 전체 점검 SLIP-10).
  const tk = F.typeKind(f.id);
  const tNote = tk ? h('p', { class: 'note slip-type-note', role: 'status' }) : null;
  if (tNote) tNote.hidden = true;
  const filterNow = () => {
    const v = input.value;
    const t = F.typeFilter(f.id, v, SL.cust.kind === '법인');
    if (t === v) return;
    const at = Math.max(0, (input.selectionStart == null ? v.length : input.selectionStart) - (v.length - t.length));
    input.value = t;
    try { input.setSelectionRange(at, at); } catch { /* 고를 수 없는 칸 */ }
    tNote.textContent = F.TYPE_NOTE[tk];
    tNote.hidden = false;
  };
  input.addEventListener('input', e => {
    if (tk && !e.isComposing) filterNow();
    obj[key] = input.value;
    if (key === 'serial') setSerialNote('');
    touched();
  });
  if (tk) {
    input.addEventListener('compositionend', () => {
      filterNow();
      obj[key] = input.value;
    });
    input.addEventListener('blur', () => { tNote.hidden = true; });
  }
  // 붙여 넣은 번호 · 이름은 칸을 떠날 때 서버가 받는 꼴로 고쳐 보여요(점 · +82 · ㈜ · 보이지 않는 글자, 보낼 때와 같은 도우미 — 설치 전 점검 TEXT-1).
  input.addEventListener('blur', () => {
    const v = F.cleanField(key, input.value);
    if (v !== input.value) obj[key] = input.value = v;
  });
  if (f.id === 'cust.addr') {
    // 사장님 기본 검사 ⑥: [주소 찾기]가 다음 주소 검색을 따로 뜨는 작은 창으로 열어요(화면이 밀리지 않게).
    const aNote = h('p', { class: 'note slip-addr-note', id: 'slip-addr-note', role: 'status' });
    aNote.hidden = true;
    wrap.append(h('div', { class: 'slip-addr-row' }, input, btn('주소 찾기', null, () => addrOpen(id), { id: 'slip-addr-find' })), aNote);
  } else {
    wrap.append(input);
  }
  if (tNote) wrap.append(tNote);
  const chips = key === 'route' ? (SL.lists && SL.lists.routes) || [] : key === 'usim' ? F.USIM_KINDS : [];
  if (chips.length) {
    wrap.append(h('div', { class: 'slip-chips' }, chips.map(text => btn(text, 'chip', () => {
      obj[key] = text;
      input.value = text;
      touched();
      input.focus();
    }))));
  }
  if (key === 'serial') {
    hearSerial(input, setSerialNote);
    input.addEventListener('change', () => serialCheck(F.cleanField(key, input.value)));
    cur.serialNote = h('p', { class: 'note slip-serial-note', role: 'status' }, SL.serialNote);
    wrap.append(cur.serialNote);
  }
  return wrap;
}

/** 지금 기다리는 주소 창 방송(한 번에 하나). */
let addrBc = null;

function addrSay(text, err) {
  const n = document.getElementById('slip-addr-note');
  if (!n) return;
  n.textContent = text;
  n.className = err ? 'note err slip-addr-note' : 'note slip-addr-note';
  n.hidden = !text;
}

/**
 * 택배주소 찾기 창을 열어요. 창(/pc/addr.html)은 다음 스크립트를 받는 남의 코드라 이 화면과 갈라 두고(opener 끊기 ·
 * COOP), 고른 주소만 같은 출처 방송으로 받아요. 이 창의 표가 맞는 값만 칸에 넣어요(다른 탭에서 연 창은 무시).
 */
function addrOpen(inputId) {
  if (addrBc) addrBc.close();
  const nonce = F.addrNonce();
  const bc = new BroadcastChannel('gp-addr');
  addrBc = bc;
  bc.onmessage = e => {
    const text = F.addrPick(e.data, nonce);
    if (!text) return;
    bc.close();
    if (addrBc === bc) addrBc = null;
    SL.cust.addr = text;
    touched();
    const el = document.getElementById(inputId);
    if (el) {
      el.value = text;
      el.focus();
      try { el.setSelectionRange(text.length, text.length); } catch { /* 고를 수 없는 칸 */ }
    }
    addrSay('상세주소(동·호수)를 이어서 적어 주세요');
  };
  const w = window.open(`/pc/addr.html#${nonce}`, 'gp_addr', 'popup,width=520,height=700');
  if (!w) {
    bc.close();
    addrBc = null;
    addrSay('팝업이 막혔어요. 주소창 오른쪽에서 팝업을 허용하거나 칸에 직접 적어 주세요', true);
    return;
  }
  try { w.opener = null; } catch { /* 이미 다른 묶음 */ }
  // 닫지 않고 또 누르면 같은 창이 새 표만 받아요: 뒤에 가려져 있어도 앞으로 올려요(전체 점검 SLIP-2).
  try { w.focus(); } catch { /* 올릴 수 없는 창 */ }
  addrSay('');
}

function agencies(sale) {
  const all = SL.lists && SL.lists.agencies;
  return sale && all && Array.isArray(all[F.carShort(sale)]) ? all[F.carShort(sale)] : [];
}

function setSerialNote(text) {
  SL.serialNote = text;
  if (cur && cur.serialNote) cur.serialNote.textContent = text;
}

/** 일련번호 칸을 벗어나면 재고·30일 겹침을 한 줄로 알려요(막기는 서버가 해요). 못 물으면 조용히 넘어가요. */
async function serialCheck(value) {
  const n = F.normSerial(value);
  if (!n) {
    setSerialNote('');
    return;
  }
  try {
    const ans = await api('GET', '/slips/serial?n=' + encodeURIComponent(n));
    if (F.normSerial(SL.deal.serial) === n) setSerialNote(F.serialText(ans, asPlaceName()));
  } catch {
    // 알림 줄일 뿐이라 비워 둬요.
  }
}

/** 아래 단추 줄: 입력 중이면 [접수], 확인 한 장이면 [접수 확정], 답을 못 받았으면 [다시 보내기]. 글은 단추 아래. */
function renderAct() {
  if (!cur || !cur.act) return;
  const box = clear(cur.act);
  if (SL.stage === 'edit' || !SL.body) {
    const go = btn('접수', 'primary slip-go', submit);
    const asNeed = office() && !(SL.as.place_id && SL.as.seller);
    go.disabled = SL.busy || checking || asNeed;
    const pr = printBtn();
    box.append(h('div', { class: 'buttons slip-btns' }, pr.b, go));
    if (pr.off) box.append(h('p', { class: 'note slip-print-off' }, pr.off));
    if (asNeed) box.append(h('p', { class: 'note slip-as-need' }, AS_NEED));
    if (checking) box.append(h('p', { class: 'note slip-checking', role: 'status' }, CHECKING));
  } else {
    box.append(sumBox());
  }
  if (SL.err) box.append(h('p', { class: 'note err slip-err', role: 'alert' }, SL.err));
  if (SL.unsure && SL.stage !== 'fail') box.append(h('p', { class: 'notice bad slip-unsure' }, listWord(UNSURE)));
  markFault();
}

/**
 * 문제가 있는 칸 바로 아래에도 같은 글을 두고 그 칸에 표시해요(긴 칸에서 단추 아래 글이 화면 밖에 있어도 무엇이 틀렸는지
 * 보이게, 전체 점검 UX-4). 단추 줄을 그릴 때마다 지금 상태로 다시 맞춰요: 문제가 없어졌으면 지워요.
 */
function markFault() {
  for (const n of cur.el.querySelectorAll('.slip-fault')) n.remove();
  for (const n of cur.el.querySelectorAll('[aria-invalid]')) n.removeAttribute('aria-invalid');
  if (!SL.err || !SL.errAt) return;
  const wrap = [...cur.el.querySelectorAll('.slip-f')].find(n => n.dataset.f === SL.errAt);
  if (!wrap) return;
  wrap.append(h('p', { class: 'note err slip-fault' }, SL.err));
  const el = document.getElementById(idOf(SL.errAt));
  if (el && wrap.contains(el)) el.setAttribute('aria-invalid', 'true');
}

/**
 * [서식지 인쇄] · [견적서·안내장] 단추와 꺼진 까닭(없으면 ''). 접수 칸을 펼치지 않아도 보여요(판매 ③ 설계 5-5).
 * 두 단추는 같은 규칙으로 꺼져요(판매 ③-2 설계 5-5-2).
 */
function printBtn() {
  const fi = formsOf();
  const off = !fi ? FORM_NO_QUOTE : fi.etc ? FORM_ETC : '';
  const opt = { disabled: !!off || SL.busy, title: off || null };
  const b = [btn('서식지 인쇄', 'slip-print', () => printForms(), opt), btn('견적서·안내장', 'slip-ep', printNotice, opt)];
  return { b, off };
}

/**
 * 견적서·안내장의 상담 값(notice-vals 입력): 지금 견적 + 접수 칸의 유심. 손님 값은 넣지 않아요. 공시지원금을 손으로
 * 고쳤으면 supEdit도 넘겨요(견적서에 '직접 입력'으로 찍어요, 전체 점검 2차 MFLOWSALE-3).
 */
function noticeOf(fi) {
  return {
    mode: fi.mode, cur: fi.cur, S: fi.S, D: fi.D, planRow: fi.planRow, dev: fi.dev, usim: F.cleanText(SL.deal.usim),
    supEdit: supEditOf(cur.getSale()),
  };
}

/**
 * 유심만 접수면 인쇄 전에 한 번 물어요: 상담에서 자리만 채운 단말과 그 할부 금액이 종이에 그대로 찍혀요(전체 점검 SLIP-1).
 * 인쇄해도 되면 true(유심만이 아니면 묻지 않아요).
 */
async function usimPrintOk(doc) {
  if (!cur) return false;
  idleTick();
  const sale = cur.getSale();
  if (!sale || wiredOf(sale) || !SL.deal.usim_only || SL.busy) return true;
  const gen = SL.gen;
  const yes = await askYes(F.usimPrintAsk(doc));
  return yes && gen === SL.gen;
}

/** [견적서·안내장] 창을 열어요(위치표 없이도). 서식지 인쇄 기억은 건드리지 않아요(판매 ③-2 설계 5-5-5). */
async function printNotice() {
  if (!(await usimPrintOk('견적서·안내장'))) return;
  const fi = formsOf();
  if (!cur || !fi || fi.etc || SL.busy) return;
  idleTick();
  if (SL.lastInput) SL.lastInput = Date.now();
  const p = printBase(fi);
  await openNotice({ head: printHead(fi), notice: noticeOf(fi), place_id: p.place_id, seller: p.base.who.seller });
}

/**
 * 인쇄 창을 열어요. 값은 지금 견적 + 접수 칸의 대리점·일련번호·유심(손님 값은 연령 고르기에만).
 * 인쇄했으면 인쇄 기억을 채워요: 지문은 그때 값, 날은 처음 한 번만, 서식·연령·매장·찍기는 마지막 것.
 * place는 [서식지 다시 인쇄]가 넘기는 접수 매장이에요(인쇄한 매장과 다를 때만. 없으면 앞서 인쇄한 매장으로 열어요).
 */
async function printForms(place) {
  if (!(await usimPrintOk('서식지'))) return;
  const fi = formsOf();
  if (!cur || !fi || fi.etc || SL.busy) return;
  // 30분이 지났으면 먼저 지우고, 아니면 누른 것도 손댄 것으로 쳐요(손님이 서식지를 쓰는 동안 지우지 않게).
  idleTick();
  if (SL.lastInput) SL.lastInput = Date.now();
  const gen = SL.gen;
  const p = printBase(fi);
  // 앞서 인쇄했으면 그때 고른 서식·연령·매장·찍기로 열어요(다시 인쇄가 고른 것을 잊지 않게, 전체 점검 F3-7).
  const r = await openPrint({
    st: p.st, head: printHead(fi), base: p.base, auto: { age: p.auto, why: '' }, place_id: p.place_id, carShort: p.carShort,
    mem: PR.docs ? { docs: PR.docs, auto: PR.auto, age: PR.age, ageAuto: PR.ageAuto, place_id: place || PR.place_id, storeOn: PR.storeOn } : null,
    notice: noticeOf(fi),
  });
  if (!r || gen !== SL.gen) return;
  PR = {
    fp: fingerprint(r.input), date: PR.date || p.today, docs: r.docs, auto: r.auto, age: r.age, ageAuto: p.auto, place_id: r.place_id,
    storeOn: r.storeOn, seller: r.seller,
  };
  // 인쇄도 손댄 것으로 쳐요: 접수 칸을 펼치지 않고 인쇄해도 30분 지우기가 인쇄 기억을 지워요(다음 손님에게 남지 않게).
  SL.lastInput = Date.now();
}

/** 인쇄 값의 바탕: 지금 견적 + 접수 칸의 대리점·일련번호·유심 + 판매사. 손님 값은 연령 고르기(auto)에만 써요. */
function printBase(fi) {
  const sale = cur.getSale();
  const today = kstDate();
  const auto = fi.mode === 'w' ? '성인' : ageOf(SL.cust.kind, SL.cust.rrn, today);
  const d = SL.deal;
  const base = {
    mode: fi.mode, cur: fi.cur, S: fi.S, D: fi.D, planRow: fi.planRow, card: fi.card,
    deal: { agency: d.agency, prev_car: d.prev_car, serial: d.serial, serial_later: !!(d.serial_later || d.usim_only), usim: F.cleanText(d.usim) },
    kind: SL.cust.kind,
    who: { seller: office() ? SL.as.seller : cur.ctx.session.name || '' },
    date: today,
    time: kstTime(),
  };
  return {
    base, auto, today, st: stOf(fi, auto, auto),
    place_id: office() ? SL.as.place_id : null, carShort: sale ? F.carShort(sale) : '',
  };
}

/** formFor가 인쇄 값을 못 받았을 때 돌려주는 표시(서버에 닿지 않음 · 8초 안에 답이 없음). */
const FORM_LATE = Object.freeze({ late: true });

/**
 * [접수] 때 붙일 인쇄 값(약속 1-7). 인쇄 기억이 있으면 그때 서식·연령·매장·찍기·첫 인쇄 날로, 없거나 다른 상품의
 * 인쇄면(formNow가 봐요) 기본값으로. 개통실의 매장은 늘 접수 매장이에요: 다른 매장으로 인쇄하고 [그대로 접수]를 골라도, 나중에
 * 목록의 [서식지 다시 인쇄]가 장부와 같은 매장으로 찍게요(설계 5-7, 설치 전 점검 PCSLIP-3).
 * 위치표가 없거나 고를 서식이 없으면 null(붙일 값이 없어요). 서버에 닿지 않거나
 * 8초 안에 답이 없으면 FORM_LATE(인쇄 값 없이 접수하고, 확인 한 장에 못 붙였다고 알려요, 전체 점검 UX-9).
 * → {input, form}
 */
async function formFor() {
  const fi = formsOf();
  if (!cur || !fi || fi.etc) return null;
  const p = printBase(fi);
  try {
    return await F.waitOr(formNow({
      st: p.st, base: p.base, auto: p.auto, carShort: p.carShort, place_def: p.place_id,
      age: PR.age, ageAuto: PR.ageAuto, place_id: p.place_id || PR.place_id, storeOn: PR.storeOn, docs: PR.docs, docsAuto: PR.auto,
      date: PR.date || p.today,
    }), FORM_WAIT_MS, FORM_LATE);
  } catch {
    return FORM_LATE;
  }
}

function sumBox() {
  const rows = F.summary(SL.body);
  const ps = SL.psum || { rows: [], warns: [] };
  rows.push(...ps.rows);
  if (SL.body.form) rows.push(FORM_SUM);
  else if (SL.formLost) rows.push(FORM_LOST);
  if (SL.body.as) {
    const place = ((SL.lists && SL.lists.as && SL.lists.as.places) || []).find(p => p.place_id === SL.body.as.place_id);
    rows.unshift(['매장', place ? place.name : ''], ['판매자', SL.body.as.seller]);
  }
  const last = SL.stage === 'fail'
    ? btn('다시 보내기', 'primary', () => send(false), { disabled: SL.busy })
    : btn('접수 확정', 'primary', () => send(false), { disabled: SL.busy });
  // 표시를 붙이느라 특이사항 끝이 잘렸으면 같은 줄에서 알려요(판매사가 적은 글 = SL.deal.note 로 세요).
  const marks = marksOf(SL.body.sale);
  const supW = F.supWarn(sentSupOf(SL.body.sale), SL.deal.note, marks);
  const cutW = supW ? '' : F.markWarn(SL.deal.note, marks);
  const insW = F.usimInsWarn(SL.body.sale, SL.deal);
  const carW = F.sameCarWarn(SL.body);
  return h('div', { class: 'slip-sum' },
    h('h3', null, '보내기 전에 한 번 더 봐 주세요'),
    h('table', { class: 'slip-sum-t' }, h('tbody', null, rows.map(([k, v]) => h('tr', null, h('th', null, k), h('td', null, v))))),
    // 단가표 경고(지역 다름 · 받은 돈 다름)는 알리기만 해요(접수는 막지 않아요, 판매 ④ 설계 5-6).
    ps.warns.map(w => h('p', { class: 'cs-warn slip-price-warn' }, w)),
    // 공시지원금을 손으로 고친 접수도 알리기만 해요(특이사항 맨 앞에 같은 표시가 붙어 개통실도 봐요).
    supW ? h('p', { class: 'cs-warn slip-sup-warn' }, supW) : null,
    cutW ? h('p', { class: 'cs-warn slip-mark-warn' }, cutW) : null,
    // 유심만인데 저절로 고른 보험이 들어가는 접수도 알리기만 해요(설치 전 점검 PCSLIP-4).
    insW ? h('p', { class: 'cs-warn slip-ins-warn' }, insW) : null,
    // 번호이동인데 전 통신사가 새 통신사와 같아도 알리기만 해요(설치 전 점검 HANDSELL-7).
    carW ? h('p', { class: 'cs-warn slip-car-warn' }, carW) : null,
    h('p', { class: 'notice slip-lock' }, LOCK_NOTE),
    h('div', { class: 'buttons' }, last),
    // 답을 기다리는 동안 눌렸다는 것을 알려요(느린 서버에서 멈춘 것처럼 보이지 않게, 전체 점검 SLIP-3).
    SL.busy ? h('p', { class: 'note slip-sending', role: 'status' }, SENDING) : null);
}

/** 금액 칸 글 → 원(빈칸은 0). 숫자가 아니거나 1억 원 이상이면 null. */
function moneyOf(text) {
  const t = String(text == null ? '' : text).replace(/[,\s원]/g, '');
  if (t === '') return 0;
  return /^[0-9]{1,8}$/.test(t) ? Number(t) : null;
}

/**
 * 보낼 몸(약속 1-1): 숨은 칸의 값은 빈 글로, 금액은 숫자로. 글 칸은 먼저 다듬어요(붙여 넣은 TAB은 빈칸으로, 다른 조절 글자는
 * 빼요. 줄바꿈은 특이사항 · 판매 메모에만 남겨요): 확인 한 장이 보낼 값 그대로예요(전체 점검 SLIP-9).
 */
function bodyOf(sale) {
  const cust = F.cleanGroup(SL.cust);
  if (cust.kind !== '미성년자' && cust.kind !== '법인') for (const k of AGENT) cust[k.split('.')[1]] = '';
  const deal = F.cleanGroup(SL.deal, ['note', 'memo']);
  for (const k of MONEY) deal[k] = moneyOf(deal[k]);
  // 공시지원금을 손으로 고친 접수(전체 점검 CONSULT-15 · CALC-5)와 장부에 칸이 없는 것(제휴카드 카드가 · 유선 추가판매 · TV2 셋톱,
  // 설치 전 점검 PCSLIP-2 · 8)은 특이사항 맨 앞에 표시를 붙여요(접수 몸의 다른 칸은 그대로).
  deal.note = F.markNote(deal.note, marksOf(sale));
  if (wiredOf(sale)) {
    Object.assign(deal, { prev_car: '', serial: '', serial_later: false, usim_only: false, usim: '' });
  } else {
    if (sale.typ !== '이동') deal.prev_car = '';
    if (deal.usim_only) deal.serial_later = false;
    if (deal.usim_only || deal.serial_later) deal.serial = '';
  }
  const body = { req: '', cust, sale, deal };
  if (office()) body.as = { place_id: Number(SL.as.place_id), seller: SL.as.seller };
  // 판매 ④: 단가표 칸에서 고른 값(서버가 그 판 · 지금 설정으로 다시 계산해 남겨요). 세컨 · 유선 · 기타는 붙이지 않아요.
  const price = priceReqOf(sale);
  if (price) body.price = price;
  return body;
}

/** 첫 문제: 글을 단추 아래와 그 칸 아래에 두고 그 칸에 초점(상담 칸이면 단추 아래 글만). */
function fault(fid, msg) {
  toEdit();
  SL.err = msg;
  SL.errAt = fid || '';
  renderAct();
  const el = fid ? document.getElementById(idOf(fid)) : null;
  if (el) el.focus();
  // 칸 아래 글이 화면 밖에 걸렸으면 보이는 데까지만 움직여요.
  const note = cur.el.querySelector('.slip-fault');
  if (note) note.scrollIntoView({ block: 'nearest' });
}

/** [접수]: 목록 → 견적 → 금액 칸 → 검사(약속 6-1 check, 서버와 같은 글) → 확인 한 장. */
/** [접수]가 인쇄 값을 만드는 중(두 번 눌러도 한 번만). */
let checking = false;
const CHANGED_WHILE = '확인하는 사이 값이 바뀌었어요. [접수]를 다시 눌러 주세요';
const MINOR_ASK = '주민번호로 보면 미성년자예요. 구분을 미성년자로 바꾸고 법정대리인을 적어야 해요';

async function submit() {
  // 30분이 지났으면 앞 손님 값으로 확인 한 장을 만들지 않고 먼저 지워요. 누른 것도 손댄 것으로 쳐요(전체 점검 S2D-2, 앱과 같게).
  if (SL.busy || checking || idleTick()) return;
  if (SL.lastInput) SL.lastInput = Date.now();
  SL.err = '';
  SL.errAt = '';
  if (!SL.lists) {
    // 목록을 받는 동안(느린 연결이면 몇 초) [접수]를 잠그고 한 줄로 알려요: 두 번 눌러도 한 번만 받아요(전체 점검 UX-9, 앱과 같게).
    const gen0 = SL.gen;
    checking = true;
    renderAct();
    try {
      await loadLists();
    } finally {
      checking = false;
      render();
    }
    // 기다리는 사이 접수 칸을 비웠으면([새 상담]) 여기서 멈춰요.
    if (gen0 !== SL.gen) return;
    // 못 받았으면 단추 아래에도 까닭을 남겨요(맨 위 알림 줄은 긴 칸에서 안 보여요, 전체 점검 SLIP-12).
    if (!SL.lists) return fault(null, SL.listsErr || OFFLINE);
  }
  const sale = cur.getSale();
  if (!sale) return fault(null, NO_SALE);
  for (const k of MONEY) {
    if (moneyOf(SL.deal[k]) === null) return fault('deal.' + k, '금액은 숫자로 적어 주세요');
  }
  const body = bodyOf(sale);
  const bad = F.check(body);
  if (bad) return fault(bad.field, bad.msg);
  const gen = SL.gen;
  // 구분은 개인인데 주민번호로는 미성년자면 한 번 물어요. 막지는 않아요: 그대로 접수할 수도 있어요(전체 점검 SLIP-5).
  if (F.minorAsAdult(body.cust, kstDate())) {
    const pick = await askChoice(MINOR_ASK, [['fix', '구분 바꾸기'], ['keep', '그대로 접수']]);
    if (gen !== SL.gen || SL.busy) return;
    if (pick === 'fix') {
      SL.cust.kind = '미성년자';
      touched();
      kindPicked('미성년자');
      render();
      const agent = document.getElementById(idOf('cust.agent'));
      if (agent) agent.focus();
      return;
    }
    if (pick !== 'keep') return;
  }
  if (!(await grownOk(body.cust)) || gen !== SL.gen || SL.busy) return;
  // 판매 ③ 설계 5-6: 인쇄한 값과 지금 값이 다르면 묻고(인쇄 때 빈칸이 채워진 것은 빼요), 인쇄 값을 붙여요.
  // 인쇄 값을 만드는 동안(느린 서버면 몇 초) [접수]를 잠그고 한 줄로 알려요(눌렸는지 알 수 있게, 전체 점검 SLIP-3).
  const onGo = !!cur.act && cur.act.contains(document.activeElement);
  checking = true;
  renderAct();
  let fm;
  let lost = false;
  try {
    fm = await formFor();
    // 못 받은 것은 없는 것(null)으로 다루되, 확인 한 장에 알리게 적어 둬요.
    if (fm === FORM_LATE) {
      fm = null;
      lost = true;
    }
  } finally {
    checking = false;
    renderAct();
    // 단추 줄을 새로 그려서 잃은 초점을 [접수]에 돌려줘요(그사이 다른 칸으로 옮겼으면 그대로 둬요).
    const go = onGo && cur.act ? cur.act.querySelector('button.slip-go') : null;
    if (go && !go.disabled && document.activeElement === document.body) go.focus();
  }
  if (gen !== SL.gen || SL.busy) return;
  // 개통실이 매장을 고르기 전에 인쇄했으면 종이의 매장이 접수 매장과 다를 수 있어요. 지문에는 매장이 없어서 따로 봐요.
  // [서식지 다시 인쇄]는 접수 매장으로 열어요(설치 전 점검 PCSLIP-3).
  const asPlace = office() ? Number(SL.as.place_id) : 0;
  const place = PR.fp && PR.storeOn && PR.place_id && asPlace && PR.place_id !== asPlace ? asPlace : null;
  if (PR.fp && !fm) {
    // 인쇄했는데 지금 값과 맞춰 보지 못했어요(위치표·설정을 못 받음, 서식이 없는 상품으로 바뀜): 말없이 넘기지 않아요(전체 점검 F3-6).
    const fi = formsOf();
    const opts = fi && !fi.etc ? [['again', '서식지 다시 인쇄'], ['keep', '그대로 접수']] : [['keep', '그대로 접수']];
    const pick = await askChoice('인쇄한 서식지와 지금 값을 맞춰 보지 못했어요', opts);
    if (gen !== SL.gen) return;
    if (pick === 'again') return printForms(place);
    if (pick !== 'keep') return;
  }
  if (PR.fp && fm) {
    const diff = diffPrint(PR.fp, fingerprint(fm.input));
    if (place) diff.push('매장');
    // 판매자도 지문에 없어요: 종이에 찍힌 이름과 지금 판매자가 다르면 물어요(판매자를 고르기 전에 찍었으면 빈칸이라 묻지 않아요, 설치 전 점검 LEFT-4).
    if (PR.seller && PR.seller !== fm.form.vals.seller) diff.push('판매자');
    if (diff.length) {
      const pick = await askChoice(`인쇄한 서식지와 달라요: ${diff.join(' · ')}`, [['again', '서식지 다시 인쇄'], ['keep', '그대로 접수']]);
      if (gen !== SL.gen) return;
      if (pick === 'again') return printForms(place);
      if (pick !== 'keep') return;
    }
  }
  // 인쇄 값을 받거나 묻는 사이 칸을 고쳤으면 옛 값으로 확인 한 장을 만들지 않아요(전체 다시 점검 P1).
  const saleNow = cur.getSale();
  if (!saleNow || JSON.stringify(bodyOf(saleNow)) !== JSON.stringify(body)) return fault(null, CHANGED_WHILE);
  // 서버가 받는 크기(8KB)를 넘으면 인쇄 값 없이 접수해요(접수가 먼저).
  if (fm && formFits(fm.form)) body.form = fm.form;
  else if (fm) lost = true;
  // 확인 한 장의 단가표 줄 · 경고(판매 ④ 설계 5-6): 받은 돈 = 현금 + 이체 + 추입. 매장 지역은 개통실이면 고른 매장.
  const region = cur.hooks.priceRegion ? cur.hooks.priceRegion(office() ? SL.as.place_id : null) : null;
  SL.psum = sumLines(priceOf(saleNow), region, paidOf(body.deal));
  SL.priceDrop = false;
  SL.formDrop = false;
  SL.formLost = lost;
  SL.wextra = wextraOf(saleNow);
  SL.said = cur.hooks.words ? cur.hooks.words() : null;
  SL.body = body;
  SL.stage = 'sum';
  renderAct();
}

/** [접수 확정]·[다시 보내기]: 같은 몸·같은 req로 보내요. 누르자마자 단추가 잠겨요. */
/** 단가표 값을 빼고 접수했을 때 끝난 칸에 남기는 한 줄. */
const PRICE_DROPPED = '단가표 값은 서버가 받지 않아 빼고 접수했어요';

async function send(dupOk) {
  // 30분이 지났으면 앞 손님 값을 보내지 않고 먼저 지워요(전체 점검 S2D-2, 앱과 같게).
  if (SL.busy || !SL.body || idleTick()) return;
  if (SL.lastInput) SL.lastInput = Date.now();
  SL.busy = true;
  SL.err = '';
  const gen = SL.gen;
  if (!SL.req) SL.req = crypto.randomUUID();
  const body = { ...SL.body, req: SL.req };
  if (dupOk) body.dup_ok = true;
  renderAct();
  lockFields(true);
  try {
    // keepScreen: 이 요청의 401은 아래 catch가 '보내는 중'을 내린 뒤 로그인 화면으로 돌려요(6차 점검 G2-1-self401).
    const r = await api('POST', '/slips', body, { timeoutMs: SEND_MS, keepScreen: true });
    if (gen !== SL.gen) return;
    SL.busy = false;
    // 빼고 다시 보낸 값(단가표 · 인쇄 값)은 끝난 칸에 한 줄씩 남겨요.
    const dropped = [...(SL.priceDrop ? [PRICE_DROPPED] : []), ...(SL.formDrop ? [FORM_DROPPED] : [])];
    SL.sent = dropped.length ? { ...r.slip, warn: [...(r.slip.warn || []), ...dropped] } : r.slip;
    SL.priceDrop = false;
    SL.formDrop = false;
    SL.stage = 'done';
    PR = blankPR();
    SL.deal = blankDeal();
    SL.agencyAuto = '';
    SL.agencyOff = '';
    SL.body = null;
    SL.req = null;
    SL.serialNote = '';
    SL.unsure = false;
    splitClear();
    // 이 손님은 끝났어요: 약속 글은 다음 손님 때 비울 수 있게 기억하고(clearForNext), 상담의 기변 기억은 바로 버려요. [새 손님 접수]를
    // 누르기 전에 다음 손님 상담을 먼저 만들기도 해요(설치 전 점검 PCCONSULT-10 다시 검토).
    SL.words = SL.said;
    SL.wordsNote = '';
    forget(null);
    render();
  } catch (e) {
    if (gen !== SL.gen) return;
    SL.busy = false;
    lockFields(false);
    if (shouldLogout(e.status, e.code)) {
      // 접수 자신이 받은 401은 서버가 세션 문지기에서 거절한 것이라 저장되지 않았어요: '보내는 중'으로 세지 않고 로그인 화면으로
      // 가요(로그인 화면 글에 [내 접수] 말을 붙이지 않게). [다시 보내기]였으면 앞 시도의 답을 못 받았으니(fail) 말이 그대로 붙어요.
      window.dispatchEvent(new Event('gp-logout'));
      return;
    }
    if (e.code === 'network' || !(e.status >= 400 && e.status < 500)) {
      // 4xx(서버가 안 받음)가 아니면 — 연결 끊김·5xx·200인데 몸이 깨짐 — 서버가 받았는지 모르니 같은 req를 둬요.
      // 서버는 같은 req에 처음 답을 그대로 줘요.
      SL.stage = 'fail';
      SL.err = e.code === 'network' ? NO_ANSWER : e.message;
      SL.unsure = true;
      renderAct();
      return;
    }
    SL.req = null;
    if (e.field === 'deal.agency' || String(e.field || '').startsWith('as.')) {
      // 그 사이 [자료]에서 대리점·매장·판매자가 바뀌었을 수 있어요: 목록을 다시 받아 고르기 칸을 다시 그린 뒤 그 칸을
      // 알려요(전체 점검 이음새 4 · 새 눈 I3, 앱과 같게). 받는 동안 확인 한 장은 닫아 둬요(같은 몸을 또 보내지 않게).
      toEdit();
      renderAct();
      await refreshLists();
      if (gen !== SL.gen) return;
      render();
    }
    if (gen !== SL.gen) return;
    if (e.field === 'form' && SL.body && SL.body.form) {
      // 서버가 인쇄 값만 받지 않았어요(약속 1-7): 접수가 먼저라 인쇄 값 없이 새 req로 다시 보내요.
      const { form: _drop, ...rest } = SL.body;
      SL.body = rest;
      SL.formDrop = true;
      return send(dupOk);
    }
    if (e.field === 'price' && SL.body && SL.body.price) {
      // 서버가 단가표 값만 받지 않았어요(그 사이 판 · 설정이 바뀜 등). 접수는 막지 않아요(판매 ④ 설계 5-6): 값 없이 새 req로
      // 다시 보내고, 끝난 칸에 한 줄 남겨요.
      const { price: _drop, ...rest } = SL.body;
      SL.body = rest;
      SL.priceDrop = true;
      return send(dupOk);
    }
    if (e.code === 'slip_dup' && office()) {
      renderAct();
      const yes = await askYes(`이미 접수된 일련번호예요(${e.no || ''} · ${e.store || ''}). 그래도 접수할까요?`);
      if (yes && gen === SL.gen && SL.body) send(true);
      return;
    }
    if (e.code === 'slip_dup') return fault('deal.serial', `${e.message} (앞 접수 ${e.no || ''})`);
    if (e.field) return fault(e.field, e.message);
    toEdit();
    SL.err = e.message;
    renderAct();
  }
}

/**
 * 접수가 끝난 뒤: 접수번호 · 장부 상태 · 경고, [같은 손님으로 …](다음 상담마다 하나, 앱과 같은 이름 — 전체 점검 UX-11) ·
 * [새 손님 접수](전체 점검 SLIP-11) · [새 상담]. 손님 칸은 보이지 않아요.
 */
function doneBox(v) {
  const nexts = cur.hooks.nexts ? cur.hooks.nexts() : [];
  const state = v.ledger && v.ledger.state;
  return h('div', { class: 'slip-done' },
    h('p', { class: state === 'stuck' ? 'notice bad' : state === 'sent' ? 'notice ok' : 'notice' },
      `접수 ${v.no} · ${F.ledgerText(v.ledger)}`),
    // 어느 매장 · 누구 이름으로 들어갔는지(판매사는 매장을 고르지 않아요: 틀렸으면 바로 개통실에 알릴 수 있게, 전체 점검 CRITIC-2).
    F.filedText(v) ? h('p', { class: 'note slip-filed' }, F.filedText(v)) : null,
    (v.warn || []).map(w => h('p', { class: 'cs-warn' }, w)),
    h('div', { class: 'buttons' },
      nexts.map(([mode, label]) => btn(F.nextSameLabel(label), null, () => nextSame(mode))),
      btn('새 손님 접수', null, newCustomer),
      btn('새 상담', 'ghost', () => (cur.hooks.newConsult ? cur.hooks.newConsult() : slipClear('all')))));
}

function nextSame(mode) {
  // 30분이 지났으면 앞 손님 값으로 다음 상담을 열지 않고 먼저 지워요(앱과 같게, 전체 점검 2차 MSEAMPC-6).
  if (idleTick()) return;
  // 단추를 그린 뒤 상담이 바뀌어 그 다음 상담으로 갈 수 없게 됐으면 가지 않아요(누를 때 다시 봐요).
  if (!(cur.hooks.nexts ? cur.hooks.nexts() : []).some(([m]) => m === mode)) return;
  if (cur.hooks.goNext && cur.hooks.goNext(mode) === false) return;
  slipNext();
}

/**
 * [새 손님 접수]: 앞 손님 값을 모두 지우고 접수 칸을 다시 펼쳐요(목록도 다시 받고 고객명에 초점). 상담(단말 · 요금제 ·
 * 담은 견적 · 단가표 칸)은 그대로 둬요: [새 상담]을 누르지 않고 다음 손님 상담을 먼저 만든 판매사가 그 상담을 잃지 않게요. 앞 손님과 한
 * 약속만 비워요(clearForNext).
 */
function newCustomer() {
  clearForNext();
  openPanel();
}
