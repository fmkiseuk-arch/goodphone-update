// [상담] 화면(판매 ① 계획 3D). PC [상담] 탭(3C)과 같은 바이트의 계산 파일·글 도우미·입력 칸 표만 보고 폰 모양으로
// 한 줄로 쌓아 그려요(계산·자동 값 규칙을 다시 쓰지 않아요). 입력 칸은 처음 한 번 만들고 바뀔 때마다 값만 바꿔 끼워요:
// 손가락이 있는 칸은 건드리지 않아요. 자료·사람이 준 글(단말·요금제·카드·부가 이름)은 모두 h(…)의 글 마디로만 넣어요.
import { call, scanner } from './api.js';
import { $, h, fill, show, showing, when, confirmOnce } from './dom.js';
import * as calc from './sales-calc.js';
import {
  asofText, needCheck, salesErrorText, todayKst, wonText, cmpVerdict, csCell, estimateClip,
  planInfoRows, wiredSub, pickColor, cardFmt, tierText, favPut, favDrop, changedText, favPlanNote, estimateCash, estimateSides, estimateSup,
} from './sales-text.js';
import { FIELDS, PLAIN, GROUPS, NOTES, ERR_NOTES } from './consult-fields.js';
// PC [상담](화면 U2)과 같은 바이트의 덧 규칙: 누름 단추 · 용량 단추 · 기기값 글 · 오늘 자료 아님(화면 U4).
import {
  SEG_IDS, segOk, capsFor, payShow, staleText, snapOf, recentClean, recentPut, recentDiff, recentState,
  cartClean, cartAdd, cartDrop, cartTotal, cartText, optGroups,
  capSwitch, colorKeep, a3All, a3Pick, a3Items, a3Label, favState, extCut, supEdit, sameKstDay, skSwitch, groupUsed,
} from './consult-extra.js';
// 판매 ② [상담] 아래 접수 칸(계획 D Task 3): PC와 같은 바이트의 칸 표(slip-fields.js)와 PC view-slip.js와 같은 규칙.
import { saleOf as slipSaleOf, wordsLeft, wordsOf } from './slip-fields.js';
import { slipPanel, slipClear, slipSaleChanged, slipAlive, slipBusy, slipAgency, slipLeaveOk } from './slip.js';
// 판매 ④ 단가표 칸(계획 C): PC와 같은 바이트의 칸(price-box.js) · 계산(price-calc.js). 받기만 앱 price-data.js(inv_price).
import { priceBox, boxInput } from './price-box.js';

/** 앱이 켜져 있는 동안 이어지는 상태(다른 화면에 갔다 와도). 앱을 다시 켜면 새 상담이에요. */
let D = null;
let S = null;
/** 화면이 가진 자료 판·관리 값 판(Rust는 다를 때만 큰 값을 줘요). */
let id = null;
let rev = null;
let snap = null;
let values = null;
let checkedAt = 0;
let lastError = null;
/** 지금 그려 둔 화면 한 벌(D가 바뀌면 다시 만들어요). */
let ui = null;
/** main.js의 app(지금 상태 app.status.me로 직원·개통실·공용 폰을 나눠요). */
let appRef = null;
let syncing = null;
/** 새 자료 알림 글(다음에 화면을 새로 만들 때 한 번 보여요). */
let banner = '';
/**
 * 색상 목록이 오기를 기다리는 단말의 상세 열쇠(`device|{car,code}`), 없으면 ''(2차 점검 MFLOWSALE-4, PC와 같은 규칙). 같은 기종의
 * 다른 용량 · 통신사로 바꿨는데 그 목록을 아직 모르면 고른 색을 두고, 목록이 오면 그때 있는지 봐요. 화면을 다시 지어도 남아요.
 */
let colorWait = '';
/**
 * 판매 ④ 단가표 칸(설계 5-5): 상담 상태처럼 화면 한 벌을 다시 만들어도 그대로 두어요. 판매사가 본 판을 [새로 보기] ·
 * [새 상담] · 앱을 다시 켤 때까지 지켜요(계획 C Review Focus 3).
 */
let PB = null;
/**
 * 사람 열쇠로 들어온 폰인지. 공용 폰(사람 없음)은 서버가 단가표를 주지 않아요(need_person): 칸을 숨기고 묻지 않아요
 * (못 받음 줄 · 30초마다 헛 요청이 되지 않게, 마지막 점검 2). 접수 칸이 '공용 폰에서는 접수할 수 없어요' 줄을 보여요.
 */
const hasPerson = () => !!(appRef && appRef.status && appRef.status.me && appRef.status.me.person);

/** 최근 견적(이 폰 localStorage, 10개)·[담기] 묶음(sessionStorage, 앱이 켜져 있는 동안). 열쇠 이름은 PC와 같아요(화면 U4). */
const RECENT_KEY = 'gp_sales_recent';
const CART_KEY = 'gp_sales_cart';
/**
 * 저장소 읽기·쓰기: 막히면(꽉 참·막힌 저장소) 읽기는 빈 목록, 쓰기는 false예요. 손님 정보는 넣지 않아요
 * (상담 칸 값·이름·월 납부·때·견적 글만).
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
const newId = (p) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** 즐겨찾기(상품 구성만, 이 폰에만 — Rust가 `sales/fav.json`에 둬요). 처음 그릴 때 한 번 읽어요. */
let favs = null;
let favsLoading = null;
const cleanFavs = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x.name === 'string' && x.o && typeof x.o === 'object') : []);
function loadFavs() {
  if (favs) return Promise.resolve(favs);
  if (!favsLoading) {
    favsLoading = call('inv_sales_favs').then(
      (v) => {
        favs = cleanFavs(v);
        return favs;
      },
      () => {
        favsLoading = null;
        return null;
      },
    );
  }
  return favsLoading;
}

/**
 * 상세(요금제·단말·유선): 앱이 켜져 있는 동안만 기억해요(폰에 두지 않아요). 같은 것을 동시에 부르면 한 번만 불러요.
 * 못 받으면(`sales_detail_down`·`offline`·`not_json` 등) `'down'`이고 기억하지 않아요(다음에 화면을 열 때 다시 불러요).
 */
const details = new Map();
function detailOf(kind, params) {
  const key = `${kind}|${Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&')}`;
  let p = details.get(key);
  if (!p) {
    p = call('inv_sales_detail', { kind, params }).then(
      (v) => (v === undefined ? null : v),
      () => {
        details.delete(key);
        return 'down';
      },
    );
    details.set(key, p);
  }
  return p;
}

/** 그림: 번호 → data 주소(그림이 없으면 null, 못 받으면 'down' — 'down'은 기억하지 않아요). */
const IMG_RE = /^[0-9a-f]{64}$/;
const imgs = new Map();
function imgUrl(img) {
  let p = imgs.get(img);
  if (!p) {
    p = call('inv_sales_img', { img }).then(
      (u) => (typeof u === 'string' && u.startsWith('data:image/') ? u : null),
      () => {
        imgs.delete(img);
        return 'down';
      },
    );
    imgs.set(img, p);
  }
  return p;
}

/**
 * 그림 마디(약속 1-5): `(번호, 자리)`마다 `<img>` 하나를 만들어 두고 다시 그릴 때 그 마디를 옮겨 붙여요(다시 받거나 다시
 * 풀지 않게). 자리는 dev·card·qr·qe. 300개가 넘으면 처음 넣은 것부터 버려요. 그림이 없거나 못 받으면 숨겨요.
 */
const NODE_MAX = 300;
const imgNodes = new Map();
function imgNode(img, slot) {
  const key = `${img}|${slot}`;
  const had = imgNodes.get(key);
  if (had) return had;
  const node = h('img', { alt: '', 'data-img': String(img) });
  node.hidden = true;
  if (IMG_RE.test(String(img))) {
    imgUrl(String(img)).then((u) => {
      if (u === 'down') node.dataset.down = '1';
      else if (u) {
        node.src = u;
        node.hidden = false;
      }
    });
  }
  imgNodes.set(key, node);
  if (imgNodes.size > NODE_MAX) imgNodes.delete(imgNodes.keys().next().value);
  return node;
}
/** 못 받은 그림 마디를 버려요(다음에 그릴 때 다시 불러요). 화면을 열 때·[다시 확인] 때만. */
function retryImgs() {
  for (const [k, n] of imgNodes) if (n.dataset.down) imgNodes.delete(k);
}

/** 접어 두는 묶음(정한 것). 나머지는 펼쳐요. */
const FOLDED = new Set(['요금제 변경 시', '부가서비스 변경', '유선 변경 시']);
const LIST_MAX = 150;
/** 날짜 칸이 받는 가장 늦은 날(연도 네 자리). */
const DATE_MAX = '9999-12-31';
const TEXT_KINDS = new Set(['text', 'money', 'search', 'date', 'readonly']);

