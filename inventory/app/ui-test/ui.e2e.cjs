// 재고 앱 화면 끝에서 끝 시험(로컬에서만): ui/를 127.0.0.1에 띄우고(모든 답에 tauri.conf.json의 CSP 그대로) 가짜 타우리(fake-tauri.js)로
// 헤드리스 Chromium에서 경우마다(?case=…) 눌러 봐요. 나쁜 글이 글자 그대로만 보이고 CSP 위반·화면 오류가 없는지도 봐요.
// 끝 상태: 성공 0, 실패 1(그 단계와 까닭만 찍어요), Playwright 없음 2. Playwright를 설치하지 않아요(이미 깔린 것만 써요).
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.log('Playwright가 없어요. 설치하지 말고 이미 깔린 것으로 돌려 주세요');
  process.exit(2);
}

const APP = path.resolve(__dirname, '..');
const UI = path.join(APP, 'ui');
const CSP = JSON.parse(fs.readFileSync(path.join(APP, 'src-tauri', 'tauri.conf.json'), 'utf8')).app.security.csp;
const FAKE = fs.readFileSync(path.join(__dirname, 'fake-tauri.js'), 'utf8');
const SALES = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'pc', 'test', 'sales-fixture.json'), 'utf8'));
// 판매 ④ 단가표(계획 C): PC 단위 시험과 같은 지어낸 판(price-calc.json). 서울은 블록 둘(둘째는 열 줄 아래 · 월정액 99,990 ·
// 값 -2만, 그래서 조건 고르기가 두 줄), 충청은 서울 값마다 +1만. 상담 단말(갤럭시 S25 256GB)은 맞춤으로 '가상폰 A'예요.
const PRICE = (() => {
  const src = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'pc', 'test', 'price-calc.json'), 'utf8'));
  const book = JSON.parse(JSON.stringify(src.book));
  const bump = (cells, d) => Object.fromEntries(Object.entries(cells).map(([car, c]) => [car,
    Object.fromEntries(Object.entries(c).map(([t, v]) => [t, typeof v === 'number' ? v + d : v]))]));
  const seoul = book.regions['서울'];
  const b0 = seoul.blocks[0];
  seoul.blocks.push({
    head: b0.head + 10, cond: { SK: '가상요금제 (99,990)' }, fee: { SK: 99990 },
    rows: b0.rows.filter((r) => r.names.SK).map((r) => ({ row: r.row + 10, names: { SK: r.names.SK }, cells: bump({ SK: r.cells.SK }, -20000) })),
  });
  book.regions['충청'] = {
    ...JSON.parse(JSON.stringify(seoul)), tab: '시세표 충청',
    blocks: seoul.blocks.map((b) => ({ ...b, rows: b.rows.map((r) => ({ ...r, cells: bump(r.cells, 10000) })) })),
  };
  return { book, conf: { ...src.conf, matches: [{ dev: '갤럭시 S25 256GB', name: '가상폰 A' }] }, at: src.table_at };
})();
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const BAD = '<img src=x onerror=window.__gp_pwned=1>';
// 지어낸 자료의 색상 그림 번호('img-1')는 64자 번호 꼴이 아니라 Rust(와 가짜 타우리)가 거절해요. 앱 시험에서만 번호 꼴로 바꿔요.
const SNAP = JSON.parse(JSON.stringify(SALES.snap));
for (const list of Object.values(SNAP.colors || {})) {
  for (const c of list) if (c[1]) c[1] = String(c[1]).replace(/\D/g, '').repeat(64).slice(0, 64);
}
const WAITING = '로그인하는 중이에요. 같은 매장 폰이 같이 로그인하면 차례로 해서 1분까지 걸릴 수 있어요.';
// 화면 사진 폴더(마무리 점검): 있으면 shot(name)이 390×800 사진을 찍어요. 없으면 아무것도 안 해요.
const SHOTS = process.env.APP_E2E_SHOTS || '';

class StepError extends Error {}

function check(ok, why) {
  if (!ok) throw new StepError(why);
}

function serve() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const file = path.join(UI, path.normalize(rel));
    const ok = file.startsWith(UI + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile();
    res.writeHead(ok ? 200 : 404, {
      'Content-Type': ok ? TYPES[path.extname(file)] || 'application/octet-stream' : 'text/plain; charset=utf-8',
      'Content-Security-Policy': CSP,
      'Cache-Control': 'no-store',
    });
    if (ok) fs.createReadStream(file).pipe(res);
    else res.end('없어요');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function main() {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser = null;
  let step = '브라우저';
  const errors = [];
  // 2차 점검 고침(공시지원금 8자리 안내 · 물음 사이 새 자료): 틀려도 끝까지 가며 모아 두고 맨 끝(11)에서 한 번에 알려요.
  const fix2 = [];
  const check2 = (ok, why) => {
    if (!ok) fix2.push(`${step}: ${why}`);
  };
  try {
    browser = await chromium.launch();
    const context = await browser.newContext();
    await context.addInitScript(() => {
      window.__gp_csp = [];
      document.addEventListener('securitypolicyviolation', (e) => {
        window.__gp_csp.push({ directive: e.violatedDirective, blocked: e.blockedURI });
      });
    });
    await context.addInitScript(FAKE);
    // 상담 자료(판매 ①): PC 시험과 같은 지어낸 자료 묶음·관리 값을 가짜 타우리가 줘요.
    await context.addInitScript((d) => {
      window.__gp_sales = d;
    }, { snap: SNAP, admin: SALES.admin });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));

    const calls = () => page.evaluate(() => window.__calls);
    const names = async () => (await calls()).map((c) => c.name);
    const count = async (name) => (await names()).filter((n) => n === name).length;
    const visible = (id) => page.locator(`#${id}`).waitFor({ state: 'visible' });
    const button = (name, exact = true) => page.getByRole('button', { name, exact });
    const open = async (c) => {
      await page.goto(`${base}/index.html?case=${c}`);
      await page.waitForFunction(() => document.body.dataset.invReady === '1');
    };
    /** 경우가 끝날 때마다: 나쁜 글이 실행되지 않았고, CSP 위반이 없고, 화면에 나쁜 글이 요소로 들어가지 않았어요. */
    const clean = async (name) => {
      check((await page.evaluate(() => window.__gp_pwned)) === undefined, `${name}: 나쁜 글이 실행됐어요`);
      const csp = await page.evaluate(() => window.__gp_csp);
      check(csp.length === 0, `${name}: CSP 위반 ${JSON.stringify(csp)}`);
      check(await page.evaluate(() => document.querySelector('main b, main img[src="x"]') === null), `${name}: 글이 HTML로 들어갔어요`);
      check(errors.length === 0, `${name}: ${errors.join(' / ')}`);
    };
    // 손가락의 두 번 톡: 사이를 두지 않으면 두 누름의 때(timeStamp)가 반쯤은 똑같아서, dom.js dropSecondTap이 둘째를 이름표가 제 칸에 넘긴
    // 누름으로 봐요(사람은 0.1밀리초 안에 두 번 못 눌러요). 접수 결과를 못 보고 멈추던 까닭이에요.
    const TWICE = { delay: 30 };
    /** 390×800 화면 사진(APP_E2E_SHOTS가 있을 때만). */
    const shot = async (name) => {
      if (!SHOTS) return;
      const vp = page.viewportSize();
      await page.setViewportSize({ width: 390, height: 800 });
      await page.screenshot({ path: path.join(SHOTS, `app-${name}.png`) });
      await page.setViewportSize(vp);
    };
    /** 요소 글이 몇 줄로 그려졌는지(글 줄의 서로 다른 top 수). */
    const lines = (id) => page.evaluate((i) => {
      const r = document.createRange();
      r.selectNodeContents(document.getElementById(i));
      return new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size;
    }, id);
    /** 세로·가로로 화면 밖에 넘친 px. */
    const overflow = () => page.evaluate(() => {
      const e = document.scrollingElement;
      return { down: e.scrollHeight - window.innerHeight, side: e.scrollWidth - window.innerWidth };
    });
    const lastSaveBefore = (all, name) => {
      const at = all.findIndex((c) => c.name === name);
      return all.slice(0, at).filter((c) => c.name === 'inv_draft_save').pop();
    };

    step = '1. 되살리기가 먼저';
    await open('recover');
    await visible('result');
    check(await page.locator('#inv-login').isHidden(), '0단계 결과보다 로그인이 먼저 떴어요');
    await button('처음으로').click();
    await button('← 재고 앱으로').click();
    await visible('inv-login');
    check(await button('그냥 찍기(0단계 시험)').isVisible(), '로그인 화면에 [그냥 찍기(0단계 시험)]가 없어요');
    await clean(step);

    step = '1b. ⑥ 모델 코드 이름(code_name)';
    await open('codename');
    await visible('result');
    await page.locator('#naming-list article.naming[data-key="SMS942EK"]').waitFor();
    const byCode = page.locator('#units article.card[data-i="0"]');
    check((await byCode.locator('.model').textContent()) === '갤럭시 S26 코발트 바이올렛 256GB', `모델 코드 이름이 카드에 없어요: ${await byCode.locator('.model').textContent()}`);
    check((await byCode.locator('.from').textContent()) === '모델 코드' && await byCode.locator('.from').isVisible(), '모델 코드 이름의 출처가 "모델 코드"가 아니에요');
    check((await page.locator('#naming-list article.naming[data-key="SMS942EV"]').count()) === 0, '이름이 나온 모델 코드가 이름 붙이기에 남았어요');
    // code_name 칸이 없는 예전 결과의 폰은 지금처럼(처음 보는 모델, 이름 붙이기)
    check((await page.locator('#units article.card[data-i="1"] .model').textContent()) === '처음 보는 모델', 'code_name이 없는 폰의 모델 줄이 달라졌어요');
    await clean(step);

    step = '1c. 완성본: 짧은 모델 코드 · 네모 코드 이름';
    await open('matrix');
    await visible('result');
    const cardOf = (i) => page.locator(`#units article.card[data-i="${i}"]`);
    const shownOn = async (i) => `${await cardOf(i).locator('.model').textContent()} / ${await cardOf(i).locator('.from').textContent()}`;
    await page.locator('#naming-list article.naming').first().waitFor();
    check((await shownOn(0)) === '갤럭시 Z 폴드8 울트라 크림 256GB / 모델 코드', `씨앗이 있는 짧은 모델 코드의 이름이 달라요: ${await shownOn(0)}`);
    check(await cardOf(0).locator('button.fix').isVisible(), '모델 코드 이름에 [이름 고치기]가 없어요');
    check((await shownOn(1)) === '갤럭시 Z 폴드8 울트라 / 네모 코드', `네모 코드만 읽힌 박스의 이름이 달라요: ${await shownOn(1)}`);
    check(await cardOf(1).locator('button.fix').isHidden(), '적을 열쇠가 없는 네모 코드 이름에 [이름 고치기]가 보여요');
    check((await shownOn(2)) === '갤럭시 S26+ / 네모 코드', `처음 보는 짧은 모델 코드 박스의 이름이 달라요: ${await shownOn(2)}`);
    check(await cardOf(2).locator('button.fix').isHidden(), '네모 코드 이름에 [이름 고치기]가 보여요(이름 붙이기 칸에서 적어요)');
    check((await shownOn(3)) === '갤럭시 S26 블랙 256GB / 라벨 글씨', `자기 라벨 이름이 달라요: ${await shownOn(3)}`);
    // ⑤는 옮기지 않을 박스(label_doubt)에도 붙어요: 모델 코드는 그 박스 자기 번호 바코드의 것이라서요
    check((await shownOn(4)) === '갤럭시 S26 블랙 256GB / 같은 모델 박스', `label_doubt 박스에 같은 모델 코드의 이름이 안 붙었어요: ${await shownOn(4)}`);
    check((await page.locator('#sum-models').textContent()).includes('갤럭시 Z 폴드8 울트라 1대'), `모델별 요약에 네모 코드 이름이 없어요: ${await page.locator('#sum-models').textContent()}`);
    // 이름 붙이기: 처음 보는 짧은 모델 코드 하나만(네모 코드만 읽힌 박스는 열쇠가 없어요). 코드 칸이고 색상도 적어요
    check((await page.locator('#naming-list article.naming').count()) === 1, `이름 붙이기 칸이 ${await page.locator('#naming-list article.naming').count()}개예요`);
    const shortCard = page.locator('#naming-list article.naming[data-key="CZ01M"]');
    check((await shortCard.count()) === 1, '처음 보는 짧은 모델 코드의 이름 붙이기 칸이 없어요');
    check((await shortCard.locator('.key-line').textContent()).includes('갤럭시 모델 코드'), `짧은 모델 코드를 모델 코드로 보지 않았어요: ${await shortCard.locator('.key-line').textContent()}`);
    check((await shortCard.locator('.in-colour').count()) === 1, '짧은 모델 코드 칸에 색상 칸이 없어요');
    check((await shortCard.locator('button.drop').count()) === 0, '모델 코드 칸에 [숫자가 달라요]가 있어요');
    check((await shortCard.locator('.in-model').inputValue()) === '갤럭시 S26+', `네모 코드의 모델을 미리 채우지 않았어요: ${await shortCard.locator('.in-model').inputValue()}`);
    await shortCard.locator('.in-colour').fill('블랙');
    await shortCard.locator('.in-capacity').fill('256GB');
    await shortCard.locator('button.save').click();
    await page.waitForFunction(() => document.querySelectorAll('#naming-list article.naming').length === 0);
    const namedShort = (await calls()).filter((c) => c.name === 'plugin:boxscan|set_model').pop();
    check(JSON.stringify(namedShort.args) === JSON.stringify({ key: 'CZ01M', model: '갤럭시 S26+', colour: '블랙', capacity: '256GB' }), `짧은 모델 코드로 적지 않았어요: ${JSON.stringify(namedShort.args)}`);
    check((await shownOn(2)) === '갤럭시 S26+ 블랙 256GB / 이름표', `이름을 붙인 뒤의 이름이 달라요: ${await shownOn(2)}`);
    check(await cardOf(2).locator('button.fix').isVisible(), '이름표 이름에 [이름 고치기]가 없어요');
    check((await shownOn(1)) === '갤럭시 Z 폴드8 울트라 / 네모 코드', `다른 박스의 이름이 바뀌었어요: ${await shownOn(1)}`);
    await clean(step);

    step = '1d. 후속 검토 P1: 옮기지 않을 박스의 색 없는 이름 → 상품 바코드 칸';
    await open('doubtcolour');
    await visible('result');
    await cardOf(1).locator('.model').waitFor();
    check((await shownOn(0)) === '갤럭시 S25 네이비 256GB / 라벨 글씨', `자기 라벨 이름이 달라요: ${await shownOn(0)}`);
    // 색이 둘일 수 있는 모델 코드라서 같은 모델 코드 박스에서 옮긴 이름에는 색이 없어요
    check((await shownOn(1)) === '갤럭시 S25 256GB / 같은 모델 박스', `label_doubt 박스의 이름이 달라요: ${await shownOn(1)}`);
    // 그 박스의 처음 보는 상품 바코드 칸이 있어야 색을 적을 수 있어요(완성본 전에는 이름이 없어서 칸이 있던 박스예요). 사진과 맞을 때만 저장하는 칸이에요
    const doubtCard = page.locator('#naming-list article.naming[data-key="8800000000022"]');
    check((await doubtCard.count()) === 1, `옮기지 않을 박스의 상품 바코드 칸이 ${await doubtCard.count()}개예요`);
    check((await page.locator('#naming-list article.naming').count()) === 1, `이름 붙이기 칸이 ${await page.locator('#naming-list article.naming').count()}개예요`);
    check((await doubtCard.locator('.in-colour').count()) === 1, '상품 바코드 칸에 색상 칸이 없어요');
    check((await doubtCard.locator('button.drop').count()) === 1, '상품 바코드 칸에 [숫자가 달라요]가 없어요');
    await doubtCard.locator('.in-model').fill('갤럭시 S25');
    await doubtCard.locator('.in-colour').fill('아이스블루');
    await doubtCard.locator('.in-capacity').fill('256GB');
    await doubtCard.locator('button.save').click();
    await page.waitForFunction(() => document.querySelectorAll('#naming-list article.naming').length === 0);
    check((await shownOn(1)) === '갤럭시 S25 아이스블루 256GB / 이름표', `색을 적은 뒤의 이름이 달라요: ${await shownOn(1)}`);
    check((await shownOn(0)) === '갤럭시 S25 네이비 256GB / 라벨 글씨', `다른 박스의 이름이 바뀌었어요: ${await shownOn(0)}`);
    await clean(step);

    step = '2. 로그인';
    await open('login');
    await visible('inv-login');
    const loginBox = page.locator('#inv-login');
    await loginBox.getByLabel('이름', { exact: true }).fill('김시험');
    const pin = loginBox.getByLabel('비밀번호', { exact: true });
    await pin.fill('0420');
    await button('로그인').click();
    await page.getByText(WAITING).waitFor();
    check(await button('로그인').isDisabled(), '기다리는 동안 [로그인]이 막히지 않았어요');
    await page.getByText('이름이나 비밀번호가 맞지 않아요').waitFor({ timeout: 5000 });
    check((await pin.inputValue()) === '', '틀린 뒤 비밀번호 칸이 비지 않았어요');
    check(await button('로그인').isEnabled(), '틀린 뒤 [로그인]이 다시 열리지 않았어요');
    await page.waitForTimeout(500);
    check((await count('inv_login')) === 1, '로그인을 저절로 다시 보냈어요');
    await clean(step);

    step = '2b. 비밀번호 칸에서 엔터 두 번 → 로그인 한 번';
    await open('login');
    await visible('inv-login');
    await page.locator('#inv-login').getByLabel('이름', { exact: true }).fill('김시험');
    // 이름 칸의 엔터(폰 자판의 [다음])는 비밀번호 칸으로 가기만 해요. 비밀번호 칸이 따로 <form>에 있어서 자판이 스스로는 못 찾아요.
    await page.locator('#login-name').press('Enter');
    check(await page.evaluate(() => document.activeElement.id) === 'login-pin', '이름 칸의 엔터로 비밀번호 칸에 가지 않았어요');
    check((await count('inv_login')) === 0, '이름 칸의 엔터가 로그인을 보냈어요');
    await page.locator('#login-pin').fill('0420');
    await page.locator('#login-pin').press('Enter');
    await page.locator('#login-pin').press('Enter');
    await page.getByText('이름이나 비밀번호가 맞지 않아요').waitFor({ timeout: 5000 });
    await page.waitForTimeout(2500);
    check((await count('inv_login')) === 1, `엔터 두 번에 로그인을 ${await count('inv_login')}번 보냈어요`);
    await clean(step);

    step = '2c. 앱의 글이 5초 넘게 안 켜지면 안내를 보이고, 늦게라도 켜지면 지워요(old-webview.js)';
    {
      const note = page.locator('#old-webview');
      let start = null;
      await page.route('**/inv/main.js', async (route) => {
        await new Promise((r) => { start = r; });
        await route.fallback();
      });
      await page.goto(`${base}/index.html?case=home`, { waitUntil: 'commit' });
      await note.waitFor({ state: 'attached' });
      check(await note.isHidden(), '앱을 켜자마자 안내가 보여요');
      await note.waitFor({ state: 'visible', timeout: 10000 });
      check(await page.evaluate(() => document.body.innerText.trim() === document.getElementById('old-webview').textContent), '안내 말고 다른 것도 보여요');
      start();
      await visible('inv-home');
      check(await note.isHidden(), '앱이 켜졌는데 안내가 남았어요');
      await page.unroute('**/inv/main.js');
      await clean(step);
    }

    step = '3. 첫 화면';
    await open('home');
    await visible('inv-home');
    check((await page.locator('#home-work').textContent()) === BAD, 'work_line이 글자 그대로가 아니에요');
    await button('⚠ 보내기 대기 2건').waitFor();
    await clean(step);

    step = '3a. 첫 화면 한 화면(390×800)';
    const wide0 = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 800 });
    await open('home');
    await visible('inv-home');
    let over = await overflow();
    check(over.down <= 0 && over.side <= 0, `390×800 첫 화면이 넘쳐요: ${JSON.stringify(over)}`);
    const boxOf = (id) => page.locator(`#${id}`).boundingBox();
    const bAct = await boxOf('btn-act');
    const bIntake = await boxOf('btn-intake');
    const bMoves = await boxOf('btn-moves');
    const bLookup = await boxOf('btn-lookup');
    const bTodo = await boxOf('btn-home-moves');
    check(bTodo.y + bTodo.height <= bAct.y, '할 일 띠가 [찍어서 처리]보다 위가 아니에요');
    check(bAct.y + bAct.height <= bIntake.y, '[찍어서 처리]가 타일보다 위가 아니에요');
    check(Math.abs(bIntake.y - bMoves.y) < 1 && bIntake.x < bMoves.x, `타일이 2열이 아니에요: ${JSON.stringify([bIntake, bMoves])}`);
    check(bLookup.y > bIntake.y, '번호 찾기 타일이 아래 줄이 아니에요');
    check((await button('설정').isVisible()) && (await button('최근 입고').isVisible()), '작은 줄에 [설정]·[최근 입고]가 없어요');
    check(await page.locator('#home-doing').isHidden(), '하던 일이 없는데 칸이 보여요');
    check((await page.locator('#inv-home').getByRole('button', { name: '그냥 찍기(0단계 시험)' }).count()) === 0, '첫 화면에 0단계 단추가 남았어요');
    await shot('home');
    // 긴 매장 이름 · 보내기 대기 120건 · 하던 일 셋에도 가로로 밀리지 않고 띠 글이 한 줄이에요
    await open('longname');
    await visible('inv-home');
    await page.locator('#home-doing').getByText('입고 초안 12대').waitFor();
    over = await overflow();
    check(over.side <= 0, `긴 이름에 화면이 옆으로 ${over.side}px 밀려요`);
    for (const id of ['home-work', 'btn-home-moves']) check((await lines(id)) === 1, `${id} 글이 한 줄이 아니에요(${await lines(id)}줄)`);
    check((await page.locator('#btn-outbox').textContent()) === '⚠ 보내기 대기 120건', `큰 수 글: ${await page.locator('#btn-outbox').textContent()}`);
    // 글자 폭은 폰의 글꼴마다 달라요: ⚠와 세 자리 건수가 겹치면 두 줄까지는 돼요. 셋째 줄이 되거나 잘리면 안 돼요(HANDAPP-13).
    const cut3a = await page.locator('#btn-outbox').evaluate((e) => [e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight]);
    check((await lines('btn-outbox')) <= 2 && cut3a.every((n) => n <= 0), `btn-outbox 글이 세 줄이거나 잘려요(${await lines('btn-outbox')}줄, ${cut3a})`);
    await shot('home-longname');
    await page.setViewportSize(wide0);
    await clean(step);

    step = '3b. 열쇠가 없어지면(401) 로그인 화면으로 · 0단계 화면은 그대로';
    // 까닭을 말해요(APPSTOCK-10): 말없이 로그인 화면만 나오면 앱이 고장 난 줄 알아요. 적던 접수가 없으면 지워졌다는 말은 없어요.
    const loginMsg = () => page.locator('#login-msg').evaluate((el) => (el.hidden ? '' : el.textContent));
    const outOnly = '로그인이 끝났어요. 다시 로그인해 주세요. 찍던 목록과 보내기 대기는 남아 있어요.';
    await page.evaluate(() => window.__emit('inv://changed', window.__fakeStatus({ signed_in: false })));
    await visible('inv-login');
    check((await loginMsg()) === outOnly, `열쇠가 없어진 뒤 로그인 화면의 글: '${await loginMsg()}'`);
    await shot('login-out');
    await open('home');
    await visible('inv-home');
    await button('설정').click();
    await visible('inv-settings');
    await button('그냥 찍기(0단계 시험)').click();
    await visible('home');
    await page.evaluate(() => window.__emit('inv://changed', window.__fakeStatus({ signed_in: false })));
    await page.waitForTimeout(300);
    check(await page.locator('#home').isVisible(), '0단계 화면에서 로그인 화면으로 끌려갔어요');
    // 0단계 화면에 있는 동안 끝났으면 재고 앱으로 돌아올 때 말해요.
    await page.evaluate(() => { window.__fake.inv_status = () => window.__fakeStatus({ signed_in: false }); });
    await page.locator('#btn-inv-back').click();
    await visible('inv-login');
    check((await loginMsg()) === outOnly, `0단계 화면에서 돌아온 로그인 화면의 글: '${await loginMsg()}'`);
    // 로그인을 보내는 중에 0단계 화면을 다녀와도 '로그인하는 중' 글을 덮지 않아요.
    await page.evaluate(() => { window.__fake.inv_login = () => new Promise(() => {}); });
    await page.locator('#login-name').fill('김시험');
    await page.locator('#login-pin').fill('0420');
    await button('로그인').click();
    await button('그냥 찍기(0단계 시험)').click();
    await visible('home');
    await page.locator('#btn-inv-back').click();
    await visible('inv-login');
    check((await loginMsg()).startsWith('로그인하는 중이에요'), `로그인을 보내는 중에 0단계 화면을 다녀온 뒤의 글: '${await loginMsg()}'`);
    // 처음 켤 때(로그인한 적 없음)와 손으로 [로그아웃]한 뒤에는 아무 글도 없어요. 앞 사람 이름도 칸에 남기지 않아요.
    await open('login');
    await visible('inv-login');
    const goneAgain = () => page.evaluate(() => window.__emit('inv://changed', window.__fakeStatus({ signed_in: false })));
    await goneAgain();
    check((await loginMsg()) === '', `처음 켠 로그인 화면의 글: '${await loginMsg()}'`);
    await page.evaluate(() => {
      const f = window.__fake;
      const as = (o) => { f.inv_status = () => window.__fakeStatus(o); };
      f.inv_login = () => { as({}); return { state: 'ok', me: window.__fakeStatus().me }; };
      f.inv_logout = () => { as({ signed_in: false }); return null; };
    });
    await page.locator('#login-name').fill('김시험');
    await page.locator('#login-pin').fill('0420');
    await button('로그인').click();
    await visible('inv-home');
    await button('설정').click();
    await visible('inv-settings');
    await button('로그아웃').click();
    await visible('inv-login');
    await goneAgain();
    check((await loginMsg()) === '', `손으로 로그아웃한 뒤 로그인 화면의 글: '${await loginMsg()}'`);
    check((await page.locator('#login-name').inputValue()) === '', `손으로 로그아웃한 뒤 앞 사람 이름이 남았어요: ${await page.locator('#login-name').inputValue()}`);
    await button('그냥 찍기(0단계 시험)').click();
    await visible('home');
    await page.locator('#btn-inv-back').click();
    await visible('inv-login');
    check((await loginMsg()) === '', `로그아웃하고 0단계 화면을 다녀온 로그인 화면의 글: '${await loginMsg()}'`);
    await clean(step);

    step = '3c. 폰 뒤로 가기·[처음]은 처리 초안을 남겨요';
    await open('home');
    await visible('inv-home');
    await button('찍어서 처리').click();
    await visible('inv-act');
    await page.locator('#act-rows article.act-row').first().waitFor();
    await page.goBack();
    await visible('inv-home');
    const doingBox = page.locator('#home-doing');
    await doingBox.getByText('처리 2대').waitFor();
    check((await page.evaluate(() => window.__fakeState.act.units.length)) === 2, '뒤로 가기가 처리 초안을 지웠어요');
    await doingBox.getByRole('button', { name: '이어 하기', exact: true }).click();
    await visible('inv-act');
    await page.locator('#act-rows article.act-row').first().waitFor();
    const resumed = (await calls()).filter((c) => c.name === 'inv_look').pop();
    check(resumed && resumed.args.units.length === 2, `이어 한 처리의 번호: ${resumed && JSON.stringify(resumed.args.units)}`);
    await shot('act');
    await page.locator('#inv-act .bar').getByRole('button', { name: '처음', exact: true }).click();
    await visible('inv-home');
    await doingBox.getByText('처리 2대').waitFor();
    // 하던 처리가 있으면 큰 [찍어서 처리]가 초안을 말없이 지우지 않고 먼저 물어요(마지막 점검). [이어서 하기]는 찍기 없이 그 초안을 열어요.
    const actScans = async () => (await calls()).filter((c) => c.name === 'inv_act_begin_scan').length;
    const actScans0 = await actScans();
    await button('찍어서 처리').click();
    const keepSheet = page.locator('#confirm-sheet');
    await keepSheet.waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === '하던 처리 2대가 있어요. 지우고 새로 찍을까요?', `물음 글: ${await page.locator('#confirm-text').textContent()}`);
    await keepSheet.getByRole('button', { name: '이어서 하기', exact: true }).click();
    await visible('inv-act');
    await page.locator('#act-rows article.act-row').first().waitFor();
    check((await actScans()) === actScans0, '[이어서 하기]가 새로 찍기를 열었어요');
    check((await page.evaluate(() => window.__fakeState.act.units.length)) === 2, '[이어서 하기]가 하던 처리를 지웠어요');
    await page.locator('#inv-act .bar').getByRole('button', { name: '처음', exact: true }).click();
    await visible('inv-home');
    // [새로 찍기]면 새 초안으로 찍어요. 물음 단추 글은 원래대로(확인·취소) 돌아와요.
    await button('찍어서 처리').click();
    await keepSheet.getByRole('button', { name: '새로 찍기', exact: true }).click();
    await visible('inv-act');
    await page.locator('#act-rows article.act-row').first().waitFor();
    check((await actScans()) === actScans0 + 1, '[새로 찍기]가 찍기를 열지 않았어요');
    check((await page.locator('#btn-confirm-ok').textContent()) === '확인' && (await page.locator('#btn-confirm-cancel').textContent()) === '취소',
      '물음 단추 글이 원래대로 돌아오지 않았어요');
    await page.locator('#inv-act .bar').getByRole('button', { name: '처음', exact: true }).click();
    await visible('inv-home');
    // 첫 화면에서 뒤로 가기 기록이 남지 않아요(한 칸만): 다시 열고 [처음] 뒤 기록 길이가 처음과 같아요
    const len0 = await page.evaluate(() => history.length);
    await button('모델 찾기').click();
    await visible('inv-stock');
    await button('처음').click();
    await visible('inv-home');
    await page.waitForFunction(() => !history.state);
    check((await page.evaluate(() => history.length)) <= len0 + 1, '화면을 열 때마다 기록이 쌓여요');
    await clean(step);

    step = '3d. 시트를 연 채 뒤로 가기 → 시트가 닫히고 첫 화면';
    await open('act-shared');
    await visible('inv-home');
    await button('찍어서 처리').click();
    await visible('inv-act');
    await page.locator('#act-rows article.act-row[data-group="stock_here"]').getByRole('button', { name: '이름 넣고 처리', exact: true }).click();
    await page.locator('#person-sheet').waitFor({ state: 'visible' });
    await page.goBack();
    await visible('inv-home');
    await page.locator('#person-sheet').waitFor({ state: 'hidden' });
    check((await count('inv_login')) === 0, '시트를 닫았는데 로그인했어요');
    await clean(step);
    // 첫 화면에서 연 시트도 같아요(APPSTOCK-11): 앱을 나가지 않고 시트만 닫혀요.
    {
      const personSheet = page.locator('#person-sheet');
      await open('shared');
      await visible('inv-home');
      const here = page.url();
      await button('입고').click();
      await personSheet.waitFor({ state: 'visible' });
      await page.goBack();
      await page.waitForTimeout(300);
      check(page.url() === here, `이름·비밀번호 시트에서 뒤로 가기를 눌렀더니 앱을 나갔어요: ${page.url()}`);
      check(await personSheet.isHidden() && await page.locator('#inv-home').isVisible(), '이름·비밀번호 시트에서 뒤로 가기를 눌렀는데 시트가 안 닫혔거나 첫 화면이 아니에요');
      check((await count('inv_login')) === 0, '시트를 닫았는데 로그인했어요');
      // [취소]로 닫은 뒤에도 뒤로 가기는 첫 화면에 있고, 다음 화면에서는 전처럼 한 번에 첫 화면으로 와요.
      await button('입고').click();
      await personSheet.waitFor({ state: 'visible' });
      await page.locator('#btn-person-cancel').click();
      await personSheet.waitFor({ state: 'hidden' });
      await button('입고').click();
      await personSheet.waitFor({ state: 'visible' });
      await page.locator('#person-name').fill('김시험');
      await page.locator('#person-pin').fill('0420');
      await page.locator('#btn-person-ok').click();
      await visible('inv-intake1');
      await page.goBack();
      await visible('inv-home');
      await page.waitForTimeout(300);
      check(page.url() === here && await page.evaluate(() => !history.state), `입고에서 돌아온 첫 화면에 기록이 남았어요: ${await page.evaluate(() => JSON.stringify(history.state))}`);
      await clean(step);
      // [찍어서 처리]의 '하던 처리 n대가 있어요' 물음: 뒤로 가기는 [이어서 하기]와 같아요(안내서·act.js의 글대로).
      await open('home');
      await visible('inv-home');
      const there = page.url();
      await button('찍어서 처리').click();
      await visible('inv-act');
      await page.locator('#act-rows article.act-row').first().waitFor();
      await page.goBack();
      await visible('inv-home');
      const scansBefore = await count('plugin:boxscan|scan_live');
      await button('찍어서 처리').click();
      await page.locator('#confirm-text').getByText('하던 처리 2대가 있어요').waitFor();
      await page.goBack();
      await page.waitForTimeout(300);
      check(page.url() === there, `'하던 처리' 물음에서 뒤로 가기를 눌렀더니 앱을 나갔어요: ${page.url()}`);
      await visible('inv-act');
      await page.locator('#act-rows article.act-row').first().waitFor();
      check(await page.locator('#confirm-sheet').isHidden(), '뒤로 가기를 눌렀는데 물음이 남았어요');
      check((await count('plugin:boxscan|scan_live')) === scansBefore && (await page.evaluate(() => window.__fakeState.act.units.length)) === 2, '뒤로 가기를 눌렀는데 하던 처리를 지우거나 새로 찍었어요');
      await page.goBack();
      await visible('inv-home');
      await clean(step);
    }

    step = '3e. 두 번 톡의 둘째 톡이 닫힌 시트 · 바뀐 화면 뒤의 단추와 새로 뜬 시트 · 움직인 화면의 단추를 누르지 않아요(HANDAPP-9 · HANDAPP-2)';
    {
      // second_tap_falls_nowhere: 손가락 화면(360×640)에서 같은 자리를 0.15초 사이로 두 번 톡 해요. 첫 톡에 시트가 닫히거나 화면이 바뀌면
      // 둘째 톡이 그 자리의 [더 찍기] · [찍기] · [등록 단계로]를 눌러, 결과 글을 못 본 채 카메라가 열리거나 단계를 건너뛰었어요.
      const touch = await browser.newContext({ viewport: { width: 360, height: 640 }, hasTouch: true });
      await touch.addInitScript(FAKE);
      await touch.addInitScript((d) => { window.__gp_sales = d; }, { snap: SNAP, admin: SALES.admin });
      const hand = await touch.newPage();
      hand.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
      const start = async (c) => {
        await hand.goto(`${base}/index.html?case=${c}`);
        await hand.waitForFunction(() => document.body.dataset.invReady === '1');
        await hand.locator('#inv-home').waitFor();
      };
      const times = (name) => hand.evaluate((n) => window.__calls.filter((c) => c.name === n).length, name);
      const on = () => hand.evaluate(() => [...document.querySelectorAll('main')].find((m) => !m.hidden).id);
      const press = (name) => hand.getByRole('button', { name, exact: true });
      const middle = async (loc, side = 0.5, high = 0.5) => {
        await loc.waitFor();
        // 아래 띠에 가리지 않게 가운데로(띠 · 시트의 단추는 늘 제자리예요).
        await loc.evaluate((e) => { if (!e.closest('.bar, .sheet')) e.scrollIntoView({ block: 'center' }); });
        const r = await loc.boundingBox();
        return [r.x + r.width * side, r.y + r.height * high];
      };
      // 둘째 톡은 `down`px 아래에 닿아요(손가락은 조금씩 비켜나요). 둘째 톡의 자리를 돌려줘요.
      const tapTwice = async (loc, side, high, down = 0) => {
        const [x, y] = await middle(loc, side, high);
        await hand.touchscreen.tap(x, y);
        await hand.waitForTimeout(150);
        await hand.touchscreen.tap(x, y + down);
        await hand.waitForTimeout(500);
        return [x, y + down];
      };
      // 처리의 [확인]: 그 아래는 [더 찍기]예요.
      await start('act');
      await press('찍어서 처리').tap();
      const sold = hand.locator('#act-rows article.act-row[data-group="stock_here"]');
      await sold.waitFor();
      const lives = await times('plugin:boxscan|scan_live');
      // 그대로 있으면서 글만 바뀌는 단추([번호 ▴] ↔ [번호 ▾])는 두 번 다 눌려요.
      const nums = sold.locator('button.act-toggle');
      await nums.evaluate((b) => { window.__hits = 0; b.addEventListener('click', () => { window.__hits += 1; }); });
      await tapTwice(nums);
      check((await hand.evaluate(() => window.__hits)) === 2 && (await nums.getAttribute('aria-expanded')) === 'true', '그대로 있는 [번호 ▴]를 빨리 두 번 눌렀는데 둘째 누름이 막혔어요');
      await sold.getByRole('button', { name: '판매(개통)', exact: true }).tap();
      await tapTwice(hand.locator('#btn-confirm-ok'));
      check((await times('plugin:boxscan|scan_live')) === lives, '처리의 [확인]을 두 번 톡 했더니 카메라가 열렸어요');
      check(await sold.getByText('판매(개통) 1대 했어요').isVisible() && (await times('inv_act')) === 1, `처리의 [확인]을 두 번 톡 한 뒤의 줄: ${await sold.textContent()}`);
      // 첫 화면의 [재고조사]: 그 자리는 재고조사 화면의 [찍기]예요. 조금 뒤의 톡은 전처럼 찍어요.
      // 글꼴마다 두 단추의 자리가 조금 달라서 재서 맞춰요: 화면 가운데가 [찍기]의 자리인 세로에서 [재고조사]를 가운데에 둬요.
      await start('home');
      const tile = press('재고조사');
      await tile.tap();
      await hand.locator('#inv-stocktake').waitFor();
      await hand.setViewportSize({ width: 360, height: Math.round((await middle(press('찍기')))[1] * 2) });
      await start('home');
      await hand.evaluate(() => {
        Object.assign(document.getElementById('inv-home').style, { paddingTop: '400px', paddingBottom: '400px' });
        document.documentElement.style.scrollPaddingBottom = '0'; // 아래 띠 몫의 여백까지 빼고 가운데를 잡으면 두 단추의 자리가 어긋나요
      });
      const [tx, ty] = await middle(tile);
      await tapTwice(tile);
      check((await on()) === 'inv-stocktake' && (await times('inv_stocktake_new')) === 0 && (await times('plugin:boxscan|scan_live')) === 0,
        `[재고조사]를 두 번 톡 했더니 새 조사를 시작했어요: ${await on()} · ${await times('inv_stocktake_new')}번`);
      await hand.evaluate(() => { window.__fakeState.nextScan = ['0000021', '0000022', '0000023'].map((number) => ({ number })); });
      await hand.touchscreen.tap(tx, ty);
      await hand.locator('#stocktake-count').getByText('찍은 수 3').waitFor({ timeout: 3000 }).catch(() => {});
      check((await times('inv_stocktake_new')) === 1, '화면이 바뀌고 한참 뒤에 같은 자리를 톡 했는데 막혔어요');
      // 찍은 목록의 [빼기]: 한 줄이 빠지면 그 자리에 다음 폰의 [빼기]가 올라와요. 두 번 톡 해도 한 대만 빠져요.
      // ('뺐어요' 줄이 이미 있고 화면이 밀리지 않을 때예요: 한 대는 먼저 빼고, 세로로 긴 화면에서 봐요.)
      await hand.setViewportSize({ width: 360, height: 900 });
      const takeOut = hand.locator('#stocktake-list li').first().getByRole('button', { name: '빼기', exact: true });
      await takeOut.tap();
      await hand.locator('#stocktake-count').getByText('찍은 수 2').waitFor();
      await hand.waitForTimeout(500);
      await hand.evaluate(() => { window.__hits = 0; window.addEventListener('click', (e) => { window.__hits += e.target.textContent === '빼기' ? 1 : 0; }, true); });
      await tapTwice(takeOut);
      check((await hand.evaluate(() => window.__hits)) === 2, '뺀 자리에 다음 폰의 [빼기]가 올라오지 않아서 시험이 되지 않아요');
      check((await times('inv_stocktake_remove')) === 2 && (await hand.locator('#stocktake-count').textContent()) === '찍은 수 1',
        `[빼기]를 두 번 톡 했더니 ${(await times('inv_stocktake_remove')) - 1}대가 빠졌어요`);
      await hand.setViewportSize({ width: 360, height: 640 });
      // 입고: [2/3으로]와 [이 폰 빼기]의 [확인] 아래는 [등록 단계로]예요.
      await start('intake');
      await press('입고').tap();
      await hand.locator('#in-supplier').selectOption('4');
      await hand.locator('#in-declared').fill('2');
      await press('찍기').tap();
      await hand.locator('#inv-intake2').waitFor();
      await press('← 1/3으로').tap();
      await tapTwice(press('2/3으로'));
      check((await on()) === 'inv-intake2', `[2/3으로]를 두 번 톡 했더니 ${await on()}이 열렸어요`);
      await hand.locator('#intake-phones article.card').filter({ hasText: 'TESTSN0001' }).getByRole('button', { name: '이 폰 빼기', exact: true }).tap();
      await tapTwice(hand.locator('#btn-confirm-ok'));
      check((await on()) === 'inv-intake2' && (await hand.locator('#intake-phones article.card').count()) === 1, `[이 폰 빼기]의 [확인]을 두 번 톡 했더니 ${await on()}이 열렸어요`);
      // 막지 않는 것: 그대로 있는 것을 빨리 두 번 누르기(접었다 펴기), 이름표를 눌러 고르기, 바뀐 화면의 다른 자리를 바로 누르기.
      const kept = hand.locator('#intake-phones article.card').filter({ hasText: '0000001' });
      const fold = kept.locator('details.tech');
      await fold.evaluate((d) => { window.__folds = 0; d.addEventListener('toggle', () => { window.__folds += 1; }); });
      await tapTwice(fold.locator('summary'));
      check((await hand.evaluate(() => window.__folds)) >= 1 && !(await fold.evaluate((d) => d.open)), '그대로 있는 줄을 빨리 두 번 눌렀는데 둘째 누름이 막혔어요');
      await kept.locator('label.pick').tap();
      check(await kept.locator('.pick-box').isChecked(), '이름표(고르기)를 눌렀는데 칸이 안 켜졌어요');
      const [nx, ny] = await middle(press('등록 단계로'));
      await hand.touchscreen.tap(nx, ny);
      await hand.locator('#inv-intake3').waitFor();
      const back = await middle(press('← 2/3으로'));
      check(Math.hypot(back[0] - nx, back[1] - ny) > 60, `다른 자리가 아니라서 시험이 되지 않아요: ${[nx, ny]} → ${back}`);
      await hand.touchscreen.tap(back[0], back[1]);
      await hand.waitForTimeout(300);
      check((await on()) === 'inv-intake2', '화면이 바뀐 바로 뒤에 다른 자리를 눌렀는데 막혔어요');
      // new_sheet_over_button: 새로 뜬 시트가 누른 단추를 덮을 때도 같아요. 누른 단추가 시트 뒤에 그대로 있어서 둘째 톡이 그 위의 [취소] · 최근 이름 ·
      // [바꾸기]를 눌렀어요: 시트가 뜨자마자 닫혀 단추가 고장 난 것처럼 보이거나, 읽지도 않은 물음에 답했어요. 조금 뒤에 따로 누르는 것은 전과 같아요.
      const sheetOver = ([x, y]) => hand.evaluate(([a, b]) => !!document.elementFromPoint(a, b).closest('.sheet button, #person-recent'), [x, y]);
      const nameSheet = () => hand.evaluate(() => JSON.stringify([!document.getElementById('person-sheet').hidden, document.getElementById('person-name').value, document.getElementById('person-msg').textContent]));
      const fresh = JSON.stringify([true, '', '']);
      const recentNames = (list) => hand.evaluate((l) => {
        const real = window.__fake.inv_status;
        window.__fake.inv_status = () => ({ ...real(), recent_names: l });
        window.__emit('inv://changed', window.__fake.inv_status());
      }, list);
      const five = ['김시험', '이시험', '박시험', '최시험', '정시험'];
      for (const id of ['btn-moves', 'btn-home-moves']) {
        await start('shared');
        await recentNames(five);
        const at = await tapTwice(hand.locator(`#${id}`));
        check((await nameSheet()) === fresh, `공용 폰의 [받을 이동](#${id})을 두 번 톡 한 뒤의 이름 시트(떠 있음 · 이름 칸 · 글): ${await nameSheet()}`);
        check(await sheetOver(at), `#${id} 위에 시트의 단추가 오지 않아서 시험이 되지 않아요`);
      }
      await hand.locator('#btn-person-cancel').tap();
      check(await hand.locator('#person-sheet').isHidden(), '시트가 뜨고 한참 뒤에 [취소]를 눌렀는데 막혔어요');
      // 3/3의 [등록]: 입고를 시작한 지 2시간이 지나 이름을 다시 물을 때예요. 단추의 오른쪽은 시트의 [취소] 자리예요.
      await start('shared');
      await recentNames(five.slice(0, 3));
      await press('입고').tap();
      await hand.locator('#person-name').fill('김시험');
      await hand.locator('#person-pin').fill('0420');
      await hand.waitForTimeout(500);
      await hand.locator('#btn-person-ok').tap();
      await hand.locator('#inv-intake1').waitFor();
      await hand.locator('#in-supplier').selectOption('5');
      await hand.locator('#in-declared').fill('2');
      await press('찍기').tap();
      await hand.locator('#inv-intake2').waitFor();
      await hand.waitForTimeout(500); // [찍기]와 같은 자리라 바로 누르면 두 번 톡이에요
      await press('등록 단계로').tap();
      await hand.locator('#inv-intake3').waitFor();
      const again = await tapTwice(press('등록'), 0.75);
      check((await nameSheet()) === fresh, `3/3의 [등록]을 두 번 톡 한 뒤의 이름 시트(떠 있음 · 이름 칸 · 글): ${await nameSheet()}`);
      check(await sheetOver(again), '[등록] 위에 시트의 단추가 오지 않아서 시험이 되지 않아요');
      // 1/3의 통신사 물음: 아래 띠의 [2/3으로] · [찍기] 위에 [그대로 두기] · [바꾸기]가 떠요.
      const asking = () => hand.evaluate(() => JSON.stringify([!document.getElementById('confirm-sheet').hidden, ...window.__fakeState.draft.phones.map((p) => p.carrier)]));
      await start('intake');
      await press('입고').tap();
      await hand.locator('#in-supplier').selectOption('4');
      await hand.locator('#in-declared').fill('2');
      await press('찍기').tap();
      await hand.locator('#inv-intake2').waitFor();
      for (const [go, from, to] of [['2/3으로', 'SKT', 'KT'], ['찍기', 'KT', '자급제']]) {
        const shotsAgo = await times('plugin:boxscan|scan_live');
        await press('← 1/3으로').tap();
        await hand.locator('#inv-intake1').waitFor();
        await hand.locator('#in-carrier').selectOption(to);
        const at = await tapTwice(press(go));
        check((await asking()) === JSON.stringify([true, from, from]) && (await on()) === 'inv-intake1' && (await times('plugin:boxscan|scan_live')) === shotsAgo,
          `[${go}]를 두 번 톡 했더니 통신사 물음에 읽기도 전에 답했어요(물음 · 폰의 통신사): ${await asking()} · ${await on()}`);
        check(await sheetOver(at), `[${go}] 위에 시트의 단추가 오지 않아서 시험이 되지 않아요`);
        await hand.locator('#btn-confirm-ok').tap();
        await hand.locator('#inv-intake2').waitFor({ timeout: 3000 }).catch(() => {});
        check((await asking()) === JSON.stringify([false, to, to]) && (await on()) === 'inv-intake2', `한참 뒤에 [바꾸기]를 눌렀는데 막혔어요: ${await asking()} · ${await on()}`);
      }
      // moved_off_finger: 2/3의 단추는 아래 띠가 아니라 화면 흐름 안에 있어서, 안 된 까닭을 화면 가운데로 옮기면(HANDAPP-2) 누른 단추가 손가락 밑에서
      // 비켜나요. 이어서 누른 톡이 그 자리에 온 아래 줄의 [막힌 번호 빼기] · [더 찍기]를 눌러, 묻지도 않고 막힌 폰이 빠지거나 카메라가 열렸어요.
      const aimed = () => hand.evaluate(() => window.__aim); // 마지막 톡이 닿은 단추(거르기 전에 봐요)
      const said = () => hand.locator('#intake2-msg').textContent();
      /**
       * 넣은 대수 `declared`로 2/3까지 가서, 글이 화면 가운데로 오면 화면이 `up`px 올라가는 세로로 맞춰요. `up`이 없으면 [← 1/3으로]의 자리에
       * [통신사 바꾸기]가 오는 만큼이에요(글꼴마다 글의 자리가 조금 달라서 재서 맞춰요). 가운데는 아래 띠 자리(scroll-padding)를 뺀 곳의 가운데예요.
       */
      const toStep2 = async (declared, up) => {
        await hand.setViewportSize({ width: 360, height: 800 });
        await start('intake');
        await press('입고').tap();
        await hand.locator('#in-supplier').selectOption('4');
        await hand.locator('#in-declared').fill(declared);
        await press('찍기').tap();
        await hand.locator('#inv-intake2').waitFor();
        await hand.waitForTimeout(500); // 검사의 답까지 그려진 뒤에 눌러요
        const [mid, apart, below] = await hand.evaluate(() => {
          window.addEventListener('click', (e) => { window.__aim = (e.target.closest('button') || {}).id; }, true);
          const middleOf = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return window.scrollY + r.top + r.height / 2; };
          const m = document.getElementById('intake2-msg');
          m.textContent = '가';
          m.hidden = false;
          const at = middleOf('intake2-msg');
          m.hidden = true;
          return [at, middleOf('btn-carrier-set') - middleOf('btn-back-1'), parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0];
        });
        await hand.setViewportSize({ width: 360, height: Math.round((mid - (up || apart)) * 2 + below) });
      };
      // 글이 이미 보이면 화면을 그대로 둬요: 손가락이 조금 비켜나도, 한참 뒤에 다시 눌러도 같은 단추예요.
      for (const up of [63, 22]) {
        for (const [name, id] of [['통신사 바꾸기', 'btn-carrier-set'], ['불량', 'btn-defect']]) {
          await toStep2('2', up);
          const shotsAgo = await times('plugin:boxscan|scan_live');
          const why = `폰을 안 고르고 [${name}] 단추를 두 번 톡(글을 가운데로 옮기면 ${up}px 올라가는 화면)`;
          const at = await tapTwice(press(name), 0.5, 0.25, 26);
          for (const when of ['', ' 하고 한참 뒤에 다시 톡']) {
            if (when) {
              await hand.touchscreen.tap(at[0], at[1]);
              await hand.waitForTimeout(300);
            }
            check((await hand.evaluate(() => window.__fakeState.draft.phones.length)) === 2, `${why}${when} 했더니 묻지도 않고 막힌 폰이 빠졌어요`);
            check((await times('plugin:boxscan|scan_live')) === shotsAgo, `${why}${when} 했더니 카메라가 열렸어요`);
            check((await said()).endsWith('폰을 먼저 골라 주세요') && (await aimed()) === id && (await hand.evaluate(() => window.scrollY)) === 0,
              `${why}${when} 한 뒤의 글 · 눌린 단추 · 움직인 px: ${await said()} · ${await aimed()} · ${await hand.evaluate(() => window.scrollY)}`);
          }
        }
      }
      // 글이 아래 띠에 가려 화면이 꼭 움직여야 할 때: 저장을 못 하는 폰의 [← 1/3으로] 자리에는 [통신사 바꾸기]가 와서, 둘째 톡이 까닭 글을 다른 글로 바꿨어요.
      await toStep2('2');
      await hand.evaluate(() => { window.__fake.inv_draft_save = () => Promise.reject({ code: 'storage', message: '폰에 저장하지 못했어요', retry_after_s: null }); });
      const spot = await tapTwice(press('← 1/3으로'));
      check((await aimed()) === 'btn-carrier-set', `[← 1/3으로]의 자리에 [통신사 바꾸기]가 오지 않아서 시험이 되지 않아요: ${await aimed()}`);
      check((await said()) === '폰에 저장하지 못했어요', `저장을 못 하는 폰에서 [← 1/3으로]를 두 번 톡 한 뒤의 글: ${await said()}`);
      await hand.touchscreen.tap(spot[0], spot[1]);
      await hand.waitForTimeout(300);
      check((await said()) === '바꿀 폰을 먼저 골라 주세요', `한참 뒤에 [통신사 바꾸기]를 눌렀는데 막혔어요: ${await said()}`);
      await hand.setViewportSize({ width: 360, height: 640 });
      // 누를 때마다 새로 그려지는 같은 단추 · 이름표(접수 칸의 켜고 끄기)도 빨리 두 번 누르면 켰다가 꺼져요.
      await start('home');
      await press('상담').tap();
      await press('접수').tap();
      const flag = press('일련번호는 개통실이 채워요');
      await flag.waitFor();
      await hand.waitForTimeout(500);
      const drawnOnce = await flag.elementHandle();
      await tapTwice(flag);
      check(!(await drawnOnce.evaluate((b) => b.isConnected)) && (await flag.getAttribute('aria-pressed')) === 'false', '새로 그려진 같은 단추를 빨리 두 번 눌렀는데 둘째 누름이 막혔어요');
      const simOnly = hand.locator('section.slip label.chk').filter({ hasText: '유심만' });
      const labelOnce = await simOnly.elementHandle();
      await tapTwice(simOnly);
      check(!(await labelOnce.evaluate((b) => b.isConnected)) && !(await simOnly.locator('input').isChecked()), '새로 그려진 같은 이름표를 빨리 두 번 눌렀는데 둘째 누름이 막혔어요');
      // 칸 밖에 있는 이름표는 누름을 제 칸에 넘겨요(label for): 그 누름을 앞에 누른 것으로 세면 둘째 톡이 막혀요.
      const outside = hand.locator('label[for="slip-deal-agency"]');
      await outside.evaluate((l) => { window.__hits = 0; l.addEventListener('click', () => { window.__hits += 1; }); });
      await tapTwice(outside);
      check((await hand.evaluate(() => window.__hits)) === 2, '칸 밖의 이름표를 빨리 두 번 눌렀는데 둘째 누름이 막혔어요');
      check(errors.length === 0, errors.join(' / '));
      await touch.close();
    }

    step = '3f. 글씨를 크게(130%) 쓰는 360 폰: 보내기 대기 건수와 0단계 단추가 잘리지 않아요(HANDAPP-13)';
    /** 폰의 글씨 크기를 k배로 쓰는 것처럼 화면 너비는 그대로 두고 CSS의 글씨 크기만 모두 키워요(새로 그리는 것에도 들어가요). */
    const growFont = (k) => page.evaluate((m) => {
      const grow = (rules) => {
        for (const r of rules) {
          if (r.cssRules) grow(r.cssRules);
          if (r.style && /px$/.test(r.style.fontSize)) r.style.fontSize = `${parseFloat(r.style.fontSize) * m}px`;
        }
      };
      for (const sheet of document.styleSheets) grow(sheet.cssRules);
    }, k);
    /** 글이 상자 밖으로 넘친 px(가로 · 세로). */
    const cutOf = (sel) => page.evaluate((q) => [...document.querySelectorAll(q)].map((e) => [e.textContent, e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight]), sel);
    {
      const vpFont = page.viewportSize();
      await page.setViewportSize({ width: 360, height: 640 });
      const whole = async (sel, why) => {
        const bad = (await cutOf(sel)).filter(([, x, y]) => x > 0 || y > 0);
        check(bad.length === 0, `${why}: 글이 잘려요 ${JSON.stringify(bad)}`);
      };
      const todoOf = (outbox) => page.evaluate((o) => window.__emit('inv://changed', window.__fakeStatus({ incoming: 12, outbox: { held: 0, unreadable: 0, ...o } })), outbox);
      await open('home');
      await visible('inv-home');
      // 보통 글씨에서도 ⚠와 세 자리 건수가 같이 있으면 잘렸어요.
      await todoOf({ sending: 117, needs_fix: 3 });
      await button('⚠ 보내기 대기 120건').waitFor();
      await whole('#btn-outbox, #btn-home-moves', '보통 글씨');
      await growFont(1.3);
      for (const [o, text] of [[{ sending: 12, needs_fix: 3 }, '⚠ 보내기 대기 15건'], [{ sending: 12, needs_fix: 0 }, '보내기 대기 12건'], [{ sending: 117, needs_fix: 3 }, '⚠ 보내기 대기 120건']]) {
        await todoOf(o);
        await button(text).waitFor();
        await whole('#btn-outbox, #btn-home-moves', `큰 글씨 · ${text}`);
      }
      check((await overflow()).side <= 0, `큰 글씨의 첫 화면이 옆으로 ${(await overflow()).side}px 밀려요`);
      // 0단계 결과의 [메모 적기] [시험 결과 보내기] [처음으로]
      await open('recover');
      await visible('result');
      for (const k of [1, 1.3]) {
        if (k !== 1) await growFont(k);
        check((await overflow()).side <= 0, `글씨 ${k}배: 0단계 결과가 옆으로 ${(await overflow()).side}px 밀려요`);
        await whole('#result .actions button', `글씨 ${k}배의 0단계 단추`);
        const edges = await page.locator('#result .actions button').evaluateAll((bs) => bs.map((b) => { const r = b.getBoundingClientRect(); return [b.textContent, Math.round(r.left), Math.round(r.right)]; }));
        check(edges.length === 3 && edges.every(([, l, r]) => l >= 0 && r <= 360), `글씨 ${k}배: 0단계 단추가 화면 밖이에요 ${JSON.stringify(edges)}`);
      }
      await page.setViewportSize(vpFont);
      await clean(step);
    }

    step = '3g. 폰의 뒤로 가기: 앱 겉(BackPress.kt)의 물음에 첫 화면과 로그인만 0(앱에서 물러나요), 나머지는 1(첫 화면으로)';
    {
      const ASK = /const val ASK = "(.*)"/.exec(fs.readFileSync(path.join(APP, 'plugins/boxscan/android/src/main/java/BackPress.kt'), 'utf8'))[1];
      const back = async (want, id, where) => {
        const said = await page.evaluate(ASK);
        check(said === want, `${where}: 답이 ${said}이에요`);
        await page.waitForFunction(() => !history.state); // 걷는 일은 조금 뒤에 와요
        await visible(id);
      };
      await open('login');
      await visible('inv-login');
      await back(0, 'inv-login', '로그인');
      await open('home');
      await visible('inv-home');
      await back(0, 'inv-home', '첫 화면');
      await button('모델 찾기').click();
      await visible('inv-stock');
      await back(1, 'inv-home', '모델 찾기');
      await back(0, 'inv-home', '모델 찾기에서 돌아온 첫 화면');
      // 0단계 화면은 스스로 기록을 두지 않아요. [설정]의 한 칸이 남아 있어서 첫 화면으로 와요.
      await button('설정').click();
      await visible('inv-settings');
      await page.locator('#btn-stage0').click();
      await visible('home');
      await back(1, 'inv-home', '0단계');
      // 첫 화면 위의 시트: 시트만 닫혀요. [취소]로 닫아 한 칸이 남았으면 그 칸만 걷고 첫 화면에 있어요(다음에 물러나요).
      const personSheet = page.locator('#person-sheet');
      await open('shared');
      await visible('inv-home');
      await button('입고').click();
      await personSheet.waitFor({ state: 'visible' });
      await back(1, 'inv-home', '첫 화면 위의 시트');
      check(await personSheet.isHidden(), '시트가 안 닫혔어요');
      await button('입고').click();
      await personSheet.waitFor({ state: 'visible' });
      await page.locator('#btn-person-cancel').click();
      await personSheet.waitFor({ state: 'hidden' });
      await back(1, 'inv-home', '[취소]로 닫은 시트의 남은 칸');
      await back(0, 'inv-home', '남은 칸을 걷은 첫 화면');
      await clean(step);
    }

    step = '4. 입고 1/3 → 찍기';
    await open('intake');
    await visible('inv-home');
    await button('입고').click();
    await visible('inv-intake1');
    const options = await page.locator('#in-supplier option').allTextContents();
    check(options.includes('<b>굵게</b>'), `거래처 이름이 글자 그대로가 아니에요: ${options}`);
    await page.locator('#in-supplier').selectOption('4');
    await page.getByLabel('몇 대 왔나요', { exact: true }).fill('2');
    await button('찍기').click();
    await visible('inv-intake2');
    let n = await names();
    check(n.includes('inv_draft_begin_scan') && n.indexOf('inv_draft_begin_scan') < n.indexOf('plugin:boxscan|scan_live'), `begin_scan이 scan_live보다 늦어요: ${n}`);
    check(n.indexOf('inv_draft_attach') !== -1 && n.indexOf('inv_draft_attach') < n.lastIndexOf('plugin:boxscan|ack_result'), `attach 다음에 ack_result가 없어요: ${n}`);
    await clean(step);

    step = '5. 입고 2/3 판정';
    await page.getByText(`${BAD}창동 재고`).waitFor();
    await page.waitForFunction(() => document.querySelector('#check-line').textContent.startsWith('새로 들어옴'));
    const checkLine = await page.locator('#check-line').textContent();
    check(checkLine.includes('막힘 1대') && checkLine.includes('예전에 나감 1대'), `미리 검사 요약: ${checkLine}`);
    // 고칠 카드(막힘)가 맨 위, 아래 줄은 찍은/넣은/막힘
    const firstCard = page.locator('#intake-phones article.card').first();
    await firstCard.locator('.verdict.bad').waitFor();
    check((await firstCard.locator('.rep').textContent()) === 'TESTSN0001', `맨 위 카드가 막힌 폰이 아니에요: ${await firstCard.locator('.rep').textContent()}`);
    check((await page.locator('#count-bar').textContent()) === '찍은 2 / 넣은 2 · 막힘 1', `아래 줄: ${await page.locator('#count-bar').textContent()}`);
    await shot('intake2');
    // 기술 줄(읽은 바코드·모델 코드)과 사진은 접혀 있다가 펼치면 보여요
    const galaxyCard = page.locator('#intake-phones article.card').filter({ hasText: '0000001' });
    const tech = galaxyCard.locator('details.tech');
    check((await tech.count()) === 1 && !(await tech.evaluate((d) => d.open)), '기술 줄이 접혀 있지 않아요');
    check(!(await galaxyCard.getByText('읽은 바코드', { exact: true }).isVisible()), '접힌 기술 줄이 보여요');
    await tech.locator('summary').click();
    await galaxyCard.getByText('읽은 바코드', { exact: true }).waitFor();
    check(await galaxyCard.locator('.keys').isVisible(), '펼쳐도 열쇠 줄이 안 보여요');
    await clean(step);

    step = '6. 2/3 이름 고치기 → 등록';
    const card = page.locator('#intake-phones article.card').filter({ hasText: '0000001' });
    check((await card.locator('.model').textContent()) === '갤럭시 A17 블랙 128GB', '갤럭시 카드의 라벨 이름이 달라요');
    check((await card.textContent()).includes('서버: 갤럭시 A17 블랙 128GB'), '서버 모델 이름이 카드에 없어요');
    await card.getByRole('button', { name: '이름 고치기' }).click();
    await card.locator('.fix-form .in-model').fill('갤럭시 A17 고친 이름');
    await card.locator('.fix-form').getByRole('button', { name: '저장' }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('#intake-phones article.card')]
      .some((c) => c.querySelector('.rep').textContent === '0000001' && c.querySelector('.model').textContent === '갤럭시 A17 고친 이름 블랙 128GB'));
    check((await count('plugin:boxscan|set_model')) === 1, '[이름 고치기]가 set_model을 한 번 부르지 않았어요');
    await page.waitForFunction(() => {
      const saves = window.__calls.filter((c) => c.name === 'inv_draft_save');
      const last = saves[saves.length - 1];
      const p = last && last.args.draft.phones.find((x) => x.phone.number === '0000001');
      return !!(p && p.shown && p.shown.model === '갤럭시 A17 고친 이름');
    });
    const named = await page.evaluate(() => {
      const d = window.__fakeState.draft;
      return window.gp0.nameOf(d.phones[0].phone, d.label_keys, d.label_marks).text;
    });
    check(named === '갤럭시 A17 고친 이름 블랙 128GB', `gp0.nameOf가 새 이름이 아니에요: ${named}`);
    await button('등록 단계로').click();
    await visible('inv-intake3');
    // 어느 매장으로 들어가는지 [등록] 앞에 보여요. 오늘 찍은 입고에는 날짜 줄이 없어요(APPSTOCK-3).
    const regSummary = await page.locator('#register-summary').innerText();
    check(regSummary.includes('위치: 창동') && !regSummary.includes('찍기 시작한'), `3/3 요약: ${regSummary}`);
    await button('등록').click();
    await page.getByText('등록했어요 · 확인 대기 2대').waitFor();
    await button('카톡으로 보내기').waitFor();
    check(!(await button('보내기 대기 열기').isVisible()), '받은 입고인데 [보내기 대기 열기]가 보여요');
    const before = lastSaveBefore(await calls(), 'inv_register');
    check(before && before.args.draft.phones[0].shown.model === '갤럭시 A17 고친 이름', '[등록] 앞의 초안에 고친 이름이 없어요');
    await clean(step);

    step = '6b. 검사 답이 늦어도 열어 둔 [이름 고치기]와 적던 글은 그대로(전체 점검 U4-3)';
    await open('intake');
    await visible('inv-home');
    await page.evaluate(() => {
      const real = window.__fake.inv_check;
      window.__fake.inv_check = (a) => new Promise((ok) => setTimeout(() => ok(real(a)), 1500));
    });
    await button('입고').click();
    await visible('inv-intake1');
    await page.locator('#in-supplier').selectOption('4');
    await page.getByLabel('몇 대 왔나요', { exact: true }).fill('2');
    await button('찍기').click();
    await visible('inv-intake2');
    const slowCard = page.locator('#intake-phones article.card').filter({ hasText: '0000001' });
    await slowCard.getByRole('button', { name: '이름 고치기' }).click();
    await slowCard.locator('.fix-form .in-model').fill('적던 이름');
    check((await page.locator('#check-line').textContent()).startsWith('서버에 검사하는 중'), '검사 답이 오기 전에 이름을 고치지 못했어요');
    await page.waitForFunction(() => document.querySelector('#check-line').textContent.startsWith('새로 들어옴'));
    const typedNow = (await slowCard.locator('.fix-form .in-model').count()) ? await slowCard.locator('.fix-form .in-model').inputValue() : null;
    check(typedNow === '적던 이름', `검사 답이 오자 열어 둔 [이름 고치기]가 닫혔거나 적던 글이 '${typedNow}'예요`);
    // 판정 줄과 아래 줄 셈은 새로 해요(목록 차례는 그 칸을 닫은 뒤에 맞춰요).
    check((await page.locator('#intake-phones article.card .verdict.bad').count()) === 1, '검사 답이 왔는데 막힘 판정 줄이 없어요');
    check((await page.locator('#count-bar').textContent()) === '찍은 2 / 넣은 2 · 막힘 1', `검사 뒤 아래 줄: ${await page.locator('#count-bar').textContent()}`);
    await clean(step);
    {
      // 치던 '대수가 다른 사유'와 '한 번 더 쳐 주세요'의 번호도 검사 답이 와도 그대로고, 치던 칸에서 이어 칠 수 있어요(APPSTOCK-5).
      const toTwo = async () => {
        await button('입고').click();
        await visible('inv-intake1');
        await page.locator('#in-supplier').selectOption('4');
        await page.getByLabel('몇 대 왔나요', { exact: true }).fill('5');
        await button('찍기').click();
        await visible('inv-intake2');
      };
      const checking = async () => (await page.locator('#check-line').textContent()).startsWith('서버에 검사하는 중');
      const answered = (text) => page.waitForFunction((t) => document.querySelector('#check-line').textContent.startsWith(t), text);
      const slowCheck = (fail) => page.evaluate((f) => {
        const real = window.__fake.inv_check;
        window.__fake.inv_check = (a) => new Promise((ok, no) => setTimeout(() => (f ? no({ code: 'unreachable', message: '서버에 닿지 않아요' }) : ok(real(a))), 1500));
      }, fail);
      await open('intake');
      await visible('inv-home');
      await slowCheck(false);
      await toTwo();
      await page.locator('#in-count-reason').click();
      await page.keyboard.type('두 대는 내');
      check(await checking(), '검사 답이 오기 전에 사유를 치지 못했어요');
      await answered('새로 들어옴');
      check((await page.locator('#in-count-reason').inputValue()) === '두 대는 내', `검사 답이 오자 치던 사유가 '${await page.locator('#in-count-reason').inputValue()}'예요`);
      await page.keyboard.type('일 와요');
      check((await page.locator('#in-count-reason').inputValue()) === '두 대는 내일 와요', `이어서 친 사유: '${await page.locator('#in-count-reason').inputValue()}'`);
      await clean(step);
      const reType = page.locator('#intake-phones .retype-box');
      for (const fail of [false, true]) {
        await open('intake');
        await visible('inv-home');
        await slowCheck(fail);
        await toTwo();
        await reType.click();
        await page.keyboard.type('TESTSN');
        check(await checking(), '검사 답이 오기 전에 번호를 치지 못했어요');
        await answered(fail ? '서버에 못 닿아' : '새로 들어옴');
        check((await reType.inputValue()) === 'TESTSN', `검사 답이 오자 치던 번호가 '${await reType.inputValue()}'예요`);
        await page.keyboard.type('0001');
        check((await reType.inputValue()) === 'TESTSN0001', `검사 답 뒤에 이어서 친 번호가 '${await reType.inputValue()}'예요(칸에서 커서가 빠졌어요)`);
        // [등록 단계로]를 누르면 다 친 번호가 초안에 저장돼 있어요.
        await page.locator('#in-count-reason').fill('시험 사유');
        await button('등록 단계로').click();
        await visible('inv-intake3');
        const reSaved = (await calls()).filter((c) => c.name === 'inv_draft_save').pop().args.draft;
        check(reSaved.phones.find((x) => x.phone.number === 'TESTSN0001').retyped === 'TESTSN0001' && reSaved.count_reason === '시험 사유',
          `다시 친 번호·사유가 저장되지 않았어요: ${JSON.stringify([reSaved.phones.map((x) => x.retyped), reSaved.count_reason])}`);
        await clean(step);
      }
      // 앞 검사의 답(또는 실패)이 뒤 검사의 답보다 늦게 와도 지금 목록의 판정을 덮지 않아요(APPSTOCK-X1).
      for (const fail of [false, true]) {
        await open('intake');
        await visible('inv-home');
        await page.evaluate((f) => {
          const real = window.__fake.inv_check;
          let nth = 0;
          window.__fake.inv_check = (a) => {
            nth += 1;
            const r = real(a);
            const first = nth === 1;
            return new Promise((ok, no) => setTimeout(() => (first && f ? no({ code: 'unreachable', message: '서버에 닿지 않아요' }) : ok(r)), first ? 2000 : 100));
          };
        }, fail);
        await toTwo();
        await page.locator('#intake-phones article.card').filter({ hasText: 'TESTSN0001' }).getByRole('button', { name: '이 폰 빼기', exact: true }).click();
        await page.locator('#btn-confirm-ok').click();
        await page.locator('#intake2-msg').getByText('뺐어요: TESTSN0001').waitFor();
        await answered('새로 들어옴');
        const nowLine = await page.locator('#check-line').textContent();
        check(!nowLine.includes('막힘'), `뺀 뒤의 판정 줄: ${nowLine}`);
        await page.waitForTimeout(2200);
        check((await count('inv_check')) === 2, `검사 부른 수: ${await count('inv_check')}`);
        check((await page.locator('#check-line').textContent()) === nowLine, `늦게 온 앞 검사의 답이 판정 줄을 덮었어요: ${await page.locator('#check-line').textContent()}`);
        check((await page.locator('#count-bar').textContent()) === '찍은 1 / 넣은 5' && (await page.locator('#intake-phones .verdict').count()) === 1,
          `늦게 온 앞 검사의 답 뒤 아래 줄·판정 수: ${await page.locator('#count-bar').textContent()} · ${await page.locator('#intake-phones .verdict').count()}`);
        await clean(step);
      }
    }

    step = '6c. 서버가 등록을 받지 않으면 3/3에 번호·까닭과 [보내기 대기 열기](APPSTOCK-7)';
    await open('register-fix');
    await visible('inv-home');
    await button('입고').click();
    await visible('inv-intake2');
    await page.waitForFunction(() => document.querySelector('#check-line').textContent.startsWith('새로 들어옴'));
    await button('등록 단계로').click();
    await visible('inv-intake3');
    check(!(await button('보내기 대기 열기').isVisible()), '등록하기 전인데 [보내기 대기 열기]가 보여요');
    await button('등록').click();
    await page.locator('#register-done').waitFor({ state: 'visible' });
    const refusedLine = await page.locator('#register-done-line').textContent();
    check(refusedLine === `서버가 받지 않았어요. 고칠 것이 있어요: ${BAD}막힌 번호가 있어요 · [보내기 대기]에서 고쳐 주세요`, `거절된 등록의 결과 글: ${refusedLine}`);
    const refusedNumbers = await page.locator('#register-numbers li').allTextContents();
    check(refusedNumbers.length === 1 && refusedNumbers[0] === `0000002 · ${BAD}이미 재고에 있어요`, `거절된 등록의 번호 목록: ${JSON.stringify(refusedNumbers)}`);
    check(!(await button('카톡으로 보내기').isVisible()), '거절된 등록에 [카톡으로 보내기]가 보여요');
    check(await button('첫 화면으로').isVisible(), '거절된 등록에 [첫 화면으로]가 없어요');
    await button('보내기 대기 열기').click();
    await visible('inv-outbox');
    await page.locator('#outbox-list').getByText(`${BAD}막힌 번호가 있어요`).waitFor();
    await clean(step);

    step = '6c-1. 서버가 다시 비춰 달라는 폰(옆 상자의 상품 바코드)의 카드가 맨 위에 와요(KOT3-3)';
    // 그대로 등록하면 개통실이 이름을 붙여야 해요. 전에는 이름이 다 나온 폰이라 아래에 섞여 안 보였어요.
    const askAgain = '옆 상자의 상품 바코드가 붙은 것 같아요. 그 상자만 따로 비춰 주세요';
    for (const [message, first] of [[null, 'TESTSN0001'], [askAgain, '0000001']]) {
      await open('register-fix');
      await visible('inv-home');
      await page.evaluate((m) => {
        const real = window.__fake.inv_check;
        window.__fake.inv_check = () => ({ ...real(), units: real().units.map((u) => ({ ...u, verdict: 'new', message: u.number === '0000001' ? m : null })) });
      }, message);
      await button('입고').click();
      await visible('inv-intake2');
      await page.waitForFunction(() => document.querySelector('#check-line').textContent.startsWith('새로 들어옴'));
      const top = page.locator('#intake-phones article.card').first();
      check((await top.locator('.rep').textContent()) === first, `서버의 글이 ${message ? '있는데' : '없는데'} 맨 위 카드: ${await top.locator('.rep').textContent()}`);
      if (message) check((await top.locator('.verdict').textContent()) === `새로 들어옴 · ${message}`, `다시 비출 카드의 글: ${await top.locator('.verdict').textContent()}`);
    }
    await clean(step);

    step = '6c-2. 라벨 사진을 못 붙인 등록은 사진이 빠진 폰 수를 알려요(NEWEYE-4)';
    // 저장 공간이 거의 없는 폰: 찍은 번호는 사진 없이 등록돼요. 전에는 사진이 빠진 것을 아무도 몰랐어요.
    for (const [state, done] of [['received', '등록했어요 · 확인 대기 2대'], ['sending', '보내기 대기에 넣었어요. 연결되면 저절로 보내요']]) {
      await open('register-fix');
      await visible('inv-home');
      await page.evaluate((s) => {
        const real = window.__fake.inv_register;
        window.__fake.inv_register = () => ({ ...real(), state: s, fix: null, actions: [], photos_lost: 1 });
      }, state);
      await button('입고').click();
      await visible('inv-intake2');
      await button('등록 단계로').click();
      await visible('inv-intake3');
      await button('등록').click();
      await page.locator('#register-done').waitFor({ state: 'visible' });
      const lostLine = await page.locator('#register-done-line').textContent();
      check(lostLine === `${done} · 1대는 라벨 사진이 빠졌어요(폰에서 읽거나 저장하지 못했어요). 저장 공간을 확인해 주세요`, `사진이 빠진 등록의 결과 글: ${lostLine}`);
      await clean(step);
    }

    step = '6d. [등록]의 답이 늦는 사이에 시작한 다음 입고는 그대로(APPSTOCK-2)';
    {
      // 서버의 답만 1.5초 늦어요. 초안은 Rust처럼 [등록]을 누른 때 바로 지워져요(late면 답이 올 때: 앞의 보내기가 끝나기를 기다리는 동안이에요).
      const slowRegister = (late) => page.evaluate((l) => {
        const real = window.__fake.inv_register;
        window.__fake.inv_register = (a) => {
          const row = l ? null : real(a);
          return new Promise((ok) => setTimeout(() => ok(row || real(a)), 1500));
        };
      }, late);
      const toThree = async () => {
        await open('intake');
        await visible('inv-home');
        await button('입고').click();
        await visible('inv-intake1');
        await page.locator('#in-supplier').selectOption('4');
        await page.getByLabel('몇 대 왔나요', { exact: true }).fill('2');
        await button('찍기').click();
        await visible('inv-intake2');
        await page.waitForFunction(() => document.querySelector('#check-line').textContent.startsWith('새로 들어옴'));
        await button('등록 단계로').click();
        await visible('inv-intake3');
      };
      // 앞 등록의 답이 오기 전에 다음 입고의 1/3을 채웠어요: 답이 와도 채운 칸이 그대로고 [찍기]가 돼요.
      await toThree();
      await slowRegister(false);
      const beginsA = await count('inv_draft_begin_scan');
      await button('등록').click();
      await page.getByText('등록하는 중이에요…').waitFor();
      check(!(await page.locator('#btn-back-2').isVisible()), '등록하는 중인데 [← 2/3으로]가 보여요');
      await button('처음').click();
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      await page.locator('#in-supplier').selectOption('4');
      await page.getByLabel('송장 번호', { exact: true }).fill('TRACK-0002');
      await page.getByLabel('몇 대 왔나요', { exact: true }).fill('2');
      await page.waitForTimeout(2000);
      check(await page.locator('#inv-intake1').isVisible(), '앞 등록의 답이 오자 1/3에서 다른 화면으로 갔어요');
      check((await page.locator('#in-tracking').inputValue()) === 'TRACK-0002', '앞 등록의 답이 오자 적은 송장 번호가 지워졌어요');
      await button('찍기').click();
      await page.waitForTimeout(500);
      const nextCalls = await calls();
      check(nextCalls.filter((c) => c.name === 'inv_draft_begin_scan').length === beginsA + 1,
        `앞 등록의 답 뒤에 [찍기]가 안 돼요: '${await page.locator('#intake1-msg').textContent()}' ${errors.join(' / ')}`);
      const nextSave = nextCalls.slice(0, nextCalls.map((c) => c.name).lastIndexOf('inv_draft_begin_scan')).filter((c) => c.name === 'inv_draft_save').pop().args.draft;
      check(nextSave.tracking_no === 'TRACK-0002' && nextSave.supplier_id === 4 && nextSave.batch_id !== (await page.evaluate(() => window.__fakeState.registered[0])),
        `[찍기] 앞에 저장한 다음 입고: ${JSON.stringify([nextSave.batch_id, nextSave.supplier_id, nextSave.tracking_no])}`);
      await visible('inv-intake2');
      await clean(step);
      // 다음 입고가 벌써 3/3에 있을 때 앞 입고의 답이 와도, 아직 안 누른 다음 입고가 '등록했어요'로 보이지 않고 [등록]이 돼요(HANDAPP-4).
      await toThree();
      await page.evaluate(() => {
        const real = window.__fake.inv_register;
        let nth = 0;
        window.__fake.inv_register = (a) => {
          const row = real(a);
          nth += 1;
          return nth === 1 ? new Promise((ok) => { window.__letFirst = () => ok(row); }) : row;
        };
      });
      await button('등록').click();
      await page.getByText('등록하는 중이에요…').waitFor();
      await button('처음').click();
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      await page.locator('#in-supplier').selectOption('4');
      await page.getByLabel('몇 대 왔나요', { exact: true }).fill('2');
      await button('찍기').click();
      await visible('inv-intake2');
      await button('등록 단계로').click();
      await visible('inv-intake3');
      await page.evaluate(() => window.__letFirst());
      await page.waitForTimeout(500);
      check(await page.locator('#btn-register').isVisible() && await page.locator('#btn-register').isEnabled() && await page.locator('#btn-back-2').isVisible()
        && await page.locator('#register-done').isHidden() && (await page.locator('#register-msg').textContent()) === '',
      `앞 입고의 늦은 답이 다음 입고의 3/3을 바꿨어요: ${JSON.stringify([await page.locator('#btn-register').isVisible(), await page.locator('#register-done-line').textContent(), await page.locator('#register-msg').textContent()])}`);
      check((await page.evaluate(() => window.__fakeState.registered.length)) === 1 && (await page.evaluate(() => !!window.__fakeState.draft)), '아직 안 누른 다음 입고가 등록됐거나 초안이 사라졌어요');
      await button('등록').click();
      await page.getByText('등록했어요 · 확인 대기 2대', { exact: true }).waitFor();
      const twoDone = await page.evaluate(() => [new Set(window.__fakeState.registered).size, window.__fakeState.draft]);
      check(twoDone[0] === 2 && twoDone[1] === null, `다음 입고의 [등록] 뒤: ${JSON.stringify(twoDone)}`);
      await clean(step);
      // 첫 화면에서 기다리면 앞 입고의 결과가 한 줄로 나와요. 다른 화면에 다녀오면 지워져요.
      await toThree();
      await slowRegister(false);
      await button('등록').click();
      await button('처음').click();
      await visible('inv-home');
      await page.locator('#home-msg').getByText('앞의 입고: 등록했어요 · 확인 대기 2대', { exact: true }).waitFor({ timeout: 4000 });
      check(!(await page.locator('#home-msg').evaluate((e) => e.classList.contains('error') || e.classList.contains('msg-error'))), '등록했다는 글이 빨간 글이에요');
      await button('모델 찾기').click();
      await visible('inv-stock');
      await button('처음').click();
      await visible('inv-home');
      check(await page.locator('#home-msg').isHidden(), '다른 화면에 다녀와도 앞 입고의 결과 글이 남아 있어요');
      await clean(step);
      // 아직 폰에서 등록을 기다리는 중이면 [입고]가 같은 묶음을 고치는 화면으로 열지 않고 '등록하는 중' 화면으로 가요. 답이 오면 그 화면에 결과를 그려요.
      await toThree();
      await slowRegister(true);
      await button('등록').click();
      await button('처음').click();
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake3');
      check((await page.locator('#register-msg').textContent()) === '등록하는 중이에요…' && !(await page.locator('#btn-back-2').isVisible()),
        `등록하는 중인 입고를 다시 열었을 때: ${await page.locator('#register-msg').textContent()}`);
      await page.getByText('등록했어요 · 확인 대기 2대', { exact: true }).waitFor({ timeout: 4000 });
      await button('카톡으로 보내기').waitFor();
      await clean(step);
      // 등록이 안 됐으면(거절) 3/3에서는 다시 [← 2/3으로]가 보이고, 첫 화면으로 갔으면 거기에 까닭이 나와요.
      const refuseRegister = () => page.evaluate(() => {
        window.__fake.inv_register = () => new Promise((_, no) => setTimeout(() => no({ code: 'supplier', message: '거래처를 골라 주세요', numbers: ['0000001'] }), 1000));
      });
      await toThree();
      await refuseRegister();
      await button('등록').click();
      await page.locator('#register-msg').getByText('거래처를 골라 주세요', { exact: true }).waitFor();
      check(await page.locator('#btn-back-2').isVisible() && await page.locator('#btn-register').isEnabled(), '등록이 안 됐는데 [← 2/3으로]나 [등록]을 못 눌러요');
      await button('등록').click();
      await button('처음').click();
      await visible('inv-home');
      await page.locator('#home-msg').getByText('앞의 입고를 등록하지 못했어요: 거래처를 골라 주세요', { exact: true }).waitFor({ timeout: 4000 });
      await clean(step);
      // 공용 폰: 첫 화면으로 간 뒤에 '이름을 다시 넣어 주세요'가 오면, 보고 있지 않은 입고의 이름 시트를 띄우지 않아요.
      await open('shared');
      await visible('inv-home');
      await button('입고').click();
      await page.locator('#person-sheet').waitFor({ state: 'visible' });
      await page.locator('#person-name').fill('김시험');
      await page.locator('#person-pin').fill('1234');
      await page.locator('#btn-person-ok').click();
      await visible('inv-intake1');
      await page.locator('#in-supplier').selectOption('4');
      await page.getByLabel('몇 대 왔나요', { exact: true }).fill('2');
      if (await page.locator('#place-pick').isVisible()) await page.locator('#in-place').selectOption('3');
      if (await page.locator('#place-reason-box').isVisible()) await page.locator('#in-place-reason').fill('시험 사유');
      await button('찍기').click();
      await visible('inv-intake2');
      await button('등록 단계로').click();
      await visible('inv-intake3');
      await page.evaluate(() => {
        window.__fake.inv_register = () => new Promise((_, no) => setTimeout(() => no({ code: 'register_window', message: '이름·비밀번호를 다시 넣어 주세요', numbers: [] }), 1000));
      });
      await button('등록').click();
      await button('처음').click();
      await visible('inv-home');
      await page.locator('#home-msg').getByText('앞의 입고를 등록하지 못했어요: 이름·비밀번호를 다시 넣어 주세요', { exact: true }).waitFor({ timeout: 4000 });
      check(await page.locator('#person-sheet').isHidden(), '첫 화면에 갔는데 앞 입고의 이름 시트가 떴어요');
      await clean(step);
    }

    step = '6e. 거래처 목록의 답이 늦어도 1/3에 적은 것은 그대로 · 앞 입고의 값은 안 남아요(APPSTOCK-4)';
    {
      const slowLists = () => page.evaluate(() => {
        const real = window.__fake.inv_lists;
        window.__fake.inv_lists = () => new Promise((ok) => setTimeout(() => ok(real()), 1500));
      });
      const listsIn = () => page.waitForFunction(() => document.querySelectorAll('#in-supplier option').length === 3);
      const field = (id) => page.locator(`#${id}`).inputValue();
      const typed = async () => JSON.stringify(await Promise.all(['in-supplier', 'in-tracking', 'in-declared', 'in-note', 'in-carrier'].map(field)));
      // 앱을 켜고 처음: 목록이 아직 없어요. 받는 중이라고 알리고, 그 사이에 적은 글은 목록이 와도 그대로예요.
      await open('intake');
      await visible('inv-home');
      await slowLists();
      await button('입고').click();
      await visible('inv-intake1');
      check((await page.locator('#intake1-msg').textContent()) === '목록을 받는 중이에요…', `목록을 기다리는 동안의 글: '${await page.locator('#intake1-msg').textContent()}'`);
      await page.getByLabel('송장 번호', { exact: true }).fill('TRACK-0001');
      await page.getByLabel('몇 대 왔나요', { exact: true }).fill('2');
      await page.getByLabel('비고', { exact: true }).fill('적던 비고');
      await page.locator('#in-method').selectOption('quick');
      await listsIn();
      check((await typed()) === JSON.stringify(['', 'TRACK-0001', '2', '적던 비고', 'unknown']), `목록이 온 뒤 1/3의 칸: ${await typed()}`);
      check((await field('in-method')) === 'quick', `목록이 오자 고른 받은 방식이 '${await field('in-method')}'(으)로 돌아갔어요(HANDAPP-3)`);
      check(await page.locator('#intake1-msg').isHidden(), '목록이 왔는데 받는 중이라는 글이 남았어요');
      await page.locator('#in-supplier').selectOption('4');
      check((await field('in-carrier')) === 'SKT', '거래처의 기본 통신사가 안 채워졌어요');
      await button('찍기').click();
      await visible('inv-intake2');
      await button('등록 단계로').click();
      await visible('inv-intake3');
      await button('등록').click();
      await page.getByText('등록했어요 · 확인 대기 2대').waitFor();
      await button('첫 화면으로').click();
      await visible('inv-home');
      // 같은 날 둘째 입고: 목록이 오기 전에도 앞 입고의 값이 없고, 앞에서 받은 목록으로 바로 고를 수 있어요. 고른 것도 목록이 와도 그대로예요.
      await button('입고').click();
      await visible('inv-intake1');
      check((await typed()) === JSON.stringify(['', '', '', '', 'unknown']), `새 입고를 열자마자 1/3의 칸: ${await typed()}`);
      await page.locator('#in-supplier').selectOption('4');
      await page.locator('#in-carrier').selectOption('KT');
      await page.getByLabel('송장 번호', { exact: true }).fill('TRACK-0002');
      await page.getByLabel('몇 대 왔나요', { exact: true }).fill('2');
      await page.waitForTimeout(2000);
      check((await typed()) === JSON.stringify(['4', 'TRACK-0002', '2', '', 'KT']), `둘째 입고에서 목록이 온 뒤 1/3의 칸: ${await typed()}`);
      // 찍은 뒤 1/3으로 돌아와 목록이 오기 전에 통신사를 바꿔도, 찍은 폰도 바꿀지 물어요(MFLOWAPP-2 그대로).
      await button('찍기').click();
      await visible('inv-intake2');
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      await page.locator('#in-carrier').selectOption('LG U+');
      await page.waitForTimeout(2000);
      check((await field('in-carrier')) === 'LG U+', '목록이 오자 고른 통신사가 되돌아갔어요');
      await button('2/3으로').click();
      await page.locator('#confirm-sheet').waitFor({ state: 'visible' });
      check((await page.locator('#confirm-text').textContent()) === '찍은 폰 2대의 통신사도 LG U+로 바꿀까요?', `통신사 물음: ${await page.locator('#confirm-text').textContent()}`);
      await page.locator('#btn-confirm-ok').click();
      await visible('inv-intake2');
      await clean(step);
      // 새 목록에 거래처가 늘었으면 고르기에 나와요(고른 것은 그대로).
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      await page.evaluate(() => {
        window.__fake.inv_lists = async () => ({ suppliers: [{ supplier_id: 5, name: '시험거래처', default_carrier: null }, { supplier_id: 4, name: '<b>굵게</b>', default_carrier: 'SKT' }, { supplier_id: 6, name: '새 거래처', default_carrier: null }], receive_methods: ['parcel'], carriers: ['SKT', 'KT', 'LG U+', '자급제'], places: [{ place_id: 1, name: '본점' }, { place_id: 3, name: '창동' }] });
      });
      await page.waitForTimeout(1700);
      await button('처음').click();
      await visible('inv-home');
      await page.locator('#home-doing').getByRole('button', { name: '이어 하기', exact: true }).click();
      await visible('inv-intake2');
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      await page.waitForFunction(() => document.querySelectorAll('#in-supplier option').length === 4);
      check((await field('in-supplier')) === '4' && (await field('in-carrier')) === 'LG U+', `목록이 바뀐 뒤 고른 것: ${await typed()}`);
      await clean(step);
      // 거래처를 골라 둔 초안을 앱을 새로 켜고 열어요: 목록이 오기 전에 [찍기]를 눌러도 고른 거래처·통신사가 지워지지 않아요.
      await open('intake');
      await visible('inv-home');
      await slowLists();
      await page.evaluate(async () => {
        Object.assign(await window.__fake.inv_draft_new(), { supplier_id: 4, carrier: 'KT', declared_count: 2, tracking_no: 'TRACK-0003' });
      });
      await button('입고').click();
      await visible('inv-intake1');
      await button('찍기').click();
      await visible('inv-intake2');
      const keptSave = lastSaveBefore(await calls(), 'inv_draft_begin_scan').args.draft;
      check(keptSave.supplier_id === 4 && keptSave.carrier === 'KT' && keptSave.tracking_no === 'TRACK-0003', `목록이 오기 전에 [찍기]한 초안: ${JSON.stringify([keptSave.supplier_id, keptSave.carrier, keptSave.tracking_no])}`);
      await clean(step);
      // 목록을 못 받으면 까닭을 알리고, 적은 것은 그대로예요.
      await open('intake');
      await visible('inv-home');
      await page.evaluate(() => {
        window.__fake.inv_lists = () => new Promise((_, no) => setTimeout(() => no({ code: 'offline', message: '서버에 닿지 않아요' }), 1000));
      });
      await button('입고').click();
      await visible('inv-intake1');
      await page.getByLabel('송장 번호', { exact: true }).fill('TRACK-0004');
      await page.locator('#intake1-msg').getByText('목록을 받지 못했어요: 서버에 닿지 않아요', { exact: true }).waitFor({ timeout: 4000 });
      check((await field('in-tracking')) === 'TRACK-0004', '목록을 못 받자 적은 송장 번호가 지워졌어요');
      await clean(step);
    }

    const NO_TODAY_PLACE = '오늘 근무 위치를 아직 못 받았어요(등록할 때 오늘 근무 매장으로 정해져요)';
    const NOT_IN = '아직 출근을 안 찍었어요. 출퇴근 앱에서 출근을 찍고 [등록]해 주세요';
    /** 상태의 근무를 바꾸고 Rust처럼 알려요(inv://changed). */
    const tellWork = (work) => page.evaluate((w) => {
      const real = window.__fake.inv_status;
      window.__fake.inv_status = () => {
        const st = real();
        return { ...st, me: { ...st.me, work: { ...st.me.work, ...w } } };
      };
      window.__emit('inv://changed', window.__fake.inv_status());
    }, work);

    step = '6f. 남아 있던 입고는 3/3에 위치와 찍기 시작한 날이 보여요(APPSTOCK-3)';
    {
      const DAY = 86_400_000;
      const summary = () => page.locator('#register-summary').innerText();
      const kst = new Date(Date.now() - DAY + 9 * 3_600_000);
      const dayLine = `${kst.getUTCMonth() + 1}/${kst.getUTCDate()}에 찍기 시작한 입고예요`;
      const toSummary = async () => {
        await visible('inv-intake2');
        await button('등록 단계로').click();
        await visible('inv-intake3');
      };
      // 어제 찍다가 둔 입고를 오늘 [이어 하기]로 등록해요: 오늘 근무 위치와 어제 날짜가 보여요. 위치를 바꾸면 바꾼 위치예요.
      await open('checkfail');
      await visible('inv-home');
      await page.evaluate((ms) => {
        window.__fakeState.draft.created_at = ms;
      }, Date.now() - DAY);
      await button('설정').click();
      await visible('inv-settings');
      await button('처음').click();
      await visible('inv-home');
      await page.locator('#home-doing').getByRole('button', { name: '이어 하기', exact: true }).click();
      await toSummary();
      check((await summary()).includes('위치: 창동') && (await summary()).includes(dayLine), `어제 찍은 입고의 3/3 요약: ${await summary()}`);
      await button('← 2/3으로').click();
      await visible('inv-intake2');
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      await button('매장이 달라요').click();
      await page.locator('#in-place').selectOption('1');
      await page.locator('#in-place-reason').fill('본점에서 받음');
      await button('2/3으로').click();
      await toSummary();
      check((await summary()).includes('위치: 본점') && !(await summary()).includes('창동'), `위치를 고른 입고의 3/3 요약: ${await summary()}`);
      await clean(step);
      // 어제 [입고]만 눌러 두고(찍은 폰 0대) 오늘 찍었으면 어제 찍었다고 하지 않아요.
      await open('intake');
      await visible('inv-home');
      await page.evaluate(async (ms) => {
        (await window.__fake.inv_draft_new()).created_at = ms;
      }, Date.now() - DAY);
      await button('입고').click();
      await visible('inv-intake1');
      await page.locator('#in-supplier').selectOption('4');
      await page.getByLabel('몇 대 왔나요', { exact: true }).fill('2');
      await button('찍기').click();
      await toSummary();
      check((await summary()).includes('위치: 창동') && !(await summary()).includes('찍기 시작한'), `오늘 찍은 입고의 3/3 요약: ${await summary()}`);
      await clean(step);
      // 근무 위치를 모르면 모른다고 보여요.
      await open('checkfail');
      await visible('inv-home');
      await page.evaluate(() => {
        const st = window.__fake.inv_status();
        window.__fake.inv_status = () => ({ ...st, me: { ...st.me, work: { ...st.me.work, place_id: null, place_name: null } } });
      });
      await button('설정').click();
      await visible('inv-settings');
      await button('처음').click();
      await visible('inv-home');
      await page.waitForTimeout(200);
      await button('입고').click();
      await toSummary();
      check((await summary()).includes('위치: 근무 위치를 몰라요'), `근무 위치를 모르는 3/3 요약: ${await summary()}`);
      await clean(step);
      // 앱을 막 켰거나 연결이 느려 근무를 어제 받은 것만 알면, 어제 매장을 오늘 것처럼 말하지 않아요(1/3도요). 등록되면 서버가 정한 매장이 보여요.
      await open('checkfail');
      await visible('inv-home');
      await tellWork({ as_of: Date.now() - DAY });
      await button('입고').click();
      await toSummary();
      check((await summary()).includes(`위치: ${NO_TODAY_PLACE}`) && !(await summary()).includes('창동'), `어제 받은 근무만 있을 때의 3/3 요약: ${await summary()}`);
      await button('← 2/3으로').click();
      await visible('inv-intake2');
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      check((await page.locator('#place-line').textContent()) === NO_TODAY_PLACE && await button('매장이 달라요').isVisible(), `어제 받은 근무만 있을 때의 1/3: ${await page.locator('#place-line').textContent()}`);
      await button('2/3으로').click();
      await toSummary();
      await button('등록').click();
      await page.getByText('등록했어요 · 확인 대기 2대').waitFor();
      check((await summary()).includes('위치: 창동') && !(await summary()).includes('아직 못 받았어요'), `등록한 뒤의 3/3 요약: ${await summary()}`);
      await clean(step);
      // 어제 쉬어서 매장이 없거나 서버도 근무를 몰랐으면 아직 못 받았다고, 오늘 출근을 안 찍었으면 출근부터 찍으라고 해요: 1/3과 같은 말이에요.
      // 서버는 출근 기록이 없는 사람이 제때 보낸 입고를 위치를 골랐어도 안 받아요('출근부터 찍어 주세요', intake/place.rs의 decide_place).
      for (const [work, place] of [
        [{ working: false, as_of: Date.now() - DAY }, NO_TODAY_PLACE],
        [{ working: null, source: 'none', as_of: null }, NO_TODAY_PLACE],
        [{ working: false, as_of: Date.now() }, NOT_IN],
      ]) {
        await open('checkfail');
        await visible('inv-home');
        await tellWork({ place_id: null, place_name: null, store: null, ...work });
        await button('입고').click();
        await toSummary();
        check((await summary()).includes(`위치: ${place}`), `근무 매장이 없을 때(${JSON.stringify(work)})의 3/3 요약: ${await summary()}`);
        await clean(step);
      }
    }

    step = '6g. 3/3을 연 채 근무 매장·날짜·등록할 사람이 바뀌면 요약도 바뀌어요(APPSTOCK-3)';
    {
      const DAY = 86_400_000;
      const summary = () => page.locator('#register-summary').innerText();
      const toSummary = async () => {
        await visible('inv-intake2');
        await button('등록 단계로').click();
        await visible('inv-intake3');
      };
      const HEAD = { place_id: 1, place_name: '본점', store: '본점' };
      // 3/3을 연 뒤에 오늘 근무가 왔어요: [등록]을 누르기 전에 오늘 매장으로 바뀌어요.
      await open('checkfail');
      await visible('inv-home');
      await button('입고').click();
      await toSummary();
      check((await summary()).includes('위치: 창동'), `근무가 바뀌기 전의 3/3 요약: ${await summary()}`);
      await tellWork(HEAD);
      check((await summary()).includes('위치: 본점') && !(await summary()).includes('창동'), `3/3을 연 채 근무 매장이 바뀐 뒤: ${await summary()}`);
      await clean(step);
      // 어제 3/3까지 열어 둔 채로 오늘 다시 켰어요: 새 답이 오기 전에도 찍기 시작한 날이 보이고 어제 매장은 없어져요. 오늘 근무가 오면 그 매장이에요.
      await open('checkfail');
      await visible('inv-home');
      const began = await page.evaluate(() => {
        window.__fakeState.draft.created_at = Date.now();
        return window.__fakeState.draft.created_at;
      });
      const beganKst = new Date(began + 9 * 3_600_000);
      const beganLine = `${beganKst.getUTCMonth() + 1}/${beganKst.getUTCDate()}에 찍기 시작한 입고예요`;
      await button('입고').click();
      await toSummary();
      check((await summary()).includes('위치: 창동') && !(await summary()).includes('찍기 시작한'), `그날의 3/3 요약: ${await summary()}`);
      await page.evaluate((ms) => {
        const real = Date.now;
        Date.now = () => real() + ms;
        document.dispatchEvent(new Event('visibilitychange'));
      }, DAY);
      check((await summary()).includes(beganLine) && (await summary()).includes(`위치: ${NO_TODAY_PLACE}`) && !(await summary()).includes('창동'), `다음 날 다시 켠 3/3 요약: ${await summary()}`);
      await tellWork({ ...HEAD, as_of: Date.now() + DAY });
      check((await summary()).includes(beganLine) && (await summary()).includes('위치: 본점'), `다음 날 오늘 근무가 온 3/3 요약: ${await summary()}`);
      await clean(step);
      // 등록을 기다리는 동안 첫 화면에 다녀와도 그 사이에 바뀐 매장이에요.
      await open('checkfail');
      await visible('inv-home');
      await button('입고').click();
      await toSummary();
      await page.evaluate(() => {
        window.__fake.inv_register = () => new Promise(() => {});
      });
      await button('등록').click();
      await button('처음').click();
      await visible('inv-home');
      await tellWork(HEAD);
      await button('입고').click();
      await visible('inv-intake3');
      check((await summary()).includes('위치: 본점'), `등록하는 중에 첫 화면에 다녀온 3/3 요약: ${await summary()}`);
      await clean(step);
      // 공용 폰: [등록]에서 이름을 다시 넣은 사람의 근무 매장으로 바뀌어요.
      const signAs = async (name) => {
        await page.locator('#person-sheet').waitFor({ state: 'visible' });
        await page.locator('#person-name').fill(name);
        await page.locator('#person-pin').fill('0420');
        await page.locator('#btn-person-ok').click();
      };
      await open('shared');
      await visible('inv-home');
      await button('입고').click();
      await signAs('김시험');
      await visible('inv-intake1');
      await page.locator('#in-supplier').selectOption('4');
      await page.getByLabel('몇 대 왔나요', { exact: true }).fill('2');
      await button('찍기').click();
      await toSummary();
      check((await summary()).includes('위치: 근무 위치를 몰라요'), `이름을 다시 넣기 전의 3/3 요약: ${await summary()}`);
      await page.evaluate((head) => {
        const real = window.__fake.inv_login;
        window.__fake.inv_login = (a) => {
          const r = real(a);
          return { ...r, me: { ...r.me, person: { ...r.me.person, name: '이시험' }, work: { working: true, guess: false, unmapped: false, source: 'live', as_of: Date.now(), ...head } } };
        };
      }, HEAD);
      await button('등록').click();
      await page.locator('#person-sheet').waitFor({ state: 'visible' });
      await page.evaluate(() => {
        window.__fake.inv_register = () => new Promise(() => {});
      });
      await signAs('이시험');
      await page.locator('#person-sheet').waitFor({ state: 'hidden' });
      check((await summary()).includes('위치: 본점'), `다른 사람이 이름을 넣은 뒤의 3/3 요약: ${await summary()}`);
      await clean(step);
    }

    step = '6g2. 1/3을 연 채 근무 매장·날짜·고른 위치가 바뀌면 위치 줄도 바뀌어요(APPSTOCK-3)';
    {
      const DAY = 86_400_000;
      const NO_TODAY_CHOSEN = '오늘 근무 위치를 아직 못 받았어요';
      const placeLine = () => page.locator('#place-line').textContent();
      const toOne = async (work) => {
        await open('intake');
        await visible('inv-home');
        if (work) await tellWork(work);
        await button('입고').click();
        await visible('inv-intake1');
      };
      // 앱을 켜고 오늘 근무가 오기 전에 [입고]를 눌렀어요: 1/3을 보는 동안 오늘 근무가 오면 그 매장이에요. 치던 글은 끊기지 않아요.
      await toOne({ as_of: Date.now() - DAY });
      check((await placeLine()) === NO_TODAY_PLACE, `오늘 근무가 오기 전의 1/3: ${await placeLine()}`);
      await page.locator('#in-tracking').pressSequentially('TRACK-00');
      await tellWork({ as_of: Date.now() });
      await page.keyboard.type('31');
      check((await placeLine()) === '근무 위치: 창동', `1/3을 연 채 오늘 근무가 온 뒤: ${await placeLine()}`);
      check((await page.locator('#in-tracking').inputValue()) === 'TRACK-0031', `오늘 근무가 온 뒤 치던 송장 번호: ${await page.locator('#in-tracking').inputValue()}`);
      await clean(step);
      // 어제 1/3을 열어 둔 채로 오늘 다시 켰어요: 새 답이 오기 전에도 어제 매장은 없어지고, 오늘 근무가 오면 그 매장이에요(3/3과 같은 말).
      await toOne();
      check((await placeLine()) === '근무 위치: 창동', `그날의 1/3: ${await placeLine()}`);
      await page.evaluate((ms) => {
        const real = Date.now;
        Date.now = () => real() + ms;
        document.dispatchEvent(new Event('visibilitychange'));
      }, DAY);
      check((await placeLine()) === NO_TODAY_PLACE, `다음 날 다시 켠 1/3: ${await placeLine()}`);
      await tellWork({ place_id: 1, place_name: '본점', store: '본점', as_of: Date.now() + DAY });
      check((await placeLine()) === '근무 위치: 본점', `다음 날 오늘 근무가 온 1/3: ${await placeLine()}`);
      await clean(step);
      // 다른 위치를 골랐으면 그 위치로 들어가요: '등록할 때 오늘 근무 매장으로 정해져요'라고 하지 않아요. 고른 위치와 치던 사유는 근무가 와도 그대로예요.
      await toOne({ as_of: Date.now() - DAY });
      await button('매장이 달라요').click();
      check((await placeLine()) === NO_TODAY_PLACE, `위치를 고르기 전의 1/3: ${await placeLine()}`);
      await page.locator('#in-place').selectOption('1');
      check((await placeLine()) === NO_TODAY_CHOSEN, `다른 위치를 고른 뒤의 1/3: ${await placeLine()}`);
      await page.locator('#in-place-reason').pressSequentially('본점에서 받');
      await tellWork({ as_of: Date.now() });
      await page.keyboard.type('음');
      const otherPlace = async () => `${await page.locator('#in-place').inputValue()}|${await page.locator('#in-place-reason').inputValue()}`;
      check((await placeLine()) === '근무 위치: 창동' && (await otherPlace()) === '1|본점에서 받음', `위치를 고르는 중에 오늘 근무가 온 1/3: ${await placeLine()} · ${await otherPlace()}`);
      await tellWork({ as_of: Date.now() - DAY });
      await button('처음').click();
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      check((await placeLine()) === NO_TODAY_CHOSEN && (await otherPlace()) === '1|본점에서 받음', `다른 위치를 고른 입고를 다시 연 1/3: ${await placeLine()} · ${await otherPlace()}`);
      await page.locator('#in-place').selectOption('');
      check((await placeLine()) === NO_TODAY_PLACE, `고른 위치를 도로 비운 1/3: ${await placeLine()}`);
      await clean(step);
      // 어제 쉬어서 매장을 몰랐어도 오늘 근무가 오면 그 매장이에요('아직 못 받았어요'가 남지 않아요). 위치를 안 골라도 [찍기]가 되고 3/3도 같은 매장이에요.
      await toOne({ working: false, place_id: null, place_name: null, store: null, as_of: Date.now() - DAY });
      check((await placeLine()) === NO_TODAY_PLACE, `어제 쉰 사람의 1/3: ${await placeLine()}`);
      // 오늘 출근을 아직 안 찍었으면 찍기 전에 말해요. 위치를 골라도 같아요(서버가 안 받아요).
      await tellWork({ as_of: Date.now() });
      check((await placeLine()) === NOT_IN, `오늘 출근을 안 찍은 사람의 1/3: ${await placeLine()}`);
      await page.locator('#in-place').selectOption('1');
      check((await placeLine()) === NOT_IN, `출근을 안 찍고 위치를 고른 1/3: ${await placeLine()}`);
      await page.locator('#in-place').selectOption('');
      await tellWork({ working: true, place_id: 3, place_name: '창동', store: '창동', as_of: Date.now() });
      check((await placeLine()) === '근무 위치: 창동', `어제 쉰 사람의 오늘 근무가 온 1/3: ${await placeLine()}`);
      await page.locator('#in-supplier').selectOption('4');
      await page.getByLabel('몇 대 왔나요', { exact: true }).fill('2');
      await button('찍기').click();
      await visible('inv-intake2');
      await button('등록 단계로').click();
      await visible('inv-intake3');
      check((await page.locator('#register-place').textContent()) === '위치: 창동', `어제 쉰 사람의 3/3: ${await page.locator('#register-place').textContent()}`);
      await clean(step);
      // 출퇴근 매장이 재고 위치와 이어지지 않아 위치를 꼭 골라야 했으면, 고르라는 줄도 그대로예요([찍기]가 고르라고 하는데 줄이 다른 말을 하지 않게).
      await toOne({ place_id: null, place_name: null, store: '가상매장', unmapped: true });
      const unmappedLine = "출퇴근 매장 '가상매장'이 재고 위치와 이어지지 않았어요. 위치와 사유를 넣어 주세요";
      check((await placeLine()) === unmappedLine, `이어지지 않은 매장의 1/3: ${await placeLine()}`);
      await tellWork({ place_id: 3, place_name: '창동', store: '창동', unmapped: false });
      await page.locator('#in-supplier').selectOption('4');
      await page.getByLabel('몇 대 왔나요', { exact: true }).fill('2');
      await button('찍기').click();
      await page.locator('#intake1-msg').getByText('위치를 골라 주세요', { exact: true }).waitFor({ timeout: 3000 }).catch(() => {});
      check((await placeLine()) === unmappedLine && (await page.locator('#intake1-msg').textContent()) === '위치를 골라 주세요', `위치를 꼭 골라야 하는 1/3: ${await placeLine()} · '${await page.locator('#intake1-msg').textContent()}'`);
      await clean(step);
    }

    step = '6g3. 1/3을 연 채 근무가 이어지지 않은 매장으로 바뀌면 [찍기]에서 위치와 사유를 받아요(LEFT-7)';
    {
      // 전에는 위치 줄의 글만 바뀌고 [찍기]는 넘어가서, 폰을 다 찍고 [등록]을 눌러야 막혔어요.
      const cutLine = "출퇴근 매장 '가상매장'이 재고 위치와 이어지지 않았어요. 위치와 사유를 넣어 주세요";
      const cutWork = { place_id: null, place_name: null, store: '가상매장', unmapped: true };
      const said1 = () => page.locator('#intake1-msg').evaluate((e) => (e.hidden ? '' : e.textContent));
      /** 위치 칸이 어떤가요: '위치 줄의 글|위치 칸|사유 칸|[매장이 달라요]' */
      const place1 = () => page.evaluate(() => [document.getElementById('place-line').textContent, ...['place-pick', 'place-reason-box', 'btn-place-other'].map((id) => (document.getElementById(id).hidden ? '숨김' : '보임'))].join('|'));
      const fill1 = async (work) => {
        await open('intake');
        await visible('inv-home');
        if (work) await tellWork(work);
        await button('입고').click();
        await visible('inv-intake1');
        await page.locator('#in-supplier').selectOption('4');
        await page.getByLabel('몇 대 왔나요', { exact: true }).fill('2');
      };
      const press = async (name) => {
        await button(name).click();
        await page.waitForTimeout(200);
      };
      const scans = () => count('plugin:boxscan|scan_live');
      const vpCut = page.viewportSize();
      await page.setViewportSize({ width: 360, height: 640 });
      await fill1();
      check((await place1()) === '근무 위치: 창동|숨김|숨김|보임', `이어진 매장의 1/3: ${await place1()}`);
      await tellWork(cutWork);
      await press('찍기');
      check((await scans()) === 0 && (await said1()) === cutLine && (await place1()) === `${cutLine}|보임|보임|숨김`,
        `이어지지 않은 매장으로 바뀐 뒤 [찍기]: 카메라 ${await scans()}번 · '${await said1()}' · ${await place1()}`);
      const cutSpots = await page.evaluate(() => ['#in-place', '#in-place-reason', '#intake1-msg', '#inv-intake1 .bar'].map((q) => Math.round(document.querySelector(q).getBoundingClientRect().top)));
      check(cutSpots.every((y, i) => y >= 0 && (i === 3 || y < cutSpots[3])), `작은 화면에서 위치 칸과 글이 안 보여요: ${JSON.stringify(cutSpots)}`);
      await press('찍기');
      check((await scans()) === 0 && (await said1()) === '위치를 골라 주세요', `위치를 안 고르고 다시 [찍기]: 카메라 ${await scans()}번 · '${await said1()}'`);
      await page.locator('#in-place').selectOption('1');
      await press('찍기');
      check((await scans()) === 0 && (await said1()) === '매장이 다른 사유를 넣어 주세요', `사유 없이 [찍기]: 카메라 ${await scans()}번 · '${await said1()}'`);
      await page.locator('#in-place-reason').fill('본점에서 받음');
      await press('찍기');
      await visible('inv-intake2');
      const cutSaved = (await calls()).filter((c) => c.name === 'inv_draft_save').pop().args.draft;
      check((await scans()) === 1 && cutSaved.place_id === 1 && cutSaved.place_reason === '본점에서 받음', `위치와 사유를 넣은 [찍기]: 카메라 ${await scans()}번 · ${JSON.stringify([cutSaved.place_id, cutSaved.place_reason])}`);
      await button('등록 단계로').click();
      await visible('inv-intake3');
      check((await page.locator('#register-place').textContent()) === '위치: 본점', `고른 위치의 3/3: ${await page.locator('#register-place').textContent()}`);
      await page.setViewportSize(vpCut);
      await clean(step);
      // 찍은 뒤 돌아온 1/3의 [2/3으로]도 같아요. 미리 다른 위치와 사유를 넣어 둔 입고는 다시 묻지 않아요.
      await fill1();
      await press('찍기');
      await visible('inv-intake2');
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      await tellWork(cutWork);
      await press('2/3으로');
      check(await page.locator('#inv-intake1').isVisible() && (await said1()) === cutLine && (await place1()) === `${cutLine}|보임|보임|숨김`, `이어지지 않은 매장으로 바뀐 뒤 [2/3으로]: '${await said1()}' · ${await place1()}`);
      await fill1();
      await button('매장이 달라요').click();
      await page.locator('#in-place').selectOption('1');
      await page.locator('#in-place-reason').fill('본점에서 받음');
      await tellWork(cutWork);
      await press('찍기');
      check((await scans()) === 1 && await page.locator('#inv-intake2').isVisible(), `위치를 미리 고른 [찍기]: 카메라 ${await scans()}번 · '${await said1()}'`);
      // 근무를 몰라 안 골라도 되던 칸도, 이어지지 않은 매장인 줄 알게 되면 받아요. 끝내 모르면 전처럼 막지 않아요.
      const unknownWork = { working: false, place_id: null, place_name: null, store: null, unmapped: false };
      await fill1(unknownWork);
      await tellWork({ ...cutWork, working: true });
      await press('찍기');
      check((await scans()) === 0 && (await said1()) === cutLine, `모르던 근무가 이어지지 않은 매장으로 온 [찍기]: 카메라 ${await scans()}번 · '${await said1()}'`);
      await fill1();
      await tellWork(unknownWork);
      await press('찍기');
      check((await scans()) === 1 && await page.locator('#inv-intake2').isVisible(), `근무를 모르게 된 [찍기]: 카메라 ${await scans()}번 · '${await said1()}'`);
      await clean(step);
    }

    step = '6h. 앱을 켜고 바로 2/3으로 와도 폰 카드가 보이고 통신사가 비지 않아요(APPSTOCK-4)';
    {
      // 목록의 답을 시험이 놓아줄 때까지 붙들어요(`fail`이면 못 받은 답, 여럿이면 물은 차례대로).
      const holdLists = () => page.evaluate(() => {
        const real = window.__fake.inv_lists;
        const held = [];
        window.__fake.inv_lists = () => new Promise((ok, no) => held.push([ok, no]));
        window.__letLists = (fail) => held.splice(0).forEach(([ok, no], n) => ((Array.isArray(fail) ? fail[n] : fail) ? no({ code: 'offline', message: '서버에 닿지 않아요' }) : ok(real())));
      });
      const letLists = (fail = false) => page.evaluate((f) => window.__letLists(f), fail);
      const toTwo = async () => {
        await open('checkfail');
        await visible('inv-home');
        await holdLists();
        await page.locator('#home-doing').getByRole('button', { name: '이어 하기', exact: true }).click();
        await visible('inv-intake2');
      };
      const msg2 = () => page.locator('#intake2-msg').textContent();
      const carrier2 = () => page.locator('#in-carrier2').inputValue();
      const listsIn2 = () => page.waitForFunction(() => document.querySelectorAll('#in-carrier2 option').length === 5, null, { timeout: 3000 }).catch(() => {});
      // 목록을 기다리는 동안에도 찍은 폰·셈이 보이고, [더 찍기]는 초안의 통신사로 붙어요(빈 통신사로 붙으면 서버가 그 입고를 받지 않아요).
      await toTwo();
      await page.waitForFunction(() => document.querySelectorAll('#intake-phones article.card').length === 2, null, { timeout: 3000 }).catch(() => {});
      check((await page.locator('#intake-phones article.card').count()) === 2 && (await page.locator('#count-line').textContent()) === '찍은 2 / 넣은 2',
        `목록이 오기 전 2/3의 폰 카드·셈: ${await page.locator('#intake-phones article.card').count()} · '${await page.locator('#count-line').textContent()}'`);
      check((await msg2()) === '목록을 받는 중이에요…', `목록이 오기 전 2/3의 글: '${await msg2()}'`);
      await page.evaluate(() => {
        window.__fakeState.nextScan = [{ number: '0000021' }];
      });
      await button('더 찍기').click();
      await page.getByText('찍은 3 / 넣은 2', { exact: true }).waitFor({ timeout: 3000 }).catch(() => {});
      const begun = (await calls()).filter((c) => c.name === 'inv_draft_begin_scan').map((c) => c.args.carrier);
      check(JSON.stringify(begun) === '["SKT"]', `목록이 오기 전 [더 찍기]의 통신사: ${JSON.stringify(begun)}`);
      // 목록이 오면 고르는 목록만 바뀌고, 그 사이에 고른 통신사는 그대로예요.
      await page.locator('#in-carrier2').selectOption('unknown');
      await letLists();
      await listsIn2();
      check((await carrier2()) === 'unknown' && (await page.locator('#in-carrier2 option').count()) === 5, `목록이 온 뒤 2/3의 통신사: ${await carrier2()} · ${await page.locator('#in-carrier2 option').count()}개`);
      check(await page.locator('#intake2-msg').isHidden(), `목록이 왔는데 2/3에 글이 남았어요: '${await msg2()}'`);
      await clean(step);
      // 같은 틈에 3/3으로 갔어요: 거래처 이름은 아직 못 받았다고 하고, 목록이 오면 이름이 보여요.
      await toTwo();
      await button('등록 단계로').click();
      await visible('inv-intake3');
      const title3 = () => page.locator('#register-summary .title').textContent();
      check((await title3()) === '고른 거래처(이름을 아직 못 받았어요)', `목록이 오기 전 3/3의 거래처: ${await title3()}`);
      await letLists();
      await page.locator('#register-summary').getByText('<b>굵게</b>', { exact: true }).waitFor({ timeout: 3000 }).catch(() => {});
      check((await title3()) === '<b>굵게</b>', `목록이 온 뒤 3/3의 거래처: ${await title3()}`);
      await clean(step);
      // 목록을 못 받으면 까닭을 알리고, 초안의 통신사는 그대로예요.
      await toTwo();
      await letLists(true);
      await page.locator('#intake2-msg').getByText('목록을 받지 못했어요: 서버에 닿지 않아요', { exact: true }).waitFor({ timeout: 3000 }).catch(() => {});
      check((await msg2()) === '목록을 받지 못했어요: 서버에 닿지 않아요' && (await carrier2()) === 'SKT', `목록을 못 받은 2/3: '${await msg2()}' · ${await carrier2()}`);
      await clean(step);
      // 그 사이에 1/3을 다녀와서 세 번 물었고 1/3이 물은 것만 왔어요: 온 목록으로 통신사를 골라요.
      await toTwo();
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      await button('2/3으로').click();
      await visible('inv-intake2');
      await page.waitForFunction(() => window.__calls.filter((c) => c.name === 'inv_lists').length === 3);
      await letLists([true, false, true]);
      await listsIn2();
      check((await page.locator('#in-carrier2 option').count()) === 5 && (await carrier2()) === 'SKT' && await page.locator('#intake2-msg').isHidden(),
        `1/3이 물은 목록만 온 2/3: ${await page.locator('#in-carrier2 option').count()}개 · ${await carrier2()} · '${await msg2()}'`);
      await clean(step);
    }

    step = '5b. 검사 실패';
    await open('checkfail');
    await visible('inv-home');
    await button('입고').click();
    await visible('inv-intake2');
    await page.getByText('서버에 못 닿아 검사 못 했어요').waitFor();
    check(await button('등록 단계로').isEnabled(), '검사 실패에 [등록 단계로]가 막혔어요');
    await clean(step);

    step = '5c. 2/3에서 1/3으로 돌아가 고치기 · 이 폰 빼기 · 이 입고 버리기';
    // intake_back_to_1 · intake_drop_one_phone · intake_discard_on_2: 찍은 뒤에도 1/3의 칸을 고치고, 잘못 찍은 폰 하나를 빼고, 입고를 버릴 수 있어요.
    const lastDraftSave = async () => (await calls()).filter((c) => c.name === 'inv_draft_save').pop().args.draft;
    const checkedNow = () => page.waitForFunction(() => document.querySelector('#check-line').textContent.startsWith('새로 들어옴'));
    await open('intake');
    await visible('inv-home');
    await button('입고').click();
    await visible('inv-intake1');
    check(await page.locator('#btn-to-2').isHidden(), '찍은 폰이 없는데 1/3에 [2/3으로]가 보여요');
    await page.locator('#in-supplier').selectOption('4');
    await page.locator('#in-declared').fill('2');
    await button('찍기').click();
    await visible('inv-intake2');
    await checkedNow();
    await button('← 1/3으로').click();
    await visible('inv-intake1');
    check((await page.locator('#in-supplier').inputValue()) === '4' && (await page.locator('#in-declared').inputValue()) === '2',
      `돌아온 1/3의 칸이 초안과 달라요: 거래처 ${await page.locator('#in-supplier').inputValue()} · 대수 ${await page.locator('#in-declared').inputValue()}`);
    check(await button('2/3으로').isVisible(), '찍은 폰이 있는데 1/3에 [2/3으로]가 없어요');
    await shot('intake1-back');
    // 빠진 칸이 있으면 넘어가지 않고 그 글을 보여요
    await page.locator('#in-declared').fill('');
    await button('2/3으로').click();
    await page.locator('#intake1-msg').getByText('몇 대 왔는지 넣어 주세요').waitFor();
    check(await page.locator('#inv-intake2').isHidden(), '대수가 빠졌는데 2/3으로 넘어갔어요');
    await page.locator('#in-supplier').selectOption('5');
    await page.locator('#in-declared').fill('3');
    await button('2/3으로').click();
    await visible('inv-intake2');
    await checkedNow();
    check((await page.locator('#intake-phones article.card').count()) === 2, `1/3을 다녀오니 찍은 폰이 ${await page.locator('#intake-phones article.card').count()}대예요`);
    let backSaved = await lastDraftSave();
    check(backSaved.supplier_id === 5 && backSaved.declared_count === 3 && backSaved.phones.length === 2,
      `1/3에서 고친 값이 초안에 없어요: ${JSON.stringify({ s: backSaved.supplier_id, n: backSaved.declared_count, p: backSaved.phones.length })}`);
    check((await page.locator('#count-bar').textContent()) === '찍은 2 / 넣은 3 · 막힘 1', `고친 뒤 아래 줄: ${await page.locator('#count-bar').textContent()}`);
    check((await count('plugin:boxscan|scan_live')) === 1, '1/3을 다녀오면서 다시 찍었어요');
    await shot('intake2-back');
    // [이 폰 빼기]: 한 번 묻고(취소하면 그대로) 그 폰만 빼요. 0단계 카드 단추(이름표)는 건드리지 않아요.
    const takenCard = page.locator('#intake-phones article.card').filter({ hasText: 'TESTSN0001' });
    const outSheet = page.locator('#confirm-sheet');
    await takenCard.getByRole('button', { name: '이 폰 빼기', exact: true }).click();
    await outSheet.waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === 'TESTSN0001 · 이 폰을 입고에서 뺄까요?', `[이 폰 빼기] 확인 글: ${await page.locator('#confirm-text').textContent()}`);
    await outSheet.getByRole('button', { name: '취소', exact: true }).click();
    check((await page.locator('#intake-phones article.card').count()) === 2 && (await lastDraftSave()).phones.length === 2, '[취소]인데 폰을 뺐어요');
    const checksBefore = await count('inv_check');
    await takenCard.getByRole('button', { name: '이 폰 빼기', exact: true }).click();
    await outSheet.waitFor({ state: 'visible' });
    await outSheet.getByRole('button', { name: '확인', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('#intake-phones article.card').length === 1);
    // 뺀 뒤에 다시 검사해요: 막힌 폰을 뺐으니 막힘이 없어요
    await page.waitForFunction((k) => window.__calls.filter((c) => c.name === 'inv_check').length > k
      && document.querySelector('#check-line').textContent.startsWith('새로 들어옴'), checksBefore);
    check(!(await page.locator('#check-line').textContent()).includes('막힘'), `막힌 폰을 뺐는데 검사 줄: ${await page.locator('#check-line').textContent()}`);
    check((await page.locator('#count-bar').textContent()) === '찍은 1 / 넣은 3', `뺀 뒤 아래 줄: ${await page.locator('#count-bar').textContent()}`);
    check((await page.locator('#intake2-msg').textContent()) === '뺐어요: TESTSN0001', `뺀 뒤 글: ${await page.locator('#intake2-msg').textContent()}`);
    backSaved = await lastDraftSave();
    check(JSON.stringify(backSaved.phones.map((p) => p.phone.number)) === JSON.stringify(['0000001']), `뺀 뒤 초안의 폰: ${JSON.stringify(backSaved.phones.map((p) => p.phone.number))}`);
    check((await count('plugin:boxscan|set_model')) === 0, '[이 폰 빼기]가 이름표를 건드렸어요');
    // 2/3의 [이 입고 버리기]: 두 번 묻고 초안을 지운 뒤 첫 화면
    await button('이 입고 버리기').click();
    await outSheet.waitFor({ state: 'visible' });
    await outSheet.getByRole('button', { name: '확인', exact: true }).click();
    await page.locator('#confirm-text[data-step="2"]').waitFor();
    check((await count('inv_draft_drop')) === 0, '한 번만 확인했는데 입고를 버렸어요');
    await outSheet.getByRole('button', { name: '확인', exact: true }).click();
    await visible('inv-home');
    check((await count('inv_draft_drop')) === 1, `[이 입고 버리기]가 inv_draft_drop을 ${await count('inv_draft_drop')}번 불렀어요`);
    await clean(step);
    // discard_while_checking: 검사 답을 기다리는 사이에 버려도 화면 오류가 없어요(답이 온 뒤 지운 초안을 다시 그리지 않아요).
    await open('checkfail');
    await visible('inv-home');
    await page.evaluate(() => {
      window.__fake.inv_check = () => new Promise((ok, no) => setTimeout(() => no({ code: 'unreachable', message: '서버에 닿지 않아요', retry_after_s: null }), 1500));
    });
    await button('입고').click();
    await visible('inv-intake2');
    await button('이 입고 버리기').click();
    await outSheet.waitFor({ state: 'visible' });
    await outSheet.getByRole('button', { name: '확인', exact: true }).click();
    await page.locator('#confirm-text[data-step="2"]').waitFor();
    await outSheet.getByRole('button', { name: '확인', exact: true }).click();
    await visible('inv-home');
    check((await page.locator('#check-line').textContent()).startsWith('서버에 검사하는 중'), '검사 답이 오기 전에 버리지 못했어요(시험 전제)');
    await page.waitForTimeout(1700);
    await clean(step);

    step = '5d. 몇 대 왔나요는 1~9999 · 이미 큰 수가 든 초안도 1/3에서 고쳐요';
    // declared_over_9999_blocked · stuck_draft_can_be_fixed: [등록]이 받지 않는 수는 1/3에서 바로 막고, 예전 판에서 그런 수가 든 초안도 고칠 수 있어요.
    await open('intake');
    await visible('inv-home');
    await button('입고').click();
    await visible('inv-intake1');
    await page.locator('#in-supplier').selectOption('4');
    await page.locator('#in-declared').fill('10000');
    await button('찍기').click();
    await page.locator('#intake1-msg').getByText('몇 대 왔는지는 1~9999로 넣어 주세요').waitFor();
    check((await count('plugin:boxscan|scan_live')) === 0 && (await count('inv_draft_begin_scan')) === 0, '9999를 넘는 대수인데 찍기를 열었어요');
    check(await page.locator('#inv-intake1').isVisible(), '9999를 넘는 대수인데 1/3을 떠났어요');
    await open('checkfail');
    await visible('inv-home');
    await page.evaluate(() => { window.__fakeState.draft.declared_count = 1234567; });
    await button('입고').click();
    await visible('inv-intake2');
    await button('← 1/3으로').click();
    await visible('inv-intake1');
    check((await page.locator('#in-declared').inputValue()) === '1234567', `초안의 큰 대수가 1/3에 안 보여요: ${await page.locator('#in-declared').inputValue()}`);
    await button('2/3으로').click();
    await page.locator('#intake1-msg').getByText('몇 대 왔는지는 1~9999로 넣어 주세요').waitFor();
    await page.locator('#in-declared').fill('2');
    await button('2/3으로').click();
    await visible('inv-intake2');
    check((await lastDraftSave()).declared_count === 2, `고친 대수가 초안에 없어요: ${(await lastDraftSave()).declared_count}`);
    await clean(step);

    step = '5e. 1/3에서 통신사를 바꾸면 찍은 폰도 바꿀지 물어요';
    // intake_carrier_follows(점검 MFLOWAPP-2): 폰은 찍을 때 통신사를 받아요. [← 1/3으로] 뒤 통신사를 바꾸면 찍은 폰에도 줄지 한 번 묻고, [바꾸기]면 바꿔요.
    await open('intake');
    await visible('inv-home');
    await button('입고').click();
    await visible('inv-intake1');
    await page.locator('#in-supplier').selectOption('4');
    await page.locator('#in-declared').fill('2');
    await button('찍기').click();
    await visible('inv-intake2');
    await checkedNow();
    const cardCarriers = async () => JSON.stringify(await page.locator('#intake-phones article.card .carrier').allTextContents());
    const savedCarriers = async () => { const d = await lastDraftSave(); return JSON.stringify([d.carrier, ...d.phones.map((p) => p.carrier)]); };
    check((await cardCarriers()) === JSON.stringify(['통신사 SKT', '통신사 SKT']), `찍은 폰의 통신사(시험 전제): ${await cardCarriers()}`);
    const followSheet = page.locator('#confirm-sheet');
    await button('← 1/3으로').click();
    await visible('inv-intake1');
    await page.locator('#in-carrier').selectOption('KT');
    await button('2/3으로').click();
    await followSheet.waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === '찍은 폰 2대의 통신사도 KT로 바꿀까요?', `통신사 물음 글: ${await page.locator('#confirm-text').textContent()}`);
    check((await page.locator('#btn-confirm-ok').textContent()) === '바꾸기' && (await page.locator('#btn-confirm-cancel').textContent()) === '그대로 두기',
      `통신사 물음 단추: ${await page.locator('#btn-confirm-ok').textContent()} · ${await page.locator('#btn-confirm-cancel').textContent()}`);
    await page.locator('#btn-confirm-ok').click();
    await visible('inv-intake2');
    await page.waitForFunction(() => document.querySelector('#carrier-line').textContent === '통신사별 · KT 2대');
    check((await cardCarriers()) === JSON.stringify(['통신사 KT', '통신사 KT']), `[바꾸기] 뒤 카드의 통신사: ${await cardCarriers()}`);
    check((await savedCarriers()) === JSON.stringify(['KT', 'KT', 'KT']), `[바꾸기] 뒤 초안의 통신사: ${await savedCarriers()}`);
    // [그대로 두기]: 찍은 폰은 그대로, 다음에 찍을 통신사만 바뀌어요. 같은 바뀜은 다시 묻지 않아요.
    await button('← 1/3으로').click();
    await visible('inv-intake1');
    check((await page.locator('#in-carrier').inputValue()) === 'KT', `돌아온 1/3의 통신사: ${await page.locator('#in-carrier').inputValue()}`);
    await page.locator('#in-carrier').selectOption('LG U+');
    await button('2/3으로').click();
    await followSheet.waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === '찍은 폰 2대의 통신사도 LG U+로 바꿀까요?', `통신사 물음 글: ${await page.locator('#confirm-text').textContent()}`);
    await page.locator('#btn-confirm-cancel').click();
    await visible('inv-intake2');
    check((await page.locator('#carrier-line').textContent()) === '통신사별 · KT 2대', `[그대로 두기] 뒤 통신사별: ${await page.locator('#carrier-line').textContent()}`);
    check((await savedCarriers()) === JSON.stringify(['LG U+', 'KT', 'KT']), `[그대로 두기] 뒤 초안의 통신사: ${await savedCarriers()}`);
    check((await page.locator('#btn-confirm-ok').textContent()) === '확인' && (await page.locator('#btn-confirm-cancel').textContent()) === '취소', '물음 단추 글이 원래대로 돌아오지 않았어요');
    await button('← 1/3으로').click();
    await visible('inv-intake1');
    await button('2/3으로').click();
    await visible('inv-intake2');
    check(await followSheet.isHidden(), '통신사를 안 바꿨는데 물었어요');
    check((await count('plugin:boxscan|scan_live')) === 1, '1/3을 다녀오면서 다시 찍었어요');
    // 물음에서 폰 뒤로 가기(APPSTOCK-8): 어느 쪽도 고르지 않았으니 2/3이나 찍는 화면으로 넘어가지 않고 첫 화면에 있어요. 다음에 다시 물어요.
    await button('← 1/3으로').click();
    await visible('inv-intake1');
    await page.locator('#in-carrier').selectOption('KT');
    await button('2/3으로').click();
    await visible('inv-intake2');
    await checkedNow();
    const followCounts = async () => JSON.stringify([await count('inv_draft_save'), await count('inv_draft_begin_scan'), await count('plugin:boxscan|scan_live')]);
    for (const go of ['2/3으로', '찍기', '2/3으로']) {
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      check((await page.locator('#in-carrier').inputValue()) === 'KT', `답하지 않은 통신사가 남았어요: ${await page.locator('#in-carrier').inputValue()}`);
      await page.locator('#in-carrier').selectOption('자급제');
      await button(go).click();
      await followSheet.waitFor({ state: 'visible' });
      check((await page.locator('#confirm-text').textContent()) === '찍은 폰 2대의 통신사도 자급제로 바꿀까요?', `통신사 물음 글: ${await page.locator('#confirm-text').textContent()}`);
      const beforeBack = await followCounts();
      await page.goBack();
      await page.waitForTimeout(500);
      check(await page.locator('#inv-home').isVisible() && await followSheet.isHidden(),
        `[${go}]의 통신사 물음에서 뒤로 가기를 눌렀는데 첫 화면이 아니에요: ${await page.evaluate(() => [...document.querySelectorAll('main')].find((m) => !m.hidden).id)}`);
      check((await followCounts()) === beforeBack, `물음에 답하지 않았는데 저장하거나 찍었어요(저장·찍기 시작·찍기): ${beforeBack} → ${await followCounts()}`);
      await page.locator('#home-doing').getByRole('button', { name: '이어 하기', exact: true }).click();
      await visible('inv-intake2');
      await checkedNow();
      check((await savedCarriers()) === JSON.stringify(['KT', 'KT', 'KT']), `물음에 답하지 않은 뒤 초안의 통신사: ${await savedCarriers()}`);
    }
    await clean(step);

    step = '5f. 1/3에 적은 것은 [처음]·뒤로 가기로 나가도 남아 있어요(APPSTOCK-7)';
    {
      const at1 = async () => ({
        supplier: await page.locator('#in-supplier').inputValue(), name: await page.locator('#in-supplier-name').inputValue(),
        method: await page.locator('#in-method').inputValue(), tracking: await page.locator('#in-tracking').inputValue(),
        declared: await page.locator('#in-declared').inputValue(), note: await page.locator('#in-note').inputValue(),
        carrier: await page.locator('#in-carrier').inputValue(),
      });
      const same = async (want, why) => {
        const now = await at1();
        check(JSON.stringify(now) === JSON.stringify(want), `${why}: ${JSON.stringify(now)}`);
      };
      const drafts = async () => (await calls()).filter((c) => c.name === 'inv_draft_save').map((c) => c.args.draft);
      // (1) 폰이 아직 없는 입고: 폰 뒤로 가기로 나갔다가 다시 열어도 적은 것이 그대로예요(통신사는 거래처를 고를 때 바뀐 것도).
      await open('intake');
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      await page.locator('#in-supplier').selectOption('4');
      await page.locator('#in-tracking').fill('SONG-12');
      await page.locator('#in-declared').fill('5');
      await page.goBack();
      await visible('inv-home');
      await page.waitForTimeout(300);
      await button('입고').click();
      await visible('inv-intake1');
      await same({ supplier: '4', name: '', method: 'parcel', tracking: 'SONG-12', declared: '5', note: '', carrier: 'SKT' }, '뒤로 가기로 나갔다가 다시 연 1/3의 칸');
      check(await page.locator('#btn-to-2').isHidden(), '찍은 폰이 없는데 1/3에 [2/3으로]가 보여요');
      // [처음]으로 나가도 같아요: 받은 방식 · 비고 · 통신사.
      await page.locator('#in-method').selectOption('quick');
      await page.locator('#in-note').fill('가상 비고');
      await page.locator('#in-carrier').selectOption('KT');
      await button('처음').click();
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      await same({ supplier: '4', name: '', method: 'quick', tracking: 'SONG-12', declared: '5', note: '가상 비고', carrier: 'KT' }, '[처음]으로 나갔다가 다시 연 1/3의 칸');
      // [목록에 없어요]로 거래처를 비우고 나가면 비운 대로예요(전 거래처가 말없이 돌아오지 않아요).
      await button('목록에 없어요').click();
      await button('처음').click();
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      check((await page.locator('#in-supplier').inputValue()) === '', `비우고 나간 거래처가 돌아왔어요: ${await page.locator('#in-supplier').inputValue()}`);
      // 목록에 없는 거래처의 이름도 남아요. 너무 큰 대수(9999 넘게)는 남기지 않아요.
      await button('목록에 없어요').click();
      await page.locator('#in-supplier-name').fill('가상대리점');
      await page.locator('#in-declared').fill('50000');
      await button('처음').click();
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      check(await page.locator('#supplier-name-box').isVisible(), '적은 거래처 이름 칸이 안 보여요');
      await same({ supplier: '', name: '가상대리점', method: 'quick', tracking: 'SONG-12', declared: '5', note: '가상 비고', carrier: 'KT' }, '거래처 이름을 적고 나갔다가 다시 연 1/3의 칸');
      check((await drafts()).every((d) => d.declared_count == null || d.declared_count <= 9999), '9999가 넘는 대수를 저장했어요');
      await clean(step);
      // (2) 찍은 폰이 있을 때: [← 1/3으로]에서 거래처를 바로잡고 [처음]으로 나가도 3/3은 바로잡은 거래처예요.
      await page.locator('#in-supplier').selectOption('4');
      await page.locator('#in-declared').fill('2');
      await button('찍기').click();
      await visible('inv-intake2');
      await checkedNow();
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      await page.locator('#in-supplier').selectOption('5');
      await button('처음').click();
      await visible('inv-home');
      await page.locator('#home-doing').getByRole('button', { name: '이어 하기', exact: true }).click();
      await visible('inv-intake2');
      await checkedNow();
      await button('등록 단계로').click();
      await visible('inv-intake3');
      check((await page.locator('#register-summary .title').textContent()) === '시험거래처', `바로잡은 거래처가 3/3에 없어요: ${await page.locator('#register-summary .title').textContent()}`);
      // 통신사만은 폰에도 줄지 물어봐야 해서 [2/3으로]·[찍기]에서만 저장해요: 바꾸고 그냥 나가면 전 통신사 그대로고, 다시 바꾸면 그때 물어요.
      // 전 통신사는 (1)에서 사람이 고른 KT예요: 그 뒤에 거래처를 다시 골라도 거래처의 통신사로 안 바뀌어요(PA-통신사).
      await button('← 2/3으로').click();
      await visible('inv-intake2');
      await checkedNow();
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      await page.locator('#in-carrier').selectOption('LG U+');
      // 빠진 칸이 있어 못 넘어간 뒤에 다른 칸을 고쳐 저장해도, 아직 안 물은 통신사는 저장하지 않아요.
      await page.locator('#in-declared').fill('');
      await button('2/3으로').click();
      await page.locator('#intake1-msg').getByText('몇 대 왔는지 넣어 주세요').waitFor();
      await page.locator('#in-declared').fill('2');
      await button('처음').click();
      await visible('inv-home');
      check((await drafts()).pop().declared_count === 2, `고친 대수를 저장하지 않았어요: ${(await drafts()).pop().declared_count}`);
      check((await drafts()).pop().carrier === 'KT', `묻지 않고 통신사를 저장했어요: ${(await drafts()).pop().carrier}`);
      await page.locator('#home-doing').getByRole('button', { name: '이어 하기', exact: true }).click();
      await visible('inv-intake2');
      await checkedNow();
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      check((await page.locator('#in-carrier').inputValue()) === 'KT', `다시 연 1/3의 통신사: ${await page.locator('#in-carrier').inputValue()}`);
      await page.locator('#in-carrier').selectOption('LG U+');
      await button('2/3으로').click();
      await followSheet.waitFor({ state: 'visible' });
      check((await page.locator('#confirm-text').textContent()) === '찍은 폰 2대의 통신사도 LG U+로 바꿀까요?', `통신사 물음 글: ${await page.locator('#confirm-text').textContent()}`);
      await page.locator('#btn-confirm-cancel').click();
      await visible('inv-intake2');
      await checkedNow();
      await clean(step);
      // (3) 저장은 차례대로: 앞 저장이 늦어도 뒤 저장·찍기가 앞지르지 않아요(옛 칸이 새 칸을 덮거나 '찍는 중' 표시를 지우지 않게).
      await open('intake');
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      await page.evaluate(() => {
        const f = window.__fake;
        const keep = f.inv_draft_save;
        const begin = f.inv_draft_begin_scan;
        let left = 0;
        let nth = 0;
        window.__order = { overlap: 0, atBegin: [] };
        f.inv_draft_save = async (a) => {
          nth += 1;
          if (left) window.__order.overlap += 1;
          left += 1;
          if (nth === 1) await new Promise((ok) => setTimeout(ok, 700));
          left -= 1;
          return keep(a);
        };
        f.inv_draft_begin_scan = (a) => { window.__order.atBegin.push(left); return begin(a); };
      });
      await page.locator('#in-supplier').selectOption('4');
      await page.locator('#in-declared').fill('2');
      await button('찍기').click();
      await visible('inv-intake2');
      await checkedNow();
      const order = await page.evaluate(() => window.__order);
      check(order.overlap === 0 && JSON.stringify(order.atBegin) === '[0]', `저장이 겹치거나 저장이 끝나기 전에 찍기로 넘어갔어요: ${JSON.stringify(order)}`);
      check((await page.evaluate(() => window.__fakeState.draft.declared_count)) === 2, '늦게 끝난 앞 저장이 새 대수를 덮었어요');
      await clean(step);
      // (4) 적고 바로 [이 입고 버리기]: 버린 뒤에 저장이 와서 되살아나지 않아요.
      await open('intake');
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      await page.evaluate(() => {
        const keep = window.__fake.inv_draft_save;
        window.__fake.inv_draft_save = async (a) => { await new Promise((ok) => setTimeout(ok, 1500)); return keep(a); };
      });
      await page.locator('#in-supplier').selectOption('4');
      await page.locator('#in-declared').fill('7');
      // 저장이 늦는 사이에 나갔다가 바로 다시 열어도 적은 것이 보여요.
      await button('처음').click();
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      check((await page.locator('#in-supplier').inputValue()) === '4' && (await page.locator('#in-declared').inputValue()) === '7',
        `저장이 늦는 사이에 다시 연 1/3의 칸: ${JSON.stringify(await at1())}`);
      await page.locator('#in-declared').fill('8');
      await button('이 입고 버리기').click();
      for (const stepNo of ['1', '2']) {
        await page.locator(`#confirm-text[data-step="${stepNo}"]`).waitFor();
        await page.locator('#btn-confirm-ok').click();
      }
      await visible('inv-home');
      await page.waitForTimeout(1800);
      check((await page.evaluate(() => window.__fakeState.draft)) === null, '버린 입고가 늦은 저장으로 되살아났어요');
      await clean(step);
    }

    step = '5g. [붙여넣기]로 입고 끝까지: 복사한 글 하나로 거래처 · 통신사 · 송장 · 대수까지(PA-2)';
    {
      // paste_intake_end_to_end: 누를 때 한 번만 읽고, 보여 준 다음 [넣기]여야 넣고, 다시 치기 · 라벨 사진 없이 등록돼요.
      const allNew = () => page.evaluate(() => {
        window.__fake.inv_check = () => {
          const units = window.__fakeState.draft.phones.map(({ phone: p }) => ({ brand: p.brand === '아이폰' ? 'apple' : 'samsung', number: p.number, verdict: 'new', model: null }));
          return { units, counts: { new: units.length } };
        };
      });
      const copy = (text) => page.evaluate((t) => { window.__fakeState.clip = t; }, text);
      const reads = () => count('plugin:boxscan|read_clipboard');
      const sheetText = (id) => page.locator(`#${id}`).innerText();
      const nowDraft = () => page.evaluate(() => window.__fakeState.draft);
      await open('intake');
      await visible('inv-home');
      await allNew();
      await copy('시험거래처에서 총 3대 보내드립니다\nSM-S942N_256G 블랙 LGU+\n1234567\n0000001\n아이폰17 256 실버 LGU+\nQW3RT5YU8P\n송장 1234-5678-9012');
      await button('입고').click();
      await visible('inv-intake1');
      check((await reads()) === 0, '누르지 않았는데 클립보드를 읽었어요');
      await page.locator('#btn-paste1').click();
      await visible('paste-sheet');
      check((await reads()) === 1, `[붙여넣기] 한 번에 클립보드를 ${await reads()}번 읽었어요`);
      check((await sheetText('paste-title')) === '3대를 읽었어요', `창 제목: ${await sheetText('paste-title')}`);
      check((await sheetText('paste-infos')).includes('같이 넣어요: 거래처 시험거래처 · 통신사 LG U+ · 송장 번호 123456789012 · 온 대수 3'), `같이 넣는 칸: ${await sheetText('paste-infos')}`);
      check(await page.locator('#in-paste').isHidden() && await page.locator('#btn-paste-again').isHidden(), '읽었는데 붙이는 칸이나 [다시 붙여넣기]가 보여요');
      const listed = await page.locator('#paste-rows li').allInnerTexts();
      check(listed.length === 3 && listed[0].includes('1234567') && listed[0].includes('SM-S942N_256G 블랙') && listed[2].includes('QW3RT5YU8P 아이폰17 256 실버'), `읽은 폰 목록: ${JSON.stringify(listed)}`);
      check((await nowDraft()).phones.length === 0, '[넣기]를 누르지 않았는데 넣었어요');
      await shot('paste-sheet');
      // serials_at_the_bottom: 맨 아래에 일련번호만 한 줄에 하나씩 모아 있고, 한 번 눌러 모두 복사해요
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
      const clip = () => page.evaluate(() => navigator.clipboard.readText());
      const serials = page.locator('#paste-numbers');
      const copyAll = page.locator('#btn-paste-copy');
      check((await sheetText('paste-serials-title')) === '일련번호만 모음 3개' && (await serials.textContent()) === '1234567\n0000001\nQW3RT5YU8P', `일련번호 모음: ${await sheetText('paste-serials-title')} · ${await serials.textContent()}`);
      check((await copyAll.textContent()) === '일련번호 3개 복사' && await page.evaluate(() => document.getElementById('paste-list').getBoundingClientRect().bottom <= document.getElementById('btn-paste-copy').getBoundingClientRect().top), '복사 단추가 목록 아래에 없어요');
      await copyAll.click();
      await page.locator('#paste-copied').getByText('일련번호 3개를 복사했어요').waitFor();
      check((await clip()) === '1234567\n0000001\nQW3RT5YU8P', `복사한 글: ${JSON.stringify(await clip())}`);
      check((await sheetText('paste-copied')).endsWith('0으로 시작하는 번호는 시트에 붙이면 앞의 0이 빠져요') && await page.evaluate(() => document.activeElement.id) === 'btn-paste-copy', '앞의 0을 안 말했거나 커서가 딴 데로 갔어요');
      await page.locator('#btn-paste-ok').click();
      await visible('inv-intake2');
      check((await serials.textContent()) === '' && await copyAll.isHidden(), '창을 닫았는데 모은 번호가 남아 있어요');
      check(await page.locator('#paste-sheet').isHidden(), '[넣기] 뒤에도 창이 떠 있어요');
      await page.waitForFunction(() => document.querySelector('#check-line').textContent === '새로 들어옴 3대');
      const cards = page.locator('#intake-phones article.card');
      check((await cards.count()) === 3 && (await page.locator('#count-bar').textContent()) === '찍은 3 / 넣은 3', `붙인 뒤 2/3: ${await cards.count()}장 · ${await page.locator('#count-bar').textContent()}`);
      check((await page.locator('#intake2-msg').textContent()) === '3대를 넣었어요', `넣은 뒤 글: ${await page.locator('#intake2-msg').textContent()}`);
      const first = cards.filter({ hasText: '1234567' });
      check((await first.locator('.model').textContent()) === 'SM-S942N_256G 블랙' && (await first.locator('.from').textContent()) === '붙인 글', `붙인 폰의 모델: ${await first.locator('.model-row').textContent()}`);
      check((await first.locator('.title').textContent()).endsWith('갤럭시 · 붙여 넣음'), `붙인 폰의 머리: ${await first.locator('.title').textContent()}`);
      check((await page.locator('#intake-phones .retype-box').count()) === 0, '붙인 폰을 한 번 더 치라고 해요');
      check((await page.locator('#carrier-line').textContent()) === '통신사별 · LG U+ 3대', `통신사별: ${await page.locator('#carrier-line').textContent()}`);
      let d = await nowDraft();
      check(JSON.stringify([d.supplier_id, d.tracking_no, d.declared_count, d.carrier, d.phones.map((x) => x.phone.source)]) === JSON.stringify([5, '123456789012', 3, 'LG U+', ['붙임', '붙임', '붙임']]),
        `넣은 뒤 초안: ${JSON.stringify([d.supplier_id, d.tracking_no, d.declared_count, d.carrier, d.phones.map((x) => x.phone.source)])}`);
      check(d.phones.every((x) => x.shown === null) && d.phones[0].phone.pasted.name_text === 'SM-S942N_256G 블랙', '붙인 모델 글을 앱이 정한 이름으로 보냈어요(서버가 상품 표에서 찾아야 해요)');
      await shot('paste-intake2');
      // 같은 글을 또 붙이면 넣을 것이 없어요: [넣기] 대신 [다시 붙여넣기]예요.
      await page.locator('#btn-paste2').click();
      await visible('paste-sheet');
      check((await sheetText('paste-infos')).includes('모두 이미 목록에 있어요') && await page.locator('#btn-paste-ok').isHidden() && await page.locator('#btn-paste-again').isVisible(), `같은 글을 또 붙인 창: ${await sheetText('paste-infos')}`);
      // 그 사이에 다른 글을 복사해 오면 창을 닫지 않고 다시 읽어요. 이미 있는 번호는 건너뛰고 몇 대인지 말해요.
      await copy('SM-S942N_256G 블랙\n1234567\n7654321');
      await page.locator('#btn-paste-again').click();
      await page.waitForFunction(() => document.querySelector('#paste-title').textContent === '2대를 읽었어요');
      check((await sheetText('paste-infos')).includes('이미 목록에 있는 1대는 건너뛰어요'), `건너뛴 수: ${await sheetText('paste-infos')}`);
      // 웹뷰가 옛 복사를 막아도 새 방법으로 복사하고, 둘 다 막히면 길게 눌러 복사하라고 해요. 이미 있던 번호도 같이예요
      await page.evaluate(() => { window.__old = document.execCommand; document.execCommand = () => false; });
      await copyAll.click();
      await page.locator('#paste-copied').getByText('일련번호 2개를 복사했어요').waitFor();
      check((await clip()) === '1234567\n7654321', `새 방법으로 복사한 글: ${JSON.stringify(await clip())}`);
      await page.evaluate(() => { window.__new = navigator.clipboard.writeText; navigator.clipboard.writeText = async () => { throw new Error('막혔어요'); }; });
      await copyAll.click();
      await page.locator('#paste-copied').getByText('복사가 안 됐어요. 위의 번호를 길게 눌러 복사해 주세요').waitFor();
      await page.evaluate(() => { document.execCommand = window.__old; navigator.clipboard.writeText = window.__new; });
      await page.locator('#btn-paste-ok').click();
      await page.waitForFunction(() => document.querySelectorAll('#intake-phones article.card').length === 4);
      check((await page.locator('#intake2-msg').textContent()) === '1대를 넣었어요 · 이미 있던 1대는 건너뛰었어요', `두 번째로 넣은 뒤 글: ${await page.locator('#intake2-msg').textContent()}`);
      check((await page.locator('#count-bar').textContent()) === '찍은 4 / 넣은 4', `글을 더 붙였는데 온 대수가 안 늘었어요: ${await page.locator('#count-bar').textContent()}`);
      // 찍은 폰과 섞여도 돼요. 붙인 번호를 박스에서 찍으면 찍은 것이 돼요(모델 글은 남아요).
      await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '1234567', raw: 'SMS942NK1234567A', code: 'SMS942NK' }, { number: '0000005' }]; });
      await button('더 찍기').click();
      await page.waitForFunction(() => document.querySelectorAll('#intake-phones article.card').length === 5);
      check((await cards.filter({ hasText: '1234567' }).locator('.title').textContent()).endsWith('자동으로 읽음'), '붙인 번호를 찍었는데 찍은 것으로 바뀌지 않았어요');
      check((await cards.filter({ hasText: '1234567' }).locator('.model').textContent()) === 'SM-S942N_256G 블랙', '찍은 뒤 붙인 모델 글이 사라졌어요');
      // 나갔다 와도 그대로예요.
      await page.locator('#inv-intake2 .bar .back').click();
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake2');
      await page.waitForFunction(() => document.querySelectorAll('#intake-phones article.card').length === 5 && document.querySelector('#check-line').textContent.startsWith('새로 들어옴'));
      // 글에 없던 폰을 찍었으면 온 대수와 달라요: 저절로 채운 대수가 따라가면 대수 확인이 늘 맞아 보여요.
      check((await page.locator('#count-bar').textContent()) === '찍은 5 / 넣은 4' && await page.locator('#count-reason-box').isVisible(), `다시 연 2/3: ${await page.locator('#count-bar').textContent()}`);
      await page.locator('#in-count-reason').fill('글에 없던 폰 1대가 더 왔어요');
      await page.locator('#in-count-reason').blur();
      await button('등록 단계로').click();
      await visible('inv-intake3');
      await button('등록', true).click();
      await page.getByText('등록했어요 · 확인 대기 5대').waitFor();
      const sent = (await calls()).filter((c) => c.name === 'inv_register').pop();
      check(JSON.stringify(sent.args.retyped) === '{}', `붙인 폰을 다시 친 번호로 보냈어요: ${JSON.stringify(sent.args)}`);
      // 등록한 뒤에도 방금 넣은 번호를 한 번에 복사해요
      await button('일련번호 5개 복사').click();
      await page.locator('#kakao-msg').getByText('일련번호 5개를 복사했어요').waitFor();
      check((await clip()).split('\n').sort().join() === '0000001,0000005,1234567,7654321,QW3RT5YU8P', `등록한 뒤에 복사한 글: ${JSON.stringify(await clip())}`);
      check((await reads()) === 3, `클립보드를 누른 수(3)와 다르게 ${await reads()}번 읽었어요`);
      await clean(step);
    }

    step = '5g2. 저절로 채운 온 대수는 그 뒤에 찍거나 뺀 폰을 안 따라가요: 잘못 적힌 번호와 막힌 번호가 대수 확인에서 보여요(PA-2)';
    {
      // auto_count_does_not_follow_scans: 따라가면 '찍은 4 / 넣은 4'라 없는 폰(글의 틀린 번호)이 그대로 등록돼요.
      const bar = () => page.locator('#count-bar').textContent();
      const line = () => page.locator('#count-line').textContent();
      const differs = () => page.locator('#count-reason-box').isVisible();
      const start = async (blocked) => {
        await open('intake');
        await visible('inv-home');
        await page.evaluate((held) => {
          window.__fake.inv_check = () => {
            const units = window.__fakeState.draft.phones.map(({ phone: p }) => ({ brand: 'samsung', number: p.number, verdict: held.includes(p.number) ? 'blocked' : 'new', model: null }));
            const n = units.filter((u) => u.verdict === 'blocked').length;
            return { units, counts: { new: units.length - n, blocked: n } };
          };
          window.__fakeState.clip = 'SM-S942N_256G 블랙 3대 보냅니다\n1234576\n7654321\n3456789';
        }, blocked);
        await button('입고').click();
        await visible('inv-intake1');
        await page.locator('#in-supplier').selectOption('4');
        await page.locator('#btn-paste1').click();
        await visible('paste-sheet');
        await page.locator('#btn-paste-ok').click();
        await visible('inv-intake2');
        await page.waitForFunction(() => document.querySelector('#check-line').textContent.startsWith('새로 들어옴'));
      };
      // (가) 글의 첫 번호가 틀렸어요(진짜 박스는 1234567). 박스 셋을 찍으면 넷이고, 안 찍은 번호를 말해요.
      await start([]);
      check((await bar()) === '찍은 3 / 넣은 3' && (await line()) === '찍은 3 / 넣은 3' && !(await differs()), `붙이기만 했을 때: ${await bar()} · ${await line()}`);
      await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '1234567' }, { number: '7654321' }, { number: '3456789' }]; });
      await button('더 찍기').click();
      await page.waitForFunction(() => document.querySelector('#check-line').textContent === '새로 들어옴 4대');
      check((await bar()) === '찍은 4 / 넣은 3' && await differs(), `글의 틀린 번호가 대수 확인에서 안 보여요: ${await bar()} · 사유 칸 ${await differs()}`);
      check((await line()) === '찍은 4 / 넣은 3 · 붙였지만 안 찍은 폰 1대(1234576)', `안 찍은 번호: ${await line()}`);
      check((await page.evaluate(() => window.__fakeState.draft.declared_count)) === 3, '찍은 폰이 저절로 채운 온 대수를 바꿨어요');
      await shot('paste-count');
      // 그 번호를 빼면 다시 맞아요.
      await page.locator('#intake-phones article.card').filter({ hasText: '1234576' }).locator('.take-out').click();
      await visible('confirm-sheet');
      await page.locator('#btn-confirm-ok').click();
      await page.waitForFunction(() => document.querySelector('#check-line').textContent === '새로 들어옴 3대');
      check((await bar()) === '찍은 3 / 넣은 3' && (await line()) === '찍은 3 / 넣은 3' && !(await differs()), `틀린 번호를 뺀 뒤: ${await bar()} · ${await line()}`);
      await clean(step);
      // (나) 붙인 셋 가운데 하나가 이미 재고예요: [막힌 번호 빼기] 뒤에는 하나가 모자라요.
      await start(['1234576']);
      await button('막힌 번호 빼기').click();
      await page.waitForFunction(() => document.querySelector('#check-line').textContent === '새로 들어옴 2대');
      check((await bar()) === '찍은 2 / 넣은 3' && await differs(), `막힌 번호를 뺀 뒤: ${await bar()} · 사유 칸 ${await differs()}`);
      await clean(step);
    }

    step = '5g3. 온 대수를 모르면 2/3에서 물어봐요: 방금 붙인 폰을 되돌린 뒤 · 수가 서로 다른 글을 붙인 뒤(PA-2)';
    {
      // count_is_asked_after_undo · count_is_asked_when_numbers_differ: 남은 폰 수로 채우면 아무도 안 넣은 수인데 늘 맞아 보여서, 빠진 폰을 못 찾아요.
      const box = page.locator('#in-declared2');
      const bar = () => page.locator('#count-bar').textContent();
      const msg = () => page.locator('#intake2-msg').textContent();
      const differs = () => page.locator('#count-reason-box').isVisible();
      const saved = () => page.evaluate(() => { const d = window.__fakeState.draft; return JSON.stringify([d.phones.length, d.declared_count, d.count_auto]); });
      const checked = (n) => page.waitForFunction((m) => document.querySelector('#check-line').textContent === `새로 들어옴 ${m}대`, n);
      const scan = async (numbers, n) => {
        await page.evaluate((list) => { window.__fakeState.nextScan = list.map((number) => ({ number })); }, numbers);
        await button('더 찍기').click();
        await checked(n);
      };
      const paste = async (btn, text, n) => {
        await page.evaluate((t) => { window.__fakeState.clip = t; }, text);
        await page.locator(btn).click();
        await visible('paste-sheet');
        const warned = await page.locator('#paste-warns').innerText();
        await page.locator('#btn-paste-ok').click();
        await page.waitForFunction((m) => window.__fakeState.draft.phones.length === m && document.querySelector('#paste-sheet').hidden, n);
        return warned;
      };
      const start = async () => {
        await open('intake');
        await visible('inv-home');
        await page.evaluate(() => {
          window.__fake.inv_check = () => {
            const units = window.__fakeState.draft.phones.map(({ phone: p }) => ({ brand: 'samsung', number: p.number, verdict: 'new', model: null }));
            return { units, counts: { new: units.length } };
          };
        });
        await button('입고').click();
        await visible('inv-intake1');
        await page.locator('#in-supplier').selectOption('4');
      };
      const need = '몇 대 왔는지 넣어 주세요';
      const seen = (ids) => page.evaluate((list) => list.every((id) => {
        const b = document.getElementById(id).getBoundingClientRect();
        return b.height > 0 && b.top >= 0 && b.bottom <= document.querySelector('#inv-intake2 .bar').getBoundingClientRect().top;
      }), ids);
      // (가) 2대를 붙이고 다른 2대를 찍은 다음 되돌렸어요: 온 대수는 글이 채운 것이라 비고, 여기서 물어봐요.
      await start();
      await paste('#btn-paste1', '1234567\n7654321', 2);
      await checked(2);
      check(await box.isHidden(), '온 대수를 아는데 2/3에서 물어봐요');
      await scan(['1112223', '1112224'], 4);
      await button('방금 붙인 2대 되돌리기').click();
      await checked(2);
      check((await bar()) === '찍은 2 / 넣은 -' && await box.isVisible() && (await box.inputValue()) === '' && !(await differs()), `되돌린 뒤: ${await bar()} · 묻는 칸 ${await box.isVisible()} · 사유 칸 ${await differs()}`);
      check((await msg()) === `방금 붙인 2대를 뺐어요 · ${need}`, `되돌린 뒤 글: ${await msg()}`);
      await shot('paste-ask-count');
      // 안 넣고 [등록 단계로]를 누르면 여기서 막아요(3/3에는 넣을 칸이 없어요).
      await page.evaluate(() => window.scrollTo(0, 0));
      await button('등록 단계로').click();
      check(await page.locator('#inv-intake2').isVisible() && (await msg()) === need && await seen(['intake2-msg', 'in-declared2']), `대수 없이 [등록 단계로]: ${await msg()} · 글과 칸이 보임 ${await seen(['intake2-msg', 'in-declared2'])}`);
      // 3대가 왔는데 2대만 찍었으면 이제 보여요. 마저 찍으면 맞아요.
      await box.fill('3');
      await box.blur();
      check((await bar()) === '찍은 2 / 넣은 3' && await differs() && await page.locator('#intake2-msg').isHidden(), `대수를 넣은 뒤: ${await bar()} · 사유 칸 ${await differs()} · ${await msg()}`);
      await scan(['1112225'], 3);
      check((await bar()) === '찍은 3 / 넣은 3' && !(await differs()) && (await saved()) === '[3,3,false]', `마저 찍은 뒤: ${await bar()} · ${await saved()}`);
      // 잘못 넣었으면 그 자리에서 고쳐요. 9999가 넘으면 앞의 수를 그대로 두고 말해요.
      await box.fill('10000');
      await button('등록 단계로').click();
      check(await page.locator('#inv-intake2').isVisible() && (await msg()) === '몇 대 왔는지는 1~9999로 넣어 주세요' && (await saved()) === '[3,3,false]', `10000대: ${await msg()} · ${await saved()}`);
      await box.fill('3');
      await button('등록 단계로').click();
      await visible('inv-intake3');
      // 돌아오면 이제 아는 수라 안 물어봐요(고칠 것은 1/3에 있어요).
      await button('← 2/3으로').click();
      await visible('inv-intake2');
      await checked(3);
      check(await box.isHidden() && (await bar()) === '찍은 3 / 넣은 3', '온 대수를 넣고 돌아왔는데 또 물어봐요');
      await clean(step);

      // (나) 저절로 채운 대수가 있는데 수가 서로 다른 글을 이어 붙였어요: 틀린 수로 두지 않고 비워서 물어봐요. 되돌리면 앞의 수예요.
      await start();
      await paste('#btn-paste1', '1234567\n7654321', 2);
      await checked(2);
      const warned = await paste('#btn-paste2', '오늘 5대 보냅니다\nS26 256 블랙 3대\n1112223\n1112224\n1112225', 5);
      check(warned === `글에 대수가 여러 개 있어요(5대 · 3대). ${need}`, `수가 서로 다른 글: ${warned}`);
      await checked(5);
      check((await bar()) === '찍은 5 / 넣은 -' && await box.isVisible() && (await msg()) === `3대를 넣었어요 · ${need}`, `붙인 뒤: ${await bar()} · 묻는 칸 ${await box.isVisible()} · ${await msg()}`);
      await button('방금 붙인 3대 되돌리기').click();
      await checked(2);
      check((await bar()) === '찍은 2 / 넣은 2' && (await saved()) === '[2,2,true]', `되돌린 뒤: ${await bar()} · ${await saved()}`);
      await clean(step);

      // (다) 처음부터 그런 글이면 1/3의 칸이 비어 있고 거기서 말해요. 나갔다 와도 1/3이에요.
      await start();
      await paste('#btn-paste1', '오늘 5대 보냅니다\nS26 256 블랙 3대\n1112223\n1112224\n1112225', 3);
      check(await page.locator('#inv-intake1').isVisible() && (await page.locator('#intake1-msg').textContent()) === `3대를 넣었어요 · ${need}` && (await page.locator('#in-declared').inputValue()) === '', `1/3에서: ${await page.locator('#intake1-msg').textContent()}`);
      await button('처음').click();
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      check((await page.locator('#intake1-msg').textContent()) === need, `나갔다 온 1/3: ${await page.locator('#intake1-msg').textContent()}`);
      await page.locator('#in-declared').fill('5');
      await button('2/3으로').click();
      await visible('inv-intake2');
      check((await bar()) === '찍은 3 / 넣은 5' && await differs() && await box.isHidden(), `넣고 온 2/3: ${await bar()} · 사유 칸 ${await differs()} · 묻는 칸 ${await box.isVisible()}`);
      await clean(step);
    }

    step = '5h. 클립보드를 못 읽거나 비었으면 창에 붙여요 · 못 읽은 줄과 까닭 · 적은 것은 그대로 · 되돌리기(PA-2)';
    {
      // paste_by_hand_when_clipboard_fails · paste_undo: 칸이 있는 창이 뜨고, 사람이 적은 칸은 덮지 않고, 방금 붙인 것만 되돌려요.
      const sheet = page.locator('#paste-sheet');
      const box = page.locator('#in-paste');
      const title = () => page.locator('#paste-title').textContent();
      const nowDraft = () => page.evaluate(() => window.__fakeState.draft);
      await open('intake');
      await visible('inv-home');
      await page.evaluate(() => {
        window.__fake.inv_check = () => {
          const units = window.__fakeState.draft.phones.map(({ phone: p }) => ({ brand: p.brand === '아이폰' ? 'apple' : 'samsung', number: p.number, verdict: 'new', model: null }));
          return { units, counts: { new: units.length } };
        };
        window.__fake['plugin:boxscan|read_clipboard'] = () => { throw '클립보드를 못 읽었어요'; };
      });
      await button('입고').click();
      await visible('inv-intake1');
      await page.locator('#in-supplier').selectOption('4');
      await page.locator('#in-tracking').fill('9999-0000');
      await page.locator('#btn-paste1').click();
      await sheet.waitFor({ state: 'visible' });
      check(await box.isVisible() && await box.evaluate((e) => e === document.activeElement), '못 읽었는데 붙이는 칸이 안 뜨거나 커서가 없어요');
      check((await page.locator('#paste-warns').innerText()).includes('복사한 글을 못 읽었어요'), `못 읽은 까닭: ${await page.locator('#paste-warns').innerText()}`);
      check(await page.locator('#btn-paste-ok').isHidden(), '빈 칸인데 [넣기]가 보여요');
      // 번호 없는 글이면 없다고 하고, 못 읽은 줄은 까닭과 같이 보여요.
      await box.fill('안녕하세요');
      await page.waitForFunction(() => document.querySelector('#paste-title').textContent === '폰 번호가 없어요');
      const bad = '<img src=x onerror=window.__gp_pwned=1>';
      await box.fill(`총 3대\nSM-S942N_256G 블랙 ${bad}\n1234567\n7654321\nR58N12345\n송장 1234-5678-9012`);
      await page.waitForFunction(() => document.querySelector('#paste-title').textContent === '2대를 읽었어요');
      check((await page.locator('#paste-bad').innerText()).includes('R58N12345') && (await page.locator('#paste-bad').innerText()).includes('자릿수가 달라요'), `못 읽은 줄: ${await page.locator('#paste-bad').innerText()}`);
      const warned = await page.locator('#paste-warns').innerText();
      check(warned.includes('글에는 3대라고 적혀 있는데 2대를 읽었어요') && warned.includes('송장 번호는 이미 적혀 있어서 그대로 뒀어요'), `노란 글: ${warned}`);
      await shot('paste-hand');
      // [취소]와 폰 뒤로 가기는 아무것도 안 넣고, 붙인 글은 창에 안 남아요.
      await page.locator('#btn-paste-cancel').click();
      await sheet.waitFor({ state: 'hidden' });
      check((await box.inputValue()) === '' && (await page.locator('#paste-rows li').count()) === 0 && (await nowDraft()).phones.length === 0, '[취소] 뒤에 붙인 글이 남았거나 넣었어요');
      await page.locator('#btn-paste1').click();
      await sheet.waitFor({ state: 'visible' });
      check((await box.inputValue()) === '', '새로 연 창에 앞의 글이 남았어요');
      await page.goBack();
      await visible('inv-home');
      check(await sheet.isHidden(), '폰 뒤로 가기를 했는데 창이 남았어요');
      await button('입고').click();
      await visible('inv-intake1');
      check((await page.locator('#in-supplier').inputValue()) === '4' && (await page.locator('#in-tracking').inputValue()) === '9999-0000', '붙이려다 만 1/3의 적은 칸이 사라졌어요');
      await page.locator('#btn-paste1').click();
      await sheet.waitFor({ state: 'visible' });
      await box.fill('총 3대\nSM-S942N_256G 블랙\n1234567\n7654321\nR58N12345\n송장 1234-5678-9012');
      await page.locator('#btn-paste-ok').click();
      await visible('inv-intake2');
      check((await page.locator('#intake2-msg').textContent()) === '2대를 넣었어요 · 못 넣은 줄 1개: R58N12345(자릿수가 달라요)', `넣은 뒤 글: ${await page.locator('#intake2-msg').textContent()}`);
      let d = await nowDraft();
      check(JSON.stringify([d.supplier_id, d.tracking_no, d.carrier, d.declared_count]) === JSON.stringify([4, '9999-0000', 'SKT', 3]), `적은 것을 덮었거나 온 대수가 글에 적힌 대수가 아니에요: ${JSON.stringify([d.supplier_id, d.tracking_no, d.carrier, d.declared_count])}`);
      // 되돌리기: 방금 붙인 2대만 빠져요(그 뒤에 찍은 폰은 그대로).
      await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '0000005' }]; });
      await button('더 찍기').click();
      await page.waitForFunction(() => document.querySelectorAll('#intake-phones article.card').length === 3);
      await button('방금 붙인 2대 되돌리기').click();
      await page.waitForFunction(() => document.querySelectorAll('#intake-phones article.card').length === 1);
      check((await page.locator('#intake2-msg').textContent()) === '방금 붙인 2대를 뺐어요 · 몇 대 왔는지 넣어 주세요', `되돌린 뒤 글: ${await page.locator('#intake2-msg').textContent()}`);
      check(await page.locator('#btn-paste-undo2').isHidden(), '되돌린 뒤에도 되돌리기가 보여요');
      d = await nowDraft();
      check(JSON.stringify(d.phones.map((x) => x.phone.number)) === '["0000005"]' && d.supplier_id === 4 && d.declared_count === null, `되돌린 뒤 초안: ${JSON.stringify([d.phones.map((x) => x.phone.number), d.supplier_id, d.declared_count])}`);
      await clean(step);
      // 읽는 사이에 다른 화면으로 갔으면 그 화면 위에 창을 띄우지 않아요.
      await open('intake');
      await visible('inv-home');
      await page.evaluate(() => {
        window.__fake['plugin:boxscan|read_clipboard'] = async () => { await new Promise((ok) => setTimeout(ok, 400)); return { text: '1234567' }; };
      });
      await button('입고').click();
      await visible('inv-intake1');
      await page.locator('#btn-paste1').click();
      await page.locator('#inv-intake1 .bar .back').click();
      await visible('inv-home');
      await page.waitForTimeout(700);
      check(await sheet.isHidden(), '읽는 사이에 [처음]으로 갔는데 첫 화면에 붙여넣기 창이 떴어요');
      await clean(step);
      // 거래처를 모르면 폰을 넣고 1/3에 남아서 무엇이 빠졌는지 말해요. 이름이 목록에 없으면 [목록에 없어요]에 적혀 있어요.
      await open('intake');
      await visible('inv-home');
      await page.evaluate(() => { window.__fakeState.clip = '거래처\t모델\t일련번호\n가상부가9\tSM-S942N_256G\t1234567'; });
      await button('입고').click();
      await visible('inv-intake1');
      await page.locator('#btn-paste1').click();
      await sheet.waitFor({ state: 'visible' });
      check((await page.locator('#paste-warns').innerText()).includes("거래처 '가상부가9'은(는) 목록에 없어요. 거래처를 골라 주세요"), `목록에 없는 거래처: ${await page.locator('#paste-warns').innerText()}`);
      await page.locator('#btn-paste-ok').click();
      await sheet.waitFor({ state: 'hidden' });
      await page.waitForFunction(() => document.querySelector('#intake1-msg').textContent.startsWith('1대를 넣었어요 · 거래처를 골라 주세요'));
      check(await page.locator('#inv-intake1').isVisible() && await button('2/3으로').isVisible() && await button('방금 붙인 1대 되돌리기').isVisible(), '거래처를 모르는데 1/3에 남지 않았거나 [2/3으로] · 되돌리기가 없어요');
      // 나갔다 와도 빠진 것이 있는 1/3이에요(2/3에는 거래처 칸이 없어요).
      await page.locator('#inv-intake1 .bar .back').click();
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      await button('목록에 없어요').click();
      check((await page.locator('#in-supplier-name').inputValue()) === '가상부가9', `[목록에 없어요]의 이름 칸: ${await page.locator('#in-supplier-name').inputValue()}`);
      await button('방금 붙인 1대 되돌리기').click();
      await page.waitForFunction(() => document.querySelector('#intake1-msg').textContent === '방금 붙인 1대를 뺐어요');
      check((await nowDraft()).phones.length === 0 && await button('2/3으로').isHidden() && (await page.locator('#in-declared').inputValue()) === '', '1/3에서 되돌렸는데 폰이나 대수가 남았어요');
      await clean(step);
    }

    step = '5h2. 붙여도 고르던 매장 · 사유가 그대로고, 위치가 빠진 입고는 [등록]이 아니라 1/3에서 말해요(PA-2)';
    {
      // place_box_survives_paste · missing_place_is_told_at_step1 · other_place_is_warned
      const sheet = page.locator('#paste-sheet');
      const msg1 = () => page.locator('#intake1-msg').textContent();
      const reason = page.locator('#in-place-reason');
      const paste = async (btn, text) => {
        await page.evaluate((t) => { window.__fakeState.clip = t; }, text);
        await page.locator(btn).click();
        await sheet.waitFor({ state: 'visible' });
      };
      const put = async (n) => {
        await page.locator('#btn-paste-ok').click();
        await page.waitForFunction((m) => window.__fakeState.draft.phones.length === m && document.querySelector('#paste-sheet').hidden, n);
      };
      const toHomeAndBack = async (id) => {
        await button('처음').click();
        await visible('inv-home');
        await button('입고').click();
        await visible(id);
      };
      const placed = () => page.evaluate(() => [window.__fakeState.draft.place_id, window.__fakeState.draft.place_reason]);
      await open('intake');
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      await page.locator('#in-supplier').selectOption('4');
      await page.locator('#in-declared').fill('1');
      await button('매장이 달라요').click();
      await reason.fill('본점 물건을 대신 받음');
      await paste('#btn-paste1', '1234567');
      await put(1);
      check(await page.locator('#inv-intake1').isVisible() && (await msg1()) === '1대를 넣었어요 · 위치를 골라 주세요', `매장을 안 골랐는데: ${await msg1()} · 2/3 ${await page.locator('#inv-intake2').isVisible()}`);
      check(await page.locator('#place-pick').isVisible() && (await reason.inputValue()) === '본점 물건을 대신 받음', `붙이니 고르던 매장 칸이 접히거나 사유가 사라졌어요: '${await reason.inputValue()}'`);
      // 되돌려도 그대로예요.
      await button('방금 붙인 1대 되돌리기').click();
      await page.waitForFunction(() => document.querySelector('#intake1-msg').textContent.startsWith('방금 붙인 1대를 뺐어요'));
      check(await page.locator('#place-pick').isVisible() && (await reason.inputValue()) === '본점 물건을 대신 받음', `되돌리니 고르던 매장 칸이 접히거나 사유가 사라졌어요: '${await reason.inputValue()}'`);
      // 매장을 고르고 붙이면 글의 다른 매장 것이 노란 글이고, 고른 매장과 사유로 들어가요.
      await page.locator('#in-place').selectOption('1');
      await paste('#btn-paste1', '본점\n1234567\n창동\n7654321');
      check((await page.locator('#paste-warns').innerText()) === '창동 1대도 본점으로 들어가요. 창동 것은 나눠서 붙이고 위치를 바꿔서 넣어 주세요', `다른 매장 것: ${await page.locator('#paste-warns').innerText()}`);
      await put(2);
      await visible('inv-intake2');
      check(JSON.stringify(await placed()) === '[1,"본점 물건을 대신 받음"]', `고른 매장: ${JSON.stringify(await placed())}`);
      // 사유를 지우고 나갔다 오면 2/3이 아니라 1/3에서 무엇이 빠졌는지 말해요.
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      await reason.fill('');
      await reason.blur();
      await toHomeAndBack('inv-intake1');
      check((await msg1()) === '매장이 다른 사유를 넣어 주세요' && await page.locator('#place-pick').isVisible(), `사유가 빠진 입고를 다시 열면: ${await msg1()}`);
      await reason.fill('본점 물건을 대신 받음');
      await reason.blur();
      await toHomeAndBack('inv-intake2');
      await clean(step);

      // 근무 매장으로 들어가는 입고에 다른 매장 것이 섞였어요.
      await open('intake');
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      await paste('#btn-paste1', '본점 2대\n1234567\n7654321\n창동 1대\n3456789');
      check((await page.locator('#paste-warns').innerText()) === '본점 2대도 창동으로 들어가요. 본점 것은 나눠서 붙이고 [매장이 달라요]로 넣어 주세요', `근무 매장과 다른 것: ${await page.locator('#paste-warns').innerText()}`);
      await page.locator('#btn-paste-cancel').click();
      await clean(step);

      // 위치를 꼭 골라야 하는 사람(개통실 · 이어지지 않은 매장)이 위치 없이 붙이고 나갔다 오면, 2/3이 아니라 1/3에서 고르라고 말해요.
      for (const who of ['office', 'unmapped']) {
        await open('intake');
        await visible('inv-home');
        await page.evaluate((kind) => {
          const st = window.__fake.inv_status();
          const me = kind === 'office' ? { ...st.me, person: { ...st.me.person, role: 'office' } } : { ...st.me, work: { ...st.me.work, place_id: null, place_name: null, store: '가상점', unmapped: true } };
          window.__fake.inv_status = () => ({ ...st, me });
          window.__emit('inv://changed', window.__fake.inv_status());
        }, who);
        await button('입고').click();
        await visible('inv-intake1');
        await page.locator('#in-supplier').selectOption('4');
        await paste('#btn-paste1', '본점 1대\n1234567');
        check((await page.locator('#paste-warns').innerText()) === '글에 적힌 매장은 본점 1대예요. 위치는 저절로 안 바뀌니 골라 주세요', `${who}: ${await page.locator('#paste-warns').innerText()}`);
        await put(1);
        check((await msg1()) === '1대를 넣었어요 · 위치를 골라 주세요', `${who}: ${await msg1()}`);
        await toHomeAndBack('inv-intake1');
        check((await msg1()) === '위치를 골라 주세요' && await page.locator('#place-pick').isVisible(), `${who}가 위치 없이 나갔다 오면: ${await msg1()}`);
        await page.locator('#in-place').selectOption('1');
        if (who === 'unmapped') await reason.fill('대신 받음');
        await button('2/3으로').click();
        await visible('inv-intake2');
        await toHomeAndBack('inv-intake2');
        await clean(step);
      }
    }

    step = '5h3. 붙인 뒤에 찍은 폰이 있으면 되돌려도 거래처 · 통신사는 그대로 · 송장만 든 글을 이어 붙여도 되돌리기가 남아요(PA-2)';
    {
      // undo_keeps_what_scanned_phones_need · tracking_only_paste_keeps_undo
      const saved = () => page.evaluate(() => { const d = window.__fakeState.draft; return [d.phones.map((x) => `${x.phone.number}/${x.carrier}`).join(' '), d.supplier_id, d.carrier, d.tracking_no, d.declared_count]; });
      const paste = async (btn, text, n) => {
        await page.evaluate((t) => { window.__fakeState.clip = t; }, text);
        await page.locator(btn).click();
        await visible('paste-sheet');
        await page.locator('#btn-paste-ok').click();
        await page.waitForFunction((m) => window.__fakeState.draft.phones.length === m && document.querySelector('#paste-sheet').hidden, n);
        await visible('inv-intake2');
      };
      const start = async () => {
        await open('intake');
        await visible('inv-home');
        await page.evaluate(() => {
          const lists = window.__fake.inv_lists();
          window.__fake.inv_lists = () => ({ ...lists, suppliers: [{ supplier_id: 4, name: '가상부가1', default_carrier: 'SKT' }, { supplier_id: 6, name: '가상대리점', default_carrier: 'LG U+' }] });
          window.__fake.inv_check = () => {
            const units = window.__fakeState.draft.phones.map(({ phone: p }) => ({ brand: 'samsung', number: p.number, verdict: 'new', model: null }));
            return { units, counts: { new: units.length } };
          };
        });
        await button('입고').click();
        await visible('inv-intake1');
        await page.waitForFunction(() => document.querySelectorAll('#in-supplier option').length === 3);
      };
      await start();
      await paste('#btn-paste1', '가상부가1에서 보냅니다\n1234567\n7654321', 2);
      await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '0000005' }]; });
      await button('더 찍기').click();
      await page.waitForFunction(() => document.querySelector('#check-line').textContent === '새로 들어옴 3대');
      await button('방금 붙인 2대 되돌리기').click();
      await page.waitForFunction(() => document.querySelector('#check-line').textContent === '새로 들어옴 1대');
      check(await page.locator('#inv-intake2').isVisible() && (await page.locator('#intake2-msg').textContent()) === '방금 붙인 2대를 뺐어요 · 몇 대 왔는지 넣어 주세요 · 글로 채운 칸은 그대로예요: 거래처 가상부가1 · 통신사 SKT', `되돌린 뒤 글: ${await page.locator('#intake2-msg').textContent()}`);
      check(JSON.stringify(await saved()) === '["0000005/SKT",4,"SKT",null,null]', `되돌리니 찍은 폰의 거래처 · 통신사가 빠졌어요: ${JSON.stringify(await saved())}`);
      // 거래처가 틀렸으면 1/3에서 바꿔요. 남은 폰의 통신사도 바꿀지 물어요.
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      await page.locator('#in-supplier').selectOption('6');
      await page.locator('#in-declared').fill('1');
      await button('2/3으로').click();
      await visible('confirm-sheet');
      check((await page.locator('#confirm-text').textContent()) === '찍은 폰 1대의 통신사도 LG U+로 바꿀까요?', `새 거래처를 고른 뒤 물음: ${await page.locator('#confirm-text').textContent()}`);
      await page.locator('#btn-confirm-ok').click();
      await visible('inv-intake2');
      check(JSON.stringify(await saved()) === '["0000005/LG U+",6,"LG U+",null,1]', `새 거래처를 고른 뒤: ${JSON.stringify(await saved())}`);
      await clean(step);
      // 송장 번호만 든 글을 이어 붙여도 되돌리기가 남고, 폰이 안 남으면 그 송장까지 처음으로 돌아가요.
      await start();
      await paste('#btn-paste1', '가상부가1에서 보냅니다\n1234567\n7654321', 2);
      await paste('#btn-paste2', '송장 1234-5678-9012', 2);
      check((await page.locator('#intake2-msg').textContent()) === '송장 번호를 넣었어요' && (await saved())[3] === '123456789012', `송장만 붙인 뒤: ${await page.locator('#intake2-msg').textContent()}`);
      check(await button('방금 붙인 2대 되돌리기').isVisible(), '송장 번호만 든 글을 붙이니 되돌리기가 사라졌어요');
      await button('방금 붙인 2대 되돌리기').click();
      await visible('inv-intake1');
      check(JSON.stringify(await saved()) === '["",null,"unknown",null,null]' && (await page.locator('#in-tracking').inputValue()) === '' && (await page.locator('#intake1-msg').textContent()) === '방금 붙인 2대를 뺐어요', `모두 되돌린 뒤: ${JSON.stringify(await saved())} · ${await page.locator('#intake1-msg').textContent()}`);
      await clean(step);
    }

    step = '5h3b. 1/3에서 사람이 고른 통신사는 방금 붙인 폰을 되돌려도 그대로예요(PA-2)';
    {
      // undo_keeps_carrier_picked_by_hand
      await open('intake');
      await visible('inv-home');
      await page.evaluate(() => { window.__fakeState.clip = '1234567'; });
      await button('입고').click();
      await visible('inv-intake1');
      await page.locator('#btn-paste1').click();
      await visible('paste-sheet');
      await page.locator('#btn-paste-ok').click();
      await button('방금 붙인 1대 되돌리기').waitFor();
      await page.locator('#in-carrier').selectOption('자급제');
      await button('방금 붙인 1대 되돌리기').click();
      await page.waitForFunction(() => document.querySelector('#intake1-msg').textContent === '방금 붙인 1대를 뺐어요');
      const kept = async () => `${await page.locator('#in-carrier').inputValue()}/${await page.evaluate(() => { const d = window.__fakeState.draft; return `${d.carrier}/${d.carrier_by}/${d.phones.length}`; })}`;
      check((await kept()) === '자급제/자급제/hand/0', `되돌리니 사람이 고른 통신사가 바뀌었어요: ${await kept()}`);
      await page.locator('#in-supplier').selectOption('4');
      check((await page.locator('#in-carrier').inputValue()) === '자급제', `되돌린 뒤 거래처를 고르니 통신사가 ${await page.locator('#in-carrier').inputValue()}예요`);
      await clean(step);
    }

    step = '5h4. 창에서 손으로 친 번호는 한 번 더 쳐요 · 확인할 줄로 가는 단추 · 고른 폰은 그대로 · 로그인이 끝나면 창이 닫혀요(PA-2)';
    {
      // typed_number_in_sheet_needs_retype · jump_to_line_to_check · picks_survive_paste · sheet_closes_when_signed_out
      const sheet = page.locator('#paste-sheet');
      const box = page.locator('#in-paste');
      const sources = async () => (await page.evaluate(() => window.__fakeState.draft.phones.map((x) => `${x.phone.number}/${x.phone.source}`))).join(' ');
      const rows = async () => (await page.locator('#paste-rows li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
      const redrawn = (n) => page.waitForFunction((m) => document.querySelectorAll('#paste-rows li').length === m && !document.querySelector('#btn-paste-ok').disabled, n);
      const TYPED = '직접 친 번호예요. 한 번 더 봐 주세요';
      const openPaste = async (btn, text) => {
        await page.evaluate((t) => { window.__fakeState.clip = t; }, text);
        await page.locator(btn).click();
        await sheet.waitFor({ state: 'visible' });
      };
      await open('intake');
      await visible('inv-home');
      await page.evaluate(() => {
        window.__fake.inv_check = () => {
          const units = window.__fakeState.draft.phones.map(({ phone: p }) => ({ brand: 'samsung', number: p.number, verdict: 'new', model: null }));
          return { units, counts: { new: units.length } };
        };
      });
      await button('입고').click();
      await visible('inv-intake1');
      await page.locator('#in-supplier').selectOption('4');
      // 붙인 글의 번호 하나를 [글 고치기]로 고치고, 하나는 새로 치고, 하나는 자판의 클립보드로 한 번에 넣어요.
      await openPaste('#btn-paste1', 'SM-S942N_256G 블랙\n1234576\n7654321');
      await redrawn(2);
      check((await rows()).every((t) => !t.includes(TYPED)), `고치기 전의 줄: ${JSON.stringify(await rows())}`);
      await button('글 고치기').click();
      await box.evaluate((e) => { const at = e.value.indexOf('1234576'); e.setSelectionRange(at + 5, at + 7); });
      await page.keyboard.type('67');
      await box.press('Control+End');
      await page.keyboard.type('\n0000005\n');
      await page.keyboard.insertText('3456789');
      await redrawn(4);
      check(JSON.stringify(await rows()) === JSON.stringify([`1234567 SM-S942N_256G 블랙 ${TYPED}`, '7654321 SM-S942N_256G 블랙', `0000005 SM-S942N_256G 블랙 ${TYPED}`, '3456789 SM-S942N_256G 블랙']), `친 번호와 붙인 번호: ${JSON.stringify(await rows())}`);
      await shot('paste-typed');
      await page.locator('#btn-paste-ok').click();
      await visible('inv-intake2');
      await page.waitForFunction(() => document.querySelector('#check-line').textContent === '새로 들어옴 4대');
      check((await sources()) === '1234567/직접 7654321/붙임 0000005/직접 3456789/붙임', `넣은 폰: ${await sources()}`);
      check((await page.locator('#intake-phones .retype-box').count()) === 2 && (await page.locator('#intake-phones article.card').filter({ hasText: '1234567' }).locator('.retype-box').count()) === 1, '손으로 친 번호를 한 번 더 치라고 하지 않아요');
      // 고른 폰은 글을 더 붙여도 그대로 골라져 있어요. 되돌려도 남은 폰은 그대로예요.
      const picks = async () => (await page.locator('#intake-phones article.card').filter({ has: page.locator('.pick-box:checked') }).locator('.rep').allTextContents()).sort().join(' ');
      for (const n of ['7654321', '3456789']) await page.locator('#intake-phones article.card').filter({ hasText: n }).locator('.pick-box').check();
      const chosen = await picks();
      await openPaste('#btn-paste2', '0000006');
      await page.locator('#btn-paste-ok').click();
      await page.waitForFunction(() => document.querySelector('#check-line').textContent === '새로 들어옴 5대');
      check(chosen.length > 0 && (await picks()) === chosen, `붙인 뒤 고른 폰: '${await picks()}' (앞에는 '${chosen}')`);
      await page.locator('#intake-phones article.card').filter({ hasText: '0000006' }).locator('.pick-box').check();
      await button('방금 붙인 1대 되돌리기').click();
      await page.waitForFunction(() => document.querySelector('#check-line').textContent === '새로 들어옴 4대');
      check((await picks()) === chosen, `되돌린 뒤 고른 폰: '${await picks()}'`);
      // 되돌린 폰을 다시 붙이면 처음 붙인 것과 같아요(골라져 있지 않아요).
      await openPaste('#btn-paste2', '0000006');
      await page.locator('#btn-paste-ok').click();
      await page.waitForFunction(() => document.querySelector('#check-line').textContent === '새로 들어옴 5대');
      check((await picks()) === chosen, `다시 붙인 폰이 골라져 있어요: '${await picks()}'`);
      // 1/3에 다녀오면 새로 골라요(지금처럼).
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      await button('2/3으로').click();
      await visible('inv-intake2');
      check((await picks()) === '', `1/3에 다녀온 뒤 고른 폰: '${await picks()}'`);
      // 창에서 친 번호도 그 박스를 뒤에 찍으면 찍은 것이에요: 한 번 더 치는 칸과 노란 글이 없어져요. 안 찍은 번호는 그대로예요.
      const typedCard = page.locator('#intake-phones article.card').filter({ hasText: '1234567' });
      await typedCard.locator('.retype-box').fill('12345');
      await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '1234567', raw: 'SMS942NK1234567A', code: 'SMS942NK' }]; });
      await button('더 찍기').click();
      await page.waitForFunction(() => window.__fakeState.nextScan === null && document.querySelector('#check-line').textContent === '새로 들어옴 5대');
      check((await sources()) === '1234567/자동 7654321/붙임 0000005/직접 3456789/붙임 0000006/붙임', `친 번호의 박스를 찍은 뒤: ${await sources()}`);
      check((await typedCard.locator('.title').textContent()).endsWith('자동으로 읽음') && (await typedCard.locator('.retype-box, .doubt').count()) === 0 && (await page.locator('#intake-phones .retype-box').count()) === 1, `찍은 번호를 아직 한 번 더 치라고 해요: ${await typedCard.innerText()}`);
      await clean(step);

      // 글자를 조합하는 자판은 칠 때마다 치던 낱말을 통째로 다시 넣어요: 그래도 손으로 친 번호예요. 붙인 번호를 그 자판으로 고친 것도, 자판의 클립보드도 갈라요.
      await open('intake');
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      await page.locator('#in-supplier').selectOption('4');
      await openPaste('#btn-paste1', '7654321\n123456\n');
      await button('글 고치기').click();
      const keyboard = await page.context().newCDPSession(page);
      const compose = (text, o = {}) => keyboard.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length, ...o });
      await compose('1234567', { replacementStart: 8, replacementEnd: 14 }); // 있던 낱말 끝에 7을 쳤어요
      await keyboard.send('Input.insertText', { text: '1234567' });
      await box.press('Control+End');
      for (let i = 1; i <= 10; i++) await compose('QW3RT5YU8P'.slice(0, i));
      await keyboard.send('Input.insertText', { text: 'QW3RT5YU8P\n' });
      await page.keyboard.insertText('3456789\n');
      await redrawn(4);
      check(JSON.stringify(await rows()) === JSON.stringify(['7654321 모델 모름', `1234567 모델 모름 ${TYPED}`, `QW3RT5YU8P 모델 모름 ${TYPED}`, '3456789 모델 모름']), `조합하는 자판으로 친 번호: ${JSON.stringify(await rows())} · 칸 ${JSON.stringify(await box.inputValue())}`);
      await page.locator('#btn-paste-ok').click();
      await visible('inv-intake2');
      check((await sources()) === '7654321/붙임 1234567/직접 QW3RT5YU8P/직접 3456789/붙임' && (await page.locator('#intake-phones .retype-box').count()) === 2, `조합하는 자판으로 친 번호를 넣은 뒤: ${await sources()}`);
      await keyboard.detach();
      await clean(step);

      // 폰이 많으면 확인할 줄이 화면 밖이에요: 몇 줄인지 말하고, 누르면 그 첫 줄로 가요.
      await open('intake');
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      const many = Array.from({ length: 40 }, (_, i) => (i === 24 ? '234567' : i === 33 ? '234568' : String(3123401 + i)));
      const to = page.locator('#btn-paste-check');
      await openPaste('#btn-paste1', `SM-S942N_256G 블랙\n${many.join('\n')}`);
      await redrawn(40);
      const inView = () => page.locator('#paste-rows li').nth(24).evaluate((li) => { const a = li.getBoundingClientRect(); const b = document.querySelector('#paste-list').getBoundingClientRect(); return a.top >= b.top - 1 && a.bottom <= b.bottom + 1; });
      check((await page.locator('#paste-title').textContent()) === '40대를 읽었어요' && await to.isVisible() && (await to.textContent()) === '확인할 줄 2개 보기' && !(await inView()), `확인할 줄: ${await to.textContent()} · 처음부터 보임 ${await inView()}`);
      await to.click();
      check(await inView(), '[확인할 줄]을 눌렀는데 그 줄로 안 갔어요');
      await page.locator('#btn-paste-cancel').click();
      await openPaste('#btn-paste1', '1234567');
      check(await to.isHidden(), '확인할 줄이 없는데 단추가 보여요');
      // 창이 떠 있는 사이에 로그인이 끝났으면 창을 닫고 로그인 화면이에요(창이 그 위에 남아 [넣기]가 눌렸어요).
      await page.evaluate(() => window.__emit('inv://changed', window.__fakeStatus({ signed_in: false })));
      await visible('inv-login');
      check(await sheet.isHidden() && (await page.evaluate(() => window.__fakeState.draft.phones.length)) === 0, '로그인이 끝났는데 붙여넣기 창이 남았어요');
      await clean(step);
    }

    step = '5h5. 붙여넣기의 안전장치: 저장이 안 되면 도로 빼기 · 다른 입고에 안 넣기 · 고치는 동안 [넣기] 막기 · 적던 칸 · 늦게 온 목록 · 되돌린 폰의 표시 · 확인할 폰이 맨 앞 · 불량(PA-2)';
    {
      // failed_save_takes_pasted_phones_back · paste_stays_in_its_intake · put_is_locked_while_editing · typed_step1_wins · late_lists_reread_the_text
      // undone_phone_leaves_no_label_mark · phone_to_check_comes_first · defect_from_text
      const sheet = page.locator('#paste-sheet');
      const ok = page.locator('#btn-paste-ok');
      const cards = page.locator('#intake-phones article.card');
      const infos = () => page.locator('#paste-infos').innerText();
      const saved = () => page.evaluate(() => { const d = window.__fakeState.draft; return JSON.stringify([d.phones.map((x) => x.phone.number).join(' '), d.supplier_id, d.carrier, d.tracking_no, d.declared_count]); });
      const start = async () => {
        await open('intake');
        await visible('inv-home');
        await page.evaluate(() => {
          window.__fake.inv_check = () => {
            const units = window.__fakeState.draft.phones.map(({ phone: p }) => ({ brand: 'samsung', number: p.number, verdict: 'new', model: null }));
            return { units, counts: { new: units.length } };
          };
        });
        await button('입고').click();
        await visible('inv-intake1');
        await page.waitForFunction(() => document.querySelectorAll('#in-supplier option').length === 3);
      };
      const openPaste = async (btn, text) => {
        await page.evaluate((t) => { window.__fakeState.clip = t; }, text);
        await page.locator(btn).click();
        await sheet.waitFor({ state: 'visible' });
      };
      const checked = (n) => page.waitForFunction((m) => document.querySelector('#check-line').textContent === `새로 들어옴 ${m}대`, n);

      // 폰에 저장하지 못했으면 붙인 폰도 같이 채운 칸도 없던 일이에요: 남아 있으면 다음에 저장할 때 말없이 들어가요.
      await start();
      await openPaste('#btn-paste1', '시험거래처에서 보냅니다\n1234567\n7654321\n송장 1234-5678-9012');
      await page.evaluate(() => {
        const real = window.__fake.inv_draft_save;
        window.__fake.inv_draft_save = () => Promise.reject({ code: 'storage', message: '폰에 저장하지 못했어요', retry_after_s: null });
        window.__roomAgain = () => { window.__fake.inv_draft_save = real; };
      });
      await ok.click();
      await page.waitForFunction(() => document.querySelector('#paste-sheet').hidden && document.querySelector('#intake1-msg').textContent === '폰에 저장하지 못했어요');
      check(await page.locator('#inv-intake1').isVisible() && await page.locator('#btn-to-2').isHidden() && await page.locator('#btn-paste-undo1').isHidden(), '저장이 안 됐는데 폰이 들어간 것처럼 보여요');
      await page.evaluate(() => window.__roomAgain());
      await page.locator('#in-note').fill('다시 적은 비고');
      await page.locator('#in-note').blur();
      await page.waitForFunction(() => window.__fakeState.draft.note === '다시 적은 비고');
      check((await saved()) === '["",null,"unknown",null,null]', `저장이 안 된 붙이기가 다음 저장 때 들어갔어요: ${await saved()}`);
      await clean(step);

      // 클립보드를 읽는 사이에 그 입고를 버리고 새로 열었으면, 그 글은 새 입고에 안 들어가요.
      await start();
      await page.evaluate(() => {
        const text = '1234567';
        window.__fake['plugin:boxscan|read_clipboard'] = () => new Promise((done) => { window.__letClip = () => done({ text }); });
      });
      await page.locator('#btn-paste1').click();
      const first = await page.evaluate(() => window.__fakeState.draft.batch_id);
      await button('이 입고 버리기').click();
      for (let i = 0; i < 2; i++) {
        await visible('confirm-sheet');
        await page.locator('#btn-confirm-ok').click();
      }
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      check((await page.evaluate(() => window.__fakeState.draft.batch_id)) !== first, '버린 입고가 그대로예요');
      await page.evaluate(() => window.__letClip());
      await page.waitForTimeout(300);
      if (await ok.isVisible()) await ok.click();
      await page.locator('#in-note').fill('새 입고');
      await page.locator('#in-note').blur();
      await page.waitForFunction(() => window.__fakeState.draft.note === '새 입고');
      check((await saved()) === '["",null,"unknown",null,null]', `버린 입고에 누른 붙여넣기가 새 입고에 들어갔어요: ${await saved()}`);
      await clean(step);

      // 커서가 아직 그 칸에 있어도 적던 것이 글보다 먼저예요. 글을 고치는 동안에는 [넣기]가 안 눌려요: 고치기 전의 번호가 들어가지 않게요.
      await start();
      await page.locator('#in-supplier').selectOption('4');
      await page.locator('#in-tracking').pressSequentially('9999-0000');
      await page.evaluate(() => { window.__fakeState.clip = '1234567\n송장 1234-5678-9012'; document.querySelector('#btn-paste1').click(); });
      await sheet.waitFor({ state: 'visible' });
      check((await page.locator('#paste-warns').innerText()).includes('송장 번호는 이미 적혀 있어서 그대로 뒀어요') && !(await infos()).includes('송장'), `적던 송장 칸: ${await page.locator('#paste-warns').innerText()} · ${await infos()}`);
      await button('글 고치기').click();
      const early = await page.evaluate(() => {
        const box = document.querySelector('#in-paste');
        box.value = '7654321';
        box.dispatchEvent(new Event('input', { bubbles: true }));
        document.querySelector('#btn-paste-ok').click();
        return document.querySelector('#paste-sheet').hidden;
      });
      check(!early && (await saved()).startsWith('[""'), `글을 다시 읽기 전에 [넣기]가 눌렸어요: ${await saved()}`);
      await page.waitForFunction(() => document.querySelector('#paste-rows').textContent.includes('7654321') && !document.querySelector('#btn-paste-ok').disabled);
      await ok.click();
      await visible('inv-intake2');
      check((await saved()) === '["7654321",4,"SKT","9999-0000",1]', `고친 글로 넣은 뒤: ${await saved()}`);
      await clean(step);

      // 창을 먼저 열고 목록이 늦게 와도, 오면 글의 거래처를 맞춰 봐요.
      await open('intake');
      await visible('inv-home');
      await page.evaluate(() => {
        const real = window.__fake.inv_lists;
        window.__fake.inv_lists = () => new Promise((done) => { window.__letLists = () => done(real()); });
      });
      await button('입고').click();
      await visible('inv-intake1');
      await openPaste('#btn-paste1', '시험거래처\n1234567');
      check(!(await infos()).includes('거래처 시험거래처'), `목록이 오기 전의 창: ${await infos()}`);
      await page.evaluate(() => window.__letLists());
      await page.waitForFunction(() => document.querySelector('#paste-infos').innerText.includes('거래처 시험거래처'), null, { timeout: 3000 }).catch(() => {});
      check((await infos()).includes('같이 넣어요: 거래처 시험거래처') && (await page.locator('#paste-warns').innerText()) === '', `목록이 온 뒤의 창: ${await infos()} · ${await page.locator('#paste-warns').innerText()}`);
      await page.locator('#btn-paste-cancel').click();
      await clean(step);

      // 확인할 폰이 2/3의 맨 앞이고, 글에 불량이라고 적힌 폰은 불량이에요.
      await start();
      await page.locator('#in-supplier').selectOption('4');
      await openPaste('#btn-paste1', 'SM-S942N_256G 블랙\n7654321\n1234567 (불량)\n234567');
      await ok.click();
      await checked(3);
      check((await cards.first().textContent()).includes('0234567') && (await cards.first().locator('.doubt').textContent()) === '앞의 0이 빠진 것 같아 채웠어요', `맨 앞의 폰: ${(await cards.first().locator('.title').textContent())}`);
      check((await page.locator('#intake-phones .defect').count()) === 1 && (await cards.filter({ hasText: '1234567' }).locator('.defect').count()) === 1, `불량 표시가 ${await page.locator('#intake-phones .defect').count()}개예요`);
      await clean(step);

      // 되돌린 폰의 [이 폰만 다른 모델이에요] 표시도 지워요: 남으면 다시 붙이거나 찍은 그 번호의 이름이 안 나와요.
      await start();
      await page.locator('#in-supplier').selectOption('4');
      await page.locator('#in-declared').fill('1');
      await page.evaluate(() => {
        const live = window.__fake['plugin:boxscan|scan_live'];
        window.__fake['plugin:boxscan|scan_live'] = async (a) => ({ ...(await live(a)), label_keys: { 8806097679431: { model: '갤럭시 S26', colour: '블랙', capacity: '256GB', sources: [] } } });
        window.__fakeState.nextScan = [{ number: '0000005', gtin: '8806097679431' }];
      });
      await button('찍기').click();
      await checked(1);
      const pastedCard = cards.filter({ hasText: '1234567' });
      const model = () => pastedCard.locator('.model').textContent();
      const marks = () => page.evaluate(() => JSON.stringify(window.__fakeState.draft.label_marks));
      await openPaste('#btn-paste2', '8806097679431\n1234567');
      await ok.click();
      await checked(2);
      check((await model()) === '갤럭시 S26 · 블랙 · 256GB' || (await model()) === '갤럭시 S26 블랙 256GB', `같은 상품 바코드의 이름: ${await model()}`);
      const named = await model();
      await pastedCard.locator('button.fix').click();
      await pastedCard.locator('button.only').click();
      await page.waitForFunction(() => window.__fakeState.draft.label_marks.dropped.length === 1);
      check((await model()) !== named && (await marks()) === '{"dropped":["1234567"],"rejected":[]}', `이 폰만 다른 모델이라고 한 뒤: ${await model()} · ${await marks()}`);
      await button('방금 붙인 1대 되돌리기').click();
      await checked(1);
      check((await marks()) === '{"dropped":[],"rejected":[]}', `되돌린 폰의 표시가 남았어요: ${await marks()}`);
      await openPaste('#btn-paste2', '8806097679431\n1234567');
      await ok.click();
      await checked(2);
      check((await model()) === named, `다시 붙인 폰의 이름: ${await model()}`);
      await clean(step);
    }

    step = '5i. 통신사는 사람이 고른 것 → 거래처의 것 → 모델이 늘 쓰던 것 차례로 채우고, 다르면 노란 글로 알려요(PA-통신사)';
    {
      // usual_carrier_fills_and_warns: 서버가 주는 새 칸(거래처의 usual_carrier, 미리 검사의 usual_carrier)이에요. 막지는 않아요.
      const SUPPLIERS = [
        { supplier_id: 4, name: '가상부가1', default_carrier: 'SKT', usual_carrier: 'SKT', usual_how: 'few' },
        { supplier_id: 5, name: '가상부가2', default_carrier: null, usual_carrier: null },
        { supplier_id: 6, name: '가상대리점', default_carrier: 'LG U+', usual_carrier: 'LG U+' },
      ];
      const openWith = async (suppliers, usual) => {
        await open('intake');
        await visible('inv-home');
        await page.evaluate(([list, by]) => {
          const lists = window.__fake.inv_lists();
          window.__fake.inv_lists = () => ({ ...lists, suppliers: list });
          window.__fake.inv_check = () => {
            const units = window.__fakeState.draft.phones.map(({ phone: p }) => ({ brand: p.brand === '아이폰' ? 'apple' : 'samsung', number: p.number, verdict: 'new', model: null, ...(by[p.number] ? { usual_carrier: by[p.number] } : {}) }));
            return { units, counts: { new: units.length } };
          };
          window.__fakeState.nextScan = [{ number: '1234567' }, { number: '7654321' }, { number: '0000005', self_dist: true }];
        }, [suppliers, usual]);
        await button('입고').click();
        await visible('inv-intake1');
        await page.waitForFunction((n) => document.querySelectorAll('#in-supplier option').length === n + 1, suppliers.length);
      };
      const usual1 = () => page.locator('#usual-line1');
      const cardText = async (number, sel) => {
        const el = page.locator('#intake-phones article.card').filter({ hasText: number }).locator(sel);
        return (await el.count()) ? (await el.textContent()) : null;
      };
      const checked = () => page.waitForFunction(() => document.querySelector('#check-line').textContent.startsWith('새로 들어옴'));
      // 거래처를 고르면 그 거래처의 통신사로 차고, 사람이 다른 것을 고르면 노란 글이에요. 고른 것은 거래처를 바꿔도 그대로예요.
      await openWith(SUPPLIERS, {});
      await page.locator('#in-supplier').selectOption('6');
      check((await page.locator('#in-carrier').inputValue()) === 'LG U+' && await usual1().isHidden(), `거래처의 통신사: ${await page.locator('#in-carrier').inputValue()} · ${await usual1().textContent()}`);
      // 나갔다 와도 거래처의 것으로 찬 칸이라, 거래처를 바꾸면 새 거래처의 것이에요.
      await button('처음').click();
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      await page.locator('#in-supplier').selectOption('4');
      check((await page.locator('#in-carrier').inputValue()) === 'SKT', `나갔다 와서 거래처를 바꾼 뒤의 통신사: ${await page.locator('#in-carrier').inputValue()}`);
      await page.locator('#in-supplier').selectOption('6');
      await page.locator('#in-carrier').selectOption('KT');
      check((await usual1().textContent()) === '이 거래처는 지금까지 늘 LG U+였어요', `1/3의 노란 글: ${await usual1().textContent()}`);
      await shot('usual-carrier1');
      await page.locator('#in-supplier').selectOption('4');
      check((await page.locator('#in-carrier').inputValue()) === 'KT' && (await usual1().textContent()) === '이 거래처는 지난번에 SKT였어요', `거래처를 바꾸니 사람이 고른 통신사가 ${await page.locator('#in-carrier').inputValue()} · ${await usual1().textContent()}`);
      // 나갔다 와도 사람이 고른 것이에요.
      await button('처음').click();
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      check((await page.locator('#in-carrier').inputValue()) === 'KT' && await usual1().isVisible(), `다시 연 1/3의 통신사: ${await page.locator('#in-carrier').inputValue()}`);
      await page.locator('#in-supplier').selectOption('6');
      check((await page.locator('#in-carrier').inputValue()) === 'KT', `나갔다 와서 거래처를 바꾸니 사람이 고른 통신사가 ${await page.locator('#in-carrier').inputValue()}`);
      await page.locator('#in-supplier').selectOption('4');
      await page.locator('#in-declared').fill('3');
      await button('찍기').click();
      await visible('inv-intake2');
      await checked();
      check((await page.locator('#usual-line2').textContent()) === '이 거래처는 지난번에 SKT였어요', `2/3의 노란 글: ${await page.locator('#usual-line2').textContent()}`);
      check((await page.locator('#carrier-line').textContent()) === '통신사별 · KT 2대 · 자급제 1대', `사람이 고른 통신사가 안 갔어요: ${await page.locator('#carrier-line').textContent()}`);
      await clean(step);
      // 통신사를 모르는 거래처로 바꾸면 앞 거래처의 통신사가 남아 있다고 말해요. 거래처를 비우면 그 거래처의 노란 글은 없어져요.
      await openWith(SUPPLIERS, {});
      await page.locator('#in-supplier').selectOption('4');
      check(await usual1().isHidden(), `거래처의 통신사로 찼는데 노란 글이 있어요: ${await usual1().textContent()}`);
      const left1 = async (why) => check((await page.locator('#in-carrier').inputValue()) === 'SKT' && await usual1().isVisible() && (await usual1().textContent()) === '통신사는 앞 거래처의 SKT 그대로예요. 맞는지 봐 주세요',
        `${why}: ${await page.locator('#in-carrier').inputValue()} · ${await usual1().textContent()}`);
      await page.locator('#in-supplier').selectOption('5');
      await left1('통신사를 모르는 거래처로 바꿨을 때');
      await page.locator('#in-supplier').selectOption('4');
      check(await usual1().isHidden(), `앞 거래처로 되돌렸는데 노란 글이 남았어요: ${await usual1().textContent()}`);
      await button('목록에 없어요').click();
      await left1('목록에 없는 거래처일 때');
      await page.locator('#in-carrier').selectOption('KT');
      check(await usual1().isHidden(), `사람이 통신사를 골랐는데 노란 글이 남았어요: ${await usual1().textContent()}`);
      await page.locator('#in-supplier').selectOption('6');
      check((await usual1().textContent()) === '이 거래처는 지금까지 늘 LG U+였어요', `다시 고른 거래처의 노란 글: ${await usual1().textContent()}`);
      await button('목록에 없어요').click();
      check(await usual1().isHidden(), `거래처를 비웠는데 그 거래처의 노란 글이 남았어요: ${await usual1().textContent()}`);
      await clean(step);
      // 거래처의 통신사를 모르면 그 모델이 늘 쓰던 것으로 폰마다 채워요. 상자가 자급제인 폰은 그대로예요.
      await openWith(SUPPLIERS, { 1234567: 'LG U+', 7654321: 'KT', '0000005': 'SKT' });
      await page.locator('#in-supplier').selectOption('5');
      check((await page.locator('#in-carrier').inputValue()) === 'unknown' && await usual1().isHidden(), '통신사를 모르는 거래처인데 채웠거나 노란 글이 있어요');
      await page.locator('#in-declared').fill('3');
      await button('찍기').click();
      await visible('inv-intake2');
      await page.waitForFunction(() => document.querySelector('#carrier-line').textContent === '통신사별 · LG U+ 1대 · KT 1대 · 자급제 1대');
      check((await cardText('1234567', '.carrier')) === '통신사 LG U+' && (await cardText('1234567', '.carrier-by')) === '거래처로는 몰라서 모델로 짐작했어요. 통신사가 맞나요?', `모델이 늘 쓰던 통신사 카드: ${await cardText('1234567', '.inv-extra')}`);
      check((await cardText('0000005', '.usual')) === null && (await cardText('1234567', '.usual')) === null, '맞는 통신사인데 노란 글이 있어요');
      const saved = () => page.evaluate(() => window.__fakeState.draft.phones.map((x) => `${x.carrier}/${x.carrier_by}`));
      check(JSON.stringify(await saved()) === JSON.stringify(['LG U+/model', 'KT/model', '자급제/label']), `저장한 통신사: ${JSON.stringify(await saved())}`);
      // 사람이 바꾸면 그것이 이기고, 카드에 노란 글이에요. 다시 검사해도 안 바뀌어요.
      await page.locator('#intake-phones article.card').filter({ hasText: '1234567' }).locator('.pick-box').check();
      await page.locator('#in-carrier2').selectOption('SKT');
      await button('통신사 바꾸기').click();
      await page.waitForFunction(() => document.querySelector('#carrier-line').textContent === '통신사별 · SKT 1대 · KT 1대 · 자급제 1대');
      check((await cardText('1234567', '.usual')) === '이 모델은 지금까지 늘 LG U+였어요', `카드의 노란 글: ${await cardText('1234567', '.usual')}`);
      await shot('usual-carrier2');
      await page.locator('#inv-intake2 .bar .back').click();
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake2');
      await checked();
      check((await page.locator('#carrier-line').textContent()) === '통신사별 · SKT 1대 · KT 1대 · 자급제 1대', `다시 검사하니 사람이 고른 통신사가 바뀌었어요: ${await page.locator('#carrier-line').textContent()}`);
      // 뒤에 거래처를 고르면 거래처의 것이 이겨요. 저절로 채운 폰은 묻지 않고 따라가고, 사람이 고른 폰은 그대로예요.
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      await page.locator('#in-supplier').selectOption('6');
      check((await page.locator('#in-carrier').inputValue()) === 'LG U+', `바꾼 거래처의 통신사: ${await page.locator('#in-carrier').inputValue()}`);
      await button('2/3으로').click();
      await visible('inv-intake2');
      await checked();
      check((await saved()).join(' ') === 'SKT/hand LG U+/supplier 자급제/label' && await page.locator('#confirm-sheet').isHidden(), `거래처를 바꾼 뒤: ${(await saved()).join(' ')}`);
      check((await page.locator('#usual-line2').textContent()) === '이 거래처는 지금까지 늘 LG U+였어요' && (await cardText('1234567', '.usual')) === null, '거래처의 노란 글이 없거나 모델 것까지 겹쳐 보여요');
      await clean(step);
      // 3/3으로 간 뒤에 온 검사 답으로는 안 채워요: 거기서 본 통신사와 다르게 등록되지 않게요. 2/3으로 돌아오면 채워요.
      await openWith(SUPPLIERS, { 1234567: 'LG U+', 7654321: 'KT', '0000005': 'SKT' });
      await page.evaluate(() => {
        const real = window.__fake.inv_check;
        window.__fake.inv_check = () => new Promise((done) => { window.__letCheck = () => { window.__fake.inv_check = real; done(real()); }; });
      });
      await page.locator('#in-supplier').selectOption('5');
      await page.locator('#in-declared').fill('3');
      await button('찍기').click();
      await visible('inv-intake2');
      await page.waitForFunction(() => !!window.__letCheck);
      await button('등록 단계로').click();
      await visible('inv-intake3');
      const summary = () => page.locator('#register-summary').innerText();
      check((await summary()).includes('3대 · 모름 2 · 자급제 1'), `검사 답이 오기 전의 3/3: ${await summary()}`);
      await page.evaluate(() => window.__letCheck());
      await page.waitForTimeout(400);
      check((await saved()).join(' ') === 'unknown/null unknown/null 자급제/label' && (await summary()).includes('3대 · 모름 2 · 자급제 1'), `3/3에서 통신사가 바뀌었어요: ${(await saved()).join(' ')} · ${await summary()}`);
      await page.locator('#btn-back-2').click();
      await visible('inv-intake2');
      await page.waitForFunction(() => document.querySelector('#carrier-line').textContent === '통신사별 · LG U+ 1대 · KT 1대 · 자급제 1대');
      await clean(step);
      // 새 칸이 없는 옛 서버면 지금과 같아요: 모름 그대로고 노란 글도 없어요.
      await openWith([{ supplier_id: 5, name: '가상부가2', default_carrier: null }], {});
      await page.locator('#in-supplier').selectOption('5');
      await page.locator('#in-declared').fill('3');
      await button('찍기').click();
      await visible('inv-intake2');
      await checked();
      check((await page.locator('#carrier-line').textContent()) === '통신사별 · 모름 2대 · 자급제 1대' && await page.locator('#usual-line2').isHidden() && (await page.locator('.usual, .carrier-by').count()) === 0, `새 칸이 없을 때: ${await page.locator('#carrier-line').textContent()}`);
      await clean(step);
    }

    step = '5i2. 붙인 글의 통신사는 그 줄의 폰에만 · 폰 하나만 바꾼 통신사는 다음 폰에 안 따라가고 모두 바꾼 것은 따라가요 · 물음의 답은 바로 저장(PA-통신사)';
    {
      // text_carrier_stays_on_its_line · one_phone_carrier_does_not_stick · whole_intake_carrier_sticks · carrier_answer_is_saved
      const sheet = page.locator('#paste-sheet');
      const infos = () => page.locator('#paste-infos').innerText();
      const saved = async () => (await page.evaluate(() => window.__fakeState.draft.phones.map((x) => `${x.phone.number}/${x.carrier}/${x.carrier_by}`))).join(' ');
      const start = async () => {
        await open('intake');
        await visible('inv-home');
        await page.evaluate(() => {
          const lists = window.__fake.inv_lists();
          window.__fake.inv_lists = () => ({ ...lists, suppliers: [{ supplier_id: 4, name: '가상부가1', default_carrier: 'SKT' }, { supplier_id: 5, name: '가상부가2', default_carrier: null }, { supplier_id: 6, name: '가상대리점', default_carrier: 'LG U+' }] });
          window.__fake.inv_check = () => {
            const units = window.__fakeState.draft.phones.map(({ phone: p }) => ({ brand: p.brand === '아이폰' ? 'apple' : 'samsung', number: p.number, verdict: 'new', model: null }));
            return { units, counts: { new: units.length } };
          };
        });
        await button('입고').click();
        await visible('inv-intake1');
        await page.waitForFunction(() => document.querySelectorAll('#in-supplier option').length === 4);
      };
      const openPaste = async (btn, text) => {
        await page.evaluate((t) => { window.__fakeState.clip = t; }, text);
        await page.locator(btn).click();
        await sheet.waitFor({ state: 'visible' });
      };
      const put = async (n) => {
        await page.locator('#btn-paste-ok').click();
        await page.waitForFunction((m) => window.__fakeState.draft.phones.length === m && document.querySelector('#paste-sheet').hidden, n);
      };
      const checked = (n) => page.waitForFunction((m) => document.querySelector('#check-line').textContent === `새로 들어옴 ${m}대`, n);

      // 거래처의 통신사(SKT)를 아는 입고에 KT라고 적힌 글 한 줄: 그 폰만 KT이고, 뒤에 붙인 폰 · 찍은 폰은 SKT예요.
      await start();
      await page.locator('#in-supplier').selectOption('4');
      await openPaste('#btn-paste1', 'SM-S942N_256G 블랙 1234567 KT');
      await put(1);
      await visible('inv-intake2');
      await openPaste('#btn-paste2', '7654321\n2345678');
      check((await infos()).includes('같이 넣어요: 통신사 SKT'), `안 적힌 폰의 통신사를 안 말했어요: ${await infos()}`);
      await put(3);
      await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '0000005' }]; });
      await button('더 찍기').click();
      await checked(4);
      check((await saved()) === '1234567/KT/text 7654321/SKT/supplier 2345678/SKT/supplier 0000005/SKT/supplier', `글 한 줄의 통신사가 다른 폰에 갔어요: ${await saved()}`);
      // 폰 하나만 KT로 바꿨으면 칸은 이 입고의 통신사로 돌아와요: 뒤에 붙인 폰까지 사람이 고른 KT가 되지 않게요.
      await page.locator('#intake-phones article.card').filter({ hasText: '7654321' }).locator('.pick-box').check();
      await page.locator('#in-carrier2').selectOption('KT');
      await button('통신사 바꾸기').click();
      await page.waitForFunction(() => document.querySelector('#carrier-line').textContent === '통신사별 · KT 2대 · SKT 2대');
      check((await page.locator('#in-carrier2').inputValue()) === 'SKT', `폰 하나를 바꾼 뒤 통신사 칸: ${await page.locator('#in-carrier2').inputValue()}`);
      check((await page.locator('#carrier-next').innerText()) === '뒤에 찍거나 붙이는 폰은 SKT로 들어가요', `칸이 되돌아온 것을 말하지 않았어요: '${await page.locator('#carrier-next').innerText()}'`);
      await openPaste('#btn-paste2', '0000006');
      check((await infos()).includes('같이 넣어요: 통신사 SKT'), `폰 하나를 바꾼 뒤 창의 통신사: ${await infos()}`);
      await put(5);
      await checked(5);
      check((await saved()).endsWith('7654321/KT/hand 2345678/SKT/supplier 0000005/SKT/supplier 0000006/SKT/supplier'), `폰 하나만 바꿨는데 뒤의 폰이 따라갔어요: ${await saved()}`);
      // 거래처를 바꾸면 앞 거래처의 통신사로 들어간 폰만 묻고, 글과 사람이 정한 폰은 그대로예요.
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      await page.locator('#in-supplier').selectOption('6');
      await button('2/3으로').click();
      await visible('confirm-sheet');
      check((await page.locator('#confirm-text').textContent()) === '찍은 폰 3대의 통신사도 LG U+로 바꿀까요?', `거래처를 바꾼 뒤 물음: ${await page.locator('#confirm-text').textContent()}`);
      await page.locator('#btn-confirm-ok').click();
      await visible('inv-intake2');
      check((await saved()) === '1234567/KT/text 7654321/KT/hand 2345678/LG U+/supplier 0000005/LG U+/supplier 0000006/LG U+/supplier', `거래처를 바꾼 뒤: ${await saved()}`);

      // 1/3에서 통신사를 바꾸고 [붙여넣기] → [바꾸기] → 창은 [취소] → [처음]: 바꾼 것이 남아 있어요.
      await checked(5);
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      await page.locator('#in-carrier').selectOption('자급제');
      await page.evaluate(() => { window.__fakeState.clip = '0000007'; });
      await page.locator('#btn-paste1').click();
      await visible('confirm-sheet');
      check((await page.locator('#confirm-text').textContent()) === '찍은 폰 3대의 통신사도 자급제로 바꿀까요?', `붙이기 전 물음: ${await page.locator('#confirm-text').textContent()}`);
      await page.locator('#btn-confirm-ok').click();
      await sheet.waitFor({ state: 'visible' });
      await page.locator('#btn-paste-cancel').click();
      await button('처음').click();
      await visible('inv-home');
      const kept = '1234567/KT/text 7654321/KT/hand 2345678/자급제/hand 0000005/자급제/hand 0000006/자급제/hand';
      check((await saved()) === kept && (await page.evaluate(() => window.__fakeState.draft.carrier)) === '자급제', `[바꾸기] 뒤 창을 닫고 나갔더니 저장이 안 됐어요: ${await saved()}`);
      await button('입고').click();
      await visible('inv-intake2');
      await checked(5);
      check((await page.locator('#carrier-line').textContent()) === '통신사별 · KT 2대 · 자급제 3대' && (await saved()) === kept, `다시 연 2/3: ${await page.locator('#carrier-line').textContent()} · ${await saved()}`);
      // 폰을 안 고르고 2/3의 통신사 칸만 바꿔 뒀으면, 이번에 붙이는 폰이 그 통신사예요([더 찍기]와 같아요).
      await page.locator('#in-carrier2').selectOption('LG U+');
      await openPaste('#btn-paste2', '0000008');
      check((await infos()).includes('같이 넣어요: 통신사 LG U+'), `2/3의 칸을 바꾼 뒤 창의 통신사: ${await infos()}`);
      await put(6);
      check((await saved()) === `${kept} 0000008/LG U+/hand`, `2/3의 칸을 바꾸고 붙인 뒤: ${await saved()}`);
      await clean(step);

      // 박스를 먼저 찍고 거래처의 글을 뒤에 붙여도 글에 적힌 통신사 · 모델 · 비고가 찍은 폰에 들어가요. 되돌리면 찍은 그대로예요(마지막 확인 LASTAPP-1).
      await start();
      await page.locator('#in-supplier').selectOption('4');
      await page.locator('#in-declared').fill('3');
      await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '1234567' }, { number: '7654321' }, { number: '0000005' }]; });
      await page.locator('#btn-scan').click();
      await visible('inv-intake2');
      await checked(3);
      const SCANNED = '1234567/SKT/supplier 7654321/SKT/supplier 0000005/SKT/supplier';
      check((await saved()) === SCANNED, `찍은 폰의 통신사: ${await saved()}`);
      await openPaste('#btn-paste2', 'S26 256 블랙\n1234567 KT\n7654321 KT\n0000005 박스 찌그러짐');
      check((await infos()) === '이미 목록에 있는 3대에 글의 내용을 더해요(모델 이름 · 통신사 · 비고)', `찍은 폰에 더하는 것을 안 말했어요: ${await infos()}`);
      check((await page.locator('#paste-rows li').allInnerTexts()).join(' | ') === '1234567 목록에 있는 폰 · S26 256 블랙 · KT | 7654321 목록에 있는 폰 · S26 256 블랙 · KT | 0000005 목록에 있는 폰 · S26 256 블랙 · 비고 박스 찌그러짐', `더할 폰의 줄: ${await page.locator('#paste-rows li').allInnerTexts()}`);
      await put(3);
      await page.waitForFunction(() => document.querySelector('#carrier-line').textContent === '통신사별 · KT 2대 · SKT 1대');
      check((await saved()) === '1234567/KT/text 7654321/KT/text 0000005/SKT/supplier', `글을 더한 뒤 통신사: ${await saved()}`);
      check((await page.locator('#intake-phones article.card').filter({ hasText: '0000005' }).innerText()).includes('박스 찌그러짐'), '더한 비고가 카드에 없어요');
      check((await page.locator('#intake2-msg').innerText()).startsWith('이미 있던 3대에 글의 내용을 더했어요'), `넣은 뒤의 말: ${await page.locator('#intake2-msg').innerText()}`);
      check((await page.locator('#btn-paste-undo2').innerText()) === '방금 3대에 더한 글 되돌리기', `되돌리기 단추: ${await page.locator('#btn-paste-undo2').innerText()}`);
      await page.locator('#btn-paste-undo2').click();
      await page.waitForFunction(() => document.querySelector('#carrier-line').textContent === '통신사별 · SKT 3대');
      check((await saved()) === SCANNED && !(await page.evaluate(() => window.__fakeState.draft.phones.some((x) => x.phone.pasted))), `되돌린 뒤: ${await saved()}`);
      check((await page.locator('#intake2-msg').innerText()).startsWith('3대에 더한 글을 뺐어요') && await page.locator('#btn-paste-undo2').isHidden(), `되돌린 뒤의 말: ${await page.locator('#intake2-msg').innerText()}`);
      await clean(step);

      // 다시 연 2/3에서 검사 답이 통신사 목록보다 먼저 와도, 목록이 오면 그 모델이 늘 쓰던 통신사로 채워요(LASTAPP-3).
      await start();
      await page.locator('#in-supplier').selectOption('5');
      await page.locator('#in-declared').fill('1');
      await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '1234567' }]; });
      await page.locator('#btn-scan').click();
      await visible('inv-intake2');
      await checked(1);
      check((await saved()) === '1234567/unknown/null', `통신사를 모르는 폰: ${await saved()}`);
      const draft = await page.evaluate(() => window.__fakeState.draft);
      await open('intake');
      await visible('inv-home');
      await page.evaluate((d) => {
        window.__fakeState.draft = d;
        const lists = window.__fake.inv_lists();
        window.__fake.inv_lists = () => new Promise((ok) => { window.__giveLists = () => ok(lists); });
        window.__fake.inv_check = () => ({ units: [{ brand: 'samsung', number: '1234567', verdict: 'new', model: { model_id: 1, name: 'S26 256 블랙' }, usual_carrier: 'KT' }], counts: { new: 1 } });
      }, draft);
      await button('입고').click();
      await visible('inv-intake2');
      await checked(1);
      check((await page.locator('#carrier-line').textContent()) === '통신사별 · 모름 1대', `목록이 오기 전: ${await page.locator('#carrier-line').textContent()}`);
      await page.evaluate(() => window.__giveLists());
      await page.waitForFunction(() => document.querySelector('#carrier-line').textContent === '통신사별 · KT 1대');
      check((await saved()) === '1234567/KT/model', `목록이 온 뒤 저장된 통신사: ${await saved()}`);
      await clean(step);

      // 이 입고의 폰을 모두 골라 바꿨으면 이 입고의 통신사예요: 칸이 그대로고, 뒤에 찍거나 붙이는 폰도 그 통신사예요(찍은 폰만 있어도 같아요).
      for (const how of ['붙임', '찍음']) {
        await start();
        await page.locator('#in-supplier').selectOption('4');
        if (how === '붙임') {
          await openPaste('#btn-paste1', '1234567\n7654321');
          await put(2);
        } else {
          await page.locator('#in-declared').fill('4');
          await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '1234567' }, { number: '7654321' }]; });
          await page.locator('#btn-scan').click();
        }
        await visible('inv-intake2');
        await checked(2);
        check(await page.locator('#carrier-next').isHidden(), `${how}: 바꾼 폰이 없는데 뒤의 폰을 말해요`);
        for (const n of ['1234567', '7654321']) await page.locator('#intake-phones article.card').filter({ hasText: n }).locator('.pick-box').check();
        await page.locator('#in-carrier2').selectOption('KT');
        await button('통신사 바꾸기').click();
        await page.waitForFunction(() => document.querySelector('#carrier-line').textContent === '통신사별 · KT 2대');
        check((await page.locator('#in-carrier2').inputValue()) === 'KT' && await page.locator('#carrier-next').isHidden(), `${how}: 모두 바꾼 뒤 통신사 칸: ${await page.locator('#in-carrier2').inputValue()}`);
        await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '0000005' }]; });
        await button('더 찍기').click();
        await checked(3);
        await openPaste('#btn-paste2', '0000006');
        check((await infos()).includes('같이 넣어요: 통신사 KT'), `${how}: 모두 바꾼 뒤 창의 통신사: ${await infos()}`);
        await put(4);
        await checked(4);
        check((await saved()) === '1234567/KT/hand 7654321/KT/hand 0000005/KT/hand 0000006/KT/hand', `${how}: 모두 바꿨는데 뒤의 폰이 앞의 통신사로 들어갔어요: ${await saved()}`);
        // 나갔다 와도 그대로예요.
        await button('처음').click();
        await visible('inv-home');
        await button('입고').click();
        await visible('inv-intake2');
        check((await page.locator('#in-carrier2').inputValue()) === 'KT', `${how}: 다시 연 2/3의 통신사 칸: ${await page.locator('#in-carrier2').inputValue()}`);
        await clean(step);
      }

      // 거래처를 모르면 글의 통신사로 채우고 말해요. 뒤에 거래처를 고르면 글에 적힌 폰만 묻고, [그대로 두기]면 그 폰은 다시 안 바꿔요.
      await start();
      await openPaste('#btn-paste1', 'SM-S942N_256G 블랙 1234567 KT');
      check((await page.locator('#paste-warns').innerText()) === '뒤에 찍는 폰도 KT로 들어가요', `위 칸을 채우면서 말하지 않았어요: ${await page.locator('#paste-warns').innerText()}`);
      await put(1);
      await openPaste('#btn-paste1', '7654321');
      await put(2);
      check((await saved()) === '1234567/KT/text 7654321/KT/guess' && await page.locator('#inv-intake1').isVisible(), `거래처를 모를 때: ${await saved()}`);
      await page.locator('#in-supplier').selectOption('4');
      check((await page.locator('#in-carrier').inputValue()) === 'SKT', `거래처를 고른 뒤 통신사: ${await page.locator('#in-carrier').inputValue()}`);
      await button('2/3으로').click();
      await visible('confirm-sheet');
      check((await page.locator('#confirm-text').textContent()) === '찍은 폰 1대의 통신사도 SKT로 바꿀까요?', `글에 적힌 폰을 묻는 글: ${await page.locator('#confirm-text').textContent()}`);
      await page.locator('#btn-confirm-cancel').click();
      await visible('inv-intake2');
      check((await saved()) === '1234567/KT/hand 7654321/SKT/supplier', `[그대로 두기] 뒤: ${await saved()}`);
      await clean(step);

      // 붙인 글로 거래처를 이제 알았으면, 앞에서 모르고 넣은 폰도 묻지 않고 그 거래처의 통신사예요(서버에 못 닿아 검사를 못 해도요).
      await start();
      await page.evaluate(() => { window.__fake.inv_check = () => { throw { code: 'unreachable', message: '서버에 닿지 않아요', retry_after_s: null }; }; });
      await openPaste('#btn-paste1', '1234567');
      check((await infos()).includes('같이 넣어요: 통신사 모름 · 온 대수 1'), `통신사를 모를 때 창: ${await infos()}`);
      await put(1);
      check((await saved()) === '1234567/unknown/null', `거래처를 모르는 폰: ${await saved()}`);
      await openPaste('#btn-paste1', '가상부가1에서 보냅니다\n7654321');
      await put(2);
      await visible('inv-intake2');
      check((await saved()) === '1234567/SKT/supplier 7654321/SKT/supplier', `글로 거래처를 채운 뒤: ${await saved()}`);
      await clean(step);
    }

    step = '5j. 카톡의 [공유]로 온 글: 로그인 전 · 다른 화면 · 적던 것이 있어도 안 잃고 붙여넣기 창으로 열려요(PA-5)';
    {
      // shared_text_opens_the_paste_sheet: 글을 받아도 창만 뜨고, 넣는 것은 [넣기]를 누를 때뿐이에요. 적던 것은 덮지 않아요.
      const sheet = page.locator('#paste-sheet');
      const note = page.locator('#login-shared');
      const title = () => page.locator('#paste-title').textContent();
      const warned = () => page.locator('#paste-warns').innerText();
      const press = (id) => page.locator(id).click();
      const numbers = () => page.evaluate(() => ((window.__fakeState.draft || {}).phones || []).map((dp) => dp.phone.number).join(' '));
      /** 카톡에서 [공유]하고 앱이 앞으로 온 것처럼요. */
      const arrive = (text) => page.evaluate((t) => {
        window.__fakeState.shared = t;
        document.dispatchEvent(new Event('visibilitychange'));
      }, text);
      const quiet = async (why) => {
        await page.waitForTimeout(1200);
        check(await sheet.isHidden(), why);
      };
      const CHAT = '가상폰 256 블랙\n1234567\n가상폰 512 실버\nQW3RT5YU8P';
      const signIn = async () => {
        await page.evaluate(() => {
          const out = window.__fake.inv_status();
          window.__fake.inv_status = () => ({ ...out, signed_in: true, me: window.__fake.inv_me() });
          window.__fake.inv_login = () => ({ state: 'ok' });
        });
        await page.locator('#login-name').fill('김시험');
        await page.locator('#login-pin').fill('0420');
        await button('로그인').click();
      };

      // 앱이 꺼져 있었고 로그인도 안 했어요: 로그인 화면이 글을 받았다고 알리고, 로그인하면 창이 열려요.
      await page.goto(`${base}/index.html?case=login&shared=${encodeURIComponent(CHAT)}`);
      await visible('inv-login');
      await note.waitFor({ state: 'visible' });
      check((await note.textContent()) === '받은 글이 있어요. 로그인하면 붙여넣기 창이 열려요', `로그인 화면의 알림: ${await note.textContent()}`);
      check(await sheet.isHidden(), '로그인 전에 붙여넣기 창이 떴어요');
      await shot('shared-login');
      await signIn();
      await sheet.waitFor({ state: 'visible' });
      check(await page.locator('#inv-home').isVisible() && (await title()) === '2대를 읽었어요', `로그인 뒤: ${await title()}`);
      check((await count('plugin:boxscan|read_clipboard')) === 0, '공유로 온 글인데 클립보드를 읽었어요');
      check(await page.locator('#btn-paste-ok').isVisible() && (await numbers()) === '', '누르기 전에 넣었거나 [넣기]가 없어요');
      await press('#btn-paste-cancel');
      await quiet('[취소]했는데 창이 또 떴어요');
      check(await page.locator('#inv-home').isVisible() && (await numbers()) === '' && (await page.locator('#in-paste').inputValue()) === '', '[취소] 뒤에 넣었거나 글이 남았어요');
      await clean(step);

      // 다른 화면에서 적던 중이면 그 위에 떠요. [취소]면 적던 것이 그대로고, [넣기]면 입고로 가요.
      await open('intake');
      await visible('inv-home');
      await button('번호 찾기').click();
      await visible('inv-lookup');
      await page.locator('#lookup-text').fill('00000');
      await arrive(CHAT);
      await sheet.waitFor({ state: 'visible' });
      check(await page.locator('#lookup-text').evaluate((e) => e !== document.activeElement), '창이 떴는데 커서가 뒤의 칸에 있어요');
      check((await warned()) === '', `만들던 입고가 없는데 노란 글이 있어요: ${await warned()}`);
      await press('#btn-paste-cancel');
      check(await page.locator('#inv-lookup').isVisible() && (await page.locator('#lookup-text').inputValue()) === '00000', '[취소]했는데 보던 화면이나 적던 번호가 바뀌었어요');
      await arrive(`${CHAT}\n나머지는 다음에`);
      await sheet.waitFor({ state: 'visible' });
      await press('#btn-paste-ok');
      await visible('inv-intake1');
      await page.waitForFunction(() => document.querySelector('#intake1-msg').textContent.startsWith('2대를 넣었어요 · 거래처를 골라 주세요'));
      check((await numbers()) === '1234567 QW3RT5YU8P' && (await page.locator('#in-declared').inputValue()) === '2', `넣은 뒤 1/3: ${await numbers()} · ${await page.locator('#in-declared').inputValue()}`);

      // 1/3에 적던 것(칸을 떠나기 전)은 그대로고, 이미 있는 번호는 건너뛰어요. 빠진 것이 없으면 2/3으로 가요.
      await page.locator('#in-supplier').selectOption('4');
      await page.locator('#in-declared').fill('7');
      await page.locator('#in-tracking').fill('9999-0000');
      await arrive('총 2대\n1234567\n7654321\n송장 1234-5678-9012');
      await sheet.waitFor({ state: 'visible' });
      check((await warned()) === '송장 번호는 이미 적혀 있어서 그대로 뒀어요(글에는 123456789012)', `1/3에서 받은 글의 노란 글: ${await warned()}`);
      await press('#btn-paste-ok');
      await visible('inv-intake2');
      check((await page.locator('#intake2-msg').textContent()) === '1대를 넣었어요 · 이미 있던 1대는 건너뛰었어요', `1/3에서 넣은 뒤 글: ${await page.locator('#intake2-msg').textContent()}`);
      const d = await page.evaluate(() => window.__fakeState.draft);
      check(JSON.stringify([d.supplier_id, d.tracking_no, d.declared_count]) === '[4,"9999-0000",7]', `적던 것을 덮었어요: ${JSON.stringify([d.supplier_id, d.tracking_no, d.declared_count])}`);

      // 물음이 떠 있으면 답한 다음에 열려요. 창이 떠 있을 때 또 오면 그 창을 닫은 다음에 열려요.
      await page.locator('#btn-intake-drop2').click();
      await visible('confirm-sheet');
      await arrive('0000005');
      await quiet('물음이 떠 있는데 붙여넣기 창이 떴어요');
      await press('#btn-confirm-cancel');
      await sheet.waitFor({ state: 'visible' });
      check((await title()) === '1대를 읽었어요', `물음 뒤에 열린 창: ${await title()}`);
      await arrive('0000006\n0000007');
      await page.waitForTimeout(300);
      check((await title()) === '1대를 읽었어요', '보고 있던 창의 글이 바뀌었어요');
      await press('#btn-paste-ok');
      await page.waitForFunction(() => document.querySelector('#paste-title').textContent === '2대를 읽었어요');
      check((await numbers()) === '1234567 QW3RT5YU8P 7654321 0000005', `첫 글을 넣은 뒤: ${await numbers()}`);
      await press('#btn-paste-ok');
      await page.waitForFunction(() => window.__fakeState.draft.phones.length === 6);

      // 첫 화면에서 받았는데 만들던 입고가 있으면, 어디에 더하는지 먼저 말해요.
      await page.locator('#inv-intake2 .bar .back').click();
      await visible('inv-home');
      await arrive('0000008');
      await sheet.waitFor({ state: 'visible' });
      check((await warned()) === '만들던 입고(<b>굵게</b> · 6대)에 더해요', `어디에 더하는지: ${await warned()}`);
      await shot('shared-into');
      await press('#btn-paste-ok');
      await visible('inv-intake2');
      check((await numbers()).split(' ').length === 7, `첫 화면에서 넣은 뒤: ${await numbers()}`);
      await clean(step);
    }

    step = '5k. 공유로 온 글: 등록하는 중 · 공용 폰 · 0단계 결과 · 오래된 글(PA-5)';
    {
      const sheet = page.locator('#paste-sheet');
      const note = page.locator('#login-shared');
      const press = (id) => page.locator(id).click();
      const numbers = () => page.evaluate(() => ((window.__fakeState.draft || {}).phones || []).map((dp) => dp.phone.number).join(' '));
      const arrive = (text) => page.evaluate((t) => {
        window.__fakeState.shared = t;
        window.dispatchEvent(new Event('focus')); // 화면을 나눠 쓰면 앱이 가려진 적이 없어서 이것만 와요
      }, text);

      // 글은 한 번만 받을 수 있어서, 앱이 뒤에 있으면 가져오지 않아요. 앞으로 온 다음에 가져와 열어요.
      await open('intake');
      await visible('inv-home');
      const takes = () => count('plugin:boxscan|take_shared_text');
      const before = await takes();
      await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
      await arrive('1234567');
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await page.waitForTimeout(1200);
      check((await takes()) === before && await sheet.isHidden(), `앱이 뒤에 있는데 받은 글을 ${(await takes()) - before}번 가져왔어요`);
      await page.evaluate(() => {
        delete document.visibilityState;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await sheet.waitFor({ state: 'visible' });
      await press('#btn-paste-cancel');
      await clean(step);

      // 등록의 답을 기다리는 중이면, 답이 온 다음에 새 입고로 열려요(보낸 묶음에 섞이지 않아요). 결과 글은 그대로예요.
      await open('intake');
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      await page.locator('#in-supplier').selectOption('4');
      await page.locator('#in-declared').fill('2');
      // 찍는 화면이 떠 있는 동안 왔어요: 찍은 것을 다 붙인 다음에 2/3에서 열려서, 방금 찍은 번호를 건너뛰어요.
      await page.evaluate(() => {
        const live = window.__fake['plugin:boxscan|scan_live'];
        window.__fake['plugin:boxscan|scan_live'] = async () => { await new Promise((ok) => setTimeout(ok, 1500)); return live(); };
      });
      await button('찍기').click();
      await arrive('0000001\n1234567');
      await page.waitForTimeout(1000);
      check(await sheet.isHidden(), '찍는 중에 붙여넣기 창이 떴어요');
      await sheet.waitFor({ state: 'visible' });
      check(await page.locator('#inv-intake2').isVisible() && (await page.locator('#paste-infos').innerText()).includes('이미 목록에 있는 1대는 건너뛰어요'), `찍은 다음에 열린 창: ${await page.locator('#paste-infos').innerText()}`);
      await press('#btn-paste-cancel');
      await page.locator('#intake-phones .retype-box').fill('TESTSN0001');
      await button('등록 단계로').click();
      await visible('inv-intake3');
      await page.evaluate(() => {
        const real = window.__fake.inv_register;
        window.__fake.inv_register = (args) => new Promise((ok) => { window.__letGo = () => ok(real(args)); });
      });
      await button('등록', true).click();
      await arrive('1234567');
      await page.waitForTimeout(1200);
      check(await sheet.isHidden(), '등록하는 중에 붙여넣기 창이 떴어요');
      await page.evaluate(() => window.__letGo());
      await sheet.waitFor({ state: 'visible' });
      check((await page.locator('#register-done-line').textContent()).startsWith('등록했어요 · 확인 대기'), `등록 결과: ${await page.locator('#register-done-line').textContent()}`);
      check((await page.locator('#paste-warns').innerText()) === '' && (await numbers()) === '', '보낸 묶음에 더하려고 해요');
      await press('#btn-paste-ok');
      await visible('inv-intake1');
      check((await numbers()) === '1234567' && (await page.locator('#in-supplier').inputValue()) === '', `새 입고: ${await numbers()}`);
      await clean(step);

      // 입고를 버릴지 묻는 사이에 왔으면 버린 다음 첫 화면에서 열려요. 첫 화면으로 가며 걷는 기록(늦게 와요)이 막 뜬 창을 닫지 않아요.
      await page.evaluate(() => {
        const back = history.back.bind(history);
        history.back = () => setTimeout(back, 400);
      });
      await page.locator('#btn-intake-drop').click();
      await visible('confirm-sheet');
      await arrive('7654321');
      await press('#btn-confirm-ok');
      await page.waitForFunction(() => document.querySelector('#confirm-text').dataset.step === '2' && !document.querySelector('#btn-confirm-ok').disabled);
      await press('#btn-confirm-ok');
      await sheet.waitFor({ state: 'visible' });
      await page.waitForTimeout(600);
      check(await page.locator('#inv-home').isVisible() && await sheet.isVisible() && (await page.locator('#paste-warns').innerText()) === '', '버린 뒤 첫 화면에 창이 없거나 버린 입고에 더하려고 해요');
      await press('#btn-paste-cancel');
      check((await numbers()) === '', '버렸는데 폰이 남았어요');
      await clean(step);

      // 공용 폰: 넣은 다음 이름과 비밀번호를 물어요. 닫아도 넣은 폰은 남아 있고, 첫 화면이 말해 줘요.
      await open('shared');
      await visible('inv-home');
      await button('번호 찾기').click();
      await visible('inv-lookup');
      await arrive('1234567\nR58N12345');
      await sheet.waitFor({ state: 'visible' });
      await press('#btn-paste-ok');
      await visible('person-sheet');
      check((await numbers()) === '1234567', '이름을 묻는데 폰이 안 남았어요');
      await press('#btn-person-cancel');
      await page.waitForFunction(() => document.querySelector('#home-msg').textContent !== '');
      check(await page.locator('#inv-home').isVisible() && (await page.locator('#home-msg').textContent()) === '1대를 넣었어요 · 못 넣은 줄 1개: R58N12345(자릿수가 달라요). [입고]에서 이어서 해요', `닫은 뒤 첫 화면: ${await page.locator('#home-msg').textContent()}`);
      await button('입고').click();
      await visible('person-sheet');
      await press('#btn-person-cancel');
      // 폰이 기록 걷기(popstate)를 빠뜨려도 멈추지 않아요: 알림이 나오고 다음 글도 열려요.
      await page.evaluate(() => { history.back = () => {}; });
      await arrive('7654321');
      await sheet.waitFor({ state: 'visible' });
      await press('#btn-paste-ok');
      await visible('person-sheet');
      await press('#btn-person-cancel');
      await page.waitForFunction(() => document.querySelector('#home-msg').textContent === '1대를 넣었어요. [입고]에서 이어서 해요', null, { timeout: 8000 });
      await arrive('0000009');
      await sheet.waitFor({ state: 'visible' });
      await press('#btn-paste-cancel');
      await clean(step);

      // 0단계 결과를 보는 중: 결과는 나가면 다시 못 봐서 그 화면에 그대로 있어요.
      await open('recover');
      await visible('result');
      await arrive('1234567');
      await page.waitForTimeout(1200);
      check(await page.locator('#result').isVisible() && await sheet.isHidden(), '로그인 전인데 0단계 결과가 사라졌거나 창이 떴어요');
      await page.evaluate(() => {
        const out = window.__fake.inv_status();
        window.__fake.inv_status = () => ({ ...out, signed_in: true, me: window.__fake.inv_me() });
        window.__emit('inv://changed', window.__fake.inv_status());
      });
      await sheet.waitFor({ state: 'visible' });
      await press('#btn-paste-ok');
      await page.waitForFunction(() => document.querySelector('#recovered').textContent.startsWith('1대를 넣었어요'));
      check(await page.locator('#result').isVisible() && (await page.locator('#recovered').textContent()) === '1대를 넣었어요. [입고]에서 이어서 해요', `0단계 결과의 알림: ${await page.locator('#recovered').textContent()}`);
      check((await numbers()) === '1234567', `0단계 결과에서 넣은 폰: ${await numbers()}`);
      await page.evaluate(() => { window.__fake.inv_draft_save = () => Promise.reject({ code: 'storage', message: '폰에 저장하지 못했어요', retry_after_s: null }); });
      await arrive('7654321');
      await sheet.waitFor({ state: 'visible' });
      await press('#btn-paste-ok');
      await page.waitForFunction(() => document.querySelector('#recovered').textContent.startsWith('받은 글을'));
      check(await page.locator('#result').isVisible() && (await page.locator('#recovered').textContent()) === '받은 글을 넣지 못했어요. 다시 [공유]해 주세요 · 폰에 저장하지 못했어요', `0단계 결과에서 못 넣은 까닭: ${await page.locator('#recovered').textContent()}`);
      await clean(step);

      // 거래처 목록을 못 받아도 폰은 넣어요. 넣은 뒤의 글(못 넣은 줄)을 늦게 온 목록 오류가 덮지 않고 뒤에 붙어요.
      await open('intake');
      await visible('inv-home');
      await page.evaluate(() => {
        window.__fake.inv_lists = async () => { await new Promise((ok) => setTimeout(ok, 2500)); throw { code: 'unreachable', message: '서버에 닿지 않아요', retry_after_s: null }; };
      });
      await arrive('시험거래처\n1234567\nR58N12345');
      await sheet.waitFor({ state: 'visible' });
      check((await page.locator('#paste-warns').innerText()).includes('목록을 아직 못 받아서 글에 적힌 것은 안 넣었어요'), `목록을 못 받은 때의 노란 글: ${await page.locator('#paste-warns').innerText()}`);
      await press('#btn-paste-ok');
      await visible('inv-intake1');
      await page.waitForFunction(() => document.querySelector('#intake1-msg').textContent.includes('목록을 받지 못했어요'));
      const both = await page.locator('#intake1-msg').textContent();
      check(both.startsWith('1대를 넣었어요 · 못 넣은 줄 1개: R58N12345(자릿수가 달라요) · 거래처를 골라 주세요') && both.endsWith(' · 목록을 받지 못했어요: 서버에 닿지 않아요'), `늦은 목록 오류가 붙인 다음의 글을 덮었어요: ${both}`);
      await clean(step);

      // 창이 뜬 뒤에 목록이 와서 노란 글이 없어져도 단추는 그 자리예요: 누르려던 [넣기]가 손가락 밑에서 달아나면 엉뚱한 곳이 눌려요.
      await open('intake');
      await visible('inv-home');
      await page.evaluate(() => {
        const real = window.__fake.inv_lists;
        window.__fake.inv_lists = () => new Promise((ok) => { window.__listsCome = () => ok(real()); });
      });
      await arrive('UIP17PR-256 실버 GPTEST0021\nUIP17PR-256 실버 GPTEST0022');
      await sheet.waitFor({ state: 'visible' });
      const okTop = () => page.locator('#btn-paste-ok').evaluate((b) => Math.round(b.getBoundingClientRect().top));
      check((await page.locator('#paste-warns').innerText()) !== '', '목록이 오기 전의 노란 글이 없어요');
      const okWas = await okTop();
      await page.evaluate(() => window.__listsCome());
      await page.waitForFunction(() => document.querySelector('#paste-warns').textContent === '');
      check((await okTop()) === okWas, `목록이 온 뒤 [넣기]가 ${(await okTop()) - okWas}px 움직였어요`);
      await press('#btn-paste-cancel');
      await arrive('UIP17PR-256 실버 GPTEST0021');
      await sheet.waitFor({ state: 'visible' });
      check((await okTop()) < okWas, '다음에 연 창에 앞 창의 빈 자리가 남았어요');
      await press('#btn-paste-cancel');
      await clean(step);

      // 폰에 저장하지 못해 새 입고를 못 만들면, 말없이 버리지 않고 첫 화면에서 까닭과 다시 할 일을 말해요.
      await open('intake');
      await visible('inv-home');
      await button('번호 찾기').click();
      await visible('inv-lookup');
      await page.evaluate(() => { window.__fake.inv_draft_new = () => Promise.reject({ code: 'storage', message: '폰에 저장하지 못했어요', retry_after_s: null }); });
      await arrive('1234567');
      await page.waitForFunction(() => document.querySelector('#home-msg').textContent !== '');
      check(await page.locator('#inv-home').isVisible() && (await page.locator('#home-msg').textContent()) === '받은 글을 넣지 못했어요. 다시 [공유]해 주세요 · 폰에 저장하지 못했어요', `못 연 까닭: ${await page.locator('#home-msg').textContent()}`);
      await clean(step);

      // 목록이 조금 늦게 오면 기다렸다 열어요: 목록이 없으면 글의 거래처를 못 알아봐요.
      await open('intake');
      await visible('inv-home');
      await page.evaluate(() => {
        const real = window.__fake.inv_lists;
        window.__fake.inv_lists = async () => { await new Promise((ok) => setTimeout(ok, 700)); return real(); };
      });
      await arrive('시험거래처\n1234567');
      await sheet.waitFor({ state: 'visible' });
      check((await page.locator('#paste-warns').innerText()) === '' && (await page.locator('#paste-infos').innerText()).includes('같이 넣어요: 거래처 시험거래처') && (await page.locator('#paste-rows li').innerText()) === '1234567 모델 모름',
        `늦은 목록: ${await page.locator('#paste-warns').innerText()} · ${await page.locator('#paste-infos').innerText()} · ${await page.locator('#paste-rows li').innerText()}`);
      await press('#btn-paste-cancel');
      await clean(step);

      // 목록이나 초안을 기다리는 사이에 다른 창(이름 · 비밀번호, 버릴지 묻는 창)이 뜨면 그 위에 겹치지 않고, 그 창을 닫은 다음에 열려요.
      for (const [slow, who, asked, cancel, at] of [
        ['inv_lists', 'shared', 'person-sheet', '#btn-person-cancel', '#inv-home'],
        ['inv_draft_new', 'shared', 'person-sheet', '#btn-person-cancel', '#inv-home'],
        ['inv_lists', 'intake', 'confirm-sheet', '#btn-confirm-cancel', '#inv-intake1'],
      ]) {
        const late = `${slow} · ${asked}`;
        await open(who);
        await visible('inv-home');
        await page.evaluate((name) => {
          const real = window.__fake[name];
          let first = true;
          window.__fake[name] = async (args) => {
            if (first) {
              first = false;
              await new Promise((ok) => setTimeout(ok, 1300));
            }
            return real(args);
          };
        }, slow);
        await arrive('1234567');
        // 기계가 바빠도 기다리는 사이에 눌리게, 화면 안에서 이어 눌러요.
        await page.evaluate(async (ask) => {
          const until = async (id) => { while (document.getElementById(id).hidden) await new Promise((ok) => setTimeout(ok, 5)); };
          document.querySelector('#btn-intake').click();
          if (ask === 'confirm-sheet') {
            await until('inv-intake1');
            document.querySelector('#btn-intake-drop').click();
          }
          await until(ask);
        }, asked);
        await page.waitForTimeout(1800);
        check(await page.locator(`#${asked}`).isVisible() && await sheet.isHidden(), `${late}: 떠 있던 창 위에 붙여넣기 창이 겹쳤어요`);
        await press(cancel);
        await sheet.waitFor({ state: 'visible' });
        check(await page.locator(at).isVisible() && (await page.locator('#paste-title').textContent()) === '1대를 읽었어요', `${late}: 창을 닫은 다음: ${await page.locator('#paste-title').textContent()}`);
        await press('#btn-paste-cancel');
        await clean(step);
      }

      // 로그인 전에 받은 글은 30분까지만 들고 있고, 지웠으면 지웠다고 말해요.
      await open('login');
      await visible('inv-login');
      await arrive('1234567');
      await note.waitFor({ state: 'visible' });
      await page.evaluate(() => {
        const now = Date.now;
        Date.now = () => now() + 31 * 60_000;
      });
      await page.waitForFunction(() => document.querySelector('#login-shared').textContent === '받은 글은 30분이 지나서 지웠어요. 다시 [공유]해 주세요');
      await page.evaluate(() => {
        const out = window.__fake.inv_status();
        window.__fake.inv_status = () => ({ ...out, signed_in: true, me: window.__fake.inv_me() });
        window.__fake.inv_login = () => ({ state: 'ok' });
      });
      await page.locator('#login-name').fill('이시험');
      await page.locator('#login-pin').fill('0420');
      await button('로그인').click();
      await visible('inv-home');
      await page.waitForTimeout(1200);
      check(await sheet.isHidden() && (await note.textContent()) === '', '지운 글로 창이 떴거나 알림이 남았어요');
      await clean(step);

      // 로그인 화면은 글을 받은 그때 한 번만 열어요: [그냥 찍기(0단계 시험)]로 나가면 그대로 쓰고, 새 글이 오면 한 번 더 알려요. 앞의 글은 안 덮어요.
      const WAITS = '받은 글이 있어요. 로그인하면 붙여넣기 창이 열려요';
      const signIn = async () => {
        await page.evaluate(() => {
          const out = window.__fake.inv_status();
          window.__fake.inv_status = () => ({ ...out, signed_in: true, me: window.__fake.inv_me() });
          window.__fake.inv_login = () => ({ state: 'ok' });
        });
        await page.locator('#login-name').fill('김시험');
        await page.locator('#login-pin').fill('0420');
        await button('로그인').click();
      };
      const stage0 = async (why) => {
        await button('그냥 찍기(0단계 시험)').click();
        await page.waitForTimeout(1200);
        check(await page.locator('#home').isVisible(), why);
      };
      await open('login');
      await visible('inv-login');
      await arrive('1234567');
      await note.waitFor({ state: 'visible' });
      await stage0('0단계로 나갔는데 로그인 화면이 또 열렸어요');
      await arrive('7654321');
      await visible('inv-login');
      await stage0('새 글을 알린 다음 0단계로 나갔는데 로그인 화면이 또 열렸어요');
      await page.locator('#btn-inv-back').click();
      await visible('inv-login');
      check((await note.textContent()) === WAITS && await note.isVisible(), `0단계에서 돌아온 로그인 화면의 알림: ${await note.textContent()}`);
      await signIn();
      await sheet.waitFor({ state: 'visible' });
      check((await page.locator('#paste-title').textContent()) === '2대를 읽었어요', `기다린 글 둘: ${await page.locator('#paste-title').textContent()}`);
      // 창이 떠 있을 때 로그인이 끝나면 글을 버리지 않아요: 로그인 화면이 말하고, 다시 로그인하면 열려요.
      await page.evaluate(() => {
        const on = window.__fake.inv_status();
        window.__fake.inv_status = () => ({ ...on, signed_in: false });
        window.__emit('inv://changed', window.__fake.inv_status());
      });
      await visible('inv-login');
      await note.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
      check(await sheet.isHidden() && (await note.textContent()) === WAITS, `창이 떠 있을 때 로그인이 끝난 뒤: 창 ${await sheet.isVisible()} · 알림 ${await note.textContent()}`);
      await signIn();
      await sheet.waitFor({ state: 'visible' });
      check((await page.locator('#paste-title').textContent()) === '2대를 읽었어요', `다시 로그인한 뒤의 창: ${await page.locator('#paste-title').textContent()}`);
      await press('#btn-paste-cancel');
      await clean(step);

      // 30분이 지나 지운 글로는 로그인 화면을 안 열어요. 돌아오면 지웠다고 말해요.
      await open('login');
      await visible('inv-login');
      await arrive('1234567');
      await note.waitFor({ state: 'visible' });
      await button('그냥 찍기(0단계 시험)').click();
      await page.evaluate(() => {
        const now = Date.now;
        Date.now = () => now() + 31 * 60_000;
      });
      await page.waitForTimeout(1500);
      check(await page.locator('#home').isVisible(), '지운 글 때문에 로그인 화면이 또 열렸어요');
      await page.locator('#btn-inv-back').click();
      await visible('inv-login');
      check((await note.textContent()) === '받은 글은 30분이 지나서 지웠어요. 다시 [공유]해 주세요', `지운 뒤 돌아온 로그인 화면: ${await note.textContent()}`);
      await clean(step);
    }

    step = '7. 찍다가 꺼짐';
    await open('crash');
    await visible('inv-intake2');
    n = await names();
    check(n.indexOf('inv_draft_attach') !== -1 && n.indexOf('inv_draft_attach') < n.indexOf('plugin:boxscan|ack_result'), `부름 차례가 달라요: ${n}`);
    check((await page.locator('#intake-phones article.card').count()) === 2, '2/3에 폰 둘이 없어요');
    check(await page.locator('#result').isHidden(), '0단계 결과 화면이 떴어요');
    await clean(step);

    step = '7a. 찍다가 꺼짐: 붙이기 실패';
    // 3차 점검 A2-scan-1: 이어 받는 붙이기가 실패하면(폰 저장 공간이 꽉 참) 첫 화면으로 말없이 가지 않고 입고 화면에서 알려요.
    // 받았다고 알리지 않고 scanning도 끄지 않아서, 다음에 앱을 켤 때 다시 붙여 봐요.
    await open('crash-attach-err');
    await visible('inv-intake1');
    const attachMsg = page.locator('#intake1-msg');
    await attachMsg.getByText('폰에 저장하지 못했어요', { exact: false }).waitFor({ timeout: 3000 }).catch(() => {});
    check((await attachMsg.textContent()) === '폰에 저장하지 못했어요 · 앱을 완전히 껐다가(최근 앱 목록에서 밀어서 끄기) 다시 켜면 찍던 목록을 불러와요' && await attachMsg.isVisible(),
      `붙이기 오류 알림: ${await attachMsg.textContent()}`);
    check((await count('inv_draft_attach')) === 1, '이어 받기에서 붙이기를 부르지 않았어요');
    check((await count('plugin:boxscan|ack_result')) === 0, '붙이지 못했는데 받았다고 알렸어요');
    check((await calls()).filter((c) => c.name === 'inv_draft_save' && c.args.draft && c.args.draft.scanning === false).length === 0,
      '붙이지 못했는데 scanning을 끄고 저장했어요');
    check(await page.locator('#result').isHidden(), '0단계 결과 화면이 떴어요');
    await clean(step);

    step = '7a2. 찍다가 꺼짐: 앞에서 찍은 폰이 있으면 2/3에 그 알림이 바로 보이고 늦은 답이 지우지 않아요(LEFT-6)';
    {
      const note2 = '폰에 저장하지 못했어요 · 앱을 완전히 껐다가(최근 앱 목록에서 밀어서 끄기) 다시 켜면 찍던 목록을 불러와요';
      const said2 = () => page.locator('#intake2-msg').evaluate((e) => (e.hidden ? '' : e.textContent));
      const checking = async () => (await page.locator('#check-line').textContent()) === '서버에 검사하는 중이에요…';
      const open2 = async (more = '') => {
        await page.goto(`${base}/index.html?case=crash-attach-err2${more}`);
        await visible('inv-intake2');
        await page.locator('#intake-phones article.card').first().waitFor();
        await page.waitForTimeout(300);
      };
      const letCheck = async () => {
        await page.evaluate(() => window.__letCheck());
        await page.waitForTimeout(300);
      };
      const vp2 = page.viewportSize();
      await page.setViewportSize({ width: 360, height: 640 });
      // 서버 검사의 답이 오기 전에 보여요. 초안 저장도 안 되는 폰이지만 그 글이 알림의 뒷말을 지우지 않아요.
      await open2();
      check((await said2()) === note2 && await checking(), `서버 검사 전 2/3의 알림: '${await said2()}'`);
      // 찍은 수가 넣은 대수보다 모자라면 '대수가 다른 사유' 칸이 알림 줄을 아래로 밀어요. 그래도 아래 띠 위로 보여요.
      const noteAboveBar = async (why) => {
        const [top, end, bar] = await page.evaluate(() => {
          const r = document.getElementById('intake2-msg').getBoundingClientRect();
          return [r.top, r.bottom, document.querySelector('#inv-intake2 .bar').getBoundingClientRect().top].map(Math.round);
        });
        check(await page.locator('#count-reason-box').isVisible(), `${why}: '대수가 다른 사유' 칸이 안 보여서 시험이 되지 않아요`);
        check(top >= 0 && end <= bar, `${why}에서 알림이 아래 띠에 가려요: ${top}~${end} (아래 띠 ${bar})`);
      };
      await noteAboveBar('360×640');
      await letCheck();
      check((await said2()) === note2 && !(await checking()), `서버 검사 뒤 2/3의 알림: '${await said2()}'`);
      check((await count('plugin:boxscan|ack_result')) === 0 && (await calls()).every((c) => c.name !== 'inv_draft_save' || c.args.draft.scanning === true),
        '붙이지 못했는데 받았다고 알렸거나 scanning을 끄고 저장했어요');
      await noteAboveBar('서버 검사 뒤 360×640');
      await page.setViewportSize({ width: 360, height: 592 });
      await open2();
      await noteAboveBar('360×592');
      // 검사의 답이 오면 위의 검사 줄이 길어져서(빈 줄 → 네 줄 넘게) 알림이 아래로 밀려요. 열 때 알림 아래로 세 줄이 딱 남아 넉넉해 보이는
      // 세로를 재서 봐요: 열 때 가운데로 옮겨 두지 않으면(show2(true)) 답이 온 뒤에 띠에 가려요.
      await page.setViewportSize({ width: 320, height: 800 });
      await open2('&short-note=1');
      const snug = await page.evaluate(() => {
        window.scrollTo(0, 0);
        document.getElementById('check-line').textContent = ''; // 열 때의 검사 줄은 아직 비어 있어요
        const note = document.getElementById('intake2-msg').getBoundingClientRect();
        return Math.ceil(note.bottom + 3 * note.height + window.innerHeight - document.querySelector('#inv-intake2 .bar').getBoundingClientRect().top) + 1;
      });
      await page.setViewportSize({ width: 320, height: snug });
      await open2('&short-note=1');
      await page.evaluate(() => window.__letCheck({ new: 500, blocked: 500, blocked_other_model: 500, rejected_before: 500, out_before: 500, invalid: 500, new_model: 500 }));
      await page.locator('#check-line').getByText('새 모델 500대').waitFor();
      await noteAboveBar(`검사 줄이 길어진 320×${snug}`);
      await page.setViewportSize(vp2);
      // 그 사이에 나온 새 글을 늦은 알림이 덮지 않아요.
      await open2();
      await button('통신사 바꾸기').click();
      await letCheck();
      check((await said2()) === '바꿀 폰을 먼저 골라 주세요', `새 글을 늦은 알림이 덮었어요: '${await said2()}'`);
      // 저장 공간을 비우고 다시 찍으면 앞 알림은 지워지고, 늦게 온 답이 다시 쓰지 않아요.
      await open2();
      await page.evaluate(() => {
        window.__roomAgain();
        window.__fakeState.nextScan = [{ number: '0000021' }];
      });
      await button('더 찍기').click();
      await page.waitForFunction(() => document.querySelectorAll('#intake-phones article.card').length === 2, null, { timeout: 3000 }).catch(() => {});
      check((await page.locator('#intake-phones article.card').count()) === 2 && (await said2()) === '', `다시 찍은 뒤의 글: '${await said2()}'`);
      await letCheck();
      check((await said2()) === '', `다시 찍은 뒤 늦게 나온 글: '${await said2()}'`);
      // 고르는 목록(inv_lists)이 늦거나 못 와도 알림은 그대로예요.
      await open2('&hold-lists=1');
      check((await said2()) === note2, `목록이 오기 전 2/3의 알림: '${await said2()}'`);
      await page.evaluate(() => window.__letLists(true));
      await page.waitForTimeout(300);
      check((await said2()) === `${note2} · 목록을 받지 못했어요: 서버에 닿지 않아요`, `목록을 못 받은 뒤 2/3의 글: '${await said2()}'`);
      await open2('&hold-lists=1');
      await page.evaluate(() => window.__letLists(false));
      await page.waitForTimeout(300);
      check((await said2()) === note2 && (await page.locator('#in-carrier2 option').count()) > 2, `목록이 온 뒤 2/3의 알림: '${await said2()}'`);
      await letCheck();
      await clean(step);
    }

    step = '7b. 작은 화면(360×640)의 입고 1/3 · 2/3: 안 된 까닭과 다시 연 알림이 아래 띠 위로 보여요(HANDAPP-2)';
    {
      // reason1_above_bar: 1/3의 글은 칸 맨 아래 줄이라, 작은 폰에서는 아래 띠에 가려 [찍기]가 고장 난 것처럼 보였어요.
      const vpSmall1 = page.viewportSize();
      await page.setViewportSize({ width: 360, height: 640 });
      const above = async (text, why, n = 1) => {
        await page.locator(`#intake${n}-msg`).getByText(text, { exact: false }).waitFor({ timeout: 3000 }).catch(() => {});
        const r = await page.evaluate((k) => {
          const m = document.getElementById(`intake${k}-msg`);
          const b = m.getBoundingClientRect();
          return { text: m.textContent, top: Math.round(b.top), bottom: Math.round(b.bottom), bar: Math.round(document.querySelector(`#inv-intake${k} .bar`).getBoundingClientRect().top) };
        }, n);
        check(r.text.includes(text) && r.bottom > r.top && r.top >= 0 && r.bottom <= r.bar, `${why}: '${r.text}' ${r.top}~${r.bottom} (아래 띠 ${r.bar})`);
      };
      const toTop = () => page.evaluate(() => window.scrollTo(0, 0));
      await open('intake');
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      await toTop();
      await page.locator('#btn-scan').click();
      await above('거래처를 골라 주세요', '빈 칸으로 [찍기]');
      check((await count('plugin:boxscan|scan_live')) === 0, '빈 칸인데 카메라가 열렸어요');
      // [매장이 달라요]를 열면 칸이 더 길어져요.
      await page.locator('#btn-place-other').click();
      await page.locator('#in-supplier').selectOption('4');
      await page.locator('#in-declared').fill('2');
      await toTop();
      await page.locator('#btn-scan').click();
      await above('위치를 골라 주세요', '위치를 안 고르고 [찍기]');
      await page.locator('#in-place').selectOption('3');
      await page.locator('#in-place-reason').fill('행사장');
      // 카메라를 막아 둔 폰: 플러그인이 까닭을 던져요.
      await page.evaluate(() => {
        window.__scanLive1 = window.__fake['plugin:boxscan|scan_live'];
        window.__fake['plugin:boxscan|scan_live'] = () => Promise.reject('카메라를 허용해 주세요. 설정 → 앱 → 굳폰 재고(시험) → 권한');
      });
      await toTop();
      await page.locator('#btn-scan').click();
      await above('카메라를 허용해 주세요', '카메라를 막아 둔 폰의 [찍기]');
      // 폰 저장 공간이 꽉 찬 폰: 초안 저장을 못 해요.
      const saveFails = () => page.evaluate(() => {
        window.__fake['plugin:boxscan|scan_live'] = window.__scanLive1;
        window.__save1 = window.__fake.inv_draft_save;
        window.__fake.inv_draft_save = () => Promise.reject({ code: 'storage', message: '폰에 저장하지 못했어요', retry_after_s: null });
      });
      const saveWorks = () => page.evaluate(() => { window.__fake.inv_draft_save = window.__save1; });
      await saveFails();
      await toTop();
      await page.locator('#btn-scan').click();
      await above('폰에 저장하지 못했어요', '저장을 못 하는 폰의 [찍기]');
      await saveWorks();
      await page.locator('#btn-scan').click();
      await visible('inv-intake2');
      // [2/3으로]도 같아요.
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      await page.locator('#in-declared').fill('');
      await toTop();
      await button('2/3으로').click();
      await above('몇 대 왔는지 넣어 주세요', '대수를 지우고 [2/3으로]');
      await page.locator('#in-declared').fill('2');
      await page.locator('#in-note').focus(); // 대수의 저장(change)은 먼저 끝내 둬요
      await saveFails();
      await toTop();
      await button('2/3으로').click();
      await above('폰에 저장하지 못했어요', '저장을 못 하는 폰의 [2/3으로]');
      await saveWorks();
      // reason2_above_bar: 2/3은 찍은 수가 넣은 대수와 다르면 '대수가 다른 사유' 칸이 글을 아래 띠 뒤로 밀어요.
      await page.locator('#in-declared').fill('5');
      await button('2/3으로').click();
      await visible('inv-intake2');
      check(await page.locator('#count-reason-box').isVisible(), "'대수가 다른 사유' 칸이 안 보여서 시험이 되지 않아요");
      const press2 = async (name, text) => {
        await toTop();
        await button(name).click();
        await above(text, `2/3의 [${name}]`, 2);
      };
      await press2('통신사 바꾸기', '바꿀 폰을 먼저 골라 주세요');
      await press2('불량', '불량인 폰을 먼저 골라 주세요');
      // 검사의 답을 기다리는 사이에 누르면: 그때는 띠 바로 위에 보이던 글도, 답이 와서 검사 줄이 길어지면 띠 뒤로 밀려요.
      await page.evaluate(() => {
        const real = window.__fake.inv_check;
        window.__fake.inv_check = () => new Promise((ok) => {
          window.__checked = () => {
            window.__fake.inv_check = real;
            ok({ units: real().units, counts: { new: 12, blocked: 11, blocked_other_model: 11, rejected_before: 11, out_before: 11, invalid: 11, new_model: 11 } });
          };
        });
      });
      await button('← 1/3으로').click();
      await visible('inv-intake1');
      await button('2/3으로').click();
      await visible('inv-intake2');
      await page.locator('#check-line').getByText('서버에 검사하는 중이에요').waitFor();
      const tight = await page.evaluate(() => {
        const m = document.getElementById('intake2-msg');
        m.textContent = '가';
        m.hidden = false;
        const end = window.scrollY + m.getBoundingClientRect().bottom;
        m.hidden = true;
        return Math.ceil(end + document.querySelector('#inv-intake2 .bar').getBoundingClientRect().height) + 2; // 글이 띠 바로 위에 딱 들어가는 세로예요
      });
      await page.setViewportSize({ width: 360, height: tight });
      await press2('불량', '불량인 폰을 먼저 골라 주세요');
      await page.evaluate(() => window.__checked());
      await page.locator('#check-line').getByText('새로 들어옴 12대').waitFor();
      await above('불량인 폰을 먼저 골라 주세요', '검사의 답을 기다리는 사이에 누른 [불량]', 2);
      await page.setViewportSize({ width: 360, height: 640 });
      // 저장을 못 하는 폰: 카드에는 '불량'이 붙거나 폰이 빠져서 된 것처럼 보여요. 안 됐다는 글이 보여야 해요.
      const unsaved2 = async (name, press = () => button(name).click()) => {
        await page.evaluate(() => { document.getElementById('intake2-msg').hidden = true; }); // 앞에서 나온 같은 글이 남아 있으면 이번 답을 기다리지 못해요
        await toTop();
        await press();
        await above('폰에 저장하지 못했어요', `저장을 못 하는 폰의 2/3 [${name}]`, 2);
      };
      await page.locator('#intake-phones .pick-box').first().check();
      await saveFails();
      for (const name of ['통신사 바꾸기', '불량', '막힌 번호 빼기']) await unsaved2(name);
      await page.waitForFunction(() => document.querySelectorAll('#intake-phones article.card').length === 1);
      await saveWorks();
      await press2('막힌 번호 빼기', '막힌 번호가 없어요');
      // 목록 아래쪽 카드의 [이 폰 빼기]를 누를 때는 글이 화면 위로 지나가 있어요.
      await page.evaluate(() => { window.__fakeState.nextScan = ['0000031', '0000032', '0000033'].map((number) => ({ number })); });
      await button('더 찍기').click();
      await page.waitForFunction(() => document.querySelectorAll('#intake-phones article.card').length === 4);
      await saveFails();
      await unsaved2('이 폰 빼기', async () => {
        await page.locator('#intake-phones button.take-out').last().click();
        await page.locator('#btn-confirm-ok').click();
        await page.waitForFunction(() => document.querySelectorAll('#intake-phones article.card').length === 3);
      });
      await saveWorks();
      await page.evaluate(() => {
        window.__fake['plugin:boxscan|scan_live'] = () => Promise.reject('카메라를 허용해 주세요. 설정 → 앱 → 굳폰 재고(시험) → 권한');
      });
      await press2('더 찍기', '카메라를 허용해 주세요');
      await saveFails();
      for (const name of ['더 찍기', '등록 단계로', '← 1/3으로']) await unsaved2(name);
      await saveWorks();
      // 2/3을 열 때도 보이는 이름을 저장해요: 안 되면 열자마자 알려요.
      await button('등록 단계로').click();
      await visible('inv-intake3');
      await saveFails();
      await button('← 2/3으로').click();
      await above('폰에 저장하지 못했어요', '저장을 못 하는 폰의 3/3 [← 2/3으로]', 2);
      await saveWorks();
      // 찍다가 꺼진 목록을 다시 열 때의 알림
      await open('crash-lost');
      await visible('inv-intake1');
      await above('앞에서 찍던 목록을 불러오지 못했어요. 다시 찍어 주세요', '찍던 목록을 잃은 알림');
      await open('crash-attach-err');
      await visible('inv-intake1');
      await above('앱을 완전히 껐다가(최근 앱 목록에서 밀어서 끄기) 다시 켜면 찍던 목록을 불러와요', '찍던 목록을 못 붙인 알림');
      await clean(step);
      await page.setViewportSize(vpSmall1);
    }

    step = '8. 공용 폰';
    await open('shared');
    await visible('inv-home');
    await button('입고').click();
    const sheet = page.locator('#person-sheet');
    await sheet.waitFor({ state: 'visible' });
    check((await sheet.textContent()).includes('이 입고를 [등록]할 사람의 이름과 비밀번호를 넣어 주세요'), '시트 글이 달라요');
    // 화면 U4: 최근 이름 단추 — 누르면 이름 칸만 채우고 비밀번호 칸으로 가요(비밀번호는 비어 있어요).
    const recent = sheet.locator('#person-recent button');
    check(JSON.stringify(await recent.allTextContents()) === JSON.stringify(['김시험', `${BAD}이시험`]), `최근 이름 단추: ${JSON.stringify(await recent.allTextContents())}`);
    await recent.first().click();
    check((await page.locator('#person-name').inputValue()) === '김시험', '최근 이름 단추가 이름 칸을 채우지 않았어요');
    check((await page.locator('#person-pin').inputValue()) === '', '최근 이름 단추가 비밀번호 칸을 채웠어요');
    check(await page.evaluate(() => document.activeElement && document.activeElement.id === 'person-pin'), '최근 이름 단추 뒤에 비밀번호 칸으로 가지 않았어요');
    await page.locator('#person-name').press('Enter');
    check(await page.evaluate(() => document.activeElement.id) === 'person-pin' && await sheet.isVisible(), '시트의 이름 칸 엔터로 비밀번호 칸에 가지 않았어요');
    await sheet.getByLabel('비밀번호', { exact: true }).fill('0420');
    await sheet.getByRole('button', { name: '확인', exact: true }).click();
    await visible('inv-intake1');
    const batchId = await page.evaluate(() => window.__fakeState.draft.batch_id);
    let logins = (await calls()).filter((c) => c.name === 'inv_login');
    check(logins.length === 1 && logins[0].args.batchId === batchId, `inv_login의 batchId가 초안과 달라요: ${JSON.stringify(logins)}`);
    await page.locator('#in-supplier').selectOption('5');
    await page.getByLabel('몇 대 왔나요', { exact: true }).fill('2');
    await button('찍기').click();
    await visible('inv-intake2');
    await button('등록 단계로').click();
    await button('등록').click();
    await sheet.waitFor({ state: 'visible' });
    await sheet.getByLabel('이름', { exact: true }).fill('김시험');
    await sheet.getByLabel('비밀번호', { exact: true }).fill('0420');
    await sheet.getByRole('button', { name: '확인', exact: true }).click();
    await page.getByText('등록했어요 · 확인 대기 2대').waitFor();
    logins = (await calls()).filter((c) => c.name === 'inv_login');
    check(logins.length === 2 && logins[1].args.batchId === batchId, `다시 연 시트의 batchId가 달라요: ${JSON.stringify(logins)}`);
    await clean(step);

    step = '8b. 공용 폰: 느린 로그인 가운데 [취소] · [입고]를 두 번 누름(HANDAPP-8)';
    {
      // late_login_leaves_next_sheet: 닫은 시트의 늦은 답이 새로 연 시트를 닫거나 적던 비밀번호를 지우지 않고, 한 번 누르면 로그인도 한 번이에요.
      await open('shared');
      await visible('inv-home');
      const nameSheet = page.locator('#person-sheet');
      const typePerson = async () => {
        await nameSheet.waitFor({ state: 'visible' });
        await page.locator('#person-name').fill('김시험');
        await page.locator('#person-pin').fill('0420');
      };
      const slow = (name, ms) => page.evaluate(([n, t]) => {
        const real = window.__fake[n];
        window.__fake[n] = (a) => new Promise((ok) => setTimeout(ok, t)).then(() => real(a));
      }, [name, ms]);
      await slow('inv_login', 1500);
      await button('입고').click();
      await typePerson();
      await page.locator('#btn-person-ok').click();
      await page.locator('#btn-person-cancel').click();
      await nameSheet.waitFor({ state: 'hidden' });
      await button('입고').click();
      await typePerson();
      await page.waitForTimeout(1800);
      check(await nameSheet.isVisible() && (await page.locator('#person-pin').inputValue()) === '0420' && await page.locator('#btn-person-ok').isEnabled(),
        '취소한 로그인의 늦은 답이 새로 연 시트를 닫거나 비밀번호를 지우거나 [확인]을 잠갔어요');
      let tries = await count('inv_login');
      await page.locator('#btn-person-ok').click();
      await visible('inv-intake1');
      check((await count('inv_login')) === tries + 1, `[확인]을 한 번 눌렀는데 로그인이 ${(await count('inv_login')) - tries}번 나갔어요`);
      // sheet_opened_twice_one_login: 느릴 때 [입고]를 두 번 누르면 시트가 두 번 열려요. [확인] 한 번에 로그인도 한 번이에요
      // (두 번 나가면 틀린 비밀번호가 두 번으로 세어져 10분 잠금이 빨리 와요).
      await open('shared');
      await visible('inv-home');
      await slow('inv_draft_new', 400);
      await slow('inv_login', 300);
      await button('입고').click();
      await button('입고').click();
      await nameSheet.waitFor({ state: 'visible' });
      await page.waitForFunction(() => window.__calls.filter((c) => c.name === 'inv_draft_new').length === 2);
      await page.waitForTimeout(600);
      await typePerson();
      tries = await count('inv_login');
      await page.locator('#btn-person-ok').click();
      await visible('inv-intake1');
      await page.waitForTimeout(300);
      check((await count('inv_login')) === tries + 1, `[입고]를 두 번 누른 뒤 [확인]을 한 번 눌렀는데 로그인이 ${(await count('inv_login')) - tries}번 나갔어요`);
      check(await nameSheet.isHidden() && await page.locator('#inv-intake1').isVisible(), '[입고]를 두 번 누른 뒤 입고 1/3이 열리지 않았어요');
      await clean(step);
    }

    step = '8c. 공용 폰: 자판이 떠도 비밀번호 칸과 [확인]이 보이고, 자판의 엔터로도 확인돼요(ANDREAL-2)';
    {
      // person_sheet_above_keyboard: 안드로이드 7~9의 웹뷰는 자판이 떠도 화면을 줄이지 않아요. 360×640의 아래 280px를 자판으로 봐요.
      const KEYBOARD = 640 - 280;
      const vpSheet = page.viewportSize();
      await page.setViewportSize({ width: 360, height: 640 });
      const topSheet = page.locator('#person-sheet');
      const bottoms = () => page.evaluate(() => ['#person-name', '#person-pin', '#btn-person-ok', '#btn-person-cancel'].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().bottom)));
      const above = async (why) => check((await bottoms()).every((y) => y <= KEYBOARD), `${why}: 자판(위 끝 ${KEYBOARD})에 가려요 ${JSON.stringify(await bottoms())}`);
      await open('shared');
      await visible('inv-home');
      await page.evaluate(() => {
        const real = window.__fake.inv_status;
        window.__fake.inv_status = () => ({ ...real(), recent_names: window.__recent });
        window.__recent = ['김시험', '이시험', '박시험'];
        window.__emit('inv://changed', window.__fake.inv_status());
      });
      await button('입고').click();
      await topSheet.waitFor({ state: 'visible' });
      check((await topSheet.locator('#person-recent button').count()) === 3, '최근 이름 단추가 셋이 아니에요');
      await page.locator('#person-pin').focus();
      await above('이름 시트');
      // 폰이 기억하는 이름은 다섯까지라 단추가 두 줄이 되기도 해요.
      await page.locator('#btn-person-cancel').click();
      await page.evaluate(() => {
        window.__recent = ['김시험', '이시험', '박시험', '최시험', '정시험'];
        window.__emit('inv://changed', window.__fake.inv_status());
      });
      await button('입고').click();
      await topSheet.waitFor({ state: 'visible' });
      check((await topSheet.locator('#person-recent button').count()) === 5, '최근 이름 단추가 다섯이 아니에요');
      await page.locator('#person-pin').focus();
      await above('최근 이름이 다섯인 이름 시트');
      // 글 첫 줄은 폰 맨 위의 시계 줄(24px)에 가리지 않아요.
      const textTop = await topSheet.locator('.sheet-text').evaluate((e) => e.getBoundingClientRect().top);
      check(textTop >= 24, `이름 시트의 글이 폰 맨 위의 시계 줄에 가려요: ${textTop}`);
      // 빠진 것이 있다는 글이 보여도 그대로 자판 위예요.
      await page.keyboard.press('Enter');
      check(await page.locator('#person-msg').isVisible() && (await count('inv_login')) === 0, '이름이 비었는데 자판의 엔터가 아무 말도 없거나 로그인을 보냈어요');
      await above('까닭이 보이는 이름 시트');
      // enter_confirms_once: 엔터를 길게 눌러도(거듭 와도) 답을 기다리는 동안에는 한 번만 보내요.
      await page.evaluate(() => {
        const real = window.__fake.inv_login;
        window.__fake.inv_login = (a) => new Promise((ok) => { setTimeout(ok, 500); }).then(() => real(a));
      });
      await page.locator('#person-name').fill('김시험');
      await page.locator('#person-pin').fill('0420');
      for (let i = 0; i < 3; i += 1) await page.keyboard.press('Enter');
      await visible('inv-intake1');
      check(await topSheet.isHidden() && (await count('inv_login')) === 1, `자판의 엔터에 로그인이 ${await count('inv_login')}번 나갔어요`);
      // 닫힌 뒤 다시 열어도 한 번이에요(앞에서 달아 둔 엔터가 남지 않아요).
      await button('처음').click();
      await visible('inv-home');
      for (const back of [true, false]) {
        await button('입고').click();
        await topSheet.waitFor({ state: 'visible' });
        if (back) await page.locator('#btn-person-cancel').click();
      }
      await page.locator('#person-name').fill('김시험');
      await page.locator('#person-pin').fill('0420');
      await page.keyboard.press('Enter');
      await visible('inv-intake1');
      check((await count('inv_login')) === 2, `다시 연 시트의 엔터에 로그인이 ${(await count('inv_login')) - 1}번 나갔어요`);
      // 다른 시트(두 번 확인)는 전처럼 아래에서 떠요.
      await page.locator('#in-supplier').selectOption('4');
      await button('이 입고 버리기').click();
      await page.locator('#confirm-sheet').waitFor({ state: 'visible' });
      const low = await page.locator('#confirm-sheet .sheet-box').evaluate((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; });
      check(low[1] === 640 && low[0] > 320, `두 번 확인 시트의 자리: ${JSON.stringify(low)}`);
      await page.locator('#btn-confirm-cancel').click();
      await page.setViewportSize(vpSheet);
      await clean(step);
    }

    step = '9. 번호 찾기';
    await open('lookup');
    await visible('inv-home');
    await button('번호 찾기').click();
    await visible('inv-lookup');
    await button('찍기').click();
    await page.locator('#lookup-results .unit').first().waitFor();
    n = await names();
    const i1 = n.indexOf('plugin:boxscan|scan_live');
    const i2 = n.indexOf('plugin:boxscan|ack_result');
    const i3 = n.indexOf('inv_lookup');
    check(i1 !== -1 && i1 < i2 && i2 < i3, `부름 차례가 달라요: ${n}`);
    const asked = (await calls()).find((c) => c.name === 'inv_lookup').args.inputs;
    check(JSON.stringify(asked) === JSON.stringify(['0000007', 'TESTSN0007']), `찾은 번호가 달라요: ${asked}`);
    await page.getByText(`${BAD}창동`).first().waitFor();
    // 나간 번호 카드: 상태 줄에 나감 종류·날짜·확인 전, 기록 줄은 PC와 같은 글
    const outCard = page.locator('#lookup-results .unit').filter({ hasText: '0000007' });
    const outTitle = await outCard.locator('.title').textContent();
    check(outTitle === '0000007 · 나감 · 판매 · 12-16 · 확인 전', `나간 번호 상태 줄: ${outTitle}`);
    const outEvents = await outCard.locator('.events li').allTextContents();
    check(outEvents.length === 2 && outEvents[0].endsWith('다산 김시험 · 창동 · 판매(개통)') && outEvents[1].endsWith('· 등록'), `나간 번호 기록 줄: ${JSON.stringify(outEvents)}`);
    const pendTitle = await page.locator('#lookup-results .unit').filter({ hasText: 'TESTSN0007' }).locator('.title').textContent();
    check(pendTitle === 'TESTSN0007 · 확인대기', `확인 대기 번호 상태 줄: ${pendTitle}`);
    // [이 번호 처리] → 찍어서 처리 화면에 그 번호만
    await outCard.getByRole('button', { name: '이 번호 처리', exact: true }).click();
    await visible('inv-act');
    const lkSets = (await calls()).filter((c) => c.name === 'inv_act_set');
    const lkSet = lkSets[lkSets.length - 1];
    check(lkSet && JSON.stringify(lkSet.args.draft.units) === JSON.stringify([{ brand: 'samsung', number: '0000007' }]), `이 번호 처리 번호: ${JSON.stringify(lkSet)}`);
    const lkLook = (await calls()).filter((c) => c.name === 'inv_look').pop();
    check(lkLook && JSON.stringify(lkLook.args.units) === JSON.stringify([{ brand: 'samsung', number: '0000007' }]), `이 번호 처리 알아보기: ${JSON.stringify(lkLook && lkLook.args)}`);
    await page.locator('#act-rows').getByText('0000007', { exact: false }).first().waitFor();
    await clean(step);

    step = '9b. 최근 입고 · 보내기 대기';
    await button('처음').click();
    await button('최근 입고').click();
    await visible('inv-recent');
    await page.getByText(`반려 · ${BAD}사유`).waitFor();
    await button('처음').click();
    await page.getByRole('button', { name: /^보내기 대기/ }).click();
    await visible('inv-outbox');
    await page.getByText(`${BAD}막힌 번호가 있어요`).waitFor();
    await button('막힌 번호 빼기').waitFor();
    await page.getByText('로그인하면 보내요').waitFor();
    await clean(step);

    step = '9c. 보내는 중인 입고는 [고치기] 없음 · [버리기]는 서버에 갔을 수도 있다고 물어요';
    const cards = page.locator('#outbox-list article.row-card');
    const sendingCard = cards.filter({ hasText: '로그인하면 보내요' });
    const fixingCard = cards.filter({ hasText: '고칠 것이 있어요' });
    check((await sendingCard.getByRole('button', { name: '고치기', exact: true }).count()) === 0, '보내는 중인 입고에 [고치기]가 있어요');
    check((await fixingCard.getByRole('button', { name: '고치기', exact: true }).count()) === 1, '거절된 입고에 [고치기]가 없어요');
    const outConfirm = page.locator('#confirm-sheet');
    const confirmText = () => page.locator('#confirm-text').textContent();
    await sendingCard.getByRole('button', { name: '버리기', exact: true }).click();
    await outConfirm.waitFor({ state: 'visible' });
    for (const stepNo of ['1', '2']) {
      check((await page.locator('#confirm-text').getAttribute('data-step')) === stepNo, `[버리기] ${stepNo}번째 확인이 아니에요`);
      const t = await confirmText();
      check(t.includes('서버에 이미 갔을 수도 있어요') && t.includes('이 폰에서만 지워져요') && t.includes('PC에서 확인해 주세요'), `보내는 중 [버리기] ${stepNo}번째 글: ${t}`);
      await outConfirm.getByRole('button', { name: stepNo === '1' ? '확인' : '취소', exact: true }).click();
      if (stepNo === '1') await page.locator('#confirm-text[data-step="2"]').waitFor();
    }
    await outConfirm.waitFor({ state: 'hidden' });
    check((await count('inv_fix')) === 0, '취소했는데 버렸어요');
    await fixingCard.getByRole('button', { name: '버리기', exact: true }).click();
    await outConfirm.waitFor({ state: 'visible' });
    check(!(await confirmText()).includes('서버에 이미 갔을 수도 있어요'), '거절된 입고의 [버리기]에 서버에 갔을 수도 있다는 글이 있어요');
    await outConfirm.getByRole('button', { name: '취소', exact: true }).click();
    await outConfirm.waitFor({ state: 'hidden' });
    await clean(step);

    step = '9d. "로그인하면 보내요" 줄의 [로그인]';
    await sendingCard.getByRole('button', { name: '로그인', exact: true }).click();
    await visible('inv-login');
    // 로그인 화면은 뒤로 가기 기록을 두지 않아요: 폰 뒤로 가기로 앱을 나갈 수 있고, 기록을 걷는 사이 첫 화면으로 끌려가지 않아요(전체 점검 U4-6).
    await page.waitForFunction(() => !history.state, null, { timeout: 3000 }).catch(() => {});
    check(await page.evaluate(() => !history.state), `로그인 화면에 뒤로 가기 기록이 남았어요: ${JSON.stringify(await page.evaluate(() => history.state))}`);
    await page.waitForTimeout(300);
    check(await page.locator('#inv-login').isVisible(), '[로그인]을 눌렀는데 로그인 화면이 다른 화면으로 바뀌었어요');
    await clean(step);

    step = '9e. 앱이 너무 옛 판이면 첫 화면과 보내기 대기가 업데이트하라고 알려요(TESTS-6)';
    // too_old_notice: Rust status()의 update_needed가 참이면 첫 화면 알림과 보내기 대기 줄의 까닭이 보여요. 거짓이면 숨겨요.
    await open('home');
    await visible('inv-home');
    check(await page.locator('#home-update').isHidden(), '업데이트가 필요 없는데 첫 화면에 업데이트 알림이 보여요');
    await open('too-old');
    await visible('inv-home');
    // 글은 받는 곳 · 까는 법까지 말해요(APPSALES-8, static.test.mjs가 글 전체를 고정해요).
    check(await page.locator('#home-update').isVisible() && (await page.locator('#home-update').textContent()) === '앱을 업데이트해 주세요. 구글 드라이브에서 새 굳폰재고 파일을 받아, 지우지 말고 그 위에 깔아 주세요',
      `옛 판인데 첫 화면 알림: '${await page.locator('#home-update').textContent()}' 숨김 ${await page.locator('#home-update').isHidden()}`);
    await page.getByRole('button', { name: /^보내기 대기/ }).click();
    await visible('inv-outbox');
    const oldCard = page.locator('#outbox-list article.row-card');
    await oldCard.first().waitFor();
    const oldWhy = await oldCard.locator('.notice').allTextContents();
    check((await oldCard.count()) === 1 && JSON.stringify(oldWhy) === JSON.stringify(['앱을 업데이트하면 보내요']),
      `옛 판인데 보내기 대기 줄에 까닭이 없어요: ${await oldCard.allTextContents()}`);
    await clean(step);

    step = '9f. 보내기 대기의 일이 늦게 끝나도 보고 있는 화면은 그대로(APPSTOCK-6)';
    {
      const openRow = async () => {
        await open('home');
        await visible('inv-home');
        await page.evaluate(() => {
          const wait = (ms, v) => new Promise((ok) => setTimeout(() => ok(v), ms));
          const rows = window.__fake.inv_outbox();
          rows.push({ ...rows[1], batch_id: 'b-3', hold: 'batch_login', supplier: '시험거래처', maybe_on_pc: false });
          window.__fake.inv_outbox = () => rows;
          window.__fake.inv_fix = () => wait(1000, null);
          window.__fake.inv_pump = () => wait(1000, { sent: 0, received: 0, needs_fix: 0, left: 0 });
        });
        await page.locator('#btn-outbox').click();
        await visible('inv-outbox');
        return page.locator('#outbox-list article.row-card');
      };
      const toConsult = async () => {
        await page.locator('#inv-outbox').getByRole('button', { name: '처음', exact: true }).click();
        await visible('inv-home');
        await button('상담').click();
        await visible('inv-consult');
        await page.waitForTimeout(1500);
      };
      // 화면을 떠났어요: 일이 끝나도 보고 있는 [상담]이 그대로예요. 상태(첫 화면 숫자)만 새로 받아요.
      const rowsA = await openRow();
      await rowsA.getByRole('button', { name: '막힌 번호 빼기', exact: true }).click();
      await toConsult();
      check((await count('inv_fix')) === 1, '[막힌 번호 빼기]를 부르지 않았어요');
      check(await page.locator('#inv-consult').isVisible() && await page.locator('#inv-outbox').isHidden(), '늦게 끝난 [막힌 번호 빼기]가 [상담]에서 보내기 대기로 끌고 갔어요');
      await clean(step);
      // [고치기]도 떠난 뒤면 2/3을 열지 않아요(그 입고는 첫 화면의 하던 일에 있어요).
      const rowsB = await openRow();
      await page.evaluate(() => {
        window.__fakeState.draft = { ...window.__fake.inv_draft_new(), supplier_id: 4, declared_count: 1, phones: [{ phone: { brand: '갤럭시', number: '0000001', source: '자동', raw: null, format: null, photo: null, code: null, gtin: null }, carrier: 'SKT', defect: false, retyped: null, shown: null }] };
      });
      await rowsB.getByRole('button', { name: '고치기', exact: true }).click();
      await toConsult();
      check(await page.locator('#inv-consult').isVisible() && await page.locator('#inv-intake2').isHidden(), '늦게 끝난 [고치기]가 [상담]에서 입고 2/3으로 끌고 갔어요');
      await button('처음').click();
      await visible('inv-home');
      await page.locator('#home-doing').getByText('입고 초안 1대').waitFor();
      await clean(step);
      // [이름·비밀번호 넣기]로 보내는 동안 떠나도 같아요.
      const rowsC = await openRow();
      await rowsC.getByRole('button', { name: '이름·비밀번호 넣기', exact: true }).click();
      await page.locator('#person-sheet').waitFor({ state: 'visible' });
      await page.locator('#person-name').fill('김시험');
      await page.locator('#person-pin').fill('1234');
      await page.locator('#btn-person-ok').click();
      await page.locator('#person-sheet').waitFor({ state: 'hidden' });
      await toConsult();
      check(await page.locator('#inv-consult').isVisible() && await page.locator('#inv-outbox').isHidden(), '늦게 끝난 보내기가 [상담]에서 보내기 대기로 끌고 갔어요');
      await clean(step);
      // 보내기 대기를 보고 있으면 지금처럼 다시 그리고, [고치기]는 2/3을 열어요.
      const rowsD = await openRow();
      const drawn = await count('inv_outbox');
      await rowsD.getByRole('button', { name: '막힌 번호 빼기', exact: true }).click();
      await page.waitForTimeout(1300);
      check((await count('inv_outbox')) === drawn + 1 && await page.locator('#inv-outbox').isVisible(), '보내기 대기를 보고 있는데 다시 그리지 않았어요');
      await page.evaluate(() => {
        window.__fakeState.draft = { ...window.__fake.inv_draft_new(), supplier_id: 4, declared_count: 1, phones: [{ phone: { brand: '갤럭시', number: '0000001', source: '자동', raw: null, format: null, photo: null, code: null, gtin: null }, carrier: 'SKT', defect: false, retyped: null, shown: null }] };
      });
      await rowsD.getByRole('button', { name: '고치기', exact: true }).click();
      await visible('inv-intake2');
      await clean(step);
    }

    step = '9g. 앱이 너무 옛 판이면 [등록]과 [찍어서 처리]의 글도 업데이트하라고 말해요(APPSTOCK-9)';
    {
      // 서버가 그 [등록]·그 일에서 옛 판이라고 알려 줬어요(app_too_old): 줄은 보내는 중으로 남고 update_needed가 그때 참이 돼요.
      const refusedAt = (name, ms = 0) => page.evaluate(([k, wait]) => {
        const f = window.__fake;
        const was = f[k];
        const st = f.inv_status;
        let old = false;
        window.__fakeState.actSending = true;
        f.inv_status = async () => ({ ...(await st()), update_needed: old });
        f[k] = async (a) => {
          const r = await was(a);
          await new Promise((ok) => setTimeout(ok, wait));
          old = true;
          return k === 'inv_register' ? { ...r, state: 'sending', received_at: null, answer: null } : r;
        };
      }, [name, ms]);
      const toStep3 = async () => {
        await open('intake');
        await visible('inv-home');
        await button('입고').click();
        await visible('inv-intake1');
        await page.locator('#in-supplier').selectOption('4');
        await page.locator('#in-declared').fill('2');
        await button('찍기').click();
        await visible('inv-intake2');
        await page.waitForFunction(() => document.querySelector('#check-line').textContent.startsWith('새로 들어옴'));
        await button('등록 단계로').click();
        await visible('inv-intake3');
      };
      const says = (t, where) => check(t.includes('업데이트하면 보내요') && !t.includes('연결되면'), `옛 판인데 ${where}의 글: ${t}`);
      await toStep3();
      await refusedAt('inv_register');
      await button('등록').click();
      await page.locator('#register-done').waitFor({ state: 'visible' });
      await page.waitForTimeout(300);
      says(await page.locator('#register-done-line').textContent(), '3/3');
      await clean(step);
      // 답이 오기 전에 첫 화면으로 갔으면 그 한 줄도 같아요.
      await toStep3();
      await refusedAt('inv_register', 700);
      await button('등록').click();
      await page.locator('#inv-intake3').getByRole('button', { name: '처음', exact: true }).click();
      await visible('inv-home');
      await page.locator('#home-msg').getByText('앞의 입고: 보내기 대기에 넣었어요').waitFor();
      await page.waitForTimeout(300);
      says(await page.locator('#home-msg').textContent(), '첫 화면');
      await clean(step);
      // [찍어서 처리]: 판매 줄, 보내기 줄(카톡 말은 그대로), 막힌 번호를 빼고 다시 보낸 줄.
      const oldRow = page.locator('#act-rows article.act-row[data-group="stock_here"]');
      const oldOk = page.locator('#confirm-sheet').getByRole('button', { name: '확인', exact: true });
      for (const what of ['판매(개통)', '다른 매장으로 보내기']) {
        await open('act');
        await visible('inv-home');
        await button('찍어서 처리').click();
        await oldRow.waitFor();
        await refusedAt('inv_act');
        await oldRow.getByRole('button', { name: what, exact: true }).click();
        if (what !== '판매(개통)') {
          await oldRow.locator('.inv-extra select').selectOption('1');
          await oldRow.locator('.inv-extra').getByRole('button', { name: '보내기', exact: true }).click();
        }
        await oldOk.click();
        await oldRow.getByText('보내기 대기에 넣었어요').waitFor();
        await page.waitForTimeout(300);
        const t = await oldRow.locator('.act-msg').textContent();
        says(t, `[${what}] 줄`);
        check(t.includes('카톡은 받는 매장에 직접 알려 주세요') === (what !== '판매(개통)'), `[${what}] 줄의 카톡 말: ${t}`);
        await clean(step);
      }
      await open('act');
      await visible('inv-home');
      await button('찍어서 처리').click();
      await oldRow.waitFor();
      await page.evaluate(() => {
        const f = window.__fake;
        const act = f.inv_act;
        f.inv_act = async (a) => {
          const r = await act(a);
          const fix = { code: 'action_blocked', message: '안 되는 번호가 있어요', units: [{ ...a.req.units[0], message: '이미 나간 폰' }] };
          return { ...r, row: { ...r.row, state: 'needs_fix', actions: ['drop_blocked', 'discard'], fix } };
        };
      });
      await oldRow.getByRole('button', { name: '판매(개통)', exact: true }).click();
      await oldOk.click();
      await oldRow.getByRole('button', { name: '안 되는 번호 빼고 다시 보내기', exact: true }).waitFor();
      await refusedAt('inv_fix');
      await oldRow.getByRole('button', { name: '안 되는 번호 빼고 다시 보내기', exact: true }).click();
      await oldRow.getByText('보내기 대기에 넣었어요').waitFor();
      await page.waitForTimeout(300);
      says(await oldRow.locator('.act-msg').textContent(), '막힌 번호를 빼고 다시 보낸 줄');
      await clean(step);
    }

    step = '10. 로그아웃';
    await open('settings');
    await visible('inv-home');
    await button('설정').click();
    await visible('inv-settings');
    await button('로그아웃').click();
    await page.getByText('아직 안 보낸 입고 2건이 있어요').waitFor();
    const confirm = page.locator('#confirm-sheet');
    // 화면 U4: 단추 글이 버릴 수를 말하고 빨강이에요.
    const force = button('안 보낸 입고·판매·이동 2건을 버려요');
    check((await force.getAttribute('class') || '').includes('danger'), '강제 로그아웃 단추가 빨강이 아니에요');
    await force.click();
    // 판매·이동도 같이 사라져요(2D 최종 검토 I5): 확인 글이 입고만 말하지 않아요.
    await confirm.getByText('보내지 않은 입고·판매·이동을 모두 버리고 로그아웃해요').waitFor({ timeout: 3000 });
    await confirm.getByRole('button', { name: '확인', exact: true }).click();
    await confirm.locator('[data-step="2"]').waitFor();
    await confirm.getByRole('button', { name: '취소', exact: true }).click();
    await confirm.waitFor({ state: 'hidden' });
    const twice = async () => (await calls()).filter((c) => c.name === 'inv_logout' && c.args.confirms === 2).length;
    check((await twice()) === 0, '한 번만 확인했는데 로그아웃했어요');
    // 같은 자리의 [확인]을 빠르게 두 번 눌러도(두 번 톡) 둘째 물음을 넘기지 않아요(전체 다시 점검 A3).
    await force.click();
    await confirm.locator('[data-step="1"]').waitFor();
    await confirm.getByRole('button', { name: '확인', exact: true }).dblclick(TWICE);
    await confirm.locator('[data-step="2"]').waitFor();
    await page.waitForTimeout(100);
    check(await confirm.isVisible(), '[확인] 두 번 톡에 둘째 물음이 넘어갔어요');
    check((await twice()) === 0, '[확인] 두 번 톡으로 로그아웃했어요');
    await confirm.getByRole('button', { name: '취소', exact: true }).click();
    await confirm.waitFor({ state: 'hidden' });
    await force.click();
    await confirm.getByRole('button', { name: '확인', exact: true }).click();
    await confirm.locator('[data-step="2"]').waitFor();
    await confirm.getByRole('button', { name: '확인', exact: true }).click();
    await visible('inv-login');
    check((await twice()) === 1, 'confirms:2 로그아웃이 한 번이 아니에요');
    await clean(step);

    step = '10a. 답을 기다리는 단추는 흐려 보이고, 늦은 로그아웃은 글을 보이며 한 번만 보내요(HANDAPP-14 · LEFT-1)';
    {
      /** 눈에 보이는 진하기: 단추와 그것을 감싼 것들의 opacity를 모두 곱해요. */
      const inkOf = (loc) => loc.evaluate((el) => {
        let k = 1;
        for (let e = el; e; e = e.parentElement) k *= Number(getComputedStyle(e).opacity);
        return Math.round(k * 100) / 100;
      });
      /** 가짜 답을 1.5초 늦춰요. */
      const slow = (name) => page.evaluate((n) => {
        const real = window.__fake[n];
        window.__fake[n] = (a) => new Promise((ok) => { setTimeout(ok, 1500); }).then(() => real(a));
      }, name);
      /** 손가락처럼 그 자리를 세 번 눌러요(막힌 단추도 눌러 봐요). */
      const tap3 = async (loc) => {
        const b = await loc.boundingBox();
        for (let i = 0; i < 3; i += 1) await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
      };
      // disabled_button_looks_disabled: 답을 기다리는 처리 단추가 파란 그대로라 멈춘 줄 알고 또 눌렀어요.
      await open('act-offline');
      await visible('inv-home');
      await button('찍어서 처리').click();
      await visible('inv-act');
      const sellBtn = page.locator('#act-rows button.act-do').first();
      await sellBtn.waitFor();
      check((await inkOf(sellBtn)) === 1, `누를 수 있는 처리 단추가 흐려요: ${await inkOf(sellBtn)}`);
      await slow('inv_act');
      await sellBtn.click();
      await page.locator('#confirm-sheet').getByRole('button', { name: '확인', exact: true }).click();
      await page.locator('#act-rows').getByText('보내는 중이에요…').waitFor();
      check(await sellBtn.isDisabled(), '보내는 중인데 처리 단추가 안 막혔어요');
      check((await inkOf(sellBtn)) === 0.5, `보내는 중인 처리 단추가 누를 수 있는 단추처럼 보여요: ${await inkOf(sellBtn)}`);
      await page.getByText('보내기 대기에 넣었어요(연결되면 보내요)').waitFor();

      // logout_waits_with_text: 사진 한 장이 올라가는 동안에는 답이 늦어요(보통 1초, 길면 2분).
      await open('settings');
      await visible('inv-home');
      await button('설정').click();
      await visible('inv-settings');
      const out = page.locator('#btn-logout');
      const outMsg = page.locator('#logout-msg');
      const outForce = page.locator('#btn-logout-force');
      const WAIT = '로그아웃하는 중이에요…';
      const waits = async (why) => check(await outMsg.isVisible() && (await outMsg.textContent()) === WAIT && ((await outMsg.getAttribute('class')) || '').includes('msg-wait')
        && await out.isDisabled() && (await inkOf(out)) === 0.5, `${why}: ${JSON.stringify([await outMsg.textContent(), await outMsg.getAttribute('class'), await out.isDisabled(), await inkOf(out)])}`);
      await slow('inv_logout');
      await tap3(out);
      await waits('답을 기다리는 [로그아웃]');
      check((await count('inv_logout')) === 1, `[로그아웃] 세 번에 ${await count('inv_logout')}번 보냈어요`);
      // 첫 화면에 갔다가 다시 열어도 기다리는 중인 것이 보여요.
      await page.goBack();
      await visible('inv-home');
      await button('설정').click();
      await visible('inv-settings');
      await waits('다시 연 설정');
      // 실패하면 글은 전과 같고, 단추가 풀려요.
      await page.getByText('아직 안 보낸 입고 2건이 있어요').waitFor();
      check((await outMsg.getAttribute('class')).includes('msg-error') && !(await out.isDisabled()) && (await inkOf(out)) === 1, '로그아웃이 안 된 뒤에도 [로그아웃]이 막혀 있어요');
      check(await outForce.isVisible() && !(await outForce.isDisabled()) && (await inkOf(outForce)) === 1, '안 된 뒤 [… 버려요]를 못 눌러요');
      // 두 번 확인하고 버리는 로그아웃도 기다리는 동안 두 단추를 다 막아요.
      const outs = await count('inv_logout');
      await outForce.click();
      await page.locator('#confirm-sheet').getByRole('button', { name: '확인', exact: true }).click();
      await page.locator('#confirm-sheet [data-step="2"]').waitFor();
      await page.locator('#confirm-sheet').getByRole('button', { name: '확인', exact: true }).click();
      await waits('버리는 로그아웃');
      check(await outForce.isDisabled(), '버리는 로그아웃을 기다리는데 [… 버려요]가 또 눌려요');
      await tap3(out);
      check((await count('inv_logout')) === outs + 1, '버리는 로그아웃을 기다리는데 [로그아웃]이 또 나갔어요');
      await visible('inv-login');
      check(!(await out.isDisabled()) && !(await outForce.isDisabled()) && (await outMsg.textContent()) === '', '로그아웃한 뒤 단추가 막혀 있거나 글이 남았어요');
      await clean(step);

      // send_waits_with_text: [다른 매장으로 보내기]는 위치 목록부터 받아요. 전에는 글도 없고 단추도 살아 있어서, 세 번 누르면 목록을 세 번 받았어요.
      await open('act');
      await visible('inv-home');
      await button('찍어서 처리').click();
      const stock = page.locator('#act-rows article.act-row[data-group="stock_here"]');
      const send = stock.getByRole('button', { name: '다른 매장으로 보내기', exact: true });
      const stockMsg = stock.locator('.act-msg');
      const LISTS_WAIT = '위치 목록을 받는 중이에요…';
      await send.waitFor();
      await slow('inv_lists');
      const lists = await count('inv_lists');
      await tap3(send);
      check((await count('inv_lists')) === lists + 1, `[다른 매장으로 보내기] 세 번에 목록을 ${(await count('inv_lists')) - lists}번 받았어요`);
      check((await stockMsg.textContent()) === LISTS_WAIT && ((await stockMsg.getAttribute('class')) || '').includes('msg-wait'), `목록을 기다리는 줄의 글: ${await stockMsg.textContent()}`);
      check(await stock.locator('button.act-do').evaluateAll((l) => l.every((b) => b.disabled)) && (await inkOf(send)) === 0.5, '목록을 기다리는데 그 줄의 단추가 눌려요');
      await stock.locator('select').waitFor();
      check(await stockMsg.isHidden() && await stock.locator('button.act-do').evaluateAll((l) => l.every((b) => !b.disabled)), `받을 곳 칸이 열린 뒤: ${await stockMsg.textContent()}`);
      // [매장이 달라요]도 목록부터 받아요.
      const elsewhere = page.locator('#btn-act-place');
      await tap3(elsewhere);
      check((await count('inv_lists')) === lists + 2 && await elsewhere.isDisabled() && (await inkOf(elsewhere)) === 0.5, `[매장이 달라요] 세 번에 목록을 ${(await count('inv_lists')) - lists - 1}번 받았어요`);
      await page.locator('#act-place-box select').waitFor();
      check(!(await elsewhere.isDisabled()), '위치 칸이 열린 뒤 [매장이 달라요]가 막혀 있어요');
      // 목록을 못 받으면 까닭이 보이고 다시 누를 수 있어요.
      await page.evaluate(() => {
        window.__fake.inv_lists = () => new Promise((ok, no) => { setTimeout(() => no({ code: 'offline', message: '서버에 닿지 않아요', retry_after_s: null }), 300); });
      });
      await stock.getByRole('button', { name: '취소', exact: true }).click();
      await send.click();
      check((await stockMsg.textContent()) === LISTS_WAIT, `다시 누른 줄의 글: ${await stockMsg.textContent()}`);
      await stock.getByText('위치 목록을 받지 못했어요: 서버에 닿지 않아요').waitFor();
      check(await stock.locator('button.act-do').evaluateAll((l) => l.every((b) => !b.disabled)) && await stock.locator('.inv-extra').isHidden(), '목록을 못 받은 뒤 그 줄의 단추가 막혀 있어요');
      await clean(step);

      // outbox_waits_with_text: [보내기 대기]의 단추도 같아요. 사진이 올라가는 동안에는 답이 늦어서(앞의 보내기가 끝나야 해요) 또 눌렀어요.
      await open('home');
      await visible('inv-home');
      await page.evaluate(() => {
        const rows = window.__fake.inv_outbox();
        rows[0].actions = ['choose_place', 'drop_blocked', 'discard'];
        window.__fake.inv_outbox = () => structuredClone(rows);
      });
      await page.locator('#btn-outbox').click();
      await visible('inv-outbox');
      const fixing = page.locator('#outbox-list article.row-card').filter({ hasText: '고칠 것이 있어요' });
      const dropBtn = fixing.getByRole('button', { name: '막힌 번호 빼기', exact: true });
      const placeBtn = fixing.getByRole('button', { name: '위치 고르기', exact: true });
      const live = () => fixing.locator('button').evaluateAll((l) => l.length > 0 && l.every((b) => !b.disabled));
      const waitsIn = async (text, why) => check(await fixing.locator('.msg-wait').allTextContents().then((t) => JSON.stringify(t) === JSON.stringify([text]))
        && await fixing.locator('button').evaluateAll((l) => l.length > 0 && l.every((b) => b.disabled)) && (await inkOf(dropBtn)) === 0.5, `${why}: ${await fixing.textContent()}`);
      await dropBtn.waitFor();
      await slow('inv_fix');
      await tap3(dropBtn);
      check((await count('inv_fix')) === 1, `[막힌 번호 빼기] 세 번에 ${await count('inv_fix')}번 보냈어요`);
      await waitsIn('하는 중이에요…', '답을 기다리는 [막힌 번호 빼기]');
      check(await page.locator('#outbox-list article.row-card').filter({ hasNotText: '고칠 것이 있어요' }).locator('button').evaluateAll((l) => l.length > 0 && l.every((b) => !b.disabled)), '다른 줄의 단추까지 막혔어요');
      // 그사이 다른 것이 보내져서 목록을 다시 그려도 그 줄은 막힌 채예요.
      let drawn = await count('inv_outbox');
      await page.evaluate(() => window.__emit('inv://changed', window.__fake.inv_status()));
      await page.waitForFunction((k) => window.__calls.filter((c) => c.name === 'inv_outbox').length > k, drawn);
      await waitsIn('하는 중이에요…', '답을 기다리는 사이에 다시 그린 줄');
      drawn = await count('inv_outbox');
      await page.waitForFunction((k) => window.__calls.filter((c) => c.name === 'inv_outbox').length > k, drawn);
      await fixing.locator('.msg-wait').waitFor({ state: 'detached' });
      check((await count('inv_fix')) === 1 && await live(), '답이 온 뒤 다시 그린 줄의 단추가 막혀 있어요');
      // 안 되면 까닭이 (다시 그린 줄에도) 보이고 다시 누를 수 있어요.
      await page.evaluate(() => {
        window.__fake.inv_fix = () => new Promise((ok, no) => { setTimeout(() => no({ code: 'storage', message: '폰에 저장하지 못했어요', retry_after_s: null }), 700); });
      });
      for (const again of [false, true]) {
        await dropBtn.click();
        await waitsIn('하는 중이에요…', '다시 누른 [막힌 번호 빼기]');
        if (again) await page.evaluate(() => window.__emit('inv://changed', window.__fake.inv_status()));
        await fixing.getByText('폰에 저장하지 못했어요').waitFor();
        check(await live(), '안 된 뒤 그 줄의 단추가 막혀 있어요');
      }
      // 빼고 나서 대수가 달라지면 사유를 물어요: 기다리는 사이에 다시 그렸어도 사유 칸이 보이는 줄에 열려요.
      await page.evaluate(() => {
        window.__fake.inv_fix = () => new Promise((ok, no) => { setTimeout(() => no({ code: 'count_reason', message: '대수가 달라졌어요', retry_after_s: null }), 700); });
      });
      await dropBtn.click();
      await page.evaluate(() => window.__emit('inv://changed', window.__fake.inv_status()));
      await fixing.getByText('대수가 달라졌어요').waitFor();
      check(await fixing.getByRole('button', { name: '사유 넣고 빼기', exact: true }).isVisible() && await live(), `대수가 달라진 줄: ${await fixing.textContent()}`);
      await page.evaluate(() => { window.__fake.inv_fix = () => null; });
      await fixing.locator('input').fill('두 대는 다음에 와요');
      await fixing.getByRole('button', { name: '사유 넣고 빼기', exact: true }).click();
      await fixing.locator('input').waitFor({ state: 'detached' });
      const reasons = await page.evaluate(() => window.__calls.filter((c) => c.name === 'inv_fix').pop().args.action);
      check(JSON.stringify(reasons) === JSON.stringify({ DropBlocked: { count_reason: '두 대는 다음에 와요' } }), `사유를 넣고 뺀 일: ${JSON.stringify(reasons)}`);
      // [위치 고르기]는 위치 목록부터 받아요.
      await slow('inv_lists');
      const places = await count('inv_lists');
      await tap3(placeBtn);
      check((await count('inv_lists')) === places + 1, `[위치 고르기] 세 번에 목록을 ${(await count('inv_lists')) - places}번 받았어요`);
      await waitsIn(LISTS_WAIT, '목록을 기다리는 [위치 고르기]');
      drawn = await count('inv_outbox');
      await page.evaluate(() => window.__emit('inv://changed', window.__fake.inv_status()));
      await page.waitForFunction((k) => window.__calls.filter((c) => c.name === 'inv_outbox').length > k, drawn);
      await waitsIn(LISTS_WAIT, '목록을 기다리는 사이에 다시 그린 줄');
      await fixing.locator('select').waitFor();
      check(await live() && await fixing.locator('.msg-wait').count() === 0 && !(await fixing.textContent()).includes(LISTS_WAIT), `위치 칸이 열린 뒤: ${await fixing.textContent()}`);
      await page.evaluate(() => { window.__fake.inv_lists = () => Promise.reject({ code: 'offline', message: '서버에 닿지 않아요', retry_after_s: null }); });
      await placeBtn.click();
      await fixing.getByText('위치 목록을 받지 못했어요: 서버에 닿지 않아요').waitFor();
      check(await live(), '목록을 못 받은 뒤 그 줄의 단추가 막혀 있어요');
      await clean(step);
    }

    step = '10b. 재고 쪽을 못 열면 까닭을 보이고 0단계는 돼요';
    await open('off');
    await visible('inv-login');
    await page.getByText('재고 앱을 열지 못했어요. 폰 저장 공간을 비우고 앱을 완전히 껐다가(최근 앱 목록에서 밀어서 끄기) 다시 켜 주세요.', { exact: false }).waitFor({ timeout: 5000 });
    check(await button('로그인').isDisabled(), '재고 쪽을 못 열었는데 [로그인]이 눌려요');
    await button('그냥 찍기(0단계 시험)').click();
    await visible('home');
    await clean(step);

    step = '20. 찍어서 처리';
    await open('act');
    await visible('inv-home');
    // 처음 찍은 것이 초안에 들어가는 사이에 [더 찍기]가 눌려도, 빈 초안이 그것을 덮거나 카메라를 또 열지 않아요(마지막 확인 LASTAPP-4)
    await page.evaluate(() => {
      const real = window.__fake.inv_act_attach;
      window.__fake.inv_act_attach = async (x) => {
        window.__fake.inv_act_attach = real;
        await new Promise((ok) => { window.__giveAct = ok; });
        return real(x);
      };
    });
    await button('찍어서 처리').click();
    await visible('inv-act');
    await page.waitForFunction(() => window.__giveAct);
    const early = await page.evaluate(() => {
      const more = document.querySelector('#btn-act-more');
      more.click();
      const { disabled } = more;
      window.__giveAct();
      return disabled;
    });
    check(early, '처음 찍은 것을 넣는 사이에 [더 찍기]가 눌려요');
    const actRows = page.locator('#act-rows article.act-row');
    await actRows.nth(10).waitFor();
    n = await names();
    const a1 = n.indexOf('inv_act_begin_scan');
    const a2 = n.indexOf('plugin:boxscan|scan_live');
    const a3 = n.indexOf('inv_act_attach');
    const a4 = n.indexOf('inv_look');
    check(a1 !== -1 && a1 < a2 && a2 < a3 && a3 < a4 && n.includes('plugin:boxscan|ack_result'), `찍기 부름 차례가 달라요: ${n}`);
    check(n.filter((x) => x === 'plugin:boxscan|scan_live').length === 1 && !(await page.locator('#btn-act-more').isDisabled()), `카메라를 또 열었거나 [더 찍기]가 잠긴 채예요: ${n}`);
    const actTitles = await page.locator('#act-rows article.act-row .act-title').allTextContents();
    const wantTitles = [
      '우리 매장 재고 1대', `우리 매장으로 오는 중 1대(${BAD}왕십리에서)`, '우리 매장에서 보낸 박스 1대(→다산)', '고객분출 1대', '확인 대기 1대',
      `다른 매장 재고·확인 대기 1대(${BAD}다산)`, '다른 곳으로 가는 박스 1대(→다산)', '다른 매장 고객분출 1대(다산)', '이미 나간 폰 1대', '반품으로 나간 폰 1대', '등록 안 됨 1대',
    ];
    check(JSON.stringify(actTitles) === JSON.stringify(wantTitles), `줄 제목이 달라요: ${JSON.stringify(actTitles)}`);
    check((await page.locator('#act-head').textContent()) === '창동에서 처리해요', `머리 글: ${await page.locator('#act-head').textContent()}`);
    await page.getByText(`${BAD}다산이나 개통실에 알려 주세요`).waitFor();
    const stockRow = page.locator('#act-rows article.act-row[data-group="stock_here"]');
    // 3대까지는 번호가 펼쳐져 있어요(펫네임의 나쁜 글은 글자 그대로). 제목 옆 [번호 ▴]로 접고 펴요
    await stockRow.getByText(`0000001 · ${BAD}갤럭시 A17 그레이 128GB · SKT`).waitFor();
    const actToggle = stockRow.locator('button.act-toggle');
    check((await actToggle.getAttribute('aria-expanded')) === 'true', '1대 줄의 번호가 접혀 있어요');
    await actToggle.click();
    check(await stockRow.locator('.act-units').isHidden(), '[번호]를 눌러도 안 접혀요');
    check((await actToggle.textContent()) === '번호 ▾', `접은 [번호] 글: ${await actToggle.textContent()}`);
    await actToggle.click();
    check(await stockRow.locator('.act-units').isVisible(), '[번호]를 다시 눌러도 안 펴져요');
    // [다른 매장으로 보내기]: 받을 곳 목록에 일하는 곳(창동)이 없어요
    await stockRow.getByRole('button', { name: '다른 매장으로 보내기', exact: true }).click();
    const toPlaces = await stockRow.locator('select option').allTextContents();
    check(!toPlaces.includes('창동') && toPlaces.includes('본점'), `받을 곳 목록: ${toPlaces}`);
    await stockRow.getByRole('button', { name: '취소', exact: true }).click();
    await stockRow.getByRole('button', { name: '판매(개통)', exact: true }).click();
    const actConfirm = page.locator('#confirm-sheet');
    await actConfirm.waitFor({ state: 'visible' });
    // 확인 글 둘째 줄에 모델이 나와요: 번호 목록이 접힌 줄에서도 무엇을 파는지 보고 눌러요(APPSTOCK-6).
    check((await page.locator('#confirm-text').textContent()) === `판매(개통) 1대를 처리할까요?\n${BAD}갤럭시 A17 그레이 128GB 1`, `확인 글: ${await page.locator('#confirm-text').textContent()}`);
    await actConfirm.getByRole('button', { name: '확인', exact: true }).click();
    await stockRow.getByText('판매(개통) 1대 했어요').waitFor();
    // 잘못 누른 판매는 앱에서 못 되돌려요: 처리한 줄이 다음 할 일(관리자의 PC [나감 취소])을 알려 줘요(APPSTOCK-5).
    check((await stockRow.locator('.act-result').textContent()) === '잘못 눌렀으면 관리자에게 PC [번호 찾기]의 [나감 취소]를 부탁해 주세요',
      `판매한 줄의 다음 할 일 글: ${await stockRow.locator('.act-result').textContent()}`);
    let acts = (await calls()).filter((c) => c.name === 'inv_act');
    check(acts.length === 1 && acts[0].args.req.kind === 'sell' && acts[0].args.req.units[0].number === '0000001' && acts[0].args.req.units[0].name === 'SM-A175N 그레이',
      `판매 일이 달라요: ${JSON.stringify(acts)}`);
    const newIds = await page.evaluate(() => window.__fakeState.ids);
    check(acts[0].args.req.action_id === newIds[0], `일 번호가 inv_new_id 값이 아니에요: ${acts[0].args.req.action_id}`);
    // '오는 중' 줄: [받기]가 줄 너비 파란 단추, [판매(개통)]은 그 아래 작은 단추. 판매 확인 글에 모델과 '받기가 아니라 판매예요'
    const inRow = page.locator('#act-rows article.act-row[data-group="incoming_here"]');
    const inRecv = inRow.getByRole('button', { name: '받기', exact: true });
    const inSell = inRow.getByRole('button', { name: '판매(개통)', exact: true });
    const [rb, sb, bb] = [await inRecv.boundingBox(), await inSell.boundingBox(), await inRow.locator('.act-buttons').boundingBox()];
    check(await inRecv.evaluate((e) => e.classList.contains('primary')), '[받기]가 파란 단추가 아니에요');
    check(rb.width >= bb.width - 2 && sb.y >= rb.y + rb.height - 1 && sb.height < rb.height, `오는 중 줄 단추 모양: ${JSON.stringify([rb, sb, bb])}`);
    await inSell.click();
    await actConfirm.waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === `판매(개통) 1대를 처리할까요?\n${BAD}갤럭시 A17 그레이 128GB 1 · 받기가 아니라 판매예요`,
      `오는 중 판매 확인 글: ${await page.locator('#confirm-text').textContent()}`);
    await actConfirm.getByRole('button', { name: '취소', exact: true }).click();
    check((await calls()).filter((c) => c.name === 'inv_act').length === 1, '판매 확인을 취소했는데 일을 보냈어요');
    // ⚠ [우리 매장으로 옮기기]는 사유를 물어요
    const elseRow = page.locator('#act-rows article.act-row[data-group="elsewhere"]');
    await elseRow.getByRole('button', { name: '우리 매장으로 옮기기', exact: true }).click();
    // 사유 칸 위 자주 쓰는 사유 단추: 누르면 칸을 채우고, 고칠 수 있어요
    const reasonChips = await elseRow.locator('.chips button.chip').allTextContents();
    check(JSON.stringify(reasonChips) === JSON.stringify(['다른 매장 재고를 가져왔어요', '매장끼리 옮겼어요']), `사유 단추: ${reasonChips}`);
    await elseRow.getByRole('button', { name: '매장끼리 옮겼어요', exact: true }).click();
    check((await elseRow.getByLabel('사유', { exact: true }).inputValue()) === '매장끼리 옮겼어요', '사유 단추가 칸을 채우지 않아요');
    await elseRow.getByLabel('사유', { exact: true }).fill('손님이 이 매장에서 삼');
    await elseRow.getByRole('button', { name: '처리하기', exact: true }).click();
    await actConfirm.waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === `우리 매장으로 옮기기 1대를 처리할까요?\n${BAD}갤럭시 A17 그레이 128GB 1`, `옮기기 확인 글: ${await page.locator('#confirm-text').textContent()}`);
    await actConfirm.getByRole('button', { name: '확인', exact: true }).click();
    await elseRow.getByText('우리 매장으로 옮기기 1대 했어요').waitFor();
    check(!(await elseRow.locator('.act-result').textContent()).includes('[나감 취소]'), '판매가 아닌 줄에 [나감 취소] 글이 있어요');
    acts = (await calls()).filter((c) => c.name === 'inv_act');
    check(acts.length === 2 && acts[1].args.req.kind === 'take_over' && acts[1].args.req.reason === '손님이 이 매장에서 삼', `옮기기 일이 달라요: ${JSON.stringify(acts[1])}`);
    // 판 번호(0000001)는 초안에서 빠져요: 다른 번호를 빼고 다시 볼 때 그 번호를 다시 묻지 않아요('⚠ 철회 재입고'로 다시 뜨지 않게)
    const looksBefore = (await calls()).filter((c) => c.name === 'inv_look').length;
    await inRow.locator('.act-units').getByRole('button', { name: '빼기', exact: true }).click();
    await page.waitForFunction((k) => window.__calls.filter((c) => c.name === 'inv_look').length > k, looksBefore);
    const actSetAfter = (await calls()).filter((c) => c.name === 'inv_act_set').pop();
    const lookAfter = (await calls()).filter((c) => c.name === 'inv_look').pop();
    check(JSON.stringify(actSetAfter.args.draft.units.map((u) => u.number)) === '["TESTSN0001"]', `처리 뒤 초안: ${JSON.stringify(actSetAfter.args.draft)}`);
    check(JSON.stringify(lookAfter.args.units.map((u) => u.number)) === '["TESTSN0001"]', `처리 뒤 다시 본 번호: ${JSON.stringify(lookAfter.args.units)}`);
    check((await page.locator('#btn-act-more').textContent()) === '더 찍기', `남은 번호가 있는데 주 단추: ${await page.locator('#btn-act-more').textContent()}`);
    // 늦게 온 예전 알아보기 답이 그 뒤의 화면을 덮지 않아요(전체 다시 점검 A2): 첫 알아보기는 1.5초 늦게 11줄,
    // 그다음 알아보기는 바로 1줄로 답해요. 1줄이 그려진 뒤 늦은 11줄이 와도 1줄 그대로여야 해요.
    await page.evaluate(() => {
      const real = window.__fake.inv_look;
      let n = 0;
      window.__fake.inv_look = (a) => {
        n += 1;
        if (n === 1) return new Promise((ok) => setTimeout(() => ok(real(a)), 1500));
        const v = real(a);
        return { ...v, rows: v.rows.slice(0, 1) };
      };
    });
    const looksSlow = (await calls()).filter((c) => c.name === 'inv_look').length;
    const dropLine = (number) => page.locator('#act-rows .act-units li').filter({ hasText: number }).first()
      .getByRole('button', { name: '빼기', exact: true });
    await dropLine('0000002').click();
    await page.waitForFunction((k) => window.__calls.filter((c) => c.name === 'inv_look').length > k, looksSlow);
    await dropLine('0000003').click();
    await page.waitForFunction(() => document.querySelectorAll('#act-rows article.act-row').length === 1);
    await page.waitForTimeout(2000);
    check((await page.locator('#act-rows article.act-row').count()) === 1, '늦게 온 예전 알아보기 답이 새 화면을 덮었어요');
    check((await page.locator('#act-msg').textContent()) === '', `늦은 답 뒤 알림 글: ${await page.locator('#act-msg').textContent()}`);
    await clean(step);
    // 보내기 뒤 [카톡으로 보내기](설계 4-4): 받은 보내기만 단추가 나와요
    const sendTo = async (sending, one = false) => {
      await open('act');
      await visible('inv-home');
      if (sending) await page.evaluate(() => { window.__fakeState.actSending = true; });
      if (one) {
        await page.evaluate(() => {
          const all = window.__fake.inv_look();
          window.__fakeState.nextScan = [{ number: '0000001' }];
          window.__fake.inv_look = ({ units }) => ({ ...all, rows: all.rows.filter((r) => r.units.some((u) => units.some((x) => x.number === u.number))) });
        });
      }
      await button('찍어서 처리').click();
      await actRows.nth(one ? 0 : 10).waitFor();
      const row = page.locator('#act-rows article.act-row[data-group="stock_here"]');
      await row.getByRole('button', { name: '다른 매장으로 보내기', exact: true }).click();
      await row.locator('select').selectOption({ label: '본점' });
      await row.getByRole('button', { name: '보내기', exact: true }).click();
      await actConfirm.waitFor({ state: 'visible' });
      check((await page.locator('#confirm-text').textContent()) === `다른 매장으로 보내기 1대를 처리할까요?\n${BAD}갤럭시 A17 그레이 128GB 1 → 본점`,
        `보내기 확인 글: ${await page.locator('#confirm-text').textContent()}`);
      await actConfirm.getByRole('button', { name: '확인', exact: true }).click();
      return row;
    };
    let sendRow = await sendTo(false);
    await sendRow.getByText('다른 매장으로 보내기 1대 했어요').waitFor();
    await sendRow.getByRole('button', { name: '카톡으로 보내기', exact: true }).click();
    await sendRow.getByText('보낼 곳을 골라 주세요. 글은 복사도 해 뒀어요').waitFor();
    const sendAct = (await calls()).find((c) => c.name === 'inv_act');
    check(sendAct && sendAct.args.req.kind === 'send' && sendAct.args.req.to_place_id === 1, `보내기 일이 달라요: ${JSON.stringify(sendAct)}`);
    const moveKakao = (await calls()).filter((c) => c.name === 'inv_kakao_move');
    check(moveKakao.length === 1 && moveKakao[0].args.actionId === sendAct.args.req.action_id, `inv_kakao_move 부름: ${JSON.stringify(moveKakao)}`);
    const shares = (await calls()).filter((c) => c.name === 'plugin:boxscan|share');
    check(shares.length === 1 && String(shares[0].args.text).startsWith('[이동]') && shares[0].args.copy === true, `이동 카톡 글: ${JSON.stringify(shares)}`);
    // 붙여넣기 창이나 찍는 화면을 열었다가 그냥 돌아오면, 끝난 줄과 [카톡으로 보내기]가 그대로예요(APX4-3). 남은 폰이 있을 때도, 다 처리했을 때도요.
    const stillThere = async (when) => {
      check((await actRows.filter({ hasText: '다른 매장으로 보내기 1대 했어요' }).count()) === 1, `${when}: 끝난 줄이 없어졌어요`);
      check((await actRows.getByRole('button', { name: '카톡으로 보내기', exact: true }).count()) === 1, `${when}: [카톡으로 보내기]가 없어졌어요`);
      check(await page.locator('#btn-act-more').isEnabled(), `${when}: 찍기 단추가 막혀 있어요`);
    };
    const openAndBack = async (when) => {
      await page.evaluate(() => {
        window.__fakeState.clip = '안녕하세요';
        window.__fake['plugin:boxscan|scan_live'] = () => { throw { code: 'canceled', message: '찍기를 그만뒀어요' }; };
      });
      const sets = await count('inv_act_set');
      await page.locator('#btn-act-paste').click();
      await visible('paste-sheet');
      await page.locator('#btn-paste-cancel').click();
      await page.locator('#paste-sheet').waitFor({ state: 'hidden' });
      await page.waitForFunction(() => !document.querySelector('#btn-act-more').disabled);
      await stillThere(`${when} 붙이기 [취소]`);
      check((await count('inv_act_set')) === sets, `${when} 붙이기 [취소]인데 초안을 고쳐 적었어요`);
      await page.locator('#btn-act-more').click();
      await page.locator('#act-msg').getByText('찍기를 그만뒀어요').waitFor();
      await page.waitForFunction(() => !document.querySelector('#btn-act-more').disabled);
      await stillThere(`${when} 찍다가 뒤로`);
    };
    await openAndBack('남은 폰이 있을 때');
    await clean(step);
    sendRow = await sendTo(false, true);
    await sendRow.getByText('다른 매장으로 보내기 1대 했어요').waitFor();
    check((await page.locator('#btn-act-more').textContent()) === '다음 손님 찍기', '한 대를 다 처리했는데 [다음 손님 찍기]가 아니에요');
    await openAndBack('다 처리했을 때');
    await clean(step);
    // 보내는 중이면 단추 없이 직접 알리라는 글
    sendRow = await sendTo(true);
    await sendRow.getByText('보내기 대기에 넣었어요(연결되면 보내요). 카톡은 받는 매장에 직접 알려 주세요').waitFor();
    check((await sendRow.getByRole('button', { name: '카톡으로 보내기', exact: true }).count()) === 0, '보내는 중인데 [카톡으로 보내기]가 있어요');
    await clean(step);
    // 고객분출은 앱에 [되돌림]이 있어요: [나감 취소] 글은 판매한 줄에만 나와요(APPSTOCK-5).
    await open('act');
    await visible('inv-home');
    await button('찍어서 처리').click();
    await actRows.nth(10).waitFor();
    const outRow = page.locator('#act-rows article.act-row[data-group="stock_here"]');
    await outRow.getByRole('button', { name: '고객분출', exact: true }).click();
    await actConfirm.waitFor({ state: 'visible' });
    await actConfirm.getByRole('button', { name: '확인', exact: true }).click();
    await outRow.getByText('고객분출 1대 했어요').waitFor();
    check((await outRow.locator('.act-result').textContent()) === '', `고객분출한 줄의 결과 칸: ${await outRow.locator('.act-result').textContent()}`);
    await clean(step);

    step = '20b. 개통실의 [다른 매장으로 보내기]: 받을 곳에 그 줄의 지금 위치가 없어요';
    {
      // 개통실은 look에 '일하는 곳'이 없어요. 전에는 폰이 지금 있는 곳도 받을 곳에 나와서, 고르면 서버가 모두 거절했어요(SRVSTOCK-2).
      await open('act-office');
      await visible('inv-home');
      await button('찍어서 처리').click();
      await visible('inv-act');
      const officeRows = page.locator('#act-rows article.act-row[data-group="stock_here"]');
      await officeRows.nth(2).waitFor();
      const targets = [];
      for (const i of [0, 1, 2]) {
        const row = officeRows.nth(i);
        await row.getByRole('button', { name: '다른 매장으로 보내기', exact: true }).click();
        await row.locator('select').waitFor();
        targets.push((await row.locator('select option').allTextContents()).slice(1).join('·'));
        if (i !== 0) await row.getByRole('button', { name: '취소', exact: true }).click();
      }
      // 셋째 줄(줄에 위치가 없는 옛 답)은 전처럼 모두 보여요.
      check(JSON.stringify(targets) === JSON.stringify(['창동', '본점', '본점·창동']), `줄마다 받을 곳: ${JSON.stringify(targets)}`);
      // 고른 곳으로 그 줄의 번호만 보내요.
      await officeRows.nth(0).locator('select').selectOption({ label: '창동' });
      await officeRows.nth(0).getByRole('button', { name: '보내기', exact: true }).click();
      await page.locator('#confirm-sheet').getByRole('button', { name: '확인', exact: true }).click();
      await officeRows.nth(0).getByText('다른 매장으로 보내기 1대 했어요').waitFor();
      const officeSend = (await calls()).filter((c) => c.name === 'inv_act').pop().args.req;
      check(officeSend.kind === 'send' && officeSend.to_place_id === 3 && JSON.stringify(officeSend.units.map((u) => u.number)) === '["0000001"]', `보낸 일: ${JSON.stringify([officeSend.kind, officeSend.to_place_id, officeSend.units.length])}`);
      await clean(step);
    }

    /**
     * 가짜 명령의 답을 붙들 수 있게 해요: `hold(이름)` 뒤에 부른 것은 일은 바로 하고 답만 `letGo(이름)`까지 기다려요(느린 서버 · 열어 둔 카메라).
     */
    const gates = (list) => page.evaluate((names) => {
      const held = {};
      window.__hold = (name) => { held[name] = []; };
      window.__letGo = (name) => {
        const waiting = held[name] || [];
        delete held[name];
        waiting.forEach((go) => go());
      };
      /** 붙든 답 가운데 맨 앞 하나만 놓아줘요. */
      window.__letOne = (name) => held[name].shift()();
      for (const name of names) {
        const real = window.__fake[name];
        window.__fake[name] = (a) => {
          const v = real(a);
          return held[name] ? new Promise((ok) => held[name].push(() => ok(v))) : v;
        };
      }
    }, list);
    const hold = (name) => page.evaluate((x) => window.__hold(x), name);
    const letGo = (name) => page.evaluate((x) => window.__letGo(x), name);
    const letOne = (name) => page.evaluate((x) => window.__letOne(x), name);
    /** 5초 안에 보이나(안 보이면 그 까닭을 check로 알려요). */
    const seen = (loc) => loc.waitFor({ timeout: 5000 }).then(() => true, () => false);

    step = '20c. 보내는 중인 줄은 다시 그려도 남고, 파는 중인 폰은 단추 달린 줄로 다시 뜨지 않아요(HANDAPP-7 · X1)';
    {
      // [처리]마다 서버가 근무를 물어봐서 답이 몇 초 걸려요. 전에는 그사이 [빼기] · [매장이 달라요] · [더 찍기]로 줄을 다시 그리면 파는 중인
      // 폰이 단추가 살아 있는 줄로 다시 떴고(또 팔게 돼요), 그 답(했어요 · 거절 글)은 지워진 카드에 적혀 아무 데도 안 보였어요.
      const REFUSED = '출근부터 찍어 주세요';
      const allRows = page.locator('#act-rows article.act-row');
      const rowOf = (number) => allRows.filter({ hasText: number });
      const selling = rowOf('0000001');
      const ask = (number, label) => rowOf(number).getByRole('button', { name: label, exact: true }).click();
      const yes = () => page.locator('#confirm-sheet').getByRole('button', { name: '확인', exact: true }).click();
      const gone = (number) => rowOf(number).waitFor({ state: 'detached' });
      const more = () => page.locator('#btn-act-more').textContent();
      const nums = (units) => units.map((u) => u.number).join('·');
      const lastArgs = async (name) => (await calls()).filter((c) => c.name === name).pop().args;
      const lastLook = async () => nums((await lastArgs('inv_look')).units);
      const next = (list) => page.evaluate((l) => { window.__fakeState.nextScan = l.map((number) => ({ number })); }, list);
      /** 폰에 남은 찍기 초안(act.json)의 번호: 다음 [더 찍기]와 첫 화면 '하던 일'이 이걸 봐요. */
      const stored = async () => nums(await page.evaluate(() => window.__fakeState.act.units));
      const busyNow = async (why) => {
        check((await selling.count()) === 1 && await selling.getByText('보내는 중이에요…').isVisible(), `${why}: 파는 중인 줄이 없거나 새로 그려졌어요: ${await page.locator('#act-rows').textContent()}`);
        check(await selling.locator('button.act-do').evaluateAll((l) => l.length > 0 && l.every((b) => b.disabled)), `${why}: 파는 중인 폰의 단추가 다시 눌려요`);
      };
      // 다음에 찍을 번호를 정하고 열어요. look은 물어본 번호의 줄만 줘요. 일은 Rust act()처럼 먼저 폰에 남아요(초안에서 빠져요). `fix`면 서버가
      // 거절한 답이에요.
      const start = async (kase, numbers, fix = null) => {
        await open(kase);
        await visible('inv-home');
        await page.evaluate((message) => {
          const { inv_look: look, inv_act: act } = window.__fake;
          window.__fake.inv_look = (a) => {
            const v = look(a);
            return { ...v, rows: v.rows.filter((r) => r.units.some((u) => a.units.some((x) => x.number === u.number))) };
          };
          window.__fake.inv_act = (a) => {
            const out = act(a);
            if (message) out.row = { ...out.row, state: 'needs_fix', received_at: null, actions: ['resend', 'discard'], fix: { code: 'not_working', message, units: [], field: null, store: null } };
            return out;
          };
        }, fix);
        await gates(['inv_look', 'inv_lists', 'inv_act', 'inv_act_set', 'plugin:boxscan|scan_live']);
        await next(numbers);
      };
      const startAct = async (numbers, fix) => {
        await start('act', numbers, fix);
        await button('찍어서 처리').click();
        await visible('inv-act');
        await allRows.nth(numbers.length - 1).waitFor();
      };

      // 파는 사이에 다른 줄을 [빼기]: 파는 줄은 그대로 있고, 저장하는 초안과 다시 묻는 번호에 파는 폰이 없어요. 답은 그 줄에 나와요.
      await startAct(['0000001', '0000003', '0000005']);
      await hold('inv_act');
      await ask('0000001', '판매(개통)');
      await yes();
      await ask('0000003', '빼기');
      await gone('0000003');
      await busyNow('[빼기] 뒤');
      check((await rowOf('0000005').count()) === 1, '[빼기] 뒤 나머지 줄이 없어요');
      check(nums((await lastArgs('inv_act_set')).draft.units) === '0000005', `파는 폰을 초안에 다시 넣었어요: ${nums((await lastArgs('inv_act_set')).draft.units)}`);
      check((await lastLook()) === '0000005', `파는 폰을 다시 물었어요: ${await lastLook()}`);
      await letGo('inv_act');
      check(await seen(selling.getByText('판매(개통) 1대 했어요')), '판매의 답이 그 줄에 안 나왔어요');
      check((await more()) === '더 찍기', `남은 번호가 있는데 주 단추: ${await more()}`);
      await clean(step);

      // [빼기]가 초안을 저장하는 사이에 답이 와도 한 번은 보여요.
      await startAct(['0000001', '0000003', '0000005']);
      await hold('inv_act');
      await ask('0000001', '판매(개통)');
      await yes();
      await hold('inv_act_set');
      await ask('0000003', '빼기');
      await letGo('inv_act');
      await selling.getByText('판매(개통) 1대 했어요').waitFor();
      await letGo('inv_act_set');
      await gone('0000003');
      check(await selling.getByText('판매(개통) 1대 했어요').isVisible(), '[빼기]를 누른 뒤에 온 답이 바로 사라졌어요');

      // 남은 줄을 모두 빼서 초안이 비어도 파는 줄은 남아요. 답이 오기 전에는 [더 찍기], 온 뒤에는 [다음 손님 찍기]예요.
      await startAct(['0000001', '0000005']);
      await hold('inv_act');
      await ask('0000001', '판매(개통)');
      await yes();
      await ask('0000005', '빼기');
      await gone('0000005');
      await busyNow('초안이 빈 뒤');
      check(!(await page.locator('#act-rows').textContent()).includes('찍은 폰이 없어요'), "파는 중인데 '찍은 폰이 없어요'라고 해요");
      check((await more()) === '더 찍기', `파는 중인데 주 단추: ${await more()}`);
      await letGo('inv_act');
      check(await seen(selling.getByText('판매(개통) 1대 했어요')), '초안이 빈 뒤 판매의 답이 안 나왔어요');
      check((await more()) === '다음 손님 찍기', `다 처리한 뒤 주 단추: ${await more()}`);

      // [매장이 달라요]로 다시 봐도 같아요. 파는 줄만 남았을 때 [더 찍기]를 눌러도 고른 위치와 사유는 그대로예요.
      await startAct(['0000001', '0000005']);
      await hold('inv_act');
      await ask('0000001', '판매(개통)');
      await yes();
      await button('매장이 달라요').click();
      const placeBox = page.locator('#act-place-box');
      await placeBox.locator('select').selectOption({ label: '본점' });
      await placeBox.getByLabel('사유', { exact: true }).fill('오늘은 본점에서 일해요');
      await button('이 위치로 보기').click();
      await page.waitForFunction(() => window.__calls.some((c) => c.name === 'inv_look' && c.args.placeId === 1) && document.getElementById('act-msg').hidden);
      await busyNow('[매장이 달라요] 뒤');
      check((await lastLook()) === '0000005', `파는 폰을 다시 물었어요: ${await lastLook()}`);
      await ask('0000005', '빼기');
      await gone('0000005');
      await next(['0000004']);
      await button('더 찍기').click();
      await rowOf('0000004').waitFor();
      check((await lastArgs('inv_look')).placeId === 1, '파는 중에 [더 찍기]를 눌렀더니 고른 위치가 지워졌어요');
      await button('매장이 달라요').click();
      await hold('inv_act_set');
      await button('원래 매장으로').click();
      await letGo('inv_act');
      await selling.getByText('판매(개통) 1대 했어요').waitFor();
      await letGo('inv_act_set');
      await page.waitForFunction(() => window.__calls.filter((c) => c.name === 'inv_look').pop().args.placeId === null && document.getElementById('act-msg').hidden);
      check(await selling.getByText('판매(개통) 1대 했어요').isVisible(), '[원래 매장으로]를 누른 뒤에 온 답이 바로 사라졌어요');

      // 답을 기다리며 [더 찍기](앞에 놓인 그 박스가 또 찍혀도): 줄은 하나이고, 서버가 거절한 글과 다음 할 일이 새 줄 위에 보여요. 또 찍힌 폰은 폰에
      // 남은 초안에도 없어서, 답을 본 뒤의 [더 찍기]에 단추가 살아 있는 줄로 되살아나지 않아요.
      await startAct(['0000001'], REFUSED);
      await hold('inv_act');
      await ask('0000001', '판매(개통)');
      await yes();
      await next(['0000001', '0000004']);
      await button('더 찍기').click();
      await rowOf('0000004').waitFor();
      await busyNow('[더 찍기] 뒤');
      check((await lastLook()) === '0000004', `파는 폰을 다시 물었어요: ${await lastLook()}`);
      check((await stored()) === '0000004', `파는 폰이 폰에 남은 초안에 다시 들어갔어요: ${await stored()}`);
      await letGo('inv_act');
      check(await seen(selling.getByText(REFUSED)), '[더 찍기] 뒤 거절 글이 어디에도 없어요');
      check(await selling.getByText('이 일은 보내지 못한 채 [보내기 대기]에 남아 있어요. 거기서 고치거나 버려 주세요').isVisible(), '거절된 줄에 다음 할 일이 없어요');
      await next(['0000005']);
      await button('더 찍기').click();
      await rowOf('0000005').waitFor();
      check((await lastLook()) === '0000004·0000005' && (await selling.count()) === 0, `앞에서 보낸 폰이 다음 [더 찍기]에 되살아났어요: ${await lastLook()}`);
      // 그 박스만 또 찍혔으면 다 팔고 나가도 첫 화면에 '하던 일'이 없어요.
      await startAct(['0000001']);
      await hold('inv_act');
      await ask('0000001', '판매(개통)');
      await yes();
      await next(['0000001']);
      await button('더 찍기').click();
      await page.waitForFunction(() => window.__calls.filter((c) => c.name === 'plugin:boxscan|scan_live').length === 2 && !document.getElementById('btn-act-more').disabled);
      await busyNow('그 박스만 또 찍은 뒤');
      await letGo('inv_act');
      check(await seen(selling.getByText('판매(개통) 1대 했어요')), '그 박스만 또 찍은 뒤 판매의 답이 안 나왔어요');
      await page.locator('#inv-act').getByRole('button', { name: '처음', exact: true }).click();
      await visible('inv-home');
      await page.waitForTimeout(200);
      check((await stored()) === '' && await page.locator('#home-doing').isHidden(), `다 팔았는데 '하던 일'이 남았어요: ${await page.locator('#home-doing').textContent()}`);

      // 카메라를 열어 둔 사이에 답이 와도 돌아와서 한 번은 봐요(그 박스가 또 찍혀도 줄은 그 답 하나예요). 본 뒤에 다시 그리면 전처럼 사라져요.
      await startAct(['0000001'], REFUSED);
      await hold('plugin:boxscan|scan_live');
      await hold('inv_act');
      await ask('0000001', '판매(개통)');
      await yes();
      await next(['0000001', '0000004']);
      await button('더 찍기').click();
      await letGo('inv_act');
      await selling.getByText(REFUSED).waitFor();
      await letGo('plugin:boxscan|scan_live');
      await rowOf('0000004').waitFor();
      check((await selling.count()) === 1 && await selling.getByText(REFUSED).isVisible(), `카메라를 여는 사이에 온 거절 글이 안 보이거나 그 폰의 줄이 또 떴어요: ${await page.locator('#act-rows').textContent()}`);
      check((await stored()) === '0000004', `방금 답이 온 폰이 폰에 남은 초안에 다시 들어갔어요: ${await stored()}`);
      await ask('0000004', '빼기');
      await gone('0000004');
      check((await allRows.count()) === 0 && await page.getByText('찍은 폰이 없어요.').isVisible(), '이미 본 결과가 다시 그린 뒤에도 남아요');
      await clean(step);

      // 두 대를 팔다 한 대가 막혀서 [안 되는 번호 빼고 다시 보내기]를 누르고 답을 기다리는 사이에도 같아요: [더 찍기] 뒤에도(두 박스가 또 찍혀도) 다시
      // 보내는 폰은 그 줄 하나이고, 다시 보낸 답(또 거절)이나 못 보낸 까닭이 거기 나와요. 뺀 폰은 보내는 중이 아니라서 새 줄로 떠요. `late`는 [더
      // 찍기]를 먼저 누르고 알아보는 사이에(막힌 줄이 아직 있어요) 다시 보낸 경우예요.
      for (const [failed, late] of [[false, false], [true, false], [false, true]]) {
        const why = failed ? '지금은 그 단추를 쓸 수 없어요' : REFUSED;
        await start('act', ['0000001', '0000006']);
        await page.evaluate(([message, fail]) => {
          const { inv_look: look, inv_act: act } = window.__fake;
          const fix = (code, text, units) => ({ code, message: text, units, field: null, store: null });
          window.__fake.inv_look = (a) => {
            const v = look(a);
            if (a.units.length !== 2 || v.rows.length !== 2 || v.rows[0].units[0].number !== '0000001') return v;
            const units = v.rows.flatMap((r) => r.units);
            return { ...v, rows: [{ ...v.rows[0], title: '우리 매장 재고 2대', count: 2, units, buttons: v.rows[0].buttons.map((b) => ({ ...b, units })) }] };
          };
          window.__fake.inv_act = (a) => {
            const out = act(a);
            const row = { ...out.row, state: 'needs_fix', received_at: null };
            window.__fake.inv_outbox = () => [{ ...row, actions: ['resend', 'discard'], fix: fix('not_working', message, []) }];
            return { row: { ...row, actions: ['drop_blocked', 'discard'], fix: fix('action_blocked', '안 되는 폰이 1대 있어요', [{ brand: 'samsung', number: '0000006', message: '이미 나간 폰' }]) }, answer: null };
          };
          if (fail) window.__fake.inv_fix = () => new Promise((ok, no) => { window.__failFix = () => no({ code: 'bad_request', message, retry_after_s: null }); });
        }, [why, failed]);
        await gates(['inv_look', 'inv_fix']);
        await button('찍어서 처리').click();
        await ask('0000001', '판매(개통)');
        await yes();
        const drop = selling.getByRole('button', { name: '안 되는 번호 빼고 다시 보내기', exact: true });
        await drop.waitFor();
        const again = async () => {
          if (!failed) await hold('inv_fix');
          await drop.click();
          await selling.getByText('하는 중이에요…').waitFor();
        };
        if (!late) await again();
        else await hold('inv_look');
        await next(['0000001', '0000006', '0000005']);
        await button(late ? '다음 손님 찍기' : '더 찍기').click();
        if (late) {
          await page.waitForFunction(() => window.__calls.filter((c) => c.name === 'inv_look').length === 2);
          await again();
          await letGo('inv_look');
        }
        await rowOf('0000005').waitFor();
        check((await selling.count()) === 1 && await selling.getByText('하는 중이에요…').isVisible() && await drop.isDisabled(), `다시 보내는 줄이 하나가 아니거나 또 눌려요: ${await page.locator('#act-rows').textContent()}`);
        check((await stored()) === '0000006·0000005', `다시 보내는 폰이 초안에 있거나 뺀 폰이 빠졌어요: ${await stored()}`);
        if (failed) await page.evaluate(() => window.__failFix());
        else await letGo('inv_fix');
        check(await seen(selling.getByText(why)), `[더 찍기] 뒤 다시 보낸 답이 어디에도 없어요: ${why}`);
        check(!failed || await drop.isEnabled(), '못 보냈는데 다시 누를 수 없어요');
        await ask('0000005', '빼기');
        await gone('0000005');
        check((await selling.count()) === 0 && (await lastLook()) === '0000006', `이미 본 답이 다시 그린 뒤에도 남아요: ${await lastLook()}`);
        await clean(step);
      }

      // 먼저 [빼기]를 눌러 알아보는 사이에 팔아도, 늦게 온 옛 답이 판 폰을 단추 달린 줄로 되살리지 않아요.
      await startAct(['0000001', '0000003', '0000005']);
      await hold('inv_look');
      await ask('0000003', '빼기');
      await ask('0000001', '판매(개통)');
      await yes();
      await selling.getByText('판매(개통) 1대 했어요').waitFor();
      await letGo('inv_look');
      await gone('0000003');
      check((await selling.count()) === 1 && await selling.getByText('판매(개통) 1대 했어요').isVisible(), `늦게 온 알아보기가 판 줄을 덮었어요: ${await page.locator('#act-rows').textContent()}`);
      check((await selling.locator('button.act-do').count()) === 0 && (await lastLook()) === '0000005', '늦게 온 알아보기가 판 폰을 되살렸어요');

      // 같은 줄의 받을 곳 칸을 연 채 판매를 보내면 그 칸은 닫혀요: 파는 폰의 일이 또 나가지 않아요.
      await startAct(['0000001', '0000005']);
      await hold('inv_act');
      await ask('0000001', '다른 매장으로 보내기');
      await selling.locator('select').waitFor();
      await ask('0000001', '판매(개통)');
      await yes();
      await busyNow('받을 곳 칸을 연 채 판 뒤');
      check(await selling.locator('.inv-extra').isHidden(), '파는 중인 줄에 받을 곳 칸이 열려 있어요');
      await letGo('inv_act');
      check(await seen(selling.getByText('판매(개통) 1대 했어요')), '받을 곳 칸을 열었던 줄의 판매 답이 안 나왔어요');
      // 목록을 기다리는 동안 그 줄의 단추는 막혀요(HANDAPP-14). 앞서 열어 둔 칸에서 보냈으면, 늦게 온 목록이 칸을 또 열거나 답을 덮지 않아요.
      await startAct(['0000001', '0000005']);
      await ask('0000001', '다른 매장으로 보내기');
      await selling.locator('select').selectOption({ label: '본점' });
      await hold('inv_lists');
      await ask('0000001', '다른 매장으로 보내기');
      await selling.getByText('위치 목록을 받는 중이에요…').waitFor();
      check(await selling.locator('button.act-do').evaluateAll((l) => l.length > 0 && l.every((b) => b.disabled)), '목록을 기다리는 줄에서 다른 일을 보낼 수 있어요');
      await selling.getByRole('button', { name: '보내기', exact: true }).click();
      await yes();
      await selling.getByText('다른 매장으로 보내기 1대 했어요').waitFor();
      await letGo('inv_lists');
      check(await selling.locator('.inv-extra').isHidden() && await selling.getByText('다른 매장으로 보내기 1대 했어요').isVisible(), '보낸 줄에 받을 곳 칸이 늦게 열렸어요');

      // 확인을 묻는 사이에 줄이 새로 그려졌으면 보내지 않고 다시 눌러 달라고 해요(화면에 없는 카드의 답은 못 봐요).
      await startAct(['0000001', '0000003']);
      await hold('inv_look');
      await ask('0000003', '빼기');
      await ask('0000001', '판매(개통)');
      await page.locator('#confirm-sheet').waitFor({ state: 'visible' });
      await letGo('inv_look');
      await gone('0000003');
      await yes();
      check(await seen(page.getByText('줄을 새로 그려서 보내지 않았어요. 그 줄에서 다시 눌러 주세요')), '새로 그려진 줄의 확인 뒤에 글이 없어요');
      check((await count('inv_act')) === 0, '화면에 없는 줄의 일을 보냈어요');
      await ask('0000001', '판매(개통)');
      await yes();
      check(await seen(selling.getByText('판매(개통) 1대 했어요')), '새로 그린 줄에서 다시 눌러도 안 돼요');

      // 폰에 남기지 못했으면(저장 공간) 번호가 초안에 돌아와요: 단추가 살아나고, 다시 물을 때 그 번호가 있어요.
      await startAct(['0000001', '0000003']);
      await page.evaluate(() => {
        const act = window.__fake.inv_act;
        window.__fake.inv_act = () => {
          window.__fake.inv_act = act;
          return Promise.reject({ code: 'storage', message: '폰에 저장하지 못했어요. 저장 공간을 확인해 주세요', retry_after_s: null });
        };
      });
      await ask('0000001', '판매(개통)');
      await yes();
      check(await seen(selling.getByText('폰에 저장하지 못했어요. 저장 공간을 확인해 주세요')), '저장하지 못한 글이 없어요');
      check(await selling.locator('button.act-do').evaluateAll((l) => l.length > 0 && l.every((b) => !b.disabled)), '못 보낸 줄의 단추가 안 살아났어요');
      await ask('0000003', '빼기');
      await gone('0000003');
      check((await lastLook()) === '0000001' && (await allRows.count()) === 1, `못 보낸 번호가 사라졌어요: ${await lastLook()}`);
      await ask('0000001', '판매(개통)');
      await yes();
      check(await seen(selling.getByText('판매(개통) 1대 했어요')), '못 보낸 줄을 다시 눌러도 안 돼요');
      await clean(step);

      // [번호 붙여넣기]로 복사한 글을 읽는 사이에 판매의 답이 왔으면, 글에 그 번호가 있어도 단추 달린 줄로 다시 뜨지 않아요.
      await startAct(['0000001', '0000005']);
      await gates(['inv_act', 'plugin:boxscan|read_clipboard']);
      await page.evaluate(() => { window.__fakeState.clip = '0000001\n0000003'; });
      await hold('inv_act');
      await ask('0000001', '판매(개통)');
      await yes();
      await hold('plugin:boxscan|read_clipboard');
      await button('번호 붙여넣기').click();
      await letGo('inv_act');
      await selling.getByText('판매(개통) 1대 했어요').waitFor();
      await letGo('plugin:boxscan|read_clipboard');
      await visible('paste-sheet');
      await page.locator('#btn-paste-ok').click();
      await rowOf('0000003').waitFor();
      check((await stored()) === '0000005·0000003' && (await lastLook()) === '0000005·0000003', `판 폰을 다시 넣었어요: ${await stored()} · ${await lastLook()}`);
      check((await selling.count()) === 1 && await selling.getByText('판매(개통) 1대 했어요').isVisible(), '붙이는 사이에 온 판매의 답이 안 남았어요');
      await clean(step);

      // 받을 이동을 맞춰 보는 중: 받는 사이에 다른 줄을 빼도 받는 폰은 '찍음'이에요('안 찍힘'으로 다시 찾게 하지 않아요).
      await start('moves', ['0000001', '0000002', '0000005']);
      await button('받을 이동 1건').click();
      await page.locator('#moves-list article.move-row').first().getByRole('button', { name: '찍어서 받기', exact: true }).click();
      await visible('inv-act');
      await rowOf('0000002').waitFor();
      const progress = () => page.locator('#act-expect').textContent();
      check((await progress()) === '이 이동 2대 중 찍음 2 · 안 찍힘 0', `받기 전 이동 글: ${await progress()}`);
      await hold('inv_act');
      await ask('0000002', '받기');
      await yes();
      await ask('0000005', '빼기');
      await gone('0000005');
      check((await progress()) === '이 이동 2대 중 찍음 2 · 안 찍힘 0', `받는 중에 이동 글이 바뀌었어요: ${await progress()}`);
      await letGo('inv_act');
      check(await seen(rowOf('0000002').getByText('받기 1대 했어요')), '받기의 답이 안 나왔어요');
      check((await progress()) === '이 이동 2대 중 받음 1 · 남음 1', `받은 뒤 이동 글: ${await progress()}`);
      await clean(step);

      step = '20d. 두 대짜리 줄에서 한 대를 [빼기]하면 줄을 새로 그릴 때까지 그 줄로는 못 보내요: 뺀 폰은 팔리지 않아요(LEFT-13)';
      // 같은 모델 두 대(0000001 · 0000006)가 한 줄이에요. [빼기]하면 초안에서는 바로 빠지지만 줄은 알아보기 답이 와야 새로 그려져요. 느린 망에서는 그
      // 몇 초 사이에 옛 줄의 [판매(개통)]이 뺀 폰까지 팔았어요.
      const startPair = async () => {
        await start('act', ['0000001', '0000006']);
        await page.evaluate(() => {
          const look = window.__fake.inv_look;
          window.__fake.inv_look = async (a) => {
            const v = await look(a);
            if (a.units.length !== 2) return v;
            const units = v.rows.flatMap((r) => r.units);
            // [고객분출]은 한 대만 돼요(줄의 일부만 되는 단추는 글에 대수가 붙어요).
            const buttons = v.rows[0].buttons.map((b) => (b.kind === 'customer_out' ? { ...b, label: `${b.label} 1대` } : { ...b, units }));
            return { ...v, rows: [{ ...v.rows[0], title: '우리 매장 재고 2대', count: 2, units, buttons }] };
          };
        });
        await button('찍어서 처리').click();
        await selling.getByText('우리 매장 재고 2대').waitFor();
      };
      const pull = (number) => selling.locator('.act-units li').filter({ hasText: number }).getByRole('button', { name: '빼기', exact: true });
      /** 손가락처럼 그 자리를 눌러요(막힌 단추도 눌러 봐요). 확인을 물으면 [확인]까지 눌러요. */
      const poke = async (loc) => {
        const b = await loc.boundingBox();
        await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
        if (await page.locator('#confirm-sheet').isVisible()) await yes();
      };
      const sent = async () => (await calls()).filter((c) => c.name === 'inv_act').map((c) => nums(c.args.req.units)).join(' / ');
      const blocked = () => selling.locator('button.act-do').evaluateAll((l) => l.length > 0 && l.every((b) => b.disabled));
      await startPair();
      await hold('inv_look');
      await pull('0000006').click();
      await poke(selling.getByRole('button', { name: '판매(개통)', exact: true }));
      await page.waitForTimeout(100);
      check((await sent()) === '', `뺀 폰까지 보냈어요: ${await sent()}`);
      check(await blocked(), '[빼기]한 줄의 단추가 줄을 새로 그리기 전에 눌려요');
      await letGo('inv_look');
      await gone('0000006');
      await ask('0000001', '판매(개통)');
      await yes();
      check(await seen(selling.getByText('판매(개통) 1대 했어요')), '새로 그린 줄에서 남은 폰을 못 팔아요');
      check((await sent()) === '0000001', `새로 그린 줄이 보낸 폰: ${await sent()}`);

      // 폰에 남기지 못했으면(저장 공간) 빼지 못한 것이에요: 번호가 초안에 돌아오고 단추가 풀려요. 앞서 뺀 폰이 있는 줄은 그대로 막혀 있어요.
      const noRoom = () => page.evaluate(() => {
        const set = window.__fake.inv_act_set;
        window.__fake.inv_act_set = () => {
          window.__fake.inv_act_set = set;
          return Promise.reject({ code: 'storage', message: '폰에 저장하지 못했어요. 저장 공간을 확인해 주세요', retry_after_s: null });
        };
      });
      const NO_ROOM = page.locator('#act-msg').getByText('폰에 저장하지 못했어요. 저장 공간을 확인해 주세요');
      await startPair();
      await noRoom();
      await pull('0000006').click();
      await NO_ROOM.waitFor();
      check(await selling.locator('button.act-do').evaluateAll((l) => l.length > 0 && l.every((b) => !b.disabled)), '빼지 못했는데 그 줄의 단추가 막혀 있어요');
      await ask('0000001', '판매(개통)');
      await yes();
      check(await seen(selling.getByText('판매(개통) 2대 했어요')) && (await stored()) === '', `빼지 못한 폰이 초안에서 사라졌거나 그 줄을 못 팔아요: ${await stored()}`);
      await startPair();
      await hold('inv_look');
      await pull('0000006').click();
      await page.waitForFunction(() => window.__calls.filter((c) => c.name === 'inv_look').length === 2);
      await noRoom();
      await pull('0000001').click();
      await NO_ROOM.waitFor();
      check(await blocked(), '한 대는 이미 뺐는데, 다른 한 대를 못 뺐다고 그 줄의 단추가 풀렸어요');
      await letGo('inv_look');
      await gone('0000006');
      check(!(await blocked()) && (await lastLook()) === '0000001', `못 뺀 폰의 줄이 새로 그려지지 않았어요: ${await lastLook()}`);
      await clean(step);

      // 마지막 안전그물: 어떤 길로든 옛 줄의 단추가 눌려도(여기서는 막은 것을 억지로 풀어요), 물은 뒤에 [빼기]했어도 보내지 않고 까닭을 말해요.
      const PULLED = '방금 뺀 폰이 있어서 보내지 않았어요. 줄을 새로 그린 뒤 다시 눌러 주세요';
      const unlock = () => page.evaluate(() => { for (const b of document.querySelectorAll('#act-rows button')) b.disabled = false; });
      await startPair();
      await hold('inv_look');
      await pull('0000006').click();
      await unlock();
      await ask('0000001', '판매(개통)');
      check(await seen(selling.getByText(PULLED)) && await page.locator('#confirm-sheet').isHidden(), '뺀 폰이 든 단추가 팔겠냐고 물어요');
      await letGo('inv_look');
      await gone('0000006');
      check((await page.locator('#act-rows').getByText(PULLED).count()) === 0, '줄을 새로 그린 뒤에도 뺀 폰 글이 남았어요');
      await startPair();
      await hold('inv_look');
      await ask('0000001', '판매(개통)');
      await page.locator('#confirm-sheet').waitFor({ state: 'visible' });
      await pull('0000006').evaluate((b) => b.click());
      await yes();
      check(await seen(selling.getByText(PULLED)) && (await sent()) === '', `묻는 사이에 뺀 폰까지 보냈어요: ${await sent()}`);
      await letGo('inv_look');
      await gone('0000006');
      // 열어 둔 받을 곳 칸도 닫아요: 그 칸의 [보내기]도 옛 줄의 단추예요.
      await startPair();
      await hold('inv_look');
      await ask('0000001', '다른 매장으로 보내기');
      await selling.locator('select').selectOption({ label: '본점' });
      await pull('0000006').click();
      check(await selling.locator('.inv-extra').isHidden(), '[빼기]한 줄에 받을 곳 칸이 열려 있어요');
      await letGo('inv_look');
      await gone('0000006');
      await ask('0000001', '다른 매장으로 보내기');
      await selling.locator('select').selectOption({ label: '본점' });
      await selling.getByRole('button', { name: '보내기', exact: true }).click();
      await yes();
      check(await seen(selling.getByText('다른 매장으로 보내기 1대 했어요')) && (await sent()) === '0000001', `새로 그린 줄이 보낸 폰: ${await sent()}`);
      // 위치 목록을 기다리는 사이에 [빼기]했어도 같아요: 늦게 온 목록(또는 못 받은 답)이 막힌 줄을 풀거나 받을 곳 칸을 열지 않아요.
      for (const fails of [false, true]) {
        await startPair();
        await hold('inv_look');
        await page.evaluate((no) => {
          const lists = window.__fake.inv_lists;
          window.__fake.inv_lists = (a) => new Promise((ok, bad) => { window.__lists = () => (no ? bad({ code: 'offline', message: '서버에 닿지 않아요', retry_after_s: null }) : ok(lists(a))); });
        }, fails);
        await ask('0000001', '다른 매장으로 보내기');
        await selling.getByText('위치 목록을 받는 중이에요…').waitFor();
        await pull('0000006').click();
        await page.evaluate(() => window.__lists());
        check(await seen(selling.getByText(PULLED)) && await selling.locator('.inv-extra').isHidden() && await blocked(), `목록을 기다리다 [빼기]한 줄이 풀렸어요: ${await selling.locator('.act-msg').textContent()}`);
        await letGo('inv_look');
        await gone('0000006');
        check(!(await blocked()) && await selling.locator('.act-msg').isHidden(), '새로 그린 줄이 막혀 있거나 앞 글이 남았어요');
      }
      // 한 대만 되는 단추로 보내는 중에 같은 줄의 다른 폰을 빼도, 그 줄은 보내는 중 그대로이고 답이 나와요.
      await startPair();
      await hold('inv_act');
      await ask('0000001', '고객분출 1대');
      await yes();
      await pull('0000006').click();
      await page.waitForFunction(() => window.__calls.filter((c) => c.name === 'inv_act_set').pop().args.draft.units.length === 0 && document.getElementById('act-msg').hidden);
      await busyNow('보내는 줄에서 다른 폰을 [빼기]한 뒤');
      await letGo('inv_act');
      check(await seen(selling.getByText('고객분출 1대 했어요')) && (await sent()) === '0000001' && (await stored()) === '', `보내는 줄에서 다른 폰을 뺀 뒤: ${await sent()} · 초안 ${await stored()}`);
      // 알아보기가 안 되면 줄은 막힌 채 [다시 알아보기]가 보여요. 다시 그리면 풀려요.
      await startPair();
      await page.evaluate(() => {
        const look = window.__fake.inv_look;
        window.__fake.inv_look = () => {
          window.__fake.inv_look = look;
          return Promise.reject({ code: 'internal', message: '서버에 문제가 있어요', retry_after_s: null });
        };
      });
      await pull('0000006').click();
      await page.locator('#act-msg').getByText('서버에 문제가 있어요').waitFor();
      check(await blocked(), '못 알아봤는데 뺀 폰이 든 줄의 단추가 눌려요');
      await button('다시 알아보기').click();
      await gone('0000006');
      check(!(await blocked()), '[다시 알아보기] 뒤에도 줄이 막혀 있어요');
      await clean(step);

      step = '20e. 보내는 중에 [처음]으로 나갔다가 새로 연 목록에 그 폰이 또 찍히면 단추 없이 답을 기다린다고 하고, 답이 오면 그 줄에 나와요(LEFT-15)';
      // 새 목록은 앞 카드를 모두 치워서, 보내는 중인 폰을 잊고 단추가 살아 있는 새 줄로 보였어요: '안 됐나?' 하고 또 눌러요.
      const WAITS = '방금 보낸 폰이에요. 답을 기다리는 중이에요';
      const leave = async () => {
        await page.locator('#inv-act .back').click();
        await visible('inv-home');
      };
      /** 판매를 누르고 답을 기다리는 채 첫 화면으로 나가요. */
      const sellAndLeave = async () => {
        await hold('inv_act');
        await ask('0000001', '판매(개통)');
        await yes();
        await selling.getByText('보내는 중이에요…').waitFor();
        await leave();
      };
      /** 새 목록으로 찍어요. `kept`면 하던 처리가 남아 있어서 먼저 물어요. */
      const reopen = async (numbers, kept = false) => {
        await next(numbers);
        await button('찍어서 처리').click();
        if (kept) await page.locator('#confirm-sheet').getByRole('button', { name: '새로 찍기', exact: true }).click();
        await visible('inv-act');
      };
      const waiting = async (why) => {
        check(await seen(selling.getByText(WAITS)) && (await selling.count()) === 1, `${why}: 보내는 중인 폰의 줄이 없거나 새 줄로 떴어요: ${await page.locator('#act-rows').textContent()}`);
        check((await selling.getByRole('button').count()) === 0, `${why}: 답을 기다리는 줄에 단추가 있어요: ${await selling.getByRole('button').allTextContents()}`);
      };
      const answered = async (why, text = '판매(개통) 1대 했어요') => {
        check(await seen(selling.getByText(text)) && !(await page.locator('#act-rows').textContent()).includes(WAITS), `${why}: 답이 그 줄에 안 나왔어요: ${await page.locator('#act-rows').textContent()}`);
        check((await selling.locator('button.act-do').count()) === 0 && await selling.locator('.act-toggle').isVisible(), `${why}: 처리한 폰의 단추가 눌리거나 번호를 펼칠 수 없어요`);
      };
      // 다른 폰과 같이 찍혔어요: 그 폰만 초안에서 빠지고, 다른 폰은 전처럼 처리할 수 있어요.
      await startAct(['0000001']);
      await sellAndLeave();
      await reopen(['0000001', '0000005']);
      await rowOf('0000005').waitFor();
      await waiting('다른 폰과 같이 찍었어요');
      check((await stored()) === '0000005' && (await lastLook()) === '0000005', `보내는 중인 폰이 새 초안에 남거나 다시 물었어요: 초안 ${await stored()} · 물음 ${await lastLook()}`);
      check(await rowOf('0000005').getByRole('button', { name: '판매(개통)', exact: true }).isEnabled(), '같이 찍은 다른 폰을 처리할 수 없어요');
      await letGo('inv_act');
      await answered('다른 폰과 같이 찍었어요');
      check((await count('inv_act')) === 1 && (await more()) === '더 찍기', `일을 ${await count('inv_act')}번 보냈거나 주 단추가 달라요: ${await more()}`);
      await clean(step);
      // 그 폰만 찍혔어요. 답을 본 뒤 새로 열어 또 찍으면 지금처럼 새 줄이에요.
      await startAct(['0000001']);
      await sellAndLeave();
      await reopen(['0000001']);
      await waiting('그 폰만 찍었어요');
      check((await more()) === '더 찍기' && !(await page.locator('#act-rows').textContent()).includes('찍은 폰이 없어요'), `기다리는 폰뿐인데 주 단추: ${await more()}`);
      await letGo('inv_act');
      await answered('그 폰만 찍었어요');
      check((await more()) === '다음 손님 찍기', `답이 온 뒤 주 단추: ${await more()}`);
      await leave();
      await reopen(['0000001']);
      check(await seen(selling.getByRole('button', { name: '판매(개통)', exact: true })) && (await selling.count()) === 1, '답을 받은 뒤 새로 찍은 폰이 새 줄로 안 떠요');
      await clean(step);
      // 그 폰이 안 찍힌 새 목록에는 안 보여요: 기다리는 사이에도, 답이 온 뒤에도, 한 번 보였다가 또 새로 연 목록에도요.
      await startAct(['0000001']);
      await sellAndLeave();
      await reopen(['0000001']);
      await waiting('또 새로 열기 전');
      await leave();
      await reopen(['0000005']);
      await rowOf('0000005').waitFor();
      check((await allRows.count()) === 1, `안 찍은 폰의 줄이 새 목록에 떴어요: ${await page.locator('#act-rows').textContent()}`);
      // 그 목록에서 [더 찍기]로 찍혀도 아직 기다리는 중이면 같아요(기다리는 폰을 잊지 않아요).
      await next(['0000001']);
      await button('더 찍기').click();
      await waiting('새 목록의 [더 찍기]로 찍었어요');
      check((await stored()) === '0000005', `보내는 중인 폰이 새 초안에 들어갔어요: ${await stored()}`);
      await leave();
      await reopen(['0000004'], true);
      await rowOf('0000004').waitFor();
      await letGo('inv_act');
      await page.waitForTimeout(100);
      check((await allRows.count()) === 1 && (await more()) === '더 찍기', `안 찍은 폰의 답이 새 목록에 떴어요: ${await page.locator('#act-rows').textContent()}`);
      await clean(step);
      // 새 목록을 알아보지 못해도(서버 문제) 기다리는 줄과 그 답은 보여요.
      await startAct(['0000001']);
      await sellAndLeave();
      await page.evaluate(() => {
        const look = window.__fake.inv_look;
        window.__fake.inv_look = () => {
          window.__fake.inv_look = look;
          return Promise.reject({ code: 'internal', message: '서버에 문제가 있어요', retry_after_s: null });
        };
      });
      await reopen(['0000001', '0000005']);
      await page.locator('#act-msg').getByText('서버에 문제가 있어요').waitFor();
      await waiting('새 목록을 못 알아봤어요');
      await letGo('inv_act');
      await answered('새 목록을 못 알아봤어요');
      await clean(step);
      // 카메라를 연 사이에 답이 왔어요: 돌아오면 그 답이 보여요(못 본 답이에요).
      await startAct(['0000001']);
      await sellAndLeave();
      await hold('plugin:boxscan|scan_live');
      const scans = await count('plugin:boxscan|scan_live');
      await reopen(['0000001', '0000005']);
      await page.waitForFunction((k) => window.__calls.filter((c) => c.name === 'plugin:boxscan|scan_live').length > k, scans);
      await letGo('inv_act');
      await page.waitForTimeout(100);
      await letGo('plugin:boxscan|scan_live');
      await rowOf('0000005').waitFor();
      await answered('카메라를 연 사이에 답이 왔어요');
      check((await stored()) === '0000005', `답이 온 폰이 새 초안에 들어갔어요: ${await stored()}`);
      await clean(step);
      // 두 대를 같이 보냈으면 한 대만 또 찍혀도 그 줄이 보이고, 답은 두 대의 답이에요. [번호 찾기]의 [이 번호 처리]로 열어도 같아요.
      await startPair();
      await sellAndLeave();
      await button('번호 찾기').click();
      await visible('inv-lookup');
      await page.locator('#lookup-text').fill('0000006');
      await page.locator('#btn-lookup-go').click();
      await page.locator('#lookup-results').getByRole('button', { name: '이 번호 처리', exact: true }).click();
      await visible('inv-act');
      await waiting('[이 번호 처리]로 열었어요');
      check((await stored()) === '', `보내는 중인 폰이 새 초안에 남았어요: ${await stored()}`);
      await letGo('inv_act');
      await answered('[이 번호 처리]로 열었어요', '판매(개통) 2대 했어요');
      await clean(step);
      // 폰에 남기지 못했으면 보낸 것이 없어요: 그 줄의 단추가 돌아오고 다시 눌러 팔 수 있어요.
      await startAct(['0000001']);
      await page.evaluate(() => {
        const act = window.__fake.inv_act;
        window.__fake.inv_act = () => new Promise((ok, no) => {
          window.__fake.inv_act = act;
          window.__failAct = () => no({ code: 'storage', message: '폰에 저장하지 못했어요. 저장 공간을 확인해 주세요', retry_after_s: null });
        });
      });
      await ask('0000001', '판매(개통)');
      await yes();
      await selling.getByText('보내는 중이에요…').waitFor();
      await page.evaluate(() => { window.__fakeState.act.units = []; });
      await leave();
      await reopen(['0000001']);
      await waiting('보내지 못하기 전');
      await page.evaluate(() => window.__failAct());
      check(await seen(selling.getByText('폰에 저장하지 못했어요. 저장 공간을 확인해 주세요')), '새 목록에서 보내지 못한 까닭이 안 보여요');
      check(await selling.locator('button.act-do').evaluateAll((l) => l.length > 0 && l.every((b) => !b.disabled && !b.hidden)), '못 보낸 줄의 단추가 안 돌아왔어요');
      await ask('0000001', '판매(개통)');
      await yes();
      await answered('못 보낸 줄을 다시 눌렀어요');
      await clean(step);
      // 막힌 일의 [안 되는 번호 빼고 다시 보내기]를 누르고 나갔어도 같아요. 다시 보내지 못하면 그 단추가 돌아와요.
      await startAct(['0000001']);
      await page.evaluate(() => {
        const act = window.__fake.inv_act;
        const fix = { code: 'action_blocked', message: '안 되는 폰이 1대 있어요', units: [{ brand: 'samsung', number: '0000006', message: '이미 나간 폰' }], field: null, store: null };
        window.__fake.inv_act = (a) => ({ row: { ...act(a).row, state: 'needs_fix', received_at: null, actions: ['drop_blocked', 'discard'], fix }, answer: null });
        window.__fake.inv_fix = () => new Promise((ok, no) => { window.__failFix = () => no({ code: 'bad_request', message: '지금은 그 단추를 쓸 수 없어요', retry_after_s: null }); });
      });
      await ask('0000001', '판매(개통)');
      await yes();
      const dropAgain = selling.getByRole('button', { name: '안 되는 번호 빼고 다시 보내기', exact: true });
      await dropAgain.click();
      await selling.getByText('하는 중이에요…').waitFor();
      await leave();
      await reopen(['0000001']);
      await waiting('막힌 일을 다시 보내고 나갔어요');
      await page.evaluate(() => window.__failFix());
      check(await seen(selling.getByText('지금은 그 단추를 쓸 수 없어요')) && await seen(dropAgain) && await dropAgain.isEnabled(), '막힌 일을 다시 못 보냈는데 까닭이나 단추가 없어요');
      await clean(step);
    }

    step = '20d. 찍어서 처리: 복사한 글의 번호를 붙여 넣어요(PA-3)';
    {
      // paste_numbers_into_act: 카메라로 찍지 않아도 줄이 나와요. 줄을 통째로 붙여도 번호만 들어가고, 못 읽은 글은 알려요.
      const sheet = page.locator('#paste-sheet');
      await open('act');
      await visible('inv-home');
      await page.evaluate(() => {
        window.__fake['plugin:boxscan|scan_live'] = () => { throw { code: 'canceled', message: '찍기를 그만뒀어요' }; };
        window.__fakeState.clip = '아이폰17 256 실버 QW3RT5YU8P 입니다\n1234567\nR58N12345';
      });
      await button('찍어서 처리').click();
      await visible('inv-act');
      await page.locator('#act-msg').getByText('찍기를 그만뒀어요').waitFor();
      const units = () => page.evaluate(() => window.__fakeState.act.units);
      const before = await units();
      await button('번호 붙여넣기').click();
      await sheet.waitFor({ state: 'visible' });
      check((await page.locator('#paste-title').textContent()) === '2대를 읽었어요' && (await page.locator('#paste-bad').innerText()).includes('R58N12345 · 번호 모양이 아니에요'),
        `번호 붙여넣기 창: ${await page.locator('#paste-title').textContent()} · ${await page.locator('#paste-bad').innerText()}`);
      await shot('paste-numbers');
      await page.locator('#btn-paste-cancel').click();
      await sheet.waitFor({ state: 'hidden' });
      check(JSON.stringify(await units()) === JSON.stringify(before), `[취소]했는데 번호가 들어갔어요: ${JSON.stringify(await units())}`);
      await page.waitForFunction(() => !document.querySelector('#btn-act-more').disabled);
      await button('번호 붙여넣기').click();
      await sheet.waitFor({ state: 'visible' });
      await page.locator('#btn-paste-ok').click();
      await page.locator('#act-rows article.act-row').first().waitFor();
      const look = (await calls()).filter((c) => c.name === 'inv_look').pop();
      check(JSON.stringify(look.args.units.slice(before.length)) === JSON.stringify([{ brand: 'apple', number: 'QW3RT5YU8P' }, { brand: 'samsung', number: '1234567' }]), `붙인 번호로 알아보기: ${JSON.stringify(look.args.units)}`);
      check((await page.locator('#act-msg').textContent()) === '2대를 넣었어요 · 못 넣은 줄 1개: R58N12345(번호 모양이 아니에요)', `붙인 뒤 글: ${await page.locator('#act-msg').textContent()}`);
      check((await count('inv_act_begin_scan')) === 1, '붙였는데 찍는 중이라고 적어 뒀어요(앱이 꺼지면 찍은 목록을 찾게 돼요)');
      // 500대가 넘으면 들어가는 만큼 넣고 어디서부터 다시 붙일지 말해요(앞의 2대가 자리를 차지해요). 금액은 번호가 아니에요.
      const many = Array.from({ length: 520 }, (_, i) => String(3000001 + i * 2));
      const room = 500 - (await units()).length;
      await page.evaluate((t) => { window.__fakeState.clip = t; }, `갤럭시 S26 256 블랙 ${many[0]} 1250000\n${many.slice(1).join('\n')}`);
      await page.waitForFunction(() => !document.querySelector('#btn-act-more').disabled);
      await button('번호 붙여넣기').click();
      await sheet.waitFor({ state: 'visible' });
      check((await page.locator('#paste-infos').innerText()).includes('금액으로 보이는 숫자 1개는 뺐어요: 1250000'), `금액: ${await page.locator('#paste-infos').innerText()}`);
      await page.locator('#btn-paste-ok').click();
      await page.waitForFunction(() => /대를 넣었어요/.test(document.querySelector('#act-msg').textContent) && !document.querySelector('#btn-act-more').disabled, null, { timeout: 5000 }).catch(() => {});
      check((await units()).length === 500 && (await page.locator('#act-msg').textContent()) === `${room}대를 넣었어요 · 한 번에 500대까지라 ${520 - room}대는 못 넣었어요(${many[room - 1]} 다음 줄부터)`,
        `520대를 붙인 뒤: ${(await units()).length}대 · ${await page.locator('#act-msg').textContent()}`);
      await clean(step);
    }

    step = '21. 못 닿으면 판매만';
    await open('act-offline');
    await visible('inv-home');
    await button('찍어서 처리').click();
    await visible('inv-act');
    await page.locator('#act-rows article.act-row').first().waitFor();
    check((await page.locator('#act-head').textContent()) === '서버에 못 닿았어요. 판매(개통)만 할 수 있어요', `못 닿을 때 머리 글: ${await page.locator('#act-head').textContent()}`);
    const offButtons = await page.locator('#act-rows button.act-do').allTextContents();
    check(JSON.stringify(offButtons) === JSON.stringify(['판매(개통)']), `못 닿을 때 단추: ${offButtons}`);
    check(await page.locator('#btn-act-place').isHidden(), '못 닿았는데 [매장이 달라요]가 보여요');
    // [다시 알아보기]: 같은 번호로 다시 물어보고 줄을 다시 그려요
    const looks0 = (await calls()).filter((c) => c.name === 'inv_look');
    await button('다시 알아보기').click();
    await page.waitForFunction((k) => window.__calls.filter((c) => c.name === 'inv_look').length > k, looks0.length);
    await page.locator('#act-rows article.act-row').first().waitFor();
    const looks1 = (await calls()).filter((c) => c.name === 'inv_look');
    check(JSON.stringify(looks1.pop().args.units) === JSON.stringify(looks0.pop().args.units), '[다시 알아보기]가 다른 번호로 물어봐요');
    check((await count('inv_me')) === 0, '못 닿았을 때의 [다시 알아보기]가 오늘 근무까지 물었어요');
    await page.locator('#act-rows button.act-do').click();
    await page.locator('#confirm-text').waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === '판매(개통) 2대를 처리할까요?', `못 닿을 때 확인 글: ${await page.locator('#confirm-text').textContent()}`);
    await page.locator('#confirm-sheet').getByRole('button', { name: '확인', exact: true }).click();
    await page.getByText('보내기 대기에 넣었어요(연결되면 보내요)').waitFor();
    // 줄을 다 처리하면 초안이 비고 주 단추가 [다음 손님 찍기]: 누르면 새 초안으로 바로 찍어요
    check((await page.locator('#btn-act-more').textContent()) === '다음 손님 찍기', `다 처리한 뒤 주 단추: ${await page.locator('#btn-act-more').textContent()}`);
    check(await page.locator('#btn-act-relook').isHidden(), '초안이 비었는데 [다시 알아보기]가 보여요');
    check((await page.evaluate(() => window.__fakeState.act.units.length)) === 0, '다 처리했는데 초안에 번호가 남았어요');
    const scans0 = (await names()).filter((x) => x === 'plugin:boxscan|scan_live').length;
    await page.locator('#btn-act-more').click();
    await page.waitForFunction(() => document.getElementById('btn-act-more').textContent === '더 찍기');
    check((await names()).filter((x) => x === 'plugin:boxscan|scan_live').length === scans0 + 1, '[다음 손님 찍기]가 찍지 않았어요');
    check((await page.locator('#act-rows button.act-do').textContent()) === '판매(개통)' && (await page.locator('#act-rows .act-result').textContent()) === '',
      '[다음 손님 찍기] 뒤 줄이 새로 그려지지 않았어요');
    await clean(step);

    step = '21b. 출근을 찍은 뒤의 [다시 알아보기]는 오늘 근무를 먼저 새로 물어요(FLOWALL-1)';
    {
      // 서버의 알아보기는 저장된 오늘 근무만 봐요: 출근 전에 앱을 켠 사람은 출근을 찍고 [다시 알아보기]를 몇 번 눌러도 10분 동안 단추가 없었어요.
      const CLOCK_IN = '출근을 찍었는지 확인해 주세요';
      await open('act');
      await visible('inv-home');
      await page.evaluate((note) => {
        const look = window.__fake.inv_look;
        const me = window.__fake.inv_me;
        let known = false;
        window.__fake.inv_look = (a) => {
          const v = look(a);
          return known ? v : { ...v, place: null, note, rows: v.rows.map((r) => ({ ...r, buttons: [] })) };
        };
        // 첫 번째는 못 닿고, 두 번째는 시험이 놓아줄 때(__me) 답해요.
        window.__fake.inv_me = () => {
          window.__fake.inv_me = () => new Promise((ok) => { window.__me = () => { known = true; ok(me()); }; });
          return Promise.reject({ code: 'offline', message: '서버에 닿지 않아요', retry_after_s: null });
        };
      }, CLOCK_IN);
      await button('찍어서 처리').click();
      await page.locator('#act-note').getByText(CLOCK_IN, { exact: true }).waitFor();
      const doButtons = page.locator('#act-rows button.act-do');
      const relook = page.locator('#btn-act-relook');
      const asks = async (from) => (await names()).slice(from).filter((x) => x === 'inv_me' || x === 'inv_look').join(' ');
      check((await doButtons.count()) === 0 && (await count('inv_me')) === 0, '출근 확인 글이 있는데 단추가 있거나, 화면을 열 때부터 근무를 물었어요');
      // 근무를 못 물어도 전처럼 다시 알아봐요
      let from = (await calls()).length;
      await relook.click();
      await page.waitForFunction((k) => window.__calls.slice(k).some((c) => c.name === 'inv_look') && document.getElementById('act-msg').hidden, from);
      check((await asks(from)) === 'inv_me inv_look', `근무를 못 물었을 때의 [다시 알아보기]: ${await asks(from)}`);
      check(await relook.isVisible() && (await page.locator('#act-note').textContent()) === CLOCK_IN, '근무를 못 물은 뒤 [다시 알아보기]나 출근 확인 글이 없어요');
      // 근무를 묻는 동안에는 알아보는 중이라고 하고(또 누르지 못해요), 답이 오면 그 매장의 단추가 나와요
      from = (await calls()).length;
      await relook.click();
      await page.waitForFunction(() => typeof window.__me === 'function');
      check((await page.locator('#act-msg').textContent()) === '알아보는 중이에요…' && await relook.isHidden() && (await asks(from)) === 'inv_me',
        `근무를 묻는 동안: ${await page.locator('#act-msg').textContent()} · ${await asks(from)}`);
      await page.evaluate(() => window.__me());
      await doButtons.first().waitFor();
      check((await asks(from)) === 'inv_me inv_look', `[다시 알아보기]가 물은 차례: ${await asks(from)}`);
      check((await page.locator('#act-head').textContent()) === '창동에서 처리해요' && await page.locator('#act-note').isHidden() && await relook.isHidden(),
        `출근한 뒤 머리 글: ${await page.locator('#act-head').textContent()}`);
      await clean(step);
    }

    step = '22. 공용 폰';
    await open('act-shared');
    await visible('inv-home');
    await button('찍어서 처리').click();
    await visible('inv-act');
    await page.getByText('공용 폰이에요. 줄마다 [이름 넣고 처리]를 눌러 주세요').waitFor();
    await page.locator('#act-rows article.act-row').nth(10).waitFor();
    check((await page.locator('#act-rows button.act-do').count()) === 0, '공용 폰의 기기 열쇠 줄에 처리 단추가 있어요');
    const namedBtns = page.locator('#act-rows').getByRole('button', { name: '이름 넣고 처리', exact: true });
    check((await namedBtns.count()) === 8, `[이름 넣고 처리]가 ${await namedBtns.count()}개예요(단추 없는 세 줄 빼고 8개)`);
    await page.locator('#act-rows article.act-row[data-group="stock_here"]').getByRole('button', { name: '이름 넣고 처리', exact: true }).click();
    const actSheet = page.locator('#person-sheet');
    await actSheet.waitFor({ state: 'visible' });
    check((await actSheet.locator('.sheet-text').textContent()) === '이 일을 처리할 사람의 이름과 비밀번호를 넣어 주세요', `이름표 글: ${await actSheet.locator('.sheet-text').textContent()}`);
    await actSheet.getByLabel('이름', { exact: true }).fill('김시험');
    await actSheet.getByLabel('비밀번호', { exact: true }).fill('0420');
    await actSheet.getByRole('button', { name: '확인', exact: true }).click();
    const sharedStock = page.locator('#act-rows article.act-row[data-group="stock_here"]');
    await sharedStock.getByRole('button', { name: '판매(개통)', exact: true }).waitFor();
    const sharedId = (await page.evaluate(() => window.__fakeState.ids))[0];
    const sharedCalls = await calls();
    const sharedLogin = sharedCalls.filter((c) => c.name === 'inv_login').pop();
    const sharedLook = sharedCalls.filter((c) => c.name === 'inv_look').pop();
    check(sharedLogin.args.batchId === sharedId, `이름표의 batchId가 inv_new_id 값이 아니에요: ${JSON.stringify(sharedLogin.args.batchId)}`);
    check(sharedLook.args.actionId === sharedId && JSON.stringify(sharedLook.args.units.map((u) => u.number)) === '["0000001"]', `다시 본 look이 달라요: ${JSON.stringify(sharedLook.args)}`);
    // 공용 폰도 보기에 '일하는 곳'이 없어요: 받을 곳에서 그 줄의 지금 위치(창동)를 빼요(SRVSTOCK-2)
    await sharedStock.getByRole('button', { name: '다른 매장으로 보내기', exact: true }).click();
    const sharedTo = (await sharedStock.locator('select option').allTextContents()).slice(1);
    check(JSON.stringify(sharedTo) === '["본점"]', `공용 폰의 받을 곳: ${JSON.stringify(sharedTo)}`);
    await sharedStock.getByRole('button', { name: '취소', exact: true }).click();
    // 그 열쇠의 줄에서 누르면 같은 일 번호로 보내요
    await sharedStock.getByRole('button', { name: '판매(개통)', exact: true }).click();
    await page.locator('#confirm-sheet').getByRole('button', { name: '확인', exact: true }).click();
    await sharedStock.getByText('판매(개통) 1대 했어요').waitFor();
    const sharedAct = (await calls()).filter((c) => c.name === 'inv_act').pop();
    check(sharedAct.args.req.action_id === sharedId, `공용 폰 일 번호가 달라요: ${sharedAct.args.req.action_id}`);
    check((await page.evaluate(() => window.__fakeState.ids)).length === 1, '공용 폰에서 일 번호를 또 받았어요');
    await clean(step);

    step = '22b. 공용 폰: 이름 한 번에 나뉜 줄은 하나만 처리하고, 나머지는 바로 이름을 다시 물어요(RACE-1)';
    {
      // 기기 열쇠에는 사람이 없어서 '우리 매장 재고'와 '다른 매장 재고'가 한 줄로 와요. 이름을 넣으면 두 줄로 나뉘는데 일 번호는 하나예요. 전에는
      // 둘째 줄도 그 번호로 보내서, 서버에 없는 일이 '했어요'로 보였어요. 가짜 inv_act는 Rust act()처럼: 남은 번호와 같은 일이면 그 줄, 다른
      // 일이면 action_used예요.
      const card = (group) => page.locator(`#act-rows article.act-row[data-group="${group}"]`);
      const mine = card('stock_here');
      const other = card('elsewhere');
      const nameBtn = (c) => c.getByRole('button', { name: '이름 넣고 처리', exact: true });
      const yes = () => page.locator('#confirm-sheet').getByRole('button', { name: '확인', exact: true }).click();
      const signIn = async (c) => {
        await nameBtn(c).click();
        const sheet = page.locator('#person-sheet');
        await sheet.waitFor({ state: 'visible' });
        await sheet.getByLabel('이름', { exact: true }).fill('김시험');
        await sheet.getByLabel('비밀번호', { exact: true }).fill('0420');
        await sheet.getByRole('button', { name: '확인', exact: true }).click();
        await sheet.waitFor({ state: 'hidden' });
      };
      const actCalls = async () => (await calls()).filter((c) => c.name === 'inv_act').map((c) => c.args.req);
      /** 일 번호 하나로 두 일을 보내지 않아요. */
      const idsOnce = async (want) => {
        const reqs = await actCalls();
        check(reqs.length === want && new Set(reqs.map((r) => r.action_id)).size === want, `일 ${want}개가 번호 하나씩이어야 해요: ${JSON.stringify(reqs.map((r) => [r.kind, r.action_id.slice(-2)]))}`);
      };
      // 세 대를 찍고(기기 열쇠로는 한 줄) 이름을 넣어 두 줄로 나눠요.
      const startShared = async (named = true) => {
        await open('act-shared');
        await visible('inv-home');
        await page.evaluate(() => {
          const { inv_look: look, inv_act: act } = window.__fake;
          const kinds = { '0000001': 'stock_here', '0000002': 'stock_here', '0000006': 'elsewhere' };
          const units = (list) => list.map((number) => ({ brand: 'samsung', number, line: number, name: null, model: null }));
          const row = (group, title, list, buttons, o = {}) => ({ group, title: `${title} ${list.length}대`, count: list.length, units: units(list), buttons, note: null, ...o });
          const btn = (kind, label, list, o = {}) => ({ kind, label, reason: false, warn: false, units: units(list), ...o });
          window.__fake.inv_look = (a) => {
            const list = a.units.map((u) => u.number);
            if (!a.actionId) return { ...look(a), rows: [row('elsewhere', '다른 매장 재고·확인 대기', list, [])] };
            const [here, away] = ['stock_here', 'elsewhere'].map((g) => list.filter((n) => kinds[n] === g));
            const rows = [
              row('stock_here', '우리 매장 재고', here, [btn('sell', '판매(개통)', here), btn('send', '다른 매장으로 보내기', here)], { place: 3 }),
              row('elsewhere', '다른 매장 재고', away, [btn('take_over', '우리 매장으로 옮기기', away, { reason: true, warn: true })]),
            ];
            return { place: { place_id: 3, name: '창동' }, offline: false, shared: true, note: null, rows: rows.filter((r) => r.count) };
          };
          const stored = {};
          window.__fake.inv_act = (a) => {
            const { action_id: id, kind, units: us } = a.req;
            const job = JSON.stringify([kind, us.map((u) => u.number)]);
            if (stored[id] && stored[id].job !== job) return Promise.reject({ code: 'action_used', message: '이름을 다시 넣고 처리해 주세요', retry_after_s: null });
            stored[id] = stored[id] || { job, out: act(a) };
            return stored[id].out;
          };
          window.__fakeState.nextScan = Object.keys(kinds).map((number) => ({ number }));
        });
        await gates(['inv_act', 'inv_lists', 'inv_look']);
        await button('찍어서 처리').click();
        await visible('inv-act');
        if (!named) return;
        await signIn(other);
        await mine.waitFor();
        check((await page.locator('#act-rows article.act-row').count()) === 2, `이름을 넣은 뒤 줄이 ${await page.locator('#act-rows article.act-row').count()}개예요`);
      };
      const sellMine = async () => {
        await mine.getByRole('button', { name: '판매(개통)', exact: true }).click();
        await yes();
      };
      const takeOver = async () => {
        await other.getByRole('button', { name: '우리 매장으로 옮기기', exact: true }).click();
        await other.getByLabel('사유', { exact: true }).fill('매장끼리 옮겼어요');
        await other.getByRole('button', { name: '처리하기', exact: true }).click();
        await yes();
      };

      // 둘째 줄의 사유 칸을 열어 둔 채 첫 줄을 팔아요: 둘째 줄은 칸이 닫히고 이름을 다시 물어요. 이름을 넣으면 새 일 번호로 처리돼요.
      await startShared();
      await other.getByRole('button', { name: '우리 매장으로 옮기기', exact: true }).click();
      await other.getByRole('button', { name: '처리하기', exact: true }).click();
      await other.getByText('사유를 넣어 주세요').waitFor();
      await sellMine();
      check(await seen(mine.getByText('판매(개통) 2대 했어요')), '첫 줄의 판매가 안 끝났어요');
      check(await other.locator('.inv-extra').isHidden() && (await other.getByLabel('사유', { exact: true }).count()) === 0, '첫 줄을 판 뒤에도 둘째 줄의 사유 칸이 열려 있어요');
      check(!(await other.textContent()).includes('사유를 넣어 주세요'), '사유 칸이 닫혔는데 사유를 넣으라고 해요');
      check(await nameBtn(other).isVisible() && (await other.locator('button.act-do').count()) === 0, '둘째 줄이 이름을 다시 묻지 않아요');
      await signIn(other);
      await takeOver();
      check(await seen(other.getByText('우리 매장으로 옮기기 1대 했어요')), '이름을 다시 넣은 둘째 줄이 처리되지 않았어요');
      await idsOnce(2);
      await clean(step);

      // 첫 줄의 답을 기다리는 중에도 둘째 줄은 확인하자마자 이름을 다시 물어요.
      await startShared();
      await hold('inv_act');
      await sellMine();
      await mine.getByText('보내는 중이에요…').waitFor();
      check(await nameBtn(other).isVisible() && (await other.locator('button.act-do').count()) === 0, '첫 줄을 보내는 중인데 둘째 줄의 단추가 살아 있어요');
      await signIn(other);
      await takeOver();
      await other.getByText('보내는 중이에요…').waitFor();
      await letGo('inv_act');
      check(await seen(mine.getByText('판매(개통) 2대 했어요')) && await seen(other.getByText('우리 매장으로 옮기기 1대 했어요')), '두 줄이 모두 처리되지 않았어요');
      await idsOnce(2);

      // 받을 곳 목록을 기다리는 사이에 다른 줄이 그 번호를 썼으면, 늦게 열린 칸에서 골라도 보내지 않고 이름을 다시 물어요.
      await startShared();
      await hold('inv_lists');
      await mine.getByRole('button', { name: '다른 매장으로 보내기', exact: true }).click();
      await takeOver();
      check(await seen(other.getByText('우리 매장으로 옮기기 1대 했어요')), '둘째 줄의 옮기기가 안 끝났어요');
      await letGo('inv_lists');
      await mine.locator('select').selectOption({ label: '본점' });
      await mine.getByRole('button', { name: '보내기', exact: true }).click();
      await yes();
      check(await seen(mine.getByText('이 줄은 이름을 다시 넣고 처리해 주세요')) && await nameBtn(mine).isVisible(), '쓴 번호의 줄이 이름을 다시 묻지 않아요');
      check(await mine.locator('.inv-extra').isHidden(), '이름을 다시 묻는데 받을 곳 칸이 열려 있어요');
      await idsOnce(1);
      await clean(step);

      // 폰에 남기지 못한 것(저장 공간)은 번호를 쓴 것이 아니에요: 같은 줄에서 바로 다시 눌러요. 이미 쓴 번호라는 답(action_used)이면 그 줄도
      // 이름을 다시 물어요(그대로 두면 같은 글만 되풀이돼요).
      await startShared();
      await page.evaluate(() => {
        const act = window.__fake.inv_act;
        const fails = [
          { code: 'storage', message: '폰에 저장하지 못했어요. 저장 공간을 확인해 주세요', retry_after_s: null },
          { code: 'action_used', message: '이름을 다시 넣고 처리해 주세요', retry_after_s: null },
        ];
        window.__fake.inv_act = (a) => (fails.length ? Promise.reject(fails.shift()) : act(a));
      });
      await sellMine();
      check(await seen(mine.getByText('폰에 저장하지 못했어요. 저장 공간을 확인해 주세요')) && (await nameBtn(mine).count()) === 0, '저장하지 못한 줄이 이름을 다시 물어요');
      await sellMine();
      check(await seen(mine.getByText('이름을 다시 넣고 처리해 주세요', { exact: true })) && await nameBtn(mine).isVisible() && (await mine.locator('button.act-do').count()) === 0, '이미 쓴 번호인데 같은 단추가 남았어요');
      await signIn(mine);
      await sellMine();
      check(await seen(mine.getByText('판매(개통) 2대 했어요')), '이름을 다시 넣어도 판매가 안 돼요');
      const [first, again, fresh] = await actCalls();
      check(first.action_id === again.action_id && fresh.action_id !== again.action_id, `일 번호: ${JSON.stringify([first, again, fresh].map((r) => r.action_id.slice(-2)))}`);
      await clean(step);

      // 이름을 넣고 알아보는 사이에 그 줄에서 [빼기]했으면, 뺀 폰이 든 채로 단추 달린 줄이 되지 않아요(LEFT-13).
      const pull = (c, number) => c.locator('.act-units li').filter({ hasText: number }).getByRole('button', { name: '빼기', exact: true });
      const PULLED = '방금 뺀 폰이 있어서 보내지 않았어요. 줄을 새로 그린 뒤 다시 눌러 주세요';
      await startShared(false);
      await nameBtn(other).waitFor();
      await hold('inv_look');
      await signIn(other);
      await page.waitForFunction(() => window.__calls.filter((c) => c.name === 'inv_look').length === 2);
      await pull(other, '0000002').click();
      await page.waitForFunction(() => window.__calls.filter((c) => c.name === 'inv_look').length === 3);
      await letOne('inv_look');
      check(await seen(other.getByText(PULLED)) && (await page.locator('#act-rows button.act-do').count()) === 0, `뺀 폰이 든 줄에 처리 단추가 생겼어요: ${await page.locator('#act-rows').textContent()}`);
      check(await nameBtn(other).isDisabled(), '[빼기]한 줄의 [이름 넣고 처리]가 줄을 새로 그리기 전에 눌려요');
      await letGo('inv_look');
      await page.getByText('다른 매장 재고·확인 대기 2대').waitFor();
      check(await nameBtn(other).isEnabled() && (await other.textContent()).includes('0000001') && !(await other.textContent()).includes('0000002'), `새로 그린 줄: ${await other.textContent()}`);
      // 이름을 넣어 둔 줄도 [빼기]하면 막혀요. 같이 받은 다른 줄이 번호를 먼저 써서 이름을 다시 묻게 돼도 줄을 새로 그릴 때까지 막혀 있어요.
      await startShared();
      await hold('inv_look');
      await pull(mine, '0000002').click();
      check(await mine.locator('button.act-do').evaluateAll((l) => l.length > 0 && l.every((b) => b.disabled)), '이름을 넣은 줄에서 [빼기]했는데 단추가 눌려요');
      await takeOver();
      check(await seen(other.getByText('우리 매장으로 옮기기 1대 했어요')), '[빼기]한 줄 옆의 다른 줄이 안 처리돼요');
      check(await nameBtn(mine).isDisabled(), '[빼기]한 줄이 새로 그리기 전에 이름을 물어요');
      await letGo('inv_look');
      await page.waitForFunction(() => document.getElementById('act-msg').hidden);
      check(!(await page.locator('#act-rows').textContent()).includes('0000002'), `뺀 폰이 새 줄에 있어요: ${await page.locator('#act-rows').textContent()}`);
      await idsOnce(1);
      await clean(step);
    }

    step = '23. 찍다가 꺼짐';
    await open('act-resume');
    await visible('inv-act');
    await page.locator('#act-rows article.act-row').first().waitFor();
    n = await names();
    check(n.includes('inv_act_attach') && !n.includes('inv_draft_attach'), `되살린 찍기가 다른 초안에 붙었어요: ${n}`);
    check(n.includes('plugin:boxscan|ack_result'), '붙인 찍기 결과를 받았다고 알리지 않았어요');
    check(await page.locator('#result').isHidden(), '0단계 결과 화면이 떴어요');
    await clean(step);

    step = '24. 보내기 대기의 일 줄';
    await open('outbox-actions');
    await visible('inv-home');
    await page.getByRole('button', { name: /^보내기 대기/ }).click();
    await visible('inv-outbox');
    await page.getByText('늦게 도착해서 다시 보내는 중이에요').waitFor();
    await page.getByText('앞의 일이 끝나면 보내요').waitFor();
    await page.getByText(`보내기 1대 → ${BAD}다산`).waitFor();
    const actCards = page.locator('#outbox-list article.row-card');
    // 화면 U4: 줄 시각은 그 일을 한 때(at), 둘째 줄은 모델.
    const saleCard = actCards.filter({ hasText: '판매(개통) 1대' });
    check((await saleCard.locator('.row-when').textContent()) === '12/16 14:30 · 김시험', `판매 줄 시각: ${await saleCard.locator('.row-when').textContent()}`);
    check((await saleCard.locator('.row-models').textContent()) === '갤럭시 A17 블랙 1', `판매 줄 모델: ${await saleCard.locator('.row-models').textContent()}`);
    const passedCard = actCards.filter({ hasText: '개통실로 넘겼어요' });
    check((await passedCard.count()) === 1 && (await passedCard.getAttribute('class')).includes('passed'), '넘긴 일이 회색 줄로 없어요');
    check((await passedCard.getByRole('button').count()) === 0, '넘긴 일에 단추가 있어요');
    const lateCard = actCards.filter({ hasText: '판매(개통) 2대' });
    await lateCard.getByRole('button', { name: '안 되는 번호 빼고 다시 보내기', exact: true }).waitFor();
    await lateCard.getByText(`0000001 · ${BAD}12/3 판매`).waitFor();
    await lateCard.getByRole('button', { name: '버리기', exact: true }).click();
    const lateConfirm = page.locator('#confirm-sheet');
    await lateConfirm.waitFor({ state: 'visible' });
    check(!(await page.locator('#confirm-text').textContent()).includes('개통실에도 이 기록이 남아 있어요'), '첫 물음에 개통실 기록 글이 있어요');
    await lateConfirm.getByRole('button', { name: '확인', exact: true }).click();
    await page.locator('#confirm-text[data-step="2"]').waitFor();
    check((await page.locator('#confirm-text').textContent()).includes('개통실에도 이 기록이 남아 있어요'), `늦은 판매 [버리기] 둘째 물음: ${await page.locator('#confirm-text').textContent()}`);
    await lateConfirm.getByRole('button', { name: '취소', exact: true }).click();
    await lateConfirm.waitFor({ state: 'hidden' });
    check((await count('inv_fix')) === 0, '취소했는데 버렸어요');
    await clean(step);

    step = '25. 받을 이동';
    await open('moves');
    await visible('inv-home');
    await button('받을 이동 1건').click();
    await visible('inv-moves');
    await page.getByText(`이동중 · ${BAD}다산 이시험 · 12/4 14:05`).waitFor();
    const moveCard = page.locator('#moves-list article.move-row').first();
    check((await moveCard.locator('.act-title').textContent()) === `${BAD}다산 → 창동 · 2대 · 0일째 · 이동`, `이동 제목: ${await moveCard.locator('.act-title').textContent()}`);
    await moveCard.locator('.act-title').click();
    await moveCard.getByText(`0000001 · ${BAD}갤럭시 A17 · 아직`).waitFor();
    await moveCard.getByRole('button', { name: '찍어서 받기', exact: true }).click();
    await visible('inv-act');
    await page.locator('#act-rows article.act-row').first().waitFor();
    n = await names();
    check(n.includes('inv_act_begin_scan') && n.indexOf('inv_incoming') < n.indexOf('inv_act_begin_scan'), `[찍어서 받기]가 찍기를 열지 않았어요: ${n}`);
    // 그 이동 번호로 맞춰 봐요: 2대 중 1대만 찍었어요(찍기는 0000001과 이동에 없는 아이폰)
    const moveSet = (await calls()).find((c) => c.name === 'inv_act_set');
    check(moveSet && moveSet.args.draft.expect && moveSet.args.draft.expect.move_id === '00000000-0000-4000-8000-0000000000b1' && moveSet.args.draft.units.length === 0,
      `[찍어서 받기]가 그 이동을 기억하지 않았어요: ${JSON.stringify(moveSet && moveSet.args)}`);
    const expectText = () => page.locator('#act-expect').textContent();
    check((await expectText()) === '이 이동 2대 중 찍음 1 · 안 찍힘 1', `이동 맞춰 보기 글: ${await expectText()}`);
    check(JSON.stringify(await page.locator('#act-expect-missing li').allTextContents()) === JSON.stringify(['0000002 · 모델 모름 · 아직']),
      `안 찍힌 번호: ${await page.locator('#act-expect-missing li').allTextContents()}`);
    // [받기] 뒤에는 받음·남음
    const moveIn = page.locator('#act-rows article.act-row[data-group="incoming_here"]');
    await moveIn.getByRole('button', { name: '받기', exact: true }).click();
    await page.locator('#confirm-sheet').getByRole('button', { name: '확인', exact: true }).click();
    await moveIn.getByText('받기 1대 했어요').waitFor();
    check((await expectText()) === '이 이동 2대 중 받음 1 · 남음 1', `받은 뒤 글: ${await expectText()}`);
    check(JSON.stringify(await page.locator('#act-expect-missing li').allTextContents()) === JSON.stringify([`0000001 · ${BAD}갤럭시 A17 · 아직`]),
      `받은 뒤 남은 번호: ${await page.locator('#act-expect-missing li').allTextContents()}`);
    await clean(step);
    // 다른 폰이 먼저 받은 번호는 '안 찍힘'이 아니라 처리 결과의 막힘 줄로 보여요
    await open('move-taken');
    await visible('inv-home');
    await button('받을 이동 1건').click();
    await page.locator('#moves-list article.move-row').first().getByRole('button', { name: '찍어서 받기', exact: true }).click();
    await visible('inv-act');
    const takenIn = page.locator('#act-rows article.act-row[data-group="incoming_here"]');
    await takenIn.getByRole('button', { name: '받기', exact: true }).click();
    await page.locator('#confirm-sheet').getByRole('button', { name: '확인', exact: true }).click();
    await takenIn.getByText('0000002 · 다른 폰이 먼저 받았어요').waitFor();
    check((await takenIn.locator('.act-result .error').textContent()) === '이미 받은 폰이 있어요', `막힘 글: ${await takenIn.locator('.act-result .error').textContent()}`);
    // 막힌 일은 [보내기 대기]에 남아 있다고 결과 칸에 한 줄(줄을 다시 그려도 잊지 않게, 전체 점검 U4-9).
    check((await takenIn.locator('.act-result').textContent()).includes('이 일은 보내지 못한 채 [보내기 대기]에 남아 있어요. 거기서 고치거나 버려 주세요'),
      `막힘 결과에 보내기 대기 줄이 없어요: ${await takenIn.locator('.act-result').textContent()}`);
    check(!(await page.locator('#act-expect-missing li').allTextContents()).some((t) => t.startsWith('0000002')), '먼저 받힌 번호가 안 찍힘에 남았어요');
    // 서버가 막은 받기는 받음이 아니라 보내기 대기예요(마지막 점검): '받음 1 · 남음 1'이 아니에요.
    check((await expectText()) === '이 이동 2대 중 받음 0 · 보내기 대기 1 · 남음 1', `막힌 받기 뒤 글: ${await expectText()}`);
    await clean(step);
    // 나눠 받기(전체 점검 U4-4): 찍은 것을 다 받았는데 그 이동에 남은 폰이 있으면 [남은 폰 찍기], 새 초안도 그 이동을 이어 맞춰 봐요.
    await open('moves');
    await visible('inv-home');
    await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '0000002' }]; });
    await button('받을 이동 1건').click();
    await page.locator('#moves-list article.move-row').first().getByRole('button', { name: '찍어서 받기', exact: true }).click();
    await visible('inv-act');
    const partIn = page.locator('#act-rows article.act-row[data-group="incoming_here"]');
    await partIn.getByRole('button', { name: '받기', exact: true }).click();
    await page.locator('#confirm-sheet').getByRole('button', { name: '확인', exact: true }).click();
    await partIn.getByText('받기 1대 했어요').waitFor();
    check((await expectText()) === '이 이동 2대 중 받음 1 · 남음 1', `나눠 받은 뒤 글: ${await expectText()}`);
    check((await page.locator('#btn-act-more').textContent()) === '남은 폰 찍기', `그 이동에 남은 폰이 있는데 주 단추: ${await page.locator('#btn-act-more').textContent()}`);
    await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '0000001' }]; });
    await page.locator('#btn-act-more').click();
    await page.waitForFunction(() => document.getElementById('btn-act-more').textContent === '더 찍기');
    const partSet = (await calls()).filter((c) => c.name === 'inv_act_set').pop();
    check(partSet && partSet.args.draft.expect && partSet.args.draft.expect.move_id === '00000000-0000-4000-8000-0000000000b1' && partSet.args.draft.units.length === 0,
      `[남은 폰 찍기]의 새 초안이 그 이동을 잊었어요: ${JSON.stringify(partSet && partSet.args.draft)}`);
    check(await page.locator('#act-expect-box').isVisible() && (await expectText()) === '이 이동 2대 중 받음 1 · 남음 1', `남은 폰을 찍은 뒤 글: ${await expectText()}`);
    await clean(step);

    step = '25b. 공용 폰의 [받을 이동]은 볼 사람의 이름을 물어 열어요';
    {
      // 공용 폰의 기기 열쇠에는 사람이 없어 서버가 이동을 보여 주지 않아요(APPCLIENT-1): 전에는 이름 넣을 곳 없이 '이름과 비밀번호를 넣어 주세요'만 보였어요.
      const personSheet = page.locator('#person-sheet');
      const asks = async (what) => {
        await personSheet.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
        check(await personSheet.isVisible(), `공용 폰의 ${what}이 이름을 묻지 않아요. 화면 글: '${await page.locator('#moves-msg').textContent()}'`);
        check((await personSheet.locator('.sheet-text').textContent()) === '받을 이동을 볼 사람의 이름과 비밀번호를 넣어 주세요', `시트 글: ${await personSheet.locator('.sheet-text').textContent()}`);
      };
      await open('moves-shared');
      await visible('inv-home');
      // [취소]와 뒤로 가기는 첫 화면 그대로예요(서버에 묻지 않아요). 띠의 단추도 같은 길이에요.
      await page.locator('#btn-moves').click();
      await asks('[받을 이동] 타일');
      await page.locator('#btn-person-cancel').click();
      await personSheet.waitFor({ state: 'hidden' });
      await page.locator('#btn-home-moves').click();
      await asks("'할 일' 띠의 [받을 이동]");
      await page.goBack();
      await personSheet.waitFor({ state: 'hidden' });
      await page.waitForTimeout(200);
      check(await page.locator('#inv-home').isVisible() && await page.locator('#inv-moves').isHidden() && (await count('inv_incoming')) === 0 && (await count('inv_login')) === 0,
        `이름을 넣지 않고 닫았는데 첫 화면이 아니거나 서버에 물었어요: ${await names()}`);
      // 앱이 일 번호를 못 만들면 말없이 멈추지 않고 첫 화면에 까닭을 보여요.
      await page.evaluate(() => {
        const real = window.__fake.inv_new_id;
        window.__fake.inv_new_id = () => {
          window.__fake.inv_new_id = real;
          return Promise.reject({ code: 'internal', message: '앱 안에서 문제가 생겼어요. 한 번 더 해 주세요', retry_after_s: null });
        };
      });
      await page.locator('#btn-moves').click();
      await page.waitForTimeout(200);
      check(await page.locator('#home-msg').isVisible() && (await page.locator('#home-msg').textContent()) === '앱 안에서 문제가 생겼어요. 한 번 더 해 주세요', `일 번호를 못 받은 뒤 첫 화면의 글: '${await page.locator('#home-msg').textContent()}'`);
      // 이름을 넣으면 그 번호의 열쇠로 물어 목록이 그려져요.
      await page.locator('#btn-moves').click();
      await asks('[받을 이동] 타일');
      await personSheet.getByLabel('이름', { exact: true }).fill('김시험');
      await personSheet.getByLabel('비밀번호', { exact: true }).fill('0420');
      await personSheet.getByRole('button', { name: '확인', exact: true }).click();
      await visible('inv-moves');
      await page.locator('#moves-list article.move-row').first().waitFor();
      check(await page.locator('#moves-msg').isHidden(), `목록 위에 글이 남았어요: ${await page.locator('#moves-msg').textContent()}`);
      const asked = (await calls()).filter((c) => c.name === 'inv_login' || c.name === 'inv_incoming');
      check(asked.length === 2 && !!asked[0].args.batchId && asked[1].args.actionId === asked[0].args.batchId, `로그인한 번호와 물은 번호가 달라요: ${JSON.stringify(asked.map((c) => [c.name, Object.keys(c.args || {})]))}`);
      // [찍어서 받기]는 그 이동과 맞춰 보며 찍어요(줄마다 이름을 넣는 것은 [찍어서 처리]와 같아요).
      await page.locator('#moves-list article.move-row').first().getByRole('button', { name: '찍어서 받기', exact: true }).click();
      await visible('inv-act');
      await page.locator('#act-rows article.act-row').first().waitFor();
      check(await page.locator('#act-expect-box').isVisible(), '[찍어서 받기]가 그 이동을 맞춰 보지 않아요');
      await clean(step);
      // 로그인 답이 늦어 시트를 닫고 다시 열면: 새 시트의 [확인]이 눌리고, 늦게 온 앞 답이 새 시트를 닫거나 적던 것을 지우지 않아요.
      await open('moves-shared');
      await visible('inv-home');
      await page.evaluate(() => {
        const real = window.__fake.inv_login;
        let first = true;
        window.__fake.inv_login = (a) => {
          if (!first) return real(a);
          first = false;
          return new Promise((r) => { setTimeout(() => { r(real(a)); window.__lateLogin = true; }, 1200); });
        };
      });
      const personFill = async () => {
        await personSheet.getByLabel('이름', { exact: true }).fill('김시험');
        await personSheet.getByLabel('비밀번호', { exact: true }).fill('0420');
      };
      await page.locator('#btn-moves').click();
      await asks('[받을 이동] 타일');
      await personFill();
      await page.locator('#btn-person-ok').click();
      await page.goBack();
      await personSheet.waitFor({ state: 'hidden' });
      await page.locator('#btn-moves').click();
      await asks('다시 누른 [받을 이동] 타일');
      check(await page.locator('#btn-person-ok').isEnabled(), '다시 연 시트의 [확인]이 눌리지 않아요');
      await personFill();
      await page.waitForFunction(() => window.__lateLogin === true);
      await page.waitForTimeout(150);
      check(await personSheet.isVisible() && (await page.locator('#person-pin').inputValue()) === '0420', '늦게 온 앞 로그인의 답이 새로 연 시트를 닫거나 적던 비밀번호를 지웠어요');
      await page.locator('#btn-person-ok').click();
      await visible('inv-moves');
      await page.locator('#moves-list article.move-row').first().waitFor();
      const lateIds = (await calls()).filter((c) => c.name === 'inv_login' || c.name === 'inv_incoming').map((c) => c.args.batchId || c.args.actionId);
      check(lateIds.length === 3 && lateIds[0] !== lateIds[1] && lateIds[1] === lateIds[2], `새로 넣은 이름이 아닌 번호로 물었어요: ${lateIds.map((x) => lateIds.indexOf(x))}`);
      await clean(step);
      // 개인 폰은 전처럼 묻지 않고 바로 열어요.
      await open('moves');
      await visible('inv-home');
      await page.locator('#btn-moves').click();
      await page.locator('#moves-list article.move-row').first().waitFor();
      const own = (await calls()).filter((c) => c.name === 'inv_incoming' || c.name === 'inv_login');
      check(own.length === 1 && own[0].args && own[0].args.actionId === null && await personSheet.isHidden(), `개인 폰의 [받을 이동]: ${JSON.stringify(own)}`);
      await clean(step);
    }

    step = '25c. 근무 매장을 모르면 [받을 이동]을 열 때 오늘 근무를 한 번 새로 물어요(FLOWALL-1)';
    {
      // 출근 전에 앱을 켠 사람: 서버의 받을 이동은 저장된 오늘 근무만 봐서, 출근을 찍은 뒤에도 10분 동안 비어 있었어요.
      await open('moves');
      await visible('inv-home');
      await page.evaluate(() => {
        const incoming = window.__fake.inv_incoming;
        const me = window.__fake.inv_me;
        const none = { place: null, note: '근무 매장을 몰라서 받을 이동을 못 찾았어요. 출근을 찍었는지 확인해 주세요', moves: [] };
        let known = false;
        window.__fake.inv_me = () => {
          known = window.__clockedIn === true;
          return me();
        };
        window.__fake.inv_incoming = (a) => (known ? incoming(a) : none);
      });
      const openIncoming = async (seen) => {
        const from = (await calls()).length;
        await page.locator('#btn-moves').click();
        await seen.waitFor();
        await page.waitForFunction(() => document.getElementById('moves-msg').hidden);
        return (await names()).slice(from).filter((x) => x === 'inv_me' || x === 'inv_incoming').join(' ');
      };
      const goHome = async () => {
        await page.locator('#inv-moves .back').click();
        await visible('inv-home');
      };
      const noPlace = page.locator('#moves-note').getByText('근무 매장을 몰라서 받을 이동을 못 찾았어요. 출근을 찍었는지 확인해 주세요');
      const row = page.locator('#moves-list article.move-row').first();
      let asked = await openIncoming(noPlace);
      check(asked === 'inv_incoming inv_me inv_incoming', `출근 전에 연 [받을 이동]이 물은 차례: ${asked}`);
      await goHome();
      await page.evaluate(() => { window.__clockedIn = true; });
      asked = await openIncoming(row);
      check(asked === 'inv_incoming inv_me inv_incoming' && await page.locator('#moves-note').isHidden(), `출근한 뒤 연 [받을 이동]이 물은 차례: ${asked}`);
      await goHome();
      asked = await openIncoming(row);
      check(asked === 'inv_incoming', `근무 매장을 아는데 근무를 또 물었어요: ${asked}`);
      await clean(step);
    }

    step = '26. 모델 찾기';
    await open('home');
    await visible('inv-home');
    await button('모델 찾기').click();
    await visible('inv-stock');
    await page.locator('#stock-q').fill('7');
    await button('찾기').click();
    await page.getByText('두 글자에서 40글자까지 넣어 주세요').waitFor();
    await page.locator('#stock-q').fill('17');
    await page.locator('#stock-q').press('Enter');
    await page.getByText(`${BAD}아이폰 17 블랙 256GB`).waitFor();
    check(await page.locator('#stock-msg').isHidden(), '찾은 뒤에도 글자 수 글이 남았어요');
    const stockLines = await page.locator('#stock-list article.stock-row').allTextContents();
    check(stockLines.length === 2 && stockLines[0].includes('창동 3(+1) · 다산 1') && stockLines[0].includes('고객분출 1'), `모델 찾기 줄: ${JSON.stringify(stockLines)}`);
    await page.getByText('50줄까지만 보여요. 더 자세히 넣어 주세요').waitFor();
    const stockQs = (await calls()).filter((c) => c.name === 'inv_stock').map((c) => c.args.q);
    check(JSON.stringify(stockQs) === '["7","17"]', `찾은 글: ${stockQs}`);
    await clean(step);

    step = '26b. 모델 찾기 · 번호 찾기: 늦게 온 앞 답이 새로 찾은 것을 덮지 않아요(HANDAPP-11)';
    {
      // newest_search_wins: 앞에 찾은 말의 답이 1.5초 뒤, 새로 찾은 말의 답이 0.1초 뒤에 와요. 늘 마지막에 찾은 말의 줄만 보여요.
      await open('home');
      await visible('inv-home');
      await page.evaluate(() => {
        const stock = window.__fake.inv_stock;
        const later = (ms, v) => new Promise((ok) => setTimeout(() => ok(v), ms));
        window.__fake.inv_stock = (a) => (a.q === '폴드9' ? later(1500, { place: null, rows: [] })
          : a.q === '없는말' ? { place: null, rows: [] }
            : a.q === '막힌말' ? Promise.reject({ code: 'offline', message: '서버에 닿지 않아요', retry_after_s: null })
              : a.q === 'S26 울트라' ? later(100, { place: null, rows: [{ title: 'S26 울트라 256GB', places: '창동 3', extra: null }] }) : stock(a));
      });
      await button('모델 찾기').click();
      await visible('inv-stock');
      const stockBox = page.locator('#stock-q');
      const stockSaid = () => page.locator('#stock-list').textContent();
      await stockBox.fill('폴드9');
      await button('찾기').click();
      await stockBox.fill('S26 울트라');
      await button('찾기').click();
      await page.waitForTimeout(2000);
      check((await stockSaid()) === 'S26 울트라 256GB창동 3' && await page.locator('#stock-msg').isHidden(),
        `'S26 울트라'를 찾았는데 늦게 온 '폴드9'의 답이 보여요: '${await stockSaid()}'`);
      // 못 찾은 글에는 찾은 말이 같이 나와요. 다시 찾다가 실패하면 앞 말의 줄이 남지 않아요.
      await stockBox.fill('없는말');
      await stockBox.press('Enter');
      await page.waitForTimeout(150);
      check((await stockSaid()) === "'없는말' - 찾은 모델이 없어요.", `못 찾은 글: '${await stockSaid()}'`);
      // 띄어 쓰지 않은 긴 말(40글자)이어도 화면이 옆으로 밀리지 않아요.
      const vpStock = page.viewportSize();
      await page.setViewportSize({ width: 360, height: 640 });
      await page.evaluate(() => { window.__fake.inv_stock = ((real) => (a) => (a.q.startsWith('WW') ? { place: null, rows: [] } : real(a)))(window.__fake.inv_stock); });
      await stockBox.fill('W'.repeat(40));
      await stockBox.press('Enter');
      await page.waitForTimeout(150);
      check((await page.evaluate(() => document.documentElement.scrollWidth)) <= 360 && (await stockSaid()).startsWith("'WWW"),
        `못 찾은 긴 말이 화면을 옆으로 밀어요: ${await page.evaluate(() => document.documentElement.scrollWidth)}px`);
      await page.setViewportSize(vpStock);
      await stockBox.fill('막힌말');
      await button('찾기').click();
      await page.getByText('서버에 닿지 않아요').waitFor();
      check((await stockSaid()) === '', `찾기에 실패했는데 앞에 찾은 줄이 남았어요: '${await stockSaid()}'`);
      // 화면을 나갔다 다시 열면 앞에 찾던 답은 버려요.
      await stockBox.fill('폴드9');
      await button('찾기').click();
      await page.locator('#inv-stock .back').click();
      await visible('inv-home');
      await button('모델 찾기').click();
      await page.waitForTimeout(1800);
      check((await stockSaid()) === '' && await page.locator('#stock-msg').isHidden(), `다시 연 모델 찾기에 앞에 찾던 답이 나왔어요: '${await stockSaid()}'`);
      await page.locator('#inv-stock .back').click();
      await visible('inv-home');
      // 번호 찾기도 같아요.
      await page.evaluate(() => {
        const look = window.__fake.inv_lookup;
        window.__fake.inv_lookup = (a) => new Promise((ok) => setTimeout(() => ok(look(a)), a.inputs[0] === '0000001' ? 1500 : 100));
      });
      await button('번호 찾기').click();
      await visible('inv-lookup');
      const heads = () => page.locator('#lookup-results h2').allTextContents();
      await page.locator('#lookup-text').fill('0000001');
      await page.locator('#btn-lookup-go').click();
      await page.locator('#lookup-text').fill('0000002');
      await page.locator('#btn-lookup-go').click();
      await page.waitForTimeout(2000);
      check(JSON.stringify(await heads()) === '["0000002"]', `0000002를 찾았는데 늦게 온 앞 번호의 답이 보여요: ${JSON.stringify(await heads())}`);
      await page.locator('#lookup-text').fill('0000001');
      await page.locator('#btn-lookup-go').click();
      await page.locator('#inv-lookup .back').click();
      await visible('inv-home');
      await button('번호 찾기').click();
      await page.waitForTimeout(1800);
      check((await heads()).length === 0 && await page.locator('#lookup-msg').isHidden(), `다시 연 번호 찾기에 앞에 찾던 답이 나왔어요: ${JSON.stringify(await heads())}`);
      await clean(step);
    }

    step = '26c. 번호 찾기: 한 줄에 쉼표나 빈칸으로 붙은 번호도 하나씩 찾아요(TEXT-8)';
    {
      await open('home');
      await visible('inv-home');
      await button('번호 찾기').click();
      await visible('inv-lookup');
      const lookHeads = page.locator('#lookup-results h2');
      for (const [text, want] of [
        ['0000001, 0000002', ['0000001', '0000002']],
        ['TESTSN0001 0000003', ['TESTSN0001', '0000003']],
        ['000 0004', ['0000004']],
        ['0000005\n0000006', ['0000005', '0000006']],
      ]) {
        await page.locator('#lookup-text').fill(text);
        await button('찾기').click();
        await lookHeads.filter({ hasText: want[want.length - 1] }).waitFor({ timeout: 3000 }).catch(() => {});
        const askedNow = (await calls()).filter((c) => c.name === 'inv_lookup').pop();
        check(JSON.stringify(askedNow && askedNow.args.inputs) === JSON.stringify(want) && JSON.stringify(await lookHeads.allTextContents()) === JSON.stringify(want),
          `'${text}'로 찾은 번호: ${JSON.stringify(askedNow && askedNow.args.inputs)} · 답 ${JSON.stringify(await lookHeads.allTextContents())}`);
      }
      // 번호 곁의 금액은 찾지 않고, 뺐다고 말해요.
      await page.locator('#lookup-text').fill('0000001 1250000');
      await button('찾기').click();
      await page.locator('#lookup-msg').filter({ hasText: '1개는 뺐어요' }).waitFor({ timeout: 3000 }).catch(() => {});
      const bareAsk = (await calls()).filter((c) => c.name === 'inv_lookup').pop().args.inputs;
      check(JSON.stringify(bareAsk) === '["0000001"]' && /1개는 뺐어요/.test(await page.locator('#lookup-msg').textContent()), `번호 곁의 금액: ${JSON.stringify(bareAsk)} · ${await page.locator('#lookup-msg').textContent()}`);
      const asksBefore = await count('inv_lookup');
      await page.locator('#lookup-text').fill(' , \n');
      await button('찾기').click();
      await page.getByText('찾을 번호를 넣어 주세요', { exact: true }).waitFor();
      check((await count('inv_lookup')) === asksBefore, '번호가 없는데 서버에 물었어요');
      // 손님 줄을 잘못 붙여도 이름 · 전화 · 주민번호는 서버로 안 가요. 몇 개를 뺐는지 결과 위에 말해요.
      const lookMsg = page.locator('#lookup-msg');
      await page.locator('#lookup-text').fill('김가상\n010-1234-5678\n900101-1234567');
      await button('찾기').click();
      await lookMsg.getByText('폰 번호가 없어요. 주민번호처럼 보여서 1개는 뺐어요. 폰 번호면 뒤의 일곱 자리만 넣어 주세요', { exact: true }).waitFor({ timeout: 3000 }).catch(() => {});
      check((await count('inv_lookup')) === asksBefore && (await lookMsg.textContent()) === '폰 번호가 없어요. 주민번호처럼 보여서 1개는 뺐어요. 폰 번호면 뒤의 일곱 자리만 넣어 주세요', `손님 글만 넣었을 때: ${await lookMsg.textContent()}`);
      // 앞뒤를 띄우거나 빗금으로 나눠 적은 주민번호도 뒷자리가 안 나가요.
      for (const text of ['김가상 900101 - 1234567', '김가상\n900101/1234567', '900101  1234567', '앞자리 900101 뒷자리 1234567']) {
        await page.locator('#lookup-text').fill(text);
        await button('찾기').click();
        check((await count('inv_lookup')) === asksBefore && /^폰 번호가 없어요\. .*[1-9]개는 뺐어요/.test(await lookMsg.textContent()), `'${text}'를 찾으면: ${await lookMsg.textContent()} · 서버에 물은 수 ${(await count('inv_lookup')) - asksBefore}`);
      }
      await page.locator('#lookup-text').fill('김가상\n010-1234-5678\n900101-1234567\n1234567');
      await button('찾기').click();
      await lookHeads.filter({ hasText: '1234567' }).first().waitFor({ timeout: 3000 }).catch(() => {});
      check(JSON.stringify((await calls()).filter((c) => c.name === 'inv_lookup').pop().args.inputs) === '["1234567"]' && (await lookMsg.textContent()) === '주민번호처럼 보여서 1개는 뺐어요. 폰 번호면 뒤의 일곱 자리만 넣어 주세요',
        `손님 줄과 같이 찾은 번호: ${JSON.stringify((await calls()).filter((c) => c.name === 'inv_lookup').pop().args.inputs)} · ${await lookMsg.textContent()}`);
      check(!(await lookMsg.evaluate((e) => e.matches('.error, .msg-error'))), '번호를 찾았는데 알림이 오류처럼 빨개요');
      await clean(step);
    }

    step = '27. 재고조사';
    await open('home');
    await visible('inv-home');
    const homeIds = await page.locator('#inv-home button').evaluateAll((bs) => bs.map((b) => b.id));
    const at = (id) => homeIds.indexOf(id);
    check(at('btn-moves') !== -1 && at('btn-moves') < at('btn-stocktake') && at('btn-stocktake') < at('btn-stock'), `첫 화면 단추 차례: ${homeIds}`);
    await button('재고조사').click();
    await visible('inv-stocktake');
    check((await page.locator('#stocktake-place').inputValue()) === '3', '위치 기본이 근무 매장(창동)이 아니에요');
    check((await page.locator('#stocktake-supplier').inputValue()) === '', '거래처 기본이 전체가 아니에요');
    await page.locator('#inv-stocktake').getByRole('button', { name: '찍기', exact: true }).click();
    await page.getByText('찍은 수 2').waitFor();
    n = await names();
    const s1 = n.indexOf('inv_stocktake_new');
    const s2 = n.indexOf('inv_stocktake_begin_scan');
    const s3 = n.indexOf('plugin:boxscan|scan_live');
    const s4 = n.indexOf('inv_stocktake_attach');
    check(s1 !== -1 && s1 < s2 && s2 < s3 && s3 < s4 && n.includes('plugin:boxscan|ack_result'), `조사 찍기 부름 차례: ${n}`);
    const stNew = (await calls()).find((c) => c.name === 'inv_stocktake_new');
    check(stNew.args.placeId === 3 && stNew.args.supplierId === null, `조사 만들기: ${JSON.stringify(stNew.args)}`);
    check(await page.locator('#inv-stocktake').getByRole('button', { name: '더 찍기', exact: true }).isVisible(), '찍은 뒤에 [더 찍기]가 없어요');
    // APPSTOCK-9: 찍은 뒤에도 위치·거래처를 다시 고를 수 있어요. 고르면 초안의 그 두 칸만 바뀌고 찍은 번호는 그대로예요.
    check(await page.locator('#stocktake-place').isEnabled() && await page.locator('#stocktake-supplier').isEnabled(), '조사 중에 위치·거래처를 다시 고를 수 없어요');
    await page.locator('#stocktake-place').selectOption('1');
    await page.locator('#stocktake-msg').getByText('위치·거래처를 바꿨어요. 찍은 번호는 그대로예요').waitFor();
    const stSet = (await calls()).filter((c) => c.name === 'inv_stocktake_set_place');
    check(stSet.length === 1 && stSet[0].args.placeId === 1 && stSet[0].args.supplierId === null, `위치 바꾸기 부름: ${JSON.stringify(stSet.map((c) => c.args))}`);
    check((await page.locator('#stocktake-count').textContent()) === '찍은 수 2' && (await page.locator('#stocktake-place').inputValue()) === '1',
      `위치를 바꾼 뒤 찍은 수·위치: ${await page.locator('#stocktake-count').textContent()} · ${await page.locator('#stocktake-place').inputValue()}`);
    check(await page.evaluate(() => window.__fakeState.stocktake.place_id === 1 && window.__fakeState.stocktake.units.length === 2), '위치를 바꾸자 초안의 찍은 번호가 달라졌어요');
    check((await count('inv_stocktake_new')) === 1 && (await count('inv_stocktake_drop')) === 0, '위치를 바꾸는데 조사를 새로 만들거나 버렸어요');
    // 빈 '위치를 골라 주세요'는 근무 매장을 아는 폰에는 없어요. 다시 창동으로 돌려놓아요.
    check((await page.locator('#stocktake-place option').allTextContents()).join('|') === '본점|창동', `위치 고르기: ${await page.locator('#stocktake-place option').allTextContents()}`);
    await page.locator('#stocktake-place').selectOption('3');
    await page.waitForFunction(() => window.__fakeState.stocktake.place_id === 3);
    const roundText = () => page.locator('#stocktake-round').textContent();
    check((await roundText()) === '새로 2 · 이미 찍음 0', `첫 찍기 수: ${await roundText()}`);
    // 두 번째 찍기(겹치는 번호 하나 + 새 번호 하나): 이번 찍기의 새로·이미 찍음, 모델별 목록
    await page.evaluate(() => {
      window.__fakeState.nextScan = [
        { number: '0000001', label: { model: '갤럭시 A17', colour: '블랙', capacity: '128GB', key: 'SM-A175NZKA' } },
        { brand: '아이폰', number: 'TESTSN0005', source: '직접', raw: null, format: null, code: null },
      ];
    });
    await page.locator('#inv-stocktake').getByRole('button', { name: '더 찍기', exact: true }).click();
    await page.getByText('찍은 수 3').waitFor();
    check((await roundText()) === '새로 1 · 이미 찍음 1', `두 번째 찍기 수: ${await roundText()}`);
    const stModels = async () => page.locator('#stocktake-list .stocktake-model').evaluateAll((as) => as.map((a) => [
      a.querySelector('.title').textContent, [...a.querySelectorAll('li .num')].map((x) => x.textContent)]));
    check(JSON.stringify(await stModels()) === JSON.stringify([['갤럭시 A17 블랙 128GB 1', ['0000001']], ['모델 모름 2', ['TESTSN0001', 'TESTSN0005']]]),
      `모델별 목록: ${JSON.stringify(await stModels())}`);
    // typed_numbers_are_tagged(APPSTOCK-2): 박스를 찍지 않고 [직접 넣기]로 친 번호에는 '손입력'이 붙어요(찍은 번호에는 없어요).
    const typedMarks = () => page.locator('#stocktake-list li').evaluateAll((ls) => ls.map((l) => [
      l.querySelector('.num').textContent, l.querySelector('.typed-mark') ? l.querySelector('.typed-mark').textContent : '']));
    check(JSON.stringify(await typedMarks()) === JSON.stringify([['0000001', ''], ['TESTSN0001', '손입력'], ['TESTSN0005', '손입력']]),
      `손입력 표시: ${JSON.stringify(await typedMarks())}`);
    // 손으로 넣었던 번호를 나중에 진짜로 찍으면 표시가 없어져요.
    await page.evaluate(() => {
      window.__fakeState.nextScan = [{ brand: '아이폰', number: 'TESTSN0001', source: '자동', raw: 'TESTSN0001', format: 'CODE_128', code: null }];
    });
    await page.locator('#inv-stocktake').getByRole('button', { name: '더 찍기', exact: true }).click();
    await page.locator('#stocktake-round').getByText('새로 0 · 이미 찍음 1').waitFor();
    check(JSON.stringify(await typedMarks()) === JSON.stringify([['0000001', ''], ['TESTSN0001', ''], ['TESTSN0005', '손입력']]),
      `다시 찍은 뒤 손입력 표시: ${JSON.stringify(await typedMarks())}`);
    await shot('stocktake');
    // [빼기]로 한 대를 빼면 수가 줄어요
    await page.locator('#stocktake-list li').filter({ hasText: 'TESTSN0005' }).getByRole('button', { name: '빼기', exact: true }).click();
    await page.getByText('찍은 수 2').waitFor();
    const stRemove = (await calls()).filter((c) => c.name === 'inv_stocktake_remove');
    check(stRemove.length === 1 && stRemove[0].args.brand === 'apple' && stRemove[0].args.number === 'TESTSN0005', `[빼기] 부름: ${JSON.stringify(stRemove)}`);
    check(JSON.stringify(await stModels()) === JSON.stringify([['갤럭시 A17 블랙 128GB 1', ['0000001']], ['모델 모름 1', ['TESTSN0001']]]),
      `뺀 뒤 모델별 목록: ${JSON.stringify(await stModels())}`);
    await button('끝내기').click();
    const stConfirm = page.locator('#confirm-sheet');
    await stConfirm.waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === '창동 · 찍은 2대로 재고조사를 끝낼까요?', `끝내기 확인 글: ${await page.locator('#confirm-text').textContent()}`);
    await stConfirm.getByRole('button', { name: '확인', exact: true }).click();
    await page.getByText('기록 190대 중 찍힘 183 · 없는 것 7 · 남는 것 2').waitFor();
    await page.getByText(`${BAD}창동 재고조사 · 12/4 14:05`).waitFor();
    await page.getByText('확인 대기 찍힘 4 · 안 찍힘 1').waitFor();
    await page.getByText('조사 중에 바뀐 폰 1대(찍기를 시작한 뒤 판매·이동됨)').waitFor();
    await page.getByText(`0000009 · ${BAD}갤럭시 A17 그레이 128GB · 재고 · 입고 12/1`).waitFor();
    await page.getByText('고객분출은 매장에 없어도 돼요').waitFor();
    check((await page.locator('#stocktake-result article.stocktake-group').count()) === 3, '결과 묶음 수가 달라요');
    check(await page.locator('#stocktake-count').isHidden(), '끝낸 뒤에도 찍은 수가 보여요');
    check((await page.locator('#stocktake-list .stocktake-model').count()) === 0 && await page.locator('#stocktake-round').isHidden(), '끝낸 뒤에도 찍은 목록이 보여요');
    // 없는 것은 모델 순(모델 모름은 맨 뒤)
    const missLines = await page.locator('#stocktake-result article.stocktake-group[data-kind="missing"] li').allTextContents();
    check(JSON.stringify(missLines) === JSON.stringify([`0000009 · ${BAD}갤럭시 A17 그레이 128GB · 재고 · 입고 12/1`, '0000008 · 모델 모름 · 재고']), `없는 것 차례: ${JSON.stringify(missLines)}`);
    // [없는 것 다시 찾기]: 한 대 찍기 → 그 줄 '찾음', 나머지 '아직'. [찾은 것 알리기] → '알렸어요'
    await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '0000009' }]; });
    await button('없는 것 다시 찾기').click();
    const refindRow = (state) => page.locator(`#refind-list li[data-state="${state}"]`);
    await refindRow('found').first().waitFor();
    n = await names();
    const r1 = n.lastIndexOf('inv_stocktake_refind_begin');
    check(r1 !== -1 && r1 < n.lastIndexOf('plugin:boxscan|scan_live') && n.lastIndexOf('plugin:boxscan|scan_live') < n.lastIndexOf('inv_stocktake_refind_attach'), `다시 찾기 부름 차례: ${n}`);
    check((await refindRow('found').count()) === 1 && (await refindRow('found').textContent()).includes('0000009') && (await refindRow('found').locator('.refind-mark').textContent()) === '찾음',
      `찾음 줄: ${await refindRow('found').allTextContents()}`);
    check((await refindRow('still').count()) === 1 && (await refindRow('still').textContent()).includes('0000008') && (await refindRow('still').locator('.refind-mark').textContent()) === '아직',
      `아직 줄: ${await refindRow('still').allTextContents()}`);
    await shot('stocktake-refind');
    await button('찾은 것 알리기').click();
    await page.locator('#refind-msg').getByText('알렸어요(1대)').waitFor();
    check((await refindRow('found').locator('.refind-mark').textContent()) === '찾음 · 알림', `알린 뒤 표시: ${await refindRow('found').locator('.refind-mark').textContent()}`);
    check((await page.locator('#btn-found-send').count()) === 0 || await page.locator('#btn-found-send').isHidden(), '다 알린 뒤에도 [찾은 것 알리기]가 보여요');
    await button('남는 것 처리').click();
    await visible('inv-act');
    const actSets = (await calls()).filter((c) => c.name === 'inv_act_set');
    const lastSet = actSets[actSets.length - 1];
    check(lastSet && JSON.stringify(lastSet.args.draft.units) === JSON.stringify([{ brand: 'apple', number: 'TESTSN0002' }]), `남는 것 처리 번호: ${JSON.stringify(lastSet)}`);
    await clean(step);

    step = '27c. 공용 폰의 [찾은 것 알리기] · 다시 찾다가 꺼짐';
    await open('shared-found');
    await visible('inv-home');
    await button('재고조사').click();
    await visible('inv-stocktake');
    await page.locator('#refind-list li[data-state="found"]').first().waitFor();
    await button('찾은 것 알리기').click();
    const foundSheet = page.locator('#person-sheet');
    await foundSheet.waitFor({ state: 'visible' });
    check((await foundSheet.locator('.sheet-text').textContent()) === '찾은 폰을 알릴 사람의 이름과 비밀번호를 넣어 주세요', `찾음 이름표 글: ${await foundSheet.locator('.sheet-text').textContent()}`);
    await foundSheet.getByLabel('이름', { exact: true }).fill('김시험');
    await foundSheet.getByLabel('비밀번호', { exact: true }).fill('0420');
    await foundSheet.getByRole('button', { name: '확인', exact: true }).click();
    await page.locator('#refind-msg').getByText('알렸어요(1대)').waitFor();
    const foundCalls = await calls();
    const foundLogin = foundCalls.filter((c) => c.name === 'inv_login').pop();
    check(foundLogin && foundLogin.args.batchId === '00000000-0000-4000-8000-0000000000c1', `찾음 이름표의 batchId가 조사 번호가 아니에요: ${JSON.stringify(foundLogin && foundLogin.args)}`);
    check(foundCalls.filter((c) => c.name === 'inv_stocktake_found_send').length === 2, '이름을 받은 뒤 다시 보내지 않았어요');
    // APPSTOCK-9: 근무 매장도 소속 매장도 없는 폰(공용 폰)은 목록의 첫 매장이 저절로 골라지지 않아요. 위치를 골라야 찍어요.
    check((await page.locator('#stocktake-place').inputValue()) === '' && (await page.locator('#stocktake-place option').first().textContent()) === '위치를 골라 주세요',
      `근무 매장이 없는데 위치가 '${await page.locator('#stocktake-place').inputValue()}'로 골라져 있어요`);
    await page.locator('#inv-stocktake').getByRole('button', { name: '찍기', exact: true }).click();
    await page.locator('#stocktake-msg').getByText('위치를 골라 주세요').waitFor({ timeout: 3000 }).catch(() => {});
    check((await page.locator('#stocktake-msg').textContent()) === '위치를 골라 주세요' && (await count('inv_stocktake_new')) === 0, '위치를 고르지 않았는데 새 조사를 시작했어요');
    await page.locator('#stocktake-place').selectOption('3');
    await page.locator('#inv-stocktake').getByRole('button', { name: '찍기', exact: true }).click();
    await page.getByText('찍은 수 2').waitFor();
    const sharedNew = (await calls()).filter((c) => c.name === 'inv_stocktake_new');
    check(sharedNew.length === 1 && sharedNew[0].args.placeId === 3, `고른 위치로 조사를 만들지 않았어요: ${JSON.stringify(sharedNew.map((c) => c.args))}`);
    await clean(step);
    await open('refind-resume');
    await visible('inv-stocktake');
    await page.locator('#refind-list li[data-state="found"]').first().waitFor();
    n = await names();
    check(n.includes('inv_stocktake_refind_attach') && !n.includes('inv_stocktake_attach') && !n.includes('inv_act_attach') && n.includes('plugin:boxscan|ack_result'),
      `다시 찾다가 꺼진 찍기를 붙이지 않았어요: ${n}`);
    check((await page.locator('#refind-list li[data-state="found"]').textContent()).includes('0000009'), '되살린 찍기가 찾음 줄에 없어요');
    // 알리지 않은 '찾음'이 있는데 새 조사를 시작하면 먼저 물어요: 새 조사를 끝내면 그 표시가 지워져요(전체 점검 U4-2).
    const stNews = await count('inv_stocktake_new');
    const foundAsk = page.locator('#confirm-sheet');
    await page.locator('#inv-stocktake').getByRole('button', { name: '찍기', exact: true }).click();
    await foundAsk.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
    const askText = (await foundAsk.isVisible()) ? await page.locator('#confirm-text').textContent() : '';
    check(askText === '지난 재고조사에서 찾은 폰 1대를 아직 알리지 않았어요. 새 조사를 끝내면 그 표시가 지워져요. 먼저 알릴까요?', `알리지 않은 찾음이 있는데 물음 글이 '${askText}'예요`);
    if (await foundAsk.isVisible()) await foundAsk.getByRole('button', { name: '먼저 알리기', exact: true }).click();
    await page.locator('#refind-msg').getByText('알렸어요(1대)').waitFor({ timeout: 3000 }).catch(() => {});
    check((await count('inv_stocktake_new')) === stNews, '알리지 않은 찾음이 있는데 새 조사를 시작했어요');
    check((await count('inv_stocktake_found_send')) === 1 && (await page.locator('#refind-msg').count()) === 1 && (await page.locator('#refind-msg').textContent()) === '알렸어요(1대)',
      '[먼저 알리기]가 찾은 것을 알리지 않았어요');
    check((await page.locator('#btn-confirm-ok').textContent()) === '확인' && (await page.locator('#btn-confirm-cancel').textContent()) === '취소', '물음 단추 글이 원래대로 돌아오지 않았어요');
    // 다 알렸으면 묻지 않고 새 조사를 시작해요.
    await page.locator('#inv-stocktake').getByRole('button', { name: '찍기', exact: true }).click();
    await page.getByText('찍은 수 2').waitFor();
    check((await count('inv_stocktake_new')) === stNews + 1, '다 알렸는데 새 조사를 시작하지 않았어요');
    await clean(step);

    step = '27b. 재고조사를 찍다가 꺼짐 · 버리기';
    await open('stocktake-resume');
    await visible('inv-stocktake');
    await page.getByText('찍은 수 2').waitFor();
    n = await names();
    check(n.includes('inv_stocktake_attach') && !n.includes('inv_act_attach') && !n.includes('inv_draft_attach'), `되살린 찍기가 다른 초안에 붙었어요: ${n}`);
    check(n.includes('plugin:boxscan|ack_result'), '붙인 찍기 결과를 받았다고 알리지 않았어요');
    await button('버리기').click();
    await stConfirm.waitFor({ state: 'visible' });
    for (const stepNo of ['1', '2']) {
      check((await page.locator('#confirm-text').getAttribute('data-step')) === stepNo, `[버리기] ${stepNo}번째 확인이 아니에요`);
      await stConfirm.getByRole('button', { name: '확인', exact: true }).click();
      if (stepNo === '1') await page.locator('#confirm-text[data-step="2"]').waitFor();
    }
    await page.getByText('찍은 수', { exact: false }).waitFor({ state: 'hidden' });
    check((await count('inv_stocktake_drop')) === 1, '[버리기]가 조사를 지우지 않았어요');
    check(await page.locator('#stocktake-place').isEnabled(), '버린 뒤에도 위치를 못 바꿔요');
    await clean(step);

    step = '27d. 지난 결과 없이 [먼저 알리기]: 화면이 얼지 않아요';
    // tell_first_without_result: 하던 조사를 버린 뒤 [찍기] → [먼저 알리기]. 없는 것 묶음이 그려지지 않았어도 알리고,
    // 알린 글이 보이고, 다음 [찍기]가 돼요(전체 점검 새 눈 I1).
    await open('stocktake-found');
    await visible('inv-home');
    await button('재고조사').click();
    await visible('inv-stocktake');
    await page.getByText('찍은 수 1').waitFor();
    check((await page.locator('#refind-msg').count()) === 0, '하던 조사가 있는데 지난 결과가 그려졌어요(시험 전제)');
    await button('버리기').click();
    await stConfirm.waitFor({ state: 'visible' });
    await stConfirm.getByRole('button', { name: '확인', exact: true }).click();
    await page.locator('#confirm-text[data-step="2"]').waitFor();
    await stConfirm.getByRole('button', { name: '확인', exact: true }).click();
    await page.getByText('찍은 수', { exact: false }).waitFor({ state: 'hidden' });
    const tfNews = await count('inv_stocktake_new');
    await page.locator('#inv-stocktake').getByRole('button', { name: '찍기', exact: true }).click();
    await stConfirm.waitFor({ state: 'visible' });
    await stConfirm.getByRole('button', { name: '먼저 알리기', exact: true }).click();
    await page.locator('#stocktake-msg').getByText('알렸어요(1대)').waitFor({ timeout: 3000 }).catch(() => {});
    check((await count('inv_stocktake_found_send')) === 1, '지난 결과가 그려지지 않았을 때 [먼저 알리기]가 알리지 않았어요');
    check((await page.locator('#stocktake-msg').textContent()) === '알렸어요(1대)', `[먼저 알리기] 뒤 글: '${await page.locator('#stocktake-msg').textContent()}'`);
    check(errors.length === 0, `[먼저 알리기]에서 오류: ${errors.join(' / ')}`);
    await page.locator('#inv-stocktake').getByRole('button', { name: '찍기', exact: true }).click();
    await page.getByText('찍은 수 2').waitFor({ timeout: 3000 }).catch(() => {});
    check((await count('inv_stocktake_new')) === tfNews + 1, '[먼저 알리기] 뒤 [찍기]가 되지 않아요(화면이 얼었어요)');
    await clean(step);

    step = '27e. 찍다가 꺼진 지 오래됨: 다시 찍으라고 알려요';
    // 2차 점검 SCAN-3: 폰이 찍던 목록을 꺼내지 못했으면(오래됨·못 읽음) 이어 받는 네 곳 모두 그 화면에서 다시 찍으라고 알려요.
    const lostScanText = '앞에서 찍던 목록을 불러오지 못했어요. 다시 찍어 주세요';
    for (const [c, screen, box] of [['stocktake-lost', 'inv-stocktake', 'stocktake-msg'], ['refind-lost', 'inv-stocktake', 'refind-msg'], ['act-lost', 'inv-act', 'act-msg'], ['crash-lost', 'inv-intake1', 'intake1-msg']]) {
      await open(c);
      await visible(screen);
      await page.locator(`#${box}`).getByText(lostScanText).waitFor({ timeout: 3000 }).catch(() => {});
      check((await page.locator(`#${box}`).count()) === 1 && (await page.locator(`#${box}`).textContent()) === lostScanText, `${c}: 못 꺼낸 목록을 알리지 않았어요`);
      const asked = (await calls()).filter((x) => x.name === 'plugin:boxscan|pending_result').map((x) => x.args);
      check(asked.some((a) => a.resume === true), `${c}: 이어 받기로 묻지 않았어요: ${JSON.stringify(asked)}`);
      check((await count('plugin:boxscan|ack_result')) === 0, `${c}: 받은 것이 없는데 받았다고 알렸어요`);
    }
    // 깨진 것이 사진에서 읽기 결과뿐이면 알리지 않고, 붙이기 오류는 못 꺼낸 목록 알림과 같이 보여요
    await open('stocktake-badimport');
    await visible('inv-stocktake');
    check(await page.locator('#stocktake-msg').isHidden(), `stocktake-badimport: 사진에서 읽기 결과 때문에 다시 찍으라고 했어요: ${await page.locator('#stocktake-msg').textContent()}`);
    await open('act-lost-err');
    await visible('inv-act');
    await page.locator('#act-msg').getByText(lostScanText).waitFor({ timeout: 3000 }).catch(() => {});
    check((await page.locator('#act-msg').textContent()) === `폰에 저장하지 못했어요 · ${lostScanText}`, `act-lost-err: 붙이기 오류가 가려졌어요: ${await page.locator('#act-msg').textContent()}`);
    await clean(step);

    step = '27e2. 목록의 답이 늦어도 못 꺼낸 목록 알림은 화면과 같이 보여요(APPSTOCK-4)';
    {
      // 단추가 먼저 눌리니 알림도 먼저 보여야 해요: 목록(inv_lists)의 답은 켤 때부터 붙들어 두고(hold-lists) letLists로 놓아줘요(참이면 못 받은 답).
      const openHeld = async (c, screen) => {
        await page.goto(`${base}/index.html?case=${c}&hold-lists=1`);
        await visible(screen);
      };
      const letLists = async (fail = false) => {
        await page.evaluate((f) => window.__letLists(f), fail);
        await page.waitForTimeout(300);
      };
      /** 그 줄에 보이는 글(숨겼으면 ''). */
      const said = (id) => page.locator(`#${id}`).evaluate((e) => (e.hidden ? '' : e.textContent));
      const noteFirst = async (c, id, want = lostScanText) => {
        await page.locator(`#${id}`).getByText(want, { exact: true }).waitFor({ timeout: 3000 }).catch(() => {});
        check((await said(id)) === want, `${c}: 목록의 답이 오기 전 글이 알림이 아니에요: '${await said(id)}'`);
      };
      // 입고 1/3: 알림을 보고 바로 찍을 수 있어요. 목록이 와도 알림은 그대로고, 찍은 뒤에 오면 다시 쓰지 않아요.
      await openHeld('crash-lost', 'inv-intake1');
      await noteFirst('crash-lost', 'intake1-msg');
      await letLists();
      check((await said('intake1-msg')) === lostScanText && (await page.locator('#in-supplier option').count()) === 3, `crash-lost: 목록이 온 뒤 글: '${await said('intake1-msg')}'`);
      await openHeld('crash-lost', 'inv-intake1');
      await noteFirst('crash-lost', 'intake1-msg');
      await page.getByLabel('몇 대 왔나요', { exact: true }).fill('2');
      await button('찍기').click();
      await visible('inv-intake2');
      await letLists();
      check((await said('intake1-msg')) === '' && (await said('intake2-msg')) === '', `crash-lost: [찍기] 뒤에 목록이 오자 나온 글: 1/3 '${await said('intake1-msg')}' · 2/3 '${await said('intake2-msg')}'`);
      // 찍던 것을 붙이지 못했을 때의 알림도 같은 길이에요.
      await openHeld('crash-attach-err', 'inv-intake1');
      await noteFirst('crash-attach-err', 'intake1-msg', '폰에 저장하지 못했어요 · 앱을 완전히 껐다가(최근 앱 목록에서 밀어서 끄기) 다시 켜면 찍던 목록을 불러와요');
      // 다시 찾기: 새로 찍은 결과를 늦게 온 알림이 덮지 않아요.
      await openHeld('refind-lost', 'inv-stocktake');
      await page.locator('#btn-refind').waitFor();
      await noteFirst('refind-lost', 'refind-msg');
      await page.evaluate(() => {
        window.__fakeState.nextScan = [{ number: '0000021' }];
      });
      await button('없는 것 다시 찾기').click();
      await page.locator('#refind-msg').getByText('없는 것 중에 찍힌 폰이 없어요', { exact: true }).waitFor({ timeout: 3000 }).catch(() => {});
      await letLists();
      check((await said('refind-msg')) === '없는 것 중에 찍힌 폰이 없어요', `refind-lost: 다시 찾은 뒤 목록이 온 글: '${await said('refind-msg')}'`);
      check((await said('stocktake-msg')) === '', `refind-lost: 목록이 온 뒤 위 글: '${await said('stocktake-msg')}'`);
      // 재고조사: 새로 찍은 뒤에 목록이 와도 '다시 찍어 주세요'를 또 쓰지 않고, [끝내기] 물음 뒤에 알림이 숨어 나오지 않아요.
      await openHeld('stocktake-lost', 'inv-stocktake');
      await noteFirst('stocktake-lost', 'stocktake-msg');
      await page.evaluate(() => {
        window.__fakeState.nextScan = [{ number: '0000021' }];
      });
      await button('더 찍기').click();
      await page.getByText('찍은 수 2', { exact: true }).waitFor();
      await button('끝내기').click();
      await letLists();
      await stConfirm.waitFor({ state: 'visible' });
      check((await said('stocktake-msg')) === '', `stocktake-lost: 새로 찍고 [끝내기]를 누른 뒤 목록이 온 글: '${await said('stocktake-msg')}'`);
      await stConfirm.getByRole('button', { name: '취소', exact: true }).click();
      // 목록을 못 받았다는 글이 알림을 가리지 않아요: 아직 보이면 같이, 새로 찍었으면 목록 글만 보여요.
      await openHeld('stocktake-lost', 'inv-stocktake');
      await noteFirst('stocktake-lost', 'stocktake-msg');
      await letLists(true);
      check((await said('stocktake-msg')) === `${lostScanText} · 위치 목록을 받지 못했어요: 서버에 닿지 않아요`, `stocktake-lost: 목록을 못 받은 글: '${await said('stocktake-msg')}'`);
      await openHeld('crash-lost', 'inv-intake1');
      await noteFirst('crash-lost', 'intake1-msg');
      await letLists(true);
      check((await said('intake1-msg')) === `${lostScanText} · 목록을 받지 못했어요: 서버에 닿지 않아요`, `crash-lost: 목록을 못 받은 글: '${await said('intake1-msg')}'`);
      // [찍어서 처리]: 앞에서 찍은 폰이 있으면 서버에 알아보는 답(느리면 10~30초)을 기다린 뒤에야 알림이 나왔어요(LEFT-6). 늦은 답은 알림을 지우지 않아요.
      const LOOKING = '알아보는 중이에요…';
      const openLook = async () => {
        await page.goto(`${base}/index.html?case=act-lost&hold-look=1`);
        await visible('inv-act');
        await noteFirst('act-lost', 'act-msg', `${lostScanText} · ${LOOKING}`);
      };
      const letLook = async (fail = false) => {
        await page.evaluate((f) => window.__letLook(f), fail);
        await page.waitForTimeout(300);
      };
      await openLook();
      await letLook();
      check((await said('act-msg')) === lostScanText && (await page.locator('#act-rows article.act-row').count()) > 0, `act-lost: 알아본 뒤 글: '${await said('act-msg')}'`);
      await openLook();
      await letLook(true);
      check((await said('act-msg')) === `${lostScanText} · 서버에 문제가 있어요`, `act-lost: 못 알아본 글: '${await said('act-msg')}'`);
      // 그사이 다시 찍었으면 알림은 지워지고, 늦게 온 답이 다시 쓰지 않아요.
      await openLook();
      await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '0000005' }]; });
      await button('더 찍기').click();
      await page.waitForFunction(() => window.__calls.filter((c) => c.name === 'inv_look').length === 2);
      check((await said('act-msg')) === LOOKING, `act-lost: 다시 찍은 뒤 글: '${await said('act-msg')}'`);
      await letLook();
      check((await said('act-msg')) === '', `act-lost: 다시 찍고 알아본 뒤 글: '${await said('act-msg')}'`);
      // [더 찍기]가 안 된 까닭도 바로 보여요.
      const NO_CAMERA = '카메라를 허용해 주세요';
      await openLook();
      await page.evaluate((t) => { window.__fake['plugin:boxscan|scan_live'] = () => Promise.reject(t); }, NO_CAMERA);
      await button('더 찍기').click();
      await noteFirst('act-lost [더 찍기]', 'act-msg', `${NO_CAMERA} · ${LOOKING}`);
      await letLook();
      check((await said('act-msg')) === NO_CAMERA, `act-lost: 못 찍은 뒤 글: '${await said('act-msg')}'`);
      await clean(step);
    }

    step = '27f. 목록의 답이 늦어도 고른 위치·거래처는 그대로 · 하던 조사는 바로 보여요(APPSTOCK-4)';
    {
      const slowLists = () => page.evaluate(() => {
        const real = window.__fake.inv_lists;
        window.__fake.inv_lists = () => new Promise((ok) => setTimeout(() => ok(real()), 1500));
      });
      const picks = async () => `${await page.locator('#stocktake-place').inputValue()}|${await page.locator('#stocktake-supplier').inputValue()}`;
      await open('home');
      await visible('inv-home');
      await slowLists();
      await button('재고조사').click();
      await visible('inv-stocktake');
      check((await page.locator('#stocktake-msg').textContent()) === '목록을 받는 중이에요…', `목록을 기다리는 동안의 글: '${await page.locator('#stocktake-msg').textContent()}'`);
      await page.waitForFunction(() => document.querySelector('#stocktake-place').value === '3');
      check(await page.locator('#stocktake-msg').isHidden(), '목록이 왔는데 받는 중이라는 글이 남았어요');
      await button('처음').click();
      await visible('inv-home');
      // 둘째 열기: 앞에서 받은 목록으로 바로 고를 수 있고, 새 목록이 와도 고른 것이 근무 매장으로 되돌아가지 않아요.
      await button('재고조사').click();
      await visible('inv-stocktake');
      check((await picks()) === '3|', `다시 열자마자 위치·거래처: ${await picks()}`);
      await page.locator('#stocktake-place').selectOption('1');
      await page.locator('#stocktake-supplier').selectOption('5');
      await page.waitForTimeout(2000);
      check((await picks()) === '1|5', `목록이 온 뒤 고른 위치·거래처: ${await picks()}`);
      await page.locator('#inv-stocktake').getByRole('button', { name: '찍기', exact: true }).click();
      await page.getByText('찍은 수 2').waitFor();
      const slowNew = (await calls()).filter((c) => c.name === 'inv_stocktake_new').pop();
      check(slowNew.args.placeId === 1 && slowNew.args.supplierId === 5, `고른 위치로 만들지 않았어요: ${JSON.stringify(slowNew.args)}`);
      await clean(step);
      // 앱을 새로 켜고 하던 조사를 열어요: 목록을 기다리지 않고 찍은 수와 [끝내기]가 보여요. 목록이 오면 그 조사의 위치·거래처예요.
      await open('home');
      await visible('inv-home');
      await slowLists();
      await page.evaluate(() => {
        window.__fakeState.stocktake = { stocktake_id: '00000000-0000-4000-8000-0000000000c1', place_id: 1, supplier_id: 5, started_at: 0, units: [{ brand: 'samsung', number: '0000001' }] };
      });
      await button('재고조사').click();
      await visible('inv-stocktake');
      await page.getByText('찍은 수 1').waitFor({ timeout: 1000 }).catch(() => {});
      check((await page.locator('#stocktake-count').textContent()) === '찍은 수 1' && await page.locator('#btn-stocktake-finish').isVisible(), '목록이 오기 전에는 하던 조사가 안 보여요');
      await page.waitForTimeout(2000);
      check((await picks()) === '1|5', `하던 조사의 위치·거래처: ${await picks()}`);
      await clean(step);
    }

    step = '27g. 목록이 오기 전에도 하던 조사의 위치·거래처 칸과 [끝내기] 물음이 비지 않아요(APPSTOCK-4)';
    {
      const sheet = page.locator('#confirm-sheet');
      const asked = () => page.locator('#confirm-text').textContent();
      const stMsg = () => page.locator('#stocktake-msg').textContent();
      const picked = (id) => page.locator(`#stocktake-${id}`).evaluate((s) => (s.selectedOptions[0] ? s.selectedOptions[0].textContent : '(빈 칸)'));
      const finishBtn = page.locator('#btn-stocktake-finish');
      // 앱을 새로 켜고 하던 조사를 열어요. 목록의 답은 시험이 놓아줄 때까지 붙들어요(`fail`이면 못 받은 답, `n`이면 먼저 물은 n개만).
      const openHeld = async () => {
        await open('home');
        await visible('inv-home');
        await page.evaluate(() => {
          const real = window.__fake.inv_lists;
          const held = [];
          window.__fake.inv_lists = () => new Promise((ok, no) => held.push([ok, no]));
          window.__letLists = (fail, n) => held.splice(0, n || held.length).forEach(([ok, no]) => (fail ? no({ code: 'offline', message: '서버에 닿지 않아요' }) : ok(real())));
          window.__fakeState.stocktake = { stocktake_id: '00000000-0000-4000-8000-0000000000c1', place_id: 1, supplier_id: 5, started_at: 0, units: [{ brand: 'samsung', number: '0000001' }] };
        });
        await button('재고조사').click();
        await visible('inv-stocktake');
        await page.getByText('찍은 수 1').waitFor();
      };
      const letLists = (fail = false, n = 0) => page.evaluate(([f, k]) => window.__letLists(f, k), [fail, n]);
      const PLACE = '고른 위치(이름을 아직 못 받았어요)';
      const SUPPLIER = '고른 거래처(이름을 아직 못 받았어요)';
      await openHeld();
      check((await picked('place')) === PLACE && (await picked('supplier')) === SUPPLIER, `목록이 오기 전 위치·거래처 칸: ${await picked('place')} · ${await picked('supplier')}`);
      // [끝내기]는 위치 이름이 오기를 기다렸다가 어느 매장인지 물어요(안내 4절).
      await finishBtn.click();
      await page.waitForTimeout(300);
      check(await sheet.isHidden(), `위치 이름을 받기 전에 물었어요: ${await asked()}`);
      check((await stMsg()) === '위치 이름을 받는 중이에요…', `[끝내기]가 기다리는 동안의 글: '${await stMsg()}'`);
      await letLists();
      await sheet.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
      check((await sheet.isVisible()) && (await asked()) === '본점 · 찍은 1대로 재고조사를 끝낼까요?', `목록이 온 뒤 [끝내기] 물음: ${await asked()}`);
      check((await picked('place')) === '본점' && (await picked('supplier')) === '시험거래처', `목록이 온 뒤 위치·거래처 칸: ${await picked('place')} · ${await picked('supplier')}`);
      check(await page.locator('#stocktake-msg').isHidden(), `물음이 떴는데 글이 남았어요: '${await stMsg()}'`);
      await sheet.getByRole('button', { name: '확인', exact: true }).click();
      await page.getByText('기록 190대 중', { exact: false }).waitFor();
      check((await count('inv_stocktake_finish')) === 1, `끝낸 수: ${await count('inv_stocktake_finish')}`);
      await clean(step);
      // 목록을 끝내 못 받았으면 물음이 이름을 아직 못 받았다고 말해요. 취소하면 조사는 그대로고 다시 끝낼 수 있어요.
      await openHeld();
      await finishBtn.click();
      await letLists(true);
      await sheet.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
      check((await sheet.isVisible()) && (await asked()) === `${PLACE} · 찍은 1대로 재고조사를 끝낼까요?`, `목록을 못 받은 [끝내기] 물음: ${await asked()}`);
      check((await stMsg()) === '위치 목록을 받지 못했어요: 서버에 닿지 않아요', `목록을 못 받은 까닭: '${await stMsg()}'`);
      await sheet.getByRole('button', { name: '취소', exact: true }).click();
      await finishBtn.click();
      await sheet.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
      check(await sheet.isVisible(), '취소한 뒤 [끝내기]가 다시 묻지 않아요');
      check((await stMsg()) === '위치 목록을 받지 못했어요: 서버에 닿지 않아요', `받는 것이 없는데 두 번째 [끝내기]의 글: '${await stMsg()}'`);
      await sheet.getByRole('button', { name: '취소', exact: true }).click();
      // 조사를 버리면 이름도 모르는 위치가 골라진 채 남지 않아요.
      await button('버리기').click();
      await sheet.getByRole('button', { name: '확인', exact: true }).click();
      await page.locator('#confirm-text[data-step="2"]').waitFor();
      await sheet.getByRole('button', { name: '확인', exact: true }).click();
      await page.locator('#stocktake-count').waitFor({ state: 'hidden' });
      check((await picked('place')) === '위치를 골라 주세요' && (await picked('supplier')) === '전체', `버린 뒤 위치·거래처 칸: ${await picked('place')} · ${await picked('supplier')}`);
      await clean(step);
      // 기다리는 사이에 첫 화면으로 갔으면 묻지 않아요. 다시 열면 그대로 끝낼 수 있어요.
      await openHeld();
      await finishBtn.click();
      await button('처음').click();
      await visible('inv-home');
      await letLists();
      await page.waitForTimeout(300);
      check(await sheet.isHidden() && await page.locator('#inv-home').isVisible(), `첫 화면에 갔는데 [끝내기] 물음이 떴어요: ${await asked()}`);
      await button('재고조사').click();
      await visible('inv-stocktake');
      await finishBtn.click();
      await sheet.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
      check((await sheet.isVisible()) && (await asked()) === '본점 · 찍은 1대로 재고조사를 끝낼까요?', `다시 연 뒤 [끝내기] 물음: ${await asked()}`);
      await sheet.getByRole('button', { name: '취소', exact: true }).click();
      await clean(step);
      // 기다리는 사이에 나갔다가 다시 열었어요: 단추가 바로 눌리고, 앞에서 누른 [끝내기]가 저절로 묻지 않아요. 앞의 목록만 왔어도 이제 누르면 매장 이름으로 물어요.
      await openHeld();
      await finishBtn.click();
      await button('처음').click();
      await visible('inv-home');
      await button('재고조사').click();
      await visible('inv-stocktake');
      await page.waitForFunction(() => window.__calls.filter((c) => c.name === 'inv_lists').length === 2);
      await page.evaluate(() => {
        window.__fakeState.nextScan = [{ number: '0000022' }];
      });
      await button('더 찍기').click();
      await page.getByText('찍은 수 2', { exact: true }).waitFor({ timeout: 3000 }).catch(() => {});
      check((await page.locator('#stocktake-count').textContent()) === '찍은 수 2', `다시 연 화면의 [더 찍기]가 앞의 [끝내기]를 기다리느라 안 눌려요: ${await page.locator('#stocktake-count').textContent()}`);
      await letLists(false, 1);
      await page.waitForTimeout(300);
      check(await sheet.isHidden(), `다시 연 화면에 앞에서 누른 [끝내기] 물음이 떴어요: ${await asked()}`);
      await finishBtn.click();
      await sheet.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
      check((await sheet.isVisible()) && (await asked()) === '본점 · 찍은 2대로 재고조사를 끝낼까요?', `앞의 목록만 온 뒤 [끝내기] 물음: ${await asked()}`);
      await sheet.getByRole('button', { name: '취소', exact: true }).click();
      await clean(step);
    }

    step = '27h. 재고조사: 복사한 글의 번호를 붙여 넣어요(PA-3)';
    {
      // paste_numbers_into_stocktake: 박스를 찍지 않은 번호라 '손입력'이에요. 이미 있는 번호는 건너뛰고, 위치를 모르면 창보다 먼저 물어요.
      const sheet = page.locator('#paste-sheet');
      const stMsg = () => page.locator('#stocktake-msg').textContent();
      const copy = (text) => page.evaluate((t) => { window.__fakeState.clip = t; }, text);
      await open('home');
      await visible('inv-home');
      await button('재고조사').click();
      await visible('inv-stocktake');
      await copy('모델\t일련번호\nSM-S942N_256G\t1234567\n아이폰17 256\tQW3RT5YU8P\n가상폰\tR58N12345');
      await page.locator('#stocktake-place').evaluate((s) => { s.value = ''; });
      await button('번호 붙여넣기').click();
      await page.waitForFunction(() => document.querySelector('#stocktake-msg').textContent === '위치를 골라 주세요');
      check(await sheet.isHidden() && (await count('inv_stocktake_new')) === 0, '위치를 모르는데 붙여넣기 창을 띄웠어요');
      await page.locator('#stocktake-place').selectOption('3');
      await button('번호 붙여넣기').click();
      await sheet.waitFor({ state: 'visible' });
      check((await page.locator('#paste-title').textContent()) === '2대를 읽었어요', `재고조사 창: ${await page.locator('#paste-title').textContent()}`);
      await page.locator('#btn-paste-ok').click();
      await page.getByText('찍은 수 2').waitFor();
      check((await stMsg()).startsWith('2대를 넣었어요 · 못 넣은 줄 1개: ') && (await stMsg()).includes('R58N12345'), `재고조사에 붙인 뒤 글: ${await stMsg()}`);
      check(JSON.stringify(await page.locator('#stocktake-list li').evaluateAll((ls) => ls.map((l) => [l.querySelector('.num').textContent, !!l.querySelector('.typed-mark')])))
        === JSON.stringify([['1234567', true], ['QW3RT5YU8P', true]]), `붙인 번호의 '손입력': ${await page.locator('#stocktake-list').innerText()}`);
      await copy('1234567\n0000005');
      await button('번호 붙여넣기').click();
      await sheet.waitFor({ state: 'visible' });
      check((await page.locator('#paste-infos').innerText()).includes('이미 목록에 있는 1대는 건너뛰어요'), `겹친 번호: ${await page.locator('#paste-infos').innerText()}`);
      await page.locator('#btn-paste-ok').click();
      await page.getByText('찍은 수 3').waitFor();
      check((await stMsg()) === '1대를 넣었어요 · 이미 있던 1대는 건너뛰었어요', `두 번째로 붙인 뒤 글: ${await stMsg()}`);
      check((await count('inv_stocktake_begin_scan')) === 0, '붙였는데 찍는 중이라고 적어 뒀어요');
      // 네 대가 넘어 접힌 묶음을 펴서 [빼기]해도 도로 접히지 않아요(APX4-4). 손으로 접은 묶음도 그대로예요.
      const add = async (text, n) => {
        await copy(text);
        await button('번호 붙여넣기').click();
        await sheet.waitFor({ state: 'visible' });
        await page.locator('#btn-paste-ok').click();
        await page.getByText(`찍은 수 ${n}`).waitFor();
      };
      const fold = page.locator('#stocktake-list details').first();
      const isOpen = () => fold.evaluate((d) => d.open);
      await add('0000011\n0000012\n0000013', 6);
      check((await page.locator('#stocktake-list details').count()) === 1 && !(await isOpen()), '네 대가 넘는데 묶음이 안 접혔어요');
      await fold.locator('summary').click();
      check(await isOpen(), '묶음이 안 펴졌어요');
      await fold.locator('li', { hasText: '0000012' }).getByRole('button', { name: '빼기' }).click();
      await page.getByText('찍은 수 5').waitFor();
      check(await isOpen(), '펴서 한 대를 뺐더니 묶음이 도로 접혔어요');
      await add('0000014', 6);
      check(await isOpen(), '펴 둔 묶음이 더 붙인 뒤에 접혔어요');
      await fold.locator('summary').click();
      await add('0000015', 7);
      check(!(await isOpen()), '접어 둔 묶음이 저절로 펴졌어요');
      // 재고조사는 2,000대까지예요(찍어서 처리의 500대에 안 걸려요).
      const many = Array.from({ length: 2005 }, (_, i) => String(3000001 + i * 2));
      await copy(many.join('\n'));
      await button('번호 붙여넣기').click();
      await sheet.waitFor({ state: 'visible' });
      await page.locator('#btn-paste-ok').click();
      await page.getByText('찍은 수 2000').waitFor({ timeout: 5000 }).catch(() => {});
      check((await stMsg()) === `1993대를 넣었어요 · 한 번에 2,000대까지라 12대는 못 넣었어요(${many[1992]} 다음 줄부터)`, `2,005대를 붙인 뒤 글: ${await stMsg()}`);
      check((await overflow()).side <= 0, `재고조사 화면이 옆으로 넘쳐요: ${(await overflow()).side}px`);
      await clean(step);
      // 붙이면 앞의 '새로 n · 이미 찍음 m' 줄은 지워요: 그것은 바로 앞에 찍은 셈이에요.
      await open('home');
      await visible('inv-home');
      await button('재고조사').click();
      await visible('inv-stocktake');
      await page.locator('#stocktake-place').selectOption('3');
      await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '0000009' }]; });
      await button('찍기').click();
      const round = page.locator('#stocktake-round');
      await round.waitFor({ state: 'visible' });
      check((await round.textContent()) === '새로 1 · 이미 찍음 0', `찍은 셈: ${await round.textContent()}`);
      await copy('1234567');
      await button('번호 붙여넣기').click();
      await sheet.waitFor({ state: 'visible' });
      await page.locator('#btn-paste-ok').click();
      await page.getByText('찍은 수 2').waitFor();
      check(await round.isHidden(), `붙인 뒤에도 앞에 찍은 셈이 남았어요: ${await round.textContent()}`);
      await clean(step);
    }

    step = '28. consult inputs: [상담] 입력 칸';
    await open('home');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    const asofLine = page.locator('#inv-consult .cs-asof');
    await asofLine.waitFor();
    check((await asofLine.textContent()).includes('기준'), `기준 줄: ${await asofLine.textContent()}`);
    check((await page.locator('#sk option:checked').textContent()) === '모바일', '판매구분이 모바일이 아니에요');
    const devq = page.locator('#devq');
    await devq.click();
    await devq.pressSequentially('S25');
    const s25 = page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 S25' }).first();
    await s25.waitFor();
    await s25.click();
    await page.waitForFunction(() => document.getElementById('plan').value !== '');
    check((await page.locator('#plan option').count()) > 0, '요금제 칸이 비었어요');
    await page.locator('#pay').selectOption('할부');
    const pre = page.locator('#pre');
    await pre.waitFor({ state: 'visible' });
    await pre.click();
    await pre.fill('');
    let typedPre = '';
    for (const d of ['1', '2', '3']) {
      await pre.press(d);
      typedPre += d;
      const now = await pre.inputValue();
      check(now === typedPre, `현금가 칸이 치는 동안 ${typedPre}가 아니라 ${now}예요`);
    }
    const caret = await pre.evaluate((el) => [el.selectionStart, el.value.length]);
    check(caret[0] === caret[1], `현금가 칸의 커서가 끝이 아니에요: ${caret}`);
    // prepay_cap_reverts: 출고가를 넘는 현금가는 안 받고, 친 숫자도 바로 받아들인 값으로 되돌려요(사장님 기본 검사).
    await page.locator('#pre').click();
    await page.locator('#pre').press('End');
    for (const d of '000000') await page.locator('#pre').press(d);
    const capNote = await page.locator('#preNote').textContent();
    const capM = /^현금가는 출고가 ([\d,]+)원까지예요$/.exec(capNote || '');
    check(!!capM, `출고가를 넘는 현금가에 안내가 없어요: ${capNote}`);
    const capNow = Number((await page.locator('#pre').inputValue()).replace(/[^\d]/g, ''));
    check(capM && capNow <= Number(capM[1].replace(/,/g, '')), `출고가를 넘는 숫자가 현금가 칸에 남았어요: ${capNow}`);
    await page.locator('#pre').fill('');
    check(await page.locator('#preNote').isHidden(), '받는 값을 넣었는데 현금가 안내가 남았어요');
    // 전체 점검 2차 CALC-10: 할부 선납이 남은 금액(출고가 − 지원금)보다 크면 칸 아래에 '남은 금액까지만'이라고 알려요.
    await page.locator('#pre').fill('999000');
    await page.waitForFunction(() => /^선납은 남은 금액 [\d,]+원까지만 들어가요$/.test(document.getElementById('preNote').textContent));
    check(await page.locator('#preNote').isVisible(), '남은 금액보다 큰 선납인데 안내가 안 보여요');
    await page.locator('#pre').fill('');
    check(await page.locator('#preNote').isHidden(), '선납을 지웠는데 남은 금액 안내가 남았어요');
    // 전체 점검 2차 CONSULT-14: 하나뿐인 글을 치고 자판의 완료(Enter)를 누르면 목록이 닫히고 칸에 그 단말 이름이 보여요.
    await devq.fill('');
    await devq.pressSequentially('SM-S931N');
    await page.locator('#inv-consult .cs-list .cs-list-item').first().waitFor();
    await devq.press('Enter');
    await page.waitForFunction(() => !document.querySelector('#inv-consult .cs-list:not([hidden])'));
    check((await devq.inputValue()) !== 'SM-S931N' && (await devq.inputValue()).includes('갤럭시 S25'), `완료로 정한 뒤 단말 칸이 '${await devq.inputValue()}'예요`);
    await devq.evaluate((e) => e.blur());
    // 전체 점검 2차 CONSULT-8: 날짜 칸(변경일 · 해지일)은 연도 네 자리까지만 받아요.
    const dateMax = await page.locator('#chPlanD, #chPlanD2, #chWdI, #inv-consult .cs-chrow input[type="date"]').evaluateAll((es) => es.map((e) => e.getAttribute('max')));
    check(dateMax.length >= 4 && dateMax.every((m) => m === '9999-12-31'), `날짜 칸의 가장 늦은 날: ${JSON.stringify(dateMax)}`);
    // 전체 점검 2차 CONSULT-7: 판매구분을 잘못 눌렀다가 바로 돌아오면 고른 요금제 · 단말이 그대로예요.
    const planAuto28 = await page.locator('#plan').inputValue();
    const planPick28 = await page.locator('#plan').evaluate((el) => [...el.options].map((o) => o.value).find((v) => v && v !== el.value));
    check(!!planPick28, '기본 요금제 말고 고를 요금제가 없어요');
    await page.locator('#plan').selectOption(planPick28);
    const devKeep28 = await devq.inputValue();
    await page.locator('#sk').selectOption('w');
    await page.locator('#inv-consult [data-g="유선 상품"]').waitFor({ state: 'visible' });
    check(await page.locator('#inv-consult [data-g="단말"]').isHidden(), '유선인데 단말 묶음이 보여요');
    await page.locator('#sk').selectOption('m');
    await page.locator('#inv-consult [data-g="단말"]').waitFor({ state: 'visible' });
    check((await page.locator('#plan').inputValue()) === planPick28, `유선을 잘못 눌렀다 돌아왔는데 요금제가 '${await page.locator('#plan').inputValue()}'예요(${planPick28})`);
    check((await devq.inputValue()) === devKeep28, `유선을 잘못 눌렀다 돌아왔는데 단말이 '${await devq.inputValue()}'예요`);
    await page.locator('#sk').selectOption('s');
    await page.waitForFunction(() => document.getElementById('devq').value === '');
    await page.locator('#sk').selectOption('m');
    await page.waitForFunction((d) => document.getElementById('devq').value === d, devKeep28);
    check((await page.locator('#plan').inputValue()) === planPick28, `세컨을 잘못 눌렀다 돌아왔는데 요금제가 '${await page.locator('#plan').inputValue()}'예요(${planPick28})`);
    // 유선에서 다른 칸을 바꾸고 돌아오면 되살리지 않아요(요금제는 기본값으로).
    // 전체 점검 2차 CONSULT-16: 추가판매를 적으면 접어 둔 [유선 변경 시]가 펴져 '추가판매 월 요금' 칸이 보여요.
    await page.locator('#sk').selectOption('w');
    await page.locator('#inv-consult [data-g="유선 상품"]').waitFor({ state: 'visible' });
    check(!(await page.locator('#inv-consult details[data-g="유선 변경 시"]').evaluate((d) => d.open)), '추가판매를 적기 전인데 [유선 변경 시]가 펴져 있어요');
    await page.locator('#wx').fill('전화');
    await page.locator('#chWxFee').waitFor({ state: 'visible', timeout: 5000 });
    // man_won(셋째 점검 MONEYDIFF-1): 유선의 월 요금 칸도 '2만'을 2원이 아니라 20,000원으로 읽어요('기타' 통신사의 칸은 계산 파일을 거치지 않는 길이에요).
    const man28 = async (id, v) => {
      await page.locator(id).fill(v);
      await page.locator(id).press('Tab');
      return page.locator(id).inputValue();
    };
    check((await man28('#chWxFee', '2만')) === '20,000', `추가판매 월 요금에 '2만'을 쳤는데 '${await page.locator('#chWxFee').inputValue()}'예요`);
    const wcar28 = await page.locator('#wcar').inputValue();
    await page.locator('#wcar').selectOption('ETC');
    await page.locator('#inetX').fill('가상 인터넷');
    check((await man28('#inetXFee', '3.3만')) === '33,000', `인터넷 월요금에 '3.3만'을 쳤는데 '${await page.locator('#inetXFee').inputValue()}'예요`);
    await page.locator('#inetXFee').fill('');
    await page.locator('#inetX').fill('');
    await page.locator('#wcar').selectOption(wcar28);
    await page.locator('#wx').fill('');
    await page.locator('#sk').selectOption('m');
    await page.locator('#inv-consult [data-g="단말"]').waitFor({ state: 'visible' });
    check((await page.locator('#plan').inputValue()) === planAuto28, `유선에서 칸을 바꾸고 돌아왔는데 요금제가 '${await page.locator('#plan').inputValue()}'예요(${planAuto28})`);
    await devq.fill('');
    await devq.pressSequentially('폰');
    await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: `${BAD}폰` }).first().waitFor();
    // 단말 목록은 아래 띠보다 위예요(390px, 목록이 띠와 겹치는 자리에서 누른 점이 목록이에요, 전체 점검 S1-3).
    const vpList = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 800 });
    await page.evaluate(() => {
      const r = document.getElementById('devq').getBoundingClientRect();
      window.scrollBy(0, r.top - 520);
    });
    const overBar = await page.evaluate(() => {
      const list = document.querySelector('#inv-consult .cs-list:not([hidden])');
      const bar = document.querySelector('#inv-consult .cs-bar');
      if (!list || !bar) return { why: '목록이나 띠가 없어요' };
      const l = list.getBoundingClientRect();
      const b = bar.getBoundingClientRect();
      const top = Math.max(l.top, b.top);
      const bottom = Math.min(l.bottom, b.bottom);
      if (bottom - top < 4) return { why: `목록(${Math.round(l.top)}~${Math.round(l.bottom)})이 띠(${Math.round(b.top)}~${Math.round(b.bottom)})와 겹치지 않아요` };
      const hit = document.elementFromPoint((l.left + l.right) / 2, (top + bottom) / 2);
      return { onList: list.contains(hit), hit: hit ? `${hit.tagName}.${hit.className}` : null };
    });
    check(overBar.onList === true, `단말 목록이 아래 띠에 가려요: ${JSON.stringify(overBar)}`);
    await page.setViewportSize(vpList);
    await clean(step);

    step = '29. consult result: 금액 · 3사 비교 · 변경 계획 · 견적 문구 · 월 합계 띠';
    await open('home');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await page.locator('#car').selectOption('SKT');
    await devq.click();
    await devq.pressSequentially('S25');
    await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 S25' }).first().click();
    const csOpts = page.locator('#csResult .cs-opt strong');
    await csOpts.first().waitFor();
    const optTexts = await csOpts.allTextContents();
    check(optTexts.length === 2 && optTexts.every((t) => /^[\d,]+원$/.test(t)), `견적 칸 금액: ${JSON.stringify(optTexts)}`);
    // 화면 U4: 단말을 고르면 결과 칸으로 내려가요(맨 위 0~80px).
    const resTop = await page.evaluate(() => Math.round(document.getElementById('csResult').getBoundingClientRect().top));
    check(resTop >= 0 && resTop <= 80, `단말을 골라도 결과로 가지 않았어요(top ${resTop})`);
    // dev_miss_stays(설치 전 점검 APPSALE-1 · APPSALE-2 · APPSALE-X1): 단말을 못 정한 글(여러 개가 맞음 · 없음)이면 앞 단말의 결과로 내려가지
    // 않아요. 친 글 · 까닭 · 목록이 그 자리에 있고, 칸을 누르면 목록이 다시 열려요. 단말이 정해지면 전처럼 결과로 내려가요.
    {
      const vpMiss = page.viewportSize();
      await page.setViewportSize({ width: 390, height: 800 });
      const devRows = page.locator('#inv-consult .cs-f[data-f="devq"] .cs-list .cs-list-item');
      const devFull = await devq.inputValue();
      const spots = () => page.evaluate(() => {
        const at = (e) => {
          const r = e && !e.hidden ? e.getBoundingClientRect() : null;
          return r && r.height > 0 ? [Math.round(r.top), Math.round(r.bottom)] : null;
        };
        const list = document.querySelector('#inv-consult .cs-f[data-f="devq"] .cs-list');
        return { h: window.innerHeight, devq: at(document.getElementById('devq')), note: at(document.getElementById('devNote')), list: at(list), result: at(document.getElementById('csResult'))[0] };
      });
      const inside = (p, r) => !!r && r[0] >= 0 && r[1] <= p.h;
      /** 단말 칸을 화면 위쪽에 두고 글을 쳐요. */
      const typeDev = async (text) => {
        await page.evaluate(() => window.scrollBy(0, document.getElementById('devq').getBoundingClientRect().top - 200));
        await devq.fill('');
        await devq.pressSequentially(text);
      };
      const stays = async (name, text, note, rows) => {
        const p = await spots();
        check(inside(p, p.devq) && inside(p, p.note) && p.result > p.h, `${name}: 단말을 못 정했는데 화면이 앞 단말의 결과로 갔어요(${JSON.stringify(p)})`);
        check(rows ? inside(p, p.list) && (await devRows.count()) >= 2 : p.list === null, `${name}: 목록 자리가 이상해요(${JSON.stringify(p)})`);
        check((await page.locator('#devNote').textContent()).startsWith(note), `${name}: 단말 칸 아래 글이 '${await page.locator('#devNote').textContent()}'예요`);
        check((await devq.inputValue()) === text, `${name}: 친 글 '${text}'이(가) 아니라 '${await devq.inputValue()}'이(가) 보여요`);
      };
      await typeDev('아이폰');
      await devq.press('Enter');
      await stays('여러 개 · 완료', '아이폰', "'아이폰'에 맞는 단말이 ", true);
      await typeDev('아이폰 99');
      await devq.press('Enter');
      await stays('없음 · 완료', '아이폰 99', "'아이폰 99'에 맞는 단말이 없어요", false);
      // 자판을 내리려고 칸 이름 줄을 눌러도 같아요.
      await typeDev('아이폰');
      await page.locator('#inv-consult label[for="devq"]').click();
      await stays('여러 개 · 칸 이름 누름', '아이폰', "'아이폰'에 맞는 단말이 ", true);
      // 칸을 떠나도(자판 내림 · 다른 칸) 친 글이 남아요. 떠날 때 닫힌 목록은 칸을 누르면 다시 열려요(칸 아래 글이 시키는 대로).
      await typeDev('아이폰');
      await devq.evaluate((e) => e.blur());
      check((await devq.inputValue()) === '아이폰' && await page.locator('#devNote').isVisible(), `칸을 떠났더니 친 글이 '${await devq.inputValue()}'로 바뀌었어요`);
      await devq.click();
      await typeDev('아이폰');
      await devq.press('Tab');
      await page.waitForFunction(() => !document.querySelector('#inv-consult .cs-list:not([hidden])'));
      check((await devq.inputValue()) === '아이폰', `다른 칸으로 갔더니 친 글이 '${await devq.inputValue()}'로 바뀌었어요`);
      await devq.click();
      check((await devRows.count()) >= 2 && await devRows.nth(1).isVisible(), '안내대로 단말 칸을 눌렀는데 목록이 열리지 않아요');
      // 그 목록에서 고르면 칸에 그 단말 이름이 보이고 결과로 내려가요.
      await devRows.nth(1).click();
      await page.waitForFunction(() => !document.querySelector('#inv-consult .cs-list:not([hidden])'));
      check(/\[아이폰 .+\]$/.test(await devq.inputValue()) && await page.locator('#devNote').isHidden(), `목록에서 고른 뒤 단말 칸이 '${await devq.inputValue()}'예요`);
      // 하나뿐인 글은 전처럼 정해지고 결과로 내려가요.
      await typeDev('SM-S931N');
      await devq.press('Enter');
      check((await devq.inputValue()) === devFull, `완료로 정한 뒤 단말 칸이 '${await devq.inputValue()}'예요(${devFull})`);
      const oneTop = (await spots()).result;
      check(oneTop >= 0 && oneTop <= 80, `단말 하나로 정했는데 결과로 가지 않았어요(top ${oneTop})`);
      // 정해진 단말이 보일 때는 칸을 눌러도 목록이 열리지 않아요. 못 정한 채 다른 단추를 눌러 단말 이름이 돌아왔을 때도 같아요.
      await devq.evaluate((e) => e.blur());
      await devq.click();
      check((await devRows.count()) === 0 || await devRows.first().isHidden(), '정해진 단말이 있는데 칸을 누르니 목록이 열렸어요');
      await typeDev('아이폰');
      await devq.press('Tab');
      await page.locator('#inv-consult .cs-f[data-f="typ"] .seg button[data-v="chg"]').click();
      await page.waitForFunction((t) => document.getElementById('devq').value === t, devFull);
      await devq.click();
      check((await devRows.count()) === 0 || await devRows.first().isHidden(), '앞 단말 이름이 돌아온 칸을 누르니 목록이 열렸어요');
      await page.locator('#inv-consult .cs-f[data-f="typ"] .seg button[data-v="mnp"]').click();
      await page.waitForFunction(() => document.getElementById('typ').value === 'mnp');
      // 칸을 비우고 떠나면 고른 것이 없어요: 앞 단말 이름만 돌아오고 화면은 그 자리예요.
      await typeDev('아');
      await devq.fill('');
      await devq.press('Enter');
      const empty = await spots();
      check((await devq.inputValue()) === devFull && inside(empty, empty.devq) && empty.result > empty.h, `단말 칸을 비우고 떠났는데 화면이 결과로 갔어요(${JSON.stringify(empty)})`);
      await devq.evaluate((e) => e.blur());
      await page.setViewportSize(vpMiss);
    }
    // 오늘 자료면 노란 줄이 없어요.
    check((await page.locator('#inv-consult .cs-stale:visible').count()) === 0, '오늘 자료인데 노란 줄이 있어요');
    // 현금이면 큰 칸 작은 글은 현금가, 아래 띠는 '월 납부 ○원 · 현금가 ○원'
    check((await page.locator('#pay').inputValue()) === '현금', `처음 결제가 현금이 아니에요: ${await page.locator('#pay').inputValue()}`);
    const optSmall = page.locator('#csResult .cs-opt .d');
    check((await optSmall.allTextContents()).every((t) => t.startsWith('현금가 ')), `현금인데 큰 칸 글: ${JSON.stringify(await optSmall.allTextContents())}`);
    const bandSum = page.locator('#consult-band .cs-band-sum');
    check(/^월 납부 [\d,]+원 · 현금가 [\d,]+원$/.test(await bandSum.textContent()), `현금 띠: ${await bandSum.textContent()}`);
    check(await page.locator('#btn-band-copy').isVisible(), '아래 띠에 [견적 복사]가 없어요');
    await shot('consult');
    // 폰 너비(390)에서 아래 띠가 옆으로 밀지 않아요.
    const vpBand = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 800 });
    const bandOver = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await page.setViewportSize(vpBand);
    check(bandOver <= 0, `폰 너비에서 상담 화면이 옆으로 ${bandOver}px 넘쳐요`);
    check((await page.getByRole('button', { name: '견적 문구 복사', exact: true }).count()) === 0, '결과 칸에 [견적 문구 복사]가 또 있어요');
    // 누름 단추: 통신사 단추를 누르면 숨은 고르기 칸 값이 바뀌고 결과가 다시 그려져요.
    const carSeg = page.locator('#inv-consult .cs-f[data-f="car"] .seg button');
    check(JSON.stringify(await carSeg.allTextContents()) === JSON.stringify(await page.locator('#car option').allTextContents()), `통신사 단추: ${JSON.stringify(await carSeg.allTextContents())}`);
    const subBefore = await page.locator('#csResult .cs-quote .sub').textContent();
    const lgSeg = page.locator('#inv-consult .cs-f[data-f="car"] .seg button[data-v="LGUPLUS"]');
    await lgSeg.click();
    await page.waitForFunction(() => document.getElementById('car').value === 'LGUPLUS');
    await page.waitForFunction((t) => document.querySelector('#csResult .cs-quote .sub').textContent !== t, subBefore);
    check((await lgSeg.getAttribute('aria-pressed')) === 'true', 'LG 단추가 눌려 있지 않아요');
    await page.locator('#inv-consult .cs-f[data-f="car"] .seg button[data-v="SKT"]').click();
    await page.waitForFunction(() => document.getElementById('car').value === 'SKT');
    // 공시지원금을 고치면 칸이 빨갛고, 자동 값 안내는 그 칸 바로 아래에 나와요(마지막 점검 B2). 비우면 되돌아가요.
    const supX = page.locator('#supX');
    await supX.fill('123000');
    await supX.press('Tab');
    await page.waitForFunction(() => document.getElementById('supX').classList.contains('ov'));
    const supNote = page.locator('#inv-consult .cs-f[data-f="supX"] #supNote');
    check(await supNote.isVisible(), '고친 공시 안내가 공시지원금 칸 바로 아래에 없어요');
    check((await supNote.textContent()).startsWith('고친 값 · 자동 '), `고친 공시 안내: ${await supNote.textContent()}`);
    await supX.fill('');
    await supX.press('Tab');
    await page.waitForFunction(() => !document.getElementById('supX').classList.contains('ov'));
    check(!(await page.locator('#supNote').isVisible()), '공시를 되돌려도 고친 값 안내가 남았어요');
    // 2차 점검 MFLOWSALE-6: 아홉 자리를 붙여 넣으면 받지 않고(금액 그대로) 공시지원금 칸 바로 아래에 까닭을 알려요.
    {
      const optSup = await page.locator('#csResult .cs-opt').textContent();
      await supX.fill('123456789');
      check2(await supNote.isVisible() && (await supNote.textContent()) === '공시지원금은 8자리까지예요',
        `아홉 자리 공시지원금인데 칸 아래 글: ${(await supNote.isVisible()) ? await supNote.textContent() : '(안 보임)'}`);
      check2(!(await supX.evaluate((e) => e.classList.contains('ov'))) && (await page.locator('#csResult .cs-opt').textContent()) === optSup,
        '받지 않은 아홉 자리 공시지원금이 금액에 들어갔어요');
      await supX.fill('');
      await supX.press('Tab');
      check(!(await page.locator('#supNote').isVisible()), '공시지원금 칸을 비웠는데 8자리 안내가 남았어요');
    }
    const csBand = page.locator('#consult-band');
    await csBand.waitFor({ state: 'visible' });
    check((await bandSum.textContent()).startsWith('월 납부 '), `월 납부 띠: ${await bandSum.textContent()}`);
    // 전체 점검 CONSULT-2 · CALC-1 · PAPER-3 · CALC-2: 부가3은 목록에서 고른 이름만 받아요(찾던 글이 0원짜리 부가로 남지 않게).
    {
      const a3 = page.locator('#a3');
      const a3Rows = page.locator('#inv-consult .cs-f[data-f="a3"] .cs-list .cs-list-item');
      const bandA3 = await bandSum.textContent();
      await a3.click();
      await a3.pressSequentially('컬러');
      await a3Rows.first().waitFor();
      check((await a3Rows.first().locator('.s').textContent()) === '부가3 · 1,650원', `부가3 목록 줄의 요금 글: ${await a3Rows.first().locator('.s').textContent()}`);
      await a3.press('Tab');
      check((await a3.inputValue()) === '', `목록에서 고르지 않은 글이 부가3 칸에 남았어요: '${await a3.inputValue()}'`);
      check(await page.locator('#a3Note').isVisible(), '목록에서 고르지 않았는데 부가3 안내가 없어요');
      check(!(await page.locator('#csResult .brk').textContent()).includes('부가3 ·'), '고르지 않은 글이 부가3 줄로 들어갔어요');
      check((await bandSum.textContent()) === bandA3, `고르지 않은 부가3 글에 월 납부가 바뀌었어요: ${await bandSum.textContent()}`);
      await a3.click();
      await a3.pressSequentially('컬러');
      await a3Rows.first().click();
      await page.waitForFunction(() => [...document.querySelectorAll('#csResult .brk > span')].some((x) => x.textContent === '부가3 · V 컬러링'));
      check(await page.locator('#a3Note').isHidden(), '목록에서 골랐는데 부가3 안내가 남았어요');
      check((await bandSum.textContent()) !== bandA3, '부가3을 골랐는데 월 납부가 그대로예요');
      await a3.fill('');
      await page.waitForFunction((t) => document.querySelector('#consult-band .cs-band-sum').textContent === t, bandA3);
      await a3.evaluate((e) => e.blur());
      await page.evaluate(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
      check((await page.locator('#inv-consult .cs-list:not([hidden])').count()) === 0, '부가3 목록이 열린 채 남았어요');
      // a3_app_switch(설치 전 점검 APPSALE-2, PC와 같은 규칙): 이름을 보러 카톡 · 알림창에 잠깐 가도(앱이 초점을 잃어도) 치던 글은
      // 그대로예요. 다른 칸으로 옮겨 갈 때는 전처럼 목록에 없는 글을 앞 값으로 돌리고 알려요.
      await a3.click();
      await a3.pressSequentially('컬러');
      await a3Rows.first().waitFor();
      await a3.evaluate((e) => {
        document.hasFocus = () => false;
        try {
          e.dispatchEvent(new FocusEvent('blur'));
        } finally {
          delete document.hasFocus;
        }
      });
      check((await a3.inputValue()) === '컬러', `앱을 잠깐 떠났는데 부가3 칸의 치던 글이 '${await a3.inputValue()}'로 바뀌었어요`);
      check(await page.locator('#a3Note').isHidden(), '앱을 잠깐 떠났는데 부가3 안내(목록에서 골라 주세요)가 나왔어요');
      await a3.press('Tab');
      check((await a3.inputValue()) === '' && await page.locator('#a3Note').isVisible(), `목록에서 고르지 않고 다른 칸으로 갔는데 부가3 칸이 '${await a3.inputValue()}'예요`);
      await a3.fill('');
      await a3.evaluate((e) => e.blur());
      check((await page.locator('#inv-consult .cs-list:not([hidden])').count()) === 0, '부가3 목록이 열린 채 남았어요');
    }
    const cmpCards = page.locator('#csResult .cs-cmpcard');
    check((await cmpCards.count()) === 3, `3사 비교 카드가 ${await cmpCards.count()}장이에요`);
    // 전체 점검 CONSULT-3: 기변인 채 다른 통신사 카드를 누르면 유형이 이동으로 바뀌어요(그 카드는 번호이동으로 계산한 값이에요).
    await page.locator('#inv-consult .cs-f[data-f="typ"] .seg button[data-v="chg"]').click();
    await page.waitForFunction(() => document.getElementById('typ').value === 'chg');
    await page.locator('#csResult button.cs-cmpcard[data-c="KT"]').click();
    await page.waitForFunction(() => document.getElementById('car').value === 'KT');
    check((await page.locator('#typ').inputValue()) === 'mnp', `기변인 채 다른 통신사 카드를 눌렀는데 유형이 '${await page.locator('#typ').inputValue()}'예요`);
    // cmp_back_keeps_chg(설치 전 점검 PCCONSULT-10): 기변 손님이 다른 통신사 카드를 보고 제 통신사 카드로 돌아오면 유형도 기변으로 돌아와요(둘을
    // 거쳐도, 거기서 요금제 · 보험 · 색상 · 용량을 바꿔 봐도). 다녀오는 사이 유형 · 통신사 · 단말을 손으로 골랐으면 그대로 둬요. 끝나면 다시
    // KT · 이동이에요(아래 걸음이 KT 견적을 봐요).
    {
      const goCard = async (car) => {
        await page.locator(`#csResult button.cs-cmpcard[data-c="${car}"]`).click();
        await page.waitForFunction((c) => document.getElementById('car').value === c, car);
        return page.locator('#typ').inputValue();
      };
      const typBtn = (v) => page.locator(`#inv-consult .cs-f[data-f="typ"] .seg button[data-v="${v}"]`);
      check((await goCard('LGUPLUS')) === 'mnp', 'KT 카드 다음에 LG 카드를 눌렀는데 유형이 이동이 아니에요');
      const back = await goCard('SKT');
      check(back === 'chg' && (await typBtn('chg').getAttribute('aria-pressed')) === 'true', `기변 손님이 다른 통신사 카드를 보고 돌아왔는데 유형이 '${back}'예요`);
      check((await page.locator('#csInfo .cs-dev .sub').first().textContent()).includes('기변'), `돌아온 뒤 견적의 유형: ${await page.locator('#csInfo .cs-dev .sub').first().textContent()}`);
      check((await goCard('KT')) === 'mnp', '다시 KT 카드를 눌렀는데 유형이 이동이 아니에요');
      const pickOther = async (id) => page.locator(`#${id}`)
        .selectOption(await page.locator(`#${id}`).evaluate((e) => [...e.options].map((o) => o.value).find((v) => v && v !== e.value)));
      const capOther = () => page.locator('#inv-consult .cs-f[data-f="devq"] .cs-caps button[aria-pressed="false"]').first().click();
      const devKt = await devq.inputValue();
      for (const [what, tryIt] of [
        ['요금제를 바꿔', () => pickOther('plan')],
        ['보험을 바꿔', () => pickOther('ins')],
        ['색상을 골라', () => page.locator('#inv-consult .cs-col button').first().click()],
        ['용량 단추를 눌러', capOther],
      ]) {
        await tryIt();
        const typBack = await goCard('SKT');
        check(typBack === 'chg', `기변 손님이 KT 카드에서 ${what} 보고 SK 카드로 돌아왔는데 유형이 '${typBack}'예요`);
        check((await goCard('KT')) === 'mnp', `${what} 보고 다시 KT 카드를 눌렀는데 유형이 이동이 아니에요`);
      }
      await capOther();
      check((await devq.inputValue()) === devKt, `용량 단추로 되돌린 단말이 '${await devq.inputValue()}'예요(${devKt})`);
      await typBtn('new').click();
      await page.waitForFunction(() => document.getElementById('typ').value === 'new');
      await typBtn('mnp').click();
      await page.waitForFunction(() => document.getElementById('typ').value === 'mnp');
      check((await goCard('SKT')) === 'mnp', '유형을 손으로 골랐는데 제 통신사 카드가 유형을 바꿨어요');
      check((await goCard('KT')) === 'mnp', '이동인 채 KT 카드를 눌렀는데 유형이 바뀌었어요');
      // 판매구분 · 통신사 단추를 손으로 누르거나 단말을 새로 고르면(다음 손님일 수 있어요) 기변이었다는 기억을 버려요.
      for (const [what, byHand] of [
        ['판매구분을 세컨으로 바꿨다 왔는데', async () => {
          await page.locator('#sk').selectOption('s');
          await page.waitForFunction(() => document.getElementById('devq').value === '');
          await page.locator('#sk').selectOption('m');
          await page.waitForFunction((d) => document.getElementById('devq').value === d, devKt);
        }],
        ['통신사 단추로 LG를 골랐는데', async () => {
          await page.locator('#inv-consult .cs-f[data-f="car"] .seg button[data-v="LGUPLUS"]').click();
          await page.waitForFunction(() => document.getElementById('car').value === 'LGUPLUS');
        }],
        ['단말을 새로 골랐는데', async () => {
          await devq.fill('');
          await devq.pressSequentially('S25');
          await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 S25 512G' }).first().click();
          await page.waitForFunction(() => document.getElementById('devq').value.includes('512'));
        }],
      ]) {
        await goCard('SKT');
        await typBtn('chg').click();
        await page.waitForFunction(() => document.getElementById('typ').value === 'chg');
        await goCard('KT');
        await byHand();
        const typHand = await goCard('SKT');
        check(typHand === 'mnp', `${what} SK 카드가 유형을 '${typHand}'로 바꿨어요`);
      }
      await goCard('KT');
      await capOther();
      check((await devq.inputValue()) === devKt && (await page.locator('#typ').inputValue()) === 'mnp', `끝난 뒤 KT 견적의 단말이 '${await devq.inputValue()}'예요(${devKt})`);
    }
    const bandCash = await csBand.textContent();
    await page.locator('#pay').selectOption('할부');
    await page.waitForFunction((t) => document.getElementById('consult-band').textContent !== t, bandCash);
    check(!(await bandSum.textContent()).includes('현금가'), `할부인데 띠에 현금가: ${await bandSum.textContent()}`);
    check((await optSmall.allTextContents()).every((t) => t.startsWith('할부원금 ')), `할부인데 큰 칸 글: ${JSON.stringify(await optSmall.allTextContents())}`);
    await page.locator('#inv-consult details[data-g="요금제 변경 시"] > summary').click();
    const chPlanVals = await page.locator('#chPlan option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean));
    check(chPlanVals.length > 0, '바꿀 요금제 칸이 비었어요');
    await page.locator('#chPlan').selectOption(chPlanVals[chPlanVals.length - 1]);
    await page.locator('#csResult .cs-planbox .cs-tot').waitFor();
    check((await page.locator('#csResult table.cs-plan thead th').count()) > 2, '월 납부 표 머리 칸이 둘뿐이에요');
    check((await page.locator('#csResult .cs-planbox').textContent()).includes('월 합계'), '월 납부 표에 월 합계가 없어요');
    await page.locator('#btn-band-copy').click();
    await page.locator('#csCopied', { hasText: '복사했어요' }).waitFor();
    const shared = (await calls()).filter((c) => c.name === 'plugin:boxscan|share').pop();
    check(shared && shared.args.copy === true && shared.args.text.split('\n')[0].startsWith('[KT '), `견적 문구 보내기: ${shared && JSON.stringify(shared.args).slice(0, 80)}`);
    await button('이어서 유선 상담').click();
    await page.waitForFunction(() => document.getElementById('sk').value === 'w');
    check(await csBand.isHidden() || !(await csBand.textContent()).includes('공시'), `유선인데 띠가 모바일 꼴이에요: ${await csBand.textContent()}`);
    await page.locator('#sk').selectOption('m');
    await devq.fill('');
    await devq.pressSequentially('S25');
    await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 S25 256G' }).first().click();
    await csOpts.first().waitFor();
    // 용량 단추: 단말 칸 바로 아래, 누르면 같은 기종 다른 용량으로 바뀌어요.
    const caps = page.locator('#inv-consult .cs-f[data-f="devq"] .cs-caps button');
    check(JSON.stringify(await caps.allTextContents()) === JSON.stringify(['256GB', '512GB']), `용량 단추: ${JSON.stringify(await caps.allTextContents())}`);
    check((await caps.nth(0).getAttribute('aria-pressed')) === 'true', '지금 용량이 눌려 있지 않아요');
    // 전체 점검 CONSULT-6: 용량 단추는 고른 요금제를 기본값으로 되돌리지 않아요(같은 조건으로 용량만 견줘요).
    const planKeep = await page.locator('#plan').evaluate((el) => [...el.options].map((o) => o.value).find((v) => v && v !== el.value));
    check(!!planKeep, '기본 요금제 말고 고를 요금제가 없어요');
    await page.locator('#plan').selectOption(planKeep);
    await page.waitForFunction((v) => document.getElementById('plan').value === v, planKeep);
    await caps.nth(1).click();
    await page.waitForFunction(() => document.getElementById('devq').value.includes('512'));
    check((await caps.nth(1).getAttribute('aria-pressed')) === 'true', '고른 용량이 눌려 있지 않아요');
    check((await page.locator('#plan').inputValue()) === planKeep, `용량 단추를 누르니 고른 요금제 '${planKeep}'가 '${await page.locator('#plan').inputValue()}'로 바뀌었어요`);
    check((await page.locator('#csResult .cs-quote .dev').textContent()).includes('512GB'), '용량을 바꿨는데 결과 단말이 그대로예요');
    await button('새 상담').click();
    await page.locator('#csResult .cs-empty').waitFor();
    check((await devq.inputValue()) === '', `새 상담인데 단말 칸이 '${await devq.inputValue()}'예요`);
    check((await page.locator('#csResult .cs-empty').textContent()) === '단말을 검색해서 골라 주세요.', '새 상담 결과 글이 달라요');
    check(await csBand.isHidden(), '새 상담인데 월 합계 띠가 보여요');
    await clean(step);

    step = '29b. consult stale: 오늘 자료가 아니면 머리에 노란 줄';
    await open('stale-sales');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    const staleLine = page.locator('#inv-consult .cs-head .cs-stale');
    await staleLine.waitFor();
    check(/^오늘 자료가 아니에요 \(\d+월 \d+일 09:15 기준\)$/.test(await staleLine.textContent()), `노란 줄: ${await staleLine.textContent()}`);
    await clean(step);

    step = '29b-2. consult notes: 서버가 묶은 알림은 한 줄로 보이고 누르면 단말 코드가 펼쳐져요';
    // 최종 점검 SRVSALES-1(검토 반영, PC와 같은 규칙): 줄바꿈 앞만 보이고, 뒤는 눌러야 보여요. 묶는 일은 서버가 해요(t72).
    await open('home');
    await visible('inv-home');
    const foldCodes = 'SM-T05 · SM-T06 · SM-T07 · SM-T08 · SM-T09';
    const foldNotes = ['SK 단말 5개 공시는 12월 4일 14:05 자료예요', 'SK 공시가 대부분 0원으로 왔어요. 공시를 확인하고 상담해요'];
    await page.evaluate(([one, zero, codes]) => { window.__gp_sales.snap.notes = [`${one}\n${codes}`, zero]; }, [...foldNotes, foldCodes]);
    await button('상담').click();
    await visible('inv-consult');
    await page.locator('#inv-consult .cs-asof-note', { hasText: foldNotes[1] }).waitFor();
    const foldLine = page.locator('#inv-consult details.cs-asof-note');
    check((await foldLine.count()) === 1, `접힌 알림이 ${await foldLine.count()}개예요`);
    check((await foldLine.locator('summary').textContent()) === foldNotes[0], `접힌 알림 글: ${await foldLine.locator('summary').textContent()}`);
    check(!(await foldLine.getByText(foldCodes, { exact: true }).isVisible()), '누르기 전인데 단말 코드가 보여요');
    await foldLine.locator('summary').click();
    check(await foldLine.getByText(foldCodes, { exact: true }).isVisible(), '눌러도 단말 코드가 안 보여요');
    check((await page.locator('#inv-consult p.cs-asof-note').allTextContents()).at(-1) === foldNotes[1], '묶이지 않은 알림이 한 줄 그대로가 아니에요');
    await clean(step);

    step = '29c. consult recent · cart: 최근 견적 10개 · 담기 · 한 번에 복사';
    await open('home');
    await visible('inv-home');
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
    await button('상담').click();
    await visible('inv-consult');
    await page.locator('#inv-consult .cs-f[data-f="car"] .seg button[data-v="SKT"]').click();
    await devq.click();
    await devq.pressSequentially('S25');
    await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 S25 256G' }).first().click();
    await csOpts.first().waitFor();
    const planWas = await page.locator('#plan').inputValue();
    const devWas = await devq.inputValue();
    // 최근 견적: [견적 복사]를 하면 한 줄(이 폰 localStorage 'gp_sales_recent')
    const recentBox = page.locator('#inv-consult details.cs-recentbox');
    check((await recentBox.locator('summary').textContent()) === '최근 견적 0', `최근 견적 머리: ${await recentBox.locator('summary').textContent()}`);
    await page.locator('#btn-band-copy').click();
    await page.locator('#csCopied', { hasText: '복사했어요' }).waitFor();
    check((await recentBox.locator('summary').textContent()) === '최근 견적 1', `복사 뒤 최근 견적 머리: ${await recentBox.locator('summary').textContent()}`);
    check(await page.evaluate(() => JSON.parse(localStorage.getItem('gp_sales_recent')).length === 1), '최근 견적이 localStorage에 없어요');
    await button('새 상담').click();
    await page.locator('#csResult .cs-empty').waitFor();
    await recentBox.locator('summary').click();
    const recentItems = recentBox.locator('.cs-recent li');
    check((await recentItems.count()) === 1 && (await recentItems.first().textContent()).includes('S25'), `최근 견적 줄: ${await recentItems.allTextContents()}`);
    await recentItems.first().getByRole('button', { name: '불러오기', exact: true }).click();
    await csOpts.first().waitFor();
    check((await devq.inputValue()) === devWas, `불러온 단말: ${await devq.inputValue()}`);
    check((await page.locator('#plan').inputValue()) === planWas, `불러온 요금제: ${await page.locator('#plan').inputValue()}`);
    check((await page.locator('#recentMsg').textContent()).startsWith('불러왔어요 · '), `불러오기 글: ${await page.locator('#recentMsg').textContent()}`);
    // 담기: 모바일 한 줄 → [이어서 세컨 상담](같은 견적은 또 담지 않아요) → 세컨 한 줄
    await button('담기').click();
    const cart = page.locator('#inv-consult .cs-cart');
    await cart.waitFor();
    check((await cart.locator('li').count()) === 1, `담은 견적 ${await cart.locator('li').count()}줄`);
    await button('이어서 세컨 상담').click();
    await page.waitForFunction(() => document.getElementById('sk').value === 's');
    check((await cart.locator('li').count()) === 1, `[이어서]가 같은 견적을 또 담았어요(${await cart.locator('li').count()}줄)`);
    await devq.click();
    await devq.pressSequentially('워치8');
    await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '워치8' }).first().click();
    await csOpts.first().waitFor();
    // 전체 점검 2차 UX-5 · APPSALES-7: 세컨 견적에서도 [이어서 유선 상담]이 있어요(PC와 같은 규칙). 세컨 다음 세컨은 없어요.
    const nextBtns = page.locator('#inv-consult .cs-btns');
    check((await nextBtns.getByRole('button', { name: '이어서 유선 상담', exact: true }).count()) === 1, '세컨 견적에 [이어서 유선 상담]이 없어요');
    check((await nextBtns.getByRole('button', { name: '이어서 세컨 상담', exact: true }).count()) === 0, '세컨 견적에 [이어서 세컨 상담]이 있어요');
    await button('담기').click();
    await page.waitForFunction(() => document.querySelectorAll('#inv-consult .cs-cart li').length === 2);
    check((await cart.locator('h4').textContent()) === '담은 견적 2', `담은 견적 머리: ${await cart.locator('h4').textContent()}`);
    const lineTotals = (await cart.locator('li .n').allTextContents()).map((t) => Number(t.replace(/[^\d]/g, '')));
    const sumText = await cart.locator('.cs-cart-sum strong').textContent();
    check(Number(sumText.replace(/[^\d]/g, '')) === lineTotals[0] + lineTotals[1], `담은 견적 합계: ${sumText} / ${lineTotals}`);
    await cart.getByRole('button', { name: '한 번에 복사', exact: true }).click();
    await cart.locator('[role="status"]', { hasText: '복사했어요' }).waitFor();
    const cartShare = (await calls()).filter((c) => c.name === 'plugin:boxscan|share').pop();
    const heads = cartShare.args.text.split('\n').filter((l) => l.startsWith('['));
    check(heads.length === 2 && cartShare.args.text.includes('\n\n['), `한 번에 복사 글: ${JSON.stringify(heads)}`);
    check(await page.evaluate(() => JSON.parse(sessionStorage.getItem('gp_sales_cart')).length === 2), '담기가 sessionStorage에 없어요');
    // 전체 점검 2차 UX-13: 두 줄부터 [비우기]는 한 번 물어요. [취소]면 그대로예요.
    const askSheet = page.locator('#confirm-sheet');
    await cart.getByRole('button', { name: '비우기', exact: true }).click();
    await askSheet.waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === '담은 견적 2개를 모두 비울까요?', `[비우기] 물음: ${await page.locator('#confirm-text').textContent()}`);
    await page.locator('#btn-confirm-cancel').click();
    await askSheet.waitFor({ state: 'hidden' });
    check((await cart.locator('li').count()) === 2, `[취소]인데 담은 견적이 ${await cart.locator('li').count()}줄이에요`);
    await cart.locator('li').first().getByRole('button', { name: '빼기', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('#inv-consult .cs-cart li').length === 1);
    // 복사 1 + 세컨 1. 불러와 담은 것은 복사한 것과 같은 견적이라 한 줄로 옮겨요(자동 표시만 달라요, 전체 점검 S1-4 · PC와 같은 규칙).
    check((await recentBox.locator('summary').textContent()) === '최근 견적 2', `담은 뒤 최근 견적 머리: ${await recentBox.locator('summary').textContent()}`);
    // 한 줄은 [빼기]와 같아 묻지 않고 바로 비워요.
    await cart.getByRole('button', { name: '비우기', exact: true }).click();
    check(await cart.isHidden(), '비웠는데 담은 견적이 보여요');
    check(await askSheet.isHidden(), '한 줄 [비우기]인데 물어봤어요');
    // [확인]이면 모두 비워요.
    await button('담기').click();
    await button('담기').click();
    await page.waitForFunction(() => document.querySelectorAll('#inv-consult .cs-cart li').length === 2);
    await cart.getByRole('button', { name: '비우기', exact: true }).click();
    await askSheet.waitFor({ state: 'visible' });
    await page.locator('#btn-confirm-ok').click();
    await page.waitForFunction(() => document.querySelector('#inv-consult .cs-cart').hidden);
    check(await page.evaluate(() => JSON.parse(sessionStorage.getItem('gp_sales_cart')).length === 0), '[확인]인데 담은 견적이 남았어요');
    await clean(step);

    step = '29d. consult no storage: 저장소가 막혀도 상담은 돼요';
    await open('no-storage');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await devq.click();
    await devq.pressSequentially('S25');
    await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 S25 256G' }).first().click();
    await csOpts.first().waitFor();
    await page.locator('#btn-band-copy').click();
    await page.locator('#csCopied', { hasText: '복사했어요' }).waitFor();
    await button('담기').click();
    await page.locator('#csCopied', { hasText: '이 폰은 담기를 할 수 없어요' }).waitFor();
    check((await page.locator('#inv-consult .cs-recentbox summary').textContent()) === '최근 견적 0', '막힌 저장소인데 최근 견적이 있어요');
    await clean(step);

    step = '29e. 작은 폰(360)에서 월 납부 표의 변경 후 금액이 잘리지 않아요(HANDAPP-12)';
    {
      // plan_table_fits_small_phone: 표는 옆으로 밀 수 있지만 그런 표시가 없어서, 잘린 금액('89,0')이 다른 금액으로 보였어요.
      const vpPlan = page.viewportSize();
      await page.setViewportSize({ width: 360, height: 640 });
      const planBoxOpen = async (benefit) => {
        await open('home');
        await visible('inv-home');
        // 혜택 이름(요금제 이름 뒤 괄호)이 긴 요금제: '요금제 혜택' 줄은 금액이 아니라 글이라 길어질 수 있어요.
        if (benefit) await page.evaluate((b) => { for (const p of window.__gp_sales.snap.car.KT.plans) p[1] = p[1].replace(/\(유튜브 프리미엄\)/, `(${b})`); }, benefit);
        await button('상담').click();
        await visible('inv-consult');
        await page.locator('#car').selectOption('KT');
        await devq.click();
        await devq.pressSequentially('S25');
        await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 S25 256G' }).first().click();
        await csOpts.first().waitFor();
        await page.locator('#inv-consult details[data-g="요금제 변경 시"] > summary').click();
      };
      await planBoxOpen();
      const nextPlans = await page.locator('#chPlan option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean));
      await page.locator('#chPlan').selectOption(nextPlans[nextPlans.length - 1]);
      await page.locator('#csResult .cs-planbox .cs-tot').waitFor();
      const planFit = async (what) => {
        const r = await page.evaluate(() => {
          const t = document.querySelector('#csResult table.cs-plan');
          const box = t.closest('.scroll');
          const right = box.getBoundingClientRect().right;
          const amounts = [...t.querySelectorAll('td.n')];
          return {
            wide: box.scrollWidth, box: box.clientWidth, heads: [...t.querySelectorAll('thead th')].map((x) => x.textContent),
            cut: amounts.filter((x) => x.getBoundingClientRect().right > right + 0.5).length,
            // 금액은 줄을 바꾸지 않아요(한 줄 숫자가 둘로 갈라지면 다른 금액으로 읽혀요).
            split: amounts.filter((x) => /^[−\d,]+$/.test(x.firstChild.textContent)).filter((x) => { const g = document.createRange(); g.selectNodeContents(x.firstChild); return new Set([...g.getClientRects()].map((q) => Math.round(q.top))).size > 1; }).map((x) => x.textContent),
          };
        });
        check(r.heads.length === 3 && r.wide <= r.box && r.cut === 0 && r.split.length === 0, `${what}: 월 납부 표가 잘려요 ${JSON.stringify(r)}`);
      };
      for (const width of [360, 384, 412]) {
        await page.setViewportSize({ width, height: 640 });
        await planFit(`너비 ${width}`);
      }
      await growFont(1.3);
      for (const width of [360, 384, 412]) {
        await page.setViewportSize({ width, height: 640 });
        await planFit(`글씨 1.3배 · 너비 ${width}`);
      }
      await page.setViewportSize({ width: 360, height: 640 });
      await planBoxOpen('넷플릭스+유튜브 프리미엄');
      const longBen = async (id) => page.locator(`#${id}`).selectOption(await page.locator(`#${id} option`).evaluateAll((os) => os.find((o) => o.textContent.startsWith('넷플릭스+유튜브 프리미엄')).value));
      await page.locator('#plan').selectOption('초이스 베이직');
      await longBen('benefit');
      await page.locator('#chPlan').selectOption('초이스 스페셜');
      await longBen('chBen');
      const benRow = () => page.locator('#csResult table.cs-plan tr').filter({ hasText: '요금제 혜택' }).textContent();
      check((await benRow()) === '요금제 혜택넷플릭스+유튜브 프리미엄넷플릭스+유튜브 프리미엄', `혜택 이름이 긴 줄: ${await benRow()}`);
      await planFit('혜택 이름이 긴 요금제');
      await growFont(1.3);
      await planFit('글씨 1.3배 · 혜택 이름이 긴 요금제');
      await page.setViewportSize(vpPlan);
      await clean(step);
    }

    step = '30. consult info: 단말 사진 · 요금제 · 유선 · 카드 정보';
    await open('home');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await page.locator('#car').selectOption('SKT');
    await devq.click();
    await devq.pressSequentially('S25');
    await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 S25 256G' }).first().click();
    const IMG1 = '1'.repeat(64);
    const imgCalls = async (img) => (await calls()).filter((c) => c.name === 'inv_sales_img' && c.args.img === img).length;
    const pic = page.locator('#csInfo .cs-dev .cs-pic img');
    await page.waitForFunction(() => {
      const i = document.querySelector('#csInfo .cs-dev .cs-pic img');
      return !!i && !i.hidden && i.src.startsWith('data:image/png;base64,') && i.complete && i.naturalWidth > 0;
    });
    check((await imgCalls(IMG1)) === 1, `단말 사진을 ${await imgCalls(IMG1)}번 불렀어요`);
    // 색상 단추는 단말 칸 바로 아래(화면 U4), 사진은 정보 칸에 그대로
    check((await page.locator('#csInfo .cs-col').count()) === 0, '정보 칸에 색상 단추가 남았어요');
    const colBtns = page.locator('#inv-consult .cs-f[data-f="devq"] .cs-col button');
    check((await colBtns.count()) === 2, `색상 단추가 ${await colBtns.count()}개예요`);
    // 전체 점검 CONSULT-1: 고르기 전에는 눌린 색상 단추가 없고 '색상을 골라 주세요'가 보여요(사진만 첫 색으로 대신 보여요).
    const colHint = page.locator('#inv-consult .cs-f[data-f="devq"] .cs-col .cs-col-hint');
    check((await page.locator('#inv-consult .cs-f[data-f="devq"] .cs-col button[aria-pressed="true"]').count()) === 0, '색상을 고르지 않았는데 눌린 색상 단추가 있어요');
    check(await colHint.isVisible(), "색상을 고르지 않았는데 '색상을 골라 주세요'가 없어요");
    await colBtns.nth(1).click();
    await page.locator('#csInfo .cs-dev .noimg').waitFor();
    check((await pic.count()) === 0, '둘째 색(사진 없음)인데 첫째 사진이 남았어요');
    check((await colBtns.nth(1).getAttribute('aria-pressed')) === 'true', '둘째 색이 골라지지 않았어요');
    check((await colHint.count()) === 0, '색상을 골랐는데 안내가 남았어요');
    await colBtns.nth(0).click();
    await pic.waitFor();
    await page.locator('#pay').selectOption('할부');
    await page.locator('#pay').selectOption('현금');
    await pic.waitFor();
    check((await imgCalls(IMG1)) === 1, `현금↔할부 뒤 같은 사진을 ${await imgCalls(IMG1)}번 불렀어요`);
    // 전체 점검 CONSULT-1: 색상을 고른 뒤 그 색상이 없는 다른 기종으로 바꾸면 색상은 따라가지 않아요(되돌아와도 다시 골라야 해요).
    const colOn = page.locator('#inv-consult .cs-f[data-f="devq"] .cs-col button[aria-pressed="true"]');
    const colNames = () => page.locator('#inv-consult .cs-f[data-f="devq"] .cs-col button').allTextContents();
    await colBtns.nth(1).click();
    await colOn.waitFor();
    const colPicked = await colOn.textContent();
    const devBack = await devq.inputValue();
    await devq.click();
    await devq.fill('');
    await devq.pressSequentially('아이폰 16');
    await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '아이폰 16 Pro 256G' }).first().click();
    await page.waitForFunction(() => document.getElementById('devq').value.includes('아이폰 16'));
    await page.waitForFunction((c) => {
      const bs = [...document.querySelectorAll('#inv-consult .cs-f[data-f="devq"] .cs-col button')];
      return bs.length === 2 && bs.every((b) => b.textContent !== c);
    }, colPicked);
    check((await colOn.count()) === 0, `그 색상이 없는 기종으로 바꿨는데 눌린 색상 단추가 있어요: ${JSON.stringify(await colNames())}`);
    check(await colHint.isVisible(), "다른 기종으로 바꿨는데 '색상을 골라 주세요'가 없어요");
    await devq.click();
    await devq.fill('');
    await devq.pressSequentially('S25');
    await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 S25 256G' }).first().click();
    await page.waitForFunction((d) => document.getElementById('devq').value === d, devBack);
    await page.waitForFunction((c) => [...document.querySelectorAll('#inv-consult .cs-f[data-f="devq"] .cs-col button')].some((b) => b.textContent === c), colPicked);
    check((await colOn.count()) === 0, '다른 기종에 다녀왔는데 앞에서 고른 색상이 남아 있어요');
    check(await colHint.isVisible(), "색상이 비었는데 '색상을 골라 주세요'가 없어요");
    await colBtns.nth(0).click();
    await pic.waitFor();
    const csPi = page.locator('#csInfo .cs-pi');
    await csPi.locator('.pch').first().waitFor();
    check((await csPi.locator('.pch strong').first().textContent()) === '통화', '요금제 정보 첫 줄이 통화가 아니에요');
    check((await csPi.locator('.ptx').first().textContent()).startsWith(`${BAD}요금제 안내 첫 줄`), '요금제 설명 글이 글자 그대로가 아니에요');
    await page.locator('#card').selectOption('제휴카드');
    // 사장님 기본 검사 ①: 카드 종류는 카드사별 묶음 이름표로 나뉘어요(지어낸 자료: 삼성 · 현대, BC는 관리자가 숨김).
    await page.locator('#cardSel optgroup').first().waitFor({ state: 'attached' });
    const cardGroups = await page.locator('#cardSel optgroup').evaluateAll((gs) => gs.map((g) => g.label));
    check(JSON.stringify(cardGroups) === JSON.stringify(['삼성', '현대']), `카드 묶음 이름표: ${JSON.stringify(cardGroups)}`);
    if (!(await page.locator('#cardSel').inputValue())) {
      const cardVals = await page.locator('#cardSel option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean));
      await page.locator('#cardSel').selectOption(cardVals[0]);
    }
    const csCard = page.locator('#csInfo .cs-card');
    await csCard.waitFor();
    const cardUrl = await csCard.locator('.cs-url').textContent();
    check(cardUrl.startsWith('https://example.com/'), `카드 신청 주소: ${cardUrl}`);
    check((await csCard.locator('a').count()) === 0, '카드 주소가 링크예요');
    await csCard.getByRole('button', { name: '주소 복사', exact: true }).click();
    await csCard.locator('[role="status"]', { hasText: '복사했어요' }).waitFor();
    const urlShare = (await calls()).filter((c) => c.name === 'plugin:boxscan|share').pop();
    check(urlShare && urlShare.args.text === cardUrl && urlShare.args.copy === true, `주소 복사: ${urlShare && JSON.stringify(urlShare.args)}`);
    // 폰 너비(390)에서 카드 줄이 붙은 월 납부 표가 화면을 옆으로 밀지 않아요(표만 옆으로 밀려요).
    const wide = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    const hOver = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    await page.setViewportSize(wide);
    check(hOver <= 0, `폰 너비에서 화면이 옆으로 ${hOver}px 넘쳐요`);
    await page.locator('#sk').selectOption('w');
    const inetVals = await page.locator('#inet option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean));
    await page.locator('#inet').selectOption(inetVals[0]);
    await page.locator('#csInfo .cs-pi .wit .ptx').first().waitFor();
    check((await page.locator('#csInfo .cs-pi h4').first().textContent()) === '인터넷·TV 상품 정보', '유선 정보 제목이 달라요');
    check((await page.locator('#csInfo .cs-pi .wit .ptx').first().textContent()).endsWith(' 안내'), '인터넷 상품 설명이 없어요');
    // color_waits_for_list(설치 전 점검 APPSALE-3, PC와 같은 규칙): 같은 기종의 다른 용량 · 통신사로 바꿨는데 색상 목록을 아직 모르면 고른 색을 바로
    // 지우지 않고, 상세가 온 뒤 다시 봐요. 자료에서 512GB의 색상을 빼고 그 상세 답은 붙잡아 뒀다가 놓아요. 못 받으면(null) 지워요.
    {
      const pressed = () => page.locator('#inv-consult .cs-f[data-f="devq"] .cs-col button[aria-pressed="true"]').allTextContents();
      const capBtn = (code) => page.locator(`#inv-consult .cs-f[data-f="devq"] .cs-caps button[data-code="${code}"]`);
      const colTry = async (list) => {
        await open('home');
        await visible('inv-home');
        await page.evaluate((cols) => {
          const c = window.__gp_sales.snap.colors;
          c['SM-S931N'] = [['블랙', null], ['화이트', null]];
          delete c['SM-S931N512'];
          const real = window.__fake.inv_sales_detail;
          window.__fake.inv_sales_detail = (a) => (a.kind === 'device' && a.params.code === 'SM-S931N512'
            ? new Promise((ok, no) => {
              window.__colGo = () => {
                window.__colGo = null;
                if (cols) ok({ name: '갤럭시 S25 512GB', maker: '삼성', net: '5G', spec: [], colors: cols.map((x) => [x, null]) });
                else no({ code: 'offline', message: '서버에 연결하지 못했어요', retry_after_s: null });
              };
            })
            : real(a));
        }, list);
        await button('상담').click();
        await visible('inv-consult');
        await page.locator('#car').selectOption('SKT');
        await devq.click();
        await devq.pressSequentially('S25');
        await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 S25 256G' }).first().click();
        await page.locator('#inv-consult .cs-f[data-f="devq"] .cs-col button[data-col="블랙"]').click();
        await capBtn('SM-S931N512').click();
        await page.waitForFunction(() => document.getElementById('devq').value.includes('SM-S931N512') && !!window.__colGo);
        await page.evaluate(() => window.__colGo());
      };
      await colTry(['블랙', '화이트']);
      await colBtns.first().waitFor();
      check(JSON.stringify(await pressed()) === JSON.stringify(['블랙']), `색상 목록을 아직 모르는 용량으로 바꿨는데 고른 색상이 지워졌어요(눌린 색 ${JSON.stringify(await pressed())})`);
      check((await colHint.count()) === 0, "고른 색상이 그대로인데 '색상을 골라 주세요'가 보여요");
      // 3사 비교 카드로 같은 기종의 다른 통신사로 가도 같아요.
      await page.locator('#csResult button.cs-cmpcard[data-c="LGUPLUS"]').click();
      await page.waitForFunction(() => document.getElementById('car').value === 'LGUPLUS' && !!window.__colGo);
      await page.evaluate(() => window.__colGo());
      await colBtns.first().waitFor();
      check(JSON.stringify(await pressed()) === JSON.stringify(['블랙']), `3사 비교로 통신사를 바꿨는데 고른 색상이 지워졌어요(눌린 색 ${JSON.stringify(await pressed())})`);
      // 온 목록에 없는 색이면 그때 지우고 고르라고 해요(접수로 가지 않게 정말 지워서, 256GB로 돌아가도 눌린 색이 없어요).
      await colTry(['화이트']);
      await colBtns.first().waitFor();
      check((await pressed()).length === 0 && await colHint.isVisible(), `512GB에 없는 색인데 그대로예요(눌린 색 ${JSON.stringify(await pressed())})`);
      await capBtn('SM-S931N').click();
      await colBtns.nth(1).waitFor();
      check((await pressed()).length === 0 && await colHint.isVisible(), `512GB에 없던 색이 지워지지 않고 남아 있었어요(눌린 색 ${JSON.stringify(await pressed())})`);
      // 못 받으면 있는 색인지 알 수 없어 지워요.
      await colTry(null);
      await page.waitForFunction(() => document.querySelector('#csInfo .cs-dev .noimg') && document.querySelector('#csInfo .cs-dev .noimg').textContent === '사진 없음');
      await capBtn('SM-S931N').click();
      await colBtns.first().waitFor();
      check((await pressed()).length === 0 && await colHint.isVisible(), `색상 목록을 못 받았는데 앞 색상이 남았어요(눌린 색 ${JSON.stringify(await pressed())})`);
      // 다른 기종으로 바꾸면 목록을 아직 몰라도 색은 따라가지 않아요(그 기종에 같은 이름의 색이 있어도 다시 골라요).
      await colBtns.first().click();
      check(JSON.stringify(await pressed()) === JSON.stringify(['블랙']), '256GB에서 블랙이 눌리지 않았어요');
      await devq.click();
      await devq.fill('');
      await devq.pressSequentially('울트라');
      await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 S25 울트라' }).first().click();
      await page.waitForFunction(() => document.getElementById('devq').value.includes('SM-S938N'));
      await colBtns.first().waitFor();
      check((await pressed()).length === 0 && await colHint.isVisible(), `다른 기종인데 앞 색상이 따라갔어요(눌린 색 ${JSON.stringify(await pressed())})`);
    }
    await clean(step);

    step = '31. consult refresh: 새 자료 알림 · 즐겨찾기 · 다시 앞으로 올 때 확인';
    await open('home');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await page.locator('#car').selectOption('SKT');
    await devq.click();
    await devq.pressSequentially('폴드7');
    await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 Z 폴드7' }).first().click();
    await page.locator('#pay').selectOption('할부');
    await csOpts.first().waitFor();
    await csBand.waitFor({ state: 'visible' });
    const devBefore = await devq.inputValue();
    const bandBefore = await csBand.textContent();
    await page.evaluate(() => window.__gp_sales_bump());
    await page.locator('#inv-consult .cs-again').click();
    const csBanner = page.locator('#inv-consult .cs-banner');
    await csBanner.waitFor();
    check((await csBanner.textContent()).startsWith('새 자료가 들어왔어요 · 12월 17일'), `새 자료 띠: ${await csBanner.textContent()}`);
    await page.waitForFunction((t) => document.getElementById('consult-band').textContent !== t, bandBefore);
    check((await devq.inputValue()) === devBefore, `새 자료 뒤 단말 칸이 '${await devq.inputValue()}'예요`);
    await csBanner.getByRole('button', { name: '닫기', exact: true }).click();
    check((await csBanner.count()) === 0, '닫았는데 새 자료 띠가 남았어요');
    const favPuts = async () => (await calls()).filter((c) => c.name === 'inv_sales_favs_put');
    const favMsg = page.locator('#favMsg');
    await page.locator('#favName').fill('갤럭시 기본');
    await button('즐겨찾기 저장').click();
    await page.locator('#favMsg', { hasText: '즐겨찾기 저장 · 갤럭시 기본' }).waitFor();
    let lastPut = (await favPuts()).pop();
    check(lastPut && lastPut.args.list.length === 1 && lastPut.args.list[0].name === '갤럭시 기본', `즐겨찾기 저장: ${lastPut && JSON.stringify(lastPut.args).slice(0, 80)}`);
    check(!JSON.stringify(lastPut.args.list[0].o).includes('갤럭시 기본'), '즐겨찾기 구성에 이름이 섞였어요');
    await button('새 상담').click();
    await page.locator('#csResult .cs-empty').waitFor();
    await page.locator('#car').selectOption('KT');
    // 전체 점검 CONSULT-4: 앞 상담에서 꺼 둔 추가지원금이 즐겨찾기 견적에 섞이지 않아요.
    await page.locator('#extOn').click();
    await page.waitForFunction(() => document.getElementById('extOn').getAttribute('aria-pressed') === 'false');
    const favItem = page.locator('#inv-consult .cs-favs li', { hasText: '갤럭시 기본' });
    await favItem.getByRole('button', { name: '불러오기', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('car').value === 'SKT');
    check((await devq.inputValue()) === devBefore, `불러온 단말이 '${await devq.inputValue()}'예요`);
    check((await page.locator('#extOn').getAttribute('aria-pressed')) === 'true', '즐겨찾기를 불렀는데 앞 상담에서 끈 추가지원금이 그대로 꺼져 있어요');
    check((await favMsg.textContent()) === '즐겨찾기 불러옴 · 갤럭시 기본', `불러오기 글: ${await favMsg.textContent()}`);
    // 전체 점검 2차 UX-13: 즐겨찾기 [삭제]는 한 번 물어요. [취소]면 그대로(저장도 부르지 않아요), [확인]이면 지워요.
    const favAskSheet = page.locator('#confirm-sheet');
    const putsBeforeDel = (await favPuts()).length;
    await favItem.getByRole('button', { name: '삭제', exact: true }).click();
    await favAskSheet.waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === "즐겨찾기 '갤럭시 기본'을(를) 지울까요?", `[삭제] 물음: ${await page.locator('#confirm-text').textContent()}`);
    await page.locator('#btn-confirm-cancel').click();
    await favAskSheet.waitFor({ state: 'hidden' });
    check((await favItem.count()) === 1 && (await favPuts()).length === putsBeforeDel, '[취소]인데 즐겨찾기가 지워졌어요');
    await favItem.getByRole('button', { name: '삭제', exact: true }).click();
    await favAskSheet.waitFor({ state: 'visible' });
    await page.locator('#btn-confirm-ok').click();
    await page.locator('#inv-consult .cs-favs li', { hasText: '저장한 즐겨찾기가 없어요.' }).waitFor();
    lastPut = (await favPuts()).pop();
    check(lastPut.args.list.length === 0, `지운 뒤 목록: ${JSON.stringify(lastPut.args.list)}`);
    await page.locator('#favName').fill('');
    await button('즐겨찾기 저장').click();
    await page.locator('#favMsg', { hasText: '즐겨찾기 저장 · ' }).waitFor();
    lastPut = (await favPuts()).pop();
    const autoName = lastPut.args.list[0] && lastPut.args.list[0].name;
    check(autoName && autoName.includes('폴드7') && [...autoName].length <= 40, `이름 없이 저장한 이름: ${autoName}`);
    check((await favMsg.textContent()) === `즐겨찾기 저장 · ${autoName}`, `자동 이름 저장 글: ${await favMsg.textContent()}`);
    await button('새 상담').click();
    await page.locator('#csResult .cs-empty').waitFor();
    await button('즐겨찾기 저장').click();
    await page.locator('#favMsg', { hasText: '즐겨찾기로 둘 상품(단말·요금제 또는 유선 상품)을 먼저 골라 주세요' }).waitFor();
    check((await favPuts()).length === 3, `고른 것 없이 저장했는데 저장을 불렀어요(${(await favPuts()).length})`);
    // 앱이 다시 앞으로 오면(visibilitychange): 60초 안에는 확인하지 않고, 지나면 한 번 확인해요.
    const reSync = await page.evaluate(() => {
      const n = () => window.__calls.filter((c) => c.name === 'inv_sales_sync').length;
      const a = n();
      document.dispatchEvent(new Event('visibilitychange'));
      const b = n();
      const real = Date.now;
      Date.now = () => real() + 61000;
      document.dispatchEvent(new Event('visibilitychange'));
      return [b - a, n() - b];
    });
    check(reSync[0] === 0 && reSync[1] === 1, `다시 앞으로 올 때 확인 수: ${JSON.stringify(reSync)}`);
    // plan_gone_says(설치 전 점검 PCCONSULT-4): 손으로 고른 요금제 · 즐겨찾기에 저장한 요금제가 오늘 자료에 없으면 기본 요금제가 들어가요. 말없이
    // 바뀌지 않게 새 자료 띠 · 즐겨찾기 글에 알려요. 요금제가 그대로 있거나 기본 요금제를 쓰던 상담이면 전과 같은 글이에요.
    {
      await open('home');
      await visible('inv-home');
      await page.evaluate(() => {
        // 판 번호(__planId)와 닫을 SKT 요금제 이름(__planShut)을 시험이 정해요(닫힘 = 줄의 여섯째 값 'N').
        const real = window.__fake.inv_sales_sync;
        window.__planId = 41;
        window.__planShut = [];
        window.__fake.inv_sales_sync = (a) => {
          const r = real({ haveId: null, haveRev: a.haveRev });
          r.id = r.snap.id = window.__planId;
          for (const p of r.snap.car.SKT.plans) if (window.__planShut.some((n) => p[1].startsWith(n))) p[5] = 'N';
          if (a.haveId === r.id) delete r.snap;
          return r;
        };
      });
      await button('상담').click();
      await visible('inv-consult');
      const pickFold = async () => {
        await page.locator('#car').selectOption('SKT');
        await devq.click();
        await devq.fill('');
        await devq.pressSequentially('폴드7');
        await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 Z 폴드7' }).first().click();
        await csOpts.first().waitFor();
      };
      /** 새 자료(판 번호 · 닫은 요금제)를 받고 새 자료 띠 글을 돌려줘요. */
      const feed = async (planId, shut) => {
        await page.evaluate(([i, x]) => { window.__planId = i; window.__planShut = x; }, [planId, shut]);
        await page.locator('#inv-consult .cs-again').click();
        await csBanner.waitFor();
        const text = await csBanner.locator('span').textContent();
        await csBanner.getByRole('button', { name: '닫기', exact: true }).click();
        return text;
      };
      const PLAIN_BANNER = /^새 자료가 들어왔어요 · .+ 기준으로 다시 계산했어요$/;
      const loadRegular = async () => {
        await page.locator('#inv-consult .cs-favs li', { hasText: '레귤러세트' }).getByRole('button', { name: '불러오기', exact: true }).click();
        await page.waitForFunction(() => document.getElementById('devq').value.includes('폴드7'));
        return favMsg.textContent();
      };
      await pickFold();
      const planAuto = await page.locator('#plan').inputValue();
      await page.locator('#plan').selectOption('5GX 레귤러');
      check(planAuto === '5GX 프라임', `폴드7의 기본 요금제가 5GX 프라임이 아니에요(${planAuto})`);
      await page.locator('#favName').fill('레귤러세트');
      await button('즐겨찾기 저장').click();
      await page.locator('#favMsg', { hasText: '즐겨찾기 저장 · 레귤러세트' }).waitFor();
      const openText = await feed(42, []);
      check(PLAIN_BANNER.test(openText) && (await page.locator('#plan').inputValue()) === '5GX 레귤러', `요금제가 그대로 있는데 새 자료 띠: ${openText}`);
      check((await loadRegular()) === '즐겨찾기 불러옴 · 레귤러세트', `요금제가 그대로 있는데 불러오기 글: ${await favMsg.textContent()}`);
      const goneText = await feed(43, ['5GX 레귤러']);
      check((await page.locator('#plan').inputValue()) === '5GX 프라임', `닫힌 요금제 대신 들어간 요금제: ${await page.locator('#plan').inputValue()}`);
      check(/ 기준으로 다시 계산했어요 · 고른 요금제가 자료에서 빠져 기본 요금제로 바뀌었어요$/.test(goneText), `고른 요금제가 빠졌는데 새 자료 띠: ${goneText}`);
      check((await loadRegular()) === '즐겨찾기 불러옴 · 레귤러세트 · 저장한 요금제가 오늘 자료에 없어 5GX 프라임(으)로 바뀌었어요', `저장한 요금제가 빠졌는데 불러오기 글: ${await favMsg.textContent()}`);
      // 기본 요금제를 쓰던 상담(손으로 고르지 않음)은 새 기본 요금제로 바뀌어도 전과 같은 글이에요.
      await button('새 상담').click();
      await page.locator('#csResult .cs-empty').waitFor();
      await pickFold();
      const autoText = await feed(44, ['5GX 레귤러', '5GX 프라임']);
      check(PLAIN_BANNER.test(autoText) && (await page.locator('#plan').inputValue()) !== '5GX 프라임', `기본 요금제를 쓰던 상담인데 새 자료 띠: ${autoText}`);
      // 기본 요금제가 없는 단말(키즈)은 요금제 칸이 비어요. 바뀌었다고 하지 않고 빠졌다고만 해요.
      await feed(45, []);
      await devq.click();
      await devq.fill('');
      await devq.pressSequentially('포켓몬');
      await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '포켓몬' }).first().click();
      await page.waitForFunction(() => document.getElementById('devq').value.includes('ZEM-3') && document.getElementById('plan').value === '');
      const kidPlan = await page.locator('#plan option').evaluateAll((os) => os.map((o) => o.value).filter(Boolean)[0]);
      await page.locator('#plan').selectOption(kidPlan);
      const kidText = await feed(46, [kidPlan]);
      check(/ 기준으로 다시 계산했어요 · 고른 요금제가 자료에서 빠졌어요$/.test(kidText) && (await page.locator('#plan').inputValue()) === '', `기본 요금제가 없는 단말의 새 자료 띠: ${kidText}`);
    }
    await clean(step);

    step = '32. consult offline: 인터넷 없이 마지막 자료로 계산';
    await open('sales-offline');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    const offLine = page.locator('#inv-consult .cs-err');
    await offLine.waitFor();
    check((await offLine.textContent()).startsWith('서버에 닿지 않아요 · 12월'), `닿지 않음 띠: ${await offLine.textContent()}`);
    await devq.click();
    await devq.pressSequentially('S25');
    await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 S25 256G' }).first().click();
    await csOpts.first().waitFor();
    check((await csOpts.first().textContent()).endsWith('원'), `인터넷 없이 견적: ${await csOpts.first().textContent()}`);
    await clean(step);

    step = '28b. consult inputs: 받은 자료가 없으면 까닭 글만';
    await open('sales-none');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await page.locator('#inv-consult').getByText('아직 받은 자료가 없어요', { exact: false }).waitFor();
    check((await page.locator('#inv-consult #sk').count()) === 0, '자료가 없는데 입력 칸이 있어요');
    await clean(step);

    step = '28c. consult first open: 받기가 늦어도 폰에 둔 자료로 바로 그려요';
    await open('sales-slow');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    // 받기는 3초 걸려요. 1초 안에 기준 줄·입력 칸이 보여야 해요(빈 화면으로 기다리지 않게).
    await page.locator('#inv-consult .cs-asof').waitFor({ timeout: 1000 });
    check((await page.locator('#inv-consult #devq').count()) === 1, '폰에 둔 자료인데 단말 칸이 없어요');
    await page.waitForFunction(() => window.__calls.some((c) => c.name === 'inv_sales_stored'));
    await devq.click();
    await devq.pressSequentially('S25');
    await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 S25 256G' }).first().click();
    await csOpts.first().waitFor();
    // 늦은 받기가 끝나도(같은 자료) 고른 단말이 그대로예요.
    await page.waitForFunction(() => window.__calls.filter((c) => c.name === 'inv_sales_sync').length >= 1);
    await page.waitForTimeout(3500);
    check((await devq.inputValue()).includes('S25'), `받기가 끝난 뒤 단말 칸이 '${await devq.inputValue()}'예요`);
    check((await page.locator('#inv-consult .cs-banner').count()) === 0, '같은 자료인데 새 자료 띠가 떴어요');
    await clean(step);

    // 여기부터 페이지 시계를 가짜로 바꿔요(시간은 그대로 흐르고, 30초 묻기를 건너뛸 수 있어요).
    await page.clock.install();

    step = '31b. consult auto check: 켜 둔 [상담]이 누르지 않아도 1분쯤마다 확인해요';
    await open('home');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await devq.click();
    await devq.pressSequentially('폴드7');
    await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 Z 폴드7' }).first().click();
    await csOpts.first().waitFor();
    const syncsBefore = await count('inv_sales_sync');
    await page.evaluate(() => window.__gp_sales_bump());
    await page.clock.runFor(2 * 60_000);
    await page.locator('#inv-consult .cs-banner').waitFor({ timeout: 5000 });
    check((await count('inv_sales_sync')) > syncsBefore, '켜 둔 상담 화면이 확인하지 않았어요');
    check((await page.locator('#inv-consult .cs-banner').textContent()).includes('새 자료가 들어왔어요'), '새 자료 띠 글이 달라요');
    await clean(step);

    step = '31c. consult prompts(2차 점검 MSEAMPC-4): 물음이 떠 있는 사이 새 자료로 [상담]을 다시 그려도 답은 지금 보이는 화면에 해요';
    {
      const sheet = page.locator('#confirm-sheet');
      const slipOpen = () => page.locator('#inv-consult section.slip').getByRole('button', { name: '접수', exact: true }).click();
      /** 새로 연 [상담]: SKT 갤럭시 S25 256G 견적까지. */
      const fresh = async () => {
        await open('home');
        await visible('inv-home');
        await button('상담').click();
        await visible('inv-consult');
        await devq.click();
        await devq.pressSequentially('S25');
        await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 S25 256G' }).first().click();
        await csOpts.first().waitFor();
      };
      /** 물음이 떠 있는 동안 새 자료(가짜 타우리 판 42)를 1분 확인으로 받아 [상담]을 다시 그려요. */
      const newData = async () => {
        await page.evaluate(() => { document.getElementById('consult-root').firstElementChild.dataset.old = '1'; });
        await page.evaluate(() => window.__gp_sales_bump());
        await page.clock.runFor(2 * 60_000);
        await page.locator('#consult-root > :first-child:not([data-old])').waitFor({ state: 'attached', timeout: 5000 });
      };
      // [비우기]: 두 줄을 담고 물음 사이 새 자료 → [확인]이면 보이는 묶음이 비어요.
      await fresh();
      await button('담기').click();
      await button('담기').click();
      await page.waitForFunction(() => document.querySelectorAll('#inv-consult .cs-cart li').length === 2);
      await page.locator('#inv-consult .cs-cart').getByRole('button', { name: '비우기', exact: true }).click();
      await sheet.waitFor({ state: 'visible' });
      await newData();
      await page.locator('#btn-confirm-ok').click();
      await sheet.waitFor({ state: 'hidden' });
      check2(await page.waitForFunction(() => document.querySelector('#inv-consult .cs-cart').hidden, null, { timeout: 3000 }).then(() => true, () => false),
        '[비우기] 물음 사이 새 자료가 들어왔는데 [확인] 뒤에도 보이는 화면에 담은 견적이 남았어요');
      // [새 상담]: 손님 이름을 적고 한 줄 담아 둔 채 물음 사이 새 자료 → [지우고 새 상담]이면 보이는 화면이 비어요.
      await fresh();
      await button('담기').click();
      await slipOpen();
      await page.locator('#slip-cust-name').fill('손님셋');
      await page.locator('#inv-consult').getByRole('button', { name: '새 상담', exact: true }).click();
      await sheet.waitFor({ state: 'visible' });
      await newData();
      await sheet.getByRole('button', { name: '지우고 새 상담', exact: true }).click();
      await page.locator('#slip-cust-name').waitFor({ state: 'detached' });
      check2((await devq.inputValue()) === '', `[새 상담] 물음 사이 새 자료가 들어왔는데 단말 칸에 '${await devq.inputValue()}'이(가) 남았어요`);
      check2(await page.locator('#inv-consult .cs-cart').isHidden(), '[새 상담] 물음 사이 새 자료가 들어왔는데 담은 견적이 보여요');
      check2(await page.locator('#consult-band').isHidden(), '[새 상담] 물음 사이 새 자료가 들어왔는데 앞 손님 월 합계 띠가 보여요');
      // [이어서 유선 상담]: 접수 정보를 적어 둔 채 물음 사이 새 자료 → [지우고 이어서]면 보이는 화면이 유선 상담이에요.
      await fresh();
      await slipOpen();
      await page.locator('#slip-deal-memo').fill('메모');
      await button('이어서 유선 상담').click();
      await sheet.waitFor({ state: 'visible' });
      await newData();
      await sheet.getByRole('button', { name: '지우고 이어서', exact: true }).click();
      await sheet.waitFor({ state: 'hidden' });
      check2(await page.waitForFunction(() => document.getElementById('sk').value === 'w', null, { timeout: 3000 }).then(() => true, () => false),
        '[이어서] 물음 사이 새 자료가 들어왔는데 보이는 화면이 유선 상담으로 가지 않았어요');
      check((await page.locator('#slip-deal-memo').inputValue()) === '', '[지우고 이어서]인데 접수 정보가 남았어요');
    }
    await clean(step);

    // 판매 ② 접수(계획 D Task 3): [상담] 아래 접수 칸. 손님 값은 메모리에만, 서버에 연결됐을 때만 보내요.
    const slip = page.locator('#inv-consult section.slip');
    const slipGo = slip.getByRole('button', { name: '접수', exact: true });
    const slipSum = slip.locator('.slip-sum');
    const slipDone = slip.locator('.slip-done');
    const slipRetry = slip.getByRole('button', { name: '다시 보내기', exact: true });
    const slipScan = slip.getByRole('button', { name: '일련번호 찍기', exact: true });
    const slipPosts = async () => (await calls()).filter((c) => c.name === 'inv_slip_post').map((c) => c.args.body);
    /** 상담: SK 기변, 갤럭시 S25 256G 첫째(대리점 목록 SK = AB). */
    const slipQuote = async () => {
      await page.locator('#sk').selectOption('m');
      await page.locator('#inv-consult .cs-f[data-f="car"] .seg button[data-v="SKT"]').click();
      await page.locator('#inv-consult .cs-f[data-f="typ"] .seg button', { hasText: '기변' }).click();
      await page.waitForFunction(() => document.getElementById('typ').value === 'chg');
      await devq.click();
      await devq.fill('');
      await devq.pressSequentially('S25');
      await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 S25 256G' }).first().click();
      await csOpts.first().waitFor();
    };
    const slipCust = async (name) => {
      await page.locator('#slip-cust-name').fill(name);
      await page.locator('#slip-cust-phone').fill('010-2222-3333');
      await page.locator('#slip-cust-rrn').fill('900101-1000000');
      await page.locator('#slip-deal-agency').selectOption('AB');
    };
    const retryReady = () => page.waitForFunction(() => {
      const b = [...document.querySelectorAll('#inv-consult section.slip button')].find((x) => x.textContent === '다시 보내기');
      return b && !b.disabled;
    });
    /** nothing_persisted: 손님 값이 이 폰 저장소·접수 말고 다른 명령(초안 저장·보내기 대기 등)의 인자에 없어요. */
    const nothingKept = async (name, values) => {
      const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
      const others = JSON.stringify((await calls()).filter((c) => c.name !== 'inv_slip_post').map((c) => c.args));
      for (const v of values) {
        check(!stored.includes(v), `${name}: 손님 값이 폰 저장소에 남았어요`);
        check(!others.includes(v), `${name}: 손님 값이 접수 말고 다른 명령으로 갔어요`);
      }
    };

    step = '33. 판매 ② 접수(직원): first_fault_focuses_field · scan_imei_is_not_serial · scan_fills_serial · double_tap_one_post · staff_slip_flow · nothing_persisted';
    await open('home');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await slipQuote();
    await slipGo.click();
    await page.locator('#slip-cust-name').waitFor();
    check((await slip.locator('#slip-as-place').count()) === 0, '직원 접수 칸에 매장 고르기가 있어요');
    // number_pads(전체 점검 APPSALES-6): 주민번호 · 계좌는 숫자 자판, 전화번호는 전화 자판, 일련번호는 대문자 자판을 띄워요.
    const padOf = (sel, attr = 'inputmode') => page.locator(sel).getAttribute(attr);
    check((await padOf('#slip-cust-rrn')) === 'numeric' && (await padOf('#slip-deal-account')) === 'numeric'
      && (await padOf('#slip-cust-phone')) === 'tel' && (await padOf('#slip-deal-cash_in')) === 'numeric', '접수 칸의 숫자 자판(inputmode)이 달라요');
    check((await padOf('#slip-deal-serial', 'autocapitalize')) === 'characters' && (await padOf('#slip-cust-name')) === null
      && (await padOf('#slip-cust-rrn', 'type')) === 'text', '일련번호 대문자 자판 · 고객명 글 자판 · 주민번호 칸 종류가 달라요');
    // sole_agency_prepicked(전체 점검 UX-8): SK 대리점은 AB 하나뿐이라 저절로 골라져 있어요.
    check((await page.locator('#slip-deal-agency').inputValue()) === 'AB', '하나뿐인 대리점을 저절로 고르지 않았어요');
    // first_fault_focuses_field: 고객명이 비면 [접수] 아래 글과 그 칸에 초점, 서버는 부르지 않아요.
    await slipGo.click();
    await slip.locator('.slip-err', { hasText: '고객명을 적어 주세요' }).waitFor();
    check(await page.evaluate(() => document.activeElement && document.activeElement.id === 'slip-cust-name'), '고객명 칸에 초점이 없어요');
    check((await count('inv_slip_post')) === 0, '검사에 걸렸는데 접수를 보냈어요');
    // fault_shows_at_field(전체 점검 APPSALES-1): 같은 글이 그 칸 바로 아래에도 있고 칸에 표시가 붙어요. 폰 크기(390×800)에서는
    // 단추 아래 글이 화면 밖이라, 칸 아래 글이 화면 안에 있어야 해요. 값을 치면 둘 다 사라져요.
    const nameFault = slip.locator('.slip-f[data-f="cust.name"] .slip-fault');
    check((await nameFault.count()) === 1 && (await nameFault.textContent()) === '고객명을 적어 주세요', '고객명 칸 아래에 문제 글이 없어요');
    check((await slip.locator('.slip-fault').count()) === 1 && (await slip.locator('.slip-err').count()) === 1, '문제 글이 칸 아래 하나 · 단추 아래 하나가 아니에요');
    check((await page.locator('#slip-cust-name').getAttribute('aria-invalid')) === 'true', '문제가 있는 고객명 칸에 표시(aria-invalid)가 없어요');
    // fault_field_outlined(전체 점검 UX-4 · APPSALES-1): 그 표시가 눈에도 보여요(빨간 테두리). 문제가 없는 칸은 그대로예요.
    const BAD_RGB = 'rgb(185, 28, 28)';
    const edgeOf = (id) => page.evaluate((i) => {
      const c = getComputedStyle(document.getElementById(i));
      return [c.borderTopColor, c.outlineColor, c.outlineStyle];
    }, id);
    const nameEdge = await edgeOf('slip-cust-name');
    check(nameEdge[0] === BAD_RGB && nameEdge[1] === BAD_RGB && nameEdge[2] === 'solid', `문제가 있는 고객명 칸의 테두리가 빨갛지 않아요(${nameEdge.join(' / ')})`);
    check((await edgeOf('slip-cust-phone'))[0] !== BAD_RGB, '문제가 없는 전화번호 칸의 테두리가 빨개요');
    const vpFault = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 800 });
    await slipGo.click();
    await nameFault.waitFor();
    check(await nameFault.evaluate((n) => { const r = n.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; }),
      '폰 크기에서 고객명 칸 아래 문제 글이 화면 밖이에요');
    await page.setViewportSize(vpFault);
    await slipCust('손님시험');
    check((await slip.locator('.slip-fault').count()) === 0 && (await page.locator('#slip-cust-name').getAttribute('aria-invalid')) === null,
      '값을 적었는데 칸 아래 문제 글 · 표시가 남았어요');
    check((await edgeOf('slip-cust-name'))[0] !== BAD_RGB, '값을 적었는데 고객명 칸의 빨간 테두리가 남았어요');
    // next_consult_asks_first(전체 점검 APPSALES-3): 접수 정보를 적어 둔 채 [이어서 …]를 누르면 지우기 전에 물어요. [계속 적기]면 그대로예요.
    const leaveSheet = page.locator('#confirm-sheet');
    const sheetBtns = async () => [await page.locator('#btn-confirm-ok').textContent(), await page.locator('#btn-confirm-cancel').textContent()].join('/');
    await button('이어서 유선 상담').click();
    await leaveSheet.waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === '적어 둔 접수 정보를 지우고 이어서 상담할까요? 손님 정보는 그대로 둬요.',
      `[이어서 …] 물음 글: ${await page.locator('#confirm-text').textContent()}`);
    check((await sheetBtns()) === '지우고 이어서/계속 적기', `[이어서 …] 물음 단추 글: ${await sheetBtns()}`);
    await leaveSheet.getByRole('button', { name: '계속 적기', exact: true }).click();
    await leaveSheet.waitFor({ state: 'hidden' });
    check((await page.locator('#slip-deal-agency').inputValue()) === 'AB' && (await page.locator('#sk').inputValue()) === 'm'
      && (await page.locator('#slip-cust-name').inputValue()) === '손님시험', '[이어서 …] 물음에 [계속 적기]인데 접수 정보 · 상담이 바뀌었어요');
    check((await sheetBtns()) === '확인/취소', `물음 뒤 단추 글이 원래대로 돌아오지 않았어요: ${await sheetBtns()}`);
    // type_filter_digits: 이름 칸에 숫자를 치면 바로 빠지고 칸 아래에 알려요, 계좌는 숫자·하이픈만(사장님 기본 검사).
    await page.locator('#slip-deal-holder').pressSequentially('홍2길');
    check((await page.locator('#slip-deal-holder').inputValue()) === '홍길', '예금주에 친 숫자가 남았어요');
    await page.locator('.slip-f[data-f="deal.holder"] .slip-type-note', { hasText: '숫자는 쓸 수 없어요' }).waitFor();
    await page.locator('#slip-deal-account').pressSequentially('12a-3');
    check((await page.locator('#slip-deal-account').inputValue()) === '12-3', '계좌에 친 글자가 남았어요');
    await page.locator('#slip-deal-holder').fill('');
    await page.locator('#slip-deal-account').fill('');
    // paste_tidied(설치 전 점검 TEXT-1 · TEXT-2, PC와 같아요): 붙여 넣은 번호의 +82 · 보이지 않는 글자, 이름의 ㈜는 칸을 떠나면 서버가 받는 꼴로 바뀌어 보여요.
    for (const [id, raw, want] of [['slip-cust-phone', '\u202a+82 10-0000-0000\u202c', '010-0000-0000'], ['slip-deal-holder', '\ufeff㈜가상\u318d나라', '(주)가상·나라']]) {
      const was = await page.locator(`#${id}`).inputValue();
      await page.locator(`#${id}`).fill(raw);
      await page.locator(`#${id}`).press('Tab');
      check2((await page.locator(`#${id}`).inputValue()) === want, `붙여 넣은 글이 다듬어지지 않았어요(${id}): ${await page.locator(`#${id}`).inputValue()}`);
      await page.locator(`#${id}`).fill(was);
    }
    // scan_imei_is_not_serial: 찍은 바코드가 IMEI(15자리)뿐이면 칸에 넣지 않고 다시 찍으라고 해요.
    const imei = '0'.repeat(14) + '9';
    await page.evaluate((n) => { window.__fakeState.nextScan = [{ number: n, raw: n, code: null }]; }, imei);
    await slipScan.click();
    await slip.locator('.slip-serial-note', { hasText: '일련번호 바코드를 찍어 주세요' }).waitFor();
    check((await page.locator('#slip-deal-serial').inputValue()) === '', 'IMEI가 일련번호 칸에 들어갔어요');
    // scan_two_phones_not_silent: 다른 일련번호가 둘 찍혔으면 첫 것을 말없이 쓰지 않아요. 칸은 그대로 두고 한 대만 찍으라고 해요(설치 전 점검 APPSCAN-3).
    await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '0000111' }, { number: '0000777' }]; });
    await slipScan.click();
    await slip.locator('.slip-serial-note', { hasText: '2대가 찍혔어요' }).waitFor({ timeout: 3000 }).catch(() => {});
    check((await page.locator('#slip-deal-serial').inputValue()) === '', `두 대를 찍었는데 일련번호 칸에 하나가 들어갔어요: ${await page.locator('#slip-deal-serial').inputValue()}`);
    check((await slip.locator('.slip-serial-note').textContent()) === '2대가 찍혔어요(0000111 · 0000777). 팔 폰 한 대만 찍어 주세요. 옆 박스가 들어가면 찍는 화면 [목록]에서 ✕로 지워요',
      `두 대를 찍었을 때 알림 줄: ${await slip.locator('.slip-serial-note').textContent()}`);
    // 옛 아이폰(12자리)은 칸에 못 넣는 꼴이지만 폰 한 대예요: 옆 박스 번호만 맞는 꼴이라고 그 번호를 말없이 넣지 않아요.
    await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '0000111' }, { brand: '아이폰', number: 'TESTSN000712' }]; });
    await slipScan.click();
    await page.waitForFunction(() => window.__fakeState.nextScan === null);
    await slip.locator('.slip-serial-note', { hasText: 'TESTSN000712' }).waitFor({ timeout: 3000 }).catch(() => {});
    check((await page.locator('#slip-deal-serial').inputValue()) === '', `옛 아이폰과 옆 박스를 찍었는데 옆 박스 번호가 들어갔어요: ${await page.locator('#slip-deal-serial').inputValue()}`);
    check((await slip.locator('.slip-serial-note').textContent()).startsWith('2대가 찍혔어요(0000111 · TESTSN000712). 팔 폰 한 대만 찍어 주세요.'),
      `옛 아이폰과 옆 박스를 찍었을 때 알림 줄: ${await slip.locator('.slip-serial-note').textContent()}`);
    await page.locator('#slip-deal-serial').fill('');
    // 같은 번호가 두 번 찍힌 것은 한 대예요: 지금처럼 칸에 넣어요.
    await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '0000777' }, { number: '0000777' }]; });
    await slipScan.click();
    await slip.locator('.slip-serial-note', { hasText: '이 매장 재고예요' }).waitFor();
    check((await page.locator('#slip-deal-serial').inputValue()) === '0000777', '같은 번호가 두 번 찍혔는데 칸에 넣지 않았어요');
    await page.locator('#slip-deal-serial').fill('');
    // scan_fills_serial: 갤럭시 7자리 → 칸에 넣고 재고·겹침 한 줄, 찍은 결과는 받았다고 알려요.
    await page.evaluate(() => { window.__fakeState.nextScan = [{ number: '0000777' }]; });
    await slipScan.click();
    await page.waitForFunction(() => document.getElementById('slip-deal-serial').value === '0000777');
    await slip.locator('.slip-serial-note', { hasText: '이 매장 재고예요' }).waitFor();
    check((await calls()).some((c) => c.name === 'plugin:boxscan|ack_result' && c.args.token === 'tok-next'), '찍은 결과를 받았다고 알리지 않았어요');
    // double_tap_one_scan: [일련번호 찍기]를 두 번 톡 해도 찍기를 한 번만 열어요(전체 다시 점검 A5).
    const liveScans = async () => (await calls()).filter((c) => c.name === 'plugin:boxscan|scan_live').length;
    await page.evaluate(() => {
      window.__realScanLive = window.__fake['plugin:boxscan|scan_live'];
      window.__fake['plugin:boxscan|scan_live'] = (a) => new Promise((ok) => setTimeout(() => ok(window.__realScanLive(a)), 500));
      window.__fakeState.nextScan = [{ number: '0000777' }];
    });
    const scansBefore = await liveScans();
    await slipScan.dblclick(TWICE);
    await page.waitForTimeout(1200);
    check((await liveScans()) - scansBefore === 1, `두 번 톡에 찍기를 ${(await liveScans()) - scansBefore}번 열었어요`);
    await page.evaluate(() => { window.__fake['plugin:boxscan|scan_live'] = window.__realScanLive; });
    await slip.locator('.slip-serial-note', { hasText: '이 매장 재고예요' }).waitFor();
    // serial_flag_clears_note: [일련번호는 개통실이 채워요]·유심만을 켜면 일련번호 알림 줄을 지우고, 끄면 다시 알려요(전체 점검 S2C-7).
    const noteNow = async () => ((await slip.locator('.slip-serial-note').count()) ? slip.locator('.slip-serial-note').textContent() : '');
    const laterBtn = slip.getByRole('button', { name: '일련번호는 개통실이 채워요' });
    await laterBtn.click();
    check((await noteNow()) === '', `[개통실이 채워요]를 켰는데 일련번호 알림 줄이 남았어요: ${await noteNow()}`);
    await laterBtn.click();
    await slip.locator('.slip-serial-note', { hasText: '이 매장 재고예요' }).waitFor();
    await page.locator('#slip-deal-usim_only').check();
    check((await noteNow()) === '', `유심만을 켰는데 일련번호 알림 줄이 남았어요: ${await noteNow()}`);
    await page.locator('#slip-deal-usim_only').uncheck();
    await slip.locator('.slip-serial-note', { hasText: '이 매장 재고예요' }).waitFor();
    await page.locator('#slip-deal-memo').fill('첫 메모');
    await slipGo.click();
    await slipSum.waitFor();
    check((await slipSum.textContent()).includes('접수하면 고칠 수 없어요. 고칠 것은 개통실에 카톡으로 알려 주세요.'), '확인 한 장에 고칠 수 없다는 글이 없어요');
    check((await slipSum.locator('tr', { hasText: '일련번호' }).locator('td').textContent()) === '0000777', '확인 한 장의 일련번호가 찍은 번호가 아니에요');
    await shot('slip-sum');
    // double_tap_one_post: [접수 확정]을 두 번 빨리 눌러도 한 번만 보내요(폰 크기에서: 결과 줄이 화면 안에 보여야 해요).
    const vpSlip = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 800 });
    await slipSum.getByRole('button', { name: '접수 확정' }).dblclick(TWICE);
    await slipDone.waitFor();
    check((await count('inv_slip_post')) === 1, `[접수 확정] 두 번에 보내기가 ${await count('inv_slip_post')}번이에요`);
    // staff_slip_flow: 접수번호와 장부 상태 한 줄, 손님 칸은 화면에서 사라져요.
    const doneText = await slipDone.textContent();
    check(/접수 \d{6}-\d{4} · 장부에 들어갔어요\(\d+줄\)/.test(doneText), `접수 결과 글이 '${doneText}'예요`);
    // done_says_where(전체 점검 CRITIC-2): 어느 매장 · 누구 이름으로 들어갔는지 한 줄(서버 답 그대로).
    check((await slipDone.locator('.slip-filed').textContent()) === '매장 창동 · 판매자 김시험', `접수 결과의 매장 · 판매자 줄이 '${await slipDone.locator('.slip-filed').textContent()}'예요`);
    check((await page.locator('#slip-cust-name').count()) === 0, '접수 뒤에도 손님 칸이 보여요');
    const firstBody = (await slipPosts())[0];
    check(firstBody.cust.name === '손님시험' && firstBody.deal.serial === '0000777' && !firstBody.as, `보낸 몸: ${JSON.stringify(firstBody.cust.name)}`);
    check(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(firstBody.req), '요청 번호가 UUID v4가 아니에요');
    check(firstBody.sale && firstBody.sale.car === 'SK' && Object.keys(firstBody.sale).length === 23, '보낸 sale 모양이 약속과 달라요');
    await nothingKept(step, ['손님시험', '900101']);
    check(await slipDone.isVisible() && await page.evaluate(() => { const r = document.querySelector('#inv-consult .slip-done').getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight; }), '접수 결과 줄이 화면 밖이에요');
    await page.setViewportSize(vpSlip);
    await shot('slip-done');
    await clean(step);

    step = '34. 판매 ② 접수(직원): next_same_customer · serial_later_button · fields_locked_while_sending · retry_same_req · saved_but_answer_broken_keeps_req';
    await slipDone.getByRole('button', { name: '같은 손님으로 세컨 상담' }).click();
    await page.waitForFunction(() => document.getElementById('sk').value === 's');
    await page.locator('#slip-cust-name').waitFor();
    check((await page.locator('#slip-cust-name').inputValue()) === '손님시험', '다음 상품에 손님 이름이 남지 않았어요');
    check((await page.locator('#slip-cust-rrn').inputValue()) === '900101-1000000', '다음 상품에 주민번호가 남지 않았어요');
    check((await page.locator('#slip-deal-memo').inputValue()) === '', '다음 상품인데 접수 정보가 남았어요');
    // new_consult_asks_first(전체 점검 APPSALES-3): 적어 둔 손님 값이 있으면 [새 상담]이 지우기 전에 물어요. [계속 적기]면 그대로,
    // [지우고 새 상담]이면 손님 칸도 비우고 접수 칸을 접어요.
    const newConsultBtn = page.locator('#inv-consult').getByRole('button', { name: '새 상담', exact: true });
    await newConsultBtn.click();
    await leaveSheet.waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === '적어 둔 손님·접수 정보를 모두 지우고 새 상담을 할까요?',
      `[새 상담] 물음 글: ${await page.locator('#confirm-text').textContent()}`);
    check((await sheetBtns()) === '지우고 새 상담/계속 적기', `[새 상담] 물음 단추 글: ${await sheetBtns()}`);
    await leaveSheet.getByRole('button', { name: '계속 적기', exact: true }).click();
    await leaveSheet.waitFor({ state: 'hidden' });
    check((await page.locator('#slip-cust-name').inputValue()) === '손님시험' && (await page.locator('#sk').inputValue()) === 's',
      '[새 상담] 물음에 [계속 적기]인데 손님 칸 · 상담이 지워졌어요');
    await newConsultBtn.click();
    await leaveSheet.getByRole('button', { name: '지우고 새 상담', exact: true }).click();
    await page.locator('#slip-cust-name').waitFor({ state: 'detached' });
    check(await leaveSheet.isHidden() && (await sheetBtns()) === '확인/취소', '[새 상담] 물음 뒤 물음 창이 남았거나 단추 글이 돌아오지 않았어요');
    await slipQuote();
    await slipGo.click();
    await page.locator('#slip-cust-name').waitFor();
    check((await page.locator('#slip-cust-name').inputValue()) === '', '[새 상담] 뒤에 손님 이름이 남았어요');
    await slipCust('손님둘');
    // serial_later_button: 일련번호는 개통실이 채워요 → 칸이 잠기고 확인 한 장에 그 글.
    await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    check(await page.locator('#slip-deal-serial').isDisabled(), '[일련번호는 개통실이 채워요]를 눌렀는데 일련번호 칸이 열려 있어요');
    check(await slipScan.isDisabled(), '[일련번호는 개통실이 채워요]를 눌렀는데 [일련번호 찍기]가 열려 있어요');
    await page.locator('#slip-deal-memo').fill('첫 메모');
    // minor_asks_once(전체 점검 SLIP-5): 구분은 개인인데 주민번호로는 미성년자면(10살) [접수]가 PC와 같은 글로 한 번 물어요.
    // 막지는 않아요: [구분 바꾸기]면 구분을 미성년자로 바꾸고 대리인 칸에 초점, [그대로 접수]면 확인 한 장으로 가요.
    // 물음만으로는 서버에 보내지 않아요.
    const kidYy = String(((await page.evaluate(() => new Date().getFullYear())) - 10) % 100).padStart(2, '0');
    await page.locator('#slip-cust-rrn').fill(`${kidYy}0505-3000000`);
    const minorPosts = await count('inv_slip_post');
    await slipGo.click();
    await leaveSheet.waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === '주민번호로 보면 미성년자예요. 구분을 미성년자로 바꾸고 법정대리인을 적어야 해요',
      `미성년 물음 글: ${await page.locator('#confirm-text').textContent()}`);
    // minor_fix_is_primary(전체 점검 2차 MSEAMAPP-2 · MDOCSB-3): 파란 [확인] 자리는 [구분 바꾸기]예요(PC처럼 먼저, 한 번 톡에 그대로 가지 않게).
    check((await sheetBtns()) === '구분 바꾸기/그대로 접수', `미성년 물음 단추 글: ${await sheetBtns()}`);
    check((await slipSum.count()) === 0, '미성년 물음에 답하기 전인데 확인 한 장이 떴어요');
    // minor_back_changes_nothing(전체 점검 2차 MFLOWAPP-3): 물음 중 폰 뒤로 가기는 어느 답도 아니에요. PC에서 물음 창을 닫은 것처럼
    // 구분은 개인 그대로, 대리인 칸도 확인 한 장도 없어요. 돌아와 [접수]를 다시 누르면 또 물어요.
    await page.goBack();
    await visible('inv-home');
    await leaveSheet.waitFor({ state: 'hidden' });
    await button('상담').click();
    await visible('inv-consult');
    await page.locator('#slip-cust-kind').waitFor();
    check((await page.locator('#slip-cust-kind').inputValue()) === '개인', `물음 중 뒤로 가기가 구분을 '${await page.locator('#slip-cust-kind').inputValue()}'(으)로 바꿨어요`);
    check((await page.locator('#slip-cust-agent').count()) === 0 && (await slipSum.count()) === 0 && (await count('inv_slip_post')) === minorPosts,
      '물음 중 뒤로 가기 뒤에 대리인 칸이나 확인 한 장이 생겼거나 접수를 보냈어요');
    check((await page.locator('#slip-cust-name').inputValue()) === '손님둘', '물음 중 뒤로 가기가 손님 값을 지웠어요');
    await slipGo.click();
    await leaveSheet.waitFor({ state: 'visible' });
    check((await page.locator('#btn-confirm-ok').textContent()) === '구분 바꾸기', `다시 물은 미성년 물음의 파란 단추: ${await page.locator('#btn-confirm-ok').textContent()}`);
    await page.locator('#btn-confirm-ok').click();
    await leaveSheet.waitFor({ state: 'hidden' });
    check((await page.locator('#slip-cust-kind').inputValue()) === '미성년자', `[구분 바꾸기]인데 구분이 '${await page.locator('#slip-cust-kind').inputValue()}'예요`);
    check(await page.evaluate(() => document.activeElement && document.activeElement.id === 'slip-cust-agent'), '[구분 바꾸기] 뒤 대리인 칸에 초점이 없어요');
    check((await slipSum.count()) === 0 && (await sheetBtns()) === '확인/취소', '[구분 바꾸기]인데 확인 한 장이 떴거나 물음 단추 글이 돌아오지 않았어요');
    await page.locator('#slip-cust-kind').selectOption('개인');
    await slipGo.click();
    await leaveSheet.waitFor({ state: 'visible' });
    await leaveSheet.getByRole('button', { name: '그대로 접수', exact: true }).click();
    await slipSum.waitFor();
    check((await slipSum.locator('tr', { hasText: '구분' }).locator('td').textContent()) === '개인', '[그대로 접수]인데 확인 한 장의 구분이 개인이 아니에요');
    check(await leaveSheet.isHidden() && (await count('inv_slip_post')) === minorPosts, '미성년 물음만으로 접수를 보냈거나 물음 창이 남았어요');
    // 어른 주민번호로 되돌려요(값을 고치면 확인 한 장이 닫혀요). 아래 걸음은 물음 없이 가요.
    await page.locator('#slip-cust-rrn').fill('900101-1000000');
    await slipSum.waitFor({ state: 'detached' });
    // grown_asks_once(설계 2026-12-23 4-4): 거꾸로 구분은 미성년자인데 어른의 주민번호면 PC와 같은 글로 물어요(부모의 번호를 손님 칸에 적기 쉬워요).
    // [고치기]면 주민번호 칸에 초점, [그대로 접수]면 확인 한 장으로 가요.
    await page.locator('#slip-cust-kind').selectOption('미성년자');
    const guardian = { agent: '김가상', agent_rel: '부', agent_phone: '010-1234-5678', agent_rrn: '800101-1234567' };
    for (const [k, v] of Object.entries(guardian)) await page.locator(`#slip-cust-${k}`).fill(v);
    await slipGo.click();
    await leaveSheet.waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === '주민번호로 보면 어른이에요. 부모님 번호면 대리인 칸에 적고, 손님이 어른이면 구분을 바꿔 주세요',
      `어른 물음 글: ${await page.locator('#confirm-text').textContent()}`);
    check((await sheetBtns()) === '고치기/그대로 접수', `어른 물음 단추 글: ${await sheetBtns()}`);
    await page.locator('#btn-confirm-ok').click();
    await leaveSheet.waitFor({ state: 'hidden' });
    check(await page.evaluate(() => document.activeElement && document.activeElement.id === 'slip-cust-rrn') && (await slipSum.count()) === 0, '[고치기] 뒤 주민번호 칸에 초점이 없거나 확인 한 장이 떴어요');
    await slipGo.click();
    await leaveSheet.waitFor({ state: 'visible' });
    await leaveSheet.getByRole('button', { name: '그대로 접수', exact: true }).click();
    await slipSum.waitFor();
    for (const k of Object.keys(guardian)) await page.locator(`#slip-cust-${k}`).fill('');
    await page.locator('#slip-cust-kind').selectOption('개인');
    check((await slipSum.count()) === 0, '구분을 바꿨는데 확인 한 장이 그대로예요');
    // sup_edit_mark: 공시지원금을 손으로 고친 견적이면 확인 한 장에 알림 줄이 나오고 특이사항 맨 앞에 표시가 붙어요(막지는 않아요).
    // 칸을 비우면 확인 한 장이 닫히고 표시도 사라져요(전체 점검 CONSULT-15 · CALC-5).
    await page.locator('#supX').fill('123000');
    await page.locator('#supX').press('Tab');
    await page.waitForFunction(() => document.getElementById('supX').classList.contains('ov'));
    // sup_mark_cut_warn: 특이사항을 500자 꽉 채웠으면 표시를 붙이느라 끝이 잘려요. 확인 한 장의 같은 줄에서 몇 자가 잘렸는지 알려요.
    await page.locator('#slip-deal-note').fill('가'.repeat(500));
    await slipGo.click();
    await slipSum.waitFor();
    const supCutT = await slipSum.locator('.slip-sup-warn').textContent();
    check(/^공시지원금을 직접 고쳤어요: 자료 [\d,]+원 → 123,000원 · 이 표시를 붙이느라 특이사항 끝 \d+자가 잘렸어요\. 특이사항을 줄여 주세요\.$/.test(supCutT),
      `특이사항이 잘린 접수의 공시 고침 줄: ${supCutT}`);
    await page.locator('#slip-deal-note').fill('');
    await slipSum.waitFor({ state: 'detached' });
    await slipGo.click();
    await slipSum.waitFor();
    const supWarnT = await slipSum.locator('.slip-sup-warn').textContent();
    check(/^공시지원금을 직접 고쳤어요: 자료 [\d,]+원 → 123,000원$/.test(supWarnT), `확인 한 장의 공시 고침 줄: ${supWarnT}`);
    const supNoteT = await slipSum.locator('tr', { hasText: '특이사항' }).locator('td').textContent();
    check(/^\[공시 고침: 자료 [\d,]+원 → 123,000원\]$/.test(supNoteT), `공시를 고친 접수의 특이사항: ${supNoteT}`);
    await page.locator('#supX').fill('');
    await page.locator('#supX').press('Tab');
    await slipSum.waitFor({ state: 'detached' });
    await slipGo.click();
    await slipSum.waitFor();
    check((await slipSum.locator('.slip-sup-warn').count()) === 0, '공시를 되돌렸는데 확인 한 장에 고침 줄이 남았어요');
    check((await slipSum.locator('tr', { hasText: '특이사항' }).count()) === 0, '공시를 되돌렸는데 특이사항에 표시가 남았어요');
    check((await slipSum.locator('tr', { hasText: '일련번호' }).locator('td').textContent()) === '개통실이 채워요', '확인 한 장에 개통실이 채워요가 없어요');
    // 서버에 닿지 않음(0.8초 뒤): 보내는 동안 칸이 잠기고, 끝나면 [다시 보내기]와 연결 글, 값은 그대로.
    await page.evaluate(() => {
      window.__slipReal = window.__fake.inv_slip_post;
      window.__slipOff = { status: null, code: 'offline', message: '서버에 닿지 않아요. 인터넷을 확인해 주세요' };
      window.__fake.inv_slip_post = () => new Promise((ok, no) => setTimeout(() => no(window.__slipOff), 800));
    });
    const postsBefore = (await slipPosts()).length;
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    check(await page.locator('#slip-deal-memo').isDisabled(), '보내는 중에 메모 칸을 고칠 수 있어요');
    check(await page.locator('#slip-cust-name').isDisabled(), '보내는 중에 고객명 칸을 고칠 수 있어요');
    // 잠긴 칸 묶음(0.7)의 단추는 거기서 또 흐려지지 않아요(0.35면 글이 안 보여요, HANDAPP-14).
    const lockedInk = await slip.locator('fieldset:disabled button').evaluateAll((bs) => [...new Set(bs.map((b) => {
      let k = 1;
      for (let e = b; e; e = e.parentElement) k *= Number(getComputedStyle(e).opacity);
      return Math.round(k * 100) / 100;
    }))]);
    check(JSON.stringify(lockedInk) === '[0.7]', `보내는 동안 잠긴 칸 묶음의 단추 진하기: ${JSON.stringify(lockedInk)}`);
    // 제 모양(회색 글씨)이 있는 누름 단추 묶음도 그 모양 그대로예요.
    const segInk = await page.locator('#inv-consult .seg button').first().evaluate((b) => { b.disabled = true; const k = getComputedStyle(b).opacity; b.disabled = false; return k; });
    check(segInk === '1', `막힌 누름 단추 묶음의 진하기: ${segInk}`);
    // sending_line(전체 점검 UX-9): 답을 기다리는 동안 눌렸다는 것을 한 줄로 알려요(느린 연결에서 멈춘 것처럼 보이지 않게).
    const sendingLine = slip.locator('.slip-sending');
    check((await sendingLine.count()) === 1 && (await sendingLine.textContent()) === '보내는 중이에요…' && (await sendingLine.getAttribute('role')) === 'status',
      '보내는 중인데 알리는 줄이 없어요');
    await slipRetry.waitFor();
    check((await sendingLine.count()) === 0, '답을 못 받은 뒤에도 보내는 중 줄이 남았어요');
    // APPSALES-2: 답을 못 받은 것은 '연결 안 됨'이 아니에요(접수가 이미 들어갔을 수도 있어요). 그렇게 말하고 [다시 보내기]를 권해요.
    await slip.locator('.slip-err').waitFor();
    const lostText = await slip.locator('.slip-err').textContent();
    check(lostText === '서버의 답을 받지 못했어요. 접수가 들어갔을 수도 있어요. 인터넷을 확인하고 [다시 보내기]를 눌러 주세요(같은 접수라 두 번 들어가지 않아요)',
      `답을 못 받은 뒤 글: ${lostText}`);
    check(lostText.includes('들어갔을 수') && lostText.includes('[다시 보내기]') && !lostText.startsWith('서버에 연결된 뒤 접수할 수 있어요'), `답을 못 받았는데 연결이 안 됐다고만 해요: ${lostText}`);
    check(!(await page.locator('#slip-deal-memo').isDisabled()), '못 보낸 뒤에도 메모 칸이 잠겨 있어요');
    check((await page.locator('#slip-cust-name').inputValue()) === '손님둘', '못 보낸 뒤 입력한 값이 사라졌어요');
    await page.evaluate(() => { window.__fake.inv_slip_post = () => Promise.reject(window.__slipOff); });
    await slipRetry.click();
    await retryReady();
    let sent = (await slipPosts()).slice(postsBefore);
    check(sent.length === 2 && sent[1].req === sent[0].req, '[다시 보내기]가 같은 req가 아니에요');
    // 값을 고치면 확인 한 장이 닫히고 새 req예요.
    await page.locator('#slip-deal-memo').fill('고친 메모');
    check((await slipSum.count()) === 0, '값을 고쳤는데 확인 한 장이 그대로예요');
    // answer_lost_note_stays: 답을 못 받은 뒤 값을 고쳐도 '앞 접수가 들어갔는지 [내 접수]에서 먼저' 줄이 남아요(전체 점검 S2D-3).
    const unsureLine = slip.locator('.slip-unsure');
    check((await unsureLine.count()) === 1 && (await unsureLine.textContent()) === '앞에서 보낸 접수가 들어갔을 수 있어요. 값을 고쳐 다시 보내기 전에 [내 접수]에서 먼저 확인해 주세요',
      `답을 못 받은 뒤 값을 고치니 [내 접수] 확인 줄이 없어요(${await unsureLine.count()}줄)`);
    await slipGo.click();
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    await retryReady();
    sent = (await slipPosts()).slice(postsBefore);
    check(sent.length === 3 && sent[2].req !== sent[0].req && sent[2].deal.memo === '고친 메모', '값을 고쳤는데 같은 req로 보냈어요');
    // saved_but_answer_broken_keeps_req: 서버는 저장했는데 답 몸이 비면(접수번호 없음) '모름'으로 보고 같은 req를 둬요.
    await page.evaluate(() => { window.__fake.inv_slip_post = (a) => { window.__slipReal(a); return {}; }; });
    await slipRetry.click();
    await retryReady();
    await page.evaluate(() => { window.__fake.inv_slip_post = window.__slipReal; });
    await slipRetry.click();
    await slipDone.waitFor();
    sent = (await slipPosts()).slice(postsBefore);
    check(sent.length === 5 && sent[3].req === sent[2].req && sent[4].req === sent[2].req, '답을 못 받은 뒤 [다시 보내기]가 같은 req가 아니에요');
    check((await page.evaluate(() => window.__fakeState.slips.length)) === 2, `서버 접수가 ${await page.evaluate(() => window.__fakeState.slips.length)}건이에요`);
    check(sent[4].deal.serial_later === true && sent[4].deal.serial === '', '개통실이 채워요인데 일련번호를 보냈어요');
    check((await unsureLine.count()) === 0, '접수가 됐는데 [내 접수] 확인 줄이 남았어요');
    await nothingKept(step, ['손님둘', '900101']);
    await clean(step);

    step = '34b. 작은 화면(360×640)에서도 접수 결과와 접수가 안 된 까닭이 바로 보여요(HANDAPP-1)';
    {
      // end_in_view: [접수 확정]의 답이 오면 긴 확인 한 장이 짧은 칸으로 바뀌며 화면이 줄어요. 그때 결과 줄 · 까닭 줄이 화면 위로 밀려나
      // 아무 말이 없는 것처럼 보였어요. 줄이 화면 위끝과 맨 아래 띠 사이에 다 들어와 있어야 해요.
      const vpWas = page.viewportSize();
      await page.setViewportSize({ width: 360, height: 640 });
      const seen = async (line, why) => {
        await line.waitFor();
        const r = await line.boundingBox();
        const bar = await page.locator('#inv-consult .bar').boundingBox();
        check(r.y >= 0 && r.y + r.height <= bar.y, `${why}: 줄 ${Math.round(r.y)}~${Math.round(r.y + r.height)} · 아래 띠 ${Math.round(bar.y)}`);
      };
      /** 접수 칸을 채워 [접수 확정]까지 눌러요. `post`는 서버의 답(가짜 inv_slip_post)이에요. */
      const file = async (post) => {
        await open('home');
        await visible('inv-home');
        await button('상담').click();
        await visible('inv-consult');
        await slipQuote();
        await slipGo.click();
        await page.locator('#slip-cust-name').waitFor();
        await slipCust('손님시험');
        await page.locator('#slip-deal-serial').fill('0000777');
        await slipGo.click();
        await slipSum.waitFor();
        await page.evaluate((p) => {
          const real = window.__fake.inv_slip_post;
          window.__fake.inv_slip_post = (a) => {
            if (p.fail) return Promise.reject(p.fail);
            const r = real(a);
            return { ...r, slip: { ...r.slip, ...p.slip } };
          };
        }, post);
        // 확인 한 장은 길어서 [접수 확정]이 막 보이는 자리, 곧 아래 띠 바로 위에서 누르기 쉬워요. 단추 아래의 글은 그때 가장 잘 가려져요.
        const go = slipSum.getByRole('button', { name: '접수 확정' });
        await go.evaluate((b) => window.scrollBy(0, b.getBoundingClientRect().bottom - document.querySelector('#inv-consult .bar').getBoundingClientRect().top + 8));
        await go.click();
      };
      const status = slipDone.locator('[role=status]');
      await file({ slip: {} });
      await seen(status, '접수 결과 줄이 화면 밖이에요');
      await clean(step);
      // 장부에 못 넣었고 알림이 여럿이라 결과 칸이 화면보다 길어도 첫 줄은 보여요.
      await file({ slip: { ledger: { state: 'stuck' }, warn: Array.from({ length: 6 }, (_, n) => `지어낸 알림 ${n + 1}: 장부의 한 칸이 짧아 이 값의 끝이 잘렸어요. 개통실에 카톡으로 알려 주세요`) } });
      await seen(status, '알림이 여럿인 접수 결과의 첫 줄이 화면 밖이에요');
      await clean(step);
      // 칸을 짚지 않는 거절(출근 전)과, 접수 칸에 없는 상담 칸을 짚는 거절: 까닭이 단추 아래에만 있어요.
      for (const fail of [{ code: 'not_working', message: '출근부터 찍어 주세요' }, { code: 'bad_request', field: 'sale.plan', message: '요금제를 확인해 주세요' }]) {
        await file({ fail });
        const why = slip.locator('.slip-act .slip-err');
        await seen(why, `접수가 안 된 까닭(${fail.message})이 화면 밖이에요`);
        check((await why.textContent()) === fail.message, `접수가 안 된 까닭 글: ${await why.textContent()}`);
        await clean(step);
      }
      // 서버의 답을 받지 못한 때: 확인 한 장이 그대로라 화면이 줄지 않아도, 단추 아래의 글은 아래 띠에 가려요. 접수가 이미 들어갔을 수 있다는 글과
      // [다시 보내기]가 같이 보여야 해요.
      await file({ fail: { code: 'offline', message: '서버에 연결하지 못했어요' } });
      const lostWhy = slip.locator('.slip-act .slip-err');
      await seen(lostWhy, '서버의 답을 받지 못했다는 글이 화면 밖이에요');
      check((await lostWhy.textContent()).includes('접수가 들어갔을 수도 있어요'), `서버의 답을 받지 못한 글: ${await lostWhy.textContent()}`);
      await seen(slipRetry, '서버의 답을 받지 못한 뒤의 [다시 보내기]가 화면 밖이에요');
      await clean(step);
      await page.setViewportSize(vpWas);
    }

    step = '34c. 판매 ② 접수에 붙이기(PA-3 · PA-4): split_customer_text · undo_split · split_over_selected · switch_kind_button · serial_only';
    {
      const openSlip = async () => {
        await open('home');
        await visible('inv-home');
        await button('상담').click();
        await visible('inv-consult');
        await slipQuote();
        await slipGo.click();
        await page.locator('#slip-cust-name').waitFor();
      };
      const val = (id) => page.locator(`#slip-${id}`).inputValue();
      const custNow = async () => { const o = {}; for (const k of ['name', 'phone', 'rrn', 'addr']) o[k] = await val(`cust-${k}`); return JSON.stringify(o); };
      const EMPTY = JSON.stringify({ name: '', phone: '', rrn: '', addr: '' });
      /** 진짜로 붙여요(클립보드): 여러 줄 칸에 적은 글을 잘라서 그 칸에 붙여요. all = 그 칸의 글을 통째로 골라서. */
      const slipPaste = async (id, text, all = false) => {
        const memo = page.locator('#slip-deal-memo');
        await memo.fill(text);
        await memo.press('Control+A');
        await memo.press('Control+X');
        if (all) await page.locator(`#slip-${id}`).press('Control+A');
        await page.locator(`#slip-${id}`).press('Control+V');
      };
      const box = slip.locator('.slip-split');
      const boxText = async () => ((await box.count()) ? (await box.locator('p').allTextContents()).join(' | ') : '');
      const undo = box.getByRole('button', { name: '되돌리기', exact: true });
      await page.setViewportSize({ width: 360, height: 740 });
      await openSlip();
      // split_customer_text: 카톡 글 하나로 네 칸이 채워지고, 못 넣은 글은 그대로 보여요. 초점은 붙인 칸에 있어요.
      await slipPaste('cust-name', '김가상\n010-1234-5678 900101-1234567\n서울시 가상구 가상로 12\n내일 오전에 와요');
      await box.waitFor({ timeout: 3000 }).catch(() => {});
      check((await custNow()) === JSON.stringify({ name: '김가상', phone: '010-1234-5678', rrn: '900101-1234567', addr: '서울시 가상구 가상로 12' }), `손님 글을 나눠 넣지 않았어요: ${await custNow()}`);
      check((await boxText()) === '이름 · 전화 · 주민번호 · 주소를 나눠 넣었어요 | 이 글은 못 넣었어요: 내일 오전에 와요', `나눠 넣은 뒤의 알림: ${await boxText()}`);
      check(await page.evaluate(() => document.activeElement && document.activeElement.id) === 'slip-cust-name', '붙인 뒤 초점이 붙인 칸에 없어요');
      check(await box.evaluate((n) => { const r = n.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; }), '알림이 화면 밖이에요');
      check((await overflow()).side <= 0, '알림 때문에 화면이 옆으로 넘쳐요');
      await shot('slip-split');
      // undo_split: 넣은 칸이 다 비고 알림도 사라져요.
      await undo.click();
      check((await custNow()) === EMPTY && (await box.count()) === 0, `[되돌리기] 뒤에 남은 것: ${await custNow()}`);
      // 아주 긴 글(4만 자가 넘음)은 읽지 않고 말해요: 다 읽으면 폰이 멈춰요. 앞에서 나눠 넣은 것의 알림과 [되돌리기]는 그대로예요.
      const LONG = '글이 너무 길어요. 필요한 곳만 복사해서 붙여 주세요';
      const typeLong = async (id, first) => {
        await page.locator(`#slip-${id}`).click();
        await page.keyboard.insertText(`${first}\n${'가상 메모예요 '.repeat(6000)}`);
      };
      await typeLong('cust-phone', '010-1234-5678');
      await typeLong('cust-name', '김가상 010-1234-5678');
      await box.waitFor({ timeout: 3000 }).catch(() => {});
      check((await custNow()) === EMPTY && (await boxText()) === LONG && (await undo.count()) === 0, `긴 글: ${(await boxText()).slice(0, 120)} · ${(await custNow()).slice(0, 120)}`);
      await slipPaste('cust-name', '김가상 010-1234-5678');
      await typeLong('cust-addr', '서울시 가상구 가상로 12');
      check((await boxText()) === `${LONG} | 이름 · 전화를 나눠 넣었어요` && (await val('cust-addr')) === '', `나눠 넣은 뒤의 긴 글: ${(await boxText()).slice(0, 120)}`);
      await undo.click();
      check((await custNow()) === EMPTY && (await box.count()) === 0, `긴 글 뒤의 [되돌리기]: ${await custNow()}`);
      // 자판의 클립보드는 '친 글'로 들어와요. 이미 적힌 칸은 그대로 두고 말해요. 되돌려도 그 뒤에 고친 칸은 그대로예요.
      await page.locator('#slip-cust-addr').fill('가상동 1');
      await page.locator('#slip-cust-phone').click();
      await page.keyboard.insertText('김가상 010-1234-5678 900101-1234567\n서울시 가상구 가상로 12');
      await box.waitFor();
      check((await boxText()) === '이름 · 전화 · 주민번호를 나눠 넣었어요 | 주소는 이미 적혀 있어서 그대로 뒀어요', `적힌 칸이 있을 때의 알림: ${await boxText()}`);
      check((await val('cust-addr')) === '가상동 1', '이미 적힌 주소가 바뀌었어요');
      await page.locator('#slip-cust-phone').fill('010-9999-0000');
      await undo.click();
      check((await custNow()) === JSON.stringify({ name: '', phone: '010-9999-0000', rrn: '', addr: '가상동 1' }), `고친 칸까지 되돌렸어요: ${await custNow()}`);
      check((await boxText()) === '넣은 칸을 비웠어요. 전화는 그 뒤에 고쳐서 그대로 뒀어요' && (await box.getByRole('button').count()) === 0, `덜 되돌린 까닭: ${await boxText()}`);
      // 한 가지뿐인 글은 지금처럼 그 칸에 그대로 들어가요.
      await slipPaste('cust-name', '김가상');
      check((await val('cust-name')) === '김가상' && (await box.count()) === 0, '한 가지뿐인 글이 그 칸에 그대로 안 들어갔어요');
      // split_over_selected: 칸의 글을 통째로 골라 붙이면 그 칸은 빈 칸이에요(앞 손님의 이름이 안 남아요). 되돌리면 앞 글이 돌아와요.
      await page.locator('#slip-cust-phone').fill('');
      await page.locator('#slip-cust-addr').fill('');
      await page.locator('#slip-cust-name').fill('이가상');
      await slipPaste('cust-name', '김가상 010-1234-5678', true);
      check((await custNow()) === JSON.stringify({ name: '김가상', phone: '010-1234-5678', rrn: '', addr: '' }), `통째로 골라 붙인 칸: ${await custNow()}`);
      await undo.click();
      check((await custNow()) === JSON.stringify({ name: '이가상', phone: '', rrn: '', addr: '' }) && (await box.count()) === 0, `덮어 붙인 것을 되돌린 뒤: ${await custNow()}`);
      // switch_kind_button: 미성년자의 글이어도 구분은 저절로 안 바꾸고 단추를 보여요. 누르면 구분을 바꾸고 대리인 칸까지 다시 나눠 넣고, 되돌리면
      // 구분도 돌아와요.
      await page.locator('#slip-cust-name').fill('');
      const vpKeys = page.viewportSize();
      await page.setViewportSize({ width: 360, height: 440 }); // 자판이 올라온 폰
      await slipPaste('cust-rrn', '김가상 120101-3234567 010-1234-5678\n법정대리인 이가상(모) 010-8765-4321 800101-2234567');
      const kindBtn = box.getByRole('button', { name: '미성년자로 바꾸고 넣기', exact: true });
      await kindBtn.waitFor();
      check((await val('cust-kind')) === '개인' && (await page.locator('#slip-cust-agent').count()) === 0, '단추를 누르기 전에 구분이 저절로 바뀌었어요');
      check((await boxText()).endsWith(' | 손님이 미성년자예요'), `단추의 까닭을 안 말했어요: ${await boxText()}`);
      const twoBtns = await box.getByRole('button').evaluateAll((bs) => bs.map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), Math.round(r.right)]; }));
      check(twoBtns.length === 2 && twoBtns.every(([t, b, r]) => b - t >= 40 && r <= 360) && twoBtns[1][0] - twoBtns[0][1] >= 6, `알림의 단추 둘이 작거나 붙어 있거나 넘쳐요: ${JSON.stringify(twoBtns)}`);
      // split_over_keyboard: 자판이 올라와 화면이 낮아도 단추가 아래 띠 뒤에 안 숨어요. 단추를 누른 뒤에도요.
      const inSight = () => box.getByRole('button').evaluateAll((bs) => bs.every((b) => { const r = b.getBoundingClientRect(); return [r.top + 2, r.bottom - 2].every((y) => document.elementFromPoint(r.left + 20, y) === b); }));
      // 붙인 뒤에 자판이 올라와도요: 치던 칸만 가운데로 데려오면 그 밑의 단추가 아래 띠 뒤로 가요.
      await page.setViewportSize({ width: 360, height: 740 });
      await page.evaluate(() => { document.getElementById('slip-cust-rrn').scrollIntoView({ block: 'end' }); });
      await page.setViewportSize({ width: 360, height: 440 });
      await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
      check(await inSight(), '붙인 뒤 화면이 낮아지자 알림의 단추가 가려졌어요');
      check(await inSight(), `낮은 화면에서 알림의 단추가 가려졌어요: ${JSON.stringify(twoBtns)}`);
      await shot('slip-split-kind');
      await kindBtn.click();
      await page.locator('#slip-cust-agent').waitFor();
      check(await inSight(), '낮은 화면에서 단추를 누른 뒤 [되돌리기]가 가려졌어요');
      await page.setViewportSize(vpKeys);
      check((await val('cust-kind')) === '미성년자' && (await val('cust-agent')) === '이가상' && (await val('cust-agent_rel')) === '모' && (await val('cust-agent_phone')) === '010-8765-4321', '대리인 칸을 안 채웠어요');
      check((await boxText()).startsWith('구분을 미성년자로 바꿨어요 | '), `구분을 바꾼 것을 안 말했어요: ${await boxText()}`);
      await undo.click();
      check((await val('cust-kind')) === '개인' && (await page.locator('#slip-cust-agent').count()) === 0 && (await custNow()) === EMPTY, '되돌렸는데 구분이나 칸이 그대로예요');
      // serial_only: 줄을 통째로 붙여도 번호만 들어가고 재고를 물어요. 여럿이면 하나를 고르지 않고, 손님 번호는 넣지도 묻지도 않아요.
      const note = async () => slip.locator('.slip-serial-note').textContent();
      const asked = async () => (await calls()).filter((c) => c.name === 'inv_slip_serial').map((c) => c.args.n);
      await slipPaste('deal-serial', '김가상 010-1234-5678\t가상폰 256 블랙\t0000777\tLG U+');
      await slip.locator('.slip-serial-note', { hasText: '이 매장 재고예요' }).waitFor({ timeout: 3000 }).catch(() => {});
      check((await val('deal-serial')) === '0000777', `일련번호 칸에 번호만 안 들어갔어요: ${await val('deal-serial')}`);
      check((await note()).includes('이 매장 재고예요'), `붙인 번호의 재고를 안 물었어요: ${await note()}`);
      await slipPaste('deal-serial', '0000111\n0000777');
      check((await val('deal-serial')) === '0000777' && (await note()) === '번호가 2개예요(0000111 · 0000777). 팔 폰의 번호 하나만 붙여 주세요', `번호가 둘인 글: ${await val('deal-serial')} / ${await note()}`);
      await slipPaste('deal-serial', '900101-1234567');
      await page.locator('#slip-deal-serial').press('Tab');
      check((await val('deal-serial')) === '0000777' && (await note()).startsWith('이 글에서 일련번호를 못 찾았어요'), `주민번호를 붙인 글: ${await val('deal-serial')} / ${await note()}`);
      await typeLong('deal-serial', '0000111');
      check((await val('deal-serial')) === '0000777' && (await note()) === LONG, `일련번호 칸의 긴 글: ${(await val('deal-serial')).slice(0, 40)} / ${await note()}`);
      check((await asked()).every((n) => n === '0000777'), `손님 번호로 재고를 물었어요: ${(await asked()).length}번`);
      // 접수 칸을 지우면 알림 속 글도 같이 없어져요. 붙인 글은 저장소에도 다른 명령에도 없어요.
      await page.locator('#slip-cust-addr').fill('');
      await slipPaste('cust-addr', '김가상 010-1234-5678 900101-1234567\n가상 메모예요');
      await box.waitFor();
      await button('새 상담').click();
      await page.locator('#confirm-sheet').getByRole('button', { name: '지우고 새 상담', exact: true }).click();
      await page.waitForFunction(() => !document.querySelector('#slip-cust-name'));
      await slipGo.click();
      await page.locator('#slip-cust-name').waitFor();
      check((await custNow()) === EMPTY && (await box.count()) === 0, `새 상담 뒤에도 붙인 글이 남았어요: ${await custNow()}`);
      // 손님 글에 일련번호도 있으면 그 칸에 넣고 재고를 물어요. 되돌리면 재고 알림도 지워요.
      const WITH_SERIAL = '김가상 010-1234-5678\n일련번호 0000777';
      await slipPaste('cust-name', WITH_SERIAL);
      await slip.locator('.slip-serial-note', { hasText: '이 매장 재고예요' }).waitFor({ timeout: 3000 }).catch(() => {});
      check((await val('deal-serial')) === '0000777' && (await note()).includes('이 매장 재고예요'), `손님 글의 일련번호: ${await val('deal-serial')} / ${await note()}`);
      await undo.click();
      check((await val('deal-serial')) === '' && (await note()) === '', `되돌린 뒤 일련번호 칸: ${await val('deal-serial')} / ${await note()}`);
      // [일련번호는 개통실이 채워요] · 유심만이면 그 칸이 잠겨 있어요: 넣지 않고 못 넣었다고 말해요.
      const later = slip.getByRole('button', { name: '일련번호는 개통실이 채워요' });
      const usimOnly = page.locator('#slip-deal-usim_only');
      for (const [why, on, off] of [
        ['개통실이 채울 때', () => later.click(), () => later.click()],
        ['유심만일 때', () => usimOnly.check(), () => usimOnly.uncheck()],
      ]) {
        await on();
        await slipPaste('cust-name', WITH_SERIAL);
        await box.waitFor({ timeout: 3000 }).catch(() => {});
        check((await val('deal-serial')) === '' && (await boxText()) === '이름 · 전화를 나눠 넣었어요 | 이 글은 못 넣었어요: 일련번호 0000777', `${why}: ${await val('deal-serial')} / ${await boxText()}`);
        await undo.click();
        await off();
      }
      // 한글을 조합하는 중에 들어오는 글자는 붙인 글이 아니에요(같은 글자라도 조합 중이 아니면 붙인 글이에요).
      const arrives = (isComposing) => page.locator('#slip-cust-name').evaluate((el, on) => el.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: '김가상 010-1234-5678', bubbles: true, cancelable: true, isComposing: on })), isComposing);
      check((await arrives(true)) && (await box.count()) === 0, '한글을 조합하는 중인데 붙인 글로 봤어요');
      check(!(await arrives(false)) && (await box.count()) === 1, '자판이 한 번에 넣은 글을 붙인 글로 안 봤어요');
      await undo.click();
      await nothingKept(step, ['김가상', '1234567', '12345678', '가상 메모예요']);
      await page.setViewportSize({ width: 390, height: 800 });
      await nothingKept(step, ['1234-5678', '8765-4321']); // 전화는 줄표가 있는 꼴로 넣어요
    }
    await clean(step);

    step = '35. 판매 ② 접수: dup_line · offline_blocks_and_keeps';
    // dup_line: 30일 안에 접수된 일련번호면 카톡 안내와 앞 접수번호, 일련번호 칸에 초점, 값은 그대로.
    await open('slip-dup');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await slipQuote();
    await slipGo.click();
    await page.locator('#slip-cust-name').waitFor();
    await slipCust('손님셋');
    await page.locator('#slip-deal-serial').fill('0000888');
    await slipGo.click();
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    const dupLine = slip.locator('.slip-err', { hasText: '이미 접수된 일련번호예요. 개통실에 카톡으로 알려 주세요' });
    await dupLine.waitFor();
    check((await dupLine.textContent()).includes('261203-0007'), '겹침 안내에 앞 접수번호가 없어요');
    check(await page.evaluate(() => document.activeElement && document.activeElement.id === 'slip-deal-serial'), '겹침 뒤 일련번호 칸에 초점이 없어요');
    check((await page.locator('#slip-cust-name').inputValue()) === '손님셋', '겹침 거절 뒤 입력한 값이 사라졌어요');
    check((await slipRetry.count()) === 0, '겹침 거절인데 [다시 보내기]가 있어요');
    // fault_shows_at_field(전체 점검 APPSALES-1): 겹침 안내가 일련번호 칸 바로 아래에도 있어요.
    const dupFault = slip.locator('.slip-f[data-f="deal.serial"] .slip-fault');
    check((await dupFault.count()) === 1 && (await dupFault.textContent()) === (await dupLine.textContent()), '일련번호 칸 아래에 겹침 안내가 없어요');
    check((await page.locator('#slip-deal-serial').getAttribute('aria-invalid')) === 'true', '겹친 일련번호 칸에 표시(aria-invalid)가 없어요');
    // agency_refusal_refetches_lists: 서버가 대리점을 받지 않으면(그 사이 [자료]에서 바뀜) 목록을 다시 받고 그 칸을 알려요(전체 점검 이음새 4).
    // 새 목록에 고른 대리점이 없으면 칸을 비워요. 새 목록의 대리점이 하나뿐이면 그 대리점을 저절로 골라요(전체 점검 UX-8).
    await page.evaluate(() => {
      window.__fake.inv_slip_post = () => Promise.reject({ code: 'bad_request', field: 'deal.agency', message: '대리점을 다시 골라 주세요' });
      const real = window.__fake.inv_slip_lists;
      window.__fake.inv_slip_lists = (a) => ({ ...real(a), agencies: { SK: ['새대리점'], KT: ['CD'], LG: ['EF'] } });
    });
    const listsBefore = await count('inv_slip_lists');
    await slipGo.click();
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    await slip.locator('.slip-err', { hasText: '대리점을 다시 골라 주세요' }).waitFor();
    check((await count('inv_slip_lists')) === listsBefore + 1, `대리점 거절 뒤 목록을 다시 받지 않았어요(${(await count('inv_slip_lists')) - listsBefore}번)`);
    const agencyOpts = await page.locator('#slip-deal-agency option').allTextContents();
    check(agencyOpts.includes('새대리점') && !agencyOpts.includes('AB') && (await page.locator('#slip-deal-agency').inputValue()) === '새대리점',
      `다시 받은 대리점 목록이 칸에 없어요: ${JSON.stringify(agencyOpts)} · 고른 값 '${await page.locator('#slip-deal-agency').inputValue()}'`);
    check(await page.evaluate(() => document.activeElement && document.activeElement.id === 'slip-deal-agency'), '대리점 거절 뒤 대리점 칸에 초점이 없어요');
    check((await page.locator('#slip-cust-name').inputValue()) === '손님셋', '대리점 거절 뒤 입력한 값이 사라졌어요');
    const agencyFault = slip.locator('.slip-f[data-f="deal.agency"] .slip-fault');
    check((await agencyFault.count()) === 1 && (await agencyFault.textContent()) === '대리점을 다시 골라 주세요' && (await slip.locator('.slip-fault').count()) === 1,
      '대리점 거절 글이 대리점 칸 아래로 옮겨 가지 않았어요');
    // next_consult_yes_clears_deal_only(전체 점검 APPSALES-3): [이어서 …] 물음에 [지우고 이어서]면 접수 정보만 지우고 손님은 남겨요.
    await button('이어서 유선 상담').click();
    await leaveSheet.waitFor({ state: 'visible' });
    await leaveSheet.getByRole('button', { name: '지우고 이어서', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('sk').value === 'w');
    check((await page.locator('#slip-cust-name').inputValue()) === '손님셋' && (await page.locator('#slip-deal-memo').inputValue()) === ''
      && (await slip.locator('.slip-err').count()) === 0, '[지우고 이어서]인데 접수 정보만 지워지지 않았어요');
    await clean(step);
    // offline_blocks_and_keeps: 서버에 닿지 않으면 목록도 접수도 안 되고, 값은 화면에 그대로, 대기열에 넣지 않아요.
    await open('slip-offline');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await slipQuote();
    await slipGo.click();
    await page.locator('#slip-cust-name').waitFor();
    await slip.locator('.slip-off', { hasText: '서버에 연결된 뒤 접수할 수 있어요' }).waitFor();
    await page.locator('#slip-cust-name').fill('손님넷');
    await page.locator('#slip-cust-rrn').fill('900101-1000000');
    await slipGo.click();
    await page.waitForFunction(() => window.__calls.filter((c) => c.name === 'inv_slip_lists').length >= 2);
    await slip.locator('.slip-off', { hasText: '서버에 연결된 뒤 접수할 수 있어요' }).waitFor();
    check((await slipSum.count()) === 0, '서버에 닿지 않는데 확인 한 장이 떴어요');
    check((await count('inv_slip_post')) === 0, '서버에 닿지 않는데 접수를 보냈어요');
    check((await page.locator('#slip-cust-name').inputValue()) === '손님넷', '서버에 닿지 않을 때 입력한 값이 사라졌어요');
    // offline_says_why_at_button(전체 점검 APPSALES-4): 못 받은 까닭이 [접수] 아래에도 보여요(긴 칸에서는 맨 위 알림 줄이 화면 밖이에요).
    const offErr = slip.locator('.slip-err');
    await offErr.waitFor();
    check((await offErr.count()) === 1 && (await offErr.textContent()) === '서버에 연결된 뒤 접수할 수 있어요', '서버에 닿지 않는데 [접수] 아래에 까닭이 없어요');
    // double_tap_one_lists_call: 목록을 받는 동안(1.5초) [접수]가 잠기고 한 줄로 알려요. 두 번 톡 해도 목록은 한 번만 받아요.
    await page.evaluate(() => {
      window.__fake.inv_slip_lists = () => new Promise((ok, no) => setTimeout(() => no({ status: null, code: 'offline', message: '서버에 닿지 않아요. 인터넷을 확인해 주세요' }), 1500));
    });
    const offLists = await count('inv_slip_lists');
    await slipGo.dblclick(TWICE);
    const checkingLine = slip.locator('.slip-checking');
    await checkingLine.waitFor();
    check((await checkingLine.textContent()) === '확인하는 중이에요…' && (await checkingLine.getAttribute('role')) === 'status', '목록을 받는 중인데 알리는 줄이 달라요');
    check(await slipGo.isDisabled(), '목록을 받는 중인데 [접수]를 또 누를 수 있어요');
    await checkingLine.waitFor({ state: 'detached' });
    await offErr.waitFor();
    check((await count('inv_slip_lists')) === offLists + 1, `[접수]를 두 번 톡 했더니 목록을 ${(await count('inv_slip_lists')) - offLists}번 받았어요`);
    check(!(await slipGo.isDisabled()) && (await offErr.textContent()) === '서버에 연결된 뒤 접수할 수 있어요', '목록을 못 받은 뒤 [접수]가 잠겼거나 까닭이 없어요');
    check((await page.locator('#slip-cust-name').inputValue()) === '손님넷' && (await count('inv_slip_post')) === 0, '두 번 톡 한 뒤 값이 사라졌거나 접수를 보냈어요');
    // update_says_where_and_how(전체 점검 APPSALES-8): 서버가 이 판의 앱을 받지 않으면(app_too_old) 연결 탓을 하지 않고, 어디서
    // 받아 어떻게 까는지(지우지 말고 그 위에)까지 말해요: 맨 위 알림 줄 · 대리점 칸 아래 · [접수] 아래 모두 같은 글이에요.
    const UPDATE_TEXT = '앱을 업데이트해 주세요. 구글 드라이브에서 새 굳폰재고 파일을 받아, 지우지 말고 그 위에 깔아 주세요';
    await page.evaluate(() => {
      window.__fake.inv_slip_lists = () => Promise.reject({ status: 426, code: 'app_too_old', message: '앱을 업데이트해 주세요' });
    });
    await slipGo.click();
    await slip.locator('.slip-off', { hasText: '구글 드라이브' }).waitFor();
    check((await slip.locator('.slip-off').textContent()) === UPDATE_TEXT, `앱 판이 낮을 때 맨 위 알림 줄: ${await slip.locator('.slip-off').textContent()}`);
    const oldNote = await slip.locator('.slip-f[data-f="deal.agency"] .note').first().textContent();
    check(oldNote === UPDATE_TEXT, `앱 판이 낮을 때 대리점 칸 아래 글: ${oldNote}`);
    await offErr.waitFor();
    check((await offErr.textContent()) === UPDATE_TEXT, `앱 판이 낮을 때 [접수] 아래 글: ${await offErr.textContent()}`);
    check((await page.locator('#slip-cust-name').inputValue()) === '손님넷' && (await count('inv_slip_post')) === 0, '앱 판이 낮다는 답 뒤 값이 사라졌거나 접수를 보냈어요');
    await nothingKept(step, ['손님넷', '900101']);
    await clean(step);

    step = '36. 판매 ② 접수: shared_phone_needs_login · office_picks_store_seller';
    // shared_phone_needs_login: 공용 폰(사람 없는 열쇠)에는 [접수]가 없고 어디서 접수하는지 알려요.
    await open('shared');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await slip.waitFor();
    check((await slipGo.count()) === 0, '공용 폰에 [접수]가 있어요');
    check((await slip.textContent()).includes('공용 폰에서는 접수할 수 없어요'), `공용 폰 접수 칸 글: ${await slip.textContent()}`);
    check((await names()).every((n) => !n.startsWith('inv_slip_')), '공용 폰이 접수 명령을 불렀어요');
    await clean(step);
    // office_picks_store_seller: 개통실 사람은 매장·판매자를 골라야 [접수]가 열려요. 나쁜 이름도 글자 그대로.
    await open('slip-office');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await slipQuote();
    await slipGo.click();
    await page.locator('#slip-as-place').waitFor();
    await slipCust('손님다섯');
    // office_serial_note_uses_picked_store: 개통실은 서버의 here가 늘 거짓이라, 고른 매장의 재고면 '이 매장 재고예요'(전체 점검 S2C-9).
    // 매장을 바꾸면 일련번호를 다시 물어요.
    await page.locator('#slip-as-place').selectOption({ label: '본점' });
    await page.locator('#slip-deal-serial').fill('0000777');
    await page.locator('#slip-deal-serial').press('Tab');
    await slip.locator('.slip-serial-note', { hasText: '다른 매장(창동) 재고예요' }).waitFor();
    await page.locator('#slip-as-place').selectOption({ label: '창동' });
    await slip.locator('.slip-serial-note', { hasText: '이 매장 재고예요' }).waitFor({ timeout: 3000 }).catch(() => {});
    check((await slip.locator('.slip-serial-note').textContent()) === '이 매장 재고예요', `고른 매장(창동)의 재고인데 알림 줄: ${await slip.locator('.slip-serial-note').textContent()}`);
    await page.locator('#slip-deal-serial').fill('');
    await page.locator('#slip-deal-serial').press('Tab');
    await page.locator('#slip-as-place').selectOption('');
    await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    check(await slipGo.isDisabled(), '매장·판매자를 고르기 전에 [접수]가 열려 있어요');
    await page.locator('#slip-as-place').selectOption({ label: '창동' });
    check(await slipGo.isDisabled(), '판매자를 고르기 전에 [접수]가 열려 있어요');
    check((await page.locator('#slip-as-seller option').allTextContents()).includes(`${BAD}이시험`), '나쁜 판매자 이름이 글자 그대로 없어요');
    await page.locator('#slip-as-seller').selectOption('김시험');
    check(!(await slipGo.isDisabled()), '매장·판매자를 골랐는데 [접수]가 잠겨 있어요');
    await slipGo.click();
    check((await slipSum.locator('tr', { hasText: '매장' }).first().locator('td').textContent()) === '창동', '확인 한 장에 고른 매장이 없어요');
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    await slipDone.waitFor();
    const officeBody = (await slipPosts()).pop();
    check(officeBody.as && officeBody.as.place_id === 3 && officeBody.as.seller === '김시험', `개통실 접수의 as: ${JSON.stringify(officeBody.as)}`);
    await clean(step);

    step = '37. 판매 ② 접수: idle_30_min_clears_customer · consult_work_keeps_customer';
    await open('home');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await slipGo.click();
    await page.locator('#slip-cust-name').fill('잠깐손님');
    // 손님을 먼저 적고 상담을 만지는 동안은 지우지 않아요. 켜 둔 화면의 1분 확인(다시 그리기)은 손댄 것으로 치지 않아요.
    await page.clock.fastForward('20:00');
    await slipQuote();
    await page.clock.fastForward('20:00');
    check((await page.locator('#slip-cust-name').inputValue()) === '잠깐손님', '상담을 만지고 있는데 30분 지우기가 손님 칸을 지웠어요');
    // 30분 지운 뒤 목록은 뒤에서 다시 받아요(그 사이 [자료]에서 바뀌었을 수 있어요). 못 받으면 받아 둔 목록을 그대로 써요(전체 점검 이음새 4).
    const idleLists = await count('inv_slip_lists');
    await page.evaluate(() => {
      window.__slipListsReal = window.__fake.inv_slip_lists;
      window.__fake.inv_slip_lists = () => Promise.reject({ code: 'offline', message: '서버에 닿지 않아요. 인터넷을 확인해 주세요' });
    });
    await page.clock.fastForward('31:00');
    await page.waitForFunction(() => {
      const el = document.getElementById('slip-cust-name');
      return el !== null && el.value === '';
    });
    await page.waitForFunction((k) => window.__calls.filter((c) => c.name === 'inv_slip_lists').length > k, idleLists, { timeout: 3000 }).catch(() => {});
    check((await count('inv_slip_lists')) === idleLists + 1, `30분 지운 뒤 목록을 다시 받지 않았어요(${(await count('inv_slip_lists')) - idleLists}번)`);
    await page.waitForTimeout(200);
    check((await page.locator('#slip-deal-agency option').allTextContents()).includes('AB') && (await slip.locator('.slip-off').count()) === 0,
      '목록을 다시 받지 못했는데 받아 둔 대리점 목록이 사라졌어요');
    await page.evaluate(() => { window.__fake.inv_slip_lists = window.__slipListsReal; });
    // idle_clear_says_why(전체 점검 UX-3 · SLIP-7): 지운 자리에 까닭 한 줄이 남아요. 바로 치는 글자에는 사라지지 않고
    // (치던 중에 지워졌을 때 못 보고 지나가지 않게), 5초 넘게 지난 뒤 손대면 치워요.
    const idleLine = slip.locator('.slip-idle');
    check((await idleLine.count()) === 1 && (await idleLine.textContent()) === '30분 동안 입력이 없어서 적어 둔 손님·접수 정보를 지웠어요. 다시 적어 주세요.'
      && (await idleLine.getAttribute('role')) === 'status', '30분 동안 손대지 않아 지웠는데 까닭 줄이 없어요');
    await page.locator('#slip-cust-name').fill('바로손님');
    check((await idleLine.count()) === 1, '지운 까닭 줄이 첫 입력에 바로 사라졌어요');
    await page.clock.fastForward('00:06');
    await page.locator('#slip-cust-name').fill('');
    check((await idleLine.count()) === 0, '다시 적기 시작했는데 지운 까닭 줄이 남았어요');
    // tap_after_30_min_still_clears: 1분 확인이 돌지 못한 채(앱이 뒤에 있었음) 30분이 지났으면, 칸을 만지기 전에 먼저 지워요(전체 점검 S2D-2).
    const jump31 = async () => page.clock.setSystemTime((await page.evaluate(() => Date.now())) + 31 * 60_000);
    const nameNow = async () => ((await page.locator('#slip-cust-name').count()) ? page.locator('#slip-cust-name').inputValue() : '');
    await page.locator('#slip-cust-name').fill('멈춘손님');
    await jump31();
    await page.locator('#slip-cust-phone').fill('010');
    check((await nameNow()) === '', `30분 넘게 멈춘 뒤 다른 칸을 만졌는데 앞 손님 이름이 '${await nameNow()}'예요`);
    check((await page.locator('#slip-cust-phone').count()) === 0 || (await page.locator('#slip-cust-phone').inputValue()) === '', '30분 지우기 뒤에 만진 값이 남았어요');
    check((await idleLine.count()) === 1, '멈췄다가 칸을 만져서 지웠는데 까닭 줄이 없어요');
    // 상담 칸을 만져도 먼저 지워요.
    await page.locator('#slip-cust-name').fill('멈춘손님둘');
    await jump31();
    await devq.click();
    check((await nameNow()) === '', `30분 넘게 멈춘 뒤 상담을 만졌는데 앞 손님 이름이 '${await nameNow()}'예요`);
    // 앱이 다시 앞으로 올 때(visibilitychange)도 바로 봐요.
    await page.locator('#slip-cust-name').fill('멈춘손님셋');
    await jump31();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    check((await nameNow()) === '', `30분 넘게 멈춘 뒤 앱이 앞으로 왔는데 앞 손님 이름이 '${await nameNow()}'예요`);
    // press_counts_as_touch: [접수]를 누른 것도 손댄 것이라, 그 뒤 2분 만에 30분 지우기가 앞 입력 때부터 세어 지우지 않아요(PC와 같게).
    await page.locator('#slip-cust-name').fill('누른손님');
    await page.clock.setSystemTime((await page.evaluate(() => Date.now())) + 29 * 60_000);
    await slipGo.click();
    await page.clock.fastForward('02:00');
    check((await nameNow()) === '누른손님', `[접수]를 누르고 2분 만에 30분 지우기가 손님 이름을 지웠어요('${await nameNow()}')`);
    await clean(step);

    step = '38. 판매 ② [내 접수]: my_slips_list · state_texts · my_slip_detail_open · no_edit_buttons · logout_clears_my_slips';
    // 첫 화면 [상담] 옆 [내 접수](직원·개통실). 지어낸 접수 넷 가운데 셋이 내 것(들어감·넣는 중·못 넣음), 최근 것부터.
    await open('my-slips');
    await visible('inv-home');
    const tileConsult = await page.locator('#btn-consult').boundingBox();
    const tileMine = await page.locator('#btn-myslips').boundingBox();
    check(Math.abs(tileConsult.y - tileMine.y) < 1 && tileConsult.x < tileMine.x, '[내 접수]가 [상담] 옆이 아니에요');
    await button('내 접수').click();
    await visible('inv-myslips');
    const myRows = page.locator('#myslips-list .slip-row');
    await myRows.first().waitFor();
    check((await myRows.count()) === 3, `내 접수 줄이 ${await myRows.count()}개예요`);
    const rowNos = await myRows.evaluateAll((els) => els.map((e) => e.dataset.no));
    check(JSON.stringify(rowNos) === JSON.stringify(['261204-0003', '261204-0002', '261204-0001']), `내 접수 차례: ${JSON.stringify(rowNos)}`);
    // state_texts: PC와 같은 글(같은 바이트 slip-fields.js의 ledgerText).
    const stateOf = async (no) => page.locator(`#myslips-list .slip-row[data-no="${no}"] .slip-row-state`).textContent();
    check((await stateOf('261204-0001')).startsWith('장부에 들어갔어요(41줄)'), `들어감 글: ${await stateOf('261204-0001')}`);
    check((await stateOf('261204-0002')).startsWith('장부에 넣는 중이에요'), `넣는 중 글: ${await stateOf('261204-0002')}`);
    check((await stateOf('261204-0003')).startsWith('장부에 못 넣었어요. 개통실에 알려 주세요'), `못 넣음 글: ${await stateOf('261204-0003')}`);
    const listText = await page.locator('#myslips-list').textContent();
    check(listText.includes('손님일 · 010-1111-2222') && !listText.includes('****'), '목록의 손님 값이 그대로 보이지 않아요');
    check(listText.includes(`${BAD}폰`) && listText.includes('개통실이 채워요'), '목록의 상품·일련번호 줄이 달라요');
    // no_edit_buttons: 목록·상세 어디에도 고치기·취소·지우기 단추가 없어요.
    const noEdit = async (where) => {
      const labels = await page.locator('#inv-myslips button').allTextContents();
      check(!labels.some((t) => /고치|취소|수정|삭제|지우/.test(t)), `${where}에 고치기·취소 단추가 있어요: ${JSON.stringify(labels)}`);
    };
    await noEdit('[내 접수] 목록');
    // my_slip_detail_open: 줄을 누르면 처음 입력한 기록(손님 값 그대로, 사장님 결정 2026-12-19)과 안내 글.
    await page.locator('#myslips-list .slip-row[data-no="261204-0001"]').click();
    const detail = page.locator('#myslips-detail');
    await detail.locator('h2', { hasText: '접수 261204-0001' }).waitFor();
    check(await page.locator('#myslips-list').isHidden(), '상세를 여는데 목록이 그대로 보여요');
    const detailText = await detail.textContent();
    check(detailText.includes('판매사가 처음 입력한 기록이에요. 장부에서 고친 값과 다를 수 있어요.'), '상세에 처음 입력 기록 안내가 없어요');
    check(detailText.includes('900101-1000000') && detailText.includes('손님일') && !detailText.includes('******'), '상세의 손님 값이 그대로 보이지 않아요');
    check(detailText.includes('장부에 없는 칸이라 못 넣었어요: 권역'), '상세에 장부에 없는 칸 줄이 없어요');
    check(detailText.includes('고칠 것은 개통실에 카톡으로 알려 주세요.'), '상세에 카톡 안내가 없어요');
    await noEdit('[내 접수] 상세');
    await shot('myslips-detail');
    await detail.getByRole('button', { name: '목록으로', exact: true }).click();
    await myRows.first().waitFor();
    check(await detail.isHidden(), '[목록으로] 뒤에 상세가 보여요');
    // [새로 보기]: 넣는 중이던 접수가 장부에 들어가면 다시 불러 바뀐 글을 봐요.
    await page.evaluate(() => {
      const x = window.__fakeState.slips.find((y) => y.no === '261204-0002');
      x.ledger = { state: 'sent', row: 43, at: x.at, missing: [], err: null };
    });
    await button('새로 보기').click();
    await page.waitForFunction(() => {
      const el = document.querySelector('#myslips-list .slip-row[data-no="261204-0002"] .slip-row-state');
      return !!el && el.textContent.startsWith('장부에 들어갔어요(43줄)');
    }, null, { timeout: 5000 });
    // logout_clears_my_slips: 열쇠가 없어져 로그인 화면으로 가면 목록·상세 글을 지워요.
    await page.locator('#myslips-list .slip-row[data-no="261204-0002"]').click();
    await detail.locator('h2', { hasText: '접수 261204-0002' }).waitFor();
    await page.evaluate(() => window.__emit('inv://changed', window.__fakeStatus({ signed_in: false })));
    await visible('inv-login');
    const leftText = await page.locator('#inv-myslips').textContent();
    check(!leftText.includes('손님이') && !leftText.includes('010-1111-2222'), '로그인 화면으로 갔는데 [내 접수] 손님 값이 남았어요');
    await clean(step);
    // 공용 폰은 사람이 없어 [내 접수]가 없어요.
    await open('shared');
    await visible('inv-home');
    check(await page.locator('#btn-myslips').isHidden(), '공용 폰에 [내 접수]가 보여요');
    await clean(step);

    step = '39. 판매 ② 마지막 점검: role_from_server_lists · new_consult_waits_for_answer · key_gone_elsewhere_clears';
    // role_from_server_lists: 로그인 때 받은 역할(직원)이 아니라 서버 목록의 as로 개통실인지 정해요(관리자가 그사이 바꿔도).
    await open('home');
    await page.evaluate(() => {
      const real = window.__fake.inv_slip_lists;
      window.__fake.inv_slip_lists = (a) => ({ ...real(a), as: { places: [{ place_id: 1, name: '본점' }, { place_id: 3, name: '창동' }], sellers: [{ name: '김시험', place_id: 3 }] } });
    });
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await slipQuote();
    await slipGo.click();
    await page.locator('#slip-cust-name').waitFor();
    await page.locator('#slip-as-place').waitFor({ timeout: 3000 }).catch(() => {});
    check((await page.locator('#slip-as-place').count()) === 1, '서버 목록은 개통실(as)인데 매장·판매자 고르기가 없어요');
    await clean(step);
    // 거꾸로: 로그인 때는 개통실이었는데 서버 목록이 as 없음(직원)이면 고르기 없이 보내요.
    await open('slip-office');
    await page.evaluate(() => {
      const real = window.__fake.inv_slip_lists;
      window.__fake.inv_slip_lists = (a) => ({ ...real(a), as: null });
    });
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await slipQuote();
    await slipGo.click();
    await page.locator('#slip-cust-name').waitFor();
    await slipCust('손님여섯');
    await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    check((await page.locator('#slip-as-place').count()) === 0, '서버 목록은 직원(as 없음)인데 매장 고르기가 있어요');
    await slipGo.click();
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    await slipDone.waitFor({ timeout: 5000 });
    check(!(await slipPosts()).pop().as, '서버 목록은 직원인데 as를 보냈어요');
    await clean(step);
    // new_consult_waits_for_answer: 보내는 중에 [새 상담]을 눌러도 답을 버리지 않아요(접수 결과 줄이 나와요).
    await open('home');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await slipQuote();
    await slipGo.click();
    await slipCust('급한손님');
    await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await slipGo.click();
    await page.evaluate(() => {
      const real = window.__fake.inv_slip_post;
      window.__fake.inv_slip_post = (a) => new Promise((ok) => setTimeout(() => ok(real(a)), 1500));
    });
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    await page.locator('#inv-consult').getByRole('button', { name: '새 상담', exact: true }).click();
    await slipDone.waitFor({ timeout: 5000 }).catch(() => {});
    check((await slipDone.count()) === 1 && (await slipDone.textContent()).includes('접수 '), '보내는 중에 [새 상담]을 눌렀더니 접수 결과가 사라졌어요');
    check((await page.evaluate(() => window.__fakeState.slips.length)) === 1 && (await count('inv_slip_post')) === 1, '보내는 중 [새 상담]에 접수 수가 맞지 않아요');
    await clean(step);
    // key_gone_elsewhere_clears: 0단계 화면에 있는 동안 열쇠가 없어져도(PC에서 해제) 손님 값을 지워요. 다음 사람이 로그인해도 안 보여요.
    await open('home');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await slipGo.click();
    await page.locator('#slip-cust-name').fill('남은손님');
    await page.locator('#inv-consult .back').click();
    await visible('inv-home');
    await button('설정').click();
    await visible('inv-settings');
    await button('그냥 찍기(0단계 시험)').click();
    await visible('home');
    await page.evaluate(() => {
      window.__statusReal = window.__fake.inv_status;
      window.__fake.inv_status = () => window.__fakeStatus({ signed_in: false });
      window.__emit('inv://changed', window.__fakeStatus({ signed_in: false }));
    });
    await page.locator('#btn-inv-back').click();
    await visible('inv-login');
    await page.evaluate(() => { window.__fake.inv_status = window.__statusReal; });
    await page.locator('#inv-login').getByLabel('이름', { exact: true }).fill('김시험');
    await page.locator('#login-pin').fill('0420');
    await button('로그인').click();
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    if ((await page.locator('#slip-cust-name').count()) === 0) await slipGo.click();
    await page.locator('#slip-cust-name').waitFor();
    check((await page.locator('#slip-cust-name').inputValue()) === '', '열쇠가 없어졌다 다시 로그인했는데 앞 손님 이름이 남았어요');
    await clean(step);
    // key_gone_says_why(APPSALE-4): 저절로 끝나면 로그인 화면에 까닭과, 지워진 것 · 들어갔을지 모르는 접수를 말해요. 손님 값은 넣지 않아요.
    {
      const LOST = '적던 접수가 있었다면 지워졌어요.';
      const ASK_MINE = '[내 접수]에서 먼저 확인';
      const toSlip = async (name) => {
        await open('home');
        await visible('inv-home');
        await button('상담').click();
        await visible('inv-consult');
        await slipQuote();
        await slipGo.click();
        await page.locator('#slip-cust-name').waitFor();
        if (name) await slipCust(name);
      };
      const gone = async () => {
        await page.evaluate(() => {
          window.__statusReal = window.__fake.inv_status;
          window.__fake.inv_status = () => window.__fakeStatus({ signed_in: false });
          window.__emit('inv://changed', window.__fakeStatus({ signed_in: false }));
        });
        await visible('inv-login');
        // 접수 칸이 빈 뒤에 또 알려 와도 처음 글 그대로예요.
        await page.evaluate(() => window.__emit('inv://changed', window.__fakeStatus({ signed_in: false })));
        const t = await loginMsg();
        check(t.startsWith('로그인이 끝났어요. 다시 로그인해 주세요.') && t.endsWith('찍던 목록과 보내기 대기는 남아 있어요.'), `로그인이 저절로 끝난 뒤 로그인 화면의 글: '${t}'`);
        return t;
      };
      // (a) 적던 접수
      await toSlip('지워질손님');
      let t = await gone();
      check(t.includes(LOST) && !t.includes(ASK_MINE), `접수를 적다가 끝났을 때의 글: '${t}'`);
      check(!t.includes('지워질손님') && !/\d/.test(t), `로그인 화면의 글에 손님 값이 있어요: '${t}'`);
      // (d) 다시 로그인하면 글이 없어요(손으로 로그아웃해도 다시 나오지 않아요).
      await page.evaluate(() => { window.__fake.inv_status = window.__statusReal; });
      await page.locator('#login-name').fill('김시험');
      await page.locator('#login-pin').fill('0420');
      await button('로그인').click();
      await visible('inv-home');
      check((await loginMsg()) === '', `다시 로그인한 뒤 로그인 화면의 글: '${await loginMsg()}'`);
      await clean(step);
      // (b) 서버는 받았는데 답이 안 온 접수([다시 보내기]가 떠 있음)
      const sendSlip = async (name) => {
        await toSlip(name);
        await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
        await slipGo.click();
      };
      await sendSlip('답없는손님');
      await page.evaluate(() => {
        const real = window.__fake.inv_slip_post;
        window.__fake.inv_slip_post = (a) => { real(a); return Promise.reject({ code: 'offline', message: '서버에 닿지 않아요. 인터넷을 확인해 주세요' }); };
      });
      await slipSum.getByRole('button', { name: '접수 확정' }).click();
      await slipSum.getByRole('button', { name: '다시 보내기' }).waitFor();
      t = await gone();
      check(t.includes(LOST) && t.includes(ASK_MINE), `답을 못 받은 접수가 있을 때의 글: '${t}'`);
      check(!t.includes('답없는손님'), `로그인 화면의 글에 손님 이름이 있어요: '${t}'`);
      await clean(step);
      // 아직 보내는 중이어도 같아요(늦게 온 접수번호는 버려지니까요).
      await sendSlip('보내던손님');
      await page.evaluate(() => {
        const real = window.__fake.inv_slip_post;
        window.__fake.inv_slip_post = (a) => { const r = real(a); return new Promise((ok) => setTimeout(() => ok(r), 1500)); };
      });
      await slipSum.getByRole('button', { name: '접수 확정' }).click();
      await slip.locator('.slip-sending').waitFor();
      t = await gone();
      check(t.includes(ASK_MINE), `접수를 보내는 중에 끝났을 때의 글: '${t}'`);
      await clean(step);
      // (c) 적은 것이 없으면 두 말이 없어요.
      await toSlip('');
      t = await gone();
      check(t === outOnly, `접수 칸이 비었을 때의 글: '${t}'`);
      await clean(step);
    }

    step = '39b. 판매 ② 2차 점검: one_question_at_a_time · required_marks · new_customer_keeps_consult · logout_asks_when_typed · idle_after_lost_answer · leave_after_lost_answer_keeps_note · press_counts_as_touch · office_lock_says_why';
    // one_question_at_a_time(전체 점검 2차 MSEAMAPP-1): 목록 없이 펼친 접수 칸에서 [접수]가 목록을 받는 동안 [새 상담]을 눌러도
    // 지우기 물음을 띄우지 않아요(물음 시트는 하나라, 늦게 온 목록 뒤의 미성년 물음에 한 번 톡 하면 보이지 않던 지우기 물음에도
    // '예'가 되어 손님 값이 지워졌어요). 늦게 온 목록 뒤에는 미성년 물음만 떠 있고, [그대로 접수]는 손님 값을 지우지 않아요.
    await open('home');
    await visible('inv-home');
    await page.evaluate(() => {
      window.__listsReal = window.__fake.inv_slip_lists;
      window.__fake.inv_slip_lists = () => Promise.reject({ code: 'offline', message: '서버에 닿지 않아요. 인터넷을 확인해 주세요' });
    });
    await button('상담').click();
    await visible('inv-consult');
    await slipQuote();
    await slipGo.click();
    await page.locator('#slip-cust-name').waitFor();
    await slip.locator('.slip-off').waitFor();
    // required_marks(전체 점검 2차 MFLOWAPP-4 · MSEC-5 · MSEAMAPP-4 · MDOCSB-4 · MSEAMPC-6): 꼭 채울 칸 이름 옆에 '필수'(PC와 같은
    // 규칙 F.mustFill). 구분에는 없고, 일련번호는 [일련번호는 개통실이 채워요]를 켜면 빠져요.
    const labelOf = (fid) => slip.locator(`label[for="slip-${fid}"]`).textContent();
    for (const fid of ['cust-name', 'cust-phone', 'cust-rrn', 'deal-agency', 'deal-serial']) {
      check((await labelOf(fid)).includes('필수'), `${fid} 칸 이름에 '필수'가 없어요: ${await labelOf(fid)}`);
    }
    check(!(await labelOf('cust-kind')).includes('필수') && !(await labelOf('deal-memo')).includes('필수'), '구분 · 판매 메모 칸 이름에 필수가 붙었어요');
    check((await slip.locator('.slip-req').count()) >= 5 && (await slip.locator('.slip-req').first().textContent()) === '필수', '필수 표시가 따로 된 글이 아니에요');
    await page.locator('#chg').fill('6개월 뒤 요금제0으로 변경');
    await page.locator('#slip-cust-name').fill('겹친물음손님');
    await page.locator('#slip-cust-phone').fill('010-2222-3333');
    const kidYy2 = String(((await page.evaluate(() => new Date().getFullYear())) - 10) % 100).padStart(2, '0');
    await page.locator('#slip-cust-rrn').fill(`${kidYy2}0505-3000000`);
    await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    check(!(await labelOf('deal-serial')).includes('필수'), `[일련번호는 개통실이 채워요]인데 일련번호 칸 이름에 필수가 있어요: ${await labelOf('deal-serial')}`);
    await page.evaluate(() => {
      window.__fake.inv_slip_lists = (a) => new Promise((ok) => { window.__listsGo = () => ok(window.__listsReal(a)); });
    });
    await slipGo.click();
    await slip.locator('.slip-checking').waitFor();
    await page.locator('#inv-consult').getByRole('button', { name: '새 상담', exact: true }).click();
    await page.waitForTimeout(200);
    check(await leaveSheet.isHidden(), `[접수]가 목록을 받는 동안 [새 상담]이 지우기 물음을 띄웠어요: ${await page.locator('#confirm-text').textContent()}`);
    await page.evaluate(() => {
      window.__listsGo();
      window.__fake.inv_slip_lists = window.__listsReal;
    });
    await leaveSheet.waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === '주민번호로 보면 미성년자예요. 구분을 미성년자로 바꾸고 법정대리인을 적어야 해요',
      `늦게 온 목록 뒤 물음 글: ${await page.locator('#confirm-text').textContent()}`);
    check((await sheetBtns()) === '구분 바꾸기/그대로 접수', `늦게 온 목록 뒤 물음 단추 글: ${await sheetBtns()}`);
    await leaveSheet.getByRole('button', { name: '그대로 접수', exact: true }).click();
    await slipSum.waitFor();
    check((await page.locator('#slip-cust-name').inputValue()) === '겹친물음손님' && (await page.locator('#sk').inputValue()) === 'm',
      '미성년 물음에 [그대로 접수]를 눌렀는데 손님 값 · 상담이 지워졌어요');
    check(await leaveSheet.isHidden() && (await sheetBtns()) === '확인/취소', `물음 뒤 물음 창이 남았거나 단추 글이 [확인]·[취소]가 아니에요: ${await sheetBtns()}`);
    // new_customer_keeps_consult(전체 점검 2차 MSEAMAPP-4 · MSEAMPC-6): 접수가 끝난 칸의 [새 손님 접수]는 앞 손님 값만 지우고 접수 칸을
    // 다시 펼쳐요(고객명에 초점). 상담(단말 · 요금제)은 그대로라 다음 손님 상담을 먼저 만든 판매사가 잃지 않아요(PC와 같게).
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    await slipDone.waitFor();
    const doneBtns = await slipDone.locator('button').allTextContents();
    check(doneBtns.includes('새 손님 접수') && doneBtns.includes('새 상담'), `접수가 끝난 칸의 단추: ${JSON.stringify(doneBtns)}`);
    const devNewCust = await page.locator('#devq').inputValue();
    await slipDone.getByRole('button', { name: '새 손님 접수', exact: true }).click();
    await page.locator('#slip-cust-name').waitFor();
    check((await page.locator('#slip-cust-name').inputValue()) === '' && (await page.locator('#slip-cust-rrn').inputValue()) === '', '[새 손님 접수]인데 앞 손님 값이 남았어요');
    check(await page.evaluate(() => document.activeElement && document.activeElement.id === 'slip-cust-name'), '[새 손님 접수] 뒤 고객명 칸에 초점이 없어요');
    check((await page.locator('#sk').inputValue()) === 'm' && (await page.locator('#typ').inputValue()) === 'chg' && (await page.locator('#devq').inputValue()) === devNewCust
      && (await csOpts.count()) > 0, '[새 손님 접수]가 상담을 지웠어요');
    // 앞 손님과 한 약속(접수에 보낸 변경판매 글)만 비우고 한 줄 알려요: 남겨 두면 다음 손님 장부 특이사항에 붙어요(설치 전 점검 HANDSELL-2 다시 검토).
    check((await page.locator('#chg').inputValue()) === '' && (await slip.locator('.slip-words').allTextContents()).join('|')
      === '앞 손님 때 적은 [변경판매] 글은 상담에서 지웠어요. 이 손님과도 약속했으면 다시 적어 주세요.',
      `[새 손님 접수] 뒤 앞 손님의 변경판매 글: '${await page.locator('#chg').inputValue()}' · 알림: ${(await slip.locator('.slip-words').allTextContents()).join('|') || '줄 없음'}`);
    check(await leaveSheet.isHidden(), '[새 손님 접수]가 물음을 띄웠어요');
    // logout_asks_when_typed(전체 점검 2차 MSEAMAPP-4, PC UX-12와 같게): 적던 접수가 있으면 [로그아웃]이 지우기 전에 한 번 물어요.
    // [취소]면 로그아웃하지 않고 손님 값도 그대로예요.
    await page.locator('#slip-cust-name').fill('로그아웃손님');
    await page.locator('#inv-consult .back').click();
    await visible('inv-home');
    await button('설정').click();
    await visible('inv-settings');
    const outsBefore = await count('inv_logout');
    await page.locator('#btn-logout').click();
    await leaveSheet.waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === '적던 접수가 지워져요. 로그아웃할까요?', `[로그아웃] 물음 글: ${await page.locator('#confirm-text').textContent()}`);
    check((await sheetBtns()) === '확인/취소', `[로그아웃] 물음 단추 글: ${await sheetBtns()}`);
    await leaveSheet.getByRole('button', { name: '취소', exact: true }).click();
    await leaveSheet.waitFor({ state: 'hidden' });
    check((await count('inv_logout')) === outsBefore, '[로그아웃] 물음에 [취소]인데 로그아웃을 불렀어요');
    await page.locator('#inv-settings .back').click();
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await page.locator('#slip-cust-name').waitFor();
    check((await page.locator('#slip-cust-name').inputValue()) === '로그아웃손님', '[로그아웃] 물음에 [취소]인데 손님 이름이 지워졌어요');
    await page.locator('#inv-consult .back').click();
    await visible('inv-home');
    await button('설정').click();
    await visible('inv-settings');
    await page.locator('#btn-logout').click();
    await leaveSheet.getByRole('button', { name: '확인', exact: true }).click();
    await page.waitForFunction((k) => window.__calls.filter((c) => c.name === 'inv_logout').length > k, outsBefore, { timeout: 3000 }).catch(() => {});
    check((await calls()).filter((c) => c.name === 'inv_logout').slice(-1)[0]?.args.confirms === 0, '[로그아웃] 물음에 [확인]인데 로그아웃을 부르지 않았어요');
    await clean(step);
    // no_logout_while_sending(3차 점검 A8-slip-2 · A9-seams-2 · A10-docs-3, PC MSEAMPC-1과 같게): 접수를 보내는 중에 [처음] → [설정] →
    // [로그아웃]을 누르면 묻지도 로그아웃하지도 않고 한 줄로 알려요(답을 버리면 접수했는지 모른 채 또 접수해요). 답이 오면 접수번호가 보여요.
    await open('home');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await slipQuote();
    await slipGo.click();
    await slipCust('보내는중손님');
    await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await slipGo.click();
    await page.evaluate(() => {
      window.__slipReal = window.__fake.inv_slip_post;
      window.__fake.inv_slip_post = (a) => new Promise((ok) => { window.__slipGo = () => ok(window.__slipReal(a)); });
    });
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    await slip.locator('.slip-sending').waitFor();
    await page.locator('#inv-consult .back').click();
    await visible('inv-home');
    await button('설정').click();
    await visible('inv-settings');
    const busyOuts = await count('inv_logout');
    await page.locator('#btn-logout').click();
    await page.waitForTimeout(300);
    check(await leaveSheet.isHidden(), `보내는 중인데 [로그아웃]이 물었어요: ${await page.locator('#confirm-text').textContent()}`);
    check((await count('inv_logout')) === busyOuts, '보내는 중에 [로그아웃]을 눌렀는데 로그아웃을 불렀어요');
    check((await page.locator('#logout-msg').textContent()) === '접수를 보내는 중이에요. 답을 받은 뒤 로그아웃해 주세요' && await page.locator('#logout-msg').isVisible(),
      `보내는 중 [로그아웃] 알림: ${await page.locator('#logout-msg').textContent()}`);
    await page.evaluate(() => {
      window.__slipGo();
      window.__fake.inv_slip_post = window.__slipReal;
    });
    await page.locator('#inv-settings .back').click();
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await slipDone.waitFor({ timeout: 5000 });
    check((await slipDone.textContent()).includes('접수 ') && (await count('inv_logout')) === busyOuts, '보내는 중 [로그아웃] 뒤 접수번호가 안 보이거나 로그아웃했어요');
    // logout_after_lost_answer_says_my_slips(같은 지적, PC와 같은 글): 답을 못 받은 접수가 있으면 [로그아웃]이 [내 접수]에서 먼저
    // 확인하라고 물어요. [취소]면 그대로예요.
    await slipDone.getByRole('button', { name: '새 손님 접수', exact: true }).click();
    await slipCust('끊긴답손님');
    await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await slipGo.click();
    await page.evaluate(() => {
      window.__fake.inv_slip_post = () => Promise.reject({ status: null, code: 'offline', message: '서버에 닿지 않아요. 인터넷을 확인해 주세요' });
    });
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    await retryReady();
    await page.locator('#inv-consult .back').click();
    await visible('inv-home');
    await button('설정').click();
    await visible('inv-settings');
    const lostOuts = await count('inv_logout');
    await page.locator('#btn-logout').click();
    await leaveSheet.waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === '보낸 접수가 들어갔을 수 있어요. [내 접수]에서 확인한 뒤 로그아웃할까요?',
      `답을 못 받은 뒤 [로그아웃] 물음 글: ${await page.locator('#confirm-text').textContent()}`);
    await leaveSheet.getByRole('button', { name: '취소', exact: true }).click();
    await leaveSheet.waitFor({ state: 'hidden' });
    check((await count('inv_logout')) === lostOuts, '답을 못 받은 뒤 [로그아웃] 물음에 [취소]인데 로그아웃을 불렀어요');
    await clean(step);
    // idle_after_lost_answer(전체 점검 2차 MFLOWSALE-1): 답을 못 받은 접수(들어갔을 수 있음)를 30분 지우기가 지웠으면, 다시 적으라고만
    // 하지 않고 [내 접수]에서 먼저 확인하라고 해요(유심만 · 개통실이 채워요 접수는 서버가 겹침을 못 봐서 두 번 들어가요). 다시 보내지 않아요.
    await open('home');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await slipQuote();
    await slipGo.click();
    await slipCust('잃은답손님');
    await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await slipGo.click();
    await page.evaluate(() => {
      window.__fake.inv_slip_post = () => Promise.reject({ status: null, code: 'offline', message: '서버에 닿지 않아요. 인터넷을 확인해 주세요' });
    });
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    await retryReady();
    const lostPosts = await count('inv_slip_post');
    await page.clock.setSystemTime((await page.evaluate(() => Date.now())) + 31 * 60_000);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const idleLost = slip.locator('.slip-idle');
    await idleLost.waitFor();
    check((await idleLost.textContent()) === '30분 동안 입력이 없어서 적어 둔 손님·접수 정보를 지웠어요. 보낸 접수가 들어갔을 수 있으니 다시 적기 전에 [내 접수]에서 먼저 확인해 주세요.',
      `답을 못 받은 접수를 지운 뒤 알림 줄: ${await idleLost.textContent()}`);
    check((await page.locator('#slip-cust-name').inputValue()) === '' && (await count('inv_slip_post')) === lostPosts, '30분 지우기가 손님 값을 남겼거나 다시 보냈어요');
    // logout_after_idle_lost_asks(3차 점검 A9-seams-2 다시 검토, PC와 같게): 30분 지우기가 답을 못 받은 접수를 지워 손님 칸이 빈 채여도
    // [로그아웃]은 [내 접수]에서 먼저 확인하라고 물어요(로그아웃이 그 줄까지 지우면 다시 로그인해 같은 접수를 또 보내요). [취소]면 그대로예요.
    await page.locator('#inv-consult .back').click();
    await visible('inv-home');
    await button('설정').click();
    await visible('inv-settings');
    const idleOuts = await count('inv_logout');
    await page.locator('#btn-logout').click();
    await leaveSheet.waitFor({ state: 'visible' });
    check((await page.locator('#confirm-text').textContent()) === '보낸 접수가 들어갔을 수 있어요. [내 접수]에서 확인한 뒤 로그아웃할까요?',
      `30분 지우기 뒤 [로그아웃] 물음 글: ${await page.locator('#confirm-text').textContent()}`);
    await leaveSheet.getByRole('button', { name: '취소', exact: true }).click();
    await leaveSheet.waitFor({ state: 'hidden' });
    check((await count('inv_logout')) === idleOuts, '30분 지우기 뒤 [로그아웃] 물음에 [취소]인데 로그아웃을 불렀어요');
    await page.locator('#inv-settings .back').click();
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    check((await idleLost.count()) === 1, '[로그아웃]에 [취소]하고 돌아왔는데 [내 접수] 줄이 사라졌어요');
    // leave_after_lost_answer_keeps_note(전체 점검 2차 새 눈 MFLOWSALE-1): 30분이 지나 1분 확인이 돌기 전에 [새 상담]을 눌러도, 답을 못
    // 받은 접수를 지운 자리에 머물러 '[내 접수]부터' 줄을 보여요(곧바로 칸을 비워 그 줄까지 없애지 않아요). 한 번 더 누르면 새 상담이에요.
    await page.clock.setSystemTime((await page.evaluate(() => Date.now())) + 6_000);
    await slipCust('나간답손님');
    check((await idleLost.count()) === 0, '다시 적기 시작했는데 앞 알림 줄이 남았어요');
    await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await slipGo.click();
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    await retryReady();
    const leavePosts = await count('inv_slip_post');
    const leaveDev = await page.locator('#devq').inputValue();
    const leaveNew = page.locator('#inv-consult').getByRole('button', { name: '새 상담', exact: true });
    await page.clock.setSystemTime((await page.evaluate(() => Date.now())) + 31 * 60_000);
    await leaveNew.click();
    await page.waitForTimeout(300);
    const leaveNote = (await idleLost.count()) ? await idleLost.textContent() : '';
    check(leaveNote.includes('[내 접수]') && (await page.locator('#slip-cust-name').inputValue()) === '' && (await count('inv_slip_post')) === leavePosts,
      `답을 못 받은 접수를 [새 상담]이 30분 뒤 지웠는데 [내 접수]부터 보라는 줄이 없거나 다시 보냈어요: ${leaveNote || '줄 없음'}`);
    check((await page.locator('#devq').inputValue()) === leaveDev && await leaveSheet.isHidden(), '[내 접수] 줄을 보여 주는 [새 상담]이 상담까지 비웠거나 물음을 띄웠어요');
    await leaveNew.click();
    await idleLost.waitFor({ state: 'detached', timeout: 5000 });
    check(await leaveSheet.isHidden(), '두 번째 [새 상담]이 지우기 물음을 띄웠어요');
    // press_counts_as_touch(전체 점검 2차 새 눈 MFLOWSALE-1, PC와 같게): [접수] · [접수 확정]을 누른 것도 손댄 것이라(상담 화면 전체의
    // 누름 듣기), 마지막으로 칸을 친 때부터 30분이 지나도 방금 [접수 확정]한 접수의 [다시 보내기]는 지우지 않고 같은 req로 다시 보내요.
    await slipQuote();
    await slipGo.click();
    await page.locator('#slip-cust-name').waitFor();
    await slipCust('누른손님');
    await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await page.clock.setSystemTime((await page.evaluate(() => Date.now())) + 29 * 60_000);
    await slipGo.click();
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    await retryReady();
    const pressPosts = await slipPosts();
    await page.clock.setSystemTime((await page.evaluate(() => Date.now())) + 2 * 60_000);
    await slipRetry.click();
    await page.waitForFunction((k) => window.__calls.filter((c) => c.name === 'inv_slip_post').length > k, pressPosts.length, { timeout: 3000 }).catch(() => {});
    const pressAfter = await slipPosts();
    check(pressAfter.length === pressPosts.length + 1 && pressAfter[pressAfter.length - 1].req === pressPosts[pressPosts.length - 1].req
      && (await page.locator('#slip-cust-name').inputValue()) === '누른손님' && (await idleLost.count()) === 0,
      `[접수 확정]을 누르고 2분 뒤 [다시 보내기]가 지웠거나 같은 req로 다시 보내지 않았어요(${pressAfter.length - pressPosts.length}번)`);
    await retryReady();
    await clean(step);
    // office_lock_says_why(전체 점검 2차 MDOCSB-4 · MSEAMAPP-4): 개통실은 매장 · 판매자를 고르기 전에 [접수]가 잠겨 있고, 그 까닭을
    // 단추 아래에 알려요(PC와 같은 글). 고르면 사라져요.
    await open('slip-office');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await slipQuote();
    await slipGo.click();
    await page.locator('#slip-as-place').waitFor();
    const asNeed = slip.locator('.slip-as-need');
    check(await slipGo.isDisabled() && (await asNeed.count()) === 1 && (await asNeed.textContent()) === '위에서 매장과 판매자를 먼저 골라 주세요',
      `매장 · 판매자를 고르기 전 [접수] 아래 글: ${(await asNeed.count()) ? await asNeed.textContent() : '없음'}`);
    await page.locator('#slip-as-place').selectOption({ label: '창동' });
    check((await asNeed.count()) === 1, '판매자를 고르기 전인데 까닭 줄이 사라졌어요');
    await page.locator('#slip-as-seller').selectOption('김시험');
    check(!(await slipGo.isDisabled()) && (await asNeed.count()) === 0, '매장 · 판매자를 골랐는데 [접수]가 잠겼거나 까닭 줄이 남았어요');
    await clean(step);

    step = '39c. 판매 ② 2차 점검(둘째): update_text_on_send · usim_only_no_sup_mark';
    // update_text_on_send(전체 점검 2차 MSEAMAPP-3): 목록은 받아 둔 채 낮에 서버가 이 판의 앱을 받지 않게 됐어요. [접수 확정]의
    // app_too_old에도 목록 때와 같은 긴 글(어디서 받아 지우지 말고 까는지, 첫 화면 알림과 같은 글)을 보여요.
    await open('home');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await slipQuote();
    await slipGo.click();
    await slipCust('업데이트손님');
    await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await slipGo.click();
    await slipSum.waitFor();
    await page.evaluate(() => {
      window.__fake.inv_slip_post = () => Promise.reject({ code: 'app_too_old', message: '앱을 업데이트해 주세요' });
    });
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    await slipSum.waitFor({ state: 'detached' });
    const updErr = slip.locator('.slip-err');
    await updErr.waitFor();
    const homeUpdate = await page.locator('#home-update').textContent();
    check(homeUpdate.includes('구글 드라이브') && (await updErr.textContent()) === homeUpdate,
      `[접수 확정]이 app_too_old를 받은 뒤 글: ${await updErr.textContent()}`);
    check((await slipRetry.count()) === 0, 'app_too_old인데 [다시 보내기]가 보여요');
    await clean(step);
    // usim_only_no_sup_mark(전체 점검 2차 MSEAMPC-5): 상담에서 공시지원금을 손으로 고쳤어도 유심만 접수는 그 단말 돈을 보내지 않아요.
    // 확인 한 장에 공시 고침 줄이 없고, 보낸 특이사항 앞에도 '[공시 고침 …]'이 붙지 않아요(단말을 파는 접수에는 그대로 붙어요).
    await open('home');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await slipQuote();
    await page.locator('#supX').fill('123000');
    await page.locator('#supX').press('Tab');
    await page.waitForFunction(() => document.getElementById('supX').classList.contains('ov'));
    await slipGo.click();
    await slipCust('유심만손님');
    await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await page.locator('#slip-deal-note').fill('유심만 메모');
    await slipGo.click();
    await slipSum.waitFor();
    check((await slipSum.locator('.slip-sup-warn').count()) === 1, '단말을 파는 접수인데 확인 한 장에 공시 고침 줄이 없어요');
    await page.locator('#slip-deal-usim_only').check();
    await slipSum.waitFor({ state: 'detached' });
    await slipGo.click();
    await slipSum.waitFor();
    check((await slipSum.locator('.slip-sup-warn').count()) === 0, `유심만 접수인데 확인 한 장에 공시 고침 줄: ${(await slipSum.locator('.slip-sup-warn').allTextContents()).join(' / ')}`);
    check((await slipSum.locator('tr', { hasText: '특이사항' }).locator('td').textContent()) === '유심만 메모', '유심만 접수의 특이사항에 표시가 붙었어요');
    const usimPosts = (await slipPosts()).length;
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    await slipDone.waitFor();
    const usimBody = (await slipPosts())[usimPosts];
    check(usimBody && usimBody.deal.usim_only === true && usimBody.deal.note === '유심만 메모', `유심만 접수로 보낸 특이사항: ${usimBody && usimBody.deal.note}`);
    await clean(step);

    step = '39d. 설치 전 점검(접수 칸): wired_extra_in_note · wextra_edit_closes_sum · card_amount_in_note · prepaid_and_chg_on_sum · usim_only_insurance_warns · same_carrier_move_warns · new_customer_forgets_chg · hidden_words_forgotten';
    /** 확인 한 장에서 이름이 꼭 맞는 줄의 값(줄이 없으면 null). */
    const sumCell = (name) => slipSum.locator('tr').evaluateAll((trs, k) => {
      const tr = trs.find((t) => t.children[0].textContent === k);
      return tr ? tr.children[1].textContent : null;
    }, name);
    // wired_extra_in_note(PCSLIP-2): 유선 추가판매 글은 접수 몸 · 장부에 칸이 없어요 → 특이사항 맨 앞에 붙여 보내요(PC와 같게).
    // wextra_edit_closes_sum: 확인 한 장이 떠 있을 때 그 글만 고쳐도 닫혀요(옛 글로 보내지 않게).
    await open('home');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await page.locator('#sk').selectOption('w');
    await page.locator('#wx').fill('인터넷 전화 2회선');
    for (const f of ['tv2', 'stb2']) await page.locator(`#${f}`).selectOption({ index: 1 });
    await page.locator('#onestop').check();
    await slipGo.click();
    await page.locator('#slip-cust-name').fill('유선손님');
    await page.locator('#slip-cust-phone').fill('010-2222-3333');
    await page.locator('#slip-cust-rrn').fill('900101-1000000');
    await page.locator('#slip-deal-agency').selectOption({ index: 1 });
    await slipGo.click();
    await slipSum.waitFor();
    const appStb2 = await sumCell('TV2 셋톱');
    check(!!appStb2 && (await sumCell('원스톱')) === '적용', `유선 상품이 확인 한 장에 다 보이지 않아요: ${await slipSum.textContent()}`);
    check((await sumCell('특이사항')) === `[추가판매: 인터넷 전화 2회선] [TV2 셋톱: ${appStb2}]`, `유선 접수의 특이사항: ${await sumCell('특이사항')}`);
    await page.locator('#wx').fill('인터넷 전화 3회선');
    await slipSum.waitFor({ state: 'detached', timeout: 5_000 });
    await slipGo.click();
    await slipSum.waitFor();
    const wiredPosts = (await slipPosts()).length;
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    await slipDone.waitFor();
    const wiredBody = (await slipPosts())[wiredPosts];
    check(wiredBody && wiredBody.deal.note === `[추가판매: 인터넷 전화 3회선] [TV2 셋톱: ${appStb2}]` && Object.keys(wiredBody.sale).length === 23,
      `유선 접수로 보낸 특이사항: ${wiredBody && wiredBody.deal.note}`);
    // 끝난 칸을 30분 두어 [새 손님 접수] 없이 비워져도 앞 손님 접수에 보낸 추가판매 글은 남지 않아요(그 칸에 커서가 있어도). 유선 상품은
    // 그대로예요(설치 전 점검 HANDSELL-2 다시 검토).
    const tv2Kept = await page.locator('#tv2').inputValue();
    await page.locator('#wx').focus();
    await page.clock.setSystemTime((await page.evaluate(() => Date.now())) + 31 * 60_000);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.locator('#slip-cust-name').waitFor();
    check((await page.locator('#wx').inputValue()) === '' && (await page.locator('#tv2').inputValue()) === tv2Kept && tv2Kept !== ''
      && (await slip.locator('.slip-words').allTextContents()).join('|').includes('[추가판매]'),
      `30분 지우기 뒤 앞 손님의 추가판매 글: '${await page.locator('#wx').inputValue()}' · 알림: ${(await slip.locator('.slip-words').allTextContents()).join('|') || '줄 없음'}`);
    await clean(step);
    // card_amount_in_note(PCSLIP-8): 할부 + 제휴카드(카드가 자동)면 확인 한 장에 제휴카드 줄, 보낸 특이사항 맨 앞에 카드가가 있어요.
    await open('home');
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    await slipQuote();
    await page.locator('#pay').selectOption('할부');
    await page.locator('#card').selectOption('제휴카드');
    await page.locator('#cardSel').selectOption({ index: 1 });
    // prepaid_and_chg_on_sum(설치 전 점검 MONEY-1 · HANDSELL-2): 할부 선납은 제 줄로, [변경판매]에 적은 약속은 특이사항에 붙어요(PC와 같게).
    await page.locator('#pre').fill('10000');
    await page.locator('#chg').fill('6개월 뒤\t요금제0으로 변경');
    await slipGo.click();
    await slipCust('카드손님');
    await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await slipGo.click();
    await slipSum.waitFor();
    const appCard = String(await sumCell('제휴카드')).replace('(카드사 할부)', '');
    check(/^[1-9][\d,]*원$/.test(appCard) && (await sumCell('특이사항')) === `[변경판매: 6개월 뒤 요금제0으로 변경] [제휴카드 카드가 ${appCard}]`
      && (await sumCell('선납 현금')) === '10,000원', `제휴카드 접수의 확인 한 장: ${await slipSum.textContent()}`);
    // usim_only_insurance_warns(PCSLIP-4): 저절로 고른 보험이 확인 한 장에 보이고, 유심만이면 노란 줄로도 알려요(막지 않아요).
    const appIns = await page.locator('#ins').inputValue();
    check(appIns !== '' && (await sumCell('보험')) === appIns && (await slipSum.locator('.slip-ins-warn').count()) === 0, `확인 한 장의 보험(${appIns}): ${await sumCell('보험')}`);
    await page.locator('#slip-deal-usim_only').check();
    await slipSum.waitFor({ state: 'detached' });
    await slipGo.click();
    await slipSum.waitFor();
    check((await slipSum.locator('.slip-ins-warn').allTextContents()).join('|') === `유심만 접수인데 보험(${appIns})이 들어가요. 아니면 상담에서 보험을 빼 주세요`,
      `유심만 접수의 보험 알림이 달라요: ${(await slipSum.locator('.slip-ins-warn').allTextContents()).join('|')}`);
    check((await sumCell('제휴카드')) === null && (await sumCell('선납 현금')) === null && (await sumCell('특이사항')) === '[변경판매: 6개월 뒤 요금제0으로 변경]',
      `유심만 접수인데 단말 돈이 확인 한 장에 남았어요: ${await slipSum.textContent()}`);
    // same_carrier_move_warns(설치 전 점검 HANDSELL-7): 번호이동인데 전 통신사가 새 통신사와 같으면 알리기만 하고 접수는 그대로 돼요(PC와 같게).
    await page.locator('#inv-consult .cs-f[data-f="typ"] .seg button[data-v="mnp"]').click();
    await slipSum.waitFor({ state: 'detached' });
    await page.locator('#slip-deal-prev_car').selectOption('KT');
    await slipGo.click();
    await slipSum.waitFor();
    check((await slipSum.locator('.slip-car-warn').count()) === 0, '전 통신사가 다른데 같다고 알려요');
    await page.locator('#slip-deal-prev_car').selectOption('SK');
    await slipSum.waitFor({ state: 'detached' });
    await slipGo.click();
    await slipSum.waitFor();
    check((await slipSum.locator('.slip-car-warn').allTextContents()).join('|') === '전 통신사가 새 통신사와 같아요. 기변이 아닌지 봐 주세요',
      `SK 이동인데 전 통신사 SK를 알리지 않아요: ${await slipSum.textContent()}`);
    const carPosts = (await slipPosts()).length;
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    await slipDone.waitFor();
    const carBody = (await slipPosts())[carPosts];
    check(!!carBody && carBody.sale.typ === '이동' && carBody.deal.prev_car === 'SK', `알림이 있는 접수가 들어가지 않았어요: ${carBody && carBody.deal.prev_car}`);
    // new_customer_forgets_chg(설치 전 점검 PCCONSULT-10 · HANDSELL-2 다시 검토, cmp_back_keeps_chg의 다음 손님, PC와 같게): 접수가 들어가면 그
    // 손님이 기변이었다는 기억을 버려요. 끝난 칸에서 다음 손님 상담을 먼저 만들든 [새 손님 접수]를 누르든, 앞 손님 통신사 카드는 보이는 대로
    // 이동이에요. 다음 손님 상담을 먼저 만들며 고친 변경판매 글은 그 손님 것이라 남겨요.
    const cardTyp = async (car) => {
      await page.locator(`#csResult button.cs-cmpcard[data-c="${car}"]`).click();
      await page.waitForFunction((c) => document.getElementById('car').value === c, car);
      return page.locator('#typ').inputValue();
    };
    const typChg = async () => {
      await page.locator('#inv-consult .cs-f[data-f="typ"] .seg button[data-v="chg"]').click();
      await page.waitForFunction(() => document.getElementById('typ').value === 'chg');
    };
    await slipDone.getByRole('button', { name: '새 상담', exact: true }).click();
    await slipQuote();
    await page.locator('#chg').fill('6개월 뒤 요금제0으로 변경');
    check((await cardTyp('KT')) === 'mnp', '시험 준비: SK 기변에서 KT 카드를 눌렀는데 유형이 이동이 아니에요');
    await page.locator('#plan').selectOption(await page.locator('#plan').evaluate((e) => [...e.options].map((o) => o.value).find((v) => v && v !== e.value)));
    await slipGo.click();
    await page.locator('#slip-cust-name').fill('갈아탄손님');
    await page.locator('#slip-cust-phone').fill('010-2222-3333');
    await page.locator('#slip-cust-rrn').fill('900101-1000000');
    await page.locator('#slip-deal-agency').selectOption({ index: 1 });
    await page.locator('#slip-deal-prev_car').selectOption('SK');
    await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await slipGo.click();
    await slipSum.waitFor();
    check(String(await sumCell('상품')).startsWith('KT 이동') && (await sumCell('특이사항')) === '[변경판매: 6개월 뒤 요금제0으로 변경]', `시험 준비: ${await slipSum.textContent()}`);
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    await slipDone.waitFor();
    const typDone = await cardTyp('SKT');
    check(typDone === 'mnp', `접수가 끝난 뒤 앞 손님 통신사(SK) 카드를 눌렀더니 유형이 말없이 '${typDone}'가 됐어요`);
    await typChg();
    await cardTyp('KT');
    await page.locator('#chg').fill('3개월 뒤 요금제1로 변경');
    await slipDone.getByRole('button', { name: '새 손님 접수', exact: true }).click();
    await page.locator('#slip-cust-name').waitFor();
    check((await page.locator('#chg').inputValue()) === '3개월 뒤 요금제1로 변경' && (await slip.locator('.slip-words').count()) === 0,
      `다음 손님 글로 고친 변경판매를 [새 손님 접수]가 지웠어요: '${await page.locator('#chg').inputValue()}'`);
    const typNext = await cardTyp('SKT');
    check(typNext === 'mnp', `[새 손님 접수] 뒤 앞 손님 통신사(SK) 카드를 눌렀더니 유형이 말없이 '${typNext}'가 됐어요`);
    // 로그아웃하면 상담도 처음 상태예요(LEFT-10, PC와 같게): 접수가 끝난 채 로그아웃하고 다음 사람이 로그인하면 앞 손님의 단말 · 약속 글 · 기변
    // 기억이 없고, 지웠다는 줄도 없어요(다음 사람은 모르는 손님이에요).
    await slipCust('남긴손님');
    await page.locator('#slip-deal-prev_car').selectOption('KT');
    await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await slipGo.click();
    await slipSum.waitFor();
    check((await sumCell('특이사항')) === '[변경판매: 3개월 뒤 요금제1로 변경]', `시험 준비: ${await slipSum.textContent()}`);
    await slipSum.getByRole('button', { name: '접수 확정' }).click();
    await slipDone.waitFor();
    await typChg();
    await cardTyp('KT');
    await page.evaluate(() => { window.__fake.inv_logout = () => null; });
    await page.locator('#inv-consult .back').click();
    await visible('inv-home');
    await button('설정').click();
    await visible('inv-settings');
    await page.locator('#btn-logout').click();
    await visible('inv-login');
    await page.locator('#inv-login').getByLabel('이름', { exact: true }).fill('이시험');
    await page.locator('#login-pin').fill('0420');
    await button('로그인').click();
    await visible('inv-home');
    await button('상담').click();
    await visible('inv-consult');
    check((await page.locator('#chg').inputValue()) === '' && (await devq.inputValue()) === '' && (await slip.locator('.slip-words').count()) === 0,
      `로그아웃 뒤 다시 로그인했는데 앞 손님의 변경판매 글이나 단말이 남았어요: '${await page.locator('#chg').inputValue()}' · '${await devq.inputValue()}'`);
    await devq.click();
    await devq.pressSequentially('S25');
    await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 S25 256G' }).first().click();
    await csOpts.first().waitFor();
    await cardTyp('KT');
    const typLogin = await cardTyp('SKT');
    check(typLogin === 'mnp', `로그아웃 뒤 다시 로그인하고 앞 손님 통신사(SK) 카드를 눌렀더니 유형이 말없이 '${typLogin}'가 됐어요`);
    // hidden_words_forgotten(설치 전 점검 HANDSELL-2 다시 검토, PC와 같게): 판매구분을 바꿔 접수하면 안 보이게 된 칸의 약속 글은 특이사항에 가지 않은
    // 채 상담에 남아요. [새 손님 접수]가 그 칸도 비우고 알려요: 그대로 두면 다음 손님이 그 판매구분일 때 앞 손님의 약속이 붙어요. 양쪽 다 봐요.
    const sendNext = async () => {
      await slipGo.click();
      await slipSum.waitFor();
      const before = (await slipPosts()).length;
      await slipSum.getByRole('button', { name: '접수 확정' }).click();
      await slipDone.waitFor();
      const sent = (await slipPosts())[before];
      await slipDone.getByRole('button', { name: '새 손님 접수', exact: true }).click();
      await page.locator('#slip-cust-name').waitFor();
      return { note: sent && sent.deal.note, words: (await slip.locator('.slip-words').allTextContents()).join('|') || '줄 없음' };
    };
    await page.locator('#chg').fill('6개월 뒤 요금제0으로 변경');
    await page.locator('#sk').selectOption('w');
    await page.locator('#inet').selectOption({ index: 1 });
    await slipGo.click();
    await page.locator('#slip-cust-name').fill('유선만손님');
    await page.locator('#slip-cust-phone').fill('010-2222-3333');
    await page.locator('#slip-cust-rrn').fill('900101-1000000');
    await page.locator('#slip-deal-agency').selectOption({ index: 1 });
    const wiredOnly = await sendNext();
    await page.locator('#sk').selectOption('m');
    check(wiredOnly.note === '' && (await page.locator('#chg').inputValue()) === '' && wiredOnly.words.includes('[변경판매]'),
      `유선으로 바꿔 접수한 앞 손님의 변경판매 글이 [새 손님 접수] 뒤에 남았어요: '${await page.locator('#chg').inputValue()}' · 알림: ${wiredOnly.words} · 보낸 특이사항: ${wiredOnly.note}`);
    await page.locator('#sk').selectOption('w');
    await page.locator('#wx').fill('인터넷 전화 2회선');
    await page.locator('#sk').selectOption('m');
    await slipCust('모바일만손님');
    await page.locator('#slip-deal-prev_car').selectOption('KT');
    await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    const mobileOnly = await sendNext();
    await page.locator('#sk').selectOption('w');
    check(mobileOnly.note === '' && (await page.locator('#wx').inputValue()) === '' && mobileOnly.words.includes('[추가판매]'),
      `모바일로 바꿔 접수한 앞 손님의 추가판매 글이 [새 손님 접수] 뒤에 남았어요: '${await page.locator('#wx').inputValue()}' · 알림: ${mobileOnly.words} · 보낸 특이사항: ${mobileOnly.note}`);
    await clean(step);

    step = '39e. 로그아웃하면 상담도 처음 상태예요(손으로 · 저절로 · 같은 사람도). 망이 끊긴 것은 로그아웃이 아니에요(LEFT-10)';
    {
      /** 상담 화면에 보이는 것: 칸 값 · 누른 단추 · 결과 · 담은 견적 · 접수 칸 · 아래 띠(최근 견적은 이 폰에 남겨요, PC와 같아요). */
      const consultNow = () => page.evaluate(() => {
        const all = (q) => [...document.querySelectorAll(`#consult-root ${q}`)];
        return JSON.stringify({
          fields: all('.cs-form input, .cs-form select, .cs-form textarea').map((e) => `${e.id}=${e.type === 'checkbox' ? e.checked : e.value}`),
          pressed: all('.cs-form [aria-pressed="true"], .cs-form button.on').map((e) => e.textContent),
          result: all('#csResult').map((e) => e.textContent),
          cart: all('.cs-cart').map((e) => e.hidden),
          slip: all('section.slip').map((e) => e.textContent),
          band: document.getElementById('consult-band').hidden,
        });
      });
      const toConsult = async () => {
        await button('상담').click();
        await visible('inv-consult');
        await devq.waitFor();
      };
      const goHome = async () => {
        await page.locator('#inv-consult .back').click();
        await visible('inv-home');
      };
      const login = async (name) => {
        await visible('inv-login');
        await page.locator('#login-name').fill(name);
        await page.locator('#login-pin').fill('0420');
        await button('로그인').click();
        await visible('inv-home');
      };
      await open('home');
      await visible('inv-home');
      await page.evaluate(() => { window.__fake.inv_logout = () => null; });
      await toConsult();
      const first = await consultNow();
      check(first.includes('devq=') && first.includes('chg='), `시험 준비: 상담 칸을 못 읽었어요: ${first}`);
      const promise = '6개월 뒤 요금제0으로 변경';
      const fillUp = async () => {
        await slipQuote();
        await page.locator('#chg').fill(promise);
        await page.locator('#inv-consult').getByRole('button', { name: '담기', exact: true }).click();
        check((await consultNow()).includes(promise) && await page.locator('#inv-consult .cs-cart').isVisible(), '시험 준비: 상담이 채워지지 않았어요');
      };
      const isFirst = async (why) => {
        const now = await consultNow();
        check(now === first, `${why} [상담]이 처음 상태가 아니에요: ${now} · 처음: ${first}`);
      };
      // 손으로 [로그아웃]: 다음 사람이든 같은 사람이든 처음부터예요.
      for (const name of ['이시험', '김시험']) {
        await fillUp();
        await goHome();
        await button('설정').click();
        await visible('inv-settings');
        await page.locator('#btn-logout').click();
        await login(name);
        await toConsult();
        await isFirst(`[로그아웃]하고 ${name}이(가) 로그인한 뒤`);
      }
      await clean(step);
      // 망이 끊긴 것은 로그아웃이 아니에요: 적던 상담이 그대로예요.
      await fillUp();
      const kept = await consultNow();
      await page.evaluate(() => {
        window.__syncReal = window.__fake.inv_sales_sync;
        window.__fake.inv_sales_sync = () => Promise.reject({ code: 'offline', message: '서버에 닿지 않아요', retry_after_s: null });
        window.__emit('inv://changed', window.__fakeStatus({ incoming: null }));
      });
      await goHome();
      await toConsult();
      check((await consultNow()) === kept, `망이 끊겼는데 상담이 바뀌었어요: ${await consultNow()} · 전: ${kept}`);
      await page.evaluate(() => { window.__fake.inv_sales_sync = window.__syncReal; });
      // 로그인이 저절로 끝나도(세션 끝남 · 이 폰 해제) 같아요. 로그인 화면 뒤에도 앞 상담을 남기지 않아요.
      await page.evaluate(() => {
        window.__statusReal = window.__fake.inv_status;
        window.__fake.inv_status = () => window.__fakeStatus({ signed_in: false });
        window.__emit('inv://changed', window.__fakeStatus({ signed_in: false }));
      });
      await visible('inv-login');
      const behind = await page.evaluate(() => document.getElementById('consult-root').textContent + sessionStorage.getItem('gp_sales_cart'));
      check(!behind.includes('갤럭시') && !behind.includes(promise), `로그인 화면 뒤에 앞 상담이 남았어요: ${behind}`);
      await page.evaluate(() => { window.__fake.inv_status = window.__statusReal; });
      await login('김시험');
      // 공용 폰의 열쇠가 없어지면 보던 화면은 그대로 두니(약속), 다시 로그인할 때 비워요.
      await toConsult();
      await fillUp();
      await page.evaluate(() => {
        const gone = { signed_in: false, me: { device: { shared: true }, person: null } };
        window.__fake.inv_status = () => window.__fakeStatus(gone);
        window.__emit('inv://changed', window.__fakeStatus(gone));
      });
      await page.locator('#inv-consult .back').click();
      await visible('inv-login');
      await page.evaluate(() => { window.__fake.inv_status = window.__statusReal; });
      await login('김시험');
      // 다시 연 [상담]은 자료 확인(느리면 10~30초)을 기다리지 않고 바로 그려요.
      await page.evaluate(() => {
        const real = Date.now;
        Date.now = () => real() + 61_000;
        window.__fake.inv_sales_sync = () => new Promise((ok) => { window.__letSync = () => ok(window.__syncReal({})); });
      });
      await toConsult();
      check(await page.evaluate(() => typeof window.__letSync === 'function'), '시험 준비: 자료를 확인하지 않았어요');
      await isFirst('로그인이 저절로 끝났다 다시 로그인한 뒤');
      await page.evaluate(() => window.__letSync());
      await page.waitForTimeout(200);
      await isFirst('자료 확인이 끝난 뒤');
      await clean(step);
    }

    // 판매 ④ 단가표 칸(계획 C Task 4): PC와 같은 바이트의 칸이 앱 [상담] 견적 바로 아래에 보여요.
    const pbText = (q) => page.evaluate((s) => {
      const e = document.querySelector(`#csPrice ${s}`);
      return e ? e.textContent : null;
    }, q);
    const waitPb = async (q, want) => {
      const ok = await page.waitForFunction(([s, w]) => {
        const e = document.querySelector(`#csPrice ${s}`);
        return !!e && e.textContent === w;
      }, [q, want], { timeout: 5000 }).then(() => true, () => false);
      check(ok, `단가표 칸 ${q}가 '${want}'가 아니에요(${await pbText(q)})`);
    };
    const pbCheck = (name) => page.locator('#csPrice .pb-check', { hasText: name }).locator('input');
    /** 단가표 판(price, 없으면 PRICE)을 넣고(fake 상태 s) [상담]을 열어 SK 기변 갤럭시 S25 256G 견적까지. */
    const pbOpen = async (s, adds, price) => {
      await open('home');
      await visible('inv-home');
      await page.evaluate(([p, st, a]) => {
        window.__gp_price = p;
        Object.assign(window.__fakeState, st);
        if (a) window.__gp_sales.admin.adds = [...(window.__gp_sales.admin.adds || []), ...a];
      }, [price || PRICE, s || {}, adds || null]);
      await button('상담').click();
      await visible('inv-consult');
      await slipQuote();
    };

    step = '40. 판매 ④ 단가표 칸: price_box_shows · addon_init_and_check · row_change · region_change · keeps_seen_table · new_consult_region · hidden_for_second';
    // 관리 값 부가1에 '가상부가1'(자동 선택)을 넣어 상담 부가 → 칸 부가 체크 처음 값을 봐요(앱 h의 checked 속성).
    await pbOpen({}, [['SK', '부가1', '가상부가1', 5000, true, true]]);
    await page.locator('#csPrice').waitFor({ state: 'visible' });
    check(await page.evaluate(() => {
      const r = document.getElementById('csResult');
      return !!r && !!r.nextElementSibling && r.nextElementSibling.id === 'csPrice';
    }), '단가표 칸이 견적 바로 아래가 아니에요');
    await waitPb('.pb-base .pb-v', '3만');
    check((await pbText('.pb-what')) === 'SK 기기변경 · 가상폰 A', `칸 머리 글이 달라요(${await pbText('.pb-what')})`);
    // table_old(점검 CONSULT-13): 지어낸 판은 오늘 올린 판이 아니라서 금액 위에 한 줄이 보여요(경고만).
    check((await pbText('.pb-old')) === '오늘 올린 단가표가 아니에요 · 1월 1일 저장', `오늘 판이 아니라는 알림 줄이 달라요(${await pbText('.pb-old')})`);
    check(/^\d+월 \d+일 저장$/.test(await pbText('.pb-head .sub')), '칸 머리에 판 저장 날이 없어요');
    check((await page.locator('#pb-region').inputValue()) === '서울', `처음 지역이 서울이 아니에요(${await page.locator('#pb-region').inputValue()})`);
    check(JSON.stringify(await page.locator('#pb-region option').allTextContents()) === '["서울","충청"]', '지역 고르기 목록이 달라요');
    check((await page.locator('#pb-row option').count()) === 2, '조건 고르기가 두 줄이 아니에요');
    check((await page.locator('#pb-row').inputValue()) === '6', `처음 고른 조건 줄이 맨 위 블록이 아니에요(${await page.locator('#pb-row').inputValue()})`);
    check(await pbCheck('가상부가1').isChecked(), '상담 부가1(가상부가1)인데 칸 체크가 꺼져 있어요');
    check(!(await pbCheck('가상부가2').isChecked()) && !(await pbCheck('가상부가3').isChecked()), '상담에 없는 부가가 체크돼 있어요');
    await waitPb('.pb-unjoined .pb-v', '+2만 · 추가금 문의 1개');
    await waitPb('.pb-total .pb-v', '5만');
    // 폰 폭(390)에서도 칸이 옆으로 넘치지 않아요(사장님 기본 검사: 반응형).
    const vpPb = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 800 });
    await page.locator('#csPrice').scrollIntoViewIfNeeded();
    check((await overflow()).side <= 0, `폰 폭에서 단가표 칸이 옆으로 ${(await overflow()).side}px 넘쳐요`);
    await shot('price-box');
    await page.setViewportSize(vpPb);
    // 판매사가 칸에서 바꾸면 다시 그려도 체크가 그대로예요.
    await pbCheck('가상부가1').uncheck();
    await waitPb('.pb-total .pb-v', '10만');
    check(!(await pbCheck('가상부가1').isChecked()), '끈 체크가 다시 그린 뒤 켜졌어요');
    await pbCheck('가상부가2').check();
    await waitPb('.pb-unjoined .pb-v', '+5만 · 추가금 문의 1개');
    await waitPb('.pb-total .pb-v', '8만');
    check(await pbCheck('가상부가2').isChecked(), '켠 체크가 다시 그린 뒤 꺼졌어요');
    // box_notes(점검 CONSULT-11): 상담에 없는 부가를 가입으로 체크하면 칸에 알림 줄이 보여요(막지 않아요).
    await page.locator('#csPrice .pb-note', { hasText: '상담에 없는 부가를 가입으로 체크했어요: 가상부가2' }).waitFor({ timeout: 5000 });
    // row_change: 조건 줄을 바꾸면 그 줄의 단가(아래 블록은 2만 싸게 지어냄)이고, 체크를 바꿔 다시 그려도 고른 줄이 그대로예요.
    const pbRows = await page.locator('#pb-row option').evaluateAll((os) => os.map((o) => o.value));
    await page.locator('#pb-row').selectOption(pbRows[1]);
    await waitPb('.pb-base .pb-v', '1만');
    await waitPb('.pb-total .pb-v', '6만');
    await pbCheck('가상부가2').uncheck();
    await waitPb('.pb-unjoined .pb-v', '+7만 · 추가금 문의 1개');
    await waitPb('.pb-total .pb-v', '8만');
    check((await page.locator('#pb-row').inputValue()) === pbRows[1], '체크를 바꿨더니 고른 조건 줄이 처음 줄로 돌아갔어요');
    await pbCheck('가상부가2').check();
    await page.locator('#pb-row').selectOption(pbRows[0]);
    await waitPb('.pb-base .pb-v', '3만');
    await waitPb('.pb-total .pb-v', '8만');
    // 지역을 바꾸면 단가가 바뀌고 부가 체크는 상담 값으로 처음부터.
    await page.locator('#pb-region').selectOption('충청');
    await waitPb('.pb-base .pb-v', '4만');
    await waitPb('.pb-total .pb-v', '6만');
    check(await pbCheck('가상부가1').isChecked(), '지역을 바꿨는데 부가 체크가 상담 값으로 돌아오지 않았어요');
    // keeps_seen_table: 앱이 다시 앞으로 와 새 판(2)을 알아도 본 판(1)을 지키고 알림 줄만, [새로 보기]로 바꿔요.
    await page.evaluate(() => {
      window.__fakeState.priceTable = 2;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.locator('#csPrice .pb-new', { hasText: '새 단가표가 있어요' }).waitFor({ timeout: 5000 });
    check((await page.locator('#csPrice').getAttribute('data-table')) === '1', '새 판을 알자마자 칸 판이 바뀌었어요');
    check((await pbText('.pb-base .pb-v')) === '4만' && (await page.locator('#pb-region').inputValue()) === '충청', '새 판 알림 뒤 고른 것이 바뀌었어요');
    await page.locator('#csPrice').getByRole('button', { name: '새로 보기', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('csPrice').dataset.table === '2');
    check((await page.locator('#csPrice .pb-new').count()) === 0, '[새로 보기] 뒤에도 새 판 알림이 남았어요');
    // new_consult_region: 손으로 고른 지역(충청)은 새 상담에서 버리고 매장 지역(서울)부터.
    await page.locator('#pb-region').selectOption('충청');
    await waitPb('.pb-base .pb-v', '4만');
    await button('새 상담').click();
    await page.locator('#csResult .cs-empty').waitFor();
    check(await page.locator('#csPrice').isHidden(), '단말이 없는데 단가표 칸이 보여요');
    await slipQuote();
    await waitPb('.pb-base .pb-v', '3만');
    check((await page.locator('#pb-region').inputValue()) === '서울', '새 상담인데 앞 손님이 고른 지역이 남았어요');
    // load_starts_clean(설치 전 점검 PCCONSULT-1): 즐겨찾기 · 최근 견적 [불러오기]도 다음 손님이에요. 앞 손님의 공통 조건 · 부가 체크 · 손으로 고른
    // 조건 줄 · 지역이 칸에 남지 않아요(칸 값은 접수에도 붙어요).
    {
      const cleanTotal = await pbText('.pb-total .pb-v');
      const cleanRow = await page.locator('#pb-row').inputValue();
      await page.locator('#favName').fill('칸 시험');
      await button('즐겨찾기 저장').click();
      await page.locator('#favMsg', { hasText: '즐겨찾기 저장 · 칸 시험' }).waitFor();
      await page.locator('#btn-band-copy').click();
      await page.locator('#csCopied', { hasText: '복사했어요' }).waitFor();
      /** 앞 손님: 지역을 바꾸고, 공통 조건 · 부가를 하나씩 체크하고, 조건 줄을 손으로 골라요. */
      const lastBuyer = async () => {
        await page.locator('#pb-region').selectOption('충청');
        await pbCheck('가상 할부 개통').check();
        await pbCheck('가상부가2').check();
        await page.locator('#pb-row').selectOption(pbRows[1]);
        await page.waitForFunction(([t, r]) => document.getElementById('pb-row').value === r
          && document.querySelector('#csPrice .pb-total .pb-v').textContent !== t, [cleanTotal, pbRows[1]]);
      };
      const isClean = async (how) => {
        const on = await page.locator('#csPrice .pb-checks[aria-label="단가표 공통 조건"] input:checked').count();
        const got = [await page.locator('#pb-region').inputValue(), await page.locator('#pb-row').inputValue(), await pbCheck('가상부가2').isChecked(), on, await pbText('.pb-total .pb-v')];
        check(JSON.stringify(got) === JSON.stringify(['서울', cleanRow, false, 0, cleanTotal]), `${how} 뒤 단가표 칸에 앞 손님 값이 남았어요(지역 · 조건 줄 · 부가2 · 공통 조건 · 받을 금액 ${JSON.stringify(got)})`);
      };
      await lastBuyer();
      await page.locator('#inv-consult .cs-favs li', { hasText: '칸 시험' }).getByRole('button', { name: '불러오기', exact: true }).click();
      await page.locator('#favMsg', { hasText: '즐겨찾기 불러옴 · 칸 시험' }).waitFor();
      await isClean('즐겨찾기 [불러오기]');
      await lastBuyer();
      await page.locator('details.cs-recentbox > summary').click();
      await page.locator('details.cs-recentbox').getByRole('button', { name: '불러오기', exact: true }).first().click();
      await page.locator('#recentMsg', { hasText: '불러왔어요' }).waitFor();
      await isClean('최근 견적 [불러오기]');
      // 한 상담 안에서 요금제만 바꾸면 전처럼 손으로 고른 것이 그대로예요.
      await pbCheck('가상 할부 개통').check();
      const planOther = await page.locator('#plan').evaluate((e) => [...e.options].map((o) => o.value).find((v) => v && v !== e.value));
      await page.locator('#plan').selectOption(planOther);
      check(await pbCheck('가상 할부 개통').isChecked(), '요금제만 바꿨는데 체크한 공통 조건이 풀렸어요');
      // 앞 손님이 기변이었다는 기억(cmp_back_keeps_chg)도 불러오면 버려요: 이동으로 불러온 견적에서 SK 카드를 눌러도 기변이 되지 않아요.
      const card = async (car) => {
        await page.locator(`#csResult button.cs-cmpcard[data-c="${car}"]`).click();
        await page.waitForFunction((c) => document.getElementById('car').value === c, car);
      };
      for (const how of ['즐겨찾기', '최근 견적']) {
        await slipQuote();
        await card('KT');
        if (how === '즐겨찾기') {
          await page.locator('#favName').fill('KT 이동');
          await button('즐겨찾기 저장').click();
          await page.locator('#favMsg', { hasText: '즐겨찾기 저장 · KT 이동' }).waitFor();
          await page.locator('#inv-consult .cs-favs li', { hasText: 'KT 이동' }).getByRole('button', { name: '불러오기', exact: true }).click();
          await page.locator('#favMsg', { hasText: '즐겨찾기 불러옴 · KT 이동' }).waitFor();
        } else {
          await page.locator('#btn-band-copy').click();
          await page.waitForFunction(() => document.querySelector('.cs-recent li .t') && document.querySelector('.cs-recent li').textContent.includes('KT'));
          await page.locator('details.cs-recentbox').getByRole('button', { name: '불러오기', exact: true }).first().click();
        }
        await card('SKT');
        check((await page.locator('#typ').inputValue()) === 'mnp', `${how}을(를) 이동으로 불러왔는데 앞 손님의 기변이 되살아났어요`);
      }
      // logout_starts_clean(LEFT-10): 로그아웃도 다음 손님이에요. 폰을 넘겨받은 사람이 같은 단말을 골라도 앞 손님에게 고른 것이 칸에 남지 않아요
      // (남으면 받을 금액이 틀려요). 39e는 이 칸을 보지 않아서 여기서 봐요.
      await slipQuote();
      await lastBuyer();
      await page.evaluate(() => { window.__fake.inv_logout = () => null; });
      await page.locator('#inv-consult .back').click();
      await visible('inv-home');
      await button('설정').click();
      await visible('inv-settings');
      await page.locator('#btn-logout').click();
      await visible('inv-login');
      await page.locator('#login-name').fill('이시험');
      await page.locator('#login-pin').fill('0420');
      await button('로그인').click();
      await visible('inv-home');
      await button('상담').click();
      await visible('inv-consult');
      await slipQuote();
      await isClean('[로그아웃]');
    }
    // hidden_for_second: 세컨 상담이면 칸이 숨어요.
    await page.locator('#sk').selectOption('s');
    await page.waitForFunction(() => document.getElementById('csPrice').hidden);
    await clean(step);

    step = '40b. 판매 ④ 단가표 칸: offline_and_none · quiet_retry_when_down · office_null_region · store_off';
    await pbOpen({ price: 'none' });
    await page.locator('#csPrice .pb-why', { hasText: '단가표가 아직 없어요' }).waitFor({ timeout: 5000 });
    await pbOpen({ price: 'offline' });
    await page.locator('#csPrice .pb-why', { hasText: '단가표를 받지 못했어요' }).waitFor({ timeout: 5000 });
    // quiet_retry_when_down: 못 받은 채 켜 두면 30초 확인이 조용히 다시 받아요('받는 중이에요…'로 깜빡이지 않고, 닿으면 값).
    await page.evaluate(() => {
      window.__pbFlash = 0;
      window.__pbObs = new MutationObserver((ms) => {
        for (const m of ms) {
          for (const n of m.addedNodes) if ((n.textContent || '').includes('단가표를 받는 중이에요')) window.__pbFlash++;
        }
      });
      window.__pbObs.observe(document.getElementById('csPrice'), { childList: true, subtree: true });
    });
    await page.clock.runFor(31_000);
    await page.locator('#csPrice .pb-why', { hasText: '단가표를 받지 못했어요' }).waitFor({ timeout: 5000 });
    check((await page.evaluate(() => window.__pbFlash)) === 0, '못 받은 채 켜 둔 단가표 칸이 30초 확인마다 받는 중이에요로 깜빡여요');
    await page.evaluate(() => { window.__fakeState.price = 'ok'; });
    await page.clock.runFor(31_000);
    await waitPb('.pb-base .pb-v', '3만');
    check((await page.evaluate(() => window.__pbFlash)) === 0, '조용히 다시 받는데 받는 중이에요가 보였어요');
    await page.evaluate(() => window.__pbObs.disconnect());
    // [다시 보기]를 누르면 바로 다시 받아요.
    await pbOpen({ price: 'offline' });
    await page.locator('#csPrice .pb-why', { hasText: '단가표를 받지 못했어요' }).waitFor({ timeout: 5000 });
    await page.evaluate(() => { window.__fakeState.price = 'ok'; });
    await page.locator('#csPrice').getByRole('button', { name: '다시 보기', exact: true }).click();
    await waitPb('.pb-base .pb-v', '3만');
    // table_old(점검 CONSULT-13): 오늘 올린 판이면 '오늘 올린 단가표가 아니에요' 줄이 없어요.
    await pbOpen({}, null, { ...PRICE, at: await page.evaluate(() => Date.now()) });
    await waitPb('.pb-base .pb-v', '3만');
    check((await page.locator('#csPrice .pb-old').count()) === 0, `오늘 올린 판인데 오늘 판이 아니라는 줄이 보여요(${await pbText('.pb-old')})`);
    // 개통실(오늘 매장이 없어 my_region null): 마지막에 고른 지역이 없으면 서울.
    await pbOpen({ priceRegion: null });
    await waitPb('.pb-base .pb-v', '3만');
    check((await page.locator('#pb-region').inputValue()) === '서울', '매장 지역이 없는데 서울이 아니에요');
    // 매장 지역이 off면 까닭만, 지역 고르기 없음.
    await pbOpen({ priceRegion: 'off' });
    await page.locator('#csPrice .pb-why', { hasText: '이 매장은 단가표를 쓰지 않아요' }).waitFor({ timeout: 5000 });
    check((await page.locator('#pb-region').count()) === 0, '단가표를 쓰지 않는 매장인데 지역 고르기가 있어요');
    // region_missing(점검 ADMIN-1): 매장 지역(세종)의 시세표가 이 판에 없으면 다른 지역 값으로 넘어가지 않고 까닭만, 지역 고르기 · 금액 없음.
    await pbOpen({ priceRegion: '세종' });
    await page.locator('#csPrice .pb-why', { hasText: '이 단가표에 세종 시세표가 없어요. 관리자에게 알려 주세요' }).waitFor({ timeout: 5000 });
    check((await page.locator('#pb-region').count()) === 0 && (await page.locator('#csPrice .pb-base, #csPrice .pb-total').count()) === 0,
      '매장 지역 시세표가 없는 판인데 다른 지역 단가가 보여요');
    await clean(step);

    // 판매 ④ 접수에 단가표(계획 C Task 5): PC view-slip.js와 같은 흐름 — 모바일 견적만 몸에 price, 확인 한 장에 줄 · 경고(막지 않음).
    const sumPriceRow = () => slipSum.locator('tr', { hasText: '단가표 기준 받을 금액' }).locator('td').textContent();
    const laterOn = () => slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    // 점검 CONSULT-11: 지어낸 판의 조건 월정액(77,000 · 99,990)은 상담 요금제와 같은 것이 없어서 칸이 맨 위 줄을 저절로 골라요.
    // 그래서 칸의 알림 줄(맨 위 조건을 보여요 · 상담 요금제가 더 낮으면 한 줄 더)이 확인 한 장의 경고 끝에도 붙어요(막지 않아요).
    const PB_FALLBACK = '요금제에 맞는 조건이 없어 맨 위 조건을 보여요. 조건을 확인해 주세요';
    const pbNotes = async () => {
      const notes = await page.locator('#csPrice .pb-note').allTextContents();
      check(notes[0] === PB_FALLBACK && notes.length <= 2
        && notes.slice(1).every((n) => /^상담 요금제\(월 [\d,]+원\)가 조건 요금제\(월 77,000원\)보다 낮아요$/.test(n)),
      `단가표 칸의 알림 줄이 달라요(${notes.join(' / ')})`);
      return notes;
    };
    step = '41. 판매 ④ 접수에 단가표: agency_redraws_box · sum_has_price_line · price_change_reopens_edit · price_in_body · detail_price_facts';
    {
      // 지어낸 대리점 공통 조건(가상대리점을 고를 때만 보여요) · 서버가 다시 계산해 남길 지어낸 값.
      const priceAg = { ...PRICE, conf: { ...PRICE.conf, conds: [...PRICE.conf.conds,
        { name: '가상 대리점 조건', car: '', agency: '가상대리점', typ: 'all', add: 10000, memo: '' },
        { name: '가상 CD 조건', car: '', agency: 'CD', typ: 'all', add: 20000, memo: '' }] } };
      const kept = {
        table_id: 1, table_at: PRICE.at + 1, region: '충청', car: 'SK', typ: 'chg', row: 6, name: '가상폰 A', cond: '가상요금제 (77,000)',
        base: 40000, why: null, unjoined: [{ name: '가상부가1', add: 50000 }, { name: '가상부가2', add: 20000 }, { name: '가상부가3', add: null }],
        extra: [], conds: [], plan_fee: 77000, total: 110000,
      };
      await pbOpen({ slipPrice: kept }, null, priceAg);
      await page.evaluate(() => {
        window.__fake.inv_slip_lists = () => ({ agencies: { SK: ['AB', '가상대리점'], KT: ['CD'], LG: ['EF'] }, routes: ['기존고객', '지인소개'], as: null });
      });
      // 서울 3만 + 안 든 부가(가상부가1 5만 · 가상부가2 2만 · 가상부가3 문의) = 10만.
      await waitPb('.pb-total .pb-v', '10만');
      const agCond = page.locator('#csPrice .pb-check', { hasText: '가상 대리점 조건' });
      check((await agCond.count()) === 0, '대리점을 고르기 전인데 대리점 조건이 보여요');
      await slipGo.click();
      await page.locator('#slip-cust-name').waitFor();
      await slipCust('단가손님');
      // agency_redraws_box: 접수 칸에서 대리점을 바꾸면 단가표 칸이 그 대리점의 조건으로 다시 그려요(PC Review Focus 4와 같게).
      await page.locator('#slip-deal-agency').selectOption('가상대리점');
      await agCond.waitFor({ timeout: 5000 });
      check((await agCond.textContent()) === '가상 대리점 조건 (+1만)', `대리점 조건 글이 달라요(${await agCond.textContent()})`);
      await page.locator('#slip-deal-agency').selectOption('AB');
      await agCond.waitFor({ state: 'detached', timeout: 5000 });
      // sole_agency_follows_carrier(전체 점검 UX-8): 통신사를 KT로 바꾸면 하나뿐인 대리점 CD가 저절로 골라지고(앞 통신사의 AB가
      // 남지 않아요), 사람이 고르지 않아도 단가표 칸이 CD의 조건으로 다시 그려요. SK로 돌아오면 대리점이 둘이라 비워 두고 사람이 골라요.
      const cdCond = page.locator('#csPrice .pb-check', { hasText: '가상 CD 조건' });
      check((await cdCond.count()) === 0, 'SK 대리점 AB를 골랐는데 CD의 조건이 보여요');
      await page.locator('#inv-consult .cs-f[data-f="car"] .seg button[data-v="KT"]').click();
      await page.locator('#inv-consult .cs-f[data-f="typ"] .seg button', { hasText: '이동' }).click();
      await page.waitForFunction(() => document.getElementById('typ').value === 'mnp');
      await devq.click();
      await devq.fill('');
      await devq.pressSequentially('S25');
      await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '갤럭시 S25 256G' }).first().click();
      await csOpts.first().waitFor();
      await page.waitForFunction(() => document.getElementById('slip-deal-agency').value === 'CD');
      await cdCond.waitFor({ timeout: 5000 });
      check((await cdCond.textContent()) === '가상 CD 조건 (+2만)', `CD 조건 글이 달라요(${await cdCond.textContent()})`);
      await slipQuote();
      await page.waitForFunction(() => document.getElementById('slip-deal-agency').value === '');
      await cdCond.waitFor({ state: 'detached', timeout: 5000 });
      await page.locator('#slip-deal-agency').selectOption('AB');
      await waitPb('.pb-total .pb-v', '10만');
      await laterOn();
      await page.locator('#slip-deal-cash_in').fill('100000');
      await slipGo.click();
      await slipSum.waitFor();
      // sum_has_price_line: 받은 돈(10만)과 같고 매장 지역(서울)과 같으면 지역 · 받은 돈 경고는 없고, 칸의 알림 줄(CONSULT-11)만 붙어요.
      check((await sumPriceRow()) === '10만', `확인 한 장의 단가표 줄이 달라요(${await sumPriceRow()})`);
      const warns0 = await slipSum.locator('.slip-price-warn').allTextContents();
      check(JSON.stringify(warns0) === JSON.stringify(await pbNotes()), `같은 지역 · 같은 돈인데 단가표 경고가 칸의 알림 줄과 달라요(${warns0.join(' / ')})`);
      // no_warn_when_all_match(전체 점검 2차 MTEST-4): 조건 줄을 손으로 고르면(상담 요금제 89,000원 ≥ 조건 77,000원) 칸의 알림 줄이
      // 없고, 매장 지역 · 같은 돈이라 확인 한 장에도 단가표 경고가 하나도 없어요(늘 붙는 경고에 무뎌지지 않게). 다른 줄을 거쳐 맨 위
      // 줄로 돌아와요(같은 줄 · 같은 돈). 지역을 바꾸면 손으로 고른 줄은 풀려요(아래 price_change_reopens_edit).
      const handRows = await page.locator('#pb-row option').evaluateAll((os) => os.map((o) => o.value));
      await page.locator('#pb-row').selectOption(handRows[1]);
      await slipSum.waitFor({ state: 'detached', timeout: 5000 });
      await page.locator('#pb-row').selectOption(handRows[0]);
      await waitPb('.pb-total .pb-v', '10만');
      check((await page.locator('#csPrice .pb-note').count()) === 0,
        `손으로 고른 조건인데 칸에 알림 줄이 있어요(${(await page.locator('#csPrice .pb-note').allTextContents()).join(' / ')})`);
      await slipGo.click();
      await slipSum.waitFor();
      check((await sumPriceRow()) === '10만' && (await slipSum.locator('.slip-price-warn').count()) === 0,
        `같은 지역 · 같은 돈 · 맞는 조건인데 경고가 있어요(${(await slipSum.locator('.slip-price-warn').allTextContents()).join(' / ')})`);
      // price_change_reopens_edit: 확인 한 장 뒤 칸에서 지역을 바꾸면 보낼 값이 바뀌어 입력으로 돌아가요.
      await page.locator('#pb-region').selectOption('충청');
      await waitPb('.pb-total .pb-v', '11만');
      await slipSum.waitFor({ state: 'detached', timeout: 5000 });
      await slipGo.click();
      await slipSum.waitFor();
      check((await sumPriceRow()) === '11만', `다시 연 확인 한 장의 단가표 줄이 달라요(${await sumPriceRow()})`);
      const warns = await slipSum.locator('.slip-price-warn').allTextContents();
      check(JSON.stringify(warns) === JSON.stringify(['매장 지역(서울)과 다른 시세표(충청)예요', '단가표 기준 받을 금액 110,000원과 받은 돈 100,000원이 달라요', ...(await pbNotes())]),
        `단가표 경고가 달라요(${warns.join(' / ')})`);
      check(await slipSum.getByRole('button', { name: '접수 확정' }).isEnabled(), '경고가 있다고 [접수 확정]이 잠겼어요(경고만 해야 해요)');
      await shot('slip-price-sum');
      // price_in_body: 보낸 몸에 칸에서 고른 값(판 · 지역 · 줄 · 안 든 부가).
      const before = (await slipPosts()).length;
      await slipSum.getByRole('button', { name: '접수 확정' }).click();
      await slipDone.waitFor();
      const sentP = (await slipPosts()).slice(before);
      const p0 = sentP.length === 1 ? sentP[0].price : null;
      check(!!p0 && p0.table_id === 1 && p0.region === '충청' && p0.row === 6 && p0.car === 'SK' && p0.typ === 'chg'
        && p0.unjoined.length === 3 && p0.conds.length === 0,
      `보낸 단가표 값이 달라요(${JSON.stringify(p0 && { t: p0.table_id, r: p0.region, row: p0.row, typ: p0.typ, un: p0.unjoined, conds: p0.conds })})`);
      // detail_price_facts: [내 접수] 상세에 '단가표 기준' 표(서버가 남긴 값).
      const no = ((await slipDone.textContent()).match(/접수 (\d{6}-\d{4})/) || [])[1];
      check(!!no, '접수번호를 찾지 못했어요');
      await clean(step);
      await page.locator('#inv-consult button.back').click();
      await visible('inv-home');
      await button('내 접수').click();
      await visible('inv-myslips');
      await page.locator(`#myslips-list .slip-row[data-no="${no}"]`).click();
      const det = page.locator('#myslips-detail');
      await det.locator('h3', { hasText: '단가표 기준' }).waitFor({ timeout: 5000 });
      const facts = Object.fromEntries(await det.locator('table.slip-price tr').evaluateAll((trs) =>
        trs.map((tr) => [tr.querySelector('th').textContent, tr.querySelector('td').textContent])));
      check(facts['받을 금액'] === '11만', `상세 받을 금액이 달라요(${facts['받을 금액']})`);
      check(facts['기종'] === 'SK 기기변경 · 가상폰 A', `상세 기종 줄이 달라요(${facts['기종']})`);
      check(/^\d+\/\d+ \d{2}:\d{2} 저장 판 · 충청$/.test(facts['단가표'] || ''), `상세 단가표 줄이 달라요(${facts['단가표']})`);
      check(facts['안 든 부가'] === '가상부가1 +5만 · 가상부가2 +2만 · 가상부가3 추가금 문의', `상세 안 든 부가 줄이 달라요(${facts['안 든 부가']})`);
      const vpDet = page.viewportSize();
      await page.setViewportSize({ width: 390, height: 800 });
      check((await overflow()).side <= 0, `폰 폭에서 접수 상세가 옆으로 ${(await overflow()).side}px 넘쳐요`);
      await shot('myslips-price');
      await page.setViewportSize(vpDet);
      // [내 접수] 목록 줄의 굵은 접수번호(b)는 원래 모양이라, 첫 화면을 다시 열고 마지막 점검을 해요(38번과 같게 목록을 비우고).
      await open('home');
      await clean(step);
    }

    step = '41b. 판매 ④ 접수에 단가표: price_drop_resend · second_no_price';
    {
      await pbOpen({});
      await waitPb('.pb-total .pb-v', '10만');
      // price_drop_resend: 서버가 단가표 값만 받지 않으면(400 field price) 값을 빼고 새 req로 다시 보내 접수는 돼요.
      await page.evaluate(() => {
        window.__slipReal = window.__fake.inv_slip_post;
        window.__fake.inv_slip_post = (a) => (a && a.body && a.body.price
          ? Promise.reject({ code: 'bad_request', field: 'price', message: '단가표 값을 다시 확인해 주세요' })
          : window.__slipReal(a));
      });
      await slipGo.click();
      await page.locator('#slip-cust-name').waitFor();
      await slipCust('단가손님둘');
      await laterOn();
      await slipGo.click();
      await slipSum.waitFor();
      const before = (await slipPosts()).length;
      await slipSum.getByRole('button', { name: '접수 확정' }).click();
      await slipDone.waitFor();
      const dp = (await slipPosts()).slice(before);
      check(dp.length === 2 && !!dp[0].price && !('price' in dp[1]) && dp[1].req !== dp[0].req,
        `단가표 값을 뺀 다시 보내기가 달라요(${dp.map((b) => `${b.req.slice(0, 4)}:${'price' in b}`).join(' / ')})`);
      await slipDone.locator('.cs-warn', { hasText: '단가표 값은 서버가 받지 않아 빼고 접수했어요' }).waitFor();
      // second_no_price: 같은 손님으로 세컨 상담 → 단가표 칸은 숨고, 세컨 접수 몸에는 price가 없어요.
      await page.evaluate(() => { window.__fake.inv_slip_post = window.__slipReal; });
      await slipDone.getByRole('button', { name: '같은 손님으로 세컨 상담' }).click();
      await page.waitForFunction(() => document.getElementById('sk').value === 's');
      await page.waitForFunction(() => document.getElementById('csPrice').hidden);
      await devq.click();
      await devq.pressSequentially('워치8');
      await page.locator('#inv-consult .cs-list .cs-list-item', { hasText: '워치8' }).first().click();
      await csOpts.first().waitFor();
      await page.locator('#slip-cust-name').waitFor();
      await page.locator('#slip-deal-agency').selectOption('AB');
      await laterOn();
      await slipGo.click();
      await slipSum.waitFor();
      check((await slipSum.locator('tr', { hasText: '단가표 기준 받을 금액' }).count()) === 0, '세컨 확인 한 장에 단가표 줄이 있어요');
      const sb = (await slipPosts()).length;
      await slipSum.getByRole('button', { name: '접수 확정' }).click();
      await slipDone.waitFor();
      const sp = (await slipPosts()).slice(sb);
      check(sp.length === 1 && sp[0].sale.sk === '세컨' && !('price' in sp[0]), `세컨 접수 몸: ${sp.map((b) => `${b.sale && b.sale.sk}:${'price' in b}`).join(' / ')}`);
      // 전체 점검 2차 UX-5 · APPSALES-7: 세컨 접수 뒤에도 [같은 손님으로 유선 상담]으로 이어요(손님 칸이 그대로). 세컨 다음 세컨은 없어요.
      check((await slipDone.getByRole('button', { name: '같은 손님으로 세컨 상담' }).count()) === 0, '세컨 접수 뒤에 [같은 손님으로 세컨 상담]이 있어요');
      await slipDone.getByRole('button', { name: '같은 손님으로 유선 상담' }).click();
      await page.waitForFunction(() => document.getElementById('sk').value === 'w');
      await page.locator('#slip-cust-name').waitFor();
      check((await page.locator('#slip-cust-name').inputValue()) === '단가손님둘', `세컨 다음 유선인데 손님 이름이 '${await page.locator('#slip-cust-name').inputValue()}'예요`);
      await clean(step);
    }

    step = '41c. 판매 ④ 마지막 점검: fail_keeps_retry_on_passive_redraw · box_change_in_fail_reopens · shared_phone_no_price';
    {
      // fail_keeps_retry_on_passive_redraw: 단가표를 못 받은 채 보낸 접수가 서버에 닿지 않은 뒤, 연결이 돌아와 칸이 값을 받고
      // 켜 둔 화면이 1분 확인으로 다시 그려도 [다시 보내기]는 그대로 같은 req예요(값 없이 — 앞 접수가 들어갔으면 중복을 막아요).
      await pbOpen({ price: 'offline' });
      await page.locator('#csPrice .pb-why', { hasText: '단가표를 받지 못했어요' }).waitFor({ timeout: 5000 });
      await page.evaluate(() => {
        window.__slipReal = window.__fake.inv_slip_post;
        window.__slipOff = { status: null, code: 'offline', message: '서버에 닿지 않아요. 인터넷을 확인해 주세요' };
        window.__fake.inv_slip_post = () => Promise.reject(window.__slipOff);
      });
      await slipGo.click();
      await page.locator('#slip-cust-name').waitFor();
      await slipCust('단가손님셋');
      await laterOn();
      await slipGo.click();
      await slipSum.waitFor();
      const before = (await slipPosts()).length;
      await slipSum.getByRole('button', { name: '접수 확정' }).click();
      await retryReady();
      const syncs = await count('inv_sales_sync');
      await page.evaluate(() => { window.__fakeState.price = 'ok'; });
      await page.clock.runFor(2 * 60_000);
      await waitPb('.pb-total .pb-v', '10만');
      await page.waitForFunction((n) => window.__calls.filter((c) => c.name === 'inv_sales_sync').length > n, syncs, { timeout: 5000 });
      await page.waitForTimeout(300);
      check((await slipRetry.count()) === 1, '단가표를 받은 뒤 화면이 다시 그려지자 [다시 보내기]가 사라졌어요');
      await slipRetry.click();
      await retryReady();
      let fp = (await slipPosts()).slice(before);
      check(fp.length === 2 && fp[1].req === fp[0].req && !('price' in fp[1]),
        `다시 그린 뒤 [다시 보내기]가 같은 req가 아니에요(${fp.map((b) => `${b.req.slice(0, 4)}:${'price' in b}`).join(' / ')})`);
      // box_change_in_fail_reopens: 판매사가 칸에서 손으로 바꾸면(지역) 보낼 값이 바뀌어 고치기로 돌아가고 새 req예요.
      await page.locator('#pb-region').selectOption('충청');
      await waitPb('.pb-base .pb-v', '4만');
      check((await slipRetry.count()) === 0 && (await slipSum.count()) === 0, '칸에서 지역을 바꿨는데 [다시 보내기]가 그대로예요');
      check((await slip.locator('.slip-unsure').count()) === 1, '칸을 바꾼 뒤 [내 접수] 확인 줄이 없어요');
      await page.evaluate(() => { window.__fake.inv_slip_post = window.__slipReal; });
      await slipGo.click();
      await slipSum.getByRole('button', { name: '접수 확정' }).click();
      await slipDone.waitFor();
      fp = (await slipPosts()).slice(before);
      check(fp.length === 3 && fp[2].req !== fp[0].req && !!fp[2].price && fp[2].price.region === '충청',
        `칸을 바꾼 뒤 접수가 새 req · 충청 값이 아니에요(${fp.map((b) => `${b.req.slice(0, 4)}:${b.price ? b.price.region : '-'}`).join(' / ')})`);
      await clean(step);
      // shared_phone_no_price: 공용 폰(사람 없는 열쇠)은 단가표를 받을 수 없어요(서버 need_person) — 칸을 숨기고 묻지 않아요.
      await open('shared');
      await visible('inv-home');
      await page.evaluate((p) => { window.__gp_price = p; }, PRICE);
      await button('상담').click();
      await visible('inv-consult');
      await slipQuote();
      await page.clock.runFor(31_000);
      await page.waitForTimeout(300);
      check(await page.locator('#csPrice').isHidden(), `공용 폰에 단가표 칸이 보여요(${await page.locator('#csPrice').textContent()})`);
      check((await count('inv_price')) === 0, `공용 폰이 단가표를 ${await count('inv_price')}번 받으려 했어요`);
      await clean(step);
    }

    step = '41d. 판매 ④ 개통실 접수: office_store_region_warns';
    {
      // office_store_region_warns: 개통실(오늘 매장이 없어 칸은 서울)은 고른 매장의 설정 지역과 견줘 경고해요(막지 않음).
      // 창동(3)은 설정이 충청 → '매장 지역(충청)과 다른 시세표(서울)예요'. 설정에 없는 본점(1)은 서울로 봐서 지역 경고가 없어요.
      await open('slip-office');
      await visible('inv-home');
      const priceOffice = { ...PRICE, conf: { ...PRICE.conf, store_region: { 3: '충청' } } };
      await page.evaluate((p) => {
        window.__gp_price = p;
        window.__fakeState.priceRegion = null;
      }, priceOffice);
      await button('상담').click();
      await visible('inv-consult');
      await slipQuote();
      await waitPb('.pb-total .pb-v', '10만');
      check((await page.locator('#pb-region').inputValue()) === '서울', '개통실 칸 지역이 서울이 아니에요');
      await slipGo.click();
      await page.locator('#slip-as-place').waitFor();
      await slipCust('단가손님넷');
      await page.locator('#slip-as-place').selectOption({ label: '창동' });
      await page.locator('#slip-as-seller').selectOption('김시험');
      await laterOn();
      await page.locator('#slip-deal-cash_in').fill('100000');
      await slipGo.click();
      await slipSum.waitFor();
      let warns = await slipSum.locator('.slip-price-warn').allTextContents();
      check(JSON.stringify(warns) === JSON.stringify(['매장 지역(충청)과 다른 시세표(서울)예요', ...(await pbNotes())]),
        `창동(충청)을 고른 개통실 경고가 달라요(${warns.join(' / ')})`);
      check(await slipSum.getByRole('button', { name: '접수 확정' }).isEnabled(), '지역 경고가 있다고 [접수 확정]이 잠겼어요');
      await page.locator('#slip-as-place').selectOption({ label: '본점' });
      await slipSum.waitFor({ state: 'detached', timeout: 5000 });
      await page.locator('#slip-as-seller').selectOption(`${BAD}이시험`);
      await slipGo.click();
      await slipSum.waitFor();
      warns = await slipSum.locator('.slip-price-warn').allTextContents();
      check(JSON.stringify(warns) === JSON.stringify(await pbNotes()), `설정에 없는 본점(서울)인데 지역 경고가 있어요(${warns.join(' / ')})`);
      await clean(step);
    }

    step = '42. 키보드가 올라와 화면이 낮아져도 치던 칸이 보여요(키보드 · 맨 아래 띠에 안 가려요)';
    {
      const vp = page.viewportSize();
      const TALL = { width: 360, height: 752 };
      const LOW = { width: 360, height: 420 };
      // 낮아졌다는 알림(resize)을 앱이 받은 뒤까지 기다려요. 늦게 단 이 알림은 앱의 것 다음에 와요. 앞의 높아졌다는 알림이 이제야 오기도 해서 높이를 봐요.
      const low = async () => {
        await page.evaluate((h) => { window.__low = new Promise((r) => { window.addEventListener('resize', () => window.innerHeight === h && r()); }); }, LOW.height);
        await page.setViewportSize(LOW);
        await page.evaluate(() => window.__low);
      };
      /**
       * 보이는 칸마다 초점을 주고, 낮아지면 키보드 뒤나 띠 뒤가 되는 자리에 놓은 다음 화면을 낮춰요. want: 꼭 봐야 하는 칸.
       * 초점이 옮겨 가면 화면을 다시 그리는 칸도 있어서, 몇째 칸인지는 그때마다 다시 세요.
       */
      const typing = async (name, want) => {
        const seen = new Set();
        const focusOn = ({ n, bottom }) => {
          const el = [...document.querySelectorAll('input:not([type="checkbox"]):not([type="radio"]), textarea')].filter((e) => e.offsetParent && !e.disabled)[n];
          if (!el) return false;
          el.focus({ preventScroll: true });
          window.scrollBy(0, el.getBoundingClientRect().bottom - bottom);
          return true;
        };
        for (const bottom of [LOW.height + 200, LOW.height - 10]) {
          for (let n = 0; ; n += 1) {
            await page.setViewportSize(TALL);
            if (!await page.evaluate(focusOn, { n, bottom })) break;
            await low();
            const at = await page.evaluate(() => {
              const el = document.activeElement;
              const r = el.getBoundingClientRect();
              const hit = [r.top + 2, (r.top + r.bottom) / 2, r.bottom - 2].map((y) => document.elementFromPoint(r.left + r.width / 2, y));
              return { el: el.id || el.className, top: Math.round(r.top), bottom: Math.round(r.bottom), over: hit.filter((x) => x !== el).map((x) => (x ? x.id || x.className || x.tagName : '화면 밖')) };
            });
            check(at.el && at.over.length === 0, `${name}: 키보드가 올라오면 치던 칸이 가려요 ${JSON.stringify(at)}`);
            seen.add(at.el);
          }
        }
        for (const id of want) check(seen.has(id), `${name}에서 ${id} 칸을 못 봤어요: ${[...seen]}`);
      };
      await open('login');
      await visible('inv-login');
      await typing('로그인', ['login-name', 'login-pin']);
      await open('shared');
      await visible('inv-home');
      await button('입고').click();
      await page.locator('#person-sheet').waitFor({ state: 'visible' });
      await typing('이름 · 비밀번호 시트', ['person-name', 'person-pin']);
      await open('intake');
      await visible('inv-home');
      await button('입고').click();
      await visible('inv-intake1');
      await typing('입고 1/3', ['in-declared']);
      await page.locator('#in-supplier').selectOption('4');
      await page.getByLabel('몇 대 왔나요', { exact: true }).fill('5');
      await button('찍기').click();
      await visible('inv-intake2');
      await typing('입고 2/3', ['retype-box', 'in-count-reason']);
      await open('home');
      await visible('inv-home');
      await button('상담').click();
      await visible('inv-consult');
      await slipQuote();
      await slipGo.click();
      await page.locator('#slip-cust-rrn').waitFor();
      await typing('상담과 접수', ['devq', 'slip-cust-name', 'slip-cust-rrn', 'slip-deal-serial']);
      // 단말 칸은 목록의 첫 줄까지 보여야 골라요. 목록은 띠 위로 떠요.
      await devq.click();
      await devq.fill('');
      await devq.pressSequentially('S25');
      const first = page.locator('#inv-consult .cs-f[data-f="devq"] .cs-list-item').first();
      await first.waitFor();
      for (const bottom of [LOW.height + 200, LOW.height - 10]) {
        await page.setViewportSize(TALL);
        await page.evaluate((b) => window.scrollBy(0, document.getElementById('devq').getBoundingClientRect().bottom - b), bottom);
        await low();
        const row = await first.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return { top: Math.round(r.top), bottom: Math.round(r.bottom), seen: [r.top + 2, r.bottom - 2].every((y) => el.contains(document.elementFromPoint(r.left + r.width / 2, y))) };
        });
        check(row.seen, `단말 목록의 첫 줄이 가려요 ${JSON.stringify(row)}`);
      }
      await page.setViewportSize(vp);
      await clean(step);
    }

    // 앱 껍데기를 새 눈으로 본 것(EMUREV): 키보드를 닫을 때 · 글자를 크게 쓰는 폰 · 뒤로 나갔다 온 공용 폰.
    {
      const vp = page.viewportSize();
      /** 화면 크기를 바꾸고 앱이 그 알림(resize)을 받은 뒤까지 기다려요(늦게 단 이 알림은 앱의 것 다음에 와요). */
      const resized = async (width, height) => {
        await page.evaluate((h) => { window.__sized = new Promise((r) => { window.addEventListener('resize', () => window.innerHeight === h && r()); }); }, height);
        await page.setViewportSize({ width, height });
        await page.evaluate(() => window.__sized);
      };
      /** 폰의 글자 크기를 키운 것처럼 모양새의 글자 크기를 모두 k배로(웹뷰도 폰의 글자 크기를 이렇게 따라요). */
      const grow = (k) => page.evaluate((m) => {
        const go = (rules) => {
          for (const r of rules) {
            if (r.cssRules) go(r.cssRules);
            if (r.style && /px$/.test(r.style.fontSize)) r.style.fontSize = `${parseFloat(r.style.fontSize) * m}px`;
          }
        };
        for (const sheet of document.styleSheets) go(sheet.cssRules);
      }, k);
      const toSlip = async () => {
        await open('home');
        await visible('inv-home');
        await button('상담').click();
        await visible('inv-consult');
        await slipQuote();
        await slipGo.click();
        await page.locator('#slip-cust-name').waitFor();
      };
      /** 그 단추의 가운데를 누르면 정말 그 단추인지(가려지거나 화면 밖이면 아니에요). */
      const reach = (sel) => page.evaluate((q) => {
        const el = document.querySelector(q);
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return Boolean(hit && el.contains(hit)) && r.top >= 0 && r.bottom <= window.innerHeight;
      }, sel);

      step = '42b. 키보드를 닫아도 내려가 보던 자리가 그대로예요(EMUREV-1)';
      await page.setViewportSize({ width: 360, height: 752 });
      await toSlip();
      for (const [id, text] of [['slip-cust-name', '손님시험'], ['slip-cust-phone', '01022223333']]) {
        await page.locator(`#${id}`).click();
        await resized(360, 420);
        await page.locator(`#${id}`).pressSequentially(text);
        const at = await slipGo.evaluate((el) => { el.scrollIntoView({ block: 'center' }); return Math.round(el.getBoundingClientRect().top); });
        await resized(360, 752);
        const now = await slipGo.evaluate((el) => Math.round(el.getBoundingClientRect().top));
        check(Math.abs(now - at) <= 1, `${id}에 친 뒤 [접수]까지 내려가 키보드를 닫으니 화면이 ${now - at}px 움직였어요`);
      }
      await clean(step);

      step = '42c. 글자를 크게 쓰는 폰에서도 치던 칸이 아래 띠에 안 가려요(EMUREV-3)';
      for (const [w, tall, low, k] of [[360, 708, 376, 1.7], [320, 641, 355, 1.3]]) {
        await page.setViewportSize({ width: w, height: tall });
        await toSlip();
        await grow(k);
        await resized(w, low);
        const hidden = [];
        for (let n = 0; ; n += 1) {
          // 칸을 띠 뒤에 두고, 키보드가 올라와 낮아졌다는 알림을 줘요. 초점이 옮겨 가면 다시 그리는 칸도 있어서 그때마다 다시 세요. 날짜 칸은 키보드를 안 써요.
          const at = await page.evaluate((i) => {
            const el = [...document.querySelectorAll('#inv-consult input, #inv-consult textarea')].filter((e) => e.offsetParent && !e.disabled && !['checkbox', 'radio', 'date'].includes(e.type))[i];
            if (!el) return null;
            el.focus({ preventScroll: true });
            window.scrollBy(0, el.getBoundingClientRect().bottom - window.innerHeight + 4);
            window.dispatchEvent(new Event('resize'));
            const r = el.getBoundingClientRect();
            return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === el ? '' : el.id || el.className || el.tagName;
          }, n);
          if (at === null) {
            check(n > 8, `너비 ${w}px: 상담과 접수의 칸이 ${n}개뿐이라 시험이 되지 않아요`);
            break;
          }
          if (at) hidden.push(at);
        }
        check(!hidden.length, `너비 ${w}px · 글자 ${Math.round(k * 100)}%: 키보드가 올라오면 칸 ${hidden.length}개가 가려요(${hidden.slice(0, 5).join(', ')})`);
        const bar = await page.evaluate(() => document.querySelector('#inv-consult .bar').getBoundingClientRect().height / window.innerHeight);
        check(bar <= 0.41, `너비 ${w}px · 글자 ${Math.round(k * 100)}%: 아래 띠가 화면의 ${Math.round(bar * 100)}%를 차지해요`);
      }
      await clean(step);

      step = '42d. 글자를 크게 쓰는 폰에서도 시트의 단추가 화면 안에 있어요(EMUREV-8)';
      for (const [w, tall, low, k] of [[360, 708, 376, 1.3], [320, 641, 355, 1.3], [360, 708, 376, 2]]) {
        const name = `너비 ${w}px · 글자 ${Math.round(k * 100)}%`;
        await page.setViewportSize({ width: w, height: tall });
        await open('shared');
        await visible('inv-home');
        await grow(k);
        await page.evaluate(() => {
          const real = window.__fake.inv_status;
          window.__fake.inv_status = () => ({ ...real(), recent_names: ['가상하나', '가상둘', '가상셋', '가상넷', '가상다섯'] });
          window.__emit('inv://changed', window.__fake.inv_status());
        });
        await button('입고').click();
        await page.locator('#person-recent button').nth(4).waitFor();
        await page.locator('#person-name').click();
        await page.evaluate(() => { const m = document.getElementById('person-msg'); m.hidden = false; m.textContent = '이름이나 비밀번호가 맞지 않아요. 출퇴근 앱의 이름과 비밀번호를 넣어 주세요'; });
        await resized(w, low);
        check(await reach('#btn-person-ok'), `${name}: 이름 · 비밀번호 시트의 [확인]이 화면 밖이에요`);
        await page.locator('#btn-person-cancel').click();
        await resized(w, tall);
        const asked = await page.evaluate(async () => {
          const { confirmOnce } = await import('/inv/dom.js');
          window.__asked = confirmOnce(`받기 40대를 처리할까요?\n${Array.from({ length: 40 }, (_, i) => `가상폰 ${i + 1} 블랙 256GB 1`).join(' · ')}`);
          const t = document.getElementById('confirm-text');
          return { scrolls: t.scrollHeight > t.clientHeight, top: Math.round(t.getBoundingClientRect().top) };
        });
        check(await reach('#btn-confirm-ok') && await reach('#btn-confirm-cancel'), `${name}: 모델이 많으면 물음의 단추가 화면 밖이에요`);
        check(asked.top >= 0, `${name}: 모델이 많으면 물음의 첫 줄이 화면 밖이에요(${asked.top}px)`);
        await page.locator('#btn-confirm-cancel').click();
      }
      await clean(step);

      step = '42e. 뒤로 나갔다 온 공용 폰에 앞 사람이 찾던 번호와 치던 비밀번호가 안 남아요(EMUREV-5)';
      await page.setViewportSize(vp);
      await open('home');
      await visible('inv-home');
      await button('번호 찾기').click();
      await visible('inv-lookup');
      await page.locator('#lookup-text').fill('GPTEST0001');
      await page.locator('#btn-lookup-go').click();
      await page.locator('#lookup-results .answer').first().waitFor();
      await page.locator('#inv-lookup .back').click();
      await visible('inv-home');
      await button('번호 찾기').click();
      await visible('inv-lookup');
      check((await page.locator('#lookup-text').inputValue()) === '', '[번호 찾기]를 새로 열었는데 앞에서 찾던 번호가 남아 있어요');
      check((await page.locator('#lookup-results > *').count()) === 0, '[번호 찾기]를 새로 열었는데 앞에서 찾은 답이 남아 있어요');
      await open('login');
      await visible('inv-login');
      await page.locator('#login-name').fill('김시험');
      await page.locator('#login-pin').fill('0420');
      const seen = (state) => page.evaluate((v) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
        document.dispatchEvent(new Event('visibilitychange'));
      }, state);
      await seen('hidden');
      await seen('visible');
      check((await page.locator('#login-pin').inputValue()) === '', '앱에서 나갔다 왔는데 치던 비밀번호가 남아 있어요');
      check((await page.locator('#login-name').inputValue()) === '김시험', '앱에서 나갔다 왔는데 치던 이름까지 지웠어요');
      await clean(step);
    }

    step = '12. 승인 기다림이 한 번 실패해도 계속 물어요';
    await open('waitretry');
    await visible('inv-login');
    await page.locator('#inv-login').getByLabel('이름', { exact: true }).fill('김시험');
    await page.locator('#login-pin').fill('0420');
    await button('로그인').click();
    await page.getByText('관리자 승인을 기다리고 있어요').waitFor();
    // 화면 U4: 기다리는 동안 이름·비밀번호·[로그인]을 숨기고 어디서 승인하는지 보여요.
    check(await page.locator('#login-name').isHidden(), '기다리는 동안 이름 칸이 보여요');
    check(await page.locator('#btn-login').isHidden(), '기다리는 동안 [로그인]이 보여요');
    await page.getByText("PC [설정]의 '승인 기다림'에서 승인해 주세요").waitFor();
    const waits = (n) => page.waitForFunction((k) => window.__calls.filter((c) => c.name === 'inv_login_wait').length >= k, n, { timeout: 5000 }).catch(() => {});
    await page.clock.fastForward(30_000);
    await waits(1);
    check((await count('inv_login_wait')) === 1, `30초 뒤 승인 묻기가 ${await count('inv_login_wait')}번이에요`);
    await page.getByText('서버에 닿지 않아요. 인터넷을 확인해 주세요').waitFor();
    await page.clock.fastForward(30_000);
    await waits(2);
    check((await count('inv_login_wait')) === 2, `한 번 실패한 뒤 승인을 다시 묻지 않았어요(${await count('inv_login_wait')}번)`);
    await visible('inv-home');
    await clean(step);

    step = '13. 앱을 다시 켜도 비밀번호 없이 승인을 기다려요';
    await open('waiting');
    await visible('inv-login');
    await page.waitForFunction(() => window.__calls.some((c) => c.name === 'inv_login_wait'), null, { timeout: 5000 }).catch(() => {});
    check((await count('inv_login_wait')) >= 1, '다시 켠 뒤 승인을 묻지 않았어요');
    check((await count('inv_login')) === 0, '비밀번호로 다시 로그인했어요');
    await page.getByText('관리자 승인을 기다리고 있어요').waitFor();
    check(await page.locator('#login-name').isHidden(), '다시 켠 뒤 기다리는데 이름 칸이 보여요');
    await page.getByText("PC [설정]의 '승인 기다림'에서 승인해 주세요").waitFor();
    // 기다림을 그만두고 다른 이름으로 로그인할 수 있어요(칸이 다시 보이고 더 묻지 않아요).
    await button('다른 이름으로 로그인').click();
    check(await page.locator('#login-name').isVisible(), '[다른 이름으로 로그인] 뒤에 이름 칸이 안 보여요');
    const waitsBefore = await count('inv_login_wait');
    await page.clock.fastForward(60_000);
    check((await count('inv_login_wait')) === waitsBefore, '[다른 이름으로 로그인] 뒤에도 승인을 물어요');
    await clean(step);

    step = '13b. 승인 기다림이 끝나면(거절) 이름·비밀번호 칸이 다시 보여요';
    await open('wait-rejected');
    await visible('inv-login');
    await page.getByText('이 기기는 승인되지 않았어요').waitFor();
    check(await page.locator('#login-name').isVisible(), '기다림이 끝났는데 이름 칸이 안 보여요');
    check(await page.locator('#btn-login').isVisible(), '기다림이 끝났는데 [로그인]이 안 보여요');
    check(await page.locator('#login-approve').isHidden(), '기다림이 끝났는데 승인 안내가 보여요');
    await clean(step);

    step = '11. 끝';
    check(fix2.length === 0, `2차 점검 고침 ${fix2.length}개가 틀려요: ${fix2.join(' | ')}`);
    check(errors.length === 0, errors.join(' / '));
    console.log('UI E2E 통과');
  } catch (e) {
    console.log(`실패: ${step}: ${e instanceof StepError ? e.message : e.message.split('\n')[0]}`);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

main();
