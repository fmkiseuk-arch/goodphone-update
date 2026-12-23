// 굳폰 재고 앱을 진짜 안드로이드(가상 폰)에서 켜 보는 시험. run.sh가 가상 폰을 켠 뒤에 불러요. 무엇을 보는지는 README.md에 있어요.
//   node app.e2e.cjs main     가(내보내는 판, R8) → 나(시험 판, 웹뷰에 붙어서)
//   node app.e2e.cjs camera   나9: 가상 카메라에 라벨 그림을 비춰 찍는 화면이 스스로 읽는지
// 걸음 하나가 떨어져도 끝까지 가요. 떨어진 것과 '걸리는 점'이 하나라도 있으면 끝 상태가 1이에요. 값은 모두 지어낸 것이에요.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  Logcat, Pc, Phone, RawPage, TestServer, attachWeb, forwarder, labelPng, mask, outline, said, sleep, until,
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
/** 앱 화면이 켜지는 가장 낮은 웹뷰(README의 '쓸 수 있는 폰'. 코드와 맞는지는 ui-test가 봐요). 더 옛것이면 안내와 네이티브 화면만 봐요. */
const OLDEST = Number(/Chrome\)은 \*\*(\d+)부터/.exec(fs.readFileSync(path.join(__dirname, '../../README.md'), 'utf8'))[1]);
/** 이 웹뷰부터 시스템 막대를 스스로도 피해요. 그래야 앱이 비운 자리를 또 비우는지(두 번 띄는지) 볼 수 있어요. */
const PADS_ITSELF = 144;

fs.mkdirSync(OUT, { recursive: true });
const phone = new Phone({ out: OUT, pkg: PKG });
const web = { page: null, kind: '', port: 0, box: null, buttons: true, version: 0, old: false, quiet: false };
const results = [];
const issues = [];
const problems = [];
const unseen = []; // 이 판에서는 못 보는 것(끝에 적어요)
let server = null;
let pc = null;
let logcat = null;
let sdk = 0;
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

