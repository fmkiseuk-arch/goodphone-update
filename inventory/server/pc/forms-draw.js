// 판매 ③ 서식지 그리기(약속 1-6). 위는 순수(fit·filterSpec·layout, node 시험), 아래는 DOM(drawPages·printNow).
// HTML 글을 넣지 않고 h와 el.style(CSSOM)로만 그려요. SVG는 createElementNS예요. 그림 주소는 /pc/forms/bg/<번호>만.
import { h, clear } from './dom.js';
import { cond, hitOf, textOf } from './forms-kit.js';

// PC 정적 검사는 주소 글자를 막아서, SVG 이름 공간은 나눠 적어 이어요.
const SVG_NS = ['http', '://www.w3.org/2000/svg'].join('');
const FONT = 'px "Malgun Gothic","Noto Sans KR",sans-serif';
const COLORS = { r: '#d00', g: '#2f9a58', m: '#777', w: '#fff' };
const FILLS = new Set(['#box', '#wh', '#gr', '#gm', '#ye', '#fc', '#ng', '#nk', '#nb']);
const PICTURE = new Set(['#ng', '#nk', '#nb']);
/** 서식지 인쇄 동안 <html>에 다는 표시(style.css의 @media print가 이것 아래에서만 걸려요). */
export const PRINTING = 'fp-printing';

/** 바탕 그림 주소(서버가 준 그림 번호). */
export const bgUrl = (id) => '/pc/forms/bg/' + encodeURIComponent(String(id));

/**
 * 칸보다 긴 글은 글씨를 줄여요. 줄바꿈 칸('w')·너비 20 아래 칸은 그대로.
 * dy = 줄인 만큼 내릴 양(줄 가운데를 지킴). measure(t, font) → 너비(px).
 */
export function fit(t, w, fs, b, measure) {
  const size = +fs || 13;
  if (b === 'w' || !(w >= 20)) return { fs: size, dy: 0 };
  const tw = measure(String(t), (b === 'b' ? '700 ' : '') + size + FONT);
  const lim = w - Math.max(3, w * 0.05);
  const z = tw > lim ? Math.max(size * 0.55, Math.floor(((size * lim) / tw) * 10) / 10) : size;
  return { fs: z, dy: z < size ? Math.round((size - z) * 0.65 * 10) / 10 : 0 };
}

const rgbOf = (s) => String(s).split(',').map((x) => +x / 255);

/**
 * 그림 칠 바꾸기 필터(#ng·#nk·#nb). col = '바탕>바꿀 색>글씨>바꿀 글씨'(뒤는 줄여도 돼요), 없으면 흰색으로.
 * 돌려주는 rgb는 R·G·B 표(101칸, 소수 셋째 자리 글)예요.
 */
export function filterSpec(k, col) {
  const cs = col == null ? '' : String(col);
  const id = 'f' + (k + cs).replace(/[^0-9a-z]/gi, '');
  const q = cs.includes('>') ? cs.split('>') : ['178,231,201', cs || '255,255,255'];
  const S = rgbOf(q[0]);
  const T = rgbOf(q[1]);
  const nk = k === '#nk';
  const white = [1, 1, 1];
  const Ks = nk ? white : rgbOf(q[2] || '27,80,50');
  const Kd = nk ? white : rgbOf(q[3] || '40,40,40');
  const ch = nk ? 1 : [1, 2, 0].reduce((a, i) => (Math.abs(S[i] - Ks[i]) > Math.abs(S[a] - Ks[a]) ? i : a), 1);
  const X = nk ? rgbOf(q[2] || '185,215,210')[1] : 0;
  const lo = nk ? S[1] + (X - S[1]) * 0.3 : Ks[ch];
  const hi = nk ? X : S[ch];
  const rgb = [0, 1, 2].map((i) => {
    const row = [];
    for (let s = 0; s <= 100; s++) {
      const x = s / 100;
      // 바탕과 글씨가 같은 색이면 나눌 수 없어서 문턱 하나로 나눠요.
      const f = hi === lo ? (x >= lo ? 1 : 0) : Math.max(0, Math.min(1, (x - lo) / (hi - lo)));
      row.push((nk ? T[i] + (1 - T[i]) * f : Kd[i] + (T[i] - Kd[i]) * f).toFixed(3));
    }
    return row;
  });
  return { id, ch, lo, hi, rgb };
}

/**
 * 장 하나의 배치. page = [그림 경로, 칸들, 장 설정?], form = {vals, c, n, card_info}.
 * opts = {bgs: {경로: 번호}, shift: {dx, dy}, measure, first}. 장 설정 if가 안 맞으면 null.
 */
