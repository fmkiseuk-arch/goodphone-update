// 사진 속 바코드를 진짜 엔진(zxing_reader.wasm)으로 읽어 봐요. 그림은 여기서 픽셀로 그려요(진짜 사진은 저장소에 안 넣어요).
// 값은 모두 지어낸 것이에요. 브라우저 안에서 되는지는 pc/e2e/barcode.e2e.cjs가 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { prepareZXingModule, purgeZXingModule, ZXING_WASM_SHA256 } from '../zxing-reader.js';
import * as M from '../barcode-math.js';
import * as D from './draw-barcode.mjs';

const WASM = new URL('../zxing_reader.wasm', import.meta.url);
const bytes = fs.readFileSync(WASM);
const start = () => prepareZXingModule({ overrides: { wasmBinary: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) }, fireImmediately: true });

/** Worker가 하는 것과 같은 길로 사진 한 장을 읽어요: { codes, unsure }. */
const readAll = async img => M.readLuma(img, M.engineOf(await start()));
const readImage = async img => (await readAll(img)).codes;
const values = list => list.map(c => c.raw).sort();

const SERIAL = 'SQW3RT5YU8P';
const IMEI = '490154203237518';
const EAN = '8806097679431';
const UPC = '0195951419190';
const MATRIX = 'AXE1234567%';
const EID = '89049032000000000000000000000012';
const bars = v => (v.length === 13 ? D.ean13(v) : D.code128(v));

/** 아이폰 상자 라벨 흉내: 길고 얇은 번호 바코드 셋과 상품 바코드 하나. 번호의 가운데 글자는 상자마다 달라요. */
const phoneLabel = (serial = SERIAL, imei = IMEI, upc = UPC) => {
  const one = D.label(330, 150);
  one.words(16, 8, 170, 10, 3).words(16, 24, 120, 7, 4);
  one.bars(serial, bars(serial), 16, 40, 11).words(16, 55, 110, 6, 5);
  one.bars(imei, bars(imei), 16, 66, 11).words(16, 81, 110, 6, 6);
  one.bars(EID, bars(EID), 16, 92, 11).words(16, 107, 130, 6, 7);
  one.bars(upc, bars(upc), 205, 60, 30).words(205, 94, 90, 7, 8);
  return one;
};
/** 갤럭시 상자 라벨 흉내: 줄 바코드 · 네모 바코드 · 상품 바코드. */
const boxLabel = () => D.label(270, 120).words(14, 8, 150, 10, 9)
  .bars('SMA175AA1234567Z', bars('SMA175AA1234567Z'), 14, 70, 14).matrix(MATRIX, D.dataMatrix(MATRIX), 225, 78, 1).bars(EAN, bars(EAN), 130, 28, 30).words(14, 92, 150, 7, 11);

const ALL = [SERIAL, IMEI, EID, UPC].sort();

/** 라벨 하나를 종이 가운데 붙인 사진. */
const photo = (one, { unit = 3, deg = 0, w = 1700, h = 1300, ...more } = {}) => {
  const img = D.paper(w, h);
  return { img, marks: D.paste(img, one, { cx: w / 2, cy: h / 2, unit, deg, n: 3, ...more }) };
};
const isAt = (got, box, slack) => got.bbox.forEach((v, i) => assert.ok(Math.abs(v - box[i]) <= slack, `${got.raw} ${got.bbox} ≈ ${box.map(Math.round)}`));
/** 읽는 방향이 그린 바코드의 방향과 slack도 안쪽인지. */
const isAlong = ({ raw, axis: [x0, y0, x1, y1] }, [a, b, c, d], slack) => {
  const want = Math.atan2(b[1] + c[1] - a[1] - d[1], b[0] + c[0] - a[0] - d[0]);
  const off = ((Math.atan2(y1 - y0, x1 - x0) - want) * 180) / Math.PI;
  assert.ok(Math.abs(((((off + 180) % 360) + 360) % 360) - 180) <= slack, `${raw} 방향이 ${off.toFixed(1)}도 달라요`);
};

