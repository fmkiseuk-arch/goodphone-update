// 사진 속 바코드 읽기의 셈하는 부분(barcode-math.js): 어디를 볼지, 되돌리기, 같은 것 줄이기, 이름 바꾸기, 못 여는 까닭.
// 엔진(wasm)으로 진짜 읽어 보는 시험은 barcode-read.test.mjs예요. 값은 모두 지어낸 것이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../barcode-math.js';
import * as D from './draw-barcode.mjs';

const near = (got, want, slack, note) => assert.ok(Math.abs(got - want) <= slack, `${note ?? ''} ${got} ≈ ${want}(±${slack})`);
/** 기울지 않은 자리의 왼쪽 위 · 오른쪽 아래. */
const edges = v => [v.cx - v.w / 2, v.cy - v.h / 2, v.cx + v.w / 2, v.cy + v.h / 2];
/** 사진 속 네모 바코드 자리(x, y, 폭, 높이)를 시계 방향으로 deg도 돌린 네 귀퉁이. */
const quad = (x, y, w, h, deg = 0) => {
  const c = Math.cos((deg * Math.PI) / 180);
  const s = Math.sin((deg * Math.PI) / 180);
  const at = (a, b) => [x + w / 2 + (a - w / 2) * c - (b - h / 2) * s, y + h / 2 + (a - w / 2) * s + (b - h / 2) * c];
  return [at(0, 0), at(w, 0), at(w, h), at(0, h)];
};
const read = (raw, format, q) => ({ raw, format, quad: q });
/** 바코드마다 하나로 모은 목록만(뺀 수는 따로 봐요). */
const settled = (...args) => M.settle(...args).codes;
const values = list => list.map(c => c.raw);
/** 읽는 방향의 기울기(도). */
const leanOf = ([x0, y0, x1, y1]) => (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;

test('작은 사진과 폰 사진은 그대로, 아주 큰 사진만 비율을 지켜 줄여요', () => {
  assert.deepEqual(M.workSize(4000, 3000), { w: 4000, h: 3000 });
  assert.deepEqual(M.workSize(5712, 4284), { w: 5712, h: 4284 }); // 아이폰 2400만 화소
  assert.deepEqual(M.workSize(1, 1), { w: 1, h: 1 });
  assert.deepEqual(M.workSize(1080, 20000), { w: 1080, h: 20000 }); // 카톡 대화를 길게 캡처한 것
  const big = M.workSize(16320, 12240);
  assert.ok(big.w * big.h <= 25.1e6, `${big.w}x${big.h}`);
  near(big.w / big.h, 16320 / 12240, 0.001, '비율');
  assert.deepEqual(M.workSize(100_000_000, 1), { w: 50_000_000, h: 1 }); // 0픽셀이 되지 않아요
});

test('줄여서 읽은 자리를 원래 사진의 자리로 되돌려요(사진 밖으로 안 나가요)', () => {
  const photo = { w: 8001, h: 6003 };
  const small = M.workSize(photo.w, photo.h);
  const at = [100, 200, small.w, small.h];
  const [got] = M.toPhoto([{ raw: 'SQW3RT5YU8P', format: 'CODE_128', bbox: at, axis: at }], small, photo);
  assert.deepEqual([got.raw, got.format, got.bbox.slice(2), got.axis], ['SQW3RT5YU8P', 'CODE_128', [8001, 6003], got.bbox]);
  near(got.bbox[0], (100 * 8001) / small.w, 0.5);
  near(got.bbox[1], (200 * 6003) / small.h, 0.5);
  const same = { raw: 'A', format: 'QR_CODE', bbox: [1, 2, 3, 4], axis: [3, 3, 1, 3] };
  assert.deepEqual(M.toPhoto([same], { w: 9, h: 9 }, { w: 9, h: 9 }), [same]);
});

test('밝기는 엔진과 같은 무게로 셈해요', () => {
  const out = new Uint8Array(6);
  M.lumaInto(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255]), out, 1);
  assert.deepEqual([...out], [0, 255, 0, 76, 150, 0]);
});

/** 엔진 흉내: 준 밝기와 시킨 것을 적고, 빌려 간 자리를 돌려줬는지 봐요. */
function fakeEngine(answer) {
  const engine = { HEAPU8: new Uint8Array(4096), asked: [], left: new Set(), room: 4096 };
  engine._malloc = size => {
    if (size > engine.room) return 0;
    engine.left.add(64);
    return 64;
  };
  engine._free = at => engine.left.delete(at);
  engine.readBarcodesFromPixmap = (at, w, h, ask) => {
    engine.asked.push({ px: engine.HEAPU8.slice(at, at + w * h), w, h, ask });
    const list = answer();
    engine.left.add('답');
    return { size: () => list.length, get: i => list[i], delete: () => engine.left.delete('답') };
  };
  return engine;
}

test('엔진에는 밝기 그림을 그대로 주고, 빌려 쓴 메모리는 읽다가 망가져도 꼭 돌려줘요', () => {
  const corner = (x, y) => ({ x, y });
  const position = { topLeft: corner(1, 2), topRight: corner(9, 2), bottomRight: corner(9, 6), bottomLeft: corner(1, 6) };
  const img = { w: 16, h: 16, px: Uint8Array.from({ length: 256 }, (_, i) => i) };
  const engine = fakeEngine(() => [{ text: 'SGPTEST0001', format: 'Code128', position }]);
  assert.deepEqual(M.engineOf(engine)(img, 'bars'), [{ raw: 'SGPTEST0001', format: 'Code128', quad: [[1, 2], [9, 2], [9, 6], [1, 6]] }]);
  assert.deepEqual([engine.asked[0].px, engine.asked[0].w, engine.asked[0].h, engine.asked[0].ask], [img.px, 16, 16, M.ENGINE.bars]);
  assert.equal(engine.left.size, 0);
  const broken = fakeEngine(() => {
    throw new Error('엔진이 망가졌어요');
  });
  assert.throws(() => M.engineOf(broken)(img, 'squares'), /망가졌어요/);
  assert.equal(broken.left.size, 0);
  // 메모리가 모자라면 엉뚱한 자리에 쓰지 않고 그만둬요(그러면 Worker를 새로 띄워요).
  const full = fakeEngine(() => []);
  full.room = 10;
  assert.throws(() => M.engineOf(full)(img, 'bars'), /메모리/);
  assert.equal(full.asked.length, 0);
});

test('막대와 네모를 따로 시켜요: 둘을 더하면 폰 상자의 여섯 가지이고, 색을 뒤집어 보는 것은 네모만이에요', () => {
  const kinds = name => M.ENGINE[name].formats.split(',').sort();
  assert.deepEqual([kinds('bars'), kinds('level')], [['Code128', 'Code39Std', 'EAN13', 'UPCA'], ['Code128', 'Code39Std', 'EAN13', 'UPCA']]);
  assert.deepEqual([kinds('squares'), kinds('inverted')], [['DataMatrix', 'QRCodeModel2'], ['DataMatrix', 'QRCodeModel2']]);
  assert.deepEqual(Object.values(M.ENGINE).map(e => e.tryInvert), [false, false, false, true]);
  // 한 줄만 읽혀도 값을 받고(맞는지는 우리가 봐요), 인쇄된 글자 그대로 받아요.
  for (const e of Object.values(M.ENGINE)) assert.deepEqual([e.minLineCount, e.textMode, e.returnErrors, e.tryDownscale], [1, 0, false, false]);
});

test('보는 차례: 통째로, 짧은 변이 1,200보다 작으면 2배로, 긴 변이 3,000보다 크면 조각으로', () => {
  const kinds = (w, h) => M.plainViews(w, h).map(v => [Math.round(v.w), Math.round(v.h), v.scale]);
  assert.deepEqual(kinds(960, 1280), [[960, 1280, 1], [960, 1280, 2]]);
  assert.deepEqual(kinds(1199, 1600), [[1199, 1600, 1], [1199, 1600, 2]]);
  assert.deepEqual(kinds(1200, 1600), [[1200, 1600, 1]]);
  assert.deepEqual(kinds(3000, 2250), [[3000, 2250, 1]]);
  const large = M.plainViews(3001, 2250);
  assert.ok(large.length > 1 && large.slice(1).every(v => v.scale === 1 && v.w < 3001));
  // 길고 좁은 그림은 둘 다 해요.
  const long = M.plainViews(800, 6000);
  assert.ok(long.some(v => v.scale === 2) && long.filter(v => v.scale === 1).length > 1);
  // 카톡 대화를 길게 캡처한 것은 덜 키우고, 더 길면 조각으로만 봐요(시간에 끝이 있게).
  const chat = M.plainViews(1080, 9000).filter(v => v.scale > 1);
  assert.ok(chat.length > 1 && chat[0].scale < 2);
  near(chat.reduce((n, v) => n + v.w * v.h * v.scale ** 2, 0), 30e6, 1);
  assert.ok(M.plainViews(1080, 20000).every(v => v.scale <= 1));
  // 2400만 화소를 통째로 볼 때는 줄여서 봐요(조각은 그대로).
  const huge = M.plainViews(5712, 4284);
  assert.ok(huge[0].scale < 1 && huge[0].w * huge[0].h * huge[0].scale ** 2 <= 16.1e6);
  assert.ok(huge.slice(1).every(v => v.scale === 1));
});

test('조각들은 사진을 빈틈없이 덮고, 이웃끼리 600픽셀씩 겹치고, 사진 밖으로 안 나가요', () => {
  for (const [w, h] of [[4000, 3000], [3000, 4000], [4032, 3024], [5712, 4284], [3001, 900], [12000, 700]]) {
    const tiles = M.plainViews(w, h).filter(v => v.scale === 1).slice(1).map(edges);
    assert.ok(tiles.length > 1, `${w}x${h}`);
    for (const [x0, y0, x1, y1] of tiles) assert.ok(x1 - x0 <= 1900 && y1 - y0 <= 1900, `${w}x${h} 조각이 커요`);
    for (const [x0, y0, x1, y1] of tiles) assert.ok(x0 >= -1e-6 && y0 >= -1e-6 && x1 <= w + 1e-6 && y1 <= h + 1e-6, `${w}x${h}`);
    for (const [size, a, b] of [[w, 0, 2], [h, 1, 3]]) {
      const cuts = [...new Map(tiles.map(t => [Math.round(t[a]), [t[a], t[b]]])).values()].sort((p, q) => p[0] - q[0]);
      near(cuts[0][0], 0, 1e-6, '처음');
      near(cuts.at(-1)[1], size, 1e-6, '끝');
      for (let i = 1; i < cuts.length; i += 1) assert.ok(cuts[i - 1][1] - cuts[i][0] >= 600 - 1e-6, `${w}x${h} 겹침 ${cuts[i - 1][1] - cuts[i][0]}`);
    }
  }
});

test('밝기 펴기: 그늘진 곳도 밝은 곳도 막대는 검게, 종이는 희게 돼요', () => {
  const img = D.paper(600, 200, 230);
  for (let x = 40; x < 560; x += 6) for (let y = 30; y < 170; y += 1) img.px.fill(40, y * 600 + x, y * 600 + x + 3);
  // 왼쪽 절반은 책상 그늘이 져서 밝기가 3분의 1이에요. 종이(그늘)가 막대(밝은 곳)와 비슷해져요.
  const dim = { ...img, px: img.px.map((v, i) => (i % 600 < 300 ? v / 3 : v)) };
  const out = M.evenLight(dim);
  assert.deepEqual([out.w, out.h, out.px.length], [600, 200, 120000]);
  for (const x of [101, 191, 411, 491]) {
    const bar = 40 + Math.floor((x - 40) / 6) * 6 + 1;
    assert.ok(out.px[100 * 600 + bar] < 40, `막대 ${bar}: ${out.px[100 * 600 + bar]}`);
    assert.ok(out.px[100 * 600 + bar + 3] > 215, `종이 ${bar + 3}: ${out.px[100 * 600 + bar + 3]}`);
  }
});

