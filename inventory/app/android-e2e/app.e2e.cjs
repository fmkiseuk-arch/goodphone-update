// 굳폰 재고 앱을 진짜 안드로이드(가상 폰)에서 켜 보는 시험. run.sh가 가상 폰을 켠 뒤에 불러요. 무엇을 보는지는 README.md에 있어요.
//   node app.e2e.cjs main     가(내보내는 판, R8) → 나(시험 판, 웹뷰에 붙어서)
//   node app.e2e.cjs camera   나9: 가상 카메라에 라벨 그림을 비춰 찍는 화면이 스스로 읽는지
// 걸음 하나가 떨어져도 끝까지 가요. 떨어진 것과 '걸리는 점'이 하나라도 있으면 끝 상태가 1이에요. 값은 모두 지어낸 것이에요.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  Logcat, Pc, Phone, TestServer, attachWeb, forwarder, labelPng, mask, outline, said, sleep, until,
} = require('./phone.cjs');

const PKG = 'kr.goodphone.inventory';
const need = (name) => {
  if (!process.env[name]) {
    console.error(`${name} 값이 없어요. run.sh로 돌려 주세요`);
    process.exit(2);
  }
  return process.env[name];
};
const STAGE = process.argv[2] || 'main';
const OUT = path.join(need('GP_OUT'), STAGE);
const PORT = Number(need('GP_PORT'));
const APK = { release: need('GP_APK_RELEASE'), debug: need('GP_APK_DEBUG') };
/** 이 시각(초)까지 끝내요. 작업의 시간 한도에 걸려 꺼지면 기록이 안 올라가서, 그 전에 스스로 멈춰요. */
const END = Number(process.env.GP_END || Date.now() / 1000 + 20 * 60);

/** 시험 사람(지어낸 이름). 내보내는 판은 웹뷰에 못 붙어서 자판으로 칠 수 있는 영문 이름을 써요. */
const TESTER = { name: 'tester', pin: '1234' };
const KIM = { name: '김시험', pin: '0420' };
const SUPPLIER = '시험거래처';
/** 시스템 막대에 이만큼(CSS px) 넘게 겹치면 가린 것으로 봐요. 글자 상자는 글자보다 조금 커요. */
const OVERLAP = 4;

fs.mkdirSync(OUT, { recursive: true });
const phone = new Phone({ out: OUT, pkg: PKG });
const web = { page: null, box: null, buttons: true };
const results = [];
const issues = [];
const problems = [];
let server = null;
let pc = null;
let logcat = null;
let now = '준비';
let from = 0; // 지금 걸음이 시작할 때의 logcat 자리
const began = Date.now();

const say = (t) => console.log(`${((Date.now() - began) / 1000).toFixed(0).padStart(4)}초 ${mask(t)}`);

function check(ok, why) {
  if (!ok) throw new Error(why);
}

/** 앱의 문제로 보이는 것. 걸음은 계속하고 끝에 모아서 알려요(하나라도 있으면 실패). 같은 것은 한 번만요. */
async function issue(text) {
  if (issues.some((x) => x.text === text)) return;
  issues.push({ step: now, text });
  say(`  [걸리는 점] ${text}`);
  say(`  그림: ${await phone.shot(`걸림-${text.slice(0, 24)}`)}`);
}

/** 화면에서 난 오류 · CSP 거절 · 타우리 거절. 마지막 걸음(나1)이 하나도 없는지 봐요. */
function problem(text) {
  if (problems.some((x) => x.text === text)) return;
  problems.push({ step: now, text });
  say(`  [화면 오류] ${text}`);
}

// ---- 웹뷰 안에서 도는 함수들(글로 넘어가니 바깥 이름을 쓰지 않아요) ----

/** CSP 거절과 타우리가 돌려준 권한 거절을 모아요. 앱이 받아서 화면 글로만 보이는 거절도 여기서는 보여요. */
function watchPage() {
  if (window.__gpWatch) return;
  const seen = [];
  window.__gpWatch = seen;
  document.addEventListener('securitypolicyviolation', (e) => {
    seen.push(`CSP 거절: ${e.violatedDirective} ← ${e.blockedURI || '글 안의 것'} (${e.sourceFile || ''}:${e.lineNumber || 0})`);
  });
  const hook = () => {
    const cbs = window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.callbacks;
    if (!cbs) return false;
    cbs.get = (id) => {
      const f = Map.prototype.get.call(cbs, id);
      return f && ((v) => {
        const t = typeof v === 'string' ? v : v && typeof v === 'object' && typeof v.message === 'string' ? v.message : '';
        if (/not allowed|forbidden|denied|\bACL\b/i.test(t)) seen.push(`타우리 거절: ${t}`);
        return f(v);
      });
    };
    return true;
  };
  if (hook()) return;
  const o = new MutationObserver(() => hook() && o.disconnect());
  o.observe(document, { childList: true, subtree: true });
}

const showing = () => web.page.eval(() => {
  const m = document.querySelector('main:not([hidden])');
  return m ? m.id : '';
});
const textOf = (sel) => web.page.eval((s) => {
  const e = document.querySelector(s);
  return e && !e.hidden ? e.textContent.trim() : '';
}, sel);
const valueOf = (sel) => web.page.eval((s) => document.querySelector(s).value, sel);
const invoke = (name, args) => web.page.eval(([n, a]) => window.__TAURI__.core.invoke(n, a), [name, args || {}]);

/** 화면의 크기와 칸 자리(CSS px, 보이는 창 기준). */
const place = (sel) => web.page.eval((s) => {
  const v = window.visualViewport;
  const r = s ? document.querySelector(s).getBoundingClientRect() : { left: 0, top: 0, right: 0, bottom: 0 };
  return {
    l: r.left - v.offsetLeft, t: r.top - v.offsetTop, r: r.right - v.offsetLeft, b: r.bottom - v.offsetTop,
    see: v.height, scale: v.scale, inner: window.innerHeight, dpr: window.devicePixelRatio,
  };
}, sel || '');

