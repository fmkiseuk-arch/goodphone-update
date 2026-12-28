// 안드로이드 시험의 도우미: 가상 폰(adb · uiautomator) · 웹뷰(개발자 도구) · 시험 서버 · 라벨 그림. 무엇을 보는지는 app.e2e.cjs에 있어요.
// 따로 부르기: node phone.cjs label <번호 글> <파일.png> [camera]  라벨 그림 한 장
//              node phone.cjs mask <폴더>                          글 파일의 긴 번호를 가려요
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const readline = require('node:readline');
const zlib = require('node:zlib');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 남기는 글에서 긴 번호를 가려요(8자리부터, 그리고 전화번호 꼴). 시험 값은 모두 지어낸 것이지만 버릇으로요. */
const mask = (s) => String(s).replace(/\d{8,}/g, (d) => '*'.repeat(d.length)).replace(/\b\d{2,3}-\d{3,4}-\d{4}\b/g, '***-****-****');

/** 조건이 될 때까지 물어요. fn이 참인 값을 주면 그 값을 돌려주고, 한도가 지나면 무엇을 기다렸는지 적어 던져요. */
async function until(what, fn, limit = 20_000, every = 300) {
  const end = Date.now() + limit;
  for (;;) {
    let why = '';
    try {
      const got = await fn();
      if (got) return got;
    } catch (e) {
      if (e.fatal) throw e;
      why = e.message;
    }
    if (Date.now() >= end) throw new Error(`${what}: ${Math.round(limit / 1000)}초를 기다려도 안 됐어요${why ? ` (${why})` : ''}`);
    await sleep(every);
  }
}