test('밝기 펴기: 아무것도 없는 곳의 잡티는 검게 키우지 않고, 아주 작은 그림도 돼요', () => {
  const plain = M.evenLight(D.noise(D.paper(300, 300, 120), 8));
  assert.ok(Math.min(...plain.px) > 150, `${Math.min(...plain.px)}`);
  for (const [w, h] of [[1, 1], [3, 200], [200, 3], [25, 25]]) assert.equal(M.evenLight(D.paper(w, h)).px.length, w * h);
});

test('떠내기: 그대로 떠내면 같은 픽셀이고, 돌리고 키워도 되돌린 자리가 맞아요', () => {
  const img = { w: 40, h: 30, px: Uint8Array.from({ length: 1200 }, (_, i) => i % 251) };
  const part = M.lift(img, { cx: 15, cy: 10, w: 10, h: 8, deg: 0, scale: 1 });
  assert.deepEqual([part.img.w, part.img.h], [10, 8]);
  for (let y = 0; y < 8; y += 1) for (let x = 0; x < 10; x += 1) assert.equal(part.img.px[y * 10 + x], img.px[(y + 6) * 40 + x + 10]);
  assert.deepEqual(part.back(0, 0), [10, 6]);
  // 까만 점 하나를 찍고, 여러 각도와 배율로 떠낸 그림에서 가장 까만 곳을 되돌리면 그 점이에요.
  const dot = { w: 200, h: 160, px: new Uint8Array(200 * 160).fill(230) };
  for (let y = 58; y < 62; y += 1) for (let x = 128; x < 132; x += 1) dot.px[y * 200 + x] = 0;
  for (const deg of [0, 7, -31, 90, 180]) {
    for (const scale of [1, 2, 1.4, 0.8]) {
      const { img: seen, back } = M.lift(dot, { cx: 100, cy: 80, w: 190, h: 150, deg, scale });
      let [sx, sy, n] = [0, 0, 0];
      seen.px.forEach((v, i) => {
        if (v < 60) {
          sx += (i % seen.w) + 0.5;
          sy += Math.floor(i / seen.w) + 0.5;
          n += 1;
        }
      });
      assert.ok(n > 0, `${deg}도 ${scale}배`);
      const [x, y] = back(sx / n, sy / n);
      near(x, 130, 0.7, `${deg}도 ${scale}배 가로`);
      near(y, 60, 0.7, `${deg}도 ${scale}배 세로`);
    }
  }
});

test('아주 긴 캡처(세로 4만 픽셀)의 맨 아래에서도 자리가 어긋나지 않아요', () => {
  const small = D.paper(600, 700);
  labelOn(small, 300, 350, 5, 2.2);
  const far = 39000;
  const long = { w: 600, h: far + 700, px: new Uint8Array(600 * (far + 700)).fill(255) };
  long.px.set(small.px, 600 * far);
  for (const how of [{ deg: 5, scale: 2, tall: 1 / 3, rows: 3 }, { deg: 95, scale: 1, tall: 1 / 3, rows: 3 }, { deg: 50, scale: 2, tall: 1 / 3, rows: 3 }, { deg: 0, scale: 2 }]) {
    const view = { cx: 300, cy: 350, w: 400, h: 300, ...how };
    const [there, here] = [M.lift(long, { ...view, cy: 350 + far }, 3), M.lift(small, view, 3)].map(({ img }) => img);
    assert.ok(there.w === here.w && Buffer.compare(there.px, here.px) === 0, `${how.deg}도`);
  }
  const at = spots => spots.map(({ cx, cy, deg }) => [cx, cy, deg].map(v => Math.round(v * 10)));
  assert.deepEqual(at(M.barsIn(long).map(b => ({ ...b, cy: b.cy - far }))), at(M.barsIn(small)));
});

test('떠내기: 막대만 읽을 자리는 세로만 3분의 1로 줄여도 되돌린 자리가 맞고, 줄이는 세 줄은 평균을 내요', () => {
  const dot = { w: 240, h: 200, px: new Uint8Array(240 * 200).fill(230) };
  for (let y = 74; y < 86; y += 1) for (let x = 144; x < 156; x += 1) dot.px[y * 240 + x] = 0;
  for (const deg of [0, 7, -31, 90, 180]) {
    for (const scale of [1, 2, 3]) {
      const { img: seen, back } = M.lift(dot, { cx: 120, cy: 100, w: 190, h: 159, deg, scale, tall: 1 / 3, rows: 3 });
      assert.deepEqual([seen.w, seen.h], [190 * scale, 53]);
      let [sx, sy, n] = [0, 0, 0];
      // 줄어든 줄은 검은 곳과 흰 곳이 섞이기도 해서, 어두운 만큼 무게를 둔 가운데를 봐요.
      seen.px.forEach((v, i) => {
        [sx, sy, n] = [sx + (230 - v) * ((i % seen.w) + 0.5), sy + (230 - v) * (Math.floor(i / seen.w) + 0.5), n + 230 - v];
      });
      const [x, y] = back(sx / n, sy / n);
      near(x, 150, 0.6, `${deg}도 ${scale}배 가로`);
      near(y, 80, 0.6, `${deg}도 ${scale}배 세로`);
    }
  }
  // 줄마다 밝기가 30 · 90 · 150인 사진은 어디서나 90이 돼요. 한 줄만 골라 보면 잡티가 그대로 남아요.
  const rows = { w: 30, h: 30, px: Uint8Array.from({ length: 900 }, (_, i) => 30 + 60 * (Math.floor(i / 30) % 3)) };
  assert.ok(M.lift(rows, { cx: 15, cy: 15, w: 30, h: 30, deg: 0, scale: 2, tall: 1 / 3, rows: 3 }).img.px.every(v => v === 90));
});

test('반으로 줄이기: 네 픽셀의 평균이에요. 홀수로 남는 끝 줄은 버리고, 한 픽셀짜리도 돼요', () => {
  const halved = (w, ...px) => {
    const out = M.halfOf({ w, h: px.length / w, px: Uint8Array.from(px) });
    return [out.w, out.h, ...out.px];
  };
  assert.deepEqual(halved(4, 0, 10, 100, 100, 20, 30, 100, 101), [2, 1, 15, 100]);
  assert.deepEqual(halved(5, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14), [2, 1, 3, 5]);
  assert.deepEqual(halved(1, 9), [1, 1, 9]);
});

test('떠내기: 사진 밖은 가장자리 밝기로 채워요', () => {
  const img = { w: 10, h: 10, px: new Uint8Array(100).fill(77) };
  assert.ok(M.lift(img, { cx: 0, cy: 0, w: 30, h: 30, deg: 12, scale: 2 }).img.px.every(v => v === 77));
  assert.ok(M.lift(img, { cx: 9, cy: 9, w: 8, h: 8, deg: 0, scale: 1 }).img.px.every(v => v === 77));
});

test('또렷하게: 양옆보다 어두운 곳은 더 어둡게, 밝은 곳은 더 밝게. 고른 곳과 위아래 차이는 그대로예요', () => {
  const sharp = (reach, ...rows) => [...M.sharpen({ w: rows[0].length, h: rows.length, px: Uint8Array.from(rows.flat()) }, reach).px];
  assert.deepEqual(sharp(1, [120, 120, 120], [40, 40, 40]), [120, 120, 120, 40, 40, 40]);
  assert.deepEqual(sharp(1, [200, 200, 120, 200, 200, 200]), [200, 240, 40, 240, 200, 200]);
  assert.deepEqual(sharp(2, [200, 200, 120, 200, 200, 200]), [240, 200, 40, 200, 240, 200]);
  assert.deepEqual(sharp(1, [250, 10, 250]), [255, 0, 255]);
});

test('또렷하게 할 때 견주는 폭은 원래 사진으로 1.3 ~ 2픽셀이에요(상자가 많아 덜 키운 사진도)', () => {
  // 더 좁으면 흐린 사진을, 더 넓으면 막대가 가는 사진을 덜 읽어요.
  assert.deepEqual([1, 1.2, 1.45, 1.5, 1.65, 2].map(M.crispOf), [2, 2, 2, 3, 3, 3]);
});

/** 바코드 네 줄짜리 라벨을 종이에 붙이고, 붙은 바코드들의 자리를 돌려줘요. */
const labelOn = (img, cx, cy, deg, unit = 2.5) => {
  const one = D.label(230, 120);
  ['SQW3RT5YU8P', '490154203237518', 'SGPTEST0001', '8806097679431'].forEach((v, i) => one.bars(v, v.length === 13 ? D.ean13(v) : D.code128(v), 20, 12 + i * 27, 14));
  return D.paste(img, one, { cx, cy, unit, deg, n: 2 });
};

/** 바코드의 네 귀퉁이가 볼 자리 안에 여유 있게(20픽셀) 드는지. */
const holds = (view, corners) => {
  const c = Math.cos((view.deg * Math.PI) / 180);
  const s = Math.sin((view.deg * Math.PI) / 180);
  return corners.every(([x, y]) => {
    const u = (x - view.cx) * c + (y - view.cy) * s;
    const v = (y - view.cy) * c - (x - view.cx) * s;
    return Math.abs(u) < view.w / 2 - 20 && Math.abs(v) < view.h / 2 - 20;
  });
};

test('기운 라벨 찾기: 라벨마다 제 기울기를 1도 안쪽으로 재고, 바코드 양옆 빈 자리까지 넣어서 봐요', () => {
  for (const deg of [0, 3, -8, 20, -40, 88]) {
    const img = D.paper(1300, 1300);
    const marks = labelOn(img, 650, 650, deg);
    const [spot] = M.spotsOf(img);
    assert.ok(spot, `${deg}도`);
    near((((spot.deg - deg) % 180) + 270) % 180 - 90, 0, 1, `${deg}도`);
    const [view] = M.tiltViews(img);
    for (const mark of marks) assert.ok(holds(view, mark.quad), `${deg}도 ${mark.raw}`);
  }
});

test('기운 라벨 찾기: 옆에 붙은 라벨이 다르게 기울어도 따로 재요', () => {
  const img = D.paper(1700, 700);
  labelOn(img, 430, 350, 6);
  labelOn(img, 1240, 350, -5);
  const spots = M.spotsOf(img).slice(0, 2).sort((a, b) => a.cx - b.cx);
  near(spots[0].deg, 6, 1, '왼쪽');
  near(spots[1].deg, -5, 1, '오른쪽');
});