export function layout(page, form, opts) {
  const o = opts || {};
  const vals = (form && form.vals) || {};
  const c = (form && form.c) || {};
  const n = (form && form.n) || {};
  const set = page[2] || null;
  if (set && set.if && !cond(set.if, vals, c, n, {})) return null;
  const dx = (o.shift && +o.shift.dx) || 0;
  const dy = (o.shift && +o.shift.dy) || 0;
  const bgs = o.bgs || {};
  const top = (set && +set.top) || 0;
  const bg = Object.prototype.hasOwnProperty.call(bgs, page[0]) ? { id: String(bgs[page[0]]), top } : null;
  const items = [];
  if (o.first && form && form.card_info) items.push({ t: 'card', text: String(form.card_info) });
  const its = page[1] || [];
  const hit = hitOf(its, vals, c, n);
  for (const it of its) {
    const [x0, y0, w, fs0, a, k, b, col] = it;
    const x = x0 + dx;
    const y = y0 + dy;
    if (k[0] === '#') {
      if (b && !cond(b, vals, c, n, hit)) continue;
      const kind = FILLS.has(k) ? k : '#wh';
      items.push({ t: 'fill', x, y, w, h: fs0, kind, col: col == null ? null : col, filter: PICTURE.has(kind) ? filterSpec(kind, col) : null });
      continue;
    }
    if (k[0] === '?') {
      if (cond(k.slice(1), vals, c, n, hit)) items.push({ t: 'check', x, y, w });
      continue;
    }
    const text = textOf(k, vals, c, n, hit);
    if (text == null) continue;
    const size = +fs0 || 13;
    const z = fit(text, w, size, b, o.measure).fs;
    items.push({
      t: 'text',
      x,
      y: z < size ? Math.round((y + (size - z) * 0.65) * 10) / 10 : y,
      w,
      fs: z,
      text,
      align: a === 'r' ? 'right' : a === 'c' ? 'center' : 'left',
      bold: b === 'b',
      wrap: b === 'w',
      pre: b !== 'w' && k[0] === '=',
      color: COLORS[col] || '#111',
    });
  }
  return { bg, items };
}

// ---------------- DOM ----------------

let canvasCtx = null;
function canvasMeasure(t, font) {
  if (!canvasCtx) canvasCtx = document.createElement('canvas').getContext('2d');
  canvasCtx.font = font;
  return canvasCtx.measureText(String(t)).width;
}

function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, v] of Object.entries(attrs || {})) el.setAttribute(key, String(v));
  return el;
}

function filterEl(spec) {
  const mx = [0, 1, 2].map(() => [0, 1, 2].map((j) => (j === spec.ch ? 1 : 0)).join(' ') + ' 0 0').join(' ') + ' 0 0 0 1 0';
  const f = svgEl('filter', { id: spec.id, 'color-interpolation-filters': 'sRGB' });
  f.appendChild(svgEl('feColorMatrix', { type: 'matrix', values: mx }));
  const tr = svgEl('feComponentTransfer');
  ['R', 'G', 'B'].forEach((ch, i) => tr.appendChild(svgEl('feFunc' + ch, { type: 'table', tableValues: spec.rgb[i].join(' ') })));
  f.appendChild(tr);
  return f;
}

function checkEl(it) {
  const box = h('span', { class: 'fp-chk', 'aria-hidden': 'true' });
  box.style.left = it.x + 'px';
  box.style.top = it.y + 'px';
  box.style.width = it.w + 'px';
  box.style.height = it.w + 'px';
  const svg = svgEl('svg', { viewBox: '0 0 20 20', width: it.w, height: it.w });
  svg.appendChild(svgEl('path', { d: 'M3 10.5l4.6 4.6L17.5 4.5', stroke: '#111', 'stroke-width': '2.6', fill: 'none', 'stroke-linecap': 'round' }));
  box.appendChild(svg);
  return box;
}

const FILL_CLASS = { '#box': 'bx', '#wh': 'wh', '#gr': 'gr', '#gm': 'gm', '#ye': 'ye', '#fc': 'fc', '#ng': 'ng', '#nk': 'ng', '#nb': 'ng' };

function fillEl(it, bg) {
  const el = h('div', { class: 'fp-fill fp-' + FILL_CLASS[it.kind] });
  el.style.left = it.x + 'px';
  el.style.top = it.y + 'px';
  el.style.width = it.w + 'px';
  el.style.height = it.h + 'px';
  if (it.kind === '#fc' && it.col) el.style.background = 'rgb(' + String(it.col).replace(/[^0-9,.\s]/g, '') + ')';
  if (it.filter) {
    if (bg) {
      el.style.backgroundImage = 'url("' + bgUrl(bg.id) + '")';
      el.style.backgroundSize = '960px auto';
      el.style.backgroundPosition = -it.x + 'px ' + (bg.top - it.y) + 'px';
    }
    el.style.filter = 'url(#' + it.filter.id + ')';
  }
  return el;
}

