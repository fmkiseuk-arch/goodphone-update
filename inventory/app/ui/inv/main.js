// 1단계 재고 앱의 시작과 화면 사이 길(설계 5-1).
// 시작: 이름표 읽기 → 상태·초안 → 찍다가 꺼진 초안이면 남은 결과를 붙이고 받았다고 알려요 · 아니면 0단계 되살리기(남은 0단계 결과가 있으면
// 로그인과 상관없이 그 결과 화면) → 그다음 로그인 안 했으면 로그인(로그인 뒤 되살린 입고로 돌아가요), 했으면 첫 화면.
import { call, onChanged } from './api.js';
import { $, show, showing } from './dom.js';
import { initHome, renderHome } from './home.js';
import { initIntake, openStep2, resumeScan, startIntake } from './intake.js';
import { initLogin, showLogin } from './login.js';
import { initLookup, openLookup, openRecent } from './lookup.js';
import { initOutbox, openOutbox } from './outbox.js';
import { initSettings, openSettings } from './settings.js';

const gp0 = window.gp0;

/** 로그인 뒤에 열 화면(되살린 입고). */
let afterLogin = null;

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
    renderHome(app.status);
    return app.status;
  },
  signedIn() {
    return !!(app.status && app.status.signed_in);
  },
  goHome() {
    if (!app.signedIn()) {
      showLogin();
      return;
    }
    show('inv-home');
    renderHome(app.status);
  },
  async loggedIn() {
    await app.refresh();
    const next = afterLogin;
    afterLogin = null;
    if (next) await next();
    else app.goHome();
    call('inv_pump').catch(() => {});
  },
  async loggedOut() {
    afterLogin = null;
    await app.refresh();
    showLogin();
  },
  toStage0() {
    gp0.showHome();
  },
  intake: () => startIntake(),
  lookup: () => openLookup(),
  recent: () => openRecent(),
  outbox: () => openOutbox(),
  settings: () => openSettings(),
  /** 보내기 대기의 [고치기]로 초안이 된 묶음을 2/3으로 열어요. */
  openDraft: (d) => openStep2(d),
};

function wire() {
  initLogin(app);
  initHome(app);
  initIntake(app);
  initOutbox(app);
  initLookup(app);
  initSettings(app);
  for (const b of document.querySelectorAll('main[id^="inv-"] .back')) b.addEventListener('click', () => app.goHome());
  $('btn-inv-back').addEventListener('click', async () => {
    await app.refresh();
    app.goHome();
  });
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    try {
      await call('inv_app_opened');
      await call('inv_pump');
    } catch {
      // 다음에 다시 해요
    }
  });
  onChanged((status) => {
    if (status && typeof status === 'object') app.status = status;
    renderHome(app.status);
    // 보내기 대기를 보고 있으면 다시 그려요(고치는 칸을 열어 둔 동안은 그대로 둬요)
    if (showing() === 'inv-outbox' && !document.querySelector('#outbox-list .inv-extra:not([hidden])')) openOutbox();
  }).catch(() => {});
}

async function boot() {
  wire();
  gp0.ensureBook().then(gp0.renderBookLine).catch(() => {});
  await app.refresh();
  let draft = null;
  try {
    draft = await call('inv_draft_get');
  } catch {
    draft = null;
  }
  if (draft && draft.scanning) {
    const open = await resumeScan(draft);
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
  });