test('기운 라벨 찾기: 검은 라벨의 흰 칸에 찍힌 길고 얇은 바코드도 토막 나지 않아요', () => {
  // 흰 칸의 가장자리는 막대와 직각이에요. 막대 바로 옆을 지나가서, 막대의 방향만 보면 방향이 없는 곳으로 보여요.
  const values = { line: 'CT5PM1234567Z', matrix: 'AXP1234567A', product: '8806097679431' };
  for (const [quiet, unit] of [[10, 3], [10, 2], [6, 3]]) {
    for (const deg of [4, -7, 15, -30, 93]) {
      const img = D.paper(1200, 1200, 150);
      const [, line] = D.paste(img, D.darkLabel(values, quiet), { cx: 600, cy: 600, unit, deg, n: 2 });
      const view = M.tiltViews(img).find(v => holds(v, line.quad));
      assert.ok(view, `흰 칸 ${quiet} 막대 ${unit}픽셀 ${deg}도: 번호 줄이 다 든 자리가 없어요`);
      near((((view.deg - deg) % 180) + 270) % 180 - 90, 0, 1, `${deg}도`);
    }
  }
  // 줄이 더 얇으면 막대보다 흰 칸의 가장자리가 더 많은 칸이 섞여요. 그런 칸은 막대를 가로지르는 방향이 90도 돌아가 보여요.
  const bits = D.code128(values.line);
  for (const [deg, gap] of [[5, 8], [-14, 4], [33, 8], [82, 4]]) {
    const one = D.label(bits.length + 50, 60).words(17, 6, 90, 7, 3, 225).words(17, 50, 100, 5, 4, 225);
    one.ground = 26;
    one.boxes.push([15, 28 - gap, bits.length + 35, 32 + gap, 225]);
    const img = D.paper(900, 900, 150);
    const [line] = D.paste(img, one.bars(values.line, bits, 25, 28, 4), { cx: 450, cy: 450, unit: 2.2, deg, n: 3 });
    for (const soft of [0.5, 1.1]) assert.ok(M.tiltViews(D.blur(img, soft)).some(v => holds(v, line.quad)), `얇은 줄 ${deg}도 여백 ${gap}칸 흐림 ${soft}`);
  }
});

test('기운 라벨 찾기: 상자 모서리와 라벨 테두리의 가는 선이 라벨을 상자 앞면만큼 키우지 않아요(크면 덜 키워 봐서 덜 읽혀요)', () => {
  const [face, tall, unit] = [360, 150, 3];
  const frame = (x0, y0, x1, y1) => [[x0, y0, x1, y0 + 1, 60], [x0, y1 - 1, x1, y1, 60], [x0, y0, x0 + 1, y1, 60], [x1 - 1, y0, x1, y1, 60]];
  const one = D.label(face, 2 * tall);
  ['8806097679431', '8806095123455'].forEach((v, i) => {
    const y = i * tall;
    one.boxes.push(...frame(0, y, face, y + tall), ...frame(225, y + 70, 340, y + 130));
    one.bars(v, D.ean13(v), 235, y + 78, 30).words(235, y + 114, 95, 8, i + 1);
  });
  for (const deg of [4, 20]) {
    const img = D.paper(1500, 1570, 150);
    const marks = D.paste(img, one, { cx: 750, cy: 785, unit, deg, n: 2 });
    const views = M.tiltViews(img);
    for (const { raw, quad: at } of marks) assert.ok(views.some(v => holds(v, at)), `${deg}도 ${raw}`);
    const large = Math.max(...views.map(v => v.w * v.h)) / (face * 2 * tall * unit * unit);
    assert.ok(large < 0.4, `${deg}도: 가장 큰 자리가 상자 앞면의 ${large.toFixed(2)}배`);
  }
});

test('기운 라벨 찾기: 표가 빽빽한 종이 위에 조금 비뚤게 놓인 라벨은 종이가 아니라 제 기울기로 세워 봐요', () => {
  // 종이와 라벨이 한 덩어리가 되면 종이의 기울기로 서요. 4도만 어긋나도 얇은 번호 줄이 안 읽혀요.
  for (const [sheet, off] of [[2, 4], [2, -5], [-6, 8], [0, 0.2]]) {
    const img = D.paper(1300, 1300);
    D.paste(img, D.table(1900, 1900), { cx: 650, cy: 650, unit: 1, deg: sheet, n: 2 });
    const marks = labelOn(img, 650, 650, sheet + off, 1.75);
    const views = M.tiltViews(D.blur(img, 0.8)).filter(v => Math.abs(v.deg - sheet - off) < 1 && v.scale > 1.5);
    for (const { raw, quad: at } of marks) assert.ok(views.some(v => holds(v, at)), `종이 ${sheet}도 라벨 ${off}도 어긋남 ${raw}`);
  }
});

test('기운 라벨 찾기: 줄만 촘촘한 종이에 나란히 놓인 라벨은 종이와 달리 막대를 가로지르는 쪽으로 세워 봐요', () => {
  // 그런 종이는 줄을 가로지르는 쪽, 곧 90도 돌아간 쪽으로 서요. 그렇게 세우면 라벨의 막대를 또렷하게 하지 못해요.
  const sheet = D.label(1900, 1900);
  for (let y = 0; y < 1900; y += 40) sheet.boxes.push([0, y, 1900, y + 3]);
  const img = D.paper(1300, 1300);
  D.paste(img, sheet, { cx: 650, cy: 650, unit: 1, deg: 5, n: 2 });
  const marks = labelOn(img, 650, 650, 5.2, 1.75);
  const views = M.tiltViews(D.blur(img, 0.8)).filter(v => Math.abs(v.deg - 5.2) < 1);
  for (const { raw, quad: at } of marks) assert.ok(views.some(v => holds(v, at)), raw);
});

test('기운 라벨 찾기: 빈 종이 · 잡티 · 아주 작은 그림은 없음', () => {
  assert.deepEqual(M.spotsOf(D.paper(800, 600)), []);
  assert.deepEqual(M.spotsOf(D.noise(D.paper(800, 600, 128), 120)), []);
  for (const [w, h] of [[1, 1], [2, 40], [40, 2], [33, 33], [34, 34]]) assert.deepEqual(M.spotsOf(D.paper(w, h)), []);
});

test('세워 볼 자리: 이미 2배로 본 작은 사진의 곧은 라벨은 다시 안 보고, 기운 것과 큰 사진은 봐요', () => {
  const small = D.paper(1000, 900);
  labelOn(small, 500, 450, 0);
  assert.deepEqual(M.tiltViews(small), []);
  const tilted = D.paper(1000, 900);
  labelOn(tilted, 500, 450, 5);
  const views = M.tiltViews(tilted);
  assert.equal(views.length, 1);
  near(views[0].deg, 5, 1);
  assert.equal(views[0].scale, 2);
  const large = D.paper(2000, 1500);
  labelOn(large, 900, 700, 0);
  assert.equal(M.tiltViews(large).length, 1);
});

test('세워 볼 자리: 책상 위 라벨 하나는 한 번만 세워 봐요(상자 모서리의 가는 선까지 따로 보면 느려지기만 해요)', () => {
  for (const [desk, deg] of [[150, 6], [60, -11]]) {
    const img = D.paper(1600, 1300, desk);
    const marks = labelOn(img, 800, 650, deg, 3);
    const views = M.tiltViews(M.evenLight(D.noise(D.blur(img, 0.8), 4)));
    assert.equal(views.length, 1, `책상 밝기 ${desk}`);
    for (const { raw, quad: at } of marks) assert.ok(holds(views[0], at), raw);
  }
});

test('세워 볼 자리: 가까이 찍은 큰 라벨의 긴 바코드도 잘리지 않고 한 자리에 통째로 들어요', () => {
  for (const unit of [5, 7, 9, 12, 15]) {
    const img = D.paper(4000, 3000);
    const marks = labelOn(img, 2000, 1500, 3, unit);
    // 막대가 아주 굵으면 원래 크기에서는 라벨이 토막 나요. 반으로 줄인 그림이 맡아요.
    const k = unit < 10 ? 1 : 2;
    const views = k === 1 ? M.tiltViews(img) : M.tiltViews(M.lift(img, { cx: 2000, cy: 1500, w: 4000, h: 3000, deg: 0, scale: 0.5 }).img, 1);
    for (const mark of marks) assert.ok(views.some(v => holds(v, mark.quad.map(p => p.map(x => x / k)))), `줄 하나 ${unit}픽셀 ${mark.raw}`);
    if (k === 2) assert.ok(views.every(v => v.scale === 1), '굵은 것을 보는 그림이라 안 키워요');
  }
});

test('세워 볼 자리: 라벨이 빽빽해도 빠지는 라벨이 없어요(덜 키워서라도 다 봐요)', () => {
  const img = D.paper(5712, 4284);
  const labels = Array.from({ length: 30 }, (_, i) => [571 + (i % 5) * 1142, 357 + Math.floor(i / 5) * 714, [4, -5, 7][i % 3]]);
  for (const [x, y, deg] of labels) labelOn(img, x, y, deg, 3.9);
  const views = M.tiltViews(img);
  for (const [x, y, deg] of labels) {
    assert.ok(views.some(v => Math.abs(v.deg - deg) < 1 && Math.hypot(v.cx - x, v.cy - y) < 120), `(${x}, ${y}) 라벨이 빠졌어요`);
  }
  assert.ok(views.every(v => v.scale >= 1 && v.scale <= 2));
  assert.ok(views.reduce((n, v) => n + v.w * v.h * v.scale ** 2, 0) <= 30e6 + 1);
});

test('세워 볼 자리: 비스듬한 줄무늬 천 위에서 찍어도 그 위의 라벨은 줄이지 않고 보고, 다 더한 넓이에는 끝이 있어요', () => {
  // 비스듬한 무늬를 감싼 네모는 사진보다 넓어서, 그대로 봐도 한도를 넘어요. 그런 무늬 때문에 라벨을 안 보거나 줄여서 보면 안 돼요.
  for (const [name, gap, least] of [['천 하나', 0, 2], ['나란히 놓인 천 둘', 200, 1]]) {
    const img = D.paper(5000, 4000);
    for (let y = 0; y < 4000; y += 1) for (let x = 0; x < 5000; x += 1) if ((x + y) % 20 < 9 && Math.abs(x - 2500) >= gap / 2) img.px[y * 5000 + x] = 60;
    const labels = [[1200, 1000, 5], [3700, 2900, -7]].map(([x, y, deg]) => labelOn(img, x, y, deg));
    const views = M.tiltViews(img);
    for (const { raw, quad: at } of labels.flat()) assert.ok(views.some(v => v.scale >= least && holds(v, at)), `${name} ${raw}`);
    assert.ok(views.reduce((n, v) => n + v.w * v.h * v.scale ** 2, 0) <= 30e6 + 1, name);
  }
});

/** 두 방향의 차이(도). 거꾸로 선 것은 같은 것으로 봐요. */
const apart = (p, q) => Math.abs(((((p - q) % 180) + 270) % 180) - 90);
/** 바코드의 네 귀퉁이 → 가운데와 읽는 방향(도). */
const lineOf = ([a, b, c, d]) => ({ x: (a[0] + b[0] + c[0] + d[0]) / 4, y: (a[1] + b[1] + c[1] + d[1]) / 4, deg: leanOf([a[0] + d[0], a[1] + d[1], b[0] + c[0], b[1] + c[1]]) });
/** 그 점을 덮는 막대 줄들. */
const barsOver = (found, { x, y }) => found.filter(f => {
  const [c, s] = [Math.cos((f.deg * Math.PI) / 180), Math.sin((f.deg * Math.PI) / 180)];
  return Math.abs((x - f.cx) * c + (y - f.cy) * s) < f.w / 2 && Math.abs((y - f.cy) * c - (x - f.cx) * s) < f.h / 2;
});

