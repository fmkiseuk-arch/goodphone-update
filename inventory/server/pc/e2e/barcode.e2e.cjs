// 사진 속 바코드 읽기(barcode.js · barcode-worker.js · 엔진 wasm)를 진짜 브라우저로 봐요(1분 안쪽, 시험 서버를 새로 빌드하면 더 걸려요).
// 시험 서버를 띄우고 헤드리스 Chromium에서 readPhotos를 불러, 서버가 붙이는 CSP 아래에서 정말 읽히는지, 찍은 방향대로 서는지, 못 여는
// 파일이 까닭과 함께 나오는지, 여러 장을 여러 Worker로 함께 읽어도 차례가 그대로인지, Worker가 죽거나 엔진을 못 받아도 끝나고 다시 되는지,
// 그만두면 바로 멈추는지, 바깥으로 나가는 요청이 하나도 없는지 확인해요. 걸린 시간은 적기만 하고 시간으로 떨어뜨리지는 않아요.
// 그림은 여기서 그려요(값은 모두 지어낸 것). 끝 상태: 성공 0, 실패 1, Playwright 없음 2. Playwright를 설치하지 않아요.
'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const readline = require('node:readline');
const zlib = require('node:zlib');
const { spawn } = require('node:child_process');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.log('Playwright가 없어요. 설치하지 말고 이미 깔린 것으로 돌려 주세요');
  process.exit(2);
}

const SERVER_DIR = path.resolve(__dirname, '..', '..');
const SERIAL = 'SQW3RT5YU8P';
const IMEI = '490154203237518';
const EAN = '8806097679431';
const UPC = '0195951419190';
const MATRIX = 'ACZ2468013 ';