/** 맨 위와 맨 아래로 내렸을 때(그리고 늘 붙어 있는 아래 띠가) 시스템 막대와 겹치는 글 · 단추. top과 low는 막대 높이(CSS px). */
function underBars({ top, low, over }) {
  const main = document.querySelector('main:not([hidden])');
  const root = document.scrollingElement;
  const keep = root.scrollTop;
  const found = new Map();
  const look = (where, from, to, inside) => {
    const hit = (r, name) => {
      const px = Math.round(Math.min(r.bottom, to) - Math.max(r.top, from));
      const key = `${where} '${name.trim().replace(/\s+/g, ' ').slice(0, 30)}'`;
      if (r.width > 0 && r.height > 0 && px > Math.max(over, found.get(key) || 0)) found.set(key, px);
    };
    const walk = document.createTreeWalker(inside, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const n = walk.currentNode;
      if (!n.data.trim() || n.parentElement.closest('option, button')) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) hit(r, n.data);
    }
    for (const e of inside.querySelectorAll('button, input, select, textarea')) hit(e.getBoundingClientRect(), e.textContent || e.id);
  };
  const h = window.innerHeight;
  root.scrollTop = 0;
  look('위 막대에', 0, top, main);
  for (const bar of main.querySelectorAll('.bar')) look('아래 막대에', h - low, h, bar);
  root.scrollTop = root.scrollHeight;
  look('아래 막대에', h - low, h, main);
  root.scrollTop = keep;
  return [...found].map(([key, px]) => `${key} ${px}px`);
}

// ---- 웹 화면 움직이기 ----

/** 웹뷰의 자리(화면 px). 키보드가 올라오면 창이 통째로 밀려 올라가기도 해서, 그때는 다시 재요. */
async function measure() {
  const view = await until('웹뷰의 자리', async () => (await phone.nodes()).find((n) => n.cls === 'android.webkit.WebView' && n.box.r > n.box.l), 30_000, 500);
  web.box = view.box;
}

/** 웹뷰에 붙어 화면이 다 뜰 때까지 기다려요. */
async function attach() {
  if (web.page) await web.page.close();
  const got = await attachWeb(phone, say);
  web.page = got.page;
  web.kind = got.kind;
  await web.page.watch(problem);
  await until('화면이 다 뜸(invReady)', () => web.page.eval(() => document.body && document.body.dataset.invReady === '1'), 60_000);
  await web.page.eval(watchPage);
  await measure();
  say(`  ${got.kind}로 붙음 · 앱 ${got.pid} · 웹뷰 자리 [${web.box.l},${web.box.t}][${web.box.r},${web.box.b}] · ${await web.page.eval(() => navigator.userAgent)}`);
}

/** 화면 안에 모아 둔 거절을 가져와요. */
async function drain() {
  if (!web.page) return;
  for (const t of await web.page.eval(() => (window.__gpWatch || []).splice(0)).catch(() => [])) problem(t);
}

/** CSS px(보이는 창 기준) → 폰 화면 px. */
const toScreen = (p, x, y) => ({ x: web.box.l + x * p.scale * p.dpr, y: web.box.t + y * p.scale * p.dpr });

/** 누를 것을 찾아 그 가운데 자리를 줘요. 화면 밖이거나 아래 띠에 덮였으면 가운데로 밀어 올리고, 그래도 덮였으면 null. text가 있으면 그 글이 든 첫 것. */
const spot = (sel, text) => web.page.eval(([s, t]) => {
  const el = [...document.querySelectorAll(s)].find((e) => e.textContent.includes(t));
  if (!el || el.disabled || !el.getClientRects().length) return null;
  const v = window.visualViewport;
  const look = () => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const at = document.elementFromPoint(x, y);
    if (!at || !el.contains(at) || y < v.offsetTop || y > v.offsetTop + v.height) return null;
    return { x: x - v.offsetLeft, y: y - v.offsetTop, scale: v.scale, dpr: window.devicePixelRatio };
  };
  const now = look();
  if (now) return now;
  el.scrollIntoView({ block: 'center' });
  return look();
}, [sel, text || '']);

/** 단추 셋짜리 아래 막대의 윗변(px). 손짓으로 쓰는 막대는 얇고 비쳐서 앱을 가리지 않아요. */
const navTop = (nav) => (web.buttons && nav && nav.shown && nav.r - nav.l > nav.b - nav.t ? nav.t : 0);

/** 웹 화면의 단추나 칸을 손가락처럼 눌러요. 가운데가 시스템 막대나 키보드 밑이면 '걸리는 점'으로 적고, 시험은 이어 가게 화면 안에서 눌러요. */
async function tapWeb(sel, name, { text, limit = 20_000 } = {}) {
  let last = '';
  const p = await until(`${name} 누를 자리`, async () => {
    const got = await spot(sel, text);
    const same = got && JSON.stringify(got) === last; // 움직이는 중이면 멈출 때까지
    last = JSON.stringify(got);
    return same && got;
  }, limit, 150);
  const { nav, ime } = await phone.insets();
  if (ime && ime.shown) await measure();
  const at = toScreen(p, p.x, p.y);
  const wall = ime && ime.shown ? ['키보드', ime.t] : navTop(nav) ? ['아래 시스템 막대', navTop(nav)] : null;
  if (wall && at.y >= wall[1]) {
    await issue(`${name}의 가운데가 ${wall[0]} 밑에 있어서 손가락으로 못 눌러요(${Math.round(at.y)}px, ${wall[0]}는 ${wall[1]}px부터)`);
    await web.page.eval(([s, t]) => [...document.querySelectorAll(s)].find((e) => e.textContent.includes(t)).click(), [sel, text || '']);
    return;
  }
  await phone.tapAt(at.x, at.y);
}

/** 눌러서 다음 화면으로. */
async function go(sel, name, screen, limit = 20_000) {
  await tapWeb(sel, name);
  await until(`${name} → #${screen}`, async () => (await showing()) === screen, limit);
}