/** 화면에서 난 오류 · CSP 거절 · 타우리 거절. 나1이 하나도 없는지 봐요. */
function problem(text) {
  if (web.quiet || problems.some((x) => x.text === text)) return;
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
/** 그 칸(줄)의 위 · 가운데 · 아래를 덮은 것들. 안 가렸으면 비어 있어요. */
const covers = (sel) => web.page.eval((s) => {
  const el = document.querySelector(s);
  const r = el.getBoundingClientRect();
  return [r.top + 2, (r.top + r.bottom) / 2, r.bottom - 2].map((y) => {
    const at = document.elementFromPoint(r.left + r.width / 2, y);
    if (at && el.contains(at)) return '';
    return at ? at.id || at.className || at.tagName : '화면 밖';
  }).filter(Boolean);
}, sel);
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
  const got = await attachWeb(phone, say, web.kind);
  web.page = got.page;
  web.kind = got.kind;
  web.port = got.port;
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

/** 웹뷰가 화면에 알려 주는 막대 높이(CSS의 safe-area-inset). 앱이 자리를 비우니 0이어야 해요. 아니면 화면이 같은 자리를 또 비워요. */
const safeArea = () => web.page.eval(() => {
  const e = document.createElement('div');
  e.style.padding = 'env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  document.body.append(e);
  const { padding } = getComputedStyle(e);
  e.remove();
  return padding;
});

/**
 * 앱이 비운 자리가 맞는지: 웹뷰가 시스템 막대 사이(키보드가 떠 있으면 그 위)에 꼭 맞고, 그 안에서 또 비우지 않아요.
 * 맞으면 빈 글, 아니면 무엇이 다른지.
 */
async function room() {
  await measure();
  const { status, nav, ime } = await phone.insets();
  check(status && nav, '시스템 막대의 자리를 못 읽었어요(dumpsys window)');
  const all = [status, nav, ime].filter(Boolean);
  const want = { l: 0, t: status.shown ? status.b : 0, r: Math.max(...all.map((x) => x.r)), b: Math.max(...all.map((x) => x.b)) };
  if (nav.shown) {
    if (nav.r - nav.l > nav.b - nav.t) want.b = nav.t;
    else if (nav.l > 0) want.r = nav.l; // 옆으로 돌린 폰은 막대가 옆에 있어요
    else want.l = nav.r;
  }
  if (ime && ime.shown) want.b = Math.min(want.b, ime.t);
  const box = (x) => `[${x.l},${x.t}][${x.r},${x.b}]`;
  const p = await place();
  const safe = await safeArea();
  return [
    ['l', 't', 'r', 'b'].some((k) => Math.abs(web.box[k] - want[k]) > 2) && `웹 화면이 ${box(web.box)}에 있어요. 막대와 키보드를 피하면 ${box(want)}예요`,
    safe !== '0px' && `화면이 안에서 막대 자리를 또 비워요(${safe})`,
    Math.abs(p.see * p.scale - p.inner) > 1 && `화면 안의 보이는 창이 또 줄었어요(${Math.round(p.see)}, 전체 ${p.inner} CSS px)`,
  ].filter(Boolean).join(' · ');
}

/** 자리가 맞는지 봐요. 막 돌리거나 켠 뒤에는 그리는 동안 다를 수 있어서 조금 기다려요. */
async function fits(name) {
  let off = '';
  await until(name, async () => {
    off = await room();
    return !off;
  }, 8000, 500).catch((e) => { off = off || e.message; });
  if (off) await issue(`${name}: ${off}`);
}

/** 키보드가 떠 있을 때 그 칸이 다 보이는지: 키보드에도, 맨 아래 띠나 다른 것에도 안 가려요. 자리를 옮길 시간은 줘요. */
async function overKeyboard(sel, name) {
  let line = '';
  const ok = await until(name, async () => {
    const off = await room();
    const p = await place(sel);
    const { ime } = await phone.insets();
    const over = await covers(sel);
    line = `칸 ${Math.round(toScreen(p, 0, p.t).y)}~${Math.round(toScreen(p, 0, p.b).y)}px · 키보드 ${ime && ime.shown ? `${ime.t}px부터` : '자리 모름'}`
      + `${over.length ? ` · 덮은 것 ${over.join(', ')}` : ''}${off ? ` · ${off}` : ''}`;
    return !off && !over.length && p.b <= p.see + 1 && p.t >= -1;
  }, 8000, 500).catch(() => false);
  say(`  ${name}: ${line}`);
  if (!ok) await issue(`키보드가 올라오면 ${name}이 가려요: ${line}`);
}

/** 칸을 눌러 키보드를 띄워요(tap: 누르는 일). 첫 누름에 떠야 해요. 안 뜨면 걸리는 점으로 적고, 뒤 걸음은 볼 수 있게 한 번 더 눌러요. */
async function openKeyboard(tap, name) {
  await tap();
  const up = (limit) => until(`${name}: 키보드가 올라옴`, () => phone.keyboard(), limit);
  if (await up(20_000).catch(() => false)) return;
  await issue(`${name}을 한 번 눌러서는 키보드가 안 떠요`);
  await tap();
  await up(40_000);
}

/** 웹 화면의 칸을 눌러 커서를 둬요. */
const into = (sel, name) => async () => {
  await tapWeb(sel, name);
  await until(`${name}에 커서`, () => web.page.eval((s) => document.activeElement === document.querySelector(s), sel), 10_000);
};

/** 글쇠를 보내고 칸에 그대로 들어갈 때까지 봐요(typed: 맞게 들어갔는지). 가상 폰이 바쁘면 키보드가 글쇠 하나에 2.5초 안에 답하지 못해요. 그러면
 *  안드로이드가 그 글쇠를 앱에도 바로 주고 키보드도 뒤늦게 넣어서 글자가 겹쳐요('tester' → 'ttester'). 그때는 logcat에 KEY_LATE 줄이 남아요. adb가 보내는
 *  글쇠만 이 길로 와요(손으로 누르는 자판은 아니에요). 그래서 그 줄이 있을 때만 지우고 다시 쳐요. 줄이 없는데 글이 다르면 앱 탓일 수 있으니 떨어져요. */
const KEY_LATE = /Timeout waiting for IME to handle input event/;
async function typeKeys(text, name, typed, limit = 15_000) {
  for (let i = 1; ; i += 1) {
    const mark = logcat.mark();
    await phone.type(text);
    try {
      return await until(`${name}에 '${text}'`, typed, limit);
    } catch (e) {
      const late = logcat.since(mark, KEY_LATE).length;
      if (!late || i === 3) throw e;
      say(`  키보드가 글쇠에 늦게 답해서(${late}번) ${name}의 글자가 겹쳤어요. 지우고 다시 쳐요`);
      await phone.erase(text.length + late + 2);
    }
  }
}

/** 화면 나무에서 그 칸이 있는지 보는 일(typeKeys의 typed로 써요). */
const boxWith = (ok) => async () => (await phone.nodes()).some((n) => n.cls.endsWith('EditText') && ok(n));

/** 칸을 눌러 키보드로 쳐요. 한글은 자판 대신 웹뷰에 바로 넣어요(adb는 한글을 못 쳐요). */
async function typeWeb(sel, name, text, { korean = false, keep = false } = {}) {
  await openKeyboard(into(sel, name), name);
  await overKeyboard(sel, name);
  const typed = async () => (await valueOf(sel)) === text;
  if (korean) {
    await web.page.insert(text);
    await until(`${name}에 '${text}'`, typed, 15_000);
  } else await typeKeys(text, name, typed);
  if (!keep) await phone.hideKeyboard();
}

/** 위아래 시스템 막대에 글자나 단추가 가리지 않고, 비운 자리가 맞는지(그림도 남겨요). */
async function bars(name) {
  await fits(name);
  const p = await place();
  const { status, nav } = await phone.insets();
  const css = (px) => px / p.dpr / p.scale;
  const top = status && status.shown ? css(Math.max(0, status.b - web.box.t)) : 0;
  const low = navTop(nav) ? css(Math.max(0, web.box.b - navTop(nav))) : 0;
  const hits = await web.page.eval(underBars, { top, low, over: OVERLAP });
  say(`  ${name}: 웹뷰 [${web.box.l},${web.box.t}][${web.box.r},${web.box.b}], 막대와 겹친 것 ${hits.length} · 그림 ${await phone.shot(name)}`);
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
    lit = await phone.share({ l: 0.15, r: 0.85, t: 0.14, b: 0.4 }, (r, g, b) => Math.max(r, g, b) > 20);
    return lit > 0.3;
  }, darkCamera ? 5_000 : 45_000, 1000).catch((e) => {
    darkCamera = true;
    say(`  ${e.message}`);
  });
  say(`  찍는 화면: 까맣지 않은 점 ${Math.round(lit * 100)}%${shots ? ` · 그림 ${await phone.shot('찍는 화면')}` : ''}`);
  await phone.tap(await phone.node('[직접 넣기]', saying('직접 넣기')));
  const isBox = (n) => n.cls.endsWith('EditText');
  await phone.tap(await phone.node('번호 칸', isBox));
  await typeKeys(number, '번호 칸', boxWith((n) => n.text === number));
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