/** 답이 안 오면 언제까지나 기다리지 않고 던져요(멈춘 웹뷰에 매달리지 않게). */
function within(what, promise, limit = 30_000) {
  let timer = null;
  const late = new Promise((_, no) => {
    timer = setTimeout(() => no(new Error(`${what}: ${Math.round(limit / 1000)}초 안에 답이 없어요`)), limit);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** 명령 하나. 끝나면 { code, out, err }. 한도가 지나면 끄고 던져요. */
function run(cmd, args, limit = 60_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    const err = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => err.push(d));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${path.basename(cmd)} ${args.join(' ').slice(0, 120)}: ${Math.round(limit / 1000)}초 안에 끝나지 않았어요`));
    }, limit);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out: Buffer.concat(out), err: Buffer.concat(err).toString('utf8') });
    });
  });
}

// ---- 화면 나무(uiautomator dump) ----

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (
  hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : ENTITY[name] ?? all));

/** uiautomator XML → 마디 목록(글 차례대로). box는 화면 px. */
function parseNodes(xml) {
  const nodes = [];
  let depth = 0;
  for (const m of xml.matchAll(/<node((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>|<\/node>/g)) {
    if (m[1] === undefined) {
      depth -= 1;
      continue;
    }
    const a = {};
    for (const [, k, v] of m[1].matchAll(/([\w:-]+)="([^"]*)"/g)) a[k] = plain(v);
    const b = (/\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(a.bounds || '') || [0, 0, 0, 0, 0]).slice(1).map(Number);
    nodes.push({
      text: a.text || '', desc: a['content-desc'] || '', cls: a.class || '', pkg: a.package || '', id: a['resource-id'] || '',
      password: a.password === 'true', enabled: a.enabled !== 'false', depth, box: { l: b[0], t: b[1], r: b[2], b: b[3] },
    });
    if (!m[2]) depth += 1;
  }
  return nodes;
}

/** 기록에 남길 나무: 글이나 이름이 있는 마디만 한 줄씩. */
const outline = (nodes) => nodes
  .filter((n) => n.text || n.desc || n.id || /EditText|Button|WebView/.test(n.cls))
  .map((n) => `${'  '.repeat(Math.min(n.depth, 14))}${n.cls.split('.').pop()} ${[n.id && `#${n.id.split('/').pop()}`, n.text && JSON.stringify(n.text), n.desc && `(${n.desc})`,
    n.password && '비밀번호', !n.enabled && '꺼짐'].filter(Boolean).join(' ')} [${n.box.l},${n.box.t}][${n.box.r},${n.box.b}]`);

/** 마디의 글(글 칸이 비었으면 설명 칸). 웹뷰는 판에 따라 어느 쪽에든 넣어요. */
const said = (n) => (n.text || n.desc).trim();

// ---- 시스템 막대와 키보드 자리(dumpsys window) ----

const KIND = [[/^(ITYPE_)?STATUS_?BARS?$/i, 'status'], [/^(ITYPE_)?NAVIGATION_?BARS?$/i, 'nav'], [/^(ITYPE_)?IME$/i, 'ime']];

/** dumpsys window의 'InsetsSource …' 줄들 → { status, nav, ime }(화면 px). 안드로이드 11은 ITYPE_IME, 14부터는 ime로 적어요. */
function parseInsets(text) {
  const got = {};
  for (const m of text.matchAll(/InsetsSource(?:\s+id=\S+)?\s+m?[Tt]ype=(\S+)\s+m?[Ff]rame=\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]([^\n]*)/g)) {
    const kind = (KIND.find(([re]) => re.test(m[1])) || [])[1];
    if (!kind) continue;
    const box = { l: +m[2], t: +m[3], r: +m[4], b: +m[5], shown: /[Vv]isible=true/.test(m[6]) };
    if (!got[kind] || (box.shown && !got[kind].shown)) got[kind] = box;
  }
  return got;
}

/** 날것 screencap(가로 · 세로 · 꼴 머리말 뒤에 RGBA)에서 그 자리(화면의 비율)의 점 가운데 fits(빨강, 초록, 파랑)에 맞는 것의 비율(0~1). */
function share(raw, area, fits, every) {
  const w = raw.readUInt32LE(0);
  const h = raw.readUInt32LE(4);
  const head = raw.length - w * h * 4;
  if (head < 12 || head > 64) throw new Error(`screencap 꼴이 달라요(${w}×${h}, ${raw.length}바이트)`);
  let all = 0;
  let fit = 0;
  for (let y = Math.floor(h * area.t); y < h * area.b; y += every) {
    for (let x = Math.floor(w * area.l); x < w * area.r; x += every) {
      const at = head + (y * w + x) * 4;
      all += 1;
      if (fits(raw[at], raw[at + 1], raw[at + 2])) fit += 1;
    }
  }
  return all ? fit / all : 0;
}

/** 가상 폰 한 대. */
class Phone {
  constructor({ adb = process.env.GP_ADB || 'adb', serial = process.env.GP_SERIAL || 'emulator-5554', out, pkg }) {
    Object.assign(this, { bin: adb, serial, out, pkg, shots: 0, pids: new Set() });
  }

  async adb(args, { limit = 60_000, loose = false, raw = false } = {}) {
    const r = await run(this.bin, ['-s', this.serial, ...args], limit);
    if (r.code !== 0 && !loose) throw new Error(`adb ${args.join(' ').slice(0, 160)} → ${r.code}: ${mask((r.err || r.out.toString('utf8')).trim()).slice(0, 400)}`);
    return raw ? r.out : r.out.toString('utf8').replace(/\r\n/g, '\n');
  }

  sh(cmd, opts) {
    return this.adb(['shell', cmd], opts);
  }

  /** 화면 그림을 차례 번호를 붙여 남겨요. 못 찍어도 시험은 그대로 가요. */
  async shot(name) {
    this.shots += 1;
    const file = `${String(this.shots).padStart(2, '0')}-${name.replace(/[^\p{L}\p{N}]+/gu, '_')}.png`;
    try {
      const png = await this.adb(['exec-out', 'screencap', '-p'], { raw: true, limit: 30_000 });
      fs.writeFileSync(path.join(this.out, file), png);
    } catch (e) {
      return `그림 못 남김(${e.message})`;
    }
    return file;
  }

  /** 지금 화면의 나무. 화면이 바빠서("could not get idle state") 못 받으면 몇 번 더 해 봐요. */
  async nodes() {
    const file = '/data/local/tmp/gp-ui.xml';
    let last = '';
    for (let i = 0; i < 4; i += 1) {
      last = await this.sh(`rm -f ${file}; uiautomator dump ${file} > ${file}.log 2>&1; cat ${file} 2>/dev/null || cat ${file}.log`, { limit: 45_000, loose: true });
      if (last.includes('<hierarchy')) {
        this.xml = last;
        return parseNodes(last);
      }
    }
    throw new Error(`화면 나무를 못 받았어요: ${last.trim().slice(0, 200)}`);
  }

  /** 조건에 맞는 마디가 나올 때까지. */
  node(what, pred, limit = 30_000) {
    return until(what, async () => (await this.nodes()).find(pred), limit, 500);
  }

  tapAt(x, y) {
    return this.sh(`input tap ${Math.round(x)} ${Math.round(y)}`);
  }

  tap(n) {
    return this.tapAt((n.box.l + n.box.r) / 2, (n.box.t + n.box.b) / 2);
  }

  key(code) {
    return this.sh(`input keyevent ${code}`);
  }

  /** 영문 · 숫자만(한글은 웹뷰의 insertText로 넣어요). */
  type(text) {
    if (!/^[A-Za-z0-9]+$/.test(text)) throw new Error(`input text로 못 치는 글이에요: ${text}`);
    return this.sh(`input text ${text}`);
  }

  /** 커서가 있는 칸의 글을 뒤에서부터 지워요(남는 지우기는 빈 칸에서 아무 일도 안 해요). */
  erase(count) {
    return this.sh(`input keyevent KEYCODE_MOVE_END${' KEYCODE_DEL'.repeat(count)}`);
  }

  /** 맨 앞의 화면(패키지/클래스). 넘어가는 중이면 빈 글이에요. */
  async top() {
    const out = await this.sh('dumpsys activity activities', { limit: 30_000 });
    const m = /(?:topResumedActivity|mResumedActivity|ResumedActivity)[=:]\s*ActivityRecord\{\S+ \S+ ([\w.]+\/[\w.$]+)/.exec(out);
    return m ? m[1] : '';
  }

  /** 앱이 물러나고 다른 것(홈 화면)이 앞에 있어요. */
  async away() {
    const at = await this.top();
    return !!at && !at.startsWith(this.pkg);
  }

  async pid() {
    const id = (await this.sh(`pidof ${this.pkg}`, { loose: true })).trim().split(/\s+/)[0];
    if (id) this.pids.add(id);
    return id;
  }

  async insets() {
    const got = parseInsets(await this.sh('dumpsys window displays', { limit: 30_000 }));
    return got.status || got.nav || got.ime ? got : parseInsets(await this.sh('dumpsys window', { limit: 30_000 }));
  }

  async keyboard() {
    const out = await this.sh('dumpsys input_method', { limit: 30_000 });
    const shown = [...out.matchAll(/\bmInputShown=(true|false)/g)].map((m) => m[1]);
    if (shown.length) return shown.includes('true');
    const { ime } = await this.insets(); // 이 줄이 없는 판이면 키보드 자리로 봐요
    return !!(ime && ime.shown && ime.b > ime.t);
  }

  /**
   * 키보드가 떠 있으면 뒤로 가기로 내려요(없을 때 누르면 앱이 뒤로 가니 꼭 보고 눌러요). 로그인이 끝난 때처럼 스스로 내려가는 중이면 기다리고,
   * 느린 가상 폰에서 그래도 엇갈려 앱이 물러났으면 다시 앞으로 불러요.
   */
  async hideKeyboard() {
    const end = Date.now() + 2000;
    while (await this.keyboard()) {
      if (Date.now() < end) {
        await sleep(250);
        continue;
      }
      await this.key('KEYCODE_BACK');
      await until('키보드가 내려감', async () => !(await this.keyboard()), 15_000);
      await sleep(500);
      if (await this.away()) {
        await this.launch('home');
        await until('물러난 앱이 다시 앞에 나옴', async () => (await this.top()).startsWith(`${this.pkg}/`), 30_000);
      }
      return true;
    }
    return false;
  }

  async share(area, fits, every = 7) {
    return share(await this.adb(['exec-out', 'screencap'], { raw: true, limit: 30_000 }), area, fits, every);
  }

  /** 앱 화면이 시스템에 알린 막대 모양(dumpsys window의 apr=…): 'LIGHT_STATUS_BARS'면 시계를, 'LIGHT_NAVIGATION_BARS'면 아래 단추를 어두운 색으로 그려요. 화면을 못 찾으면 null. */
  async lightBars() {
    const out = await this.sh('dumpsys window windows', { limit: 30_000 });
    const mine = out.split(/^\s*Window #\d+ /m).find((w) => w.slice(0, 200).includes(`${this.pkg}/${this.pkg}.MainActivity`));
    return mine ? [...new Set(mine.match(/\bLIGHT_(?:STATUS|NAVIGATION)_BARS\b/g))] : null;
  }

  /** 켜는 말. 'home'은 홈 화면에서 그림을 누른 것과 같은 길, 다른 것은 설치 화면의 [열기]나 알림에서 켠 것과 같은 길이에요. */
  start(how) {
    return how === 'home' ? `monkey -p ${this.pkg} -c android.intent.category.LAUNCHER --pct-syskeys 0 1`
      : `am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n ${this.pkg}/.MainActivity`;
  }

  async launch(how) {
    const out = await this.sh(this.start(how), { limit: 90_000 });
    if (/Error|Exception|aborted/.test(out)) throw new Error(`앱이 안 켜져요: ${out.trim().slice(0, 300)}`);
    await until('앱이 켜짐', () => this.pid(), 30_000);
    return out;
  }

  /** 뒤로 가기 → 앱이 물러나 홈 화면이 앞에 옴 → 0.3초 뒤 다시 켜기. 컴퓨터와 주고받느라 틈이 벌어지지 않게 폰 안에서 한 번에 해요. */
  async outAndIn(how) {
    const out = await this.sh(`input keyevent KEYCODE_BACK
      n=0
      until dumpsys activity activities | grep -m 1 ResumedActivity | grep -q auncher; do
        n=$((n + 1)); [ $n -lt 60 ] || break; sleep 0.1
      done
      echo "left=$n"; sleep 0.3
      ${this.start(how)}`, { limit: 90_000 });
    const n = Number((/left=(\d+)/.exec(out) || [])[1]);
    if (!(n < 60)) throw new Error(`뒤로 가기를 눌렀는데 앱이 물러나지 않아요: ${out.trim().slice(0, 200)}`);
    await until('다시 켠 앱이 앞에 나옴', async () => (await this.top()).startsWith(`${this.pkg}/`), 30_000);
  }

  async stop() {
    await this.sh(`am force-stop ${this.pkg}`);
    await until('앱이 꺼짐', async () => !(await this.pid()), 15_000);
  }
}

// ---- logcat ----

/** logcat을 처음부터 끝까지 받아 파일에 남기고(번호는 가려요), 걸음마다 그 사이 줄을 골라 볼 수 있게 들고 있어요. */
class Logcat {
  constructor(phone, file) {
    Object.assign(this, { phone, lines: [], over: false, told: new Set() });
    this.file = fs.createWriteStream(file);
    this.start([]);
  }

  start(from) {
    this.child = spawn(this.phone.bin, ['-s', this.phone.serial, 'logcat', '-v', 'threadtime', ...from], { stdio: ['ignore', 'pipe', 'ignore'] });
    readline.createInterface({ input: this.child.stdout }).on('line', (l) => {
      const line = mask(l);
      this.lines.push(line);
      this.file.write(`${line}\n`);
    });
    this.child.on('error', () => {});
    this.child.on('close', () => {
      if (!this.over) setTimeout(() => !this.over && this.start(['-T', '1']), 1000);
    });
  }

  mark() {
    return this.lines.length;
  }

  since(mark, re) {
    return this.lines.slice(mark).filter((l) => re.test(l));
  }

  /** 우리 앱이 죽었거나 멈춘 자국(자바 · 네이티브 · 응답 없음)과 그 뒤 몇 줄. 앞에서 알린 것은 빼고 줘요. */
  crashes() {
    const found = [];
    const { pkg, pids } = this.phone;
    this.lines.forEach((l, i) => {
      if (this.told.has(i) || !/FATAL EXCEPTION|Fatal signal \d+|ANR in /.test(l)) return;
      const near = this.lines.slice(i, i + 24);
      const pid = (/\bpid[: ]+(\d+)/.exec(l) || [])[1];
      if ((l.includes('FATAL EXCEPTION') && near.slice(0, 5).some((x) => x.includes(pkg)))
        || (l.includes('Fatal signal') && (pids.has(pid) || l.includes('inventory')))
        || l.includes(`ANR in ${pkg}`)) {
        this.told.add(i);
        found.push(near.join('\n'));
      }
    });
    return found;
  }

  stop() {
    this.over = true;
    this.child.kill('SIGKILL');
    return new Promise((r) => this.file.end(r));
  }
}

// ---- 웹뷰 ----

/** 개발자 도구에 바로 말하는 아주 작은 CDP. 웹뷰 판이 옛 것이라 Playwright가 못 붙을 때 써요. */
class RawPage {
  static async open(port) {
    const list = await getJson(`http://127.0.0.1:${port}/json/list`);
    const target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (!target) throw new Error('웹뷰에 화면이 없어요');
    const page = new RawPage();
    page.ws = new WebSocket(target.webSocketDebuggerUrl.replace(/^ws:\/\/[^/]*/, `ws://127.0.0.1:${port}`));
    page.ids = 0;
    page.waits = new Map();
    page.on = () => {};
    page.ws.onmessage = (e) => page.got(JSON.parse(e.data));
    page.ws.onclose = () => {
      for (const w of page.waits.values()) w.no(new Error('웹뷰와 끊겼어요'));
      page.waits.clear();
    };
    await new Promise((ok, no) => {
      page.ws.onopen = ok;
      page.ws.onerror = () => no(new Error('웹뷰에 못 붙었어요'));
    });
    return page;
  }

  got(m) {
    if (m.id) {
      const w = this.waits.get(m.id);
      this.waits.delete(m.id);
      if (w) (m.error ? w.no(new Error(m.error.message)) : w.ok(m.result));
    } else if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      this.on(`화면 오류: ${(d.exception && d.exception.description) || d.text}`);
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      this.on(`console.error: ${m.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
    } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      this.on(`console.error: ${m.params.entry.text} (${m.params.entry.url || ''})`);
    }
  }

  send(method, params = {}) {
    return new Promise((ok, no) => {
      if (this.ws.readyState !== 1) return no(new Error('웹뷰와 끊겼어요'));
      const id = (this.ids += 1);
      const timer = setTimeout(() => {
        this.waits.delete(id);
        no(new Error(`${method}: 웹뷰가 답하지 않아요`));
      }, 30_000);
      const end = (f) => (v) => {
        clearTimeout(timer);
        f(v);
      };
      this.waits.set(id, { ok: end(ok), no: end(no) });
      return this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async watch(on) {
    this.on = on;
    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Log.enable');
  }

  async eval(fn, arg) {
    const r = await this.send('Runtime.evaluate', {
      expression: `(${fn})(${arg === undefined ? '' : JSON.stringify(arg)})`, awaitPromise: true, returnByValue: true,
      userGesture: true, // Playwright의 evaluate와 같게: 사람이 누른 때처럼 복사가 돼요
    });
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
    return r.result.value;
  }

  insert(text) {
    return this.send('Input.insertText', { text });
  }

  onNew(fn) {
    return this.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${fn})()` });
  }

  reload() {
    return this.send('Page.reload');
  }

  async close() {
    this.ws.close();
  }
}