/** 키보드가 떠 있을 때 그 칸이 다 보이는지. 화면이 밀려 올라올 시간은 줘요. */
async function overKeyboard(sel, name) {
  let line = '';
  const ok = await until(name, async () => {
    await measure();
    const p = await place(sel);
    const { status, ime } = await phone.insets();
    const top = toScreen(p, 0, p.t).y;
    const low = toScreen(p, 0, p.b).y;
    line = `칸 ${Math.round(top)}~${Math.round(low)}px · 키보드 ${ime && ime.shown ? `${ime.t}px부터` : '자리 모름'} · 보이는 창 높이 ${Math.round(p.see)}(전체 ${p.inner}) CSS px`;
    return (!ime || !ime.shown || low <= ime.t + 1) && (!status || top >= status.b - 1) && p.b <= p.see + 1 && p.t >= -1;
  }, 8000, 500).catch(() => false);
  say(`  ${name}: ${line}`);
  if (!ok) await issue(`키보드가 올라오면 ${name}이 가려요: ${line}`);
}

/** 칸을 눌러 키보드로 쳐요. 한글은 자판 대신 웹뷰에 바로 넣어요(adb는 한글을 못 쳐요). */
async function typeWeb(sel, name, text, { korean = false, keep = false } = {}) {
  await tapWeb(sel, name);
  await until(`${name}에 커서`, () => web.page.eval((s) => document.activeElement === document.querySelector(s), sel), 10_000);
  await until(`${name}: 키보드가 올라옴`, () => phone.keyboard(), 40_000);
  await overKeyboard(sel, name);
  if (korean) await web.page.insert(text);
  else await phone.type(text);
  await until(`${name}에 '${text}'`, async () => (await valueOf(sel)) === text, 15_000);
  if (!keep) await phone.hideKeyboard();
}

/** 웹뷰가 화면에 알려 주는 막대 높이(CSS의 safe-area-inset). 실제 막대와 다르면 화면은 피할 수가 없어요(옛 웹뷰는 0이에요). */
const safeArea = () => web.page.eval(() => {
  const e = document.createElement('div');
  e.style.paddingTop = 'env(safe-area-inset-top)';
  e.style.paddingBottom = 'env(safe-area-inset-bottom)';
  document.body.append(e);
  const { paddingTop, paddingBottom } = getComputedStyle(e);
  e.remove();
  return `위 ${paddingTop} · 아래 ${paddingBottom}`;
});

/** 위아래 시스템 막대에 글자나 단추가 가리지 않는지(그림도 남겨요). */
async function bars(name) {
  await measure();
  const p = await place();
  const { status, nav } = await phone.insets();
  const css = (px) => px / p.dpr / p.scale;
  const top = status && status.shown ? css(Math.max(0, status.b - web.box.t)) : 0;
  const low = navTop(nav) ? css(Math.max(0, web.box.b - navTop(nav))) : 0;
  const hits = await web.page.eval(underBars, { top, low, over: OVERLAP });
  say(`  ${name}: 시스템 막대 위 ${Math.round(top)} · 아래 ${Math.round(low)} CSS px(웹뷰가 아는 것은 ${await safeArea()}), 겹친 것 ${hits.length} · 그림 ${await phone.shot(name)}`);
  if (hits.length) await issue(`${name}: 시스템 막대에 글자나 단추가 가려요: ${hits.slice(0, 6).join(' / ')}`);
}

// ---- 걸음 ----

/** 떨어진 까닭을 한 번에 알 수 있게: 그림 · 화면 나무 · 맨 앞 화면 · 웹 화면의 글 · logcat의 골라낸 줄. */
async function evidence(name) {
  say(`  그림: ${await phone.shot(`안됨-${name.slice(0, 40)}`)}`);
  const parts = [
    ['맨 앞 화면', async () => `${await phone.top()} · 앱 번호 ${await phone.pid()} · 키보드 ${await phone.keyboard()}`],
    ['화면 나무', async () => {
      const lines = outline(await phone.nodes());
      fs.writeFileSync(path.join(OUT, `나무-${String(phone.shots).padStart(2, '0')}.xml`), mask(phone.xml));
      return lines.slice(0, 70).join('\n');
    }],
    ['웹 화면', async () => (web.page ? JSON.stringify(await web.page.eval(() => {
      const m = document.querySelector('main:not([hidden])');
      return { 화면: m && m.id, 커서: document.activeElement && document.activeElement.id, 글: (m || document.body).innerText.slice(0, 1200) };
    })) : '붙지 않았어요')],
    ['logcat', async () => logcat.since(from, /FATAL|AndroidRuntime|\bANR\b|Fatal signal|chromium|Tauri|RustStdoutStderr|CameraX|Camera2|boxscan|goodphone/i).slice(-60).join('\n')],
  ];
  for (const [what, fn] of parts) {
    let text = '';
    try {
      text = await fn();
    } catch (e) {
      text = `못 받음: ${e.message}`;
    }
    say(`  -- ${what} --\n${text || '(없음)'}`);
  }
}

async function step(name, fn) {
  now = name;
  from = logcat.mark();
  const t0 = Date.now();
  const took = () => `${Math.round((Date.now() - t0) / 1000)}초`;
  say(`== ${name}`);
  let why = '';
  try {
    await fn();
  } catch (e) {
    why = e.message;
  }
  await drain();
  const dead = logcat.crashes();
  if (dead.length) why = `${why ? `${why} · ` : ''}앱이 죽었어요\n${dead.join('\n--\n')}`;
  results.push({ name, ok: !why, why, took: took() });
  say(`   ${why ? '안 됐어요' : '됐어요'} (${took()})${why ? `: ${why}` : ''}`);
  if (why) await evidence(name);
  return !why;
}

