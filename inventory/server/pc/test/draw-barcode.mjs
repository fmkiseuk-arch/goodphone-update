// 시험용 그림: 바코드(Code 128 · Code 39 · EAN-13/UPC-A · Data Matrix)를 픽셀로 직접 그려요. 값은 모두 지어낸 것이에요.
// 사진(진짜 라벨)은 저장소에 넣지 않으려고 만들었어요. 단위 시험과 브라우저 확인(pc/e2e/barcode.e2e.cjs)이 같이 써요.

// ───────── 막대 바코드의 무늬(1 = 검정) ─────────

const C128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 '
  + '223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 '
  + '132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 '
  + '312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 '
  + '241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 '
  + '411311 113141 114131 311141 411131 211412 211214 211232 2331112').split(' ');

const run = (widths, first = 1) => [...widths].map((w, i) => String((i + first) % 2).repeat(Number(w))).join('');

/** Code 128의 글자 번호들(시작 글자부터) → 0·1 글. 검사 글자와 끝 막대는 여기서 붙여요. */
export const code128Of = marks => [...marks, marks.reduce((n, v, i) => n + v * (i || 1), 0) % 103, 106].map(v => run(C128[v])).join('');

/** Code 128(B로 시작하고 숫자 여섯 자 넘게 이어지면 C로) → 0·1 글. */
export function code128(text) {
  const out = [];
  let set = null;
  const to = next => { if (set !== next) out.push(set === null ? { B: 104, C: 105 }[next] : { B: 100, C: 99 }[next]); set = next; };
  for (let i = 0; i < text.length;) {
    const digits = /^\d*/.exec(text.slice(i))[0].length;
    if (digits >= (set === 'C' ? 2 : 6) && (set === 'C' || digits % 2 === 0)) {
      to('C');
      out.push(Number(text.slice(i, i + 2)));
      i += 2;
    } else {
      to('B');
      out.push(text.charCodeAt(i) - 32);
      i += 1;
    }
  }
  return code128Of(out);
}

const C39 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%*';
/** 글자마다 막대와 빈칸 아홉 가운데 굵은 것이 1. */
const C39_BOLD = '034 121 061 160 031 130 070 025 124 064 109 049 148 019 118 058 00D 10C 04C 01C 103 043 142 013 112 052 007 106 046 016 181 0C1 1C0 091 190 0D0 085 184 0C4 0A8 0A2 08A 02A 094'
  .split(' ').map(v => parseInt(v, 16));

/** Code 39 → 0·1 글. 가는 막대는 thin칸, 굵은 막대는 bold칸이에요. */
export const code39 = (text, thin = 1, bold = 3) => [...`*${text}*`]
  .map(c => run(Array.from({ length: 9 }, (_, i) => ((C39_BOLD[C39.indexOf(c)] >> (8 - i)) & 1 ? bold : thin)))).join('0'.repeat(thin));

const EAN_L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const EAN_FIRST = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
const flip = s => s.replace(/[01]/g, b => (b === '1' ? '0' : '1'));
const back = s => [...s].reverse().join('');

/** EAN-13(13자리) → 0·1 글. 앞자리가 0이면 UPC-A와 같은 그림이에요. */
export function ean13(digits) {
  const d = [...digits].map(Number);
  const left = d.slice(1, 7).map((n, i) => (EAN_FIRST[d[0]][i] === 'L' ? EAN_L[n] : back(flip(EAN_L[n])))).join('');
  return `101${left}01010${d.slice(7).map(n => flip(EAN_L[n])).join('')}101`;
}

// ───────── Data Matrix(ECC 200, 네모 한 칸짜리 10×10 ~ 26×26) ─────────

const DM_SIZE = [[10, 3, 5], [12, 5, 7], [14, 8, 10], [16, 12, 12], [18, 18, 14], [20, 22, 18], [22, 30, 20], [24, 36, 24], [26, 44, 28]];
const EXP = [];
const LOG = [];
for (let i = 0, x = 1; i < 255; i += 1) {
  EXP[i] = x;
  LOG[x] = i;
  x *= 2;
  if (x > 255) x ^= 301;
}
const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