test('막대 줄 찾기: 비스듬히 찍혀 한 라벨 안에서도 바코드마다 기울기가 다르면, 저마다 제 자리와 제 기울기로 찾아요', () => {
  const one = D.label(330, 150);
  ['SQW3RT5YU8P', '490154203237518', 'SGPTEST0001'].forEach((v, i) => one.bars(v, D.code128(v), 16, 20 + i * 42, 11));
  one.bars('8806097679431', D.ean13('8806097679431'), 215, 60, 32);
  for (const [deg, tilt] of [[0, 0], [8, 0], [-14, 30], [3, 45], [95, 40]]) {
    const img = D.paper(1500, 1500);
    const lines = D.paste(img, one, { cx: 750, cy: 750, unit: 2.7, deg, tilt, far: 700, n: 3 }).map(m => ({ ...m, ...lineOf(m.quad) }));
    const found = M.barsIn(M.evenLight(img));
    for (const line of lines) {
      const mine = barsOver(found, line);
      assert.equal(mine.length, 1, `${deg}도 ${tilt}도`);
      // 높은 상품 바코드는 조금 비스듬히 지나가도 읽혀요. 길고 얇은 번호 바코드는 바로 서야 해요.
      assert.ok(apart(mine[0].deg, line.deg) < (line.raw.length === 13 ? 2.5 : 1), `${deg}도 ${tilt}도: ${mine[0].deg} ≈ ${line.deg}`);
      const [a, b, c, d] = line.quad;
      const long = Math.hypot(b[0] + c[0] - a[0] - d[0], b[1] + c[1] - a[1] - d[1]) / 2;
      near(mine[0].w, long, 40, `${deg}도 ${tilt}도 길이`);
      assert.ok(mine[0].clear > 0.8, `${mine[0].clear}`);
    }
    // 원근이 있으면 정말로 바코드마다 기울기가 달라요.
    if (tilt) assert.ok(Math.max(...lines.map(l => apart(l.deg, lines[0].deg))) > 2);
  }
});

test('막대 줄 찾기: 줄 사이가 좁아 바코드 셋이 한 덩어리로 이어져도, 막대와 직각인 쪽이 아니라 줄이 놓인 쪽을 따라 봐요', () => {
  // 비스듬히 찍으면 막대는 곧게 서 있는데 줄은 8 ~ 10도 기울어요. 막대만 보고 세우면 한 줄도 끝까지 못 지나가요.
  const one = D.label(330, 300);
  ['SQW3RT5YU8P', 'SGPTEST0001', 'SGPTEST0002'].forEach((v, i) => one.bars(v, D.code128(v), 80, 12 + i * 15, 11));
  const img = D.paper(1300, 1200);
  const lines = D.paste(img, one, { cx: 650, cy: 600, unit: 2.7, tilt: 45, far: 700, n: 3 }).map(m => lineOf(m.quad));
  assert.ok(lines.every(l => Math.abs(l.deg) > 7), `${lines.map(l => l.deg)}`);
  const found = M.barsIn(M.evenLight(img));
  for (const line of lines) assert.ok(barsOver(found, line).some(b => apart(b.deg, line.deg) < 1.5), `${line.deg} ≈ ${barsOver(found, line).map(b => b.deg)}`);
});

test('막대 줄 찾기: 위아래로 쌓은 두 상자의 같은 바코드는 두 줄이고, 빈 종이 · 잡티 · 아주 작은 그림에는 없어요', () => {
  const img = D.paper(900, 700);
  const one = D.label(115, 50).bars('8806097679431', D.ean13('8806097679431'), 10, 10, 30);
  D.paste(img, one, { cx: 450, cy: 200, unit: 2.7, n: 3 });
  D.paste(img, one, { cx: 450, cy: 420, unit: 2.7, n: 3 });
  const found = M.barsIn(M.evenLight(img));
  assert.equal(found.length, 2);
  [200, 420].forEach((y, i) => near(found[i].cy, y, 6));
  assert.deepEqual(M.barsIn(D.paper(800, 600)), []);
  assert.deepEqual(M.barsIn(M.evenLight(D.noise(D.paper(800, 600), 40))), []);
  assert.deepEqual(M.barsIn(D.paper(5, 5)), []);
});

test('엔진 이름을 core 이름으로 바꿔요', () => {
  const to = (name, text = 'ABC') => M.coreCode(text, name)?.format ?? null;
  assert.equal(to('Code128'), 'CODE_128');
  assert.equal(to('Code39'), 'CODE_39');
  assert.equal(to('Code39Std'), 'CODE_39');
  assert.equal(to('Code39Ext'), 'CODE_39');
  assert.equal(to('EAN13', '8806097679431'), 'EAN_13');
  assert.equal(to('EAN8', '12345670'), 'EAN_8');
  assert.equal(to('ITF', '1234567890'), 'ITF');
  assert.equal(to('ITF14', '1234567890'), 'ITF');
  assert.equal(to('DataMatrix'), 'DATA_MATRIX');
  assert.equal(to('QRCode'), 'QR_CODE');
  assert.equal(to('QRCodeModel2'), 'QR_CODE');
  assert.equal(to('MicroQRCode'), 'QR_CODE');
  assert.equal(to('Aztec'), 'AZTEC');
  assert.equal(to('PDF417'), 'PDF417');
  assert.equal(to('CompactPDF417'), 'PDF417');
  for (const other of ['Codabar', 'Code93', 'MaxiCode', 'DataBarOmni', 'None', '', undefined]) assert.equal(to(other), null, String(other));
});

test('UPC-A는 앞에 0을 붙인 13자리 EAN_13이에요', () => {
  assert.deepEqual(M.coreCode('195951419190', 'UPCA'), { raw: '0195951419190', format: 'EAN_13' });
  assert.deepEqual(M.coreCode('0195951419190', 'UPCA'), { raw: '0195951419190', format: 'EAN_13' });
  assert.deepEqual(M.coreCode('0195951419190', 'EAN13'), { raw: '0195951419190', format: 'EAN_13' });
  assert.deepEqual(M.coreCode('490154203237', 'Code128'), { raw: '490154203237', format: 'CODE_128' });
});

test('원문은 인쇄된 그대로: 끝 빈칸은 두고, 안 보이는 글자는 빼고, 200자를 넘으면 빼요', () => {
  assert.equal(M.coreCode('ACZ2468013 ', 'DataMatrix').raw, 'ACZ2468013 ');
  assert.equal(M.coreCode(' sQ ', 'Code128').raw, ' sQ ');
  assert.equal(M.coreCode('SQW3\u001dRT5\r\nYU8P\u007f', 'Code128').raw, 'SQW3RT5YU8P');
  assert.equal(M.coreCode('GPT\u0085EST\u009f0001', 'DataMatrix').raw, 'GPTEST0001'); // 서버가 안 받는 글자는 0x80 ~ 0x9f에도 있어요
  assert.equal(M.coreCode('\u001d\n', 'Code128'), null);
  assert.equal(M.coreCode(' \u001d ', 'Code128'), null); // 빈칸뿐인 글을 하나라도 보내면 서버가 사진 모두를 안 받아요
  assert.equal(M.coreCode('', 'QRCode'), null);
  assert.equal(M.coreCode('가'.repeat(200), 'QRCode').raw.length, 200);
  assert.equal(M.coreCode('😀'.repeat(200), 'QRCode').raw, '😀'.repeat(200)); // 서버처럼 글자 수로 세요
  assert.equal(M.coreCode('가'.repeat(201), 'QRCode'), null);
});

test('같은 자리 규칙은 core의 same_spot과 같아요', () => {
  assert.equal(M.sameSpot([0, 0, 100, 20], [0, 0, 100, 20]), true);
  assert.equal(M.sameSpot([0, 0, 100, 20], [40, 5, 60, 8]), true); // 작은 것의 가운데가 큰 것 안
  assert.equal(M.sameSpot([0, 0, 100, 20], [60, 0, 160, 20]), false); // 겹침 0.25
  assert.equal(M.sameSpot([0, 0, 100, 20], [52, 0, 152, 20]), true); // 겹침 0.31
  assert.equal(M.sameSpot([0, 0, 100, 20], [0, 30, 100, 50]), false);
  assert.equal(M.sameSpot([5, 5, 5, 5], [50, 50, 50, 50]), false); // 넓이 0
});

test('같은 값은 자리까지 같을 때만 하나로 줄이고, 가장 넓은 자리를 남겨요', () => {
  const got = settled([
    read('SQW3RT5YU8P', 'CODE_128', quad(100, 108, 300, 4)),
    read('SQW3RT5YU8P', 'CODE_128', quad(100, 100, 300, 30)),
    read('8806097679431', 'EAN_13', quad(600, 100, 200, 60)),
    read('8806097679431', 'EAN_13', quad(600, 500, 200, 60)), // 아래 상자의 같은 상품 바코드
    read('8806097679431', 'EAN_13', quad(1000, 100, 200, 60)), // 옆 상자
  ], 2000, 1000);
  assert.deepEqual(got, [
    { raw: 'SQW3RT5YU8P', format: 'CODE_128', bbox: [100, 100, 400, 130], axis: [100, 115, 400, 115] },
    { raw: '8806097679431', format: 'EAN_13', bbox: [600, 100, 800, 160], axis: [600, 130, 800, 130] },
    { raw: '8806097679431', format: 'EAN_13', bbox: [1000, 100, 1200, 160], axis: [1000, 130, 1200, 130] },
    { raw: '8806097679431', format: 'EAN_13', bbox: [600, 500, 800, 560], axis: [600, 530, 800, 530] },
  ]);
});

test('바코드마다 읽는 방향도 줘요: 시작 쪽 가운데에서 끝 쪽 가운데까지(서버가 어느 상자의 상품 바코드인지 이것으로 알아요)', () => {
  for (const deg of [0, 7, -12, 90, 135, 180, 268]) {
    const at = quad(500, 700, 400, 30, deg);
    const [{ axis }] = settled([read('SQW3RT5YU8P', 'CODE_128', at)], 2000, 2000);
    const mid = (p, q) => p.map((v, i) => (v + q[i]) / 2);
    [...mid(at[0], at[3]), ...mid(at[1], at[2])].forEach((v, i) => near(axis[i], v, 0.51, `${deg}도`));
  }
  // 사진 끝에 걸친 바코드도 사진 안의 정수예요.
  assert.deepEqual(settled([read('SQW3RT5YU8P', 'CODE_128', quad(-3.4, 10.6, 990.2, 20))], 900, 900)[0].axis, [0, 21, 900, 21]);
});

test('기운 바코드의 방향은 세워서 읽은 것을 따라요(세우지 않고 읽은 것은 기울기를 몰라요)', () => {
  // 엔진은 가로줄로 읽어요. 12도 기운 상품 바코드를 그냥 읽으면 귀퉁이가 기울지 않은 얇은 네모로 와요(진짜 엔진의 답 그대로예요).
  const flat = read('8806097679431', 'EAN_13', [[406, 542], [694, 542], [693, 556], [403, 556]]);
  const up = read('8806097679431', 'EAN_13', quad(407.5, 512.5, 285, 75, 12));
  for (const order of [[flat, up], [up, flat]]) {
    const got = settled(order, 1100, 1100);
    assert.equal(got.length, 1);
    near(leanOf(got[0].axis), 12, 0.5, '기울기');
  }
});