/** 시험 판을 첫 화면으로([처음]): 앱이 이상하면 껐다 켜고, 만들던 입고는 버려요. */
async function home() {
  const good = web.page && (await phone.top().catch(() => '')).startsWith(`${PKG}/.MainActivity`)
    && (await showing().then((s) => s.startsWith('inv-') && s !== 'inv-login', () => false));
  if (!good) {
    say('  앱을 껐다 켜요');
    await phone.stop();
    await phone.launch();
    await attach();
  }
  await phone.hideKeyboard();
  check((await showing()) !== 'inv-login', '로그인이 풀려 있어요');
  if ((await showing()) !== 'inv-home') {
    await web.page.eval(() => document.querySelector('main:not([hidden]) .back').click());
    await until('첫 화면', async () => (await showing()) === 'inv-home', 20_000);
  }
  if (await invoke('inv_draft_get')) await invoke('inv_draft_drop');
}

// ---- 찍는 화면(코틀린)과 입고 ----

const saying = (text) => (n) => said(n) === text;
const saysNumber = (number) => (n) => said(n).includes(number);

let darkCamera = false;

/** 찍는 화면에서 [직접 넣기]로 번호 하나. */
async function byHand(number, shots = false) {
  await phone.node('찍는 화면(직접 넣기 단추)', saying('직접 넣기'), 60_000);
  // [직접 넣기]를 누른 순간의 카메라 화면이 라벨 사진이 돼요: 카메라 화면이 나올 때까지 기다려요(한 번 안 나왔으면 다음부터는 짧게)
  let lit = 0;
  await until('카메라 화면이 나옴', async () => {
    lit = await phone.lit({ l: 0.15, r: 0.85, t: 0.14, b: 0.4 });
    return lit > 0.3;
  }, darkCamera ? 5_000 : 45_000, 1000).catch((e) => {
    darkCamera = true;
    say(`  ${e.message}`);
  });
  say(`  찍는 화면: 까맣지 않은 점 ${Math.round(lit * 100)}%${shots ? ` · 그림 ${await phone.shot('찍는 화면')}` : ''}`);
  await phone.tap(await phone.node('[직접 넣기]', saying('직접 넣기')));
  const isBox = (n) => n.cls.endsWith('EditText');
  await phone.tap(await phone.node('번호 칸', isBox));
  await phone.type(number);
  await phone.node(`번호 칸에 ${number}`, (n) => isBox(n) && n.text === number);
  if (shots) await phone.shot('직접 넣기 창');
  const save = await phone.node('[저장]', saying('저장'));
  const { ime } = await phone.insets();
  if (ime && ime.shown && (save.box.t + save.box.b) / 2 >= ime.t) {
    await issue(`찍는 화면의 번호 넣는 창에서 [저장]이 키보드에 가려요(${save.box.b}px, 키보드는 ${ime.t}px부터)`);
    await phone.hideKeyboard();
    await phone.tap(await phone.node('[저장]', saying('저장')));
  } else await phone.tap(save);
  await phone.node(`찍은 목록에 ${number}`, (n) => !isBox(n) && saysNumber(number)(n), 20_000);
}

/** [완료] → 앱 화면으로. */
async function scanDone() {
  await phone.tap(await phone.node('[완료]', saying('완료')));
  await until('찍는 화면이 닫힘', async () => (await phone.top()) === `${PKG}/.MainActivity`, 40_000);
}

/** 1/3: 거래처를 고르고 1대라고 적고 [찍기]. picker면 폰의 고르는 창에서 손으로 골라요. */
async function intake1({ picker = false } = {}) {
  await go('#btn-intake', '[입고]', 'inv-intake1');
  await until('거래처 목록', () => web.page.eval(() => document.querySelector('#in-supplier').options.length > 1), 30_000);
  if (picker) {
    await tapWeb('#in-supplier', '거래처 칸');
    const item = await phone.node(`거래처 고르는 창의 ${SUPPLIER}`, saying(SUPPLIER), 20_000);
    await phone.shot('거래처 고르는 창');
    await phone.tap(item);
  } else {
    await web.page.eval((name) => {
      const s = document.querySelector('#in-supplier');
      s.value = [...s.options].find((o) => o.textContent === name).value;
      s.dispatchEvent(new Event('change', { bubbles: true }));
    }, SUPPLIER);
  }
  await until('거래처가 골라짐', () => web.page.eval((name) => document.querySelector('#in-supplier').selectedOptions[0].textContent === name, SUPPLIER), 10_000);
  await typeWeb('#in-declared', '몇 대 칸', '1');
  if (picker) await bars('입고 1단계');
}

/** 찍기 → 2/3에 1대가 라벨 사진과 함께 있어요. 카메라가 늦어 사진이 안 붙었으면 빼고 다시 찍어요(앱도 그렇게 하라고 해요). */
async function scanOne(number, shots) {
  await tapWeb('#btn-scan', '[찍기]');
  for (let i = 0; ; i += 1) {
    await byHand(number, shots && i === 0);
    await scanDone();
    await until('입고 2단계', async () => (await showing()) === 'inv-intake2', 30_000);
    await until(`목록에 ${number} 1대`, () => web.page.eval((n) => {
      const cards = [...document.querySelectorAll('#intake-phones article.card')];
      return cards.length === 1 && cards[0].textContent.includes(n);
    }, number), 15_000);
    const draft = await invoke('inv_draft_get');
    if (draft.phones[0].phone.photo) return draft;
    check(i < 2, `직접 넣은 번호에 라벨 사진이 세 번 다 안 붙었어요: ${JSON.stringify(draft.phones[0])}`);
    say('  라벨 사진이 안 붙어서 이 폰을 빼고 다시 찍어요');
    await tapWeb('#intake-phones button.take-out', '[이 폰 빼기]');
    await tapWeb('#btn-confirm-ok', '[확인]');
    await until('폰이 빠짐', async () => (await invoke('inv_draft_get')).phones.length === 0, 10_000);
    await tapWeb('#btn-more', '[더 찍기]');
  }
}

