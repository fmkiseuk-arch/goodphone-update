// 빠르기: [출퇴근기록]을 통째로 읽지 않아요(날짜 칸만 읽고 필요한 줄만), 같은 실행에서 다시 읽지 않아요
// 실행: node --test test/perf.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { createGas } = require('./gas-mock');

const plain = (x) => JSON.parse(JSON.stringify(x));
const ADMIN = '582941';

function world(days = 120) {
  const g = createGas({ now: Date.parse('2026-11-24T10:30:00+09:00') });
  g.gs.setup();
  g.sheet('매장').getRange(2, 1, 2, 3).setValues([['왕십리', '10:00', '20:00'], ['가산', '12:00', '21:00']]);
  const staff = [];
  for (let i = 0; i < 20; i++) staff.push(['직원' + i, i % 2 ? '가산' : '왕십리', String(100000 + i), 10320, '', '', '', '', '', '', '', '', '', '']);
  g.sheet('직원').getRange(2, 1, staff.length, 14).setValues(staff);
  g.gs.setSetting_('관리자PIN', ADMIN);
  g.gs.setSetting_('앱시작일', '2026-01-01');
  g.gs.setup();
  const rows = [];
  for (let k = days; k >= 0; k--) {
    const d = g.gs.addDays_('2026-11-24', -k);
    for (let i = 0; i < 20; i++) rows.push([d, '월', '직원' + i, '10:00', '20:00', '09:55', k ? '20:05' : '', '', '', '545', '', '', '', '', '', '']);
  }
  rows.push(['2026-10-03', '토', '직원5', '10:00', '20:00', '10:00', '20:00', '', '', '600', '', '', '', '정정 승인: 출근 10:00(나중에 붙은 줄)', '', '']); // 날짜 순서가 섞인 줄(정정 승인은 지난 날짜 줄을 맨 아래에 붙여요)
  rows.push(['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '']); // 빈 줄
  const lg = g.sheet('출퇴근기록');
  lg.maxRows = rows.length + 20;
  lg.getRange(2, 1, rows.length, 16).setValues(rows);
  g.gs.MEMO_ = {}; g.gs.GRID_ = {};
  return { g, rows };
}

// 예전처럼 탭 전체를 읽어서 고른 결과(비교용)
function fullScan(g, prefix) {
  const sh = g.sheet('출퇴근기록');
  const n = sh.getLastRow();
  const out = [];
  for (let r = 2; r <= n; r++) {
    const v = sh.rowDisplay(r);
    const d = g.gs.parseDate_(v[0]);
    if (d && d.indexOf(prefix) === 0 && String(v[2]).trim()) out.push(d + '|' + String(v[2]).trim() + '|' + g.gs.fmtTime_(g.gs.parseTime_(v[5])));
  }
  return out.sort();
}
const pick = (g, prefix) => { g.gs.MEMO_ = {}; return plain(g.gs.logRows_(prefix)).map((r) => r.date + '|' + r.name + '|' + r.tIn).sort(); };

test('기록 고르기: 날짜 칸만 읽고 고른 결과가 탭 전체를 읽은 것과 똑같아요(순서가 섞인 줄·빈 줄 포함)', () => {
  const { g } = world();
  for (const prefix of ['2026-11', '2026-10', '2026-10-03', '2026-11-24', '2026-11-23', '2026-08-01', '2026', '2025-12']) {
    assert.deepEqual(pick(g, prefix), fullScan(g, prefix), prefix);
  }
  assert.ok(pick(g, '2026-10-03').some((x) => /직원5/.test(x)), '뒤에 붙은 지난 날짜 줄도 찾아요');
});

test('사장님 [오늘]은 [출퇴근기록]을 통째로 읽지 않아요(마지막 500줄만), [월별]은 날짜 칸 + 그달 줄만', () => {
  const { g, rows } = world(200); // 4,000줄 넘게
  const proto = Object.getPrototypeOf(g.sheet('출퇴근기록').getRange(1, 1));
  let cells = 0;
  const orig = proto.getDisplayValues;
  proto.getDisplayValues = function (...a) { const r = orig.apply(this, a); if (this.sh.name === '출퇴근기록') cells += r.length * (r[0] ? r[0].length : 0); return r; };
  try {
    const all = rows.length * 16;
    cells = 0;
    plain(g.gs.adminToday({ pin: ADMIN, dev: 'a1b2c3d4e5f60718' }));
    assert.ok(cells <= 500 * 16, '[오늘] 읽은 칸 ' + cells + ' (탭 전체 ' + all + ')');
    cells = 0;
    plain(g.gs.adminMonth({ pin: ADMIN, dev: 'a1b2c3d4e5f60718' }, '2026-11'));
    assert.ok(cells < all / 4, '[월별] 읽은 칸 ' + cells + ' (탭 전체 ' + all + ')');
    cells = 0;
    plain(g.gs.getHome('직원3', '100003'));
    assert.ok(cells <= 500 * 16, '직원 첫 화면 읽은 칸 ' + cells);
  } finally {
    proto.getDisplayValues = orig;
  }
});

test('같은 실행 안에서 기록을 쓰면 읽어 둔 것을 잊어요(출근 찍은 뒤 바로 다시 읽어도 새 기록)', () => {
  const { g } = world(3);
  g.gs.setSetting_('위치확인', '안함');
  g.gs.setSetting_('폰확인', '안함');
  g.gs.setSetting_('인사정보필수', '안함');
  g.setKst('2026-11-25 09:58');
  g.gs.MEMO_ = {};
  assert.equal(g.gs.logRows_('2026-11-25').length, 0);
  g.gs.punch({ name: '직원0', pin: '100000', type: 'in', device: 'd0d0d0d0d0d0d0d0', label: 'iPhone', agree: true });
  // 같은 실행처럼(MEMO_를 안 비우고) 다시 읽어요
  assert.equal(plain(g.gs.logRows_('2026-11-25')).length, 1);
  assert.ok(g.gs.findLog_(g.sheet('출퇴근기록'), '2026-11-25', '직원0'));
});

// 사장님이 [출퇴근기록]을 필터 버튼으로 이름순(A→Z) 정렬한 것처럼 줄을 옮겨요(같은 이름은 원래 순서, 빈 줄은 맨 아래)
function sortByName(g) {
  const sh = g.sheet('출퇴근기록');
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 16).getValues();
  const key = (v) => String(v[2]);
  rows.sort((a, b) => (!key(a)) - (!key(b)) || (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  sh.getRange(2, 1, rows.length, 16).setValues(rows);
  g.gs.MEMO_ = {}; g.gs.GRID_ = {};
}
const rowOf = (g, date, name) => {
  const sh = g.sheet('출퇴근기록');
  const out = [];
  for (let r = 2; r <= sh.getLastRow(); r++) { const v = sh.rowDisplay(r); if (g.gs.parseDate_(v[0]) === date && v[2] === name) out.push(r); }
  return out;
};

test('[출퇴근기록]을 이름순으로 정렬해 오늘 줄이 마지막 500줄 밖으로 가도: 퇴근은 그 줄에, 출근은 두 번 안 찍히고, 밤 마감에 결근?이 안 적혀요', () => {
  const { g } = world(120);
  g.gs.setSetting_('위치확인', '안함');
  g.gs.setSetting_('폰확인', '안함');
  g.gs.setSetting_('인사정보필수', '안함');
  sortByName(g);
  const lg = g.sheet('출퇴근기록');
  const last = lg.getLastRow();
  const [r0] = rowOf(g, '2026-11-24', '직원0');
  assert.ok(r0 < last - 499, '오늘 줄(' + r0 + ')이 마지막 500줄 밖이에요');
  assert.equal(g.gs.logTail_().ordered, false, '꼬리 줄이 날짜 순이 아니에요');
  assert.equal(plain(g.gs.getToday('직원0', '100000')).tIn, '09:55', '화면에 오늘 출근이 보여요(출근 버튼이 다시 안 켜져요)');
  assert.ok(g.gs.invLogIndex_(['2026-11-24'])['2026-11-24|직원0'], '재고 서버에도 출근한 걸로 보여요');
  const [y0] = rowOf(g, '2026-11-23', '직원0');
  lg.getRange(y0, 7).setValue(''); // 어제 퇴근을 안 찍었어요
  g.gs.MEMO_ = {};
  assert.equal(plain(g.gs.missingOut_('직원0', '2026-11-24')).date, '2026-11-23', '퇴근 누락 안내도 그대로');
  // 같은 날 저녁 퇴근: 새 줄을 만들지 않고 그 줄에 적어요
  g.setKst('2026-11-24 21:00');
  g.gs.MEMO_ = {};
  g.gs.punch({ name: '직원0', pin: '100000', type: 'out', device: 'd0d0d0d0d0d0d0d0', label: 'iPhone', agree: true });
  assert.equal(lg.getLastRow(), last, '새 줄이 안 생겨요');
  assert.deepEqual(rowOf(g, '2026-11-24', '직원0'), [r0]);
  assert.equal(g.gs.fmtTime_(g.gs.parseTime_(lg.rowDisplay(r0)[6])), '21:00');
  // 출근을 또 누르면 막아요
  g.gs.MEMO_ = {};
  assert.throws(() => g.gs.punch({ name: '직원0', pin: '100000', type: 'in', device: 'd0d0d0d0d0d0d0d0', label: 'iPhone', agree: true }),
    /오늘은 이미 (오전 )?0?9:55(:00)?에 출근을 찍었어요/); // 가짜 시트는 시각 칸을 '오전 9:55:00'으로 보여줘요
  // 오늘 줄 고르기(10분 알림·밤 마감)도 탭 전체를 읽은 것과 같아요
  assert.deepEqual(pick(g, '2026-11-24'), fullScan(g, '2026-11-24'));
  assert.deepEqual(pick(g, '2026-11-23'), fullScan(g, '2026-11-23'));
  // 밤 마감(퇴근확인 안함): 출근한 사람에게 결근?을 안 적고, 사장님께 정렬을 되돌려 달라고 알려요
  g.setKst('2026-11-24 23:30');
  g.gs.MEMO_ = {}; g.gs.GRID_ = {};
  const res = plain(g.gs.dailyClose_(g.gs.settings_(), '2026-11-24'));
  assert.deepEqual(res.absent, [], res.text);
  g.gs.GRID_ = {};
  assert.notEqual(g.gs.dayMark_('직원0', '2026-11-24'), '결근?');
  assert.match(res.text, /\[출퇴근기록\] 줄 순서가 바뀌었어요/);
});

test('정정 승인으로 지난 날짜 줄이 아래에 붙은 건 정렬이 아니에요(빠른 길 그대로, 밤 마감에 정렬 안내 없음)', () => {
  const { g } = world(20);
  assert.equal(g.gs.logTail_().ordered, true);
  const res = plain(g.gs.dailyClose_(g.gs.settings_(), '2026-11-24', { dry: true }));
  assert.doesNotMatch(res.text, /줄 순서가 바뀌었어요/);
});

// 앱을 쓴 대로 쌓인 [출퇴근기록]: 지난날 줄은 매장 칸까지 채워 두고(앱이 늘 채워요), 오늘 출근(09:55)은 앱(punch)이 맨 아래에 붙여요.
// old: 직원9의 더 오래된 줄을 맨 위에 더 둬요(이름순 맨 뒤 '직원9' 한 사람 줄이 500줄을 넘게)
const storeOf = (i) => (i % 2 ? '가산' : '왕십리');
const punchAs = (g, i, type) => g.gs.punch({ name: '직원' + i, pin: String(100000 + i), type, device: 'a1b2c3d4e5f6' + String(1000 + i), label: 'iPhone', agree: true });
function appWorld(days, old = 0) {
  const { g } = world(1);
  const lg = g.sheet('출퇴근기록');
  lg.getRange(2, 1, lg.getLastRow() - 1, 16).setValues(Array.from({ length: lg.getLastRow() - 1 }, () => Array(16).fill('')));
  const rows = [];
  for (let k = old; k >= 1; k--) rows.push([g.gs.addDays_('2026-11-24', -days - k), '월', '직원9', '10:00', '20:00', '09:55', '20:05', '', '', '545', '', '', '', '', '', storeOf(9)]);
  for (let k = days; k >= 1; k--) {
    const d = g.gs.addDays_('2026-11-24', -k);
    for (let i = 0; i < 20; i++) rows.push([d, '월', '직원' + i, '10:00', '20:00', '09:55', '20:05', '', '', '545', '', '', '', '', '', storeOf(i)]);
  }
  lg.maxRows = rows.length + 100;
  lg.getRange(2, 1, rows.length, 16).setValues(rows);
  g.gs.setSetting_('위치확인', '안함');
  g.gs.setSetting_('폰확인', '안함');
  g.gs.setSetting_('인사정보필수', '안함');
  g.setKst('2026-11-24 09:55');
  for (let i = 0; i < 20; i++) { g.gs.MEMO_ = {}; g.gs.GRID_ = {}; punchAs(g, i, 'in'); }
  g.gs.MEMO_ = {}; g.gs.GRID_ = {};
  return g;
}
// [출퇴근기록]을 필터 버튼으로 그 칸(0부터) A→Z 정렬한 것처럼: 같은 값은 원래 순서, 빈 값은 맨 아래
function sortBy(g, col) {
  const sh = g.sheet('출퇴근기록');
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 16).getValues();
  const key = (v) => (v[col] && typeof v[col] === 'object' ? String(v[col].date || '') : String(v[col]));
  rows.sort((a, b) => (!key(a)) - (!key(b)) || (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  sh.getRange(2, 1, rows.length, 16).setValues(rows);
  g.gs.MEMO_ = {}; g.gs.GRID_ = {};
}
// 정렬로 꼬리 500줄 밖에 간 직원 i의 오늘 줄: 화면에 출근이 보이고, 저녁 퇴근은 그 줄에, 밤 마감에 결근?이 없고 정렬 안내가 가요
function sortedDayOk(g, i) {
  const lg = g.sheet('출퇴근기록');
  const last = lg.getLastRow();
  const [r] = rowOf(g, '2026-11-24', '직원' + i);
  assert.ok(r < last - 499, '오늘 줄(' + r + ')이 마지막 500줄 밖이에요');
  assert.equal(g.gs.logTail_().ordered, false, '꼬리는 날짜 순이어도 오늘 줄이 위로 간 걸 알아채요');
  assert.equal(plain(g.gs.getToday('직원' + i, String(100000 + i))).tIn, '09:55', '화면에 오늘 출근이 보여요');
  g.setKst('2026-11-24 21:00');
  g.gs.MEMO_ = {};
  punchAs(g, i, 'out');
  assert.equal(lg.getLastRow(), last, '새 줄이 안 생겨요');
  assert.deepEqual(rowOf(g, '2026-11-24', '직원' + i), [r]);
  assert.equal(g.gs.fmtTime_(g.gs.parseTime_(lg.rowDisplay(r)[6])), '21:00', '아침 줄에 퇴근이 적혀요');
  g.setKst('2026-11-24 23:30');
  g.gs.MEMO_ = {}; g.gs.GRID_ = {};
  const res = plain(g.gs.dailyClose_(g.gs.settings_(), '2026-11-24', { dry: true }));
  assert.deepEqual(res.absent, [], res.text);
  assert.match(res.text, /\[출퇴근기록\] 줄 순서가 바뀌었어요/);
}

test('[출퇴근기록]을 매장 칸으로 정렬해 꼬리 500줄이 한 매장 줄뿐이어도(꼬리는 날짜 순) 알아채요: 다른 매장 퇴근은 아침 줄에, 밤 마감에 결근?이 안 적혀요', () => {
  const g = appWorld(120);
  assert.equal(g.gs.logTail_().ordered, true, '정렬 전에는 빠른 길');
  sortBy(g, 15);
  sortedDayOk(g, 1); // 직원1 = 가산(이름순으로 앞 매장)
});

test('[출퇴근기록]을 이름순으로 정렬했는데 맨 뒤 한 사람 줄이 500줄을 넘어도(꼬리는 날짜 순) 알아채요', () => {
  const g = appWorld(120, 400);
  assert.equal(g.gs.logTail_().ordered, true, '정렬 전에는 빠른 길');
  sortBy(g, 2);
  sortedDayOk(g, 0);
});

test('정렬 없이 하루를 찍으면 빠른 길 그대로(밤 마감에 정렬 안내 없음). 위쪽 옛 줄을 지우거나 날짜 칸으로 다시 정렬해 되돌려도 그래요', () => {
  const g = appWorld(120);
  assert.equal(g.gs.logTail_().ordered, true);
  g.setKst('2026-11-24 21:00');
  g.gs.MEMO_ = {};
  punchAs(g, 3, 'out');
  g.gs.MEMO_ = {};
  assert.equal(g.gs.logTail_().ordered, true, '퇴근을 찍어도');
  g.setKst('2026-11-24 23:30');
  g.gs.MEMO_ = {}; g.gs.GRID_ = {};
  assert.doesNotMatch(plain(g.gs.dailyClose_(g.gs.settings_(), '2026-11-24', { dry: true })).text, /줄 순서가 바뀌었어요/);
  const lg = g.sheet('출퇴근기록');
  g.gs.writeLog_(lg, lg.getLastRow() + 1, g.gs.newLogRow_('2026-11-24', { name: '테스트', store: '왕십리' }, null)); // '테스트'로 찍어 봄
  plain(g.gs.adminTestClear(ADMIN));
  g.gs.MEMO_ = {};
  assert.equal(g.gs.logTail_().ordered, true, '[테스트 지우기]로 줄이 빠져도');
  lg.deleteRows(2, 300); // 사장님이 아주 옛 줄을 지움
  g.gs.MEMO_ = {};
  assert.equal(g.gs.logTail_().ordered, true, '옛 줄을 지워도');
  sortBy(g, 15);
  assert.equal(g.gs.logTail_().ordered, false);
  sortBy(g, 0); // 안내대로 날짜 칸으로 다시 정렬
  assert.equal(g.gs.logTail_().ordered, true, '날짜 칸으로 되돌리면 다시 빠른 길(정렬 안내도 그쳐요)');
});

test('사장님이 오늘 줄을 손으로 지우면(옮긴 게 아니라 지움) 정렬로 보지 않아요: 빠른 길 그대로, 밤 마감에 줄 순서 안내 없음. 지운 뒤 정렬하면 그래도 알아채요', () => {
  const g = appWorld(120);
  const lg = g.sheet('출퇴근기록');
  lg.deleteRow(rowOf(g, '2026-11-24', '직원4')[0]); // 오늘 직원4 줄을 지움
  g.gs.MEMO_ = {};
  assert.equal(g.gs.logTail_().ordered, true, '지운 건 정렬이 아니에요');
  assert.equal(JSON.parse(g.props.get('logDay'))['2026-11-24'], 19, '센 수를 탭에 남은 수로 낮춰요(다음부터 탭 날짜 칸을 다시 세지 않게)');
  g.setKst('2026-11-24 23:30');
  g.gs.MEMO_ = {}; g.gs.GRID_ = {};
  assert.doesNotMatch(plain(g.gs.dailyClose_(g.gs.settings_(), '2026-11-24', { dry: true })).text, /줄 순서가 바뀌었어요/);
  sortBy(g, 15);
  assert.equal(g.gs.logTail_().ordered, false, '지운 뒤 정렬하면 알아채요');
  sortBy(g, 0);
  assert.equal(g.gs.logTail_().ordered, true, '날짜 칸으로 되돌리면 그쳐요');
  // 지우고 바로 정렬해서(그 사이에 아무도 안 찍음) 처음 볼 때도 정렬은 알아채요
  const h = appWorld(120);
  h.sheet('출퇴근기록').deleteRow(rowOf(h, '2026-11-24', '직원4')[0]);
  sortBy(h, 15);
  assert.equal(h.gs.logTail_().ordered, false);
  sortBy(h, 0);
  assert.equal(h.gs.logTail_().ordered, true);
  // 낮추는 사이 다른 실행이 줄을 붙여 셌으면(20 → 21) 그만큼 더해 두고, 다른 실행이 이미 더 낮췄으면 그대로 둬요
  for (const [now, want] of [[21, 20], [20, 19], [18, 18]]) {
    h.props.set('logDay', JSON.stringify({ '2026-11-24': now }));
    h.gs.logUncount_({ '2026-11-24': [20, 19] });
    assert.equal(JSON.parse(h.props.get('logDay'))['2026-11-24'], want, String(now));
  }
});

test('승인 버튼은 빠르게: 한 일만 돌려주고 [오늘] 전체는 화면이 뒤에서 다시 받아요', () => {
  const { g } = world(3);
  const r = plain(g.gs.makeRequest({ name: '직원2', pin: '100002', kind: 'off', offType: '휴무', date: '2026-11-27', reason: '병원' }));
  const id = r.mine[0].id;
  const out = plain(g.gs.adminRequest(ADMIN, id, true, true));
  assert.deepEqual(Object.keys(out).sort(), ['doneNote', 'id', 'state']);
  assert.equal(out.state, '승인');
  g.gs.GRID_ = {}; g.gs.MEMO_ = {};
  assert.equal(g.gs.dayMark_('직원2', '2026-11-27'), '휴무');
  assert.ok(plain(g.gs.adminToday(ADMIN)).ms >= 0, '[오늘]은 서버에서 걸린 시간도 알려줘요');
});
