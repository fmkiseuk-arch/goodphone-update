// 판매 ② [상담] 아래 접수 칸(설계 5-2, 약속 6-2) — PC view-slip.js와 같은 이름·같은 규칙을 폰 모양으로 그려요.
// 손님·접수 정보는 이 모듈의 메모리(SL)에만 있어요: 폰 저장소·파일·보내기 대기열에 두지 않고, [새 상담]·로그아웃·30분 동안
// 손대지 않음이면 지워요. 서버에 연결됐을 때만 접수돼요. 고치기·취소 단추는 없어요.
// 차례: [접수](펼치기) → 칸 채우기(일련번호는 카메라로 찍기) → [접수](검사 → 확인 한 장) → [접수 확정](보내기) → 결과 한 줄.
// 손님·사람이 준 글은 모두 h(…)의 글 마디로만 넣어요.
import { call, scanner } from './api.js';
import { h, fill, choose, brandCode } from './dom.js';
import * as F from './slip-fields.js';
import { PASTE_MAX } from './paste-rules.js';
import { GROWN_ASK, customerBack, customerNotice, customerPaste, customerPicked, customerSwitch, grownAsMinor } from './customer-split.js';
import { SPLIT_AT, fidOf, serialPaste } from './slip-paste.js';
import { todayKst } from './sales-text.js';
import { sumLines, paidOf } from './price-box.js';

/** Rust 명령 다섯(src-tauri inv_slip_*). 실패는 {code, message, …}(slip_dup이면 no·at·store도). */
export const slipApi = {
  post: (body) => call('inv_slip_post', { body }),
  mine: () => call('inv_slip_mine'),
  get: (no) => call('inv_slip_get', { no }),
  serial: (n) => call('inv_slip_serial', { n }),
  lists: () => call('inv_slip_lists'),
};

const gp0 = () => window.gp0;
const IDLE_MS = 30 * 60_000;
const TICK_MS = 60_000;
const OFFLINE = '서버에 연결된 뒤 접수할 수 있어요';
/** [접수 확정] 뒤 답을 못 받았어요(연결 끊김·기한): 서버가 이미 받았을 수도 있어서 '연결 안 됨'이라고 하지 않아요. */
const OFFLINE_SEND = '서버의 답을 받지 못했어요. 접수가 들어갔을 수도 있어요. 인터넷을 확인하고 [다시 보내기]를 눌러 주세요(같은 접수라 두 번 들어가지 않아요)';
const NO_SALE = '상담에서 상품을 먼저 골라 주세요';
const NO_ANSWER = '서버의 답을 받지 못했어요. [다시 보내기]를 눌러 주세요';
/** 답을 못 받은 뒤 값을 고치면 새 접수가 되므로, 앞 접수가 들어갔는지 먼저 보라고 남겨 두는 줄(전체 점검 S2D-3). */
const UNSURE = '앞에서 보낸 접수가 들어갔을 수 있어요. 값을 고쳐 다시 보내기 전에 [내 접수]에서 먼저 확인해 주세요';
const LOCK_NOTE = '접수하면 고칠 수 없어요. 고칠 것은 개통실에 카톡으로 알려 주세요.';
const SHARED = '공용 폰에서는 접수할 수 없어요. 자기 폰이나 PC에서 로그인해서 접수해 주세요.';
/** 개통실 · 관리자: 매장 · 판매자를 고르기 전에는 [접수]가 잠겨 있어요. 그 까닭을 단추 아래에 알려요(PC와 같은 글, 전체 점검 2차 MDOCSB-4). */
const AS_NEED = '위에서 매장과 판매자를 먼저 골라 주세요';
const NOT_SERIAL = '일련번호 바코드를 찍어 주세요(갤럭시 7자리 숫자, 아이폰 10자리)';
const CHECKING = '확인하는 중이에요…';
const SENDING = '보내는 중이에요…';
/**
 * 서버가 이 판의 앱을 받지 않을 때(app_too_old) 접수 칸에 보이는 글: 어디서 받아 어떻게 까는지까지 말해요(지우고 다시 깔면
 * 보내기 대기가 없어져요, 전체 점검 APPSALES-8). 첫 화면 알림(index.html #home-update)과 같은 글이에요.
 */
const UPDATE = '앱을 업데이트해 주세요. 구글 드라이브에서 새 굳폰재고 파일을 받아, 지우지 말고 그 위에 깔아 주세요';
/** 30분 지운 뒤의 알림 줄은 적어도 이만큼 보인 뒤의 입력부터 치워요(치던 중에 지워졌을 때 한 글자 만에 사라지지 않게). */
const IDLE_NOTE_MS = 5_000;
const AGENT = ['cust.agent', 'cust.agent_rel', 'cust.agent_phone', 'cust.agent_rrn'];
const MOBILE_ONLY = ['deal.serial', 'deal.serial_later', 'deal.usim_only', 'deal.usim'];
const MONEY = ['cash_in', 'transfer', 'extra_in'];
/**
 * 서버가 받지 않았다고 분명히 답한 실패(약속 2-2·7장의 4xx). 앱 실패에는 HTTP 상태가 없어서 코드로 나눠요.
 * 이 밖(offline·not_json·5xx 코드·몸이 빈 답)은 서버가 받았는지 모르니 같은 req를 두고 [다시 보내기]예요.
 */
const DEFINITE = new Set([
  'bad_request', 'slip_bad', 'slip_dup', 'need_person', 'unauthorized', 'forbidden', 'not_working', 'place_unmapped',
  'too_large', 'bad_state', 'not_found', 'app_too_old', 'inv_off', 'seq_used_up',
]);

const blankCust = () => ({
  kind: '개인', name: '', phone: '', rrn: '', agent: '', agent_rel: '', agent_phone: '', agent_rrn: '', addr: '',
});
const blankDeal = () => ({
  agency: '', prev_car: '', serial: '', serial_later: false, usim_only: false, usim: '', route: '', note: '', memo: '',
  cash_in: '', transfer: '', extra_in: '', bank: '', account: '', holder: '',
});

/**
 * 접수 칸 상태(상담 S처럼 다른 화면에 갔다 와도 남아요, 앱을 다시 켜면 없어요).
 * stage: edit(입력) · sum(확인 한 장) · fail(답을 못 받음) · done(접수됨). req: 보낼 요청 번호(값이 바뀌면 null).
 * body: [접수] 때 찍은 몸(확인 한 장 = 보낼 몸). gen: 지울 때마다 커져서 늦게 온 답을 버려요.
 * unsure: 답을 못 받은 접수가 있었어요(접수되거나 지울 때까지 [내 접수] 확인 줄을 보여요).
 */
const SL = {
  open: false, loading: false, cust: blankCust(), deal: blankDeal(), as: { place_id: '', seller: '' },
  req: null, body: null, stage: 'edit', busy: false, err: '', sent: null, serialNote: '',
  lists: null, listsErr: '', lastInput: 0, gen: 0, unsure: false, psum: null, priceDrop: false,
  // errAt: 문제 글을 칸 아래에도 보일 칸 id(없으면 ''). idleNote: 30분 지우기 알림 줄을 보인 때(ms, 없으면 0).
  // idleUnsure: 그때 지운 것에 답을 못 받은 접수가 있었어요(알림 줄이 [내 접수]부터 보라고 해요).
  // checking: [접수]가 목록을 받는 중(두 번 톡 해도 한 번만). listsCode: 목록을 못 받은 까닭의 코드(받았으면 '').
  // agencyAuto: 대리점이 하나뿐이라 화면이 저절로 고른 값(사람이 고르면 ''. 적어 둔 것으로 세지 않아요, 전체 점검 UX-8).
  // agencyOff: 사람이 일부러 [고르기]로 되돌린 하나뿐인 대리점(다시 저절로 고르지 않아요).
  // wextra: 확인 한 장을 만들 때의 유선 추가판매 글(body.sale에 없는 값이라 따로 둬요, 설치 전 점검 PCSLIP-2).
  // said: 확인 한 장을 만들 때 상담에 있던 약속 글(변경판매 · 유선 추가판매, 판매구분을 바꿔 안 보이는 칸도). words: 접수가 들어간 손님의
  // 그 글(없으면 null). wordsNote: 그 글을 상담에서 지웠다는 알림 줄(없으면 '').
  // split: 붙인 손님 글을 나눠 넣은 알림과 그 단추에 쓸 것(customer-split.js의 split, 없으면 null). 손님 글이라 메모리에만 있고, 접수 칸을
  // 지우거나 접수가 되면 같이 지워요. back: 덜 되돌렸다는 알림이에요(다음에 손대면 치워요).
  errAt: '', idleNote: 0, idleUnsure: false, checking: false, listsCode: '', agencyAuto: '', agencyOff: '',
  wextra: '', said: null, words: null, wordsNote: '', split: null,
};
/** 지금 그린 접수 칸: {el, getSale, hooks, saleKey, act, serialNote}. */
let cur = null;
let ticking = false;

