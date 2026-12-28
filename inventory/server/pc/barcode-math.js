// 사진 속 바코드 읽기(설계 4-5)의 셈하는 부분이에요: 사진의 어디를 어떤 크기로 볼지, 기운 라벨을 어떻게 세울지, 조각에서 읽은
// 자리를 사진 자리로 되돌리기, 여러 번 읽힌 것을 하나로 줄이기, 틀린 값 거르기, 엔진의 이름을 core의 이름으로 바꾸기. 화면도
// Worker도 안 써서 node로 시험해요(pc/test/barcode-math.test.mjs · barcode-read.test.mjs). 여는 일과 엔진은 barcode-worker.js가
// 맡아요.
//
// 그림은 한 픽셀이 밝기 한 바이트예요: { w, h, px }. 자리는 바로 세운 사진의 픽셀(왼쪽 위가 0, 0)이에요.
//
// 보는 차례: 통째로 → 작은 사진이면 2배로, 큰 사진이면 겹치는 조각으로 → 반으로 줄여서 → 막대가 나란한 줄마다 제 기울기로 세워서 → 덜 읽힌
// 라벨만 통째로 세워 여러 크기로 → 번호와 상품 바코드 가운데 한쪽만 읽힌 라벨의 둘레를 한 번 더. 처음 한 번과 줄인 것 말고는 밝기를 고르게 편
// 그림을 보고, 키우거나 세운 그림은 막대를 또렷하게 해서 봐요. 막대를 곧게 세우는 것은 폰 앱에서 배운 것이에요: 아이폰 일련번호 바코드는 길고
// 얇아서 4도만 기울어도 엔진이 못 읽어요. 네모 바코드는 돌아가 있어도 읽히고 찾는 데 오래 걸려서 몇 군데에서만 봐요. 막대 바코드에서 읽힌 값은
// 마지막에 사진과 견줘서 맞는 것만 내보내요.

const RAD = Math.PI / 180;

// ───────── 사진의 크기와 밝기 ─────────

/** 이보다 넓은 사진(픽셀 수)은 줄여서 읽어요. 아이폰 2400만 화소는 그대로, 5000만 · 2억 화소는 줄어요(메모리와 시간). */
const PHOTO_MAX = 25e6;

