// 화면 확인용: 진짜 브라우저(아이폰 크기)에서 직원 화면·사장님 화면을 눌러보고 캡처해요.
// 서버 쪽은 gas-mock 으로 Code.gs 를 그대로 돌려요.
// 실행: node attendance/test/ui-check.js [캡처 저장 폴더]
const path = require('path');
const fs = require('fs');
const assert = require('node:assert/strict');
const { chromium, devices } = require('playwright');
const { createGas } = require('./gas-mock');
const { oldBlock } = require('./old-sample');

const OUT = process.argv[2] || path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const STORE = { latitude: 37.5665, longitude: 126.978 };
// 1×1 PNG(증빙 사진 올리기 확인용)
const PNG1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PHONE = { 김민우: 'a1a1a1a1a1a1a1a1', 이지은: 'b2b2b2b2b2b2b2b2', 박준호: 'c3c3c3c3c3c3c3c3', 최유나: 'd4d4d4d4d4d4d4d4', 신입: 'e5e5e5e5e5e5e5e5' };

function seed() {
  const g = createGas({ now: Date.parse('2026-11-18T09:00:00+09:00') }); // 수요일
  g.gs.setup();
  g.sheet('매장').getRange(2, 1, 3, 7).setValues([
    ['왕십리', '10:00', '20:00', '', '', '', ''],
    ['가산', '12:00', '21:00', '', '', '', ''],
    ['사무실', '', '', '', '', '', ''],
  ]);
  //   이름 매장 PIN 시급 월 화 수 목 금 토 일 재직 등록폰 새폰요청
  const W = (t) => [t, t, t, t, t];
  g.sheet('직원').getRange(2, 1, 5, 14).setValues([
    ['김민우', '왕십리', '0123', 12000, ...W(''), '휴무', '휴무', '', '', ''],
    ['박준호', '왕십리', '432198', 10320, ...W('10:00-19:00'), '', '', '', '', ''],
    ['이지은', '가산', '5678', 10320, '', '', '', '휴무', '', '', '휴무', '', '', ''], // 목·일 휴무
    ['신입', '가산', '', 10320, '', '', '', '', '', '', '', '', '', ''],
    ['최유나', '사무실', '5555', 10320, ...W('휴무'), '11:00-20:00', '11:00-20:00', '', '', ''],
  ]);
  g.sheet('매장').getRange(2, 8).setValue('박준호'); // 왕십리 점장
  g.gs.setSetting_('관리자PIN', '582941');
  g.gs.setSetting_('앱시작일', '2026-11-01');
  g.gs.setSetting_('알림이메일', 'owner@example.com');
  g.gs.adminSetPlace('582941', '왕십리', STORE.latitude, STORE.longitude);
  g.gs.adminSetPlace('582941', '사무실', STORE.latitude, STORE.longitude + 0.0005);
  g.gs.adminSetPlace('582941', '가산', 37.58, 126.978);
  let seq = 0;
  for (const n of ['김민우', '박준호', '이지은', '최유나']) {
    g.gs.MEMO_ = {};
    if (!g.gs.hrFind_(n)) g.gs.syncHr_();
    const h = g.gs.hrFind_(n);
    seq++;
    const rrn = '8001' + String(10 + seq).padStart(2, '0') + '1' + String(100000 + seq).slice(-6);
    g.gs.hrWrite_(h.row, { rrn: g.gs.rrnMask_(rrn), enc: g.gs.rrnEncrypt_(rrn), phone: '010-1000-' + (1000 + seq), addr: '서울 성동구', bank: '국민',
      account: '123456-78-' + (900000 + seq), emergency: '010-9999-8888 가족', start: '2020-01-01' });
  }
  g.gs.MEMO_ = {};
  const near = { lat: 37.5666, lng: 126.978, acc: 15 };
  const at = { 이지은: { lat: 37.58, lng: 126.978, acc: 15 } }; // 이지은은 자기 매장(가산)에서 찍어요
  const p = (when, name, pin, type) => {
    g.setKst(when);
    g.gs.punch({ name, pin, type, ...(at[name] || near), device: PHONE[name], label: 'iPhone 사파리(홈화면)', agree: true });
  };
  // 이번 달 기록 조금
  p('2026-11-16 09:57', '김민우', '0123', 'in'); p('2026-11-16 20:02', '김민우', '0123', 'out');
  p('2026-11-17 10:12', '김민우', '0123', 'in'); p('2026-11-17 20:00', '김민우', '0123', 'out');
  p('2026-11-16 12:00', '이지은', '5678', 'in'); p('2026-11-16 21:00', '이지은', '5678', 'out');
  p('2026-11-17 11:58', '이지은', '5678', 'in'); p('2026-11-17 20:30', '이지은', '5678', 'out');
  p('2026-11-16 09:59', '박준호', '432198', 'in'); p('2026-11-16 19:00', '박준호', '432198', 'out');
  p('2026-11-17 10:05', '박준호', '432198', 'in');
  p('2026-11-18 10:04', '박준호', '432198', 'in');
  p('2026-11-14 11:00', '최유나', '5555', 'in'); p('2026-11-14 20:00', '최유나', '5555', 'out');
  g.setKst('2026-11-18 10:07');
  g.gs.checkMissing(); // 10분 자동 실행이 한 번 돈 것처럼(사장님 화면의 '자동 실행이 멈췄어요' 띠가 안 뜨게)
  return g;
}

const BRIDGE = () => {
  function make(ok, no) {
    return new Proxy({}, {
      get(_, prop) {
        if (prop === 'withSuccessHandler') return (f) => make(f, no);
        if (prop === 'withFailureHandler') return (f) => make(ok, f);
        return (...args) => {
          // 새로고침 직후엔 __gas 연결이 늦게 붙을 수 있어서 기다려요 (진짜 구글에선 google.script.run 이 항상 있어요)
          const ready = new Promise((res) => { const t = () => (typeof window.__gas === 'function' ? res() : setTimeout(t, 10)); t(); });
          // 느린 서버 흉내: localStorage '__slow:함수이름'(ms)만큼 더 기다려요(먼저 보여 주기 확인용)
          const slow = Number(localStorage.getItem('__slow:' + prop) || 0);
          // 답 붙잡기: window.__hold[함수이름]이 있으면 그 함수의 다음 답 하나를 __held에 넣어 두고, 시험이 부를 때 화면에 줘요(늦게 온 답 확인용)
          const hold = window.__hold && window.__hold[prop];
          if (hold) delete window.__hold[prop];
          ready.then(() => window.__gas(prop, args)).then((r) => {
            const give = () => {
              // 진짜 구글(V8)처럼 오류 글 앞에 'Error: '를 붙여서 줘요(화면이 떼는지 확인)
              if (r.err) { if (no) no(new Error('Error: ' + r.err)); } else if (ok) ok(r.ok);
            };
            if (hold) (window.__held = window.__held || {})[prop] = give; else setTimeout(give, 120 + slow);
          });
        };
      },
    });
  }
  // 주소 끝에 붙은 값(?join=지점&code=1234)을 읽는 것도 흉내 내요
  const url = { getLocation: (cb) => cb({ parameter: Object.fromEntries(new URLSearchParams(location.search)) }) };
  window.google = { script: { run: make(null, null), url } };
};