/**
 * 접수 칸을 만들어요. getSale()은 지금 견적의 saleOf 값(없으면 null),
 * hooks = {nexts(), goNext(mode), newConsult(), me(), price(), priceRegion(placeId), priceAgency(), supEdit(), wextra(), words(),
 * forget(words)}
 * (me = 지금 상태의 me: 사람 없으면 공용 폰). 판매 ④: price()는 단가표 칸의 지금 값({req, q} · {why} · null),
 * priceRegion(placeId)는 접수 매장의 지역, priceAgency()는 고른 대리점이 바뀌었다고 칸에 알려요(PC와 같은 이름).
 * supEdit()은 공시지원금을 손으로 고친 견적이면 {auto, now}(자료 값 · 고친 값), 아니면 null이에요.
 * wextra()는 유선 견적의 추가판매 글(없으면 '')이에요.
 * words()는 상담에 지금 적힌 약속 글(slip-fields.js wordsOf, 판매구분을 바꿔 안 보이는 칸도)이에요.
 * forget(words)는 손님이 바뀔 수 있다고 알려요: 상담이 앞 손님의 기억을 버리고, 그 손님 접수 때의 약속 글(words)이 칸에 그대로면 비운 뒤 알림
 * 줄을 줘요.
 */
export function slipPanel(getSale, hooks) {
  const el = h('section', { class: 'slip', 'aria-label': '판매 접수' });
  cur = { el, getSale, hooks: hooks || {}, saleKey: '', act: null, serialNote: null };
  if (!ticking) {
    ticking = true;
    setInterval(idleTick, TICK_MS);
    // 앱이 다시 앞으로 올 때도 바로 봐요(뒤에 있는 동안 멈춰 있던 1분 확인을 기다리지 않게, 전체 점검 S2D-2).
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') idleTick();
    });
  }
  render();
  return el;
}

/** 손님이 바뀔 수 있다고 상담에 알려요(접수가 들어감 · 다음 손님). 상담이 앞 손님 약속 글을 지웠으면 그 알림 줄, 아니면 ''이에요. */
const forget = (words) => (cur && cur.hooks.forget ? cur.hooks.forget(words) : '');

/**
 * 'deal': 접수 정보·결과만 비워요(손님·매장 고르기는 둬요). 'all': 손님까지 비우고 접어요(목록도 다시 받아요).
 * 'all' 가운데 [새 손님 접수] · 30분 지우기는 상담이 남아요(로그아웃은 상담도 비워요). 앞 손님 접수 때의 변경판매 · 추가판매 글이 상담 칸에 그대로면 그 글도
 * 비우고 한 줄 알려요: 그대로 두면 다음 손님 장부에 앞 손님의 약속이 붙어요(설치 전 점검 HANDSELL-2 다시 검토).
 */
export function slipClear(what) {
  const { words } = SL;
  SL.gen += 1;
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
  SL.checking = false;
  SL.sent = null;
  SL.said = null;
  SL.words = null;
  SL.wordsNote = '';
  SL.serialNote = '';
  SL.split = null;
  SL.unsure = false;
  SL.psum = null;
  SL.priceDrop = false;
  if (what === 'all') {
    SL.cust = blankCust();
    SL.as = { place_id: '', seller: '' };
    SL.open = false;
    SL.lists = null;
    SL.listsErr = '';
    SL.listsCode = '';
    SL.lastInput = 0;
    SL.wordsNote = forget(words);
  }
  render();
}

/** 접수 칸에서 고른 대리점(단가표 칸이 추가 조건 · 대리점 공통 조건을 맞춰요). */
export function slipAgency() {
  return SL.deal.agency;
}

/** 단가표 칸에 알린 마지막 대리점. */
let agencySeen = '';
/** 고른 대리점이 바뀌었으면(고름 · 지움 · 목록에서 빠짐) 단가표 칸에 알려요(PC와 같게). */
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
 * 접수 칸에 적어 둔 것이 있는지(손님까지). 손으로 누른 [로그아웃]이 말없이 지우지 않게 설정 화면이 물어봐요(PC와 같게, 전체 점검
 * 2차 MSEAMAPP-4). 저절로 하는 로그아웃(열쇠가 없어짐)은 묻지 않고 그대로 지워요.
 */
export function slipDirty() {
  return F.dirty(SL, 'all');
}

/**
 * 손으로 누른 [로그아웃]이 물을 글(PC slipLogoutOk와 같은 글, 3차 점검 A8-slip-2 · A9-seams-2 · A10-docs-3): 적어 둔 것이 없으면 ''
 * (묻지 않아요), 답을 못 받은 접수가 있으면 [내 접수]에서 먼저 확인하라고 해요. 보내는 중인지는 설정 화면이 먼저 봐요(slipBusy).
 * 30분 지우기가 답을 못 받은 접수를 지우고 [내 접수] 줄을 띄워 둔 채(손님 칸은 빔)여도 똑같이 물어요: 로그아웃이 그 줄까지 지우면
 * 다시 로그인해 같은 접수를 또 보내요(PC slipUnsure와 같게, 3차 점검 A9-seams-2 다시 검토).
 */
export function slipLogoutAsk() {
  if (slipDirty()) return F.leaveAsk(SL, 'logout');
  return SL.idleNote && SL.idleUnsure ? F.leaveAsk({ unsure: true }, 'logout') : '';
}

/** 지우기 전 물음이 떠 있는 중(두 번 톡 해도 한 번만 물어요). */
let leaving = false;
/**
 * [새 상담]('all')·[이어서 …]('deal')가 접수 칸을 지워도 되는지: 적어 둔 것이 없으면 바로 true, 있으면 한 번 물어요
 * (말없이 지우지 않게, 전체 점검 APPSALES-3). 접수가 끝난 뒤·빈 칸은 묻지 않아요. 30분 지우기·로그아웃은 이 물음을 거치지 않아요.
 */
