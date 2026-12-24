// [상담] 탭(판매 ① 계획 3C). 계산 파일의 form·apply·quote·quoteWired·compare3·consult·consultWired·estimateText만
// 보고 그려요(계산·자동 값 규칙을 다시 쓰지 않아요). 정보 칸(사진·요금제·유선·카드)은 sales-data의 상세·그림 마디로. 입력 칸은 처음 한 번 만들고 바뀔 때마다 값만 바꿔 끼워요: 커서가 있는 칸은 건드리지 않아요.
// 자료·사람이 준 글(단말·요금제·카드·부가 이름)은 모두 h(=textContent)로만 넣어요.
import { h, clear, askYes } from './dom.js';
import * as calc from './sales-calc.js';
import { sales, load, onChange, detail, imgNode, forgetDownImgs } from './sales-data.js';
import { api } from './api.js';
import { runSummary, changeCount, changeText, fmtKst } from './logic.js';
import {
  asofText,
  salesErrorText,
  wonText,
  cmpVerdict,
  csCell,
  estimateClip,
  planInfoRows,
  wiredSub,
  pickColor,
  cardFmt,
  tierText,
  favPut,
  favDrop,
  changedText,
  favPlanNote,
  estimateCash,
  estimateSides,
  estimateSup,
} from './sales-text.js';
import { FIELDS, PLAIN, NOTES, ERR_NOTES } from './consult-fields.js';
import {
  CARD_ORDER,
  CARD_TITLE,
  FOLD,
  groupUsed,
  payShow,
  cmpDevice,
  staleText,
  SEG_IDS,
  segOk,
  capsFor,
  listStep,
  snapOf,
  recentClean,
  recentPut,
  recentDiff,
  recentState,
  cartClean,
  cartAdd,
  cartDrop,
  cartTotal,
  cartText,
  showView,
  optGroups,
  capSwitch,
  colorKeep,
  a3All,
  a3Pick,
  a3Items,
  a3Label,
  favState,
  extCut,
  supEdit,
  sameKstDay,
  skSwitch,
} from './consult-extra.js';
import { saleOf as slipSaleOf, wordsLeft, wordsOf } from './slip-fields.js';
import { slipPanel, slipClear, slipSaleChanged, slipBusy, slipAgency, slipLeaveOk } from './view-slip.js';
import { priceBox, boxInput } from './price-box.js';
import { kstDate } from './forms-print.js';

/** 상담 상태: 모듈 안에 둬서 다른 탭에 갔다 와도 이어져요. 새로 고침(F5)하면 새 상담이에요. */
let S = null;
/** S를 맞춘 자료(자료가 바뀌면 다시 맞춰요). */
let SD = null;

const LIST_MAX = 150;
/** 날짜 칸이 받는 가장 늦은 날(연도 네 자리). */
const DATE_MAX = '9999-12-31';
const TEXT_KINDS = new Set(['text', 'money', 'search', 'date', 'readonly']);

/** 칸 아래 목록(단말 검색·부가3). 하나만 열려요. */
let openList = null;
function closeList() {
  if (openList) {
    openList.hidden = true;
    clear(openList);
    openList = null;
  }
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeList();
});
document.addEventListener('mousedown', e => {
  if (openList && !openList.parentElement.contains(e.target)) closeList();
});

/** 자료가 없을 때: 까닭 글과 [다시 확인]. */
function noData(root, ctx) {
  const again = h('button', {
    type: 'button',
    on: {
      click: async () => {
        await load({ force: true });
        // go는 location.hash('#consult')와 견줘요: '#'를 빼면 같은 주소라 다시 그리지 않아요(전체 다시 점검 P2).
        ctx.go('#consult');
      },
    },
  }, '다시 확인');
  root.append(h('div', { class: 'cs-nodata' },
    h('p', { class: 'error' }, salesErrorText(sales.lastError, false, null)), again));
}

/** 지금 그려 둔 [상담] 화면 마디(다른 탭으로 가면 문서에서 빠져요). */
let current = null;
/** 새 자료 알림 풀기. */
let unsub = null;
/** 지금 그려 둔 화면 한 벌(`draw`·`status`). */
let view = null;
/**
 * 색상 목록이 오기를 기다리는 단말의 상세 열쇠(`device|{car,code}`), 없으면 ''(2차 점검 MFLOWSALE-4). 같은 기종의 다른
 * 용량·통신사로 바꿨는데 그 목록을 아직 모르면 고른 색을 두고, 목록이 오면 그때 있는지 봐요. 화면을 다시 지어도 남아요.
 */
let colorWait = '';
/**
 * 판매 ④ 단가표 칸(설계 5-5). 상담 상태(S)처럼 화면을 다시 그려도 그대로 두어요: 판매사가 본 판을 [새로 보기] · [새 상담] ·
 * 새로 고침 전까지 지켜요(계획 B Review Focus 1).
 */
let PB = null;

/**
 * [상담]이 보이는 동안 창으로 돌아오거나 30초마다 자료를 확인해요(60초 규칙은 sales-data가 지켜요: 켜 둔 PC도 1분쯤마다
 * 새 자료를 알아요). 확인했는데 그대로면 머리의 '서버에 닿지 않아요' 줄을 새로 쓰고, 닿으면 못 받은 정보·사진을 다시 불러요.
 */
function onShow() {
  if (!current || !current.isConnected || document.visibilityState === 'hidden') return;
  if (PB) PB.check();
  load().then(r => {
    if (!r.skipped && !r.changed && view && current && current.isConnected) view.status();
  });
}
window.addEventListener('focus', onShow);
document.addEventListener('visibilitychange', onShow);
setInterval(onShow, 30_000);

export async function renderConsult(root, ctx) {
  if (unsub) {
    unsub();
    unsub = null;
  }
  await load();
  const D = sales.D;
  if (!D) {
    noData(root, ctx);
    return;
  }
  if (!S || SD !== D) {
    S = calc.settle(D, S || calc.newState());
    SD = D;
  }
  const wrap = h('div', { class: 'cs-wrap' });
  root.append(wrap);
  current = wrap;
  view = build(wrap, ctx, D, '');
  // [상담]이 다시 보이면 새 단가표가 있는지만 봐요(본 판은 그대로).
  PB.check();
  view.draw();
  // 화면을 열 때 한 번만 커서를 단말 찾기 칸에 둬요. 커서가 아무 데도 없거나(body) 방금 누른 메뉴 글에 있을 때만이고,
  // 다른 칸에 있으면 그대로 둬요. 새 자료로 다시 그릴 때는 하지 않아요: 접수 칸을 적던 커서를 빼앗으면 안 돼요.
  const at = document.activeElement;
  if (!at || at === document.body || at.matches('a.tab')) {
    const devq = wrap.querySelector('#devq');
    if (devq) devq.focus();
  }
  // 새 자료: 같은 단말·요금제로 다시 맞춰(settle) 다시 그리고 알림 띠를 보여요. S는 settle 앞을 따로 둬요.
  unsub = onChange(newD => {
    if (!wrap.isConnected) {
      if (unsub) unsub();
      unsub = null;
      return;
    }
    const before = { ...S };
    const oldD = SD;
    const caret = caretOf(wrap);
    S = calc.settle(newD, S);
    SD = newD;
    clear(wrap);
    view = build(wrap, ctx, newD, changedText(oldD, newD, before, S));
    view.draw();
    caretBack(wrap, caret);
  });
}

/**
 * 새 자료로 화면을 새로 그리기 전에, 커서가 있던 칸(id)과 글 속 자리를 기억해요(설치 전 점검 PCCONSULT-6: 적는 중에 새 자료가
 * 들어오면 그 뒤에 친 글자가 어디에도 들어가지 않았어요). 커서가 이 화면 밖이나 id 없는 칸에 있으면 null이에요.
 */
function caretOf(wrap) {
  const a = document.activeElement;
  if (!a || !a.id || !wrap.contains(a)) return null;
  let s = null;
  try {
    s = typeof a.selectionStart === 'number' ? [a.selectionStart, a.selectionEnd].map(n => a.value.length - n) : null;
  } catch {
    s = null;
  }
  return { id: a.id, s, half: view.half(a) };
}

/**
 * 새로 그린 같은 칸에 커서를 돌려놔요(칸이 없어졌거나 잠겼으면 그대로 둬요). 치다 만 글(half)은 다시 넣고, 자리는 글 끝에서부터
 * 세요: 새로 그리면 금액에 쉼표가 들어가 앞에서 센 자리가 달라져요.
 */