/** Data Matrix → 줄마다 0·1 글의 목록(위에서 아래로, 빈 테두리 없이). */
export function dataMatrix(text) {
  const words = [];
  for (let i = 0; i < text.length;) {
    if (/^\d\d/.test(text.slice(i))) {
      words.push(130 + Number(text.slice(i, i + 2)));
      i += 2;
    } else {
      words.push(text.charCodeAt(i) + 1);
      i += 1;
    }
  }
  const [size, data, ecc] = DM_SIZE.find(s => s[1] >= words.length);
  for (let first = true; words.length < data; first = false) {
    const v = 129 + ((149 * (words.length + 1)) % 253) + 1;
    words.push(first ? 129 : v > 254 ? v - 254 : v);
  }
  let gen = [1];
  for (let i = 1; i <= ecc; i += 1) {
    const next = [...gen, 0];
    gen.forEach((g, k) => { next[k + 1] ^= mul(g, EXP[i]); });
    gen = next;
  }
  const rest = Array(ecc).fill(0);
  for (const w of words) {
    const f = w ^ rest.shift();
    rest.push(0);
    for (let k = 0; k < ecc; k += 1) rest[k] ^= mul(gen[k + 1], f);
  }
  const all = [...words, ...rest];
  const n = size - 2;
  const grid = Array.from({ length: n }, () => Array(n).fill(null));
  const put = (r, c, word, bit) => {
    if (r < 0) { r += n; c += 4 - ((n + 4) % 8); }
    if (c < 0) { c += n; r += 4 - ((n + 4) % 8); }
    grid[r][c] = (all[word] >> (8 - bit)) & 1;
  };
  const shape = (word, spots) => spots.forEach(([r, c], i) => put(r, c, word, i + 1));
  let word = 0;
  let r = 4;
  let c = 0;
  const utah = () => { shape(word, [[r - 2, c - 2], [r - 2, c - 1], [r - 1, c - 2], [r - 1, c - 1], [r - 1, c], [r, c - 2], [r, c - 1], [r, c]]); word += 1; };
  do {
    if (r === n && c === 0) { shape(word, [[n - 1, 0], [n - 1, 1], [n - 1, 2], [0, n - 2], [0, n - 1], [1, n - 1], [2, n - 1], [3, n - 1]]); word += 1; }
    if (r === n - 2 && c === 0 && n % 4) { shape(word, [[n - 3, 0], [n - 2, 0], [n - 1, 0], [0, n - 4], [0, n - 3], [0, n - 2], [0, n - 1], [1, n - 1]]); word += 1; }
    if (r === n - 2 && c === 0 && n % 8 === 4) { shape(word, [[n - 3, 0], [n - 2, 0], [n - 1, 0], [0, n - 2], [0, n - 1], [1, n - 1], [2, n - 1], [3, n - 1]]); word += 1; }
    if (r === n + 4 && c === 2 && !(n % 8)) { shape(word, [[n - 1, 0], [n - 1, n - 1], [0, n - 3], [0, n - 2], [0, n - 1], [1, n - 3], [1, n - 2], [1, n - 1]]); word += 1; }
    do { if (r < n && c >= 0 && grid[r][c] === null) utah(); r -= 2; c += 2; } while (r >= 0 && c < n);
    r += 1; c += 3;
    do { if (r >= 0 && c < n && grid[r][c] === null) utah(); r += 2; c -= 2; } while (r < n && c >= 0);
    r += 3; c += 1;
  } while (r < n || c < n);
  if (grid[n - 1][n - 1] === null) { grid[n - 1][n - 1] = 1; grid[n - 2][n - 2] = 1; grid[n - 1][n - 2] = 0; grid[n - 2][n - 1] = 0; }
  const top = Array.from({ length: size }, (_, i) => (i % 2 ? '0' : '1')).join('');
  const rows = grid.map((line, i) => `1${line.map(v => v ?? 0).join('')}${i % 2 ? '0' : '1'}`);
  return [top, ...rows, '1'.repeat(size)];
}

