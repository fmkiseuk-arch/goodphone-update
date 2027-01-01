// 빠르기: 출근을 찍을 때 시트를 덜 기다려요 · 휴무표를 한 번에 읽어요
// 실행: node --test test/fast.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { createGas } = require('./gas-mock');

// 시트에 묻고 쓰는 차례를 적어요(읽기 R · 쓰기 W)
function trace(g, fn) {
  const ev = [], sh = g.sheet('출퇴근기록'), RP = Object.getPrototypeOf(sh.getRange(1, 1)), SP = Object.getPrototypeOf(sh), undo = [];
  const wrap = (o, n, tag) => { const f = o[n]; undo.push(() => { o[n] = f; }); o[n] = function (...a) { ev.push(tag + ':' + (this.sh ? this.sh.name : this.name)); return f.apply(this, a); }; };
  ['getDisplayValues', 'getValues'].forEach((n) => wrap(RP, n, 'R'));
  wrap(RP, 'setValues', 'W');
  ['getLastRow', 'getMaxRows'].forEach((n) => wrap(SP, n, 'R'));
  try { fn(); } finally { undo.forEach((f) => f()); }
  return ev;
}

function quick() {
  const g = createGas({ now: Date.parse('2026-11-24T09:50:00+09:00') });
  g.gs.setup();
  g.sheet('매장').getRange(2, 1, 1, 3).setValues([['왕십리', '10:00', '20:00']]);
  g.sheet('직원').getRange(2, 1, 2, 4).setValues([['김민우', '왕십리', '100000', 10320], ['이지은', '왕십리', '100001', 10320]]);
  ['위치확인', '폰확인', '인사정보필수'].forEach((k) => g.gs.setSetting_(k, '안함'));
  g.gs.setSetting_('앱시작일', '2026-01-01');
  g.gs.setup();
  return g;
}
const go = (g, name, pin) => { g.gs.MEMO_ = {}; g.gs.GRID_ = {}; return g.gs.punch({ name, pin, type: 'in', device: 'd0d0d0d0d0d0d0d0', label: 'iPhone', agree: true }); };

test('출근은 시트를 다 읽은 뒤에 한꺼번에 써요: 기록을 쓴 다음에 다시 읽느라 저장을 한 번 더 기다리지 않게', () => {
  const g = quick();
  const ev = trace(g, () => assert.equal(go(g, '김민우', '100000').late, 0));
  const w = ev.indexOf('W:출퇴근기록');
  assert.ok(w > 0, ev.join(' '));
  assert.deepEqual(ev.slice(w).filter((x) => x[0] === 'R' && !/직원/.test(x)), [], ev.join(' '));
  // 지각: 휴무표 칸과 기록이 둘 다 맞아요
  g.setKst('2026-11-24 10:07');
  assert.equal(go(g, '이지은', '100001').late, 7);
  assert.equal(g.gs.dayMark_('이지은', '2026-11-24'), '10:07');
  assert.equal(g.sheet('출퇴근기록').getLastRow(), 3);
});

test('휴무표를 못 고쳐도(보호된 탭 등) 출근 기록은 남아요', () => {
  const g = quick();
  const sm = g.gs.setMark_;
  g.gs.setMark_ = () => { throw new Error('보호된 셀'); };
  assert.throws(() => go(g, '김민우', '100000'), /보호된 셀/);
  g.gs.setMark_ = sm;
  assert.match(g.sheet('출퇴근기록').rowDisplay(2).join('|'), /2026-11-24.*김민우.*9:50/);
});

test('휴무표는 시트에 한 번만 물어서 읽어요(줄 번호·칸 수 그대로)', () => {
  const g = quick();
  const sh = g.sheet(g.gs.monthName_('2026-11'));
  g.gs.GRID_ = {};
  const proto = Object.getPrototypeOf(sh.getRange(1, 1)), f = proto.getDisplayValues;
  let n = 0;
  proto.getDisplayValues = function () { if (this.sh === sh) n++; return f.call(this); };
  let gr;
  try { gr = g.gs.monthGrid_('2026-11', true); } finally { proto.getDisplayValues = f; }
  assert.equal(n, 1);
  assert.deepEqual(Object.keys(gr.rows).slice(0, 2), ['김민우', '이지은']);
  Object.keys(gr.rows).forEach((k) => {
    const r = gr.rows[k];
    assert.ok(r.vals.length >= gr.cols.day1 + 31);
    assert.equal(r.vals[gr.cols.name].trim(), k);
    assert.equal(sh.getRange(r.row, gr.cols.name + 1).getDisplayValue().trim(), k, '줄 번호가 맞아요');
  });
});

test('화면 글에서 설명을 빼도 코드와 글은 그대로예요', () => {
  const { slimPage } = require('../build');
  const html = '<style>\n  /* 모양 */\n</style>\n<script>\n  // 설명\n  var a = "http://x"; // 뒤 설명\n\n  /* 블록\n     설명 */\n  var r = /a\\/\\/b/;\n</script>\n  <p>글 // 그대로</p>';
  assert.equal(slimPage(html), '<style>\n  /* 모양 */\n</style>\n<script>\n  var a = "http://x"; // 뒤 설명\n  var r = /a\\/\\/b/;\n</script>\n  <p>글 // 그대로</p>');
});