function textEl(it) {
  const el = h('div', { class: 'fp-t' }, it.text);
  el.style.left = it.x + 'px';
  el.style.top = it.y + 'px';
  el.style.width = it.w + 'px';
  el.style.fontSize = it.fs + 'px';
  el.style.textAlign = it.align;
  if (it.bold) el.style.fontWeight = '700';
  if (it.wrap) {
    el.style.whiteSpace = 'pre-wrap';
    el.style.wordBreak = 'keep-all';
  } else if (it.pre) {
    el.style.whiteSpace = 'pre';
  }
  if (it.color !== '#111') el.style.color = it.color;
  return el;
}

/**
 * 고른 서식들을 root(인쇄 층)에 그려요. opts = {bgs, checks: {'<서식>/<장>': {dx, dy}}, measure}.
 * root를 비우고 SVG 필터 묶음 하나 + 장마다 div.fp-page. → {pages: 그린 장 수, bgs: 바탕 그림 수}
 */
export function drawPages(root, kit, keys, form, opts) {
  const o = opts || {};
  const measure = o.measure || canvasMeasure;
  clear(root);
  const defs = svgEl('svg', { class: 'fp-defs', width: 0, height: 0, 'aria-hidden': 'true' });
  root.appendChild(defs);
  const made = new Set();
  let pages = 0;
  let bgs = 0;
  for (const key of keys || []) {
    const doc = kit && kit.docs && kit.docs[key];
    if (!doc) continue;
    (doc.p || []).forEach((page, i) => {
      const shift = (o.checks && o.checks[key + '/' + i]) || null;
      const lay = layout(page, form, { bgs: o.bgs, shift, measure, first: pages === 0 });
      if (!lay) return;
      pages += 1;
      const pg = h('div', { class: 'fp-page', 'data-doc': key, 'data-page': String(i) });
      if (lay.bg) {
        const img = h('img', { class: 'fp-bg', alt: '', src: bgUrl(lay.bg.id) });
        if (lay.bg.top) img.style.top = lay.bg.top + 'px';
        pg.appendChild(img);
        bgs += 1;
      }
      for (const it of lay.items) {
        if (it.t === 'card') pg.appendChild(h('div', { class: 'fp-card' }, it.text));
        else if (it.t === 'check') pg.appendChild(checkEl(it));
        else if (it.t === 'fill') {
          if (it.filter && !made.has(it.filter.id)) {
            made.add(it.filter.id);
            defs.appendChild(filterEl(it.filter));
          }
          pg.appendChild(fillEl(it, lay.bg));
        } else pg.appendChild(textEl(it));
      }
      root.appendChild(pg);
    });
  }
  return { pages, bgs };
}

function imgDone(img, ms) {
  if (img.complete) return Promise.resolve(img.naturalWidth > 0);
  return new Promise((resolve) => {
    const to = setTimeout(() => finish(false), ms);
    function finish(ok) {
      clearTimeout(to);
      img.removeEventListener('load', onLoad);
      img.removeEventListener('error', onErr);
      resolve(ok);
    }
    function onLoad() {
      finish(img.naturalWidth > 0);
    }
    function onErr() {
      finish(false);
    }
    img.addEventListener('load', onLoad);
    img.addEventListener('error', onErr);
  });
}

/**
 * 바탕 그림이 다 열리길 15초까지(견적서·안내장 그림은 5초까지) 기다린 뒤 인쇄해요. 못 연 바탕 그림이 있으면 ask(못 연 수)가 참일 때만.
 * alive()가 거짓이면(기다리거나 묻는 사이 로그아웃으로 인쇄 창이 치워짐) 인쇄하지 않아요: 로그인 화면 위에 앞 사람 인쇄가 뜨지 않게
 * (4차 점검 B8-floor-1). → 'printed' | 'cancelled'
 */
export async function printNow(root, ask, waitMs = 15000, alive = () => true) {
  const imgs = Array.from(root.querySelectorAll('img.fp-bg'));
  // 견적서·안내장 그림(단말·카드·QR)은 5초까지만 기다리고, 못 열어도 묻지 않아요(그림 없이 나가요, 판매 ③-2 설계 5-5).
  const eps = Array.from(root.querySelectorAll('img.ep-img'));
  const [oks] = await Promise.all([
    Promise.all(imgs.map((im) => imgDone(im, waitMs))),
    Promise.all(eps.map((im) => imgDone(im, Math.min(waitMs, 5000)))),
  ]);
  if (!alive()) return 'cancelled';
  const miss = oks.filter((x) => !x).length;
  if (miss > 0 && !(await ask(miss))) return 'cancelled';
  if (!alive()) return 'cancelled';
  document.documentElement.classList.add(PRINTING);
  window.print();
  return 'printed';
}
