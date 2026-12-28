// 1단계 재고 앱의 시작과 화면 사이 길(설계 5-1).
// 시작: 이름표 읽기 → 상태·초안 → 찍다가 꺼진 초안이면 남은 결과를 붙이고 받았다고 알려요(입고, 그다음 [찍어서 처리]의 scan_for)
// · 아니면 0단계 되살리기(남은 0단계 결과가 있으면 로그인과 상관없이 그 결과 화면) → 그다음 로그인 안 했으면 로그인(로그인 뒤 되살린
// 화면으로 돌아가요), 했으면 첫 화면.
import { initAct, openAct, resumeActScan } from './act.js';
import { consultClear, initConsult, openConsult, recheck } from './consult.js';
import { call, onChanged } from './api.js';
import { $, dismissAsk, dropSecondTap, say, show, showing, showTyped } from './dom.js';
import { initHome, renderHome } from './home.js';
import { initIntake, openStep2, redrawIntake, resumeScan, startIntake } from './intake.js';
import { initLogin, showLogin } from './login.js';
import { initLookup, openLookup, openRecent } from './lookup.js';
import { initMoves, openMoves } from './moves.js';
import { initStock, openStock } from './stock.js';
import { initStocktake, openStocktake, resumeRefindScan, resumeStocktakeScan } from './stocktake.js';
import { initOutbox, openOutbox } from './outbox.js';
import { initPaste } from './paste.js';
import { initSettings, openSettings } from './settings.js';
import { initShareIn, keepShared } from './share-in.js';
import { slipClear, slipOutNote } from './slip.js';
import { closeMySlips, initMySlips, openMySlips } from './myslips.js';

const gp0 = window.gp0;
// 여기까지 왔으면 웹뷰가 이 글을 읽을 수 있어요(old-webview.js가 안내를 띄우지 않게, 띄웠으면 지우게 알려요).
if (window.gpStarted) window.gpStarted();

/** 로그인 뒤에 열 화면(되살린 입고). */
let afterLogin = null;
/** 앱을 켠 뒤 로그인한 것을 봤어요. 손으로 [로그아웃]하면 거짓: 처음 켤 때와 그 뒤에는 '로그인이 끝났어요'라고 하지 않아요. */
let hadKey = false;
/** 로그인이 저절로 끝난 까닭(로그인 화면의 글). 다시 로그인할 때까지 처음 것을 둬요. */
let outNote = '';

