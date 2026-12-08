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
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const BAD = '<img src=x onerror=window.__gp_pwned=1>';
const WAITING = '로그인하는 중이에요. 같은 매장 폰이 같이 로그인하면 차례로 해서 1분까지 걸릴 수 있어요.';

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
    await page.locator('#login-pin').fill('0420');
    await page.locator('#login-pin').press('Enter');
    await page.locator('#login-pin').press('Enter');
    await page.getByText('이름이나 비밀번호가 맞지 않아요').waitFor({ timeout: 5000 });
    await page.waitForTimeout(2500);
    check((await count('inv_login')) === 1, `엔터 두 번에 로그인을 ${await count('inv_login')}번 보냈어요`);
    await clean(step);

    step = '3. 첫 화면';
    await open('home');
    await visible('inv-home');
    check((await page.locator('#home-work').textContent()) === BAD, 'work_line이 글자 그대로가 아니에요');
    await button('보내기 대기 2건 ⚠').waitFor();
    await clean(step);

    step = '3b. 열쇠가 없어지면(401) 로그인 화면으로 · 0단계 화면은 그대로';
    await page.evaluate(() => window.__emit('inv://changed', window.__fakeStatus({ signed_in: false })));
    await visible('inv-login');
    await open('home');
    await visible('inv-home');
    await button('그냥 찍기(0단계 시험)').click();
    await visible('home');
    await page.evaluate(() => window.__emit('inv://changed', window.__fakeStatus({ signed_in: false })));
    await page.waitForTimeout(300);
    check(await page.locator('#home').isVisible(), '0단계 화면에서 로그인 화면으로 끌려갔어요');
    await clean(step);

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
    await clean(step);

    step = '6. 2/3 이름 고치기 → 등록';
    const card = page.locator('#intake-phones article.card').first();
    check((await card.locator('.model').textContent()) === '갤럭시 A17 블랙 128GB', '첫 카드의 라벨 이름이 달라요');
    check((await card.textContent()).includes('서버: 갤럭시 A17 블랙 128GB'), '서버 모델 이름이 카드에 없어요');
    await card.getByRole('button', { name: '이름 고치기' }).click();
    await card.locator('.fix-form .in-model').fill('갤럭시 A17 고친 이름');
    await card.locator('.fix-form').getByRole('button', { name: '저장' }).click();
    await page.waitForFunction(() => document.querySelector('#intake-phones article.card .model').textContent === '갤럭시 A17 고친 이름 블랙 128GB');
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
    await button('등록').click();
    await page.getByText('등록했어요 · 확인 대기 2대').waitFor();
    await button('카톡으로 보내기').waitFor();
    const before = lastSaveBefore(await calls(), 'inv_register');
    check(before && before.args.draft.phones[0].shown.model === '갤럭시 A17 고친 이름', '[등록] 앞의 초안에 고친 이름이 없어요');
    await clean(step);

    step = '5b. 검사 실패';
    await open('checkfail');
    await visible('inv-home');
    await button('입고').click();
    await visible('inv-intake2');
    await page.getByText('서버에 못 닿아 검사 못 했어요').waitFor();
    check(await button('등록 단계로').isEnabled(), '검사 실패에 [등록 단계로]가 막혔어요');
    await clean(step);

    step = '7. 찍다가 꺼짐';
    await open('crash');
    await visible('inv-intake2');
    n = await names();
    check(n.indexOf('inv_draft_attach') !== -1 && n.indexOf('inv_draft_attach') < n.indexOf('plugin:boxscan|ack_result'), `부름 차례가 달라요: ${n}`);
    check((await page.locator('#intake-phones article.card').count()) === 2, '2/3에 폰 둘이 없어요');
    check(await page.locator('#result').isHidden(), '0단계 결과 화면이 떴어요');
    await clean(step);

    step = '8. 공용 폰';
    await open('shared');
    await visible('inv-home');
    await button('입고').click();
    const sheet = page.locator('#person-sheet');
    await sheet.waitFor({ state: 'visible' });
    check((await sheet.textContent()).includes('이 입고를 [등록]할 사람의 이름과 비밀번호를 넣어 주세요'), '시트 글이 달라요');
    await sheet.getByLabel('이름', { exact: true }).fill('김시험');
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
    await clean(step);

    step = '9b. 최근 입고 · 보내기 대기';
    await button('← 첫 화면').click();
    await button('우리 매장 최근 입고').click();
    await visible('inv-recent');
    await page.getByText(`반려 · ${BAD}사유`).waitFor();
    await button('← 첫 화면').click();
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
    await clean(step);

    step = '10. 로그아웃';
    await open('settings');
    await visible('inv-home');
    await button('설정').click();
    await visible('inv-settings');
    await button('로그아웃').click();
    await page.getByText('아직 안 보낸 입고 2건이 있어요').waitFor();
    const confirm = page.locator('#confirm-sheet');
    await button('그래도 로그아웃(입고를 버려요)').click();
    await confirm.getByRole('button', { name: '확인', exact: true }).click();
    await confirm.locator('[data-step="2"]').waitFor();
    await confirm.getByRole('button', { name: '취소', exact: true }).click();
    await confirm.waitFor({ state: 'hidden' });
    const twice = async () => (await calls()).filter((c) => c.name === 'inv_logout' && c.args.confirms === 2).length;
    check((await twice()) === 0, '한 번만 확인했는데 로그아웃했어요');
    await button('그래도 로그아웃(입고를 버려요)').click();
    await confirm.getByRole('button', { name: '확인', exact: true }).click();
    await confirm.locator('[data-step="2"]').waitFor();
    await confirm.getByRole('button', { name: '확인', exact: true }).click();
    await visible('inv-login');
    check((await twice()) === 1, 'confirms:2 로그아웃이 한 번이 아니에요');
    await clean(step);

    step = '10b. 재고 쪽을 못 열면 까닭을 보이고 0단계는 돼요';
    await open('off');
    await visible('inv-login');
    await page.getByText('재고 앱을 열지 못했어요. 폰 저장 공간을 비우고 앱을 다시 켜 주세요.', { exact: false }).waitFor({ timeout: 5000 });
    check(await button('로그인').isDisabled(), '재고 쪽을 못 열었는데 [로그인]이 눌려요');
    await button('그냥 찍기(0단계 시험)').click();
    await visible('home');
    await clean(step);

    // 여기부터 페이지 시계를 가짜로 바꿔요(시간은 그대로 흐르고, 30초 묻기를 건너뛸 수 있어요).
    await page.clock.install();

    step = '12. 승인 기다림이 한 번 실패해도 계속 물어요';
    await open('waitretry');
    await visible('inv-login');
    await page.locator('#inv-login').getByLabel('이름', { exact: true }).fill('김시험');
    await page.locator('#login-pin').fill('0420');
    await button('로그인').click();
    await page.getByText('관리자 승인을 기다리고 있어요').waitFor();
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
    await clean(step);

    step = '11. 끝';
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