test('넣어 둔 엔진 파일이 라이브러리가 아는 바로 그 파일이에요', () => {
  assert.equal(createHash('sha256').update(bytes).digest('hex'), ZXING_WASM_SHA256);
});

test('엔진은 아무 말 없이 불러도 옆 파일만 받아요(바깥으로 안 나가요)', async () => {
  const asked = [];
  const before = globalThis.fetch;
  purgeZXingModule();
  globalThis.fetch = async url => {
    asked.push(String(url));
    return new Response(bytes, { headers: { 'content-type': 'application/wasm' } });
  };
  try {
    const img = photo(phoneLabel(), { w: 1300, h: 800 }).img;
    const got = M.engineOf(await prepareZXingModule({ fireImmediately: true }))(img, 'bars');
    assert.ok(got.some(c => c.raw === SERIAL));
  } finally {
    globalThis.fetch = before;
    purgeZXingModule();
  }
  assert.deepEqual(asked, [WASM.href]);
});

let workers = 0;
/** 진짜 barcode-worker.js를 띄워요. engine은 화면이 들고 있던 엔진 파일, answer는 서버의 답이에요. 화면에 한 말(said)과 서버에 물은 주소(asked)를 돌려줘요. */
async function openWorker(engine, answer) {
  const [said, asked, before] = [[], [], globalThis.fetch];
  globalThis.self = { postMessage: message => said.push(message) };
  globalThis.fetch = async url => {
    asked.push(String(url));
    return answer();
  };
  try {
    workers += 1;
    const opened = import(`../barcode-worker.js?${workers}`);
    while (!globalThis.self.onmessage) await new Promise(setImmediate);
    globalThis.self.onmessage({ data: { engine } });
    await opened;
  } finally {
    globalThis.fetch = before;
    delete globalThis.self;
    purgeZXingModule();
  }
  return { said, asked };
}

test('Worker는 엔진을 서버에서 받을 때 조금씩 올 때마다 알리고, 다 받은 것을 화면에 줘요. 화면이 들고 있던 것을 주면 서버에 안 물어요', { timeout: 60_000 }, async () => {
  const pieces = new ReadableStream({
    start(out) {
      for (let i = 0; i < 4; i += 1) out.enqueue(new Uint8Array(bytes.subarray(i * 250_000, (i + 1) * 250_000)));
      out.close();
    },
  });
  const { said, asked } = await openWorker(null, () => new Response(pieces));
  assert.deepEqual([asked, said.slice(0, -1)], [[WASM.href], Array(4).fill({ coming: true })]);
  const { ready, engine } = said.at(-1);
  assert.equal(ready, true);
  assert.ok(Buffer.from(engine).equals(bytes));
  assert.deepEqual(await openWorker(engine, () => new Response(bytes)), { said: [{ ready: true }], asked: [] });
});

test('화면이 준 엔진이 망가졌으면 버리고 한 번만 새로 받아서 바꿔 줘요. 서버가 안 주면 되풀이하지 않고 바로 못 연다고 말해요', { timeout: 60_000 }, async () => {
  const bad = new ArrayBuffer(100);
  const { said, asked } = await openWorker(bad, () => new Response(bytes));
  assert.deepEqual([asked, said.at(-1).ready], [[WASM.href], true]);
  assert.ok(Buffer.from(said.at(-1).engine).equals(bytes));
  for (const [given, answer] of [
    [bad, () => new Response(bad)],
    [null, () => new Response(bad)],
    [null, () => new Response('없어요', { status: 404 })],
    [null, () => new Response('', { status: 500 })],
    [null, () => { throw new TypeError('서버가 꺼졌어요'); }],
  ]) {
    const got = await openWorker(given, answer);
    assert.deepEqual([got.asked.length, got.said.at(-1)], [1, { ready: false }]);
  }
});