const app = {
  status: null,
  /** 재고 쪽을 열지 못했으면(inv_off) 그 글. 로그인 화면에 보이고 [로그인]을 막아요(0단계는 그대로 돼요). */
  off: null,
  async refresh() {
    try {
      app.status = await call('inv_status');
    } catch (e) {
      // 상태를 못 받아도 앞의 상태로 계속 써요
      if (e.code === 'inv_off') app.off = e.message;
    }
    if (app.signedIn()) hadKey = true;
    renderHome(app.status);
    redrawIntake();
    return app.status;
  },
  signedIn() {
    return !!(app.status && app.status.signed_in);
  },
  /** 첫 화면([처음]·폰 뒤로 가기): 열린 시트는 취소로 닫고, 초안은 그대로 둬요. 하던 일 수를 새로 받아요. */
  goHome() {
    closeSheets();
    if (!app.signedIn()) {
      noteKeyGone();
      showLogin(outNote);
      return;
    }
    show('inv-home');
    // 앞 입고의 결과 글(intake.js)은 첫 화면에 다시 오면 지워요.
    say($('home-msg'), '');
    renderHome(app.status);
    app.refresh().catch(() => {});
  },
  /**
   * 첫 화면으로 가서 알려요. 화면을 바꾸며 걷는 기록(popstate → goHome)이 글을 지우지 않게, 걷힌 다음에 써요.
   * 0단계 결과를 보는 중이면 나가지 않고 그 화면의 맨 위 줄에 알려요: 나가면 다시 못 봐요.
   */
  async homeSay(text, kind) {
    if (showing() === 'result') {
      say($('recovered'), text, kind);
      $('recovered').scrollIntoView({ block: 'center' });
      return;
    }
    const back = !!history.state;
    app.goHome();
    // 1초 안에 안 오면 그냥 써요: 여기서 멈추면 share-in.js가 다음 글을 영영 안 열어요.
    if (back) await Promise.race([new Promise((ok) => window.addEventListener('popstate', ok, { once: true })), new Promise((ok) => setTimeout(ok, 1000))]);
    if (showing() === 'inv-home') say($('home-msg'), text, kind);
  },
  async loggedIn() {
    outNote = '';
    // 새로 로그인하면 앞의 접수 칸·[내 접수] 값은 남기지 않아요(앞 사람의 손님 값, 약속 6-2).
    consultClear(); // 상담도 처음 상태로(PC와 같게, LEFT-10). 접수 칸보다 먼저: '앞 손님 글을 지웠어요' 줄이 남지 않게요
    slipClear('all');
    closeMySlips();
    await app.refresh();
    const next = afterLogin;
    afterLogin = null;
    if (next) await next();
    else app.goHome();
    call('inv_pump').catch(() => {});
  },
  async loggedOut() {
    afterLogin = null;
    hadKey = false;
    outNote = '';
    $('login-name').value = ''; // 폰을 넘겨받은 사람이 앞 사람 이름으로 비밀번호를 넣지 않게요
    // 판매 ② 접수 칸·[내 접수]의 손님 값은 로그아웃하면 지워요(약속 6-2).
    consultClear();
    slipClear('all');
    closeMySlips();
    await app.refresh();
    showLogin();
  },
  toStage0() {
    gp0.showHome();
  },
  /** 로그인 화면을 열어요. 로그인하면 `then`(예: 보내기 대기)을 열어요. */
  toLogin(then) {
    afterLogin = then || null;
    showLogin();
  },
  intake: () => startIntake(),
  /** [찍어서 처리]: 바로 찍어요. */
  act: () => openAct({ scan: true }),
  /** 하던 일의 [이어 하기]: 남은 처리 초안을 봐요. */
  actResume: () => openAct(),
  moves: () => openMoves(),
  stock: () => openStock(),
  consult: () => openConsult(),
  mySlips: () => openMySlips(),
  stocktake: () => openStocktake(),
  lookup: () => openLookup(),
  recent: () => openRecent(),
  outbox: () => openOutbox(),
  settings: () => openSettings(),
  /** 보내기 대기의 [고치기]로 초안이 된 묶음을 2/3으로 열어요. */
  openDraft: (d) => openStep2(d),
};

/**
 * 이름 넣기 시트는 [취소]로, 물음 시트는 답 없이 닫아요(기다리던 쪽은 취소 · null로 받아요: 미성년 물음의 [그대로 접수]처럼
 * 일을 하는 [취소]를 누른 셈이 되지 않게, 전체 점검 2차 MFLOWAPP-3).
 */
function closeSheets() {
  if (!$('person-sheet').hidden) $('btn-person-cancel').click();
  if (!$('confirm-sheet').hidden) dismissAsk();
  if (!$('paste-sheet').hidden) $('btn-paste-cancel').click();
}

/**
 * 개인 폰에서 열쇠가 없어졌어요(관리자가 PC에서 이 폰을 해제하는 등, 401): 재고 화면에 있으면 로그인 화면으로 가요.
 * 공용 폰은 [입고]마다 이름·비밀번호를 묻고, 0단계 화면은 로그인과 상관없어서 그대로 둬요.
 */
function signedOutHere(status) {
  if (!keyGone(status)) return false;
  const here = showing();
  return here.startsWith('inv-') && here !== 'inv-login';
}

/** 개인 폰의 열쇠가 없어졌어요. 어느 화면에 있든(0단계 화면이어도) 접수 칸의 손님 값은 지워요. */
function keyGone(status) {
  if (!status || status.signed_in !== false) return false;
  return !(status.me && status.me.device && status.me.device.shared);
}

/**
 * 로그인이 저절로 끝났으면(비밀번호를 바꿈 · 관리자가 이 폰을 해제함 등) 로그인 화면에 적을 까닭을 만들어 둬요(APPSTOCK-10 · APPSALE-4).
 * 접수 칸을 지우기 전에 불러요: 적던 접수 · 답을 못 받은 접수가 있었는지 그때만 알아요. 손님 값은 넣지 않아요.
 */