/** Playwright로 붙은 화면(여느 때는 이쪽). */
class PwPage {
  static async open(port) {
    const { chromium } = require('playwright-core');
    // noDefaults: 초점 · 미디어 흉내를 켜지 않아요(진짜 폰 그대로). isWebView: 늦게 뜨는 웹뷰의 첫 화면을 기다려 줘요.
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { noDefaults: true, isWebView: true, timeout: 30_000 });
    const page = new PwPage();
    page.browser = browser;
    try {
      page.page = await until('웹뷰 화면', () => browser.contexts().flatMap((c) => c.pages())[0], 15_000);
    } catch (e) {
      await browser.close().catch(() => {});
      throw e;
    }
    return page;
  }

  async watch(on) {
    const from = (m) => {
      const at = m.location();
      return `console.error: ${m.text()}${at && at.url ? ` (${at.url}:${at.lineNumber})` : ''}`;
    };
    // 붙기 전에 난 것도 받아요
    for (const m of await this.page.consoleMessages()) if (m.type() === 'error') on(from(m));
    for (const e of await this.page.pageErrors()) on(`화면 오류: ${e.stack || e.message}`);
    this.page.on('console', (m) => m.type() === 'error' && on(from(m)));
    this.page.on('pageerror', (e) => on(`화면 오류: ${e.stack || e.message}`));
  }

  eval(fn, arg) {
    return within('웹 화면', this.page.evaluate(fn, arg));
  }

  insert(text) {
    return within('글 넣기', this.page.keyboard.insertText(text));
  }

  onNew(fn) {
    return within('지켜보는 글 넣기', this.page.addInitScript(fn));
  }

  async reload() {
    await this.page.reload({ waitUntil: 'commit', timeout: 60_000 });
  }

  close() {
    return this.browser.close();
  }
}