// 화면 파일은 작은 로컬 웹서버로 열어요. file:// 로 열면 크롬이 새로고침 때 저장값(localStorage)을
// 가끔(약 8%) 통째로 잃어서 '이름 기억' 같은 확인이 들쭉날쭉해져요. 진짜 폰은 https 주소라 그런 일이 없어요.
let BASE = '';
function serve() {
  const http = require('http');
  const srv = http.createServer((req, res) => {
    const name = decodeURIComponent(req.url.split('?')[0]).replace(/^\//, '');
    if (!/^(Index|Admin)\.html$/.test(name)) { res.statusCode = 404; return res.end(); }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(fs.readFileSync(path.join(__dirname, '..', name)));
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => { BASE = 'http://127.0.0.1:' + srv.address().port + '/'; ok(srv); }));
}

const OPENED = [];
/** 서버 시계를 옮기고, 열려 있는 폰 화면들의 시계도 같이 맞춰요. */
async function setClock(g, when) {
  g.setKst(when);
  for (const ctx of OPENED) await ctx.clock.setFixedTime(new Date(g.gs.Date.now()));
}

async function open(browser, file, g, opts = {}) {
  const ctx = await browser.newContext({
    ...(opts.device_ || devices['iPhone 13']),
    geolocation: opts.geo || { ...STORE, accuracy: 12 },
    permissions: ['geolocation'],
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    colorScheme: opts.dark ? 'dark' : 'light',
    ...(opts.ua ? { userAgent: opts.ua } : {}),
  });
  // 폰 시계를 가짜 서버 시계와 같게 고정해요. 진짜 오늘 날짜를 쓰면 날짜 칸의 '오늘부터' 제한 때문에
  // 며칠 지나서 돌릴 때 확인이 틀어져요(타이머는 그대로 가요)
  await ctx.clock.setFixedTime(new Date(g.gs.Date.now()));
  const page = await ctx.newPage();
  const errors = [];
  OPENED.push(ctx);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', (d) => (d.type() === 'prompt' ? d.accept(opts.prompt || '') : d.accept()));
  await page.exposeFunction('__gas', (fn, args) => {
    try { return { ok: JSON.parse(JSON.stringify(g.gs[fn](...args))) }; } catch (e) { return { err: e.message }; }
  });
  await page.addInitScript(BRIDGE);
  // 진짜 폰처럼 위치를 잡은 시각(timestamp)을 화면 시계(가짜 시계)에 맞춰요.
  // window.__geoStale = {lat, lng, acc, age} 이면 위치를 물을 때 먼저 'age초 전에 잡아 둔 위치'를 한 번 줘요(아이폰이 그래요)
  await page.addInitScript(() => {
    const geo = navigator.geolocation;
    if (!geo) return;
    const now = (p) => ({ coords: p.coords, timestamp: Date.now() });
    const stale = (ok) => {
      const st = window.__geoStale;
      if (st) setTimeout(() => ok({ coords: { latitude: st.lat, longitude: st.lng, accuracy: st.acc }, timestamp: Date.now() - st.age * 1000 }), 0);
    };
    const gcp = geo.getCurrentPosition.bind(geo), wp = geo.watchPosition.bind(geo);
    // window.__geoFail = 2(폰 위치 꺼짐)·1(권한 없음)·3(시간 초과)이면 위치를 못 잡은 것처럼 해요
    const fail = (no) => { if (!window.__geoFail) return false; setTimeout(() => no && no({ code: window.__geoFail, message: 'x' }), 0); return true; };
    // window.__geoNext = [{lat, lng, acc}, …] 이면 위치를 물을 때마다 하나씩 줘요(처음 위치가 튀는 폰 흉내)
    const next = () => { const q = window.__geoNext; if (!q || !q.length) return null; const f = q.shift(); return { coords: { latitude: f.lat, longitude: f.lng, accuracy: f.acc }, timestamp: Date.now() }; };
    geo.getCurrentPosition = (ok, no, o) => { if (fail(no)) return; const f = next(); if (f) return void setTimeout(() => ok(f), 0); gcp((p) => ok(now(p)), no, o); };
    geo.watchPosition = (ok, no, o) => { if (fail(no)) return 0; const f = next(); if (f) { setTimeout(() => ok(f), 0); return 0; } stale(ok); return wp((p) => ok(now(p)), no, o); };
  });
  if (opts.device) await page.addInitScript((id) => localStorage.setItem('att:device', id), opts.device);
  await page.goto(BASE + file);
  return { page, ctx, errors };
}

// 기다리다 실패하면 그때 화면 상태(보이는 글자, 저장값, 브라우저 오류)를 같이 보여줘요
async function seen(x, sel) {
  try {
    await x.page.locator(sel).first().waitFor();
  } catch (e) {
    const state = await x.page.evaluate(() => Array.from(document.querySelectorAll('section, .notice, #note'))
      .filter((el) => !el.hidden).map((el) => (el.id || el.className) + ': ' + el.textContent.replace(/\s+/g, ' ').slice(0, 160))
      .concat(['저장된 값: ' + JSON.stringify(Object.assign({}, localStorage))]));
    console.error('기다린 것: ' + sel + '\n화면:\n  ' + state.join('\n  ') + '\n브라우저 오류: ' + (x.errors.join(' | ') || '없음'));
    throw e;
  }
}

// ── 인사 카드: 늦게 온 답 ── 한 함수의 다음 답을 붙잡아 두고(hold), 서버가 답한 걸 보고(held), 다른 카드로 간 뒤에 화면에 줘요(release)
const hold = (x, fn) => x.page.evaluate((f) => { (window.__hold = window.__hold || {})[f] = 1; }, fn);
const held = (x, fn) => x.page.waitForFunction((f) => !!(window.__held || {})[f], fn);
const release = (x, fn) => x.page.evaluate(async (f) => { const give = window.__held[f]; delete window.__held[f]; give(); await new Promise((ok) => setTimeout(ok, 50)); }, fn);
/** 새 세상(seed)에서 사장님으로 들어간 화면. said: 그 화면에 뜬 창의 글(확인·알림) */
async function hrDesk(browser, prep) {
  const g = seed();
  if (prep) prep(g);
  const x = await open(browser, 'Admin.html', g);
  const said = [];
  x.page.on('dialog', (d) => said.push(d.message()));
  await x.page.fill('#apin', '582941');
  await x.page.click('#loginForm button');
  await x.page.locator('#people .person').first().waitFor();
  return Object.assign(x, {
    g, said,
    val: (sel) => x.page.inputValue(sel),
    hr: (name) => { g.gs.MEMO_ = {}; return g.gs.hrFind_(name); },
    tab: async () => { await x.page.click('[data-tab=hr]'); await seen(x, '#hrList .hrp'); },
    list: async () => { await x.page.click('#hrBack'); await seen(x, '#hrListCard:not([hidden]) #hrList .hrp'); },
    card: async (name) => {
      await x.page.click('[data-hr="' + name + '"]');
      await x.page.waitForFunction((n) => !document.getElementById('hrCard').hidden && document.getElementById('hrName').textContent.indexOf(n) === 0, name);
    },
  });
}
const LATE_HR = {
  '주민번호 전체 보기의 늦은 답이 다른 사람 카드에 들어가지 않아요': async (browser) => {
    const x = await hrDesk(browser), g = x.g;
    const was = g.gs.rrnDecrypt_(x.hr('이지은').enc);
    await x.tab();
    await x.card('김민우');
    await hold(x, 'adminHrRrn');
    await x.page.click('#hRrnShow');
    await held(x, 'adminHrRrn');
    await x.list();
    await x.card('이지은');
    const masked = await x.val('#hRrn');
    assert.match(masked, /^\d{6}-\d\*{6}$/);
    await release(x, 'adminHrRrn');
    assert.equal(await x.val('#hRrn'), masked, '이지은 카드에는 이지은의 가린 번호가 그대로 있어요');
    await x.page.fill('#hMemo', '서류 확인');
    await x.page.click('#hSave');
    await x.page.getByText('저장했어요.').waitFor();
    assert.equal(x.hr('이지은').memo, '서류 확인');
    assert.equal(g.gs.rrnDecrypt_(x.hr('이지은').enc), was, '이지은의 보관된 번호가 그대로예요');
    return x;
  },
  '저장의 늦은 답이 다른 사람 카드에 쓰던 글을 안 지워요': async (browser) => {
    const x = await hrDesk(browser);
    await x.tab();
    await x.card('김민우');
    await x.page.fill('#hMemo', '열쇠 있음');
    await hold(x, 'adminHrSave');
    await x.page.click('#hSave');
    await held(x, 'adminHrSave');
    await x.list();
    await x.card('이지은');
    await x.page.fill('#hBank', '신한');
    await release(x, 'adminHrSave');
    assert.match(await x.page.textContent('#hrName'), /^이지은/, '열어 둔 카드가 그대로예요');
    assert.equal(await x.val('#hBank'), '신한', '쓰던 은행이 그대로예요');
    assert.equal(await x.page.textContent('#hMsg'), '', '김민우를 저장한 말이 이지은 카드에 안 떠요');
    assert.deepEqual(x.said, [], '잘 된 저장은 조용해요');
    assert.equal(x.hr('김민우').memo, '열쇠 있음', '김민우 저장은 됐어요');
    await x.page.fill('#hAccount', '999-888-777');
    await x.page.click('#hSave');
    await x.page.getByText('저장했어요.').waitFor();
    assert.deepEqual([x.hr('이지은').bank, x.hr('이지은').account, x.hr('김민우').bank], ['신한', '999-888-777', '국민'], '이지은에게만 저장돼요');
    return x;
  },
  '먼저 누른 사람의 늦은 답이 나중에 연 카드를 안 바꿔요': async (browser) => {
    const x = await hrDesk(browser);
    await x.tab();
    await hold(x, 'adminHrGet');
    await x.page.click('[data-hr="박준호"]');
    await held(x, 'adminHrGet');
    await x.card('최유나');
    await release(x, 'adminHrGet');
    assert.match(await x.page.textContent('#hrName'), /^최유나/);
    return x;
  },
  '목록으로 돌아온 뒤 온 저장 답은 목록 위에 카드를 안 띄워요': async (browser) => {
    const x = await hrDesk(browser);
    await x.tab();
    await x.card('김민우');
    await hold(x, 'adminHrSave');
    await x.page.click('#hSave');
    await held(x, 'adminHrSave');
    await x.list();
    await x.page.waitForFunction(() => document.getElementById('hrMsg').textContent === ''); // 목록을 다 불러왔어요
    await release(x, 'adminHrSave');
    assert.deepEqual([await x.page.isVisible('#hrCard'), await x.page.isVisible('#hrList')], [false, true]);
    assert.equal(await x.page.evaluate(() => !!HR.list), true, "'지난 퇴사자도'를 눌러도 목록이 다시 그려져요");
    return x;
  },
  '카드를 떠난 뒤 저장이 안 됐으면 이름을 붙여 알려요': async (browser) => {
    const x = await hrDesk(browser);
    await x.tab();
    await x.card('김민우');
    await x.page.fill('#hPhone', '1234');
    await x.page.click('#hSave');
    await x.page.getByText('휴대폰 번호를 확인해주세요. (010-0000-0000)').waitFor(); // 카드에 그대로 있으면 전처럼 카드에
    assert.deepEqual(x.said, []);
    await hold(x, 'adminHrSave');
    await x.page.click('#hSave');
    await held(x, 'adminHrSave');
    await x.list();
    await x.card('이지은');
    await x.page.fill('#hBank', '신한');
    await release(x, 'adminHrSave');
    assert.deepEqual(x.said, ['김민우 님 카드: 휴대폰 번호를 확인해주세요. (010-0000-0000)']);
    assert.equal(await x.page.textContent('#hMsg'), '', '이지은 카드에는 김민우의 오류가 안 떠요');
    assert.deepEqual([await x.page.textContent('#hrName').then((t) => t.slice(0, 3)), await x.val('#hBank')], ['이지은', '신한']);
    // 다른 탭으로 가도 마찬가지예요
    await x.list();
    await x.card('김민우');
    await x.page.fill('#hPhone', '1234');
    await hold(x, 'adminHrSave');
    await x.page.click('#hSave');
    await held(x, 'adminHrSave');
    await x.page.click('[data-tab=today]');
    await release(x, 'adminHrSave');
    assert.equal(x.said.length, 2, '[오늘] 탭으로 갔어도 안 된 걸 알려요');
    return x;
  },
  '이동·퇴사일 고치기의 늦은 답: 카드는 그대로, 알릴 말은 이름을 붙여서': async (browser) => {
    const x = await hrDesk(browser, (g) => g.gs.adminRetire('582941', '최유나', '2026-11-15', '계약 만료'));
    await x.tab();
    await x.card('김민우');
    await x.page.selectOption('#hMoveStore', '가산');
    await hold(x, 'adminMove');
    await x.page.click('#hMove');
    await held(x, 'adminMove');
    await x.list();
    await x.card('이지은');
    x.said.length = 0;
    await release(x, 'adminMove');
    assert.match(await x.page.textContent('#hrName'), /^이지은/);
    assert.match(x.said.join('|'), /^김민우 님 카드: [^|]*가산\(으\)로 옮겼어요/);
    // 퇴사한 사람의 마지막 근무일 고치기
    await x.list();
    await x.card('최유나');
    await x.page.fill('#hEndDate', '2026-11-14');
    await hold(x, 'adminRetire');
    await x.page.click('#hEndFix');
    await held(x, 'adminRetire');
    await x.list();
    await x.card('이지은');
    x.said.length = 0;
    await release(x, 'adminRetire');
    assert.match(await x.page.textContent('#hrName'), /^이지은/);
    assert.match(x.said.join('|'), /^최유나 님 카드: ./);
    assert.equal(x.hr('최유나').end, '2026-11-14');
    // 카드에서 보낸 일은 모두 이 문지기를 지나요: 카드를 그리는 곳은 renderHr 자신 · 카드 열기 · hrDo 셋뿐이에요
    const html = fs.readFileSync(path.join(__dirname, '..', 'Admin.html'), 'utf8');
    assert.equal(html.match(/\brenderHr\(/g).length, 3, '답을 받아 바로 그리는 곳이 더 있어요. hrDo로 보내 주세요');
    return x;
  },
  '연락처 저장의 늦은 답이 다른 사람 카드에 안 들어가요': async (browser) => {
    const x = await hrDesk(browser);
    await x.tab();
    await x.card('김민우');
    await hold(x, 'adminContact');
    await x.page.click('#hContact');
    await held(x, 'adminContact');
    await x.list();
    await x.card('이지은');
    await release(x, 'adminContact');
    assert.equal(await x.page.textContent('#hContactOut'), '');
    // 목록의 [모두 저장]은 카드를 열었다 와도 그대로 나와요
    await x.list();
    await hold(x, 'adminContact');
    await x.page.click('#hrAllContact');
    await held(x, 'adminContact');
    await x.card('이지은');
    await release(x, 'adminContact');
    assert.match(await x.page.textContent('#hrAllOut'), /연락처 열기/);
    return x;
  },
  '[오늘]의 곧 끝나는 수습 → 이름: 지점 목록과 오늘 날짜가 온 뒤에 카드를 열어요': async (browser) => {
    const x = await hrDesk(browser, (g) => g.gs.hrWrite_(g.gs.hrFind_('김민우').row, { probEnd: '2026-12-10' }));
    await seen(x, '[data-due="김민우"]');
    await hold(x, 'adminHrList');
    await x.page.click('[data-due="김민우"]');
    await held(x, 'adminHrList');
    await x.page.waitForTimeout(400); // 카드 답은 벌써 왔을 때예요
    await release(x, 'adminHrList');
    await seen(x, '#hrCard:not([hidden])');
    assert.match(await x.page.textContent('#hrName'), /^김민우/);
    assert.deepEqual(await x.page.locator('#hMoveStore option').allTextContents(), ['가산', '사무실']);
    assert.deepEqual([await x.val('#hMoveDate'), await x.val('#hAwayFrom'), await x.val('#hRetireDate')], ['2026-11-18', '2026-11-18', '2026-11-18']);
    // 두 번째부터는 기다리지 않고 바로 열어요
    await x.page.click('[data-tab=today]');
    await hold(x, 'adminHrList');
    await x.page.click('[data-due="김민우"]');
    await seen(x, '#hrCard:not([hidden])');
    await release(x, 'adminHrList');
    assert.equal(await x.page.isVisible('#hrCard'), true, '늦게 온 목록이 카드를 안 닫아요');
    // 옮길 지점이 없으면 말없이 넘어가지 않아요
    await x.page.evaluate(() => { document.getElementById('hMoveStore').innerHTML = ''; });
    await x.page.click('#hMove');
    assert.equal(await x.page.textContent('#hMsg'), '옮길 지점을 골라주세요.');
    return x;
  },
  '저장은 고친 칸만 보내요: 카드를 열어 둔 사이 직원이 바꾼 계좌가 그대로예요': async (browser) => {
    const x = await hrDesk(browser), g = x.g, sent = [], real = g.gs.adminHrSave;
    g.gs.adminHrSave = (pin, name, f) => { sent.push(f); return real(pin, name, f); };
    const save = async () => { await x.page.click('#hSave'); await x.page.getByText('저장했어요.').waitFor(); return sent.pop(); };
    await x.tab();
    await x.card('김민우');
    g.gs.hrSave('김민우', '0123', { rrn: '', phone: '010-4444-5555', addr: '서울 새집', bank: '신한', account: '110-98-7654', holder: '', emergency: '010-9999-1111 누나', start: '', agree: true, device: PHONE.김민우 });
    await x.page.fill('#hMemo', '보건증');
    await x.page.check('#hDocs input[value="근로계약서"]');
    assert.deepEqual(await save(), { memo: '보건증', docs: ['근로계약서'] });
    const h = x.hr('김민우');
    assert.deepEqual([h.bank, h.account, h.addr, h.phone, h.memo], ['신한', '110-98-7654', '서울 새집', '010-4444-5555', '보건증']);
    assert.equal(await x.val('#hAccount'), '110-98-7654', '저장하면 카드에도 새 계좌가 보여요');
    // 은행·계좌·예금주·현금·기한은 서버가 같이 봐서, 하나만 고쳐도 다섯을 같이 보내요
    await x.page.fill('#hAccount', '110-11-2222');
    const pay = await save();
    assert.deepEqual([Object.keys(pay).sort(), pay.account, pay.bank, pay.cash], [['account', 'bank', 'cash', 'cashUntil', 'holder'], '110-11-2222', '신한', false]);
    assert.deepEqual(await save(), {}, '고친 게 없으면 아무 칸도 안 보내요');
    // 시트에 날짜 아닌 글로 적힌 입사일은 카드에 빈칸으로 보여요. 다른 칸만 고쳐 저장해도 안 지워요
    await x.list();
    g.gs.hrWrite_(x.hr('김민우').row, { start: '2020년 봄' });
    await x.card('김민우');
    assert.equal(await x.val('#hStart'), '');
    await x.page.fill('#hMemo', '');
    assert.deepEqual(await save(), { memo: '' });
    assert.deepEqual([x.hr('김민우').start, x.hr('김민우').memo], ['2020년 봄', '']);
    return x;
  },
};

(async () => {
  const srv = await serve();
  const browser = await chromium.launch();
  const g = seed();

  // ── 직원 화면 ──
  const s = await open(browser, 'Index.html', g, { device: PHONE['김민우'] });
  await s.page.getByRole('button', { name: '김민우' }).waitFor();
  assert.deepEqual(await s.page.locator('#names .group').allTextContents(), ['왕십리', '가산', '사무실'], '이름을 매장별로 묶어요');
  await s.page.screenshot({ path: path.join(OUT, '1-이름선택.png'), fullPage: true });
  // 처음 화면: [기존 직원이에요] / [새로 입사했어요]
  assert.deepEqual(await s.page.locator('#pickMode button').allTextContents(), ['기존 직원이에요', '새로 입사했어요']);
  const pm = await open(browser, 'Index.html', g, { device: 'b9b9b9b9b9b9b9b9' });
  await pm.page.locator('#pickMode [data-pm=new]').click();
  await seen(pm, '#joinCard:not([hidden])');
  assert.equal(await pm.page.isChecked('input[name=jkind][value=new]'), true, '새로 입사했어요 → 신규 입사');
  assert.match(await pm.page.textContent('#jStartNote'), /처음 출근하는 날/);
  await pm.page.click('#joinBack');
  await pm.page.click('#joinBtn'); // 명단에 내 이름이 없어요
  await seen(pm, '#joinCard:not([hidden])');
  assert.equal(await pm.page.isChecked('input[name=jkind][value=old]'), true, '명단에 없으면 기존 직원으로');
  await pm.page.close();
  await s.page.getByRole('button', { name: '김민우' }).click();
  await s.page.getByText('오늘 근무').waitFor();
  await s.page.fill('#pin', '0123');
  // 매장 오기 전 길에서 잡아 둔 위치(40초 전, 매장에서 약 230m)가 먼저 와도 안 쓰고, 새로 잡은 위치(매장 안)로 찍혀요
  await s.page.evaluate((st) => { window.__geoStale = { lat: st.latitude + 0.0021, lng: st.longitude, acc: 14, age: 40 }; }, STORE);
  await s.page.click('#btnIn');
  await s.page.getByText('출근 완료').waitFor();
  await s.page.evaluate(() => { window.__geoStale = null; });
  // 위치 줄: 찍힌 매장까지 거리와 GPS 오차(직원이 매장 위치가 틀렸는지 바로 알 수 있게)
  assert.match(await s.page.textContent('#gpsLine'), /^위치왕십리까지 \d+m · 오차 ±12m$/);
  const res = await s.page.textContent('#result');
  assert.match(res, /출근 완료 · 10:07/);
  assert.match(res, /7분 지각/);
  assert.equal(await s.page.isDisabled('#btnIn'), true, '출근 버튼은 한 번 찍으면 꺼져요');
  await s.page.click('#mineBtn');
  await s.page.locator('#mine table').waitFor();
  await s.page.screenshot({ path: path.join(OUT, '2-직원-출근완료.png'), fullPage: true });

  // 이름 기억: 새로고침해도 바로 내 화면
  await s.page.reload();
  await seen(s, 'text=출근 10:07');
  assert.equal(await s.page.inputValue('#pin'), '0123');

  // 앱을 켜 둔 채 다음 날이 되면: 어제 기록 때문에 출근 버튼이 잠기지 않고, 화면으로 돌아오면 오늘 기록을 다시 불러와요
  await setClock(g, '2026-11-19 09:50');
  await s.page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await s.page.waitForFunction(() => /오늘 근무/.test(document.getElementById('today').textContent) && !/출근 10:07/.test(document.getElementById('today').textContent));
  assert.equal(await s.page.isDisabled('#btnIn'), false, '다음 날에는 출근 버튼이 풀려요');
  assert.equal(await s.page.isVisible('#result'), false, '어제 찍은 결과 띠는 접어요');
  await setClock(g, '2026-11-18 10:07');
  await s.page.reload();
  await seen(s, 'text=출근 10:07');
  // 사장님이 비밀번호를 바꿔 줬는데 폰에 옛 번호가 기억돼 있으면: 한 번만 틀린 걸로 세고, 기억을 지워서 열 때마다 쌓이지 않아요
  g.gs.adminSetPin('582941', '김민우', '8642');
  await s.page.reload();
  await seen(s, 'text=이 폰에 기억된 비밀번호가 지금 비밀번호와 달라요');
  assert.equal(await s.page.inputValue('#pin'), '');
  assert.equal(await s.page.evaluate(() => localStorage.getItem('att:pin:김민우')), null);
  await s.page.reload();
  await s.page.getByText('오늘 근무').waitFor();
  assert.equal(g.cache.get('fail:pin:김민우'), '1', '다시 열어도 틀린 횟수가 더 쌓이지 않아요');
  g.gs.adminSetPin('582941', '김민우', '0123');
  await s.page.evaluate(() => localStorage.setItem('att:pin:김민우', '0123'));
  await s.page.reload();
  await seen(s, 'text=출근 10:07');
  assert.equal(await s.page.inputValue('#pin'), '0123');

  // 휴무표에 '결근?'이 적힌 날: 첫 화면 띠 → [못 나왔어요] → 날짜가 채워진 휴무 신청(무급) → 보내면 띠가 사라져요
  g.gs.setMark_('2026-11-13', '김민우', () => '결근?');
  g.gs.setMark_('2026-11-25', '김민우', () => '월차');
  await s.page.reload();
  await seen(s, '#absBar:not([hidden])');
  assert.match(await s.page.textContent('#absBar'), /11\/13\(금\)이 휴무표에 '결근\?'으로 적혔어요/);
  await s.page.screenshot({ path: path.join(OUT, '34-직원-결근띠.png'), fullPage: true });
  await s.page.click('[data-abs-off="2026-11-13"]');
  await seen(s, '#reqForm:not([hidden])');
  assert.equal(await s.page.inputValue('#fDate'), '2026-11-13');
  assert.equal(await s.page.isChecked('input[name=foff][value="무급"]'), true);
  // 휴무 종류: 자주 쓰는 5개 + '다른 휴가 ▾', 고르면 한 줄 설명
  assert.match(await s.page.textContent('#offDesc'), /월급이 빠지는 쉬는 날/);
  assert.equal(await s.page.isVisible('input[name=foff][value="병가"]'), false, '병가·경조 같은 건 접어 둬요');
  await s.page.click('#offMoreBtn');
  await s.page.check('input[name=foff][value="경조"]');
  assert.match(await s.page.textContent('#offDesc'), /경조사/);
  // 경조사 고르기([설정] 경조휴가 규정): 고르면 쉴 수 있는 날 수가 나오고 마지막 날이 채워져요
  assert.equal(await s.page.isVisible('#wEvent'), true, '경조사 고르기');
  assert.match(await s.page.textContent('#fEvent'), /본인 결혼 \(5일\)[\s\S]*배우자 출산 \(20일\)/);
  await s.page.selectOption('#fEvent', '본인 결혼');
  assert.match(await s.page.textContent('#eventHint'), /근무하는 날 기준 5일까지/);
  assert.equal(await s.page.inputValue('#fDateTo'), '2026-11-17');
  await s.page.locator('#reqCard').screenshot({ path: path.join(OUT, '44-직원-휴무종류.png') });
  await s.page.check('input[name=foff][value="무급"]');
  assert.equal(await s.page.inputValue('#fDateTo'), '', '다른 종류로 바꾸면 경조사로 채운 마지막 날은 지워요');
  assert.equal(await s.page.isVisible('#wEvent'), false);
  await s.page.fill('#fReason', '몸이 안 좋았어요');
  await s.page.click('#fSend');
  await s.page.getByText('요청을 보냈어요').waitFor();
  assert.equal(await s.page.isVisible('#absBar'), false);
  // 근무표: 지난달 단추, 내 월차 내역, 승인된 휴무 취소 요청
  await s.page.click('#schedBtn');
  await seen(s, '#cal .d');
  assert.deepEqual(await s.page.locator('#ymSeg button').allTextContents(), ['10월', '11월', '12월']);
  await s.page.click('#leaveBtn');
  await seen(s, '#leaveBox table');
  assert.match(await s.page.textContent('#leaveBox'), /2026년 월차[\s\S]*11월[\s\S]*11\/25/);
  await s.page.locator('#schedCard').screenshot({ path: path.join(OUT, '35-직원-월차내역.png') });
  await s.page.click('#cal [data-d="25"]');
  await s.page.click('[data-cancel-off="2026-11-25"]');
  await s.page.getByText('휴무 취소 요청을 보냈어요').waitFor();
  assert.ok(g.gs.readReqsNow_().some((q) => q.name === '김민우' && q.kind === '취소' && q.date === '2026-11-25'));
  // 휴무 바꾸기: 11/21(토) 쉬는 날에 출근하고 대신 11/24(화)에 쉬기
  await s.page.click('[data-kind=move]');
  await seen(s, '#wDateFrom:not([hidden])');
  assert.equal(await s.page.textContent('#fDateLabel'), '쉴 날 (원래 일하는 날)');
  await s.page.click('#fSend');
  await s.page.getByText('출근할 날과 쉴 날을 둘 다 골라주세요.').waitFor();
  await s.page.fill('#fDateFrom', '2026-11-21');
  await s.page.fill('#fDate', '2026-11-24');
  await s.page.fill('#fReason', '가족 모임이 화요일로 바뀜');
  await s.page.click('#fSend');
  await s.page.locator('#myReqs .item', { hasText: '휴무 바꾸기' }).waitFor();
  assert.match(await s.page.textContent('#myReqs'), /휴무 바꾸기 11\/24\(화\) 쉬고 11\/21\(토\) 출근/);
  await s.page.locator('#reqCard').screenshot({ path: path.join(OUT, '41-직원-휴무바꾸기.png') });
  // 조퇴·외출: 오늘 16:00 조퇴 + 증빙 사진(요청을 보낸 뒤 사진은 뒤에서 올라가요)
  await s.page.click('[data-kind=early]');
  await seen(s, '#wEarly:not([hidden])');
  assert.equal(await s.page.textContent('#fTimeLabel'), '나갈 시각');
  assert.equal(await s.page.isVisible('#wTime2'), false);
  await s.page.check('input[name=fearly][value="외출"]');
  assert.equal(await s.page.isVisible('#wTime2'), true, '외출은 돌아올 시각도');
  await s.page.check('input[name=fearly][value="조퇴"]');
  await s.page.click('#fSend');
  await s.page.getByText('나갈 시각을 넣어주세요.').waitFor();
  await s.page.fill('#fTime', '16:00');
  await s.page.fill('#fReason', '병원');
  await s.page.setInputFiles('#fProof', { name: 'doc.png', mimeType: 'image/png', buffer: Buffer.from(PNG1, 'base64') });
  await s.page.click('#fSend');
  await s.page.getByText('증빙 사진을 올렸어요. 사장님만 볼 수 있어요.').waitFor();
  assert.match(await s.page.textContent('#myReqs'), /조퇴 11\/18\(수\) 16:00에 퇴근 \(원래 10:00-20:00\)/);
  assert.match(await s.page.textContent('#myReqs'), /증빙 ✓/);
  const early = g.gs.readReqsNow_().find((q) => q.name === '김민우' && q.kind === '조퇴');
  assert.match(early.proof, /^https:\/\/drive\.google\.com\/file\/d\//);
  assert.ok(g.drive.files.some((f) => f.mime === 'image/jpeg' && /김민우 조퇴/.test(f.name)), '줄인 JPEG로 저장');
  // 목록의 [증빙 바꾸기]로 다시 올리기
  const [chooser] = await Promise.all([s.page.waitForEvent('filechooser'), s.page.click('#myReqs [data-proof="' + early.id + '"]')]);
  await chooser.setFiles({ name: 'doc2.png', mimeType: 'image/png', buffer: Buffer.from(PNG1, 'base64') });
  await s.page.getByText('증빙 사진을 올렸어요. 사장님만 볼 수 있어요.').waitFor();
  assert.notEqual(g.gs.readReqsNow_().find((q) => q.id === early.id).proof, early.proof, '새 사진으로 바뀌어요');
  await s.page.locator('#reqCard').screenshot({ path: path.join(OUT, '47-직원-조퇴증빙.png') });
  // 정리(뒤쪽 확인이 이 요청들에 걸리지 않게)
  g.gs.readReqsNow_().filter((q) => q.name === '김민우').forEach((q) => g.gs.cancelRequest('김민우', '0123', q.id));
  g.gs.setMark_('2026-11-13', '김민우', () => '');
  g.gs.setMark_('2026-11-25', '김민우', () => '');
  await s.page.reload();
  await seen(s, 'text=출근 10:07');

  // 내 전용 주소: 저장 정보가 지워진 새 브라우저에서도 이 주소로 열면 같은 폰·같은 이름으로 알아봐요
  await s.page.click('#myLinkBtn');
  await seen(s, '#myLinkUrl');
  const myUrl = await s.page.inputValue('#myLinkUrl');
  assert.match(myUrl, /\?d=a1a1a1a1a1a1a1a1&n=%EA%B9%80%EB%AF%BC%EC%9A%B0$/);
  const wiped = await open(browser, 'Index.html' + myUrl.slice(myUrl.indexOf('?')), g, {}); // 저장된 것이 하나도 없는 브라우저
  await wiped.page.getByText('오늘 근무').waitFor(); // 이름을 다시 고르지 않아도 내 화면
  assert.equal(await wiped.page.evaluate(() => localStorage.getItem('att:device')), null);
  await wiped.page.fill('#pin', '0123');
  await wiped.page.click('#myInfoBtn'); // 등록된 폰에서만 열리는 화면: '새 폰'으로 막히지 않아요
  await seen(wiped, '#joinCard:not([hidden])');
  await wiped.page.waitForFunction(() => document.getElementById('joinMsg').hidden);
  assert.ok(!/등록된 폰/.test(await wiped.page.textContent('#joinCard')));
  await wiped.page.close();

  // 멀리서 찍으면 거절
  const far = await open(browser, 'Index.html', g, { device: PHONE['이지은'], geo: { latitude: 37.6, longitude: 126.978, accuracy: 10 } });
  await far.page.getByRole('button', { name: '이지은' }).click();
  await far.page.getByText('오늘 근무').waitFor();
  await far.page.fill('#pin', '5678');
  await far.page.click('#btnIn');
  await far.page.locator('#result.bad').waitFor();
  assert.equal(await far.page.textContent('#rt'), '가산에서 약 2.2km 떨어져 있어요.'); // 큰 글씨는 짧게
  assert.match(await far.page.textContent('#rs'), /^\(허용 반경 100m · GPS 오차 ±10m\) 매장 안 창가나 문 근처에서 다시 눌러주세요\./);
  assert.match(await far.page.textContent('#result'), /매장 위치가 잘못 등록된 거예요/);
  assert.match(await far.page.textContent('#gpsLine'), /가산까지 2\.\dkm · 오차 ±10m · 허용 100m 밖/);
  assert.match(await far.page.getAttribute('#gpsLine', 'class'), /bad/);
  await far.page.screenshot({ path: path.join(OUT, '3-직원-멀리서.png') });
  // 정확한 위치가 꺼진 폰(오차 1000m): 창가로 가라고 하지 않고 켜는 곳을 줄 바꿔서 알려줘요
  await far.ctx.setGeolocation({ latitude: 37.6, longitude: 126.978, accuracy: 1000 });
  await far.page.click('#btnIn');
  await far.page.waitForFunction(() => /정확한 위치/.test(document.getElementById('result').textContent));
  const coarse = await far.page.evaluate(() => document.getElementById('rs').innerText);
  assert.match(coarse, /\n· 아이폰: 설정 → 개인정보 보호 및 보안 → 위치 서비스 → 카카오톡 → '정확한 위치' 켜기\n· 갤럭시: /);
  assert.ok(!/창가/.test(coarse), '정확한 위치가 꺼진 거면 창가로 가도 소용없어요');
  await far.page.screenshot({ path: path.join(OUT, '3b-직원-정확한위치꺼짐.png') });
  await far.ctx.setGeolocation({ latitude: 37.6, longitude: 126.978, accuracy: 10 });

  // 이지은: 11/20(금) 대타 구하기
  await far.page.locator('#pin').dispatchEvent('change');
  await far.page.getByText('아직 보낸 요청이 없어요').waitFor();
  await far.page.click('[data-kind=swap]');
  await far.page.fill('#fDate', '2026-11-20');
  await far.page.fill('#fReason', '집안 행사');
  await far.page.click('#fSend');
  await seen(far, 'text=대타 구함을 올렸어요');
  assert.match(await far.page.textContent('#myReqs'), /대타 11\/20\(금\) 12:00-21:00 대타.*대타 구하는 중/);

  // 김민우: 어제(11/17) 퇴근 정정 요청
  await s.page.click('[data-kind=fix]');
  await s.page.selectOption('#fDateFix', '2026-11-17');
  await s.page.fill('#fTime', '20:05');
  await s.page.fill('#fReason', '마감하다 늦게 찍음');
  assert.equal(await s.page.textContent('#toMgr'), '박준호 점장에게', '우리 매장 점장에게 먼저 보내요');
  await s.page.click('#fSend');
  await s.page.getByText('요청을 보냈어요. 점장이 확인하고 관리자에게 올리면 승인해요.').waitFor();
  assert.match(await s.page.textContent('#myReqs'), /점장 확인 중/);
  assert.match(await s.page.textContent('#swaps'), /11\/20\(금\) 12:00-21:00이지은 님 대신/, '동료의 대타 구함이 보여요');
  await s.page.screenshot({ path: path.join(OUT, '9-직원-요청.png'), fullPage: true });

  // 근무표: 이번 달 달력, 내 지각·정기 휴무, 날짜를 누르면 누가 쉬는지
  const kimNov = () => g.gs.monthGrid_('2026-11', true).rows['김민우'].row;
  g.sheet('26.11').getRange(kimNov(), 10).setValue('만근 예정'); // 시트가 계산한 만근 값처럼
  await s.page.click('#schedBtn');
  await s.page.locator('#cal [data-d="30"]').waitFor();
  assert.match(await s.page.textContent('#fullLine'), /이 달 만근 예정 → 다음 달 월차 1개/);
  assert.equal(await s.page.locator('#cal [data-d]').count(), 30);
  assert.match(await s.page.textContent('#cal [data-d="17"]'), /지각/);
  assert.match(await s.page.getAttribute('#cal [data-d="18"]', 'class'), /\bnow\b/, '오늘 표시');
  const tops = await s.page.evaluate(() => [15, 16, 17, 18, 19, 20, 21].map((d) => document.querySelector('#cal [data-d="' + d + '"]').getBoundingClientRect().top));
  assert.equal(new Set(tops).size, 1, '한 주의 칸이 같은 높이에 있어요: ' + tops);
  assert.match(await s.page.textContent('#cal [data-d="21"]'), /쉼/);
  await s.page.click('#cal [data-d="21"]');
  assert.match(await s.page.textContent('#dayInfo'), /11\/21\(토\).*나: 쉼/);
  await s.page.locator('#schedCard').screenshot({ path: path.join(OUT, '14-직원-근무표.png') });
  await s.page.click('#schedBtn');

  // 박준호: 어제(11/17) 퇴근을 안 찍었어요. [설정] 퇴근확인이 기본(안함)이면 안내가 안 떠요
  const pj = await open(browser, 'Index.html', g, { device: PHONE['박준호'] });
  await pj.page.addInitScript(() => localStorage.setItem('att:pin:박준호', '432198'));
  await pj.page.reload();
  await pj.page.getByRole('button', { name: '박준호' }).click();
  await pj.page.locator('#myReqs').waitFor({ state: 'attached' });
  await pj.page.waitForTimeout(300);
  assert.equal(await pj.page.isVisible('#missOut'), false, '퇴근확인 안함: 퇴근 누락 안내 없음');
  // 퇴근확인을 켜면 안내가 떠요 → 버튼을 누르면 정정 양식이 채워져요
  g.gs.setSetting_('퇴근확인', '함');
  g.gs.MEMO_ = {};
  await pj.page.reload(); // 고른 이름은 기억해서 바로 내 화면이 열려요
  await pj.page.locator('#missOut:not([hidden])').waitFor();
  assert.match(await pj.page.textContent('#missOut'), /11\/17\(화\) 퇴근을 안 찍었어요/);
  await pj.page.screenshot({ path: path.join(OUT, '12-직원-퇴근누락.png'), fullPage: true });
  await pj.page.click('#missGo');
  assert.equal(await pj.page.inputValue('#fDateFix'), '2026-11-17');
  assert.equal(await pj.page.isChecked('input[name=ftype][value=out]'), true);
  await pj.page.click('[data-kind=fix]'); // 양식 닫기
  // 목록을 연 뒤에 사장님이 이지은을 그날 왕십리로 지원 보냈어요: 본 것(가산 12:00-21:00)과 다르니 안 받아지고, 목록이 저절로 새로 와요
  const swapText = (re) => pj.page.waitForFunction((x) => new RegExp(x).test(document.getElementById('swaps').textContent), re);
  await swapText('^동료가 대타를 구해요가산 11/20\\(금\\) 12:00-21:00');
  // 비밀번호를 잘못 고친 채 누르면 한 번만 틀린 걸로 세요(목록을 새로 받느라 같은 비밀번호를 또 보내지 않아요)
  const wrongPins = () => { const sh = g.sheet('의심기록'), at = []; for (let r = 2; r <= sh.getLastRow(); r++) { const x = sh.rowDisplay(r); if (x[1] === '박준호' && x[2] === '비밀번호 틀림') at.push(r); } return at; };
  const wrongs0 = wrongPins().length;
  await pj.page.fill('#pin', '000999');
  await pj.page.locator('[data-take]').click();
  await pj.page.getByText('비밀번호가 틀렸어요').first().waitFor();
  await pj.page.waitForTimeout(600); // 또 보냈다면 그 답까지 올 시간
  assert.equal(wrongPins().length - wrongs0, 1, '한 번 누르면 비밀번호 틀림도 한 번');
  g.sheet('의심기록').deleteRow(wrongPins().pop()); // 뒤 장면의 [의심기록]은 그대로
  await pj.page.fill('#pin', '432198');
  g.gs.setMark_('2026-11-20', '이지은', () => '왕십리');
  await pj.page.locator('[data-take]').click();
  await pj.page.getByText('그사이 매장이나 시간이 바뀌었어요. 목록을 다시 확인해 주세요.').waitFor();
  await swapText('^동료가 대타를 구해요왕십리 11/20\\(금\\) 10:00-20:00');
  assert.equal(g.gs.readReqsNow_().filter((r) => r.kind === '대타')[0].state, '대기', '아직 아무도 안 받았어요');
  g.gs.setMark_('2026-11-20', '이지은', () => '');
  await pj.page.locator('[data-take]').click();
  await swapText('^동료가 대타를 구해요가산 11/20\\(금\\) 12:00-21:00');
  await pj.page.locator('[data-take]').click();
  await pj.page.getByText('대타를 수락했어요').waitFor();
  assert.match(await pj.page.textContent('#myReqs'), /내가 대타 · 승인 대기/);
  assert.equal(await pj.page.isVisible('#wTo'), false, '점장 본인 요청은 관리자에게 바로(고르는 칸 없음)');

  // ── 점장 화면: 박준호(왕십리 점장)가 이름 + 내 비밀번호로 들어가서 관리자에게 올려요 ──
  const m = await open(browser, 'Admin.html', g, { prompt: '퇴근 20:05 맞아요' });
  await m.page.click('#loginMode');
  await m.page.locator('#mgrName option').first().waitFor({ state: 'attached' });
  assert.deepEqual(await m.page.locator('#mgrName option').allTextContents(), ['박준호']);
  await m.page.fill('#apin', '432198');
  await m.page.click('#loginForm button');
  await m.page.locator('#people .person').first().waitFor();
  assert.match(await m.page.textContent('#roleTag'), /왕십리 점장 · 박준호/);
  const mp = await m.page.textContent('#people');
  assert.match(mp, /김민우/);
  assert.doesNotMatch(mp, /이지은/, '점장은 자기 매장만');
  assert.match(await m.page.textContent('#reqs'), /김민우.*퇴근 20:05로 고쳐주세요.*점장 확인 전/);
  await m.page.screenshot({ path: path.join(OUT, '16-점장-오늘.png'), fullPage: true });
  // 점장 [직원] 탭: 우리 매장 직원 이름·휴대폰만(인사 카드는 못 열어요)
  await m.page.click('[data-tab=hr]');
  await seen(m, '#hrList .hrp');
  assert.match(await m.page.textContent('#hrIntro'), /우리 매장 직원 이름과 휴대폰/);
  assert.equal(await m.page.locator('#hrList [data-hr]').count(), 0);
  assert.match(await m.page.textContent('#hrList'), /김민우/);
  assert.ok(!/이지은/.test(await m.page.textContent('#hrList')), '다른 매장 직원은 안 보여요');
  await m.page.click('[data-tab=today]');
  await m.page.click('[data-fwd]');
  await m.page.getByText('관리자에게 올렸어요').waitFor();
  assert.match(await m.page.textContent('#reqs'), /관리자 승인을 기다리는 중/);
  await m.page.click('[data-tab=set]');
  assert.equal(await m.page.isVisible('#tgStatus'), false, '점장은 텔레그램 설정 안 보여요');
  assert.equal(await m.page.isVisible('#devices'), false, '직원 관리도 안 보여요');
  assert.equal(await m.page.textContent('#codeVer'), '', '코드 버전은 사장님만');
  assert.match(await m.page.textContent('#stores'), /왕십리.*점장 박준호/);
  assert.doesNotMatch(await m.page.textContent('#stores'), /가산/);
  await m.page.click('[data-tab=month]');
  await m.page.locator('#sumTable [data-who]').first().waitFor();
  assert.doesNotMatch(await m.page.textContent('#sumTable'), /차감액|원/, '점장 화면엔 차감액이 없어요');
  assert.equal(await m.page.isVisible('#export'), false);
  // 로그아웃하면 다시 로그인 화면
  await m.page.click('[data-tab=set]');
  await m.page.click('#logout');
  await seen(m, '#login:not([hidden])');
  assert.equal(await m.page.evaluate(() => localStorage.getItem('att:admin') || sessionStorage.getItem('att:admin')), null);

  // 신입: 비밀번호·인사 정보가 아직 없어요 → 출근 버튼 대신 [시작하기] → 인사 정보를 넣으면서 비밀번호를 정하고 그다음 출근
  const nw = await open(browser, 'Index.html', g, { device: PHONE['신입'], geo: { latitude: 37.58, longitude: 126.978, accuracy: 10 } });
  await nw.page.getByRole('button', { name: '신입' }).click();
  await seen(nw, '#hrGate:not([hidden])');
  assert.equal(await nw.page.isVisible('#btnIn'), false, '출근 버튼 대신 안내가 보여요');
  assert.equal(await nw.page.isVisible('#pinBox'), false, '비밀번호는 양식에서 정해요');
  assert.match(await nw.page.textContent('#hrGate'), /처음이에요! 출근하기 전에 인사 정보를 한 번 넣어주세요/);
  await nw.page.screenshot({ path: path.join(OUT, '11-직원-처음-인사정보.png'), fullPage: true });
  await nw.page.click('#hrGateGo');
  await seen(nw, '#joinCard:not([hidden])');
  assert.equal(await nw.page.textContent('#jTitle'), '처음 시작하기 · 인사 정보');
  assert.equal(await nw.page.isVisible('#wjPin'), true, '비밀번호 칸');
  assert.equal(await nw.page.isVisible('#jAgreeJoin'), true, '출퇴근 확인 동의도 여기서');
  assert.equal(await nw.page.isVisible('#wjName'), false);
  await nw.page.fill('#jRrn1', '960303');
  await nw.page.fill('#jRrn2', '2345678');
  await nw.page.fill('#jPhone', '010-4444-5555');
  await nw.page.fill('#jAddr', '서울 금천구 가산로 9');
  await nw.page.fill('#jBank', '국민');
  await nw.page.fill('#jAccount', '123456-78-111111');
  await nw.page.fill('#jStart', '2026-11-10');
  await nw.page.fill('#jPin', '2468');
  await nw.page.fill('#jPin2', '2468');
  await nw.page.check('#jAgree');
  await nw.page.check('#jAgreeLoc');
  await nw.page.click('#jSend');
  await nw.page.getByText('비상연락처(가족 등 급할 때 연락할 사람의 전화번호)를 넣어주세요.').waitFor();
  await nw.page.fill('#jEmergency', '010-9999-8888 어머니');
  await nw.page.click('#jSend'); // '신입 님 맞아요?' 확인 창은 [확인]
  await seen(nw, '#me:not([hidden])');
  await nw.page.getByText('비밀번호가 정해졌어요').waitFor();
  await nw.page.waitForFunction(() => document.getElementById('hrGate').hidden);
  assert.equal(await nw.page.isVisible('#agreeBox'), false, '동의는 양식에서 했어요');
  assert.equal(g.gs.staff_().find((x) => x.name === '신입').pin, '2468');
  await nw.page.click('#btnIn');
  await nw.page.getByText('출근 완료').waitFor();

  // 최유나가 새 폰(등록 안 된 폰)으로 찍으려 함 → 거절 + 승인 요청 (사무실, 수요일 휴무)
  const np = await open(browser, 'Index.html', g);
  await np.page.getByRole('button', { name: '최유나' }).click();
  await np.page.getByText('오늘은 쉬는 날이에요').waitFor();
  await np.page.fill('#pin', '5555');
  await np.page.click('#btnIn');
  await np.page.locator('#result.bad').waitFor();
  assert.match(await np.page.textContent('#result'), /등록된 폰이 아니에요/);
  await np.page.screenshot({ path: path.join(OUT, '8-직원-새폰.png') });

  // 카톡 안에서 열면 안내가 떠요
  // 카톡 안에서 열면(기본): '다른 브라우저로 열기'를 누르지 말라고 한 번 알려요([알겠어요]를 누르면 다시 안 떠요)
  const kakao = await open(browser, 'Index.html', g, { ua: devices['iPhone 13'].userAgent + ' KAKAOTALK 10.4.5' });
  await kakao.page.locator('#inapp:not([hidden])').waitFor();
  assert.equal(await s.page.isVisible('#inapp'), false, '이름을 고른 사파리에서는 안 떠요');
  assert.match(await kakao.page.textContent('#inapp'), /카톡 안에서 그대로 쓰세요[\s\S]*"다른 브라우저로 열기"는 누르지 마세요/);
  await kakao.page.locator('#inapp').screenshot({ path: path.join(OUT, '49-직원-카톡안내.png') });
  await kakao.page.click('#inappOk');
  assert.equal(await kakao.page.isVisible('#inapp'), false);
  await kakao.page.reload();
  await kakao.page.getByRole('button', { name: '김민우' }).waitFor();
  assert.equal(await kakao.page.isVisible('#inapp'), false, '한 번 [알겠어요]를 누르면 다시 안 떠요');
  // 카톡에서 입사 등록: 다른 브라우저 경고 없음
  const kjoin = await open(browser, 'Index.html?join=' + encodeURIComponent('가산'), g, { ua: devices['Pixel 7'].userAgent + ' KAKAOTALK 10.4.5' });
  await seen(kjoin, '#joinCard:not([hidden])');
  assert.equal(await kjoin.page.isVisible('#jInapp'), false);
  await kjoin.page.close();
  // 카톡 밖(사파리 등) 폰에서 처음 열면: 카톡 링크로 열라고. 입사 등록 화면에도
  const safari = await open(browser, 'Index.html', g, { device: 'c1c1c1c1c1c1c1c1' });
  await safari.page.locator('#inapp:not([hidden])').waitFor();
  assert.match(await safari.page.textContent('#inapp'), /카카오톡에서 받은 링크로 열어 주세요/);
  await safari.page.locator('#inapp').screenshot({ path: path.join(OUT, '49b-직원-다른브라우저경고.png') });
  await safari.page.locator('#pickMode [data-pm=new]').click();
  await seen(safari, '#jInapp:not([hidden])');
  assert.match(await safari.page.textContent('#jInapp'), /카카오톡에서 받은 링크로 열어서 등록해 주세요/);
  await safari.page.close();
  // 사장님 화면은 카톡 안에서 열어도 안내가 없어요
  const kadmin = await open(browser, 'Admin.html', g, { ua: devices['iPhone 13'].userAgent + ' KAKAOTALK 10.4.5' });
  await kadmin.page.locator('#loginForm').waitFor();
  assert.equal(await kadmin.page.locator('#inapp').count(), 0);
  await kadmin.page.close();

  // ── 사장님 화면 ── (비번 정하기 창에는 7351 을 넣어요)
  const a = await open(browser, 'Admin.html', g, { prompt: '7351' });
  await a.page.fill('#apin', '1111');
  await a.page.click('#loginForm button');
  await a.page.getByText('관리자 비밀번호가 틀렸어요').waitFor();
  g.cache.clear();
  await a.page.fill('#apin', '582941');
  await a.page.click('#loginForm button');
  await a.page.locator('#people .person').first().waitFor();
  const people = await a.page.textContent('#people');
  assert.match(people, /김민우.*지각/);
  assert.match(people, /최유나.*휴무/);
  assert.equal(await a.page.isVisible('#pendingCard'), true, '새 폰 승인 요청이 보여요');
  assert.match(await a.page.textContent('#suspects'), /최유나 · 새 폰 승인 요청/);
  assert.match(await a.page.textContent('#suspects'), /이지은 · 매장 밖/);
  // 매장 필터
  await a.page.click('#storeChips [data-store="가산"]');
  const onlyGasan = await a.page.textContent('#people');
  assert.match(onlyGasan, /이지은/);
  assert.doesNotMatch(onlyGasan, /김민우/);
  await a.page.click('#storeChips [data-store=""]');
  await a.page.screenshot({ path: path.join(OUT, '4-사장님-오늘.png'), fullPage: true });
  // 승인할 때 막힌 출근 시도가 있으면 그 시각으로 출근도 적을지 물어요. 여기서는 [취소](직원이 다시 눌러서 찍어요)
  await a.page.removeAllListeners('dialog');
  const askedA = [];
  a.page.on('dialog', (d) => { askedA.push(d.message()); if (/출근 시도가 있어요/.test(d.message())) d.dismiss(); else d.accept(); });
  await a.page.click('[data-approve="최유나"]');
  await a.page.getByText('승인했어요').waitFor();
  assert.match(askedA.join(' | '), /최유나 님 \d\d:\d\d 출근 시도가 있어요\. 이 시각으로 출근도 적을까요\?/);
  await a.page.removeAllListeners('dialog');
  a.page.on('dialog', (d) => (d.type() === 'prompt' ? d.accept('7351') : d.accept()));
  assert.equal(await a.page.isVisible('#pendingCard'), false);
  // [확인]이면 승인 뒤 그 시각으로 출근도 적어요(직원이 다시 눌러 늦은 시각이 되지 않게). 따로 새 세상에서 확인해요
  const g2 = seed();
  assert.throws(() => g2.gs.punch({ name: '김민우', pin: '0123', type: 'in', lat: 37.5666, lng: 126.978, acc: 15, device: 'f7f7f7f7f7f7f7f7', label: 'Android 크롬', agree: true }), /등록된 폰이 아니에요/);
  g2.setKst('2026-11-18 10:15');
  const a2 = await open(browser, 'Admin.html', g2);
  await a2.page.fill('#apin', '582941');
  await a2.page.click('#loginForm button');
  await seen(a2, '#pendingCard:not([hidden])');
  await a2.page.removeAllListeners('dialog');
  const asked2 = [];
  a2.page.on('dialog', (d) => { asked2.push(d.message()); d.accept(); });
  await a2.page.click('[data-approve="김민우"]');
  await a2.page.getByText('출근도 10:07로 적었어요').waitFor();
  assert.match(asked2.join(' | '), /김민우 님 10:07 출근 시도가 있어요\. 이 시각으로 출근도 적을까요\?/);
  const kim18 = (() => { const sh = g2.sheet('출퇴근기록'); for (let r = 2; r <= sh.getLastRow(); r++) { const v = sh.rowDisplay(r); if (v[0] === '2026-11-18' && v[2] === '김민우') return v; } return null; })();
  assert.equal(kim18 && kim18[5], '10:07', '승인한 10:15가 아니라 처음 누른 10:07로 적혀요');
  g2.gs.MEMO_ = {};
  assert.match(g2.gs.findStaff_('김민우').device, /f7f7f7f7f7f7f7f7/, '폰 승인도 됐어요');
  assert.deepEqual(a2.errors, []);
  await a2.page.close();
  // 승인 뒤에는 새 폰으로 찍혀요
  await np.page.click('#btnIn');
  await np.page.getByText('출근 완료').waitFor();
  // 최유나 비밀번호 5555는 쉬운 번호 → 바꾸라는 안내 → 바꾸기
  await np.page.locator('#weakPin:not([hidden])').waitFor();
  await np.page.click('#weakGo');
  await np.page.fill('#newPin', '8642');
  await np.page.fill('#newPin2', '8642');
  await np.page.click('#pinChangeSend');
  await np.page.getByText('바꿨어요').waitFor();
  assert.equal(g.gs.staff_().find((x) => x.name === '최유나').pin, '8642');

  // 직원 요청 2건(김민우 정정, 이지은→박준호 대타) 승인
  await a.page.click('#refresh');
  await a.page.locator('#reqCard:not([hidden])').waitFor();
  const reqText = await a.page.textContent('#reqs');
  assert.match(reqText, /김민우.*11\/17\(화\) 퇴근 20:05로 고쳐주세요.*지금 기록 20:00.*사유: 마감하다 늦게 찍음/);
  assert.match(reqText, /이지은.*11\/20\(금\) 가산 12:00-21:00 → 박준호 님이 대신 근무/); // 동료가 받은 매장·시간 그대로
  assert.match(reqText, /점장 박준호 확인 퇴근 20:05 맞아요/, '점장이 올린 요청과 한마디');
  await a.page.locator('#reqCard').screenshot({ path: path.join(OUT, '10-사장님-요청.png') });
  await a.page.locator('[data-rq-ok]').first().click();
  await a.page.getByText('승인했어요. 기록과 근무표에 반영됐어요.').waitFor();
  await a.page.locator('[data-rq-ok]').first().click();
  await a.page.waitForFunction(() => document.getElementById('reqCard').hidden);
  const fixed = g.sheet('출퇴근기록');
  let found17 = false;
  for (let r = 2; r <= fixed.getLastRow(); r++) {
    const v = fixed.rowDisplay(r);
    if (v[0] === '2026-11-17' && v[2] === '김민우') { found17 = true; assert.equal(v[6], '20:05'); }
  }
  assert.ok(found17);
  assert.equal(g.sheet('근무변경').getLastRow(), 2, '대타 승인 → 대타 시간만 근무변경에 1줄');
  g.gs.GRID_ = {};
  assert.equal(g.gs.dayMark_('이지은', '2026-11-20'), '휴무', '휴무표: 요청한 사람 휴무');
  assert.equal(g.gs.dayMark_('박준호', '2026-11-20'), '대타 가산', '휴무표: 다른 매장(가산) 대타는 대타 + 매장 이름');
  assert.equal(g.gs.dayMark_('김민우', '2026-11-18'), '10:07', '휴무표: 오늘 지각 시간이 자동으로');

  await a.page.click('[data-tab=month]');
  await a.page.locator('#sumTable [data-who]').first().waitFor();
  await a.page.click('#sumTable [data-who="김민우"]');
  await a.page.getByText('김민우 날짜별 기록').waitFor();
  const sum = await a.page.textContent('#sumTable');
  assert.match(sum, /김민우.*2회19분.*3,800원/);
  assert.match(sum, /이지은가산조퇴 30분/);
  const cut = await a.page.evaluate(() => Array.from(document.querySelectorAll('.scroll')).map((el) => el.scrollWidth - el.clientWidth));
  assert.ok(cut.every((x) => x <= 0), '휴대폰에서 표가 잘려요: ' + cut);
  await a.page.screenshot({ path: path.join(OUT, '5-사장님-월별.png'), fullPage: true });
  // 확인할 것: '결근?'을 체크해서 한 번에 무급으로 → 월차 현황 보기
  g.gs.setMark_('2026-11-13', '이지은', () => '결근?');
  await a.page.click('#next');
  await a.page.click('#prev');
  await seen(a, '#issueList [data-abs]');
  assert.match(await a.page.textContent('#issueList'), /이지은[\s\S]*11\/13\(금\)/);
  await a.page.locator('#issueCard').screenshot({ path: path.join(OUT, '36-사장님-확인할것.png') });
  await a.page.check('#issueList [data-abs="0"]');
  await a.page.click('#issueActs [data-fix="무급"]');
  await a.page.getByText('1건을 바꿨어요.').waitFor();
  g.gs.GRID_ = {};
  assert.equal(g.gs.dayMark_('이지은', '2026-11-13'), '무급');
  g.gs.setMark_('2026-11-13', '이지은', () => '');
  // 지원 근무: 누가 어디로 몇 번
  g.gs.setMark_('2026-11-12', '이지은', () => '왕십리');
  g.gs.setMark_('2026-11-11', '이지은', () => '왕십리 10:20');
  await a.page.click('#supMonth');
  await a.page.getByText('11월 · 모두 3번').waitFor(); // 이지은 2번 + 위에서 승인한 박준호의 가산 대타(11/20, '대타 가산') 1번
  assert.match(await a.page.textContent('#supList'), /이지은[\s\S]*2번[\s\S]*→ 왕십리 2번 \(11\/11, 11\/12\)/);
  await a.page.locator('#supCard').screenshot({ path: path.join(OUT, '38-사장님-지원근무.png') });
  g.gs.setMark_('2026-11-12', '이지은', () => '');
  g.gs.setMark_('2026-11-11', '이지은', () => '');
  await a.page.click('#leaveShow');
  await seen(a, '#leaveTable tbody tr');
  assert.match(await a.page.textContent('#leaveTable'), /김민우/);
  // 받음(부여)은 사장님이 정해요: 1개로 → 자동으로
  await a.page.selectOption('#leaveTable [data-grant="김민우"]', '1');
  await a.page.getByText(/김민우 님 11월 받은 월차를 1개로 정했어요/).waitFor();
  assert.match(await a.page.textContent('#leaveTable'), /사장님이 정함/);
  assert.equal(g.sheet('26.11').cells.get(kimNov() + ',7'), 1);
  await a.page.locator('#leaveCard').screenshot({ path: path.join(OUT, '37-사장님-월차현황.png') });
  await a.page.selectOption('#leaveTable [data-grant="김민우"]', 'auto');
  await a.page.getByText(/김민우 님 11월 받은 월차를 자동으로 정했어요/).waitFor();
  await a.page.click('#export');
  await a.page.getByText("'정산 2026-11' 시트를 만들었어요").waitFor();
  // 직원 1년 보기: 김민우 12달(11월까지) + 합계, 1년 요약 시트
  assert.equal(await a.page.inputValue('#yrName'), '김민우', '위 표에서 누른 사람이 골라져요');
  g.sheet('26.11').getRange(kimNov(), 10).setValue('아님: 11/17 결근?');
  await a.page.click('#yrGo');
  await seen(a, '#yrTable tbody tr');
  assert.match(await a.page.textContent('#yrFull'), /만근 아님: 11월 11\/17 결근\?/);
  const yr = await a.page.textContent('#yrTable');
  assert.match(yr, /11월.*\d+일.*2회.*합계/);
  assert.match(yr, /1월기록 없음/);
  await a.page.locator('#yearCard').screenshot({ path: path.join(OUT, '21-사장님-1년보기.png') });
  await a.page.click('#yrExport');
  await a.page.getByText("'연간 2026' 시트를 만들었어요").waitFor();
  assert.ok(g.sheet('연간 2026'));
  const yearOver = await a.page.evaluate(() => { const el = document.querySelector('#yearCard .scroll'); return el.scrollWidth - el.clientWidth; });
  assert.ok(yearOver <= 0, '1년 표가 휴대폰에서 잘려요: ' + yearOver);

  await a.page.click('[data-tab=set]');
  assert.match(await a.page.textContent('#codeVer'), /^출퇴근 코드 버전 dev \(붙여넣은 파일 맨 끝 줄의 번호와 같아야 해요\)$/, '[설정] 맨 아래: 지금 웹 앱의 코드 버전');
  assert.match(await a.page.textContent('#stores'), /왕십리.*위치 등록됨.*가산.*위치 등록됨.*사무실.*직원별 시간/);
  // 정확한 위치가 꺼진 폰(오차 500m)으로는 매장 위치를 등록하지 않아요
  await a.ctx.setGeolocation({ ...STORE, accuracy: 500 });
  await a.page.click('[data-place="왕십리"]');
  await a.page.locator('#placeMsg.bad').waitFor({ timeout: 20000 });
  assert.match(await a.page.textContent('#placeMsg'), /오차가 500m나 돼서 매장 위치로 쓸 수 없어요.*정확한 위치/);
  await a.ctx.setGeolocation({ ...STORE, accuracy: 12 });
  // 시트에 손으로 적은 좌표(앱으로 등록한 기록과 다름)는 [다시 등록]을 권해요
  g.sheet('매장').getRange(3, 4, 1, 2).setValues([['37.58001', '126.97801']]); // 가산
  g.gs.MEMO_ = {};
  await a.page.click('#refresh');
  await a.page.click('[data-tab=set]');
  await a.page.waitForFunction(() => /가산.*앱으로 등록한 기록이 없는 좌표/.test(document.getElementById('stores').textContent));
  await a.page.click('[data-place="왕십리"]');
  await a.page.getByText('왕십리 위치를 등록했어요').waitFor();
  assert.match(await a.page.textContent('#stores'), /왕십리.*위치 등록됨 · 반경 \d+m · 앱으로 등록 · \d\d\/\d\d \d\d:\d\d · 오차 12m/);
  await a.page.locator('#stores').screenshot({ path: path.join(OUT, '21b-사장님-매장위치.png') });
  // 점장이 처음 위치(사장님이 등록한 곳)에서 150m 넘게 옮기면 사장님 [설정]에 처음 좌표가 빨갛게 보여요(되돌릴 수 있게)
  g.gs.adminSetPlace({ name: '박준호', pin: '432198' }, '왕십리', STORE.latitude + 0.002, STORE.longitude, 10);
  g.gs.MEMO_ = {};
  await a.page.click('#refresh');
  await a.page.click('[data-tab=set]');
  await a.page.waitForFunction(() => /왕십리.*점장이 처음 위치 37\.566500, 126\.978000에서 약 2\d\dm 옮겼어요/.test(document.getElementById('stores').textContent));
  await a.page.click('[data-place="왕십리"]'); // 사장님이 다시 등록하면 그곳이 처음 위치예요
  await a.page.waitForFunction(() => /왕십리.*위치 등록됨/.test(document.getElementById('stores').textContent) && !/처음 위치/.test(document.getElementById('stores').textContent));
  assert.equal(await a.page.inputValue('#appUrl'), 'https://script.google.com/macros/s/TEST/exec');
  // 텔레그램 연결
  await a.page.fill('#tgToken', '123456789:' + 'A'.repeat(35));
  await a.page.click('#tgSave');
  await a.page.getByText('저장했어요 (@goodphone_test_bot)').waitFor();
  await seen(a, '#tgCodeBox:not([hidden])');
  const ownerCode = (await a.page.textContent('#tgCode')).trim();
  assert.match(ownerCode, /^\/start \d{6}$/);
  assert.match(await a.page.getAttribute('#tgOwnerOpen', 'href'), /^https:\/\/t\.me\/goodphone_test_bot\?start=own\d{6}$/);
  await a.page.click('#tgLink');
  await a.page.getByText('봇에게 온 연결 코드가 없어요').waitFor();
  g.tg.updates.push({ update_id: 1, message: { chat: { id: 4242, type: 'private' }, text: ownerCode } });
  await a.page.click('#tgLink');
  await a.page.getByText('연결됐어요!').waitFor();
  assert.match(await a.page.textContent('#tgStatus'), /연결됨/);
  assert.equal(await a.page.isVisible('#tgSetup'), false);
  // 직원 관리: 사장님이 이지은 비밀번호를 미리 정해줘요
  await a.page.click('[data-setpin="이지은"]');
  await a.page.getByText('이지은 님 비밀번호를 정했어요').waitFor();
  assert.equal(g.gs.staff_().find((x) => x.name === '이지은').pin, '7351');
  assert.match(g.tg.sent.at(-1).text, /알림이 연결됐어요/);
  await a.page.screenshot({ path: path.join(OUT, '6-사장님-설정.png'), fullPage: true });

  // ── 테스트 도구: 알림 시험, 마감 정리 미리 보기, 테스트 직원 ──
  await a.page.click('#notifyTest');
  await a.page.getByText('텔레그램(으)로 시험 알림을 보냈어요').waitFor();
  assert.match(g.tg.sent.at(-1).text, /시험 알림/);
  const sheetBefore = g.sheet('출퇴근기록').getLastRow();
  await a.page.click('[data-close="today"]');
  await seen(a, '#closeOut:not([hidden])');
  assert.match(await a.page.textContent('#closeOut'), /11\/18\(수\) · 출근 \d+명/);
  assert.equal(g.sheet('출퇴근기록').getLastRow(), sheetBefore, '미리 보기는 아무것도 안 바꿔요');
  await a.page.selectOption('#testStore', '왕십리');
  await a.page.click('#testMake');
  await a.page.getByText('테스트 직원을 왕십리에 만들었어요').waitFor();
  await a.page.locator('#testCard').screenshot({ path: path.join(OUT, '19-사장님-테스트.png') });
  // 사장님 폰(아무 폰)으로, 매장에서 먼 곳에서도 테스트 직원으로 찍혀요
  const tt = await open(browser, 'Index.html', g, { geo: { latitude: 35.1, longitude: 129.0, accuracy: 30 }, device: PHONE['김민우'] });
  await tt.page.getByRole('button', { name: '테스트' }).click();
  await seen(tt, '#testNote:not([hidden])');
  await tt.page.fill('#pin', '9753');
  await tt.page.check('#agree');
  await tt.page.click('#btnIn');
  await tt.page.getByText('출근 완료').waitFor();
  assert.match(await tt.page.textContent('#result'), /테스트라 위치는 안 봤어요/);
  assert.equal(g.gs.staff_().find((x) => x.name === '김민우').deviceId, PHONE['김민우'], '김민우 폰 등록은 그대로');
  await a.page.click('#testClear');
  await a.page.getByText(/테스트 기록 \d+줄을 지웠어요/).waitFor();
  assert.ok(!g.gs.staff_().some((x) => x.name === '테스트'), '테스트 직원이 지워져요');
  assert.equal(g.sheet('출퇴근기록').getLastRow(), sheetBefore, '테스트 출근 기록도 지워져요');

  // 작은 폰(아이폰 SE, 폭 320)에서도 가로로 안 넘쳐요
  const se = await open(browser, 'Index.html', g, { device: PHONE['신입'], device_: devices['iPhone SE'] });
  await se.page.getByRole('button', { name: '신입' }).click();
  await se.page.getByText('오늘 근무').waitFor();
  await se.page.fill('#pin', '2468');
  // 비밀번호를 넣으면 첫 화면 안내를 다시 불러와요(위쪽에 띠가 생겨 단추 자리가 움직여요). 다 불러온 뒤에 눌러요
  await se.page.locator('#pin').dispatchEvent('change');
  await se.page.waitForFunction(() => !/불러오는 중/.test(document.getElementById('today').textContent));
  await se.page.click('#schedBtn');
  await se.page.locator('#cal [data-d="30"]').waitFor();
  const seOver = await se.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(seOver <= 0, '작은 폰 가로 스크롤 ' + seOver + 'px');
  const ase = await open(browser, 'Admin.html', g, { device_: devices['iPhone SE'] });
  await ase.page.fill('#apin', '582941');
  await ase.page.click('#loginForm button');
  await ase.page.locator('#people .person').first().waitFor();
  await ase.page.click('[data-tab=set]');
  const aseOver = await ase.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(aseOver <= 0, '작은 폰 사장님 화면 가로 스크롤 ' + aseOver + 'px');
  await ase.page.screenshot({ path: path.join(OUT, '13-사장님-직원관리-SE.png'), fullPage: true });

  // 다크 모드 한 장
  const d = await open(browser, 'Index.html', g, { dark: true, device: PHONE['박준호'] });
  await d.page.getByRole('button', { name: '박준호' }).click();
  await d.page.getByText('오늘 근무').waitFor();
  assert.ok(!/출근 10:04/.test(await d.page.textContent('#today')), '비밀번호 없이는 출근 시각이 안 보여요');
  await d.page.fill('#pin', '432198');
  await d.page.locator('#pin').dispatchEvent('change');
  await d.page.getByText('출근 10:04').waitFor();
  await d.page.screenshot({ path: path.join(OUT, '7-직원-다크모드.png') });

  // ── 직원 텔레그램 알림 켜기 (사장님이 봇을 연결한 뒤) ──
  await s.page.reload();
  await seen(s, '#tgCard:not([hidden])');
  assert.equal(await s.page.textContent('#tgState'), '꺼짐');
  await s.page.click('#tgStart');
  await s.page.locator('#tgStep:not([hidden])').waitFor();
  const href = await s.page.getAttribute('#tgOpen', 'href');
  assert.match(href, /^https:\/\/t\.me\/goodphone_test_bot\?start=g[0-9a-f]{15}$/);
  await s.page.click('#tgCheck');
  await s.page.getByText('아직 연결 전이에요').waitFor();
  g.tg.updates.push({ update_id: 2, message: { chat: { id: 7001, type: 'private' }, text: '/start ' + href.split('start=')[1] } });
  await s.page.click('#tgCheck');
  await s.page.getByText('연결됐어요!').waitFor();
  assert.equal(await s.page.textContent('#tgState'), '켜짐');
  // [시험 알림 받기]: 바로 텔레그램으로
  assert.equal(await s.page.isVisible('#tgTest'), true);
  await s.page.click('#tgTest');
  await s.page.getByText('텔레그램으로 시험 알림을 보냈어요').waitFor();
  assert.ok(g.tg.sent.some((m) => String(m.chat_id) === '7001' && /시험 알림/.test(m.text)));
  // 다시 열면 오늘 출근 전 알림 안내(오늘은 이미 출근을 찍었어요)
  await s.page.reload();
  await seen(s, '#tgPre:not([hidden])');
  assert.match(await s.page.textContent('#tgPre'), /오늘은 알림 전에 출근을 찍어서/);
  await s.page.locator('#tgCard').screenshot({ path: path.join(OUT, '18-직원-텔레그램.png') });

  // ── 다음 달 휴무 고르기 (11/20~11/25) ──
  await setClock(g, '2026-11-20 10:00');
  await s.page.reload();
  await seen(s, '#wishBar:not([hidden])');
  assert.match(await s.page.textContent('#wishBar'), /12월 휴무 고르는 기간이에요/);
  await s.page.click('#wishGo');
  await s.page.locator('#cal [data-d="8"]').waitFor();
  assert.match(await s.page.getAttribute('#cal [data-d="25"]', 'class'), /hol/, '성탄절은 빨간 날');
  // 날짜를 누르면 화면에서만 바로 바뀌어요(서버를 안 불러요). 휴무·월차를 고르고 [저장]을 한 번 눌러요
  await s.page.click('#cal [data-d="8"]');
  await s.page.getByText('12/8(화) 휴무?를 골랐어요').waitFor();
  assert.match(await s.page.textContent('#cal [data-d="8"]'), /휴무\?/);
  assert.match(await s.page.getAttribute('#cal [data-d="8"]', 'class'), /pend/, '저장 전 표시');
  await s.page.click('#wishMode [data-mode="월차"]');
  await s.page.click('#cal [data-d="9"]');
  await s.page.getByText('12/9(수) 월차?를 골랐어요').waitFor();
  await s.page.click('#cal [data-d="10"]');
  await s.page.click('#cal [data-d="10"]'); // 한 번 더 누르면 빠져요
  assert.doesNotMatch(await s.page.textContent('#cal [data-d="10"]'), /월차/);
  assert.match(await s.page.textContent('#wishSaveText'), /휴무 1일 · 월차 1일/);
  // 기타: 종류(병가·경조사 등)와 이유를 정하고 날짜를 눌러요. 기타는 이유를 꼭
  await s.page.click('#wishMode [data-mode="기타"]');
  await s.page.locator('#wishKinds').waitFor();
  await s.page.fill('#wishWhy', '치과 수술');
  await s.page.click('#cal [data-d="15"]');
  await s.page.getByText('12/15(화) 병가?를 골랐어요(이유: 치과 수술)').waitFor();
  await s.page.click('#wishKinds [data-ekind="기타"]');
  assert.equal(await s.page.inputValue('#wishWhy'), '', '종류를 바꾸면 이유 칸이 비어요');
  await s.page.click('#cal [data-d="16"]');
  await s.page.getByText('기타는 이유를 먼저 적어주세요').waitFor();
  await s.page.fill('#wishWhy', '이사');
  await s.page.click('#cal [data-d="16"]');
  await s.page.getByText('12/16(수) 기타?를 골랐어요(이유: 이사)').waitFor();
  assert.match(await s.page.textContent('#wishSaveText'), /휴무 1일 · 월차 1일 · 병가 1일 · 기타 1일/);
  assert.match(await s.page.getAttribute('#cal [data-d="15"] .m', 'class'), /wishe/);
  assert.equal(g.gs.dayMark_('김민우', '2026-12-08'), '', '[저장] 전에는 휴무표에 안 들어가요');
  await s.page.locator('#schedCard').screenshot({ path: path.join(OUT, '15-직원-휴무고르기.png') });
  await s.page.click('#wishSaveGo');
  await s.page.getByText(/저장했어요: 12\/8\(화\) 휴무\?, 12\/9\(수\) 월차\?, 12\/15\(화\) 병가\?, 12\/16\(수\) 기타\?/).waitFor();
  assert.equal(await s.page.isVisible('#wishSave'), false);
  assert.match(await s.page.textContent('#schedSum'), /고른 휴무 1일.*고른 월차 1일.*고른 기타 2일/);
  g.gs.GRID_ = {};
  assert.equal(g.gs.dayMark_('김민우', '2026-12-08'), '휴무?');
  assert.equal(g.gs.dayMark_('김민우', '2026-12-09'), '월차?');
  assert.equal(g.gs.dayMark_('김민우', '2026-12-15'), '병가?');
  // 저장한 뒤 그 날을 누르면 내 이유가 보여요
  await s.page.click('#cal [data-d="15"]');
  await s.page.getByText('나: 병가? (사유: 치과 수술)').waitFor();
  // 같은 매장 박준호가 같은 날을 고르면 막혀요(하루 최대 1명)
  await pj.page.reload();
  await seen(pj, '#wishBar:not([hidden])');
  await pj.page.click('#wishGo');
  await pj.page.locator('#cal [data-d="8"]').waitFor();
  assert.match(await pj.page.textContent('#cal [data-d="8"]'), /1명/, '그날 쉬는 동료 수');
  await pj.page.click('#cal [data-d="8"]');
  await pj.page.getByText('12/8(화)은 이미 1명이 쉬어요(하루 최대 1명).').waitFor();
  // 사장님 화면 [휴무] 탭에서 확정
  await a.page.click('[data-tab=off]');
  await a.page.locator('#offStores .offrow').first().waitFor();
  assert.match(await a.page.textContent('#offStores'), /왕십리.*4건 확정.*김민우.*고름 8.*월차 고름 9.*기타 고름 15\(병가: 치과 수술\), 16\(기타: 이사\)/);
  await a.page.screenshot({ path: path.join(OUT, '17-사장님-휴무.png'), fullPage: true });
  assert.equal(await a.page.isVisible('#wishToday'), false, '고르는 기간에는 [오늘만 열기]가 안 보여요');
  await a.page.click('[data-confirm="왕십리"]');
  await a.page.getByText('왕십리 고른 날 4건을 확정했어요.').waitFor();
  g.gs.GRID_ = {};
  assert.equal(g.gs.dayMark_('김민우', '2026-12-15'), '병가');
  // 사장님 [근무표]: 칸을 눌러 사유와 같이 병가로 바꾸면, 밑줄과 함께 칸을 누를 때 사유가 보여요
  await a.page.click('[data-tab=grid]');
  const cell = a.page.locator('#gTable tr', { hasText: '김민우' }).locator('td[data-d="25"]');
  await cell.waitFor();
  await cell.click();
  await a.page.locator('#gPick:not([hidden])').waitFor();
  await a.page.fill('#gPickWhy', '독감');
  await a.page.click('#gPickBtns [data-mark="병가"]');
  await a.page.getByText(/병가로 바꿨어요/).waitFor();
  assert.equal(await cell.getAttribute('title'), '사유: 독감');
  assert.match(await cell.getAttribute('class'), /k-etc.*why|why/);
  await cell.click();
  await a.page.getByText(/지금: '병가' · 사유: 독감/).waitFor();
  assert.equal(await a.page.inputValue('#gPickWhy'), '독감');
  await a.page.click('#gPickClose');
  // 증빙 사진이 붙은 요청: 사장님 카드에 [증빙 보기] 링크
  g.gs.makeRequest({ name: '박준호', pin: '432198', kind: 'off', offType: '예비군', date: '2026-11-27', reason: '예비군 훈련', to: 'admin', device: PHONE['박준호'] });
  const pjReq = g.gs.readReqsNow_().find((q) => q.name === '박준호' && q.kind === '예비군');
  g.gs.reqProof('박준호', '432198', [pjReq.id], 'data:image/jpeg;base64,' + PNG1, PHONE['박준호']);
  await a.page.click('[data-tab=today]');
  await a.page.click('#refresh');
  const pjCard = a.page.locator('#reqs .rq', { hasText: '예비군 훈련' });
  await pjCard.waitFor();
  assert.match(await pjCard.locator('a', { hasText: '증빙 보기' }).getAttribute('href'), /^https:\/\/drive\.google\.com\/file\/d\//);
  await pjCard.screenshot({ path: path.join(OUT, '48-사장님-증빙카드.png') });
  g.gs.cancelRequest('박준호', '432198', pjReq.id);
  // 여러 날 휴가에 지원 가는 날이 섞였어요: 날마다 시간이 달라서 카드에는 시간을 빼요(첫날 시간이 모든 날 시간처럼 보이지 않게)
  g.gs.setMark_('2026-11-26', '박준호', () => '가산');
  g.gs.makeRequest({ name: '박준호', pin: '432198', kind: 'off', offType: '휴가', date: '2026-11-26', dateTo: '2026-11-27', reason: '가족 여행', to: 'admin', device: PHONE['박준호'] });
  await a.page.click('#refresh');
  const trip = a.page.locator('#reqs .rq', { hasText: '가족 여행' });
  await trip.waitFor();
  assert.match(await trip.textContent(), /11\/26\(목\) ~ 11\/27\(금\) 2일 휴가로 쉬고 싶어요/);
  for (const q of g.gs.readReqsNow_().filter((x) => x.reason === '가족 여행')) g.gs.cancelRequest('박준호', '432198', q.id);
  g.gs.setMark_('2026-11-26', '박준호', () => '');
  await a.page.click('[data-tab=off]');
  // 휴무표 만들기: 원하는 달을 바로
  await a.page.fill('#mkYm', '2027-01');
  await a.page.click('#mkMonth');
  await a.page.getByText("'27.01' 탭을 만들었어요").waitFor();
  assert.ok(g.sheet('27.01'));
  await a.page.screenshot({ path: path.join(OUT, '20-사장님-휴무표만들기.png'), fullPage: true });
  g.gs.GRID_ = {};
  assert.equal(g.gs.dayMark_('김민우', '2026-12-08'), '휴무');
  assert.equal(g.gs.dayMark_('김민우', '2026-12-09'), '월차', '고른 월차도 확정돼요');

  // ── 입사 등록: 점장이 보낸 링크(?join=왕십리&code=…)로 신입이 새 폰에서 직접 입력 → 사장님 [오늘]에서 승인 → 신입 폰에서 바로 출근 ──
  g.gs.adminSetJoinCode('582941', '4821');
  const jn = await open(browser, 'Index.html?join=' + encodeURIComponent('왕십리') + '&code=4821', g, { device: 'f6f6f6f6f6f6f6f6' });
  await seen(jn, '#joinCard:not([hidden])'); // 링크로 오면 양식이 바로 열려요
  assert.equal(await jn.page.inputValue('#jStore'), '왕십리', '링크의 지점이 골라져 있어요');
  assert.equal(await jn.page.inputValue('#jCode'), '4821', '링크의 입사 코드가 채워져 있어요');
  // 빈 채로 보내면 틀린 칸을 한꺼번에 알려줘요
  await jn.page.click('#jSend');
  await jn.page.getByText(/고칠 칸이 \d+개 있어요/).waitFor();
  assert.ok(await jn.page.locator('#joinForm .ferr').count() >= 6);
  assert.match(await jn.page.textContent('#joinForm'), /앞자리는 생년월일 6자리예요/);
  await jn.page.fill('#jName', '한신입');
  await jn.page.fill('#jRrn1', '950101');
  await jn.page.fill('#jRrn2', '1928374');
  await jn.page.click('#jRrnShow');
  assert.equal(await jn.page.getAttribute('#jRrn2', 'type'), 'text', '[보기]를 누르면 뒤 7자리가 잠깐 보여요');
  await jn.page.fill('#jPhone', '010-1234-5678');
  // 휴대폰이 두 개인 사람: 번호 추가(2개까지), 지우기
  await jn.page.click('#jPhoneAdd');
  await jn.page.click('#jPhoneAdd');
  assert.equal(await jn.page.isVisible('#jPhoneAdd'), false, '2개까지만');
  await jn.page.locator('#jPhones .xdel').nth(1).click();
  assert.equal(await jn.page.locator('#jPhones .xph').count(), 1);
  await jn.page.fill('#jPhones .xnum', '010-1111-2222');
  await jn.page.fill('#jPhones .xmemo', '업무용');
  await jn.page.fill('#jAddr', '서울 성동구 왕십리로 1');
  // 쓰던 내용 임시 저장: 새로고침해도(전화가 와서 앱이 닫혀도) 남아 있어요. 주민번호·비밀번호는 저장하지 않아요
  await jn.page.reload();
  await seen(jn, '#jDraft:not([hidden])');
  assert.equal(await jn.page.inputValue('#jAddr'), '서울 성동구 왕십리로 1');
  assert.equal(await jn.page.inputValue('#jRrn1'), '');
  assert.ok(!JSON.stringify(await jn.page.evaluate(() => Object.assign({}, localStorage))).includes('950101'), '주민번호는 폰에 저장하지 않아요');
  await jn.page.fill('#jRrn1', '950101');
  await jn.page.fill('#jRrn2', '1928374');
  await jn.page.fill('#jBank', '국민');
  await jn.page.fill('#jAccount', '123456-78-901234');
  await jn.page.fill('#jPin', '4826');
  await jn.page.fill('#jPin2', '4826');
  await jn.page.fill('#jEmergency', '010-9999-8888 어머니');
  await jn.page.click('#jSend');
  await jn.page.getByText('동의에 체크해야 보낼 수 있어요.').waitFor();
  assert.equal(await jn.page.locator('#joinForm .ferr').count(), 1, '남은 건 동의 하나');
  await jn.page.check('#jAgree');
  await jn.page.screenshot({ path: path.join(OUT, '24-입사등록.png'), fullPage: true });
  await jn.page.click('#jSend'); // 보내기 전 요약 확인 창은 [확인]
  await seen(jn, '#waitCard:not([hidden])');
  assert.equal(await jn.page.evaluate(() => localStorage.getItem('att:pin:한신입')), '4826', '폰은 정한 비밀번호를 그대로 기억해요(PC만 안 해요)');
  assert.equal(await jn.page.inputValue('#jRrn2'), '', '보낸 뒤 주민번호를 화면에서 지워요');
  assert.match(g.gs.hrFind_('한신입', '승인 대기').rrn, /^950101-1\*{6}$/);
  assert.equal(g.gs.hrFind_('한신입', '승인 대기').phone2, '010-1111-2222 업무용');
  await jn.page.reload();
  await seen(jn, '#waitCard:not([hidden])'); // 새로고침해도 기다리는 화면
  await a.page.click('[data-tab=today]');
  await a.page.click('#refresh');
  await seen(a, '#joinCard:not([hidden])');
  assert.match(await a.page.textContent('#joins'), /한신입 95년생/);
  // 자세히 보고 고치기: 쉬는 요일을 고르고 승인
  await a.page.click('#joins details summary');
  assert.match(await a.page.textContent('#joins .kvs'), /국민 끝자리 1234/);
  await a.page.check('#joins [data-joff="일"]');
  assert.equal(await a.page.isChecked('#joins [data-jfirst]'), false, '등록 시각을 출근으로 적기는 사장님이 골라야 해요');
  await a.page.locator('#joins').screenshot({ path: path.join(OUT, '32-사장님-입사승인-자세히.png') });
  await a.page.click('#refresh'); // 새로고침해도 고르던 칸이 그대로
  await a.page.waitForTimeout(400);
  assert.equal(await a.page.isChecked('#joins [data-joff="일"]'), true);
  await a.page.click('[data-join-ok="한신입"]');
  await a.page.getByText('한신입 님을 승인했어요').waitFor();
  assert.equal(g.gs.findStaff_('한신입').week[0], '휴무', '일요일 휴무로 정해졌어요');
  // 신입 폰: 기다리는 화면을 켜 두면 저절로 넘어가요(다른 앱에 갔다 오면 바로 확인)
  await jn.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await seen(jn, '#me:not([hidden])');
  await jn.page.getByText('승인됐어요!').waitFor();
  assert.equal(await jn.page.inputValue('#pin'), '4826', '정한 비밀번호를 기억해요');
  assert.equal(await jn.page.evaluate(() => localStorage.getItem('att:draft')), null, '승인되면 쓰던 내용은 지워요');
  // 입사 등록 때 출퇴근 확인(위치) 동의는 따로라서, 안 했으면 첫 출근 때 물어봐요
  assert.equal(await jn.page.isVisible('#agreeBox'), true, '위치 동의를 안 했으면 첫 출근 때 동의 칸이 보여요');
  await jn.page.click('#btnIn');
  await jn.page.getByText('아래 동의 칸에 체크해주세요').waitFor();
  await jn.page.check('#agree');
  await jn.page.click('#btnIn');
  await jn.page.getByText('출근 완료').waitFor();
  // 사장님 [설정]: 신입 안내 글에 주소·지점·입사 코드가 들어가요
  await a.page.click('[data-tab=set]');
  await a.page.selectOption('#jlStore', '가산');
  const guide = await a.page.inputValue('#jlText');
  assert.match(guide, /join=%EA%B0%80%EC%82%B0&code=4821/);
  assert.match(guide, /입사 코드: 4821/);
  await a.page.locator('#joinLinkCard').screenshot({ path: path.join(OUT, '33-사장님-신입안내글.png') });
  // 반려하면 신입 폰에 이유가 보여요
  const jr = await open(browser, 'Index.html?join=' + encodeURIComponent('가산') + '&code=4821', g, { device: 'a7a7a7a7a7a7a7a7' });
  await seen(jr, '#joinCard:not([hidden])');
  await jr.page.fill('#jName', '두신입');
  await jr.page.fill('#jRrn1', '960202');
  await jr.page.fill('#jRrn2', '2345678');
  await jr.page.fill('#jPhone', '010-7777-6666');
  await jr.page.fill('#jAddr', '서울 금천구 가산로 2');
  // 기존 직원(명단에 없어요) + 계좌가 없어요(현금, 언제까지)
  await jr.page.check('input[name=jkind][value=old]');
  assert.match(await jr.page.textContent('#jStartNote'), /처음 입사한 날/);
  await jr.page.check('#jCash');
  assert.equal(await jr.page.isDisabled('#jAccount'), true);
  assert.equal(await jr.page.isVisible('#wjCashUntil'), true, '언제까지 칸');
  await jr.page.click('#jSend');
  await jr.page.getByText('언제까지 현금으로 받는지(계좌를 만들어 알려줄 날) 골라주세요.').waitFor();
  // 입사일에 저절로 채운 오늘이 그대로면 처음 입사한 날을 물어봐요(몇 년 일한 사람이 오늘 입사한 걸로 등록되지 않게). 신규 입사는 오늘이어도 그대로 보내요(한신입)
  assert.match(await jr.page.locator('#wjStart .ferr').allTextContents().then((x) => x.join()), /처음 입사한 날을 골라주세요\. 오늘 처음 출근하면 위에서 \[신규 입사\]를 고르세요/);
  assert.deepEqual(await jr.page.evaluate(() => { const d = JSON.parse(localStorage.getItem('att:draft')); return [d.kind, d.jStart]; }), ['old', ''], '쓰던 내용에도 저절로 채운 오늘은 안 남겨요(내일 이어 써도 다시 물어봐요)');
  await jr.page.fill('#jCashUntil', '2026-12-31');
  await jr.page.fill('#jPin', '5937');
  await jr.page.fill('#jPin2', '5937');
  await jr.page.fill('#jEmergency', '010-9999-8888 아버지');
  await jr.page.check('#jAgree');
  await jr.page.click('#jSend');
  assert.deepEqual([await jr.page.locator('#joinForm .ferr').count(), await jr.page.locator('#wjStart .ferr').count()], [1, 1], '남은 건 입사일 하나');
  await jr.page.fill('#jStart', '2023-03-02');
  await jr.page.click('#jSend');
  await seen(jr, '#waitCard:not([hidden])');
  g.gs.MEMO_ = {};
  assert.equal(g.gs.hrFind_('두신입', '승인 대기').start, '2023-03-02');
  assert.equal(g.gs.hrFind_('두신입', '승인 대기').bank, '현금');
  assert.equal(g.gs.hrFind_('두신입', '승인 대기').cashUntil, '2026-12-31');
  // 사장님 [오늘] 입사 카드: 기존 직원·현금 표시
  await a.page.click('[data-tab=today]');
  await a.page.click('#refresh');
  const jcard = a.page.locator('#joins [data-jcard="두신입"]');
  await jcard.waitFor();
  assert.match(await jcard.textContent(), /기존 직원[\s\S]*현금 12\/31까지/);
  await jcard.screenshot({ path: path.join(OUT, '50-사장님-입사카드-현금.png') });
  g.gs.adminJoin('582941', '두신입', false, { reason: '이름을 주민등록증과 같게 적어주세요' });
  await jr.page.click('#waitCheck');
  await jr.page.getByText('입사 등록이 반려됐어요. 이유: 이름을 주민등록증과 같게 적어주세요').waitFor();
  assert.equal(await jr.page.inputValue('#jAddr'), '서울 금천구 가산로 2', '쓰던 내용으로 다시 보낼 수 있어요');
  await a.page.click('[data-tab=today]');

  // ── 이미 일하는 직원: 인사 정보 칸이 빠지면 출근 버튼 대신 안내 → 채우면 다시 출근 버튼 ──
  g.gs.MEMO_ = {};
  g.gs.hrWrite_(g.gs.hrFind_('김민우').row, { addr: '', emergency: '' });
  g.gs.MEMO_ = {};
  await s.page.reload();
  await seen(s, '#hrGate:not([hidden])');
  assert.match(await s.page.textContent('#hrGate'), /출근 전에 인사 정보를 다 넣어주세요[\s\S]*아직: 주소, 비상연락처[\s\S]*\[출근\]을 먼저 눌러 두세요/);
  assert.equal(await s.page.isVisible('#btnIn'), true, '비밀번호가 있는 직원은 [출근]을 눌러 둘 수 있어요(막히지만 처음 누른 시각을 기억해요)');
  assert.equal(await s.page.isVisible('#btnOut'), true, '퇴근 버튼은 그대로(그날 출근 기록을 닫을 때만 찍혀요)');
  await s.page.click('#hrGateGo');
  await seen(s, '#joinCard:not([hidden])');
  assert.equal(await s.page.isVisible('#wjName'), false, '이름·지점·비밀번호 칸은 숨겨요');
  await s.page.waitForFunction(() => document.getElementById('jPhone').value !== ''); // 있던 칸은 불러와요
  assert.equal(await s.page.getAttribute('#jStart', 'readonly'), '', '사장님이 정한 입사일은 못 고쳐요');
  await s.page.fill('#jRrn1', '900202');
  await s.page.fill('#jRrn2', '1357924');
  await s.page.fill('#jPhone', '01022223333');
  await s.page.fill('#jAddr', '서울 성동구');
  await s.page.fill('#jBank', '신한');
  await s.page.fill('#jAccount', '110-123-456789');
  await s.page.fill('#jEmergency', '010-8888-7777 형');
  await s.page.check('#jAgree');
  await s.page.click('#jSend');
  await seen(s, 'text=인사 정보를 저장했어요');
  await seen(s, '#me:not([hidden])');
  await s.page.waitForFunction(() => document.getElementById('hrGate').hidden && !document.getElementById('btnIn').hidden);

  // ── 사장님 [직원] 탭: 인사 카드 → 주민번호 전체 보기, 비고 저장, 연락처 저장, 지점 이동 ──
  await a.page.click('[data-tab=hr]');
  await seen(a, '#hrList .hrp');
  assert.match(await a.page.textContent('#hrList'), /한신입\s*95년생/);
  await a.page.screenshot({ path: path.join(OUT, '25-사장님-직원목록.png'), fullPage: true });
  await a.page.click('[data-hr="김민우"]');
  await seen(a, '#hrCard:not([hidden])');
  assert.equal(await a.page.inputValue('#hRrn'), '900202-1******');
  await a.page.fill('#hPhone2', '010-5555-6666 개인');
  await a.page.click('#hRrnShow');
  await a.page.waitForFunction(() => document.getElementById('hRrn').value === '900202-1357924');
  await a.page.fill('#hMemo', '보건증 2027-01 만료');
  await a.page.fill('#hProb', '2026-12-31'); // 수습 끝
  await a.page.click('#hSave');
  await a.page.getByText('저장했어요.').waitFor();
  assert.equal(g.gs.hrFind_('김민우').memo, '보건증 2027-01 만료');
  assert.equal(g.gs.hrFind_('김민우').probEnd, '2026-12-31');
  assert.match(await a.page.textContent('#hrMeta'), /수습 끝 2026-12-31/);
  assert.equal(await a.page.inputValue('#hProb'), '2026-12-31');
  assert.equal(g.gs.hrFind_('김민우').phone2, '010-5555-6666 개인');
  await a.page.click('#hContact');
  await seen(a, '#hContactOut a.btn');
  assert.match(await a.page.getAttribute('#hContactOut a', 'href'), /\?vcf=[0-9a-f-]{36}$/, '아이폰은 바로 여는 주소');
  assert.match(await a.page.textContent('#hContactOut'), /김민우 900202/);
  await a.page.screenshot({ path: path.join(OUT, '26-사장님-인사카드.png'), fullPage: true });
  await a.page.selectOption('#hMoveStore', '가산');
  await a.page.click('#hMove');
  await seen(a, 'text=가산(으)로 옮겼어요');
  assert.equal(g.gs.findStaff_('김민우').store, '가산');
  assert.match(await a.page.textContent('#hrMeta'), /왕십리→가산/);
  // 퇴사 예정(마지막 근무일이 앞날) → 취소 → 지난 날짜로 바로 퇴사 → 이번 달 퇴사자는 목록에 그대로 → 퇴사 취소
  const today = await a.page.inputValue('#hRetireDate');
  const later = today.slice(0, 8) + '28';
  await a.page.fill('#hRetireDate', later);
  await a.page.selectOption('#hRetireWhy', '자진 퇴사'); // 퇴사 사유는 꼭 골라요
  await a.page.click('#hRetire');
  await seen(a, '#hLeaving:not([hidden])');
  assert.match(await a.page.textContent('#hMsg'), /까지 근무하고 다음 날 자동으로 퇴사 처리돼요/);
  assert.match(await a.page.textContent('#hrMeta'), new RegExp('퇴사 예정: ' + later + '까지 근무'));
  assert.equal(g.gs.findStaff_('김민우').active, true);
  await a.page.screenshot({ path: path.join(OUT, '30-사장님-퇴사예정.png'), fullPage: true });
  await a.page.click('#hLeaveCancel');
  await a.page.getByText('퇴사 예정을 취소했어요.').waitFor();
  await a.page.fill('#hRetireDate', today.slice(0, 8) + '10');
  await a.page.selectOption('#hRetireWhy', '자진 퇴사');
  await a.page.click('#hRetire');
  await a.page.getByText(/퇴사 처리했어요\(마지막 근무일 11\/10/).waitFor();
  assert.equal(g.gs.findStaff_('김민우').active, false);
  assert.equal(await a.page.isVisible('#hGone'), true);
  await a.page.click('#hrBack');
  await a.page.locator('#hrList .grp', { hasText: '이번 달 퇴사' }).waitFor();
  assert.match(await a.page.textContent('#hrList'), /이번 달 퇴사[\s\S]*김민우/, '이번 달 퇴사자는 목록에 그대로 보여요');
  await a.page.screenshot({ path: path.join(OUT, '31-사장님-이번달퇴사.png'), fullPage: true });
  await a.page.click('[data-hr="김민우"]');
  await seen(a, '#hGone:not([hidden])');
  await a.page.click('#hUnretire');
  await a.page.getByText('퇴사를 취소했어요. 다시 앱 명단에 나와요.').waitFor();
  assert.equal(g.gs.findStaff_('김민우').active, true);
  // 입사 서류 체크 → 저장, 지점 이동 예약 → 취소, 휴직 넣기 → 취소
  await a.page.check('#hDocs input[value="근로계약서"]');
  await a.page.click('#hSave');
  await a.page.getByText('저장했어요.').waitFor();
  assert.equal(g.gs.hrFind_('김민우').docs, '근로계약서');
  assert.equal(await a.page.isChecked('#hDocs input[value="근로계약서"]'), true);
  await a.page.selectOption('#hMoveStore', '왕십리');
  await a.page.fill('#hMoveDate', later);
  await a.page.click('#hMove');
  await seen(a, '#hMoveDue:not([hidden])');
  assert.match(await a.page.textContent('#hrMeta'), new RegExp('이동 예정: ' + later + '부터 왕십리'));
  assert.equal(g.gs.findStaff_('김민우').store, '가산', '예약만 하고 아직 안 옮겼어요');
  await a.page.fill('#hAwayFrom', today.slice(0, 8) + '22');
  await a.page.fill('#hAwayTo', today.slice(0, 8) + '25');
  await a.page.fill('#hAwayWhy', '병가');
  await a.page.click('#hAway');
  await seen(a, '#hAwayNow:not([hidden])');
  assert.match(await a.page.textContent('#hrMeta'), /휴직 예정: 2026-11-22 ~ 2026-11-25 \(병가\)/);
  assert.equal(g.gs.dayMark_('김민우', '2026-11-23'), '휴직');
  await a.page.screenshot({ path: path.join(OUT, '39-사장님-이동예약-휴직.png'), fullPage: true });
  await a.page.click('#hAwayEnd');
  await a.page.getByText('휴직을 취소했어요.').waitFor();
  await a.page.click('#hMoveCancel');
  await a.page.getByText(/지점 이동 예약\(.*왕십리\)을 취소했어요/).waitFor();
  assert.equal(await a.page.isVisible('#hMoveDue'), false);
  // 늦게 온 답(걸음마다 새 세상에서 따로)
  for (const name of Object.keys(LATE_HR)) {
    const x = await LATE_HR[name](browser).catch((e) => { e.message = '[' + name + '] ' + e.message; throw e; });
    assert.deepEqual(x.errors, [], name);
    await x.page.close();
  }
  await ase.page.click('[data-tab=hr]');
  await seen(ase, '#hrList .hrp');
  const hrOver = await ase.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(hrOver <= 0, '작은 폰 [직원] 탭 가로 스크롤 ' + hrOver + 'px');

  // ── 앱 시작일: 시작 전으로 되돌리면 맨 위에 안내가 뜨고, 오늘부터로 하면 사라져요 ──
  await a.page.click('[data-tab=set]');
  assert.match(await a.page.textContent('#startState'), /2026-11-01부터 시작했어요/);
  await a.page.click('#startClear');
  await a.page.getByText('시작 전으로 되돌렸어요').waitFor();
  assert.equal(await a.page.isVisible('#notStarted'), true);
  assert.match(await a.page.textContent('#notStarted'), /아직 앱 시작 전이에요/);
  assert.equal(g.gs.settings_().startDate, '');
  await a.page.screenshot({ path: path.join(OUT, '27-사장님-앱시작일.png'), fullPage: true });
  // ── 예전 휴무표 가져오기(시작 전): 주소 붙여넣기 → 미리 보기 → 가져오기 → 퇴사자 1년 보기 ──
  const OLD_ID = 'OLDFILE_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  g.addBook(OLD_ID, { 휴무표: [].concat(
    oldBlock(2026, 9, [
      { store: '왕십리', name: '김민우', days: { 2: '휴무', 7: '11:8', 15: '8월차', 24: '추석' } },
      { store: '왕십리', name: '옛직원', days: { 3: '휴무', 20: '가산', 28: '퇴사' } },
      { store: '아라', name: '이지은', days: { 9: '휴무' } },
    ]),
    oldBlock(2026, 10, [
      { store: '왕십리', name: '김민우', days: { 6: '휴무', 14: '9월차' } },
      { store: '가산', name: '이지은', days: { 8: '휴뮤', 21: '무급' } },
    ]),
    oldBlock(2026, 11, [{ store: '왕십리', name: '김민우', days: { 28: '휴무' } }]),
  ) }, '예전 굳폰 파일');
  await a.page.fill('#impSrc', 'https://docs.google.com/spreadsheets/d/' + OLD_ID + '/edit#gid=0');
  await a.page.click('#impPreview');
  await a.page.getByText('미리 보기예요').waitFor();
  const impText = await a.page.textContent('#impView');
  assert.match(impText, /예전 굳폰 파일/);
  assert.match(impText, /새 탭/);
  assert.match(impText, /올해 거쳐 간 사람 3명/);
  assert.match(impText, /아라→검단/);
  assert.ok(!g.sheet('26.10'), '미리 보기는 탭을 안 만들어요');
  await a.page.locator('#importCard').screenshot({ path: path.join(OUT, '28-사장님-예전휴무표-미리보기.png') });
  await a.page.click('#impRun');
  await a.page.getByText('다 가져왔어요').waitFor();
  assert.ok(g.sheet('26.09') && g.sheet('26.10'));
  assert.match(await a.page.textContent('#impView'), /가져오기 끝!/);
  assert.match(await a.page.textContent('#impLast'), /마지막으로 가져온 때/);
  await a.page.locator('#importCard').screenshot({ path: path.join(OUT, '29-사장님-예전휴무표-끝.png') });
  // 퇴사자(예전 휴무표에만 있는 사람)도 1년 보기에서 골라 볼 수 있어요
  await a.page.click('[data-tab=month]');
  await a.page.selectOption('#yrName', '옛직원');
  await a.page.click('#yrGo');
  await a.page.getByText(/옛직원 \(왕십리, 퇴사\) 2026년 · 지원 1번\(가산 1\)/).waitFor();
  await a.page.click('[data-tab=set]');

  await a.page.click('#startToday');
  await a.page.getByText(/시작일을 2026-11-\d\d로 정했어요/).waitFor();
  assert.equal(await a.page.isVisible('#notStarted'), false);

  // 월 마감: (가져오기로 생긴) 지난달 10월로 가서 마감 → 마감 취소. '결근?'이 남아 있으면 한 번 더 물어보는데, 화면 확인은 모두 '확인'을 눌러요
  await a.page.click('[data-tab=month]');
  await a.page.click('#prev');
  await seen(a, '#closeBtn:not([hidden])');
  assert.match(await a.page.textContent('#closeBtn'), /10월 마감하기/);
  await a.page.click('#closeBtn');
  await a.page.getByText(/10월을 마감했어요/).waitFor();
  assert.equal(g.gs.isClosed_('2026-10'), true);
  assert.equal(await a.page.isVisible('#closeBadge'), true);
  assert.equal(await a.page.isVisible('#issueActs'), false, '마감한 달은 결근? 정리 단추가 안 보여요');
  assert.ok(g.sheet('월 마감 2026'), '장부 탭이 생겨요');
  await a.page.locator('#issueCard').screenshot({ path: path.join(OUT, '40-사장님-월마감.png') });
  await a.page.click('#openBtn');
  await a.page.getByText(/10월 마감을 취소했어요/).waitFor();
  assert.equal(g.gs.isClosed_('2026-10'), false);
  await a.page.click('#next');

  // 휴무 바꾸기 요청 카드(사장님 화면) → 거절
  g.gs.makeRequest({ name: '김민우', pin: '0123', kind: 'move', dateFrom: '2026-11-28', date: '2026-11-24', reason: '가족 모임', to: 'admin' });
  await a.page.click('[data-tab=today]');
  await a.page.click('#refresh');
  await a.page.locator('#reqCard:not([hidden])').waitFor();
  assert.match(await a.page.textContent('#reqs'), /휴무 바꾸기[\s\S]*김민우[\s\S]*11\/24\(화\) [\d:-]+ 근무를 쉬고, 대신 11\/28 쉬는 날에 출근하고 싶어요/);
  await a.page.locator('[data-rq-no]').first().click();
  await a.page.waitForFunction(() => document.getElementById('reqCard').hidden);
  // 밤 마감이 지난 쉬는 날(11/14 토)의 출근 정정: 대체휴무는 저절로 안 쌓인다고 카드에 빨간 글로 알려요 → 거절
  g.gs.makeRequest({ name: '김민우', pin: '0123', kind: 'fix', date: '2026-11-14', type: 'in', time: '10:00', reason: '찍기를 잊음', to: 'admin' });
  await a.page.click('#refresh');
  await a.page.locator('#reqCard:not([hidden])').waitFor();
  assert.equal(await a.page.locator('#reqs .red').first().textContent(), '※ 쉬는 날 출근이에요. 승인해도 대체휴무는 저절로 안 쌓여요. 줄 거면 [대체휴무] 탭에 적립 줄을 적어 주세요');
  await a.page.locator('#reqCard').screenshot({ path: path.join(OUT, '41b-사장님-쉬는날-정정.png') });
  await a.page.locator('[data-rq-no]').first().click();
  await a.page.waitForFunction(() => document.getElementById('reqCard').hidden);

  // 공지: 사장님이 올리면 직원 화면 맨 위에 보이고, [확인했어요]를 누르면 누가 읽었는지 남아요
  await a.page.fill('#nText', '토요일은 재고 조사라\n30분 일찍 출근해 주세요.');
  await a.page.click('#nSend');
  await a.page.getByText(/공지를 올렸어요\(전체\)/).waitFor();
  assert.match(await a.page.textContent('#nList'), /읽음 0\/\d+/);
  await s.page.reload();
  await seen(s, '#noticeBar:not([hidden])');
  assert.match(await s.page.textContent('#noticeBar'), /토요일은 재고 조사라/);
  await s.page.screenshot({ path: path.join(OUT, '42-직원-공지.png') });
  await s.page.click('[data-nread]');
  await s.page.locator('#noticeBar details').waitFor();
  assert.match(g.sheet('공지').rowDisplay(2)[5], /^김민우 \d\d\/\d\d \d\d:\d\d$/);
  await a.page.click('#refresh');
  await a.page.locator('#nList', { hasText: '읽음 1/' }).waitFor();
  await a.page.locator('#noticeCard').screenshot({ path: path.join(OUT, '43-사장님-공지.png') });

  // 일찍 보냄(조퇴 아님): 근무 중인 직원 줄의 버튼 → 오늘 예정 퇴근이 지금 시각이 돼요(점장 화면에는 없어요)
  const tl = JSON.parse(JSON.stringify(g.gs.adminToday('582941'))).list;
  let wk = tl.find((p) => p.status === '근무중');
  if (!wk) { wk = tl.find((p) => !p.tIn && p.sIn && p.status !== '휴무'); g.gs.proxyPunch('582941', wk.name, 'in', '화면 확인'); }
  const nowT = g.gs.nowKst_().time;
  await a.page.click('[data-tab=today]');
  await a.page.click('#refresh');
  await a.page.locator(`[data-early="${wk.name}"]`).waitFor();
  await a.page.click(`[data-early="${wk.name}"]`);
  await a.page.locator('#people', { hasText: '~' + nowT }).waitFor();
  assert.equal(await m.page.locator('[data-early]').count(), 0, '점장 화면에는 일찍 보냄 단추가 없어요');

  // ── 빠르게 열기 ──
  // 사장님 화면: '이 폰에서 기억하기'를 켠 폰은 다시 열 때 마지막 [오늘]을 먼저 보여 주고(누르는 건 잠깐 막아요), 최신 내용이 오면 바꿔요
  const fa = await open(browser, 'Admin.html', g);
  await fa.page.check('#aremember');
  await fa.page.fill('#apin', '582941');
  await fa.page.click('#loginForm button');
  await fa.page.locator('#people .person').first().waitFor();
  assert.match(await fa.page.textContent('#perfLine'), /불러오는 데 \d+\.\d초 \(서버 \d+\.\d초\)/, '걸린 시간이 보여요');
  assert.ok(await fa.page.evaluate(() => !!localStorage.getItem('att:admToday')), '[오늘]을 기억해 둬요');
  await fa.page.evaluate(() => localStorage.setItem('__slow:adminToday', '2500'));
  await fa.page.reload();
  await fa.page.locator('#staleBar:not([hidden])').waitFor({ timeout: 2000 });
  assert.ok((await fa.page.locator('#people .person').count()) > 0, '서버가 답하기 전에 마지막 내용이 보여요');
  assert.equal(await fa.page.evaluate(() => document.body.classList.contains('stale')), true, '그동안 누르는 건 막아요');
  await fa.page.locator('#staleBar').waitFor({ state: 'hidden', timeout: 8000 });
  assert.equal(await fa.page.evaluate(() => document.body.classList.contains('stale')), false, '최신 내용이 오면 풀려요');
  await fa.page.evaluate(() => localStorage.removeItem('__slow:adminToday'));
  // 직원 화면: 지난번에 받은 이름 목록으로 바로 내 화면을 열고, 내 오늘 기록과 이름 목록을 동시에 받아요
  const fs2 = await open(browser, 'Index.html', g, { device: PHONE['김민우'] });
  await fs2.page.getByRole('button', { name: '김민우' }).click();
  await fs2.page.locator('#me:not([hidden])').waitFor();
  await fs2.page.evaluate(() => localStorage.setItem('__slow:getStaffList', '3000'));
  await fs2.page.reload();
  await fs2.page.locator('#me:not([hidden])').waitFor({ timeout: 2500 });
  assert.match(await fs2.page.textContent('#who'), /김민우/, '이름 목록을 다시 받기 전에 내 화면이 열려요');
  await fs2.page.evaluate(() => localStorage.removeItem('__slow:getStaffList'));
  // 마지막 재검토: 폰에 남은 옛 이름 목록이 '비밀번호 없음'이어도(비밀번호를 정한 다음 날) 폰에 기억된 번호로 한 번에 다 불러와요.
  // 내 오늘 기록이 이름 목록보다 먼저 와도 '비밀번호 없이 연' 화면(출근 시각 가림 · 요청 · 안내 없음)으로 남지 않아요
  const minPin = g.gs.staff_().find((x) => x.name === '김민우').pin;
  await fs2.page.waitForFunction(() => S.info !== early, null, { timeout: 8000 }); // 앞 걸음의 늦은 이름 목록이 왔어요
  await fs2.page.evaluate((pin) => {
    const info = JSON.parse(localStorage.getItem('att:info'));
    info.staff.forEach((p) => { if (p.name === '김민우') p.pin = false; });
    localStorage.setItem('att:info', JSON.stringify(info)); // 비밀번호를 정하기 전에 받아 둔 목록
    localStorage.setItem('att:pin:김민우', pin);
    localStorage.setItem('__slow:getStaffList', '3000');
  }, minPin);
  await fs2.page.reload();
  await fs2.page.waitForFunction(() => S.me && S.me.pin && S.today, null, { timeout: 2500 }); // 내 오늘 기록이 먼저 왔어요
  assert.equal(await fs2.page.evaluate(() => S.homePartial), false, '기억된 번호로 다 불러와요');
  await fs2.page.evaluate(() => localStorage.removeItem('__slow:getStaffList'));
  await fs2.page.waitForFunction(() => S.info !== early, null, { timeout: 8000 }); // 새 이름 목록이 왔어요
  assert.deepEqual(await fs2.page.evaluate(() => [S.homePartial, S.pinOk, document.getElementById('pinLabel').textContent,
    JSON.parse(localStorage.getItem('att:info')).staff.some((p) => p.name === '김민우' && p.pin)]), [false, true, '비밀번호', true], '이름 목록이 늦게 와도 그대로예요');
  // 빠르게 열 때 화면은 내 오늘 기록(getHome, 번호 붙임)을 보낸 바로 뒤에 가벼운 getToday(번호 없음)도 보내요. 가려진 그 답이 먼저 와도
  // 뒤에 온 온전한 답을 써요(출근 시각이 5분 동안 안 보이고 [출근]이 살아 있지 않게). 폰 시계를 고정해 두면 안 보여서 두 답 사이에 시계를 1초 옮겨요
  await fs2.page.evaluate(() => { localStorage.setItem('__slow:getHome', '5000'); localStorage.setItem('__slow:getToday', '1200'); }); // 두 답 사이를 넉넉히(그 사이에 시계를 옮기고 확인해요)
  await fs2.page.reload();
  const maskAt = g.gs.Date.now() + 1000;
  await fs2.page.context().clock.setFixedTime(new Date(maskAt));
  await fs2.page.waitForFunction(() => S.today && S.today.masked === true, null, { timeout: 5000 }); // 가려진 답이 먼저 왔어요
  assert.deepEqual(await fs2.page.evaluate(() => [S.loadedAt, !!S.pinOk]), [maskAt, false], '가려진 답을 받은 때가 getHome 을 보낸 때보다 뒤이고, 온전한 답은 아직이에요');
  await fs2.page.context().clock.setFixedTime(new Date(maskAt + 1000)); // 온전한 답을 그리면 받은 때가 이 시각으로 바뀌어요
  await fs2.page.waitForFunction(() => S.pinOk === true, null, { timeout: 9000 }); // 온전한 답이 왔어요
  assert.deepEqual(await fs2.page.evaluate(() => [S.today.masked === true, S.homePartial, S.loadedAt]), [false, false, maskAt + 1000], '가려진 답이 먼저 와도 온전한 답을 써요(넣어만 두지 않고 그려요)');
  await fs2.page.evaluate(() => { localStorage.removeItem('__slow:getHome'); localStorage.removeItem('__slow:getToday'); });
  await fs2.page.context().clock.setFixedTime(new Date(g.gs.Date.now()));
  // 이번 재검토: 옛 이름 목록으로 내 화면을 빠르게 연 뒤 [다른 사람]을 눌렀으면, 늦게 온 새 목록이(내 매장이 바뀌었다고) 앞사람 화면을 다시 열지 않아요
  await fs2.page.waitForFunction(() => S.info !== early, null, { timeout: 8000 });
  await fs2.page.evaluate(() => {
    const info = JSON.parse(localStorage.getItem('att:info'));
    info.staff.forEach((p) => { if (p.name === '김민우') p.store = '옛 매장'; });
    localStorage.setItem('att:info', JSON.stringify(info));
    localStorage.setItem('__slow:getStaffList', '5000');
  });
  await fs2.page.reload();
  await fs2.page.locator('#me:not([hidden])').waitFor({ timeout: 2500 });
  assert.match(await fs2.page.textContent('#who'), /김민우.*옛 매장/);
  await fs2.page.click('#change');
  assert.deepEqual(await fs2.page.evaluate(() => [S.info === early, document.getElementById('pick').hidden]), [true, false], '새 목록이 오기 전에 [다른 사람]을 눌렀어요');
  await fs2.page.evaluate(() => localStorage.removeItem('__slow:getStaffList'));
  await fs2.page.waitForFunction(() => S.info !== early, null, { timeout: 8000 }); // 새 이름 목록이 늦게 왔어요
  assert.deepEqual(await fs2.page.evaluate(() => [document.getElementById('me').hidden, document.getElementById('pick').hidden, localStorage.getItem('att:name'), localStorage.getItem('att:pin:김민우')]),
    [true, false, null, null], '이름 목록 그대로예요(앞사람 화면을 다시 열어 이름을 이 폰에 다시 적어 두지 않아요)');

  // ── 직원 코드: 정하면 링크만으로는 이름 목록이 안 보여요(등록된 폰은 바로) ──
  await fa.page.click('[data-tab=today]');
  await fa.page.click('#refresh');
  await fa.page.locator('#noStaffCode:not([hidden])').waitFor();
  await fa.page.click('[data-tab=set]');
  await fa.page.fill('#scCode', '7392');
  await fa.page.click('#scSave');
  await fa.page.getByText('직원 코드를 7392(으)로 정했어요').waitFor();
  assert.equal(await fa.page.isVisible('#noStaffCode'), false);
  // 모르는 폰: 이름 목록 대신 코드 넣기
  const lk = await open(browser, 'Index.html', g, { device: 'e9e9e9e9e9e9e9e9' });
  await seen(lk, '#lockCard:not([hidden])');
  assert.equal(await lk.page.isVisible('#pick'), false);
  assert.equal(await lk.page.locator('#names button').count(), 0, '이름이 화면에 없어요');
  await lk.page.screenshot({ path: path.join(OUT, '51-직원-직원코드.png'), fullPage: true });
  await lk.page.fill('#scode', '1111');
  await lk.page.click('#scodeGo');
  await lk.page.getByText('직원 코드가 달라요').waitFor();
  await lk.page.fill('#scode', '7392');
  await lk.page.click('#scodeGo');
  await lk.page.getByRole('button', { name: '김민우' }).waitFor();
  await lk.page.reload();
  await lk.page.getByRole('button', { name: '김민우' }).waitFor(); // 한 번 넣으면 이 폰은 기억해요
  assert.equal(await lk.page.isVisible('#lockCard'), false);
  await lk.page.close();
  // 등록된 폰(김민우): 코드 없이 바로 내 화면
  const reg = await open(browser, 'Index.html', g, { device: PHONE['김민우'] });
  await reg.page.locator('#me:not([hidden])').waitFor();
  assert.match(await reg.page.textContent('#who'), /김민우/);
  await reg.page.close();
  // 코드가 없는 폰에서도 [새로 입사했어요]로 입사 등록은 돼요(입사 코드가 따로 있어요)
  const lj = await open(browser, 'Index.html', g, { device: 'e8e8e8e8e8e8e8e8' });
  await seen(lj, '#lockCard:not([hidden])');
  await lj.page.click('#lockJoin');
  await seen(lj, '#joinCard:not([hidden])');
  await lj.page.close();

  // ── 아이폰이 저장 정보를 지운 날: 같은 아이폰(사파리)인데 폰 번호만 새로. 직원 코드를 넣고 찍으면 승인 없이 찍히고 내 전용 주소 안내가 떠요 ──
  await setClock(g, '2026-11-23 09:55'); // 월요일, 김민우 근무하는 날
  g.gs.MEMO_ = {};
  const regLabel = g.sheet('직원').rowDisplay(2)[12];
  assert.match(regLabel, /iPhone 사파리\(홈화면\)/, '김민우는 아이폰 사파리 홈화면 앱으로 등록돼 있어요: ' + regLabel);
  const ios = await open(browser, 'Index.html', g, { device: 'f9f9f9f9f9f9f9f9' });
  await ios.page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true })); // 홈 화면 아이콘으로 연 앱
  await ios.page.reload();
  await seen(ios, '#lockCard:not([hidden])');
  await ios.page.fill('#scode', '7392');
  await ios.page.click('#scodeGo');
  await ios.page.getByRole('button', { name: '김민우' }).click();
  await ios.page.fill('#pin', '0123');
  await ios.page.click('#btnIn');
  await ios.page.locator('#result:not(.busy)').waitFor();
  g.gs.MEMO_ = {};
  assert.match(await ios.page.textContent('#result'), /출근 완료/, '결과: ' + (await ios.page.textContent('#result')) + '\n등록폰: ' + g.sheet('직원').rowDisplay(2)[12] + '\n새폰요청: ' + g.sheet('직원').rowDisplay(2)[13]);
  await seen(ios, '#iosTip:not([hidden])');
  g.gs.MEMO_ = {};
  assert.match(g.sheet('직원').rowDisplay(2)[12], /^#f9f9f9f9f9f9f9f9 iPhone 사파리\(홈화면\) · 11\/23 자동 갱신\(아이폰\)/);
  assert.equal(g.sheet('직원').rowDisplay(2)[13], '', '새 폰 승인 요청이 안 생겨요');
  await ios.page.screenshot({ path: path.join(OUT, '52-직원-아이폰-자동갱신.png'), fullPage: true });
  await ios.page.click('#iosTipGo');
  await seen(ios, '#myLinkBox:not([hidden])');
  assert.match(await ios.page.textContent('#myLinkBox'), /나와의 채팅/);
  assert.match(await ios.page.inputValue('#myLinkUrl'), /[?&]d=f9f9f9f9f9f9f9f9&n=/);
  assert.equal(await ios.page.isVisible('#iosTip'), false);
  assert.deepEqual(ios.errors, []);
  await ios.page.close();

  // ── 폰 위치(GPS)가 꺼진 안드로이드(카톡): 막히면 그 폰에 맞는 켜는 순서 + [켰어요, 다시 출근 누르기] ──
  const ANDROID_KAKAO = 'Mozilla/5.0 (Linux; Android 14; SM-S918N Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.230 Mobile Safari/537.36;KAKAOTALK 2410450';
  const gp = await open(browser, 'Index.html', g, { device: PHONE['박준호'], ua: ANDROID_KAKAO });
  await gp.page.locator('#me:not([hidden])').waitFor();
  assert.match(await gp.page.textContent('#who'), /박준호/);
  await gp.page.evaluate(() => { window.__geoFail = 2; });
  await gp.page.fill('#pin', '432198');
  await gp.page.click('#btnIn');
  await seen(gp, '#geoHelp:not([hidden])');
  assert.equal(await gp.page.textContent('#rt'), '위치를 확인하지 못했어요');
  let help = await gp.page.textContent('#geoHelp');
  assert.match(help, /폰 위치 켜는 법.*맨 위.*아래로 두 번.*위치.*켜요/);
  assert.match(help, /켰어요, 다시 출근 누르기/);
  await gp.page.locator('#geoHelp').screenshot({ path: path.join(OUT, '53-직원-위치켜기.png') });
  await gp.page.evaluate(() => { window.__geoFail = 0; }); // 위치를 켰어요
  await gp.page.click('#geoRetry');
  await gp.page.locator('#result:not(.busy)').waitFor();
  assert.match(await gp.page.textContent('#result'), /출근 완료/);
  assert.equal(await gp.page.isVisible('#geoHelp'), false);
  // 카카오톡 위치 권한이 꺼진 경우: 카카오톡 권한 켜는 순서
  await gp.page.evaluate(() => { window.__geoFail = 1; });
  await gp.page.click('#btnOut');
  await seen(gp, '#geoHelp:not([hidden])');
  help = await gp.page.textContent('#geoHelp');
  assert.match(help, /위치 권한 켜는 법.*애플리케이션.*카카오톡.*권한.*위치.*정확한 위치 사용/);
  assert.match(help, /다시 퇴근 누르기/);
  assert.deepEqual(gp.errors, []);
  await gp.page.close();

  // ── 처음 잡힌 위치가 튀는 폰(아산: 1.1km로 막히고 다시 누르면 17m): 막히면 앱이 한 번 더 재서, 다른 자리가 잡히면 다시 보내요 ──
  const jump = await open(browser, 'Index.html', g, { device: PHONE['박준호'] });
  await jump.page.locator('#me:not([hidden])').waitFor();
  assert.match(await jump.page.textContent('#who'), /박준호/);
  const sus0 = g.sheet('의심기록').getLastRow();
  // 이 폰이 남긴 박준호의 '매장 밖' 줄만 세요(같은 가짜 서버를 쓰는 다른 열린 화면의 타이머가 그사이 다른 줄을 쓸 수 있어요. 두 번 보내면 여전히 늘어요)
  const jumpFar = () => { const sh = g.sheet('의심기록'); let n = 0; for (let r = sus0 + 1; r <= sh.getLastRow(); r++) { const x = sh.rowDisplay(r); if (x[1] === '박준호' && x[2] === '매장 밖') n++; } return n; };
  const settled = () => jump.page.waitForFunction(() => {
    const el = document.getElementById('result');
    return !el.hidden && !el.classList.contains('busy') && /완료|떨어져 있어요|틀렸어요/.test(el.textContent);
  }, null, { timeout: 40000 });
  await jump.page.evaluate((st) => { window.__geoNext = [{ lat: st.latitude + 0.01, lng: st.longitude, acc: 20 }, { lat: st.latitude, lng: st.longitude, acc: 12 }]; }, STORE);
  await jump.page.fill('#pin', '432198');
  await jump.page.click('#btnOut');
  await settled();
  assert.match(await jump.page.textContent('#result'), /퇴근 완료/, '다시 재서 찍혀요: ' + (await jump.page.textContent('#result')));
  assert.match(await jump.page.textContent('#gpsLine'), /왕십리까지 \d+m/);
  assert.equal(jumpFar(), 1, '처음 막힌 건 의심기록에 남아요');
  // 다시 재도 같은 자리(30m 안)면 다시 보내지 않고 그대로 안내해요
  await jump.page.evaluate((st) => { window.__geoNext = [{ lat: st.latitude + 0.01, lng: st.longitude, acc: 20 }, { lat: st.latitude + 0.0101, lng: st.longitude, acc: 20 }]; }, STORE);
  await jump.page.click('#btnOut'); // '이미 퇴근을 찍었어요. 다시 찍을까요?'는 저절로 [확인]
  await settled();
  assert.match(await jump.page.textContent('#result'), /떨어져 있어요/);
  assert.equal(jumpFar(), 2, '한 번만 보내요');
  assert.deepEqual(jump.errors, []);
  await jump.page.close();

  // ── 매장 PC(윈도우 크롬)에서 입사 등록·처음 인사 정보를 넣어도 비밀번호·이름을 PC에 남기지 않아요(다음 사람이 남의 인사 정보·비밀번호를 못 건드리게) ──
  const WIN_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  const ON_PC = { device_: { viewport: { width: 1280, height: 800 } }, ua: WIN_CHROME };
  const stored = (x) => x.page.evaluate(() => Object.assign({}, localStorage));
  const pinKeys = async (x) => Object.keys(await stored(x)).filter((k) => k.startsWith('att:pin:'));
  const pcj = await open(browser, 'Index.html?join=' + encodeURIComponent('왕십리') + '&code=4821', g, { ...ON_PC, device: 'a7a7a7a7a7a7a7a7' });
  await seen(pcj, '#joinCard:not([hidden])');
  // 앞사람이 쓰던 내용(예전 판이 이 PC에 남긴 것)은 입사 등록을 다시 열어도 채우지 않고 지워요
  await pcj.page.evaluate(() => localStorage.setItem('att:draft', JSON.stringify({ jName: '앞사람', jAddr: '서울 성동구 앞사람 주소', at: Date.now() })));
  await pcj.page.click('#joinBack');
  await pcj.page.click('#lockJoin:visible, #joinBtn:visible');
  await seen(pcj, '#joinCard:not([hidden])');
  assert.equal(await pcj.page.inputValue('#jAddr'), '', '앞사람 주소가 채워지지 않아요');
  assert.equal(await pcj.page.isHidden('#jDraft'), true);
  assert.equal((await stored(pcj))['att:draft'], undefined, '앞사람이 쓰던 내용을 지워요');
  await pcj.page.check('input[name=jkind][value=new]'); // 오늘 처음 출근해요([명단에 내 이름이 없어요]로 열면 기존 직원이 골라져 있어요)
  await pcj.page.fill('#jName', '삼신입');
  await pcj.page.fill('#jRrn1', '970505');
  await pcj.page.fill('#jRrn2', '2837465');
  await pcj.page.fill('#jPhone', '010-3456-7890');
  await pcj.page.fill('#jAddr', '서울 성동구 왕십리로 3');
  await pcj.page.fill('#jBank', '국민');
  await pcj.page.fill('#jAccount', '123456-78-333333');
  await pcj.page.fill('#jEmergency', '010-9999-7777 아버지');
  await pcj.page.fill('#jPin', '7351');
  await pcj.page.fill('#jPin2', '7351');
  await pcj.page.check('#jAgree');
  assert.equal((await stored(pcj))['att:draft'], undefined, 'PC에서는 쓰는 중인 내용(주소·계좌)도 저장하지 않아요(보내기가 막히거나 [뒤로]를 눌러도 다음 사람에게 안 보이게)');
  await pcj.page.click('#jSend'); // 보내기 전 요약 확인 창은 [확인]
  await seen(pcj, '#waitCard:not([hidden])');
  g.gs.MEMO_ = {};
  assert.ok(g.gs.hrFind_('삼신입', '승인 대기'), 'PC에서도 입사 등록은 돼요');
  let pcMem = await stored(pcj);
  assert.deepEqual(await pinKeys(pcj), [], 'PC에는 비밀번호를 남기지 않아요: ' + JSON.stringify(pcMem));
  assert.equal(pcMem['att:name'], undefined, 'PC에는 이름도 남기지 않아요');
  assert.equal(pcMem['att:draft'], undefined, '보낸 뒤 쓰던 내용(주소·계좌)도 PC에서 지워요');
  assert.equal(pcMem['att:join'], '삼신입', '같은 창에서는 기다리는 화면이 그대로 떠요');
  // [고쳐 보내기]: 비밀번호 칸은 비어서 열려요. 본인이 처음 정한 비밀번호를 다시 넣으면 지금처럼 그 등록을 고쳐요
  await pcj.page.click('#waitEdit');
  await seen(pcj, '#joinCard:not([hidden])');
  assert.equal(await pcj.page.inputValue('#jName'), '삼신입');
  assert.equal(await pcj.page.inputValue('#jPin'), '', '처음 정한 비밀번호가 채워져 있지 않아요');
  assert.equal(await pcj.page.inputValue('#jPin2'), '');
  assert.equal(await pcj.page.inputValue('#jAccount'), '');
  const pcToday = await pcj.page.inputValue('#jStart');
  const pcFill = async (o) => {
    await pcj.page.$eval('#jCode', (el) => { el.value = '4821'; });
    await pcj.page.check('input[name=jkind][value=new]');
    await pcj.page.fill('#jName', o.name);
    await pcj.page.fill('#jRrn1', o.rrn1);
    await pcj.page.fill('#jRrn2', o.rrn2);
    await pcj.page.fill('#jPhone', o.phone);
    await pcj.page.fill('#jAddr', o.addr);
    await pcj.page.fill('#jBank', '국민');
    await pcj.page.fill('#jAccount', o.account);
    await pcj.page.fill('#jEmergency', '010-9999-7777 아버지');
    await pcj.page.fill('#jStart', pcToday);
    await pcj.page.fill('#jPin', o.pin);
    await pcj.page.fill('#jPin2', o.pin);
    await pcj.page.check('#jAgree');
  };
  const pcEmptied = async (why) => {
    await pcj.page.locator('#joinMsg', { hasText: why }).waitFor();
    for (const id of ['#jName', '#jRrn1', '#jRrn2', '#jPhone', '#jAddr', '#jBank', '#jAccount', '#jEmergency', '#jPin', '#jPin2']) assert.equal(await pcj.page.inputValue(id), '', id + ' 칸을 비워요');
    assert.equal(await pcj.page.getAttribute('#jRrn2', 'type'), 'password', '주민번호 뒷자리 칸은 가린 꼴로 돌아가요');
    assert.equal(await pcj.page.isChecked('#jAgree'), false);
    assert.equal(await pcj.page.isHidden('#joinCard'), false, '막힌 글은 그 카드에 그대로 보여요');
    assert.doesNotMatch(await pcj.page.textContent('#joinMsg'), /삼신입/, '앞사람 이름은 안 보여요');
    // 개인정보가 아닌 입사 코드(링크 값)·입사일(오늘)은 처음 열 때처럼 되돌려요(링크 속 코드를 다시 물어보지 않게)
    assert.equal(await pcj.page.inputValue('#jCode'), '4821', '입사 코드는 링크 값으로 다시 채워요');
    assert.equal(await pcj.page.inputValue('#jStart'), pcToday, '입사일은 오늘로 다시 채워요');
  };
  // PC의 [고쳐 보내기]에는 처음 정한 비밀번호를 그대로 넣으라는 안내가 보여요. 다른 번호를 넣으면 막혀서 쓴 칸을 비우고, 입사 코드·입사일은 링크 값·오늘로 다시 채워요
  assert.equal(await pcj.page.isHidden('#jDraft'), false, '[고쳐 보내기] 안내가 보여요');
  assert.match(await pcj.page.textContent('#jDraft'), /처음 보낼 때 정한 비밀번호를 그대로/);
  const sam0 = { name: '삼신입', rrn1: '970505', rrn2: '2837465', phone: '010-3456-7890', addr: '서울 성동구 왕십리로 33', account: '123456-78-333333' };
  await pcFill({ ...sam0, pin: '8264' });
  await pcj.page.click('#jSend');
  await pcEmptied('처음 정한 비밀번호');
  assert.equal(await pcj.page.isHidden('#jDraft'), false, '막힌 뒤에도 안내가 그대로 보여요');
  await pcFill({ ...sam0, pin: '7351' });
  await pcj.page.click('#jSend');
  await seen(pcj, '#waitCard:not([hidden])');
  g.gs.MEMO_ = {};
  assert.equal(g.gs.hrFind_('삼신입', '승인 대기').addr, '서울 성동구 왕십리로 33', '같은 비밀번호로 고쳐 보내면 그 등록을 고쳐요');
  assert.deepEqual(await pinKeys(pcj), []);
  // 창을 닫았다 다시 열면(다음 사람) 앞사람의 기다리는 화면이 아니라 처음 화면이 떠요. 등록 이름도 PC에서 지워요
  const pcjOpened = () => pcj.page.locator('#joinCard:not([hidden]), #waitCard:not([hidden])').first().waitFor();
  await pcj.page.reload();
  await pcjOpened();
  assert.equal(await pcj.page.isHidden('#waitCard'), true, '앞사람 기다리는 화면이 안 떠요');
  assert.equal((await stored(pcj))['att:join'], undefined, '다시 열면 PC에서 등록 이름을 지워요');
  // 앞사람(삼신입) 등록이 승인을 기다리는 동안 다음 사람이 같은 PC로 보내면 막혀요. 이름만 고치면 되는 오류는 쓴 칸을 그대로 두고,
  // 양식을 고쳐도 통과 못 하는 막힘(폰으로 등록하러 자리를 떠요)이면 쓴 칸(주민번호·계좌 등)을 비워서 그다음 사람에게 안 보여요
  const next = { rrn1: '990909', rrn2: '2918273', phone: '010-4567-8901', addr: '서울 성동구 다음사람 주소 4', account: '123456-78-555555' };
  await pcFill({ ...next, name: '박준호', pin: '8264' });
  await pcj.page.click('#jSend');
  await pcj.page.locator('#joinMsg', { hasText: '이미 직원 명단' }).waitFor();
  assert.equal(await pcj.page.inputValue('#jAccount'), '123456-78-555555', '이름만 고치면 되는 오류는 쓴 칸을 그대로 둬요');
  assert.equal(await pcj.page.inputValue('#jRrn2'), '2918273');
  await pcj.page.fill('#jName', '사신입');
  await pcj.page.click('#jRrnShow'); // [보기]로 뒤 7자리를 보던 중이어도 가린 꼴로 돌아가요
  await pcj.page.click('#jSend');
  await pcEmptied('매장 PC');
  // 같은 이름이어도 처음 정한 비밀번호가 다르면 막고 쓴 칸을 비워요. 앞사람 등록(계좌·비밀번호)은 그대로예요
  await pcFill({ ...next, name: '삼신입', pin: '9517' });
  await pcj.page.click('#jSend');
  await pcEmptied('처음 정한 비밀번호');
  g.gs.MEMO_ = {};
  const sam = g.gs.hrFind_('삼신입', '승인 대기');
  assert.equal(sam.account, '123456-78-333333', '앞사람 계좌가 그대로예요');
  assert.equal(JSON.parse(sam.join).pin, '7351', '앞사람 비밀번호가 그대로예요');
  // 사장님이 반려해도 다음에 그 PC를 연 사람에게 앞사람 이름·반려 이유가 안 보여요
  g.gs.adminJoin('582941', '삼신입', false, { reason: '가상 반려 이유' });
  await pcj.page.reload();
  await pcjOpened();
  assert.equal(await pcj.page.isHidden('#waitCard'), true);
  assert.equal(await pcj.page.inputValue('#jName'), '', '앞사람 이름이 채워지지 않아요');
  assert.doesNotMatch(await pcj.page.textContent('#joinMsg'), /반려/, '앞사람 반려 이유가 안 보여요');
  // 이 PC가 근무 중인 직원 폰으로 등록돼 있으면(등록폰이 빈 직원이 이 PC로 출근을 찍었어요) 무엇을 고쳐 보내도 막혀요: 쓴 칸을 비워요
  const yu = g.gs.findStaff_('최유나'), yuDev = yu.device;
  g.gs.setStaffCell_(yu.row, '등록폰', g.gs.devCell_('a7a7a7a7a7a7a7a7', 'Windows 크롬', '11/18 등록'));
  g.gs.MEMO_ = {};
  await pcFill({ ...next, name: '육신입', pin: '8264' });
  await pcj.page.click('#jSend');
  await pcEmptied('님 폰으로 등록돼 있어요');
  g.gs.setStaffCell_(yu.row, '등록폰', yuDev);
  g.gs.MEMO_ = {};
  assert.deepEqual(pcj.errors, []);
  await pcj.page.close();
  // 비밀번호가 없는 직원이 PC에서 [시작하기](처음 인사 정보 + 비밀번호 정하기)
  g.sheet('직원').appendRow(['오처음', '왕십리', '', 10320, '', '', '', '', '', '', '', '', '', '']);
  g.gs.MEMO_ = {};
  g.gs.syncHr_();
  g.gs.MEMO_ = {};
  const pcf = await open(browser, 'Index.html', g, { ...ON_PC, device: 'a8a8a8a8a8a8a8a8' });
  await seen(pcf, '#lockCard:not([hidden])');
  await pcf.page.fill('#scode', '7392');
  await pcf.page.click('#scodeGo');
  await pcf.page.getByRole('button', { name: '오처음' }).click();
  await seen(pcf, '#hrGate:not([hidden])');
  await pcf.page.click('#hrGateGo');
  await seen(pcf, '#joinCard:not([hidden])');
  assert.equal(await pcf.page.textContent('#jTitle'), '처음 시작하기 · 인사 정보');
  // 이 PC가 근무 중인 직원 폰으로 등록돼 있으면 [시작하기]도 막혀요(고쳐도 통과 못 해요): 쓴 칸을 비우고, 입사일은 처음 열 때처럼 빈 칸이에요
  const yf = g.gs.findStaff_('최유나'), yfDev = yf.device;
  g.gs.setStaffCell_(yf.row, '등록폰', g.gs.devCell_('a8a8a8a8a8a8a8a8', 'Windows 크롬', '11/18 등록'));
  g.gs.MEMO_ = {};
  const pcfFill = [['#jRrn1', '980707'], ['#jRrn2', '1726354'], ['#jPhone', '010-5678-1234'], ['#jAddr', '서울 성동구 왕십리로 5'], ['#jBank', '국민'],
    ['#jAccount', '123456-78-444444'], ['#jStart', '2026-11-20'], ['#jEmergency', '010-9999-6666 어머니'], ['#jPin', '8642'], ['#jPin2', '8642']];
  for (const [id, v] of pcfFill) await pcf.page.fill(id, v);
  await pcf.page.check('#jAgree');
  await pcf.page.click('#jSend');
  await pcf.page.locator('#joinMsg', { hasText: '최유나 님 폰으로 등록돼 있어요' }).waitFor();
  for (const id of ['#jRrn1', '#jRrn2', '#jPhone', '#jAddr', '#jBank', '#jAccount', '#jStart', '#jEmergency', '#jPin', '#jPin2']) assert.equal(await pcf.page.inputValue(id), '', id + ' 칸을 비워요([시작하기])');
  assert.equal(await pcf.page.getAttribute('#jRrn2', 'type'), 'password');
  assert.equal(await pcf.page.isChecked('#jAgree'), false);
  assert.equal(await pcf.page.isHidden('#joinCard'), false, '막힌 글은 그 카드에 그대로 보여요');
  g.gs.setStaffCell_(yf.row, '등록폰', yfDev);
  g.gs.MEMO_ = {};
  // 같은 이름의 퇴사 기록이 있어서 사장님 확인이 필요해도 [시작하기]는 그 자리에서 고쳐 통과 못 해요: 사장님께 말하러 자리를 떠도 안 보이게 쓴 칸을 비워요
  const oh = g.gs.hrFind_('오처음'), ohState = oh.state;
  g.gs.hrWrite_(oh.row, { state: '퇴사' });
  g.gs.MEMO_ = {};
  for (const [id, v] of pcfFill) await pcf.page.fill(id, v);
  await pcf.page.check('#jAgree');
  await pcf.page.click('#jRrnShow'); // [보기]로 뒤 7자리를 보던 중이어도 가린 꼴로 돌아가요
  await pcf.page.click('#jSend');
  await pcf.page.locator('#joinMsg', { hasText: '같은 이름의 퇴사 기록이 있어서' }).waitFor();
  for (const [id] of pcfFill) assert.equal(await pcf.page.inputValue(id), '', id + ' 칸을 비워요([시작하기] · 사장님 확인 중)');
  assert.equal(await pcf.page.getAttribute('#jRrn2', 'type'), 'password');
  assert.equal(await pcf.page.isChecked('#jAgree'), false);
  assert.equal(await pcf.page.isHidden('#joinCard'), false, '막힌 글은 그 카드에 그대로 보여요');
  g.gs.hrWrite_(oh.row, { state: ohState });
  g.gs.MEMO_ = {};
  assert.equal(g.gs.hrFind_('오처음').state, ohState, '시험 자료를 되돌렸어요');
  await pcf.page.fill('#jRrn1', '980707');
  await pcf.page.fill('#jRrn2', '1726354');
  await pcf.page.fill('#jPhone', '010-5678-1234');
  await pcf.page.fill('#jAddr', '서울 성동구 왕십리로 5');
  await pcf.page.fill('#jBank', '국민');
  await pcf.page.fill('#jAccount', '123456-78-444444');
  await pcf.page.fill('#jStart', '2026-11-20');
  await pcf.page.fill('#jEmergency', '010-9999-6666 어머니');
  await pcf.page.fill('#jPin', '8642');
  await pcf.page.fill('#jPin2', '8642');
  await pcf.page.check('#jAgree');
  await pcf.page.check('#jAgreeLoc');
  await pcf.page.click('#jSend'); // '오처음 님 맞아요?'는 [확인]
  await pcf.page.getByText('비밀번호가 정해졌어요').waitFor();
  g.gs.MEMO_ = {};
  assert.equal(g.gs.staff_().find((x) => x.name === '오처음').pin, '8642');
  assert.deepEqual(await pinKeys(pcf), [], 'PC에는 처음 정한 비밀번호도 남기지 않아요: ' + JSON.stringify(await stored(pcf)));
  assert.equal(await pcf.page.isChecked('#remember'), false, 'PC에서는 비밀번호 기억하기가 꺼진 채로 보여요');
  // 오늘 출근을 안 찍었는데 퇴근을 누르면 한 번 물어봐요([취소]면 안 찍어요)
  await pcf.page.waitForFunction(() => S.today && !S.today.masked && !S.busy);
  const logRows = g.sheet('출퇴근기록').getLastRow();
  await pcf.page.removeAllListeners('dialog');
  const asked = [];
  pcf.page.on('dialog', (d) => { asked.push(d.message()); d.dismiss(); });
  await pcf.page.click('#btnOut');
  await pcf.page.waitForTimeout(400);
  assert.match(asked.join(' | '), /오늘 출근을 아직 안 찍었어요/);
  assert.equal(g.sheet('출퇴근기록').getLastRow(), logRows, '[취소]를 누르면 퇴근이 안 찍혀요');
  // 예전 판이 PC에 남긴 비밀번호·이름·쓰던 내용: 새 판으로 처음 열 때 한 번 지워요(다음 사람에게 남의 화면이 비밀번호까지 채워져 열리지 않게)
  await pcf.page.evaluate(() => {
    localStorage.removeItem('att:pcClean');
    localStorage.setItem('att:pin:오처음', '8642');
    localStorage.setItem('att:pin:앞사람', '1111');
    localStorage.setItem('att:name', '오처음');
    localStorage.setItem('att:draft', JSON.stringify({ jAddr: '서울 성동구 앞사람 주소', at: Date.now() }));
  });
  await pcf.page.reload();
  await pcf.page.waitForFunction(() => S.info && !S.info.locked); // 새 이름 목록까지 받은 뒤
  assert.equal(await pcf.page.inputValue('#pin'), '', '예전 판이 남긴 비밀번호가 채워지지 않아요');
  pcMem = await stored(pcf);
  assert.deepEqual(await pinKeys(pcf), [], '예전 판이 남긴 비밀번호를 지워요: ' + JSON.stringify(pcMem));
  assert.equal(pcMem['att:draft'], undefined, '예전 판이 남긴 쓰던 내용도 지워요');
  assert.equal(pcMem['att:pcClean'], '1');
  // 그 뒤 PC에서 직접 [기억하기]를 켠 사람 것은 다시 열어도 남아요(한 번만 지워요). [다른 사람]을 누르면 지워요
  await pcf.page.evaluate(() => { localStorage.setItem('att:pin:오처음', '8642'); localStorage.setItem('att:name', '오처음'); });
  await pcf.page.reload();
  await seen(pcf, '#me:not([hidden])');
  await pcf.page.waitForFunction(() => S.info && !S.info.locked && S.me && S.me.pin); // 새 이름 목록까지 받고 다시 연 뒤
  assert.equal(await pcf.page.inputValue('#pin'), '8642');
  await pcf.page.click('#change');
  assert.equal((await stored(pcf))['att:pin:오처음'], undefined, '[다른 사람]을 누르면 그 사람 비밀번호를 지워요');
  await pcf.page.getByRole('button', { name: '오처음' }).click();
  assert.equal(await pcf.page.inputValue('#pin'), '', '다시 골라도 비밀번호가 채워지지 않아요');
  assert.deepEqual(pcf.errors, []);
  await pcf.page.close();
  // 매장 PC에서 [비밀번호 바꾸기]: 폰이 등록된 직원이면 PC에서는 못 바꾼다고 알려요(PC로 출근을 찍으라고 하지 않아요)
  g.gs.MEMO_ = {};
  const junPin = g.gs.staff_().find((x) => x.name === '박준호').pin;
  const pcp = await open(browser, 'Index.html', g, { ...ON_PC, device: 'a6a6a6a6a6a6a6a6' });
  await seen(pcp, '#lockCard:not([hidden])');
  await pcp.page.fill('#scode', '7392');
  await pcp.page.click('#scodeGo');
  await pcp.page.getByRole('button', { name: '박준호' }).click();
  await seen(pcp, '#me:not([hidden])');
  await pcp.page.fill('#pin', junPin);
  await pcp.page.click('#pinChangeBtn');
  await pcp.page.fill('#newPin', '4826');
  await pcp.page.fill('#newPin2', '4826');
  await pcp.page.click('#pinChangeSend');
  await pcp.page.waitForFunction(() => /바꿀 수|바꿨어요/.test(document.getElementById('pinChangeMsg').textContent));
  const pcpMsg = await pcp.page.textContent('#pinChangeMsg');
  assert.match(pcpMsg, /매장 PC에서는 비밀번호를 바꿀 수 없어요/, pcpMsg);
  assert.doesNotMatch(pcpMsg, /출근을 한 번 찍은 뒤/);
  g.gs.MEMO_ = {};
  assert.equal(g.gs.staff_().find((x) => x.name === '박준호').pin, junPin, '비밀번호는 그대로');
  assert.deepEqual(pcp.errors, []);
  await pcp.page.close();
  // 하루 종일 켜 둔 매장 PC: 화면을 연 뒤 이름의 비밀번호가 정해졌어요(사장님 [비번] · 본인이 폰으로 [시작하기]). 이름 목록은 다시 안 받아요
  g.sheet('직원').appendRow(['칠처음', '왕십리', '', 10320, '', '', '', '', '', '', '', '', '', '']);
  g.gs.MEMO_ = {};
  g.gs.syncHr_();
  g.gs.MEMO_ = {};
  const pcs = await open(browser, 'Index.html', g, { ...ON_PC, device: 'a5a5a5a5a5a5a5a5' });
  await seen(pcs, '#lockCard:not([hidden])');
  await pcs.page.fill('#scode', '7392');
  await pcs.page.click('#scodeGo');
  await pcs.page.getByRole('button', { name: '칠처음' }).click();
  await seen(pcs, '#hrGate:not([hidden])');
  await pcs.page.click('#hrGateGo');
  await seen(pcs, '#joinCard:not([hidden])');
  assert.equal(await pcs.page.textContent('#jTitle'), '처음 시작하기 · 인사 정보');
  // [시작하기] 양식을 채우는 사이에 사장님이 [비번]으로 정했어요: 틀린 횟수·[의심기록] 없이 막고, 쓴 칸을 비워요
  g.gs.adminSetPin('582941', '칠처음', '5791');
  g.gs.MEMO_ = {};
  const chilSus = () => { const sh = g.sheet('의심기록'); let n = 0; for (let r = 2; r <= sh.getLastRow(); r++) if (sh.rowDisplay(r)[1] === '칠처음') n++; return n; };
  const pcsFill = [['#jRrn1', '990909'], ['#jRrn2', '1736455'], ['#jPhone', '010-6789-1234'], ['#jAddr', '서울 성동구 왕십리로 7'], ['#jBank', '국민'],
    ['#jAccount', '123456-78-555555'], ['#jStart', '2026-11-20'], ['#jEmergency', '010-9999-5555 어머니']];
  const pcsPut = async (list) => { for (const [id, v] of list) if (await pcs.page.isEditable(id)) await pcs.page.fill(id, v); }; // 사장님이 정한 입사일 칸은 못 고쳐요
  await pcsPut([...pcsFill, ['#jPin', '8642'], ['#jPin2', '8642']]);
  await pcs.page.check('#jAgree');
  await pcs.page.click('#jSend'); // '칠처음 님 맞아요?'는 [확인]
  await pcs.page.locator('#joinMsg', { hasText: '이 이름은 이미 비밀번호가 정해졌어요' }).waitFor();
  for (const [id] of pcsFill) assert.equal(await pcs.page.inputValue(id), '', id + ' 칸을 비워요');
  assert.equal(chilSus(), 0, '새로 정하려던 번호를 틀린 비밀번호로 세지 않아요');
  // 이름을 다시 누르면 '새 비밀번호' 안내·[시작하기] 대신 비밀번호 칸이 떠요(사장님이 정해 준 번호로 들어가요)
  await pcs.page.click('#joinBack');
  await pcs.page.click('#change');
  await pcs.page.getByRole('button', { name: '칠처음' }).click();
  await pcs.page.waitForFunction(() => S.today && !S.busy);
  assert.equal(await pcs.page.isHidden('#pinHint'), true, "'처음이에요! 비밀번호를 정해서' 안내는 숨어요");
  assert.equal(await pcs.page.textContent('#pinLabel'), '비밀번호');
  assert.equal(await pcs.page.isHidden('#hrGate'), true, '[시작하기]가 안 떠요');
  await pcs.page.fill('#pin', '5791');
  await pcs.page.check('#agree');
  await pcs.page.click('#btnIn');
  await seen(pcs, '#hrGate:not([hidden])');
  assert.equal(await pcs.page.textContent('#hrGateGo'), '인사 정보 넣기', '[시작하기]가 아니에요');
  // [출근] 누름의 서버 답이 온 뒤에 다음 걸음으로 가요(위치를 재는 2초 동안 화면은 비밀번호로 불러온 안내를 먼저 띄워요).
  // 안 기다리면 그 누름이 뒤 걸음들 사이 아무 데나 끼어들어, 기계가 느린 날에만 결과가 달라졌어요
  try {
    await pcs.page.locator('#rs', { hasText: '처음 누른 시각(09:55)은 기억해 둘게요' }).waitFor({ timeout: 20000 });
  } catch (e) {
    throw new Error('인사 정보 때문에 막힌 [출근] 답을 못 받았어요. 화면: ' + await pcs.page.evaluate(() => JSON.stringify([S.busy, document.getElementById('rt').textContent, document.getElementById('rs').textContent, document.getElementById('gpsText').textContent])));
  }
  await pcs.page.waitForFunction(() => !S.busy);
  assert.equal(g.gs.tryGet_(g.gs.nowKst_().date, '칠처음').why, 'hr', '막힌 출근을 누른 시각을 기억해 둬요');
  await pcs.page.click('#hrGateGo');
  await seen(pcs, '#joinCard:not([hidden])');
  assert.equal(await pcs.page.textContent('#jTitle'), '내 인사 정보');
  await pcs.page.waitForFunction(() => document.getElementById('joinMsg').hidden); // 불러오기가 끝났어요
  await pcsPut([...pcsFill, ['#jHolder', '칠어머니']]);
  await pcs.page.click('#jPhoneAdd');
  await pcs.page.fill('#jPhones .xnum', '010-1111-2222');
  await pcs.page.fill('#jPhones .xmemo', '업무용');
  await pcs.page.check('#jAgree');
  await pcs.page.click('#jSend');
  await pcs.page.locator('#note', { hasText: '인사 정보를 저장했어요' }).waitFor();
  g.gs.MEMO_ = {};
  assert.deepEqual([g.gs.findStaff_('칠처음').pin, g.gs.hrFind_('칠처음').holder, g.gs.hrFind_('칠처음').phone2], ['5791', '칠어머니', '010-1111-2222 업무용'], '사장님이 정한 번호로 인사 정보가 저장돼요');
  // 인사 정보를 다 넣자, 아까 막혔던 출근이 처음 누른 시각으로 찍혀요. [의심기록]에는 그 한 줄만 남아요(틀린 비밀번호 줄은 없어요)
  await pcs.page.locator('#rt', { hasText: '출근 완료 · 09:55 (처음 누른 시각)' }).waitFor();
  assert.deepEqual([g.gs.todayFor_(g.gs.findStaff_('칠처음')).tIn, g.gs.tryGet_(g.gs.nowKst_().date, '칠처음')], ['09:55', null]);
  { const sh = g.sheet('의심기록'); const kinds = []; for (let r = 2; r <= sh.getLastRow(); r++) if (sh.rowDisplay(r)[1] === '칠처음') kinds.push(sh.rowDisplay(r)[2]); assert.deepEqual(kinds, ['처음 누른 시각으로 적음']); }
  // [내 인사 정보]가 고쳐도 통과 못 하는 글(주민번호 열쇠가 없어짐)로 막히면 칸을 비우고 양식을 닫아요. 빈 양식으로 다시 저장해 예금주·추가 휴대폰을 덮어쓰지 않게
  const hrKey = g.props.get('hrKey');
  g.props.delete('hrKey');
  await pcs.page.fill('#pin', '5791');
  await pcs.page.click('#myInfoBtn');
  await pcs.page.waitForFunction(() => document.getElementById('jHolder').value === '칠어머니' && document.querySelectorAll('#jPhones .xph').length === 1);
  await pcs.page.fill('#jRrn1', '990909');
  await pcs.page.fill('#jRrn2', '1736455');
  await pcs.page.check('#jAgree');
  await pcs.page.click('#jSend');
  await pcs.page.locator('#note', { hasText: '주민번호 열쇠가 없어서' }).waitFor();
  assert.equal(await pcs.page.isHidden('#joinCard'), true, '양식을 닫고 처음 화면으로 돌아가요');
  assert.equal(await pcs.page.isVisible('#me'), true);
  for (const id of ['#jRrn1', '#jRrn2', '#jHolder', '#jAccount']) assert.equal(await pcs.page.inputValue(id), '', id + ' 칸을 비워요');
  g.props.set('hrKey', hrKey);
  g.gs.MEMO_ = {};
  await pcs.page.fill('#pin', '5791');
  await pcs.page.click('#myInfoBtn');
  await pcs.page.waitForFunction(() => document.getElementById('jHolder').value === '칠어머니' && document.querySelectorAll('#jPhones .xph').length === 1);
  assert.equal(await pcs.page.inputValue('#jPhones .xnum'), '010-1111-2222', '다시 열면 저장된 값을 새로 불러와요');
  // 내 인사 정보를 불러오지 못했으면 빈 양식으로 저장하지 않아요. 매장 PC는 그 글을 못 보고 칸을 채워 저장을 눌러도
  // 쓴 칸을 비운 뒤 양식을 닫아 불러오지 못한 이유를 처음 화면에 보여요(다음 사람에게 안 보이게)
  const pcsGone = async (text) => {
    await pcs.page.locator('#joinMsg', { hasText: text }).waitFor(); // 이 글은 [저장하기] 아래에 떠서 못 보기 쉬워요
    await pcsPut(pcsFill);
    await pcs.page.check('#jAgree');
    await pcs.page.click('#jSend');
    await pcs.page.locator('#note', { hasText: text }).waitFor();
    assert.equal(await pcs.page.isHidden('#joinCard'), true, '양식을 닫고 처음 화면으로 돌아가요: ' + text);
    for (const [id] of pcsFill) assert.equal(await pcs.page.inputValue(id), '', id + ' 칸을 비워요: ' + text);
  };
  // 등록폰이 있는 직원: 불러오기부터 '내 인사 정보는 … 내 폰에서만'으로 막혀요(저장도 서버까지 안 가요)
  await pcs.page.click('#joinBack');
  const chilRow = g.gs.findStaff_('칠처음').row;
  g.gs.setStaffCell_(chilRow, '등록폰', g.gs.devCell_('c7c7c7c7c7c7c7c7', 'iPhone 사파리', '11/20 등록'));
  g.gs.MEMO_ = {};
  await pcs.page.fill('#pin', '5791');
  await pcs.page.click('#myInfoBtn');
  await pcsGone('내 인사 정보는 출퇴근을 찍는 내 폰');
  g.gs.setStaffCell_(chilRow, '등록폰', '');
  g.gs.setStaffCell_(chilRow, '새폰요청', '');
  g.gs.MEMO_ = {};
  // 인터넷이 끊겨 못 불러왔어도 같아요
  const hrGet0 = g.gs.hrGet;
  g.gs.hrGet = () => { throw new Error('NetworkError: Connection failure due to HTTP 0'); };
  await pcs.page.fill('#pin', '5791');
  await pcs.page.click('#myInfoBtn');
  await pcs.page.locator('#joinMsg', { hasText: 'NetworkError' }).waitFor();
  g.gs.hrGet = hrGet0;
  await pcsGone('NetworkError');
  await pcs.page.waitForTimeout(400);
  g.gs.MEMO_ = {};
  assert.deepEqual([g.gs.hrFind_('칠처음').holder, g.gs.hrFind_('칠처음').phone2], ['칠어머니', '010-1111-2222 업무용'], '예금주·추가 휴대폰을 덮어쓰지 않아요');
  // 거울 쪽: 화면을 연 뒤 사장님이 [비번]을 비우고 인사 칸도 지웠어요(남이 차지한 것 같아서). 이름 목록은 다시 안 받아도 이름을 누르면 [시작하기]가 떠요.
  // 그사이 [내 인사 정보]를 열어 둔 채 늦게 온 앞 양식의 답은 새 [시작하기] 양식 칸을 채우지 않아요
  const chilRows = () => { const sh = g.sheet('의심기록'); const out = []; for (let r = 2; r <= sh.getLastRow(); r++) if (sh.rowDisplay(r)[1] === '칠처음') out.push(sh.rowDisplay(r)[2] + ': ' + sh.rowDisplay(r)[3]); return out; };
  const chilBefore = chilRows().length; // 앞 걸음의 '새 폰 승인 요청' 줄은 그대로 있어요
  await pcs.page.evaluate(() => localStorage.setItem('__slow:hrGet', '2500'));
  await pcs.page.fill('#pin', '5791');
  await pcs.page.click('#myInfoBtn');
  await seen(pcs, '#joinCard:not([hidden])');
  await pcs.page.waitForTimeout(400); // 서버는 이미 답했어요(화면에 늦게 와요)
  await pcs.page.evaluate(() => localStorage.removeItem('__slow:hrGet'));
  g.gs.adminSetPin('582941', '칠처음', '');
  g.gs.hrWrite_(g.gs.hrFind_('칠처음').row, { phone: '', account: '' });
  g.gs.MEMO_ = {};
  await pcs.page.click('#joinBack');
  await seen(pcs, '#hrGate:not([hidden])');
  await pcs.page.waitForFunction(() => S.today && !S.busy);
  assert.equal(await pcs.page.textContent('#hrGateGo'), '시작하기', "'인사 정보 넣기'가 아니에요(그러면 '아직 비밀번호가 없어요'로 막혀 맴돌아요)");
  assert.equal(await pcs.page.textContent('#pinLabel'), '새 비밀번호 (숫자 4자리)');
  await pcs.page.click('#hrGateGo');
  await seen(pcs, '#joinCard:not([hidden])');
  assert.equal(await pcs.page.textContent('#jTitle'), '처음 시작하기 · 인사 정보');
  await pcs.page.waitForTimeout(2600); // 앞 양식의 늦은 답이 왔어요
  for (const id of ['#jPhone', '#jAddr', '#jAccount', '#jHolder', '#jEmergency']) assert.equal(await pcs.page.inputValue(id), '', id + ': 앞 양식의 늦은 답이 채우지 않아요');
  assert.equal(await pcs.page.evaluate(() => JOIN.loaded), false);
  assert.equal(await pcs.page.isHidden('#joinMsg'), true, '늦은 답이 새 양식의 글도 건드리지 않아요');
  await pcsPut([...pcsFill, ['#jPin', '4826'], ['#jPin2', '4826']]);
  await pcs.page.check('#jAgree');
  if (await pcs.page.isVisible('#jAgreeLoc')) await pcs.page.check('#jAgreeLoc');
  await pcs.page.click('#jSend');
  await pcs.page.locator('#note', { hasText: '비밀번호가 정해졌어요. 이제 출근을 누르세요' }).waitFor();
  g.gs.MEMO_ = {};
  assert.deepEqual([g.gs.findStaff_('칠처음').pin, g.gs.hrFind_('칠처음').phone], ['4826', '010-6789-1234'], '[시작하기]로 새 비밀번호와 인사 정보가 저장돼요');
  assert.deepEqual(chilRows().slice(chilBefore), [], '비워진 뒤 새로 정한 번호를 틀린 비밀번호로 세지 않아요([의심기록] 새 줄 없음)');
  // 새 눈 재확인 A5: [뒤로]로 닫은 뒤 늦게 온 답은 닫힌 양식 칸(매장 PC에 남의 전화·계좌)을 채우지 않아요
  await pcs.page.evaluate(() => localStorage.setItem('__slow:hrGet', '2500'));
  await pcs.page.fill('#pin', '4826');
  await pcs.page.click('#myInfoBtn');
  await seen(pcs, '#joinCard:not([hidden])');
  await pcs.page.waitForTimeout(400);
  await pcs.page.evaluate(() => localStorage.removeItem('__slow:hrGet'));
  await pcs.page.click('#joinBack');
  await pcs.page.waitForTimeout(2700); // 닫은 양식의 늦은 답이 왔어요
  assert.deepEqual(await pcs.page.evaluate(() => [document.getElementById('jPhone').value, document.getElementById('jAccount').value, JOIN.loaded, JOIN.err]), ['', '', false, ''], '[뒤로] 뒤에 온 답은 버려요');
  // 늦게 온 '오류' 답도 그 뒤에 연 양식에 빨간 글을 띄우거나 못 불러온 이유(JOIN.err)로 남지 않아요
  const realGet = g.gs.hrGet;
  g.gs.hrGet = () => { throw new Error('시험용 늦은 오류'); };
  await pcs.page.evaluate(() => localStorage.setItem('__slow:hrGet', '2500'));
  await pcs.page.fill('#pin', '4826');
  await pcs.page.click('#myInfoBtn');
  await seen(pcs, '#joinCard:not([hidden])');
  await pcs.page.waitForTimeout(400); // 서버는 이미 오류로 답했어요(화면에 늦게 와요)
  g.gs.hrGet = realGet;
  await pcs.page.evaluate(() => localStorage.removeItem('__slow:hrGet'));
  await pcs.page.click('#joinBack');
  await pcs.page.fill('#pin', '4826');
  await pcs.page.click('#myInfoBtn');
  await pcs.page.waitForFunction(() => JOIN.loaded === true);
  assert.equal(await pcs.page.inputValue('#jPhone'), '010-6789-1234');
  await pcs.page.waitForTimeout(2700); // 앞 양식의 늦은 오류가 왔어요
  assert.deepEqual(await pcs.page.evaluate(() => [JOIN.err, JOIN.loaded, document.getElementById('joinMsg').hidden]), ['', true, true], '늦은 오류는 지금 양식에 닿지 않아요');
  await pcs.page.click('#joinBack');
  assert.deepEqual(chilRows().slice(chilBefore), [], '[의심기록] 새 줄 없음');
  // 마지막 재검토: [퇴근] 답이 오기 전에 [다른 사람]으로 이름을 바꿔 골랐으면(PC 앞에 줄 설 때) 앞사람 답을 새 사람 화면에 쓰지 않아요
  const sent = [], done = [], realPunch = g.gs.punch, realSave = g.gs.hrSave;
  g.gs.punch = function (b) {
    sent.push('punch ' + b.name);
    try { const r = realPunch.apply(this, arguments); done.push('됨'); return r; } catch (e) { done.push('안 됨: ' + e.message); throw e; }
  };
  g.gs.hrSave = function (n) { sent.push('hrSave ' + n); return realSave.apply(this, arguments); };
  await pcs.page.waitForFunction(() => S.today && !S.busy);
  await pcs.page.evaluate(() => localStorage.setItem('__slow:punch', '2500'));
  await pcs.page.fill('#pin', '4826');
  if (await pcs.page.isVisible('#agree')) await pcs.page.check('#agree');
  await pcs.page.click('#btnOut');
  for (let i = 0; i < 200 && sent.length < 1; i++) await pcs.page.waitForTimeout(50); // 서버는 이미 답했어요(화면에 늦게 와요)
  await pcs.page.evaluate(() => localStorage.removeItem('__slow:punch'));
  await pcs.page.click('#change');
  await pcs.page.getByRole('button', { name: '김민우' }).click();
  assert.equal(await pcs.page.evaluate(() => S.busy), true, '앞사람 답이 아직 오는 중이에요(그 사이에 이름을 바꿨어요)');
  await pcs.page.waitForFunction(() => !S.busy && S.me.name === '김민우' && S.today, null, { timeout: 8000 }); // 앞사람의 늦은 답이 왔어요
  assert.deepEqual(sent, ['punch 칠처음']);
  g.gs.MEMO_ = {};
  assert.ok(g.gs.getHome('칠처음', '4826').today.tOut, '앞사람 퇴근은 서버에 찍혔어요');
  assert.deepEqual(await pcs.page.evaluate(() => [S.me.name, document.getElementById('result').hidden, S.busy, !!S.today.tOut, document.getElementById('btnOut').disabled]),
    ['김민우', true, false, false, false], '앞사람 답을 새 사람 화면에 쓰지 않아요');
  // [저장하고 시작하기] 답이 오기 전에 이름을 바꿔 골라도, 앞사람이 새로 정한 비밀번호를 새 사람 칸에 넣어 보내지 않아요
  g.gs.adminSetPin('582941', '칠처음', '');
  g.gs.hrWrite_(g.gs.hrFind_('칠처음').row, { phone: '', account: '' });
  g.gs.MEMO_ = {};
  await pcs.page.click('#change');
  await pcs.page.getByRole('button', { name: '칠처음' }).click();
  await seen(pcs, '#hrGate:not([hidden])');
  await pcs.page.waitForFunction(() => S.today && !S.busy);
  assert.equal(await pcs.page.textContent('#hrGateGo'), '시작하기');
  await pcs.page.click('#hrGateGo');
  await seen(pcs, '#joinCard:not([hidden])');
  await pcsPut([...pcsFill, ['#jPin', '6194'], ['#jPin2', '6194']]);
  await pcs.page.check('#jAgree');
  if (await pcs.page.isVisible('#jAgreeLoc')) await pcs.page.check('#jAgreeLoc');
  await pcs.page.evaluate(() => { note(''); localStorage.setItem('__slow:hrSave', '2500'); });
  await pcs.page.click('#jSend'); // '칠처음 님 맞아요?'는 [확인]
  for (let i = 0; i < 200 && sent.length < 2; i++) await pcs.page.waitForTimeout(50);
  await pcs.page.evaluate(() => localStorage.removeItem('__slow:hrSave'));
  await pcs.page.click('#joinBack');
  await pcs.page.click('#change');
  await pcs.page.getByRole('button', { name: '김민우' }).click();
  assert.equal(await pcs.page.evaluate(() => document.getElementById('jSend').disabled), true, '앞사람 답이 아직 오는 중이에요');
  await pcs.page.waitForFunction(() => !document.getElementById('jSend').disabled && S.me.name === '김민우' && S.today, null, { timeout: 8000 }); // 앞사람의 늦은 답이 왔어요
  assert.deepEqual(sent, ['punch 칠처음', 'hrSave 칠처음']);
  g.gs.MEMO_ = {};
  assert.equal(g.gs.findStaff_('칠처음').pin, '6194', '앞사람 저장은 서버에 됐어요');
  assert.deepEqual(await pcs.page.evaluate(() => [S.me.name, document.getElementById('pin').value, document.getElementById('note').textContent, document.getElementById('jSend').disabled, S.me.pin]),
    ['김민우', '', '', false, true], '앞사람이 정한 번호·저장 글을 새 사람 화면에 쓰지 않아요');
  // 이번 재검토 1: [퇴근]을 누르고 위치를 재는 사이(아직 보내기 전)에 이름을 바꿔 골라도, 누른 사람 이름으로 보내고
  // 새 사람 화면에는 앞사람의 '기록 중…' 칸·위치 줄을 띄우지 않아요
  await pcs.page.click('#change');
  await pcs.page.getByRole('button', { name: '칠처음' }).click();
  await pcs.page.waitForFunction(() => S.me.name === '칠처음' && S.today && !S.busy);
  await pcs.page.fill('#pin', '6194');
  if (await pcs.page.isVisible('#agree')) await pcs.page.check('#agree');
  await pcs.page.click('#btnOut');
  assert.deepEqual(sent.slice(2), [], '아직 위치를 재는 중이에요(보내기 전)');
  await pcs.page.click('#change');
  await pcs.page.getByRole('button', { name: '김민우' }).click();
  assert.deepEqual([sent.slice(2), await pcs.page.evaluate(() => S.busy)], [[], true], '이름을 바꿔 고른 뒤에도 아직 보내기 전이에요(앞사람 것이 안 끝났어요)');
  await pcs.page.waitForFunction(() => !S.busy && S.me.name === '김민우' && S.today, null, { timeout: 10000 }); // 앞사람 것이 다 끝났어요
  assert.deepEqual(sent.slice(2), ['punch 칠처음'], '위치를 재는 사이에 이름이 바뀌어도 누른 사람 이름으로 보내요');
  assert.deepEqual(await pcs.page.evaluate(() => [S.me.name, document.getElementById('result').hidden, document.getElementById('gpsLine').hidden, document.getElementById('geoHelp').hidden]),
    ['김민우', true, true, true], "새 사람 화면에 앞사람의 '기록 중…' 칸·위치 줄이 없어요");
  // 이번 재검토 2: [퇴근]을 누른 뒤 [다른 사람]만 누르고 다음 이름을 고르기 전에 답이 와도, 방금 지운 앞사람 비밀번호를 이 기기에 다시 넣어 두지 않아요
  await pcs.page.click('#change');
  await pcs.page.getByRole('button', { name: '칠처음' }).click();
  await pcs.page.waitForFunction(() => S.me.name === '칠처음' && S.today && !S.busy);
  await pcs.page.fill('#pin', '6194');
  await pcs.page.check('#remember'); // 매장 PC에서 [기억하기]를 직접 켰어요
  await pcs.page.evaluate(() => localStorage.setItem('__slow:punch', '2500'));
  await pcs.page.click('#btnOut');
  for (let i = 0; i < 200 && sent.length < 4; i++) await pcs.page.waitForTimeout(50); // 서버는 이미 답했어요(화면에 늦게 와요)
  await pcs.page.evaluate(() => localStorage.removeItem('__slow:punch'));
  await pcs.page.click('#change');
  assert.deepEqual(await pcs.page.evaluate(() => [S.busy, document.getElementById('pick').hidden, localStorage.getItem('att:pin:칠처음')]), [true, false, null], '답이 아직 오는 중이고 이름 목록이 떠 있어요');
  await pcs.page.waitForFunction(() => !S.busy, null, { timeout: 8000 }); // 늦은 답이 왔어요
  assert.deepEqual([sent.slice(2), done.slice(-1)], [['punch 칠처음', 'punch 칠처음'], ['됨']], '버린 답이어도 서버에는 찍혔어요');
  assert.deepEqual(await pcs.page.evaluate(() => [localStorage.getItem('att:pin:칠처음'), localStorage.getItem('att:name'), document.getElementById('pick').hidden, document.getElementById('me').hidden]),
    [null, null, false, true], '지운 비밀번호가 늦은 답으로 되살아나지 않아요(다음 사람이 이 이름을 눌러도 칸이 비어 있어요)');
  // 이번 재검토 3: [저장하고 시작하기] 답이 [다른 사람]을 누른 뒤(다음 이름을 고르기 전)에 와도, 앞사람 화면으로 되돌아가 새 비밀번호를 채워 놓지 않아요
  g.gs.adminSetPin('582941', '칠처음', '');
  g.gs.hrWrite_(g.gs.hrFind_('칠처음').row, { phone: '', account: '' });
  g.gs.MEMO_ = {};
  await pcs.page.getByRole('button', { name: '칠처음' }).click();
  await seen(pcs, '#hrGate:not([hidden])');
  await pcs.page.waitForFunction(() => S.today && !S.busy);
  assert.equal(await pcs.page.textContent('#hrGateGo'), '시작하기');
  await pcs.page.click('#hrGateGo');
  await seen(pcs, '#joinCard:not([hidden])');
  await pcsPut([...pcsFill, ['#jPin', '7305'], ['#jPin2', '7305']]);
  await pcs.page.check('#jAgree');
  if (await pcs.page.isVisible('#jAgreeLoc')) await pcs.page.check('#jAgreeLoc');
  await pcs.page.evaluate(() => { note(''); localStorage.setItem('__slow:hrSave', '2500'); });
  await pcs.page.click('#jSend'); // '칠처음 님 맞아요?'는 [확인]
  for (let i = 0; i < 200 && sent.filter((x) => x === 'hrSave 칠처음').length < 2; i++) await pcs.page.waitForTimeout(50);
  await pcs.page.evaluate(() => localStorage.removeItem('__slow:hrSave'));
  await pcs.page.click('#joinBack');
  await pcs.page.click('#change');
  assert.deepEqual(await pcs.page.evaluate(() => [document.getElementById('jSend').disabled, document.getElementById('pick').hidden]), [true, false], '답이 아직 오는 중이고 이름 목록이 떠 있어요');
  await pcs.page.waitForFunction(() => !document.getElementById('jSend').disabled, null, { timeout: 8000 }); // 늦은 답이 왔어요
  g.gs.MEMO_ = {};
  assert.equal(g.gs.findStaff_('칠처음').pin, '7305', '앞사람 저장은 서버에 됐어요');
  assert.deepEqual(await pcs.page.evaluate(() => [document.getElementById('pick').hidden, document.getElementById('me').hidden, document.getElementById('pin').value, document.getElementById('note').textContent, localStorage.getItem('att:name')]),
    [false, true, '', '', null], '이름 목록 그대로예요(앞사람 화면으로 돌아가 새 번호를 채워 놓지 않아요)');
  // 이번 재검토 4: 늦게 온 [비밀번호 바꾸기] 답이 다음 사람 비밀번호 칸에 앞사람의 새 번호를 넣지 않아요
  const realChange = g.gs.changePin;
  g.gs.changePin = function (n) { sent.push('changePin ' + n); return realChange.apply(this, arguments); };
  await pcs.page.getByRole('button', { name: '칠처음' }).click();
  await pcs.page.waitForFunction(() => S.me.name === '칠처음' && S.me.pin === true && S.today && !S.busy);
  await pcs.page.fill('#pin', '7305');
  await pcs.page.click('#pinChangeBtn');
  await pcs.page.fill('#newPin', '9024');
  await pcs.page.fill('#newPin2', '9024');
  await pcs.page.evaluate(() => localStorage.setItem('__slow:changePin', '2500'));
  await pcs.page.click('#pinChangeSend');
  for (let i = 0; i < 200 && !sent.includes('changePin 칠처음'); i++) await pcs.page.waitForTimeout(50);
  await pcs.page.evaluate(() => localStorage.removeItem('__slow:changePin'));
  await pcs.page.click('#change');
  await pcs.page.getByRole('button', { name: '김민우' }).click();
  assert.equal(await pcs.page.evaluate(() => document.getElementById('pinChangeSend').disabled), true, '앞사람 답이 아직 오는 중이에요');
  await pcs.page.waitForFunction(() => !document.getElementById('pinChangeSend').disabled, null, { timeout: 8000 }); // 늦은 답이 왔어요
  g.gs.MEMO_ = {};
  assert.equal(g.gs.findStaff_('칠처음').pin, '9024', '앞사람 비밀번호는 서버에서 바뀌었어요');
  assert.deepEqual(await pcs.page.evaluate(() => [S.me.name, document.getElementById('pin').value, localStorage.getItem('att:pin:김민우'), document.getElementById('pinChangeMsg').hidden]),
    ['김민우', '', null, true], "앞사람의 새 번호·'바꿨어요' 글을 새 사람 화면에 쓰지 않아요");
  g.gs.changePin = realChange;
  // 이번 재검토 5: 앞사람이 체크해 둔 동의 칸, 앞사람의 요청 목록·대타 구함·요청 칸 글을 다음 사람 화면에 남기지 않아요(새 사람 것을 받기 전에도)
  await pcs.page.evaluate(() => { document.getElementById('agree').checked = true; pick('김민우'); });
  assert.equal(await pcs.page.evaluate(() => document.getElementById('agree').checked), true, '같은 이름을 다시 열면 동의 체크는 그대로예요');
  await pcs.page.waitForFunction(() => S.today && !S.busy);
  await pcs.page.evaluate(() => {
    document.getElementById('myReqs').innerHTML = '<p>앞사람 요청</p>';
    document.getElementById('swaps').innerHTML = '<p>앞사람 대타</p>';
    reqMsg('앞사람에게 보인 글');
    localStorage.setItem('__slow:getHome', '1500'); // 새 사람 것이 오기 전의 화면을 봐요
  });
  await pcs.page.click('#change');
  await pcs.page.getByRole('button', { name: '칠처음' }).click();
  assert.deepEqual(await pcs.page.evaluate(() => [S.me.name, !!S.today, document.getElementById('agree').checked, document.getElementById('myReqs').textContent, document.getElementById('swaps').textContent, document.getElementById('reqMsg').hidden]),
    ['칠처음', false, false, '', '', true], '다른 이름을 고르면 동의 칸을 풀고, 앞사람 요청 목록·글을 바로 지워요');
  await pcs.page.evaluate(() => localStorage.removeItem('__slow:getHome'));
  await pcs.page.waitForFunction(() => S.me.name === '칠처음' && S.today && !S.busy, null, { timeout: 8000 });
  // 이번 재검토 6: 앞사람의 휴무 사유(기타)·저장 안 한 고른 날·근무표 줄·텔레그램 글·맨 위 안내 글·잠긴 [출근]을 다음 사람 화면에 남기지 않아요
  await pcs.page.evaluate(() => {
    const el = (id) => document.getElementById(id);
    SCH.mode = '기타'; SCH.ekind = '경조'; SCH.why = '앞사람 사유'; SCH.picks = { 3: '기타' }; SCH.whys = { 3: '앞사람 사유' };
    el('fullLine').hidden = false; el('fullLine').textContent = '이 달 만근 아님(결근 1일)';
    el('schedStore').textContent = '앞사람 매장';
    el('schedSum').innerHTML = '<span class="chip">휴무 3일</span>';
    el('wishInfo').hidden = false; el('wishInfo').innerHTML = '<input id="wishWhy" value="앞사람 사유">';
    el('cal').innerHTML = '<p>앞사람 달력</p>';
    el('wishSave').hidden = false;
    tgMsg('앞사람 텔레그램 글'); schedMsg('앞사람 근무표 글'); note('앞사람 안내 글');
    el('btnIn').disabled = true; // 앞사람은 오늘 출근을 찍었어요
    S.homePartial = false; S.pinOk = true; // 앞사람은 비밀번호로 다 불러왔어요
    localStorage.setItem('__slow:getHome', '3000'); // 새 사람 것(번호 없이 보낸 가려진 기록)이 오기 전의 화면을 봐요
  });
  await pcs.page.click('#change');
  const tPick = performance.now(); // 이때부터 3초 뒤에 가려진 답이 와요
  await pcs.page.getByRole('button', { name: '김민우' }).click();
  const tPicked = performance.now();
  assert.deepEqual(await pcs.page.evaluate(() => {
    const el = (id) => document.getElementById(id);
    return [S.me.name, SCH.mode, SCH.ekind, SCH.why, pendingCount(), Object.keys(SCH.whys).length, el('fullLine').hidden, el('fullLine').textContent, el('schedStore').textContent, el('schedSum').innerHTML,
      el('wishInfo').hidden, el('wishInfo').innerHTML, el('cal').innerHTML, el('wishSave').hidden, el('tgMsg').hidden, el('schedMsg').hidden, el('note').hidden, el('btnIn').disabled, S.homePartial, S.pinOk];
  }), ['김민우', '휴무', '병가', '', 0, 0, true, '', '', '', true, '', '', true, true, true, true, false, true, false], '다른 이름을 고르면 앞사람 근무표·사유·글·잠긴 [출근]을 바로 지워요');
  // 새 사람 오늘 기록이 오기 전에 비밀번호를 넣어도(앞사람은 다 불러온 상태였어요) 가려진 기록으로 남지 않고 다 불러와요.
  // 먼저 보낸(번호 없는) 가려진 답이 그 뒤에 늦게 와도, 다 불러온 화면을 '비밀번호를 넣으면 보여요'로 되돌리지 않아요
  g.gs.MEMO_ = {};
  const minPin2 = g.gs.findStaff_('김민우').pin;
  await pcs.page.evaluate(() => localStorage.removeItem('__slow:getHome')); // 번호를 붙인 것은 바로 와요
  await pcs.page.fill('#pin', minPin2);
  await pcs.page.locator('#pin').blur();
  await pcs.page.waitForFunction(() => S.pinOk === true && !S.homePartial && S.today && !S.today.masked && !S.busy, null, { timeout: 2400 });
  assert.ok(performance.now() - tPick < 3000, '온전한 답이 가려진 답(3초 뒤)보다 먼저 왔어요');
  await pcs.page.waitForTimeout(Math.max(0, 3900 - (performance.now() - tPicked))); // 먼저 보낸 가려진 답이 늦게 왔어요
  assert.deepEqual(await pcs.page.evaluate(() => [S.pinOk, S.homePartial, S.today.masked === true]), [true, false, false], '먼저 보낸 가려진 답이 늦게 와도 다 불러온 화면 그대로예요');
  // 이번 재검토 9: 늦게 온 '오류' 답(근무표)도 다음 사람 화면에 빨간 글로 뜨지 않아요
  const realSched = g.gs.getSchedule;
  let tLate = 0; // 서버(가짜)가 답한 때. 화면에는 4초 뒤에 와요
  g.gs.getSchedule = function (n) { sent.push('getSchedule ' + n); tLate = performance.now(); throw new Error('시험용 늦은 오류'); };
  await pcs.page.evaluate(() => localStorage.setItem('__slow:getSchedule', '4000'));
  await pcs.page.click('#schedBtn');
  for (let i = 0; i < 200 && !sent.includes('getSchedule 김민우'); i++) await pcs.page.waitForTimeout(50); // 서버는 이미 오류로 답했어요(화면에 늦게 와요)
  await pcs.page.evaluate(() => localStorage.removeItem('__slow:getSchedule'));
  assert.ok(sent.includes('getSchedule 김민우'), '근무표를 불렀어요: ' + (await pcs.page.textContent('#schedMsg')));
  g.gs.getSchedule = realSched;
  await pcs.page.click('#change');
  await pcs.page.getByRole('button', { name: '칠처음' }).click();
  assert.ok(performance.now() - tLate < 3900, '오류 답이 오기 전에 이름을 바꿔 골랐어요');
  await pcs.page.waitForTimeout(Math.max(0, 4900 - (performance.now() - tLate))); // 앞사람의 늦은 오류가 왔어요
  assert.deepEqual(await pcs.page.evaluate(() => [S.me.name, document.getElementById('schedMsg').hidden, document.body.textContent.includes('시험용 늦은 오류')]), ['칠처음', true, false], '늦은 오류를 새 사람 화면에 쓰지 않아요');
  // 이번 재검토 7: [퇴근]을 누르고 답이 오기 전에 [다른 사람] → 같은 이름을 다시 골라 비밀번호를 넣었을 때, 그 사이에 받은 '찍기 전' 기록이 화면에 남지 않아요
  // (찍기 답은 버려요. 대신 확인된 번호로 오늘 기록을 다시 받아요. 옛 기록이 버린 답보다 먼저 와도, 늦게 와도요)
  await pcs.page.fill('#pin', '9024');
  await pcs.page.locator('#pin').blur();
  await pcs.page.waitForFunction(() => S.me.name === '칠처음' && S.pinOk === true && S.today && !S.busy, null, { timeout: 8000 });
  const realHome = g.gs.getHome;
  let staleHome = null; // 찍기 전에 받아 둔 답: 비밀번호를 붙인 다음 getHome 한 번에만 돌려줘요(실제로는 위치를 재는 사이에 불러온 것)
  g.gs.getHome = function (n, pin) {
    if (pin) sent.push('getHome ' + n + (staleHome ? ' 옛 답' : ''));
    if (staleHome && n === '칠처음' && pin) { const r = staleHome; staleHome = null; return JSON.parse(JSON.stringify(r)); }
    return realHome.apply(this, arguments);
  };
  const plusMin = (m) => new Date(g.gs.Date.now() + 9 * 3600e3 + m * 60e3).toISOString().slice(0, 16).replace('T', ' ');
  for (const late of [false, true]) {
    g.gs.MEMO_ = {};
    const before = JSON.parse(JSON.stringify(realHome('칠처음', '9024')));
    await setClock(g, plusMin(2));
    await pcs.page.evaluate(() => { S.triedAt = Date.now(); }); // 시계를 옮겼다고 '저절로 다시 받기'가 이 걸음 중간에 끼어들지 않게(방금 한 것으로 해 둬요)
    const nPunch = sent.filter((x) => x === 'punch 칠처음').length, nHome = sent.filter((x) => x.startsWith('getHome ')).length;
    await pcs.page.evaluate(() => localStorage.setItem('__slow:punch', '6000')); // 답이 오기 전에 아래 걸음(이름 바꾸기 · 번호 넣기)을 다 하게 넉넉히
    await pcs.page.click('#btnOut'); // '이미 퇴근을 찍었어요. 다시 찍을까요?'는 [확인]
    for (let i = 0; i < 200 && sent.filter((x) => x === 'punch 칠처음').length <= nPunch; i++) await pcs.page.waitForTimeout(50); // 서버는 이미 찍었어요(답은 늦게 와요)
    g.gs.MEMO_ = {};
    const outNow = realHome('칠처음', '9024').today.tOut;
    assert.ok(outNow && outNow !== before.today.tOut && done.slice(-1)[0] === '됨', '서버에는 새 퇴근 시각이 찍혔어요: ' + before.today.tOut + ' → ' + outNow + ' ' + done.slice(-1));
    await pcs.page.click('#change');
    await pcs.page.getByRole('button', { name: '칠처음' }).click();
    staleHome = before;
    if (late) await pcs.page.evaluate(() => localStorage.setItem('__slow:getHome', '9000')); // 옛 기록이 버린 찍기 답(6초)보다 늦게 와요
    await pcs.page.fill('#pin', '9024');
    await pcs.page.locator('#pin').blur();
    for (let i = 0; i < 100 && staleHome; i++) await pcs.page.waitForTimeout(30);
    assert.deepEqual([sent.filter((x) => x.startsWith('getHome ')).slice(nHome), await pcs.page.evaluate(() => S.busy)], [['getHome 칠처음 옛 답'], true], '찍기 답이 오기 전에, 찍기 전 기록을 한 번 받았어요');
    await pcs.page.evaluate(() => { localStorage.removeItem('__slow:punch'); localStorage.removeItem('__slow:getHome'); });
    await pcs.page.waitForFunction((t) => !S.busy && S.pinOk === true && S.today && !S.today.masked && S.today.tOut === t, outNow, { timeout: 20000 });
    assert.deepEqual([await pcs.page.evaluate(() => [S.me.name, document.getElementById('result').hidden]), (await pcs.page.textContent('#today')).includes('퇴근 ' + outNow)],
      [['칠처음', true], true], '버린 답의 결과 칸은 안 띄우고, 오늘 기록은 방금 찍힌 퇴근 시각으로 맞춰요' + (late ? '(옛 기록이 늦게 와도)' : ''));
  }
  staleHome = null; g.gs.getHome = realHome;
  // 이번 재검토 8: 요청을 보내고 답이 오기 전에 이름을 바꿔 골라도, 같이 고른 증빙 사진은 보낸 사람 이름·번호로 올라가요(조용히 빠지지 않아요). 새 사람 화면에는 그 글을 안 띄워요
  const realReq = g.gs.makeRequest, realProof = g.gs.reqProof;
  g.gs.makeRequest = function (b) { sent.push('makeRequest ' + b.name); const d = JSON.parse(JSON.stringify(g.gs.getRequests(b.name, b.pin))); d.made = ['시험1']; return d; };
  g.gs.reqProof = function (n, pin, ids, data) { sent.push('reqProof ' + n + ' ' + pin + ' ' + ids.join(',') + ' ' + String(data).slice(0, 15)); return g.gs.getRequests(n, pin); };
  await pcs.page.click('[data-kind=off]');
  await seen(pcs, '#reqForm:not([hidden])');
  await pcs.page.fill('#fReason', '시험');
  await pcs.page.setInputFiles('#fProof', { name: 'doc.png', mimeType: 'image/png', buffer: Buffer.from(PNG1, 'base64') });
  await pcs.page.evaluate(() => localStorage.setItem('__slow:makeRequest', '4000'));
  await pcs.page.click('#fSend');
  for (let i = 0; i < 100 && !sent.includes('makeRequest 칠처음'); i++) await pcs.page.waitForTimeout(50); // 서버는 이미 답했어요(화면에 늦게 와요)
  await pcs.page.evaluate(() => localStorage.removeItem('__slow:makeRequest'));
  assert.ok(sent.includes('makeRequest 칠처음'), '요청을 보냈어요: ' + (await pcs.page.textContent('#reqMsg')));
  await pcs.page.click('#change');
  await pcs.page.getByRole('button', { name: '김민우' }).click();
  assert.equal(await pcs.page.evaluate(() => document.getElementById('fSend').disabled), true, '요청 답이 아직 오는 중에 이름을 바꿔 골랐어요');
  for (let i = 0; i < 200 && !sent.some((x) => x.startsWith('reqProof ')); i++) await pcs.page.waitForTimeout(50);
  assert.deepEqual(sent.filter((x) => x.startsWith('reqProof ')), ['reqProof 칠처음 9024 시험1 data:image/jpeg'], '이름을 바꿔 골라도 증빙 사진은 보낸 사람 것으로 올라가요');
  await pcs.page.waitForFunction(() => !document.getElementById('fSend').disabled, null, { timeout: 8000 });
  await pcs.page.waitForTimeout(500); // 사진을 올린 답도 왔어요
  assert.deepEqual(await pcs.page.evaluate(() => [S.me.name, document.getElementById('reqMsg').hidden]), ['김민우', true], "새 사람 화면에 앞사람의 '요청을 보냈어요' · '증빙 사진을 올렸어요' 글이 없어요");
  g.gs.makeRequest = realReq; g.gs.reqProof = realProof;
  // 이번 재검토 10: 입사 등록 확인·보내기 답이 늦게 와도, 그 사이 이름을 고른 사람의 화면을 기다리는 화면으로 바꾸거나 이 기기에 등록 이름을 남기지 않아요
  const realStatus = g.gs.joinStatus, realJoin = g.gs.joinSubmit;
  g.gs.joinStatus = function (n) { sent.push('joinStatus ' + n); tLate = performance.now(); return { state: 'wait', store: '왕십리' }; };
  g.gs.joinSubmit = function (f) { sent.push('joinSubmit ' + f.name); return { name: f.name, store: f.store }; };
  await pcs.page.click('#change');
  await pcs.page.evaluate(() => { localStorage.setItem('att:join', '오신입'); showWait('오신입', '왕십리'); localStorage.setItem('__slow:joinStatus', '4000'); });
  await pcs.page.click('#waitCheck');
  for (let i = 0; i < 100 && !sent.includes('joinStatus 오신입'); i++) await pcs.page.waitForTimeout(50);
  await pcs.page.evaluate(() => localStorage.removeItem('__slow:joinStatus'));
  assert.ok(sent.includes('joinStatus 오신입'));
  await pcs.page.click('#waitBack');
  await pcs.page.getByRole('button', { name: '김민우' }).click();
  assert.ok(performance.now() - tLate < 3900, '확인 답이 오기 전에 이름을 골랐어요');
  await pcs.page.waitForTimeout(Math.max(0, 4900 - (performance.now() - tLate))); // 늦은 답('아직 승인 전')이 왔어요
  assert.deepEqual(await pcs.page.evaluate(() => [S.me.name, document.getElementById('me').hidden, document.getElementById('waitCard').hidden, document.getElementById('note').hidden]),
    ['김민우', false, true, true], '늦은 입사 등록 확인 답이 다른 사람 화면을 기다리는 화면으로 바꾸지 않아요');
  await pcs.page.click('#change');
  await pcs.page.click('#lockJoin:visible, #joinBtn:visible');
  await seen(pcs, '#joinCard:not([hidden])');
  for (const [id, v] of [['#jName', '오신입'], ['#jRrn1', '970505'], ['#jRrn2', '2837465'], ['#jPhone', '010-3456-7890'], ['#jAddr', '서울 성동구 왕십리로 3'], ['#jBank', '국민'],
    ['#jAccount', '123456-78-333333'], ['#jEmergency', '010-9999-7777 아버지'], ['#jPin', '7351'], ['#jPin2', '7351']]) await pcs.page.fill(id, v);
  await pcs.page.selectOption('#jStore', '왕십리');
  if (await pcs.page.isVisible('#jCode')) await pcs.page.fill('#jCode', '4821');
  if (await pcs.page.isEditable('#jStart')) await pcs.page.fill('#jStart', '2026-11-20');
  await pcs.page.check('#jAgree');
  if (await pcs.page.isVisible('#jAgreeLoc')) await pcs.page.check('#jAgreeLoc');
  await pcs.page.evaluate(() => localStorage.setItem('__slow:joinSubmit', '2500'));
  await pcs.page.click('#jSend'); // 보내기 전 요약 확인 창은 [확인]
  for (let i = 0; i < 100 && !sent.includes('joinSubmit 오신입'); i++) await pcs.page.waitForTimeout(50);
  await pcs.page.evaluate(() => localStorage.removeItem('__slow:joinSubmit'));
  assert.ok(sent.includes('joinSubmit 오신입'), '입사 등록을 보냈어요: ' + (await pcs.page.textContent('#joinMsg')));
  await pcs.page.click('#joinBack');
  await pcs.page.getByRole('button', { name: '김민우' }).click();
  assert.equal(await pcs.page.evaluate(() => document.getElementById('jSend').disabled), true, '답이 아직 오는 중이에요');
  await pcs.page.waitForFunction(() => !document.getElementById('jSend').disabled, null, { timeout: 8000 }); // 늦은 답이 왔어요
  assert.deepEqual(await pcs.page.evaluate(() => [S.me.name, document.getElementById('me').hidden, document.getElementById('waitCard').hidden, localStorage.getItem('att:join')]),
    ['김민우', false, true, null], '늦은 입사 등록 답이 다른 사람 화면을 바꾸거나 이 기기에 등록 이름을 남기지 않아요');
  g.gs.joinStatus = realStatus; g.gs.joinSubmit = realJoin;
  // 이번 재검토 11: 오늘 기록 답을 기다리는 사이 치고 있던 번호(두 자리)를 요청 목록 받기에 실어 보내지 않아요(틀린 번호로 세지 않게)
  const realReqs = g.gs.getRequests;
  g.gs.getRequests = function (n, pn) { sent.push('getRequests ' + n + ' ' + pn); return realReqs.apply(this, arguments); };
  await pcs.page.click('#change');
  await pcs.page.evaluate(() => localStorage.setItem('__slow:getHome', '4000'));
  const nReq = sent.length;
  await pcs.page.getByRole('button', { name: '칠처음' }).click();
  await pcs.page.evaluate(() => localStorage.removeItem('__slow:getHome'));
  await pcs.page.fill('#pin', '90'); // 치는 중이에요(칸을 떠나지 않았어요)
  assert.deepEqual(await pcs.page.evaluate(() => [S.me.name, S.homeGot === S.homeN, document.getElementById('pin').value]), ['칠처음', false, '90'], '오늘 기록 답이 아직 오는 중이에요');
  await pcs.page.waitForFunction(() => S.homeGot === S.homeN, null, { timeout: 9000 });
  await pcs.page.waitForTimeout(400); // 보냈다면 서버(가짜)가 이미 받았어요
  assert.deepEqual(sent.slice(nReq).filter((x) => x.startsWith('getRequests ')), [], '치는 중인 번호는 보내지 않아요');
  await pcs.page.fill('#pin', '9024');
  await pcs.page.locator('#pin').blur();
  await pcs.page.waitForFunction(() => S.pinOk === true && !S.homePartial && S.today && !S.today.masked, null, { timeout: 8000 });
  assert.ok(!(await pcs.page.textContent('#myReqs')).includes('틀렸'), '다 넣고 칸을 떠나면 요청 목록을 불러와요');
  g.gs.getRequests = realReqs;
  // 이번 재검토 12: [내 인사 정보] → [뒤로](같은 이름으로 다시 열기) 전에 보낸 온전한 오늘 기록 답은, 그 뒤에 와도 지금 기록으로 그리지 않아요(그 사이 찍었을 수 있어요)
  assert.ok((await pcs.page.textContent('#today')).includes('퇴근'), '지금은 퇴근 시각이 보여요');
  const nOld = await pcs.page.evaluate(() => { localStorage.setItem('__slow:getHome', '4000'); loadHome(); localStorage.setItem('__slow:getHome', '9000'); return S.homeN; });
  await pcs.page.click('#myInfoBtn');
  await pcs.page.click('#joinBack'); // 같은 이름으로 다시 열어요(매장 PC라 번호 칸은 비워져요)
  await pcs.page.evaluate(() => localStorage.removeItem('__slow:getHome'));
  assert.deepEqual(await pcs.page.evaluate((n) => [S.me.name, S.homeN === n + 1, S.homeGot < n, S.today, document.getElementById('pin').value], nOld), ['칠처음', true, true, null, ''], '앞서 보낸 답이 아직 오는 중에 다시 열었어요');
  await pcs.page.waitForFunction((n) => S.homeGot >= n, nOld, { timeout: 9000 }); // 다시 열기 전에 보낸 온전한 답이 왔어요
  assert.ok(!(await pcs.page.textContent('#today')).includes('퇴근'), '다시 열기 전에 보낸 답의 시각을 지금 기록으로 그리지 않아요');
  await pcs.page.waitForFunction(() => S.homeGot === S.homeN, null, { timeout: 14000 }); // 다시 연 뒤에 보낸(번호 없는) 답이 왔어요
  assert.deepEqual([(await pcs.page.textContent('#today')).includes('퇴근'), await pcs.page.evaluate(() => [S.homePartial, S.pinOk, S.today.masked === true])], [false, [true, false, true]], '번호를 다시 넣기 전에는 가려진 기록 그대로예요');
  g.gs.punch = realPunch; g.gs.hrSave = realSave;
  assert.deepEqual(chilRows().slice(chilBefore), [], '[의심기록] 새 줄 없음');
  assert.deepEqual(pcs.errors, []);
  await pcs.page.close();

  // 가로 스크롤이 생기면 안 돼요
  for (const x of [s, far, pj, a, d, m, jn, jr]) {
    const overflow = await x.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, '가로 스크롤 ' + overflow + 'px');
  }
  const errs = [s, far, pj, nw, np, kakao, a, se, ase, d, m, tt, jn, jr, fa, fs2].flatMap((x) => x.errors);
  assert.deepEqual(errs, [], '브라우저 오류: ' + errs.join('\n'));

  await browser.close();
  srv.close();
  console.log('화면 확인 통과. 캡처:', OUT);
})().catch((e) => { console.error(e); process.exit(1); });