function noteKeyGone() {
  if (!hadKey || outNote || !keyGone(app.status)) return;
  outNote = `로그인이 끝났어요. 다시 로그인해 주세요.${slipOutNote()} 찍던 목록과 보내기 대기는 남아 있어요.`;
}

function wire() {
  document.addEventListener('click', dropSecondTap, true);
  initLogin(app);
  initHome(app);
  initIntake(app);
  initPaste();
  initAct(app);
  initMoves(app);
  initStock();
  initConsult(app);
  initStocktake(app);
  initOutbox(app);
  initLookup(app);
  initMySlips();
  initSettings(app);
  for (const b of document.querySelectorAll('main[id^="inv-"] .back')) b.addEventListener('click', () => app.goHome());
  // 폰 뒤로 가기(화면 U4): 기록은 첫 화면 위에 한 칸이라 늘 첫 화면으로 와요(앱이 닫히지 않아요).
  // 로그인 화면은 기록을 두지 않아요(거기서 뒤로 가기는 앱을 나가요). 로그인 화면을 열며 걷은 기록으로 첫 화면에 가지 않아요(전체 점검 U4-6).
  window.addEventListener('popstate', () => {
    if (showing() !== 'inv-login') app.goHome();
  });
  window.addEventListener('resize', showTyped);
  $('btn-inv-back').addEventListener('click', async () => {
    await app.refresh();
    app.goHome();
  });
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') {
      // 뒤로 나가도 앱은 그대로 있어요. 폰을 넘겨받은 사람이 앞 사람이 치던 비밀번호로 들어가지 않게 지워요(EMUREV-5).
      for (const id of ['login-pin', 'person-pin']) $(id).value = '';
      return;
    }
    redrawIntake(); // 밤새 1/3·3/3을 열어 뒀으면 새 답을 기다리지 않고 어제 매장을 치우고 찍기 시작한 날을 보여요
    // 상담 화면이 보이면 자료를 확인해요(60초 규칙은 consult.js가 지켜요).
    const again = recheck();
    if (again) again.catch(() => {});
    try {
      await call('inv_app_opened');
      await call('inv_pump');
    } catch {
      // 다음에 다시 해요
    }
  });
  onChanged((status) => {
    if (status && typeof status === 'object') app.status = status;
    if (app.signedIn()) hadKey = true;
    renderHome(app.status);
    redrawIntake();
    if (keyGone(app.status)) {
      noteKeyGone();
      consultClear();
      slipClear('all');
      closeMySlips();
    }
    if (signedOutHere(app.status)) {
      if (!$('paste-sheet').hidden) keepShared();
      closeSheets(); // 떠 있던 창이 로그인 화면 위에 남으면 그 [넣기]가 눌려요
      showLogin(outNote);
      return;
    }
    // 보내기 대기를 보고 있으면 다시 그려요(고치는 칸을 열어 둔 동안은 그대로 둬요)
    if (showing() === 'inv-outbox' && !document.querySelector('#outbox-list .inv-extra:not([hidden])')) openOutbox();
  }).catch(() => {});
}

async function boot() {
  wire();
  gp0.ensureBook().then(gp0.renderBookLine).catch(() => {});
  await app.refresh();
  // 상담 자료를 미리 받아 폰에 둬요(기다리지 않아요. 못 받아도 [상담]을 열 때 다시 받아요).
  if (app.signedIn()) call('inv_sales_prefetch').catch(() => {});
  let draft = null;
  try {
    draft = await call('inv_draft_get');
  } catch {
    draft = null;
  }
  let open = null;
  if (draft && draft.scanning) open = await resumeScan(draft);
  else if (app.status && app.status.scan_for === 'act') open = await resumeActScan();
  else if (app.status && app.status.scan_for === 'stocktake') open = await resumeStocktakeScan();
  else if (app.status && app.status.scan_for === 'refind') open = await resumeRefindScan();
  if (open) {
    if (app.signedIn()) await open();
    else {
      afterLogin = open;
      showLogin();
    }
    return;
  }
  await gp0.recover();
  if (!$('result').hidden) return; // 남은 0단계 결과를 보여 주는 중이에요
  app.goHome();
}

boot()
  .catch((e) => {
    console.error(e);
    app.goHome();
  })
  .finally(() => {
    document.body.dataset.invReady = '1';
    initShareIn(app);
  });
