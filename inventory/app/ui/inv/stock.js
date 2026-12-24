// 모델 찾기(설계 9장): 모델명·펫네임·색상·용량 조각으로 찾아 위치마다 재고(+확인 대기)·고객분출·이동중을 보여요.
// 글자 수 검사와 줄 글은 Rust(stock_query·stock_lines)가 해요. 입고가는 없어요.
import { call } from './api.js';
import { $, fill, h, say, show } from './dom.js';

/** 찾은 차례: 마지막에 찾은 말의 답만 그려요. 늦게 온 앞 답이 새 말 아래 '찾은 모델이 없어요'로 보였어요(HANDAPP-11). */
let gen = 0;

function stockRow(r) {
  return h('article', { class: 'card row-card stock-row' },
    h('div', { class: 'title' }, r.title || ''),
    r.places ? h('div', { class: 'line' }, r.places) : null,
    r.extra ? h('div', { class: 'line muted' }, r.extra) : null);
}

async function search() {
  const msg = $('stock-msg');
  const mine = ++gen;
  const q = $('stock-q').value;
  say(msg, '찾는 중이에요…', 'wait');
  fill($('stock-list'));
  try {
    const v = await call('inv_stock', { q });
    if (mine !== gen) return;
    say(msg, '');
    const rows = v.rows || [];
    fill($('stock-list'),
      rows.length ? rows.map(stockRow) : h('p', { class: 'muted' }, `'${q.trim()}' - 찾은 모델이 없어요.`),
      v.more_note ? h('p', { class: 'small muted' }, v.more_note) : null);
  } catch (e) {
    if (mine === gen) say(msg, e.message);
  }
}

/** 모델 찾기 화면을 열어요(앞에 찾은 글과 줄은 비워요). */
export function openStock() {
  gen += 1;
  show('inv-stock');
  $('stock-q').value = '';
  say($('stock-msg'), '');
  fill($('stock-list'));
  $('stock-q').focus();
}

export function initStock() {
  $('btn-stock-go').addEventListener('click', search);
  $('stock-q').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') search();
  });
}