export async function slipLeaveOk(what) {
  // [접수]가 목록을 받는 중 · 보내는 중 · 미성년 물음 중이면 묻지도 지우지도 않아요: 물음 시트는 하나라, 겹쳐 물으면 뒤 물음의 한 번
  // 톡이 앞 물음에도 답해 손님 값이 지워질 수 있어요(전체 점검 2차 MSEAMAPP-1).
  if (leaving || SL.busy || SL.checking || asking) return false;
  // 30분이 지났으면 먼저 지워요(지운 뒤엔 물을 것이 없어요). 답을 못 받은 접수를 지워 '[내 접수]부터 보세요' 줄을 띄웠으면 넘어가지
  // 않고 그 자리에 둬요: 부른 쪽이 곧바로 칸을 비우면 그 줄까지 지워져, 들어갔을지 모르는 접수를 다시 적게 돼요(전체 점검 2차 새 눈
  // MFLOWSALE-1). 한 번 더 누르면 넘어가요.
  if (idleTick() && SL.idleNote && SL.idleUnsure) return false;
  if (!F.dirty(SL, what)) return true;
  leaving = true;
  try {
    return await choose(F.leaveAsk(SL, what), what === 'deal' ? '지우고 이어서' : '지우고 새 상담', '계속 적기');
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
 * fromBox = 판매사가 단가표 칸에서 손으로 바꿨을 때(true). 저절로 다시 그릴 때(1분 확인 · 칸이 늦게 판을 받음)는 false.
 */
export function slipSaleChanged(fromBox = false) {
  if (!cur || !cur.el.isConnected) return;
  // 30분이 지났으면 다시 그리기 전에 먼저 지워요(전체 점검 S2D-2).
  idleTick();
  const sale = cur.getSale();
  let again = keyOf(sale) !== cur.saleKey;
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

/**
 * 사람이 [상담]을 만졌어요(누름·입력): 손님을 먼저 적고 상담하는 동안 30분 지우기가 손님 칸을 지우지 않게 해요(설계 5-2).
 * 켜 둔 화면이 1분마다 자료를 확인하며 다시 그리는 것은 손댄 것으로 치지 않아요(그래서 다시 그리기가 아니라 손으로 부여요).
 */
export function slipAlive() {
  // 30분이 지났으면 미루기 전에 먼저 지워요(1분 확인이 멈춰 있던 사이에 만져도 앞 손님 값이 남지 않게, 전체 점검 S2D-2).
  if (idleTick()) return;
  if (SL.lastInput) SL.lastInput = Date.now();
}

const keyOf = (sale) => (sale ? [sale.sk, sale.typ, F.carShort(sale)].join('|') : '');
const meOf = () => (cur && cur.hooks.me ? cur.hooks.me() : null);
const nobody = () => {
  const m = meOf();
  return !m || !m.person;
};
// 개통실인지는 서버 목록의 as로 정해요(서버는 역할을 요청마다 설정에서 정해요. 로그인 때 받은 역할은 낡을 수 있어요).
// 목록을 받기 전에만 로그인 때 받은 역할로 봐요. [접수]는 늘 목록을 받은 뒤에 몸을 만들어요.
const office = () => {
  if (SL.lists) return !!SL.lists.as;
  const m = meOf();
  return !!(m && m.person && m.person.role !== 'staff');
};
const wiredOf = (sale) => !!sale && sale.sk === '유선';
const idOf = (fid) => `slip-${fid.replace('.', '-')}`;

/** 요청 번호(약속 0장: UUID v4 소문자). */
function uuid() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const x = [...b].map((v) => v.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

function toEdit() {
  SL.stage = 'edit';
  SL.body = null;
  SL.req = null;
  SL.psum = null;
  SL.priceDrop = false;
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
 * 30분 동안 손대지 않았으면 손님·접수 정보를 지워요. 1분마다, 앱이 다시 앞으로 올 때, 그리고 손대기 직전에 봐요(1분 확인이
 * 멈춰 있던 사이에 손대도 앞 손님 값이 남지 않게, 전체 점검 S2D-2). 지웠으면 true.
 */
function idleTick() {
  if (SL.busy || !SL.lastInput || Date.now() - SL.lastInput < IDLE_MS) return false;
  // 손님·접수 정보만 지우고, 펼침과 받아 둔 목록은 그대로 둬요. 목록은 뒤에서 다시 받아요(그 사이 [자료]에서 바뀌었을 수 있어요).
  const { open, lists } = SL;
  // 적어 둔 것을 지웠으면 그 자리에 까닭을 한 줄 남겨요(값이 말없이 사라지지 않게, 전체 점검 UX-3 · SLIP-7). 답을 못 받은 접수가
  // 있었으면 다시 적기 전에 [내 접수]부터 보라고 해요(다시 적어 보내면 두 번 들어갈 수 있어요, 전체 점검 2차 MFLOWSALE-1).
  const had = F.dirty(SL, 'all');
  const unsure = SL.stage === 'fail' || SL.unsure;
  slipClear('all');
  SL.open = open;
  SL.lists = lists;
  SL.idleNote = had ? Date.now() : 0;
  SL.idleUnsure = unsure;
  render();
  if (lists) refreshLists().then((changed) => { if (changed) renderKeepFocus(); });
  return true;
}

/** 값을 하나 바꿨을 때: 새 req, 확인 한 장·실패 줄은 닫아요. 30분이 지났으면 먼저 지우고 true(그 손댐은 더 하지 않아요). */
function touched() {
  if (idleTick()) return true;
  SL.lastInput = Date.now();
  if (SL.idleNote && SL.lastInput - SL.idleNote >= IDLE_NOTE_MS) {
    SL.idleNote = 0;
    if (cur) for (const n of cur.el.querySelectorAll('.slip-idle')) n.remove();
  }
  if (SL.split && SL.split.back) {
    SL.split = null;
    if (cur) for (const n of cur.el.querySelectorAll('.slip-split')) n.remove();
  }
  SL.req = null;
  if (SL.stage !== 'edit' || SL.err) {
    toEdit();
    SL.err = '';
    renderAct();
  }
  return false;
}

/** 답을 기다리는 동안 칸 묶음을 잠가요(보낸 몸과 화면 값이 갈라지거나 같은 req를 잃지 않게). */
function lockFields(on) {
  if (!cur) return;
  for (const fs of cur.el.querySelectorAll('fieldset.slip-g, fieldset.slip-as')) fs.disabled = on;
}

function btn(label, cls, onClick, extra) {
  return h('button', { type: 'button', class: cls || null, onclick: onClick, ...(extra || {}) }, label);
}

function render() {
  if (!cur) return;
  draw();
  agencyChanged();
}

function draw() {
  const sale = cur.getSale();
  cur.saleKey = keyOf(sale);
  cur.act = null;
  cur.serialNote = null;
  const el = fill(cur.el);
  el.append(h('h2', { class: 'slip-h' }, '판매 접수'));
  if (nobody()) {
    el.append(h('p', { class: 'muted slip-shared' }, SHARED));
    return;
  }
  if (SL.idleNote) el.append(h('p', { class: 'notice slip-idle', role: 'status' }, SL.idleUnsure ? F.IDLE_UNSURE : F.IDLE_NOTE));
  if (SL.wordsNote) el.append(h('p', { class: 'notice slip-words', role: 'status' }, SL.wordsNote));
  if (!SL.open) {
    el.append(h('div', { class: 'slip-closed' },
      h('p', { class: 'muted' }, '손님 정보를 넣어 개통실로 보내요. 상담하면서 미리 적어도 돼요.'),
      btn('접수', 'primary', openPanel)));
    return;
  }
  if (SL.loading) {
    el.append(h('p', { class: 'muted', role: 'status' }, '목록을 불러오는 중이에요'));
    return;
  }
  if (SL.stage === 'done' && SL.sent) {
    el.append(doneBox(SL.sent));
    return;
  }
  if (SL.listsErr) el.append(h('p', { class: 'notice bad slip-off', role: 'alert' }, SL.listsErr));
  if (office()) el.append(asBox());
  el.append(groupBox('손님', 'cust', sale), groupBox('접수 정보', 'deal', sale));
  cur.act = h('div', { class: 'slip-act' });
  el.append(cur.act);
  renderAct();
}

/** 다시 그리고, 그리기 전 초점이 접수 칸 안에 있었으면 같은 칸에 돌려줘요(뒤에서 받은 목록으로 다시 그릴 때). */
function renderKeepFocus() {
  if (!cur || !cur.el.isConnected) return;
  const id = cur.el.contains(document.activeElement) ? document.activeElement.id : '';
  render();
  const again = id ? document.getElementById(id) : null;
  if (again) again.focus();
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
  const gen = SL.gen;
  let lists = null;
  let err = '';
  let code = '';
  try {
    lists = await slipApi.lists();
  } catch (e) {
    code = String((e && e.code) || '');
    err = code === 'offline' ? OFFLINE : code === 'app_too_old' ? UPDATE : e.message || OFFLINE;
  }
  // 그사이 로그아웃·[새 상담]으로 비웠으면 늦은 답을 버려요(앞 사람의 목록·역할이 남지 않게).
  if (gen !== SL.gen) return;
  SL.lists = lists;
  SL.listsErr = err;
  SL.listsCode = code;
}

/**
 * 받아 둔 목록을 다시 받아요(대리점·매장·판매자 거절 뒤, 30분 지운 뒤 — 그 사이 [자료]에서 바뀌었을 수 있어요, 전체 점검
 * 이음새 4). 못 받으면 받아 둔 것을 그대로 둬요. 그사이 지웠으면(로그아웃·[새 상담]) 늦은 답을 버려요. 목록이 바뀌었으면 true.
 */
async function refreshLists() {
  const gen = SL.gen;
  const before = JSON.stringify(SL.lists);
  try {
    const lists = await slipApi.lists();
    if (gen !== SL.gen) return false;
    SL.lists = lists;
    SL.listsErr = '';
    SL.listsCode = '';
    return JSON.stringify(lists) !== before;
  } catch {
    // 받아 둔 목록으로 계속해요.
    return false;
  }
}

/** 개통실이 고른 매장 이름(일련번호 글의 '이 매장', 전체 점검 S2C-9). 직원이거나 고르지 않았으면 ''. */
function asPlaceName() {
  const p = ((SL.lists && SL.lists.as && SL.lists.as.places) || []).find((x) => String(x.place_id) === String(SL.as.place_id));
  return p ? String(p.name) : '';
}

/** 개통실·관리자: 맨 위의 매장·판매자 고르기(설계 5-8). 고르기 전엔 [접수]가 잠겨요. */
function asBox() {
  const a = (SL.lists && SL.lists.as) || { places: [], sellers: [] };
  // 다시 받은 목록에 없는 매장·판매자는 비워요(고르기 전처럼 [접수]가 잠겨요, 전체 점검 이음새 4).
  if (SL.lists && SL.lists.as) {
    if (SL.as.place_id && !(a.places || []).some((p) => String(p.place_id) === SL.as.place_id)) SL.as.place_id = '';
    if (SL.as.seller && !(a.sellers || []).some((x) => String(x.name) === SL.as.seller)) SL.as.seller = '';
  }
  const pick = (id, label, options, value, onPick) => {
    const sel = h('select', {
      id,
      name: id,
      onchange: (ev) => {
        onPick(ev.target.value);
        if (touched()) return;
        render();
        const again = document.getElementById(id);
        if (again) again.focus();
        // 고른 매장이 바뀌면 일련번호 글의 '이 매장'도 바뀌어요(전체 점검 S2C-9).
        if (id === 'slip-as-place') serialAgain();
      },
    }, options.map(([v, t]) => h('option', { value: v, selected: v === value }, t)));
    return h('div', { class: 'cs-f' }, h('label', { for: id }, label), sel);
  };
  const place = SL.as.place_id;
  const sellers = (a.sellers || []).slice().sort((x, y) =>
    Number(String(y.place_id) === place) - Number(String(x.place_id) === place) || String(x.name).localeCompare(String(y.name), 'ko'));
  return h('fieldset', { class: 'cs-g slip-as', disabled: SL.busy },
    h('legend', null, '누구의 접수인가요'),
    pick('slip-as-place', '매장', [['', '매장 고르기'], ...(a.places || []).map((p) => [String(p.place_id), String(p.name)])], place,
      (v) => { SL.as.place_id = v; }),
    pick('slip-as-seller', '판매자', [['', '판매자 고르기'], ...sellers.map((s) => [String(s.name), String(s.name)])], SL.as.seller,
      (v) => { SL.as.seller = v; }));
}

/** 이 칸을 지금 보일지(설계 5-2): 대리인은 미성년자·법인, 일련번호·유심은 유선이 아닐 때, 전 통신사는 이동일 때. */
function shown(fid, sale) {
  if (AGENT.includes(fid)) return SL.cust.kind === '미성년자' || SL.cust.kind === '법인';
  if (MOBILE_ONLY.includes(fid)) return !wiredOf(sale);
  if (fid === 'deal.prev_car') return !!sale && !wiredOf(sale) && sale.typ === '이동';
  return true;
}

function groupBox(title, group, sale) {
  const box = h('fieldset', { class: 'cs-g slip-g', 'data-g': group, disabled: SL.busy }, h('legend', null, title));
  for (const f of F.SLIP_FIELDS.filter((x) => x.group === group && shown(x.id, sale))) box.append(field(f, sale));
  return box;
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
      wrap.append(btn(f.label, on ? 'toggle on' : 'toggle', () => {
        obj[key] = !obj[key];
        if (touched()) return;
        serialFlagChanged(key);
        redraw();
      }, { id, 'aria-pressed': on ? 'true' : 'false', disabled: !!SL.deal.usim_only }));
    } else {
      const box = h('input', {
        id,
        name: id,
        type: 'checkbox',
        checked: !!obj[key],
        onchange: (ev) => {
          obj[key] = ev.target.checked;
          if (touched()) return;
          serialFlagChanged(key);
          redraw();
        },
      });
      wrap.append(h('label', { class: 'chk', for: id }, box, f.label));
    }
    return wrap;
  }
  // 꼭 채울 칸은 이름 옆에 '필수'를 붙여요([접수]는 빠진 칸을 한 번에 하나씩만 알려 줘요, PC와 같게 — 전체 점검 2차 MFLOWAPP-4).
  wrap.append(h('label', { for: id }, label, F.mustFill(f.id, SL.deal) ? h('span', { class: 'slip-req' }, '필수') : null));
  const choices = f.id === 'cust.kind' ? F.CUST_KINDS
    : f.id === 'deal.prev_car' ? F.PREV_CARS
      : f.id === 'deal.agency' ? agencies(sale) : null;
  if (choices) {
    const opts = f.id === 'cust.kind' ? choices.map((c) => [c, c]) : [['', '고르기'], ...choices.map((c) => [c, c])];
    // 목록에 없는 값(통신사를 바꿈)은 비워요. 대리점은 목록을 받고 견적이 있을 때만 봐요(견적이 그려지기 전에 고른 대리점이 지워지지 않게).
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
    const sel = h('select', {
      id,
      name: id,
      onchange: (ev) => {
        obj[key] = ev.target.value;
        if (f.id === 'deal.agency') {
          SL.agencyAuto = '';
          SL.agencyOff = ev.target.value ? '' : F.autoAgency(choices, '');
        }
        if (touched()) return;
        if (f.id === 'cust.kind') {
          kindPicked();
          redraw();
        }
        if (f.id === 'deal.agency') agencyChanged();
      },
    }, opts.map(([v, t]) => h('option', { value: v, selected: v === obj[key] }, t)));
    wrap.append(sel);
    if (f.id === 'deal.agency' && !choices.length) {
      // 앱 판이 낮아서 못 받았으면 연결 탓을 하지 않고 업데이트를 말해요(전체 점검 APPSALES-8).
      wrap.append(h('p', { class: 'note' }, !SL.lists ? (SL.listsCode === 'app_too_old' ? SL.listsErr : '서버에 연결되면 나와요')
        : sale ? '이 통신사의 대리점 목록이 없어요. 관리자에게 알려 주세요' : '상담에서 통신사를 고르면 나와요'));
    }
    return wrap;
  }
  const attrs = { id, name: id, autocomplete: 'off', maxlength: f.max || null, placeholder: f.ph || null };
  if (f.kind === 'money') Object.assign(attrs, { type: 'text', inputmode: 'numeric', placeholder: '0' });
  else if (f.kind === 'phone') Object.assign(attrs, { type: 'text', inputmode: 'tel' });
  else if (f.kind !== 'area') attrs.type = 'text';
  // 주민번호 · 대리인 주민번호 · 계좌는 숫자 자판을 띄워요(전체 점검 APPSALES-6). type은 글 그대로라 하이픈 · 길이 상한은 그대로예요.
  if (f.kind === 'rrn' || f.id === 'deal.account') attrs.inputmode = 'numeric';
  // 일련번호는 영문 대문자 자판으로 열어요(아이폰 일련번호).
  if (f.id === 'deal.serial') attrs.autocapitalize = 'characters';
  if (f.kind === 'area') attrs.rows = 2;
  const off = key === 'serial' && !!(SL.deal.serial_later || SL.deal.usim_only);
  if (off) attrs.disabled = true;
  // 이름 칸(고객명·대리인·관계·은행·예금주)은 숫자를, 계좌는 숫자·하이픈 말고를 칠 때 바로 빼요(한글 조합 중엔 기다려요).
  // 법인이면 고객명 · 예금주의 숫자는 빼지 않아요(등록된 법인 이름에는 숫자가 들어갈 수 있어요, 전체 점검 SLIP-10).
  const tk = F.typeKind(f.id);
  const tNote = tk ? h('p', { class: 'note slip-type-note', role: 'status' }) : null;
  if (tNote) tNote.hidden = true;
  const filterNow = (el) => {
    const v = el.value;
    const t = F.typeFilter(f.id, v, SL.cust.kind === '법인');
    if (t === v) return;
    const at = Math.max(0, (el.selectionStart == null ? v.length : el.selectionStart) - (v.length - t.length));
    el.value = t;
    try { el.setSelectionRange(at, at); } catch (e) { /* 고를 수 없는 칸 */ }
    tNote.textContent = F.TYPE_NOTE[tk];
    tNote.hidden = false;
  };
  attrs.oninput = (ev) => {
    if (tk && !ev.isComposing) filterNow(ev.target);
    obj[key] = ev.target.value;
    if (key === 'serial') setSerialNote('');
    touched();
  };
  if (tk) {
    attrs.oncompositionend = (ev) => {
      filterNow(ev.target);
      obj[key] = ev.target.value;
    };
  }
  // 붙여 넣은 번호 · 이름은 칸을 떠날 때 서버가 받는 꼴로 고쳐 보여요(점 · +82 · ㈜ · 보이지 않는 글자, 보낼 때와 같은 도우미 — 설치 전 점검 TEXT-1, PC와 같아요).
  attrs.onblur = (ev) => {
    if (tNote) tNote.hidden = true;
    const v = F.cleanField(key, ev.target.value);
    if (v !== ev.target.value) obj[key] = ev.target.value = v;
  };
  if (key === 'serial') attrs.onchange = (ev) => serialCheck(F.cleanField(key, ev.target.value));
  // 붙인 글은 칸의 길이에 잘리기 전에 봐요: 손님 글은 칸마다 나누고, 일련번호 칸에는 번호만 넣어요(설계 4-4 · 5장).
  if (key === 'serial' || SPLIT_AT.includes(f.id)) {
    attrs.onbeforeinput = (ev) => {
      const text = pastedIn(ev);
      if (text && (text.length > PASTE_MAX ? pasteTooLong(f.id) : key === 'serial' ? pasteSerial(text) : pasteSplit(key, text, ev.target))) ev.preventDefault();
    };
  }
  const input = h(f.kind === 'area' ? 'textarea' : 'input', attrs);
  input.value = obj[key] == null ? '' : String(obj[key]);
  wrap.append(input);
  if (tNote) wrap.append(tNote);
  if (SL.split && fidOf(customerNotice(SL.split, SL.cust.kind).at) === f.id) wrap.append(splitBox());
  const chips = key === 'route' ? (SL.lists && SL.lists.routes) || [] : key === 'usim' ? F.USIM_KINDS : [];
  if (chips.length) {
    wrap.append(h('div', { class: 'chips slip-chips' }, chips.map((text) => btn(String(text), 'chip', () => {
      obj[key] = String(text);
      input.value = String(text);
      if (touched()) return;
      input.focus();
    }))));
  }
  if (key === 'serial') {
    // 앱은 카메라로 찍어요(설계 5-2). 손으로 적어도 돼요.
    wrap.append(btn('일련번호 찍기', 'slip-scan', scanSerial, { disabled: off }));
    cur.serialNote = h('p', { class: 'note slip-serial-note', role: 'status' }, SL.serialNote);
    wrap.append(cur.serialNote);
  }
  return wrap;
}

/** 칸에 들어가려는 글이 붙인 글이면 그 글(줄바꿈 그대로). 자판의 클립보드는 '친 글'로 와서, 한 번에 여러 글자면 붙인 것으로 봐요. */
function pastedIn(ev) {
  if (!ev.cancelable || ev.isComposing || !['insertFromPaste', 'insertText'].includes(ev.inputType)) return '';
  const text = ev.data ?? (ev.dataTransfer ? ev.dataTransfer.getData('text/plain') : '');
  return text && text.length > 1 ? text : '';
}

/** 지금 적힌 값들과 오늘(customer-split.js가 봐요). */
const typedNow = () => ({ ...SL.cust, ...SL.deal, today: todayKst(Date.now()) });

/** 그 칸에 들어가는 글자 수를 말하는 함수. 지금 없거나 잠긴 칸이면 0이에요. */
function roomNow() {
  const sale = cur.getSale();
  const off = SL.deal.serial_later || SL.deal.usim_only;
  return (key) => (shown(fidOf(key), sale) && !(key === 'serial' && off) ? F.SLIP_FIELDS.find((f) => f.id === fidOf(key)).max : 0);
}

/** customer-split.js가 셈한 것(바꿀 구분 · 쓸 칸 · 알림)을 접수 값에 쓰고 다시 그려요. */
function takeSplit({ kind, cells, split }) {
  if (kind) SL.cust.kind = kind;
  for (const [key, value] of cells) SL[fidOf(key).split('.')[0]][key] = value;
  SL.split = split;
  renderKeepFocus();
  if (cells.some(([key]) => key === 'serial')) {
    setSerialNote('');
    serialAgain();
  }
  showSplit();
}

/** 알림과 단추를 화면 안으로 데려와요: 자판이 올라온 폰에서는 아래 띠 뒤에 있어서 있는 줄 몰라요. */
function showSplit() {
  const box = cur && cur.el.querySelector('.slip-split');
  if (box) box.scrollIntoView({ block: 'nearest' });
}

/**
 * key 칸에 붙인 손님 글을 칸마다 나눠 넣어요. 나눴으면 true(글이 그 칸에 그대로 들어가지 않게 막아요), 한 가지뿐인 글이면 false(지금처럼 그
 * 칸에). 붙인 글과 넣은 값은 SL(메모리)에만 있어요.
 */
function pasteSplit(key, text, el) {
  const plan = (over) => customerPaste(text, key, typedNow(), roomNow(), over, SL.split);
  // 칸의 글을 통째로 골라 덮어 붙였으면 그 칸은 빈 칸이에요
  let got = plan(el.value !== '' && el.selectionStart === 0 && el.selectionEnd === el.value.length);
  if (!got) return false;
  // 30분 지난 앞 손님 것을 지웠으면 새 손님의 글로 처음부터예요
  if (touched()) {
    touched();
    got = plan(false);
  }
  if (got) takeSplit(got);
  return true;
}

const TOO_LONG = '글이 너무 길어요. 필요한 곳만 복사해서 붙여 주세요';
/** 아주 긴 글은 안 넣고 말해요(다 읽으면 폰이 멈춰요). 앞에서 나눠 넣은 것의 알림과 단추는 그대로 둬요. */
function pasteTooLong(fid) {
  if (touched()) return true;
  if (fid === 'deal.serial') {
    setSerialNote(TOO_LONG);
    return true;
  }
  const had = SL.split || { lines: [], none: '', offer: null, undo: null };
  SL.split = { ...had, at: fid.split('.')[1], lines: [TOO_LONG, ...had.lines.filter((t) => t !== TOO_LONG)] };
  renderKeepFocus();
  showSplit();
  return true;
}

/** 나눠 넣은 뒤의 알림 하나와 단추(구분을 바꾸고 넣기 · 되돌리기). 붙인 칸 바로 아래에 보여요(폰에서는 화면 맨 위가 안 보여요). */
function splitBox() {
  const { lines, button } = customerNotice(SL.split, SL.cust.kind);
  return h('div', { class: 'notice slip-split', role: 'status' }, lines.map((t) => h('p', null, t)),
    button ? btn(button, null, () => pressSplit(customerSwitch)) : null,
    SL.split.undo ? btn('되돌리기', null, () => pressSplit(customerBack)) : null);
}

/** 구분을 손으로 골랐어요(구분 칸 · [구분 바꾸기]). 단추가 바꾸려던 구분이면 단추를 누른 것처럼 넣어요. */
function kindPicked() {
  if (customerPicked(SL.split, SL.cust.kind)) takeSplit(customerSwitch(SL.split, typedNow(), roomNow()));
}

/** 알림의 단추를 눌렀어요. 30분이 지났으면 지우기만 해요(앞 손님 것이 되살아나지 않게). 다 되돌렸으면 알림도 치워요. */
function pressSplit(how) {
  if (SL.busy || touched()) return;
  const got = how(SL.split, typedNow(), roomNow());
  const { at } = got.split;
  // 뒤에 붙인 글만 되돌려서 앞에 붙인 글의 단추가 남았으면 알림도 남겨요
  if (how === customerBack && !got.split.offer) got.split = got.all ? null : { ...got.split, back: true };
  takeSplit(got);
  const el = document.getElementById(idOf(fidOf(at))) || document.getElementById(idOf('cust.name'));
  if (el) el.focus();
  showSplit();
}

function agencies(sale) {
  const all = SL.lists && SL.lists.agencies;
  return sale && all && Array.isArray(all[F.carShort(sale)]) ? all[F.carShort(sale)] : [];
}

function setSerialNote(text) {
  SL.serialNote = text;
  if (cur && cur.serialNote) cur.serialNote.textContent = text;
}

/** 일련번호 칸에 번호가 있고 [일련번호는 개통실이 채워요]·유심만이 아니면 재고·겹침을 다시 물어요. */
function serialAgain() {
  if (SL.deal.serial && !SL.deal.serial_later && !SL.deal.usim_only) serialCheck(SL.deal.serial);
}

/** [일련번호는 개통실이 채워요]·유심만을 켜면 일련번호 알림 줄을 지우고, 끄면 다시 물어요(전체 점검 S2C-7). */
function serialFlagChanged(key) {
  if (key !== 'serial_later' && key !== 'usim_only') return;
  setSerialNote('');
  serialAgain();
}

/**
 * 찍은 폰들의 번호 → 일련번호 칸에 넣는 꼴인지(약속 · 계획 D '정한 것': 갤럭시는 7자리 숫자, 아이폰은 영문·숫자 10자). 찍힌 차례대로,
 * 같은 번호는 한 번만. 옛 아이폰(12자리)은 넣는 꼴이 아니어도 폰 한 대라 들어 있고, IMEI(15자리)는 폰으로 세지 않아요.
 */
function scannedSerials(phones) {
  const out = new Map();
  for (const p of Array.isArray(phones) ? phones : []) {
    const n = String((p && p.number) || '').trim().toUpperCase();
    const brand = String(brandCode(p && p.brand) || '').toLowerCase();
    if (n && !/^[0-9]{15}$/.test(n)) out.set(n, (brand === 'samsung' && /^[0-9]{7}$/.test(n)) || (brand === 'apple' && /^[A-Z0-9]{10}$/.test(n)));
  }
  return out;
}

/** 찍거나 붙인 번호를 칸에 넣고 재고 · 겹침을 물어요. */
function putSerial(n) {
  SL.deal.serial = n;
  const el = document.getElementById(idOf('deal.serial'));
  if (el) el.value = n;
  if (touched()) return;
  setSerialNote('');
  serialCheck(n);
}

/** 일련번호 칸에 글을 붙였어요: 번호 하나만 넣어요. 여럿이거나 없으면 칸은 그대로 두고 까닭을 말해요. 그대로 들어갈 글이면 false. */
function pasteSerial(text) {
  const got = serialPaste(text, Number(todayKst(Date.now()).slice(0, 4)));
  if (!got) return false;
  if (got.value) putSerial(got.value);
  else setSerialNote(got.note);
  return true;
}

/** [일련번호 찍기]가 찍기 화면을 연 중(두 번 톡 해도 한 번만, 전체 다시 점검 A5). */
let scanning = false;

/**
 * [일련번호 찍기]: 카메라로 찍은 일련번호를 칸에 넣고, 찍은 결과는 받았다고 알려요(다음에 0단계 결과로 되살아나지 않게).
 * 다른 번호가 둘 넘게 찍혔으면 어느 폰인지 알 수 없어요(옆 박스가 먼저 읽힐 수 있어요). 하나를 말없이 고르지 않고, 칸은 그대로
 * 둔 채 한 대만 찍으라고 해요(설치 전 점검 APPSCAN-3).
 */
async function scanSerial() {
  if (SL.busy || scanning || idleTick()) return;
  const gen = SL.gen;
  let s = null;
  scanning = true;
  try {
    s = await scanner('scan_live');
  } catch (e) {
    setSerialNote(e.message || NOT_SERIAL);
    return;
  } finally {
    scanning = false;
  }
  if (s && s.ack) gp0().ack(s.ack);
  if (gen !== SL.gen || SL.busy) return;
  const found = scannedSerials(s && s.phones);
  const [n] = found.keys();
  if (found.size > 1) {
    setSerialNote(`${found.size}대가 찍혔어요(${[...found.keys()].join(' · ')}). 팔 폰 한 대만 찍어 주세요. 옆 박스가 들어가면 찍는 화면 [목록]에서 ✕로 지워요`);
    return;
  }
  if (!found.get(n)) {
    setSerialNote(NOT_SERIAL);
    return;
  }
  putSerial(n);
}

/** 일련번호를 넣으면 재고·30일 겹침을 한 줄로 알려요(막기는 서버가 해요). 못 물으면 조용히 넘어가요. */
async function serialCheck(value) {
  const n = F.normSerial(value);
  if (!n) {
    setSerialNote('');
    return;
  }
  try {
    const ans = await slipApi.serial(n);
    // 그사이 [개통실이 채워요]·유심만을 켰으면 알리지 않아요(전체 점검 S2C-7). 개통실은 고른 매장으로 '이 매장'을 봐요(S2C-9).
    if (F.normSerial(SL.deal.serial) === n && !SL.deal.serial_later && !SL.deal.usim_only) setSerialNote(F.serialText(ans, asPlaceName()));
  } catch {
    // 알림 줄일 뿐이라 비워 둬요.
  }
}

/** 아래 단추 줄: 입력 중이면 [접수], 확인 한 장이면 [접수 확정], 답을 못 받았으면 [다시 보내기]. 글은 단추 아래. */
function renderAct() {
  if (!cur || !cur.act) return;
  const box = fill(cur.act);
  if (SL.stage === 'edit' || !SL.body) {
    const asNeed = office() && !(SL.as.place_id && SL.as.seller);
    const locked = SL.busy || SL.checking || asNeed;
    box.append(h('div', { class: 'slip-btns' }, btn('접수', 'primary', submit, { disabled: locked })));
    if (asNeed) box.append(h('p', { class: 'note slip-as-need' }, AS_NEED));
    if (SL.checking) box.append(h('p', { class: 'muted slip-checking', role: 'status' }, CHECKING));
  } else {
    box.append(sumBox());
  }
  if (SL.err) box.append(h('p', { class: 'slip-err', role: 'alert' }, SL.err));
  if (SL.unsure && SL.stage !== 'fail') box.append(h('p', { class: 'notice bad slip-unsure' }, UNSURE));
  markFault();
}

/**
 * 문제가 있는 칸 바로 아래에도 같은 글을 두고 그 칸에 표시해요(폰에서는 단추 아래 글이 화면 밖이라 무엇이 틀렸는지
 * 안 보여요, 전체 점검 APPSALES-1). 단추 줄을 그릴 때마다 지금 상태로 다시 맞춰요: 문제가 없어졌으면 지워요.
 */
function markFault() {
  for (const n of cur.el.querySelectorAll('.slip-fault')) n.remove();
  for (const n of cur.el.querySelectorAll('[aria-invalid]')) n.removeAttribute('aria-invalid');
  if (!SL.err || !SL.errAt) return;
  const wrap = [...cur.el.querySelectorAll('.slip-f')].find((n) => n.dataset.f === SL.errAt);
  if (!wrap) return;
  wrap.append(h('p', { class: 'note error slip-fault' }, SL.err));
  const el = document.getElementById(idOf(SL.errAt));
  if (el && wrap.contains(el)) el.setAttribute('aria-invalid', 'true');
}

function sumBox() {
  const rows = F.summary(SL.body);
  const ps = SL.psum || { rows: [], warns: [] };
  rows.push(...ps.rows);
  if (SL.body.as) {
    const place = ((SL.lists && SL.lists.as && SL.lists.as.places) || []).find((p) => p.place_id === SL.body.as.place_id);
    rows.unshift(['매장', place ? String(place.name) : ''], ['판매자', SL.body.as.seller]);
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
    ps.warns.map((w) => h('p', { class: 'cs-warn slip-price-warn' }, w)),
    // 공시지원금을 손으로 고친 접수도 알리기만 해요(특이사항 맨 앞에 같은 표시가 붙어 개통실도 봐요).
    supW ? h('p', { class: 'cs-warn slip-sup-warn' }, supW) : null,
    cutW ? h('p', { class: 'cs-warn slip-mark-warn' }, cutW) : null,
    // 유심만인데 저절로 고른 보험이 들어가는 접수도 알리기만 해요(설치 전 점검 PCSLIP-4).
    insW ? h('p', { class: 'cs-warn slip-ins-warn' }, insW) : null,
    // 번호이동인데 전 통신사가 새 통신사와 같아도 알리기만 해요(설치 전 점검 HANDSELL-7).
    carW ? h('p', { class: 'cs-warn slip-car-warn' }, carW) : null,
    h('p', { class: 'notice slip-lock' }, LOCK_NOTE),
    h('div', { class: 'slip-btns' }, last),
    // 답을 기다리는 동안 눌렸다는 것을 알려요(느린 연결에서 멈춘 것처럼 보이지 않게, 전체 점검 UX-9). 단추 이름은 그대로예요.
    SL.busy ? h('p', { class: 'muted slip-sending', role: 'status' }, SENDING) : null);
}

/** 금액 칸 글 → 원(빈칸은 0). 숫자가 아니거나 1억 원 이상이면 null. */
function moneyOf(text) {
  const t = String(text == null ? '' : text).replace(/[,\s원]/g, '');
  if (t === '') return 0;
  return /^[0-9]{1,8}$/.test(t) ? Number(t) : null;
}

/**
 * 보낼 몸(약속 1-1): 숨은 칸의 값은 빈 글로, 금액은 숫자로. 글 칸은 먼저 다듬어요(붙여 넣은 TAB은 빈칸으로, 다른 조절 글자는
 * 빼요. 줄바꿈은 특이사항 · 판매 메모에만 남겨요): 확인 한 장이 보낼 값 그대로예요(전체 점검 SLIP-9, PC와 같게).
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
  // 판매 ④: 단가표 칸에서 고른 값(서버가 그 판 · 지금 설정으로 다시 계산해 남겨요). 세컨 · 유선은 붙이지 않아요.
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
  // 칸 아래 글이 화면 밖에 걸렸으면 보이는 데까지만 움직여요. 접수 칸에 없는 칸이면 글이 단추 아래에만 있어요.
  const note = cur.el.querySelector('.slip-fault');
  if (note) note.scrollIntoView({ block: 'nearest' });
  else showEnd();
}

/**
 * 접수가 끝난 줄이나 단추 아래의 까닭을 화면 안으로 옮겨요: 긴 확인 한 장이 짧은 칸으로 바뀌면 화면이 줄어서 그 줄이 화면 위로
 * 밀려나고, 답을 못 받아 확인 한 장이 그대로면 까닭이 아래 띠 뒤에 있어요(작은 폰에서 접수가 됐는지 안 됐는지 안 보였어요, 전체 점검 HANDAPP-1).
 */
function showEnd() {
  const n = cur && cur.el.querySelector('.slip-done, .slip-act .slip-err');
  if (!n) return;
  n.scrollIntoView({ block: 'center' });
  // 알림이 여럿이라 끝난 칸이 화면보다 길면 맨 위의 결과 줄부터 보여요.
  const line = n.querySelector('[role=status]');
  if (line) line.scrollIntoView({ block: 'nearest' });
}

const CHANGED_WHILE = '확인하는 사이 값이 바뀌었어요. [접수]를 다시 눌러 주세요';
/** PC view-slip.js와 같은 물음 글이에요. */
const MINOR_ASK = '주민번호로 보면 미성년자예요. 구분을 미성년자로 바꾸고 법정대리인을 적어야 해요';
/** 미성년 · 어른 물음이 떠 있는 중(두 번 톡 해도 한 번만 물어요). */
let asking = false;

/** [접수]: 목록 → 견적 → 금액 칸 → 검사(약속 6-1 check, 서버와 같은 글) → 미성년 물음 → 확인 한 장. */
async function submit() {
  // 30분이 지났으면 앞 손님 값으로 확인 한 장을 만들지 않고 먼저 지워요(전체 점검 S2D-2).
  if (SL.busy || SL.checking || asking || idleTick()) return;
  SL.err = '';
  SL.errAt = '';
  if (!SL.lists) {
    // 목록을 받는 동안 [접수]를 잠그고 한 줄로 알려요: 두 번 톡 해도 한 번만 받고, 못 받으면 단추 아래에 까닭을 남겨요
    // (화면 맨 위 알림 줄은 긴 칸에서 안 보여요, 전체 점검 APPSALES-4).
    const gen = SL.gen;
    SL.checking = true;
    renderAct();
    await loadLists();
    if (gen !== SL.gen) return;
    SL.checking = false;
    render();
    if (!SL.lists) return fault(null, SL.listsErr || OFFLINE);
  }
  const sale = cur.getSale();
  if (!sale) return fault(null, NO_SALE);
  for (const k of MONEY) {
    if (moneyOf(SL.deal[k]) === null) return fault(`deal.${k}`, '금액은 숫자로 적어 주세요');
  }
  const body = bodyOf(sale);
  const bad = F.check(body);
  if (bad) return fault(bad.field, bad.msg);
  // 구분은 개인인데 주민번호로는 미성년자면 한 번 물어요. 막지는 않아요: 그대로 접수할 수도 있어요(전체 점검 SLIP-5, PC와 같게).
  // 파란 단추는 [구분 바꾸기](PC처럼 먼저)예요. 폰 뒤로 가기 · [처음]으로 닫히면(null) PC에서 물음 창을 닫은 것처럼 아무것도
  // 바꾸지 않아요(전체 점검 2차 MSEAMAPP-2 · MFLOWAPP-3 · MDOCSB-3). 거꾸로 구분은 미성년자인데 어른의 주민번호여도 물어요(PC grownOk와 같게).
  const grown = grownAsMinor(body.cust, todayKst(Date.now()));
  if (grown || F.minorAsAdult(body.cust, todayKst(Date.now()))) {
    const gen = SL.gen;
    let pick;
    asking = true;
    try {
      pick = grown ? await choose(GROWN_ASK, '고치기', '그대로 접수') : await choose(MINOR_ASK, '구분 바꾸기', '그대로 접수');
    } finally {
      asking = false;
    }
    if (gen !== SL.gen || SL.busy) return;
    if (pick === true && grown) {
      const rrn = document.getElementById(idOf('cust.rrn'));
      if (rrn) rrn.focus();
      return;
    }
    if (pick === true) {
      SL.cust.kind = '미성년자';
      if (touched()) return;
      kindPicked();
      render();
      const agent = document.getElementById(idOf('cust.agent'));
      if (agent) agent.focus();
      return;
    }
    if (pick !== false) return;
    // 묻는 사이 견적이나 칸이 바뀌었으면 옛 값으로 확인 한 장을 만들지 않아요.
    const saleNow = cur.getSale();
    if (!saleNow || JSON.stringify(bodyOf(saleNow)) !== JSON.stringify(body)) return fault(null, CHANGED_WHILE);
  }
  // 확인 한 장의 단가표 줄 · 경고(판매 ④ 설계 5-6): 받은 돈 = 현금 + 이체 + 추입. 매장 지역은 개통실이면 고른 매장.
  const region = cur.hooks.priceRegion ? cur.hooks.priceRegion(office() ? SL.as.place_id : null) : null;
  SL.psum = sumLines(priceOf(sale), region, paidOf(body.deal));
  SL.priceDrop = false;
  SL.wextra = wextraOf(sale);
  SL.said = cur.hooks.words ? cur.hooks.words() : null;
  SL.body = body;
  SL.stage = 'sum';
  renderAct();
}

/** 단가표 값을 빼고 접수했을 때 끝난 칸에 남기는 한 줄. */
const PRICE_DROPPED = '단가표 값은 서버가 받지 않아 빼고 접수했어요';

/** [접수 확정]·[다시 보내기]: 같은 몸·같은 req로 보내요. 누르자마자 단추와 칸이 잠겨요. 대기열에 넣지 않아요. */
async function send(dupOk) {
  // 30분이 지났으면 앞 손님 값을 보내지 않고 먼저 지워요(전체 점검 S2D-2).
  if (SL.busy || !SL.body || idleTick()) return;
  SL.busy = true;
  SL.err = '';
  const gen = SL.gen;
  if (!SL.req) SL.req = uuid();
  const body = { ...SL.body, req: SL.req };
  if (dupOk) body.dup_ok = true;
  renderAct();
  lockFields(true);
  let r = null;
  let e = null;
  try {
    r = await slipApi.post(body);
  } catch (x) {
    e = x || { code: 'error', message: NO_ANSWER };
  }
  if (gen !== SL.gen) return;
  SL.busy = false;
  if (!e && r && r.slip && typeof r.slip.no === 'string') {
    SL.sent = SL.priceDrop ? { ...r.slip, warn: [...(Array.isArray(r.slip.warn) ? r.slip.warn : []), PRICE_DROPPED] } : r.slip;
    SL.priceDrop = false;
    SL.stage = 'done';
    SL.deal = blankDeal();
    SL.agencyAuto = '';
    SL.agencyOff = '';
    SL.body = null;
    SL.req = null;
    SL.serialNote = '';
    SL.split = null;
    SL.unsure = false;
    // 이 손님은 끝났어요: 약속 글은 다음 손님 때 비울 수 있게 기억하고(slipClear), 상담의 기변 기억은 바로 버려요. [새 손님 접수]를
    // 누르기 전에 다음 손님 상담을 먼저 만들기도 해요(설치 전 점검 PCCONSULT-10 다시 검토).
    SL.words = SL.said;
    SL.wordsNote = '';
    forget(null);
    render();
    showEnd();
    return;
  }
  lockFields(false);
  if (!e || !DEFINITE.has(e.code)) {
    // 서버가 받았는지 모르면(연결 끊김·기한·5xx·몸이 빈 답) 같은 req를 둬요. 서버는 같은 req에 처음 접수를 그대로 줘요.
    SL.stage = 'fail';
    SL.err = !e ? NO_ANSWER : e.code === 'offline' ? OFFLINE_SEND : e.message || NO_ANSWER;
    SL.unsure = true;
    renderAct();
    showEnd();
    return;
  }
  SL.req = null;
  if (e.field === 'deal.agency' || String(e.field || '').startsWith('as.')) {
    // 그 사이 [자료]에서 대리점·매장·판매자가 바뀌었을 수 있어요: 목록을 다시 받아 그린 뒤 그 칸을 알려요(전체 점검 이음새 4).
    // 받는 동안 확인 한 장은 닫아 둬요(같은 몸을 또 보내지 않게).
    toEdit();
    renderAct();
    await refreshLists();
    if (gen !== SL.gen) return;
    render();
  }
  if (e.code === 'slip_dup' && office()) {
    renderAct();
    const yes = await choose(`이미 접수된 일련번호예요(${e.no || ''} · ${e.store || ''}). 그래도 접수할까요?`, '그래도 접수', '그만두기');
    if (yes && gen === SL.gen && SL.body) send(true);
    return;
  }
  if (e.code === 'slip_dup') return fault('deal.serial', `${e.message} (앞 접수 ${e.no || ''})`);
  if (e.field === 'price' && SL.body && SL.body.price) {
    // 서버가 단가표 값만 받지 않았어요(그 사이 판 · 설정이 바뀜 등). 접수는 막지 않아요(판매 ④ 설계 5-6): 값 없이 새 req로
    // 다시 보내고, 끝난 칸에 한 줄 남겨요.
    const { price: _drop, ...rest } = SL.body;
    SL.body = rest;
    SL.priceDrop = true;
    return send(dupOk);
  }
  if (e.field) return fault(e.field, e.message);
  toEdit();
  // 보내는 사이 서버가 이 판의 앱을 받지 않게 됐으면 목록 칸·첫 화면과 같은 업데이트 안내를 보여요(2차 점검 MSEAMAPP-3).
  SL.err = e.code === 'app_too_old' ? UPDATE : e.message;
  renderAct();
  showEnd();
}

/** 접수가 끝난 뒤: 접수번호 · 장부 상태 · 경고, [같은 손님으로 …]·[새 손님 접수]·[새 상담]. 손님 칸은 보이지 않아요. */
function doneBox(v) {
  const nexts = cur.hooks.nexts ? cur.hooks.nexts() : [];
  const state = v.ledger && v.ledger.state;
  return h('div', { class: 'slip-done' },
    h('p', { class: state === 'stuck' ? 'notice bad' : state === 'sent' ? 'notice ok' : 'notice', role: 'status' },
      `접수 ${v.no} · ${F.ledgerText(v.ledger)}`),
    // 어느 매장 · 누구 이름으로 들어갔는지(판매사는 매장을 고르지 않아요: 틀렸으면 바로 개통실에 알릴 수 있게, 전체 점검 CRITIC-2).
    F.filedText(v) ? h('p', { class: 'muted slip-filed' }, F.filedText(v)) : null,
    (Array.isArray(v.warn) ? v.warn : []).map((w) => h('p', { class: 'cs-warn' }, String(w))),
    h('div', { class: 'slip-btns' },
      nexts.map(([mode, label]) => btn(F.nextSameLabel(label), null, () => nextSame(mode))),
      btn('새 손님 접수', null, newCustomer),
      btn('새 상담', null, () => (cur.hooks.newConsult ? cur.hooks.newConsult() : slipClear('all')))));
}

function nextSame(mode) {
  // 30분이 지났으면 같은 손님으로 잇지 않고 먼저 지워요(전체 점검 S2D-2).
  if (idleTick()) return;
  if (cur.hooks.goNext && cur.hooks.goNext(mode) === false) return;
  slipNext();
}

/**
 * [새 손님 접수]: 앞 손님 값을 모두 지우고 접수 칸을 다시 펼쳐요(목록도 다시 받고 고객명에 초점). 상담(단말 · 요금제 ·
 * 담은 견적 · 단가표 칸)은 그대로 둬요: [새 상담]을 누르지 않고 다음 손님 상담을 먼저 만든 판매사가 그 상담을 잃지 않게요
 * (PC와 같게, 전체 점검 2차 MSEAMAPP-4 · MSEAMPC-6). 앞 손님과 한 약속만 비워요(slipClear).
 */
function newCustomer() {
  slipClear('all');
  openPanel();
}

/**
 * 로그인이 저절로 끝나(열쇠가 없어짐) 접수 칸을 지울 때, 로그인 화면의 까닭 뒤에 붙일 말(main.js, PC outNoteWithUnsure와 같은 글, 전체
 * 점검 APPSALE-4): 적던 것이 있었으면 지워졌다고, 보낸 접수가 들어갔을 수 있으면(보내는 중 · 답을 못 받음) [내 접수]부터 보라고 해요.
 * 없으면 ''. 무엇이 있었는지 봐야 해서 지우기 전에 불러요. 손님 값은 넣지 않아요.
 */
export function slipOutNote() {
  const unsure = SL.busy || SL.stage === 'fail' || SL.unsure || (SL.idleNote && SL.idleUnsure);
  return (slipDirty() ? ' 적던 접수가 있었다면 지워졌어요.' : '')
    + (unsure ? ' 보낸 접수가 들어갔을 수 있으니 다시 적기 전에 [내 접수]에서 먼저 확인해 주세요.' : '');
}