/** 읽을 크기(가로세로 비율은 그대로). */
export function workSize(w, h) {
  const k = Math.min(1, Math.sqrt(PHOTO_MAX / (w * h)));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** 줄여서 읽은 자리를 원래 사진의 자리로 되돌려요. */
export function toPhoto(codes, read, photo) {
  const kx = photo.w / read.w;
  const ky = photo.h / read.h;
  const back = at => at.map((v, i) => Math.round(v * (i % 2 ? ky : kx)));
  return codes.map(c => ({ ...c, bbox: back(c.bbox), axis: back(c.axis) }));
}

/** 색 픽셀(RGBA)을 밝기로 바꿔 out의 at부터 담아요. 무게는 엔진이 쓰는 것과 같아요. */
export function lumaInto(rgba, out, at) {
  for (let i = 0, o = at; i < rgba.length; i += 4, o += 1) {
    out[o] = (306 * rgba[i] + 601 * rgba[i + 1] + 117 * rgba[i + 2] + 512) >> 10;
  }
}

/** 밝기를 펼 때 한 칸의 폭. 이웃 칸까지 보니까, 이보다 두세 배 굵은 막대는 속이 하얘져요(그런 큰 바코드는 원래 사진에서 읽어요). */
const TONE = 24;
/** 가까운 곳의 흰색과 검은색이 이만큼도 차이가 안 나면 빈 종이예요. 잡티를 막대처럼 키우지 않아요. */
const TONE_MIN = 64;

/**
 * 밝기를 고르게 펴요: 어디서나 가까운 흰색은 255, 가까운 검은색은 0. 엔진은 줄 바코드를 읽을 때 가로줄 하나 전체를 한 밝기로 흑백을
 * 갈라요. 그래서 라벨 반쪽에 그늘이 지거나 어두운 책상이 같이 찍히면 멀쩡한 바코드를 못 읽어요.
 */
export function evenLight({ w, h, px }) {
  const nx = Math.ceil(w / TONE);
  const ny = Math.ceil(h / TONE);
  const lo = new Uint8Array(nx * ny).fill(255);
  const hi = new Uint8Array(nx * ny);
  for (let y = 0, p = 0; y < h; y += 1) {
    const row = Math.floor(y / TONE) * nx;
    for (let i = 0; i < nx; i += 1) {
      let min = lo[row + i];
      let max = hi[row + i];
      for (const end = Math.min(p + TONE, (y + 1) * w); p < end; p += 1) {
        const v = px[p];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      lo[row + i] = min;
      hi[row + i] = max;
    }
  }
  const dark = new Uint8Array(nx * ny).fill(255);
  const light = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const k = j * nx + i;
      for (let y = Math.max(0, j - 1); y <= Math.min(ny - 1, j + 1); y += 1) {
        for (let x = Math.max(0, i - 1); x <= Math.min(nx - 1, i + 1); x += 1) {
          dark[k] = Math.min(dark[k], lo[y * nx + x]);
          light[k] = Math.max(light[k], hi[y * nx + x]);
        }
      }
    }
  }
  // 칸 가운데의 값 사이를 고르게 이어요(칸 경계에 가짜 줄이 안 생기게). 나눗셈은 느려서 여덟 픽셀마다 한 번만 하고, 그 사이는 흰색도 배율도 고르게
  // 변한다고 봐요. 흰색은 65,536배, 배율도 65,536배 한 정수예요.
  const knots = 3 * nx - 2;
  const white = new Int32Array(knots + 1);
  const gain = new Int32Array(knots + 1);
  const rowDark = new Float64Array(nx);
  const rowLight = new Float64Array(nx);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const at = Math.min(ny - 1, Math.max(0, (y + 0.5) / TONE - 0.5));
    const up = Math.floor(at);
    const down = Math.min(ny - 1, up + 1);
    for (let i = 0; i < nx; i += 1) {
      rowDark[i] = dark[up * nx + i] + (dark[down * nx + i] - dark[up * nx + i]) * (at - up);
      rowLight[i] = light[up * nx + i] + (light[down * nx + i] - light[up * nx + i]) * (at - up);
    }
    for (let k = 0; k < knots; k += 1) {
      const i = Math.floor(k / 3);
      const part = k / 3 - i;
      const next = Math.min(nx - 1, i + 1);
      const black = rowDark[i] + (rowDark[next] - rowDark[i]) * part;
      const bright = rowLight[i] + (rowLight[next] - rowLight[i]) * part;
      white[k] = bright * 65536;
      gain[k] = (255 * 65536) / Math.max(TONE_MIN, bright - black);
    }
    white[knots] = white[knots - 1];
    gain[knots] = gain[knots - 1];
    // 첫 칸의 가운데 앞은 첫 값 그대로, 마지막 칸의 가운데 뒤는 마지막 값 그대로예요.
    let p = y * w;
    for (let k = -1; k < knots; k += 1) {
      const from = Math.max(0, k);
      const stepWhite = k < 0 ? 0 : (white[k + 1] - white[k]) >> 3;
      const stepGain = k < 0 ? 0 : (gain[k + 1] - gain[k]) >> 3;
      let light16 = white[from] + (stepWhite >> 1);
      let gain16 = gain[from] + (stepGain >> 1);
      const end = k === knots - 1 ? (y + 1) * w : Math.min((y + 1) * w, y * w + TONE / 2 + (k + 1) * (TONE / 3));
      for (; p < end; p += 1, light16 += stepWhite, gain16 += stepGain) {
        const v = 255 - ((Math.imul((light16 >> 12) - (px[p] << 4), gain16 >> 4) + 65535) >> 16);
        out[p] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
  }
  return { w, h, px: out };
}

/** 반으로 줄인 그림(네 픽셀의 평균). 끝에 남는 한 줄은 버려요. 자리는 원래 사진의 꼭 반이에요. */
export function halfOf({ w, h, px }) {
  const out = { w: Math.max(1, w >> 1), h: Math.max(1, h >> 1), px: null };
  out.px = new Uint8Array(out.w * out.h);
  const right = w > 1 ? 1 : 0;
  const down = h > 1 ? w : 0;
  for (let y = 0, o = 0; y < out.h; y += 1) {
    for (let x = 0, p = 2 * y * w; x < out.w; x += 1, p += 2, o += 1) out.px[o] = (px[p] + px[p + right] + px[p + down] + px[p + down + right] + 2) >> 2;
  }
  return out;
}

// ───────── 어디를 어떤 크기로 볼지 ─────────
// 볼 자리 하나: 가운데 (cx, cy), 폭 w, 높이 h, 시계 방향으로 기운 각도 deg, 키우는 배율 scale.

const WHOLE_MAX = 16e6;
const SMALL_SIDE = 1200;
const LARGE_SIDE = 3000;
/** 키운 그림을 다 더한 넓이의 한도(픽셀). 어떤 사진이든 시간에 끝이 있게요. */
const ZOOM_MAX = 30e6;
/** 조각 하나의 폭과 높이. 엔진은 그림이 높을수록 줄을 띄엄띄엄 봐서, 크게 자르면 얇은 바코드를 놓쳐요. */
const TILE = 1900;
/** 조각이 겹치는 폭. 이보다 긴 바코드는 통째로 볼 때나 라벨을 세워 볼 때 한눈에 들어요. */
const LAP = 600;

/** 자리들을 모두 볼 수 있는 배율(2배까지). 넓거나 많으면 덜 키워요. */
const zoomFor = spots => Math.min(2, Math.sqrt(ZOOM_MAX / spots.reduce((sum, s) => sum + s.w * s.h, 0)));

/** 어떤 사진이든 보는 차례(설계 4-5): 통째로 → 짧은 변이 1,200보다 작으면 2배로 → 긴 변이 3,000보다 크면 겹치는 조각으로. */
export function plainViews(w, h) {
  // 한 변을 LAP씩 겹치는 토막들로 나눠요(TILE보다 짧으면 한 토막). 토막마다 [가운데, 길이]예요.
  const cuts = n => {
    const count = Math.max(1, Math.ceil((n - LAP) / (TILE - LAP)));
    const size = (n + (count - 1) * LAP) / count;
    return Array.from({ length: count }, (_, i) => [size / 2 + i * (size - LAP), size]);
  };
  const tiles = cuts(h).flatMap(([cy, th]) => cuts(w).map(([cx, tw]) => ({ cx, cy, w: tw, h: th, deg: 0, scale: 1 })));
  const zoom = Math.min(w, h) < SMALL_SIDE ? zoomFor(tiles) : 1;
  return [
    { cx: w / 2, cy: h / 2, w, h, deg: 0, scale: Math.min(1, Math.sqrt(WHOLE_MAX / (w * h))) },
    ...(zoom > 1 ? tiles.map(t => ({ ...t, scale: zoom })) : []),
    ...(Math.max(w, h) > LARGE_SIDE ? tiles : []),
  ];
}

/** 점 (x, y)의 밝기(픽셀 가운데가 정수예요). 이웃한 네 픽셀 사이를 고르게 이어요. 사진 밖은 가장자리 밝기예요(가짜 줄이 안 생기게). */
function bright({ w, h, px }, x, y) {
  const xx = x < 0 ? 0 : x > w - 1 ? w - 1 : x;
  const yy = y < 0 ? 0 : y > h - 1 ? h - 1 : y;
  const xi = xx | 0;
  const yi = yy | 0;
  const p = yi * w + xi;
  const next = xi < w - 1 ? 1 : 0;
  const down = yi < h - 1 ? w : 0;
  const top = px[p] + (px[p + next] - px[p]) * (xx - xi);
  const low = px[p + down] + (px[p + down + next] - px[p + down]) * (xx - xi);
  return top + (low - top) * (yy - yi);
}

/** 줄에서 0 <= from + i × step <= last인 첫 i(0 ~ n). */
const firstIn = (from, step, last, n) => (Math.abs(step) < 1e-9 ? 0 : Math.min(n, Math.max(0, Math.ceil((step > 0 ? -from : last - from) / step))) | 0);
/** 그런 마지막 i의 다음. */
const pastIn = (from, step, last, n) => (Math.abs(step) < 1e-9 ? (from >= 0 && from <= last ? n : 0) : Math.min(n, Math.max(0, Math.floor((step > 0 ? last - from : -from) / step) + 1)) | 0);

/**
 * 볼 자리를 떠내요. back은 떠낸 그림의 점을 사진의 점으로 되돌려요. 돌리기와 키우기를 한 번에 해요(두 번 하면 가는 줄이 뭉개져요). reach를 주면
 * 또렷하게(sharpen)까지 해서 줘요.
 * 막대만 읽을 자리는 세로로 다 볼 까닭이 없어서 줄을 솎아요: tall은 세로 배율(안 주면 scale), rows는 한 줄에 사진의 몇 줄을 평균 낼지예요(잡티가 줄어요).
 */
export function lift(img, { cx, cy, w, h, deg, scale, tall = scale, rows = 1 }, reach = 0) {
  const W = Math.max(1, Math.round(w * scale));
  const H = Math.max(1, Math.round(h * tall));
  const px = new Uint8Array(W * H);
  const x0 = Math.round(cx - w / 2);
  const y0 = Math.round(cy - h / 2);
  const back = (a, b) => (x, y) => [cx + (x - W / 2) * a[0] - (y - H / 2) * b[0], cy + (x - W / 2) * a[1] + (y - H / 2) * b[1]];
  if (deg === 0 && scale === 1 && tall === 1 && rows === 1 && !reach && x0 >= 0 && y0 >= 0 && x0 + W <= img.w && y0 + H <= img.h) {
    for (let y = 0; y < H; y += 1) px.set(img.px.subarray((y0 + y) * img.w + x0, (y0 + y) * img.w + x0 + W), y * W);
    return { img: { w: W, h: H, px }, back: (x, y) => [x + x0, y + y0] };
  }
  if (deg === 0 && scale === 1 && tall === 1 && rows === 1 && w === img.w && h === img.h) return { img: sharpen(img, reach), back: (x, y) => [x, y] };
  const { w: iw, h: ih, px: from } = img;
  const [cos, sin] = [Math.cos(deg * RAD), Math.sin(deg * RAD)];
  const [c, s] = [cos / scale, sin / scale];
  // 자리는 픽셀의 65,536분의 1까지, 밝기는 256배 한 정수로 셈해요. 자리는 사진의 모서리가 아니라 볼 자리의 가운데부터 세요: 세로로 3만 픽셀이 넘는 긴 캡처는
  // 모서리부터 세면 정수가 넘쳐요.
  const [ox, oy] = [Math.floor(cx), Math.floor(cy)];
  const mid = oy * iw + ox;
  const dx = Math.round(c * 65536) | 0;
  const dy = Math.round(s * 65536) | 0;
  const line = new Int32Array(W);
  const share = Math.round(1024 / rows) | 0;
  for (let j = 0; j < H; j += 1) {
    if (rows > 1) line.fill(0);
    for (let k = 0; k < rows; k += 1) {
      const v = (j + (k + 0.5) / rows - H / 2) / tall;
      const x = cx + (0.5 - W / 2) * c - v * sin - 0.5;
      const y = cy + (0.5 - W / 2) * s + v * cos - 0.5;
      const start = Math.max(firstIn(x, c, iw - 1.01, W), firstIn(y, s, ih - 1.01, W)) | 0;
      const stop = Math.max(start, Math.min(pastIn(x, c, iw - 1.01, W), pastIn(y, s, ih - 1.01, W))) | 0;
      const keep = rows > 1 ? 1 : 0; // 한 줄뿐이면 앞 줄의 값을 지우지 않고 덮어써요.
      for (let i = 0; i < start; i += 1) line[i] = line[i] * keep + bright(img, x + i * c, y + i * s) * 256;
      let X = Math.round((x - ox + start * c) * 65536) | 0;
      let Y = Math.round((y - oy + start * s) * 65536) | 0;
      if (keep && Math.abs(sin) < 0.5) {
        // 여러 줄을 평균 낼 때는 읽는 쪽으로만 이어도 돼요(막대는 다른 쪽으로 똑같아요). 절반만 읽어서 두 배 빨라요.
        for (let i = start; i < stop; i += 1, X = (X + dx) | 0, Y = (Y + dy) | 0) {
          const p = mid + Math.imul((Y + 32768) >> 16, iw) + (X >> 16);
          line[i] += (from[p] << 8) + Math.imul(from[p + 1] - from[p], (X >> 8) & 255);
        }
      } else if (keep && Math.abs(cos) < 0.5) {
        for (let i = start; i < stop; i += 1, X = (X + dx) | 0, Y = (Y + dy) | 0) {
          const p = mid + Math.imul(Y >> 16, iw) + ((X + 32768) >> 16);
          line[i] += (from[p] << 8) + Math.imul(from[p + iw] - from[p], (Y >> 8) & 255);
        }
      } else {
        for (let i = start; i < stop; i += 1, X = (X + dx) | 0, Y = (Y + dy) | 0) {
          const p = mid + Math.imul(Y >> 16, iw) + (X >> 16);
          const fx = (X >> 8) & 255;
          const top = (from[p] << 8) + Math.imul(from[p + 1] - from[p], fx);
          const low = (from[p + iw] << 8) + Math.imul(from[p + iw + 1] - from[p + iw], fx);
          line[i] = Math.imul(line[i], keep) + top + (Math.imul(low - top, (Y >> 8) & 255) >> 8);
        }
      }
      for (let i = stop; i < W; i += 1) line[i] = line[i] * keep + bright(img, x + i * c, y + i * s) * 256;
    }
    const o = j * W;
    if (!reach) {
      for (let i = 0; i < W; i += 1) px[o + i] = (Math.imul(line[i], share) + 131072) >> 18;
    } else {
      for (let i = 0; i < W; i += 1) {
        const v = Math.imul(4 * line[i] - line[i < reach ? 0 : i - reach] - line[i + reach < W ? i + reach : W - 1], share) >> 19;
        px[o + i] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
  }
  return { img: { w: W, h: H, px }, back: back([c, s], [sin / tall, cos / tall]) };
}

/**
 * scale배로 키운 그림을 또렷하게 할 때 견주는 양옆까지의 거리(픽셀). 원래 사진으로는 1.3 ~ 2픽셀이에요. 폰 사진에서 가는 막대 하나가 2 ~ 3픽셀이라,
 * 더 좁으면 흐린 사진을 덜 읽고 더 넓으면 막대가 가는 사진을 덜 읽어요.
 */
export const crispOf = scale => Math.round(scale + 1);

/** 흐린 막대를 또렷하게: 양옆 reach픽셀보다 어두운 곳은 더 어둡게, 밝은 곳은 더 밝게. 손이 떨렸거나 초점이 조금 안 맞은 사진용이에요. */
export function sharpen({ w, h, px }, reach) {
  const out = new Uint8Array(px.length);
  for (let y = 0; y < h; y += 1) {
    const o = y * w;
    for (let x = 0; x < w; x += 1) {
      const v = (4 * px[o + x] - px[o + (x < reach ? 0 : x - reach)] - px[o + (x + reach < w ? x + reach : w - 1)]) >> 1;
      out[o + x] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
  return { w, h, px: out };
}

// ───────── 기운 라벨 찾기 ─────────
// 막대와 글씨의 세로획은 밝기가 한 방향으로만 바뀌어요. 사진을 칸으로 나눠 그 방향을 모으고, 방향이 이어지는 칸들을 한 덩어리(대개 라벨
// 한 장)로 묶어 그 덩어리의 기울기를 재요. 상자마다 다르게 기울어 있어도 저마다 제 기울기로 세워요.
//
// 검은 라벨은 바코드가 흰 칸에 찍혀 있어서 막대와 직각인 흰 칸의 가장자리가 막대 바로 옆을 지나가요. 직각인 두 방향은 더하면 서로
// 지워져서 막대가 있는 칸을 못 알아보고, 얇은 번호 줄이 토막 나요. 그래서 그런 칸은 직각인 두 방향을 같은 것으로 보고 한 번 더 재요.
//
// 그렇게 이으면 표가 찍힌 종이(거래명세서 · 운송장)와 그 위에 놓인 라벨이 한 덩어리가 되어 종이의 기울기로 서요. 라벨이 4도만 비뚤어도
// 얇은 번호 줄이 안 읽혀요. 그래서 라벨만 가르는 덩어리도 따로 찾아서 같이 봐요: 한 방향인 칸만, 가장 뚜렷한 칸과 나란한 것까지만 이어요.

const CELL = 32;
/** 이보다 약한 밝기 변화(두 픽셀 사이)는 잡티로 보고 안 세요. */
const EDGE = 20;
const EDGE_SHARE = 0.1;
/** 한 방향으로 이만큼 가지런하면 막대나 글씨예요(0 ~ 1). */
const ONE_WAY = 0.3;
/** 직각인 두 방향으로 이만큼 가지런해도요. 재 보니 흰 칸에 찍힌 막대는 0.58을 넘고, 잡티와 얼룩은 0.21이 안 돼요. */
const TWO_WAY = 0.5;
/** 다만 둘레에 뚜렷한 점이 이만큼은 있어야 해요. 재 보니 막대 둘레는 0.13을 넘어요. 상자 모서리의 가는 선까지 이으면 쌓은 상자가 다 한 덩어리가 돼요. */
const DENSE = 0.12;
/** 이웃 칸이 이만큼(도) 안에서 같은 쪽을 보면 한 덩어리. */
const SAME_WAY = 6;
/** 라벨만 가를 때는 가장 뚜렷한 칸(막대 한가운데)과 이만큼 안에서 같은 쪽을 봐야 해요. */
const SAME_LABEL = 2.5;
/** 사진에서 가장 뚜렷한 칸에 이만큼도 못 미치면 라벨이 아니에요. 재 보니 상자 모서리의 가는 선은 0.16을 안 넘고, 라벨은 흐려도 0.4를 넘어요. */
const FAINT = 0.25;
/** 바코드 사이 빈 줄을 건너뛰어 잇는 칸 수. */
const REACH = 2;
const CELLS_MIN = 4;
/** 덩어리 둘레에 더 붙이는 폭. 바코드 양옆의 빈 자리까지 있어야 읽혀요. */
const PAD = 48;
const STRAIGHT = 0.7;

// 밝기 변화의 합은 여섯 수예요: 가로 a, 세로 b, 곱 d, 직각인 두 방향을 같은 것으로 본 e · f, 뚜렷한 점의 수 n.
const SUMS = 6;

/** 막대를 가로지르는 방향(-90 ~ 90도). 직각인 두 방향이 섞여 있으면 더 많은 쪽이에요. */
const wayOf = ([a, b, d]) => Math.atan2(2 * d, a - b) / 2 / RAD;
/** 기울기(-45 ~ 45도). 막대든 막대와 직각인 가장자리든 같아요. */
const turnOf = ([, , , e, f]) => Math.atan2(f, e) / 4 / RAD;
/** round도마다 되풀이되는 두 방향의 차이. */
const apart = (p, q, round) => {
  const d = Math.abs(p - q) % round;
  return Math.min(d, round - d);
};

/** 칸마다 모은 밝기 변화(칸마다 여섯 수씩 이어서). */
function cellsOf({ w, h, px }) {
  const nx = Math.max(0, Math.floor((w - 2) / CELL));
  const ny = Math.max(0, Math.floor((h - 2) / CELL));
  const cells = new Float64Array(SUMS * nx * ny);
  for (let y = 1; y <= ny * CELL; y += 2) {
    const row = Math.floor((y - 1) / CELL) * nx;
    for (let i = 0; i < nx; i += 1) {
      let [a, b, d, e, f, n] = [0, 0, 0, 0, 0, 0];
      for (let p = y * w + i * CELL + 1, end = p + CELL; p < end; p += 2) {
        const gx = px[p + 1] - px[p - 1];
        const gy = px[p + w] - px[p - w];
        const all = gx * gx + gy * gy;
        if (all <= EDGE * EDGE) continue;
        const both = gx * gy;
        const part = (4 * both) / all;
        a += gx * gx;
        b += gy * gy;
        d += both;
        e += all - 2 * part * both;
        f += part * (gx * gx - gy * gy);
        n += 1;
      }
      const at = SUMS * (row + i);
      cells[at] += a;
      cells[at + 1] += b;
      cells[at + 2] += d;
      cells[at + 3] += e;
      cells[at + 4] += f;
      cells[at + 5] += n;
    }
  }
  return { nx, ny, cells };
}

/** 고른 칸들의 합. */
function sumOf(cells, list) {
  const out = [0, 0, 0, 0, 0, 0];
  for (const k of list) for (let i = 0; i < SUMS; i += 1) out[i] += cells[SUMS * k + i];
  return out;
}

/** 칸마다 { way: 방향, round: 그 방향이 몇 도마다 되풀이되는지, dense, clear }. 둘레 아홉 칸을 같이 봐요. 막대나 글씨가 아닌 칸은 null이에요. */
function cellWays({ nx, ny, cells }) {
  return Array.from({ length: nx * ny }, (_, k) => {
    if (cells[SUMS * k + 5] <= EDGE_SHARE * (CELL / 2) ** 2) return null;
    const [i, j] = [k % nx, Math.floor(k / nx)];
    const beside = [];
    for (let y = Math.max(0, j - 1); y <= Math.min(ny - 1, j + 1); y += 1) for (let x = Math.max(0, i - 1); x <= Math.min(nx - 1, i + 1); x += 1) beside.push(y * nx + x);
    const sum = sumOf(cells, beside);
    const all = sum[0] + sum[1];
    const dense = sum[5] > DENSE * beside.length * (CELL / 2) ** 2;
    const clear = Math.hypot(sum[0] - sum[1], 2 * sum[2]);
    if (clear > ONE_WAY * all) return { way: wayOf(sum), round: 180, dense, clear };
    return Math.hypot(sum[3], sum[4]) > TWO_WAY * all ? { way: turnOf(sum), round: 90, dense, clear: 0 } : null;
  });
}

/** 고른 칸들을 deg도 기운 네모 하나로 감싸요. */
function frameOf(cells, nx, deg) {
  const c = Math.cos(deg * RAD);
  const s = Math.sin(deg * RAD);
  let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const k of cells) {
    const x = 1 + ((k % nx) + 0.5) * CELL;
    const y = 1 + (Math.floor(k / nx) + 0.5) * CELL;
    const u = x * c + y * s;
    const v = y * c - x * s;
    u0 = Math.min(u0, u);
    u1 = Math.max(u1, u);
    v0 = Math.min(v0, v);
    v1 = Math.max(v1, v);
  }
  const u = (u0 + u1) / 2;
  const v = (v0 + v1) / 2;
  return { cx: u * c - v * s, cy: u * s + v * c, w: u1 - u0 + CELL, h: v1 - v0 + CELL, deg };
}

/** deg도 기울었다고 보고 다시 쟀을 때 남은 기울기(도). 가는 줄은 처음 잰 값이 실제보다 크게 나와서 되풀이해 맞춰요. */
function tiltLeft({ w: iw, h: ih, px }, { cx, cy, w, h, deg }, cross) {
  const c = Math.cos(deg * RAD);
  const s = Math.sin(deg * RAD);
  const step = Math.max(1, Math.sqrt((w * h) / 12000));
  const cc = Math.round(c * 65536) | 0;
  const ss = Math.round(s * 65536) | 0;
  const many = Math.ceil(w / step);
  const [ox, oy] = [Math.floor(cx), Math.floor(cy)];
  const mid = oy * iw + ox;
  /** [ox, oy]부터 65,536배 한 자리의 밝기(lift처럼). 사진 안쪽만 봐요. */
  const dot = (x, y) => {
    const p = mid + Math.imul(y >> 16, iw) + (x >> 16);
    const fx = (x >> 8) & 255;
    const top = (px[p] << 8) + Math.imul(px[p + 1] - px[p], fx);
    const low = (px[p + iw] << 8) + Math.imul(px[p + iw + 1] - px[p + iw], fx);
    return top + (Math.imul(low - top, (y >> 8) & 255) >> 8);
  };
  let [a, b, d, e, f] = [0, 0, 0, 0, 0];
  for (let v = -h / 2; v < h / 2; v += step) {
    const [x0, y0] = [cx - v * s, cy + v * c];
    // 둘레의 네 점까지 사진 안에 드는 곳만 봐요.
    const [xa, ya] = [x0 - (w / 2) * c - 1, y0 - (w / 2) * s - 1];
    const start = Math.max(firstIn(xa, step * c, iw - 3.01, many), firstIn(ya, step * s, ih - 3.01, many)) | 0;
    const stop = Math.min(pastIn(xa, step * c, iw - 3.01, many), pastIn(ya, step * s, ih - 3.01, many)) | 0;
    for (let i = start; i < stop; i += 1) {
      const u = i * step - w / 2;
      const x = Math.round((x0 - ox + u * c) * 65536) | 0;
      const y = Math.round((y0 - oy + u * s) * 65536) | 0;
      const gx = (dot(x + cc, y + ss) - dot(x - cc, y - ss)) / 256;
      const gy = (dot(x - ss, y + cc) - dot(x + ss, y - cc)) / 256;
      const all = gx * gx + gy * gy;
      if (all <= EDGE * EDGE) continue;
      const both = gx * gy;
      const part = (4 * both) / all;
      a += gx * gx;
      b += gy * gy;
      d += both;
      e += all - 2 * part * both;
      f += part * (gx * gx - gy * gy);
    }
  }
  if (cross) return turnOf([a, b, d, e, f]);
  const left = wayOf([a, b, d]);
  return Math.abs(left) > 45 ? 0 : left;
}

/** 덩어리를 찾는 데 쓰는 것: 칸마다 모은 합과 방향. */
const fieldOf = img => {
  const made = cellsOf(img);
  return { ...made, all: cellWays(made) };
};

/** 글씨나 바코드가 한쪽으로 나란한 덩어리들. 뚜렷한 것부터예요. cross가 false면 직각이 섞인 칸은 빼고, 밑에 깔린 종이와 라벨을 갈라요. */
export function spotsOf(img, cross = true, { nx, ny, cells, all } = fieldOf(img)) {
  const ways = cross ? [...all] : all.map(one => (one?.round === 180 ? one : null));
  // 직각이 섞인 칸은 어느 쪽이 막대인지 몰라서 90도 돌아간 칸과도 이어요. 가는 선뿐인 칸하고는 말고요.
  const tied = (p, q) => {
    const round = Math.min(p.round, q.round);
    return apart(p.way, q.way, round) < (cross ? SAME_WAY : SAME_LABEL) && (round === 180 || (p.dense && q.dense));
  };
  // 라벨과 종이의 경계에 있는 칸은 두 기울기의 가운데로 재져요. 이웃끼리만 견주면 그런 칸을 거쳐 조금씩 다 이어져요.
  const order = [...ways.keys()].filter(k => ways[k]);
  if (!cross) order.sort((p, q) => ways[q].clear - ways[p].clear);
  const least = cross || !order.length ? 0 : FAINT * ways[order[0]].clear;
  const out = [];
  for (const first of order) {
    const top = ways[first];
    if (!top || top.clear < least) continue;
    const found = [{ k: first, one: top }];
    ways[first] = null;
    for (const { k, one } of found) {
      const [i, j] = [k % nx, Math.floor(k / nx)];
      for (let y = Math.max(0, j - REACH); y <= Math.min(ny - 1, j + REACH); y += 1) {
        for (let t = y * nx + Math.max(0, i - REACH), end = y * nx + Math.min(nx - 1, i + REACH); t <= end; t += 1) {
          if (ways[t] && tied(ways[t], cross ? one : top)) {
            found.push({ k: t, one: ways[t] });
            ways[t] = null;
          }
        }
      }
    }
    if (found.length < CELLS_MIN) continue;
    const at = found.map(f => f.k);
    const sum = sumOf(cells, at);
    let spot = frameOf(at, nx, wayOf(sum));
    for (let i = 0; i < 3; i += 1) {
      const left = tiltLeft(img, spot, cross);
      if (Math.abs(left) < 0.3) break;
      spot = frameOf(at, nx, spot.deg + left);
    }
    out.push({ ...spot, power: sum[0] + sum[1] });
  }
  return out.sort((p, q) => q.power - p.power);
}

/** 덩어리 p가 거의 같은 쪽으로 돌아간 덩어리 q 안에 다 드는지. 90도 돌아간 것은 달라요: 막대를 또렷하게 하는 것은 가로로만 하니까요. */
function within(p, q) {
  const [c, s] = [Math.cos(q.deg * RAD), Math.sin(q.deg * RAD)];
  const [dx, dy] = [p.cx - q.cx, p.cy - q.cy];
  return apart(p.deg, q.deg, 180) < 1 && Math.abs(dx * c + dy * s) + p.w / 2 <= q.w / 2 + CELL && Math.abs(dy * c - dx * s) + p.h / 2 <= q.h / 2 + CELL;
}

/** 기운 덩어리들을 세워서 볼 자리들. most배까지 키우되, 덩어리가 크거나 많으면 모두 볼 수 있게 덜 키워요. */
export function tiltViews(img, most = 2) {
  // 이미 2배로 본 작은 사진의 곧은 덩어리는 다시 볼 까닭이 없어요.
  const seen = most > 1 && Math.min(img.w, img.h) < SMALL_SIDE;
  const viewsOf = spots => {
    let left = ZOOM_MAX;
    const views = spots
      .filter(s => !seen || Math.abs(s.deg - 90 * Math.round(s.deg / 90)) >= STRAIGHT)
      .map(({ cx, cy, w, h, deg }) => ({ cx, cy, w: w + 2 * PAD, h: h + 2 * PAD, deg }))
      .filter(({ w, h }) => {
        // 비스듬한 줄무늬 천처럼 안 키워도 한도를 넘는 것은 건너뛰어요(반으로 줄인 그림에서는 봐요). 거기서 그만두면 천 위의 라벨이 몰래 빠져요.
        const fits = w * h <= left;
        if (fits) left -= w * h;
        return fits;
      });
    const scale = Math.min(most, zoomFor(views));
    return views.map(view => ({ ...view, scale }));
  };
  const made = fieldOf(img);
  const spots = spotsOf(img, true, made);
  // 밑에 종이가 없으면 대개 앞의 것과 같은 덩어리라 더 볼 것이 없어요. 한도는 따로 써요(나눠 쓰면 앞의 것을 덜 키우게 돼요).
  const labels = spotsOf(img, false, made).filter(p => !spots.some(q => within(p, q)));
  return [...viewsOf(spots), ...viewsOf(labels)];
}

// ───────── 막대 줄 찾기 ─────────
// 비스듬히 찍으면 한 라벨 안에서도 바코드마다 기울기가 조금씩 달라요(가까운 쪽이 커 보여서요). 얇고 긴 바코드는 1 ~ 2도만 틀어져도 한 줄로 다
// 지나가지 못해서, 라벨을 통째로 한 번 세우는 것만으로는 몇 개가 빠져요. 그래서 막대가 나란한 곳을 하나씩 찾아 저마다 제 기울기로 세워요. 그런 곳은
// 사진의 열에 하나쯤이라 거의 거저예요.

/** 막대 줄을 찾는 칸의 크기(픽셀). 상자 높이가 25픽셀쯤인 얇은 바코드에도 세 칸은 들어가요. */
const DOT = 8;
/** 막대로 볼 밝기 변화. 흐린 사진의 가는 막대는 글씨보다 훨씬 옅어요. */
const BAR_EDGE = 14;
/** 칸의 열여섯 점 중 이만큼은 뚜렷해야 하고, 읽는 쪽으로 길게(양옆 네 칸씩) 봐도 그래야 해요. */
const BAR_DOTS = 2;
const BAR_ARM = 4;
const BAR_DENSE = 0.3;
/** 길게 봤을 때 막대는 모두 한쪽으로만 서 있어요(글씨는 여러 쪽이에요). */
const BAR_CLEAR = 0.6;
/** 이웃한 칸이 이만큼(도) 안에서 나란하면 한 바코드예요. */
const BAR_TURN = 10;
const BAR_CELLS = 8;
/** 가장 짧은 바코드의 길이(픽셀). 그리고 바코드는 옆으로 길어요. */
const BAR_LONG = 70;
const BAR_TALL = 1.2;

/** 줄이 이만큼(배) 더 또렷이 갈리는 기울기가 따로 있으면 그쪽으로도 보고, 뒤의 것만큼이면 그쪽을 먼저 믿어요. */
const ROWS_CLEAR = 1.03;
const ROWS_SURE = 1.1;

/**
 * 덩어리가 누운 기울기(높이 ÷ 길이)들. 믿을 만한 것부터예요. guess는 어림한 값이에요. 줄 사이가 좁은 라벨은 바코드 몇 줄이 한 덩어리로 이어지는데,
 * 그러면 어림값이 크게 틀려요: 비스듬히 찍은 사진에서는 막대와 직각인 쪽이 줄이 놓인 쪽과 10 ~ 20도씩 달라요. 그래서 칸들의 뚜렷한 정도를 여러
 * 기울기로 쌓아 보고, 줄과 줄 사이가 더 또렷이 갈리는 기울기가 있는지 봐요. cells는 [가로, 세로, 뚜렷한 정도]예요.
 */
function slopesOf(cells, guess) {
  const hop = Math.ceil(cells.length / 4000); // 천 무늬처럼 아주 큰 것은 띄엄띄엄 봐도 돼요.
  const reach = Math.ceil(cells.reduce((most, [u, v]) => Math.max(most, Math.abs(v) + Math.abs(u)), 0) / DOT) + 1;
  const clearAt = slope => {
    const rows = new Float64Array(2 * reach + 2);
    for (let i = 0; i < cells.length; i += hop) {
      const [u, v, n] = cells[i];
      const at = (v - slope * u) / DOT + reach;
      const k = Math.floor(at);
      rows[k] += n * (k + 1 - at);
      rows[k + 1] += n * (at - k);
    }
    return rows.reduce((all, n) => all + n * n, 0);
  };
  const pick = slopes => slopes.map(slope => ({ slope, clear: clearAt(slope) })).reduce((p, q) => (q.clear > p.clear ? q : p));
  const { slope } = pick(Array.from({ length: 37 }, (_, i) => (i - 18) / 50));
  const best = pick([-3, -2, -1, 0, 1, 2, 3].map(i => slope + i / 200));
  if (Math.abs(guess) > 0.5) return [best.slope];
  const ratio = best.clear / clearAt(guess);
  return ratio < ROWS_CLEAR ? [guess] : ratio < ROWS_SURE ? [guess, best.slope] : [best.slope, guess];
}

/**
 * 막대가 나란한 곳들: [{ cx, cy, w, h, deg, clear, again }]. deg도 돌려 세우면 막대를 가로로 읽어요(거꾸로 서 있을 수도 있어요). clear는 모두 한쪽으로만
 * 서 있는 정도예요(1이면 틀림없는 막대). 기울기가 둘 중 어느 쪽인지 모르겠으면 덜 믿을 만한 쪽은 again이 참인 자리로 한 번 더 줘요.
 */
export function barsIn({ w, h, px }) {
  const nx = Math.max(0, Math.floor((w - 2) / DOT));
  const ny = Math.max(0, Math.floor((h - 2) / DOT));
  const size = nx * ny;
  const [a, b, d] = [new Float32Array(size), new Float32Array(size), new Float32Array(size)];
  const n = new Uint8Array(size);
  for (let y = 1; y <= ny * DOT; y += 2) {
    const row = ((y - 1) >> 3) * nx;
    for (let i = 0; i < nx; i += 1) {
      let [sa, sb, sd, sn] = [0, 0, 0, 0];
      for (let p = y * w + i * DOT + 1, end = p + DOT; p < end; p += 2) {
        const gx = px[p + 1] - px[p - 1];
        const gy = px[p + w] - px[p - w];
        const [xx, yy] = [gx * gx, gy * gy];
        if (xx + yy <= BAR_EDGE * BAR_EDGE) continue;
        sa += xx;
        sb += yy;
        sd += gx * gy;
        sn += 1;
      }
      a[row + i] += sa;
      b[row + i] += sb;
      d[row + i] += sd;
      n[row + i] += sn;
    }
  }

  // 칸마다 둘레 아홉 칸으로 방향을 어림하고, 그 방향으로 길게 다시 모아 봐요.
  const way = new Float32Array(size);
  const left = new Uint8Array(size);
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const k = j * nx + i;
      if (n[k] < BAR_DOTS) continue;
      let [sa, sb, sd, sn, cells] = [0, 0, 0, 0, 0];
      for (let y = Math.max(0, j - 1); y <= Math.min(ny - 1, j + 1); y += 1) {
        for (let t = y * nx + Math.max(0, i - 1), end = y * nx + Math.min(nx - 1, i + 1); t <= end; t += 1) {
          sa += a[t];
          sb += b[t];
          sd += d[t];
        }
      }
      const turn = Math.atan2(2 * sd, sa - sb) / 2;
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      sa = sb = sd = 0;
      for (let r = -BAR_ARM; r <= BAR_ARM; r += 1) {
        const x = Math.round(i + r * c);
        const y = Math.round(j + r * s);
        if (x < 0 || y < 0 || x >= nx || y >= ny) continue;
        const t = y * nx + x;
        sa += a[t];
        sb += b[t];
        sd += d[t];
        sn += n[t];
        cells += 1;
      }
      if (Math.hypot(sa - sb, 2 * sd) <= BAR_CLEAR * (sa + sb) || sn <= BAR_DENSE * (DOT / 2) ** 2 * cells) continue;
      left[k] = 1;
      way[k] = wayOf([sa, sb, sd]);
    }
  }

  const out = [];
  for (let first = 0; first < size; first += 1) {
    if (!left[first]) continue;
    const found = [first];
    left[first] = 0;
    const sum = [0, 0, 0];
    for (const k of found) {
      sum[0] += a[k];
      sum[1] += b[k];
      sum[2] += d[k];
      const i = k % nx;
      const j = (k - i) / nx;
      const add = (x, y) => {
        const t = y * nx + x;
        if (x < 0 || y < 0 || x >= nx || y >= ny || !left[t] || apart(way[t], way[k], 180) >= BAR_TURN) return;
        left[t] = 0;
        found.push(t);
      };
      for (let y = j - 1; y <= j + 1; y += 1) for (let x = i - 1; x <= i + 1; x += 1) add(x, y);
      // 가까이 찍어 막대나 빈칸 하나가 한 칸보다 넓으면 그 칸에는 뚜렷한 점이 없어요. 읽는 쪽으로는 빈 칸 하나를 건너 이어요. 안 그러면 바코드가 토막 나요.
      const [c, s] = [Math.cos(way[k] * RAD), Math.sin(way[k] * RAD)];
      add(Math.round(i + 2 * c), Math.round(j + 2 * s));
      add(Math.round(i - 2 * c), Math.round(j - 2 * s));
    }
    if (found.length < BAR_CELLS) continue;
    // 비스듬히 찍힌 막대는 바코드의 긴 쪽과 직각이 아니에요. 막대가 아니라 덩어리가 누운 쪽(가운뎃줄)을 따라 읽어야 끝에서 끝까지 한 줄로 지나가요.
    const turn = wayOf(sum) * RAD;
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    const at = found.map(k => {
      const x = 1 + ((k % nx) + 0.5) * DOT;
      const y = 1 + (Math.floor(k / nx) + 0.5) * DOT;
      return [x * c + y * s, y * c - x * s];
    });
    const mid = [0, 1].map(k => at.reduce((all, p) => all + p[k], 0) / at.length);
    let [uu, uv, vv] = [0, 0, 0];
    for (const [u, v] of at) {
      uu += (u - mid[0]) ** 2;
      uv += (u - mid[0]) * (v - mid[1]);
      vv += (v - mid[1]) ** 2;
    }
    // 어림값: 길고 낮은 것은 가운뎃줄이에요. 상품 바코드처럼 높은 것은 칸 몇 개만 빠져도 가운뎃줄이 몇 도씩 틀어져서 막대와 직각인 쪽이에요. 가는 막대는
    // 기울수록 방향이 몇 도씩 크게 재져서, 세워 놓고 다시 재요.
    const flat = { cx: mid[0] * c - mid[1] * s, cy: mid[0] * s + mid[1] * c, w: 3.4 * Math.sqrt(uu / at.length) + DOT, h: 3.4 * Math.sqrt(vv / at.length) + DOT, deg: turn / RAD };
    const guess = uu > 25 * vv ? uv / uu : Math.tan(tiltLeft({ w, h, px }, flat, false) * RAD);
    const clear = Math.hypot(sum[0] - sum[1], 2 * sum[2]) / (sum[0] + sum[1]);
    slopesOf(at.map(([u, v], i) => [u - mid[0], v - mid[1], a[found[i]] + b[found[i]]]), guess).forEach((slope, i) => {
      let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (const [u, v] of at) {
        const off = v - mid[1] - slope * (u - mid[0]);
        [u0, u1, v0, v1] = [Math.min(u0, u), Math.max(u1, u), Math.min(v0, off), Math.max(v1, off)];
      }
      const [long, tall] = [u1 - u0 + DOT, v1 - v0 + DOT];
      if (long < BAR_LONG || tall > BAR_TALL * long) return;
      const u = (u0 + u1) / 2;
      const v = mid[1] + slope * (u - mid[0]) + (v0 + v1) / 2;
      out.push({ cx: u * c - v * s, cy: u * s + v * c, w: long * Math.hypot(1, slope), h: tall, deg: (turn + Math.atan(slope)) / RAD, clear, again: i > 0 });
    });
  }
  return out;
}

// ───────── 엔진과 말 맞추기 ─────────

/**
 * 엔진에 시키는 것. 폰 상자에 있는 여섯 가지만 찾아요(폰 앱과 같아요). 검사 숫자가 없는 ITF나 짧은 EAN-8까지 찾으면 글씨나 잘린
 * 바코드에서 없는 값을 읽어 내요. 한 줄만 읽혀도(minLineCount 1) 값을 받아요: 맞는지는 우리가 사진과 견줘서 가려요. textMode 0(Plain)이어야
 * 인쇄된 글자 그대로예요(기본값은 사람이 읽기 좋게 고친 글이에요).
 *
 * 막대와 네모는 따로 시켜요. 네모는 그림 전체를 흑백으로 갈라 구석구석 봐서 막대의 네 배쯤 걸리는데, 키우거나 세운 그림에서까지 볼 까닭은
 * 거의 없어요. 색을 뒤집어 보는 것(tryInvert)은 네모에만 통해요.
 */
const ASK = {
  tryHarder: true, tryRotate: true, tryInvert: false, tryDownscale: false, tryDenoise: false, binarizer: 0, isPure: false, downscaleFactor: 3, downscaleThreshold: 500, minLineCount: 1,
  maxNumberOfSymbols: 255, validateOptionalChecksum: false, returnErrors: false, eanAddOnSymbol: 0, textMode: 0, characterSet: 0, tryCode39ExtendedMode: true,
};
const BARS = 'Code128,Code39Std,EAN13,UPCA';
const SQUARES = 'DataMatrix,QRCodeModel2';
export const ENGINE = Object.freeze({
  /** 막대. 옆으로 누운 것도 봐요. */
  bars: Object.freeze({ ...ASK, formats: BARS }),
  /** 막대. 이미 가로로 세운 그림이라 누운 것은 안 봐요. */
  level: Object.freeze({ ...ASK, formats: BARS, tryRotate: false }),
  /** 네모. */
  squares: Object.freeze({ ...ASK, formats: SQUARES }),
  /** 네모. 검은 바탕에 흰 것도 봐요. */
  inverted: Object.freeze({ ...ASK, formats: SQUARES, tryInvert: true }),
});

/**
 * 연 엔진(prepareZXingModule의 답)을 부르는 함수: (밝기 그림, ENGINE의 이름) → fromEngine 꼴의 답들. 라이브러리의 readBarcodes는 색 그림만
 * 받아서 큰 사진을 색으로 부풀렸다가 도로 밝기로 바꿔요. 밝기 그림을 바로 주면 그 시간이 없어져요.
 */
export function engineOf(engine) {
  return ({ w, h, px }, what) => {
    const at = engine._malloc(w * h);
    if (!at) throw new Error('메모리가 모자라요');
    try {
      engine.HEAPU8.set(px, at);
      const got = engine.readBarcodesFromPixmap(at, w, h, ENGINE[what]);
      try {
        return Array.from({ length: got.size() }, (_, i) => fromEngine(got.get(i)));
      } finally {
        got.delete();
      }
    } finally {
      engine._free(at);
    }
  };
}

/** 엔진의 답 하나에서 쓰는 것만. quad는 바코드 제 방향으로 왼쪽 위 · 오른쪽 위 · 오른쪽 아래 · 왼쪽 아래예요. */
export function fromEngine({ text, format, position: p }) {
  return { raw: text, format, quad: [p.topLeft, p.topRight, p.bottomRight, p.bottomLeft].map(q => [q.x, q.y]) };
}

const NAMES = [
  [/^Code128$/, 'CODE_128'],
  [/^Code39/, 'CODE_39'],
  [/^(EAN13|UPCA|UPCE)$/, 'EAN_13'],
  [/^EAN8$/, 'EAN_8'],
  [/^ITF/, 'ITF'],
  [/^DataMatrix$/, 'DATA_MATRIX'],
  [/QRCode/, 'QR_CODE'],
  [/^Aztec/, 'AZTEC'],
  [/PDF417/, 'PDF417'],
];
/** 서버가 받는 원문의 길이(설계 3-6). 넘는 것은 폰 바코드가 아니라 긴 안내 QR이라 빼요(하나 때문에 모두 거절되지 않게). */
const RAW_MAX = 200;

/**
 * 엔진의 답을 core의 이름과 글로: { raw, format }. 쓸 수 없으면 null이에요.
 * UPC-A는 앞에 0을 붙인 13자리라 이름도 EAN_13이에요(엔진도 둘을 그렇게 하나로 봐요). 갤럭시 네모 바코드의 끝 검사 글자는 빈칸일 수
 * 있어서 앞뒤를 다듬지 않아요. 안 보이는 글자(줄바꿈 등)는 앱처럼 빼고, 빈칸뿐인 글은 버려요. 서버는 그런 글이 하나만 있어도 사진
 * 모두를 안 받아요.
 */
export function coreCode(text, engineFormat) {
  const format = NAMES.find(([name]) => name.test(engineFormat))?.[1];
  let raw = String(text ?? '').replace(/\p{Cc}/gu, '');
  if (format === 'EAN_13' && /^\d{12}$/.test(raw)) raw = `0${raw}`;
  return format && raw.trim() && [...raw].length <= RAW_MAX ? { raw, format } : null;
}

// ───────── 여러 번 읽힌 것 줄이기 ─────────

const boxOf = quad => {
  const xs = quad.map(p => p[0]);
  const ys = quad.map(p => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const areaOf = b => (b[2] - b[0]) * (b[3] - b[1]);
const middleIn = (p, q) => {
  const x = (p[0] + p[2]) / 2;
  const y = (p[1] + p[3]) / 2;
  return x >= q[0] && x <= q[2] && y >= q[1] && y <= q[3];
};

/** 두 네모가 같은 자리인지. core의 same_spot과 같은 규칙이에요: 겹치는 비율 0.3 이상이거나 한쪽 가운데가 다른 쪽 안. */
export function sameSpot(a, b) {
  const both = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const all = areaOf(a) + areaOf(b) - both;
  return (all > 0 && both / all >= 0.3) || middleIn(a, b) || middleIn(b, a);
}

/** 바코드 제 방향으로 본 자리: 가운데, 읽는 방향, 반 길이, 반 두께. */
function barOf([a, b, c, d]) {
  const left = [(a[0] + d[0]) / 2, (a[1] + d[1]) / 2];
  const right = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2];
  const long = Math.hypot(right[0] - left[0], right[1] - left[1]) || 1;
  return {
    x: (left[0] + right[0]) / 2,
    y: (left[1] + right[1]) / 2,
    ux: (right[0] - left[0]) / long,
    uy: (right[1] - left[1]) / long,
    half: long / 2,
    thick: Math.hypot(a[0] + b[0] - c[0] - d[0], a[1] + b[1] - c[1] - d[1]) / 4,
  };
}
/** p의 가운데가 q의 막대 위(두께 밖으로 slack까지)인지. */
const onBar = (p, q, slack) => {
  const dx = p.x - q.x;
  const dy = p.y - q.y;
  return Math.abs(dx * q.ux + dy * q.uy) <= q.half && Math.abs(dy * q.ux - dx * q.uy) <= q.thick + slack;
};

/** 네모 바코드는 스스로 틀린 곳을 고치고, 못 고치면 안 읽혀요. */
const TWO_D = ['DATA_MATRIX', 'QR_CODE', 'AZTEC', 'PDF417'];
const isProduct = code => code.format === 'EAN_13';
/** 상품 바코드는 높이가 길이의 3분의 1쯤이라, 맨 윗줄과 맨 아랫줄만 읽혀도 이만큼(반 길이의 몇 배) 떨어져 있어요. */
const TALL = 0.8;

/**
 * 한 바코드에서 여러 번 읽힌 같은 값을 하나로. 같은 값이라도 자리가 다르면 따로예요(같은 모델 상자들). 자리는 가장 넓게 읽힌 것, 방향(way)은 세워서
 * 읽은 것(level)을 따라요: 세우지 않고 읽은 것은 넓기는 해도 기울기를 몰라요. 나란히 쌓은 두 상자의 같은 상품 바코드가 하나로 이어져 읽히기도 해서,
 * 세워서 읽은 것 둘을 덮는 자리는 안 써요.
 */
function merge(reads) {
  const found = [];
  const wide = reads.map(r => ({ ...r, box: boxOf(r.quad), bar: barOf(r.quad) })).sort((p, q) => (q.level ?? 0) - (p.level ?? 0) || areaOf(q.box) - areaOf(p.box));
  const alike = (f, r) => f.raw === r.raw && f.format === r.format && (sameSpot(f.box, r.box) || (!TWO_D.includes(r.format) && onBar(r.bar, f.bar, f.bar.half * (isProduct(f) ? TALL : 0.5))));
  for (const r of wide) {
    const same = found.filter(f => alike(f, r));
    if (!same.length) found.push({ ...r, way: r.bar, all: [r] });
    else if (same.length === 1) {
      same[0].all.push(r);
      if (areaOf(r.box) > areaOf(same[0].box)) Object.assign(same[0], { quad: r.quad, box: r.box, bar: r.bar });
    }
  }
  return found;
}

/** 이보다 안 닮은 것은 글씨나 무늬가 바코드로 읽힌 헛것이에요(견주기의 like). */
const LIKE = 0.62;
/** 폰 번호는 짧아도 일곱 자예요. 더 짧은 값은 고른 줄무늬에서 우연히 나온 것이거나, 못 읽어도 되는 바코드예요. */
const NUMBER_MIN = 7;

/**
 * 읽은 것들({ raw, format, quad })을 바코드마다 하나로: { codes: [{ raw, format, bbox, axis }], unsure }. codes는 위에서 아래 차례예요.
 * check는 막대 바코드 값이 사진과 맞는지 답해요(matchesPhoto). 안 맞는 값은 버려요: 틀린 번호가 저절로 들어가는 것보다 한 번 더 찍는 편이
 * 나아요. 그래서 값을 하나도 못 준 바코드가 몇 개인지(unsure)도 꼭 같이 말해요. 말하지 않으면 한 대가 빠진 줄 몰라요.
 *
 * axis는 읽는 방향이에요: 시작 쪽 가운데에서 끝 쪽 가운데까지 [x0, y0, x1, y1]. 상자를 쌓아 두고 기울여 찍으면 감싼 네모(bbox)만으로는
 * 어느 상자의 상품 바코드인지 몰라요.
 */
export function settle(reads, w, h, check = () => ({ ok: true, like: 1 })) {
  const found = judged(reads, check);
  const codes = found.filter(f => f.ok);
  return { codes: codes.map(f => placed(f, w, h)).sort((p, q) => p.bbox[1] - q.bbox[1] || p.bbox[0] - q.bbox[0]), unsure: lostBars(found) };
}

/**
 * 엔진은 같은 값이 읽힌 줄들이 가까우면 한 바코드로 이어서 줘요. 같은 모델 상자를 위아래로 쌓으면 두 상자의 상품 바코드가 그렇게 이어져요. 길이에
 * 견줘 너무 높은 것은 가운데에도 같은 줄무늬가 있는지 보고, 없으면 맨 윗줄과 맨 아랫줄로 나눠요(나머지 줄은 다른 데서 읽은 것이 채워요).
 */
function unjoined(code, img) {
  const { half: long, thick } = barOf(code.quad);
  if (TWO_D.includes(code.format) || thick < 0.4 * long) return [code];
  const [a, b, c, d] = code.quad;
  const at = (p, q, t) => p.map((v, i) => v + (q[i] - v) * t);
  const row = s => {
    const [from, to] = [at(a, d, s), at(b, c, s)];
    const line = Array.from({ length: 128 }, (_, i) => bright(img, ...at(from, to, i / 127)));
    const mean = line.reduce((sum, v) => sum + v, 0) / 128;
    return line.map(v => v - mean);
  };
  const dot = (p, q) => p.reduce((sum, v, i) => sum + v * q[i], 0);
  const like = (p, q) => dot(p, q) / Math.sqrt(dot(p, p) * dot(q, q) || 1);
  const [top, low] = [row(0.03), row(0.97)];
  if ([0.25, 0.5, 0.75].every(s => Math.max(like(row(s), top), like(row(s), low)) > 0.5)) return [code];
  return [[a, b, b, a], [d, c, c, d]].map(quad => ({ ...code, quad }));
}

/** 바코드마다 하나로 줄이고 사진과 맞는지까지. 앞에서 이미 맞다고 본(check.known) 자리가 있으면 그것을 써요. 견주는 일이 가장 오래 걸려요. */
const judged = (reads, check) => merge(reads).map(({ all, ...f }) => {
  if (TWO_D.includes(f.format)) return { ...f, ok: true };
  const { quad, box, bar } = all.find(r => check.known?.(r)) ?? f;
  return { ...f, quad, box, bar, ...check({ ...f, quad }) };
});
/** 그중 맞는 것만. */
const sure = (reads, check) => judged(reads, check).filter(f => f.ok);

/**
 * 짝이 없는 바코드들: 상품 바코드(product)인데 둘레에 번호가 없거나, 번호인데 둘레에 상품 바코드가 없는 것. 번호가 여럿이면 하나만요. 폰 라벨에는
 * 둘이 늘 같이 있어서, 한쪽만 읽혔으면 다른 쪽도 그 근처에 있어요.
 */
function loneCodes(found) {
  const list = found.map(f => ({ ...f.way, product: isProduct(f), square: TWO_D.includes(f.format) }));
  // 네모는 작아서 반 길이의 열 배까지, 막대는 네 배까지가 한 라벨이에요.
  const close = (p, q) => Math.hypot(p.x - q.x, p.y - q.y) < Math.max(...[p, q].map(c => c.half * (c.square ? 10 : 4)));
  const lone = list.filter(p => !p.square && !list.some(q => p.product !== q.product && close(p, q)));
  return lone.filter((p, i) => p.product || !lone.slice(0, i).some(q => !q.product && close(p, q)));
}

/** 값을 하나도 못 준 막대 바코드의 수. 한 바코드에서 여러 값으로 읽힌 것은 하나예요. */
function lostBars(found) {
  let bars = []; // 바코드마다 거기서 읽힌 것들
  // 감싼 네모로는 기운 라벨의 위아래 바코드가 겹쳐 보여서, 막대 위인지로 봐요. 몇 줄로만 읽힌 것은 바코드의 위 끝에도 아래 끝에도 있어요.
  const same = (p, q) => {
    const slack = isProduct(p) && isProduct(q) ? TALL : 0.12;
    return onBar(p.bar, q.bar, slack * q.bar.half) || onBar(q.bar, p.bar, slack * p.bar.half);
  };
  for (const f of found.filter(f => !TWO_D.includes(f.format) && (f.ok || (f.like >= LIKE && f.raw.length >= NUMBER_MIN)))) {
    const [mine, others] = [true, false].map(on => bars.filter(bar => bar.some(g => same(f, g)) === on));
    bars = [...others, [f, ...mine.flat()]];
  }
  return bars.filter(bar => !bar.some(f => f.ok)).length;
}

/** 읽힌 자리를 사진 안의 정수로. */
function placed({ raw, format, box, way: { x, y, ux, uy, half } }, w, h) {
  // 한 줄로만 읽힌 바코드도 폭과 높이가 0이 아니게 한 픽셀은 줘요(받는 쪽이 넓이가 없는 네모를 잘못된 자리로 볼 수 있어요).
  const span = (from, to, max) => {
    const end = Math.min(max, Math.max(1, Math.round(to)));
    return [Math.min(end - 1, Math.max(0, Math.round(from))), end];
  };
  const inside = (v, max) => Math.min(max, Math.max(0, Math.round(v)));
  const [[x0, x1], [y0, y1]] = [span(box[0], box[2], w), span(box[1], box[3], h)];
  const axis = [-half, half].flatMap(k => [inside(x + k * ux, w), inside(y + k * uy, h)]);
  return { raw, format, bbox: [x0, y0, x1, y1], axis };
}

/** 서버가 사진 한 장에 받는 바코드 수(설계 3-6). */
const CODES_MAX = 200;
/** 사진 한 장의 답: { codes, unsure }. 서버가 받는 수를 넘으면 나머지를 몰래 빼지 않고 { why }로 나눠 찍으라고 해요. */
export const answerOf = (codes, unsure) => (codes.length > CODES_MAX ? { why: `바코드가 ${CODES_MAX}개를 넘어요. 상자를 나눠서 찍어 주세요` } : { codes, unsure });

// ───────── 읽힌 값을 사진과 견주기 ─────────
// 엔진은 가로줄 하나하나를 따로 읽어요. 사진이 작거나 흐리면 여러 줄이 똑같이 틀린 값으로 읽히기도 해요: 상품 바코드(EAN-13)는 막대가
// 번지면 8이 2로, 7이 1로 보이고, 번호 바코드(Code 128)는 틀린 값도 백에 하나는 검사 글자가 우연히 맞아요. 그래서 몇 줄이 읽혔는지는
// 안 믿고, 읽힌 값의 막대를 사진만큼 흐리게 그려 보고 사진과 견줘요. 폭은 모두 칸(가장 가는 막대의 폭)으로 세요.

/** 막대와 빈칸을 0칸부터 widths만큼씩 번갈아 놓을 때 막대들이 시작하고 끝나는 자리. 빈칸부터 놓으면 first가 1이에요. */
function edgesOf(widths, first = 0) {
  const out = [];
  let x = 0;
  widths.forEach((n, i) => {
    if (i % 2 === first) out.push(x, x + n);
    x += n;
  });
  return out;
}

/** 상품 바코드: 숫자마다 막대와 빈칸 넷의 폭. 왼쪽 숫자는 빈칸부터, 오른쪽 숫자는 막대부터 찍어요. */
const DIGITS = [[3, 2, 1, 1], [2, 2, 2, 1], [2, 1, 2, 2], [1, 4, 1, 1], [1, 1, 3, 2], [1, 2, 3, 1], [1, 1, 1, 4], [1, 3, 1, 2], [1, 2, 1, 3], [3, 1, 1, 2]];
/** 왼쪽에 올 수 있는 글자: 0 ~ 9와 그것을 거꾸로 찍은 0 ~ 9. */
const LEFT = [...DIGITS.map(d => edgesOf(d, 1)), ...DIGITS.map(d => edgesOf([...d].reverse(), 1))];
const RIGHT = DIGITS.map(d => edgesOf(d));
/** 첫 숫자는 막대가 따로 없고, 왼쪽 여섯 숫자 중 어느 것을 거꾸로(G) 찍었는지로 나타내요. */
const FIRST = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** 번호 바코드(Code 128)의 글자: 0 ~ 102와 시작 글자 A · B · C. 저마다 막대와 빈칸 여섯이에요. */
const MARKS = ('212222222122222221121223121322131222122213122312132212221213221312231212112232122132122231113222123122123221223211221132221231'
  + '213212223112312131311222321122321221312212322112322211212123212321232121111323131123131321112313132113132311211313231113231311'
  + '112133112331132131113123113321133121313121211331231131213113213311213131311123311321331121312113312311332111314111221411431111'
  + '111224111422121124121421141122141221112214112412122114122411142112142211241211221114413111241112134111111242121142121241114212'
  + '124112124211411212421112421211212141214121412121111143111341131141114113114311411113411311113141114131311141411131211412211214'
  + '211232').match(/.{6}/g).map(s => edgesOf([...s].map(Number)));
const STOP = edgesOf([2, 3, 3, 1, 1, 1, 2]);

/** Code 39의 글자. 저마다 막대와 빈칸 아홉이고 그중 굵은 것이 1이에요. 앞뒤에는 늘 *이 있어요. */
const CODE39 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%*';
const BOLD = [0x034, 0x121, 0x061, 0x160, 0x031, 0x130, 0x070, 0x025, 0x124, 0x064, 0x109, 0x049, 0x148, 0x019, 0x118, 0x058, 0x00d, 0x10c, 0x04c, 0x01c, 0x103, 0x043,
  0x142, 0x013, 0x112, 0x052, 0x007, 0x106, 0x046, 0x016, 0x181, 0x0c1, 0x1c0, 0x091, 0x190, 0x0d0, 0x085, 0x184, 0x0c4, 0x0a8, 0x0a2, 0x08a, 0x02a, 0x094];
/** 굵은 막대는 가는 막대의 두 배에서 세 배까지 기계마다 달라요. */
const BOLDS = [2, 2.5, 3].map(bold => ({ size: 6 + 3 * bold, letters: BOLD.map(bits => edgesOf(Array.from({ length: 9 }, (_, k) => ((bits >> (8 - k)) & 1 ? bold : 1)))) }));

// 값의 그림: { wide: 모두 몇 칸, cells: 글자마다 { at: 자리, size: 폭, letters: 올 수 있는 글자들, own: 그중 몇 번째인지 }, rest: 글자 밖의 막대들 }

const productShape = value => ({
  wide: 95,
  cells: Array.from(`${FIRST[value[0]]}RRRRRR`, (side, i) => ({
    at: (i < 6 ? 3 : 8) + 7 * i,
    size: 7,
    letters: side === 'R' ? RIGHT : LEFT,
    own: Number(value[i + 1]) + (side === 'G' ? 10 : 0),
    vague: '1278'.includes(value[i + 1]),
  })),
  rest: [0, 1, 2, 3, 46, 47, 48, 49, 92, 93, 94, 95],
});

/**
 * 글을 번호 바코드의 글자로 바꾸는 방법들. 숫자가 넷 이상 이어지면 두 자씩 묶어(C) 찍는 기계도, 그냥 찍는 기계도 있어요. 홀수 개면 첫
 * 자나 끝 자를 따로 찍어요. 그런 숫자가 네 군데 이상 든 글은 폰 바코드가 아니라 안 봐요.
 */
function waysOf(text) {
  const parts = text.split(/(\d{4,})/);
  if (!/^[ -~]+$/.test(text) || parts.length > 7) return [];
  let ways = [[]];
  parts.forEach((part, i) => {
    const cuts = [[[false, part]]];
    if (i % 2 && part.length % 2) cuts.unshift([[true, part.slice(0, -1)], [false, part.slice(-1)]], [[false, part[0]], [true, part.slice(1)]]);
    else if (i % 2) cuts.unshift([[true, part]]);
    if (part) ways = ways.flatMap(way => cuts.map(cut => [...way, ...cut]));
  });
  // 시작 글자는 B 104 · A 103 · C 105, 가운데에서 바꾸는 글자는 100 · 101 · 99예요.
  const all = [104, 103].flatMap(plain => ways.map(way => {
    const out = [];
    let set = 0;
    for (const [pairs, part] of way) {
      const next = pairs ? 105 : plain;
      if (next !== set) out.push(set ? 204 - next : next);
      set = next;
      for (const c of part.match(pairs ? /../g : /./g)) out.push(pairs ? Number(c) : c.charCodeAt(0) - 32);
    }
    out.push(out.reduce((sum, v, i) => sum + v * (i || 1), 0) % 103);
    return out;
  }));
  // 모두 숫자로만 묶인 글은 두 방법의 답이 같아요.
  return all.filter((p, i) => all.findIndex(q => `${q}` === `${p}`) === i);
}

const numberShape = marks => ({
  wide: 11 * marks.length + 13,
  cells: marks.map((own, i) => ({ at: 11 * i, size: 11, letters: MARKS, own })),
  rest: STOP.map(v => 11 * marks.length + v),
});

const code39Shape = (text, { size, letters }) => ({
  wide: (text.length + 2) * (size + 1) - 1,
  cells: Array.from(`*${text}*`, (c, i) => ({ at: i * (size + 1), size, letters, own: CODE39.indexOf(c) })),
  rest: [],
});

/** 이 값을 찍을 수 있는 그림들. 그 바코드로 찍을 수 없는 값이면 없어요. */
function shapesOf(raw, format) {
  if (format === 'EAN_13' && /^\d{13}$/.test(raw)) return [productShape(raw)];
  if (format === 'CODE_128') return waysOf(raw).map(numberShape);
  if (format === 'CODE_39' && /^[0-9A-Z. $/+%-]+$/.test(raw)) return BOLDS.map(bold => code39Shape(raw, bold));
  return [];
}

/** 막대들(시작과 끝이 번갈아 든 목록)이 x칸에서 얼마나 어두운지(0 ~ 1). 막대마다 gain칸 굵어지고 blur칸 흐려졌다고 봐요. */
function darkAt(bars, x, blur, gain) {
  let sum = 0;
  for (let i = 0; i < bars.length; i += 1) {
    const side = i % 2 ? -1 : 1;
    sum += side / (1 + Math.exp((1.7 * (bars[i] - x) - 0.85 * side * gain) / blur));
  }
  return sum;
}

/** 바코드를 가로질러 본 밝기: 왼쪽 끝의 5칸 앞부터 오른쪽 끝의 5칸 뒤까지, 한 칸에 여덟 점. rows는 네모의 높이 중 어디어디를 모아 볼지예요. */
function acrossOf(img, [a, b, c, d], rows, wide) {
  const mix = (p, q, t) => p + (q - p) * t;
  return Float32Array.from({ length: 8 * (wide + 10) + 2 }, (_, i) => {
    const t = (i / 8 - 5) / wide;
    let sum = 0;
    for (const s of rows) sum += bright(img, mix(mix(a[0], b[0], t), mix(d[0], c[0], t), s) - 0.5, mix(mix(a[1], b[1], t), mix(d[1], c[1], t), s) - 0.5);
    return sum / rows.length;
  });
}
/** acrossOf가 준 밝기에서 x칸의 밝기. */
function lightAt(line, x) {
  const p = Math.min(line.length - 2, Math.max(0, 8 * (x + 5)));
  const i = p | 0;
  return line[i] + (line[i + 1] - line[i]) * (p - i);
}

/**
 * 값의 막대를 그려서 사진과 견줘요: { fit, sure }. fit은 그림 전체가 사진과 닮은 정도(1이 가장 좋음), sure는 글자 하나가 다른 글자였다면
 * 사진과 몇 배나 더 어긋나는지예요(가장 헷갈리는 글자로). sure가 1보다 작으면 다른 글자가 사진과 더 맞아요. bow는 비스듬히 찍혀 밀린
 * 것을 어디까지 찾을지예요(BOWS). rough면 자리만 어림잡고 fit만 줘요.
 */
function compareTo(line, { wide, cells, rest }, bow, rough = false) {
  const bars = [...rest, ...cells.flatMap(c => c.letters[c.own].map(v => c.at + v))].sort((p, q) => p - q);

  // 먼저 그림을 사진에 맞춰요(자리 · 흐림 · 굵기). 상품 바코드의 1과 7, 2와 8은 막대가 굵어진 만큼 서로 바뀌어 보여서 빼고 맞춰요.
  // 넣고 맞추면 틀린 값도 '막대가 굵게 찍혀서 그래요' 하고 빠져나가요.
  const points = Float64Array.from({ length: 2 * wide + 1 }, (_, i) => i / 2).filter(x => !cells.some(c => c.vague && x > c.at && x < c.at + c.size));
  const near = Array.from(points, x => bars.filter((_, i) => bars[i - (i % 2)] < x + 4 && bars[i + 1 - (i % 2)] > x - 4));
  const draw = (blur, gain) => points.map((x, i) => darkAt(near[i], x, blur, gain));
  // 두 끝이 left · right칸 밀리고 비스듬히 찍혀 가운데가 bend칸 밀렸으면, x칸은 사진의 left + x × pace ÷ (1 + curve × x)칸에 있어요
  // (먼 쪽이 좁아 보이는 원근 그대로예요).
  const curveOf = ({ bend }) => (4 * bend) / wide / (wide - 2 * bend);
  const paceOf = place => (1 + (place.right - place.left) / wide) * (1 + curveOf(place) * wide);
  /**
   * 그린 어두움과 사진의 밝기를 직선으로 맞춰 가장 닮은 것을 best에 남겨요: 밝기 = white + slope × 어두움. 두 끝을 저마다 ends번, 가운데를 bends번까지
   * step칸씩 밀어 봐요. 점은 hop개마다 하나씩만 봐요. 늘어난 폭과 휜 정도가 같으면 점들의 자리도 같아서 한 번만 셈해요(수천 번 해 보는 일이라 여기가
   * 견주기 시간의 거의 다예요).
   */
  let best = { fit: -Infinity, place: { left: 0, right: 0, bend: 0 }, blur: 0.5, gain: 0 };
  const lay = (dark, look, step, ends, bends, hop = 1) => {
    const n = Math.ceil(points.length / hop);
    const [at, d] = [new Float64Array(n), new Float64Array(n)];
    let [sd, sdd] = [0, 0];
    for (let i = 0; i < n; i += 1) {
      d[i] = dark[i * hop];
      sd += d[i];
      sdd += d[i] * d[i];
    }
    const own = sdd - (sd * sd) / n;
    const from = best.place;
    const last = line.length - 2;
    for (let k = -bends; k <= bends; k += 1) {
      const bend = from.bend + k * step;
      for (let more = -2 * ends; more <= 2 * ends; more += 1) {
        const width = from.right - from.left + more * step;
        const curve = curveOf({ bend });
        const pace = paceOf({ left: 0, right: width, bend });
        for (let i = 0; i < n; i += 1) at[i] = 8 * ((points[i * hop] * pace) / (1 + curve * points[i * hop]) + 5);
        for (let i = Math.max(-ends, -ends - more); i <= Math.min(ends, ends - more); i += 1) {
          const left = from.left + i * step;
          let [sp, spp, spd] = [0, 0, 0];
          for (let j = 0; j < n; j += 1) {
            const x = at[j] + 8 * left;
            const p = x < 0 ? 0 : x > last ? last : x;
            const q = p | 0;
            const v = line[q] + (line[q + 1] - line[q]) * (p - q);
            sp += v;
            spp += v * v;
            spd += v * d[j];
          }
          const both = spd - (sp * sd) / n;
          const fit = -both / Math.sqrt(own * (spp - (sp * sp) / n) || 1);
          if (fit > best.fit) best = { ...best, ...look, fit, slope: both / own, white: (sp - (both / own) * sd) / n, place: { left, right: left + width, bend } };
        }
      }
    }
  };
  const shift = (step, ends, bends, hop) => lay(draw(best.blur, best.gain), {}, step, ends, bends, hop);
  // 비스듬히 찍혀 밀리는 폭은 가까울수록, 그리고 길이의 제곱만큼 커져요. 자리를 어림잡을 때는 점을 이백 개까지만 봐도 돼요.
  shift(0.5, 3, Math.min(65, Math.round(bow * (wide / 60) ** 2)), Math.ceil(points.length / 200));
  if (rough) return best;
  best.fit = -Infinity;
  shift(0.25, 1, 1);
  for (const blur of [0.25, 0.4, 0.55, 0.7, 0.9]) for (const gain of [-0.3, -0.15, 0, 0.15, 0.3]) lay(draw(blur, gain), { blur, gain }, 0, 0, 0);
  shift(0.125, 1, 1);

  // 글자마다 다른 글자로 바꿔 그려 봐요. 이웃 막대가 번져 들어오니까 양옆 막대 하나씩은 사진에서 먼저 빼요.
  const { place, blur, gain, slope, white } = best;
  const [pace, curve] = [paceOf(place), curveOf(place)];
  const drawn = new Map(); // 글자들을 이 사진만큼 흐리게 그린 것. 어느 자리든 같아서 한 번만 그려요.
  let least = Infinity;
  for (const { at: from, size, letters, own } of cells) {
    const steps = Array.from({ length: 2 * size + 3 }, (_, k) => k / 2 - 0.5);
    if (!drawn.has(letters)) drawn.set(letters, letters.map(edges => steps.map(x => slope * darkAt(edges, x, blur, gain))));
    const i = bars.indexOf(from + letters[own][0]);
    const beside = [...bars.slice(Math.max(0, i - 2), i), ...bars.slice(i + letters[own].length, i + letters[own].length + 2)];
    const seen = steps.map(v => from + v).map(x => lightAt(line, place.left + (x * pace) / (1 + curve * x)) - white - slope * darkAt(beside, x, blur, gain));
    const misses = drawn.get(letters).map(dark => seen.reduce((sum, v, k) => sum + (v - dark[k]) ** 2, 1));
    misses.forEach((miss, letter) => {
      if (letter !== own) least = Math.min(least, miss / misses[own]);
    });
  }
  return { fit: best.fit, sure: least };
}

/** 높이의 어디를 볼지: 골고루, 그리고 맨 위와 맨 아래, 가운데. 빛이 비치거나 가려진 곳이 있어도 한 군데만 맞으면 돼요. */
const ROWS = [[0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9], [0, 0.05, 0.1, 0.15, 0.2], [0.8, 0.85, 0.9, 0.95, 1], [0.4, 0.45, 0.5, 0.55, 0.6]];
/** 이보다 낮게(몇 줄로만) 읽힌 것은 나누지 않고 통째로만 봐요(픽셀). */
const LOW = 12;
/**
 * 맞는 값으로 볼 만큼. 지어낸 바코드로 재 보니 맞는 값은 거의 모두 2를 넘었고(절반은 10을 넘었고), 엔진이 틀리게 읽은 값은 가장 닮은 것도
 * 1.2가 안 됐어요. 그림 전체가 닮은 정도(fit)로는 안 걸러요: 그것만으로 걸리는 틀린 값은 없고, 드물게 맞는 값만 걸렸어요.
 */
const SURE = 1.5;

/**
 * 비스듬히 찍혀 가운데가 밀린 것을 어디까지 찾을지(길이가 60칸인 바코드에서 반 칸의 몇 배까지). 2는 20cm쯤 앞에서, 5는 한 뼘(11cm) 앞에서
 * 45도로 찍은 것까지예요. 그렇게 찍는 일은 드물고 넓게 찾으면 몇 배 느려서, 좁게 찾아 안 맞을 때만 넓혀요.
 */
const BOWS = [2, 5];

/**
 * 막대 바코드 값을 사진과 견줘요: { ok: 값이 맞는지, like: 그 자리가 이 바코드와 닮은 정도(1이 가장 좋음) }. even은 밝기를 편 사진, half는
 * 반으로 줄여서 편 사진이에요.
 */
export function matchesPhoto(even, half, { raw, format, quad: [a, b, c, d] }) {
  const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const tall = Math.hypot(d[0] - a[0], d[1] - a[1]);
  // 한 줄로만 읽힌 것은 위아래로 두 픽셀씩 더 봐요. 잡티 때문에 틀리게 읽힌 그 줄만 다시 보면 틀린 값이 맞아 보여요.
  const more = Math.max(0, 4 - tall) / 2 / long;
  const move = ([x, y], k) => [x + k * more * (a[1] - b[1]), y + k * more * (b[0] - a[0])];
  const quad = [move(a, -1), move(b, -1), move(c, 1), move(d, 1)];
  const small = quad.map(p => p.map(v => v / 2));
  const shapes = shapesOf(raw, format);
  const looks = BOWS.flatMap(bow => (tall < LOW ? ROWS.slice(0, 1) : ROWS).map(rows => [bow, rows]));
  let like = 0;
  const ok = looks.some(([bow, rows]) => {
    // 굵은 막대는 밝기를 펼 때 속이 하얘져서 반으로 줄인 그림과 견줘요.
    let got = shapes.map(shape => {
      const [img, at] = long / shape.wide > 3 ? [half, small] : [even, quad];
      return { shape, line: acrossOf(img, at, rows, shape.wide) };
    });
    // 숫자를 묶는 법마다 그림이 아주 달라서, 하나가 아주 잘 맞으면 훨씬 덜 닮은 나머지는 끝까지 맞춰 볼 것도 없어요.
    if (got.length > 1) {
      got = got.map(g => ({ ...g, rough: compareTo(g.line, g.shape, 0, true).fit }));
      const top = Math.max(...got.map(g => g.rough));
      if (top > 0.85) got = got.filter(g => g.rough > top - 0.3);
    }
    // 묶는 법이나 굵기가 다른 그림으로는 틀린 값도 맞아 보일 수 있어서, 사진과 가장 닮은 그림으로만 정해요.
    const best = got.map(g => compareTo(g.line, g.shape, bow)).reduce((p, q) => (q.fit > p.fit ? q : p), { fit: 0, sure: 0 });
    like = Math.max(like, best.fit);
    return best.sure > SURE;
  });
  return { ok, like };
}

// ───────── 사진 한 장 읽기 ─────────

/** 막대만 읽을 자리는 세로를 줄여요: 사진의 세 줄을 평균 내서 한 줄로. 가로로만 읽는 데는 그걸로 넉넉하고(잡티도 줄어요) 시간은 몇 분의 1이에요. */
const thin = (view, scale = 2) => ({ ...view, scale, tall: 1 / 3, rows: 3 });
/** 점이 자리 안에 있는지. */
const inView = ({ cx, cy, w, h, deg }, x, y) => {
  const [c, s] = [Math.cos(deg * RAD), Math.sin(deg * RAD)];
  return Math.abs((x - cx) * c + (y - cy) * s) <= w / 2 && Math.abs((y - cy) * c - (x - cx) * s) <= h / 2;
};
/**
 * 라벨을 세워 보는 [더 돌리는 도, 배율, 아래로 옮기는 픽셀]들. 막대가 굵으면(세 픽셀쯤) 안 키우는 쪽이, 가늘면 키우는 쪽이 흐린 막대를 더 잘 봐요.
 */
const LABEL_LOOKS = [[0, 1], [0, 2]];
/** 잰 기울기가 1 ~ 2도쯤 틀릴 수도 있고 많이 흐린 사진은 줄마다 읽히다 말다 해서, 바코드가 있는 라벨은 조금씩 돌리고 옮겨서도 봐요. */
const MORE_LOOKS = [[2, 3], [-2, 2], [1, 1], [-1, 1], [0, 1, 1], [0, 1, -1]];
/**
 * 2배로도 보는 라벨, 조금씩 돌려 가며 더 보는 라벨, 네모를 2배로 찾는 라벨의 넓이(픽셀)를 저마다 다 더한 한도. 작은 라벨부터 봐서, 천 무늬처럼
 * 아주 큰 자리는 한 번만 봐요.
 */
const LABELS_MAX = 4e6;
/**
 * 덜 읽힌 라벨들을 세워서 볼 자리들: [{ view, first, more }], 작은 것부터. strips는 사진에서 찾은 막대 줄들이고, views는 사진을 k분의 1로 줄인 그림의
 * 자리예요. 막대 줄이 하나도 없는 곳은 글씨뿐이라 안 봐요. 표가 찍힌 종이 위에서는 종이의 가로줄 때문에 라벨이 90도 돌아간 것으로 재지기도 해서, 막대
 * 줄이 더 많이 가리키는 쪽을 가로로 봐요.
 */
export function labelViews(views, strips, k) {
  const inside = view => strips.filter(b => inView(view, b.cx / k, b.cy / k));
  return views.map(view => ({ view, mine: inside(view) })).filter(({ mine }) => mine.length).sort((p, q) => p.view.w * p.view.h - q.view.w * q.view.h).map(({ view, mine }) => {
    const across = mine.reduce((sum, b) => sum + (apart(b.deg, view.deg, 180) > 45 ? b.w : -b.w), 0);
    const { cx, cy, w, h, deg } = across > 0 ? { ...view, w: view.h, h: view.w, deg: view.deg - 90 } : view;
    const [c, s] = [Math.cos(deg * RAD), Math.sin(deg * RAD)];
    const [first, more] = [LABEL_LOOKS, MORE_LOOKS].map(looks => looks.map(([turn, scale, down = 0]) => thin({ cx: cx - down * s, cy: cy + down * c, w, h, deg: deg + turn, turn }, scale)));
    return { view, first, more };
  });
}
/** 이만큼 한쪽으로만 서 있으면 글씨가 아니라 막대예요. */
const SURE_BAR = 0.8;
/** view 안에 막대가 뚜렷이 보이는데 못 읽은 줄이 있는지. view는 사진을 k분의 1로 줄인 그림의 자리예요. */
const hasUnread = (view, k, read, bars) => bars.some(b => b.clear > SURE_BAR && b.w > 3 * b.h && inView(view, b.cx / k, b.cy / k) && !read.some(f => onBar({ x: b.cx, y: b.cy }, f.way, b.h)));
/**
 * view 안에 번호가 없는 라벨이 있는지. 쌓은 상자는 라벨 여럿이 한 자리로 보여서, 하나가 읽혔다고 다 읽은 것이 아니에요. 그래서 길고 얇은 막대 줄마다 같은 라벨의
 * 번호가 읽혔는지도 봐요: 번호는 줄의 연장선에서 위아래로 줄 길이의 3분의 1쯤, 짧은 상품 바코드에서는 번호 길이의 3분의 1쯤 안에 있어요(다음 상자의 것은 더 멀어요).
 * numbers는 읽힌 번호들, bars는 사진에서 찾은 막대 줄들이에요.
 */
function lacksNumber(view, numbers, bars) {
  const beside = (b, f) => inView({ ...b, w: 5 * b.w, h: Math.max(0.7 * b.w, (TWO_D.includes(f.format) ? 12 : 1.4) * f.way.half) }, f.way.x, f.way.y);
  return !numbers.some(f => inView(view, f.way.x, f.way.y)) || bars.some(b => b.w > 3 * b.h && inView(view, b.cx, b.cy) && !numbers.some(f => beside(b, f)));
}
/** 바탕이 검은 라벨일 수 있는지: view 안에 고르게 찍은 점 가운데 까만 것이 흰 것의 5분의 1은 돼요. 흰 종이의 글씨와 표는 대개 그보다 적어요. */
function mayBeDark({ w, px }, view) {
  const [c, s] = [Math.cos(view.deg * RAD), Math.sin(view.deg * RAD)];
  let [dark, light] = [0, 0];
  for (let i = 0; i < 576; i += 1) {
    const [u, v] = [view.w * (((i % 24) + 0.5) / 24 - 0.5), view.h * ((Math.floor(i / 24) + 0.5) / 24 - 0.5)];
    const p = px[Math.round(view.cy + u * s + v * c) * w + Math.round(view.cx + u * c - v * s)];
    dark += p < 64;
    light += p > 192;
  }
  return 5 * dark >= light;
}
/** 다 읽은 라벨인지: 번호와 상품 바코드가 둘 다 읽혔고, 못 읽은 줄이 없어요. */
function isDone(view, k, read, bars) {
  const [products, numbers] = [true, false].map(want => read.some(f => isProduct(f) === want && inView(view, f.way.x / k, f.way.y / k)));
  return products && numbers && !hasUnread(view, k, read, bars);
}
/** 막대 줄 하나를 보는 자리. 시작과 끝 막대는 덩어리에서 빠졌을 수 있어서 양옆을 넉넉히 봐요. */
const stripView = ({ cx, cy, w, h, deg }) => thin({ cx, cy, w: w + 60, h: h + 6, deg });

/** 한쪽만 읽힌 라벨을 다시 보는 수(한 장에). 더 많으면 라벨이 아니라 바코드만 따로 붙은 종이예요. */
const AGAIN_MAX = 12;
/** 다시 볼 때의 [더 돌리는 도, 배율]들. 앞의 것에서 읽히면 뒤의 것은 안 봐요. 안 키우는 것(넓이가 4분의 1)을 키우고 돌리는 것보다 먼저 봐요. */
const AGAIN = [[0, 2], [0, 1], [2, 1], [-2, 1], [1, 2], [-1, 2], [0, 3]];
/** 다시 볼 네모의 넓이(픽셀) 한도. 가까이서 찍은 큰 바코드의 둘레는 이만큼으로 줄여서, 안 키우는 것만 봐요(막대가 이미 굵어요). */
const AGAIN_AREA = 4e6;
/** 볼 자리에서 사진 밖을 잘라 내요. 사진을 그 자리의 기울기로 감싼 네모보다 커지지 않아요. */
export function clipTo(view, { w, h }) {
  const [c, s] = [Math.cos(view.deg * RAD), Math.sin(view.deg * RAD)];
  const corners = [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => [(x - view.cx) * c + (y - view.cy) * s, (y - view.cy) * c - (x - view.cx) * s]);
  const [[u0, u1], [v0, v1]] = [view.w / 2, view.h / 2].map((half, i) => [Math.max(-half, Math.min(...corners.map(p => p[i]))), Math.min(half, Math.max(...corners.map(p => p[i])))]);
  const [u, v] = [(u0 + u1) / 2, (v0 + v1) / 2];
  return { ...view, cx: view.cx + u * c - v * s, cy: view.cy + u * s + v * c, w: u1 - u0, h: v1 - v0 };
}

/** 네모를 더 꼼꼼히 찾는 사진의 넓이(픽셀) 한도. 처음 통째로 볼 때 흰 네모까지 찾고, 번호가 없는 라벨은 흰 종이여도 2배로 봐요. */
const SMALL_AREA = 4e6;

/** 사진 한 장에서 바코드를 모두 읽어요: { codes, unsure }(settle의 답). decode는 엔진(engineOf의 답)이에요. */
export async function readLuma(img, decode) {
  const [whole, ...parts] = plainViews(img.w, img.h);
  const even = evenLight(img);
  const half = halfOf(img);
  const evenHalf = evenLight(half);
  const zoomed = parts[0]?.scale > 1;
  const checked = new Map();
  const keyOf = ({ raw, format, quad }) => `${format} ${quad} ${raw}`;
  /** matchesPhoto. 같은 것을 두 번 견주지 않아요. */
  const check = code => {
    const key = keyOf(code);
    if (!checked.has(key)) checked.set(key, matchesPhoto(even, evenHalf, code));
    return checked.get(key);
  };
  check.known = code => checked.get(keyOf(code))?.ok;
  const reads = [];
  /**
   * 그림 하나에서 자리들을 보고, 새로 읽은 것들을 줘요. crisp면 또렷하게 해서 봐요. 사진을 k분의 1로 줄인 그림이면 찾은 자리를 k배로 되돌려요. level은
   * 그 자리의 기울기를 얼마나 믿는지예요(merge).
   */
  const look = async (from, views, asks, { crisp = false, k = 1, level = 0 } = {}) => {
    const start = reads.length;
    for (const view of views) {
      const { img: part, back } = lift(from, view, crisp ? crispOf(view.scale) : 0);
      for (const what of asks) {
        for (const { raw, format, quad: [a, b, c, d] } of await decode(part, what)) {
          const code = coreCode(raw, format);
          // 솎은 그림의 한 줄은 사진의 여러 줄이라, 맨 아랫줄의 두께까지 넣어요.
          const more = view.rows > 1 ? 1 : 0;
          const quad = [a, b, [c[0], c[1] + more], [d[0], d[1] + more]].map(([x, y]) => back(x, y).map(v => v * k));
          // 바코드 여럿이 이어진 자리면 그 기울기가 바코드마다 조금씩 틀려요. 일부러 더 돌려 본 자리도 그만큼 덜 믿어요.
          const own = 1.5 * Math.hypot(b[0] - a[0], b[1] - a[1]) > view.w * view.scale;
          if (code) reads.push(...unjoined({ ...code, level: own ? level - Math.abs(view.turn ?? 0) / 10 : Math.min(level, 1.5), quad }, even));
        }
      }
    }
    return reads.slice(start);
  };

  const small = img.w * img.h <= SMALL_AREA;
  await look(img, [whole], ['bars', small ? 'inverted' : 'squares']);
  await look(even, parts.length ? parts : [whole], zoomed ? ['bars', 'inverted'] : ['bars'], { crisp: zoomed });
  await look(half, plainViews(half.w, half.h).slice(0, 1), ['inverted', 'bars'], { k: 2 });
  // 막대는 줄마다, 그리고 라벨마다 곧게 세워서도 봐요. 라벨 하나를 사진 가득 찍으면 막대가 굵어서 원래 크기로는 토막 나 보이고, 많이 흐린 사진은 줄여야
  // 막대가 보여요. 그래서 반으로, 또 반으로 줄인 그림에서도 막대 줄을 찾아요.
  const quarter = evenLight(halfOf(half));
  const strips = [];
  for (const [from, k] of [[even, 1], [evenHalf, 2], [quarter, 4]]) {
    const all = barsIn(from);
    const [found, more] = [false, true].map(again => all.filter(b => b.again === again));
    await look(from, found.map(stripView), ['level'], { crisp: true, k, level: k === 1 ? 3 : 2 });
    await look(from, more.map(stripView), ['level'], { crisp: true, k, level: 1.5 });
    strips.push(...found.map(({ cx, cy, w, h, deg, clear }) => ({ cx: cx * k, cy: cy * k, w: w * k, h: h * k, deg, clear, k })));
  }
  // 라벨을 통째로 세워 보는 것은 아직 덜 읽힌 라벨만이에요. 또렷한 사진은 여기서 거의 다 빠져요.
  const read = sure(reads, check);
  const bars = strips.filter(b => b.k === 1);
  let [twice, left] = [LABELS_MAX, LABELS_MAX];
  for (const [from, k] of [[even, 1], [evenHalf, 2]]) {
    const spots = tiltViews(from).filter(view => !isDone(view, k, read, bars));
    const labels = labelViews(spots, strips, k);
    for (const { view, first, more } of labels) {
      const how = { crisp: true, k, level: 1 };
      const area = view.w * view.h;
      twice -= area;
      const got = await look(from, twice >= 0 ? first : first.slice(0, 1), ['level'], how);
      // 하나도 안 읽히고 뚜렷한 막대 줄도 없으면 대개 글씨뿐이에요. 줄인 그림에서 더 봐서 읽히는 것은 거의 없어요.
      if (k > 1 || (!got.length && !hasUnread(view, k, read, bars))) continue;
      left -= area;
      if (left >= 0) await look(from, more, ['level'], how);
    }
    // 흐린 네모는 밝기를 펴고 또렷하게 해야 읽혀요. 번호가 없는 라벨은 2배로 봐요(짧은 변이 작은 사진은 이미 2배로 봤어요). 바탕이 검으면 흰 네모까지 찾고, 막대가
    // 너무 가늘어 막대 줄로 안 보이는 자리도 봐요: 막대까지 흰 줄인 검은 라벨은 네모뿐이고, 안 읽혀도 흐림으로 안 세어져요. 그다음 덜 읽힌 라벨이 있을 때만
    // 통째로 한 번 더 봐요. 큰 사진에 검은 라벨이 너무 많아 2배로 다 못 봤으면 거기서도 흰 네모를 찾아요.
    if (k > 1) continue;
    const numbers = sure(reads, check).filter(f => !isProduct(f));
    const dark = spots.filter(view => mayBeDark(even, view));
    const light = small ? labels.map(({ view }) => view).filter(view => !dark.includes(view)) : [];
    let room = LABELS_MAX;
    for (const view of zoomed ? [] : [...dark, ...light].filter(view => lacksNumber(view, numbers, bars)).sort((p, q) => p.w * p.h - q.w * q.h)) {
      room -= view.w * view.h;
      if (room >= 0) await look(even, [{ ...view, scale: 2 }], [dark.includes(view) ? 'inverted' : 'squares'], { crisp: true });
    }
    if (labels.length) await look(even, [whole], [!small && room < 0 ? 'inverted' : 'squares'], { crisp: true });
  }

  // 라벨은 보이는데 번호나 상품 바코드 가운데 한쪽만 읽혔으면, 읽힌 것이 누운 대로 그 둘레만 조금씩 달리 세워 한 번 더 봐요. 네모도 거기서는
  // 또렷하게 해서 다시 찾아요. 라벨마다 한 번씩 돌아가며 봐서, 넓이의 한도에 닿아도 한 번도 못 본 라벨이 없게 해요.
  const lone = loneCodes(sure(reads, check)).slice(0, AGAIN_MAX).map(({ half: long, x: cx, y: cy, ux, uy, product }) => {
    const view = clipTo({ cx, cy, w: 9 * long, h: 9 * long, deg: Math.atan2(uy, ux) / RAD }, img);
    const fit = Math.sqrt(AGAIN_AREA / (view.w * view.h));
    const turns = fit < 1 ? AGAIN.filter(([, scale]) => scale === 1).map(([turn]) => [turn, fit]) : AGAIN;
    const bars = turns.map(([turn, scale]) => ['level', thin({ ...view, deg: view.deg + turn, turn }, scale)]);
    return { product, looks: product ? [['squares', { ...view, scale: Math.min(2, fit) }], ...bars] : bars };
  });
  let room = ZOOM_MAX;
  for (let i = 0; i <= AGAIN.length; i += 1) {
    for (const one of lone.filter(one => !one.found && one.looks[i])) {
      const [what, view] = one.looks[i];
      room -= view.w * view.scale * view.h * (view.tall ?? view.scale);
      if (room < 0) break;
      const got = await look(even, [view], [what], { crisp: true, level: 1 });
      one.found = got.some(r => isProduct(r) !== one.product && (TWO_D.includes(r.format) || check(r).ok));
    }
  }
  return settle(reads, img.w, img.h, check);
}

// ───────── 못 여는 파일의 까닭 ─────────

/** 사진으로 안 열린 파일의 앞 바이트를 보고 까닭을 쉬운 말로. head가 null이면 파일 자체를 못 읽은 거예요. */
export function whyNotOpen(head) {
  if (!head) return '파일을 열 수 없어요. 옮기거나 지운 파일인지 보고 다시 골라 주세요';
  const text = String.fromCharCode(...head.subarray(0, 16));
  const brand = text.slice(4, 8) === 'ftyp' ? text.slice(8, 12) : '';
  if (!head.length) return '빈 파일이에요. 사진을 다시 저장해서 넣어 주세요';
  if (/^(hei|hev|mif1|msf1)/.test(brand)) {
    return '아이폰 사진 파일(HEIC)은 이 브라우저가 못 열어요. 카톡으로 받은 사진이나 화면을 캡처한 사진을 넣어 주세요';
  }
  if (text.startsWith('%PDF')) return 'PDF는 사진이 아니에요. 화면을 캡처해서 그림으로 넣어 주세요';
  if ((brand && !brand.startsWith('avi')) || text.startsWith('\x1aE\xdf\xa3') || /^RIFF....AVI /s.test(text)) return '동영상은 못 읽어요. 사진으로 찍어서 넣어 주세요';
  if (text.startsWith('PK\x03\x04') || text.startsWith('\xd0\xcf\x11\xe0')) return '사진이 아니라 문서 파일이에요. 내용을 복사해서 붙여 넣어 주세요';
  return '사진을 열 수 없어요. 깨졌거나 사진이 아닌 파일이에요. JPG나 PNG로 다시 저장해서 넣어 주세요';
}