/** 거래처 칸을 시험 거래처로. */
async function pickSupplier() {
  await web.page.eval((name) => {
    const s = document.querySelector('#in-supplier');
    s.value = [...s.options].find((o) => o.textContent === name).value;
    s.dispatchEvent(new Event('change', { bubbles: true }));
  }, SUPPLIER);
  await until('거래처가 골라짐', () => web.page.eval((name) => document.querySelector('#in-supplier').selectedOptions[0].textContent === name, SUPPLIER), 10_000);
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
    await until('거래처가 골라짐', () => web.page.eval((name) => document.querySelector('#in-supplier').selectedOptions[0].textContent === name, SUPPLIER), 10_000);
  } else await pickSupplier();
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

// ---- 붙여넣기: 카톡의 [공유]와 복사한 글 ----

/** 카톡에서 [공유] → '굳폰 재고: 붙여넣기로 입고'를 고른 것처럼 글을 보내요. */
async function shareText(text) {
  const out = await phone.sh(`am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT '${text}' -n ${PKG}/kr.goodphone.boxscan.TextShareActivity`, { limit: 60_000 });
  check(!/Error|Exception/.test(out), `공유한 글을 앱이 못 받아요: ${out.trim().slice(0, 300)}`);
}

/** 시험 판에 뜬 붙여넣기 창. */
const pasteSheet = (title) => until(`붙여넣기 창(${title})`, () => web.page.eval((t) => !document.querySelector('#paste-sheet').hidden
  && document.querySelector('#paste-title').textContent === t, title), 30_000)
  .catch(async (e) => { throw new Error(`${e.message} · 창의 글: ${await textOf('#paste-title')} · 화면 ${await showing()}`); });

/** 일련번호만 복사하는 단추: 폰의 클립보드에 진짜로 번호만 들어갔는지 앱의 읽기로 봐요(웹뷰가 막는 판이 있는지). */
async function copiesSerials(sel, said, want) {
  await tapWeb(sel, '[일련번호 복사]');
  await until('일련번호를 복사했다는 글', async () => (await textOf(said)).startsWith(`일련번호 ${want.length}개를 복사했어요`), 10_000)
    .catch(async (e) => { throw new Error(`${e.message}: ${await textOf(said)}`); });
  const { text } = await invoke('plugin:boxscan|read_clipboard');
  check(text === want.join('\n'), `복사한 글이 달라요: ${JSON.stringify(text)}`);
}

/** 창을 닫는 단추를 눌러요. */
async function closeSheet(sel, name) {
  await tapWeb(sel, name);
  await until('붙여넣기 창이 닫힘', () => web.page.eval(() => document.querySelector('#paste-sheet').hidden), 20_000);
}

/** 만들던 입고의 번호들. */
const inDraft = async () => (((await invoke('inv_draft_get')) || {}).phones || []).map((dp) => dp.phone.number).join(' ');

/** 홈 단추로 나갔다가 카톡에서 공유해요. 떠 있던 앱이 새로 뜨지 않고 보던 화면(at) 그대로 앞에 나와야 해요. */
async function shareFromAway(text, at) {
  const pid = await phone.pid();
  await phone.key('KEYCODE_HOME');
  await until('앱이 물러남', () => phone.away(), 20_000);
  await shareText(text);
  await until(`보던 화면(${at})이 앞에 나옴`, async () => (await phone.top()).endsWith(at), 30_000)
    .catch(async (e) => { throw new Error(`${e.message} · 앞에 있는 것: ${await phone.top()}`); });
  check((await phone.pid()) === pid, '떠 있던 앱이 새로 떴어요');
}

/** 화면 안에서 글을 복사해 둬요(카톡에서 길게 눌러 [복사]한 것처럼 폰의 클립보드에 들어가요). */
async function copyText(text) {
  const ok = await web.page.eval((t) => {
    const e = document.createElement('textarea');
    e.value = t;
    document.body.append(e);
    e.select();
    const did = document.execCommand('copy');
    e.remove();
    return did;
  }, text);
  check(ok, '화면에서 글을 복사하지 못했어요');
}

/** 앱을 깔아요(먼저 있던 것은 지워요: 두 판은 서명이 달라요). */
async function install(apk) {
  await phone.adb(['uninstall', PKG], { loose: true });
  const out = await phone.adb(['install', '-r', '-t', apk], { limit: 240_000 });
  check(/Success/.test(out), `깔리지 않아요: ${out.trim().slice(0, 300)}`);
}

/**
 * 뒤로 가기로 나갔다가 바로 다시 켜기를 다섯 번씩, 켜는 두 길로. 앱이 한 번도 새로 뜨지 않고(앱 번호가 그대로) 보던 화면이 남아 있어야 해요.
 * 뒤로 가기에 앱을 끝내면, 꺼지는 사이에 다시 켠 앱까지 같이 죽어요(첫 실행의 가3 · 나7). 처음 켠 길에 따라 안드로이드가 끝낼지가 달라서 둘 다 봐요.
 */
async function inAndOut(up) {
  for (const [how, name] of [['am', '설치 화면 · 알림에서 켠 것처럼'], ['home', '홈 화면에서 켠 것처럼']]) {
    await phone.stop();
    await phone.launch(how);
    await up();
    const pid = await phone.pid();
    const t0 = Date.now();
    for (let i = 1; i <= 5; i += 1) {
      await phone.outAndIn(how);
      const now5 = await phone.pid();
      check(now5 === pid, `${name}: ${i}번째에 앱이 새로 떴어요(앱 번호 ${pid} → ${now5 || '없음'})`);
    }
    await up();
    check((await phone.pid()) === pid, `${name}: 다섯 번 뒤에 앱이 새로 떴어요`);
    say(`  ${name}: 5번(${Math.round((Date.now() - t0) / 1000)}초), 앱 번호 그대로 ${pid}`);
  }
}

// ---- 가. 내보내는 판(R8) ----