/** 웹뷰에 붙어요: 앱 번호(pid)의 개발자 도구 소켓을 기다려 컴퓨터 포트로 잇고, Playwright → 안 되면 바로 CDP. last가 'CDP'면(앞에서 Playwright가 안 됐으면) 바로 CDP로 해요. */
async function attachWeb(phone, say = () => {}, last = '') {
  const pid = await until('앱 번호', () => phone.pid(), 30_000);
  const sock = `webview_devtools_remote_${pid}`;
  await until('웹뷰가 뜸', async () => new RegExp(`@${sock}\\s*$`, 'm').test(await phone.sh('cat /proc/net/unix', { loose: true })), 60_000);
  const port = (await phone.adb(['forward', 'tcp:0', `localabstract:${sock}`])).trim();
  let page = null;
  let kind = 'Playwright';
  try {
    if (last === 'CDP') throw new Error('앞에서도 못 붙었어요');
    page = await PwPage.open(port);
    await page.eval((x) => x, 1); // 붙기는 했는데 옛 웹뷰라 말을 못 알아듣는지도 봐요
  } catch (e) {
    if (page) await Promise.race([page.close().catch(() => {}), sleep(5000)]);
    say(`Playwright로 못 붙어서 바로 붙어요: ${e.message.split('\n')[0]}`);
    kind = 'CDP';
    page = await until('웹뷰에 바로 붙기', () => RawPage.open(port), 30_000, 1000);
  }
  const close = page.close.bind(page);
  page.close = async () => {
    await Promise.race([Promise.resolve(close()).catch(() => {}), sleep(5000)]);
    await phone.adb(['forward', '--remove', `tcp:${port}`], { loose: true }).catch(() => {});
  };
  return { page, kind, pid, port };
}