test('똑바른 사진: 줄 바코드 · 상품 바코드 · 네모 바코드를 이름과 자리까지 읽어요', async () => {
  for (const [one, want] of [
    [phoneLabel(), { [SERIAL]: 'CODE_128', [IMEI]: 'CODE_128', [EID]: 'CODE_128', [UPC]: 'EAN_13' }],
    [boxLabel(), { SMA175AA1234567Z: 'CODE_128', [MATRIX]: 'DATA_MATRIX', [EAN]: 'EAN_13' }],
  ]) {
    const { img, marks } = photo(one);
    const got = await readImage(img);
    assert.deepEqual(Object.fromEntries(got.map(c => [c.raw, c.format])), want);
    assert.equal(got.length, marks.length, '한 바코드는 한 번만');
    for (const m of marks) isAt(got.find(c => c.raw === m.raw), m.box, 14);
  }
});

test('갤럭시 바코드의 끝 검사 글자가 빈칸이어도 그대로 줘요(네모 바코드도 줄 바코드도)', async () => {
  // 마흔세 대에 한 대꼴로 빈칸이에요. 끝 빈칸이 지워지면 core가 갤럭시 번호로 못 알아봐요.
  const [square, line] = ['ACZ2468013 ', 'CT85M1234567 '];
  const one = D.label(280, 60).matrix(square, D.dataMatrix(square), 15, 20).bars(line, D.code128(line), 60, 22, 16);
  const got = await readImage(photo(one, { unit: 4, w: 1400, h: 700 }).img);
  assert.deepEqual(got.map(c => [c.raw, c.format]).sort(), [[square, 'DATA_MATRIX'], [line, 'CODE_128']]);
});

test('바코드에 안 보이는 글자가 들어 있어도 인쇄된 글자만 줘요(엔진은 그 자리에 <GS> 같은 글자를 만들어 넣으려고 해요)', async () => {
  const text = 'AXE1234\u001d567%';
  const got = await readImage(photo(D.label(40, 40).matrix(text, D.dataMatrix(text), 10, 10), { unit: 6, w: 700, h: 500 }).img);
  assert.deepEqual(got.map(c => [c.raw, c.format]), [['AXE1234567%', 'DATA_MATRIX']]);
});

test('눕히거나 뒤집어 찍어도, 비스듬히 찍어도 다 읽고 자리와 방향은 사진 그대로예요', async () => {
  for (const deg of [90, 180, 270, 2, 4, -8, 12, 20, 48]) {
    const { img, marks } = photo(phoneLabel(), { deg });
    const got = await readImage(img);
    assert.deepEqual(values(got), ALL, `${deg}도`);
    for (const m of marks) {
      isAt(got.find(c => c.raw === m.raw), m.box, 24);
      isAlong(got.find(c => c.raw === m.raw), m.quad, 1.5);
    }
  }
});

test('네모 바코드의 방향도 그린 그대로이고, 거울처럼 뒤집힌 사진에서는 줄 바코드와 90도 달라요(core가 상품 바코드의 짝을 찾을 때 봐요)', async () => {
  for (const deg of [0, 90, 180, 270, 20]) {
    const { img, marks } = photo(D.galaxyBox('SMA175AA1234567Z', MATRIX, EAN), { deg, unit: 2.5, w: 900, h: 900 });
    const got = await readImage(D.noise(D.blur(img, 0.8), 5));
    for (const raw of [MATRIX, EAN]) isAlong(got.find(c => c.raw === raw), marks.find(m => m.raw === raw).quad, 4);
    const mirrored = await readImage({ ...img, px: img.px.map((_, i) => img.px[i - (i % img.w) * 2 + img.w - 1]) });
    const [line, square] = ['CODE_128', 'DATA_MATRIX'].map(f => mirrored.find(c => c.format === f).axis).map(([x0, y0, x1, y1]) => Math.atan2(y1 - y0, x1 - x0));
    assert.ok(Math.abs(Math.cos(line - square)) < 0.07, `${deg}도를 뒤집은 것`);
  }
});