async function releaseStage() {
  const isBox = (n) => n.cls.endsWith('EditText');
  const loginUp = () => phone.node('로그인 화면의 글', (n) => said(n).includes('이름과 비밀번호로 로그인'), 90_000);
  /** 첫 화면의 [찍어서 처리]. 누르면 나오는 화면의 제목도 같은 글이라, 첫 화면에만 있는 [재고조사]도 같이 봐요. */
  const homeUp = () => until('첫 화면([찍어서 처리])', async () => {
    const all = await phone.nodes();
    return all.some(saying('재고조사')) && all.find(saying('찍어서 처리'));
  }, 90_000, 500);

  const ok = await step('가1 내보내는 판(R8)이 깔리고, 켜면 로그인 화면이 보여요', async () => {
    await install(APK.release);
    say(`  ${(await phone.launch()).trim().split('\n').join(' · ')}`);
    await loginUp();
    await phone.node('[로그인]', saying('로그인'));
    check((await phone.nodes()).filter(isBox).length === 2, '이름 · 비밀번호 칸이 둘이 아니에요');
    await phone.shot('내보내는 판 로그인');
  });
  if (!ok) return;
  await step('가7 앱을 새로 켜고 이름 칸을 한 번 누르면 바로 키보드가 떠요(3번)', async () => {
    for (let i = 1; i <= 3; i += 1) {
      await phone.stop();
      await phone.launch();
      await loginUp();
      await openKeyboard(async () => phone.tap(await phone.node('이름 칸', isBox)), `새로 켠 앱의 이름 칸(${i}번째)`);
    }
  });
  const shared = () => step('가6 라벨 사진을 공유하면 내보내는 판도 읽어요(줄일 때 바코드 읽기가 안 지워졌어요)', () => shareLabel('GPTEST0006', 'release'));
  /** 줄인 판도 공유한 글을 받아요. 로그인 전이면 로그인 화면이 글이 있다고 말하고, 로그인했으면 창이 열려요. */
  const sharedText = (want, done) => step('가8 카톡에서 공유한 글을 내보내는 판도 받아요', async () => {
    await shareText('1234567');
    await phone.node(want, saysNumber(want), 60_000);
    await phone.shot('내보내는 판 공유한 글');
    await done();
  });
  if (sdk >= 37) {
    // 안드로이드 17부터는 가게 안 주소(10.… · 192.168.…)로 가려면 허락을 선언해야 해요. 시험 서버가 그런 주소(10.0.2.2)라 내보내는 판은 못 닿아요.
    // 진짜 서버는 인터넷 주소라 상관없어요. 시험 판에는 그 선언이 있어서 로그인부터는 나에서 봐요.
    unseen.push('가2 · 가4 · 가5: 안드로이드 17에서는 내보내는 판이 시험 서버(가게 안 주소)에 못 닿아요. 로그인과 찍기는 시험 판(나)으로 봤고, 카메라 허락 물음은 못 봤어요');
    await step('가3 로그인 화면에서 뒤로 가기로 나갔다 바로 다시 켜기를 5번씩 해도 앱이 안 죽어요', () => inAndOut(loginUp));
    await shared();
    await sharedText('받은 글이 있어요. 로그인하면 붙여넣기 창이 열려요', async () => {});
    return;
  }
  if (!await step('가2 이름 · 비밀번호를 치고 로그인하면 첫 화면이 보여요', async () => {
    await openKeyboard(async () => phone.tap(await phone.node('이름 칸', isBox)), '이름 칸');
    await typeKeys(TESTER.name, '이름 칸', boxWith((n) => n.text === TESTER.name));
    await phone.hideKeyboard();
    await phone.tap(await phone.node('비밀번호 칸', (n) => isBox(n) && n.password));
    await until('키보드가 다시 올라옴', () => phone.keyboard(), 40_000); // 커서가 옮겨 간 뒤에 쳐요
    // 비밀번호 칸의 글은 점으로만 보여요. 아예 안 보여 주는 판도 있어서 못 봐도 넘어가요(로그인이 되는지로 알 수 있어요)
    await typeKeys(TESTER.pin, '비밀번호 칸', boxWith((n) => n.password && [...n.text].length === TESTER.pin.length), 6_000).catch((e) => say(`  ${e.message}`));
    await phone.hideKeyboard();
    await phone.tap(await phone.node('[로그인]', saying('로그인')));
    await homeUp();
    await phone.shot('내보내는 판 첫 화면');
  })) return;
  await step('가3 뒤로 가기로 나갔다 바로 다시 켜기를 5번씩 해도 앱이 안 죽고 로그인이 남아 있어요', () => inAndOut(homeUp));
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
  await shared();
  await sharedText('1대를 읽었어요', async () => {
    await phone.tap(await phone.node('[취소]', saying('취소')));
    await homeUp();
  });
}

// ---- 나. 시험 판(웹뷰에 붙어서) ----

async function installDebug() {
  await install(APK.debug);
  if (sdk >= 37) await phone.sh(`pm grant ${PKG} android.permission.ACCESS_LOCAL_NETWORK`); // 시험 서버(10.0.2.2)에 닿게
}

async function debugStart() {
  await installDebug();
  await phone.launch();
  await attach();
  // 처음 뜰 때의 거절까지 보게, 지켜보는 것을 맨 먼저 넣고 한 번 새로 그려요
  await web.page.onNew(watchPage);
  await web.page.reload();
  await until('새로 그린 화면', () => web.page.eval(() => window.__gpWatch && document.body && document.body.dataset.invReady === '1'), 60_000);
  check((await showing()) === 'inv-login', `처음 켰는데 로그인 화면이 아니에요: ${await showing()}`);
}