// ───────── 종이(밝기 그림)와 라벨 ─────────

/** 라벨 하나: 폭·높이(칸)와 네모들 [x0, y0, x1, y1, 밝기(없으면 ink)](칸). 칸 = 가장 가는 줄 하나예요. */
export function label(w, h) {
  const boxes = [];
  const marks = [];
  const one = {
    w,
    h,
    boxes,
    marks,
    ink: 20,
    ground: 245,
    /** 막대 바코드: 왼쪽 위 (x, y), 줄 하나의 폭 unit, 높이 tall. */
    bars(raw, bits, x, y, tall, unit = 1) {
      for (const m of bits.matchAll(/1+/g)) boxes.push([x + m.index * unit, y, x + (m.index + m[0].length) * unit, y + tall]);
      marks.push({ raw, box: [x, y, x + bits.length * unit, y + tall] });
      return one;
    },
    /** 네모 바코드: 왼쪽 위 (x, y), 한 칸의 폭 unit. */
    matrix(raw, rows, x, y, unit = 1) {
      rows.forEach((row, r) => {
        for (const m of row.matchAll(/1+/g)) boxes.push([x + m.index * unit, y + r * unit, x + (m.index + m[0].length) * unit, y + (r + 1) * unit]);
      });
      marks.push({ raw, box: [x, y, x + rows[0].length * unit, y + rows.length * unit] });
      return one;
    },
    /** 글씨 흉내(막대 바코드를 헷갈리게 하는 잔무늬): 폭 wide, 높이 tall의 한 줄. */
    words(x, y, wide, tall, seed = 7, shade = undefined) {
      let at = x;
      let s = seed;
      while (at < x + wide) {
        s = (s * 1103515245 + 12345) % 2147483648;
        const w1 = tall * (0.12 + (s % 100) / 700);
        boxes.push([at, y + (s % 3 ? 0 : tall * 0.4), at + w1, y + tall, shade]);
        if (s % 2) boxes.push([at, y + tall * 0.45, at + tall * 0.5, y + tall * 0.58, shade]);
        at += tall * (0.35 + (s % 7) / 20);
      }
      return one;
    },
  };
  return one;
}

/**
 * 실제 상자 라벨에서 잰 자리(core `tests/same_label.rs`와 같은 수)대로 그린 라벨. bars: [원문, 무늬, 자리 [x0, y0, x1, y1]], 첫 바코드의 가는
 * 줄 하나가 한 칸이에요. 서버가 같은 라벨의 상품 바코드를 자리로 알아봐서(core `label.rs`의 칸) 자리를 지어내면 안 돼요.
 */
function measured(...bars) {
  const size = ([, bits, at]) => (at[2] - at[0]) / bits.length;
  const px = size(bars[0]);
  const edge = i => Math[i < 2 ? 'min' : 'max'](...bars.map(([, , at]) => at[i]));
  const one = label((edge(2) - edge(0)) / px + 28, (edge(3) - edge(1)) / px + 28);
  for (const bar of bars) {
    const [raw, bits, at] = bar;
    const [x, y] = [(at[0] - edge(0)) / px + 14, (at[1] - edge(1)) / px + 14];
    if (Array.isArray(bits)) one.matrix(raw, bits, x, y, size(bar) / px);
    else one.bars(raw, bits, x, y, (at[3] - at[1]) / px, size(bar) / px);
  }
  return one;
}

/** 아이폰 상자 라벨: 일련번호 · EID · IMEI 둘 · 상품 바코드(UPC-A). */
export const iphoneBox = (serial, upc) => measured(
  [serial, code128(serial), [237, 1210, 565, 1231]],
  ['89049032000000000000000000000012', code128('89049032000000000000000000000012'), [243, 1127, 808, 1162]],
  ['490154203237518', code128('490154203237518'), [233, 1275, 611, 1306]],
  ['352593000000024', code128('352593000000024'), [870, 1209, 1247, 1237]],
  [upc, ean13(upc), [871, 1137, 1169, 1165]],
);