/** 칸 아래 목록(단말 검색·부가3). 하나만 열려요. */
let openList = null;
function closeList() {
  if (openList) {
    openList.hidden = true;
    openList.replaceChildren();
    openList = null;
  }
}
document.addEventListener('pointerdown', (e) => {
  if (openList && !openList.parentElement.contains(e.target)) closeList();
});

/**
 * 자료·관리 값 확인(Rust `inv_sales_sync`). 새 `snap`·`values`가 오면 기억한 것과 합쳐 `prepare`하고 같은 상담으로
 * 다시 맞춰요(`settle`). 실패해도 가진 자료로 계속 계산해요.
 */
function sync() {
  if (syncing) return syncing;
  syncing = (async () => {
    let r;
    try {
      r = await call('inv_sales_sync', { haveId: id, haveRev: rev });
    } catch (e) {
      r = { error: e };
    }
    r = r || {};
    checkedAt = Date.now();
    lastError = r.error || null;
    let fresh = false;
    if (r.snap) {
      snap = r.snap;
      id = r.id;
      fresh = true;
    }
    if (r.values) {
      values = r.values;
      rev = r.rev;
      fresh = true;
    }
    const old = D;
    const before = S ? { ...S } : null;
    if (fresh && snap) {
      D = calc.prepare(snap, values);
      S = calc.settle(D, S || calc.newState());
      // 보던 자료가 바뀌었으면 알려요. before는 settle 앞(없어진 단말을 settle이 비워서).
      if (old) banner = changedText(old, D, before, S);
    }
    return { changed: fresh && !!snap, old, before };
  })().finally(() => {
    syncing = null;
  });
  return syncing;
}

/**
 * 폰에 둔 자료로 먼저 맞춰요(Rust `inv_sales_stored`: 인터넷·받기를 기다리지 않아요). 처음 열 때 받기가 늦어도 빈 화면으로
 * 기다리지 않게(마지막 점검 B1). 확인한 때(`checkedAt`)는 그대로라 바로 뒤에 확인해요. 못 읽거나 자료가 이상하면 그냥 받기를 기다려요.
 */
async function loadStored() {
  let r = null;
  try {
    r = await call('inv_sales_stored');
  } catch {
    r = null;
  }
  if (D || !r || !r.snap) return;
  try {
    const nextD = calc.prepare(r.snap, r.values || null);
    snap = r.snap;
    id = r.id;
    values = r.values || null;
    rev = r.values ? r.rev : null;
    D = nextD;
    S = calc.settle(D, S || calc.newState());
  } catch {
    // 폰에 둔 자료가 깨졌으면 받기에 맡겨요(받기는 have 없이 다시 받아요).
  }
}

/** 화면을 지금 자료로: 자료가 없으면 까닭 글만, 자료가 바뀌었으면 새로 만들고, 아니면 알림 줄만 고쳐요. */
function render() {
  const root = $('consult-root');
  if (!D) {
    ui = null;
    $('consult-band').hidden = true;
    fill(root, h('div', { class: 'cs-nodata' },
      h('p', { class: 'error' }, salesErrorText(lastError, false, null)),
      h('button', {
        type: 'button',
        onclick: async () => {
          await sync();
          render();
        },
      }, '다시 확인')));
    return;
  }
  retryImgs();
  if (!ui || ui.D !== D) {
    fill(root);
    ui = build(root, D, banner);
    banner = '';
  } else ui.retry();
  ui.notice();
  ui.draw();
}

/**
 * 지금 상담(고른 단말 · 요금제 · 손으로 넣은 금액 · [변경판매] 글)과 담은 견적을 앱을 새로 켠 것처럼 비워요. main.js가 로그아웃(손으로 · 저절로) ·
 * 로그인 때 불러요: 폰을 넘겨받은 사람이 [상담]을 열면 앞 사람 견적이 아니라 새 상담이에요(PC consultClear · cartClear와 같게, LEFT-10).
 * 단가표 칸은 [새 상담]처럼 손으로 고른 것만 버려요. 최근 견적 · 즐겨찾기(이 폰)는 그대로예요(설계).
 */
export function consultClear() {
  tabStore.write(CART_KEY, []);
  S = D ? calc.settle(D, calc.newState()) : null;
  colorWait = '';
  if (PB) PB.reset();
  ui = null;
  fill($('consult-root'));
  $('consult-band').hidden = true;
}

/** [상담]을 열어요. 앞 확인에서 60초가 지났으면 먼저 확인해요. */
export async function openConsult() {
  show('inv-consult');
  if (D && !ui) render(); // 로그아웃하며 비웠어요: 확인을 기다리지 않고 처음 상태부터 그려요
  if (!D) {
    await loadStored();
    if (D) render();
    else {
      ui = null;
      $('consult-band').hidden = true;
      fill($('consult-root'), h('p', { class: 'muted cs-loading', role: 'status' }, '자료를 확인하는 중이에요…'));
    }
  }
  if (!D || needCheck(checkedAt, Date.now())) await sync();
  render();
  // [상담]이 다시 보이면 새 단가표가 있는지만 봐요(본 판은 그대로).
  if (PB) PB.check();
}

/** 앱이 다시 앞으로 왔을 때(main.js visibilitychange): 상담 화면이 보이고 앞 확인에서 60초가 지났으면 확인해요. */
export function recheck() {
  if (showing() !== 'inv-consult') return null;
  // 단가표 칸은 60초 규칙 없이 새 판이 있는지만 봐요(같은 판이면 서버가 판을 다시 보내지 않아요, 겹쳐 묻지 않게는 칸이 지켜요).
  if (PB) PB.check();
  if (!needCheck(checkedAt, Date.now())) return null;
  return sync().then(render);
}

export function initConsult(app) {
  appRef = app;
  $('btn-consult').addEventListener('click', () => app.consult());
  // 사람이 [상담]을 만지면(누름·입력) 접수 칸의 30분 지우기를 미뤄요(켜 둔 화면의 1분 확인은 치지 않아요).
  for (const t of ['click', 'input', 'change']) $('consult-root').addEventListener(t, slipAlive);
  // 아래 띠의 [견적 복사](화면 U4): 지금 그려 둔 화면 한 벌의 견적을 복사해요.
  $('btn-band-copy').addEventListener('click', () => {
    if (ui) ui.copy();
  });
  // 상담 화면이 보이는 동안 30초마다: 앞 확인에서 60초가 지났으면 확인해요(켜 둔 폰도 1분쯤마다 새 자료를 알아요).
  setInterval(() => {
    if (document.visibilityState !== 'hidden') recheck();
  }, 30_000);
}

/**
 * 화면 한 벌(정한 배치): 기준 줄·알림 → 입력 묶음 → 견적 칸 → 월 납부 표 → 3사 비교 → 정보 → 즐겨찾기 → 단추 줄,
 * 맨 아래 월 합계 띠. bannerText가 있으면 기준 줄 아래 새 자료 띠(닫기 단추).
 */