// ---- 시험 서버 ----

/** 시험 서버(testkit_server)를 띄워요. 한 줄 말하면 한 줄(OK …)로 답해서, 말은 한 번에 하나씩 차례대로 해요. */
class TestServer {
  constructor(bin, log) {
    this.log = fs.createWriteStream(log);
    this.child = spawn(bin, ['--now', String(Date.now())], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.answers = [];
    this.waiter = null;
    this.queue = Promise.resolve();
    readline.createInterface({ input: this.child.stdout }).on('line', (l) => {
      if (this.waiter) this.waiter(l);
      else this.answers.push(l);
    });
    readline.createInterface({ input: this.child.stderr }).on('line', (l) => this.log.write(`${mask(l)}\n`));
    this.exit = new Promise((r) => {
      this.child.on('exit', r);
      this.child.on('error', r);
    });
  }

  next(limit = 60_000) {
    if (this.answers.length) return Promise.resolve(this.answers.shift());
    return new Promise((ok, no) => {
      const timer = setTimeout(() => {
        this.waiter = null;
        no(new Error('시험 서버가 답하지 않아요'));
      }, limit);
      this.waiter = (l) => {
        clearTimeout(timer);
        this.waiter = null;
        ok(l);
      };
      this.exit.then(() => {
        clearTimeout(timer);
        no(new Error('시험 서버가 꺼졌어요'));
      });
    });
  }

  async ready() {
    const l = await this.next(60_000);
    if (!l.startsWith('READY ')) throw new Error(`시험 서버가 안 떴어요: ${l}`);
    this.url = l.slice(6).trim();
    // 시험 서버의 시계는 말해 줄 때만 가요. 폰의 시각과 벌어지지 않게 10초마다 맞춰요.
    this.clock = setInterval(() => this.say(`clock set ${Date.now()}`).catch(() => {}), 10_000);
    return this.url;
  }

  say(text) {
    const mine = this.queue.then(async () => {
      this.child.stdin.write(`${text}\n`);
      const l = await this.next();
      if (l !== 'OK' && !l.startsWith('OK ')) throw new Error(`시험 서버: ${text} → ${l}`);
      return l.slice(2).trim();
    });
    this.queue = mine.catch(() => {});
    return mine;
  }

  async stop() {
    clearInterval(this.clock);
    await this.queue;
    this.child.stdin.on('error', () => {});
    this.child.stdin.write('quit\n');
    const timer = setTimeout(() => this.child.kill('SIGKILL'), 8000);
    await this.exit;
    clearTimeout(timer);
    this.log.end();
  }
}

/** 앱에 박힌 포트(정해져 있어요) → 시험 서버의 포트(뜰 때마다 달라요). */
function forwarder(port, url) {
  const to = new URL(url);
  const server = net.createServer((a) => {
    const b = net.connect(Number(to.port), to.hostname);
    a.pipe(b);
    b.pipe(a);
    const end = () => {
      a.destroy();
      b.destroy();
    };
    a.on('error', end);
    b.on('error', end);
    a.on('close', end);
    b.on('close', end);
  });
  return new Promise((ok, no) => {
    server.on('error', no);
    server.listen(port, '127.0.0.1', () => ok(server));
  });
}

function getJson(url) {
  return new Promise((ok, no) => {
    http.get(url, { timeout: 10_000 }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => {
        try {
          ok(JSON.parse(Buffer.concat(parts).toString('utf8')));
        } catch (e) {
          no(e);
        }
      });
    }).on('error', no).on('timeout', function late() {
      this.destroy(new Error('답이 늦어요'));
    });
  });
}