test('막대와 네모를 따로 시켜도 네모 바코드가 안 빠져요: 큰 사진의 작은 네모 · 작은 사진의 더 작은 네모 · 검은 바탕의 흰 네모', async () => {
  // 저마다 다른 그림에서만 읽혀요(통째로 · 2배로 · 반으로 줄여서 · 통째로 색을 뒤집어서). 하나라도 네모를 안 시키면 빠져요.
  const square = D.label(40, 40).matrix(MATRIX, D.dataMatrix(MATRIX), 12, 12);
  const read = async (note, img) => assert.deepEqual(values(await readImage(img)), [MATRIX], note);
  for (const deg of [0, 25, -70]) {
    await read(`큰 사진 ${deg}도`, D.blur(photo(square, { unit: 2.5, deg }).img, 0.7));
    await read(`작은 사진 ${deg}도`, photo(square, { unit: 1.4, w: 700, h: 520, deg }).img);
    await read(`검은 바탕 ${deg}도`, photo(square, { unit: 5, deg, ink: 235, ground: 30 }).img);
    await read(`검은 바탕의 작은 네모 ${deg}도`, photo(square, { unit: 2.5, deg, ink: 235, ground: 30 }).img);
  }
});

/** 막대까지 흰 줄로 찍힌 검은 갤럭시 라벨. 엔진이 흰 막대를 못 읽어서 번호는 네모 코드뿐이에요. cell은 네모의 한 칸(막대 한 칸의 몇 배)이에요. */
const blackLabel = matrix => {
  const one = D.galaxyBox('SMA175AA1234567Z', matrix, EAN);
  const { box } = one.marks.find(m => m.raw === matrix);
  return Object.assign(one, { ink: 235, ground: 30, cell: (box[2] - box[0]) / D.dataMatrix(matrix).length });
};

test('막대까지 흰 줄인 검은 라벨이 작게 찍혀도 흰 네모로 읽어요: 카톡 사진 · 화면 캡처 · 그보다 조금 큰 사진 · 떨어져서 찍은 원본 사진', async () => {
  // 상자 둘레를 넉넉히 두고 찍으면 네모 한 칸이 이만큼 작아요. 2배로 키우거나 또렷하게 한 그림에서 흰 네모를 안 찾으면 빠지는데, 흐림으로도 안 세어져서 말없이 빠져요.
  const one = blackLabel(MATRIX);
  for (const [w, h, cell, degs] of [
    [1280, 960, 1.4, [7, -70]], [1280, 960, 1.7, [0, 7]], [1080, 2340, 1.4, [7, -70]], [1080, 2340, 1.7, [0, 7]],
    [1600, 1200, 1.5, [7, -70]], [2200, 1700, 2, [0, 7]], [4032, 3024, 2.5, [4]], [3024, 4032, 3, [4]], [4032, 3024, 1.7, [4]],
  ]) {
    for (const deg of degs) {
      const { img } = photo(one, { w, h, unit: cell / one.cell, deg, ink: 235, ground: 30 });
      assert.deepEqual(values(await readImage(D.noise(D.blur(img, 0.35 * cell), 3))), [MATRIX], `${w}x${h} 한 칸 ${cell}픽셀 ${deg}도`);
    }
  }
});