/** 갤럭시 상자 라벨: 번호 줄 바코드 둘(같은 값) · 네모 코드 · 상품 바코드. */
export const galaxyBox = (line, square, ean) => measured(
  [line, code128(line), [306, 2298, 1980, 2400]],
  [line, code128(line), [306, 2468, 1980, 2568]],
  [square, dataMatrix(square), [2466, 2342, 2649, 2522]],
  [ean, ean13(ean), [1783, 1888, 2671, 1994]],
);

/** 라벨의 그 바코드를 가려요(손가락 · 스티커). */
export function cover(one, raw) {
  one.boxes.push(...one.marks.filter(m => m.raw === raw).map(m => m.box));
  return one;
}

/** 빈 종이(밝기 그림): {w, h, px}. 한 픽셀에 밝기 한 바이트예요. */
export function paper(w, h, shade = 200) {
  return { w, h, px: new Uint8Array(w * h).fill(shade) };
}

/**
 * 검은 상자 라벨 흉내: 어두운 바탕에 흰 글씨, 바코드 셋은 저마다 흰 칸 안의 검은 막대예요. 흰 칸은 바코드보다 양옆으로 quiet칸씩
 * 넓어요(규격은 10칸). 번호 줄 바코드는 진짜 갤럭시 라벨처럼 길고 얇아요.
 */
export function darkLabel({ line, matrix, product }, quiet = 10) {
  const one = label(280, 104);
  const white = 225;
  const space = (x, y, w, h) => one.boxes.push([x - quiet, y - 0.4 * quiet, x + w + quiet, y + h + 0.4 * quiet, white]);
  one.ground = 26;
  one.words(17, 10, 75, 7, 3, white).words(17, 27, 67, 6, 9, white).words(17, 86, 100, 5, 4, white);
  const [bits, rows] = [code128(line), dataMatrix(matrix)];
  space(141, 15, 95 * 0.93, 11);
  space(20, 67, bits.length, 7.5);
  space(236, 65, 1.3 * rows.length, 1.3 * rows.length);
  return one.bars(product, ean13(product), 141, 15, 11, 0.93).bars(line, bits, 20, 67, 7.5).matrix(matrix, rows, 236, 65, 1.3);
}

/** 거래명세서나 운송장처럼 표와 글씨가 빽빽하게 찍힌 종이. */
export function table(w, h) {
  const one = label(w, h);
  one.ink = 30;
  one.ground = 236;
  for (let y = 0; y < h; y += 50) {
    one.boxes.push([0, y, w, y + 2]);
    for (let x = 0; x < w; x += 190) one.words(x + 10, y + 14, 140, 24, 1 + ((x * 7 + y * 3) % 997));
  }
  for (let x = 0; x < w; x += 190) one.boxes.push([x, 0, x + 2, h]);
  return one;
}

/**
 * 라벨을 종이에 붙여요: 라벨 가운데가 (cx, cy), 줄 하나가 unit 픽셀, 시계 방향으로 deg도. 라벨을 옆으로 tilt도 돌려 놓고 far칸 떨어진
 * 곳에서 찍은 것처럼(먼 쪽이 좁게) 그릴 수도 있어요.
 * 한 픽셀을 n×n으로 나눠 평균을 내서(카메라처럼) 가는 줄이 픽셀 사이에 걸치면 회색이 돼요. 그려진 바코드의 자리(raw, quad, box)를 돌려줘요.
 */