test('같은 바코드가 여러 번 읽히면 자리는 가장 넓은 것, 방향은 세워서 읽은 것(level)을 따라요', () => {
  const wide = { ...read('8806097679431', 'EAN_13', quad(400, 495, 300, 112, 4)), level: 0 };
  const up = { ...read('8806097679431', 'EAN_13', quad(407.5, 512.5, 285, 75, 12)), level: 3 };
  for (const order of [[wide, up], [up, wide]]) {
    const got = settled(order, 1100, 1100);
    assert.equal(got.length, 1);
    near(leanOf(got[0].axis), 12, 0.5, '기울기');
    assert.deepEqual(got[0].bbox, settled([wide], 1100, 1100)[0].bbox);
  }
  // 쌓은 두 상자의 같은 상품 바코드를 덮는 자리로 읽힌 것이 있어도 둘은 둘이에요.
  const both = { ...read('8806097679431', 'EAN_13', quad(400, 300, 285, 400)), level: 0 };
  const two = [300, 625].map(y => ({ ...read('8806097679431', 'EAN_13', quad(400, y, 285, 75)), level: 3 }));
  assert.deepEqual(settled([both, ...two], 1100, 1100).map(c => c.bbox), [[400, 300, 685, 375], [400, 625, 685, 700]]);
});

test('한 바코드의 위쪽과 아래쪽만 따로 읽힌 것도 하나예요(상품 바코드 수가 폰 수와 달라지지 않게)', () => {
  const top = read('8806097679431', 'EAN_13', quad(600, 100, 200, 6));
  const low = read('8806097679431', 'EAN_13', quad(600, 130, 200, 6));
  const all = read('8806097679431', 'EAN_13', quad(600, 100, 200, 60));
  assert.equal(settled([top, low], 2000, 1000).length, 1);
  for (const order of [[top, low, all], [all, low, top], [low, all, top]]) {
    assert.deepEqual(settled(order, 2000, 1000), [{ raw: '8806097679431', format: 'EAN_13', bbox: [600, 100, 800, 160], axis: [600, 130, 800, 130] }]);
  }
});

test('막대 바코드는 사진과 맞는 값만 남겨요. 네모 바코드는 스스로 틀린 곳을 고치는 바코드라 안 물어봐요', () => {
  const at = quad(100, 100, 190, 60);
  const reads = [
    read('0193690863212', 'EAN_13', at), read('0193690863878', 'EAN_13', at), read('SQW3RT5YU8R', 'CODE_128', at), read('ABC-1', 'CODE_39', at),
    read('AXE1234567%', 'DATA_MATRIX', quad(150, 110, 40, 40)), // 막대 위에 겹쳐 찍힌 네모 바코드
  ];
  const asked = [];
  const got = settled(reads, 900, 900, f => {
    asked.push(f.raw);
    return { ok: f.raw === '0193690863878', like: 1 };
  });
  assert.deepEqual(values(got), ['0193690863878', 'AXE1234567%']);
  assert.deepEqual(asked.sort(), ['0193690863212', '0193690863878', 'ABC-1', 'SQW3RT5YU8R']);
});

test('뺀 막대 바코드가 몇 개인지도 말해요: 한 바코드에서 여러 값으로 읽힌 것은 하나로 세고, 맞게 읽힌 바코드와 글씨에서 나온 헛것은 안 세요', () => {
  // 20도 기운 라벨의 바코드 셋. 감싼 네모끼리는 겹쳐요.
  const at = (down, tall = 33) => {
    const rad = (20 * Math.PI) / 180;
    return quad(300 - down * Math.sin(rad), 200 + down * Math.cos(rad), 468, tall, 20);
  };
  const first = [read('SQW3RT5YU8P', 'CODE_128', at(0)), read('SQW3RT5YU8R', 'CODE_128', at(4, 0)), read('8807064045679', 'EAN_13', at(36, 0))]; // 가운데와 두 끝 줄
  const second = [read('490154203237518', 'CODE_128', at(84)), read('490154203237510', 'CODE_128', at(84, 2))];
  const third = [read('1234567', 'CODE_128', at(168))]; // 가장 짧은 폰 번호
  const ghost = [read('0195951419190', 'EAN_13', quad(900, 900, 90, 2))];
  const short = [read('P', 'CODE_39', quad(1200, 900, 126, 40)), read('A/4-7Z', 'CODE_39', quad(1200, 1200, 300, 40))]; // 고른 줄무늬에서 나와요. 폰 번호일 수 없는 길이예요.
  const all = [...first, ...second, ...third, ...ghost, ...short];
  const count = real => M.settle(all, 2000, 2000, f => ({ ok: real.includes(f.raw), like: ghost.includes(all.find(r => r.raw === f.raw)) ? 0.5 : 0.95 })).unsure;
  assert.equal(count(['SQW3RT5YU8P', '490154203237518', '1234567']), 0);
  assert.equal(count(['SQW3RT5YU8P', '1234567']), 1);
  assert.equal(count(['SQW3RT5YU8R']), 2);
  assert.equal(count([]), 3);
  assert.deepEqual(M.settle([], 10, 10), { codes: [], unsure: 0 });
});

test('높은 상품 바코드의 윗줄과 아랫줄이 저마다 틀린 값으로 읽혀도 뺀 바코드는 하나예요. 번호 바코드만 한 거리는 서로 다른 바코드예요', () => {
  const never = () => ({ ok: false, like: 0.95 });
  const [top, low] = ['8806097679431', '0195951419190'].map((raw, i) => read(raw, 'EAN_13', quad(300, 200 + i * 66, 200, 3))); // 길이의 3분의 1만큼 떨어진 두 줄
  assert.deepEqual(M.settle([top, low], 900, 900, never), { codes: [], unsure: 1 });
  const lines = ['SQW3RT5YU8P', '490154203237518'].map((raw, i) => read(raw, 'CODE_128', quad(300, 200 + i * 66, 200, 3)));
  assert.equal(M.settle(lines, 900, 900, never).unsure, 2);
});

// ───────── 읽힌 값을 사진과 견주기 ─────────

const [SERIAL, IMEI, EID, MODEL] = ['SQW3RT5YU8P', '490154203237518', '89049032000000000000000000000012', 'SMA175AA1234567Z'];
/** 사진 한 장과 견줄 때 쓰는 그림 둘(밝기를 편 것, 그것을 반으로 줄인 것). at은 바코드의 네모예요. */
const shot = (img, at) => ({
  img, at, even: M.evenLight(img), half: M.evenLight(M.lift(img, { cx: img.w / 2, cy: img.h / 2, w: img.w, h: img.h, deg: 0, scale: 0.5 }).img),
});
/** 바코드(0·1 글) 하나만 있는 사진. 가는 막대 하나가 unit픽셀, soft픽셀만큼 흐려요. */
const strip = (bits, { unit = 2, soft = 0.4 * unit, noise = 4, ink = 40, tall = 14, edge = 30, n = 5 } = {}) => {
  const img = D.paper(Math.ceil(unit * (bits.length + 45)), Math.ceil(unit * (tall + edge)), 200);
  const [mark] = D.paste(img, D.label(bits.length + 30, tall + 18).bars('', bits, 15, 8, tall), { cx: img.w / 2, cy: img.h / 2, unit, deg: 0, n, ink });
  const [x0, y0, x1, y1] = mark.box;
  return shot(D.noise(D.blur(img, soft), noise), quad(x0, y0 + unit, x1 - x0, y1 - y0 - 2 * unit));
};
/** 비스듬히 찍은 사진으로 바꿔요: 바코드의 두 끝은 그대로인데 가운데가 slide픽셀 밀려요(멀어질수록 좁아 보이는 원근 그대로예요). */
const slant = ({ img, at }, slide) => {
  const [left, long] = [at[0][0], at[1][0] - at[0][0]];
  const near = (4 * slide) / (long - 2 * slide);
  return shot({ ...img, px: img.px.map((_, i) => {
    const x = i % img.w;
    const t = (x - left) / long;
    const from = Math.min(img.w - 2, Math.max(0, left + (long * t) / (1 + near - near * t)));
    const [p, part] = [i - x + Math.floor(from), from % 1];
    return Math.round(img.px[p] * (1 - part) + img.px[p + 1] * part);
  }) }, at);
};
const compare = ({ even, half, at }, raw, format, q = at) => M.matchesPhoto(even, half, { raw, format, quad: q });
const fits = (...args) => compare(...args).ok;
/** 글자 하나만 다른 값 가운데 막대 무늬가 가장 닮은 것. 검사 글자까지 맞는 바코드예요. */
const twinOf = (value, draw) => {
  const mine = draw(value);
  let best = { far: Infinity };
  for (let i = 0; i < value.length; i += 1) {
    for (const c of /^\d+$/.test(value) ? '0123456789' : '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      const other = value.slice(0, i) + c + value.slice(i + 1);
      const bits = draw(other);
      const far = [...bits].filter((b, k) => b !== mine[k]).length;
      if (far && far < best.far && bits.length === mine.length) best = { far, other };
    }
  }
  return best.other;
};

// 막대가 번져 보이면 8은 2로, 7은 1로 보여요. 아래 틀린 값들은 검사 숫자까지 맞아서, 흐린 사진에서 엔진이 줄마다 똑같이 내놓던 것이에요.
const MIXED_UP = [['0193690863878', '0193690863212'], ['0193690863878', '0193690263272'], ['8807064045679', '0887804045679'], ['8807064045679', '0867804045619'], ['8809290242303', '0869780242303'], ['8806725325952', '0866185325952']];
const LOOKS = [{ unit: 1.5 }, { unit: 2, soft: 0.2 }, { unit: 2 }, { unit: 1.97, soft: 1 }, { unit: 2.6, soft: 1.5, noise: 9 }, { unit: 3, ink: 150 }, { unit: 5 }];

test('견주기: 상품 바코드는 흐리거나 작거나 커도 맞는 값만 맞아요. 헷갈리는 다른 값은 어떤 때에도 안 맞아요', () => {
  for (const [value, wrong] of MIXED_UP) {
    for (const look of LOOKS) {
      const one = strip(D.ean13(value), { ...look, tall: 30 });
      assert.deepEqual([fits(one, value, 'EAN_13'), fits(one, wrong, 'EAN_13')], [true, false], `${value} ${JSON.stringify(look)}`);
    }
  }
});

test('견주기: 번호 바코드도 맞는 값만 맞아요. 글자 하나만 다른 가장 닮은 값도 안 맞아요', () => {
  for (const value of [SERIAL, IMEI, EID, MODEL]) {
    const wrong = twinOf(value, D.code128);
    for (const look of LOOKS) {
      const one = strip(D.code128(value), look);
      assert.deepEqual([fits(one, value, 'CODE_128'), fits(one, wrong, 'CODE_128')], [true, false], `${value} ${wrong} ${JSON.stringify(look)}`);
    }
  }
});

test('견주기: 번호 바코드를 찍는 기계마다 숫자를 묶는 법이 달라도 맞아요', () => {
  const one = text => [...text].map(c => c.charCodeAt(0) - 32); // A · B: 글자마다 하나
  const two = text => text.match(/../g).map(Number); // C: 숫자 두 자를 하나로
  const [A, B, C] = [103, 104, 105]; // 시작 글자. 가운데에서 바꿀 때는 101 · 100 · 99
  const ways = [
    [IMEI, [C, ...two(IMEI.slice(0, 14)), 100, ...one(IMEI[14])]],
    [IMEI, [C, ...two(IMEI.slice(0, 14)), 101, ...one(IMEI[14])]],
    [IMEI, [B, ...one(IMEI[0]), 99, ...two(IMEI.slice(1))]],
    [IMEI, [A, ...one(IMEI[0]), 99, ...two(IMEI.slice(1))]],
    [IMEI, [B, ...one(IMEI)]],
    [EID, [C, ...two(EID)]],
    [EID, [A, ...one(EID)]],
    [SERIAL, [A, ...one(SERIAL)]],
    [MODEL, [B, ...one(MODEL)]],
    [MODEL, [B, ...one('SMA175AA'), 99, ...two('123456'), 100, ...one('7Z')]],
    [MODEL, [A, ...one('SMA175AA1'), 99, ...two('234567'), 101, ...one('Z')]],
  ];
  for (const [value, marks] of ways) assert.equal(fits(strip(D.code128Of(marks)), value, 'CODE_128'), true, `${value} ${marks.join('.')}`);
});