/** 2/3 → 3/3: 미리 검사를 보고 번호를 한 번 더 쳐요. */
async function toRegister(number, shots) {
  await until('미리 검사가 새로 들어옴 1대', async () => (await textOf('#check-line')).startsWith('새로 들어옴 1대'), 40_000);
  await typeWeb('.retype-box[data-i="0"]', '한 번 더 치는 칸', number);
  if (shots) await bars('입고 2단계');
  await go('#btn-to-register', '[등록 단계로]', 'inv-intake3');
  const sum = await textOf('#register-summary');
  check(sum.includes(SUPPLIER) && sum.includes('1대') && sum.includes('창동'), `3/3의 요약이 달라요: ${sum}`);
  if (shots) await bars('입고 3단계');
}

/** 서버(PC 주소)에 그 묶음이 하나 있고 폰 한 대와 사진이 들어갔는지. */
async function onServer(id, number, limit) {
  await until('서버에 그 묶음이 들어감', async () => (await pc.pending()).some((b) => b.batch_id === id), limit, 1000);
  const got = await until('라벨 사진이 서버에 올라감', async () => {
    const b = await pc.batch(id);
    return (b.units[0].photos || []).some((p) => p.status === 'stored') && b;
  }, 150_000, 2000);
  check(got.units.length === 1 && got.units[0].number === number, `서버의 묶음이 달라요: ${JSON.stringify(got.units).slice(0, 300)}`);
  const jpg = await pc.photo(got.units[0].photos.find((p) => p.status === 'stored').sha256);
  check(jpg.length > 2000 && jpg[0] === 0xff && jpg[1] === 0xd8, `서버의 라벨 사진이 그림이 아니에요(${jpg.length}바이트)`);
  fs.writeFileSync(path.join(OUT, `서버의-라벨-사진-${number}.jpg`), jpg);
  const same = (await pc.pending()).filter((b) => b.batch_id === id).length;
  check(same === 1, `같은 묶음이 서버에 ${same}번 들어갔어요`);
  say(`  서버: 묶음 1 · ${number} · 라벨 사진 ${Math.round(jpg.length / 1024)}KB`);
}

/** 폰에서 시험 서버에 닿는지(이어지기만 보고 끊어요). */
const reachable = async () => (await phone.sh(`timeout 8 nc -w 3 10.0.2.2 ${PORT} </dev/null >/dev/null 2>&1; echo $?`, { loose: true, limit: 20_000 })).trim() === '0';

/** 지어낸 라벨 그림을 폰의 사진첩에 넣고 공유 → 앱이 읽어요(진짜 zxing). */
async function shareLabel(number, tag) {
  const file = path.join(OUT, `라벨-${number}.png`);
  fs.writeFileSync(file, labelPng(`S${number}`));
  const name = `gp-${tag}.png`;
  await phone.adb(['push', file, `/sdcard/Pictures/${name}`]);
  const uri = await until('사진첩에 그림이 들어감', async () => {
    const call = await phone.sh(`content call --uri content://media --method scan_file --arg /storage/emulated/0/Pictures/${name}`, { loose: true });
    const direct = /content:\/\/media\/[\w/]+\/\d+/.exec(call);
    if (direct) return direct[0];
    const row = await phone.sh(`content query --uri content://media/external/images/media --projection _id --where "_display_name='${name}'"`, { loose: true });
    const id = /_id=(\d+)/.exec(row);
    return id && `content://media/external/images/media/${id[1]}`;
  }, 30_000, 1000);
  say(`  사진첩 주소 ${uri}`);
  const how = `-a android.intent.action.SEND -t image/png -d ${uri} --eu android.intent.extra.STREAM ${uri} --grant-read-uri-permission`;
  const out = await phone.sh(`am start -W -p ${PKG} ${how}`, { limit: 60_000 });
  check(!/Error/.test(out), `공유로 앱이 안 열려요: ${out.trim().slice(0, 300)}`);
  await phone.node(`사진에서 읽은 번호 ${number}`, saysNumber(number), 60_000);
  const lines = (await phone.nodes()).map(said).filter(Boolean);
  say(`  ${lines.slice(0, 12).join(' | ')} · 그림 ${await phone.shot('라벨 사진 공유')}`);
  check(lines.some((t) => /1대/.test(t) && /아이폰 1/.test(t)), `사진에서 1대라고 하지 않아요: ${lines.join(' | ')}`);
  await phone.tap(await phone.node('[완료]', saying('완료')));
  await until('사진 화면이 닫힘', async () => !(await phone.top()).includes('PhotoImportActivity'), 20_000);
}

/** 앱을 깔아요(먼저 있던 것은 지워요: 두 판은 서명이 달라요). */
async function install(apk) {
  await phone.adb(['uninstall', PKG], { loose: true });
  const out = await phone.adb(['install', '-r', '-t', apk], { limit: 240_000 });
  check(/Success/.test(out), `깔리지 않아요: ${out.trim().slice(0, 300)}`);
}

// ---- 가. 내보내는 판(R8) ----