function build(root, D, bannerText) {
  // 대리점은 접수 칸에서 골라요(추가 조건 · 대리점 공통 조건). 칸에서 고른 것을 바꾸면 접수 칸이 확인 한 장을 닫아요.
  if (!PB) PB = priceBox({ agency: slipAgency, onChange: () => slipSaleChanged(true) });
  const els = {};
  const wraps = {};
  const notes = {};
  const sigs = {};
  const segs = {};
  const segSigs = {};
  const groups = [];
  let lastF = null;
  let devqApplied = null;
  /** 추가지원금 칸 아래에 '다 들어가지 않았어요' 안내를 띄워 뒀는지(전체 점검 CALC-3). */
  let extCutOn = false;
  /** 선납 칸 아래에 '남은 금액까지만 들어가요' 안내를 띄워 뒀는지(전체 점검 2차 CALC-10). */
  let preCutOn = false;
  /**
   * 판매구분을 바꾸기 바로 전 상담(전체 점검 2차 CONSULT-7, PC와 같은 규칙): 잘못 눌렀다가 바로 돌아오면 그대로 되살려요.
   * 다른 칸을 바꾸거나 새 상담 · 이어서 · 불러오기 · 3사 비교 줄 · 용량 단추로 상담이 바뀌거나 손님이 바뀔 수 있으면(forget) 버려요.
   */
  let skMem = null;
  /**
   * 기변 상담에서 3사 비교 카드로 다른 통신사를 보러 나온 처음 통신사, 없으면 null(설치 전 점검 PCCONSULT-10). 계산 파일이 나갈 때 유형을
   * 이동으로 바꾸니(전체 점검 CONSULT-3), 카드로 그 통신사에 돌아오면 기변으로 되돌려요. 거기서 요금제 · 보험 · 색상 · 용량을 바꿔 보는 것은
   * 견주는 중이라 그대로 기억해요. 판매구분 · 통신사 · 유형 · 단말을 손으로 바꾸거나 새 상담 · 이어서 · 불러오기거나 손님이 바뀔 수 있으면(forget) 버려요.
   */
  let chgCar = null;

  // ---------- 기준 줄 · [다시 확인] · 알림 ----------
  const asof = asofText(D);
  const checkMsg = h('span', { class: 'small muted', id: 'cs-check', role: 'status' });
  const errLine = h('p', { class: 'error cs-err', role: 'status' });
  errLine.hidden = true;
  // 자료 기준 날짜가 한국 오늘이 아니면 노란 줄(화면 U4, 앱은 날짜만). 켜 둔 채 날이 바뀌어도 그릴 때마다 다시 재요.
  const staleLine = h('p', { class: 'notice cs-stale', role: 'status' });
  staleLine.hidden = true;
  const head = h('div', { class: 'cs-head' },
    h('div', { class: 'cs-asof-row' },
      h('span', { class: 'cs-asof' }, asof.line),
      h('button', {
        type: 'button',
        class: 'cs-again',
        onclick: async () => {
          checkMsg.textContent = '';
          const r = await sync();
          render();
          if (r.changed || !checkMsg.isConnected) return;
          checkMsg.textContent = lastError ? salesErrorText(lastError, true, D) : '자료가 그대로예요';
        },
      }, '다시 확인')),
    checkMsg,
    bannerText
      ? h('div', { class: 'cs-banner', role: 'status' }, h('span', null, bannerText),
        h('button', { type: 'button', class: 'ghost', onclick: (e) => e.currentTarget.parentElement.remove() }, '닫기'))
      : null,
    staleLine,
    asof.notes.map((n) => {
      // 서버가 한 줄로 묶은 알림(최종 점검 SRVSALES-1, PC와 같은 규칙)은 줄바꿈 앞만 보이고, 뒤(단말 코드)는 눌러서 펼쳐요.
      const [t, ...more] = n.split('\n');
      return more.length ? h('details', { class: 'cs-asof-note small' }, h('summary', null, t), more.map((x) => h('p', null, x)))
        : h('p', { class: 'cs-asof-note small' }, t);
    }),
    errLine);

  function notice() {
    const t = lastError ? salesErrorText(lastError, true, D) : '';
    errLine.textContent = t;
    errLine.hidden = !t;
    const st = staleText(D, Date.now());
    staleLine.textContent = st;
    staleLine.hidden = !st;
  }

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
   * (전체 점검 CONSULT-1: 없는 색상 이름이 접수로 가지 않게). 유선은 이 칸에 연계 모델명이 있어 건드리지 않아요.
   */
  function colorFix(was) {
    if (S.mode !== 'm' && S.mode !== 's') return;
    if (S.devc === was.devc && S.car === was.car) return;
    colorWait = '';
    const list = S.devc ? knownColors(S.devc) : null;
    // 같은 기종의 다른 용량(용량 단추) · 다른 통신사(3사 비교 카드)인데 새 단말의 색상 목록을 아직 모르면 고른 색을 두고
    // 목록이 오면 다시 봐요(누를 때마다 색이 지워지지 않게). 목록에 없거나 못 받으면 그때 지워요.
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
      return C && Array.isArray(C.list) ? C.list.find((d) => d && d.code === code) : null;
    };
    const a = find(was.car, was.devc);
    const b = find(S.car, S.devc);
    return !!(a && b && a.fam && a.fam === b.fam);
  }
  /** 칸 하나가 바뀜. 계산 파일이 준 안내 글(없으면 빈 글)을 돌려줘요. */
  function change(fid, value) {
    if (['sk', 'car', 'typ', 'devq'].includes(fid)) chgCar = null;
    if (PLAIN.includes(fid)) {
      skMem = null;
      S[fid] = fid === 'inetXFee' || fid === 'tvXFee' ? calc.wonSet(value) : value;
    } else {
      const was = devWas();
      const r = fid === 'sk' ? skSwitch(D, S, skMem, value) : calc.apply(D, S, fid, value);
      skMem = fid === 'sk' ? r.mem : null;
      S = r.S;
      // 되살린 상담은 색상도 누르기 전 그대로예요(색상 목록을 아직 몰라도 지우지 않아요).
      if (!r.back) colorFix(was);
      if (calc.CAPPED.has(fid)) setNote(NOTES[fid], r.say);
      else if (fid === 'devq' || (r.say && fid !== 'supX')) setNote('devNote', r.say);
      draw();
      // 여덟 자리를 넘는 공시지원금은 받지 않아요: 그 칸 아래에 알려요(2차 점검 MFLOWSALE-6). 그리면서 쓴 글보다 먼저예요.
      if (fid === 'supX' && r.say) setNote(NOTES[fid], r.say);
      // 출고가를 넘어 안 받은 금액은 칸 글도 바로 받아들인 값으로 되돌려요(사장님 기본 검사: 넘는 숫자가 남아 보이지 않게).
      if (calc.CAPPED.has(fid) && r.say && lastF) {
        // 그리면서 칸 아래 글이 다른 안내로 바뀌었어도 '안 받았어요' 글이 먼저예요.
        setNote(NOTES[fid], r.say);
        const el = els[fid];
        const v = lastF.value[fid];
        el.value = v === undefined || v === null ? '' : String(v);
        try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) { /* 고를 수 없는 칸 */ }
      }
      return r.say || '';
    }
    draw();
    return '';
  }

  /**
   * 추가판매 글을 비운 채 칸을 떠나면 딸린 월 요금 · 해지 · 해지일도 비워요(설치 전 최종 점검 LEFT-12, PC와 같은 규칙): 글이 없으면
   * 그 칸들이 안 보여서, 남겨 두면 다음 손님 글을 적을 때 앞 손님 요금이 되살아나요. 모두 지우고 새로 치는 중에 앱만 잠깐 떠났으면
   * (커서가 칸에 남아요) 그대로 둬요.
   */
  function wxLeave(e) {
    if (!S || document.activeElement === els.wx || String(S.wx || '').trim()) return;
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

  function listUnder(input, box, items, onPick) {
    box.replaceChildren();
    if (!items.length) {
      closeList();
      return;
    }
    let g = null;
    for (const it of items.slice(0, LIST_MAX)) {
      if (it.g !== undefined && it.g !== g) {
        g = it.g;
        box.append(h('div', { class: 'cs-list-g' }, g));
      }
      // Tab(블루투스 자판)은 목록 줄(150줄까지)을 지나지 않고 다음 칸으로 가요(전체 점검 2차 CONSULT-14).
      box.append(h('button', {
        type: 'button',
        class: 'cs-list-item',
        tabindex: '-1',
        onmousedown: (e) => e.preventDefault(),
        onclick: () => {
          input.value = it.v;
          closeList();
          onPick(it.v);
        },
      }, h('span', { class: 't' }, it.t), it.s ? h('span', { class: 's' }, it.s) : null));
    }
    if (openList && openList !== box) closeList();
    box.hidden = false;
    openList = box;
  }

  /**
   * 목록이 달린 글 칸(단말 검색 · 부가3)의 겉 칸. 손가락 · 커서가 다른 칸으로 가면 목록을 닫고 `after`를 불러요
   * (전체 점검 2차 CONSULT-14, PC와 같은 규칙: 목록이 아래 칸을 덮은 채 남지 않게). 앱을 잠깐 떠났을 때(갈 곳이 없음)는 그대로 둬요.
   */
  function searchWrap(el, box, after) {
    const w = h('div', { class: 'cs-search' }, el, box);
    w.addEventListener('focusout', (e) => {
      if (!e.relatedTarget || w.contains(e.relatedTarget)) return;
      if (openList === box) closeList();
      if (after) after();
    });
    return w;
  }

  function control(f) {
    const fid = f.id;
    let el;
    if (f.kind === 'select') {
      el = h('select', { id: fid, name: fid });
      if (SEG_IDS.includes(fid)) segs[fid] = h('div', { class: 'seg', role: 'group', 'aria-label': f.label });
    } else if (f.kind === 'check') {
      el = h('input', { id: fid, name: fid, type: 'checkbox' });
    } else if (f.kind === 'toggle') {
      el = h('button', { id: fid, type: 'button', class: 'toggle', 'aria-pressed': 'false' }, f.label);
    } else if (f.kind === 'date') {
      // 연도는 네 자리까지만(전체 점검 2차 CONSULT-8: 다섯·여섯 자리 연도는 종이가 못 읽어요).
      el = h('input', { id: fid, name: fid, type: 'date', max: DATE_MAX });
    } else {
      el = h('input', {
        id: fid,
        name: fid,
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
    els[fid] = el;
    if (f.kind === 'readonly') return el;
    if (f.kind === 'toggle') {
      el.addEventListener('click', () => change(fid, true));
    } else if (f.kind === 'check') {
      el.addEventListener('change', () => change(fid, el.checked));
    } else if (f.kind === 'search') {
      const box = h('div', { class: 'cs-list', role: 'listbox' });
      box.hidden = true;
      // 고르면 그 글을 기억해 두고, 칸을 떠날 때 같은 글로 한 번 더 고르지 않아요.
      // 마지막 고르기가 안내 글을 받았으면(여러 개가 맞음 · 없음) 친 글을 칸에 둬요(2차 점검 MFLOWSALE-5, PC와 같은 규칙: 안내가
      // 그 글로 목록에서 고르라는데 떠날 때 앞 단말 이름으로 바뀌면 다시 쳐야 해요). 다음에 정해지면 풀어요.
      let kept = false;
      /** 칸에 지금 단말 이름을 다시 보여요(손가락이 있어도). 친 글을 두는 중이면 그대로 둬요. */
      const showNow = () => {
        if (kept) return;
        if (lastF) el.value = lastF.value[fid] === undefined || lastF.value[fid] === null ? '' : String(lastF.value[fid]);
        devqApplied = el.value;
      };
      const pick = (v) => {
        devqApplied = v;
        // 단말이 정해졌으면(안내 글 없음) 목록을 닫고 칸에 그 단말 이름을 보여요(전체 점검 2차 CONSULT-14).
        // 여러 개가 맞아 못 정했으면 목록을 둔 채 고르게 해요.
        kept = !!change(fid, v);
        if (kept) {
          // 칸을 떠날 때는 초점이 이미 나가 그리기가 칸에 앞 단말 이름을 써요. 친 글로 되돌려요. 화면은 그 자리예요: 결과 칸에는 앞
          // 단말의 견적이 있어서, 내려가면 까닭 · 목록이 안 보이고 그 금액을 찾던 단말의 것으로 읽어요(설치 전 점검 APPSALE-1).
          if (el.value !== v) el.value = v;
          devqApplied = v;
          return;
        }
        closeList();
        showNow();
        // 단말을 골랐으면 결과 칸으로 내려가요(화면 U4). 요금제가 아직이거나 칸을 비우기만 했으면 칸에 머물러요.
        if (lastQW && v.trim()) result.scrollIntoView({ block: 'start' });
      };
      el.addEventListener('input', () => listUnder(el, box, calc.findDevices(D, S, el.value), pick));
      el.addEventListener('change', () => {
        if (el.value !== devqApplied) pick(el.value);
      });
      // 못 정한 글이 남은 칸을 누르면 그 글로 목록을 다시 열어요(칸 아래 글이 '칸을 눌러 목록에서 골라 주세요'라고 해요, 설치 전 점검
      // APPSALE-X1). 지금 단말 이름이 보이는 칸은 눌러도 열지 않아요(그사이 다시 그려져 이름이 돌아왔을 때도).
      el.addEventListener('click', () => {
        const now = lastF && lastF.value[fid] ? String(lastF.value[fid]) : '';
        if (kept && box.hidden && el.value !== now) listUnder(el, box, calc.findDevices(D, S, el.value), pick);
      });
      return searchWrap(el, box, showNow);
    } else if (fid === 'a3') {
      const box = h('div', { class: 'cs-list', role: 'listbox' });
      box.hidden = true;
      // 목록에서 고른 이름만 부가3이 돼요(전체 점검 CONSULT-2 · CALC-1 · PAPER-3, PC와 같은 규칙): 치는 글은 찾기만 하고,
      // 다 친 글이 목록 이름과 같을 때만 받아요. 아니면 칸을 앞 값으로 되돌리고 알려요(찾던 글이 0원짜리 부가로 남지 않게).
      const pick = (v) => {
        setNote('a3Note', '');
        change(fid, v);
      };
      const commit = () => {
        const now = S.a3 || '';
        const t = el.value.trim();
        const v = t === now ? now : a3Pick(a3All(D, S), t);
        const miss = !!t && !v;
        if (miss) setNote('a3Note', '부가3은 목록에서 골라 주세요');
        const next = miss ? now : v;
        if (el.value !== next) el.value = next;
        if (next !== now) change(fid, next);
      };
      el.addEventListener('input', () => {
        setNote('a3Note', '');
        if (!el.value.trim() && S.a3) change(fid, '');
        listUnder(el, box, a3Items(a3All(D, S), el.value), pick);
      });
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
          closeList();
          commit();
        }
      });
      // 앱을 잠깐 떠날 때(카톡 · 알림창)도 blur가 와요. 그때는 친 글을 두고, 다른 칸으로 갈 때만 받아요(2차 점검 MFLOWSALE-5, PC와 같은 규칙).
      el.addEventListener('blur', () => {
        if (document.hasFocus()) commit();
      });
      return searchWrap(el, box, null);
    } else {
      el.addEventListener(f.ev, () => change(fid, el.value));
    }
    if (f.kind === 'money' || f.kind === 'text') {
      // 다 친 뒤에는 계산 파일이 정한 글(예: 50,000)로 다시 보여요.
      el.addEventListener('blur', () => {
        if (lastF) syncValue(f, lastF);
      });
    }
    if (fid === 'wx') el.addEventListener('blur', wxLeave);
    return el;
  }

  function field(f) {
    const ctl = control(f);
    const parts = [];
    if (f.kind === 'check') {
      parts.push(h('label', { class: 'chk', for: f.id }, ctl, ' ', f.label));
    } else if (f.kind === 'toggle') {
      parts.push(ctl);
    } else {
      parts.push(h('label', { for: f.id }, f.label), ctl, segs[f.id] || null);
    }
    // 단말 칸 바로 아래 용량 단추 · 색상 단추(화면 U4)
    if (f.id === 'devq') parts.push(capBox, colBox);
    const nid = NOTES[f.id];
    if (nid) {
      const n = h('div', { class: ERR_NOTES.has(nid) ? 'note error' : 'note', id: nid });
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
  let chEls = new Map();
  function syncChAdd(rows) {
    const list = rows || [];
    const sig = JSON.stringify(list.map((r) => [r[0], r[1], r[2], r[3]]));
    if (sig !== chAddSig) {
      chAddSig = sig;
      chAddBox.replaceChildren();
      chEls = new Map();
      if (!list.length) chAddBox.append(h('p', { class: 'small muted' }, '고른 부가서비스·보험이 없어요.'));
      for (const r of list) {
        const key = r[0];
        const box = h('input', { type: 'checkbox' });
        const date = h('input', { type: 'date', max: DATE_MAX, 'aria-label': `${r[1]} 해지일` });
        box.addEventListener('change', () => change('chOff', [key, box.checked]));
        date.addEventListener('change', () => change('chOffD', [key, date.value]));
        chEls.set(key, { box, date });
        chAddBox.append(h('div', { class: 'cs-chrow' },
          h('label', { class: 'chk' }, box, ' 해지'),
          h('span', { class: 't' }, h('strong', null, r[1]), ' ', String(r[2]), ' ',
            h('span', { class: 'small muted' }, `월 ${calc.won(r[3])}원`)),
          date));
      }
    }
    for (const r of list) {
      const e = chEls.get(r[0]);
      if (!e) continue;
      e.box.checked = !!r[4];
      e.date.disabled = !r[4];
      if (e.date !== document.activeElement) e.date.value = r[5] || '';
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
          el.replaceChildren();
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

  /**
   * 누름 단추(PC 화면 U2와 같은 규칙): 항목이 2~5개면 고르기 칸은 1px로 남아 값만 들고 단추로 보여요. 항목 글이 바뀌면
   * 단추를 다시 만들고, 늘 고른 값·꺼짐을 고르기 칸에 맞춰요. 단추는 고르기 칸 값을 바꾸고 `change`를 보내요(칸 id 그대로).
   */
  function syncSeg(fid, list) {
    const box = segs[fid];
    const el = els[fid];
    const ok = segOk(fid, list);
    box.hidden = !ok;
    el.classList.toggle('seg-src', ok);
    if (ok) el.tabIndex = -1;
    else el.removeAttribute('tabindex');
    if (!ok) return;
    const sig = JSON.stringify(list);
    if (segSigs[fid] !== sig) {
      segSigs[fid] = sig;
      box.replaceChildren();
      for (const [v, t] of list) {
        box.append(h('button', {
          type: 'button',
          'data-v': v,
          onclick: () => {
            if (el.disabled || el.value === v) return;
            el.value = v;
            el.dispatchEvent(new Event('change'));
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

  /** 묶음 안 칸이 모두 숨었으면 묶음도 숨겨요('부가서비스 변경'은 모바일·세컨만). */
  /** 접어 둔 [유선 변경 시]를 쓰고 있었는지(쓰기 시작할 때 한 번만 펴려고). */
  let wiredChUsed = false;
  function syncGroups() {
    for (const g of groups) {
      if (g.dataset.m) {
        g.hidden = !g.dataset.m.includes(S.mode);
        continue;
      }
      const kids = [...g.querySelectorAll('.cs-f')];
      g.hidden = kids.length > 0 && kids.every((k) => k.hidden);
      // 추가판매를 적으면 접어 둔 [유선 변경 시]를 한 번 펴요: 그 안에 '추가판매 월 요금' 칸이 있어요
      // (전체 점검 2차 CONSULT-16, PC와 같은 규칙). 사람이 다시 접으면 그대로 둬요.
      if (g.dataset.g === '유선 변경 시') {
        const used = groupUsed('유선 변경 시', S);
        if (used && !wiredChUsed) g.open = true;
        wiredChUsed = used;
      }
    }
  }


  // ---------- 결과: 견적 칸 · 월 납부 표 · 3사 비교 · 기준 글 (PC [상담] 3C 그대로, 폰에서는 한 줄로) ----------
  const result = h('div', { class: 'cs-result', id: 'csResult' });
  const btnBox = h('div', { class: 'cs-btns' });
  const band = $('consult-band');
  const bandSum = band.querySelector('.cs-band-sum');
  const copied = $('csCopied');
  let lastQW = null;
  const MINUS = '−';
  const neg = (n) => (n ? MINUS + wonText(n) : '0');
  /** 내역 줄 한 쌍(이름 · 금액). */
  const brk = (k, v, cls) => [h('span', { class: cls || null }, k), h('span', { class: cls ? `n ${cls}` : 'n' }, v)];

  /** 모바일·세컨 견적 칸(사본 render0). */
  function quoteBox(Q) {
    const { A, B, sel, n, H, bw, dev, pl } = Q;
    const cur = Q.cur;
    const gs = S.dc === '공시';
    // 작은 글: 할부면 할부원금, 현금이면 현금가(화면 U4, PC U2와 같음).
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

  /** 3사 비교(모바일만, 사본 tables): 통신사마다 카드 한 장. 누르면 그 통신사로 바뀌어요. */
  function compareBox(Q) {
    const rows = calc.compare3(D, S, Q);
    if (!rows.length) return null;
    const name = (c) => (calc.CARS.find((x) => x[0] === c) || [c, c])[1];
    const cards = rows.map((row) => {
      if (row.none) {
        return h('div', { class: 'cs-cmpcard none', 'data-c': row.car },
          h('span', { class: 't' }, name(row.car)), h('span', { class: 'sub' }, '이 기종이 없어요'));
      }
      return h('button', {
        type: 'button',
        class: row.own ? 'cs-cmpcard on' : 'cs-cmpcard',
        'data-c': row.car,
        'aria-pressed': row.own ? 'true' : 'false',
        onclick: () => {
          const was = devWas();
          skMem = null;
          if (S.typ === 'chg' && row.car !== S.car) chgCar = S.car;
          S = calc.plan3(D, S, row);
          if (S.car === chgCar && S.typ === 'mnp') {
            S = calc.apply(D, S, 'typ', 'chg').S;
            chgCar = null;
          }
          colorFix(was);
          draw();
        },
      },
      h('span', { class: 't' }, `${name(row.car)} · `, row.planName),
      h('span', { class: 'm' },
        h('span', { class: row.w === '공시' ? 'w' : null }, `공시 월 ${wonText(row.mA)}원`), ' · ',
        h('span', { class: row.w === '선약' ? 'w' : null }, `선약 월 ${wonText(row.mB)}원`)),
      h('span', { class: 'sub' }, `출고가 ${wonText(row.price)} · 공시 ${wonText(row.sup)} · `, cmpVerdict(row)));
    });
    return h('section', { class: 'cs-cmp' },
      h('h3', null, '통신사 3곳 비교 ', h('span', { class: 'sub' }, `${Q.dev.fam} ${Q.dev.cap}`)),
      cards,
      h('p', { class: 'sub' },
        '월납은 단말 할부금 + 요금이에요(부가·보험 빼고). 추가지원금·현금가는 위와 같게 넣었고, 제휴카드는 지금 통신사 줄에만 들어가요. ' +
        '다른 통신사는 월 요금이 가장 가까운 기본 요금제(혜택이 안 붙은 것 먼저)로 맞췄어요. 기변이면 다른 통신사는 번호이동으로 계산했어요. ' +
        '카드를 누르면 그 통신사로 바뀌어요.'));
  }

  /** 머리 칸 '26.01.15 요금제 변경' → 날짜 + 작은 글. */
  function headCell(t) {
    const m = /^(\d{2}\.\d{2}\.\d{2}|날짜 없음) (.+)$/.exec(String(t));
    return m ? h('th', { class: 'n' }, m[1], h('small', null, m[2])) : h('th', { class: 'n' }, String(t));
  }

  /** 월 납부 표(변경 계획, 사본 csRender + csTot). 가로로 밀어 봐요. */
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
          // 금액이 아닌 글(요금제 혜택 이름)은 줄을 바꿔요: 길면 표가 화면보다 넓어져 옆 금액이 잘려요(HANDAPP-12).
          return h('td', { class: `${chg ? 'n chg' : 'n'}${typeof v === 'number' ? '' : ' txt'}` },
            tt ? wonText(Math.max(0, v)) : csCell(v),
            nm != null ? h('span', { class: 'nm' }, csCell(nm)) : null);
        })));
    }
    const [t1, t2] = C.tot;
    const d = t1 - t2;
    const parts = [h('h3', null, title)];
    if (C.warn && C.warn.length) parts.push(h('div', { class: 'cs-warn', role: 'note' }, C.warn.map((w) => h('div', null, w))));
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
    const ch = (k) => (S[k] == null ? '-' : String(S[k]));
    const untouched = wired
      ? !C.dates.length && ['chInet', 'chTv', 'chTv2', 'chComb'].every((k) => ch(k) === '-') && !S.chWx
      : !S.chPlan && !(S.chOff && S.chOff.length);
    if (untouched) {
      parts.push(h('p', { class: 'sub cs-hint' }, wired
        ? '[유선 변경 시]에서 고르면 변경 후 금액이 바뀌어요.'
        : '[요금제 변경 시]·[부가서비스 변경]에서 고르면 변경 후 금액이 바뀌어요.'));
    }
    return h('section', { class: 'cs-planbox' }, parts);
  }

  /** [견적 복사]·[담기]의 글(현금이면 ①·②에 현금가, PC U2와 같음). */
  function copyText() {
    // 공시지원금을 손으로 고쳤으면 '직접 입력'이라고 적어요(전체 점검 CONSULT-15).
    return estimateClip(estimateSup(estimateSides(estimateCash(calc.estimateText(D, S, lastQW), lastQW, S.mode), lastQW, S.mode), supEdit(S, lastQW)));
  }

  /** 카톡 보내기와 같은 길로 글을 복사해요(결과 글은 status에). */
  async function share(text, status) {
    status.textContent = '';
    try {
      await scanner('share', { text, paths: [], title: '견적 문구 보내기', copy: true });
      status.textContent = '복사했어요';
    } catch (e) {
      status.textContent = (e && e.message) || '복사하지 못했어요';
    }
  }

  /** 아래 띠 [견적 복사](화면 U4): 지금 견적을 복사하고 최근 견적에 남겨요. */
  async function copy() {
    if (!lastQW) return;
    const text = copyText();
    remember();
    await share(text, copied);
  }

  /**
   * 단추 줄: [담기] [새 상담] [이어서 세컨 상담] [이어서 유선 상담]. [견적 복사]는 늘 보이는 아래 띠에 있어요(화면 U4).
   * [새 상담]은 다음 손님이라 담은 견적도 비워요(하나하나는 최근 견적에 남아요). [이어서 …]는 지금 견적을 먼저 담아요.
   */
  function drawButtons(QW) {
    const btn = (label, cls, fn) => h('button', { type: 'button', class: cls || null, onclick: fn }, label);
    const list = [];
    if (QW) {
      list.push(btn('담기', 'primary', () => {
        if (cartPut(false) !== 'ok') return;
        copied.textContent = '담았어요';
        setTimeout(() => {
          if (copied.textContent === '담았어요') copied.textContent = '';
        }, 2000);
      }));
    }
    list.push(btn('새 상담', null, newConsult));
    // [이어서 …]는 접수 정보만 지워요: 적어 둔 접수 정보가 있으면 먼저 물어요(전체 점검 APPSALES-3). 묻는 사이 견적이 바뀌어
    // 그 길이 없어졌으면 넘어가지 않아요.
    if (QW) {
      for (const [next, label] of nexts()) {
        list.push(btn(label, null, async () => {
          if (!(await slipLeaveOk('deal'))) return;
          // 묻는 사이 새 자료로 화면을 다시 지었으면 지금 보이는 화면이 넘어가요(2차 점검 MSEAMPC-4).
          const v = ui || here;
          if (v.nexts().some(([n]) => n === next)) v.goNext(next);
        }));
      }
    }
    btnBox.replaceChildren(...list);
  }

  /** [새 상담]: 다음 손님이라 담은 견적도 비우고, 판매 접수 칸도 손님까지 비우고 접어요(판매 ② 약속 6-2). */
  async function newConsult() {
    if (slipBusy()) return;
    // 접수 칸에 적어 둔 것이 있으면 지우기 전에 한 번 물어요(전체 점검 APPSALES-3). 묻는 사이 보내기 시작했으면 그만둬요.
    if (!(await slipLeaveOk('all')) || slipBusy()) return;
    // 묻는 사이 새 자료로 화면을 다시 지었으면 이 단추의 화면은 옛것이에요. 지금 보이는 화면이 비워요(2차 점검 MSEAMPC-4).
    (ui || here).newConsultNow();
  }
  /** [새 상담]에서 [예]를 누른 뒤 실제로 비우는 일이에요. */
  function newConsultNow() {
    tabStore.write(CART_KEY, []);
    cartDraw();
    skMem = null;
    chgCar = null;
    S = calc.apply(D, S, 'csClr').S;
    setNote('devNote', '');
    setNote('a3Note', '');
    for (const k of calc.CAPPED) setNote(NOTES[k], '');
    PB.reset();
    draw();
    slipClear('all');
  }

  /** 지금 갈 수 있는 [이어서 …]: [[mode, 글]…]. 세컨 다음은 유선만, 견적이 없으면 없어요(전체 점검 2차 UX-5: PC와 같은 규칙). */
  function nexts() {
    if (!lastQW) return [];
    return S.mode === 'm' ? [['s', '이어서 세컨 상담'], ['w', '이어서 유선 상담']]
      : S.mode === 's' ? [['w', '이어서 유선 상담']] : [];
  }

  /**
   * [이어서 …]: 지금 견적을 먼저 담고 다음 상담으로. 접수 칸은 손님만 남겨요. 묶음이 꽉 찼으면 넘어가지 않고 false예요
   * (앞 견적이 사라지지 않게). 담기가 막힌 폰은 그냥 넘어가요.
   */
  function goNext(next) {
    if (slipBusy()) return false;
    if (cartPut(true) === 'full') return false;
    skMem = null;
    chgCar = null;
    S = calc.nextSale(D, S, lastQW, next);
    setNote('devNote', '');
    setNote('a3Note', '');
    for (const k of calc.CAPPED) setNote(NOTES[k], '');
    draw();
    window.scrollTo(0, 0);
    slipClear('deal');
    return true;
  }

  function drawResult(QW, C) {
    result.replaceChildren();
    const wired = S.mode === 'w';
    if (!QW) {
      const dev = !wired && lastF && lastF.value.devq;
      result.append(h('p', { class: 'sub cs-empty' }, wired
        ? '인터넷·TV·추가판매 중 하나는 골라 주세요.'
        : dev ? '요금제를 골라 주세요.' : '단말을 검색해서 골라 주세요.'));
    } else {
      result.append(wired ? wiredBox(QW) : quoteBox(QW));
      if (C) result.append(planBox(C, wired));
      if (S.mode === 'm') {
        const cmp = compareBox(QW);
        if (cmp) result.append(cmp);
      }
    }
    const when = asofText(D).line.replace(/ 기준$/, '');
    result.append(h('p', { class: 'cs-foot' }, wired
      ? `유선 상품·요금·설치비는 ${when} 기준, 결합은 [자료] 탭 관리 값 기준이에요.`
      : `단말·요금제·공시지원금·부가서비스·보험·카드는 ${when} 기준이에요. 월납은 할부 수수료 연 5.9%(원리금균등)로 계산했어요.`));
    drawButtons(QW);
  }

  /**
   * 맨 아래 고정 띠(화면 U4): 고른 쪽의 '월 납부 ○원'(현금이면 '현금가 ○원'도, 유선은 '월 요금 ○원') + [견적 복사].
   * 견적이 없으면 숨겨요. 칸을 바꾸면 '복사했어요' 글은 치워요.
   */
  function drawBand(QW) {
    copied.textContent = '';
    if (QW && S.mode !== 'w') {
      const p = payShow(QW.sel, QW.n);
      fill(bandSum, h('span', { class: 'k' }, '월 납부'), ' ', h('strong', null, `${wonText(QW.cur.total)}원`),
        p.k === '현금가' ? h('span', { class: 'd' }, h('span', { class: 'sep' }, ' · '), `현금가 ${wonText(p.v)}원`) : null);
    } else if (QW) {
      fill(bandSum, h('span', { class: 'k' }, '월 요금'), ' ', h('strong', null, `${wonText(QW.cur.total)}원`));
    } else {
      fill(bandSum);
    }
    band.hidden = !QW;
  }

  /** 바뀐 뒤 한 번(약속 5-2의 차례): 금액 → 변경 계획 → 칸 상태 → 칸 맞추기 → 결과 · 띠. */
  function draw() {
    const today = todayKst(Date.now());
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
    syncGroups();
    drawResult(QW, C);
    PB.update(hasPerson() ? boxInput(D, S, QW) : { mode: '' });
    drawDevCard();
    drawInfo();
    drawBand(QW);
    slipSaleChanged();
  }

  // ---------- 정보 칸: 단말 사진·색상 · 요금제 · 유선 · 카드 (PC 3C와 같은 글·차례) ----------
  const info = h('div', { class: 'cs-info', id: 'csInfo' });
  /** 이번에 받은 상세(값·null·'down'). 받는 중이면 없어요. 'down'은 화면을 다시 열 때 지워요(retry). */
  const got = new Map();
  const asked = new Set();
  function want(kind, params) {
    const k = `${kind}|${JSON.stringify(params)}`;
    if (!asked.has(k)) {
      asked.add(k);
      detailOf(kind, params).then((v) => {
        got.set(k, v);
        // 색을 두고 기다리던 단말의 목록이 왔어요(2차 점검 MFLOWSALE-4). 목록에 없거나 못 받았으면 이제 지우고, 지금 보이는
        // 화면을 다시 그려요. 그사이 단말 · 판매구분이 바뀌었으면 색은 건드리지 않아요.
        if (colorWait && colorWait === k) {
          colorWait = '';
          const now = `device|${JSON.stringify({ car: S.car, code: S.devc })}`;
          if ((S.mode === 'm' || S.mode === 's') && now === k) {
            const keep = colorKeep(v && v !== 'down' && Array.isArray(v.colors) ? v.colors : null, S.color);
            if (keep !== S.color) {
              S.color = keep;
              (ui || here).draw();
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
  function retry() {
    for (const [k, v] of got) {
      if (v === 'down') {
        got.delete(k);
        asked.delete(k);
      }
    }
  }
  const subNote = (t) => h('div', { class: 'sub' }, t);

  /** 단말의 색상 목록(자료에 있으면 그것, 없으면 상세를 물어요)과 고른 색. */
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

  /** 단말: 사진 · 이름 · 통신사·유형·모델명(색상 단추는 단말 칸 아래, 화면 U4). */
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

  // ---------- 단말 칸 아래: 용량 단추 · 색상 단추(화면 U4, PC U2와 같은 규칙) ----------
  const capBox = h('div', { class: 'cs-caps', role: 'group', 'aria-label': '용량' });
  const colBox = h('div', { class: 'cs-col', role: 'group', 'aria-label': '색상' });
  capBox.hidden = true;
  colBox.hidden = true;
  /** 용량 단추: 고른 요금제 · 보험 · 손으로 넣은 추가지원금은 그대로 두고 용량만 바꿔요(전체 점검 CONSULT-6). */
  function capPick(v) {
    const was = devWas();
    skMem = null;
    const r = capSwitch(D, S, v);
    S = r.S;
    colorFix(was);
    setNote('devNote', r.say);
    draw();
  }
  function drawDevCard() {
    const Q = lastQW && S.mode !== 'w' ? lastQW : null;
    const caps = Q ? capsFor(D, S) : [];
    capBox.replaceChildren(...caps.map((c) => h('button', {
      type: 'button',
      class: c.on ? 'ghost on' : 'ghost',
      'data-code': c.code,
      'aria-pressed': c.on ? 'true' : 'false',
      onclick: () => {
        if (!c.on) capPick(c.v);
      },
    }, c.cap)));
    capBox.hidden = !caps.length;
    // 눌린 색상은 고른 이름과 꼭 같은 것만이에요(사진만 첫 색상으로 대신 보여요, 전체 점검 CONSULT-1).
    const { colors } = Q && Q.dev ? devColors(Q.dev) : { colors: null };
    const col = String(S.color || '').trim();
    colBox.replaceChildren(...(colors || []).map((x) => {
      const on = x[0] === col;
      return h('button', {
        type: 'button',
        class: on ? 'ghost on' : 'ghost',
        'data-col': x[0],
        'aria-pressed': on ? 'true' : 'false',
        onclick: () => change('color', x[0]),
      }, x[0]);
    }));
    if (colors && colors.length && !colors.some((x) => x[0] === col)) {
      colBox.append(h('span', { class: 'sub cs-col-hint' }, '색상을 골라 주세요'));
    }
    colBox.hidden = !(colors && colors.length);
  }

  /** 요금제 기본 정보: 지금 요금제와 변경 계획의 새 요금제마다(사본 piOf). */
  function planInfoBox(Q) {
    const np1 = calc.csNewPlan(D, S, Q);
    const np2 = np1 ? calc.csNewPlan(D, S, Q, '2') : null;
    const list = [[S.plan, Q.cur.planFull, np2 || np1 ? '지금' : '요금제']];
    if (np1 && String(np1[0]) !== String(S.plan)) list.push([np1[0], np1[1], np2 ? '1차 변경 후' : '변경 후']);
    if (np2 && String(np2[0]) !== String(np1[0])) list.push([np2[0], np2[1], '2차 변경 후']);
    return h('section', { class: 'cs-pi' }, h('h4', null, '요금제 기본 정보'), list.map(([pid, nm, tag]) => {
      const x = want('plan', { id: String(pid) });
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
    const part = calc.WPARTS.find((x) => x[0] === k);
    const L = (D.wiredV && D.wiredV[S.wcar] && D.wiredV[S.wcar][part[1]]) || [];
    return L.find((x) => String(x[0]) === String(v)) || null;
  }

  /** 인터넷·TV 상품 정보: 지금 / 변경 후(사본 csRender 유선 갈래). */
  function wiredInfoBox(W) {
    const g = (k) => (S[k] == null ? '-' : String(S[k]));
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

  /** 카드(카드를 골랐을 때): 그림 · 할인 · 연회비 · 결제 · 발급 · 온라인 신청(글 + [주소 복사]) · QR · 혜택. */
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
    // 주소는 링크로 열지 않아요: 글로 보여 주고 복사만(카톡 보내기와 같은 길).
    const copyUrl = async () => {
      status.textContent = '';
      try {
        await scanner('share', { text: url, paths: [], title: '카드 신청 주소', copy: true });
        status.textContent = '복사했어요';
      } catch (e) {
        status.textContent = (e && e.message) || '복사하지 못했어요';
      }
    };
    const online = https
      ? [h('span', { class: 'cs-url' }, url), ' ',
        h('button', { type: 'button', class: 'ghost', onclick: copyUrl }, '주소 복사'), ' ', status]
      : '-';
    const qrs = [[I.qr, 'qr', '발급 QR'], [I.qe, 'qe', '이벤트 응모 QR']].filter((x) => x[0]).map(([img, slot, cap]) => {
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
        tiers.length ? h('ul', null, tiers.map((t) => h('li', null, tierText(t)))) : null,
        h('div', { class: 'cs-ben' }, cardFmt(r[4] || ''))));
  }

  /** 정보 칸을 지금 상담으로(카드의 [혜택 자세히 보기]를 연 채면 연 채로 둬요). */
  function drawInfo() {
    const wasOpen = !!info.querySelector('details.cs-more[open]');
    info.replaceChildren();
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
    if (c) {
      if (wasOpen) c.querySelector('details.cs-more').open = true;
      info.append(c);
    }
  }

  // ---------- 즐겨찾기(PC 3C와 같은 글·차례, 상품 구성만, 이 폰에만) ----------
  const favName = h('input', {
    type: 'text', id: 'favName', placeholder: '즐겨찾기 이름 (비우면 자동)', maxlength: 40,
    autocomplete: 'off', 'aria-label': '즐겨찾기 이름',
  });
  const favMsg = h('p', { class: 'sub', id: 'favMsg', role: 'status' });
  const favList = h('ul', { class: 'cs-favs' });
  let favBusy = false;
  /** 목록을 통째로 저장(Rust가 검사해요). 실패하면 그 글을 보여요. */
  async function favStore(list) {
    try {
      favs = cleanFavs(await call('inv_sales_favs_put', { list }));
      return true;
    } catch (e) {
      favMsg.textContent = (e && e.message) || '즐겨찾기를 저장하지 못했어요';
      return false;
    }
  }
  function favDraw() {
    const L = favs || [];
    favList.replaceChildren();
    if (!L.length) favList.append(h('li', { class: 'sub' }, '저장한 즐겨찾기가 없어요.'));
    for (const f of L) {
      favList.append(h('li', null,
        h('span', { class: 't' }, f.name),
        h('button', {
          type: 'button',
          class: 'ghost',
          onclick: () => {
            // 앞 손님 값(현금가 · 추가지원금 · 변경 계획 · 결합 · 색상) 위에 얹지 않고 새 상담에 불러와요(전체 점검 CONSULT-4).
            skMem = null;
            chgCar = null;
            S = favState(D, S, f.o);
            setNote('devNote', '');
            setNote('a3Note', '');
            for (const k of calc.CAPPED) setNote(NOTES[k], '');
            // 단가표 칸에서 고른 것(공통 조건 · 부가 체크 · 조건 줄 · 지역)도 앞 손님 것이라 비워요(접수에도 붙는 값, 설치 전 점검 PCCONSULT-1).
            PB.reset();
            draw();
            // 저장한 요금제가 오늘 자료에 없으면 기본 요금제가 들어가요. 말없이 바뀌지 않게 알려요(설치 전 점검 PCCONSULT-4).
            favMsg.textContent = `즐겨찾기 불러옴 · ${f.name}${favPlanNote(f.o, S, lastQW && lastQW.cur.plan)}`;
          },
        }, '불러오기'),
        h('button', {
          type: 'button',
          class: 'ghost',
          // 이름 붙여 둔 즐겨찾기는 지우면 되살릴 수 없어 한 번 물어요(전체 점검 2차 UX-13: [불러오기] 바로 옆이라 잘못 누르기 쉬워요).
          onclick: async () => {
            if (favBusy) return;
            favBusy = true;
            const ok = (await confirmOnce(`즐겨찾기 '${f.name}'을(를) 지울까요?`)) && (await favStore(favDrop(favs, f.id)));
            favBusy = false;
            if (!ok) return;
            favDraw();
            favMsg.textContent = `즐겨찾기 지움 · ${f.name}`;
          },
        }, '삭제')));
    }
  }
  async function favSave() {
    if (!lastQW) {
      favMsg.textContent = '즐겨찾기로 둘 상품(단말·요금제 또는 유선 상품)을 먼저 골라 주세요';
      return;
    }
    if (favBusy) return;
    favBusy = true;
    try {
      // 목록을 못 읽었으면 저장하지 않아요(있던 목록을 덮지 않게).
      if (!(await loadFavs())) {
        favMsg.textContent = '즐겨찾기 목록을 읽지 못했어요. 다시 해 주세요';
        return;
      }
      // 이름은 40자까지(Rust 검사와 같아요). 자동 이름(상품 이름)이 길면 잘라요.
      const name = [...(favName.value.trim() || calc.prodLabel(D, S))].slice(0, 40).join('');
      const fid = `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      if (!(await favStore(favPut(favs, name, calc.favPick(S), fid)))) return;
      favName.value = '';
      favDraw();
      favMsg.textContent = `즐겨찾기 저장 · ${name}`;
    } finally {
      favBusy = false;
    }
  }
  favName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      favSave();
    }
  });
  // ---------- [담기] 묶음(화면 U4, PC U2와 같은 규칙): 앱이 켜져 있는 동안, 20줄까지 ----------
  const CART_FULL = '더 담을 수 없어요(20줄)';
  const cartBox = h('section', { class: 'cs-cart', 'aria-label': '담은 견적' });
  const cartMsg = h('span', { class: 'sub', role: 'status' });
  /** 담은 견적을 모두 비워요([비우기]에서 물은 뒤). */
  function cartEmpty() {
    tabStore.write(CART_KEY, []);
    cartDraw();
  }
  function cartDraw() {
    const L = cartClean(tabStore.read(CART_KEY));
    cartBox.hidden = !L.length;
    if (!L.length) {
      cartBox.replaceChildren();
      return;
    }
    const drop = (cid) => {
      tabStore.write(CART_KEY, cartDrop(tabStore.read(CART_KEY), cid));
      cartDraw();
    };
    cartMsg.textContent = '';
    cartBox.replaceChildren(
      h('h4', null, `담은 견적 ${L.length}`),
      h('ul', null, L.map((x) => h('li', null,
        h('span', { class: 't' }, x.label),
        h('span', { class: 'n' }, `월 ${wonText(x.total)}원`),
        h('button', { type: 'button', class: 'ghost', onclick: () => drop(x.id) }, '빼기')))),
      h('div', { class: 'cs-cart-sum' }, h('span', null, '합계'), h('strong', null, `월 ${wonText(cartTotal(L))}원`)),
      h('div', { class: 'cs-cart-b' },
        h('button', { type: 'button', onclick: () => share(cartText(tabStore.read(CART_KEY)), cartMsg) }, '한 번에 복사'),
        h('button', {
          type: 'button',
          class: 'ghost',
          // 두 줄부터는 한 번 물어요(전체 점검 2차 UX-13: [한 번에 복사] 바로 옆이에요). 한 줄은 [빼기]와 같아 바로 비워요.
          onclick: async () => {
            const n = cartClean(tabStore.read(CART_KEY)).length;
            if (n >= 2 && !(await confirmOnce(`담은 견적 ${n}개를 모두 비울까요?`))) return;
            // 묻는 사이 새 자료로 화면을 다시 지었으면 지금 보이는 화면의 목록을 비워요(2차 점검 MSEAMPC-4).
            (ui || here).cartEmpty();
          },
        }, '비우기')),
      cartMsg);
  }
  /**
   * 지금 견적을 묶음 끝에 담아요(최근 견적에도 남겨요). `sameSkip`이면 마지막 줄과 같은 글일 때 건너뛰어요([이어서]).
   * 'ok' 담음 · 'skip' 건너뜀 · 'full' 20줄이 꽉 참 · 'blocked' 저장이 막힘 · 'none' 견적 없음.
   */
  function cartPut(sameSkip) {
    if (!lastQW) return 'none';
    remember();
    const text = copyText();
    const L = cartClean(tabStore.read(CART_KEY));
    if (sameSkip && L.length && L[L.length - 1].text === text) return 'skip';
    const next = cartAdd(L, { id: newId('c'), label: calc.prodLabel(D, S), total: lastQW.cur.total, text });
    if (!next) {
      copied.textContent = CART_FULL;
      return 'full';
    }
    if (!tabStore.write(CART_KEY, next)) {
      copied.textContent = '이 폰은 담기를 할 수 없어요';
      return 'blocked';
    }
    cartDraw();
    return 'ok';
  }

  // ---------- 최근 견적(화면 U4, PC U2와 같은 규칙): 이 폰에 10개, [견적 복사]·[담기]·[이어서]가 남겨요 ----------
  const recentSum = h('summary', null, '');
  const recentMsg = h('p', { class: 'sub', id: 'recentMsg', role: 'status' });
  const recentList = h('ul', { class: 'cs-recent' });
  const recentBox = h('details', { class: 'cs-recentbox' }, recentSum, recentMsg, recentList);
  function remember() {
    if (!lastQW) return;
    localStore.write(RECENT_KEY, recentPut(localStore.read(RECENT_KEY),
      { o: snapOf(S), label: calc.prodLabel(D, S), total: lastQW.cur.total, at: Date.now() }));
    recentDraw();
  }
  /** 그때 칸 값으로 다시 채우고 오늘 자료로 다시 계산해요. 월 납부가 다르면 '그때 ○원 → 지금 ○원'. */
  function recentLoad(it) {
    // 그날 다시 부르면 고친 변경일 · 해지일도 그대로, 다른 날이면 오늘 기준으로 다시 잡아요(전체 점검 PAPER-1).
    skMem = null;
    chgCar = null;
    S = recentState(D, it.o, sameKstDay(it.at, Date.now()));
    setNote('devNote', '');
    setNote('a3Note', '');
    for (const k of calc.CAPPED) setNote(NOTES[k], '');
    // 단가표 칸에서 고른 것도 앞 손님 것이라 비워요([새 상담] · 즐겨찾기와 같아요, 설치 전 점검 PCCONSULT-1).
    PB.reset();
    draw();
    if (!lastQW) recentMsg.textContent = S.mode === 'w' ? '그때 상품이 오늘 자료에 없어요' : '그때 단말이 오늘 자료에 없어요';
    else recentMsg.textContent = recentDiff(it.total, lastQW.cur.total) || `불러왔어요 · ${it.label}`;
  }
  function recentDraw() {
    const L = recentClean(localStore.read(RECENT_KEY));
    recentSum.textContent = `최근 견적 ${L.length}`;
    recentList.replaceChildren(...(L.length ? L.map((it) => {
      const sig = JSON.stringify(it.o);
      return h('li', null,
        h('span', { class: 't' }, it.label),
        h('span', { class: 'n' }, `월 ${wonText(it.total)}원`),
        h('div', { class: 'cs-recent-b' },
          h('span', { class: 'sub' }, when(it.at)),
          h('button', { type: 'button', class: 'ghost', onclick: () => recentLoad(it) }, '불러오기'),
          h('button', {
            type: 'button',
            class: 'ghost',
            onclick: () => {
              localStore.write(RECENT_KEY, recentClean(localStore.read(RECENT_KEY)).filter((x) => JSON.stringify(x.o) !== sig));
              recentDraw();
            },
          }, '지우기')));
    }) : [h('li', { class: 'sub' }, '[견적 복사]·[담기]를 하면 여기에 남아요(10개까지).')]));
  }
  recentDraw();
  cartDraw();

  const favBox = h('section', { class: 'cs-fav', 'aria-label': '즐겨찾기' },
    h('h4', null, '즐겨찾기'),
    h('div', { class: 'cs-favrow' }, favName,
      h('button', { type: 'button', onclick: favSave }, '즐겨찾기 저장')),
    favMsg,
    favList,
    h('p', { class: 'sub' }, '즐겨찾기는 상품 구성만 저장해요(고객 정보 X). 이 폰에만 남아요.'));
  favDraw();
  loadFavs().then((L) => {
    if (L) favDraw();
  });

  // ---------- 짜기 ----------
  const form = h('form', { class: 'cs-form', autocomplete: 'off' });
  form.addEventListener('submit', (e) => e.preventDefault());
  for (const g of GROUPS) {
    const kids = [];
    if (g === '부가서비스 변경') kids.push(chAddBox, chAddNote);
    for (const f of FIELDS.filter((x) => x.group === g)) kids.push(field(f));
    const box = FOLDED.has(g)
      ? h('details', { class: 'cs-g', 'data-g': g }, h('summary', null, g), h('div', { class: 'cs-gbody' }, kids))
      : h('section', { class: 'cs-g', 'data-g': g }, h('h2', null, g), h('div', { class: 'cs-gbody' }, kids));
    if (g === '부가서비스 변경') box.dataset.m = 'ms';
    groups.push(box);
    form.append(box);
  }

  // 차례(화면 U4): 머리 → 최근 견적 → 입력 → 결과 → 단추 줄([담기]·[새 상담]·[이어서]) → 담은 견적 → 판매 접수(판매 ②)
  // → 정보 → 즐겨찾기. 접수 칸은 견적 바로 아래라 폰에서 사진·요금제 정보를 지나 내려가지 않아요.
  const me = () => (appRef && appRef.status && appRef.status.me) || null;
  const slipBox = slipPanel(() => slipSaleOf(D, S, lastQW, lastQW), {
    nexts, goNext, newConsult, me,
    price: () => PB.sum(),
    priceRegion: (placeId) => PB.storeRegion(placeId),
    priceAgency: () => PB.redraw(),
    // 공시지원금을 손으로 고쳐 공시로 파는 접수면 { auto, now }(전체 점검 CONSULT-15 · CALC-5).
    supEdit: () => (S.dc === '공시' ? supEdit(S, lastQW) : null),
    // 유선 추가판매 글: 접수 몸에 칸이 없어 특이사항 맨 앞에 붙여 보내요(설치 전 점검 PCSLIP-2).
    wextra: () => (lastQW && lastQW.cur && lastQW.cur.wextra) || '',
    // 지금 적힌 변경판매 · 추가판매 글: 판매구분을 바꿔 안 보이는 칸도 줘요(접수할 때 담아 두고 다음 손님 때 forget으로 돌아와요).
    words: () => wordsOf(S),
    // 접수가 들어갔거나 다음 손님이에요([새 손님 접수] · 30분 지우기): 앞 손님이 기변이었다는 기억 · 판매구분 되돌리기를 버려요. 앞 손님 접수 때의
    // 약속 글이 칸에 그대로면 비우고, 접수 칸에 보일 알림 줄을 돌려줘요(설치 전 점검 PCCONSULT-10 · HANDSELL-2 다시 검토).
    forget: (words) => {
      skMem = null;
      chgCar = null;
      const left = wordsLeft(S, words);
      if (!left) return '';
      Object.assign(S, left.blank);
      // 손가락이 있는 글 칸은 그리기가 건드리지 않아서 여기서 비워요.
      for (const id of left.ids) els[id].value = '';
      draw();
      return left.note;
    },
  });
  // 단가표 칸은 견적 바로 아래(계획 C Task 4): 금액을 본 뒤 단가표 기준 받을 금액을 봐요.
  root.append(head, recentBox, form, result, PB.el, btnBox, cartBox, slipBox, info, favBox);
  // 묻는 창을 띄운 단추는 [예] 뒤의 일을 지금 보이는 화면(ui)에 시켜요(2차 점검 MSEAMPC-4). 그래서 그 일들도 내놔요.
  const here = { D, draw, notice, retry, copy, newConsultNow, nexts, goNext, cartEmpty };
  return here;
}