test('견주기: 검사 글자가 없는 Code 39도 맞는 값만 맞아요(굵은 막대가 가는 막대의 두 배여도 세 배여도)', () => {
  for (const bold of [4, 5, 6]) {
    const draw = text => D.code39(text, 2, bold);
    const wrong = twinOf(SERIAL, draw);
    for (const look of [{ unit: 1 }, { unit: 1, soft: 1 }, { unit: 2.5 }]) {
      const one = strip(draw(SERIAL), { ...look, tall: 28 });
      assert.deepEqual([fits(one, SERIAL, 'CODE_39'), fits(one, wrong, 'CODE_39')], [true, false], `${bold / 2}배 ${wrong} ${JSON.stringify(look)}`);
    }
  }
});

test('견주기: 굵은 막대의 비율은 사진과 가장 닮은 것으로 정해요. 다른 비율로 그려야만 맞아 보이는 값은 안 맞아요', () => {
  // 굵은 막대가 세 배인 바코드에, 한 글자 다르고 굵은 막대가 두 배인 바코드가 옅게 비쳐요.
  const drawn = (text, bold, wide) => {
    const bits = D.code39(text, 1, bold);
    const img = D.paper(420, 60, 200);
    const [{ box: [x0, y0, x1, y1] }] = D.paste(img, D.label(bits.length + 24, 14).bars('', bits, 12, 0, 14), { cx: 210, cy: 30, unit: wide / bits.length, deg: 0, n: 4 });
    return { img, at: quad(x0, y0, x1 - x0, y1 - y0) };
  };
  const { img, at } = drawn('WI71XK6K', 3, 320);
  const ghost = drawn('YI71XK6K', 2, 320).img;
  const one = shot(D.noise(D.blur({ ...img, px: img.px.map((v, i) => 0.7 * v + 0.3 * ghost.px[i]) }, 0.8), 3), at);
  assert.deepEqual([fits(one, 'WI71XK6K', 'CODE_39'), fits(one, 'YI71XK6K', 'CODE_39')], [true, false]);
});

test('견주기: 네모가 조금 어긋나도, 뒤집어 찍어도, 비스듬히 찍혀 한쪽이 넓어도, 빛이 비쳐 한쪽이 지워져도 돼요', () => {
  // 비스듬히 찍으면 가운데가 밀려요. 30도쯤이면 상품 바코드는 가는 막대 하나 폭, 두 배 넘게 긴 EID는 네 개 폭이에요.
  for (const [value, wrong, format, bits, slide] of [[...MIXED_UP[0], 'EAN_13', D.ean13(MIXED_UP[0][0]), 2], [EID, twinOf(EID, D.code128), 'CODE_128', D.code128(EID), 8]]) {
    const plain = strip(bits, { tall: 30 });
    const { img, at } = plain;
    const both = (one, q, why) => assert.deepEqual([fits(one, value, format, q), fits(one, wrong, format, q)], [true, false], `${value} ${why}`);
    both(plain, at.map(([x, y], i) => [x + [2, -2, -2, 2][i], y]), '네모가 2픽셀씩 안쪽');
    both(shot({ ...img, px: Uint8Array.from(img.px).reverse() }), at.map(([x, y]) => [img.w - x, img.h - y]), '거꾸로');
    both(slant(plain, slide), at, '비스듬히');
    const shiny = { ...img, px: img.px.map((v, i) => (Math.hypot((i % img.w - 150) / 40, (Math.floor(i / img.w) - 70) / 18) < 1 ? 255 : v)) };
    both(shot(shiny), at, '빛 반사');
  }
});

test('견주기: 가까이서 아주 비스듬히 찍혀도 맞는 값만 맞아요(긴 바코드일수록 많이 밀려요)', () => {
  // 한 뼘(11cm) 앞에서 45도로 기울여 찍으면 이만큼(가는 막대 몇 개 폭) 밀려요. 왼쪽이 가까울 때와 오른쪽이 가까울 때를 모두 봐요.
  const far = [
    [MIXED_UP[0][0], 'EAN_13', D.ean13, 5.5], [SERIAL, 'CODE_128', D.code128, 10], [IMEI, 'CODE_128', D.code128, 10], [EID, 'CODE_128', D.code128, 23],
    [SERIAL, 'CODE_39', v => D.code39(v, 1, 2), 11], [SERIAL, 'CODE_39', v => D.code39(v, 1, 3), 13],
  ];
  for (const [value, format, draw, bend] of far) {
    const wrong = format === 'EAN_13' ? MIXED_UP[0][1] : twinOf(value, draw);
    for (const slide of [-2 * bend, -bend, bend, 2 * bend]) {
      const one = slant(strip(draw(value), { tall: 24 }), slide);
      assert.deepEqual([fits(one, value, format), fits(one, wrong, format)], [true, false], `${format} ${value.length}자 ${slide}`);
    }
  }
});

test('견주기: 바코드 하나를 사진 가득 찍어 막대가 아주 굵어도 맞는 값만 맞아요', () => {
  // 밝기를 펴면 40픽셀짜리 막대는 속이 하얘져요. 반으로 줄인 그림과 견줘야 막대로 보여요.
  const [value, wrong] = MIXED_UP[0];
  const one = strip(D.ean13(value), { unit: 40, soft: 1, tall: 8, edge: 6, n: 1 });
  assert.deepEqual([fits(one, value, 'EAN_13'), fits(one, wrong, 'EAN_13')], [true, false]);
});

test('견주기: 두 값이 비슷하게 맞아 보이면 어느 쪽도 맞다고 안 해요(조금 더 닮은 쪽을 고르면 틀린 번호가 저절로 들어가요)', () => {
  for (const [format, draw, value, other, parts] of [['EAN_13', D.ean13, '8806097679431', '8806097619437', [0.44, 0.47, 0.5]], ['CODE_128', D.code128, SERIAL, twinOf(SERIAL, D.code128), [0.5]]]) {
    const [mine, twin] = [value, other].map(v => strip(draw(v), { unit: 3 }));
    for (const part of parts) {
      const one = shot({ ...mine.img, px: mine.img.px.map((v, i) => part * v + (1 - part) * twin.img.px[i]) }, mine.at);
      assert.deepEqual([fits(one, value, format), fits(one, other, format)], [false, false], `${format} ${part}`);
    }
  }
});

test('견주기: 한 줄로만 읽힌 값은 그 줄 둘레까지 봐요(잡티 때문에 틀리게 읽힌 그 줄만 다시 보면 틀린 값이 맞아 보여요)', () => {
  for (const [value, wrong, format, draw] of [[...MIXED_UP[0], 'EAN_13', D.ean13], [SERIAL, twinOf(SERIAL, D.code128), 'CODE_128', D.code128]]) {
    const { img, at } = strip(draw(value));
    const other = strip(draw(wrong)).img;
    const y = Math.round((at[0][1] + at[3][1]) / 2);
    const px = Uint8Array.from(img.px);
    px.set(other.px.subarray(y * img.w, (y + 1) * img.w), y * img.w);
    const line = quad(at[0][0], y + 0.5, at[1][0] - at[0][0], 0);
    assert.deepEqual([fits(shot({ ...img, px }), value, format, line), fits(shot({ ...img, px }), wrong, format, line)], [true, false], format);
  }
});

test('견주기: 그 바코드로 찍을 수 없는 값이나 이상한 자리는 멈추지 않고 안 맞는 것으로 봐요', () => {
  const one = strip(D.ean13('8806097679431'));
  for (const odd of ['', '880609767943', '88060976794312', '880609767943A', '가나다']) assert.equal(fits(one, odd, 'EAN_13'), false, odd);
  for (const odd of ['', '가나다', 'é', '1234A'.repeat(40), 'A'.repeat(200)]) assert.equal(fits(one, odd, 'CODE_128'), false, odd);
  for (const odd of ['', 'abc', '*', '가']) assert.equal(fits(one, odd, 'CODE_39'), false, odd);
  assert.equal(fits(one, '1234567', 'EAN_8'), false);
  for (const at of [quad(50, 50, 0, 0), quad(-900, -900, 190, 40)]) {
    for (const [raw, format] of [['8806097679431', 'EAN_13'], [SERIAL, 'CODE_128'], ['ABC-1', 'CODE_39']]) assert.equal(fits(one, raw, format, at), false, format);
  }
});

test('견주기: 글씨나 빈 종이에서 나온 값은 안 맞아요', () => {
  const img = D.paper(300, 160, 230);
  D.paste(img, D.label(130, 60).words(8, 8, 110, 8, 3).words(8, 22, 110, 8, 4).words(8, 36, 110, 8, 5), { cx: 150, cy: 80, unit: 2, deg: 0, n: 3 });
  for (const photo of [D.noise(img, 5), D.paper(300, 160)]) {
    const one = shot(photo, quad(40, 40, 190, 16));
    for (const [raw, format] of [['8806097679431', 'EAN_13'], ['0195951419190', 'EAN_13'], [SERIAL, 'CODE_128'], ['GPTEST0001', 'CODE_128'], ['ABC-1', 'CODE_39']]) assert.equal(fits(one, raw, format), false, raw);
  }
});

test('엔진이 준 값은 그 사진과 견줘서 걸러요(막대가 가늘어도 굵어도)', async () => {
  for (const [value, wrong, format, draw] of [[...MIXED_UP[0], 'EAN13', D.ean13], [SERIAL, twinOf(SERIAL, D.code128), 'Code128', D.code128]]) {
    for (const unit of [2, 8]) {
      const img = D.paper(1500, 1250, 200);
      const bits = draw(value);
      const [{ box: [x0, y0, x1, y1] }] = D.paste(img, D.label(bits.length + 30, 48).bars(value, bits, 15, 8, 30), { cx: 750, cy: 600, unit, deg: 0, n: 3 });
      const soft = D.blur(img, 0.5 * unit);
      const asIf = raw => M.readLuma(soft, async part => (part.w === 1500 && part.h === 1250 ? [{ raw, format, quad: quad(x0, y0, x1 - x0, y1 - y0) }] : []));
      const right = await asIf(value);
      assert.deepEqual([values(right.codes), right.unsure], [[value], 0], `막대 ${unit}`);
      assert.deepEqual(await asIf(wrong), { codes: [], unsure: 1 }, `막대 ${unit}`); // 틀린 값은 안 주고, 뺐다고는 말해요
    }
  }
});

test('번진 막대에서 소문자가 섞인 값이 나오면 버리고, 같은 자리에서 맞는 값과 같이 나오면 맞는 값만 줘요', async () => {
  // 서버는 소문자를 대문자로 바꿔 봐서, 그대로 내보내면 세상에 없는 폰이 한 대로 들어가요.
  const img = D.paper(1500, 1250, 200);
  const [{ box: [x0, y0, x1, y1] }] = D.paste(img, D.label(200, 48).bars(SERIAL, D.code128(SERIAL), 15, 8, 14), { cx: 750, cy: 600, unit: 3, n: 3 });
  const soft = D.blur(img, 2.4);
  const asIf = async raws => {
    const got = await M.readLuma(soft, async part => (part.w === 1500 && part.h === 1250 ? raws.map(raw => ({ raw, format: 'Code128', quad: quad(x0, y0, x1 - x0, y1 - y0) })) : []));
    return [values(got.codes), got.unsure];
  };
  for (const wrong of ['T', 'Y', 'W', 'P'].map(c => SERIAL.replace(c, c.toLowerCase()))) assert.deepEqual(await asIf([wrong]), [[], 1], wrong); // 뺐다고는 말해요
  for (const wrong of [SERIAL.replace('Y', 'y'), SERIAL.toLowerCase(), 'S1LyHU9UQ97']) assert.deepEqual(await asIf([wrong, SERIAL]), [[SERIAL], 0], wrong);
});