async function releaseStage() {
  const isBox = (n) => n.cls.endsWith('EditText');
  /** 첫 화면의 [찍어서 처리]. 누르면 나오는 화면의 제목도 같은 글이라, 첫 화면에만 있는 [재고조사]도 같이 봐요. */
  const homeUp = () => until('첫 화면([찍어서 처리])', async () => {
    const all = await phone.nodes();
    return all.some(saying('재고조사')) && all.find(saying('찍어서 처리'));
  }, 90_000, 500);

  const ok = await step('가1 내보내는 판(R8)이 깔리고, 켜면 로그인 화면이 보여요', async () => {
    await install(APK.release);
    say(`  ${(await phone.launch()).trim().split('\n').join(' · ')}`);
    await phone.node('로그인 화면의 글', (n) => said(n).includes('이름과 비밀번호로 로그인'), 90_000);
    await phone.node('[로그인]', saying('로그인'));
    check((await phone.nodes()).filter(isBox).length === 2, '이름 · 비밀번호 칸이 둘이 아니에요');
    await phone.shot('내보내는 판 로그인');
  });
  if (!ok) return;
  if (!await step('가2 이름 · 비밀번호를 치고 로그인하면 첫 화면이 보여요', async () => {
    await phone.tap(await phone.node('이름 칸', isBox));
    await until('키보드가 올라옴', () => phone.keyboard(), 40_000);
    await phone.type(TESTER.name);
    await phone.node('이름 칸에 친 이름', (n) => isBox(n) && n.text === TESTER.name, 15_000);
    await phone.hideKeyboard();
    await phone.tap(await phone.node('비밀번호 칸', (n) => isBox(n) && n.password));
    await until('키보드가 다시 올라옴', () => phone.keyboard(), 40_000); // 커서가 옮겨 간 뒤에 쳐요
    await phone.type(TESTER.pin);
    // 비밀번호 칸의 글은 점으로만 보여요. 아예 안 보여 주는 판도 있어서 못 봐도 넘어가요(로그인이 되는지로 알 수 있어요)
    await phone.node('비밀번호 칸에 네 글자', (n) => isBox(n) && n.password && [...n.text].length === TESTER.pin.length, 6_000).catch((e) => say(`  ${e.message}`));
    await phone.hideKeyboard();
    await phone.tap(await phone.node('[로그인]', saying('로그인')));
    await homeUp();
    await phone.shot('내보내는 판 첫 화면');
  })) return;
  await step('가3 뒤로 가기로 나갔다 다시 켜도 로그인이 남아 있어요', async () => {
    await phone.key('KEYCODE_BACK');
    await until('앱이 뒤로 물러남', () => phone.away(), 20_000);
    await phone.launch();
    await homeUp();
  });
  await step('가4 앱을 죽였다 켜도 로그인이 남아 있어요', async () => {
    await phone.stop();
    await phone.launch();
    await homeUp();
    check(!(await phone.nodes()).some(isBox), '로그인 칸이 다시 보여요');
  });
  await step('가5 [찍어서 처리] → 카메라 허락 물음 → 찍는 화면 → 넣은 번호가 앱 목록에 있어요', async () => {
    await phone.tap(await homeUp());
    const next = await phone.node('카메라 허락 물음이나 찍는 화면', (n) => /permission_allow(_foreground_only)?_button$/.test(n.id) || said(n) === '직접 넣기', 40_000);
    if (said(next) !== '직접 넣기') {
      await phone.shot('카메라 허락 물음');
      await phone.tap(next);
    }
    await byHand('GPTEST0005', true);
    await scanDone();
    await phone.node('앱 목록에 GPTEST0005', saysNumber('GPTEST0005'), 60_000);
    await phone.shot('내보내는 판 찍어서 처리');
    await phone.key('KEYCODE_BACK');
    await homeUp();
  });
  await step('가6 라벨 사진을 공유하면 내보내는 판도 읽어요(줄일 때 바코드 읽기가 안 지워졌어요)', () => shareLabel('GPTEST0006', 'release'));
}

// ---- 나. 시험 판(웹뷰에 붙어서) ----

async function debugStart() {
  await install(APK.debug);
  await phone.launch();
  await attach();
  // 처음 뜰 때의 거절까지 보게, 지켜보는 것을 맨 먼저 넣고 한 번 새로 그려요
  await web.page.onNew(watchPage);
  await web.page.reload();
  await until('새로 그린 화면', () => web.page.eval(() => window.__gpWatch && document.body && document.body.dataset.invReady === '1'), 60_000);
  check((await showing()) === 'inv-login', `처음 켰는데 로그인 화면이 아니에요: ${await showing()}`);
}

async function login() {
  await typeWeb('#login-name', '이름 칸', KIM.name, { korean: true });
  await typeWeb('#login-pin', '비밀번호 칸', KIM.pin, { keep: true });
  await phone.key('KEYCODE_ENTER');
  await until('첫 화면', async () => {
    const note = await textOf('#login-msg');
    if (note && !note.startsWith('로그인하는 중')) throw Object.assign(new Error(`로그인이 안 돼요: ${note}`), { fatal: true });
    return (await showing()) === 'inv-home';
  }, 90_000);
  await phone.hideKeyboard();
}