test('검은 상자를 위아래로 쌓아 라벨들이 한 덩어리로 보여도, 하나가 읽혔다고 나머지를 지나치지 않아요', async () => {
  const img = D.paper(1920, 1440, 60);
  const want = ['AXE1234567%', 'AXE2234567%', 'AXE3234567%', 'AXE4234567%'];
  // 맨 위의 것만 크게 찍혀서 처음 볼 때 읽히고, 나머지는 2배로 키워야 읽혀요.
  want.forEach((matrix, i) => {
    const one = blackLabel(matrix);
    D.paste(img, one, { cx: 960, cy: 380 + i * 170 + (i ? 60 : 0), unit: (i ? 1.8 : 3.2) / one.cell, deg: -3, n: 3 });
  });
  assert.deepEqual(values(await readImage(D.noise(D.blur(img, 0.6), 3))), want);
});

test('라벨 하나를 가까이서 아주 비스듬히 찍어도(먼 쪽이 훨씬 좁게 보여도) 다 읽어요', async () => {
  // far는 막대 한 칸을 0.25mm로 보면 23cm · 15cm · 11cm예요. 가까울수록 먼 쪽이 더 좁아 보여요.
  for (const [tilt, deg, far] of [[42, 0, 900], [-42, 0, 600], [45, 8, 600], [42, 0, 450], [-45, -8, 450]]) {
    const { img, marks } = photo(phoneLabel(), { unit: 4, deg, tilt, far });
    const { codes, unsure } = await readAll(D.noise(D.blur(img, 0.8), 4));
    assert.deepEqual([values(codes), unsure], [ALL, 0], `${tilt}도 ${far}`);
    for (const c of codes) isAt(c, marks.find(m => m.raw === c.raw).box, 45);
  }
});

test('검은 상자의 라벨(어두운 바탕의 흰 칸에 찍힌 검은 막대)도 기울여 찍은 것까지 다 읽어요', async () => {
  const values3 = { line: 'CT5PM1234567Z', matrix: 'AXP1234567A', product: EAN };
  // 흰 칸이 바코드에 바짝 붙었으면(막대 양옆이 다섯 칸) 굵게 찍힌 막대는 반으로 줄여야 읽혀요.
  for (const [quiet, unit, deg] of [[10, 3, 0], [10, 3, 4], [10, 2.2, -7], [10, 3, 12], [10, 2.2, -25], [10, 3, 95], [6, 3, -5], [6, 2.2, 18], [5, 5, 0], [5, 5, -7]]) {
    const { img } = photo(D.darkLabel(values3, quiet), { unit, deg, ...(unit > 3 ? { w: 2000, h: 1500 } : { w: 1300, h: 1000 }) });
    const { codes, unsure } = await readAll(D.noise(D.blur(img, 0.6), 5));
    assert.deepEqual([values(codes), unsure], [Object.values(values3).sort(), 0], `흰 칸 ${quiet} 막대 ${unit}픽셀 ${deg}도`);
  }
});

test('표가 빽빽한 종이 위에 상자를 조금 비뚤게 놓고 찍어도 다 읽어요', async () => {
  for (const off of [4, 5]) {
    const img = D.paper(1300, 900);
    D.paste(img, D.table(1500, 1100), { cx: 650, cy: 450, unit: 1, deg: 2, n: 2 });
    D.paste(img, phoneLabel(), { cx: 650, cy: 450, unit: 1.75, deg: 2 + off, n: 3, ink: 30, ground: 236 });
    const { codes, unsure } = await readAll(D.noise(D.blur(img, 0.8), 4, 0.1));
    assert.deepEqual([values(codes), unsure], [ALL, 0], `표와 ${off}도 어긋난 라벨`);
  }
});

test('작은 사진(카톡으로 줄어든 것)은 키워서 읽어요', async () => {
  for (const deg of [0, 6]) {
    const { img } = photo(phoneLabel(), { unit: 1.9, deg, w: 960, h: 720 });
    assert.deepEqual(values(await readImage(img)), ALL, `${deg}도`);
  }
});

test('조금 흐리고 잡티가 있어도 읽어요', async () => {
  const { img } = photo(phoneLabel(), { unit: 3, deg: 5 });
  assert.deepEqual(values(await readImage(D.noise(D.blur(img, 1.2), 12))), ALL);
});