/** 시험 서버를 띄워요: { base, stop }. */
async function startServer() {
  const child = spawn('cargo', ['run', '-q', '--locked', '--features', 'testkit', '--example', 'testkit_server'], {
    cwd: SERVER_DIR,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const exit = new Promise(resolve => child.on('exit', resolve));
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const { value } = await lines.next();
  assert.ok(value?.startsWith('READY '), '시험 서버가 READY를 주지 않았어요');
  return {
    base: value.slice('READY '.length).trim(),
    async stop() {
      child.stdin.end('quit\n');
      const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
      await exit;
      clearTimeout(timer);
    },
  };
}

/** 바깥으로 나가려는 요청을 모두 받아 적는 가짜 대리 서버. 이 PC 안(127.0.0.1)으로 가는 것은 안 거쳐요. */
async function startTrap() {
  const asked = [];
  const server = http.createServer((req, res) => {
    asked.push(req.url);
    res.writeHead(502).end();
  });
  server.on('connect', (req, socket) => {
    asked.push(req.url);
    socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { asked, server: `http://127.0.0.1:${server.address().port}`, stop: () => server.close() };
}

/** 밝기 그림 → PNG 파일 바이트. */
function png({ w, h, px }) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  const rows = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y += 1) rows.set(px.subarray(y * w, (y + 1) * w), y * (w + 1) + 1);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}

/** 화면 안에서 readPhotos를 불러요. files는 [이름, 바이트](jpeg: true면 화면에서 JPEG로 바꾸고 방향 turn을 적어 넣어요). */
const readIn = (page, files) => page.evaluate(async list => {
  const { readPhotos } = await import('/pc/barcode.js');
  const made = await Promise.all(list.map(async ({ name, bytes, turn }) => {
    const blob = new Blob([Uint8Array.from(atob(bytes), c => c.charCodeAt(0))]);
    if (!turn) return new File([blob], name);
    const bitmap = await createImageBitmap(blob);
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    const exif = [0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0];
    return new File([jpeg.slice(0, 2), new Uint8Array(exif), jpeg.slice(2)], name, { type: 'image/jpeg' });
  }));
  const steps = [];
  const from = performance.now();
  const out = await readPhotos(made, { onProgress: (done, total) => steps.push([done, total]) });
  return { ...out, steps, ms: Math.round(performance.now() - from) };
}, files.map(([name, bytes, turn]) => ({ name, bytes: Buffer.from(bytes).toString('base64'), turn })));

const values = codes => codes.map(c => c.raw).sort();

(async () => {
  const D = await import('../test/draw-barcode.mjs');
  const bars = v => (v.length === 13 ? D.ean13(v) : D.code128(v));
  const label = (serial, upc = UPC) => {
    const one = D.label(330, 130).words(16, 8, 170, 10, 3);
    [serial, IMEI].forEach((v, i) => one.bars(v, bars(v), 16, 36 + i * 28, 11).words(16, 51 + i * 28, 110, 6, 5 + i));
    return one.bars(upc, bars(upc), 205, 50, 30);
  };
  /** 라벨을 종이 가운데에 붙인 사진. */
  const photo = (one, { w = 1600, h = 1100, unit = 3, deg = 0 } = {}) => {
    const img = D.paper(w, h);
    return { img, marks: D.paste(img, one, { cx: w / 2, cy: h / 2, unit, deg, n: 2 }) };
  };

  const trap = await startTrap();
  const server = await startServer();
  let browser;
  try {
    browser = await chromium.launch({ proxy: { server: trap.server, bypass: '127.0.0.1' } });
    const errors = [];
    const requests = new Set();
    const open = async () => {
      const page = await (await browser.newContext()).newPage();
      await page.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.error(`CSP 위반 ${e.violatedDirective} ${e.blockedURI}`)));
      page.on('pageerror', e => errors.push(`화면 오류: ${e.message}`));
      // 로그인하지 않은 화면이라 처음에 401 하나는 늘 나와요.
      page.on('console', m => { if (m.type() === 'error' && !m.text().includes('status of 401')) errors.push(`기록: ${m.text()}`); });
      page.on('request', r => requests.add(r.url()));
      assert.equal((await page.goto(`${server.base}/pc`)).status(), 200);
      return page;
    };

    // 읽기: 똑바른 것, 기운 것(20도), 네모 바코드, 눕혀 찍은 JPEG(방향 6 = 시계 방향으로 90도 세워 보기), 못 여는 파일들
    const page = await open();
    const straight = photo(label(SERIAL));
    const tilted = photo(label('SGPTEST0001', EAN), { deg: 20 });
    const matrix = photo(D.label(40, 40).matrix(MATRIX, D.dataMatrix(MATRIX), 12, 12), { unit: 8 });
    const lying = photo(label('SGPTEST0002'), { w: 1100, h: 1600, deg: -90 });
    const pngBytes = png(straight.img);
    const got = await readIn(page, [
      ['1.png', pngBytes],
      ['빈 파일.jpg', Buffer.alloc(0)],
      ['2.png', png(tilted.img)],
      ['아이폰.heic', Buffer.from('\0\0\0\x18ftypheic\0\0\0\0mif1heic', 'latin1')],
      ['3.png', png(matrix.img)],
      ['명세서.pdf', Buffer.from('%PDF-1.7\n1 0 obj')],
      ['4.jpg', png(lying.img), 6],
      ['깨진 사진.png', pngBytes.subarray(0, 60)],
      ['빈 종이.png', png(D.paper(700, 500))],
    ]);
    assert.deepEqual(got.photos.map(values), [[UPC, IMEI, SERIAL].sort(), [EAN, IMEI, 'SGPTEST0001'].sort(), [MATRIX], [UPC, IMEI, 'SGPTEST0002'].sort(), []]);
    assert.deepEqual(got.failed.map(f => f.name), ['빈 파일.jpg', '아이폰.heic', '명세서.pdf', '깨진 사진.png']);
    [/빈 파일/, /HEIC/, /PDF/, /열 수 없어요/].forEach((why, i) => assert.match(got.failed[i].why, why));
    assert.deepEqual([got.steps[0], got.steps.at(-1), got.steps.length], [[0, 9], [9, 9], 10]);
    assert.deepEqual(new Set(got.photos.flat().map(c => c.format)), new Set(['CODE_128', 'EAN_13', 'DATA_MATRIX']));
    const at = got.photos[0].find(c => c.raw === SERIAL).bbox;
    straight.marks.find(m => m.raw === SERIAL).box.forEach((v, i) => assert.ok(Math.abs(at[i] - v) < 14, `자리 ${at}`));
    // 눕혀 찍은 사진의 자리는 바로 세운 사진(1600×1100)의 자리예요. 그림의 (x, y)는 세우면 (1600 - y, x)예요.
    const box = lying.marks.find(m => m.raw === 'SGPTEST0002').box;
    const stood = [1600 - box[3], box[0], 1600 - box[1], box[2]];
    const seen = got.photos[3].find(c => c.raw === 'SGPTEST0002').bbox;
    stood.forEach((v, i) => assert.ok(Math.abs(seen[i] - v) < 14, `세운 자리 ${seen} ≈ ${stood}`));
    console.log(`읽기: 아홉 파일 ${(got.ms / 1000).toFixed(1)}초`);
    const cores = await page.evaluate(() => navigator.hardwareConcurrency);
    assert.ok(page.workers().length <= Math.max(1, Math.min(4, cores - 1)), `코어 ${cores}개에 Worker ${page.workers().length}개`);

    // 겹쳐 부르기: 저마다 제 결과
    const [a, b] = await Promise.all([readIn(page, [['1.png', pngBytes]]), readIn(page, [['3.png', png(matrix.img)], ['빈.png', Buffer.alloc(0)]])]);
    assert.deepEqual([a.photos.map(values), a.failed.length], [[[UPC, IMEI, SERIAL].sort()], 0]);
    assert.deepEqual([b.photos.map(values), b.failed.map(f => f.name)], [[[MATRIX]], ['빈.png']]);

    // Worker가 다 죽어도 다음에 다시 읽어요.
    for (const one of page.workers()) {
      const dead = new Promise(resolve => one.once('close', resolve));
      await one.evaluate(() => { setTimeout(() => { throw new Error('일부러 낸 오류'); }); });
      await dead;
    }
    assert.equal(page.workers().length, 0);
    assert.deepEqual((await readIn(page, [['1.png', pngBytes]])).photos.map(values), [[UPC, IMEI, SERIAL].sort()]);
    assert.deepEqual(errors.splice(0).filter(e => !e.includes('일부러 낸 오류')), []);

    // 큰 사진(1,200만 화소)에 상자 여섯
    const large = D.paper(4000, 3000);
    const want = [];
    [1, -3, 6, -8, 12, 2].forEach((deg, i) => {
      D.paste(large, label(`SGPTEST00${10 + i}`), { cx: 720 + (i % 3) * 1280, cy: 800 + Math.floor(i / 3) * 1400, unit: 3, deg, n: 2 });
      want.push(`SGPTEST00${10 + i}`, IMEI, UPC);
    });
    const six = await readIn(page, [['여섯.jpg', png(large), 1]]);
    assert.deepEqual(values(six.photos[0]), want.sort());
    console.log(`읽기: 1,200만 화소에 상자 여섯 ${(six.ms / 1000).toFixed(1)}초`);

    // 여러 장 한꺼번에: 큰 사진과 작은 사진을 섞으면 작은 것이 먼저 끝나지만, 답은 넣은 차례 그대로예요.
    const largePng = png(large);
    const mixed = ['큰 1', '작은 1', '큰 2', '작은 2', '큰 3', '큰 4', '큰 5'].map(name => [`${name}.png`, name.startsWith('큰') ? largePng : pngBytes]);
    const many = await readIn(page, mixed);
    assert.deepEqual(many.names, mixed.map(([name]) => name));
    many.photos.forEach((codes, i) => assert.deepEqual(values(codes), mixed[i][0].startsWith('큰') ? want : [UPC, IMEI, SERIAL].sort(), mixed[i][0]));
    assert.deepEqual([many.failed, many.unsure], [[], []]);
    assert.deepEqual(many.steps, Array.from({ length: 8 }, (_, i) => [i, 7]));
    console.log(`읽기: 1,200만 화소 다섯 장과 작은 사진 두 장 ${(many.ms / 1000).toFixed(1)}초(코어 ${cores}개, Worker ${page.workers().length}개)`);

    // 그만두기: 큰 사진들을 읽는 중에 그만두면 읽던 것도 기다리던 것도 바로 끝나고, 새로 넣은 사진을 읽어요.
    const quit = await page.evaluate(async list => {
      const { readPhotos } = await import('/pc/barcode.js');
      const [small, big] = list.map(data => Uint8Array.from(atob(data), c => c.charCodeAt(0)));
      const stop = new AbortController();
      const onProgress = done => { if (done === 1) stop.abort(); };
      const old = await readPhotos([new File([small], '첫 장.png'), ...[1, 2, 3, 4, 5, 6].map(n => new File([big], `큰 ${n}.png`))], { signal: stop.signal, onProgress });
      return { old, next: await readPhotos([new File([small], '새 사진.png')]) };
    }, [pngBytes, largePng].map(bytes => bytes.toString('base64')));
    assert.deepEqual([quit.old.photos.map(values), quit.old.failed.map(f => f.name)], [[[UPC, IMEI, SERIAL].sort()], [1, 2, 3, 4, 5, 6].map(n => `큰 ${n}.png`)]);
    assert.deepEqual(quit.next.photos.map(values), [[UPC, IMEI, SERIAL].sort()]);
    assert.deepEqual(errors, []);

    // 엔진을 못 받으면 까닭을 말하고 끝나고, 다시 받을 수 있으면 다시 돼요.
    const other = await open();
    await other.route('**/zxing_reader.wasm', r => r.abort());
    const none = await readIn(other, [['1.png', pngBytes], ['2.png', pngBytes]]);
    assert.deepEqual([none.photos, none.failed.map(f => f.name)], [[], ['1.png', '2.png']]);
    assert.match(none.failed[0].why, /서버에서 못 받았어요/);
    await other.unroute('**/zxing_reader.wasm');
    assert.deepEqual((await readIn(other, [['1.png', pngBytes]])).photos.map(values), [[UPC, IMEI, SERIAL].sort()]);

    // 바깥으로 나간 요청이 없어요: 화면과 Worker가 부른 주소는 모두 이 서버이고, 대리 서버가 받은 것도 없어요.
    const outside = [...requests].filter(u => !u.startsWith(`${server.base}/`));
    assert.deepEqual(outside, []);
    assert.ok([...requests].some(u => u.endsWith('/pc/zxing_reader.wasm')), 'Worker가 부른 것도 보여야 해요');
    assert.deepEqual(trap.asked, []);
    await other.goto('http://outside.invalid/').catch(() => null);
    assert.ok(trap.asked.length > 0, '바깥 요청을 잡는 대리 서버가 일을 안 해요');
    console.log('사진 바코드 브라우저 확인: 모두 맞아요');
  } finally {
    await browser?.close();
    await server.stop();
    trap.stop();
  }
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