async function debugStage() {
  if (!await step('나0 시험 판이 깔리고 웹뷰에 붙어요', debugStart)) return;

  await step('나2 로그인 화면: 키보드가 비밀번호 칸을 안 가리고, 내려가면 화면이 돌아오고, 시스템 막대에 글자가 안 가려요', async () => {
    await bars('로그인 화면');
    const before = await place();
    await tapWeb('#login-pin', '비밀번호 칸');
    await until('키보드가 올라옴(mInputShown=true)', () => phone.keyboard(), 40_000);
    await overKeyboard('#login-pin', '비밀번호 칸');
    say(`  그림 ${await phone.shot('로그인 화면과 키보드')}`);
    await phone.hideKeyboard();
    let after = null;
    await until('키보드가 내려가면 화면 높이가 돌아옴', async () => {
      after = await place();
      return Math.abs(after.see - before.see) <= 1 && after.inner === before.inner;
    }, 15_000).catch((e) => {
      throw new Error(`${e.message}: 앞 ${before.see}/${before.inner} → 뒤 ${after && after.see}/${after && after.inner} CSS px`);
    });
  });
  if (!await step('나2 한글 이름과 비밀번호로 로그인하면 첫 화면이 보여요', async () => {
    await login();
    await until('근무 매장 줄', async () => (await textOf('#home-work')).includes('창동'), 20_000);
    await bars('첫 화면');
  })) return;

  await phone.sh(`pm grant ${PKG} android.permission.CAMERA`);
  await step('나3 입고: 찍는 화면에서 직접 넣고 [등록]하면 서버에 묶음과 라벨 사진이 있어요', async () => {
    await home();
    await intake1({ picker: true });
    const draft = await scanOne('GPTEST0001', true);
    await toRegister('GPTEST0001', true);
    await tapWeb('#btn-register', '[등록]');
    await until('등록했어요', async () => /^등록했어요 · 확인 대기 1대/.test(await textOf('#register-done-line')), 60_000)
      .catch(async (e) => { throw new Error(`${e.message} · 화면 글: ${await textOf('#register-msg')} ${await textOf('#register-done-line')}`); });
    await phone.shot('등록했어요');
    await onServer(draft.batch_id, 'GPTEST0001', 30_000);
    await go('#btn-done-home', '[첫 화면으로]', 'inv-home');
  });

  await step('나4 라벨 사진을 공유하면 앱이 읽어 목록에 넣어요', async () => {
    await home();
    await shareLabel('GPTEST0002', 'debug');
  });

  await step('나5 비행기 모드에서 [등록]하면 대기에 두고, 끄면 저절로 한 번만 서버에 들어가요', async () => {
    await home();
    await intake1();
    const draft = await scanOne('GPTEST0003');
    await toRegister('GPTEST0003');
    await phone.sh('cmd connectivity airplane-mode enable');
    try {
      await until('인터넷이 끊김', async () => (await phone.sh('settings get global airplane_mode_on')).trim() === '1' && !(await reachable()), 60_000, 1000);
      await tapWeb('#btn-register', '[등록]');
      await until('보내기 대기 글', async () => (await textOf('#register-done-line')).startsWith('보내기 대기에 넣었어요. 연결되면 저절로 보내요'), 90_000);
      await phone.shot('비행기 모드 등록');
      await go('#btn-done-home', '[첫 화면으로]', 'inv-home');
      await until('첫 화면의 보내기 대기 1건', async () => (await textOf('#btn-outbox')) === '보내기 대기 1건', 20_000);
      await go('#btn-outbox', '[보내기 대기]', 'inv-outbox');
      await until('보내기 대기의 묶음 줄', async () => (await textOf('#outbox-list')).includes(SUPPLIER), 15_000);
      await bars('보내기 대기');
      check(!(await pc.pending()).some((b) => b.batch_id === draft.batch_id), '끊겼는데 서버에 묶음이 있어요');
    } finally {
      await phone.sh('cmd connectivity airplane-mode disable');
    }
    await until('인터넷이 다시 됨', reachable, 90_000, 2000);
    await onServer(draft.batch_id, 'GPTEST0003', 150_000);
    await until('보내기 대기가 빔', async () => (await textOf('#outbox-list')).includes('보낼 것이 없어요'), 60_000);
  });

  await step('나6 찍던 목록이 있을 때 앱이 죽어도 목록과 로그인이 남아요', async () => {
    await home();
    await intake1();
    await tapWeb('#btn-scan', '[찍기]');
    await byHand('GPTEST0004');
    await until('찍던 목록이 폰에 적힘', async () => (await phone.sh(`run-as ${PKG} cat files/scans/result-draft.json`, { loose: true })).includes('GPTEST0004'), 20_000);
    await phone.stop();
    await phone.launch();
    await attach();
    await until('찍던 목록이 입고 2단계에', async () => (await showing()) === 'inv-intake2' && (await textOf('#intake-phones')).includes('GPTEST0004'), 30_000);
    await phone.shot('죽었다 켠 뒤의 목록');
    // 입고 중 뒤로 가기: 앱이 닫히지 않고 첫 화면으로 가요(목록은 남아요)
    await phone.key('KEYCODE_BACK');
    await until('뒤로 가기 → 첫 화면', async () => (await showing()) === 'inv-home', 15_000);
    check((await phone.top()).startsWith(PKG), '입고 중 뒤로 가기에 앱이 닫혔어요');
    check((await invoke('inv_draft_get')).phones.length === 1, '뒤로 가기 뒤에 찍던 목록이 없어요');
  });

  await step('나7 뒤로 가기: 입고 중에는 앱이 안 닫히고, 첫 화면에서는 뒤로 물러났다가 그대로 돌아와요', async () => {
    await home();
    await go('#btn-intake', '[입고]', 'inv-intake1');
    await phone.key('KEYCODE_BACK');
    await until('뒤로 가기 → 첫 화면', async () => (await showing()) === 'inv-home', 15_000);
    check((await phone.top()).startsWith(PKG), '입고 1단계에서 뒤로 가기에 앱이 닫혔어요');
    const pid = await phone.pid();
    await phone.key('KEYCODE_BACK');
    await until('앱이 뒤로 물러남', () => phone.away(), 20_000);
    await phone.launch();
    if ((await phone.pid()) !== pid) say('  물러난 사이에 앱이 새로 떴어요');
    if ((await phone.pid()) !== pid || !(await showing().catch(() => ''))) await attach();
    await until('돌아온 첫 화면', async () => (await showing()) === 'inv-home', 30_000);
    await phone.shot('돌아온 첫 화면');
  });

  await step('나8 [상담]이 열리고 계산이 나오고, 접수 화면이 열려요', async () => {
    await home();
    await go('#btn-consult', '[상담]', 'inv-consult');
    await until('기준 날짜 줄', async () => (await textOf('#inv-consult .cs-asof')).includes('기준'), 60_000);
    await typeWeb('#devq', '단말 칸', '시험폰', { korean: true, keep: true });
    await phone.shot('상담 단말 목록');
    await tapWeb('#inv-consult .cs-list .cs-list-item', '단말 목록의 시험폰', { text: '시험폰' });
    const price = await until('계산한 금액', () => web.page.eval(() => {
      const t = [...document.querySelectorAll('#csResult .cs-opt strong')].map((e) => e.textContent.trim());
      return t.length > 0 && t.every((x) => /^[\d,]+원$/.test(x)) && t.join(' · ');
    }), 30_000);
    say(`  ${await valueOf('#devq')}: ${price}`);
    await phone.hideKeyboard();
    await bars('상담 화면');
    await tapWeb('#inv-consult section.slip button', '[접수]', { text: '접수' });
    await until('접수 칸', () => web.page.eval(() => !!document.querySelector('#slip-cust-name')), 20_000);
    await phone.hideKeyboard();
    await bars('접수 화면');
  });

  await step('나1 끝까지 화면 오류 · CSP 거절 · 타우리 권한 거절이 하나도 없어요', async () => {
    for (const l of logcat.since(0, / E Tauri\/Console: /)) problem(`logcat: ${l.replace(/^.*Tauri\/Console: /, '')}`);
    check(!problems.length, `${problems.length}개 있어요\n${problems.map((p) => `   [${p.step}] ${p.text}`).join('\n')}`);
  });
}