async function login() {
  await typeWeb('#login-name', '이름 칸', KIM.name, { korean: true, keep: true });
  await phone.key('KEYCODE_ENTER'); // 자판의 [다음]
  await until('이름 칸의 [다음]으로 비밀번호 칸에 감', () => web.page.eval(() => document.activeElement.id === 'login-pin'), 10_000);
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
    await openKeyboard(into('#login-pin', '비밀번호 칸'), '비밀번호 칸');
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
    // 로그인 화면은 기록을 두지 않아요: 뒤로 가기는 물러나기만 하고, 다시 켜면 그 화면이에요
    const pid = await phone.pid();
    await phone.outAndIn();
    check((await phone.pid()) === pid && (await showing()) === 'inv-login', '로그인 화면에서 뒤로 가기로 나갔다 오니 앱이 새로 떴거나 다른 화면이에요');
  });
  if (!await step('나2 한글 이름과 비밀번호로 로그인하면 첫 화면이 보여요', async () => {
    await showing().catch(attach); // 앞 걸음에서 앱이 새로 떴으면 다시 붙어요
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

  await step('나14 카톡에서 공유한 글과 복사한 글로 입고해요: 꺼진 앱 · 물러난 앱 · 찍는 화면에서도 하던 것이 안 끊겨요', async () => {
    await home();
    // 앱이 꺼져 있을 때: 켜지면서 창이 열려요. 넣는 것은 [넣기]를 누를 때뿐이에요
    await phone.stop();
    await shareText('UIP17PR-256  실버  GPTEST0021\nUIP17PR-256  실버  GPTEST0022');
    await attach();
    await pasteSheet('2대를 읽었어요');
    await phone.shot('카톡에서 공유한 글');
    await copiesSerials('#btn-paste-copy', '#paste-copied', ['GPTEST0021', 'GPTEST0022']);
    check((await inDraft()) === '', `[넣기]를 누르기 전인데 들어갔어요: ${await inDraft()}`);
    await closeSheet('#btn-paste-ok', '[넣기]');
    await until('만들던 입고에 두 대', async () => (await inDraft()) === 'GPTEST0021 GPTEST0022' && (await showing()) === 'inv-intake1', 20_000);
    // 물러나 있을 때: 보던 화면 위에 열리고, [취소]하면 그대로예요
    await shareFromAway('1234567', '.MainActivity');
    await pasteSheet('1대를 읽었어요');
    await closeSheet('#btn-paste-cancel', '[취소]');
    check((await inDraft()) === 'GPTEST0021 GPTEST0022' && (await showing()) === 'inv-intake1', `[취소]했는데 달라졌어요: ${await inDraft()} · ${await showing()}`);
    await until('거래처 목록', () => web.page.eval(() => document.querySelector('#in-supplier').options.length > 1), 30_000);
    await pickSupplier();
    check((await web.page.eval(() => document.querySelector('#in-declared').value)) === '2', '붙인 대수가 [몇 대 왔나요]에 안 들어갔어요');
    await go('#btn-to-2', '[2/3으로]', 'inv-intake2');
    // 찍는 중일 때: 찍던 목록이 안 끊기고, [완료]하면 창이 열려요
    await tapWeb('#btn-more', '[더 찍기]');
    await byHand('GPTEST0023');
    await shareFromAway('GPTEST0024', '.LiveScanActivity');
    await phone.node('찍던 목록에 GPTEST0023', saysNumber('GPTEST0023'), 30_000);
    await scanDone();
    await pasteSheet('1대를 읽었어요');
    await closeSheet('#btn-paste-ok', '[넣기]');
    await until('찍은 것과 공유한 것이 모두 있음', async () => (await inDraft()) === 'GPTEST0021 GPTEST0022 GPTEST0023 GPTEST0024', 20_000)
      .catch(async (e) => { throw new Error(`${e.message}: ${await inDraft()}`); });
    // 복사한 글: [붙여넣기]를 누를 때만 읽어요
    await copyText('7654321');
    await tapWeb('#btn-paste2', '[붙여넣기]');
    await pasteSheet('1대를 읽었어요');
    await phone.shot('복사한 글 붙여넣기');
    await closeSheet('#btn-paste-ok', '[넣기]');
    await until('붙인 번호까지 다섯 대', async () => (await inDraft()) === 'GPTEST0021 GPTEST0022 GPTEST0023 GPTEST0024 7654321', 20_000);
    // [등록]: 붙인 번호는 다시 안 치고, 손으로 넣은 하나만 다시 쳐요
    const { batch_id: id } = await invoke('inv_draft_get');
    check((await web.page.eval(() => document.querySelectorAll('.retype-box').length)) === 1, '다시 치라는 칸이 하나가 아니에요');
    await typeWeb('.retype-box', '한 번 더 치는 칸', 'GPTEST0023');
    await until('미리 검사 5대', async () => (await textOf('#check-line')).startsWith('새로 들어옴 5대'), 40_000);
    await phone.shot('붙여 넣은 입고');
    if (await web.page.eval(() => !document.querySelector('#count-reason-box').hidden)) await typeWeb('#in-count-reason', '대수가 다른 사유 칸', 'test');
    await go('#btn-to-register', '[등록 단계로]', 'inv-intake3');
    await tapWeb('#btn-register', '[등록]');
    await until('등록했어요', async () => /^등록했어요 · 확인 대기 5대/.test(await textOf('#register-done-line')), 60_000)
      .catch(async (e) => { throw new Error(`${e.message} · 화면 글: ${await textOf('#register-msg')} ${await textOf('#register-done-line')}`); });
    const got = (await pc.batch(id)).units.map((u) => u.number).sort().join(' ');
    check(got === '7654321 GPTEST0021 GPTEST0022 GPTEST0023 GPTEST0024', `서버에 들어간 번호가 달라요: ${got}`);
    await copiesSerials('#btn-serials', '#kakao-msg', ['GPTEST0021', 'GPTEST0022', 'GPTEST0023', 'GPTEST0024', '7654321']);
    await go('#btn-done-home', '[첫 화면으로]', 'inv-home');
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
    await phone.outAndIn();
    check((await phone.pid()) === pid, '첫 화면에서 뒤로 물러났다 오니 앱이 새로 떴어요');
    await until('돌아온 첫 화면', async () => (await showing()) === 'inv-home', 30_000);
    await phone.shot('돌아온 첫 화면');
  });

  await step('나8 [상담]이 열리고 계산이 나오고, 접수 화면이 열려요', async () => {
    await home();
    await go('#btn-consult', '[상담]', 'inv-consult');
    await until('기준 날짜 줄', async () => (await textOf('#inv-consult .cs-asof')).includes('기준'), 60_000);
    await typeWeb('#devq', '단말 칸', '시험폰', { korean: true, keep: true });
    const row = '#inv-consult .cs-list:not([hidden]) .cs-list-item';
    await until('단말 목록', () => web.page.eval((s) => !!document.querySelector(s), row), 10_000);
    await overKeyboard(row, '단말 목록의 첫 줄');
    say(`  그림 ${await phone.shot('상담 단말 목록')}`);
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
    await typeWeb('#slip-cust-rrn', '주민번호 칸', '900101', { keep: true });
    await phone.shot('접수 주민번호 칸과 키보드');
    // 키보드를 띄운 채 아래로 내려가 단추를 누르려고 키보드를 닫으면, 보던 자리가 그대로여야 해요(치던 칸으로 튀면 딴것을 눌러요)
    const sendAt = (bring) => web.page.eval((go) => {
      const all = [...document.querySelectorAll('#inv-consult section.slip button')].filter((b) => b.textContent.trim() === '접수');
      const el = all[all.length - 1];
      if (go) el.scrollIntoView({ block: 'center' });
      const root = document.scrollingElement;
      return { top: el.getBoundingClientRect().top, y: root.scrollTop, max: root.scrollHeight - window.innerHeight };
    }, bring);
    await sendAt(true);
    await sleep(500);
    const before = await sendAt(false);
    await phone.hideKeyboard();
    await sleep(1000);
    const after = await sendAt(false);
    // 맨 아래까지 내려가 있었으면 화면이 높아진 만큼은 저절로 내려와요
    const moved = Math.round(after.top - before.top - Math.max(0, before.y - after.max));
    say(`  키보드를 닫은 뒤 [접수] 단추의 자리: ${moved}px 움직임`);
    if (Math.abs(moved) > 4) await issue(`키보드를 닫으니 보던 화면이 ${moved}px 움직였어요([접수] 단추를 보던 자리)`);
  });

  await step('나13 폰의 글자를 크게(130%) 해도 상담과 접수에서 치던 칸이 가려지지 않아요', async () => {
    await phone.stop();
    await phone.sh('settings put system font_scale 1.3');
    try {
      await restart();
      await go('#btn-consult', '[상담]', 'inv-consult');
      await until('기준 날짜 줄', async () => (await textOf('#inv-consult .cs-asof')).includes('기준'), 60_000);
      const big = await web.page.eval(() => {
        const e = document.createElement('span');
        e.style.fontSize = '16px'; e.textContent = '가'; document.body.append(e);
        const got = parseFloat(getComputedStyle(e).fontSize);
        e.remove();
        return got;
      });
      say(`  16px로 적은 글자가 ${big}px로 보여요`);
      await typeWeb('#devq', '단말 칸', '시험폰', { korean: true, keep: true });
      await phone.shot('큰 글자의 상담');
      await tapWeb('#inv-consult .cs-list .cs-list-item', '단말 목록의 시험폰', { text: '시험폰' });
      await phone.hideKeyboard();
      await tapWeb('#inv-consult section.slip button', '[접수]', { text: '접수' });
      await until('접수 칸', () => web.page.eval(() => !!document.querySelector('#slip-cust-name')), 20_000);
      await phone.hideKeyboard();
      await typeWeb('#slip-cust-name', '고객명 칸', '가상손님', { korean: true, keep: true });
      await phone.shot('큰 글자의 접수와 키보드');
      await phone.hideKeyboard();
    } finally {
      await phone.stop();
      await phone.sh('settings put system font_scale 1.0');
    }
  });

  await step('나10 어두운 모드에서도 시계와 아래 단추가 보이고, 옆으로 돌렸다 와도 자리가 맞아요', async () => {
    await phone.sh('cmd uimode night yes');
    try {
      await restart(); // 막대의 색은 켤 때 정해요
      await barsAreLight();
      await turn(1);
      await fits('옆으로 돌린 첫 화면');
      say(`  그림 ${await phone.shot('옆으로 돌린 첫 화면')}`);
      await turn(0);
      await bars('옆으로 돌렸다 온 첫 화면');
    } finally {
      await phone.sh('cmd uimode night no; settings put system user_rotation 0');
    }
  });

  // 안드로이드 16부터 큰 화면(가로 600dp부터)에서는 세로로 못 박은 화면도 돌아가요. 가상 폰의 글자 크기를 줄여 큰 화면인 것처럼 봐요.
  if (sdk >= 36) {
    await step('나11 큰 화면에서도 첫 화면과 찍는 화면이 열리고, 옆으로 돌려도 단추가 보여요', async () => {
      await phone.stop(); // 켜 둔 채로 바꾸면 안드로이드가 화면을 새로 만들어요. 여기서 볼 것이 아니에요
      await phone.sh('wm density 190');
      try {
        await restart();
        await bars('큰 화면의 첫 화면');
        await tapWeb('#btn-act', '[찍어서 처리]');
        await phone.node('찍는 화면(직접 넣기 단추)', saying('직접 넣기'), 60_000);
        for (const side of [0, 1, 0]) {
          await rotate(side);
          await sleep(2000);
          say(`  그림 ${await phone.shot(`큰 화면의 찍는 화면 ${side ? '가로' : '세로'}`)}`);
          for (const name of ['직접 넣기', '완료']) await phone.node(`[${name}]`, (n) => said(n) === name && n.box.b > n.box.t, 15_000);
        }
        await scanDone();
        // 결과가 앱 화면까지 온 뒤에 꺼요. 그 전에 끄면 다음에 켤 때 [찍어서 처리]로 이어서 열려요(찍다가 꺼진 줄 알아요. 일부러 그래요).
        await until('찍은 결과를 받은 [찍어서 처리]', () => web.page.eval(async () => !(await window.__TAURI__.core.invoke('inv_status')).scan_for), 20_000);
      } finally {
        await phone.stop();
        await phone.sh('wm density reset; settings put system user_rotation 0');
      }
    });
  }

  await step('나1 끝까지 화면 오류 · CSP 거절 · 타우리 권한 거절이 하나도 없어요', async () => {
    for (const l of logcat.since(0, / E Tauri\/Console: /)) problem(`logcat: ${l.replace(/^.*Tauri\/Console: /, '')}`);
    check(!problems.length, `${problems.length}개 있어요\n${problems.map((p) => `   [${p.step}] ${p.text}`).join('\n')}`);
  });

  // 옛 웹뷰에서 앱의 글이 안 켜진 것처럼, 모듈 하나를 못 받게 막고 새로 그려요. 그래서 나는 오류는 세지 않게 나1 뒤에 봐요.
  await step('나12 웹뷰가 앱의 글을 못 읽으면 빈 화면 대신 업데이트하라는 안내가 보이고, 읽으면 사라져요', async () => {
    await restart();
    const raw = await RawPage.open(web.port);
    web.quiet = true;
    try {
      await raw.send('Network.enable');
      await raw.send('Network.setBlockedURLs', { urls: ['*inv/main.js*'] });
      await raw.reload();
      // 화면 나무(uiautomator)로는 못 봐요: 옛 웹뷰(83 · 113)는 이렇게 새로 그린 페이지의 글을 나무에 안 실어요. 화면에서 그 자리를 짚어요.
      await until('안내', () => web.page.eval(() => {
        const n = document.querySelector('#old-webview');
        const r = n && n.getBoundingClientRect();
        return Boolean(r && r.height) && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === n
          && n.textContent.includes('이 폰의 화면 부품이 오래돼서 앱을 못 켜요');
      }), 40_000);
      say(`  그림 ${await phone.shot('옛 웹뷰 안내')}`);
      check(!await web.page.eval(() => document.body.dataset.invReady), '막았는데 앱이 켜졌어요');
    } finally {
      await raw.send('Network.setBlockedURLs', { urls: [] }).catch(() => {});
      await raw.close();
    }
    await web.page.reload();
    await until('안내가 사라지고 첫 화면', () => web.page.eval(() => document.body && document.body.dataset.invReady === '1' && document.querySelector('#old-webview').hidden), 60_000);
    web.quiet = false;
  });
}

/** 시험 판을 껐다 켜서 첫 화면까지. */
async function restart() {
  await phone.stop();
  await phone.launch();
  await attach();
  await until('첫 화면', async () => (await showing()) === 'inv-home', 30_000);
}

/** 폰을 옆으로(1) · 바로(0). 저절로 돌리기는 꺼요(monkey가 켜 두고 가요). */
const rotate = (side) => phone.sh(`settings put system accelerometer_rotation 0; settings put system user_rotation ${side}`);

/** 폰을 돌리고, 웹 화면이 그 모양이 될 때까지 기다려요. */
async function turn(side) {
  await rotate(side);
  await until(side ? '화면이 옆으로 돌아감' : '화면이 바로 돌아옴', async () => {
    await measure();
    return (web.box.r - web.box.l > web.box.b - web.box.t) === !!side;
  }, 20_000, 500);
}

/** 위아래 막대가 페이지와 같은 밝은 색이고, 그 위의 시계 · 배터리 · 단추가 어두운 색이에요(흰색이면 안 보여요). */
async function barsAreLight() {
  await fits('어두운 모드의 첫 화면');
  const told = await phone.lightBars();
  const { status, nav } = await phone.insets();
  const dark = (r, g, b) => Math.max(r, g, b) < 160;
  const page = (r, g, b) => Math.abs(r - 0xf5) < 6 && Math.abs(g - 0xf7) < 6 && Math.abs(b - 0xfa) < 6;
  const h = nav.b;
  const seen = [];
  for (const [name, t, b] of [['위 막대', 0, status.b / h], ['아래 막대', nav.t / h, 1]]) {
    const area = { l: 0, r: 1, t, b };
    seen.push([name, await phone.share(area, dark, 2), await phone.share(area, page, 2)]);
  }
  say(`  어두운 모드: 앱이 알린 것 ${told ? told.join(' · ') || '없음' : '모름'} · ${seen.map(([name, d, p]) => `${name} 어두운 점 ${(d * 100).toFixed(1)}%, 페이지 색 ${Math.round(p * 100)}%`).join(' · ')} · 그림 ${await phone.shot('어두운 모드의 첫 화면')}`);
  check(!told || told.length === 2, `앱이 두 막대가 다 밝다고 알려야 해요(알린 것: ${told && (told.join(' · ') || '없음')})`);
  for (const [name, d, p] of seen) check(d > 0.002 && p > 0.5, `${name}의 그림이 안 보이거나 뒤가 페이지 색이 아니에요(어두운 점 ${(d * 100).toFixed(1)}%, 페이지 색 ${Math.round(p * 100)}%)`);
}

const isNotice = (n) => said(n).includes('이 폰의 화면 부품이 오래돼서 앱을 못 켜요');

/** 웹뷰가 앱의 글을 못 읽을 만큼 옛것인 폰: 안내와, 웹 화면 없이 열리는 사진 공유만 봐요(찍는 화면은 앱 화면의 단추로만 열려요). */
async function oldStage() {
  await step('가1 웹뷰가 너무 옛것이면 빈 화면 대신 업데이트하라는 안내가 보이고, 뒤로 가기로 나갔다 와도 그대로예요', async () => {
    await install(APK.release);
    await phone.launch();
    await phone.node('안내', isNotice, 60_000);
    await phone.shot('옛 웹뷰 안내');
    await phone.outAndIn();
    await phone.node('다시 켠 뒤의 안내', isNotice, 30_000);
  });
  await step('가6 라벨 사진을 공유하면 읽어요', () => shareLabel('GPTEST0006', 'release'));
}

// ---- 나9. 카메라에 비춘 라벨 ----

async function cameraStage() {
  await step('나9 카메라에 비춘 라벨을 찍는 화면이 스스로 읽어 목록에 넣어요', async () => {
    await installDebug();
    await phone.sh(`pm grant ${PKG} android.permission.CAMERA`);
    await phone.launch();
    await attach();
    await login();
    await tapWeb('#btn-act', '[찍어서 처리]');
    await phone.node('찍는 화면', saying('직접 넣기'), 60_000);
    const read = (limit) => phone.node('스스로 읽은 GPTEST0009', saysNumber('GPTEST0009'), limit);
    await sleep(3000);
    await phone.shot('카메라에 비춘 라벨');
    // 처음은 2배예요. 확대가 먹는 판이면 라벨이 네모 밖까지 커져서, 사람이 하듯 1배로 바꿔 다시 봐요
    await read(25_000).catch(async (e) => {
      say(`  ${e.message}`);
      await phone.tap(await phone.node('[1×]', saying('1×')));
      await sleep(3000);
      await phone.shot('1배로 비춘 라벨');
      await read(45_000);
    });
    await phone.shot('스스로 읽은 라벨');
    // 시험 판은 읽는 데 걸린 시간을 1초에 한 번 적어요. 가상 폰은 빠르기가 그때그때라 견주지 않고 적어만 둬요
    const times = logcat.since(from, / boxscan *: 영상 /);
    for (const l of times.slice(-3)) say(`  ${l.replace(/^.* boxscan *: /, '')}`);
    if (!times.length) say('  읽는 데 걸린 시간이 안 적혔어요');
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
  sdk = Number(await phone.sh('getprop ro.build.version.sdk'));
  const view = (await phone.sh('dumpsys webviewupdate', { loose: true })).split('\n').find((l) => l.includes('Current WebView package')) || '';
  web.version = Number((/(\d+)(?:\.\d+){3}/.exec(view) || [])[1] || 0);
  say(`안드로이드 API ${sdk} · 웹뷰 ${view.trim() || '판 모름'} · 앱 화면은 ${OLDEST}부터`);
  web.old = web.version > 0 && web.version < OLDEST;
  if (web.old) unseen.push(`안내와 사진 공유 말고 모두: 이 웹뷰(${web.version})로는 앱 화면이 안 켜져요(${OLDEST}부터). 찍는 화면은 앱 화면의 단추로만 열려요`);
  else if (STAGE === 'main' && web.version < PADS_ITSELF) unseen.push(`막대 자리를 두 번 띄는지: 이 웹뷰(${web.version || '판 모름'})는 스스로 띄지 않아요(${PADS_ITSELF}부터)`);
  web.buttons = (await phone.sh('settings get secure navigation_mode', { loose: true })).trim() !== '2';
  say(`시스템 막대 ${JSON.stringify(await phone.insets())} · 아래 막대는 ${web.buttons ? '단추 셋' : '손짓'}`);
}

function report() {
  const bad = results.filter((r) => !r.ok);
  const line = (r) => `[${r.ok ? '됐어요' : '안 됐어요'}] ${r.name} (${r.took})${r.ok ? '' : `\n    ${r.why.split('\n').slice(0, 6).join('\n    ')}`}`;
  const text = ['', `==== 결과(${STAGE}) ====`, ...results.map(line), '', `걸리는 점 ${issues.length}개`, ...issues.map((x) => `- [${x.step.split(' ')[0]}] ${x.text}`),
    ...(unseen.length ? ['이 판에서 못 본 것', ...unseen.map((x) => `- ${x}`)] : [])].join('\n');
  console.log(mask(text));
  fs.writeFileSync(path.join(OUT, '결과.txt'), mask(text));
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, mask([
      `### 안드로이드 ${process.env.GP_API || ''} · ${STAGE}: ${bad.length || issues.length ? `안 된 걸음 ${bad.length} · 걸리는 점 ${issues.length}` : '모두 됐어요'}`, '',
      ...results.map((r) => `- ${r.ok ? '됐어요' : '**안 됐어요**'} ${r.name}${r.ok ? '' : `: ${r.why.split('\n')[0]}`}`),
      ...issues.map((x) => `- **걸리는 점** ${x.text}`), ...unseen.map((x) => `- 못 본 것: ${x}`), '', '',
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
    if (STAGE === 'camera') {
      if (web.old) results.push({ name: '나9 카메라에 비춘 라벨', ok: true, why: '', took: '웹뷰가 너무 옛것이라 안 봤어요' });
      else await cameraStage();
    } else if (web.old) await oldStage();
    else {
      await releaseStage();
      await debugStage();
    }
  } catch (e) {
    results.push({ name: now, ok: false, why: e.stack || e.message, took: '' });
  }
  await finish();
})();