function caretBack(wrap, c) {
  const n = c && document.getElementById(c.id);
  if (!n || !wrap.contains(n) || n.disabled) return;
  // 접힌 카드 안의 칸이면 펴요(적고 있던 칸이라 펴져 있었어요).
  for (let d = n.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
  n.focus();
  if (c.half !== null) n.value = c.half;
  if (c.s) {
    try {
      n.setSelectionRange(...c.s.map(k => Math.max(0, n.value.length - k)));
    } catch {
      // 고를 수 없는 칸
    }
  }
  // 찾던 목록도 새 자료로 다시 열어요.
  if (c.half) n.dispatchEvent(new Event('input'));
}

const FAV_KEY = 'gp_sales_fav';
/** 즐겨찾기 목록(이 브라우저에만). 막힌 브라우저·깨진 값이면 빈 목록이에요. */
function favRead() {
  try {
    const v = JSON.parse(localStorage.getItem(FAV_KEY) || '[]');
    return Array.isArray(v) ? v.filter(x => x && typeof x.name === 'string' && x.o && typeof x.o === 'object') : [];
  } catch {
    return [];
  }
}
function favWrite(list) {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

const RECENT_KEY = 'gp_sales_recent';
const CART_KEY = 'gp_sales_cart';
/**
 * 최근 견적(localStorage, 이 브라우저)·담기(sessionStorage, 이 탭) 읽기·쓰기(화면 U2). 사생활 창·꽉 참처럼 막히면
 * 읽기는 빈 목록, 쓰기는 false예요. 손님 정보는 넣지 않아요(상담 칸 값·이름·월 납부·때·견적 글만).
 */
function store(kind) {
  const area = () => (kind === 'session' ? window.sessionStorage : window.localStorage);
  return {
    read(key) {
      try {
        const v = JSON.parse(area().getItem(key) || '[]');
        return Array.isArray(v) ? v : [];
      } catch {
        return [];
      }
    },
    write(key, v) {
      try {
        area().setItem(key, JSON.stringify(v));
        return true;
      } catch {
        return false;
      }
    },
  };
}
const localStore = store('local');
const tabStore = store('session');

/** 담은 견적을 비워요(app.js가 로그아웃 · 다른 사람 로그인 때 불러요: 앞 사람 견적이 다음 사람에게 남지 않게, 2차 점검 FLOWS-5). */
export function cartClear() {
  try {
    window.sessionStorage.removeItem(CART_KEY);
  } catch {
    // 막힌 저장소: 담기도 안 돼요.
  }
}

/**
 * 지금 상담(고른 단말 · 요금제 · 손으로 넣은 금액 …)을 새로 고침(F5)한 것처럼 비워요. app.js가 로그아웃 · 다른 사람 로그인 때
 * 불러요: 다음 사람이 같은 탭에서 [상담]을 열면 앞 사람 견적이 아니라 새 상담이에요(2차 점검 FLOWS-5 다시 검토). 단가표 칸은
 * [새 상담]처럼 손으로 고른 것만 버려요. 지난 화면의 접수 칸 고리가 상담 값을 읽어도 멈추지 않게 null이 아닌 새 값을 둬요.
 * 최근 견적 · 즐겨찾기(이 브라우저)는 그대로예요(설계).
 */
export function consultClear() {
  S = calc.newState();
  SD = null;
  colorWait = '';
  if (PB) PB.reset();
}

/** 상담을 적는 중인지: 단말이나 유선 상품을 골랐거나 담은 견적이 있어요. 찍개 · 붙이기가 화면을 옮겨도 되는지 봐요(app.js). */
export const consultStarted = () => Boolean(S && (S.devc || S.inet || S.tv)) || cartClean(tabStore.read(CART_KEY)).length > 0;

const newId = p => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** 화면 한 벌: 머리(자료 기준·새 자료 띠) · 입력 카드(맨 위 불러오기) · 오른쪽(월 납부 띠 · 담은 견적 · 결과 · 자세히). */
function build(root, ctx, D, banner) {
  // 대리점은 접수 칸에서 골라요(추가 조건 · 대리점 공통 조건). 칸에서 고른 것을 바꾸면 접수 칸이 확인 한 장을 닫아요.
  if (!PB) PB = priceBox({ agency: slipAgency, onChange: () => slipSaleChanged(true) });
  const els = {};
  const wraps = {};
  const notes = {};
  const sigs = {};
  /** 누름 단추 묶음(화면 U2): 칸 id → div.seg, 그 단추를 만든 항목 글. */
  const segs = {};
  const segSigs = {};
  let lastF = null;
  let fieldsets = [];
  let devqApplied = null;
  /** 추가지원금 칸 아래에 '다 들어가지 않았어요' 안내를 띄워 뒀는지(전체 점검 CALC-3). */
  let extCutOn = false;
  /** 선납 칸 아래에 '남은 금액까지만 들어가요' 안내를 띄워 뒀는지(전체 점검 2차 CALC-10). */
  let preCutOn = false;
  /**
   * 판매구분을 바꾸기 바로 전 상담(전체 점검 2차 CONSULT-7): 잘못 눌렀다가 바로 돌아오면 그대로 되살려요.
   * 다른 칸을 바꾸거나 새 상담 · 이어서 · 불러오기 · 3사 비교 줄 · 용량 단추로 상담이 바뀌거나 손님이 바뀔 수 있으면(forget) 버려요.
   */
  let skMem = null;
  /**
   * 3사 비교에서 기변 손님에게 다른 통신사 줄을 눌러 유형이 이동으로 바뀌기 전의 통신사(설치 전 점검 PCCONSULT-10). 표에서 이 통신사로
   * 돌아오면 유형도 기변으로 되돌려요. 거기서 요금제 · 보험 · 색상 · 용량을 바꿔 보는 것은 견주는 중이라 그대로 기억해요(앱과 같아요).
   * 판매구분 · 통신사 · 유형 · 단말을 손으로 바꾸거나 새 상담 · 이어서 · 불러오기거나 손님이 바뀔 수 있으면(forget) 버려요.
   */
  let chgCar = null;

  // ---------- 머리: 자료 기준 · 다시 확인 ----------
  const asof = asofText(D);
  const checkMsg = h('span', { class: 'sub', id: 'csCheck', role: 'status' });
  /** '서버에 닿지 않아요' 줄: 확인할 때마다 `status()`가 새로 써요. */
  const errLine = h('p', { class: 'cs-err', role: 'status' });
  function errRefresh() {
    errLine.textContent = sales.lastError ? salesErrorText(sales.lastError, true, D) : '';
    errLine.hidden = !sales.lastError;
    // 오류가 없을 때는 'error' 꼴을 빼요(오류 글 세기에 빈 줄이 잡히지 않게).
    errLine.classList.toggle('error', !!sales.lastError);
  }
  errRefresh();
  const head = h('div', { class: 'cs-head' },
    h('span', { class: 'cs-asof' }, asof.line),
    h('button', {
      type: 'button',
      class: 'ghost',
      on: {
        click: async () => {
          checkMsg.textContent = '';
          const r = await load({ force: true });
          // 바뀌었으면 새 자료 알림이 화면을 다시 그려요.
          if (r.changed || !checkMsg.isConnected) return;
          checkMsg.textContent = sales.lastError ? '' : '자료가 그대로예요';
          status();
        },
      },
    }, '다시 확인'),
    checkMsg,
    banner ? h('div', { class: 'cs-banner', role: 'status' }, h('span', null, banner),
      h('button', { type: 'button', class: 'ghost', on: { click: e => e.currentTarget.parentElement.remove() } }, '닫기'))
      : null,
    asof.notes.map(n => {
      // 서버가 한 줄로 묶은 알림(최종 점검 SRVSALES-1)은 줄바꿈 앞만 보이고, 뒤(단말 코드)는 눌러서 펼쳐요.
      const [t, ...more] = n.split('\n');
      return more.length ? h('details', { class: 'cs-asof-note' }, h('summary', null, t), more.map(x => h('p', null, x)))
        : h('p', { class: 'cs-asof-note' }, t);
    }),
    errLine);

  // ---------- 오늘 자료 아님 · 바뀐 것(화면 U2): 둘 다 그리기를 막지 않고, 오기 전에 다시 그렸으면 버려요 ----------
  // 밤새 켜 둔 PC에서도 맞게: 확인할 때마다(`status()`) 다시 재요. 자료가 그대로면 판을 다시 그리지 않거든요.
  let staleNow = null;
  let staleLine = null;
  let chgSum = null;
  let chgN = 0;
  function staleDraw() {
    const stale = staleText(D, Date.now());
    if (stale === staleNow) return;
    staleNow = stale;
    if (staleLine) staleLine.remove();
    staleLine = null;
    if (chgSum) chgSum.textContent = `${stale ? '' : '오늘 '}바뀐 것 ${chgN}`;
    if (!stale) return;
    const line = h('p', { class: 'notice cs-stale', role: 'status' }, stale);
    staleLine = line;
    const chgBox = head.querySelector('.cs-chg');
    if (chgBox) chgBox.before(line);
    else head.append(line);
    // 받기 기록은 개통실·관리자만 읽어요(직원은 403).
    if (ctx.session && ctx.session.role !== 'staff') {
      api('GET', '/sales/runs').then(r => {
        if (line.isConnected) line.textContent = `${stale} · ${runSummary(r.runs || [], Date.now())}`;
      }, () => {});
    }
  }
  staleDraw();
  api('GET', '/sales/changes').then(c => {
    const lines = c && Array.isArray(c.lines) ? c.lines : [];
    const n = changeCount(lines);
    if (!n || !head.isConnected) return;
    chgN = n;
    chgSum = h('summary', null, `${staleNow ? '' : '오늘 '}바뀐 것 ${n}`);
    head.append(h('details', { class: 'cs-chg' },
      chgSum,
      h('ul', null, lines.map(l => {
        const t = changeText(l);
        const k = [t.car, t.what].filter(Boolean).join(' ');
        const v = [t.name, t.text].filter(Boolean).join(' ');
        return h('li', null, k && v ? `${k} · ${v}` : k || v);
      }))));
  }, () => {});

  // ---------- 칸 하나 ----------
  /** 지금 통신사 · 단말(바뀌었는지 보려고 바꾸기 전에 적어 둬요). */
  const devWas = () => ({ car: S.car, devc: S.devc });
  /** 이미 아는 색상 목록(자료에 있거나 이 화면에서 받은 상세), 아직 모르면 null. */
  function knownColors(code) {
    if (D.colorImg && Object.prototype.hasOwnProperty.call(D.colorImg, code)) return D.colorImg[code];
    const d = got.get(`device|${JSON.stringify({ car: S.car, code })}`);
    return d && d !== 'down' && Array.isArray(d.colors) ? d.colors : null;
  }
  /**
   * 통신사 · 단말이 바뀌었으면(모바일 · 세컨) 앞 단말에서 고른 색상은 새 단말에도 있는 이름일 때만 남겨요
   * (전체 점검 CONSULT-1: 없는 색상 이름이 접수 · 견적서로 가지 않게). 유선은 이 칸에 연계 모델명이 있어 건드리지 않아요.
   */
  function colorFix(was) {
    if (S.mode !== 'm' && S.mode !== 's') return;
    if (S.devc === was.devc && S.car === was.car) return;
    colorWait = '';
    const list = S.devc ? knownColors(S.devc) : null;
    // 같은 기종의 다른 용량(용량 단추)·다른 통신사(3사 비교 줄)인데 새 단말의 색상 목록을 아직 모르면 고른 색을 두고
    // 목록이 오면 다시 봐요(2차 점검 MFLOWSALE-4: 누를 때마다 색이 지워지지 않게). 목록에 없거나 못 받으면 그때 지워요.
    // 이미 받아 봤는데 목록이 없었으면(못 받음 · 상세 없음) 기다릴 것이 없어 바로 지워요.
    const key = `device|${JSON.stringify({ car: S.car, code: S.devc })}`;
    if (list === null && S.color && !got.has(key) && sameFam(was)) {
      colorWait = key;
      return;
    }
    S.color = colorKeep(list, S.color);
  }
  /** 앞 단말과 지금 단말이 같은 기종(`fam`)인지. 둘 중 하나라도 목록에 없으면 아니에요. */
  function sameFam(was) {
    const find = (car, code) => {
      const C = D.car && D.car[car];
      return C && Array.isArray(C.list) ? C.list.find(d => d && d.code === code) : null;
    };
    const a = find(was.car, was.devc);
    const b = find(S.car, S.devc);
    return !!(a && b && a.fam && a.fam === b.fam);
  }
  /** 칸 하나가 바뀜. 계산 파일이 준 안내 글(없으면 빈 글)을 돌려줘요. */
  function change(id, value) {
    if (['sk', 'car', 'typ', 'devq'].includes(id)) chgCar = null;
    if (PLAIN.includes(id)) {
      skMem = null;
      S[id] = id === 'inetXFee' || id === 'tvXFee' ? calc.wonSet(value) : value;
    } else {
      const was = devWas();
      const r = id === 'sk' ? skSwitch(D, S, skMem, value) : calc.apply(D, S, id, value);
      skMem = id === 'sk' ? r.mem : null;
      S = r.S;
      // 되살린 상담은 색상도 누르기 전 그대로예요(색상 목록을 아직 몰라도 지우지 않아요).
      if (!r.back) colorFix(was);
      if (calc.CAPPED.has(id)) setNote(NOTES[id], r.say);
      else if (id === 'devq' || (r.say && id !== 'supX')) setNote('devNote', r.say);
      draw();
      // 여덟 자리를 넘는 공시지원금은 받지 않아요: 그 칸 아래에 알려요(2차 점검 MFLOWSALE-6). 그리면서 쓴 글보다 먼저예요.
      if (id === 'supX' && r.say) setNote(NOTES[id], r.say);
      // 출고가를 넘어 안 받은 금액은 칸 글도 바로 받아들인 값으로 되돌려요(사장님 기본 검사: 넘는 숫자가 남아 보이지 않게).
      if (calc.CAPPED.has(id) && r.say && lastF) {
        // 그리면서 칸 아래 글이 다른 안내로 바뀌었어도 '안 받았어요' 글이 먼저예요.
        setNote(NOTES[id], r.say);
        const el = els[id];
        const v = lastF.value[id];
        el.value = v === undefined || v === null ? '' : String(v);
        try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) { /* 고를 수 없는 칸 */ }
      }
      return r.say || '';
    }
    draw();
    return '';
  }

  /**
   * 추가판매 글을 비운 채 칸을 떠나면 딸린 월 요금 · 해지 · 해지일도 비워요(설치 전 최종 점검 LEFT-12, 앱과 같은 규칙): 글이 없으면
   * 그 칸들이 안 보여서, 남겨 두면 다음 손님 글을 적을 때 앞 손님 요금이 되살아나요. 모두 지우고 새로 치는 중이면 그대로 둬요:
   * 창만 잠깐 떠났거나(커서가 칸에 남아요) 새 자료로 이 화면을 지울 때(D가 옛 자료, 커서는 새 칸으로 가요)예요.
   */
  function wxLeave(e) {
    if (D !== SD || document.activeElement === els.wx || String(S.wx || '').trim()) return;
    const off = S.chWx;
    Object.assign(S, { chWxFee: 0, chWx: false, chWdX: '' });
    // 해지를 켜 뒀으면 변경 계획 글이 달라져요. 단추 · 접힌 제목을 누르느라 떠났으면 다시 그리지 않아요(새로 만든 것에는 누른 것이 가지 않아요).
    if (off && !(e.relatedTarget && e.relatedTarget.closest('button, summary'))) draw();
  }

  function setNote(nid, text) {
    const n = notes[nid];
    if (!n) return;
    n.textContent = text || '';
    n.hidden = !text;
  }

  /** 목록마다 줄 단추와 ↓·↑로 고른 줄 번호(화면 U2: 목록 키보드). */
  const listState = new WeakMap();
  function listUnder(input, box, items, onPick) {
    clear(box);
    if (!items.length) {
      closeList();
      return;
    }
    const rows = [];
    let g = null;
    for (const it of items.slice(0, LIST_MAX)) {
      if (it.g !== undefined && it.g !== g) {
        g = it.g;
        box.append(h('div', { class: 'cs-list-g' }, g));
      }
      const row = h('button', {
        type: 'button',
        class: 'cs-list-item',
        role: 'option',
        'aria-selected': 'false',
        on: {
          mousedown: e => e.preventDefault(),
          click: () => {
            input.value = it.v;
            closeList();
            onPick(it.v);
          },
        },
      }, h('span', { class: 't' }, it.t), it.s ? h('span', { class: 's' }, it.s) : null);
      // Tab은 목록 줄(150줄까지)을 지나지 않고 다음 칸으로 가요(전체 점검 2차 CONSULT-14). 마우스 · ↓↑ · Enter는 그대로예요.
      row.tabIndex = -1;
      rows.push(row);
      box.append(row);
    }
    listState.set(box, { act: -1, rows });
    if (openList && openList !== box) closeList();
    box.hidden = false;
    openList = box;
  }

  /** 글 칸에서 ↓·↑는 목록 줄을 옮기고(끝에서 처음으로), 고른 줄이 있으면 Enter가 그 줄을 눌러요. */
  function listKey(e, box) {
    const st = listState.get(box);
    if (!st || box.hidden || !st.rows.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      st.act = listStep(st.act, st.rows.length, e.key);
      st.rows.forEach((r, i) => {
        r.classList.toggle('act', i === st.act);
        r.setAttribute('aria-selected', i === st.act ? 'true' : 'false');
      });
      st.rows[st.act].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && st.act >= 0) {
      e.preventDefault();
      st.rows[st.act].click();
    }
  }

  /**
   * 목록이 달린 글 칸(단말 검색 · 부가3)의 겉 칸. 커서가 다른 칸으로 가면(Tab · 다른 칸 누름) 목록을 닫고 `after`를
   * 불러요(전체 점검 2차 CONSULT-14: 목록이 아래 칸을 덮은 채 남지 않게). 창을 잠깐 떠났을 때(갈 곳이 없음)는 그대로 둬요.
   */
  function searchWrap(el, box, after) {
    const w = h('div', { class: 'cs-search' }, el, box);
    w.addEventListener('focusout', e => {
      if (!e.relatedTarget || w.contains(e.relatedTarget)) return;
      if (openList === box) closeList();
      if (after) after();
    });
    return w;
  }

  function control(f) {
    const id = f.id;
    let el;
    if (f.kind === 'select') {
      el = h('select', { id, name: id });
      if (SEG_IDS.includes(id)) segs[id] = h('div', { class: 'seg', role: 'group', 'aria-label': f.label });
    } else if (f.kind === 'check') {
      el = h('input', { id, name: id, type: 'checkbox' });
    } else if (f.kind === 'toggle') {
      el = h('button', { id, type: 'button', class: 'toggle', 'aria-pressed': 'false' }, f.label);
    } else if (f.kind === 'date') {
      // 연도는 네 자리까지만(전체 점검 2차 CONSULT-8: 다섯·여섯 자리 연도는 종이가 못 읽어요).
      el = h('input', { id, name: id, type: 'date', max: DATE_MAX });
    } else {
      el = h('input', {
        id,
        name: id,
        type: 'text',
        autocomplete: 'off',
        inputmode: f.kind === 'money' ? 'numeric' : null,
        placeholder: f.ph || null,
        maxlength: f.max || null,
      });
      if (f.kind === 'readonly') {
        el.readOnly = true;
        el.tabIndex = -1;
      }
    }
    els[id] = el;
    if (f.kind === 'readonly') return el;
    if (f.kind === 'toggle') {
      el.addEventListener('click', () => change(id, true));
    } else if (f.kind === 'check') {
      el.addEventListener('change', () => change(id, el.checked));
    } else if (f.kind === 'search') {
      const box = h('div', { class: 'cs-list', role: 'listbox' });
      box.hidden = true;
      // 고르면 그 글을 기억해 두고, 칸을 떠날 때 같은 글로 한 번 더 고르지 않아요.
      // 마지막 고르기가 안내 글을 받았으면(여러 개가 맞음 · 없음) 친 글을 칸에 둬요(2차 점검 MFLOWSALE-5: 안내가
      // 그 글로 목록에서 고르라는데 Tab으로 떠날 때 앞 단말 이름으로 바뀌면 다시 쳐야 해요). 다음에 정해지면 풀어요.
      let kept = false;
      /** 칸에 지금 단말 이름을 다시 보여요(커서가 있어도). 친 글을 두는 중이면 그대로 둬요. */
      const showNow = () => {
        if (kept) return;
        if (lastF) el.value = lastF.value[id] === undefined || lastF.value[id] === null ? '' : String(lastF.value[id]);
        devqApplied = el.value;
      };
      const pick = v => {
        devqApplied = v;
        // 단말이 정해졌으면(안내 글 없음) 목록을 닫고 칸에 그 단말 이름을 보여요(전체 점검 2차 CONSULT-14).
        // 여러 개가 맞아 못 정했으면 목록을 둔 채 고르게 해요.
        kept = !!change(id, v);
        if (kept) {
          // Tab으로 떠날 때는 커서가 이미 칸을 떠나 그리기가 칸에 앞 단말 이름을 써요. 친 글로 되돌려요.
          if (el.value !== v) el.value = v;
          devqApplied = v;
          return;
        }
        closeList();
        showNow();
      };
      el.addEventListener('input', () => listUnder(el, box, calc.findDevices(D, S, el.value), pick));
      // 안내대로 칸을 누르면 친 글에 맞는 목록을 다시 펴요(설치 전 점검 APPSALE-X1). 고른 단말 이름이 보일 때는 펴지 않아요.
      el.addEventListener('click', () => {
        if (kept && box.hidden && el.value !== ((lastF && lastF.value[id]) || '')) {
          listUnder(el, box, calc.findDevices(D, S, el.value), pick);
        }
      });
      el.addEventListener('keydown', e => listKey(e, box));
      // 칸을 떠나면 친 글로 단말을 정해요. 새 자료로 이 화면을 지울 때도 change · blur가 오는데(그때는 D가 옛 자료예요), 치다 만 글로는
      // 정하지 않아요: 새 화면이 그 글을 되살려요(caretBack).
      const leave = () => {
        if (D === SD && el.value !== devqApplied) pick(el.value);
      };
      el.addEventListener('change', leave);
      // 되살린 글은 프로그램이 넣은 값이라 떠나도 change가 오지 않아요. 앞 단말 이름으로 말없이 돌아가지 않게 blur에서도 봐요(설치 전
      // 점검 PCCONSULT-6). 창을 잠깐 떠날 때는 친 글을 그대로 둬요.
      el.addEventListener('blur', () => {
        if (document.hasFocus()) leave();
      });
      return searchWrap(el, box, showNow);
    } else if (id === 'a3') {
      const box = h('div', { class: 'cs-list', role: 'listbox' });
      box.hidden = true;
      // 목록에서 고른 이름만 부가3이 돼요(전체 점검 CONSULT-2 · CALC-1 · PAPER-3): 치는 글은 찾기만 하고, 다 친 글이
      // 목록 이름과 같을 때만 받아요. 아니면 칸을 앞 값으로 되돌리고 알려요(찾던 글이 0원짜리 부가로 남지 않게).
      const pick = v => {
        setNote('a3Note', '');
        change(id, v);
      };
      const commit = () => {
        const now = S.a3 || '';
        const t = el.value.trim();
        const v = t === now ? now : a3Pick(a3All(D, S), t);
        const miss = !!t && !v;
        if (miss) setNote('a3Note', '부가3은 목록에서 골라 주세요');
        const next = miss ? now : v;
        if (el.value !== next) el.value = next;
        if (next !== now) change(id, next);
      };
      el.addEventListener('input', () => {
        setNote('a3Note', '');
        if (!el.value.trim() && S.a3) change(id, '');
        listUnder(el, box, a3Items(a3All(D, S), el.value), pick);
      });
      el.addEventListener('keydown', e => {
        listKey(e, box);
        if (e.key === 'Enter' && !e.isComposing && !e.defaultPrevented) {
          closeList();
          commit();
        }
      });
      // 창을 잠깐 떠날 때(다른 프로그램으로 감)도 blur가 와요. 그때는 친 글을 두고, 다른 칸으로 갈 때만 받아요(2차 점검 MFLOWSALE-5).
      el.addEventListener('blur', () => {
        if (document.hasFocus()) commit();
      });
      return searchWrap(el, box, null);
    } else {
      el.addEventListener(f.ev, () => change(id, el.value));
    }
    if (f.kind === 'money' || f.kind === 'text') {
      // 다 친 뒤에는 계산 파일이 정한 글(예: 50,000)로 다시 보여요.
      el.addEventListener('blur', () => {
        if (lastF) syncValue(f, lastF);
      });
    }
    if (id === 'wx') el.addEventListener('blur', wxLeave);
    return el;
  }

  function field(f) {
    const ctl = control(f);
    const parts = [];
    if (f.kind === 'check') {
      parts.push(h('label', { class: 'chk', for: f.id }, ctl, ' ', f.label));
    } else if (f.kind === 'toggle') {
      parts.push(h('span', { class: 'lb' }, ''), ctl);
    } else {
      parts.push(h('label', { for: f.id }, f.label), ctl);
    }
    if (segs[f.id]) parts.push(segs[f.id]);
    const nid = NOTES[f.id];
    if (nid) {
      const n = h('div', { class: ERR_NOTES.has(nid) ? 'note err' : 'note', id: nid });
      n.hidden = true;
      notes[nid] = n;
      parts.push(n);
    }
    const w = h('div', { class: 'cs-f', 'data-f': f.id }, parts);
    wraps[f.id] = w;
    return w;
  }

  // ---------- 부가서비스 변경 줄(F.chAdd) ----------
  const chAddBox = h('div', { class: 'cs-chadd' });
  const chAddNote = h('div', { class: 'note', id: 'chAddNote' });
  chAddNote.hidden = true;
  notes.chAddNote = chAddNote;
  let chAddSig = null;
  function syncChAdd(rows) {
    const sig = JSON.stringify((rows || []).map(r => [r[0], r[1], r[2], r[3]]));
    if (sig !== chAddSig) {
      chAddSig = sig;
      clear(chAddBox);
      if (!rows || !rows.length) {
        chAddBox.append(h('span', { class: 'sub' }, '고른 부가서비스·보험이 없어요.'));
      }
      for (const r of rows || []) {
        const key = r[0];
        const box = h('input', { type: 'checkbox', 'data-ch': key });
        const date = h('input', { type: 'date', max: DATE_MAX, 'data-chd': key, 'aria-label': `${r[1]} 해지일` });
        box.addEventListener('change', () => change('chOff', [key, box.checked]));
        date.addEventListener('change', () => change('chOffD', [key, date.value]));
        chAddBox.append(h('div', { class: 'cs-chrow' },
          h('label', { class: 'chk' }, box, ' 해지'),
          h('span', { class: 't' }, h('strong', null, r[1]), ' ', String(r[2]), ' ',
            h('span', { class: 'sub' }, `월 ${calc.won(r[3])}원`)),
          date));
      }
    }
    for (const r of rows || []) {
      const box = chAddBox.querySelector(`[data-ch="${CSS.escape(r[0])}"]`);
      const date = chAddBox.querySelector(`[data-chd="${CSS.escape(r[0])}"]`);
      if (box) box.checked = !!r[4];
      if (date) {
        date.disabled = !r[4];
        if (date !== document.activeElement) date.value = r[5] || '';
      }
    }
  }

  // ---------- 칸 맞추기 ----------
  function syncValue(f, F) {
    const el = els[f.id];
    const v = F.value[f.id];
    if (f.kind === 'check') {
      el.checked = !!v;
    } else if (f.kind === 'toggle') {
      const on = v !== undefined ? !!v : !!F.extOn;
      el.setAttribute('aria-pressed', on ? 'true' : 'false');
      el.classList.toggle('on', on);
    } else if (TEXT_KINDS.has(f.kind)) {
      if (el !== document.activeElement) el.value = v === undefined || v === null ? '' : String(v);
    } else {
      el.value = v === undefined || v === null ? '' : String(v);
    }
  }

  /**
   * 누름 단추(화면 U2): 항목이 2~5개면 고르기 칸을 숨기고(1px로 남아 값을 들고 있어요) 단추로 보여요. 항목 글이 바뀌면
   * 단추를 다시 만들고, 늘 고른 값·꺼짐을 고르기 칸에 맞춰요. 단추는 고르기 칸 값을 바꾸고 `change`를 보내요.
   */
  function syncSeg(id, list) {
    const box = segs[id];
    const el = els[id];
    const ok = segOk(id, list);
    box.hidden = !ok;
    el.classList.toggle('seg-src', ok);
    if (ok) el.tabIndex = -1;
    else el.removeAttribute('tabindex');
    if (!ok) return;
    const sig = JSON.stringify(list);
    if (segSigs[id] !== sig) {
      segSigs[id] = sig;
      clear(box);
      for (const [v, t] of list) {
        box.append(h('button', {
          type: 'button',
          'data-v': v,
          on: {
            click: () => {
              if (el.disabled || el.value === v) return;
              el.value = v;
              el.dispatchEvent(new Event('change'));
            },
          },
        }, t));
      }
    }
    for (const b of box.children) {
      const on = b.dataset.v === el.value;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.disabled = el.disabled;
    }
  }

  function syncFields(F) {
    for (const f of FIELDS) {
      const el = els[f.id];
      wraps[f.id].hidden = F.show[f.id] === false;
      const off = !!F.off[f.id];
      if (f.kind === 'readonly') el.readOnly = true;
      else if (f.kind === 'text' || f.kind === 'money' || f.kind === 'search') el.readOnly = off;
      else el.disabled = off;
      if (f.kind === 'select') {
        const list = (F.opts && F.opts[f.id]) || f.opts || [];
        // 카드 종류는 카드사별 묶음 이름표로 나눠 보여요(사장님 기본 검사: 신한 … / 현대 …).
        const groups = f.id === 'cardSel' && F.opts ? F.opts.cardSelGroup : null;
        const sig = JSON.stringify([list, groups]);
        if (sigs[f.id] !== sig) {
          sigs[f.id] = sig;
          clear(el);
          for (const g of optGroups(list, groups)) {
            const opts = g.items.map(([v, t]) => h('option', { value: v }, t));
            if (g.label === null) {
              el.append(...opts);
            } else {
              const og = h('optgroup', null, ...opts);
              og.label = g.label;
              el.append(og);
            }
          }
        }
      }
      syncValue(f, F);
      if (segs[f.id]) syncSeg(f.id, (F.opts && F.opts[f.id]) || f.opts || []);
      // 공시지원금을 고쳤으면 칸을 빨갛게(약속 5-3: 고친 값은 빨갛게, 자동 값은 칸 아래 안내에)
      if (f.id === 'supX') el.classList.toggle('ov', !!F.supOv);
    }
    for (const nid of ['supNote', 'insNote', 'combNote', 'csCombNote', 'chPlanNote', 'chPlanNote2', 'chAddNote', 'chWNote']) {
      setNote(nid, F.note[nid]);
    }
    syncChAdd(F.chAdd);
  }

  // ---------- 결과: 견적 · 3사 비교 · 월 납부 표 · 단추 · 기준 줄 (사본 render0·tables·csRender·csTot 차례) ----------
  const result = h('div', { class: 'cs-result', id: 'csResult' });
  let lastQW = null;
  const MINUS = '−';
  const neg = n => (n ? MINUS + wonText(n) : '0');
  /** 내역 줄 한 쌍(이름 · 금액). */
  const brk = (k, v, cls) => [h('span', { class: cls || null }, k), h('span', { class: cls ? `n ${cls}` : 'n' }, v)];

  /** 모바일·세컨 견적 칸(사본 render0). */
  function quoteBox(Q) {
    const { A, B, sel, n, H, bw, dev, pl } = Q;
    const cur = Q.cur;
    const gs = S.dc === '공시';
    // 작은 글: 할부면 할부원금, 현금이면 현금가(화면 U2, 할부원금 0 대신).
    const opt = (title, tot, x, win, pick) => {
      const p = payShow(x, n);
      return h('div', { class: win ? 'win' : null },
        h('span', { class: 'k' }, title, pick ? h('span', { class: 'pick' }, '고름') : null),
        h('strong', null, `${wonText(tot)}원`),
        h('span', { class: 'd' }, `${p.k} ${wonText(p.v)}`));
    };
    const r = Q.card;
    const rows = [
      ...brk('출고가', wonText(dev.price)),
      ...brk(`공시지원금 (${Q.typ}${calc.supOk(S) ? ' · 고침' : ''})`, gs ? neg(sel.s) : '0 (선약)'),
      ...brk('추가지원금', neg(cur.ext)),
      ...(sel.card ? brk(`카드가 (${r ? r[1] : '제휴카드'})`, MINUS + wonText(sel.card)) : []),
      ...brk(n ? '선납 현금' : '현금가', wonText(sel.cash)),
      ...brk('할부원금', wonText(sel.P)),
      ...brk(`월 할부금${n ? ` (${n}개월)` : ''}`, wonText(sel.m)),
      ...brk(`요금제${sel.disc ? ` (선약 ${MINUS}${wonText(sel.disc)})` : ''}`, wonText(sel.f)),
    ];
    ['a1', 'a2', 'a3'].forEach((k, i) => {
      // 부가3은 목록에 없는 이름(옛 견적 · 즐겨찾기)이면 0원이라고 같이 적어요(전체 점검 CALC-1).
      if (S[k]) rows.push(...brk(k === 'a3' ? a3Label(a3All(D, S), S[k]) : `부가${i + 1} · ${S[k]}`, wonText(cur[`${k}Fee`])));
    });
    if (S.ins) rows.push(...brk(`보험 · ${S.ins}`, wonText(Q.inf)));
    rows.push(h('span', null, h('strong', null, '월 납부 합계')), h('span', { class: 'n' }, h('strong', null, wonText(cur.total))));
    if (Q.cardDisc) rows.push(...brk('카드 할인 (실적 채우면)', MINUS + wonText(Q.cardDisc), 'sub'));
    if (Q.cardM) rows.push(...brk('카드사 할부 월 약 (24개월)', wonText(Q.cardM), 'sub'));
    return h('section', { class: 'cs-quote' },
      h('div', { class: 'dev' }, dev.name),
      h('div', { class: 'sub' },
        `${calc.MODE_NAME[S.mode]} · ${Q.carName} · ${Q.typ} · ${pl[1]} (${wonText(pl[2])}원) · ${cur.code}`),
      h('div', { class: 'cs-opt' },
        opt('공시지원금 · 월', Q.tA, A, bw === '공시', gs),
        opt('선택약정 25% · 월', Q.tB, B, bw === '선약', !gs)),
      h('div', { class: 'cs-verdict' },
        bw === '비슷'
          ? `${H}개월 총액이 거의 같아요`
          : `${H}개월 기준 ${bw === '공시' ? '공시지원금' : '선택약정'}이 ${wonText(Q.diff)}원 유리`),
      h('div', { class: 'brk' }, rows));
  }

  /** 유선 견적 칸(사본 renderWired). */
  function wiredBox(W) {
    const cur = W.cur;
    const re = S.wtyp === '재약정';
    const wx = String(S.wx || '').trim();
    const rows = [];
    for (const x of W.items) rows.push(...brk(`${x.nm} · ${x.name}`, wonText(x.fee)));
    if (wx) rows.push(...brk('추가판매', wx));
    rows.push(...brk('결합할인', neg(W.disc)));
    if (W.bunM) rows.push(...brk('인터넷+TV 번들 할인', MINUS + wonText(W.bunM)));
    rows.push(h('span', null, h('strong', null, '월 요금 합계')), h('span', { class: 'n' }, h('strong', null, wonText(cur.total))));
    if (cur.cardName) rows.push(...brk(`카드 할인 · ${cur.cardName} (실적 채우면)`, MINUS + wonText(cur.cardDisc), 'sub'));
    return h('section', { class: 'cs-quote' },
      h('div', { class: 'dev' }, `${S.wcar === 'SKB' ? 'SK T' : cur.car} 유선 · ${S.wtyp}`),
      h('div', { class: 'sub' },
        `${cur.benefit ? `결합: ${cur.benefit}` : '결합 안 함'} · 원스톱 ${S.onestop === 'ON' ? '적용' : '미적용'}${wx ? ` · 추가판매 ${wx}` : ''}`),
      h('div', { class: 'cs-opt' },
        h('div', { class: 'win' },
          h('span', { class: 'k' }, '월 요금'),
          h('strong', null, `${wonText(cur.total)}원`),
          h('span', { class: 'd' }, `상품 ${wonText(W.sum)} ${MINUS} 결합 ${wonText(W.disc)}${W.bunM ? ` ${MINUS} 번들 ${wonText(W.bunM)}` : ''}`)),
        h('div', null,
          h('span', { class: 'k' }, '설치비'),
          h('strong', null, `${wonText(W.inst)}원`),
          h('span', { class: 'd' }, re
            ? '재약정 — 설치비 없음'
            : W.instDc ? `표준 ${wonText(W.inst0)} ${MINUS} 인터넷+TV 할인 ${wonText(W.instDc)} (주중)` : '표준 설치비'))),
      h('div', { class: 'brk' }, rows));
  }

  /** 3사 비교 표(모바일만, 사본 tables). 줄을 누르면 그 통신사로 바뀌어요. */
  function compareBox(Q) {
    const rows = calc.compare3(D, S, Q);
    if (!rows.length) return null;
    const name = c => (calc.CARS.find(x => x[0] === c) || [c, c])[1];
    const body = h('tbody', { class: 'click' });
    for (const row of rows) {
      if (row.none) {
        const td = h('td', { class: 'sub l' }, '이 기종이 없어요');
        td.colSpan = 5;
        body.append(h('tr', { 'data-c': row.car }, h('td', { class: 'l' }, name(row.car)), td));
        continue;
      }
      // 좁은 결과판(화면 U2)에서도 옆으로 밀지 않게 통신사 아래에 요금제, 출고가 아래에 공시를 작게 둬요.
      const tr = h('tr', { 'data-c': row.car, class: row.own ? 'on' : null },
        h('td', { class: 'l' }, h('button', { type: 'button', class: 'cs-car' }, name(row.car)),
          h('span', { class: 'cs-cmp-s' }, row.planName)),
        h('td', { class: 'n' }, wonText(row.price), h('span', { class: 'cs-cmp-s' }, `공시 ${wonText(row.sup)}`)),
        h('td', { class: 'n cs-cmp-dev' }, wonText(cmpDevice(row, S).v)),
        h('td', { class: row.w === '공시' ? 'n w' : 'n' }, wonText(row.mA)),
        h('td', { class: row.w === '선약' ? 'n w' : 'n' }, wonText(row.mB)),
        h('td', { class: 'l' }, cmpVerdict(row)));
      tr.addEventListener('click', () => {
        const was = devWas();
        skMem = null;
        // 기변 손님에게 다른 통신사를 보여 주고 본래 통신사 줄로 돌아오면 유형도 기변으로 돌려놓아요(설치 전 점검 PCCONSULT-10).
        if (S.typ === 'chg' && row.car !== S.car) chgCar = S.car;
        S = calc.plan3(D, S, row);
        if (S.car === chgCar && S.typ === 'mnp') {
          S = calc.apply(D, S, 'typ', 'chg').S;
          chgCar = null;
        }
        colorFix(was);
        draw();
      });
      body.append(tr);
    }
    const th = (t, l) => h('th', { class: l ? 'l' : null }, t);
    return h('section', { class: 'cs-cmp' },
      h('h4', null, '통신사 3곳 비교 ', h('span', { class: 'sub' }, `${Q.dev.fam} ${Q.dev.cap}`)),
      h('div', { class: 'scroll' }, h('table', null,
        h('thead', null, h('tr', null,
          th('통신사', 1), th('출고가'), th('기기값'), th('공시 월납'), th('선약 월납'), th('유리', 1))),
        body)),
      h('p', { class: 'sub' },
        '기기값은 지금 고른 쪽(공시/선약)의 할부원금(현금이면 현금가)이에요. ' +
        '월납은 단말 할부금 + 요금이에요(부가·보험 빼고). 추가지원금·현금가는 위와 같게 넣었고, 제휴카드는 지금 통신사 줄에만 들어가요. ' +
        '다른 통신사는 월 요금이 가장 가까운 기본 요금제(혜택이 안 붙은 것 먼저)로 맞췄어요. 기변이면 다른 통신사는 번호이동으로 계산했어요. ' +
        '행을 누르면 그 통신사로 바뀌어요.'));
  }

  /** 머리 칸 '26.01.15 요금제 변경' → 날짜 + 작은 글. */
  function headCell(t) {
    const m = /^(\d{2}\.\d{2}\.\d{2}|날짜 없음) (.+)$/.exec(String(t));
    return m ? h('th', { class: 'n' }, m[1], h('small', null, m[2])) : h('th', { class: 'n' }, String(t));
  }

  /** 월 납부 표(변경 계획, 사본 csRender + csTot). */
  function planBox(C, wired) {
    const multi = C.head.length > 2;
    const title = wired ? '월 요금 · 개통 시 → 변경 후' : multi ? '월 납부 · 날짜별' : '월 납부 · 개통 시 → 변경 후';
    const body = h('tbody');
    for (const [t, vals, names] of C.rows) {
      const tt = t === '월 합계';
      body.append(h('tr', { class: tt ? 'tt' : null },
        h('th', { class: 'l' }, t),
        vals.map((v, i) => {
          const nm = names && names[i] != null ? names[i] : null;
          const chg = i > 0 && (v !== vals[i - 1] || nm != null);
          return h('td', { class: chg ? 'n chg' : 'n' },
            tt ? wonText(Math.max(0, v)) : csCell(v),
            nm != null ? h('span', { class: 'nm' }, csCell(nm)) : null);
        })));
    }
    const [t1, t2] = C.tot;
    const d = t1 - t2;
    const parts = [h('h4', { class: 'cs-h2' }, title)];
    if (C.warn && C.warn.length) parts.push(h('div', { class: 'cs-warn', role: 'note' }, C.warn.map(w => h('div', null, w))));
    parts.push(
      h('div', { class: 'scroll' }, h('table', { class: 'cs-plan' },
        h('thead', null, h('tr', null, h('th', { class: 'l' }, '항목'), C.head.map(headCell))),
        body)),
      h('div', { class: 'cs-tot' },
        h('div', null,
          h('span', { class: 'l' }, '월 합계'),
          h('span', { class: 'v' }, `${wonText(t1)} → `, h('strong', null, wonText(t2)), '원')),
        h('span', { class: d > 0 ? 'dl dn' : d < 0 ? 'dl up' : 'dl' },
          d > 0 ? `월 ${wonText(d)}원 줄어요` : d < 0 ? `월 ${wonText(-d)}원 늘어요` : '변동 없음')));
    if (C.dates && C.dates.length) {
      parts.push(h('div', { class: 'cs-date' }, C.dates.map(([k, ts]) => h('div', null,
        k ? [h('strong', null, k), '부터 '] : null,
        h('span', null, ts.join(' · '))))));
    }
    const ch = k => (S[k] == null ? '-' : String(S[k]));
    const untouched = wired
      ? !C.dates.length && ['chInet', 'chTv', 'chTv2', 'chComb'].every(k => ch(k) === '-') && !S.chWx
      : !S.chPlan && !(S.chOff && S.chOff.length);
    if (untouched) {
      parts.push(h('p', { class: 'sub cs-hint' }, wired
        ? '[유선 변경 시]에서 고르면 변경 후 금액이 바뀌어요.'
        : '[요금제 변경 시]·[부가서비스 변경]에서 고르면 변경 후 금액이 바뀌어요.'));
    }
    return h('section', { class: 'cs-planbox' }, parts);
  }

  /** [견적 복사](사본 copyText): 막히면 글 상자를 보이고 글을 골라 둬요. */
  function copyEstimate(text, status) {
    const done = () => {
      status.textContent = '복사했어요';
      setTimeout(() => {
        if (status.isConnected && status.textContent === '복사했어요') status.textContent = '';
      }, 2000);
    };
    const fail = () => {
      if (!status.isConnected) return;
      status.textContent = '자동 복사가 막혔어요. 아래 글을 길게 눌러(또는 Ctrl+C) 복사해 주세요';
      const old = status.parentElement.querySelector('textarea.cs-copybox');
      if (old) old.remove();
      const a = h('textarea', { class: 'cs-copybox', rows: Math.min(8, text.split('\n').length) });
      a.value = text;
      a.readOnly = true;
      status.after(a);
      a.focus();
      a.select();
    };
    try {
      navigator.clipboard.writeText(text).then(done, fail);
    } catch {
      fail();
    }
  }

  /**
   * [새 상담]: 다음 손님이라 담은 견적도 비워요(앞 손님 견적이 합계·한 번에 복사에 섞이지 않게). 하나하나는 최근 견적에 남아요.
   * 판매 접수 칸도 손님까지 비우고 접어요(판매 ② 약속 6-2).
   */
  async function newConsult() {
    if (slipBusy()) return;
    // 접수 칸에 적어 둔 것이 있으면 지우기 전에 한 번 물어요(전체 점검 UX-1). 묻는 사이 보내기 시작했으면 그만둬요.
    if (!(await slipLeaveOk('all')) || slipBusy()) return;
    // 묻는 사이 새 자료로 화면을 다시 지었으면 이 단추의 화면은 옛것이에요. 지금 보이는 화면이 비워요(2차 점검 MSEAMPC-4).
    (view || here).newConsultNow();
  }
  /** [새 상담]에서 [예]를 누른 뒤 실제로 비우는 일이에요. */
  function newConsultNow() {
    tabStore.write(CART_KEY, []);
    cartDraw();
    if (barStatus.textContent === CART_FULL) barStatus.textContent = '';
    skMem = chgCar = null;
    S = calc.apply(D, S, 'csClr').S;
    setNote('devNote', '');
    setNote('a3Note', '');
    for (const k of calc.CAPPED) setNote(NOTES[k], '');
    PB.reset();
    draw();
    slipClear('all');
    devqFocus();
  }

  /** 새 상담 · 이어서 뒤에는 단말 검색 칸에 커서를 둬요(전체 점검 2차 CONSULT-14: 손님마다 마우스로 누르지 않게). 유선이면 그대로 둬요. */
  function devqFocus() {
    if (!wraps.devq.hidden && els.devq.isConnected) els.devq.focus();
  }

  /** 지금 갈 수 있는 [이어서 …]: [[mode, 글]…]. 세컨 다음은 유선만, 견적이 없으면 없어요. */
  function nexts() {
    if (!lastQW) return [];
    return S.mode === 'm' ? [['s', '이어서 세컨 상담'], ['w', '이어서 유선 상담']]
      : S.mode === 's' ? [['w', '이어서 유선 상담']] : [];
  }

  /**
   * [이어서 …]: 지금 견적을 먼저 담고(방금 담은 것과 같으면 건너뜀) 다음 상담으로. 접수 칸은 손님만 남겨요.
   * 묶음이 꽉 찼으면 넘어가지 않고 false예요(앞 견적이 사라지지 않게, 띠에 알림). 담기가 막힌 브라우저는 그냥 넘어가요.
   */
  function goNext(next) {
    if (slipBusy()) return false;
    if (cartPut(true) === 'full') return false;
    skMem = chgCar = null;
    S = calc.nextSale(D, S, lastQW, next);
    setNote('devNote', '');
    setNote('a3Note', '');
    for (const k of calc.CAPPED) setNote(NOTES[k], '');
    draw();
    slipClear('deal');
    devqFocus();
    return true;
  }

  /** 결과 단추 줄: [새 상담] · [이어서 …]. [견적 복사]는 늘 보이는 띠에 있어요(화면 U2). */
  function buttons(QW) {
    const btn = (label, cls, onClick) => h('button', { type: 'button', class: cls || null, on: { click: onClick } }, label);
    const list = [btn('새 상담', 'ghost', newConsult)];
    // [이어서 …]는 접수 정보만 지워요: 적어 둔 접수 정보가 있으면 먼저 물어요(전체 점검 UX-1). 묻는 사이 견적이 바뀌어
    // 그 길이 없어졌으면 넘어가지 않아요.
    if (QW) {
      for (const [next, label] of nexts()) {
        list.push(btn(label, null, async () => {
          if (!(await slipLeaveOk('deal'))) return;
          // 묻는 사이 새 자료로 화면을 다시 지었으면 지금 보이는 화면이 넘어가요(2차 점검 MSEAMPC-4).
          const v = view || here;
          if (v.nexts().some(([n]) => n === next)) v.goNext(next);
        }));
      }
    }
    return h('div', { class: 'btns cs-btns' }, list);
  }

  // ---------- 늘 보이는 월 납부 띠(화면 U2): 넓으면 오른쪽 칸 위, 좁으면 화면 아래에 붙어요 ----------
  const barStatus = h('span', { class: 'sub', id: 'csCopied', role: 'status' });
  const barMain = h('div', { class: 'cs-bar-m' });
  const copyBtn = h('button', {
    type: 'button',
    class: 'primary',
    on: {
      click: () => {
        if (!lastQW) return;
        copyEstimate(copyText(), barStatus);
        remember();
      },
    },
  }, '견적 복사');
  const cartBtn = h('button', {
    type: 'button',
    on: {
      click: () => {
        if (cartPut(false) !== 'ok') return;
        barStatus.textContent = '담았어요';
        setTimeout(() => {
          if (barStatus.isConnected && barStatus.textContent === '담았어요') barStatus.textContent = '';
        }, 2000);
      },
    },
  }, '담기');
  const showBtn = h('button', { type: 'button', class: 'ghost', on: { click: () => showOpen() } }, '손님 보기');
  const bar = h('div', { class: 'cs-bar', role: 'group', 'aria-label': '월 납부' },
    barMain, h('div', { class: 'cs-bar-b' }, copyBtn, cartBtn, showBtn, barStatus));

  // ---------- [손님 보기](화면 U2): 화면을 손님 쪽으로 돌려 보여 주는 큰 글씨 ----------
  /**
   * 지금 견적을 화면 가득 크게 보여요. 진짜 모달(`<dialog>`·showModal: 맨 위 층이라 칸 담기(container)에 갇히지 않고
   * 뒤 화면은 눌리지 않아요). Esc·[닫기]로 닫고 초점은 [손님 보기]로. 새 자료가 오면 판을 다시 그려 없어져요.
   */
  function showOpen() {
    if (!lastQW || root.querySelector('.cs-show')) return;
    const v = showView(S, lastQW);
    const closeBtn = h('button', { type: 'button' }, '닫기');
    const box = h('dialog', { class: 'cs-show', 'aria-label': '손님 보기' },
      h('div', { class: 'cs-show-in' },
        h('h2', null, v.title),
        h('p', { class: 'cs-show-sub' }, v.sub),
        h('p', { class: 'cs-show-l' }, v.label),
        h('p', { class: 'cs-show-big' }, `${wonText(v.big)}원`),
        h('ul', null, v.lines.map(x => h('li', null, x))),
        closeBtn));
    // 닫히면(Esc는 브라우저가 닫아요 · [닫기]) 판에서 빼고 초점은 [손님 보기]로.
    box.addEventListener('close', () => {
      box.remove();
      if (showBtn.isConnected) showBtn.focus();
    });
    closeBtn.addEventListener('click', () => box.close());
    // 단추가 [닫기] 하나라 Tab은 그 자리에 머물러요(뒤 화면으로 초점이 새지 않게).
    box.addEventListener('keydown', e => {
      if (e.key === 'Tab') {
        e.preventDefault();
        closeBtn.focus();
      }
    });
    root.append(box);
    box.showModal();
    closeBtn.focus();
  }
  /** [견적 복사]·[담기]의 글(현금이면 ①·②에 현금가). */
  function copyText() {
    // 공시지원금을 손으로 고쳤으면 '직접 입력'이라고 적어요(전체 점검 CONSULT-15).
    return estimateClip(estimateSup(estimateSides(estimateCash(calc.estimateText(D, S, lastQW), lastQW, S.mode), lastQW, S.mode), supEdit(S, lastQW)));
  }

  // ---------- [담기] 묶음(화면 U2): 이 탭에만, 20줄까지 ----------
  const CART_FULL = '더 담을 수 없어요(20줄)';
  const cartBox = h('section', { class: 'cs-cart', 'aria-label': '담은 견적' });
  const cartMsg = h('span', { class: 'sub', role: 'status' });
  /** 담은 견적을 모두 비워요([비우기]에서 물은 뒤). */
  function cartEmpty() {
    tabStore.write(CART_KEY, []);
    if (barStatus.textContent === CART_FULL) barStatus.textContent = '';
    cartDraw();
  }
  function cartDraw() {
    clear(cartBox);
    const L = cartClean(tabStore.read(CART_KEY));
    cartBox.hidden = !L.length;
    if (!L.length) return;
    const drop = id => {
      tabStore.write(CART_KEY, cartDrop(tabStore.read(CART_KEY), id));
      if (barStatus.textContent === CART_FULL) barStatus.textContent = '';
      cartDraw();
    };
    cartBox.append(
      h('h4', null, `담은 견적 ${L.length}`),
      h('ul', null, L.map(x => h('li', null,
        h('span', { class: 't' }, x.label),
        h('span', { class: 'n' }, `월 ${wonText(x.total)}원`),
        h('button', { type: 'button', class: 'ghost', on: { click: () => drop(x.id) } }, '빼기')))),
      h('div', { class: 'cs-cart-sum' }, h('span', null, '합계'), h('strong', null, `월 ${wonText(cartTotal(L))}원`)),
      h('div', { class: 'cs-cart-b' },
        h('button', { type: 'button', on: { click: () => copyEstimate(cartText(tabStore.read(CART_KEY)), cartMsg) } }, '한 번에 복사'),
        h('button', {
          type: 'button',
          class: 'ghost',
          on: {
            // 두 줄부터는 한 번 물어요(전체 점검 2차 UX-13: [한 번에 복사] 바로 옆이에요). 한 줄은 [빼기]와 같아 바로 비워요.
            click: async () => {
              const n = cartClean(tabStore.read(CART_KEY)).length;
              if (n >= 2 && !(await askYes(`담은 견적 ${n}개를 모두 비울까요?`))) return;
              // 묻는 사이 새 자료로 화면을 다시 지었으면 지금 보이는 화면의 목록을 비워요(2차 점검 MSEAMPC-4).
              (view || here).cartEmpty();
            },
          },
        }, '비우기'),
        cartMsg));
  }
  /**
   * 지금 견적을 묶음 끝에 담아요. `sameSkip`이면 마지막 줄과 같은 글일 때 건너뛰어요([이어서]).
   * 'ok' 담음 · 'skip' 건너뜀 · 'full' 20줄이 꽉 참(묶음을 보여 줘요) · 'blocked' 저장이 막힘 · 'none' 견적 없음.
   */
  function cartPut(sameSkip) {
    if (!lastQW) return 'none';
    remember();
    const text = copyText();
    const L = cartClean(tabStore.read(CART_KEY));
    if (sameSkip && L.length && L[L.length - 1].text === text) return 'skip';
    const next = cartAdd(L, { id: newId('c'), label: calc.prodLabel(D, S), total: lastQW.cur.total, text });
    if (!next) {
      barStatus.textContent = CART_FULL;
      cartDraw();
      return 'full';
    }
    if (!tabStore.write(CART_KEY, next)) {
      barStatus.textContent = '이 브라우저는 담기를 할 수 없어요';
      return 'blocked';
    }
    cartDraw();
    return 'ok';
  }
  bar.hidden = true;
  /** 띠: 월 납부(유선은 월 요금) 금액 · 기기값(현금가/할부원금, 유선은 설치비). 견적이 없으면 숨어요. */
  function drawBar(QW) {
    bar.hidden = !QW;
    clear(barMain);
    // 복사가 막혀 보여 준 글 상자는 칸을 바꾸면 치워요(전에는 단추 줄을 다시 그리며 치웠어요).
    const box = bar.querySelector('textarea.cs-copybox');
    if (box) {
      box.remove();
      barStatus.textContent = '';
    }
    if (!QW) return;
    const wired = S.mode === 'w';
    const p = wired ? { k: '설치비', v: QW.inst } : payShow(QW.sel, QW.n);
    barMain.append(
      h('span', { class: 'cs-bar-l' }, wired ? '월 요금' : '월 납부'),
      h('strong', { class: 'cs-bar-v' }, `${wonText(QW.cur.total)}원`),
      h('span', { class: 'cs-bar-d' }, `${p.k} ${wonText(p.v)}원`));
  }

  function drawResult(QW, C) {
    clear(result);
    const wired = S.mode === 'w';
    if (!QW) {
      const dev = !wired && lastF && lastF.value.devq;
      result.append(h('p', { class: 'sub cs-empty' }, wired
        ? '인터넷·TV·추가판매 중 하나는 골라 주세요.'
        : dev ? '요금제를 골라 주세요.' : '단말을 검색해서 골라 주세요.'));
      result.append(buttons(null));
    } else {
      result.append(wired ? wiredBox(QW) : quoteBox(QW), buttons(QW));
      if (S.mode === 'm') {
        const cmp = compareBox(QW);
        if (cmp) result.append(cmp);
      }
      if (C) result.append(planBox(C, wired));
    }
    const when = asofText(D).line.replace(/ 기준$/, '');
    result.append(h('p', { class: 'foot cs-foot' }, wired
      ? `유선 상품·요금·설치비는 ${when} 기준, 결합은 [자료] 탭 관리 값 기준이에요.`
      : `단말·요금제·공시지원금·부가서비스·보험·카드는 ${when} 기준이에요. 월납은 할부 수수료 연 5.9%(원리금균등)로 계산했어요.`));
  }

  // ---------- 정보 칸: 단말 사진·색상 · 요금제 · 유선 · 카드 (사본 csRender의 csDev·h2) ----------
  const info = h('div', { class: 'cs-info', id: 'csInfo' });
  /** 이 화면에서 받은 상세. 못 받음('down')도 기억해 다시 부르기를 되풀이하지 않아요(탭을 다시 열면 다시 불러요). */
  const got = new Map();
  const asked = new Set();
  /** 상세 하나: 받았으면 값(객체·null·'down'), 받는 중이면 undefined. 처음이면 부르고 오면 정보 칸만 다시 그려요. */
  function want(kind, params) {
    const k = `${kind}|${JSON.stringify(params)}`;
    if (!asked.has(k)) {
      asked.add(k);
      detail(kind, params).then(v => {
        got.set(k, v);
        // 색을 두고 기다리던 단말의 목록이 왔어요(2차 점검 MFLOWSALE-4). 목록에 없거나 못 받았으면 이제 지우고, 지금 보이는
        // 화면을 다시 그려요. 그사이 단말·상담 종류가 바뀌었으면 색은 건드리지 않아요.
        if (colorWait && colorWait === k) {
          colorWait = '';
          const now = `device|${JSON.stringify({ car: S.car, code: S.devc })}`;
          if ((S.mode === 'm' || S.mode === 's') && now === k) {
            const keep = colorKeep(v && v !== 'down' && Array.isArray(v.colors) ? v.colors : null, S.color);
            if (keep !== S.color) {
              S.color = keep;
              (view || here).draw();
              return;
            }
          }
        }
        if (info.isConnected) {
          drawInfo();
          drawDevCard();
        }
      });
    }
    return got.get(k);
  }
  const subNote = t => h('div', { class: 'sub' }, t);

  /** 단말의 색상 목록(자료에 있으면 그것, 없으면 상세를 받아요)과 지금 색: `{ colors, loading, pk }`. */
  function devColors(dev) {
    const own = D.colorImg && Object.prototype.hasOwnProperty.call(D.colorImg, dev.code);
    let colors = own ? D.colorImg[dev.code] : null;
    let loading = false;
    if (!own) {
      const d = want('device', { car: S.car, code: dev.code });
      if (d === undefined) loading = true;
      else colors = d && d !== 'down' && Array.isArray(d.colors) ? d.colors : [];
    }
    return { colors, loading, pk: pickColor(colors, String(S.color || '').trim()) };
  }

  /** 단말: 사진 · 이름 · 통신사·유형·모델명(색상 단추는 단말 카드에 있어요, 화면 U2). */
  function devBox(Q) {
    const dev = Q.dev;
    const { loading, pk } = devColors(dev);
    const pic = pk && pk[1]
      ? imgNode(pk[1], 'dev')
      : h('div', { class: 'noimg' }, loading ? '사진 불러오는 중…' : '사진 없음');
    return h('section', { class: 'cs-dev' }, h('div', { class: 'cs-pic' }, pic),
      h('div', null,
        h('div', { class: 'dev' }, dev.name),
        h('div', { class: 'sub' }, `${Q.carName} · ${Q.typ} · ${Q.cur.code}`)));
  }

  // ---------- 단말 카드: 용량 단추 · 색상 단추(화면 U2) ----------
  const capBox = h('div', { class: 'cs-caps', role: 'group', 'aria-label': '용량' });
  const colBox = h('div', { class: 'cs-col', role: 'group', 'aria-label': '색상' });
  capBox.hidden = true;
  colBox.hidden = true;
  /** 용량 단추: 고른 요금제 · 보험 · 손으로 넣은 추가지원금 · 카드가는 그대로 두고 용량만 바꿔요(전체 점검 CONSULT-6). */
  function capPick(v) {
    const was = devWas();
    skMem = null;
    const r = capSwitch(D, S, v);
    S = r.S;
    colorFix(was);
    setNote('devNote', r.say);
    draw();
  }
  /** 단추 줄 box를 새로 그리기 전에 불러요: 커서(초점)가 그 안에 있었으면, 그린 뒤 key 값이 같은 단추에 돌려놓는 일을 줘요(설치 전 점검 PCCONSULT-11). */
  function keepFocus(box, key) {
    const at = document.activeElement;
    const v = box.contains(at) ? at.getAttribute(key) : null;
    return () => {
      const to = v === null ? null : [...box.children].find(b => b.getAttribute(key) === v);
      if (to) to.focus({ preventScroll: true });
    };
  }
  function drawDevCard() {
    const focusBack = [keepFocus(capBox, 'data-code'), keepFocus(colBox, 'data-col')];
    clear(capBox);
    clear(colBox);
    const Q = lastQW && S.mode !== 'w' ? lastQW : null;
    const caps = Q ? capsFor(D, S) : [];
    for (const c of caps) {
      capBox.append(h('button', {
        type: 'button',
        class: c.on ? 'ghost on' : 'ghost',
        'data-code': c.code,
        'aria-pressed': c.on ? 'true' : 'false',
        on: { click: () => { if (!c.on) capPick(c.v); } },
      }, c.cap));
    }
    capBox.hidden = !caps.length;
    // 눌린 색상은 고른 이름과 꼭 같은 것만이에요(사진만 첫 색상으로 대신 보여요, 전체 점검 CONSULT-1).
    const { colors } = Q && Q.dev ? devColors(Q.dev) : { colors: null };
    const col = String(S.color || '').trim();
    for (const x of colors || []) {
      const on = x[0] === col;
      colBox.append(h('button', {
        type: 'button',
        class: on ? 'ghost on' : 'ghost',
        'data-col': x[0],
        'aria-pressed': on ? 'true' : 'false',
        on: { click: () => change('color', x[0]) },
      }, x[0]));
    }
    if (colors && colors.length && !colors.some(x => x[0] === col)) {
      colBox.append(h('span', { class: 'sub cs-col-hint' }, '색상을 골라 주세요'));
    }
    colBox.hidden = !(colors && colors.length);
    for (const back of focusBack) back();
  }

  /** 요금제 기본 정보: 지금 요금제와 변경 계획의 새 요금제마다(사본 piOf). */
  function planInfoBox(Q) {
    const np1 = calc.csNewPlan(D, S, Q);
    const np2 = np1 ? calc.csNewPlan(D, S, Q, '2') : null;
    const list = [[S.plan, Q.cur.planFull, np2 || np1 ? '지금' : '요금제']];
    if (np1 && String(np1[0]) !== String(S.plan)) list.push([np1[0], np1[1], np2 ? '1차 변경 후' : '변경 후']);
    if (np2 && String(np2[0]) !== String(np1[0])) list.push([np2[0], np2[1], '2차 변경 후']);
    return h('section', { class: 'cs-pi' }, h('h4', null, '요금제 기본 정보'), list.map(([id, nm, tag]) => {
      const x = want('plan', { id: String(id) });
      let body;
      if (x === undefined) body = subNote('요금제 정보 불러오는 중…');
      else if (x === 'down') body = subNote('지금은 정보를 못 불러와요');
      else if (!x) body = subNote('요금제 정보가 없어요');
      else {
        body = [
          h('div', { class: 'pch' }, planInfoRows(x).map(([k, v]) => h('span', null, h('strong', null, k), ' ', v))),
          x.txt ? h('div', { class: 'ptx' }, String(x.txt)) : null,
        ];
      }
      return h('div', { class: 'pi' }, h('div', { class: 'pt' }, `${tag} · ${nm}`), body);
    }));
  }

  /** 유선 상품 줄 [키, 이름, 월 요금, 설치비, 속도] 찾기(자료 찾기만, 사본 wprod·wpOf). */
  function wp(k, v) {
    const part = calc.WPARTS.find(x => x[0] === k);
    const L = (D.wiredV && D.wiredV[S.wcar] && D.wiredV[S.wcar][part[1]]) || [];
    return L.find(x => String(x[0]) === String(v)) || null;
  }

  /** 인터넷·TV 상품 정보: 지금 / 변경 후(사본 csRender 유선 갈래). */
  function wiredInfoBox(W) {
    const g = k => (S[k] == null ? '-' : String(S[k]));
    const cI = g('chInet');
    const cT = g('chTv');
    const cT2 = g('chTv2');
    const i0 = wp('inet', S.inet);
    const t0 = S.tv ? wp('tv', S.tv) : null;
    const s0 = S.tv ? wp('stb', S.stb) : null;
    const v0 = S.tv2 ? wp('tv2', S.tv2) : null;
    const s20 = S.tv2 && S.stb2 ? wp('stb2', S.stb2) : null;
    const i1 = cI === '-' ? i0 : wp('inet', cI);
    const t1 = cT === '-' ? t0 : cT ? wp('tv', cT) : null;
    const s1 = t1 ? s0 : null;
    const v1 = cT2 === '-' ? v0 : cT2 ? wp('tv', cT2) : null;
    const s21 = v1 ? s20 : null;
    if (![i0, t0, s0, v0, s20, i1, t1, v1].some(Boolean)) return null;
    const it = (t, p) => {
      if (!p) return null;
      const x = want('wired', { wcar: S.wcar, key: String(p[0]) });
      const ok = x && x !== 'down';
      return h('div', { class: 'wit' },
        h('div', { class: 'wl' }, h('span', { class: 'wt' }, t), h('strong', null, p[1]),
          ok && x.ch ? h('span', { class: 'wch' }, `채널 ${x.ch}개`) : null),
        h('div', { class: 'sub' }, wiredSub(p)),
        ok && x.txt ? h('div', { class: 'ptx' }, String(x.txt))
          : x === undefined ? subNote('상품 설명 불러오는 중…')
            : x === 'down' ? subNote('지금은 정보를 못 불러와요') : null);
    };
    const blk = (tag, i, t, st, v, s2) => h('div', { class: 'pi' }, h('div', { class: 'pt' }, tag),
      it('인터넷', i), it('TV1', t), it('TV1 셋톱', st), it('TV2', v), it('TV2 셋톱', s2));
    const same = i0 === i1 && t0 === t1 && v0 === v1;
    const wn = S.wcar === 'SKB' ? 'SK T' : W.cur.car;
    return h('section', { class: 'cs-pi' }, h('h4', null, '인터넷·TV 상품 정보'),
      blk(same ? `${wn} 유선` : '지금', i0, t0, s0, v0, s20),
      same ? null : blk('변경 후', i1, t1, s1, v1, s21));
  }

  /** 카드 신청 주소 복사(주소는 링크로 열지 않아요). */
  function copyUrl(url, status) {
    const fail = () => {
      status.textContent = '복사가 막혔어요. 주소 글을 끌어 골라 복사해 주세요';
    };
    try {
      navigator.clipboard.writeText(url).then(() => {
        status.textContent = '복사했어요';
      }, fail);
    } catch {
      fail();
    }
  }

  /** 카드(카드를 골랐을 때): 그림 · 할인 · 연회비 · 결제 · 발급 · 온라인 신청 · QR · 혜택. */
  function cardBox() {
    const r = calc.cardRow(D, S);
    if (!r) return null;
    const I = calc.cardMeta(D, S, r);
    const ct = calc.cardTierNow(S, r);
    const disc = calc.cardDiscNow(D, S);
    const url = String(I.url || '');
    let https = false;
    try {
      https = new URL(url).protocol === 'https:';
    } catch {
      https = false;
    }
    const status = h('span', { class: 'sub', role: 'status' });
    const online = https
      ? [h('span', { class: 'cs-url' }, url), ' ',
        h('button', { type: 'button', class: 'ghost', on: { click: () => copyUrl(url, status) } }, '주소 복사'), ' ', status]
      : '-';
    const qrs = [[I.qr, 'qr', '발급 QR'], [I.qe, 'qe', '이벤트 응모 QR']].filter(x => x[0]).map(([img, slot, cap]) => {
      const n = imgNode(img, slot);
      n.alt = cap;
      return h('figure', null, n, h('figcaption', { class: 'sub' }, cap));
    });
    const tiers = Array.isArray(r[5]) ? r[5] : [];
    return h('section', { class: 'cs-card' },
      h('h4', null, `카드 · ${S.card}`),
      h('div', { class: 'cs-cardb' }, r[10] ? imgNode(r[10], 'card') : null,
        h('div', null, h('strong', null, String(r[1])),
          h('div', { class: 'sub' },
            `월 할인 ${wonText(disc)}원 (전월 실적 ${ct ? `${ct[0]}만 원 ` : ''}채우면)` +
            (S.card === '제휴카드' && disc ? ` · 24개월 총 ${wonText(disc * 24)}원` : '')))),
      h('div', { class: 'brk' },
        brk('연회비', I.fee || '자료 없음'),
        brk('결제 구분', I.auto),
        I.min ? brk('최소 결제 금액', `${wonText(I.min)}원`) : null,
        brk('발급 방법', r[12] || '-'),
        brk('카드 신청 전화', r[11] || '-'),
        h('span', null, '온라인 신청'), h('span', { class: 'n cs-online' }, online)),
      qrs.length ? h('div', { class: 'cs-qr' }, qrs) : null,
      h('div', { class: 'cs-ben sub' }, cardFmt(String(r[4] || '').slice(0, 700))),
      h('details', { class: 'cs-more' }, h('summary', null, '혜택 자세히 보기'),
        tiers.length ? h('ul', null, tiers.map(t => h('li', null, tierText(t)))) : null,
        h('div', { class: 'cs-ben' }, cardFmt(r[4] || ''))));
  }

  function drawInfo() {
    clear(info);
    const QW = lastQW;
    if (!QW) {
      info.append(h('p', { class: 'sub' }, '요금제 정보·상품 정보·카드가 여기에 보여요.'));
      return;
    }
    if (S.mode === 'w') {
      const b = wiredInfoBox(QW);
      if (b) info.append(b);
    } else {
      info.append(devBox(QW), planInfoBox(QW));
    }
    const c = cardBox();
    if (c) info.append(c);
  }

  // ---------- 최근 견적(화면 U2): 이 브라우저에 10개, [견적 복사]·[담기]·[이어서]가 남겨요 ----------
  const recentList = h('ul', { class: 'cs-recent' });
  const recentMsg = h('p', { class: 'sub', id: 'recentMsg', role: 'status' });
  const loadSum = h('summary', null, '');
  function loadSumDraw() {
    loadSum.textContent = `최근 견적 ${recentClean(localStore.read(RECENT_KEY)).length} · 즐겨찾기 ${favRead().length}`;
  }
  function remember() {
    if (!lastQW) return;
    localStore.write(RECENT_KEY, recentPut(localStore.read(RECENT_KEY),
      { o: snapOf(S), label: calc.prodLabel(D, S), total: lastQW.cur.total, at: Date.now() }));
    recentDraw();
  }
  function recentLoad(it) {
    // 그날 다시 부르면 고친 변경일 · 해지일도 그대로, 다른 날이면 오늘 기준으로 다시 잡아요(전체 점검 PAPER-1).
    skMem = chgCar = null;
    S = recentState(D, it.o, sameKstDay(it.at, Date.now()));
    setNote('devNote', '');
    setNote('a3Note', '');
    for (const k of calc.CAPPED) setNote(NOTES[k], '');
    // 단가표 칸도 새 상담처럼: 앞 손님에게 고른 조건 · 부가 · 공통 조건이 이 견적에 섞이지 않게(설치 전 점검 PCCONSULT-1).
    PB.reset();
    draw();
    if (!lastQW) recentMsg.textContent = S.mode === 'w' ? '그때 상품이 오늘 자료에 없어요' : '그때 단말이 오늘 자료에 없어요';
    else recentMsg.textContent = recentDiff(it.total, lastQW.cur.total) || `불러왔어요 · ${it.label}`;
  }
  function recentDraw() {
    clear(recentList);
    const L = recentClean(localStore.read(RECENT_KEY));
    if (!L.length) recentList.append(h('li', { class: 'sub' }, '[견적 복사]·[담기]를 하면 여기에 남아요(10개까지).'));
    for (const it of L) {
      const sig = JSON.stringify(it.o);
      recentList.append(h('li', null,
        h('span', { class: 't' }, it.label),
        h('span', { class: 'n' }, `월 ${wonText(it.total)}원`),
        h('div', { class: 'cs-recent-b' },
          h('span', { class: 'sub' }, fmtKst(it.at)),
          h('button', { type: 'button', class: 'ghost', on: { click: () => recentLoad(it) } }, '불러오기'),
          h('button', {
            type: 'button',
            class: 'ghost',
            on: {
              click: () => {
                localStore.write(RECENT_KEY, recentClean(localStore.read(RECENT_KEY)).filter(x => JSON.stringify(x.o) !== sig));
                recentDraw();
              },
            },
          }, '지우기'))));
    }
    loadSumDraw();
  }

  // ---------- 즐겨찾기(사본 hold의 즐겨찾기 쪽만: 상품 구성만, 이 브라우저에만) ----------
  const favName = h('input', {
    type: 'text', id: 'favName', placeholder: '즐겨찾기 이름 (비우면 자동)', maxlength: 40,
    autocomplete: 'off', 'aria-label': '즐겨찾기 이름',
  });
  const favMsg = h('p', { class: 'sub', id: 'favMsg', role: 'status' });
  const favList = h('ul', { class: 'cs-favs' });
  function favDraw() {
    clear(favList);
    const L = favRead();
    if (!L.length) favList.append(h('li', { class: 'sub' }, '저장한 즐겨찾기가 없어요.'));
    for (const f of L) {
      favList.append(h('li', null,
        h('span', { class: 't' }, f.name),
        h('button', {
          type: 'button',
          class: 'ghost',
          on: {
            click: () => {
              // 앞 손님 값(현금가 · 추가지원금 · 변경 계획 · 결합 · 색상) 위에 얹지 않고 새 상담에 불러와요(전체 점검 CONSULT-4).
              skMem = chgCar = null;
              S = favState(D, S, f.o);
              setNote('devNote', '');
              setNote('a3Note', '');
              for (const k of calc.CAPPED) setNote(NOTES[k], '');
              // 단가표 칸의 조건 · 부가 · 공통 조건도 앞 손님 것을 버려요(설치 전 점검 PCCONSULT-1).
              PB.reset();
              draw();
              // 저장한 요금제가 오늘 자료에 없어 다른 요금제로 열렸으면 그렇게 알려요(설치 전 점검 PCCONSULT-4).
              favMsg.textContent = `즐겨찾기 불러옴 · ${f.name}${favPlanNote(f.o, S, lastQW && lastQW.cur.plan)}`;
            },
          },
        }, '불러오기'),
        h('button', {
          type: 'button',
          class: 'ghost',
          on: {
            // 이름 붙여 둔 즐겨찾기는 지우면 되살릴 수 없어 한 번 물어요(전체 점검 2차 UX-13: [불러오기] 바로 옆이라 잘못 누르기 쉬워요).
            click: async () => {
              if (!(await askYes(`즐겨찾기 '${f.name}'을(를) 지울까요?`))) return;
              favWrite(favDrop(favRead(), f.id));
              favDraw();
              favMsg.textContent = `즐겨찾기 지움 · ${f.name}`;
            },
          },
        }, '삭제')));
    }
    loadSumDraw();
  }
  function favSave() {
    if (!lastQW) {
      favMsg.textContent = '즐겨찾기로 둘 상품(단말·요금제 또는 유선 상품)을 먼저 골라 주세요';
      return;
    }
    const name = favName.value.trim() || calc.prodLabel(D, S);
    const id = `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    if (!favWrite(favPut(favRead(), name, calc.favPick(S), id))) {
      favMsg.textContent = '이 브라우저는 즐겨찾기를 저장할 수 없어요';
      return;
    }
    favName.value = '';
    favDraw();
    favMsg.textContent = `즐겨찾기 저장 · ${name}`;
  }
  favName.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      favSave();
    }
  });
  const favBox = h('section', { class: 'cs-fav', 'aria-label': '즐겨찾기' },
    h('h4', null, '즐겨찾기'),
    h('div', { class: 'cs-favrow' }, favName,
      h('button', { type: 'button', on: { click: favSave } }, '즐겨찾기 저장')),
    favMsg,
    favList,
    h('p', { class: 'sub' }, '즐겨찾기는 상품 구성만 저장해요(고객 정보 X). 이 브라우저에만 남아요.'));
  favDraw();
  // 불러오기 카드: 입력 칸 맨 위, 처음엔 접혀 있어요.
  const loadBox = h('details', { class: 'cs-load' }, loadSum,
    h('div', { class: 'cs-load-b' },
      h('section', { class: 'cs-recent-s', 'aria-label': '최근 견적' }, h('h4', null, '최근 견적'), recentList, recentMsg),
      favBox));
  recentDraw();
  cartDraw();

  /**
   * 묶음 카드: 안 칸이 모두 숨었으면 카드도 숨겨요('부가서비스 변경'은 모드로). 보이는 카드에 1부터 번호를 다시 매기고,
   * 접는 묶음(FOLD)은 쓰지 않던 묶음을 쓰기 시작한 때(처음 그릴 때 포함)에만 열어요. 사람이 닫은 것은 다시 열지 않아요.
   */
  const usedBefore = new Map();
  function syncSets() {
    let n = 0;
    for (const fs of fieldsets) {
      const kids = [...fs.querySelectorAll('.cs-f')];
      if (fs.dataset.m) fs.hidden = !fs.dataset.m.includes(S.mode);
      else fs.hidden = kids.length > 0 && kids.every(k => k.hidden);
      if (fs.tagName === 'DETAILS') {
        const used = groupUsed(fs.dataset.g, S);
        if (used && !usedBefore.get(fs)) fs.open = true;
        usedBefore.set(fs, used);
      }
      fs.querySelector('.cs-fsh .num').textContent = fs.hidden ? '' : String(++n);
    }
  }

  /** 바뀐 뒤 한 번(약속 5-2의 차례): 금액 → 변경 계획 → 칸 상태 → 칸 맞추기 → 결과. */
  function draw() {
    const today = kstDate();
    const wired = S.mode === 'w';
    const QW = wired ? calc.quoteWired(D, S) : calc.quote(D, S);
    const C = wired ? calc.consultWired(D, S, QW, today) : calc.consult(D, S, QW, today);
    const F = calc.form(D, S, QW, today);
    lastF = F;
    lastQW = QW;
    syncFields(F);
    // 손으로 넣은 추가지원금이 '출고가 − 공시지원금'을 넘어 다 들어가지 않았으면 칸 아래에 알려요(전체 점검 CALC-3).
    const cut = extCut(S, QW);
    if (cut) setNote('extNote', cut);
    else if (extCutOn) setNote('extNote', '');
    extCutOn = !!cut;
    // 할부 선납이 남은 금액보다 크면 칸 아래에 알려요(전체 점검 2차 CALC-10). 공시/선약을 바꿔 다 들어가게 되면 지워요.
    const preCut = wired ? '' : calc.preSay(D, S, QW);
    if (preCut) setNote('preNote', preCut);
    else if (preCutOn) setNote('preNote', '');
    preCutOn = !!preCut;
    if (els.devq !== document.activeElement) devqApplied = els.devq.value;
    syncSets();
    drawResult(QW, C);
    PB.update(boxInput(D, S, QW));
    drawBar(QW);
    drawInfo();
    drawDevCard();
    slipSaleChanged();
  }

  // ---------- 짜기 ----------
  const form = h('form', { class: 'cs-form', autocomplete: 'off' }, loadBox);
  form.addEventListener('submit', e => e.preventDefault());
  for (const g of CARD_ORDER) {
    const hd = [h('span', { class: 'num' }, ''), h('span', { class: 't' }, CARD_TITLE[g] || g)];
    const body = h('div', { class: 'cs-fsb' });
    if (g === '부가서비스 변경') body.append(chAddBox, chAddNote);
    for (const f of FIELDS.filter(x => x.group === g)) {
      body.append(field(f));
      if (f.id === 'devq') body.append(capBox, colBox);
    }
    const card = FOLD.includes(g)
      ? h('details', { class: 'cs-fs', 'data-g': g }, h('summary', { class: 'cs-fsh' }, hd), body)
      : h('fieldset', { class: 'cs-fs', 'data-g': g }, h('legend', { class: 'cs-fsh' }, hd), body);
    if (g === '부가서비스 변경') card.dataset.m = 'ms';
    form.append(card);
  }
  fieldsets = [...form.querySelectorAll('.cs-fs')];

  const detailBox = h('section', { class: 'cs-detail', 'aria-label': '자세히' }, h('h3', null, '자세히'), info);
  root.append(head, h('div', { class: 'consult' }, form, h('div', { class: 'cs-side' }, bar, cartBox, result, PB.el, detailBox)));
  // 판매 ② 접수 칸: 상담 아래로 이어져요(설계 5-2). 보낼 sale은 그때의 견적이에요.
  // 판매 ④ 설계 5-6: 접수 몸의 price · 확인 한 장의 단가표 줄은 단가표 칸에서 받아요.
  root.append(slipPanel(ctx, () => slipSaleOf(D, S, lastQW, lastQW), {
    nexts, goNext, newConsult, formsInput,
    price: () => PB.sum(),
    priceRegion: placeId => PB.storeRegion(placeId),
    priceAgency: () => PB.redraw(),
    // 공시지원금을 손으로 고쳐 공시로 파는 접수면 { auto, now }(전체 점검 CONSULT-15 · CALC-5).
    supEdit: () => (S.dc === '공시' ? supEdit(S, lastQW) : null),
    // 유선 추가판매 글: 접수 몸에 칸이 없어 특이사항 맨 앞에 붙여 보내요(설치 전 점검 PCSLIP-2).
    wextra: () => (lastQW && lastQW.cur && lastQW.cur.wextra) || '',
    // 지금 적힌 변경판매 · 추가판매 글: 판매구분을 바꿔 안 보이는 칸도 줘요(접수할 때 담아 두고 다음 손님 때 forget으로 돌아와요).
    words: () => wordsOf(S),
    // 접수가 들어갔거나 다음 손님이에요([새 손님 접수] · 30분 지우기): 앞 손님이 기변이었다는 기억 · 판매구분 되돌리기를 버려요. 앞 손님 접수 때의
    // 약속 글이 칸에 그대로면 비우고, 접수 칸에 보일 알림 줄을 돌려줘요(설치 전 점검 PCCONSULT-10 · HANDSELL-2 다시 검토).
    forget: words => {
      skMem = chgCar = null;
      const left = wordsLeft(S, words);
      if (!left) return '';
      Object.assign(S, left.blank);
      // 커서가 있는 글 칸은 그리기가 건드리지 않아서 여기서 비워요.
      for (const id of left.ids) els[id].value = '';
      draw();
      return left.note;
    },
  }));
  /**
   * 판매 ③ 서식지 값의 바탕(지금 견적): {mode, cur, S, D, planRow, card, dev}. 판매구분 기타·유선 기타면 {etc: true},
   * 견적이 없으면 null. 카드는 고른 카드가 있을 때만 {kind, name, amt, disc, tier}.
   */
  function formsInput() {
    if (S.mode === 'x' || (S.mode === 'w' && S.wcar === 'ETC')) return { etc: true };
    if (!lastQW || !lastQW.cur) return null;
    const wired = S.mode === 'w';
    const C = (D && D.car && D.car[S.car]) || {};
    const planRow = wired ? null : (C.plans || []).find(p => p[0] === S.plan) || null;
    const r = wired ? null : calc.cardRow(D, S);
    const tier = r ? calc.cardTierNow(S, r) : null;
    const card = r && S.card && S.card !== '없음'
      ? { kind: S.card, name: r[1], amt: lastQW.cur.cardAmt, disc: calc.cardDiscNow(D, S), tier: tier ? tier[0] : null }
      : null;
    const grp = calc.GRP[S.mode] || calc.GRP.m;
    const dl = wired ? null : (C.list || []).find(d => d.code === S.devc && grp.includes(d.grp));
    return { mode: S.mode, cur: lastQW.cur, S, D, planRow, card, dev: dl ? { maker: dl.maker, grp: dl.grp, code: dl.code } : null };
  }
  /** 칸에만 있고 상담 상태(S)에는 없는, 치다 만 글(단말 · 부가3 찾기, 즐겨찾기 이름). 그런 글이 아니면 null. */
  function half(el) {
    if (el === favName) return el.value || null;
    if (el !== els.devq && el !== els.a3) return null;
    const v = lastF ? lastF.value[el.id] : null;
    return el.value === (v === undefined || v === null ? '' : String(v)) ? null : el.value;
  }
  /**
   * 확인이 끝났는데 자료가 그대로일 때: 머리 줄을 새로 쓰고, 서버에 닿으면 못 받은 상세('down')·사진을 잊어 다시 불러요
   * (서버는 실패를 기억하지 않아요, 약속 5-6).
   */
  function status() {
    staleDraw();
    errRefresh();
    if (sales.lastError) return;
    let again = forgetDownImgs();
    for (const [k, v] of got) {
      if (v === 'down') {
        got.delete(k);
        asked.delete(k);
        again = true;
      }
    }
    if (again && info.isConnected) drawInfo();
  }

  // 묻는 창을 띄운 단추는 [예] 뒤의 일을 지금 보이는 화면(view)에 시켜요(2차 점검 MSEAMPC-4). 그래서 그 일들도 내놔요.
  const here = { draw, status, newConsultNow, nexts, goNext, cartEmpty, half };
  return here;
}