test('손이 떨리거나 초점이 안 맞아 막대 반 개 폭쯤 흐려도 읽어요(카톡으로 줄어든 사진도)', async () => {
  for (const [w, h, unit, soft] of [[1700, 1300, 3, 1.8], [1280, 960, 2, 1]]) {
    for (const deg of [0, -6]) {
      const { img } = photo(phoneLabel(), { w, h, unit, deg });
      assert.deepEqual(values(await readImage(D.noise(D.blur(img, soft), 6))), ALL, `막대 ${unit}픽셀 ${deg}도`);
    }
  }
});

test('흐린 상품 바코드를 엔진이 줄마다 똑같이 틀리게 읽어도, 틀린 값은 하나도 안 내보내요', async () => {
  // [값, 막대 폭, 흐림, 자리, 잡티, 잡티 씨앗]. 그림마다 엔진이 다른 값(검사 숫자까지 맞는)을 내놓아요.
  const tricky = [
    ['0193690863878', 1.99, 0.9, 0.9, 5, 3], ['0193690863878', 1.95, 0.8, 0.5, 10, 23], ['8807064045679', 1.92, 1, 0.5, 7, 106], ['0193690863878', 2.01, 1, 0.2, 10, 154],
    ['8807064045679', 1.95, 0.9, 0.1, 11, 231], ['8809290242303', 1.98, 1, 0.9, 6, 272], ['8804381489070', 1.91, 1, 0.9, 6, 327], ['0193690863878', 1.99, 0.8, 0.8, 12, 441],
  ];
  let right = 0;
  for (const [value, unit, soft, dx, noise, seed] of tricky) {
    const { img } = photo(D.label(130, 60).bars(value, bars(value), 17, 14, 32), { unit, w: 1210, h: 1210, cx: 605 + dx, n: 4 });
    const { codes, unsure } = await readAll(D.noise(D.blur(img, soft), noise, 0, seed));
    const got = values(codes);
    assert.ok(got.every(v => v === value), `${value}를 ${got}로 읽었어요`);
    assert.equal(got.length + unsure, 1, `${value}: 맞게 읽거나, 뺐다고 말해요`);
    right += got.length;
  }
  assert.ok(right >= 6, `맞게 읽은 것 ${right}`);
});

test('작고 잡티 많은 사진에서 엔진이 여러 줄에서 똑같이 틀리게 읽은 일련번호도 안 내보내요', async () => {
  // 662번 잡티에서는 엔진이 검사 글자까지 맞는 다른 값(SrW#RT5YU8!)을 두 줄 넘게 내놔요.
  for (const seed of [662, 1, 2, 3, 4]) {
    const img = D.paper(620, 200, 150);
    D.paste(img, D.label(190, 40).bars(SERIAL, bars(SERIAL), 17, 14, 11), { cx: 310.6, cy: 100, unit: 1.21, deg: 0, n: 4 });
    const got = values(await readImage(D.noise(D.blur(img, 0.44), 13, 0, seed)));
    assert.ok(got.every(v => v === SERIAL), `잡티 ${seed}: ${got}`);
  }
});

test('한두 줄로만 읽힌 바코드도 사진과 맞으면 내보내요(작고 잡티가 많은 사진, 많이 흐린 사진)', async () => {
  for (const [w, h, unit, soft, noise] of [[1280, 960, 1.6, 0.8, 14], [1700, 1300, 3, 2.1, 6]]) {
    const { img } = photo(phoneLabel(), { w, h, unit });
    assert.deepEqual(values(await readImage(D.noise(D.blur(img, soft), noise))), ALL, `막대 ${unit}픽셀`);
  }
});