test('기운 라벨에서 바로 아래 바코드는 네모가 겹쳐도 다른 바코드예요', () => {
  // 20도 기울면 감싼 네모끼리는 서로의 가운데를 덮어요. 바코드 제 방향으로 봐야 안 헷갈려요.
  const list = ['SQW3RT5YU8P', '490154203237518', 'SGPTEST0001'].map((raw, i) => {
    const down = i * 84;
    const rad = (20 * Math.PI) / 180;
    return read(raw, 'CODE_128', quad(300 - down * Math.sin(rad), 200 + down * Math.cos(rad), 468, 33, 20));
  });
  assert.ok(M.sameSpot(settled([list[0]], 2000, 2000)[0].bbox, settled([list[1]], 2000, 2000)[0].bbox), '감싼 네모는 겹쳐요');
  assert.deepEqual(values(settled(list, 2000, 2000)), ['SQW3RT5YU8P', '490154203237518', 'SGPTEST0001']);
});

test('자리는 사진 안의 정수로, 위에서 아래 · 왼쪽에서 오른쪽 차례로', () => {
  const [one] = settled([read('SQW3RT5YU8P', 'CODE_128', quad(-3.4, 10.6, 990.2, 20))], 900, 900);
  assert.deepEqual(one.bbox, [0, 11, 900, 31]);
  const four = [[60, 50], [10, 50], [60, 10], [10, 10]].map(([x, y], i) => read(`GPTEST000${i}`, 'DATA_MATRIX', quad(x, y, 20, 20)));
  assert.deepEqual(values(settled(four, 200, 200)), ['GPTEST0003', 'GPTEST0002', 'GPTEST0001', 'GPTEST0000']);
  assert.deepEqual(settled([], 10, 10), []);
});

test('사진 한 장에 바코드가 200개를 넘으면 나머지를 몰래 빼지 않고 나눠 찍으라고 말해요(서버가 한 장에 200개까지 받아요)', () => {
  const many = n => Array.from({ length: n }, (_, i) => read(`GPTEST${String(i).padStart(4, '0')}`, 'DATA_MATRIX', quad((i % 20) * 50, Math.floor(i / 20) * 50, 20, 20)));
  const [fits200, over] = [200, 201].map(n => M.answerOf(settled(many(n), 2000, 2000), 3));
  assert.equal(fits200.codes.length, 200);
  assert.equal(fits200.unsure, 3);
  assert.deepEqual(over, { why: '바코드가 200개를 넘어요. 상자를 나눠서 찍어 주세요' });
  assert.deepEqual(M.answerOf([], 0), { codes: [], unsure: 0 });
});

test('한 줄로만 읽혀도 네모의 폭과 높이는 0이 아니에요(사진 끝에 걸쳐도 사진 안이에요)', () => {
  const one = q => settled([read('SQW3RT5YU8P', 'CODE_128', q)], 300, 200);
  const at = q => one(q)[0].bbox;
  assert.deepEqual(at(quad(20, 50, 160, 0)), [20, 49, 180, 50]);
  assert.deepEqual(at(quad(20, 0, 160, 0)), [20, 0, 180, 1]);
  assert.deepEqual(at(quad(20, 200, 160, 0)), [20, 199, 180, 200]);
  assert.deepEqual(at(quad(50, 20, 160, 0, 90)), [129, 0, 130, 100]);
  assert.deepEqual(M.toPhoto(one(quad(20, 50, 160, 0)), { w: 300, h: 200 }, { w: 450, h: 300 })[0].bbox, [30, 74, 270, 75]);
});

/** 엔진 흉내를 넣고 사진 한 장을 읽어요. 통째로 처음 볼 때 first를 답하고 그 뒤로는 못 읽어요. asked는 엔진에 시킨 것들이에요. */
const readWith = async (img, first) => {
  const asked = [];
  const got = await M.readLuma(img, ({ w, h }, what) => {
    asked.push({ what, w, h });
    return asked.length === 1 ? first.map(({ raw, quad: q }) => ({ raw, format: raw.length === 13 ? 'EAN13' : 'Code128', quad: q })) : [];
  });
  return { ...got, asked, times: what => asked.filter(a => a.what === what).length };
};

test('엔진이 위아래로 쌓은 두 상자의 같은 상품 바코드를 하나로 이어서 줘도 둘로 남겨요. 높은 바코드 하나는 그대로 하나예요', async () => {
  const upc = '8806097679431';
  const one = D.label(115, 50).bars(upc, D.ean13(upc), 10, 10, 30);
  const img = D.paper(900, 700);
  const [top, low] = [200, 420].map(cy => D.paste(img, one, { cx: 450, cy, unit: 2.7, n: 3 })[0]);
  const joined = { raw: upc, quad: [top.quad[0], top.quad[1], low.quad[2], low.quad[3]] };
  const { codes } = await readWith(img, [joined]);
  assert.equal(codes.length, 2);
  near(codes[0].bbox[1], top.box[1], 2);
  near(codes[1].bbox[3], low.box[3], 2);
  const tall = D.paper(900, 700);
  const marks = D.paste(tall, D.label(115, 90).bars(upc, D.ean13(upc), 10, 10, 70), { cx: 450, cy: 350, unit: 2.7, n: 3 });
  assert.equal((await readWith(tall, marks)).codes.length, 1);
});

test('다 읽힌 라벨은 다시 세워 보지 않고, 번호나 상품 바코드 하나라도 못 읽은 라벨만 더 봐요', async () => {
  const img = D.paper(1500, 1300);
  const marks = labelOn(img, 750, 650, 9);
  const all = await readWith(img, marks);
  assert.equal(all.codes.length, 4);
  // 다 읽혔으면 막대 줄(네 개, 반으로 줄인 그림들에서도)만 한 번씩 봐요.
  assert.ok(all.times('level') <= 12, `${all.times('level')}번`);
  for (const missing of marks) {
    const some = await readWith(img, marks.filter(m => m !== missing));
    assert.equal(some.codes.length, 3);
    assert.ok(some.times('level') > all.times('level'), `${missing.raw}을 못 읽었을 때 ${some.times('level')}번`);
  }
  // 상품 바코드는 높아서 뚜렷한 막대 줄로는 안 쳐요. 그래도 안 읽혔으면 라벨을 세워 보고, 그다음 번호의 둘레도 일곱 번까지 봐요.
  const two = D.paper(1500, 1300);
  const label = D.label(230, 120).bars('SQW3RT5YU8P', D.code128('SQW3RT5YU8P'), 20, 12, 14).bars('8806097679431', D.ean13('8806097679431'), 20, 45, 60);
  const both = D.paste(two, label, { cx: 750, cy: 650, unit: 2.5, n: 2 });
  assert.ok((await readWith(two, both.slice(0, 1))).times('level') > (await readWith(two, both)).times('level') + 7);
});

test('덜 읽힌 라벨이 있으면 네모를 또렷하게 해서 한 번 더 찾아요: 번호가 없는 라벨은 2배로도, 상품 바코드만 읽혔으면 그 둘레에서도. 흰 네모는 검은 라벨에서만 찾아요', async () => {
  // 처음 통째로 본 것과 반으로 줄여 본 것은 빼고, 통째로 다시 보는 것(폭이 사진과 같아요)과 라벨만 보는 것을 갈라요.
  const again = async (w, h, first, { black = false, spots = [[w / 2, h / 2]], unit } = {}) => {
    const img = D.paper(w, h);
    const marks = spots.flatMap(([x, y]) => labelOn(img, x, y, 0, unit));
    if (black) img.px.forEach((v, i) => { img.px[i] = 255 - v; });
    const { asked } = await readWith(img, first(marks));
    return asked.filter(({ what }) => what === 'squares' || what === 'inverted').slice(2).map(a => `${a.w === w ? '통째로' : '라벨만'} ${a.what}`);
  };
  const none = () => [];
  const product = m => m.raw.length === 13;
  assert.deepEqual(await again(1500, 1300, marks => marks), []);
  assert.deepEqual(await again(1500, 1300, none), ['라벨만 squares', '통째로 squares']);
  assert.deepEqual(await again(1500, 1300, marks => marks.filter(m => !product(m))), ['통째로 squares'], '번호가 읽힌 라벨은 네모를 더 안 찾아요');
  assert.deepEqual(await again(1500, 1300, marks => marks.filter(product)), ['라벨만 squares', '통째로 squares', '라벨만 squares']);
  // 검은 라벨은 가장자리도 자리로 잡혀서, 무엇을 어떤 차례로 시켰는지만 봐요.
  const kinds = async (w, h, first, how) => [...new Set(await again(w, h, first, { black: true, ...how }))];
  assert.deepEqual(await kinds(1500, 1300, none), ['라벨만 inverted', '통째로 squares']);
  // 4백만 픽셀을 넘는 사진은 네모가 넉넉히 커서 흰 종이의 라벨은 2배로 안 봐요. 검은 라벨은 봐요: 처음에 흰 네모를 안 찾았어요.
  assert.deepEqual(await again(2400, 1800, none), ['통째로 squares']);
  assert.deepEqual(await kinds(2400, 1800, none), ['라벨만 inverted', '통째로 squares']);
  // 검은 라벨이 너무 많아 2배로 다 못 보면, 통째로 볼 때 흰 네모까지 찾아요.
  const spots = [500, 1500, 2500].flatMap(y => [650, 2000, 3350].map(x => [x, y]));
  assert.deepEqual(await kinds(4000, 3000, none, { unit: 5, spots }), ['라벨만 inverted', '통째로 inverted']);
});

test('바코드 하나만 가까이서 크게 찍은 사진은 그 짝을 찾느라 오래 보지 않아요: 엔진에 주는 그림을 다 더해도 사진의 몇 배뿐이에요', async () => {
  // 짝을 찾는 네모는 바코드 길이의 4.5배씩이라 가까이 찍을수록 사진보다 훨씬 커져요. 그대로 일곱 번 보면 사진의 마흔 배가 넘어서, 읽은 번호까지 시간에 걸려 못 줬어요.
  for (const [w, h, value, unit] of [[1600, 1200, 'SQW3RT5YU8P', 6], [3200, 2400, 'SQW3RT5YU8P', 13], [2400, 3200, 'SQW3RT5YU8P', 10], [3200, 2400, '8806097679431', 21]]) {
    const img = D.paper(w, h);
    const bits = value.length === 13 ? D.ean13(value) : D.code128(value);
    const marks = D.paste(img, D.label(bits.length + 30, 60).bars(value, bits, 15, 12, value.length === 13 ? 40 : 14), { cx: w / 2, cy: h / 2, unit, n: 1 });
    const { codes, asked } = await readWith(img, marks);
    assert.deepEqual(values(codes), [value]);
    const areas = asked.map(a => (a.w * a.h) / (w * h));
    const all = areas.reduce((sum, n) => sum + n, 0);
    assert.ok(all < 9, `${w}x${h} ${value}: 다 더해 사진의 ${all.toFixed(1)}배`);
    assert.ok(Math.max(...areas) <= 1.01, `가장 큰 그림이 사진의 ${Math.max(...areas).toFixed(1)}배`);
  }
});