/** PC 화면의 주소로 서버에 무엇이 들어갔는지 봐요(관리자로 로그인). */
class Pc {
  constructor(base) {
    this.base = base.replace(/\/$/, '');
    this.cookies = new Map();
  }

  request(method, url, body) {
    return new Promise((ok, no) => {
      const data = body ? Buffer.from(JSON.stringify(body)) : null;
      const req = http.request(`${this.base}${url}`, {
        method, timeout: 20_000,
        headers: {
          Origin: this.base,
          Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
          ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}),
        },
      }, (res) => {
        const parts = [];
        res.on('data', (d) => parts.push(d));
        res.on('end', () => {
          for (const c of res.headers['set-cookie'] || []) {
            const [pair] = c.split(';');
            this.cookies.set(pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1));
          }
          const got = Buffer.concat(parts);
          if (res.statusCode !== 200) no(new Error(`PC ${method} ${url} → ${res.statusCode} ${got.toString('utf8').slice(0, 200)}`));
          else ok(got);
        });
      });
      req.on('error', no);
      req.on('timeout', () => req.destroy(new Error(`PC ${url}: 답이 늦어요`)));
      req.end(data);
    });
  }

  async json(method, url, body) {
    return JSON.parse((await this.request(method, url, body)).toString('utf8'));
  }

  login() {
    return this.json('POST', '/pc/api/login', { as: 'admin', pin: '735190' });
  }

  /** 확인 대기 묶음들. */
  async pending() {
    return (await this.json('GET', '/pc/api/batches?state=pending')).batches;
  }

  batch(id) {
    return this.json('GET', `/pc/api/batches/${id}`);
  }

  photo(sha) {
    return this.request('GET', `/pc/photos/${sha}`);
  }
}