test('Code 39도 읽어요(굵은 막대가 가는 막대의 두 배여도 세 배여도)', async () => {
  const all = ['ABCDEFGHIJKLM', 'NOPQRSTUVWXYZ', '0123456789-. $', 'GPTEST0001/+%'];
  for (const bold of [2, 3]) {
    const one = D.label(290, 140);
    all.forEach((text, i) => one.bars(text, D.code39(text, 1, bold), 14, 10 + i * 32, 14));
    const { img } = photo(one, { unit: 3, deg: 2 });
    assert.deepEqual(values(await readImage(D.noise(D.blur(img, 0.8), 5))), [...all].sort(), `${bold}배`);
  }
});

test('그늘이 지거나 어두운 책상이 같이 찍혀도 읽어요(멀리서도, 라벨 하나를 가까이서도)', async () => {
  for (const [w, h, unit, desk, deg] of [[1700, 1300, 3, 35, 0], [1700, 1300, 3, 120, 5], [4000, 3000, 7.5, 60, 0]]) {
    const img = D.paper(w, h, desk);
    D.paste(img, phoneLabel(), { cx: w / 2, cy: h / 2, unit, deg, n: 2 });
    // 라벨의 왼쪽이 그늘이에요(밝기 3분의 1에서 차츰 밝아져요).
    const px = img.px.map((v, i) => v * Math.min(1, 0.33 + Math.max(0, (i % w) / w - 0.3) * 2.8));
    assert.deepEqual(values(await readImage({ ...img, px })), ALL, `책상 ${desk} ${deg}도`);
  }
});

test('라벨 하나나 바코드 하나를 사진 가득 크게 찍어도 읽어요', async () => {
  const big = async (one, w, h, more) => {
    const img = D.paper(w, h);
    D.paste(img, one, { cx: w / 2, cy: h / 2, n: 1, ...more });
    return values(await readImage(img));
  };
  assert.deepEqual(await big(boxLabel(), 4000, 3000, { unit: 14, deg: 8 }), ['SMA175AA1234567Z', MATRIX, EAN].sort());
  assert.deepEqual(await big(D.label(125, 70).bars(UPC, bars(UPC), 15, 10, 50), 4000, 3000, { unit: 30, deg: 3 }), [UPC]);
  assert.deepEqual(await big(D.label(22, 22).matrix(MATRIX, D.dataMatrix(MATRIX), 4, 4), 3000, 3000, { unit: 120, deg: 5 }), [MATRIX]);
});

test('큰 사진 한 장에 상자 여섯: 저마다 다르게 기울어도 다 읽고, 같은 상품 바코드도 상자마다 하나씩 남아요', async () => {
  const img = D.paper(4000, 3000);
  const want = [];
  [1, -3, 6, -8, 12, 2].forEach((deg, i) => {
    const serial = `SGPTEST00${10 + i}`;
    const imei = `49015420323${7000 + i * 13}`;
    D.paste(img, phoneLabel(serial, imei), { cx: 720 + (i % 3) * 1280, cy: 800 + Math.floor(i / 3) * 1400, unit: 3, deg, n: 2 });
    want.push(serial, imei, EID, UPC);
  });
  const { codes, unsure } = await readAll(img);
  assert.deepEqual([values(codes), unsure], [want.sort(), 0]);
});

test('바코드가 없는 사진은 빈 목록이고, 뺀 것이 있다고도 안 해요: 빈 종이 · 잡티 · 글씨만 · 아주 작은 그림', async () => {
  const words = D.label(300, 150);
  for (let y = 10; y < 140; y += 13) words.words(10, y, 270, 9, y);
  for (const [name, img] of [
    ['빈 종이', D.paper(1300, 1300)],
    ['잡티', D.noise(D.paper(1300, 1300, 128), 120)],
    ['글씨만', photo(words, { deg: 7 }).img],
    ['한 점', D.paper(1, 1)],
    ['가는 줄', D.paper(3000, 2)],
  ]) assert.deepEqual(await readAll(img), { codes: [], unsure: 0 }, name);
});