// ---- 나9. 카메라에 비춘 라벨 ----

async function cameraStage() {
  await step('나9 카메라에 비춘 라벨을 찍는 화면이 스스로 읽어 목록에 넣어요', async () => {
    await install(APK.debug);
    await phone.sh(`pm grant ${PKG} android.permission.CAMERA`);
    await phone.launch();
    await attach();
    await login();
    await tapWeb('#btn-act', '[찍어서 처리]');
    await phone.node('찍는 화면', saying('직접 넣기'), 60_000);
    await phone.shot('카메라에 비춘 라벨');
    await phone.node('스스로 읽은 GPTEST0009', saysNumber('GPTEST0009'), 60_000);
    await phone.shot('스스로 읽은 라벨');
    await scanDone();
    await until('앱 목록에 GPTEST0009', async () => (await textOf('#act-rows')).includes('GPTEST0009'), 30_000);
  });
}

// ---- 처음과 끝 ----

async function prepare() {
  server = new TestServer(need('GP_SERVER_BIN'), path.join(OUT, '시험-서버.log'));
  const url = await server.ready();
  await server.say(`door person ${TESTER.name} ${TESTER.pin} 다산`);
  // 오늘 창동에 출근한 것으로 해요(출근 전이면 등록이 거절돼요). 시험하다 자정이 지나도 되게 가끔 다시 말해요.
  const work = () => Promise.all([TESTER, KIM].map((p) => server.say(`work today ${p.name} 창동`)));
  await work();
  setInterval(() => work().catch(() => {}), 60_000).unref();
  for (const t of ['seed sales_demo', 'price demo', 'seed slips_demo']) await server.say(t);
  pc = new Pc(await server.say('pc public_url'));
  await pc.login();
  await forwarder(PORT, url);
  logcat = new Logcat(phone, path.join(OUT, 'logcat.txt'));
  // 못 닿아도 가 봐요: 로그인 걸음이 떨어지면서 앱이 뭐라고 하는지까지 남아요
  await until('가상 폰에서 시험 서버에 닿음', reachable, 90_000, 2000)
    .catch(async (e) => say(`${e.message}\n${await phone.sh(`timeout 8 nc -w 3 10.0.2.2 ${PORT} </dev/null; echo "nc $?"; ip addr; ip route show table all | head -n 20`, { loose: true })}`));
  say(`시험 서버 준비됨 · 폰 화면 ${(await phone.sh('wm size; wm density')).trim().split('\n').join(' · ')}`);
  say(`웹뷰 ${(await phone.sh('dumpsys webviewupdate', { loose: true })).split('\n').find((l) => l.includes('Current WebView package'))?.trim() || '판 모름'}`);
  web.buttons = (await phone.sh('settings get secure navigation_mode', { loose: true })).trim() !== '2';
  say(`시스템 막대 ${JSON.stringify(await phone.insets())} · 아래 막대는 ${web.buttons ? '단추 셋' : '손짓'}`);
}

function report() {
  const bad = results.filter((r) => !r.ok);
  const line = (r) => `[${r.ok ? '됐어요' : '안 됐어요'}] ${r.name} (${r.took})${r.ok ? '' : `\n    ${r.why.split('\n').slice(0, 6).join('\n    ')}`}`;
  const text = ['', `==== 결과(${STAGE}) ====`, ...results.map(line), '', `걸리는 점 ${issues.length}개`, ...issues.map((x) => `- [${x.step.split(' ')[0]}] ${x.text}`)].join('\n');
  console.log(mask(text));
  fs.writeFileSync(path.join(OUT, '결과.txt'), mask(text));
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, mask([
      `### 안드로이드 ${process.env.GP_API || ''} · ${STAGE}: ${bad.length || issues.length ? `안 된 걸음 ${bad.length} · 걸리는 점 ${issues.length}` : '모두 됐어요'}`, '',
      ...results.map((r) => `- ${r.ok ? '됐어요' : '**안 됐어요**'} ${r.name}${r.ok ? '' : `: ${r.why.split('\n')[0]}`}`),
      ...issues.map((x) => `- **걸리는 점** ${x.text}`), '', '',
    ].join('\n')));
  }
  return bad.length || issues.length || !results.length ? 1 : 0;
}

let finishing = false;
async function finish() {
  if (finishing) return;
  finishing = true;
  await Promise.race([drain().catch(() => {}), sleep(5000)]);
  const code = report();
  if (web.page) await web.page.close();
  if (logcat) await logcat.stop();
  if (server) await server.stop();
  process.exit(code);
}

(async () => {
  setTimeout(async () => {
    results.push({ name: `${now} — 여기서 시간이 다 됐어요`, ok: false, why: '정해 둔 시간 안에 못 끝냈어요', took: '' });
    await Promise.race([evidence('시간이 다 됨').catch(() => {}), sleep(60_000)]);
    finish();
  }, Math.max(1000, END * 1000 - Date.now())).unref();
  try {
    await prepare();
    if (STAGE === 'camera') await cameraStage();
    else {
      await releaseStage();
      await debugStage();
    }
  } catch (e) {
    results.push({ name: now, ok: false, why: e.stack || e.message, took: '' });
  }
  await finish();
})();