// ---- 라벨 그림(지어낸 번호의 Code 128 바코드) ----

const BARS = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 '
  + '223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 '
  + '112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 '
  + '311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 '
  + '122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 '
  + '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112').split(' ');

/** 글 → 바코드의 칸 너비(검정부터 번갈아). 글자 묶음 B예요. */
function code128(text) {
  const codes = [104, ...[...text].map((c) => {
    const v = c.charCodeAt(0) - 32;
    if (v < 0 || v > 94) throw new Error(`바코드에 못 넣는 글자예요: ${c}`);
    return v;
  })];
  codes.push(codes.reduce((sum, v, i) => sum + v * Math.max(i, 1), 0) % 103, 106);
  return codes.map((c) => BARS[c]).join('').split('').map(Number);
}

/** 흑백 점(0~255) → PNG. */
function png(w, h, gray) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8; // 한 점에 8비트, 흑백(0)
  const rows = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y += 1) gray.copy(rows, y * (w + 1) + 1, y * w, (y + 1) * w);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => (buf.reduce((c, b) => CRC[(c ^ b) & 0xff] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

/** 라벨 한 장: 흰 종이에 바코드(가운데가 가로 at, 세로 mid). unit은 가장 얇은 줄의 px. */
function labelPng(text, { w = 1600, h = 1200, unit = 6, tall = 260, at = w / 2, mid = h / 2 } = {}) {
  const bars = code128(text);
  const width = bars.reduce((a, b) => a + b, 0) * unit;
  if (width + unit * 20 > w) throw new Error('바코드가 종이보다 넓어요');
  const gray = Buffer.alloc(w * h, 255);
  let x = Math.floor(at - width / 2);
  const top = Math.floor(mid - tall / 2);
  bars.forEach((n, i) => {
    if (i % 2 === 0) for (let y = top; y < top + tall; y += 1) gray.fill(0, y * w + x, y * w + x + n * unit);
    x += n * unit;
  });
  return png(w, h, gray);
}

/** 글 파일마다 긴 번호를 가려 다시 써요(그림은 그대로). */
function maskFolder(dir) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const file = path.join(f.parentPath || f.path, f.name);
    if (!f.isFile() || !/\.(log|txt|xml|md)$/.test(f.name)) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (mask(text) !== text) fs.writeFileSync(file, mask(text));
  }
}

module.exports = {
  Logcat, Pc, Phone, RawPage, TestServer, attachWeb, forwarder, labelPng, mask, outline, said, sleep, until,
};

if (require.main === module) {
  const [what, a, b, kind] = process.argv.slice(2);
  // 카메라에 비출 그림: 가상 카메라는 세운 그림(3:4)의 9/16만 보여 줘요(가로는 왼쪽 끝부터, 세로는 가운데. 1×를 눌러도 같아요). 안드로이드
  // 11 · 14 · 16 · 17의 그림에서 쟀고 넷이 같아요: 1200×1600이면 가로 0~675, 세로 350~1250이 보이고, 찍는 화면의 네모는 가로 23~652, 세로
  // 610~896이에요. 그 네모 안에, 양옆을 넉넉히 비우고 그려요.
  if (what === 'label') fs.writeFileSync(b, labelPng(a, kind === 'camera' ? { w: 1200, h: 1600, unit: 3, tall: 140, at: 337, mid: 753 } : {}));
  else if (what === 'mask') maskFolder(a);
  else {
    console.error('쓰는 법: node phone.cjs label <번호 글> <파일.png> [camera] · node phone.cjs mask <폴더>');
    process.exit(2);
  }
}