export function paste(img, one, { cx, cy, unit = 2, deg = 0, tilt = 0, far = 1000, n = 4, ink = one.ink, ground = one.ground }) {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const flat = Math.cos((tilt * Math.PI) / 180);
  const away = Math.sin((tilt * Math.PI) / 180) / far;
  const at = (u, v) => {
    const size = unit / (1 + (u - one.w / 2) * away);
    const [p, q] = [(u - one.w / 2) * flat * size, (v - one.h / 2) * size];
    return [cx + p * cos - q * sin, cy + p * sin + q * cos];
  };
  // 라벨을 줄 하나 = fine 칸으로 잘게 그려 두고 거기서 표본을 떠요.
  const fine = Math.max(4, Math.ceil(unit * 2));
  const fw = Math.ceil(one.w * fine);
  const fh = Math.ceil(one.h * fine);
  const sheet = new Uint8Array(fw * fh).fill(ground);
  for (const [x0, y0, x1, y1, shade = ink] of one.boxes) {
    const a = Math.max(0, Math.round(x0 * fine));
    const b = Math.min(fw, Math.round(x1 * fine));
    for (let y = Math.max(0, Math.round(y0 * fine)); y < Math.min(fh, Math.round(y1 * fine)); y += 1) sheet.fill(shade, y * fw + a, y * fw + b);
  }
  const corners = [at(0, 0), at(one.w, 0), at(one.w, one.h), at(0, one.h)];
  const xs = corners.map(p => p[0]);
  const ys = corners.map(p => p[1]);
  const step = 1 / n;
  for (let y = Math.max(0, Math.floor(Math.min(...ys))); y < Math.min(img.h, Math.ceil(Math.max(...ys))); y += 1) {
    for (let x = Math.max(0, Math.floor(Math.min(...xs))); x < Math.min(img.w, Math.ceil(Math.max(...xs))); x += 1) {
      let sum = 0;
      let hit = 0;
      for (let i = 0; i < n; i += 1) {
        for (let k = 0; k < n; k += 1) {
          const dx = (x + (k + 0.5) * step - cx) / unit;
          const dy = (y + (i + 0.5) * step - cy) / unit;
          const p = (dx * cos + dy * sin) / (flat - (dx * cos + dy * sin) * away);
          const u = (p + one.w / 2) * fine;
          const v = ((dy * cos - dx * sin) * (1 + p * away) + one.h / 2) * fine;
          if (u >= 0 && v >= 0 && u < fw && v < fh) {
            sum += sheet[Math.floor(v) * fw + Math.floor(u)];
            hit += 1;
          }
        }
      }
      if (hit) img.px[y * img.w + x] = Math.round((sum + (n * n - hit) * img.px[y * img.w + x]) / (n * n));
    }
  }
  return one.marks.map(m => {
    const [x0, y0, x1, y1] = m.box;
    const quad = [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)];
    const qx = quad.map(p => p[0]);
    const qy = quad.map(p => p[1]);
    return { raw: m.raw, quad, box: [Math.min(...qx), Math.min(...qy), Math.max(...qx), Math.max(...qy)] };
  });
}

/** 흐리게(가우스, 표준편차 sigma 픽셀): 초점이 안 맞은 사진 흉내. */
export function blur(img, sigma) {
  if (!(sigma > 0)) return img;
  const r = Math.max(1, Math.ceil(sigma * 3));
  const k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
  const total = k.reduce((a, b) => a + b, 0);
  const pass = (src, w, h, dx, dy) => {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        let s = 0;
        for (let i = -r; i <= r; i += 1) {
          const xx = Math.min(w - 1, Math.max(0, x + i * dx));
          const yy = Math.min(h - 1, Math.max(0, y + i * dy));
          s += src[yy * w + xx] * k[i + r];
        }
        out[y * w + x] = s / total;
      }
    }
    return out;
  };
  const out = pass(pass(img.px, img.w, img.h, 1, 0), img.w, img.h, 0, 1);
  return { w: img.w, h: img.h, px: Uint8Array.from(out, v => Math.round(v)) };
}

/** 잡티(±amount)와 왼쪽이 어두운 조명(shade 0~1). 씨앗이 같으면 늘 같은 그림이에요. */
export function noise(img, amount, shade = 0, seed = 1) {
  let s = seed >>> 0 || 1;
  const px = new Uint8Array(img.px.length);
  for (let i = 0; i < px.length; i += 1) {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    const light = 1 - shade * (1 - (i % img.w) / img.w);
    px[i] = Math.max(0, Math.min(255, Math.round(img.px[i] * light + ((s % 2001) / 1000 - 1) * amount)));
  }
  return { w: img.w, h: img.h, px };
}