test('짝을 찾아볼 네모는 사진 안에 드는 곳만 남겨요: 사진 안의 점은 하나도 안 빠지고, 다 사진 안이면 그대로예요', () => {
  const img = { w: 1000, h: 700 };
  const holdsPoint = ({ cx, cy, w, h, deg }, x, y) => {
    const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
    return Math.abs((x - cx) * c + (y - cy) * s) <= w / 2 + 1e-6 && Math.abs((y - cy) * c - (x - cx) * s) <= h / 2 + 1e-6;
  };
  for (const deg of [0, 3, -20, 90, 137, 180]) {
    for (const [cx, cy, size] of [[500, 350, 4000], [80, 60, 900], [990, 690, 1500], [500, 10, 600], [500, 350, 300]]) {
      const view = { cx, cy, w: size, h: size, deg };
      const got = M.clipTo(view, img);
      const [kept, before] = [got, view].map(v => {
        let n = 0;
        for (let y = 0; y <= img.h; y += 25) for (let x = 0; x <= img.w; x += 25) n += holdsPoint(v, x, y);
        return n;
      });
      assert.equal(kept, before, `${deg}도 ${cx},${cy} ${size}`);
      const [c, s] = [Math.abs(Math.cos((deg * Math.PI) / 180)), Math.abs(Math.sin((deg * Math.PI) / 180))];
      assert.ok(got.w <= img.w * c + img.h * s + 1e-6 && got.h <= img.w * s + img.h * c + 1e-6, '사진을 감싼 네모보다 크지 않아요');
      assert.equal(got.deg, deg);
    }
  }
  const inside = { cx: 500, cy: 350, w: 300, h: 200, deg: 10 };
  const same = M.clipTo(inside, img);
  for (const key of ['cx', 'cy', 'w', 'h', 'deg']) near(same[key], inside[key], 1e-6, key);
});

/** 상품 바코드 스티커만 스무 장 붙은 종이. 라벨이 아니라서 번호가 없어요. 돌려주는 것은 짝을 찾느라 엔진에 시킨 것들이에요. */
const stickers = async (w, h, unit) => {
  const upc = '8806097679431';
  const img = D.paper(w, h);
  const one = D.label(115, 50).bars(upc, D.ean13(upc), 10, 10, 30);
  const marks = Array.from({ length: 20 }, (_, i) => D.paste(img, one, { cx: (w / 4) * ((i % 4) + 0.5), cy: (h / 5) * (Math.floor(i / 4) + 0.5), unit, n: 2 })[0]);
  const { codes, asked } = await readWith(img, marks);
  assert.equal(codes.length, 20);
  // 바코드마다 그 둘레에서 네모를 먼저 찾고(통째로 본 것보다 작은 그림이에요), 그 뒤로 막대를 봐요.
  return asked.slice(asked.findIndex(a => a.what === 'squares' && a.w < w));
};

test('짝이 없는 바코드가 아주 많아도 열둘까지만, 하나에 일곱 번까지만 다시 봐요', async () => {
  const again = await stickers(2400, 1800, 1.2);
  assert.equal(again.filter(a => a.what === 'squares').length, 12);
  assert.equal(again.filter(a => a.what === 'level').length, 12 * 7);
});

test('짝이 없는 큰 바코드가 많으면 다시 보는 그림을 다 더해 3천만 픽셀까지만 봐요. 하나를 끝까지 보기 전에 모두 한 번씩 봐요', async () => {
  const again = await stickers(3600, 3000, 3);
  const all = again.reduce((sum, a) => sum + a.w * a.h, 0);
  assert.ok(all <= 30e6 && all > 24e6, `${(all / 1e6).toFixed(1)}MP`);
  assert.deepEqual([...new Set(again.slice(0, 7).map(a => a.what))], ['squares']);
});

test('짝이 없는 바코드의 둘레는 안 키우고 2도씩 돌린 것을 키우고 돌린 것보다 먼저 봐요', async () => {
  // 안 키운 그림은 넓이가 4분의 1이라 빨라요. 흐린 사진에서 더 읽히는 것도 이쪽이에요.
  const img = D.paper(2400, 1800);
  const marks = labelOn(img, 1200, 900, 0);
  const { asked } = await readWith(img, marks.filter(m => m.raw.length === 13));
  const looks = asked.slice(asked.findLastIndex(a => a.what === 'squares') + 1).map(a => a.w);
  assert.deepEqual(looks.map(w => Math.round(w / Math.min(...looks))), [2, 1, 1, 1, 2, 2, 3]);
});

test('덜 읽힌 라벨을 세워 보는 자리: 막대 줄이 가리키는 쪽을 가로로 보고, 막대 줄이 없으면 안 보고, 작은 라벨부터예요', () => {
  const strip = (cx, cy, deg) => ({ cx, cy, w: 400, h: 30, deg });
  const looks = (views, strips, k) => M.labelViews(views, strips, k).flatMap(({ first, more }) => [...first, ...more]);
  // 종이의 가로줄 때문에 90도 돌아간 것으로 재진 라벨(300 × 900). 막대만 보는 엔진은 누운 막대를 못 읽어요.
  const turned = { cx: 500, cy: 400, w: 300, h: 900, deg: 92, scale: 1 };
  assert.ok(looks([turned], [strip(480, 390, 1), strip(520, 420, 3)], 1).length > 2);
  for (const look of looks([turned], [strip(480, 390, 1), strip(520, 420, 3)], 1)) {
    assert.deepEqual([look.w, look.h], [900, 300]);
    near(look.deg, 2, 2.01);
  }
  assert.ok(looks([turned], [strip(480, 390, 88)], 1).every(look => look.w === 300 && Math.abs(look.deg - 92) < 2.01));
  assert.deepEqual(M.labelViews([turned], [strip(1500, 390, 1)], 1), []);
  // 반으로 줄인 그림의 자리면 줄의 자리도 반으로 봐요.
  assert.equal(looks([turned], [strip(1000, 800, 1)], 2)[0].w, 900);
  const [large, small] = [3000, 700].map(w => ({ cx: 1500, cy: 1000, w, h: 500, deg: 0 }));
  assert.deepEqual(M.labelViews([large, small], [strip(1500, 1000, 0)], 1).map(({ view }) => view.w), [700, 3000]);
});

test('덜 읽힌 라벨은 두 번씩만 보고, 거기서 무엇이든 읽혔거나 뚜렷한 막대 줄이 남은 라벨만 조금씩 돌려 가며 더 봐요', async () => {
  const looksOf = async (value, tall, answer = []) => {
    const img = D.paper(1500, 1300);
    D.paste(img, D.label(230, 100).bars(value, value.length === 13 ? D.ean13(value) : D.code128(value), 20, 20, tall), { cx: 750, cy: 650, unit: 2.5, n: 2 });
    const even = M.evenLight(img);
    const labels = M.labelViews(M.tiltViews(even), M.barsIn(even), 1);
    assert.ok(labels.length > 0);
    const sizes = new Set(labels.flatMap(({ first, more }) => [...first, ...more]).map(v => `${Math.round(v.w * v.scale)} ${Math.round(v.h / 3)}`));
    let looks = 0;
    await M.readLuma(img, ({ w, h }, what) => {
      if (what !== 'level' || !sizes.has(`${w} ${h}`)) return [];
      looks += 1;
      return answer;
    });
    return looks / labels.length;
  };
  // 상품 바코드 하나: 막대 줄은 있지만 높아서 뚜렷한 번호 줄로는 안 쳐요.
  assert.equal(await looksOf('8806097679431', 60), 2);
  assert.equal(await looksOf('8806097679431', 60, [{ raw: 'GPTEST0001', format: 'Code128', quad: [[20, 20], [200, 20], [200, 40], [20, 40]] }]), 8);
  assert.equal(await looksOf('SQW3RT5YU8P', 14), 8);
});

test('사진을 가득 채운 줄무늬 천은 라벨처럼 보여도 원래 크기로 한 번만 봐요', async () => {
  const [w, h] = [2400, 2000];
  const img = { w, h, px: new Uint8Array(w * h) };
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) img.px[y * w + x] = 128 + 90 * Math.sin((x + 0.15 * y) / 2.2);
  const even = M.evenLight(img);
  const [cloth] = M.labelViews(M.tiltViews(even), M.barsIn(even), 1).reverse();
  assert.ok(cloth.view.w * cloth.view.h > 4e6);
  const asked = [];
  await M.readLuma(img, (part, what) => {
    if (what === 'level') asked.push(`${part.w} ${part.h}`);
    return [];
  });
  const [once, twice] = cloth.first.map(v => `${Math.round(v.w * v.scale)} ${Math.round(v.h / 3)}`);
  assert.ok(asked.includes(once));
  assert.ok(!asked.includes(twice));
});

test('네모는 그림마다 보지 않아요: 통째로 한 번, 작은 사진은 2배로 한 번 더, 반으로 줄여서 한 번. 큰 사진을 통째로 볼 때만 흰 네모를 안 찾아요', async () => {
  const squares = async (w, h) => (await readWith(D.paper(w, h), [])).asked.filter(a => a.what === 'squares' || a.what === 'inverted').map(a => [a.what, a.w, a.h]);
  assert.deepEqual(await squares(2400, 1800), [['squares', 2400, 1800], ['inverted', 1200, 900]]);
  assert.deepEqual(await squares(1600, 1300), [['inverted', 1600, 1300], ['inverted', 800, 650]]);
  assert.deepEqual(await squares(700, 500), [['inverted', 700, 500], ['inverted', 1400, 1000], ['inverted', 350, 250]]);
});

test('못 여는 파일은 쉬운 말로 까닭을 알려요', () => {
  const head = text => Uint8Array.from(text, c => c.charCodeAt(0));
  assert.match(M.whyNotOpen(new Uint8Array()), /빈 파일/);
  assert.match(M.whyNotOpen(null), /파일을 열 수 없어요/); // 고른 뒤에 옮기거나 지운 파일
  for (const brand of ['heic', 'heix', 'hevc', 'mif1', 'msf1']) assert.match(M.whyNotOpen(head(`\0\0\0\x18ftyp${brand}\0\0\0\0`)), /HEIC/, brand);
  assert.match(M.whyNotOpen(head('%PDF-1.7\n')), /PDF/);
  for (const brand of ['isom', 'mp42', 'qt  ']) assert.match(M.whyNotOpen(head(`\0\0\0\x18ftyp${brand}`)), /동영상/, brand);
  assert.match(M.whyNotOpen(head('\x1aE\xdf\xa3\x01')), /동영상/);
  assert.match(M.whyNotOpen(head('RIFF\x10\x0a\0\0AVI LIST')), /동영상/);
  assert.match(M.whyNotOpen(head('PK\x03\x04\x14')), /문서/);
  assert.match(M.whyNotOpen(head('\xd0\xcf\x11\xe0\xa1')), /문서/);
  // 열 수 있는 꼴인데 안 열렸으면(깨진 JPG · PNG · AVIF · WebP) 깨진 것으로 말해요.
  for (const broken of ['\xff\xd8\xff\xe0', '\x89PNG\r\n\x1a\n', '\0\0\0\x18ftypavif', 'RIFF\x10\0\0\0WEBPVP8 ', 'hello', '\0']) assert.match(M.whyNotOpen(head(broken)), /사진을 열 수 없어요/, JSON.stringify(broken));
});
