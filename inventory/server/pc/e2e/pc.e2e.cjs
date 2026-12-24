// PC 화면 끝에서 끝 시험(로컬에서만): 시험 서버를 띄우고 헤드리스 Chromium으로 로그인 → 승인 → 묶음 보기 →
// [빼기] → [이름 붙이기] → [확인] → 모델 표 → 2단계 탭(재고 현황·이동·재고조사·한 대 버튼) → 판매 ① [상담] 입력 칸·결과(금액·3사 비교·변경 계획·견적 문구)·정보(사진·요금제·카드)·새 자료 알림·즐겨찾기·[자료] 탭(관리 값 고치기)·직원 로그인을 해 보며, 나쁜 글이
// 글자 그대로만 보이고, 관리자 [폰클 가져오기]·[대량입고 파일]까지 해 보며 CSP 위반·화면 오류가 없는지 봐요. 끝 상태: 성공 0, 실패 1, Playwright 없음 2. Playwright를 설치하지 않아요(이미 깔린 것만 써요).
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const readline = require('node:readline');
const { spawn } = require('node:child_process');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.log('Playwright가 없어요. 설치하지 말고 이미 깔린 것으로 돌려 주세요');
  process.exit(2);
}

const SERVER_DIR = path.resolve(__dirname, '..', '..');
const READY_MS = 300_000;
const COMMAND_MS = 60_000;
const APPROVE_MS = 15_000;
const REFRESH_MS = 30_000;
const LONG_LIST = 60;
const BAD_SUPPLIER = '<img src=x onerror=window.__gp_pwned=1>거래처';
const BAD_NOTE = '<script>window.__gp_pwned=2</script>';
const BAD_REASON = '<img src=x onerror=window.__gp_pwned=3>사유';
const BAD_MOVE_NOTE = '<img src=x onerror=window.__gp_pwned=4>비고';
const BAD_TAKE = '<img src=x onerror=window.__gp_pwned=5>이관';
const MODEL_TEXT = 'SM-A175N_128G · <b>펫</b> A17 · 그레이';
const APP_MODEL_TEXT = '앱이 읽은 이름: <b>굵게</b> 갤럭시 그레이 128GB';
const PET = '<b>펫</b> A17';

/** 진짜 서버의 답을 고쳐서 돌려줘요. 답을 만드는 사이에 길을 떼면(unroute) 그 물음에는 서버의 답이 그대로 가고, 늦은 답은 갈 곳이 없어서
 *  'Route is already handled!'로 시험 전체가 멈춰요. 그때의 오류만 넘겨요. */
const swap = (route, how) => route.fulfill(how).catch(e => { if (!/already handled/.test(e.message)) throw e; });

/** 실패: 단계와 까닭만 가진 오류. */
class StepError extends Error {}

function check(ok, why) {
  if (!ok) throw new StepError(why);
}

/** 시험 서버: 한 줄 명령을 보내고 한 줄 답을 받아요. */
function startServer() {
  const child = spawn('cargo', ['run', '-q', '--locked', '--features', 'testkit', '--example', 'testkit_server'], {
    cwd: SERVER_DIR,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = [];
  let waiter = null;
  readline.createInterface({ input: child.stdout }).on('line', line => {
    if (waiter) {
      const w = waiter;
      waiter = null;
      w(line);
    } else {
      lines.push(line);
    }
  });
  let exited = false;
  const exit = new Promise(resolve => child.on('exit', () => { exited = true; resolve(); }));
  const nextLine = ms => new Promise((resolve, reject) => {
    if (lines.length) {
      resolve(lines.shift());
      return;
    }
    const timer = setTimeout(() => { waiter = null; reject(new StepError('시험 서버가 제때 답하지 않았어요')); }, ms);
    waiter = line => { clearTimeout(timer); resolve(line); };
    exit.then(() => { if (waiter) { clearTimeout(timer); waiter = null; reject(new StepError('시험 서버가 끝났어요')); } });
  });
  return {
    async ready() {
      const line = await nextLine(READY_MS);
      check(line.startsWith('READY '), '시험 서버가 READY를 주지 않았어요');
      return line.slice('READY '.length).trim();
    },
    async command(text) {
      child.stdin.write(`${text}\n`);
      const line = await nextLine(COMMAND_MS);
      check(line === 'OK' || line.startsWith('OK '), `명령 '${text.split(' ')[0]}'이 실패했어요: ${line}`);
      return line.slice(2).trim();
    },
    async stop() {
      if (exited) return;
      try {
        child.stdin.write('quit\n');
        child.stdin.end();
      } catch {
        // 이미 닫혔어요.
      }
      const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
      await exit;
      clearTimeout(timer);
    },
  };
}

/** 새 브라우저(쿠키가 따로인 context)와 그 페이지: CSP 위반을 모으고, 화면 오류를 errors에 더해요. */
async function openPage(browser, errors, beforePage) {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    window.__gp_csp = [];
    document.addEventListener('securitypolicyviolation', e => {
      window.__gp_csp.push({ directive: e.violatedDirective, blocked: e.blockedURI });
    });
    // 멈췄을 때 까닭을 알 수 있게: 붙인 때와 그동안 뜬 알림(시험 자료뿐이에요)
    window.__gp_said = [];
    document.addEventListener('paste', e => { window.__gp_said.push(`붙임 ${e.clipboardData ? e.clipboardData.getData('text/plain').length : 0}자`); }, true);
    new MutationObserver(list => {
      for (const m of list) for (const n of m.addedNodes) if (n.classList && n.classList.contains('toast')) window.__gp_said.push(n.textContent);
    }).observe(document, { childList: true, subtree: true });
  });
  if (beforePage) await beforePage(context);
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  page.on('console', m => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(`console: ${m.text()}`);
  });
  return { context, page };
}

/** 개통실 로그인(이 브라우저는 처음이라 승인을 기다려요). */
async function officeLogin(page, base) {
  await page.goto(`${base}/pc`);
  await page.getByRole('button', { name: '개통실' }).click();
  await page.getByLabel('이름').fill('박시험');
  await page.getByLabel('비밀번호(6자리)').fill('735190');
  await page.getByRole('button', { name: '로그인' }).click();
  await page.getByText('관리자 승인을 기다리고 있어요').waitFor();
}

/** 접힌 상담 묶음(details.cs-fs, 화면 U2)을 열어요. 이미 열렸으면 그대로예요. */
async function openFold(page, title) {
  const d = page.locator('details.cs-fs', { has: page.locator('summary', { hasText: title }) });
  if (!(await d.evaluate(e => e.open))) await d.locator('summary').click();
}

/** 불러오기 카드(details.cs-load: 최근 견적 · 즐겨찾기, 화면 U2)를 열어요. */
async function openLoad(page) {
  const d = page.locator('details.cs-load');
  if (!(await d.evaluate(e => e.open))) await d.locator('summary').click();
}

/** 찍개처럼 글자를 5ms 사이로 치고 Enter를 눌러요(ends가 거짓이면 Enter를 안 보내는 찍개예요). 때를 적어 보내서, 기계가 바빠도 화면에는 그 사이로 보여요.
 *  찍은 지 0.1초 안에 온 바로 가기(Ctrl+글쇠)는 찍개가 덤으로 보낸 것이라 화면이 막아요. 사람은 그렇게 빨리 못 눌러서, 화면의 시계로 그만큼 지난 뒤에 다음 걸음으로 가요. */
async function scanKeys(page, text, ends = true) {
  const cdp = await page.context().newCDPSession(page);
  await page.evaluate(() => {
    if (window.__gp_keys) return;
    window.__gp_keys = 1;
    window.addEventListener('keydown', e => { window.__gp_keys = e.timeStamp; }, { capture: true });
  });
  let at = Date.now() / 1000;
  for (const key of ends ? [...text, 'Enter'] : text) {
    at += 0.005;
    const enter = key === 'Enter';
    const ev = {
      key, code: enter ? key : `${/\d/.test(key) ? 'Digit' : 'Key'}${key}`, windowsVirtualKeyCode: enter ? 13 : key.charCodeAt(0), timestamp: at,
    };
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: enter ? '\r' : key, ...ev });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...ev });
  }
  await cdp.detach();
  await page.waitForFunction(() => performance.now() - window.__gp_keys > 150);
}

/** 클립보드 글이 `old`와 달라질 때까지 읽어요(복사는 비동기예요). 5초 안에 안 바뀌면 그대로 돌려줘요. */
async function clipAfter(page, old) {
  for (let i = 0; i < 50; i += 1) {
    const t = await page.evaluate(() => navigator.clipboard.readText());
    if (t !== old) return t;
    await page.waitForTimeout(100);
  }
  return old;
}

/** 다른 페이지의 끼워 넣기·CSP 위반이 없는지 보고 닫아요. */
async function closeChecked(context, page, name) {
  check((await page.evaluate(() => window.__gp_pwned)) === undefined, `${name}: 나쁜 글이 실행됐어요`);
  const csp = await page.evaluate(() => window.__gp_csp.length);
  check(csp === 0, `${name}: CSP 위반 ${csp}개`);
  await context.close();
}

/**
 * 붙여넣기 [미리 보기] → [넣기] 지킴(점검 UX-14 · CRITIC-3). box는 글 칸, apiPath는 붙여넣기 주소, text는 미리 보고
 * 넣을 글, other는 그 뒤 칸에 적는 다른 글이에요.
 *  ① 미리 본 뒤 칸을 고치면 옛 미리 보기와 [넣기]가 사라져요.
 *  ② [넣기]를 잇달아 두 번 눌러도 한 번만, 미리 본 글 그대로 보내요(그 사이 칸의 글이 달라졌어도).
 *  ③ 넣기 답을 기다리는 사이 [미리 보기]를 눌러도, 넣은 뒤 늦게 온 그 답이 빈 칸 아래에 다시 그려지지 않아요.
 * opts.between()은 [넣기]를 누른 뒤 화면이 묻는 것에 답해요. opts.answer가 있으면 넣기 요청을 서버에 보내지 않고
 * 그 답을 줘요(뒤 단계가 쓰는 값을 바꾸지 않게). 넣기가 끝나 칸이 비고, 늦은 미리 보기 답까지 온 뒤에 돌아와요.
 */
async function pasteGuard(page, box, apiPath, text, other, opts = {}) {
  const out = page.locator('.paste-result');
  const put = out.getByRole('button', { name: '넣기', exact: true });
  const preview = page.getByRole('button', { name: '미리 보기', exact: true });
  await box.fill(text);
  await preview.click();
  await put.waitFor();
  await box.fill(other);
  check((await out.evaluate(e => e.childNodes.length)) === 0, '미리 본 뒤 칸을 고쳤는데 옛 미리 보기와 [넣기]가 남아 있어요');
  await box.fill(text);
  await preview.click();
  await put.waitFor();
  // input 이벤트 없이 칸의 글만 바꿔요: 그래도 보내는 글은 미리 본 글이어야 해요.
  await box.evaluate((el, v) => { el.value = v; }, other);
  const sent = [];
  const running = [];
  let release;
  const held = new Promise(ok => { release = ok; });
  // ③에서 누른 [미리 보기]의 요청은 넣기가 끝날 때까지 붙잡아 둬요(late가 있을 때만).
  let late = null;
  let lateSeen = 0;
  const pattern = `**${apiPath}`;
  await page.route(pattern, route => {
    const one = (async () => {
      const body = route.request().postDataJSON();
      if (!body || body.apply !== true) {
        if (late) {
          lateSeen += 1;
          await late;
        }
        await route.fallback();
        return;
      }
      sent.push(body.text);
      await held;
      if (opts.answer) await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(opts.answer) });
      else await route.fallback();
    })();
    running.push(one);
    return one;
  });
  await put.evaluate(b => { b.click(); b.click(); });
  if (opts.between) await opts.between();
  const until = Date.now() + 10_000;
  while (!sent.length) {
    check(Date.now() < until, '[넣기]를 눌렀는데 아무것도 보내지 않았어요');
    await new Promise(ok => setTimeout(ok, 50));
  }
  // 두 번째 누름이 따로 보냈다면 이 사이에 와요.
  await new Promise(ok => setTimeout(ok, 300));
  // ③ 넣기 답을 붙잡아 둔 사이 [미리 보기]를 눌러요. 그 답은 넣기가 끝나 칸이 빈 뒤에 보내요.
  let releaseLate;
  late = new Promise(ok => { releaseLate = ok; });
  await preview.click();
  const untilLate = Date.now() + 10_000;
  while (!lateSeen) {
    check(Date.now() < untilLate, '넣는 사이 [미리 보기]를 눌렀는데 아무것도 보내지 않았어요');
    await new Promise(ok => setTimeout(ok, 50));
  }
  release();
  const untilEmpty = Date.now() + 10_000;
  while ((await box.inputValue()) !== '') {
    check(Date.now() < untilEmpty, '넣은 뒤 붙여넣기 칸이 비지 않았어요');
    await new Promise(ok => setTimeout(ok, 50));
  }
  const lateAnswer = page.waitForResponse(r => new URL(r.url()).pathname === apiPath);
  releaseLate();
  await lateAnswer;
  await Promise.all(running);
  await page.unroute(pattern);
  // 화면이 늦은 답을 받아 그릴 틈을 줘요.
  await new Promise(ok => setTimeout(ok, 200));
  check((await out.evaluate(e => e.childNodes.length)) === 0, '넣은 뒤 늦게 온 미리 보기 답이 빈 칸 아래에 다시 그려졌어요');
  check(sent.length === 1, `[넣기]를 두 번 누르니 ${sent.length}번 보냈어요`);
  check(sent[0] === text, '[넣기]가 미리 본 글이 아닌 글을 보냈어요');
}

/** PC_E2E_SHOTS(저장소 밖 폴더)가 있으면 그 폴더에 화면 사진을 남겨요(눈으로 배치를 보는 용도, 시험 판정에는 안 써요). */
const SHOTS = process.env.PC_E2E_SHOTS || null;
async function shot(page, name, width) {
  if (!SHOTS) return;
  const before = page.viewportSize();
  if (width) await page.setViewportSize({ width, height: 1000 });
  // 폭을 바꾸면 옆 메뉴가 0.15초 동안 숨어요. 움직임이 끝난 뒤 찍어요(반쯤 보이는 메뉴가 찍히지 않게).
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter(a => a.effect && a.effect.getTiming().iterations !== Infinity)
    .map(a => a.finished.catch(() => null))));
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
  if (width && before) await page.setViewportSize(before);
}

/** zip 한 개(저장 방식, 누르지 않음): parts는 [이름, 글] 줄들이에요. 폰클 들여오기 시험 파일용. */
function zipStored(parts) {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = buf => {
    let c = 0xffffffff;
    for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of parts) {
    const data = Buffer.from(text, 'utf8');
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

/** 지어낸 폰클 [엑셀다운로드] 파일: 탭 '재고(입출고)', 1번 줄 머리글, 칸은 모두 글(inlineStr). 값은 모두 지어낸 것이에요. */
const PK_HEAD = ['입고일', '현황', '일련번호', '종류', '모델명', '색상', '상태', '결제', '입고가', '입고처', '통신사', '출고처', '출고일',
  '판매일', '비고'];
function pkXlsx(rows) {
  const esc = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const line = (cells, r) => `<row r="${r}">${cells.map((v, i) =>
    `<c r="${String.fromCharCode(65 + i)}${r}" t="inlineStr"><is><t>${esc(v)}</t></is></c>`).join('')}</row>`;
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const sheet = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${main}"><sheetData>`
    + [PK_HEAD, ...rows].map((c, i) => line(c, i + 1)).join('') + '</sheetData></worksheet>';
  return zipStored([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${main}" xmlns:r="${rel}"><sheets>`
      + '<sheet name="재고(입출고)" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships '
      + 'xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" '
      + `Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
    ['xl/worksheets/sheet1.xml', sheet],
  ]);
}

/** 폰클 파일 한 줄(갤럭시, 출고): 번호 · 출고처 · 입고일. */
const pkRow = (number, store, inDate) =>
  [inDate, '출고', number, '휴대폰', 'SM-Z900N_256G', '블루', '정상', '여신', '880000', '가상거래처', 'SKT', store, inDate, '', ''];

/** 밝기 그림(pc/test/draw-barcode.mjs) → 사진 파일의 바이트(256색 BMP, 위에서 아래로). */
function bmp({ w, h, px }) {
  const wide = Math.ceil(w / 4) * 4;
  const out = Buffer.alloc(1078 + wide * h);
  out.write('BM');
  for (const [at, v] of [[2, out.length], [10, 1078], [14, 40], [18, w], [22, -h], [26, 0x80001]]) out.writeInt32LE(v, at);
  for (let i = 0; i < 256; i += 1) out.fill(i, 54 + i * 4, 57 + i * 4);
  for (let y = 0; y < h; y += 1) out.set(px.subarray(y * w, (y + 1) * w), 1078 + y * wide);
  return out;
}

/** 390px 검사 하나: 페이지가 가로로 밀리면 wide에, 본문에 'null'·'undefined'·'NaN' 글이 보이면 junk에 적어요. */
async function narrowCheck(page, name, wide, junk) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (over > 1) {
    await shot(page, `narrow-${name}`, 390);
    wide.push(`${name}(+${over}px)`);
  }
  const bad = await page.evaluate(() => {
    const text = (document.querySelector('section.view') || document.body).innerText;
    const m = text.match(/(^|[^A-Za-z])(null|undefined|NaN)(?![A-Za-z])/);
    return m ? m[2] : null;
  });
  if (bad) junk.push(`${name}(${bad})`);
}

async function main() {
  const server = startServer();
  let browser = null;
  let step = '시험 서버 켜기';
  try {
    const base = await server.ready();

    step = '1. 공개 주소와 시험 세상';
    await server.command('pc public_url');
    await server.command('seed pc_demo');

    step = '2. 브라우저';
    browser = await chromium.launch();
    const errors = [];
    // 2차 점검 고침(로그아웃 · 자동 로그아웃 · 화면 지우기 · 로그인 이름 칸): 틀려도 끝까지 가며 모아 두고 맨 끝(10)에서 한 번에 알려요.
    const fix2 = [];
    const check2 = (ok, why) => {
      if (!ok) fix2.push(`${step}: ${why}`);
    };
    // 2차 점검 MSEAMPC-4: 새 자료 한 판(LGUPLUS 공시 +100원)을 [다시 확인]으로 받아 [상담]을 다시 그려요(물음 창이 떠 있어도).
    // 다시 그린 머리(data-old 없음)가 보일 때까지 기다려요.
    const newDataNow = async p => {
      await p.evaluate(() => { document.querySelector('.cs-head').dataset.old = '1'; });
      await server.command('sales bump LGUPLUS 100');
      await p.locator('.cs-head').getByRole('button', { name: '다시 확인' }).dispatchEvent('click');
      await p.locator('.cs-head:not([data-old])').waitFor();
    };
    // [견적 복사](14)가 클립보드를 읽어 보게 권한을 줘요.
    const { page } = await openPage(browser, errors, c =>
      c.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base }));

    step = '3. 로그인(틀림 → 대기)';
    await page.goto(`${base}/pc`);
    await page.getByRole('button', { name: '개통실' }).click();
    await page.getByLabel('이름').fill('박시험');
    const pin = page.getByLabel('비밀번호(6자리)');
    await pin.fill('000000');
    await page.getByRole('button', { name: '로그인' }).click();
    await page.getByText('이름이나 비밀번호가 맞지 않아요').waitFor();
    check(await page.getByRole('button', { name: '로그인' }).isVisible(), '로그인 화면이 사라졌어요');
    check((await pin.inputValue()) === '', '틀린 뒤 비밀번호 칸이 비지 않았어요');
    // 점검 UX-10: 틀린 뒤 커서는 비밀번호 칸에 있어요(바로 다시 쳐요). 실패한 이름은 기억하지 않아요.
    check(await page.evaluate(() => document.activeElement && document.activeElement.id === 'login-pin'), '틀린 뒤 커서가 비밀번호 칸이 아니에요');
    check((await page.evaluate(() => localStorage.getItem('gp.pc.name.office'))) === null, '로그인에 실패한 이름을 기억했어요');
    await pin.fill('735190');
    await page.getByRole('button', { name: '로그인' }).click();
    await page.getByText('관리자 승인을 기다리고 있어요').waitFor();

    step = '4. 승인 → 화면 틀';
    const deviceId = await server.command('pc pending');
    await server.command(`device approve ${deviceId}`);
    // 개통실은 왼쪽 메뉴(nav.side)의 [오늘]로 열리고, [확인 대기] 옆 숫자 표시가 1이에요(화면 U1).
    await page.locator('nav.side a.on[data-tab="today"]').waitFor({ timeout: APPROVE_MS });
    await page.waitForFunction(() => document.title === '(1) 확인 대기', null, { timeout: APPROVE_MS });
    await page.waitForFunction(() => {
      const b = document.querySelector('nav.side a[data-tab="pending"] .badge');
      return b !== null && b.textContent === '1';
    }, null, { timeout: APPROVE_MS });
    check((await page.locator('nav.tabs').count()) === 0, '개통실 화면에 위 줄 탭(nav.tabs)이 있어요');

    step = '4-0. [오늘] 카드: 확인 대기 1묶음';
    await page.locator('a.today-card[data-card="pending"]').getByText('1묶음', { exact: true }).waitFor();
    check((await page.locator('a.today-card[data-card="pending"]').getAttribute('href')) === '#pending',
      '[오늘]의 확인 대기 카드가 [확인 대기]로 가지 않아요');
    check((await page.locator('a.today-card').count()) >= 4, '[오늘] 카드가 넷보다 적어요');

    step = '4-1. 알림 단계: 옮기는 중은 주의(노랑), 시계 틀림은 문제(빨강)';
    await server.command('mode moving on');
    await server.command('mode clock_wrong on');
    await page.reload();
    await page.locator('.notices .notice.warn').first().waitFor();
    await page.locator('.notices .notice.bad').first().waitFor();
    await server.command('mode moving off');
    await server.command('mode clock_wrong off');
    await page.reload();
    await page.locator('nav.side a.on[data-tab="today"]').waitFor();
    check((await page.locator('.notices .notice').count()) === 0, '알림을 끈 뒤에도 알림 줄이 남아요');
    // [오늘]의 확인 대기 카드를 눌러 [확인 대기]로 가요.
    await page.locator('a.today-card[data-card="pending"]').click();
    await page.waitForFunction(() => location.hash === '#pending');
    await page.locator('nav.side a.on[data-tab="pending"]').waitFor();

    step = '5. 묶음 보기의 나쁜 글';
    // 화면 U3: 목록 줄의 첫 칸은 묶음 링크예요.
    // 목록은 [확인 대기]로 간 뒤 서버에서 받아 와서 그려요: 왼쪽 메뉴가 바뀐 것만으로는 아직 줄이 없을 수 있어요(기계가 바쁠 때).
    await page.locator('table.list tbody tr').first().waitFor();
    {
      const link = page.locator('table.list tbody tr').first().locator('a.row-link');
      check((await link.count()) === 1 && ((await link.getAttribute('href')) || '').startsWith('#batch/'),
        '목록 줄에 묶음 링크가 없어요');
    }
    await page.getByText(BAD_SUPPLIER, { exact: true }).click();
    await page.locator('#b-note').waitFor();
    check((await page.locator('#b-note').inputValue()) === BAD_NOTE, '비고가 글자 그대로가 아니에요');
    await page.locator('.batch-meta').getByText(`3/4대 (${BAD_REASON})`).waitFor();
    await page.locator('tr', { hasText: '0000001' }).getByText(MODEL_TEXT, { exact: true }).waitFor();
    const confirm = page.getByRole('button', { name: '확인', exact: true });
    check(await confirm.isDisabled(), '[확인]이 눌려요');
    await page.locator('ul.blocked').getByText('모델 이름을 붙여 주세요', { exact: true }).waitFor();
    // 화면 U3: 늘 위에 붙는 작업 줄에 [확인]·막힘·요약이 있어요.
    const batchBar = page.locator('.batch-bar');
    check((await batchBar.evaluate(e => getComputedStyle(e).position)) === 'sticky', '작업 줄이 위에 붙지 않아요');
    check((await batchBar.getByRole('button', { name: '확인', exact: true }).count()) === 1, '작업 줄에 [확인]이 없어요');
    check((await batchBar.locator('ul.blocked').count()) === 1, '작업 줄에 막힘 목록이 없어요');
    await batchBar.locator('.bar-models', { hasText: `${MODEL_TEXT} 2대` }).waitFor();
    await batchBar.locator('.bar-models', { hasText: '이름 없음 1대' }).waitFor();
    await batchBar.locator('.bar-carriers', { hasText: 'SKT 3대' }).waitFor();
    await batchBar.locator('.bar-cost', { hasText: '확인하면 출고가 2' }).waitFor();
    {
      const one = await page.locator('tr', { hasText: '0000001' }).getAttribute('data-unit');
      const two = await page.locator('tr', { hasText: '0000002' }).getAttribute('data-unit');
      const hint = await page.locator(`#u${one}-cost`).getAttribute('placeholder');
      check(hint === '확인하면 319,000원', `0000001 입고가 안내가 '${hint}'예요`);
      // 안내 글이 칸 안에 다 보이고(백만 원이 넘어도), 넓힌 칸 때문에 표가 옆으로 밀리지 않아요(최종 점검 HANDOFFICE-8).
      const fit = await page.locator(`#u${one}-cost`).evaluate(e => {
        const st = getComputedStyle(e);
        const pen = document.createElement('canvas').getContext('2d');
        pen.font = st.font;
        const side = k => parseFloat(st[`border${k}Width`]) + parseFloat(st[`padding${k}`]);
        const room = e.offsetWidth - side('Left') - side('Right');
        const wrap = e.closest('.scroll');
        return {
          cut: ['확인하면 319,000원', '확인하면 1,319,000원'].filter(t => pen.measureText(t).width > room),
          slides: wrap.scrollWidth > wrap.clientWidth,
        };
      });
      check(fit.cut.length === 0, `입고가 안내가 칸에서 잘려요(${fit.cut.join(' · ')})`);
      check(!fit.slides, '묶음의 폰 표가 옆으로 밀려요');
      check(await page.locator(`#u${two}-cost`).evaluate(e => e.classList.contains('need')),
        '이름 없는 0000002 입고가 칸이 채울 칸 표시가 아니에요');
    }

    step = '6. [빼기]';
    await page.locator('tr', { hasText: '0000003' }).getByRole('button', { name: '빼기' }).click();
    const ask = page.locator('dialog[open]');
    // 화면 U3: 자주 쓰는 사유 단추 넷, 누르면 칸만 채워요.
    const chips = ask.locator('.ask-choices button');
    check((await chips.count()) === 4, `빼기 사유 단추가 ${await chips.count()}개예요`);
    await chips.first().click();
    check((await ask.getByLabel('빼는 까닭').inputValue()) === '중복으로 찍음', '사유 단추가 칸을 채우지 않아요');
    check((await ask.count()) === 1, '사유 단추를 누르자 대화 상자가 닫혔어요');
    await ask.getByLabel('빼는 까닭').fill(BAD_REASON);
    await ask.getByRole('button', { name: '확인', exact: true }).click();
    await page.locator('ul.events').getByText(`빼기: ${BAD_REASON}`).first().waitFor();

    step = '7. [이름 붙이기]';
    await page.locator('tr', { hasText: '0000002' }).getByRole('button', { name: '이름 붙이기' }).click();
    const naming = page.locator('dialog.naming');
    await naming.getByText(APP_MODEL_TEXT, { exact: true }).waitFor();
    // 붙여넣기 입고 PS3: 열자마자 글과 이름의 일부(b) · 용량 · 색이 같은 모델이 맨 위에 단추로 나와요. 여기서는 찾아서 골라요.
    await naming.locator('.naming-similar').getByRole('button', { name: MODEL_TEXT, exact: true }).waitFor();
    await naming.getByLabel('찾기').fill('A175');
    await naming.getByRole('button', { name: '찾기', exact: true }).click();
    await naming.getByRole('button', { name: '고르기' }).first().waitFor();
    check((await naming.getByRole('button', { name: '고르기' }).count()) === 1, '[찾기] 뒤 고르기가 하나가 아니에요');
    await naming.getByRole('button', { name: '고르기' }).click();
    await page.getByText('1대에 이름을 붙였어요', { exact: true }).waitFor();

    step = '7-1. 모델별 입고가: 한 칸을 먼저 넣은 뒤 [출고가로] · [넣기]는 남은 빈 칸만';
    {
      const box = page.locator('section.model-costs');
      await box.locator('.mc-row', { hasText: `${MODEL_TEXT} · 2대 · 빈 2` }).waitFor();
      const one = await page.locator('tr', { hasText: '0000001' }).getAttribute('data-unit');
      const two = await page.locator('tr', { hasText: '0000002' }).getAttribute('data-unit');
      // 상자 칸에 적어 둔 값은 상자를 다시 그려도 남아요(점검: 다른 칸·[넣기] 뒤 다시 그려도 지워지지 않게).
      await page.locator('#mc-0').fill('111000');
      // 다른 PC가 먼저 넣은 것처럼 한 칸을 넣어요. 상자는 '빈 1'로 다시 그려져요.
      await page.locator(`#u${one}-cost`).fill('290000');
      await page.keyboard.press('Tab');
      await box.locator('.mc-row', { hasText: `${MODEL_TEXT} · 2대 · 빈 1` }).waitFor();
      check((await page.locator('#mc-0').inputValue()) === '111000',
        `상자를 다시 그리자 적어 둔 입고가가 '${await page.locator('#mc-0').inputValue()}'가 됐어요`);
      await shot(page, 'batch-model-costs');
      await shot(page, 'batch-model-costs-390', 390);
      await box.getByRole('button', { name: '출고가로', exact: true }).click();
      check((await page.locator('#mc-0').inputValue()) === '319000', '[출고가로]가 칸을 출고가로 채우지 않아요');
      // 점검 SRVREST-4: 0원은 넣기 전에 물어요. [아니요]면 아무것도 넣지 않아요.
      await page.locator('#mc-0').fill('0');
      await box.getByRole('button', { name: '넣기', exact: true }).click();
      const zeroAsk = page.locator('dialog[open]');
      await zeroAsk.getByText('1대에 입고가 0원을 넣을까요? (출고가 319,000원)', { exact: true }).waitFor();
      await zeroAsk.getByRole('button', { name: '아니요', exact: true }).click();
      await zeroAsk.waitFor({ state: 'detached' });
      check((await page.locator(`#u${two}-cost`).inputValue()) === '', '[아니요] 뒤에도 0원이 들어갔어요');
      // 폰 한 대의 칸도 물어요(셋째 점검 PASTEOFFICE-3: 95만을 95로 친 값이 말없이 들어갔어요). [아니요]면 앞의 값으로 돌아간 그 칸이에요.
      const costs = [];
      const onCost = r => { if (r.method() === 'PATCH') costs.push(r.postDataJSON()); };
      page.on('request', onCost);
      await page.locator(`#u${one}-cost`).click();
      await page.keyboard.press('Control+A');
      await page.keyboard.type('95');
      await page.keyboard.press('Enter');
      await zeroAsk.getByText('1대에 입고가 95원을 넣을까요? (출고가 319,000원)', { exact: true }).waitFor();
      await zeroAsk.getByRole('button', { name: '아니요', exact: true }).click();
      await zeroAsk.waitFor({ state: 'detached' });
      const back = await page.evaluate(() => [document.activeElement.id, document.activeElement.value]);
      check(JSON.stringify(back) === JSON.stringify([`u${one}-cost`, '290000']), `[아니요] 뒤 입고가 칸이 앞의 값으로 돌아가지 않았어요(${back})`);
      check(costs.length === 0, `[아니요]인데 입고가를 보냈어요(${JSON.stringify(costs)})`);
      page.off('request', onCost);
      // 적고 아직 [넣기]를 안 한 값이 있으면 [확인]이 먼저 물어요(안 물으면 이 거래처는 출고가가 조용히 들어가요, 최종 점검 PCSTOCK-2).
      await page.locator('#mc-0').fill('300000');
      const posts = [];
      const onPost = r => { if (r.method() === 'POST') posts.push([new URL(r.url()).pathname.replace(/^.*\//, ''), r.postDataJSON()]); };
      page.on('request', onPost);
      await page.locator('.batch-bar').getByRole('button', { name: '확인', exact: true }).click();
      const leftAsk = page.locator('dialog[open]');
      await leftAsk.getByText('모델별 입고가에 적은 값을 아직 안 넣었어요. 그대로 확인할까요?', { exact: true }).waitFor();
      await leftAsk.getByRole('button', { name: '아니요', exact: true }).click();
      await leftAsk.waitFor({ state: 'detached' });
      await page.getByRole('heading', { name: '묶음 · 확인 대기', exact: true }).waitFor();
      check(posts.length === 0, `[아니요] 뒤에도 요청을 보냈어요(${JSON.stringify(posts)})`);
      check((await page.locator('#mc-0').inputValue()) === '300000', '[아니요] 뒤 적어 둔 입고가가 사라졌어요');
      // [원가 대기]처럼 Enter가 [넣기]예요. 넣고 나면 [확인]은 묻지 않아요(8번 걸음). 화면이 본 모델도 같이 보내요(최종 점검 RACE-2).
      const model = Number(await page.locator('#mc-0').getAttribute('data-model'));
      await page.locator('#mc-0').press('Enter');
      await page.getByText('1대에 넣었어요', { exact: true }).waitFor();
      check(JSON.stringify(posts) === JSON.stringify([['apply', { unit_ids: [Number(two)], cost: 300000, model_id: model }]]),
        `Enter가 [넣기]를 한 번 하지 않았어요(${JSON.stringify(posts)})`);
      page.off('request', onPost);
      await page.waitForFunction(id => {
        const el = document.getElementById(`u${id}-cost`);
        return el !== null && el.value === '300000';
      }, two);
      check((await page.locator(`#u${one}-cost`).inputValue()) === '290000', '[넣기]가 먼저 넣은 칸을 바꿨어요');
    }

    step = '7-2. [이름 바꾸기]: 제목 · 지금 모델명으로 열자마자 찾기';
    await page.locator('tr', { hasText: '0000001' }).getByRole('button', { name: '이름 바꾸기', exact: true }).click();
    {
      const dlg = page.locator('dialog.naming');
      await dlg.locator('h2', { hasText: '이름 바꾸기 · 0000001' }).waitFor();
      await dlg.getByRole('button', { name: '고르기' }).first().waitFor();
      // 앱이 읽은 이름이 없는 폰이에요. 창에 'null' 글이 보이면 안 돼요(점검).
      const dlgText = await dlg.innerText();
      check(!/(^|[^A-Za-z])null(?![A-Za-z])/.test(dlgText), "이름 바꾸기 창에 'null' 글이 보여요");
      await dlg.getByRole('button', { name: '닫기', exact: true }).click();
      await dlg.waitFor({ state: 'detached' });
    }

    step = '8. [확인]';
    await page.waitForFunction(() => {
      const b = [...document.querySelectorAll('#app button')].find(x => x.textContent === '확인');
      return b !== undefined && !b.disabled;
    });
    await page.getByRole('button', { name: '확인', exact: true }).click();
    await page.getByText('확인했어요. 재고 2대, 원가 대기 0대', { exact: true }).waitFor();

    step = '8-1. batch_tab_through_costs: 입고가를 쓰고 Tab, 다음 줄도 쓰고 Tab';
    await page.getByRole('heading', { name: '묶음 · 확인', exact: true }).waitFor();
    const batchId = decodeURIComponent(new URL(page.url()).hash.slice('#batch/'.length));
    const id1 = await page.locator('tr', { hasText: '0000001' }).getAttribute('data-unit');
    const id2 = await page.locator('tr', { hasText: '0000002' }).getAttribute('data-unit');
    // 1번 줄의 저장 답을 붙잡아 두고, 2번 줄에 쓰는 동안 답이 오게 해요.
    let answer1;
    const held = new Promise(resolve => { answer1 = resolve; });
    const unitPath = id => `/pc/api/units/${id}`;
    await page.route(`**${unitPath(id1)}`, async route => {
      if (route.request().method() === 'PATCH') await held;
      await route.continue();
    });
    const isPatch = id => r => r.request().method() === 'PATCH' && new URL(r.url()).pathname === unitPath(id);
    const sent1 = page.waitForRequest(r => r.method() === 'PATCH' && new URL(r.url()).pathname === unitPath(id1));
    await page.locator(`#u${id1}-cost`).fill('250000');
    await page.keyboard.press('Tab');
    await sent1;
    await page.locator(`#u${id2}-cost`).fill('260000');
    await page.evaluate(id => { document.getElementById(`u${id}-cost`).__gp_old = true; }, id1);
    const saved1 = page.waitForResponse(isPatch(id1));
    answer1();
    check((await saved1).status() === 200, '1번 줄 입고가를 저장하지 못했어요');
    // 1번 줄의 칸이 답으로 다시 그려질 때까지 기다려요.
    await page.waitForFunction(id => {
      const el = document.getElementById(`u${id}-cost`);
      return el !== null && el.__gp_old !== true;
    }, id1);
    const focus = await page.evaluate(() => ({ id: document.activeElement.id, value: document.activeElement.value }));
    check(focus.id === `u${id2}-cost` && focus.value === '260000',
      `1번 줄이 저장된 뒤 2번 줄 칸이 커서나 쓴 글을 잃었어요(${focus.id || '없음'})`);
    const saved2 = page.waitForResponse(isPatch(id2));
    await page.keyboard.press('Tab');
    check((await saved2).status() === 200, '2번 줄 입고가를 저장하지 못했어요');
    await page.unroute(`**${unitPath(id1)}`);
    const costs = await page.evaluate(async id => {
      const r = await fetch(`/pc/api/batches/${encodeURIComponent(id)}`, { cache: 'no-store' });
      return (await r.json()).units.map(u => [String(u.unit_id), u.cost]);
    }, batchId);
    const costOf = id => (costs.find(([u]) => u === id) || [])[1];
    check(costOf(id1) === 250000 && costOf(id2) === 260000,
      `묶음의 입고가가 ${costOf(id1)} · ${costOf(id2)}예요(250000 · 260000이어야 해요)`);
    // 화면 U3: 입고가 칸은 Enter·↓로 다음 줄, ↑로 윗줄이에요.
    await page.locator(`#u${id1}-cost`).focus();
    await page.keyboard.press('Enter');
    check((await page.evaluate(() => document.activeElement.id)) === `u${id2}-cost`, 'Enter가 다음 줄 입고가로 가지 않아요');
    await page.keyboard.press('ArrowUp');
    check((await page.evaluate(() => document.activeElement.id)) === `u${id1}-cost`, '↑가 윗줄 입고가로 가지 않아요');
    // 1280×720에서 맨 아래로 내려도 작업 줄의 [확인]이 보여요.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    {
      const box = await page.locator('.batch-bar').getByRole('button', { name: '확인', exact: true }).boundingBox();
      const vh = page.viewportSize().height;
      check(box !== null && box.y >= 0 && box.y + box.height <= vh, '맨 아래로 내리면 [확인]이 안 보여요');
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    // 화면 U3: [표 복사]는 살아 있는 폰 줄마다 '번호⇥모델명⇥색상⇥통신사⇥입고가⇥결제'예요.
    {
      const before = await page.evaluate(() => navigator.clipboard.readText());
      await page.locator('.batch-actions').getByRole('button', { name: '표 복사', exact: true }).click();
      const table = await clipAfter(page, before);
      const lines = table.split('\n');
      check(lines.length === 2 && lines[0].startsWith('0000001\tSM-A175N_128G\t그레이\tSKT\t250000\t'),
        `[표 복사] 글이 달라요(${lines.length}줄)`);
    }
    // 화면 U3: 폰클 넣음 표시.
    await page.getByRole('button', { name: '폰클에 넣었어요', exact: true }).click();
    {
      const pk = page.locator('.pk-done');
      await pk.waitFor();
      check((await pk.innerText()).startsWith('폰클 넣음 · '), '폰클 넣음 표시 글이 달라요');
    }
    await page.locator('ul.events').getByText('폰클에 넣음').first().waitFor();

    step = '8-1b. 묶음을 다시 그리는 답이 와도 치던 칸은 그대로: 잘린 값이 저장되거나 글자가 사라지지 않아요';
    {
      // 최종 점검 HANDOFFICE-1 · PCSTOCK-1: 송장 답이 오며 화면을 다시 그리면 치다 만 입고가('310')가 저장되고 나머지 글자는 사라졌어요.
      const batchPath = `/pc/api/batches/${encodeURIComponent(batchId)}`;
      const patches = [];
      const onRequest = r => {
        if (r.method() !== 'PATCH') return;
        const { was, ...body } = r.postDataJSON(); // 입고가와 같이 보내는 '치기 전에 보이던 값'은 빼고 견줘요(⑩에서 봐요).
        patches.push([new URL(r.url()).pathname, body]);
      };
      page.on('request', onRequest);
      const sentTo = p => patches.filter(([at]) => at === p).map(([, body]) => body);
      /** 그 주소의 요청을 붙잡아 둬요. 돌려주는 함수를 부르면 놓아 주고, 화면이 그 답으로 다시 그려질 때까지 기다려요. */
      const hold = async (method, pathname) => {
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        const pattern = `**${pathname}`;
        const handler = async route => {
          if (route.request().method() === method) await gate;
          await route.continue();
        };
        await page.route(pattern, handler);
        return async () => {
          await page.evaluate(() => { document.querySelector('.batch-bar').__gp_old = true; });
          release();
          await page.waitForFunction(() => {
            const bar = document.querySelector('.batch-bar');
            return bar !== null && bar.__gp_old !== true;
          });
          await page.unroute(pattern, handler);
        };
      };
      /** 칸을 눌러 있던 글을 모두 고른 뒤 쳐요(사람처럼 한 글자씩). 긴 금액은 사람 손 빠르기로: 한꺼번에 치면 찍개로 찍은 번호로 봐요(PX-1). */
      const typeInto = async (id, text) => {
        await page.locator(`#${id}`).click();
        await page.keyboard.press('Control+A');
        await page.keyboard.type(text, { delay: text.length < 7 ? 0 : 120 });
      };
      /** 치던 칸이 커서를 그대로 갖고 있는지 본 뒤, 마저 치고 Tab으로 나가요. 그 답까지 기다려요. */
      const finish = async (id, rest, pathname, why) => {
        const now = await page.evaluate(() => document.activeElement.id);
        check(now === id, `${why}: 치던 칸이 커서를 잃었어요(지금 '${now || '없음'}')`);
        const saved = page.waitForResponse(r => r.request().method() === 'PATCH' && new URL(r.url()).pathname === pathname);
        await page.keyboard.type(rest);
        await page.keyboard.press('Tab');
        check((await saved).status() === 200, `${why}: 저장하지 못했어요`);
      };
      /** 출고가와 너무 다른 입고가를 물으면 '예'예요. 대답하기 전에는 보내지 않아요(셋째 점검 PASTEOFFICE-3). */
      const sayYes = async (cost, pathname) => {
        const box = page.locator('dialog[open]');
        await box.getByText(`1대에 입고가 ${cost}원을 넣을까요? (출고가 319,000원)`, { exact: true }).waitFor();
        check(sentTo(pathname).length === 0, '대답하기 전에 입고가를 보냈어요');
        await box.getByRole('button', { name: '예', exact: true }).click();
        await box.waitFor({ state: 'detached' });
      };
      const batchNow = () => page.evaluate(async p => (await fetch(p, { cache: 'no-store' })).json(), batchPath);
      const costNow = async id => (await batchNow()).units.find(u => String(u.unit_id) === id).cost;

      // ① 송장을 고치고 바로 입고가 칸으로 가서 쳐요. 송장의 답은 치는 도중에 와요.
      let go = await hold('PATCH', batchPath);
      await page.locator('#b-tracking').fill('T-100');
      await typeInto(`u${id1}-cost`, '310');
      await go();
      check((await page.locator('#b-tracking').inputValue()) === 'T-100', '송장이 새 값으로 그려지지 않았어요');
      await finish(`u${id1}-cost`, '000', unitPath(id1), '송장 뒤 입고가');
      check(JSON.stringify(sentTo(unitPath(id1))) === JSON.stringify([{ cost: 310000 }]),
        `입고가를 한 번에 다 친 값으로 보내지 않았어요(${JSON.stringify(sentTo(unitPath(id1)))})`);
      check((await costNow(id1)) === 310000, '송장 뒤에 친 입고가가 서버에 다 들어가지 않았어요');

      // ② 송장을 고치고 바로 묶음 비고를 쳐요(같은 머리 안의 칸).
      patches.length = 0;
      go = await hold('PATCH', batchPath);
      await page.locator('#b-tracking').fill('T-101');
      await typeInto('b-note', '상자');
      await go();
      await finish('b-note', ' 두 개', batchPath, '송장 뒤 묶음 비고');
      check(JSON.stringify(sentTo(batchPath)) === JSON.stringify([{ tracking_no: 'T-101' }, { note: '상자 두 개' }]),
        `묶음 비고를 한 번에 다 친 글로 보내지 않았어요(${JSON.stringify(sentTo(batchPath))})`);
      check((await batchNow()).note === '상자 두 개', '송장 뒤에 친 묶음 비고가 서버에 다 들어가지 않았어요');

      // ②-1 빈칸으로 끝난 글을 Enter로 보내요(앞뒤 빈칸은 떼고 저장해요). 답이 온 뒤 이어 친 글이 저장된 앞 글을 지우지 않아요.
      for (const [id, key, text, rest] of [['b-note', 'note', '상자 ', '세 개'], ['b-tracking', 'tracking_no', 'T-102 ', '9']]) {
        patches.length = 0;
        go = await hold('PATCH', batchPath);
        await typeInto(id, text);
        await page.keyboard.press('Enter');
        await go();
        await finish(id, rest, batchPath, '빈칸으로 끝난 글을 보낸 뒤');
        check(JSON.stringify(sentTo(batchPath)) === JSON.stringify([{ [key]: text.trim() }, { [key]: text + rest }]),
          `이어 친 글이 저장된 앞 글을 지웠어요(${JSON.stringify(sentTo(batchPath))})`);
        check((await batchNow())[key] === text + rest, '빈칸 뒤에 이어 친 글이 서버에 다 들어가지 않았어요');
      }

      // ③ 1번 줄에 너무 큰 값을 넣고 Enter, 2번 줄을 치는 사이 거절 답이 와요. 1번 줄은 저장된 값으로 돌아가요. 물음에 '예'라고 하면 커서는
      // Enter로 가려던 2번 줄에 있어요.
      patches.length = 0;
      go = await hold('PATCH', unitPath(id1));
      await typeInto(`u${id1}-cost`, '3100000000');
      await page.keyboard.press('Enter');
      await sayYes('3,100,000,000', unitPath(id1));
      await page.keyboard.type('320');
      await go();
      await finish(`u${id2}-cost`, '000', unitPath(id2), '윗줄이 거절된 뒤 입고가');
      check(JSON.stringify(sentTo(unitPath(id2))) === JSON.stringify([{ cost: 320000 }]),
        `2번 줄 입고가를 한 번에 다 친 값으로 보내지 않았어요(${JSON.stringify(sentTo(unitPath(id2)))})`);
      check((await page.locator(`#u${id1}-cost`).inputValue()) === '310000',
        `거절된 1번 줄이 저장된 값으로 돌아가지 않았어요(${await page.locator(`#u${id1}-cost`).inputValue()})`);

      // ④ 맨 아랫줄에서 Enter로 보낸 값이 거절되면 커서가 그 칸에 있어도 저장된 값으로 돌아가요.
      patches.length = 0;
      go = await hold('PATCH', unitPath(id2));
      await typeInto(`u${id2}-cost`, '3200000000');
      await page.keyboard.press('Enter');
      await sayYes('3,200,000,000', unitPath(id2));
      await go();
      check((await page.locator(`#u${id2}-cost`).inputValue()) === '320000',
        `거절된 맨 아랫줄이 저장된 값으로 돌아가지 않았어요(${await page.locator(`#u${id2}-cost`).inputValue()})`);

      // ⑤ 이름을 붙인 뒤 묶음을 다시 읽는 사이 다른 줄 입고가를 쳐요.
      patches.length = 0;
      await page.locator(`tr[data-unit="${id1}"]`).getByRole('button', { name: '이름 바꾸기', exact: true }).click();
      const dlg = page.locator('dialog.naming');
      await dlg.getByRole('button', { name: '고르기' }).first().waitFor();
      go = await hold('GET', batchPath);
      await dlg.getByRole('button', { name: '고르기' }).first().click();
      await dlg.waitFor({ state: 'detached' });
      await typeInto(`u${id2}-cost`, '330');
      await page.evaluate(id => { document.querySelector(`tr[data-unit="${id}"]`).__gp_old = true; }, id1);
      await go();
      await finish(`u${id2}-cost`, '000', unitPath(id2), '이름을 붙인 뒤 입고가');
      check(JSON.stringify(sentTo(unitPath(id2))) === JSON.stringify([{ cost: 330000 }]),
        `이름을 붙인 뒤 입고가를 한 번에 다 친 값으로 보내지 않았어요(${JSON.stringify(sentTo(unitPath(id2)))})`);
      check((await costNow(id2)) === 330000, '이름을 붙인 뒤에 친 입고가가 서버에 다 들어가지 않았어요');
      check(await page.evaluate(id => document.querySelector(`tr[data-unit="${id}"]`).__gp_old !== true, id1),
        '이름을 붙인 줄이 다시 그려지지 않았어요');
      await page.locator(`tr[data-unit="${id1}"]`).getByText(MODEL_TEXT, { exact: true }).waitFor();

      // ⑥ 모델별 입고가 [넣기]의 답을 기다리며 다른 줄 입고가를 쳐요. 모델 두 줄에 입고가가 빈 묶음처럼 보이게 답만 바꿔요
      // (진짜 폰은 입고가가 있어서 서버의 [넣기]는 건너뛰기만 해요).
      let seen = b => {
        for (const u of b.units) u.cost = null;
        const other = b.units.find(u => String(u.unit_id) === id2);
        other.model = { ...other.model, model_id: 990001, model_name: 'GP-T002N' };
      };
      const onBatch = async route => {
        if (route.request().method() !== 'GET') return route.fallback();
        const response = await route.fetch();
        const json = await response.json();
        seen(json);
        return swap(route, { response, json });
      };
      await page.route(`**${batchPath}`, onBatch);
      // 화면에만 빈칸이라 보이던 값(was)이 진짜 폰과 달라요. 서버가 '그사이 바뀌었다'고 하지 않게 빼고 보내요.
      const noWas = route => {
        const { was, ...body } = route.request().postDataJSON();
        return route.continue({ postData: JSON.stringify(body) });
      };
      await page.route(`**${unitPath(id2)}`, noWas);
      const applyPath = '/pc/api/cost-wait/apply';
      patches.length = 0;
      await page.reload();
      await page.locator('#mc-1').waitFor();
      go = await hold('POST', applyPath);
      await typeInto('mc-0', '300000');
      await page.keyboard.press('Enter');
      await typeInto(`u${id2}-cost`, '340');
      await go();
      await finish(`u${id2}-cost`, '000', unitPath(id2), '[넣기]의 답이 온 뒤 입고가');
      check(JSON.stringify(sentTo(unitPath(id2))) === JSON.stringify([{ cost: 340000 }]),
        `[넣기]의 답이 온 뒤 입고가를 한 번에 다 친 값으로 보내지 않았어요(${JSON.stringify(sentTo(unitPath(id2)))})`);
      await page.unroute(`**${unitPath(id2)}`, noWas);
      // 답이 오기 전에 같은 칸을 고쳐 치면 나머지 글자도 그 칸에 들어가요. 고쳐 치지 않았으면 다음 모델 칸으로 가요(PCSTOCK-2).
      await page.reload();
      await page.locator('#mc-1').waitFor();
      go = await hold('POST', applyPath);
      await typeInto('mc-0', '300000');
      await page.keyboard.press('Enter');
      await typeInto('mc-0', '29');
      await go();
      await page.keyboard.type('0000');
      const modelCosts = await page.locator('.model-costs input.money').evaluateAll(els => els.map(e => e.value));
      check(JSON.stringify(modelCosts) === JSON.stringify(['290000', '']),
        `고쳐 치던 모델별 입고가가 다음 모델 칸으로 넘어갔어요(${JSON.stringify(modelCosts)})`);
      // 적고 아직 안 넣었으면 메뉴를 눌러도 먼저 물어요. '아니요'면 적은 값과 화면이 그대로예요(설치 전 점검 SEAMPC-9).
      await page.getByRole('link', { name: '확인 대기', exact: true }).click();
      const leave = page.locator('dialog[open]');
      await leave.getByText('저장 안 한 줄 1개의 고친 값이 사라져요. 계속할까요?', { exact: true }).waitFor({ timeout: 5_000 });
      await leave.getByRole('button', { name: '아니요', exact: true }).click();
      await leave.waitFor({ state: 'detached' });
      check((await page.locator('#mc-0').inputValue()) === '290000', "메뉴 물음에 '아니요' 뒤 적어 둔 모델별 입고가가 사라졌어요");
      await page.locator('#mc-0').click();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.activeElement.id === 'mc-1');

      // ⑦ [확인] 뒤 [다음 묶음]을 찾는 답이 늦게 와도 치던 칸에서 커서를 빼앗지 않아요. [확인]은 서버에 보내지 않고 답만 줘요.
      // 폰클에 넣은 뒤 다시 확인한 묶음이라, 늘 보이는 작업 줄이 그렇다고 알려요(SRVOFFICE-2).
      let confirmed = false;
      let showNext;
      const nextGate = new Promise(resolve => { showNext = resolve; });
      seen = b => {
        if (confirmed) b.confirmed = { ...b.confirmed, at: b.pk_done_at + 60_000 };
        else Object.assign(b, { state: 'pending', confirm_blockers: [] });
      };
      const onConfirm = route => {
        confirmed = true;
        return route.fulfill({ json: { state: 'confirmed', stock_count: 2, sold_count: 0, cost_wait_count: 0 } });
      };
      const onList = async route => {
        if (!confirmed) return route.fallback();
        await nextGate;
        return route.fulfill({ json: { batches: [{ batch_id: 'b-next', registered_at: 0, mine: false }] } });
      };
      const listUrl = /\/pc\/api\/batches\?state=pending$/;
      await page.route(`**${batchPath}/confirm`, onConfirm);
      await page.route(listUrl, onList);
      patches.length = 0;
      await page.reload();
      await page.locator('.batch-bar').getByRole('button', { name: '확인', exact: true }).click();
      const again = page.locator('.batch-bar .notice');
      await again.waitFor();
      check((await again.innerText()).startsWith('폰클에 넣은 뒤에 다시 확인한 묶음이에요'), `작업 줄의 글이 달라요(${await again.innerText()})`);
      check(await again.evaluate(e => {
        const r = e.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= window.innerHeight;
      }), '다시 확인한 묶음이라는 알림이 화면 밖이에요');
      await typeInto(`u${id2}-cost`, '350');
      showNext();
      await page.locator('.next-slot .next-batch').waitFor();
      await finish(`u${id2}-cost`, '000', unitPath(id2), '[다음 묶음]이 나온 뒤 입고가');
      check(JSON.stringify(sentTo(unitPath(id2))) === JSON.stringify([{ cost: 350000 }]),
        `[다음 묶음]이 나온 뒤 입고가를 한 번에 다 친 값으로 보내지 않았어요(${JSON.stringify(sentTo(unitPath(id2)))})`);
      await page.unroute(listUrl, onList);
      await page.unroute(`**${batchPath}/confirm`, onConfirm);
      await page.unroute(`**${batchPath}`, onBatch);
      await page.reload();
      await page.locator('.batch-bar').getByText('이미 확인한 묶음이에요', { exact: true }).waitFor();

      // ⑧ 송장의 답이 오기 전에 고른 [통신사 한꺼번에]와 끈 '모름만'도 그대로예요(설치 전 점검 LEFT-3: 처음 값으로 돌아가 엉뚱한 통신사를
      // 넣을 수 있었어요).
      const bulkSel = page.locator('#b-bulk-carrier');
      const bulkOnly = page.locator('#b-bulk-only');
      const otherCarrier = await bulkSel.evaluate(s => [...s.options].map(o => o.value).find(v => v !== s.value));
      go = await hold('PATCH', batchPath);
      await page.locator('#b-tracking').fill('T-103');
      await page.keyboard.press('Tab');
      await bulkSel.selectOption(otherCarrier);
      await bulkOnly.uncheck();
      await go();
      check((await bulkSel.inputValue()) === otherCarrier, `송장의 답이 오자 고른 통신사가 '${await bulkSel.inputValue()}'(으)로 돌아갔어요`);
      check(!(await bulkOnly.isChecked()), "송장의 답이 오자 끈 '모름만'이 다시 켜졌어요");

      // ⑨ 저장하는 순간 줄이 끊겨 다시 읽기도 안 되면, 안 들어간 입고가는 저장된 값으로 돌아가고 다음 줄에 치던 글은 그대로예요. 줄이
      // 이어진 뒤 같은 값을 다시 치면 보내요(설치 전 점검 SEAMPC-1: 저장된 것처럼 남고 다시 쳐도 안 보내서, [확인]이 출고가를 넣었어요).
      patches.length = 0;
      const kept = String(await costNow(id1));
      let cutNow;
      const cutGate = new Promise(resolve => { cutNow = resolve; });
      const cut = async route => {
        await cutGate;
        await route.abort();
      };
      await page.route(`**${unitPath(id1)}`, cut);
      await page.route(`**${batchPath}`, cut);
      await typeInto(`u${id1}-cost`, '270000');
      await page.keyboard.press('Enter');
      await page.keyboard.type('280');
      cutNow();
      await page.waitForFunction(([id, value]) => document.getElementById(id).value === value, [`u${id1}-cost`, kept]);
      await page.unroute(`**${batchPath}`, cut);
      await page.unroute(`**${unitPath(id1)}`, cut);
      await finish(`u${id2}-cost`, '000', unitPath(id2), '윗줄이 끊긴 뒤 입고가');
      check(JSON.stringify(sentTo(unitPath(id2))) === JSON.stringify([{ cost: 280000 }]),
        `윗줄이 끊긴 뒤 입고가를 한 번에 다 친 값으로 보내지 않았어요(${JSON.stringify(sentTo(unitPath(id2)))})`);
      await typeInto(`u${id1}-cost`, '270000');
      await finish(`u${id1}-cost`, '', unitPath(id1), '이어진 뒤 다시 친 입고가');
      check((await costNow(id1)) === 270000, '이어진 뒤 다시 친 입고가가 서버에 들어가지 않았어요');

      // ⑨-1 Enter로 보내고 ↑로 그 칸에 돌아와 있을 때 끊겨도 저장된 값으로 돌아가고, 같은 값을 다시 치면 보내요(설치 전 점검 SEAMPC-1 다시 검토:
      // 커서가 있는 칸은 '치던 칸'으로 보고 안 들어간 값을 남겼어요).
      let cutBack;
      const cutBackGate = new Promise(resolve => { cutBack = resolve; });
      const cutAgain = async route => {
        await cutBackGate;
        await route.abort();
      };
      await page.route(`**${unitPath(id1)}`, cutAgain);
      await page.route(`**${batchPath}`, cutAgain);
      await typeInto(`u${id1}-cost`, '290000');
      await page.keyboard.press('Enter');
      await page.keyboard.press('ArrowUp');
      check((await page.evaluate(() => document.activeElement.id)) === `u${id1}-cost`, '↑가 보낸 칸으로 돌아오지 않아요');
      cutBack();
      await page.waitForFunction(id => document.getElementById(id).value === '270000', `u${id1}-cost`);
      await page.unroute(`**${batchPath}`, cutAgain);
      await page.unroute(`**${unitPath(id1)}`, cutAgain);
      await finish(`u${id1}-cost`, '290000', unitPath(id1), '돌아와 있던 칸에 다시 친 입고가');
      check((await costNow(id1)) === 290000, '돌아와 있던 칸에 다시 친 입고가가 서버에 들어가지 않았어요');

      // ⑨-2 저장만 실패해서(터널의 502) 그 칸에 같은 값을 다시 치는 도중에 묶음을 다시 그려도, 치던 글은 그대로고 다 치면 보내요. 브라우저는 고치기
      // 전과 글이 같다고 알리지 않아서, 두 번째로 친 값이 말없이 안 들어갔어요.
      patches.length = 0;
      const badGateway = route => (route.request().method() === 'PATCH'
        ? route.fulfill({ status: 502, contentType: 'text/html', body: '<p>502 Bad Gateway</p>' }) : route.continue());
      await page.route(`**${unitPath(id1)}`, badGateway);
      go = await hold('GET', batchPath);
      const rereads = page.waitForRequest(r => r.method() === 'GET' && new URL(r.url()).pathname === batchPath);
      await typeInto(`u${id1}-cost`, '300000');
      await page.keyboard.press('Enter');
      await rereads;
      await page.unroute(`**${unitPath(id1)}`, badGateway);
      await page.keyboard.press('ArrowUp');
      await page.keyboard.type('300');
      await go();
      await finish(`u${id1}-cost`, '000', unitPath(id1), '저장이 안 된 뒤 다시 친 입고가');
      check(JSON.stringify(sentTo(unitPath(id1))) === JSON.stringify([{ cost: 300000 }, { cost: 300000 }]),
        `저장이 안 된 값을 다시 쳤는데 한 번 더 보내지 않았어요(${JSON.stringify(sentTo(unitPath(id1)))})`);
      check((await costNow(id1)) === 300000, '저장이 안 된 뒤 다시 친 입고가가 서버에 들어가지 않았어요');

      // ⑩ 묶음을 열어 둔 사이 옆 사람이 넣은 입고가는 말없이 덮지 않아요. 그 값을 보여 주고 물어요. 마우스로 대답해도 이어서 친 글은 Enter로 간
      // 다음 칸에 들어가요(셋째 점검 PASTEOFFICE-9).
      const clash = page.locator('dialog[open]');
      const colleague = async (id, cost) => check((await page.evaluate(([p, n]) => fetch(p, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cost: n }),
      }).then(r => r.status), [unitPath(id), Number(cost)])) === 200, '옆 사람의 입고가를 넣지 못했어요');
      for (const [say, theirs, mine, left, next] of [['아니요', '320000', '330000', '320000', '270'], ['예', '340000', '350000', '350000', '280']]) {
        await colleague(id1, theirs);
        patches.length = 0;
        await typeInto(`u${id1}-cost`, mine);
        await page.keyboard.press('Enter');
        const won = n => `${n.slice(0, 3)},${n.slice(3)}원`;
        await clash.getByText(`0000001의 입고가가 그사이 ${won(theirs)}으로 바뀌었어요. ${won(mine)}으로 바꿀까요?`, { exact: true }).waitFor();
        check((await costNow(id1)) === Number(theirs), '묻기 전에 옆 사람이 넣은 입고가를 덮었어요');
        check((await page.locator(`#u${id1}-cost`).inputValue()) === theirs, '묻는 동안 그 칸에 옆 사람이 넣은 입고가가 안 보여요');
        await clash.getByRole('button', { name: say, exact: true }).click();
        await clash.waitFor({ state: 'detached' });
        await page.keyboard.type(next);
        await finish(`u${id2}-cost`, '000', unitPath(id2), `[${say}] 뒤 다음 줄 입고가`);
        check(JSON.stringify(sentTo(unitPath(id2))) === JSON.stringify([{ cost: Number(`${next}000`) }]),
          `[${say}] 뒤 이어서 친 입고가가 다음 줄에 다 들어가지 않았어요(${JSON.stringify(sentTo(unitPath(id2)))})`);
        await page.waitForFunction(([id, value]) => document.getElementById(id).value === value, [`u${id1}-cost`, left]);
        check((await costNow(id1)) === Number(left), `[${say}] 뒤 서버의 입고가가 ${left}이 아니에요`);
      }
      // 맨 아랫줄은 Enter를 쳐도 커서가 그 칸에 남아요. 저장한 뒤 옆 사람이 처음 값으로 되돌려 놓았으면, 그 칸을 이어서 고칠 때 물어요.
      const lastRow = page.waitForResponse(r => r.request().method() === 'PATCH' && new URL(r.url()).pathname === unitPath(id2));
      await typeInto(`u${id2}-cost`, '290000');
      await page.keyboard.press('Enter');
      check((await lastRow).status() === 200, '맨 아랫줄의 입고가를 저장하지 못했어요');
      await colleague(id2, '280000');
      await page.keyboard.press('Control+A');
      await page.keyboard.type('310000');
      await page.keyboard.press('Enter');
      await clash.getByText('0000002의 입고가가 그사이 280,000원으로 바뀌었어요. 310,000원으로 바꿀까요?', { exact: true }).waitFor();
      await clash.getByRole('button', { name: '아니요', exact: true }).click();
      await clash.waitFor({ state: 'detached' });
      check((await costNow(id2)) === 280000, '옆 사람이 되돌려 놓은 입고가를 덮었어요');

      // 뒤 단계가 쓰는 값으로 되돌려요.
      page.off('request', onRequest);
      for (const [sel, value, pathname] of [[`#u${id1}-cost`, '250000', unitPath(id1)], [`#u${id2}-cost`, '260000', unitPath(id2)],
        ['#b-tracking', '', batchPath], ['#b-note', BAD_NOTE, batchPath]]) {
        const saved = page.waitForResponse(r => r.request().method() === 'PATCH' && new URL(r.url()).pathname === pathname);
        await page.locator(sel).fill(value);
        await page.keyboard.press('Tab');
        check((await saved).status() === 200, `${sel} 값을 되돌리지 못했어요`);
      }
    }

    step = '8-2. 최근 확인: 폰클 칸 · 합계 · 폰클·날짜·거래처 거르기 · 링크로 열기';
    await page.getByRole('link', { name: '최근 확인', exact: true }).click();
    {
      const rows = page.locator('table.list tbody tr');
      await rows.first().waitFor();
      check((await rows.count()) === 1, `최근 확인 줄이 ${await rows.count()}개예요`);
      const head = await page.locator('table.list thead th').allInnerTexts();
      const pkCol = head.indexOf('폰클');
      check(pkCol >= 0, '최근 확인에 폰클 칸이 없어요');
      check((await rows.first().locator('td').nth(pkCol).innerText()) === '넣음', '폰클 칸이 넣음이 아니에요');
      await page.locator('p.list-total', { hasText: '1묶음 · 2대 · 입고가 합계 510,000원' }).waitFor();
      await shot(page, 'list-confirmed');
      await shot(page, 'list-confirmed-390', 390);
      const empty = page.getByText('고른 조건에 맞는 묶음이 없어요', { exact: true });
      await page.locator('#lf-pk').check();
      await empty.waitFor();
      await page.locator('#lf-pk').uncheck();
      await rows.first().waitFor();
      await page.locator('.list-filter').getByRole('button', { name: '직접', exact: true }).click();
      await page.locator('#lf-from').fill('2026-12-04');
      await page.locator('#lf-to').fill('2026-12-04');
      await page.locator('.list-filter').getByRole('button', { name: '보기', exact: true }).click();
      await rows.first().waitFor();
      check((await rows.count()) === 1, `2026-12-04 하루 줄이 ${await rows.count()}개예요`);
      // 거꾸로 고른 날짜와 92일보다 오래된 날짜는 까닭을 알려 주고, 거래처 고르기는 그대로예요(최종 점검 HANDOFFICE-10).
      const suppliers = await page.locator('#lf-supplier option').count();
      for (const [from, to, why] of [
        ['2026-12-04', '2026-12-01', '끝 날짜가 시작 날짜보다 앞이에요'], ['2026-08-01', '2026-12-04', '최근 92일 안에서 골라 주세요'],
      ]) {
        await page.locator('#lf-from').fill(from);
        await page.locator('#lf-to').fill(to);
        await page.locator('.list-filter').getByRole('button', { name: '보기', exact: true }).click();
        await page.locator('#app').getByText(why, { exact: true }).waitFor();
        check(suppliers > 1 && (await page.locator('#lf-supplier option').count()) === suppliers, `'${why}' 뒤 거래처 고르기가 줄었어요`);
      }
      await page.locator('#lf-from').fill('2026-12-04');
      await page.locator('.list-filter').getByRole('button', { name: '보기', exact: true }).click();
      await rows.first().waitFor();
      await page.locator('#lf-supplier').selectOption({ label: '시험거래처' });
      await empty.waitFor();
      await page.locator('#lf-supplier').selectOption('');
      await rows.first().waitFor();
      // 링크에 초점을 두고 Enter로 열어요.
      await rows.first().locator('a.row-link').focus();
      await page.keyboard.press('Enter');
      await page.locator('table.units').waitFor();
    }

    step = '9. 모델 표';
    await page.getByRole('link', { name: '모델 표', exact: true }).click();
    const row = page.locator('tr', { hasText: 'SM-A175N_128G' });
    await row.locator('input[data-field="pet_name"]').waitFor();
    check((await row.locator('input[data-field="pet_name"]').inputValue()) === PET, '펫네임 칸이 글자 그대로가 아니에요');

    step = '9-1. list_refresh_keeps_scroll: 30초 새로 고침이 화면을 튀게 하지 않아요';
    check((await server.command(`seed batches ${LONG_LIST}`)) === String(LONG_LIST), '묶음을 넣지 못했어요');
    const long = await openPage(browser, errors, c => c.clock.install());
    await officeLogin(long.page, base);
    await server.command(`device approve ${await server.command('pc pending')}`);
    await long.page.getByRole('link', { name: '확인 대기', exact: true }).click({ timeout: APPROVE_MS });
    await long.page.locator('table.list tbody tr').nth(LONG_LIST - 1).waitFor();
    const y = await long.page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      document.querySelector('table.list').__gp_old = true;
      return window.scrollY;
    });
    check(y > 0, '목록이 길지 않아서 내려가지 않아요');
    await long.page.clock.runFor(REFRESH_MS);
    const until = Date.now() + COMMAND_MS;
    for (;;) {
      const fresh = await long.page.evaluate(() => {
        const t = document.querySelector('table.list');
        return t !== null && t.__gp_old !== true;
      });
      if (fresh) break;
      check(Date.now() < until, '30초 새로 고침이 목록을 다시 그리지 않았어요');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    const after = await long.page.evaluate(() => window.scrollY);
    check(after === y, `새로 고침 뒤 화면이 ${y} → ${after}로 튀었어요`);
    // 화면 U3: 묶음을 열면 작업 줄에 [다음 묶음]이 있고, 누르면 다른 묶음으로 가요.
    {
      await long.page.evaluate(() => window.scrollTo(0, 0));
      await long.page.locator('table.list tbody tr').first().click();
      await long.page.locator('.batch-bar').waitFor();
      const first = new URL(long.page.url()).hash;
      check(first.startsWith('#batch/'), `첫 줄을 눌러도 묶음이 열리지 않아요(${first})`);
      const next = long.page.locator('.batch-bar').getByRole('button', { name: '다음 묶음', exact: true });
      await next.waitFor();
      await next.click();
      await long.page.waitForFunction(old => location.hash.startsWith('#batch/') && location.hash !== old, first);
    }
    // 화면 U3: 최근 확인에서 고른 '직접' 날짜는 30초 새로 고침 뒤에도 그대로예요.
    {
      await long.page.getByRole('link', { name: '최근 확인', exact: true }).click();
      const custom = long.page.locator('.list-filter').getByRole('button', { name: '직접', exact: true });
      await custom.click();
      await long.page.locator('#lf-from').fill('2026-12-04');
      await long.page.locator('#lf-to').fill('2026-12-04');
      await long.page.locator('.list-filter').getByRole('button', { name: '보기', exact: true }).click();
      await long.page.locator('table.list tbody tr').first().waitFor();
      await long.page.evaluate(() => { document.querySelector('table.list').__gp_old = true; });
      await long.page.clock.runFor(REFRESH_MS);
      const until2 = Date.now() + COMMAND_MS;
      for (;;) {
        const fresh = await long.page.evaluate(() => {
          const t = document.querySelector('table.list');
          return t !== null && t.__gp_old !== true;
        });
        if (fresh) break;
        check(Date.now() < until2, '30초 새로 고침이 최근 확인을 다시 그리지 않았어요');
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      check(await custom.evaluate(e => e.classList.contains('on')), '새로 고침 뒤 직접 단추가 꺼졌어요');
      check((await long.page.locator('#lf-from').inputValue()) === '2026-12-04', '새로 고침 뒤 시작 날짜가 바뀌었어요');
    }
    // 30초 새로 고침은 화면 밖에 그린 목록으로 통째로 바꿔요. 그 사이 [최근 확인]에서 한 일을 놓치지 않아요(설치 전 점검 SEAMPC-4 다시 검토):
    // 읽는 사이 조건을 바꾸면 새 조건으로 다시 읽고, 폰클 넣음을 표시하는 사이 바뀌면 다 표시한 뒤 지금 보이는 목록을 다시 읽어요(이미 넣은 묶음이
    // 대량입고 파일에 또 들어갈 수 있었어요). 목록 · 파일 · 넣음의 답은 지어낸 것이에요.
    {
      const lp = long.page;
      const inPk = new Set(['b-3']);
      const line = id => ({
        batch_id: id, place: { place_id: 1, name: '가상매장' }, registered_by: '가상직원', mine: false, registered_at: 0, supplier: null,
        supplier_name: null, receive_method: 'parcel', tracking_no: null, unit_count: 1, declared_count: null, count_reason: null, marks: {},
        flags: [], confirmed: { by: '가상개통', at: 0 }, rejected: null, pk_done_at: inPk.has(id) ? 1 : null, pk_done_by: null,
      });
      let reads = 0;
      let readGate = null; // 다음 읽기 하나만 붙잡아 둬요.
      const onList = async route => {
        reads += 1;
        const todo = new URL(route.request().url()).searchParams.get('pk') === 'todo';
        const batches = ['b-1', 'b-2', 'b-3'].map(line).filter(b => !todo || b.pk_done_at === null);
        const gate = readGate;
        readGate = null;
        await gate;
        await route.fulfill({ json: { batches, totals: { batch_count: batches.length, unit_count: batches.length, cost_sum: 0, cost_wait: 0 } } });
      };
      let markNow;
      const markGate = new Promise(resolve => { markNow = resolve; });
      const onMark = async route => {
        const id = new URL(route.request().url()).pathname.split('/').at(-2);
        if (id === 'b-2') await markGate;
        inPk.add(id);
        await route.fulfill({ json: {} });
      };
      const files = [];
      const onFile = route => {
        files.push(route.request().postDataJSON().batch_ids);
        return route.fulfill({ contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: 'x' });
      };
      const listPath = /\/pc\/api\/batches\?state=confirmed/;
      await lp.route(listPath, onList);
      await lp.route('**/pc/api/batches/*/pk-done', onMark);
      await lp.route('**/pc/api/pk-file', onFile);
      // 새로 고침이 목록을 읽기 시작할 때까지 시계를 조금씩 보내요(한꺼번에 보내면 답을 기다리다 끊는 시계도 같이 지나가요).
      const refresh = async () => {
        const before = reads;
        for (let i = 0; i < 80 && reads === before; i += 1) {
          await lp.clock.runFor(1_000);
          await lp.waitForTimeout(50);
        }
        check(reads > before, '30초 새로 고침이 최근 확인을 읽지 않았어요');
      };
      const rowsAre = n => lp.waitForFunction(want => document.querySelectorAll('table.list tbody tr').length === want, n);
      await lp.locator('.list-filter').getByRole('button', { name: '최근 2주', exact: true }).click();
      await rowsAre(3);
      let readNow;
      readGate = new Promise(resolve => { readNow = resolve; });
      await refresh();
      await lp.locator('#lf-pk').check();
      await rowsAre(2);
      await lp.evaluate(() => { document.querySelector('table.list').__gp_old = true; });
      readNow();
      await lp.waitForFunction(() => {
        const t = document.querySelector('table.list');
        return t !== null && t.__gp_old !== true;
      });
      check((await lp.locator('#lf-pk').isChecked()) && (await lp.locator('table.list tbody tr').count()) === 2,
        '새로 고침이 읽는 사이 고른 조건과 표가 달라요');
      await Promise.all([lp.waitForEvent('download'), lp.locator('#lf-pk-file').click()]);
      check(JSON.stringify(files) === JSON.stringify([['b-1', 'b-2']]), `대량입고 파일에 이미 넣은 묶음이 들어갔어요(${JSON.stringify(files)})`);
      await lp.locator('#lf-pk-done').click();
      await lp.locator('dialog[open]').getByRole('button', { name: '예', exact: true }).click();
      await refresh();
      await rowsAre(1);
      markNow();
      await lp.getByText('고른 조건에 맞는 묶음이 없어요', { exact: true }).waitFor();
      check((await lp.locator('#lf-pk-file').count()) === 0, '폰클 넣음을 다 표시했는데 [이 목록 대량입고 파일]이 남았어요');
      await lp.unroute('**/pc/api/pk-file', onFile);
      await lp.unroute('**/pc/api/batches/*/pk-done', onMark);
      await lp.unroute(listPath, onList);
    }
    await closeChecked(long.context, long.page, '긴 목록');

    step = '9-1b. 새 모델로 이름 붙이기 + 출고가';
    await page.getByRole('link', { name: '확인 대기', exact: true }).click();
    await page.locator('table.list tbody tr').first().click();
    await page.locator('table.units').waitFor();
    await page.getByRole('button', { name: '이름 붙이기', exact: true }).first().click();
    {
      const dlg = page.locator('dialog.naming');
      await dlg.getByLabel('모델명').fill('SM-T999N');
      await dlg.getByLabel('색상').fill('블루');
      // 만 단위로 친 출고가(50만을 50으로)는 만들기 전에 물어요(셋째 점검 PASTEOFFICE-4: [확인]이 폰마다 입고가 50원을 넣어요). [아니요]면 창이
      // 그대로고 커서는 출고가 칸이에요.
      const made = [];
      const onMake = r => { if (r.method() !== 'GET') made.push(new URL(r.url()).pathname); };
      page.on('request', onMake);
      await dlg.getByLabel('출고가').fill('50');
      await page.keyboard.press('Enter');
      const askPrice = page.locator('dialog.ask');
      await askPrice.getByText('출고가 50원이 맞나요? 원 단위로 적어 주세요', { exact: true }).waitFor();
      await askPrice.getByRole('button', { name: '아니요', exact: true }).click();
      await askPrice.waitFor({ state: 'detached' });
      check(made.length === 0, `출고가를 묻기 전에 만들었어요(${made.join(', ')})`);
      check((await page.evaluate(() => document.activeElement.id)) === 'naming-new-price', "'아니요' 뒤 커서가 출고가 칸에 없어요");
      page.off('request', onMake);
      await dlg.getByLabel('출고가').fill('500000');
      await dlg.getByRole('button', { name: '만들고 붙이기', exact: true }).click();
      await page.getByText('출고가 500,000원을 넣었어요', { exact: true }).waitFor();
      const price = await page.evaluate(async () => {
        const r = await fetch('/pc/api/models?q=SM-T999N', { cache: 'no-store' });
        const names = (await r.json()).model_names || [];
        return names.length ? names[0].release_price : null;
      });
      check(price === 500000, `새 모델 출고가가 ${price}예요`);
    }

    step = '9-1c. 원가 대기: 거래처·입고일·모델로 합친 무리 · 묶음 링크 · 넣은 무리만 빼기';
    {
      // 기대 수: 거래처도 모델도 없는 원가 대기 폰(넣은 긴 목록 중 9-1b가 이름 붙인 하나는 따로 무리예요).
      const loose = await page.evaluate(async () => {
        const r = await fetch('/pc/api/cost-wait', { cache: 'no-store' });
        const units = [];
        for (const g of (await r.json()).groups) {
          if (!g.supplier && !g.model) units.push(...g.units.map(u => g.in_date));
        }
        return { n: units.length, dates: [...new Set(units)] };
      });
      check(loose.dates.length === 1 && loose.n > 5, `거래처·모델 없는 원가 대기가 ${loose.n}대 · 날짜 ${loose.dates.length}개예요`);
      const n = loose.n;
      await page.getByRole('link', { name: '원가 대기', exact: true }).click();
      const group = page.locator('section.cost-group', { hasText: `거래처 없음 · ${loose.dates[0]} · 모델 없음 · ${n}대` });
      await group.waitFor();
      check((await group.count()) === 1, '거래처·모델 없는 무리가 하나로 합쳐지지 않았어요');
      check((await group.locator('p.cost-meta a').count()) === 5, '묶음 링크가 5개가 아니에요');
      check((await group.locator('p.cost-meta').innerText()).includes('외 '), "묶음 링크 뒤 '외 ○묶음'이 없어요");
      await shot(page, 'cost-groups');
      await shot(page, 'cost-groups-390', 390);
      const head = page.locator('.view-body h2').first();
      const before = Number(((await head.innerText()).match(/(\d+)대/) || [])[1]);
      await head.evaluate(e => { e.__gp_old = true; });
      // [넣기]의 답이 늦어도 그사이 치던 칸에서 커서를 빼앗지 않아요(설치 전 점검 SEAMPC-2: 나머지 글자가 다음 무리의 입고가로 갔어요).
      let answerNow;
      const slow = new Promise(resolve => { answerNow = resolve; });
      const onSlow = async route => {
        await slow;
        await route.continue();
      };
      await page.route('**/pc/api/cost-wait/apply', onSlow);
      // 출고가를 모르는 폰도 만 원보다 작은 값(줄여 친 값 · 순번)은 넣기 전에 물어요.
      await group.locator('input.money').fill('1000');
      await group.getByRole('button', { name: '넣기', exact: true }).click();
      const lowAsk = page.locator('dialog[open]');
      await lowAsk.getByText(`${n}대에 입고가 1,000원을 넣을까요?`, { exact: true }).waitFor();
      await lowAsk.getByRole('button', { name: '예', exact: true }).click();
      await page.locator('#cost-paste').click();
      await page.keyboard.type('T000');
      answerNow();
      await page.getByText(`${n}대에 넣었어요`, { exact: true }).waitFor();
      await group.waitFor({ state: 'detached' });
      await page.unroute('**/pc/api/cost-wait/apply', onSlow);
      await page.keyboard.type('009');
      check((await page.locator('#cost-paste').inputValue()) === 'T000009', '[넣기]의 답이 오자 치던 칸에서 커서가 빠졌어요');
      // 붙여넣기 칸이나 입고가 칸에 안 넣은 글이 있으면 메뉴를 눌러도 먼저 물어요. '아니요'면 그대로예요(설치 전 점검 SEAMPC-9).
      await page.locator('section.cost-group input.money').first().fill('870000');
      await page.getByRole('link', { name: '모델 표', exact: true }).click();
      const leave = page.locator('dialog[open]');
      await leave.getByText('저장 안 한 줄 2개의 고친 값이 사라져요. 계속할까요?', { exact: true }).waitFor({ timeout: 5_000 });
      await leave.getByRole('button', { name: '아니요', exact: true }).click();
      await leave.waitFor({ state: 'detached' });
      check((await page.locator('section.cost-group input.money').first().inputValue()) === '870000', "메뉴 물음에 '아니요' 뒤 적어 둔 입고가가 사라졌어요");
      await page.locator('section.cost-group input.money').first().fill('');
      await page.locator('#cost-paste').fill('');
      check(await head.evaluate(e => e.__gp_old === true), '원가 대기 화면을 다시 그렸어요');
      const after = Number(((await head.innerText()).match(/(\d+)대/) || [])[1]);
      check(after === before - n, `원가 대기 숫자가 ${before} → ${after}예요(${n}만큼 줄어야 해요)`);

      // 점검 UX-14: 붙여넣기 [넣기]는 미리 본 글만 한 번 보내요. 넣기 요청은 서버에 보내지 않아요(뒤 단계의 값을 그대로 두려고).
      const left = await page.evaluate(async () => {
        const r = await fetch('/pc/api/cost-wait', { cache: 'no-store' });
        const g = (await r.json()).groups[0];
        return g ? g.units[0].number : null;
      });
      check(left !== null, '붙여넣기를 해 볼 원가 대기 폰이 남아 있지 않아요');
      await pasteGuard(page, page.locator('#cost-paste'), '/pc/api/cost-wait/paste', `${left}\t123000`, `${left}\t999`, {
        answer: { applied: true, matched: [{ unit_id: 0, number: left, cost: 123000 }], has_value: [], not_found: [], bad_lines: [] },
      });
      await page.getByText('1대에 넣었어요', { exact: true }).waitFor();
      check((await page.locator('#cost-paste').inputValue()) === '', '넣은 뒤 다시 그린 붙여넣기 칸이 비지 않았어요');

      // 못 넣으면 붙여 넣은 글 · 미리 보기 · 다른 무리에 치던 입고가가 그대로고, 넣은 뒤에는 못 찾은 번호와 치던 값이 보던 자리에 남아요
      // (최종 점검 PCSTOCK-6). 넣기 요청은 여기서도 서버에 보내지 않아요.
      const paste = page.locator('#cost-paste');
      const out = page.locator('.paste-result');
      const putBtn = out.getByRole('button', { name: '넣기', exact: true });
      const typedBox = page.locator('section.cost-group input.money').first();
      const lines = `${left}\t123000\nT000009\t123000`;
      await typedBox.fill('870000');
      await paste.fill(lines);
      await page.getByRole('button', { name: '미리 보기', exact: true }).click();
      await putBtn.waitFor();
      let status = 503;
      const onApply = route => {
        if (route.request().postDataJSON().apply !== true) return route.fallback();
        const body = status === 200
          ? { applied: true, matched: [{ unit_id: 0, number: left, cost: 123000 }], has_value: [], not_found: ['T000009'], bad_lines: [] }
          : { error: { code: 'busy', message: '지금은 넣을 수 없어요' } };
        return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      };
      await page.route('**/pc/api/cost-wait/paste', onApply);
      await putBtn.click();
      await page.getByText('지금은 넣을 수 없어요', { exact: true }).waitFor();
      check((await paste.inputValue()) === lines, '못 넣었는데 붙여 넣은 글이 사라졌어요');
      check((await typedBox.inputValue()) === '870000', '못 넣었는데 다른 무리에 치던 입고가가 사라졌어요');
      check(await putBtn.isEnabled(), '못 넣은 뒤 [넣기]를 다시 누를 수 없어요');
      status = 200;
      await putBtn.click();
      await out.getByText('넣음 1 · 이미 있음 0 · 못 찾음 1 · 못 읽음 0', { exact: true }).waitFor();
      await page.unroute('**/pc/api/cost-wait/paste', onApply);
      check((await paste.inputValue()) === '' && (await putBtn.count()) === 0, '넣은 뒤 붙여 넣은 글이나 [넣기]가 남아 있어요');
      check((await typedBox.inputValue()) === '870000', '넣은 뒤 다른 무리에 치던 입고가가 사라졌어요');
      const missing = out.locator('tr', { hasText: 'T000009' }).getByText('못 찾음', { exact: true });
      check(await missing.evaluate(e => {
        const r = e.getBoundingClientRect();
        return r.top >= 0 && r.bottom <= window.innerHeight;
      }), '넣은 뒤 화면이 위로 올라가 못 찾은 번호가 안 보여요');
      // 그 번호를 보며 마저 칠 수 있게, 붙여넣기 칸에 치기 시작해도 남아요.
      await paste.click();
      await page.keyboard.type('0');
      check(await missing.isVisible(), '붙여넣기 칸에 한 글자 치자 못 찾은 번호가 사라졌어요');
      // cost_sheet_paste(붙여넣기 PX-4): 시트의 여러 칸을 복사해 붙이면 번호와 입고가만 골라 바로 미리 보여요(순번이 금액이 되지 않아요).
      await paste.fill('');
      await page.evaluate(t => navigator.clipboard.writeText(t), `순번\t모델\t일련번호\t입고가\n1\tSM-S942N_256G\t${left}\t870,000`);
      await paste.press('Control+V');
      await out.getByText('맞음 1 · 이미 있음 0 · 못 찾음 0 · 못 읽음 0', { exact: true }).waitFor();
      check((await out.locator('tbody tr').allInnerTexts()).join() === `${left}\t870,000원\t맞음`, `시트에서 붙인 입고가가 달라요(${(await out.locator('tbody tr').allInnerTexts()).join()})`);
      await paste.fill('');
      // cost_sheet_without_vat(셋째 점검 PASTEOFFICE-2): 부가세가 빠진 금액 · 출고가라고 적힌 칸은 까닭을 말하고 [넣기]가 안 나와요.
      for (const column of ['매입가(VAT별도)', '단가(출고가)']) {
        await page.evaluate(t => navigator.clipboard.writeText(t), `일련번호\t${column}\n${left}\t1000000`);
        await paste.press('Control+V');
        await out.getByText("2번째 줄: 괄호 속 말 때문에 입고가인지 알 수 없어요. 입고가가 맞으면 머리줄을 '입고가'로 고쳐 붙여 주세요", { exact: true }).waitFor();
        check((await out.getByRole('button', { name: '넣기', exact: true }).count()) === 0, `${column}의 금액을 입고가로 넣을 수 있어요`);
        await paste.fill('');
        await out.locator('ul.blocked').waitFor({ state: 'detached' });
      }
      // guest_text_not_sent: 손님 글을 붙이면 칸에도 서버에도 안 넣고 말해요. 못 읽은 줄이 섞인 표면 번호와 입고가로 읽은 줄만 보내요.
      const asked = [];
      const onAsk = route => {
        asked.push(route.request().postDataJSON().text);
        return route.fallback();
      };
      await page.route('**/pc/api/cost-wait/paste', onAsk);
      await page.evaluate(t => navigator.clipboard.writeText(t), '김가상 010-1234-5678\n주민번호 900101-1234567');
      await paste.press('Control+V');
      await page.locator('.toast', { hasText: '손님 정보가 든 글이에요. 접수의 손님 칸에 붙여 주세요' }).first().waitFor();
      check((await paste.inputValue()) === '' && asked.length === 0, '손님 글이 붙여넣기 칸에 들어갔거나 서버로 갔어요');
      await page.evaluate(t => navigator.clipboard.writeText(t), `손님\t일련번호\t입고가\n김가상\t${left}\t870,000\n김가상\t010-1234-5678\t`);
      await paste.press('Control+V');
      await out.getByText('맞음 1 · 이미 있음 0 · 못 찾음 0 · 못 읽음 1', { exact: true }).waitFor();
      check(asked.length === 1 && asked[0].trim() === `${left}\t870000`, `번호와 입고가가 아닌 것도 서버로 갔어요(${asked.length}번)`);
      await page.unroute('**/pc/api/cost-wait/paste', onAsk);
      await paste.fill('');
      // money_box_scan(붙여넣기 PX-1): 입고가 칸에 커서를 두고 찍으면 번호가 금액으로 남지 않고 까닭을 말해요.
      await typedBox.fill('87');
      await scanKeys(page, '0000002');
      await page.locator('.toast', { hasText: '여기는 입고가 칸이에요. 번호는 칸 밖을 누르고 찍어 주세요' }).first().waitFor();
      check((await typedBox.inputValue()) === '87' && (await page.locator('dialog[open]').count()) === 0, `입고가 칸에 찍은 번호가 금액으로 남았어요(${await typedBox.inputValue()})`);
      await typedBox.fill('');

      // 화면을 열어 둔 사이 동료가 모델을 고친 폰(최종 점검 RACE-2): 화면이 본 모델이 지금과 다르면 서버가 넣지 않고, 화면은 그렇다고
      // 말하고 그 폰을 숫자에 남겨요. 뒤 단계의 폰을 바꾸지 않게, 화면이 받는 목록의 모델 번호만 다른 것으로 바꿔요.
      const named = await page.evaluate(async () => {
        const r = await fetch('/pc/api/cost-wait', { cache: 'no-store' });
        const g = (await r.json()).groups.find(x => x.model);
        return g ? { number: g.units[0].number, price: g.model.release_price ?? 450000 } : null;
      });
      check(named !== null, '모델이 있는 원가 대기 폰이 없어요');
      const listUrl = /\/pc\/api\/cost-wait$/;
      const oldModel = async route => {
        const response = await route.fetch();
        const json = await response.json();
        for (const g of json.groups) if (g.model) g.model.model_id += 990000;
        return swap(route, { response, json });
      };
      const menu = page.getByRole('link', { name: '원가 대기', exact: true });
      const stale = page.locator('section.cost-group', { hasText: `${named.number} (` });
      await page.route(listUrl, oldModel);
      await menu.click();
      await page.waitForFunction(() => {
        const d = document.querySelector('.paste-result');
        return d !== null && !d.firstChild; // 새로 그린 화면(앞의 붙여넣기 결과가 없어요)
      });
      const waiting = await head.innerText();
      const count = Number(((await stale.locator('h3').innerText()).match(/(\d+)대$/) || [])[1]);
      await stale.locator('input.money').fill(String(named.price));
      await stale.getByRole('button', { name: '넣기', exact: true }).click();
      await page.getByText(`0대에 넣었어요 · 모델이 바뀐 ${count}대는 넣지 않았어요. [원가 대기]를 다시 열어 주세요`, { exact: true }).waitFor();
      await stale.waitFor({ state: 'detached' });
      check((await head.innerText()) === waiting, `안 넣은 폰이 원가 대기 숫자에서 빠졌어요(${waiting} → ${await head.innerText()})`);
      await page.unroute(listUrl, oldModel);
      await menu.click();
      await stale.waitFor();
    }

    step = '9-4. 표에서 그 줄만 저장: 모델 표 · 거래처 · 출고가 없는 것만 · 붙여넣기 뒤 채우기';
    {
      await page.getByRole('link', { name: '모델 표', exact: true }).click();
      // model_blank_box_says_which(설치 전 점검 TEXT-4): 모델명이나 종류를 비우고 [새 모델명]을 누르면 무엇을 넣을지 말하고 그 칸으로
      // 가요. 보내지 않아요(전에는 '보낸 내용이 맞지 않아요'뿐이라 어느 칸인지 몰랐어요).
      {
        let posts = 0;
        const onPost = r => { if (r.method() === 'POST' && new URL(r.url()).pathname === '/pc/api/model-names') posts += 1; };
        page.on('request', onPost);
        const kindBox = page.locator('#new-model-kind');
        const kindWas = await kindBox.inputValue();
        for (const [name, kind, text, id] of [
          ['', kindWas, '모델명을 넣어 주세요', 'new-model-name'], ['SM-T998N', '', '종류를 넣어 주세요', 'new-model-kind'],
        ]) {
          await page.locator('#new-model-name').fill(name);
          await kindBox.fill(kind);
          await page.getByRole('button', { name: '새 모델명', exact: true }).click();
          await page.locator('.toast', { hasText: text }).first().waitFor();
          const at = await page.evaluate(() => document.activeElement.id);
          check(at === id, `'${text}' 뒤 커서가 '${at || '없음'}'에 있어요`);
        }
        page.off('request', onPost);
        check(posts === 0, `빈칸인데 새 모델명을 ${posts}번 보냈어요`);
        await kindBox.fill(kindWas);
      }
      await page.locator('#new-model-name').fill('SM-T998N');
      await page.getByRole('button', { name: '새 모델명', exact: true }).click();
      const t998 = page.locator('table.models tbody tr', { hasText: 'SM-T998N' });
      await t998.waitFor();
      // 만 단위로 친 출고가는 저장하기 전에 물어요(PASTEOFFICE-4). [아니요]면 저장하지 않고 친 값이 남아요. 뒤 단계가 이 줄을 출고가 없는 줄로 써요.
      const price998 = t998.locator('input[data-field="release_price"]');
      await price998.fill('99');
      await t998.getByRole('button', { name: '저장', exact: true }).click();
      const askWon = page.locator('dialog[open]');
      await askWon.getByText('출고가 99원이 맞나요? 원 단위로 적어 주세요', { exact: true }).waitFor();
      await askWon.getByRole('button', { name: '아니요', exact: true }).click();
      await askWon.waitFor({ state: 'detached' });
      check(await price998.evaluate(e => e === document.activeElement && e.value === '99' && e.closest('tr').dataset.priced === '0'),
        "'아니요'인데 출고가를 저장했거나 커서가 그 칸에 없어요");
      await price998.fill('');
      const t999 = page.locator('table.models tbody tr', { hasText: 'SM-T999N' });
      const pet999 = t999.locator('input[data-field="pet_name"]');
      await pet999.fill('고친펫');
      const note = page.locator('p.dirty-note');
      await note.getByText('저장 안 한 줄 1개', { exact: true }).waitFor();
      check(await pet999.evaluate(e => e.classList.contains('changed')), '고친 칸에 표시가 없어요');
      const a175 = page.locator('table.models tbody tr', { hasText: 'SM-A175N_128G' });
      // model_typed_while_saving_stays(설치 전 점검 PCADMIN-5): [저장]의 답이 오기 전에 옆 칸에 적던 글은 새 줄에 그대로 있고, 커서도 그
      // 칸 끝이라 이어서 적을 수 있어요. 적던 글은 되돌려요(뒤 단계가 이 줄의 펫네임을 써요).
      const petA = a175.locator('input[data-field="pet_name"]');
      const petWas = await petA.inputValue();
      await page.route('**/pc/api/model-names/*', async r => {
        await new Promise(done => setTimeout(done, 800));
        await r.continue();
      });
      await a175.evaluate(tr => { tr.__gp_old = true; });
      await a175.locator('input[data-field="capacity"]').fill('128G');
      await a175.getByRole('button', { name: '저장', exact: true }).click();
      await petA.focus();
      await page.keyboard.press('End');
      await page.keyboard.type('더');
      check(await a175.evaluate(tr => tr.__gp_old === true), '시험 준비: 다 적기 전에 저장 답이 왔어요');
      await page.getByText('저장했어요', { exact: true }).first().waitFor();
      await page.waitForFunction(() => {
        const tr = [...document.querySelectorAll('table.models tbody tr')].find(x => x.textContent.includes('SM-A175N_128G'));
        return tr && tr.__gp_old !== true;
      });
      await page.keyboard.type('함');
      check((await petA.inputValue()) === `${petWas}더함`, `저장하는 사이 적던 펫네임이 '${await petA.inputValue()}'예요`);
      check((await a175.locator('input[data-field="capacity"]').inputValue()) === '128G', '저장한 용량이 새 줄에 없어요');
      check((await note.innerText()) === '저장 안 한 줄 2개', `저장하는 사이 적은 줄을 세지 않아요('${await note.innerText()}')`);
      await petA.fill(petWas);
      await page.unroute('**/pc/api/model-names/*');
      await page.waitForFunction(() => {
        const tr = [...document.querySelectorAll('table.models tbody tr')].find(x => x.textContent.includes('SM-A175N_128G'));
        return tr && !tr.classList.contains('dirty');
      });
      check((await pet999.inputValue()) === '고친펫', '다른 줄을 저장하자 고친 펫네임이 사라졌어요');
      check((await note.innerText()) === '저장 안 한 줄 1개', `저장 뒤 알림 줄이 '${await note.innerText()}'예요`);
      await shot(page, 'models-dirty');
      await shot(page, 'models-dirty-390', 390);
      // [찾기]는 먼저 물어요. '아니요'면 고친 값이 그대로예요.
      await page.getByRole('button', { name: '찾기', exact: true }).click();
      const ask4 = page.locator('dialog[open]');
      await ask4.getByText('저장 안 한 줄 1개의 고친 값이 사라져요. 계속할까요?', { exact: true }).waitFor();
      await ask4.getByRole('button', { name: '아니요', exact: true }).click();
      check((await pet999.inputValue()) === '고친펫', "'아니요' 뒤 고친 펫네임이 사라졌어요");
      // [색상 더하기]를 해도 그 줄의 저장 안 한 값은 그대로예요(전체 다시 점검 I2).
      await t999.getByRole('button', { name: '색상 더하기', exact: true }).click();
      const askColour = page.locator('dialog[open]');
      await askColour.locator('input').fill('시험색');
      await askColour.getByRole('button', { name: '확인', exact: true }).click();
      await page.locator('table.models tbody tr', { hasText: '시험색' }).waitFor();
      check((await pet999.inputValue()) === '고친펫', '색상을 더하자 고친 펫네임이 사라졌어요');
      check(await t999.evaluate(tr => tr.classList.contains('dirty')), '색상을 더한 뒤 고친 줄 표시가 사라졌어요');
      check((await note.innerText()) === '저장 안 한 줄 1개', `색상을 더한 뒤 알림 줄이 '${await note.innerText()}'예요`);
      // 출고가 없는 것만.
      await page.locator('#models-noprice').check();
      const shown = await page.evaluate(() => [...document.querySelectorAll('table.models tbody tr')]
        .filter(tr => getComputedStyle(tr).display !== 'none').map(tr => tr.querySelector('td').textContent));
      check(shown.length === 1 && shown[0] === 'SM-T998N', `출고가 없는 것만: ${shown.join(', ')}`);
      await page.locator('#models-noprice').uncheck();
      // models_leave_asks(설치 전 점검 PCADMIN-4 · PCSTOCK-4): [모델 표]도 저장 안 한 줄이 있으면 메뉴로 떠나기 전에 물어요. 새로 고침 ·
      // 창 닫기도 브라우저가 한 번 물어요.
      check(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))),
        '모델 표에 저장 안 한 줄이 있는데 새로 고침 · 창 닫기를 막지 않아요');
      await page.getByRole('link', { name: '거래처', exact: true }).click();
      await ask4.getByText('저장 안 한 줄 1개의 고친 값이 사라져요. 계속할까요?', { exact: true }).waitFor({ timeout: 5_000 });
      await ask4.getByRole('button', { name: '아니요', exact: true }).click();
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      check((await pet999.inputValue()) === '고친펫', "모델 표에서 메뉴 물음에 '아니요' 뒤 고친 펫네임이 사라졌어요");
      check((await page.evaluate(() => location.hash)) === '#models', `'아니요' 뒤 주소가 ${await page.evaluate(() => location.hash)}예요`);

      // 거래처: 둘째 줄을 저장해도 첫 줄의 고른 값이 그대로예요.
      await page.getByRole('link', { name: '거래처', exact: true }).click();
      await ask4.getByRole('button', { name: '예', exact: true }).click();
      const srows = page.locator('table.suppliers tbody tr');
      await srows.nth(1).waitFor();
      const carrier0 = srows.nth(0).locator('select[data-field="default_carrier"]');
      const picked = await carrier0.evaluate(sel => {
        const o = [...sel.options].find(x => x.value !== sel.value);
        return o ? o.value : null;
      });
      await carrier0.selectOption(picked);
      const name1 = srows.nth(1).locator('input[data-field="name"]');
      const original = await name1.inputValue();
      await name1.fill(`${original} 2`);
      await srows.nth(1).getByRole('button', { name: '저장', exact: true }).click();
      await page.waitForFunction(name => [...document.querySelectorAll('table.suppliers input[data-field="name"]')]
        .some(i => i.value === name && !i.classList.contains('changed')), `${original} 2`);
      check((await carrier0.inputValue()) === picked, '다른 거래처를 저장하자 첫 줄의 고른 통신사가 돌아갔어요');
      await page.locator('p.dirty-note').getByText('저장 안 한 줄 1개', { exact: true }).waitFor();
      // 이름을 되돌려요(뒤 단계가 이 거래처 이름을 써요).
      await srows.nth(1).locator('input[data-field="name"]').fill(original);
      await srows.nth(1).getByRole('button', { name: '저장', exact: true }).click();
      await page.waitForFunction(name => [...document.querySelectorAll('table.suppliers input[data-field="name"]')]
        .some(i => i.value === name && !i.classList.contains('changed')), original);
      // 점검 FLOWS-6: 이름을 지우고 [저장]하면 보내지 않고 할 일을 말한 뒤 이름을 되돌려요.
      await name1.fill('');
      await srows.nth(1).getByRole('button', { name: '저장', exact: true }).click();
      await page.getByText('거래처 이름을 적어 주세요', { exact: true }).first().waitFor();
      check((await name1.inputValue()) === original, `빈 이름 [저장] 뒤 이름 칸이 '${await name1.inputValue()}'예요`);
      // 점검 FLOWS-6: 저장 안 한 줄(첫 줄의 통신사)이 있으면 메뉴를 눌러도 먼저 물어요. '아니요'면 고친 값과 주소가 그대로예요.
      await page.getByRole('link', { name: '모델 표', exact: true }).click();
      const askLeave = page.locator('dialog[open]');
      await askLeave.getByText('저장 안 한 줄 1개의 고친 값이 사라져요. 계속할까요?', { exact: true }).waitFor();
      await askLeave.getByRole('button', { name: '아니요', exact: true }).click();
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      check((await carrier0.inputValue()) === picked, "메뉴 물음에 '아니요' 뒤 고른 통신사가 사라졌어요");
      check((await page.evaluate(() => location.hash)) === '#suppliers', `'아니요' 뒤 주소가 ${await page.evaluate(() => location.hash)}예요`);
      check((await page.getByRole('link', { name: '거래처', exact: true }).getAttribute('aria-current')) === 'page', "'아니요' 뒤 메뉴 표시가 거래처가 아니에요");
      // 3차 점검 A7-logout-3: 저장 안 한 줄이 있으면 [로그아웃]도 먼저 물어요. '아니요'면 로그아웃하지 않고 고친 값과 주소가 그대로예요.
      await page.getByRole('button', { name: '로그아웃' }).click();
      await askLeave.getByText('저장 안 한 줄 1개의 고친 값이 사라져요. 계속할까요?', { exact: true }).waitFor({ timeout: 5_000 });
      await askLeave.getByRole('button', { name: '아니요', exact: true }).click();
      await page.waitForFunction(() => !document.querySelector('dialog[open]'));
      check((await carrier0.inputValue()) === picked, "[로그아웃] 물음에 '아니요' 뒤 고른 통신사가 사라졌어요");
      check((await page.evaluate(() => location.hash)) === '#suppliers', `[로그아웃] 물음에 '아니요' 뒤 주소가 ${await page.evaluate(() => location.hash)}예요`);
      // 점검 PCADMIN-5: [새 거래처]는 고친 줄을 버릴지 묻지 않고 만든 줄만 맨 위에 더해요. 답을 기다리는 사이 다른 줄에 적은 글도
      // 그대로예요(답은 지어내요: 뒤 단계가 쓰는 거래처 목록이 달라지지 않게).
      const inRow = async (n, field) => page.locator(`tr[data-supplier="${await srows.nth(n).getAttribute('data-supplier')}"] [data-field="${field}"]`);
      const keptCarrier = await inRow(0, 'default_carrier');
      const typedName = await inRow(1, 'name');
      await page.route('**/pc/api/suppliers', async r => {
        if (r.request().method() !== 'POST') return r.fallback();
        await typedName.fill('만드는 사이 적은 글');
        return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
          supplier_id: 987654, name: '가상새거래처', cost_rule: 'release_price', default_payment: null, default_carrier: null, active: true,
        }) });
      });
      await page.getByRole('button', { name: '새 거래처', exact: true }).click();
      await askLeave.locator('#ask-text').fill('가상새거래처');
      await askLeave.getByRole('button', { name: '확인', exact: true }).click();
      await page.locator('.toast', { hasText: '새 거래처를 만들었어요' }).first().waitFor();
      await page.unroute('**/pc/api/suppliers');
      check((await srows.nth(0).locator('input[data-field="name"]').inputValue()) === '가상새거래처', '만든 거래처가 맨 위에 없어요');
      check((await typedName.inputValue()) === '만드는 사이 적은 글', '거래처를 만드는 사이 다른 줄에 적은 글이 사라졌어요');
      check((await keptCarrier.inputValue()) === picked, '거래처를 만드니 저장 안 한 통신사가 사라졌어요');
      await typedName.fill(original);

      // 붙여넣기 [넣기]: 고친 줄이 있으면 먼저 물어요('예'). 채울 원가 대기가 없으면 더 묻지 않아요.
      // 거래처의 저장 안 한 줄은 메뉴 물음에 '예'로 버리고 떠나요.
      await page.getByRole('link', { name: '모델 표', exact: true }).click();
      await askLeave.getByText('저장 안 한 줄 1개의 고친 값이 사라져요. 계속할까요?', { exact: true }).waitFor();
      await askLeave.getByRole('button', { name: '예', exact: true }).click();
      await page.locator('table.models tbody tr', { hasText: 'SM-T999N' }).locator('input[data-field="pet_name"]').fill('고친펫');
      // 점검 CRITIC-3: 미리 본 뒤 칸을 고치면 [넣기]가 사라지고, [넣기]는 두 번 눌러도 미리 본 글만 한 번 보내요(묻는 창도 하나).
      await pasteGuard(page, page.locator('#models-paste'), '/pc/api/models/import', 'SM-T998N | | 실버 | 400000', 'SM-T998N | | 실버 | 999', {
        between: async () => {
          const ask5 = page.locator('dialog[open]');
          await ask5.getByText('저장 안 한 줄 1개의 고친 값이 사라져요. 계속할까요?', { exact: true }).waitFor();
          check((await ask5.count()) === 1, `[넣기]를 두 번 누르니 묻는 창이 ${await ask5.count()}개 떠요`);
          await ask5.getByRole('button', { name: '예', exact: true }).click();
        },
      });
      await page.getByText('넣었어요', { exact: true }).waitFor();
      check((await page.locator('#models-paste').inputValue()) === '', '넣은 뒤 붙여넣기 칸이 비지 않았어요');
      await page.locator('table.models tbody tr', { hasText: 'SM-T998N' }).waitFor();
      check((await page.locator('dialog[open]').count()) === 0, '채울 원가 대기가 없는데 또 물어요');
      // 점검 MFLOWSTOCK-8: [넣기] 답을 기다리는 사이 칸에 적은 다음 줄은 넣은 뒤에도 지우지 않아요.
      {
        let release;
        const held = new Promise(ok => { release = ok; });
        let caught = false;
        await page.route('**/pc/api/models/import', async route => {
          const body = route.request().postDataJSON();
          if (body && body.apply === true) {
            caught = true;
            await held;
          }
          await route.fallback();
        });
        await page.locator('#models-paste').fill('SM-T998N | | 실버 | 400000');
        await page.getByRole('button', { name: '미리 보기', exact: true }).click();
        await page.locator('.paste-result').getByRole('button', { name: '넣기', exact: true }).click();
        const until = Date.now() + 10_000;
        while (!caught) {
          check(Date.now() < until, '[넣기]를 눌렀는데 아무것도 보내지 않았어요');
          await new Promise(ok => setTimeout(ok, 50));
        }
        const next = 'SM-T996N | 펫 | 블랙 | 1000';
        await page.locator('#models-paste').fill(next);
        // 점검 PCADMIN-5: 그 사이 표에 적은 칸도 다시 읽은 표에 그대로예요.
        const typedPet = page.locator('table.models tbody tr', { hasText: 'SM-T999N' }).locator('input[data-field="pet_name"]');
        const petWas = await typedPet.inputValue();
        await typedPet.fill('넣는 사이 펫');
        await page.locator('table.models').evaluate(t => { t.dataset.old = '1'; });
        // 넣은 뒤 표를 다시 읽으면(GET /models) 칸을 지울지 정한 뒤예요.
        const reloaded = page.waitForResponse(r => r.request().method() === 'GET'
          && new URL(r.url()).pathname === '/pc/api/models');
        release();
        await reloaded;
        await page.unroute('**/pc/api/models/import');
        check((await page.locator('#models-paste').inputValue()) === next, '넣는 사이 적은 줄이 넣은 뒤 지워졌어요');
        await page.locator('#models-paste').fill('');
        await page.locator('table.models:not([data-old])').waitFor();
        check((await typedPet.inputValue()) === '넣는 사이 펫', '넣는 사이 표에 적은 펫네임이 넣은 뒤 사라졌어요');
        await page.locator('p.dirty-note').getByText('저장 안 한 줄 1개', { exact: true }).waitFor();
        await typedPet.fill(petWas);
      }

      // 점검 CRITIC-1: 잘못 적은 색상 · 모델명을 그 줄에서 고쳐요. 색상이 여럿이면 어느 것인지 먼저 골라요.
      const fix999 = page.locator('table.models tbody tr', { hasText: 'SM-T999N' });
      // 나란한 단추 둘은 서로 붙지 않아요(옆으로든 아래로든 틈이 있어요).
      const gaps = await fix999.evaluate(tr => {
        const rect = name => [...tr.querySelectorAll('button')].find(b => b.textContent === name).getBoundingClientRect();
        const gap = (a, b) => Math.round(Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom));
        return [gap(rect('색상 더하기'), rect('색상 고치기')), gap(rect('저장'), rect('모델명 고치기'))];
      });
      check(gaps.every(g => g >= 4), `모델 표의 나란한 단추가 붙어 있어요(틈 ${gaps.join(' · ')}px)`);
      await fix999.locator('input[data-field="pet_name"]').fill('남길펫');
      await fix999.getByRole('button', { name: '색상 고치기', exact: true }).click();
      const pickColour = page.locator('dialog[open]');
      await pickColour.locator('#ask-pick').selectOption({ label: '시험색' });
      await pickColour.getByRole('button', { name: '확인', exact: true }).click();
      const askFix = page.locator('dialog[open]');
      await askFix.locator('#ask-text').waitFor();
      check((await askFix.locator('#ask-text').inputValue()) === '시험색', '색상 고치기 칸의 처음 글이 지금 색상이 아니에요');
      await askFix.locator('#ask-text').fill('시험 색상');
      await askFix.getByRole('button', { name: '확인', exact: true }).click();
      await page.locator('.toast', { hasText: '색상을 고쳤어요' }).first().waitFor();
      await page.locator('table.models tbody tr', { hasText: '시험 색상' }).waitFor();
      check((await fix999.locator('input[data-field="pet_name"]').inputValue()) === '남길펫', '색상을 고치자 저장 안 한 펫네임이 사라졌어요');
      // 점검 MFLOWSTOCK-6: 이미 있는 색상으로 고치면 합칠 수 없다는 글과 할 일이 그 줄에 남아요(4초 뒤 사라지지 않아요).
      await fix999.getByRole('button', { name: '색상 고치기', exact: true }).click();
      await pickColour.locator('#ask-pick').selectOption({ label: '시험 색상' });
      await pickColour.getByRole('button', { name: '확인', exact: true }).click();
      await askFix.locator('#ask-text').waitFor();
      await askFix.locator('#ask-text').fill('블루');
      await askFix.getByRole('button', { name: '확인', exact: true }).click();
      await fix999.locator('p.error').getByText(
        '같은 색상이 이미 있어요. 둘을 합칠 수는 없어요. 재고·확인 대기 폰은 [재고 현황]에서 찾아 [번호 찾기] → [묶음 보기]의 '
        + '[이름 바꾸기]로 옮겨 주세요. 이미 팔렸거나 이동중·고객분출인 폰은 그대로 둬도 돼요',
        { exact: true }).waitFor();
      check((await fix999.locator('input[data-field="pet_name"]').inputValue()) === '남길펫', '이미 있는 색상으로 고치자 저장 안 한 펫네임이 사라졌어요');
      // 모델명: 이미 있는 이름으로는 못 고치고(그대로 둬요), 새 이름으로는 고쳐요. 색상 · 출고가는 그대로 따라와요.
      const nameOf = name => page.locator('table.models tbody tr', { has: page.locator('td.number', { hasText: new RegExp(`^${name}$`) }) });
      await nameOf('SM-T998N').getByRole('button', { name: '모델명 고치기', exact: true }).click();
      await askFix.locator('#ask-text').waitFor();
      check((await askFix.locator('#ask-text').inputValue()) === 'SM-T998N', '모델명 고치기 칸의 처음 글이 지금 모델명이 아니에요');
      await askFix.locator('#ask-text').fill('SM-T999N');
      await askFix.getByRole('button', { name: '확인', exact: true }).click();
      await nameOf('SM-T998N').locator('p.error').getByText(
        '같은 모델명이 이미 있어요. 둘을 합칠 수는 없어요. 재고·확인 대기 폰은 [재고 현황]에서 찾아 [번호 찾기] → [묶음 보기]의 '
        + '[이름 바꾸기]로 옮겨 주세요. 이미 팔렸거나 이동중·고객분출인 폰은 그대로 둬도 돼요',
        { exact: true }).waitFor();
      await nameOf('SM-T998N').getByRole('button', { name: '모델명 고치기', exact: true }).click();
      await askFix.locator('#ask-text').fill('SM-T997N');
      await askFix.getByRole('button', { name: '확인', exact: true }).click();
      await page.locator('.toast', { hasText: '모델명을 고쳤어요' }).first().waitFor();
      await nameOf('SM-T997N').waitFor();
      check((await nameOf('SM-T998N').count()) === 0, '고친 뒤에도 옛 모델명 줄이 남아 있어요');
      // 색상이 하나면 바로 물어요.
      await nameOf('SM-T997N').getByRole('button', { name: '색상 고치기', exact: true }).click();
      await askFix.locator('#ask-text').waitFor();
      check((await askFix.locator('#ask-text').inputValue()) === '실버', '색상이 하나인 줄의 색상 고치기 칸이 지금 색상이 아니에요');
      await askFix.locator('#ask-text').fill('실버블루');
      await askFix.getByRole('button', { name: '확인', exact: true }).click();
      await nameOf('SM-T997N').getByText('실버블루').waitFor();
      const fixed = await page.evaluate(async () => {
        const r = await fetch('/pc/api/models?q=SM-T99', { cache: 'no-store' });
        return ((await r.json()).model_names || [])
          .map(n => `${n.model_name}/${n.release_price}/${n.colours.map(c => c.colour).join('+')}`).sort().join(' ');
      });
      check(fixed === 'SM-T997N/400000/실버블루 SM-T999N/500000/블루+시험 색상', `고친 뒤 모델 표가 ${fixed}예요`);
      await fix999.locator('input[data-field="pet_name"]').fill('');
    }

    step = '9-2. 기기 [거절]은 먼저 묻고, 거절된 줄은 [해제]';
    const waiting = await openPage(browser, errors);
    await officeLogin(waiting.page, base);
    const admin = await openPage(browser, errors);
    await admin.page.goto(`${base}/pc`);
    await admin.page.getByRole('button', { name: '관리자' }).click();
    await admin.page.getByLabel('관리자 비밀번호').fill('735190');
    await admin.page.getByRole('button', { name: '로그인' }).click();
    // 관리자의 [오늘]과 [설정] 숫자 표시에 승인 기다리는 기기 1대가 보여요(화면 U1).
    await admin.page.locator('a.today-card[data-card="devices"]').getByText('1대', { exact: true }).waitFor();
    await admin.page.waitForFunction(() => {
      const b = document.querySelector('nav.side a[data-tab="settings"] .badge');
      return b !== null && b.textContent === '1';
    });
    await admin.page.getByRole('link', { name: '설정', exact: true }).click();
    // 맨 위 '승인 기다림' 칸에 기다리는 사람이 보여요(화면 U1).
    const waitBox = admin.page.locator('section.wait-box');
    await waitBox.getByText('승인 기다림 1', { exact: true }).waitFor();
    await waitBox.getByText('박시험', { exact: true }).waitFor();
    const pendingRow = admin.page.locator('tr', { hasText: '브라우저 · 대기' });
    await pendingRow.getByRole('button', { name: '거절' }).click();
    const askReject = admin.page.locator('dialog[open]');
    await askReject.getByText('거절할까요?').waitFor({ timeout: 5_000 });
    await askReject.getByRole('button', { name: '예' }).click();
    // 거절하면 기다림 칸이 사라지고, 거절된 줄은 '해제·거절된 기기' 안에 접혀요.
    await waitBox.waitFor({ state: 'detached', timeout: 5_000 });
    const rejectedRow = admin.page.locator('tr', { hasText: '브라우저 · 거절됨' });
    await rejectedRow.waitFor({ state: 'attached', timeout: 5_000 });
    check(!(await rejectedRow.isVisible()), '거절된 줄이 접히지 않았어요');
    await admin.page.locator('details.gone summary').click();
    await rejectedRow.getByRole('button', { name: '해제' }).click({ timeout: 5_000 });
    const askRelease = admin.page.locator('dialog[open]');
    await askRelease.getByText('해제할까요?').waitFor();
    await askRelease.getByRole('button', { name: '예' }).click();
    await admin.page.getByText('바꿨어요', { exact: true }).last().waitFor();
    await admin.page.locator('tr', { hasText: '거절됨' }).first().waitFor({ state: 'detached' });
    await closeChecked(waiting.context, waiting.page, '승인을 기다리던 브라우저');

    step = '9-2b. [설정]에서 적던 것: 떠날 때 물음 · 저장 실패 · 옆 칸(설치 전 점검 PCADMIN-4 · PCADMIN-5)';
    {
      const ap = admin.page;
      const ask = ap.locator('dialog[open]');
      const secOf = title => ap.locator('section.settings', { has: ap.locator('h2', { hasText: title }) });
      const unloadAsks = () => ap.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
      const setNow = () => ap.evaluate(() => fetch('/pc/api/settings', { cache: 'no-store' }).then(r => r.json()));
      // settings_leave_asks: ④ 위치를 고치고 저장하지 않은 채 메뉴를 누르면 먼저 물어요. [아니요]면 적던 그대로예요. 고친 것이
      // 없으면 묻지 않아요.
      check(!(await unloadAsks()), '[설정]에서 고친 것이 없는데 새로 고침 · 창 닫기를 막아요');
      const placeName = secOf('④ 위치').locator('tbody tr').first().locator('input[data-field="name"]');
      const nameWas = await placeName.inputValue();
      await placeName.fill(`${nameWas} 고침`);
      check(await unloadAsks(), '[설정]에 저장 안 한 줄이 있는데 새로 고침 · 창 닫기를 막지 않아요');
      await ap.getByRole('link', { name: '오늘', exact: true }).click();
      await ask.getByText('저장 안 한 줄 1개의 고친 값이 사라져요. 계속할까요?', { exact: true }).waitFor({ timeout: 5_000 });
      await ask.getByRole('button', { name: '아니요', exact: true }).click();
      await ask.waitFor({ state: 'detached' });
      check((await placeName.inputValue()) === `${nameWas} 고침`, "[설정]에서 메뉴 물음에 '아니요' 뒤 적던 위치 이름이 사라졌어요");
      check((await ap.evaluate(() => location.hash)) === '#settings', `'아니요' 뒤 주소가 ${await ap.evaluate(() => location.hash)}예요`);
      await placeName.fill(nameWas);
      check(!(await unloadAsks()), '적던 위치 이름을 되돌렸는데 새로 고침 · 창 닫기를 막아요');
      // [새 위치]는 만든 줄만 맨 아래에 더해요. 답을 기다리는 사이 다른 줄에 적은 글은 그대로예요(답은 지어내요: 뒤 단계가 쓰는 위치
      // 목록이 달라지지 않게).
      await ap.route('**/pc/api/places', async r => {
        if (r.request().method() !== 'POST') return r.fallback();
        await placeName.fill('만드는 사이 적은 글');
        return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ place_id: 987654, name: '가상새위치', sort: 99, active: true }) });
      });
      await secOf('④ 위치').getByRole('button', { name: '새 위치', exact: true }).click();
      await ask.locator('#ask-text').fill('가상새위치');
      await ask.getByRole('button', { name: '확인', exact: true }).click();
      await ap.locator('.toast', { hasText: '새 위치를 만들었어요' }).first().waitFor();
      await ap.unroute('**/pc/api/places');
      check((await secOf('④ 위치').locator('tbody tr').last().locator('input[data-field="name"]').inputValue()) === '가상새위치', '만든 위치가 맨 아래에 없어요');
      check((await placeName.inputValue()) === '만드는 사이 적은 글', '위치를 만드는 사이 다른 줄에 적은 글이 사라졌어요');
      await placeName.fill(nameWas);
      // settings_save_keeps_neighbour: ② 저장이 실패해도 적던 글은 그대로고, 한 칸을 저장해도 옆 칸에 적던 줄은 그대로예요(그 줄은
      // 저장되지 않아요).
      const pay = ap.locator('#set-payments');
      const car = ap.locator('#set-carriers');
      const payBtn = secOf('② 결제 방식').getByRole('button', { name: '저장', exact: true }).first();
      const payWas = await pay.inputValue();
      const carWas = await car.inputValue();
      const payIn = want => ap.waitForFunction(async w => {
        const j = await fetch('/pc/api/settings', { cache: 'no-store' }).then(r => r.json());
        return j.payment_methods.includes('시험결제') === w;
      }, want);
      // 적고 저장하지 않은 칸은 다른 칸들처럼 색으로 보여요(어느 칸이 남았는지 알게).
      const bgOf = el => el.evaluate(e => getComputedStyle(e).backgroundColor);
      const plain = await bgOf(car);
      await pay.fill(`${payWas}\n시험결제`);
      check((await bgOf(pay)) !== plain && (await bgOf(car)) === plain, '② 에서 적고 저장하지 않은 칸이 색으로 보이지 않아요');
      await car.fill(`${carWas}\n시험통신`);
      await ap.route('**/pc/api/settings', r => (r.request().method() === 'PATCH' ? r.abort() : r.fallback()));
      await payBtn.click();
      await ap.locator('.toast', { hasText: '서버에 닿지 않아요' }).first().waitFor();
      await ap.waitForTimeout(300);
      check((await pay.count()) === 1 && (await pay.inputValue()) === `${payWas}\n시험결제`, '저장이 실패하니 적던 결제 방식이 사라졌어요');
      await ap.unroute('**/pc/api/settings');
      await payBtn.click();
      await payIn(true);
      await ap.waitForTimeout(300);
      check((await bgOf(pay)) === plain, '② 에서 저장한 칸이 아직 저장 안 한 색이에요');
      check((await car.inputValue()) === `${carWas}\n시험통신`, '결제 방식을 저장하니 옆의 통신사 칸에 적던 줄이 사라졌어요');
      check(!(await setNow()).carriers.includes('시험통신'), '결제 방식을 저장했는데 통신사 칸에 적던 줄까지 저장됐어요');
      // 처음 값으로 되돌려요(뒤 단계가 이 목록을 써요).
      await car.fill(carWas);
      await pay.fill(payWas);
      await payBtn.click();
      await payIn(false);
      // settings_blank_list_says(설치 전 점검 TEXT-4): 목록을 다 지우고 [저장]하면 하나는 남기라고 말하고 그 칸으로 가요. 보내지 않아요.
      {
        // 통신사를 보낸 것만 세요: 바로 앞에서 누른 결제 방식 [저장]의 요청은 서버에 저장된 뒤에야 알려 오기도 해요(먼저 읽고 보내서요).
        let patches = 0;
        const onPatch = r => {
          if (r.method() === 'PATCH' && new URL(r.url()).pathname === '/pc/api/settings' && (r.postData() || '').includes('"carriers"')) patches += 1;
        };
        ap.on('request', onPatch);
        await car.fill('');
        await secOf('② 결제 방식').getByRole('button', { name: '저장', exact: true }).nth(1).click();
        await ap.locator('.toast', { hasText: '하나는 남겨 주세요' }).first().waitFor();
        check((await ap.evaluate(() => document.activeElement.id)) === 'set-carriers', "'하나는 남겨 주세요' 뒤 커서가 통신사 칸에 없어요");
        ap.off('request', onPatch);
        check(patches === 0, '통신사 목록이 비었는데 보냈어요');
        await car.fill(carWas);
      }
      // settings_lists_two_windows(SEAMPC-6): 이 화면을 연 뒤 다른 PC가 통신사를 더했으면, 여기서 저장해도 그 줄을 지우지 않고 알려요. 적던 글은 그대로예요.
      {
        const otherPc = list => ap.evaluate(v => fetch('/pc/api/settings', {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ carriers: v }),
        }).then(r => r.text().then(() => r.status)), list);
        const first = (await setNow()).carriers;
        check((await otherPc([...first, '앞창통신'])) === 200, '시험 준비: 다른 PC의 통신사 저장이 실패했어요');
        await car.fill(`${carWas}\n뒤창통신`);
        await secOf('② 결제 방식').getByRole('button', { name: '저장', exact: true }).nth(1).click();
        await ap.locator('.toast', { hasText: '다른 곳에서 먼저 저장했어요. 이 칸을 적어 둔 뒤 화면을 다시 열어 주세요' }).first().waitFor();
        const kept = (await setNow()).carriers;
        check(JSON.stringify(kept) === JSON.stringify([...first, '앞창통신']), `다른 PC가 더한 통신사가 사라졌어요: ${JSON.stringify(kept)}`);
        check((await car.inputValue()) === `${carWas}\n뒤창통신`, '다른 곳에서 먼저 저장했다는 글 뒤 적던 통신사가 사라졌어요');
        check((await otherPc(first)) === 200, '시험 정리: 통신사를 처음 값으로 되돌리지 못했어요');
        await car.fill(carWas);
      }
      await ap.waitForFunction(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
    }

    step = '9-3. 서버 상태 맨 위 종합 한 줄(화면 U1)';
    await admin.page.getByRole('link', { name: '서버 상태', exact: true }).click();
    const statusSum = admin.page.locator('.view-body > p.status-sum');
    await statusSum.waitFor();
    const sumClass = await statusSum.getAttribute('class');
    check(/\bnotice (ok|warn)\b/.test(sumClass), `서버 상태 맨 위 줄이 ${sumClass}이에요`);
    check(await admin.page.locator('.view-body > *').first().evaluate(e => e.classList.contains('status-sum')),
      '종합 줄이 서버 상태 맨 위가 아니에요');
    await admin.page.locator('table.facts th', { hasText: '터널' }).waitFor();
    // 관리자의 재고조사 목록 위에 이번 달 안 한 매장 줄이 있어요(화면 U1).
    await admin.page.getByRole('link', { name: '재고조사', exact: true }).click();
    await admin.page.locator('p.month-missing').waitFor();
    await closeChecked(admin.context, admin.page, '관리자');

    // 11은 2단계에 더한 단계라 번호가 뒤지만, 화면 전체를 보는 10보다 먼저 해요.
    step = '11. 2단계 탭의 나쁜 글';
    await server.command('seed stage2_demo');
    await page.getByRole('link', { name: '재고 현황', exact: true }).click();
    const smRow = page.locator('table.stock tbody tr', { hasText: 'SM-A175N_128G' });
    await smRow.locator('td').last().getByRole('button', { name: '1', exact: true }).click();
    await page.locator('table.stock-unit-list tr', { hasText: '0000001' })
      .getByText('이동중(창동→다산)', { exact: true }).waitFor();
    check(await page.locator('table.stock tbody tr').first().evaluate(e => e.classList.contains('totals')),
      '재고 현황의 첫 줄이 합계가 아니에요(화면 U1)');
    // stock_reload_survives_count_click: 표를 다시 읽는 답이 늦는 동안 숫자를 눌러도 늦게 온 새 표를 버리지 않아요
    // (전체 점검 2B-1).
    const slowStock = /\/pc\/api\/stock\?q=/;
    await page.route(slowStock, async route => {
      await new Promise(r => setTimeout(r, 1200));
      await route.continue();
    });
    await page.fill('#stock-q', 'zzzz');
    await page.press('#stock-q', 'Enter');
    await smRow.locator('td').last().getByRole('button', { name: '1', exact: true }).click();
    await page.getByText('찾은 모델이 없어요', { exact: true }).waitFor({ timeout: 5_000 });
    await page.unroute(slowStock);

    await page.getByRole('link', { name: '이동', exact: true }).click();
    await page.getByRole('button', { name: '새로 고침', exact: true }).click();
    await page.waitForFunction(() => document.title.includes('확인할 것 1'));
    const takeRow = page.locator('.check-row', { hasText: '0000002' });
    await takeRow.getByText(`사유: ${BAD_TAKE}`, { exact: true }).waitFor();
    const moveRow = page.locator('table.moves tbody tr', { hasText: '창동→다산' });
    await moveRow.getByText(BAD_MOVE_NOTE, { exact: true }).waitFor();
    await takeRow.getByRole('button', { name: '확인했어요' }).click();
    await page.locator('dialog[open]').getByRole('button', { name: '확인', exact: true }).click();
    await page.getByText('확인할 것이 없어요', { exact: true }).waitFor();
    await page.waitForFunction(() => !document.title.includes('확인할 것'));
    // moves_last_pressed_wins(설치 전 점검 RACE-3): [최근 끝난 이동]의 답이 늦는 사이 [이동중]을 다시 누르면 늦게 온 답은 그리지 않아요
    // (전에는 켜진 [이동중] 아래에 '이동중인 폰이 없어요'가 나왔어요).
    {
      const slowDone = /\/pc\/api\/moves\?state=done$/;
      await page.route(slowDone, async route => {
        await new Promise(r => setTimeout(r, 1_000));
        await route.continue();
      });
      const lateDone = page.waitForResponse(r => slowDone.test(r.url()));
      await page.getByRole('button', { name: '최근 끝난 이동', exact: true }).click();
      await page.getByRole('button', { name: '이동중', exact: true }).click();
      await lateDone;
      await page.waitForTimeout(300);
      const lit = await page.locator('.moves .choices button.on').innerText();
      check(lit === '이동중' && (await moveRow.count()) === 1, `늦게 온 [최근 끝난 이동]의 답이 [${lit}] 아래에 그려졌어요(이동중인 줄 ${await moveRow.count()}개)`);
      await page.unroute(slowDone);
    }

    await page.getByRole('link', { name: '재고조사', exact: true }).click();
    // 위치 칸이 딱 '다산'인 줄이에요(누가 칸에도 매장 이름이 들어가요. 화면 U4에서 창동 조사가 하나 더 생겼어요).
    const takeOf = place => page.locator('table.stocktakes tbody tr', { has: page.locator('td', { hasText: new RegExp(`^${place}$`) }) });
    await takeOf('다산').getByRole('button', { name: '보기' }).click();
    await page.getByText('기록 1대 중 찍힘 1 · 없는 것 0 · 남는 것 1', { exact: true }).waitFor();
    await page.locator('.stocktake-group', { hasText: '오는 중 1' }).locator('tr', { hasText: '0000001' }).waitFor();
    await page.locator('.stocktake-group', { hasText: '남는 것 1' }).locator('tr', { hasText: '0000009' })
      .getByText('등록 안 됨', { exact: true }).waitFor();
    // 남는 것에도 모델 칸이 있어요(점검 MFLOWSTOCK-5). 등록 안 된 번호는 모델 칸이 비어요.
    const extraGroup = page.locator('.stocktake-group', { hasText: '남는 것 1' });
    await extraGroup.locator('th', { hasText: '모델' }).waitFor();
    check((await extraGroup.locator('tr', { hasText: '0000009' }).locator('td').nth(1).textContent()) === '',
      '등록 안 된 남는 것의 모델 칸이 비어 있지 않아요');
    // 화면 U4: 창동 조사의 없는 것 중 나중에 찾은 번호에 '찾음 · 때 · 사람'이 보여요.
    await page.getByRole('link', { name: '재고조사', exact: true }).click();
    // 목록에서도 나중에 찾은 수가 보여요. 없는 것 수는 조사 때 그대로예요(셋째 점검 FLOWALL-5).
    await takeOf('창동').locator('td', { hasText: /· 없는 것 [1-9]\d*\(찾음 1\) · 남는 것/ }).waitFor();
    await takeOf('창동').getByRole('button', { name: '보기' }).click();
    await page.locator('.stocktake-group', { hasText: '없는 것' }).locator('td', { hasText: /^찾음 · \d\d-\d\d \d\d:\d\d · .*김시험/ })
      .first().waitFor();

    await page.getByRole('link', { name: '이동', exact: true }).click();
    await page.locator('table.moves tbody tr', { hasText: '창동→다산' }).getByRole('button', { name: '보기' }).click();
    await page.getByText(`비고: ${BAD_MOVE_NOTE}`, { exact: true }).waitFor();
    await page.locator('table.move-units tr', { hasText: '0000001' }).getByRole('button', { name: '번호 찾기' }).click();
    await page.locator('.lookup-unit', { hasText: '이동중(창동→다산)' })
      .getByRole('button', { name: '보내기 취소', exact: true }).waitFor();

    step = '11-1. 묶음 보기의 한 대 버튼은 누른 뒤 새 상태의 버튼으로';
    await page.evaluate(id => { location.hash = `#batch/${encodeURIComponent(id)}`; }, batchId);
    const transitRow = () => page.locator('tr', { hasText: '0000001' });
    await transitRow().getByRole('button', { name: '불량으로', exact: true }).click();
    await transitRow().getByRole('button', { name: '정상으로', exact: true }).waitFor({ timeout: 5_000 });
    await transitRow().getByRole('button', { name: '정상으로', exact: true }).click();
    await transitRow().getByRole('button', { name: '불량으로', exact: true }).waitFor({ timeout: 5_000 });

    step = '11-1b. 이동중인 폰도 그 줄에서 입고가를 고치고, [표 복사] · [번호 복사]에 들어가요(점검 STOCK-4 · STOCK-2)';
    {
      const tid = await transitRow().getAttribute('data-unit');
      check((await page.locator(`#u${tid}-carrier`).count()) === 1, '이동중 폰 줄에 통신사 고르는 칸이 없어요');
      check((await page.locator(`#u${tid}-note`).count()) === 1, '이동중 폰 줄에 비고 칸이 없어요');
      check((await page.locator(`#u${tid}-defect`).count()) === 0, '이동중 폰 줄에 불량 체크 칸이 생겼어요');
      check((await page.locator(`#u${tid}-cost`).inputValue()) === '250000', '이동중 폰 줄의 입고가 칸이 250000이 아니에요');
      const patched = () => page.waitForResponse(r => r.request().method() === 'PATCH'
        && new URL(r.url()).pathname === `/pc/api/units/${tid}`);
      const saved = patched();
      await page.locator(`#u${tid}-cost`).fill('255000');
      await page.keyboard.press('Tab');
      check((await saved).status() === 200, '이동중 폰의 입고가를 저장하지 못했어요');
      // 다시 열어도 고친 값이고, 기록에 입고가 줄이 남아요.
      await page.reload();
      await transitRow().getByRole('button', { name: '불량으로', exact: true }).waitFor();
      check((await page.locator(`#u${tid}-cost`).inputValue()) === '255000', '다시 열자 이동중 폰의 고친 입고가가 사라졌어요');
      await page.locator('ul.events').getByText('입고가: 250,000원 → 255,000원').first().waitFor();
      // 다 확인한 묶음의 작업 줄은 이동중 폰까지 세고, 빨간 막힘 글 대신 한 줄만 보여요(최종 점검 HANDOFFICE-11).
      const doneBar = page.locator('.batch-bar');
      await doneBar.getByText('이미 확인한 묶음이에요', { exact: true }).waitFor();
      check((await doneBar.locator('.bar-models').innerText()).endsWith(' 2대')
        && (await doneBar.locator('.bar-cost').innerText()).endsWith('합계 515,000원'),
      `확인한 묶음의 요약이 이동중 폰을 빠뜨려요(${await doneBar.locator('.bar-sum').innerText()})`);
      check((await doneBar.locator('ul.blocked').count()) === 0, '확인한 묶음의 작업 줄에 빨간 막힘 글이 있어요');
      // [표 복사]는 반려만 빼고 모두예요(이동중 0000001도 한 줄). 모델별 [번호 복사]도 같아요.
      const before = await page.evaluate(() => navigator.clipboard.readText());
      await page.locator('.batch-actions').getByRole('button', { name: '표 복사', exact: true }).click();
      const lines = (await clipAfter(page, before)).split('\n');
      check(lines.length === 2 && lines[0].startsWith('0000001\tSM-A175N_128G\t그레이\tSKT\t255000\t'),
        `이동중 폰이 있는 묶음의 [표 복사] 글이 달라요(${lines.length}줄)`);
      await page.locator('section.model-costs .mc-row').first().getByRole('button', { name: '번호 복사', exact: true }).click();
      await page.locator('.toast', { hasText: '번호 2개를 복사했어요' }).first().waitFor();
      // 이어 뜬 알림은 서로 가리지 않아요: 새 알림이 맨 아래이고 앞 알림은 위로 올라가요(최종 점검 HANDOFFICE-7).
      await page.locator('.batch-actions').getByRole('button', { name: '표 복사', exact: true }).click();
      await page.locator('.batch-actions').getByRole('button', { name: '번호 복사', exact: true }).click();
      await page.waitForFunction(() => document.querySelectorAll('.toast').length > 1);
      const tops = await page.locator('.toast').evaluateAll(els => els.slice(-4).map(e => {
        const r = e.getBoundingClientRect();
        return [Math.round(r.top), Math.round(r.bottom)];
      }));
      check(tops.every(([, bottom], i) => i === tops.length - 1 || bottom <= tops[i + 1][0]),
        `이어 뜬 알림이 겹쳐 보여요(${JSON.stringify(tops)})`);
      // 폰처럼 좁은 화면에서 긴 알림이 이어 떠도 앞 알림을 가리지 않아요.
      const wide = page.viewportSize();
      await page.setViewportSize({ width: 390, height: 800 });
      const covered = await page.evaluate(async () => {
        const { toast } = await import('/pc/dom.js');
        document.querySelectorAll('.toast').forEach(e => e.remove());
        toast('이 모델은 출고가가 이미 1,000,000원이에요. 모델 표에서 고쳐 주세요');
        toast('입고가 1,000,000원은 바꾸기 전 모델 출고가로 저절로 들어간 값이에요. 맞는지 봐 주세요');
        const [a, b] = [...document.querySelectorAll('.toast')].map(e => e.getBoundingClientRect());
        return Math.round(a.bottom - b.top);
      });
      check(covered <= 0, `좁은 화면에서 새 알림이 앞 알림을 ${covered}px 가려요`);
      await page.setViewportSize(wide);
      // 뒤 단계를 위해 입고가를 되돌려요.
      const back = patched();
      await page.locator(`#u${tid}-cost`).fill('250000');
      await page.keyboard.press('Tab');
      check((await back).status() === 200, '이동중 폰의 입고가를 되돌리지 못했어요');
    }

    step = '11-2. 번호 찾기의 한 대 버튼 뒤 화면 자리와 찾은 번호가 그대로';
    // 점검 UX-10: 번호 없이 [번호 찾기]를 열면 커서가 번호 칸에 있고, Ctrl+Enter가 [찾기]예요(Enter만 누르면 새 줄).
    await page.evaluate(() => { location.hash = '#lookup'; });
    await page.locator('#lookup-text').waitFor();
    await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'lookup-text', null, { timeout: 5_000 }).catch(() => {});
    check(await page.evaluate(() => document.activeElement && document.activeElement.id === 'lookup-text'), '[번호 찾기]를 열었는데 커서가 번호 칸이 아니에요');
    // 사람 손 빠르기로 쳐요: 쉬지 않고 치면 찍개로 보고 Enter에 바로 찾아요(붙여넣기 PX-3).
    await page.keyboard.type('0000002', { delay: 120 });
    await page.keyboard.press('Enter');
    check((await page.locator('#lookup-text').inputValue()) === '0000002\n' && (await page.locator('.lookup-results h3').count()) === 0,
      '번호 칸에서 Enter가 새 줄이 아니에요(찾기가 돌았거나 줄이 안 생겼어요)');
    await page.keyboard.press('Control+Enter');
    await page.locator('.lookup-results h3', { hasText: '0000002' }).waitFor({ timeout: 5_000 });
    // 최종 점검 TEXT-3: 500개가 넘는 번호(실사의 [모두 번호 찾기])도 나눠 찾아 한 번에 보여 줘요.
    await page.evaluate(() => {
      location.hash = `#lookup/${Array.from({ length: 501 }, (_, i) => `T9${String(i).padStart(5, '0')}`).join(',')}`;
    });
    await page.waitForFunction(() => document.querySelectorAll('.lookup-results h3').length === 501);
    await page.evaluate(() => { location.hash = '#lookup/0000002,0000001'; });
    const movingBlock = page.locator('.lookup-unit', { hasText: '이동중(창동→다산)' });
    const toDefect = movingBlock.getByRole('button', { name: '불량으로', exact: true });
    await toDefect.scrollIntoViewIfNeeded();
    // 찾은 뒤 글 칸을 바꿔도, 버튼 뒤 다시 그리기는 처음 찾은 번호로 해요.
    const atY = await page.evaluate(() => {
      document.getElementById('lookup-text').value = '0000009';
      return window.scrollY;
    });
    check(atY > 0, '번호 찾기 결과가 길지 않아서 내려가지 않아요');
    await toDefect.click();
    await page.locator('.lookup-results h3', { hasText: '0000002' }).waitFor({ timeout: 5_000 });
    await movingBlock.getByRole('button', { name: '정상으로', exact: true }).waitFor({ timeout: 5_000 });
    const afterY = await page.evaluate(() => window.scrollY);
    check(afterY === atY, `한 대 버튼 뒤 화면이 ${atY} → ${afterY}로 튀었어요`);

    step = '11-3. 번호 찾기 [위치 고치기]·막힌 번호 알림(전체 점검 2B-2·2B-4)';
    // fix_place_hides_current: [위치 고치기] 목록에 지금 위치(다산)가 없어요(고르면 사유를 쓴 뒤에야 막혔어요).
    const placeBlock = page.locator('.lookup-unit')
      .filter({ has: page.getByRole('button', { name: '위치 고치기', exact: true }) });
    check((await placeBlock.count()) === 1, '[위치 고치기]가 있는 폰이 0000002 하나가 아니에요');
    await placeBlock.getByRole('button', { name: '위치 고치기', exact: true }).click();
    const pickDlg = page.locator('dialog[open]');
    await pickDlg.getByText('어느 위치로 고쳐요?').first().waitFor();
    const placeOpts = await pickDlg.locator('#ask-pick option').allTextContents();
    check(placeOpts.length > 0 && !placeOpts.includes('다산'), `위치 고치기 목록이 ${placeOpts.join(',')}이에요`);
    await pickDlg.getByRole('button', { name: '취소', exact: true }).click();
    await pickDlg.waitFor({ state: 'detached' });
    // unit_error_says_where: 서버가 '번호가 살아 있어요'로 막으면 어디에 살아 있는지 알림에 같이 보여요.
    // 한 대 버튼은 모두 같은 알림 길을 써요. 서버가 어떤 경우에 막는지는 t66이 봐요.
    const aliveRoute = /\/pc\/api\/units\/[^/?]+$/;
    await page.route(aliveRoute, route => (route.request().method() === 'PATCH'
      ? route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'number_alive', message: '그 번호가 다른 곳에 살아 있어요', units: [{ message: '창동 재고예요' }] } }),
      })
      : route.continue()));
    await placeBlock.getByRole('button', { name: /^(불량으로|정상으로)$/ }).click();
    await page.locator('.toast', { hasText: '그 번호가 다른 곳에 살아 있어요(창동 재고예요)' }).waitFor({ timeout: 5_000 });
    await page.unroute(aliveRoute);

    step = '11-3b. 어디서나 찍기 · 붙이기: scan_anywhere_finds · paste_anywhere_to_intake(설계 2026-12-23 4-2)';
    {
      const toStock = async () => {
        await page.getByRole('link', { name: '재고 현황', exact: true }).click();
        await page.locator('table.stock tbody button').first().waitFor();
      };
      // 단추에 초점이 있어도 찍개의 글쇠(끝의 Enter까지)는 그 단추를 누르지 않고, 서버에 있는 번호라 [번호 찾기]가 열려요.
      await toStock();
      await page.locator('table.stock tbody button').first().evaluate(b => {
        b.addEventListener('click', () => { window.__gp_hit = true; });
        b.focus();
      });
      await scanKeys(page, '0000002');
      await page.locator('.toast', { hasText: '찍은 번호를 [번호 찾기]에서 찾았어요' }).first().waitFor();
      await page.locator('.lookup-results h3', { hasText: '0000002' }).waitFor();
      check(new URL(page.url()).hash === '#lookup/0000002' && !(await page.evaluate(() => window.__gp_hit)),
        '찍은 번호로 [번호 찾기]가 안 열렸거나, 찍개의 Enter가 초점이 있던 단추를 눌렀어요');
      // 서버에 없는 번호가 있는 글이면 [입고하기]로 통째로 가져가요. [입고 완료]를 누르기 전에는 아무것도 안 들어가요.
      await toStock();
      await page.evaluate(text => navigator.clipboard.writeText(text), 'SM-S942N_256G\t블랙\tQW3RT5YU8P\nSM-S942N_256G\t블랙\t0000002');
      await page.keyboard.press('Control+V');
      await page.locator('.toast', { hasText: '서버에 없는 번호가 있어서 붙인 글을 [입고하기]로 가져왔어요. [입고 완료]를 눌러야 들어가요' }).first().waitFor();
      const intakeRows = page.locator('tr[data-row] .number');
      await intakeRows.nth(1).waitFor();
      check((await intakeRows.allTextContents()).join() === 'QW3RT5YU8P,0000002', `[입고하기]에 올라온 번호가 달라요(${await intakeRows.count()}줄)`);
      await page.getByRole('button', { name: '비우기', exact: true }).click();
      await intakeRows.first().waitFor({ state: 'detached' });
      // no_enter_scan_splits: 끝에 Enter를 안 보내는 찍개로 이어 찍어도 Enter를 친 것처럼 한 대씩 바로 올라가고 큰 칸은 비어요. Enter를 켜면 빠르다고 말해요.
      await page.evaluate(() => { document.activeElement.blur(); localStorage.removeItem('gp.pc.noenter'); });
      for (const [i, number] of ['GPTEST0001', 'GPTEST0002'].entries()) {
        await scanKeys(page, number, false);
        await intakeRows.nth(i).waitFor();
        check((await page.locator('#intake-text').inputValue()) === '', `Enter 없이 찍은 ${number}이 큰 칸에 남았어요`);
      }
      await page.locator('.toast', { hasText: '끝에 Enter를 안 보내는 찍개예요. 그대로 써도 돼요. 찍개 설정에서 Enter를 켜면 조금 더 빨라요' }).first().waitFor();
      check((await intakeRows.allTextContents()).join() === 'GPTEST0001,GPTEST0002', `Enter 없이 이어 찍은 번호가 달라요(${(await intakeRows.allTextContents()).join()})`);
      // serials_at_the_bottom: 맨 아래에 일련번호만 모여 있고 한 번 눌러 모두 복사해요. 늘 보이는 아래 줄에도 같은 단추가 있어요
      check((await page.locator('#intake-serials').innerText()).startsWith('일련번호만 모음 2개') && (await page.locator('.it-numbers').textContent()) === 'GPTEST0001\nGPTEST0002',
        `일련번호 모음이 달라요(${await page.locator('.it-numbers').textContent()})`);
      await page.evaluate(() => navigator.clipboard.writeText('앞의 글'));
      await page.getByRole('button', { name: '일련번호 2개 복사', exact: true }).click();
      check((await clipAfter(page, '앞의 글')) === 'GPTEST0001\nGPTEST0002', '일련번호를 복사한 글이 달라요');
      check(await page.evaluate(() => document.activeElement.id) === 'intake-text', '복사한 뒤에 커서가 큰 칸으로 안 왔어요');
      await page.getByRole('button', { name: '비우기', exact: true }).click();
      await intakeRows.first().waitFor({ state: 'detached' });
      // guest_digits_never_listed(설계 2026-12-23 4-4): 손님 글을 [입고하기]에 바로 붙여도 폰만 올라가고, 손님의 숫자는 화면에도 이 PC의 기억에도 없어요.
      await page.evaluate(text => navigator.clipboard.writeText(text), '김가상 010-1234-5678\n주민번호 앞 900101 뒤 1234567');
      await page.locator('#intake-text').press('Control+V');
      await page.locator('.toast', { hasText: '손님 정보가 든 글이라 넣지 않았어요. 폰을 넣으려면 일련번호만 붙여 주세요' }).first().waitFor();
      await page.evaluate(text => navigator.clipboard.writeText(text), '주민번호 앞 900101 뒤 1234567\nSM-S942N_256G\t블랙\tGPTEST0003');
      await page.locator('#intake-text').press('Control+V');
      await intakeRows.first().waitFor();
      check((await intakeRows.allTextContents()).join() === 'GPTEST0003', `손님 글에서 올라온 번호가 달라요(${await intakeRows.count()}줄)`);
      check(!(await page.evaluate(() => /1234567|900101|1234-?5678/.test([
        document.getElementById('app').innerText, document.getElementById('intake-text').value, JSON.stringify({ ...sessionStorage }), JSON.stringify({ ...localStorage }),
      ].join('\n')))), '[입고하기]에 붙인 손님 글의 숫자가 화면이나 이 PC의 기억에 남았어요');
      await page.getByRole('button', { name: '비우기', exact: true }).click();
      await intakeRows.first().waitFor({ state: 'detached' });
    }

    step = '11-4. 확인 전에 팔린 폰도 그 줄에서 이름 · 통신사 · 입고가를 고쳐요(점검 STOCK-1 · STOCK-4)';
    {
      await page.getByRole('link', { name: '확인 대기', exact: true }).click();
      await page.locator('table.list tbody tr').last().click();
      await page.locator('table.units').waitFor();
      const soldBatch = decodeURIComponent(new URL(page.url()).hash.slice('#batch/'.length));
      const soldNumber = (await page.locator('table.units tbody tr .number').first().innerText()).trim();
      check(/^\d{7}$/.test(soldNumber), `묶음의 첫 번호가 ${soldNumber}예요`);
      check((await page.locator('table.units tbody tr', { hasText: soldNumber }).getByRole('button', { name: '이름 붙이기', exact: true }).count()) === 1,
        '팔 폰이 이름 없는 폰이 아니에요');
      check((await server.command(`seed sold ${soldNumber}`)) === '', '폰을 확인 전 판매로 바꾸지 못했어요');
      await page.reload();
      const soldRow = page.locator('table.units tbody tr', { hasText: soldNumber });
      await soldRow.locator('.state', { hasText: '나감(판매) · 확인 전' }).waitFor();
      const sid = await soldRow.getAttribute('data-unit');
      // [확인]은 그대로 막히고, 그 팔린 폰 줄에서 바로 풀 수 있어요. 불량 표시와 [빼기]는 살아 있는 폰만이에요.
      await page.locator('ul.blocked').getByText('모델 이름을 붙여 주세요', { exact: true }).first().waitFor();
      check((await soldRow.getByRole('button', { name: '빼기' }).count()) === 0, '팔린 폰 줄에 [빼기]가 있어요');
      check((await page.locator(`#u${sid}-defect`).count()) === 0, '팔린 폰 줄에 불량 체크 칸이 있어요');
      check((await page.locator(`#u${sid}-carrier`).count()) === 1, '확인 전에 팔린 폰 줄에 통신사 고르는 칸이 없어요');
      check((await page.locator(`#u${sid}-cost`).count()) === 1, '확인 전에 팔린 폰 줄에 입고가 칸이 없어요');
      check((await page.locator('#b-bulk-carrier').count()) === 1, '확인 전에 팔린 폰만 있는 묶음에 통신사 한꺼번에 줄이 없어요');
      await soldRow.getByRole('button', { name: '이름 붙이기', exact: true }).click();
      const dlg = page.locator('dialog.naming');
      await dlg.getByLabel('찾기').fill('T999');
      await dlg.getByRole('button', { name: '찾기', exact: true }).click();
      await dlg.locator('.naming-results tr', { hasText: '블루' }).getByRole('button', { name: '고르기' }).click();
      await page.locator('.toast', { hasText: '1대에 이름을 붙였어요' }).first().waitFor();
      await soldRow.getByRole('button', { name: '이름 바꾸기', exact: true }).waitFor();
      const patched = () => page.waitForResponse(r => r.request().method() === 'PATCH'
        && new URL(r.url()).pathname === `/pc/api/units/${sid}`);
      const carrierSaved = patched();
      await page.locator(`#u${sid}-carrier`).selectOption('SKT');
      check((await carrierSaved).status() === 200, '확인 전에 팔린 폰의 통신사를 저장하지 못했어요');
      const costSaved = patched();
      await page.locator(`#u${sid}-cost`).fill('123000');
      await page.keyboard.press('Tab');
      check((await costSaved).status() === 200, '확인 전에 팔린 폰의 입고가를 저장하지 못했어요');
      // 판매는 그대로(나감 · 확인 전)이고 이름 · 통신사 · 입고가만 들어갔어요. 막힘에서 모델 · 통신사가 빠져요.
      const now = await page.evaluate(async ([id, unit]) => {
        const r = await fetch(`/pc/api/batches/${encodeURIComponent(id)}`, { cache: 'no-store' });
        const v = await r.json();
        const u = v.units.find(x => String(x.unit_id) === unit);
        return `${u.state}/${u.confirmed}/${u.model && u.model.model_name}/${u.model && u.model.colour}/${u.carrier}/${u.cost}`
          + `/${v.confirm_blockers.filter(b => b === 'model_missing' || b === 'carrier_unknown').length}`;
      }, [soldBatch, sid]);
      check(now === 'out/false/SM-T999N/블루/SKT/123000/0', `확인 전에 팔린 폰이 ${now}예요`);
      await page.reload();
      await soldRow.locator('.state', { hasText: '나감(판매) · 확인 전' }).waitFor();
      check((await page.locator(`#u${sid}-cost`).inputValue()) === '123000', '다시 열자 팔린 폰의 입고가가 사라졌어요');
      check((await page.locator('ul.blocked').getByText('모델 이름을 붙여 주세요', { exact: true }).count()) === 0,
        '이름을 붙였는데도 [확인] 막힘에 모델 이름이 남아 있어요');
    }

    // 13은 판매 ①에 더한 단계예요. 직원(12)이 자료가 있는 [상담]을 보게 먼저 해요.
    step = '13. consult inputs: [상담] 입력 칸';
    await server.command('seed sales_demo');
    await page.getByRole('link', { name: '상담', exact: true }).click();
    // 점검 UX-10: [상담]을 열면(메뉴를 눌러 열어도) 커서가 단말 찾기 칸에 있어요.
    await page.locator('#devq').waitFor();
    check(await page.evaluate(() => document.activeElement && document.activeElement.id === 'devq'), '[상담]을 열었는데 커서가 단말 찾기 칸이 아니에요');
    await page.locator('#sk').selectOption('m');
    await page.locator('#car').selectOption('SKT');
    const devq = page.locator('#devq');
    await devq.click();
    await devq.pressSequentially('시험');
    const firstDev = page.locator('.cs-list .cs-list-item').first();
    await firstDev.waitFor();
    await firstDev.click();
    await page.locator('#csResult .cs-opt strong').first().waitFor();
    check(/^[\d,]+원$/.test(await page.locator('#csResult .cs-opt strong').first().textContent()), '결과 칸에 금액이 없어요');
    check((await page.locator('#plan option').count()) > 0, '요금제 칸이 비었어요');
    // 화면 U2: 항목이 2~5개인 고르기 칸은 누름 단추로 보이고, 숨긴 고르기 칸의 값을 바꿔요.
    check(await page.locator('#pay').evaluate(e => e.classList.contains('seg-src')), '현금/할부 고르기 칸이 숨지 않았어요');
    const skSeg = await page.locator('.cs-f[data-f="sk"] .seg button').allTextContents();
    check(skSeg.join('/') === '모바일/세컨/유선', `판매구분 단추가 '${skSeg.join('/')}'예요`);
    const instBtn = page.locator('.cs-f[data-f="pay"] .seg button', { hasText: '할부' });
    await instBtn.click();
    await page.waitForFunction(() => document.getElementById('pay').value === '할부');
    check((await instBtn.getAttribute('aria-pressed')) === 'true', '누른 [할부] 단추가 눌린 모양이 아니에요');
    check((await page.locator('.cs-f[data-f="pay"] .seg button', { hasText: '현금' }).getAttribute('aria-pressed')) === 'false',
      '[현금] 단추가 아직 눌린 모양이에요');
    const pre = page.locator('#pre');
    await pre.click();
    await pre.fill('');
    let typed = '';
    for (const d of ['5', '0', '0', '0', '0']) {
      await pre.press(d);
      typed += d;
      const now = await pre.inputValue();
      check(now === typed, `현금가 칸이 치는 동안 ${typed}가 아니라 ${now}예요`);
    }
    await page.locator('#rest').click();
    const preShown = await pre.inputValue();
    check(preShown === '50,000' || preShown === '50000', `현금가 칸이 ${preShown}예요`);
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
    // 화면 U2: 단말 목록은 ↓·↑로 옮기고 Enter로 골라요. Esc는 목록만 닫아요.
    await devq.fill('');
    await devq.pressSequentially('시험');
    const devRows = page.locator('.cs-list .cs-list-item');
    await devRows.nth(1).waitFor();
    const secondT = await devRows.nth(1).locator('.t').textContent();
    await devq.press('ArrowDown');
    await devq.press('ArrowDown');
    check((await devRows.nth(1).getAttribute('aria-selected')) === 'true', '↓ 두 번에 둘째 줄이 골라진 모양이 아니에요');
    check((await devRows.nth(0).getAttribute('aria-selected')) === 'false', '↓ 두 번인데 첫째 줄이 아직 골라진 모양이에요');
    await devq.press('Enter');
    await page.waitForFunction(t => document.getElementById('devq').value.includes(t), secondT);
    check((await page.locator('.cs-list:not([hidden])').count()) === 0, 'Enter로 고른 뒤에도 목록이 열려 있어요');
    await devq.fill('');
    await devq.pressSequentially('시험');
    await devRows.first().waitFor();
    await devq.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.cs-list:not([hidden])'));
    // 전체 점검 2차 CONSULT-14: 하나뿐인 글 + Enter(↓ 없이)면 목록이 닫히고 칸에 그 단말 이름이 보여요.
    await devq.fill('');
    await devq.pressSequentially('SM-T03');
    await devRows.first().waitFor();
    const oneT = await devRows.first().locator('.t').textContent();
    await devq.press('Enter');
    await page.waitForFunction(() => !document.querySelector('.cs-list:not([hidden])'));
    const oneLabel = await devq.inputValue();
    check(oneLabel !== 'SM-T03' && oneLabel.includes(oneT), `Enter로 정한 뒤 단말 칸이 '${oneLabel}'예요(${oneT})`);
    // 설치 전 점검 APPSALE-X1: 고른 단말이 보이는 칸을 눌러도 목록은 펴지 않아요(아래 '여러 단말이 맞는 글'일 때만 펴요).
    const devOpen = () => page.locator('.cs-list:not([hidden]) .cs-list-item').count();
    await devq.click();
    check((await devOpen()) === 0, '고른 단말이 보이는 칸을 눌렀는데 목록이 펴졌어요');
    // Tab은 목록 줄(150줄까지)을 지나지 않고 목록을 닫아요.
    await devq.fill('');
    await devq.pressSequentially('시험');
    await devRows.nth(1).waitFor();
    await devq.press('Tab');
    await page.waitForFunction(() => !document.querySelector('.cs-list:not([hidden])'));
    check(await page.evaluate(() => document.activeElement.id !== 'devq' && !document.activeElement.closest('.cs-list')),
      'Tab을 눌렀는데 커서가 단말 칸이나 목록 줄에 있어요');
    // 2차 점검 MFLOWSALE-5: 여러 단말이 맞아 못 정했으면 친 글을 그대로 두고 칸 아래에 목록에서 고르라고 알려요(다시 치지 않게).
    check2(/^'시험'에 맞는 단말이 \d+개예요\. 칸을 눌러 목록에서 골라 주세요/.test(await page.locator('#devNote').textContent()),
      `여러 단말이 맞는 글로 Tab을 눌렀는데 단말 칸 아래 글이 '${await page.locator('#devNote').textContent()}'예요`);
    check2((await devq.inputValue()) === '시험', `여러 단말이 맞는 글로 Tab을 눌렀는데 친 글 대신 '${await devq.inputValue()}'이(가) 보여요`);
    // 설치 전 점검 APPSALE-X1: 안내대로 그 칸을 누르면 친 글에 맞는 목록이 다시 펴져요(다시 치지 않게). Tab으로 떠나면 전처럼 닫혀요.
    await devq.click();
    check((await devOpen()) >= 2, `안내대로 단말 칸을 눌렀는데 목록이 ${await devOpen()}줄이에요`);
    check((await devq.inputValue()) === '시험', `단말 칸을 눌렀더니 친 글이 '${await devq.inputValue()}'(으)로 바뀌었어요`);
    await devq.press('Tab');
    check((await devOpen()) === 0 && (await devq.inputValue()) === '시험', '다시 편 목록이 Tab을 눌러도 닫히지 않거나 친 글이 바뀌었어요');
    // 전체 점검 2차 CONSULT-7: 판매구분을 잘못 눌렀다가 바로 돌아오면 고른 요금제 · 단말이 그대로예요(유선 · 세컨 모두).
    const planAuto = await page.locator('#plan').inputValue();
    const planPick = (await page.locator('#plan option').evaluateAll(os => os.map(o => o.value).filter(Boolean))).find(v => v !== planAuto);
    check(!!planPick, '고를 다른 요금제가 없어요');
    await page.locator('#plan').selectOption(planPick);
    const devKeep = await devq.inputValue();
    // 다른 칸을 바꿔 다시 그리면 친 글 대신 고른 단말이 보여요: 이때도 눌러서 목록이 펴지지 않아요(설치 전 점검 APPSALE-X1).
    check(devKeep !== '시험', `다시 그린 단말 칸이 '${devKeep}'예요(고른 단말이어야 해요)`);
    await devq.click();
    check((await devOpen()) === 0, '다시 그려 고른 단말이 보이는 칸을 눌렀는데 목록이 펴졌어요');
    await devq.press('Tab');
    await page.locator('#sk').selectOption('w');
    await page.locator('#inet').waitFor({ state: 'visible' });
    check(!(await page.locator('#plan').isVisible()), '유선인데 요금제 칸이 보여요');
    await page.locator('#sk').selectOption('m');
    await page.locator('#plan').waitFor({ state: 'visible' });
    check((await page.locator('#plan').inputValue()) === planPick, `유선을 잘못 눌렀다 돌아왔는데 요금제가 '${await page.locator('#plan').inputValue()}'예요(${planPick})`);
    check((await devq.inputValue()) === devKeep, `유선을 잘못 눌렀다 돌아왔는데 단말이 '${await devq.inputValue()}'예요`);
    await page.locator('#sk').selectOption('s');
    await page.waitForFunction(() => document.querySelector('.cs-f[data-f="sk"] .seg button[aria-pressed="true"]').textContent === '세컨');
    await page.locator('#sk').selectOption('m');
    await page.waitForFunction(() => document.querySelector('.cs-f[data-f="sk"] .seg button[aria-pressed="true"]').textContent === '모바일');
    check((await page.locator('#plan').inputValue()) === planPick, `세컨을 잘못 눌렀다 돌아왔는데 요금제가 '${await page.locator('#plan').inputValue()}'예요(${planPick})`);
    check((await devq.inputValue()) === devKeep, `세컨을 잘못 눌렀다 돌아왔는데 단말이 '${await devq.inputValue()}'예요`);
    // 유선에서 다른 칸을 바꾸고 돌아오면 되살리지 않아요(요금제는 기본값으로). 그때도 이름이 그대로인 보험의 해지 체크 · 해지일은
    // 남아요(새 눈 검토 PCCONSULT-9: 유선에는 보험 칸이 없어 잠깐 비는 것인데 해지가 말없이 사라졌어요).
    const insKeep = await page.locator('#ins').inputValue();
    const offSet = page.locator('details.cs-fs[data-g="부가서비스 변경"]');
    const offOpen = await offSet.evaluate(d => d.open);
    await offSet.evaluate(d => { d.open = true; });
    const offTick = page.locator('[data-ch="ins"]');
    const offDate = page.locator('[data-chd="ins"]');
    await offTick.check();
    await offDate.fill('2027-06-01');
    // 전체 점검 2차 CONSULT-16: 추가판매를 적으면 접어 둔 [유선 변경 시]가 펴져 '추가판매 월 요금' 칸이 보여요.
    await page.locator('#sk').selectOption('w');
    await page.locator('#inet').waitFor({ state: 'visible' });
    await page.locator('#wx').fill('전화');
    await page.locator('#chWxFee').waitFor({ state: 'visible', timeout: 5_000 });
    await page.locator('#wx').fill('');
    // wx_leave_blank(LEFT-12): 추가판매 글을 비운 채 칸을 떠나면 딸린 월 요금 · 해지도 비워져, 다음 손님 글에 앞 손님 요금이 되살아나지
    // 않아요. 칸을 떠나지 않고 모두 지우고 새로 치면 그대로예요.
    const wxHad = async () => `${await page.locator('#chWxFee').inputValue()} · ${await page.locator('#chWx').isChecked()}`;
    await page.locator('#wx').fill('정수기 렌탈');
    await page.locator('#chWxFee').fill('3만'); // man_won(MONEYDIFF-1): 3원이 아니라 30,000원
    await page.locator('#chWx').check();
    await page.locator('#wx').fill('');
    await page.locator('#wx').fill('인터넷 전화');
    check((await wxHad()) === '30,000 · true', `칸을 떠나지 않고 추가판매 글을 새로 쳤는데 월 요금 · 해지가 '${await wxHad()}'예요`);
    await page.locator('#wx').fill('');
    await page.locator('#wx').press('Tab');
    await page.locator('#wx').fill('인터넷 전화');
    check((await wxHad()) === '0 · false', `추가판매 글을 지우고 떠났는데 새 글에 앞 손님의 월 요금 · 해지('${await wxHad()}')가 되살아났어요`);
    await page.locator('#wx').fill('');
    // comb_note_visible(설치 전 점검 HANDSELL-5): 결합 안내가 [결합 종류] 칸 바로 아래에 정말 보여요(결합 표가 빈 설치 날).
    check2(await page.locator('.cs-f[data-f="comb"] #combNote', { hasText: '결합 목록이 비어 있어요' }).isVisible(), '유선인데 결합 안내가 결합 종류 칸 아래에 안 보여요');
    // etc_table_same(설치 전 점검 HANDSELL-3): '기타' 통신사에 이름 · 요금을 적고 아무것도 안 바꾸면 변경 후도 같은 금액이에요(0원으로 줄지 않아요).
    const wcarWas = await page.locator('#wcar').inputValue();
    await page.locator('#wcar').selectOption('ETC');
    const etcVals = [['inetX', '가상 인터넷'], ['inetXFee', '3.3만'], ['tvX', '가상 TV'], ['tvXFee', '16500']];
    for (const [id, v] of etcVals) await page.locator(`#${id}`).fill(v);
    await page.locator('#tvXFee').press('Tab');
    const etcTot = (await page.locator('#csResult .cs-planbox .cs-tot').textContent()).replace(/\s+/g, ' ');
    check2(etcTot.includes('49,500 → 49,500원') && etcTot.includes('변동 없음'), `기타 통신사에서 아무것도 안 바꿨는데 월 합계가 '${etcTot}'예요`);
    for (const [id] of etcVals) await page.locator(`#${id}`).fill('');
    await page.locator('#wcar').selectOption(wcarWas);
    await page.locator('#sk').selectOption('m');
    await page.locator('#plan').waitFor({ state: 'visible' });
    check((await page.locator('#plan').inputValue()) === planAuto, `유선에서 칸을 바꾸고 돌아왔는데 요금제가 '${await page.locator('#plan').inputValue()}'예요(${planAuto})`);
    check(insKeep !== '' && (await page.locator('#ins').inputValue()) === insKeep, `유선을 보고 돌아왔는데 보험이 '${await page.locator('#ins').inputValue()}'예요(${insKeep})`);
    check(await offTick.isChecked(), '유선을 보고 돌아왔더니 이름이 그대로인 보험의 해지 체크가 사라졌어요');
    check((await offDate.inputValue()) === '2027-06-01', `유선을 보고 돌아왔더니 보험 해지일이 '${await offDate.inputValue()}'예요`);
    await offTick.uncheck();
    await offSet.evaluate((d, open) => { d.open = open; }, offOpen);
    await page.locator('#car').selectOption('KT');
    await devq.fill('');
    await devq.pressSequentially('img');
    const badDev = page.locator('.cs-list .cs-list-item', { hasText: 'onerror=window.__gp_pwned=6' });
    await badDev.waitFor();
    await badDev.click();
    await page.waitForFunction(() => document.getElementById('devq').value.includes('onerror'));
    check((await page.evaluate(() => window.__gp_pwned)) === undefined, '나쁜 펫네임이 실행됐어요');
    check((await page.locator('#app .error').count()) === 0, '[상담]에 오류 글이 보여요');

    step = '14. consult result: [상담] 금액 · 3사 비교 · 변경 계획 · 견적 문구';
    await page.locator('#car').selectOption('SKT');
    await devq.fill('');
    await devq.pressSequentially('시험');
    await page.locator('.cs-list .cs-list-item').first().click();
    const opts = page.locator('#csResult .cs-opt strong');
    await opts.nth(1).waitFor();
    for (const i of [0, 1]) {
      const t = await opts.nth(i).textContent();
      check(/^[\d,]+원$/.test(t), `견적 칸 ${i + 1}의 금액이 ${t}예요`);
    }
    // 공시지원금을 고치면 칸이 빨갛고, 자동 값 안내는 그 칸 바로 아래에 나와요(마지막 점검 B2). 비우면 되돌아가요.
    const supX = page.locator('#supX');
    await supX.fill('123000');
    await supX.press('Tab');
    await page.waitForFunction(() => document.getElementById('supX').classList.contains('ov'));
    const supNote = page.locator('.cs-f[data-f="supX"] #supNote');
    check(await supNote.isVisible(), '고친 공시 안내가 공시지원금 칸 바로 아래에 없어요');
    check((await supNote.textContent()).startsWith('고친 값 · 자동 '), `고친 공시 안내가 '${await supNote.textContent()}'예요`);
    await supX.fill('');
    await supX.press('Tab');
    await page.waitForFunction(() => !document.getElementById('supX').classList.contains('ov'));
    check(!(await page.locator('#supNote').isVisible()), '공시를 되돌려도 고친 값 안내가 남았어요');
    // 2차 점검 MFLOWSALE-6: 아홉 자리를 붙여 넣으면 받지 않고(금액 그대로) 공시지원금 칸 바로 아래에 까닭을 알려요.
    {
      const optSup = await page.locator('#csResult .cs-opt').textContent();
      await supX.fill('123456789');
      check2(await supNote.isVisible() && (await supNote.textContent()) === '공시지원금은 8자리까지예요',
        `아홉 자리 공시지원금인데 칸 아래 글이 '${(await supNote.isVisible()) ? await supNote.textContent() : '(안 보임)'}'예요`);
      check2(!(await supX.evaluate(e => e.classList.contains('ov'))) && (await page.locator('#csResult .cs-opt').textContent()) === optSup,
        '받지 않은 아홉 자리 공시지원금이 금액에 들어갔어요');
      await supX.fill('');
      await supX.press('Tab');
      check(!(await page.locator('#supNote').isVisible()), '공시지원금 칸을 비웠는데 8자리 안내가 남았어요');
    }
    const cmpRows = page.locator('#csResult .cs-cmp tbody tr');
    const cmpText = await page.locator('#csResult .cs-cmp').textContent();
    check((await cmpRows.count()) === 3 || cmpText.includes('이 기종이 없어요'), '3사 비교 표에 줄이 셋이 아니에요');
    // 전체 점검 CONSULT-3: 기변인 채 다른 통신사 줄을 누르면 유형이 이동으로 바뀌어요(그 줄은 번호이동으로 계산한 값이에요).
    await page.locator('#typ').selectOption('chg');
    await page.waitForFunction(() => document.getElementById('typ').value === 'chg');
    await page.locator('#csResult .cs-cmp tr[data-c="KT"] .cs-car').click();
    await page.waitForFunction(() => document.getElementById('car').value === 'KT');
    check((await page.locator('#csResult .cs-cmp tr.on').getAttribute('data-c')) === 'KT', '누른 KT 줄이 굵지 않아요');
    check((await page.locator('#typ').inputValue()) === 'mnp', `기변인 채 다른 통신사 줄을 눌렀는데 유형이 '${await page.locator('#typ').inputValue()}'예요`);
    await page.locator('#csResult .cs-cmp tr[data-c="SKT"] .cs-car').click();
    await page.waitForFunction(() => document.getElementById('car').value === 'SKT');
    // 설치 전 점검 PCCONSULT-10: 기변 손님에게 다른 통신사를 보여 주고 본래 통신사 줄로 돌아오면 유형도 기변으로 돌아와요
    // (이동으로 남으면 번호이동 공시 · 단가표 값이 나와요). 그 사이에 유형을 손으로 고쳤으면 고친 대로 둬요.
    check((await page.locator('#typ').inputValue()) === 'chg', `기변 손님의 본래 통신사 줄로 돌아왔는데 유형이 '${await page.locator('#typ').inputValue()}'예요`);
    await page.locator('#csResult .cs-cmp tr[data-c="KT"] .cs-car').click();
    await page.waitForFunction(() => document.getElementById('car').value === 'KT');
    await page.locator('#typ').selectOption('new');
    await page.locator('#typ').selectOption('mnp');
    await page.locator('#csResult .cs-cmp tr[data-c="SKT"] .cs-car').click();
    await page.waitForFunction(() => document.getElementById('car').value === 'SKT');
    check((await page.locator('#typ').inputValue()) === 'mnp', `손으로 이동을 고른 뒤 돌아왔는데 유형이 '${await page.locator('#typ').inputValue()}'예요`);
    // cmp_back_keeps_chg(설치 전 점검 PCCONSULT-10, 앱과 같은 걸음): 다른 통신사 줄에서 요금제 · 색상 · 결제 · 용량을 바꿔 보는 것은 견주는 중이라
    // 기변이었다는 기억을 버리지 않아요. 뒤 걸음의 상담이 바뀌지 않게 따로 연 창에서 봐요(KT에도 용량 단추가 나오게 용량폰을 넣어 줘요).
    {
      const cp = await page.context().newPage();
      cp.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
      await cp.route('**/pc/api/sales/data*', async r => {
        const u = new URL(r.request().url());
        u.searchParams.delete('have');
        const res = await r.fetch({ url: u.toString() });
        const j = await res.json();
        if (j.snap) j.snap.car.KT.devs.push(...j.snap.car.SKT.devs.filter(d => d[0].startsWith('SM-C')));
        await swap(r, { response: res, json: j });
      });
      await cp.goto(`${base}/pc/#consult`);
      await cp.locator('#car').selectOption('SKT');
      await cp.locator('#typ').selectOption('chg');
      await cp.locator('#devq').click();
      await cp.locator('#devq').pressSequentially('용량');
      await cp.locator('.cs-list .cs-list-item', { hasText: '용량폰 256G' }).click();
      const cmpTo = async car => {
        await cp.locator(`#csResult .cs-cmp tr[data-c="${car}"] .cs-car`).click();
        await cp.waitForFunction(c => document.getElementById('car').value === c, car);
        return cp.locator('#typ').inputValue();
      };
      check2((await cmpTo('KT')) === 'mnp', '용량폰 기변에서 KT 줄을 눌렀는데 유형이 이동이 아니에요');
      for (const [what, tryIt] of [
        ['요금제를 바꿔', async () => cp.locator('#plan').selectOption(await cp.locator('#plan').evaluate(e => [...e.options].map(o => o.value).find(v => v && v !== e.value)))],
        ['색상을 골라', () => cp.locator('.cs-f[data-f="devq"] ~ .cs-col button').first().click()],
        ['결제를 바꿔', () => cp.locator('#pay').selectOption('할부')],
        ['용량 단추를 눌러', () => cp.locator('.cs-f[data-f="devq"] ~ .cs-caps button[aria-pressed="false"]').first().click()],
      ]) {
        await tryIt();
        const back = await cmpTo('SKT');
        check2(back === 'chg', `기변 손님이 KT 줄에서 ${what} 보고 SK 줄로 돌아왔는데 유형이 '${back}'예요`);
        if (back !== 'chg') await cp.locator('#typ').selectOption('chg');
        await cmpTo('KT');
      }
      await cp.close();
    }
    // 전체 점검 CONSULT-2 · CALC-1 · PAPER-3 · CALC-2: 부가3은 목록에서 고른 이름만 받아요(찾던 글이 0원짜리 부가로 남지 않게).
    {
      const wonOf = t => Number(String(t).replace(/[^\d]/g, ''));
      const a3 = page.locator('#a3');
      const a3Rows = page.locator('.cs-f[data-f="a3"] .cs-list .cs-list-item');
      const barBefore = await page.locator('.cs-bar-v').textContent();
      await a3.click();
      await a3.pressSequentially('부가');
      await a3Rows.first().waitFor();
      const a3Sub = await a3Rows.first().locator('.s').textContent();
      check(/^부가\d · [\d,]+원$/.test(a3Sub), `부가3 목록 줄의 요금 글이 '${a3Sub}'예요`);
      await a3.press('Tab');
      check((await a3.inputValue()) === '', `목록에서 고르지 않은 글이 부가3 칸에 남았어요: '${await a3.inputValue()}'`);
      check(await page.locator('#a3Note').isVisible(), '목록에서 고르지 않았는데 부가3 안내가 없어요');
      check(!(await page.locator('#csResult .brk').textContent()).includes('부가3 ·'), '고르지 않은 글이 부가3 줄로 들어갔어요');
      check((await page.locator('.cs-bar-v').textContent()) === barBefore, '고르지 않은 부가3 글에 월 납부가 바뀌었어요');
      await a3.click();
      await a3.pressSequentially('부가');
      await a3Rows.first().waitFor();
      const a3Name = await a3Rows.first().locator('.t').textContent();
      const a3Fee = wonOf((await a3Rows.first().locator('.s').textContent()).split(' · ')[1]);
      await a3Rows.first().click();
      await page.waitForFunction(n => [...document.querySelectorAll('#csResult .brk > span')].some(x => x.textContent === `부가3 · ${n}`), a3Name);
      check(await page.locator('#a3Note').isHidden(), '목록에서 골랐는데 부가3 안내가 남았어요');
      check((await a3.inputValue()) === a3Name, `고른 부가3 칸이 '${await a3.inputValue()}'예요`);
      // 전체 점검 2차 CONSULT-8: 날짜 칸(변경일 · 해지일)은 연도 네 자리까지만 받아요(다섯·여섯 자리 연도는 종이가 못 읽어요).
      const dateMax = await page.locator('#chPlanD, #chPlanD2, #chWdI, [data-chd]').evaluateAll(es => es.map(e => e.getAttribute('max')));
      check(dateMax.length >= 4 && dateMax.every(m => m === '9999-12-31'), `날짜 칸의 가장 늦은 날이 ${JSON.stringify(dateMax)}예요`);
      check(a3Fee > 0 && wonOf(await page.locator('.cs-bar-v').textContent()) === wonOf(barBefore) + a3Fee,
        `부가3을 고른 뒤 월 납부가 ${await page.locator('.cs-bar-v').textContent()}예요(${barBefore} + ${a3Fee})`);
      await a3.fill('');
      await page.waitForFunction(() => !document.querySelector('#csResult .brk').textContent.includes('부가3 ·'));
      check((await page.locator('.cs-bar-v').textContent()) === barBefore, '부가3을 지웠는데 월 납부가 돌아오지 않았어요');
      await a3.press('Escape');
      await a3.evaluate(e => e.blur());
      check((await page.locator('.cs-list:not([hidden])').count()) === 0, '부가3 목록이 열린 채 남았어요');
      // 2차 점검 MFLOWSALE-5: 이름을 보러 다른 창(카톡)으로 잠깐 가도(창이 초점을 잃어도) 치던 글은 그대로예요.
      // 다른 칸으로 옮겨 갈 때는 전처럼 목록에 없는 글을 앞 값으로 돌리고 알려요.
      await a3.click();
      await a3.pressSequentially('부가');
      await a3Rows.first().waitFor();
      await a3.evaluate(e => {
        document.hasFocus = () => false;
        try {
          e.dispatchEvent(new FocusEvent('blur'));
        } finally {
          delete document.hasFocus;
        }
      });
      check2((await a3.inputValue()) === '부가', `창을 잠깐 떠났는데 부가3 칸의 치던 글이 '${await a3.inputValue()}'로 바뀌었어요`);
      check2(await page.locator('#a3Note').isHidden(), '창을 잠깐 떠났는데 부가3 안내(목록에서 골라 주세요)가 나왔어요');
      await a3.press('Tab');
      check((await a3.inputValue()) === '', `목록에서 고르지 않고 다른 칸으로 갔는데 부가3 칸이 '${await a3.inputValue()}'예요`);
      check(await page.locator('#a3Note').isVisible(), '목록에서 고르지 않고 다른 칸으로 갔는데 부가3 안내가 없어요');
      await a3.fill('');
      await a3.press('Escape');
      await a3.evaluate(e => e.blur());
      check((await page.locator('.cs-list:not([hidden])').count()) === 0, '부가3 목록이 열린 채 남았어요');
    }
    // 화면 U2: 현금이면 견적 칸·띠에 현금가, 3사 비교 기기값 칸은 고른 쪽 금액, 견적 문구 ①·②도 현금가예요.
    await page.locator('#pay').selectOption('현금');
    await page.waitForFunction(() => {
      const d = [...document.querySelectorAll('#csResult .cs-opt .d')];
      return d.length === 2 && d.every(x => x.textContent.startsWith('현금가 '));
    });
    const barD = await page.locator('.cs-bar-d').textContent();
    check(barD.startsWith('현금가 '), `현금인데 띠의 기기값이 '${barD}'예요`);
    check((await page.locator('#csResult .cs-cmp thead').textContent()).includes('기기값'), '3사 비교에 기기값 칸이 없어요');
    const pickD = await page.locator('#csResult .cs-opt > div', { has: page.locator('.pick') }).locator('.d').textContent();
    const ownDev = await page.locator('#csResult .cs-cmp tr.on td.cs-cmp-dev').textContent();
    check(pickD === `현금가 ${ownDev}`, `3사 비교 기기값(${ownDev})이 고른 쪽(${pickD})과 달라요`);
    await page.getByRole('button', { name: '견적 복사' }).click();
    await page.waitForFunction(() => document.getElementById('csCopied').textContent === '복사했어요');
    const cashClip = await page.evaluate(() => navigator.clipboard.readText());
    const cashLine = cashClip.split('\n').find(l => l.startsWith('①')) || '';
    check(cashLine.startsWith('① 공시지원금: 현금가 '), `현금 견적 문구 ① 줄이 '${cashLine}'예요`);
    // 화면 U2: [견적 복사]를 하면 최근 견적에 남아요.
    const loadSum = await page.locator('details.cs-load > summary').textContent();
    check(loadSum.includes('최근 견적 1'), `불러오기 카드 요약이 '${loadSum}'예요`);
    const brkBefore = await page.locator('#csResult .brk').textContent();
    await page.locator('#pay').selectOption('할부');
    await page.locator('#dcT').selectOption('선');
    await page.locator('#csResult .cs-opt > div:nth-child(2) .pick').waitFor();
    const brkAfter = await page.locator('#csResult .brk').textContent();
    check(brkAfter !== brkBefore && brkAfter.includes('월 할부금 (24개월)'), '할부 24 · 선약을 골라도 내역이 그대로예요');
    for (const d of await page.locator('#csResult .cs-opt .d').allTextContents()) check(d.startsWith('할부원금 '), `할부인데 견적 칸 작은 글이 '${d}'예요`);
    await openFold(page, '요금제 변경 시');
    const chPlan = await page.locator('#chPlan option').evaluateAll(os => os.map(o => o.value).filter(Boolean));
    check(chPlan.length > 0, '바꿀 요금제 칸이 비었어요');
    await page.locator('#chPlan').selectOption(chPlan[chPlan.length - 1]);
    await page.locator('#csResult .cs-planbox .cs-tot').waitFor();
    check((await page.locator('#csResult table.cs-plan thead th').count()) > 2, '월 납부 표 머리 칸이 둘뿐이에요');
    check((await page.locator('#csResult .cs-planbox').textContent()).includes('월 합계'), '월 납부 표에 월 합계가 없어요');
    await page.getByRole('button', { name: '견적 복사' }).click();
    await page.waitForFunction(() => document.getElementById('csCopied').textContent !== '');
    const copied = await page.locator('#csCopied').textContent();
    check(copied === '복사했어요', `견적 복사가 '${copied}'예요`);
    const clip = await clipAfter(page, cashClip);
    check(clip.split('\n')[0].startsWith('[SK '), `견적 문구 첫 줄이 '${clip.split('\n')[0]}'예요`);
    // clip_both_sides(설치 전 점검 MONEY-3): 선택약정 + 자동 카드가면 ①·②에 들어간 카드가가 달라요. 견적 문구가 어느 쪽 금액인지 둘 다 말해요.
    await openFold(page, '카드');
    await page.locator('#card').selectOption('제휴카드');
    await page.locator('#csInfo .cs-card').waitFor();
    await page.getByRole('button', { name: '견적 복사' }).click();
    const cardClip = await clipAfter(page, clip);
    const cardLine = cardClip.split('\n').find(l => l.startsWith('제휴카드 ')) || '';
    const sides = /카드가 ① ([\d,]+)원 · ② ([\d,]+)원 빼고 계산$/.exec(cardLine);
    check2(!!sides && Number(sides[1].replace(/,/g, '')) < Number(sides[2].replace(/,/g, '')), `선택약정 + 자동 카드가인데 견적 문구의 카드 줄이 '${cardLine}'예요`);
    await page.locator('#card').selectOption('없음');
    await page.locator('#csInfo .cs-card').waitFor({ state: 'detached' });
    await page.getByRole('button', { name: '견적 복사' }).click();
    check((await clipAfter(page, cardClip)) === clip, '카드를 뺐는데 견적 문구가 카드를 고르기 전 글로 돌아오지 않았어요');
    // 화면 U2: [담기] → 결과판 위 묶음 한 줄. [이어서]는 방금 담은 견적이면 다시 담지 않아요.
    const won = t => Number(String(t).replace(/[^\d]/g, ''));
    await page.locator('.cs-bar').getByRole('button', { name: '담기', exact: true }).click();
    const cartRows = page.locator('.cs-cart li');
    await cartRows.first().waitFor();
    check((await cartRows.count()) === 1, `[담기] 뒤 묶음 줄이 ${await cartRows.count()}개예요`);
    const mTotal = await page.locator('.cs-bar-v').textContent();
    const cartSum = page.locator('.cs-cart .cs-cart-sum strong');
    check((await cartSum.textContent()) === `월 ${mTotal}`, `묶음 합계가 '${await cartSum.textContent()}'예요(월 ${mTotal})`);
    await page.getByRole('button', { name: '이어서 유선 상담' }).click();
    await page.waitForFunction(() => document.getElementById('sk').value === 'w');
    check((await cartRows.count()) === 1, '[이어서]가 방금 담은 견적을 또 담았어요');
    const inetV = (await page.locator('#inet option').evaluateAll(os => os.map(o => o.value).filter(Boolean)))[0];
    await page.locator('#inet').selectOption(inetV);
    await page.locator('.cs-bar:not([hidden])').waitFor();
    const wTotal = await page.locator('.cs-bar-v').textContent();
    await page.getByRole('button', { name: '견적 복사' }).click();
    const wClip = await clipAfter(page, clip);
    await page.locator('.cs-bar').getByRole('button', { name: '담기', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('.cs-cart li').length === 2);
    check(won(await cartSum.textContent()) === won(mTotal) + won(wTotal),
      `묶음 합계 ${await cartSum.textContent()}가 ${mTotal} + ${wTotal}이 아니에요`);
    await page.locator('.cs-cart').getByRole('button', { name: '한 번에 복사' }).click();
    const cartClip = await clipAfter(page, wClip);
    check(cartClip === `${clip}\n\n${wClip}`, '[한 번에 복사] 글이 두 견적을 빈 줄로 이은 것이 아니에요');
    // 전체 점검 2차 UX-13: 두 줄부터 [비우기]는 한 번 물어요. [아니요]면 그대로예요.
    const cartEmpty = page.locator('.cs-cart').getByRole('button', { name: '비우기' });
    const cartAsk = page.locator('dialog.ask', { hasText: '담은 견적 2개를 모두 비울까요?' });
    await cartEmpty.click();
    await cartAsk.waitFor();
    await cartAsk.getByRole('button', { name: '아니요', exact: true }).click();
    await cartAsk.waitFor({ state: 'detached' });
    check((await cartRows.count()) === 2, `[아니요]인데 담은 견적이 ${await cartRows.count()}줄이에요`);
    await cartRows.first().getByRole('button', { name: '빼기' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.cs-cart li').length === 1);
    // 한 줄은 [빼기]와 같아 묻지 않고 바로 비워요.
    await cartEmpty.click();
    await page.waitForFunction(() => document.querySelector('.cs-cart').hidden);
    check((await page.locator('dialog.ask').count()) === 0, '한 줄 [비우기]인데 물어봤어요');
    // [예]면 모두 비워요.
    const putBtn = page.locator('.cs-bar').getByRole('button', { name: '담기', exact: true });
    await putBtn.click();
    await putBtn.click();
    await page.waitForFunction(() => document.querySelectorAll('.cs-cart li').length === 2);
    await cartEmpty.click();
    await cartAsk.waitFor();
    // 2차 점검 MSEAMPC-4: 묻는 사이 새 자료가 들어와 [상담]을 다시 그려도 [예]면 지금 보이는 묶음이 비어요.
    await newDataNow(page);
    await cartAsk.getByRole('button', { name: '예', exact: true }).click();
    check2(await page.waitForFunction(() => document.querySelector('.cs-cart').hidden, null, { timeout: 5_000 }).then(() => true, () => false),
      '[비우기] 물음 사이 새 자료가 들어왔는데 [예] 뒤에도 보이는 화면에 담은 견적이 남았어요');
    check((await page.evaluate(() => sessionStorage.getItem('gp_sales_cart'))) === '[]', '[예]인데 담은 견적이 남았어요');
    // 세컨에서도 [이어서 유선 상담]이 있어요(세컨 다음 세컨은 없어요).
    await page.locator('#sk').selectOption('s');
    await devq.fill('');
    await devq.pressSequentially('시험');
    await page.locator('.cs-list .cs-list-item').first().click();
    const planS = (await page.locator('#plan option').evaluateAll(os => os.map(o => o.value).filter(Boolean)))[0];
    await page.locator('#plan').selectOption(planS);
    await page.locator('.cs-btns').getByRole('button', { name: '이어서 유선 상담' }).waitFor();
    check((await page.locator('.cs-btns').getByRole('button', { name: '이어서 세컨 상담' }).count()) === 0, '세컨에 [이어서 세컨 상담]이 있어요');
    await page.locator('#sk').selectOption('m');
    await devq.fill('');
    await devq.pressSequentially('시험');
    await page.locator('.cs-list .cs-list-item').first().click();
    await opts.first().waitFor();
    // 화면 U2: [손님 보기] — 큰 글씨 화면(띠와 같은 큰 금액 · 단말 이름). Esc·[닫기]로 닫고 초점은 [손님 보기]로 돌아가요.
    const showBtn = page.locator('.cs-bar').getByRole('button', { name: '손님 보기' });
    const show = page.locator('.cs-show');
    await showBtn.click();
    await show.waitFor();
    check(await show.evaluate(d => d.tagName === 'DIALOG' && d.matches(':modal')), '손님 보기가 모달 대화 창(dialog · showModal)이 아니에요');
    const sr = await show.evaluate(d => {
      const r = d.getBoundingClientRect();
      const e = document.documentElement;
      return [r.left, r.top, r.width, r.height, e.clientWidth, e.clientHeight].map(Math.round);
    });
    check(sr[0] === 0 && sr[1] === 0 && sr[2] === sr[4] && sr[3] === sr[5], `손님 보기가 화면 전체를 덮지 않아요 ${JSON.stringify(sr)}`);
    const bigTxt = await show.locator('.cs-show-big').textContent();
    check(bigTxt === (await page.locator('.cs-bar-v').textContent()), `손님 보기 큰 금액 '${bigTxt}'이 띠 금액과 달라요`);
    const showTitle = await show.locator('h2').textContent();
    const devName = await page.locator('#csResult .dev').first().textContent();
    check(showTitle === devName, `손님 보기 제목 '${showTitle}'이 단말 '${devName}'이 아니에요`);
    check(await page.evaluate(() => document.activeElement.textContent === '닫기'), '손님 보기를 열었는데 초점이 [닫기]가 아니에요');
    await page.keyboard.press('Tab');
    check(await page.evaluate(() => !!document.activeElement.closest('.cs-show')), '손님 보기에서 Tab을 누르니 초점이 뒤 화면으로 나갔어요');
    await page.keyboard.press('Escape');
    await show.waitFor({ state: 'detached' });
    check(await page.evaluate(() => document.activeElement.textContent === '손님 보기'), 'Esc로 닫았는데 초점이 [손님 보기]가 아니에요');
    await showBtn.click();
    await show.getByRole('button', { name: '닫기' }).click();
    await show.waitFor({ state: 'detached' });
    // 묶음이 꽉 차면(20줄) [이어서]는 다음 상담으로 넘어가지 않고 알려요(앞 견적이 사라지지 않게). [빼기]하면 알림이 지워져요.
    await page.evaluate(() => sessionStorage.setItem('gp_sales_cart', JSON.stringify(
      Array.from({ length: 20 }, (_, i) => ({ id: `z${i}`, label: `시험 줄 ${i}`, total: 1000, text: `시험 글 ${i}` })))));
    await page.getByRole('button', { name: '이어서 유선 상담' }).click();
    await page.waitForFunction(() => document.getElementById('csCopied').textContent !== '');
    check((await page.locator('#csCopied').textContent()) === '더 담을 수 없어요(20줄)', `꽉 찬 묶음 알림이 '${await page.locator('#csCopied').textContent()}'예요`);
    check((await page.locator('#sk').inputValue()) === 'm', '묶음이 꽉 찼는데 [이어서]가 다음 상담으로 넘어갔어요');
    check((await cartRows.count()) === 20, `꽉 찬 묶음이 ${await cartRows.count()}줄만 보여요`);
    await cartRows.first().getByRole('button', { name: '빼기' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.cs-cart li').length === 19);
    check((await page.locator('#csCopied').textContent()) === '', '[빼기] 뒤에도 꽉 찼다는 알림이 남았어요');
    // [새 상담](다음 손님)은 담은 견적도 비워요. 하나하나는 최근 견적에 남아 있어요.
    await page.getByRole('button', { name: '새 상담' }).click();
    await page.waitForFunction(() => document.querySelector('.cs-cart').hidden);
    check((await page.evaluate(() => sessionStorage.getItem('gp_sales_cart'))) === '[]', '[새 상담] 뒤에도 묶음이 남았어요');
    await page.locator('#csResult .cs-empty').waitFor();
    check((await devq.inputValue()) === '', `새 상담인데 단말 칸이 '${await devq.inputValue()}'예요`);
    check(await page.evaluate(() => document.activeElement && document.activeElement.id === 'devq'), '[새 상담] 뒤 커서가 단말 찾기 칸이 아니에요');
    check((await page.locator('#csResult .cs-empty').textContent()) === '단말을 검색해서 골라 주세요.', '새 상담 결과 글이 달라요');
    // 전체 점검 2차 CONSULT-14: [새 상담] 뒤에는 커서가 단말 검색 칸에 있어요(손님마다 마우스로 누르지 않게).
    check(await page.evaluate(() => document.activeElement && document.activeElement.id === 'devq'), '[새 상담] 뒤 커서가 단말 검색 칸에 없어요');
    // wx_leave_press(LEFT-12): 해지를 켜 둔 추가판매 글을 지우고 그 칸에서 바로 [새 상담]을 눌러도 한 번에 눌려요. 칸을 떠날 때 다시 그리면
    // 누르던 단추가 새로 만들어져 누른 것이 사라져요.
    await page.locator('#sk').selectOption('w');
    await page.locator('#inet').selectOption(inetV);
    await page.locator('#wx').fill('정수기 렌탈');
    await page.locator('#chWx').check();
    await page.locator('#wx').fill('');
    await page.locator('#csResult').getByRole('button', { name: '새 상담' }).click();
    await page.waitForFunction(() => document.getElementById('inet').value === '', null, { timeout: 5_000 }).catch(() => {});
    check((await page.locator('#inet').inputValue()) === '', '비운 추가판매 칸에서 바로 [새 상담]을 눌렀는데 한 번에 안 눌렸어요');
    check((await page.evaluate(() => window.__gp_pwned)) === undefined, '나쁜 글이 실행됐어요');
    check((await page.locator('#app .error').count()) === 0, '[상담]에 오류 글이 보여요');

    step = '15. consult info: [상담] 단말 사진 · 색상 · 요금제 정보 · 카드';
    // 2차 점검 MFLOWSALE-4: 자료에 색상 목록이 없는 용량(512GB)으로 바꾸면, 고른 색상을 바로 지우지 않고 그 단말 상세가 온 뒤
    // 다시 봐요. 상세에 그 색이 있으면 그대로 눌려 있고, 없으면 지워져요(전체 점검 CONSULT-1). 자료에서 SM-C512 색상을 빼고
    // 그 상세 답은 붙잡아 뒀다가 놓아요. 새로 고침마다 상세 기억이 비어요. 끝나면 길을 풀고 아래 15가 다시 새로 고침해요.
    {
      let colList = ['블랙', '화이트'];
      let colGo = null;
      await page.route('**/pc/api/sales/data*', async r => {
        const u = new URL(r.request().url());
        u.searchParams.delete('have');
        const res = await r.fetch({ url: u.toString() });
        const j = await res.json();
        if (j.snap && j.snap.colors) delete j.snap.colors['SM-C512'];
        await swap(r, { response: res, json: j });
      });
      await page.route('**/pc/api/sales/detail?*', async r => {
        const q = new URL(r.request().url()).searchParams;
        if (q.get('kind') !== 'device' || q.get('code') !== 'SM-C512') return r.continue();
        await new Promise(ok => { colGo = ok; });
        await r.fulfill({ json: { detail: { name: '용량폰 512GB', maker: '삼성', net: '', spec: [], colors: colList.map(c => [c, null]) } } });
      });
      const colPressed = () => page.evaluate(() =>
        [...document.querySelectorAll('.cs-f[data-f="devq"] ~ .cs-col button[aria-pressed="true"]')].map(b => b.textContent).join('|'));
      const capTry = async () => {
        colGo = null;
        await page.reload();
        await page.getByRole('link', { name: '상담', exact: true }).click();
        await page.locator('#sk').selectOption('m');
        await page.locator('#car').selectOption('SKT');
        await devq.click();
        await devq.fill('');
        await devq.pressSequentially('용량');
        await page.locator('.cs-list .cs-list-item', { hasText: '용량폰 256G' }).click();
        await page.locator('.cs-f[data-f="devq"] ~ .cs-col button[data-col="블랙"]').click();
        await page.waitForFunction(() => {
          const b = document.querySelector('.cs-f[data-f="devq"] ~ .cs-col button[data-col="블랙"]');
          return b && b.getAttribute('aria-pressed') === 'true';
        });
        await page.locator('.cs-f[data-f="devq"] ~ .cs-caps button[data-code="SM-C512"]').click();
        await page.waitForFunction(() => document.getElementById('devq').value.includes('SM-C512'));
        for (let i = 0; i < 100 && !colGo; i += 1) await page.waitForTimeout(50);
        check(!!colGo, '512GB 단말 상세를 부르지 않았어요');
        colGo();
        await page.locator('.cs-f[data-f="devq"] ~ .cs-col button').first().waitFor();
        return colPressed();
      };
      const kept = await capTry();
      check2(kept === '블랙', `색상 목록을 아직 모르는 용량으로 바꿨는데 고른 색상이 지워졌어요(눌린 색 '${kept}')`);
      colList = ['화이트'];
      const dropped = await capTry();
      check(dropped === '', `512GB 상세에 없는 색인데 '${dropped}'이(가) 눌려 있어요`);
      check(await page.locator('.cs-f[data-f="devq"] ~ .cs-col .cs-col-hint').isVisible(), "색상이 지워졌는데 '색상을 골라 주세요'가 없어요");
      await page.unroute('**/pc/api/sales/data*');
      await page.unroute('**/pc/api/sales/detail?*');
    }
    // 새로 고침으로 그림 기억을 비우고, 그 뒤 /pc/sales/img/ 요청을 세요(같은 사진은 한 번만 받아야 해요).
    let imgReq = 0;
    const onImgReq = r => {
      if (r.url().includes('/pc/sales/img/')) imgReq += 1;
    };
    page.on('request', onImgReq);
    await page.reload();
    await page.getByRole('link', { name: '상담', exact: true }).click();
    await page.locator('#sk').selectOption('m');
    await page.locator('#car').selectOption('SKT');
    await devq.click();
    await devq.pressSequentially('시험');
    await page.locator('.cs-list .cs-list-item').first().click();
    await page.waitForFunction(() => {
      const i = document.querySelector('#csInfo .cs-pic img');
      return i && i.complete && i.naturalWidth > 0;
    });
    const pic = page.locator('#csInfo .cs-pic img');
    const src1 = await pic.getAttribute('src');
    check(src1.startsWith('/pc/sales/img/'), `단말 사진 주소가 ${src1}예요`);
    // 화면 U2: 색상 단추는 단말 카드(단말 칸 아래)에 있어요. 사진은 '자세히'에 그대로예요.
    const colBtns = page.locator('.cs-f[data-f="devq"] ~ .cs-col button');
    await colBtns.nth(1).waitFor();
    check((await colBtns.count()) === 2, '색상 단추가 둘이 아니에요');
    check((await page.locator('#csInfo .cs-col').count()) === 0, "색상 단추가 '자세히'에도 남았어요");
    // 전체 점검 CONSULT-1: 고르기 전에는 눌린 색상 단추가 없고 '색상을 골라 주세요'가 보여요(사진만 첫 색으로 대신 보여요).
    const colOn = page.locator('.cs-f[data-f="devq"] ~ .cs-col button[aria-pressed="true"]');
    const colHint = page.locator('.cs-f[data-f="devq"] ~ .cs-col .cs-col-hint');
    check((await colOn.count()) === 0, '색상을 고르지 않았는데 눌린 색상 단추가 있어요');
    check(await colHint.isVisible(), "색상을 고르지 않았는데 '색상을 골라 주세요'가 없어요");
    await colBtns.nth(1).click();
    await page.waitForFunction(() =>
      document.querySelectorAll('.cs-f[data-f="devq"] ~ .cs-col button')[1].getAttribute('aria-pressed') === 'true');
    check((await colHint.count()) === 0, '색상을 골랐는데 안내가 남았어요');
    // 지어낸 세상의 둘째 색은 그림이 없어서 '사진 없음'으로 바뀌어요.
    const src2 = (await pic.count()) ? await pic.getAttribute('src') : null;
    check(src2 !== src1, '색을 바꿔도 사진이 그대로예요');
    check((await page.locator('#csInfo .cs-pic').textContent()).includes('사진 없음'), '그림 없는 색인데 사진 없음이 아니에요');
    await colBtns.nth(0).click();
    await pic.waitFor();
    check((await pic.getAttribute('src')) === src1, '첫 색으로 돌아와도 사진이 달라요');
    await page.locator('#pay').selectOption('할부');
    await page.locator('#pay').selectOption('현금');
    await pic.waitFor();
    check(imgReq === 1, `같은 단말 사진을 ${imgReq}번 받았어요`);
    // 전체 점검 CONSULT-1: 색상을 고른 뒤 다른 단말로 바꾸면 그 색상은 따라가지 않아요(되돌아와도 다시 골라야 해요).
    await colBtns.nth(1).click();
    await page.waitForFunction(() =>
      document.querySelectorAll('.cs-f[data-f="devq"] ~ .cs-col button')[1].getAttribute('aria-pressed') === 'true');
    // keeps_key_focus(설치 전 점검 PCCONSULT-11): 키보드로 색상 단추를 눌러도 커서가 그 단추에 남아요(사라지면 화면 맨 위부터 Tab을 다시 눌러야 해요).
    const keyPress = async (btns, i, attr) => {
      const want = await btns.nth(i).getAttribute(attr);
      await btns.nth(i).focus();
      await page.keyboard.press('Enter');
      for (let n = 0; n < 100 && (await btns.nth(i).getAttribute('aria-pressed')) !== 'true'; n += 1) await page.waitForTimeout(20);
      const at = await page.evaluate(k => (document.activeElement ? document.activeElement.getAttribute(k) || document.activeElement.tagName : ''), attr);
      check(at === want && (await btns.nth(i).getAttribute('aria-pressed')) === 'true', `키보드로 '${want}' 단추를 눌렀더니 커서가 '${at}'에 있어요`);
    };
    for (const i of [0, 1]) await keyPress(colBtns, i, 'data-col');
    const devCol = await devq.inputValue();
    await page.locator('#car').selectOption('KT');
    await devq.fill('');
    await devq.pressSequentially('img');
    await page.locator('.cs-list .cs-list-item', { hasText: 'onerror=window.__gp_pwned=6' }).click();
    await page.waitForFunction(() => document.getElementById('devq').value.includes('onerror'));
    check((await colOn.count()) === 0, '그 색상이 없는 단말로 바꿨는데 눌린 색상 단추가 있어요');
    await page.locator('#car').selectOption('SKT');
    await devq.fill('');
    await devq.pressSequentially('시험');
    await page.locator('.cs-list .cs-list-item').first().click();
    await page.waitForFunction(d => document.getElementById('devq').value === d, devCol);
    await colBtns.nth(1).waitFor();
    check((await colOn.count()) === 0, '다른 단말에 다녀왔는데 앞에서 고른 색상이 남아 있어요');
    check(await colHint.isVisible(), "색상이 비었는데 '색상을 골라 주세요'가 없어요");
    await colBtns.nth(0).click();
    await pic.waitFor();
    await page.locator('#csInfo .cs-pi .pch').first().waitFor();
    check((await page.locator('#csInfo .cs-pi').first().textContent()).includes('통화'), '요금제 정보에 통화가 없어요');
    check((await page.locator('.cs-detail > h3').textContent()) === '자세히', "정보 칸 머리가 '자세히'가 아니에요");
    await openFold(page, '카드');
    await page.locator('#card').selectOption('제휴카드');
    // 사장님 기본 검사 ①: 카드 종류는 카드사별 묶음 이름표로 나뉘고, 이름 앞 [카드사]는 안 보여요.
    await page.locator('#cardSel optgroup').first().waitFor({ state: 'attached' });
    const cardGroups = await page.locator('#cardSel optgroup').evaluateAll((gs) => gs.map((g) => g.label));
    check(JSON.stringify(cardGroups) === JSON.stringify(['신한', '현대']), `카드 묶음 이름표: ${JSON.stringify(cardGroups)}`);
    const cardTexts = await page.locator('#cardSel option').evaluateAll((os) => os.map((o) => o.textContent));
    check(cardTexts.length >= 2 && cardTexts.every((t) => !t.includes('[')), `카드 이름에 [카드사]가 남았어요: ${JSON.stringify(cardTexts)}`);
    await page.locator('#csInfo .cs-card').waitFor();
    check((await page.locator('#csInfo .cs-card').getByRole('button', { name: '주소 복사' }).count()) === 1, '카드 칸에 [주소 복사]가 없어요');
    check((await page.locator('#csInfo .cs-card a').count()) === 0, '카드 신청 주소가 링크예요');
    // 화면 U2: 같은 기종의 다른 용량은 단말 카드의 용량 단추로 바꿔요.
    await devq.fill('');
    await devq.pressSequentially('용량');
    await page.locator('.cs-list .cs-list-item', { hasText: '용량폰 256G' }).click();
    const caps = page.locator('.cs-f[data-f="devq"] ~ .cs-caps button');
    await caps.nth(1).waitFor();
    const capTexts = await caps.allTextContents();
    check(capTexts.join('/') === '256GB/512GB', `용량 단추가 '${capTexts.join('/')}'예요`);
    check((await caps.nth(0).getAttribute('aria-pressed')) === 'true', '고른 256GB 단추가 눌린 모양이 아니에요');
    // 전체 점검 CONSULT-6: 용량 단추는 고른 요금제를 기본값으로 되돌리지 않아요(같은 조건으로 용량만 견줘요).
    const capPlans = await page.locator('#plan option').evaluateAll(os => os.map(o => o.value).filter(Boolean));
    const capPlan0 = await page.locator('#plan').inputValue();
    const capPlan = capPlans.find(v => v !== capPlan0);
    check(!!capPlan, '용량폰에 고를 다른 요금제가 없어요');
    await page.locator('#plan').selectOption(capPlan);
    await page.waitForFunction(v => document.getElementById('plan').value === v, capPlan);
    await caps.nth(1).click();
    await page.waitForFunction(() => document.getElementById('devq').value.includes('SM-C512'));
    await page.waitForFunction(() =>
      document.querySelectorAll('.cs-f[data-f="devq"] ~ .cs-caps button')[1].getAttribute('aria-pressed') === 'true');
    check((await caps.nth(0).getAttribute('aria-pressed')) === 'false', '256GB 단추가 아직 눌린 모양이에요');
    check((await page.locator('#plan').inputValue()) === capPlan, `용량 단추를 누르니 고른 요금제가 '${await page.locator('#plan').inputValue()}'로 바뀌었어요(${capPlan})`);
    for (const i of [0, 1]) await keyPress(caps, i, 'data-code');
    page.off('request', onImgReq);
    check((await page.evaluate(() => window.__gp_csp.length)) === 0, '[상담] 정보 칸에서 CSP 위반이 났어요');
    check((await page.evaluate(() => window.__gp_pwned)) === undefined, '나쁜 글이 실행됐어요');

    step = '15-2. consult layout: 넓으면 두 칸(입력 · 결과판) · 좁으면 한 줄, 표 머리 글·카드 칸 이름이 쪼개지지 않음 · 판 밖으로 넘치지 않음';
    const layout = async width => {
      await page.setViewportSize({ width, height: 1000 });
      return page.evaluate(() => {
        const cols = getComputedStyle(document.querySelector('.consult')).gridTemplateColumns.split(' ').length;
        const th = document.querySelector('#csResult .cs-cmp thead th');
        const r = document.createRange();
        r.selectNodeContents(th);
        const lines = el => {
          const rr = document.createRange();
          rr.selectNodeContents(el);
          return rr.getClientRects().length;
        };
        const label = [...document.querySelectorAll('.cs-card .brk > span')].find(x => x.textContent === '온라인 신청');
        // 판(입력·결과·정보·즐겨찾기) 밖으로 넘치는 글·표가 없어야 해요(넓은 표는 제 상자 안에서 가로로 밀어요).
        const over = [...document.querySelectorAll('.consult > *, .cs-side > *')]
          .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.id || el.className).join(',');
        return {
          cols, aside: document.querySelector('#csResult').getBoundingClientRect().width,
          thLines: r.getClientRects().length, labelLines: label ? lines(label) : 0, over,
          // 3사 비교 표는 옆으로 밀지 않아도 '유리' 칸까지 다 보여야 해요.
          cmpFits: (b => b.scrollWidth <= b.clientWidth + 1)(document.querySelector('#csResult .cs-cmp .scroll')),
        };
      });
    };
    const wideView = page.viewportSize();
    // 개통실은 왼쪽 메뉴(220px)가 있어서 [상담] 칸 수는 화면 넓이가 아니라 본문 넓이로 정해요(화면 U1).
    for (const [width, cols, aside] of [[1900, 2, 360], [1366, 2, 360], [900, 1, 600]]) {
      const got = await layout(width);
      check(got.cols === cols && got.aside >= aside && got.thLines === 1 && got.labelLines === 1 && got.over === '' && got.cmpFits,
        `${width}px 배치: 칸 ${got.cols}개 · 오른쪽 폭 ${Math.round(got.aside)}px · '통신사' 머리 글 ${got.thLines}줄 · '온라인 신청' ${got.labelLines}줄 · 넘친 판 [${got.over}] · 비교 표 다 보임 ${got.cmpFits}`);
    }
    await page.setViewportSize(wideView);
    await shot(page, 'consult-1700', 1700);
    await shot(page, 'consult-1300', 1300);
    await shot(page, 'consult-900', 900);

    step = '15-3. consult bar: 늘 보이는 월 납부 띠(넓으면 오른쪽 위 · 좁으면 아래) · 단말 목록이 띠보다 위 · 견적이 없으면 숨음';
    const barBox = () => page.evaluate(() => {
      const r = document.querySelector('.cs-bar').getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, h: window.innerHeight };
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    // 단말·요금제는 15에서 골라 둔 그대로예요. 입력 칸 맨 끝까지 내려도 띠가 보여야 해요.
    await page.locator('.cs-form > .cs-fs:not([hidden])').last().scrollIntoViewIfNeeded();
    let bar = await barBox();
    check(bar.top >= 0 && bar.bottom <= bar.h, `1280px: 띠가 창 밖이에요(${Math.round(bar.top)}~${Math.round(bar.bottom)} / ${bar.h})`);
    check(await page.locator('.cs-bar').getByRole('button', { name: '견적 복사' }).isVisible(), '띠에 [견적 복사]가 안 보여요');
    await page.setViewportSize({ width: 390, height: 800 });
    await page.evaluate(() => window.scrollTo(0, 0));
    bar = await barBox();
    check(Math.abs(bar.bottom - bar.h) <= 2, `390px: 띠가 아래에 붙지 않았어요(${Math.round(bar.bottom)} / ${bar.h})`);
    await devq.click();
    await devq.fill('');
    await devq.pressSequentially('시험');
    await page.locator('.cs-list .cs-list-item').first().waitFor();
    const zs = await page.evaluate(() => [document.querySelector('.cs-list:not([hidden])'), document.querySelector('.cs-bar')]
      .map(e => Number(getComputedStyle(e).zIndex)));
    check(zs[0] > zs[1], `단말 목록(z ${zs[0]})이 띠(z ${zs[1]})보다 아래예요`);
    await page.locator('.cs-list .cs-list-item').first().click();
    await opts.first().waitFor();
    await page.setViewportSize(wideView);
    await page.getByRole('button', { name: '새 상담' }).click();
    await page.locator('#csResult .cs-empty').waitFor();
    check(!(await page.locator('.cs-bar').isVisible()), '견적이 없는데 띠가 보여요');

    step = '16. consult refresh: [다시 확인] 새 자료 알림 · 즐겨찾기';
    await openFold(page, '카드');
    await page.locator('#card').selectOption('없음');
    await page.locator('#car').selectOption('SKT');
    await devq.fill('');
    await devq.pressSequentially('시험');
    await page.locator('.cs-list .cs-list-item').first().click();
    await page.locator('#pay').selectOption('할부');
    await opts.first().waitFor();
    const devBefore = await devq.inputValue();
    const planBefore = await page.locator('#plan').inputValue();
    const optBefore = await page.locator('#csResult .cs-opt').textContent();
    // 손님 보기를 연 채 새 자료가 들어오면 다시 그려서 닫혀요(옛 금액을 손님에게 보이지 않게).
    await page.locator('.cs-bar').getByRole('button', { name: '손님 보기' }).click();
    await page.locator('.cs-show').waitFor();
    await server.command('sales bump SKT 1234500');
    await page.locator('.cs-head').getByRole('button', { name: '다시 확인' }).dispatchEvent('click');
    await page.locator('.cs-banner').waitFor();
    check((await page.locator('.cs-show').count()) === 0, '새 자료가 들어왔는데 손님 보기가 그대로예요');
    check((await page.locator('.cs-banner').textContent()).includes('새 자료가 들어왔어요'), '새 자료 띠 글이 달라요');
    // 점검 UX-10: 새 자료로 다시 그릴 때는 커서를 단말 찾기 칸으로 끌어가지 않아요(적던 칸의 커서를 빼앗지 않게).
    check(await page.evaluate(() => !document.activeElement || document.activeElement.id !== 'devq'), '새 자료로 다시 그리면서 커서를 단말 찾기 칸으로 옮겼어요');
    // 화면 U2: 받기에서 바뀐 것이 있으면 머리에 접어 둬요(누르면 줄이 보여요).
    const chgSum = page.locator('.cs-head details.cs-chg > summary');
    await chgSum.waitFor();
    check((await chgSum.textContent()).includes('바뀐 것 '), `바뀐 것 요약이 '${await chgSum.textContent()}'예요`);
    await chgSum.click();
    check((await page.locator('.cs-head details.cs-chg li').count()) > 0, '바뀐 것을 열어도 줄이 없어요');
    const optAfter = await page.locator('#csResult .cs-opt').textContent();
    check(optAfter !== optBefore, '새 자료인데 금액이 그대로예요');
    check((await devq.inputValue()) === devBefore, '새 자료 뒤 단말 칸이 바뀌었어요');
    check((await page.locator('#plan').inputValue()) === planBefore, '새 자료 뒤 요금제 칸이 바뀌었어요');
    await page.locator('.cs-banner').getByRole('button', { name: '닫기' }).click();
    check((await page.locator('.cs-banner').count()) === 0, '띠가 닫히지 않아요');
    await page.locator('.cs-head').getByRole('button', { name: '다시 확인' }).click();
    await page.waitForFunction(() => document.getElementById('csCheck').textContent !== '');
    check((await page.locator('#csCheck').textContent()) === '자료가 그대로예요', '바뀐 게 없는데 글이 달라요');
    // plan_gone_note(설치 전 점검 PCCONSULT-4): 손으로 고른 요금제가 새 자료에서 빠지면(여기서는 관리자가 그 요금제를 숨긴 관리 값을
    // 흉내 내요) 기본 요금제로 바뀌었다고 띠에 알려요. 그 요금제가 있으면 띠 글은 전과 같아요.
    {
      const planVal = () => page.locator('#plan').inputValue();
      const auto = await planVal();
      const other = await page.locator('#plan option').evaluateAll((os, a) => os.map(o => o.value).find(v => v && v !== a), auto);
      await page.locator('#plan').selectOption(other);
      const ids = await page.locator('#benefit option').evaluateAll(os => os.map(o => o.value));
      const hidden = await page.evaluate(async list => {
        const get = u => fetch(u, { cache: 'no-store' }).then(r => r.json());
        const [d, a] = await Promise.all([get('/pc/api/sales/data'), get('/pc/api/sales/admin')]);
        const names = d.snap.car.SKT.plans.filter(p => list.includes(String(p[0]))).map(p => `SK|${p[1]}`);
        return { ...a, rev: 987654, values: { ...a.values, hide: { ...a.values.hide, 요금제: names } } };
      }, ids);
      const adminApi = '**/pc/api/sales/admin*';
      await page.route(adminApi, r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(hidden) }));
      const again = async () => {
        await page.locator('.cs-head').getByRole('button', { name: '다시 확인' }).click();
        await page.locator('.cs-banner').waitFor();
        const t = await page.locator('.cs-banner').textContent();
        await page.locator('.cs-banner').getByRole('button', { name: '닫기' }).click();
        return t;
      };
      const gone = await again();
      check((await planVal()) !== other, '자료에서 빠진 요금제가 그대로 골라져 있어요');
      check(gone.includes(' · 고른 요금제가 자료에서 빠져 기본 요금제로 바뀌었어요'), `고른 요금제가 빠졌는데 띠 글이 '${gone}'예요`);
      await page.unroute(adminApi);
      const back = await again();
      check(!back.includes('요금제'), `고른 요금제가 그대로 있는데 띠 글이 '${back}'예요`);
    }
    // keeps_typing_on_new_data(설치 전 점검 PCCONSULT-6): 적는 중에 새 자료가 들어와 화면을 새로 그려도 커서가 그 칸에 남고, 이어 친
    // 글자가 그 자리에 들어가요(접수 고객명 · 찾기 칸에 치다 만 글 · 접힌 카드 안의 즐겨찾기 이름).
    {
      const at = () => page.evaluate(() => (document.activeElement ? document.activeElement.id : ''));
      await page.locator('section.slip').getByRole('button', { name: '접수', exact: true }).click();
      const cust = page.locator('#slip-cust-name');
      await cust.waitFor();
      await cust.pressSequentially('시험손시험');
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowLeft');
      await newDataNow(page);
      await page.keyboard.type('님');
      check((await cust.inputValue()) === '시험손님시험' && (await at()) === 'slip-cust-name',
        `새 자료가 들어오는 사이 친 글자가 고객명 칸에 없어요('${await cust.inputValue()}', 커서 '${await at()}')`);
      await cust.fill('');
      const devNow = await devq.inputValue();
      await devq.click();
      await devq.fill('');
      await devq.pressSequentially('시');
      await newDataNow(page);
      await page.keyboard.type('험');
      check((await devq.inputValue()) === '시험' && (await at()) === 'devq', `새 자료가 들어오자 치던 단말 이름이 '${await devq.inputValue()}'이(가) 됐어요(커서 '${await at()}')`);
      check((await page.locator('.cs-list:visible .cs-list-item').count()) >= 2, '새 자료가 들어온 뒤 이어 쳐도 단말 목록이 안 보여요');
      await page.locator('.cs-list:visible .cs-list-item').first().click();
      check((await devq.inputValue()) === devNow, `목록에서 고른 단말이 '${await devq.inputValue()}'예요(${devNow})`);
      // 고른 단말이 보이는 칸(치다 만 글이 아님)에 커서만 있었으면 목록을 열지 않아요.
      await newDataNow(page);
      check((await at()) === 'devq' && (await page.locator('.cs-list:visible').count()) === 0 && (await devq.inputValue()) === devNow,
        `새 자료 뒤 단말 칸 모양이 달라졌어요('${await devq.inputValue()}', 커서 '${await at()}')`);
      // 이어 치지 않고 바로 떠나도(Tab · 빈 곳 누름) 새 자료가 없을 때처럼 친 글과 안내가 남아요. 되살린 글은 프로그램이 넣은 값이라
      // change가 오지 않아서, 말없이 앞 단말 이름으로 돌아갔어요(새 눈 검토 PCCONSULT-6).
      for (const [how, leave] of [
        ['Tab을 누르니', () => page.keyboard.press('Tab')],
        ['빈 곳을 누르니', () => page.locator('.cs-head').click({ position: { x: 3, y: 3 } })],
      ]) {
        await devq.click();
        await devq.fill('');
        await devq.pressSequentially('시험');
        await newDataNow(page);
        await leave();
        const left = [await at(), await devq.inputValue(), await page.locator('#devNote').textContent()];
        check(left[0] !== 'devq' && left[1] === '시험' && /^'시험'에 맞는 단말이 \d+개예요\. 칸을 눌러 목록에서 골라 주세요/.test(left[2]),
          `새 자료가 들어온 뒤 바로 ${how} 단말 칸이 '${left[1]}', 안내가 '${left[2]}'예요(커서 '${left[0]}')`);
      }
      // 치다 만 글이 한 단말에만 맞아도 새 자료로 화면을 새로 그리는 것만으로 그 단말로 바뀌지 않아요(지우고 떠나면 앞 단말 그대로예요).
      await devq.click();
      await devq.fill('');
      await devq.pressSequentially('SM-T03');
      await newDataNow(page);
      await devq.fill('');
      await page.keyboard.press('Tab');
      check((await devq.inputValue()) === devNow, `새 자료가 들어오자 치다 만 글로 단말이 '${await devq.inputValue()}'(으)로 바뀌었어요(${devNow})`);
      await openLoad(page);
      await page.locator('#favName').click();
      await page.locator('#favName').pressSequentially('즐겨');
      await newDataNow(page);
      await page.keyboard.type('찾기');
      check((await page.locator('#favName').inputValue()) === '즐겨찾기' && (await at()) === 'favName',
        `새 자료가 들어오자 치던 즐겨찾기 이름이 '${await page.locator('#favName').inputValue()}'이(가) 됐어요(커서 '${await at()}')`);
      await page.locator('#favName').fill('');
      await page.locator('.cs-banner').getByRole('button', { name: '닫기' }).click();
    }
    await page.locator('#car').selectOption('KT');
    await devq.fill('');
    await devq.pressSequentially('시험');
    await page.locator('.cs-list .cs-list-item').first().click();
    await opts.first().waitFor();
    const devKt = await devq.inputValue();
    // 화면 U2: 이 견적을 복사해 최근 견적 맨 위에 두고(아래에서 불러와요), 즐겨찾기는 불러오기 카드 안에 있어요.
    const ktTotal = await page.locator('.cs-bar-v').textContent();
    await page.getByRole('button', { name: '견적 복사' }).click();
    await page.waitForFunction(() => /^최근 견적 [1-9]/.test(document.querySelector('details.cs-load > summary').textContent));
    await openLoad(page);
    // 최근 견적 줄: 위에 이름 · 월 납부, 아래에 때 · [불러오기] · [지우기]가 한 줄(좁은 칸에서도 단추가 따로 떨어지지 않게).
    const rTop = await page.locator('.cs-recent li').first().evaluate(li => {
      const top = s => Math.round(li.querySelector(s).getBoundingClientRect().top);
      const b = [...li.querySelectorAll('button')].map(x => Math.round(x.getBoundingClientRect().top));
      return { t: top('.t'), n: top('.n'), b };
    });
    check(rTop.b.length === 2 && rTop.b[0] === rTop.b[1] && rTop.b[0] > rTop.t && Math.abs(rTop.n - rTop.t) < 4,
      `최근 견적 줄 모양이 흐트러졌어요 ${JSON.stringify(rTop)}`);
    // recent_time_like_other_screens(전체 점검 UX-11): 최근 견적의 때도 다른 화면과 같은 모양(월-일 시:분)이에요.
    const rAt = await page.locator('.cs-recent li').first().locator('.cs-recent-b .sub').textContent();
    check(/^\d\d-\d\d \d\d:\d\d$/.test(rAt), `최근 견적의 때가 '${rAt}'예요`);
    // empty_view_says_loading(전체 점검 UX-9): 화면 칸이 비어 있는 동안에는 '불러오는 중이에요…'가 보이고(CSS), 내용이 붙으면 사라져요.
    const loadingCss = await page.evaluate(() => {
      const el = document.createElement('div');
      el.className = 'view-body';
      document.body.append(el);
      const empty = getComputedStyle(el, '::before').content;
      el.append(document.createElement('p'));
      const filled = getComputedStyle(el, '::before').content;
      el.remove();
      return [empty, filled];
    });
    check(loadingCss[0].includes('불러오는 중이에요') && loadingCss[1] === 'none', `빈 화면 칸의 글이 ${JSON.stringify(loadingCss)}예요`);
    await page.locator('#favName').fill('시험 즐겨찾기');
    await page.getByRole('button', { name: '즐겨찾기 저장' }).click();
    check((await page.locator('#favMsg').textContent()) === '즐겨찾기 저장 · 시험 즐겨찾기', '즐겨찾기 저장 글이 달라요');
    await page.reload();
    await page.getByRole('link', { name: '상담', exact: true }).click();
    await openLoad(page);
    const favRow = page.locator('.cs-favs li', { hasText: '시험 즐겨찾기' });
    await favRow.waitFor();
    check((await page.locator('#car').inputValue()) === 'SKT', '새로 고침 뒤에도 앞 상담이 남았어요');
    // 전체 점검 CONSULT-4: 앞 상담에서 꺼 둔 추가지원금이 즐겨찾기 견적에 섞이지 않아요(저장할 때의 월 납부 그대로).
    await page.locator('#extOn').click();
    await page.waitForFunction(() => document.getElementById('extOn').getAttribute('aria-pressed') === 'false');
    await favRow.getByRole('button', { name: '불러오기' }).click();
    await page.waitForFunction(() => document.getElementById('car').value === 'KT');
    check((await devq.inputValue()) === devKt, `즐겨찾기를 불러도 단말이 '${await devq.inputValue()}'예요`);
    check((await page.locator('#extOn').getAttribute('aria-pressed')) === 'true', '즐겨찾기를 불렀는데 앞 상담에서 끈 추가지원금이 그대로 꺼져 있어요');
    check((await page.locator('.cs-bar-v').textContent()) === ktTotal, `즐겨찾기 월 납부가 ${await page.locator('.cs-bar-v').textContent()}예요(${ktTotal})`);
    check((await page.locator('#favMsg').textContent()) === '즐겨찾기 불러옴 · 시험 즐겨찾기', '불러옴 글이 달라요');
    // 전체 점검 2차 UX-13: 즐겨찾기 [삭제]는 한 번 물어요. [아니요]면 그대로, [예]면 지워요.
    const favAsk = page.locator('dialog.ask', { hasText: "즐겨찾기 '시험 즐겨찾기'을(를) 지울까요?" });
    await favRow.getByRole('button', { name: '삭제' }).click();
    await favAsk.waitFor();
    await favAsk.getByRole('button', { name: '아니요', exact: true }).click();
    await favAsk.waitFor({ state: 'detached' });
    check((await favRow.count()) === 1, '[아니요]인데 즐겨찾기가 지워졌어요');
    check((await page.locator('#favMsg').textContent()) === '즐겨찾기 불러옴 · 시험 즐겨찾기', '[아니요]인데 즐겨찾기 글이 바뀌었어요');
    await favRow.getByRole('button', { name: '삭제' }).click();
    await favAsk.waitFor();
    await favAsk.getByRole('button', { name: '예', exact: true }).click();
    await page.waitForFunction(() => document.getElementById('favMsg').textContent === '즐겨찾기 지움 · 시험 즐겨찾기');
    check((await favRow.count()) === 0, '[예]인데 즐겨찾기가 남았어요');
    // 화면 U2: 최근 견적은 새로 고침해도 남고, [불러오기]하면 같은 단말·월 납부예요.
    await page.getByRole('button', { name: '새 상담' }).click();
    await page.locator('.cs-recent li').first().getByRole('button', { name: '불러오기' }).click();
    await page.waitForFunction(d => document.getElementById('devq').value === d, devKt);
    check((await page.locator('.cs-bar-v').textContent()) === ktTotal, `불러온 견적 월 납부가 ${await page.locator('.cs-bar-v').textContent()}예요(${ktTotal})`);
    const rMsg = await page.locator('#recentMsg').textContent();
    check(rMsg.startsWith('불러왔어요 · ') || rMsg.startsWith('그때 '), `최근 견적 불러온 글이 '${rMsg}'예요`);
    // 그때 단말이 오늘 자료에 없으면 깨지지 않고 알려 줘요.
    await page.evaluate(() => {
      const L = JSON.parse(localStorage.getItem('gp_sales_recent') || '[]');
      const x = JSON.parse(JSON.stringify(L[0]));
      x.o.devc = '없는코드';
      x.label = '없는 단말';
      x.at = Date.now();
      localStorage.setItem('gp_sales_recent', JSON.stringify([x, ...L]));
      // 아래 plan_gone_fav: 저장한 요금제만 오늘 자료에 없는 즐겨찾기.
      const { mode, car, typ, devc, pay, mons, dc } = L[0].o;
      localStorage.setItem('gp_sales_fav', JSON.stringify([{ id: 'f-gone', name: '옛 요금제', o: { mode, car, typ, devc, pay, mons, dc, plan: 999999 } }]));
    });
    await page.reload();
    await page.getByRole('link', { name: '상담', exact: true }).click();
    await openLoad(page);
    // plan_gone_fav(설치 전 점검 PCCONSULT-4): 저장한 요금제가 오늘 자료에 없으면 어느 요금제로 바뀌어 열렸는지 말해요.
    const goneFav = page.locator('.cs-favs li', { hasText: '옛 요금제' });
    await goneFav.getByRole('button', { name: '불러오기' }).click();
    const goneMsg = await page.locator('#favMsg').textContent();
    const goneNow = await page.locator('#plan').inputValue();
    check(!!goneNow && goneMsg === `즐겨찾기 불러옴 · 옛 요금제 · 저장한 요금제가 오늘 자료에 없어 ${goneNow}(으)로 바뀌었어요`,
      `요금제가 없는 즐겨찾기를 불러온 글이 '${goneMsg}'예요(지금 요금제 ${goneNow})`);
    await goneFav.getByRole('button', { name: '삭제' }).click();
    await page.locator('dialog.ask').getByRole('button', { name: '예', exact: true }).click();
    await goneFav.waitFor({ state: 'detached' });
    await page.locator('.cs-recent li', { hasText: '없는 단말' }).getByRole('button', { name: '불러오기' }).click();
    await page.waitForFunction(() => document.getElementById('recentMsg').textContent === '그때 단말이 오늘 자료에 없어요');
    check((await page.locator('#app .error').count()) === 0, '[상담]에 오류 글이 보여요');

    step = '16-1z. 다시 해 보기: 자료 없는 [상담]의 [다시 확인] · 못 그린 화면의 [다시 해 보기] · 같은 메뉴 다시 누르기';
    // 전체 다시 점검 P2·I1: 처음 연 창이라 [상담] 자료가 없어요. 자료 받기가 실패하면 '자료 없음' 칸이 보이고,
    // 서버가 돌아온 뒤 [다시 확인]을 누르면 [상담] 화면이 그려져야 해요.
    {
      const nd = await openPage(browser, errors);
      await nd.page.goto(`${base}/pc`);
      await nd.page.getByRole('button', { name: '관리자' }).click();
      await nd.page.getByLabel('관리자 비밀번호').fill('735190');
      await nd.page.getByRole('button', { name: '로그인' }).click();
      const down = body => r => r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify(body) });
      const dataDown = '**/pc/api/sales/data*';
      await nd.page.route(dataDown, down({ error: { code: 'sales_down', message: '지금은 못 받아요' } }));
      await nd.page.getByRole('link', { name: '상담', exact: true }).click();
      const noData = nd.page.locator('.cs-nodata');
      await noData.waitFor();
      await nd.page.unroute(dataDown);
      await noData.getByRole('button', { name: '다시 확인', exact: true }).click();
      await nd.page.locator('#car').waitFor({ timeout: COMMAND_MS });
      check((await nd.page.locator('.cs-nodata').count()) === 0, '[다시 확인] 뒤에도 자료 없음 칸이 그대로예요');
      // 화면을 못 그리면 오류 글 옆에 [다시 해 보기]가 있고, 누르면 다시 그려요.
      const supDown = '**/pc/api/suppliers';
      await nd.page.route(supDown, down({ error: { code: 'busy', message: '잠깐 바빠요' } }));
      const supLink = nd.page.getByRole('link', { name: '거래처', exact: true });
      await supLink.click();
      const viewErr = nd.page.locator('section.view .error', { hasText: '잠깐 바빠요' });
      await viewErr.waitFor();
      await nd.page.unroute(supDown);
      await nd.page.locator('section.view').getByRole('button', { name: '다시 해 보기', exact: true }).click();
      await nd.page.locator('table.suppliers').waitFor();
      check((await viewErr.count()) === 0, '[다시 해 보기] 뒤에도 오류 글이 그대로예요');
      // 지금 보는 메뉴를 다시 누르면 다시 그려요(주소가 같아도).
      await nd.page.route(supDown, down({ error: { code: 'busy', message: '잠깐 바빠요' } }));
      await supLink.click();
      await viewErr.waitFor();
      await nd.page.unroute(supDown);
      await supLink.click();
      await nd.page.locator('table.suppliers').waitFor();
      check((await viewErr.count()) === 0, '같은 메뉴를 다시 눌러도 오류 글이 그대로예요');
      await nd.context.close();
    }

    step = '16-2. consult auto check: 못 받은 정보 다시 받기 · 켜 둔 화면의 새 자료 알림 · 서버에 닿지 않아요 줄';
    // 시계를 빨리 돌리는 창(관리자)에서 해요. 정보 칸은 처음 한 번 503이면 '못 불러와요', [다시 확인]으로 서버에 닿으면 다시 받아요.
    const ck = await openPage(browser, errors, c => c.clock.install());
    await ck.page.goto(`${base}/pc`);
    await ck.page.getByRole('button', { name: '관리자' }).click();
    await ck.page.getByLabel('관리자 비밀번호').fill('735190');
    await ck.page.getByRole('button', { name: '로그인' }).click();
    const detailDown = '**/pc/api/sales/detail*';
    await ck.page.route(detailDown, r => r.fulfill({
      status: 503, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'sales_detail_down', message: '지금은 못 받아요' } }),
    }));
    await ck.page.getByRole('link', { name: '상담', exact: true }).click();
    await ck.page.locator('#sk').selectOption('m');
    // SK 공시는 16에서 크게 올려 금액이 0원에 붙어 있어요: 아직 안 건드린 LG로 해요.
    await ck.page.locator('#car').selectOption('LGUPLUS');
    await ck.page.locator('#devq').click();
    await ck.page.locator('#devq').pressSequentially('시험');
    await ck.page.locator('.cs-list .cs-list-item').first().click();
    await ck.page.locator('#csInfo .cs-pi .sub', { hasText: '지금은 정보를 못 불러와요' }).waitFor();
    await ck.page.unroute(detailDown);
    await ck.page.locator('.cs-head').getByRole('button', { name: '다시 확인' }).click();
    await ck.page.locator('#csInfo .cs-pi .pch').first().waitFor({ timeout: COMMAND_MS });
    check((await ck.page.locator('#csInfo .cs-pi', { hasText: '지금은 정보를 못 불러와요' }).count()) === 0,
      '서버에 닿았는데도 요금제 정보가 못 불러와요예요');
    // 아무것도 누르지 않아도 1분쯤마다 확인해서 새 자료 띠가 떠요(창으로 돌아오기 없이).
    await ck.page.locator('#pay').selectOption('할부');
    await ck.page.locator('#csResult .cs-opt strong').first().waitFor();
    const ckOpt = await ck.page.locator('#csResult .cs-opt').textContent();
    await server.command('sales bump LGUPLUS 50000');
    await ck.page.clock.runFor(2 * 60_000);
    await ck.page.locator('.cs-banner').waitFor({ timeout: COMMAND_MS });
    const ckOpt2 = await ck.page.locator('#csResult .cs-opt').textContent();
    check(ckOpt2 !== ckOpt, `저절로 받은 새 자료인데 금액이 그대로예요(${ckOpt2})`);
    // 서버에 닿지 않으면 머리에 줄이 저절로 생기고, 다시 닿으면 저절로 사라져요.
    const salesApi = /\/pc\/api\/sales\/(data|admin)/;
    await ck.page.route(salesApi, r => r.abort());
    await ck.page.clock.runFor(2 * 60_000);
    const ckErr = ck.page.locator('.cs-head .error');
    await ckErr.waitFor({ timeout: COMMAND_MS });
    check((await ckErr.textContent()).startsWith('서버에 닿지 않아요'), `닿지 않을 때 머리 줄이 '${await ckErr.textContent()}'예요`);
    await ck.page.locator('.cs-head').getByRole('button', { name: '다시 확인' }).click();
    await ck.page.waitForFunction(() => document.getElementById('csCheck').textContent === '');
    check((await ck.page.locator('.cs-head .error').count()) === 1, '[다시 확인]이 실패했는데 머리 줄이 하나가 아니에요');
    await ck.page.unroute(salesApi);
    await ck.page.clock.runFor(2 * 60_000);
    await ck.page.waitForFunction(() => document.querySelectorAll('.cs-head .error').length === 0, null, { timeout: COMMAND_MS });
    await closeChecked(ck.context, ck.page, '시계 상담');

    step = '16-3. consult stale: 오늘 자료가 아니면 노란 줄(관리자는 받기 요약까지)';
    // 시험 서버 시계(T0 기준)와 브라우저 시계가 달라서, 두 창 모두 자료 기준 때에 맞춰 브라우저 시계를 고정해요.
    const asofV = await page.evaluate(async () =>
      (await (await fetch('/pc/api/sales/data', { cache: 'no-store' })).json()).snap.v);
    const asofMs = Date.parse(`${String(asofV).replace(' ', 'T')}:00+09:00`);
    check(Number.isFinite(asofMs), `자료 기준 때 '${asofV}'를 못 읽었어요`);
    for (const [later, stale] of [[60_000, false], [2 * 86_400_000, true]]) {
      const sp = await openPage(browser, errors, c => c.clock.setFixedTime(asofMs + later));
      await sp.page.goto(`${base}/pc`);
      await sp.page.getByRole('button', { name: '관리자' }).click();
      await sp.page.getByLabel('관리자 비밀번호').fill('735190');
      await sp.page.getByRole('button', { name: '로그인' }).click();
      await sp.page.getByRole('link', { name: '상담', exact: true }).click();
      await sp.page.locator('.cs-head .cs-asof').waitFor();
      if (stale) {
        await sp.page.locator('.cs-head .cs-stale').waitFor();
        await sp.page.waitForFunction(() => document.querySelector('.cs-head .cs-stale').textContent.includes(' · '));
        const t = await sp.page.locator('.cs-head .cs-stale').textContent();
        check(t.startsWith('오늘 자료가 아니에요 ('), `오늘 자료 아님 줄이 '${t}'예요`);
      } else {
        await sp.page.locator('#sk').waitFor();
        check((await sp.page.locator('.cs-stale').count()) === 0, '오늘 자료인데 오늘 자료가 아니라고 해요');
        // 밤새 켜 둔 PC: 날이 바뀐 뒤 확인(자료 그대로)하면 노란 줄이 생기고 '오늘 바뀐 것'의 '오늘'이 빠져요.
        const chg = sp.page.locator('.cs-head details.cs-chg > summary');
        await chg.waitFor({ timeout: 5000 }).catch(() => {});
        // 관리자 30분 자동 로그아웃에 걸리지 않게 마지막으로 손댄 때도 같이 옮겨요(개통실·직원 PC는 자동 로그아웃이 없어요).
        await sp.page.evaluate(t => localStorage.setItem('gp.pc.active', String(t)), asofMs + 2 * 86_400_000);
        await sp.page.clock.setFixedTime(asofMs + 2 * 86_400_000);
        await sp.page.locator('.cs-head').getByRole('button', { name: '다시 확인' }).click();
        await sp.page.locator('.cs-head .cs-stale').waitFor({ timeout: 10_000 });
        const t2 = await sp.page.locator('.cs-head .cs-stale').textContent();
        check(t2.startsWith('오늘 자료가 아니에요 ('), `날이 바뀐 뒤 오늘 자료 아님 줄이 '${t2}'예요`);
        if (await chg.count()) check(!(await chg.textContent()).startsWith('오늘 '), '날이 바뀌었는데 아직 오늘 바뀐 것이라고 해요');
      }
      await closeChecked(sp.context, sp.page, stale ? '이틀 뒤 상담' : '오늘 상담');
    }

    step = '16-4. consult notes: 서버가 묶은 알림은 한 줄로 보이고 누르면 단말 코드가 펼쳐져요';
    // 최종 점검 SRVSALES-1(검토 반영): 앞 공시를 쓰는 단말이 많은 날 알림이 입력 칸을 밀어내지 않게 서버가 한 줄로 묶어 줘요(t72). 여기서는
    // 그 모양의 답을 넣어 화면만 봐요: 줄바꿈 앞만 보이고, 뒤는 눌러야 보여요.
    {
      const codes = 'SM-T05 · SM-T06 · SM-T07 · SM-T08 · SM-T09';
      const one = 'SK 단말 5개 공시는 12월 4일 14:05 자료예요';
      const zero = 'SK 공시가 대부분 0원으로 왔어요. 공시를 확인하고 상담해요';
      const nt = await openPage(browser, errors);
      await nt.page.route('**/pc/api/sales/data*', async r => {
        const res = await r.fetch();
        const j = await res.json();
        if (j.snap) j.snap.notes = [`${one}\n${codes}`, zero];
        await swap(r, { response: res, json: j });
      });
      await nt.page.goto(`${base}/pc`);
      await nt.page.getByRole('button', { name: '관리자' }).click();
      await nt.page.getByLabel('관리자 비밀번호').fill('735190');
      await nt.page.getByRole('button', { name: '로그인' }).click();
      await nt.page.getByRole('link', { name: '상담', exact: true }).click();
      await nt.page.locator('.cs-head .cs-asof-note', { hasText: zero }).waitFor();
      const fold = nt.page.locator('.cs-head details.cs-asof-note');
      check((await fold.count()) === 1, `접힌 알림이 ${await fold.count()}개예요`);
      check((await fold.locator('summary').textContent()) === one, `접힌 알림 글이 '${await fold.locator('summary').textContent()}'예요`);
      check(!(await fold.getByText(codes, { exact: true }).isVisible()), '누르기 전인데 단말 코드가 보여요');
      await fold.locator('summary').click();
      check(await fold.getByText(codes, { exact: true }).isVisible(), '눌러도 단말 코드가 안 보여요');
      check((await nt.page.locator('.cs-head p.cs-asof-note').allTextContents()).at(-1) === zero, '묶이지 않은 알림이 한 줄 그대로가 아니에요');
      await closeChecked(nt.context, nt.page, '묶은 알림 상담');
    }

    step = '17. sales data tab: [자료] 받기 기록 · 지금 받기 · 달라진 것 · 주소(관리자만)';
    await page.getByRole('link', { name: '자료', exact: true }).click();
    const runRows = page.locator('#sdRuns table.sd-runs tbody tr[data-run]');
    await runRows.first().waitFor();
    const firstRes = await page.locator('#sdRuns td.sd-res').first().textContent();
    check(['성공', '일부 어제 자료'].includes(firstRes), `받기 결과 글이 '${firstRes}'예요`);
    check((await page.locator('#sdSource').count()) === 0, '개통실에게 제로노트 주소 칸이 보여요');
    check((await page.locator('#sdBase').count()) === 0, '개통실에게 주소 입력 칸이 보여요');
    const runsBefore = await runRows.count();
    await page.getByRole('button', { name: '지금 받기' }).click();
    await page.waitForFunction(() => ['받기를 시작했어요', '이미 받는 중이에요', '받기가 끝났어요'].includes(document.getElementById('sdRunsMsg').textContent));
    await page.waitForFunction(n => document.querySelectorAll('#sdRuns table.sd-runs tbody tr[data-run]').length > n
      && !document.querySelector('#sdRuns .row .sub'), runsBefore, { timeout: 30_000 });
    check((await page.locator('#sdRunsMsg').textContent()) === '받기가 끝났어요', '받기가 끝난 글이 없어요');
    await server.command('sales bump KT 777700');
    await page.getByRole('link', { name: '상담', exact: true }).click();
    await page.getByRole('link', { name: '자료', exact: true }).click();
    await page.locator('#sdRun').waitFor();
    const latestRun = await page.locator('#sdRuns tbody tr[data-run]').first().getAttribute('data-run');
    check((await page.locator('#sdRun').inputValue()) === latestRun, '달라진 것이 가장 최근 받기를 고르지 않았어요');
    const supRow = page.locator('#sdChanges table.sd-chg tbody tr', { hasText: '공시' }).first();
    await supRow.waitFor();
    check((await supRow.locator('td').first().textContent()) === 'KT', '공시 줄의 통신사가 KT가 아니에요');
    // 자료 맨 위 요약 줄 · 종류 단추 · 바로가기(화면 U1).
    const sdSum = (await page.locator('p.sd-summary').textContent()) || '';
    check(/받기 성공|받기 일부|받기 실패|안 받았어요|받는 중/.test(sdSum), `자료 요약 줄이 이상해요: ${sdSum}`);
    check(!(await page.locator('#sdRuns thead').textContent()).includes('부름'), '받기 표 머리에 아직 부름이 있어요');
    const chgRows = page.locator('#sdChanges table.sd-chg tbody tr');
    const allCount = await chgRows.count();
    await page.locator('#sdChanges button[data-kind="공시"]').click();
    await page.locator('#sdChanges button[data-kind="공시"][aria-pressed="true"]').waitFor();
    const supCount = await chgRows.count();
    check(supCount >= 1 && supCount <= allCount, `공시 단추 뒤 줄 수가 ${allCount} → ${supCount}이에요`);
    for (const t of await chgRows.locator('td:nth-child(2)').allTextContents()) check(t === '공시', `공시만 보기에 ${t} 줄이 있어요`);
    await page.locator('#sdChanges button[data-kind="all"]').click();
    await page.waitForFunction(n => document.querySelectorAll('#sdChanges table.sd-chg tbody tr').length === n, allCount);
    const hashBefore = await page.evaluate(() => location.hash);
    await page.locator('nav.sd-jumps button[data-jump="sdChanges"]').click();
    check((await page.evaluate(() => location.hash)) === hashBefore, '바로가기가 주소를 바꿨어요');
    const sdAdmin = await openPage(browser, errors);
    await sdAdmin.page.goto(`${base}/pc`);
    await sdAdmin.page.getByRole('button', { name: '관리자' }).click();
    await sdAdmin.page.getByLabel('관리자 비밀번호').fill('735190');
    await sdAdmin.page.getByRole('button', { name: '로그인' }).click();
    await sdAdmin.page.getByRole('link', { name: '자료', exact: true }).click();
    const baseInput = sdAdmin.page.locator('#sdBase');
    await baseInput.waitFor();
    await baseInput.fill('ftp://x');
    await sdAdmin.page.locator('#sdSource').getByRole('button', { name: '저장' }).click();
    await sdAdmin.page.waitForFunction(() => document.getElementById('sdSourceMsg').textContent !== '');
    check((await sdAdmin.page.locator('#sdSourceMsg').textContent()).startsWith('주소 모양이 맞지 않아요'), '나쁜 주소에 오류 글이 없어요');
    await baseInput.fill('https://zn.example.com');
    await sdAdmin.page.locator('#sdSource').getByRole('button', { name: '저장' }).click();
    await sdAdmin.page.waitForFunction(() => document.getElementById('sdSourceMsg').textContent === '저장했어요');
    await sdAdmin.page.locator('#sdSource .sd-now', { hasText: 'zn.example.com' }).waitFor();
    check((await sdAdmin.page.locator('#app .error').count()) === 0, '관리자 [자료]에 오류 글이 보여요');
    await shot(page, 'salesdata-office');
    await closeChecked(sdAdmin.context, sdAdmin.page, '자료 관리자');
    check((await page.locator('#app .error').count()) === 0, '[자료]에 오류 글이 보여요');

    step = '18. sales admin: [자료] 관리 값 고치기(숨기기 · 숫자 칸 · 직접 단말 · 파일로 넣기)';
    const sa = await openPage(browser, errors);
    let addsPuts = 0;
    sa.page.on('request', r => {
      if (r.method() === 'PUT' && r.url().includes('/pc/api/sales/admin/adds')) addsPuts += 1;
    });
    await sa.page.goto(`${base}/pc`);
    await sa.page.getByRole('button', { name: '관리자' }).click();
    await sa.page.getByLabel('관리자 비밀번호').fill('735190');
    await sa.page.getByRole('button', { name: '로그인' }).click();
    await sa.page.getByRole('link', { name: '자료', exact: true }).click();
    const hideFirst = sa.page.locator('#sdHide ul.sd-hide li label').first();
    await hideFirst.waitFor();
    const hideLabel = (await hideFirst.textContent()).trim();
    const hideCode = (hideLabel.match(/\(([^)]+)\)$/) || [])[1];
    check(Boolean(hideCode), `숨기기 첫 줄 글이 '${hideLabel}'예요`);
    const saDevq = sa.page.locator('#devq');
    const devCount = async q => {
      await sa.page.getByRole('link', { name: '상담', exact: true }).click();
      await saDevq.waitFor();
      await saDevq.fill('');
      await saDevq.pressSequentially(q);
      return sa.page.locator('.cs-list .cs-list-item').count();
    };
    check((await devCount(hideCode)) > 0, '숨기기 전에 그 단말이 상담 목록에 없어요');
    await sa.page.getByRole('link', { name: '자료', exact: true }).click();
    await hideFirst.waitFor();
    await sa.page.locator('#sdHide ul.sd-hide li input[type="checkbox"]').first().uncheck();
    await sa.page.locator('#sdHide').getByRole('button', { name: '저장' }).click();
    await sa.page.waitForFunction(() => document.getElementById('sdHideMsg').textContent === '저장했어요');
    check((await sa.page.locator('#sdHide .row .sub').textContent()).endsWith('1개 숨김'), '숨김 수 글이 1개가 아니에요');
    check((await devCount(hideCode)) === 0, '숨긴 단말이 상담 목록에 보여요');
    await sa.page.getByRole('link', { name: '자료', exact: true }).click();
    // hide_save_keeps_server_hidden · hide_refreshes_on_fetch_end · hide_pending_kept_on_fetch_end(실무자 점검 ADMIN-5):
    // 화면을 연 뒤 서버 쪽에서 숨김이 늘어도(받기가 새 항목을 숨기거나 다른 창이 저장) 여기서 [저장]하면 내가 바꾼 체크만
    // 얹어요. 받기가 끝나면 ⑥만 새 값으로 다시 그리고, 저장하지 않은 체크가 있으면 그대로 둬요. 숨김 키는 지어낸 값이에요.
    await hideFirst.waitFor();
    const sdHideBox = sa.page.locator('#sdHide ul.sd-hide li input[type="checkbox"]').first();
    const hideNow = () => sa.page.evaluate(() => fetch('/pc/api/sales/admin', { cache: 'no-store' }).then(r => r.json()).then(j => j.values.hide || {}));
    // 답의 몸까지 읽어요: 안 읽으면 그 요청이 끝나지 않은 것으로 남아, 뒤의 'networkidle' 기다림이 끝나지 않아요.
    const hidePut = value => sa.page.evaluate(v => fetch('/pc/api/sales/admin/hide', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: v }),
    }).then(r => r.text().then(() => r.status)), value);
    const hidePutSeen = () => sa.page.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/pc/api/sales/admin/hide'));
    const hide0 = await hideNow();
    check(Array.isArray(hide0['단말']) && hide0['단말'].length === 1, `숨긴 단말이 1개가 아니에요: ${JSON.stringify(hide0)}`);
    const hideKey = hide0['단말'][0];
    check(!(await sdHideBox.isChecked()), '숨긴 첫 단말의 체크가 켜져 있어요');
    check((await hidePut({ ...hide0, 단말: [hideKey, 'SK|지어낸단말'], 부가: ['SK|지어낸부가'] })) === 200, '숨김을 서버에 직접 넣지 못했어요');
    await sdHideBox.check();
    const hideSaved = hidePutSeen();
    await sa.page.locator('#sdHide').getByRole('button', { name: '저장' }).click();
    check((await hideSaved).status() === 200, '숨기기 저장이 실패했어요');
    const hide1 = await hideNow();
    check(JSON.stringify(hide1['단말']) === JSON.stringify(['SK|지어낸단말']) && JSON.stringify(hide1['부가']) === JSON.stringify(['SK|지어낸부가']),
      `저장이 서버의 다른 숨김을 지웠어요: ${JSON.stringify(hide1)}`);
    await sa.page.waitForFunction(() => document.getElementById('sdHideMsg').textContent === '저장했어요');
    check((await hidePut({ ...hide1, 단말: [...hide1['단말'], hideKey] })) === 200, '숨김을 서버에 직접 넣지 못했어요');
    // [지금 받기]의 답만 '이미 받는 중'으로 바꿔요: 화면은 받기가 끝난 것을 본 것처럼 움직이고, 진짜 받기는 돌지 않아요.
    await sa.page.route('**/pc/api/sales/fetch', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ started: false }) }));
    await sa.page.locator('#sdRuns').getByRole('button', { name: '지금 받기' }).click();
    await sa.page.waitForFunction(() => document.getElementById('sdRunsMsg').textContent === '받기가 끝났어요');
    await sa.page.waitForFunction(() => {
      const b = document.querySelector('#sdHide ul.sd-hide li input[type="checkbox"]');
      return b !== null && !b.checked;
    });
    check((await sa.page.locator('#sdHide .row .sub').textContent()).endsWith('1개 숨김'), '받기가 끝난 뒤 숨김 수 글이 1개가 아니에요');
    await sdHideBox.check();
    check((await hidePut(hide0)) === 200, '숨김을 처음 값으로 되돌리지 못했어요');
    const chgSeen = sa.page.waitForResponse(r => r.url().includes('/pc/api/sales/changes'));
    await sa.page.locator('#sdRuns').getByRole('button', { name: '지금 받기' }).click();
    await chgSeen;
    await sa.page.waitForTimeout(300);
    check(await sdHideBox.isChecked(), '저장하지 않은 체크가 받기 끝에 지워졌어요');
    await sdHideBox.uncheck();
    await sa.page.unroute('**/pc/api/sales/fetch');
    check(JSON.stringify(await hideNow()) === JSON.stringify(hide0), '숨김이 처음 값으로 돌아오지 않았어요');
    const addsGrid = sa.page.locator('#sdAdds table.grid tbody tr');
    await sa.page.locator('#sdAdds').getByRole('button', { name: '줄 더하기' }).waitFor();
    await sa.page.locator('#sdAdds').getByRole('button', { name: '줄 더하기' }).click();
    const addRow = addsGrid.last();
    await addRow.locator('select').nth(0).selectOption('SK');
    await addRow.locator('select').nth(1).selectOption('부가1');
    await addRow.getByLabel('이름', { exact: true }).fill('시험 부가');
    await addRow.getByLabel('월요금', { exact: true }).fill('abc');
    await sa.page.locator('#sdAdds').getByRole('button', { name: '저장' }).click();
    await sa.page.waitForFunction(() => document.getElementById('sdAddsMsg').textContent !== '');
    check((await sa.page.locator('#sdAddsMsg').textContent()).endsWith('월요금이 숫자가 아니에요'), '숫자가 아닌 월요금에 오류 글이 없어요');
    check(addsPuts === 0, '틀린 표인데 서버를 불렀어요');
    const xdevRows = sa.page.locator('#sdXdev table.grid tbody tr');
    check((await xdevRows.first().getByLabel('펫네임', { exact: true }).inputValue()) === '<img src=x onerror=window.__gp_pwned=6>폰',
      '나쁜 펫네임이 글자 그대로가 아니에요');
    await sa.page.locator('#sdXdev').getByRole('button', { name: '줄 더하기' }).click();
    const xRow = xdevRows.last();
    await xRow.locator('select').nth(0).selectOption('SK');
    await xRow.locator('select').nth(1).selectOption('5G');
    await xRow.getByLabel('제조사', { exact: true }).fill('삼성');
    await xRow.getByLabel('펫네임', { exact: true }).fill('시험폰');
    await xRow.getByLabel('모델명', { exact: true }).fill('SM-T000N');
    await xRow.getByLabel('출고가', { exact: true }).fill('990,000');
    await xRow.getByLabel('출시일', { exact: true }).fill('2026-12-01');
    await sa.page.locator('#sdXdev').getByRole('button', { name: '저장' }).click();
    await sa.page.waitForFunction(() => document.getElementById('sdXdevMsg').textContent !== '');
    check((await sa.page.locator('#sdXdevMsg').textContent()) === '저장했어요', `직접 단말 저장 글이 '${await sa.page.locator('#sdXdevMsg').textContent()}'예요`);
    // salesdata_leave_asks(설치 전 점검 PCADMIN-4 · SRVSALES-X1 · HANDOFFICE-2): 표에 저장 안 한 줄이 있으면 그 수를 표 위에 적고,
    // 메뉴로 떠나기 전에 물어요. [아니요]면 적던 그대로예요. ⑦의 틀린 줄은 그대로고, ⑪은 저장해서 세지 않아요.
    const sdAsk = sa.page.locator('dialog[open]');
    const sdNote = id => sa.page.locator(`#${id} p.dirty-note`).textContent();
    await sa.page.waitForFunction(() => {
      const el = document.querySelector('#sdXdev p.dirty-note');
      return el !== null && el.textContent === '';
    });
    check((await sdNote('sdAdds')) === '저장 안 한 줄 1개', `⑦ 표 위의 글이 '${await sdNote('sdAdds')}'예요`);
    await sa.page.getByRole('link', { name: '상담', exact: true }).click();
    await sdAsk.getByText('저장 안 한 줄 1개의 고친 값이 사라져요. 계속할까요?', { exact: true }).waitFor({ timeout: 5_000 });
    await sdAsk.getByRole('button', { name: '아니요', exact: true }).click();
    await sdAsk.waitFor({ state: 'detached' });
    check((await addRow.getByLabel('이름', { exact: true }).inputValue()) === '시험 부가' && (await addRow.getByLabel('월요금', { exact: true }).inputValue()) === 'abc',
      "[자료]에서 메뉴 물음에 '아니요' 뒤 적던 부가 줄이 사라졌어요");
    // ④의 한 칸을 고쳐도 세요. 되돌리면 세지 않아요.
    const setCell = sa.page.locator('#sdSet table.grid tbody tr').first().getByLabel('KT', { exact: true });
    const setWas = await setCell.inputValue();
    await setCell.fill('시험 요금제');
    check((await sdNote('sdSet')) === '저장 안 한 줄 1개', `④ 표 위의 글이 '${await sdNote('sdSet')}'예요`);
    await setCell.fill(setWas);
    check((await sdNote('sdSet')) === '', `되돌린 ④ 표 위의 글이 '${await sdNote('sdSet')}'예요`);
    // salesdata_conflict_keeps_rows(설치 전 점검 PCADMIN-8 · SRVSALES-9): 표를 연 뒤 다른 PC가 그 표를 저장했으면 저장하지 않고
    // 알려요. 다른 PC가 넣은 줄은 서버에, 여기서 적던 줄은 화면에 그대로예요.
    const adminValues = () => sa.page.evaluate(() => fetch('/pc/api/sales/admin', { cache: 'no-store' }).then(r => r.json()).then(j => j.values));
    const adminPut = (key, value) => sa.page.evaluate(([k, v]) => fetch(`/pc/api/sales/admin/${k}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: v }),
    }).then(r => r.text().then(() => r.status)), [key, value]);
    const adds0 = (await adminValues()).adds;
    check((await adminPut('adds', [...adds0, ['KT', '부가1', '다른 PC 부가', 2000, false, true]])) === 200, '시험 준비: 다른 PC의 부가 저장이 실패했어요');
    await addRow.getByLabel('월요금', { exact: true }).fill('1,000');
    await sa.page.locator('#sdAdds').getByRole('button', { name: '저장' }).click();
    await sa.page.locator('#sdAddsMsg').getByText('다른 곳에서 먼저 저장했어요. 이 표를 적어 둔 뒤 화면을 다시 열어 주세요', { exact: true }).waitFor();
    const adds1 = (await adminValues()).adds;
    check(adds1.length === adds0.length + 1 && adds1[adds1.length - 1][2] === '다른 PC 부가', `다른 PC가 넣은 부가가 사라졌어요: ${JSON.stringify(adds1)}`);
    check((await addRow.getByLabel('이름', { exact: true }).inputValue()) === '시험 부가', '다른 곳에서 먼저 저장했다는 글 뒤 적던 줄이 사라졌어요');
    check((await adminPut('adds', adds0)) === 200, '시험 정리: 부가를 처음 값으로 되돌리지 못했어요');
    // [예]면 버리고 떠나요.
    await sa.page.getByRole('link', { name: '오늘', exact: true }).click();
    await sdAsk.getByText('저장 안 한 줄 1개의 고친 값이 사라져요. 계속할까요?', { exact: true }).waitFor();
    await sdAsk.getByRole('button', { name: '예', exact: true }).click();
    await sa.page.locator('nav.side a.on[data-tab="today"]').waitFor();
    check((await devCount('SM-T000N')) > 0, '직접 넣은 단말이 상담 목록에 없어요');
    await sa.page.getByRole('link', { name: '자료', exact: true }).click();
    const importFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gp-sales-')), 'admin.json');
    fs.writeFileSync(importFile, JSON.stringify({ adds: [['SK', '부가1', '파일 부가', 1000, true, true]] }));
    await sa.page.locator('#sdFile').waitFor({ state: 'attached' });
    // import_backs_up_first(실무자 점검 ADMIN-8): 확인 글이 바뀔 마디 이름을 말하고, [예]를 누르면 넣기 바로 앞에 지금 값을
    // 파일로 먼저 내려받아요(넣기 전 값 그대로).
    const ADMIN_KEY_ORDER = ['set', 'note', 'hide', 'adds', 'insfix', 'combos', 'cardx', 'xdev', 'xsup'];
    const adminNow = () => sa.page.evaluate(() => fetch('/pc/api/sales/admin', { cache: 'no-store' }).then(r => r.json()).then(j => j.values));
    const readJson = async dl => JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
    const beforeImport = await adminNow();
    check(await sa.page.locator('#sdBackupAgain').isHidden(), '넣기 전인데 [넣기 전 값 다시 내려받기]가 보여요');
    // import_keeps_other_tables(SEAMPC-5): 파일에 없는 ⑤에 적고 저장하지 않은 줄은 그대로예요. 파일에 든 표에 그런 줄이 있으면 먼저 물어요.
    const noteCell = sa.page.locator('#sdNote table.grid tbody tr').first().getByLabel('KT', { exact: true });
    const noteWas = await noteCell.inputValue();
    await noteCell.fill('88');
    await sa.page.locator('#sdFile').setInputFiles(importFile);
    const askImport = sa.page.locator('dialog[open]');
    await askImport.getByText('관리 값 1가지(⑦ 부가서비스 칸)를 파일 값으로 바꿀까요? [예]를 누르면 지금 값을 먼저 파일로 내려받아 둬요.', { exact: true }).waitFor();
    const [backupDl] = await Promise.all([sa.page.waitForEvent('download'), askImport.getByRole('button', { name: '예' }).click()]);
    check(/^goodphone-admin-\d{4}-\d{2}-\d{2}-\d{4}\.json$/.test(backupDl.suggestedFilename()), `넣기 전 내려받은 파일 이름이 달라요(${backupDl.suggestedFilename()})`);
    const backup = await readJson(backupDl);
    check(JSON.stringify(Object.keys(backup)) === JSON.stringify(ADMIN_KEY_ORDER), `내려받은 파일의 항목이 달라요(${Object.keys(backup).join(',')})`);
    for (const k of ADMIN_KEY_ORDER) {
      check(JSON.stringify(backup[k]) === JSON.stringify(beforeImport[k]), `내려받은 파일의 ${k}가 넣기 전 값이 아니에요`);
    }
    await sa.page.waitForFunction(() => document.getElementById('sdImportMsg').textContent === '1가지를 넣었어요');
    await sa.page.waitForFunction(() => document.querySelectorAll('#sdAdds table.grid tbody tr').length === 1);
    check((await noteCell.inputValue()) === '88' && (await sdNote('sdNote')) === '저장 안 한 줄 1개', '파일에 없는 ⑤에 적던 줄이 [파일로 넣기] 뒤 사라졌어요');
    // backup_again_after_import(새 눈 점검 ADMIN-8): 브라우저가 저절로 내려받기를 막았어도 되돌릴 파일을 잃지 않게, 넣은 뒤
    // 넣기 전 값을 받아 둔 파일 이름을 알리고 그 자리에서 같은 파일을 다시 받을 수 있어요.
    const backupNote = (await sa.page.locator('#sdBackupNote').textContent()) || '';
    check(backupNote === `넣기 전 값은 ${backupDl.suggestedFilename()} 파일로 내려받아 뒀어요. 내려받기 폴더에 그 파일이 없으면 [넣기 전 값 다시 내려받기]를 눌러요.`,
      `넣은 뒤 넣기 전 값 안내 글이 '${backupNote}'예요`);
    const [againDl] = await Promise.all([sa.page.waitForEvent('download'), sa.page.getByRole('button', { name: '넣기 전 값 다시 내려받기' }).click()]);
    check(againDl.suggestedFilename() === backupDl.suggestedFilename(), `다시 내려받은 파일 이름이 달라요(${againDl.suggestedFilename()})`);
    check(fs.readFileSync(await againDl.path(), 'utf8') === fs.readFileSync(await backupDl.path(), 'utf8'), '다시 내려받은 파일이 넣기 전 값이 아니에요');
    // export_imports_back_unchanged: [지금 값 내려받기]로 받은 파일은 [파일로 넣기]가 아홉 가지 그대로 받아요(서버 검사도 지나요).
    const [nowDl] = await Promise.all([sa.page.waitForEvent('download'), sa.page.locator('#sdExport').click()]);
    await sa.page.waitForFunction(() => document.getElementById('sdImportMsg').textContent === '지금 값을 파일로 내려받았어요');
    const nowFile = await readJson(nowDl);
    check(nowFile.adds.length === 1 && nowFile.adds[0][2] === '파일 부가', '[지금 값 내려받기] 파일에 방금 넣은 부가가 없어요');
    const afterImport = await adminNow();
    await sa.page.locator('#sdFile').setInputFiles(await nowDl.path());
    await askImport.getByText(/^관리 값 9가지\(④ 통신사별 기본값, ⑤ 날 수, ⑥ 보이기·숨기기, ⑦ 부가서비스 칸, /).waitFor();
    check((await askImport.locator('p').first().textContent()).endsWith('내려받아 둬요. 저장 안 한 줄 1개가 없어져요.'), `파일에 든 ⑤에 저장 안 한 줄이 있는데 물음이 '${await askImport.locator('p').first().textContent()}'예요`);
    await Promise.all([sa.page.waitForEvent('download'), askImport.getByRole('button', { name: '예' }).click()]);
    await sa.page.waitForFunction(() => {
      const t = document.getElementById('sdImportMsg').textContent;
      return t !== '' && t !== '지금 값을 파일로 내려받았어요';
    });
    check((await sa.page.locator('#sdImportMsg').textContent()) === '9가지를 넣었어요', `내려받은 파일을 다시 넣은 글이 '${await sa.page.locator('#sdImportMsg').textContent()}'예요`);
    const afterBack = await adminNow();
    for (const k of ADMIN_KEY_ORDER) {
      check(JSON.stringify(afterBack[k]) === JSON.stringify(afterImport[k]), `내려받은 파일을 다시 넣었더니 ${k}가 달라졌어요`);
    }
    await sa.page.waitForFunction(() => document.querySelectorAll('#sdAdds table.grid tbody tr').length === 1);
    check((await addsGrid.first().getByLabel('이름', { exact: true }).inputValue()) === '파일 부가', '파일로 넣은 부가가 표에 없어요');
    await sa.page.waitForFunction(v => document.querySelector('#sdNote table.grid tbody tr [aria-label="KT"]').value === v, noteWas);
    check((await sa.page.locator('#app .error').count()) === 0, '관리 값 화면에 오류 글이 보여요');
    await shot(sa.page, 'salesdata-admin', 1400);
    // salesdata_two_windows(설치 전 점검 SRVSALES-9): 두 창에서 [자료]를 열어 두고 ④의 다른 칸을 고쳐 저장하면, 나중 창은 덮어쓰지
    // 않고 알려요. 그 창에서 다시 열면 앞 창의 값이 보이고 이어서 저장돼요.
    {
      const other = await sa.context.newPage();
      other.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
      await other.goto(`${base}/pc/#salesdata`);
      const cellOf = (p, car) => p.locator('#sdSet table.grid tbody tr').first().getByLabel(car, { exact: true });
      const saveSet = async p => {
        await p.locator('#sdSet').getByRole('button', { name: '저장' }).click();
        await p.waitForFunction(() => document.getElementById('sdSetMsg').textContent !== '');
        return p.locator('#sdSetMsg').textContent();
      };
      await cellOf(other, 'KT').waitFor();
      const set0 = (await adminValues()).set;
      const [skWas, ktWas] = [await cellOf(other, 'SK').inputValue(), await cellOf(other, 'KT').inputValue()];
      await cellOf(sa.page, 'SK').fill('앞 창 요금제');
      check((await saveSet(sa.page)) === '저장했어요', `앞 창의 저장 글이 '${await sa.page.locator('#sdSetMsg').textContent()}'예요`);
      await cellOf(other, 'KT').fill('뒤 창 요금제');
      const late = await saveSet(other);
      check(late === '다른 곳에서 먼저 저장했어요. 이 표를 적어 둔 뒤 화면을 다시 열어 주세요', `뒤 창의 저장 글이 '${late}'예요`);
      check((await cellOf(other, 'KT').inputValue()) === '뒤 창 요금제', '뒤 창에 적던 값이 사라졌어요');
      const set1 = JSON.stringify((await adminValues()).set);
      check(set1.includes('앞 창 요금제') && !set1.includes('뒤 창 요금제'), `앞 창이 저장한 값이 바뀌었어요: ${set1}`);
      await other.getByRole('link', { name: '오늘', exact: true }).click();
      await other.locator('dialog[open]').getByRole('button', { name: '예', exact: true }).click();
      await other.locator('nav.side a.on[data-tab="today"]').waitFor();
      await other.getByRole('link', { name: '자료', exact: true }).click();
      await cellOf(other, 'KT').waitFor();
      check((await cellOf(other, 'SK').inputValue()) === '앞 창 요금제', '다시 연 뒤 창에 앞 창이 저장한 값이 없어요');
      await cellOf(other, 'KT').fill('뒤 창 요금제');
      check((await saveSet(other)) === '저장했어요', `다시 연 뒤 창의 저장 글이 '${await other.locator('#sdSetMsg').textContent()}'예요`);
      check((await adminPut('set', set0)) === 200, '시험 정리: 기본값을 처음 값으로 되돌리지 못했어요');
      await other.reload();
      await cellOf(other, 'KT').waitFor();
      check((await cellOf(other, 'SK').inputValue()) === skWas && (await cellOf(other, 'KT').inputValue()) === ktWas, '되돌린 기본값이 화면에 없어요');
      await other.close();
    }
    // salesdata_answer_in_view(LEFT-18): [저장]은 긴 표 아래에, 알림 글은 표 위에 있어요. 매장 노트북 크기(1366x768)에서 [저장]을 화면 가운데까지
    // 내려서 눌렀을 때, 알림 글이 화면 밖이면 같은 글이 잠깐 뜨는 알림으로 화면 안에 보이고, 화면 안이면 그 자리 글만이에요.
    {
      const addsWas = (await adminValues()).adds;
      const many = Array.from({ length: 30 }, (_, i) => ['SK', '부가1', `가상부가 ${i + 1}`, 1000, true, true]);
      check((await adminPut('adds', many)) === 200, '시험 준비: 부가 30줄을 넣지 못했어요');
      const view = sa.page.viewportSize();
      await sa.page.setViewportSize({ width: 1366, height: 768 });
      /** 답이 적힌 그때 알림 글이 화면 안인지와 떠 있는 알림들(글, 화면 안인지). 그 뒤에는 표를 다시 그려서 자리가 달라져요. */
      const press = async () => JSON.stringify(await sa.page.locator('#sdAdds').getByRole('button', { name: '저장', exact: true }).evaluate(save => new Promise(done => {
        const inView = e => {
          const r = e.getBoundingClientRect();
          return r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight;
        };
        const note = document.getElementById('sdAddsMsg');
        note.textContent = '';
        document.querySelectorAll('.toast').forEach(e => e.remove());
        new MutationObserver((_, seen) => {
          seen.disconnect();
          done({ text: note.textContent, note: inView(note), toasts: [...document.querySelectorAll('.toast')].map(e => [e.textContent, inView(e)]) });
        }).observe(note, { childList: true });
        save.scrollIntoView({ block: 'center' });
        save.focus({ preventScroll: true });
        save.click();
      })));
      const said = (text, note, toasts) => JSON.stringify({ text, note, toasts });
      await sa.page.reload();
      await addsGrid.nth(29).waitFor();
      const far = await press();
      check(far === said('저장했어요', false, [['저장했어요', true]]), `긴 표를 저장한 답이 이렇게 보여요: ${far}`);
      await addsGrid.last().getByLabel('월요금', { exact: true }).fill('abc');
      const wrong = await press();
      check(wrong === said('30번째 줄 월요금이 숫자가 아니에요', false, [['30번째 줄 월요금이 숫자가 아니에요', true]]), `긴 표의 틀린 칸이 이렇게 보여요: ${wrong}`);
      await addsGrid.last().getByLabel('월요금', { exact: true }).fill('1000');
      check((await adminPut('adds', addsWas)) === 200, '시험 정리: 부가를 앞 값으로 되돌리지 못했어요');
      await sa.page.reload();
      await sa.page.waitForFunction(n => document.querySelectorAll('#sdAdds table.grid tbody tr').length === n, addsWas.length);
      const near = await press();
      check(near === said('저장했어요', true, []), `짧은 표를 저장한 답이 이렇게 보여요: ${near}`);
      await sa.page.setViewportSize(view);
    }

    step = '18-1. 390px 폰 너비: 관리자 탭 18개 모두 가로 밀림 없음 · [☰] 메뉴(화면 U1)';
    // tabsFor('admin')의 id 18개(메뉴가 바뀌면 여기도 같이 고쳐요).
    const ADMIN_TAB_IDS = ['today', 'consult', 'slips', 'intake', 'pending', 'confirmed', 'rejected', 'cost', 'stock', 'moves', 'stocktakes',
      'lookup', 'models', 'suppliers', 'salesdata', 'pkimport', 'status', 'settings'];
    await sa.page.setViewportSize({ width: 390, height: 800 });
    const wideTabs = [];
    const junkTabs = [];
    for (const tab of ADMIN_TAB_IDS) {
      await sa.page.evaluate(t => { location.hash = `#${t}`; }, tab);
      await sa.page.locator(`nav.side a.on[data-tab="${tab}"]`).waitFor({ state: 'attached' });
      await sa.page.waitForFunction(() => {
        const v = document.querySelector('section.view .view-body');
        return v !== null && v.childElementCount > 0;
      });
      await sa.page.waitForLoadState('networkidle');
      await narrowCheck(sa.page, tab, wideTabs, junkTabs);
    }
    // 들어가 보는 화면(묶음 보기 · 재고조사 보기 · 이동 보기)도 390px에서 밀리지 않아요(점검 뒤 더함).
    const openSub = async (hash, opener, ready) => {
      await sa.page.evaluate(t => { location.hash = t; }, hash);
      await sa.page.locator(opener).first().click();
      await sa.page.locator(ready).first().waitFor();
      await sa.page.waitForLoadState('networkidle');
    };
    await openSub('#pending', 'table.list tbody tr.click', 'table.units');
    await narrowCheck(sa.page, 'batch', wideTabs, junkTabs);
    await openSub('#stocktakes', 'table.stocktakes tbody button', '.stocktake-group');
    await narrowCheck(sa.page, 'stocktake', wideTabs, junkTabs);
    await openSub('#moves', 'table.moves tbody button', 'table.move-units');
    await narrowCheck(sa.page, 'move', wideTabs, junkTabs);
    check(wideTabs.length === 0 && junkTabs.length === 0,
      `390px에서 가로로 밀리는 탭: ${wideTabs.join(', ') || '없음'} · null·undefined·NaN 글이 보이는 탭: ${junkTabs.join(', ') || '없음'}`);
    await sa.page.locator('button.menu-btn').click();
    await sa.page.locator('aside.side').waitFor({ state: 'visible' });
    await sa.page.locator('nav.side a[data-tab="stock"]').click();
    await sa.page.locator('aside.side').waitFor({ state: 'hidden' });
    await sa.page.locator('nav.side a.on[data-tab="stock"]').waitFor({ state: 'attached' });
    await sa.page.setViewportSize({ width: 1280, height: 800 });

    step = '18-2. [입고하기] 사진 한 장에 상자 여럿: 상품 바코드가 저마다 제 번호에 붙고, 상품 바코드가 가려진 상자만 물어요';
    {
      const D = await import('../test/draw-barcode.mjs');
      await sa.page.locator('nav.side a[data-tab="intake"]').click();
      // boxes: [라벨, 가운데 자리 x, y, 돌린 각도]. 자리는 바코드의 가는 줄(2.5픽셀) 수이고, 사진은 5도 기울여 찍은 것이에요.
      const readPhoto = async (w, h, boxes, others = []) => {
        const img = D.paper(w, h, 120);
        for (const [one, x, y, deg] of boxes) {
          D.paste(img, one, { cx: w / 2 + (x - y * 0.087) * 2.5, cy: h / 2 + (x * 0.087 + y) * 2.5, unit: 2.5, deg: deg + 5, n: 2 });
        }
        await sa.page.getByRole('button', { name: '비우기', exact: true }).click();
        const answer = sa.page.waitForResponse(r => r.url().endsWith('/pc/api/intake/photo'));
        await sa.page.locator('#intake-file').setInputFiles([{ name: '상자.bmp', mimeType: 'image/bmp', buffer: bmp(D.noise(D.blur(img, 0.6), 5)) }, ...others]);
        const { rows } = await (await answer).json();
        await sa.page.waitForFunction(n => document.querySelectorAll('.it-table .number').length === n, rows.length);
        await sa.page.waitForLoadState('networkidle');
        const asked = await sa.page.locator('.it-table tr', { hasText: '어느 상자의 상품 바코드인지 몰라요' }).locator('.number').allTextContents();
        return `${rows.map(r => `${r.number} ${r.gtin}${r.gtin_doubt ? '?' : ''}`).sort().join(' · ')} / 물음 ${asked.join(' · ')}`;
      };
      const three = next => [
        [D.iphoneBox('SQW3RT5YU8P', '0195951419190'), -273, -165, 0],
        [next, 273, -165, 0],
        [D.galaxyBox('SMA175AA1234567Z', 'AXE1234567%', '8806097679431'), 94, 66, 90],
      ];
      const all = await readPhoto(2800, 1300, three(D.iphoneBox('SV7M2K9QXD4', '0195951419206')));
      check(all === '1234567 8806097679431 · QW3RT5YU8P 0195951419190 · V7M2K9QXD4 0195951419206 / 물음 ', `상자 셋: ${all}`);
      // 오른쪽 아이폰의 것이 가려지면 가장 가까운 것은 왼쪽 아이폰의 것이에요. 그 폰만 물어요
      const hidden = await readPhoto(2800, 1300, three(D.cover(D.iphoneBox('SV7M2K9QXD4', '0195951419206'), '0195951419206')));
      check(hidden === '1234567 8806097679431 · QW3RT5YU8P 0195951419190 · V7M2K9QXD4 0195951419190? / 물음 V7M2K9QXD4', `하나를 가린 상자 셋: ${hidden}`);
      // 일련번호가 가려진 상자는 목록에 줄이 없어요. 상품 바코드가 남아서 어느 사진인지 말해요
      const lost = await readPhoto(2800, 1300, three(D.cover(D.iphoneBox('SV7M2K9QXD4', '0195951419206'), 'SV7M2K9QXD4')));
      const more = '상품 바코드가 폰 번호보다 1개 많아요. 번호를 못 읽은 상자가 있으면 그 상자만 따로 찍어 주세요';
      await sa.page.locator('#intake-bad li', { hasText: `상자.bmp: ${more}` }).waitFor({ timeout: 5_000 });
      const lostSaid = await sa.page.locator('#intake-status').textContent();
      check(lost === '1234567 8806097679431 · QW3RT5YU8P 0195951419190 / 물음 ' && lostSaid === `2대를 읽었어요 · ${more}`, `번호를 가린 상자: ${lost} / ${lostSaid}`);
      // 여러 장 가운데 폰 번호가 없는 사진도 어느 것인지 이름으로 말해요
      const side = D.paper(1400, 900, 120);
      D.paste(side, D.cover(D.iphoneBox('SV7M2K9QXD4', '0195951419206'), 'SV7M2K9QXD4'), { cx: 700, cy: 450, unit: 2.5, deg: 5, n: 2 });
      await readPhoto(2800, 1300, three(D.iphoneBox('SV7M2K9QXD4', '0195951419206')), [{ name: '옆면.bmp', mimeType: 'image/bmp', buffer: bmp(D.noise(D.blur(side, 0.6), 5)) }]);
      await sa.page.locator('#intake-bad li', { hasText: '옆면.bmp: 바코드는 읽었는데 폰 번호가 없어요' }).waitFor({ timeout: 5_000 });
      const sideSaid = await sa.page.locator('#intake-status').textContent();
      check(sideSaid === '3대를 읽었어요 · 사진 1장에서는 폰 번호를 못 읽었어요', `폰 번호가 없는 사진을 함께 넣었는데 '${sideSaid}'라고 해요`);
      // 같은 모델만 쌓았으면 네모 코드로만 읽힌 상자(가운데)가 있어도 안 물어요
      const stack = [['SMA175AA10000019', 'AXE1000001G'], ['SMA175AA1000002A', 'AXE1000002H'], ['SMA175AA1000003B', 'AXE1000003I']];
      const same = await readPhoto(1000, 1100, stack.map(([line, square], i) => {
        const one = D.galaxyBox(line, square, '8806097679431');
        return [i === 1 ? D.cover(one, line) : one, 0, (i - 1) * 125, 0];
      }));
      check(same === '1000001 8806097679431 · 1000002 8806097679431 · 1000003 8806097679431 / 물음 ', `같은 모델 셋: ${same}`);
      const sameSaid = await sa.page.locator('#intake-status').textContent();
      check(sameSaid === '3대를 읽었어요', `같은 모델 셋을 모두 읽었는데 '${sameSaid}'라고 해요`);
    }

    step = '18-3. [입고하기] 마흔 줄을 붙이면 화면 밖의 노란 글을 세어 주고 [보기]로 가요. 취소라고 적힌 폰은 넣기 전에 한 번 물어요';
    {
      const p = sa.page;
      let sends = 0;
      const countSends = r => { if (r.method() === 'POST' && r.url().endsWith('/pc/api/intake')) sends += 1; };
      p.on('request', countSends);
      await sa.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
      await p.setViewportSize({ width: 1366, height: 768 });
      await p.getByRole('button', { name: '비우기', exact: true }).click();
      await p.locator('#intake-text').click();
      const forty = Array.from({ length: 40 }, (_, i) => `SM-S942N_256G 블랙 ${i === 32 ? '410033' : 4100101 + i} SKT${i === 24 ? ' 취소' : ''}`);
      await p.evaluate(t => navigator.clipboard.writeText(t), ['거래처: 시험거래처', ...forty].join('\n'));
      await p.keyboard.press('Control+V');
      await p.locator('#intake-go', { hasText: '입고 완료 (40대)' }).waitFor();
      await p.waitForFunction(() => !document.querySelector('.it-table').textContent.includes('보는 중이에요'));
      // 그 번호의 줄이 목록 · 창 · 아래 띠에 안 가리고 보이는지
      const seen = number => p.locator('.it-table tr', { hasText: number }).evaluate(tr => {
        const { left, top, bottom } = tr.getBoundingClientRect();
        return tr.contains(document.elementFromPoint(left + 20, (top + bottom) / 2));
      });
      const now = async () => [await p.locator('#intake-status').textContent(), await p.locator('.it-yellow').textContent(), await seen('4100125'), await seen('0410033')].join(' / ');
      const pasted = await now();
      check(pasted === '40대를 읽었어요 · 노란 글 2대는 봐 주세요 / 노란 글 2대 보기 / false / false', `마흔 줄을 붙인 뒤: ${pasted}`);
      const look = p.locator('.it-yellow').getByRole('button', { name: '보기' });
      await look.click();
      check(await seen('4100125'), '[보기]를 눌렀는데 취소라고 적힌 줄이 안 보여요');
      await look.click();
      check(await seen('0410033'), '[보기]를 두 번 눌렀는데 앞의 0을 채운 줄이 안 보여요');
      await p.keyboard.press('Control+Enter');
      await p.getByRole('button', { name: '빼고 넣기', exact: true }).waitFor({ timeout: 5_000 });
      await p.getByRole('button', { name: '같이 넣기', exact: true }).waitFor({ timeout: 5_000 });
      const asks = await p.locator('#intake-status').textContent();
      check(asks === '아직 안 넣었어요. 취소 · 반품 같은 말이 있는 폰이 1대 있어요. 같이 넣을까요?' && await seen('4100125') && sends === 0, `넣기 전에 묻는 말이 '${asks}'이고 등록이 ${sends}번 갔어요`);
      // 답하기 전에 더 붙이면 묻던 말이 없어져요. 다시 누르면 그냥 넣지 않고 또 물어요
      await p.evaluate(t => navigator.clipboard.writeText(t), 'SM-S942N_256G 블랙 4100199 SKT');
      await p.keyboard.press('Control+V');
      await p.locator('#intake-go', { hasText: '입고 완료 (41대)' }).waitFor();
      check(!(await p.locator('#intake-status').textContent()).includes('같이 넣을까요'), '더 붙였는데 앞의 물음이 그대로 있어요');
      await p.keyboard.press('Control+Enter');
      await p.getByRole('button', { name: '빼고 넣기', exact: true }).waitFor({ timeout: 5_000 });
      const again = await p.locator('#intake-status').textContent();
      check(again === asks && sends === 0, `답을 못 들은 폰이 있는데 다시 묻는 말이 '${again}'이고 등록이 ${sends}번 갔어요`);
      await p.getByRole('button', { name: '비우기', exact: true }).click();
      await p.waitForFunction(() => !document.querySelector('.it-table .number'));
      check(await p.locator('.it-yellow').isHidden() && sends === 0, `목록을 비웠는데 노란 글을 세고 있거나 등록이 ${sends}번 갔어요`);
      p.off('request', countSends);
      await sa.context.clearPermissions();
      await p.setViewportSize({ width: 1280, height: 800 });
    }
    await closeChecked(sa.context, sa.page, '관리 값 관리자');

    step = '12. staff login: 직원은 승인 뒤 [상담] 탭 하나';
    await server.command('door person 직원가 246813 다산');
    const staff = await openPage(browser, errors);
    await staff.page.goto(`${base}/pc`);
    await staff.page.getByRole('button', { name: '직원', exact: true }).click();
    await staff.page.getByLabel('이름').fill('직원가');
    await staff.page.getByLabel('비밀번호(6자리)').fill('246813');
    await staff.page.getByRole('button', { name: '로그인' }).click();
    await staff.page.getByText('관리자 승인을 기다리고 있어요').waitFor();
    const staffAdmin = await openPage(browser, errors);
    await staffAdmin.page.goto(`${base}/pc`);
    await staffAdmin.page.getByRole('button', { name: '관리자' }).click();
    await staffAdmin.page.getByLabel('관리자 비밀번호').fill('735190');
    await staffAdmin.page.getByRole('button', { name: '로그인' }).click();
    await staffAdmin.page.getByRole('link', { name: '설정', exact: true }).click();
    await staffAdmin.page.locator('tr', { hasText: '브라우저 · 대기 · 직원으로' }).waitFor();
    // 맨 위 기다림 칸의 [승인]으로 승인하면 그 칸이 사라져요(화면 U1).
    const staffWait = staffAdmin.page.locator('section.wait-box');
    await staffWait.locator('tr', { hasText: '직원가' }).getByRole('button', { name: '승인' }).click();
    await staffWait.waitFor({ state: 'detached', timeout: 5_000 });
    await closeChecked(staffAdmin.context, staffAdmin.page, '직원 승인 관리자');
    await staff.page.getByRole('link', { name: '상담', exact: true }).waitFor({ timeout: APPROVE_MS });
    check((await staff.page.locator('nav.tabs a').count()) === 3, '직원 탭이 [상담]·[입고하기]·[내 접수] 셋이 아니에요');
    check((await staff.page.locator('nav.tabs a[data-tab="myslips"]').textContent()) === '내 접수', '직원 [내 접수] 탭이 없어요');
    check((await staff.page.locator('header.top h1').textContent()) === '굳폰 상담', '직원 머리 제목이 굳폰 상담이 아니에요');
    await staff.page.waitForFunction(() => document.title === '굳폰 상담');
    // 화면 U2: 직원도 받기에서 바뀐 것을 봐요.
    const staffChg = staff.page.locator('.cs-head details.cs-chg > summary');
    await staffChg.waitFor();
    await staffChg.click();
    check((await staff.page.locator('.cs-head details.cs-chg li').count()) > 0, '직원 [상담]의 바뀐 것에 줄이 없어요');
    await staff.page.goto(`${base}/pc/#stock`);
    await staff.page.locator('nav.tabs a.on[data-tab="consult"]').waitFor();
    check((await staff.page.locator('#app .error').count()) === 0, '직원이 #stock을 쳤을 때 오류 글이 보여요');
    // 판매 ②: 직원은 개통실 [접수] 탭(#slips)을 열 수 없고 [상담]으로 가요.
    await staff.page.goto(`${base}/pc/#slips`);
    await staff.page.locator('nav.tabs a.on[data-tab="consult"]').waitFor();

    // 판매 ② 접수(설계 5-2): [상담] 아래 접수 칸. [접수]로 펼쳐 손님·접수 정보를 넣고, [접수]로 확인 한 장을 본 뒤
    // [접수 확정]으로 보내요. 손님 값은 지어낸 것이에요.
    step = '12-2. 판매 ② 접수(직원): first_fault_focuses_field · serial_check_line · retry_keeps_req_until_edit · summary_matches_sent_sale · staff_slip_flow · nothing_in_storage';
    await server.command('seed slips_demo');
    await server.command('work today 직원가 다산');
    // 12번에서 [상담]이 단가표를 물을 때(출근 전) 서버는 '일하지 않음'을 10분 기억해요. 접수는 그 답이 5초보다
    // 오래됐으면 출근부를 다시 물어요(work::sure). 실제로는 출근을 찍고 접수까지 5초보다 걸리니, 멈춘 시험 시계를 6초 돌려요.
    await server.command('clock add 6000');
    const sp = staff.page;
    const slipPosts = [];
    sp.on('request', r => {
      if (r.method() === 'POST' && r.url().endsWith('/pc/api/slips')) slipPosts.push(r.postDataJSON());
    });
    // 상담: SK 기변, '시험' 단말 첫째.
    const pickQuote = async p => {
      await p.locator('#sk').selectOption('m');
      await p.locator('#car').selectOption('SKT');
      await p.locator('#typ').selectOption({ label: '기변' });
      const q = p.locator('#devq');
      await q.click();
      await q.fill('');
      await q.pressSequentially('시험');
      await p.locator('.cs-list .cs-list-item').first().click();
      await p.locator('#csResult .cs-opt strong').first().waitFor();
    };
    await pickQuote(sp);
    // 판매 ④ no_table: 단가표를 아직 올리지 않은 서버면 상담 단가표 칸은 한 줄 까닭만 보여요(계획 B Review Focus 3).
    await sp.locator('#csPrice .pb-why', { hasText: '단가표가 아직 없어요' }).waitFor();
    const slip = sp.locator('section.slip');
    const slipGo = slip.getByRole('button', { name: '접수', exact: true });
    await slipGo.click();
    await sp.locator('#slip-cust-name').waitFor();
    check((await slip.locator('#slip-as-place').count()) === 0, '직원 접수 칸에 매장 고르기가 있어요');
    // must_marks(전체 점검 SLIP-12): 꼭 채울 칸은 이름 옆에 '필수'가 붙고 칸에 aria-required가 있어요. 안 채워도 되는 칸에는 없어요.
    const mustIds = await slip.locator('.slip-f').evaluateAll(fs => fs.filter(f => {
      const mark = f.querySelector('label .slip-req');
      return mark && mark.textContent === '필수';
    }).map(f => f.dataset.f));
    for (const f of ['cust.name', 'cust.phone', 'cust.rrn', 'deal.agency', 'deal.serial']) check(mustIds.includes(f), `${f} 칸 이름에 '필수'가 없어요`);
    for (const f of ['cust.kind', 'cust.addr', 'deal.usim', 'deal.memo', 'deal.bank']) check(!mustIds.includes(f), `${f} 칸 이름에 '필수'가 붙었어요`);
    check((await sp.locator('#slip-cust-name').getAttribute('aria-required')) === 'true' && (await sp.locator('#slip-deal-agency').getAttribute('aria-required')) === 'true'
      && (await sp.locator('#slip-deal-memo').getAttribute('aria-required')) === null, '꼭 채울 칸의 aria-required가 달라요');
    // sole_agency_prepicked(전체 점검 UX-8): SK 대리점은 AB 하나뿐이라 저절로 골라져 있어요.
    await sp.waitForFunction(() => document.getElementById('slip-deal-agency').value === 'AB');
    // sole_agency_follows_carrier(전체 점검 UX-8): 통신사를 바꾸면 그 통신사의 하나뿐인 대리점(KT는 CD)으로 따라 바뀌고,
    // 돌아오면 다시 AB예요(앞 통신사의 대리점이 남지 않아요).
    await sp.locator('#car').selectOption('KT');
    await sp.locator('#devq').fill('');
    await sp.locator('#devq').pressSequentially('시험');
    await sp.locator('.cs-list .cs-list-item').first().click();
    await sp.locator('#csResult .cs-opt strong').first().waitFor();
    await sp.waitForFunction(() => document.getElementById('slip-deal-agency').value === 'CD');
    await pickQuote(sp);
    await sp.waitForFunction(() => document.getElementById('slip-deal-agency').value === 'AB');
    // first_fault_focuses_field: 고객명이 비면 [접수] 아래 글과 그 칸에 초점, 서버는 부르지 않아요.
    await slipGo.click();
    await slip.locator('.slip-err', { hasText: '고객명을 적어 주세요' }).waitFor();
    check(await sp.evaluate(() => document.activeElement && document.activeElement.id === 'slip-cust-name'), '고객명 칸에 초점이 없어요');
    check(slipPosts.length === 0, '검사에 걸렸는데 서버에 접수를 보냈어요');
    // fault_shows_at_field: 같은 글이 그 칸 바로 아래에도 있고 칸에 표시가 붙어요(긴 칸에서 단추 아래 글이 화면 밖이어도 보이게,
    // 전체 점검 UX-4). 값을 치면 둘 다 사라져요.
    const nameFault = slip.locator('.slip-f[data-f="cust.name"] .slip-fault');
    check((await nameFault.count()) === 1 && (await nameFault.textContent()) === '고객명을 적어 주세요', '고객명 칸 아래에 문제 글이 없어요');
    check((await slip.locator('.slip-fault').count()) === 1 && (await slip.locator('.slip-err').count()) === 1, '문제 글이 칸 아래 하나 · 단추 아래 하나가 아니에요');
    check((await sp.locator('#slip-cust-name').getAttribute('aria-invalid')) === 'true', '문제가 있는 고객명 칸에 표시(aria-invalid)가 없어요');
    // fault_field_outlined(전체 점검 UX-4): 그 표시가 눈에도 보여요(빨간 테두리). 문제가 없는 칸은 그대로예요.
    const BAD_RGB = 'rgb(185, 28, 28)';
    const edgeOf = id => sp.evaluate(i => {
      const c = getComputedStyle(document.getElementById(i));
      return [c.borderTopColor, c.outlineColor, c.outlineStyle];
    }, id);
    const nameEdge = await edgeOf('slip-cust-name');
    check(nameEdge[0] === BAD_RGB && nameEdge[1] === BAD_RGB && nameEdge[2] === 'solid', `문제가 있는 고객명 칸의 테두리가 빨갛지 않아요(${nameEdge.join(' / ')})`);
    check((await edgeOf('slip-cust-phone'))[0] !== BAD_RGB, '문제가 없는 전화번호 칸의 테두리가 빨개요');
    // type_filter_digits: 이름 칸에 숫자를 치면 바로 빠지고 칸 아래에 알려요, 계좌는 숫자·하이픈만(사장님 기본 검사).
    await sp.locator('#slip-cust-name').pressSequentially('손님1시험');
    check((await sp.locator('#slip-cust-name').inputValue()) === '손님시험', '고객명에 친 숫자가 남았어요');
    check((await slip.locator('.slip-fault').count()) === 0 && (await sp.locator('#slip-cust-name').getAttribute('aria-invalid')) === null,
      '값을 쳤는데 칸 아래 문제 글 · 표시가 남았어요');
    check((await edgeOf('slip-cust-name'))[0] !== BAD_RGB, '값을 쳤는데 고객명 칸의 빨간 테두리가 남았어요');
    await slip.locator('.slip-f[data-f="cust.name"] .slip-type-note', { hasText: '숫자는 쓸 수 없어요' }).waitFor();
    await sp.locator('#slip-deal-holder').pressSequentially('홍2길');
    check((await sp.locator('#slip-deal-holder').inputValue()) === '홍길', '예금주에 친 숫자가 남았어요');
    await sp.locator('#slip-deal-account').pressSequentially('12a-3');
    check((await sp.locator('#slip-deal-account').inputValue()) === '12-3', '계좌에 친 글자가 남았어요');
    await sp.locator('#slip-deal-holder').fill('');
    await sp.locator('#slip-deal-account').fill('');
    await sp.locator('#slip-cust-name').fill('손님시험');
    // paste_tidied(설치 전 점검 TEXT-1 · TEXT-2): 붙여 넣은 번호의 +82 · 보이지 않는 글자, 이름의 ㈜는 칸을 떠나면 서버가 받는 꼴로 바뀌어 보여요.
    for (const [id, raw, want] of [['slip-cust-phone', '\u202a+82 10-0000-0000\u202c', '010-0000-0000'], ['slip-deal-holder', '\ufeff㈜가상\u318d나라', '(주)가상·나라']]) {
      await sp.locator(`#${id}`).fill(raw);
      await sp.locator(`#${id}`).press('Tab');
      check2((await sp.locator(`#${id}`).inputValue()) === want, `붙여 넣은 글이 다듬어지지 않았어요(${id}): ${await sp.locator(`#${id}`).inputValue()}`);
      await sp.locator(`#${id}`).fill('');
    }
    // 끝줄은 못 넣는 글이에요: 구분을 바꾸기 전과 뒤의 알림 줄 수가 같아서, 두 번 딸깍한 둘째 것이 [되돌리기]의 자리예요
    const KID_TEXT = '이름: 김아들\n주민번호: 200101-3234567\n대리인: 김가상(부) 010-1234-5678 800101-1234567\n내일 오전에 와요';
    // customer_text_split(설계 2026-12-23 4-4): 손님 글을 이름 칸에 붙이면 칸마다 나눠 들어가고, [되돌리기] 한 번이면 그 칸들만 비워요.
    // 클립보드 쓰기는 권한이 있는 개통실 화면으로 해요(브라우저 하나가 같이 써요).
    {
      const custNow = () => sp.evaluate(() => ['name', 'phone', 'rrn', 'addr'].map(k => document.getElementById(`slip-cust-${k}`).value).join('|'));
      await sp.locator('#slip-cust-name').fill('');
      await page.evaluate(text => navigator.clipboard.writeText(text), '이름: 김가상\n연락처: 010-1234-5678\n주민번호: 900101-1234567\n주소: 가상시 가상구 가상로 12, 101동 202호');
      await sp.locator('#slip-cust-name').press('Control+V');
      const split = slip.locator('.slip-split');
      await split.getByText('이름 · 전화 · 주민번호 · 주소를 나눠 넣었어요', { exact: true }).waitFor();
      check((await custNow()) === '김가상|010-1234-5678|900101-1234567|가상시 가상구 가상로 12, 101동 202호', '붙인 손님 글이 칸마다 나눠 들어가지 않았어요');
      await split.getByRole('button', { name: '되돌리기', exact: true }).click();
      await split.getByText('넣은 칸을 비웠어요', { exact: true }).waitFor();
      check((await custNow()) === '|||', '[되돌리기]를 눌렀는데 나눠 넣은 칸이 비지 않았어요');
      // switch_kind_button: 손님이 미성년자라는 증거가 뚜렷하면 구분은 그대로 두고 단추를 보여요. 누르면 구분을 바꾸고 대리인 칸까지 다시 나눠
      // 넣고, [되돌리기]는 구분까지 되돌려요. 두 번 딸깍해도 그 자리로 온 [되돌리기]가 안 눌려요.
      await page.evaluate(text => navigator.clipboard.writeText(text), KID_TEXT);
      await sp.locator('#slip-cust-name').press('Control+V');
      await split.getByText('손님이 미성년자예요', { exact: true }).waitFor();
      check((await sp.locator('#slip-cust-kind').inputValue()) === '개인', '단추를 누르기 전에 구분이 저절로 바뀌었어요');
      const splitGap = await split.evaluate(e => { const [a, b] = [...e.querySelectorAll('button')].map(x => x.getBoundingClientRect()); return Math.round(b.left - a.right); });
      check(splitGap >= 8, `알림의 단추 둘이 붙어 있어요: ${splitGap}px`);
      await split.getByRole('button', { name: '미성년자로 바꾸고 넣기', exact: true }).dblclick({ position: { x: 20, y: 6 } });
      await split.getByText('구분을 미성년자로 바꿨어요', { exact: true }).waitFor();
      const kidNow = await sp.evaluate(() => ['kind', 'name', 'rrn', 'agent', 'agent_rel', 'agent_phone', 'agent_rrn'].map(k => document.getElementById(`slip-cust-${k}`).value).join('|'));
      check(kidNow === '미성년자|김아들|200101-3234567|김가상|부|010-1234-5678|800101-1234567', '구분을 바꾸고 넣은 칸이 달라요');
      await split.getByRole('button', { name: '되돌리기', exact: true }).click();
      await split.getByText('구분을 개인으로 되돌렸어요', { exact: true }).waitFor();
      check((await sp.locator('#slip-cust-kind').inputValue()) === '개인' && (await sp.locator('#slip-cust-agent').count()) === 0 && (await custNow()) === '|||', '[되돌리기]를 눌렀는데 구분이나 칸이 되돌아오지 않았어요');
      await sp.locator('#slip-cust-name').fill('손님시험');
      // other_customer_stays · guest_text_says_where: 적힌 손님과 이름이 다른 글은 하나도 안 넣고, 칸 밖에 붙이면 어디에 붙일지 말해요.
      await sp.locator('#slip-cust-phone').press('Control+V');
      await split.getByText('적힌 손님과 이름이 달라요. 새 손님이면 칸을 비우고 다시 붙여 주세요', { exact: true }).waitFor();
      check((await custNow()) === '손님시험|||', '다른 손님의 글이 적힌 손님의 칸에 섞였어요');
      await sp.evaluate(() => document.activeElement.blur());
      await sp.keyboard.press('Control+V');
      await sp.locator('.toast', { hasText: '접수의 손님 칸을 누르고 붙여 주세요' }).first().waitFor();
      check((await custNow()) === '손님시험|||', '칸 밖에 붙인 손님 글이 접수에 들어갔어요');
    }
    // addr_popup_fills: [주소 찾기]는 따로 뜨는 작은 창에서 다음 주소 검색을 열고, 고른 주소가 택배주소 칸에 들어가요
    // (사장님 기본 검사 ⑥). 시험은 다음 스크립트를 가짜로 바꿔 밖에 나가지 않아요: 처음엔 못 받는 경우, 다음엔 고르는 경우.
    const DAUM_JS = 'https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js';
    const FAKE_DAUM = "window.daum = { Postcode: function (o) { this.embed = function (el) { var b = document.createElement('button');"
      + " b.type = 'button'; b.textContent = '가짜 주소 고르기'; b.addEventListener('click', function () { o.oncomplete({ zonecode: '01234',"
      + " userSelectedType: 'R', roadAddress: '가상시 가상구 가상로 12', jibunAddress: '가상시 가상구 가상동 34', bname: '가상동',"
      + " buildingName: '가상아파트', apartment: 'Y' }); }); el.appendChild(b); }; } };";
    let daumUp = false;
    await staff.context.route(DAUM_JS, r => (daumUp ? r.fulfill({ contentType: 'text/javascript', body: FAKE_DAUM }) : r.abort()));
    const addrFind = slip.getByRole('button', { name: '주소 찾기', exact: true });
    const [ap1] = await Promise.all([staff.context.waitForEvent('page'), addrFind.click()]);
    await ap1.locator('#addrFail', { hasText: '직접 적어 주세요' }).waitFor();
    check(await ap1.locator('#addrWrap').isHidden(), '다음 스크립트를 못 받았는데 검색 칸이 보여요');
    await ap1.close();
    daumUp = true;
    const [ap2] = await Promise.all([staff.context.waitForEvent('page'), addrFind.click()]);
    const fakePick = ap2.getByRole('button', { name: '가짜 주소 고르기' });
    await fakePick.waitFor();
    check(await ap2.evaluate(() => window.opener === null), '주소 창이 연 화면(손님 정보)에 닿아요');
    check((await ap2.evaluate(() => window.__gp_csp.length)) === 0, '주소 창에서 CSP 위반이 났어요');
    check(await ap2.evaluate(async () => {
      try { await fetch('/pc/api/me'); return false; } catch { return true; }
    }), '주소 창이 서버를 부를 수 있어요(connect-src)');
    // 주소 창(남의 스크립트)이 화면 파일을 새 창으로 열어도 그 창에 손대지 못해요(화면 쪽 COOP).
    const [cut, reach] = await Promise.all([
      staff.context.waitForEvent('page'),
      ap2.evaluate(async () => {
        const w = window.open('/pc/', 'gp_probe');
        if (!w) return 'blocked';
        // 새 창이 열리기 전에는 빈 창이라 손이 닿아요. 컴퓨터가 바쁘면 늦게 열려서, 끊길 때까지 10초 동안 봐요
        for (let k = 0; ; k += 1) {
          await new Promise(r => setTimeout(r, 200));
          let got;
          try { got = typeof w.document.body; } catch { return 'cut'; }
          if (got === 'undefined' || k === 50) return got;
        }
      }),
    ]);
    check(reach === 'cut' || reach === 'undefined', `주소 창이 새로 연 화면 창에 손댈 수 있어요: ${reach}`);
    await cut.close();
    // addr_reclick_same_window(전체 점검 SLIP-2): 주소 창을 닫지 않고 [주소 찾기]를 또 누르면 같은 창이 새 표만 받아요
    // (다시 읽지 않아요). 그래도 고른 주소가 칸에 들어가요: 창이 표를 고를 때 다시 읽어요.
    const addrHash = await ap2.evaluate(() => location.hash);
    const addrPages = staff.context.pages().length;
    await addrFind.click();
    await ap2.waitForFunction(h0 => location.hash !== h0 && /^#[0-9a-f]{16,64}$/.test(location.hash), addrHash);
    check(staff.context.pages().length === addrPages && !ap2.isClosed(), '[주소 찾기]를 또 눌렀더니 주소 창이 새로 떴어요');
    check(await fakePick.isVisible(), '[주소 찾기]를 또 누른 뒤 주소 고르기 칸이 사라졌어요');
    // 다른 탭·다른 창이 보낸 값(표가 다름)은 칸에 넣지 않아요.
    await sp.evaluate(() => {
      const b = new BroadcastChannel('gp-addr');
      b.postMessage({ n: '0'.repeat(32), zone: '99999', type: 'R', road: '남의 주소' });
      b.close();
    });
    await fakePick.click();
    await slip.locator('#slip-addr-note', { hasText: '상세주소(동·호수)를 이어서 적어 주세요' }).waitFor();
    const addrNow = await sp.locator('#slip-cust-addr').inputValue();
    check(addrNow === '[01234] 가상시 가상구 가상로 12 (가상동, 가상아파트)', `주소 찾기로 넣은 택배주소: ${addrNow}`);
    check(await sp.evaluate(() => document.activeElement && document.activeElement.id === 'slip-cust-addr'), '주소를 넣은 뒤 택배주소 칸에 초점이 없어요');
    // addr_box_readable(설치 전 점검 PCSLIP-6): 찾은 주소를 보면서 동·호수를 이어 적게, 택배주소 칸은 한 줄을 다 써요.
    const addrView = sp.viewportSize();
    await sp.setViewportSize({ width: 1366, height: 768 });
    const addrBox = await sp.locator('#slip-cust-addr').evaluate(e => ({ w: e.clientWidth, need: e.scrollWidth }));
    check(addrBox.w >= 300 && addrBox.need <= addrBox.w, `택배주소 칸이 좁아 찾은 주소가 잘려 보여요: ${JSON.stringify(addrBox)}`);
    await sp.setViewportSize(addrView);
    for (let i = 0; i < 40 && !ap2.isClosed(); i++) await sp.waitForTimeout(50);
    check(ap2.isClosed(), '주소를 고른 뒤 주소 창이 닫히지 않았어요');
    await staff.context.unroute(DAUM_JS);
    await sp.locator('#slip-cust-addr').fill('');
    await sp.locator('#slip-cust-phone').fill('01012345678');
    await sp.locator('#slip-cust-rrn').fill('900101-1000000');
    // fault_moves_with_field(전체 점검 UX-4): 다음 문제(대리점)는 그 칸 아래로 옮겨 가고, 고르면 사라져요. 하나뿐이라 저절로
    // 골라진 대리점(전체 점검 UX-8)을 [고르기]로 되돌리면 다시 저절로 고르지 않아요(문제 글이 붙은 칸이 혼자 채워지지 않게).
    check((await sp.locator('#slip-deal-agency').inputValue()) === 'AB', '손님 칸을 적는 동안 저절로 고른 대리점이 바뀌었어요');
    await sp.locator('#slip-deal-agency').selectOption('');
    await slipGo.click();
    const agencyFault = slip.locator('.slip-f[data-f="deal.agency"] .slip-fault');
    await agencyFault.waitFor();
    check((await agencyFault.textContent()) === '대리점을 골라 주세요' && (await slip.locator('.slip-fault').count()) === 1, '대리점 칸 아래 문제 글이 하나가 아니에요');
    check((await sp.locator('#slip-deal-agency').getAttribute('aria-invalid')) === 'true'
      && (await sp.locator('#slip-cust-name').getAttribute('aria-invalid')) === null, '문제 칸 표시가 대리점 칸으로 옮겨 가지 않았어요');
    check((await sp.locator('#slip-deal-agency').inputValue()) === '', '일부러 비운 대리점을 다시 저절로 골랐어요');
    await sp.locator('#slip-deal-agency').selectOption('AB');
    check((await slip.locator('.slip-fault').count()) === 0 && (await slip.locator('.slip-err').count()) === 0
      && (await sp.locator('#slip-deal-agency').getAttribute('aria-invalid')) === null, '대리점을 골랐는데 문제 글 · 표시가 남았어요');
    // serial_note_names_the_phone: 그 번호가 어느 폰인지(부르는 이름 · 색)도 알려요. 이름의 나쁜 글은 글자로만 보여요(셋째 점검 FLOWALL-4).
    await sp.locator('#slip-deal-serial').fill('0000001');
    await sp.locator('#slip-deal-serial').press('Tab');
    await slip.locator('.slip-serial-note', { hasText: `이동 중인 폰이에요(창동에서) · ${PET} 그레이` }).waitFor();
    // serial_check_line: 다른 매장 재고 번호를 적고 칸을 벗어나면 칸 아래에 알려 줘요(막지는 않아요).
    await sp.locator('#slip-deal-serial').fill('0000777');
    await sp.locator('#slip-deal-serial').press('Tab');
    await slip.locator('.slip-serial-note', { hasText: '다른 매장(창동) 재고예요' }).waitFor();
    // serial_flag_clears_note: [일련번호는 개통실이 채워요]를 켜면 일련번호 알림 줄을 지우고, 끄면 다시 알려요(전체 점검 S2C-7).
    const laterBtn = slip.getByRole('button', { name: '일련번호는 개통실이 채워요' });
    await laterBtn.click();
    const noteNow = slip.locator('.slip-serial-note');
    check(!(await noteNow.count()) || (await noteNow.textContent()) === '', '[개통실이 채워요]를 켰는데 일련번호 알림 줄이 남았어요');
    await laterBtn.click();
    await slip.locator('.slip-serial-note', { hasText: '다른 매장(창동) 재고예요' }).waitFor();
    // agency_kept_after_tab_change: [내 접수]에 다녀와도 고른 대리점이 그대로예요(마지막 점검 3).
    await sp.evaluate(() => { location.hash = '#myslips'; });
    await sp.locator('section.slips').waitFor();
    await sp.evaluate(() => { location.hash = '#consult'; });
    await sp.locator('#slip-deal-agency').waitFor();
    await sp.locator('#csResult .cs-opt strong').first().waitFor();
    check((await sp.locator('#slip-deal-agency').inputValue()) === 'AB', '[상담]에 돌아오니 고른 대리점이 지워졌어요');
    check((await sp.locator('#slip-cust-name').inputValue()) === '손님시험', '[상담]에 돌아오니 손님 칸이 지워졌어요');
    await sp.locator('#slip-deal-memo').fill('첫 메모');
    // next_consult_asks_first(전체 점검 UX-1): 접수 정보를 적어 둔 채 [이어서 …]를 누르면 지우기 전에 물어요. [아니요]면 그대로예요.
    await sp.locator('.cs-btns').getByRole('button', { name: '이어서 유선 상담' }).click();
    const nextAsk = sp.locator('dialog.ask', { hasText: '적어 둔 접수 정보를 지우고 이어서 상담할까요? 손님 정보는 그대로 둬요.' });
    await nextAsk.waitFor();
    await nextAsk.getByRole('button', { name: '아니요', exact: true }).click();
    await nextAsk.waitFor({ state: 'detached' });
    check((await sp.locator('#slip-deal-memo').inputValue()) === '첫 메모' && (await sp.locator('#slip-deal-agency').inputValue()) === 'AB'
      && (await sp.locator('#sk').inputValue()) === 'm', '[이어서 …] 물음에 [아니요]인데 접수 정보 · 상담이 바뀌었어요');
    // color_not_carried: 고른 색상은 확인 한 장 '상품' 줄에 실리고, 그 색상이 없는 다른 기종으로 바꾸면 앞 단말의 색상 이름은
    // '상품' 줄에 따라가지 않아요(전체 점검 CONSULT-1). 18번에서 넣은 직접 단말(SM-T000N)은 색상 목록이 없는 기종이에요.
    const spPick = async (q, items) => {
      await sp.locator('#devq').click();
      await sp.locator('#devq').fill('');
      await sp.locator('#devq').pressSequentially(q);
      await items.first().click();
      await sp.locator('#csResult .cs-opt strong').first().waitFor();
    };
    await spPick('폰', sp.locator('.cs-list .cs-list-item').filter({ hasNotText: 'SM-T000N' }));
    const spCol = sp.locator('.cs-f[data-f="devq"] ~ .cs-col button');
    await spCol.nth(1).waitFor();
    await spCol.nth(1).click();
    await sp.waitForFunction(() =>
      document.querySelectorAll('.cs-f[data-f="devq"] ~ .cs-col button')[1].getAttribute('aria-pressed') === 'true');
    const spColName = await spCol.nth(1).textContent();
    const colSum = slip.locator('.slip-sum');
    const prodLine = () => colSum.locator('tr').filter({ has: sp.locator('th', { hasText: /^상품$/ }) }).locator('td').textContent();
    await slipGo.click();
    await colSum.waitFor();
    const prodWith = await prodLine();
    check(spColName !== '' && prodWith.endsWith(` · ${spColName}`), `고른 색상이 확인 한 장 '상품' 줄에 없어요: ${prodWith}`);
    await spPick('SM-T000N', sp.locator('.cs-list .cs-list-item'));
    await colSum.waitFor({ state: 'detached' });
    await slipGo.click();
    await colSum.waitFor();
    const prodOther = await prodLine();
    check(prodOther !== prodWith && !prodOther.includes(spColName), `다른 기종으로 바꿨는데 '상품' 줄에 앞 단말의 색상이 남았어요: ${prodOther}`);
    // 접수 칸을 고치면 확인 한 장이 닫혀요. 상담은 처음 견적('시험' 단말 첫째, 색상 안 고름)으로 되돌려요.
    await sp.locator('#slip-deal-memo').fill('');
    await colSum.waitFor({ state: 'detached' });
    await sp.locator('#slip-deal-memo').fill('첫 메모');
    await pickQuote(sp);
    // sup_edit_mark: 공시지원금을 손으로 고친 견적이면 확인 한 장에 알림 줄이 나오고 특이사항 맨 앞에 표시가 붙어요(막지는 않아요).
    // 칸을 비우면 확인 한 장이 닫히고 표시도 사라져요(전체 점검 CONSULT-15 · CALC-5).
    await sp.locator('#supX').fill('123000');
    await sp.locator('#supX').press('Tab');
    await sp.waitForFunction(() => document.getElementById('supX').classList.contains('ov'));
    // sup_mark_cut_warn: 특이사항을 500자 꽉 채웠으면 표시를 붙이느라 끝이 잘려요. 확인 한 장의 같은 줄에서 몇 자가 잘렸는지 알려요.
    await sp.locator('#slip-deal-note').fill('가'.repeat(500));
    await slipGo.click();
    await colSum.waitFor();
    const supCutT = await colSum.locator('.slip-sup-warn').textContent();
    check(/^공시지원금을 직접 고쳤어요: 자료 [\d,]+원 → 123,000원 · 이 표시를 붙이느라 특이사항 끝 \d+자가 잘렸어요\. 특이사항을 줄여 주세요\.$/.test(supCutT),
      `특이사항이 잘린 접수의 공시 고침 줄: ${supCutT}`);
    await sp.locator('#slip-deal-note').fill('');
    await colSum.waitFor({ state: 'detached' });
    await slipGo.click();
    const supSum = slip.locator('.slip-sum');
    await supSum.waitFor();
    const supWarnT = await supSum.locator('.slip-sup-warn').textContent();
    check(/^공시지원금을 직접 고쳤어요: 자료 [\d,]+원 → 123,000원$/.test(supWarnT), `확인 한 장의 공시 고침 줄: ${supWarnT}`);
    const supNoteT = await supSum.locator('tr', { hasText: '특이사항' }).locator('td').textContent();
    check(/^\[공시 고침: 자료 [\d,]+원 → 123,000원\]$/.test(supNoteT), `공시를 고친 접수의 특이사항: ${supNoteT}`);
    // usim_only_no_sup_mark(2차 점검 MSEAMPC-5): 유심만 접수는 그 단말 돈을 보내지 않으니 공시 고침 줄도, 특이사항 맨 앞 표시도 없어요.
    // 서버에는 남기지 않아요(아래 접수 수를 바꾸지 않게): 보낸 몸만 잡고 지어낸 거절을 준 뒤 그 한 번은 세지 않아요.
    await sp.locator('#slip-deal-usim_only').check();
    await supSum.waitFor({ state: 'detached' });
    await slipGo.click();
    await supSum.waitFor();
    check((await supSum.locator('.slip-sup-warn').count()) === 0 && (await supSum.locator('tr', { hasText: '특이사항' }).count()) === 0,
      `유심만 접수인데 확인 한 장에 공시 고침 표시가 있어요: ${await supSum.textContent()}`);
    let usimSupBody = null;
    await sp.route('**/pc/api/slips', r => {
      if (r.request().method() !== 'POST') return r.continue();
      usimSupBody = r.request().postDataJSON();
      return r.fulfill({ status: 400, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'bad_request', message: '시험이라 받지 않아요' } }) });
    });
    await supSum.getByRole('button', { name: '접수 확정' }).click();
    await slip.locator('.slip-err', { hasText: '시험이라 받지 않아요' }).waitFor();
    await sp.unroute('**/pc/api/slips');
    check(!!usimSupBody && usimSupBody.deal.usim_only === true && !String(usimSupBody.deal.note).startsWith('[공시 고침'),
      `유심만 접수로 보낸 특이사항: ${usimSupBody && JSON.stringify(usimSupBody.deal.note)}`);
    check(slipPosts.length === 1, `유심만 시험 접수 요청이 ${slipPosts.length}번이에요`);
    slipPosts.pop();
    await sp.locator('#slip-deal-usim_only').uncheck();
    await slipGo.click();
    await supSum.waitFor();
    check((await supSum.locator('.slip-sup-warn').count()) === 1, '유심만을 끈 뒤 공시 고침 줄이 돌아오지 않았어요');
    await sp.locator('#supX').fill('');
    await sp.locator('#supX').press('Tab');
    await supSum.waitFor({ state: 'detached' });
    check(slipPosts.length === 0, '확인 한 장만 열었는데 서버에 접수를 보냈어요');
    // retry_keeps_req_until_edit: 서버에 닿지 않으면 [다시 보내기]가 같은 req, 값을 고치면 새 req.
    await sp.route('**/pc/api/slips', async r => {
      if (r.request().method() !== 'POST') return r.continue();
      await new Promise(ok => setTimeout(ok, 800));
      return r.abort();
    });
    // go_locked_while_checking(전체 점검 SLIP-3): [접수]가 인쇄 값을 받는 동안(느린 서버) 단추가 잠기고 한 줄로 알려요.
    let kitGo;
    const kitGate = new Promise(ok => { kitGo = ok; });
    const kitUrl = /\/pc\/api\/forms\/kit(\?|$)/;
    await sp.route(kitUrl, async r => {
      await kitGate;
      await r.continue();
    });
    await slipGo.click();
    const checkingLine = slip.locator('.slip-checking');
    await checkingLine.waitFor();
    check((await checkingLine.textContent()) === '확인하는 중이에요…' && (await checkingLine.getAttribute('role')) === 'status', '확인하는 중 줄이 달라요');
    check(await slipGo.isDisabled(), '확인하는 중인데 [접수]를 또 누를 수 있어요');
    kitGo();
    const sum = slip.locator('.slip-sum');
    await sum.waitFor();
    await sp.unroute(kitUrl);
    check((await checkingLine.count()) === 0, '확인 한 장이 나왔는데 확인하는 중 줄이 남았어요');
    // 위치표를 넣기 전이라 붙일 인쇄 값이 없어요: 못 붙였다는 줄은 못 받았을 때만 보여요(전체 점검 UX-9, 아래 form_wait_gives_up).
    check(!(await sum.textContent()).includes('인쇄 값을 붙이지 못해'), '붙일 인쇄 값이 없는데(위치표 없음) 못 붙였다는 줄이 보여요');
    check((await sum.textContent()).includes('접수하면 고칠 수 없어요. 고칠 것은 개통실에 카톡으로 알려 주세요.'), '확인 한 장에 고칠 수 없다는 글이 없어요');
    check((await sum.locator('.slip-sup-warn').count()) === 0 && (await sum.locator('tr', { hasText: '특이사항' }).count()) === 0, '공시를 되돌렸는데 확인 한 장에 고침 표시가 남았어요');
    await sum.getByRole('button', { name: '접수 확정' }).click();
    // fields_locked_while_sending: 답을 기다리는 동안 칸을 고칠 수 없어요(마지막 점검 2).
    check(await sp.locator('#slip-deal-memo').isDisabled(), '보내는 중에 메모 칸을 고칠 수 있어요');
    check(await sp.locator('#slip-cust-name').isDisabled(), '보내는 중에 고객명 칸을 고칠 수 있어요');
    // sending_line(전체 점검 SLIP-3): 답을 기다리는 동안 눌렸다는 것을 한 줄로 알려요.
    const sendingLine = slip.locator('.slip-sending');
    check((await sendingLine.count()) === 1 && (await sendingLine.textContent()) === '보내는 중이에요…' && (await sendingLine.getAttribute('role')) === 'status',
      '보내는 중인데 알리는 줄이 없어요');
    const retry = slip.getByRole('button', { name: '다시 보내기' });
    await retry.waitFor();
    check((await sendingLine.count()) === 0, '답을 못 받은 뒤에도 보내는 중 줄이 남았어요');
    check(!(await sp.locator('#slip-deal-memo').isDisabled()), '못 보낸 뒤에도 메모 칸이 잠겨 있어요');
    check(slipPosts.length === 1, `[접수 확정] 한 번에 요청이 ${slipPosts.length}번이에요`);
    // logout_after_lost_answer_says_my_slips(2차 점검 MSEAMPC-1): 답을 못 받은 접수가 있으면 [로그아웃]도 [내 접수]부터 보라고
    // 물어요. [아니요]면 그대로예요.
    await sp.getByRole('button', { name: '로그아웃' }).click();
    const lostAsk = sp.locator('dialog.ask');
    await lostAsk.waitFor();
    const lostText = (await lostAsk.locator('.ask-title').textContent()) || '';
    check2(lostText === '보낸 접수가 들어갔을 수 있어요. [내 접수]에서 확인한 뒤 로그아웃할까요?', `답을 못 받은 뒤 [로그아웃] 물음이 '${lostText}'예요`);
    await lostAsk.getByRole('button', { name: '아니요', exact: true }).click();
    await lostAsk.waitFor({ state: 'detached' });
    check((await sp.locator('#slip-cust-name').inputValue()) === '손님시험', '[로그아웃] 물음에 [아니요]인데 접수 칸이 지워졌어요');
    await retry.click();
    await sp.waitForFunction(() => {
      const b = [...document.querySelectorAll('section.slip button')].find(x => x.textContent === '다시 보내기');
      return b && !b.disabled;
    });
    check(slipPosts.length === 2 && slipPosts[1].req === slipPosts[0].req, '[다시 보내기]가 같은 req가 아니에요');
    check((await sp.locator('#slip-cust-name').inputValue()) === '손님시험', '못 보낸 뒤 입력한 값이 사라졌어요');
    // pasted_tab_becomes_space(전체 점검 SLIP-9): 엑셀에서 붙여 넣은 TAB은 빈칸 하나로 바꿔 보내요(아래에서 보낸 몸을 봐요).
    await sp.locator('#slip-deal-memo').fill('고친\t메모');
    check((await sp.locator('#slip-deal-memo').inputValue()) === '고친\t메모', '시험 준비: 메모 칸에 TAB이 들어가지 않았어요');
    check((await sum.count()) === 0, '값을 고쳤는데 확인 한 장이 그대로예요');
    // answer_lost_note_stays: 답을 못 받은 뒤 값을 고쳐도 '앞 접수가 들어갔는지 [내 접수]에서 먼저' 줄이 남아요(전체 점검 S2D-3).
    check((await slip.locator('.slip-unsure', { hasText: '[내 접수]' }).count()) === 1, '답을 못 받은 뒤 값을 고치니 [내 접수] 확인 줄이 사라졌어요');
    await slipGo.click();
    await sum.getByRole('button', { name: '접수 확정' }).click();
    await retry.waitFor();
    check(slipPosts.length === 3 && slipPosts[2].req !== slipPosts[0].req, '값을 고쳤는데 같은 req로 보냈어요');
    check(slipPosts[2].deal.memo === '고친 메모', `고친 메모(TAB은 빈칸으로)로 보내지 않았어요: ${JSON.stringify(slipPosts[2].deal.memo)}`);
    await sp.unroute('**/pc/api/slips');
    // saved_but_answer_broken_keeps_req: 서버는 저장했는데 답 몸이 깨지면 '모름'으로 보고 같은 req를 둬요(마지막 점검 1).
    await sp.route('**/pc/api/slips', async r => {
      if (r.request().method() !== 'POST') return r.continue();
      const res = await r.fetch();
      return r.fulfill({ status: res.status(), contentType: 'application/json', body: '{"slip":' });
    });
    await retry.click();
    await sp.waitForFunction(() => {
      const b = [...document.querySelectorAll('section.slip button')].find(x => x.textContent === '다시 보내기');
      return b && !b.disabled;
    });
    check(slipPosts.length === 4 && slipPosts[3].req === slipPosts[2].req, '답이 깨진 뒤 같은 req가 아니에요');
    check((await server.command('slips count')) === '1', '답이 깨진 접수가 저장되지 않았어요');
    await sp.unroute('**/pc/api/slips');
    // summary_matches_sent_sale: 확인 한 장의 금액 = 보낸 몸의 sale.
    const sale = slipPosts[2].sale;
    const moneyRow = sale.pay === '현금' ? ['현금가', sale.cash] : ['할부원금', sale.P];
    const shown = await sum.locator('tr', { hasText: moneyRow[0] }).locator('td').textContent();
    check(shown === `${Number(moneyRow[1]).toLocaleString('ko-KR')}원`, `확인 한 장의 ${moneyRow[0]} ${shown}이 보낸 값과 달라요`);
    check(Object.keys(sale).length === 23 && sale.car === 'SK' && sale.typ === '기변', '보낸 sale 모양이 약속과 달라요');
    // no_logout_while_sending(2차 점검 MSEAMPC-1): 보내는 중에 [로그아웃]을 누르면 묻지도 로그아웃하지도 않고 한 줄로 알려요
    // (답을 버리면 접수했는지 모른 채 또 접수해요). 답이 오면 접수번호가 그대로 보여요.
    let sendGo;
    const sendGate = new Promise(ok => { sendGo = ok; });
    await sp.route('**/pc/api/slips', async r => {
      if (r.request().method() !== 'POST') return r.continue();
      await sendGate;
      return r.continue();
    });
    let busyOuts = 0;
    const countBusyOut = r => {
      if (r.method() === 'POST' && r.url().endsWith('/pc/api/logout')) busyOuts += 1;
    };
    sp.on('request', countBusyOut);
    // staff_slip_flow: 보내지면 접수번호와 장부 상태 한 줄, 손님 칸은 화면에서 사라져요.
    await retry.click();
    await slip.locator('.slip-sending').waitFor();
    await sp.getByRole('button', { name: '로그아웃' }).click();
    const busyToast = sp.locator('.toast', { hasText: '접수를 보내는 중이에요. 답을 받은 뒤 로그아웃해 주세요' });
    await busyToast.waitFor({ timeout: 3_000 }).catch(() => {});
    check2((await busyToast.count()) === 1, '보내는 중에 [로그아웃]을 눌렀는데 알리지 않았어요');
    const busyAsks = await sp.locator('dialog.ask').count();
    check2(busyAsks === 0, '보내는 중인데 [로그아웃]이 물었어요');
    if (busyAsks) await sp.locator('dialog.ask').getByRole('button', { name: '아니요', exact: true }).click();
    sendGo();
    const done = slip.locator('.slip-done');
    await done.waitFor();
    check2(busyOuts === 0, `보내는 중에 [로그아웃]을 눌렀는데 로그아웃 요청을 보냈어요(${busyOuts}번)`);
    sp.off('request', countBusyOut);
    await sp.unroute('**/pc/api/slips');
    const doneText = await done.textContent();
    check(/접수 \d{6}-\d{4} · 장부에 들어갔어요\(\d+줄\)/.test(doneText), `접수 결과 글이 '${doneText}'예요`);
    // done_says_where(전체 점검 CRITIC-2): 어느 매장 · 누구 이름으로 들어갔는지 한 줄(서버 답 그대로).
    check((await done.locator('.slip-filed').textContent()) === '매장 다산 · 판매자 직원가', `접수 결과의 매장 · 판매자 줄이 '${await done.locator('.slip-filed').textContent()}'예요`);
    check(slipPosts.length === 5 && slipPosts[4].req === slipPosts[2].req, '마지막 [다시 보내기]가 같은 req가 아니에요');
    check((await server.command('slips count')) === '1', '서버 접수가 1건이 아니에요');
    check((await sp.locator('#slip-cust-name').count()) === 0, '접수 뒤에도 손님 칸이 보여요');
    check((await slip.locator('.slip-unsure').count()) === 0, '접수가 됐는데 [내 접수] 확인 줄이 남았어요');
    // nothing_in_storage: 손님 값은 브라우저 저장소에 없어요.
    const stored = await sp.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
    check(!stored.includes('손님시험') && !stored.includes('900101'), '손님 값이 브라우저 저장소에 남았어요');

    step = '12-3. 판매 ② 접수(직원): next_same_customer · serial_later_button · double_click_one_slip · dup_answer_shows_kakao_line';
    // done_buttons_per_next(전체 점검 UX-11 · SLIP-11): 다음 상담마다 단추 하나(고르는 창을 거치지 않아요, 이름은 앱과 같아요),
    // 그 옆에 [새 손님 접수] · [새 상담].
    const doneBtns = (await done.locator('.buttons button').allTextContents()).join('|');
    check(doneBtns === '같은 손님으로 세컨 상담|같은 손님으로 유선 상담|새 손님 접수|새 상담', `접수 결과 단추가 '${doneBtns}'예요`);
    await done.getByRole('button', { name: '같은 손님으로 세컨 상담', exact: true }).click();
    await sp.waitForFunction(() => document.getElementById('sk').value === 's');
    check((await sp.locator('dialog.ask').count()) === 0, '[같은 손님으로 세컨 상담]이 고르는 창을 띄웠어요');
    await sp.locator('#slip-cust-name').waitFor();
    check((await sp.locator('#slip-cust-name').inputValue()) === '손님시험', '다음 상품에 손님 이름이 남지 않았어요');
    check((await sp.locator('#slip-cust-rrn').inputValue()) === '900101-1000000', '다음 상품에 주민번호가 남지 않았어요');
    check((await sp.locator('#slip-deal-memo').inputValue()) === '', '다음 상품인데 접수 정보가 남았어요');
    // next_consult_yes_clears_deal_only(전체 점검 UX-1): [이어서 …] 물음에 [예]면 접수 정보만 지우고 손님은 남겨요.
    const spDevq = sp.locator('#devq');
    await spDevq.click();
    await spDevq.fill('');
    await spDevq.pressSequentially('시험');
    await sp.locator('.cs-list .cs-list-item').first().click();
    const spPlanS = (await sp.locator('#plan option').evaluateAll(os => os.map(o => o.value).filter(Boolean)))[0];
    await sp.locator('#plan').selectOption(spPlanS);
    const toWired = sp.locator('.cs-btns').getByRole('button', { name: '이어서 유선 상담' });
    await toWired.waitFor();
    await sp.locator('#slip-deal-memo').fill('둘째 메모');
    await toWired.click();
    await nextAsk.waitFor();
    // 2차 점검 MSEAMPC-4: 묻는 사이 새 자료로 [상담]을 다시 그려도 [예]면 지금 보이는 화면이 다음 상담(유선)으로 가요.
    await newDataNow(sp);
    await nextAsk.getByRole('button', { name: '예', exact: true }).click();
    const nextShown = await sp.waitForFunction(() => document.getElementById('sk').value === 'w', null, { timeout: 5_000 }).then(() => true, () => false);
    check2(nextShown, '[이어서] 물음 사이 새 자료가 들어왔는데 [예] 뒤 보이는 화면이 유선 상담으로 가지 않았어요');
    if (!nextShown) {
      // 옛 화면에만 그렸으면 한 번 더 받아 지금 상담으로 다시 그려요(뒤 걸음이 이어지게).
      await newDataNow(sp);
    }
    await sp.waitForFunction(() => document.getElementById('sk').value === 'w');
    check((await sp.locator('#slip-cust-name').inputValue()) === '손님시험' && (await sp.locator('#slip-deal-memo').inputValue()) === '',
      '[이어서 …] 물음에 [예]인데 접수 정보만 지워지지 않았어요');
    // new_consult_asks_first(전체 점검 UX-1): 적어 둔 손님 값이 있으면 [새 상담]이 지우기 전에 물어요. [아니요]면 그대로,
    // [예]면 손님 칸도 비우고 접수 칸을 접어요.
    const newBtn = sp.locator('#csResult').getByRole('button', { name: '새 상담', exact: true });
    await newBtn.click();
    const leaveAsk = sp.locator('dialog.ask', { hasText: '적어 둔 손님·접수 정보를 모두 지우고 새 상담을 할까요?' });
    await leaveAsk.waitFor();
    await leaveAsk.getByRole('button', { name: '아니요', exact: true }).click();
    await leaveAsk.waitFor({ state: 'detached' });
    check((await sp.locator('#slip-cust-name').inputValue()) === '손님시험' && (await sp.locator('#sk').inputValue()) === 'w',
      '[새 상담] 물음에 [아니요]인데 손님 칸 · 상담이 지워졌어요');
    // 2차 점검 MSEAMPC-4: 단말 견적을 담아 두고 손님 이름을 적은 채 [새 상담]을 눌러 묻는 사이 새 자료로 [상담]을 다시 그려도,
    // [예]면 지금 보이는 화면이 비어요(앞 손님 단말 · 담은 견적 · [견적 복사]가 남지 않게).
    await pickQuote(sp);
    await sp.locator('.cs-bar').getByRole('button', { name: '담기', exact: true }).click();
    await sp.locator('.cs-cart li').first().waitFor();
    await newBtn.click();
    await leaveAsk.waitFor();
    await newDataNow(sp);
    await leaveAsk.getByRole('button', { name: '예', exact: true }).click();
    await sp.locator('#slip-cust-name').waitFor({ state: 'detached' });
    check2((await sp.locator('#devq').inputValue()) === '', `[새 상담] 물음 사이 새 자료가 들어왔는데 [예] 뒤 단말 칸에 '${await sp.locator('#devq').inputValue()}'이(가) 남았어요`);
    check2(await sp.locator('.cs-cart').isHidden(), '[새 상담] 물음 사이 새 자료가 들어왔는데 [예] 뒤에도 담은 견적이 보여요');
    check2(await sp.locator('.cs-bar').isHidden(), '[새 상담] 물음 사이 새 자료가 들어왔는데 [예] 뒤에도 앞 손님 견적 띠([견적 복사])가 보여요');
    // 새 손님 둘째 접수: 일련번호는 개통실이 채워요, [접수 확정] 두 번 빨리.
    await pickQuote(sp);
    await sp.locator('#chg').fill('6개월 뒤 요금제0으로 변경');
    await slipGo.click();
    check((await sp.locator('#slip-cust-name').inputValue()) === '', '[새 상담] 뒤에 손님 이름이 남았어요');
    await sp.locator('#slip-cust-name').fill('손님둘');
    await sp.locator('#slip-cust-phone').fill('010-2222-3333');
    await sp.locator('#slip-cust-rrn').fill('0101013000000');
    await sp.locator('#slip-deal-agency').selectOption('AB');
    await slip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    check(await sp.locator('#slip-deal-serial').isDisabled(), '[일련번호는 개통실이 채워요]를 눌렀는데 일련번호 칸이 열려 있어요');
    const before0 = slipPosts.length;
    // minor_as_adult_asks(전체 점검 SLIP-5): 구분은 개인인데 주민번호로는 미성년자면 [접수] 때 한 번 물어요. [구분 바꾸기]면
    // 구분을 미성년자로 바꾸고 대리인 칸으로, [그대로 접수]면 막지 않고 확인 한 장으로 가요. 지어낸 열 살 손님이에요.
    const kidYy = String((new Date().getFullYear() - 10) % 100).padStart(2, '0');
    await sp.locator('#slip-cust-rrn').fill(`${kidYy}0505-3000000`);
    await slipGo.click();
    const minorAsk = sp.locator('dialog.ask', { hasText: '주민번호로 보면 미성년자예요. 구분을 미성년자로 바꾸고 법정대리인을 적어야 해요' });
    await minorAsk.waitFor();
    await minorAsk.getByRole('button', { name: '구분 바꾸기', exact: true }).click();
    await sp.locator('#slip-cust-agent').waitFor();
    check((await sp.locator('#slip-cust-kind').inputValue()) === '미성년자' && (await sum.count()) === 0, '[구분 바꾸기]를 눌렀는데 구분이 미성년자가 아니에요');
    check(await sp.evaluate(() => document.activeElement && document.activeElement.id === 'slip-cust-agent'), '[구분 바꾸기] 뒤 대리인 칸에 초점이 없어요');
    await sp.locator('#slip-cust-kind').selectOption('개인');
    await slipGo.click();
    await minorAsk.getByRole('button', { name: '그대로 접수', exact: true }).click();
    await sum.waitFor();
    const kidKind = await sum.locator('tr').evaluateAll(trs => trs.filter(tr => tr.querySelector('th').textContent === '구분').map(tr => tr.querySelector('td').textContent).join('|'));
    check(kidKind === '개인', `[그대로 접수]인데 확인 한 장의 구분이 '${kidKind}'예요`);
    check(slipPosts.length === before0, '미성년 물음만으로 접수를 보냈어요');
    await sp.locator('#slip-cust-rrn').fill('0101013000000');
    check((await sum.count()) === 0, '주민번호를 고쳤는데 확인 한 장이 그대로예요');
    await slipGo.click();
    check((await sum.locator('tr', { hasText: '일련번호' }).locator('td').textContent()) === '개통실이 채워요', '확인 한 장에 개통실이 채워요가 없어요');
    const before = slipPosts.length;
    // new_consult_waits_for_answer: 답이 늦는 동안(1.5초) [새 상담]을 눌러도 답을 버리지 않아요(계획 D 마지막 점검).
    await sp.route('**/pc/api/slips', async r => {
      if (r.request().method() !== 'POST') return r.continue();
      await new Promise(ok => setTimeout(ok, 1500));
      return r.continue();
    });
    await sum.getByRole('button', { name: '접수 확정' }).dblclick();
    await sp.locator('#csResult').getByRole('button', { name: '새 상담', exact: true }).click();
    await done.waitFor({ timeout: 5000 }).catch(() => {});
    check((await done.count()) === 1, '보내는 중에 [새 상담]을 눌렀더니 접수 결과가 사라졌어요');
    await sp.unroute('**/pc/api/slips');
    check(slipPosts.length === before + 1, `[접수 확정] 두 번에 요청이 ${slipPosts.length - before}번이에요`);
    check((await server.command('slips count')) === '2', '[접수 확정] 두 번에 서버 접수가 2건이 아니에요');
    // new_customer_keeps_consult(전체 점검 SLIP-11): [새 손님 접수]는 앞 손님 값을 지우고 접수 칸을 다시 펼쳐요(고객명에 초점).
    // 상담(단말 · 요금제)은 그대로 둬요. 목록을 다시 받는데, 여기서는 못 받게 해서 그때의 글도 봐요.
    const devKept = await sp.locator('#devq').inputValue();
    const planKept = await sp.locator('#plan').inputValue();
    check(devKept !== '' && planKept !== '', '시험 준비: 상담에 고른 단말 · 요금제가 없어요');
    await sp.route('**/pc/api/slips/lists', r => r.abort());
    await done.getByRole('button', { name: '새 손님 접수', exact: true }).click();
    await sp.locator('#slip-cust-name').waitFor();
    check((await done.count()) === 0, '[새 손님 접수]를 눌렀는데 접수 결과가 남았어요');
    check((await sp.locator('#slip-cust-name').inputValue()) === '' && (await sp.locator('#slip-cust-phone').inputValue()) === ''
      && (await sp.locator('#slip-cust-rrn').inputValue()) === '' && (await sp.locator('#slip-cust-addr').inputValue()) === '', '[새 손님 접수] 뒤에 앞 손님 값이 남았어요');
    await sp.waitForFunction(() => document.activeElement && document.activeElement.id === 'slip-cust-name');
    check((await sp.locator('#devq').inputValue()) === devKept && (await sp.locator('#plan').inputValue()) === planKept
      && (await sp.locator('#sk').inputValue()) === 'm', '[새 손님 접수]가 상담을 지웠어요');
    // 앞 손님과 한 약속(접수에 보낸 변경판매 글)만 비우고 한 줄 알려요: 남겨 두면 다음 손님 장부 특이사항에 붙어요(설치 전 점검 HANDSELL-2 다시 검토).
    check((await sp.locator('#chg').inputValue()) === '' && (await slip.locator('.slip-words').allTextContents()).join('|')
      === '앞 손님 때 적은 [변경판매] 글은 상담에서 지웠어요. 이 손님과도 약속했으면 다시 적어 주세요.',
      `[새 손님 접수] 뒤 앞 손님의 변경판매 글: '${await sp.locator('#chg').inputValue()}' · 알림: ${(await slip.locator('.slip-words').allTextContents()).join('|') || '줄 없음'}`);
    // lists_fail_says_so(전체 점검 SLIP-12): 목록을 못 받았으면 대리점 칸 아래 글이 상담 탓을 하지 않고, [접수]를 누르면
    // 단추 아래에도 까닭이 나와요(맨 위 알림 줄은 긴 칸에서 안 보여요).
    check((await slip.locator('.slip-off').textContent()) === '서버에 연결된 뒤 접수할 수 있어요', '목록을 못 받았는데 맨 위 알림 줄이 달라요');
    check((await slip.locator('.slip-f[data-f="deal.agency"] .slip-agency-note').textContent()) === '목록을 받지 못했어요. 연결을 확인하고 [접수]를 다시 눌러 주세요',
      `목록을 못 받았을 때 대리점 칸 아래 글이 '${await slip.locator('.slip-f[data-f="deal.agency"] .slip-agency-note').textContent()}'예요`);
    await slipGo.click();
    await slip.locator('.slip-act .slip-err', { hasText: '서버에 연결된 뒤 접수할 수 있어요' }).waitFor();
    await sp.unroute('**/pc/api/slips/lists');
    // 연결이 돌아오면 [접수]가 목록을 다시 받고 하나뿐인 대리점을 저절로 골라요. 그 대리점만으로는 적어 둔 것으로 세지 않아서
    // [새 상담]이 묻지 않고, 새로 고침 · 창 닫기도 막지 않아요(전체 점검 UX-8 · UX-12).
    // lists_wait_locks_go(전체 점검 UX-9): 목록 답이 늦으면(1.5초) 그동안 [접수]가 잠기고 '확인하는 중이에요…'가 보여요.
    // 두 번 눌러도 목록은 한 번만 받아요.
    let slowLists = 0;
    await sp.route('**/pc/api/slips/lists', async r => {
      slowLists += 1;
      await new Promise(ok => setTimeout(ok, 1_500));
      await r.continue().catch(() => {});
    });
    await slipGo.dblclick();
    await checkingLine.waitFor({ timeout: 1_000 });
    check((await checkingLine.textContent()) === '확인하는 중이에요…' && (await slipGo.isDisabled()), '목록을 받는 동안 [접수]가 잠기지 않았어요');
    await slip.locator('.slip-err', { hasText: '고객명을 적어 주세요' }).waitFor();
    check(slowLists === 1, `[접수]를 두 번 눌렀더니 목록을 ${slowLists}번 받았어요`);
    check((await checkingLine.count()) === 0 && (await slipGo.isEnabled()), '목록을 받은 뒤에도 [접수]가 잠겨 있어요');
    await sp.unroute('**/pc/api/slips/lists');
    check((await sp.locator('#slip-deal-agency').inputValue()) === 'AB' && (await slip.locator('.slip-agency-note').count()) === 0, '목록을 다시 받았는데 하나뿐인 대리점을 고르지 않았어요');
    check(await sp.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))), '적어 둔 것이 없는데 새로 고침 · 창 닫기를 막아요');
    // dup_answer_shows_kakao_line: 30일 안에 접수된 일련번호면 카톡 안내와 앞 접수번호.
    await sp.locator('#csResult').getByRole('button', { name: '새 상담', exact: true }).click();
    check((await sp.locator('dialog.ask').count()) === 0, '저절로 고른 대리점뿐인데 [새 상담]이 지울지 물었어요');
    await sp.locator('#slip-cust-name').waitFor({ state: 'detached' });
    await pickQuote(sp);
    await slipGo.click();
    await sp.locator('#slip-cust-name').fill('손님셋');
    await sp.locator('#slip-cust-phone').fill('01033334444');
    await sp.locator('#slip-cust-rrn').fill('8502022000000');
    await sp.locator('#slip-deal-agency').selectOption('AB');
    await sp.locator('#slip-deal-serial').fill('0000777');
    await slipGo.click();
    await sum.getByRole('button', { name: '접수 확정' }).click();
    const dupLine = slip.locator('.slip-err', { hasText: '이미 접수된 일련번호예요. 개통실에 카톡으로 알려 주세요' });
    await dupLine.waitFor();
    check(/\d{6}-\d{4}/.test(await dupLine.textContent()), '겹침 안내에 앞 접수번호가 없어요');
    check((await server.command('slips count')) === '2', '겹친 접수가 저장됐어요');
    check((await sp.locator('#slip-cust-name').inputValue()) === '손님셋', '겹침 거절 뒤 입력한 값이 사라졌어요');
    // agency_refusal_refetches_lists: 서버가 대리점을 받지 않으면(그 사이 목록이 바뀜) 목록을 다시 받아요(전체 점검 이음새 4).
    let listGets = 0;
    const countLists = r => {
      if (r.method() === 'GET' && r.url().includes('/pc/api/slips/lists')) listGets += 1;
    };
    sp.on('request', countLists);
    // 그 사이 [자료]에서 대리점이 더해졌어요: 다시 받은 목록에만 '새대리점시험'이 있어요. 받은 뒤 고르기 칸을 다시 그려야 해요
    // (전체 점검 새 눈 I3, 앱과 같게).
    await sp.route('**/pc/api/slips/lists', async r => {
      const resp = await r.fetch();
      const j = await resp.json();
      for (const k of Object.keys(j.agencies || {})) if (Array.isArray(j.agencies[k])) j.agencies[k].push('새대리점시험');
      await swap(r, { response: resp, json: j });
    });
    await sp.route('**/pc/api/slips', r => (r.request().method() !== 'POST' ? r.continue()
      : r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { code: 'bad_request', field: 'deal.agency', message: '대리점을 다시 골라 주세요' } }) })));
    // 일련번호를 바꿔 새 req로 보내요(비우면 [접수]가 일련번호를 먼저 물어요). 보내는 몸은 위에서 거절로 바꿔요.
    await sp.locator('#slip-deal-serial').fill('0000778');
    await slipGo.click();
    await sum.getByRole('button', { name: '접수 확정' }).click();
    await slip.locator('.slip-err', { hasText: '대리점을 다시 골라 주세요' }).waitFor();
    check(listGets === 1, `대리점 거절 뒤 목록을 다시 받지 않았어요(${listGets}번)`);
    // agency_refusal_redraws_lists: 다시 받은 목록이 고르기 칸에 그려지고, 그 칸에 초점이 가요.
    check((await sp.locator('#slip-deal-agency option', { hasText: '새대리점시험' }).count()) === 1, '대리점 거절 뒤 다시 받은 목록을 그리지 않았어요');
    check(await sp.evaluate(() => document.activeElement && document.activeElement.id === 'slip-deal-agency'), '대리점 거절 뒤 대리점 칸에 초점이 없어요');
    await sp.unroute('**/pc/api/slips/lists');
    await sp.unroute('**/pc/api/slips');
    sp.off('request', countLists);
    // leave_asks_when_dirty(전체 점검 UX-12): 적어 둔 접수가 있으면 새로 고침 · 창 닫기를 브라우저가 한 번 묻게 하고,
    // [로그아웃]은 지우기 전에 물어요. [아니요]면 그대로예요([예]는 12-6-1b에서 봐요).
    check(await sp.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))), '적어 둔 접수가 있는데 새로 고침 · 창 닫기를 막지 않아요');
    await sp.getByRole('button', { name: '로그아웃' }).click();
    const outAsk = sp.locator('dialog.ask', { hasText: '적던 접수가 지워져요. 로그아웃할까요?' });
    await outAsk.waitFor();
    await outAsk.getByRole('button', { name: '아니요', exact: true }).click();
    await outAsk.waitFor({ state: 'detached' });
    check((await sp.locator('#slip-cust-name').inputValue()) === '손님셋' && (await sp.locator('nav.tabs a.on[data-tab="consult"]').count()) === 1,
      '[로그아웃] 물음에 [아니요]인데 접수 칸이 지워졌거나 로그아웃됐어요');

    step = '12-4. 판매 ② 접수(직원): idle_30_min_clears_customer';
    const ip = await staff.context.newPage();
    ip.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    await ip.clock.install();
    await ip.goto(`${base}/pc/#consult`);
    await ip.locator('section.slip').getByRole('button', { name: '접수', exact: true }).click();
    await ip.locator('#slip-cust-name').fill('잠깐손님');
    // consult_work_keeps_customer: 손님을 먼저 적고 상담을 만지는 동안은 지우지 않아요(마지막 점검, 설계 5-2).
    await ip.clock.fastForward('20:00');
    await pickQuote(ip);
    await ip.clock.fastForward('20:00');
    check((await ip.locator('#slip-cust-name').inputValue()) === '잠깐손님', '상담을 만지고 있는데 30분 지우기가 손님 칸을 지웠어요');
    await ip.clock.fastForward('31:00');
    await ip.waitForFunction(() => {
      const el = document.getElementById('slip-cust-name');
      return el !== null && el.value === '';
    });
    // idle_clear_says_why(전체 점검 UX-3 · SLIP-7): 지운 자리에 까닭 한 줄이 남아요. 바로 치는 글자에는 사라지지 않고
    // (치던 중에 지워졌을 때 못 보고 지나가지 않게), 5초 넘게 지난 뒤 손대면 치워요.
    const ipIdle = ip.locator('section.slip .slip-idle');
    check((await ipIdle.count()) === 1 && (await ipIdle.textContent()) === '30분 동안 입력이 없어서 적어 둔 손님·접수 정보를 지웠어요. 다시 적어 주세요.'
      && (await ipIdle.getAttribute('role')) === 'status', '30분 동안 손대지 않아 지웠는데 까닭 줄이 없어요');
    await ip.locator('#slip-cust-name').fill('바로손님');
    check((await ipIdle.count()) === 1, '지운 까닭 줄이 첫 입력에 바로 사라졌어요');
    await ip.clock.fastForward('00:06');
    await ip.locator('#slip-cust-name').fill('');
    check((await ipIdle.count()) === 0, '다시 적기 시작했는데 지운 까닭 줄이 남았어요');
    // tap_after_30_min_still_clears: 30분 넘게 멈췄다가(1분 확인이 돌지 못한 채) 칸을 만지면, 만지기 전에 먼저 지워요(전체 점검 S2D-2).
    await ip.locator('#slip-cust-name').fill('멈춘손님');
    const ipNow = await ip.evaluate(() => Date.now());
    await ip.clock.setSystemTime(ipNow + 31 * 60_000);
    await ip.locator('#slip-cust-phone').fill('010');
    check((await ip.locator('#slip-cust-name').count()) === 0 || (await ip.locator('#slip-cust-name').inputValue()) === '', '30분 넘게 멈춘 뒤 칸을 만졌는데 앞 손님 이름이 남았어요');
    check((await ipIdle.count()) === 1, '멈췄다가 칸을 만져서 지웠는데 까닭 줄이 없어요');
    // press_after_30_min_clears: 30분 넘게 멈췄다가 [접수]를 눌러도 앞 손님 값으로 확인 한 장을 만들지 않고 먼저 지워요
    // (전체 점검 S2D-2, 앱과 같게).
    const ipSlip = ip.locator('section.slip');
    const ipGo = ipSlip.getByRole('button', { name: '접수', exact: true });
    const ipName = async () => ((await ip.locator('#slip-cust-name').count()) ? ip.locator('#slip-cust-name').inputValue() : '');
    await ip.locator('#slip-cust-name').fill('누른손님');
    // render_keeps_focus: 지운 뒤 목록을 다시 받아 칸을 새로 그려요. 그 답이 늦게 와도 치고 있던 칸의 커서를 잃지 않아요
    // (치던 글자가 빠지면 안 돼요 — 이 단계가 가끔 '고객명을 적어 주세요'로 멈추던 까닭). 목록 답을 잠시 붙잡아 둬요.
    const listsUrl = /\/pc\/api\/slips\/lists$/;
    let releaseLists = null;
    const listsHeld = new Promise(r => { releaseLists = r; });
    await ip.route(listsUrl, async r => {
      await listsHeld;
      await r.continue();
    });
    await ip.clock.setSystemTime((await ip.evaluate(() => Date.now())) + 31 * 60_000);
    await ipGo.click();
    check((await ipName()) === '' && (await ipSlip.locator('.slip-sum').count()) === 0, '30분 넘게 멈춘 뒤 [접수]를 눌렀는데 앞 손님 값이 남았어요');
    await ip.locator('#slip-cust-name').click();
    await ip.keyboard.type('확정');
    await ip.evaluate(() => { document.getElementById('slip-cust-name').dataset.old = '1'; });
    releaseLists();
    await ip.waitForFunction(() => {
      const el = document.getElementById('slip-cust-name');
      return el !== null && el.dataset.old === undefined;
    });
    await ip.keyboard.type('손님');
    await ip.unroute(listsUrl);
    check((await ipName()) === '확정손님' && (await ip.evaluate(() => document.activeElement && document.activeElement.id)) === 'slip-cust-name',
      `목록을 다시 받아 칸을 새로 그리자 치던 칸의 커서를 잃었어요(이름 '${await ipName()}')`);
    // press_counts_as_touch: [접수]를 누른 것도 손댄 것이라, 확인 한 장을 보는 동안 앞 입력 때부터 30분을 세지 않아요.
    await ip.locator('#slip-cust-phone').fill('010-2222-3333');
    await ip.locator('#slip-cust-rrn').fill('900101-1000000');
    await ip.locator('#slip-deal-agency').selectOption('AB');
    await ipSlip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await ip.clock.setSystemTime((await ip.evaluate(() => Date.now())) + 29 * 60_000);
    // form_wait_gives_up(전체 점검 UX-9): 인쇄 값 답이 오지 않아도(멈춘 연결) 8초 뒤에는 인쇄 값 없이 확인 한 장으로 가요.
    // [접수]가 끝없이 잠기지 않아요. 답은 확인 한 장이 뜬 뒤에 놓아줘요.
    const ipKitUrl = /\/pc\/api\/forms\/kit(\?|$)/;
    let ipKitGo;
    const ipKitGate = new Promise(ok => { ipKitGo = ok; });
    await ip.route(ipKitUrl, async r => {
      await ipKitGate;
      await r.continue().catch(() => {});
    });
    await ipGo.click();
    const ipSum = ipSlip.locator('.slip-sum');
    await ipSlip.locator('.slip-checking').waitFor();
    await ip.clock.fastForward('00:05');
    check((await ipSum.count()) === 0 && (await ipSlip.locator('.slip-checking').count()) === 1 && (await ipGo.isDisabled()), '8초가 되기 전에 인쇄 값 기다리기를 그만뒀어요');
    await ip.clock.fastForward('00:04');
    await ipSum.waitFor();
    check((await ipSlip.locator('.slip-checking').count()) === 0, '확인 한 장이 떴는데 확인하는 중 줄이 남았어요');
    // form_lost_says_so(전체 점검 UX-9): 인쇄 값을 못 붙였으면 말없이 빼지 않고 확인 한 장에 한 줄로 알려요(다시 인쇄가 안 돼요).
    const ipFormRow = await ipSum.locator('tr', { hasText: '서식지' }).locator('td').allTextContents();
    check(ipFormRow.length === 1 && ipFormRow[0] === '인쇄 값을 붙이지 못해 빼고 보내요. 이 접수는 서식지 다시 인쇄가 안 돼요',
      `인쇄 값을 못 붙였는데 확인 한 장에 알리는 줄이 없어요(${ipFormRow.join(' / ') || '없음'})`);
    ipKitGo();
    await ip.unroute(ipKitUrl);
    await ip.clock.fastForward('02:00');
    check((await ipSum.count()) === 1, '[접수]를 누르고 2분 만에 30분 지우기가 확인 한 장을 지웠어요');
    // send_after_30_min_clears: 확인 한 장을 띄운 채 30분 넘게 두었다가 [접수 확정]을 눌러도 앞 손님 접수를 보내지 않아요.
    let ipPosts = 0;
    ip.on('request', r => {
      if (r.method() === 'POST' && r.url().endsWith('/pc/api/slips')) ipPosts += 1;
    });
    await ip.clock.setSystemTime((await ip.evaluate(() => Date.now())) + 31 * 60_000);
    await ipSum.getByRole('button', { name: '접수 확정' }).click();
    await ipSum.waitFor({ state: 'detached', timeout: 5_000 });
    check(ipPosts === 0 && (await ipName()) === '', '30분 넘게 멈춘 뒤 [접수 확정]이 앞 손님 접수를 보냈어요');
    check((await ipIdle.count()) === 1, '[접수 확정] 때 지웠는데 까닭 줄이 없어요');
    // send_gives_up_after_30s(전체 점검 SLIP-3): 서버가 답을 주지 않으면 30초 뒤 그만 기다리고 [다시 보내기]를 보여요. 다시
    // 보내면 같은 req예요(두 번 접수되지 않아요). 첫 요청은 답 없이 붙잡아 두고, 둘째에는 지어낸 답을 줘요(서버에는 남기지 않아요).
    const ipReqs = [];
    await ip.route('**/pc/api/slips', r => {
      if (r.request().method() !== 'POST') return r.continue();
      ipReqs.push(r.request().postDataJSON().req);
      if (ipReqs.length === 1) return undefined;
      return r.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ slip: { no: '261204-9999', ledger: { state: 'sent', row: 9 }, warn: [] } }) });
    });
    await ip.locator('#chg').fill('6개월 뒤 요금제0으로 변경');
    await ip.locator('#slip-cust-name').fill('느린손님');
    await ip.locator('#slip-cust-phone').fill('010-2222-3333');
    await ip.locator('#slip-cust-rrn').fill('900101-1000000');
    await ip.locator('#slip-deal-agency').selectOption('AB');
    await ipSlip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await ipGo.click();
    await ipSum.waitFor();
    await ipSum.getByRole('button', { name: '접수 확정' }).click();
    await ipSlip.locator('.slip-sending', { hasText: '보내는 중이에요…' }).waitFor();
    const ipRetry = ipSlip.getByRole('button', { name: '다시 보내기' });
    await ip.clock.fastForward('00:25');
    check((await ipRetry.count()) === 0 && (await ipSlip.locator('.slip-sending').count()) === 1, '30초가 되기 전에 접수 답 기다리기를 그만뒀어요');
    await ip.clock.fastForward('00:06');
    await ipRetry.waitFor({ timeout: 5_000 });
    check((await ipSlip.locator('.slip-err').textContent()) === '서버의 답을 받지 못했어요. [다시 보내기]를 눌러 주세요', '30초 뒤 답을 못 받았다는 글이 달라요');
    check((await ipSlip.locator('.slip-sending').count()) === 0 && (await ipName()) === '느린손님', '30초 뒤 보내는 중 줄이 남았거나 적은 값이 사라졌어요');
    await ipRetry.click();
    await ipSlip.locator('.slip-done', { hasText: '접수 261204-9999 · 장부에 들어갔어요(9줄)' }).waitFor({ timeout: 5_000 });
    check(ipReqs.length === 2 && !!ipReqs[0] && ipReqs[1] === ipReqs[0], `30초 뒤 [다시 보내기]가 같은 req가 아니에요(${ipReqs.length}번)`);
    await ip.unroute('**/pc/api/slips');
    // next_same_after_30_min_clears(전체 점검 2차 MSEAMPC-6): 끝난 칸을 띄운 채 30분 넘게 두었다가 [같은 손님으로 …]를
    // 눌러도 다음 상담으로 넘기지 않고 먼저 지워요(앱과 같게). 상담은 그대로 둬요.
    const ipSk = await ip.locator('#sk').inputValue();
    await ip.clock.setSystemTime((await ip.evaluate(() => Date.now())) + 31 * 60_000);
    await ipSlip.locator('.slip-done').getByRole('button', { name: '같은 손님으로 세컨 상담', exact: true }).click();
    await ipSlip.locator('.slip-done').waitFor({ state: 'detached', timeout: 5_000 });
    check((await ipName()) === '' && (await ip.locator('#sk').inputValue()) === ipSk,
      `30분 넘게 멈춘 뒤 [같은 손님으로 세컨 상담]이 다음 상담으로 넘겼어요(상담 ${await ip.locator('#sk').inputValue()})`);
    // [새 손님 접수]를 누르지 않고 이렇게 비워져도 앞 손님 접수에 보낸 약속 글은 남지 않아요(설치 전 점검 HANDSELL-2 다시 검토).
    check((await ip.locator('#chg').inputValue()) === '' && (await ipSlip.locator('.slip-words').count()) === 1,
      `30분 지우기 뒤 앞 손님의 변경판매 글이 남았거나 알림 줄이 없어요: '${await ip.locator('#chg').inputValue()}'`);
    // idle_after_lost_answer_says_check_first(전체 점검 2차 MFLOWSALE-1): 답을 못 받은 접수를 30분 넘게 두면 지우되, 다시
    // 적기 전에 [내 접수]부터 보라고 해요(보낸 접수가 들어갔을 수 있어요). 저절로 다시 보내지도 않아요.
    let ipLost = 0;
    await ip.route('**/pc/api/slips', r => {
      if (r.request().method() !== 'POST') return r.continue();
      ipLost += 1;
      return r.abort();
    });
    await ip.locator('#slip-cust-name').fill('끊긴손님');
    await ip.locator('#slip-cust-phone').fill('010-2222-3333');
    await ip.locator('#slip-cust-rrn').fill('900101-1000000');
    await ip.locator('#slip-deal-agency').selectOption('AB');
    await ipSlip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await ipGo.click();
    await ipSum.waitFor();
    await ipSum.getByRole('button', { name: '접수 확정' }).click();
    await ipRetry.waitFor({ timeout: 5_000 });
    await ip.clock.setSystemTime((await ip.evaluate(() => Date.now())) + 31 * 60_000);
    await ip.clock.runFor(61_000);
    await ip.waitForFunction(() => {
      const el = document.getElementById('slip-cust-name');
      return el === null || el.value === '';
    });
    const ipLostNote = (await ipIdle.count()) ? await ipIdle.textContent() : '';
    check(ipLostNote.includes('[내 접수]') && !ipLostNote.includes('다시 적어 주세요') && ipLost === 1,
      `답을 못 받은 접수를 30분 뒤 지웠는데 [내 접수]부터 보라는 줄이 없거나 다시 보냈어요(${ipLostNote || '줄 없음'} · ${ipLost}번)`);
    // leave_after_lost_answer_keeps_note(2차 새 눈 MFLOWSALE-1): 30분이 지나 1분 확인이 돌기 전에 [새 상담]을 눌러도, 답을 못 받은 접수를
    // 지운 자리에 머물러 '[내 접수]부터' 줄을 보여요(곧바로 칸을 비워 그 줄까지 없애지 않아요). 한 번 더 누르면 새 상담이에요.
    await ip.clock.setSystemTime((await ip.evaluate(() => Date.now())) + 6_000);
    await ip.locator('#slip-cust-name').fill('나간손님');
    check((await ipIdle.count()) === 0, '다시 적기 시작했는데 앞 알림 줄이 남았어요');
    await ip.locator('#slip-cust-phone').fill('010-2222-3333');
    await ip.locator('#slip-cust-rrn').fill('900101-1000000');
    await ip.locator('#slip-deal-agency').selectOption('AB');
    await ipSlip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await ipGo.click();
    await ipSum.waitFor();
    await ipSum.getByRole('button', { name: '접수 확정' }).click();
    await ipRetry.waitFor({ timeout: 5_000 });
    const ipDevLeave = await ip.locator('#devq').inputValue();
    const ipNew = ip.locator('#csResult').getByRole('button', { name: '새 상담', exact: true });
    await ip.clock.setSystemTime((await ip.evaluate(() => Date.now())) + 31 * 60_000);
    await ipNew.click();
    await ip.waitForTimeout(300);
    const ipLeaveNote = (await ipIdle.count()) ? await ipIdle.textContent() : '';
    check(ipLeaveNote.includes('[내 접수]') && (await ipName()) === '' && ipLost === 2,
      `답을 못 받은 접수를 [새 상담]이 30분 뒤 지웠는데 [내 접수]부터 보라는 줄이 없거나 다시 보냈어요(${ipLeaveNote || '줄 없음'} · ${ipLost}번)`);
    check((await ip.locator('#devq').inputValue()) === ipDevLeave, '[내 접수] 줄을 보여 주는 [새 상담]이 상담까지 비웠어요');
    await ipNew.click();
    await ipIdle.waitFor({ state: 'detached', timeout: 5_000 });
    check((await ip.locator('dialog.ask[open]').count()) === 0, '두 번째 [새 상담]이 지우기 물음을 띄웠어요');
    // logged_out_after_lost_answer_says_my_slips(3차 점검 A7-logout-4 · A9-seams-3): 답을 못 받은 접수가 있는 채 저절로 로그아웃되면
    // (서버가 로그인을 끝냄) 로그인 화면 글에 [내 접수]부터 보라는 말이 붙어요(다시 적어 보내면 두 번 들어갈 수 있어요).
    await pickQuote(ip);
    await ipGo.click();
    await ip.locator('#slip-cust-name').fill('끝난손님');
    await ip.locator('#slip-cust-phone').fill('010-2222-3333');
    await ip.locator('#slip-cust-rrn').fill('900101-1000000');
    await ip.locator('#slip-deal-agency').selectOption('AB');
    await ipSlip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await ipGo.click();
    await ipSum.waitFor();
    await ipSum.getByRole('button', { name: '접수 확정' }).click();
    await ipRetry.waitFor({ timeout: 5_000 });
    await ip.evaluate(() => window.dispatchEvent(new Event('gp-logout')));
    await ip.getByRole('button', { name: '로그인' }).waitFor();
    const ipOutNote = ((await ip.locator('.login-note').count()) ? await ip.locator('.login-note').textContent() : '') || '';
    check2(ipOutNote.startsWith('로그인') && ipOutNote.endsWith('보낸 접수가 들어갔을 수 있으니 다시 적기 전에 [내 접수](개통실·관리자는 [접수])에서 먼저 확인해 주세요.'),
      `답을 못 받은 접수가 있는 채 로그인이 끝났는데 로그인 화면 글에 [내 접수] 말이 없어요('${ipOutNote}')`);
    await ip.unroute('**/pc/api/slips');
    await ip.close();

    step = '12-4-1. 붙여넣기 입고: 직원이 세 가지 글 여섯 대를 붙여 넣고, 개통실이 이름 세 번 · 입고가 여섯 줄로 [확인]까지';
    {
      const paste = async (p, text) => {
        await p.evaluate(t => navigator.clipboard.writeText(t), text);
        await p.keyboard.press('Control+V');
      };
      const focusOn = (p, css) => p.waitForFunction(want => !!document.activeElement && document.activeElement.matches(want), css);
      await staff.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
      const give = await staff.context.newPage();
      give.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
      await give.goto(`${base}/pc/#intake`);
      await give.locator('#intake-supplier option', { hasText: '시험거래처' }).waitFor({ state: 'attached' });
      await give.locator('#intake-text').click();
      await paste(give, ['7700101\tSM-S942N_256G 블랙', '7700102\tSM-S942N_256G 블랙', '7700103\tS26 블랙', '7700104\tS26 블랙',
        'GPTEST0001\tUIP17PR-256 (아이폰 17 프로 256G) 실버', 'GPTEST0002\tUIP17PR-256 (아이폰 17 프로 256G) 실버'].join('\n'));
      await give.locator('#intake-go', { hasText: '입고 완료 (6대)' }).waitFor();
      await give.locator('#intake-supplier').selectOption({ label: '시험거래처' });
      await give.locator('#intake-carrier').selectOption('SKT');
      await give.locator('#intake-go').click();
      await give.locator('#intake-result', { hasText: '6대' }).waitFor();
      await give.close();
      await staff.context.clearPermissions();

      const ob = await page.context().newPage();
      ob.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
      await ob.goto(`${base}/pc/#pending`);
      const listed = ob.locator('table.list tbody tr', { hasText: '직원가' });
      await listed.waitFor();
      check((await listed.locator('td').last().textContent()) === '모델 이름 붙일 것 3가지 · 원가 대기 6', `붙인 묶음의 표시가 '${await listed.locator('td').last().textContent()}'예요`);
      await listed.click();
      await ob.locator('table.units').waitFor();
      const batch = decodeURIComponent(new URL(ob.url()).hash.slice('#batch/'.length));
      const unitsNow = () => ob.evaluate(async id => (await (await fetch(`/pc/api/batches/${encodeURIComponent(id)}`, { cache: 'no-store' })).json()).units, batch);
      const ids = Object.fromEntries((await unitsNow()).map(u => [u.number, u.unit_id]));
      /** 옆 사람(같은 사무실의 다른 창)이 먼저 고쳐요. 이 화면은 아직 몰라요. */
      const others = async (method, p, body) => {
        const status = await page.evaluate(async ([m, url, b]) => (await fetch(`/pc/api${url}`, {
          method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b),
        })).status, [method, p, body]);
        check(status === 200, `옆 사람이 고치지 못했어요(${status})`);
      };
      // 묶음을 열면 커서가 이어서 누를 단추에 있어요. 화면을 내리려고 누른 스페이스는 그 단추를 누르지 않고 화면을 내려요.
      await focusOn(ob, 'button.name-next');
      await ob.setViewportSize({ width: 1280, height: 400 });
      await ob.keyboard.press('Space');
      await ob.waitForFunction(() => window.scrollY > 0);
      check((await ob.locator('dialog').count()) === 0, '화면을 내리려고 누른 스페이스로 이름 붙이기 창이 열렸어요');
      // 붙인 글의 끝(색)이 흔한 화면 폭에서 잘리지 않고, 그래도 표가 옆으로 밀리지 않아요.
      for (const width of [1280, 1366]) {
        await ob.setViewportSize({ width, height: 900 });
        const seen = await ob.evaluate(() => {
          const said = [...document.querySelectorAll('.unit-said')];
          return `${said.length}/${said.filter(e => e.scrollHeight > e.clientHeight + 1).length}/${document.documentElement.scrollWidth > innerWidth}`;
        });
        check(seen === '6/0/false', `폭 ${width}에서 붙인 글 수/잘린 수/옆으로 밀림이 ${seen}예요`);
      }

      const naming = ob.locator('dialog.naming');
      const filled = () => ob.evaluate(() => ['name', 'pet', 'cap', 'colour'].map(k => document.getElementById(`naming-new-${k}`).value).join('/'));
      // 채울 것은 출고가뿐이라 커서가 거기 있어요. 손으로 치는 빠르기로 쳐요(더 빠르면 찍개로 봐요).
      const price = async won => {
        await ob.keyboard.type(won, { delay: 70 });
        await ob.keyboard.press('Enter');
      };
      // 남은 글의 단추로 커서가 와서, 마우스 없이 Enter로 이어 가요(방금 누른 Enter가 이어서 눌리지 않게 잠깐은 안 눌려요).
      const next = async text => {
        await ob.getByRole('button', { name: `다음 이름 붙이기 (${text} 2대)`, exact: true }).waitFor();
        await focusOn(ob, 'button.name-next');
        await ob.waitForTimeout(600);
        await ob.keyboard.press('Enter');
        await naming.getByText(`붙인 글: ${text}`, { exact: true }).waitFor();
      };
      await ob.getByRole('button', { name: '다음 이름 붙이기 (SM-S942N_256G 블랙 2대)', exact: true }).click();
      await focusOn(ob, '#naming-new-price');
      check((await naming.getByText('붙인 글: SM-S942N_256G 블랙', { exact: true }).count()) === 1, '[이름 붙이기] 창에 붙인 글이 없어요');
      check((await filled()) === 'SM-S942N_256G//256G/블랙', `폰클 코드로 채운 칸이 ${await filled()}예요`);
      await price('1254000');
      await naming.waitFor({ state: 'detached' });
      await ob.locator('.toast', { hasText: '2대에 이름을 붙였어요' }).first().waitFor();

      // 용량이 없는 글: 방금 만든 모델이 후보라 ↓ · Enter로 붙이고, 같은 글의 폰에도 붙일지 한 번만 물어요.
      await next('S26 블랙');
      const cand = naming.locator('.naming-similar').getByRole('button', { name: 'SM-S942N_256G · 블랙', exact: true });
      await cand.waitFor();
      // 못 만든 까닭은 창을 어디까지 내렸어도 보이고, 그 까닭이 된 칸을 가리지 않아요.
      await ob.setViewportSize({ width: 1280, height: 420 });
      await naming.getByRole('button', { name: '만들고 붙이기', exact: true }).click();
      await naming.locator('.naming-say', { hasText: '넣어 주세요' }).waitFor();
      const shown = await naming.evaluate(dlg => {
        const seen = el => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
        };
        const cell = document.activeElement;
        return `${dlg.scrollTop > 0}/${seen(dlg.querySelector('.naming-say'))}/${seen(cell) && seen(cell.previousElementSibling)}/${cell.getAttribute('aria-invalid')}`;
      });
      check(shown === 'true/true/true/true', `창을 내림/까닭이 보임/까닭이 된 칸과 그 이름이 보임/표시가 ${shown}예요`);
      await ob.setViewportSize({ width: 1366, height: 900 });
      await ob.locator('#naming-q').click();
      await ob.keyboard.press('ArrowDown');
      check(await cand.evaluate(e => e === document.activeElement), '찾기 칸에서 ↓를 눌러도 후보로 가지 않아요');
      // 직접 찾은 뒤의 ↓는 찾은 것으로, ↑는 위의 후보로 가요. 그때도 ↓가 후보부터면 찾은 것과 다른 모델이 묻지 않고 붙어요.
      const found = naming.locator('.naming-results button').first();
      const search = async q => {
        await ob.locator('#naming-q').fill(q);
        await ob.keyboard.press('Enter');
        await found.waitFor();
      };
      await search('SM-A175N');
      await ob.keyboard.press('ArrowDown');
      check(await found.evaluate(e => e === document.activeElement), '직접 찾은 뒤에 누른 ↓가 찾은 모델로 가지 않아요');
      await ob.keyboard.press('ArrowUp');
      await ob.keyboard.press('ArrowUp');
      check(await cand.evaluate(e => e === document.activeElement), '직접 찾은 뒤에 ↑를 눌러도 후보로 가지 않아요');
      await ob.keyboard.press('Enter');
      await ob.locator('dialog.ask', { hasText: '같은 글의 폰이 1대 더 있어요. 2대에 모두 붙일까요?' }).waitFor();
      await ob.waitForTimeout(600);
      await ob.keyboard.press('Enter');
      await naming.waitFor({ state: 'detached' });

      await next('UIP17PR-256 아이폰 17 프로 256G 실버'); // [입고하기]가 괄호를 떼고 보내요
      await focusOn(ob, '#naming-new-price');
      check((await filled()) === 'UIP17PR-256/아이폰 17 프로/256G/실버', `코드와 말이 같이 든 글로 채운 칸이 ${await filled()}예요`);
      // 창을 연 사이 옆 사람이 다른 색으로 붙였어요. 말없이 바꾸지 않고 물어요.
      await others('POST', `/units/${ids.GPTEST0001}/model`, {
        new: { model_name: 'UIP17PR-256', pet_name: '아이폰 17 프로', capacity: '256G', kind: '휴대폰', colour: '딥블루' }, rebind: false,
      });
      await price('1540000');
      await ob.locator('dialog.ask', { hasText: '그사이 다른 사람이 이름을 붙였어요. 지금 모델은 UIP17PR-256 딥블루예요. 바꿀까요?' })
        .getByRole('button', { name: '예', exact: true }).click();
      await naming.waitFor({ state: 'detached' });
      await focusOn(ob, '.batch-bar button.primary');
      check((await ob.locator('.name-next').count()) === 0, '이름을 다 붙였는데 [다음 이름 붙이기]가 남아 있어요');
      // 한 번에 붙인 이름을 한 대에서 바꾸면 같은 글의 나머지도 바꿀지 물어요(따라 붙은 폰에서 바꿔도 같아요).
      const rename = async (number, pick, model, n) => {
        await ob.locator('table.units tbody tr', { hasText: number }).getByRole('button', { name: '이름 바꾸기', exact: true }).click();
        await pick();
        await ob.locator('dialog.ask', { hasText: '같은 글의 폰 1대도 지금 같은 모델이에요. 2대를 모두 바꿀까요?' }).getByRole('button', { name: '예', exact: true }).click();
        await ob.locator('table.units tbody tr', { hasText: model }).nth(n - 1).waitFor();
      };
      await rename('7700103', () => search('SM-A175N').then(() => found.click()), 'SM-A175N', 2);
      await rename('7700104', () => cand.click(), 'SM-S942N_256G', 4);

      const costBoxes = ob.locator('table.units input.money');
      const costs = () => costBoxes.evaluateAll(els => els.map(e => e.value).join('/'));
      /** 표는 '6대에 넣었어요'보다 조금 늦게 다시 그려져서, 그 값이 보일 때까지 기다려요. */
      const costsAre = async want => {
        for (let i = 0; i < 60 && (await costs()) !== want; i++) await ob.waitForTimeout(100);
        return (await costs()) === want;
      };
      const note = ob.locator('.batch-bar .cost-note');
      const six = '900,000\r\n900,000\r\n910,000\r\n910,000\r\n1,200,000\r\n1,210,000\r\n';
      await costBoxes.first().click();
      await paste(ob, six);
      await note.filter({ hasText: /^6대에 넣었어요되돌리기$/ }).waitFor();
      check(await costsAre('900000/900000/910000/910000/1200000/1210000'), `차례대로 붙인 입고가가 ${await costs()}예요`);
      await note.getByRole('button', { name: '되돌리기', exact: true }).click();
      await note.waitFor({ state: 'detached' });
      check(await costsAre('/////'), `되돌린 입고가가 ${await costs()}예요`);
      // 커서는 붙였던 칸으로 돌아와요. 그사이 옆 사람이 넣은 입고가(이 화면에는 아직 빈 칸)는 묻고 바꾸고, 되돌리면 그 값이에요.
      await focusOn(ob, `#u${ids['7700101']}-cost`);
      await others('PATCH', `/units/${ids['7700101']}`, { cost: 880000 });
      await paste(ob, six);
      await ob.locator('dialog.ask', { hasText: '이미 적힌 1대의 입고가도 바꿀까요?' }).getByRole('button', { name: '예', exact: true }).click();
      await note.filter({ hasText: /^6대에 넣었어요되돌리기$/ }).waitFor();
      await note.getByRole('button', { name: '되돌리기', exact: true }).click();
      await note.waitFor({ state: 'detached' });
      check(await costsAre('880000/////'), `옆 사람이 넣은 입고가로 되돌리지 않았어요(${await costs()})`);
      // 넣는 사이에 떠나려 하면 묻고, 떠나면 거기서 멈추고 몇 대까지 넣었는지 말해요.
      let holding;
      const held = new Promise(ok => { holding = ok; });
      await ob.route('**/pc/api/units/*', r => holding(r));
      await costBoxes.nth(1).click();
      await paste(ob, '900,000\n910,000\n');
      const sending = await held;
      await ob.getByRole('link', { name: '확인 대기', exact: true }).click();
      await ob.locator('dialog.ask', { hasText: '저장 안 한 줄 2개' }).getByRole('button', { name: '예', exact: true }).click();
      await ob.locator('table.units').waitFor({ state: 'detached' });
      await sending.continue();
      await ob.locator('.toast', { hasText: '2대 가운데 1대(7700102까지)에 넣고 멈췄어요: 다른 화면으로 갔어요' }).waitFor();
      await ob.unroute('**/pc/api/units/*');
      await listed.click();
      await costBoxes.first().waitFor();
      check(await costsAre('880000/900000////'), `떠난 뒤의 입고가가 ${await costs()}예요`);
      // 번호가 같이 있으면 차례가 달라도 번호로 맞춰요. 못 읽는 줄이 있으면 하나도 넣지 않아요.
      await costBoxes.first().click();
      await paste(ob, 'GPTEST0002\t1,210,000\n7700101\t미정\n');
      await ob.locator('dialog', { hasText: '입고가를 하나도 넣지 않았어요' }).getByRole('button', { name: '닫기', exact: true }).click();
      check(await costsAre('880000/900000////'), `못 읽는 줄이 있는데 입고가를 ${await costs()}로 넣었어요`);
      await costBoxes.first().click();
      await paste(ob, ['일련번호\t모델\t입고가', 'GPTEST0002\t아이폰\t1,210,000', 'GPTEST0001\t아이폰\t1,200,000', '7700104\tS26\t930,000', '7700103\tS26\t920,000',
        '7700102\tS26\t900,000', '7700101\tS26\t880,000', '7700999\tS26\t1', ''].join('\n'));
      await note.filter({ hasText: /^4대에 넣었어요 · 2대는 이미 같은 금액이에요 · 이 묶음에 없는 번호 1개\(7700999\)되돌리기$/ }).waitFor();
      await ob.locator('.batch-bar button.primary').click();
      await ob.locator('.toast', { hasText: '확인했어요. 재고 6대, 원가 대기 0대' }).waitFor();
      await note.waitFor({ state: 'detached' }); // 확인이 끝난 입고가를 되돌리는 단추가 남지 않아요.
      const done = (await unitsNow()).map(u => `${u.number} ${u.model.model_name} ${u.model.colour} ${u.state} ${u.cost}`).join(' · ');
      check(done === '7700101 SM-S942N_256G 블랙 stock 880000 · 7700102 SM-S942N_256G 블랙 stock 900000 · 7700103 SM-S942N_256G 블랙 stock 920000'
        + ' · 7700104 SM-S942N_256G 블랙 stock 930000 · GPTEST0001 UIP17PR-256 실버 stock 1200000 · GPTEST0002 UIP17PR-256 실버 stock 1210000', `확인한 묶음이 ${done}예요`);

      step = '12-4-2. 붙여넣기 입고: 확인된 폰이 있는 거래처면 통신사까지 저절로 채워져서 붙이고 Ctrl+Enter로 끝, 짐작했거나 평소와 다르면 노란 글';
      const call = (method, at, body, who = ob) => who.evaluate(async a => {
        const r = await fetch(`/pc/api${a.at}`, {
          method: a.method, cache: 'no-store', ...(a.body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(a.body) } : {}),
        });
        if (!r.ok) throw new Error(`${a.method} ${a.at.split('/')[1]} ${r.status}`);
        return r.json();
      }, { method, at, body });
      for (const name of ['가상평소거래처', '가상짐작거래처']) await call('POST', '/suppliers', { name, cost_rule: 'cost_wait' });
      const pendingOf = async who => {
        const { batches } = await call('GET', '/batches?state=pending');
        return Promise.all(batches.filter(b => b.supplier && b.supplier.name === who).map(b => call('GET', `/batches/${b.batch_id}`)));
      };
      await staff.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
      const quick = await staff.context.newPage();
      quick.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
      const openIntake = async () => {
        await quick.goto(`${base}/pc/#intake`);
        await quick.reload();
        await quick.locator('#intake-supplier option', { hasText: '가상평소거래처' }).waitFor({ state: 'attached' });
        await quick.locator('#intake-text').click();
      };
      // 붙이고 Ctrl+Enter 한 번. 누르기 전에 위 칸과 줄이 다 채워져 있어야 해요.
      const pasteAndGo = async (text, note = '', who = '가상평소거래처', carrier = 'LG U+') => {
        await paste(quick, text);
        await quick.locator('tr[data-row]:not(.wait)').waitFor();
        const seen = await quick.evaluate(() => {
          const picked = css => document.querySelector(css).selectedOptions[0].textContent;
          return [picked('#intake-supplier'), document.querySelector('.it-model').textContent, picked('.it-carrier'), picked('#intake-carrier'), document.querySelector('.it-notes').textContent].join('/');
        });
        check(seen === `${who}/UIP17PR-256 · 아이폰 17 프로 · 실버/${carrier}/${carrier}/${note}`, `붙인 뒤 채워진 것이 '${seen}'예요`);
        await quick.keyboard.press('Control+Enter');
        await quick.locator('tr[data-row]').waitFor({ state: 'detached' });
      };
      const phone = 'UIP17PR-256 (아이폰 17 프로 256G) 실버';
      await openIntake();
      // 처음 보는 거래처는 모델로 짐작하고 그렇다고 말해요(이 모델은 앞에서 SKT로 들어왔어요).
      const guess = '거래처로는 몰라서 모델로 짐작했어요. 통신사가 맞나요?';
      await pasteAndGo(`거래처: 가상짐작거래처\n${phone}\tGPTEST0007`, guess, '가상짐작거래처', 'SKT');
      // 통신사를 적어서 넣으면 다음 묶음도 그 통신사예요(모델로 짐작한 것으로 돌아가지 않아요).
      const odd = '이 모델은 지난번에 SKT였어요';
      await pasteAndGo(`거래처: 가상평소거래처\n${phone}\tGPTEST0003\tLG U+`, odd);
      await pasteAndGo(`${phone}\tGPTEST0006`, odd);
      // 확인 대기 목록도 같은 말을 해요('바로 확인하면 돼요'가 아니에요).
      await ob.goto(`${base}/pc/#pending`);
      const marksOf = who => ob.locator('table.list tbody tr', { hasText: who }).locator('td:last-child');
      await marksOf('가상짐작거래처').waitFor();
      const marks = [...await marksOf('가상짐작거래처').allTextContents(), ...await marksOf('가상평소거래처').allTextContents()].join('/');
      check(marks === `통신사를 짐작으로 넣었어요 1대 · 원가 대기 1${'/통신사가 평소와 달라요 1대 · 원가 대기 1'.repeat(2)}`, `확인 대기 목록의 표시가 '${marks}'예요`);
      /** 확인 화면의 통신사 칸 밑에(`css`면 그 자리에) 그 노란 글이 있고, 흔한 화면 폭에서 표가 옆으로 밀리지 않는지. */
      const noted = async (text, css = '.unit-usual .it-note.warn') => {
        await ob.locator(`table.units ${css}`, { hasText: text }).waitFor();
        for (const width of [1280, 1366]) {
          await ob.setViewportSize({ width, height: 900 });
          check(!(await ob.evaluate(() => document.documentElement.scrollWidth > innerWidth || document.querySelector('.scroll').scrollWidth > document.querySelector('.scroll').clientWidth)),
            `폭 ${width}에서 노란 글(${text}) 때문에 폰 표가 옆으로 밀려요`);
        }
      };
      const [guessed] = await pendingOf('가상짐작거래처');
      await ob.goto(`${base}/pc/#batch/${encodeURIComponent(guessed.batch_id)}`);
      await noted('거래처로는 몰라서 짐작으로 넣은 통신사예요. 맞나요?');
      await call('POST', `/batches/${guessed.batch_id}/reject`, { reason: '시험' });
      // 개통실이 확인하면 그 거래처의 평소 통신사가 돼요.
      for (const b of await pendingOf('가상평소거래처')) {
        await call('PATCH', `/units/${b.units[0].unit_id}`, { cost: 1200000 });
        await call('POST', `/batches/${b.batch_id}/confirm`, {});
      }
      await openIntake();
      await pasteAndGo(`거래처: 가상평소거래처\n${phone}\tGPTEST0004`);
      // 거래처를 안 적으면 지난번 거래처와 그 거래처의 통신사예요.
      await pasteAndGo(`${phone}\tGPTEST0005`);
      // 방금 넣은 묶음의 통신사를 개통실이 고치면, 화면을 열어 둔 채 붙여도 고친 것으로 채워져요(넣은 순간의 것으로 굳지 않아요).
      const lastOne = (await pendingOf('가상평소거래처')).find(b => b.units[0].number === 'GPTEST0005').units[0];
      await call('PATCH', `/units/${lastOne.unit_id}`, { carrier: 'KT' });
      await paste(quick, `${phone}\tGPTEST0008`);
      await quick.locator('tr[data-row]:not(.wait)').waitFor();
      const followed = await quick.locator('.it-carrier').evaluate(sel => sel.selectedOptions[0].textContent);
      check(followed === 'KT', `개통실이 KT로 고친 다음 묶음의 통신사가 '${followed}'예요`);
      await call('PATCH', `/units/${lastOne.unit_id}`, { carrier: 'LG U+' });
      await quick.close();
      await staff.context.clearPermissions();
      const quickly = await pendingOf('가상평소거래처');
      const told = quickly.map(b => `${b.units[0].number} ${b.units[0].carrier}`).sort().join(' · ');
      check(told === 'GPTEST0004 LG U+ · GPTEST0005 LG U+', `저절로 채워 넣은 묶음이 '${told}'예요`);

      // 개통실 확인 화면: 통신사를 평소와 다르게 고치면 그 칸 밑에 노란 글이 뜨고(표가 옆으로 밀리지 않아요), 되돌리면 없어져요.
      await ob.goto(`${base}/pc/#batch/${encodeURIComponent(quickly[0].batch_id)}`);
      const carrierSel = ob.locator('table.units select[id$="-carrier"]');
      const anyNote = ob.locator('table.units .unit-usual .it-note');
      const markLine = ob.locator('.marks', { hasText: '통신사가 평소와 달라요 1대' });
      await carrierSel.waitFor();
      check((await anyNote.count()) + (await markLine.count()) === 0, '통신사가 평소와 같은데 노란 글이나 표시가 있어요');
      await carrierSel.selectOption('KT');
      await noted('이 거래처는 지난번에 LG U+였어요');
      await markLine.waitFor();
      await carrierSel.selectOption('LG U+');
      await anyNote.waitFor({ state: 'detached' });
      await markLine.waitFor({ state: 'detached' });
      for (const b of quickly) await call('POST', `/batches/${b.batch_id}/reject`, { reason: '시험' });

      step = '12-4-3. 바코드로 들어온 폰: 앞 묶음에서 그 바코드의 모델을 고치면 먼저 와 있던 폰은 목록과 그 줄이 말하고, 통신사 한꺼번에는 평소 통신사부터';
      const { model_names: [iphone] } = await call('GET', '/models?q=UIP17PR-256');
      const { supplier: shop } = await call('GET', `/batches/${batch}`);
      /** 직원이 상품 바코드만 찍어(적힌 이름이 없어요) 넣은 폰 한 대의 묶음. */
      const boxed = async (supplier, number, carrier) => {
        const { batch_id: id } = await call('POST', '/intake', {
          batch_id: await ob.evaluate(() => crypto.randomUUID()), supplier_id: supplier.supplier_id, receive_method: 'parcel',
          units: [{ brand: 'apple', number, via: 'scan', gtin: '0190000000015', gtin_doubt: false, carrier }],
        }, staff.page);
        return call('GET', `/batches/${id}`);
      };
      const nameIt = (b, colour) => call('POST', `/units/${b.units[0].unit_id}/model`, { model_id: iphone.colours.find(c => c.colour === colour).model_id, rebind: true });
      const wrong = await boxed(shop, 'GPTEST0008', 'KT');
      await nameIt(wrong, '실버');
      const waiting = await boxed(quickly[0].supplier, 'GPTEST0009', 'unknown');
      check(waiting.units[0].model && waiting.units[0].model.colour === '실버', '같은 바코드의 폰에 앞 묶음에서 붙인 모델이 저절로 붙지 않았어요');
      await nameIt(wrong, '딥블루');
      await ob.goto(`${base}/pc/#pending`);
      const saidOf = b => ob.locator('table.list tbody tr', { has: ob.locator(`a.row-link[href="#batch/${b.batch_id}"]`) }).locator('td').last();
      await saidOf(waiting).waitFor();
      // 앞 묶음은 [확인]이 출고가를 넣으니 '원가 대기'가 없고, 거래처가 '원가 대기'인 뒤 묶음에는 있어요.
      const said = [await saidOf(wrong).textContent(), await saidOf(waiting).textContent()].join('/');
      check(said === '통신사가 평소와 달라요 1대/바코드와 다른 모델 1대 · 통신사 모름 1대 · 원가 대기 1', `확인 대기 목록의 표시가 '${said}'예요`);
      await ob.goto(`${base}/pc/#batch/${encodeURIComponent(waiting.batch_id)}`);
      await noted('바코드와 다른 모델이에요', '.unit-said.differs');
      await noted('이 거래처는 지난번에 LG U+였어요');
      check((await ob.locator('#b-bulk-carrier').inputValue()) === 'LG U+', `통신사 한꺼번에가 '${await ob.locator('#b-bulk-carrier').inputValue()}'부터예요`);
      await ob.getByRole('button', { name: '통신사 넣기', exact: true }).click();
      await anyNote.waitFor({ state: 'detached' });
      check((await carrierSel.inputValue()) === 'LG U+', `[통신사 넣기]가 '${await carrierSel.inputValue()}'를 넣었어요`);
      // 이 묶음을 열어 둔 사이 앞 묶음을 다시 고치면, 칸 하나만 고쳐도 표시 줄과 그 줄의 노란 글이 같이 바뀌어요.
      const keyMark = ob.locator('.marks', { hasText: '바코드와 다른 모델 1대' });
      await keyMark.waitFor();
      await nameIt(wrong, '실버');
      await carrierSel.selectOption('KT');
      await keyMark.waitFor({ state: 'detached' });
      await ob.locator('table.units .unit-said.differs').waitFor({ state: 'detached' });
      await nameIt(wrong, '딥블루');
      await carrierSel.selectOption('LG U+');
      await keyMark.waitFor();
      await noted('바코드와 다른 모델이에요', '.unit-said.differs');
      for (const b of [wrong, waiting]) await call('POST', `/batches/${b.batch_id}/reject`, { reason: '시험' });

      step = '12-4-4. 매장이 폰 앱으로 먼저 올린 폰: 개통실이 [확인 대기]에 거래처 글을 붙이면 단추 한 번으로 이름 · 통신사 · 입고가가 들어가고 바로 [확인]';
      {
        const app = async (at, body, token = '') => {
          const r = await fetch(`${base}/api/v1${at}`, {
            method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'X-Gp-App-Version': '0.1.0', ...(token && { Authorization: `Bearer ${token}` }) },
          });
          const got = await r.json();
          check(r.ok, `앱의 ${at}가 ${r.status} ${got.error && got.error.code}예요`);
          return got;
        };
        await server.command('work today 이시험 다산');
        const { token } = await app('/login', { name: '이시험', pin: '1357', install_id: '00000000-0000-4000-8000-0000000000d1', device_model: null, batch_id: null });
        const early = { batch_id: await ob.evaluate(() => crypto.randomUUID()) };
        const numbers = ['GPTEST0051', 'GPTEST0052', 'GPTEST0053', 'GPTEST0054'];
        // 상자의 번호만 읽혀서 모델도 통신사도 없어요.
        await app('/batches', {
          ...early, supplier_id: shop.supplier_id, supplier_name: null, receive_method: 'parcel', tracking_no: null, declared_count: numbers.length, count_reason: null, note: null, place_id: null,
          place_reason: null, registered_at: Number(await server.command('now')), clock_offset_ms: 0, seen_place_id: null, receipt: null,
          units: numbers.map(number => ({ brand: 'apple', number, read: 'auto', raw: `S${number}`, format: 'CODE_128', carrier: 'unknown' })),
        }, token);
        await ob.goto(`${base}/pc/#pending`);
        await saidOf(early).waitFor();
        check(/모델 이름 .*통신사 모름 4대 · 원가 대기 4/.test(await saidOf(early).textContent()), `앱으로 올린 묶음의 표시가 '${await saidOf(early).textContent()}'예요`);
        // 번호가 다 서버에 있어도 모델이 적힌 글이라 [번호 찾기]가 아니라 [입고하기]로 가요.
        await ob.evaluate(() => { document.activeElement.blur(); });
        await paste(ob, numbers.map((n, i) => `UIP17PR-256 실버 ${n} SKT 입고가 ${117 + i}만`).join('\n'));
        const box = ob.locator('#intake-fill');
        await box.getByText('이미 확인 대기에 있는 폰 4대예요(다산). 글에 적힌 모델 이름 4 · 통신사 4 · 입고가 4를 그 폰에 넣을까요?', { exact: true }).waitFor();
        check(new URL(ob.url()).hash === '#intake' && await ob.locator('#intake-go').isDisabled(), '붙인 글이 [입고하기]로 안 갔거나, 넣을 새 폰이 없는데 [입고 완료]가 눌려요');
        for (const width of [1280, 1366]) {
          await ob.setViewportSize({ width, height: 900 });
          check(!(await ob.evaluate(() => document.documentElement.scrollWidth > innerWidth)), `폭 ${width}에서 확인 대기의 폰 줄 때문에 화면이 옆으로 밀려요`);
        }
        await shot(ob, 'intake-fill');
        // 넣었는데 답만 못 받았으면 줄은 그대로예요. 다시 누르면 두 번 넣지 않고 넣었다고 해요.
        await ob.route('**/pc/api/intake/fill', async route => {
          await route.fetch();
          await swap(route, { status: 502, body: '' });
        }, { times: 1 });
        const put = box.getByRole('button', { name: '확인 대기 4대에 넣기', exact: true });
        const lines = ob.locator('tr[data-row]');
        await put.click();
        await ob.locator('#intake-status', { hasText: '답을 못 받았어요. 다시 눌러 주세요' }).waitFor();
        check((await lines.count()) === 4, `답을 못 받았는데 줄이 ${await lines.count()}개예요`);
        await put.click();
        await ob.locator('#intake-status', { hasText: /^4대에 넣었어요$/ }).waitFor();
        check((await lines.count()) === 0 && await box.isHidden(), '넣은 줄이나 상자가 남았어요');
        await ob.getByRole('button', { name: '묶음 보기', exact: true }).click();
        await ob.locator('table.units').waitFor();
        check(new URL(ob.url()).hash === `#batch/${early.batch_id}`, '[묶음 보기]가 그 묶음으로 안 가요');
        const put4 = (await call('GET', `/batches/${early.batch_id}`)).units.map(u => `${u.number} ${u.model && u.model.model_name} ${u.model && u.model.colour} ${u.carrier} ${u.cost}`).join(' · ');
        check(put4 === numbers.map((n, i) => `${n} UIP17PR-256 실버 SKT ${1170000 + 10000 * i}`).join(' · '), `넣은 폰이 ${put4}예요`);
        await ob.getByRole('link', { name: '확인 대기', exact: true }).click();
        await saidOf(early).filter({ hasText: /^바로 확인하면 돼요$/ }).click();
        await ob.locator('.batch-bar button.primary').click();
        await ob.locator('.toast', { hasText: '확인했어요. 재고 4대, 원가 대기 0대' }).waitFor();
      }
      await ob.close();
    }

    step = '12-4-3. 부르는 이름으로 붙인 폰: called_name_takes_the_suppliers_usual_name(설계 2026-12-23 3-2)';
    {
      // 제 묶음을 제가 [확인]할 수 있는 관리자로 해요.
      const boss = await openPage(browser, errors, c => c.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base }));
      const cn = boss.page;
      await cn.goto(`${base}/pc`);
      await cn.getByRole('button', { name: '관리자' }).click();
      await cn.getByLabel('관리자 비밀번호').fill('735190');
      await cn.getByRole('button', { name: '로그인' }).click();
      await cn.getByRole('link', { name: '입고하기', exact: true }).waitFor();
      // 시험거래처는 12-4-1에서 이 폰을 UIP17PR-256으로 넣었어요. 다른 거래처는 같은 폰을 다른 폰클 이름으로 넣어 왔어요.
      const put = await cn.evaluate(async () => {
        const post = async (path, body) => {
          const r = await fetch(`/pc/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
          const got = await r.json();
          if (!r.ok) throw new Error(`${path} ${r.status} ${got.error.message}`);
          return got;
        };
        const { places } = await (await fetch('/pc/api/intake/lists', { cache: 'no-store' })).json();
        const { supplier_id } = await post('/suppliers', { name: '가상거래처2' });
        const batch_id = crypto.randomUUID();
        const new_model = { model_name: 'AIP17PR-256', pet_name: '아이폰 17 프로', capacity: '256G', colour: '실버', kind: '휴대폰' };
        await post('/intake', { batch_id, supplier_id, receive_method: 'parcel', place_id: places[0].place_id,
          units: [{ brand: 'apple', number: 'GPTEST0041', via: 'paste', name: 'AIP17PR-256 실버', new_model, carrier: 'SKT', cost: 1230000 }] });
        return (await post(`/batches/${encodeURIComponent(batch_id)}/confirm`, {})).state;
      });
      check(put === 'confirmed', `다른 거래처의 폰을 미리 넣지 못했어요(${put})`);
      await cn.getByRole('link', { name: '입고하기', exact: true }).click();
      await cn.locator('#intake-supplier option', { hasText: '가상거래처2' }).waitFor({ state: 'attached' });
      await cn.locator('#intake-text').click();
      await cn.evaluate(text => navigator.clipboard.writeText(text), '거래처: 시험거래처\n아이폰 17 프로 256 실버 GPTEST0042 SKT');
      await cn.keyboard.press('Control+V');
      // 붙이기만 했는데 모델이 정해져서 고를 것이 없어요.
      const named = cn.locator('tr[data-row]', { hasText: 'GPTEST0042' });
      const model = named.locator('.it-model');
      await model.filter({ hasText: 'UIP17PR-256' }).waitFor();
      await named.locator('.it-notes', { hasText: '이 거래처에서 늘 들어오던 이름이에요' }).waitFor();
      await cn.locator('#intake-go:not([disabled])', { hasText: '입고 완료 (1대)' }).waitFor();
      check(await cn.locator('#intake-groups').isHidden(), '모델이 정해졌는데 [골라 주세요]가 보여요');
      await cn.locator('#intake-supplier').selectOption({ label: '가상거래처2' });
      await model.filter({ hasText: 'AIP17PR-256' }).waitFor();
      check(await cn.locator('#intake-groups').isHidden(), '거래처를 바꿨더니 모델을 다시 골라야 해요');
      // 한 번 눌러 다른 이름으로 바꿔요. 사람이 고른 이름은 거래처를 바꿔도 그대로예요.
      await named.locator('button', { hasText: 'UIP17PR-256(으)로 바꾸기' }).click();
      await model.filter({ hasText: 'UIP17PR-256' }).waitFor();
      await cn.locator('#intake-supplier').selectOption({ label: '시험거래처' });
      await cn.locator('#intake-supplier').selectOption({ label: '가상거래처2' });
      await cn.waitForTimeout(500);
      check(/UIP17PR-256/.test(await model.textContent()), `사람이 고른 이름이 거래처를 바꿨더니 '${await model.textContent()}'(으)로 바뀌었어요`);
      await cn.getByRole('button', { name: '비우기', exact: true }).click();
      await named.waitFor({ state: 'detached' });
      await closeChecked(boss.context, cn, '이름 관리자');
    }

    step = '12-5. 판매 ② 접수(개통실): office_must_pick_store_and_seller';
    await page.goto(`${base}/pc/#consult`);
    await page.locator('nav.side a.on[data-tab="consult"]').waitFor();
    await pickQuote(page);
    const ofs = page.locator('section.slip');
    const ofGo = ofs.getByRole('button', { name: '접수', exact: true });
    await ofGo.click();
    await page.locator('#slip-as-place').waitFor();
    await page.locator('#slip-cust-name').fill('손님넷');
    await page.locator('#slip-cust-phone').fill('01044445555');
    await page.locator('#slip-cust-rrn').fill('7703031000000');
    await page.locator('#slip-deal-agency').selectOption('AB');
    // office_serial_note_uses_picked_store: 개통실이 고른 매장의 재고면 '이 매장 재고예요'(전체 점검 S2C-9).
    await page.locator('#slip-as-place').selectOption({ label: '창동' });
    await page.locator('#slip-deal-serial').fill('0000777');
    await page.locator('#slip-deal-serial').press('Tab');
    await ofs.locator('.slip-serial-note', { hasText: '이 매장 재고예요' }).waitFor();
    await page.locator('#slip-as-place').selectOption({ label: '다산' });
    await ofs.locator('.slip-serial-note', { hasText: '다른 매장(창동) 재고예요' }).waitFor();
    await page.locator('#slip-deal-serial').fill('');
    await page.locator('#slip-deal-serial').press('Tab');
    await page.locator('#slip-as-place').selectOption('');
    await ofs.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    check(await ofGo.isDisabled(), '매장·판매자를 고르기 전에 [접수]가 열려 있어요');
    // go_locked_says_why(전체 점검 SLIP-12): 잠긴 [접수] 아래에 까닭 한 줄이 있고, 매장 · 판매자를 다 고르면 사라져요.
    const asNeed = ofs.locator('.slip-act .slip-as-need');
    check((await asNeed.count()) === 1 && (await asNeed.textContent()) === '위에서 매장과 판매자를 먼저 골라 주세요', '잠긴 [접수] 아래에 까닭 줄이 없어요');
    await page.locator('#slip-as-place').selectOption({ label: '다산' });
    check(await ofGo.isDisabled(), '판매자를 고르기 전에 [접수]가 열려 있어요');
    check((await asNeed.count()) === 1, '판매자를 고르기 전인데 까닭 줄이 사라졌어요');
    await page.locator('#slip-as-seller').selectOption('직원가');
    check(!(await ofGo.isDisabled()), '매장·판매자를 골랐는데 [접수]가 잠겨 있어요');
    check((await asNeed.count()) === 0, '매장·판매자를 골랐는데 까닭 줄이 남았어요');
    await ofGo.click();
    // office_lost_answer_says_slips(5차 점검 G2-2 · B7-seam-office-words): 개통실·관리자 메뉴에는 [내 접수]가 없고 [접수]만 있어요.
    // 대신 접수의 답을 못 받은 뒤 [로그아웃]을 누르면 왼쪽 메뉴 [접수] 목록에서 확인하라고 물어요(접수 칸의 [접수] 단추와 헷갈리지
    // 않게 메뉴 자리를 말해요). [아니요]면 그대로고, [다시 보내기]로 마쳐요.
    await page.route('**/pc/api/slips', r => (r.request().method() === 'POST' ? r.abort() : r.continue()));
    await ofs.locator('.slip-sum').getByRole('button', { name: '접수 확정' }).click();
    const ofRetry = ofs.getByRole('button', { name: '다시 보내기' });
    await ofRetry.waitFor({ timeout: 5_000 });
    await page.getByRole('button', { name: '로그아웃' }).click();
    const ofAsk = page.locator('dialog.ask', { hasText: '보낸 접수가 들어갔을 수 있어요.' });
    await ofAsk.waitFor();
    const ofAskText = (await ofAsk.locator('.ask-title').textContent()) || '';
    check2(ofAskText === '보낸 접수가 들어갔을 수 있어요. 왼쪽 메뉴 [접수] 목록에서 확인한 뒤 로그아웃할까요?', `개통실의 답을 못 받은 뒤 [로그아웃] 물음이 '${ofAskText}'예요`);
    await ofAsk.getByRole('button', { name: '아니요', exact: true }).click();
    await ofAsk.waitFor({ state: 'detached' });
    await page.unroute('**/pc/api/slips');
    await ofRetry.click();
    await ofs.locator('.slip-done').waitFor();
    const ledgerRows = JSON.parse(await server.command('ledger rows'));
    check(ledgerRows.length === 3, `장부 줄이 ${ledgerRows.length}줄이에요`);
    check(ledgerRows[2]['판매자'] === '직원가' && ledgerRows[2]['고객명'] === '손님넷', '개통실 접수의 장부 판매자가 고른 사람이 아니에요');

    // 판매 ② [내 접수]·[접수](설계 5-4): 손님 값은 가리지 않고 그대로(사장님 결정 2026-12-19), 고치기·취소 단추는 어디에도 없어요.
    step = '12-6. 판매 ② 목록: my_slips_lists_mine_only · staff_has_no_resend · detail_is_open · detail_warnings_readable · no_edit_or_cancel_buttons · office_list_stuck_first · office_stuck_shows_reason · stuck_says_no_hand_typing · detail_opens_once · late_list_answer_ignored · admin_resend_button_only_for_unsent · resend_says_not_yet';
    // 장부가 막힌 채 개통실이 하나 더 접수 → 10분 넘게 지나면 '못 넣음'(stuck).
    await server.command('ledger fail ledger_busy 1000');
    await ofs.locator('.slip-done').getByRole('button', { name: '새 상담', exact: true }).click();
    await pickQuote(page);
    await ofGo.click();
    await page.locator('#slip-as-place').selectOption({ label: '다산' });
    await page.locator('#slip-as-seller').selectOption('직원가');
    await page.locator('#slip-cust-name').fill('손님다섯');
    await page.locator('#slip-cust-phone').fill('01055556666');
    await page.locator('#slip-cust-rrn').fill('6604042000000');
    await page.locator('#slip-deal-agency').selectOption('AB');
    await ofs.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await ofGo.click();
    await ofs.locator('.slip-sum').getByRole('button', { name: '접수 확정' }).click();
    await ofs.locator('.slip-done', { hasText: '장부에 넣는 중이에요' }).waitFor();
    await server.command('clock add 660000');
    const noEdit = async (p, where) => {
      const labels = await p.locator('section.slips button, dialog.slip-detail button').allTextContents();
      check(labels.length > 0 && !labels.some(t => /고치기|취소|삭제/.test(t)), `${where}에 고치기·취소·삭제 단추가 있어요: ${labels.join('/')}`);
    };
    // detail_warnings_readable(설치 전 점검 PCSLIP-1): 상세 창의 경고는 한 줄씩 글로 보여요(경고 줄 수 = 서버가 준 경고 수). 전에는
    // 그 자리에 '[object HTMLParagraphElement],…nullnull' 글이 보여서 PC에서 경고를 읽을 수 없었어요.
    const detailReadable = async (p, d, where) => {
      const no = ((await d.locator('h2').textContent()) || '').replace(/^접수 /, '');
      const got = await p.evaluate(async n => (await (await fetch(`/pc/api/slips/${encodeURIComponent(n)}`, { cache: 'no-store' })).json()).slip, no);
      const want = got.warn.length + (got.ledger.missing.length ? 1 : 0) + (got.dup_of ? 1 : 0);
      const text = await d.innerText();
      check(got.warn.some(w => w.includes('장부 이름이 없어서')) && !got.price, `시험 준비: ${where}에서 연 접수에 이름표 경고가 없거나 단가표 값이 있어요`);
      check(!/\[object/.test(text) && !/(^|\n)(null)+(\n|$)/.test(text), `${where} 상세에 [object …]나 null 글이 보여요: ${text.split('\n').filter(l => /\[object|null/.test(l)).join(' / ').slice(0, 160)}`);
      check(text.includes('장부 이름이 없어서') && (await d.locator('p.cs-warn').count()) === want,
        `${where} 상세의 경고 줄이 ${await d.locator('p.cs-warn').count()}개예요(${want}개여야 해요)`);
      // 목록의 경고 칸도 상세의 줄 수와 같아요(FLOWALL-3).
      const cell = await p.locator('table.slips tbody tr').filter({ has: p.getByRole('button', { name: no, exact: true, includeHidden: true }) }).locator('td').nth(8).textContent();
      check(cell === `${want}건`, `${where} 목록의 경고 칸이 '${cell}'인데 상세의 경고는 ${want}줄이에요`);
    };
    // my_slips_lists_mine_only: 직원은 자기가 누른 접수만(개통실이 직원가 이름으로 낸 것은 아니에요).
    await sp.goto(`${base}/pc/#myslips`);
    const myRows = sp.locator('table.slips tbody tr');
    await myRows.first().waitFor();
    check((await myRows.count()) === 2, `[내 접수] 줄이 ${await myRows.count()}개예요`);
    const myText = await sp.locator('table.slips').textContent();
    check(myText.includes('손님시험') && myText.includes('손님둘') && !myText.includes('손님넷') && !myText.includes('손님다섯'),
      '[내 접수]에 내가 누른 접수만 있지 않아요');
    check(myText.includes('장부에 들어갔어요'), '[내 접수]에 장부 상태가 없어요');
    // staff_has_no_resend
    check((await sp.getByRole('button', { name: '다시 넣기' }).count()) === 0, '직원 [내 접수]에 [다시 넣기]가 있어요');
    // 못 넣은 줄이 있어도 직원에게는 '손으로 적지 마세요'(개통실의 일)를 보이지 않아요: 못 넣은 줄 하나를 흉내 내요.
    await sp.route('**/pc/api/slips/mine', async r => {
      const resp = await r.fetch();
      const j = await resp.json();
      j.rows[0].ledger = { ...j.rows[0].ledger, state: 'stuck', row: null };
      await swap(r, { response: resp, json: j });
    });
    await sp.locator('section.slips').getByRole('button', { name: '새로 보기' }).click();
    await myRows.first().filter({ hasText: '장부에 못 넣었어요. 개통실에 알려 주세요' }).waitFor();
    check(!(await sp.locator('section.slips').textContent()).includes('손으로 적지 마세요'), '직원 [내 접수]에 개통실 알림(손으로 적지 마세요)이 보여요');
    await sp.unroute('**/pc/api/slips/mine');
    await sp.locator('section.slips').getByRole('button', { name: '새로 보기' }).click();
    await myRows.first().filter({ hasText: '장부에 들어갔어요' }).waitFor();
    // detail_is_open: 맨 위(새것) = 손님둘. 창에는 손님 값 그대로와 처음 입력 기록 안내.
    await myRows.first().locator('button.link').click();
    const det = sp.locator('dialog.slip-detail');
    await det.waitFor();
    const detText = await det.textContent();
    check(detText.includes('판매사가 처음 입력한 기록이에요. 장부에서 고친 값과 다를 수 있어요.'), '상세에 처음 입력 기록 안내가 없어요');
    check(detText.includes('손님둘') && detText.includes('010-2222-3333') && detText.includes('3000000'), '상세에 손님 값이 그대로 보이지 않아요');
    check(!detText.includes('손*둘') && !detText.includes('****'), '상세에 가린 손님 값이 남았어요');
    await detailReadable(sp, det, '직원 [내 접수]');
    // first_record_wraps(전체 점검 SLIP-12): 처음 입력 기록의 값 칸은 줄바꿈을 살리고 긴 글을 칸 안에서 접어요(가로로 밀리지 않게).
    const firstTd = det.locator('table.slip-first td');
    check((await firstTd.count()) > 0, '상세에 처음 입력한 기록 표가 없어요');
    const firstCss = await firstTd.first().evaluate(el => {
      const c = getComputedStyle(el);
      return `${c.whiteSpace}|${c.wordBreak}`;
    });
    check(firstCss === 'pre-wrap|break-all', `처음 입력 기록 값 칸의 접기 모양이 '${firstCss}'예요`);
    // no_edit_or_cancel_buttons: 목록·상세 어디에도.
    await noEdit(sp, '[내 접수] 목록·상세');
    await det.getByRole('button', { name: '닫기' }).click();
    await det.waitFor({ state: 'detached' });
    // office_list_stuck_first: 개통실 [접수]는 모든 매장, 못 넣은 것이 맨 위. 관리자가 아니면 [다시 넣기]가 없어요.
    await page.goto(`${base}/pc/#slips`);
    const offRows = page.locator('table.slips tbody tr');
    await offRows.first().waitFor();
    check((await offRows.count()) === 4, `[접수] 줄이 ${await offRows.count()}개예요`);
    const top = await offRows.first().textContent();
    check(top.includes('손님다섯') && top.includes('장부에 못 넣었어요'), `[접수] 맨 위가 못 넣은 접수가 아니에요: ${top}`);
    check((await page.getByRole('button', { name: '다시 넣기' }).count()) === 0, '개통실(관리자 아님)에 [다시 넣기]가 있어요');
    await noEdit(page, '[접수] 목록');
    // office_stuck_shows_reason: 개통실 목록의 못 넣은 줄은 까닭을 보여요(직원 글 '개통실에 알려 주세요'가 아니에요).
    // 10분 넘게 '바빠요'면 장부 칸이 값을 거절하는 것일 수 있어서 볼 곳(드롭다운 · 보호된 칸)을 알려요(설치 전 점검 SRVSLIP-1).
    check(top.includes('장부에 못 넣었어요 · 장부가 값을 받지 않는 것 같아요') && top.includes('드롭다운') && !top.includes('개통실에 알려 주세요'),
      `[접수] 못 넣은 줄에 까닭이 없어요: ${top}`);
    // stuck_says_no_hand_typing(설치 전 점검 SRVSLIP-2): 못 넣은 접수를 장부에 손으로 적으면 풀린 뒤 서버가 또 넣어 같은 손님이 두 줄이 돼요.
    // 못 넣은 것이 있는 동안 표 바로 위에 한 줄로 알려요.
    const handText = '장부에 손으로 적지 마세요. 풀리면 서버가 저절로 넣어요.';
    check((await page.locator('section.slips p:has(+ .scroll)').allTextContents()).join('|') === handText,
      `못 넣은 접수가 있는데 표 위에 '손으로 적지 마세요'가 없어요: ${(await page.locator('section.slips p').allTextContents()).join('|')}`);
    // detail_opens_once: 접수번호를 빨리 두 번 눌러도 상세 창은 하나예요.
    await offRows.first().locator('button.link').dblclick();
    const offOnce = page.locator('dialog.slip-detail');
    await offOnce.first().waitFor();
    await page.evaluate(() => new Promise(ok => setTimeout(ok, 600)));
    check((await offOnce.count()) === 1, `접수번호를 두 번 누르니 상세 창이 ${await offOnce.count()}개 떠요`);
    await detailReadable(page, offOnce, '개통실 [접수]');
    await offOnce.getByRole('button', { name: '닫기' }).click();
    await offOnce.waitFor({ state: 'detached' });
    // late_list_answer_ignored: 31일 답이 늦게 와도 그 뒤에 고른 7일 목록을 덮지 않아요.
    let lateDone;
    const late = new Promise(ok => { lateDone = ok; });
    await page.route('**/pc/api/slips?days=31*', async r => {
      await new Promise(ok => setTimeout(ok, 1200));
      await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rows: [] }) });
      lateDone();
    });
    const dayBox = page.locator('section.slips .choices');
    await dayBox.getByRole('button', { name: '31일', exact: true }).click();
    await dayBox.getByRole('button', { name: '7일', exact: true }).click();
    await late;
    await page.evaluate(() => new Promise(ok => setTimeout(ok, 300)));
    check((await offRows.count()) === 4 && !(await page.locator('section.slips').textContent()).includes('최근 31일에 접수가 없어요'),
      '늦게 온 31일 목록이 7일 목록을 덮었어요');
    await page.unroute('**/pc/api/slips?days=31*');
    // office_list_says_more(전체 점검 SLIP-4): 500줄에서 잘린 답(more)이면 표 위에 알려요. 다 받은 답이면 그 줄이 없어요.
    const moreLine = page.locator('section.slips .slips-more');
    check((await moreLine.count()) === 0, '잘리지 않은 목록인데 500줄 알림이 보여요');
    await page.route('**/pc/api/slips?days=31*', async r => {
      const resp = await r.fetch();
      const j = await resp.json();
      await swap(r, { response: resp, json: { ...j, more: true } });
    });
    await dayBox.getByRole('button', { name: '31일', exact: true }).click();
    await moreLine.waitFor();
    check((await moreLine.textContent()) === '500줄까지만 보여요. 매장을 고르거나 기간을 줄여 주세요' && (await moreLine.getAttribute('role')) === 'status',
      '500줄 알림 글이 달라요');
    check((await offRows.count()) === 4, '500줄 알림과 함께 표가 보이지 않아요');
    await page.unroute('**/pc/api/slips?days=31*');
    await dayBox.getByRole('button', { name: '7일', exact: true }).click();
    await moreLine.waitFor({ state: 'detached' });
    check((await offRows.count()) === 4, '7일 목록으로 돌아오지 않았어요');
    // admin_resend_button_only_for_unsent: 관리자는 못 넣은 줄에만 [다시 넣기], 누르면 장부에 들어가요.
    const adm = await openPage(browser, errors);
    await adm.page.goto(`${base}/pc`);
    await adm.page.getByRole('button', { name: '관리자' }).click();
    await adm.page.getByLabel('관리자 비밀번호').fill('735190');
    await adm.page.getByRole('button', { name: '로그인' }).click();
    await adm.page.locator('nav.side').waitFor();
    await adm.page.goto(`${base}/pc/#slips`);
    const admRows = adm.page.locator('table.slips tbody tr');
    await admRows.first().waitFor();
    check((await adm.page.getByRole('button', { name: '다시 넣기' }).count()) === 1, '[다시 넣기]가 못 넣은 접수 하나에만 있지 않아요');
    check((await admRows.first().getByRole('button', { name: '다시 넣기' }).count()) === 1, '[다시 넣기]가 못 넣은 줄에 없어요');
    check((await adm.page.locator('section.slips').textContent()).includes(handText), '관리자 [접수]에 손으로 적지 말라는 줄이 없어요');
    // resend_says_not_yet(설치 전 점검 SRVSLIP-5): 또 못 넣었으면 알림도 표와 같은 까닭을 말해요. 관리자에게 '개통실에 알려 주세요'라고
    // 하지 않고, 아직 보내는 중일 수 있으니(서버는 6초까지만 기다려요) 못 넣었다고 단정하지 않아요.
    await admRows.first().getByRole('button', { name: '다시 넣기' }).click();
    const admToast = adm.page.locator('.toast');
    await admToast.waitFor();
    const notYet = (await admToast.textContent()) || '';
    check(notYet.includes(' · 아직 장부에 안 들어갔어요 · 장부가 값을 받지 않는 것 같아요.') && notYet.endsWith('확인해 주세요. 30초쯤 뒤 목록을 다시 봐 주세요'),
      `다시 넣지 못한 알림 글이 달라요: ${notYet}`);
    check(!notYet.includes('개통실에 알려 주세요') && !notYet.includes('못 넣었어요'), `관리자의 [다시 넣기] 알림이 직원 글이에요: ${notYet}`);
    await server.command('ledger fail ledger_busy 0');
    await admRows.first().getByRole('button', { name: '다시 넣기' }).click();
    await adm.page.locator('table.slips tbody tr', { hasText: '손님다섯' }).filter({ hasText: '장부에 들어갔어요' }).waitFor();
    check((await adm.page.getByRole('button', { name: '다시 넣기' }).count()) === 0, '다시 넣은 뒤에도 [다시 넣기]가 있어요');
    check(!(await adm.page.locator('section.slips').textContent()).includes(handText), '장부에 다 들어갔는데 표 위에 손으로 적지 말라는 줄이 남았어요');
    await closeChecked(adm.context, adm.page, '접수 관리자');
    step = '12-6-0. 판매 ② 목록(실무자 점검 UX-6): list_reloads_itself · keeps_filter_on_reload · as_of_text · no_reload_under_detail · quiet_fail_keeps_table · resend_focus_kept · no_reload_while_resending · resend_answer_after_leaving · no_reload_while_selected · no_reload_while_pressed · no_reload_while_aiming · long_name_wraps';
    {
      // 시계를 손으로 돌려요: 목록은 30초마다 스스로 다시 읽어요. 새 접수는 목록 답에 지어낸 줄을 하나 얹어 흉내 내요.
      const au = await openPage(browser, errors, c => c.clock.install());
      const up = au.page;
      await up.goto(`${base}/pc`);
      await up.getByRole('button', { name: '관리자' }).click();
      await up.getByLabel('관리자 비밀번호').fill('735190');
      await up.getByRole('button', { name: '로그인' }).click();
      await up.locator('nav.side').waitFor();
      await up.goto(`${base}/pc/#slips`);
      const upRows = up.locator('table.slips tbody tr');
      await upRows.first().waitFor();
      let upExtra = false;
      let upFail = false;
      let upCalls = 0;
      await up.route('**/pc/api/slips?days=*', async r => {
        upCalls += 1;
        if (upFail) {
          await r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'busy', message: '지어낸 실패예요' } }) });
          return;
        }
        const res = await r.fetch();
        const j = await res.json();
        // 지어낸 줄은 '못 넣음'이라 관리자에게 [다시 넣기]가 보여요.
        if (upExtra && j.rows.length) j.rows.push({ ...j.rows[0], no: '가상접수-1', ledger: { state: 'stuck' } });
        await swap(r, { response: res, json: j });
      });
      const upDays = up.locator('section.slips .choices');
      await upDays.getByRole('button', { name: '31일', exact: true }).click();
      await up.waitForFunction(() => {
        const b = [...document.querySelectorAll('section.slips .choices button')].find(x => x.textContent === '31일');
        return b && b.getAttribute('aria-pressed') === 'true' && document.querySelectorAll('table.slips tbody tr').length > 0;
      });
      const upAsOf = up.locator('section.slips .slips-asof');
      const asOf0 = (await upAsOf.textContent()) || '';
      check(/^\d{2}:\d{2} 기준$/.test(asOf0), `[새로 보기] 옆 읽은 때 글이 '${asOf0}'예요`);
      const upN = await upRows.count();
      // list_reloads_itself · keeps_filter_on_reload · as_of_text: [새로 보기]를 누르지 않아도 새 줄이 보이고, 고른 31일은 그대로예요.
      upExtra = true;
      await up.clock.runFor(61_000);
      await up.locator('table.slips tbody tr', { hasText: '가상접수-1' }).waitFor();
      check((await upRows.count()) === upN + 1, `스스로 다시 읽은 목록이 ${await upRows.count()}줄이에요(${upN + 1}줄이어야 해요)`);
      check((await upDays.getByRole('button', { name: '31일', exact: true }).getAttribute('aria-pressed')) === 'true', '스스로 다시 읽은 뒤 기간이 31일이 아니에요');
      await up.waitForFunction(old => {
        const el = document.querySelector('section.slips .slips-asof');
        return el !== null && /^\d{2}:\d{2} 기준$/.test(el.textContent) && el.textContent !== old;
      }, asOf0);
      // no_reload_under_detail: 접수 상세 창이 떠 있는 동안에는 다시 읽지 않아요(보던 표 그대로).
      await upRows.first().locator('button.link').click();
      const upDet = up.locator('dialog.slip-detail');
      await upDet.waitFor();
      await up.locator('table.slips').evaluate(e => { e.__gp_same = true; });
      const callsOpen = upCalls;
      await up.clock.runFor(31_000);
      await up.waitForTimeout(300);
      check(upCalls === callsOpen, '상세 창이 떠 있는데 목록을 다시 읽었어요');
      check(await up.locator('table.slips').evaluate(e => e.__gp_same === true), '상세 창이 떠 있는데 목록을 다시 그렸어요');
      await upDet.getByRole('button', { name: '닫기' }).click();
      await upDet.waitFor({ state: 'detached' });
      // quiet_fail_keeps_table: 스스로 읽다가 못 읽으면 보던 표를 그대로 둬요. [새로 보기]로 못 읽으면 까닭을 보여요(전과 같아요).
      upFail = true;
      await up.clock.runFor(31_000);
      await up.waitForTimeout(300);
      check(upCalls > callsOpen, '상세 창을 닫은 뒤에도 목록을 스스로 다시 읽지 않아요');
      check(await up.locator('table.slips').evaluate(e => e.__gp_same === true), '스스로 읽다 못 읽었는데 보던 표를 지웠어요');
      check((await up.locator('section.slips .error').count()) === 0, '스스로 읽다 못 읽었는데 오류 글을 띄웠어요');
      await up.locator('section.slips').getByRole('button', { name: '새로 보기' }).click();
      await up.locator('section.slips .error', { hasText: '지어낸 실패예요' }).waitFor();
      upFail = false;
      await up.clock.runFor(31_000);
      await up.locator('table.slips tbody tr', { hasText: '가상접수-1' }).waitFor();
      check((await up.locator('section.slips .error').count()) === 0, '다음 차례에 목록이 돌아왔는데 오류 글이 남았어요');
      // 새 눈 점검 UX-6: 만지는 중이면 그 차례는 건너뛰어요. 표 안의 일은 키보드와 스크립트로 해요(마우스를 표 위에서
      // 움직이면 그것만으로 2초 동안 건너뛰어서요).
      const upFake = up.locator('table.slips tbody tr', { hasText: '가상접수-1' });
      const upResend = upFake.getByRole('button', { name: '다시 넣기' });
      const upMark = () => up.locator('table.slips').evaluate(e => { e.__gp_same = true; });
      const upSame = () => up.locator('table.slips').evaluate(e => e.__gp_same === true);
      const upRedrawn = () => up.waitForFunction(() => {
        const t = document.querySelector('table.slips');
        return t !== null && t.__gp_same !== true;
      });
      const upQuiet = async why => {
        await upMark();
        const before = upCalls;
        await up.clock.runFor(31_000);
        await up.waitForTimeout(300);
        check(upCalls === before, `${why} 목록을 다시 읽었어요`);
        check(await upSame(), `${why} 목록을 다시 그렸어요`);
      };
      // resend_focus_kept: [다시 넣기]에 있던 커서는 새로 그린 표의 같은 줄 [다시 넣기]로 가요(전에는 사라졌어요).
      await upResend.focus();
      await upMark();
      await up.clock.runFor(31_000);
      await upRedrawn();
      check(await up.evaluate(() => {
        const a = document.activeElement;
        return a !== null && a.classList.contains('slip-resend') && a.closest('tr').textContent.includes('가상접수-1');
      }), '스스로 다시 읽은 뒤 [다시 넣기]에 있던 커서가 사라졌어요');
      // no_reload_while_resending: [다시 넣기]의 답을 기다리는 동안에는 다시 읽지 않아요(같은 줄에 다시 눌리는 새 단추가
      // 생기지 않게요). [새로 보기]로 새로 그려도 그 줄의 단추는 꺼져 있어요.
      let upRelease;
      const upHeld = new Promise(res => { upRelease = res; });
      let upResends = 0;
      await up.route('**/pc/api/slips/*/resend', async r => {
        upResends += 1;
        await upHeld;
        await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ slip: { no: '가상접수-1', ledger: { state: 'wait' } } }) });
      });
      await up.keyboard.press('Enter');
      await up.waitForFunction(() => {
        const b = document.querySelector('table.slips button.slip-resend');
        return b !== null && b.disabled;
      });
      await upQuiet('[다시 넣기]의 답을 기다리는 중인데');
      await up.locator('section.slips').getByRole('button', { name: '새로 보기' }).click();
      await upRedrawn();
      check(await upResend.isDisabled(), '답을 기다리는 중인데 새로 그린 [다시 넣기]가 눌려요');
      upRelease();
      await up.getByText('접수 가상접수-1 · 아직 장부에 안 들어갔어요. 30초쯤 뒤 목록을 다시 봐 주세요', { exact: true }).waitFor();
      await up.waitForFunction(() => {
        const b = document.querySelector('table.slips button.slip-resend');
        return b !== null && !b.disabled;
      });
      check(upResends === 1, `[다시 넣기] 요청이 ${upResends}번 갔어요(한 번이어야 해요)`);
      await up.unroute('**/pc/api/slips/*/resend');
      // resend_answer_after_leaving(설치 전 점검 SEAMPC-3): 답을 기다리는 사이 다른 메뉴에 다녀와도, 답이 오면 지금 보는 목록을 다시 읽어서
      // 단추가 살아나고 30초마다 읽기도 이어져요(전에는 단추가 꺼진 채 목록이 멈췄어요).
      let upLate;
      const upGate = new Promise(res => { upLate = res; });
      await up.route('**/pc/api/slips/*/resend', async r => {
        await upGate;
        await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ slip: { no: '가상접수-1', ledger: { state: 'wait' } } }) });
      });
      await upResend.focus();
      await up.keyboard.press('Enter');
      await up.getByRole('link', { name: '거래처', exact: true }).click();
      await up.locator('table.suppliers').waitFor();
      await up.getByRole('link', { name: '접수', exact: true }).click();
      await upFake.waitFor();
      check(await upResend.isDisabled(), '답을 기다리는 중인데 다녀온 목록의 [다시 넣기]가 눌려요');
      upLate();
      await up.waitForFunction(() => {
        const b = document.querySelector('table.slips button.slip-resend');
        return b !== null && !b.disabled;
      }, undefined, { timeout: 10_000 });
      await upMark();
      await up.clock.runFor(31_000);
      await upRedrawn();
      await up.unroute('**/pc/api/slips/*/resend');
      // no_reload_while_selected: 표의 글(일련번호 · 전화)을 골라 둔 채면 다시 읽지 않아요(고른 것이 풀리지 않게요).
      // 골라 둔 채 2분이 넘으면 다시 읽어요(목록이 멈춰 있지 않게요).
      await upFake.locator('td.slip-state').evaluate(td => getSelection().selectAllChildren(td));
      await upQuiet('표의 글을 골라 둔 채인데');
      check(await up.evaluate(() => !getSelection().isCollapsed), '표의 글을 고른 것이 풀렸어요');
      await up.clock.runFor(4 * 30_000);
      await upRedrawn();
      await up.evaluate(() => getSelection().removeAllRanges());
      // no_reload_while_pressed: 표 위에서 마우스 단추를 누르고 있는 동안에는 다시 읽지 않아요. 먼저 3초를 보내서, 방금
      // 움직여서가 아니라 누르고 있어서 건너뛰는 것을 봐요.
      const upTd = upRows.first().locator('td.slip-state');
      await upTd.scrollIntoViewIfNeeded();
      const upCell = await upTd.boundingBox();
      await up.mouse.move(upCell.x + upCell.width / 2, upCell.y + upCell.height / 2);
      await up.mouse.down();
      await up.clock.runFor(3_000);
      await upQuiet('표 위에서 마우스 단추를 누르고 있는데');
      await up.mouse.up();
      // no_reload_while_aiming: 표 위에서 마우스를 움직이는 동안에는 다시 읽지 않아요(누르려는 순간 줄 차례가 바뀌지 않게).
      await up.evaluate(() => {
        window.__gp_move = setInterval(() => {
          const t = document.querySelector('table.slips');
          if (t) t.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
        }, 500);
      });
      await up.clock.runFor(1_000);
      await upQuiet('표 위에서 마우스를 움직이는 중인데');
      await up.evaluate(() => clearInterval(window.__gp_move));
      // 손을 떼고 가만히 두면 다음 차례에 다시 읽어요.
      await upMark();
      await up.clock.runFor(33_000);
      await upRedrawn();
      await up.unroute('**/pc/api/slips?days=*');
      await closeChecked(au.context, up, '접수 목록 스스로 새로 보기');
    }
    // long_name_wraps(설치 전 점검 HANDSELL-8): 40자 법인 이름 하나 때문에 모든 줄의 장부 · 경고가 1366 화면 밖으로 밀리지 않아요(개통실).
    // 이름은 줄을 바꾸고 전화는 중간에서 끊지 않아요. 보이는 글은 그대로예요.
    {
      const lp = await page.context().newPage();
      lp.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
      await lp.setViewportSize({ width: 1366, height: 768 });
      const longName = '가상주식회사지어낸이름'.repeat(4).slice(0, 40);
      await lp.route('**/pc/api/slips?days=*', async r => {
        const res = await r.fetch();
        const j = await res.json();
        j.rows[0].cust = { ...j.rows[0].cust, name: longName, phone: '010-2222-3333' };
        await swap(r, { response: res, json: j });
      });
      await lp.goto(`${base}/pc/#slips`);
      const lpCell = lp.locator('table.slips tbody td', { hasText: longName });
      await lpCell.waitFor();
      const lpFit = await lp.evaluate(() => {
        const box = document.querySelector('section.slips .scroll');
        const warn = [...box.querySelectorAll('thead th')].find(t => t.textContent === '경고');
        return { need: box.scrollWidth, have: box.clientWidth, right: Math.round(warn.getBoundingClientRect().right) };
      });
      check(lpFit.need <= lpFit.have && lpFit.right <= 1366, `40자 이름 하나 때문에 접수 목록이 화면 밖으로 밀려요: ${JSON.stringify(lpFit)}`);
      check((await lpCell.textContent()) === `${longName} · 010-2222-3333`, `손님 칸의 글이 달라요: ${await lpCell.textContent()}`);
      check((await lpCell.locator('.nowrap').evaluate(e => e.getClientRects().length)) === 1, '손님 칸의 전화가 중간에서 끊겼어요');
      await lp.unroute('**/pc/api/slips?days=*');
      await lp.close();
    }
    step = '12-9. 판매 ③ 서식지 인쇄(직원): print_button_off · print_flow · print_changes_ask · print_memory_cleared · missing_bg_asks';
    check((await server.command('seed forms_demo')) === '4', '시험 위치표의 바탕 그림 4장을 미리 받지 못했어요');
    const fpOpen = async () => {
      const p = await staff.context.newPage();
      p.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
      await p.goto(`${base}/pc/#consult`);
      await p.evaluate(() => {
        window.__gp_prints = 0;
        window.print = () => { window.__gp_prints += 1; };
      });
      return p;
    };
    const fp1 = await fpOpen();
    const fpBtn = p => p.locator('section.slip').getByRole('button', { name: '서식지 인쇄' });
    // print_button_off: 견적이 없으면 꺼져 있고 까닭이 보여요(접수 칸을 펼치지 않아도).
    await fpBtn(fp1).waitFor();
    check(await fpBtn(fp1).isDisabled(), '견적이 없는데 [서식지 인쇄]가 켜져 있어요');
    await fp1.locator('section.slip', { hasText: '단말과 요금제를 먼저 골라 주세요' }).waitFor();
    // SK 이동 할부 + 보험 하나: 가입신청서(성인은 1장) + 보험 신청서 1장.
    await pickQuote(fp1);
    await fp1.locator('#typ').selectOption({ label: '이동' });
    await fp1.locator('#pay').selectOption('할부');
    await fp1.locator('#ins').selectOption({ index: 1 });
    await fp1.locator('#csResult .cs-opt strong').first().waitFor();
    check(!(await fpBtn(fp1).isDisabled()), '견적이 있는데 [서식지 인쇄]가 꺼져 있어요');
    await fpBtn(fp1).click();
    const fpDlg = fp1.locator('dialog.fp-dlg');
    await fpDlg.locator('.fp-doc').first().waitFor();
    // 점검 UX-10: 다 받은 뒤 커서는 [인쇄]에 있어요(Enter로 바로 인쇄).
    const onPrintBtn = (p, sel) => p.evaluate(q => {
      const a = document.activeElement;
      return !!a && a.tagName === 'BUTTON' && /^인쇄/.test(a.textContent) && !!a.closest(q);
    }, sel);
    check(await onPrintBtn(fp1, 'dialog.fp-dlg'), '[서식지 인쇄] 창을 다 받은 뒤 커서가 [인쇄]가 아니에요');
    // 매장은 오늘 출근한 매장이에요(설치 전 점검 HANDSELL-6).
    const fpStore = await fpDlg.locator('#fp-store').evaluate(e => e.selectedOptions[0].textContent);
    check(fpStore === '다산', `다산에 출근한 직원의 인쇄 창 매장이 '${fpStore}'이에요`);
    const fpHead = (await fpDlg.locator('.fp-head').textContent()).trim();
    check(/^SK · 번호이동 · (공시지원금|선택약정) · 할부 \d+개월 기준으로 골랐어요$/.test(fpHead), `인쇄 창 머리 줄이 달라요: ${fpHead}`);
    check((await fpDlg.textContent()).includes('인쇄 창에서 배율은 기본(100%), 여백은 없음으로 해 주세요'), '인쇄 배율 안내가 없어요');
    const fpRow = name => fpDlg.locator('.fp-doc', { hasText: name });
    check(await fpRow('가입신청서 (시험)').first().locator('input[type=checkbox]').isChecked(), '고른 가입신청서가 체크되어 있지 않아요');
    check(await fpRow('보험 신청서 (시험)').locator('input[type=checkbox]').isChecked(), '보험을 골랐는데 보험 신청서가 체크되어 있지 않아요');
    check((await fpRow('가입신청서 (시험)').first().textContent()).includes('확인 전'), '확인하지 않은 장인데 "확인 전"이 없어요');
    await fpDlg.getByRole('button', { name: '인쇄 (2장)' }).waitFor();
    // 연령을 청소년으로: 청소년 서식이 고르고, 성인 가입신청서는 '(추가)' 줄(체크 없음).
    await fpDlg.locator('#fp-age').selectOption('청소년');
    const fpAdd = fpDlg.locator('.fp-doc', { hasText: '(추가)' });
    await fpAdd.first().waitFor();
    check((await fpAdd.first().textContent()).includes('가입신청서 (시험)'), "청소년일 때 '(추가)' 줄이 성인 가입신청서가 아니에요");
    check(!(await fpAdd.first().locator('input[type=checkbox]').isChecked()), "'(추가)' 줄이 체크되어 있어요");
    check(await fpRow('청소년 가입신청서 (시험)').locator('input[type=checkbox]').isChecked(), '청소년 서식이 체크되어 있지 않아요');
    await fpDlg.locator('#fp-age').selectOption('성인');
    await fpDlg.getByRole('button', { name: '인쇄 (2장)' }).click();
    await fp1.waitForFunction(() => window.__gp_prints === 1);
    await fpDlg.waitFor({ state: 'detached' });
    check((await fp1.locator('#printLayer .fp-page').count()) === 2, '인쇄 층의 장이 2장이 아니에요');
    const fpBgs = await fp1.$$eval('#printLayer img.fp-bg', els => els.map(e => ({ src: e.getAttribute('src'), w: e.naturalWidth })));
    check(fpBgs.length === 2 && fpBgs.every(b => b.src.startsWith('/pc/forms/bg/') && b.w > 0), `바탕 그림이 열리지 않았어요: ${JSON.stringify(fpBgs)}`);
    const fpModel = await fp1.$$eval('#printLayer .fp-page[data-doc="SKT_NEW"] .fp-t', els => els.filter(e => e.style.left === '120px' && e.style.top === '160px').map(e => e.textContent));
    check(fpModel.length === 1 && fpModel[0].trim() !== '', '가입신청서에 모델 글이 없어요');
    check((await fp1.evaluate(() => window.__gp_csp.length)) === 0, '서식지 인쇄에서 CSP 위반이 났어요');
    // print_changes_ask: 인쇄 뒤 요금제를 바꾸면 [접수] 때 바뀐 이름을 묻고, 인쇄 때 빈칸이던 대리점은 묻지 않아요.
    // paper_dates_follow_server_clock(설치 전 점검 TIME-1): 날짜는 이 브라우저 시계가 아니라 서버 시계의 한국 날짜예요(시험 서버의 시계는 2026-12-04에 서 있어요).
    const fpToday = await fp1.evaluate(async () => {
      const s = await (await fetch('/pc/api/session', { credentials: 'same-origin' })).json();
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(s.now));
    });
    const planNow = await fp1.locator('#plan').inputValue();
    const planNew = (await fp1.locator('#plan option').evaluateAll(os => os.map(o => o.value))).find(v => v && v !== planNow);
    check(!!planNew, '바꿀 다른 요금제가 없어요');
    await fp1.locator('#plan').selectOption(planNew);
    await fp1.locator('#csResult .cs-opt strong').first().waitFor();
    const fpSlip = fp1.locator('section.slip');
    const fpGo = fpSlip.getByRole('button', { name: '접수', exact: true });
    await fpGo.click();
    await fp1.locator('#slip-cust-name').fill('손님서식');
    await fp1.locator('#slip-cust-phone').fill('01066667777');
    await fp1.locator('#slip-cust-rrn').fill('8805051000000');
    await fp1.locator('#slip-deal-agency').selectOption('AB');
    await fp1.locator('#slip-deal-prev_car').selectOption('KT');
    await fpSlip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    // usim_only_print_asks(전체 점검 SLIP-1): 유심만 접수면 서식지에 상담에서 자리만 채운 단말 · 할부 금액이 찍히니 인쇄 전에
    // 물어요. [아니요]면 인쇄 창이 뜨지 않고, [예]면 그대로 떠요.
    await fp1.locator('#slip-deal-usim_only').check();
    await fpBtn(fp1).click();
    const usimAsk = fp1.locator('dialog.ask', { hasText: '유심만 접수예요. 서식지에 상담에서 고른 단말·할부 금액이 찍혀요. 그래도 인쇄할까요?' });
    await usimAsk.waitFor();
    await usimAsk.getByRole('button', { name: '아니요', exact: true }).click();
    await usimAsk.waitFor({ state: 'detached' });
    check((await fpDlg.count()) === 0 && (await fp1.evaluate(() => window.__gp_prints)) === 1, '유심만 인쇄 물음에 [아니요]인데 인쇄 창이 떴어요');
    await fpBtn(fp1).click();
    await usimAsk.getByRole('button', { name: '예', exact: true }).click();
    await fpDlg.locator('.fp-doc').first().waitFor();
    await fpDlg.getByRole('button', { name: '닫기', exact: true }).click();
    await fpDlg.waitFor({ state: 'detached' });
    await fp1.locator('#slip-deal-usim_only').uncheck();
    // 전체 다시 점검 P1: [접수]가 인쇄 값을 받는 사이 칸을 고치면 옛 값으로 확인 한 장을 만들지 않아요.
    {
      let open;
      let reached;
      const gate = new Promise(res => { open = res; });
      const held = new Promise(res => { reached = res; });
      const confUrl = '**/pc/api/forms/conf';
      await fp1.route(confUrl, async r => {
        reached();
        await gate;
        await r.continue();
      });
      await fpGo.click();
      await held;
      await fp1.locator('#slip-cust-name').fill('손님바뀜');
      open();
      const midDiff = fp1.locator('dialog.ask', { hasText: '인쇄한 서식지와 달라요' });
      await midDiff.waitFor();
      await fp1.unroute(confUrl);
      await midDiff.getByRole('button', { name: '그대로 접수' }).click();
      await fpSlip.locator('.slip-err', { hasText: '확인하는 사이 값이 바뀌었어요' }).waitFor();
      check((await fpSlip.locator('.slip-sum').count()) === 0, '확인하는 사이 고친 값인데 옛 값으로 확인 한 장이 나왔어요');
      await fp1.locator('#slip-cust-name').fill('손님서식');
    }
    await fpGo.click();
    const fpDiff = fp1.locator('dialog.ask', { hasText: '인쇄한 서식지와 달라요' });
    await fpDiff.waitFor();
    const fpDiffText = await fpDiff.locator('.ask-title').textContent();
    check(fpDiffText.includes('요금제') && fpDiffText.includes('월 요금'), `바뀐 이름에 요금제·월 요금이 없어요: ${fpDiffText}`);
    check(!fpDiffText.includes('대리점'), `인쇄 때 빈칸이던 대리점을 바뀜으로 물었어요: ${fpDiffText}`);
    await fpDiff.getByRole('button', { name: '그대로 접수' }).click();
    const fpSum = fpSlip.locator('.slip-sum');
    await fpSum.waitFor();
    check((await fpSum.textContent()).includes('인쇄 값 함께 보냄'), '확인 한 장에 서식지 줄이 없어요');
    await fpSum.getByRole('button', { name: '접수 확정' }).click();
    const fpDone = fpSlip.locator('.slip-done');
    await fpDone.waitFor();
    const fpNo = ((await fpDone.textContent()).match(/\d{6}-\d{4}/) || [])[0];
    check(!!fpNo, '접수됨에 접수번호가 없어요');
    // 서버에 붙은 인쇄 값: 바꾼 요금제 · 인쇄한 날 · 인쇄한 서식 · 손님 열쇠 없음.
    const fpGot = await fp1.evaluate(async no => {
      const r = await fetch(`/pc/api/slips/${no}/form`, { credentials: 'same-origin' });
      return { status: r.status, body: await r.json() };
    }, fpNo);
    check(fpGot.status === 200, `접수의 인쇄 값을 받지 못했어요: ${fpGot.status}`);
    const fpF = fpGot.body.form;
    check(String(fpF.vals.plan).includes(planNew), `접수의 인쇄 값 요금제가 바꾼 것이 아니에요: ${fpF.vals.plan}`);
    check(fpF.date === fpToday, `접수의 인쇄 날이 인쇄한 날이 아니에요: ${fpF.date}`);
    const fpLedger = JSON.parse(await server.command('ledger rows')).find(r => r['고객명'] === '손님서식');
    check(!!fpLedger && fpLedger['판매일자'].date === fpF.date, `종이의 날짜(${fpF.date})와 장부의 판매일자(${fpLedger && JSON.stringify(fpLedger['판매일자'])})가 달라요`);
    check(JSON.stringify(fpF.docs) === JSON.stringify(['SKT_NEW', 'SKT_INS']) && fpF.age === '성인' && fpF.store_on === true, `접수의 인쇄 값 서식·연령이 달라요: ${JSON.stringify([fpF.docs, fpF.age, fpF.store_on])}`);
    const fpKeys = Object.keys(fpF.vals).concat(Object.keys(fpF.n));
    check(!fpKeys.some(k => /^(name|phone|rrn|addr|cust|agent)/i.test(k)), `인쇄 값에 손님 열쇠가 있어요: ${fpKeys.join(',')}`);
    check(!JSON.stringify(fpF).includes('손님서식') && !JSON.stringify(fpF).includes('66667777'), '인쇄 값에 손님 값이 들어갔어요');
    // print_memory_cleared: 접수가 되면 인쇄 기억도 지워져요 → 다음 상품은 (요금제가 인쇄 때와 달라도) 묻지 않아요.
    await fpDone.getByRole('button', { name: '같은 손님으로 세컨 상담', exact: true }).click();
    await fp1.waitForFunction(() => document.getElementById('sk').value === 's');
    const fpDevq = fp1.locator('#devq');
    await fpDevq.click();
    await fpDevq.fill('');
    await fpDevq.pressSequentially('시험');
    await fp1.locator('.cs-list .cs-list-item').first().click();
    const fpPlanS = (await fp1.locator('#plan option').evaluateAll(os => os.map(o => o.value).filter(Boolean)))[0];
    await fp1.locator('#plan').selectOption(fpPlanS);
    await fp1.waitForFunction(() => {
      const b = [...document.querySelectorAll('section.slip button')].find(x => x.textContent === '서식지 인쇄');
      return !!b && !b.disabled;
    });
    await fp1.locator('#slip-deal-agency').selectOption('AB');
    if (await fp1.locator('#slip-deal-prev_car').count()) await fp1.locator('#slip-deal-prev_car').selectOption('KT');
    await fpSlip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await fpGo.click();
    // 확인 한 장·막힌 글·묻는 창 중 먼저 뜨는 것을 봐요(실패하면 무엇이 떴는지 알려 줘요).
    await fp1.waitForFunction(() => !!document.querySelector('section.slip .slip-sum, section.slip .slip-err, dialog.ask[open]'), null, { timeout: 30000 });
    const fpErr = await fpSlip.locator('.slip-err').count() ? await fpSlip.locator('.slip-err').textContent() : '';
    check((await fp1.locator('dialog.ask').count()) === 0, '접수한 뒤 다음 상품인데 앞 인쇄 기억으로 물었어요');
    check(!fpErr, `다음 상품 접수가 막혔어요: ${fpErr}`);
    await fpSlip.locator('.slip-sum').waitFor();
    step = '12-10. 판매 ③ 다시 인쇄: reprint_from_my_slips · detail_opens_at_top · reprint_from_office · no_form_note';
    // reprint_from_my_slips: 직원 [내 접수] → 방금 접수(손님서식) 열기 → [서식지 다시 인쇄] → 접수 때 값(바꾼 요금제)으로 2장.
    await fp1.evaluate(() => { location.hash = '#myslips'; });
    const rpRows = fp1.locator('table.slips tbody tr');
    await rpRows.first().waitFor();
    const rpRow = fp1.locator('table.slips tbody tr', { hasText: fpNo });
    await rpRow.locator('button.link').click();
    const rpDet = fp1.locator('dialog.slip-detail');
    await rpDet.waitFor();
    check((await rpDet.locator('.slip-no-form').count()) === 0, '인쇄 값이 있는 접수에 "다시 인쇄할 값이 없어요"가 보여요');
    await detailReadable(fp1, rpDet, '인쇄 값이 있는 접수의 직원');
    // detail_opens_at_top(설치 전 점검 PCSLIP-5): 상세 창은 맨 위(접수번호)부터 보여요. 전에는 맨 아래 [서식지 다시 인쇄]에 커서가 가서
    // 창이 밑으로 내려간 채 열리고, Enter 한 번에 다시 인쇄가 됐어요.
    const rpTop = await rpDet.evaluate(d => ({ top: d.scrollTop, on: document.activeElement ? `${document.activeElement.tagName}.${document.activeElement.className}` : '' }));
    check(rpTop.top === 0 && !rpTop.on.includes('slip-reprint'), `접수 상세가 맨 위에서 열리지 않아요(내려간 만큼 ${rpTop.top} · 커서 ${rpTop.on})`);
    const rpBefore = await fp1.evaluate(() => window.__gp_prints);
    await rpDet.getByRole('button', { name: '서식지 다시 인쇄' }).click();
    await fp1.waitForFunction(n => window.__gp_prints === n + 1, rpBefore);
    const rpAt = async (p, doc, left, top) => p.$$eval(`#printLayer .fp-page[data-doc="${doc}"] .fp-t`, (els, xy) =>
      els.filter(e => e.style.left === xy[0] && e.style.top === xy[1]).map(e => e.textContent), [left, top]);
    check((await fp1.locator('#printLayer .fp-page').count()) === 2, '다시 인쇄한 장이 2장이 아니에요');
    const rpPlan = await rpAt(fp1, 'SKT_NEW', '340px', '350px');
    check(rpPlan.length === 1 && rpPlan[0].includes(planNew), `다시 인쇄의 요금제가 접수 때 값이 아니에요: ${JSON.stringify(rpPlan)}`);
    check((await rpAt(fp1, 'SKT_NEW', '120px', '160px')).join('').trim() !== '', '다시 인쇄에 모델 글이 없어요');
    check((await fp1.evaluate(() => window.__gp_csp.length)) === 0, '다시 인쇄에서 CSP 위반이 났어요');
    // reprint_problem_stays: 못 한 까닭은 창 안 글 줄에 남아요(모달 뒤 토스트처럼 4초 뒤 사라지지 않아요). 단추는 다시 켜져요.
    const rpBtn = rpDet.getByRole('button', { name: '서식지 다시 인쇄' });
    const rpMsg = rpDet.locator('.slip-reprint-msg');
    check((await rpMsg.textContent()) === '', `다시 인쇄가 됐는데 알림 줄에 글이 있어요: ${await rpMsg.textContent()}`);
    const rpKitUrl = u => u.pathname === '/pc/api/forms/kit';
    await fp1.route(rpKitUrl, r => r.fulfill({
      status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'forms_no_kit', message: '가짜 답' } }),
    }));
    const rpN1 = await fp1.evaluate(() => window.__gp_prints);
    await rpBtn.click();
    await rpDet.locator('.slip-reprint-msg', { hasText: '서식지 위치표가 아직 없어요' }).waitFor();
    await fp1.waitForTimeout(5000);
    check((await rpMsg.textContent()).startsWith('서식지 위치표가 아직 없어요'), `다시 인쇄를 못 한 까닭이 5초 뒤 사라졌어요: ${await rpMsg.textContent()}`);
    check(!(await rpBtn.isDisabled()), '다시 인쇄를 못 한 뒤 단추가 잠긴 채예요');
    check((await fp1.evaluate(() => window.__gp_prints)) === rpN1, '위치표가 없는데 인쇄 창을 열었어요');
    await fp1.unroute(rpKitUrl);
    // reprint_asks_gone: 접수 때 서식 가운데 지금 위치표에 없는 것이 있으면 인쇄 전에 물어요([아니요]면 안 뽑아요).
    const rpFormUrl = u => u.pathname === `/pc/api/slips/${fpNo}/form`;
    await fp1.route(rpFormUrl, async r => {
      const res = await r.fetch();
      const j = await res.json();
      j.form.docs = [...j.form.docs, 'GONE_DOC'];
      await swap(r, { response: res, json: j });
    });
    await rpBtn.click();
    const rpAsk = fp1.locator('dialog.ask', { hasText: '지금 위치표에 없는 서식 1개는 빠져요. 그래도 인쇄할까요?' });
    await rpAsk.waitFor();
    check((await rpMsg.textContent()) === '', '다시 눌렀는데 앞 알림 글이 남아 있어요');
    check((await fp1.evaluate(() => window.__gp_prints)) === rpN1, '빠지는 서식을 묻기 전에 인쇄 창을 열었어요');
    await rpAsk.getByRole('button', { name: '아니요' }).click();
    await rpAsk.waitFor({ state: 'detached' });
    await fp1.waitForFunction(() => !document.querySelector('dialog.slip-detail button.slip-reprint').disabled);
    check((await fp1.evaluate(() => window.__gp_prints)) === rpN1, '[아니요]인데 인쇄 창을 열었어요');
    check((await fp1.locator('#printLayer .fp-page').count()) === 0, '[아니요]인데 인쇄 층에 장이 남았어요');
    await rpBtn.click();
    await rpAsk.waitFor();
    await rpAsk.getByRole('button', { name: '예' }).click();
    await fp1.waitForFunction(n => window.__gp_prints === n + 1, rpN1);
    check((await fp1.locator('#printLayer .fp-page').count()) === 2, '빠지는 서식을 빼고 뽑은 장이 2장이 아니에요');
    await fp1.unroute(rpFormUrl);
    await fp1.waitForFunction(() => !document.querySelector('dialog.slip-detail button.slip-reprint').disabled);
    await rpDet.getByRole('button', { name: '닫기' }).click();
    await rpDet.waitFor({ state: 'detached' });
    // usim_only_reprint_asks(전체 점검 SLIP-1): 유심만 접수는 [서식지 다시 인쇄]도 접수 칸의 인쇄와 같은 글로 먼저 물어요.
    // [아니요]면 인쇄하지 않고 [예]면 인쇄해요. 서버의 접수는 그대로 두고, 상세 답에만 유심만 표시를 붙여서 봐요.
    const usimDetail = u => u.pathname === `/pc/api/slips/${encodeURIComponent(fpNo)}`;
    await fp1.route(usimDetail, async r => {
      const res = await r.fetch();
      const j = await res.json();
      j.slip.usim_only = true;
      await swap(r, { response: res, json: j });
    });
    await rpRow.locator('button.link').click();
    await rpDet.waitFor();
    const usimRpBefore = await fp1.evaluate(() => window.__gp_prints);
    const usimRpBtn = rpDet.getByRole('button', { name: '서식지 다시 인쇄' });
    await usimRpBtn.click();
    const usimRpAsk = fp1.locator('dialog.ask', { hasText: '유심만 접수예요. 서식지에 상담에서 고른 단말·할부 금액이 찍혀요. 그래도 인쇄할까요?' });
    await usimRpAsk.waitFor();
    await usimRpAsk.getByRole('button', { name: '아니요', exact: true }).click();
    await usimRpAsk.waitFor({ state: 'detached' });
    await fp1.waitForFunction(() => !document.querySelector('dialog.slip-detail .slip-reprint').disabled);
    check((await fp1.evaluate(() => window.__gp_prints)) === usimRpBefore, '유심만 다시 인쇄 물음에 [아니요]인데 인쇄했어요');
    await usimRpBtn.click();
    await usimRpAsk.getByRole('button', { name: '예', exact: true }).click();
    await fp1.waitForFunction(n => window.__gp_prints === n + 1, usimRpBefore);
    await fp1.unroute(usimDetail);
    await rpDet.getByRole('button', { name: '닫기' }).click();
    await rpDet.waitFor({ state: 'detached' });
    // no_form_note: 서식지 위치표 전에 한 접수(인쇄 값 없음)는 단추 대신 글.
    await fp1.locator('table.slips tbody tr', { hasText: '손님둘' }).locator('button.link').click();
    await rpDet.waitFor();
    check((await rpDet.locator('.slip-no-form').textContent()) === '이 접수는 다시 인쇄할 값이 없어요. 상담 화면에서 인쇄해 주세요', '인쇄 값이 없는 접수에 안내 글이 없어요');
    check((await rpDet.getByRole('button', { name: '서식지 다시 인쇄' }).count()) === 0, '인쇄 값이 없는 접수에 [서식지 다시 인쇄]가 있어요');
    await rpDet.getByRole('button', { name: '닫기' }).click();
    await rpDet.waitFor({ state: 'detached' });
    // reprint_from_office: 개통실 [접수]에서도 같은 접수를 다시 인쇄해요.
    // 12-6에서 이미 #slips에 있어 주소만으로는 목록을 다시 읽지 않아요 → 새로 열어요.
    await page.goto(`${base}/pc/#slips`);
    await page.reload();
    await page.locator('table.slips tbody tr').first().waitFor();
    await page.evaluate(() => {
      window.__gp_prints = 0;
      window.print = () => { window.__gp_prints += 1; };
    });
    await page.locator('table.slips tbody tr', { hasText: fpNo }).locator('button.link').click();
    const ofDet = page.locator('dialog.slip-detail');
    await ofDet.waitFor();
    await detailReadable(page, ofDet, '인쇄 값이 있는 접수의 개통실');
    await ofDet.getByRole('button', { name: '서식지 다시 인쇄' }).click();
    await page.waitForFunction(() => window.__gp_prints === 1);
    const ofPlan = await rpAt(page, 'SKT_NEW', '340px', '350px');
    check(ofPlan.length === 1 && ofPlan[0].includes(planNew), `개통실 다시 인쇄의 요금제가 접수 때 값이 아니에요: ${JSON.stringify(ofPlan)}`);
    await ofDet.getByRole('button', { name: '닫기' }).click();
    await ofDet.waitFor({ state: 'detached' });
    step = '12-11. 판매 ③ [자료] 서식지(개통실): forms_head · check_page_ok · fix_list_line · test_print_one_page · trial_print_shows_card';
    // 개통실 [자료] ⑮: 머리 한 줄 → 장 하나 열기(미리 보기 1장) → 옮기기 → [맞음] → 확인 수가 늘어요.
    // 서식지 설정은 머리 줄 뒤에 답이 하나 더 와야 나와요: 머리 줄 바로 뒤에 세면 답이 늦을 때 놓쳐서, 그 답을 묻지도 않는지 이 걸음 끝에서 또 봐요(LEFT-11).
    let fvConfAsks = 0;
    const onFvConfAsk = r => {
      if (r.url().endsWith('/pc/api/forms/conf')) fvConfAsks += 1;
    };
    page.on('request', onFvConfAsk);
    await page.goto(`${base}/pc/#salesdata`);
    const fv = page.locator('#sdForms');
    const fvHead = fv.locator('.fv-head');
    await fvHead.waitFor();
    const fvHead0 = await fvHead.textContent();
    check(fvHead0.includes('위치표 t-1 · 서식 4 · 장 5 · 확인 0/5장') && fvHead0.includes('바탕 그림 4/4장 받아 둠'),
      `[자료] 서식지 머리 글이 틀려요: ${fvHead0}`);
    check((await fv.getByRole('button', { name: '위치표 파일 넣기' }).count()) === 0, '개통실에 [위치표 파일 넣기]가 있어요');
    check((await fv.locator('.fv-conf').count()) === 0, '개통실에 서식지 설정이 있어요');
    await fv.locator('button.fv-pg[data-doc="SKT_NEW"][data-page="0"]').click();
    await fv.locator('.fv-prev .fp-page').first().waitFor();
    check((await fv.locator('.fv-prev .fp-page').count()) === 1, '장 미리 보기가 1장이 아니에요');
    for (let i = 0; i < 3; i += 1) await fv.getByRole('button', { name: '오른쪽으로', exact: true }).click();
    await fv.getByRole('button', { name: '아래로', exact: true }).click({ modifiers: ['Shift'] });
    const fvShift = fv.locator('.fv-shift');
    check((await fvShift.textContent()) === '오른쪽 3 · 아래 5 · 옮긴 양을 아직 저장하지 않았어요', `옮긴 양 글이 틀려요: ${await fvShift.textContent()}`);
    // 화살표 키도 옮겨요(미리 보기에 초점).
    await fv.locator('.fv-prevbox').focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    check((await fvShift.textContent()).startsWith('오른쪽 3 · 아래 5'), `화살표 키 뒤 옮긴 양이 틀려요: ${await fvShift.textContent()}`);
    await fv.getByRole('button', { name: '맞음', exact: true }).click();
    await fv.locator('.fv-head', { hasText: '확인 1/5장' }).waitFor();
    check((await fvShift.textContent()) === '오른쪽 3 · 아래 5', `저장한 뒤 옮긴 양 글이 틀려요: ${await fvShift.textContent()}`);
    check((await fv.locator('button.fv-pg[data-doc="SKT_NEW"][data-page="0"]').textContent()) === '1장 · 맞음', '저장한 장이 맞음으로 보이지 않아요');
    // [이 장 시험 인쇄]: 인쇄 층에 그 장 하나.
    await page.evaluate(() => {
      window.__gp_prints = 0;
      window.print = () => { window.__gp_prints += 1; };
    });
    await fv.getByRole('button', { name: '이 장 시험 인쇄', exact: true }).click();
    await page.waitForFunction(() => window.__gp_prints === 1);
    check((await page.locator('#printLayer .fp-page').count()) === 1, '시험 인쇄가 1장이 아니에요');
    // trial_print_shows_card(설치 전 점검 WEBREAL-2): 첫 장 시험 인쇄에는 카드 줄 견본이 나오고(프린터가 그 줄을 자르는지 봐요), 2장에는 없어요.
    const fvCard = await page.locator('#printLayer .fp-card').allTextContents();
    check(fvCard.length === 1 && fvCard[0] === '제휴카드 · 견본 카드 · 카드가 1,234,567원', `첫 장 시험 인쇄의 카드 줄 견본이 틀려요: ${JSON.stringify(fvCard)}`);
    await fv.locator('button.fv-pg[data-doc="SKT_NEW"][data-page="1"]').click();
    await fv.locator('.fv-prev .fp-page[data-doc="SKT_NEW"]').waitFor();
    check((await fv.locator('.fv-title').textContent()).endsWith('2장') && (await fv.locator('.fv-prev .fp-card').count()) === 0,
      '2장 미리 보기에 첫 장에만 찍히는 카드 줄이 있어요');
    // fix_list_line: 다른 장에 메모 + [고칠 것] → '고칠 것' 목록 한 줄.
    await fv.locator('button.fv-pg[data-doc="SKT_INS"][data-page="0"]').click();
    await fv.locator('#fv-memo').fill('시험 메모');
    await fv.getByRole('button', { name: '고칠 것', exact: true }).click();
    await fv.locator('.fv-fixlist li').first().waitFor();
    const fvFix = await fv.locator('.fv-fixlist li').allTextContents();
    check(fvFix.length === 1 && fvFix[0] === '보험 신청서 (시험) 1장 · 시험 메모 · 옮기지 않음', `고칠 것 목록이 틀려요: ${JSON.stringify(fvFix)}`);
    check((await fvHead.textContent()).includes('확인 1/5장'), '고칠 것인데 확인 수가 늘었어요');
    check((await page.evaluate(() => window.__gp_csp.length)) === 0, '[자료] 서식지에서 CSP 위반이 났어요');
    // 좁은 창(390px)에서도 가로로 밀리지 않아요.
    const fvWide = [];
    const fvJunk = [];
    const fvSize = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    await narrowCheck(page, 'forms', fvWide, fvJunk);
    await page.setViewportSize(fvSize);
    check(fvWide.length === 0 && fvJunk.length === 0, `390px [자료] 서식지: 밀림 ${fvWide.join(', ') || '없음'} · 이상한 글 ${fvJunk.join(', ') || '없음'}`);
    page.off('request', onFvConfAsk);
    check(fvConfAsks === 0 && (await fv.locator('.fv-conf').count()) === 0, `개통실에 서식지 설정이 있어요(설정을 ${fvConfAsks}번 물었어요)`);
    step = '12-9. 판매 ③ 서식지 인쇄(직원): missing_bg_asks';
    // missing_bg_asks: 바탕 그림 하나(가입신청서·보험 신청서 첫 장)를 못 받으면 묻고, [아니요]면 인쇄하지 않아요.
    // 같은 문서는 한 번 연 그림을 다시 쓰니 새 탭에서 봐요.
    await fp1.close();
    // switch_kind_prints(설계 2026-12-23 4-4): 손님 글의 단추로 바꾼 구분이 인쇄 창의 연령까지 이어져요. [되돌리기]면 성인으로 돌아와요.
    {
      const p = await fpOpen();
      await pickQuote(p);
      await p.locator('section.slip').getByRole('button', { name: '접수', exact: true }).click();
      await page.evaluate(text => navigator.clipboard.writeText(text), KID_TEXT);
      await p.locator('#slip-cust-name').press('Control+V');
      for (const [name, age] of [['미성년자로 바꾸고 넣기', '청소년'], ['되돌리기', '성인']]) {
        await p.locator('.slip-split').getByRole('button', { name, exact: true }).click();
        await fpBtn(p).click();
        const dlg = p.locator('dialog.fp-dlg');
        await dlg.locator('.fp-doc').first().waitFor();
        check((await dlg.locator('#fp-age').inputValue()) === age, `[${name}] 뒤 인쇄 창의 연령이 '${await dlg.locator('#fp-age').inputValue()}'이에요`);
        await dlg.getByRole('button', { name: '닫기', exact: true }).click();
        await dlg.waitFor({ state: 'detached' });
      }
      // reprint_follows_kind: 성인으로 인쇄한 뒤에 바꿔도, 다시 열면 청소년 서식이 골라져 있어요.
      const dlg = p.locator('dialog.fp-dlg');
      await fpBtn(p).click();
      await dlg.getByRole('button', { name: /^인쇄 \(\d+장\)$/ }).click();
      await p.waitForFunction(() => window.__gp_prints === 1);
      await dlg.waitFor({ state: 'detached' });
      await p.locator('#slip-cust-name').press('Control+V');
      await p.locator('.slip-split').getByRole('button', { name: '미성년자로 바꾸고 넣기', exact: true }).click();
      await fpBtn(p).click();
      await dlg.locator('.fp-doc').first().waitFor();
      check((await dlg.locator('#fp-age').inputValue()) === '청소년' && await dlg.locator('.fp-doc', { hasText: '청소년 가입신청서 (시험)' }).locator('input[type=checkbox]').isChecked(),
        `성인으로 인쇄한 뒤에 바꿨더니 인쇄 창이 청소년 서식이 아니에요: ${(await dlg.locator('.fp-doc').allTextContents()).join(' / ')}`);
      await p.close();
    }
    check((await server.command('forms bg_drop 1')) === 'ok', '바탕 그림 하나를 지우지 못했어요');
    const fp2 = await fpOpen();
    await pickQuote(fp2);
    await fp2.locator('#typ').selectOption({ label: '이동' });
    await fp2.locator('#pay').selectOption('할부');
    await fp2.locator('#ins').selectOption({ index: 1 });
    await fp2.locator('#csResult .cs-opt strong').first().waitFor();
    await fpBtn(fp2).click();
    const fpDlg2 = fp2.locator('dialog.fp-dlg');
    await fpDlg2.getByRole('button', { name: '인쇄 (2장)' }).click();
    const fpAsk = fp2.locator('dialog.ask', { hasText: '바탕 그림 2장을 못 받아 그 장은 바탕이 비어요. 그래도 인쇄할까요?' });
    await fpAsk.waitFor({ timeout: 30_000 });
    await fpAsk.getByRole('button', { name: '아니요' }).click();
    await fpDlg2.locator('.fp-doc').first().waitFor();
    check((await fp2.evaluate(() => window.__gp_prints)) === 0, '[아니요]인데 인쇄했어요');
    await fpDlg2.getByRole('button', { name: '닫기' }).click();
    await fpDlg2.waitFor({ state: 'detached' });
    // wipe_closes_print_dialog(3차 점검 A7-logout-7): 인쇄 창을 띄운 채(인쇄하며 묻는 중이라 [닫기]를 받지 않는 때) 로그인이 끝나면,
    // 로그인 화면 위에 앞 상담의 인쇄 창이 남지 않고 인쇄도 하지 않아요.
    await fpBtn(fp2).click();
    await fpDlg2.getByRole('button', { name: '인쇄 (2장)' }).click();
    await fpAsk.waitFor({ timeout: 30_000 });
    await fp2.evaluate(() => window.dispatchEvent(new Event('gp-logout')));
    await fp2.getByRole('button', { name: '로그인' }).waitFor();
    await fp2.waitForTimeout(300);
    const fpLeft = await fp2.evaluate(() => ({ open: document.querySelectorAll('dialog[open]').length, fp: document.querySelectorAll('.fp-dlg').length }));
    check2(fpLeft.open === 0 && fpLeft.fp === 0, `로그인이 끝났는데 인쇄 창이 남았어요(열린 창 ${fpLeft.open}개 · 인쇄 창 ${fpLeft.fp}개)`);
    check((await fp2.evaluate(() => window.__gp_prints)) === 0, '로그인이 끝나 닫은 인쇄 창이 인쇄했어요');
    await fp2.close();
    // wipe_stops_waiting_print(4차 점검 B8-floor-1): 바탕 그림을 여는 동안(인쇄 준비 중) 로그인이 끝나면, 그림이 열린 뒤에도 로그인
    // 화면 위에서 묻거나 인쇄하지 않고 인쇄 층도 비어 있어요.
    {
      const fp4 = await fpOpen();
      await fp4.route('**/pc/forms/bg/**', async r => {
        await new Promise(ok => setTimeout(ok, 3_000));
        await r.continue().catch(() => {});
      });
      await pickQuote(fp4);
      await fp4.locator('#typ').selectOption({ label: '이동' });
      await fp4.locator('#pay').selectOption('할부');
      await fp4.locator('#ins').selectOption({ index: 1 });
      await fp4.locator('#csResult .cs-opt strong').first().waitFor();
      await fpBtn(fp4).click();
      const fpDlg4 = fp4.locator('dialog.fp-dlg');
      await fpDlg4.getByRole('button', { name: '인쇄 (2장)' }).click();
      await fpDlg4.locator('.fp-status', { hasText: '바탕 그림을 여는 중이에요' }).waitFor();
      await fp4.evaluate(() => window.dispatchEvent(new Event('gp-logout')));
      await fp4.getByRole('button', { name: '로그인' }).waitFor();
      await fp4.waitForTimeout(5_000);
      const fpLeft4 = await fp4.evaluate(() => ({
        prints: window.__gp_prints,
        layer: document.getElementById('printLayer') ? document.getElementById('printLayer').childElementCount : 0,
        printing: document.documentElement.classList.contains('fp-printing'),
        open: document.querySelectorAll('dialog[open]').length,
      }));
      check2(fpLeft4.prints === 0 && fpLeft4.layer === 0 && !fpLeft4.printing && fpLeft4.open === 0,
        `그림을 기다리는 사이 로그인이 끝났는데 로그인 화면 위에서 인쇄가 이어졌어요(${JSON.stringify(fpLeft4)})`);
      await fp4.unroute('**/pc/forms/bg/**');
      await fp4.close();
    }
    // wipe_stops_waiting_test_print(4차 점검 B8-floor-1): [자료] 서식지의 [이 장 시험 인쇄]도 바탕 그림을 기다리는 사이 로그인이
    // 끝나면 로그인 화면 위에서 묻거나 인쇄하지 않아요(개통실, 새 탭).
    {
      const fv5 = await page.context().newPage();
      fv5.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
      await fv5.route('**/pc/forms/bg/**', async r => {
        await new Promise(ok => setTimeout(ok, 3_000));
        await r.continue().catch(() => {});
      });
      await fv5.goto(`${base}/pc/#salesdata`);
      const fv5s = fv5.locator('#sdForms');
      await fv5s.locator('.fv-head').waitFor();
      await fv5.evaluate(() => {
        window.__gp_prints = 0;
        window.print = () => { window.__gp_prints += 1; };
      });
      await fv5s.locator('button.fv-pg[data-doc="SKT_NEW"][data-page="0"]').click();
      await fv5s.locator('.fv-prev .fp-page').first().waitFor();
      await fv5s.getByRole('button', { name: '이 장 시험 인쇄', exact: true }).click();
      await fv5.locator('#printLayer .fp-page').first().waitFor({ state: 'attached' });
      const fv5Waiting = await fv5.evaluate(() => {
        const waiting = [...document.querySelectorAll('#printLayer img.fp-bg')].some(i => !i.complete);
        window.dispatchEvent(new Event('gp-logout'));
        return waiting;
      });
      check2(fv5Waiting, '[자료] 시험 인쇄가 바탕 그림을 기다리지 않아 이 걸음이 기다리는 때를 보지 못했어요');
      await fv5.getByRole('button', { name: '로그인' }).waitFor();
      await fv5.waitForTimeout(5_000);
      const fvLeft5 = await fv5.evaluate(() => ({
        prints: window.__gp_prints,
        layer: document.getElementById('printLayer') ? document.getElementById('printLayer').childElementCount : 0,
        printing: document.documentElement.classList.contains('fp-printing'),
        open: document.querySelectorAll('dialog[open]').length,
      }));
      check2(fvLeft5.prints === 0 && fvLeft5.layer === 0 && !fvLeft5.printing && fvLeft5.open === 0,
        `[자료] 시험 인쇄가 그림을 기다리는 사이 로그인이 끝났는데 로그인 화면 위에서 인쇄가 이어졌어요(${JSON.stringify(fvLeft5)})`);
      await fv5.unroute('**/pc/forms/bg/**');
      await fv5.close();
    }
    step = '12-12. 판매 ③ [자료] 서식지(관리자): kit_bad_file_text · kit_put_new_version · conf_phone_prints';
    const fa = await openPage(browser, errors);
    await fa.page.goto(`${base}/pc`);
    await fa.page.getByRole('button', { name: '관리자' }).click();
    await fa.page.getByLabel('관리자 비밀번호').fill('735190');
    await fa.page.getByRole('button', { name: '로그인' }).click();
    await fa.page.locator('nav.side').waitFor();
    await fa.page.goto(`${base}/pc/#salesdata`);
    const fva = fa.page.locator('#sdForms');
    await fva.locator('.fv-head').waitFor();
    // kit_bad_file_text: 규칙이 없는 서식을 부르면 넣기 전에 그 글.
    const fvKit = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'test', 'forms-kit.json'), 'utf8'));
    const fvBad = JSON.parse(JSON.stringify(fvKit));
    fvBad.rules.push(['SKT', '*', '*', 'NOPE_DOC', '']);
    await fva.locator('#fv-kit-file').setInputFiles({ name: 'kit.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fvBad)) });
    await fa.page.locator('#sdFormsMsg', { hasText: '위치표 파일을 확인해 주세요: rules.5.3 없는 서식이에요' }).waitFor();
    await fva.locator('#fv-kit-file').setInputFiles({ name: 'kit.json', mimeType: 'application/json', buffer: Buffer.from('{ 모양 아님') });
    await fa.page.locator('#sdFormsMsg', { hasText: '위치표 파일을 확인해 주세요: 모양이 틀렸어요' }).waitFor();
    // kit_put_new_version: 맞는 파일(판 t-2, 보험 신청서에 매장 전화 칸 sphone) → 묻고 → 판이 바뀌어요.
    const fvGood = JSON.parse(JSON.stringify(fvKit));
    fvGood.v = 't-2';
    fvGood.docs.SKT_INS.p[0][1].push([100, 600, 400, 13, '', 'sphone']);
    await fva.locator('#fv-kit-file').setInputFiles({ name: 'kit.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fvGood, null, 2)) });
    const fvAsk = fa.page.locator('dialog.ask', { hasText: '판 t-2 · 서식 4개로 바꿀까요?' });
    await fvAsk.waitFor();
    await fvAsk.getByRole('button', { name: '예' }).click();
    await fva.locator('.fv-head', { hasText: '위치표 t-2' }).waitFor();
    // conf_phone_prints: 매장 전화를 저장하면 [상담] 인쇄의 판매자 연락처 칸에 찍혀요.
    const fvPhones = fva.locator('input.fv-sphone');
    await fvPhones.first().waitFor(); // 머리 줄이 먼저 나오고 설정 칸은 답이 하나 더 와야 나와요.
    check((await fvPhones.count()) > 0, '서식지 설정에 매장 줄이 없어요');
    for (let i = 0; i < await fvPhones.count(); i += 1) await fvPhones.nth(i).fill('02-555-0199');
    await fva.locator('.fv-conf').getByRole('button', { name: '저장', exact: true }).click();
    await fa.page.locator('#sdFormsMsg', { hasText: '서식지 설정을 저장했어요' }).waitFor();
    check((await fa.page.evaluate(() => window.__gp_csp.length)) === 0, '[자료] 서식지(관리자)에서 CSP 위반이 났어요');
    await closeChecked(fa.context, fa.page, '서식지 관리자');
    const fp3 = await fpOpen();
    await pickQuote(fp3);
    await fp3.locator('#typ').selectOption({ label: '이동' });
    await fp3.locator('#pay').selectOption('할부');
    await fp3.locator('#ins').selectOption({ index: 1 });
    await fp3.locator('#csResult .cs-opt strong').first().waitFor();
    await fpBtn(fp3).click();
    const fpDlg3 = fp3.locator('dialog.fp-dlg');
    await fpDlg3.getByRole('button', { name: '인쇄 (2장)' }).click();
    const fpAsk3 = fp3.locator('dialog.ask', { hasText: '그래도 인쇄할까요?' });
    await fpAsk3.waitFor({ timeout: 30_000 });
    await fpAsk3.getByRole('button', { name: '예' }).click();
    await fp3.waitForFunction(() => window.__gp_prints === 1);
    const fvSeller = await fp3.$$eval('#printLayer .fp-page[data-doc="SKT_INS"] .fp-t', els => els.map(e => e.textContent));
    check(fvSeller.some(t => t.includes('02-555-0199')), `인쇄에 저장한 매장 전화가 없어요: ${JSON.stringify(fvSeller)}`);
    await fp3.close();

    // 마지막 점검 고침(판매 ③): 넷을 모두 본 뒤 틀린 것을 한 번에 알려요.
    step = '12-13. 판매 ③ 마지막 점검 고침: ctrl_p_prints_screen · print_memory_idle_clears · bad_form_resends_without · forms_poll_keeps_typing';
    const soft = [];
    const softCheck = (ok, why) => {
      if (!ok) soft.push(why);
    };
    /** 인쇄 창의 [인쇄 (n장)] → (못 받은 바탕 그림을 물으면 [예]) → 인쇄됨. */
    const printAll = async p => {
      await p.locator('dialog.fp-dlg').getByRole('button', { name: /^인쇄 \(\d+장\)$/ }).click();
      await p.waitForFunction(() => window.__gp_prints === 1 || !!document.querySelector('dialog.ask[open]'), null, { timeout: 30_000 });
      if (await p.locator('dialog.ask[open]').count()) await p.locator('dialog.ask[open]').getByRole('button', { name: '예' }).click();
      await p.waitForFunction(() => window.__gp_prints === 1);
    };
    /** 접수 칸을 펼쳐 손님·접수 정보를 넣고 [접수] → 확인 한 장 · 막힌 글 · 묻는 창 중 먼저 뜨는 것을 기다려요. */
    const slipTry = async (p, name) => {
      const box = p.locator('section.slip');
      const go = box.getByRole('button', { name: '접수', exact: true });
      await go.click();
      await p.locator('#slip-cust-name').fill(name);
      await p.locator('#slip-cust-phone').fill('010-2222-3333');
      await p.locator('#slip-cust-rrn').fill('900101-1000000');
      await p.locator('#slip-deal-agency').selectOption('AB');
      await box.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
      await go.click();
      await p.waitForFunction(() => !!document.querySelector('section.slip .slip-sum, section.slip .slip-err, dialog.ask[open]'), null, { timeout: 30_000 });
    };
    // ctrl_p_prints_screen: 서식지 인쇄가 아니면 Ctrl+P(인쇄 매체)에도 화면이 그대로 나가요. 서식지 인쇄 동안만 숨기고
    // 인쇄가 끝나면(afterprint) 다시 그대로예요.
    const cp = await fpOpen();
    await cp.evaluate(() => {
      window.__gp_cls = null;
      window.print = () => {
        window.__gp_prints += 1;
        window.__gp_cls = document.documentElement.classList.contains('fp-printing');
      };
    });
    const appShown = () => cp.evaluate(() => getComputedStyle(document.getElementById('app')).display !== 'none');
    await cp.emulateMedia({ media: 'print' });
    softCheck(await appShown(), 'Ctrl+P(서식지 인쇄 아님)가 빈 장이에요');
    await cp.emulateMedia({ media: 'screen' });
    await pickQuote(cp);
    await fpBtn(cp).click();
    await printAll(cp);
    softCheck((await cp.evaluate(() => window.__gp_cls)) === true, '서식지 인쇄 때 html에 fp-printing 표시가 없어요');
    await cp.emulateMedia({ media: 'print' });
    softCheck(!(await appShown()), '서식지 인쇄 동안 화면도 함께 나가요');
    await cp.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    softCheck(await appShown(), '서식지 인쇄가 끝난 뒤 Ctrl+P가 빈 장이에요');
    await cp.emulateMedia({ media: 'screen' });
    await cp.close();
    // print_memory_idle_clears: 접수 칸을 펼치지 않고 인쇄한 뒤 30분 넘게 그대로면 인쇄 기억도 지워져서, 다음 손님 접수에
    // 앞 인쇄와 다르다고 묻지 않아요.
    const im = await staff.context.newPage();
    im.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    await im.clock.install();
    await im.goto(`${base}/pc/#consult`);
    await im.evaluate(() => {
      window.__gp_prints = 0;
      window.print = () => { window.__gp_prints += 1; };
    });
    await pickQuote(im);
    await fpBtn(im).click();
    await printAll(im);
    const imPlan = await im.locator('#plan').inputValue();
    const imNew = (await im.locator('#plan option').evaluateAll(os => os.map(o => o.value))).find(v => v && v !== imPlan);
    await im.locator('#plan').selectOption(imNew);
    await im.locator('#csResult .cs-opt strong').first().waitFor();
    await im.clock.fastForward('31:00');
    await slipTry(im, '손님기억');
    softCheck((await im.locator('dialog.ask[open]').count()) === 0, '인쇄하고 30분 넘게 그대로였는데 다음 접수에서 앞 인쇄와 다르다고 물었어요');
    await im.close();
    // print_counts_as_touch: 손님을 적고 [서식지 인쇄]를 누르면 그것도 손댄 것이라, 손님이 서식지를 쓰는 동안 인쇄 전
    // 입력 때부터 30분을 세지 않아요(전체 점검 S2D-2 뒤 더함).
    const pt = await staff.context.newPage();
    pt.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    await pt.clock.install();
    await pt.goto(`${base}/pc/#consult`);
    await pt.evaluate(() => {
      window.__gp_prints = 0;
      window.print = () => { window.__gp_prints += 1; };
    });
    await pickQuote(pt);
    await pt.locator('section.slip').getByRole('button', { name: '접수', exact: true }).click();
    await pt.locator('#slip-cust-name').fill('쓰는손님');
    await pt.clock.fastForward('20:00');
    await fpBtn(pt).click();
    await printAll(pt);
    await pt.clock.fastForward('15:00');
    softCheck((await pt.locator('#slip-cust-name').count()) === 1 && (await pt.locator('#slip-cust-name').inputValue()) === '쓰는손님',
      '[서식지 인쇄] 뒤 15분인데 30분 지우기가 손님 칸을 지웠어요');
    await pt.close();
    // bad_form_resends_without: 서버가 인쇄 값만 받지 않으면(field form) 인쇄 값 없이 다시 보내 접수가 돼요.
    const rf = await fpOpen();
    const rfPosts = [];
    await rf.route('**/pc/api/slips', async (route, req) => {
      if (req.method() !== 'POST') return route.continue();
      const b = JSON.parse(req.postData() || '{}');
      rfPosts.push(!!b.form);
      if (rfPosts.length === 1 && b.form) {
        b.form.vals.plan = '가'.repeat(201);
        return route.continue({ postData: JSON.stringify(b) });
      }
      return route.continue();
    });
    await pickQuote(rf);
    await slipTry(rf, '손님값막힘');
    const rfSum = rf.locator('section.slip .slip-sum');
    softCheck((await rfSum.count()) === 1, '인쇄 값 시험: 확인 한 장이 뜨지 않았어요');
    if (await rfSum.count()) {
      await rfSum.getByRole('button', { name: '접수 확정' }).click();
      await rf.waitForFunction(() => !!document.querySelector('section.slip .slip-done, section.slip .slip-err'), null, { timeout: 30_000 });
      const rfErr = await rf.locator('section.slip .slip-err').count() ? await rf.locator('section.slip .slip-err').textContent() : '';
      softCheck((await rf.locator('section.slip .slip-done').count()) === 1, `서버가 인쇄 값만 막았는데 접수가 안 됐어요: ${rfErr}`);
      softCheck(JSON.stringify(rfPosts) === '[true,false]', `다시 보낼 때 인쇄 값을 뺐어야 해요: ${JSON.stringify(rfPosts)}`);
      // 서버가 인쇄 값을 받지 않아 뺐다는 것도 끝난 칸에 한 줄로 알려요(나중에 [서식지 다시 인쇄]가 안 되는 까닭, 2차 점검 MDOCSB-6).
      const rfDone = (await rf.locator('section.slip .slip-done').count()) ? await rf.locator('section.slip .slip-done').textContent() : '';
      // 접수가 이미 들어간 뒤라 지난 일로 말해요(지금 보내는 중처럼 읽혀 [접수]를 또 누르지 않게, 2차 새 눈 MDOCSB-6).
      softCheck(rfDone.includes('인쇄 값은 서버가 받지 않아 빼고 접수했어요. 이 접수는 서식지 다시 인쇄가 안 돼요') && !rfDone.includes('빼고 보내요'),
        `서버가 인쇄 값을 막았는데 끝난 칸에 알림 줄이 없거나 지금 보내는 말이에요: ${rfDone}`);
    }
    await rf.unroute('**/pc/api/slips');
    await rf.close();
    // forms_poll_keeps_typing: 바탕 그림을 받는 동안(5초마다 상태를 다시 봄) 관리자가 적던 설정 값·초점이 그대로예요.
    const pa = await openPage(browser, errors, c => c.clock.install());
    await pa.page.route('**/pc/api/forms/status', async route => {
      const r = await route.fetch();
      const j = await r.json();
      j.bg.fetching = true;
      await swap(route, { response: r, json: j });
    });
    await pa.page.goto(`${base}/pc`);
    await pa.page.getByRole('button', { name: '관리자' }).click();
    await pa.page.getByLabel('관리자 비밀번호').fill('735190');
    await pa.page.getByRole('button', { name: '로그인' }).click();
    await pa.page.locator('nav.side').waitFor();
    await pa.page.goto(`${base}/pc/#salesdata`);
    const pfa = pa.page.locator('#sdForms');
    await pfa.locator('.fv-head', { hasText: '받는 중' }).waitFor();
    const paPh = pfa.locator('input.fv-sphone').first();
    await paPh.fill('02-555-0123');
    await pa.page.clock.runFor(12_000);
    await pfa.locator('.fv-conf input.fv-sphone').first().waitFor();
    await pfa.locator('.fv-head', { hasText: '받는 중' }).waitFor();
    softCheck((await pfa.locator('input.fv-sphone').first().inputValue()) === '02-555-0123', '바탕 그림을 받는 동안 [자료] 서식지가 다시 그려져 적던 값이 지워졌어요');
    softCheck(await pfa.locator('input.fv-sphone').first().evaluate(el => el === document.activeElement), '바탕 그림을 받는 동안 적던 칸의 초점이 없어졌어요');
    softCheck((await pfa.locator('.fv-conf').count()) === 1, '서식지 설정이 두 번 그려졌어요');
    // forms_redraw_keeps_typing(설치 전 점검 PCADMIN-5 · HANDOFFICE-4 · SRVSALES-8): 장을 [맞음]으로 저장하거나, [지금 다 받기]를 눌러
    // 마디를 다시 그려도 적던 설정 값은 그대로고, 설정 [저장]을 누르면 그 값이 들어가요.
    // forms_conf_two_windows(SRVSALES-9): 두 창에서 서로 다른 매장 전화를 저장하면 둘 다 남아요(나중 창이 옛 값을 되돌리지 않아요).
    {
      const phones = p => p.locator('#sdForms input.fv-sphone');
      const confNow = () => pa.page.evaluate(() => fetch('/pc/api/forms/conf', { cache: 'no-store' }).then(r => r.json()));
      const redrawn = async press => {
        await pfa.locator('.fv-conf').evaluate(e => { e.__gp_old = true; });
        await press();
        await pa.page.waitForFunction(() => {
          const e = document.querySelector('#sdForms .fv-conf');
          return e !== null && e.__gp_old !== true;
        });
      };
      const saveConf = async p => {
        await p.locator('#sdForms .fv-conf').getByRole('button', { name: '저장', exact: true }).click();
        await p.waitForFunction(() => document.getElementById('sdFormsMsg').textContent === '서식지 설정을 저장했어요');
      };
      const conf0 = await confNow();
      const pb = await pa.context.newPage();
      pb.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
      await pb.goto(`${base}/pc/#salesdata`);
      await phones(pb).nth(1).waitFor();
      const pagesA = pfa.locator('button.fv-pg');
      const paAsk = pa.page.locator('dialog[open]');
      // forms_check_typing_while_saving(SEAMPC-7): [맞음]의 답을 기다리는 사이 다음 장의 메모를 치고 있으면, 답이 온 뒤에도 커서가 그 칸에 있어서 이어서
      // 친 글이 그대로 들어가요(전에는 마디를 통째로 다시 그려서 뒤에 친 글이 없어졌어요). 적던 매장 전화도 그대로예요.
      {
        await pagesA.first().click();
        let answer;
        const held = new Promise(ok => { answer = ok; });
        await pa.page.route('**/pc/api/forms/checks/**', async r => {
          await held;
          await r.continue();
        });
        await pfa.locator('.fv-edit').getByRole('button', { name: '맞음', exact: true }).click();
        await pagesA.nth(1).click();
        softCheck((await paAsk.count()) === 0, '[맞음]을 누르고 바로 다음 장으로 가는데 저장 안 했다고 물어요');
        await pa.page.locator('#fv-memo').click();
        await pa.page.keyboard.type('이름칸을 ');
        answer();
        await pa.page.waitForFunction(() => document.getElementById('sdFormsMsg').textContent.endsWith('맞음(으)로 저장했어요'));
        await pa.page.waitForTimeout(300);
        await pa.page.keyboard.type('내려주세요');
        await pa.page.unroute('**/pc/api/forms/checks/**');
        const typed = await pa.page.locator('#fv-memo').inputValue();
        softCheck(typed === '이름칸을 내려주세요', `앞 장의 답이 온 뒤 이어서 친 메모가 '${typed}'예요`);
        softCheck((await pagesA.first().textContent()) === '1장 · 맞음', `저장한 장이 '${await pagesA.first().textContent()}'으로 보여요`);
        softCheck((await phones(pa.page).first().inputValue()) === '02-555-0123', '장을 [맞음]으로 저장하니 적던 매장 전화가 지워졌어요');
      }
      // forms_page_edits_ask(SEAMPC-8): 저장 안 한 메모를 두고 다른 장을 누르면 먼저 물어요. [아니요]면 그대로고, [예]면 버리고 가요.
      {
        await pagesA.first().click();
        await paAsk.getByText(/2장에 저장하지 않은 옮긴 양이나 메모가 있어요\. 버리고 다른 장을 볼까요\?$/).waitFor({ timeout: 5_000 });
        await paAsk.getByRole('button', { name: '아니요', exact: true }).click();
        await paAsk.waitFor({ state: 'detached' });
        softCheck((await pa.page.locator('#fv-memo').inputValue()) === '이름칸을 내려주세요', "'아니요' 뒤 적던 메모가 사라졌어요");
        await pagesA.first().click();
        await paAsk.getByRole('button', { name: '예', exact: true }).click();
        await paAsk.waitFor({ state: 'detached' });
        softCheck((await pfa.locator('.fv-title').textContent()).endsWith(' · 1장'), "'예'인데 다른 장이 열리지 않았어요");
        await pagesA.nth(1).click();
        softCheck((await pa.page.locator('#fv-memo').inputValue()) === '' && (await paAsk.count()) === 0, '버린 메모가 남았거나 고친 것이 없는데 물어요');
        await pagesA.first().click();
      }
      // forms_failed_page_is_named(SEAMPC-8): 1장 [고칠 것]과 2장 [맞음]을 이어 눌렀는데 1장만 저장되지 않으면, 그 장 이름과 적던 메모를 알리고 2장의 답이 와도 그
      // 글이 남아요. 2장이 아직 가는 중이어도 1장을 다시 열어 두고 떠나면 물어요(실패한 것은 보낸 것으로 치지 않아요).
      {
        const go = [];
        const held = [0, 1].map(n => new Promise(ok => { go[n] = ok; }));
        await pa.page.route('**/pc/api/forms/checks/**', async r => {
          const n = Number(r.request().url().split('/').pop());
          await held[n];
          return n === 0 ? r.abort() : r.continue();
        });
        const press = name => pfa.locator('.fv-edit').getByRole('button', { name, exact: true }).click();
        const lost = '1장: 서버에 닿지 않아요. 잠깐 뒤 다시 해 주세요 · 적던 것: 칸이 밀려요';
        const told = async want => {
          await pa.page.waitForFunction(t => document.getElementById('sdFormsMsg').textContent.includes(t), want);
          return pa.page.locator('#sdFormsMsg').textContent();
        };
        await pa.page.locator('#fv-memo').fill('칸이 밀려요');
        await press('고칠 것');
        await pagesA.nth(1).click();
        await press('맞음');
        go[0]();
        const first = await told('서버에 닿지 않아요');
        softCheck(first.includes(lost), `다음 장으로 간 뒤 저장이 실패했는데 어느 장의 무엇인지 알리지 않아요('${first}')`);
        await pagesA.first().click();
        softCheck((await pa.page.locator('#fv-memo').inputValue()) === '칸이 밀려요', '다음 장이 가는 중인데 실패한 장의 메모가 없어요');
        await pagesA.nth(1).click();
        await paAsk.getByText(/1장에 저장하지 않은 옮긴 양이나 메모가 있어요\. 버리고 다른 장을 볼까요\?$/).waitFor({ timeout: 5_000 });
        await paAsk.getByRole('button', { name: '예', exact: true }).click();
        await paAsk.waitFor({ state: 'detached' });
        go[1]();
        const both = await told('2장: 맞음(으)로 저장했어요');
        softCheck(both.includes(lost), `2장의 답이 1장이 저장되지 않았다는 글을 지웠어요('${both}')`);
        await pa.page.unroute('**/pc/api/forms/checks/**');
        await pagesA.first().click();
      }
      // toast_lets_clicks_through(LEFT-18): 고치는 칸이 화면에 꼭 맞게 보이는 자리에서는 [맞음]의 알림이 메모 칸 위에 떠요. 떠 있는 4초 동안 그 자리를
      // 눌러도 메모에 커서가 들어가요(눌리지 않으면 이어서 친 글이 없어져요).
      {
        await pfa.locator('.fv-edit').evaluate(e => {
          document.querySelectorAll('.toast').forEach(x => x.remove());
          e.scrollIntoView({ block: 'end' });
        });
        await pfa.locator('.fv-edit').getByRole('button', { name: '맞음', exact: true }).click();
        await pa.page.locator('.toast', { hasText: '1장: 맞음(으)로 저장했어요' }).waitFor();
        const spot = await pa.page.evaluate(() => {
          const [t, m] = ['.toast', '#fv-memo'].map(x => document.querySelector(x).getBoundingClientRect());
          const [left, right, top, bottom] = [Math.max(t.left, m.left), Math.min(t.right, m.right), Math.max(t.top, m.top), Math.min(t.bottom, m.bottom)];
          return { over: left < right && top < bottom, x: (left + right) / 2, y: (top + bottom) / 2 };
        });
        softCheck(spot.over, '[맞음]의 알림이 메모 칸과 겹치지 않아요. 이 걸음이 겹친 때를 보지 못했어요');
        await pa.page.mouse.click(spot.x, spot.y);
        await pa.page.keyboard.type('밀려요');
        softCheck((await pa.page.locator('#fv-memo').inputValue()) === '밀려요', '알림이 메모 칸을 가린 동안 메모를 눌러도 커서가 들어가지 않아 친 글이 없어졌어요');
        await pa.page.locator('#fv-memo').fill('');
      }
      // forms_fetch_fail_keeps_box(설치 전 점검 PCADMIN-5): 서버에 닿지 않으면 까닭만 적고 다시 그리지 않아요. 적던 칸과 [저장]이 그대로예요
      // (전에는 오류 한 줄만 남아 적던 것을 볼 수도 저장할 수도 없었어요).
      await pfa.locator('.fv-conf').evaluate(e => { e.__gp_old = true; });
      await pa.page.route('**/pc/api/forms/**', r => r.abort());
      await pfa.getByRole('button', { name: '지금 다 받기' }).click();
      await pa.page.waitForFunction(() => document.getElementById('sdFormsMsg').textContent.includes('서버에 닿지 않아요'));
      await pa.page.waitForTimeout(300);
      const kept = await pa.page.evaluate(() => {
        const e = document.querySelector('#sdForms .fv-conf');
        return e !== null && e.__gp_old === true && e.querySelector('input.fv-sphone').value === '02-555-0123'
          && [...e.querySelectorAll('button')].some(b => b.textContent === '저장') && document.querySelector('#sdForms p.error') === null;
      });
      softCheck(kept, '[지금 다 받기]가 실패하니 적던 서식지 설정이나 [저장]이 사라졌어요');
      softCheck(await pfa.getByRole('button', { name: '지금 다 받기' }).isEnabled(), '[지금 다 받기]가 실패한 뒤 다시 누를 수 없어요');
      await pa.page.unroute('**/pc/api/forms/**');
      // [지금 다 받기]의 답만 지어내요(진짜 받기는 돌지 않아요).
      await pa.page.route('**/pc/api/forms/bg/fetch', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ started: false }) }));
      await redrawn(() => pfa.getByRole('button', { name: '지금 다 받기' }).click());
      await pa.page.unroute('**/pc/api/forms/bg/fetch');
      softCheck((await phones(pa.page).first().inputValue()) === '02-555-0123', '[지금 다 받기]를 누르니 적던 매장 전화가 지워졌어요');
      softCheck((await pfa.locator('.fv-conf').count()) === 1, '다시 그린 서식지 설정이 하나가 아니에요');
      await saveConf(pa.page);
      softCheck((await confNow()).stores[0].phone === '02-555-0123', '서식지 설정 [저장] 뒤 매장 전화가 저장되지 않았어요');
      await phones(pb).nth(1).fill('02-555-0124');
      await saveConf(pb);
      const both = (await confNow()).stores;
      softCheck(both[0].phone === '02-555-0123' && both[1].phone === '02-555-0124',
        `두 창에서 저장한 매장 전화가 둘 다 남지 않았어요(${both[0].phone} · ${both[1].phone})`);
      // forms_conf_answer_in_view(LEFT-8): 설정 [저장]은 맨 위 알림 글보다 한참 아래에 있어요. 매장 노트북 크기(1366x768)에서, 저장되면 잠깐 뜨는
      // 알림이 보이고 화면은 그대로예요. 안 되면 까닭이 화면 안에 보여요: 서버가 틀린 칸을 알려 주면 그 칸을, 모르면(서버에 닿지 않음) 알림 글을 불러와요.
      // 틀린 칸은 고칠 때까지 그 칸만 빨간 테두리예요(알림은 4초 뒤 사라져요).
      {
        const conf = pb.locator('#sdForms .fv-conf');
        const name = conf.locator('input.fv-sname').nth(1);
        const name0 = await name.inputValue();
        const inView = l => l.evaluate(e => {
          const r = e.getBoundingClientRect();
          return r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight;
        });
        /** 테두리 색이 첫 칸과 다른 칸들의 이름. */
        const marked = () => conf.locator('input').evaluateAll(els => els
          .filter(e => getComputedStyle(e).borderTopColor !== getComputedStyle(els[0]).borderTopColor).map(e => e.getAttribute('aria-label')).join(' · '));
        /** [저장]을 화면 맨 아래에 두고 눌러요(커서도 [저장]에 있어요). 그 글의 알림이 뜬 뒤 [저장]이 화면에서 움직인 만큼(px). */
        const press = async text => {
          await pb.evaluate(() => document.querySelectorAll('.toast').forEach(e => e.remove()));
          const save = conf.getByRole('button', { name: '저장', exact: true });
          await save.evaluate(e => e.scrollIntoView({ block: 'end' }));
          const top = () => save.evaluate(e => e.getBoundingClientRect().top);
          const top0 = await top();
          await save.evaluate(e => {
            e.focus({ preventScroll: true });
            e.click();
          });
          await pb.locator('.toast', { hasText: text }).first().waitFor();
          return Math.round((await top()) - top0);
        };
        await pb.setViewportSize({ width: 1366, height: 768 });
        await phones(pb).nth(1).fill('02-555-0125');
        const moved = await press('서식지 설정을 저장했어요');
        softCheck(moved === 0 && (await confNow()).stores[1].phone === '02-555-0125', `서식지 설정이 저장되니 [저장]이 화면에서 ${moved}px 움직였거나 저장되지 않았어요`);
        softCheck(!(await inView(pb.locator('#sdFormsMsg'))), '알림 글이 [저장]과 한 화면에 있어요. 이 걸음이 멀리 있는 때를 보지 못했어요');
        await phones(pb).nth(1).fill('02-555-0126');
        await pb.route('**/pc/api/forms/conf', r => r.abort());
        await press('서버에 닿지 않아요');
        await pb.unroute('**/pc/api/forms/conf');
        softCheck(await inView(pb.locator('#sdFormsMsg', { hasText: '서버에 닿지 않아요' })), '서식지 설정을 저장하지 못한 까닭이 화면 밖이에요');
        // 엑셀에서 두 칸을 같이 붙여 넣으면 칸 사이 표시 글자가 들어와 서버가 받지 않아요.
        await name.fill('가상매장\t02-555-0126');
        await press('보낸 내용이 맞지 않아요 (stores.0.form_name)');
        softCheck(await inView(name), '서버가 틀렸다고 한 칸이 화면 밖이에요');
        softCheck((await name.inputValue()) === '가상매장\t02-555-0126' && (await confNow()).stores[1].phone === '02-555-0125', '틀린 칸이 있는데 적던 값이 사라졌거나 일부만 저장됐어요');
        const red = await marked();
        softCheck(red === await name.getAttribute('aria-label'), `틀린 칸 하나만 빨간 테두리여야 해요(표시한 칸: ${red || '없음'})`);
        softCheck(await name.evaluate(e => e === document.activeElement), '틀린 칸에 커서가 없어요');
        await name.fill(name0);
        await press('서식지 설정을 저장했어요');
        softCheck((await marked()) === '', '고쳐 저장했는데 틀린 칸 표시가 남았어요');
      }
      // forms_check_two_windows(설치 전 점검 RACE-4): 두 창이 같은 장을 열어 둔 채 한 창이 메모를 적고 [고칠 것]을 누르면, 다른 창의
      // [맞음]은 그 메모를 지우지 않아요: 누가 저장했는지 말하고 새 값을 보여 주고, 다시 누르면 그때 저장해요. 그 말은 단추에서 한참 위에
      // 있어서, 매장 노트북 크기(1366x768)에서 단추가 화면 가운데여도 화면 안에 보여야 해요.
      {
        const insBtn = p => p.locator('#sdForms button.fv-pg[data-doc="SKT_INS"][data-page="0"]');
        const memoOf = p => p.locator('#fv-memo');
        const press = (p, name) => p.locator('#sdForms .fv-edit').getByRole('button', { name, exact: true }).click();
        const rowNow = () => pa.page.evaluate(() => fetch('/pc/api/forms/checks', { cache: 'no-store' }).then(r => r.json())
          .then(j => j.rows.find(x => x.doc === 'SKT_INS' && x.page === 0)));
        /** 누르고 그 답을 기다려요. 저장되지 않았다는 말은 화면을 움직인 뒤 알림으로도 떠요: 그때까지 기다려요. */
        const answered = async (p, name, between) => {
          await p.locator('#sdFormsMsg').evaluate(e => { e.textContent = ''; });
          await press(p, name);
          if (between) await between();
          await p.waitForFunction(() => {
            const text = document.getElementById('sdFormsMsg').textContent;
            return text.endsWith('(으)로 저장했어요') || (text !== '' && [...document.querySelectorAll('.toast')].some(e => e.textContent === text));
          });
          return (await p.locator('#sdFormsMsg').textContent()) || '';
        };
        let puts = 0;
        pb.on('request', r => { if (r.method() === 'PUT' && r.url().includes('/pc/api/forms/checks/')) puts += 1; });
        const memo0 = ((await rowNow()) || { memo: '' }).memo; // 새 위치표 뒤라 아직 확인하지 않은 장일 수 있어요.
        await insBtn(pb).click();
        await insBtn(pa.page).click();
        await memoOf(pa.page).fill('가상 메모 둘');
        const first = await answered(pa.page, '고칠 것');
        softCheck(first.endsWith('고칠 것(으)로 저장했어요'), `앞 창의 [고칠 것] 뒤 알림 글이 '${first}'예요`);
        await pb.setViewportSize({ width: 1366, height: 768 });
        await pb.locator('#sdForms .fv-acts').evaluate(e => e.scrollIntoView({ block: 'center' }));
        const told = await answered(pb, '맞음');
        const at = await pb.locator('#sdFormsMsg').evaluate(e => {
          const r = e.getBoundingClientRect();
          return { top: Math.round(r.top), bottom: Math.round(r.bottom), high: window.innerHeight };
        });
        softCheck(at.top >= 0 && at.bottom <= at.high, `다른 창이 저장한 장이라 저장하지 않았다는 말이 화면 밖이에요(${at.top}~${at.bottom}px, 화면 높이 ${at.high}px)`);
        softCheck(told.includes('그 사이 관리자님이 이 장을 저장했어요. 새 값을 보고 다시 눌러 주세요'), `다른 창이 저장한 장을 [맞음]으로 누른 뒤 알림 글이 '${told}'예요`);
        softCheck(puts === 0 && (await rowNow()).memo === '가상 메모 둘', '다른 창이 저장한 메모를 묻지 않고 지웠어요');
        softCheck((await memoOf(pb).inputValue()) === '가상 메모 둘', '다른 창이 저장한 새 메모가 보이지 않아요');
        // 그 답이 오기 전에 같은 장을 다시 눌러 둬요(아래에서 한 번 더 저장해요).
        let answer;
        const held = new Promise(ok => { answer = ok; });
        await pb.route('**/pc/api/forms/checks/**', async r => {
          await held;
          await r.continue();
        });
        const again = await answered(pb, '맞음', async () => {
          await insBtn(pb).click();
          answer();
        });
        await pb.unroute('**/pc/api/forms/checks/**');
        const row = await rowNow();
        softCheck(again.endsWith('맞음(으)로 저장했어요') && row.state === 'ok' && row.memo === '가상 메모 둘',
          `새 값을 보고 다시 누르니 '${again}'이고 ${row.state} · '${row.memo}'(으)로 남았어요`);
        // 처음 값으로 되돌려요. 내가 방금 저장한 장은, 저장하는 사이 다시 눌러 연 것이어도 남이 저장했다고 하지 않아요.
        await memoOf(pb).fill(memo0);
        const undone = await answered(pb, '고칠 것');
        softCheck(undone.endsWith('고칠 것(으)로 저장했어요') && puts === 2, `방금 저장한 장을 다시 저장하니 '${undone}'예요(보낸 수 ${puts})`);
      }
      await pb.close();
      const back = await pa.page.evaluate(v => fetch('/pc/api/forms/conf', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v),
      }).then(r => r.text().then(() => r.status)), { stores: conf0.stores.slice(0, 2).map(x => ({ place_id: x.place_id, phone: x.phone || '' })), agencies: {} });
      softCheck(back === 200, '시험 정리: 매장 전화를 처음 값으로 되돌리지 못했어요');
    }
    await pa.page.unroute('**/pc/api/forms/status');
    await closeChecked(pa.context, pa.page, '서식지 받는 중 관리자');
    check(soft.length === 0, `마지막 점검 고침 ${soft.length}개가 틀려요: ${soft.join(' | ')}`);

    step = '12-14. 판매 ③ 전체 점검: reprint_keeps_choices(F3-7) · reprint_adds_needed_form · store_must_pick · print_store_differs_asks · kept_print_uses_slip_store · print_seller_differs_asks · options_locked_while_opening(F3-5) · check_failed_asks(F3-6)';
    // reprint_keeps_choices: 보험 서식을 빼고 인쇄 → 요금제를 바꿔 [접수] '달라요' → [서식지 다시 인쇄]에도 보험 서식이 빠진 채예요.
    const kp = await fpOpen();
    await pickQuote(kp);
    await kp.locator('#typ').selectOption({ label: '이동' });
    await kp.locator('#pay').selectOption('할부');
    await kp.locator('#ins').selectOption({ index: 1 });
    await kp.locator('#csResult .cs-opt strong').first().waitFor();
    await fpBtn(kp).click();
    const kpDlg = kp.locator('dialog.fp-dlg');
    await kpDlg.locator('.fp-doc').first().waitFor();
    await kpDlg.locator('.fp-doc', { hasText: '보험 신청서 (시험)' }).locator('input[type=checkbox]').uncheck();
    await kpDlg.getByRole('button', { name: '인쇄 (1장)' }).waitFor();
    await printAll(kp);
    await kpDlg.waitFor({ state: 'detached' });
    const kpPlan = await kp.locator('#plan').inputValue();
    await kp.locator('#plan').selectOption((await kp.locator('#plan option').evaluateAll(os => os.map(o => o.value))).find(v => v && v !== kpPlan));
    await kp.locator('#csResult .cs-opt strong').first().waitFor();
    await kp.locator('section.slip').getByRole('button', { name: '접수', exact: true }).click();
    await kp.locator('#slip-cust-name').fill('손님다시');
    await kp.locator('#slip-cust-phone').fill('010-2222-3333');
    await kp.locator('#slip-cust-rrn').fill('900101-1000000');
    await kp.locator('#slip-deal-agency').selectOption('AB');
    await kp.locator('#slip-deal-prev_car').selectOption('KT');
    await kp.locator('section.slip').getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await kp.locator('section.slip').getByRole('button', { name: '접수', exact: true }).click();
    const kpAsk = kp.locator('dialog.ask', { hasText: '인쇄한 서식지와 달라요' });
    await kpAsk.waitFor();
    await kpAsk.getByRole('button', { name: '서식지 다시 인쇄' }).click();
    await kpDlg.locator('.fp-doc').first().waitFor();
    check(!(await kpDlg.locator('.fp-doc', { hasText: '보험 신청서 (시험)' }).locator('input[type=checkbox]').isChecked()), '[서식지 다시 인쇄]가 첫 인쇄에서 뺀 보험 서식을 다시 골랐어요');
    await kpDlg.getByRole('button', { name: '인쇄 (1장)' }).waitFor();
    await kpDlg.getByRole('button', { name: '닫기' }).click();
    await kpDlg.waitFor({ state: 'detached' });
    // check_failed_asks: 인쇄한 뒤 [접수] 때 인쇄 값을 맞춰 보지 못하면(위치표를 못 받음) 묻지 않고 넘어가지 않아요.
    await kp.route('**/pc/api/forms/kit*', r => r.abort());
    await kp.locator('section.slip').getByRole('button', { name: '접수', exact: true }).click();
    const kpFail = kp.locator('dialog.ask', { hasText: '맞춰 보지 못했어요' });
    await kpFail.waitFor();
    check((await kpFail.getByRole('button', { name: '그대로 접수' }).count()) === 1, '인쇄 값을 맞춰 보지 못했을 때 [그대로 접수]가 없어요');
    await kpFail.getByRole('button', { name: '그대로 접수' }).click();
    await kp.locator('section.slip .slip-sum').waitFor();
    check(!(await kp.locator('section.slip .slip-sum').textContent()).includes('인쇄 값 함께 보냄'), '인쇄 값을 맞춰 보지 못했는데 인쇄 값을 붙였어요');
    check((await kp.locator('section.slip .slip-sum').textContent()).includes('인쇄 값을 붙이지 못해 빼고 보내요'), '인쇄 값을 못 받아 뺐는데 확인 한 장에 알리는 줄이 없어요');
    await kp.unroute('**/pc/api/forms/kit*');
    await kp.close();
    // reprint_adds_needed_form(설치 전 점검 PCSLIP-X1): 보험 없이 인쇄한 뒤 보험을 넣으면 [서식지 다시 인쇄]가 새로 필요한 보험 신청서를
    // 골라 둬요(판매사가 손으로 뺀 서식은 위처럼 빠진 채예요). 다시 인쇄하면 [접수]가 더 묻지 않고, 두 서식이 접수에 붙어요.
    const kx = await fpOpen();
    await pickQuote(kx);
    await kx.locator('#ins').selectOption('');
    await kx.locator('#csResult .cs-opt strong').first().waitFor();
    await fpBtn(kx).click();
    const kxDlg = kx.locator('dialog.fp-dlg');
    const kxIns = kxDlg.locator('.fp-doc', { hasText: '보험 신청서 (시험)' }).locator('input[type=checkbox]');
    await kxDlg.getByRole('button', { name: '인쇄 (1장)' }).waitFor();
    await printAll(kx);
    await kxDlg.waitFor({ state: 'detached' });
    await kx.locator('#ins').selectOption({ index: 1 });
    await slipTry(kx, '손님보험추가');
    const kxAsk = kx.locator('dialog.ask', { hasText: '인쇄한 서식지와 달라요' });
    await kxAsk.waitFor();
    check(((await kxAsk.textContent()) || '').includes('보험'), `보험을 넣은 뒤 물음 글: ${await kxAsk.textContent()}`);
    await kxAsk.getByRole('button', { name: '서식지 다시 인쇄' }).click();
    await kxDlg.locator('.fp-doc').first().waitFor();
    check(await kxIns.isChecked(), '[서식지 다시 인쇄]에 새로 필요한 보험 신청서가 골라져 있지 않아요');
    await kxDlg.getByRole('button', { name: '인쇄 (2장)' }).waitFor();
    await kx.evaluate(() => { window.__gp_prints = 0; });
    await printAll(kx);
    await kxDlg.waitFor({ state: 'detached' });
    let kxBody = null;
    await kx.route('**/pc/api/slips', r => {
      if (r.request().method() !== 'POST') return r.continue();
      kxBody = r.request().postDataJSON();
      return r.fulfill({ status: 400, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'bad_request', message: '시험이라 받지 않아요' } }) });
    });
    await kx.locator('section.slip').getByRole('button', { name: '접수', exact: true }).click();
    await kx.locator('section.slip .slip-sum').getByRole('button', { name: '접수 확정' }).click();
    await kx.locator('section.slip .slip-err', { hasText: '시험이라 받지 않아요' }).waitFor();
    check(!!kxBody && !!kxBody.form && kxBody.form.docs.join() === 'SKT_NEW,SKT_INS', `다시 인쇄한 서식이 접수에 붙지 않았어요: ${kxBody && JSON.stringify(kxBody.form && kxBody.form.docs)}`);
    await kx.close();
    // print_store_differs_asks(설치 전 점검 PCSLIP-3): 개통실이 접수 매장을 고르기 전에 인쇄하면 인쇄 창에서 고른 매장으로 찍혀요. 접수
    // 매장이 다르면 [접수] 때 '매장'으로 묻고, [서식지 다시 인쇄]는 접수 매장으로 열어요. 인쇄하지 않고 닫으면 또 묻고, 그 매장으로 다시
    // 인쇄하면 더 묻지 않아요.
    const op = await page.context().newPage();
    op.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
    // 시험 위치표에는 판매사 이름 칸이 없어서 이 창에만 하나 넣어요(진짜 가입신청서에는 있어요, 아래 print_seller_differs_asks).
    await op.route(u => u.pathname === '/pc/api/forms/kit', async r => {
      const res = await r.fetch();
      const j = await res.json();
      if (j.kit_text) {
        const kit = JSON.parse(j.kit_text);
        kit.docs.SKT_NEW.p[0][1].push([340, 500, 240, 13, '', 'seller']);
        j.kit_text = JSON.stringify(kit);
      }
      await swap(r, { response: res, json: j });
    });
    await op.goto(`${base}/pc/#consult`);
    await op.evaluate(() => {
      window.__gp_prints = 0;
      window.print = () => { window.__gp_prints += 1; };
    });
    await pickQuote(op);
    await fpBtn(op).click();
    const opDlg = op.locator('dialog.fp-dlg');
    const opStore = () => opDlg.locator('#fp-store').evaluate(e => e.selectedOptions[0].textContent);
    await opDlg.locator('.fp-doc').first().waitFor();
    // store_must_pick(설치 전 점검 HANDSELL-6): 매장을 모르면 말없이 목록의 첫 매장으로 찍지 않아요. 고르기 전에는 [인쇄]가 잠겨 있고
    // 커서가 매장 칸에 있어요. '매장·판매사 찍기'를 끄면 매장 없이도 인쇄돼요.
    const opPrint = opDlg.getByRole('button', { name: /^인쇄 \(\d+장\)$/ });
    check((await opStore()) === '매장 고르기' && (await opPrint.isDisabled()), `매장을 고르기 전인데 인쇄 창의 매장이 '${await opStore()}'이고 [인쇄]가 켜져 있어요`);
    check((await opDlg.locator('.fp-status').textContent()) === '매장을 골라 주세요', '[인쇄]를 잠근 까닭이 보이지 않아요');
    check((await op.evaluate(() => document.activeElement && document.activeElement.id)) === 'fp-store', '매장을 골라야 하는데 커서가 매장 칸에 없어요');
    await opDlg.locator('#fp-store-on').uncheck();
    check(!(await opPrint.isDisabled()), "'매장·판매사 찍기'를 껐는데 [인쇄]가 잠겨 있어요");
    await opDlg.locator('#fp-store-on').check();
    check(await opPrint.isDisabled(), "'매장·판매사 찍기'를 다시 켰는데 매장 없이 [인쇄]가 켜져 있어요");
    await opDlg.locator('#fp-store').selectOption({ label: '본점' });
    check(!(await opPrint.isDisabled()) && (await opDlg.locator('.fp-status').textContent()) === '', '매장을 골랐는데 [인쇄]가 잠겨 있거나 알림이 남았어요');
    await printAll(op);
    await opDlg.waitFor({ state: 'detached' });
    const opSlip = op.locator('section.slip');
    const opGo = opSlip.getByRole('button', { name: '접수', exact: true });
    await opGo.click();
    await op.locator('#slip-as-place').selectOption({ label: '다산' });
    await op.locator('#slip-as-seller').selectOption('직원가');
    await op.locator('#slip-cust-name').fill('손님매장');
    await op.locator('#slip-cust-phone').fill('010-2222-3333');
    await op.locator('#slip-cust-rrn').fill('900101-1000000');
    await op.locator('#slip-deal-agency').selectOption('AB');
    await opSlip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await opGo.click();
    await op.waitForFunction(() => !!document.querySelector('section.slip .slip-sum, dialog.ask[open]'), null, { timeout: 30_000 });
    const opAsk = op.locator('dialog.ask', { hasText: '인쇄한 서식지와 달라요: 매장' });
    check((await opAsk.count()) === 1, '다른 매장 이름으로 인쇄했는데 [접수]가 묻지 않았어요');
    check(!(await opAsk.textContent()).includes('판매자'), `판매자를 고르기 전에 찍은 종이(빈칸)인데 판매자로도 물어요: ${await opAsk.textContent()}`);
    await opAsk.getByRole('button', { name: '서식지 다시 인쇄' }).click();
    await opDlg.locator('.fp-doc').first().waitFor();
    check((await opStore()) === '다산', `[서식지 다시 인쇄]가 접수 매장으로 열리지 않았어요: ${await opStore()}`);
    await opDlg.getByRole('button', { name: '닫기' }).click();
    await opDlg.waitFor({ state: 'detached' });
    await opGo.click();
    await opAsk.waitFor();
    // kept_print_uses_slip_store(설치 전 점검 PCSLIP-3): [그대로 접수]를 골라도 접수에 붙는 인쇄 값의 매장은 접수 매장이에요(설계 5-7,
    // 나중에 목록의 [서식지 다시 인쇄]가 그 값 그대로 찍어요). 종이는 아직 앞 매장이라 [접수]를 다시 누르면 또 물어요.
    let opBody = null;
    await op.route('**/pc/api/slips', r => {
      if (r.request().method() !== 'POST') return r.continue();
      opBody = r.request().postDataJSON();
      return r.fulfill({ status: 400, contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'bad_request', message: '시험이라 받지 않아요' } }) });
    });
    await opAsk.getByRole('button', { name: '그대로 접수' }).click();
    await opSlip.locator('.slip-sum').getByRole('button', { name: '접수 확정' }).click();
    await opSlip.locator('.slip-err', { hasText: '시험이라 받지 않아요' }).waitFor();
    const opKept = opBody && opBody.form ? opBody.form.vals.store : null;
    check(opKept === '굳폰 다산', `[그대로 접수]에 붙은 인쇄 값의 매장이 접수 매장이 아니에요: ${opKept}`);
    await op.unroute('**/pc/api/slips');
    await opGo.click();
    await opAsk.waitFor();
    await opAsk.getByRole('button', { name: '서식지 다시 인쇄' }).click();
    await opDlg.locator('.fp-doc').first().waitFor();
    await op.evaluate(() => { window.__gp_prints = 0; });
    await printAll(op);
    await opDlg.waitFor({ state: 'detached' });
    await opGo.click();
    await op.waitForFunction(() => !!document.querySelector('section.slip .slip-sum, dialog.ask[open]'), null, { timeout: 30_000 });
    check((await op.locator('dialog.ask[open]').count()) === 0, '접수 매장으로 다시 인쇄했는데 또 물었어요');
    // print_seller_differs_asks(설치 전 점검 LEFT-4): 인쇄한 뒤 판매자만 바꿔도 종이에는 앞 판매자 이름이 남아요. [접수] 때 '판매자'로 묻고,
    // 다시 인쇄하면 새 이름이 찍히고 더 묻지 않아요.
    const opOther = await op.locator('#slip-as-seller option').evaluateAll(os => os.map(o => o.value).find(v => v && v !== '직원가'));
    check(!!opOther, '판매자가 하나뿐이라 판매자를 바꾸는 걸음을 볼 수 없어요');
    // 종이에 찍힌 판매사 이름(12-11에서 이 장을 옮겨 둬서 자리로 찾지 않고 글로 찾아요).
    const opSeller = () => op.$$eval('#printLayer .fp-page[data-doc="SKT_NEW"] .fp-t',
      (els, names) => els.map(e => e.textContent).filter(t => names.includes(t)), ['직원가', opOther]);
    check((await opSeller()).join() === '직원가', `종이의 판매사가 접수 판매자가 아니에요: ${JSON.stringify(await opSeller())}`);
    await op.locator('#slip-as-seller').selectOption(opOther);
    await opGo.click();
    await op.waitForFunction(() => !!document.querySelector('section.slip .slip-sum, dialog.ask[open]'), null, { timeout: 30_000 });
    const opAsk2 = op.locator('dialog.ask[open]');
    check((await opAsk2.count()) === 1 && (await opAsk2.textContent()).includes('인쇄한 서식지와 달라요: 판매자'),
      `인쇄한 뒤 판매자만 바꿨는데 [접수]가 묻지 않았어요(${(await opAsk2.count()) ? await opAsk2.textContent() : '묻는 창 없음'})`);
    await opAsk2.getByRole('button', { name: '서식지 다시 인쇄' }).click();
    await opDlg.locator('.fp-doc').first().waitFor();
    await op.evaluate(() => { window.__gp_prints = 0; });
    await printAll(op);
    await opDlg.waitFor({ state: 'detached' });
    check((await opSeller()).join() === opOther, `다시 인쇄한 종이의 판매사가 새 판매자가 아니에요: ${JSON.stringify(await opSeller())}`);
    await opGo.click();
    await op.waitForFunction(() => !!document.querySelector('section.slip .slip-sum, dialog.ask[open]'), null, { timeout: 30_000 });
    check((await op.locator('dialog.ask[open]').count()) === 0, '새 판매자로 다시 인쇄했는데 또 물었어요');
    await op.close();
    // options_locked_while_opening: 바탕 그림을 여는 동안은 연령·매장·찍기·서식 고르기를 바꿀 수 없어요(인쇄된 값과 기억이 갈라지지 않게).
    // 새 창이라 바탕 그림을 처음 받아요(같은 창은 한 번 연 그림을 다시 쓰므로 늦출 수 없어요).
    const kb = await fpOpen();
    await kb.route('**/pc/forms/bg/**', async r => {
      await new Promise(ok => setTimeout(ok, 2500));
      return r.continue();
    });
    await pickQuote(kb);
    await fpBtn(kb).click();
    const kbDlg = kb.locator('dialog.fp-dlg');
    await kbDlg.locator('.fp-doc').first().waitFor();
    await kbDlg.getByRole('button', { name: /^인쇄 \(\d+장\)$/ }).click();
    check(await kbDlg.locator('#fp-store').isDisabled(), '바탕 그림을 여는 동안 매장을 바꿀 수 있어요');
    check(await kbDlg.locator('#fp-age').isDisabled(), '바탕 그림을 여는 동안 연령을 바꿀 수 있어요');
    check(await kbDlg.locator('#fp-store-on').isDisabled(), '바탕 그림을 여는 동안 매장·판매사 찍기를 바꿀 수 있어요');
    check(await kbDlg.locator('.fp-doc input[type=checkbox]').first().isDisabled(), '바탕 그림을 여는 동안 서식을 바꿀 수 있어요');
    await kb.waitForFunction(() => window.__gp_prints === 1 || !!document.querySelector('dialog.ask[open]'), null, { timeout: 30_000 });
    if (await kb.locator('dialog.ask[open]').count()) await kb.locator('dialog.ask[open]').getByRole('button', { name: '예' }).click();
    await kb.waitForFunction(() => window.__gp_prints === 1);
    await kb.unroute('**/pc/forms/bg/**');
    await kb.close();
    step = '12-14-1. 설치 전 점검(접수 칸): wired_extra_in_note · wextra_edit_closes_sum · wired_rows_on_sum · card_amount_in_note · prepaid_and_chg_on_sum · auto_insurance_on_sum · usim_only_insurance_warns · usim_tab_keeps_form · same_carrier_move_warns · new_customer_forgets_chg · hidden_words_forgotten';
    const xw = await fpOpen();
    const xSlip = xw.locator('section.slip');
    const xGo = xSlip.getByRole('button', { name: '접수', exact: true });
    const xSum = xSlip.locator('.slip-sum');
    /** 확인 한 장에서 이름이 꼭 맞는 줄의 값(줄이 없으면 null). */
    const xCell = name => xSum.locator('tr').evaluateAll((trs, k) => {
      const tr = trs.find(t => t.children[0].textContent === k);
      return tr ? tr.children[1].textContent : null;
    }, name);
    /** 장부에 마지막으로 들어간 줄의 특이사항. */
    const lastNote = async () => String((JSON.parse(await server.command('ledger rows')).pop() || {})['특이사항'] || '');
    const xSend = async () => {
      await xSum.getByRole('button', { name: '접수 확정' }).click();
      await xSlip.locator('.slip-done', { hasText: '장부에 들어갔어요' }).waitFor();
    };
    const xCust = async name => {
      await xw.locator('#slip-cust-name').fill(name);
      await xw.locator('#slip-cust-phone').fill('010-2222-3333');
      await xw.locator('#slip-cust-rrn').fill('900101-1000000');
      await xw.locator('#slip-deal-agency').selectOption('AB');
    };
    // wired_extra_in_note(PCSLIP-2): 유선 추가판매 글은 장부에 칸이 없어요 → 특이사항 맨 앞에 붙어 확인 한 장 · 장부에서 보여요.
    await xw.locator('#sk').selectOption('w');
    await xw.locator('#wx').fill('인터넷 전화 2회선');
    await xGo.click();
    await xCust('손님추가판매');
    await xGo.click();
    await xSum.waitFor();
    check((await xCell('특이사항')) === '[추가판매: 인터넷 전화 2회선]', `유선 추가판매 글이 확인 한 장에 없어요: ${await xSum.textContent()}`);
    // wextra_edit_closes_sum: 확인 한 장이 떠 있을 때 추가판매 글만 고쳐도 닫혀요(옛 글로 보내지 않게).
    await xw.locator('#wx').fill('=인터넷 전화 3회선');
    await xSum.waitFor({ state: 'detached', timeout: 5_000 });
    await xGo.click();
    await xSum.waitFor();
    await xSend();
    check((await lastNote()) === '[추가판매: =인터넷 전화 3회선]', `장부 특이사항에 추가판매 글이 없어요: ${await lastNote()}`);
    // wired_rows_on_sum(PCSLIP-2): 셋톱 · TV2 셋톱 · 원스톱도 확인 한 장에 보이고, 장부에 없는 TV2 셋톱은 특이사항에도 붙어요.
    await xSlip.getByRole('button', { name: '새 손님 접수' }).click();
    // 목록을 받은 뒤 고객명으로 초점이 가요. 앞 손님 접수에 보낸 추가판매 글은 [새 손님 접수]가 비워요(설치 전 점검 HANDSELL-2 다시 검토).
    await xw.locator('#slip-cust-name:focus').waitFor();
    check((await xw.locator('#wx').inputValue()) === '' && String(await xSlip.locator('.slip-words').textContent()).includes('[추가판매]'),
      `[새 손님 접수] 뒤 앞 손님의 추가판매 글이 남았어요: ${await xw.locator('#wx').inputValue()}`);
    for (const f of ['inet', 'tv', 'stb', 'tv2', 'stb2']) await xw.locator(`#${f}`).selectOption({ index: 1 });
    await xw.locator('#onestop').check();
    await xCust('손님유선줄');
    await xGo.click();
    await xSum.waitFor();
    const stb2 = await xCell('TV2 셋톱');
    check(!!stb2 && (await xCell('원스톱')) === '적용' && !!(await xCell('TV')) && !!(await xCell('셋톱')) && !!(await xCell('TV2')),
      `유선 상품이 확인 한 장에 다 보이지 않아요: ${await xSum.textContent()}`);
    check((await xCell('특이사항')) === `[TV2 셋톱: ${stb2}]`, `TV2 셋톱 표시가 특이사항에 없어요: ${await xCell('특이사항')}`);
    // card_amount_in_note(PCSLIP-8): 할부 + 제휴카드(카드가 자동)면 확인 한 장에 제휴카드 줄, 장부 특이사항에 카드가가 있어요.
    await pickQuote(xw);
    await xw.locator('#pay').selectOption('할부');
    await xw.locator('.cs-fs[data-g="카드"] summary').click();
    await xw.locator('#card').selectOption('제휴카드');
    await xw.locator('#cardSel').selectOption({ index: 1 });
    // prepaid_and_chg_on_sum(설치 전 점검 MONEY-1 · HANDSELL-2): 할부 선납은 제 줄로 보이고, 상담 [변경판매]에 적은 약속은 특이사항에
    // 붙어 장부까지 가요. 표에서 복사한 글에 TAB이 있어도 접수가 돼요.
    await xw.locator('#pre').fill('10000');
    await xw.locator('#chg').focus();
    await xw.keyboard.insertText('6개월 뒤\t요금제0으로 변경');
    await xSlip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await xGo.click();
    await xSum.waitFor();
    const cardCell = String(await xCell('제휴카드'));
    const cardWon = cardCell.replace('(카드사 할부)', '');
    check(/^[1-9][\d,]*원$/.test(cardWon) && cardCell.endsWith('(카드사 할부)'), `확인 한 장에 제휴카드 줄이 없어요: ${await xSum.textContent()}`);
    check((await xCell('선납 현금')) === '10,000원', `확인 한 장에 할부 선납 줄이 없어요: ${await xSum.textContent()}`);
    const cardNote = `[변경판매: 6개월 뒤 요금제0으로 변경] [제휴카드 카드가 ${cardWon}]`;
    check((await xCell('특이사항')) === cardNote, `변경판매 · 제휴카드 표시가 특이사항에 없어요: ${await xCell('특이사항')}`);
    await xSend();
    check((await lastNote()).endsWith(cardNote), `장부 특이사항에 변경판매 · 카드가가 없어요: ${await lastNote()}`);
    // auto_insurance_on_sum(PCSLIP-4): 단말만 골라도 저절로 고른 보험이 확인 한 장에 보여요. 유심만이면 노란 줄로도 알려요(막지 않아요).
    await xSlip.getByRole('button', { name: '새 상담', exact: true }).click();
    await pickQuote(xw);
    const autoIns = await xw.locator('#ins').inputValue();
    await xGo.click();
    await xCust('손님보험');
    await xSlip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await xGo.click();
    await xSum.waitFor();
    check(autoIns !== '' && (await xCell('보험')) === autoIns, `저절로 고른 보험(${autoIns})이 확인 한 장에 없어요: ${await xCell('보험')}`);
    check((await xSum.locator('.slip-ins-warn').count()) === 0, '단말을 파는 접수인데 유심만 보험 알림이 보여요');
    // usim_only_insurance_warns(PCSLIP-4)
    await xw.locator('#slip-deal-usim_only').check();
    await xSum.waitFor({ state: 'detached' });
    await xGo.click();
    await xSum.waitFor();
    check((await xSum.locator('.slip-ins-warn').allTextContents()).join('|') === `유심만 접수인데 보험(${autoIns})이 들어가요. 아니면 상담에서 보험을 빼 주세요`,
      `유심만 접수의 보험 알림이 달라요: ${(await xSum.locator('.slip-ins-warn').allTextContents()).join('|')}`);
    await xw.locator('#ins').selectOption('');
    await xSum.waitFor({ state: 'detached' });
    await xGo.click();
    await xSum.waitFor();
    check((await xCell('보험')) === '없음' && (await xSum.locator('.slip-ins-warn').count()) === 0, '보험을 뺐는데 확인 한 장이 그대로예요');
    // usim_tab_keeps_form(PCSLIP-7): 표에서 복사한 유심에 TAB이 있어도 인쇄 값이 그대로 붙어 한 번에 접수돼요(다시 인쇄가 되게).
    await xw.locator('#slip-deal-usim_only').uncheck();
    await xw.locator('#slip-deal-usim').focus();
    await xw.keyboard.insertText('AB\t123');
    await xSum.waitFor({ state: 'detached' });
    const xPosts = [];
    xw.on('request', r => {
      if (r.method() === 'POST' && new URL(r.url()).pathname === '/pc/api/slips') xPosts.push(r.postDataJSON());
    });
    await xGo.click();
    await xSum.waitFor();
    await xSend();
    check(xPosts.length === 1 && !!xPosts[0].form && xPosts[0].form.vals.usim === 'AB 123' && xPosts[0].deal.usim === 'AB 123',
      `유심의 TAB 때문에 인쇄 값이 빠졌어요: ${JSON.stringify(xPosts.map(b => [b.deal.usim, b.form && b.form.vals.usim]))}`);
    check(!(await xSlip.locator('.slip-done').textContent()).includes('빼고 접수했어요'), `인쇄 값을 빼고 접수했어요: ${await xSlip.locator('.slip-done').textContent()}`);
    // same_carrier_move_warns(설치 전 점검 HANDSELL-7): KT 손님을 SK 번호이동으로 상담하다 3사 비교에서 KT 줄을 누르면 전 통신사 KT가
    // 그대로라 'KT 이동 · 전 통신사 KT'가 돼요. 확인 한 장이 알리기만 하고 [접수 확정]은 그대로 돼요.
    await xSlip.getByRole('button', { name: '새 상담', exact: true }).click();
    await pickQuote(xw);
    // 첫째 '시험' 단말은 18에서 넣은 SK만의 직접 단말이고 '시험폰 0'은 18에서 숨겼어요. 세 통신사에 다 있는 단말로 바꿔요.
    await xw.locator('#devq').click();
    await xw.locator('#devq').fill('');
    await xw.locator('#devq').pressSequentially('시험');
    await xw.locator('.cs-list .cs-list-item', { hasText: '시험폰 1' }).click();
    await xw.locator('#typ').selectOption({ label: '이동' });
    await xGo.click();
    await xCust('손님같은통신사');
    await xw.locator('#slip-deal-prev_car').selectOption('KT');
    await xSlip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await xGo.click();
    await xSum.waitFor();
    check((await xSum.locator('.slip-car-warn').count()) === 0, '전 통신사가 다른데 같다고 알려요');
    await xw.locator('#csResult .cs-cmp tr[data-c="KT"] .cs-car').click();
    await xSum.waitFor({ state: 'detached' });
    await xGo.click();
    await xSum.waitFor();
    check(String(await xCell('상품')).startsWith('KT 이동') && (await xCell('전 통신사')) === 'KT', `시험 준비: 상품 ${await xCell('상품')} · 전 통신사 ${await xCell('전 통신사')}`);
    check((await xSum.locator('.slip-car-warn').allTextContents()).join('|') === '전 통신사가 새 통신사와 같아요. 기변이 아닌지 봐 주세요',
      `KT 이동인데 전 통신사 KT를 알리지 않아요: ${await xSum.textContent()}`);
    await xSend();
    // new_customer_forgets_chg(설치 전 점검 PCCONSULT-10 · HANDSELL-2 다시 검토, cmp_back_keeps_chg의 다음 손님): 접수가 들어가면 그 손님이
    // 기변이었다는 기억을 버려요. 끝난 칸에서 다음 손님 상담을 먼저 만들든 [새 손님 접수]를 누르든, 3사 비교의 앞 손님 통신사 줄은 표에
    // 보이는 대로 이동이에요. 다음 손님 상담을 먼저 만들며 고친 변경판매 글은 그 손님 것이라 남겨요.
    const xCmp = async car => {
      await xw.locator(`#csResult .cs-cmp tr[data-c="${car}"] .cs-car`).click();
      await xw.waitForFunction(c => document.getElementById('car').value === c, car);
      return xw.locator('#typ').inputValue();
    };
    await xw.locator('#typ').selectOption('chg');
    check((await xCmp('SKT')) === 'mnp' && (await xCmp('KT')) === 'chg', '시험 준비: KT 기변 손님이 SK 줄을 보고 돌아왔는데 유형이 기변이 아니에요');
    await xSlip.getByRole('button', { name: '새 손님 접수' }).click();
    await xw.locator('#slip-cust-name:focus').waitFor();
    await xw.locator('#chg').fill('6개월 뒤 요금제0으로 변경');
    check((await xCmp('SKT')) === 'mnp', '시험 준비: KT 기변에서 SK 줄을 눌렀는데 유형이 이동이 아니에요');
    await xw.locator('#plan').selectOption(await xw.locator('#plan').evaluate(e => [...e.options].map(o => o.value).find(v => v && v !== e.value)));
    await xCust('손님갈아탐');
    await xw.locator('#slip-deal-prev_car').selectOption('KT');
    await xSlip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await xGo.click();
    await xSum.waitFor();
    check(String(await xCell('상품')).startsWith('SK 이동') && (await xCell('특이사항')) === '[변경판매: 6개월 뒤 요금제0으로 변경]', `시험 준비: ${await xSum.textContent()}`);
    await xSend();
    const xTypDone = await xCmp('KT');
    check(xTypDone === 'mnp', `접수가 끝난 뒤 앞 손님 통신사(KT) 줄을 눌렀더니 유형이 말없이 '${xTypDone}'가 됐어요`);
    await xw.locator('#typ').selectOption('chg');
    await xCmp('SKT');
    await xw.locator('#chg').fill('3개월 뒤 요금제1로 변경');
    await xSlip.getByRole('button', { name: '새 손님 접수' }).click();
    await xw.locator('#slip-cust-name:focus').waitFor();
    check((await xw.locator('#chg').inputValue()) === '3개월 뒤 요금제1로 변경' && (await xSlip.locator('.slip-words').count()) === 0,
      `다음 손님 글로 고친 변경판매를 [새 손님 접수]가 지웠어요: '${await xw.locator('#chg').inputValue()}'`);
    const xTypNext = await xCmp('KT');
    check(xTypNext === 'mnp', `[새 손님 접수] 뒤 앞 손님 통신사(KT) 줄을 눌렀더니 유형이 말없이 '${xTypNext}'가 됐어요`);
    // hidden_words_forgotten(설치 전 점검 HANDSELL-2 다시 검토): 판매구분을 바꿔 접수하면 안 보이게 된 칸의 약속 글은 특이사항에 가지 않은 채 상담에
    // 남아요. [새 손님 접수]가 그 칸도 비우고 알려요: 그대로 두면 다음 손님이 그 판매구분일 때 장부에 앞 손님의 약속이 붙어요. 양쪽 다 봐요.
    const xNext = async () => {
      await xSlip.getByRole('button', { name: '새 손님 접수' }).click();
      await xw.locator('#slip-cust-name:focus').waitFor();
      return (await xSlip.locator('.slip-words').allTextContents()).join('|') || '줄 없음';
    };
    await xCmp('SKT');
    check((await xw.locator('#chg').inputValue()) === '3개월 뒤 요금제1로 변경', '시험 준비: 모바일 변경판매 글이 없어요');
    await xw.locator('#sk').selectOption('w');
    await xw.locator('#inet').selectOption({ index: 1 });
    await xCust('손님유선만');
    await xGo.click();
    await xSum.waitFor();
    await xSend();
    const chgNote = await xNext();
    await xw.locator('#sk').selectOption('m');
    check((await xw.locator('#chg').inputValue()) === '' && chgNote.includes('[변경판매]'),
      `유선으로 바꿔 접수한 앞 손님의 변경판매 글이 [새 손님 접수] 뒤에 남았어요: '${await xw.locator('#chg').inputValue()}' · 알림: ${chgNote}`);
    await xw.locator('#sk').selectOption('w');
    await xw.locator('#wx').fill('인터넷 전화 2회선');
    await xw.locator('#sk').selectOption('m');
    await xCust('손님모바일만');
    await xw.locator('#slip-deal-prev_car').selectOption('KT');
    await xSlip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
    await xGo.click();
    await xSum.waitFor();
    await xSend();
    check(!(await lastNote()).includes('변경판매'), `다음 손님 장부 특이사항에 앞 손님의 약속이 붙었어요: ${await lastNote()}`);
    const wxNote = await xNext();
    await xw.locator('#sk').selectOption('w');
    check((await xw.locator('#wx').inputValue()) === '' && wxNote.includes('[추가판매]'),
      `모바일로 바꿔 접수한 앞 손님의 추가판매 글이 [새 손님 접수] 뒤에 남았어요: '${await xw.locator('#wx').inputValue()}' · 알림: ${wxNote}`);
    await xw.close();
    step = '12-15. 판매 ③-2 견적서·안내장: no_kit_note · notice_in_forms_dialog · notice_pages_no_customer · notice_button · notice_store_must_pick · kit_fail_forms_print · overflow_asks · notice_upload_ui · notice_preview';
    // no_kit_note: 안내장 문구 파일이 없으면 서식지 인쇄 창에 한 줄만 보이고 체크는 없어요(서식지는 그대로).
    const nb = await fpOpen();
    await pickQuote(nb);
    await fpBtn(nb).click();
    const nbDlg = nb.locator('dialog.fp-dlg');
    await nbDlg.locator('.fp-doc').first().waitFor();
    await nbDlg.locator('.fp-ep-none', { hasText: '안내장 문구가 아직 없어요' }).waitFor();
    check((await nbDlg.locator('.fp-ep input[type=checkbox]').count()) === 0, '문구 파일이 없는데 견적서·안내장 체크가 있어요');
    await nbDlg.getByRole('button', { name: '닫기', exact: true }).click();
    await nbDlg.waitFor({ state: 'detached' });
    await nb.close();
    // 관리자가 안내장 문구 파일을 넣어요(지어낸 문구 파일).
    const nk = await openPage(browser, errors);
    await nk.page.goto(`${base}/pc`);
    await nk.page.getByRole('button', { name: '관리자' }).click();
    await nk.page.getByLabel('관리자 비밀번호').fill('735190');
    await nk.page.getByRole('button', { name: '로그인' }).click();
    await nk.page.locator('nav.side').waitFor();
    const nKit = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'test', 'notice-kit.json'), 'utf8'));
    const putNotice = kit => nk.page.evaluate(async t => {
      const r = await fetch('/pc/api/notice/kit', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: t });
      return r.status;
    }, JSON.stringify(kit));
    // notice_upload_ui: [자료] ⑮의 '안내장 문구' 상자에서 넣어요. 틀린 파일은 어디가 틀렸는지 보이고, 맞는 파일은 묻고 넣어요.
    await nk.page.goto(`${base}/pc/#salesdata`);
    const nBox = nk.page.locator('#sdForms .fv-notice');
    await nBox.locator('.fv-nhead', { hasText: '안내장 문구 파일이 아직 없어요' }).waitFor();
    const nBad = JSON.parse(JSON.stringify(nKit));
    nBad.vals['모르는 항목'] = '시험';
    await nBox.locator('#fv-notice-file').setInputFiles({ name: 'notice.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(nBad)) });
    await nk.page.locator('#sdFormsMsg', { hasText: '안내장 문구 파일을 확인해 주세요: vals.모르는 항목 모르는 항목이에요' }).waitFor();
    await nBox.locator('#fv-notice-file').setInputFiles({ name: 'notice.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(nKit, null, 2)) });
    const nAsk = nk.page.locator('dialog.ask', { hasText: '안내장 문구 t-1 · 항목 48개로 바꿀까요?' });
    await nAsk.waitFor();
    await nAsk.getByRole('button', { name: '예' }).click();
    await nk.page.locator('#sdForms .fv-notice .fv-nhead', { hasText: '안내장 문구 t-1 · 항목 48' }).waitFor();
    // notice_preview: 지어낸 상담 값(카드 없음 · 공시)으로 세 장을 그리고 넘친 장이 없어요.
    const nPrev = nk.page.locator('#sdForms .fv-notice');
    await nPrev.getByRole('button', { name: '미리 보기', exact: true }).click();
    await nPrev.locator('.fv-nover', { hasText: '3장 · 넘친 장 없음' }).waitFor();
    const nPrevDocs = await nPrev.locator('.fv-nprev .fp-page.ep').evaluateAll(els => els.map(e => e.dataset.doc));
    check(JSON.stringify(nPrevDocs) === '["est","n1","n3"]', `미리 보기 장이 틀려요: ${JSON.stringify(nPrevDocs)}`);
    check((await nk.page.evaluate(() => window.__gp_csp.length)) === 0, '안내장 문구 상자에서 CSP 위반이 났어요');
    // preview_usim: 유심을 고르면 견본 견적서에 그 유심 문구가 보여요(기본은 새 유심).
    await nPrev.locator('.fv-nprev', { hasText: '새 유심 시험 금액' }).waitFor();
    await nPrev.locator('#fv-nusim').selectOption('eSIM');
    await nPrev.getByRole('button', { name: '미리 보기', exact: true }).click();
    await nPrev.locator('.fv-nprev', { hasText: 'eSIM 시험 금액' }).waitFor();
    // test_print_once: 미리 보기 뒤에 카드를 바꿔도 누를 때 고른 값으로 인쇄하고, 두 번 눌러도 한 번만 인쇄해요.
    await nk.page.evaluate(() => {
      window.__gp_prints = 0;
      window.print = () => { window.__gp_prints += 1; };
    });
    await nPrev.locator('#fv-ncard').selectOption('DC카드');
    const nTp = nPrev.getByRole('button', { name: '이 장들 시험 인쇄', exact: true });
    await nTp.dblclick();
    await nk.page.waitForFunction(() => window.__gp_prints >= 1 || !!document.querySelector('dialog.ask[open]'), null, { timeout: 30_000 });
    if (await nk.page.locator('dialog.ask[open]').count()) await nk.page.locator('dialog.ask[open]').getByRole('button', { name: '예' }).click();
    await nk.page.waitForFunction(() => window.__gp_prints >= 1);
    await nk.page.waitForFunction(() => {
      const b = [...document.querySelectorAll('#sdForms .fv-notice button')].find(x => x.textContent === '이 장들 시험 인쇄');
      return b && !b.disabled;
    });
    check((await nk.page.evaluate(() => window.__gp_prints)) === 1, `시험 인쇄를 두 번 눌렀더니 ${await nk.page.evaluate(() => window.__gp_prints)}번 인쇄했어요`);
    const nTpDocs = await nk.page.$$eval('#printLayer .fp-page.ep', els => els.map(e => e.dataset.doc));
    check(nTpDocs.includes('card'), `시험 인쇄가 바꾼 카드를 따르지 않아요: ${JSON.stringify(nTpDocs)}`);
    // card_issue_cut_in_page(점검 PAPER-5): 카드 발급 안내의 '※ 아래 글은 일부예요' 줄은 두 상자(카드 혜택 · 상세 내용) 위에
    // 그려져요. 장이 가장 꽉 찬 견본(발급 QR + 이벤트 QR + 표 9줄 + 두 상자 가득 → 장을 넘쳐요)에서도 장 안에 찍혀요.
    const CI_CUT = '※ 아래 글은 일부예요. 전체 혜택·실적 제외 항목은 카드사 안내에서 확인해 주세요';
    await nPrev.locator('#fv-ncard').selectOption('제휴카드');
    await nPrev.getByRole('button', { name: '미리 보기', exact: true }).click();
    const ciCut = nPrev.locator('.fv-nprev .fp-page[data-doc="card-issue"] .ep-cut');
    await ciCut.waitFor();
    check((await ciCut.textContent()) === CI_CUT, `카드 발급 안내의 '일부예요' 줄 글이 달라요(${await ciCut.textContent()})`);
    // 지어낸 자료의 카드는 글이 짧고 이벤트 QR이 없어서, 가장 꽉 찬 견본은 장 모형을 손으로 지어 같은 그리기로 그려요.
    const ciImg = 'c'.repeat(64);
    const ciImgUrl = `**/pc/sales/img/${ciImg}`;
    const ciPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    await nk.page.route(ciImgUrl, r => r.fulfill({ contentType: 'image/png', body: ciPng }));
    const ciFull = await nk.page.evaluate(async ({ img, cut }) => {
      const { drawNotice } = await import('/pc/notice-draw.js');
      // 화면의 미리 보기 칸(#sdForms .fv-nprev)은 마디를 다시 그리면(앞 단계의 넣기 · 받기 뒤 sec.reload()) 통째로 바뀌어,
      // 거기에 그리면 재는 동안 장이 문서에서 떨어져 크기가 모두 0이 될 때가 있었어요({imgs:3, over:false, inPage:false}).
      // 그래서 같은 클래스(.fv-prev .fv-nprev)의 시험 전용 칸을 문서 끝에 따로 만들어 그리고, 다 재면 지워요.
      const root = document.createElement('div');
      root.className = 'fv-prev fv-nprev';
      document.body.append(root);
      try {
      drawNotice(root, [{
        key: 'card-issue', title: '카드 발급 안내', car: 'SKT',
        head: { kick: 'SKT · 제휴카드', h1: '카드 발급 안내', store: '가상매장', who: '가상직원', date: '2026년 12월 19일' },
        img, nm: '가상카드 A', qr: img, qe: img, line: '전월 실적 30만 원 채우면 월 15,000원 할인 · 24개월 총 360,000원',
        rows: Array.from({ length: 9 }, (_, i) => [`가상 칸 ${i + 1}`, `가상 값 ${i + 1}`, i === 0]),
        steps: Array.from({ length: 4 }, (_, i) => `가상 발급 순서 ${i + 1}`),
        ben: Array.from({ length: 40 }, (_, i) => `${i + 1}. 가상 혜택 글이에요`).join('\n'),
        more: Array.from({ length: 30 }, (_, i) => `${i + 1}. 가상 제외 사용처 글이에요`).join('\n'),
        cut,
      }]);
      const pg = root.querySelector('.fp-page');
      await Promise.all([...pg.querySelectorAll('img')].map(i => i.decode().catch(() => null)));
      const box = el => el.getBoundingClientRect();
      const line = pg.querySelector('.ep-cut');
      const boxes = [...pg.querySelectorAll('.ep-cbx2')];
      return {
        imgs: [...pg.querySelectorAll('img')].filter(i => !i.hidden && i.naturalWidth > 0).length,
        over: pg.scrollHeight > pg.clientHeight + 2,
        inPage: !!line && box(line).height > 0 && box(line).bottom <= box(pg).bottom,
        above: !!line && boxes.length === 2 && boxes.every(b => box(line).bottom <= box(b).top),
        attached: pg.isConnected,
      };
      } finally {
        root.remove();
      }
    }, { img: ciImg, cut: CI_CUT });
    await nk.page.unroute(ciImgUrl);
    check(ciFull.imgs === 3 && ciFull.over, `가장 꽉 찬 카드 발급 안내 견본(그림 셋 · 장 넘침)이 아니에요: ${JSON.stringify(ciFull)}`);
    check(ciFull.inPage && ciFull.above, `카드 발급 안내가 넘칠 때 '일부예요' 줄이 두 상자 위 · 장 안에 없어요: ${JSON.stringify(ciFull)}`);
    // notice_in_forms_dialog: 모바일 견적(카드 없음)이면 체크 셋(견적서 · 고객 안내장 · 필수 동의서)이 켜져 있고 장 수에 더해져요.
    const np = await fpOpen();
    await pickQuote(np);
    await np.locator('section.slip').getByRole('button', { name: '접수', exact: true }).click();
    await np.locator('#slip-cust-name').fill('손님안내장');
    await np.locator('#slip-cust-phone').fill('01012345678');
    await fpBtn(np).click();
    const npDlg = np.locator('dialog.fp-dlg');
    await npDlg.locator('.fp-ep input[type=checkbox]').first().waitFor();
    const npBoxes = await npDlg.locator('.fp-ep input[type=checkbox]').evaluateAll(bs => bs.map(b => [b.value, b.checked]));
    check(JSON.stringify(npBoxes) === '[["est",true],["n1",true],["n3",true]]', `견적서·안내장 체크가 틀려요: ${JSON.stringify(npBoxes)}`);
    const npCount = async () => Number(((await npDlg.getByRole('button', { name: /^인쇄 \(\d+장\)$/ }).textContent()).match(/\d+/) || ['0'])[0]);
    const npAll = await npCount();
    await npDlg.locator('.fp-ep input[value="n3"]').uncheck();
    check((await npCount()) === npAll - 1, '필수 동의서를 끄면 장 수가 하나 줄어야 해요');
    await npDlg.locator('.fp-ep input[value="n3"]').check();
    // notice_pages_no_customer: 인쇄 층에 서식지 뒤로 견적서 · 고객 안내장 · 필수 동의서가 그려지고 손님 값은 없어요.
    await npDlg.getByRole('button', { name: /^인쇄 \(\d+장\)$/ }).click();
    await np.waitForFunction(() => window.__gp_prints === 1 || !!document.querySelector('dialog.ask[open]'), null, { timeout: 30_000 });
    if (await np.locator('dialog.ask[open]').count()) await np.locator('dialog.ask[open]').getByRole('button', { name: '예' }).click();
    await np.waitForFunction(() => window.__gp_prints === 1);
    const npDocs = await np.$$eval('#printLayer .fp-page.ep', els => els.map(e => e.dataset.doc));
    check(JSON.stringify(npDocs) === '["est","n1","n3"]', `인쇄 층의 견적서·안내장 장이 틀려요: ${JSON.stringify(npDocs)}`);
    check((await np.locator('#printLayer .fp-page').count()) === npAll, '인쇄 층 장 수가 인쇄 단추 수와 달라요');
    const npText = await np.locator('#printLayer').textContent();
    check(npText.includes('서비스 견적서') && npText.includes('시험 고객 안내장') && npText.includes('시험 필수 동의서'), '견적서·안내장 제목이 없어요');
    check(npText.includes('시험 문구 하나') && npText.includes('시험상사'), '문구 파일 글이 장에 없어요');
    check(!npText.includes('손님안내장') && !npText.includes('01012345678'), '견적서·안내장에 손님 값이 찍혔어요');
    const npJunk = await np.$$eval('#printLayer .fp-page', els => els.map(e => {
      const m = e.textContent.match(/.{0,30}((?<![A-Za-z])(null|undefined|NaN)(?![A-Za-z])|\[object).{0,30}/);
      return m ? `${e.dataset.doc || '서식지'}: ${m[0]}` : '';
    }).filter(Boolean));
    check(!npJunk.length, `견적서·안내장에 이상한 글이 있어요: ${npJunk.join(' / ')}`);
    check((await np.evaluate(() => window.__gp_csp.length)) === 0, '견적서·안내장 인쇄에서 CSP 위반이 났어요');
    await np.close();
    // notice_button: [견적서·안내장] 단추는 위치표 없이 견적서·안내장만 그려요.
    const nq = await fpOpen();
    await pickQuote(nq);
    const nqBtn = nq.locator('section.slip').getByRole('button', { name: '견적서·안내장', exact: true });
    await nqBtn.click();
    const nqDlg = nq.locator('dialog.ep-dlg');
    await nqDlg.locator('.fp-ep input[type=checkbox]').first().waitFor();
    check(await onPrintBtn(nq, 'dialog.ep-dlg'), '[견적서·안내장] 창을 다 받은 뒤 커서가 [인쇄]가 아니에요');
    await nqDlg.getByRole('button', { name: '인쇄 (3장)' }).click();
    await nq.waitForFunction(() => window.__gp_prints === 1);
    const nqDocs = await nq.$$eval('#printLayer .fp-page', els => els.map(e => e.dataset.doc));
    check(JSON.stringify(nqDocs) === '["est","n1","n3"]', `[견적서·안내장] 인쇄 장이 틀려요: ${JSON.stringify(nqDocs)}`);
    const nqEst = () => nq.locator('#printLayer .fp-page[data-doc="est"]').textContent();
    check(!(await nqEst()).includes('(직접 입력)'), '공시지원금을 고치지 않았는데 견적서에 직접 입력 표시가 있어요');
    // est_sup_edit_printed(2차 새 눈 MFLOWSALE-3): 상담에서 공시지원금을 손으로 고치면 종이 견적서에도 '공시지원금 (직접 입력)'으로
    // 찍혀요(통신사 공시로 읽지 않게). 칸을 비우면 다시 '공시지원금'이에요. 화면 → 견적서 값 연결을 봐요.
    const nqPrintEst = async n => {
      await nqDlg.waitFor({ state: 'detached' });
      await nqBtn.click();
      await nqDlg.locator('.fp-ep input[type=checkbox]').first().waitFor();
      await nqDlg.getByRole('button', { name: /^인쇄 \(\d+장\)$/ }).click();
      await nq.waitForFunction(k => window.__gp_prints === k, n);
      return nqEst();
    };
    await nq.locator('#supX').fill('123000');
    await nq.locator('#supX').press('Tab');
    await nq.waitForFunction(() => document.getElementById('supX').classList.contains('ov'));
    const nqEdited = await nqPrintEst(2);
    check(nqEdited.includes('공시지원금 (직접 입력)'), `공시지원금을 고쳤는데 견적서에 직접 입력 표시가 없어요: ${nqEdited.slice(0, 200)}`);
    await nq.locator('#supX').fill('');
    await nq.locator('#supX').press('Tab');
    await nq.waitForFunction(() => !document.getElementById('supX').classList.contains('ov'));
    const nqBack = await nqPrintEst(3);
    check(nqBack.includes('공시지원금') && !nqBack.includes('(직접 입력)'), '공시지원금 칸을 비웠는데 견적서에 직접 입력 표시가 남았어요');
    await nq.close();
    // notice_store_must_pick(설치 전 점검 HANDSELL-6): 출근을 찍기 전(서버가 오늘 매장을 모름)이면 [견적서·안내장]도 매장을 골라야 인쇄돼요.
    const nh = await fpOpen();
    await nh.route('**/pc/api/forms/conf', async r => {
      const res = await r.fetch();
      return swap(r, { response: res, json: { ...(await res.json()), here: null } });
    });
    await pickQuote(nh);
    await nh.locator('section.slip').getByRole('button', { name: '견적서·안내장', exact: true }).click();
    const nhDlg = nh.locator('dialog.ep-dlg');
    await nhDlg.locator('.fp-ep input[type=checkbox]').first().waitFor();
    const nhPrint = nhDlg.getByRole('button', { name: /^인쇄 \(\d+장\)$/ });
    check((await nhDlg.locator('#ep-store').inputValue()) === '' && (await nhPrint.isDisabled())
      && (await nhDlg.locator('.fp-status').textContent()) === '매장을 골라 주세요', '출근 전인데 [견적서·안내장]이 매장을 묻지 않아요');
    await nhDlg.locator('#ep-store').selectOption({ label: '다산' });
    await nhPrint.click();
    await nh.waitForFunction(() => window.__gp_prints === 1);
    const nhEst = await nh.locator('#printLayer .fp-page[data-doc="est"]').textContent();
    check(nhEst.includes('굳폰 다산'), `견적서에 고른 매장이 없어요: ${nhEst.slice(0, 120)}`);
    await nh.unroute('**/pc/api/forms/conf');
    await nh.close();
    // kit_fail_forms_print: 문구 파일을 못 받으면 한 줄 알림만 보이고 서식지는 그대로 인쇄돼요.
    const nf = await fpOpen();
    await nf.route('**/pc/api/notice/kit*', r => r.abort());
    await pickQuote(nf);
    await fpBtn(nf).click();
    const nfDlg = nf.locator('dialog.fp-dlg');
    await nfDlg.locator('.fp-ep-none').waitFor();
    await printAll(nf);
    check((await nf.locator('#printLayer .fp-page.ep').count()) === 0, '문구 파일을 못 받았는데 견적서·안내장이 그려졌어요');
    check((await nf.locator('#printLayer .fp-page').count()) > 0, '문구 파일을 못 받았을 때 서식지가 인쇄되지 않았어요');
    await nf.unroute('**/pc/api/notice/kit*');
    await nf.close();
    // overflow_asks: 글이 길어 장을 넘치면 묻고, [아니요]면 인쇄하지 않아요(창은 그대로).
    const longKit = JSON.parse(JSON.stringify(nKit));
    longKit.v = 't-long';
    longKit.vals['안내사항'] = Array.from({ length: 12 }, (_, i) => `${i + 1}. ` + '긴 시험 안내 글이에요 '.repeat(45).slice(0, 590));
    check((await putNotice(longKit)) === 200, '긴 문구 파일을 넣지 못했어요');
    const no = await fpOpen();
    await pickQuote(no);
    await no.locator('section.slip').getByRole('button', { name: '견적서·안내장', exact: true }).click();
    const noDlg = no.locator('dialog.ep-dlg');
    await noDlg.locator('.fp-ep input[type=checkbox]').first().waitFor();
    await noDlg.getByRole('button', { name: /^인쇄 \(\d+장\)$/ }).click();
    const noAsk = no.locator('dialog.ask[open]', { hasText: '고객 안내장 글이 길어 아래가 잘려요. 그래도 인쇄할까요?' });
    await noAsk.waitFor();
    await noAsk.getByRole('button', { name: '아니요' }).click();
    await no.evaluate(() => new Promise(ok => setTimeout(ok, 300)));
    check((await no.evaluate(() => window.__gp_prints)) === 0, '넘친다고 [아니요]를 눌렀는데 인쇄했어요');
    check((await noDlg.count()) === 1, '넘침에 [아니요]를 누르면 창이 그대로여야 해요');
    await noDlg.getByRole('button', { name: '닫기', exact: true }).click();
    await no.close();
    check((await putNotice(nKit)) === 200, '문구 파일을 되돌리지 못했어요');
    await closeChecked(nk.context, nk.page, '안내장 관리자');
    step = '12-6-1b. 로그아웃: other_tab_resets_on_relogin · logout_fail_retries';
    // other_tab_resets_on_relogin: 같은 브라우저의 둘째 탭에 상세 창이 뜬 채, 첫째 탭에서 로그아웃하고 다른 사람(관리자)으로
    // 로그인하면 둘째 탭은 바로 앞 사람 화면(상세 · 목록 · 접수 칸)을 비우고 새 사람 화면으로 가요(새 눈 점검 2-1).
    {
      const sp2 = await staff.context.newPage();
      sp2.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
      await sp2.goto(`${base}/pc/#myslips`);
      await sp2.locator('table.slips tbody tr').first().locator('button.link').click();
      await sp2.locator('dialog.slip-detail').waitFor();
      // logout_asks_then_yes(전체 점검 UX-12): [상담]에 적어 둔 접수(손님셋)가 남아 있어 먼저 물어요. 답하기 전에는 로그아웃하지
      // 않고, [예]면 로그아웃해요.
      // 7차 점검 T-pce2e: 12-3에서 적어 둔 접수에 기대지 않고 [로그아웃] 바로 앞에서 고객명을 다시 적어요. page.clock은 컨텍스트
      // 하나에 하나라서 12-4 · 12-6(ip · im · pt)이 앞으로 돌린 가짜 시계가 같은 직원 컨텍스트의 sp에도 걸려요. 그래서 그 사이에 sp의
      // 1분 확인이 한 번이라도 돌면 설계대로 30분 무입력 지우기가 접수를 먼저 지워요(1분 확인이 언제 오는지에 따라 붙고 떨어졌어요).
      // 두 번 적어요: 30분이 지난 뒤 처음 손대면 앞 손님 값을 먼저 지우고 끝나서 그 입력도 지워지고, 둘째 입력은 남아요.
      await sp.getByRole('link', { name: '상담', exact: true }).click();
      await sp.locator('#slip-cust-name').fill('손님셋');
      await sp.locator('#slip-cust-name').fill('손님셋');
      check((await sp.locator('#slip-cust-name').inputValue()) === '손님셋', '시험 준비: [로그아웃] 전에 접수 칸에 고객명을 다시 적지 못했어요');
      await sp.getByRole('link', { name: '내 접수', exact: true }).click();
      await sp.locator('table.slips tbody tr').first().waitFor();
      // cart_cleared_on_logout(2차 점검 FLOWS-5): 앞 사람의 담은 견적은 로그아웃하면 지워져 다음 사람에게 남지 않아요.
      await sp.evaluate(() => sessionStorage.setItem('gp_sales_cart', JSON.stringify(
        [{ id: 'c-prev', label: '앞 사람 견적', total: 1000, text: '앞 사람 견적 글' }])));
      await sp.getByRole('button', { name: '로그아웃' }).click();
      const outYes = sp.locator('dialog.ask', { hasText: '적던 접수가 지워져요. 로그아웃할까요?' });
      await outYes.waitFor();
      check((await sp2.locator('dialog.slip-detail').count()) === 1, '[로그아웃] 물음에 답하기 전에 다른 탭이 로그아웃됐어요');
      await outYes.getByRole('button', { name: '예', exact: true }).click();
      await sp2.getByRole('button', { name: '로그인' }).waitFor({ timeout: 5_000 });
      check((await sp2.locator('dialog.slip-detail').count()) === 0, '다른 탭에서 로그아웃했는데 상세 창이 남았어요');
      await sp.getByRole('button', { name: '관리자' }).click();
      await sp.getByLabel('관리자 비밀번호').fill('735190');
      await sp.getByRole('button', { name: '로그인' }).click();
      await sp.getByRole('link', { name: '설정', exact: true }).waitFor();
      check2((await sp.evaluate(() => sessionStorage.getItem('gp_sales_cart'))) === null, '로그아웃하고 다른 사람이 들어왔는데 앞 사람의 담은 견적이 남았어요');
      check((await sp2.locator('dialog.slip-detail').count()) === 0, '다른 탭에서 다른 사람이 로그인했는데 앞 사람 상세 창이 남았어요');
      check(!(await sp2.evaluate(() => document.body.innerText)).includes('손님둘'), '다른 탭에서 다른 사람이 로그인했는데 앞 사람 손님 값이 보여요');
      await sp2.close();
      // 적어 둔 것이 없으면 묻지 않고 바로 로그아웃해요(새로 고침 · 창 닫기도 막지 않아요).
      check(await sp.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))), '적어 둔 것이 없는데 새로 고침 · 창 닫기를 막아요');
      await sp.getByRole('button', { name: '로그아웃' }).click();
      check((await sp.locator('dialog.ask').count()) === 0, '적어 둔 것이 없는데 [로그아웃]이 물었어요');
      await sp.getByRole('button', { name: '직원', exact: true }).click();
      await sp.getByLabel('이름').fill('직원가');
      await sp.getByLabel('비밀번호(6자리)').fill('246813');
      await sp.getByRole('button', { name: '로그인' }).click();
      await sp.getByRole('link', { name: '내 접수', exact: true }).waitFor();
    }
    // consult_cleared_on_logout(2차 점검 FLOWS-5 다시 검토): 앞 사람이 [상담]에 고른 단말 · 금액(지금 견적)도 로그아웃하면
    // 지워져요. 같은 탭에서 다른 사람(관리자)이 [상담]을 열면 빈 상담이고, 앞 사람 견적을 복사하는 띠([견적 복사])도 없어요.
    {
      await sp.getByRole('link', { name: '상담', exact: true }).click();
      await pickQuote(sp);
      check2((await sp.locator('#devq').inputValue()) !== '' && (await sp.locator('.cs-bar').isVisible()),
        '시험 준비: 로그아웃 전 [상담]에 고른 단말 · 견적 띠가 없어요');
      await sp.getByRole('button', { name: '로그아웃' }).click();
      await sp.getByRole('button', { name: '관리자' }).click();
      await sp.getByLabel('관리자 비밀번호').fill('735190');
      await sp.getByRole('button', { name: '로그인' }).click();
      await sp.getByRole('link', { name: '설정', exact: true }).waitFor();
      await sp.getByRole('link', { name: '상담', exact: true }).click();
      await sp.locator('#devq').waitFor();
      check2((await sp.locator('#devq').inputValue()) === '', `로그아웃하고 다른 사람이 [상담]을 열었는데 앞 사람 단말 '${await sp.locator('#devq').inputValue()}'이(가) 남았어요`);
      check2(await sp.locator('.cs-bar').isHidden(), '로그아웃하고 다른 사람이 [상담]을 열었는데 앞 사람 견적 띠([견적 복사])가 보여요');
      await sp.getByRole('button', { name: '로그아웃' }).click();
      await sp.getByRole('button', { name: '직원', exact: true }).click();
      await sp.getByLabel('이름').fill('직원가');
      await sp.getByLabel('비밀번호(6자리)').fill('246813');
      await sp.getByRole('button', { name: '로그인' }).click();
      await sp.getByRole('link', { name: '내 접수', exact: true }).waitFor();
    }
    // lost_answer_note_other_tab_and_failed_logout(3차 점검 A7-logout-4 · A9-seams-3 다시 검토): 답을 못 받은 접수([다시 보내기])가
    // 있는 탭이 ① 같은 브라우저의 다른 탭 로그아웃으로 지워져도(탭마다 접수 칸이 따로라 다른 탭은 묻지 못해요), ② 인터넷이 끊겨
    // 로그아웃을 서버에 알리지 못해도, 로그인 화면 글 끝에 [내 접수]부터 보라는 말이 붙어요(다시 적어 보내면 두 번 들어갈 수 있어요).
    {
      const MORE = '보낸 접수가 들어갔을 수 있으니 다시 적기 전에 [내 접수](개통실·관리자는 [접수])에서 먼저 확인해 주세요.';
      const lp = await staff.context.newPage();
      lp.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
      await lp.route('**/pc/api/slips', r => (r.request().method() === 'POST' ? r.abort() : r.continue()));
      const lpSlip = lp.locator('section.slip');
      const lpGo = lpSlip.getByRole('button', { name: '접수', exact: true });
      const lpNote = async () => ((await lp.locator('.login-note').count()) ? await lp.locator('.login-note').textContent() : '') || '';
      // sendingOnly: [접수 확정]을 누른 뒤 답을 기다리지 않고 '보내는 중' 줄만 봐요(아래 ④). until: 그 대신 기다릴 것(아래 ⑥).
      const lostAnswer = async (sendingOnly = false, until = null) => {
        await lp.goto(`${base}/pc/#consult`);
        await pickQuote(lp);
        await lpGo.click();
        await lp.locator('#slip-cust-name').fill('탭손님');
        await lp.locator('#slip-cust-phone').fill('010-2222-3333');
        await lp.locator('#slip-cust-rrn').fill('900101-1000000');
        await lp.locator('#slip-deal-agency').selectOption('AB');
        await lpSlip.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
        await lpGo.click();
        await lpSlip.locator('.slip-sum').getByRole('button', { name: '접수 확정' }).click();
        await (until || (sendingOnly ? lpSlip.locator('.slip-sending') : lpSlip.getByRole('button', { name: '다시 보내기' }))).waitFor({ timeout: 5_000 });
      };
      const lpIn = async () => {
        await lp.getByRole('button', { name: '직원', exact: true }).click();
        await lp.getByLabel('이름').fill('직원가');
        await lp.getByLabel('비밀번호(6자리)').fill('246813');
        await lp.getByRole('button', { name: '로그인' }).click();
        await lp.getByRole('link', { name: '내 접수', exact: true }).waitFor();
      };
      const lpAbortSlips = () => lp.route('**/pc/api/slips', r => (r.request().method() === 'POST' ? r.abort() : r.continue()));
      await lostAnswer();
      // ① 첫째 탭(적어 둔 것 없음)에서 로그아웃하면 묻지 않고 로그아웃하고, 둘째 탭은 지워지며 로그인 화면에 [내 접수] 말을 남겨요.
      await sp.getByRole('button', { name: '로그아웃' }).click();
      await lp.getByRole('button', { name: '로그인' }).waitFor({ timeout: 5_000 });
      check2((await lpNote()).endsWith(MORE), `다른 탭 로그아웃으로 답을 못 받은 접수가 지워졌는데 로그인 화면 글에 [내 접수] 말이 없어요('${await lpNote()}')`);
      check((await lp.locator('#slip-cust-name').count()) === 0, '다른 탭에서 로그아웃했는데 접수 칸이 남았어요');
      // ③ [다시 보내기]로 접수번호를 받으면 들어간 것이 확실해요: [로그아웃]해도 로그인 화면에 [내 접수] 말을 붙이지 않아요
      // (4차 점검 B3-logout-1). 서버에 접수를 남기지 않게 답은 지어낸 접수번호로 줘요.
      await lpIn();
      await lostAnswer();
      await lp.unroute('**/pc/api/slips');
      await lp.route('**/pc/api/slips', r => (r.request().method() === 'POST'
        ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ slip: { no: '261220-0099', ledger: { state: 'wait' }, warn: [] } }) })
        : r.continue()));
      await lpSlip.getByRole('button', { name: '다시 보내기' }).click();
      await lpSlip.locator('.slip-done').waitFor({ timeout: 5_000 });
      await lp.getByRole('button', { name: '로그아웃' }).click();
      await lp.getByRole('button', { name: '로그인' }).waitFor({ timeout: 5_000 });
      check2(!(await lpNote()).includes('[내 접수]'), `[다시 보내기]로 접수번호를 받은 뒤 로그아웃했는데 로그인 화면 글에 [내 접수] 말이 붙었어요('${await lpNote()}')`);
      await lp.unroute('**/pc/api/slips');
      // ④ 이 탭이 접수를 보내는 중(답을 기다리는 사이 서버에 들어갔을 수 있음)에 다른 탭에서 로그아웃해도 [내 접수] 말을 남겨요
      // (4차 점검 B3-logout-2). 답은 붙잡아 두었다가 로그인 화면을 본 뒤 끊어요(서버에 접수를 남기지 않아요).
      let holdGo;
      const holdGate = new Promise(ok => { holdGo = ok; });
      let heldDone;
      const held = new Promise(ok => { heldDone = ok; });
      await lp.route('**/pc/api/slips', async r => {
        if (r.request().method() !== 'POST') return r.continue();
        await holdGate;
        await r.abort().catch(() => {});
        heldDone();
      });
      await lpIn();
      await lostAnswer(true);
      await sp.reload();
      await sp.getByRole('button', { name: '로그아웃' }).click();
      await lp.getByRole('button', { name: '로그인' }).waitFor({ timeout: 5_000 });
      check2((await lpNote()).endsWith(MORE), `보내는 중에 다른 탭에서 로그아웃했는데 로그인 화면 글에 [내 접수] 말이 없어요('${await lpNote()}')`);
      check((await lp.locator('#slip-cust-name').count()) === 0, '보내는 중에 다른 탭에서 로그아웃했는데 접수 칸이 남았어요');
      holdGo();
      await held;
      await lp.unroute('**/pc/api/slips');
      // ⑤ 보내는 중에 서버가 로그인을 끝내 다른 요청이 먼저 401을 받아도(gp-logout) [내 접수] 말을 남겨요(5차 점검 G2-1). 답은
      // ④처럼 붙잡아 두었다가 로그인 화면을 본 뒤 끊어요.
      let hold5Go;
      const hold5Gate = new Promise(ok => { hold5Go = ok; });
      let held5Done;
      const held5 = new Promise(ok => { held5Done = ok; });
      await lp.route('**/pc/api/slips', async r => {
        if (r.request().method() !== 'POST') return r.continue();
        await hold5Gate;
        await r.abort().catch(() => {});
        held5Done();
      });
      await lpIn();
      await lostAnswer(true);
      // 서버 쪽 로그인을 끝내고(브라우저 기억은 그대로라 다른 탭 길이 아니에요) 401을 받은 api가 하듯 gp-logout을 보내요.
      check((await lp.evaluate(() => fetch('/pc/api/logout', { method: 'POST', credentials: 'same-origin', cache: 'no-store' }).then(r => r.status))) === 200,
        '시험 준비: 서버 쪽 로그아웃이 안 됐어요');
      await lp.evaluate(() => window.dispatchEvent(new Event('gp-logout')));
      await lp.getByRole('button', { name: '로그인' }).waitFor({ timeout: 5_000 });
      check2((await lpNote()).endsWith(MORE), `보내는 중에 로그인이 끝났는데 로그인 화면 글에 [내 접수] 말이 없어요('${await lpNote()}')`);
      check((await lp.locator('#slip-cust-name').count()) === 0, '보내는 중에 로그인이 끝났는데 접수 칸이 남았어요');
      hold5Go();
      await held5;
      await lp.unroute('**/pc/api/slips');
      // ⑥ 접수 자신이 401을 받으면 서버가 문지기에서 거절한 것이라 들어가지 않았어요: 첫 [접수 확정]이면 로그인 화면 글에
      // [내 접수] 말을 붙이지 않아요. [다시 보내기]가 401을 받으면 앞 시도의 답을 못 받았으니 말을 그대로 붙여요(6차 점검
      // G2-1-self401). 401은 지어내서 주고(서버에 접수를 남기지 않아요), 본 뒤 서버 쪽 로그인도 끝내요(진짜 401 뒤처럼).
      const lp401 = () => lp.route('**/pc/api/slips', r => (r.request().method() === 'POST'
        ? r.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unauthorized', message: '다시 로그인해 주세요' } }) })
        : r.continue()));
      const lpEnd = () => lp.evaluate(() => fetch('/pc/api/logout', { method: 'POST', credentials: 'same-origin', cache: 'no-store' }).then(r => r.status));
      await lp401();
      await lpIn();
      await lostAnswer(false, lp.getByRole('button', { name: '로그인' }));
      check2((await lpNote()).includes('로그인이 끝났어요') && !(await lpNote()).includes('[내 접수]'),
        `첫 [접수 확정]이 401로 거절됐는데 로그인 화면 글에 [내 접수] 말이 붙었어요('${await lpNote()}')`);
      check((await lp.locator('#slip-cust-name').count()) === 0, '첫 [접수 확정]이 401을 받았는데 접수 칸이 남았어요');
      check((await lpEnd()) === 200, '시험 준비: 서버 쪽 로그아웃이 안 됐어요(⑥ 첫 접수)');
      await lp.unroute('**/pc/api/slips');
      await lpAbortSlips();
      await lpIn();
      await lostAnswer();
      await lp.unroute('**/pc/api/slips');
      await lp401();
      await lpSlip.getByRole('button', { name: '다시 보내기' }).click();
      await lp.getByRole('button', { name: '로그인' }).waitFor({ timeout: 5_000 });
      check2((await lpNote()).endsWith(MORE), `[다시 보내기]가 401을 받았는데 로그인 화면 글에 [내 접수] 말이 없어요('${await lpNote()}')`);
      check((await lp.locator('#slip-cust-name').count()) === 0, '[다시 보내기]가 401을 받았는데 접수 칸이 남았어요');
      check((await lpEnd()) === 200, '시험 준비: 서버 쪽 로그아웃이 안 됐어요(⑥ 다시 보내기)');
      await lp.unroute('**/pc/api/slips');
      await lpAbortSlips();
      // ② 로그아웃 요청이 서버에 닿지 못해도(인터넷이 끊김) 알리지 못했다는 글 뒤에 [내 접수] 말을 붙여요.
      await lp.getByRole('button', { name: '직원', exact: true }).click();
      await lp.getByLabel('이름').fill('직원가');
      await lp.getByLabel('비밀번호(6자리)').fill('246813');
      await lp.getByRole('button', { name: '로그인' }).click();
      await lp.getByRole('link', { name: '내 접수', exact: true }).waitFor();
      await lostAnswer();
      await lp.route('**/pc/api/logout', r => r.abort());
      await lp.getByRole('button', { name: '로그아웃' }).click();
      const lpAsk = lp.locator('dialog.ask', { hasText: '보낸 접수가 들어갔을 수 있어요. [내 접수]에서 확인한 뒤 로그아웃할까요?' });
      await lpAsk.waitFor();
      await lpAsk.getByRole('button', { name: '예', exact: true }).click();
      await lp.getByText('로그아웃을 서버에 알리지 못했어요', { exact: false }).waitFor();
      check2((await lpNote()).startsWith('로그아웃을 서버에 알리지 못했어요') && (await lpNote()).endsWith(MORE),
        `로그아웃을 서버에 알리지 못했는데 로그인 화면 글에 [내 접수] 말이 없어요('${await lpNote()}')`);
      await lp.unroute('**/pc/api/logout');
      await lp.unroute('**/pc/api/slips');
      await lp.close();
      // 첫째 탭을 다시 열면 남은 로그아웃을 마치고(새 눈 점검 2-2) 직원으로 다시 들어가요.
      await sp.reload();
      await sp.getByRole('button', { name: '로그인' }).waitFor();
      await sp.getByRole('button', { name: '직원', exact: true }).click();
      await sp.getByLabel('이름').fill('직원가');
      await sp.getByLabel('비밀번호(6자리)').fill('246813');
      await sp.getByRole('button', { name: '로그인' }).click();
      await sp.getByRole('link', { name: '내 접수', exact: true }).waitFor();
    }
    // logout_fail_retries: 로그아웃 요청이 서버에 닿지 못하면 화면은 바로 비우고 로그인 화면에 알려요. 서버 세션은 살아
    // 있으니, 다시 열면(새로 고침) 앞 사람 화면으로 들어가지 않고 로그아웃을 다시 해요(새 눈 점검 2-2).
    // 상세 창은 화면을 막는 창이라 뜬 채로는 [로그아웃]을 누를 수 없어요: 손님 값이 보이는 목록에서 눌러요.
    {
      const sessionStatus = () => sp.evaluate(() => fetch('/pc/api/session', { cache: 'no-store' }).then(r => r.status));
      await sp.goto(`${base}/pc/#myslips`);
      await myRows.first().waitFor();
      check((await sp.evaluate(() => document.body.innerText)).includes('손님둘'), '시험 준비: 내 접수 목록에 손님 값이 안 보여요');
      await sp.route('**/pc/api/logout', r => r.abort());
      await sp.getByRole('button', { name: '로그아웃' }).click();
      await sp.getByText('로그아웃을 서버에 알리지 못했어요', { exact: false }).waitFor();
      check((await sp.locator('table.slips').count()) === 0, '로그아웃이 실패했는데 접수 목록이 남았어요');
      check(!(await sp.evaluate(() => document.body.innerText)).includes('손님둘'), '로그아웃이 실패했는데 앞 사람 손님 값이 보여요');
      check((await sessionStatus()) === 200, '시험 준비: 로그아웃이 막혔는데 세션이 끝났어요');
      await sp.unroute('**/pc/api/logout');
      await sp.reload();
      await sp.getByRole('button', { name: '로그인' }).waitFor();
      check((await sp.locator('table.slips').count()) === 0, '로그아웃 실패 뒤 새로 고침했더니 앞 사람 화면으로 들어갔어요');
      check((await sessionStatus()) === 401, '로그아웃 실패 뒤 다시 열었는데 서버 세션이 남았어요');
      await sp.getByRole('button', { name: '직원', exact: true }).click();
      await sp.getByLabel('이름').fill('직원가');
      await sp.getByLabel('비밀번호(6자리)').fill('246813');
      await sp.getByRole('button', { name: '로그인' }).click();
      await sp.getByRole('link', { name: '내 접수', exact: true }).waitFor();
      check(!(await sp.evaluate(() => document.body.innerText)).includes('로그아웃을 서버에 알리지 못했어요'), '다시 로그인했는데 로그아웃 실패 글이 남았어요');
      await sp.goto(`${base}/pc/#myslips`);
      await myRows.first().waitFor();
    }
    // 켜 둔 PC 화면(관리자, 따로 연 브라우저, 설치 전 점검).
    step = '12-6-1c. 켜 둔 PC: new_server_version_reloads_once · refresh_says_server_off · logout_marked_before_answer';
    {
      const ow = await openPage(browser, errors, c => c.clock.install());
      const op = ow.page;
      const adminIn = async () => {
        await op.getByRole('button', { name: '관리자' }).click();
        await op.getByLabel('관리자 비밀번호').fill('735190');
        await op.getByRole('button', { name: '로그인' }).click();
        await op.locator('nav.side a.on[data-tab="today"]').waitFor();
      };
      await op.goto(`${base}/pc`);
      await adminIn();
      // refresh_says_server_off(PCADMIN-2): 서버에 닿지 않으면 30초 새로 고침이 빨간 줄로 말하고 화면은 그대로 둬요. 다시 닿으면 줄이
      // 없어지고 메뉴 숫자도 새로 읽어요. 메뉴 숫자는 답만 지어내서 바꿔요(서버의 묶음은 그대로예요).
      const badge = async () => (await op.locator('nav.side a[data-tab="pending"] .badge').textContent()) || '';
      const badgeIs = text => op.waitForFunction(
        want => (document.querySelector('nav.side a[data-tab="pending"] .badge').textContent || '') === want, text);
      await op.locator('a.today-card[data-card="pending"]').waitFor();
      const realCount = await op.evaluate(() => fetch('/pc/api/batches?state=pending', { cache: 'no-store' }).then(r => r.json()).then(j => j.pending_count));
      await badgeIs(realCount ? String(realCount) : '');
      const realBadge = await badge();
      await op.route('**/pc/api/batches?state=pending', async r => {
        const res = await r.fetch();
        await swap(r, { response: res, json: { ...(await res.json()), pending_count: realCount + 5 } });
      });
      await op.clock.runFor(31_000);
      await badgeIs(String(realCount + 5));
      const offRow = op.locator('.notices .notice.bad', { hasText: '서버에 닿지 않아요' });
      check((await offRow.count()) === 0, '서버에 닿는데 닿지 않는다는 빨간 줄이 있어요');
      await op.route('**/pc/api/**', r => r.abort());
      await op.clock.runFor(31_000);
      await offRow.waitFor();
      const offText = (await offRow.textContent()) || '';
      check(/^서버에 닿지 않아요\. 아래 숫자는 (\d{2}-\d{2} )?\d{2}:\d{2} 것이에요$/.test(offText), `서버에 닿지 않는다는 줄이 '${offText}'예요`);
      check((await badge()) === String(realCount + 5) && (await op.locator('a.today-card').count()) >= 4, '서버에 닿지 않는데 보던 화면이 사라졌어요');
      await op.unroute('**/pc/api/**');
      await op.unroute('**/pc/api/batches?state=pending');
      await op.clock.runFor(31_000);
      await offRow.waitFor({ state: 'detached' });
      await badgeIs(realBadge);
      // 줄이 끊기지 않고 멈춰 있어도(답이 안 옴) 다음 새로 고침 전에 말해요.
      await op.route('**/pc/api/**', () => {});
      await op.clock.runFor(31_000);
      await op.clock.runFor(16_000);
      await offRow.waitFor();
      await op.unroute('**/pc/api/**');
      await op.clock.runFor(31_000);
      await offRow.waitFor({ state: 'detached' });
      // new_server_version_reloads_once(PCADMIN-1): 서버가 업데이트됐으면 다음에 로그인할 때 새 화면 파일을 한 번만 받아요. 판이
      // 같으면 새로 고치지 않고, 30초 새로 고침은 판이 달라도 새로 고치지 않아요(적던 것이 있을 수 있어요).
      await op.evaluate(() => { window.__gp_mark = 1; });
      const mark = () => op.evaluate(() => window.__gp_mark === 1);
      await op.getByRole('button', { name: '로그아웃' }).click();
      await adminIn();
      check(await mark(), '서버 판이 그대로인데 로그인하니 화면을 새로 고쳤어요');
      await op.route('**/pc/api/session', async r => {
        const res = await r.fetch();
        if (res.status() !== 200) {
          await swap(r, { response: res });
          return;
        }
        await swap(r, { response: res, json: { ...(await res.json()), server_version: '9.9.9' } });
      });
      await op.clock.runFor(31_000);
      await op.evaluate(() => new Promise(ok => { requestAnimationFrame(() => ok()); }));
      check(await mark(), '30초 새로 고침이 화면을 통째로 새로 고쳤어요');
      let loads = 0;
      op.on('load', () => { loads += 1; });
      await op.getByRole('button', { name: '로그아웃' }).click();
      await op.getByRole('button', { name: '관리자' }).click();
      await op.getByLabel('관리자 비밀번호').fill('735190');
      await Promise.all([op.waitForEvent('load'), op.getByRole('button', { name: '로그인' }).click()]);
      await op.locator('nav.side a.on[data-tab="today"]').waitFor();
      check(!(await mark()), '서버 판이 바뀌었는데 로그인해도 옛 화면 파일로 돌아요');
      await new Promise(ok => setTimeout(ok, 3_000));
      check(loads === 1, `서버 판이 바뀐 뒤 화면을 ${loads}번 새로 고쳤어요`);
      await op.unroute('**/pc/api/session');
      // logout_marked_before_answer(PCADMIN-6): 줄이 멈춰 답이 없는 동안 창을 닫아도, 다시 열면 앞 사람 화면이 아니라 로그인 화면이에요.
      await ow.context.route('**/pc/api/logout', () => {});
      await op.getByRole('button', { name: '로그아웃' }).click();
      await op.getByText('로그아웃하는 중이에요…', { exact: true }).waitFor();
      check((await op.evaluate(() => localStorage.getItem('gp.pc.logout_pending'))) === '1', '로그아웃의 답을 기다리는 동안 다시 로그아웃할 표시가 없어요');
      await op.close();
      await ow.context.unroute('**/pc/api/logout');
      const again = await ow.context.newPage();
      again.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
      await again.goto(`${base}/pc`);
      await again.getByRole('button', { name: '로그인' }).waitFor();
      check((await again.locator('nav.side').count()) === 0, '로그아웃하다 창을 닫고 다시 열었더니 앞 사람 화면이에요');
      check((await again.evaluate(() => fetch('/pc/api/session', { cache: 'no-store' }).then(r => r.status))) === 401, '로그아웃하다 창을 닫은 뒤 서버 세션이 남았어요');
      await closeChecked(ow.context, again, '켜 둔 PC');
    }
    step = '12-6-2. 판매 ② 목록: detail_closes_on_logout';
    // detail_closes_on_logout: 상세 창이 뜬 채 로그아웃되면 창도 닫혀요(손님 값이 로그인 화면에 남지 않게).
    await myRows.first().locator('button.link').click();
    await det.waitFor();
    await sp.evaluate(() => window.dispatchEvent(new Event('gp-logout')));
    await sp.getByRole('button', { name: '로그인' }).waitFor();
    check((await sp.locator('dialog.slip-detail').count()) === 0, '로그아웃했는데 접수 상세 창이 남아 있어요');
    // logout_says_why(실무자 점검 SLIP-6 · UX-2): 서버가 로그인을 끝내 로그인 화면으로 오면 까닭을 적어요. 12시간이 다 된 것이
    // 아니면(기기 해제 등) 끝났다고 하고, 적던 접수가 있었다면 지워졌다고 알려요(2차 점검 MFLOWADMIN-5).
    {
      const noteText = async () => (await sp.locator('.login-note').textContent()) || '';
      check((await noteText()) === '로그인이 끝났어요. 다시 로그인해 주세요. 적던 접수가 있었다면 지워졌어요.', `로그인이 끝난 까닭 글이 '${await noteText()}'예요`);
      // login_ending_notice: 끝나기 15분 전부터 알림 줄에 알려요. 세션 답의 끝나는 때(expires_at)만 바꿔서 봐요.
      // 화면은 서버가 말한 남은 시간(expires_at - now)으로 세요: 시험 서버의 지어낸 시계가 브라우저 시계와 달라도
      // 평소에는 이 줄이 없어요(4-1의 '알림 줄이 남아요'가 지켜요).
      let endsIn = 10 * 60_000;
      await sp.route('**/pc/api/session', async r => {
        const res = await r.fetch();
        if (res.status() !== 200) {
          await swap(r, { response: res });
          return;
        }
        const j = await res.json();
        j.expires_at = j.now + endsIn;
        await swap(r, { response: res, json: j });
      });
      const staffIn = async () => {
        await sp.getByRole('button', { name: '직원', exact: true }).click();
        await sp.getByLabel('이름').fill('직원가');
        await sp.getByLabel('비밀번호(6자리)').fill('246813');
        await sp.getByRole('button', { name: '로그인' }).click();
        await sp.getByRole('link', { name: '내 접수', exact: true }).waitFor();
      };
      // 서버가 401로 답하게 해요(진짜 세션은 그대로 둬요): 다음 요청에서 화면이 로그인 화면으로 가요.
      const end401 = async () => {
        await sp.route('**/pc/api/slips/mine', r => r.fulfill({
          status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unauthorized', message: '로그인이 필요해요' } }),
        }));
        await sp.getByRole('link', { name: '내 접수', exact: true }).click();
        await sp.getByRole('button', { name: '로그인' }).waitFor();
        await sp.unroute('**/pc/api/slips/mine');
      };
      await staffIn();
      const ending = sp.locator('.notices .notice', { hasText: '로그인이 10분 뒤' });
      await ending.waitFor();
      const endText = (await ending.textContent()) || '';
      check(/^로그인이 10분 뒤\(\d{2}:\d{2}\)에 끝나요\(로그인은 12시간까지예요\)\. 끝나면 적던 접수가 지워지니 접수를 먼저 마쳐 주세요\./.test(endText),
        `로그인이 곧 끝난다는 알림 줄이 '${endText}'예요`);
      check(await ending.evaluate(e => e.classList.contains('warn')), '로그인이 곧 끝난다는 알림 줄이 노란 줄이 아니에요');
      await end401();
      check((await noteText()) === '로그인이 끝났어요. 다시 로그인해 주세요. 적던 접수가 있었다면 지워졌어요.', `끝날 때가 멀었는데 까닭 글이 '${await noteText()}'예요`);
      check((await sp.locator('table.slips').count()) === 0, '로그인이 끝났는데 접수 목록이 남았어요');
      // twelve_hours_note: 12시간이 다 돼(1분 안) 끝났으면 그렇게 적고, 적던 접수가 지워졌다고 알려요.
      endsIn = 50_000;
      await staffIn();
      await sp.locator('.notices .notice', { hasText: '로그인이 1분 뒤' }).waitFor();
      await end401();
      check((await noteText()) === '로그인한 지 12시간이 지나 로그인이 끝났어요. 다시 로그인해 주세요. 적던 접수는 지워졌어요.',
        `12시간이 다 돼 끝난 까닭 글이 '${await noteText()}'예요`);
      await sp.unroute('**/pc/api/session');
    }
    await closeChecked(staff.context, staff.page, '직원');

    // 판매 ② 장부 연결 · 장부 이름표(관리자, 설계 5-5 · 약속 3장): 연결 실패 글 → 연결(빠진 칸) → 이름표 저장 →
    // 필요한 값 → 대리점 켜기가 접수 칸에 보여요. 개통실에는 두 칸이 없어요.
    step = '12-7. 판매 ② 장부 연결·이름표: ledger_connect_shape_error_text · ledger_connect_flow · escrow_dead_end_button · names_edit_and_save · names_double_save_once · route_note_says_name_order · needed_click_adds_row · agency_toggle_on_shows_in_slip_panel · office_sees_no_ledger_sections';
    await server.command('ledger lists demo');
    await server.command('ledger heads drop 고객명');
    const lg = await openPage(browser, errors);
    const lp = lg.page;
    await lp.goto(`${base}/pc`);
    await lp.getByRole('button', { name: '관리자' }).click();
    await lp.getByLabel('관리자 비밀번호').fill('735190');
    await lp.getByRole('button', { name: '로그인' }).click();
    await lp.locator('nav.side').waitFor();
    await lp.goto(`${base}/pc/#settings`);
    const led = lp.locator('section.settings', { has: lp.locator('h2', { hasText: '판매 장부 연결' }) });
    await led.locator('#ledger-link').waitFor();
    // 지어낸 장부 번호(영문만). 연결한 뒤에는 화면 어디에도 다시 보이면 안 돼요.
    const BOOK = 'SyntheticBookIdForTestOnlyAbcde';
    const LINK = `https://docs.google.com/spreadsheets/d/${BOOK}/edit#gid=0`;
    // ledger_connect_shape_error_text: 꼭 칸(고객명)이 없는 장부 → 약속 4-5 글 + 그 칸 이름.
    await led.locator('#ledger-link').fill(LINK);
    check((await led.locator('#ledger-tab').inputValue()) === '굳폰', '탭 칸의 기본값이 굳폰이 아니에요');
    // ledger_pin_not_cut(설치 전 점검 TEXT-9): 스무 글자가 넘는 관리자 비밀번호도 말없이 잘리지 않아요(로그인 칸 · 서버처럼 64자까지).
    const longPin = 'abcde'.repeat(6);
    await led.locator('#ledger-pin').fill(longPin);
    check((await led.locator('#ledger-pin').inputValue()).length === longPin.length, '판매 장부의 관리자 비밀번호 칸이 긴 비밀번호를 말없이 잘라요');
    // ledger_failure_keeps_tab(설치 전 점검 PCADMIN-5): 연결이 실패해도 적은 링크와 탭은 그대로예요(다시 할 때 다른 탭에 연결하지 않게).
    await led.locator('#ledger-tab').fill('2026판매');
    await led.locator('#ledger-pin').fill('735190');
    await lp.route('**/pc/api/ledger', r => (r.request().method() === 'PUT' ? r.abort() : r.fallback()));
    await led.getByRole('button', { name: '연결', exact: true }).click();
    await led.locator('.ledger-note', { hasText: '서버에 닿지 않아요' }).waitFor();
    await lp.unroute('**/pc/api/ledger');
    check((await led.locator('#ledger-tab').inputValue()) === '2026판매' && (await led.locator('#ledger-link').inputValue()) === LINK,
      `연결 실패 뒤 탭 칸이 '${await led.locator('#ledger-tab').inputValue()}'이고 링크 칸이 '${await led.locator('#ledger-link').inputValue()}'예요`);
    await led.locator('#ledger-tab').fill('굳폰');
    await led.locator('#ledger-pin').fill('735190');
    await led.getByRole('button', { name: '연결', exact: true }).click();
    await led.getByText('판매 장부의 칸이 약속과 달라요. 꼭 있어야 할 칸: 고객명', { exact: true }).waitFor();
    check((await led.locator('#ledger-pin').inputValue()) === '', '연결 실패 뒤에도 관리자 비밀번호가 칸에 남아 있어요');
    // ledger_connect_flow: 꼭 칸은 있고 택배주소만 없는 장부 → 연결됐어요 + 장부에 없는 칸, 링크 칸은 비워요.
    await server.command('ledger heads drop 택배주소');
    await led.locator('#ledger-link').fill(LINK);
    await led.locator('#ledger-pin').fill('735190');
    await led.getByRole('button', { name: '연결', exact: true }).click();
    await led.locator('.ledger-note', { hasText: '연결됐어요' }).waitFor();
    const ledText = await led.textContent();
    check(ledText.includes("연결됐어요 · '굳폰' 탭") && ledText.includes('택배주소'), `연결 상태에 탭·빠진 칸이 없어요: ${ledText}`);
    const leak = await lp.evaluate(b => document.body.innerText.includes(b)
      || [...document.querySelectorAll('input, textarea')].some(i => i.value.includes(b)), BOOK);
    check(!leak, '연결한 뒤 장부 번호가 화면에 다시 보여요');
    // escrow_dead_end_button: 입구에 옛 열쇠가 남아 맡기지 못하면 [이 PC 열쇠 맡기기]가 보이고, 관리자 비밀번호로 맡겨요.
    check((await server.command('ledger vault_conflict')) === 'failed', '옛 열쇠로 맡기기가 실패한 채가 되지 않았어요');
    await lp.reload();
    await led.locator('#ledger-link').waitFor();
    const keyRow = led.locator('table.ledger-status tr', { hasText: '접수 열쇠' });
    check((await keyRow.textContent()).includes('[이 PC 열쇠 맡기기]'), `열쇠 줄에 맡기기 안내가 없어요: ${await keyRow.textContent()}`);
    await lp.locator('.notice', { hasText: '[이 PC 열쇠 맡기기]를 눌러 주세요' }).first().waitFor();
    // ledger_key_blank_pin_says(설치 전 점검 LEFT-2): 비밀번호를 비우고 누르면 묻거나 보내지 않고 무엇을 넣을지 말하고 그 칸으로 가요.
    {
      let keyPosts = 0;
      const onKeyPost = r => { if (r.method() === 'POST' && r.url().includes('/pc/api/ledger/key')) keyPosts += 1; };
      lp.on('request', onKeyPost);
      await led.getByRole('button', { name: '이 PC 열쇠 맡기기', exact: true }).click();
      await lp.locator('.toast', { hasText: '관리자 비밀번호를 넣어 주세요' }).first().waitFor();
      check((await lp.evaluate(() => document.activeElement.id)) === 'ledger-key-pin', '빈칸으로 [이 PC 열쇠 맡기기]를 누른 뒤 커서가 비밀번호 칸에 없어요');
      check((await lp.locator('dialog[open]').count()) === 0, '비밀번호가 비었는데 열쇠를 바꿀지 물어요');
      lp.off('request', onKeyPost);
      check(keyPosts === 0, '비밀번호가 비었는데 열쇠를 맡기려고 보냈어요');
      await led.locator('#ledger-key-pin').fill(longPin);
      check((await led.locator('#ledger-key-pin').inputValue()).length === longPin.length, '열쇠 단추의 관리자 비밀번호 칸이 긴 비밀번호를 말없이 잘라요');
    }
    await led.locator('#ledger-key-pin').fill('735190');
    await led.getByRole('button', { name: '이 PC 열쇠 맡기기', exact: true }).click();
    // key_put_asks_first: 입구의 열쇠를 바꾸기 전에 한 번 물어요. [아니요]면 아무것도 안 바꿔요(새 눈 I2).
    const putAsk = lp.locator('dialog[open]');
    await putAsk.waitFor();
    check((await putAsk.textContent()).includes('입구에 맡긴 열쇠를 이 PC 열쇠로 바꿔요'), `맡기기 물음 글: ${await putAsk.textContent()}`);
    await putAsk.getByRole('button', { name: '아니요', exact: true }).click();
    check((await server.command('ledger vault_conflict_left')) === 'yes', '[아니요]인데 입구 열쇠를 바꿨어요');
    await led.locator('#ledger-key-pin').fill('735190');
    await led.getByRole('button', { name: '이 PC 열쇠 맡기기', exact: true }).click();
    await putAsk.waitFor();
    await putAsk.getByRole('button', { name: '예', exact: true }).click();
    await led.locator('.ledger-note', { hasText: '이 PC의 접수 열쇠를 입구에 맡겼어요.' }).waitFor();
    check((await keyRow.textContent()).includes('맞아요'), `맡긴 뒤 열쇠 줄이 '맞아요'가 아니에요: ${await keyRow.textContent()}`);
    check((await led.getByRole('button', { name: '이 PC 열쇠 맡기기', exact: true }).count()) === 0, '맡긴 뒤에도 [이 PC 열쇠 맡기기]가 남아 있어요');
    // [자료] → 장부 이름표. 장부 목록을 지금 받아요.
    await lp.goto(`${base}/pc/#salesdata`);
    const nm = lp.locator('#sdNames');
    await nm.locator('.ln-kinds').waitFor();
    await nm.getByRole('button', { name: '장부 목록 지금 받기' }).click();
    await lp.locator('#sdNamesMsg', { hasText: '장부 목록을 받았어요' }).waitFor();
    // names_edit_and_save: 요금제 줄 더하기 → 장부 목록에서 고르기 → 저장.
    await nm.locator('.ln-kinds').getByRole('button', { name: '요금제', exact: true }).click();
    await nm.locator('.ln-kinds button[aria-pressed="true"]', { hasText: '요금제' }).waitFor();
    const planRows = nm.locator('table.ln-rows tbody tr');
    const lnBefore = await planRows.count();
    await nm.getByRole('button', { name: '줄 더하기' }).click();
    const newRow = planRows.nth(lnBefore);
    await newRow.locator('input.ln-ours').fill('SK|시험요금제');
    await newRow.locator('select.ln-pick').selectOption('프라임');
    check((await newRow.locator('input.ln-ledger').inputValue()) === '프라임', '장부 목록에서 고른 이름이 장부 이름 칸에 들어가지 않아요');
    // names_double_save_once: [저장]을 빨리 두 번 눌러도 한 번만 보내고 이름표 화면도 하나예요. 답이 올 때까지는 종류 단추도 잠겨요
    // (그 사이 다른 종류에 갔다 오면 저장 전 이름이 그려졌어요, 점검 PCADMIN-5).
    let namePuts = 0;
    const countPut = req => {
      if (req.method() === 'PUT' && req.url().includes('/pc/api/ledger/names/')) namePuts += 1;
    };
    lp.on('request', countPut);
    const kindLocks = () => nm.locator('.ln-kinds button').evaluateAll(a => a.map(b => b.disabled));
    let locksWhileSaving = [];
    await lp.route('**/pc/api/ledger/names/*', async r => {
      locksWhileSaving = await kindLocks();
      await r.fallback();
    });
    await nm.getByRole('button', { name: '저장', exact: true }).dblclick();
    await lp.locator('#sdNamesMsg', { hasText: '저장했어요' }).waitFor();
    await lp.evaluate(() => new Promise(ok => setTimeout(ok, 600)));
    lp.off('request', countPut);
    await lp.unroute('**/pc/api/ledger/names/*');
    check(namePuts === 1, `[저장]을 두 번 누르니 이름표를 ${namePuts}번 보냈어요`);
    check(locksWhileSaving.length > 1 && locksWhileSaving.every(Boolean), '이름표를 저장하는 동안 다른 종류를 누를 수 있어요');
    check(!(await kindLocks()).some(Boolean), '이름표를 저장한 뒤에도 종류 단추가 잠겨 있어요');
    check((await nm.locator('.ln-kinds').count()) === 1, `이름표 화면이 ${await nm.locator('.ln-kinds').count()}번 붙었어요`);
    const named = await lp.evaluate(() => fetch('/pc/api/ledger/names', { cache: 'no-store' }).then(r => r.json()));
    check((named.names.plan || []).some(r => r[0] === 'SK|시험요금제' && r[1] === '프라임'), '요금제 이름표가 저장되지 않았어요');
    // names_fetching_lists_keeps_typing(SEAMPC-7과 같은 일): [장부 목록 지금 받기]의 답을 기다리는 사이 줄을 치고 있으면, 답이 온 뒤에도(받지 못했을 때도) 커서가 그
    // 칸에 있어서 이어서 친 글이 그대로 들어가요(전에는 표를 통째로 다시 그려서 뒤에 친 글이 없어졌어요).
    {
      await nm.getByRole('button', { name: '줄 더하기' }).click();
      const cell = planRows.last().locator('input.ln-ours');
      for (const said of ['서버에 닿지 않아요', '장부 목록을 받았어요']) {
        let answer;
        const held = new Promise(ok => { answer = ok; });
        await lp.route('**/pc/api/ledger/lists/fetch', async r => {
          await held;
          return said === '장부 목록을 받았어요' ? r.continue() : r.abort();
        });
        await lp.locator('#sdNamesMsg').evaluate(e => { e.textContent = ''; });
        await nm.getByRole('button', { name: '장부 목록 지금 받기' }).click();
        await cell.fill('');
        await cell.click();
        await lp.keyboard.type('SK|치던');
        answer();
        await lp.locator('#sdNamesMsg', { hasText: said }).waitFor();
        await lp.keyboard.type('요금제');
        await lp.unroute('**/pc/api/ledger/lists/fetch');
        check((await cell.inputValue()) === 'SK|치던요금제', `'${said}' 뒤 이어서 친 우리 이름이 '${await cell.inputValue()}'예요`);
        check(await nm.getByRole('button', { name: '장부 목록 지금 받기' }).isEnabled(), `'${said}' 뒤 [장부 목록 지금 받기]를 다시 누를 수 없어요`);
      }
      check((await planRows.last().locator('select.ln-pick option[value="프라임"]').count()) === 1, '받은 장부 목록이 치던 줄에 없어요');
      await nm.locator('.ln-kinds').getByRole('button', { name: '판매루트', exact: true }).click();
      await lp.locator('dialog[open]').getByRole('button', { name: '예', exact: true }).click();
    }
    // route_note_says_name_order: 판매루트는 접수 칸에 가나다(우리 이름) 차례로 보여요.
    await nm.locator('.ln-kinds').getByRole('button', { name: '판매루트', exact: true }).click();
    await nm.getByText('접수 칸에는 가나다 차례로 보여요', { exact: false }).waitFor();
    // names_two_windows(SEAMPC-6): 두 창에서 판매루트를 하나씩 더해 저장하면, 나중 창은 앞 창이 더한 줄을 지우지 않고 알려요. 다시 열어 더하면 둘 다 남아요.
    {
      const other = await lg.context.newPage();
      other.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
      await other.goto(`${base}/pc/#salesdata`);
      const names = p => p.locator('#sdNames');
      const openRoutes = async p => {
        await names(p).locator('.ln-kinds').getByRole('button', { name: '판매루트', exact: true }).click();
        await names(p).getByText('접수 칸에는 가나다 차례로 보여요', { exact: false }).waitFor();
      };
      const lastOurs = p => names(p).locator('table.ln-rows tbody tr').last().locator('input.ln-ours');
      const addRoute = async (p, text) => {
        await names(p).getByRole('button', { name: '줄 더하기' }).click();
        await lastOurs(p).fill(text);
        await names(p).locator('table.ln-rows tbody tr').last().locator('input.ln-ledger').fill(text);
      };
      const saveRoutes = async p => {
        await p.locator('#sdNamesMsg').evaluate(e => { e.textContent = ''; });
        await names(p).getByRole('button', { name: '저장', exact: true }).click();
        await p.waitForFunction(() => document.getElementById('sdNamesMsg').textContent !== '');
        return p.locator('#sdNamesMsg').textContent();
      };
      const routesNow = () => lp.evaluate(() => fetch('/pc/api/ledger/names', { cache: 'no-store' }).then(r => r.json()).then(j => j.names.route));
      const oursNow = async () => (await routesNow()).map(r => r[0]);
      const routes0 = await routesNow();
      await openRoutes(other);
      await addRoute(lp, '앞창루트');
      await addRoute(other, '뒤창루트');
      const early = await saveRoutes(lp);
      check(early === `저장했어요(${routes0.length + 1}줄)`, `앞 창의 판매루트 저장 글이 '${early}'예요`);
      const late = await saveRoutes(other);
      check(late === '다른 곳에서 먼저 저장했어요. 이 표를 적어 둔 뒤 화면을 다시 열어 주세요', `뒤 창의 판매루트 저장 글이 '${late}'예요`);
      const mid = await oursNow();
      check(mid.includes('앞창루트') && !mid.includes('뒤창루트'), `앞 창이 더한 판매루트가 사라졌어요: ${mid.join('/')}`);
      check((await lastOurs(other).inputValue()) === '뒤창루트', '뒤 창에 적던 판매루트가 사라졌어요');
      await other.getByRole('link', { name: '오늘', exact: true }).click();
      await other.locator('dialog[open]').getByRole('button', { name: '예', exact: true }).click();
      await other.locator('nav.side a.on[data-tab="today"]').waitFor();
      await other.getByRole('link', { name: '자료', exact: true }).click();
      await openRoutes(other);
      await addRoute(other, '뒤창루트');
      const retry = await saveRoutes(other);
      const both = await oursNow();
      check(retry === `저장했어요(${routes0.length + 2}줄)` && both.includes('앞창루트') && both.includes('뒤창루트'),
        `다시 연 뒤 창에서 저장하니 '${retry}'이고 판매루트는 ${both.join('/')}예요`);
      await other.close();
      const undo = await lp.evaluate(rows => fetch('/pc/api/ledger/names/route', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows }),
      }).then(r => r.text().then(() => r.status)), routes0);
      check(undo === 200, '시험 정리: 판매루트를 처음 값으로 되돌리지 못했어요');
      await lp.reload();
      await nm.locator('.ln-kinds').waitFor();
    }
    // needed_click_adds_row: 30일 안 접수 경고에 있고 아직 이름표에 없는 값을 누르면 그 값으로 줄이 생겨요.
    const kindLabel = { device: '단말', plan: '요금제', benefit: '혜택', ins: '보험', add: '부가', wired: '유선', route: '판매루트' };
    const needKind = Object.keys(kindLabel).find(k => (named.needed[k] || []).length > 0);
    check(Boolean(needKind), '장부 이름이 필요한 값이 없어요(시험 접수의 경고)');
    await nm.locator('.ln-kinds').getByRole('button', { name: kindLabel[needKind], exact: true }).click();
    const needBtn = nm.locator('.ln-needed button').first();
    await needBtn.waitFor();
    const needText = (await needBtn.textContent()).trim();
    const n0 = await planRows.count();
    await needBtn.click();
    check((await planRows.count()) === n0 + 1, '필요한 값을 눌러도 줄이 더해지지 않아요');
    check((await planRows.last().locator('input.ln-ours').inputValue()) === needText, '더한 줄의 우리 이름이 누른 값이 아니에요');
    // names_blank_cell_marked(LEFT-18): 한쪽만 적고 [저장]하면 보내지 않고, 그 줄의 빈 칸이 화면 안에 빨간 테두리로 보이고 커서가 있어요. 채우면 지워요.
    const blankCell = planRows.last().locator('input.ln-ledger');
    await nm.getByRole('button', { name: '저장', exact: true }).click();
    await lp.locator('#sdNamesMsg', { hasText: '우리 이름과 장부 이름을 둘 다 적어 주세요' }).waitFor();
    const blankSeen = () => blankCell.evaluate(e => {
      const r = e.getBoundingClientRect();
      const plain = e.closest('tr').querySelector('input.ln-ours');
      return [getComputedStyle(e).borderTopColor !== getComputedStyle(plain).borderTopColor, e === document.activeElement, r.top >= 0 && r.bottom <= window.innerHeight].join(' ');
    });
    check((await blankSeen()) === 'true true true', `장부 이름이 빈 칸이 표시되지 않아요(빨간 테두리 · 커서 · 화면 안: ${await blankSeen()})`);
    await blankCell.fill('가상장부이름');
    check((await blankSeen()) === 'false true true', `빈 칸을 채웠는데 표시가 남았어요(${await blankSeen()})`);
    // 저장하지 않은 줄이 있으면 다른 종류로 갈 때 물어요.
    await nm.locator('.ln-kinds').getByRole('button', { name: '대리점', exact: true }).click();
    await lp.locator('dialog').getByRole('button', { name: '예' }).click();
    // agency_toggle_on_shows_in_slip_panel: 장부 목록의 SK GH를 켜면 접수 칸 대리점에 보여요.
    const gh = nm.locator('table.ln-agency tbody tr', { hasText: 'GH' });
    await gh.waitFor();
    check(!(await gh.locator('input[type="checkbox"]').isChecked()), 'GH가 처음부터 켜져 있어요');
    await gh.locator('input[type="checkbox"]').check();
    await nm.getByRole('button', { name: '저장', exact: true }).click();
    await lp.locator('#sdNamesMsg', { hasText: '저장했어요' }).waitFor();
    await lp.goto(`${base}/pc/#consult`);
    await lp.locator('nav.side a.on[data-tab="consult"]').waitFor();
    await pickQuote(lp);
    await lp.locator('section.slip').getByRole('button', { name: '접수', exact: true }).click();
    await lp.locator('#slip-deal-agency').waitFor();
    const ags = await lp.locator('#slip-deal-agency option').allTextContents();
    check(ags.includes('GH') && ags.includes('AB'), `접수 칸 대리점에 켠 GH가 없어요: ${ags.join('/')}`);
    // two_agencies_not_prepicked(전체 점검 UX-8): 대리점이 둘(AB · GH)이면 저절로 고르지 않아요(사람이 골라요).
    check((await lp.locator('#slip-deal-agency').inputValue()) === '', '대리점이 둘인데 저절로 골랐어요');
    await closeChecked(lg.context, lp, '장부 관리자');
    // office_sees_no_ledger_sections: 개통실 [자료]에는 장부 이름표가 없고, [설정]은 메뉴에 없어요.
    await page.goto(`${base}/pc/#salesdata`);
    await page.locator('#sdRuns').waitFor();
    check((await page.locator('#sdNames').count()) === 0, '개통실 [자료]에 장부 이름표가 보여요');
    check((await page.locator('nav.side a[data-tab="settings"]').count()) === 0, '개통실 메뉴에 [설정]이 있어요');
    await server.command('ledger heads full');

    step = '12-1. 개통실 거절 글 · 로그인 역할 기억 · 관리자 30분 로그아웃';
    const wrong = await openPage(browser, errors);
    await wrong.page.goto(`${base}/pc`);
    await wrong.page.getByRole('button', { name: '로그인' }).waitFor();
    check((await wrong.page.locator('.choices button.on').textContent()) === '개통실', '처음 연 로그인 화면이 [개통실]이 아니에요');
    await wrong.page.getByLabel('이름').fill('직원가');
    await wrong.page.getByLabel('비밀번호(6자리)').fill('246813');
    await wrong.page.getByRole('button', { name: '로그인' }).click();
    await wrong.page.getByText('개통실 사람이 아니에요. 직원이면 [직원]을 골라 주세요', { exact: true }).waitFor();
    await closeChecked(wrong.context, wrong.page, '개통실 거절');
    const idle = await openPage(browser, errors);
    await idle.page.goto(`${base}/pc`);
    await idle.page.getByRole('button', { name: '관리자' }).click();
    await idle.page.getByLabel('관리자 비밀번호').fill('735190');
    await idle.page.getByRole('button', { name: '로그인' }).click();
    await idle.page.locator('nav.side a.on[data-tab="today"]').waitFor();
    await idle.page.getByRole('button', { name: '로그아웃' }).click();
    await idle.page.getByLabel('관리자 비밀번호').waitFor();
    check((await idle.page.locator('.choices button.on').textContent()) === '관리자', '로그아웃 뒤 로그인 화면이 [관리자]를 기억하지 않아요');
    await idle.page.getByLabel('관리자 비밀번호').fill('735190');
    await idle.page.getByRole('button', { name: '로그인' }).click();
    await idle.page.locator('nav.side a.on[data-tab="today"]').waitFor();
    // 31분 전에 마지막으로 손댄 것으로 적고 다시 열면, 화면을 그리기 전에 로그아웃해요(서버 세션도 끝나요).
    await idle.page.evaluate(() => localStorage.setItem('gp.pc.active', String(Date.now() - 31 * 60 * 1000)));
    await idle.page.reload();
    await idle.page.getByLabel('관리자 비밀번호').waitFor();
    // idle_logout_says_why(2차 점검 MFLOWADMIN-5): 저절로 로그아웃된 까닭과 적던 접수가 지워졌을 수 있다는 것을 로그인 화면에 적어요.
    const IDLE_NOTE = '오래 손대지 않아 자동으로 로그아웃됐어요. 적던 접수가 있었다면 지워졌어요. 다시 로그인해 주세요.';
    const idleNote = async p => ((await p.locator('.login-note').count()) ? (await p.locator('.login-note').textContent()) : '') || '';
    check2((await idleNote(idle.page)) === IDLE_NOTE, `자동 로그아웃 뒤 로그인 화면의 까닭 글이 '${await idleNote(idle.page)}'예요`);
    const idleSession = await idle.page.evaluate(() => fetch('/pc/api/session', { cache: 'no-store' }).then(r => r.status));
    check(idleSession === 401, `30분 로그아웃 뒤 세션 답이 ${idleSession}이에요(401이어야 해요)`);
    // idle_touch_logout_says_why(2차 점검 MFLOWADMIN-5 다시 검토): 다시 열지 않고 띄워 둔 화면을 오래 뒤 만지면 그 손으로
    // 로그아웃하고(서버에는 한 번만 알려요), 로그인 화면에 같은 까닭을 적어요.
    {
      const touchLoginPing = idle.page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/pc/api/session/active'));
      await idle.page.getByLabel('관리자 비밀번호').fill('735190');
      await idle.page.getByRole('button', { name: '로그인' }).click();
      await touchLoginPing;
      await idle.page.locator('nav.side a.on[data-tab="today"]').waitFor();
      // 다시 열어 이 탭이 기억한 손댄 때를 비우고(브라우저 기억만 남게), 다 그린 뒤에 31분 전으로 옮겨요.
      await idle.page.reload();
      await idle.page.locator('nav.side a.on[data-tab="today"]').waitFor();
      await idle.page.evaluate(() => localStorage.setItem('gp.pc.active', String(Date.now() - 31 * 60 * 1000)));
      let touchOuts = 0;
      const countTouchOut = r => {
        if (r.method() === 'POST' && r.url().endsWith('/pc/api/logout')) touchOuts += 1;
      };
      idle.page.on('request', countTouchOut);
      // 그 손은 아래로 보내지 않아서(stopImmediatePropagation) Playwright의 locator.click은 손이 닿지 않았다고 다시 해요.
      // 마우스를 바로 눌러요.
      const sideBox = await idle.page.locator('nav.side').boundingBox();
      await idle.page.mouse.click(sideBox.x + 5, sideBox.y + 5);
      await idle.page.getByLabel('관리자 비밀번호').waitFor();
      await idle.page.waitForTimeout(300);
      idle.page.off('request', countTouchOut);
      check2((await idleNote(idle.page)) === IDLE_NOTE, `띄워 둔 화면을 오래 뒤 만졌는데 로그인 화면의 까닭 글이 '${await idleNote(idle.page)}'예요`);
      check2(touchOuts === 1, `띄워 둔 화면을 오래 뒤 만졌는데 로그아웃 요청을 ${touchOuts}번 보냈어요(한 번이어야 해요)`);
    }
    // server_counts_idle(실무자 점검 AUTH-1): 탭을 닫고 떠났거나 브라우저 기억(gp.pc.active)을 지워도 서버가 손 놓은 시간을
    // 세요. 화면은 로그인할 때 한 번, 그 뒤로는 손댈 때 서버에 알리고(POST session/active), 서버는 마지막으로 알린 때부터 세요.
    const pingSeen = () => idle.page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/pc/api/session/active'));
    const idleStatus = url => idle.page.evaluate(u => fetch(u, { cache: 'no-store' }).then(r => r.text().then(() => r.status)), url);
    const loginPing = pingSeen();
    await idle.page.getByLabel('관리자 비밀번호').fill('735190');
    await idle.page.getByRole('button', { name: '로그인' }).click();
    check((await loginPing).status() === 200, '로그인한 뒤 서버에 손댄 것을 알리지 않았어요');
    await idle.page.locator('nav.side a.on[data-tab="today"]').waitFor();
    // 뒤에서 가는 알림이 끝난 뒤에 서버 시계를 옮겨요(옮기는 사이에 답이 오면 서버가 시계가 틀렸다고 봐요).
    await idle.page.waitForTimeout(500);
    await server.command(`clock add ${20 * 60_000}`);
    // 20분 뒤 다시 열어 손대면 그때부터 다시 세요: 거기서 20분(로그인부터 40분)이 지나도 세션이 살아 있어요.
    await idle.page.reload();
    await idle.page.locator('nav.side a.on[data-tab="today"]').waitFor();
    const touchPing = pingSeen();
    await idle.page.locator('nav.side').click({ position: { x: 5, y: 5 } });
    check((await touchPing).status() === 200, '손댔는데 서버에 알리지 않았어요');
    await server.command(`clock add ${20 * 60_000}`);
    check((await idleStatus('/pc/api/session')) === 200, '손댄 지 20분인데 서버가 세션을 끝냈어요');
    // 손대지 않고 33분: 브라우저 기억을 지우고 다시 열어도(화면은 손 놓은 시간을 몰라요) 로그인 화면이고, 주소를 직접 쳐도 401이에요.
    await server.command(`clock add ${33 * 60_000}`);
    await idle.page.evaluate(() => localStorage.removeItem('gp.pc.active'));
    await idle.page.reload();
    await idle.page.getByLabel('관리자 비밀번호').waitFor();
    check((await idleStatus('/pc/api/session')) === 401, '서버 시계로 33분 손 놓았는데 세션이 남았어요');
    check((await idleStatus('/pc/api/slips')) === 401, '서버 시계로 33분 손 놓았는데 접수 목록이 열려요');
    await closeChecked(idle.context, idle.page, '관리자 30분');
    // idle_toggle_off_keeps_admin: [설정] ⑨에서 자동 로그아웃을 끄면 31분 손 놓았다가 다시 열어도, 손대도 로그인 그대로예요(사장님 요청).
    const keep = await openPage(browser, errors);
    await keep.page.goto(`${base}/pc`);
    await keep.page.getByRole('button', { name: '관리자' }).click();
    await keep.page.getByLabel('관리자 비밀번호').fill('735190');
    await keep.page.getByRole('button', { name: '로그인' }).click();
    await keep.page.locator('nav.side a.on[data-tab="today"]').waitFor();
    await keep.page.goto(`${base}/pc/#settings`);
    const idleSec = keep.page.locator('section.settings', { has: keep.page.locator('h2', { hasText: '자동 로그아웃' }) });
    const idleBox = idleSec.getByLabel('관리자 화면 자동 로그아웃');
    await idleBox.waitFor();
    check(await idleBox.isChecked(), '처음에 관리자 자동 로그아웃이 꺼져 있어요(켜져 있어야 해요)');
    // [저장]은 서버 답까지 기다려요. 체크 표시는 누르자마자 바뀌어 있어서, 그것만 보고 넘어가면 바쁜 날 저장 전에 다음 걸음으로 가요.
    const saveIdle = async () => {
      const saved = keep.page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/pc/api/settings'));
      await idleSec.getByRole('button', { name: '저장' }).click();
      check((await saved).status() === 200, '자동 로그아웃 저장이 안 됐어요');
    };
    await idleBox.uncheck();
    await saveIdle();
    await keep.page.getByText('저장했어요', { exact: true }).first().waitFor();
    await keep.page.evaluate(() => localStorage.setItem('gp.pc.active', String(Date.now() - 31 * 60 * 1000)));
    await keep.page.reload();
    await keep.page.locator('nav.side').waitFor();
    await idleBox.waitFor();
    check(!(await idleBox.isChecked()), '끈 자동 로그아웃이 다시 열자 켜져 있어요');
    await keep.page.evaluate(() => localStorage.setItem('gp.pc.active', String(Date.now() - 31 * 60 * 1000)));
    await idleSec.locator('h2').click();
    await keep.page.waitForTimeout(300);
    check((await keep.page.locator('nav.side').count()) === 1, '자동 로그아웃을 껐는데 31분 뒤 손대자 로그아웃했어요');
    const keepSession = await keep.page.evaluate(() => fetch('/pc/api/session', { cache: 'no-store' }).then(r => r.status));
    check(keepSession === 200, `자동 로그아웃을 껐는데 세션 답이 ${keepSession}이에요`);
    // 다시 켜 둬요(뒤 걸음이 처음 값을 봐요).
    await idleBox.check();
    await saveIdle();
    await keep.page.waitForFunction(() => {
      const b = document.getElementById('set-idle-logout');
      return b && b.checked;
    });
    // office_idle_off_by_default · office_idle_on_logs_out_after_minutes: 개통실·직원은 처음엔 꺼져 있어 31분 손 놓았다가
    // 열어도 그대로예요. [설정] ⑨에서 켜고 10분으로 고르면 11분 손 놓은 개통실 화면이 열 때 로그아웃돼요(사장님 요청).
    const officeBox = idleSec.getByLabel('개통실·직원 화면 자동 로그아웃');
    const minutesSel = idleSec.getByLabel('손대지 않는 시간');
    check(!(await officeBox.isChecked()), '처음에 개통실·직원 자동 로그아웃이 켜져 있어요(꺼져 있어야 해요)');
    check((await minutesSel.inputValue()) === '30', `처음 자동 로그아웃 시간이 ${await minutesSel.inputValue()}분이에요(30분이어야 해요)`);
    const officeStatus = () => page.evaluate(() => fetch('/pc/api/session', { cache: 'no-store' }).then(r => r.status));
    await page.goto(`${base}/pc/#stock`);
    await page.locator('nav.side').waitFor();
    await page.evaluate(() => localStorage.setItem('gp.pc.active', String(Date.now() - 31 * 60 * 1000)));
    await page.reload();
    await page.locator('nav.side').waitFor();
    await page.locator('nav.side').click({ position: { x: 5, y: 5 } });
    await page.waitForTimeout(300);
    check((await page.locator('nav.side').count()) === 1, '개통실 자동 로그아웃이 꺼져 있는데 31분 뒤 로그아웃했어요');
    check((await officeStatus()) === 200, '개통실 자동 로그아웃이 꺼져 있는데 세션이 끝났어요');
    await officeBox.check();
    await minutesSel.selectOption('10');
    await saveIdle();
    await keep.page.waitForFunction(() => {
      const b = document.getElementById('set-idle-office');
      const m = document.getElementById('set-idle-minutes');
      return b && b.checked && m && m.value === '10';
    });
    await page.evaluate(() => localStorage.setItem('gp.pc.active', String(Date.now() - 11 * 60 * 1000)));
    await page.reload();
    await page.getByRole('button', { name: '로그인' }).waitFor();
    check((await officeStatus()) === 401, '개통실 자동 로그아웃(10분)을 켰는데 11분 뒤 열어도 세션이 남았어요');
    check2((await idleNote(page)) === IDLE_NOTE, `개통실 자동 로그아웃 뒤 로그인 화면의 까닭 글이 '${await idleNote(page)}'예요`);
    // 점검 UX-10 · 2차 점검 MFLOWADMIN-3 · MSEC-6: 로그인에 성공했던 이름이 채워져 있고, 커서는 그 이름을 모두 골라 둔 이름 칸이에요
    // (같이 쓰는 PC에서 다음 사람이 바로 자기 이름을 쳐서 바꿔요). 비밀번호는 어디에도 기억하지 않아요.
    check((await page.locator('#login-name').inputValue()) === '박시험', `다시 연 로그인 화면의 이름 칸이 '${await page.locator('#login-name').inputValue()}'예요`);
    check2(await page.evaluate(() => {
      const el = document.activeElement;
      return !!el && el.id === 'login-name' && el.selectionStart === 0 && el.selectionEnd === el.value.length;
    }), '이름이 채워진 로그인 화면의 커서가 이름 전체를 골라 둔 이름 칸이 아니에요');
    await page.keyboard.type('다른사람');
    check2((await page.locator('#login-name').inputValue()) === '다른사람', `채워진 이름 위에 바로 친 이름 칸이 '${await page.locator('#login-name').inputValue()}'예요`);
    check(await page.evaluate(() => !Object.keys(localStorage).some(k => String(localStorage.getItem(k)).includes('735190'))), '비밀번호를 브라우저에 기억했어요');
    // 처음 값으로 되돌리고(뒤 걸음이 처음 값을 봐요) 개통실은 다시 로그인해요(이 브라우저는 승인돼 있어요).
    await officeBox.uncheck();
    await minutesSel.selectOption('30');
    await saveIdle();
    await keep.page.waitForFunction(() => {
      const b = document.getElementById('set-idle-office');
      const m = document.getElementById('set-idle-minutes');
      return b && !b.checked && m && m.value === '30';
    });
    // 3차 점검 A3-auth-3 · A7-logout-2: 예전 습관대로 바로 친 6자리는 골라 둔 이름 칸에 들어가요. Enter를 눌러도 보내지
    // 않고 기억한 이름을 골라 둔 이름 칸으로 돌아가요(비밀번호 칸으로 가면 같이 쓰는 PC의 다음 사람이 앞사람 이름으로
    // 보내요). 이름 뒤에 붙은 6자리('박시험123456')도 같아요. 숫자가 든 이름은 서버에도 틀림 줄에도 가지 않아요.
    await page.getByRole('button', { name: '개통실' }).click();
    let digitsSent = 0;
    const countLogin = r => {
      if (r.method() === 'POST' && r.url().endsWith('/pc/api/login')) digitsSent += 1;
    };
    const nameSelected = () => page.evaluate(() => {
      const el = document.activeElement;
      return !!el && el.id === 'login-name' && el.selectionStart === 0 && el.selectionEnd === el.value.length;
    });
    page.on('request', countLogin);
    await page.keyboard.type('123456');
    await page.keyboard.press('Enter');
    await page.getByText('이름 칸에 숫자가 들어갔어요').waitFor();
    check2((await page.locator('#login-name').inputValue()) === '박시험', `숫자를 친 뒤 이름 칸이 '${await page.locator('#login-name').inputValue()}'예요`);
    check2(await nameSelected(), '숫자를 친 뒤 커서가 이름을 골라 둔 이름 칸이 아니에요');
    check2((await page.locator('.login-message').textContent()).includes('같은 사람이면 Tab'), '숫자를 친 뒤 이름을 확인하라는 말이 없어요');
    await page.keyboard.press('End');
    await page.keyboard.type('123456');
    check2((await page.locator('#login-name').inputValue()) === '박시험123456', `이름 뒤에 친 숫자가 '${await page.locator('#login-name').inputValue()}'예요`);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('login-name').value === '박시험');
    check2(await nameSelected(), '이름 뒤에 숫자를 친 뒤 커서가 이름을 골라 둔 이름 칸이 아니에요');
    page.off('request', countLogin);
    check2(digitsSent === 0, `이름 칸의 숫자로 로그인을 ${digitsSent}번 보냈어요`);
    // 다시 그린 로그인 화면에서 이름을 바로 치고 Tab으로 비밀번호 칸에 가서 Enter: 보낸 이름은 새로 친 이름이에요.
    await page.getByRole('button', { name: '개통실' }).click();
    const loginSent = page.waitForRequest(r => r.method() === 'POST' && r.url().endsWith('/pc/api/login'));
    await page.keyboard.type('박시험');
    await page.keyboard.press('Tab');
    await page.keyboard.type('735190');
    await page.keyboard.press('Enter');
    const sentName = JSON.parse((await loginSent).postData() || '{}').name;
    check2(sentName === '박시험', `채워진 이름 위에 친 이름이 아니라 '${sentName}'(으)로 로그인을 보냈어요`);
    if (sentName !== '박시험') {
      await page.getByLabel('이름').fill('박시험');
      await page.getByLabel('비밀번호(6자리)').fill('735190');
      await page.getByRole('button', { name: '로그인' }).click();
    }
    await page.locator('nav.side').waitFor();
    // hide_recents_toggle_reaches_hello: [설정] ⑩ 폰 앱 화면 가리기는 처음 꺼짐이고, 켜고 저장하면 폰이 읽는 hello에 나와요.
    const hello = () => keep.page.evaluate(() => fetch('/api/v1/hello', { cache: 'no-store' }).then(r => r.json()).then(j => j.hide_recents));
    const hideBox = keep.page.getByLabel('최근 앱 목록에서 화면 가리기');
    check(!(await hideBox.isChecked()), '처음에 폰 앱 화면 가리기가 켜져 있어요');
    check((await hello()) === false, '처음 hello의 hide_recents가 거짓이 아니에요');
    const hideSec = keep.page.locator('section.settings', { has: keep.page.locator('h2', { hasText: '폰 앱 화면 가리기' }) });
    await hideBox.check();
    await hideSec.getByRole('button', { name: '저장' }).click();
    // 체크 표시는 누르자마자 바뀌어 있어서 그것만 보면 저장 전에 hello를 읽어요. 끄는 쪽처럼 hello가 바뀔 때까지 기다려요.
    await keep.page.waitForFunction(async () => (await fetch('/api/v1/hello', { cache: 'no-store' }).then(r => r.json())).hide_recents === true);
    await hideBox.uncheck();
    await hideSec.getByRole('button', { name: '저장' }).click();
    await keep.page.waitForFunction(async () => (await fetch('/api/v1/hello', { cache: 'no-store' }).then(r => r.json())).hide_recents === false);
    // min_version_asks_first(실무자 점검 ADMIN-7): 꼴이 틀리면 저장하지 않고 까닭을 알려요. 폰이 막히게 올리면 먼저 묻고,
    // [아니요]면 그대로예요. 칸 아래에 지금 폰들의 앱 판이 보여요.
    const settingsNow = () => keep.page.evaluate(() => fetch('/pc/api/settings', { cache: 'no-store' }).then(r => r.json()));
    const verSec = keep.page.locator('section.settings', { has: keep.page.locator('h2', { hasText: '최소 앱 버전' }) });
    const verBox = keep.page.locator('#set-min-version');
    const verSaved = (await settingsNow()).min_app_version;
    check((await verBox.inputValue()) === verSaved, '최소 앱 버전 칸이 저장된 값이 아니에요');
    const verLine = (await keep.page.locator('#set-app-versions').textContent()) || '';
    check(/^지금 폰 앱 판: .*[0-9]+대/.test(verLine), `폰 앱 판 줄이 '${verLine}'예요`);
    await verBox.fill('0.73');
    await verSec.getByRole('button', { name: '저장' }).click();
    await keep.page.getByText('숫자.숫자.숫자로 적어 주세요(예: 0.7.3)', { exact: true }).waitFor();
    check((await settingsNow()).min_app_version === verSaved, '꼴이 틀린 최소 앱 버전이 저장됐어요');
    await verBox.fill('9.0.0');
    await verSec.getByRole('button', { name: '저장' }).click();
    const askVer = keep.page.locator('dialog.ask', { hasText: '최소 앱 버전을 9.0.0(으)로' });
    await askVer.waitFor();
    check(((await askVer.textContent()) || '').includes('저장할까요?'), '최소 앱 버전을 올리기 전에 묻는 글이 이상해요');
    await askVer.getByRole('button', { name: '아니요', exact: true }).click();
    await askVer.waitFor({ state: 'detached' });
    check((await settingsNow()).min_app_version === verSaved, '[아니요]인데 최소 앱 버전이 바뀌었어요');
    await verBox.fill(verSaved);
    // roster_refresh_button(실무자 점검 DOOR-3) · office_gone_name_dropped(ADMIN-6): 출퇴근에 막 넣은 사람·매장은
    // [명단 새로 받기] 전에는 안 보이고, 누르면 ①과 ⑤에 바로 나와요. 명단에 없는 개통실 사람은 못 누르는 흐린 줄이고,
    // [저장]하면 그 이름만 빠져요(전에는 저장이 통째로 막혔어요). 시험 세상의 명단 사본(seed slips_demo)에는 박시험이 없어요.
    const officeSec = keep.page.locator('section.settings', { has: keep.page.locator('h2', { hasText: '개통실 사람' }) });
    const aliasSec = keep.page.locator('section.settings', { has: keep.page.locator('h2', { hasText: '매장 짝' }) });
    const officeRow = name => officeSec.locator('ul.checks li', { hasText: name });
    const goneNote = '명단에 없음 · 저장하면 개통실에서 빠져요';
    await officeSec.getByRole('button', { name: '명단 새로 받기' }).waitFor();
    check(((await officeRow('박시험').textContent()) || '').includes(goneNote), '명단 사본에 없는 개통실 사람 줄에 안내가 없어요');
    check(await officeRow('박시험').getByRole('checkbox').isDisabled(), '명단에 없는 개통실 사람의 체크 칸이 눌려요');
    await server.command('door person 새사람 135791 새매장');
    await server.command('door person 다른사람 246802 새매장');
    check((await officeRow('새사람').count()) === 0, '[명단 새로 받기] 전인데 새 사람이 보여요');
    check((await aliasSec.locator('tr', { hasText: '새매장' }).count()) === 0, '[명단 새로 받기] 전인데 새 매장이 보여요');
    await aliasSec.getByRole('button', { name: '명단 새로 받기' }).click();
    // 3차 점검 A5-setup-1: 받은 뒤 글에 끊은 로그인 수가 같이 나와요(0이면 이미 끊겼거나 퇴사 예정은 다음 날 끊긴다고 해요).
    // 4차 점검 B6-roster-1: 그 글은 4초 토스트가 사라진 뒤에도 다시 그린 ① · ⑤ 칸의 [명단 새로 받기] 옆 흐린 글에 남아요.
    const cutText = /명단을 새로 받았어요\. (이번에 새로 끊은 로그인은 없어요\(이미 끊겼거나, 퇴사 예정인 사람은 마지막 근무일 다음 날 끊겨요\)|명단에서 빠졌거나 비밀번호가 바뀐 사람의 로그인 [0-9]+개를 끊었어요)/;
    await officeSec.locator('.roster-bar', { hasText: cutText }).waitFor();
    await officeRow('새사람').waitFor();
    await aliasSec.locator('tr', { hasText: '새매장' }).getByText('짝 없음', { exact: true }).waitFor();
    await keep.page.waitForTimeout(5_000);
    for (const sec of [officeSec, aliasSec]) {
      const bar = (await sec.locator('.roster-bar').textContent()) || '';
      check(/출퇴근 명단 받은 때 [0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}/.test(bar), `명단 받은 때 줄이 '${bar}'예요`);
      check(cutText.test(bar), `토스트가 사라진 뒤 [명단 새로 받기] 옆에 끊은 로그인 수가 없어요('${bar}')`);
    }
    const backBox = officeRow('박시험').getByRole('checkbox');
    check((await backBox.isChecked()) && !(await backBox.isDisabled()), '명단을 새로 받았는데 박시험이 아직 명단에 없는 줄이에요');
    // unsaved_checks_survive_roster_refresh(새 눈 점검 DOOR-3): ①에서 체크만 하고(풀기만 하고) 아직 [저장]하지 않았는데
    // [명단 새로 받기]를 눌러도(①의 단추든 ⑤의 단추든) 그 체크가 그대로예요. 저장되지는 않아요.
    const officeRedrawn = async press => {
      await officeSec.locator('ul.checks').evaluate(e => { e.__gp_old = true; });
      await press();
      await keep.page.waitForFunction(() => {
        const h2 = [...document.querySelectorAll('section.settings h2')].find(x => x.textContent.includes('개통실 사람'));
        const ul = h2 && h2.parentElement.querySelector('ul.checks');
        return !!ul && ul.__gp_old !== true;
      });
    };
    const newBox = officeRow('새사람').getByRole('checkbox');
    await newBox.check();
    await backBox.uncheck();
    await officeRedrawn(() => aliasSec.getByRole('button', { name: '명단 새로 받기' }).click());
    check(await newBox.isChecked(), '⑤의 [명단 새로 받기]를 눌렀더니 ①에서 체크만 해 둔 것이 풀렸어요');
    check(!(await backBox.isChecked()), '⑤의 [명단 새로 받기]를 눌렀더니 ①에서 풀어 둔 체크가 되돌아왔어요');
    await backBox.check();
    await officeRedrawn(() => officeSec.getByRole('button', { name: '명단 새로 받기' }).click());
    check((await newBox.isChecked()) && (await backBox.isChecked()), '①의 [명단 새로 받기]를 눌렀더니 저장하지 않은 체크가 풀렸어요');
    // roster_fail_keeps_ticks(설치 전 점검 PCADMIN-5): 받기에 실패하면 다시 그리지 않아요. 서버를 아예 읽지 못해도(명단 · 설정까지 실패)
    // 체크와 [저장]이 그대로예요(전에는 ①이 오류 한 줄로 바뀌고 떠날 때 묻지도 않았어요).
    const down = ['roster/refresh', 'roster', 'settings'].map(x => `**/pc/api/${x}`);
    for (const url of down) {
      await keep.page.route(url, r => r.fulfill({
        status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'attendance_down', message: '지어낸 명단 실패예요' } }),
      }));
    }
    await officeSec.locator('ul.checks').evaluate(e => { e.__gp_old = true; });
    await Promise.all([
      keep.page.getByText('지어낸 명단 실패예요', { exact: true }).first().waitFor(),
      officeSec.getByRole('button', { name: '명단 새로 받기' }).click(),
    ]);
    // roster_fail_note_stays(5차 점검 G2-3): 받기에 실패하면 아무 로그인도 끊지 못해요. 토스트가 사라져도 ① · ⑤의 [명단 새로 받기]
    // 옆에 못 받아 끊지 못했다는 글이 남고(지난 결과 글은 지워요), 다음에 받으면 그 결과로 덮어써요.
    const failNote = '명단을 받지 못해 로그인을 끊지 못했어요: 지어낸 명단 실패예요';
    for (const sec of [officeSec, aliasSec]) {
      await sec.locator('.roster-bar', { hasText: failNote }).waitFor();
      const bar = (await sec.locator('.roster-bar').textContent()) || '';
      check(!cutText.test(bar) && /출퇴근 명단 받은 때/.test(bar), `명단 받기에 실패했는데 [명단 새로 받기] 옆 글이 '${bar}'예요`);
      check(await sec.getByRole('button', { name: '명단 새로 받기' }).isEnabled(), '명단 받기에 실패한 뒤 [명단 새로 받기]를 다시 누를 수 없어요');
    }
    check(await officeSec.locator('ul.checks').evaluate(e => e.__gp_old === true), '명단 받기에 실패했는데 ①을 다시 그렸어요');
    check(await newBox.isChecked(), '명단 받기에 실패했는데 ①에서 체크만 해 둔 것이 풀렸어요');
    check(await officeSec.getByRole('button', { name: '저장' }).isVisible(), '명단 받기에 실패했는데 ①의 [저장]이 사라졌어요');
    for (const url of down) await keep.page.unroute(url);
    check(JSON.stringify((await settingsNow()).office_names) === JSON.stringify(['박시험']), '저장하지 않은 체크가 저장됐어요');
    // office_save_keeps_other_pc(설치 전 점검 PCADMIN-8): ①을 연 뒤 다른 PC가 개통실에 넣은 사람은 여기서 저장해도 빠지지 않아요.
    const officePut = names => keep.page.evaluate(n => fetch('/pc/api/settings', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ office_names: n }),
    }).then(r => r.text().then(() => r.status)), names);
    check((await officePut(['박시험', '다른사람'])) === 200, '시험 준비: 다른 PC의 개통실 사람 저장이 실패했어요');
    await officeRedrawn(() => officeSec.getByRole('button', { name: '저장' }).click());
    const officeBoth = (await settingsNow()).office_names;
    check(['박시험', '다른사람', '새사람'].every(n => officeBoth.includes(n)) && officeBoth.length === 3,
      `다른 PC가 넣은 사람이 빠졌거나 여기서 넣은 사람이 저장되지 않았어요(${officeBoth.join(', ')})`);
    check(await officeRow('다른사람').getByRole('checkbox').isChecked(), '다른 PC가 넣은 사람이 저장 뒤 다시 그린 ①에 체크되지 않았어요');
    check((await officePut(['박시험', '새사람'])) === 200, '시험 정리: 개통실 사람을 되돌리지 못했어요');
    await server.command('door remove 다른사람');
    await server.command('door remove 새사람');
    await officeSec.getByRole('button', { name: '명단 새로 받기' }).click();
    await officeRow('새사람').getByText(goneNote).waitFor();
    {
      const bar = (await officeSec.locator('.roster-bar').textContent()) || '';
      check(cutText.test(bar) && !bar.includes('받지 못해'), `다시 받았는데 [명단 새로 받기] 옆 글이 '${bar}'예요`);
    }
    const goneBox = officeRow('새사람').getByRole('checkbox');
    check((await goneBox.isDisabled()) && !(await goneBox.isChecked()), '명단에서 빠진 개통실 사람의 체크 칸이 눌려요');
    await aliasSec.locator('tr', { hasText: '새매장' }).waitFor({ state: 'detached' });
    await officeSec.getByRole('button', { name: '저장' }).click();
    await keep.page.getByText('저장했어요. 명단에 없는 새사람은(는) 개통실에서 뺐어요', { exact: true }).waitFor();
    check(JSON.stringify((await settingsNow()).office_names) === JSON.stringify(['박시험']), '명단에 없는 이름만 빠지지 않았어요');
    await officeRow('새사람').waitFor({ state: 'detached' });
    // share_asks_first(실무자 점검 ADMIN-10): [공용 폰으로]는 되돌리는 단추가 없어서 먼저 물어요. [아니요]면 그대로예요.
    {
      const devicesNow = () => keep.page.evaluate(() => fetch('/pc/api/devices', { cache: 'no-store' }).then(r => r.json()).then(j => j.devices));
      const devSec = keep.page.locator('section.settings', { has: keep.page.locator('h2', { hasText: '폰 · 브라우저' }) });
      const shareBtn = devSec.getByRole('button', { name: '공용 폰으로', exact: true }).first();
      await shareBtn.waitFor();
      const sharedBefore = (await devicesNow()).filter(d => d.shared).length;
      await shareBtn.click();
      const askShare = keep.page.locator('dialog.ask', { hasText: '공용 폰으로 바꾸면' });
      await askShare.waitFor();
      const shareText = (await askShare.textContent()) || '';
      check(shareText.includes('이름 없이 열리고 접수와 단가표 칸을 쓸 수 없어요') && shareText.includes('되돌리려면 [해제]한 뒤 그 폰에서 다시 로그인해야 해요. 바꿀까요?'),
        `[공용 폰으로] 묻는 글이 '${shareText}'예요`);
      await askShare.getByRole('button', { name: '아니요', exact: true }).click();
      await askShare.waitFor({ state: 'detached' });
      await keep.page.waitForTimeout(200);
      check((await devicesNow()).filter(d => d.shared).length === sharedBefore, '[아니요]인데 공용 폰으로 바뀌었어요');
    }
    // place_off_asks_when_paired(실무자 점검 ADMIN-12): 매장 짝으로 쓰는 위치의 '쓰기'를 끄면 그 매장 이름을 말하며 먼저 묻고,
    // [아니요]면 그대로예요. 위치를 저장하면 ⑤ 매장 짝도 다시 그려요.
    {
      const pairsNow = () => keep.page.evaluate(() => fetch('/pc/api/place-aliases', { cache: 'no-store' }).then(r => r.json()).then(j => j.aliases));
      const placesNow = () => keep.page.evaluate(() => fetch('/pc/api/places', { cache: 'no-store' }).then(r => r.json()).then(j => j.places));
      const pair = (await pairsNow())[0];
      check(pair !== undefined, '시험 준비: 매장 짝이 하나도 없어요');
      const paired = (await placesNow()).find(p => p.place_id === pair.place_id);
      check(paired !== undefined && paired.active === true, '시험 준비: 짝인 위치가 쓰는 위치가 아니에요');
      const placeSec = keep.page.locator('section.settings', { has: keep.page.locator('h2', { hasText: '④ 위치' }) });
      const pRow = placeSec.locator(`tr[data-place="${pair.place_id}"]`);
      // place_save_double_click_asks_once(설치 전 점검 HANDOFFICE-6): 묻기 전에 짝을 읽는 동안 [저장]을 두 번 눌러도 묻는 창은 하나예요.
      await keep.page.route('**/pc/api/place-aliases', async r => {
        await new Promise(done => setTimeout(done, 500));
        await r.continue();
      });
      await pRow.getByRole('checkbox').uncheck();
      await pRow.getByRole('button', { name: '저장' }).dblclick();
      const askOff = keep.page.locator('dialog.ask', { hasText: '쓰기를 끄면' });
      await askOff.first().waitFor();
      await keep.page.waitForTimeout(700);
      check((await askOff.count()) === 1, `위치 [저장]을 두 번 누르니 같은 물음 창이 ${await askOff.count()}개예요`);
      await keep.page.unroute('**/pc/api/place-aliases');
      const offText = (await askOff.textContent()) || '';
      check(offText.includes(`'${paired.name}' 위치는 출퇴근 매장 `) && offText.includes(pair.store) && offText.includes('끌까요?'),
        `위치 쓰기를 끌 때 묻는 글이 '${offText}'예요`);
      await askOff.getByRole('button', { name: '아니요', exact: true }).click();
      await askOff.waitFor({ state: 'detached' });
      await keep.page.waitForTimeout(200);
      check((await placesNow()).find(p => p.place_id === pair.place_id).active === true, "[아니요]인데 위치 '쓰기'가 꺼졌어요");
      await pRow.getByRole('checkbox').check();
      // 순서만 바꿔 저장하면 묻지 않고, ⑤ 매장 짝을 다시 그려요. 순서는 바로 되돌려요.
      await aliasSec.locator('table').evaluate(e => { e.__gp_old = true; });
      const sortBox = pRow.locator('input.money');
      await sortBox.fill(String(paired.sort + 1));
      await pRow.getByRole('button', { name: '저장' }).click();
      await keep.page.waitForFunction(async ([id, n]) => {
        const j = await fetch('/pc/api/places', { cache: 'no-store' }).then(r => r.json());
        return j.places.some(p => p.place_id === id && p.sort === n);
      }, [pair.place_id, paired.sort + 1]);
      check((await keep.page.locator('dialog[open]').count()) === 0, "'쓰기'를 끄지 않았는데 물어요");
      await keep.page.waitForFunction(() => {
        const sec = [...document.querySelectorAll('section.settings')].find(x => x.querySelector('h2').textContent.includes('매장 짝'));
        const t = sec && sec.querySelector('table');
        return t !== null && t !== undefined && t.__gp_old !== true;
      });
      await pRow.locator('input.money').fill(String(paired.sort));
      await pRow.getByRole('button', { name: '저장' }).click();
      await keep.page.waitForFunction(async ([id, n]) => {
        const j = await fetch('/pc/api/places', { cache: 'no-store' }).then(r => r.json());
        return j.places.some(p => p.place_id === id && p.sort === n);
      }, [pair.place_id, paired.sort]);
      // pair_change_asks_first(설치 전 점검 NEWEYE-5): ⑤에서 [짝 지우기]를 누르거나 있던 짝을 다른 위치로 바꾸면 그 매장 이름을 말하며
      // 먼저 물어요. [아니요]면 보내지 않고 고르개도 있던 위치로 돌아가요.
      const pairRow = aliasSec.locator('tr', { has: keep.page.locator('td', { hasText: new RegExp(`^${pair.store}$`) }) });
      const pairSel = pairRow.locator('select');
      let pairPuts = 0;
      const onPairPut = r => { if (r.method() === 'PUT' && new URL(r.url()).pathname === '/pc/api/place-aliases') pairPuts += 1; };
      keep.page.on('request', onPairPut);
      for (const [press, says] of [
        [() => pairRow.getByRole('button', { name: '짝 지우기', exact: true }).click(), '의 짝을 지우면'],
        [async () => pairSel.selectOption(await pairSel.evaluate(s => [...s.options].map(o => o.value).find(v => v && v !== s.value))), '(으)로 바꾸면'],
      ]) {
        await press();
        const askPair = keep.page.locator('dialog.ask', { hasText: says });
        await askPair.waitFor();
        const pairText = (await askPair.textContent()) || '';
        check(pairText.includes(`출퇴근 매장 '${pair.store}'의 짝을`), `매장 짝을 바꾸기 전에 묻는 글이 '${pairText}'예요`);
        await askPair.getByRole('button', { name: '아니요', exact: true }).click();
        await askPair.waitFor({ state: 'detached' });
        await keep.page.waitForTimeout(200);
        check(pairPuts === 0, '[아니요]인데 매장 짝을 바꿨어요');
        check((await pairSel.inputValue()) === String(pair.place_id), '[아니요] 뒤 매장 짝 고르개가 있던 위치로 돌아오지 않았어요');
      }
      keep.page.off('request', onPairPut);
      check((await pairsNow()).some(a => a.store === pair.store && a.place_id === pair.place_id), '[아니요]인데 매장 짝이 바뀌었어요');
    }
    await closeChecked(keep.context, keep.page, '자동 로그아웃 끄기');

    step = '19. 폰클 가져오기(관리자): 미리 보기 · 위치 고르기 · 들여오기 · 재고 늘어남 · 되돌리기 · 대량입고 파일';
    {
      const pk = await openPage(browser, errors);
      const pp = pk.page;
      await pp.goto(`${base}/pc`);
      await pp.getByRole('button', { name: '관리자' }).click();
      await pp.getByLabel('관리자 비밀번호').fill('735190');
      await pp.getByRole('button', { name: '로그인' }).click();
      await pp.locator('nav.side a.on[data-tab="today"]').waitFor();
      const stockTotal = () => pp.evaluate(() =>
        fetch('/pc/api/stock', { cache: 'no-store' }).then(r => r.json()).then(j => j.totals.total));
      const before = await stockTotal();
      await pp.getByRole('link', { name: '폰클 가져오기', exact: true }).click();
      await pp.getByText('아직 들여온 적이 없어요', { exact: true }).waitFor();
      // 다산(위치 이름과 같음) 두 대 · 모르는 출고처 한 대 · 번호가 틀린 한 대(5번 줄).
      const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gp-pk-')), 'pk-test.xlsx');
      fs.writeFileSync(file, pkXlsx([
        pkRow('7700001', '다산', '2026-12-01'), pkRow('7700002', '다산', '2026-12-01'),
        pkRow('7700003', '가상매장', '2026-12-01'), pkRow('12345', '다산', '2026-12-01'),
      ]));
      await pp.locator('#pk-file').setInputFiles(file);
      const commitBtn = pp.locator('#pk-commit');
      await commitBtn.waitFor();
      check(await commitBtn.isDisabled(), '위치를 다 고르기 전에 [들여오기]가 눌려요');
      await pp.getByText('위치를 다 골라야 들여올 수 있어요', { exact: true }).waitFor();
      await pp.locator('table.pk-stores tbody tr', { hasText: '가상매장' }).waitFor();
      await pp.locator('.pk-bad-rows summary').click();
      await pp.getByText('5번 줄: 번호 모양이 맞지 않아요', { exact: true }).waitFor();
      // 위치를 고르다 터널이 502를 한 번 줘도(서버의 오류 글이 없는 답) 고른 위치가 남고, [다시 해 보기]로 이어서 해요(최종 점검 HANDOFFICE-5).
      await pp.route('**/pc/api/pk-import/preview',
        route => route.fulfill({ status: 502, contentType: 'text/html', body: '<p>502 Bad Gateway</p>' }), { times: 1 });
      await pp.locator('#pk-store-0').selectOption({ label: '창동' });
      const retry = pp.locator('#pk-msg').getByRole('button', { name: '다시 해 보기', exact: true });
      await retry.waitFor();
      check((await pp.locator('#pk-store-0').evaluate(e => e.selectedOptions[0].textContent)) === '창동', '502 답 한 번에 고른 위치가 사라졌어요');
      await retry.click();
      await pp.waitForFunction(() => {
        const b = document.getElementById('pk-commit');
        return b !== null && !b.disabled;
      });
      const head = await pp.locator('#pk-preview .pk-big').innerText();
      check(head === '들어갈 폰 3대 · 묶음 2개 · 건너뜀 1대', `미리 보기 큰 숫자가 달라요(${head})`);
      await shot(pp, 'pk-preview');
      await shot(pp, 'pk-preview-390', 390);
      await pp.locator('#pk-commit').click();
      const ask = pp.locator('dialog[open]');
      await ask.getByText('폰 3대를 들여올까요? 되돌리기는 이 폰들에 아직 아무 일이 없을 때만 돼요', { exact: true }).waitFor();
      await ask.getByRole('button', { name: '예' }).click();
      await pp.locator('#pk-msg', { hasText: '들여왔어요: 폰 3대 · 묶음 2개' }).waitFor();
      const after = await stockTotal();
      check(after === before + 3, `들여온 뒤 재고가 ${before} → ${after}예요(3대 늘어야 해요)`);
      const importRow = pp.locator('table.pk-imports tbody tr').first();
      await importRow.getByText('들어감', { exact: true }).waitFor();
      // 같은 파일을 또 고르면 모두 '이미 있는 폰'이고 [들여오기]가 안 눌려요.
      await pp.locator('#pk-file').setInputFiles(file);
      await pp.locator('table.pk-skips tr', { hasText: '이미 있는 폰' }).getByText('3대', { exact: true }).waitFor();
      check(await pp.locator('#pk-commit').isDisabled(), '같은 파일을 또 들여올 수 있어요');
      // 되돌리기: 폰과 묶음이 반려로 바뀌고 재고가 처음대로예요.
      await importRow.getByRole('button', { name: '되돌리기', exact: true }).click();
      await ask.getByText('이 들여오기(폰 3대)를 되돌릴까요? 폰과 묶음이 반려로 바뀌어요', { exact: true }).waitFor();
      await ask.getByRole('button', { name: '예' }).click();
      await pp.locator('table.pk-imports tbody tr').first().getByText(/^되돌림 /).waitFor();
      check((await pp.locator('table.pk-imports tbody tr').first().getByRole('button', { name: '되돌리기' }).count()) === 0,
        '되돌린 들여오기에 [되돌리기]가 또 있어요');
      const undone = await stockTotal();
      check(undone === before, `되돌린 뒤 재고가 ${undone}예요(${before}이어야 해요)`);
      check((await pp.locator('#app .error').count()) === 0, '[폰클 가져오기]에 오류 글이 보여요');

      // 묶음 보기 [대량입고 파일]: 폰클 입고표준폼 xlsx를 내려받아요(설계 4-3).
      await pp.evaluate(id => { location.hash = `#batch/${id}`; }, batchId);
      const fileBtn = pp.locator('.pk-row').getByRole('button', { name: '대량입고 파일', exact: true });
      await fileBtn.waitFor();
      const [dl] = await Promise.all([pp.waitForEvent('download'), fileBtn.click()]);
      check(/^pk-\d{8}-\d{4}\.xlsx$/.test(dl.suggestedFilename()), `대량입고 파일 이름이 달라요(${dl.suggestedFilename()})`);
      const got = fs.readFileSync(await dl.path());
      check(got[0] === 0x50 && got[1] === 0x4b, '대량입고 파일이 xlsx(zip)가 아니에요');
      await pp.locator('.toast', { hasText: '대량입고 파일을 받았어요' }).waitFor();
      // 폰클 넣음 표시를 지우면 '폰클 안 넣음만' 목록에 [이 목록 대량입고 파일] → [이 목록 모두 폰클에 넣었어요].
      await pp.locator('.pk-row').getByRole('button', { name: '표시 지우기', exact: true }).click();
      await ask.getByRole('button', { name: '예' }).click();
      await pp.locator('.pk-row').getByRole('button', { name: '폰클에 넣었어요', exact: true }).waitFor();
      await pp.evaluate(() => { location.hash = '#confirmed'; });
      await pp.locator('#lf-pk').check();
      const listFile = pp.locator('#lf-pk-file');
      await listFile.waitFor();
      check(!(await pp.locator('#lf-pk-done').isVisible()), '파일을 받기 전에 [이 목록 모두 폰클에 넣었어요]가 보여요');
      const [dl2] = await Promise.all([pp.waitForEvent('download'), listFile.click()]);
      const got2 = fs.readFileSync(await dl2.path());
      check(got2[0] === 0x50 && got2[1] === 0x4b, '목록 대량입고 파일이 xlsx(zip)가 아니에요');
      const doneBtn = pp.locator('#lf-pk-done');
      await doneBtn.waitFor({ state: 'visible' });
      check((await doneBtn.innerText()) === '이 목록 모두 폰클에 넣었어요', `받은 뒤 단추 글이 달라요(${await doneBtn.innerText()})`);
      await shot(pp, 'pk-list');
      // 파일을 받은 뒤 다른 PC가 묶음 하나를 더 확인해요. 그 묶음은 받은 파일에 없어서 넣음으로 표시하면 안 돼요(최종 점검 SRVOFFICE-1 · PCSTOCK-5).
      const listRows = pp.locator('table.list tbody tr');
      const had = await listRows.count();
      const added = await pp.evaluate(async () => {
        const call = async (method, p, body) => {
          const r = await fetch(`/pc/api${p}`, {
            method, cache: 'no-store', ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
          });
          if (!r.ok) throw new Error(`${method} ${p.split('/')[1]} ${r.status}`);
          return r.json();
        };
        const list = await call('GET', '/batches?state=pending');
        const b = await call('GET', `/batches/${list.batches[0].batch_id}`);
        const sup = (await call('GET', '/suppliers')).suppliers.find(x => x.active);
        const name = (await call('GET', '/models?q=SM-A175N')).model_names[0];
        await call('PATCH', `/batches/${b.batch_id}`, { supplier_id: sup.supplier_id });
        for (const u of b.units) {
          await call('POST', `/units/${u.unit_id}/model`, { model_id: name.colours[0].model_id, rebind: false });
          await call('PATCH', `/units/${u.unit_id}`, { carrier: 'SKT' });
        }
        await call('POST', `/batches/${b.batch_id}/confirm`, {});
        return b.batch_id;
      });
      await pp.locator('.list-filter').getByRole('button', { name: '최근 2주', exact: true }).click();
      await listRows.nth(had).waitFor();
      await doneBtn.waitFor({ state: 'visible' });
      check((await doneBtn.innerText()) === `받은 파일의 ${had}묶음 폰클에 넣었어요`, `목록이 늘어난 뒤 단추 글이 달라요(${await doneBtn.innerText()})`);
      await pp.locator('.pk-list-row').getByText('나머지 1묶음은 받은 파일에 없어요', { exact: true }).waitFor();
      await doneBtn.click();
      await ask.getByText(`${had}묶음 모두 폰클에 넣었다고 표시할까요?`, { exact: true }).waitFor();
      await ask.getByRole('button', { name: '예' }).click();
      await pp.waitForFunction(() => document.querySelectorAll('table.list tbody tr').length === 1);
      check((await listRows.first().locator('a.row-link').getAttribute('href')) === `#batch/${added}`
        && (await listRows.first().locator('td').last().innerText()) === '안 넣음', '받은 파일에 없던 묶음까지 폰클 넣음으로 표시했어요');
      check(!(await doneBtn.isVisible()), '받은 파일의 묶음을 다 표시한 뒤에도 넣음 단추가 있어요');
      // 남은 묶음도 파일을 받으면 목록 모두를 표시해요.
      await Promise.all([pp.waitForEvent('download'), listFile.click()]);
      await doneBtn.waitFor({ state: 'visible' });
      check((await doneBtn.innerText()) === '이 목록 모두 폰클에 넣었어요', `다시 받은 뒤 단추 글이 달라요(${await doneBtn.innerText()})`);
      await doneBtn.click();
      await ask.getByText('1묶음 모두 폰클에 넣었다고 표시할까요?', { exact: true }).waitFor();
      // 표시하는 사이 조건을 바꾸면 목록을 두 번 읽어요. 먼저 물은 답이 더 늦게 와도 조건 줄은 하나예요(설치 전 점검 SEAMPC-4: 두 벌씩 떴어요).
      let markNow;
      const markGate = new Promise(resolve => { markNow = resolve; });
      const onMark = async route => {
        await markGate;
        await route.continue();
      };
      let firstNow;
      const firstGate = new Promise(resolve => { firstNow = resolve; });
      let reads = 0;
      const onRead = async route => {
        reads += 1;
        if (reads === 1) await firstGate;
        await route.continue();
      };
      const listPath = /\/pc\/api\/batches\?state=confirmed/;
      await pp.route('**/pc/api/batches/*/pk-done', onMark);
      await pp.route(listPath, onRead);
      await ask.getByRole('button', { name: '예' }).click();
      await pp.locator('#lf-supplier').selectOption({ index: 1 });
      markNow();
      await pp.getByText('고른 조건에 맞는 묶음이 없어요', { exact: true }).waitFor();
      await Promise.all([pp.waitForResponse(listPath), firstNow()]);
      await pp.waitForTimeout(300);
      check((await pp.locator('.list-filter').count()) === 1, '표시하는 사이 조건을 바꾸자 조건 줄이 두 벌 떴어요');
      await pp.unroute(listPath, onRead);
      await pp.unroute('**/pc/api/batches/*/pk-done', onMark);
      check((await pp.locator('#app .error').count()) === 0, '대량입고 파일 뒤 오류 글이 보여요');
      // 들여온 폰을 한 대라도 썼으면 [되돌리기] 대신 까닭이 보여요(최종 점검 GUIDE2-4). 되돌린 파일은 다시 들여올 수 있어요.
      // 시험 서버의 시계는 멈춰 있어서 1초 보내요(같은 때에 들여온 둘은 어느 것이 맨 위인지 정해지지 않아요).
      await server.command('clock add 1000');
      await pp.getByRole('link', { name: '폰클 가져오기', exact: true }).click();
      await pp.locator('#pk-file').setInputFiles(file);
      await pp.locator('#pk-store-0').selectOption({ label: '창동' });
      await pp.waitForFunction(() => {
        const b = document.getElementById('pk-commit');
        return b !== null && !b.disabled;
      });
      await pp.locator('#pk-commit').click();
      await ask.getByRole('button', { name: '예' }).click();
      await importRow.getByRole('button', { name: '되돌리기', exact: true }).waitFor();
      await server.command('seed sold 7700001');
      await pp.reload();
      await importRow.getByText('이미 쓴 폰이 있어서 되돌릴 수 없어요', { exact: true }).waitFor();
      check((await importRow.getByRole('button').count()) === 0, '쓴 폰이 있는 들여오기에 [되돌리기]가 있어요');
      // many_place_two_of_three(붙여넣기 PX-6): 번호 셋을 아무 데나 붙이면 요약표가 나오고, 하나를 빼고 두 대의 위치를 한 번만 물어 고쳐요.
      {
        const many = ['7700003', '7700001', '7700002'];
        await page.evaluate(text => navigator.clipboard.writeText(text), many.join('\n'));
        await pp.evaluate(() => { document.activeElement.blur(); });
        await pp.keyboard.press('Control+V');
        const rows = pp.locator('.lm tbody tr');
        await rows.nth(2).waitFor();
        check((await rows.locator('button.number').allTextContents()).join() === many.join(), '요약표가 붙인 차례가 아니에요');
        await pp.locator('.lm-acts').getByText('같이 할 수 있는 일이 없어요. 상태가 같은 폰만 골라 주세요', { exact: true }).waitFor();
        await rows.nth(1).getByRole('checkbox').uncheck();
        await pp.locator('.lm-acts').getByRole('button', { name: '위치 고치기', exact: true }).click();
        await ask.locator('#ask-pick').selectOption({ label: '본점' });
        await ask.getByRole('button', { name: '확인', exact: true }).click();
        // ask_box_scan(붙여넣기 PX-1): 사유 창에 찍어도 번호가 사유로 들어가지 않고 창도 그대로예요.
        await pp.waitForFunction(() => document.activeElement && document.activeElement.id === 'ask-text');
        await scanKeys(pp, '7700001');
        await pp.locator('.toast', { hasText: '창을 닫은 뒤 찍어 주세요' }).first().waitFor();
        check((await ask.locator('#ask-text').inputValue()) === '', '사유 창에 찍은 번호가 사유로 들어갔어요');
        await ask.locator('#ask-text').fill('가상 옮김');
        await ask.getByRole('button', { name: '확인', exact: true }).click();
        await ask.getByText('2대의 위치를 본점으로 고칠까요?', { exact: true }).waitFor();
        await ask.getByRole('button', { name: '예', exact: true }).click();
        await pp.locator('.lm-said', { hasText: '2대 했어요' }).waitFor();
        const at = await rows.evaluateAll(trs => trs.map(tr => tr.children[5].textContent));
        check(at[0] === '본점' && at[1] !== '본점' && at[2] === '본점', `고른 두 대만 본점으로 바뀌지 않았어요(${at.join(',')})`);
        // more_scan_stacks · fresh_to_intake: 이어 찍은 번호는 아래에 쌓이고 뺀 체크는 그대로예요. 서버에 없는 번호는 [입고하기] 목록에 올려요.
        await pp.evaluate(() => { document.activeElement.blur(); });
        await scanKeys(pp, 'QW3RT5YU8P');
        await rows.nth(3).waitFor();
        check((await rows.locator('.number').allTextContents()).join() === [...many, 'QW3RT5YU8P'].join(), '이어 찍은 번호가 요약표 아래에 쌓이지 않았어요');
        check(!(await rows.nth(1).getByRole('checkbox').isChecked()), '이어 찍었더니 뺀 체크가 되살아났어요');
        await pp.getByRole('button', { name: '못 찾은 번호를 [입고하기]에 올리기', exact: true }).click();
        const listed = pp.locator('tr[data-row] .number');
        await listed.first().waitFor();
        check((await listed.allTextContents()).join() === 'QW3RT5YU8P', '못 찾은 번호가 [입고하기] 목록에 안 올라왔어요');
        await pp.getByRole('button', { name: '비우기', exact: true }).click();
        await listed.first().waitFor({ state: 'detached' });
      }
      // supplier_change_asks_when_costs_go(설치 전 점검 NEWEYE-5): 확인한 묶음의 거래처를 '입고가 나중에' 거래처로 바꾸면 저절로 들어간
      // 입고가가 지워져요. 몇 대인지 말하며 먼저 묻고, [아니요]면 거래처도 입고가도 그대로예요.
      await server.command('seed batches 1');
      const auto = await pp.evaluate(async () => {
        const call = async (method, p, body) => {
          const r = await fetch(`/pc/api${p}`, {
            method, cache: 'no-store', ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
          });
          if (!r.ok) throw new Error(`${method} ${p.split('/')[1]} ${r.status}`);
          return r.json();
        };
        const own = await call('POST', '/suppliers', { name: '가상출고가거래처', cost_rule: 'release_price' });
        const wait = await call('POST', '/suppliers', { name: '가상나중거래처', cost_rule: 'cost_wait' });
        const name = (await call('GET', '/models?q=SM-A175N')).model_names[0];
        // 방금 넣은 묶음(입고가가 아직 없는 것)에 이름을 붙이고 확인해요: 출고가가 저절로 들어가요.
        for (const { batch_id } of (await call('GET', '/batches?state=pending')).batches.reverse()) {
          const b = await call('GET', `/batches/${batch_id}`);
          if (b.units.some(u => u.cost !== null || u.state !== 'pending')) continue;
          await call('PATCH', `/batches/${batch_id}`, { supplier_id: own.supplier_id });
          for (const u of b.units) {
            await call('POST', `/units/${u.unit_id}/model`, { model_id: name.colours[0].model_id, rebind: false });
            await call('PATCH', `/units/${u.unit_id}`, { carrier: 'SKT' });
          }
          await call('POST', `/batches/${batch_id}/confirm`, {});
          const done = await call('GET', `/batches/${batch_id}`);
          return { id: batch_id, own: own.supplier_id, wait: wait.supplier_id, n: done.units.filter(u => u.cost_auto && u.cost !== null).length };
        }
        return null;
      });
      check(auto !== null && auto.n > 0, `시험 준비: 저절로 들어간 입고가가 없어요(${JSON.stringify(auto)})`);
      const batchNow = () => pp.evaluate(id => fetch(`/pc/api/batches/${id}`, { cache: 'no-store' }).then(r => r.json()), auto.id);
      await pp.evaluate(id => { location.hash = `#batch/${id}`; }, auto.id);
      const supSel = pp.locator('#b-supplier');
      await supSel.waitFor();
      const costAsk = `저절로 들어간 입고가 ${auto.n}대가 지워져요. 거래처를 바꿀까요?`;
      await supSel.selectOption(String(auto.wait));
      await ask.getByText(costAsk, { exact: true }).waitFor();
      await ask.getByRole('button', { name: '아니요', exact: true }).click();
      await ask.waitFor({ state: 'detached' });
      await pp.waitForTimeout(200);
      check((await supSel.inputValue()) === String(auto.own), '[아니요] 뒤 거래처 고르개가 있던 거래처로 돌아오지 않았어요');
      const kept = await batchNow();
      check(kept.supplier.supplier_id === auto.own && kept.units.every(u => u.cost !== null), '[아니요]인데 거래처가 바뀌었거나 입고가가 지워졌어요');
      await supSel.selectOption(String(auto.wait));
      await ask.getByText(costAsk, { exact: true }).waitFor();
      await ask.getByRole('button', { name: '예', exact: true }).click();
      await pp.getByText(`저절로 들어간 입고가 ${auto.n}대를 지웠어요`, { exact: true }).waitFor();
      check((await batchNow()).supplier.supplier_id === auto.wait, '[예]인데 거래처가 바뀌지 않았어요');
      // 지울 입고가가 없으면 묻지 않아요(하루에 여러 번 고르는 칸이에요).
      await supSel.selectOption(String(auto.own));
      await pp.waitForFunction(async ([id, own]) => {
        const b = await fetch(`/pc/api/batches/${id}`, { cache: 'no-store' }).then(r => r.json());
        return b.supplier.supplier_id === own;
      }, [auto.id, auto.own]);
      check((await ask.count()) === 0, '지울 입고가가 없는데 거래처를 바꿀지 물어요');
      await closeChecked(pk.context, pp, '폰클 가져오기');
    }

    step = '20. 판매 ④ 단가표(관리자): 올리기 · 요약 · 지난 판 [이 판 쓰기] · 설정 저장 · 다시 열면 그대로 · conf_conflict_keeps_input';
    {
      const pv = await openPage(browser, errors);
      const pp = pv.page;
      const ask = pp.locator('dialog[open]');
      const openData = async () => {
        await pp.getByRole('link', { name: '자료', exact: true }).click();
        await pp.locator('#sdPrice .pv-conf').waitFor();
      };
      await pp.goto(`${base}/pc`);
      await pp.getByRole('button', { name: '관리자' }).click();
      await pp.getByLabel('관리자 비밀번호').fill('735190');
      await pp.getByRole('button', { name: '로그인' }).click();
      await pp.locator('nav.side a.on[data-tab="today"]').waitFor();
      await openData();
      const sec = pp.locator('#sdPrice');
      const pmsg = pp.locator('#sdPriceMsg');
      await sec.getByText('아직 올린 단가표가 없어요', { exact: true }).waitFor();
      check(await pp.locator('nav.sd-jumps').getByRole('button', { name: '⑯ 단가표' }).isVisible(), '바로가기에 ⑯ 단가표가 없어요');
      // 메모는 판매사 단가표 칸에도 보여요(새 눈 보안 점검 4): 설정 화면에 알려요.
      check((await sec.locator('.pv-memo-note').textContent()).includes('판매사 [상담] 단가표 칸에도 그대로 보여요'), '메모가 판매사에게 보인다는 안내가 없어요');
      const getJson = p => pp.evaluate(u => fetch(u, { cache: 'no-store' }).then(r => r.json()), p);

      // 올리기(처음): 요약 줄 · 처음 올린 단가표.
      const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gp-pv-')), 'price-test.xlsx');
      await server.command(`price book ${file}`);
      await pp.locator('#pv-file').setInputFiles(file);
      await ask.getByText(/지금 단가표로 올릴까요\?/).waitFor();
      // switch_questions(점검 ADMIN-13): 올리기 · [이 판 쓰기] 물음은 같은 글로 끝나요(누가 언제부터 새 판을 쓰는지).
      const SWITCH_NOTE = '지금부터 새 상담은 이 판을 써요. 열려 있는 상담은 [새로 보기]를 눌러야 바뀌어요';
      check((await ask.locator('.ask-title').textContent()) === `'price-test.xlsx'을(를) 지금 단가표로 올릴까요? ${SWITCH_NOTE}`,
        `올리기 물음 글이 달라요(${await ask.locator('.ask-title').textContent()})`);
      await ask.getByRole('button', { name: '예' }).click();
      await sec.locator('.pv-result').getByText('처음 올린 단가표예요', { exact: true }).waitFor();
      const lines = await sec.locator('.pv-result > p:not(.pv-warn)').allTextContents();
      check(/^서울: 기종 \d+줄 · 가격 칸 \d+ · 재고없음 \d+ · 문의 \d+ · 부가 \d+ · 읽지 못한 줄 \d+$/.test(lines[0]),
        `요약 첫 줄이 달라요(${lines[0]})`);
      check(lines.some(l => l.startsWith('충청: ')), '충청 요약 줄이 없어요');
      check(/^단가표 판 1을\(를\) 올렸어요/.test(await pmsg.textContent()), '올린 뒤 알림 글이 달라요');
      // upload_warns(점검 ADMIN-2): 지어낸 파일에는 '시세표 세종' 탭이 없어요 → 결과 맨 위에 경고 줄, 알림 글 끝에 '경고를 확인해 주세요'.
      const pvAll = await sec.locator('.pv-result > p').allTextContents();
      const pvWarns = await sec.locator('.pv-result > p.pv-warn').allTextContents();
      check(pvWarns.length === 1 && pvWarns[0] === "'시세표 세종' 탭을 찾지 못했어요 — 세종 매장 상담에는 단가가 나오지 않아요" && pvAll[0] === pvWarns[0],
        `못 찾은 지역 탭 경고 줄이 맨 위에 없어요(${pvAll.join(' / ')})`);
      check((await pmsg.textContent()) === '단가표 판 1을(를) 올렸어요. 지금부터 이 판을 써요. 아래 경고를 확인해 주세요',
        `경고가 있는데 올린 뒤 알림 글이 달라요(${await pmsg.textContent()})`);
      // 흉내 판가표 값(7777)은 화면 어디에도 나오면 안 돼요.
      check(!(await sec.innerText()).includes('7777'), '판가표 흉내 값이 화면에 보여요');

      // 같은 파일 한 번 더: 견준 줄 · 판 2가 지금 판.
      // price_upload_keeps_typing(SEAMPC-7과 같은 일): 올리는 사이 설정을 치고 있으면, 답이 온 뒤에도 커서가 그 칸에 있어서 이어서 친 글이 그대로 들어가요(전에는 설정
      // 칸까지 통째로 다시 그려서 뒤에 친 글이 없어졌어요). [다시 불러오기]하면 저장된 설정이에요.
      let answer;
      const held = new Promise(ok => { answer = ok; });
      await pp.route('**/pc/api/price-tables', async r => {
        if (r.request().method() === 'POST') await held;
        await r.continue();
      });
      await pp.locator('#pv-file').setInputFiles(file);
      await ask.getByRole('button', { name: '예' }).click();
      await sec.getByRole('button', { name: '공통 조건 줄 더하기' }).click();
      await pp.keyboard.type('결합 ');
      answer();
      await sec.locator('.pv-result').getByText('지난 판과 견주면: 새 기종 0 · 빠진 기종 0 · 바뀐 가격 칸 0', { exact: true }).waitFor();
      await pp.keyboard.type('미가입');
      await pp.unroute('**/pc/api/price-tables');
      const typedCond = await sec.getByLabel('공통 조건 1 이름').inputValue();
      check(typedCond === '결합 미가입', `단가표를 올리는 사이 치던 조건 이름이 '${typedCond}'예요`);
      await sec.getByRole('button', { name: '다시 불러오기' }).click();
      await ask.getByRole('button', { name: '예', exact: true }).click();
      await sec.locator('.pv-conds').getByText('줄이 없어요', { exact: true }).waitFor();
      // same_file_warn(점검 ADMIN-9): 이미 올린 파일을 또 올리면 결과 맨 위에 그 판을 알려요(막지 않고 판 2로 저장돼요).
      const sameWarn = await sec.locator('.pv-result > p').first().textContent();
      check(/^판 1\(\d\d-\d\d \d\d:\d\d\)과 같은 파일이에요\. 오늘 파일이 맞는지 확인해 주세요$/.test(sameWarn), `같은 파일 경고 줄이 맨 위에 없어요(${sameWarn})`);
      check((await sec.locator('.pv-result > p.pv-warn').count()) === 2, '같은 파일을 또 올린 결과의 경고 줄이 둘(같은 파일 · 세종 탭)이 아니에요');
      // upload_result_survives_menu(설치 전 점검 PCADMIN-9): 올린 결과의 경고와 읽지 못한 줄은 다른 메뉴에 다녀와도 그대로예요.
      const pvSkips = () => sec.locator('.pv-result details.pv-skip summary').allTextContents();
      const skips0 = await pvSkips();
      check(skips0.length > 0 && skips0.every(t => t.includes('읽지 못한 줄')), `올린 결과에 읽지 못한 줄이 없어요(${skips0.join(' / ')})`);
      await pp.getByRole('link', { name: '상담', exact: true }).click();
      await pp.locator('nav.side a.on[data-tab="consult"]').waitFor();
      await openData();
      check((await sec.locator('.pv-result > p.pv-warn').count()) === 2, '다른 메뉴에 다녀오니 올린 결과의 경고가 사라졌어요');
      check(JSON.stringify(await pvSkips()) === JSON.stringify(skips0), '다른 메뉴에 다녀오니 읽지 못한 줄이 사라졌어요');
      const tRows = sec.locator('table.pv-tables tbody tr');
      check((await tRows.count()) === 2, '올린 단가표 목록이 두 줄이 아니에요');
      check((await sec.locator('.pv-tables-box .pv-tables-note').textContent()) === '최근 20개만 보여요', '올린 단가표 목록에 "최근 20개만 보여요"가 없어요');
      check(await sec.locator('tr[data-table="2"]').getByText('지금 판', { exact: true }).isVisible(), '판 2가 지금 판이 아니에요');
      // 지난 판 [이 판 쓰기].
      await sec.locator('tr[data-table="1"]').getByRole('button', { name: '이 판 쓰기' }).click();
      await ask.getByText(/^판 1\(price-test\.xlsx\)을\(를\) 지금 단가표로 쓸까요\?/).waitFor();
      check((await ask.locator('.ask-title').textContent()) === `판 1(price-test.xlsx)을(를) 지금 단가표로 쓸까요? ${SWITCH_NOTE}`,
        `[이 판 쓰기] 물음 글이 달라요(${await ask.locator('.ask-title').textContent()})`);
      await ask.getByRole('button', { name: '예' }).click();
      await sec.locator('tr[data-table="1"]').getByText('지금 판', { exact: true }).waitFor();
      check((await getJson('/pc/api/price')).table.table_id === 1, '판 1이 지금 판이 되지 않았어요');
      await shot(pp, 'price-admin-tables');

      // 설정: 매장 지역 충청 · 추가 조건 한 줄 · 공통 조건 한 줄.
      await sec.getByLabel('창동 단가표 지역').selectOption('충청');
      await sec.getByRole('button', { name: '추가 조건 줄 더하기' }).click();
      await sec.getByLabel('추가 조건 1 통신사').selectOption('SK');
      await sec.getByLabel('추가 조건 1 대리점').selectOption('AB');
      // stale_name_mark(점검 ADMIN-4): 기종 이름 칸은 지금 단가표의 이름(그 통신사)을 고르기 목록으로 보여 주고,
      // 지금 단가표에 없는 이름(빈칸 하나 차이)이면 칸 아래에 알려요(경고만).
      const exName = sec.getByLabel('추가 조건 1 기종');
      check((await exName.getAttribute('list')) === 'pv-names-SK', `추가 조건 기종 칸의 고르기 목록이 달라요(${await exName.getAttribute('list')})`);
      check((await sec.locator('#pv-names-SK option[value="가상폰 A"]').count()) === 1, '고르기 목록에 지금 단가표의 기종 이름이 없어요');
      const exStale = sec.locator('.pv-extra tbody tr').first().locator('.pv-stale');
      check(await exStale.isHidden(), '이름이 빈 줄인데 없는 이름 알림이 보여요');
      await exName.fill('가상폰  A');
      await exStale.waitFor({ state: 'visible' });
      check((await exStale.textContent()) === '지금 단가표에 없는 이름이에요', `없는 이름 알림 글이 달라요(${await exStale.textContent()})`);
      await exName.fill('가상폰 A');
      await exStale.waitFor({ state: 'hidden' });
      await sec.getByLabel('추가 조건 1 유형').selectOption('mnp');
      await sec.getByLabel('추가 조건 1 요금제').fill('77');
      await sec.getByLabel('추가 조건 1 추가금').fill('15');
      // fee_won(점검 ADMIN-3): 요금제 월정액을 77처럼 만원으로 적으면 저장하지 않고 그 칸에 표시해요.
      await sec.getByRole('button', { name: '설정 저장' }).click();
      check((await pmsg.textContent()) === '요금제 월정액은 원으로 적어요(77 → 77,000)', `만원으로 적은 월정액 오류 글이 달라요(${await pmsg.textContent()})`);
      check((await sec.getByLabel('추가 조건 1 요금제').getAttribute('aria-invalid')) === 'true', '만원으로 적은 월정액 칸에 표시가 없어요');
      await sec.getByLabel('추가 조건 1 요금제').fill('85,000');
      await sec.getByRole('button', { name: '공통 조건 줄 더하기' }).click();
      await sec.getByLabel('공통 조건 1 이름').fill('할부');
      await sec.getByLabel('공통 조건 1 추가금').fill('5');
      // 이름 없는 공통 조건: 화면에서 먼저 막고 그 칸에 표시해요(서버와 같은 field).
      await sec.getByRole('button', { name: '공통 조건 줄 더하기' }).click();
      await sec.getByLabel('공통 조건 2 추가금').fill('-1');
      await sec.getByRole('button', { name: '설정 저장' }).click();
      check((await pmsg.textContent()) === '조건 이름을(를) 적어 주세요', `빈 이름 오류 글이 달라요(${await pmsg.textContent()})`);
      check((await sec.getByLabel('공통 조건 2 이름').getAttribute('aria-invalid')) === 'true', '빈 이름 칸에 표시가 없어요');
      await sec.getByRole('button', { name: '공통 조건 2 빼기' }).click();
      // big_add_asks(설치 전 점검 PCADMIN-10): 추가금을 원으로 적으면(5000) 5,000만 원이 돼요. 저장하기 전에 한 번 묻고, [아니요]면
      // 저장하지 않고 적던 그대로예요.
      await sec.getByLabel('공통 조건 1 추가금').fill('5000');
      await sec.getByRole('button', { name: '설정 저장' }).click();
      await ask.getByText('추가금 5,000만 원이 맞나요? 추가금은 만원 단위예요(5천 원은 0.5)', { exact: true }).waitFor({ timeout: 5_000 });
      await ask.getByRole('button', { name: '아니요', exact: true }).click();
      await ask.waitFor({ state: 'detached' });
      check((await getJson('/pc/api/price/conf')).conds.length === 0, '[아니요]인데 큰 추가금이 저장됐어요');
      check((await sec.getByLabel('공통 조건 1 추가금').inputValue()) === '5000', '[아니요] 뒤 적던 추가금이 사라졌어요');
      await sec.getByLabel('공통 조건 1 추가금').fill('5');
      await sec.getByRole('button', { name: '설정 저장' }).click();
      await pmsg.getByText('단가표 설정을 저장했어요', { exact: true }).waitFor();
      const conf = await getJson('/pc/api/price/conf');
      const places = (await getJson('/pc/api/places')).places;
      const chang = places.find(p => p.name === '창동').place_id;
      check(conf.store_region[String(chang)] === '충청', '창동 지역이 충청으로 저장되지 않았어요');
      // 서버 답은 칸 이름 차례(가나다)라 칸 이름을 정해 견줘요.
      const ordered = v => JSON.stringify(v, ['car', 'agency', 'name', 'typ', 'fee', 'add', 'memo']);
      check(ordered(conf.extra) === ordered([
        { car: 'SK', agency: 'AB', name: '가상폰 A', typ: 'mnp', fee: 85000, add: 150000, memo: '' }]),
      `추가 조건 저장 값이 달라요(${JSON.stringify(conf.extra)})`);
      check(ordered(conf.conds) === ordered([
        { name: '할부', car: '', agency: '', typ: 'all', add: 50000, memo: '' }]),
      `공통 조건 저장 값이 달라요(${JSON.stringify(conf.conds)})`);

      // 다시 열면 그대로.
      await pp.reload();
      await pp.locator('nav.side').waitFor();
      await openData();
      check((await sec.getByLabel('창동 단가표 지역').inputValue()) === '충청', '다시 연 창동 지역이 달라요');
      check((await sec.getByLabel('추가 조건 1 요금제').inputValue()) === '85,000', '다시 연 요금제가 달라요');
      check((await sec.getByLabel('추가 조건 1 추가금').inputValue()) === '15', '다시 연 추가금이 달라요');
      check((await sec.getByLabel('추가 조건 1 대리점').inputValue()) === 'AB', '다시 연 대리점이 달라요');
      check((await sec.getByLabel('공통 조건 1 추가금').inputValue()) === '5', '다시 연 공통 조건 추가금이 달라요');

      // draft_survives_menu(실무자 점검 ADMIN-11): 적던 설정은 다른 메뉴에 다녀와도 남고 '저장하지 않은 설정이 있어요'가 보여요.
      // [설정 저장]하면 그 글이 사라지고, 로그아웃하면 적던 것을 비워요.
      const unsaved = sec.locator('#pv-dirty');
      check(((await unsaved.textContent()) || '') === '', '고치지 않았는데 저장하지 않은 설정 글이 있어요');
      await sec.getByRole('button', { name: '추가 조건 줄 더하기' }).click();
      await sec.getByLabel('추가 조건 2 기종').fill('가상폰 B');
      check((await unsaved.textContent()) === '저장하지 않은 설정이 있어요', '고쳤는데 저장하지 않은 설정 글이 없어요');
      await pp.getByRole('link', { name: '오늘', exact: true }).click();
      await pp.locator('nav.side a.on[data-tab="today"]').waitFor();
      await pp.locator('#sdPrice').waitFor({ state: 'detached' });
      await openData();
      check((await sec.getByLabel('추가 조건 2 기종').inputValue()) === '가상폰 B', '다른 메뉴에 다녀오니 적던 추가 조건이 사라졌어요');
      check((await unsaved.textContent()) === '저장하지 않은 설정이 있어요', '다른 메뉴에 다녀오니 저장하지 않은 설정 글이 사라졌어요');
      // reload_asks(설치 전 점검 PCADMIN-4): [다시 불러오기]도 저장하지 않은 설정이 있으면 먼저 물어요. [아니요]면 그대로예요.
      await sec.getByRole('button', { name: '다시 불러오기' }).click();
      await ask.getByText('저장하지 않은 단가표 설정이 지워져요. 다시 불러올까요?', { exact: true }).waitFor({ timeout: 5_000 });
      await ask.getByRole('button', { name: '아니요', exact: true }).click();
      await ask.waitFor({ state: 'detached' });
      check((await sec.getByLabel('추가 조건 2 기종').inputValue()) === '가상폰 B', "[다시 불러오기] 물음에 '아니요' 뒤 적던 추가 조건이 사라졌어요");
      // 적던 줄을 빼고 저장해요(저장 값은 그대로예요): 글이 사라져요.
      await sec.getByRole('button', { name: '추가 조건 2 빼기' }).click();
      await sec.getByRole('button', { name: '설정 저장' }).click();
      await pmsg.getByText('단가표 설정을 저장했어요', { exact: true }).waitFor();
      await pp.waitForFunction(() => {
        const el = document.getElementById('pv-dirty');
        return el !== null && el.textContent === '';
      });
      check((await getJson('/pc/api/price/conf')).extra.length === 1, '적던 줄을 빼고 저장했는데 추가 조건이 한 줄이 아니에요');
      // upload_result_clears_on_logout(설치 전 점검 PCADMIN-9): 올린 결과는 로그아웃하면 비워요(다음 사람에게 앞 사람이 올린 결과가
      // 보이지 않게). 여기서는 올리기 답만 지어내서 판은 늘지 않아요.
      await pp.route('**/pc/api/price-tables', r => (r.request().method() === 'POST' ? r.fulfill({
        status: 200, contentType: 'application/json', body: JSON.stringify({ table_id: 1, summary: {}, skipped: {}, diff: null, same_as: null }),
      }) : r.fallback()));
      await pp.locator('#pv-file').setInputFiles(file);
      await ask.getByRole('button', { name: '예' }).click();
      await sec.locator('.pv-result').waitFor();
      await pp.unroute('**/pc/api/price-tables');
      // 다시 적다가 로그아웃 → 다시 로그인: 적던 것이 없어요.
      await sec.getByRole('button', { name: '추가 조건 줄 더하기' }).click();
      await sec.getByLabel('추가 조건 2 기종').fill('가상폰 B');
      // logout_asks_for_price_draft(2차 점검 MSEAMPC-2 · MFLOWADMIN-4): 손으로 누른 [로그아웃]은 저장하지 않은 단가표 설정이
      // 지워진다고 먼저 물어요. [아니요]면 로그아웃하지 않고 적던 줄이 그대로예요.
      let priceOuts = 0;
      const countPriceOut = r => {
        if (r.method() === 'POST' && r.url().endsWith('/pc/api/logout')) priceOuts += 1;
      };
      pp.on('request', countPriceOut);
      const priceAsk = pp.locator('dialog.ask', { hasText: '저장하지 않은 단가표 설정이 지워져요. 로그아웃할까요?' });
      await pp.getByRole('button', { name: '로그아웃' }).click();
      const priceAsked = await priceAsk.waitFor({ timeout: 5_000 }).then(() => true, () => false);
      check2(priceAsked, '저장하지 않은 단가표 설정이 있는데 [로그아웃]이 묻지 않았어요');
      if (priceAsked) {
        await priceAsk.getByRole('button', { name: '아니요', exact: true }).click();
        await priceAsk.waitFor({ state: 'detached' });
        check2(priceOuts === 0 && (await pp.locator('nav.side').count()) === 1, '[로그아웃] 물음에 [아니요]인데 로그아웃했어요');
        check2((await sec.getByLabel('추가 조건 2 기종').inputValue()) === '가상폰 B', '[로그아웃] 물음에 [아니요]인데 적던 추가 조건이 사라졌어요');
        // stale_ask_closes_on_auto_logout(2차 점검 MSEAMPC-3): 물음을 띄운 채 두었는데 저절로 로그아웃되면(여기서는 같은 브라우저의
        // 다른 탭에서 로그아웃) 물음도 닫혀요: 로그인 화면이나 다음 사람 화면 위에 앞 물음이 남지 않아요.
        await pp.getByRole('button', { name: '로그아웃' }).click();
        await priceAsk.waitFor();
        const pp2 = await pv.context.newPage();
        pp2.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
        await pp2.goto(`${base}/pc/#today`);
        await pp2.locator('nav.side').waitFor();
        await pp2.getByRole('button', { name: '로그아웃' }).click();
        await pp2.getByLabel('관리자 비밀번호').waitFor();
        await pp.getByLabel('관리자 비밀번호').waitFor();
        check2((await pp.locator('dialog.ask').count()) === 0, '다른 탭에서 로그아웃했는데 앞 [로그아웃] 물음이 로그인 화면 위에 남았어요');
        if (await pp.locator('dialog.ask').count()) await pp.locator('dialog.ask').getByRole('button', { name: '아니요', exact: true }).click();
        await pp2.close();
      }
      pp.off('request', countPriceOut);
      await pp.getByRole('button', { name: '관리자' }).click();
      await pp.getByLabel('관리자 비밀번호').fill('735190');
      await pp.getByRole('button', { name: '로그인' }).click();
      await pp.locator('nav.side').waitFor();
      await openData();
      check((await sec.getByLabel('추가 조건 2 기종').count()) === 0, '로그아웃했다 들어왔는데 적던 추가 조건이 남았어요');
      check((await sec.locator('.pv-result').count()) === 0, '로그아웃했다 들어왔는데 앞에서 올린 결과가 남았어요');
      check(((await sec.locator('#pv-dirty').textContent()) || '') === '', '로그아웃했다 들어왔는데 저장하지 않은 설정 글이 남았어요');
      check((await sec.getByLabel('추가 조건 1 요금제').inputValue()) === '85,000', '로그아웃했다 들어오니 저장한 추가 조건이 달라요');

      // conf_conflict_keeps_input: 다른 곳(두 번째 탭처럼)에서 먼저 저장하면 409 글, 적던 것은 그대로예요.
      await sec.getByLabel('추가 조건 1 메모').fill('두 탭 시험');
      await pp.evaluate(async () => {
        const c = await fetch('/pc/api/price/conf', { cache: 'no-store' }).then(r => r.json());
        await fetch('/pc/api/price/conf', {
          method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c),
        });
      });
      await sec.getByRole('button', { name: '설정 저장' }).click();
      await pmsg.getByText('다른 곳에서 먼저 저장했어요. 다시 불러와 주세요', { exact: true }).waitFor();
      check((await sec.getByLabel('추가 조건 1 메모').inputValue()) === '두 탭 시험', '409 뒤 적던 메모가 사라졌어요');
      await sec.getByRole('button', { name: '다시 불러오기' }).click();
      await pp.waitForFunction(() => {
        const el = document.querySelector('#sdPrice [aria-label="추가 조건 1 메모"]');
        return el && el.value === '';
      });
      check((await pp.locator('#app .error').count()) === 0, '단가표 마디에 오류 글이 보여요');
      await pp.setViewportSize({ width: 390, height: 800 });
      const pvWide = [];
      const pvJunk = [];
      await narrowCheck(pp, 'price-admin', pvWide, pvJunk);
      check(pvWide.length === 0 && pvJunk.length === 0,
        `390px 단가표 마디: 밀림 ${pvWide.join(', ') || '없음'} · null·undefined·NaN 글 ${pvJunk.join(', ') || '없음'}`);
      await closeChecked(pv.context, pp, '단가표 관리');
    }

    step = '21. 판매 ④ [상담] 단가표 칸(직원): 받지 못함 · quiet_retry_when_down · 못 맞춤 · 기종 맞추기 뒤 -7만 · 부가 · 공통 조건 · keeps_seen_table_until_reload · region_off · load_resets_box · 지역 · reset_on_device_change · second_hidden';
    {
      await server.command('work today 직원가 다산');
      const pa = await openPage(browser, errors);
      const ap = pa.page;
      await ap.goto(`${base}/pc`);
      await ap.getByRole('button', { name: '관리자' }).click();
      await ap.getByLabel('관리자 비밀번호').fill('735190');
      await ap.getByRole('button', { name: '로그인' }).click();
      await ap.locator('nav.side a.on[data-tab="today"]').waitFor();
      const dasan = (await ap.evaluate(() => fetch('/pc/api/places', { cache: 'no-store' }).then(r => r.json())))
        .places.find(x => x.name === '다산').place_id;
      // 관리자 설정 바꾸기(받은 설정에 덮어 써서 통째로 저장).
      const putConf = patch => ap.evaluate(async pt => {
        const c = await fetch('/pc/api/price/conf', { cache: 'no-store' }).then(r => r.json());
        if (pt.matches) c.matches = pt.matches;
        if (pt.region) c.store_region = { ...c.store_region, ...pt.region };
        if (pt.extra) c.extra = pt.extra;
        const r = await fetch('/pc/api/price/conf', {
          method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c),
        });
        return r.status;
      }, patch);

      const ps = await openPage(browser, errors);
      const pg = ps.page;
      // 처음 받기는 서버에 닿지 않아요: 칸이 깨지지 않고 한 줄 까닭 + [다시 보기](Review Focus 3).
      const priceUrl = /\/pc\/api\/price(\?|$)/;
      await pg.route(priceUrl, r => r.abort());
      await pg.goto(`${base}/pc`);
      await pg.getByRole('button', { name: '직원', exact: true }).click();
      await pg.getByLabel('이름').fill('직원가');
      await pg.getByLabel('비밀번호(6자리)').fill('246813');
      await pg.getByRole('button', { name: '로그인' }).click();
      await pg.getByText('관리자 승인을 기다리고 있어요').waitFor();
      await ap.getByRole('link', { name: '설정', exact: true }).click();
      const pWait = ap.locator('section.wait-box');
      await pWait.locator('tr', { hasText: '직원가' }).getByRole('button', { name: '승인' }).click();
      await pWait.waitFor({ state: 'detached', timeout: 5_000 });
      await pg.getByRole('link', { name: '상담', exact: true }).waitFor({ timeout: APPROVE_MS });
      const box = pg.locator('#csPrice');
      check(await box.isHidden(), '단말을 고르기 전인데 단가표 칸이 보여요');
      await pickQuote(pg);
      await pg.locator('#typ').selectOption({ label: '이동' });
      await box.locator('.pb-why', { hasText: '단가표를 받지 못했어요' }).waitFor();
      // quiet_retry_when_down: 못 받은 채 창으로 돌아오면(30초 확인과 같은 길) 조용히 다시 받아요 — '받는 중이에요…'로 깜빡이지 않아요.
      {
        await pg.unroute(priceUrl);
        let hit = null;
        const hitP = new Promise(res => { hit = res; });
        await pg.route(priceUrl, r => { hit(); return r.abort(); });
        await pg.evaluate(() => {
          window.__pbFlash = 0;
          new MutationObserver(ms => {
            for (const m of ms) {
              for (const n of m.addedNodes) if ((n.textContent || '').includes('단가표를 받는 중이에요')) window.__pbFlash++;
            }
          }).observe(document.getElementById('csPrice'), { childList: true, subtree: true });
        });
        await pg.evaluate(() => window.dispatchEvent(new Event('focus')));
        await hitP;
        await box.locator('.pb-why', { hasText: '단가표를 받지 못했어요' }).waitFor();
        check((await pg.evaluate(() => window.__pbFlash)) === 0, '못 받은 채 창으로 돌아오니 단가표 칸이 받는 중이에요로 깜빡여요');
      }
      await pg.unroute(priceUrl);
      await box.getByRole('button', { name: '다시 보기' }).click();

      // 단말 이름이 단가표와 달라 못 맞춤 → 한 줄 까닭. 칸 머리에 판 저장 날 · 지역 고르기(직원 매장 다산 = 서울).
      await box.locator('.pb-why', { hasText: '단가표에서 이 기종을 찾지 못했어요' }).waitFor();
      check((await box.getAttribute('data-table')) === '1', `처음 본 판이 ${await box.getAttribute('data-table')}예요(1이어야 해요)`);
      check((await pg.locator('#pb-region').inputValue()) === '서울', '다산 직원의 단가표 지역이 서울이 아니에요');
      check(/^\d+월 \d+일 저장$/.test(await box.locator('.pb-head .sub').textContent()), '칸 머리에 판 저장 날이 없어요');
      const what = /^SK 번호이동 · (.+)$/.exec(await box.locator('.pb-what').textContent());
      check(!!what, `칸 머리 글이 달라요(${await box.locator('.pb-what').textContent()})`);
      // 관리자 [기종 맞추기]: 이 상담 단말 = 단가표 '가상폰 A'. 창으로 돌아오면(focus) 새 설정으로 다시 계산해요.
      check((await putConf({ matches: [{ dev: what[1], name: '가상폰 A' }] })) === 200, '기종 맞추기 저장이 되지 않았어요');
      const focus = () => pg.evaluate(() => window.dispatchEvent(new Event('focus')));
      const pbText = sel => box.locator(sel).textContent();
      const waitPb = (sel, want) => pg.waitForFunction(([q, w]) => {
        const el = document.querySelector(`#csPrice ${q}`);
        return !!el && el.textContent === w;
      }, [sel, want]);
      await focus();
      await waitPb('.pb-base .pb-v', '-7만');
      check((await pbText('.pb-what')) === 'SK 번호이동 · 가상폰 A', `맞춘 뒤 칸 머리 글이 달라요(${await pbText('.pb-what')})`);
      // table_old(점검 CONSULT-13): 시험 서버 시계(2026-12-04)로 저장한 판은 오늘 올린 판이 아니에요 → 금액 위에 한 줄(경고만).
      const oldNote = await pbText('.pb-old');
      check(/^오늘 올린 단가표가 아니에요 · \d+월 \d+일 저장$/.test(oldNote), `오늘 판이 아니라는 알림 줄이 달라요(${oldNote})`);
      check(await pg.evaluate(() => {
        const o = document.querySelector('#csPrice .pb-old');
        const b = document.querySelector('#csPrice .pb-base');
        return !!o && !!b && !!(o.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      }), '오늘 판이 아니라는 알림 줄이 단가 위에 있지 않아요');
      // 같은 단말이 두 블록에 있어요: 조건 고르기, 처음은 맨 위 블록 줄. 둘째 블록에는 '가상폰 A 중가 69,000원'처럼 이름 끝에
      // 조건을 붙인 줄도 있어서 셋이에요(설치 전 점검 SRVSALES-3).
      check((await pg.locator('#pb-row option').count()) === 3, '조건 고르기가 세 줄이 아니에요');
      // row_labels(마지막 점검 4): 조건 고르기 글은 단가표 이름으로 시작해요(블록 머리 줄 번호 없음).
      const rowOpts = await pg.locator('#pb-row option').allTextContents();
      check(rowOpts.every(t => t.startsWith('가상폰 A')) && new Set(rowOpts).size === 3 && rowOpts.includes('가상폰 A 중가 69,000원'),
        `조건 고르기 글이 달라요(${rowOpts.join(' / ')})`);
      check((await pg.locator('#pb-row').inputValue()) === '6', '처음 고른 조건 줄이 맨 위 블록이 아니에요');
      // box_notes(점검 CONSULT-11): 상담 요금제(3만~7만)에 맞는 조건이 없어 맨 위 조건(109,000원)을 저절로 골랐어요 → 칸에 알림 줄 둘(막지 않아요).
      await box.locator('.pb-note', { hasText: '요금제에 맞는 조건이 없어 맨 위 조건을 보여요' }).waitFor({ timeout: 5_000 });
      const lowNote = await box.locator('.pb-note', { hasText: '보다 낮아요' }).textContent();
      check(/^상담 요금제\(월 [\d,]+원\)가 조건 요금제\(월 109,000원\)보다 낮아요$/.test(lowNote), `요금제가 낮다는 알림 줄이 달라요(${lowNote})`);
      // 부가: 모두 끄면 안 든 부가 +7만(가상부가3은 금액 없이 문의) · 받을 금액 0원 → 가상부가1 가입 → -5만, 돌려줄 금액.
      const adds = box.getByRole('group', { name: '단가표 부가서비스' }).getByRole('checkbox');
      check((await adds.count()) === 3, `서울 SK 부가 체크가 ${await adds.count()}개예요`);
      const allOff = async () => {
        for (let i = 0; i < (await adds.count()); i += 1) await adds.nth(i).uncheck();
      };
      await allOff();
      await waitPb('.pb-unjoined .pb-v', '+7만 · 추가금 문의 1개');
      await waitPb('.pb-total .pb-v', '0원');
      await box.getByRole('checkbox', { name: /^가상부가1 / }).check();
      await waitPb('.pb-unjoined .pb-v', '+2만 · 추가금 문의 1개');
      await waitPb('.pb-total .pb-v', '-5만');
      check((await pbText('.pb-back')) === '→ 손님에게 돌려줄 금액 50,000원', `돌려줄 금액 줄이 달라요(${await pbText('.pb-back')})`);
      // 공통 조건(관리자 설정 '할부' +5만): 처음엔 꺼져 있고, 켜면 합계에 더해요.
      const inst = box.getByRole('checkbox', { name: '할부 (+5만)' });
      check(!(await inst.isChecked()), '공통 조건이 처음부터 켜져 있어요');
      await inst.check();
      await waitPb('.pb-total .pb-v', '0원');
      // row_change: 조건 줄을 둘째 블록(17줄, 20만)으로 바꾸면 그 줄 단가 · 고른 부가와 공통 조건은 그대로예요.
      // 부가 체크를 바꿔 다시 그려도 고른 줄이 그대로이고, 맨 위 줄로 돌아오면 처음 값이에요.
      // tier_tail_row(설치 전 점검 SRVSALES-3): 이름 끝에 '중가 69,000원'이 붙은 줄(16줄, 1만)도 골라 그 줄 단가로 계산해요.
      await pg.locator('#pb-row').selectOption('16');
      await waitPb('.pb-base .pb-v', '1만');
      check((await pbText('.pb-what')) === 'SK 번호이동 · 가상폰 A 중가 69,000원', `중가 줄을 고른 칸 머리 글이 달라요(${await pbText('.pb-what')})`);
      // 그 줄의 월정액은 블록 머리(SK는 적혀 있지 않아요)가 아니라 이름에 적힌 69,000원이에요: 더 싼 상담 요금제면 알려요(새 눈 검토 SRVSALES-3).
      const planWon = /월 ([\d,]+)원\)가 조건/.exec(lowNote)[1];
      const tierLow = Number(planWon.replace(/,/g, '')) < 69000 ? [`상담 요금제(월 ${planWon}원)가 조건 요금제(월 69,000원)보다 낮아요`] : [];
      const tierNotes = await box.locator('.pb-note', { hasText: '요금제' }).allTextContents();
      check(JSON.stringify(tierNotes) === JSON.stringify(tierLow), `중가 줄을 고른 알림 줄이 '${tierNotes.join(' / ')}'예요('${tierLow.join()}'이어야 해요)`);
      await pg.locator('#pb-row').selectOption('17');
      await waitPb('.pb-base .pb-v', '20만');
      await waitPb('.pb-total .pb-v', '27만');
      // 손으로 고른 조건(월정액이 없는 블록)에는 요금제 알림 줄이 없어요.
      check((await box.locator('.pb-note', { hasText: '요금제' }).count()) === 0, '손으로 고른 조건인데 요금제 알림 줄이 남았어요');
      check(await inst.isChecked(), '조건 줄을 바꾸자 공통 조건이 꺼졌어요');
      await box.getByRole('checkbox', { name: /^가상부가1 / }).uncheck();
      await waitPb('.pb-unjoined .pb-v', '+7만 · 추가금 문의 1개');
      await waitPb('.pb-total .pb-v', '32만');
      check((await pg.locator('#pb-row').inputValue()) === '17', '부가 체크를 바꿨더니 고른 조건 줄이 처음 줄로 돌아갔어요');
      await box.getByRole('checkbox', { name: /^가상부가1 / }).check();
      await pg.locator('#pb-row').selectOption('6');
      await waitPb('.pb-base .pb-v', '-7만');
      await waitPb('.pb-total .pb-v', '0원');
      // keeps_key_focus(설치 전 점검 PCCONSULT-11): 키보드로 체크(Space)하거나 조건 줄 · 지역을 바꾸면(↓) 칸을 다시 그려도 커서가 그 칸에
      // 남아요(사라지면 체크마다 화면 맨 위부터 Tab을 다시 눌러야 해요). 커서가 칸 밖에 있을 때는 끌어오지 않아요.
      {
        const at = () => pg.evaluate(() => {
          const e = document.activeElement;
          const l = e && e.closest('.pb-check');
          return `${(e && e.id) || (l && l.textContent) || (e && e.tagName)}${e && e.type === 'checkbox' ? (e.checked ? ' 켬' : ' 끔') : ''}`;
        });
        for (const group of ['단가표 공통 조건', '단가표 부가서비스']) {
          const cb = box.getByRole('group', { name: group }).getByRole('checkbox').first();
          const text = await cb.evaluate(e => e.closest('label').textContent);
          const was = await cb.isChecked();
          await cb.focus();
          for (const on of [!was, was]) {
            await pg.keyboard.press('Space');
            check((await at()) === `${text} ${on ? '켬' : '끔'}`, `${group}: '${text}'에서 Space를 눌렀더니 커서가 '${await at()}'에 있어요`);
          }
        }
        await pg.locator('#pb-row').focus();
        for (const [key, row] of [['ArrowDown', '16'], ['ArrowDown', '17'], ['ArrowUp', '16'], ['ArrowUp', '6']]) {
          await pg.keyboard.press(key);
          check((await pg.locator('#pb-row').inputValue()) === row && (await at()) === 'pb-row',
            `조건 고르기에서 ${key}를 눌렀더니 줄 ${await pg.locator('#pb-row').inputValue()}, 커서 '${await at()}'예요(${row}줄 · 조건 고르기여야 해요)`);
        }
        await pg.locator('#plan').focus();
        await pg.evaluate(() => { document.querySelector('#csPrice .pb-total').id = 'pb-seen'; });
        await focus();
        await pg.waitForFunction(() => !document.getElementById('pb-seen'));
        check((await at()) === 'plan', `단가표 칸을 다시 그리자 커서가 요금제 칸에서 '${await at()}'(으)로 옮겨 갔어요`);
        await waitPb('.pb-total .pb-v', '0원');
      }

      // keeps_seen_table_until_reload: 관리자가 새 판(3)을 올려도 칸은 본 판(1) + 알림 줄. [새로 보기]를 눌러야 바꿔요.
      const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gp-pb-')), 'price-test.xlsx');
      await server.command(`price book ${file}`);
      // stale_names_after_upload(점검 ADMIN-4): 설정에 지금 단가표에 없는 기종 이름(빈칸 하나 차이)이 있으면
      // 올린 결과 맨 위와 설정의 그 줄에 알려요(경고만, 저장은 그대로예요).
      const extraWas = (await ap.evaluate(() => fetch('/pc/api/price/conf', { cache: 'no-store' }).then(r => r.json()))).extra;
      check((await putConf({ extra: [...extraWas, { car: 'KT', agency: 'AB', name: '가상폰  A', typ: 'all', fee: 77000, add: 10000, memo: '' }] })) === 200,
        '단가표에 없는 이름의 추가 조건 저장이 되지 않았어요');
      await ap.getByRole('link', { name: '자료', exact: true }).click();
      await ap.locator('#sdPrice .pv-conf').waitFor();
      // up_msg_stale_only(점검 ADMIN-2): 결과 상자의 경고가 '없는 이름'뿐이어도 알림 글이 경고로 끝나요. 지어낸 파일은
      // 세종 탭이 없고 앞에서 올린 것과 같은 파일이라, 서버 답에서 그 두 경고거리만 지워(세종 요약을 넣고 same_as 를
      // 비워) 없는 이름 경고만 남겨요.
      const upApi = '**/pc/api/price-tables';
      await ap.route(upApi, async r => {
        if (r.request().method() !== 'POST') return r.continue();
        const resp = await r.fetch();
        const j = await resp.json();
        j.summary['세종'] = j.summary['충청'];
        j.same_as = null;
        return swap(r, { response: resp, json: j });
      });
      await ap.locator('#pv-file').setInputFiles(file);
      await ap.locator('dialog[open]').getByRole('button', { name: '예' }).click();
      await ap.locator('#sdPriceMsg').getByText(/^단가표 판 3을\(를\) 올렸어요/).waitFor();
      const staleWarn = ap.locator('#sdPrice .pv-result > p.pv-warn', { hasText: '추가 조건에 지금 단가표에 없는 이름이 있어요' });
      await staleWarn.waitFor();
      await ap.unroute(upApi);
      check((await staleWarn.textContent()) === '추가 조건에 지금 단가표에 없는 이름이 있어요: KT 가상폰  A. 아래 단가표 설정에서 고쳐 주세요',
        `올린 결과의 없는 이름 경고 글이 달라요(${await staleWarn.textContent()})`);
      const upWarns = await ap.locator('#sdPrice .pv-result > p.pv-warn').allTextContents();
      check(upWarns.length === 1, `없는 이름 경고만 남긴 답인데 경고 줄이 하나가 아니에요(${upWarns.join(' / ')})`);
      check((await ap.locator('#sdPriceMsg').textContent()) === '단가표 판 3을(를) 올렸어요. 지금부터 이 판을 써요. 아래 경고를 확인해 주세요',
        `경고가 없는 이름뿐일 때 올린 뒤 알림 글이 달라요(${await ap.locator('#sdPriceMsg').textContent()})`);
      const staleRows = ap.locator('#sdPrice .pv-extra tbody tr');
      check((await staleRows.count()) === extraWas.length + 1 && (await staleRows.last().locator('.pv-stale').isVisible())
        && (await staleRows.first().locator('.pv-stale').isHidden()), '설정의 없는 이름 줄 표시가 달라요');
      check((await putConf({ extra: extraWas })) === 200, '추가 조건 되돌리기 저장이 되지 않았어요');
      await focus();
      await box.locator('.pb-new', { hasText: '새 단가표가 있어요' }).waitFor();
      check((await box.getAttribute('data-table')) === '1', '새 판이 올라오자 칸이 조용히 새 판으로 바뀌었어요');
      check((await pbText('.pb-total .pb-v')) === '0원' && (await inst.isChecked()), '새 판 알림 뒤 고른 것이 바뀌었어요');
      await box.getByRole('button', { name: '새로 보기' }).click();
      await pg.waitForFunction(() => document.querySelector('#csPrice').dataset.table === '3');
      check((await box.locator('.pb-new').count()) === 0, '[새로 보기] 뒤에도 새 판 알림이 남았어요');
      check(!(await box.getByRole('checkbox', { name: '할부 (+5만)' }).isChecked()), '[새로 보기] 뒤 공통 조건이 남았어요');

      // region_off: 다산을 '안 씀'으로 → 한 줄 까닭, 지역 고르기 없음. 다시 서울로.
      check((await putConf({ region: { [String(dasan)]: 'off' } })) === 200, '다산 지역 안 씀 저장이 되지 않았어요');
      await focus();
      await box.locator('.pb-why', { hasText: '이 매장은 단가표를 쓰지 않아요' }).waitFor();
      check((await pg.locator('#pb-region').count()) === 0, '단가표를 쓰지 않는 매장인데 지역 고르기가 있어요');
      // region_missing(점검 ADMIN-1): 다산을 세종으로 → 지어낸 판에는 세종 시세표가 없어요. 서울 가격으로 넘어가지 않고
      // 한 줄 까닭만 보이고, 지역 고르기 · 금액이 없어요.
      check((await putConf({ region: { [String(dasan)]: '세종' } })) === 200, '다산 지역 세종 저장이 되지 않았어요');
      await focus();
      await box.locator('.pb-why', { hasText: '이 단가표에 세종 시세표가 없어요. 관리자에게 알려 주세요' }).waitFor();
      check((await pg.locator('#pb-region').count()) === 0 && (await box.locator('.pb-base, .pb-total').count()) === 0,
        '매장 지역 시세표가 없는 판인데 다른 지역 단가가 보여요');
      check((await putConf({ region: { [String(dasan)]: '서울' } })) === 200, '다산 지역 서울 저장이 되지 않았어요');
      await focus();
      await waitPb('.pb-base .pb-v', '-7만');

      // load_resets_box(설치 전 점검 PCCONSULT-1): 즐겨찾기 · 최근 견적 [불러오기]는 다음 손님이에요. 같은 단말이어도 앞 손님에게
      // 고른 조건 줄 · 부가 · 공통 조건이 남지 않고 처음 받을 금액 그대로예요.
      {
        const conds = box.getByRole('group', { name: '단가표 공통 조건' }).getByRole('checkbox');
        const ticks = async l => {
          const out = [];
          for (let i = 0; i < (await l.count()); i += 1) out.push(await l.nth(i).isChecked());
          return out.join();
        };
        const pbNow = async () => [await pg.locator('#pb-row').inputValue(), await ticks(adds), await ticks(conds), await pbText('.pb-total .pb-v')].join(' · ');
        const first = await pbNow();
        await openLoad(pg);
        await pg.locator('#favName').fill('단가 즐겨찾기');
        await pg.getByRole('button', { name: '즐겨찾기 저장' }).click();
        await pg.locator('.cs-bar').getByRole('button', { name: '견적 복사' }).click();
        for (const [name, li] of [['즐겨찾기', pg.locator('.cs-favs li', { hasText: '단가 즐겨찾기' })], ['최근 견적', pg.locator('.cs-recent li').first()]]) {
          await conds.first().check();
          await box.getByRole('checkbox', { name: /^가상부가1 / }).check();
          await pg.locator('#pb-row').selectOption('17');
          await waitPb('.pb-base .pb-v', '20만');
          await li.getByRole('button', { name: '불러오기' }).click();
          check((await pbNow()) === first, `${name} [불러오기] 뒤에도 앞 손님이 고른 단가표 조건이 남았어요(${await pbNow()} / 처음 ${first})`);
        }
        await pg.locator('details.cs-load > summary').click();
      }

      // 지역 충청: 값 · 부가가 충청 표로. 공통 조건은 그대로 두고 부가 체크만 처음 값으로.
      await box.getByRole('checkbox', { name: '할부 (+5만)' }).check();
      await pg.locator('#pb-region').selectOption('충청');
      await waitPb('.pb-base .pb-v', '10만');
      check((await pg.locator('#pb-row').count()) === 0, '충청은 줄이 하나인데 조건 고르기가 있어요');
      check((await box.locator('.pb-line', { hasText: '조건' }).first().locator('.pb-v').textContent()) === '가상요금제 (109,000원)',
        '충청 조건 글이 달라요');
      check(await box.getByRole('checkbox', { name: '할부 (+5만)' }).isChecked(), '지역을 바꾸자 공통 조건이 꺼졌어요');
      await allOff();
      await waitPb('.pb-unjoined .pb-v', '+7만');
      await waitPb('.pb-total .pb-v', '22만');

      // reset_on_device_change: 유형을 기변으로 → 공통 조건 꺼짐 · 기변 값(지역은 고른 충청 그대로).
      await pg.locator('#typ').selectOption({ label: '기변' });
      await waitPb('.pb-base .pb-v', '11만');
      check((await pbText('.pb-what')) === 'SK 기기변경 · 가상폰 A', '기변으로 바꾼 칸 머리 글이 달라요');
      check(!(await box.getByRole('checkbox', { name: '할부 (+5만)' }).isChecked()), '유형을 바꿨는데 공통 조건이 남았어요');
      check((await pg.locator('#pb-region').inputValue()) === '충청', '유형을 바꾸자 고른 지역이 바뀌었어요');
      await shot(pg, 'price-box');

      // 390px: 칸이 판 밖으로 넘치지 않아요.
      await pg.setViewportSize({ width: 390, height: 800 });
      const pbWide = [];
      const pbJunk = [];
      await narrowCheck(pg, 'price-box', pbWide, pbJunk);
      check(pbWide.length === 0 && pbJunk.length === 0,
        `390px 단가표 칸: 밀림 ${pbWide.join(', ') || '없음'} · null·undefined·NaN 글 ${pbJunk.join(', ') || '없음'}`);
      await pg.setViewportSize({ width: 1280, height: 900 });

      step = '22. 판매 ④ [접수] 단가표 값(계획 B Task 5): agency_change_requotes · 확인 줄 · 지역 다름 · 받은 돈 경고(막지 않음) · 남은 값 = 화면 · 상세 단가표 기준';
      {
        // 추가 조건: SK · AB · 가상폰 A · 이동. 지어낸 상담 요금제(3만~7만 다섯) 모두 +15만이라 지금 요금제 하나와 맞아요.
        const fees = [30000, 40000, 50000, 60000, 70000];
        check((await putConf({ extra: fees.map(fee => ({ car: 'SK', agency: 'AB', name: '가상폰 A', typ: 'mnp', fee, add: 150000, memo: '' })) })) === 200,
          '추가 조건 저장이 되지 않았어요');
        await pg.locator('#typ').selectOption({ label: '이동' });
        await focus();
        // 지역은 고른 충청 그대로: 충청 이동 10만, 부가 모두 끄면 +7만 → 17만(대리점을 고르기 전엔 추가 조건 없음).
        await waitPb('.pb-base .pb-v', '10만');
        await allOff();
        await waitPb('.pb-total .pb-v', '17만');
        check((await box.locator('.pb-extra').count()) === 0, '대리점을 고르기 전인데 추가 조건이 보여요');
        const ss = pg.locator('section.slip');
        const go = ss.getByRole('button', { name: '접수', exact: true });
        await go.click();
        await pg.locator('#slip-cust-name').fill('단가손님');
        await pg.locator('#slip-cust-phone').fill('010-3333-4444');
        await pg.locator('#slip-cust-rrn').fill('900101-1000000');
        // agency_change_requotes(Review Focus 4): 접수 칸에서 대리점 AB → 칸에 추가 조건 줄 · 합계 +15만.
        await pg.locator('#slip-deal-agency').selectOption('AB');
        await box.locator('.pb-extra').waitFor({ timeout: 5_000 });
        const exText = await box.locator('.pb-extra .pb-v').textContent();
        check(/^\d{2},000 요금제 \+15만$/.test(exText), `추가 조건 줄이 달라요(${exText})`);
        await waitPb('.pb-total .pb-v', '32만');
        await pg.locator('#slip-deal-prev_car').selectOption('KT');
        await ss.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
        await pg.locator('#slip-deal-cash_in').fill('100000');
        await go.click();
        const sum = ss.locator('.slip-sum');
        await sum.waitFor();
        const sumRow = () => sum.locator('tr', { hasText: '단가표 기준 받을 금액' }).locator('td').textContent();
        check((await sumRow()) === '32만', `확인 한 장의 단가표 줄이 달라요(${await sumRow()})`);
        // 경고 둘(막지 않음): 매장(다산 = 서울)과 다른 시세표(충청) · 받은 돈 다름.
        const warns = await sum.locator('.slip-price-warn').allTextContents();
        check(warns.includes('매장 지역(서울)과 다른 시세표(충청)예요'), `지역 다름 경고가 없어요(${warns.join(' / ')})`);
        check(warns.includes('단가표 기준 받을 금액 320,000원과 받은 돈 100,000원이 달라요'), `받은 돈 경고가 없어요(${warns.join(' / ')})`);
        // 칸의 알림 줄(점검 CONSULT-11)도 확인 한 장에 경고로 붙어요: 상담 요금제가 조건 요금제(109,000원)보다 낮아요.
        check(warns.some(w => /^상담 요금제\(월 [\d,]+원\)가 조건 요금제\(월 109,000원\)보다 낮아요$/.test(w)), `요금제가 낮다는 경고가 없어요(${warns.join(' / ')})`);
        // 오늘 판이 아니라는 줄(점검 CONSULT-13)은 칸에만 보이고 확인 한 장 경고에는 넣지 않아요.
        check((await box.locator('.pb-old').count()) === 1 && !warns.some(w => w.includes('오늘 올린 단가표가 아니에요')),
          `오늘 판이 아니라는 줄이 확인 한 장 경고에 들어갔어요(${warns.join(' / ')})`);
        check(await sum.getByRole('button', { name: '접수 확정' }).isEnabled(), '경고가 있다고 [접수 확정]이 잠겼어요(경고만 해야 해요)');
        // usim_only_drops_price(전체 점검 SLIP-1): [유심만]을 켜면 상담에서 자리만 채운 단말의 값이 확인 한 장에서 빠지고
        // (상품 줄 '유심만' · 결제 · 할부원금 · 단가표 줄 · 경고 없음) 보내는 몸에 단가표 값(price)이 없어요. 끄면 그대로 돌아와요.
        await pg.locator('#slip-deal-usim_only').check();
        await sum.waitFor({ state: 'detached', timeout: 5_000 });
        await go.click();
        await sum.waitFor();
        const usimRows = Object.fromEntries(await sum.locator('table.slip-sum-t tr').evaluateAll(trs =>
          trs.map(tr => [tr.querySelector('th').textContent, tr.querySelector('td').textContent])));
        check(usimRows['상품'] === 'SK 이동 · 유심만' && usimRows['일련번호'] === '유심만',
          `유심만 확인 한 장의 상품 · 일련번호 줄이 달라요(${usimRows['상품']} / ${usimRows['일련번호']})`);
        check(!('결제' in usimRows) && !('할부원금' in usimRows) && !('현금가' in usimRows) && !('단가표 기준 받을 금액' in usimRows),
          `유심만 확인 한 장에 단말 금액 줄이 남았어요(${Object.keys(usimRows).join(' · ')})`);
        check((await sum.locator('.slip-price-warn').count()) === 0, '유심만 접수인데 단가표 경고가 보여요');
        // usim_sum_survives_redraw(전체 점검 SLIP-1): 유심만 확인 한 장은 단가표 칸에서 체크를 켰다 꺼도(칸과 상담이 다시 그려져요)
        // 닫히지 않아요. 보낼 몸에 단가표 값이 없어서 칸의 값이 바뀌어도 보낼 값은 그대로예요(유심만이 아니면 아래처럼 닫혀요).
        await box.getByRole('checkbox', { name: '할부 (+5만)' }).check();
        await waitPb('.pb-total .pb-v', '37만');
        check((await sum.count()) === 1, '유심만 확인 한 장이 단가표 칸의 체크를 켜자 닫혔어요');
        await box.getByRole('checkbox', { name: '할부 (+5만)' }).uncheck();
        await waitPb('.pb-total .pb-v', '32만');
        check((await sum.count()) === 1 && (await sum.getByRole('button', { name: '접수 확정' }).isEnabled()), '유심만 확인 한 장이 단가표 칸을 다시 그리자 닫혔어요');
        let usimBody = null;
        // 서버에는 남기지 않아요(뒤 걸음의 접수 수를 바꾸지 않게): 보낸 몸만 잡고 지어낸 거절을 줘요.
        await pg.route('**/pc/api/slips', r => {
          if (r.request().method() !== 'POST') return r.continue();
          usimBody = r.request().postDataJSON();
          return r.fulfill({ status: 400, contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'bad_request', message: '시험이라 받지 않아요' } }) });
        });
        await sum.getByRole('button', { name: '접수 확정' }).click();
        await ss.locator('.slip-err', { hasText: '시험이라 받지 않아요' }).waitFor({ timeout: 5_000 });
        await pg.unroute('**/pc/api/slips');
        check(!!usimBody && usimBody.deal.usim_only === true && !('price' in usimBody),
          `유심만 접수에 단가표 값을 붙여 보냈어요(${JSON.stringify(usimBody && { usim_only: usimBody.deal.usim_only, price: 'price' in usimBody })})`);
        await pg.locator('#slip-deal-usim_only').uncheck();
        await go.click();
        await sum.waitFor();
        check((await sumRow()) === '32만', `유심만을 끈 뒤 단가표 줄이 돌아오지 않았어요(${await sumRow()})`);
        // 칸에서 체크를 바꾸면 확인 한 장은 닫혀요(보낼 값이 바뀌었으니까요).
        await box.getByRole('checkbox', { name: '할부 (+5만)' }).check();
        await sum.waitFor({ state: 'detached', timeout: 5_000 });
        await waitPb('.pb-total .pb-v', '37만');
        await go.click();
        await sum.waitFor();
        check((await sumRow()) === '37만', `다시 연 확인 한 장 금액이 달라요(${await sumRow()})`);
        const posted = pg.waitForResponse(r => r.request().method() === 'POST' && /\/pc\/api\/slips$/.test(r.url()));
        await sum.getByRole('button', { name: '접수 확정' }).click();
        const res = await posted;
        check(res.status() === 200, `단가표 값을 붙인 접수가 ${res.status()}로 끝났어요`);
        const sentPrice = res.request().postDataJSON().price;
        check(!!sentPrice && sentPrice.table_id === 3 && sentPrice.region === '충청' && sentPrice.row === 6 && sentPrice.typ === 'mnp'
          && sentPrice.conds.length === 1 && sentPrice.conds[0] === '할부',
        `보낸 단가표 값이 달라요(${JSON.stringify(sentPrice && { t: sentPrice.table_id, r: sentPrice.region, row: sentPrice.row, typ: sentPrice.typ, conds: sentPrice.conds })})`);
        const slipNo = (await res.json()).slip.no;
        // 서버가 다시 계산해 남긴 값 = 화면 금액(37만).
        const kept = await ap.evaluate(no => fetch(`/pc/api/slips/${encodeURIComponent(no)}`, { cache: 'no-store' }).then(r => r.json()), slipNo);
        const kp = kept.slip.price;
        check(!!kp && kp.total === 370000 && kp.extra.length === 1 && kp.conds.length === 1 && kp.conds[0].add === 50000,
          `서버에 남은 단가표 값이 화면과 달라요(${JSON.stringify(kp && { total: kp.total, extra: kp.extra.length, conds: kp.conds })})`);
        // [내 접수] 상세: '단가표 기준' 표(서버가 남긴 값).
        await pg.evaluate(() => { location.hash = '#myslips'; });
        await pg.locator('table.slips button.link', { hasText: slipNo }).click();
        const dlg = pg.locator('dialog.slip-detail[open]');
        await dlg.waitFor();
        check((await dlg.locator('h3', { hasText: '단가표 기준' }).count()) === 1, '접수 상세에 단가표 기준 제목이 없어요');
        const facts = Object.fromEntries(await dlg.locator('table.slip-price tr').evaluateAll(trs =>
          trs.map(tr => [tr.querySelector('th').textContent, tr.querySelector('td').textContent])));
        check(facts['받을 금액'] === '37만', `상세 받을 금액이 달라요(${facts['받을 금액']})`);
        check(/^\d{2}-\d{2} \d{2}:\d{2} 저장 판 · 충청$/.test(facts['단가표'] || ''), `상세 단가표 줄이 달라요(${facts['단가표']})`);
        check(facts['기종'] === 'SK 번호이동 · 가상폰 A', `상세 기종 줄이 달라요(${facts['기종']})`);
        check(/^\d{2},000 요금제 \+15만$/.test(facts['추가 조건'] || ''), `상세 추가 조건 줄이 달라요(${facts['추가 조건']})`);
        check(facts['공통 조건'] === '할부 +5만', `상세 공통 조건 줄이 달라요(${facts['공통 조건']})`);
        await dlg.getByRole('button', { name: '닫기' }).click();
        await pg.evaluate(() => { location.hash = '#consult'; });
        await pg.locator('#sk').waitFor();

        // new_consult_region_back(마지막 점검 2): [새 상담]이면 손으로 고른 지역(충청)을 버리고 매장 지역(다산 = 서울)으로.
        await pg.locator('#csResult').getByRole('button', { name: '새 상담', exact: true }).click();
        await pickQuote(pg);
        await pg.locator('#typ').selectOption({ label: '이동' });
        await box.locator('.pb-base').waitFor();
        const backRegion = await pg.locator('#pb-region').inputValue();
        check(backRegion === '서울', `[새 상담] 뒤 단가표 지역이 ${backRegion}예요(매장 지역 서울이어야 해요)`);
        await waitPb('.pb-base .pb-v', '-7만');
        // no_warn_when_all_match(전체 점검 2차 MTEST-4): 매장 지역(서울) · 손으로 고른 조건(월정액이 없는 둘째 블록 17줄) · 받은 돈 =
        // 받을 금액이면 칸의 알림 줄도, 확인 한 장의 단가표 경고도 없어요(늘 붙는 경고에 무뎌지지 않게). 아래 거절 시험이 이 접수를 이어 써요.
        await pg.locator('#pb-row').selectOption('17');
        await waitPb('.pb-base .pb-v', '20만');
        check((await box.locator('.pb-note').count()) === 0,
          `손으로 고른 조건 · 매장 지역인데 칸에 알림 줄이 있어요(${(await box.locator('.pb-note').allTextContents()).join(' / ')})`);
        // price_refused_still_sends(마지막 점검 5): 서버가 단가표 값만 받지 않으면(400 price) 값을 빼고 다시 보내 접수는 돼요.
        let refused = 0;
        await pg.route('**/pc/api/slips', r => {
          if (r.request().method() !== 'POST' || !r.request().postDataJSON().price) return r.continue();
          refused += 1;
          return r.fulfill({ status: 400, contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'bad_request', field: 'price', message: '단가표 값을 다시 확인해 주세요' } }) });
        });
        await go.click();
        await pg.locator('#slip-cust-name').fill('단가손님');
        await pg.locator('#slip-cust-phone').fill('010-3333-4444');
        await pg.locator('#slip-cust-rrn').fill('900101-1000000');
        await pg.locator('#slip-deal-agency').selectOption('AB');
        await pg.locator('#slip-deal-prev_car').selectOption('KT');
        await ss.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
        // (위 no_warn_when_all_match) 받은 돈을 칸의 받을 금액과 같게 적어요.
        const allTotal = await pbText('.pb-total .pb-v');
        const allMan = /^(\d+)만$/.exec(allTotal || '');
        check(!!allMan, `받을 금액 글이 만 단위가 아니에요(${allTotal})`);
        await pg.locator('#slip-deal-cash_in').fill(String(allMan ? Number(allMan[1]) * 10000 : 0));
        await go.click();
        await sum.waitFor();
        const allWarns = await sum.locator('.slip-price-warn').allTextContents();
        check(allWarns.length === 0 && (await box.locator('.pb-note').count()) === 0,
          `같은 지역 · 같은 돈 · 손으로 고른 조건인데 경고가 있어요(${allWarns.join(' / ')})`);
        const resent = pg.waitForResponse(r => r.request().method() === 'POST' && /\/pc\/api\/slips$/.test(r.url()) && r.status() === 200);
        await sum.getByRole('button', { name: '접수 확정' }).click();
        const res2 = await resent;
        check(refused === 1 && !('price' in res2.request().postDataJSON()), `단가표 값 거절 뒤 값을 빼고 다시 보내지 않았어요(거절 ${refused}번)`);
        await ss.locator('.slip-done .cs-warn', { hasText: '단가표 값은 서버가 받지 않아 빼고 접수했어요' }).waitFor({ timeout: 5_000 });
        await pg.unroute('**/pc/api/slips');

        // fail_keeps_retry_on_passive_redraw(마지막 점검 1): 단가표를 못 받은 채(새로 고침 · 받기 막힘) 보낸 접수가 서버에
        // 닿지 않은 뒤, 칸이 값을 받고 새 자료로 상담이 다시 그려져도 [다시 보내기]는 그대로 같은 req(값 없이)예요.
        await pg.route(priceUrl, r => r.abort());
        await pg.reload();
        await pg.locator('#sk').waitFor();
        await pickQuote(pg);
        await pg.locator('#typ').selectOption({ label: '이동' });
        await box.locator('.pb-why', { hasText: '단가표를 받지 못했어요' }).waitFor();
        const failPosts = [];
        await pg.route('**/pc/api/slips', r => {
          if (r.request().method() !== 'POST') return r.continue();
          failPosts.push(r.request().postDataJSON());
          return r.abort();
        });
        await go.click();
        await pg.locator('#slip-cust-name').fill('단가손님셋');
        await pg.locator('#slip-cust-phone').fill('010-3333-4444');
        await pg.locator('#slip-cust-rrn').fill('900101-1000000');
        await pg.locator('#slip-deal-agency').selectOption('AB');
        await pg.locator('#slip-deal-prev_car').selectOption('KT');
        await ss.getByRole('button', { name: '일련번호는 개통실이 채워요' }).click();
        await pg.locator('#slip-deal-cash_in').fill('100000');
        await go.click();
        await sum.waitFor();
        await sum.getByRole('button', { name: '접수 확정' }).click();
        const retryP = ss.getByRole('button', { name: '다시 보내기' });
        const retryOn = () => pg.waitForFunction(() => {
          const b = [...document.querySelectorAll('section.slip button')].find(x => x.textContent === '다시 보내기');
          return b && !b.disabled;
        });
        await retryOn();
        await pg.unroute(priceUrl);
        await focus();
        await box.locator('.pb-total').waitFor({ timeout: 5_000 });
        await server.command('sales bump LGUPLUS 60000');
        await pg.locator('.cs-head').getByRole('button', { name: '다시 확인' }).dispatchEvent('click');
        await pg.locator('.cs-banner').waitFor({ timeout: 5_000 });
        await pg.waitForTimeout(300);
        check((await retryP.count()) === 1, '단가표를 받은 뒤 새 자료로 다시 그려지자 [다시 보내기]가 사라졌어요');
        await retryP.click();
        await retryOn();
        check(failPosts.length === 2 && failPosts[1].req === failPosts[0].req && !('price' in failPosts[1]),
          `다시 그린 뒤 [다시 보내기]가 같은 req가 아니에요(${failPosts.map(b => `${b.req.slice(0, 4)}:${'price' in b}`).join(' / ')})`);
        // box_change_in_fail_reopens: 판매사가 칸에서 손으로 바꾸면(지역) 보낼 값이 바뀌어 고치기로 돌아가고 새 req예요.
        await pg.locator('#pb-region').selectOption('충청');
        await sum.waitFor({ state: 'detached', timeout: 5_000 });
        check((await retryP.count()) === 0, '칸에서 지역을 바꿨는데 [다시 보내기]가 그대로예요');
        check((await ss.locator('.slip-unsure').count()) === 1, '칸을 바꾼 뒤 [내 접수] 확인 줄이 없어요');
        await pg.unroute('**/pc/api/slips');
        const posted3 = pg.waitForResponse(r => r.request().method() === 'POST' && /\/pc\/api\/slips$/.test(r.url()));
        await go.click();
        await sum.waitFor();
        await sum.getByRole('button', { name: '접수 확정' }).click();
        const res3 = await posted3;
        const b3 = res3.request().postDataJSON();
        check(res3.status() === 200 && b3.req !== failPosts[0].req && !!b3.price && b3.price.region === '충청',
          `칸을 바꾼 뒤 접수가 새 req · 충청 값이 아니에요(${res3.status()} · ${b3.price ? b3.price.region : '-'})`);
        await ss.locator('.slip-done').waitFor();

        // sole_agency_reaches_price_box(전체 점검 UX-8): 하나뿐이라 저절로 고른 대리점도 단가표 칸에 닿아요(사람이 고르지 않아도
        // 그 대리점의 추가 조건 줄이 보여요). 통신사를 바꾸면 대리점이 따라 바뀌고(KT는 CD) 앞 대리점의 추가 조건은 사라졌다가,
        // 돌아오면 다시 보여요. SK 대리점은 이제 둘(AB · GH)이라, 목록 답에서 SK를 AB 하나로 바꿔서 봐요.
        const soleLists = '**/pc/api/slips/lists';
        await pg.route(soleLists, async r => {
          const res = await r.fetch();
          const j = await res.json();
          j.agencies = { ...j.agencies, SK: ['AB'] };
          await swap(r, { response: res, json: j });
        });
        const agencyIs = want => pg.waitForFunction(w => {
          const a = document.getElementById('slip-deal-agency');
          return !!a && a.value === w;
        }, want);
        await ss.getByRole('button', { name: '새 손님 접수', exact: true }).click();
        await agencyIs('AB');
        await box.locator('.pb-extra').waitFor({ timeout: 5_000 });
        await pg.locator('#car').selectOption('KT');
        await pg.locator('#devq').fill('');
        await pg.locator('#devq').pressSequentially('시험');
        await pg.locator('.cs-list .cs-list-item').first().click();
        await pg.locator('#csResult .cs-opt strong').first().waitFor();
        await agencyIs('CD');
        check((await box.locator('.pb-extra').count()) === 0, 'KT로 바꿨는데 SK 대리점(AB)의 추가 조건이 단가표 칸에 남았어요');
        await pickQuote(pg);
        await pg.locator('#typ').selectOption({ label: '이동' });
        await agencyIs('AB');
        await box.locator('.pb-extra').waitFor({ timeout: 5_000 });
        await pg.unroute(soleLists);
      }

      // second_hidden: 세컨 · 유선 상담에는 칸이 없어요.
      await pg.locator('#sk').selectOption('s');
      await box.waitFor({ state: 'hidden' });
      await pg.locator('#sk').selectOption('w');
      check(await box.isHidden(), '유선 상담에 단가표 칸이 보여요');
      check((await pg.locator('#app .error').count()) === 0, '단가표 칸 시험 뒤 오류 글이 보여요');
      await closeChecked(ps.context, pg, '단가표 칸 직원');
      await closeChecked(pa.context, ap, '단가표 칸 관리자');
    }

    step = '10. 끼워 넣기·CSP·오류';
    check(fix2.length === 0, `2차 점검 고침 ${fix2.length}개가 틀려요: ${fix2.join(' | ')}`);
    check((await page.evaluate(() => window.__gp_pwned)) === undefined, '나쁜 글이 실행됐어요');
    const csp = await page.evaluate(() => window.__gp_csp.length);
    check(csp === 0, `CSP 위반 ${csp}개`);
    check(errors.length === 0, `화면 오류 ${errors.length}개: ${errors.join(' | ')}`);
    const injected = await page.evaluate(() => document.querySelector('#app b, #app img[src="x"], #app script') === null);
    check(injected, '나쁜 글이 요소가 됐어요');

    console.log('PC E2E 통과');
    await browser.close();
    browser = null;
    await server.stop();
    return 0;
  } catch (e) {
    const full = String((e && e.message) || e);
    const why = e instanceof StepError ? e.message : full.split('\n')[0];
    // 기다리다 멈춘 것이면 무엇을 기다렸는지도 한 줄(Playwright 호출 기록의 'waiting for …').
    const at = e instanceof StepError ? '' : (full.split('\n').find(l => /waiting for /.test(l)) || '').trim();
    console.log(`실패: ${step} — ${why}${at ? ` · ${at}` : ''}`);
    // 멈춘 때의 화면들: 어느 주소에서 무슨 알림이 떠 있었는지(시험 자료뿐이에요)
    for (const p of browser ? browser.contexts().flatMap(c => c.pages()) : []) {
      const seen = p.evaluate(() => `${location.hash} [${[...document.querySelectorAll('.toast, dialog[open] h2')].map(x => x.textContent).join(' | ')}] ${document.activeElement && document.activeElement.id} · 마지막 알림: ${(window.__gp_said || []).slice(-4).join(' | ')}`);
      console.log(`  화면: ${String(await Promise.race([seen, new Promise(r => { setTimeout(r, 2000, '답이 없어요'); })]).catch(() => '닫혔어요')).slice(0, 400)}`);
    }
    if (browser) await browser.close().catch(() => {});
    await server.stop();
    return 1;
  }
}

main().then(code => process.exit(code));
