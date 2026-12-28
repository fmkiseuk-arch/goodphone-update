// 실행: node --test attendance/test
const test = require('node:test');
const assert = require('node:assert/strict');
const { createGas, Sheet, hooks } = require('./gas-mock');
// 스크립트 안에서 만든 배열·객체를 평범한 값으로 바꿔서 비교해요
const plain = (x) => JSON.parse(JSON.stringify(x));
// 인사 정보를 다 넣은 상태로(출근 전에 인사 정보가 꼭 있어야 해서). names를 안 주면 [직원] 탭의 근무 중인 사람 모두
let hrSeq = 0;
function hrFill(g, names, over = {}) {
  const list = names || g.gs.staff_().filter((p) => p.active).map((p) => p.name);
  for (const n of list) {
    g.gs.MEMO_ = {};
    if (!g.gs.hrFind_(n)) g.gs.syncHr_();
    const h = g.gs.hrFind_(n);
    if (!h) continue;
    hrSeq++;
    const rrn = '8001' + String(10 + (hrSeq % 18)).padStart(2, '0') + '1' + String(100000 + hrSeq).slice(-6);
    g.gs.hrWrite_(h.row, {
      rrn: g.gs.rrnMask_(rrn), enc: g.gs.rrnEncrypt_(rrn), phone: h.phone || '010-1000-' + String(1000 + hrSeq), addr: h.addr || '서울 성동구', bank: h.bank || '국민',
      account: h.account || '123456-78-' + String(900000 + hrSeq), emergency: h.emergency || '010-9999-8888 가족', start: h.start || '2020-01-01', ...over,
    });
  }
  g.gs.MEMO_ = {};
}

const STORE = { lat: 37.5665, lng: 126.978 };
const NEAR = { lat: 37.5668, lng: 126.978, acc: 20 }; // 약 33m
const FAR = { lat: 37.58, lng: 126.978, acc: 20 }; // 약 1.5km

// 2026-11-16 은 월요일
// 매장: 왕십리(10:00-20:00), 가산(12:00-21:00, 위치는 왕십리에서 약 1.5km 북쪽)
// 김민우(왕십리): 주말은 [직원] 요일 칸에 '휴무' / 이지은(가산): 수·일 휴무 / 박퇴사: 재직 X
const GASAN = { lat: 37.58, lng: 126.978 };
function fresh({ grace = '0', mode = '필수', email = '', hr = true } = {}) {
  const g = createGas({ now: Date.parse('2026-11-16T09:00:00+09:00') });
  g.gs.setup();
  g.sheet('매장').getRange(2, 1, 2, 7).setValues([
    ['왕십리', '10:00', '20:00', '', '', '', ''],
    ['가산', '12:00', '21:00', '', '', '', ''],
  ]);
  //            이름      매장      PIN     시급      월  화  수      목  금  토      일      재직 등록폰 새폰요청
  g.sheet('직원').getRange(2, 1, 3, 14).setValues([
    ['김민우', '왕십리', '0123', 12000, '', '', '', '', '', '휴무', '휴무', '', '', ''],
    ['이지은', '가산', '5678', '10,320', '', '', '휴무', '', '', '', '휴무', '', '', ''],
    ['박퇴사', '왕십리', '9999', 10320, '', '', '', '', '', '', '', 'X', '', ''],
  ]);
  const set = (k, v) => g.gs.setSetting_(k, v);
  set('관리자PIN', '582941');
  set('앱시작일', '2026-01-01'); // 이미 쓰고 있는 가게(시작 전 동작은 따로 테스트해요)
  set('지각유예(분)', grace);
  set('위치확인', mode);
  set('알림이메일', email);
  g.gs.adminSetPlace('582941', '왕십리', STORE.lat, STORE.lng);
  if (hr) hrFill(g);
  return g;
}
// 직원마다 자기 폰 번호
const PHONE = { 김민우: 'aaaaaaaaaaaaaaaa', 이지은: 'bbbbbbbbbbbbbbbb', 박퇴사: 'cccccccccccccccc', 예시직원: 'dddddddddddddddd' };
const punch = (g, name, pin, type, pos = NEAR, device = PHONE[name], label = 'iPhone 사파리') =>
  g.gs.punch({ name, pin, type, lat: pos && pos.lat, lng: pos && pos.lng, acc: pos && pos.acc, device, label, agree: true });
const suspects = (g) => {
  const sh = g.sheet('의심기록');
  const out = [];
  for (let r = 2; r <= sh.getLastRow(); r++) out.push(sh.rowDisplay(r).slice(0, 4));
  return out;
};

test('시간·날짜 읽기: 시트가 보여주는 여러 모양을 다 읽어요', () => {
  const { gs } = createGas({ now: 0 });
  assert.equal(gs.parseTime_('10:05'), 605);
  assert.equal(gs.parseTime_('오후 6:30:00'), 18 * 60 + 30);
  assert.equal(gs.parseTime_('오전 12:10:00'), 10);
  assert.equal(gs.parseTime_('오후 12:10:00'), 12 * 60 + 10);
  assert.equal(gs.parseTime_('10시 30분'), 630);
  assert.equal(gs.parseTime_(''), null);
  assert.deepEqual({ ...gs.parseSchedule_('10:00-20:00') }, { start: 600, end: 1200 });
  assert.deepEqual({ ...gs.parseSchedule_('12:00 ~ 21:30') }, { start: 720, end: 1290 });
  assert.deepEqual({ ...gs.parseSchedule_('10-20') }, { start: 600, end: 1200 });
  assert.equal(gs.parseSchedule_('휴무'), null);
  assert.equal(gs.parseSchedule_(''), null);
  assert.equal(gs.parseDate_('2026. 11. 3'), '2026-11-03');
  assert.equal(gs.parseDate_('2026-11-18'), '2026-11-18');
  assert.equal(gs.dowOf_('2026-11-16'), 1);
  assert.equal(gs.prevYm_('2026-01'), '2025-12');
});

test('지각·조퇴·차감 계산: 늦은 분만큼 시급으로 빼요', () => {
  const { gs } = createGas({ now: 0 });
  // 12,000원 시급, 7분 지각 → 1,400원
  assert.deepEqual({ ...gs.calc_('10:00', '20:00', '10:07', '20:00', 12000, 0) }, { late: 7, early: 0, work: 593, deduct: 1400 });
  // 유예 5분: 5분 늦으면 지각 아님, 6분이면 6분 전부 지각
  assert.equal(gs.calc_('10:00', '20:00', '10:05', '', 12000, 5).late, 0);
  assert.equal(gs.calc_('10:00', '20:00', '10:06', '', 12000, 5).late, 6);
  // 조퇴 30분 → 6,000원, 원 단위 버림
  assert.deepEqual({ ...gs.calc_('10:00', '20:00', '09:55', '19:30', 10320, 0) }, { late: 0, early: 30, work: 575, deduct: 5160 });
  assert.equal(gs.calc_('10:00', '20:00', '10:01', '', 10321, 0).deduct, 172); // 172.01 → 172
});

test('처음 설정: 탭들과 10분 알림이 만들어지고, 다시 실행해도 그대로예요', () => {
  const g = fresh();
  for (const n of ['설정', '매장', '직원', '근무변경', '출퇴근기록', '의심기록', '요청', '26.11', '26.12']) assert.ok(g.sheet(n), n);
  assert.equal(g.triggers.length, 1);
  g.gs.setup();
  assert.equal(g.triggers.length, 1);
  assert.equal(g.sheet('직원').rowDisplay(2)[0], '김민우');
  assert.equal(g.sheet('직원').rowDisplay(2)[2], '0123', 'PIN 앞의 0이 사라지면 안 돼요');
  assert.equal(g.book.getSheets().filter((x) => x.getName() === '26.11').length, 1, '다시 실행해도 휴무표는 한 장');
});

test('정시 출근 → 지각 출근 → 중복 출근 막기 → 퇴근', () => {
  const g = fresh();
  g.setKst('2026-11-16 09:58');
  let r = punch(g, '김민우', '0123', 'in');
  assert.equal(r.time, '09:58');
  assert.equal(r.late, 0);

  g.setKst('2026-11-16 12:09');
  r = punch(g, '이지은', '5678', 'in'); // 비밀번호 없는 직원
  assert.equal(r.late, 9);

  g.setKst('2026-11-16 12:30');
  assert.throws(() => punch(g, '김민우', '0123', 'in'), /이미 09:58에 출근/);

  g.setKst('2026-11-16 20:03');
  r = punch(g, '김민우', '0123', 'out');
  assert.equal(r.work, 20 * 60 + 3 - (9 * 60 + 58));
  assert.equal(r.early, 0);

  const log = g.sheet('출퇴근기록');
  assert.equal(log.getLastRow(), 3);
  const kim = log.rowDisplay(2);
  assert.deepEqual(kim.slice(0, 7), ['2026-11-16', '월', '김민우', '10:00', '20:00', '09:58', '20:03']);
  const lee = log.rowDisplay(3);
  assert.equal(lee[3], '12:00');
  assert.equal(lee[7], '9');
  assert.equal(lee[10], '1,548'); // 10,320 × 9 ÷ 60 = 1548
  assert.equal(lee[11], '', '가산은 아직 위치 등록 전이라 거리는 없어요');
  assert.match(lee[13], /매장 위치 미등록/, '대신 메모에 남아요');
  assert.ok(Number(kim[11]) > 0 && Number(kim[11]) < 60, '왕십리(등록됨)는 출근거리(m)가 남아요');
});

test('비밀번호: 틀리면 거절, 5번 틀리면 잠김', () => {
  const g = fresh();
  g.setKst('2026-11-16 09:59');
  assert.throws(() => punch(g, '김민우', '123', 'in'), /비밀번호가 틀렸어요/);
  for (let i = 0; i < 4; i++) assert.throws(() => punch(g, '김민우', '1111', 'in'));
  assert.throws(() => punch(g, '김민우', '0123', 'in'), /잠겼어요/);
  g.cache.clear();
  assert.equal(punch(g, '김민우', '0123', 'in').time, '09:59');
});

test('퇴사자는 목록에도 없고 찍을 수도 없어요', () => {
  const g = fresh();
  const names = Array.from(g.gs.getStaffList().staff, (p) => p.name);
  assert.deepEqual(names, ['김민우', '이지은']);
  assert.throws(() => punch(g, '박퇴사', '9999', 'in'), /명단에 없는/);
});

test('위치 확인: 멀면 거절, 위치 없으면 거절, 기록만 모드면 통과', () => {
  const g = fresh();
  g.setKst('2026-11-16 09:50');
  assert.throws(() => punch(g, '김민우', '0123', 'in', FAR), /떨어져 있어요/);
  assert.throws(() => punch(g, '김민우', '0123', 'in', null), /위치를 확인하지 못했어요/);
  // 실내 GPS 오차: 반경 100m + 오차 최대 100m까지 봐줘요
  const edge = { lat: 37.5665 + 0.0016, lng: 126.978, acc: 90 }; // 약 178m
  assert.equal(punch(g, '김민우', '0123', 'in', edge).time, '09:50');

  const g2 = fresh({ mode: '기록만' });
  g2.setKst('2026-11-16 09:50');
  assert.equal(punch(g2, '김민우', '0123', 'in', FAR).time, '09:50');
  assert.ok(Number(g2.sheet('출퇴근기록').rowDisplay(2)[11]) > 1000, '먼 거리도 기록은 남아요');
});

test('내 매장 위치가 등록 전이면 막지 않고 메모로 남겨요 (매장을 하나씩 등록하는 동안)', () => {
  const g = createGas({ now: Date.parse('2026-11-16T09:00:00+09:00') });
  g.gs.setup();
  g.setKst('2026-11-16 10:55');
  assert.equal(punch(g, '예시직원', '1234', 'in', null).time, '10:55', '위치를 못 받아도 통과');
  assert.match(g.sheet('출퇴근기록').rowDisplay(2)[13], /매장 위치 미등록/);
  // [매장] 탭에 없는 매장 이름이고, 등록된 매장도 하나도 없으면 알려줘요
  g.sheet('직원').getRange(2, 2).setValue('없는매장');
  g.setKst('2026-11-17 10:55');
  assert.throws(() => punch(g, '예시직원', '1234', 'in'), /매장 위치를 등록하지 않았어요/);
});

test('일찍 퇴근, 퇴근 다시 찍기, 출근 없이 퇴근', () => {
  const g = fresh();
  g.setKst('2026-11-16 10:00');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-16 19:40');
  let r = punch(g, '김민우', '0123', 'out');
  assert.equal(r.early, 20);
  g.setKst('2026-11-16 20:10');
  r = punch(g, '김민우', '0123', 'out');
  assert.equal(r.early, 0);
  let row = g.sheet('출퇴근기록').rowDisplay(2);
  assert.equal(row[6], '20:10');
  assert.match(row[13], /퇴근 다시 찍음\(이전 19:40\)/);

  g.setKst('2026-11-16 21:00');
  r = punch(g, '이지은', '5678', 'out');
  assert.equal(r.work, null);
  row = g.sheet('출퇴근기록').rowDisplay(3);
  assert.match(row[13], /출근 기록 없음/);
});

test('근무변경 시트가 요일 근무표보다 우선해요', () => {
  const g = fresh();
  g.sheet('근무변경').appendRow(['2026-11-16', '김민우', '13:00-21:00', '대타']);
  g.setKst('2026-11-16 12:55');
  const t = g.gs.getToday('김민우');
  assert.equal(t.sIn, '13:00');
  assert.equal(punch(g, '김민우', '0123', 'in').late, 0);

  g.sheet('근무변경').appendRow(['2026-11-17', '이지은', '휴무', '']);
  g.setKst('2026-11-17 09:00');
  assert.equal(g.gs.getToday('이지은').sIn, '');
});

test('사장님 오늘 화면: 상태를 맞게 보여줘요', () => {
  const g = fresh();
  g.setKst('2026-11-16 10:03');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-16 12:20');
  const r = g.gs.adminToday('582941');
  const by = Object.fromEntries(r.list.map((p) => [p.name, p]));
  assert.equal(by['김민우'].status, '근무중');
  assert.equal(by['김민우'].late, 3);
  assert.equal(by['이지은'].status, '미출근');
  assert.deepEqual(plain(r.info.stores.map((x) => [x.name, x.hasPlace, x.open, x.staff])), [['왕십리', true, '10:00', 1], ['가산', false, '12:00', 1]]);
  assert.deepEqual(plain(r.list.map((x) => x.store)), ['왕십리', '가산'], '매장 순서대로');
  assert.equal(r.info.weakPin, false);
  assert.throws(() => g.gs.adminToday('0000'), /관리자 비밀번호가 틀렸어요/);

  g.setKst('2026-11-21 11:00'); // 토요일: 김민우 휴무
  const sat = Object.fromEntries(g.gs.adminToday('582941').list.map((p) => [p.name, p]));
  assert.equal(sat['김민우'].status, '휴무');
  assert.equal(sat['이지은'].status, '출근 전');
});

test('월별 합계, 내 기록, 정산 시트', () => {
  const g = fresh();
  const day = (d, tin, tout) => {
    g.setKst(`2026-11-${d} ${tin}`); punch(g, '김민우', '0123', 'in');
    if (tout) { g.setKst(`2026-11-${d} ${tout}`); punch(g, '김민우', '0123', 'out'); }
  };
  day('16', '10:00', '20:00');
  day('17', '10:12', '20:00'); // 12분 지각 → 2,400원
  day('18', '09:50', null); // 퇴근 안 찍음
  g.setKst('2026-11-19 09:00');

  const mine = g.gs.getMyMonth('김민우', '0123', '');
  assert.equal(mine.ym, '2026-11');
  assert.equal(mine.rows.length, 3);
  assert.equal(mine.total.days, 3);
  assert.equal(mine.total.lateCount, 1);
  assert.equal(mine.total.lateMin, 12);
  assert.equal(mine.total.deduct, 2400);
  assert.equal(mine.total.noOut, 1);
  assert.equal(mine.total.work, 600 + 588);
  assert.throws(() => g.gs.getMyMonth('김민우', '', ''), /비밀번호/);

  const m = g.gs.adminMonth('582941', '2026-11');
  const kim = m.staff.find((s) => s.name === '김민우');
  assert.equal(kim.deduct, 2400);
  assert.ok(m.staff.find((s) => s.name === '이지은'), '기록이 없어도 재직자는 보여요');
  assert.ok(!m.staff.find((s) => s.name === '박퇴사'));

  const ex = g.gs.adminExport('582941', '2026-11');
  assert.equal(ex.name, '정산 2026-11');
  const sh = g.sheet('정산 2026-11');
  const kimRow = sh.rowDisplay(2);
  assert.equal(kimRow[0], '김민우');
  assert.equal(kimRow[1], '왕십리', '정산 시트에 매장 칸');
  assert.equal(kimRow[3], '19시간 48분');
  assert.equal(kimRow[7], '2,400');
  assert.equal(sh.rowDisplay(5)[0], '날짜');
  assert.equal(sh.rowDisplay(6)[5], '10:00', '정산 시트의 시간도 그대로 보여요');
  // 다시 만들어도 한 벌만
  g.gs.adminExport('582941', '2026-11', true);
  assert.equal(g.book.getSheets().filter((s) => s.getName() === '정산 2026-11').length, 1);
});

test('시급이 비어 있을 때 적힌 지각은 차감 참고액이 0원이라고 [월별]과 정산 시트에 알려줘요(시급을 안 쓰는 가게·점장 화면에는 안 떠요)', () => {
  const g = v3();
  const wage = (n, w) => { g.sheet('직원').getRange(ROW[n], 4).setValue(w); g.gs.MEMO_ = {}; };
  const who = (n, cred = '582941') => plain(g.gs.adminMonth(cred, '2026-11')).staff.find((s) => s.name === n);
  const whys = (cred = '582941') => { g.gs.MEMO_ = {}; return plain(g.gs.adminMonth(cred, '2026-11')).rows.filter((r) => /시급/.test(r.memo)).map((r) => [r.name, r.date.slice(8), r.memo]); };
  const late = (n, pin, at) => { g.setKst(at); assert.ok(punch(g, n, pin, 'in').late > 0); };
  g.gs.setSetting_('위치확인', '안함');
  wage('김민우', ''); // 입사 카드에는 시급 칸이 없어서, 새로 온 사람은 사장님이 채우기 전까지 비어 있어요
  late('김민우', '0123', '2026-11-16 10:30');
  late('김민우', '0123', '2026-11-17 10:30');
  late('이지은', '5678', '2026-11-17 12:20');
  // 표의 이름 칸은 줄이 안 바뀌어서 길면 폰에서 차감 칸이 옆으로 밀려요: 이름 아래에는 짧게, 까닭은 날짜별 기록의 그날 줄에 적어요
  assert.deepEqual([who('김민우').deduct, who('김민우').store], [0, '왕십리 · 시급 빈칸 2일']);
  const why = '시급이 비어 있을 때 적혀서 차감 참고액이 0원이에요. 시급 × 분 ÷ 60으로 더해 주세요';
  assert.deepEqual(whys(), [['김민우', '16', why], ['김민우', '17', why]], '늦은 날 줄마다 까닭이 보여요(시급이 있는 이지은은 안 떠요)');
  assert.deepEqual(whys(), [['김민우', '16', why], ['김민우', '17', why]], '다시 열어도 한 번만 붙어요(시트의 메모 칸에는 안 적어요)');
  assert.deepEqual(whys(MGR), [], '점장에게는 안 보여요');
  assert.equal(who('이지은').store, '가산', '시급이 있는 사람은 그대로');
  assert.equal(who('최유나').store, '가산', '지각이 없는 사람도 그대로');
  const md = plain(g.gs.monthData_('2026-11')).staff;
  assert.deepEqual(['김민우', '이지은'].map((n) => md.find((s) => s.name === n).noWage), [2, 0]);
  assert.equal(md.find((s) => s.name === '김민우').store, '왕십리', '정산 시트·마감 장부의 매장 칸에는 안 섞여요');
  assert.deepEqual([who('김민우', MGR).store, who('김민우', MGR).noWage], ['왕십리', undefined], '점장에게는 시급 이야기를 안 해요');
  // 시급을 채워도 이미 적힌 날은 그대로라(오른 시급으로 지난 날을 다시 세지 않게) 알림도 남아요
  wage('김민우', 12000);
  late('김민우', '0123', '2026-11-18 10:30');
  assert.deepEqual([who('김민우').deduct, who('김민우').store], [6000, '왕십리 · 시급 빈칸 2일']);
  assert.deepEqual(whys().map((x) => x[1]), ['16', '17']);
  g.gs.adminExport('582941', '2026-11');
  const ex = g.sheet('정산 2026-11');
  assert.deepEqual(ex.rowDisplay(2).slice(0, 2), ['김민우', '왕십리']);
  assert.match(ex.rowDisplay(1)[11], /참고 숫자예요/);
  assert.match(ex.rowDisplay(2)[11], /시급이 비어 있을 때 적힌 지각·조퇴는 차감 참고액이 0원이에요: 김민우 2일\. [\s\S]*\[직원\] 탭[\s\S]*시급/);
  // 사장님이 [출퇴근기록]에서 차감액을 0으로 고쳐 봐준 날은 시급이 비어 있던 날이 아니에요
  const log = g.sheet('출퇴근기록'), at18 = g.gs.findLog_(log, '2026-11-18', '김민우').row;
  log.getRange(at18, 11).setValue(0);
  assert.deepEqual([who('김민우').deduct, who('김민우').store], [0, '왕십리 · 시급 빈칸 2일']);
  assert.deepEqual(whys().map((x) => x[1]), ['16', '17']);
  // 아무도 시급을 안 쓰는 가게에는 안 떠요
  for (const n of ['김민우', '이지은', '박점장', '최유나']) wage(n, '');
  assert.equal(who('김민우').store, '왕십리');
  assert.deepEqual(whys(), []);
  g.gs.adminExport('582941', '2026-11', true);
  assert.equal(ex.rowDisplay(2)[11] || '', '');
});

test('정산 시트가 이미 있으면 먼저 알려줘요: 처음 누르면 안내만 하고, 10분 안에 한 번 더 눌러야 새로 써요. 시트 메뉴도 물어봐요', () => {
  const g = v3();
  g.setKst('2026-11-16 10:12');
  punch(g, '김민우', '0123', 'in');
  assert.equal(g.gs.adminExport('582941', '2026-11').name, '정산 2026-11', '처음 만들 때는 안 물어요');
  const sh = g.sheet('정산 2026-11');
  const mine = () => [sh.rowDisplay(1)[10] || '', sh.rowDisplay(2)[10] || ''];
  const type = () => { sh.getRange(1, 11).setValue('수당'); sh.getRange(2, 11).setValue('50000'); };
  type();
  const ask = /'정산 2026-11' 시트가 이미 있어요\. [\s\S]*직접 적은 칸과 메모도 지워져요[\s\S]*10분 안에 한 번 더 눌러/;
  assert.throws(() => g.gs.adminExport('582941', '2026-11'), ask);
  assert.deepEqual(mine(), ['수당', '50000'], '안내만 하고 그대로 둬요');
  g.setKst('2026-11-16 10:30');
  assert.throws(() => g.gs.adminExport('582941', '2026-11'), ask, '10분이 지나면 다시 물어요');
  g.setKst('2026-11-16 10:31');
  g.gs.adminExport('582941', '2026-11');
  assert.deepEqual(mine(), ['', ''], '한 번 더 누르면 새로 써요');
  type();
  assert.throws(() => g.gs.adminExport('582941', '2026-11'), ask, '새로 쓴 뒤에는 처음부터 다시 물어요');
  assert.throws(() => g.gs.adminExport(MGR, '2026-11'), /관리자/);
  // 시트 메뉴: [취소]면 그대로, [확인]이면 새로
  let answer = 'CANCEL';
  const asked = [];
  g.gs.SpreadsheetApp.getUi = () => ({ Button: { OK: 'OK', CANCEL: 'CANCEL' }, ButtonSet: { OK_CANCEL: 'OK_CANCEL', OK: 'OK' }, alert: (t, m) => { asked.push(m); return answer; } });
  g.gs.menuExportThis();
  assert.match(asked[0], /'정산 2026-11' 시트가 이미 있어요\. [\s\S]*직접 적은 칸과 메모도 지워져요/);
  assert.deepEqual(mine(), ['수당', '50000']);
  answer = 'OK';
  g.gs.menuExportThis();
  assert.deepEqual(mine(), ['', '']);
  g.gs.menuExportPrev();
  assert.equal(asked.length, 2, '처음 만드는 달은 안 물어요');
  assert.ok(g.sheet('정산 2026-10'));
});

test('사장님이 시트에서 출근 시간을 고치면 지각·차감이 다시 계산돼요', () => {
  const g = fresh();
  g.setKst('2026-11-16 10:30');
  punch(g, '김민우', '0123', 'in');
  const log = g.sheet('출퇴근기록');
  assert.equal(log.rowDisplay(2)[7], '30');
  // 사장님이 손으로 10:05로 고침 (텍스트 칸이라 글자 그대로 들어가요)
  log.getRange(2, 6).setValue('10:05');
  g.gs.onEdit({ range: log.getRange(2, 6) });
  const row = log.rowDisplay(2);
  assert.equal(row[7], '5');
  assert.equal(row[10], '1,000');
});

test('시트 칸 서식이 시간으로 바뀌어 있어도(오전/오후 표시) 제대로 읽어요', () => {
  const g = fresh();
  g.setKst('2026-11-16 10:00');
  punch(g, '김민우', '0123', 'in');
  const log = g.sheet('출퇴근기록');
  log.setFmt(2, 6, ''); // 누가 서식을 '자동'으로 바꿈
  log.getRange(2, 6).setValue('10:20');
  assert.equal(log.rowDisplay(2)[5], '오전 10:20:00');
  g.gs.onEdit({ range: log.getRange(2, 6) });
  assert.equal(log.rowDisplay(2)[7], '20');
  g.setKst('2026-11-16 20:00');
  assert.equal(punch(g, '김민우', '0123', 'out').late, 20);
});

test('미출근 메일: 기준 시간이 지나면 한 번만 보내요', () => {
  const g = fresh({ email: 'owner@example.com' });
  g.setKst('2026-11-16 10:05');
  g.gs.checkMissing();
  assert.equal(g.mails.length, 0, '아직 10분 안 지남');
  g.setKst('2026-11-16 10:10');
  g.gs.checkMissing();
  assert.equal(g.mails.length, 1);
  assert.match(g.mails[0].body, /김민우 \(출근 예정 10:00\)/);
  assert.doesNotMatch(g.mails[0].body, /이지은/);
  g.setKst('2026-11-16 10:20');
  g.gs.checkMissing();
  assert.equal(g.mails.length, 1, '같은 날 같은 사람은 한 번만');
  g.setKst('2026-11-16 12:15');
  punch(g, '이지은', '5678', 'in');
  g.gs.checkMissing();
  assert.equal(g.mails.length, 1, '찍은 사람은 메일 안 감');

  const quiet = fresh();
  quiet.setKst('2026-11-16 10:30');
  quiet.gs.checkMissing();
  assert.equal(quiet.mails.length, 0, '알림이메일이 비어 있으면 안 보냄');
});

test('기록이 1000줄을 넘어도 계속 써져요', () => {
  const g = fresh();
  const log = g.sheet('출퇴근기록');
  const filler = Array.from({ length: 998 }, (_, i) => ['2026-10-01', '수', 'x' + i, '', '', '10:00', '20:00', '', '', 600, '', '', '', '']);
  log.getRange(2, 1, filler.length, 14).setNumberFormats(filler.map(() => g.gs.LOG_FMT)).setValues(filler);
  assert.equal(log.getLastRow(), 999);
  g.setKst('2026-11-16 10:00');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-16 12:00');
  punch(g, '이지은', '5678', 'in');
  assert.equal(log.getLastRow(), 1001);
  const last = log.rowDisplay(1001);
  assert.equal(last[2], '이지은');
  assert.equal(last[0], '2026-11-16', '새로 늘어난 줄도 날짜가 글자 그대로 보여요');
  assert.equal(last[5], '12:00', '새로 늘어난 줄도 시간이 글자 그대로 보여요');
});

test('시트 메뉴용 함수는 웹 화면에서 부르면 막혀요', () => {
  const g = fresh();
  assert.throws(() => g.gs.menuExportThis(), /getUi/);
  assert.equal(g.sheet('정산 2026-11'), null);
});

test('폰 등록: 처음 찍은 폰이 등록되고, 그 폰으로만 찍혀요', () => {
  const g = fresh();
  g.setKst('2026-11-16 09:58');
  punch(g, '김민우', '0123', 'in');
  const staff = g.sheet('직원');
  assert.match(staff.rowDisplay(2)[12], /^#aaaaaaaaaaaaaaaa iPhone 사파리 · 11\/16 등록$/);

  g.setKst('2026-11-16 20:00');
  assert.equal(punch(g, '김민우', '0123', 'out').time, '20:00', '같은 폰은 통과');
});

test('동료 폰으로 대신 찍기: 다른 직원 폰이면 거절하고 기록·메일', () => {
  const g = fresh({ email: 'owner@example.com' });
  g.setKst('2026-11-16 09:58');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-16 12:01');
  // 김민우가 이지은 비밀번호를 알고 자기 폰으로 대신 찍으려 함
  assert.throws(() => punch(g, '이지은', '5678', 'in', NEAR, PHONE['김민우']), /김민우 님 폰으로 등록돼 있어요/);
  assert.equal(g.gs.getToday('이지은').tIn, '', '출근이 안 찍혀요');
  assert.deepEqual(suspects(g).at(-1).slice(1, 3), ['이지은', '다른 직원 폰']);
  assert.match(suspects(g).at(-1)[3], /김민우 님 폰으로 찍으려 함/);
  assert.equal(g.mails.length, 1);
  assert.match(g.mails[0].subject, /이지은 · 다른 직원 폰/);
  assert.equal(g.sheet('직원').rowDisplay(3)[12], '', '이지은 폰으로 등록되지도 않아요');
});

test('새 폰: 거절 → 사장님 승인 → 새 폰만 통과, 예전 폰은 거절', () => {
  const g = fresh({ email: 'owner@example.com' });
  g.setKst('2026-11-16 09:58');
  punch(g, '김민우', '0123', 'in');

  const NEW = 'eeeeeeeeeeeeeeee';
  g.setKst('2026-11-17 09:59');
  assert.throws(() => punch(g, '김민우', '0123', 'in', NEAR, NEW, 'Android 크롬'), /새 폰 승인을 요청했어요/);
  assert.throws(() => punch(g, '김민우', '0123', 'in', NEAR, NEW, 'Android 크롬'), /새 폰 승인/);
  assert.equal(g.mails.length, 1, '같은 폰으로 여러 번 눌러도 메일은 한 번');
  assert.equal(suspects(g).filter((s) => s[2] === '새 폰 승인 요청').length, 2, '시도는 매번 남아요');
  assert.match(suspects(g).at(-1)[3], /Android 크롬 \(등록된 폰: iPhone 사파리\)/);

  const today = g.gs.adminToday('582941');
  assert.equal(today.pending.length, 1);
  assert.equal(today.pending[0].name, '김민우');
  assert.match(today.pending[0].label, /Android 크롬 · 11\/17 09:59 요청/);
  assert.equal(today.suspects.length, 2);

  const after = g.gs.adminDevice('582941', '김민우', true);
  assert.equal(after.pending.length, 0);
  assert.match(after.devices.find((d) => d.name === '김민우').label, /Android 크롬 · 11\/17 승인/);
  assert.equal(g.sheet('직원').rowDisplay(2)[13], '', '요청 칸은 비워져요');

  g.setKst('2026-11-17 10:02');
  assert.equal(punch(g, '김민우', '0123', 'in', NEAR, NEW).late, 2);
  g.setKst('2026-11-17 20:00');
  assert.throws(() => punch(g, '김민우', '0123', 'out', NEAR, PHONE['김민우']), /등록된 폰이 아니에요/);
});

test('새 폰 거절, 관리자 비밀번호 틀림', () => {
  const g = fresh();
  g.setKst('2026-11-16 09:58');
  punch(g, '김민우', '0123', 'in');
  assert.throws(() => punch(g, '김민우', '0123', 'out', NEAR, 'ffffffffffffffff', 'Android 크롬')); // 다른 종류 폰(아이폰 같은 종류면 자동으로 바뀌어요)
  assert.throws(() => g.gs.adminDevice('1111', '김민우', false), /관리자 비밀번호/);
  assert.equal(suspects(g).at(-1)[2], '관리자 비밀번호 틀림');
  g.gs.adminDevice('582941', '김민우', false);
  assert.equal(g.gs.adminToday('582941').pending.length, 0);
  assert.match(g.sheet('직원').rowDisplay(2)[12], /aaaaaaaaaaaaaaaa/, '등록폰은 그대로');
  assert.throws(() => g.gs.adminDevice('582941', '김민우', true), /승인 대기 중인 폰이 없어요/);
});

test('다른 직원 폰을 승인하려 하면 막아요', () => {
  const g = fresh();
  g.setKst('2026-11-16 09:58');
  punch(g, '김민우', '0123', 'in');
  punch(g, '이지은', '5678', 'in', NEAR, PHONE['이지은']);
  // 이지은 줄에 김민우 폰 번호로 요청이 생긴 상황(시트를 손으로 고친 경우 등)
  g.sheet('직원').getRange(3, 14).setValue('#aaaaaaaaaaaaaaaa iPhone 사파리 · 11/16 12:00 요청');
  assert.throws(() => g.gs.adminDevice('582941', '이지은', true), /김민우 님 폰으로 등록돼 있어서/);
});

test('폰 번호가 없으면(시크릿 모드 등) 거절, 폰확인=안함이면 통과', () => {
  const g = fresh();
  g.setKst('2026-11-16 09:58');
  assert.throws(() => punch(g, '김민우', '0123', 'in', NEAR, ''), /시크릿/);
  assert.equal(suspects(g).at(-1)[2], '폰 확인 안 됨');
  g.gs.setSetting_('폰확인', '안함');
  assert.equal(punch(g, '김민우', '0123', 'in', NEAR, '').time, '09:58');
});

test('의심기록: 비밀번호 틀림, 매장 밖, 위치 없음, 기록만 모드의 매장 밖', () => {
  const g = fresh();
  g.setKst('2026-11-16 09:50');
  assert.throws(() => punch(g, '김민우', '9999', 'in'));
  assert.throws(() => punch(g, '김민우', '0123', 'in', FAR));
  assert.throws(() => punch(g, '김민우', '0123', 'in', null));
  const s = suspects(g);
  assert.deepEqual(s.map((x) => x[2]), ['비밀번호 틀림', '매장 밖', '위치 없음']);
  assert.equal(s[0][0], '2026-11-16 09:50');
  assert.match(s[1][3], /가장 가까운 매장\(왕십리\)에서 1\.5km \(GPS 오차 20m\)/);

  g.gs.setSetting_('위치확인', '기록만');
  g.setKst('2026-11-16 09:55');
  assert.equal(punch(g, '김민우', '0123', 'in', FAR).time, '09:55');
  assert.equal(suspects(g).at(-1)[2], '매장 밖에서 찍음');
  assert.equal(g.gs.adminToday('582941').suspects[0].kind, '매장 밖에서 찍음', '최근 것이 위에');
});

test('의심기록: 기록만 모드의 매장 밖은 출퇴근 줄을 쓴 뒤에 남겨요(잠깐 밀려 화면이 다시 보내도 한 줄 · 이미 출근이라 막히면 안 남김)', () => {
  const g = fresh();
  g.gs.setSetting_('위치확인', '기록만');
  g.setKst('2026-11-16 09:55');
  // 비밀번호 확인(짧은 잠금)은 지나고, 기록을 쓰는 30초 잠금만 한 번 못 잡아요(11시처럼 사람이 몰림)
  const ls = g.gs.LockService;
  let busy = 1;
  g.gs.LockService = { getScriptLock: () => { const l = ls.getScriptLock(); return { waitLock: (ms) => l.waitLock(ms), tryLock: (ms) => (ms === 30000 && busy-- > 0 ? false : l.tryLock(ms)), releaseLock: () => l.releaseLock() }; } };
  const outside = () => suspects(g).filter((x) => x[2] === '매장 밖에서 찍음');
  assert.throws(() => punch(g, '김민우', '0123', 'in', FAR), /잠깐 밀렸어요/);
  assert.equal(busy, 0, '30초 잠금에서 밀렸어요');
  assert.equal(outside().length, 0, '기록을 못 썼으면 아직 안 남겨요');
  assert.equal(punch(g, '김민우', '0123', 'in', FAR).time, '09:55'); // 화면이 1.2초 뒤 같은 몸으로 다시 보내요
  assert.equal(outside().length, 1, '한 번 누른 건 한 줄');
  assert.match(outside()[0][3], /^가장 가까운 매장\(왕십리\)에서 1\.5km \(GPS 오차 20m\), 기록만 모드라 통과$/);
  assert.equal(outside()[0][1], '김민우');
  // 이미 출근을 찍어서 막히면 남기지 않아요(통과가 아니에요)
  g.gs.LockService = ls;
  g.setKst('2026-11-16 10:05');
  assert.throws(() => punch(g, '김민우', '0123', 'in', FAR), /이미 09:55에 출근/);
  assert.equal(outside().length, 1);
  // 퇴근은 찍힌 뒤에 남아요
  g.setKst('2026-11-16 20:00');
  assert.equal(punch(g, '김민우', '0123', 'out', FAR).time, '20:00');
  assert.equal(outside().length, 2);
  // 휴무표에 적힌 지원 매장으로 바꿔 적는 날(위치로 매장을 모름)도 그대로 남아요
  g.gs.setMark_('2026-11-17', '김민우', () => '가산');
  g.setKst('2026-11-17 11:55');
  assert.equal(punch(g, '김민우', '0123', 'in', FAR).support, '가산');
  assert.equal(outside().length, 3);
  assert.match(outside()[2][3], /^가장 가까운 매장\(왕십리\)에서 1\.5km .*기록만 모드라 통과$/);
});

test('예전 버전 시트에 setup을 다시 돌리면 등록폰 칸과 의심기록 탭이 생겨요', () => {
  const g = createGas({ now: Date.parse('2026-11-16T09:00:00+09:00') });
  const old = g.book.insertSheet('직원');
  old.getRange(1, 1, 2, 11).setValues([
    ['이름', 'PIN', '시급', '월', '화', '수', '목', '금', '토', '일', '재직'],
    ['김민우', '1234', 12000, '10:00-20:00', '', '', '', '', '', '', ''],
  ]);
  g.gs.setup();
  assert.deepEqual(plain(old.rowDisplay(1).slice(11, 14)), ['매장', '등록폰', '새폰요청'], '없는 칸은 오른쪽 끝에 붙어요');
  assert.ok(g.sheet('의심기록'));
  assert.ok(g.sheet('매장'));
  const kim = g.gs.staff_()[0];
  assert.equal(kim.name, '김민우', '기존 직원은 그대로');
  assert.equal(kim.pin, '1234', '칸 순서가 달라도 머리글 이름으로 읽어요');
  assert.equal(kim.week[1], '10:00-20:00');
});

/* ───── 정정·휴무·대타 요청, 텔레그램 ───── */

const req = (g, name, pin, kind, extra = {}) => g.gs.makeRequest({ name, pin, kind, ...extra });
const reqRows = (g) => {
  const sh = g.sheet('요청');
  const out = [];
  for (let r = 2; r <= sh.getLastRow(); r++) out.push(sh.rowDisplay(r));
  return out;
};
// 휴무표 그날 칸
const mark = (g, name, date) => { g.gs.GRID_ = {}; return g.gs.dayMark_(name, date); };
const changeRows = (g) => {
  const sh = g.sheet('근무변경');
  const out = [];
  for (let r = 2; r <= sh.getLastRow(); r++) out.push(sh.rowDisplay(r).slice(0, 4));
  return out;
};

test('정정 요청: 퇴근을 깜빡함 → 사장님 승인 → 기록에 반영', () => {
  const g = fresh({ email: 'owner@example.com' });
  g.setKst('2026-11-16 10:03');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-17 09:40');
  const r = req(g, '김민우', '0123', 'fix', { date: '2026-11-16', type: 'out', time: '20:05', reason: '마감하다 깜빡함' });
  assert.equal(r.mine.length, 1);
  assert.equal(r.mine[0].state, '대기');
  assert.equal(r.mine[0].what, '퇴근 20:05');
  assert.equal(g.mails.length, 1);
  assert.match(g.mails[0].subject, /\[왕십리\] 김민우 · 기록 정정 요청/);
  assert.match(g.mails[0].body, /사유: 마감하다 깜빡함/);

  const t = g.gs.adminToday('582941');
  assert.equal(t.requests.length, 1);
  assert.equal(t.requests[0].before, '', '퇴근 기록이 원래 없었어요');
  g.gs.adminRequest('582941', t.requests[0].id, true);

  const row = g.sheet('출퇴근기록').rowDisplay(2);
  assert.equal(row[6], '20:05');
  assert.equal(row[9], String(20 * 60 + 5 - (10 * 60 + 3)), '근무시간이 다시 계산돼요');
  assert.match(row[13], /정정 승인: 퇴근 20:05 마감하다 깜빡함/);
  assert.equal(reqRows(g)[0][7], '승인');
  assert.equal(g.gs.adminToday('582941').requests.length, 0);
});

test('정정 요청: 출근 시간 고치기(이전 시간 남김), 기록이 없던 날도 새로 만들어요', () => {
  const g = fresh();
  g.setKst('2026-11-16 10:30');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-18 12:00');
  req(g, '김민우', '0123', 'fix', { date: '2026-11-16', type: 'in', time: '09:58', reason: '폰이 꺼져서 늦게 찍음' });
  req(g, '김민우', '0123', 'fix', { date: '2026-11-17', type: 'in', time: '10:00', reason: '출근 깜빡' });
  const ids = g.gs.adminToday('582941').requests.map((x) => x.id);
  assert.equal(g.gs.adminToday('582941').requests[0].before, '10:30');
  ids.forEach((id) => g.gs.adminRequest('582941', id, true));
  const log = g.sheet('출퇴근기록');
  const d16 = log.rowDisplay(2);
  assert.equal(d16[5], '09:58');
  assert.equal(d16[7], '', '지각이 없어졌어요');
  assert.match(d16[13], /이전 10:30/);
  const d17 = log.rowDisplay(3);
  assert.deepEqual(d17.slice(0, 6), ['2026-11-17', '화', '김민우', '10:00', '20:00', '10:00']);
});

test('정정 요청 검사: 미래, 14일 넘음, 사유 없음, 같은 요청 중복, 비밀번호', () => {
  const g = fresh();
  g.setKst('2026-11-18 12:00');
  assert.throws(() => req(g, '김민우', '0123', 'fix', { date: '2026-11-18', type: 'out', time: '20:00', reason: 'x' }), /아직 지나지 않은 시간/);
  assert.throws(() => req(g, '김민우', '0123', 'fix', { date: '2026-11-19', type: 'out', time: '10:00', reason: 'x' }), /14일 전까지/);
  assert.throws(() => req(g, '김민우', '0123', 'fix', { date: '2026-11-01', type: 'out', time: '10:00', reason: 'x' }), /14일 전까지/);
  assert.throws(() => req(g, '김민우', '0123', 'fix', { date: '2026-11-17', type: 'out', time: '20:00', reason: ' ' }), /사유/);
  assert.throws(() => req(g, '김민우', '0123', 'fix', { date: '2026-11-17', type: 'out', time: '8시', reason: 'x' }), /시간을 넣어/);
  assert.throws(() => req(g, '김민우', '1111', 'fix', { date: '2026-11-17', type: 'out', time: '20:00', reason: 'x' }), /비밀번호/);
  req(g, '김민우', '0123', 'fix', { date: '2026-11-17', type: 'out', time: '20:00', reason: 'x' });
  assert.throws(() => req(g, '김민우', '0123', 'fix', { date: '2026-11-17', type: 'out', time: '20:10', reason: 'x' }), /이미 있어요/);
  req(g, '김민우', '0123', 'fix', { date: '2026-11-17', type: 'in', time: '10:00', reason: 'x' }); // 출근은 따로 돼요
  assert.equal(reqRows(g).length, 2);
});

test('오전·오후를 잘못 고른 시각(퇴근이 출근보다 빠름)은 막아요: 정정 요청·승인·사장님이 넣는 시간 모두. 자정을 넘긴 퇴근(새벽 5시 전)은 돼요', () => {
  const g = v3();
  const fix = (date, type, time) => req(g, '김민우', '0123', 'fix', { date, type, time, reason: '깜빡함', to: 'admin' });
  const row = (date) => { g.gs.MEMO_ = {}; return g.gs.findLog_(g.sheet('출퇴근기록'), date, '김민우').vals.slice(5, 10).map(String); };
  const ok = (r) => g.gs.adminRequest('582941', r[0], true);
  const slip = /퇴근\(08:30\)이 출근\(10:00\)보다 빨라요\. 오전·오후를 확인해 주세요\./;
  g.setKst('2026-11-18 10:00');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-19 10:00');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-19 20:00');
  punch(g, '김민우', '0123', 'out');
  // 1) 오후 8:30을 오전 8:30으로 고른 퇴근 정정: 22시간 30분 일한 걸로 적히지 않게 보낼 때 막아요
  assert.throws(() => fix('2026-11-18', 'out', '08:30'), slip);
  assert.throws(() => fix('2026-11-19', 'in', '22:00'), /아직 지나지 않은/);
  g.setKst('2026-11-20 09:00');
  assert.throws(() => fix('2026-11-19', 'in', '22:00'), /퇴근\(20:00\)이 출근\(22:00\)보다 빨라요/, '거꾸로 출근을 늦게 고쳐도');
  assert.equal(reqRows(g).length, 0);
  // 2) 사장님 [퇴근 시간 넣기]
  assert.throws(() => g.gs.adminSetTime('582941', '김민우', '2026-11-18', 'out', '08:30'), slip);
  // 3) 예전 코드일 때 이미 보내 둔 요청은 승인할 때 막고, 기록은 그대로예요
  fix('2026-11-18', 'out', '20:30');
  g.sheet('요청').getRange(2, 6).setValue('퇴근 08:30');
  assert.throws(() => ok(reqRows(g)[0]), slip);
  assert.deepEqual(row('2026-11-18'), ['10:00', '', '', '', '']);
  assert.equal(reqRows(g)[0][7], '대기');
  g.gs.adminRequest('582941', reqRows(g)[0][0], false);
  // 4) 자정을 넘긴 퇴근은 그대로 돼요(14시간 20분)
  fix('2026-11-18', 'out', '00:20');
  ok(reqRows(g).at(-1));
  assert.deepEqual(row('2026-11-18'), ['10:00', '00:20', '', '', '860']);
  // 5) 저녁에 [퇴근] 대신 [출근]을 누른 날(20:05): 출근 10:00·퇴근 20:00을 함께 고칠 수 있어요. 퇴근을 먼저 승인해도 돼요
  g.setKst('2026-11-23 20:05');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-24 09:00');
  assert.throws(() => fix('2026-11-23', 'out', '20:00'), /퇴근\(20:00\)이 출근\(20:05\)보다 빨라요[\s\S]*출근 기록이 틀렸으면 출근 정정을 먼저 보내주세요/);
  fix('2026-11-23', 'in', '10:00');
  fix('2026-11-23', 'out', '20:00');
  const [a, b] = reqRows(g).slice(-2);
  ok(b);
  ok(a);
  assert.deepEqual(row('2026-11-23'), ['10:00', '20:00', '', '', '600']);
  // 6) 사장님이 넣을 때도 같이 기다리는 출근 정정을 봐요
  g.setKst('2026-11-24 20:05');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-25 09:00');
  fix('2026-11-24', 'in', '10:00');
  g.gs.adminSetTime('582941', '김민우', '2026-11-24', 'out', '20:00');
  ok(reqRows(g).at(-1));
  assert.deepEqual(row('2026-11-24'), ['10:00', '20:00', '', '', '600']);
});

test('사장님이 넣은 시간이 막히면(퇴근이 출근보다 빠름) 틀린 기록을 어디서 고치는지도 알려줘요. 그대로 하면 들어가요', () => {
  const g = v3();
  const put = (which, time) => { g.gs.MEMO_ = {}; return g.gs.adminSetTime('582941', '김민우', '2026-11-18', which, time); };
  const log = () => { g.gs.MEMO_ = {}; return g.gs.findLog_(g.sheet('출퇴근기록'), '2026-11-18', '김민우'); };
  const tip = (bad, side) => new RegExp(bad + '보다 빨라요\\. 오전·오후를 확인해 주세요\\. ' + side + ' 기록이 틀렸으면 시트 \\[출퇴근기록\\]에서 그날 칸을 먼저 고쳐 주세요\\. ' +
    '그날 기다리는 정정 요청이 있으면 먼저 승인하거나 거절해 주세요\\.');
  // 퇴근하면서 [출근]을 누른 날(20:05)
  g.setKst('2026-11-18 20:05');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-19 09:00');
  assert.throws(() => put('out', '20:00'), tip('출근\\(20:05\\)', '출근'));
  g.sheet('출퇴근기록').getRange(log().row, 6).setValue('10:00'); // F열 = 출근
  // 직원이 잘못 고른 정정(밤 10시 출근)이 기다리고 있으면 그것부터 거절해요
  req(g, '김민우', '0123', 'fix', { date: '2026-11-18', type: 'in', time: '22:00', reason: '깜빡함', to: 'admin' });
  assert.throws(() => put('out', '20:00'), tip('출근\\(22:00\\)', '출근'));
  g.gs.adminRequest('582941', reqRows(g)[0][0], false);
  put('out', '20:00');
  assert.deepEqual(log().vals.slice(5, 10).map(String), ['10:00', '20:00', '', '', '600']);
  // 출근 시간을 넣을 때는 퇴근 칸을 보라고 해요
  assert.throws(() => put('in', '22:00'), tip('출근\\(22:00\\)', '퇴근'));
});

test('휴무 요청: 승인하면 휴무표 그날 칸에 휴무가 들어가요, 거절·취소', () => {
  const g = fresh();
  g.setKst('2026-11-16 15:00');
  assert.throws(() => req(g, '김민우', '0123', 'off', { date: '2026-11-21', reason: '병원' }), /원래 근무가 없는 날/); // 토요일
  assert.throws(() => req(g, '김민우', '0123', 'off', { date: '2026-11-15', reason: '병원' }), /지난 날짜는 휴무표에 '결근'으로 적힌 날만/);
  assert.throws(() => req(g, '김민우', '0123', 'off', { date: '2026-11-20', reason: '' }), /사유/);
  req(g, '김민우', '0123', 'off', { date: '2026-11-20', reason: '병원' });
  assert.throws(() => req(g, '김민우', '0123', 'swap', { date: '2026-11-20' }), /이미 휴무 요청/);

  const id = g.gs.adminToday('582941').requests[0].id;
  g.gs.adminRequest('582941', id, true);
  assert.equal(mark(g, '김민우', '2026-11-20'), '휴무');
  assert.equal(changeRows(g).length, 0, '근무변경은 안 건드려요');
  g.setKst('2026-11-20 09:00');
  assert.equal(g.gs.getToday('김민우').sIn, '', '그날은 휴무');
  assert.throws(() => g.gs.adminRequest('582941', id, false), /이미 승인된/);

  g.setKst('2026-11-16 15:00');
  const r2 = req(g, '김민우', '0123', 'off', { date: '2026-11-19', reason: '가족 행사' });
  g.gs.adminRequest('582941', r2.mine[0].id, false);
  const r3 = req(g, '김민우', '0123', 'off', { date: '2026-11-18', reason: '개인 사정' });
  const after = g.gs.cancelRequest('김민우', '0123', r3.mine[0].id);
  assert.deepEqual(plain(after.mine.map((x) => x.state)), ['취소', '거절', '승인']);
  assert.equal(mark(g, '김민우', '2026-11-19'), '', '거절은 휴무표를 안 바꿔요');
  assert.equal(mark(g, '김민우', '2026-11-18'), '', '취소도 휴무표를 안 바꿔요');
});

test('월차·반차 신청: 승인하면 휴무표에 그대로 적혀요', () => {
  const g = fresh({ email: 'owner@example.com' });
  g.setKst('2026-11-16 15:00');
  const a = req(g, '김민우', '0123', 'off', { offType: '월차', date: '2026-11-19', reason: '병원' });
  assert.equal(a.mine[0].kind, '월차');
  assert.match(g.mails.at(-1).subject, /김민우 · 월차 요청/);
  assert.match(g.mails.at(-1).body, /10:00-20:00 근무 → 월차/);
  const b = req(g, '김민우', '0123', 'off', { offType: '반차', date: '2026-11-20', reason: '오후 병원' });
  assert.throws(() => req(g, '김민우', '0123', 'off', { offType: '휴무', date: '2026-11-20', reason: 'x' }), /이미 반차 요청/);
  g.gs.adminRequest('582941', a.mine[0].id, true);
  g.gs.adminRequest('582941', b.mine[0].id, true);
  assert.equal(mark(g, '김민우', '2026-11-19'), '월차');
  assert.equal(mark(g, '김민우', '2026-11-20'), '반차');
  g.setKst('2026-11-20 13:30');
  const t = g.gs.getToday('김민우');
  assert.equal(t.sIn, '', '반차 날은 지각을 안 봐요');
  assert.equal(punch(g, '김민우', '0123', 'in').late, 0);
});

test('대타: 구함 → 동료 수락 → 사장님 승인 → 두 사람 근무표가 바뀌어요', () => {
  const g = fresh({ email: 'owner@example.com' });
  g.setKst('2026-11-16 15:00');
  // 11/20(금) 김민우(왕십리) 10:00-20:00 → 이지은(가산)이 대신. 다른 매장 대타라서 시간을 합치지 않고
  // 이지은의 가산 12:00-21:00 근무는 빠지고 왕십리 10:00-20:00만 일해요(같은 매장 대타의 합치기는 f4 테스트에서 봐요)
  const a = req(g, '김민우', '0123', 'swap', { date: '2026-11-20', reason: '집안일' });
  assert.equal(a.mine[0].what, '10:00-20:00');
  assert.match(g.mails.at(-1).subject, /김민우 · 대타 구하는 중/);

  assert.throws(() => g.gs.adminRequest('582941', a.mine[0].id, true), /아직 대타를 해줄 동료가 없어요/);

  const seen = g.gs.getRequests('이지은', '5678');
  assert.equal(seen.swaps.length, 1);
  assert.equal(seen.swaps[0].reason, '', '동료에게는 사유를 안 보여줘요');
  assert.equal(g.gs.getRequests('김민우', '0123').swaps.length, 0, '내 요청은 대타 목록에 안 떠요');
  assert.throws(() => g.gs.takeSwap('김민우', '0123', a.mine[0].id), /본인 요청/);

  const b = g.gs.takeSwap('이지은', '5678', a.mine[0].id);
  assert.equal(b.mine[0].taker, '이지은');
  assert.equal(b.swaps.length, 0);
  assert.match(g.mails.at(-1).subject, /대타 수락/);
  assert.match(g.mails.at(-1).body, /이지은 님은 그날 원래 가산 12:00-21:00 근무예요\. 승인하면 가산 근무는 빠지고 왕십리에서 일해요/);
  assert.throws(() => g.gs.takeSwap('박퇴사', '9999', a.mine[0].id), /명단에 없는/);

  const t = g.gs.adminToday('582941').requests[0];
  assert.equal(t.state, '수락');
  assert.match(t.note, /가산 근무는 빠지고 왕십리에서 일해요/);
  g.gs.adminRequest('582941', t.id, true);
  assert.equal(mark(g, '김민우', '2026-11-20'), '휴무', '요청한 사람은 휴무표에 휴무');
  assert.equal(mark(g, '이지은', '2026-11-20'), '대타 왕십리', '다른 매장 대타는 휴무표에 대타 + 간 매장');
  assert.deepEqual(plain(changeRows(g)), [
    ['2026-11-20', '이지은', '10:00-20:00', '김민우 님 대신 대타 (왕십리 근무, 원래 가산 12:00-21:00 근무는 빠짐)'],
  ], '대타 시간은 근무변경에');
  g.setKst('2026-11-20 09:00');
  assert.equal(g.gs.getToday('이지은').sIn, '10:00');
  assert.equal(g.gs.getToday('김민우').sIn, '');
});

test('대타: 수락한 사람이 취소하면 다시 구하는 중, 요청자가 취소하면 끝', () => {
  const g = fresh();
  g.setKst('2026-11-16 15:00');
  const a = req(g, '이지은', '5678', 'swap', { date: '2026-11-17' }); // 화요일 12:00-21:00
  const id = a.mine[0].id;
  g.gs.takeSwap('김민우', '0123', id);
  g.gs.cancelRequest('김민우', '0123', id);
  assert.equal(g.gs.getRequests('김민우', '0123').swaps.length, 1, '다시 대타 목록에 떠요');
  g.gs.cancelRequest('이지은', '5678', id);
  assert.equal(g.gs.getRequests('김민우', '0123').swaps.length, 0);
  assert.throws(() => g.gs.takeSwap('김민우', '0123', id), /끝난 요청/);
});

test('대타로 받은 휴무는 취소 요청을 막고 까닭을 말해요(대신 근무하기로 한 사람이 그대로 남아 헛걸음하지 않게). 대타를 없앤 뒤와 그냥 휴무는 돼요', () => {
  const g = v3();
  tgOn(g, { 김민우: '9002', 최유나: '9006' });
  g.setKst('2026-11-16 10:00');
  const last = () => reqRows(g).at(-1)[0];
  const cancel = (date) => req(g, '김민우', '0123', 'cancel', { date, to: 'admin' });
  // 김민우(왕십리)가 구한 11/20 대타를 최유나(가산)가 맡아 승인됨
  const swap = (date) => {
    req(g, '김민우', '0123', 'swap', { date, reason: '집안일', to: 'admin' });
    g.gs.takeSwap('최유나', '1357', last());
    g.gs.adminRequest('582941', last(), true);
  };
  swap('2026-11-20');
  assert.deepEqual([mark(g, '김민우', '2026-11-20'), mark(g, '최유나', '2026-11-20')], ['휴무', '대타 왕십리']);
  const n = reqRows(g).length;
  assert.throws(() => cancel('2026-11-20'), /11\/20은 대타로 받은 휴무예요\. 최유나 님이 대신 근무하기로 했으니[\s\S]*사장님께 말해 주세요/);
  assert.equal(reqRows(g).length, n, '요청이 안 생겨요');
  // 예전 코드 때 이미 보낸 요청은 승인할 때 막고, 무엇을 먼저 할지 말해요
  g.sheet('요청').appendRow(['옛취소1', '2026-11-16 10:00', '김민우', '취소', '2026-11-20', '휴무 취소', '', '대기', '', '', '관리자', '', '']);
  assert.throws(() => g.gs.adminRequest('582941', '옛취소1', true), /대타로 받은 휴무예요[\s\S]*두 사람 다 근무로 남아요[\s\S]*\[근무변경\] 탭에서 최유나 님 그날 대타 줄을 지우고[\s\S]*거절해 주세요/);
  assert.deepEqual([mark(g, '김민우', '2026-11-20'), mark(g, '최유나', '2026-11-20')], ['휴무', '대타 왕십리']);
  // 그대로 따라 하면: 대타 줄을 지우고 칸을 지운 뒤에는 승인돼요
  const ch = g.sheet('근무변경');
  for (let r = ch.getLastRow(); r > 1; r--) if (ch.rowDisplay(r)[1] === '최유나') ch.deleteRow(r);
  g.gs.adminSetMark('582941', '2026-11', '최유나', 20, '', '대타 왕십리');
  assert.match(sentTo(g, 9006).at(-1), /11\/20\(금\) '대타 왕십리' 표시를 지웠어요\. 그날은 12:00-21:00 근무예요/, '대타를 맡았던 사람도 알아요');
  g.gs.adminRequest('582941', '옛취소1', true);
  assert.equal(mark(g, '김민우', '2026-11-20'), '');
  assert.equal(g.gs.fmtSched_(g.gs.schedFor_(g.gs.findStaff_('김민우'), '2026-11-20')), '10:00-20:00');
  // 사장님이 대타 칸을 쉬는 말로 바꾼 날도 요청할 수 있어요
  swap('2026-11-24');
  g.gs.adminSetMark('582941', '2026-11', '최유나', 24, '휴무', '대타 왕십리');
  cancel('2026-11-24');
  g.gs.adminRequest('582941', last(), true);
  assert.equal(mark(g, '김민우', '2026-11-24'), '');
  // 대타와 상관없는 휴무 취소는 예전 그대로
  req(g, '김민우', '0123', 'off', { date: '2026-11-25', reason: '병원', to: 'admin' });
  g.gs.adminRequest('582941', last(), true);
  cancel('2026-11-25');
  g.gs.adminRequest('582941', last(), true);
  assert.equal(mark(g, '김민우', '2026-11-25'), '');
});

test('대타가 대신 근무하기로 한 휴무를 사장님이 [근무표]에서 지우면, 두 사람 다 근무가 됐다고 알려줘요. 쉬는 날에 대타를 맡은 사람은 휴무로 되돌리라고 해요', () => {
  const g = v3();
  g.setKst('2026-11-16 10:00');
  const set = (name, day, v) => { g.gs.MEMO_ = {}; return g.gs.adminSetMark('582941', '2026-11', name, day, v).done; };
  const hours = (name, day) => { g.gs.MEMO_ = {}; g.gs.GRID_ = {}; return g.gs.fmtSched_(g.gs.schedFor_(g.gs.findStaff_(name), '2026-11-' + day)); };
  const swap = (day) => {
    req(g, '김민우', '0123', 'swap', { date: '2026-11-' + day, reason: '집안일', to: 'admin' });
    const id = reqRows(g).at(-1)[0];
    g.gs.takeSwap('최유나', '1357', id);
    g.gs.adminRequest('582941', id, true);
  };
  const still = /대타를 맡은 최유나 님도 그대로 근무예요\. 안 나와도 되면 \[근무표\]에서 최유나 님 칸도 고쳐 주세요\(원래 쉬는 날이었으면 휴무\)\./;
  // 최유나는 11/20(금)에 휴무였는데 대타를 맡았어요
  g.gs.setMark_('2026-11-20', '최유나', () => '휴무');
  swap(20);
  assert.doesNotMatch(set('김민우', 20, '월차'), /그대로 근무예요/, '아직 쉬는 날이에요');
  assert.match(set('김민우', 20, ''), still);
  assert.deepEqual([hours('김민우', 20), hours('최유나', 20)], ['10:00-20:00', '10:00-20:00'], '두 사람 다 근무');
  assert.doesNotMatch(set('김민우', 20, '결근'), /그대로 근무예요/, '안 나온 날로 적을 때는 상관없어요');
  assert.match(set('김민우', 20, ''), still);
  // 안내대로 대타 칸을 휴무로 고치면 그 사람은 다시 쉬고, 그 뒤로는 안 물어요
  set('최유나', 20, '휴무');
  assert.equal(hours('최유나', 20), '');
  set('김민우', 20, '휴무');
  assert.doesNotMatch(set('김민우', 20, ''), /그대로 근무예요/);
  // 지난 날은 이미 끝난 일이라 안 붙여요
  swap(24);
  g.setKst('2026-11-25 10:00');
  assert.doesNotMatch(set('김민우', 24, ''), /그대로 근무예요/);
  // 취소 요청의 승인을 막을 때도 두 경우를 나눠 말해요. 쉬는 날이던 사람은 휴무로 바꾸면 바로 승인돼요(칸을 지우면 근무일이 돼서 그날 밤 '결근?'이 적혀요)
  g.gs.setMark_('2026-11-27', '최유나', () => '휴무');
  swap(27);
  g.sheet('요청').appendRow(['옛취소2', '2026-11-25 10:00', '김민우', '취소', '2026-11-27', '휴무 취소', '', '대기', '', '', '관리자', '', '']);
  g.gs.MEMO_ = {};
  assert.throws(() => g.gs.adminRequest('582941', '옛취소2', true), /최유나 님이 원래 쉬는 날이었으면 \[근무표\]에서 최유나 님 칸을 휴무로 바꾸고, 원래 근무하는 날이었으면 시트 \[근무변경\] 탭에서 최유나 님 그날 대타 줄을 지우고 \[근무표\]에서 그 칸을 지운 뒤 승인해 주세요/);
  set('최유나', 27, '휴무');
  g.gs.adminRequest('582941', '옛취소2', true);
  assert.deepEqual([hours('김민우', 27), hours('최유나', 27)], ['10:00-20:00', '']);
});

test('오늘 대타가 승인되면 이미 찍은 출근 기록의 예정 시간도 바뀌어요', () => {
  const g = fresh();
  g.setKst('2026-11-16 09:00');
  const a = req(g, '이지은', '5678', 'swap', { date: '2026-11-16' }); // 월 12:00-21:00
  g.gs.takeSwap('김민우', '0123', a.mine[0].id);
  g.setKst('2026-11-16 10:00');
  punch(g, '김민우', '0123', 'in');
  g.gs.adminRequest('582941', a.mine[0].id, true);
  const row = g.sheet('출퇴근기록').rowDisplay(2);
  assert.deepEqual(row.slice(2, 6), ['김민우', '12:00', '21:00', '10:00'], '다른 매장(가산) 대타: 가산 12:00-21:00만(왕십리 근무와 합치지 않아요)');
  g.setKst('2026-11-16 20:00');
  assert.equal(punch(g, '김민우', '0123', 'out').early, 60, '바뀐 퇴근 예정(21:00) 기준으로 조퇴 계산');
});

// 지원 가기로 한 날의 대타: 왕십리(10:00-20:00)의 김민우가 11/20(금)에는 가산(12:00-21:00)으로 지원 가기로 했어요
const COVER = '2026-11-20';
function coverWorld(cell = '가산') {
  const g = v3();
  tgOn(g, { 김민우: '9002', 박점장: '9005', 최유나: '9006' });
  g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
  g.setKst('2026-11-16 10:00');
  g.gs.setMark_(COVER, '김민우', () => cell);
  const last = () => reqRows(g).at(-1)[0];
  return {
    g,
    ask: (date = COVER) => req(g, '김민우', '0123', 'swap', { date, reason: '집안일', to: 'admin' }).mine[0].what,
    sees: (name, pin) => { const v = g.gs.getRequests(name, pin).swaps[0]; return v && plain([v.store, v.what, v.clash || null]); },
    take: (name, pin) => { // 화면처럼 목록에 보인 매장·시간을 같이 보내요
      const v = g.gs.getRequests(name, pin).swaps[0];
      return g.gs.takeSwap(name, pin, last(), '', v.store + ' ' + v.what);
    },
    card: () => g.gs.adminToday('582941').requests.find((q) => q.kind === '대타'),
    ok: () => g.gs.adminRequest('582941', last(), true),
    rows: (name) => plain(changeRows(g).filter((r) => r[1] === name).map((r) => [r[0], r[2], r[3]])),
    work: (name, pin, t1, t2, date = COVER, pos = GASAN) => { // pos(가산)에서 t1에 출근하고 t2에 퇴근 → 예정출근 · 예정퇴근 · 지각 · 조퇴 · 차감
      g.setKst(date + ' ' + t1);
      punch(g, name, pin, 'in', { ...pos, acc: 10 });
      g.setKst(date + ' ' + t2);
      punch(g, name, pin, 'out', { ...pos, acc: 10 });
      const v = g.gs.findLog_(g.sheet('출퇴근기록'), date, name).vals.map(String);
      return [v[3], v[4], v[7], v[8], v[10]];
    },
  };
}
const BOSS_PIN = '246813'; // 박점장(왕십리)

test('지원 가기로 한 날의 대타: 그날 일할 매장과 그 매장 시간으로 구하고, 맡은 사람이 그 매장에 제때 가면 지각이 아니에요', () => {
  const cases = [
    ['박점장', BOSS_PIN, '9005', { store: '왕십리', hours: '10:00-20:00' }, '대타 가산', '김민우 님 대신 대타 (가산 근무, 원래 왕십리 10:00-20:00 근무는 빠짐)',
      /박점장 님은 그날 원래 왕십리 10:00-20:00 근무예요\. 승인하면 왕십리 근무는 빠지고 가산에서 일해요/],
    ['최유나', '1357', '9006', null, '대타', '김민우 님 대신 대타 (원래 12:00-21:00 근무와 합침)', /최유나 님은 그날 원래 12:00-21:00 근무라서/],
  ];
  for (const [name, pin, chat, clash, cell, memo, note] of cases) {
    const w = coverWorld(), g = w.g;
    assert.equal(w.ask(), '가산 12:00-21:00', '요청 내용: 그날 일할 매장과 그 매장 시간');
    assert.match(sentTo(g, '9005').at(-1), /동료가 대타를 구해요\n11\/20\(금\) 가산 12:00-21:00 · 김민우 님 대신/);
    assert.deepEqual(w.sees(name, pin), ['가산', '12:00-21:00', clash], name + ' 화면의 대타 목록');
    w.take(name, pin);
    assert.match(sentTo(g, '9002').at(-1), /대타를 구했어요\n11\/20\(금\) 가산 12:00-21:00 → /);
    assert.match(sentTo(g, '555').at(-1), note);
    const card = w.card();
    assert.deepEqual([card.store, card.what], ['왕십리', '가산 12:00-21:00'], '승인 카드');
    assert.match(card.note, note);
    assert.equal(card.thin ? card.thin.store : null, clash ? '왕십리' : null, '빠지는 매장 인원');
    w.ok();
    assert.deepEqual([mark(g, '김민우', COVER), mark(g, name, COVER)], ['휴무', cell]);
    assert.deepEqual(w.rows(name), [[COVER, '12:00-21:00', memo]]);
    assert.match(sentTo(g, chat).at(-1), /11\/20\(금\) 김민우 님 대신 가산 12:00-21:00 근무가 확정됐어요/);
    assert.deepEqual(w.work(name, pin, '11:55', '21:00'), ['12:00', '21:00', '', '', ''], name + ': 가산에 제때 갔어요');
  }
});

test('지원 가기로 한 날의 대타: 시간을 따로 정해 둔 날은 그 시간이고, 지원이 아닌 날은 예전 그대로예요', () => {
  // 사장님이 그날 시간을 따로 정해 뒀어요
  let w = coverWorld();
  w.g.sheet('근무변경').getRange(2, 1, 1, 4).setValues([[COVER, '김민우', '13:00-18:00', '오후만']]);
  assert.equal(w.ask(), '가산 13:00-18:00');
  w.take('박점장', BOSS_PIN);
  w.ok();
  assert.equal(mark(w.g, '박점장', COVER), '대타 가산');
  assert.deepEqual(w.rows('박점장').map((r) => r[1]), ['13:00-18:00']);
  assert.deepEqual(w.work('박점장', BOSS_PIN, '12:55', '18:00'), ['13:00', '18:00', '', '', '']);
  // 대타로 가산에 가기로 한 날을 다시 대타로 구해요
  w = coverWorld('대타 가산');
  w.g.sheet('근무변경').getRange(2, 1, 1, 4).setValues([[COVER, '김민우', '12:00-19:00', '이지은 님 대신 대타 (가산 근무, 원래 왕십리 10:00-20:00 근무는 빠짐)']]);
  assert.equal(w.ask(), '가산 12:00-19:00');
  w.take('박점장', BOSS_PIN);
  w.ok();
  assert.deepEqual([mark(w.g, '김민우', COVER), mark(w.g, '박점장', COVER), w.rows('박점장')[0][1]], ['휴무', '대타 가산', '12:00-19:00']);
  // 지원이 아닌 날(빈칸, 자기 매장 이름)
  for (const cell of ['', '왕십리']) {
    w = coverWorld(cell);
    assert.equal(w.ask(), '10:00-20:00');
    assert.deepEqual(w.sees('박점장', BOSS_PIN), ['왕십리', '10:00-20:00', null]);
    assert.deepEqual(w.sees('최유나', '1357'), ['왕십리', '10:00-20:00', { store: '가산', hours: '12:00-21:00' }]);
    w.take('박점장', BOSS_PIN);
    assert.equal(w.card().thin, null);
    w.ok();
    assert.equal(mark(w.g, '박점장', COVER), '대타');
    assert.deepEqual(w.rows('박점장'), [[COVER, '10:00-20:00', '김민우 님 대신 대타 (원래 10:00-20:00 근무와 합침)']]);
  }
  // 사장님이 [요청] 탭에서 시간을 띄어 쓴 모양으로 고쳐 둔 대타도 그 시간이에요
  w = coverWorld('');
  w.ask();
  w.take('최유나', '1357');
  w.g.sheet('요청').getRange(reqRows(w.g).length + 1, 6).setValue('10:30 - 19:00');
  w.ok();
  assert.deepEqual([mark(w.g, '최유나', COVER), w.rows('최유나')[0][1]], ['대타 왕십리', '10:30-19:00']);
});

test('지원 가는 날 [오늘 못 나가요]를 보내고 구한 대타도 지원 매장 시간이에요(병가를 먼저 승인해도, 나중에 승인해도)', () => {
  const sick = (w) => { w.g.gs.offToday('김민우', '0123', '병가', '감기'); return reqRows(w.g).at(-1)[0]; };
  const orders = {
    '병가 승인 → 대타 요청': (w) => { w.g.gs.adminRequest('582941', sick(w), true); assert.equal(mark(w.g, '김민우', COVER), '병가'); assert.equal(w.ask(), '가산 12:00-21:00'); w.take('박점장', BOSS_PIN); w.ok(); },
    '대타 요청 → 병가 승인 → 수락': (w) => { const id = sick(w); assert.equal(w.ask(), '가산 12:00-21:00'); w.g.gs.adminRequest('582941', id, true); w.take('박점장', BOSS_PIN); w.ok(); },
    '대타 수락 → 병가 승인 → 대타 승인': (w) => { const id = sick(w); w.ask(); w.take('박점장', BOSS_PIN); w.g.gs.adminRequest('582941', id, true); w.ok(); },
  };
  for (const [how, go] of Object.entries(orders)) {
    const w = coverWorld();
    w.g.setKst(COVER + ' 08:30');
    go(w);
    assert.deepEqual([mark(w.g, '김민우', COVER), mark(w.g, '박점장', COVER)], ['병가', '대타 가산'], how);
    assert.deepEqual(w.rows('박점장').map((r) => r[1]), ['12:00-21:00'], how);
    assert.deepEqual(w.work('박점장', BOSS_PIN, '11:55', '21:00'), ['12:00', '21:00', '', '', ''], how);
  }
});

test('아직 아무도 안 받은 대타: 요청한 뒤 지원을 정하거나 지점을 옮기면 지금 일할 매장·시간으로 보이고, 받은 뒤에는 카드에 보이는 그대로 승인돼요', () => {
  const changes = {
    '지원을 정함': (w) => w.g.gs.setMark_(COVER, '김민우', () => '가산'),
    '지점 이동': (w) => w.g.gs.adminMove('582941', '김민우', '가산', '2026-11-16'),
    '지점 이동 예약': (w) => w.g.gs.adminMove('582941', '김민우', '가산', '2026-11-18'),
  };
  for (const [how, go] of Object.entries(changes)) {
    const w = coverWorld('');
    assert.equal(w.ask(), '10:00-20:00');
    go(w);
    assert.deepEqual(w.sees('박점장', BOSS_PIN), ['가산', '12:00-21:00', { store: '왕십리', hours: '10:00-20:00' }], how);
    w.take('박점장', BOSS_PIN);
    assert.equal(w.card().what, '가산 12:00-21:00', how);
    w.ok();
    assert.equal(mark(w.g, '박점장', COVER), '대타 가산', how);
    assert.deepEqual(w.work('박점장', BOSS_PIN, '11:55', '21:00'), ['12:00', '21:00', '', '', ''], how);
  }
  // 예전 코드로 보내서 이미 받은 대타(매장 이름 없이 본래 매장 시간으로 적힌 줄)도 카드와 승인이 지원 매장 시간이에요
  const o = coverWorld();
  o.g.sheet('요청').appendRow(['옛대타', '2026-11-15 10:00', '김민우', '대타', COVER, '10:00-20:00', '집안일', '수락', '박점장', '2026-11-15 11:00 수락', '관리자', '', '']);
  assert.equal(o.card().what, '가산 12:00-21:00');
  assert.match(o.card().note, /승인하면 왕십리 근무는 빠지고 가산에서 일해요/);
  assert.equal(o.card().thin.store, '왕십리');
  o.ok();
  assert.deepEqual([mark(o.g, '박점장', COVER), o.rows('박점장')[0][1]], ['대타 가산', '12:00-21:00']);
  assert.match(sentTo(o.g, '9005').at(-1), /가산 12:00-21:00 근무가 확정됐어요/);
  assert.deepEqual(o.work('박점장', BOSS_PIN, '11:55', '21:00'), ['12:00', '21:00', '', '', '']);
  // 받은 뒤에 사장님이 요청한 사람의 그날 시간을 바꿔도 받은 시간 그대로예요(지원이 아닌 날, 지원 가기로 한 날)
  for (const [cell, what, to] of [['', '왕십리 10:00-20:00', '대타'], ['가산', '가산 12:00-21:00', '대타 가산']]) {
    const n = coverWorld(cell);
    n.ask();
    n.take('박점장', BOSS_PIN);
    n.g.sheet('근무변경').getRange(2, 1, 1, 4).setValues([[COVER, '김민우', '09:00-20:00', '일찍']]);
    assert.equal(n.card().what, what);
    n.ok();
    assert.deepEqual([mark(n.g, '박점장', COVER), n.rows('박점장')[0][1]], [to, what.split(' ').pop()]);
  }
  // 받은 뒤 사장님이 지원 칸을 지웠어도, 동료가 받은 매장·시간(카드에 보이는 것) 그대로예요
  const w = coverWorld();
  w.ask();
  w.take('박점장', BOSS_PIN);
  w.g.gs.setMark_(COVER, '김민우', () => '');
  assert.equal(w.card().what, '가산 12:00-21:00');
  w.ok();
  assert.deepEqual([mark(w.g, '박점장', COVER), w.rows('박점장')[0][1]], ['대타 가산', '12:00-21:00']);
});

test('지원 가기로 한 사람이 그날 대타를 맡으면 칸의 지원 매장이 대타로 바뀌어요: 출근 알림이 대타로 일할 매장이고, 지원이 빠진다고 승인하는 사람에게 알려요', () => {
  const cases = [
    // [누가, PIN, 텔레그램, 그 사람 칸, 요청한 사람(김민우) 칸, 승인 뒤 칸, 그날 일할 매장, 알림 때, 출근 시간]
    ['박점장', BOSS_PIN, '9005', '가산', '', '대타', '왕십리', '09:45', '10:00'],
    ['최유나', '1357', '9006', '왕십리', '가산', '대타', '가산', '11:45', '12:00'],
  ];
  for (const [name, pin, chat, was, askCell, cell, at, t, start] of cases) {
    const w = coverWorld(askCell), g = w.g;
    g.gs.setMark_(COVER, name, () => was);
    w.ask();
    w.take(name, pin);
    assert.match(sentTo(g, '555').at(-1), new RegExp(was + ' 지원은 빠져요'), '수락 알림');
    assert.match(w.card().note, new RegExp(was + ' 지원은 빠져요'), '승인 카드');
    w.ok();
    assert.equal(mark(g, name, COVER), cell);
    g.setKst(COVER + ' ' + t);
    g.gs.MEMO_ = {};
    g.gs.checkMissing();
    assert.match(sentTo(g, chat).at(-1), new RegExp('오늘 ' + start + ' 출근 \\(' + at + '\\)'));
  }
  // 지원 가던 매장의 대타를 맡으면 그대로 그 매장이라 빠지는 지원이 없어요
  const w = coverWorld('가산'), g = w.g;
  g.gs.setMark_(COVER, '박점장', () => '가산');
  w.ask();
  w.take('박점장', BOSS_PIN);
  assert.doesNotMatch(sentTo(g, '555').at(-1) + w.card().note, /지원은 빠져요/);
  w.ok();
  assert.equal(mark(g, '박점장', COVER), '대타 가산');
});

test('지점 이동을 예약해 둔 사람의 대타: 옮긴 뒤 날짜는 그날 실제로 일할 시간으로 구해요(요일 칸에 개인 시간이 있으면 그 시간)', () => {
  const cases = [ // [직원] 월~금 칸, 그날 휴무표 칸, 요청 내용, 동료 화면에 보이는 매장
    ['09:00-18:00', '', '가산 09:00-18:00', '가산'],
    ['', '', '가산 12:00-21:00', '가산'],
    ['09:00-18:00', '왕십리', '10:00-20:00', '왕십리'], // 옮긴 뒤 왕십리에 지원 가는 날: 지원 매장 시간
    ['', '왕십리', '10:00-20:00', '왕십리'],
  ];
  for (const [week, cell, what, at] of cases) {
    const w = coverWorld(cell), g = w.g, say = (week || '빈칸') + ' · ' + (cell || '빈칸');
    g.sheet('직원').getRange(ROW.김민우, 5, 1, 5).setValues([[week, week, week, week, week]]);
    g.gs.adminMove('582941', '김민우', '가산', '2026-11-18');
    g.gs.MEMO_ = {};
    assert.equal(w.ask(), what, say);
    const seen = w.sees('이지은', '5678').slice(0, 2);
    assert.deepEqual(seen, [at, what.split(' ').pop()], say);
    // 예약한 이동이 끝난 뒤에 봐도 같은 매장·시간이에요
    g.setKst('2026-11-18 05:10');
    g.gs.checkMissing();
    g.gs.MEMO_ = {};
    assert.equal(g.gs.findStaff_('김민우').store, '가산');
    assert.deepEqual(w.sees('이지은', '5678').slice(0, 2), seen, say + ': 옮긴 뒤');
  }
  // 옮기기 전에 가산 동료가 맡으면 빈 시간 없이 두 시간을 합쳐요
  const w = coverWorld('');
  w.g.sheet('직원').getRange(ROW.김민우, 5, 1, 5).setValues([Array(5).fill('09:00-18:00')]);
  w.g.gs.adminMove('582941', '김민우', '가산', '2026-11-18');
  w.g.gs.MEMO_ = {};
  w.ask();
  w.take('최유나', '1357');
  assert.equal(w.card().what, '가산 09:00-18:00');
  w.ok();
  assert.deepEqual(w.rows('최유나'), [[COVER, '09:00-21:00', '김민우 님 대신 대타 (원래 12:00-21:00 근무와 합침)']]);
  // 이동을 예약해 둔 사람이 동료의 대타 목록을 볼 때도, '그날 내 근무'는 옮긴 뒤 매장의 시간이에요
  const v = coverWorld('');
  v.g.gs.adminMove('582941', '김민우', '가산', '2026-11-18');
  req(v.g, '박점장', BOSS_PIN, 'swap', { date: COVER, reason: '집안일', to: 'admin' });
  v.g.gs.MEMO_ = {};
  assert.deepEqual(v.sees('김민우', '0123'), ['왕십리', '10:00-20:00', { store: '가산', hours: '12:00-21:00' }]);
});

test('이미 받은 대타: 받은 뒤에 요청한 사람이 지원을 가거나 지점을 옮겨도(예약한 이동이 끝난 뒤에 승인해도) 동료가 받은 매장·시간 그대로예요', () => {
  const later = {
    '지원을 정함': (w) => w.g.gs.setMark_(COVER, '김민우', () => '가산'),
    '지점 이동': (w) => w.g.gs.adminMove('582941', '김민우', '가산', '2026-11-16'),
    '지점 이동 예약': (w) => w.g.gs.adminMove('582941', '김민우', '가산', '2026-11-18'),
    '예약한 이동이 끝남': (w) => {
      w.g.gs.adminMove('582941', '김민우', '가산', '2026-11-18');
      w.g.setKst('2026-11-18 05:10');
      w.g.gs.checkMissing();
      w.g.gs.MEMO_ = {};
      assert.equal(w.g.gs.findStaff_('김민우').store, '가산');
    },
  };
  for (const [how, go] of Object.entries(later)) {
    for (const [name, pin, chat, cell] of [['박점장', BOSS_PIN, '9005', '대타'], ['최유나', '1357', '9006', '대타 왕십리']]) {
      const w = coverWorld(''), g = w.g, say = how + ' · ' + name;
      w.ask();
      w.take(name, pin);
      go(w);
      assert.equal(w.card().what, '왕십리 10:00-20:00', say + ': 승인 카드');
      w.ok();
      assert.deepEqual([mark(g, '김민우', COVER), mark(g, name, COVER), w.rows(name).at(-1)[1]], ['휴무', cell, '10:00-20:00'], say);
      assert.match(sentTo(g, chat).at(-1), /11\/20\(금\) 김민우 님 대신 왕십리 10:00-20:00 근무가 확정됐어요/, say);
      assert.deepEqual(w.work(name, pin, '09:55', '20:00', COVER, NEAR), ['10:00', '20:00', '', '', ''], say + ': 받은 대로 왕십리에서 일했어요');
    }
  }
  // 받은 사람이 못 하게 되면 다시 구해요: 그때는 지금 일할 매장·시간이에요
  const w = coverWorld('');
  w.ask();
  w.take('박점장', BOSS_PIN);
  w.g.gs.setMark_(COVER, '김민우', () => '가산');
  w.g.gs.cancelRequest('박점장', BOSS_PIN, reqRows(w.g).at(-1)[0]);
  assert.deepEqual(w.sees('박점장', BOSS_PIN), ['가산', '12:00-21:00', { store: '왕십리', hours: '10:00-20:00' }]);
});

test('대타 목록을 연 뒤에 매장·시간이 바뀌었으면, 본 것과 다른 근무를 받지 않게 막고 목록을 다시 보라고 해요', () => {
  const w = coverWorld(''), g = w.g;
  w.ask();
  const id = reqRows(g).at(-1)[0];
  const seen = () => { const v = g.gs.getRequests('박점장', BOSS_PIN).swaps[0]; return v.store + ' ' + v.what; }; // 화면에 보인 매장·시간
  const old = seen();
  assert.equal(old, '왕십리 10:00-20:00');
  g.gs.setMark_(COVER, '김민우', () => '가산');
  assert.throws(() => g.gs.takeSwap('박점장', BOSS_PIN, id, '', old), /그사이 매장이나 시간이 바뀌었어요\. 목록을 다시 확인해 주세요\./);
  assert.deepEqual(reqRows(g).at(-1).slice(5, 9), ['10:00-20:00', '집안일', '대기', ''], '아직 아무도 안 받은 그대로예요');
  g.gs.takeSwap('박점장', BOSS_PIN, id, '', seen());
  assert.equal(w.card().what, '가산 12:00-21:00');
  // 본 것을 안 보내는 예전 화면은 지금 매장·시간으로 받아요
  const c = coverWorld('');
  c.ask();
  c.g.gs.setMark_(COVER, '김민우', () => '가산');
  c.g.gs.takeSwap('박점장', BOSS_PIN, reqRows(c.g).at(-1)[0]);
  assert.equal(c.card().what, '가산 12:00-21:00');
});

test('못 구한 대타 알림: 지원 가기로 한 날이면 그 매장과 그 매장 시간이에요(가산은 12시 시작이라 10시가 지나도 아직 알려요)', () => {
  for (const when of ['요청 전에', '요청한 뒤에']) { // 지원을 정한 때
    const w = coverWorld(when === '요청 전에' ? '가산' : ''), g = w.g;
    g.setKst(COVER + ' 09:30');
    w.ask();
    g.gs.setMark_(COVER, '김민우', () => '가산');
    g.setKst(COVER + ' 10:40');
    g.gs.checkMissing();
    const said = sentTo(g, '555').filter((t) => /대타를 아직 못 구했어요/.test(t));
    assert.equal(said.length, 1, when);
    assert.match(said[0], /오늘\(11\/20\) 김민우 대타를 아직 아무도 안 받았어요\n {2}가산 12:00-21:00 근무예요\./, when);
  }
});

test("지원 가기로 한 날의 대타: 매장 이름에 숫자나 '-'가 있어도 시간을 바로 읽어요", () => {
  const SHOP = '가산-2호';
  const world = () => { const w = coverWorld(SHOP), st = w.g.sheet('매장'); st.getRange(st.getLastRow() + 1, 1, 1, 3).setValues([[SHOP, '12:00', '21:00']]); w.g.setKst(COVER + ' 09:30'); return w; };
  let w = world();
  w.g.gs.offToday('김민우', '0123', '병가', '감기');
  w.g.gs.adminRequest('582941', reqRows(w.g).at(-1)[0], true);
  assert.equal(w.ask(), SHOP + ' 12:00-21:00');
  assert.deepEqual(w.sees('박점장', BOSS_PIN), [SHOP, '12:00-21:00', { store: '왕십리', hours: '10:00-20:00' }]);
  w.take('박점장', BOSS_PIN);
  w.ok();
  assert.deepEqual([mark(w.g, '박점장', COVER), w.rows('박점장')[0][1]], ['대타 ' + SHOP, '12:00-21:00']);
  // 못 구한 대타 알림: 12시가 지나면 이미 시작한 근무라 안 보내요
  for (const [at, n] of [['11:40', 1], ['12:10', 0]]) {
    w = world();
    w.ask();
    w.g.setKst(COVER + ' ' + at);
    w.g.gs.checkMissing();
    assert.equal(sentTo(w.g, '555').filter((t) => /대타를 아직 못 구했어요/.test(t)).length, n, at);
  }
});

test('텔레그램: 토큰 저장 → 연결 확인 → 알림이 텔레그램으로, 끊기면 메일로', () => {
  const g = fresh({ email: 'owner@example.com' });
  assert.throws(() => g.gs.adminTelegram('582941', 'abc'), /토큰 모양/);
  assert.throws(() => g.gs.adminTelegram('582941', '123456789:' + 'x'.repeat(32) + 'BAD'), /텔레그램 오류: Unauthorized/);
  const TOKEN = '123456789:' + 'A'.repeat(35);
  const r = g.gs.adminTelegram('582941', TOKEN);
  assert.equal(r.bot, 'goodphone_test_bot');
  assert.equal(r.info.tg, '토큰만');

  assert.match(r.code, /^\d{6}$/, '사장님 채팅방을 찾을 연결 코드');
  assert.throws(() => g.gs.adminTelegramLink('582941'), /봇에게 온 연결 코드가 없어요/);
  g.tg.updates.push({ update_id: 0, message: { chat: { id: 999, type: 'private' }, text: 'hi' } });
  g.tg.updates.push({ update_id: 1, message: { chat: { id: 555111, type: 'private' }, text: '/start own' + r.code } });
  g.tg.updates.push({ update_id: 2, message: { chat: { id: 998, type: 'private' }, text: '안녕하세요' } });
  const info = g.gs.adminTelegramLink('582941');
  assert.equal(info.tg, '연결됨');
  assert.equal(g.tg.sent.at(-1).chat_id, 555111);
  assert.match(g.tg.sent.at(-1).text, /알림이 연결됐어요/);

  // 미출근 알림이 메일 대신 텔레그램으로
  g.setKst('2026-11-16 10:15');
  g.gs.checkMissing();
  assert.equal(g.mails.length, 0);
  assert.match(g.tg.sent.at(-1).text, /아직 출근 안 찍은 직원 1명/);
  assert.match(g.tg.sent.at(-1).text, /사장님 화면: https:\/\/script\.google\.com\/macros\/s\/TEST\/exec\?page=admin/);
  assert.equal(g.tg.sent.at(-1).chat_id, '555111');

  // 텔레그램이 안 되면 메일로
  g.tg.down = true;
  g.setKst('2026-11-16 12:20');
  g.gs.checkMissing();
  assert.equal(g.mails.length, 1);
  assert.match(g.mails[0].subject, /아직 출근 안 찍은 직원/);

  g.gs.adminTelegramOff('582941');
  assert.equal(g.gs.adminToday('582941').info.tg, '');
});

test('텔레그램만 연결하고 메일이 없어도 미출근 알림이 가요', () => {
  const g = fresh();
  g.gs.setSetting_('텔레그램토큰', '123456789:' + 'A'.repeat(35));
  g.gs.setSetting_('텔레그램채팅ID', '777');
  g.setKst('2026-11-16 10:15');
  g.gs.checkMissing();
  assert.equal(g.tg.sent.length, 1);
});

test('시트와 따로 만든 스크립트(SHEET_ID): 그 시트를 열고, 시트 고침 감지를 직접 연결해요', () => {
  const g = createGas({ now: Date.parse('2026-11-16T09:00:00+09:00') });
  g.gs.SHEET_ID = 'SHEET123';
  g.gs.setup();
  assert.ok(g.openedIds.includes('SHEET123'));
  assert.deepEqual(g.triggers.map((t) => [t.getHandlerFunction(), t.kind]), [['checkMissing', 'time'], ['sheetEdited', 'edit']]);
  g.gs.setup();
  assert.equal(g.triggers.length, 2, '다시 실행해도 두 개만');

  // sheetEdited 로도 다시 계산돼요
  g.gs.setSetting_('위치확인', '안함');
  g.gs.setSetting_('폰확인', '안함');
  g.setKst('2026-11-16 10:30');
  g.gs.punch({ name: '예시직원', pin: '1234', type: 'in', agree: true });
  const log = g.sheet('출퇴근기록');
  assert.equal(log.rowDisplay(2)[3], '11:00', '매장 기본 출근 11:00');
  log.getRange(2, 6).setValue('11:05');
  g.gs.sheetEdited({ range: log.getRange(2, 6) });
  assert.equal(log.rowDisplay(2)[7], '5');
  assert.equal(mark(g, '예시직원', '2026-11-16'), '11:05', '고친 시간이 휴무표에도 적혀요');
});

test('같은 순간에 보낸 요청도 번호가 겹치지 않아요', () => {
  const g = fresh();
  g.setKst('2026-11-16 15:00');
  for (const d of ['17', '18', '19', '20']) req(g, '김민우', '0123', 'off', { date: `2026-11-${d}`, reason: '개인' });
  const ids = reqRows(g).map((r) => r[0]);
  assert.equal(new Set(ids).size, 4, ids.join(','));
});

test('한 파일 버전(dist/Code.gs): 최신이고, 화면과 기능이 그대로 돌아가요', () => {
  const fs = require('fs');
  const path = require('path');
  const { bundle } = require('../build');
  const dist = path.join(__dirname, '..', 'dist', 'Code.gs');
  assert.equal(fs.readFileSync(dist, 'utf8'), bundle(), 'dist/Code.gs 가 예전 거예요. node attendance/build.js 를 실행하세요.');

  const g = createGas({ now: Date.parse('2026-11-16T09:00:00+09:00'), file: dist });
  const staff = g.gs.doGet({ parameter: {} });
  const admin = g.gs.doGet({ parameter: { page: 'admin' } });
  assert.equal(staff.title, '출퇴근');
  assert.equal(admin.title, '출퇴근 관리');
  assert.equal(staff.html, fs.readFileSync(path.join(__dirname, '..', 'Index.html'), 'utf8'));
  assert.equal(admin.html, fs.readFileSync(path.join(__dirname, '..', 'Admin.html'), 'utf8'));

  g.gs.setup();
  g.gs.setSetting_('관리자PIN', '582941');
  g.gs.adminSetPlace('582941', '본점', 37.5665, 126.978);
  g.setKst('2026-11-16 11:02');
  assert.equal(g.gs.punch({ name: '예시직원', pin: '1234', type: 'in', ...NEAR, device: 'dddddddddddddddd', label: 'x', agree: true }).late, 2);
});

test('원본(Code.gs)은 HTML 파일을 그대로 써요', () => {
  const g = createGas({ now: 0 });
  assert.equal(g.gs.doGet({ parameter: { page: 'admin' } }).file, 'Admin');
  assert.equal(g.gs.doGet({}).file, 'Index');
});

/* ───── 매장 여러 곳 · 휴무표 · 첫 비밀번호 ───── */

const monthRowOf = (g, ym, name) => {
  const sh = g.sheet(g.gs.monthName_(ym));
  for (let r = 3; r <= sh.getLastRow(); r++) if (sh.rowDisplay(r)[2] === name) return { r, v: sh.rowDisplay(r) };
  return null;
};

test('휴무표: 지각하면 그날 칸에 출근 시간이 자동으로 적히고, 정시면 안 적혀요', () => {
  const g = fresh();
  g.setKst('2026-11-16 10:07');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-17 09:59');
  punch(g, '김민우', '0123', 'in');
  assert.equal(mark(g, '김민우', '2026-11-16'), '10:07');
  assert.equal(mark(g, '김민우', '2026-11-17'), '');
  const row = monthRowOf(g, '2026-11', '김민우');
  assert.ok(row, '휴무표에 김민우 줄이 자동으로 생겨요');
  assert.equal(row.v[1], '왕십리');
  assert.equal(row.v[10 + 15], '10:07', '16일 칸(K열부터 1일, J열은 만근)');
  assert.ok(!monthRowOf(g, '2026-11', '박퇴사'), '퇴사자는 휴무표에 안 들어가요');
});

test('휴무표: 수식(휴무에 반차 0.5, 월차 이월·잔여, 지각)이 들어가고 아웃 칸은 없어요', () => {
  const g = fresh();
  g.setKst('2026-11-16 10:07');
  punch(g, '김민우', '0123', 'in');
  const { r } = monthRowOf(g, '2026-11', '김민우');
  const f = g.sheet('26.11').getRange(r, 4, 1, 8).getValues()[0];
  assert.equal(f[0], `=COUNTIF(K${r}:AO${r},"*휴무*")+COUNTIF(K${r}:AO${r},"*휴가*")+0.5*COUNTIF(K${r}:AO${r},"*반차*")`);
  assert.equal(f[1], `=COUNTIF(K${r}:AO${r},"*월차*")`);
  // 앞 달(10월) 탭이 없어도 수식으로 적어요(없는 동안은 0으로 계산되고, 10월 탭이 생기면 앱이 다시 이어요)
  assert.equal(f[2], `=IFERROR(VLOOKUP($C${r},'26.10'!$C:$H,6,FALSE),0)`);
  assert.equal(f[3], `=IF(LEFT(IFERROR(INDEX('26.10'!$A:$AZ,MATCH($C${r},'26.10'!$C:$C,0),MATCH("만근",'26.10'!$1:$1,0)),""),2)="만근",1,0)`);
  assert.equal(f[4], `=F${r}+G${r}-E${r}`);
  assert.equal(f[5], `=SUMPRODUCT(--ISNUMBER(SEARCH(":",K${r}:AO${r})))`);
  // J열 만근: 결근·무단·달 끝(실제 구글 시트에서 계산 확인한 수식). 입사한 달도 결근이 없으면 만근이라 입사일은 안 봐요
  assert.ok(f[6].startsWith(`=IF(SUMPRODUCT(--REGEXMATCH(K${r}:AO${r}&"","결근|무단")),"아님: "&`));
  assert.ok(!f[6].includes('입사'), '입사일 조건 없음');
  assert.ok(f[6].includes(`FILTER(TEXT($K$1:$AO$1,"m/d")&" "&K${r}:AO${r},`));
  assert.ok(f[6].includes('IF(TODAY()<=DATE(2026,11,30),"만근 예정","만근")'));
  assert.equal(f[7], '', 'K열부터 날짜(아웃 칸 없음)');
  // 12월 탭은 11월 탭을 이어 받아요. 20일부터 10분마다 도는 작업이 다음 달 탭에 직원 줄을 채워요
  assert.ok(g.sheet('26.12'), '처음 설정 때 다음 달 탭도 만들어 둬요');
  assert.ok(!monthRowOf(g, '2026-12', '김민우'), '설정 뒤에 넣은 직원은 아직 없음');
  g.setKst('2026-11-20 09:00');
  g.gs.checkMissing();
  const dec = monthRowOf(g, '2026-12', '김민우');
  assert.ok(dec);
  const d = g.sheet('26.12').getRange(dec.r, 6, 1, 2).getValues()[0];
  assert.equal(d[0], `=IFERROR(VLOOKUP($C${dec.r},'26.11'!$C:$H,6,FALSE),0)`);
  assert.equal(d[1], `=IF(LEFT(IFERROR(INDEX('26.11'!$A:$AZ,MATCH($C${dec.r},'26.11'!$C:$C,0),MATCH("만근",'26.11'!$1:$1,0)),""),2)="만근",1,0)`, '부여: 11월 만근이면 1');
  // 머리글: 11/1 은 일요일
  const h = g.sheet('26.11');
  assert.equal(h.rowDisplay(1)[8], '지각');
  assert.equal(h.rowDisplay(1)[9], '만근');
  assert.equal(h.rowDisplay(1)[10], '11/1');
  assert.equal(h.rowDisplay(2)[10], '일');
  assert.equal(h.rowDisplay(1)[10 + 29], '11/30');
  assert.equal(h.rowDisplay(1)[10 + 30], '', '11월은 30일까지');
  assert.equal(h.rowDisplay(1)[41], '메모');
  assert.ok(!h.rowDisplay(1).includes('아웃'));
  assert.match(h.notes['1,10'], /결근\(결근\?·무단\)이 없으면 만근/, '만근 머리글 메모에 규칙');
  assert.match(h.notes['1,7'], /전달이 만근이면 1/);
  assert.match(h.notes['1,6'], /1월은 0/);
  assert.match(h.cfRules[0].calls.find((c) => c[0] === 'whenFormulaSatisfied')[1], /SEARCH\(":",K3\)/, '지각 빨간 글씨 규칙도 K열 기준');
  const texts = Array.from(h.cfRules, (x) => (x.calls.find((c) => c[0] === 'whenTextContains') || [])[1]);
  assert.deepEqual(texts.slice(0, 10), [undefined, '결근', '대타', '반차', '월차?', '월차', '대체', '휴무?', '휴', undefined], '지각 빨강·결근?·대타·반차·고른 월차·월차·대체·고른 휴무·휴무 색칠·오늘 머리글');
  assert.match(h.cfRules[9].calls.find((c) => c[0] === 'whenFormulaSatisfied')[1], /TEXT\(K\$1,"M\/D"\)=TEXT\(TODAY\(\),"M\/D"\)/);
  const starts = h.cfRules.map((x) => (x.calls.find((c) => c[0] === 'whenTextStartsWith') || [])[1]).filter(Boolean);
  assert.deepEqual(plain(starts), ['아님', '만근'], '만근 아님은 빨강, 만근은 초록 글씨');
  assert.ok(h.cfRules.some((x) => x.calls.some((c) => c[0] === 'whenNumberLessThan' && c[1] === 0)), '잔여가 0보다 작으면 빨강');
});

test('휴무표: 해가 바뀌면 월차 이월은 0이고, 12월 만근으로 생긴 1개만 1월 부여로 들어가요', () => {
  const g = fresh();
  g.setKst('2026-12-21 09:00');
  g.gs.checkMissing(); // 20일이 지나면 다음 달 탭을 미리 만들어요
  assert.ok(g.sheet('27.01'));
  const jan = monthRowOf(g, '2027-01', '김민우');
  const v = g.sheet('27.01').getRange(jan.r, 6, 1, 2).getValues()[0];
  assert.equal(v[0], 0, '1월 이월 0(해를 넘겨 이월 안 돼요)');
  assert.match(String(v[1]), /INDEX\('26.12'!\$A:\$AZ,.*MATCH\("만근",'26.12'!\$1:\$1,0\)/, '부여: 12월 만근이면 1');
  const dec = monthRowOf(g, '2026-12', '김민우');
  assert.match(String(g.sheet('26.12').getRange(dec.r, 6).getValue()), /'26.11'!\$C:\$H/, '12월은 11월 잔여를 이어 받아요');
});

test('예전 휴무표(아웃 칸이 있는 탭)도 머리글로 칸을 찾아서 그대로 읽고 써요', () => {
  const g = fresh();
  // 아웃 칸(J)이 있는 예전 모양의 11월 탭을 직접 만들어요: J 아웃, K부터 1일, AP 메모
  const sh = g.sheet('26.11'); // setup 이 만든 탭을 비우고 예전 모양으로 다시 써요
  sh.clear();
  if (sh.getMaxColumns() < 42) sh.insertColumnsAfter(sh.getMaxColumns(), 42 - sh.getMaxColumns());
  const head = ['No', '매장', '이름', '휴무', '월차', '이월', '부여', '잔여', '지각', '아웃'];
  for (let d = 1; d <= 31; d++) head.push(d <= 30 ? '11/' + d : '');
  head.push('메모');
  sh.getRange(1, 1, 1, 42).setValues([head]);
  sh.getRange(3, 1, 1, 42).setNumberFormat('@');
  const row = ['1', '왕십리', '김민우', '', '', '', '', '', '', '=IF(I3>2,1,0)+3'];
  for (let d = 1; d <= 31; d++) row.push(d === 18 ? '월차' : '');
  row.push('');
  sh.getRange(3, 1, 1, 42).setValues([row]);
  assert.equal(mark(g, '김민우', '2026-11-18'), '월차', '18일 칸을 정확히 읽어요');
  g.setKst('2026-11-17 10:05');
  punch(g, '김민우', '0123', 'in');
  assert.equal(sh.rowDisplay(3)[10 + 16], '10:05', '17일 칸(K열부터 1일)에 써요');
  assert.equal(sh.rowDisplay(3)[9], '=IF(I3>2,1,0)+3', '아웃 칸은 안 건드려요');
});

test('휴무표에 휴무·월차가 적힌 날은 쉬는 날: 지각·미출근 알림 없음, 사장님 화면에 표시', () => {
  const g = fresh({ email: 'owner@example.com' });
  g.setKst('2026-11-16 09:00');
  g.gs.adminToday('582941'); // 휴무표 줄 만들기
  g.gs.ensureMonth_('2026-11');
  const { r } = monthRowOf(g, '2026-11', '김민우');
  g.sheet('26.11').getRange(r, 11 + 17).setValue('월차'); // 11/18 (K열이 1일)
  g.setKst('2026-11-18 10:30');
  g.gs.checkMissing();
  assert.equal(g.mails.length, 0, '월차인 날은 미출근 알림 없음');
  const t = g.gs.adminToday('582941').list.find((x) => x.name === '김민우');
  assert.equal(t.status, '휴무');
  assert.equal(t.mark, '월차');
  assert.equal(punch(g, '김민우', '0123', 'in').late, 0, '쉬는 날 나와서 찍어도 지각 아님');
  assert.equal(mark(g, '김민우', '2026-11-18'), '월차', '휴무표의 월차는 그대로');
});

test('매장 기본 시간: 요일 칸이 비어 있으면 매장 출근 시간, 요일 칸이 있으면 그 시간(사무실)', () => {
  const g = fresh();
  g.sheet('매장').getRange(4, 1, 1, 2).setValues([['사무실', '']]);
  g.sheet('직원').getRange(5, 1, 1, 14).setValues([['오사무', '사무실', '1111', '', '09:00-18:00', '09:00-18:00', '09:00-18:00', '09:00-18:00', '09:00-18:00', '휴무', '휴무', '', '', '']]);
  g.sheet('직원').getRange(6, 1, 1, 3).setValues([['시간미정', '사무실', '2222']]);
  g.setKst('2026-11-16 09:00');
  assert.equal(g.gs.getToday('오사무').sIn, '09:00');
  const st = Object.fromEntries(g.gs.adminToday('582941').list.map((x) => [x.name, x.status]));
  assert.equal(st['시간미정'], '시간 미정', '근무시간이 안 정해진 사무실 직원은 휴무가 아니라 시간 미정');
  assert.equal(st['오사무'], '출근 전');
  assert.equal(g.gs.getToday('이지은').sIn, '12:00', '가산 기본 12:00');
  assert.equal(g.gs.getToday('이지은').sOut, '21:00');
  g.setKst('2026-11-21 09:00');
  assert.equal(g.gs.getToday('오사무').sIn, '', '토요일 휴무');
  // 퇴근 시간이 없는 매장은 조퇴를 안 봐요
  g.sheet('매장').getRange(2, 3).setValue('');
  g.setKst('2026-11-16 10:00');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-16 15:00');
  const out = punch(g, '김민우', '0123', 'out');
  assert.equal(out.early, 0);
  assert.equal(out.work, 300);
});

test('다른 매장에서 찍어도 돼요(지원 근무): 가장 가까운 매장 이름이 기록에 남아요', () => {
  const g = fresh();
  g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
  g.setKst('2026-11-16 09:55');
  punch(g, '김민우', '0123', 'in', { ...GASAN, acc: 10 });
  const row = g.sheet('출퇴근기록').rowDisplay(2);
  assert.equal(row[14], '가산', '찍은매장');
  assert.equal(row[3], '12:00', '지원 간 날 지각 기준은 지원 간 매장(가산 12:00) 시간');
  assert.equal(mark(g, '김민우', '2026-11-16'), '가산', '휴무표 그날 칸에 지원 간 매장 이름');
  assert.throws(() => g.gs.adminSetPlace('582941', '없는매장', 1, 1), /없는 매장/);
});

test('첫 비밀번호: 인사 정보가 이미 다 있는 직원은 처음 찍을 때 정한 번호가 비밀번호가 돼요', () => {
  const g = fresh();
  g.sheet('직원').getRange(3, 3).setValue(''); // 이지은 PIN 비움
  assert.equal(g.gs.getStaffList().staff.find((x) => x.name === '이지은').pin, false);
  g.setKst('2026-11-16 11:58');
  assert.throws(() => punch(g, '이지은', '', 'in'), /처음 쓰시는군요/);
  assert.throws(() => punch(g, '이지은', '12', 'in'), /4자리/);
  g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
  assert.throws(() => punch(g, '이지은', '1357', 'in', { lat: 37.7, lng: 126.978, acc: 10 }), /떨어져 있어요/);
  assert.equal(g.sheet('직원').rowDisplay(3)[2], '', '찍기가 실패하면 비밀번호도 저장 안 해요');
  assert.throws(() => g.gs.getRequests('이지은', '2468'), /아직 비밀번호가 없어요/);
  assert.equal(punch(g, '이지은', '2468', 'in').time, '11:58');
  assert.equal(g.sheet('직원').rowDisplay(3)[2], '2468');
  assert.equal(g.gs.getStaffList().staff.find((x) => x.name === '이지은').pin, true);
  g.setKst('2026-11-16 21:00');
  assert.throws(() => punch(g, '이지은', '1111', 'out'), /비밀번호가 틀렸어요/);
  assert.equal(punch(g, '이지은', '2468', 'out').time, '21:00');
});

test('새로 들어온 직원은 휴무표에 자동으로 줄이 생겨요', () => {
  const g = fresh();
  g.gs.ensureMonth_('2026-11');
  assert.ok(monthRowOf(g, '2026-11', '김민우'));
  g.sheet('직원').getRange(5, 1, 1, 3).setValues([['신입', '가산', '1357']]);
  g.setKst('2026-11-16 12:10');
  assert.throws(() => punch(g, '신입', '1357', 'in', NEAR, 'eeeeeeeeeeeeeeee'), /인사 정보를 먼저 다 넣어야 출근이 찍혀요/);
  hrFill(g, ['신입']);
  punch(g, '신입', '1357', 'in', NEAR, 'eeeeeeeeeeeeeeee');
  const row = monthRowOf(g, '2026-11', '신입');
  assert.ok(row);
  assert.equal(row.v[10 + 15], '12:10');
});

test('직원 목록은 매장 순서대로, 매장 이름도 같이 줘요', () => {
  const g = fresh();
  g.sheet('직원').getRange(5, 1, 1, 3).setValues([['나중왕', '왕십리', '1357']]);
  const l = g.gs.getStaffList();
  assert.deepEqual(plain(l.stores), ['왕십리', '가산']);
  assert.deepEqual(plain(l.staff.map((x) => x.name + '@' + x.store)), ['김민우@왕십리', '나중왕@왕십리', '이지은@가산']);
});

test('매장·직원을 미리 채워 둔 시트에 setup: 데이터는 그대로, 휴무표에 재직자만 매장 순서로', () => {
  const g = createGas({ now: Date.parse('2026-11-19T22:00:00+09:00') });
  const st = g.book.insertSheet('매장');
  st.getRange(1, 1, 4, 7).setNumberFormat('@'); // 구글 시트 API로 글자 그대로 넣은 것처럼
  st.getRange(1, 1, 4, 7).setValues([
    ['매장', '출근', '퇴근', '위도', '경도', '반경(m)', '메모'],
    ['왕십리', '11:00', '', '', '', '', ''],
    ['청주', '11:00', '', '', '', '', ''],
    ['사무실(창)', '', '', '', '', '', '직원마다 달라요'],
  ]);
  const sf = g.book.insertSheet('직원');
  sf.getRange(1, 1, 5, 14).setValues([
    ['이름', '매장', 'PIN', '시급', '월', '화', '수', '목', '금', '토', '일', '재직', '등록폰', '새폰요청'],
    ['한예솔', '청주', '', '', '', '', '', '', '', '', '', '퇴사', '', ''],
    ['오사무', '사무실(창)', '', '', '', '', '', '', '', '', '', '', '', ''],
    ['정다온', '청주', '', '', '', '', '', '', '', '', '', '', '', ''],
    ['윤서진', '왕십리', '', '', '', '', '', '', '', '', '', '', '', ''],
  ]);
  g.gs.setup();
  assert.equal(st.rowDisplay(2)[1], '11:00', '매장 데이터 그대로');
  const names = [];
  const m = g.sheet('26.11');
  for (let r = 3; r <= m.getLastRow(); r++) names.push(m.rowDisplay(r)[1] + ':' + m.rowDisplay(r)[2]);
  assert.deepEqual(names, ['왕십리:윤서진', '청주:정다온', '사무실(창):오사무'], '퇴사자 빼고 매장 순서대로');
  assert.ok(g.sheet('26.12'));
  assert.equal(g.gs.getToday('윤서진').sIn, '11:00');
  assert.equal(g.gs.getToday('오사무').sIn, '', '사무실은 시간을 정하기 전까지 비어 있어요');
});


/* ───── v2: 11시 몰림 · 다른 매장 · 동의 · 비밀번호 · 퇴근 누락 ───── */

test('지원 근무: 다른 매장에서 출근하면 휴무표에 매장 이름이 적히고, 지각은 지원 간 매장 시간 기준이에요', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g);
  g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
  // 11/16: 김민우(왕십리 10:00)가 계획 없이(휴무표·근무변경 없음) 가산(12:00~21:00) 반경에서 10:40에 출근 → 지각 아님
  g.setKst('2026-11-16 10:40');
  const r1 = punch(g, '김민우', '0123', 'in', { ...GASAN, acc: 10 });
  assert.deepEqual([r1.late, r1.support], [0, '가산']);
  const row = g.sheet('출퇴근기록').rowDisplay(2);
  assert.deepEqual([row[3], row[4], row[14], row[15]], ['12:00', '21:00', '가산', '왕십리'], '예정 시간은 가산 기준, 찍은매장 가산, 소속 왕십리');
  assert.match(row[13], /다른 매장\(가산\)/);
  assert.equal(mark(g, '김민우', '2026-11-16'), '가산');
  // 계획 없는 지원은 [의심기록]에 '다른 매장에서 찍음'과 자기 매장 기준 지각을 남겨요(집 근처 매장에서 찍고 늦게 가는 걸 사장님이 알게)
  assert.deepEqual(suspects(g).map((x) => x[2]), ['다른 매장에서 찍음']);
  assert.match(suspects(g)[0][3], /가산/);
  assert.match(suspects(g)[0][3], /자기 매장\(왕십리\) 기준이면 지각 40분/);
  assert.equal(g.gs.adminToday('582941').list.find((x) => x.name === '김민우').place, '가산', '사장님 화면에 어디서 찍었는지 보여요');
  // 11/17: 사장님이 휴무표에 '가산'(지원)을 적어 둔 날. 가산에 12:08 도착 → 지각 8분, 칸에는 '가산 12:08', 의심기록은 안 남겨요
  g.gs.setMark_('2026-11-17', '김민우', () => '가산');
  g.setKst('2026-11-17 12:08');
  const r2 = punch(g, '김민우', '0123', 'in', { ...GASAN, acc: 10 });
  assert.equal(r2.late, 8);
  assert.equal(mark(g, '김민우', '2026-11-17'), '가산 12:08');
  assert.equal(suspects(g).length, 1, '계획된 지원은 의심 기록이 아니에요');
  // 정정이 승인돼 지각이 아니게 되면 시간만 지워지고 매장 이름은 남아요
  req(g, '김민우', '0123', 'fix', { date: '2026-11-17', type: 'in', time: '11:55', reason: '찍는 걸 깜빡함', to: 'admin' });
  g.gs.adminRequest('582941', reqRows(g)[0][0], true);
  assert.equal(mark(g, '김민우', '2026-11-17'), '가산');
  // 그날 [근무변경]으로 시간을 정해 둔 날은 그 시간 기준(지원 표시는 그대로)
  g.sheet('근무변경').appendRow(['2026-11-18', '김민우', '11:00-20:00', '가산 지원']);
  g.setKst('2026-11-18 11:05');
  const r3 = punch(g, '김민우', '0123', 'in', { ...GASAN, acc: 10 });
  assert.equal(r3.late, 5);
  assert.equal(mark(g, '김민우', '2026-11-18'), '가산 11:05');
  assert.equal(suspects(g).length, 1, '근무변경이 잡힌 날도 의심 기록이 아니에요');
  // 쉬는 날(수요일 휴무인 이지은)이 왕십리로 지원: '휴무 왕십리'(쉬는 날 출근 대체휴무도 그대로)
  g.gs.setMark_('2026-11-19', '이지은', () => '휴무');
  g.setKst('2026-11-19 10:20');
  punch(g, '이지은', '5678', 'in', NEAR);
  assert.equal(mark(g, '이지은', '2026-11-19'), '휴무 왕십리');
  // 밤 요약에 지원 근무가 나와요
  g.setKst('2026-11-19 23:40');
  g.gs.checkMissing();
  assert.match(sentTo(g, 555).find((x) => /하루 마감 정리/.test(x)), /지원 근무\(다른 매장에서 출근\) 1명\n\[가산\] 이지은 → 왕십리/);
  // 집계: 누가 어디로 몇 번(며칠에)
  const sp = plain(g.gs.adminSupport('582941', '2026-11'));
  assert.equal(sp.total, 4);
  assert.deepEqual(sp.people.map((p) => [p.name, p.store, p.total, p.by.map((b) => [b.to, b.n, b.days])]), [
    ['김민우', '왕십리', 3, [['가산', 3, ['11/16', '11/17', '11/18']]]],
    ['이지은', '가산', 1, [['왕십리', 1, ['11/19']]]],
  ]);
  assert.deepEqual(sp.stores, [{ store: '가산', n: 3 }, { store: '왕십리', n: 1 }], '매장마다 지원 받은 횟수');
  assert.equal(plain(g.gs.adminSupport('582941', '2026')).total, 4, '그 해 전체');
  // 점장(왕십리): 자기 매장 직원이 나간 것과 자기 매장으로 온 것만
  assert.equal(plain(g.gs.adminSupport(MGR, '2026-11')).total, 4);
  // 1년 보기에도
  const y = plain(g.gs.adminYear('582941', '김민우', '2026'));
  assert.deepEqual([y.months[10].sup, y.total.supBy], [3, { 가산: 3 }]);
  // '지원 2026' 탭
  const out = g.gs.adminExportSupport('582941', '2026');
  assert.deepEqual([out.name, out.days, out.people], ['지원 2026', 4, 2]);
  const rows = sheetRows(g.sheet('지원 2026'));
  assert.deepEqual(rows[1].slice(0, 5), ['이름', '소속 매장', '합계', '왕십리(으)로', '가산(으)로']);
  assert.deepEqual(rows[2].slice(0, 5), ['김민우', '왕십리', '3', '', '3']);
  assert.ok(rows.some((x) => x[0] === '2026-11-19' && x[2] === '이지은' && x[4] === '왕십리'));
});

test('지원 근무 날을 나중에 다시 세도(조퇴 승인·칸 고치기·기록 정정) 지원 간 매장 시간 기준 그대로예요', () => {
  const g = v3();
  g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
  const row = (name, date) => { g.gs.MEMO_ = {}; g.gs.GRID_ = {}; return g.gs.findLog_(g.sheet('출퇴근기록'), date, name).vals; };
  const early = (name, pin, date, time) => req(g, name, pin, 'early', { date, earlyType: '조퇴', time, reason: '병원', to: 'admin' });
  const ok = () => g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true);
  // 1) 11/16: 김민우(왕십리 10:00~20:00)가 가산(12:00~21:00)에서 11:55 출근 → 16:00 조퇴 승인
  g.setKst('2026-11-16 11:55');
  assert.equal(punch(g, '김민우', '0123', 'in', { ...GASAN, acc: 10 }).late, 0);
  assert.throws(() => early('김민우', '0123', '2026-11-16', '11:30'), /근무 시간\(12:00-21:00\) 안/, '자기 매장이 아니라 지원 간 매장 시간으로 봐요');
  early('김민우', '0123', '2026-11-16', '16:00');
  assert.match(reqRows(g).at(-1)[5], /16:00에 퇴근 \(원래 12:00-21:00\)/);
  ok();
  let v = row('김민우', '2026-11-16');
  assert.deepEqual([v[3], v[4], v[7], v[8], v[10]].map(String), ['12:00', '16:00', '', '', ''], '제때 온 사람이 조퇴 승인으로 지각이 되지 않아요');
  assert.equal(mark(g, '김민우', '2026-11-16'), '가산');
  assert.deepEqual(changeRows(g).at(-1).slice(0, 3), ['2026-11-16', '김민우', '12:00-16:00']);
  // 2) 11/17: '가산' 계획, 12:08 출근(지각 8분). 사장님이 칸을 지워도 8분 그대로
  g.gs.setMark_('2026-11-17', '김민우', () => '가산');
  g.setKst('2026-11-17 12:08');
  assert.equal(punch(g, '김민우', '0123', 'in', { ...GASAN, acc: 10 }).late, 8);
  g.gs.adminSetMark('582941', '2026-11', '김민우', 17, '', '가산 12:08');
  v = row('김민우', '2026-11-17');
  assert.deepEqual([v[3], v[4], v[7], v[10]].map((x) => String(x).replace(',', '')), ['12:00', '21:00', '8', '1600']);
  assert.equal(mark(g, '김민우', '2026-11-17'), '가산 12:08');
  // 3) 11/18: '가산' 계획인데 찍는 걸 깜빡 → 정정 11:55 승인(기록 줄이 없던 날)
  g.gs.setMark_('2026-11-18', '김민우', () => '가산');
  g.setKst('2026-11-19 09:00');
  req(g, '김민우', '0123', 'fix', { date: '2026-11-18', type: 'in', time: '11:55', reason: '깜빡함', to: 'admin' });
  ok();
  v = row('김민우', '2026-11-18');
  assert.deepEqual([v[3], v[4], v[5], v[7], v[15]].map(String), ['12:00', '21:00', '11:55', '', '왕십리'], '소속은 자기 매장 그대로');
  assert.equal(mark(g, '김민우', '2026-11-18'), '가산');
  // 4) 앞으로 갈 지원 날의 조퇴: 20:30(왕십리로는 끝난 뒤)도 받아요. 그날 찍으면 그 시간 기준
  g.gs.setMark_('2026-11-20', '김민우', () => '가산');
  early('김민우', '0123', '2026-11-20', '20:30');
  ok();
  g.setKst('2026-11-20 12:00');
  assert.equal(punch(g, '김민우', '0123', 'in', { ...GASAN, acc: 10 }).late, 0);
  assert.deepEqual(row('김민우', '2026-11-20').slice(3, 5), ['12:00', '20:30']);
  // 5) 지원 매장이 적힌 날인데 자기 매장에서 찍었으면 자기 매장 시간(찍은 곳이 먼저)
  g.gs.setMark_('2026-11-23', '김민우', () => '가산');
  g.setKst('2026-11-23 10:20');
  assert.equal(punch(g, '김민우', '0123', 'in').late, 20);
  g.gs.adminSetMark('582941', '2026-11', '김민우', 23, '', mark(g, '김민우', '2026-11-23'));
  assert.deepEqual([3, 4, 7].map((k) => String(row('김민우', '2026-11-23')[k])), ['10:00', '20:00', '20']);
});

test('지점을 옮긴 사람의 옮기기 전 날짜를 다시 세면(기록 정정·조퇴 승인) 그때 소속 매장 시간이에요', () => {
  const g = v3();
  const row = (name, date) => { g.gs.MEMO_ = {}; g.gs.GRID_ = {}; return g.gs.findLog_(g.sheet('출퇴근기록'), date, name).vals.map(String); };
  const ok = () => g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true);
  const fix = (name, pin, date, time) => { req(g, name, pin, 'fix', { date, type: 'in', time, reason: '깜빡함', to: 'admin' }); ok(); };
  // 11/17: 이지은(가산 12:00)이 11:55에 출근. 11/18에 왕십리(10:00)로 옮긴 뒤 그날 조퇴를 승인
  g.setKst('2026-11-17 11:55');
  assert.equal(punch(g, '이지은', '5678', 'in').late, 0);
  g.setKst('2026-11-18 09:00');
  g.gs.adminMove('582941', '이지은', '왕십리', '2026-11-18');
  req(g, '이지은', '5678', 'early', { date: '2026-11-17', earlyType: '조퇴', time: '20:30', reason: '병원', to: 'admin' });
  ok();
  let v = row('이지은', '2026-11-17');
  assert.deepEqual([v[3], v[4], v[7], v[15]], ['12:00', '20:30', '', '가산']);
  // 같은 달 옮기기 전(11/16)에 안 찍은 날의 정정
  fix('이지은', '5678', '2026-11-16', '11:55');
  v = row('이지은', '2026-11-16');
  assert.deepEqual([v[3], v[4], v[7], v[15]], ['12:00', '21:00', '', '가산'], '새 줄의 매장도 그때 소속');
  // 옮긴 뒤는 새 매장 시간
  g.setKst('2026-11-20 09:00');
  fix('이지은', '5678', '2026-11-19', '10:07');
  v = row('이지은', '2026-11-19');
  assert.deepEqual([v[3], v[4], v[7], v[15]], ['10:00', '20:00', '7', '왕십리']);
  // 다음 달 1일에 옮기면 지난달에는 이동 기록이 없어요: 지난달 휴무표 줄의 매장으로 봐요
  g.setKst('2026-12-01 09:00');
  g.gs.adminMove('582941', '최유나', '왕십리', '2026-12-01');
  fix('최유나', '1357', '2026-11-28', '11:55');
  v = row('최유나', '2026-11-28');
  assert.deepEqual([v[3], v[4], v[7], v[15]], ['12:00', '21:00', '', '가산']);
  // 반대로 옮긴 사람의 진짜 지각도 없어지지 않아요
  g.gs.adminMove('582941', '김민우', '가산', '2026-12-01');
  fix('김민우', '0123', '2026-11-27', '10:40');
  v = row('김민우', '2026-11-27');
  assert.deepEqual([v[3], v[4], v[7], v[15]], ['10:00', '20:00', '40', '왕십리']);
});

test('두 매장 점장 칸에 적힌 사람이 맡은 다른 매장에서 출근하면 [의심기록] 다른 매장에서 찍음이 안 남아요(일반 직원은 남아요)', () => {
  const g = v3();
  g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
  g.sheet('매장').getRange(3, 8).setValue('박점장'); // 소속은 왕십리, 가산 점장 칸에도 적음
  g.gs.MEMO_ = {};
  g.setKst('2026-11-16 12:40');
  const r = punch(g, '박점장', '246813', 'in', { ...GASAN, acc: 10 }, 'eeeeeeeeeeeeeeee');
  assert.deepEqual([r.support, r.late], ['가산', 40], '지원 근무 집계와 지원 간 매장 시간 기준 지각은 그대로');
  assert.deepEqual(suspects(g).filter((x) => x[2] === '다른 매장에서 찍음').map((x) => x[1]), [], '맡은 매장 출근은 계획된 근무예요');
  punch(g, '김민우', '0123', 'in', { ...GASAN, acc: 10 });
  assert.deepEqual(suspects(g).filter((x) => x[2] === '다른 매장에서 찍음').map((x) => x[1]), ['김민우'], '일반 직원은 그대로 남아요');
});

test('README [의심기록] 표에 다른 매장에서 찍음이 있어요(그 매장 점장은 빼요)', () => {
  const text = require('fs').readFileSync(require('path').join(__dirname, '..', 'README.md'), 'utf8');
  const a = text.indexOf('\n### [의심기록] 탭\n');
  const table = text.slice(a, text.indexOf('\n### ', a + 1));
  assert.match(table, /\n\| 다른 매장에서 찍음 \| [^\n]*계획 없이 다른 매장에서 출근[^\n]*그 매장 점장은 빼요[^\n]*\|\n/);
});

test('처음 한 번 동의해야 찍혀요. 동의한 날짜가 [직원] 동의 칸에 남아요', () => {
  const g = fresh();
  g.setKst('2026-11-16 09:58');
  const bare = { name: '김민우', pin: '0123', type: 'in', ...NEAR, device: PHONE['김민우'], label: 'x' };
  assert.throws(() => g.gs.punch(bare), /동의가 필요해요/);
  assert.equal(g.gs.getStaffList().staff.find((x) => x.name === '김민우').agreed, false);
  g.gs.punch({ ...bare, agree: true });
  assert.equal(g.sheet('직원').rowDisplay(2)[14], '2026-11-16 09:58');
  assert.equal(g.gs.getStaffList().staff.find((x) => x.name === '김민우').agreed, true);
  g.setKst('2026-11-16 20:00');
  assert.equal(g.gs.punch({ ...bare, type: 'out' }).time, '20:00', '한 번 동의하면 다음부터는 안 물어요');
});

test('예전 [직원] 탭에 동의 칸이 없어도, 처음 동의할 때 칸을 알아서 붙여요', () => {
  const g = fresh();
  const sh = g.sheet('직원');
  sh.getRange(1, 15, 1, 2).setValues([['', '']]); // 동의·텔레그램 머리글이 없던 예전 시트처럼
  g.setKst('2026-11-16 09:58');
  punch(g, '김민우', '0123', 'in');
  assert.equal(sh.rowDisplay(1)[14], '동의');
  assert.equal(sh.rowDisplay(2)[14], '2026-11-16 09:58');
});

test('기록 시간은 누른 순간: 줄이 너무 길면 오류 대신 "다시 눌러주세요"', () => {
  const g = fresh();
  g.setKst('2026-11-16 10:59');
  g.setLockBusy(true);
  assert.throws(() => punch(g, '김민우', '0123', 'in'), /잠깐 밀렸어요. 다시 한 번 눌러주세요/);
  g.setLockBusy(false);
  assert.equal(punch(g, '김민우', '0123', 'in').time, '10:59');
});

test('기록 쓰기는 잠금을 잡은 뒤 [출퇴근기록]을 다시 읽어요: 잠금 전에 읽어 둔 사이 다른 실행이 출근을 적었으면 같은 날 줄을 또 만들지 않아요', () => {
  const g = fresh();
  g.setKst('2026-11-16 11:20');
  const sh = g.sheet('출퇴근기록');
  // 인사 정보 때문에 10:58에 막힌 출근(처음 누른 시각)
  g.props.set('try:2026-11-16:김민우', JSON.stringify({ time: '10:58', min: 658, dist: 30, store: '왕십리', typed: 0, why: 'hr', dev: PHONE.김민우, ag: 1 }));
  g.gs.MEMO_ = {};
  // 이번 실행이 잠금 전에 기록을 읽어 둬요(adminTryPunch·tryAfterHr_처럼)
  assert.equal(g.gs.findLog_(sh, '2026-11-16', '김민우'), null);
  // 그 사이 다른 실행(직원이 인사 정보를 다 넣어서 저절로)이 10:58 출근을 적었어요
  sh.getRange(sh.getLastRow() + 1, 1, 1, 16).setValues([['2026-11-16', '월', '김민우', '10:00', '20:00', '10:58', '', 58, 0, '', 11600, 30, '', '처음 누른 시각으로 적음', '왕십리', '왕십리']]);
  const rows = sh.getLastRow();
  const p = g.gs.person_('김민우'), t = JSON.parse(g.props.get('try:2026-11-16:김민우'));
  assert.throws(() => g.gs.tryWrite_(g.gs.settings_(), p, t, g.gs.nowKst_(), '처음 누른 시각으로 적음(사장님이 11:20에 적음)'), /오늘은 이미 10:58에 출근을 찍었어요\./);
  assert.equal(sh.getLastRow(), rows, '같은 날 줄이 또 생기지 않아요');
});

test('쉬운 비밀번호(1234 등)나 3명 이상 같은 번호면 바꾸라고 알려줘요', () => {
  const g = fresh();
  g.sheet('직원').getRange(2, 3).setValue('1234');
  g.setKst('2026-11-16 09:58');
  assert.equal(punch(g, '김민우', '1234', 'in').weakPin, true);
  assert.equal(punch(g, '이지은', '5678', 'in').weakPin, false);
  g.sheet('직원').getRange(2, 3).setValue('5678');
  g.sheet('직원').getRange(4, 3).setValue('5678'); // 박퇴사(퇴사자도 같은 번호면 셈)
  assert.equal(g.gs.getHome('이지은', '5678').weakPin, true, '셋이 같은 번호');
});

test('직원이 직접 비밀번호 바꾸기', () => {
  const g = fresh();
  assert.throws(() => g.gs.changePin('김민우', '9999', '2468'), /비밀번호가 틀렸어요/);
  assert.throws(() => g.gs.changePin('김민우', '0123', '12'), /4~6자리/);
  assert.throws(() => g.gs.changePin('김민우', '0123', '0123'), /지금 비밀번호와 같아요/);
  assert.throws(() => g.gs.changePin('김민우', '0123', '1234'), /너무 쉬운 번호/);
  g.gs.changePin('김민우', '0123', '2468');
  assert.equal(g.sheet('직원').rowDisplay(2)[2], '2468');
  g.setKst('2026-11-16 09:58');
  assert.throws(() => punch(g, '김민우', '0123', 'in'), /비밀번호가 틀렸어요/);
  assert.equal(punch(g, '김민우', '2468', 'in').time, '09:58');
});

test('사장님이 비밀번호를 미리 정하거나 초기화하고, 폰 등록도 지울 수 있어요', () => {
  const g = fresh();
  g.sheet('직원').getRange(3, 3).setValue(''); // 이지은 PIN 비움
  let t = g.gs.adminToday('582941');
  assert.equal(t.devices.find((d) => d.name === '이지은').pin, '미정');
  t = g.gs.adminSetPin('582941', '이지은', '0581');
  assert.equal(t.devices.find((d) => d.name === '이지은').pin, '정함');
  assert.equal(g.sheet('직원').rowDisplay(3)[2], '0581', '앞의 0도 그대로');
  assert.throws(() => g.gs.adminSetPin('582941', '이지은', '12a4'), /4~6자리/);
  assert.equal(g.gs.adminSetPin('582941', '이지은', '1234').devices.find((d) => d.name === '이지은').pin, '쉬움');
  // 잠긴 직원도 사장님이 비밀번호를 다시 정하면 풀려요
  for (let i = 0; i < 5; i++) assert.throws(() => punch(g, '이지은', '0000', 'in'));
  assert.throws(() => punch(g, '이지은', '1234', 'in'), /잠겼어요/);
  g.gs.adminSetPin('582941', '이지은', '7351');
  g.setKst('2026-11-16 11:59');
  assert.equal(punch(g, '이지은', '7351', 'in').time, '11:59');
  // 폰 초기화
  assert.match(g.sheet('직원').rowDisplay(3)[12], /bbbb/);
  g.gs.adminResetDevice('582941', '이지은');
  assert.equal(g.sheet('직원').rowDisplay(3)[12], '');
  assert.throws(() => g.gs.adminSetPin('1111', '이지은', '5555'), /관리자 비밀번호/);
});

test('직원 화면 한 번에 불러오기: 오늘·요청·퇴근 누락(정정 요청 보내면 사라짐)·비밀번호 오류', () => {
  const g = fresh();
  g.gs.setSetting_('퇴근확인', '함'); // 퇴근 안 찍음 알림·안내를 켠 가게
  g.setKst('2026-11-16 10:00');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-17 09:50');
  let h = g.gs.getHome('김민우', '0123');
  assert.equal(h.today.sIn, '10:00');
  assert.deepEqual(plain(h.missingOut), { date: '2026-11-16', dow: '월', tIn: '10:00' });
  assert.ok(h.requests);
  req(g, '김민우', '0123', 'fix', { date: '2026-11-16', type: 'out', time: '20:00', reason: '깜빡' });
  h = g.gs.getHome('김민우', '0123');
  assert.equal(h.missingOut, null, '정정 요청을 보냈으면 안 보여요');
  assert.equal(h.requests.mine.length, 1);
  const bad = g.gs.getHome('김민우', '9999');
  assert.match(bad.pinError, /비밀번호가 틀렸어요/);
  assert.equal(bad.requests, null);
  assert.equal(g.gs.getHome('김민우', '').requests, null, '비밀번호 없으면 오늘만');
});

test('밤(23시~7시)에는 미출근 알림 검사를 안 해요', () => {
  const g = fresh({ email: 'owner@example.com' });
  g.sheet('직원').getRange(2, 5, 1, 7).setValues([['06:00-15:00', '06:00-15:00', '06:00-15:00', '06:00-15:00', '06:00-15:00', '휴무', '휴무']]);
  g.setKst('2026-11-16 06:30');
  g.gs.checkMissing();
  assert.equal(g.mails.length, 0);
  g.setKst('2026-11-16 07:10');
  g.gs.checkMissing();
  assert.equal(g.mails.length, 1);
});

test('사장님 비밀번호가 0000처럼 쉽거나 6자리보다 짧으면 사장님 화면이 안 열려요(바꾸면 열려요)', () => {
  const g = fresh();
  assert.equal(g.gs.adminToday('582941').info.weakPin, false);
  for (const weak of ['0000', '7777', '12345', '777777', '123456']) {
    g.gs.setSetting_('관리자PIN', weak);
    assert.throws(() => g.gs.adminToday(weak), /관리자 비밀번호가 너무 쉬워요/, weak);
  }
  g.gs.setSetting_('관리자PIN', '820417');
  assert.equal(g.gs.adminToday('820417').info.weakPin, false);
});

/* ───── v3: 점장 결재, 직원 텔레그램, 하루 마감, 근무표, 다음 달 휴무, 공휴일·대체휴무 ───── */

const MGR = { name: '박점장', pin: '246813' };
const TOKEN = '123456789:' + 'A'.repeat(35);
PHONE.박점장 = 'eeeeeeeeeeeeeeee';
PHONE.최유나 = 'ffffffffffffffff';
// fresh() + 왕십리 점장 박점장, 가산 직원 최유나. 점장은 [매장] 점장 칸(8번째)에 이름을 적어요
function v3(opts = {}) {
  const g = fresh(opts);
  g.sheet('직원').getRange(5, 1, 2, 14).setValues([
    ['박점장', '왕십리', '246813', 12000, '', '', '', '', '', '', '', '', '', ''],
    ['최유나', '가산', '1357', 10320, '', '', '', '', '', '', '', '', '', ''],
  ]);
  g.sheet('매장').getRange(2, 8).setValue('박점장');
  g.gs.setup(); // 새 직원 줄을 휴무표에
  if (opts.hr !== false) hrFill(g, ['박점장', '최유나']);
  return g;
}
const ROW = { 김민우: 2, 이지은: 3, 박점장: 5, 최유나: 6 };
// 텔레그램: 사장님 채팅 555, chats = {이름: 직원 채팅 번호}
const tgOn = (g, chats = {}) => {
  g.gs.setSetting_('텔레그램토큰', TOKEN);
  g.gs.setSetting_('텔레그램채팅ID', '555');
  g.gs.setSetting_('텔레그램봇', 'goodphone_test_bot');
  for (const [n, id] of Object.entries(chats)) g.gs.setStaffCell_(ROW[n], '텔레그램', id);
};
const PropertiesServiceGet = (g, k) => g.gs.PropertiesService.getScriptProperties().getProperty(k);
const PropertiesServiceSet = (g, k, v) => { g.gs.PropertiesService.getScriptProperties().setProperty(k, v); g.gs.MEMO_ = {}; };
const sentTo = (g, chat) => g.tg.sent.filter((m) => String(m.chat_id) === String(chat)).map((m) => m.text);
const setting = (g, key) => {
  const sh = g.sheet('설정');
  for (let r = 2; r <= sh.getLastRow(); r++) if (sh.rowDisplay(r)[0] === key) return sh.rowDisplay(r)[1];
  return undefined;
};

test('결재: 직원 → 점장(관리자에게 올리기) → 관리자 승인, 단계마다 알림', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g, { 박점장: '9005', 김민우: '9002' });
  g.setKst('2026-11-16 15:00');
  const list = g.gs.getStaffList();
  assert.deepEqual(plain(list.mgr), { 왕십리: '박점장' });
  assert.deepEqual(plain(list.managers), ['박점장']);

  req(g, '김민우', '0123', 'off', { date: '2026-11-18', reason: '병원' });
  assert.equal(reqRows(g)[0][10], '점장', '점장이 있는 매장은 점장에게 먼저');
  assert.match(sentTo(g, 9005).at(-1), /\[왕십리\] 김민우 · 휴무 요청/);
  assert.match(sentTo(g, 9005).at(-1), /관리자에게 올리기/);
  assert.equal(sentTo(g, 555).length, 0, '사장님께는 점장이 올리면 가요');

  const t = g.gs.adminToday(MGR);
  assert.equal(t.role, 'manager');
  assert.equal(t.me, '박점장');
  assert.deepEqual(Array.from(t.list, (p) => p.name), ['김민우', '박점장'], '자기 매장 직원만');
  assert.equal(t.devices.length, 0, '폰·비밀번호 관리는 관리자만');
  assert.equal(t.requests.length, 1);
  assert.equal(t.requests[0].route, '점장');
  assert.throws(() => g.gs.adminRequest(MGR, t.requests[0].id, true), /관리자\(사장님\)만/, '점장은 승인 못 해요');

  const t2 = g.gs.mgrForward(MGR, t.requests[0].id, '그날 인원 괜찮아요');
  assert.equal(t2.requests[0].route, '관리자');
  const row = reqRows(g)[0];
  assert.equal(row[10], '관리자');
  assert.equal(row[11], '올림 11/16 15:00 박점장 · 그날 인원 괜찮아요');
  assert.match(sentTo(g, 555).at(-1), /김민우 · 휴무 요청 \(점장 확인\)/);
  assert.match(sentTo(g, 555).at(-1), /점장 박점장: 그날 인원 괜찮아요/);
  assert.throws(() => g.gs.mgrForward(MGR, t.requests[0].id, ''), /이미 관리자에게 올라간/);
  assert.equal(g.gs.getRequests('김민우', '0123').mine[0].route, '관리자', '직원 화면에도 단계가 보여요');

  g.gs.adminRequest('582941', t.requests[0].id, true);
  assert.equal(mark(g, '김민우', '2026-11-18'), '휴무');
  assert.match(sentTo(g, 9002).at(-1), /휴무 요청이 승인됐어요/);
  assert.equal(g.mails.length, 0, '텔레그램이 되면 메일은 안 가요');
});

test('결재: 점장이 돌려보내면 직원에게 이유가 가고, 고쳐서 다시 보낼 수 있어요', () => {
  const g = v3();
  tgOn(g, { 김민우: '9002' });
  g.setKst('2026-11-16 15:00');
  req(g, '김민우', '0123', 'off', { date: '2026-11-18', reason: '병원', offType: '월차' });
  const id = reqRows(g)[0][0];
  assert.throws(() => g.gs.mgrReturn(MGR, id, '  '), /이유를 적어주세요/);
  g.gs.mgrReturn(MGR, id, '그날 교육이라 다른 날로');
  const mine = g.gs.getRequests('김민우', '0123').mine[0];
  assert.equal(mine.state, '돌려보냄');
  assert.equal(mine.mgr, '돌려보냄 11/16 15:00 박점장 · 그날 교육이라 다른 날로');
  assert.match(sentTo(g, 9002).at(-1), /월차 요청을 점장이 돌려보냈어요/);
  assert.match(sentTo(g, 9002).at(-1), /이유: 그날 교육이라 다른 날로/);
  assert.throws(() => g.gs.mgrReturn(MGR, id, '또'), /점장이 돌려보낸 요청/);
  assert.throws(() => g.gs.adminRequest('582941', id, true), /점장이 돌려보낸 요청/);
  req(g, '김민우', '0123', 'off', { date: '2026-11-18', reason: '병원', offType: '월차' });
  assert.equal(reqRows(g).length, 2, '같은 날 다시 보낼 수 있어요');
  assert.equal(g.gs.adminToday('582941').requests.length, 1, '돌려보낸 건 관리자 목록에서 빠져요');
});

test('결재: 관리자에게 바로, 점장 본인 요청, 점장이 알림을 안 켰으면 사장님께도', () => {
  const g = v3({ email: 'owner@example.com' });
  g.setKst('2026-11-16 15:00');
  req(g, '김민우', '0123', 'off', { date: '2026-11-18', reason: '병원', to: 'admin' });
  assert.equal(reqRows(g)[0][10], '관리자');
  assert.match(g.mails.at(-1).subject, /\[왕십리\] 김민우 · 휴무 요청$/);
  assert.match(g.mails.at(-1).body, /사장님 화면에서 승인해주세요/);
  assert.throws(() => g.gs.mgrForward(MGR, reqRows(g)[0][0], ''), /이미 관리자에게/);

  req(g, '박점장', '246813', 'off', { date: '2026-11-19', reason: '개인' });
  assert.equal(reqRows(g)[1][10], '관리자', '점장 본인 요청은 관리자에게');

  req(g, '김민우', '0123', 'off', { date: '2026-11-20', reason: '개인' });
  assert.equal(reqRows(g)[2][10], '점장');
  assert.match(g.mails.at(-1).subject, /\(점장 확인 전\)/);
  assert.match(g.mails.at(-1).body, /박점장 점장에게 텔레그램 알림이 안 가서/);

  req(g, '이지은', '5678', 'off', { date: '2026-11-17', reason: '개인' });
  assert.equal(reqRows(g)[3][10], '관리자', '점장이 없는 매장(가산)은 관리자에게');
});

test('점장 화면: 자기 매장만 보고, 관리자 기능은 막혀요', () => {
  const g = v3();
  g.setKst('2026-11-16 10:07');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-16 15:00');
  req(g, '이지은', '5678', 'off', { date: '2026-11-17', reason: '개인' });
  const t = g.gs.adminToday(MGR);
  assert.equal(t.requests.length, 0, '다른 매장 요청은 안 보여요');
  assert.deepEqual(Array.from(t.info.stores, (s) => s.name), ['왕십리']);
  assert.equal(t.info.sheetUrl, '', '시트 주소도 안 줘요');
  assert.equal(t.info.role, 'manager');
  const m = g.gs.adminMonth(MGR, '2026-11');
  assert.deepEqual(Array.from(m.staff, (s) => s.name), ['김민우', '박점장']);
  assert.equal(m.staff[0].lateCount, 1);
  assert.equal(m.staff[0].deduct, 0, '점장 화면에는 차감액이 없어요');
  assert.equal(m.noMoney, true);
  assert.equal(g.gs.adminMonth('582941', '2026-11').staff[0].deduct, 1400);
  for (const f of [() => g.gs.adminSetPin(MGR, '김민우', '4321'), () => g.gs.adminResetDevice(MGR, '김민우'),
    () => g.gs.adminDevice(MGR, '김민우', true), () => g.gs.adminExport(MGR, '2026-11'),
    () => g.gs.adminTelegram(MGR, TOKEN), () => g.gs.adminConfirmWishes(MGR, '')]) {
    assert.throws(f, /관리자\(사장님\)만/);
  }
  g.gs.adminSetPlace(MGR, '왕십리', 37.5, 127.0, 10);
  assert.equal(g.gs.stores_()[0].lat, 37.5);
  assert.throws(() => g.gs.adminSetPlace(MGR, '가산', 37.5, 127.0, 10), /점장님 매장만/);
  assert.throws(() => g.gs.adminToday({ name: '김민우', pin: '0123' }), /점장으로 등록돼 있지 않아요/);
  assert.throws(() => g.gs.adminToday({ name: '박점장', pin: '0000' }), /비밀번호가 틀렸어요/);
  assert.equal(suspects(g).at(-1)[2], '점장 화면 비밀번호 틀림');
  assert.equal(g.gs.adminToday('582941').role, 'admin');
});

test('점장이 매장 위치를 옮기면: 사장님 알림에 옮긴 거리, 150m 넘게 옮기면 [의심기록], 예전 위치는 남겨요. 오차를 안 보내면 안 받아요', () => {
  const g = v3();
  tgOn(g);
  g.setKst('2026-11-16 15:00');
  g.gs.adminSetPlace(MGR, '왕십리', 37.5, 127.0, 10);
  g.gs.MEMO_ = {};
  g.gs.adminSetPlace(MGR, '왕십리', 37.51, 127.0, 10); // 약 1.1km
  const msg = sentTo(g, '555').at(-1);
  assert.match(msg, /박점장 점장이 매장 위치를 다시 등록했어요/);
  assert.match(msg, /예전 위치에서 약 1\.1km 옮김/);
  g.gs.MEMO_ = {};
  const moved = g.gs.suspectsAll_('2026-11-16').filter((s) => s.kind === '매장 위치 이동');
  assert.ok(moved.length >= 1);
  assert.equal(moved.at(-1).name, '박점장');
  assert.match(moved.at(-1).detail, /왕십리 매장 위치를 약 1\.1km 옮김 \(예전 37\.500000, 127\.000000/);
  const rec = g.gs.placeRecs_()['왕십리'];
  assert.equal(rec.lat, '37.510000');
  assert.deepEqual([rec.prev.lat, rec.prev.lng, rec.prev.by], ['37.500000', '127.000000', '박점장']);
  // 조금(150m 안) 옮기면 알림에 거리만, [의심기록]은 안 늘어요
  const n = moved.length;
  g.gs.MEMO_ = {};
  g.gs.adminSetPlace(MGR, '왕십리', 37.5105, 127.0, 10); // 약 56m
  assert.match(sentTo(g, '555').at(-1), /예전 위치에서 약 56m 옮김/);
  g.gs.MEMO_ = {};
  assert.equal(g.gs.suspectsAll_('2026-11-16').filter((s) => s.kind === '매장 위치 이동').length, n);
  // 점장은 오차(acc)를 꼭 보내야 해요(화면의 [다시 등록]은 늘 보내요. 직접 불러서 아무 좌표나 넣지 못하게)
  for (const acc of [undefined, null, '']) assert.throws(() => g.gs.adminSetPlace(MGR, '왕십리', 37.6, 127.0, acc), /오차/);
  g.gs.MEMO_ = {};
  assert.equal(g.gs.placeRecs_()['왕십리'].lat, '37.510500', '막힌 건 안 바꿔요');
  // 사장님은 그대로(오차 없이도 되고, 알림·[의심기록] 없음)
  const sent = g.tg.sent.length;
  g.gs.adminSetPlace('582941', '왕십리', STORE.lat, STORE.lng);
  g.gs.MEMO_ = {};
  assert.equal(g.tg.sent.length, sent);
  assert.equal(g.gs.suspectsAll_('2026-11-16').filter((s) => s.kind === '매장 위치 이동').length, n);
});

test('점장이 매장 위치를 150m 안으로 여러 번 나눠 옮겨도: 처음 위치에서 멀어지면 [의심기록]·알림에 처음 좌표가 나오고, 사장님 [설정]에도 보여요', () => {
  const g = v3(); // 사장님이 등록한 왕십리 위치는 37.5665, 126.978
  tgOn(g);
  g.setKst('2026-11-16 15:00');
  const step = 140 / 111195; // 북쪽으로 약 140m(위도 1도 ≈ 111.2km)
  let mgrInfo = null;
  for (let i = 1; i <= 4; i++) { g.gs.MEMO_ = {}; mgrInfo = g.gs.adminSetPlace(MGR, '왕십리', STORE.lat + step * i, STORE.lng, 10); }
  g.gs.MEMO_ = {};
  const moved = g.gs.suspectsAll_('2026-11-16').filter((s) => s.kind === '매장 위치 이동');
  assert.equal(moved.length, 2, '처음 위치(또는 지난번에 남긴 곳)에서 150m 넘게 멀어질 때마다 남겨요: ' + JSON.stringify(moved));
  assert.match(moved[0].detail, /약 140m 옮김 .*처음 위치 37\.566500, 126\.978000에서 약 280m/);
  assert.match(moved[1].detail, /처음 위치 37\.566500, 126\.978000에서 약 560m/);
  const msgs = sentTo(g, '555').slice(-4);
  assert.doesNotMatch(msgs[0], /처음 위치/, '처음 옮길 때는 예전 위치가 곧 처음 위치예요');
  for (const t of msgs.slice(1)) assert.match(t, /처음 위치 37\.566500, 126\.978000에서 약 \d+m/);
  // 사장님 [설정] 매장 줄에 처음 좌표(되돌릴 수 있게). 점장 화면에는 안 보여요
  assert.match(g.gs.info_(g.gs.settings_()).stores.find((s) => s.name === '왕십리').placeFrom, /처음 위치 37\.566500, 126\.978000에서 약 560m/);
  assert.equal(mgrInfo.stores[0].placeFrom, '');
  // 사장님이 다시 등록하면 그곳이 처음 위치예요
  g.gs.adminSetPlace('582941', '왕십리', STORE.lat, STORE.lng);
  g.gs.MEMO_ = {};
  assert.equal(g.gs.info_(g.gs.settings_()).stores.find((s) => s.name === '왕십리').placeFrom, '');
});

test('점장이 옮긴 매장 위치를 안내대로 시트 [매장] 탭에 예전 좌표를 적어 되돌리면: [설정]에 "다시 등록" 빨간 글 대신 되돌림이 보여요', () => {
  const g = v3(); // 사장님이 앱으로 등록한 왕십리 위치는 37.5665, 126.978
  tgOn(g);
  g.setKst('2026-11-16 15:00');
  g.gs.adminSetPlace(MGR, '왕십리', STORE.lat + 200 / 111195, STORE.lng, 10); // 북쪽으로 약 200m
  const m = /예전 좌표: ([\d.]+), ([\d.]+)/.exec(sentTo(g, '555').at(-1));
  assert.ok(m, sentTo(g, '555').at(-1));
  const s0 = g.gs.storeOf_('왕십리');
  g.sheet('매장').getRange(s0.row, s0.cLat + 1).setValue(m[1]); // 사장님이 시트에 예전 좌표를 다시 적음
  g.sheet('매장').getRange(s0.row, s0.cLng + 1).setValue(m[2]);
  g.gs.MEMO_ = {};
  const st = plain(g.gs.adminToday('582941')).info.stores.find((s) => s.name === '왕십리');
  assert.equal(st.typed, false, '앱으로 등록한 기록이 없는 좌표가 아니에요');
  assert.match(st.placeBy, /예전 좌표로 되돌림/);
  assert.equal(st.placeFrom, '');
  // 그 뒤 점장이 다시 300m 옮기면 처음 위치는 되돌린 좌표예요
  g.gs.adminSetPlace(MGR, '왕십리', STORE.lat + 300 / 111195, STORE.lng, 10);
  g.gs.MEMO_ = {};
  const base = g.gs.placeRecs_()['왕십리'].base;
  assert.deepEqual([base.lat, base.lng], [m[1], m[2]]);
  // 또 옮긴 걸 같은 좌표로 또 되돌려도 되돌림이에요(사장님이 앱으로 등록했던 좌표라서)
  g.sheet('매장').getRange(s0.row, s0.cLat + 1).setValue(m[1]);
  g.sheet('매장').getRange(s0.row, s0.cLng + 1).setValue(m[2]);
  g.gs.MEMO_ = {};
  const st2 = plain(g.gs.adminToday('582941')).info.stores.find((s) => s.name === '왕십리');
  assert.equal(st2.typed, false);
  assert.match(st2.placeBy, /예전 좌표로 되돌림/);
});

test('점장이 매장 위치를 두 번 연달아 멀리 옮긴 뒤 알림의 예전 좌표(첫 번째로 옮긴 곳)로 되돌리면: 처음 위치에서 아직 멀어서 사장님 [설정]에 처음 좌표가 빨갛게 남아요', () => {
  const g = v3(); // 사장님이 앱으로 등록한 왕십리 위치는 37.5665, 126.978
  tgOn(g);
  g.setKst('2026-11-16 15:00');
  g.gs.adminSetPlace(MGR, '왕십리', STORE.lat + 300 / 111195, STORE.lng, 10); // 북쪽으로 약 300m(첫 번째로 옮긴 곳)
  g.gs.MEMO_ = {};
  g.gs.adminSetPlace(MGR, '왕십리', STORE.lat + 600 / 111195, STORE.lng, 10); // 또 약 300m
  const m = /예전 좌표: ([\d.]+), ([\d.]+)/.exec(sentTo(g, '555').at(-1));
  assert.ok(m, sentTo(g, '555').at(-1));
  const s0 = g.gs.storeOf_('왕십리');
  g.sheet('매장').getRange(s0.row, s0.cLat + 1).setValue(m[1]); // 사장님이 알림의 예전 좌표를 시트에 다시 적음
  g.sheet('매장').getRange(s0.row, s0.cLng + 1).setValue(m[2]);
  g.gs.MEMO_ = {};
  const st = plain(g.gs.adminToday('582941')).info.stores.find((s) => s.name === '왕십리');
  assert.equal(st.typed, false);
  assert.match(st.placeBy, /예전 좌표로 되돌림/);
  assert.match(st.placeFrom, /되돌린 좌표도 처음 위치 37\.5665\d*, 126\.978\d*에서 약 300m 떨어져 있어요.*처음 좌표/);
  // 점장 화면에는 처음 좌표가 안 보여요
  assert.equal(plain(g.gs.adminToday(MGR)).info.stores.find((s) => s.name === '왕십리').placeFrom, '');
  // 처음 좌표를 적으면 빨간 줄이 없어져요
  g.sheet('매장').getRange(s0.row, s0.cLat + 1).setValue('37.566500');
  g.sheet('매장').getRange(s0.row, s0.cLng + 1).setValue('126.978000');
  g.gs.MEMO_ = {};
  const st2 = plain(g.gs.adminToday('582941')).info.stores.find((s) => s.name === '왕십리');
  assert.equal(st2.typed, false);
  assert.match(st2.placeBy, /예전 좌표로 되돌림/);
  assert.equal(st2.placeFrom, '');
});

test('두 번 연달아 멀리 옮긴 걸 예전 좌표(첫 번째로 옮긴 곳)로 되돌린 뒤 점장이 그 근처에서 다시 등록해도: 처음 위치를 잊지 않고 빨간 줄·[의심기록]·알림이 이어져요', () => {
  const g = v3(); // 사장님이 앱으로 등록한 왕십리 위치는 37.5665, 126.978
  tgOn(g);
  g.setKst('2026-11-16 15:00');
  g.gs.adminSetPlace(MGR, '왕십리', STORE.lat + 300 / 111195, STORE.lng, 10); // 북쪽으로 약 300m(첫 번째로 옮긴 곳)
  g.gs.MEMO_ = {};
  g.gs.adminSetPlace(MGR, '왕십리', STORE.lat + 600 / 111195, STORE.lng, 10); // 또 약 300m
  const m = /예전 좌표: ([\d.]+), ([\d.]+)/.exec(sentTo(g, '555').at(-1));
  assert.ok(m, sentTo(g, '555').at(-1));
  const s0 = g.gs.storeOf_('왕십리');
  g.sheet('매장').getRange(s0.row, s0.cLat + 1).setValue(m[1]); // 사장님이 알림의 예전 좌표를 시트에 다시 적음
  g.sheet('매장').getRange(s0.row, s0.cLng + 1).setValue(m[2]);
  g.gs.MEMO_ = {};
  // 다음 날 점장이 되돌린 곳에서 약 20m 떨어진 곳에서 [다시 등록]
  g.setKst('2026-11-17 10:00');
  g.gs.adminSetPlace(MGR, '왕십리', STORE.lat + 320 / 111195, STORE.lng, 10);
  g.gs.MEMO_ = {};
  const base = g.gs.placeRecs_()['왕십리'].base;
  assert.deepEqual([base.lat, base.lng], ['37.566500', '126.978000'], '처음 위치는 사장님이 등록한 곳 그대로예요');
  const st = plain(g.gs.adminToday('582941')).info.stores.find((s) => s.name === '왕십리');
  assert.match(st.placeFrom, /처음 위치 37\.566500, 126\.978000에서 약 320m/);
  const moved = g.gs.suspectsAll_('2026-11-17').filter((s) => s.kind === '매장 위치 이동');
  assert.equal(moved.length, 1, JSON.stringify(moved));
  assert.match(moved[0].detail, /처음 위치 37\.566500, 126\.978000에서 약 320m/);
  assert.match(sentTo(g, '555').at(-1), /처음 위치 37\.566500, 126\.978000에서 약 320m/);
});

test('시트에 손으로 적은 좌표(앱으로 등록한 적 없음)로 되돌리면 되돌림으로 보지 않아요: [설정]에 "다시 등록" 빨간 글이 그대로', () => {
  const g = v3();
  tgOn(g);
  g.setKst('2026-11-16 15:00');
  const X = ['37.570097', '126.978000']; // 사장님이 지도에서 옮겨 적은 좌표(매장에서 북쪽으로 약 400m)
  const s0 = g.gs.storeOf_('왕십리');
  const put = (p) => { g.sheet('매장').getRange(s0.row, s0.cLat + 1).setValue(p[0]); g.sheet('매장').getRange(s0.row, s0.cLng + 1).setValue(p[1]); g.gs.MEMO_ = {}; };
  const view = () => plain(g.gs.adminToday('582941')).info.stores.find((s) => s.name === '왕십리');
  put(X);
  assert.equal(view().typed, true, '손으로 적은 좌표');
  g.gs.adminSetPlace(MGR, '왕십리', STORE.lat, STORE.lng, 10); // 점장이 매장 안에서 [다시 등록]
  assert.match(sentTo(g, '555').at(-1), /예전 좌표: 37\.570097, 126\.978000/);
  g.gs.MEMO_ = {};
  assert.equal(view().typed, false);
  put(X); // 알림을 보고 시트를 X로 되돌림
  const st = view();
  assert.equal(st.typed, true, '앱으로 등록한 기록이 없는 좌표예요(매장 안에서 [다시 등록]이 맞는 안내)');
  assert.doesNotMatch(st.placeBy, /되돌림/);
  // 점장이 또 옮긴 뒤 X로 되돌려도(처음 위치가 X) 그대로예요
  g.gs.adminSetPlace(MGR, '왕십리', STORE.lat, STORE.lng, 10);
  put(X);
  assert.equal(view().typed, true);
});

test('직원 텔레그램 알림 켜기: 링크 → [시작] → 연결 확인. 사장님 연결은 직원 메시지를 건너뛰어요', () => {
  const g = v3();
  assert.throws(() => g.gs.staffTgStart('김민우', '0123'), /아직 텔레그램 알림을 연결하지 않았어요/);
  assert.equal(g.gs.getHome('김민우', '0123').tg, '', '사장님이 봇을 연결하기 전엔 안 보여요');
  const own = g.gs.adminTelegram('582941', TOKEN);
  assert.equal(own.info.tgBot, 'goodphone_test_bot');
  assert.equal(g.gs.getHome('김민우', '0123').tg, 'off');
  assert.throws(() => g.gs.staffTgStart('김민우', '1111'), /비밀번호가 틀렸어요/);
  const s = g.gs.staffTgStart('김민우', '0123');
  assert.match(s.url, /^https:\/\/t\.me\/goodphone_test_bot\?start=g[0-9a-f]{15}$/);
  const code = s.url.split('start=')[1];
  assert.throws(() => g.gs.staffTgCheck('김민우', '0123'), /아직 연결 전이에요/);
  g.tg.updates.push({ update_id: 10, message: { chat: { id: 9002, type: 'private' }, text: '/start ' + code } });
  assert.equal(g.gs.staffTgCheck('김민우', '0123').tg, 'on');
  assert.equal(g.gs.getHome('김민우', '0123').tg, 'on');
  assert.equal(g.gs.staff_().find((p) => p.name === '김민우').tg, '9002');
  assert.match(sentTo(g, 9002).at(-1), /알림 연결 완료/);
  assert.throws(() => g.gs.staffTgCheck('김민우', '0123'), /연결 시간\(30분\)이 지났어요/, '코드는 한 번만');

  // 사장님 연결 확인: 연결 코드가 맞는 메시지만 봐요(같은 때 직원이 봇에게 말을 걸어도 잘못 연결되지 않아요)
  assert.throws(() => g.gs.adminTelegramLink('582941'), /봇에게 온 연결 코드가 없어요/);
  g.tg.updates.push({ update_id: 11, message: { chat: { id: 555, type: 'private' }, text: '/start ' + own.code } });
  g.tg.updates.push({ update_id: 12, message: { chat: { id: 9002, type: 'private' }, text: '고마워요' } });
  g.tg.updates.push({ update_id: 13, message: { chat: { id: 9007, type: 'private' }, text: '/start' } });
  g.tg.updates.push({ update_id: 14, message: { chat: { id: 9008, type: 'private' }, text: '/start g0123456789abcde' } });
  assert.equal(g.gs.adminTelegramLink('582941').tg, '연결됨');
  assert.equal(setting(g, '텔레그램채팅ID'), '555');
  assert.throws(() => g.gs.adminTelegramLink('582941'), /연결 코드 시간/, '코드는 한 번만');
  // 단톡방: 봇을 초대하고 그 방에 '/start@봇이름 코드'
  const code2 = g.gs.adminTelegramCode('582941').code;
  g.tg.updates.push({ update_id: 15, message: { chat: { id: -100777, type: 'group' }, text: '/start@goodphone_test_bot ' + code2 } });
  assert.equal(g.gs.adminTelegramLink('582941').tg, '연결됨');
  assert.equal(setting(g, '텔레그램채팅ID'), '-100777');

  assert.equal(g.gs.staffTgOff('김민우', '0123').tg, 'off');
  assert.equal(g.gs.getHome('김민우', '0123').tg, 'off');
  g.gs.adminTelegramOff('582941');
  assert.equal(setting(g, '텔레그램봇'), '');
});

test('직원 알림: 대타 구함은 같은 매장 동료에게, 수락·승인 결과는 당사자에게', () => {
  const g = v3();
  tgOn(g, { 김민우: '9002', 박점장: '9005', 이지은: '9003' });
  g.setKst('2026-11-16 15:00');
  req(g, '김민우', '0123', 'swap', { date: '2026-11-18', to: 'admin' });
  assert.match(sentTo(g, 9005).at(-1), /동료가 대타를 구해요/);
  assert.match(sentTo(g, 9005).at(-1), /11\/18\(수\) 10:00-20:00 · 김민우 님 대신/);
  assert.equal(sentTo(g, 9003).length, 0, '다른 매장(가산) 직원에게는 안 가요');
  const id = reqRows(g)[0][0];
  g.gs.takeSwap('박점장', '246813', id);
  assert.match(sentTo(g, 9002).at(-1), /대타를 구했어요/);
  assert.match(sentTo(g, 555).at(-1), /대타 수락 · 승인해주세요/);
  g.gs.adminRequest('582941', id, true);
  assert.match(sentTo(g, 9002).at(-1), /대타 요청이 승인됐어요/);
  assert.match(sentTo(g, 9005).at(-1), /대타가 승인됐어요/);
  assert.match(sentTo(g, 9005).at(-1), /근무가 확정됐어요/);
});

test('출근 알림: 텔레그램을 켠 직원에게 출근 20분 전 한 번, 안 찍으면 본인에게도', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g, { 김민우: '9002' });
  g.setKst('2026-11-16 09:34');
  g.gs.checkMissing();
  assert.equal(sentTo(g, 9002).length, 0, '26분 전이라 아직(약 20분 전 = 15~25분 전)');
  g.setKst('2026-11-16 09:45');
  g.gs.checkMissing();
  assert.match(sentTo(g, 9002).at(-1), /곧 출근이에요/);
  assert.match(sentTo(g, 9002).at(-1), /오늘 10:00 출근 \(왕십리\)/);
  g.setKst('2026-11-16 09:55');
  g.gs.checkMissing();
  assert.equal(sentTo(g, 9002).length, 1, '한 번만');
  g.setKst('2026-11-16 10:15');
  g.gs.checkMissing();
  assert.match(sentTo(g, 9002).at(-1), /아직 출근을 안 찍었어요/);
  assert.match(sentTo(g, 555).at(-1), /아직 출근 안 찍은 직원 2명/);
  // 0으로 바꾸면 출근 전 알림은 안 가요
  g.gs.setSetting_('출근전알림(분)', '0');
  g.setKst('2026-11-17 09:45');
  g.gs.checkMissing();
  assert.equal(sentTo(g, 9002).length, 2);
});

// 11/20(금) 휴무표 칸에 적힌 매장(cell)으로 지원 가는 날. 김민우는 왕십리(10:00-20:00), 최유나는 가산(12:00-21:00) 직원이에요
function supportDay({ who = '김민우', cell = '가산', own = '', hol = '' } = {}) {
  const g = v3({ email: 'owner@example.com' }), day = '2026-11-20', pin = { 김민우: '0123', 최유나: '1357' }[who];
  tgOn(g, { [who]: '9100' });
  if (hol) g.gs.setSetting_('공휴일추가', day + ' ' + hol);
  g.gs.setMark_(day, who, () => cell);
  if (own) g.sheet('근무변경').getRange(2, 1, 1, 4).setValues([[day, who, own, '사장님이 정함']]);
  g.gs.MEMO_ = {};
  const at = (t) => { g.setKst(day + ' ' + t); g.gs.MEMO_ = {}; };
  return {
    g, at, pin,
    check: (t) => { // t에 도는 10분 검사가 본인에게 보낸 글과, 사장님께 보낸 글에서 이 사람 줄
      const a = sentTo(g, 9100).length, b = sentTo(g, 555).length;
      at(t);
      g.gs.checkMissing();
      return [sentTo(g, 9100).slice(a).join('|'), sentTo(g, 555).slice(b).join('\n').split('\n').filter((x) => x.includes(who)).join('|')];
    },
  };
}

test('출근 알림: 다른 매장에 지원 가는 날은 그 매장 이름과 그 매장 출근 시간으로 알려요(따로 정한 시간이 있으면 그 시간)', () => {
  const cases = [
    // [누가 어디로, 아무 알림도 없어야 하는 때, 출근 전 알림 때, 출근 시간, 미출근 알림 때]
    [{}, ['09:45', '10:15', '11:30'], '11:45', '12:00', '12:15'], // 왕십리(10시) → 가산(12시)
    [{ who: '최유나', cell: '왕십리' }, ['09:25'], '09:45', '10:00', '10:15'], // 가산(12시) → 왕십리(10시)
    [{ own: '13:00-18:00' }, ['09:45', '10:15', '11:45', '12:15'], '12:45', '13:00', '13:15'],
  ];
  for (const [opts, quiet, pre, start, miss] of cases) {
    const w = supportDay(opts), who = opts.who || '김민우', to = opts.cell || '가산', say = who + ' → ' + to + ' ' + (opts.own || '');
    for (const t of quiet) assert.deepEqual(w.check(t), ['', ''], say + ': ' + t + '에는 아직 알릴 게 없어요');
    const [soon, none] = w.check(pre);
    assert.match(soon, new RegExp('곧 출근이에요[\\s\\S]*오늘 ' + start + ' 출근 \\(' + to + '\\)'), say);
    assert.equal(none, '');
    const [me, boss] = w.check(miss);
    assert.match(me, new RegExp('아직 출근을 안 찍었어요[\\s\\S]*오늘 ' + start + ' 출근이에요'), say);
    assert.equal(boss, '[' + to + '] ' + who + ' (출근 예정 ' + start + ')', say);
    // 끝내 안 왔어요: 밤 마감 글도 같은 시간이에요(칸의 매장 이름은 그대로 둬요)
    assert.equal(w.check('23:35')[1], '[' + (who === '최유나' ? '가산' : '왕십리') + '] ' + who + ' (' + to + ', 예정 ' + start + ')', say);
    assert.equal(mark(w.g, who, '2026-11-20'), to);
  }
});

test('출근 알림: 공휴일에 지원 가는 날은 지원 갈 매장이 열었는지로 봐요', () => {
  const open = (w, name, pin, pos, t) => { w.at(t); punch(w.g, name, pin, 'in', { ...pos, acc: 10 }); };
  // 자기 매장(왕십리)만 열었어요: 지원 갈 가산은 쉬는지 몰라서 안 알려요
  const a = supportDay({ hol: '회사창립일' });
  open(a, '박점장', '246813', NEAR, '09:50');
  assert.deepEqual([a.check('11:45'), a.check('12:15')], [['', ''], ['', '']]);
  // 지원 갈 가산만 열었어요: 평소처럼 알려요
  const b = supportDay({ hol: '회사창립일' });
  b.g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
  open(b, '최유나', '1357', GASAN, '11:40');
  assert.match(b.check('11:45')[0], /오늘 12:00 출근 \(가산\)/);
  assert.equal(b.check('12:15')[1], '[가산] 김민우 (출근 예정 12:00)');
});

test('지원 가는 날의 화면·[늦어요]·[오늘 못 나가요]: 지원 간 매장 출근 시간이에요', () => {
  const row = (w) => { const r = w.g.gs.adminToday('582941').list.find((x) => x.name === '김민우'); return [r.sIn, r.sOut, r.status]; };
  const w = supportDay();
  w.at('10:30');
  assert.deepEqual(plain(w.g.gs.getToday('김민우', w.pin)), { date: '2026-11-20', sIn: '12:00', sOut: '21:00', tIn: '', tOut: '' }, '직원 화면 오늘 근무');
  assert.deepEqual(plain(w.g.gs.getHome('김민우', w.pin).pre), { from: '11:35', start: '12:00' }, '출근 전 알림이 오는 때');
  assert.deepEqual(row(w), ['12:00', '21:00', '출근 전'], '사장님 [오늘]');
  w.at('11:50');
  assert.deepEqual(plain(w.g.gs.lateNotice('김민우', w.pin, 10, '지하철 지연').late), { min: 10, until: '12:10', why: '지하철 지연' });
  assert.match(sentTo(w.g, 555).at(-1), /\[가산\] 김민우 약 10분 늦어요[\s\S]*오늘 12:00 출근 → 12:10쯤 와요/);
  w.at('12:15');
  assert.deepEqual(row(w), ['12:00', '21:00', '미출근']);
  const off = supportDay();
  tgOn(off.g, { 박점장: '9005' }); // 결재 알림은 점장이 받고, 사장님께는 '오늘 못 나와요'가 따로 가요
  off.at('09:00');
  off.g.gs.offToday('김민우', off.pin, '병가', '몸살');
  assert.ok(sentTo(off.g, 555).some((t) => /\[가산\] 김민우 오늘 못 나와요[\s\S]*11\/20\(금\) 12:00-21:00 근무/.test(t)), sentTo(off.g, 555).join('|'));
});

test('하루 마감 정리: 23:30 뒤 한 번. 결근?·퇴근 안 찍음·요약, 정정 승인하면 결근?이 바뀌어요', () => {
  const g = v3({ email: 'owner@example.com' });
  g.gs.setSetting_('퇴근확인', '함'); // 퇴근 안 찍음 알림·안내를 켠 가게
  tgOn(g, { 이지은: '9003' });
  g.setKst('2026-11-16 12:03');
  punch(g, '이지은', '5678', 'in');
  g.setKst('2026-11-16 09:58');
  punch(g, '박점장', '246813', 'in');
  g.setKst('2026-11-16 20:01');
  punch(g, '박점장', '246813', 'out');
  g.setKst('2026-11-16 21:00');
  req(g, '최유나', '1357', 'fix', { date: '2026-11-16', type: 'in', time: '12:00', reason: '깜빡' });
  g.setKst('2026-11-16 23:10');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-16'), '', '23:30 전에는 정리 안 해요');
  g.setKst('2026-11-16 23:35');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-16'), '결근?');
  assert.equal(mark(g, '최유나', '2026-11-16'), '', '그날 요청을 보낸 사람은 빼요');
  assert.equal(mark(g, '박점장', '2026-11-16'), '');
  const sum = g.tg.sent.find((m) => String(m.chat_id) === '555' && /하루 마감 정리/.test(m.text));
  assert.ok(sum);
  assert.equal(sum.disable_notification, true, '밤이라 소리 없이');
  assert.match(sum.text, /11\/16\(월\) · 출근 2명/);
  assert.match(sum.text, /결근\? \(기록 없음\) 1명 → 휴무표에 "결근\?"으로 적었어요\n\[왕십리\] 김민우 \(예정 10:00\)/);
  assert.match(sum.text, /퇴근 안 찍음 1명\n\[가산\] 이지은 \(출근 12:03\)/);
  assert.match(sentTo(g, 9003).at(-1), /퇴근을 안 찍었어요/);
  const n = g.tg.sent.length;
  g.setKst('2026-11-16 23:45');
  g.gs.checkMissing();
  g.setKst('2026-11-17 02:00');
  g.gs.checkMissing();
  assert.equal(g.tg.sent.length, n, '한 번만');

  g.setKst('2026-11-17 10:00');
  req(g, '김민우', '0123', 'fix', { date: '2026-11-16', type: 'in', time: '10:05', reason: '폰 배터리' });
  g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true);
  assert.equal(mark(g, '김민우', '2026-11-16'), '10:05', '결근?이 지각 시간으로 바뀌어요');
});

test('하루 마감 정리: 밤에 못 돌았으면 새벽에 어제 것을 해요', () => {
  const g = v3({ email: 'owner@example.com' });
  g.setKst('2026-11-17 00:50');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-16'), '결근?');
  assert.match(g.mails.at(-1).subject, /하루 마감 정리/);
  assert.match(g.mails.at(-1).body, /11\/16\(월\)/);
});

// 10분 자동 실행을 그 시각에 한 번. 끝난 마감(close: 표시)과 사장님께 간 요약의 날짜
const runAt = (g, when) => { g.setKst(when); g.gs.checkMissing(); };
const closedOn = (g, ...days) => days.filter((d) => PropertiesServiceGet(g, 'close:' + d));
const closeSums = (g) => g.mails.filter((m) => /하루 마감 정리/.test(m.subject)).map((m) => /\n(\d+\/\d+)\(.\).* · 출근 /.exec(m.body)[1]);

test('하루 마감 정리: 밤새 한 번도 못 돌았으면 다음 날 오후 1시 뒤에 그날 것을 한 번 해요(모두 출근을 찍는 아침에는 안 해요)', () => {
  const g = v3({ email: 'owner@example.com' });
  const piled = () => { g.gs.MEMO_ = {}; return plain(g.gs.subRows_()).filter((r) => /적립/.test(r.kind)).map((r) => [r.date, r.name, r.days].join(' ')); };
  runAt(g, '2026-11-20 23:35');
  // 11/21(토): 김민우는 쉬는 날에 나와서 일했고, 이지은은 근무하는 날인데 기록이 없어요. 밤 11시 20분 뒤로 자동 실행이 멈췄어요
  g.setKst('2026-11-21 10:00');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-21 20:00');
  punch(g, '김민우', '0123', 'out');
  runAt(g, '2026-11-21 23:20');
  for (const t of ['06:05', '09:00', '12:50']) runAt(g, '2026-11-22 ' + t);
  assert.deepEqual([mark(g, '이지은', '2026-11-21'), piled(), closeSums(g)], ['', [], ['11/20']], '아침에는 줄(잠금)을 오래 잡지 않아요');
  runAt(g, '2026-11-22 13:05');
  assert.equal(mark(g, '이지은', '2026-11-21'), '결근?');
  assert.deepEqual([piled(), closeSums(g), closedOn(g, '2026-11-21')], [['2026-11-21 김민우 1'], ['11/20', '11/21'], ['2026-11-21']]);
  for (const t of ['13:15', '17:55']) runAt(g, '2026-11-22 ' + t);
  assert.deepEqual([piled().length, closeSums(g).length], [1, 2], '한 번만 해요');
  runAt(g, '2026-11-22 23:35');
  assert.deepEqual(closeSums(g), ['11/20', '11/21', '11/22'], '그날 밤 것은 평소대로');
});

test('하루 마감 정리: 못 한 밤이 여럿이면 이른 날부터 한 번에 하루씩(사흘 밤까지). 그사이 하룻밤만 빠졌어도 해요', () => {
  const g = v3({ email: 'owner@example.com' });
  runAt(g, '2026-11-16 23:35');
  runAt(g, '2026-11-20 09:00'); // 17·18·19일 밤을 못 돌았어요
  for (const [t, want] of [['13:05', ['2026-11-17']], ['13:15', ['2026-11-17', '2026-11-18']], ['13:25', ['2026-11-17', '2026-11-18', '2026-11-19']], ['13:35', ['2026-11-17', '2026-11-18', '2026-11-19']]]) {
    runAt(g, '2026-11-20 ' + t);
    assert.deepEqual(closedOn(g, '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'), want, t);
  }
  assert.deepEqual(closeSums(g), ['11/16', '11/17', '11/18', '11/19']);
  // 17일 밤만 못 돌고 18일은 저녁에야 고쳐서 밤 마감은 했어요
  const g2 = v3({ email: 'owner@example.com' });
  for (const w of ['2026-11-16 23:35', '2026-11-18 19:00', '2026-11-18 23:35', '2026-11-19 13:05']) runAt(g2, w);
  assert.deepEqual(closeSums(g2), ['11/16', '11/18', '11/17']);
});

test('하루 마감 정리: 뒤늦게 하는 요약은 보내는 날에 맞춰 말해요(수습·계약 끝은 며칠 남았는지 다시 세고, 이미 지난 날의 모자란 매장은 빼요)', () => {
  const g = v3({ email: 'owner@example.com' });
  const due = (name, rec) => { g.gs.hrWrite_(g.gs.hrFind_(name).row, rec); g.gs.MEMO_ = {}; };
  due('이지은', { probEnd: '2026-11-20' });
  due('최유나', { contractEnd: '2026-11-21' });
  due('박점장', { contractEnd: '2026-11-27' });
  for (const d of ['2026-11-20', '2026-11-21']) for (const n of ['이지은', '최유나']) g.gs.setMark_(d, n, () => '휴무'); // 가산에 아무도 없는 날
  const body = () => g.mails.filter((m) => /하루 마감 정리/.test(m.subject)).at(-1).body;
  runAt(g, '2026-11-18 23:35');
  runAt(g, '2026-11-21 13:05'); // 19일·20일 밤을 못 돌았어요
  assert.match(body(), /\n11\/19\(목\) · 출근 /);
  assert.match(body(), /\n\[가산\] 이지은 수습 끝 11\/20\(금\) · 지났어요\n/);
  assert.doesNotMatch(body(), /사람이 모자란 매장/, '11/20은 이미 지났어요');
  runAt(g, '2026-11-21 13:15');
  assert.match(body(), /\n11\/20\(금\) · 출근 /);
  assert.match(body(), /\n\[가산\] 최유나 계약 끝 11\/21\(토\) · 오늘이에요\n\[왕십리\] 박점장 계약 끝 11\/27\(금\) · 6일 남음\n/);
  assert.match(body(), /\n11\/21\(토\) 사람이 모자란 매장 1곳[^\n]*\n오늘 가산 0명 근무 · /);
});

test('하루 마감 정리: 못 한 밤을 뒤늦게 할 때는 그날까지 다니고 그사이 퇴사 처리된 사람도 봐요. 이제 앱을 못 쓰는 본인에게는 안 보내요', () => {
  // 11/21(토)이 두 사람의 마지막 근무일. 이지은은 근무하는 날인데 안 나왔고, 김민우는 쉬는 날에 나와서 일하고 퇴근을 안 찍었어요
  for (const [how, retired, closed] of [['저절로', '2026-11-22 09:00', '2026-11-22 13:05'], ['사장님이 아침에', '2026-11-22 09:00', '2026-11-22 13:05'], ['새벽 5시 뒤', '2026-11-22 05:10', '2026-11-22 05:10']]) {
    const g = v3();
    tgOn(g, { 김민우: '9002', 이지은: '9003' });
    g.gs.setSetting_('퇴근확인', '함');
    const quit = () => ['김민우', '이지은'].forEach((n) => g.gs.adminRetire('582941', n, '2026-11-21', '자진 퇴사'));
    runAt(g, '2026-11-20 23:35');
    g.setKst('2026-11-21 10:00');
    punch(g, '김민우', '0123', 'in');
    if (how !== '사장님이 아침에') quit();
    g.setKst(retired);
    if (how === '사장님이 아침에') quit();
    const told = () => [sentTo(g, 9002).length, sentTo(g, 9003).length], before = told();
    const sum = (day) => sentTo(g, 555).filter((t) => t.split('\n')[0].endsWith('하루 마감 정리') && t.split('\n')[2].startsWith(day)).join('\n');
    for (const t of new Set([retired, closed])) runAt(g, t);
    g.gs.MEMO_ = {};
    assert.deepEqual(['김민우', '이지은'].map((n) => g.gs.findStaff_(n).active), [false, false], how);
    assert.match(sum('11/21(토)'), /11\/21\(토\) · 출근 1명\n\n결근\? \(기록 없음\) 3명 → [^\n]*\n\[왕십리\] 박점장 \(예정 10:00\)\n\[가산\] 이지은 \(예정 12:00\)\n\[가산\] 최유나 \(예정 12:00\)\n\n퇴근 안 찍음 1명\n\[왕십리\] 김민우 \(출근 10:00\)\n/, how);
    assert.deepEqual([mark(g, '이지은', '2026-11-21'), g.gs.subBalance_('김민우').got], ['결근?', 1], how);
    assert.deepEqual(told(), before, how + ': 본인에게는 안 보내요');
    // 그만둔 다음 날부터는 빼요
    runAt(g, '2026-11-22 23:35');
    assert.match(sum('11/22(일)'), /결근\? \(기록 없음\) 2명/, how);
    assert.doesNotMatch(sum('11/22(일)'), /김민우|이지은/, how);
  }
});

test("하루 마감 정리: 달의 마지막 밤을 다음 달에 정리해도 '결근?' 알림은 그날이 든 달의 만근을 말해요", () => {
  for (const [how, ...times] of [['제때', '2026-11-30 23:35'], ['다음 달 1일 새벽', '2026-12-01 00:10'], ['다음 달 1일 오후', '2026-12-01 09:00', '2026-12-01 13:05']]) {
    const g = v3();
    tgOn(g, { 이지은: '9003' });
    runAt(g, '2026-11-29 23:35');
    for (const t of times) runAt(g, t);
    const dm = sentTo(g, 9003).filter((x) => /11\/30\(월\) 출퇴근 기록이 없어요/.test(x));
    assert.equal(dm.length, 1, how);
    assert.match(dm[0], /그대로 두면 11월 만근이 깨져요\./, how);
    assert.doesNotMatch(dm[0], /이번 달/, how);
  }
});

test('하루 마감 정리: 못 한 밤을 뒤늦게 할 때 그사이 끝난 휴직의 날도 제때 한 것과 같게 휴직으로 봐요(대체휴무 적립도, 본인에게 가는 결근? 알림도 없어요)', () => {
  // 휴직 11/17~11/19의 마지막 날(목): 최유나는 다른 매장에 나와 일했고, 박점장은 병가가 먼저 적힌 날에 나왔고, 이지은은 외근이 먼저 적힌 날인데 쉬었어요
  for (const [how, ...times] of [['제때', '2026-11-19 23:35'], ['새벽', '2026-11-20 00:10'], ['다음 날 오후', '2026-11-20 09:00', '2026-11-20 13:05']]) {
    const g = v3();
    tgOn(g, { 이지은: '9003' });
    g.setKst('2026-11-16 09:00');
    g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
    g.gs.setMark_('2026-11-19', '박점장', () => '병가');
    g.gs.setMark_('2026-11-19', '이지은', () => '외근');
    for (const n of ['박점장', '이지은', '최유나']) g.gs.adminAway('582941', n, '2026-11-17', '2026-11-19', '가족');
    runAt(g, '2026-11-18 23:35');
    for (const [time, type] of [['10:00', 'in'], ['20:00', 'out']]) {
      g.setKst('2026-11-19 ' + time);
      punch(g, '박점장', '246813', type);
      punch(g, '최유나', '1357', type);
    }
    for (const t of times) runAt(g, t);
    const sum = sentTo(g, 555).filter((x) => x.split('\n')[0].endsWith('하루 마감 정리') && x.split('\n')[2].startsWith('11/19(목)'));
    assert.equal(sum.length, 1, how);
    assert.match(sum[0], /\n휴직 중인데 출근 2명[^\n]*\n\[왕십리\] 박점장\n\[가산\] 최유나\n/, how);
    // 아직 휴직 중이면 [휴직 끝내기]를, 이미 끝난 휴직이면 그 단추가 없으니 할 수 있는 일을 말해요
    if (how === '제때') assert.match(sum[0], /2명 → 복직이면 인사 카드에서 \[휴직 끝내기\]를 눌러 주세요\n/, how);
    else assert.match(sum[0], /2명 → 휴직은 이미 끝났어요\. 복직한 날이면 \[근무표\]에서 그날 칸의 '휴직'을 지워 주세요\n/, how);
    assert.doesNotMatch(sum[0], /쉬는 날 출근|이지은/, how);
    g.gs.MEMO_ = {};
    assert.deepEqual(['박점장', '최유나'].map((n) => g.gs.subBalance_(n).got), [0, 0], how);
    assert.deepEqual(['박점장', '최유나', '이지은'].map((n) => mark(g, n, '2026-11-19')), ['병가', '휴직 왕십리', '외근'], how);
    assert.ok(!sentTo(g, 9003).some((x) => /결근\?/.test(x)), how);
  }
  // 끝난 휴직은 이동 기록으로 알아요. 복직하거나 (퇴사했다가) 다시 온 날부터는 휴직이 아니고, 취소한 휴직은 없던 걸로 봐요. 오늘은 예약만 봐요
  const g = v3();
  g.setKst('2026-11-25 10:00');
  const away = (moves, ...days) => {
    g.gs.hrWrite_(g.gs.hrFind_('최유나').row, { moves });
    g.gs.MEMO_ = {};
    return days.filter((d) => g.gs.awayThen_('최유나', '2026-11-' + d));
  };
  assert.deepEqual(away('', '05'), []);
  assert.deepEqual(away('2026-11-05 휴직(~2026-11-30, 병가)', '04', '05', '24', '25', '26'), ['05', '24']);
  assert.deepEqual(away('2026-11-05 휴직(~2026-11-20) · 2026-11-10 복직 · 2026-11-12 왕십리→가산', '09', '10', '12'), ['09']);
  assert.deepEqual(away('2026-11-02 휴직(~2026-11-06) · 2026-11-09 휴직(~2026-11-20, 가족) · 2026-11-08 왕십리→가산 · 2026-11-08 휴직 취소', '03', '08', '10'), ['03']);
  for (const back of ['2026-11-12 퇴사 취소(2026-11-10)', '2026-11-12 다시 근무(퇴사 2026-11-10)', '2020-01-01~2026-11-10 가산 근무(자진 퇴사), 2026-11-12 다시 입사(가산)']) {
    assert.deepEqual(away('2026-11-05 휴직(~2026-11-20) · ' + back, '10', '12', '20'), ['10'], back);
  }
});

test('하루 마감 정리: 못 한 밤을 뒤늦게 할 때 그사이 지점을 옮긴 사람도 제때 한 것과 같게 그날 소속으로 봐요(공휴일에 쉰 매장 직원이 결근?이 되지 않게, 헛 지원 근무 줄이 없게)', () => {
  // 박점장은 next부터 왕십리 → 가산. 그날은 who 한 사람만 출근했어요(next가 그날이면 가산에서 찍은 뒤에 옮겨요)
  const night = (day, next, times, who, holiday) => {
    const g = v3();
    tgOn(g, { 김민우: '9001', 이지은: '9002', 박점장: '9003', 최유나: '9004' });
    g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
    g.gs.setSetting_(holiday ? '공휴일추가' : '공휴일제외', day + (holiday ? ' 쉬는날' : ''));
    runAt(g, g.gs.addDays_(day, -1) + ' 23:35');
    const [pin, pos] = { 김민우: ['0123', NEAR], 박점장: ['246813', next > day ? NEAR : { ...GASAN, acc: 20 }], 최유나: ['1357', { ...GASAN, acc: 20 }] }[who];
    for (const [time, what] of next > day ? [['09:00', 'move'], ['12:00', 'in'], ['20:00', 'out']] : [['12:00', 'in'], ['14:00', 'move'], ['20:00', 'out']]) {
      g.setKst(day + ' ' + time);
      if (what === 'move') g.gs.adminMove('582941', '박점장', '가산', next); else punch(g, who, pin, what, pos);
    }
    for (const x of times) runAt(g, x);
    const sum = sentTo(g, 555).filter((x) => x.split('\n')[0].endsWith('하루 마감 정리') && x.split('\n')[2].startsWith(g.gs.whenOf_(day)));
    assert.equal(sum.length, 1);
    return {
      결근: ['김민우', '이지은', '박점장', '최유나'].filter((n) => mark(g, n, day) === '결근?').join(),
      본인알림: [9001, 9002, 9003, 9004].map((c) => sentTo(g, c).filter((x) => x.includes("휴무표에 '결근?'으로 적혔어요\n" + g.gs.whenOf_(day))).length).join(''),
      요약: sum[0].split('\n').slice(2).join('\n').split('\n\n').filter((x) => /^(\d+\/\d+\(|결근|공휴일|쉬는 날|지원)/.test(x)), // 그날 사람들 이야기만(내일·지난달 안내는 언제 하는지에 따라 달라요)
    };
  };
  for (const [day, next, who, holiday, absent, told] of [
    ['2026-12-25', '2026-12-26', '박점장', true, '김민우', '1000'], // 왕십리만 열었어요. 가산은 쉬었어요
    ['2026-12-25', '2026-12-26', '최유나', true, '이지은', '0100'], // 가산만 열었어요. 박점장은 쉰 왕십리 소속이라 결근이 아니에요
    ['2026-12-25', '2026-12-26', '김민우', true, '박점장', '0010'], // 왕십리만 열었어요. 박점장은 안 나왔어요
    ['2026-11-30', '2026-12-01', '최유나', true, '이지은', '0100'], // 달이 바뀌는 날에 옮겼어요
    ['2026-12-25', '2026-12-26', '박점장', false, '김민우,이지은,최유나', '1101'], // 보통 날
  ]) {
    const what = [day, who, holiday ? '공휴일' : '보통 날'].join(' ');
    const onTime = night(day, next, [day + ' 23:35'], who, holiday);
    assert.deepEqual([onTime.결근, onTime.본인알림], [absent, told], what);
    assert.ok(!onTime.요약.some((x) => /^지원 근무/.test(x)), what);
    for (const times of [[next + ' 05:10'], [next + ' 09:00', next + ' 13:05']]) assert.deepEqual(night(day, next, times, who, holiday), onTime, what + ' → ' + times.at(-1));
  }
  // 새 매장에서 찍은 뒤에 그날부터 옮긴 걸로 넣은 날(기록 줄에 적힌 소속은 예전 매장)은 새 매장 사람이에요: 쉰 왕십리를 연 걸로 안 보고, 지원 근무도 아니에요
  const same = night('2026-12-25', '2026-12-25', ['2026-12-25 23:35'], '박점장', true);
  assert.deepEqual([same.결근, same.요약.some((x) => /^지원 근무/.test(x))], ['이지은,최유나', false]);
});

test('공휴일: 다른 매장에 지원 간 사람이 있어도 아무도 안 온 자기 매장은 쉰 매장이고, 지원·대타로 적힌 사람은 그날 일할 매장이 열었는지로 봐요', () => {
  const day = '2026-11-20';
  const world = (cells, ins) => { // cells: 휴무표 칸, ins: [이름, PIN, 찍은 곳] → 밤 마감 뒤 [칸들, 확인할 것에 남는 사람]
    const g = v3();
    tgOn(g, { 김민우: '9002', 박점장: '9005' });
    g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
    g.gs.setSetting_('공휴일추가', day + ' 회사창립일');
    for (const [n, c] of Object.entries(cells)) g.gs.setMark_(day, n, () => c);
    g.setKst(day + ' 11:50');
    for (const [n, pin, pos] of ins) punch(g, n, pin, 'in', { ...pos, acc: 10 });
    g.setKst(day + ' 12:20');
    g.gs.MEMO_ = {};
    g.gs.checkMissing();
    const day1 = ['9002', '9005'].map((c) => sentTo(g, c).filter((x) => /아직 출근을 안 찍었어요/.test(x)).length);
    g.setKst(day + ' 23:35');
    g.gs.MEMO_ = {};
    g.gs.checkMissing();
    const g2 = g.gs.keptDays_('2026-11');
    return { cells: ['김민우', '박점장', '최유나'].map((n) => mark(g, n, day)), missed: day1, kept: plain(g2).map((k) => k.name), said: sentTo(g, '9002').filter((x) => /출퇴근 기록이 없어요/.test(x)).length };
  };
  // 왕십리는 쉬고 김민우만 가산에 지원을 갔어요: 왕십리 사람들은 결근?이 아니에요
  const a = world({ 김민우: '가산' }, [['김민우', '0123', GASAN], ['최유나', '1357', GASAN]]);
  assert.deepEqual([a.cells, a.missed, a.kept], [['가산', '', ''], [0, 0], []]);
  // 가산은 열었는데 지원 가기로 한 김민우가 안 왔어요: 본인에게 알리고 [확인할 것]에 남아요
  const b = world({ 김민우: '가산' }, [['최유나', '1357', GASAN]]);
  assert.deepEqual([b.cells, b.missed, b.kept, b.said], [['가산', '', ''], [1, 0], ['김민우'], 1]);
  // 왕십리는 열고 가산은 쉬었어요: 가산에 가기로 했던 김민우는 결근이 아니에요
  const c = world({ 김민우: '가산' }, [['박점장', BOSS_PIN, NEAR]]);
  assert.deepEqual([c.missed, c.kept, c.said], [[0, 0], [], 0]);
});

test('요청을 거절할 때도 공휴일에 연 매장은 그날 소속으로 봐요: 그 뒤에 지점을 옮긴 사람이 있어도 쉰 매장 직원은 결근?이 아니고, 연 매장에 안 나온 사람은 결근?이에요', () => {
  // 성탄절에 왕십리만 열었어요(박점장 출근). 휴무 요청을 보내고 안 나온 두 사람을, 박점장과 김민우가 가산으로 옮긴 다음 날 거절해요
  const g = v3();
  g.setKst('2026-12-24 10:00');
  for (const [n, pin] of [['김민우', '0123'], ['이지은', '5678']]) req(g, n, pin, 'off', { date: '2026-12-25', reason: '쉬고 싶어요', to: 'admin' });
  g.setKst('2026-12-25 12:00');
  punch(g, '박점장', '246813', 'in', NEAR);
  runAt(g, '2026-12-25 23:40');
  g.setKst('2026-12-26 09:00');
  for (const n of ['박점장', '김민우']) g.gs.adminMove('582941', n, '가산', '2026-12-26');
  const wait = plain(g.gs.adminToday('582941')).requests.filter((x) => x.date === '2026-12-25');
  assert.deepEqual([wait.length, mark(g, '김민우', '2026-12-25'), mark(g, '이지은', '2026-12-25')], [2, '', '']);
  for (const x of wait) g.gs.adminRequest('582941', x.id, false);
  assert.deepEqual([mark(g, '김민우', '2026-12-25'), mark(g, '이지은', '2026-12-25')], ['결근?', '']);
});

test('하루 마감 정리: 처음 쓰는 시트·나흘 밤 넘게 멈춘 시트·이미 마감한 달은 거슬러 적지 않아요', () => {
  const g = v3({ email: 'owner@example.com' });
  runAt(g, '2026-11-17 13:05'); // 마감을 한 번도 안 한 시트
  assert.deepEqual([mark(g, '김민우', '2026-11-16'), closeSums(g)], ['', []]);
  runAt(g, '2026-11-17 23:35');
  runAt(g, '2026-11-22 13:05'); // 18~21일 밤을 못 돌았어요
  assert.deepEqual(closeSums(g), ['11/17'], '오래 쉬었다 다시 켠 날에 모두 결근?으로 적지 않아요');
  runAt(g, '2026-11-29 23:35');
  g.setKst('2026-12-01 09:00'); // 30일 밤을 못 돌았는데 11월은 이미 마감했어요(예전 버전에서는 아침에 마감할 수 있었어요)
  PropertiesServiceSet(g, 'monthClosed', JSON.stringify({ '2026-11': '2026-12-01 09:00' }));
  const before = mark(g, '김민우', '2026-11-30');
  runAt(g, '2026-12-01 13:05');
  assert.deepEqual([mark(g, '김민우', '2026-11-30'), closedOn(g, '2026-11-30'), closeSums(g)], [before, [], ['11/17', '11/29']]);
});

test('하루 마감 정리: 이제는 저절로 못 하는 밤이 생기면 그 날짜를 사장님께 한 번 알려요(결근?·적립을 직접 적게). 오후에 할 밤·처음 쓰는 시트·앱 시작 전은 안 알려요. 이미 마감한 달의 밤은 [마감 취소]부터 하라고 같이 알려요', () => {
  const told = (...runs) => {
    const g = v3({ email: 'owner@example.com' });
    for (const r of runs) { if (typeof r === 'function') r(g); else runAt(g, r); }
    return g.mails.filter((m) => /밤 마감을 못 한 날이 있어요/.test(m.subject)).map((m) => m.body.split('\n\n')[0].split('\n').slice(1).join(' '));
  };
  const say = (days) => days + ' 하루 마감 정리를 못 했고, 이제 저절로는 안 해요. [출퇴근기록]과 휴무표를 보고, 기록 없이 안 나온 날은 휴무표에 결근?을, 쉬는 날에 일한 사람은 [대체휴무] 탭에 적립 줄을 적어 주세요.';
  // 사흘 밤을 못 돌고 저녁 6시가 지나서 다시 켰어요: 한 번만
  assert.deepEqual(told('2026-11-16 23:35', '2026-11-20 18:35', '2026-11-20 18:45', '2026-11-20 23:35', '2026-11-21 09:00', '2026-11-21 13:05'), [say('11/17(화), 11/18(수), 11/19(목)')]);
  // 나흘 밤 넘게 못 돌았어요. 새벽에 다시 켰으면 어젯밤 것은 바로 하니까 빼요
  assert.deepEqual(told('2026-11-16 23:35', '2026-11-26 09:00', '2026-11-26 09:10'), [say('11/17(화) ~ 11/25(수) 가운데 9일')]);
  assert.deepEqual(told('2026-11-16 23:35', '2026-11-21 00:30', '2026-11-21 09:00'), [say('11/17(화), 11/18(수), 11/19(목)')]);
  // 다시 켰다가 또 멈췄으면 그 뒤에 못 한 밤만(그사이 마감을 한 번도 못 했어도)
  assert.deepEqual(told('2026-11-16 23:35', '2026-11-21 09:00', '2026-11-24 09:00', '2026-11-25 09:00'), [say('11/17(화), 11/18(수), 11/19(목), 11/20(금)'), say('11/21(토), 11/22(일), 11/23(월)'), say('11/24(화)')]);
  assert.deepEqual(told('2026-11-16 23:35', '2026-11-21 09:00', '2026-11-21 23:35', '2026-11-26 09:00'), [say('11/17(화), 11/18(수), 11/19(목), 11/20(금)'), say('11/22(일), 11/23(월), 11/24(화), 11/25(수)')]);
  // 안 알려요: 오늘 오후에 할 밤(사흘까지), 마감을 한 번도 안 해 본 시트
  assert.deepEqual(told('2026-11-16 23:35', '2026-11-20 09:00', '2026-11-20 13:05', '2026-11-20 13:15', '2026-11-20 13:25', '2026-11-20 19:00'), []);
  assert.deepEqual(told('2026-11-20 09:00', '2026-11-20 19:00'), []);
  // 앱 시작 전 밤은 빼요
  assert.deepEqual(told((g) => g.gs.setSetting_('앱시작일', '2026-11-24'), '2026-11-16 23:35', '2026-11-26 09:00'), [say('11/24(화), 11/25(수)')]);
  // 못 한 밤이 남은 채 지난달을 마감했으면(3일 저녁 6시부터는 마감할 수 있어요) 그 밤도 빼지 않고, 마감 취소부터 하라고 해요. 마감한 달에 못 한 밤이 없으면 그 말은 안 해요
  const shut = (when) => (g) => { g.setKst(when); assert.equal(plain(g.gs.adminMonthClose('582941', '2026-11', true)).closed, when); };
  assert.deepEqual(told('2026-11-28 23:35', shut('2026-12-03 18:30'), '2026-12-05 10:05', '2026-12-05 13:05'),
    [say('11/29(일) ~ 12/04(금) 가운데 6일') + ' 11월은 이미 마감한 달이라, 사장님 화면 [월별]에서 [마감 취소]를 먼저 누르고 고친 뒤 다시 마감해 주세요.']);
  assert.deepEqual(told('2026-11-30 23:35', shut('2026-12-01 09:00'), '2026-12-05 09:00'), [say('12/01(화), 12/02(수), 12/03(목), 12/04(금)')]);
});

test('하루 마감 정리가 오류로 안 되면 사장님께 하루 한 번 알리고 10분마다 다시 해요', () => {
  const g = v3({ email: 'owner@example.com' });
  const real = g.gs.setMark_;
  g.gs.setMark_ = function (date, name) { if (name === '김민우') throw new Error('가상 오류'); return real.apply(this, arguments); };
  for (const t of ['23:35', '23:45']) runAt(g, '2026-11-16 ' + t);
  const told = g.mails.filter((m) => /자동 작업을 못 했어요/.test(m.subject));
  assert.equal(told.length, 1);
  assert.match(told[0].body, /\[하루 마감 정리\] 가상 오류\n10분마다 다시 해 봐요/);
  assert.deepEqual([closeSums(g), closedOn(g, '2026-11-16')], [[], []]);
  g.gs.setMark_ = real; // 그 줄을 고쳤어요
  runAt(g, '2026-11-16 23:55');
  assert.deepEqual([mark(g, '김민우', '2026-11-16'), closeSums(g), closedOn(g, '2026-11-16')], ['결근?', ['11/16'], ['2026-11-16']]);
});

test('대체휴무: 쉬는 날 출근하면 쌓이고(반차 날은 빼요), 신청·승인하면 휴무표에 대체로 적고 써요', () => {
  const g = v3({ email: 'owner@example.com' });
  // 11/21(토): 김민우는 [직원] 토요일 칸이 휴무
  g.setKst('2026-11-21 10:00');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-21 19:00');
  punch(g, '김민우', '0123', 'out');
  g.gs.setMark_('2026-11-21', '박점장', () => '반차');
  g.setKst('2026-11-21 15:00');
  punch(g, '박점장', '246813', 'in');
  g.setKst('2026-11-21 20:00');
  punch(g, '박점장', '246813', 'out');
  g.setKst('2026-11-21 23:40');
  g.gs.checkMissing();
  const sub = g.sheet('대체휴무');
  assert.equal(sub.getLastRow(), 2, '김민우만 (박점장은 반차라 빼요)');
  assert.deepEqual(plain(sub.rowDisplay(2).slice(0, 4)), ['2026-11-21', '김민우', '적립', '1']);
  assert.match(sub.rowDisplay(2)[4], /휴무날 출근 9시간/);
  assert.match(g.mails.at(-1).body, /쉬는 날 출근 1명 → 대체휴무로 쌓았어요\n\[왕십리\] 김민우 9시간/);

  g.setKst('2026-11-22 10:00');
  assert.equal(g.gs.getSchedule('김민우', '0123', '2026-11').sum.sub, 1);
  req(g, '김민우', '0123', 'off', { offType: '대체', date: '2026-11-25', reason: '주말 근무 대신', to: 'admin' });
  assert.throws(() => req(g, '김민우', '0123', 'off', { offType: '대체', date: '2026-11-26', reason: '또' }),
    /쓸 수 있는 대체휴무가 없어요. \(남은 대체휴무 1일, 이미 신청한 1일\)/);
  g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true);
  assert.equal(mark(g, '김민우', '2026-11-25'), '대체');
  assert.deepEqual(plain(sub.rowDisplay(3).slice(1, 4)), ['김민우', '사용', '1']);
  assert.equal(g.gs.getSchedule('김민우', '0123', '2026-11').sum.sub, 0);
  assert.equal(g.gs.adminToday('582941').devices.find((d) => d.name === '김민우').sub, 0);
  g.setKst('2026-11-25 10:30');
  assert.equal(g.gs.getToday('김민우').sIn, '', '대체로 쉬는 날은 근무 없음');
});

test('고른 휴무(휴무?)인 채로 다른 매장에 나온 날도 자기 매장에 나온 날처럼 대체휴무를 안 쌓아요', () => {
  const g = v3({ email: 'owner@example.com' });
  const day = '2026-11-17';
  g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
  g.gs.setMark_(day, '박점장', () => '휴무?');
  g.setKst(day + ' 11:55');
  punch(g, '박점장', '246813', 'in', { ...GASAN, acc: 10 });
  g.setKst(day + ' 21:00');
  punch(g, '박점장', '246813', 'out', { ...GASAN, acc: 10 });
  g.setKst(day + ' 23:40');
  g.gs.checkMissing();
  const cell = mark(g, '박점장', day);
  assert.equal(g.sheet('대체휴무').getLastRow(), 1, '칸 ' + cell + ': 확정 전이라 쉬는 날 출근이 아니에요');
  assert.doesNotMatch(g.mails.at(-1).body, /쉬는 날 출근/);
});

test('이름을 바꾼 바로 그 실행에서도 [근무변경]을 새 이름으로 읽어요', () => {
  const g = v3();
  g.sheet('근무변경').getRange(2, 1, 1, 4).setValues([['2026-11-18', '김민우', '휴무', '집안일']]);
  g.gs.MEMO_ = {};
  assert.equal(g.gs.changes_().length, 1);
  g.gs.renameEverywhere_('김민우', '김민우B');
  assert.deepEqual(plain(g.gs.changes_().map((r) => r[1])), ['김민우B']);
});

test('대체휴무 쌓기 설정: 휴무날·공휴일이면 공휴일 출근도(4시간 미만 0.5일), 안함이면 안 쌓아요', () => {
  const g = v3();
  g.gs.setSetting_('공휴일추가', '2026-11-18 회사창립일');
  g.setKst('2026-11-18 10:00');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-18 13:00');
  punch(g, '김민우', '0123', 'out');
  g.setKst('2026-11-18 23:40');
  g.gs.checkMissing();
  assert.equal(g.sheet('대체휴무').getLastRow(), 1, '기본(휴무날만)은 공휴일 출근을 안 쌓아요');

  g.gs.setSetting_('공휴일추가', '2026-11-19 회사창립일');
  g.gs.setSetting_('대체휴무적립', '휴무날·공휴일');
  g.setKst('2026-11-19 10:00');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-19 13:00');
  punch(g, '김민우', '0123', 'out');
  g.setKst('2026-11-19 23:40');
  g.gs.checkMissing();
  assert.deepEqual(plain(g.sheet('대체휴무').rowDisplay(2).slice(0, 4)), ['2026-11-19', '김민우', '적립', '0.5']);
  assert.match(g.sheet('대체휴무').rowDisplay(2)[4], /공휴일\(회사창립일\) 출근 3시간/);

  g.gs.setSetting_('대체휴무적립', '안함');
  g.setKst('2026-11-21 10:00');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-21 23:40');
  g.gs.checkMissing();
  assert.equal(g.sheet('대체휴무').getLastRow(), 2, '안함이면 쉬는 날 출근도 안 쌓아요');
});

test('공휴일: 휴무표 머리글을 빨갛게, 요일 칸 메모로 이름. 설정으로 더하고 빼요', () => {
  const g = v3();
  const dec = g.sheet('26.12');
  const col = (d) => 10 + d; // K열 = 1일
  assert.equal(dec.notes['2,' + col(25)], '12/25(금) 성탄절');
  assert.equal(dec.colors['1,' + col(25)], '#dc2626');
  assert.equal(dec.colors['2,' + col(25)], '#dc2626');
  assert.equal(dec.colors['1,' + col(26)], '#2563eb', '토요일은 파랑');
  assert.equal(dec.colors['1,' + col(24)], '#000000');
  g.gs.setSetting_('공휴일추가', '2026-12-31 회사휴무, 2026. 12. 24');
  g.gs.setSetting_('공휴일제외', '2026-12-25');
  g.gs.setup();
  assert.equal(dec.notes['2,' + col(25)], undefined, '뺀 공휴일은 메모도 지워져요');
  assert.equal(dec.colors['1,' + col(25)], '#000000');
  assert.equal(dec.notes['2,' + col(31)], '12/31(목) 회사휴무');
  assert.equal(dec.notes['2,' + col(24)], '12/24(목) 휴일');
  assert.ok(dec.notes['1,' + col(1)].includes('결근?'), '1일 머리글 메모(칸에 쓰는 말)는 그대로');
  g.setKst('2026-11-20 10:00');
  assert.deepEqual(plain(g.gs.getSchedule('김민우', '0123', '2026-12').holidays), { '2026-12-24': '휴일', '2026-12-31': '회사휴무' });
  assert.equal(g.gs.adminToday('582941').holiday, '');
  g.setKst('2026-12-31 10:00');
  assert.equal(g.gs.adminToday('582941').holiday, '회사휴무');
});

test('근무표 보기: 우리 매장 쉬는 날·대타는 보이고, 남의 지각·결근?은 안 보여요', () => {
  const g = v3();
  const nov = g.sheet('26.11');
  const put = (n, d, v) => nov.getRange(monthRowOf(g, '2026-11', n).r, 10 + d).setValue(v);
  put('박점장', 18, '휴무');
  put('박점장', 17, '결근?');
  put('박점장', 19, '10:12');
  put('박점장', 20, '대타 10:05');
  put('김민우', 16, '10:07');
  put('김민우', 23, '월차');
  put('김민우', 24, '반차');
  put('김민우', 25, '휴무');
  nov.getRange(monthRowOf(g, '2026-11', '김민우').r, 8).setValue('2'); // 잔여(시트에서는 수식 결과)
  g.setKst('2026-11-19 10:00');
  const s = g.gs.getSchedule('김민우', '0123', '');
  assert.equal(s.ym, '2026-11');
  assert.equal(s.days, 30);
  assert.equal(s.firstDow, 0, '11/1 일요일');
  assert.equal(s.store, '왕십리');
  assert.equal(s.me[15], '지각', '내 지각은 "지각"으로');
  assert.equal(s.me[20], '쉼', '토요일은 [직원] 요일 칸 휴무');
  assert.deepEqual(Array.from(s.others, (o) => o.name), ['박점장'], '같은 매장만');
  const park = s.others[0];
  assert.equal(park.days[17], '쉼', "동료의 쉬는 날은 종류 없이 '쉼'으로");
  assert.equal(park.days[16], '', '남의 결근?은 안 보여요');
  assert.equal(park.days[18], '', '남의 지각 시간도');
  assert.equal(park.days[19], '대타');
  assert.equal(s.count[17], 1, '11/18 쉬는 사람 1명');
  assert.equal(s.count[20], 1, '11/21 토요일 김민우 정기 휴무');
  assert.equal(s.sum.off, 1.5, '휴무 1 + 반차 0.5');
  assert.equal(s.sum.monthly, 1);
  assert.equal(s.sum.monthlyLeft, 2);
  assert.equal(s.wish, null, '이번 달은 고르기 없음');
  assert.throws(() => g.gs.getSchedule('김민우', '0123', '2027-02'), /지난달·이번 달·다음 달만/);
  assert.throws(() => g.gs.getSchedule('김민우', '9999', ''), /비밀번호가 틀렸어요/);
});

test('다음 달 휴무 고르기: 기간·하루 인원·한 달 일수·금지일 규칙, 사장님이 확정', () => {
  const g = v3();
  g.setKst('2026-11-19 10:00');
  assert.throws(() => g.gs.wishDay('김민우', '0123', '2026-12-08', true), /12월 휴무는 11\/20~11\/25에만 고를 수 있어요/);
  assert.equal(g.gs.getSchedule('김민우', '0123', '2026-12').wish.open, false);
  g.setKst('2026-11-20 10:00');
  assert.throws(() => g.gs.wishDay('김민우', '0123', '2026-11-28', true), /다음 달\(12월\) 날짜만/);
  const s = g.gs.wishDay('김민우', '0123', '2026-12-08', true);
  assert.equal(mark(g, '김민우', '2026-12-08'), '휴무?');
  assert.equal(s.me[7], '휴무?');
  assert.equal(s.sum.wishes, 1);
  assert.equal(s.wish.open, true);
  assert.equal(s.wish.maxOff, 1);
  assert.equal(g.gs.wishDay('김민우', '0123', '2026-12-08', true).sum.wishes, 1, '두 번 눌러도 그대로');

  assert.throws(() => g.gs.wishDay('박점장', '246813', '2026-12-08', true), /12\/08\(화\)은 이미 김민우 님이 쉬어요. \(왕십리 하루 최대 1명\)/);
  g.gs.wishDay('이지은', '5678', '2026-12-08', true); // 다른 매장은 상관없어요
  g.sheet('매장').getRange(2, 9).setValue('2'); // 왕십리 최대휴무 2명
  g.gs.wishDay('박점장', '246813', '2026-12-08', true);

  g.sheet('매장').getRange(2, 10).setValue('2'); // 왕십리 월휴무 2일
  g.gs.wishDay('김민우', '0123', '2026-12-09', true);
  assert.throws(() => g.gs.wishDay('김민우', '0123', '2026-12-10', true), /한 달에 휴무는 2일까지/);
  g.gs.wishDay('김민우', '0123', '2026-12-09', false);
  assert.equal(mark(g, '김민우', '2026-12-09'), '');

  g.gs.setSetting_('휴무금지일', '12/24, 2026-12-31');
  assert.throws(() => g.gs.wishDay('김민우', '0123', '2026-12-24', true), /휴무를 고를 수 없는 날/);
  assert.throws(() => g.gs.wishDay('김민우', '0123', '2026-12-31', true), /휴무를 고를 수 없는 날/);
  assert.throws(() => g.gs.wishDay('김민우', '0123', '2026-12-05', true), /원래 쉬는 날/);
  g.gs.setMark_('2026-12-15', '김민우', () => '월차');
  assert.throws(() => g.gs.wishDay('김민우', '0123', '2026-12-15', true), /이미 "월차"/);
  assert.deepEqual(plain(g.gs.getSchedule('김민우', '0123', '2026-12').wish.blocked), [24, 31]);

  const w = g.gs.adminWishes('582941');
  const ws = w.stores.find((x) => x.name === '왕십리');
  assert.deepEqual(plain(ws.rows.find((r) => r.name === '김민우').wish), [8]);
  assert.equal(ws.wishes, 2);
  assert.equal(ws.over.length, 0);
  g.sheet('매장').getRange(2, 9).setValue('1');
  assert.deepEqual(plain(g.gs.adminWishes('582941').stores[0].over), [{ day: 8, dow: '화', names: ['김민우', '박점장'] }], '하루 최대를 넘는 날');
  assert.deepEqual(Array.from(g.gs.adminWishes(MGR).stores, (x) => x.name), ['왕십리'], '점장은 자기 매장만');
  const c = g.gs.adminConfirmWishes('582941', '왕십리');
  assert.equal(c.confirmed, 2);
  assert.equal(mark(g, '김민우', '2026-12-08'), '휴무');
  assert.equal(mark(g, '박점장', '2026-12-08'), '휴무');
  assert.equal(mark(g, '이지은', '2026-12-08'), '휴무?', '가산은 그대로');
  assert.equal(mark(g, '김민우', '2026-12-15'), '월차', '다른 칸은 그대로');
  assert.throws(() => g.gs.wishDay('김민우', '0123', '2026-12-08', false), /확정된 거라 앱에서 못 빼요/);

  g.setKst('2026-11-26 10:00');
  assert.throws(() => g.gs.wishDay('김민우', '0123', '2026-12-11', true), /고를 기간이 지났어요/);
  g.gs.setSetting_('휴무신청기간', '');
  g.gs.wishDay('김민우', '0123', '2026-12-11', true);
  assert.equal(mark(g, '김민우', '2026-12-11'), '휴무?', '기간을 비우면 언제든');
});

test('휴무 요청 승인 화면: 그날 같은 매장에 이미 쉬는 사람을 알려줘요', () => {
  const g = v3();
  g.setKst('2026-11-16 15:00');
  g.gs.setMark_('2026-11-18', '박점장', () => '휴무');
  req(g, '김민우', '0123', 'off', { date: '2026-11-18', reason: '병원' });
  const q = g.gs.adminToday('582941').requests[0];
  assert.equal(q.note, '그날 왕십리는 이미 박점장 님이 쉬어요 (하루 최대 1명을 넘어요)');
  assert.equal(q.store, '왕십리');
  assert.deepEqual(plain(q.managers), ['박점장']);
});

test('예전 시트에 setup: [매장] 점장·최대휴무·월휴무 칸, [요청] 보낼곳·점장확인 머리글, [대체휴무] 탭', () => {
  const g = createGas({ now: Date.parse('2026-11-16T09:00:00+09:00') });
  const st = g.book.insertSheet('매장');
  st.getRange(1, 1, 2, 7).setValues([['매장', '출근', '퇴근', '위도', '경도', '반경(m)', '메모'], ['본점', '11:00', '', '', '', '', '']]);
  const rq = g.book.insertSheet('요청');
  rq.getRange(1, 1, 2, 10).setValues([['번호', '요청일시', '이름', '종류', '날짜', '내용', '사유', '상태', '대타', '처리일시'],
    ['R1', '2026-11-15 10:00', '예시직원', '휴무', '2026-11-20', '11:00-', '개인', '대기', '', '']]);
  g.gs.setup();
  assert.deepEqual(plain(st.rowDisplay(1).slice(7, 10)), ['점장', '최대휴무', '월휴무']);
  assert.match(st.notes['1,8'], /점장 이름/);
  assert.deepEqual(plain(rq.rowDisplay(1).slice(10, 12)), ['보낼곳', '점장확인']);
  assert.ok(g.sheet('대체휴무'));
  g.gs.setSetting_('관리자PIN', '582941');
  const t = g.gs.adminToday('582941');
  assert.equal(t.requests.length, 1);
  assert.equal(t.requests[0].route, '관리자', '예전 요청(보낼곳 빈칸)은 관리자에게');
  // [매장] 칸 순서를 바꿔도 머리글로 읽어요
  st.getRange(1, 1, 2, 3).setValues([['출근', '매장', '퇴근'], ['10:30', '본점', '19:00']]);
  g.gs.MEMO_ = {};
  assert.equal(g.gs.stores_()[0].name, '본점');
  assert.equal(g.gs.stores_()[0].open, 630);
});

test('하루 마감 정리: 근무시간이 안 정해진 사람·고른 휴무(휴무?)에 출근하면 대체휴무를 안 쌓고, 공휴일엔 결근?을 안 적어요', () => {
  const g = v3({ email: 'owner@example.com' });
  // 사무실: [매장] 출근 시간 없음 + [직원] 요일 칸 비어 있음 = 시간 미정 (쉬는 날 아님)
  g.sheet('매장').getRange(4, 1, 1, 7).setValues([['사무실', '', '', '', '', '', '']]);
  g.sheet('직원').getRange(7, 1, 1, 14).setValues([['오사무', '사무실', '8080', 10320, '', '', '', '', '', '', '', '', '', '']]);
  hrFill(g, ['오사무']);
  g.gs.setup();
  g.gs.setSetting_('위치확인', '안함');
  g.gs.setMark_('2026-11-17', '박점장', () => '휴무?');
  g.setKst('2026-11-17 11:00');
  punch(g, '오사무', '8080', 'in', null, 'gggggggggggggggg');
  punch(g, '박점장', '246813', 'in');
  g.setKst('2026-11-17 19:00');
  punch(g, '오사무', '8080', 'out', null, 'gggggggggggggggg');
  punch(g, '박점장', '246813', 'out');
  g.setKst('2026-11-17 23:40');
  g.gs.checkMissing();
  assert.equal(g.sheet('대체휴무').getLastRow(), 1, '시간 미정·휴무?는 쉬는 날로 안 봐요');
  assert.doesNotMatch(g.mails.at(-1).body, /쉬는 날 출근/);

  // 공휴일: 기록이 없어도 결근?을 안 적고 요약에만
  g.gs.setSetting_('공휴일추가', '2026-11-18 회사창립일');
  g.setKst('2026-11-18 23:40');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-18'), '', '공휴일엔 매장이 쉬었을 수도 있어서 안 적어요');
  assert.match(g.mails.at(-1).body, /11\/18\(수\) 회사창립일 · 출근 0명/);
  assert.match(g.mails.at(-1).body, /공휴일에 아무도 출근 안 한 매장이라 결근\?으로 안 적음 \d명\n\[왕십리\] 김민우/);

  // 공휴일이어도 그 매장에 출근한 사람이 있으면 연 날로 봐서 평소처럼 적어요
  g.gs.setSetting_('공휴일추가', '2026-11-18 회사창립일, 2026-11-19 임시공휴일');
  g.setKst('2026-11-19 10:02');
  punch(g, '박점장', '246813', 'in');
  g.setKst('2026-11-19 23:40');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-19'), '결근?', '왕십리는 박점장이 출근해서 연 날');
  assert.equal(mark(g, '이지은', '2026-11-19'), '', '가산은 아무도 안 와서 쉰 날일 수 있어요');
});

/* ───── 테스트·휴무표 도구 ───── */

test('휴무표 만들기: 원하는 달을 바로 만들고(사이 달도 같이), 이미 있으면 빠진 직원만 넣어요', () => {
  const g = v3();
  g.setKst('2026-11-19 10:00');
  assert.ok(!g.sheet('27.02'));
  const r = g.gs.adminMakeMonth('582941', '2027.2');
  assert.equal(r.name, '27.02');
  assert.equal(r.created, true);
  assert.deepEqual(plain(r.made), ['27.01', '27.02'], '사이 달(1월)도 같이 만들어서 월차 이월이 이어져요');
  assert.equal(r.staff, 4);
  assert.equal(r.holidays, 4, '설 연휴 2/6~2/9');
  assert.match(r.url, /#gid=\d+$/);
  const row = monthRowOf(g, '2027-02', '김민우').r;
  assert.match(String(g.sheet('27.02').getRange(row, 6).getValues()[0][0]), /'27.01'/);
  assert.equal(g.sheet('27.02').notes['2,' + (10 + 7)], '02/07(일) 설날');
  // 열 너비(묶어서 보내도 칸마다 같은 너비) · 2월에 없는 29~31일은 머리글부터 회색
  const feb = g.sheet('27.02');
  assert.deepEqual([1, 2, 3, 4, 9, 10, 11, 41, 42].map((c) => feb.widths[c]), [36, 80, 70, 52, 52, 110, 46, 46, 220]);
  assert.ok(feb.bgs.some((b) => b.r === 1 && b.c === 10 + 29 && b.nc === 3 && b.color === '#e5e7eb'), '29·30·31일 칸 회색');
  assert.ok(!feb.bgs.some((b) => b.r === 1 && b.c <= 10 + 28 && b.color === '#e5e7eb'), '28일까지는 회색 아님');
  g.sheet('직원').getRange(7, 1, 1, 2).setValues([['신입', '왕십리']]);
  const r2 = g.gs.adminMakeMonth('582941', '2027-02');
  assert.equal(r2.created, false);
  assert.equal(r2.added, 1, '이미 있으면 빠진 직원만');
  assert.ok(monthRowOf(g, '2027-02', '신입'));
  assert.throws(() => g.gs.adminMakeMonth('582941', '2028-01'), /앞뒤 12달/);
  assert.throws(() => g.gs.adminMakeMonth('582941', 'abc'), /달을 골라주세요/);
  assert.throws(() => g.gs.adminMakeMonth(MGR, '2027-01'), /관리자\(사장님\)만/);
});

test('마감 정리 미리 보기: 휴무표·장부를 안 바꾸고 아무에게도 안 보내요. 원하면 사장님 알림으로 받아요', () => {
  const g = v3({ email: 'owner@example.com' });
  g.gs.setSetting_('퇴근확인', '함'); // 퇴근 안 찍음 알림·안내를 켠 가게
  g.setKst('2026-11-16 12:03');
  punch(g, '이지은', '5678', 'in');
  g.setKst('2026-11-16 22:00');
  const r = g.gs.adminClosePreview('582941', 'today', false);
  assert.equal(r.date, '2026-11-16');
  assert.match(r.text, /결근\? \(기록 없음\) \d명/);
  assert.match(r.text, /퇴근 안 찍음 1명\n\[가산\] 이지은 \(출근 12:03\)/);
  assert.equal(mark(g, '김민우', '2026-11-16'), '', '미리 보기는 휴무표를 안 바꿔요');
  assert.equal(g.mails.length, 0, '아무에게도 안 보내요');
  assert.equal(r.done, false);
  assert.equal(g.gs.adminClosePreview('582941', 'today', true).via, '메일');
  assert.match(g.mails.at(-1).subject, /\[미리 보기\] 하루 마감 정리/);
  // 쉬는 날 출근도 장부에 안 적어요
  g.setKst('2026-11-21 10:00');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-21 19:00');
  punch(g, '김민우', '0123', 'out');
  assert.match(g.gs.adminClosePreview('582941', 'today', false).text, /쉬는 날 출근 1명 → 대체휴무로 쌓아요/, '미리 보기는 "쌓아요"');
  assert.equal(g.sheet('대체휴무').getLastRow(), 1);
  // 진짜 정리는 그대로 23:30에
  g.setKst('2026-11-21 23:40');
  g.gs.checkMissing();
  assert.equal(g.sheet('대체휴무').getLastRow(), 2);
  g.setKst('2026-11-22 09:00');
  const y = g.gs.adminClosePreview('582941', 'yesterday', false);
  assert.equal(y.date, '2026-11-21');
  assert.equal(y.done, true, '어제 것은 이미 정리됐다고 알려줘요');
  assert.throws(() => g.gs.adminClosePreview(MGR, 'today'), /관리자\(사장님\)만/);
});

test('알림 시험: 텔레그램이 되면 텔레그램, 아니면 메일, 둘 다 없으면 안내', () => {
  const g = v3();
  assert.throws(() => g.gs.adminNotifyTest('582941'), /알림 받을 곳이 없어요/);
  g.gs.setSetting_('알림이메일', 'owner@example.com');
  assert.equal(g.gs.adminNotifyTest('582941').via, '메일');
  tgOn(g);
  assert.equal(g.gs.adminNotifyTest('582941').via, '텔레그램');
  assert.match(sentTo(g, 555).at(-1), /시험 알림/);
  g.gs.setSetting_('알림이메일', '');
  g.tg.down = true;
  assert.throws(() => g.gs.adminNotifyTest('582941'), /텔레그램으로 못 보냈어요/);
  assert.throws(() => g.gs.adminNotifyTest(MGR), /관리자\(사장님\)만/);
});

test('휴무 고르기 오늘만 열기: 기간 전에도 오늘은 고를 수 있고, 다음 날이면 다시 닫혀요', () => {
  const g = v3();
  g.setKst('2026-11-10 10:00');
  assert.throws(() => g.gs.wishDay('김민우', '0123', '2026-12-08', true), /11\/20~11\/25에만/);
  const w = g.gs.adminWishOpen('582941', true);
  assert.equal(w.open, true);
  assert.equal(w.forced, true);
  g.gs.wishDay('김민우', '0123', '2026-12-08', true);
  assert.equal(mark(g, '김민우', '2026-12-08'), '휴무?');
  assert.equal(g.gs.getHome('김민우', '0123').wish.open, true, '직원 화면에도 열려요');
  g.setKst('2026-11-11 10:00');
  assert.throws(() => g.gs.wishDay('김민우', '0123', '2026-12-09', true), /11\/20~11\/25에만/, '다음 날은 다시 닫혀요');
  g.gs.checkMissing();
  assert.equal(g.gs.PropertiesService.getScriptProperties().getProperty('wishOpen:2026-11-10'), null, '지난 날 표시는 저절로 지워져요');
  g.setKst('2026-11-11 10:30');
  g.gs.adminWishOpen('582941', true);
  g.gs.adminWishOpen('582941', false);
  assert.throws(() => g.gs.wishDay('김민우', '0123', '2026-12-09', true), /에만 고를 수 있어요/, '닫기');
  assert.throws(() => g.gs.adminWishOpen(MGR, true), /관리자\(사장님\)만/);
});

test('테스트 직원: 어디서든 폰 등록 없이 찍히고, 월별·정산에서 빠지고, [테스트 지우기]로 기록까지 지워져요', () => {
  const g = v3({ email: 'owner@example.com' });
  g.setKst('2026-11-16 09:58');
  punch(g, '김민우', '0123', 'in'); // 김민우 폰 등록
  const t = g.gs.adminTestStaff('582941', '가산');
  assert.ok(t.list.some((p) => p.name === '테스트' && p.store === '가산'));
  assert.equal(g.gs.getStaffList().staff.find((p) => p.name === '테스트').test, true);
  assert.ok(monthRowOf(g, '2026-11', '테스트'));
  assert.ok(monthRowOf(g, '2026-12', '테스트'));
  // 멀리서, 김민우 폰으로 찍어도 돼요(테스트 직원은 폰 등록·위치 확인을 안 해요)
  g.setKst('2026-11-16 12:05');
  const r = punch(g, '테스트', '2580', 'in', FAR, PHONE.김민우);
  assert.equal(r.late, 5);
  assert.equal(r.place, '테스트(위치 확인 안 함)');
  assert.equal(g.gs.staff_().find((p) => p.name === '테스트').device, '', '폰이 묶이지 않아요');
  assert.equal(g.gs.staff_().find((p) => p.name === '김민우').deviceId, PHONE.김민우, '김민우 폰도 그대로');
  req(g, '테스트', '2580', 'off', { date: '2026-11-18', reason: '시험' });
  g.gs.addSub_('2026-11-14', '테스트', '적립', 1, '시험');
  g.gs.addChange_('2026-11-20', '테스트', '13:00-21:00', '시험');
  g.gs.logSuspect_('테스트', '시험', '시험');
  assert.ok(!g.gs.adminMonth('582941', '2026-11').staff.some((s) => s.name === '테스트'), '월별·정산에서 빠져요');
  assert.ok(g.gs.adminToday('582941').list.some((p) => p.name === '테스트'), '오늘 화면에는 보여요');

  const c = g.gs.adminTestClear('582941');
  assert.equal(c.removed, 8, '기록 1 + 요청 1 + 근무변경 1 + 의심기록 1 + 대체휴무 1 + 휴무표 2 + 직원 1');
  assert.ok(!c.list.some((p) => p.name === '테스트'));
  assert.ok(!monthRowOf(g, '2026-11', '테스트'));
  assert.ok(!monthRowOf(g, '2026-12', '테스트'));
  for (const [tab, col] of [['출퇴근기록', 2], ['요청', 2], ['근무변경', 1], ['의심기록', 1], ['대체휴무', 1], ['직원', 0]]) {
    const sh = g.sheet(tab);
    for (let i = 2; i <= sh.getLastRow(); i++) assert.notEqual(sh.rowDisplay(i)[col], '테스트', tab);
  }
  const log = g.sheet('출퇴근기록');
  assert.equal(log.getLastRow(), 2, '다른 사람 기록은 그대로');
  assert.deepEqual(plain(log.rowDisplay(2).slice(2, 6)), ['김민우', '10:00', '20:00', '09:58']);
  assert.equal(g.gs.staff_().length, 5, '직원 5명(퇴사자 포함)은 그대로');
  assert.throws(() => g.gs.adminTestStaff(MGR, '왕십리'), /관리자\(사장님\)만/);
  assert.throws(() => g.gs.adminTestClear(MGR), /관리자\(사장님\)만/);
});

/* ───── 코드 검토에서 나온 것 ───── */

test('검토: 없는 날짜(12/32)는 휴무 고르기·요청에서 거절되고, 휴무표 메모 칸은 안 건드려요', () => {
  const g = v3();
  g.setKst('2026-11-20 10:00');
  const dec = g.sheet('26.12');
  const r = monthRowOf(g, '2026-12', '김민우').r;
  dec.getRange(r, 41).setValue('사장님 메모');
  assert.throws(() => g.gs.wishDay('김민우', '0123', '2026-12-32', true), /다음 달\(12월\) 날짜만/);
  assert.throws(() => req(g, '김민우', '0123', 'off', { date: '2026-11-31', reason: 'x' }), /날짜를 골라주세요/);
  assert.equal(dec.rowDisplay(r)[40], '사장님 메모');
  assert.equal(g.gs.parseDate_('2026-02-30'), '');
  assert.equal(g.gs.parseDate_('2026. 2. 28'), '2026-02-28');
  g.gs.setMark_('2026-12-32', '김민우', () => '휴무?');
  assert.equal(dec.rowDisplay(r)[40], '사장님 메모', '휴무표 쓰기도 날짜 칸 밖은 안 건드려요');
});

test('검토: "대체근무 12-21"처럼 근무를 적은 건 쉬는 날이 아니에요("대체"만 적힌 칸만 대체휴무)', () => {
  const g = v3();
  g.gs.addChange_('2026-11-17', '김민우', '대체근무 12:00-21:00', '');
  g.setKst('2026-11-17 12:20');
  assert.equal(punch(g, '김민우', '0123', 'in').late, 20, '근무로 봐서 지각이 계산돼요');
  g.setKst('2026-11-17 23:40');
  g.gs.checkMissing();
  assert.equal(g.sheet('대체휴무').getLastRow(), 1, '근무한 날이라 대체휴무로 안 쌓아요');
  g.gs.setMark_('2026-11-19', '박점장', () => '대체');
  g.setKst('2026-11-19 09:00');
  assert.equal(g.gs.getToday('박점장').sIn, '', '"대체"만 적힌 날은 쉬는 날');
});

test("대체휴무를 쓴 날 다른 매장에 나와서 일하면(칸 '대체 가산') 쉬는 날 출근이라 하루를 돌려받아요. 사장님이 그 칸을 고쳐도 쓴 날과 쌓인 날이 맞아요", () => {
  const g = v3({ email: 'owner@example.com' });
  g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
  const left = () => { g.gs.MEMO_ = {}; return g.gs.subBalance_('박점장').left; };
  const set = (v) => { g.gs.MEMO_ = {}; return g.gs.adminSetMark('582941', '2026-11', '박점장', 17, v).done; };
  const off = (day) => { g.gs.MEMO_ = {}; g.gs.GRID_ = {}; const p = g.gs.findStaff_('박점장'), d = '2026-11-' + day; return [!g.gs.schedFor_(p, d), g.gs.offDayKnown_(p, d)]; };
  g.setKst('2026-11-16 10:00');
  g.gs.addSub_('2026-11-07', '박점장', '적립', 1, '휴무날 출근');
  set('대체');
  assert.equal(left(), 0);
  // 왕십리 점장이 대체휴무 날에 가산(12:00-21:00)에 나와서 12:20~18:00에 일했어요
  g.setKst('2026-11-17 12:20');
  punch(g, '박점장', '246813', 'in', { ...GASAN, acc: 10 });
  g.setKst('2026-11-17 18:00');
  punch(g, '박점장', '246813', 'out', { ...GASAN, acc: 10 });
  g.setKst('2026-11-17 23:35');
  g.gs.checkMissing();
  assert.equal(mark(g, '박점장', '2026-11-17'), '대체 가산');
  assert.match(g.mails.at(-1).body, /쉬는 날 출근 1명 → 대체휴무로 쌓았어요\n\[왕십리\] 박점장 5시간 40분/);
  assert.equal(left(), 1);
  g.setKst('2026-11-18 10:00');
  assert.deepEqual(off(17), [true, true]);
  // 지우면 보통 근무일: 쌓인 것도 쓴 것도 되돌려요. 다시 대체로 바꾸면 둘 다 돌아와요
  assert.match(set(''), /쓴 대체휴무 1일을 되돌렸어요\(남은 대체휴무 1일\)\. 쌓였던 대체휴무 1일을 되돌렸어요\(남은 대체휴무 1일\)\./);
  assert.equal(mark(g, '박점장', '2026-11-17'), '가산 12:20');
  assert.match(set('대체'), /대체휴무 1일을 쓴 걸로 적었어요\(남은 대체휴무 1일\)\. 되돌렸던 대체휴무 1일을 다시 쌓았어요/);
  assert.deepEqual([mark(g, '박점장', '2026-11-17'), left()], ['대체 가산', 1]);
  // '대체 가산'에서 대체를 또 골라도 두 번 쓴 걸로 적지 않아요
  assert.doesNotMatch(set('대체'), /쓴 걸로 적었어요/);
  assert.equal(left(), 1);
  assert.match(set('휴무'), /쓴 대체휴무 1일을 되돌렸어요\(남은 대체휴무 2일\)/, '휴무로 바꾸면 대체휴무를 안 쓴 날이에요');
  // 손으로 '대체'에 다른 말을 붙여 적은 칸은 예전처럼 근무하는 날이에요(대체휴무를 쓴 날이 아니면 매장 이름이어도)
  for (const word of ['대체 가산', '대체 민우', '대체 근무', '대체 12-21']) {
    g.gs.setMark_('2026-11-19', '박점장', () => word);
    assert.deepEqual(off(19), [false, false], word);
  }
  g.gs.addSub_('2026-11-19', '박점장', '사용', 1, '');
  for (const word of ['대체 민우', '대체 근무', '대체 12-21']) {
    g.gs.setMark_('2026-11-19', '박점장', () => word);
    assert.deepEqual(off(19), [false, false], word);
  }
});

// 김민우(왕십리)는 [직원] 토요일 칸이 '휴무'예요. 11/21(토)에 일하고 밤 마감까지 한 뒤. home이면 자기 매장(10시 시작), 아니면 가산(12시 시작)에 제때 가서 일해요
function satWork(cell, { home = false, date = '2026-11-21', before = () => {} } = {}) {
  const g = v3({ email: 'owner@example.com' }), at = home ? undefined : { ...GASAN, acc: 10 }, [t1, t2] = home ? ['09:55', '20:00'] : ['11:55', '21:00'];
  g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
  if (cell) g.gs.setMark_(date, '김민우', () => cell);
  before(g);
  const offs = () => plain(g.gs.adminGrid('582941', '2026-11').stores.find((s) => s.name === '왕십리').offCount)[Number(date.slice(8)) - 1];
  const off0 = offs();
  g.setKst(date + ' ' + t1);
  punch(g, '김민우', '0123', 'in', at);
  g.setKst(date + ' ' + t2);
  punch(g, '김민우', '0123', 'out', at);
  g.setKst(date + ' 23:40');
  g.gs.checkMissing();
  return { g, off0, offs, cell: () => mark(g, '김민우', date), left: () => { g.gs.MEMO_ = {}; return g.gs.subBalance_('김민우').left; } };
}

test("요일로 쉬는 날 다른 매장에 나와서 일해도 대체휴무가 쌓여요(칸 '쉼 가산'). 사장님이 매장 이름만 미리 적어 둔 날은 예전처럼 근무하는 날이에요", () => {
  const cases = [ // 출근 전 칸 → 마감 뒤 칸, 쌓인 대체휴무
    ['', '쉼 가산', 1],
    ['', '', 1, { home: true }],
    ['휴무', '휴무 가산', 1],
    ['가산', '가산', 0], // 사장님이 '이 날은 가산에서 근무'라고 미리 적었어요
    ['외근', '외근 가산', 0],
    ['대타', '대타 가산', 0],
    ['교육', '교육 가산', 0],
    ['', '가산', 0, { date: '2026-11-20' }], // 근무하는 요일(금)
    ['', '가산', 0, { before: (g) => g.gs.addChange_('2026-11-21', '김민우', '12:00-21:00', '사장님이 근무하는 날로 정함') }],
  ];
  for (const [cell, after, days, o] of cases) {
    const w = satWork(cell, o), say = JSON.stringify([cell, after, o && Object.keys(o)]);
    assert.deepEqual([w.cell(), w.left()], [after, days], say);
    assert.equal(/쉬는 날 출근 1명 → 대체휴무로 쌓았어요\n\[왕십리\] 김민우 (9|10)시간 5분/.test(w.g.mails.at(-1).body), days === 1, say);
  }
  // 마감이 또 돌아도, 그날 기록을 다시 세도 한 번만 쌓이고 칸도 그대로예요
  const w = satWork('');
  w.g.setKst('2026-11-21 23:50');
  w.g.gs.checkMissing();
  w.g.gs.adminSetTime('582941', '김민우', '2026-11-21', 'in', '12:30');
  assert.deepEqual([w.cell(), w.left()], ['쉼 가산', 1]);
  // 지원 집계와 그달 휴무 수: 지원 1번, 휴무는 안 늘어요
  assert.equal(plain(w.g.gs.adminSupport('582941', '2026-11')).people.find((x) => x.name === '김민우').total, 1);
  assert.equal(plain(w.g.gs.adminGrid('582941', '2026-11')).stores.find((s) => s.name === '왕십리').rows.find((r) => r.name === '김민우').off, 0);
  // [직원] 탭에서 지운 사람의 기록을 고쳐도 멈추지 않아요(쉬는 요일을 모르니 매장 이름만)
  w.g.gs.setMark_('2026-11-21', '김민우', () => '');
  w.g.sheet('직원').getRange(ROW.김민우, 1).setValue('');
  w.g.gs.adminSetTime('582941', '김민우', '2026-11-21', 'in', '11:50');
  assert.equal(w.cell(), '가산');
});

test("요일로 쉬는 날 다른 매장에서 일한 날('쉼 가산'): 쉬는 사람 수·되돌리기·승인 카드 안내도 자기 매장에서 일한 날과 같아요", () => {
  for (const home of [true, false]) {
    const say = home ? '자기 매장' : '다른 매장', rest = home ? '' : '쉼 가산', tail = home ? '' : ' 가산';
    // [근무표] 맨 아래 쉬는 사람 수: 나와서 일해도 원래 쉬는 날인 건 그대로
    const w = satWork('', { home });
    assert.deepEqual([w.off0, w.offs()], [1, 1], say);
    // 사장님이 [근무표]에서 고치기: 쉬는 날끼리는 그대로, 결근이면 되돌리고, 지우면(요일로 쉬는 날) 다시 쌓아요
    w.g.setKst('2026-11-22 10:00');
    const set = (v) => { w.g.gs.adminSetMark('582941', '2026-11', '김민우', 21, v); return [w.cell(), w.left()]; };
    assert.deepEqual(set('휴무'), ['휴무' + tail, 1], say);
    assert.deepEqual(set(''), [rest, 1], say);
    assert.deepEqual(set('결근'), ['결근' + tail, 0], say);
    assert.deepEqual(set(''), [rest, 1], say);
    // 휴무 바꾸기를 보내 두고 일한 날: 밤 마감은 기다리고, 카드가 거절하면 저절로 안 쌓인다고 알려요. 승인하면 근무하는 날이 돼요
    const m = satWork('', { home, before: (g) => { g.setKst('2026-11-16 09:00'); req(g, '김민우', '0123', 'move', { dateFrom: '2026-11-21', date: '2026-11-24', reason: '모임', to: 'admin' }); } });
    m.g.setKst('2026-11-22 10:00');
    assert.match(String(m.g.gs.adminToday('582941').requests[0].note), /거절하면 11\/21\(토\)에 일한 대체휴무는 저절로 안 쌓여요/, say);
    m.g.gs.adminRequest('582941', reqRows(m.g).at(-1)[0], true);
    assert.deepEqual([m.cell(), mark(m.g, '김민우', '2026-11-24'), m.left()], [tail.trim(), '쉼', 0], say);
  }
  // 쉬는 날 가산 대타를 맡아 일했는데 밤 마감 뒤에 승인: 근무한 날이라 마감이 쌓은 대체휴무를 되돌려요
  const t = satWork('', { before: (g) => {
    g.setKst('2026-11-16 09:00');
    req(g, '최유나', '1357', 'swap', { date: '2026-11-21', reason: '집안일', to: 'admin' });
    g.gs.takeSwap('김민우', '0123', reqRows(g).at(-1)[0]);
  } });
  assert.deepEqual([t.cell(), t.left()], ['쉼 가산', 1]);
  t.g.setKst('2026-11-22 10:00');
  t.g.gs.adminRequest('582941', reqRows(t.g).at(-1)[0], true);
  assert.deepEqual([t.cell(), t.left()], ['대타 가산', 0]);
});

test('검토: 점장이 두 명인 매장에서도 점장은 자기 요청·자기가 맡은 대타를 처리 못 해요', () => {
  const g = v3({ email: 'owner@example.com' });
  g.sheet('매장').getRange(2, 8).setValue('박점장, 김민우');
  g.gs.adminSetPin('582941', '김민우', '012345'); // 점장 화면은 6자리
  g.setKst('2026-11-16 15:00');
  req(g, '김민우', '012345', 'off', { date: '2026-11-18', reason: '병원' });
  const id = reqRows(g)[0][0];
  assert.equal(reqRows(g)[0][10], '점장', '다른 점장(박점장)이 있으니 점장에게');
  assert.throws(() => g.gs.adminToday({ name: '김민우', pin: '0123' }), /틀렸어요/);
  const kim = { name: '김민우', pin: '012345' };
  assert.throws(() => g.gs.mgrForward(kim, id, ''), /본인 요청은/);
  assert.throws(() => g.gs.mgrReturn(kim, id, '안 돼요'), /본인 요청은/);
  g.gs.mgrForward(MGR, id, '확인');
  assert.equal(reqRows(g)[0][10], '관리자');
  // 김민우 대타를 박점장이 맡으면: 박점장도 김민우도 못 올리고, 사장님께 바로 알려요
  req(g, '김민우', '012345', 'swap', { date: '2026-11-19' });
  const sid = reqRows(g)[1][0];
  g.gs.takeSwap('박점장', '246813', sid);
  assert.match(g.mails.at(-1).subject, /대타 수락 · 확인해주세요 \(점장 확인 전\)/);
  assert.throws(() => g.gs.mgrForward(MGR, sid, ''), /본인이 대타를 맡은/);
  assert.throws(() => g.gs.mgrForward(kim, sid, ''), /본인 요청은/);
  g.gs.adminRequest('582941', sid, true);
  assert.equal(reqRows(g)[1][7], '승인', '관리자는 바로 처리할 수 있어요');
});

test('검토: 대타를 맡은 사람이 수락을 취소하면, 점장이 올렸던 것도 처음으로 돌아가요', () => {
  const g = v3();
  g.setKst('2026-11-16 15:00');
  req(g, '김민우', '0123', 'swap', { date: '2026-11-18' });
  const id = reqRows(g)[0][0];
  g.gs.takeSwap('이지은', '5678', id);
  g.gs.mgrForward(MGR, id, '이지은 괜찮아요');
  assert.equal(reqRows(g)[0][10], '관리자');
  g.gs.cancelRequest('이지은', '5678', id);
  const row = reqRows(g)[0];
  assert.equal(row[7], '대기');
  assert.equal(row[10], '점장', '새 대타가 정해지면 점장이 다시 봐요');
  assert.equal(row[11], '', '예전 점장 한마디는 지워요');
  g.gs.takeSwap('최유나', '1357', id);
  assert.equal(g.gs.adminToday(MGR).requests[0].route, '점장');
});

test('검토: [요청] K·L 칸에 사장님이 쓰던 게 있으면 새 칸을 그 앞에 끼워 넣어요', () => {
  const g = createGas({ now: Date.parse('2026-11-16T09:00:00+09:00') });
  const rq = g.book.insertSheet('요청');
  rq.getRange(1, 1, 2, 11).setValues([['번호', '요청일시', '이름', '종류', '날짜', '내용', '사유', '상태', '대타', '처리일시', '메모'],
    ['R1', '2026-11-15 10:00', '예시직원', '휴무', '2026-11-20', '11:00-', '개인', '대기', '', '', '사장님 메모']]);
  g.gs.setup();
  assert.deepEqual(plain(rq.rowDisplay(1).slice(10, 14)), ['보낼곳', '점장확인', '증빙', '메모']);
  assert.equal(rq.rowDisplay(2)[13], '사장님 메모', '사장님 칸은 오른쪽으로 밀려서 그대로');
  g.gs.setSetting_('관리자PIN', '582941');
  g.gs.adminRequest('582941', 'R1', false);
  assert.equal(rq.rowDisplay(2)[7], '거절');
  assert.equal(rq.rowDisplay(2)[10], '관리자');
  assert.equal(rq.rowDisplay(2)[13], '사장님 메모', '처리해도 사장님 칸은 안 건드려요');
  g.gs.setup();
  assert.deepEqual(plain(rq.rowDisplay(1).slice(10, 14)), ['보낼곳', '점장확인', '증빙', '메모'], '다시 setup 해도 또 끼우지 않아요');
});

test('증빙 칸: 보낼곳·점장확인이 이미 있는 [요청] 탭의 M칸에 사장님이 쓰던 게 있으면 증빙을 그 앞에 한 칸만 끼워 넣어요', () => {
  const g = createGas({ now: Date.parse('2026-11-16T09:00:00+09:00') });
  const rq = g.book.insertSheet('요청');
  rq.getRange(1, 1, 2, 13).setValues([['번호', '요청일시', '이름', '종류', '날짜', '내용', '사유', '상태', '대타', '처리일시', '보낼곳', '점장확인', '메모'],
    ['R1', '2026-11-15 10:00', '예시직원', '휴무', '2026-11-20', '11:00-', '개인', '대기', '', '', '관리자', '', '사장님 메모']]);
  g.gs.setup();
  assert.deepEqual(plain(rq.rowDisplay(1).slice(10, 14)), ['보낼곳', '점장확인', '증빙', '메모']);
  assert.deepEqual(plain(rq.rowDisplay(2).slice(10, 14)), ['관리자', '', '', '사장님 메모']);
  g.gs.setup();
  assert.deepEqual(plain(rq.rowDisplay(1).slice(10, 14)), ['보낼곳', '점장확인', '증빙', '메모'], '다시 setup 해도 그대로');
});

test('검토: 휴무신청기간을 "20일~25일"이나 "18일부터 22일까지"처럼 적어도 그 기간만 열려요', () => {
  const g = v3();
  g.gs.setSetting_('휴무신청기간', '20일~25일');
  g.setKst('2026-11-26 10:00');
  assert.throws(() => g.gs.wishDay('김민우', '0123', '2026-12-08', true), /고를 기간이 지났어요/);
  g.gs.setSetting_('휴무신청기간', '매달 18일부터 22일까지');
  g.setKst('2026-11-18 10:00');
  g.gs.wishDay('김민우', '0123', '2026-12-08', true);
  assert.equal(mark(g, '김민우', '2026-12-08'), '휴무?');
  g.setKst('2026-11-23 10:00');
  assert.throws(() => g.gs.wishDay('김민우', '0123', '2026-12-09', true), /11\/18~11\/22에만/);
});

test('검토: 공휴일에는 그 매장에 누가 출근해야 미출근 알림을 보내요(설·추석처럼 쉬는 날 알림 폭탄 방지)', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g, { 김민우: '9002' });
  g.gs.setSetting_('공휴일추가', '2026-11-16 회사창립일');
  g.setKst('2026-11-16 09:45');
  g.gs.checkMissing();
  g.setKst('2026-11-16 10:15');
  g.gs.checkMissing();
  assert.equal(sentTo(g, 9002).length, 0, '매장이 쉬는지 모르니 직원에게 안 보내요');
  assert.equal(sentTo(g, 555).length, 0, '사장님께도 안 보내요');
  g.setKst('2026-11-16 10:20');
  punch(g, '박점장', '246813', 'in');
  g.setKst('2026-11-16 10:25');
  g.gs.checkMissing();
  assert.match(sentTo(g, 9002).at(-1), /아직 출근을 안 찍었어요/, '박점장이 출근해서 연 날로 봐요');
  assert.match(sentTo(g, 555).at(-1), /아직 출근 안 찍은 직원 1명/);
});

test('검토: 마감 정리는 줄을 서서 한 번만, 다시 돌아도 직원 알림은 한 번만', () => {
  const g = v3();
  g.gs.setSetting_('퇴근확인', '함'); // 퇴근 안 찍음 알림·안내를 켠 가게
  tgOn(g, { 이지은: '9003' });
  g.setKst('2026-11-16 12:03');
  punch(g, '이지은', '5678', 'in');
  g.setKst('2026-11-16 23:35');
  g.setLockBusy(true);
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-16'), '', '줄이 막혀 있으면 이번엔 건너뛰어요');
  assert.equal(sentTo(g, 9003).length, 0);
  g.setLockBusy(false);
  g.setKst('2026-11-16 23:45');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-16'), '결근?', '다음 번에 해요');
  assert.equal(sentTo(g, 9003).length, 1);
  // 중간에 오류가 나서 다시 도는 경우(끝 표시를 지워서 흉내): 직원 알림은 두 번 안 가요
  g.gs.PropertiesService.getScriptProperties().deleteProperty('close:2026-11-16');
  g.setKst('2026-11-16 23:55');
  g.gs.checkMissing();
  assert.equal(sentTo(g, 9003).length, 1, '퇴근 안 찍음 알림은 한 번만');
});

/* ───── 1년 보기 · 시트 서식 ───── */

test('휴무표 서식: 주말·공휴일 열 음영, 매장 사이 굵은 선, 매장 이름은 묶음 첫 줄만 진하게', () => {
  const g = v3();
  const dec = g.sheet('26.12');
  const bg = (day) => dec.bgCells['3,' + (10 + day)];
  assert.equal(bg(5), '#eff6ff', '12/5 토요일은 옅은 파랑');
  assert.equal(bg(6), '#fef2f2', '12/6 일요일은 옅은 빨강');
  assert.equal(bg(25), '#fef2f2', '12/25 성탄절도 옅은 빨강');
  assert.equal(bg(7), null, '평일은 음영 없음');
  // 줄: 예시직원(본점) · 김민우 · 박점장(왕십리) · 이지은 · 최유나(가산) — 매장이 바뀌는 줄 아래에 굵은 선
  const names = [];
  for (let r = 3; r <= dec.getLastRow(); r++) names.push([r, dec.rowDisplay(r)[1], dec.rowDisplay(r)[2]]);
  const ends = names.filter((x, i) => i === names.length - 1 || names[i + 1][1] !== x[1]).map((x) => x[0]);
  assert.deepEqual(Object.keys(dec.borders).map(Number).sort((a, b) => a - b), ends);
  assert.ok(Object.values(dec.borders).every((s) => s === 'SOLID_MEDIUM'));
  const firstKim = names.find((x) => x[2] === '김민우')[0];
  const park = names.find((x) => x[2] === '박점장')[0];
  assert.equal(dec.colors[firstKim + ',2'], '#111827', '매장 묶음 첫 줄은 진하게');
  assert.equal(dec.colors[park + ',2'], '#cbd5e1', '같은 매장 둘째 줄부터는 옅게');
  assert.equal(dec.getRange(firstKim, 1).getValues()[0][0], '=ROW()-2', 'No 칸은 줄을 끼워 넣어도 맞게 수식으로');
  // 예전 탭처럼 No가 숫자로 적혀 있어도, 다시 칠할 때(setup) 줄 번호 수식으로 바꿔요
  dec.getRange(3, 1, 2, 1).setValues([['7'], ['8']]);
  g.gs.setup();
  for (let r = 3; r <= dec.getLastRow(); r++) assert.equal(dec.getRange(r, 1).getValues()[0][0], '=ROW()-2', '예전 줄 번호도 수식으로');
});

test('휴무표: 새 직원은 맨 아래가 아니라 자기 매장 묶음 안에 들어가요', () => {
  const g = v3();
  const nov = g.sheet('26.11');
  const order = () => { const o = []; for (let r = 3; r <= nov.getLastRow(); r++) o.push(nov.rowDisplay(r)[2] + '/' + nov.rowDisplay(r)[1]); return o; };
  const before = order();
  g.sheet('직원').getRange(7, 1, 1, 3).setValues([['신입왕', '왕십리', '']]);
  g.setKst('2026-11-16 10:00');
  g.gs.checkMissing(); // 10분마다 도는 작업이 빠진 직원을 넣어요
  const after = order();
  assert.equal(after.length, before.length + 1);
  const i = after.indexOf('신입왕/왕십리');
  assert.ok(i > 0 && after[i - 1].endsWith('/왕십리'), '왕십리 묶음 끝에: ' + after.join(', '));
  assert.ok(after[i + 1].endsWith('/가산'), '바로 아래는 가산 묶음: ' + after.join(', '));
  assert.equal(after.at(-1), before.at(-1), '맨 아래 줄은 그대로');
  const r = monthRowOf(g, '2026-11', '신입왕').r;
  assert.equal(nov.fmt(r, 11), '@', '끼워 넣은 줄도 날짜 칸이 글자 서식이라 11:08 같은 지각 시간이 그대로 보여요');
  // 그 아래 직원(가산)도 그대로 읽고 써요
  g.setKst('2026-11-16 12:09');
  punch(g, '이지은', '5678', 'in');
  assert.equal(mark(g, '이지은', '2026-11-16'), '12:09');
});

test('출퇴근기록: 매장 칸이 생기고(예전 줄은 찍을 때 채움), 주말 줄·지각·퇴근 누락에 색이 칠해져요', () => {
  const g = v3();
  g.setKst('2026-11-16 10:05');
  punch(g, '김민우', '0123', 'in');
  const log = g.sheet('출퇴근기록');
  assert.equal(log.rowDisplay(1)[15], '매장');
  assert.equal(log.rowDisplay(2)[15], '왕십리');
  // 기록이 없던 날을 정정 승인으로 새로 만들어도 매장이 들어가요
  g.setKst('2026-11-17 09:00');
  req(g, '이지은', '5678', 'fix', { date: '2026-11-16', type: 'in', time: '12:00', reason: '깜빡' });
  g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true);
  assert.equal(log.rowDisplay(3)[2], '이지은');
  assert.equal(log.rowDisplay(3)[15], '가산');
  const rules = Array.from(log.cfRules || [], (x) => (x.calls.find((c) => c[0] === 'whenFormulaSatisfied') || [])[1]);
  assert.ok(rules.includes('=$B2="토"') && rules.includes('=$B2="일"'), '주말 줄 색칠');
  assert.ok(rules.some((f) => /\$H2/.test(f)), '지각 칸 빨간 글씨');
  assert.ok(rules.some((f) => /\$G2=""/.test(f)), '퇴근 안 찍은 칸 노랑');
  // 예전 시트(매장 칸 없음): setup 이 머리글을 붙이고, 그 줄은 다음에 찍을 때 채워요
  log.getRange(1, 16).setValue('');
  log.getRange(2, 16).setValue('');
  g.gs.setup();
  assert.equal(log.rowDisplay(1)[15], '매장');
  g.setKst('2026-11-16 20:00');
  punch(g, '김민우', '0123', 'out');
  assert.equal(log.rowDisplay(2)[15], '왕십리');
  assert.equal(g.gs.adminExport('582941', '2026-11').name, '정산 2026-11');
  const ex = g.sheet('정산 2026-11');
  let top = 1;
  while (ex.rowDisplay(top)[0] !== '날짜') top++;
  assert.equal(ex.rowDisplay(top)[15], '매장', '정산 시트 날짜별 기록에도 매장 칸');
  assert.equal(ex.rowDisplay(top + 1)[15], '왕십리');
});

test('직원 1년 보기: 휴무표 탭 12개를 안 열어도 한 사람의 1년이 달마다 나와요', () => {
  const g = v3();
  // 11월: 출근 2번(한 번 지각), 휴무표에 휴무·반차·월차·결근?, 대체휴무 적립 1
  g.setKst('2026-11-16 10:05');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-16 20:00');
  punch(g, '김민우', '0123', 'out');
  g.setKst('2026-11-17 09:58');
  punch(g, '김민우', '0123', 'in');
  g.gs.setMark_('2026-11-18', '김민우', () => '휴무');
  g.gs.setMark_('2026-11-19', '김민우', () => '반차');
  g.gs.setMark_('2026-11-20', '김민우', () => '월차');
  g.gs.setMark_('2026-11-23', '김민우', () => '결근?');
  g.gs.addSub_('2026-11-21', '김민우', '적립', 1, '시험');
  // 12월: 휴무 1
  g.gs.setMark_('2026-12-02', '김민우', () => '휴무');
  const nov = g.sheet('26.11');
  nov.getRange(monthRowOf(g, '2026-11', '김민우').r, 8).setValue('3'); // 잔여(시트에서는 수식 결과)
  g.setKst('2026-11-18 09:00'); // 오늘(11/17)은 아직 퇴근 누락이 아니라서, 다음 날 봐요
  const y = g.gs.adminYear('582941', '김민우', '2026');
  assert.equal(y.name, '김민우');
  assert.equal(y.store, '왕십리');
  assert.equal(y.months.length, 12);
  const n = y.months[10];
  assert.equal(n.ym, '2026-11');
  assert.equal(n.days, 2);
  assert.equal(n.lateCount, 1);
  assert.equal(n.lateMin, 5);
  assert.equal(n.off, 1.5, '휴무 1 + 반차 0.5');
  assert.equal(n.monthly, 1);
  assert.equal(n.monthlyLeft, 3);
  assert.equal(n.absent, 1);
  assert.equal(n.subGot, 1);
  assert.equal(n.noOut, 1, '11/17 퇴근 안 찍음');
  assert.equal(y.months[11].off, 1);
  assert.equal(y.total.off, 2.5);
  assert.equal(y.total.days, 2);
  assert.equal(y.total.monthlyLeft, 3);
  assert.ok(y.total.deduct > 0, '관리자는 차감액도 봐요');
  // 점장: 자기 매장만, 차감액 없이
  const m = g.gs.adminYear(MGR, '김민우', '2026');
  assert.equal(m.total.deduct, 0);
  assert.equal(m.noMoney, true);
  assert.throws(() => g.gs.adminYear(MGR, '이지은', '2026'), /점장님 매장 직원만/);
  assert.throws(() => g.gs.adminYear('582941', '없는사람', '2026'), /직원을 찾을 수 없어요/);
});

test('1년 요약 시트: 한 사람 한 달이 한 줄, 사람마다 합계 줄, 필터로 한 사람만 볼 수 있어요', () => {
  const g = v3();
  g.setKst('2026-11-16 10:05');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-16 12:00');
  punch(g, '이지은', '5678', 'in');
  g.gs.setMark_('2026-12-02', '김민우', () => '휴무');
  const r = g.gs.adminExportYear('582941', '2026');
  assert.equal(r.name, '연간 2026');
  const sh = g.sheet('연간 2026');
  assert.deepEqual(plain(sh.rowDisplay(1).slice(0, 4)), ['이름', '매장', '월', '근무일']);
  const rows = [];
  for (let i = 2; i <= sh.getLastRow(); i++) rows.push(sh.rowDisplay(i).slice(0, 3).join('/'));
  assert.deepEqual(rows.filter((x) => x.startsWith('김민우')), ['김민우/왕십리/11월', '김민우/왕십리/12월', '김민우/왕십리/합계']);
  assert.ok(rows.includes('이지은/가산/합계'));
  assert.ok(sh.filter, '필터가 걸려 있어요');
  assert.ok(Object.keys(sh.borders).length >= 2, '사람마다 선으로 구분');
  assert.equal(g.gs.adminExportYear('582941', '2026').name, '연간 2026', '다시 만들어도 한 장');
  assert.equal(g.book.getSheets().filter((x) => x.getName() === '연간 2026').length, 1);
  assert.throws(() => g.gs.adminExportYear(MGR, '2026'), /관리자\(사장님\)만/);
});

test('휴무표: 읽은 뒤에 누가 줄을 끼워 넣어도(새 직원 등) 엉뚱한 줄에 쓰지 않아요', () => {
  const g = v3();
  const nov = g.sheet('26.11');
  g.gs.GRID_ = {};
  g.gs.monthGrid_('2026-11'); // 이 실행이 휴무표를 읽어 둔 상태
  const kimBefore = monthRowOf(g, '2026-11', '김민우').r;
  nov.insertRowsAfter(2, 1); // 그 사이 다른 실행이 맨 위에 줄을 끼워 넣음
  g.gs.setMark_('2026-11-18', '김민우', () => '휴무');
  const kim = monthRowOf(g, '2026-11', '김민우').r;
  assert.equal(kim, kimBefore + 1);
  assert.equal(nov.rowDisplay(kim)[10 + 18 - 1], '휴무', '김민우 줄에 써요');
  assert.equal(nov.rowDisplay(kim - 1)[10 + 18 - 1] || '', '', '위 줄(다른 사람)은 그대로');
});

/* ───── PC용 1년 탭 ───── */

const sheetRows = (sh) => { const out = []; for (let r = 1; r <= sh.getLastRow(); r++) out.push(sh.rowDisplay(r)); return out; };

test('직원 1년 탭(PC): 직원·연도를 고르면 달마다 합계와 1년 달력(휴무표 칸 그대로)이 채워져요', () => {
  const g = v3();
  const sh = g.sheet('직원 1년');
  assert.ok(sh, 'setup 이 만들어 둬요');
  assert.ok(sh.validations['3,2'] && sh.validations['3,4'], 'B3 직원, D3 연도는 고르는 칸');
  g.setKst('2026-11-16 10:05');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-16 20:00');
  punch(g, '김민우', '0123', 'out');
  g.gs.setMark_('2026-11-18', '김민우', () => '휴무');
  g.gs.setMark_('2026-12-02', '김민우', () => '월차');
  g.setKst('2026-11-20 09:00');
  sh.getRange(3, 2).setValue('김민우');
  sh.getRange(3, 4).setValue('2026');
  g.gs.onEdit({ range: sh.getRange(3, 2) }); // 사장님이 B3에서 고른 것처럼
  const rows = sheetRows(sh);
  assert.match(rows[4][0], /달마다 합계 · 김민우 \(왕십리\) · 2026년/);
  const nov = rows.find((r) => r[0] === '11월' && r[1] !== '' && !/^\d{1,2}:/.test(r[1]));
  assert.deepEqual(plain(nov.slice(0, 4)), ['11월', '1', '9시간 55분', '1'], '근무 1일, 지각 1회');
  assert.equal(rows.find((r) => r[0] === '합계')[7], '1', '휴무 합계');
  // 1년 달력: 11월 줄에 16일 지각 시간, 18일 휴무 / 12월 줄에 2일 월차
  const head = rows.findIndex((r) => r[0] === '월' && r[1] === '1');
  assert.ok(head > 0);
  const calNov = rows[head + 11], calDec = rows[head + 12];
  assert.equal(calNov[0], '11월');
  assert.equal(calNov[16], '10:05');
  assert.equal(calNov[18], '휴무');
  assert.equal(calDec[2], '월차');
  const r11 = head + 12; // 11월 줄의 시트 줄 번호(1부터)
  assert.equal(sh.bgCells[r11 + ',' + (1 + 21)], '#eff6ff', '11/21 토요일 음영');
  assert.equal(sh.bgCells[r11 + ',' + (1 + 22)], '#fef2f2', '11/22 일요일 음영');
  assert.equal(sh.bgCells[r11 + ',' + (1 + 31)], '#e5e7eb', '11월에 없는 31일은 회색');
  const texts = Array.from(sh.cfRules, (x) => (x.calls.find((c) => c[0] === 'whenTextContains') || [])[1]);
  assert.ok(texts.includes('월차') && texts.includes('결근'), '휴무표와 같은 색칠 규칙');
  // 새로고침 체크: 그 사이 바뀐 기록을 다시 읽고, 체크는 풀려요
  g.gs.setMark_('2026-11-19', '김민우', () => '반차');
  sh.getRange(3, 6).setValue(true);
  g.gs.onEdit({ range: sh.getRange(3, 6) });
  assert.equal(sheetRows(sh)[head + 11][19], '반차');
  assert.equal(sh.rowDisplay(3)[5], 'false');
});

test('매장 1년 탭(PC): 매장을 고르면 직원별 1년 합계·달마다 매장 합계·달마다 지각과 휴무가 채워져요', () => {
  const g = v3();
  g.setKst('2026-11-16 10:05');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-16 10:12');
  punch(g, '박점장', '246813', 'in');
  g.setKst('2026-11-16 12:30');
  punch(g, '이지은', '5678', 'in');
  g.gs.setMark_('2026-11-18', '김민우', () => '휴무');
  g.gs.addSub_('2026-03-02', '박퇴사', '적립', 1, '예전 기록'); // 퇴사자도 그해 기록이 있으면 보여요
  g.setKst('2026-11-20 09:00');
  const sh = g.sheet('매장 1년');
  sh.getRange(3, 2).setValue('왕십리');
  g.gs.onEdit({ range: sh.getRange(3, 2) });
  const rows = sheetRows(sh);
  assert.match(rows[4][0], /직원별 1년 합계 · 왕십리 · 2026년/);
  const kim = rows.find((r) => r[0] === '김민우');
  assert.equal(kim[3], '1', '김민우 지각 1회');
  assert.equal(kim[7], '1', '김민우 휴무 1일');
  assert.ok(rows.find((r) => r[0] === '박점장'));
  assert.ok(rows.find((r) => r[0] === '박퇴사 (퇴사)'), '그해 기록이 있는 퇴사자');
  assert.ok(!rows.some((r) => r[0] === '이지은'), '다른 매장(가산)은 안 나와요');
  const total = rows.find((r) => r[0] === '매장 합계');
  assert.equal(total[3], '2', '매장 지각 합계 2회');
  const nov = rows.find((r) => r[0] === '11월');
  assert.equal(nov[3], '2', '11월 매장 지각 2회');
  const lateTitle = rows.findIndex((r) => r[0] === '달마다 지각(회)');
  const lateKim = rows.slice(lateTitle).find((r) => r[0] === '김민우');
  assert.equal(lateKim[11], '1', '김민우 11월 지각 1회');
  assert.equal(lateKim[13], '1', '합계');
  assert.ok(rows.some((r) => r[0] === '달마다 휴무(일)'));
  // 가산으로 바꾸면 가산 직원만
  sh.getRange(3, 2).setValue('가산');
  g.gs.onEdit({ range: sh.getRange(3, 2) });
  const rows2 = sheetRows(sh);
  assert.ok(rows2.some((r) => r[0] === '이지은'));
  assert.ok(!rows2.some((r) => r[0] === '김민우'));
});

/* ───── 빠르기: 구글은 실행 한 번에 6분(시트 고침 감지는 30초)까지라, 시트 작업 수를 예산 안으로 ───── */

test('setup: 지난번에 1년 탭을 그리다 멈췄으면(연도 고르기 칸 없음) 다시 그리고, 다 그려진 탭은 건드리지 않아요', () => {
  const g = v3();
  const half = g.sheet('직원 1년');
  half.clear(); // 그리다 멈춘 탭: 글자 조금, 고르기 칸 없음
  half.getRange(1, 1).setValue('직원 1년');
  g.gs.setup();
  assert.ok(half.getRange(3, 4).getDataValidation(), '연도 고르기 칸이 다시 생겨요');
  assert.ok(half.getRange(3, 2).getDataValidation(), '직원 고르기 칸도');
  const store = g.sheet('매장 1년');
  store.getRange(3, 2).setValue('왕십리');
  g.gs.onEdit({ range: store.getRange(3, 2) });
  const filled = store.rowDisplay(5).join('|');
  g.gs.setup();
  assert.equal(store.rowDisplay(5).join('|'), filled, '다 그려진 탭은 setup이 지우지 않아요');
});

test('빠르기: 실제 크기 시트(매장 11·직원 30·한 달 기록)에서 setup과 1년 탭 고르기가 시트 작업 예산 안이에요', () => {
  const g = createGas({ now: Date.parse('2026-11-19T10:00:00+09:00') });
  g.gs.setup();
  const stores = ['왕십리', '가산', 'DMC', '다산', '창동', '검단', '세종', '아산', '청주', '사무실(창)', '사무실(영)'];
  g.sheet('매장').getRange(2, 1, 11, 2).setValues(stores.map((s) => [s, s.startsWith('사무실') ? '' : '11:00']));
  const staff = [];
  for (let i = 0; i < 30; i++) staff.push(['직원' + i, stores[Math.floor(i / 3) % 11], String(1000 + i), 10320, '', '', '', '', '', '', '', '', '', '']);
  g.sheet('직원').getRange(2, 1, 30, 14).setValues(staff);
  g.gs.MEMO_ = {};
  g.gs.GRID_ = {};
  g.gs.setup();
  const rows = [];
  for (let d = 1; d <= 19; d++) for (let i = 0; i < 30; i++) {
    rows.push(['2026-11-' + String(d).padStart(2, '0'), '월', '직원' + i, '11:00', '', '10:55', '20:05', '', '', '550', '', '', '', '', '', '']);
  }
  g.sheet('출퇴근기록').getRange(2, 1, rows.length, 16).setValues(rows);
  // 세기: 시트와 주고받는 메서드 호출 수 (여러 칸 한 번에 = 1번)
  let ops = 0;
  const skip = new Set(['constructor', 'each', 'getRow', 'getColumn', 'getNumRows', 'getNumColumns', 'getSheet', 'getName', 'getSheetId', 'getRange', 'getRangeList', 'key', 'get', 'fmt', 'setFmt', 'set', 'display', 'rowDisplay']);
  const protos = [Object.getPrototypeOf(g.sheet('매장').getRange(1, 1)), Sheet.prototype];
  const saved = [];
  for (const proto of protos) for (const k of Object.getOwnPropertyNames(proto)) {
    if (skip.has(k) || typeof proto[k] !== 'function') continue;
    const orig = proto[k];
    saved.push([proto, k, orig]);
    proto[k] = function (...a) { ops++; return orig.apply(this, a); };
  }
  hooks.listCall = () => { ops++; };
  try {
    g.gs.MEMO_ = {};
    g.gs.GRID_ = {};
    ops = 0;
    g.gs.setup();
    const setupOps = ops;
    const yr = g.sheet('직원 1년');
    yr.getRange(3, 2).setValue('직원0');
    ops = 0;
    g.gs.onEdit({ range: yr.getRange(3, 2) });
    const staffOps = ops;
    ops = 0;
    g.gs.onEdit({ range: g.sheet('매장 1년').getRange(3, 2) });
    const storeOps = ops;
    assert.ok(setupOps <= 211, 'setup 시트 작업 ' + setupOps + '번 (예산 211: [인사] 지점·상태 고르기 목록을 넣으면서 4번, [매장] 최소인원 칸 설명으로 1번 늘었어요)');
    assert.ok(staffOps <= 70, '직원 1년 고르기 ' + staffOps + '번 (예산 70)');
    assert.ok(storeOps <= 70, '매장 1년 고르기 ' + storeOps + '번 (예산 70)');
    console.log('setup', setupOps, '/ 직원 1년', staffOps, '/ 매장 1년', storeOps);
  } finally {
    for (const [proto, k, orig] of saved) proto[k] = orig;
    hooks.listCall = null;
  }
});

/* ───── 인사 정보: 입사 등록·승인, 내 정보, 인사 카드, 지점 이동·퇴사, 주민번호 암호화, 연락처 ───── */

const RRN = '9501011928374'; // 1995-01-01
const NEWPHONE = '1111222233334444';
PHONE.한신입 = NEWPHONE;
const joinForm = (over = {}) => ({
  name: '한신입', rrn: '950101-1928374', phone: '01012345678', addr: '서울 성동구 왕십리로 1', bank: '국민',
  account: '123456-78-901234', holder: '', emergency: '010-9999-8888 어머니', store: '왕십리', start: '2026-11-16',
  pin: '4826', device: NEWPHONE, label: 'Galaxy 크롬', agree: true, agreeLoc: true, ...over,
});
// [인사] 한 줄을 {머리글: 값}으로
const hrRow = (g, name) => {
  const sh = g.sheet('인사');
  const head = sh.rowDisplay(1);
  for (let r = 2; r <= sh.getLastRow(); r++) {
    const v = sh.rowDisplay(r);
    if (v[0] === name) return Object.fromEntries(head.map((h, i) => [h, v[i]]));
  }
  return null;
};
// 모든 탭의 모든 칸(주민번호가 그대로 남았는지 찾을 때)
const allCells = (g) => {
  const out = [];
  for (const sh of g.book.getSheets()) for (const v of sh.cells.values()) out.push(typeof v === 'string' ? v : JSON.stringify(v));
  return out.join('\n');
};
const colOf = (sh, h) => sh.rowDisplay(1).indexOf(h) + 1;

test('주민번호 암호화: AES-256이 표준 시험값·Node 암호화와 같고, 고치거나 열쇠가 바뀌면 못 풀어요', () => {
  const crypto = require('crypto');
  const g = createGas({ now: Date.parse('2026-11-16T09:00:00+09:00') });
  const hex = (h) => Array.from(Buffer.from(h, 'hex'));
  // FIPS-197 부록 C.3
  const w = g.gs.aesKeys_(hex('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'));
  assert.equal(Buffer.from(g.gs.aesBlock_(w, hex('00112233445566778899aabbccddeeff'))).toString('hex'), '8ea2b7ca516745bfeafc49904b496089');
  for (let i = 0; i < 40; i++) {
    const key = crypto.randomBytes(32);
    const iv = i === 0 ? Buffer.alloc(16, 0xff) : crypto.randomBytes(16); // 첫 번째는 카운터가 한 바퀴 넘어가요
    const data = crypto.randomBytes(i === 0 ? 40 : 1 + i * 3);
    const c = crypto.createCipheriv('aes-256-ctr', key, iv);
    const want = Buffer.concat([c.update(data), c.final()]).toString('hex');
    assert.equal(Buffer.from(g.gs.aesCtr_(Array.from(key), Array.from(iv), Array.from(data))).toString('hex'), want);
  }
  g.gs.setup();
  const a = g.gs.rrnEncrypt_(RRN), b = g.gs.rrnEncrypt_(RRN);
  assert.match(a, /^enc1:[A-Za-z0-9+/=]+$/);
  assert.notEqual(a, b, '같은 번호도 매번 다른 암호');
  assert.equal(g.gs.rrnDecrypt_(a), RRN);
  const bytes = Buffer.from(a.slice(5), 'base64');
  bytes[18] ^= 1;
  assert.throws(() => g.gs.rrnDecrypt_('enc1:' + bytes.toString('base64')), /풀 수 없어요/);
  g.props.set('hrKey', crypto.randomBytes(32).toString('base64'));
  assert.throws(() => g.gs.rrnDecrypt_(a), /풀 수 없어요/);
  g.props.delete('hrKey');
  assert.throws(() => g.gs.rrnDecrypt_(a), /열쇠가 없어요/);
});

test('주민번호·휴대폰 읽기: 없는 날짜·성별 숫자는 안 받고, 가린 번호로 몇 년생인지 알아요', () => {
  const { gs } = createGas({ now: 0 });
  assert.equal(gs.rrnParse_('950101-1928374'), RRN);
  assert.equal(gs.rrnParse_('030303-4234567'), '0303034234567', '2000년대(4)');
  assert.equal(gs.rrnParse_('950230-1234567'), '', '2월 30일');
  assert.equal(gs.rrnParse_('951301-1234567'), '', '13월');
  assert.equal(gs.rrnParse_('950101-9234567'), '', '성별 숫자 9');
  assert.equal(gs.rrnParse_('950101-123456'), '', '12자리');
  assert.equal(gs.rrnMask_(RRN), '950101-1******');
  assert.equal(gs.birthLabel_('950101-1******'), '95년생');
  assert.equal(gs.birthLabel_('030303-4******'), '03년생');
  assert.equal(gs.birthLabel_(''), '');
  assert.equal(gs.phoneOf_('01012345678'), '010-1234-5678');
  assert.equal(gs.phoneOf_('010 123 4567'), '', '010은 11자리만(한 자리 빠진 오타를 잡아요)');
  assert.equal(gs.phoneOf_('011 123 4567'), '011-123-4567', '예전 011·016 번호는 10자리도 받아요');
  assert.equal(gs.phoneOf_('+82 10-1234-5678'), '010-1234-5678', '+82로 시작해도 받아요');
  assert.equal(gs.phoneOf_('02-123-4567'), '');
});

test('setup: [인사] 탭에 지금 직원을 적어 두고(테스트·예시 직원 빼고), 주민번호 열쇠는 한 번만 만들어요', () => {
  const g = v3();
  assert.deepEqual(plain(g.gs.hrRows_().map((h) => h.name)), ['김민우', '이지은', '박퇴사', '박점장', '최유나']);
  assert.equal(hrRow(g, '박퇴사')['상태'], '퇴사');
  assert.equal(hrRow(g, '박퇴사')['퇴사일'], '', '예전 퇴사일은 몰라서 비워둬요');
  assert.equal(hrRow(g, '김민우')['상태'], '근무');
  assert.equal(hrRow(g, '김민우')['첫 지점'], '왕십리');
  const hs = g.sheet('인사');
  assert.ok(hs.hidden[colOf(hs, '주민번호(암호)')] && hs.hidden[colOf(hs, '가입(임시)')], '암호·임시 칸은 숨겨요');
  assert.match(hs.notes['1,' + colOf(hs, '주민번호')], /전체 번호는 암호로/);
  const key = g.props.get('hrKey');
  assert.ok(key);
  g.gs.setup();
  assert.equal(g.props.get('hrKey'), key, '다시 setup해도 열쇠는 그대로');
  assert.equal(g.gs.hrRows_().length, 5, '줄이 안 늘어요');
});

test('입사 등록: 신입이 폰에서 보내면 [인사]에 승인 대기로, 주민번호는 가린 번호·암호로만 남고 사장님께 알림', () => {
  const g = v3();
  tgOn(g);
  g.setKst('2026-11-16 14:00');
  assert.equal(g.gs.joinSubmit(joinForm()).ok, true);
  const h = hrRow(g, '한신입');
  assert.equal(h['상태'], '승인 대기');
  assert.equal(h['주민번호'], '950101-1******');
  assert.match(h['주민번호(암호)'], /^enc1:/);
  assert.equal(h['휴대폰'], '010-1234-5678');
  assert.equal(h['예금주'], '한신입', '예금주를 비우면 본인 이름');
  assert.equal(h['입사일'], '2026-11-16');
  assert.equal(h['첫 지점'], '왕십리');
  assert.match(h['등록'], /2026-11-16 14:00 본인 입력/);
  assert.ok(!allCells(g).includes('1928374'), '주민번호 뒷자리는 시트 어디에도 그대로 안 남아요');
  assert.match(sentTo(g, 555).at(-1), /새 입사 등록\n[\s\S]*한신입 \(왕십리, 95년생\)/);
  assert.deepEqual(plain(g.gs.joinStatus('한신입', NEWPHONE)), { state: 'wait', store: '왕십리' });
  assert.deepEqual(plain(g.gs.joinStatus('한신입', 'zzzzzzzzzzzzzzzz')), { state: '' }, '다른 폰에는 안 알려줘요');
  const t = g.gs.adminToday('582941');
  assert.deepEqual(plain(t.joins.map((j) => [j.name, j.store, j.birth, j.phone])), [['한신입', '왕십리', '95년생', '010-1234-5678']]);
  assert.deepEqual(plain(g.gs.adminToday(MGR).joins), [], '점장 화면에는 안 보여요');
  // 같은 폰에서 고쳐서 다시 보내면 그 줄을 고쳐요
  g.gs.joinSubmit(joinForm({ addr: '서울 성동구 왕십리로 2' }));
  assert.equal(hrRow(g, '한신입')['주소'], '서울 성동구 왕십리로 2');
  assert.equal(g.gs.hrRows_().filter((x) => x.name === '한신입').length, 1);
});

test('입사 등록 확인: 동의·주민번호·연락처·계좌·이미 있는 이름·쉬운 비밀번호·남의 폰은 막아요', () => {
  const g = v3();
  punch(g, '김민우', '0123', 'in'); // 김민우 폰 등록
  assert.throws(() => g.gs.joinSubmit(joinForm({ agree: false })), /동의해야/);
  assert.throws(() => g.gs.joinSubmit(joinForm({ rrn: '950230-1234567' })), /주민등록번호를 확인/);
  assert.throws(() => g.gs.joinSubmit(joinForm({ phone: '0212345678' })), /휴대폰/);
  assert.throws(() => g.gs.joinSubmit(joinForm({ addr: ' ' })), /주소/);
  assert.throws(() => g.gs.joinSubmit(joinForm({ account: '12' })), /계좌번호/);
  assert.throws(() => g.gs.joinSubmit(joinForm({ store: '없는점' })), /지점/);
  assert.throws(() => g.gs.joinSubmit(joinForm({ name: '김민우' })), /이미 직원 명단/);
  assert.throws(() => g.gs.joinSubmit(joinForm({ name: '테스트' })), /쓸 수 없는 이름/);
  assert.throws(() => g.gs.joinSubmit(joinForm({ pin: '1234' })), /쉬운/);
  assert.throws(() => g.gs.joinSubmit(joinForm({ pin: '12' })), /4~6자리/);
  assert.throws(() => g.gs.joinSubmit(joinForm({ device: PHONE.김민우 })), /김민우 님 폰/);
  assert.throws(() => g.gs.joinSubmit(joinForm({ device: '' })), /폰 확인이 안 돼요/);
  g.gs.joinSubmit(joinForm());
  assert.throws(() => g.gs.joinSubmit(joinForm({ device: 'gggggggggggggggg' })), /같은 이름으로 승인을 기다리는/);
  assert.equal(g.gs.hrRows_().filter((x) => x.state === '승인 대기').length, 1);
});

test('매장 PC로 앞사람 입사 등록이 승인을 기다리는 동안 다음 사람이 보내면: 앞사람 이름 없이 PC에 맞는 글로 막아요(폰은 그대로)', () => {
  const D = '0d0d0d0d0d0d0d0d'; // 매장 PC는 여럿이 같은 기기 번호를 써요
  const second = { name: '을신입', rrn: '960202-2345678', phone: '01077776666', device: D };
  // 매장 PC
  const g = v3();
  assert.equal(g.gs.joinSubmit(joinForm({ name: '갑신입', device: D, label: 'Windows 크롬' })).ok, true);
  assert.throws(() => g.gs.joinSubmit(joinForm({ ...second, label: 'Windows 크롬' })), (err) => {
    assert.match(err.message, /매장 PC/);
    assert.doesNotMatch(err.message, /갑신입/, '다음 사람에게 앞사람 이름이 안 보여요');
    assert.doesNotMatch(err.message, /이 폰/);
    return true;
  });
  // 같은 PC에서 같은 이름으로 고쳐 보내면 그 줄을 고쳐요(그대로)
  assert.equal(g.gs.joinSubmit(joinForm({ name: '갑신입', device: D, label: 'Windows 크롬', addr: '서울 성동구 왕십리로 2' })).ok, true);
  assert.equal(g.gs.hrRows_().filter((x) => x.state === '승인 대기').length, 1);
  assert.equal(hrRow(g, '갑신입')['주소'], '서울 성동구 왕십리로 2');
  // 폰은 지금처럼 막아요(그 폰 주인이 보낸 등록이라서)
  const p = v3();
  assert.equal(p.gs.joinSubmit(joinForm({ name: '갑신입', device: D, label: 'Android 크롬' })).ok, true);
  assert.throws(() => p.gs.joinSubmit(joinForm({ ...second, label: 'Android 크롬' })), /이 폰으로 이미 갑신입 님 입사 등록을 보냈어요/);
  assert.equal(p.gs.hrRows_().filter((x) => x.state === '승인 대기').length, 1);
});

test('매장 PC로 보낸 입사 등록의 이름 오타를 [고쳐 보내기]로 고쳐 보내면: 다른 분으로 단정하지 않고 이름은 사장님이 승인할 때 고쳐 준다고 알려요', () => {
  const D = '0d0d0d0d0d0d0d0d';
  const g = v3();
  assert.equal(g.gs.joinSubmit(joinForm({ name: '갑신이', device: D, label: 'Windows 크롬' })).ok, true); // 이름 오타
  assert.throws(() => g.gs.joinSubmit(joinForm({ name: '갑신입', device: D, label: 'Windows 크롬' })), (err) => {
    assert.match(err.message, /매장 PC/);
    assert.match(err.message, /이름을 잘못 적은 거라면 사장님께 말하면 승인할 때 고쳐 줘요/);
    assert.doesNotMatch(err.message, /다른 분의 입사 등록/, '내가 보낸 등록일 수도 있어요');
    assert.doesNotMatch(err.message, /갑신이/, '앞사람 이름은 여전히 안 보여요');
    assert.doesNotMatch(err.message, /이 폰/);
    return true;
  });
  assert.deepEqual(plain(g.gs.hrRows_().filter((x) => x.state === '승인 대기').map((x) => x.name)), ['갑신이']);
});

test('매장 PC로 앞사람 입사 등록이 승인을 기다리는 동안 같은 이름으로 다시 보내면: 처음 정한 비밀번호가 다르면 앞사람 이름 없이 막고 그 등록은 그대로예요(폰은 그대로)', () => {
  const D = '0d0d0d0d0d0d0d0d'; // 매장 PC는 여럿이 같은 기기 번호를 써요
  const pc = { name: '갑신입', device: D, label: 'Windows 크롬' };
  const other = { ...pc, pin: '7391', rrn: '000202-4123456', account: '999999-99-999999', addr: '서울 성동구 다른 길 9', phone: '01077776666' };
  const g = v3();
  assert.equal(g.gs.joinSubmit(joinForm(pc)).ok, true); // 처음 정한 비밀번호 4826
  const joinPin = (x) => JSON.parse(x.gs.hrRows_().find((h) => h.name === '갑신입').join).pin;
  const keep = () => { const h = hrRow(g, '갑신입'); return [h['주민번호'], h['계좌번호'], h['주소'], h['휴대폰'], joinPin(g)]; };
  const first = keep();
  assert.deepEqual(first, ['950101-1******', '123456-78-901234', '서울 성동구 왕십리로 1', '010-1234-5678', '4826']);
  assert.throws(() => g.gs.joinSubmit(joinForm(other)), (err) => {
    assert.match(err.message, /매장 PC/);
    assert.match(err.message, /처음 정한 비밀번호/);
    assert.doesNotMatch(err.message, /갑신입/, '앞사람 이름이 안 보여요');
    return true;
  });
  assert.deepEqual(keep(), first, '앞사람이 보낸 주민번호·계좌·주소·휴대폰·비밀번호가 그대로예요');
  assert.equal(g.gs.hrRows_().filter((x) => x.state === '승인 대기').length, 1);
  assert.doesNotMatch(hrRow(g, '갑신입')['등록'], /고쳐 보냄/);
  // 같은 PC 창에서 라벨만 폰으로 바꿔 보내도(크롬 개발자 도구의 폰 흉내 등) 처음 등록이 PC에서 왔으면 똑같이 막아요
  const joinLabel = () => JSON.parse(g.gs.hrRows_().find((h) => h.name === '갑신입').join).label;
  assert.throws(() => g.gs.joinSubmit(joinForm({ ...other, label: 'Android 크롬' })), (err) => {
    assert.match(err.message, /처음 정한 비밀번호/);
    assert.doesNotMatch(err.message, /갑신입/);
    return true;
  });
  assert.deepEqual(keep(), first, '라벨만 폰으로 바꿔도 앞사람 등록이 그대로예요');
  assert.equal(joinLabel(), 'Windows 크롬', '승인할 때 매장 PC가 그 직원 폰으로 등록되지 않게 PC 라벨이 그대로예요');
  assert.throws(() => g.gs.joinSubmit(joinForm({ ...other, name: '을신입', label: 'Android 크롬' })), (err) => {
    assert.match(err.message, /매장 PC/);
    assert.doesNotMatch(err.message, /갑신입/, '라벨만 폰으로 바꿔도 앞사람 이름이 안 보여요');
    return true;
  });
  // 본인이 [고쳐 보내기]로 처음 정한 비밀번호를 다시 넣으면 지금처럼 그 줄을 고쳐요
  assert.equal(g.gs.joinSubmit(joinForm({ ...pc, pin: '4826', account: '111111-22-333333' })).ok, true);
  assert.equal(hrRow(g, '갑신입')['계좌번호'], '111111-22-333333');
  assert.match(hrRow(g, '갑신입')['등록'], /고쳐 보냄/);
  assert.equal(g.gs.hrRows_().filter((x) => x.state === '승인 대기').length, 1);
  // 폰(그 폰 주인이 보낸 등록)은 지금처럼 새 비밀번호로 고쳐 보낼 수 있어요
  const p = v3();
  assert.equal(p.gs.joinSubmit(joinForm({ ...pc, label: 'Android 크롬' })).ok, true);
  assert.equal(p.gs.joinSubmit(joinForm({ ...other, label: 'Android 크롬' })).ok, true);
  assert.equal(joinPin(p), '7391');
  assert.equal(p.gs.hrRows_().filter((x) => x.state === '승인 대기').length, 1);
});

test('매장 PC로 보낸 입사 등록의 처음 정한 비밀번호를 5번 틀리면 10분 동안 막혀요(입사 코드만 알면 4자리를 차례로 넣어 맞히지 못하게. 앞사람 이름은 안 보여요)', () => {
  const D = '0d0d0d0d0d0d0d0d';
  const pc = { name: '갑신입', device: D, label: 'Windows 크롬' };
  const g = v3();
  assert.equal(g.gs.joinSubmit(joinForm(pc)).ok, true); // 처음 정한 비밀번호 4826
  const acct = () => hrRow(g, '갑신입')['계좌번호'];
  const wrong = ['7391', '7392', '7393', '7394', '7395'];
  wrong.forEach((pin, i) => {
    assert.throws(() => g.gs.joinSubmit(joinForm({ ...pc, pin, account: '999999-99-999999' })), (err) => {
      assert.match(err.message, /처음 정한 비밀번호/);
      if (i >= 2) assert.match(err.message, new RegExp('\\(' + (i + 1) + '/5\\)'));
      return true;
    });
  });
  // 이제 맞는 번호도 잠깐 막혀요. 막는 글에도 앞사람 이름이 없고, 매장 PC 글이라 화면이 쓴 칸을 비워요
  assert.throws(() => g.gs.joinSubmit(joinForm({ ...pc, pin: '4826', account: '999999-99-999999' })), (err) => {
    assert.match(err.message, /^이 매장 PC로 보낸 입사 등록/);
    assert.match(err.message, /10분/);
    assert.doesNotMatch(err.message, /갑신입/);
    return true;
  });
  assert.equal(acct(), '123456-78-901234', '앞사람 계좌가 그대로예요');
  // 맞는 번호로 보내면 틀린 횟수가 지워져요(4번 틀린 뒤 맞으면 다시 0부터)
  const q = v3();
  assert.equal(q.gs.joinSubmit(joinForm(pc)).ok, true);
  for (let n = 0; n < 4; n++) assert.throws(() => q.gs.joinSubmit(joinForm({ ...pc, pin: '7391' })), /처음 정한 비밀번호/);
  assert.equal(q.gs.joinSubmit(joinForm({ ...pc, addr: '서울 성동구 왕십리로 2' })).ok, true);
  assert.throws(() => q.gs.joinSubmit(joinForm({ ...pc, pin: '7391' })), (err) => { assert.doesNotMatch(err.message, /\/5\)/); return true; });
  // 폰은 이 잠금과 상관없어요(그 폰 주인이 보낸 등록이라서 새 비밀번호로 고쳐 보낼 수 있어요)
  const p = v3();
  assert.equal(p.gs.joinSubmit(joinForm({ ...pc, label: 'Android 크롬' })).ok, true);
  for (const pin of wrong) assert.equal(p.gs.joinSubmit(joinForm({ ...pc, label: 'Android 크롬', pin })).ok, true);
});

test('매장 PC 입사 등록의 비밀번호 틀린 횟수는 그 등록이 반려·승인되면 같은 PC로 새로 보낸 등록에 이어지지 않아요(기다리는 등록이 있으면 그대로 세요)', () => {
  const D = '0d0d0d0d0d0d0d0d';
  const pc = { device: D, label: 'Windows 크롬' };
  const eul = { ...pc, name: '을신입', pin: '5821', rrn: '960202-2837461', phone: '01023456789' };
  const wrong = (g, n) => { for (let i = 0; i < n; i++) assert.throws(() => g.gs.joinSubmit(joinForm({ ...pc, name: '갑신입', pin: '7391' })), /처음 정한 비밀번호/); };
  // ① 5번 틀려서 잠김 → 사장님이 반려 → 같은 PC로 새 등록 → 맞는 비밀번호로 [고쳐 보내기]가 돼요
  const g = v3();
  assert.equal(g.gs.joinSubmit(joinForm({ ...pc, name: '갑신입' })).ok, true); // 처음 정한 비밀번호 4826
  wrong(g, 5);
  g.gs.adminJoin('582941', '갑신입', false, { reason: '다시 할게요' });
  assert.equal(g.gs.joinSubmit(joinForm(eul)).ok, true);
  assert.equal(g.gs.joinSubmit(joinForm({ ...eul, account: '111111-22-333333' })).ok, true, '맞는 비밀번호인데 앞 등록의 잠금에 막히지 않아요');
  assert.equal(hrRow(g, '을신입')['계좌번호'], '111111-22-333333');
  // ② 4번 틀린 채 반려 → 새 등록 → 오타 한 번에 '(5/5)'가 붙지 않고, 바로 맞는 비밀번호로 보내면 돼요
  const q = v3();
  q.gs.joinSubmit(joinForm({ ...pc, name: '갑신입' }));
  wrong(q, 4);
  q.gs.adminJoin('582941', '갑신입', false);
  assert.equal(q.gs.joinSubmit(joinForm(eul)).ok, true);
  assert.throws(() => q.gs.joinSubmit(joinForm({ ...eul, pin: '5822' })), (err) => {
    assert.match(err.message, /처음 정한 비밀번호/);
    assert.doesNotMatch(err.message, /\/5\)/, '앞 등록에서 틀린 횟수가 이어지지 않아요');
    return true;
  });
  assert.equal(q.gs.joinSubmit(joinForm(eul)).ok, true);
  // ③ 승인으로 앞 등록이 없어진 뒤에도 같아요
  const a = v3();
  a.gs.joinSubmit(joinForm({ ...pc, name: '갑신입' }));
  wrong(a, 5);
  a.gs.adminJoin('582941', '갑신입', true);
  assert.equal(a.gs.joinSubmit(joinForm(eul)).ok, true);
  assert.equal(a.gs.joinSubmit(joinForm(eul)).ok, true);
  // 기다리는 등록이 그대로면 틀린 횟수도 그대로 세요(같은 PC로 다른 이름을 보내 막혀도 지우지 않아요: 맞혀 보기 막기가 약해지지 않게)
  const k = v3();
  k.gs.joinSubmit(joinForm({ ...pc, name: '갑신입' }));
  wrong(k, 4);
  assert.throws(() => k.gs.joinSubmit(joinForm(eul)), /이 매장 PC로 보낸 입사 등록이 아직 승인을 기다리고/);
  assert.throws(() => k.gs.joinSubmit(joinForm({ ...pc, name: '갑신입', pin: '7391' })), /\(5\/5\)/);
  assert.throws(() => k.gs.joinSubmit(joinForm({ ...pc, name: '갑신입' })), /10분 동안 막혔어요/);
});

test('화면: 매장 PC 입사 등록이 양식을 고쳐도 통과할 수 없는 글로 막히면 쓴 칸(주민번호·계좌 등)을 비워요(폰으로 등록하러 자리를 떠도 다음 사람에게 안 보이게. 고치면 되는 오류는 그대로 둬요)', () => {
  const fs = require('fs');
  const path = require('path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'Index.html'), 'utf8');
  const sub = html.slice(html.indexOf("$('joinForm').addEventListener('submit'"), html.indexOf('function triedDone'));
  const c = sub.slice(sub.indexOf('.catch(function (err)'));
  const i = c.indexOf('onPC()'), k = c.indexOf('joinMsg(err.message');
  assert.ok(i > 0 && i < k, '막힌 글을 띄우기 전에 매장 PC인지 봐요: ' + c.slice(0, 300));
  const block = c.slice(i, k);
  for (const s of ["JOIN.mode === 'join'", "JF.forEach(function (id) { $(id).value = ''; })", "setPhoneRows('')", "$('jCash').checked = false", "$('jCashUntil').value = ''",
    "$('jAgree').checked = false", "$('jAgreeLoc').checked = false", "$('jRrn2').type = 'password'", 'clearErrs()', 'setLater()']) assert.ok(block.includes(s), s + ' 없음: ' + block);
  // 개인정보가 아닌 입사 코드(링크 값)·입사일(오늘)은 [입사 등록]을 처음 열 때처럼 되돌려요(링크 속 코드를 모르는 신입이 다시 물어보지 않게)
  for (const s of ["$('jCode').value = LINK.code || ''", "$('jStart').value = kstDate(0)"]) {
    assert.ok(block.indexOf(s) > block.indexOf('JF.forEach'), s + ' 를 칸을 비운 뒤에 되돌려요: ' + block);
  }
  // PC의 [고쳐 보내기]에는 처음 정한 비밀번호를 그대로 넣으라는 안내가 보여요(다른 번호면 막혀서 칸이 비워져요)
  const oj = html.slice(html.indexOf('function openJoin('), html.indexOf("$('jCash').addEventListener('change'"));
  assert.match(oj, /if \(onPC\(\) && mem\.get\('att:join'\)\) \{[^}]*\$\('jDraft'\)\.hidden = false;[^}]*처음 보낼 때 정한 비밀번호를 그대로 넣어 주세요/);
  const re = new Function('return ' + /&& (\/.+\/)\.test\(err\.message\)/.exec(block)[1])();
  // 서버가 실제로 내는 글로 견줘요
  const D = '0d0d0d0d0d0d0d0d', pc = { device: D, label: 'Windows 크롬' };
  const msg = (g, f) => { try { g.gs.joinSubmit(joinForm(f)); } catch (e) { return e.message; } return assert.fail('막혀야 해요: ' + JSON.stringify(f)); };
  const g = v3();
  g.gs.joinSubmit(joinForm({ ...pc, name: '갑신입' }));
  const q = v3();
  q.gs.joinSubmit(joinForm({ name: '병신입' })); // 같은 이름을 폰으로 먼저 보냈어요
  const many = v3();
  for (let n = 0; n < 20; n++) many.gs.joinSubmit(joinForm({ name: '가신입' + String.fromCharCode(65 + n), device: 'e' + String(n).padStart(15, '0') }));
  const lk = v3();
  lk.gs.joinSubmit(joinForm({ ...pc, name: '무신입' }));
  for (let n = 0; n < 5; n++) msg(lk, { ...pc, name: '무신입', pin: '7391' });
  // 등록폰이 빈 직원이 매장 PC로 출근을 찍어서 그 PC가 직원 폰으로 등록됐어요: 이름·비밀번호를 바꿔도 막혀요
  const dv = v3();
  punch(dv, '김민우', '0123', 'in', NEAR, D, 'Windows 크롬');
  assert.ok(String(dv.gs.findStaff_('김민우').deviceId).includes(D), '매장 PC가 김민우 폰으로 등록됐어요');
  // 입사 코드를 이 PC에서 5번 틀렸거나, 여러 폰으로 10분에 30번 틀렸어요(10분 기다리는 동안 자리를 떠요)
  const jc = v3(), ja = v3();
  jc.gs.adminSetJoinCode('582941', '4821');
  ja.gs.adminSetJoinCode('582941', '4821');
  const codeWrong = [];
  for (let n = 0; n < 5; n++) codeWrong.push(msg(jc, { ...pc, name: '기신입', code: '1111' }));
  for (let n = 0; n < 30; n++) msg(ja, { ...pc, name: '기신입', code: '1111', device: 'f' + String(Math.floor(n / 5)).padStart(15, '0') });
  // [인사] 탭이 없어졌어요(사장님이 [처음 설정]을 다시 해야 해요)
  const nohr = v3();
  nohr.sheet('인사').name = '인사(지움)';
  // 주민번호 열쇠가 없어졌어요([인사]에 암호로 저장된 번호가 있어서 새로 만들지 않아요. 사장님이 시트 메뉴에서 되살려야 해요)
  const nokey = v3();
  nokey.props.delete('hrKey');
  const stuck = [
    msg(g, { ...pc, name: '을신입' }), // 앞사람과 다른 이름
    msg(g, { ...pc, name: '갑신입', pin: '7391' }), // 같은 이름, 처음 정한 비밀번호와 달라요
    msg(q, { ...pc, name: '병신입' }),
    msg(many, { ...pc, name: '정신입' }),
    msg(lk, { ...pc, name: '무신입' }), // 같은 이름, 처음 정한 비밀번호를 5번 틀려서 잠겼어요
    msg(dv, { ...pc, name: '기신입' }), // 이 PC가 근무 중인 직원 폰으로 등록돼 있어요
    msg(jc, { ...pc, name: '기신입', code: '4821' }), // 입사 코드를 이 PC에서 5번 틀려서 10분 잠겼어요
    msg(ja, { ...pc, name: '기신입', code: '4821' }), // 입사 코드를 여러 폰으로 30번 틀려서 10분 잠겼어요
    codeWrong[4], // 다섯 번째로 틀려서 이제 10분 잠겼어요(바른 코드를 넣어도 10분 동안 막혀요)
    msg(v3(), { ...pc, name: '기신입', device: '' }), // 이 브라우저는 기기 번호를 못 남겨요(시크릿 창): 다른 창으로 열어야 해요
    msg(nohr, { ...pc, name: '기신입' }),
    msg(nokey, { ...pc, name: '기신입' }),
  ];
  assert.match(stuck[5], /김민우 님 폰으로 등록돼 있어요/);
  assert.match(stuck[6], /입사 코드를 여러 번 틀려서/);
  assert.match(stuck[7], /입사 코드를 틀린 기록이 많아서/);
  assert.match(stuck[8], /입사 코드가 달라요.*\(5\/5\)/);
  assert.match(stuck[9], /폰 확인이 안 돼요/);
  assert.match(stuck[10], /'인사' 시트가 없어요/);
  assert.match(stuck[11], /^주민번호 열쇠가 없어서 지금은 주민번호를 저장할 수 없어요\. 사장님이 시트 메뉴 .+에서 열쇠를 되살려야 해요\.$/);
  assert.equal(stuck.length, new Set(stuck).size, stuck.join(' / '));
  for (const s of stuck) assert.match(s, re, '양식을 고쳐도 통과할 수 없어서 칸을 비워요');
  const fixable = [
    msg(g, { ...pc, name: '김민우' }), // 이미 명단에 있는 이름: 구분을 붙이면 돼요
    msg(g, { ...pc, name: '정신입', rrn: '950230-1234567' }),
    msg(g, { ...pc, name: '정신입', pin: '1234' }),
    '입사 코드가 달라요. 점장님이나 사장님께 다시 확인해주세요.',
    codeWrong[0], codeWrong[2], codeWrong[3], // 입사 코드 틀림(잠기기 전): 바른 코드를 넣으면 돼요
    msg(jc, { ...pc, name: '기신입', code: '' }),
    msg(g, { ...pc, name: '정신입', agree: false }),
    msg(g, { ...pc, name: '정신입', pin: '12' }),
    msg(g, { ...pc, name: '정신입', phone: '0101234' }),
    msg(g, { ...pc, name: '정신입', phone2: ['0201234'] }),
    msg(g, { ...pc, name: '정신입', cash: true, cashUntil: '' }),
    msg(g, { ...pc, name: '정신입', bank: '', account: '' }),
    msg(g, { ...pc, name: '정신입', store: '없는지점' }),
    msg(g, { ...pc, name: '테스트' }),
  ];
  assert.match(codeWrong[2], /입사 코드가 달라요.*\(3\/5\)/);
  assert.match(codeWrong[3], /입사 코드가 달라요.*\(4\/5\)/);
  for (const s of fixable) assert.doesNotMatch(s, re, '고치면 되는 오류는 다시 다 쓰게 하지 않아요');
  // [시작하기](비밀번호가 없는 직원이 처음 인사 정보 넣기)도 이 PC가 근무 중인 직원 폰으로 등록돼 있으면 어느 이름으로도 막혀요: 그 글이면 쓴 칸을 비워요
  dv.sheet('직원').getRange(ROW.이지은, 3).setValue(''); // 이지은: 비밀번호 없음
  dv.gs.MEMO_ = {};
  const hrMsg = (pin, f) => { try { dv.gs.hrSave('이지은', pin, joinForm({ ...pc, rrn: '950505-2468135', ...f })); } catch (e) { return e.message; } return assert.fail('막혀야 해요: ' + JSON.stringify(f)); };
  const firstStuck = hrMsg('2468', {});
  assert.match(firstStuck, /김민우 님 폰으로 등록돼 있어요/);
  // 막힌 뒤 하는 일(if 문 하나)을 가짜 칸으로 그대로 돌려 봐요
  const stmt = c.slice(c.lastIndexOf('if (', i), k);
  const JF = new Function('return ' + /var JF = (\[[^\]]*\]);/.exec(html)[1])();
  const after = (mode, message, onPC = true) => {
    const el = {}, rows = [];
    const $ = (id) => (el[id] = el[id] || { value: 'x', checked: true, type: 'text' });
    new Function('onPC', 'JOIN', 'err', '$', 'JF', 'setPhoneRows', 'clearErrs', 'setLater', 'LINK', 'kstDate', stmt)(
      () => onPC, { mode }, { message }, $, JF, (t) => rows.push(t), () => {}, () => {}, { code: '4821' }, () => '오늘');
    return { el, rows };
  };
  const fr = after('first', firstStuck);
  for (const id of JF) assert.equal(fr.el[id] && fr.el[id].value, '', id + ' 칸을 비워요([시작하기]. 입사 코드 칸은 없고 입사일은 처음 열 때처럼 빈 칸이에요)');
  assert.deepEqual(fr.rows, ['']);
  assert.deepEqual(['jCash', 'jAgree', 'jAgreeLoc'].map((id) => fr.el[id].checked), [false, false, false]);
  assert.equal(fr.el.jRrn2.type, 'password', '주민번호 뒷자리 칸은 가린 꼴로 돌아가요');
  const jn = after('join', firstStuck); // 입사 등록은 지금처럼: 비운 뒤 입사 코드는 링크 값, 입사일은 오늘
  assert.deepEqual([jn.el.jName.value, jn.el.jRrn1.value, jn.el.jCode.value, jn.el.jStart.value], ['', '', '4821', '오늘']);
  // [시작하기]에서 고치면 되는 오류, PC가 아니면 그대로 둬요(다른 막힘·내 인사 정보는 아래 시험)
  const other = { device: 'e0e0e0e0e0e0e0e0' };
  for (const m of [hrMsg('1234', other), hrMsg('2468', { ...other, emergency: '' }), hrMsg('2468', { ...other, agree: false })]) {
    assert.doesNotMatch(m, /님 폰으로 등록돼 있어요/);
    assert.deepEqual(after('first', m).el, {}, '고치면 되는 오류: ' + m);
  }
  assert.deepEqual(after('first', firstStuck, false).el, {}, '폰에서는 그대로(본인 폰으로 다시 열면 돼요)');
  // 사장님 안내(README)도 코드와 같게: 입사 코드·입사일은 처음 열 때처럼 다시 채워요(직접 친 값은 남지 않아요). PC가 직원 폰으로 등록돼 막히거나 입사 코드가 잠겨도 비워요
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  const line = readme.split('\n').find((l) => l.includes('그 PC 화면에 쓴 칸(주민번호·주소·계좌 등)을 바로 비워서'));
  assert.ok(line, 'README에 막힌 뒤 칸 비우기 설명이 있어요');
  assert.match(line, /처음 열 때처럼/);
  assert.doesNotMatch(line, /입사 코드·입사일은 남겨요/);
  assert.match(line, /직원 폰으로 등록돼/);
  assert.match(line, /입사 코드·직원 코드·비밀번호·주민번호를 여러 번 틀려 10분 동안 막힘\(다섯 번째로 틀린 때부터\)/);
  assert.match(line, /입사 등록·\[시작하기\]·내 인사 정보 모두 같아요/, '[시작하기]·내 인사 정보도 비워요');
  assert.match(line, /내 인사 정보는 비운 뒤 양식을 닫고 처음 화면에 막힌 이유를 보여 줘요/, '내 인사 정보는 빈 양식을 남기지 않아요');
  // 내 인사 정보를 열 때 불러오기부터 막히면(내 폰에서만·잠김 등) 저장은 서버까지 안 가요. 그래도 매장 PC는 쓴 칸을 비우고 닫아요
  assert.match(line, /내 인사 정보를 열 때 저장된 값을 불러오지 못했으면\(내 폰에서만·비밀번호를 여러 번 틀림·인터넷 끊김 등\) \[저장하기\]를 눌러도 저장하지 않아요\. 매장 PC에서는 그때 쓴 칸을 비우고 양식을 닫아 불러오지 못한 이유를 처음 화면에 보여 줘요/);
  for (const s of ['같은 이름의 퇴사 기록', '화면을 연 뒤나 저장하는 사이에 이 이름의 비밀번호가 이미 정해짐', '내 인사 정보는 내 폰에서만', '시크릿 창이라 폰 확인이 안 됨', '직원 코드를 먼저 받아야 함', '주민번호 열쇠가 없어짐(사장님이 되살려야 함)']) assert.ok(line.includes(s), s);
  assert.ok(!line.includes('방금 다른 폰에서'), line);
  assert.match(line, /고쳐 보내면 되는 오류와, 인터넷이 끊기거나 사람이 많아 밀린 것처럼 다시 누르면 되는 실패는 쓴 칸을 그대로 둬요/);
  // 매장 PC 입사 등록을 고쳐 보낼 때 처음 정한 비밀번호가 다르면 한 번만 달라도 비워요(stuck[1]): '비밀번호를 처음 몇 번 틀린 것은 그대로'로 넓게 읽히지 않게
  assert.doesNotMatch(line, /입사 코드·주민번호·비밀번호를 처음 몇 번 틀린/);
  assert.match(line, /입사 코드나 \[시작하기\]의 주민번호, 내 인사 정보의 비밀번호를 처음 몇 번 틀린 것처럼/);
  assert.match(line, /매장 PC 입사 등록을 고쳐 보낼 때 처음 정한 비밀번호가 다르면 한 번만 달라도 비워요/);
  assert.match(line, /입사 등록이면 입사 코드는 안내 주소에 든 값으로/, '다시 채우는 건 입사 등록만이에요');
});

test('화면: 매장 PC [시작하기]·내 인사 정보도 그 자리에서 고쳐도 통과 못 하는 글(10분 잠금·사장님 확인·내 폰이나 다른 창이 있어야 함)로 막히면 쓴 칸을 비워요(고치면 되는 오류·다시 누르면 되는 실패는 그대로)', () => {
  const fs = require('fs');
  const path = require('path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'Index.html'), 'utf8');
  const sub = html.slice(html.indexOf("$('joinForm').addEventListener('submit'"), html.indexOf('function triedDone'));
  const c = sub.slice(sub.indexOf('.catch(function (err)'));
  const i = c.indexOf('onPC()'), k = c.indexOf('joinMsg(err.message');
  const stmt = c.slice(c.lastIndexOf('if (', i), k);
  const JF = new Function('return ' + /var JF = (\[[^\]]*\]);/.exec(html)[1])();
  // 막힌 뒤 하는 일(if 문 하나)을 가짜 칸으로 그대로 돌려 봐요. 칸을 하나도 안 건드리면 null. went: 홈으로 돌아갔는지(pick)·홈에 보인 글(note)
  const after = (mode, message, onPC = true) => {
    const el = {}, rows = [], went = [];
    const $ = (id) => (el[id] = el[id] || { value: 'x', checked: true, type: 'text', placeholder: '950101 (그대로)' });
    new Function('onPC', 'JOIN', 'err', '$', 'JF', 'setPhoneRows', 'clearErrs', 'setLater', 'LINK', 'kstDate', 'pick', 'note', 'S', stmt)(
      () => onPC, { mode }, { message }, $, JF, (t) => rows.push(t), () => {}, () => {}, { code: '4821' }, () => '오늘',
      (n) => went.push(['pick', n]), (t) => went.push(['note', t]), { me: { name: '김민우' } });
    return Object.keys(el).length || went.length ? { el, rows, went } : null;
  };
  const emptied = (mode, message) => {
    const r = after(mode, message);
    assert.ok(r, mode + ': 쓴 칸을 비워야 해요: ' + message);
    // 입사 코드·입사일을 처음 열 때처럼 다시 채우는 건 입사 등록만([시작하기]·내 인사 정보는 빈 칸)
    for (const id of JF) assert.equal(r.el[id].value, mode === 'join' && id === 'jCode' ? '4821' : mode === 'join' && id === 'jStart' ? '오늘' : '', mode + ' ' + id + ': ' + message);
    assert.deepEqual(r.rows, ['']);
    assert.deepEqual(['jCash', 'jAgree', 'jAgreeLoc'].map((id) => r.el[id].checked), [false, false, false]);
    assert.equal(r.el.jRrn2.type, 'password', '주민번호 뒷자리 칸은 가린 꼴로 돌아가요');
    // 내 인사 정보가 불러와 둔 주민번호 앞자리 안내('950101 (그대로)', 곧 생년월일)도 처음 열 때 글로 돌려요
    assert.equal(r.el.jRrn1.placeholder, '앞 6자리', mode + ': 주민번호 앞칸 안내 글도 처음처럼: ' + message);
    // 내 인사 정보는 비운 뒤 양식을 닫고 홈에 막힌 이유를 보여요([뒤로]와 같은 길). 빈 칸으로 다시 저장해 예금주·추가 휴대폰을 덮어쓰지 않게(다시 열면 저장된 값을 새로 불러와요)
    assert.deepEqual(r.went, mode === 'mine' ? [['pick', '김민우'], ['note', message]] : [], mode + ': ' + message);
    assert.equal(after(mode, message, false), null, '폰에서는 그대로(본인 폰으로 다시 열면 돼요): ' + message);
  };
  const D = '0d0d0d0d0d0d0d0d', pc = { device: D, label: 'Windows 크롬' };
  const hr = (g, name, pin, f = {}) => { try { g.gs.hrSave(name, pin, joinForm({ ...pc, ...f })); } catch (e) { return e.message; } return assert.fail('막혀야 해요: ' + name + ' ' + JSON.stringify(f)); };
  const mine = (g) => g.gs.setStaffCell_(ROW.이지은, '등록폰', g.gs.devCell_(PHONE.이지은, 'iPhone 사파리', '11/10 등록'));
  // [시작하기]: 비밀번호가 없는 이지은(사장님이 주민번호를 넣어 뒀어요)이 매장 PC에서 처음 인사 정보를 넣어요
  const first = (setup) => { const g = v3(); g.sheet('직원').getRange(ROW.이지은, 3).setValue(''); if (setup) setup(g); return g; };
  const rw = first();
  const rrnMiss = [1, 2, 3, 4, 5].map(() => hr(rw, '이지은', '2468')); // 주민번호가 사장님이 넣어 둔 것과 달라요
  const sc = first((g) => g.gs.adminSetStaffCode('582941', '7392'));
  const noCode = hr(sc, '이지은', '2468', { scode: '' });
  for (let n = 0; n < 5; n++) assert.match(hr(sc, '이지은', '2468', { scode: '1111' }), /직원 코드를 먼저 넣어주세요/);
  const race = first();
  race.onLock = () => { race.onLock = null; race.sheet('직원').getRange(ROW.이지은, 3).setValue('9753'); }; // 저장하는 사이 다른 폰에서 먼저 이 이름의 비밀번호를 정했어요
  // 하루 종일 켜 둔 매장 PC: 화면을 연 뒤 사장님이 [비번]으로 비밀번호를 정했는데(또는 본인이 폰으로 먼저 [시작하기]를 마침) PC는 [시작하기] 양식을 열었어요
  const pinSet = first((g) => g.sheet('직원').getRange(ROW.이지은, 3).setValue('5791'));
  const pinSus = suspects(pinSet).length;
  const firstStuck = [
    rrnMiss[4], // 다섯 번째로 달라서 이제 10분 잠겼어요(맞게 고쳐도 10분 동안 막혀요)
    hr(rw, '이지은', '2468'), // 그 잠금(사장님께 말씀해 주세요)
    noCode, // 직원 코드(점장님·사장님께 받은 숫자)는 이 양식에 칸이 없어요. 넣으러 가면 양식을 처음부터 다시 열어요
    hr(sc, '이지은', '2468', { scode: '7392' }), // 직원 코드를 여러 번 틀려서 10분 동안 막혔어요
    hr(race, '이지은', '2468'),
    hr(first((g) => g.gs.hrWrite_(g.gs.hrFind_('이지은').row, { state: '퇴사' })), '이지은', '2468'), // 같은 이름의 퇴사 기록: 사장님 확인
    hr(first(), '이지은', '2468', { device: '' }), // 이 브라우저는 기기 번호를 못 남겨요(시크릿 창): 다른 창으로 열어야 해요
    hr(first(mine), '이지은', '2468'), // 사장님이 비밀번호만 지웠고 등록폰은 남았어요: 내 폰에서만(새 폰 승인 요청을 보냈어요)
    hr(first((g) => { punch(g, '김민우', '0123', 'in', NEAR, D, 'Windows 크롬'); mine(g); }), '이지은', '2468'), // 이 PC가 다른 직원 폰이에요: 내 폰에서만
    hr(first((g) => g.sheet('직원').getRange(ROW.이지은, 12).setValue('X')), '이지은', '2468'), // 그사이 퇴사 처리돼서 명단에 없어요
    hr(first((g) => { g.sheet('인사').name = '인사(지움)'; }), '이지은', '2468'), // [인사] 탭이 없어졌어요
    hr(first((g) => g.props.delete('hrKey')), '이지은', '2468'), // 주민번호 열쇠가 없어졌어요: 사장님이 되살려야 해요(맞는지 못 견줘도 본인은 안 막고, 저장할 때 막혀요)
    hr(pinSet, '이지은', '2468', { first: true }), // 화면이 [시작하기]로 보냈는데 그사이 비밀번호가 정해졌어요: 새로 정하려던 번호를 그 비밀번호와 견주지 않아요
  ];
  // 폰확인 '안함' 가게·매장 PC는 [시작하기] 저장이 됐는데 답이 끊겨 다시 눌러도 이 글이에요: 방금 정한 번호일 수 있다고 말하고, 남이 차지한 것처럼 겁주지 않아요
  assert.equal(firstStuck[12], '이 이름은 이미 비밀번호가 정해졌어요. 화면을 새로고침한 뒤 비밀번호로 들어가세요. 방금 [저장하고 시작하기]가 됐다면 그때 정한 번호예요. 모르면 사장님께 물어보세요.');
  for (let n = 0; n < 5; n++) assert.equal(hr(pinSet, '이지은', '2468', { first: true }), firstStuck[12], '틀린 횟수를 세지 않아요((3/5)가 붙거나 10분 잠기지 않아요)');
  assert.equal(suspects(pinSet).length, pinSus, '[의심기록]에 비밀번호 틀림을 남기지 않아요');
  // 옛 화면(f.first를 안 보내요)·[내 인사 정보]는 지금처럼: 사장님이 정한 번호로 저장돼요(잠기지도 않았어요)
  assert.deepEqual(plain(pinSet.gs.hrSave('이지은', '5791', joinForm({ ...pc, rrn: '' }))), { ok: true, first: false });
  pinSet.gs.MEMO_ = {};
  assert.equal(pinSet.gs.findStaff_('이지은').pin, '5791', '비밀번호는 그대로');
  assert.match(sub, /if \(!join\) \{[^}]*f\.first = first;/, '화면은 [시작하기]로 보낼 때 first를 같이 보내요');
  // [시작하기] 저장은 끝났는데 폰 망이 끊겨 답을 못 받아 다시 눌렀어요: 방금 등록된 내 폰이면 원래 길로 저장돼요(막힘 글을 보이지 않아요)
  const redo = first();
  const own = { device: PHONE.이지은, label: 'iPhone 사파리', first: true, rrn: redo.gs.rrnDecrypt_(redo.gs.hrFind_('이지은').enc) };
  assert.deepEqual(plain(redo.gs.hrSave('이지은', '2468', joinForm(own))), { ok: true, first: true });
  redo.gs.MEMO_ = {};
  const redoSus = suspects(redo).length;
  assert.deepEqual(plain(redo.gs.hrSave('이지은', '2468', joinForm(own))), { ok: true, first: false }, '같은 몸으로 다시 보내도 저장돼요');
  // 매장 PC·등록 안 된 폰은 지금처럼 막아요(틀린 횟수·[의심기록] 없이)
  assert.match(hr(redo, '이지은', '1357', { first: true }), /^이 이름은 이미 비밀번호가 정해졌어요/);
  assert.match(hr(redo, '이지은', '1357', { device: 'e1e1e1e1e1e1e1e1', label: 'Galaxy 크롬', first: true }), /^이 이름은 이미 비밀번호가 정해졌어요/);
  assert.equal(suspects(redo).length, redoSus);
  // 내 폰이어도 번호가 다르면 원래 길의 비밀번호 확인이 틀린 횟수를 세요(맞혀 보기 막기는 그대로)
  assert.match(hr(redo, '이지은', '1357', own), /^비밀번호가 틀렸어요/);
  assert.equal(suspects(redo).length, redoSus + 1);
  redo.gs.MEMO_ = {};
  assert.equal(redo.gs.findStaff_('이지은').pin, '2468', '비밀번호는 처음 정한 그대로');
  assert.match(rrnMiss[4], /주민등록번호가 사장님이 넣어 둔 것과 달라요.*\(5\/5\)/);
  assert.match(firstStuck[1], /^여러 번 틀려서 10분 동안 막혔어요/);
  assert.match(firstStuck[2], /직원 코드를 먼저 넣어주세요/);
  assert.match(firstStuck[3], /직원 코드를 여러 번 틀려서 10분 동안 막혔어요/);
  // 새 눈 재확인 A4: 저장하는 사이(잠금 안) 정해진 것도 같은 글이에요. 답이 끊겨 다시 누른 본인에게 남이 차지한 것처럼 읽히지 않게요
  assert.equal(firstStuck[4], firstStuck[12]);
  assert.ok(!html.includes('방금 다른 폰에서') && !fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8').includes('방금 다른 폰에서'), "옛 글 '방금 다른 폰에서'는 어디에도 없어요");
  assert.match(firstStuck[5], /같은 이름의 퇴사 기록이 있어서 사장님이 확인하는 중이에요/);
  assert.match(firstStuck[6], /이 브라우저에서는 폰 확인이 안 돼요/);
  assert.match(firstStuck[7], /^내 인사 정보는 출퇴근을 찍는 내 폰\(등록된 폰\)에서만 볼 수 있어요\. 이 폰을 쓰려면 사장님 승인이/);
  assert.match(firstStuck[8], /^내 인사 정보는 출퇴근을 찍는 내 폰\(등록된 폰\)에서만 볼 수 있어요\.$/);
  assert.match(firstStuck[9], /직원 명단에 없는 이름이에요/);
  assert.match(firstStuck[10], /'인사' 시트가 없어요/);
  assert.match(firstStuck[11], /^주민번호 열쇠가 없어서 지금은 주민번호를 저장할 수 없어요\./);
  // 내 인사 정보(비밀번호가 있는 김민우)를 매장 PC에서 고쳐 저장할 때도 같아요
  const pw = v3();
  const pinMiss = [1, 2, 3, 4, 5].map(() => hr(pw, '김민우', '1111')); // 화면 위 비밀번호가 틀렸어요
  const mo = v3();
  mo.gs.setStaffCell_(ROW.김민우, '등록폰', mo.gs.devCell_(PHONE.김민우, 'iPhone 사파리', '11/10 등록'));
  const mineStuck = [
    pinMiss[4], // 다섯 번째로 틀려서 이제 10분 잠겼어요
    hr(pw, '김민우', '0123'), // 그 잠금
    hr(mo, '김민우', '0123'), // 등록폰이 있어서 내 폰에서만
    hr((() => { const g = v3(); g.gs.hrWrite_(g.gs.hrFind_('김민우').row, { state: '퇴사' }); return g; })(), '김민우', '0123'),
    hr((() => { const g = v3(); g.props.delete('hrKey'); return g; })(), '김민우', '0123'), // 주민번호를 넣어 저장하는데 열쇠가 없어졌어요
  ];
  assert.match(pinMiss[4], /비밀번호가 틀렸어요.*\(5\/5\)/);
  assert.match(mineStuck[1], /비밀번호를 5번 틀려서 잠겼어요/);
  assert.match(mineStuck[2], /^내 인사 정보는 출퇴근을 찍는 내 폰/);
  assert.match(mineStuck[3], /같은 이름의 퇴사 기록이 있어서/);
  assert.match(mineStuck[4], /^주민번호 열쇠가 없어서 지금은 주민번호를 저장할 수 없어요\./);
  for (const m of firstStuck) emptied('first', m);
  for (const m of mineStuck) emptied('mine', m);
  // 그 자리에서 고쳐 다시 보내면 되는 오류는 쓴 칸을 그대로 둬요(다시 다 쓰게 하지 않아요)
  const f0 = () => first();
  const noStart = first((g) => g.gs.hrWrite_(g.gs.hrFind_('이지은').row, { start: '' }));
  const firstFix = [
    rrnMiss[0], rrnMiss[2], rrnMiss[3], // 주민번호가 다름(잠기기 전): 맞게 고치면 돼요
    hr(f0(), '이지은', '12'), hr(f0(), '이지은', '1234'), hr(f0(), '이지은', '2468', { agree: false }),
    hr(f0(), '이지은', '2468', { emergency: '' }), hr(f0(), '이지은', '2468', { rrn: '950230-1234567' }),
    hr(f0(), '이지은', '2468', { phone: '0101234' }), hr(f0(), '이지은', '2468', { addr: '' }),
    hr(f0(), '이지은', '2468', { bank: '', account: '' }), hr(f0(), '이지은', '2468', { cash: true, cashUntil: '' }),
    hr(f0(), '이지은', '2468', { phone2: ['0201234'] }),
    hr(first((g) => g.gs.hrWrite_(g.gs.hrFind_('이지은').row, { enc: '', rrn: '' })), '이지은', '2468', { rrn: '' }), // 주민번호를 안 넣었어요
    hr(noStart, '이지은', '2468', { start: '', rrn: noStart.gs.rrnDecrypt_(noStart.gs.hrFind_('이지은').enc) }), // 입사일을 안 넣었어요(주민번호는 맞게)
    hr(f0(), '이지은', '2468', { start: '2027-06-01' }),
  ];
  assert.match(rrnMiss[3], /\(4\/5\)/);
  const pw2 = v3();
  const mineFix = [
    pinMiss[0], pinMiss[2], pinMiss[3], // 비밀번호 틀림(잠기기 전)
    hr(pw2, '김민우', ''), hr(pw2, '김민우', '0123', { agree: false }), hr(pw2, '김민우', '0123', { addr: '' }),
    hr(pw2, '김민우', '0123', { start: '2027-06-01' }),
  ];
  // 다시 누르면 되는 실패(사람이 많아 잠깐 밀림, 인터넷 끊김, 구글 쪽 시간 넘김)도 그대로 둬요
  const busy = v3();
  busy.setLockBusy(true);
  const retry = [hr(busy, '김민우', '0123'), 'NetworkError: Connection failure due to HTTP 0', 'Lock timeout: another process was holding the lock for too long.', 'Exceeded maximum execution time'];
  assert.match(retry[0], /잠깐 밀렸어요/);
  for (const list of [mineStuck, firstFix, mineFix, retry]) assert.equal(list.length, new Set(list).size, '장면마다 다른 글이에요: ' + list.join(' / '));
  assert.equal(new Set(firstStuck).size, firstStuck.length - 1, '[시작하기] 막힘은 비밀번호가 이미 정해진 두 장면(화면을 연 뒤 · 저장하는 사이)만 같은 글이에요');
  for (const m of [...firstFix, ...retry]) assert.equal(after('first', m), null, '[시작하기] 고치면 되는 오류: ' + m);
  for (const m of [...mineFix, ...retry]) assert.equal(after('mine', m), null, '내 인사 정보 고치면 되는 오류: ' + m);
  for (const m of retry) assert.equal(after('join', m), null, '입사 등록 다시 누르면 되는 실패: ' + m);
  for (const m of [...firstStuck, ...mineStuck]) assert.deepEqual(after('join', m).went, [], '입사 등록은 양식을 그대로 둬요: ' + m);
  // 내 인사 정보를 불러오지 못했으면(인터넷 끊김 등) 빈 양식으로 저장하지 않아요(예금주가 본인 이름으로, 추가 휴대폰이 빈칸으로 바뀌지 않게)
  const g0 = sub.indexOf("if (JOIN.mode === 'mine' && !JOIN.loaded)");
  assert.ok(g0 > 0, '불러오지 못한 내 인사 정보는 저장을 막아요');
  const guard = sub.slice(g0, sub.indexOf('var r1 = ', g0));
  const send = (j, pcOn) => {
    const el = {}, rows = [], went = [], said = [];
    const $ = (id) => (el[id] = el[id] || { value: 'x', type: 'text' });
    const out = new Function('JOIN', 'joinMsg', 'onPC', '$', 'JF', 'setPhoneRows', 'pick', 'note', 'S', guard + '\nreturn \'보냄\';')(
      j, (t, bad) => { said.push([t, bad]); }, () => pcOn, $, JF, (t) => { rows.push(t); }, (n) => { went.push(['pick', n]); }, (t) => { went.push(['note', t]); }, { me: { name: '김민우' } });
    return { out, el, rows, went, said };
  };
  // 폰: 저장하지 않고 [뒤로]를 눌러 다시 열라고 해요(본인 폰이라 쓴 칸은 그대로)
  // 못 불러온 이유(내 폰에서만 · 잠겼어요 · 인터넷)가 있으면 그 이유를 먼저 보이고, 할 일([뒤로] → 다시 열기)은 늘 붙여요(새 눈 재확인 A3: 비밀번호 틀림·인터넷 끊김은 그게 해결책이에요)
  for (const err of ['', 'NetworkError: Connection failure due to HTTP 0', '내 인사 정보는 출퇴근을 찍는 내 폰에서만 볼 수 있어요.']) {
    const r = send({ mode: 'mine', loaded: false, err }, false);
    assert.equal(r.out, undefined);
    assert.deepEqual([r.said, r.el, r.went], [[[(err ? err + ' ' : '저장된 정보를 아직 못 불러왔어요. ') + '[뒤로]를 누르고 다시 열어 주세요.', true]], {}, []], err);
  }
  // 매장 PC: [내 인사 정보]를 열 때 hrGet 이 hrSave 와 같은 글로 먼저 막혀요(그래서 hrSave 까지 안 가요). 그 글을 못 보고 칸을 채워 저장을 눌러도
  // 저장하지 않고 쓴 칸을 비운 뒤 양식을 닫아 불러오지 못한 이유를 처음 화면에 보여요(다음 사람에게 안 보이게. 다시 열면 새로 불러와요)
  const got = (g, pin) => { try { g.gs.hrGet('김민우', pin, D, 'Windows 크롬'); } catch (e) { return e.message; } return assert.fail('막혀야 해요: ' + pin); };
  const gw = v3(), gm = v3();
  const getMiss = [1, 2, 3, 4, 5].map(() => got(gw, '1111'));
  gm.gs.setStaffCell_(ROW.김민우, '등록폰', gm.gs.devCell_(PHONE.김민우, 'iPhone 사파리', '11/10 등록'));
  const loadStuck = [getMiss[4], got(gw, '0123'), got(gm, '0123')];
  assert.deepEqual(loadStuck, mineStuck.slice(0, 3), '불러올 때도 (5/5)·잠겼어요·내 폰에서만');
  for (const err of [...loadStuck, getMiss[0], 'NetworkError: Connection failure due to HTTP 0', '']) {
    const r = send({ mode: 'mine', loaded: false, err }, true);
    assert.equal(r.out, undefined, err);
    for (const id of JF) assert.equal(r.el[id].value, '', id + ' 칸을 비워요: ' + err);
    assert.deepEqual(r.rows, ['']);
    assert.deepEqual(r.went, [['pick', '김민우'], ['note', err || '저장된 정보를 아직 못 불러왔어요. 다시 열어 주세요.']], err);
    assert.deepEqual(r.said, []);
  }
  for (const j of [{ mode: 'mine', loaded: true }, { mode: 'first' }, { mode: 'join' }]) for (const pcOn of [true, false]) assert.equal(send(j, pcOn).out, '보냄', JSON.stringify(j));
  const oj = html.slice(html.indexOf('function openJoin('), html.indexOf("$('jCash').addEventListener('change'"));
  assert.match(oj, /JOIN\.loaded = false; JOIN\.err = '';[\s\S]*call\('hrGet'[\s\S]*JOIN\.loaded = true;\s*\}\)\.catch\(function \(e\) \{ if \(JOIN\.gen !== gen\) return; JOIN\.err = e\.message;/, '열 때 false, 다 불러온 뒤에 true, 못 불러온 이유는 남겨 둬요');
  // 늦게 온 앞 양식의 답(다른 사람 · 다른 양식)은 지금 열린 양식 칸을 채우거나 저장 막기를 풀지 않아요
  assert.match(oj, /var gen = JOIN\.gen = \(JOIN\.gen \|\| 0\) \+ 1;[\s\S]*call\('hrGet'[^\n]*\.then\(function \(h\) \{\s*if \(JOIN\.gen !== gen\) return;/, '열 때마다 번호를 올리고, 답이 오면 번호부터 봐요');
  const jb = html.slice(html.indexOf("$('joinBack').addEventListener"), html.indexOf("$('joinForm').addEventListener('submit'"));
  assert.match(jb, /JOIN\.gen\+\+;/, '[뒤로]로 닫아도 앞 답을 버려요');
  // 화면을 연 뒤 비밀번호가 정해졌거나(사장님 [비번] · 다른 폰 [시작하기]) 사장님이 비웠어요: 이름 목록을 다시 안 받아도 양쪽 다 바로잡아요.
  // 비워졌으면 [시작하기]·'새 비밀번호' 칸으로(그대로 두면 [내 인사 정보]가 '아직 비밀번호가 없어요'로 막혀 새로고침 전까지 맴돌아요)
  const lh = html.slice(html.indexOf('function loadHome('), html.indexOf('function loadToday('));
  const fix = lh.match(/\n\s*(if \(!\(h\.first && S\.pinAt > at\) && \(!!S\.me\.pin === !!h\.first \|\| h\.first && S\.pinFromMem\)\) \{[^\n]*renderPinBox\(\); \})/);
  assert.ok(fix, '정해짐 · 비워짐 양쪽을 봐요');
  const sync = (had, first, o) => {
    const S = { me: { name: '김민우', pin: had }, pinFromMem: !o || o.fromMem !== false, pinAt: o && o.pinAt }, el = { pin: { value: '1234' } }, mem = {}, drew = [];
    new Function('S', 'h', '$', 'mem', 'renderPinBox', 'at', fix[1])(S, { first }, (id) => el[id], { set: (k, v) => { mem[k] = v; } }, () => drew.push(1), 1000);
    return [S.me.pin, el.pin.value, 'att:pin:김민우' in mem ? mem['att:pin:김민우'] : '그대로', S.pinFromMem, drew.length];
  };
  assert.deepEqual(sync(false, undefined), [true, '1234', '그대로', true, 1], '화면을 연 뒤 정해졌어요');
  assert.deepEqual(sync(true, true), [false, '', null, false, 1], '비워졌어요: 옛 비밀번호 칸·기억을 지우고 다시 그려요');
  assert.deepEqual(sync(true, undefined), [true, '1234', '그대로', true, 0]);
  assert.deepEqual(sync(false, true, { fromMem: false }), [false, '1234', '그대로', false, 0], '처음 온 직원이 직접 넣던 새 번호는 그대로');
  // 새 눈 재확인 A1: 방금 이 화면에서 비밀번호를 정했는데([출근] · [저장하고 시작하기]) 그 전에 보낸 늦은 답(first)이 오면 방금 기억한 번호를 지우지 않아요
  assert.deepEqual(sync(true, true, { pinAt: 1001 }), [true, '1234', '그대로', true, 0], '늦은 답은 버려요');
  assert.deepEqual(sync(true, true, { pinAt: 999 }), [false, '', null, false, 1], '정한 뒤에 보낸 답이면 진짜 비워진 거예요');
  // 새 눈 재확인 A2: 이름 목록이 이미 '비밀번호 없음'으로 온 길(다시 열기)에서도 폰에 기억된 옛 번호를 '새 비밀번호' 칸에 남기지 않아요
  assert.deepEqual(sync(false, true), [false, '', null, false, 1], '사장님이 비운 옛 번호가 그대로 다시 비밀번호가 되지 않게');
  // 이 화면에서 비밀번호가 정해진 때를 적어 둬요([출근]으로 정함 · [저장하고 시작하기])
  assert.match(html, /if \(!S\.me\.pin \|\| !S\.me\.agreed\) \{ S\.me\.pin = true; S\.me\.agreed = true; renderPinBox\(\); \}\s*\$\('weakPin'\)\.hidden = !r\.weakPin;\s*S\.today = r\.today;\s*S\.pinAt = S\.loadedAt = Date\.now\(\);/);
  assert.match(html, /var who = S\.me\.name;\s*S\.me\.pin = true; S\.pinAt = Date\.now\(\);/);
});

test('화면: 답이 오기 전에 이름을 바꿔 골랐으면 앞사람 답을 지금 화면에 쓰지 않고, 옛 이름 목록이어도 기억된 번호로 불러와요', () => {
  const fs = require('fs');
  const path = require('path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'Index.html'), 'utf8');
  // 빠르게 열기: 폰에 남은 옛 이름 목록이 '비밀번호 없음'이어도(정한 다음 날) 폰에 기억된 번호는 붙여 보내요. 직접 치던 새 번호(pinFromMem 아님)는 안 보내요
  assert.match(html, /call\('getHome', S\.me\.name, S\.me\.pin \|\| S\.pinFromMem \? pin : ''\)/);
  const sends = (had, fromMem) => new Function('S', 'pin', "return S.me.pin || S.pinFromMem ? pin : '';")({ me: { pin: had }, pinFromMem: fromMem }, '4826');
  assert.deepEqual([sends(true, false), sends(true, true), sends(false, true), sends(false, false)], ['4826', '4826', '4826', '']);
  // 보낸 사람 화면(seat) = [다른 사람]을 누른 횟수 + 지금 이름. 답이 왔을 때 이게 달라졌으면 그 답은 쓰지 않아요(here)
  assert.match(html, /var S = \{[^\n]*\bleft: 0 \};/);
  const sh = /function seat\(\) \{[^\n]*\}\n\s*function here\(f, s\) \{[^\n]*\}/.exec(html);
  assert.ok(sh, 'seat · here');
  const mk = (me) => { const S = { left: 0, me: me }; const o = new Function('S', sh[0] + '\nreturn { seat: seat, here: here };')(S); o.S = S; return o; };
  let o = mk({ name: '칠처음' }), got = [];
  let h = o.here((x) => { got.push(x); return 'ran'; });
  assert.deepEqual([h('답'), got], ['ran', ['답']], '같은 사람 화면이면 그대로 써요');
  o.S.me = { name: '김민우' };
  assert.deepEqual([h('늦은 답'), got], [undefined, ['답']], '이름을 바꿔 골랐으면 버려요');
  o = mk({ name: '칠처음' }); got = [];
  h = o.here((x) => got.push(x));
  o.S.left++; // [다른 사람]을 눌러 이름 목록이 떠 있어요(S.me 는 아직 그대로예요)
  assert.deepEqual([h('늦은 답'), got], [undefined, []], '[다른 사람]을 눌렀으면 다음 이름을 고르기 전에도 버려요');
  o.S.me = { name: '칠처음' };
  assert.deepEqual([h('늦은 답'), got], [undefined, []], '같은 이름을 다시 골라도 떠나기 전에 보낸 답은 버려요(지운 비밀번호가 되살아나지 않게)');
  assert.equal(o.here(() => 'ran')(), 'ran', '다시 고른 뒤에 보낸 것은 써요');
  o = mk(null);
  h = o.here(() => 'ran');
  assert.equal(h(), 'ran', '이름을 고르기 전에도 탈이 없어요');
  o.S.me = { name: '김민우' };
  assert.equal(h(), undefined);
  // 보낸 때의 자리를 넘겨받으면(증빙 사진: 요청 답이 온 뒤에 올려요) 그 자리가 지금 화면일 때만 써요
  o = mk({ name: '김민우' });
  const sentAt = o.seat();
  o.S.left++; o.S.me = { name: '칠처음' };
  assert.equal(o.here(() => 'ran', sentAt)(), undefined, '넘겨받은 자리가 지금 화면이 아니면 버려요(지금 자리로 새로 잡지 않아요)');
  assert.equal(o.here(() => 'ran')(), 'ran');
  o.S.left--; o.S.me = { name: '김민우' };
  assert.equal(o.here(() => 'ran', sentAt)(), 'ran');
  // [다른 사람]: 기억된 번호·이름을 지우고 자리 번호를 올려요. 다른 이름을 고르면 앞사람이 체크한 동의 칸을 풀어요
  const ch = html.slice(html.indexOf("$('change').addEventListener('click'"), html.indexOf("$('btnIn').addEventListener('click'"));
  assert.match(ch, /mem\.set\('att:name', null\);\s*S\.left\+\+;[^\n]*\n\s*show\('pick'\);/);
  assert.match(html, /if \(!S\.me \|\| S\.me\.name !== name\) \$\('agree'\)\.checked = false;[^\n]*\n\s*S\.me = p;/, '앞사람이 체크한 동의를 다음 사람에게 넘기지 않아요');
  const pk = html.slice(html.indexOf('function pick(name)'), html.indexOf('function loadHome()'));
  assert.match(pk, /REQ\.data = null;\s*reqMsg\(''\); \$\('myReqs'\)\.innerHTML = \$\('swaps'\)\.innerHTML = '';[^\n]*\n\s*loadHome\(\);/, '앞사람 요청 목록·대타 구함·요청 칸 글을 새 사람 것이 오기 전에 지워요');
  // 앞사람이 다 불러온 상태(homePartial·pinOk)·불러온 때·잠긴 [출근]·맨 위 안내 글도 넘기지 않아요
  assert.match(pk, /S\.me = p;\s*S\.today = null;\s*S\.homePartial = true; S\.pinOk = false; S\.loadedAt = 0; S\.cut = S\.homeN;[^\n]*\n\s*setBusy\(S\.busy\);\s*note\(''\);/,
    '새 사람 것을 받기 전에는 아직 아무것도 안 불러온 상태예요. 같은 이름으로 다시 열어도([내 인사 정보] → [뒤로]) 그 전에 보낸 온전한 답은 안 그려요(그 사이 찍었을 수 있어요)');
  // 근무표: 앞사람이 저장 안 하고 고른 날·적은 사유(기타)·고르던 종류, 만근 줄·매장·요약·달력·저장 띠·글, 텔레그램 글
  assert.match(pk, /SCH\.data = null;\s*SCH\.picks = \{\}; SCH\.whys = \{\}; SCH\.why = ''; SCH\.mode = '휴무'; SCH\.ekind = '병가';\s*\$\('fullLine'\)\.hidden = \$\('wishInfo'\)\.hidden = \$\('wishSave'\)\.hidden = true;\s*\$\('schedStore'\)\.textContent = \$\('fullLine'\)\.textContent = \$\('schedSum'\)\.innerHTML = \$\('wishInfo'\)\.innerHTML = \$\('cal'\)\.innerHTML = '';\s*schedMsg\(''\); tgMsg\(''\);\s*show\('me'\);/, '앞사람 휴무 사유·고른 날이 다음 사람 근무표에 미리 채워지지 않아요');
  assert.match(html, /var SCH = \{[^\n]*\bmode: '휴무', ekind: '병가', why: '', picks: \{\}, whys: \{\} \};/, '처음 값과 같게 되돌려요');
  // [출근]·[퇴근]: 누른 사람 이름·동의를 잡아 두고 그대로 보내요. 답(성공·실패)과 진행 글은 누른 사람 화면일 때만 써요
  const pu = html.slice(html.indexOf('function punch(type)'), html.indexOf("$('myLinkBtn').addEventListener"));
  assert.match(pu, /setBusy\(true\);\s*var who = S\.me\.name, agree = S\.me\.agreed \|\| \$\('agree'\)\.checked;\s*var mine = here\(function \(\) \{ return 1; \}\);[^\n]*\n\s*var say = function \(a, b\) \{ if \(mine\(\)\) result\('busy', a, b\); \};\s*var gps = function \(a, b\) \{ if \(mine\(\)\) gpsLine\(a, b\); \};/, '누른 사람');
  assert.match(pu, /name: who, pin: pin, type: type,/, '위치를 재는 사이에 이름이 바뀌어도 누른 사람 이름으로 보내요');
  assert.match(pu, /device: deviceId\(\), label: deviceLabel\(\), agree: agree,/, '보낼 때 지금 화면의 동의 칸(다음 사람 것)을 읽지 않아요');
  const mid = pu.slice(pu.indexOf('var getPos ='), pu.indexOf('}).then(function (r) {'));
  assert.ok(mid.length > 1500 && /say\(label \+ ' 기록 중…'\);/.test(mid), '위치를 재고 보내는 구간');
  assert.doesNotMatch(mid, /\bresult\(|\bgpsLine\(/, "그 구간의 진행 글('위치 확인 중…' · '기록 중…' · 위치 줄)은 say · gps 로만 그려요(이름이 바뀌었으면 안 그려요)");
  assert.match(pu, /\}\)\.then\(function \(r\) \{\s*if \(!mine\(\)\) return;\s*mem\.set\('att:pin:' \+ S\.me\.name/, '성공 답');
  assert.match(pu, /\}\)\.catch\(function \(e\) \{\s*if \(!mine\(\)\) return;\s*var msg = String\(e\.message\);/, '실패 답');
  const cl = /\}\)\.then\(function \(\) \{\s*setBusy\(false\);\s*if \(!mine\(\) && S\.me\.name === who\) \{ ([^\n]*) \} \/\/[^\n]*\n\s*if \(S\.today\) renderToday\(\);\s*\}\);\s*\}/.exec(pu);
  assert.ok(cl, '그래도 누름 막기는 풀고 지금 사람의 오늘 기록을 그려요. 같은 이름을 다시 골라 내 찍기 답을 버렸으면, 그 전에 보낸 getHome 답은 찍기 전 것일 수 있어 다시 받아요');
  // Index.html 에서 꺼낸 그 줄을 돌려 봐요: 번호가 확인돼 있으면 다시 받고, 아니면(번호 칸을 다시 건드림) 넣어 둔 찍기 전 시각을 지우고 번호를 넣을 때 다시 불러오게 해요
  const drop = (S) => { let n = 0; new Function('S', 'again', cl[1])(S, () => { n++; }); return [S.cut, !!S.homePartial, n, S.today && [S.today.masked, S.today.tIn, S.today.tOut]]; };
  assert.deepEqual([
    drop({ homeN: 4, pinOk: true, homePartial: false, today: { sIn: '10:00', tIn: '09:58', tOut: '18:00' } }),
    drop({ homeN: 4, pinOk: false, homePartial: false, today: { sIn: '10:00', tIn: '09:58', tOut: '18:00' } }),
    drop({ homeN: 4, pinOk: false, homePartial: false, today: null }),
  ], [[4, false, 1, [undefined, '09:58', '18:00']], [4, true, 0, [true, '', '']], [4, true, 0, null]], '버린 찍기 답 뒤에 찍기 전 퇴근 시각이 지금 기록처럼 남지 않아요');
  assert.match(html, /function again\(\) \{ S\.loadedAt = S\.triedAt = 0; freshen\(\); \}/);
  // [저장하기]·[저장하고 시작하기]: 입사 등록(이름을 고르기 전)은 그대로, 내 정보 저장은 보낸 사람 화면일 때만 답을 써요
  const sv = html.slice(html.indexOf("$('joinForm').addEventListener('submit'"), html.indexOf('function triedDone('));
  const gs = /var by = join \? JOIN\.gen : seat\(\);[^\n]*\n[^\n]*\n\s*var gone = function \(\) \{ return ([^\n]*); \};\n\s*\(join \? call\('joinSubmit', f\) : call\('hrSave', S\.me\.name,[^\n]*\)\)\.then\(function \(r\) \{\s*if \(gone\(\)\) return;\s*\$\('jRrn1'\)\.value = '';/.exec(sv);
  assert.ok(gs, '성공 답');
  assert.match(sv, /\}\)\.catch\(function \(err\) \{\s*if \(gone\(\)\) return;\s*if \(\/님 폰으로 등록돼 있어요\//, '실패 답');
  // 답이 오기 전에 떠났는지: 내 정보 저장은 보낸 사람 화면이 아니면, 입사 등록은 양식을 다시 열었거나 [뒤로] 뒤에 누가 이름을 골라 그 사람 화면이 떠 있으면
  const left = (join, by, st) => !!new Function('join', 'by', 'JOIN', 'seat', '$', 'return ' + gs[1] + ';')(join, by, { gen: st.gen }, () => st.seat, (id) => ({ hidden: !(st.shown || []).includes(id) }));
  assert.deepEqual([
    left(false, '0/칠처음', { seat: '0/칠처음', shown: ['me'] }), // 내 정보 저장: 같은 사람 화면
    left(false, '0/칠처음', { seat: '1/칠처음', shown: ['pick'] }),
    left(false, '0/칠처음', { seat: '1/김민우', shown: ['me'] }),
    left(true, 3, { gen: 3, shown: ['joinCard'] }), // 입사 등록: 보낸 양식 그대로
    left(true, 3, { gen: 5, shown: ['joinCard'] }), // [뒤로] 뒤에 양식을 다시 열었어요(다른 사람이 쓰는 중일 수 있어요)
    left(true, 3, { gen: 4, shown: ['pick'] }), // [뒤로]만: 이름 목록이면 기다리는 화면으로 넘어가요
    left(true, 3, { gen: 4, shown: ['lockCard'] }),
    left(true, 3, { gen: 4, shown: ['waitCard'] }),
    left(true, 3, { gen: 4, shown: ['me'] }), // [뒤로] 뒤에 누가 이름을 골랐어요: 그 사람 화면을 바꾸지 않아요
  ], [false, true, true, false, true, false, false, false, true]);
  assert.match(sv, /\}\)\.then\(function \(\) \{ \$\('jSend'\)\.disabled = false; \}\);/, '그래도 [저장] 단추는 풀어요');
});

test('화면: 사람마다 다른 답을 받는 호출은 모두 보낸 사람 화면일 때만 답을 써요(새 호출을 넣으면 여기서 정해요)', () => {
  const fs = require('fs');
  const path = require('path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'Index.html'), 'utf8');
  const js = html.slice(html.indexOf('<script>'), html.lastIndexOf('</script>'));
  // 답이 오기 전에 [다른 사람]을 누르거나 이름을 바꿔 고르면, 앞사람 답(요청 목록 · 새 비밀번호 · 오류 글)이 다음 사람 화면에 그려져요 → here 로 감싸요
  const PERSON = ['getHome', 'noticeRead', 'getToday', 'lateNote', 'lateNotice', 'offToday', 'getMyMonth', 'getSchedule', 'makeRequest', 'getLeave', 'wishSave',
    'staffTgStart', 'staffTgCheck', 'staffTgTest', 'staffTgOff', 'getRequests', 'changePin'];
  const OTHER = {
    punch: 'punch() 가 mine() 으로 성공 · 실패 · 진행 글을 막아요',
    reqProof: 'sendProof 가 누른 사람 이름·번호로 보내고, 글은 보낸 때의 자리(by)일 때만 써요',
    hrGet: 'JOIN.gen 으로 막아요([뒤로] · 다시 열기)',
    hrSave: '보낸 사람 화면일 때만 써요(gone)',
    joinSubmit: '양식을 다시 열었거나 누가 이름을 골랐으면 안 써요(gone)',
    joinStatus: '누가 이름을 골랐거나 양식을 열었거나 기다리는 화면을 떠났으면 안 써요(gone)',
    getStaffList: '이름 목록(늦게 와도 [다른 사람] 뒤에는 앞사람 화면을 다시 열지 않아요)',
  };
  const seen = {};
  js.split('\n').forEach((line, i) => {
    const re = /(?<![.\w])call\('(\w+)'/g;
    let m;
    while ((m = re.exec(line))) {
      const fn = m[1];
      seen[fn] = (seen[fn] || 0) + 1;
      if (/^\s*call\('makeRequest', body\)\.then\(function \(d\) \{$/.test(line)) { seen.reqForm = (seen.reqForm || 0) + 1; continue; } // 요청 양식: 아래에서 모양을 따로 봐요
      if (PERSON.includes(fn)) assert.ok(line.includes("call('" + fn + "'") && /\)\.then\(here\(/.test(line.slice(m.index)), fn + ': 답을 here 로 감싸요 — ' + line.trim().slice(0, 80));
      else assert.ok(OTHER[fn], fn + ': 새 호출이에요. 사람마다 다른 답이면 .then(here(…)).catch(here(…)) 로 감싸고 PERSON 에, 아니면 이유와 함께 OTHER 에 넣어요 (' + (i + 1) + '째 줄)');
    }
  });
  PERSON.concat(Object.keys(OTHER)).forEach((fn) => assert.ok(seen[fn] >= 1, fn + ': 호출이 없어졌으면 목록에서도 빼요'));
  assert.deepEqual([seen.makeRequest, seen.punch, seen.reqForm], [2, 2, 1]);
  Object.keys(OTHER).forEach((fn) => assert.equal(seen[fn], fn === 'punch' ? 2 : 1, fn + ': 호출 자리가 늘었으면 그 자리도 막았는지 보고 여기 수를 고쳐요'));
  // 이름 목록은 staffList() 로 불러요(위에서 센 것은 그 안의 한 줄). 부르는 자리 4곳: 입사 승인 확인(checkJoin, 떠났으면 버림) · 직원 코드 넣기(잠금 화면이 떠 있을 때만 이름 목록으로) ·
  // 처음 열기 2곳(그 사이 [다른 사람]을 눌렀으면 앞사람 화면을 다시 열지 않음). 자리가 늘면 늦은 답이 남의 화면을 바꾸지 않는지 보고 이 수를 고쳐요
  assert.equal(js.split('staffList(').length - 1, 5, 'staffList( 는 정의 1 + 부르는 자리 4');
  assert.match(js, /staffList\(code\)\.then\(function \(info\) \{[\s\S]{0,700}?renderNames\(\);\n\s*\$\('lockCard'\)\.hidden \|\| show\('pick'\);\n/, '직원 코드 답이 오기 전에 [입사 등록]을 눌러 연 양식을 닫지 않아요');
  // 요청 양식: 같이 고른 증빙 사진은 답이 오기 전에 이름을 바꿔도 보낸 사람 것으로 올려요(조용히 빠지지 않게). 화면에 쓰는 것은 보낸 사람 화면일 때만
  assert.match(js, /var by = seat\(\);\n\s*call\('makeRequest', body\)\.then\(function \(d\) \{\n\s*if \(proofPick && d\.made && d\.made\.length\) sendProof\(d\.made, proofPick, body\.pin, body\.name, by\);[^\n]*\n\s*return d;\n\s*\}\)\.then\(here\(function \(d\) \{\n\s*renderReqs\(d\);\n\s*closeForm\(\);/);
  // 이름을 글자로 안 쓰는 호출은 대타 수락 · 요청 취소 하나뿐이에요
  const loose = js.match(/(?<![.\w])call\((?!')[^\n]{0,40}/g);
  assert.deepEqual(loose.map((x) => x.slice(0, 12)), ['call(fn) {', "call(take ? "]);
  assert.match(js, /call\(take \? 'takeSwap' : 'cancelRequest', S\.me\.name, pin, id, deviceId\(\), sw \? [^\n]* : ''\)\.then\(here\(function \(d\) \{/);
  assert.match(js, /function sendProof\(ids, file, pin, who, by\) \{[^\n]*\n\s*who = who \|\| S\.me\.name; pin = pin \|\| \$\('pin'\)\.value\.trim\(\); by = by \|\| seat\(\);\n\s*here\(reqMsg, by\)\('증빙 사진을 올리는 중…'\);\n\s*return shrinkPhoto\(file\)\.then\(function \(data\) \{\n\s*return call\('reqProof', who, pin, ids, data, deviceId\(\)\);\n\s*\}\)\.then\(here\(function \(d\) \{\n[^\n]*\n[^\n]*\n\s*\}, by\)\)\.catch\(here\(function \(err\) \{[^\n]*\}, by\)\);\n/,
    '증빙 사진: 누른 때의 이름·번호로 보내고(사진을 줄이는 사이 이름이 바뀌어도), 글은 누른 사람 화면일 때만 써요');
  // 오류 답도 같아요: here 로 감싸거나, 아래처럼 따로 막았거나, 이름을 고르기 전 흐름이에요
  const rest = js
    .replace(/\.catch\(here\(/g, '')
    .replace(/\}\)\)\.catch\(function \(\) \{ \/\* 다음에 다시 해요 \*\/ \}\);/, '') // getToday: 아무것도 안 그려요
    .replace(/return call\('punch', b\)\.catch\(function \(err\) \{/, '').replace(/return send\(body\)\.catch\(function \(err\) \{/, '') // punch() 안의 다시 보내기
    .replace(/\}\)\.catch\(function \(e\) \{\s*if \(!mine\(\)\) return;/, '')
    .replace(/\}\)\.catch\(function \(e\) \{ if \(JOIN\.gen !== gen\) return;/, '')
    .replace(/\}\)\.catch\(function \(err\) \{\s*if \(gone\(\)\) return;/, '')
    .replace(/\}\)\.catch\(function \(e\) \{ if \(!gone\(\)\) note\(e\.message\); \}\);/, '') // 입사 등록 확인
    .replace(/\}\)\.catch\(function \(e\) \{ note\(e\.message\); \}\);/, '') // 처음 열기(이름 목록)
    .replace(/\}\)\.catch\(function \(err\) \{ m\.className = 'rmsg bad'; m\.textContent = err\.message; \}\)/, ''); // 직원 코드 넣기
  assert.deepEqual(rest.match(/[^\n]*\.catch\([^\n]*/g) || [], [], '막지 않은 오류 답이 있어요');
  assert.equal((js.match(/\.catch\(here\(/g) || []).length, 19);
  // 오류 답을 .then 의 둘째 인자로 받으면 위 검사를 비켜 가요: here 로 감싼 답 뒤에는 쓰지 않아요
  assert.doesNotMatch(js, /\}\), function\b|here\(\w+\), function\b|here\(\w+, \w+\), function\b|\}, \w+\)\), function\b/);
});

test('화면: 비밀번호 없이 받은 가려진 오늘 기록이 먼저 왔어도, 뒤에 온 온전한 답(출근·퇴근 시각)을 써요', () => {
  const fs = require('fs');
  const path = require('path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'Index.html'), 'utf8');
  // 빠르게 열기: getHome(이름, 번호)을 보낸 바로 뒤에 화면이 getToday(이름, '')도 보내요. 가벼운 그 답(가려짐)이 먼저 오면
  // S.loadedAt 이 getHome 을 보낸 때보다 늦어져, 온전한 답을 '찍는 사이에 온 옛 답'으로 알고 버렸어요(출근 시각이 안 보이고 [출근]이 살아 있음)
  const m = /var at = Date\.now\(\), n = S\.homeN = \(S\.homeN \|\| 0\) \+ 1;\n\s*return call\('getHome', [^\n]*\.then\(here\(function \(h\) \{\n(\s*if \(n < S\.homeGot\) return;)[^\n]*\n(\s*S\.homeGot = n;)\n[^\n]*\n\s*var old = ([^;\n]*);[^\n]*\n\s*var full = ([^\n]*);\n\s*if \(([^\n]*)\) \{\n\s*S\.today = keepTimes\(h\.today\);\n\s*S\.loadedAt = Date\.now\(\);\n\s*renderToday\(\);\n\s*\} else if \(([^\n]*)\) \{\n\s*S\.today = h\.today;/.exec(html);
  assert.ok(m, 'loadHome 의 오늘 기록 받기 줄');
  // Index.html 에서 꺼낸 조건 그대로 돌려 봐요(1000 에, n 번째로 보낸 getHome 답이 왔을 때)
  const does = (S, hToday, n) => new Function('S', 'at', 'n', 'h', 'var old = ' + m[3] + ';\nvar full = ' + m[4] + ";\nif (" + m[5] + ") return '그림';\nelse if (" + m[6] + ") return '넣어 둠';\nreturn '버림';")(S, 1000, n || 9, { today: hToday });
  const whole = { sIn: '10:00', tIn: '09:58' }, old = { sIn: '10:00' }, masked = { sIn: '10:00', masked: true };
  assert.deepEqual([
    does({ busy: false, loadedAt: 900, today: old }, whole), // 보통: 보낸 뒤 달라진 게 없어요
    does({ busy: false, loadedAt: 1000, today: null }, masked),
    does({ busy: false, loadedAt: 1500, today: masked }, whole), // 가려진 답이 먼저 온 뒤의 온전한 답: 써요
    does({ busy: false, loadedAt: 1500, today: masked }, { sIn: '10:00', masked: true }), // 둘 다 가려졌으면 먼저 온 것 그대로
    does({ busy: false, loadedAt: 1500, today: whole }, old), // 보낸 뒤 출근·퇴근을 찍었어요: 찍은 결과가 맞아요
    does({ busy: false, loadedAt: 1500, today: { sIn: '10:00', masked: true, tIn: '09:58' } }, old), // 찍은 뒤 다시 가려진 기록(찍은 시각은 남겨 둠)을 옛 답이 덮지 않아요
    does({ busy: false, loadedAt: 1500, today: { sIn: '10:00', masked: true, tOut: '18:02' } }, old),
    does({ busy: true, loadedAt: 900, today: masked }, whole), // 찍는 중: 가려진 기록뿐이면 온전한 답을 넣어 둬요(찍기가 실패해도 가려진 채로 남지 않게)
    does({ busy: true, loadedAt: 900, today: null }, whole),
    does({ busy: true, loadedAt: 900, today: whole }, old),
    does({ busy: true, loadedAt: 900, today: { sIn: '10:00', masked: true, tIn: '09:58' } }, old),
  ], ['그림', '그림', '그림', '버림', '버림', '버림', '버림', '넣어 둠', '넣어 둠', '버림', '버림']);
  assert.equal(does({ busy: false, loadedAt: 1500, today: null }, whole), '그림', "오늘 기록이 아직 없으면 그려요('불러오는 중…'에 멈추지 않게)");
  // 내 찍기 답을 버렸을 때(누른 뒤 [다른 사람] → 같은 이름): 그때까지 보낸 getHome(cut 번째까지)의 온전한 답은 찍기 전 기록일 수 있어 안 써요
  assert.deepEqual([
    does({ busy: false, loadedAt: 0, today: null, cut: 5 }, whole, 5),
    does({ busy: false, loadedAt: 900, today: masked, cut: 5 }, whole, 4),
    does({ busy: false, loadedAt: 0, today: null, cut: 5 }, { sIn: '10:00', masked: true }, 5), // 가려진 답에는 찍은 시각이 없어서 그대로 써요
    does({ busy: false, loadedAt: 0, today: null, cut: 5 }, whole, 6), // 버린 뒤에 보낸 것은 써요
  ], ['버림', '버림', '그림', '그림']);
  assert.match(html, /S\.homePartial = !h\.requests \|\| old;[^\n]*\n\s*S\.pinOk = !!h\.requests && \$\('pin'\)\.value\.trim\(\) === pin;[^\n]*\n\s*if \(old && S\.pinOk\) again\(\);/, '안 쓴 대신 확인된 번호로 오늘 기록을 다시 받아요(번호가 바뀌었으면 넣을 때 다시 불러와요)');
  // 먼저 보낸 getHome 답이 뒤에 보낸 것의 답보다 늦게 오면 버려요(번호 없이 받은 옛 답이 안내 띠·요청 목록을 다시 접지 않게)
  const seq = (S, n) => new Function('S', 'n', m[1] + m[2] + "return '씀';")(S, n) || '버림';
  const sq = {};
  assert.deepEqual([seq(sq, 1), seq(sq, 3), seq(sq, 2), seq(sq, 3), seq(sq, 4), sq.homeGot], ['씀', '씀', '버림', '씀', '씀', 4]);
  // 먼저 보낸 getHome 이 늦게 '오류'로 끝나도 같아요: 더 뒤에 보낸 답으로 그린 오늘 기록 줄을 오류 글로 덮지 않아요
  const ce = /\}\)\)\.catch\(here\(function \(e\) \{ ([^\n]*) \}\)\);\n\s*\}\n\s*function loadToday\(\)/.exec(html);
  assert.ok(ce, 'loadHome 의 오류 처리 줄');
  const fail = (n, got) => { const el = { textContent: '출근 09:58' }; new Function('n', 'S', '$', 'e', ce[1])(n, { homeGot: got }, () => el, { message: '연결이 끊겼어요' }); return el.textContent; };
  assert.deepEqual([fail(1, undefined), fail(2, 2), fail(3, 2), fail(1, 2)], ['연결이 끊겼어요', '연결이 끊겼어요', '연결이 끊겼어요', '출근 09:58'], '더 뒤에 보낸 답을 이미 받았으면 늦은 오류는 안 써요');
  // 요청 목록을 따로 받는 것(loadReqs)은 번호 칸이 보낸 때 그대로일 때만 해요: 답을 기다리는 사이 치고 있던 번호(두 자리쯤)를 서버에 보내 틀린 번호로 세지 않아요
  const lr = /\} else if \(([^\n]*)\) loadReqs\(\);[^\n]*\n\s*\}\)\)\.catch\(here\(function \(e\) \{ if \(!\(n < S\.homeGot\)\)/.exec(html);
  assert.ok(lr, 'loadHome 끝의 요청 목록 받기 줄(번호 칸이 그대로일 때만)');
  const reqs = (box, pin) => !!new Function('$', 'pin', 'return ' + lr[1] + ';')(() => ({ value: box }), pin);
  assert.deepEqual([reqs('', ''), reqs('12', ''), reqs(' 4826 ', '4826'), reqs('48', '4826')], [true, false, true, false], '치는 중인 번호는 안 보내요(다 넣고 칸을 떠나면 그때 다시 불러와요)');
  // 조용히 다시 받는 getToday 답도 같아요: 보낸 뒤에 찍었거나 더 새 기록을 받았으면 버려요(찍은 뒤 옛 '가려진' 답이 덮고, 그걸 또 옛 getHome 답이 덮지 않게)
  const fr = html.slice(html.indexOf('function freshen()'), html.indexOf("$('pin').addEventListener('input'"));
  const fm = /var at = Date\.now\(\);\n[^\n]*\n\s*call\('getToday', S\.me\.name, S\.pinOk \? \$\('pin'\)\.value\.trim\(\) : ''\)\.then\(here\(function \(t\) \{\n\s*if \(([^\n]*)\) return;[^\n]*\n\s*S\.today = keepTimes\(t\);\n\s*S\.loadedAt = Date\.now\(\);\n\s*renderToday\(\);/.exec(fr);
  assert.ok(fm, 'freshen 의 getToday 답 받기 줄');
  const drops = (S) => !!new Function('S', 'at', 'return ' + fm[1] + ';')(S, 1000);
  assert.deepEqual([drops({ busy: false, loadedAt: 900 }), drops({ busy: false, loadedAt: 1000 }), drops({ busy: false, loadedAt: 0 }), drops({ busy: false, loadedAt: 1500 }), drops({ busy: true, loadedAt: 900 })],
    [false, false, false, true, true], '보낸 뒤에 찍었거나(찍는 중이거나) 더 새 기록을 받았을 때만 버려요');
  // 찍은 결과와 [시작하기] 뒤에 찍힌 출근은 서버가 가리지 않고 줘요(그래서 위 줄이 찍은 결과를 덮지 않아요). 가리는 것은 비밀번호 없는 getToday · getHome 뿐이에요
  const code = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
  assert.equal(code.split('maskToday_(').length - 1, 3, 'maskToday_ 는 정의 · getToday · getHome 세 곳뿐');
  const g = v3();
  g.setKst('2026-11-17 09:58');
  const r = g.gs.punch({ name: '김민우', pin: g.gs.findStaff_('김민우').pin, type: 'in', lat: NEAR.lat, lng: NEAR.lng, acc: NEAR.acc, device: g.gs.findStaff_('김민우').deviceId || NEWPHONE, label: 'Galaxy 크롬', agree: true });
  assert.equal(r.today.masked, undefined);
  assert.ok(r.today.tIn);
  assert.equal(g.gs.getToday('김민우', '').masked, true);
  assert.equal(g.gs.getHome('김민우', '').today.masked, true);
  assert.equal(g.gs.getHome('김민우', g.gs.findStaff_('김민우').pin).today.tIn, r.today.tIn);
});

test('화면: 늦게 온 이름 목록·입사 등록 확인 답이, 그 사이 [다른 사람]을 누르거나 이름을 고른 화면을 바꾸지 않아요', () => {
  const fs = require('fs');
  const path = require('path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'Index.html'), 'utf8');
  const view = (shown) => (id) => ({ hidden: !shown.includes(id) });
  // 빠르게 열기: 옛 이름 목록으로 내 화면을 연 뒤 [다른 사람]을 눌렀으면, 늦게 온 새 목록이 (매장·비밀번호 유무가 달라졌다고) 앞사람 화면을 다시 열지 않아요
  const bt = /if \(early && S\.me\) \{\n[^\n]*\n\s*if \(([^\n]*)\) return \$\('pick'\)\.hidden \|\| show\('pick'\);\n[^\n]*\n\s*var meNow = null;/.exec(html);
  assert.ok(bt, '처음 열기의 [다른 사람] 확인 줄');
  const away = (shown, mode) => !!new Function('$', 'JOIN', 'return ' + bt[1] + ';')(view(shown), { mode: mode });
  assert.deepEqual([away(['me'], 'join'), away(['pick'], 'join'), away(['lockCard'], 'mine'), away(['waitCard'], 'join'), away(['joinCard'], 'join'), away(['joinCard'], 'mine'), away(['joinCard'], 'first')],
    [false, true, true, true, true, false, false], '내 화면·내 인사 정보 양식이 떠 있을 때만 바뀐 내 정보를 맞춰요');
  // 입사 등록 확인(joinStatus): 답이 오기 전에 누가 이름을 골랐거나 양식을 열었거나, 기다리는 화면에서 [처음 화면]을 눌렀으면 그 화면을 바꾸지 않아요
  const cj = html.slice(html.indexOf('function checkJoin(quiet)'), html.indexOf("$('waitCheck').addEventListener"));
  const gm = /var w = !\$\('waitCard'\)\.hidden, gone = function \(\) \{ return ([^\n]*); \};\n\s*return call\('joinStatus', name, deviceId\(\)\)\.then\(function \(r\) \{\n\s*if \(gone\(\)\) return;\n/.exec(cj);
  assert.ok(gm, 'checkJoin 의 떠났는지 확인 줄');
  const gone = (w, shown) => !!new Function('$', 'w', 'return ' + gm[1] + ';')(view(shown), w);
  assert.deepEqual([gone(true, ['waitCard']), gone(true, ['pick']), gone(true, ['me']), gone(true, ['joinCard']), gone(false, []), gone(false, ['pick']), gone(false, ['waitCard']), gone(false, ['me']), gone(false, ['joinCard'])],
    [false, true, true, true, false, false, false, true, true]);
  assert.match(cj, /S\.info = info;\s*renderNames\(\);\s*if \(gone\(\)\) return;\s*pick\(name\);/, '승인됐어도 이름 목록을 다시 받는 사이에 떠났으면 그 사람 화면을 열지 않아요');
  assert.match(cj, /\}\)\.catch\(function \(e\) \{ if \(!gone\(\)\) note\(e\.message\); \}\);/, '늦은 오류 글도요');
  // 사장님이 이름을 바꿔 승인했을 때: 확인을 겹쳐 보내(앱으로 돌아오자마자 [승인됐는지 확인]) 답이 두 번 와도, 방금 새 이름으로 옮긴 비밀번호를 두 번째 답이 지우지 않아요
  const mv = /if \(r\.name && r\.name !== name\) \{\n[^\n]*\n([\s\S]*?)\n\s*if \(r\.state === 'wait'\) mem\.set\('att:join', r\.name\);/.exec(cj);
  assert.ok(mv, '이름이 바뀌어 승인됐을 때 기억된 비밀번호를 옮기는 줄');
  const box = { 'att:pin:옛이름': '4826' };
  const fmem = { get: (k) => (k in box ? box[k] : null), set: (k, v) => { if (v == null) delete box[k]; else box[k] = v; } };
  const move = () => new Function('mem', 'name', 'r', mv[1])(fmem, '옛이름', { name: '새이름' });
  move();
  assert.deepEqual(box, { 'att:pin:새이름': '4826' }, '기억된 비밀번호를 새 이름으로 옮겨요');
  move(); // 겹쳐 보낸 두 번째 답(같은 옛 이름으로 물어본 것)
  assert.deepEqual(box, { 'att:pin:새이름': '4826' }, '두 번째 답이 방금 옮긴 비밀번호를 지우지 않아요');
});

test('입사 승인: [직원]·휴무표(매장 묶음)에 들어가고, 등록한 폰과 비밀번호로 바로 찍혀요', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  g.gs.joinSubmit(joinForm());
  assert.throws(() => g.gs.adminJoin(MGR, '한신입', true), /관리자/);
  const t = g.gs.adminJoin('582941', '한신입', true);
  assert.deepEqual(plain(t.joins), []);
  const p = g.gs.findStaff_('한신입');
  assert.deepEqual([p.store, p.pin, p.deviceId, p.active, p.agreed], ['왕십리', '4826', NEWPHONE, true, true]);
  const h = hrRow(g, '한신입');
  assert.equal(h['상태'], '근무');
  assert.equal(h['가입(임시)'], '', '임시로 둔 비밀번호·폰은 지워요');
  const me = monthRowOf(g, '2026-11', '한신입');
  assert.equal(me.v[1], '왕십리');
  assert.ok(me.r < monthRowOf(g, '2026-11', '이지은').r, '왕십리 묶음 안(가산보다 위)');
  assert.ok(monthRowOf(g, '2026-12', '한신입'), '이미 만든 다음 달 탭에도');
  assert.equal(g.gs.joinStatus('한신입', NEWPHONE).state, 'ok');
  assert.ok(g.gs.getStaffList().staff.some((s) => s.name === '한신입'));
  g.setKst('2026-11-17 09:58');
  const r = g.gs.punch({ name: '한신입', pin: '4826', type: 'in', lat: NEAR.lat, lng: NEAR.lng, acc: NEAR.acc, device: NEWPHONE, label: 'Galaxy 크롬' });
  assert.equal(r.type, 'in', '새 폰 승인 없이 바로');
});

test('입사 반려: 그 등록(주민번호 등)을 지우고, 신입 폰에는 반려 이유를 7일 동안 보여줘요', () => {
  const g = v3({ hr: false });
  g.setKst('2026-11-16 14:00');
  g.gs.joinSubmit(joinForm());
  g.gs.adminJoin('582941', '한신입', false, { reason: '지점을 가산으로 다시 골라주세요' });
  assert.equal(hrRow(g, '한신입'), null);
  assert.ok(!allCells(g).includes('enc1:'), '암호로 바꾼 주민번호도 같이 지워요');
  assert.deepEqual(plain(g.gs.joinStatus('한신입', NEWPHONE)), { state: 'no', reason: '지점을 가산으로 다시 골라주세요' });
  assert.equal(g.gs.joinStatus('한신입', 'eeeeeeeeeeeeeeee').state, '', '다른 폰에서는 안 보여요');
  assert.ok(!JSON.stringify(Object.fromEntries(g.props)).includes('950101'), '반려 기록에 주민번호는 안 남아요');
  assert.throws(() => g.gs.adminJoin('582941', '한신입', true), /승인을 기다리는 입사 등록이 없어요/);
  // 고쳐서 다시 보내면 반려 기록은 지워지고 다시 승인 대기
  g.gs.joinSubmit(joinForm({ store: '가산' }));
  assert.deepEqual(plain(g.gs.joinStatus('한신입', NEWPHONE)), { state: 'wait', store: '가산' });
  g.gs.adminJoin('582941', '한신입', false);
  assert.deepEqual(plain(g.gs.joinStatus('한신입', NEWPHONE)), { state: 'no', reason: '' });
  // 7일이 지나면 지워져요
  g.setKst('2026-11-25 10:00');
  g.gs.checkMissing();
  assert.equal(g.gs.joinStatus('한신입', NEWPHONE).state, '');
});

test('입사 코드: 정해 두면 코드를 아는 사람만 등록을 보낼 수 있어요(5번 틀리면 잠깐 막힘)', () => {
  const g = v3();
  assert.equal(g.gs.getStaffList().joinCode, false);
  assert.throws(() => g.gs.adminSetJoinCode('582941', '12'), /숫자 4~6자리/);
  assert.equal(g.gs.adminSetJoinCode('582941', '4821').info.joinCode, '4821');
  assert.equal(g.gs.getStaffList().joinCode, true);
  assert.ok(!JSON.stringify(plain(g.gs.getStaffList())).includes('4821'), '직원 화면에는 코드 자체를 안 보내요');
  assert.throws(() => g.gs.joinSubmit(joinForm()), /입사 코드를 넣어주세요/);
  assert.throws(() => g.gs.joinSubmit(joinForm({ code: '1111' })), /입사 코드가 달라요/);
  assert.equal(g.gs.joinSubmit(joinForm({ code: '4821' })).ok, true);
  g.gs.adminJoin('582941', '한신입', false);
  for (let i = 0; i < 5; i++) assert.throws(() => g.gs.joinSubmit(joinForm({ code: '0000' })), /입사 코드가 달라요/); // 맞게 넣으면 횟수가 0으로 돌아가서, 다시 5번
  assert.throws(() => g.gs.joinSubmit(joinForm({ code: '4821' })), /여러 번 틀려서 잠깐 막혔어요/);
  // 다른 폰의 신입은 막히지 않아요(잠금은 폰마다)
  assert.equal(g.gs.joinSubmit(joinForm({ code: '4821', name: '두신입', device: 'zzzzzzzzzzzzzzzz' })).ok, true);
  g.gs.adminJoin('582941', '두신입', false);
  g.gs.adminSetJoinCode('582941', '4821'); // 사장님이 다시 정하면 풀려요
  assert.equal(g.gs.joinSubmit(joinForm({ code: '4821' })).ok, true);
  g.gs.adminSetJoinCode('582941', '');
  assert.equal(g.gs.getStaffList().joinCode, false, '비우면 코드 없이');
  assert.throws(() => g.gs.adminSetJoinCode(MGR, '1234'), /관리자/);
});

test('입사 승인하면서 고치기: 지점·입사일·쉬는 요일을 정하고, 등록 보낸 시각을 오늘 출근으로 적을 수 있어요', () => {
  const g = v3();
  g.setKst('2026-11-16 09:50'); // 월요일
  g.gs.joinSubmit(joinForm({ later: true, bank: '', account: '' })); // 계좌는 나중에
  const j = plain(g.gs.adminToday('582941').joins)[0];
  assert.deepEqual([j.addr, j.emergency, j.device, j.noAccount, j.firstIn], ['서울 성동구 왕십리로 1', '010-9999-8888 어머니', 'Galaxy 크롬', true, '09:50']);
  // 사장님이 11:20에 승인: 지점을 가산으로, 쉬는 요일 수·일, 오늘 출근은 등록 보낸 시각으로
  g.setKst('2026-11-16 11:20');
  g.gs.adminJoin('582941', '한신입', true, { store: '가산', off: ['수', '일'], firstIn: true });
  const p = g.gs.findStaff_('한신입');
  assert.equal(p.store, '가산');
  assert.deepEqual(plain(p.week), ['휴무', '', '', '휴무', '', '', ''], '일·수 휴무');
  assert.deepEqual([hrRow(g, '한신입')['지점'], hrRow(g, '한신입')['첫 지점']], ['가산', '가산']);
  const t = g.gs.getToday('한신입', '4826');
  assert.deepEqual([t.tIn, t.sIn], ['09:50', '12:00'], '출근 09:50(등록 보낸 시각), 가산 12:00 출근이라 지각 아님');
  assert.equal(mark(g, '한신입', '2026-11-16'), '');
  const log = g.sheet('출퇴근기록');
  assert.match(log.rowDisplay(log.getLastRow())[13], /입사 등록 보낸 시각으로 출근 기록\(사장님 승인 11:20\)/);
  assert.ok(monthRowOf(g, '2026-11', '한신입').r > monthRowOf(g, '2026-11', '이지은').r - 5, '가산 묶음에 들어가요');
  assert.equal(g.gs.getHome('한신입', '4826').hr, true, '계좌를 아직 안 넣어서 안내가 떠요');
  // 휴무 고르기: 기간(20~25일)이 아니어도 새로 온 사람은 3일 동안 고를 수 있어요
  assert.equal(g.gs.getHome('한신입', '4826').wish.open, true);
  assert.equal(g.gs.getHome('김민우', '0123').wish.open, false, '다른 직원은 그대로');
  g.gs.wishDay('한신입', '4826', '2026-12-08', true);
  assert.equal(mark(g, '한신입', '2026-12-08'), '휴무?');
  g.setKst('2026-11-19 10:00');
  assert.equal(g.gs.getHome('한신입', '4826').wish.open, false, '3일이 지나면 닫혀요');
  // 입사일을 고쳐서 승인, 계좌 없이 보내려면 '나중에'를 골라야 해요
  assert.throws(() => g.gs.joinSubmit(joinForm({ name: '두신입', rrn: '960202-2345678', device: 'ffffffffffffffff', phone: '01077776666', bank: '', account: '' })), /은행과 계좌번호/);
  g.gs.joinSubmit(joinForm({ name: '두신입', rrn: '960202-2345678', device: 'ffffffffffffffff', phone: '01077776666', start: '2026-11-19' }));
  assert.equal(plain(g.gs.adminToday('582941').joins)[0].firstIn, '10:00');
  g.gs.adminJoin('582941', '두신입', true, { start: '2026-11-23' });
  assert.equal(hrRow(g, '두신입')['입사일'], '2026-11-23');
  assert.equal(g.gs.getToday('두신입').tIn, '', 'firstIn을 안 골랐으면 출근을 안 적어요');
  assert.throws(() => g.gs.adminJoin('582941', '없는사람', true, { store: '강남' }), /승인을 기다리는/);
});

test('다시 입사: 예전에 퇴사한 같은 이름이면 [직원] 줄을 다시 살리고 [인사] 한 줄에 이어서 적어요', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  g.gs.joinSubmit(joinForm({ name: '박퇴사', store: '가산', rrn: '880505-2345678' }));
  g.gs.adminJoin('582941', '박퇴사', true);
  const rows = g.gs.staff_().filter((p) => p.name === '박퇴사');
  assert.equal(rows.length, 1, '[직원] 줄이 늘지 않아요');
  assert.deepEqual([rows[0].active, rows[0].store], [true, '가산']);
  const hr = g.gs.hrRows_().filter((x) => x.name === '박퇴사');
  assert.equal(hr.length, 1, '[인사]도 한 줄');
  assert.equal(hr[0].state, '근무');
  assert.equal(hr[0].moves, '왕십리 근무, 2026-11-16 다시 입사(가산)');
  assert.equal(hr[0].rrn, '880505-2******');
});

test('내 인사 정보: 이미 일하는 직원도 한 번 넣어요(비밀번호·동의), 넣으면 안내가 사라지고 고칠 땐 주민번호를 비워도 돼요', () => {
  const g = v3({ hr: false });
  g.setKst('2026-11-16 09:30');
  assert.throws(() => punch(g, '김민우', '0123', 'in'), /인사 정보를 먼저 다 넣어야 출근이 찍혀요/);
  assert.equal(g.gs.getHome('김민우', '0123').hr, true);
  const f = { rrn: '900202-1234567', phone: '010-2222-3333', addr: '서울', bank: '신한', account: '110-123-456789', emergency: '010-9999-8888 어머니', start: '2024-03-02', agree: true, device: PHONE.김민우 };
  assert.throws(() => g.gs.hrSave('김민우', '9999', f), /비밀번호/);
  assert.throws(() => g.gs.hrSave('김민우', '0123', { ...f, agree: false }), /동의/);
  assert.throws(() => g.gs.hrSave('김민우', '0123', { ...f, rrn: '' }), /주민등록번호를 넣어/);
  g.gs.hrSave('김민우', '0123', f);
  assert.equal(g.gs.getHome('김민우', '0123').hr, false);
  assert.throws(() => punch(g, '김민우', '0123', 'in'), /이미 09:30에 출근/); // 다 넣으니 아까 막힌 출근이 처음 누른 시각(09:30)으로 저절로 찍혔어요
  const h = hrRow(g, '김민우');
  assert.deepEqual([h['주민번호'], h['예금주'], h['휴대폰']], ['900202-1******', '김민우', '010-2222-3333']);
  assert.match(h['등록'], /본인 입력/);
  g.gs.hrSave('김민우', '0123', { ...f, rrn: '', phone: '010-4444-5555' });
  assert.equal(hrRow(g, '김민우')['주민번호'], '900202-1******', '비우면 그대로');
  assert.equal(g.gs.hrGet('김민우', '0123', PHONE.김민우).phone, '010-4444-5555');
  assert.equal(g.gs.hrGet('김민우', '0123', PHONE.김민우).rrn, '900202-1******', '본인에게도 가린 번호만');
  assert.equal(g.gs.adminHrRrn('582941', '김민우').rrn, '900202-1234567');
  assert.throws(() => g.gs.adminHrRrn(MGR, '김민우'), /관리자/);
});

// 세 사람이 입사 등록을 보냈고 가운데(나신입)만 승인됐어요. [인사] 줄은 가신입 · 나신입 · 다신입 순서예요
// onRead: 다음에 부르는 일이 [인사]를 읽고 잠금을 얻은 때, 사장님이 위쪽 가신입을 [반려]해서 줄이 하나씩 올라가요
const JOIN3 = { 가신입: ['1111222233330001', '4826'], 나신입: ['1111222233330002', '4827'], 다신입: ['1111222233330003', '4828'] };
function join3(over = {}) {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  Object.keys(JOIN3).forEach((name, i) => g.gs.joinSubmit(joinForm({ name, device: JOIN3[name][0], pin: JOIN3[name][1], rrn: '95010' + (i + 1) + '-1928374', addr: name + ' 주소', ...over })));
  g.gs.adminJoin('582941', '나신입', true);
  const names = () => { const sh = g.sheet('인사'), out = []; for (let r = 2; r <= sh.getLastRow(); r++) out.push(sh.rowDisplay(r)[0]); return out; };
  assert.deepEqual(names().slice(-3), ['가신입', '나신입', '다신입']);
  const onRead = () => {
    g.onLock = () => {
      if (!Object.prototype.hasOwnProperty.call(g.gs.MEMO_, 'hr')) return; // [인사]를 읽기 전의 다른 잠금이에요
      g.onLock = null;
      g.sheet('인사').deleteRow(names().indexOf('가신입') + 2);
    };
  };
  return { g, names, onRead };
}

test('내 인사 정보 저장: 차례(잠금)를 기다리는 사이 위쪽 줄이 지워져도 내 줄에 적어요(아랫사람 줄에 내 주민번호·계좌가 안 들어가요)', () => {
  const { g, names, onRead } = join3();
  const next = hrRow(g, '다신입');
  onRead();
  g.gs.hrSave('나신입', '4827', joinForm({ rrn: '950102-1928374', addr: '이사한 주소', account: '110-98-7654', bank: '신한', device: JOIN3.나신입[0], label: 'Galaxy 크롬' }));
  assert.equal(g.onLock, null, '줄이 하나 올라갔어요');
  assert.deepEqual(names().slice(-2), ['나신입', '다신입'], '새 줄이 늘지도 않아요');
  const me = hrRow(g, '나신입');
  assert.deepEqual([me['주소'], me['계좌번호'], me['은행'], me['주민번호'], me['상태']], ['이사한 주소', '110-98-7654', '신한', '950102-1******', '근무']);
  assert.deepEqual(hrRow(g, '다신입'), next, '아랫사람 줄은 한 칸도 안 바뀌어요');
});

test('입사일보다 먼저 찍은 출근: 차례를 기다리는 사이 위쪽 줄이 지워져도 내 입사일만 당겨요', () => {
  const { g, onRead } = join3({ start: '2026-12-01' });
  const next = hrRow(g, '다신입');
  g.setKst('2026-11-17 09:55');
  onRead();
  g.gs.punch({ name: '나신입', pin: '4827', type: 'in', ...NEAR, device: JOIN3.나신입[0], label: 'Galaxy 크롬', agree: true });
  assert.equal(g.onLock, null, '줄이 하나 올라갔어요');
  assert.equal(hrRow(g, '나신입')['입사일'], '2026-11-17');
  assert.deepEqual(hrRow(g, '다신입'), next, '아랫사람 입사일은 그대로예요');
});

test('인사 카드: 목록은 지점 순서(퇴사는 아래), 사장님이 입사일·연락처·비고를 고치고 주민번호는 13자리를 넣을 때만 바꿔요', () => {
  const g = v3({ hr: false });
  g.setKst('2026-11-16 15:00');
  const list = g.gs.adminHrList('582941');
  assert.deepEqual(plain(list.list.map((x) => x.name)), ['김민우', '박점장', '이지은', '최유나', '박퇴사']);
  // 점장: 자기 매장(왕십리)에서 근무 중인 직원의 이름·휴대폰만 봐요(주민번호·계좌·입사일·퇴사자는 사장님만)
  g.gs.adminHrSave('582941', '김민우', { phone: '010-7777-8888', account: '110-123-456789', bank: '신한' });
  const ml = plain(g.gs.adminHrList(MGR));
  assert.equal(ml.mgr, true);
  assert.deepEqual(ml.list, [{ name: '김민우', store: '왕십리', state: '근무', phone: '010-7777-8888', phone2: '' }, { name: '박점장', store: '왕십리', state: '근무', phone: '', phone2: '' }]);
  assert.throws(() => g.gs.adminHrGet(MGR, '김민우'), /관리자/, '인사 카드는 사장님만');
  assert.throws(() => g.gs.adminHrRrn(MGR, '김민우'), /관리자/);
  const c = g.gs.adminHrSave('582941', '이지은', { start: '2025.3.2', phone: '01055556666', addr: '서울 금천구', bank: '우리', account: '1002-123-456789', memo: '보건증 2027-01 만료' });
  assert.deepEqual([c.start, c.phone, c.memo, c.hasRrn], ['2025-03-02', '010-5555-6666', '보건증 2027-01 만료', false]);
  assert.match(c.reg, /2026-11-16 사장님 고침/);
  assert.throws(() => g.gs.adminHrSave('582941', '이지은', { phone: '1234' }), /휴대폰/);
  assert.throws(() => g.gs.adminHrSave('582941', '이지은', { rrn: '123' }), /주민등록번호/);
  const c2 = g.gs.adminHrSave('582941', '이지은', { ...c, rrn: '970707-2123456' });
  assert.deepEqual([c2.rrn, c2.birth, c2.hasRrn], ['970707-2******', '97년생', true]);
  const c3 = g.gs.adminHrSave('582941', '이지은', { ...c2 }); // 가린 번호 그대로 보내면 안 바뀌어요
  assert.equal(g.gs.adminHrRrn('582941', '이지은').rrn, '970707-2123456');
  assert.equal(c3.memo, '보건증 2027-01 만료');
});

test('인사 카드 저장: 안 온 칸은 그대로예요 — 카드를 열어 둔 사이 직원이 바꾼 계좌·휴대폰·주소가 예전 값으로 안 돌아가요', () => {
  const g = v3();
  g.setKst('2026-11-16 15:00');
  const seen = g.gs.adminHrGet('582941', '김민우'); // 사장님이 카드를 열어 뒀어요
  g.gs.hrSave('김민우', '0123', { rrn: '', phone: '010-4444-5555', addr: '서울 새집', bank: '신한', account: '110-98-7654', holder: '김가족', emergency: '010-9999-1111 누나', start: '', agree: true, device: PHONE.김민우 });
  const now = plain(g.gs.adminHrGet('582941', '김민우'));
  assert.notEqual(now.account, seen.account);
  const c = plain(g.gs.adminHrSave('582941', '김민우', { memo: '보건증' })); // 비고만 고쳤어요
  assert.deepEqual({ ...c, reg: '' }, { ...now, memo: '보건증', reg: '' }, '비고만 바뀌어요');
  assert.deepEqual([c.bank, c.account, c.holder, c.phone, c.addr, c.start], ['신한', '110-98-7654', '김가족', '010-4444-5555', '서울 새집', '2020-01-01']);
  // 추가 휴대폰만 보내면 대표 번호(안 보낸 칸)와 겹치는 것은 지금 있는 대표 번호로 봐요
  assert.equal(g.gs.adminHrSave('582941', '김민우', { phone2: '010-4444-5555 개인, 010-7777-8888' }).phone2, '010-7777-8888');
  // 추가에 있던 번호를 대표로 올리면(화면은 대표 칸만 보내요) 추가에서는 빠져요
  const p1 = g.gs.adminHrSave('582941', '김민우', { phone: '010-7777-8888' });
  assert.deepEqual([p1.phone, p1.phone2], ['010-7777-8888', '']);
  // 빈 글을 보낸 칸은 지금처럼 지워요
  const e = g.gs.adminHrSave('582941', '김민우', { addr: '', memo: '', start: '', phone: '' });
  assert.deepEqual([e.addr, e.memo, e.start, e.phone, e.bank, e.emergency], ['', '', '', '', '신한', '010-9999-1111 누나']);
  // 현금(다섯 칸을 같이 보내요): 그 뒤에 비고만 고쳐도 현금과 기한이 그대로, 풀면 기한이 지워져요
  g.gs.adminHrSave('582941', '김민우', { bank: '', cash: true, cashUntil: '2026-12-31', account: '', holder: '' });
  const m = g.gs.adminHrSave('582941', '김민우', { memo: '통장 만드는 중' });
  assert.deepEqual([m.bank, m.cash, m.cashUntil], ['현금', true, '2026-12-31']);
  assert.equal(g.gs.adminHrSave('582941', '김민우', { cash: false }).bank, '', '현금을 풀면 은행 칸에 현금이 안 남아요');
  const u = g.gs.adminHrSave('582941', '김민우', { bank: '우리', cash: false, cashUntil: '2026-12-31', account: '1002-11-2222', holder: '' });
  assert.deepEqual([u.bank, u.cash, u.cashUntil, u.account], ['우리', false, '', '1002-11-2222']);
});

test('인사 카드 저장: 빈 카드를 열어 둔 사이 직원이 처음 다 넣었으면, 입사 서류만 체크해 저장해도 출근이 안 막혀요', () => {
  const g = v3({ hr: false });
  g.setKst('2026-11-16 09:30');
  const state = () => { g.gs.MEMO_ = {}; return g.gs.hrStatus_(g.gs.findStaff_('김민우')).state; };
  assert.equal(g.gs.adminHrGet('582941', '김민우').account, '');
  assert.equal(state(), 'need');
  g.gs.hrSave('김민우', '0123', { rrn: '900202-1234567', phone: '010-2222-3333', addr: '서울', bank: '신한', account: '110-98-7654', emergency: '010-9999-8888 어머니', start: '2024-03-02', agree: true, device: PHONE.김민우 });
  assert.equal(state(), 'ok');
  const c = g.gs.adminHrSave('582941', '김민우', { docs: ['근로계약서'] });
  assert.deepEqual(plain(c.docs.done), ['근로계약서']);
  assert.equal(state(), 'ok', '직원이 넣은 칸을 지우지 않아요');
});

test('지점 이동: [직원] 매장·[인사] 이동 기록이 바뀌고, 휴무표 줄이 기록째 새 지점 묶음으로 옮겨가요', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  g.gs.setMark_('2026-11-10', '김민우', () => '휴무');
  const c = g.gs.adminMove('582941', '김민우', '가산', '2026-11-16');
  assert.equal(c.store, '가산');
  assert.equal(c.moves, '2026-11-16 왕십리→가산');
  assert.equal(c.first, '왕십리');
  assert.equal(g.gs.findStaff_('김민우').store, '가산');
  for (const ym of ['2026-11', '2026-12']) {
    const me = monthRowOf(g, ym, '김민우');
    assert.equal(me.v[1], '가산');
    assert.ok(me.r > monthRowOf(g, ym, '이지은').r && me.r > monthRowOf(g, ym, '최유나').r, ym + ' 가산 묶음 끝으로');
    assert.ok(me.r > monthRowOf(g, ym, '박점장').r);
  }
  const me = monthRowOf(g, '2026-11', '김민우');
  assert.equal(g.gs.dayMark_('김민우', '2026-11-10'), '휴무', '그달 기록은 그대로');
  assert.match(g.sheet('26.11').notes[me.r + ',2'], /2026-11-16 왕십리→가산/);
  assert.match(String(g.sheet('26.11').cells.get(me.r + ',4')), new RegExp('K' + me.r + ':AO' + me.r), '휴무 수식이 자기 줄을 봐요');
  assert.throws(() => g.gs.adminMove('582941', '김민우', '가산'), /이미 가산/);
  assert.throws(() => g.gs.adminMove('582941', '이지은', '왕십리', '2027-06-01'), /석 달 안/);
  assert.throws(() => g.gs.adminMove(MGR, '이지은', '왕십리'), /관리자/);
});

test('퇴사 처리: 앱 명단에서 빠지고 [인사]에 상태·퇴사일이 남아요', () => {
  const g = v3();
  const c = g.gs.adminRetire('582941', '최유나', '2026-11-15', '자진 퇴사');
  assert.deepEqual([c.state, c.end], ['퇴사', '2026-11-15']);
  assert.ok(!g.gs.getStaffList().staff.some((s) => s.name === '최유나'));
  assert.equal(g.gs.findStaff_('최유나').active, false);
  assert.throws(() => g.gs.adminRetire('582941', '최유나'), /이미 퇴사/);
});

test('시트에서 고쳐도 맞춰요: [직원] 매장, [인사] 지점·상태, [인사]에 적은 주민번호는 저절로 가려요', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  const st = g.sheet('직원'), hs = g.sheet('인사');
  st.getRange(ROW.이지은, colOf(st, '매장')).setValue('왕십리');
  g.gs.onEdit({ range: st.getRange(ROW.이지은, colOf(st, '매장')) });
  assert.equal(hrRow(g, '이지은')['이동 기록'], '2026-11-16 가산→왕십리');
  assert.equal(monthRowOf(g, '2026-11', '이지은').v[1], '가산', '휴무표 줄 옮기기는 무거워서 바로 안 하고');
  g.gs.checkMissing(); // 10분마다 도는 검사가 옮겨요
  assert.equal(monthRowOf(g, '2026-11', '이지은').v[1], '왕십리');
  assert.match(g.sheet('26.11').notes[monthRowOf(g, '2026-11', '이지은').r + ',2'], /가산→왕십리/, '매장 칸 메모에 이동 기록');
  const r = g.gs.hrFind_('최유나').row;
  hs.getRange(r, colOf(hs, '지점')).setValue('왕십리');
  g.gs.onEdit({ range: hs.getRange(r, colOf(hs, '지점')) });
  assert.equal(g.gs.findStaff_('최유나').store, '왕십리');
  assert.equal(hrRow(g, '최유나')['이동 기록'], '2026-11-16 가산→왕십리');
  hs.getRange(r, colOf(hs, '상태')).setValue('퇴사');
  g.gs.onEdit({ range: hs.getRange(r, colOf(hs, '상태')) });
  assert.equal(g.gs.findStaff_('최유나').active, false);
  assert.equal(hrRow(g, '최유나')['퇴사일'], '2026-11-16');
  const r2 = g.gs.hrFind_('김민우').row;
  hs.getRange(r2, colOf(hs, '주민번호')).setValue('9001011234567');
  g.gs.onEdit({ range: hs.getRange(r2, colOf(hs, '주민번호')) });
  assert.equal(hrRow(g, '김민우')['주민번호'], '900101-1******');
  assert.equal(g.gs.adminHrRrn('582941', '김민우').rrn, '900101-1234567');
  assert.ok(!allCells(g).includes('9001011234567'));
  // 새 직원을 [직원] 탭에 적으면 [인사]에도 줄이 생겨요
  st.getRange(7, 1, 1, 2).setValues([['오신규', '가산']]);
  g.gs.onEdit({ range: st.getRange(7, 1, 1, 2) });
  assert.equal(hrRow(g, '오신규')['지점'], '가산');
});

test('연락처 저장: "한신입 950101"(이름 생년월일 6자리) 연락처 파일 주소(10분), 아이폰은 바로 열고 안드로이드는 파일로 받아요', () => {
  const g = v3({ hr: false });
  g.gs.joinSubmit(joinForm());
  g.gs.adminJoin('582941', '한신입', true);
  const r = g.gs.adminContact('582941', ['한신입']);
  assert.match(r.url, /^https:\/\/script\.google\.com\/macros\/s\/TEST\/exec\?vcf=[0-9a-f-]{36}$/);
  assert.deepEqual(plain(r.names), ['한신입 950101']);
  const token = r.url.split('vcf=')[1];
  const out = g.gs.doGet({ parameter: { vcf: token } });
  assert.equal(out.mime, 'VCARD');
  assert.equal(out.file, '', '아이폰: 바로 연락처 화면');
  assert.equal(out.text, 'BEGIN:VCARD\r\nVERSION:3.0\r\nN:;한신입 950101;;;\r\nFN:한신입 950101\r\nORG:왕십리\r\nTEL;TYPE=CELL:010-1234-5678\r\nEND:VCARD\r\n');
  assert.equal(g.gs.doGet({ parameter: { vcf: token, dl: '1' } }).file, 'contact.vcf', '안드로이드: 파일로');
  assert.match(g.gs.doGet({ parameter: { vcf: 'nope' } }).text, /만료/);
  // 점장: 자기 매장 직원 연락처만(생년은 안 붙여요), 다른 매장 직원은 안 돼요
  const mc = g.gs.adminContact(MGR, ['한신입']);
  assert.deepEqual(plain(mc.names), ['한신입']);
  assert.throws(() => g.gs.adminContact(MGR, ['이지은']), /휴대폰 번호가 아직 없어요/, '다른 매장(가산) 직원은 점장이 못 받아요');
  assert.throws(() => g.gs.adminContact('582941', ['김민우']), /휴대폰 번호가 아직 없어요/);
  g.gs.adminHrSave('582941', '김민우', { phone: '010-7777-8888' });
  const all = g.gs.adminContact('582941');
  assert.deepEqual(plain(all.names), ['김민우', '한신입 950101'], '모두: 휴대폰 있는 근무 중 직원(주민번호 없으면 이름만)');
});

/* ───── 월차 자동 계산: 만근이면 다음 달 1개, 결근만 만근을 깨요(무급 승인은 괜찮음), 1월 이월 없음 ───── */

// 예전 모양(만근 칸 없음) 휴무표 탭을 직접 만들어요. out=true면 더 예전 모양(J열 '아웃', K열부터 1일)
const oldMonth = (g, ym, out, marks = {}) => {
  const sh = g.sheet(g.gs.monthName_(ym));
  sh.clear();
  const m = Number(ym.slice(5)), n = new Date(Date.UTC(Number(ym.slice(0, 4)), m, 0)).getUTCDate();
  const d1 = out ? 10 : 9; // 0부터
  const head = ['No', '매장', '이름', '휴무', '월차', '이월', '부여', '잔여', '지각'].concat(out ? ['아웃'] : []);
  for (let d = 1; d <= 31; d++) head.push(d <= n ? m + '/' + d : '');
  head.push('메모');
  const W = head.length;
  if (sh.getMaxColumns() < W) sh.insertColumnsAfter(sh.getMaxColumns(), W - sh.getMaxColumns());
  sh.getRange(1, 1, 1, W).setValues([head]);
  const a = g.gs.colA1_(d1 + 1), b = g.gs.colA1_(d1 + 31);
  [['김민우', '왕십리'], ['이지은', '가산']].forEach(([name, store], i) => {
    const r = 3 + i, days = `${a}${r}:${b}${r}`;
    const row = ['=ROW()-2', store, name, `=COUNTIF(${days},"*휴무*")`, `=COUNTIF(${days},"*월차*")`, 0, 1, `=F${r}+G${r}-E${r}`,
      `=SUMPRODUCT(--ISNUMBER(SEARCH(":",${days})))`].concat(out ? ['=1+1'] : []);
    for (let d = 1; d <= 31; d++) row.push((marks[name] || {})[d] || '');
    row.push('');
    sh.getRange(r, 1, 1, W).setNumberFormat('@');
    sh.getRange(r, 1, 1, W).setValues([row]);
  });
  g.props.delete('linked:' + ym); // 예전 버전이 만든 탭(이월 0·부여 1이 숫자로 적혀 있음)처럼
  g.gs.GRID_ = {};
  return sh;
};

test('월차: 예전 휴무표 탭에 만근 칸을 끼워 넣어요(기록·수식은 한 칸씩 옮겨지고, 다음 달 부여는 전달 만근으로)', () => {
  const g = v3();
  const nov = oldMonth(g, '2026-11', false, { 김민우: { 5: '결근?' }, 이지은: { 3: '무급' } });
  const dec = oldMonth(g, '2026-12', false);
  g.gs.setup();
  const h = nov.rowDisplay(1);
  assert.deepEqual([h[8], h[9], h[10]], ['지각', '만근', '11/1'], '지각 다음, 첫 날짜 앞에');
  assert.equal(mark(g, '김민우', '2026-11-05'), '결근?', '기록은 날짜 칸과 같이 옮겨가요');
  assert.equal(mark(g, '이지은', '2026-11-03'), '무급');
  assert.equal(nov.getRange(3, 4).getValue(), '=COUNTIF(K3:AO3,"*휴무*")', '날짜 칸을 보는 수식도 한 칸씩');
  assert.ok(String(nov.getRange(3, 10).getValue()).includes('REGEXMATCH(K3:AO3&"","결근|무단")'), '만근 수식');
  assert.equal(nov.getRange(3, 7).getValue(), 1, '11월 부여는 그대로(10월 탭이 없어서 만근을 몰라요)');
  assert.match(String(dec.getRange(3, 7).getValue()), /MATCH\("만근",'26.11'!\$1:\$1,0\)/, '12월 부여 = 11월 만근이면 1');
  assert.equal(dec.rowDisplay(2)[6], '전달 만근');
  assert.equal(dec.getRange(3, 6).getValue(), "=IFERROR(VLOOKUP($C3,'26.11'!$C:$H,6,FALSE),0)", '12월 이월: 앱이 넣었던 0은 11월 탭과 이어지는 수식으로');
  assert.equal(nov.getRange(3, 6).getValue(), 0, '11월 이월은 그대로(10월 탭이 없어요)');
  const pj = monthRowOf(g, '2026-11', '박점장');
  assert.ok(pj && String(pj.v[9]).startsWith('=IF(SUMPRODUCT(--REGEXMATCH('), '그 뒤에 넣은 직원 줄도 만근 수식');
  g.gs.setup();
  assert.equal(nov.rowDisplay(1).filter((x) => x === '만근').length, 1, '다시 실행해도 한 번만');
});

test('월차: 더 예전 탭(J열 아웃)이면 아웃은 그대로 두고 그 뒤(첫 날짜 앞)에 만근 칸', () => {
  const g = v3();
  const nov = oldMonth(g, '2026-11', true, { 김민우: { 18: '월차' } });
  g.gs.ensureMonth_('2026-11');
  const h = nov.rowDisplay(1);
  assert.deepEqual([h[9], h[10], h[11]], ['아웃', '만근', '11/1']);
  assert.equal(nov.getRange(3, 10).getValue(), '=1+1', '아웃 칸은 안 건드려요');
  assert.ok(String(nov.getRange(3, 11).getValue()).includes('REGEXMATCH(L3:AP3&"","결근|무단")'));
  assert.equal(mark(g, '김민우', '2026-11-18'), '월차');
  const pj = monthRowOf(g, '2026-11', '박점장');
  assert.equal(pj.v[9], '', '새 줄도 아웃 칸은 비우고');
  assert.ok(String(pj.v[10]).startsWith('=IF(SUMPRODUCT(--REGEXMATCH(L'), '만근 칸에 수식');
});

test('월차: 직원 근무표에 이 달 만근(다음 달 월차 1개) 또는 못 한 이유가 보여요', () => {
  const g = v3();
  g.setKst('2026-11-18 10:00');
  const nov = g.sheet('26.11');
  const r = monthRowOf(g, '2026-11', '김민우').r;
  // 시트가 계산한 값처럼 넣어 봐요
  nov.getRange(r, 7, 1, 2).setValues([[1, 0]]);
  nov.getRange(r, 10).setValue('아님: 11/5 결근?');
  let sd = g.gs.getSchedule('김민우', '0123', '2026-11');
  assert.deepEqual([sd.sum.full, sd.sum.grant, sd.sum.monthlyLeft], ['아님: 11/5 결근?', 1, 0]);
  nov.getRange(r, 10).setValue('만근 예정');
  sd = g.gs.getSchedule('김민우', '0123', '2026-11');
  assert.equal(sd.sum.full, '만근 예정');
  // 사장님 1년 보기·[직원 1년] 탭: 달마다 만근·부여
  nov.getRange(r, 10).setValue('만근');
  const y = g.gs.adminYear('582941', '김민우', '2026');
  assert.deepEqual([y.months[10].full, y.months[10].grant, y.total.fullMonths, y.total.full], ['만근', 1, 1, '만근 1달']);
  const yt = g.sheet('직원 1년');
  yt.getRange(3, 2).setValue('김민우');
  yt.getRange(3, 4).setValue('2026');
  g.gs.onEdit({ range: yt.getRange(3, 2) });
  const head = sheetRows(yt).find((x) => x[0] === '월' && x[1] === '근무일');
  const novRow = sheetRows(yt).find((x) => x[0] === '11월' && x.length > 16 && x[16] !== undefined);
  assert.equal(head[8], '월차 부여');
  assert.equal(head[16], '만근(아니면 이유)');
  assert.deepEqual([novRow[8], novRow[16]], ['1', '만근']);
});

test('무급: 결근한 날(지난 14일 안)을 무급으로 바꿔 달라고 하면, 승인 때 결근?이 무급으로 바뀌어요', () => {
  const g = v3();
  g.setKst('2026-11-18 10:00');
  g.gs.setMark_('2026-11-16', '이지은', () => '결근?');
  req(g, '이지은', '5678', 'off', { offType: '무급', date: '2026-11-16', reason: '아파서 못 나옴', to: 'admin' });
  const t = g.gs.adminToday('582941');
  const q = t.requests.find((x) => x.kind === '무급');
  assert.ok(q, '무급 요청이 사장님 화면에');
  g.gs.adminRequest('582941', q.id, true);
  assert.equal(mark(g, '이지은', '2026-11-16'), '무급', '결근? → 무급(만근이 안 깨져요)');
  assert.throws(() => req(g, '이지은', '5678', 'off', { offType: '무급', date: '2026-11-02', reason: '아파서' }), /14일 전부터/);
  assert.throws(() => req(g, '이지은', '5678', 'off', { offType: '휴무', date: '2026-11-17', reason: '쉬고 싶어요' }), /'결근'으로 적힌 날만/, '결근으로 안 적힌 지난 날은 못 골라요');
  assert.throws(() => req(g, '이지은', '5678', 'off', { offType: '반차', date: '2026-11-17', reason: '반차' }), /지난 날짜는 고를 수 없어요/);
});

test('월차 요청: 사장님 화면에 그달 남은 월차를 같이 보여줘요(없으면 경고)', () => {
  const g = v3();
  g.setKst('2026-11-18 10:00');
  const nov = g.sheet('26.11');
  const r = monthRowOf(g, '2026-11', '이지은').r;
  nov.getRange(r, 8).setValue(0); // 시트가 계산한 잔여처럼
  req(g, '이지은', '5678', 'off', { offType: '월차', date: '2026-11-24', reason: '병원', to: 'admin' });
  const note = () => g.gs.adminToday('582941').requests.find((x) => x.kind === '월차').note || '';
  assert.match(note(), /남은 월차가 없어요\(잔여 0\)/);
  nov.getRange(r, 8).setValue(2);
  assert.match(note(), /남은 월차 2개/);
});

test('setup: 단계마다 알려주고(누를 때까지 기다리는 창 없음), 4분이 넘으면 멈췄다가 다시 실행하면 끝난 단계는 건너뛰어요', () => {
  const g = v3();
  const toasts = [], secs = [];
  g.book.toast = (m, title, sec) => { toasts.push(m); secs.push(sec); };
  const steps = g.gs.SETUP_STEPS;
  const slow = steps[1][1];
  steps[1][1] = function (ss) { g.setKst('2026-11-16 09:05'); return slow(ss); }; // 2단계가 5분 걸린 것처럼
  g.sheet('직원 1년').clear();
  const msg = g.gs.setup();
  assert.match(msg, /2\/8단계까지 하고 멈췄어요\. setup을 한 번 더 실행하면 이어서 해요/);
  assert.equal(toasts[0], '1/8 설정 탭 맞추는 중…');
  assert.equal(toasts.at(-1), msg, '멈춘 것도 시트 알림으로');
  assert.deepEqual([secs[0], secs.at(-1)], [10, 60], '멈춘 글은 할 일이라 1분 동안');
  assert.ok(!g.sheet('직원 1년').getRange(3, 4).getDataValidation(), '멈춘 뒤 단계는 아직 안 했어요');
  steps[1][1] = slow;
  const calls = [];
  steps.forEach((st, i) => { const f = st[1]; st[1] = function (ss) { calls.push(i + 1); return f(ss); }; });
  assert.match(g.gs.setup(), /^설정 완료! \(\d+초\)/);
  assert.deepEqual(plain(calls), [3, 4, 5, 6, 7, 8], '끝난 1·2단계는 건너뛰고 이어서');
  assert.ok(g.sheet('직원 1년').getRange(3, 4).getDataValidation());
  assert.equal(g.props.get('setupRun'), undefined, '다 끝나면 이어서 할 기록을 지워요');
  calls.length = 0;
  g.gs.setup();
  assert.deepEqual(plain(calls), [1, 2, 3, 4, 5, 6, 7, 8], '다음 setup은 처음부터 다');
});

test('setup 마지막 글: 이미 쓰는 시트면 같은 배포의 새 버전으로(새 배포는 주소가 바뀌어요), 처음이면 할 일, 그리고 견줄 코드 버전', () => {
  const g = v3();
  g.gs.CODE_VER = 'abcd1234';
  const toasts = [];
  g.book.toast = (m, title, sec) => toasts.push([m, sec]);
  const msg = g.gs.setup();
  assert.deepEqual(toasts.at(-1), [msg, 60], '시트 메뉴로 돌리면 이 알림이 하나뿐인 글이라, 다 읽게 1분 동안 띄워요');
  assert.match(msg, /^설정 완료! \(\d+초\) 코드 버전 abcd1234\. /, '붙여넣은 파일 맨 끝 줄의 번호와 견줘요');
  assert.match(msg, /이미 쓰고 있으면 배포 → 배포 관리 → 연필 → 버전: 새 버전 → 배포를 눌러 주세요\("새 배포"를 누르면 주소가 바뀌어요\)/);
  assert.match(msg, /처음이면 \[설정\] 탭에서 관리자PIN을 6자리 이상으로 .*\[매장\]·\[직원\] 탭을 확인한 뒤 새 배포 → 웹 앱으로 배포하세요\.$/);
  assert.ok(msg.indexOf('이미 쓰고 있으면') < msg.indexOf('처음이면'));
});

/* ───── 휴대폰 번호 여러 개 ───── */

test('추가 휴대폰: 2개까지, 번호 뒤 메모, 대표 번호와 겹치면 빼고, 이상한 번호는 알려줘요', () => {
  const { gs } = createGas({ now: 0 });
  assert.equal(gs.phones2_(['01011112222 업무용', '010-3333-4444'], '010-1234-5678'), '010-1111-2222 업무용, 010-3333-4444');
  assert.equal(gs.phones2_('010-1111-2222(업무), 010 1234 5678', '010-1234-5678'), '010-1111-2222 업무', '대표 번호와 같은 번호는 빼요');
  assert.equal(gs.phones2_(['', '  '], '010-1234-5678'), '');
  assert.equal(gs.phones2_(undefined, '010-1234-5678'), '');
  assert.equal(gs.phones2_('+82 10-9999-8888 해외', ''), '010-9999-8888 해외');
  assert.throws(() => gs.phones2_(['010-1111-222'], ''), /추가 휴대폰 번호를 확인/);
  assert.throws(() => gs.phones2_(['업무용'], ''), /추가 휴대폰 번호를 확인/);
  assert.throws(() => gs.phones2_('010-1111-2222, 010-3333-4444, 010-5555-6666', ''), /2개까지/);
  assert.deepEqual(plain(gs.phones2List_('010-1111-2222 업무용, 이상한 값, 010-3333-4444')), [{ num: '010-1111-2222', memo: '업무용' }, { num: '010-3333-4444', memo: '' }]);
});

test('추가 휴대폰: 입사 등록·내 정보·인사 카드에 저장되고, 연락처에는 번호가 모두 들어가요', () => {
  const g = v3();
  g.gs.joinSubmit(joinForm({ phone2: ['010-1111-2222 업무용'] }));
  assert.equal(hrRow(g, '한신입')['휴대폰2'], '010-1111-2222 업무용');
  assert.equal(g.gs.adminToday('582941').joins[0].phone2, '010-1111-2222 업무용');
  assert.throws(() => g.gs.joinSubmit(joinForm({ phone2: ['12345'] })), /추가 휴대폰 번호를 확인/);
  g.gs.adminJoin('582941', '한신입', true);
  assert.equal(hrRow(g, '한신입')['휴대폰2'], '010-1111-2222 업무용', '승인 뒤에도 그대로');
  const out = g.gs.doGet({ parameter: { vcf: g.gs.adminContact('582941', ['한신입']).url.split('vcf=')[1] } });
  assert.match(out.text, /TEL;TYPE=CELL:010-1234-5678\r\nTEL;TYPE=WORK:010-1111-2222\r\nEND:VCARD/);
  // 직원 본인: 추가 번호를 더하고, 칸을 비워 보내면 지워져요. 칸을 안 보내면(예전 화면) 그대로
  const mine = { rrn: '', phone: '010-1234-5678', addr: '서울', bank: '국민', account: '123456-78-901234', emergency: '010-9999-8888 어머니', agree: true, device: NEWPHONE };
  g.gs.hrSave('한신입', '4826', { ...mine, phone2: ['010-1111-2222 업무용', '010-3333-4444'] });
  assert.equal(g.gs.hrGet('한신입', '4826', NEWPHONE).phone2, '010-1111-2222 업무용, 010-3333-4444');
  g.gs.hrSave('한신입', '4826', mine);
  assert.equal(hrRow(g, '한신입')['휴대폰2'], '010-1111-2222 업무용, 010-3333-4444', '칸을 안 보내면 그대로');
  g.gs.hrSave('한신입', '4826', { ...mine, phone2: [] });
  assert.equal(hrRow(g, '한신입')['휴대폰2'], '');
  // 사장님 인사 카드: 글자로 고쳐요
  const c = g.gs.adminHrSave('582941', '한신입', { phone: '010-1234-5678', phone2: '010-7777-8888 개인' });
  assert.equal(c.phone2, '010-7777-8888 개인');
  assert.equal(g.gs.adminHrList('582941').list.find((x) => x.name === '한신입').phone2, '010-7777-8888 개인');
  // 대표 번호 없이 추가 번호만 있어도 연락처로 저장돼요
  g.gs.adminHrSave('582941', '김민우', { phone: '', phone2: '010-2020-3030' });
  assert.match(g.gs.doGet({ parameter: { vcf: g.gs.adminContact('582941', ['김민우']).url.split('vcf=')[1] } }).text, /TEL;TYPE=CELL:010-2020-3030/);
});

test('추가 휴대폰: 예전 [인사] 탭에는 setup이 휴대폰 바로 옆에 칸을 끼워 넣어요(내용·숨긴 칸은 그대로)', () => {
  const g = v3();
  g.gs.adminHrSave('582941', '김민우', { phone: '010-2222-3333', addr: '서울 성동구' });
  const hs = g.sheet('인사');
  // 예전 모양으로 되돌려요: 휴대폰2 칸을 지운 [인사] 탭
  const c2 = colOf(hs, '휴대폰2');
  const width = hs.getLastColumn();
  const last = hs.getLastRow();
  for (let r = 1; r <= last; r++) {
    const v = hs.getRange(r, 1, 1, width).getDisplayValues()[0];
    v.splice(c2 - 1, 1);
    v.push('');
    hs.getRange(r, 1, 1, width).setValues([v]);
  }
  hs.hidden = { [colOf(hs, '주민번호(암호)')]: true, [colOf(hs, '가입(임시)')]: true };
  assert.equal(colOf(hs, '휴대폰2'), 0);
  assert.equal(hrRow(g, '김민우')['주소'], '서울 성동구');
  g.gs.setup();
  assert.equal(colOf(hs, '휴대폰2'), colOf(hs, '휴대폰') + 1, '휴대폰 바로 오른쪽');
  assert.equal(colOf(hs, '주소'), colOf(hs, '휴대폰') + 2);
  const k = hrRow(g, '김민우');
  assert.deepEqual([k['휴대폰'], k['휴대폰2'], k['주소']], ['010-2222-3333', '', '서울 성동구'], '내용은 칸과 같이 옮겨가요');
  assert.ok(hs.hidden[colOf(hs, '주민번호(암호)')] && hs.hidden[colOf(hs, '가입(임시)')], '숨긴 칸은 그대로 숨겨져요');
  assert.match(hs.notes['1,' + colOf(hs, '휴대폰2')], /두 번째·세 번째 번호/);
  g.gs.setup();
  assert.equal(hs.rowDisplay(1).filter((x) => x === '휴대폰2').length, 1, '다시 실행해도 한 번만');
});

/* ───── 앱 시작일: 직원들이 찍기 시작하기 전에는 알림·결근?을 안 해요 ───── */

test('앱 시작일: 정하기 전(시작 전)에는 미출근 알림·결근?·마감 알림이 없고, 오늘 화면도 미출근으로 안 세요', () => {
  const g = v3({ email: 'owner@example.com' });
  g.gs.setSetting_('앱시작일', '');
  g.setKst('2026-11-16 11:30');
  g.gs.checkMissing();
  assert.equal(g.mails.length, 0, '미출근 알림 없음');
  const t = g.gs.adminToday('582941');
  assert.deepEqual([t.started, t.startDate], [false, '']);
  assert.ok(t.list.every((x) => x.status !== '미출근'), '오늘 화면에 미출근 없음: ' + t.list.map((x) => x.status).join(','));
  g.setKst('2026-11-16 23:40');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-16'), '', "결근?을 안 적어요");
  assert.equal(g.mails.length, 0, '하루 마감 알림도 없음');
  // 찍는 건 시작 전에도 돼요(미리 써 보기)
  g.setKst('2026-11-17 09:58');
  assert.equal(punch(g, '김민우', '0123', 'in').type, 'in');
});

test("앱 시작일: 시작 전에 잘못 적힌 '결근?'은 지우고(사장님이 적은 '결근'은 그대로), 시작일부터는 평소대로 적어요", () => {
  const g = v3({ email: 'owner@example.com' });
  g.setKst('2026-11-20 23:40');
  g.gs.checkMissing(); // 시작한 상태: 안 찍은 사람에게 결근?
  assert.equal(mark(g, '김민우', '2026-11-20'), '결근?');
  g.gs.setMark_('2026-11-12', '이지은', () => '결근'); // 사장님이 손으로 적은 것
  g.gs.setMark_('2026-11-13', '이지은', () => '결근?');
  // 사장님이 "아직 시작 전"으로 되돌리면 잘못 적힌 결근?이 지워져요
  assert.throws(() => g.gs.adminSetStart(MGR, ''), /관리자/);
  const r = g.gs.adminSetStart('582941', '');
  assert.ok(r.cleared >= 2, '지운 칸 수: ' + r.cleared);
  assert.equal(mark(g, '김민우', '2026-11-20'), '');
  assert.equal(mark(g, '이지은', '2026-11-13'), '');
  assert.equal(mark(g, '이지은', '2026-11-12'), '결근', "딱 '결근?'만 지워요");
  assert.equal(setting(g, '앱시작일'), '');
  // 시작일을 12/1로: 그 전 날은 계속 안 적고, 12/1 밤부터 적어요
  assert.throws(() => g.gs.adminSetStart('582941', '12월 첫날'), /날짜를 확인/);
  const r2 = g.gs.adminSetStart('582941', '2026.12.1');
  assert.deepEqual([r2.startDate, r2.started], ['2026-12-01', false]);
  g.mails.length = 0;
  g.setKst('2026-11-30 23:40');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-30'), '');
  assert.equal(g.mails.length, 0);
  g.setKst('2026-12-01 11:20');
  g.gs.checkMissing();
  assert.ok(g.mails.some((m) => /아직 출근 안 찍은 직원/.test(m.subject + m.body)), '시작일부터 미출근 알림');
  g.setKst('2026-12-01 23:40');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-12-01'), '결근?');
  assert.equal(g.gs.adminToday('582941').started, true);
});

test("앱 시작일: 시작 전이면 밤 정리·setup이 예전에 적힌 '결근?'을 치워요(이미 쌓인 것 정리)", () => {
  const g = v3();
  g.setKst('2026-11-20 23:40');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-20'), '결근?');
  g.gs.setSetting_('앱시작일', ''); // 새 버전을 붙여넣은 직후: 설정 칸이 비어 있어요
  g.gs.setup();
  assert.equal(mark(g, '김민우', '2026-11-20'), '', 'setup이 치워요');
  g.gs.setMark_('2026-11-21', '김민우', () => '결근?');
  g.setKst('2026-11-21 23:40');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-21'), '', '밤 정리도 치워요');
});

/* ───── 월차 수식 잇기: 앞 달 탭이 나중에 생겨도, 예전 탭도, 사장님이 적은 숫자는 그대로 ───── */

test('월차 수식 잇기: 다다음 달 탭이 먼저 생겨도, 사이 달 탭이 생기면 이월·부여를 다시 이어요', () => {
  const g = v3();
  g.setKst('2026-11-10 10:00');
  // 1월 5일 휴무를 미리 승인: 12월 탭은 있고(setup), 2월 탭이 1월 탭보다 먼저 생기는 경우를 흉내 내요
  g.gs.setMark_('2027-02-05', '김민우', () => '휴무');
  const feb = g.sheet('27.02');
  const r = monthRowOf(g, '2027-02', '김민우').r;
  const writes = () => feb.writeLog.filter((w) => w.r <= r && r < w.r + w.nr && w.c <= 6 && 6 < w.c + w.nc).length;
  assert.match(String(feb.getRange(r, 6).getValue()), /'27.01'!\$C:\$H/, '1월 탭이 없어도 수식으로 적어 둬요');
  assert.match(String(feb.getRange(r, 7).getValue()), /MATCH\("만근",'27.01'!\$1:\$1,0\)/);
  const before = writes();
  assert.ok(!g.sheet('27.01'));
  g.gs.setMark_('2027-01-07', '김민우', () => '휴무'); // 이제 1월 탭이 생겨요
  assert.ok(g.sheet('27.01'));
  assert.ok(writes() > before, '1월 탭이 생기면 2월 탭의 이월·부여 수식을 다시 적어요(구글 시트는 저절로 안 이어 줘요)');
  const jan = monthRowOf(g, '2027-01', '김민우').r;
  assert.equal(g.sheet('27.01').getRange(jan, 6).getValue(), 0, '1월 이월은 0');
  assert.match(String(g.sheet('27.01').getRange(jan, 7).getValue()), /'26.12'/, '1월 부여는 12월 만근');
});

test('월차 수식 잇기: 사장님이 직접 적은 이월·부여 숫자와 만근 글자는 그대로 두고, 앱이 넣은 값만 수식으로 바꿔요', () => {
  const g = v3();
  const dec = g.sheet('26.12');
  const kim = monthRowOf(g, '2026-12', '김민우').r, lee = monthRowOf(g, '2026-12', '이지은').r, park = monthRowOf(g, '2026-12', '박점장').r;
  dec.getRange(kim, 6, 1, 2).setValues([[3, 2]]); // 사장님이 이월 3, 부여 2로 직접
  dec.getRange(lee, 6, 1, 2).setValues([[0, 1]]); // 앱이 예전에 넣었을 값
  dec.getRange(park, 10).setValue('만근'); // 사장님이 만근 칸에 직접 적음
  g.props.delete('linked:2026-12'); // 예전 버전이 만든 탭: 숫자 0·1을 수식으로 바꾸는 건 처음 이을 때 한 번만
  const kept = g.gs.relinkMonth_('2026-12');
  assert.equal(kept, 2, '그대로 둔 칸 수');
  assert.deepEqual(plain(dec.getRange(kim, 6, 1, 2).getValues()[0]), [3, 2]);
  assert.match(String(dec.getRange(lee, 6).getValue()), /^=IFERROR\(VLOOKUP\(\$C/);
  assert.match(String(dec.getRange(lee, 7).getValue()), /^=IF\(LEFT\(IFERROR\(INDEX\('26.11'/);
  assert.equal(dec.getRange(park, 10).getValue(), '만근', '직접 적은 만근은 그대로');
  assert.match(String(dec.getRange(lee, 8).getValue()), /^=F\d+\+G\d+-E\d+$/, '잔여 수식은 그대로');
  // setup을 다시 돌려도 같아요
  g.gs.setup();
  assert.deepEqual(plain(dec.getRange(kim, 6, 1, 2).getValues()[0]), [3, 2]);
  // 한 번 이은 뒤에 사장님이 적은 숫자는 0·1이라도 그대로 둬요(재량으로 준 월차 1개, 일부러 0)
  dec.getRange(lee, 6, 1, 2).setValues([[0, 1]]);
  g.gs.setup();
  assert.deepEqual(plain(dec.getRange(lee, 6, 1, 2).getValues()[0]), [0, 1]);
  // 지우면(빈칸) 다시 수식으로 돌아와요
  dec.getRange(lee, 6, 1, 2).setValues([['', '']]);
  g.gs.relinkMonth_('2026-12');
  assert.match(String(dec.getRange(lee, 7).getValue()), /^=IF\(LEFT\(IFERROR\(INDEX\('26.11'/);
});

/* ───── 예전 휴무표 가져오기 (가짜 이름으로 만든 예전 파일) ───── */

const OLD_ID = 'OLDFILE_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const OLD_URL = 'https://docs.google.com/spreadsheets/d/' + OLD_ID + '/edit#gid=0';
const { oldBlock } = require('./old-sample');
function oldFile(g, blocks, extraTabs = {}) {
  const rows = [];
  blocks.forEach((b) => rows.push(...b));
  return g.addBook(OLD_ID, { 휴무표: rows, ...extraTabs }, '★예전 파일');
}
// 가짜 한 해: 김민우(1월부터 쭉), 이지은(가산, 3월에 첫출근), 한퇴사(1~2월 다니고 퇴사), 오이동(1월 아라 → 2월 '10일 가산')
function oldYear(g) {
  const blocks = [
    oldBlock(2026, 1, [
      { store: '왕십리', name: '김민우', days: { 3: '휴무', 5: '11:8', 9: '12월차', 20: '11월차' } },
      { store: '왕십리', name: '한퇴사', days: { 4: '휴무', 12: '휴뮤' }, memo: '계약서 받음' },
      { store: '아라', name: '오이동', days: { 6: '휴무', 15: '가산' } },
      { store: '가산', name: '', days: { 1: '휴무' } }, // 이름 없는 줄
    ]),
    oldBlock(2026, 2, [
      { store: '왕십리', name: '김민우', days: { 2: '휴무', 14: '설날', 29: '휴무' } }, // 29일은 2월에 없는 날
      { store: '왕십리', name: '한퇴사', days: { 3: '휴무', 20: '마지막근무', 21: '퇴사' } },
      { store: '10일 가산', name: '오이동', days: { 5: '휴무', 18: '무단' } },
      { store: '가산', name: '이지은' }, // 미리 만들어 둔 빈 줄(3월에 첫출근)
    ]),
    oldBlock(2026, 3, [
      { store: '왕십리', name: '김민우', days: { 7: '1월차', 9: '11:20병원' } },
      { store: '가산', name: '오이동', days: { 8: '휴무' } },
      { store: '가산', name: '이지은', days: { 3: '첫출근', 10: '휴무', 17: '예외도불가' } },
    ]),
    oldBlock(2026, 12, [{ store: '왕십리', name: '김민우' }]), // 빈 틀
  ];
  return oldFile(g, blocks, { 굳폰: [['읽으면 안 되는 탭']] });
}
function importAll(g, year = '2026') {
  const v = g.gs.adminImportPreview('582941', OLD_URL, year);
  v.months.filter((m) => !m.skip).forEach((m) => g.gs.adminImportMonth('582941', OLD_URL, year, m.m));
  return g.gs.adminImportFinish('582941', OLD_URL, year);
}
const monthCells = (g, ym, name) => {
  const sh = g.sheet(g.gs.monthName_(ym));
  for (let r = 3; r <= sh.getLastRow(); r++) if (sh.rowDisplay(r)[2] === name) return { r, row: sh.rowDisplay(r), raw: sh.getRange(r, 1, 1, 42).getValues()[0] };
  return null;
};

test('예전 휴무표 가져오기: 미리 보기는 시트를 안 바꾸고, 무엇이 들어갈지 세어 줘요', () => {
  const g = v3();
  g.gs.setSetting_('앱시작일', '');
  g.setKst('2026-11-20 10:00');
  const old = oldYear(g);
  const asked = [];
  const get = old.getSheetByName;
  old.getSheetByName = (n) => { asked.push(n); return get(n); };
  const tabs = g.book.getSheets().map((x) => x.getName());
  const v = plain(g.gs.adminImportPreview('582941', OLD_URL, '2026'));
  assert.deepEqual(g.book.getSheets().map((x) => x.getName()), tabs, '탭이 안 생겨요');
  assert.deepEqual(asked.filter((n) => n !== '휴무표'), [], "예전 파일은 '휴무표' 탭만 읽어요");
  assert.equal(v.title, '★예전 파일');
  assert.deepEqual(v.months.map((m) => [m.m, m.people, m.exists]), [[1, 3, false], [2, 3, false], [3, 3, false]], '2월의 빈 줄(이지은)은 첫 기록이 있는 3월부터');
  assert.deepEqual(v.skipped, [12], '빈 틀인 12월은 건너뛰어요');
  assert.equal(v.nameless, 1);
  assert.equal(v.overflow, 1, '2월 29일 칸');
  assert.equal(v.typos, 1);
  assert.equal(v.times, 1, '11:8 → 11:08 (11:20병원은 그대로)');
  assert.deepEqual(v.mapped, [{ w: '아라→검단', n: 1 }]);
  assert.deepEqual(v.unknownStores, [{ w: '검단', n: 1 }], '[매장] 탭에 없는 매장은 알려줘요');
  assert.deepEqual(v.words, [{ w: '예외도불가', n: 1 }]);
  assert.deepEqual([v.people.total, v.people.inStaff, v.people.gone, v.people.joins, v.people.quits, v.people.moves], [4, 2, 1, 1, 1, 1]);
  assert.deepEqual(v.people.notInStaff, ['오이동'], '마지막 달에 있는데 [직원]에 없는 사람');
  assert.deepEqual(v.leave.carry, [{ name: '김민우', n: 1 }], '작년 월차 2개를 올해 씀 → 1월 부여 1 + 이월 1');
  assert.equal(setting(g, '예전휴무표주소'), OLD_URL, '주소를 기억해요');
  assert.throws(() => g.gs.adminImportPreview('000000', OLD_URL, '2026'), /비밀번호/);
  assert.throws(() => g.gs.adminImportPreview('582941', 'https://example.com/x', '2026'), /주소를 확인/);
  assert.throws(() => g.gs.adminImportPreview('582941', 'https://docs.google.com/spreadsheets/d/NOSUCHFILE_ABCDEFGHIJKLMNOP/edit', '2026'), /열 수 없어요/);
});

test('예전 휴무표 가져오기: 달마다 그때 명단으로 탭이 생기고, 칸은 앱이 읽는 모양으로, 월차는 이어서 계산돼요', () => {
  const g = v3();
  g.gs.setSetting_('앱시작일', '');
  g.setKst('2026-11-20 10:00');
  oldYear(g);
  const f = plain(importAll(g));
  assert.deepEqual([f.done.tabs, f.done.hrAdded], [5, 1], '1·2·3월 새 탭 + 원래 있던 11·12월, 퇴사자 1명');
  // 탭 순서: 새 달이 앞, 가져온 달은 그 뒤로 차례대로
  assert.deepEqual(g.book.getSheets().map((x) => x.getName()).filter((n) => /^\d\d\.\d\d$/.test(n)),
    ['26.12', '26.11', '26.03', '26.02', '26.01']);
  // 1월: 그때 명단 3명(이름 없는 줄은 빠짐), 매장 순서([매장] 탭에 없는 검단은 맨 아래)
  const jan = g.sheet('26.01');
  assert.deepEqual([3, 4, 5].map((r) => jan.rowDisplay(r).slice(1, 3)), [['왕십리', '김민우'], ['왕십리', '한퇴사'], ['검단', '오이동']]);
  assert.equal(jan.getLastRow(), 5);
  const kim1 = monthCells(g, '2026-01', '김민우');
  assert.equal(kim1.row[10 + 2], '휴무');
  assert.equal(kim1.row[10 + 4], '11:08', '11:8 → 11:08 (지각 수식이 세는 모양)');
  assert.equal(kim1.row[10 + 8], '12월차');
  assert.equal(kim1.raw[5], 1, '1월 이월: 작년 월차를 올해 2개 썼으니 1(나머지 1개는 1월 부여)');
  assert.equal(kim1.raw[6], 1, '1월 부여 1(작년 12월 만근분)');
  assert.match(kim1.raw[7], /^=F3\+G3-E3$/);
  assert.match(kim1.raw[9], /^=IF\(SUMPRODUCT/, '만근은 수식');
  const han1 = monthCells(g, '2026-01', '한퇴사');
  assert.equal(han1.row[10 + 11], '휴무', "오타 '휴뮤'는 휴무로");
  assert.equal(han1.row[41], '계약서 받음', '메모 칸');
  assert.equal(han1.raw[5], 0);
  assert.equal(monthCells(g, '2026-01', '오이동').row[10 + 14], '가산', '다른 매장 이름(지원)은 그대로');
  // 2월: 29일 칸은 버리고, '10일 가산'은 매장 가산
  const feb = g.sheet('26.02');
  assert.deepEqual([3, 4, 5].map((r) => feb.rowDisplay(r).slice(1, 3)), [['왕십리', '김민우'], ['왕십리', '한퇴사'], ['가산', '오이동']]);
  const kim2 = monthCells(g, '2026-02', '김민우');
  assert.equal(kim2.row[10 + 13], '설날');
  assert.equal(kim2.row[10 + 28], '', '2월 29일 칸은 비어 있어요');
  assert.match(kim2.raw[5], /VLOOKUP\(\$C3,'26.01'!\$C:\$H,6,FALSE\)/, '이월은 1월 잔여를 잇는 수식');
  assert.match(kim2.raw[6], /'26.01'/, '부여는 1월 만근을 보는 수식');
  assert.ok(!monthCells(g, '2026-02', '이지은'), '첫 기록보다 앞에 미리 만든 빈 줄은 안 옮겨요');
  // 3월: 이지은은 3월부터
  const lee3 = monthCells(g, '2026-03', '이지은');
  assert.equal(lee3.row[10 + 2], '첫출근');
  assert.equal(lee3.row[10 + 16], '예외도불가', '모르는 말도 그대로 옮겨요');
  assert.equal(monthCells(g, '2026-03', '김민우').row[10 + 8], '11:20병원');
  assert.ok(!monthCells(g, '2026-03', '한퇴사'), '퇴사자는 다닌 달까지만');
  // 이미 있던 11월 탭: 줄은 그대로, 월차 수식이 앞 달과 이어짐(10월 탭이 없어서 0이 되는 수식)
  const kim11 = monthCells(g, '2026-11', '김민우');
  assert.match(kim11.raw[5], /'26.10'/);
  // 다시 눌러도 달라지는 게 없어요
  const again = plain(g.gs.adminImportPreview('582941', OLD_URL, '2026'));
  assert.ok(again.months.every((m) => m.exists && !m.add && !m.change && !m.clear));
  assert.deepEqual(again.hr, { add: 0, fill: 0 });
  assert.equal(again.last.year, '2026');
  assert.deepEqual(plain(g.gs.adminToday('582941').oldImport.months), [1, 2, 3]);
});

test('예전 휴무표 가져오기: 첫출근·퇴사·지점 이동이 [인사] 탭에 정리되고, 퇴사자도 1년 보기에 나와요', () => {
  const g = v3({ hr: false });
  g.gs.setSetting_('앱시작일', '');
  g.setKst('2026-11-20 10:00');
  oldYear(g);
  importAll(g);
  const lee = hrRow(g, '이지은');
  assert.equal(lee['입사일'], '2026-03-03', "'첫출근'이 적힌 날");
  const han = hrRow(g, '한퇴사');
  assert.deepEqual([han['지점'], han['상태'], han['퇴사일']], ['왕십리', '퇴사', '2026-02-21']);
  assert.match(han['비고'], /예전 휴무표 2026년 1~2월/);
  assert.equal(han['주민번호'], '', '이름·지점·기간만 적어요');
  assert.ok(!g.gs.findStaff_('한퇴사'), '[직원] 탭에는 안 넣어요(앱 명단에 안 나와요)');
  assert.ok(!hrRow(g, '오이동'), '아직 다니는 것 같은데 [직원]에 없는 사람은 사장님이 정해요(미리 보기에 알려줌)');
  // 사장님이 오이동을 [직원]에 넣은 뒤 다시 가져오면 이동 기록이 채워져요
  g.sheet('직원').getRange(7, 1, 1, 2).setValues([['오이동', '가산']]);
  importAll(g);
  assert.equal(hrRow(g, '오이동')['이동 기록'], '2026-02-10 검단→가산', "'10일 가산' = 2월 10일에 옮김");
  // 1년 보기: 퇴사자도, 지각은 휴무표에 적힌 시간으로, 지원 근무는 어디로 몇 번
  const list = plain(g.gs.adminToday('582941').gone);
  assert.ok(list.includes('한퇴사'));
  const y = plain(g.gs.adminYear('582941', '한퇴사', '2026'));
  assert.equal(y.gone, true);
  assert.deepEqual([y.months[0].off, y.months[1].off, y.months[2].any, y.store], [2, 1, false, '왕십리']);
  assert.throws(() => g.gs.adminYear({ name: '박점장', pin: '246813' }, '한퇴사', '2026'), /찾을 수 없어요/, '점장은 퇴사자 기록을 못 봐요');
  const kim = plain(g.gs.adminYear('582941', '김민우', '2026'));
  assert.deepEqual([kim.months[0].lateCount, kim.months[2].lateCount, kim.months[0].monthly, kim.months[2].monthly], [1, 1, 2, 1]);
  const oh = plain(g.gs.adminYear('582941', '오이동', '2026'));
  assert.deepEqual([oh.months[0].store, oh.months[0].sup, oh.months[0].supBy, oh.total.sup], ['검단', 1, { 가산: 1 }, 1], '1월에 검단 소속으로 가산에 지원 1번');
  assert.deepEqual([oh.months[1].store, oh.months[1].absent], ['가산', 1], "2/18 '무단'도 결근으로 세요(만근 칸과 같은 기준)");
  // [직원 1년] 탭에서 퇴사자를 고를 수 있어요
  const yt = g.sheet('직원 1년');
  yt.getRange(3, 2).setValue('한퇴사');
  yt.getRange(3, 4).setValue('2026');
  g.gs.onEdit({ range: yt.getRange(3, 2) });
  const rows = sheetRows(yt);
  assert.match(rows[4][0], /달마다 합계 · 한퇴사 \(왕십리, 퇴사\) · 2026년/);
  assert.equal(rows.find((r) => r[0] === '1월' && r[1] !== '' && r[18] === '왕십리')[7], '2', '1월 휴무 2일');
  // [매장 1년] 탭: 그 매장에 있던 달만. 오이동은 지금 가산이지만 1월에는 검단(→ 왕십리 탭엔 안 나옴)
  const st = g.sheet('매장 1년');
  st.getRange(3, 2).setValue('왕십리');
  g.gs.onEdit({ range: st.getRange(3, 2) });
  const srows = sheetRows(st);
  assert.ok(srows.find((r) => r[0] === '한퇴사 (퇴사)'));
  assert.ok(!srows.some((r) => /^오이동/.test(r[0])));
  st.getRange(3, 2).setValue('가산');
  g.gs.onEdit({ range: st.getRange(3, 2) });
  const grows = sheetRows(st);
  const inTitle = grows.findIndex((r) => r[0] === '지원 온 날(다른 매장 직원이 이 매장으로)');
  assert.ok(inTitle > 0, '가산으로 지원 온 날');
  assert.deepEqual(grows[inTitle + 2].slice(0, 2).concat(grows[inTitle + 2][13]), ['오이동 (가산)', '1', '1'], '1월에 1번');
});

test('예전 휴무표 가져오기: 이미 있는 탭은 예전 파일에 적힌 칸만 맞추고, 앱을 시작한 뒤에는 시작일부터 안 건드려요', () => {
  const g = v3();
  g.gs.setSetting_('앱시작일', '');
  g.setKst('2026-11-20 10:00');
  // 예전 파일 11월: 김민우 3일 휴무·25일 월차(앞으로의 계획), 이지은 5일 11:7, 한퇴사(11월 탭에 없는 사람) 2일 휴무
  oldFile(g, [oldBlock(2026, 11, [
    { store: '왕십리', name: '김민우', days: { 3: '휴무', 25: '11월차' } },
    { store: '가산', name: '이지은', days: { 5: '11:7' } },
    { store: '왕십리', name: '한퇴사', days: { 2: '휴무', 12: '퇴사' } },
  ])]);
  // 새 시트 11월 탭에 이미 적힌 것: 김민우 3일 '결근?'(밤 마감), 4일 '결근?', 10일 '반차'(사장님이 새 시트에 직접 적음)
  g.gs.setMark_('2026-11-03', '김민우', () => '결근?');
  g.gs.setMark_('2026-11-04', '김민우', () => '결근?');
  g.gs.setMark_('2026-11-10', '김민우', () => '반차');
  const v = plain(g.gs.adminImportPreview('582941', OLD_URL, '2026'));
  assert.deepEqual(v.months.map((m) => [m.m, m.exists, m.add, m.clear]), [[11, true, 1, 1]]);
  assert.equal(v.live, false);
  importAll(g);
  const kim = monthCells(g, '2026-11', '김민우');
  assert.equal(kim.row[10 + 2], '휴무', "예전 파일에 적힌 칸으로('결근?' → 휴무)");
  assert.equal(kim.row[10 + 3], '', "예전 파일에 없는 '결근?'은 지워요");
  assert.equal(kim.row[10 + 9], '반차', '새 시트에만 적힌 칸은 그대로');
  assert.equal(kim.row[10 + 24], '11월차', '시작 전에는 앞으로의 계획도 옮겨요');
  assert.equal(monthCells(g, '2026-11', '이지은').row[10 + 4], '11:07');
  const han = monthCells(g, '2026-11', '한퇴사');
  assert.ok(han, '탭에 없던 사람은 줄을 더해요(퇴사한 달 기록)');
  assert.equal(han.row[1], '왕십리');
  assert.equal(han.row[10 + 11], '퇴사');
  assert.ok(han.r < monthCells(g, '2026-11', '이지은').r, '같은 매장 묶음 아래에 끼워 넣어요');
  assert.match(String(han.raw[9]), /^=IF\(SUMPRODUCT/, '끼워 넣은 줄에도 수식');
  assert.equal(hrRow(g, '한퇴사')['퇴사일'], '2026-11-12');

  // 앱을 시작한 뒤(11/10 시작): 11/10부터의 칸은 예전 파일이 달라도 그대로
  const g2 = v3();
  g2.gs.setSetting_('앱시작일', '2026-11-10');
  g2.setKst('2026-11-20 10:00');
  oldFile(g2, [oldBlock(2026, 11, [{ store: '왕십리', name: '김민우', days: { 3: '휴무', 12: '휴무', 25: '11월차' } }]),
    oldBlock(2026, 12, [{ store: '왕십리', name: '김민우', days: { 2: '휴무' } }])]);
  const v2 = plain(g2.gs.adminImportPreview('582941', OLD_URL, '2026'));
  assert.equal(v2.live, true);
  assert.deepEqual(v2.months.map((m) => [m.m, m.own, m.change, m.skip ? 'skip' : '']), [[11, 9, 1, ''], [12, 0, 0, 'skip']]);
  importAll(g2);
  const k2 = monthCells(g2, '2026-11', '김민우');
  assert.deepEqual([k2.row[10 + 2], k2.row[10 + 11], k2.row[10 + 24]], ['휴무', '', ''], '11/3만 옮기고 11/12·11/25는 앱 기록 그대로');
  assert.equal(monthCells(g2, '2026-12', '김민우').row[10 + 1], '', '시작일 뒤의 달은 안 건드려요');
});

/* ───── 퇴사자: 퇴사한 달에는 그대로, 다음 달부터 빠짐. 퇴사 예정일. 입사일 전 ───── */

test('퇴사 처리(지난 날짜): 그달 휴무표에는 남고 다음 달 탭에서 빠져요. 남은 요청·점장 칸도 정리해요', () => {
  const g = v3({ email: 'owner@example.com' });
  g.setKst('2026-11-20 10:00');
  g.gs.adminMakeMonth('582941', '2026-12');
  assert.ok(monthRowOf(g, '2026-12', '박점장'), '다음 달 탭에 미리 줄이 있어요');
  g.gs.setMark_('2026-11-10', '박점장', () => '휴무');
  g.gs.setMark_('2026-12-08', '박점장', () => '휴무?'); // 다음 달 휴무를 골라 뒀어요
  // 박점장이 보낸 요청(대기), 박점장이 대타를 해 주기로 한 요청(수락)
  req(g, '박점장', '246813', 'off', { date: '2026-11-27', reason: '개인' });
  req(g, '김민우', '0123', 'swap', { date: '2026-11-26', reason: '병원' });
  const swapId = reqRows(g).find((r) => r[2] === '김민우')[0];
  g.gs.takeSwap('박점장', '246813', swapId);
  assert.equal(reqRows(g).find((r) => r[2] === '김민우')[7], '수락');

  const c = plain(g.gs.adminRetire('582941', '박점장', '2026-11-18', '자진 퇴사'));
  assert.deepEqual([c.state, c.end, c.leaving], ['퇴사', '2026-11-18', false]);
  assert.match(c.note, /퇴사 처리했어요\(마지막 근무일 11\/18\(수\)\)/);
  assert.match(c.note, /12월 휴무표에서 줄을 뺐어요/);
  assert.match(c.note, /기다리던 요청 1건을 취소했어요/);
  assert.match(c.note, /대타를 해 주기로 한 1건은 다시 구하는 중/);
  assert.match(c.note, /왕십리 점장 칸에서 뺐어요/);
  // 앱 명단에서 빠져요
  assert.ok(!g.gs.getStaffList().staff.some((s) => s.name === '박점장'));
  assert.deepEqual(plain(g.gs.getStaffList().managers), [], '점장 로그인 목록에서도');
  assert.equal(g.sheet('매장').rowDisplay(2)[7], '');
  // 11월 휴무표: 줄과 기록이 그대로, 마지막 근무일 다음 날에 '퇴사'
  assert.equal(mark(g, '박점장', '2026-11-10'), '휴무');
  assert.equal(mark(g, '박점장', '2026-11-19'), '퇴사');
  // 12월 휴무표: 줄이 빠져요(다른 사람 줄은 그대로)
  assert.ok(!monthRowOf(g, '2026-12', '박점장'));
  assert.ok(monthRowOf(g, '2026-12', '김민우'));
  // 요청
  const rows = reqRows(g);
  assert.equal(rows.find((r) => r[2] === '박점장')[7], '취소');
  assert.deepEqual(rows.find((r) => r[2] === '김민우').slice(7, 9), ['대기', ''], '대타는 다시 구하는 중');
  // 다음 달 탭을 다시 맞춰도 퇴사자는 안 들어가요
  g.gs.setup();
  assert.ok(!monthRowOf(g, '2026-12', '박점장'));
  // 사장님 화면: 이번 달 퇴사자는 [직원] 목록에 그대로(퇴사 표시), 1년 보기 목록에도
  const list = plain(g.gs.adminHrList('582941').list);
  assert.deepEqual(list.filter((p) => p.name === '박점장').map((p) => [p.state, p.end]), [['퇴사', '2026-11-18']]);
  assert.ok(plain(g.gs.adminToday('582941').gone).includes('박점장'));
  assert.equal(g.gs.adminYear('582941', '박점장', '2026').months[10].off, 1, '퇴사자 기록도 1년 보기에');
});

test('퇴사 예정(오늘·앞날): 마지막 근무일까지는 찍을 수 있고, 다음 날 자동으로 퇴사 처리돼요', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g);
  g.setKst('2026-11-20 10:00');
  const c = plain(g.gs.adminRetire('582941', '최유나', '2026-11-21', '자진 퇴사'));
  assert.deepEqual([c.state, c.end, c.leaving], ['근무', '2026-11-21', true]);
  assert.match(c.note, /11\/21\(토\)까지 근무하고 다음 날 자동으로 퇴사 처리돼요/);
  assert.ok(g.gs.getStaffList().staff.some((s) => s.name === '최유나'), '아직 명단에 있어요');
  assert.equal(plain(g.gs.adminHrList('582941').list).find((p) => p.name === '최유나').leaving, true);
  // 마지막 근무일에 출근·퇴근
  g.setKst('2026-11-21 11:55');
  punch(g, '최유나', '1357', 'in', NEAR, 'dddddddddddddddd');
  assert.equal(g.gs.getToday('최유나', '1357').tIn, '11:55', '마지막 근무일에도 찍혀요');
  g.setKst('2026-11-21 21:01');
  punch(g, '최유나', '1357', 'out', NEAR, 'dddddddddddddddd');
  g.setKst('2026-11-21 23:40');
  g.gs.checkMissing();
  assert.equal(g.gs.findStaff_('최유나').active, true, '마지막 근무일 밤에는 아직');
  // 다음 날 첫 검사 때 퇴사 처리 + 사장님께 알림
  g.setKst('2026-11-22 07:10');
  g.gs.checkMissing();
  assert.equal(g.gs.findStaff_('최유나').active, false);
  assert.deepEqual([hrRow(g, '최유나')['상태'], hrRow(g, '최유나')['퇴사일']], ['퇴사', '2026-11-21']);
  assert.ok(sentTo(g, 555).some((t) => /퇴사 처리/.test(t) && /최유나 \(가산\)/.test(t)));
  assert.equal(mark(g, '최유나', '2026-11-22'), '퇴사');
  g.setKst('2026-11-22 23:40');
  g.gs.checkMissing();
  assert.equal(mark(g, '최유나', '2026-11-22'), '퇴사', "퇴사 뒤에는 '결근?'이 안 적혀요");
  // 퇴사 예정 취소
  const g2 = v3();
  g2.setKst('2026-11-20 10:00');
  g2.gs.adminRetire('582941', '최유나', '2026-11-30', '자진 퇴사');
  const back = plain(g2.gs.adminUnretire('582941', '최유나'));
  assert.deepEqual([back.state, back.end, back.leaving], ['근무', '', false]);
  assert.match(back.note, /퇴사 예정을 취소했어요/);
  assert.throws(() => g2.gs.adminUnretire('582941', '최유나'), /퇴사 예정이 없어요/);
});

test('퇴사 취소: 다시 근무로 돌리면 앱 명단과 이번 달 휴무표에 다시 들어가요', () => {
  const g = v3();
  g.setKst('2026-11-20 10:00');
  g.gs.adminMakeMonth('582941', '2026-12');
  g.gs.adminRetire('582941', '최유나', '2026-11-10', '자진 퇴사');
  assert.ok(!monthRowOf(g, '2026-12', '최유나'));
  const c = plain(g.gs.adminUnretire('582941', '최유나'));
  assert.deepEqual([c.state, c.end], ['근무', '']);
  assert.match(c.moves, /2026-11-20 퇴사 취소\(2026-11-10\)/);
  assert.ok(g.gs.getStaffList().staff.some((s) => s.name === '최유나'));
  assert.ok(monthRowOf(g, '2026-12', '최유나'), '다음 달 탭에도 다시');
  assert.throws(() => g.gs.adminUnretire(MGR, '최유나'), /관리자/);
});

test('퇴사 처리: 뒤 달 휴무표에 이미 기록이 있으면 줄을 그대로 두고 알려줘요. 마지막 근무일이 입사일보다 앞이면 막아요', () => {
  const g = v3();
  g.setKst('2026-12-03 10:00');
  g.gs.checkMissing(); // 12월 탭
  g.gs.setMark_('2026-12-01', '최유나', () => '12:20'); // 12/1에 지각 기록
  const c = plain(g.gs.adminRetire('582941', '최유나', '2026-11-28', '자진 퇴사'));
  assert.match(c.note, /12월 휴무표에는 이미 기록이 있어서 줄을 그대로 뒀어요/);
  assert.ok(monthRowOf(g, '2026-12', '최유나'));
  g.gs.adminHrSave('582941', '김민우', { start: '2026-11-10', phone: '010-1111-2222' });
  assert.throws(() => g.gs.adminRetire('582941', '김민우', '2026-11-05'), /입사일\(2026-11-10\)보다 앞/);
});

test("입사일 전: 밤 마감이 '결근?'을 안 적고, 미출근 알림도 안 가고, 입사 전 달 휴무표에는 줄을 안 만들어요", () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g, { 김민우: '9002' });
  // 김민우 입사일을 11/18로(그 전에는 아직 안 다님)
  g.gs.adminHrSave('582941', '김민우', { start: '2026-11-18', phone: '010-1111-2222' });
  g.setKst('2026-11-17 10:30'); // 화요일, 출근 예정 10:00
  g.gs.checkMissing();
  assert.ok(!sentTo(g, 9002).some((t) => /아직 출근/.test(t)), '입사 전에는 미출근 알림이 안 가요');
  assert.equal(plain(g.gs.adminToday('582941').list).find((p) => p.name === '김민우').status, '입사 전');
  g.setKst('2026-11-17 23:40');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-17'), '', "입사 전 날에는 '결근?'이 안 적혀요");
  assert.equal(mark(g, '박점장', '2026-11-17'), '결근?', '다른 사람은 그대로');
  g.setKst('2026-11-18 23:40');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-18'), '결근?', '입사일부터는 적혀요');
  // 지난달 탭을 만들어도 입사 전 달에는 줄이 안 생겨요
  g.gs.adminMakeMonth('582941', '2026-10');
  assert.ok(!monthRowOf(g, '2026-10', '김민우'));
  assert.ok(monthRowOf(g, '2026-10', '박점장'), '입사일이 비어 있는 예전 직원은 들어가요');
});

test('비밀번호: 빈칸은 틀린 횟수에 안 넣고, 잠기면 사장님이 풀 수 있다고 알려줘요. 오늘 기록에는 날짜가 같이 와요', () => {
  const g = fresh();
  for (let i = 0; i < 7; i++) assert.throws(() => g.gs.hrGet('김민우', ''), /비밀번호를 넣어주세요/);
  assert.equal(g.cache.get('fail:pin:김민우'), undefined, '빈 비밀번호로는 잠기지 않아요');
  assert.equal(g.gs.getHome('김민우', '0123').pinError, '');
  // 폰에 기억된 옛 비밀번호: 화면이 지울 수 있게 표시해 줘요
  const h = g.gs.getHome('김민우', '9999');
  assert.equal(h.pinWrong, true);
  assert.match(h.pinError, /비밀번호가 틀렸어요/);
  for (let i = 0; i < 4; i++) g.gs.getHome('김민우', '9999');
  const locked = g.gs.getHome('김민우', '0123');
  assert.match(locked.pinError, /5번 틀려서 잠겼어요.*사장님께 말하면 바로 풀어 줄 수 있어요/);
  assert.equal(locked.pinWrong, false, '잠긴 건 기억된 번호를 지울 일이 아니에요');
  g.gs.adminSetPin('582941', '김민우', '0123');
  assert.equal(g.gs.getHome('김민우', '0123').pinError, '', '사장님이 비밀번호를 다시 정하면 잠김이 풀려요');
  assert.throws(() => g.gs.adminToday(''), /관리자 비밀번호를 넣어주세요/);
  assert.equal(g.cache.get('fail:admin'), undefined);
  // 오늘 기록: 날짜가 같이 와서 화면이 '어제 기록'인지 알 수 있어요
  assert.equal(g.gs.getToday('김민우').date, '2026-11-16');
  g.setKst('2026-11-16 09:58');
  const r = punch(g, '김민우', '0123', 'in');
  assert.equal(r.today.date, '2026-11-16');
  g.setKst('2026-11-17 09:00');
  assert.deepEqual([g.gs.getToday('김민우').date, g.gs.getToday('김민우').tIn], ['2026-11-17', ''], '다음 날에는 새 날 기록');
});

/* ───── [인사] 탭을 PC에서 손으로 고칠 때 ───── */

test('[인사] 여러 줄을 한꺼번에 바꿔도 [인사]에 적은 대로 맞춰요(지점·상태). 없는 지점 이름은 되돌려요', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  const hs = g.sheet('인사');
  const cS = colOf(hs, '지점'), cT = colOf(hs, '상태');
  const rk = g.gs.hrFind_('김민우').row, rp = g.gs.hrFind_('박점장').row;
  assert.ok(rp > rk);
  // 김민우와 박점장 줄에 '가산'을 한꺼번에 채우기(범위는 김민우~박점장. 사이 줄은 안 바꿈)
  [rk, rp].forEach((r) => hs.getRange(r, cS).setValue('가산'));
  g.gs.onEdit({ range: hs.getRange(rk, cS, rp - rk + 1, 1) });
  assert.deepEqual([g.gs.findStaff_('김민우').store, g.gs.findStaff_('박점장').store], ['가산', '가산'], '[직원] 매장이 따라와요');
  assert.equal(hrRow(g, '김민우')['이동 기록'], '2026-11-16 왕십리→가산', '방향이 맞아요');
  assert.equal(hrRow(g, '박점장')['이동 기록'], '2026-11-16 왕십리→가산');
  assert.equal(hrRow(g, '이지은')['이동 기록'], '', '안 바뀐 줄은 그대로');
  g.gs.checkMissing(); // 휴무표 줄은 10분 검사가 옮겨요(여러 줄을 붙여넣어도 30초 안에 끝나게)
  assert.equal(monthRowOf(g, '2026-11', '김민우').v[1], '가산', '휴무표 줄도 옮겨요');
  assert.equal(g.sheet('매장').rowDisplay(2)[7], '', '옮겨 간 점장은 예전 매장 점장 칸에서 빠져요');
  // 없는 지점 이름은 되돌려요
  hs.getRange(rk, cS).setValue('강남');
  g.gs.onEdit({ range: hs.getRange(rk, cS) });
  assert.equal(hrRow(g, '김민우')['지점'], '가산');
  assert.equal(g.gs.findStaff_('김민우').store, '가산');
  // 상태 두 줄을 '퇴사'로
  [rk, rp].forEach((r) => hs.getRange(r, cT).setValue('퇴사'));
  g.gs.onEdit({ range: hs.getRange(rk, cT, rp - rk + 1, 1) });
  assert.deepEqual([g.gs.findStaff_('김민우').active, g.gs.findStaff_('박점장').active, g.gs.findStaff_('이지은').active], [false, false, true]);
  assert.deepEqual([hrRow(g, '김민우')['상태'], hrRow(g, '김민우')['퇴사일']], ['퇴사', '2026-11-16']);
  // 다시 '근무'로 바꾸면 퇴사일이 지워지고 이동 기록에 남아요
  hs.getRange(rk, cT).setValue('근무');
  g.gs.onEdit({ range: hs.getRange(rk, cT) });
  assert.equal(g.gs.findStaff_('김민우').active, true);
  assert.deepEqual([hrRow(g, '김민우')['상태'], hrRow(g, '김민우')['퇴사일']], ['근무', '']);
  assert.match(hrRow(g, '김민우')['이동 기록'], /2026-11-16 다시 근무\(퇴사 2026-11-16\)$/);
});

test('[인사] 한 번에 10명까지만 바꾸고, 넘는 줄은 거꾸로 된 기록 없이 되돌려요', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  const st = g.sheet('직원');
  const extra = Array.from({ length: 12 }, (_, i) => ['직원' + String.fromCharCode(65 + i), '왕십리']);
  st.getRange(7, 1, 12, 2).setValues(extra);
  g.gs.setup();
  const hs = g.sheet('인사');
  const cS = colOf(hs, '지점');
  const r0 = g.gs.hrFind_('직원A').row;
  for (let i = 0; i < 12; i++) hs.getRange(r0 + i, cS).setValue('가산');
  g.gs.onEdit({ range: hs.getRange(r0, cS, 12, 1) });
  const moved = extra.filter(([n]) => g.gs.findStaff_(n).store === '가산').length;
  assert.equal(moved, 10);
  assert.deepEqual([hrRow(g, '직원K')['지점'], hrRow(g, '직원K')['이동 기록']], ['왕십리', ''], '넘는 줄은 되돌리고 기록을 안 남겨요');
  assert.equal(hrRow(g, '직원A')['이동 기록'], '2026-11-16 왕십리→가산');
});

test('[인사] 날짜·주민번호·휴대폰을 붙여넣으면 앱이 읽는 모양으로 고쳐요(엑셀에서 앞 0이 빠진 번호도). 못 알아본 주민번호는 표시해요', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  const hs = g.sheet('인사');
  const rk = g.gs.hrFind_('김민우').row, rl = g.gs.hrFind_('이지은').row;
  hs.getRange(rk, colOf(hs, '입사일')).setValue('2026.3.2');
  hs.getRange(rk, colOf(hs, '주민번호')).setValue('102034123456'); // 010203-4123456 에서 앞 0이 빠짐
  hs.getRange(rk, colOf(hs, '휴대폰')).setValue('1011112222');
  hs.getRange(rl, colOf(hs, '입사일')).setValue('2025년 12월 1일');
  hs.getRange(rl, colOf(hs, '주민번호')).setValue('950101-192837'); // 한 자리 빠짐
  hs.getRange(rl, colOf(hs, '휴대폰')).setValue('01033334444');
  g.gs.onEdit({ range: hs.getRange(rk, 1, 2, hs.getLastColumn()) });
  const kim = hrRow(g, '김민우'), lee = hrRow(g, '이지은');
  assert.deepEqual([kim['입사일'], kim['주민번호'], kim['휴대폰']], ['2026-03-02', '010203-4******', '010-1111-2222']);
  assert.equal(g.gs.adminHrRrn('582941', '김민우').rrn, '010203-4123456');
  assert.ok(!allCells(g).includes('102034123456'), '13자리로 맞춘 뒤에는 그대로 안 남아요');
  assert.deepEqual([lee['입사일'], lee['휴대폰']], ['2025-12-01', '010-3333-4444']);
  assert.equal(lee['주민번호'], '950101-192837', '못 알아본 번호는 그대로 두고');
  const cR = colOf(hs, '주민번호');
  assert.match(hs.notes[rl + ',' + cR], /13자리가 아니에요/, '메모로 알려줘요');
  // 고치면 표시가 지워져요
  hs.getRange(rl, cR).setValue('9501011928374');
  g.gs.onEdit({ range: hs.getRange(rl, cR) });
  assert.equal(hrRow(g, '이지은')['주민번호'], '950101-1******');
  assert.ok(!hs.notes[rl + ',' + cR]);
  // 1900년대생으로 읽히는 12자리(한 자리 빠진 번호)는 0을 붙여 맞추지 않아요
  assert.deepEqual(plain(g.gs.hrTidy_({ rrn: '950101192837' })), {});
});

test('[인사] 앱이 한 줄을 고칠 때 바뀐 칸만 써요(사장님이 붙인 칸은 그대로)', () => {
  const g = v3();
  const hs = g.sheet('인사');
  const extra = hs.getLastColumn() + 1;
  hs.insertColumnsAfter(hs.getMaxColumns(), 2);
  hs.getRange(1, extra).setValue('근속(개월)');
  const rk = g.gs.hrFind_('김민우').row;
  hs.getRange(rk, extra).setNumberFormat('0').setValue(7);
  hs.writeLog = [];
  g.gs.adminHrSave('582941', '김민우', { phone: '010-1111-2222', memo: '보건증' });
  assert.ok(hs.writeLog.length > 0);
  assert.ok(hs.writeLog.every((w) => w.r === rk && w.c + w.nc - 1 < extra), '붙인 칸까지 다시 쓰지 않아요');
  assert.equal(hs.fmt(rk, extra), '0', '붙인 칸 서식 그대로');
  assert.equal(hs.getRange(rk, extra).getValue(), 7);
  assert.deepEqual([hrRow(g, '김민우')['휴대폰'], hrRow(g, '김민우')['비고']], ['010-1111-2222', '보건증']);
});

test('[직원]에 같은 이름이 두 줄: 퇴사 줄과 근무 줄이면 근무 줄만 보고, 근무 중인 두 줄이면 안 건드리고 알려줘요', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  const st = g.sheet('직원');
  // 이지은: 예전 줄(가산)을 X로 두고 새 줄(왕십리)을 또 적음
  st.getRange(ROW.이지은, colOf(st, '재직')).setValue('X');
  st.getRange(7, 1, 1, 3).setValues([['이지은', '왕십리', '5678']]);
  for (let i = 0; i < 3; i++) g.gs.adminHrList('582941');
  const lee = hrRow(g, '이지은');
  assert.deepEqual([lee['지점'], lee['상태']], ['왕십리', '근무']);
  assert.equal(lee['이동 기록'], '2026-11-16 가산→왕십리', '여러 번 맞춰도 기록이 한 번만');
  assert.equal(g.gs.findStaff_('이지은').store, '왕십리', '근무 중인 줄을 찾아요');
  assert.deepEqual(plain(g.gs.adminToday('582941').dups), []);
  // 김민우: 근무 중인 줄이 두 개(동명이인을 구분 없이 적음)
  st.getRange(8, 1, 1, 3).setValues([['김민우', '가산', '1111']]);
  for (let i = 0; i < 3; i++) g.gs.adminHrList('582941');
  assert.deepEqual([hrRow(g, '김민우')['지점'], hrRow(g, '김민우')['이동 기록']], ['왕십리', ''], '어느 쪽이 맞는지 몰라서 안 건드려요');
  assert.deepEqual(plain(g.gs.adminToday('582941').dups), ['김민우']);
});

test('빈칸만 다른 이름(김민우·김 민우)은 이름 바꾸기·입사 등록·승인에서 막고, 이미 둘 다 있으면 [오늘]에 알려줘요(재고 앱은 빈칸을 빼고 사람을 찾아서 둘 다 로그인이 막혀요)', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  assert.throws(() => g.gs.adminRename('582941', '이지은', '김 민우'), /이미 있는 이름/);
  assert.throws(() => g.gs.joinSubmit(joinForm({ name: '김 민우' })), /이미 직원 명단에 있는 이름/);
  g.gs.joinSubmit(joinForm()); // 한신입(승인 대기)
  assert.throws(() => g.gs.joinSubmit(joinForm({ name: '한 신입', device: 'abababababababab' })), /같은 이름으로 승인을 기다리는 등록이 있어요/);
  assert.throws(() => g.gs.adminJoin('582941', '한신입', true, { name: '김 민우' }), /이미 있는 이름/);
  assert.throws(() => g.gs.adminRename('582941', '이지은', '한 신입'), /이미 있는 이름/, '승인 대기 이름도 봐요');
  // 등록을 받은 뒤에 [직원]에 빈칸만 다른 사람이 생겼으면 그대로 승인해도 막혀요
  const st = g.sheet('직원');
  st.getRange(7, 1, 1, 3).setValues([['한 신입', '가산', '2468']]);
  g.gs.MEMO_ = {};
  assert.throws(() => g.gs.adminJoin('582941', '한신입', true), /빈칸만 다른/);
  g.gs.MEMO_ = {};
  assert.ok(g.gs.hrFind_('한신입', '승인 대기'), '승인 안 된 채 그대로 기다려요');
  // 이미 둘 다 근무 중이면 [오늘]의 같은 이름 알림에 둘 다 보여요
  st.getRange(8, 1, 1, 3).setValues([['이 지은', '가산', '2222']]);
  g.gs.MEMO_ = {};
  assert.deepEqual(plain(g.gs.adminToday('582941').dups).sort(), ['이 지은', '이지은'].sort(), '한 신입은 승인 대기와만 겹쳐서 [직원] 두 줄은 아니에요');
  // 자기 이름의 빈칸만 고치는 건 돼요
  assert.equal(plain(g.gs.adminRename('582941', '박점장', '박 점장')).name, '박 점장');
});

test("[인사] '승인 대기'를 손으로 '근무'로 바꾸면 앱에서 승인한 것처럼 처리해요. 안 되면 되돌리고 이유를 메모로", () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  g.gs.joinSubmit(joinForm());
  const hs = g.sheet('인사');
  const cT = colOf(hs, '상태');
  let r = g.gs.hrFind_('한신입', '승인 대기').row;
  hs.getRange(r, cT).setValue('근무');
  g.gs.onEdit({ range: hs.getRange(r, cT) });
  const p = g.gs.findStaff_('한신입');
  assert.ok(p && p.active, '[직원]에 들어가요');
  assert.equal(p.pin, '4826');
  assert.equal(hrRow(g, '한신입')['가입(임시)'], '', '임시 칸(비밀번호·폰)은 지워져요');
  assert.ok(monthRowOf(g, '2026-11', '한신입'));
  assert.deepEqual(plain(g.gs.joinStatus('한신입', NEWPHONE)), { state: 'ok' });
  // 안 되는 경우: 지점이 [매장] 탭에 없음
  g.gs.joinSubmit(joinForm({ name: '두신입', rrn: '960202-2345678', device: 'ffffffffffffffff', phone: '01077776666' }));
  r = g.gs.hrFind_('두신입', '승인 대기').row;
  hs.getRange(r, colOf(hs, '지점')).setValue('강남');
  hs.getRange(r, cT).setValue('근무');
  g.gs.onEdit({ range: hs.getRange(r, cT) });
  assert.equal(hrRow(g, '두신입')['상태'], '승인 대기');
  assert.match(hs.notes[r + ',' + cT], /승인하지 못했어요: 강남 지점이 \[매장\] 탭에 없어요/);
  assert.ok(!g.gs.findStaff_('두신입'));
});

test('예전 퇴사자와 이름만 같은 새 사람: 합치지 않고, 이름을 바꿔 승인해요. 신입 폰은 바뀐 이름을 알아봐요', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  // 예전 박퇴사(88년생)의 인사 기록
  const hs = g.sheet('인사');
  const rOld = g.gs.hrFind_('박퇴사').row;
  hs.getRange(rOld, colOf(hs, '주민번호')).setValue('8803031234567');
  g.gs.onEdit({ range: hs.getRange(rOld, colOf(hs, '주민번호')) });
  // 새 박퇴사(04년생)가 입사 등록
  g.gs.joinSubmit(joinForm({ name: '박퇴사', rrn: '040404-3456789', phone: '01055554444' }));
  const j = plain(g.gs.adminToday('582941').joins)[0];
  assert.deepEqual(j.prev, { store: '왕십리', end: '', birth: '88년생', other: true });
  assert.throws(() => g.gs.adminJoin('582941', '박퇴사', true), /이름만 같은 다른 사람이에요.*박퇴사B/);
  assert.equal(g.gs.findStaff_('박퇴사').active, false, '예전 줄을 살리지 않아요');
  assert.throws(() => g.gs.adminJoin('582941', '박퇴사', true, '김민우'), /이미 있는 이름/);
  g.gs.adminJoin('582941', '박퇴사', true, '박퇴사B');
  const nu = g.gs.findStaff_('박퇴사B');
  assert.ok(nu && nu.active);
  assert.equal(hrRow(g, '박퇴사B')['주민번호'], '040404-3******');
  assert.equal(hrRow(g, '박퇴사')['주민번호'], '880303-1******', '예전 사람 기록은 그대로');
  assert.equal(g.gs.findStaff_('박퇴사').active, false);
  // 신입 폰: 등록한 이름(박퇴사)으로 물어도 이 폰으로 등록된 새 이름을 알려줘요
  assert.deepEqual(plain(g.gs.joinStatus('박퇴사', NEWPHONE)), { state: 'ok', name: '박퇴사B' });
  // 같은 사람(생년월일 같음)이 다시 오면 예전처럼 한 줄에 이어 적어요
  g.setKst('2026-11-20 10:00');
  g.gs.adminRetire('582941', '박퇴사B', '2026-11-18', '자진 퇴사');
  assert.equal(g.gs.findStaff_('박퇴사B').active, false);
  g.gs.joinSubmit(joinForm({ name: '박퇴사B', rrn: '040404-3456789', phone: '01055554444', start: '2026-11-20' }));
  assert.equal(plain(g.gs.adminToday('582941').joins)[0].prev.other, false);
  g.gs.adminJoin('582941', '박퇴사B', true);
  assert.match(hrRow(g, '박퇴사B')['이동 기록'], /다시 입사\(왕십리\)/);
});

test('주민번호 전체 보기: [인사] 줄이 섞여서 가린 번호와 보관된 번호가 다르면 보여주지 않아요', () => {
  const g = v3();
  g.gs.hrSave('김민우', '0123', joinForm({ rrn: '900202-1357924' }));
  g.gs.hrSave('이지은', '5678', joinForm({ rrn: '950505-2468135' }));
  assert.equal(g.gs.adminHrRrn('582941', '김민우').rrn, '900202-1357924');
  const hs = g.sheet('인사');
  const cE = colOf(hs, '주민번호(암호)');
  const rk = g.gs.hrFind_('김민우').row, rl = g.gs.hrFind_('이지은').row;
  // 보이는 칸만 정렬해서 숨긴 암호 칸이 안 따라온 상황: 두 줄의 암호가 서로 바뀜
  const a = hs.getRange(rk, cE).getValue(), b = hs.getRange(rl, cE).getValue();
  hs.getRange(rk, cE).setValue(b);
  hs.getRange(rl, cE).setValue(a);
  assert.throws(() => g.gs.adminHrRrn('582941', '김민우'), /줄이 섞인 것 같아요/);
  // 되돌리면 다시 보여요. 가린 번호 칸이 지워졌으면 다시 채워요
  hs.getRange(rk, cE).setValue(a);
  hs.getRange(rl, cE).setValue(b);
  hs.getRange(rk, colOf(hs, '주민번호')).setValue('');
  assert.equal(g.gs.adminHrRrn('582941', '김민우').rrn, '900202-1357924');
  assert.equal(hrRow(g, '김민우')['주민번호'], '900202-1******');
});

/* ───── 결근으로 적힌 날의 요청, 요청만 보내고 안 나온 날, 자정 넘긴 퇴근, 휴무표 매장 칸 ───── */

test("지난 결근: '결근?'·'무단'으로 적힌 날은 14일 안이면 월차·무급으로 바꿔 달라고 요청할 수 있어요", () => {
  const g = v3();
  g.setKst('2026-11-18 10:00');
  g.gs.setMark_('2026-11-16', '김민우', () => '결근?');
  g.gs.setMark_('2026-11-17', '김민우', () => '무단결근'); // 사장님이 직접 적음
  // 결근? → 월차
  req(g, '김민우', '0123', 'off', { offType: '월차', date: '2026-11-16', reason: '몸이 안 좋았어요', to: 'admin' });
  // 무단 → 무급 (예전에는 '원래 근무가 없는 날'이라며 막혔어요)
  req(g, '김민우', '0123', 'off', { offType: '무급', date: '2026-11-17', reason: '연락을 못 했어요', to: 'admin' });
  const t = plain(g.gs.adminToday('582941'));
  const q1 = t.requests.find((x) => x.date === '2026-11-16'), q2 = t.requests.find((x) => x.date === '2026-11-17');
  assert.deepEqual([q1.kind, q1.mark, q2.kind, q2.mark], ['월차', '결근?', '무급', '무단결근'], '승인 카드에 그날 칸이 보여요');
  g.gs.adminRequest('582941', q1.id, true);
  g.gs.adminRequest('582941', q2.id, true);
  assert.deepEqual([mark(g, '김민우', '2026-11-16'), mark(g, '김민우', '2026-11-17')], ['월차', '무급']);
  // 결근으로 안 적힌 지난 날, 14일보다 오래된 날은 안 돼요
  assert.throws(() => req(g, '김민우', '0123', 'off', { offType: '월차', date: '2026-11-13', reason: 'x' }), /'결근'으로 적힌 날만/);
  g.gs.setMark_('2026-11-02', '김민우', () => '결근?');
  assert.throws(() => req(g, '김민우', '0123', 'off', { offType: '월차', date: '2026-11-02', reason: 'x' }), /14일 전부터/);
  assert.throws(() => req(g, '김민우', '0123', 'swap', { date: '2026-11-16', reason: 'x' }), /지난 날짜는 고를 수 없어요/);
});

test("요청만 보내고 안 나온 날: 거절·취소되면 그날 칸에 '결근?'이 적혀요. 밤 요약에 처리 안 된 요청이 나와요", () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g, { 김민우: '9002' });
  g.setKst('2026-11-16 09:30');
  req(g, '김민우', '0123', 'off', { date: '2026-11-16', reason: '갑자기 일이 생겨서', to: 'admin' });
  req(g, '이지은', '5678', 'off', { date: '2026-11-16', reason: '병원', to: 'admin' });
  g.setKst('2026-11-16 12:00');
  punch(g, '이지은', '5678', 'in'); // 이지은은 요청을 보냈지만 나왔어요
  g.setKst('2026-11-16 23:40');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-16'), '', '요청 처리를 기다리는 동안은 안 적어요');
  const sum = sentTo(g, 555).find((x) => /하루 마감 정리/.test(x));
  assert.match(sum, /날짜가 지났는데 처리 안 된 요청 2건/);
  assert.match(sum, /김민우 11\/16 휴무/);
  // 다음 날 사장님이 거절
  g.setKst('2026-11-17 09:00');
  const t = plain(g.gs.adminToday('582941'));
  g.gs.adminRequest('582941', t.requests.find((x) => x.name === '김민우').id, false);
  assert.equal(mark(g, '김민우', '2026-11-16'), '결근?');
  assert.match(sentTo(g, 9002).at(-1), /거절됐어요[\s\S]*휴무표에 '결근\?'으로 적혔어요/);
  g.gs.adminRequest('582941', t.requests.find((x) => x.name === '이지은').id, false);
  assert.equal(mark(g, '이지은', '2026-11-16'), '', '출근 기록이 있으면 안 적어요');
  // 본인이 다음 날 취소해도 같아요
  const g2 = v3();
  g2.setKst('2026-11-16 09:30');
  req(g2, '김민우', '0123', 'off', { date: '2026-11-16', reason: '일', to: 'admin' });
  g2.setKst('2026-11-17 09:00');
  g2.gs.cancelRequest('김민우', '0123', reqRows(g2)[0][0]);
  assert.equal(mark(g2, '김민우', '2026-11-16'), '결근?');
  // 앞날 요청을 취소한 건 상관없어요
  req(g2, '김민우', '0123', 'off', { date: '2026-11-19', reason: '일', to: 'admin' });
  g2.gs.cancelRequest('김민우', '0123', reqRows(g2).at(-1)[0]);
  assert.equal(mark(g2, '김민우', '2026-11-19'), '');
});

test("조퇴·외출을 보내 놓고 안 나온 날: 나중에 승인해도 그날 칸에 '결근?'이 적히고 사장님·본인이 알아요. 나온 날과 마감 전 승인은 그대로예요", () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g, { 김민우: '9002', 이지은: '9003' });
  g.gs.setSetting_('위치확인', '안함');
  const early = (name, pin, extra) => { req(g, name, pin, 'early', { date: '2026-11-16', earlyType: '조퇴', reason: '병원', to: 'admin', ...extra }); return reqRows(g).at(-1)[0]; };
  const ok = (id) => plain(g.gs.adminRequest('582941', id, true, true)).doneNote;
  g.setKst('2026-11-16 08:30');
  const a = early('김민우', '0123', { time: '16:00' }); // 아침에 조퇴를 보내 놓고 안 나왔어요
  const b = early('이지은', '5678', { earlyType: '외출', time: '14:00', time2: '15:00' }); // 외출도 같아요
  const c = early('박점장', '246813', { time: '16:00' }); // 나온 사람
  g.setKst('2026-11-16 10:00');
  punch(g, '박점장', '246813', 'in');
  g.setKst('2026-11-16 23:40');
  g.gs.checkMissing();
  assert.deepEqual(['김민우', '이지은', '박점장'].map((n) => mark(g, n, '2026-11-16')), ['', '', ''], '요청 처리를 기다리는 동안은 안 적어요');
  g.setKst('2026-11-17 09:00');
  assert.match(ok(a), /그날 출퇴근 기록이 없어서 휴무표에 '결근\?'으로 적었어요/);
  assert.match(sentTo(g, 9002).at(-1), /조퇴 요청이 승인됐어요[\s\S]*휴무표에 '결근\?'으로 적혔어요/);
  assert.match(ok(b), /결근\?/);
  assert.equal(ok(c), '', '나온 날은 예전 그대로');
  assert.deepEqual(['김민우', '이지은', '박점장'].map((n) => mark(g, n, '2026-11-16')), ['결근?', '결근?', '']);
  assert.deepEqual(plain(g.gs.adminIssues('582941', '')).absent.map((x) => x.name).sort(), ['김민우', '이지은', '최유나'], '[확인할 것]에 떠요(최유나는 아무 요청 없이 안 나온 사람)');
  // 그날 마감 전에 승인하면 그때는 안 적고, 밤 마감이 적어요
  g.setKst('2026-11-17 09:30');
  const d = early('김민우', '0123', { date: '2026-11-17', time: '16:00' });
  assert.equal(ok(d), '');
  assert.equal(mark(g, '김민우', '2026-11-17'), '');
  g.setKst('2026-11-17 23:40');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-17'), '결근?');
});

test('자정을 넘겨 퇴근하면 어제 줄에 적고, 조퇴로 보지 않아요', () => {
  const g = v3();
  g.setKst('2026-11-16 11:55');
  punch(g, '이지은', '5678', 'in'); // 가산 12:00~21:00
  g.setKst('2026-11-17 00:20');
  const r = punch(g, '이지은', '5678', 'out');
  assert.equal(r.prevDay, '2026-11-16');
  assert.deepEqual([r.early, r.work], [0, 12 * 60 + 25], '조퇴 0분, 근무 12시간 25분');
  const log = g.sheet('출퇴근기록');
  const rows = [];
  for (let i = 2; i <= log.getLastRow(); i++) if (log.rowDisplay(i)[2] === '이지은') rows.push(log.rowDisplay(i));
  assert.equal(rows.length, 1, '오늘 줄을 새로 만들지 않아요');
  assert.deepEqual([rows[0][0], rows[0][5], rows[0][6]], ['2026-11-16', '11:55', '00:20']);
  assert.ok(!Number(rows[0][8]), '조퇴 칸은 0(빈칸)');
  assert.equal(g.gs.getToday('이지은').tOut, '', '오늘(11/17) 기록은 비어 있어요');
  assert.equal(g.gs.getHome('이지은', '5678').missingOut, null, '어제 퇴근 누락 안내도 없어요');
  // 어제 출근이 없으면 예전처럼 오늘 줄에(출근 기록 없음)
  g.setKst('2026-11-17 00:30');
  const r2 = punch(g, '김민우', '0123', 'out');
  assert.equal(r2.prevDay, '');
  assert.equal(r2.today.date, '2026-11-17');
  // 정정으로 '퇴근 00:20'을 넣어도 조퇴가 아니에요
  assert.deepEqual(plain(g.gs.calc_('12:00', '21:00', '11:55', '00:20', 10000, 0)), { late: 0, early: 0, work: 745, deduct: 0 });
  assert.equal(g.gs.calc_('12:00', '21:00', '11:55', '20:00', 10000, 0).early, 60, '보통 조퇴는 그대로');
});

test('출근 전에 누른 퇴근은 출근을 찍으면 지워요(자정 넘긴 근무로 읽혀 23시간 넘게 일한 걸로 적히지 않게)', () => {
  const g = fresh();
  g.gs.setSetting_('퇴근확인', '함'); // 퇴근 안 찍음 알림·안내를 켠 가게
  g.setKst('2026-11-16 09:55');
  punch(g, '김민우', '0123', 'out'); // 출근 버튼 옆 퇴근을 잘못 누름
  g.setKst('2026-11-16 09:56');
  const r = punch(g, '김민우', '0123', 'in');
  assert.equal(r.work, null, '근무시간은 퇴근을 찍어야 나와요');
  const log = g.sheet('출퇴근기록');
  assert.equal(log.getLastRow(), 2, '같은 줄이에요');
  const row = log.rowDisplay(2);
  assert.deepEqual([row[5], row[6], row[9], row[12]], ['09:56', '', '', ''], '출근 09:56, 퇴근·근무·퇴근거리는 비워요');
  assert.match(row[13], /출근 전에 찍은 퇴근 09:55 지움/);
  // 밤 마감: 퇴근 안 찍음으로 나와요
  g.setKst('2026-11-16 23:40');
  g.gs.MEMO_ = {};
  const res = plain(g.gs.dailyClose_(g.gs.settings_(), '2026-11-16', { dry: true }));
  assert.ok(res.noOut.some((x) => /김민우/.test(x)), res.text);
});

test('새 폰 출근 시도를 처음 누른 시각으로 나중에 적어도, 그 시각보다 늦게 찍은 진짜 퇴근은 지우지 않아요', () => {
  const g = fresh();
  g.setKst('2026-11-16 09:58');
  punch(g, '김민우', '0123', 'in'); // 이 폰(iPhone)이 등록돼요
  g.setKst('2026-11-16 20:00');
  punch(g, '김민우', '0123', 'out');
  g.setKst('2026-11-17 09:58');
  assert.throws(() => punch(g, '김민우', '0123', 'in', NEAR, 'n0n0n0n0n0n0n0n0', 'Android 크롬'), /등록된 폰이 아니에요/);
  g.setKst('2026-11-17 21:00');
  punch(g, '김민우', '0123', 'out'); // 예전 폰으로 퇴근만 찍었어요
  g.setKst('2026-11-17 21:30');
  const r = plain(g.gs.adminTryPunch('582941', '김민우'));
  assert.equal(r.tried.time, '09:58');
  const log = g.sheet('출퇴근기록');
  let row = null;
  for (let i = 2; i <= log.getLastRow(); i++) { const v = log.rowDisplay(i); if (v[0] === '2026-11-17' && v[2] === '김민우') row = v; }
  assert.deepEqual([row[5], row[6], row[9]], ['09:58', '21:00', String(21 * 60 - (9 * 60 + 58))], '출근 09:58, 퇴근 21:00 그대로, 근무시간도 계산돼요');
  assert.doesNotMatch(row[13], /지움/);
});

test('휴무표 매장 칸: setup이 예전 매장 이름을 지금 이름으로 바꾸고, [직원] 탭과 다른 줄은 지금 매장 묶음으로 옮겨요', () => {
  const g = v3();
  g.sheet('매장').getRange(4, 1, 1, 3).setValues([['사무실(왕)', '10:00', '19:00']]);
  g.sheet('직원').getRange(7, 1, 1, 2).setValues([['오사무', '사무실(왕)']]);
  g.gs.setup();
  const nov = g.sheet('26.11');
  // 예전 이름으로 적힌 줄(옮겨 오기 전 시트에서 가져온 것처럼)
  const oh = monthRowOf(g, '2026-11', '오사무');
  nov.getRange(oh.r, 2).setValue('사무실(영)');
  // 이지은은 [직원] 탭에서는 가산인데 휴무표에는 왕십리로 적혀 있음
  const lee = monthRowOf(g, '2026-11', '이지은');
  nov.getRange(lee.r, 2).setValue('왕십리');
  g.gs.setMark_('2026-11-10', '이지은', () => '휴무');
  g.gs.setup();
  assert.equal(monthRowOf(g, '2026-11', '오사무').v[1], '사무실(왕)');
  const lee2 = monthRowOf(g, '2026-11', '이지은');
  assert.equal(lee2.v[1], '가산');
  assert.equal(mark(g, '이지은', '2026-11-10'), '휴무', '기록째 옮겨요');
  assert.ok(lee2.r > monthRowOf(g, '2026-11', '박점장').r, '가산 묶음(왕십리 아래)으로');
  // 지난달 탭은 그때 매장 그대로 둬요
  g.gs.adminMakeMonth('582941', '2026-10');
  const oct = g.sheet('26.10');
  oct.getRange(monthRowOf(g, '2026-10', '이지은').r, 2).setValue('왕십리');
  g.gs.setup();
  assert.equal(monthRowOf(g, '2026-10', '이지은').v[1], '왕십리');
});

/* ───── 근무자: 결근? 띠와 알림, 내 월차 내역, 승인된 휴무 취소 요청 ───── */

test("결근?이 적히면 본인에게 알리고, 첫 화면에 '일했어요 / 못 나왔어요' 띠를 보여줘요(요청을 보내면 사라져요)", () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g, { 김민우: '9002' });
  g.setKst('2026-11-16 23:40');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-16'), '결근?');
  const dm = sentTo(g, 9002).find((t) => /휴무표에 '결근\?'으로 적혔어요/.test(t));
  assert.ok(dm, '본인에게 알림');
  assert.match(dm, /11\/16\(월\) 출퇴근 기록이 없어요[\s\S]*11\/30까지/);
  g.setKst('2026-11-17 09:30');
  let h = plain(g.gs.getHome('김민우', '0123'));
  assert.deepEqual(h.absent, [{ date: '2026-11-16', dow: '월', until: '2026-11-30' }]);
  assert.equal(plain(g.gs.getHome('김민우', '9999')).absent, undefined, '비밀번호가 틀리면 안 보여줘요');
  // 사장님이 직접 적은 '무단'은 띠에 안 넣어요
  g.gs.setMark_('2026-11-13', '김민우', () => '무단');
  assert.equal(plain(g.gs.getHome('김민우', '0123')).absent.length, 1);
  // 무급으로 바꿔 달라고 요청하면 띠에서 빠져요
  req(g, '김민우', '0123', 'off', { offType: '무급', date: '2026-11-16', reason: '아팠어요', to: 'admin' });
  h = plain(g.gs.getHome('김민우', '0123'));
  assert.deepEqual(h.absent, []);
  // 14일이 지난 결근?은 띠에 안 나와요(요청도 못 보내요)
  g.gs.setMark_('2026-11-02', '김민우', () => '결근?');
  assert.deepEqual(plain(g.gs.getHome('김민우', '0123')).absent, []);
  // 신청 화면에 보여줄 남은 개수
  assert.ok('monthly' in h.leave && 'sub' in h.leave);
});

test('내 월차 내역: 달마다 받은 것·쓴 날·남은 것·만근을 직원이 직접 봐요', () => {
  const g = v3();
  g.setKst('2026-11-20 10:00');
  g.gs.adminMakeMonth('582941', '2026-10');
  g.gs.setMark_('2026-10-14', '김민우', () => '월차');
  g.gs.setMark_('2026-11-05', '김민우', () => '9월차');
  g.gs.setMark_('2026-11-12', '김민우', () => '월차');
  // 수식은 가짜 시트가 계산을 못 해서, 시트가 계산해 둔 값처럼 적어 둬요
  const nov = g.sheet('26.11');
  const r = monthRowOf(g, '2026-11', '김민우').r;
  nov.getRange(r, 7, 1, 2).setValues([[1, 2]]); // 부여 1, 잔여 2
  nov.getRange(r, 10).setValue('아님: 11/17 결근?');
  const L = plain(g.gs.getLeave('김민우', '0123', ''));
  assert.equal(L.year, '2026');
  const m10 = L.months.find((m) => m.m === 10), m11 = L.months.find((m) => m.m === 11);
  assert.deepEqual([m10.used, m10.dates], [1, [14]]);
  assert.deepEqual([m11.used, m11.dates, m11.grant, m11.left, m11.full], [2, [5, 12], 1, 2, '아님: 11/17 결근?']);
  assert.equal(L.left, 2, '지금 남은 월차는 이번 달 잔여');
  assert.equal(L.month, 11);
  assert.throws(() => g.gs.getLeave('김민우', '9999', ''), /비밀번호가 틀렸어요/);
});

test('승인된 휴무 취소 요청: 승인되면 그날 칸이 비워지고, 대체휴무였으면 쓴 것도 되돌려요', () => {
  const g = v3();
  tgOn(g, { 김민우: '9002' });
  g.setKst('2026-11-16 10:00');
  g.gs.setMark_('2026-11-25', '김민우', () => '월차');
  g.gs.addSub_('2026-11-01', '이지은', '적립', 1, '휴무날 출근');
  req(g, '이지은', '5678', 'off', { offType: '대체', date: '2026-11-26', reason: '쉬고 싶어요', to: 'admin' });
  g.gs.adminRequest('582941', reqRows(g)[0][0], true);
  assert.equal(mark(g, '이지은', '2026-11-26'), '대체');
  assert.equal(g.gs.subBalance_('이지은').left, 0);
  // 취소 요청
  req(g, '김민우', '0123', 'cancel', { date: '2026-11-25', to: 'admin' });
  req(g, '이지은', '5678', 'cancel', { date: '2026-11-26', to: 'admin' });
  assert.throws(() => req(g, '김민우', '0123', 'cancel', { date: '2026-11-25' }), /이미 보냈어요/);
  assert.throws(() => req(g, '김민우', '0123', 'cancel', { date: '2026-11-24' }), /승인된 휴무\(휴무·월차·반차·대체·무급\)가 아니에요/);
  const t = plain(g.gs.adminToday('582941'));
  const q1 = t.requests.find((x) => x.name === '김민우'), q2 = t.requests.find((x) => x.name === '이지은' && x.kind === '취소');
  assert.deepEqual([q1.kind, q1.what], ['취소', '월차 취소']);
  g.gs.adminRequest('582941', q1.id, true);
  g.gs.adminRequest('582941', q2.id, true);
  assert.equal(mark(g, '김민우', '2026-11-25'), '');
  assert.equal(mark(g, '이지은', '2026-11-26'), '');
  assert.equal(g.gs.subBalance_('이지은').left, 1, '대체휴무가 되돌아와요');
  assert.match(sentTo(g, 9002).at(-1), /휴무 취소 요청이 승인됐어요[\s\S]*월차 취소/);
  // 그 사이 사장님이 칸을 다른 걸로 바꿨으면 승인이 막혀요
  g.gs.setMark_('2026-11-27', '김민우', () => '휴무');
  req(g, '김민우', '0123', 'cancel', { date: '2026-11-27', to: 'admin' });
  g.gs.setMark_('2026-11-27', '김민우', () => '반차');
  const q3 = plain(g.gs.adminToday('582941')).requests.find((x) => x.date === '2026-11-27');
  assert.throws(() => g.gs.adminRequest('582941', q3.id, true), /이미 "반차"\(으\)로 바뀌어 있어요/);
  // 지난 날짜는 취소 요청을 못 보내요
  g.gs.setMark_('2026-11-10', '김민우', () => '휴무');
  assert.throws(() => req(g, '김민우', '0123', 'cancel', { date: '2026-11-10' }), /지난 날짜의 휴무는 취소할 수 없어요/);
});

test('휴무 취소를 그날이 지나 승인: 일했으면 밤 마감이 쌓은 대체휴무를 되돌리고, 안 나왔으면 승인이 막혀요', () => {
  const D = '2026-11-25'; // 수요일(김민우가 근무하는 요일)
  // was: 그날 칸의 휴무 · at: 취소 요청을 보낸 때 · work: 그날 출근했는지 · hol: 그날이 공휴일이고 공휴일 출근도 쌓는 가게
  const sent = (was, { at = D + ' 09:00', work = true, hol = false } = {}) => {
    const g = v3();
    if (hol) { g.gs.setSetting_('공휴일추가', D + ' 회사창립일'); g.gs.setSetting_('대체휴무적립', '휴무날·공휴일'); }
    g.setKst('2026-11-16 10:00');
    if (was === '대체') { // 남은 대체휴무 1일을 그날 쓰기로 승인
      g.gs.addSub_('2026-11-01', '김민우', '적립', 1, '휴무날 출근');
      req(g, '김민우', '0123', 'off', { offType: '대체', date: D, reason: '쉬고 싶어요', to: 'admin' });
      g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true);
    } else g.gs.setMark_(D, '김민우', () => was);
    g.setKst(at);
    req(g, '김민우', '0123', 'cancel', { date: D, to: 'admin' });
    const id = reqRows(g).at(-1)[0];
    if (work) {
      g.setKst(D + ' 09:58');
      punch(g, '김민우', '0123', 'in');
      g.setKst(D + ' 20:01');
      punch(g, '김민우', '0123', 'out');
    }
    return {
      g, left: () => { g.gs.MEMO_ = {}; return g.gs.subBalance_('김민우').left; },
      close: () => { g.setKst(D + ' 23:35'); g.gs.checkMissing(); },
      decide: (ok, when = '2026-11-26 10:00') => { g.setKst(when); g.gs.adminRequest('582941', id, ok); },
    };
  };
  // 나와서 일한 날: 승인하면 보통 근무일이라 마감이 '쉬는 날 출근'으로 쌓은 1일을 되돌려요
  for (const was of ['월차', '휴무']) {
    const a = sent(was);
    a.close();
    assert.equal(a.left(), 1, was + ': 승인 전에는 쉬는 날 출근이라 쌓여요');
    a.decide(true);
    assert.deepEqual([mark(a.g, '김민우', D), a.left()], ['', 0], was + ': 하루를 두 번 받지 않아요');
    assert.match(a.g.sheet('대체휴무').rowDisplay(3).join('|'), /2026-11-25\|김민우\|적립\|-1\|휴무 취소 승인으로 적립 취소/);
  }
  // 대체로 쉬려던 날: 쓴 1일은 돌아오고(1), 쌓인 1일은 없어져요
  const b = sent('대체');
  b.close();
  b.decide(true);
  assert.deepEqual([mark(b.g, '김민우', D), b.left()], ['', 1]);
  // 되돌린 날은 '이미 쌓은 날'이 아니에요(다시 쉬는 날이 되면 쌓을 수 있어요)
  assert.equal(b.g.gs.addSubOnce_(D, '김민우', 1, '휴무날 출근'), true);
  assert.equal(b.g.gs.addSubOnce_(D, '김민우', 1, '휴무날 출근'), false);
  // 안 나온 날: 승인하면 쉰 휴가가 되돌아오니까 막아요. 거절하면 칸은 그대로예요
  for (const was of ['월차', '대체']) {
    const c = sent(was, { at: D + ' 22:00', work: false });
    c.close();
    assert.throws(() => c.decide(true, D + ' 23:50'), /그날 출근 기록이 없어요/, was + ': 밤 마감 뒤면 그날 밤에도 막아요');
    assert.throws(() => c.decide(true), /11\/25\(수\)이 이미 지났는데 그날 출근 기록이 없어요\. 일했으면 출근 기록을 먼저 넣고, 안 나왔으면 이 요청은 거절해 주세요\./);
    assert.deepEqual([mark(c.g, '김민우', D), c.left()], [was, 0]);
    c.decide(false);
    assert.deepEqual([mark(c.g, '김민우', D), c.left()], [was, 0], was + ': 거절하면 쉰 날 그대로');
  }
  // 그날 밤 마감 전에 승인하면 예전 그대로예요: 일한 날은 안 쌓이고, 안 나왔으면 마감이 '결근?'을 적어요
  const d = sent('월차');
  d.decide(true, D + ' 21:00');
  d.close();
  assert.deepEqual([mark(d.g, '김민우', D), d.left()], ['', 0]);
  const e = sent('월차', { at: D + ' 09:00', work: false });
  e.decide(true, D + ' 09:30');
  e.close();
  assert.equal(mark(e.g, '김민우', D), '결근?');
  // 반차는 반만 쉬는 날이라 마감이 안 쌓아요: 사장님이 그날 몫으로 직접 적어 준 대체휴무는 안 건드려요
  const i = sent('반차');
  i.close();
  assert.equal(i.left(), 0);
  i.g.gs.addSub_(D, '김민우', '적립', 1, '행사 도와줘서');
  i.decide(true);
  assert.deepEqual([mark(i.g, '김민우', D), i.left()], ['', 1]);
  // 일했는데 거절하면 쉬는 날 출근이 맞아서 쌓인 1일이 남아요
  const f = sent('월차');
  f.close();
  f.decide(false);
  assert.deepEqual([mark(f.g, '김민우', D), f.left()], ['월차', 1]);
  // 공휴일 출근도 쌓는 가게의 공휴일: 근무일이 돼도 쌓이는 날이라 그대로 둬요
  const h = sent('월차', { hol: true });
  h.close();
  h.decide(true);
  assert.deepEqual([mark(h.g, '김민우', D), h.left()], ['', 1]);
});

test("휴무표에 손으로 적은 '대체'(장부에 '사용'이 없어요)는 취소를 승인해도 대체휴무가 공짜로 안 생겨요", () => {
  const g = v3();
  g.setKst('2026-11-16 10:00');
  g.gs.setMark_('2026-11-25', '김민우', () => '대체');
  req(g, '김민우', '0123', 'cancel', { date: '2026-11-25', to: 'admin' });
  g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true);
  assert.equal(mark(g, '김민우', '2026-11-25'), '');
  assert.equal(g.gs.subBalance_('김민우').left, 0);
  assert.equal(g.sheet('대체휴무').getLastRow(), 1, "'사용 -1' 줄을 안 적어요");
});

test('쉬는 날 맡은 대타를 밤 마감 뒤에 승인해도 대체휴무가 안 남아요(마감 전에 승인한 것과 같아요)', () => {
  const run = (late) => {
    const g = v3();
    g.setKst('2026-11-16 10:00');
    req(g, '박점장', '246813', 'swap', { date: '2026-11-21', reason: '집안일', to: 'admin' }); // 토요일: 김민우는 쉬는 요일
    const id = reqRows(g).at(-1)[0];
    g.gs.takeSwap('김민우', '0123', id);
    if (!late) g.gs.adminRequest('582941', id, true);
    g.setKst('2026-11-21 09:58');
    punch(g, '김민우', '0123', 'in');
    g.setKst('2026-11-21 20:01');
    punch(g, '김민우', '0123', 'out');
    g.setKst('2026-11-21 23:35');
    g.gs.checkMissing();
    const mid = g.gs.subBalance_('김민우').left;
    g.setKst('2026-11-22 10:00');
    if (late) g.gs.adminRequest('582941', id, true);
    assert.equal(mark(g, '김민우', '2026-11-21'), '대타');
    g.gs.MEMO_ = {};
    return [mid, g.gs.subBalance_('김민우').left];
  };
  assert.deepEqual(run(false), [0, 0]);
  assert.deepEqual(run(true), [1, 0], '승인하면 보통 근무일이라 쌓인 1일을 되돌려요');
  // 원래 근무하는 날이던 사람(최유나)의 대타: 사장님이 그날 몫으로 직접 적어 준 대체휴무는 안 건드려요
  const g = v3();
  g.setKst('2026-11-16 10:00');
  req(g, '박점장', '246813', 'swap', { date: '2026-11-21', reason: '집안일', to: 'admin' });
  const id = reqRows(g).at(-1)[0];
  g.gs.takeSwap('최유나', '1357', id);
  g.setKst('2026-11-22 10:00');
  g.gs.addSub_('2026-11-21', '최유나', '적립', 1, '두 매장을 봐 줘서');
  g.gs.adminRequest('582941', id, true);
  assert.equal(mark(g, '최유나', '2026-11-21'), '대타 왕십리');
  g.gs.MEMO_ = {};
  assert.equal(g.gs.subBalance_('최유나').left, 1);
});

test('사장님이 [근무표]에서 일한 쉬는 날을 근무하는 날로 바꾸면 그날 쌓인 대체휴무를 되돌리고 말해 줘요', () => {
  const worked = (name, pin, was, hol) => {
    const g = v3();
    if (hol) { g.gs.setSetting_('공휴일추가', '2026-11-21 회사창립일'); g.gs.setSetting_('대체휴무적립', '휴무날·공휴일'); }
    g.gs.setMark_('2026-11-21', name, () => was);
    if (was === '대체') { g.gs.addSub_('2026-11-01', name, '적립', 1, '휴무날 출근'); g.gs.addSub_('2026-11-21', name, '사용', 1, '대체휴무 신청 승인'); }
    g.setKst('2026-11-21 09:58');
    punch(g, name, pin, 'in');
    g.setKst('2026-11-21 20:01');
    punch(g, name, pin, 'out');
    g.setKst('2026-11-21 23:35');
    g.gs.checkMissing();
    g.setKst('2026-11-22 10:00');
    return { g, set: (v) => g.gs.adminSetMark('582941', '2026-11', name, 21, v, was).done, left: () => { g.gs.MEMO_ = {}; return g.gs.subBalance_(name).left; } };
  };
  // 박점장은 토요일이 근무하는 요일이에요: 지우기·반차는 근무하는 날
  for (const v of ['', '반차']) {
    const a = worked('박점장', '246813', '휴무');
    assert.equal(a.left(), 1);
    assert.match(a.set(v), /쌓였던 대체휴무 1일을 되돌렸어요\(남은 대체휴무 0일\)\./);
    assert.equal(a.left(), 0);
  }
  // 대체 → 지우기: 쓴 1일은 돌아오고 쌓인 1일은 없어져요. 남은 일수는 두 말이 같아요
  const b = worked('박점장', '246813', '대체');
  assert.equal(b.left(), 1);
  assert.match(b.set(''), /쓴 대체휴무 1일을 되돌렸어요\(남은 대체휴무 1일\)\. 쌓였던 대체휴무 1일을 되돌렸어요\(남은 대체휴무 1일\)\./);
  assert.equal(b.left(), 1);
  // 아직 쉬는 날이면 그대로 둬요: 다른 쉬는 말로 바꿈, 요일로 쉬는 날(김민우 토요일)의 칸 지우기
  const c = worked('박점장', '246813', '휴무');
  assert.doesNotMatch(c.set('월차'), /되돌렸어요/);
  assert.equal(c.left(), 1);
  const d = worked('김민우', '0123', '휴무');
  assert.doesNotMatch(d.set(''), /되돌렸어요/);
  assert.equal(d.left(), 1);
  // 원래 근무하는 날(반차는 반만 쉬는 날)이면 사장님이 직접 적어 준 대체휴무를 안 건드려요
  const w = worked('박점장', '246813', '반차');
  assert.equal(w.left(), 0, '반차 날은 마감이 안 쌓아요');
  w.g.gs.addSub_('2026-11-21', '박점장', '적립', 1, '행사 도와줘서');
  assert.doesNotMatch(w.set(''), /되돌렸어요/);
  assert.equal(w.left(), 1);
  // 공휴일 출근도 쌓는 가게의 공휴일은 근무일이어도 쌓이는 날이에요
  const e = worked('박점장', '246813', '휴무', true);
  assert.doesNotMatch(e.set(''), /되돌렸어요/);
  assert.equal(e.left(), 1);
});

test('[근무표]에서 잘못 눌러 없어진 대체휴무는, 그날을 다시 쉬는 날로 바꾸면 되돌린 만큼 다시 쌓여요', () => {
  // 11/21(토)에 일하고 밤 마감이 끝난 뒤, 일요일에 사장님이 [근무표]에서 바꿔요. set = [결과 글, 남은 대체휴무]
  const after = (g, name) => {
    const left = () => { g.gs.MEMO_ = {}; return g.gs.subBalance_(name).left; };
    return { g, left, set: (v) => [g.gs.adminSetMark('582941', '2026-11', name, 21, v).done, left()] };
  };
  const work = (g, name, pin, out = '20:01') => {
    g.setKst('2026-11-21 09:58');
    punch(g, name, pin, 'in');
    g.setKst('2026-11-21 ' + out);
    punch(g, name, pin, 'out');
    g.setKst('2026-11-21 23:35');
    g.gs.checkMissing();
    g.setKst('2026-11-22 10:00');
  };
  const worked = (was, out) => { // 박점장은 토요일이 근무하는 요일이에요
    const g = v3();
    if (was) g.gs.setMark_('2026-11-21', '박점장', () => was);
    work(g, '박점장', '246813', out);
    return after(g, '박점장');
  };
  const again = /되돌렸던 대체휴무 1일을 다시 쌓았어요\(남은 대체휴무 1일\)\./;
  // 잘못 눌렀다가 되돌리기: 몇 번을 해도 처음 그대로 1일
  const a = worked('휴무');
  assert.equal(a.left(), 1);
  for (const [wrong, back] of [['', '휴무'], ['결근', '월차'], ['반차', '휴무']]) {
    assert.equal(a.set(wrong)[1], 0, wrong);
    const [done, n] = a.set(back);
    assert.match(done, again);
    assert.equal(n, 1, back);
  }
  assert.doesNotMatch(a.set('무급')[0], /다시 쌓았어요/, '쉬는 날끼리 바꾸면 쌓인 그대로');
  assert.equal(a.left(), 1);
  assert.equal(a.g.gs.addSubOnce_('2026-11-21', '박점장', 1, '휴무날 출근'), false, '마감이 또 돌아도 두 번 안 쌓여요');
  a.set('');
  assert.equal(a.set('결근')[1], 0, '근무하는 날끼리 바꾸면 안 쌓여요');
  // 그사이 사장님이 장부에 직접 적립을 적었으면 또 쌓지 않아요
  a.g.gs.addSub_('2026-11-21', '박점장', '적립', 1, '사장님이 적음');
  assert.equal(a.set('휴무')[1], 1);
  a.set('');
  // 그사이 사장님이 그날 출근 기록을 지웠으면(시트) 일한 날이 아니라서 안 쌓여요
  const log = a.g.sheet('출퇴근기록');
  log.getRange(a.g.gs.findLog_(log, '2026-11-21', '박점장').row, 6, 1, 2).setValues([['', '']]);
  assert.equal(a.set('휴무')[1], 0);
  // 지웠다가 '대체'로: 다시 쌓은 1일을 그날 쓴 거예요
  const b = worked('휴무');
  b.set('');
  const [done, n] = b.set('대체');
  assert.match(done, /대체휴무 1일을 쓴 걸로 적었어요\(남은 대체휴무 0일\)\. 되돌렸던 대체휴무 1일을 다시 쌓았어요\(남은 대체휴무 0일\)\./);
  assert.equal(n, 0);
  // 4시간이 안 돼서 0.5일이 쌓였던 날은 0.5일만
  const c = worked('휴무', '13:00');
  assert.deepEqual([c.left(), c.set('')[1], c.set('휴무')[1]], [0.5, 0, 0.5]);
  // 되돌린 적이 없는 날(처음부터 근무일)은 쉬는 날로 바꿔도 저절로 안 쌓여요
  const d = worked('');
  const [plainDone, none] = d.set('휴무');
  assert.doesNotMatch(plainDone, /쌓았어요/);
  assert.equal(none, 0);
  // 대타를 잘못 승인해서 0일이 된 날도 휴무로 되돌리면 돌아와요(김민우는 토요일이 쉬는 요일)
  const g = v3();
  g.setKst('2026-11-16 10:00');
  req(g, '박점장', '246813', 'swap', { date: '2026-11-21', reason: '집안일', to: 'admin' });
  const id = reqRows(g).at(-1)[0];
  g.gs.takeSwap('김민우', '0123', id);
  work(g, '김민우', '0123');
  g.gs.adminRequest('582941', id, true);
  const e = after(g, '김민우');
  assert.equal(e.left(), 0);
  const [swapDone, back] = e.set('휴무');
  assert.match(swapDone, again);
  assert.equal(back, 1);
});

test('예전 휴무표 가져오기(검토에서 나온 것): 퇴사 뒤 빈 줄, 같은 이름 두 줄, 중간에 빠진 달, 다시 가져오기', () => {
  const g = v3();
  g.gs.setSetting_('앱시작일', '');
  g.setKst('2026-11-20 10:00');
  const build = (edit) => oldFile(g, [
    oldBlock(2026, 1, [
      { store: '왕십리', name: '김민우', days: { 3: '휴무', 9: '12월차', ...(edit ? { 20: '10월차', 22: '11월차' } : { 14: '휴무' }) } },
      { store: '왕십리', name: '한퇴사', days: { 4: '휴무', 20: '퇴사' } },
      { store: '왕십리', name: '박두줄', days: { 2: '휴무', 5: '월차' } },
      { store: '가산', name: '박두줄', days: { 15: '휴무', 20: '월차', 25: '무단' } }, // 달 중간에 옮겨서 줄이 둘
      { store: '가산', name: '이지은', days: { 6: '휴무' } },
    ]),
    oldBlock(2026, 2, [
      { store: '왕십리', name: '김민우', days: { 2: '휴무' } },
      { store: '왕십리', name: '한퇴사' }, // 퇴사했는데 달 틀을 복사하면서 따라온 빈 줄
      { store: '가산', name: '박두줄', days: { 3: '휴무' } },
      // 이지은은 2월 묶음에 없음(중간에 빠진 달)
    ]),
    oldBlock(2026, 3, [
      { store: '왕십리', name: '김민우', days: { 7: '휴무' } },
      { store: '왕십리', name: '한퇴사' },
      { store: '가산', name: '박두줄', days: { 9: '휴무' } },
      { store: '가산', name: '이지은', days: { 10: '월차' } },
    ]),
  ]);
  build(false);
  const v = plain(g.gs.adminImportPreview('582941', OLD_URL, '2026'));
  assert.equal(v.dups, 1, '같은 이름 두 줄을 알려줘요');
  assert.deepEqual([v.people.gone, v.people.notInStaff], [1, ['박두줄']], '한퇴사는 퇴사자로(빈 줄이 남아 있어도)');
  assert.deepEqual(v.months.map((m) => m.people), [4, 2, 3], '2·3월에 한퇴사 빈 줄은 안 넣어요');
  importAll(g);
  // 같은 이름 두 줄: 한 줄로 합치고(나중 줄 매장), 둘째 줄 기록도 들어가요
  const two = monthCells(g, '2026-01', '박두줄');
  assert.deepEqual([two.row[1], two.row[10 + 1], two.row[10 + 4], two.row[10 + 14], two.row[10 + 19], two.row[10 + 24]], ['가산', '휴무', '월차', '휴무', '월차', '무단']);
  assert.ok(!monthCells(g, '2026-02', '한퇴사') && !monthCells(g, '2026-03', '한퇴사'));
  assert.deepEqual([hrRow(g, '한퇴사')['상태'], hrRow(g, '한퇴사')['퇴사일']], ['퇴사', '2026-01-20']);
  // 중간에 빠진 달: 3월 이월 칸에 1월 말 잔여(부여 1 − 사용 0 = 1)를 숫자로 적어 이어 줘요
  const lee3 = monthCells(g, '2026-03', '이지은');
  assert.equal(lee3.raw[5], 1, '빠진 달 다음 달 이월 = 그때까지의 잔여');
  assert.match(String(lee3.raw[6]), /'26.02'/, '부여는 수식(2월에 줄이 없어서 0)');
  assert.equal(plain(g.gs.oldLoad_(OLD_URL, '2026')).people['이지은'].left, 0, '예상 잔여 = 1 + 0 − 1');
  const done = plain(g.gs.adminImportFinish('582941', OLD_URL, '2026')).done;
  assert.equal(done.kept, 0, '가져오기가 넣은 이월 숫자는 직접 적은 숫자로 세지 않아요');
  // 예전 파일을 고친 뒤 다시 가져오기: 1/14 휴무를 지우고, 작년 월차 2개를 더 씀
  build(true);
  const v2 = plain(g.gs.adminImportPreview('582941', OLD_URL, '2026'));
  assert.deepEqual([v2.months[0].change, v2.months[0].clear], [2, 1], '바꿀 칸 2, 지울 칸 1(가져오기가 만든 탭은 예전 파일과 똑같이)');
  importAll(g);
  const kim1 = monthCells(g, '2026-01', '김민우');
  assert.deepEqual([kim1.row[10 + 13], kim1.row[10 + 19], kim1.row[10 + 21]], ['', '10월차', '11월차']);
  assert.deepEqual([kim1.raw[5], kim1.raw[6]], [2, 1], '1월 이월도 다시 맞춰요(작년 월차 3개 − 1월 부여 1)');
  // 원래 있던 탭(11월)은 새 시트에만 있는 칸을 그대로 두고, 미리 보기에 몇 칸인지 알려줘요
  g.gs.setMark_('2026-11-12', '김민우', () => '휴무');
  oldFile(g, [oldBlock(2026, 11, [{ store: '왕십리', name: '김민우', days: { 3: '휴무' } }])]);
  const v3b = plain(g.gs.adminImportPreview('582941', OLD_URL, '2026'));
  assert.deepEqual([v3b.months[0].m, v3b.months[0].extra, v3b.months[0].clear], [11, 1, 0]);
});

test('검토에서 나온 것(퇴사): 퇴사 취소하면 \'퇴사\' 글자가 지워지고, 며칠 뒤 퇴사 처리하면 그 사이 \'결근?\'을 치워요', () => {
  const g = v3({ email: 'owner@example.com' });
  g.setKst('2026-11-20 10:00');
  // 잘못 눌러 퇴사 처리(어제) → 바로 퇴사 취소
  g.gs.adminRetire('582941', '박점장', '2026-11-19', '자진 퇴사');
  assert.equal(mark(g, '박점장', '2026-11-20'), '퇴사');
  const back = plain(g.gs.adminUnretire('582941', '박점장'));
  assert.equal(mark(g, '박점장', '2026-11-20'), '', "'퇴사' 글자가 남으면 오늘이 쉬는 날이 돼요");
  assert.match(back.note, /취소된 요청, 다음 달에 골라 둔 휴무, 점장 칸은 되돌아오지 않으니/);
  assert.notEqual(plain(g.gs.adminToday('582941').list).find((p) => p.name === '박점장').status, '휴무');
  // 11/10까지만 나오고 연락이 끊긴 직원: 밤 마감이 적은 '결근?'이 쌓였다가, 11/20에 '마지막 근무일 11/10'으로 퇴사 처리
  ['2026-11-11', '2026-11-12', '2026-11-13', '2026-11-16'].forEach((d) => g.gs.setMark_(d, '최유나', () => '결근?'));
  g.gs.setMark_('2026-11-17', '최유나', () => '무단'); // 사장님이 직접 적은 건 그대로
  g.gs.adminRetire('582941', '최유나', '2026-11-10', '자진 퇴사');
  assert.deepEqual(['2026-11-11', '2026-11-12', '2026-11-13', '2026-11-16', '2026-11-17'].map((d) => mark(g, '최유나', d)), ['퇴사', '', '', '', '무단']);
  assert.equal(g.gs.adminYear('582941', '최유나', '2026').months[10].absent, 1, "치운 '결근?'은 안 세고 사장님이 적은 '무단'만 세요");
  // 달을 넘겨 처리(마지막 10/30, 처리 11/20): 11월 탭에 '결근?'만 있으면 줄을 빼요
  ['2026-11-02', '2026-11-03'].forEach((d) => g.gs.setMark_(d, '이지은', () => '결근?'));
  const c = plain(g.gs.adminRetire('582941', '이지은', '2026-10-30', '자진 퇴사'));
  assert.match(c.note, /11·12월 휴무표에서 줄을 뺐어요|11월 휴무표에서 줄을 뺐어요/);
  assert.ok(!monthRowOf(g, '2026-11', '이지은'));
});

test('검토에서 나온 것(퇴사): 손으로 만든 빈 휴무표 탭이 있어도 퇴사 정리가 끝나고, 자동 퇴사는 새벽 5시 뒤에 해요', () => {
  const g = v3({ email: 'owner@example.com' });
  g.setKst('2026-11-16 10:00');
  g.book.insertSheet('27.01'); // 칸 26개짜리 빈 탭
  req(g, '최유나', '1357', 'off', { date: '2026-11-25', reason: '개인', to: 'admin' });
  g.gs.adminRetire('582941', '최유나', '2026-11-16', '자진 퇴사'); // 오늘이 마지막 근무일(퇴사 예정)
  g.setKst('2026-11-16 12:00');
  punch(g, '최유나', '1357', 'in', NEAR, 'dddddddddddddddd');
  // 자정을 넘겨 퇴근: 00:05 검사가 먼저 퇴사 처리하면 못 찍어요 → 5시 전에는 퇴사 처리를 안 해요
  g.setKst('2026-11-17 00:05');
  g.gs.checkMissing();
  assert.equal(g.gs.findStaff_('최유나').active, true);
  g.setKst('2026-11-17 00:20');
  assert.equal(punch(g, '최유나', '1357', 'out', NEAR, 'dddddddddddddddd').prevDay, '2026-11-16');
  g.setKst('2026-11-17 05:10');
  g.gs.checkMissing();
  assert.equal(g.gs.findStaff_('최유나').active, false, '5시 뒤 첫 검사에서 퇴사 처리');
  assert.equal(reqRows(g)[0][7], '취소', '빈 탭이 있어도 남은 요청 정리까지 끝나요');
  assert.doesNotThrow(() => g.gs.monthGrid_('2027-01', true));
});

test("검토에서 나온 것(요청): 대타를 구하다 안 나온 날, 쉬는 공휴일의 거절, 마감 뒤 같은 날 거절", () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g);
  // 대타를 구하는 중인데 아무도 안 받고 본인도 안 나옴 → 밤 마감이 '결근?'을 적어요
  g.setKst('2026-11-16 09:00');
  req(g, '김민우', '0123', 'swap', { date: '2026-11-16', reason: '급한 일' });
  // 이지은은 휴무 요청을 보내고 안 나옴 → 마감은 기다리고, 마감 뒤 23:50에 거절해도 '결근?'이 적혀요
  req(g, '이지은', '5678', 'off', { date: '2026-11-16', reason: '병원', to: 'admin' });
  g.setKst('2026-11-16 23:40');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-16'), '결근?', '대타를 받은 사람이 없으면 본인이 나와야 하는 날');
  assert.equal(mark(g, '이지은', '2026-11-16'), '');
  assert.match(sentTo(g, 555).find((x) => /하루 마감 정리/.test(x)), /처리 안 된 요청 2건/, '대타도 처리 안 된 요청에 나와요');
  g.setKst('2026-11-16 23:50');
  const t = plain(g.gs.adminToday('582941'));
  g.gs.adminRequest('582941', t.requests.find((x) => x.name === '이지은').id, false);
  assert.equal(mark(g, '이지은', '2026-11-16'), '결근?', '마감이 끝난 뒤에는 같은 날이어도 적어요');
  // 매장이 쉰 공휴일(성탄절)의 요청을 다음 날 거절해도 '결근?'을 안 적어요
  g.setKst('2026-12-24 10:00');
  req(g, '김민우', '0123', 'off', { date: '2026-12-25', reason: '쉬고 싶어요', to: 'admin' });
  g.setKst('2026-12-25 23:40');
  g.gs.checkMissing();
  g.setKst('2026-12-26 09:00');
  const t2 = plain(g.gs.adminToday('582941'));
  g.gs.adminRequest('582941', t2.requests.find((x) => x.name === '김민우' && x.date === '2026-12-25').id, false);
  assert.equal(mark(g, '김민우', '2026-12-25'), '', '그 매장에 아무도 안 나온 공휴일은 결근이 아니에요');
});

test('대타·외근·지원이라고 적힌 날 출퇴근 기록이 없으면: 칸을 그대로 두고 본인·사장님께 사실만 알려요(결근?으로 적었다고 하지 않아요)', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g, { 김민우: '9002', 이지은: '9003', 박점장: '9005', 최유나: '9006' });
  g.setKst('2026-11-16 10:00');
  const ok = () => g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true);
  // 11/19(목): 최유나는 다른 매장 대타, 이지은은 외근, 김민우는 빈칸(예전 그대로 결근?)
  req(g, '박점장', '246813', 'swap', { date: '2026-11-19', reason: '집안일', to: 'admin' });
  g.gs.takeSwap('최유나', '1357', reqRows(g).at(-1)[0]);
  ok();
  req(g, '이지은', '5678', 'out', { date: '2026-11-19', reason: '본사 교육', to: 'admin' });
  ok();
  // 11/20(금): 박점장은 같은 매장 대타, 이지은은 손으로 적은 지원 매장, 최유나는 사장님이 이미 결근으로 정한 날
  req(g, '김민우', '0123', 'swap', { date: '2026-11-20', reason: '집안일', to: 'admin' });
  g.gs.takeSwap('박점장', '246813', reqRows(g).at(-1)[0]);
  ok();
  g.gs.setMark_('2026-11-20', '이지은', () => '왕십리');
  g.gs.setMark_('2026-11-20', '최유나', () => '결근');
  const night = (d) => {
    for (const k of [9002, 9003, 9005, 9006]) g.tg.sent.forEach((m) => { if (String(m.chat_id) === String(k)) m.chat_id = 'old'; });
    g.setKst(d + ' 23:35');
    // 미리 보기는 아무것도 안 바꾸고, 아직 안 한 일로 말해요
    const pv = plain(g.gs.adminClosePreview('582941', 'today')).text;
    assert.match(pv, /대타·외근·지원 등이 적힌 날인데 출퇴근 기록 없음 2명 → 칸은 그대로 둬요/);
    g.gs.checkMissing();
    return sentTo(g, 555).filter((x) => /하루 마감 정리/.test(x)).at(-1);
  };
  const a = night('2026-11-19');
  assert.deepEqual(['최유나', '이지은', '김민우'].map((n) => mark(g, n, '2026-11-19')), ['대타 왕십리', '외근', '결근?']);
  assert.match(a, /결근\? \(기록 없음\) 1명 → 휴무표에 "결근\?"으로 적었어요\n\[왕십리\] 김민우 \(예정 10:00\)/);
  assert.match(a, /대타·외근·지원 등이 적힌 날인데 출퇴근 기록 없음 2명 → 칸은 그대로 뒀어요\. 안 나왔으면 \[근무표\]에서 그날을 결근으로 바꿔 주세요\n\[가산\] 이지은 \(외근, 예정 12:00\)\n\[가산\] 최유나 \(대타 왕십리, 예정 10:00\)/);
  assert.match(sentTo(g, 9002).at(-1), /휴무표에 '결근\?'으로 적혔어요[\s\S]*만근이 깨져요/, '빈칸이던 사람은 예전 알림 그대로');
  for (const [who, word] of [[9006, '대타 왕십리'], [9003, '외근']]) {
    const m = sentTo(g, who).at(-1);
    assert.match(m, new RegExp("출퇴근 기록이 없어요\\n11/19\\(목\\)은 휴무표에 '" + word + "'\\(으\\)로 적힌 날인데"));
    assert.match(m, /\[기록 정정\]을 12\/03까지 보내주세요/);
    assert.doesNotMatch(m, /결근|만근/);
  }
  // 다시 돌아도(중간에 끊겼다 다시 하는 등) 본인에게 두 번 안 보내요
  const n = sentTo(g, 9006).length;
  g.gs.dailyClose_(g.gs.settings_(), '2026-11-19');
  assert.equal(sentTo(g, 9006).length, n);
  const b = night('2026-11-20');
  assert.deepEqual(['박점장', '이지은', '최유나'].map((x) => mark(g, x, '2026-11-20')), ['대타', '왕십리', '결근']);
  assert.match(b, /출퇴근 기록 없음 2명[^\n]*\n\[왕십리\] 박점장 \(대타, 예정 10:00\)\n\[가산\] 이지은 \(왕십리, 예정 10:00\)/, '지원 가는 날은 대타처럼 그 매장 시간이에요');
  assert.doesNotMatch(b, /결근\? \(기록 없음\)/);
  assert.match(b, /결근 \(사장님이 정함\) 1명\n\[가산\] 최유나/);
  assert.equal(sentTo(g, 9006).filter((x) => /기록이 없어요/.test(x)).length, 0, '사장님이 결근으로 정한 날은 본인에게 안 알려요');
});

test('[확인할 것]: 공휴일에 외근이라고 적힌 날은 그날 소속 매장이 열었는지로 봐요(그 뒤에 지점을 옮겨도)', () => {
  const g = v3({ email: 'owner@example.com' });
  g.gs.setSetting_('앱시작일', '2026-11-10');
  g.gs.setSetting_('공휴일추가', '2026-11-13 회사창립일');
  g.gs.setSetting_('위치확인', '안함');
  g.gs.setMark_('2026-11-13', '박점장', () => '외근'); // 왕십리: 그날 연 매장
  g.gs.setMark_('2026-11-13', '이지은', () => '외근'); // 가산: 그날 쉰 매장
  g.setKst('2026-11-13 10:00');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-18 09:00');
  g.gs.adminMove('582941', '박점장', '가산', '2026-11-18');
  g.gs.adminMove('582941', '이지은', '왕십리', '2026-11-18');
  g.gs.MEMO_ = {};
  assert.deepEqual(['박점장', '이지은'].map((n) => g.gs.findStaff_(n).store), ['가산', '왕십리']);
  assert.deepEqual(plain(g.gs.adminIssues('582941', '')).absent.map((x) => [x.name, x.date.slice(8), x.kept || '']), [['박점장', '13', '외근']]);
});

test("[확인할 것]·월 마감: 대타·외근·지원이라고 적혔는데 출퇴근 기록이 없는 날도 보여요. 기록이 생기거나 칸을 결근·휴무로 바꾸면 없어져요", () => {
  const g = v3({ email: 'owner@example.com' });
  g.gs.setSetting_('앱시작일', '2026-11-10');
  g.gs.setSetting_('공휴일추가', '2026-11-13 회사창립일');
  const put = (name, d, word) => g.gs.setMark_('2026-11-' + d, name, () => word);
  // 안 세는 날: 시작 전(9일) · 아무도 안 나온 공휴일(13일) · 휴직(최유나 16~17일. 18일에 일찍 복직) · 퇴사 뒤(이지은 18일부터) · 쉬는 요일(김민우 14일 토) · 아직 안 온 날(27일)
  put('김민우', '09', '가산');
  put('김민우', '13', '외근');
  put('최유나', '16', '외근');
  g.setKst('2026-11-15 10:00');
  g.gs.adminAway('582941', '최유나', '2026-11-16', '2026-11-30', '개인 사정');
  put('최유나', '17', '왕십리');
  put('이지은', '18', '왕십리');
  g.gs.adminRetire('582941', '이지은', '2026-11-17', '자진 퇴사');
  put('김민우', '14', '가산');
  put('김민우', '27', '외근');
  put('박점장', '16', '첫출근'); // 사장님이 손으로 적는 다른 말도 안 세요
  put('박점장', '17', '11:8'); // 손으로 적은 출근 시간(나온 날이에요)
  // 세는 날: 대타 · 외근 · 지원
  put('김민우', '11', '대타');
  put('박점장', '11', '외근');
  put('박점장', '12', '가산');
  put('최유나', '12', '결근?');
  g.setKst('2026-11-18 09:00');
  g.gs.adminAwayEnd('582941', '최유나', '2026-11-17');
  g.setKst('2026-11-19 10:00');
  g.gs.planDue_(g.gs.settings_(), g.gs.nowKst_()); // 끝난 휴직은 예약에서 지워져요(이동 기록에만 남아요)
  put('최유나', '18', '외근');
  put('박점장', '19', '외근'); // 오늘은 밤 마감이 끝난 뒤부터
  const list = (ym) => { g.gs.MEMO_ = {}; return plain(g.gs.adminIssues('582941', ym || '')).absent.map((x) => [x.name, x.date.slice(8), x.kept || '']); };
  const check = (ym) => { g.gs.MEMO_ = {}; g.gs.GRID_ = {}; return plain(g.gs.closeCheck_(ym || '2026-11')); };
  assert.deepEqual(list(), [['김민우', '11', '대타'], ['박점장', '11', '외근'], ['박점장', '12', '가산'], ['최유나', '12', ''], ['최유나', '18', '외근']]);
  assert.deepEqual(check(), { pending: 0, absent: 1, kept: 4 }, "'결근?' 칸 수와 따로 세요");
  put('최유나', '18', '휴무'); // [근무표]에서 휴무로 바꾼 날
  const row = plain(g.gs.adminIssues('582941', '')).absent[0];
  assert.equal(row.store, '왕십리 · 출퇴근 기록 없음(칸: 대타)', '화면에 왜 떴는지가 같이 보여요');
  // 요청이 와 있으면 표시해요. 점장도 자기 매장 것을 봐요
  req(g, '박점장', '246813', 'fix', { date: '2026-11-11', type: 'in', time: '10:00', reason: '교육장에서 못 찍음', to: 'admin' });
  assert.equal(plain(g.gs.adminIssues('582941', '')).absent.find((x) => x.name === '박점장').asked, '기록 정정');
  assert.deepEqual(plain(g.gs.adminIssues(MGR, '')).absent.map((x) => x.name), ['김민우', '박점장', '박점장']);
  // 1) 기록이 생기면 없어져요(칸의 말은 그대로)
  g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true);
  assert.equal(mark(g, '박점장', '2026-11-11'), '외근');
  assert.deepEqual(list(), [['김민우', '11', '대타'], ['박점장', '12', '가산'], ['최유나', '12', '']]);
  // 2) [확인할 것]에서 [결근 확정]·[휴무로]. 전에 적혀 있던 말은 칸 메모에 남아요
  assert.throws(() => g.gs.adminFixAbsent('582941', [{ name: '김민우', date: '2026-11-11' }], ''), /대타·외근·지원이 적힌 칸은 지우지 않아요[\s\S]*기록 정정/);
  assert.equal(mark(g, '김민우', '2026-11-11'), '대타');
  g.gs.addChange_('2026-11-11', '김민우', '10:00-20:00', '박점장 님 대신 대타'); // 대타로 정한 근무 시간
  let is = plain(g.gs.adminFixAbsent('582941', [{ name: '김민우', date: '2026-11-11' }, { name: '박점장', date: '2026-11-12' }], '결근', '연락 안 됨'));
  assert.equal(is.done, 2);
  assert.deepEqual([mark(g, '김민우', '2026-11-11'), mark(g, '박점장', '2026-11-12')], ['결근', '결근']);
  assert.match(g.sheet('26.11').notes[monthRowOf(g, '2026-11', '김민우').r + ',' + (10 + 11)], /11\/19 10:00 사장님: 대타 → 결근 \(연락 안 됨\)/);
  assert.deepEqual(list(), [['최유나', '12', '']]);
  put('김민우', '11', '대타');
  is = plain(g.gs.adminFixAbsent('582941', [{ name: '김민우', date: '2026-11-11' }, { name: '최유나', date: '2026-11-12' }], '휴무', ''));
  assert.equal(is.done, 2);
  g.gs.MEMO_ = {};
  assert.equal(g.gs.schedFor_(g.gs.findStaff_('김민우'), '2026-11-11'), null, '정해 둔 대타 시간이 있어도 쉬는 날이 돼요');
  assert.deepEqual(list(), []);
  // 3) 오늘 것은 밤 마감이 끝나면 보여요
  g.setKst('2026-11-19 23:35');
  g.gs.checkMissing();
  assert.deepEqual(list().filter((x) => x[2]), [['박점장', '19', '외근']]);
  // 4) 월 마감: 막지 않고 끝난 뒤에 몇 건인지 알려줘요. [지난달을 아직 마감하지 않았어요]에도 수가 있어요
  g.setKst('2026-12-01 10:00');
  put('김민우', '27', ''); // 앞에서 적어 본 칸
  assert.equal(plain(g.gs.adminIssues('582941', '')).prevOpen.kept, 1);
  const done = plain(g.gs.adminMonthClose('582941', '2026-11', true)).done;
  assert.match(done, /11월을 마감했어요\..*대타·외근·지원 날인데 출퇴근 기록이 없는 날이 1건 있어요\(결근으로 안 셌어요\)\. 안 나온 날이면 \[마감 취소\]/);
});

test("[확인할 것]에서 '결근?'과 대타·외근·지원 날을 같이 골라 [지우기] 하면, 안 지운 날이 몇 건이고 어떻게 하는지 말해 줘요", () => {
  const g = v3();
  g.gs.setSetting_('앱시작일', '2026-11-10');
  g.setKst('2026-11-19 10:00');
  const put = (name, d, word) => g.gs.setMark_('2026-11-' + d, name, () => word);
  const fix = (to, ...rows) => { g.gs.MEMO_ = {}; return plain(g.gs.adminFixAbsent('582941', rows.map(([name, d]) => ({ name, date: '2026-11-' + d })), to, '')).done; };
  put('김민우', '11', '대타');
  put('박점장', '11', '외근');
  put('최유나', '12', '결근?');
  // 화면은 done 뒤에 '건을 바꿨어요.'를 붙여서 보여줘요
  assert.ok(require('fs').readFileSync(require('path').join(__dirname, '..', 'Admin.html'), 'utf8').includes("issueMsg(r.done + '건을 바꿨어요.');"));
  assert.equal(fix('', ['김민우', '11'], ['박점장', '11'], ['최유나', '12']) + '건을 바꿨어요.',
    '대타·외근·지원이 적힌 칸은 지우지 않아요. 나온 날이면 직원이 앱에서 [기록 정정]을 보내고 승인하면 목록에서 없어져요. 안 나온 날이면 [결근 확정]을 눌러 주세요. 그 2건을 빼고 1건을 바꿨어요.');
  assert.deepEqual([mark(g, '김민우', '2026-11-11'), mark(g, '박점장', '2026-11-11'), mark(g, '최유나', '2026-11-12')], ['대타', '외근', '']);
  // 고른 걸 다 바꿨으면 예전처럼 수만 줘요
  put('최유나', '12', '결근?');
  assert.equal(fix('', ['최유나', '12']), 1);
  assert.equal(fix('결근', ['김민우', '11'], ['박점장', '11']), 2);
});

test('검토에서 나온 것(입사일·퇴사일): 입사일보다 먼저 나온 신입은 입사일을 당기고, 연도 없는 퇴사일은 올해로, 못 읽는 날짜는 표시해요', () => {
  const g = v3();
  g.setKst('2026-11-16 09:50');
  g.gs.joinSubmit(joinForm({ start: '2026-12-01' }));
  g.gs.adminJoin('582941', '한신입', true);
  assert.ok(!monthRowOf(g, '2026-11', '한신입'), '입사일이 12/1이라 11월 휴무표에는 줄이 없어요');
  assert.throws(() => req(g, '한신입', '4826', 'off', { date: '2026-11-25', reason: 'x' }), /입사일\(2026-12-01\) 전 날짜예요/);
  // 교육 받으러 11/17에 미리 나와 출근을 찍음(지각)
  g.setKst('2026-11-17 10:07');
  punch(g, '한신입', '4826', 'in', NEAR, NEWPHONE);
  assert.equal(hrRow(g, '한신입')['입사일'], '2026-11-17', '입사일을 실제로 나온 날로 당겨요');
  assert.match(hrRow(g, '한신입')['등록'], /입사일 전에 출근해서 입사일을 당김\(2026-12-01 → 2026-11-17\)/);
  assert.equal(mark(g, '한신입', '2026-11-17'), '10:07', '지각 시간이 휴무표에 적혀요');
  // 퇴사일을 연도 없이 '11/30'으로 적으면 올해 날짜로, '11월 말'은 못 읽는다고 표시
  const hs = g.sheet('인사');
  const rk = g.gs.hrFind_('김민우').row, rl = g.gs.hrFind_('이지은').row, cE = colOf(hs, '퇴사일'), cS = colOf(hs, '입사일');
  hs.getRange(rk, cE).setValue('11/30');
  hs.getRange(rl, cE).setValue('11월 말');
  hs.getRange(rl, cS).setValue('3/2'); // 입사일은 연도가 있어야 해요
  g.gs.onEdit({ range: hs.getRange(rk, cE, rl - rk + 1, 1) });
  assert.equal(hrRow(g, '김민우')['퇴사일'], '2026-11-30');
  assert.equal(plain(g.gs.adminHrGet('582941', '김민우')).leaving, true);
  assert.equal(hrRow(g, '이지은')['퇴사일'], '11월 말');
  assert.match(hs.notes[rl + ',' + cE], /날짜를 읽지 못했어요/);
  assert.match(hs.notes[rl + ',' + cS], /날짜를 읽지 못했어요/);
  assert.equal(plain(g.gs.adminHrGet('582941', '이지은')).leaving, false, '못 읽는 날짜는 퇴사 예정으로 안 봐요');
  hs.getRange(rl, cE).setValue('2026-11-30');
  g.gs.onEdit({ range: hs.getRange(rl, cE) });
  assert.ok(!hs.notes[rl + ',' + cE], '고치면 표시가 지워져요');
});

test('검토에서 나온 것([인사] 탭): 여러 줄을 붙여넣어도 시트 작업이 적고, 무거운 정리는 10분 검사로 넘겨요', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  const st = g.sheet('직원');
  st.getRange(7, 1, 10, 2).setValues(Array.from({ length: 10 }, (_, i) => ['직원' + String.fromCharCode(65 + i), '왕십리']));
  g.gs.setup();
  const hs = g.sheet('인사');
  const cS = colOf(hs, '지점'), r0 = g.gs.hrFind_('직원A').row;
  for (let i = 0; i < 10; i++) hs.getRange(r0 + i, cS).setValue('가산');
  // 시트 작업 수 세기
  let ops = 0;
  const skip = new Set(['constructor', 'each', 'getRow', 'getColumn', 'getNumRows', 'getNumColumns', 'getSheet', 'getName', 'getSheetId', 'getRange', 'getRangeList', 'key', 'get', 'fmt', 'setFmt', 'set', 'display', 'rowDisplay']);
  const protos = [Object.getPrototypeOf(hs.getRange(1, 1)), Sheet.prototype];
  const saved = [];
  for (const proto of protos) for (const k of Object.getOwnPropertyNames(proto)) {
    if (skip.has(k) || typeof proto[k] !== 'function') continue;
    const orig = proto[k];
    saved.push([proto, k, orig]);
    proto[k] = function (...a) { ops++; return orig.apply(this, a); };
  }
  try {
    g.gs.MEMO_ = {};
    g.gs.GRID_ = {};
    g.gs.onEdit({ range: hs.getRange(r0, cS, 10, 1) });
  } finally {
    for (const [proto, k, orig] of saved) proto[k] = orig;
  }
  assert.ok(ops <= 150, '지점 10줄 붙여넣기 시트 작업 ' + ops + '번 (예산 150. 예전에는 약 700번이라 30초를 넘겼어요)');
  assert.equal(g.gs.findStaff_('직원J').store, '가산', '[직원] 매장은 바로 바뀌고');
  assert.equal(monthRowOf(g, '2026-11', '직원J').v[1], '왕십리', '휴무표 줄은 아직');
  g.gs.checkMissing();
  assert.equal(monthRowOf(g, '2026-11', '직원J').v[1], '가산', '10분 검사가 옮겨요');
  assert.equal(g.props.get('hrTodo'), undefined, '넘겨 둔 일은 한 번 하고 지워요');
});

test('검토에서 나온 것([인사] 탭): 이름을 손으로 고치면 인사 정보가 따라오고, 다른 탭 이름도 맞춰요. 사장님 화면에서 이름 바꾸기', () => {
  const g = v3();
  g.setKst('2026-11-16 09:58');
  punch(g, '김민우', '0123', 'in');
  g.gs.hrSave('김민우', '0123', joinForm({ rrn: '900202-1357924', device: PHONE.김민우 }));
  req(g, '김민우', '0123', 'off', { date: '2026-11-25', reason: '병원', to: 'admin' });
  // [직원] 탭에서 이름을 김민우 → 김민우A 로 고침
  const st = g.sheet('직원');
  st.getRange(ROW.김민우, 1).setValue('김민우A');
  g.gs.onEdit({ range: st.getRange(ROW.김민우, 1), oldValue: '김민우' }); // 구글 시트는 한 칸을 고치면 고치기 전 값을 같이 알려줘요
  assert.equal(hrRow(g, '김민우'), null, '빈 줄을 새로 만들지 않고');
  const h = hrRow(g, '김민우A');
  assert.equal(h['주민번호'], '900202-1******', '인사 정보가 새 이름으로 따라와요');
  assert.match(h['이동 기록'], /2026-11-16 이름 바꿈\(김민우 → 김민우A\)/);
  assert.equal(g.gs.getHome('김민우A', '0123').hr, false, '정보를 다시 넣으라고 안 해요');
  g.gs.checkMissing(); // 다른 탭은 10분 검사가 맞춰요
  assert.ok(monthRowOf(g, '2026-11', '김민우A') && !monthRowOf(g, '2026-11', '김민우'));
  assert.equal(g.gs.getToday('김민우A', '0123').tIn, '09:58', '출퇴근기록도 새 이름으로');
  assert.equal(reqRows(g)[0][2], '김민우A');
  // [인사] 탭에서 이름 오타를 고치면 [직원] 탭 이름도 맞춰요
  const hs = g.sheet('인사');
  const rl = g.gs.hrFind_('이지은').row;
  hs.getRange(rl, 1).setValue('이지인');
  g.gs.onEdit({ range: hs.getRange(rl, 1) });
  assert.ok(g.gs.findStaff_('이지인') && !g.gs.findStaff_('이지은'));
  assert.equal(g.sheet('인사').getLastRow(), hs.getLastRow());
  assert.ok(!hrRow(g, '이지은'), '빈 줄이 안 생겨요');
  // 사장님 화면: 이름 바꾸기(한 번에 모든 탭)
  g.gs.setMark_('2026-11-10', '박점장', () => '휴무');
  const c = plain(g.gs.adminRename('582941', '박점장', '박점장B'));
  assert.equal(c.name, '박점장B');
  assert.match(c.note, /이름을 박점장B\(으\)로 바꿨어요/);
  assert.equal(mark(g, '박점장B', '2026-11-10'), '휴무');
  assert.equal(g.sheet('매장').rowDisplay(2)[7], '박점장B', '점장 칸도');
  assert.deepEqual(plain(g.gs.getStaffList().managers), ['박점장B']);
  assert.throws(() => g.gs.adminRename('582941', '박점장B', '최유나'), /이미 있는 이름/);
  assert.throws(() => g.gs.adminRename({ name: '박점장B', pin: '246813' }, '최유나', '최유나B'), /관리자/);
});

test('검토에서 나온 것([인사] 탭): 퇴사자와 이름만 같은 새 사람을 [직원]에 손으로 넣어도 예전 사람 정보가 새 사람에게 안 보여요', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  // 예전 박퇴사의 인사 정보(주민번호·계좌)
  const hs = g.sheet('인사');
  const rOld = g.gs.hrFind_('박퇴사').row;
  hs.getRange(rOld, colOf(hs, '주민번호')).setValue('8505051234567');
  hs.getRange(rOld, colOf(hs, '휴대폰')).setValue('010-7777-8888');
  hs.getRange(rOld, colOf(hs, '계좌번호')).setValue('110123456789');
  g.gs.onEdit({ range: hs.getRange(rOld, 1, 1, hs.getLastColumn()) });
  // 사장님이 [직원] 탭에 같은 이름의 새 직원 줄을 손으로 추가(예전 줄은 X 그대로)
  const st = g.sheet('직원');
  st.getRange(7, 1, 1, 3).setValues([['박퇴사', '가산', '2468']]);
  g.gs.onEdit({ range: st.getRange(7, 1, 1, 3) });
  assert.equal(hrRow(g, '박퇴사')['상태'], '퇴사', '예전 사람 줄을 되살리지 않아요');
  const mine = plain(g.gs.hrGet('박퇴사', '2468'));
  assert.deepEqual([mine.rrn, mine.phone, mine.account], ['', '', ''], '새 사람에게 예전 사람 정보가 안 보여요');
  assert.equal(g.gs.getHome('박퇴사', '2468').hr, true, '새 사람은 자기 정보를 넣으라는 안내를 받아요');
  assert.deepEqual(plain(g.gs.adminToday('582941').ghosts), ['박퇴사'], '사장님 화면에 알려줘요');
  // 새 사람이 자기 정보를 넣어도 예전 사람 줄을 덮어쓰지 않아요
  g.gs.hrSave('박퇴사', '2468', joinForm({ rrn: '030303-3456789', phone: '01022223333' }));
  const rows = [];
  for (let r = 2; r <= hs.getLastRow(); r++) if (hs.rowDisplay(r)[0] === '박퇴사') rows.push(hs.rowDisplay(r));
  assert.deepEqual(rows.map((r) => [r[2], r[7]]), [['퇴사', '850505-1******'], ['근무', '030303-3******']]);
});

test('검토에서 나온 것([인사] 탭): 대기 두 줄 손 승인, 같은 이름이 있으면 시트에서는 승인 안 함, 상태를 지운 대기 줄, 머리글을 바꿨을 때', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  // 대기 줄 둘: 박퇴사(예전 퇴사자와 같은 이름), 한신입. 그 아래에 직원 줄(최아래)이 있음
  g.gs.joinSubmit(joinForm({ name: '박퇴사', rrn: '040404-3456789', phone: '01055554444', device: 'eeeeeeeeeeeeeeee' }));
  g.gs.joinSubmit(joinForm());
  g.sheet('직원').getRange(7, 1, 1, 2).setValues([['최아래', '가산']]);
  g.gs.syncHr_();
  const hs = g.sheet('인사');
  const cT = colOf(hs, '상태');
  const r1 = g.gs.hrFind_('박퇴사', '승인 대기').row, r2 = g.gs.hrFind_('한신입', '승인 대기').row;
  hs.getRange(r1, cT).setValue('근무');
  hs.getRange(r2, cT).setValue('근무');
  g.gs.onEdit({ range: hs.getRange(Math.min(r1, r2), cT, Math.abs(r1 - r2) + 1, 1) });
  assert.ok(g.gs.findStaff_('한신입') && g.gs.findStaff_('한신입').active, '한신입은 승인');
  assert.equal(g.gs.hrFind_('박퇴사', '승인 대기').state, '승인 대기', '같은 이름이 있으면 시트에서는 승인하지 않아요');
  assert.match(hs.notes[g.gs.hrFind_('박퇴사', '승인 대기').row + ',' + cT], /같은 사람인지 확인이 필요해서 사장님 화면/);
  assert.deepEqual([hrRow(g, '최아래')['상태'], hrRow(g, '최아래')['지점']], ['근무', '가산'], '아래 직원 줄은 그대로');
  assert.deepEqual(plain(g.gs.adminToday('582941').joins).map((j) => j.name), ['박퇴사']);
  // 대기 줄의 상태 칸을 지우면 다시 '승인 대기'로 돌려요(주민번호·비밀번호가 든 줄이 떠돌지 않게)
  const rw = g.gs.hrFind_('박퇴사', '승인 대기').row;
  hs.getRange(rw, cT).setValue('');
  g.gs.onEdit({ range: hs.getRange(rw, cT) });
  assert.equal(g.gs.hrFind_('박퇴사', '승인 대기').row, rw);
  // 같은 폰으로 다른 사람이 등록하면 앞사람 등록을 덮어쓰지 않고 막아요
  assert.throws(() => g.gs.joinSubmit(joinForm({ name: '두두리', rrn: '960202-2345678', phone: '01077776666', device: 'eeeeeeeeeeeeeeee' })), /이 폰으로 이미 박퇴사 님 입사 등록을 보냈어요/);
  // 고쳐서 승인하다 실패하면 고친 이름도 원래대로
  assert.throws(() => g.gs.adminJoin('582941', '박퇴사', true, { name: '박퇴사B', store: '없는지점' }), /없는지점 지점이 \[매장\] 탭에 없어요/);
  assert.ok(g.gs.hrFind_('박퇴사', '승인 대기'));
  // 머리글 '이름'을 바꾸면 줄을 못 읽어요: 이름 없는 줄을 계속 만들지 않고 멈춰요
  const before = hs.getLastRow();
  hs.getRange(1, 1).setValue('성명');
  g.gs.MEMO_ = {};
  g.gs.onEdit({ range: g.sheet('직원').getRange(2, 2) });
  g.gs.onEdit({ range: g.sheet('직원').getRange(2, 2) });
  assert.equal(hs.getLastRow(), before);
});

/* ───── 운영자: 확인할 것 모아 보기, 월차 현황, 이동 취소, 점장 범위 ───── */

test("확인할 것 모아 보기: '결근?'·퇴근 누락을 한 곳에서 보고 한꺼번에 처리해요(바꾼 기록은 칸 메모에)", () => {
  const g = v3({ email: 'owner@example.com' });
  g.gs.setSetting_('퇴근확인', '함'); // 퇴근 안 찍음 알림·안내를 켠 가게
  g.setKst('2026-11-16 12:03');
  punch(g, '이지은', '5678', 'in'); // 퇴근 안 찍음
  g.setKst('2026-11-16 23:40');
  g.gs.checkMissing(); // 김민우·박점장·최유나 결근?
  g.setKst('2026-11-17 23:40');
  g.gs.checkMissing();
  g.setKst('2026-11-18 10:00');
  req(g, '최유나', '1357', 'off', { offType: '무급', date: '2026-11-16', reason: '아팠어요', to: 'admin' });
  let is = plain(g.gs.adminIssues('582941', ''));
  assert.equal(is.ym, '2026-11');
  assert.ok(is.absent.length >= 6);
  assert.deepEqual(is.absent.filter((x) => x.name === '최유나').map((x) => [x.date, x.asked]), [['2026-11-16', '무급'], ['2026-11-17', '']], '이미 요청을 보낸 날은 표시');
  assert.deepEqual(is.noOut.map((x) => [x.name, x.date, x.tIn, x.sOut]), [['이지은', '2026-11-16', '12:03', '21:00']]);
  // 김민우 이틀을 한꺼번에 무급으로, 박점장 하루는 지우기(실제로는 나온 날)
  is = plain(g.gs.adminFixAbsent('582941', [{ name: '김민우', date: '2026-11-16' }, { name: '김민우', date: '2026-11-17' }], '무급', '병가'));
  assert.equal(is.done, 2);
  assert.deepEqual([mark(g, '김민우', '2026-11-16'), mark(g, '김민우', '2026-11-17')], ['무급', '무급']);
  const nov = g.sheet('26.11');
  assert.match(nov.notes[monthRowOf(g, '2026-11', '김민우').r + ',' + (10 + 16)], /11\/18 10:00 사장님: 결근\? → 무급 \(병가\)/);
  g.gs.adminFixAbsent('582941', [{ name: '박점장', date: '2026-11-16' }], '');
  assert.equal(mark(g, '박점장', '2026-11-16'), '');
  assert.ok(!plain(g.gs.adminIssues('582941', '')).absent.some((x) => x.name === '김민우'));
  assert.throws(() => g.gs.adminFixAbsent('582941', [{ name: '박점장', date: '2026-11-17' }], '반차'), /바꿀 종류/);
  // 퇴근 시간 넣기
  is = plain(g.gs.adminSetTime('582941', '이지은', '2026-11-16', 'out', '21:05'));
  assert.deepEqual(is.noOut, []);
  const log = g.sheet('출퇴근기록');
  const row = log.rowDisplay(2);
  assert.deepEqual([row[2], row[6]], ['이지은', '21:05']);
  assert.match(row[13], /사장님이 퇴근 시간 넣음: 21:05/);
  // 점장: 자기 매장 것만 보고, 고치지는 못해요
  const mi = plain(g.gs.adminIssues(MGR, ''));
  assert.ok(mi.absent.every((x) => x.store === '왕십리') && mi.admin === false);
  assert.throws(() => g.gs.adminFixAbsent(MGR, [{ name: '박점장', date: '2026-11-17' }], '무급'), /관리자/);
  assert.throws(() => g.gs.adminSetTime(MGR, '이지은', '2026-11-16', 'out', '21:00'), /관리자/);
});

test('월차 현황: 그 달 이월·부여·사용(쓴 날)·잔여·만근을 한 장으로, 1년 치는 탭으로', () => {
  const g = v3();
  g.setKst('2026-11-20 10:00');
  g.gs.setMark_('2026-11-05', '김민우', () => '월차');
  g.gs.setMark_('2026-11-12', '김민우', () => '9월차');
  const nov = g.sheet('26.11');
  const r = monthRowOf(g, '2026-11', '김민우').r;
  nov.getRange(r, 6, 1, 3).setValues([[2, 1, 1]]); // 시트가 계산해 둔 값처럼: 이월 2, 부여 1, 잔여 1
  nov.getRange(r, 10).setValue('만근 예정');
  const L = plain(g.gs.adminLeave('582941', '2026-11'));
  const kim = L.rows.find((x) => x.name === '김민우');
  assert.deepEqual(kim, { name: '김민우', store: '왕십리', carry: 2, grant: 1, used: 2, dates: [5, 12], left: 1, full: '만근 예정', grantAuto: false, prevFull: '' });
  assert.deepEqual(L.rows.map((x) => x.name), ['김민우', '박점장', '이지은', '최유나'], '휴무표 줄 순서(매장 묶음)');
  assert.deepEqual(plain(g.gs.adminLeave(MGR, '2026-11')).rows.map((x) => x.name), ['김민우', '박점장'], '점장은 자기 매장만');
  // 1년 탭
  const out = g.gs.adminExportLeave('582941', '2026');
  assert.equal(out.name, '월차 2026');
  const sh = g.sheet('월차 2026');
  const head = sh.rowDisplay(1);
  assert.deepEqual(head.slice(0, 6), ['이름', '매장', '지금 잔여', '올해 받음', '올해 씀', '만근 달']);
  const row = sheetRows(sh).find((x) => x[0] === '김민우');
  assert.deepEqual([row[2], row[3], row[4]], ['1', '1', '2']);
  assert.equal(row[head.indexOf('11월 잔여')], '1');
  assert.equal(row[head.indexOf('쓴 날')], '11/5, 11/12');
  assert.throws(() => g.gs.adminExportLeave(MGR, '2026'), /관리자/);
});

test('지점 이동 취소: 이동 기록의 마지막 줄을 지우고 원래 지점으로 되돌려요. [인사] 지점·상태는 목록에서 골라요', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  g.gs.setMark_('2026-11-10', '김민우', () => '휴무');
  const moved = plain(g.gs.adminMove('582941', '김민우', '가산', '2026-11-16'));
  assert.equal(moved.lastMove, '2026-11-16 왕십리→가산');
  const back = plain(g.gs.adminMoveUndo('582941', '김민우'));
  assert.deepEqual([back.store, back.moves, back.lastMove], ['왕십리', '', '']);
  assert.match(back.note, /2026-11-16 왕십리→가산 이동을 취소했어요/);
  assert.equal(g.gs.findStaff_('김민우').store, '왕십리');
  assert.equal(monthRowOf(g, '2026-11', '김민우').v[1], '왕십리');
  assert.equal(mark(g, '김민우', '2026-11-10'), '휴무', '기록째 돌아와요');
  assert.throws(() => g.gs.adminMoveUndo('582941', '김민우'), /되돌릴 지점 이동 기록이 없어요/);
  // [인사] 지점·상태 칸에 고르는 목록
  const hs = g.sheet('인사');
  const v1 = hs.validations['2,' + colOf(hs, '지점')], v2 = hs.validations['2,' + colOf(hs, '상태')];
  assert.deepEqual(plain(v1.calls.find((c) => c[0] === 'requireValueInList')[1]), ['왕십리', '가산']);
  assert.deepEqual(plain(v2.calls.find((c) => c[0] === 'requireValueInList')[1]), ['근무', '퇴사', '승인 대기']);
  assert.deepEqual(plain(v1.calls.find((c) => c[0] === 'setAllowInvalid')), ['setAllowInvalid', true], '직접 적거나 붙여넣어도 막지 않아요');
});

test('점장 범위: 자기 매장에 승인을 기다리는 신입이 있다는 것만 보이고(승인은 사장님), 다른 매장 신입은 안 보여요', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  g.gs.joinSubmit(joinForm()); // 왕십리
  g.gs.joinSubmit(joinForm({ name: '두신입', rrn: '960202-2345678', device: 'ffffffffffffffff', phone: '01077776666', store: '가산' }));
  const t = plain(g.gs.adminToday(MGR));
  assert.deepEqual(t.waiting, [{ name: '한신입', store: '왕십리', start: '2026-11-16' }]);
  assert.deepEqual(t.joins, [], '주민번호 앞자리·휴대폰 같은 정보와 승인 단추는 점장에게 안 가요');
  assert.throws(() => g.gs.adminJoin(MGR, '한신입', true), /관리자/);
  assert.deepEqual(plain(g.gs.adminToday('582941').waiting), []);
});

test('지원 근무: 자기 매장 반경 안이면(옆 매장이 더 가깝게 잡혀도) 자기 매장으로 봐요', () => {
  const g = v3();
  // 사무실이 왕십리 매장에서 40m쯤 떨어져 있어요(같은 건물·옆 건물)
  g.sheet('매장').getRange(4, 1, 1, 3).setValues([['사무실', '09:00', '18:00']]);
  g.sheet('직원').getRange(7, 1, 1, 3).setValues([['오사무', '사무실', '2468']]);
  hrFill(g, ['오사무']);
  g.gs.setup();
  g.gs.adminSetPlace('582941', '사무실', STORE.lat, STORE.lng + 0.00045);
  g.setKst('2026-11-16 08:55');
  // 오사무가 사무실에 있는데 GPS는 왕십리 매장 쪽에 더 가깝게 잡힘
  const r = g.gs.punch({ name: '오사무', pin: '2468', type: 'in', lat: STORE.lat, lng: STORE.lng + 0.0001, acc: 20, device: 'abababababababab', label: 'x', agree: true });
  assert.deepEqual([r.support, r.late], ['', 0], '지원 근무가 아니에요(자기 매장 시간 09:00 기준)');
  const log = g.sheet('출퇴근기록');
  assert.deepEqual([log.rowDisplay(2)[3], log.rowDisplay(2)[14]], ['09:00', '사무실']);
  assert.equal(mark(g, '오사무', '2026-11-16'), '');
});

test('폰 2대: 새 폰 요청을 [추가]로 승인하면 두 폰 모두 찍혀요(2대까지). [바꾸기]는 예전 폰을 못 쓰게 해요', () => {
  const g = fresh();
  const PHONE2 = 'zzzzzzzzzzzzzzzz', PHONE3 = 'yyyyyyyyyyyyyyyy';
  g.setKst('2026-11-16 09:58');
  punch(g, '김민우', '0123', 'in'); // 첫 폰 등록
  g.setKst('2026-11-16 20:01');
  assert.throws(() => punch(g, '김민우', '0123', 'out', NEAR, PHONE2, '갤럭시 업무폰'), /등록된 폰이 아니에요/);
  const pend = plain(g.gs.adminToday('582941').pending)[0];
  assert.deepEqual([pend.name, pend.have.length], ['김민우', 1]);
  assert.match(pend.label, /갤럭시 업무폰/);
  g.gs.adminDevice('582941', '김민우', true, 'add');
  assert.equal(g.gs.findStaff_('김민우').deviceIds.length, 2);
  punch(g, '김민우', '0123', 'out', NEAR, PHONE2); // 둘째 폰으로 퇴근
  g.setKst('2026-11-17 09:58');
  punch(g, '김민우', '0123', 'in'); // 첫 폰으로도 계속 찍혀요
  assert.match(plain(g.gs.adminToday('582941').devices).find((d) => d.name === '김민우').label, /iPhone 사파리.* \/ .*갤럭시 업무폰/);
  // 다른 직원은 김민우의 둘째 폰으로 못 찍어요
  g.setKst('2026-11-17 12:00');
  assert.throws(() => punch(g, '이지은', '5678', 'in', NEAR, PHONE2), /김민우 님 폰으로 등록돼 있어요/);
  // 셋째 폰: 추가는 안 되고, [바꾸기]를 누르면 그 폰만 남아요
  g.setKst('2026-11-17 20:00');
  assert.throws(() => punch(g, '김민우', '0123', 'out', NEAR, PHONE3, '새 아이폰'), /등록된 폰이 아니에요/);
  assert.throws(() => g.gs.adminDevice('582941', '김민우', true, 'add'), /이미 폰이 2대 등록돼 있어요/);
  g.gs.adminDevice('582941', '김민우', true, 'replace');
  assert.deepEqual(plain(g.gs.findStaff_('김민우').deviceIds), [PHONE3]);
  assert.throws(() => punch(g, '김민우', '0123', 'out', NEAR, PHONE2), /등록된 폰이 아니에요/);
  punch(g, '김민우', '0123', 'out', NEAR, PHONE3);
});

test('내 인사 정보 보호: 등록된 내 폰에서만 보고 고쳐요. 계좌·휴대폰이 바뀌면 사장님께 알려요', () => {
  const g = v3({ email: 'owner@example.com', hr: false });
  tgOn(g);
  g.setKst('2026-11-16 09:58');
  const f = { rrn: '900202-1234567', phone: '010-2222-3333', addr: '서울', bank: '신한', account: '110-123-456789', emergency: '010-9999-8888 어머니', start: '2024-03-02', agree: true, device: PHONE.김민우 };
  g.gs.hrSave('김민우', '0123', f); // 비밀번호가 이미 있는 직원: 인사 정보부터
  punch(g, '김민우', '0123', 'in'); // 폰 등록
  assert.equal(sentTo(g, 555).filter((t) => /인사 정보가 바뀌었어요/.test(t)).length, 0, '처음 넣는 건 알림을 안 보내요');
  // 비밀번호를 아는 다른 사람이 다른 폰에서 열어 보려 해도 안 돼요
  assert.throws(() => g.gs.hrGet('김민우', '0123', 'qqqqqqqqqqqqqqqq'), /등록된 폰\)에서만 볼 수 있어요/);
  assert.throws(() => g.gs.hrGet('김민우', '0123'), /등록된 폰/);
  assert.throws(() => g.gs.hrSave('김민우', '0123', { ...f, account: '999-999-999999', device: 'qqqqqqqqqqqqqqqq' }), /등록된 폰/);
  assert.equal(hrRow(g, '김민우')['계좌번호'], '110-123-456789');
  // 본인이 계좌와 휴대폰을 바꾸면 사장님께 알림(번호는 끝자리만)
  g.gs.hrSave('김민우', '0123', { ...f, rrn: '', bank: '국민', account: '123456-78-901234', phone: '010-9999-8888' });
  const note = sentTo(g, 555).find((t) => /인사 정보가 바뀌었어요/.test(t));
  assert.match(note, /김민우 \(왕십리\) 님이 직접 고쳤어요/);
  assert.match(note, /계좌: 신한 끝자리 6789 → 국민 끝자리 1234/);
  assert.match(note, /휴대폰: 끝자리 3333 → 끝자리 8888/);
  assert.ok(!/110-123-456789|123456-78-901234/.test(note), '알림에 계좌번호 전체는 안 넣어요');
  // 주소만 바꾸면 알림 없음
  const before = sentTo(g, 555).length;
  g.gs.hrSave('김민우', '0123', { ...f, rrn: '', bank: '국민', account: '123456-78-901234', phone: '010-9999-8888', addr: '서울 성동구' });
  assert.equal(sentTo(g, 555).length, before);
  // 아직 폰이 등록 안 된 직원(이지은)은 그대로 넣을 수 있어요
  g.gs.hrSave('이지은', '5678', { ...f, rrn: '950505-2468135', device: '' });
});

test('여러 날 신청: 지원 가는 날이 섞이면 날마다 그날 매장·시간이 적히고, 묶음 알림에는 첫날 시간을 모든 날처럼 보이지 않게 시간을 빼요', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g, { 김민우: '9002', 박점장: '9005' });
  g.setKst('2026-11-16 10:00');
  const send = (from, to, cells, way) => { // 보낸 요청 줄들
    for (const [d, v] of Object.entries(cells)) g.gs.setMark_(d, '김민우', () => v);
    const n = reqRows(g).length;
    req(g, '김민우', '0123', 'off', { offType: '휴가', date: from, dateTo: to, reason: '여행', to: way });
    return reqRows(g).slice(n);
  };
  const last = (chat) => sentTo(g, chat).at(-1);
  // 11/18(수)은 가산 지원, 11/19(목)은 왕십리, 11/20(금)은 가산 지원
  const a = send('2026-11-18', '2026-11-20', { '2026-11-18': '가산', '2026-11-20': '가산' }, 'mgr');
  assert.deepEqual(a.map((r) => [r[4], r[5]]), [['2026-11-18', '가산 12:00-21:00'], ['2026-11-19', '10:00-20:00'], ['2026-11-20', '가산 12:00-21:00']]);
  assert.match(last(9005), /휴가 요청 \(3일\)[\s\S]*11\/18\(수\) ~ 11\/20\(금\) · 근무하는 날 3일 휴가\n사유: 여행/, '점장에게 가는 결재 알림');
  g.gs.mgrForward({ name: '박점장', pin: '246813' }, a.map((r) => r[0]), '');
  assert.match(last(555), /11\/18\(수\) ~ 11\/20\(금\) \(3일\) 휴가\n사유: 여행/, '점장이 올린 알림');
  g.gs.adminRequestMany('582941', a.map((r) => r[0]), true);
  assert.match(last(9002), /휴가 요청이 승인됐어요\n11\/18\(수\) ~ 11\/20\(금\) \(3일\) 휴가$/, '본인에게 가는 결과');
  // 점장이 돌려보낸 묶음
  const b = send('2026-11-24', '2026-11-25', { '2026-11-25': '가산' }, 'mgr');
  g.gs.mgrReturn({ name: '박점장', pin: '246813' }, b.map((r) => r[0]), '날짜를 바꿔 주세요');
  assert.match(last(9002), /점장이 돌려보냈어요\n11\/24\(화\) ~ 11\/25\(수\) \(2일\) 휴가\n이유/);
  // 날마다 시간이 같으면 예전처럼 시간을 보여줘요
  const c = send('2026-12-01', '2026-12-02', {}, 'admin');
  assert.deepEqual(c.map((r) => r[5]), ['10:00-20:00', '10:00-20:00']);
  assert.match(last(555), /12\/01\(화\) ~ 12\/02\(수\) · 근무하는 날 2일 10:00-20:00 근무 → 휴가/);
  g.gs.adminRequestMany('582941', c.map((r) => r[0]), true);
  assert.match(last(9002), /12\/01\(화\) ~ 12\/02\(수\) \(2일\) 10:00-20:00 근무 → 휴가$/);
});

test('휴가 종류와 여러 날 신청: 휴가·병가·경조·예비군, 며칠을 한 번에 보내면 근무하는 날마다 한 줄씩 묶음으로', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g, { 김민우: '9002' });
  g.setKst('2026-11-16 10:00');
  // 11/23(월)~11/29(일) 여름휴가: 김민우는 토·일이 원래 쉬는 날이라 5일
  req(g, '김민우', '0123', 'off', { offType: '휴가', date: '2026-11-23', dateTo: '2026-11-29', reason: '여름휴가', to: 'admin' });
  const mine = reqRows(g).filter((r) => r[2] === '김민우');
  assert.equal(mine.length, 5);
  assert.deepEqual(mine.map((r) => r[4]), ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']);
  assert.ok(mine.every((r) => r[3] === '휴가' && /^R[0-9A-Z]+\.\d$/.test(r[0])), '묶음 번호');
  const note = sentTo(g, 555).filter((t) => /휴가 요청/.test(t));
  assert.equal(note.length, 1, '알림은 한 번만');
  assert.match(note[0], /김민우 · 휴가 요청 \(5일\)[\s\S]*11\/23\(월\) ~ 11\/27\(금\) · 근무하는 날 5일/);
  // 사장님: 묶음을 한 번에 승인
  const ids = mine.map((r) => r[0]);
  const out = plain(g.gs.adminRequestMany('582941', ids, true));
  assert.deepEqual(out.many, { done: 5, fail: [] });
  assert.deepEqual(['2026-11-23', '2026-11-27', '2026-11-28'].map((d) => mark(g, '김민우', d)), ['휴가', '휴가', '']);
  assert.equal(g.gs.adminYear('582941', '김민우', '2026').months[10].off, 5, '휴가는 휴무 일수에 세요');
  // 병가: 결근?으로 적힌 지난 날을 병가로 바꿔 달라고(14일 안)
  g.gs.setMark_('2026-11-13', '김민우', () => '결근?');
  req(g, '김민우', '0123', 'off', { offType: '병가', date: '2026-11-13', reason: '독감', to: 'admin' });
  g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true);
  assert.equal(mark(g, '김민우', '2026-11-13'), '병가');
  // 경조·예비군도 그대로 적혀요. 쉬는 날이라 그날은 미출근 알림·결근?이 없어요
  req(g, '김민우', '0123', 'off', { offType: '예비군', date: '2026-11-18', reason: '동원 훈련', to: 'admin' });
  g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true);
  g.setKst('2026-11-18 23:40');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-18'), '예비군');
  // 한 번에 너무 길게는 안 돼요
  g.setKst('2026-11-19 10:00');
  assert.throws(() => req(g, '이지은', '5678', 'off', { offType: '휴가', date: '2026-11-23', dateTo: '2026-12-31', reason: 'x' }), /31일까지만|14일/);
  // 대체휴무 여러 날: 남은 것보다 많이는 안 돼요
  g.gs.addSub_('2026-11-01', '이지은', '적립', 1, '휴무날 출근');
  assert.throws(() => req(g, '이지은', '5678', 'off', { offType: '대체', date: '2026-11-23', dateTo: '2026-11-24', reason: 'x' }), /대체휴무가 모자라요/);
});

/* ───── 3차: 대신 찍기, 자동 올림, 퇴근 알림, 지각 사유, 외근 요청, 알림 단추 ───── */

test('출근을 대신 찍었거나 정정으로 넣은 지원 날: 본인이 지원 간 매장에서 퇴근을 찍으면 그 매장 시간으로 다시 세요', () => {
  const g = v3();
  g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
  const row = (date) => { g.gs.MEMO_ = {}; g.gs.GRID_ = {}; const v = g.gs.findLog_(g.sheet('출퇴근기록'), date, '김민우').vals; return [v[3], v[4], v[7], v[8], v[10], v[14]].map(String); };
  const away = ['12:00', '21:00', '', '', '', '가산'];
  // 대신 찍기: 어느 매장인지 몰라서 자기 매장 시간(10시)으로 지각이 적혔다가, 가산에서 퇴근을 찍으면 고쳐져요
  g.setKst('2026-11-16 11:55');
  assert.equal(plain(g.gs.proxyPunch('582941', '김민우', 'in', '폰 방전')).proxy.late, 115);
  g.setKst('2026-11-16 21:02');
  assert.equal(punch(g, '김민우', '0123', 'out', { ...GASAN, acc: 10 }).late, 0);
  assert.deepEqual(row('2026-11-16'), away);
  assert.equal(mark(g, '김민우', '2026-11-16'), '가산', '지원 간 날로 세요');
  // 정정으로 넣은 출근도 같아요
  g.setKst('2026-11-17 13:00');
  req(g, '김민우', '0123', 'fix', { date: '2026-11-17', type: 'in', time: '11:55', reason: '깜빡함', to: 'admin' });
  g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true);
  g.setKst('2026-11-17 21:05');
  punch(g, '김민우', '0123', 'out', { ...GASAN, acc: 10 });
  assert.deepEqual(row('2026-11-17'), away);
  // 자정을 넘긴 퇴근은 어제 줄을 고쳐요
  g.setKst('2026-11-18 11:50');
  g.gs.proxyPunch('582941', '김민우', 'in', '폰 방전');
  g.setKst('2026-11-19 00:20');
  punch(g, '김민우', '0123', 'out', { ...GASAN, acc: 10 });
  assert.deepEqual(row('2026-11-18'), away);
  assert.deepEqual([mark(g, '김민우', '2026-11-18'), mark(g, '김민우', '2026-11-19')], ['가산', '']);
  // 자기 매장에서 퇴근했으면 자기 매장 시간 그대로예요
  g.setKst('2026-11-20 10:07');
  g.gs.proxyPunch('582941', '김민우', 'in', '폰 방전');
  g.setKst('2026-11-20 20:01');
  punch(g, '김민우', '0123', 'out');
  assert.deepEqual(row('2026-11-20'), ['10:00', '20:00', '7', '', '1,400', '왕십리']);
  assert.equal(mark(g, '김민우', '2026-11-20'), '10:07');
  // 아침에는 자기 매장에 있다가 저녁에만 가산에 간 날: 가산 시간(12:00-21:00)으로 세면 조퇴가 더 길어지니 그대로 두고, 나중에 다시 세도 같아요
  g.setKst('2026-11-23 10:30');
  g.gs.proxyPunch('582941', '김민우', 'in', '폰 방전');
  g.setKst('2026-11-23 20:05');
  punch(g, '김민우', '0123', 'out', { ...GASAN, acc: 10 });
  const kept = ['10:00', '20:00', '30', '', '6,000', ''];
  assert.deepEqual(row('2026-11-23'), kept);
  g.gs.resyncLog_(g.gs.settings_(), '2026-11-23', '김민우');
  assert.deepEqual(row('2026-11-23'), kept);
});

test('대신 찍어 주기: 점장은 자기 매장 직원만, 이유가 기록·의심기록에 남고 사장님께 알림', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g);
  g.setKst('2026-11-16 10:03');
  const out = plain(g.gs.proxyPunch(MGR, '김민우', 'in', '폰 방전'));
  assert.deepEqual(out.proxy, { name: '김민우', type: 'in', time: '10:03', late: 3 });
  const row = g.sheet('출퇴근기록').rowDisplay(2);
  assert.deepEqual([row[2], row[5]], ['김민우', '10:03']);
  assert.match(row[13], /박점장 점장이 대신 찍음: 폰 방전/);
  assert.deepEqual(plain(suspects(g).at(-1).slice(1, 3)), ['김민우', '대신 찍음']);
  assert.match(sentTo(g, 555).at(-1), /대신 찍음\n[\s\S]*\[왕십리\] 김민우 출근 10:03\n박점장 점장: 폰 방전/);
  assert.equal(mark(g, '김민우', '2026-11-16'), '10:03', '지각 표시도 평소처럼');
  assert.throws(() => g.gs.proxyPunch(MGR, '이지은', 'in', '폰 고장'), /점장님 매장 직원만/);
  assert.throws(() => g.gs.proxyPunch(MGR, '박점장', 'in', '폰 고장'), /본인 출퇴근은 대신 찍을 수 없어요/);
  assert.throws(() => g.gs.proxyPunch(MGR, '김민우', 'out', ''), /이유를 적어주세요/);
  assert.throws(() => g.gs.proxyPunch(MGR, '김민우', 'in', '또'), /이미 10:03에 출근/);
  g.setKst('2026-11-16 20:05');
  g.gs.proxyPunch('582941', '김민우', 'out', '폰 분실');
  assert.match(g.sheet('출퇴근기록').rowDisplay(2)[13], /사장님이 대신 찍음: 폰 분실/);
});

test('점장이 하루 넘게 안 본 요청은 사장님께 자동으로 올라가요', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g);
  g.setKst('2026-11-16 15:00');
  req(g, '김민우', '0123', 'off', { date: '2026-11-25', reason: '병원' }); // 점장에게
  assert.equal(reqRows(g)[0][10], '점장');
  g.setKst('2026-11-17 14:50');
  g.gs.checkMissing();
  assert.equal(reqRows(g)[0][10], '점장', '24시간 전에는 그대로');
  g.setKst('2026-11-17 15:10');
  g.gs.checkMissing();
  assert.equal(reqRows(g)[0][10], '관리자');
  assert.match(reqRows(g)[0][11], /자동 · 점장 확인 없이 하루가 지나서/);
  assert.match(sentTo(g, 555).at(-1), /점장이 하루 넘게 안 본 요청 1건\n[\s\S]*김민우 11\/25\(수\) 휴무/);
  assert.equal(plain(g.gs.adminToday('582941')).requests.length, 1, '사장님 화면에서 승인할 수 있어요');
  const n = sentTo(g, 555).length;
  g.setKst('2026-11-17 15:20');
  g.gs.checkMissing();
  assert.equal(sentTo(g, 555).length, n, '한 번만 알려요');
});

test('퇴근 예정 10분 뒤에도 안 찍으면 본인에게 한 번 알리고, 지각한 날은 사유를 바로 남길 수 있어요', () => {
  const g = v3();
  g.gs.setSetting_('퇴근확인', '함'); // 퇴근 안 찍음 알림·안내를 켠 가게
  tgOn(g, { 김민우: '9002' });
  g.setKst('2026-11-16 10:12');
  punch(g, '김민우', '0123', 'in');
  g.gs.lateNote('김민우', '0123', '지하철 고장');
  assert.match(g.sheet('출퇴근기록').rowDisplay(2)[13], /지각 사유: 지하철 고장/);
  g.gs.lateNote('김민우', '0123', '2호선 지연');
  const memo = g.sheet('출퇴근기록').rowDisplay(2)[13];
  assert.ok(/지각 사유: 2호선 지연/.test(memo) && !/지하철 고장/.test(memo), '다시 적으면 바꿔요');
  assert.throws(() => g.gs.lateNote('이지은', '5678', '늦잠'), /오늘 지각 기록이 없어요/);
  g.setKst('2026-11-16 20:05');
  g.gs.checkMissing();
  assert.ok(!sentTo(g, 9002).some((t) => /퇴근을 아직 안 찍었어요/.test(t)), '10분 전에는 안 보내요');
  g.setKst('2026-11-16 20:15');
  g.gs.checkMissing();
  assert.match(sentTo(g, 9002).at(-1), /퇴근을 아직 안 찍었어요\n오늘 20:00 퇴근 예정이었어요/);
  const n = sentTo(g, 9002).length;
  g.setKst('2026-11-16 20:25');
  g.gs.checkMissing();
  assert.equal(sentTo(g, 9002).length, n, '한 번만');
});

test('외근·교육 요청: 승인되면 그날은 매장 밖에서도 찍히고 휴무표에 외근이 적혀요', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g);
  g.setKst('2026-11-16 09:00');
  const FAR = { lat: 37.7, lng: 126.978, acc: 10 };
  req(g, '김민우', '0123', 'out', { date: '2026-11-17', reason: '본사 교육', to: 'admin' });
  assert.throws(() => req(g, '김민우', '0123', 'out', { date: '2026-11-17', reason: '또' }), /이미 보냈어요/);
  assert.throws(() => req(g, '김민우', '0123', 'out', { date: '2026-11-18', reason: '' }), /어디서 무엇을/);
  const q = plain(g.gs.adminToday('582941')).requests[0];
  assert.deepEqual([q.kind, q.what], ['외근', '외근']);
  // 승인 전에는 매장 밖에서 못 찍어요
  g.setKst('2026-11-17 09:55');
  assert.throws(() => punch(g, '김민우', '0123', 'in', FAR), /떨어져 있어요/);
  g.gs.adminRequest('582941', q.id, true);
  assert.equal(mark(g, '김민우', '2026-11-17'), '외근');
  const r = punch(g, '김민우', '0123', 'in', FAR);
  assert.equal(r.late, 0);
  assert.match(g.sheet('출퇴근기록').rowDisplay(2)[13], /외근\(승인\)/);
  // 다음 날은 다시 매장에서만
  g.setKst('2026-11-18 09:55');
  assert.throws(() => punch(g, '김민우', '0123', 'in', FAR), /떨어져 있어요/);
  // 사장님 알림에는 [사장님 화면 열기] 단추가 붙어요
  const last = g.tg.sent.filter((m) => String(m.chat_id) === '555').at(-1);
  assert.deepEqual(plain(last.reply_markup), { inline_keyboard: [[{ text: '사장님 화면 열기', url: 'https://script.google.com/macros/s/TEST/exec?page=admin' }]] });
});

test('지점 이동 예약: 앞날을 고르면 그날 새벽에 자동으로 옮기고, 본인·사장님에게 알려요', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g, { 김민우: '9002' });
  g.setKst('2026-11-16 14:00');
  const c = plain(g.gs.adminMove('582941', '김민우', '가산', '2026-11-20'));
  assert.deepEqual(c.moveDue, { store: '가산', date: '2026-11-20' });
  assert.equal(c.store, '왕십리', '아직 안 옮겼어요');
  assert.match(c.note, /11\/20\(금\)에 자동으로 가산\(으\)로 옮겨요\. 본인에게 텔레그램으로 알렸어요/);
  assert.match(sentTo(g, 9002).at(-1), /지점 이동 예정\n11\/20\(금\)부터 가산 지점으로 옮겨요/);
  assert.deepEqual(plain(g.gs.adminHrList('582941')).list.find((x) => x.name === '김민우').moveDue, { store: '가산', date: '2026-11-20' });
  // 그날 전에는 그대로
  g.setKst('2026-11-19 12:00');
  g.gs.checkMissing();
  assert.equal(g.gs.findStaff_('김민우').store, '왕십리');
  // 그날 새벽 5시 전에도 그대로(전날 밤 근무를 자정 넘겨 끝내는 사람)
  g.setKst('2026-11-20 04:50');
  g.gs.checkMissing();
  assert.equal(g.gs.findStaff_('김민우').store, '왕십리');
  g.setKst('2026-11-20 05:10');
  g.gs.checkMissing();
  assert.equal(g.gs.findStaff_('김민우').store, '가산');
  assert.equal(hrRow(g, '김민우')['이동 기록'], '2026-11-20 왕십리→가산');
  assert.equal(monthRowOf(g, '2026-11', '김민우').v[1], '가산');
  assert.match(sentTo(g, 9002).at(-1), /오늘부터 가산 지점이에요/);
  assert.match(sentTo(g, 555).at(-1), /지점 이동\n[^\n]*\n김민우: 왕십리 → 가산 \(예약해 둔 이동\)/);
  assert.equal(plain(g.gs.adminHrGet('582941', '김민우')).moveDue, null);
  const n = sentTo(g, 555).length;
  g.setKst('2026-11-20 05:20');
  g.gs.checkMissing();
  assert.equal(sentTo(g, 555).length, n, '한 번만');
});

test('지점 이동 예약: 취소, 다시 예약하면 바뀜, 이름을 바꿔도 따라가고, 퇴사하면 없어져요', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  g.gs.adminMove('582941', '김민우', '가산', '2026-11-20');
  g.gs.adminMove('582941', '김민우', '가산', '2026-11-25'); // 날짜 바꾸기
  assert.equal(plain(g.gs.adminHrGet('582941', '김민우')).moveDue.date, '2026-11-25');
  const c = plain(g.gs.adminMoveCancel('582941', '김민우'));
  assert.equal(c.moveDue, null);
  assert.match(c.note, /지점 이동 예약\(11\/25\(수\) 가산\)을 취소했어요/);
  assert.throws(() => g.gs.adminMoveCancel('582941', '김민우'), /예약해 둔 지점 이동이 없어요/);
  // 이름 바꾸기
  g.gs.adminMove('582941', '김민우', '가산', '2026-11-25');
  g.gs.adminRename('582941', '김민우', '김민우A');
  assert.equal(plain(g.gs.adminHrGet('582941', '김민우A')).moveDue.store, '가산');
  // 퇴사 예정일보다 뒤로는 예약할 수 없어요
  g.gs.adminRetire('582941', '이지은', '2026-11-20', '자진 퇴사');
  assert.throws(() => g.gs.adminMove('582941', '이지은', '왕십리', '2026-11-25'), /마지막 근무일\(2026-11-20\)보다 뒤/);
  // 바로 퇴사 처리하면 예약도 없어져요
  g.gs.adminRetire('582941', '김민우A', '2026-11-15', '자진 퇴사');
  assert.equal(plain(g.gs.adminHrGet('582941', '김민우A')).moveDue, null);
  g.setKst('2026-11-25 06:00');
  g.gs.checkMissing();
  assert.equal(g.gs.findStaff_('김민우A').store, '왕십리');
  // 오늘 날짜로 옮기면 예약은 지워져요
  g.setKst('2026-11-26 10:00');
  g.gs.adminMove('582941', '최유나', '왕십리', '2026-11-30');
  g.gs.adminMove('582941', '최유나', '왕십리', '2026-11-26');
  assert.equal(plain(g.gs.adminHrGet('582941', '최유나')).moveDue, null);
  assert.equal(g.gs.findStaff_('최유나').store, '왕십리');
  assert.throws(() => g.gs.adminMove(MGR, '최유나', '가산', '2026-11-30'), /관리자/);
});

test('휴직: 기간 동안 쉬는 날로 보고 휴무표에 적어요. 결근?·미출근 알림이 없고 그 달은 만근이 아니에요', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g);
  g.setKst('2026-11-16 09:00');
  g.gs.setMark_('2026-11-19', '김민우', () => '월차');
  const c = plain(g.gs.adminAway('582941', '김민우', '2026-11-17', '2026-12-10', '병가'));
  assert.deepEqual(c.away, { from: '2026-11-17', to: '2026-12-10', why: '병가', on: false });
  assert.equal(c.moves, '2026-11-17 휴직(~2026-12-10, 병가)');
  assert.match(c.note, /11\/17\(화\)부터 12\/10\(목\)까지 휴직으로 넣었어요/);
  assert.equal(mark(g, '김민우', '2026-11-17'), '휴직');
  assert.equal(mark(g, '김민우', '2026-11-19'), '월차', '이미 적힌 말은 그대로');
  assert.equal(mark(g, '김민우', '2026-11-30'), '휴직');
  assert.equal(mark(g, '김민우', '2026-12-10'), '휴직', '다음 달 탭이 있으면 같이');
  assert.equal(mark(g, '김민우', '2026-12-11'), '');
  assert.equal(mark(g, '김민우', '2026-11-16'), '');
  // 만근 수식에 휴직 조건이 들어 있어요
  const me = monthRowOf(g, '2026-11', '김민우');
  const full = colOf(g.sheet('26.11'), '만근');
  assert.match(String(g.sheet('26.11').cells.get(me.r + ',' + full)), /REGEXMATCH\(K\d+:AO\d+&"","휴직"\)\),"아님: 휴직 "/);
  // 그 기간은 쉬는 날: 미출근 알림도, 밤의 결근?도 없어요
  g.setKst('2026-11-17 10:30');
  assert.equal(g.gs.schedFor_(g.gs.findStaff_('김민우'), '2026-11-17'), null);
  g.gs.checkMissing();
  assert.ok(!sentTo(g, 555).some((t) => /아직 출근 안 찍은 직원[\s\S]*김민우/.test(t)));
  g.setKst('2026-11-17 23:40');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-17'), '휴직');
  const today = plain(g.gs.adminToday('582941')).list.find((x) => x.name === '김민우');
  assert.deepEqual([today.status, today.mark], ['휴무', '휴직']);
  const row = plain(g.gs.adminHrList('582941')).list.find((x) => x.name === '김민우');
  assert.deepEqual(row.away, { from: '2026-11-17', to: '2026-12-10', on: true });
  // 휴직 중에 출근을 찍으면 사장님께 알려요
  g.setKst('2026-11-18 09:55');
  punch(g, '김민우', '0123', 'in');
  assert.match(sentTo(g, 555).at(-1), /휴직 중인 직원이 출근을 찍었어요\n[^\n]*\n김민우 \(왕십리\) 09:55/);
  assert.throws(() => g.gs.adminAway('582941', '김민우', '2026-12-01', '2026-11-20'), /앞이에요/);
  assert.throws(() => g.gs.adminAway(MGR, '김민우', '2026-12-01', '2026-12-20'), /관리자/);
});

test('휴직: 일찍 끝내면 뒤 날짜 표시를 지우고 복직을 남겨요. 시작 전이면 통째로 취소, 기간을 다시 넣으면 바뀌어요', () => {
  const g = v3();
  g.setKst('2026-11-16 09:00');
  g.gs.adminAway('582941', '김민우', '2026-11-12', '2026-12-10', '');
  assert.equal(mark(g, '김민우', '2026-11-12'), '휴직', '지난 날도 빈 칸이면 적어요');
  // 이미 시작한 휴직은 첫날을 바꿀 수 없고, 끝나는 날만 바꿔요(지난 칸과 이동 기록 줄은 그대로)
  assert.throws(() => g.gs.adminAway('582941', '김민우', '2026-11-14', '2026-11-30', ''), /첫날을 바꿀 수 없어요/);
  const c1 = plain(g.gs.adminAway('582941', '김민우', '2026-11-12', '2026-11-30', '개인 사정'));
  assert.equal(c1.moves, '2026-11-12 휴직(~2026-11-30, 개인 사정)', '그 줄을 바꿔 적어요');
  assert.match(c1.note, /11\/30\(월\)까지로 줄였어요/);
  assert.equal(mark(g, '김민우', '2026-11-12'), '휴직', '지난 칸은 그대로');
  assert.equal(mark(g, '김민우', '2026-12-05'), '');
  assert.equal(mark(g, '김민우', '2026-11-30'), '휴직');
  const c1b = plain(g.gs.adminAway('582941', '김민우', '2026-11-12', '2026-12-03', '개인 사정'));
  assert.match(c1b.note, /12\/03\(목\)까지로 늘렸어요/);
  assert.equal(mark(g, '김민우', '2026-12-02'), '휴직');
  g.gs.adminAway('582941', '김민우', '2026-11-12', '2026-11-30', '개인 사정');
  // 일찍 끝내기: 날짜를 안 주면 어제까지
  g.setKst('2026-11-20 09:00');
  const c2 = plain(g.gs.adminAwayEnd('582941', '김민우', ''));
  assert.equal(c2.away, null, '끝난 휴직은 카드에서 빠져요');
  assert.equal(c2.moves, '2026-11-12 휴직(~2026-11-30, 개인 사정) · 2026-11-20 복직');
  assert.equal(mark(g, '김민우', '2026-11-19'), '휴직');
  assert.equal(mark(g, '김민우', '2026-11-20'), '');
  assert.ok(g.gs.schedFor_(g.gs.findStaff_('김민우'), '2026-11-20'), '다시 근무일');
  // 시작 전 취소
  g.gs.adminAway('582941', '이지은', '2026-12-01', '2026-12-31', '');
  const c3 = plain(g.gs.adminAwayEnd('582941', '이지은', ''));
  assert.equal(c3.away, null);
  assert.equal(c3.moves, '');
  assert.match(c3.note, /휴직을 취소했어요/);
  assert.equal(mark(g, '이지은', '2026-12-15'), '');
  assert.throws(() => g.gs.adminAwayEnd('582941', '이지은', ''), /넣어 둔 휴직이 없어요/);
});

test('휴직: 나중에 생긴 달 탭은 10분 검사가 채우고, 퇴사하면 마지막 근무일 뒤 표시를 지워요', () => {
  const g = v3();
  g.setKst('2026-11-16 09:00');
  g.gs.adminAway('582941', '최유나', '2026-11-20', '2027-02-10', '');
  assert.ok(!g.sheet('27.01'));
  g.setKst('2026-12-21 09:00');
  g.gs.checkMissing(); // 20일이 지나 다음 달(1월) 탭이 생겨요
  assert.equal(mark(g, '최유나', '2027-01-05'), '휴직');
  assert.equal(mark(g, '최유나', '2026-12-25'), '휴직');
  // 지난 날을 사장님이 지웠으면 다시 채우지 않아요
  g.gs.setMark_('2026-12-01', '최유나', () => '');
  g.gs.setMark_('2026-12-28', '최유나', () => '');
  g.gs.GRID_ = {};
  g.gs.checkMissing();
  assert.equal(mark(g, '최유나', '2026-12-01'), '');
  assert.equal(mark(g, '최유나', '2026-12-28'), '휴직', '앞날은 다시 채워요');
  // 휴직 중 퇴사: 마지막 근무일 뒤 표시는 지우고, 다음 달 줄은 빠져요
  const c = plain(g.gs.adminRetire('582941', '최유나', '2026-12-10', '자진 퇴사'));
  assert.equal(c.away, null);
  assert.equal(mark(g, '최유나', '2026-12-10'), '휴직');
  assert.equal(mark(g, '최유나', '2026-12-11'), '퇴사');
  assert.equal(mark(g, '최유나', '2026-12-20'), '');
  assert.equal(monthRowOf(g, '2027-01', '최유나'), null);
});

test('인사 카드 체크 칸: 입사 서류·퇴사 정리를 체크하면 [인사] 탭에 적히고, 남은 개수가 목록에 보여요', () => {
  const g = v3();
  g.setKst('2026-11-16 09:00');
  const c0 = plain(g.gs.adminHrGet('582941', '김민우'));
  assert.deepEqual(c0.docs, { items: ['근로계약서', '신분증 사본', '통장 사본', '개인정보 보안 서약서'], done: [] });
  assert.equal(c0.offb.items.length, 6);
  const save = (name, extra) => {
    const c = plain(g.gs.adminHrGet('582941', name));
    return plain(g.gs.adminHrSave('582941', name, Object.assign({ start: c.start, phone: c.phone, addr: c.addr, bank: c.bank, account: c.account, holder: c.holder, emergency: c.emergency, memo: c.memo }, extra)));
  };
  const c1 = save('김민우', { docs: ['근로계약서', '통장 사본', '통장 사본', ''] });
  assert.deepEqual(c1.docs.done, ['근로계약서', '통장 사본']);
  assert.equal(hrRow(g, '김민우')['입사 서류'], '근로계약서, 통장 사본');
  const list = () => plain(g.gs.adminHrList('582941')).list;
  assert.equal(list().find((x) => x.name === '김민우').docsLeft, 2);
  assert.equal(list().find((x) => x.name === '이지은').docsLeft, 4);
  assert.equal(list().find((x) => x.name === '김민우').offLeft, 0, '퇴사 정리는 퇴사 예정·퇴사한 사람만');
  // 체크 칸을 안 보낸 저장(예전 화면)은 그대로 둬요
  assert.deepEqual(save('김민우', {}).docs.done, ['근로계약서', '통장 사본']);
  // 퇴사 예정이면 퇴사 정리도 세요
  g.gs.adminRetire('582941', '김민우', '2026-11-30', '자진 퇴사');
  assert.equal(list().find((x) => x.name === '김민우').offLeft, 6);
  save('김민우', { offb: ['사직서', '인수인계'] });
  assert.equal(hrRow(g, '김민우')['퇴사 정리'], '사직서, 인수인계');
  assert.equal(list().find((x) => x.name === '김민우').offLeft, 4);
  // 항목은 [설정]에서 바꿀 수 있어요. 목록에서 빠진 예전 항목도 체크돼 있으면 그대로 남아요
  g.gs.setSetting_('입사서류목록', '근로계약서, 보건증');
  const c2 = plain(g.gs.adminHrGet('582941', '김민우'));
  assert.deepEqual(c2.docs, { items: ['근로계약서', '보건증'], done: ['근로계약서', '통장 사본'] });
  assert.equal(list().find((x) => x.name === '김민우').docsLeft, 1);
});

test('월 마감: 그달 숫자를 장부 탭에 적고, 그달 날짜의 요청·시간 고치기·결근? 정리를 막아요', () => {
  const g = v3({ email: 'owner@example.com' });
  // 10월 탭을 만들고 기록을 넣어요
  g.setKst('2026-10-05 10:07');
  g.gs.setup();
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-10-05 20:01');
  punch(g, '김민우', '0123', 'out');
  g.gs.setMark_('2026-10-12', '김민우', () => '월차');
  g.gs.setMark_('2026-10-13', '이지은', () => '결근?');
  g.gs.setMark_('2026-10-14', '최유나', () => '휴무');
  // 달이 안 끝났으면 못 해요
  assert.throws(() => g.gs.adminMonthClose('582941', '2026-10'), /달이 끝난 뒤에/);
  assert.equal(plain(g.gs.adminIssues('582941', '2026-10')).canClose, false);
  // 말일 밤 정리가 끝나기 전(다음 날 새벽 6시 전)에는 못 해요
  g.setKst('2026-11-01 00:20');
  assert.throws(() => g.gs.adminMonthClose('582941', '2026-10'), /아침 6시 뒤/);
  g.setKst('2026-11-03 14:20');
  assert.deepEqual([plain(g.gs.adminIssues('582941', '2026-10')).canClose, plain(g.gs.adminIssues('582941', '2026-10')).closed], [true, '']);
  // 기다리는 요청이 있으면 먼저 처리
  req(g, '김민우', '0123', 'fix', { date: '2026-10-30', which: 'out', time: '20:00', reason: '깜빡', to: 'admin' });
  assert.throws(() => g.gs.adminMonthClose('582941', '2026-10'), /기다리는 요청이 1건/);
  g.gs.adminRequest('582941', plain(g.gs.adminToday('582941')).requests[0].id, false);
  // 결근?이 남아 있으면 한 번 더 물어봐요
  const need = plain(g.gs.adminMonthClose('582941', '2026-10'));
  assert.equal(need.need, true);
  assert.ok(need.absent >= 1);
  assert.equal(g.gs.isClosed_('2026-10'), false);
  assert.throws(() => g.gs.adminMonthClose(MGR, '2026-10', true), /관리자/);
  const r = plain(g.gs.adminMonthClose('582941', '2026-10', true));
  assert.equal(r.closed, '2026-11-03 14:20');
  assert.match(r.done, /10월을 마감했어요\. \d+명의 숫자를 \[월 마감 2026\] 탭에 적어 뒀어요/);
  assert.throws(() => g.gs.adminMonthClose('582941', '2026-10', true), /이미 마감/);
  // 장부
  const book = sheetRows(g.sheet('월 마감 2026'));
  assert.deepEqual(book[0].slice(0, 6), ['월', '매장', '이름', '출근 기록(일)', '휴무', '월차 씀']);
  const mine = book.find((x) => x[2] === '김민우');
  assert.deepEqual([mine[0], mine[1], mine[3], mine[5], mine[9], mine[10], mine[14]], ['2026-10', '왕십리', '1', '1', '1', '7', '2026-11-03 14:20']);
  assert.equal(book.find((x) => x[2] === '이지은')[11], '1', '결근? 1칸');
  assert.equal(book.find((x) => x[2] === '최유나')[4], '1', '휴무 1');
  // 탭 보호(경고만)와 탭 색
  const tab = g.sheet('26.10');
  assert.deepEqual(tab.getProtections().map((p) => [p.getDescription(), p.isWarningOnly()]), [['월 마감 2026-11-03 14:20', true]]);
  assert.equal(tab.tabColor, '#9ca3af');
  // 막히는 것들
  assert.throws(() => req(g, '김민우', '0123', 'fix', { date: '2026-10-30', which: 'out', time: '20:00', reason: '깜빡' }), /10월은 마감한 달이라 요청을 보낼 수 없어요/);
  assert.throws(() => g.gs.adminSetTime('582941', '김민우', '2026-10-05', 'out', '20:30'), /10월은 마감한 달/);
  assert.throws(() => g.gs.adminFixAbsent('582941', [{ name: '이지은', date: '2026-10-13' }], '무급', ''), /10월은 마감한 달/);
  assert.throws(() => g.gs.adminRetire('582941', '최유나', '2026-10-20'), /10월은 마감한 달/);
  assert.equal(mark(g, '이지은', '2026-10-13'), '결근?');
  // 이번 달은 그대로 돼요
  req(g, '김민우', '0123', 'off', { date: '2026-11-10', offType: '휴무', reason: '집안일', to: 'admin' });
  // 마감 취소 → 고치고 → 다시 마감하면 장부의 그달 줄이 새로 적혀요
  const o = plain(g.gs.adminMonthOpen('582941', '2026-10'));
  assert.deepEqual([o.closed, o.canClose], ['', true]);
  assert.deepEqual(tab.getProtections(), []);
  assert.throws(() => g.gs.adminMonthOpen('582941', '2026-10'), /마감한 달이 아니에요/);
  assert.equal(mark(g, '김민우', '2026-10-30'), '결근?', '거절된 요청의 날은 결근?으로 적혀 있어요');
  g.gs.adminFixAbsent('582941', [{ name: '이지은', date: '2026-10-13' }, { name: '김민우', date: '2026-10-30' }], '무급', '');
  g.setKst('2026-11-04 09:00');
  const r2 = plain(g.gs.adminMonthClose('582941', '2026-10'));
  assert.equal(r2.closed, '2026-11-04 09:00', '결근?이 없으면 바로 마감');
  const book2 = sheetRows(g.sheet('월 마감 2026'));
  assert.equal(book2.filter((x) => x[2] === '이지은').length, 1, '그달 줄은 한 번만');
  assert.deepEqual([book2.find((x) => x[2] === '이지은')[11], book2.find((x) => x[2] === '이지은')[14]], ['0', '2026-11-04 09:00']);
});

test('월 마감: 그달 밤의 하루 마감 정리를 못 했으면 오후에 그 정리를 한 뒤에 마감해요(결근?·대체휴무 적립이 빠진 채 잠기지 않게). 이제는 못 하는 밤이면 안 막아요', () => {
  const g = v3();
  const nov = () => plain(g.gs.adminIssues('582941', '2026-11'));
  const why = (d) => d + ' 하루 마감 정리를 아직 못 했어요. 오후 1시~6시에 저절로 하니 그 뒤에 해주세요.';
  runAt(g, '2026-11-28 23:35'); // 29일·30일 밤을 못 돌았어요
  g.setKst('2026-12-01 09:10');
  assert.deepEqual([nov().canClose, nov().closeWhy], [false, why('11/29(일)')]);
  assert.throws(() => g.gs.adminMonthClose('582941', '2026-11', true), (e) => e.message === why('11/29(일)'));
  runAt(g, '2026-12-01 13:05');
  assert.deepEqual([nov().canClose, nov().closeWhy], [false, why('11/30(월)')], '한 번에 하룻밤씩 해요');
  runAt(g, '2026-12-01 13:15');
  assert.deepEqual([nov().canClose, nov().closeWhy, mark(g, '이지은', '2026-11-30')], [true, '', '결근?']);
  assert.equal(plain(g.gs.adminMonthClose('582941', '2026-11', true)).closed, '2026-12-01 13:15');
  // 자동 실행이 계속 멈춰 있어서 이제는 못 하는 밤이면 안 막아요. 이번 달의 못 한 밤도 지난달 마감을 안 막아요
  const h = v3();
  runAt(h, '2026-11-29 23:35');
  for (const [when, ok] of [['2026-12-03 17:50', false], ['2026-12-03 18:00', true]]) {
    h.setKst(when);
    assert.equal(plain(h.gs.adminIssues('582941', '2026-11')).canClose, ok, when);
  }
  const k = v3();
  runAt(k, '2026-11-30 23:35');
  k.setKst('2026-12-02 09:00'); // 12/1 밤을 못 돌았어요
  assert.equal(plain(k.gs.adminIssues('582941', '2026-11')).canClose, true);
});

test('월 마감: 마감한 달의 요청은 승인이 막히고, 가져오기는 건너뛰고, 5일부터 하루 요약에 알려줘요', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g);
  g.setKst('2026-10-29 10:00');
  g.gs.setup();
  req(g, '김민우', '0123', 'off', { date: '2026-10-30', offType: '휴무', reason: '집안일', to: 'admin' });
  const id = plain(g.gs.adminToday('582941')).requests[0].id;
  // 요청이 남은 채로 마감이 됐다고 치고(직접 표시) 승인을 눌러 봐요
  g.setKst('2026-11-05 10:00');
  g.gs.checkMissing();
  PropertiesServiceSet(g, 'monthClosed', JSON.stringify({ '2026-10': '2026-11-05 09:00' }));
  assert.throws(() => g.gs.adminRequest('582941', id, true), /10월은 마감한 달이라 바꿀 수 없어요/);
  g.gs.adminRequest('582941', id, false); // 거절은 돼요
  // 하루 요약: 마감했으면 알림이 없어요
  g.setKst('2026-11-05 23:40');
  g.gs.checkMissing();
  assert.ok(!sentTo(g, 555).some((t) => /아직 마감하지 않았어요/.test(t)));
  // 마감을 풀면 다음 날 밤 요약에 나와요
  g.gs.adminMonthOpen('582941', '2026-10');
  g.setKst('2026-11-06 23:40');
  g.gs.checkMissing();
  assert.match(sentTo(g, 555).at(-1), /10월을 아직 마감하지 않았어요 → 사장님 화면 \[월별\]에서 10월을 열고 \[마감하기\]/);
});

test('휴무 바꾸기: 원래 쉬는 날에 출근하고 다른 날 쉬어요. 승인되면 두 날이 근무표에서 맞바뀌어요', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g, { 김민우: '9002' });
  g.setKst('2026-11-16 09:00');
  // 김민우: 토·일 휴무(11/21 토, 11/22 일), 11/24(화)는 근무
  assert.equal(g.gs.schedFor_(g.gs.findStaff_('김민우'), '2026-11-21'), null);
  req(g, '김민우', '0123', 'move', { dateFrom: '2026-11-21', date: '2026-11-24', reason: '가족 모임이 화요일로 바뀜', to: 'admin' });
  const q = plain(g.gs.adminToday('582941')).requests[0];
  assert.deepEqual([q.kind, q.date, q.from, q.what], ['바꾸기', '2026-11-24', '2026-11-21', '2026-11-21 출근 10:00-20:00']);
  assert.match(sentTo(g, 555).at(-1), /휴무 바꾸기 요청\n[^\n]*\n11\/24\(화\) 쉬고, 대신 11\/21\(토\) 10:00-20:00 출근/);
  // 같은 날을 또 바꾸거나, 그 날에 다른 휴무 요청은 안 돼요
  assert.throws(() => req(g, '김민우', '0123', 'move', { dateFrom: '2026-11-21', date: '2026-11-25', reason: '또' }), /11\/21을\(를\) 바꾸는 요청을 이미/);
  assert.throws(() => req(g, '김민우', '0123', 'off', { date: '2026-11-24', offType: '월차', reason: '또' }), /이미 휴무 바꾸기 요청이 있어요/);
  // 잘못 고른 날
  assert.throws(() => req(g, '김민우', '0123', 'move', { dateFrom: '2026-11-23', date: '2026-11-25', reason: 'x' }), /11\/23\(월\)은 원래 근무하는 날이에요/);
  assert.throws(() => req(g, '김민우', '0123', 'move', { dateFrom: '2026-11-28', date: '2026-11-29', reason: 'x' }), /11\/29\(일\)은 원래 쉬는 날이에요/);
  assert.throws(() => req(g, '김민우', '0123', 'move', { dateFrom: '2026-11-28', date: '2026-11-28', reason: 'x' }), /같아요/);
  assert.throws(() => req(g, '김민우', '0123', 'move', { dateFrom: '2026-11-14', date: '2026-11-25', reason: 'x' }), /60일 안/);
  assert.throws(() => req(g, '김민우', '0123', 'move', { dateFrom: '2026-11-28', date: '2026-11-25', reason: '' }), /사유/);
  g.gs.setMark_('2026-11-28', '김민우', () => '월차');
  assert.throws(() => req(g, '김민우', '0123', 'move', { dateFrom: '2026-11-28', date: '2026-11-25', reason: 'x' }), /'월차'\(으\)로 적혀 있어서 바꿀 수 없어요/);
  // 승인: 11/24는 휴무, 11/21은 근무변경으로 10:00-20:00 출근
  g.gs.adminRequest('582941', q.id, true);
  assert.equal(mark(g, '김민우', '2026-11-24'), '쉼', "요일로 쉬는 날을 옮긴 거라 '쉼'(그달 휴무 수가 늘지 않게)");
  const s21 = g.gs.schedFor_(g.gs.findStaff_('김민우'), '2026-11-21');
  assert.deepEqual([s21.start, s21.end], [600, 1200]);
  assert.equal(g.gs.schedFor_(g.gs.findStaff_('김민우'), '2026-11-24'), null);
  assert.match(changeRows(g).at(-1).join('|'), /2026-11-21\|김민우\|10:00-20:00\|휴무 바꾸기: 11\/24\(화\) 대신 출근/);
  assert.match(sentTo(g, 9002).at(-1), /휴무 바꾸기 요청이 승인됐어요\n11\/24\(화\) 쉬고, 대신 11\/21\(토\) 10:00-20:00 출근/);
  const mine = plain(g.gs.getRequests('김민우', '0123')).mine[0];
  assert.deepEqual([mine.kind, mine.from, mine.state], ['바꾸기', '2026-11-21', '승인']);
  // 바뀐 쉬는 날(11/21)에 안 나오면 밤 마감이 결근?을 적어요
  g.setKst('2026-11-21 23:40');
  g.gs.checkMissing();
  assert.equal(mark(g, '김민우', '2026-11-21'), '결근?');
});

test('휴무 바꾸기: 휴무표에 휴무로 적힌 날도 바꿀 수 있고, 지난 쉬는 날은 출근 기록이 있어야 승인돼요', () => {
  const g = v3();
  g.setKst('2026-11-16 09:00');
  // 이지은: 수·일 휴무. 휴무표에 고른 휴무 11/20(금) → 11/25(수)는 원래 쉬는 날
  g.gs.setMark_('2026-11-20', '이지은', () => '휴무');
  req(g, '이지은', '5678', 'move', { dateFrom: '2026-11-20', date: '2026-11-19', reason: '병원 예약이 목요일', to: 'admin' });
  const id = plain(g.gs.adminToday('582941')).requests[0].id;
  g.gs.adminRequest('582941', id, true);
  assert.equal(mark(g, '이지은', '2026-11-20'), '', '휴무 표시를 지우면 원래 근무하는 날');
  assert.equal(mark(g, '이지은', '2026-11-19'), '휴무');
  assert.ok(g.gs.schedFor_(g.gs.findStaff_('이지은'), '2026-11-20'));
  assert.ok(!changeRows(g).some((r) => r[1] === '이지은'), '근무변경은 필요 없어요');
  // 지난 쉬는 날: 그날 출근을 안 찍었으면 승인 안 돼요
  req(g, '이지은', '5678', 'move', { dateFrom: '2026-11-18', date: '2026-11-24', reason: '수요일에 나올게요', to: 'admin' });
  const id2 = plain(g.gs.adminToday('582941')).requests[0].id;
  g.setKst('2026-11-19 10:00');
  assert.throws(() => g.gs.adminRequest('582941', id2, true), /이미 지났는데 그날 출근 기록이 없어요/);
  g.gs.adminRequest('582941', id2, false);
  // 점장은 승인 못 해요(관리자만)
  assert.throws(() => g.gs.adminRequest(MGR, id2, true), /관리자/);
});

test('휴무 바꾸기: 밤 마감이 이미 쌓은 뒤에 보낸 요청도 승인하면 쌓인 대체휴무를 되돌려요(공휴일 출근도 쌓는 가게의 공휴일은 그대로)', () => {
  for (const hol of [false, true]) {
    const g = v3();
    if (hol) { g.gs.setSetting_('공휴일추가', '2026-11-21 회사창립일'); g.gs.setSetting_('대체휴무적립', '휴무날·공휴일'); }
    g.setKst('2026-11-21 10:00'); // 토요일: 김민우가 원래 쉬는 요일
    punch(g, '김민우', '0123', 'in');
    g.setKst('2026-11-21 20:00');
    punch(g, '김민우', '0123', 'out');
    g.setKst('2026-11-21 23:35');
    g.gs.checkMissing();
    assert.equal(g.gs.subBalance_('김민우').left, 1);
    g.setKst('2026-11-21 23:50');
    req(g, '김민우', '0123', 'move', { dateFrom: '2026-11-21', date: '2026-11-24', reason: '오늘 나왔어요', to: 'admin' });
    g.setKst('2026-11-22 10:00');
    g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true);
    assert.equal(mark(g, '김민우', '2026-11-24'), '쉼');
    g.gs.MEMO_ = {};
    assert.equal(g.gs.subBalance_('김민우').left, hol ? 1 : 0);
  }
});

test('휴무 바꾸기: 원래 쉬는 날에 다른 매장에서 일했으면 지각은 그 매장 시간으로 세요(휴무로 적힌 날·요일로 쉬는 날, 승인이 나중이든 먼저든)', () => {
  // 왕십리(10:00-20:00) 사람이 11/21(토) 대신 11/24(화)에 쉬기로 하고, 토요일에 가산(12:00-21:00)에서 일해요
  const move = (name, pin, was) => {
    const g = v3();
    g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
    if (was) g.gs.setMark_('2026-11-21', name, () => was);
    g.setKst('2026-11-16 09:00');
    req(g, name, pin, 'move', { dateFrom: '2026-11-21', date: '2026-11-24', reason: '모임', to: 'admin' });
    return {
      g, ok: () => g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true),
      come: () => { g.setKst('2026-11-21 11:55'); return punch(g, name, pin, 'in', { ...GASAN, acc: 10 }).late; },
      leave: () => { g.setKst('2026-11-21 21:00'); punch(g, name, pin, 'out', { ...GASAN, acc: 10 }); g.setKst('2026-11-22 10:00'); },
      row: () => { // 예정출근 · 예정퇴근 · 지각 · 조퇴 · 차감
        g.gs.MEMO_ = {};
        const v = g.gs.findLog_(g.sheet('출퇴근기록'), '2026-11-21', name).vals.map(String);
        return [v[3], v[4], v[7], v[8], v[10]];
      },
      marks: () => [mark(g, name, '2026-11-21'), mark(g, name, '2026-11-24')],
    };
  };
  const fine = ['12:00', '21:00', '', '', ''];
  // 박점장은 토요일이 근무하는 요일이라 휴무표의 '휴무'로 쉬고, 김민우는 요일로 쉬어요
  for (const [name, pin, was, off] of [['박점장', '246813', '휴무', '휴무'], ['김민우', '0123', '', '쉼']]) {
    for (const first of [false, true]) {
      const a = move(name, pin, was), say = name + (first ? ': 먼저 승인' : ': 일한 뒤 승인');
      if (first) a.ok();
      assert.equal(a.come(), 0, say);
      a.leave();
      if (!first) a.ok();
      assert.deepEqual(a.row(), fine, say);
      assert.deepEqual(a.marks(), ['가산', off], say + ' - 일한 날에는 휴무 글자가 안 남아요');
      // 먼저 승인된 날은 보통 근무일과 같아요: 지원 계획 없이 다른 매장에서 찍었으면 자기 매장 기준 지각을 [의심기록]에 남겨요
      if (first) {
        assert.deepEqual(suspects(a.g).map((x) => x.slice(1, 4)),
          [[name, '다른 매장에서 찍음', '가산 출근 11:55 · 휴무표·근무변경에 계획 없음 · 자기 매장(왕십리) 기준이면 지각 115분']]);
      }
    }
  }
  // 승인한 뒤에 사장님이 [근무변경]에 그날 시간을 따로 정했으면 그 시간이에요
  const b = move('김민우', '0123', '');
  b.ok();
  b.g.gs.addChange_('2026-11-21', '김민우', '11:00-20:00', '사장님이 정함');
  assert.equal(b.come(), 55);
  assert.equal(suspects(b.g).length, 0, '사장님이 정한 날은 계획된 근무예요');
  // 폰이 고장 나서 대신 찍어 줄 때도 같아요(휴무표에 지원 매장을 적어 둔 날)
  const c = move('김민우', '0123', '');
  c.ok();
  c.g.gs.setMark_('2026-11-21', '김민우', () => '가산');
  c.g.setKst('2026-11-21 11:55');
  c.g.gs.proxyPunch('582941', '김민우', 'in', '폰 고장');
  assert.deepEqual(c.row(), fine);
});

test('지원 간 매장 시간: 휴무 바꾸기·휴무 취소로 나온 날은 [근무표]에서 잘못 눌렀다 지우거나 월차를 취소해도 그대로고, 사장님이 정한 시간은 그 시간이에요', () => {
  // 왕십리(10:00-20:00) 사람이 요일로 쉬는 11/21(토)에 가산(12:00-21:00)에서 11:55~21:01 일해요
  const SAT = '2026-11-21';
  const world = () => {
    const g = v3();
    g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
    g.setKst('2026-11-16 09:00');
    const send = (kind, extra) => { req(g, '김민우', '0123', kind, { reason: '모임', to: 'admin', ...extra }); g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true); };
    return {
      g,
      swap: () => send('move', { dateFrom: SAT, date: '2026-11-24' }),
      leave: () => send('off', { date: SAT, offType: '월차' }),
      cancel: () => send('cancel', { date: SAT }),
      tap: (...words) => words.forEach((w) => g.gs.adminSetMark('582941', '2026-11', '김민우', 21, w)), // 사장님이 [근무표]에서 차례로 눌러요('' = 지우기)
      work: () => {
        g.setKst(SAT + ' 11:55');
        punch(g, '김민우', '0123', 'in', { ...GASAN, acc: 10 });
        g.setKst(SAT + ' 21:01');
        punch(g, '김민우', '0123', 'out', { ...GASAN, acc: 10 });
        g.setKst('2026-11-22 10:00');
      },
      row: () => { // 예정출근 · 예정퇴근 · 지각 · 차감
        g.gs.MEMO_ = {};
        const v = g.gs.findLog_(g.sheet('출퇴근기록'), SAT, '김민우').vals.map(String);
        return [v[3], v[4], v[7], v[10]];
      },
    };
  };
  const fine = ['12:00', '21:00', '', ''];
  // 1) 바꾸기로 나온 날을 다음 날 사장님이 잘못 눌렀다가 되돌려요
  for (const words of [['휴무', ''], ['월차', ''], ['반차', ''], ['대체', ''], ['휴무', '결근'], ['휴무', '', '월차', '결근', '']]) {
    const a = world();
    a.swap();
    a.work();
    assert.deepEqual(a.row(), fine);
    a.tap(...words);
    assert.deepEqual(a.row(), fine, words.map((w) => w || '지우기').join(' → '));
  }
  // 2) 바꾸기 → 그날 월차 → 취소: 앱이 되살린 시간은 앱이 채운 시간이에요
  const b = world();
  b.swap();
  b.leave();
  b.cancel();
  b.work();
  assert.deepEqual(b.row(), fine);
  assert.equal(mark(b.g, '김민우', SAT), '가산');
  assert.deepEqual(suspects(b.g).map((x) => x[3]), ['가산 출근 11:55 · 휴무표·근무변경에 계획 없음 · 자기 매장(왕십리) 기준이면 지각 115분'], '다른 근무일처럼 [의심기록]에 남아요');
  // 3) 요일로 쉬는데 칸에도 '휴무'가 적힌 날의 취소
  const c = world();
  c.g.gs.setMark_(SAT, '김민우', () => '휴무');
  c.cancel();
  c.work();
  assert.deepEqual(c.row(), fine);
  // 4) 사장님이 [근무변경]에 따로 정한 시간이면, 휴무로 눌렀다 지우거나 월차를 취소해서 되살린 줄도 그 시간이에요
  const own = ['11:00', '20:00', '55', '11,000'];
  for (const back of [(w) => w.tap('휴무', ''), (w) => { w.leave(); w.cancel(); }, (w) => { w.leave(); w.cancel(); w.tap('휴무', '결근', ''); }]) {
    for (const first of [false, true]) { // 바꾸기로 나온 날에 정한 시간도
      const d = world();
      if (first) d.swap();
      d.g.gs.addChange_(SAT, '김민우', '11:00-20:00', '사장님이 정함');
      back(d);
      d.work();
      assert.deepEqual(d.row(), own);
      assert.equal(suspects(d.g).length, 0, '시간을 정해 둔 날은 계획된 근무예요');
    }
  }
});

test('공지: 올리면 대상 직원 화면 맨 위에 보이고, [확인했어요]를 누르면 누가 언제 읽었는지 남아요', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g, { 김민우: '9002', 최유나: '9006' });
  g.setKst('2026-11-16 09:00');
  assert.throws(() => g.gs.adminNotice('582941', '   ', []), /내용을 적어주세요/);
  const r = plain(g.gs.adminNotice('582941', '토요일은 재고 조사라\n30분 일찍 출근해 주세요.', ['왕십리']));
  assert.match(r.done, /공지를 올렸어요\(왕십리\)\. 텔레그램으로 1명에게 알렸어요/);
  assert.match(sentTo(g, 9002).at(-1), /새 공지 \(사장님\)\n토요일은 재고 조사라\n30분 일찍 출근해 주세요\.\n출퇴근 앱을 열고 \[확인했어요\]/);
  assert.equal(sentTo(g, 9006).length, 0, '가산 직원에게는 안 가요');
  const v = r.list[0];
  assert.deepEqual([v.to, v.by, v.total, v.read, v.unread.sort()], ['왕십리', '사장님', 2, [], ['김민우', '박점장']]);
  // 직원 화면
  const home = plain(g.gs.getHome('김민우', '0123'));
  assert.equal(home.notices.length, 1);
  assert.deepEqual([home.notices[0].text, home.notices[0].read], ['토요일은 재고 조사라\n30분 일찍 출근해 주세요.', false]);
  assert.equal(plain(g.gs.getHome('이지은', '5678')).notices.length, 0, '다른 매장 공지는 안 보여요');
  assert.equal(plain(g.gs.getHome('김민우', '')).notices, undefined, '비밀번호 없이는 안 보여요');
  // 읽음
  g.setKst('2026-11-16 10:05');
  assert.throws(() => g.gs.noticeRead('김민우', '9999', v.id), /틀렸어요/);
  assert.throws(() => g.gs.noticeRead('이지은', '5678', v.id), /찾을 수 없어요/);
  const after = plain(g.gs.noticeRead('김민우', '0123', v.id));
  assert.equal(after[0].read, true);
  g.gs.noticeRead('김민우', '0123', v.id); // 두 번 눌러도 한 번만
  assert.equal(sheetRows(g.sheet('공지'))[1][5], '김민우 11/16 10:05');
  const v2 = plain(g.gs.adminToday('582941')).notices[0];
  assert.deepEqual([v2.read, v2.unread], [['김민우 11/16 10:05'], ['박점장']]);
  // 전체 공지, 점장 공지(자기 매장만), 점장 화면에는 자기 매장 직원 것만
  g.gs.adminNotice('582941', '연말 회식 안내', []);
  assert.equal(plain(g.gs.getHome('이지은', '5678')).notices[0].text, '연말 회식 안내');
  assert.throws(() => g.gs.adminNotice(MGR, '다른 매장', ['가산']), /우리 매장에만/);
  const m = plain(g.gs.adminNotice(MGR, '왕십리 청소 당번 바뀌었어요', []));
  assert.equal(m.list[0].to, '왕십리', '점장은 자기 매장에만');
  assert.equal(m.list[0].by, '박점장 점장');
  const all = plain(g.gs.adminNotices(MGR)).list;
  assert.equal(all.find((x) => x.text === '연말 회식 안내').total, 2, '점장에게는 자기 매장 직원 수만');
  // 다시 알림: 안 읽은 사람 중 텔레그램을 켠 사람에게, 안 켠 사람은 이름으로
  const rem = plain(g.gs.adminNoticeRemind('582941', all.find((x) => x.text === '연말 회식 안내').id));
  assert.match(rem.done, /2명에게 텔레그램으로 다시 알렸어요\. 텔레그램을 안 켠 .*이지은.* 님에게는 직접 알려주세요/);
  // 내리기: 점장은 자기가 올린 것만, 내리면 직원 화면에서 사라져요
  assert.throws(() => g.gs.adminNoticeOff(MGR, v.id), /직접 올린 공지만/);
  g.gs.adminNoticeOff(MGR, m.list[0].id);
  g.gs.adminNoticeOff('582941', v.id);
  assert.deepEqual(plain(g.gs.getHome('김민우', '0123')).notices.map((x) => x.text), ['연말 회식 안내']);
  assert.throws(() => g.gs.noticeRead('김민우', '0123', v.id), /찾을 수 없어요/);
  // 60일이 지나면 화면에서 빠져요
  g.setKst('2027-01-20 09:00');
  assert.deepEqual(plain(g.gs.getHome('김민우', '0123')).notices, []);
});

test('공지: 이름을 바꾸면 읽음 기록도 따라가고, 시트를 손으로 고치면 바로 보여요', () => {
  const g = v3();
  g.setKst('2026-11-16 09:00');
  const id = plain(g.gs.adminNotice('582941', '공지 하나', [])).list[0].id;
  g.gs.noticeRead('이지은', '5678', id);
  g.gs.adminRename('582941', '이지은', '이지은B');
  const v = plain(g.gs.adminNotices('582941')).list[0];
  assert.ok(v.read.some((x) => /^이지은B /.test(x)), '새 이름으로 읽음');
  assert.ok(!v.unread.includes('이지은B'));
  // 시트에서 내용을 고치면(onEdit) 기억해 둔 것을 지워서 바로 보여요
  const sh = g.sheet('공지');
  sh.getRange(2, 5).setValue('고친 공지');
  g.gs.onEdit({ range: sh.getRange(2, 5) });
  g.gs.MEMO_ = {};
  assert.equal(plain(g.gs.getHome('김민우', '0123')).notices[0].text, '고친 공지');
});

test('검토 고침(입사): 퇴사자 폰을 물려받은 신입, 다시 입사 체크 칸, 월말 입사, 같은 이름 새 사람, 처음 보낸 시각, 손으로 고친 폰 칸', () => {
  const g = v3();
  g.setKst('2026-11-16 09:00');
  // 퇴사자(박퇴사) 폰을 물려받은 신입: 등록·승인·출근 모두 돼요
  g.gs.setStaffCell_(4, '등록폰', '#' + PHONE['박퇴사'] + ' 업무폰 · 03/01 등록');
  g.gs.joinSubmit(joinForm({ device: PHONE['박퇴사'] }));
  g.gs.adminJoin('582941', '한신입', true);
  g.gs.setSetting_('위치확인', '안함');
  assert.equal(g.gs.punch({ name: '한신입', pin: '4826', type: 'in', device: PHONE['박퇴사'], label: '업무폰', agree: true }).type, 'in');
  // 손으로 줄바꿈으로 적은 폰 2대: 셋째 폰은 [추가]가 안 돼요
  g.gs.setStaffCell_(2, '등록폰', '#' + PHONE['김민우'] + ' 아이폰 · 01/01\n#' + 'b2b2b2b2b2b2b2b2' + ' 업무폰 · 02/01');
  g.gs.setStaffCell_(2, '새폰요청', '#c3c3c3c3c3c3c3c3 새 폰 · 11/16 요청');
  assert.throws(() => g.gs.adminDevice('582941', '김민우', true, 'add'), /이미 폰이 2대/);
  assert.deepEqual(plain(g.gs.adminToday('582941')).pending.find((x) => x.name === '김민우').have, ['아이폰', '업무폰']);
});

test('검토 고침(입사): 다시 입사하면 서류 체크가 비고, 지난달 입사면 그달 휴무표에도 줄이 생겨요', () => {
  const g = v3({ hr: false });
  g.setKst('2026-11-16 09:00');
  const c = plain(g.gs.adminHrGet('582941', '최유나'));
  g.gs.adminHrSave('582941', '최유나', { start: c.start, phone: c.phone, addr: c.addr, bank: c.bank, account: c.account, holder: c.holder, emergency: c.emergency, memo: c.memo, docs: ['근로계약서'], offb: ['사직서'] });
  g.gs.adminRetire('582941', '최유나', '2026-11-10', '자진 퇴사');
  g.gs.joinSubmit(joinForm({ name: '최유나', device: 'd4d4d4d4d4d4d4d4' }));
  g.gs.adminJoin('582941', '최유나', true);
  assert.deepEqual([hrRow(g, '최유나')['입사 서류'], hrRow(g, '최유나')['퇴사 정리']], ['', '']);
  // 11/30에 등록, 12/1에 승인: 11월 휴무표에도 줄이 생겨요
  g.setKst('2026-11-30 18:00');
  g.gs.joinSubmit(joinForm({ name: '말일신입', start: '2026-11-30', device: 'e5e5e5e5e5e5e5e5' }));
  g.setKst('2026-12-01 10:00');
  g.gs.adminJoin('582941', '말일신입', true);
  assert.ok(monthRowOf(g, '2026-11', '말일신입'), '11월 줄');
  assert.ok(monthRowOf(g, '2026-12', '말일신입'), '12월 줄');
});

test('검토 고침(입사): 고쳐서 다시 보내도 처음 보낸 시각으로 출근이 적혀요', () => {
  const g = v3();
  g.setKst('2026-11-16 09:50');
  g.gs.joinSubmit(joinForm());
  g.setKst('2026-11-16 10:30');
  g.gs.joinSubmit(joinForm({ addr: '서울 성동구 왕십리로 2' }));
  assert.match(hrRow(g, '한신입')['등록'], /^2026-11-16 09:50 본인 입력\(입사 등록\) · 2026-11-16 10:30 고쳐 보냄/);
  assert.equal(plain(g.gs.adminToday('582941')).joins[0].firstIn, '09:50');
  g.setKst('2026-11-16 10:40');
  g.gs.adminJoin('582941', '한신입', true, { firstIn: true });
  const row = sheetRows(g.sheet('출퇴근기록')).find((r) => r[2] === '한신입');
  assert.equal(row[5], '09:50');
});

test('검토 고침(입사): 예전 퇴사자 [직원] 줄을 지우고 같은 이름 새 사람을 넣어도 예전 인사 정보가 안 넘어가요', () => {
  const g = v3();
  g.setKst('2026-11-16 09:00');
  g.gs.hrSave('최유나', '1357', { rrn: '850505-1234567', phone: '010-7777-8888', addr: '서울 마포구 비밀로 9', bank: '신한', account: '110123456789', holder: '', emergency: '010-9999-8888', agree: true, device: '' });
  g.gs.adminRetire('582941', '최유나', '2026-11-10', '자진 퇴사');
  // [직원]에서 최유나 줄을 지우고(이름 칸 비우기) 같은 이름 새 사람을 손으로 넣어요
  g.gs.setStaffCell_(6, '이름', '');
  g.gs.setStaffCell_(6, '재직', '');
  g.sheet('직원').getRange(8, 1, 1, 3).setValues([['최유나', '가산', '2222']]);
  g.gs.MEMO_ = {};
  g.gs.syncHr_();
  assert.equal(hrRow(g, '최유나')['상태'], '퇴사', '예전 인사 줄을 저절로 되살리지 않아요');
  assert.deepEqual(plain(g.gs.adminToday('582941')).ghosts, ['최유나']);
  const mine = plain(g.gs.hrGet('최유나', '2222', ''));
  assert.ok(!mine.account && !mine.addr, '새 사람에게 예전 계좌·주소가 안 보여요');
  // [직원]에 이름 줄이 하나뿐이라 같은 사람인지 몰라요: 사장님이 확인할 때까지 인사 정보 입력을 기다려요([인사]에 같은 이름 줄이 또 생기지 않게)
  assert.equal(plain(g.gs.getHome('최유나', '2222')).hr, false);
  assert.throws(() => g.gs.hrSave('최유나', '2222', joinForm({ name: '최유나', device: '' })), /사장님이 확인하는 중/);
  // 사장님이 같은 사람이라고 [인사] 상태를 '근무'로 바꾸면 다시 돼요
  const hs = g.sheet('인사');
  hs.getRange(g.gs.hrFind_('최유나').row, colOf(hs, '상태')).setValue('근무');
  g.gs.onEdit({ range: hs.getRange(g.gs.hrFind_('최유나').row, colOf(hs, '상태')) });
  g.gs.MEMO_ = {};
  assert.deepEqual(plain(g.gs.adminToday('582941')).ghosts, []);
});

test('검토 고침(근무자): 여러 날 신청은 지난 날 중 일한 날·첫 날의 쉬는 날을 건너뛰고, 취소된 휴무 날은 다시 신청돼요', () => {
  const g = v3({ email: 'owner@example.com' });
  g.setKst('2026-11-16 09:00');
  // 11/10 결근?, 11/11·12는 일함 → 11/10~11/12 월차를 보내면 11/10 하루만
  g.gs.setMark_('2026-11-10', '이지은', () => '결근?');
  req(g, '이지은', '5678', 'off', { date: '2026-11-10', dateTo: '2026-11-12', offType: '월차', reason: '몸살', to: 'admin' });
  assert.deepEqual(reqRows(g).filter((r) => r[2] === '이지은').map((r) => r[4]), ['2026-11-10']);
  // 첫 날이 쉬는 날(토)이면 그다음 근무일부터
  req(g, '김민우', '0123', 'off', { date: '2026-11-21', dateTo: '2026-11-24', offType: '휴가', reason: '여행', to: 'admin' });
  assert.deepEqual(reqRows(g).filter((r) => r[2] === '김민우').map((r) => r[4]), ['2026-11-23', '2026-11-24']);
  assert.throws(() => req(g, '김민우', '0123', 'off', { date: '2026-11-28', dateTo: '2026-11-29', offType: '휴가', reason: '여행' }), /신청할 근무일이 없어요/);
  // 휴무 승인 → 취소 승인 → 같은 날 다시 월차 신청이 돼요
  req(g, '최유나', '1357', 'off', { date: '2026-11-25', offType: '휴무', reason: '집안일', to: 'admin' });
  const id1 = plain(g.gs.adminToday('582941')).requests.find((q) => q.name === '최유나').id;
  g.gs.adminRequest('582941', id1, true);
  req(g, '최유나', '1357', 'cancel', { date: '2026-11-25', reason: '', to: 'admin' });
  const id2 = plain(g.gs.adminToday('582941')).requests.find((q) => q.name === '최유나').id;
  g.gs.adminRequest('582941', id2, true);
  assert.equal(mark(g, '최유나', '2026-11-25'), '');
  req(g, '최유나', '1357', 'off', { date: '2026-11-25', offType: '월차', reason: '다시', to: 'admin' });
});

test('검토 고침(근무자): 근무변경이 있는 날의 휴무 승인, 쉬는 요일의 휴무 취소, 퇴근 정정의 결근? 지우기', () => {
  const g = v3();
  g.setKst('2026-11-16 09:00');
  // 11/25에 근무변경(대타 등)이 있는 김민우가 그날 월차를 승인받으면 쉬는 날이 돼요
  g.gs.addChange_('2026-11-25', '김민우', '10:00-20:00', '대타');
  req(g, '김민우', '0123', 'off', { date: '2026-11-25', offType: '월차', reason: '병원', to: 'admin' });
  g.gs.adminRequest('582941', plain(g.gs.adminToday('582941')).requests[0].id, true);
  g.gs.MEMO_ = {};
  assert.equal(g.gs.schedFor_(g.gs.findStaff_('김민우'), '2026-11-25'), null);
  // 쉬는 요일(토)에 적힌 휴무를 취소하면 그날 근무(매장 시간)
  g.gs.setMark_('2026-11-21', '김민우', () => '휴무');
  req(g, '김민우', '0123', 'cancel', { date: '2026-11-21', reason: '', to: 'admin' });
  g.gs.adminRequest('582941', plain(g.gs.adminToday('582941')).requests[0].id, true);
  g.gs.MEMO_ = {};
  const s21 = g.gs.schedFor_(g.gs.findStaff_('김민우'), '2026-11-21');
  assert.deepEqual([s21.start, s21.end], [600, 1200]);
  // 결근?인 날 퇴근 정정이 승인되면 결근?이 지워져요
  g.gs.setMark_('2026-11-13', '이지은', () => '결근?');
  req(g, '이지은', '5678', 'fix', { date: '2026-11-13', type: 'out', time: '21:00', reason: '깜빡', to: 'admin' });
  g.gs.adminRequest('582941', plain(g.gs.adminToday('582941')).requests[0].id, true);
  assert.equal(mark(g, '이지은', '2026-11-13'), '');
});

test('검토 고침(근무자): 대타를 늦게 수락하면 그때부터 하루, 지각 사유 다시 적기, 묶음 처리 알림은 한 통', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g, { 김민우: '9002' });
  g.setKst('2026-11-16 10:00');
  req(g, '김민우', '0123', 'swap', { date: '2026-11-24', reason: '' }); // 왕십리는 박점장이 먼저 봐요
  assert.equal(reqRows(g).find((r) => r[2] === '김민우')[10], '점장');
  g.setKst('2026-11-19 10:00');
  g.gs.takeSwap('최유나', '1357', reqRows(g).find((r) => r[2] === '김민우')[0]);
  g.setKst('2026-11-19 10:10');
  g.gs.checkMissing();
  assert.equal(reqRows(g).find((r) => r[2] === '김민우')[10], '점장', '수락한 지 하루가 안 지나서 아직 점장 차례');
  g.setKst('2026-11-20 10:20');
  g.gs.checkMissing();
  assert.equal(reqRows(g).find((r) => r[2] === '김민우')[10], '관리자');
  g.gs.adminRequest('582941', reqRows(g).find((r) => r[2] === '김민우')[0], false);
  // 지각 사유: 쉼표·앞 메모가 있어도 옛 사유를 바꿔 적어요
  g.setKst('2026-11-23 10:15');
  punch(g, '김민우', '0123', 'in');
  g.gs.lateNote('김민우', '0123', '버스, 지하철 지연');
  g.gs.lateNote('김민우', '0123', '늦잠');
  const memo = sheetRows(g.sheet('출퇴근기록')).find((r) => r[0] === '2026-11-23' && r[2] === '김민우')[13];
  assert.equal((memo.match(/지각 사유/g) || []).length, 1);
  assert.match(memo, /지각 사유: 늦잠$/);
  // 묶음 승인: 직원에게 한 통
  req(g, '김민우', '0123', 'off', { date: '2026-12-01', dateTo: '2026-12-04', offType: '휴가', reason: '여행', to: 'admin' });
  const ids = plain(g.gs.adminToday('582941')).requests.filter((q) => q.name === '김민우').map((q) => q.id);
  assert.equal(ids.length, 4);
  const before = sentTo(g, 9002).length;
  const out = plain(g.gs.adminRequestMany('582941', ids, true));
  assert.equal(out.many.done, 4);
  assert.equal(sentTo(g, 9002).length, before + 1, '한 통');
  assert.match(sentTo(g, 9002).at(-1), /휴가 요청이 승인됐어요\n12\/01\(화\) ~ 12\/04\(금\) \(4일\)/);
});

test('검토 고침(지원 근무): 사장님이 적은 지원 매장은 남고 그 매장 시간 기준, 쉬는 날 지원은 지각 없음, 달 중간 이동 전 지원도 세요', () => {
  const g = v3();
  g.gs.setSetting_('위치확인', '안함');
  g.setKst('2026-11-17 12:20');
  // 김민우(왕십리) 11/17 칸에 사장님이 '가산'(12:00 시작)을 적어 둠 → 12:20 출근: 가산 기준 지각 20분, 칸은 '가산 12:20'
  g.gs.setMark_('2026-11-17', '김민우', () => '가산');
  const r = punch(g, '김민우', '0123', 'in');
  assert.equal(r.late, 20);
  assert.equal(mark(g, '김민우', '2026-11-17'), '가산 12:20');
  assert.equal(plain(g.gs.adminSupport('582941', '2026-11')).total, 1);
  // 쉬는 날(토) 가산으로 지원: 지각 없음
  g.gs.setSetting_('위치확인', '필수');
  g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
  g.setKst('2026-11-21 12:30');
  const r2 = punch(g, '김민우', '0123', 'in', { ...GASAN, acc: 10 });
  assert.equal(r2.late, 0);
  // 달 중간에 가산으로 옮겨도 옮기기 전의 가산 지원은 그대로 세요
  g.setKst('2026-11-25 09:00');
  g.gs.adminMove('582941', '김민우', '가산', '2026-11-25');
  const sup = plain(g.gs.adminSupport('582941', '2026-11'));
  assert.equal(sup.people.find((p) => p.name === '김민우').total, 2);
});

test('검토 고침(지원 근무): 띄어 쓴 매장 이름도 세고, 기록이 500줄 넘어도 예전 날짜를 찾아요, 월차 탭은 이번 달까지', () => {
  const g = v3();
  assert.equal(g.gs.supportOf_('가산 디지털 12:08', { '가산 디지털': '가산 디지털', 왕십리: '왕십리' }), '가산 디지털');
  // 출퇴근기록 600줄 뒤의 예전 날짜 찾기
  const sh = g.sheet('출퇴근기록');
  sh.getRange(2, 1, 1, 7).setValues([['2026-11-02', '월', '김민우', '10:00', '20:00', '', '09:58']]);
  const filler = [];
  for (let i = 0; i < 600; i++) filler.push(['2026-11-20', '금', '사람' + i, '10:00', '20:00', '', '10:00']);
  sh.getRange(3, 1, filler.length, 7).setValues(filler);
  g.setKst('2026-11-21 10:00');
  const f = g.gs.findLog_(sh, '2026-11-02', '김민우');
  assert.equal(f && f.row, 2);
  // '월차 YYYY' 탭: 다음 달 탭(미리 만든 것)의 부여·잔여는 '올해 받음'·'지금 잔여'에 안 넣어요
  g.gs.ensureMonth_('2026-12');
  const out = g.gs.exportLeave_('2026');
  assert.ok(out.people >= 1);
});

test('검토 고침(휴직·마감): 휴직 날 출근은 대체휴무로 안 쌓이고, 마감한 달은 자동 퇴사가 안 고치고, 장부의 사장님 칸이 남아요', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g);
  g.setKst('2026-11-16 09:00');
  g.gs.adminAway('582941', '이지은', '2026-11-16', '2026-11-30', '병가');
  g.setKst('2026-11-17 12:00');
  g.gs.setSetting_('위치확인', '안함');
  punch(g, '이지은', '5678', 'in');
  g.setKst('2026-11-17 21:00');
  punch(g, '이지은', '5678', 'out');
  g.setKst('2026-11-17 23:40');
  g.gs.checkMissing();
  assert.ok(!sheetRows(g.sheet('대체휴무')).some((r) => r[1] === '이지은'), '휴직 날 출근은 대체휴무로 안 쌓여요');
  assert.match(sentTo(g, 555).find((t) => /하루 마감/.test(t)) || '', /휴직 중인데 출근/);
  // 10월 마감 → [인사] 퇴사일을 10월 날짜로 손으로 적어도 10월 휴무표는 그대로
  g.setKst('2026-10-20 10:00');
  g.gs.ensureMonth_('2026-10');
  g.gs.setMark_('2026-10-25', '최유나', () => '결근?');
  g.setKst('2026-11-18 10:00');
  g.gs.adminMonthClose('582941', '2026-10', true);
  // 장부 오른쪽에 사장님 칸
  const book = g.sheet('월 마감 2026');
  const w = book.getLastColumn();
  book.getRange(1, w + 1).setValue('확인(사장님)');
  book.getRange(2, w + 1).setValue('본인 확인함');
  const firstName = book.rowDisplay(2)[2];
  const hs = g.sheet('인사');
  hs.getRange(g.gs.hrFind_('최유나').row, colOf(hs, '퇴사일')).setValue('2026-10-20');
  g.gs.MEMO_ = {};
  g.setKst('2026-11-19 05:10');
  g.gs.checkMissing();
  assert.equal(g.gs.findStaff_('최유나').active, false);
  assert.equal(mark(g, '최유나', '2026-10-25'), '결근?', '마감한 10월은 그대로');
  // 다시 열고 다시 마감해도 사장님 칸이 그 줄과 같이 남아요
  g.gs.adminMonthOpen('582941', '2026-10');
  g.gs.adminMonthClose('582941', '2026-10', true);
  const rows = sheetRows(g.sheet('월 마감 2026'));
  assert.equal(rows[0][w], '확인(사장님)');
  assert.ok(rows.every((r, i) => i === 0 || r[w] === '' || r[2] === firstName), '사장님 칸 메모가 다른 줄로 밀리지 않아요');
});

test('검토 고침(10분 검사): 퇴사자 줄을 지우고 신입을 넣어도 기록이 안 넘어가고, 다시 온 사람을 자동 퇴사하지 않고, 이상한 탭은 건드리지 않아요', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g);
  g.setKst('2026-11-16 10:00');
  g.gs.setSetting_('위치확인', '안함');
  punch(g, '최유나', '1357', 'in');
  g.gs.adminRetire('582941', '최유나', '2026-11-16', '자진 퇴사');
  g.setKst('2026-11-17 06:00');
  g.gs.checkMissing();
  // [직원]에서 최유나 줄을 지우고(이름 비움) 같은 매장에 신입을 적어요 → 이름 바꿈으로 보지 않아요
  g.gs.setStaffCell_(6, '이름', '');
  g.gs.setStaffCell_(6, '재직', '');
  g.sheet('직원').getRange(9, 1, 1, 3).setValues([['나신입', '가산', '4444']]);
  g.gs.MEMO_ = {};
  g.gs.syncHr_();
  g.gs.checkMissing();
  assert.ok(hrRow(g, '최유나'), '퇴사자 인사 줄은 그대로');
  assert.ok(sheetRows(g.sheet('출퇴근기록')).some((r) => r[2] === '최유나'), '퇴사자 기록도 그대로');
  // 다시 온 같은 이름을 새 줄로 넣어도 예전 퇴사일로 자동 퇴사하지 않아요(사장님 확인)
  g.sheet('직원').getRange(10, 1, 1, 3).setValues([['최유나', '가산', '5555']]);
  g.gs.MEMO_ = {};
  g.setKst('2026-11-17 12:10');
  g.gs.checkMissing();
  assert.equal(g.gs.findStaff_('최유나').active, true);
  // 이번 달 탭 1행 위에 제목 줄을 끼우면 건드리지 않고 하루 한 번 알려요
  const tab = g.sheet('26.11');
  const before = tab.getLastColumn();
  tab.insertRowsAfter(0, 1); // 맨 위에 줄 하나 끼우기
  tab.getRange(1, 1).setValue('11월 휴무표');
  g.gs.GRID_ = {};
  g.gs.MEMO_ = {};
  g.setKst('2026-11-17 12:20');
  g.gs.checkMissing();
  assert.equal(tab.getLastColumn(), before, '칸을 끼워 넣지 않아요');
  assert.match(sentTo(g, 555).at(-1), /휴무표 탭을 확인해주세요\n[^\n]*\n26.11 탭 1행에 머리글/);
  const n = sentTo(g, 555).length;
  g.setKst('2026-11-17 12:30');
  g.gs.checkMissing();
  assert.equal(sentTo(g, 555).filter((t) => /휴무표 탭을 확인해주세요/.test(t)).length, 1, '하루 한 번');
  assert.ok(sentTo(g, 555).length >= n);
});

test('검토 고침(10분 검사): 연도 없는 퇴사일, 이름 바꾼 사이 찍은 줄 합치기, 이동 예약한 지점이 없어지면 알림', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g);
  // 1월 초에 '12/31'을 적으면 작년 12/31
  g.setKst('2027-01-04 10:00');
  assert.equal(g.gs.hrTidy_({ end: '12/31' }).end, '2026-12-31');
  g.setKst('2026-11-16 10:00');
  assert.equal(g.gs.hrTidy_({ end: '11/30' }).end, '2026-11-30');
  // 이름을 고친 뒤 맞추기 전에 새 이름 줄이 생겼어도 합쳐요
  g.gs.setMark_('2026-11-02', '김민우', () => '월차');
  const st = g.sheet('직원');
  st.getRange(ROW.김민우, 1).setValue('김민우B');
  g.gs.onEdit({ range: st.getRange(ROW.김민우, 1), oldValue: '김민우' });
  g.gs.MEMO_ = {};
  g.gs.GRID_ = {};
  g.gs.setMark_('2026-11-16', '김민우B', () => '10:05'); // 새 이름으로 줄이 생김
  g.gs.checkMissing();
  g.gs.GRID_ = {};
  assert.ok(!monthRowOf(g, '2026-11', '김민우'));
  assert.deepEqual([mark(g, '김민우B', '2026-11-02'), mark(g, '김민우B', '2026-11-16')], ['월차', '10:05']);
  // 이동 예약한 지점 이름이 [매장]에서 바뀌면 예약은 남기고 알려요
  g.gs.adminMove('582941', '이지은', '왕십리', '2026-11-20');
  g.sheet('매장').getRange(2, 1).setValue('왕십리역');
  g.gs.MEMO_ = {};
  g.setKst('2026-11-20 05:10');
  g.gs.checkMissing();
  assert.equal(g.gs.findStaff_('이지은').store, '가산');
  assert.ok(plain(g.gs.adminHrGet('582941', '이지은')).moveDue, '예약은 남아요');
  assert.ok(sentTo(g, 555).some((t) => /지점 이동 예약을 못 했어요/.test(t)));
});

test('월차 부여는 사장님이 정해요: 자동(전달 만근이면 1개)·0~3개, 칸 메모에 남고, 마감한 달·점장은 못 바꿔요', () => {
  const g = v3();
  g.setKst('2026-11-20 10:00');
  g.gs.ensureMonth_('2026-12');
  // 처음에는 자동(수식)
  const L0 = plain(g.gs.adminLeave('582941', '2026-12'));
  const k0 = L0.rows.find((x) => x.name === '김민우');
  assert.equal(k0.grantAuto, true);
  assert.equal(L0.admin, true);
  // 11월에 휴직이 있어 만근이 아니어도 12월 월차 1개를 줘요
  g.sheet('26.11').getRange(monthRowOf(g, '2026-11', '김민우').r, 10).setValue('아님: 휴직 12일'); // 시트가 계산한 값처럼
  const L1 = plain(g.gs.adminSetGrant('582941', '2026-12', '김민우', 1));
  const k1 = L1.rows.find((x) => x.name === '김민우');
  assert.deepEqual([k1.grant, k1.grantAuto, k1.prevFull], [1, false, '아님: 휴직 12일']);
  const dec = g.sheet('26.12');
  const r = monthRowOf(g, '2026-12', '김민우').r;
  assert.match(dec.notes[r + ',7'], /사장님이 정함: 1개/);
  // 다음 달 탭을 다시 이어도(setup 등) 사장님이 정한 숫자는 그대로
  g.gs.relinkMonth_('2026-12');
  assert.equal(dec.cells.get(r + ',7'), 1);
  // 자동으로 되돌리기
  const L2 = plain(g.gs.adminSetGrant('582941', '2026-12', '김민우', 'auto'));
  assert.equal(L2.rows.find((x) => x.name === '김민우').grantAuto, true);
  assert.match(String(dec.cells.get(r + ',7')), /^=IF\(LEFT\(IFERROR\(INDEX\('26.11'/);
  assert.equal(dec.notes[r + ',7'] || '', '');
  // 반 개 단위, 잘못된 값, 점장, 마감한 달
  g.gs.adminSetGrant('582941', '2026-12', '이지은', 0.5);
  assert.throws(() => g.gs.adminSetGrant('582941', '2026-12', '이지은', 4), /0~3개/);
  assert.throws(() => g.gs.adminSetGrant('582941', '2026-12', '없는사람', 1), /줄이 없어요/);
  assert.throws(() => g.gs.adminSetGrant(MGR, '2026-12', '김민우', 1), /관리자/);
  g.gs.ensureMonth_('2026-10');
  g.gs.adminMonthClose('582941', '2026-10', true);
  assert.throws(() => g.gs.adminSetGrant('582941', '2026-10', '김민우', 1), /마감한 달/);
  assert.equal(plain(g.gs.adminLeave('582941', '2026-10')).closed, true);
});

test('마지막 확인 고침(휴무 바꾸기): 대체휴무 두 번 받기·받은 휴무 바꾸기·바꾼 날 취소·일한 날 승인·옮긴 뒤 시간', () => {
  const g = v3({ email: 'owner@example.com' });
  g.gs.setSetting_('위치확인', '안함');
  g.setKst('2026-11-16 09:00');
  // 승인 전에 원래 쉬는 날(토)에 나와도 대체휴무로 안 쌓이고, 나중에 승인돼도 하루를 두 번 받지 않아요
  req(g, '김민우', '0123', 'move', { dateFrom: '2026-11-21', date: '2026-11-24', reason: '모임', to: 'admin' });
  g.setKst('2026-11-21 10:00');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-21 20:00');
  punch(g, '김민우', '0123', 'out');
  g.setKst('2026-11-21 23:40');
  g.gs.checkMissing();
  assert.equal(g.gs.subBalance_('김민우').left, 0, '기다리는 바꾸기로 나온 날은 안 쌓여요');
  g.setKst('2026-11-22 10:00');
  g.gs.adminRequest('582941', reqRows(g).find((r) => r[3] === '바꾸기')[0], true);
  assert.equal(mark(g, '김민우', '2026-11-24'), '쉼');
  // 바꾼 날(11/24)은 '휴무 취소'로 못 되돌려요
  assert.throws(() => req(g, '김민우', '0123', 'cancel', { date: '2026-11-24', reason: '' }), /휴무 바꾸기로 받은 휴무예요/);
  // 대타·휴무 요청으로 받은 날은 원래 쉬는 날로 못 골라요
  req(g, '이지은', '5678', 'off', { date: '2026-11-27', offType: '휴무', reason: '병원', to: 'admin' });
  g.gs.adminRequest('582941', reqRows(g).find((r) => r[2] === '이지은' && r[3] === '휴무')[0], true);
  assert.throws(() => req(g, '이지은', '5678', 'move', { dateFrom: '2026-11-27', date: '2026-11-30', reason: 'x' }), /휴무 요청으로 받은 휴무라서/);
  // 대신 쉴 날이 지났는데 그날 일했으면 승인이 막혀요
  g.gs.setStaffCell_(ROW.최유나, '토', '휴무'); // 최유나는 토요일에 쉬어요
  g.gs.MEMO_ = {};
  req(g, '최유나', '1357', 'move', { dateFrom: '2026-11-28', date: '2026-11-23', reason: 'x', to: 'admin' });
  g.setKst('2026-11-23 12:00');
  punch(g, '최유나', '1357', 'in');
  g.setKst('2026-11-24 10:00');
  assert.throws(() => g.gs.adminRequest('582941', reqRows(g).find((r) => r[2] === '최유나' && r[3] === '바꾸기')[0], true), /대신 쉴 날\)에 이미 출근했어요/);
});

test('휴무 바꾸기 되돌리기: 앱이 알려준 그대로 거꾸로 보내면 받아 주고, 승인하면 두 날이 원래대로 돌아가요', () => {
  const g = v3();
  g.gs.setSetting_('위치확인', '안함');
  g.setKst('2026-11-16 09:00');
  const hours = (d) => { g.gs.MEMO_ = {}; g.gs.GRID_ = {}; return g.gs.fmtSched_(g.gs.schedFor_(g.gs.findStaff_('김민우'), d)); };
  const move = (dateFrom, date) => { req(g, '김민우', '0123', 'move', { dateFrom, date, reason: '모임', to: 'admin' }); return reqRows(g).at(-1)[0]; };
  const cancel = (date) => req(g, '김민우', '0123', 'cancel', { date, reason: '', to: 'admin' });
  const ok = (id) => g.gs.adminRequest('582941', id, true);
  // 1) 요일로 쉬는 토요일(11/21)과 화요일(11/24)을 바꿨다가 되돌리기
  ok(move('2026-11-21', '2026-11-24'));
  assert.deepEqual([hours('2026-11-21'), hours('2026-11-24'), mark(g, '김민우', '2026-11-24')], ['10:00-20:00', '', '쉼']);
  assert.throws(() => cancel('2026-11-24'), /\[휴무 바꾸기\]로 이날 출근하고 11\/21에 쉬겠다고 보내주세요/);
  assert.throws(() => move('2026-11-24', '2026-11-25'), /휴무 바꾸기 요청으로 받은 휴무라서/, '또 다른 날로 옮기는 건 예전대로 안 돼요');
  ok(move('2026-11-24', '2026-11-21'));
  assert.deepEqual([hours('2026-11-21'), hours('2026-11-24')], ['', '10:00-20:00']);
  assert.deepEqual([mark(g, '김민우', '2026-11-21'), mark(g, '김민우', '2026-11-24')], ['쉼', '']);
  // 2) 휴무표에 '휴무'로 적힌 날(11/26)도 같아요
  g.gs.setMark_('2026-11-26', '김민우', () => '휴무');
  ok(move('2026-11-26', '2026-11-30'));
  assert.deepEqual([mark(g, '김민우', '2026-11-26'), mark(g, '김민우', '2026-11-30')], ['', '휴무']);
  ok(move('2026-11-30', '2026-11-26'));
  assert.deepEqual([mark(g, '김민우', '2026-11-26'), mark(g, '김민우', '2026-11-30')], ['휴무', '']);
  assert.deepEqual([hours('2026-11-26'), hours('2026-11-30')], ['', '10:00-20:00']);
  // 되돌린 화요일에 일해도 '쉬는 날 출근'이 아니에요(대체휴무가 안 쌓여요)
  g.setKst('2026-11-24 10:00');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-24 23:40');
  g.gs.checkMissing();
  assert.equal(g.gs.subBalance_('김민우').left, 0);
  // 3) 휴무 요청으로 받은 날은 그대로 못 바꿔요
  g.setKst('2026-11-25 09:00');
  req(g, '김민우', '0123', 'off', { date: '2026-11-27', offType: '휴무', reason: '병원', to: 'admin' });
  ok(reqRows(g).at(-1)[0]);
  assert.throws(() => move('2026-11-27', '2026-11-30'), /휴무 요청으로 받은 휴무라서/);
  // 4) 원래 쉬는 날에 벌써 일한 뒤에는 되돌릴 날이 지나서, 될 수 없는 방법을 알려주지 않아요
  ok(move('2026-11-28', '2026-12-01'));
  g.setKst('2026-11-29 09:00');
  assert.throws(() => cancel('2026-12-01'), /휴무 바꾸기로 받은 휴무예요\. 원래 쉬는 날\(11\/28\)이 지나서 앱에서는 되돌릴 수 없어요\. 사장님께 말해 주세요/);
});

test('휴무 바꾸기를 되돌린 날은 다시 원래 쉬는 날이에요: 다른 날과 또 바꿀 수 있고, 취소할 때 엉뚱한 날에 쉬라고 하지 않아요', () => {
  const g = v3();
  g.setKst('2026-11-16 09:00');
  const hours = (...days) => days.map((d) => { g.gs.MEMO_ = {}; g.gs.GRID_ = {}; return g.gs.fmtSched_(g.gs.schedFor_(g.gs.findStaff_('김민우'), '2026-11-' + d)); });
  const last = () => reqRows(g).at(-1)[0];
  const move = (from, to) => req(g, '김민우', '0123', 'move', { dateFrom: '2026-11-' + from, date: '2026-11-' + to, reason: '모임', to: 'admin' });
  const cancel = (day) => req(g, '김민우', '0123', 'cancel', { date: '2026-11-' + day, reason: '', to: 'admin' });
  const swap = (from, to) => { move(from, to); g.gs.adminRequest('582941', last(), true); };
  // 요일로 쉬는 11/21(토)을 11/24(화)와 바꿨다가 되돌려요
  swap(21, 24);
  swap(24, 21);
  assert.throws(() => cancel(21), /11\/21은 승인된 휴무\(휴무·월차·반차·대체·무급\)가 아니에요/, '11/24에 쉬겠다고 보내라고 하지 않아요');
  swap(21, 25);
  assert.deepEqual(hours(21, 24, 25), ['10:00-20:00', '10:00-20:00', '']);
  // 또 되돌린 뒤 처음 그날과 다시 바꿔도 돼요
  swap(25, 21);
  swap(21, 24);
  assert.deepEqual(hours(21, 24, 25), ['10:00-20:00', '', '10:00-20:00']);
  // 이번 11/24는 바꿔서 받은 휴무라, 예전대로 다른 날로는 못 옮기고 취소하면 되돌리는 방법을 알려줘요
  assert.throws(() => move(24, 26), /휴무 바꾸기 요청으로 받은 휴무라서/);
  assert.throws(() => cancel(24), /\[휴무 바꾸기\]로 이날 출근하고 11\/21에 쉬겠다고 보내주세요/);
  // 휴무표에 '휴무'로 적힌 날(11/26)은 바꾸기 전처럼 취소할 수도 있어요
  g.gs.setMark_('2026-11-26', '김민우', () => '휴무');
  swap(26, 30);
  swap(30, 26);
  cancel(26);
  g.gs.adminRequest('582941', last(), true);
  assert.deepEqual([mark(g, '김민우', '2026-11-26'), ...hours(26, 30)], ['', '10:00-20:00', '10:00-20:00']);
});

test('휴무 바꾸기를 되돌린 뒤 같은 날을 다른 쉬는 날과 또 바꿔도: [취소]가 이번에 바꾼 날을 알려주고, 그대로 보내면 되돌아가요', () => {
  const g = v3();
  g.setKst('2026-11-16 09:00');
  const hours = (...days) => days.map((d) => { g.gs.MEMO_ = {}; g.gs.GRID_ = {}; return g.gs.fmtSched_(g.gs.schedFor_(g.gs.findStaff_('김민우'), '2026-11-' + d)); });
  const move = (from, to) => req(g, '김민우', '0123', 'move', { dateFrom: '2026-11-' + from, date: '2026-11-' + to, reason: '모임', to: 'admin' });
  const cancel = (day) => req(g, '김민우', '0123', 'cancel', { date: '2026-11-' + day, reason: '', to: 'admin' });
  const swap = (from, to) => { move(from, to); g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true); };
  // 요일로 쉬는 11/21(토)을 11/24(화)와 바꿨다가 되돌리고, 이번에는 11/22(일)을 11/24와 바꿔요
  swap(21, 24);
  swap(24, 21);
  swap(22, 24);
  assert.deepEqual(hours(21, 22, 24), ['', '10:00-20:00', '']);
  assert.throws(() => cancel(24), /\[휴무 바꾸기\]로 이날 출근하고 11\/22에 쉬겠다고 보내주세요/, '벌써 되돌린 11/21이 아니라 이번에 바꾼 11/22');
  assert.throws(() => move(24, 25), /휴무 바꾸기 요청으로 받은 휴무라서/, '또 다른 날로 옮기는 건 예전대로 안 돼요');
  swap(24, 22);
  assert.deepEqual(hours(21, 22, 24), ['', '', '10:00-20:00']);
  // 되돌린 뒤 같은 날끼리 다시 바꿔도 같아요
  swap(22, 24);
  assert.throws(() => cancel(24), /11\/22에 쉬겠다고 보내주세요/);
  swap(24, 22);
  assert.deepEqual(hours(22, 24), ['', '10:00-20:00']);
  // 다 되돌린 11/24가 나중에 원래 쉬는 날이 되면(휴무표에 '휴무'), 받은 휴무가 아니라서 바꾸거나 취소할 수 있어요
  g.gs.setMark_('2026-11-24', '김민우', () => '휴무');
  swap(24, 26);
  assert.deepEqual(hours(24, 26), ['10:00-20:00', '']);
  swap(26, 24);
  cancel(24);
  g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true);
  assert.deepEqual([mark(g, '김민우', '2026-11-24'), ...hours(24, 26)], ['', '10:00-20:00', '10:00-20:00']);
  // 원래 쉬는 날(11/28)에 다시 쉬게 됐으면 그대로 보내도 막혀요: 될 수 없는 방법 대신 사장님께 말하라고 해요
  swap(28, 25);
  swap(29, 28);
  assert.throws(() => cancel(25), /휴무 바꾸기로 받은 휴무예요\. 원래 쉬는 날\(11\/28\)에 이미 쉬게 돼 있어서 앱에서는 되돌릴 수 없어요\. 사장님께 말해 주세요/);
  swap(28, 29);
  assert.throws(() => cancel(25), /11\/28에 쉬겠다고 보내주세요/, '11/28에 다시 출근하게 되면 되돌릴 수 있어요');
  swap(25, 28);
  assert.deepEqual(hours(25, 28, 29), ['10:00-20:00', '', '']);
  // 원래 쉬는 날(11/21)에 벌써 출근했으면 그날 쉬겠다고 보내도 승인이 안 돼요
  g.gs.setSetting_('위치확인', '안함');
  swap(21, 27);
  g.setKst('2026-11-21 10:00');
  assert.throws(() => cancel(27), /11\/21에 쉬겠다고 보내주세요/);
  punch(g, '김민우', '0123', 'in');
  assert.throws(() => cancel(27), /원래 쉬는 날\(11\/21\)에 이미 출근해서 앱에서는 되돌릴 수 없어요\. 사장님께 말해 주세요/);
});

test('휴무 바꾸기는 그날 휴무를 마지막으로 준 요청만 봐요: 벌써 취소했거나 사장님이 지운 휴무 때문에 되돌리기나 취소가 막히지 않아요', () => {
  const g = v3();
  g.setKst('2026-11-16 09:00');
  const hours = (...days) => days.map((d) => { g.gs.MEMO_ = {}; g.gs.GRID_ = {}; return g.gs.fmtSched_(g.gs.schedFor_(g.gs.findStaff_('김민우'), '2026-11-' + d)); });
  const ok = () => g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true);
  const off = (day) => req(g, '김민우', '0123', 'off', { date: '2026-11-' + day, offType: '휴무', reason: '병원', to: 'admin' });
  const move = (from, to) => req(g, '김민우', '0123', 'move', { dateFrom: '2026-11-' + from, date: '2026-11-' + to, reason: '모임', to: 'admin' });
  const cancel = (day) => req(g, '김민우', '0123', 'cancel', { date: '2026-11-' + day, reason: '', to: 'admin' });
  const swap = (from, to) => { move(from, to); ok(); };
  const owner = (day, word) => g.gs.adminSetMark('582941', '2026-11', '김민우', day, word); // 사장님이 [근무표]에서
  // 1) 휴무를 받았다가 취소한 11/24를, 휴무표에 '휴무'로 적힌 11/29와 바꿔서 다시 받아요
  owner(29, '휴무');
  off(24);
  ok();
  assert.throws(() => move(24, 26), /11\/24\(화\)은 휴무 요청으로 받은 휴무라서/, '신청해서 받은 휴무는 예전대로 못 바꿔요');
  cancel(24);
  ok();
  swap(29, 24);
  assert.throws(() => cancel(24), /11\/29에 쉬겠다고 보내주세요/);
  swap(24, 29);
  assert.deepEqual([mark(g, '김민우', '2026-11-29'), ...hours(24, 29)], ['휴무', '10:00-20:00', '']);
  // 2) 그 11/24를 사장님이 휴무로 정했으면 원래 쉬는 날이에요
  owner(24, '휴무');
  swap(24, 26);
  assert.deepEqual(hours(24, 26), ['10:00-20:00', '']);
  // 3) 바꿔서 받은 11/26을 사장님이 지운 뒤 휴무 요청으로 새로 받았으면, 바꾸기로 받은 휴무가 아니에요
  owner(26, '');
  off(26);
  ok();
  assert.throws(() => move(26, 24), /11\/26\(목\)은 휴무 요청으로 받은 휴무라서/);
  cancel(26);
  ok();
  assert.deepEqual([mark(g, '김민우', '2026-11-26'), ...hours(26)], ['', '10:00-20:00']);
  owner(26, '휴무');
  swap(26, 24);
  assert.deepEqual(hours(24, 26), ['', '10:00-20:00'], '취소한 휴무 요청은 이제 안 봐요');
  // 4) 11/28 ↔ 11/25로 바꾸고 그 11/28을 11/22와 또 바꿔서 받았다가 사장님이 지웠어도, 되돌린 11/28은 원래 쉬는 날이에요
  swap(28, 25);
  swap(22, 28);
  owner(28, '');
  swap(25, 28);
  swap(28, 27);
  assert.deepEqual(hours(22, 25, 27, 28), ['10:00-20:00', '10:00-20:00', '', '10:00-20:00']);
  // 5) 승인할 때도 같아요: 보낸 뒤 사장님이 11/29를 지워서 휴무 요청으로 새로 받은 날이 됐으면 못 바꿔요
  move(29, 23);
  const id = reqRows(g).at(-1)[0];
  owner(29, '');
  off(29);
  ok();
  assert.throws(() => g.gs.adminRequest('582941', id, true), /11\/29\(일\)은 휴무 요청으로 받은 휴무라서 바꿀 수 없어요\. 이 요청은 거절해 주세요/);
});

test('마지막 확인 고침(휴무 바꾸기): 요청 뒤 지점을 옮기면 지금 지점 시간으로 출근이 잡혀요', () => {
  const g = v3();
  g.setKst('2026-11-16 09:00');
  req(g, '김민우', '0123', 'move', { dateFrom: '2026-11-21', date: '2026-11-24', reason: '모임', to: 'admin' });
  g.setKst('2026-11-18 10:00');
  g.gs.adminMove('582941', '김민우', '가산', '2026-11-18');
  g.setKst('2026-11-19 10:00');
  g.gs.adminRequest('582941', reqRows(g).find((r) => r[3] === '바꾸기')[0], true);
  const s21 = g.gs.schedFor_(g.gs.findStaff_('김민우'), '2026-11-21');
  assert.deepEqual([s21.start, s21.end], [720, 1260], '가산 12:00-21:00');
});

// 지점 이동과 앱이 채운 [근무변경] 줄: 왕십리(10:00-20:00)의 김민우가 11/28(토)은 휴무 바꾸기, 11/29(일)은 휴무 취소로 나오기로 했고, 가산(12:00-21:00)으로 옮겨요
const MOVED = { sat: '2026-11-28', sun: '2026-11-29', fri: '2026-11-27' }; // 11/27(금)은 보통 근무일
const OFFICE = '사무실(창)'; // [매장]에 시간을 비워 둔 매장
function movedWorld({ week = '', store = '' } = {}) { // week = [직원] 월~금 칸(5~9번째)에 적어 둔 시간, store = 처음 매장(비우면 왕십리)
  const g = v3({ email: 'owner@example.com' });
  tgOn(g);
  g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
  g.sheet('매장').getRange(4, 1, 1, 3).setValues([[OFFICE, '', '']]);
  const setWeek = (t) => { g.sheet('직원').getRange(ROW.김민우, 5, 1, 5).setValues([[t, t, t, t, t]]); g.gs.MEMO_ = {}; };
  if (week) setWeek(week);
  if (store) g.sheet('직원').getRange(ROW.김민우, 2).setValue(store);
  g.gs.MEMO_ = {};
  if (store) g.gs.setup(); // [인사]·휴무표의 매장도 맞춰요
  g.setKst('2026-11-16 09:00');
  g.sheet('근무변경').getRange(3, 1, 1, 4).setValues([[MOVED.sat, '이지은', '10:00-20:00', '휴무 바꾸기: 11/24(화) 대신 출근 (R0)']]); // 빈 줄 아래 다른 사람 줄
  const send = (kind, extra) => { req(g, '김민우', '0123', kind, { reason: '모임', to: 'admin', ...extra }); g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true); };
  send('move', { dateFrom: MOVED.sat, date: '2026-11-24' });
  g.gs.setMark_(MOVED.sun, '김민우', () => '휴무');
  send('cancel', { date: MOVED.sun });
  return {
    g, send, week: setWeek,
    move: (to) => { g.setKst('2026-11-23 09:00'); g.gs.adminMove('582941', '김민우', to, '2026-11-23'); g.gs.MEMO_ = {}; },
    undo: () => { g.gs.adminMoveUndo('582941', '김민우'); g.gs.MEMO_ = {}; },
    rows: () => changeRows(g).filter((r) => r[1] === '김민우'),
    again: (date) => { // 그날을 다시 세요(정정·칸 고침처럼) → 예정출근 · 예정퇴근 · 지각 · 조퇴 · 차감
      g.gs.MEMO_ = {};
      g.gs.resyncLog_(g.gs.settings_(), date, '김민우');
      const v = g.gs.findLog_(g.sheet('출퇴근기록'), date, '김민우').vals.map(String);
      return [v[3], v[4], v[7], v[8], v[10]];
    },
    hours: (date) => { g.gs.MEMO_ = {}; return g.gs.fmtSched_(g.gs.schedFor_(g.gs.findStaff_('김민우'), date)); },
    // 그날 pos 매장에서 t1에 출근하고 t2에 퇴근해요 → 예정출근 · 예정퇴근 · 지각 · 조퇴 · 차감
    work: (date, t1, t2, pos) => {
      g.setKst(date + ' ' + t1);
      punch(g, '김민우', '0123', 'in', { ...pos, acc: 10 });
      g.setKst(date + ' ' + t2);
      punch(g, '김민우', '0123', 'out', { ...pos, acc: 10 });
      const v = g.gs.findLog_(g.sheet('출퇴근기록'), date, '김민우').vals.map(String);
      return [v[3], v[4], v[7], v[8], v[10]];
    },
  };
}

test('지점 이동: 휴무 바꾸기·휴무 취소로 나오기로 한 앞날도 새 지점 시간이에요(바로 옮김·예약·시트에서 고침). 제때 가면 지각이 아니에요', () => {
  const ways = {
    '바로 옮김': (g) => { g.setKst('2026-11-23 09:00'); g.gs.adminMove('582941', '김민우', '가산', '2026-11-23'); },
    '예약 이동': (g) => { g.gs.adminMove('582941', '김민우', '가산', '2026-11-23'); g.setKst('2026-11-23 05:10'); g.gs.checkMissing(); },
    '[직원] 매장 칸을 고침': (g) => {
      g.setKst('2026-11-23 09:00');
      g.sheet('직원').getRange(ROW.김민우, 2).setValue('가산');
      g.gs.onEdit({ range: g.sheet('직원').getRange(ROW.김민우, 2) });
    },
  };
  for (const [how, go] of Object.entries(ways)) for (const old of [false, true]) {
    const { g, hours, work, rows } = movedWorld();
    assert.deepEqual(rows().map((r) => r[2]), ['10:00-20:00', '출근'], '휴무 취소는 평소 시간대로 나오는 날이라 시간을 안 적어요');
    if (old) g.sheet('근무변경').getRange(5, 3).setValue('10:00-20:00'); // 예전 코드는 휴무 취소 줄에도 매장 시간을 적었어요
    g.gs.MEMO_ = {};
    assert.deepEqual(rows()[1].slice(0, 3), [MOVED.sun, '김민우', old ? '10:00-20:00' : '출근']);
    assert.deepEqual([hours(MOVED.sat), hours(MOVED.sun)], ['10:00-20:00', '10:00-20:00']);
    go(g);
    assert.equal(g.gs.fmtSched_(g.gs.schedFor_(g.gs.findStaff_('김민우'), MOVED.sat)), '12:00-21:00', how + ': 옮긴 그 실행 안에서도(10분 검사가 이어서 미출근을 봐요)');
    g.gs.MEMO_ = {};
    assert.equal(g.gs.findStaff_('김민우').store, '가산');
    assert.deepEqual([hours(MOVED.sat), hours(MOVED.sun), hours('2026-11-27')], ['12:00-21:00', '12:00-21:00', '12:00-21:00'], how + ': 다른 근무일(금)과 같아요');
    // 앱이 채운 시간은 '출근'(시간은 다른 근무일처럼)으로 바뀌고, 메모 뒤에 무엇을 바꿨는지 붙어요
    assert.deepEqual(rows().map((r) => [r[2], r[3].replace(/\(R[^)]*\)/, '(R)')]), [
      ['출근', '휴무 바꾸기: 11/24(화) 대신 출근 (R) · 지점 이동으로 10:00-20:00→출근'],
      ['출근', '휴무 취소 승인: 그날 근무 (R)' + (old ? ' · 지점 이동으로 10:00-20:00→출근' : '')],
    ], how);
    assert.deepEqual(changeRows(g)[1], [MOVED.sat, '이지은', '10:00-20:00', '휴무 바꾸기: 11/24(화) 대신 출근 (R0)'], how + ': 다른 사람 줄은 그대로');
    for (const date of [MOVED.sat, MOVED.sun]) {
      g.setKst(date + ' 11:30'); // 옮기기 전 매장(10:00)으로는 늦었지만 가산(12:00)으로는 출근 전이에요
      g.gs.checkMissing();
      assert.ok(!sentTo(g, 555).some((t) => /아직 출근 안 찍은 직원[\s\S]*김민우/.test(t)), how + ': 미출근 알림이 잘못 가지 않아요');
      assert.deepEqual(work(date, '11:55', '21:00', GASAN), ['12:00', '21:00', '', '', ''], how + ' ' + date);
    }
  }
  // 읽어 둔 뒤 사장님이 [근무변경] 위쪽 줄을 지웠어도(같은 실행 안) 줄을 다시 읽어서 그 사람 줄만 고쳐요
  const { g } = movedWorld();
  g.setKst('2026-11-23 09:00');
  g.gs.changes_();
  g.sheet('근무변경').deleteRow(2);
  g.gs.setStaffCell_(ROW.김민우, '매장', '가산');
  g.gs.hrMoved_('김민우', '왕십리', '가산', '2026-11-23');
  assert.deepEqual(plain(changeRows(g).map((r) => [r[0], r[1], r[2]])), [[MOVED.sat, '이지은', '10:00-20:00'], [MOVED.sat, '김민우', '출근'], [MOVED.sun, '김민우', '출근']]);
});

test('지점 이동 취소: 휴무 바꾸기·휴무 취소로 나오기로 한 앞날도 원래 지점 시간으로 돌아와요', () => {
  const { g, send, hours, work, rows } = movedWorld();
  g.setKst('2026-11-23 09:00');
  g.gs.adminMove('582941', '김민우', '가산', '2026-11-23');
  // 옮긴 뒤 가산 시간으로 승인된 휴무 바꾸기(12/5 토 ↔ 12/1 화)도 같이 돌아와요
  send('move', { dateFrom: '2026-12-05', date: '2026-12-01' });
  assert.equal(hours('2026-12-05'), '12:00-21:00');
  g.setKst('2026-11-25 09:00');
  g.gs.adminMoveUndo('582941', '김민우');
  assert.deepEqual([MOVED.sat, MOVED.sun, '2026-12-05', '2026-11-27'].map(hours), ['10:00-20:00', '10:00-20:00', '10:00-20:00', '10:00-20:00']);
  assert.match(rows()[0][3], /대신 출근 \(R[^)]*\) · 지점 이동으로 10:00-20:00→출근$/, '되돌릴 때 메모가 더 길어지지 않아요');
  assert.deepEqual(work(MOVED.sat, '09:55', '20:00', NEAR), ['10:00', '20:00', '', '', '']);
  // 옮긴 뒤 새 지점에서 일한 날은 되돌려도 그 시간이에요
  const c = movedWorld();
  c.g.setKst('2026-11-23 09:00');
  c.g.gs.adminMove('582941', '김민우', '가산', '2026-11-23');
  const did = c.work(MOVED.sat, '11:55', '21:00', GASAN);
  c.g.setKst('2026-11-30 09:00');
  c.g.gs.adminMoveUndo('582941', '김민우');
  assert.equal(c.rows()[0][2], '출근');
  assert.deepEqual([did, c.again(MOVED.sat)], [['12:00', '21:00', '', '', ''], ['12:00', '21:00', '', '', '']]);
  // 예약만 해 두고 취소하면 아무것도 안 바뀌어요
  const b = movedWorld(), before = changeRows(b.g);
  b.g.gs.adminMove('582941', '김민우', '가산', '2026-11-23');
  b.g.gs.adminMoveCancel('582941', '김민우');
  assert.deepEqual(changeRows(b.g), before);
});

test('지점 이동: 사장님이 따로 정한 시간·대타·조퇴 승인 시간, 요일 칸 개인 시간, 옮기기 전 날은 옮겨도 그대로예요', () => {
  // 1) 매장 시간과 똑같이 적었어도 사장님이 정한 줄·대타 줄·조퇴 승인 줄은 안 고쳐요
  const own = (memo, text = '10:00-20:00') => {
    const a = movedWorld();
    a.g.gs.addChange_(MOVED.sat, '김민우', text, memo);
    a.g.gs.addChange_('2026-11-27', '김민우', text, memo); // 바꾸기·취소가 없던 날도
    a.g.setKst('2026-11-23 09:00');
    a.g.gs.adminMove('582941', '김민우', '가산', '2026-11-23');
    assert.deepEqual([a.hours(MOVED.sat), a.hours('2026-11-27'), a.hours(MOVED.sun)], [text, text, '12:00-21:00'], memo);
    assert.deepEqual(a.rows().slice(2).map((r) => r.slice(2)), [[text, memo], [text, memo]]);
  };
  own('사장님이 정함');
  own('');
  own('박점장 님 대신 대타');
  own('조퇴 승인 (R1)', '10:00-16:00');
  // 따로 정한 시간을 되살린 줄(휴무로 눌렀다 지움)도 따로 정한 시간이에요
  const c = movedWorld();
  c.g.gs.addChange_(MOVED.sat, '김민우', '10:00-20:00', '사장님이 정함');
  for (const w of ['휴무', '']) c.g.gs.adminSetMark('582941', '2026-11', '김민우', 28, w);
  c.g.setKst('2026-11-23 09:00');
  c.g.gs.adminMove('582941', '김민우', '가산', '2026-11-23');
  assert.equal(c.hours(MOVED.sat), '10:00-20:00');
  // 사장님이 따로 정한 화요일 시간(13:00-21:00)을 옮겨 온 토요일도 그 시간이에요
  const e = v3();
  e.setKst('2026-11-16 09:00');
  e.gs.addChange_('2026-11-24', '김민우', '13:00-21:00', '오후 출근');
  req(e, '김민우', '0123', 'move', { dateFrom: MOVED.sat, date: '2026-11-24', reason: '모임', to: 'admin' });
  e.gs.adminRequest('582941', reqRows(e).at(-1)[0], true);
  e.setKst('2026-11-23 09:00');
  e.gs.adminMove('582941', '김민우', '가산', '2026-11-23');
  assert.deepEqual(changeRows(e).at(-1).slice(0, 3), [MOVED.sat, '김민우', '13:00-21:00']);
  // 2) 화요일 칸에 개인 시간이 있는 사람은 옮겨도 화요일이 그 시간이라, 화요일과 바꾼 토요일도 그 시간이에요(매장 시간과 똑같이 적혀 있어도)
  for (const text of ['10:00-20:00', '11:00-19:00']) {
    const g = v3();
    g.sheet('직원').getRange(ROW.김민우, 6).setValue(text);
    g.gs.MEMO_ = {};
    g.setKst('2026-11-16 09:00');
    req(g, '김민우', '0123', 'move', { dateFrom: MOVED.sat, date: '2026-11-24', reason: '모임', to: 'admin' });
    g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true);
    g.setKst('2026-11-23 09:00');
    g.gs.adminMove('582941', '김민우', '가산', '2026-11-23');
    const h = (d) => g.gs.fmtSched_(g.gs.schedFor_(g.gs.findStaff_('김민우'), d));
    assert.deepEqual([h(MOVED.sat), h('2026-12-01')], [text, text]);
  }
  // 3) 옮기기 전 매장에서 이미 일한 날의 줄과 기록은 그대로예요(그 뒤에 지난 날짜로 옮겨도)
  for (const date of ['2026-11-30', '2026-11-26']) {
    const d = movedWorld();
    const did = d.work(MOVED.sat, '09:55', '20:00', NEAR);
    d.g.setKst('2026-11-30 09:00');
    d.g.gs.adminMove('582941', '김민우', '가산', date);
    assert.deepEqual([d.rows()[0][2], did, d.again(MOVED.sat)], ['10:00-20:00', ['10:00', '20:00', '', '', ''], ['10:00', '20:00', '', '', '']], date);
  }
  // 옮긴 날 전에 안 찍은 날도 그대로예요: 나중에 정정을 승인하면 옮기기 전 매장 시간으로 세요
  const h = movedWorld();
  h.g.setKst('2026-11-29 09:00');
  h.g.gs.adminMove('582941', '김민우', '가산', '2026-11-29');
  assert.deepEqual([h.rows()[0][2], h.hours(MOVED.sun)], ['10:00-20:00', '12:00-21:00'], '11/28(토)은 옮기기 전, 11/29(일)은 옮긴 날');
  h.send('fix', { date: MOVED.sat, type: 'in', time: '10:07' });
  assert.deepEqual(h.again(MOVED.sat), ['10:00', '20:00', '7', '', '1,400']);
  // 4) 마감한 달의 줄도 그대로예요
  const f = movedWorld(), before = changeRows(f.g);
  f.g.setKst('2026-12-05 10:00');
  PropertiesServiceSet(f.g, 'monthClosed', JSON.stringify({ '2026-11': '2026-12-05 09:00' }));
  f.g.gs.adminMove('582941', '김민우', '가산', '2026-11-26');
  assert.deepEqual(changeRows(f.g), before);
});

test('지점 이동: 휴무 바꾸기로 나오기로 한 날에 월차를 받아 뒀다가 옮긴 뒤 취소해도 새 지점 시간이에요. 새 지점에서 먼저 찍은 날을 다시 세도 새 지점 시간이에요', () => {
  const a = movedWorld();
  a.send('off', { date: MOVED.sat, offType: '월차' });
  a.g.setKst('2026-11-23 09:00');
  a.g.gs.adminMove('582941', '김민우', '가산', '2026-11-23');
  assert.equal(a.hours(MOVED.sat), '', '월차라 쉬는 날');
  a.send('cancel', { date: MOVED.sat });
  assert.equal(a.hours(MOVED.sat), '12:00-21:00');
  assert.deepEqual(a.work(MOVED.sat, '11:55', '21:00', GASAN), ['12:00', '21:00', '', '', '']);
  // 가산에서 먼저 일하고, 사장님이 그날 저녁이나 며칠 뒤에 '토요일부터 가산'으로 적었어요
  for (const when of [MOVED.sat + ' 22:00', '2026-12-01 09:00']) {
    const b = movedWorld();
    const did = b.work(MOVED.sat, '11:55', '21:00', GASAN);
    b.g.setKst(when);
    b.g.gs.adminMove('582941', '김민우', '가산', MOVED.sat);
    assert.deepEqual([did, b.again(MOVED.sat)], [['12:00', '21:00', '', '', ''], ['12:00', '21:00', '', '', '']], when);
  }
});

test('지점 이동: 매장 시간을 비워 둔 사무실로 옮기면 요일 칸에 적은 시간(없으면 시간 미정)이고, 되돌리면 원래 시간이에요', () => {
  const office = (weekday) => {
    const a = movedWorld();
    if (weekday) a.week(weekday); // [직원] 월~금 칸에 사무실 근무 시간을 먼저 적고 옮겨요
    a.move(OFFICE);
    return a;
  };
  const a = office('09:00-18:00');
  assert.deepEqual([a.hours(MOVED.sat), a.hours('2026-11-27')], ['09:00-18:00', '09:00-18:00'], '화요일과 바꾼 토요일도 다른 날(금)과 같아요');
  assert.deepEqual(a.work(MOVED.sat, '08:55', '18:00', null), ['09:00', '18:00', '', '', '']);
  const b = office('');
  assert.deepEqual([b.hours(MOVED.sat), b.hours(MOVED.sun), b.hours('2026-11-27')], ['', '', ''], '시간을 아직 안 정했어요');
  assert.deepEqual(b.rows().map((r) => r[2]), ['출근', '출근']);
  // 시간을 아직 안 정했어도 쉬는 날이 아니에요: 사장님 [오늘]은 '시간 미정'이고, 전날 밤 '0명 근무 · 김민우 출근' 같은 알림이 없어요
  const c = office('');
  c.g.setKst('2026-11-27 23:35');
  assert.deepEqual(plain(c.g.gs.thinLines_(MOVED.sat).filter((x) => x.includes('김민우'))), []);
  c.g.setKst(MOVED.sat + ' 09:00');
  c.g.gs.MEMO_ = {};
  assert.equal(c.g.gs.adminToday('582941').list.find((x) => x.name === '김민우').status, '시간 미정');
  b.g.gs.adminMoveUndo('582941', '김민우');
  assert.deepEqual([b.hours(MOVED.sat), b.hours(MOVED.sun), b.hours('2026-11-27')], ['10:00-20:00', '10:00-20:00', '10:00-20:00']);
});

test('지점 이동: 요일 칸을 적거나 비우고 옮기거나 되돌려도(순서 상관없이), 나오기로 한 날은 다른 근무일(금)과 같은 시간이에요', () => {
  const same = (w, text, say) => assert.deepEqual([w.hours(MOVED.sat), w.hours(MOVED.fri)], [text, text], say);
  const orders = (one, two) => [(w) => { one(w); two(w); }, (w) => { two(w); one(w); }];
  // 1) 요일 칸에 사무실 시간을 적고 사무실로 옮겼다가, 이동을 취소하고 요일 칸도 비웠어요
  for (const [i, back] of orders((w) => w.undo(), (w) => w.week('')).entries()) {
    const w = movedWorld();
    w.week('09:00-18:00');
    w.move(OFFICE);
    same(w, '09:00-18:00');
    back(w);
    same(w, '10:00-20:00', '되돌린 뒤 ' + i);
    assert.deepEqual(w.work(MOVED.sat, '09:55', '20:00', NEAR), ['10:00', '20:00', '', '', ''], '제때 왔어요 ' + i);
  }
  // 2) 요일 칸 시간(09:00-18:00)으로 승인된 사람이 가산으로 옮기면서 요일 칸을 비웠어요(사무실 직원, 개인 시간이 있던 왕십리 직원)
  for (const store of [OFFICE, '']) {
    for (const [i, go] of orders((w) => w.move('가산'), (w) => { w.g.setKst('2026-11-23 08:50'); w.week(''); }).entries()) {
      const w = movedWorld({ week: '09:00-18:00', store }), say = (store || '왕십리') + ' ' + i;
      same(w, '09:00-18:00', say);
      go(w);
      same(w, '12:00-21:00', say);
      assert.deepEqual(w.work(MOVED.sat, '11:55', '21:00', GASAN), ['12:00', '21:00', '', '', ''], say);
    }
  }
  // 3) 시간을 비워 둔 사무실로 먼저 옮기고, 요일 칸은 나중에 적었어요: 늦으면 지각, 안 나오면 알림과 '결근?'
  const late = movedWorld();
  late.move(OFFICE);
  same(late, '', '시간을 아직 안 정했어요');
  late.week('09:00-18:00');
  same(late, '09:00-18:00');
  assert.deepEqual(late.work(MOVED.sat, '09:40', '18:00', null).slice(0, 4), ['09:00', '18:00', '40', '']);
  const none = movedWorld();
  none.move(OFFICE);
  none.week('09:00-18:00');
  none.g.setKst(MOVED.sat + ' 09:20');
  none.g.gs.checkMissing();
  assert.match(sentTo(none.g, 555).at(-1), /아직 출근 안 찍은 직원[\s\S]*김민우 \(출근 예정 09:00\)/);
  none.g.setKst(MOVED.sat + ' 23:40');
  none.g.gs.checkMissing();
  assert.equal(mark(none.g, '김민우', MOVED.sat), '결근?');
});

test('지점 이동: 승인한 뒤에 매장 시간이나 근무 시간이 바뀌었어도, 앱이 채운 시간이면 옮긴 뒤에는 새 지점 시간이에요', () => {
  const open = (w, t) => { w.g.sheet('매장').getRange(2, 2).setValue(t); w.g.gs.MEMO_ = {}; }; // 왕십리 출근 시각
  const moved = (w, days, say) => {
    w.move('가산');
    days.concat(MOVED.fri).forEach((d) => assert.equal(w.hours(d), '12:00-21:00', say + ' ' + d));
    assert.deepEqual(w.work(days[0], '11:55', '21:00', GASAN), ['12:00', '21:00', '', '', ''], say);
  };
  // 휴무 바꾸기(토)와 휴무 취소(일)를 승인한 뒤 왕십리가 10:30에 열기로 했어요
  const a = movedWorld();
  open(a, '10:30');
  moved(a, [MOVED.sat, MOVED.sun], '매장 시간이 바뀜');
  // 사장님이 [근무표]에서 휴무로 눌렀다가 지워서 되살린 날, 월차를 냈다가 취소한 날도요
  const b = movedWorld();
  for (const v of ['휴무', '']) b.g.gs.adminSetMark('582941', '2026-11', '김민우', 28, v);
  b.send('off', { date: MOVED.sun, offType: '월차' });
  b.send('cancel', { date: MOVED.sun });
  open(b, '10:30');
  moved(b, [MOVED.sat, MOVED.sun], '되살린 날');
  // 요청을 보낸 뒤 승인하기 전에 근무 시간이 바뀌었어요(승인은 바뀐 시간으로 적혀요)
  const c = movedWorld();
  req(c.g, '김민우', '0123', 'move', { dateFrom: '2026-12-05', date: '2026-12-01', reason: '모임', to: 'admin' });
  c.week('09:00-18:00');
  c.g.gs.adminRequest('582941', reqRows(c.g).at(-1)[0], true);
  assert.equal(c.hours('2026-12-05'), '09:00-18:00');
  c.week('');
  moved(c, ['2026-12-05'], '승인 때 시간');
  // 바꾸기로 나오기로 한 날(12/5 토)을 다시 다른 쉬는 날(12/6 일)과 바꿨어요
  const d = movedWorld();
  d.send('move', { dateFrom: '2026-12-05', date: '2026-12-01' });
  d.send('move', { dateFrom: '2026-12-06', date: '2026-12-05' });
  assert.deepEqual([d.hours('2026-12-05'), d.hours('2026-12-06')], ['', '10:00-20:00']);
  open(d, '10:30');
  moved(d, ['2026-12-06'], '두 번 바꾼 날');
  assert.equal(d.hours('2026-12-05'), '', '쉬기로 한 날은 그대로 쉬는 날');
});

test('지점 이동: 휴무 바꾸기를 승인한 뒤 대신 쉬는 날(화)에 대타를 맡거나 사장님이 시간을 적어도, 나오기로 한 날(토)은 새 지점 시간이에요', () => {
  const TUE = '2026-11-24';
  const later = {
    '대타를 맡음': ['10:00-20:00', (w) => {
      req(w.g, '박점장', BOSS_PIN, 'swap', { date: TUE, reason: '집안일', to: 'admin' });
      const id = reqRows(w.g).at(-1)[0];
      w.g.gs.takeSwap('김민우', '0123', id);
      w.g.gs.adminRequest('582941', id, true);
    }],
    '사장님이 시간을 적음': ['13:00-18:00', (w) => w.g.gs.addChange_(TUE, '김민우', '13:00-18:00', '사장님이 적음')],
  };
  for (const [how, [tue, go]] of Object.entries(later)) {
    const w = movedWorld();
    go(w);
    assert.equal(w.hours(TUE), tue, how);
    w.move('가산');
    assert.deepEqual([w.hours(MOVED.sat), w.hours(MOVED.fri)], ['12:00-21:00', '12:00-21:00'], how + ': 다른 근무일(금)과 같아요');
    assert.equal(w.hours(TUE), tue, how + ': 그날 하기로 한 시간은 그대로');
    assert.deepEqual(w.work(MOVED.sat, '11:55', '21:00', GASAN), ['12:00', '21:00', '', '', ''], how + ': 가산에 제때 갔어요');
  }
});

test('지점 이동: 휴무 바꾸기를 이어서 두 번 한 날도 처음에 바꾼 근무일(화)의 시간을 따라가요([근무변경] 탭을 날짜순으로 정렬해 뒀어도)', () => {
  // 화요일에 쉬고 B에 나오기로 했다가, B도 쉬고 C에 나오기로 했어요. 나오는 날이 화요일보다 뒤인 때와 앞인 때(정렬하면 줄 차례가 뒤집혀요)
  const dates = [['2026-12-01', '2026-12-05', '2026-12-06', '2026-12-12'], ['2026-12-15', '2026-12-13', '2026-12-12', '2026-12-06']];
  for (const [TUE, B, C, D] of dates) for (const sorted of [false, true]) {
    const say = C + (sorted ? ' · 정렬함' : '');
    const sort = (w) => {
      if (!sorted) return;
      const ch = w.g.sheet('근무변경'), n = ch.getLastRow() - 1, rows = Array.from({ length: n }, (_, i) => ch.rowDisplay(i + 2).slice(0, 4).map((x) => x || ''));
      const key = (r) => r[0] || '~'; // 빈 줄은 맨 아래로
      ch.getRange(2, 1, n, 4).setValues(rows.sort((x, y) => (key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : 0))); // 같은 날 줄끼리는 차례 그대로
      w.g.gs.MEMO_ = {};
    };
    const twice = (w, first, between) => {
      if (first) w.g.gs.addChange_(TUE, '김민우', first, '사장님이 적음');
      w.send('move', { dateFrom: B, date: TUE });
      if (between) between(w);
      w.send('move', { dateFrom: C, date: B });
      return w;
    };
    const rowOf = (w, date) => w.rows().filter((r) => r[0] === date).at(-1).slice(2).map((x) => x.replace(/\(R[^)]*\)/, '(R)'));
    const day = (d) => d.slice(5).replace('-', '/') + '(' + '일월화수목금토'[new Date(d).getUTCDay()] + ')';
    // 1) 화요일 칸에 개인 시간이 있는 사람: 옮겨도 화요일이 그 시간이라 C도 그 시간이에요. 요일 칸을 비우면 새 지점 시간, 되돌리면 원래 지점 시간
    const a = twice(movedWorld({ week: '09:00-18:00' }));
    assert.equal(a.hours(C), '09:00-18:00', say);
    sort(a);
    a.move('가산');
    assert.deepEqual([a.hours(C), a.hours(MOVED.fri)], ['09:00-18:00', '09:00-18:00'], say + ': 다른 근무일(금)과 같아요');
    assert.deepEqual(rowOf(a, C), ['출근', '휴무 바꾸기: ' + day(B) + ' 대신 출근 (R) · 지점 이동으로 09:00-18:00→출근 · 앞서 바꾼 날 ' + day(TUE)]);
    assert.deepEqual(a.work(C, '08:55', '18:00', GASAN), ['09:00', '18:00', '', '', ''], say + ': 제때 와서 제때 갔어요');
    a.week('');
    assert.equal(a.hours(C), '12:00-21:00', say);
    a.undo();
    assert.equal(a.hours(C), '10:00-20:00', say);
    // 2) 사장님이 화요일 시간을 따로 정해 뒀어요: 한 번 옮겨 온 날도, 두 번 옮겨 온 날도 그 시간이에요
    const one = movedWorld();
    one.g.gs.addChange_(TUE, '김민우', '14:00-19:00', '사장님이 적음');
    one.send('move', { dateFrom: B, date: TUE });
    for (const [w, date] of [[one, B], [twice(movedWorld(), '14:00-19:00'), C]]) {
      const before = rowOf(w, date);
      sort(w);
      w.move('가산');
      assert.deepEqual([w.hours(date), w.hours(MOVED.fri)], ['14:00-19:00', '12:00-21:00'], say + ' ' + date);
      assert.deepEqual(rowOf(w, date), before, '줄도 그대로');
      assert.deepEqual(w.work(date, '13:55', '19:00', GASAN), ['14:00', '19:00', '', '', ''], say);
    }
    // 3) 앱이 B에 적은 시간을 사장님이 고친 뒤에 C와 바꿨어요: 그 시간이에요
    const c = twice(movedWorld(), '', (w) => {
      const ch = w.g.sheet('근무변경'), r = ch.getLastRow();
      assert.deepEqual(ch.rowDisplay(r).slice(0, 3), [B, '김민우', '10:00-20:00']);
      ch.getRange(r, 3).setValue('13:00-20:00');
      w.g.gs.MEMO_ = {};
    });
    sort(c);
    c.move('가산');
    assert.equal(c.hours(C), '13:00-20:00', say);
    // 4) 세 번 이어서 바꿔도(C 대신 D) 화요일 칸을 따라가고, 바꾼 뒤에 화요일에 따로 적은 시간은 화요일에만이에요
    const d = twice(movedWorld({ week: '09:00-18:00' }));
    d.send('move', { dateFrom: D, date: C });
    d.g.gs.addChange_(TUE, '김민우', '13:00-18:00', '사장님이 적음');
    sort(d);
    d.move('가산');
    assert.deepEqual([d.hours(D), d.hours(C), d.hours(TUE)], ['09:00-18:00', '', '13:00-18:00'], say);
    d.week('');
    assert.equal(d.hours(D), '12:00-21:00', say);
  }
  // 탭을 메모 칸 등으로 정렬해서 같은 날 줄 차례까지 뒤섞였어도 이동은 끝까지 돼요(두 날이 서로 상대 날에서 온 것처럼 보여요)
  const e = movedWorld(), [TUE, B] = dates[0];
  [[B, '10:00-20:00', '휴무 바꾸기: 12/01(화) 대신 출근 (RAAA)'], [TUE, '10:00-20:00', '휴무 바꾸기: 12/05(토) 대신 출근 (RBBB)'],
    [B, '쉼', '휴무 바꾸기 승인 (RBBB)'], [TUE, '쉼', '휴무 바꾸기 승인 (RAAA)']].forEach(([date, text, memo]) => e.g.gs.addChange_(date, '김민우', text, memo));
  e.move('가산');
  assert.deepEqual([e.g.gs.findStaff_('김민우').store, e.rows().slice(-4).map((r) => r[2])], ['가산', ['출근', '출근', '쉼', '쉼']]);
});

test('지점 이동: 시트에 여러 명의 지점을 한 번에 붙여넣어도 저마다 새 지점 시간이 되고, [근무변경]은 한 번만 읽어요', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  const who = ['직원A', '직원B', '직원C', '직원D'];
  g.sheet('직원').getRange(7, 1, 4, 2).setValues(who.map((n) => [n, '왕십리']));
  g.gs.setup();
  const ch = g.sheet('근무변경'), hs = g.sheet('인사'), cS = colOf(hs, '지점'), r0 = g.gs.hrFind_('직원A').row;
  const swapRow = (n, h) => [MOVED.sat, n, h, '휴무 바꾸기: 11/24(화) 대신 출근 (R1)'];
  ch.getRange(2, 1, 4, 4).setValues([swapRow('직원D', '10:00-20:00'), swapRow('직원A', '10:00-20:00'), swapRow('직원C', '13:00-20:00'), swapRow('직원B', '10:00-20:00')]);
  for (let i = 0; i < 4; i++) hs.getRange(r0 + i, cS).setValue('가산');
  let reads = 0;
  const all = ch.getDataRange;
  ch.getDataRange = function () { reads++; return all.call(this); };
  g.gs.MEMO_ = {};
  g.gs.GRID_ = {};
  g.gs.onEdit({ range: hs.getRange(r0, cS, 4, 1) });
  assert.deepEqual(who.map((n) => g.gs.findStaff_(n).store), ['가산', '가산', '가산', '가산']);
  assert.deepEqual(plain(changeRows(g).map((r) => [r[1], r[2]])), [['직원D', '출근'], ['직원A', '출근'], ['직원C', '13:00-20:00'], ['직원B', '출근']], '사장님이 시간을 고쳐 둔 직원C 줄은 그대로');
  assert.ok(reads <= 1, '사람마다 다시 읽지 않아요(붙여넣기는 30초 안에 끝나야 해요): ' + reads + '번');
  assert.deepEqual(who.map((n) => g.gs.fmtSched_(g.gs.schedFor_(g.gs.findStaff_(n), MOVED.sat))), ['12:00-21:00', '12:00-21:00', '13:00-20:00', '12:00-21:00']);
});

test('마지막 확인 고침: 안 읽은 공지는 다 보이고, 퇴사자 줄 이름 덮어쓰기는 이름 바꿈이 아니고, 따로 정한 시간으로 휴무 취소', () => {
  const g = v3();
  g.setKst('2026-11-16 09:00');
  const first = plain(g.gs.adminNotice('582941', '중요한 첫 공지', [])).list[0].id;
  for (let i = 0; i < 11; i++) g.gs.adminNotice('582941', '공지 ' + i, []);
  const ns = plain(g.gs.getHome('김민우', '0123')).notices;
  assert.equal(ns.length, 12, '안 읽은 건 다');
  assert.ok(ns.some((x) => x.id === first));
  // 퇴사자 [직원] 줄 이름 칸을 새 사람 이름으로 덮어써도 퇴사자 기록은 그대로
  g.gs.adminRetire('582941', '최유나', '2026-11-10', '자진 퇴사');
  const st = g.sheet('직원');
  st.getRange(ROW.최유나, 1).setValue('나신입');
  g.gs.onEdit({ range: st.getRange(ROW.최유나, 1), oldValue: '최유나' });
  assert.ok(hrRow(g, '최유나'), '퇴사자 인사 줄 이름은 그대로');
  // [근무변경]으로 12:00-21:00을 정한 날에 월차 → 취소하면 12:00-21:00으로
  g.gs.addChange_('2026-11-25', '김민우', '12:00-21:00', '사장님이 정함');
  req(g, '김민우', '0123', 'off', { date: '2026-11-25', offType: '월차', reason: '병원', to: 'admin' });
  g.gs.adminRequest('582941', reqRows(g).find((r) => r[2] === '김민우' && r[3] === '월차')[0], true);
  req(g, '김민우', '0123', 'cancel', { date: '2026-11-25', reason: '', to: 'admin' });
  g.gs.adminRequest('582941', reqRows(g).find((r) => r[2] === '김민우' && r[3] === '취소')[0], true);
  g.gs.MEMO_ = {};
  const s25 = g.gs.schedFor_(g.gs.findStaff_('김민우'), '2026-11-25');
  assert.deepEqual([s25.start, s25.end], [720, 1260]);
});

test('마지막 확인 고침: 점장 묶음 올리기는 끝난 날을 건너뛰고, 대신 찍기도 적어 둔 지원 매장 기준, 위치가 소속 매장이면 적어 둔 매장은 지워요', () => {
  const g = v3({ email: 'owner@example.com' });
  tgOn(g);
  g.setKst('2026-11-16 09:00');
  req(g, '김민우', '0123', 'off', { date: '2026-11-24', dateTo: '2026-11-26', offType: '휴가', reason: '여행' });
  const ids = reqRows(g).filter((r) => r[2] === '김민우').map((r) => r[0]);
  g.gs.cancelRequest('김민우', '0123', ids[1]);
  const before = sentTo(g, 555).length;
  g.gs.mgrForward(MGR, ids, '확인');
  const rows = reqRows(g).filter((r) => r[2] === '김민우');
  assert.deepEqual(rows.map((r) => [r[7], r[10]]), [['대기', '관리자'], ['취소', '점장'], ['대기', '관리자']]);
  assert.equal(sentTo(g, 555).length, before + 1, '사장님께 한 통');
  // 대신 찍기: 휴무표에 '가산'이 적힌 날은 가산(12:00) 기준
  g.gs.setMark_('2026-11-17', '김민우', () => '가산');
  g.setKst('2026-11-17 12:05');
  const out = plain(g.gs.proxyPunch('582941', '김민우', 'in', '폰 방전'));
  assert.equal(out.proxy.late, 5);
  assert.equal(mark(g, '김민우', '2026-11-17'), '가산 12:05');
  // 위치가 소속 매장(왕십리)으로 잡히면(가산은 반경 밖) 적어 둔 가산은 지워요
  g.gs.adminSetPlace('582941', '가산', GASAN.lat, GASAN.lng);
  g.gs.setMark_('2026-11-18', '김민우', () => '가산');
  g.setKst('2026-11-18 10:15');
  punch(g, '김민우', '0123', 'in');
  assert.equal(mark(g, '김민우', '2026-11-18'), '10:15');
});

test('마지막 확인 고침: 장부 숫자는 숫자로, 12월에 적은 연도 없는 퇴사일은 내년, 날짜 없는 예전 이동이 있어도 지난달 지원은 그 달 매장 기준', () => {
  const g = v3();
  g.setKst('2026-10-05 10:00');
  g.gs.ensureMonth_('2026-10');
  g.setKst('2026-11-18 10:00');
  g.gs.adminMonthClose('582941', '2026-10', true);
  const book = g.sheet('월 마감 2026');
  const head = book.rowDisplay(1);
  const r2 = 2;
  assert.equal(typeof book.cells.get(r2 + ',' + (head.indexOf('휴무') + 1)), 'number');
  assert.equal(book.fmt(r2, head.indexOf('이름') + 1), '@');
  g.setKst('2026-12-20 10:00');
  assert.equal(g.gs.hrTidy_({ end: '1/5' }).end, '2027-01-05');
  // 지난달(10월) 탭 김민우 줄 매장은 왕십리, 이동 기록에는 날짜 없는 예전 이동과 11월 이동이 있어요
  g.setKst('2026-11-20 10:00');
  g.gs.setMark_('2026-10-07', '김민우', () => '가산');
  const h = g.gs.hrFind_('김민우');
  g.gs.hrWrite_(h.row, { moves: '2026-03 가산→왕십리 · 2026-11-25 왕십리→가산' });
  g.gs.MEMO_ = {};
  const sup = plain(g.gs.adminSupport('582941', '2026-10'));
  assert.equal(sup.total, 1, '10월 왕십리 소속으로 가산 지원 1번');
});

test('안티 검사 고침(보안): 동료 근무표는 쉬는 종류를 가리고, 비밀번호 없이 남의 출근 시각을 못 보고, 주소만 알아도 setup·10분 실행은 못 불러요', () => {
  const g = v3({ email: 'owner@example.com' });
  g.gs.setSetting_('위치확인', '안함');
  g.setKst('2026-11-16 09:00');
  ['무단', '병가', '출산휴가', '휴직', '월차', '반차', '휴무?'].forEach((m, i) => g.gs.setMark_('2026-11-' + (20 + i), '박점장', () => m));
  const park = plain(g.gs.getSchedule('김민우', '0123', '2026-11')).others.find((o) => o.name === '박점장');
  assert.deepEqual(park.days.slice(19, 26), ['', '쉼', '쉼', '쉼', '쉼', '반차', '휴무?'], '무단은 안 보이고, 병가·출산휴가·휴직·월차는 쉼으로');
  // 비밀번호 없이 남의 출근 시각을 볼 수 없어요
  g.setKst('2026-11-16 10:04');
  punch(g, '김민우', '0123', 'in');
  assert.deepEqual([g.gs.getToday('김민우').tIn, g.gs.getToday('김민우').sIn], ['', '10:00']);
  assert.equal(plain(g.gs.getHome('김민우', '')).today.tIn, '');
  assert.equal(plain(g.gs.getHome('김민우', '9999')).today.tIn, '', '틀린 비밀번호도');
  assert.equal(plain(g.gs.getHome('김민우', '0123')).today.tIn, '10:04');
  assert.equal(g.gs.getToday('김민우', '0123').tIn, '10:04');
  // 웹 앱을 연 다른 사람(실행한 사람 메일이 빈칸)은 setup·checkMissing을 못 불러요
  g.setActiveUser('');
  assert.throws(() => g.gs.setup(), /시트 메뉴/);
  const before = g.sheet('출퇴근기록').getLastRow();
  g.setKst('2026-11-16 23:40');
  g.gs.checkMissing();
  assert.equal(PropertiesServiceGet(g, 'close:2026-11-16'), null, '아무것도 안 해요');
  // 진짜 10분 트리거(이 프로젝트의 트리거 번호)면 돌아요
  const trig = g.triggers.find((t) => t.getHandlerFunction() === 'checkMissing');
  g.gs.checkMissing({ triggerUid: trig.getUniqueId() });
  assert.equal(PropertiesServiceGet(g, 'close:2026-11-16'), '1');
  g.gs.checkMissing({ triggerUid: 'fake' }); // 가짜 번호는 무시
  g.setActiveUser('owner@example.com');
  assert.equal(g.sheet('출퇴근기록').getLastRow() >= before, true);
  // 주민번호 전체 보기는 [의심기록]에 남아요
  g.gs.hrSave('김민우', '0123', joinForm({ rrn: '900202-1357924', device: PHONE.김민우 }));
  g.gs.adminHrRrn('582941', '김민우');
  assert.ok(sheetRows(g.sheet('의심기록')).some((r) => r[2] === '주민번호 전체 보기' && r[3] === '김민우'));
});

test('안티 검사 고침(잠금): 남이 내 이름으로 일부러 틀려도 등록된 내 폰으로는 찍히고, 사장님·점장 화면도 폰마다 잠겨요', () => {
  const g = v3({ email: 'owner@example.com' });
  g.gs.setSetting_('위치확인', '안함');
  g.setKst('2026-11-16 09:55');
  punch(g, '김민우', '0123', 'in'); // 김민우 폰 등록
  g.setKst('2026-11-17 09:30');
  // 남(다른 폰)이 김민우 이름으로 5번 틀림
  for (let i = 0; i < 5; i++) assert.throws(() => g.gs.punch({ name: '김민우', pin: '1111', type: 'in', device: 'zzzzzzzzzzzzzzzz', label: 'x', agree: true }), /틀렸어요/);
  assert.throws(() => g.gs.punch({ name: '김민우', pin: '1111', type: 'in', device: 'zzzzzzzzzzzzzzzz', label: 'x', agree: true }), /잠겼어요/);
  g.setKst('2026-11-17 09:58');
  assert.equal(punch(g, '김민우', '0123', 'in').time, '09:58', '내 폰으로는 찍혀요');
  // 사장님 화면: 다른 폰에서 5번 틀려도 사장님 폰은 들어가요
  for (let i = 0; i < 5; i++) assert.throws(() => g.gs.adminToday({ pin: '000001', dev: 'aaaaaaaaaaaaaaaa' }), /틀렸어요/);
  assert.throws(() => g.gs.adminToday({ pin: '582941', dev: 'aaaaaaaaaaaaaaaa' }), /잠겼어요/);
  assert.equal(plain(g.gs.adminToday({ pin: '582941', dev: 'bbbbbbbbbbbbbbbb' })).role, 'admin');
  // 여러 폰으로 30번 넘게 맞혀 보면 모두 잠깐 막히고 사장님께 알림
  tgOn(g);
  for (let i = 0; i < 30; i++) { try { g.gs.adminToday({ pin: '000002', dev: 'c' + String(i).padStart(15, '0') }); } catch (e) { /* 틀림 */ } }
  assert.throws(() => g.gs.adminToday({ pin: '582941', dev: 'bbbbbbbbbbbbbbbb' }), /틀린 기록이 많아서/);
  assert.ok(sentTo(g, 555).some((t) => /사장님 화면 비밀번호가 여러 번 틀렸어요/.test(t)));
  // 점장은 6자리 비밀번호가 있어야 들어와요
  g.cache.clear(); // 10분이 지났다고 치고
  g.gs.adminSetPin({ pin: '582941', dev: 'bbbbbbbbbbbbbbbb' }, '박점장', '2468');
  assert.throws(() => g.gs.adminToday({ name: '박점장', pin: '2468' }), /점장 화면은 비밀번호 6자리가 필요해요/);
});

test('안티 검사 고침(사장님 쪽): 일찍 보낸 날은 조퇴가 아니고, 지난달을 마감 안 했으면 [월별]에서 알리고, 입사 때 위치 동의는 따로 받아요', () => {
  const g = v3({ email: 'owner@example.com' });
  g.setKst('2026-10-05 10:00');
  g.gs.setup(); // 10월 휴무표 탭
  const logOf = (date, name) => {
    const sh = g.sheet('출퇴근기록');
    for (let i = 2; i <= sh.getLastRow(); i++) { const r = sh.rowDisplay(i); if (r[0] === date && r[2] === name) return r; }
    return null;
  };
  // 위치 미등록 매장(가산)은 밤 요약에 알려요(그 매장 직원은 어디서든 찍혀요)
  g.setKst('2026-11-16 09:00');
  assert.match(g.gs.adminClosePreview('582941', 'today', false).text, /위치를 등록하지 않은 매장: 가산 → 그 매장 직원은 어디서든 출근이 찍혀요/);
  g.gs.setSetting_('위치확인', '안함');
  assert.doesNotMatch(g.gs.adminClosePreview('582941', 'today', false).text, /위치를 등록하지 않은 매장/, '위치 확인을 안 쓰면 안 알려요');
  // 1) 일찍 보냄: 근무 중에 누르면 예정 퇴근이 지금 시각이 돼서, 그 뒤에 퇴근을 찍어도 조퇴가 아니에요
  g.setKst('2026-11-16 09:58');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-16 16:00');
  assert.throws(() => g.gs.adminEarlyOk(MGR, '김민우'), /관리자/);
  assert.equal(plain(g.gs.adminEarlyOk('582941', '김민우')).early.time, '16:00');
  g.setKst('2026-11-16 16:04');
  punch(g, '김민우', '0123', 'out');
  let r = logOf('2026-11-16', '김민우');
  assert.deepEqual([r[4], r[8], r[10]], ['16:00', '', ''], '예정 퇴근이 16:00이라 조퇴·차감 없음');
  assert.match(r[13], /사장님이 일찍 보냄\(조퇴 아님, 16:00\)/);
  // 이미 퇴근을 찍었으면 예정 퇴근을 실제 퇴근 시각으로 바꿔요
  g.setKst('2026-11-17 09:57');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-17 15:30');
  punch(g, '김민우', '0123', 'out');
  assert.ok(Number(logOf('2026-11-17', '김민우')[8]) > 0, '그대로면 조퇴로 적혀요');
  g.gs.adminEarlyOk('582941', '김민우');
  r = logOf('2026-11-17', '김민우');
  assert.deepEqual([r[4], r[8], r[10]], ['15:30', '', '']);
  assert.throws(() => g.gs.adminEarlyOk('582941', '최유나'), /오늘 출근 기록이 없어요/);
  // 2) 지난달(10월)을 마감 안 했으면 이번 달 [월별]에 알려요. 마감하면 사라져요
  let is = plain(g.gs.adminIssues('582941', ''));
  assert.equal(is.prevOpen.ym, '2026-10');
  assert.equal(plain(g.gs.adminIssues('582941', '2026-10')).prevOpen, null, '지난달을 볼 때는 안 띄워요');
  assert.equal(plain(g.gs.adminIssues(MGR, '')).prevOpen, null, '점장 화면에는 없어요');
  g.gs.adminMonthClose('582941', '2026-10', true);
  assert.equal(plain(g.gs.adminIssues('582941', '')).prevOpen, null);
  // 3) 정산 시트: 차감은 참고액이라고 머리글과 옆 칸에 적어요
  g.gs.adminExport('582941', '2026-11');
  const ex = g.sheet('정산 2026-11');
  assert.equal(ex.rowDisplay(1)[7], '차감 참고액(확인 필요)');
  assert.match(ex.rowDisplay(1)[11], /참고 숫자예요.*급여에 반영하기 전에 꼭 확인하세요/);
  // 4) 입사 등록: 출퇴근 확인(위치) 동의를 따로 안 했으면 승인 뒤 첫 출근 때 다시 물어요
  g.setKst('2026-11-17 16:00');
  g.gs.joinSubmit(joinForm({ agreeLoc: false, start: '2026-11-17' }));
  g.gs.adminJoin('582941', '한신입', true);
  assert.equal(g.gs.findStaff_('한신입').agreed, false);
  assert.throws(() => g.gs.punch({ name: '한신입', pin: '4826', type: 'in', device: NEWPHONE, label: 'x' }), /동의가 필요해요/);
  g.gs.punch({ name: '한신입', pin: '4826', type: 'in', device: NEWPHONE, label: 'x', agree: true });
  assert.equal(g.gs.findStaff_('한신입').agreed, true);
});

test('안티 검사 고침(시트): 시간은 10.30·1030도 읽고, [근무변경] 날짜를 맞추고, 자동 작업이 실패하면 알리고, 지운 지난달 탭·내년 공휴일을 알려요', () => {
  const { gs } = createGas({ now: Date.parse('2026-11-21T09:00:00+09:00') });
  assert.equal(gs.parseTime_('10.30'), 630);
  assert.equal(gs.parseTime_('10.3'), 630, '숫자 칸에 10.30을 적으면 10.3으로 보여요');
  assert.equal(gs.parseTime_('19.05'), 19 * 60 + 5);
  assert.equal(gs.parseTime_('1030'), 630);
  assert.equal(gs.parseTime_('930'), 570);
  assert.equal(gs.parseTime_(0.4166666667), 600, '하루의 몇 분의 몇');
  assert.equal(gs.parseTime_('0.4166666667'), 600);
  assert.equal(gs.parseTime_('10:05'), 605);
  assert.equal(gs.parseTime_('오후 6:30:00'), 18 * 60 + 30);
  assert.equal(gs.parseTime_('10시 30분'), 630);
  assert.equal(gs.parseTime_('2575'), null);
  assert.deepEqual({ ...gs.parseSchedule_('10.30-19.30') }, { start: 630, end: 1170 });
  assert.equal(gs.mdGuess_('11/20'), '2026-11-20');
  assert.equal(gs.mdGuess_('1월 5일'), '2027-01-05', '연말에 적은 1월은 내년');
  assert.equal(gs.mdGuess_('11/20/2026'), '2026-11-20');
  assert.equal(gs.mdGuess_('다음주'), '');

  const g = v3();
  tgOn(g);
  const all = () => sentTo(g, 555).join('\n');
  // [근무변경]: '11/20'처럼 적으면 날짜로 맞추고, 못 읽으면 칸 메모
  g.setKst('2026-11-16 09:00');
  const ch = g.sheet('근무변경');
  ch.getRange(2, 1, 2, 3).setValues([['11/20', '김민우', '14:00-20:00'], ['다음주', '이지은', '12:00-18:00']]);
  g.gs.onEdit({ range: ch.getRange(2, 1, 2, 1) });
  assert.equal(ch.rowDisplay(2)[0], '2026-11-20');
  assert.equal(ch.rowDisplay(3)[0], '다음주');
  assert.match(ch.notes['3,1'], /날짜를 못 읽었어요/);
  assert.equal(g.gs.schedFor_(g.gs.findStaff_('김민우'), '2026-11-20').start, 14 * 60, '맞춘 날짜는 바로 쓰여요');
  ch.getRange(3, 1).setValue('2026-11-21');
  g.gs.onEdit({ range: ch.getRange(3, 1) });
  assert.equal(ch.notes['3,1'], '', '고치면 메모를 지워요');
  // 10분 자동 실행: 한 단계가 실패하면 사장님께 하루 한 번 알려요
  g.gs.awayFill_ = () => { throw new Error('시험 오류'); };
  g.setKst('2026-11-16 09:10');
  g.gs.checkMissing();
  assert.match(all(), /자동 작업을 못 했어요[\s\S]*\[휴직 칸 채우기\] 시험 오류/);
  const n1 = sentTo(g, 555).length;
  g.setKst('2026-11-16 09:20');
  g.gs.checkMissing();
  assert.equal(sentTo(g, 555).length, n1, '같은 날은 한 번만');
  // 지난달 탭을 지우면(수식이 #REF!) 알리고, 다시 생기면 수식을 다시 이어요
  const mt = g.sheet('26.11');
  mt.getRange(3, 6).setFormula('=IFERROR(VLOOKUP($C3,#REF!,6,FALSE),0)');
  let msgs = g.gs.monthLinkCheck_(g.gs.settings_(), g.gs.nowKst_());
  assert.match(msgs.join('\n'), /\[26.10\] 탭을 지워서 \[26.11\] 탭의 이월·부여가 0으로 나와요/);
  g.book.insertSheet('26.10'); // 사장님이 같은 이름 탭을 다시 만들었어요(앱이 만들면 그때 바로 이어요)
  g.gs.GRID_ = {};
  msgs = g.gs.monthLinkCheck_(g.gs.settings_(), g.gs.nowKst_());
  assert.match(msgs.join('\n'), /다시 이었어요/);
  assert.match(mt.getRange(3, 6).getFormulas()[0][0], /'26.10'!\$C:\$H/);
  assert.deepEqual(plain(g.gs.monthLinkCheck_(g.gs.settings_(), g.gs.nowKst_())), []);
  // 11월부터 내년 공휴일이 앱에 없으면 밤 요약에 알려요(2027년은 앱에 들어 있어요)
  assert.doesNotMatch(g.gs.adminClosePreview('582941', 'today', false).text, /공휴일이 아직 앱에 없어요/);
  g.setKst('2027-11-02 09:00');
  assert.match(g.gs.adminClosePreview('582941', 'today', false).text, /내년\(2028년\) 공휴일이 아직 앱에 없어요/);
  g.gs.setSetting_('공휴일추가', '2028-01-01 신정, 2028-01-26 설날, 2028-01-27 설날, 2028-01-28 설날, 2028-03-01 삼일절');
  g.gs.MEMO_ = {};
  assert.doesNotMatch(g.gs.adminClosePreview('582941', 'today', false).text, /공휴일이 아직 앱에 없어요/);
});

test('사장님 화면 찾기: 시트 메뉴에 주소 보기, 예전 휴무표를 안 가져왔으면 [오늘] 맨 위에 알려요', () => {
  const g = v3();
  const html = g.gs.linksHtml_();
  assert.match(html, /사장님 화면[\s\S]*\/exec\?page=admin/);
  assert.match(html, /직원 화면[\s\S]*\/exec"/);
  assert.throws(() => g.gs.menuLinks(), /getUi/, '웹 화면에서는 못 불러요(시트 메뉴에서만)');
  g.setKst('2026-11-21 10:00');
  // 지난달(10월) 탭도 없고 가져오기도 안 했어요
  assert.equal(plain(g.gs.adminToday('582941')).noOld, true);
  assert.equal(plain(g.gs.adminToday(MGR)).noOld, false, '점장 화면에는 없어요');
  g.gs.ensureMonth_('2026-10');
  assert.equal(plain(g.gs.adminToday('582941')).noOld, false, '지난달 탭이 있으면 안 띄워요');
});

test('그달 중간 퇴사자: 11월 탭이 퇴사 뒤에 만들어져도 퇴사일이 11월이면 11월 명단·월별·근무표에 나오고, 빈 퇴사일은 인사 카드에서 고쳐요', () => {
  // 사장님이 [직원]을 미리 채울 때 그만둔 사람을 '퇴사'로 적어 두고(퇴사일 모름), 11/21에 setup
  const g = createGas({ now: Date.parse('2026-11-21T10:00:00+09:00') });
  const st = g.book.insertSheet('매장');
  st.getRange(1, 1, 3, 7).setNumberFormat('@');
  st.getRange(1, 1, 3, 7).setValues([
    ['매장', '출근', '퇴근', '위도', '경도', '반경(m)', '메모'],
    ['왕십리', '10:00', '20:00', '', '', '', ''],
    ['가산', '12:00', '21:00', '', '', '', ''],
  ]);
  const sf = g.book.insertSheet('직원');
  sf.getRange(1, 1, 4, 14).setValues([
    ['이름', '매장', 'PIN', '시급', '월', '화', '수', '목', '금', '토', '일', '재직', '등록폰', '새폰요청'],
    ['김민우', '왕십리', '4321', 12000, '', '', '', '', '', '', '', '', '', ''],
    ['한중간', '왕십리', '2468', 10320, '', '', '', '', '', '', '', '퇴사', '', ''],
    ['이지은', '가산', '5678', 10320, '', '', '', '', '', '', '', '', '', ''],
  ]);
  g.gs.setup();
  g.gs.setSetting_('관리자PIN', '582941');
  const names = (ym) => { const sh = g.sheet(g.gs.monthName_(ym)); const out = []; if (!sh) return out; for (let r = 3; r <= sh.getLastRow(); r++) if (sh.rowDisplay(r)[2]) out.push(sh.rowDisplay(r)[2]); return out; };
  assert.deepEqual(names('2026-11'), ['김민우', '이지은'], '퇴사일을 모르면 어느 달인지 몰라서 안 넣어요');
  const hl = plain(g.gs.adminHrList('582941'));
  assert.equal(hl.list.find((x) => x.name === '한중간').end, '', '퇴사일이 비어 있어요(사장님 화면에 알려요)');
  // 인사 카드: 마지막 근무일 고치기(이미 퇴사한 사람)
  assert.throws(() => g.gs.adminRetire('582941', '한중간', ''), /날짜를 골라주세요/);
  assert.throws(() => g.gs.adminRetire('582941', '한중간', '2026-11-25'), /어제까지의 날짜/);
  const c = plain(g.gs.adminRetire('582941', '한중간', '2026-11-15'));
  assert.match(c.note, /마지막 근무일을 11\/15/);
  assert.deepEqual(names('2026-11'), ['김민우', '한중간', '이지은'], '11월 명단에 들어가요(매장 순서대로)');
  assert.ok(!names('2026-12').includes('한중간'), '12월에는 없어요');
  g.gs.GRID_ = {};
  assert.equal(g.gs.dayMark_('한중간', '2026-11-16'), '퇴사', '다음 날 칸에 퇴사');
  assert.throws(() => g.gs.adminRetire('582941', '한중간', '2026-11-15'), /이미 11\/15/);
  // 날짜를 다시 고치면 예전 '퇴사' 칸은 지우고 새 날짜 다음 날에 적어요
  g.gs.adminRetire('582941', '한중간', '2026-11-12');
  g.gs.GRID_ = {};
  assert.deepEqual([g.gs.dayMark_('한중간', '2026-11-13'), g.gs.dayMark_('한중간', '2026-11-16')], ['퇴사', '']);
  // 월별 합계·월차 현황·동료 근무표에도 11월에 나와요(동료 근무표에는 퇴사 다음 날부터 빈칸)
  assert.ok(plain(g.gs.adminMonth('582941', '2026-11')).staff.some((s) => s.name === '한중간'), '출퇴근 기록이 없어도 월별에 나와요');
  assert.ok(plain(g.gs.adminLeave('582941', '2026-11')).rows.some((r) => r.name === '한중간'));
  g.gs.setMark_('2026-11-05', '한중간', () => '휴무');
  const sd = plain(g.gs.getSchedule('김민우', '4321', '2026-11'));
  const mate = sd.others.find((o) => o.name === '한중간');
  assert.ok(mate, '같은 매장 동료 근무표에 나와요');
  assert.equal(mate.days[4], '쉼');
  assert.equal(mate.days[12], '', '퇴사 다음 날부터는 빈칸(퇴사 표시를 쉼으로 세지 않아요)');
  // [직원] 줄을 지운 퇴사자([인사]에만 퇴사일이 있음)도 휴무표를 다시 만들면 들어가고, 그 매장 점장도 봐요
  g.sheet('매장').getRange(2, 8).setValue('김민우');
  g.gs.adminSetPin('582941', '김민우', '135792');
  g.sheet('26.11').deleteRows(names('2026-11').indexOf('한중간') + 3, 1);
  sf.deleteRows(3, 1);
  g.gs.GRID_ = {}; g.gs.MEMO_ = {};
  g.gs.ensureMonth_('2026-11');
  assert.ok(names('2026-11').includes('한중간'), '[인사] 퇴사일로 다시 넣어요');
  const mgr = { name: '김민우', pin: '135792' };
  assert.ok(plain(g.gs.adminLeave(mgr, '2026-11')).rows.some((r) => r.name === '한중간'), '점장도 휴무표 줄의 매장으로 봐요');
});

test('예전 휴무표 가져오기: 앱 시작일 뒤에만 표시가 있는 그달 퇴사자도 이미 있는 탭에 넣고, 퇴사를 이어서 적었으면 첫 칸이 퇴사일', () => {
  const g = v3();
  g.setKst('2026-11-21 10:00');
  g.gs.setSetting_('앱시작일', '2026-11-10');
  g.gs.setup();
  const blank = () => Array(31).fill('');
  const rows = [['', '', '11월', '', '', '', '매장', '이름', '', '', '', '', '', ...Array.from({ length: 31 }, (_, i) => String(i + 1))]];
  const add = (store, name, marks) => { const d = blank(); Object.entries(marks).forEach(([k, v]) => { d[Number(k) - 1] = v; }); rows.push(['', '', '11월', '', '', '', store, name, '', '', '', '', '', ...d]); };
  add('왕십리', '김민우', { 3: '휴무' });
  add('왕십리', '가늦게', { 12: '휴무', 16: '퇴사', 17: '퇴사', 18: '퇴사' }); // 앱 시작일(11/10) 뒤에만 표시
  const ID = 'OLDFILE_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789xyz';
  g.addBook(ID, { 휴무표: rows });
  const URL = 'https://docs.google.com/spreadsheets/d/' + ID + '/edit';
  const plan = g.gs.oldLoad_(URL, '2026');
  assert.equal(plan.people['가늦게'].quitDay, '2026-11-16', '이어서 적은 퇴사 칸은 첫 칸');
  const v = plain(g.gs.adminImportPreview('582941', URL, '2026'));
  for (const m of v.months) if (!m.skip) g.gs.adminImportMonth('582941', URL, '2026', m.m);
  g.gs.adminImportFinish('582941', URL, '2026');
  assert.ok(monthRowOf(g, '2026-11', '가늦게'), '이미 있던 11월 탭에도 들어가요');
  g.gs.MEMO_ = {};
  assert.equal(g.gs.hrDates_()['가늦게'].end, '2026-11-16');
});

test('인사 정보 필수: 빠진 칸 이름만 알려주고 다 넣기 전에는 출근이 안 찍혀요(서버에서 막음). 퇴근은 출근 기록을 닫을 때만', () => {
  const g = v3({ hr: false });
  g.setKst('2026-11-16 09:55');
  const st = () => { g.gs.MEMO_ = {}; return plain(g.gs.hrStatus_(g.gs.findStaff_('김민우'))); };
  const set = (rec) => { g.gs.MEMO_ = {}; g.gs.hrWrite_(g.gs.hrFind_('김민우').row, rec); g.gs.MEMO_ = {}; };
  hrFill(g, ['김민우']);
  assert.deepEqual(st(), { state: 'ok', missing: [] });
  const keep = hrRow(g, '김민우');
  for (const [rec, label] of [[{ enc: '' }, '주민등록번호'], [{ phone: '0212345678' }, '휴대폰'], [{ addr: '' }, '주소'], [{ bank: '' }, '은행'],
    [{ account: '1234567' }, '계좌번호'], [{ emergency: '' }, '비상연락처'], [{ start: '11월 말' }, '입사일']]) {
    set(rec);
    assert.deepEqual(st().missing, [label], label);
    set({ enc: keep['주민번호(암호)'], phone: keep['휴대폰'], addr: keep['주소'], bank: keep['은행'], account: keep['계좌번호'], emergency: keep['비상연락처'], start: keep['입사일'] });
  }
  assert.deepEqual(st().missing, [], '휴대폰2·예금주는 비어도 돼요');
  // 막히면 기록이 안 생기고 폰도 안 묶여요
  set({ addr: '', emergency: '' });
  assert.throws(() => punch(g, '김민우', '0123', 'in'), /인사 정보를 먼저 다 넣어야 출근이 찍혀요\. 아직 안 넣은 것: 주소, 비상연락처\./);
  assert.equal(g.sheet('출퇴근기록').getLastRow(), 1, '기록 줄이 안 생겨요(머리글만)');
  g.gs.MEMO_ = {};
  assert.deepEqual(plain(g.gs.findStaff_('김민우').deviceIds || []), []);
  assert.throws(() => punch(g, '김민우', '0123', 'out'), /인사 정보를 먼저/, '출근 기록 없이 퇴근만 찍어서 결근?을 피하지 못해요');
  // 점장은 대신 출근을 못 찍어 주고, 사장님은 찍어 줄 수 있어요(급할 때). 그 뒤 본인 퇴근은 돼요
  assert.throws(() => g.gs.proxyPunch(MGR, '김민우', 'in', '폰 방전'), /인사 정보를 아직 다 안 넣어서 점장님이 대신 출근을 찍을 수 없어요\(아직: 주소, 비상연락처\)/);
  g.gs.proxyPunch('582941', '김민우', 'in', '폰 방전');
  g.setKst('2026-11-16 20:01');
  assert.equal(punch(g, '김민우', '0123', 'out').time, '20:01');
  // 다음 날: 주소·비상연락처를 사장님이 인사 카드에 넣으면 바로 찍혀요
  g.setKst('2026-11-17 09:58');
  assert.throws(() => punch(g, '김민우', '0123', 'in'), /주소, 비상연락처/);
  const card = plain(g.gs.adminHrGet('582941', '김민우')); // 인사 카드 화면은 칸을 모두 보내요
  g.gs.adminHrSave('582941', '김민우', { ...card, rrn: card.rrn, addr: '서울 성동구 왕십리로 1', emergency: '010-9999-8888 어머니' });
  assert.equal(punch(g, '김민우', '0123', 'in').time, '09:58');
  // 출근한 뒤 칸을 지워도 그날 퇴근은 돼요(자정 넘긴 퇴근도)
  set({ emergency: '' });
  g.setKst('2026-11-18 01:30');
  assert.equal(punch(g, '김민우', '0123', 'out').prevDay, '2026-11-17');
  g.setKst('2026-11-18 09:58');
  assert.throws(() => punch(g, '김민우', '0123', 'in'), /아직 안 넣은 것: 비상연락처\./);
  // 사장님 화면에 같은 기준으로 보여요
  const hl = plain(g.gs.adminHrList('582941')).list.find((x) => x.name === '김민우');
  assert.deepEqual([hl.filled, hl.missing], [false, ['비상연락처']]);
  assert.equal(plain(g.gs.adminToday('582941')).list.find((x) => x.name === '김민우').hrOk, false);
  // 출근이 몰려 곤란할 때: [설정] 인사정보필수 = 안함 → 안내만(막지 않아요)
  g.gs.setSetting_('인사정보필수', '안함');
  g.gs.MEMO_ = {};
  assert.equal(punch(g, '김민우', '0123', 'in').time, '09:58');
  assert.equal(plain(g.gs.getHome('김민우', '0123')).hr, true, '안내는 그대로');
  // [인사] 머리글을 지워도 그 칸 때문에 모두가 막히지는 않아요
  g.gs.setSetting_('인사정보필수', '필수');
  const hs = g.sheet('인사');
  hs.getRange(1, colOf(hs, '비상연락처')).setValue('');
  assert.deepEqual(st(), { state: 'ok', missing: [] });
  assert.equal(g.gs.hrExempt_('테스트') && g.gs.hrExempt_('예시직원'), true, '테스트·예시 직원은 막지 않아요');
});

test('인사 정보 필수: 비밀번호가 없는 처음 온 직원은 인사 정보를 넣으면서 비밀번호를 정하고, 그 폰이 등록돼요', () => {
  const g = v3({ hr: false });
  tgOn(g);
  g.setKst('2026-11-16 09:30');
  hrFill(g, ['김민우']);
  punch(g, '김민우', '0123', 'in'); // 김민우 폰 등록
  g.sheet('직원').getRange(3, 3).setValue(''); // 이지은: 비밀번호 없음(처음 온 직원)
  g.gs.MEMO_ = {};
  const home = plain(g.gs.getHome('이지은', ''));
  assert.deepEqual([home.first, home.hr, home.hrBlock], [true, true, true]);
  assert.deepEqual(home.hrMissing, ['주민등록번호', '휴대폰', '주소', '은행', '계좌번호', '비상연락처', '입사일']);
  // 출근을 먼저 눌러도 막히고, 비밀번호·폰이 저장되지 않아요(이름을 잘못 눌러도 그 이름이 묶이지 않게)
  assert.throws(() => punch(g, '이지은', '2468', 'in', NEAR, 'cdcdcdcdcdcdcdcd'), /인사 정보를 먼저 다 넣어야/);
  g.gs.MEMO_ = {};
  assert.deepEqual([g.gs.findStaff_('이지은').pin, plain(g.gs.findStaff_('이지은').deviceIds || [])], ['', []]);
  const f = { rrn: '950505-2468135', phone: '010-5555-6666', addr: '서울 금천구', bank: '우리', account: '1002-123-456789', emergency: '010-9999-8888 어머니',
    start: '2025-05-01', agree: true, agreeLoc: true, device: PHONE.이지은, label: 'iPhone 사파리' };
  assert.throws(() => g.gs.hrSave('이지은', '1234', f), /너무 쉬운 비밀번호/);
  assert.throws(() => g.gs.hrSave('이지은', '2468', { ...f, device: '' }), /폰 확인이 안 돼요/);
  assert.throws(() => g.gs.hrSave('이지은', '2468', { ...f, device: PHONE.김민우 }), /김민우 님 폰으로 등록돼 있어요/);
  assert.ok(suspects(g).some((r) => r[1] === '이지은' && /다른 직원 폰/.test(r[2])), '[의심기록]에 남아요');
  assert.throws(() => g.gs.hrSave('이지은', '2468', { ...f, emergency: '' }), /비상연락처/);
  assert.throws(() => g.gs.hrSave('이지은', '2468', { ...f, start: '' }), /입사일/);
  assert.throws(() => g.gs.hrSave('이지은', '2468', { ...f, start: '2027-03-01' }), /입사일을 확인/);
  g.gs.MEMO_ = {};
  assert.equal(g.gs.findStaff_('이지은').pin, '', '막히면 아무것도 저장 안 해요');
  assert.equal(plain(g.gs.hrSave('이지은', '2468', f)).first, true);
  g.gs.MEMO_ = {};
  const p = g.gs.findStaff_('이지은');
  assert.deepEqual([p.pin, plain(p.deviceIds), !!p.agreed], ['2468', [PHONE.이지은], true]);
  assert.match(hrRow(g, '이지은')['등록'], /본인 입력\(처음 · 비밀번호 정함\)/);
  const note = sentTo(g, 555).find((t) => /처음 인사 정보 입력/.test(t));
  assert.match(note, /이지은 \(가산\) 님이 앱에서 처음 비밀번호를 정하고 인사 정보를 넣었어요/);
  assert.ok(!/1002-123-456789|950505|5555-6666/.test(note), '알림에는 끝자리만');
  // 이제 출근(동의는 이미 했어요). 다른 폰·다른 번호로는 그 이름을 못 써요
  g.setKst('2026-11-16 12:00');
  assert.equal(g.gs.punch({ name: '이지은', pin: '2468', type: 'in', device: PHONE.이지은, label: 'x' }).time, '12:00');
  assert.throws(() => g.gs.hrSave('이지은', '1357', { ...f, device: 'zzzzzzzzzzzzzzzz' }), /비밀번호가 틀렸어요/);
  // 폰 확인을 안 쓰는 가게: 폰 없이도 처음 정할 수 있고 폰은 안 묶어요
  g.gs.setSetting_('폰확인', '안함');
  g.sheet('직원').getRange(6, 3).setValue(''); // 최유나: 비밀번호 없음
  g.gs.MEMO_ = {};
  g.gs.hrSave('최유나', '9753', { ...f, rrn: '880808-2345678', device: '' });
  g.gs.MEMO_ = {};
  assert.deepEqual([g.gs.findStaff_('최유나').pin, plain(g.gs.findStaff_('최유나').deviceIds || [])], ['9753', []]);
});

test('인사 정보 필수: 통장을 나중에 넣기로 한 신입은 승인돼도 계좌를 넣기 전에는 출근이 안 찍혀요', () => {
  const g = v3({ hr: false });
  g.setKst('2026-11-16 14:00');
  assert.throws(() => g.gs.joinSubmit(joinForm({ emergency: '' })), /비상연락처/);
  g.gs.joinSubmit(joinForm({ later: true, bank: '', account: '' }));
  g.gs.adminJoin('582941', '한신입', true);
  assert.throws(() => g.gs.punch({ name: '한신입', pin: '4826', type: 'in', ...NEAR, device: NEWPHONE, label: 'x' }), /아직 안 넣은 것: 은행, 계좌번호\./);
  g.gs.hrSave('한신입', '4826', { rrn: '', phone: '010-1234-5678', addr: '서울 성동구 왕십리로 1', bank: '국민', account: '123456-78-901234', emergency: '010-9999-8888 어머니', agree: true, device: NEWPHONE });
  assert.throws(() => g.gs.punch({ name: '한신입', pin: '4826', type: 'in', ...NEAR, device: NEWPHONE, label: 'x' }), /이미 14:00에 출근/); // 계좌를 넣으니 아까 막힌 출근이 처음 누른 시각(14:00)으로 저절로 찍혔어요
});

test('검토 고침(인사 정보 필수): 사장님이 넣어 둔 주민번호가 있으면 같은 번호여야 이름을 차지하고, 새 폰에서 열면 승인 요청이 가고, 못 읽는 입사일은 직원이 고쳐요', () => {
  const g = v3({ hr: false });
  tgOn(g);
  g.setKst('2026-11-16 09:30');
  // 사장님이 이지은 인사 정보를 미리 넣어 둠(주민번호 포함), 비밀번호는 없음
  hrFill(g, ['이지은'], { rrn: '950505-2******', enc: g.gs.rrnEncrypt_('950505-2468135') });
  g.sheet('직원').getRange(3, 3).setValue('');
  g.gs.MEMO_ = {};
  const f = { rrn: '900101-1234567', phone: '010-5555-6666', addr: '서울', bank: '우리', account: '1002-123-456789', emergency: '010-9999-8888 어머니', start: '2025-05-01', agree: true, device: PHONE.이지은, label: 'x' };
  assert.throws(() => g.gs.hrSave('이지은', '2468', f), /주민등록번호가 사장님이 넣어 둔 것과 달라요/);
  assert.throws(() => g.gs.hrSave('이지은', '2468', { ...f, rrn: '' }), /주민등록번호가 사장님이 넣어 둔 것과 달라요/, '비워 두고는 차지 못해요');
  g.gs.MEMO_ = {};
  assert.equal(g.gs.findStaff_('이지은').pin, '');
  assert.equal(plain(g.gs.hrSave('이지은', '2468', { ...f, rrn: '950505-2468135' })).first, true);
  assert.ok(sentTo(g, 555).some((t) => /처음 인사 정보 입력/.test(t)));
  // 새 폰·새 브라우저에서 인사 정보를 열면: 새 폰 승인 요청이 가요(출근 버튼이 막혀도 막다른 길이 안 되게)
  g.gs.MEMO_ = {};
  assert.throws(() => g.gs.hrGet('이지은', '2468', 'n1n1n1n1n1n1n1n1', 'Chrome'), /이 폰을 쓰려면 사장님 승인이 필요해서 요청을 보냈어요/);
  g.gs.MEMO_ = {};
  assert.match(g.gs.findStaff_('이지은').request, /n1n1n1n1n1n1n1n1 Chrome/);
  hrFill(g, ['김민우']);
  punch(g, '김민우', '0123', 'in'); // 김민우 폰 등록
  assert.throws(() => g.gs.hrGet('이지은', '2468', PHONE.김민우, 'x'), /등록된 폰\)에서만 볼 수 있어요\.$/, '동료 폰이면 요청 없이 막아요');
  // 못 읽는 입사일: 내 정보에서 빈칸으로 와서 직원이 넣을 수 있어요
  g.gs.hrWrite_(g.gs.hrFind_('이지은').row, { start: '2023.3' });
  g.gs.MEMO_ = {};
  assert.equal(g.gs.hrGet('이지은', '2468', PHONE.이지은).start, '');
  g.gs.hrSave('이지은', '2468', { ...f, rrn: '', start: '2023-03-02' });
  g.gs.MEMO_ = {};
  assert.equal(hrRow(g, '이지은')['입사일'], '2023-03-02');
  // 인사 정보가 빠진 직원은 출근 정정도 못 보내요(퇴근 정정은 돼요)
  g.gs.hrWrite_(g.gs.hrFind_('이지은').row, { emergency: '' });
  g.gs.MEMO_ = {};
  assert.throws(() => req(g, '이지은', '2468', 'fix', { date: '2026-11-15', which: 'in', time: '12:00', reason: '깜빡', to: 'admin' }), /인사 정보를 먼저 다 넣어야/);
  // [인사] '이름' 머리글을 바꿔도 모두가 막히지 않아요. [설정] 안함이면 사장님·점장 화면도 대신 출근을 막지 않아요
  const hs = g.sheet('인사');
  assert.equal(plain(g.gs.adminToday(MGR)).list.find((x) => x.name === '이지은'), undefined, '점장은 자기 매장만');
  g.gs.setSetting_('인사정보필수', '안함');
  g.gs.MEMO_ = {};
  assert.equal(plain(g.gs.adminToday('582941')).list.find((x) => x.name === '이지은').hrOk, true);
  g.gs.setSetting_('인사정보필수', '필수');
  hs.getRange(1, colOf(hs, '이름')).setValue('성명');
  g.gs.MEMO_ = {};
  assert.equal(plain(g.gs.hrStatus_(g.gs.findStaff_('이지은'))).state, 'ok');
});

test('검토 고침(퇴사자): 마지막 근무일 고치기는 같은 이름 근무자를 건드리지 않고, 없는 탭을 만들지 않고, 마감한 달은 막고, 그 사람 줄만 넣어요', () => {
  const g = v3();
  g.setKst('2026-10-05 10:00');
  g.gs.setup(); // 10월 탭
  g.setKst('2026-11-21 10:00');
  // 최유나: 10월 5일에 퇴사한 걸로 잘못 처리됨 → 실제로는 11월 15일까지 일했어요
  g.gs.adminRetire('582941', '최유나', '2026-10-05', '자진 퇴사');
  const names = (ym) => { const sh = g.sheet(g.gs.monthName_(ym)); const out = []; if (!sh) return out; for (let r = 3; r <= sh.getLastRow(); r++) if (sh.rowDisplay(r)[2]) out.push(sh.rowDisplay(r)[2]); return out; };
  assert.ok(!names('2026-11').includes('최유나'));
  const tabs = () => g.book.getSheets().map((s) => s.getName()).filter((n) => n.startsWith('휴무표')).sort().join(',');
  const before = tabs();
  const octOthers = names('2026-10').filter((n) => n !== '최유나').join(',');
  g.gs.adminRetire('582941', '최유나', '2026-11-15');
  assert.equal(tabs(), before, '탭을 새로 만들지 않아요');
  assert.ok(names('2026-11').includes('최유나'), '11월 명단에 들어가요');
  assert.equal(names('2026-10').filter((n) => n !== '최유나').join(','), octOthers, '다른 사람 줄은 넣지 않아요');
  g.gs.GRID_ = {};
  assert.equal(g.gs.dayMark_('최유나', '2026-10-06'), '', '예전 날짜 다음 날의 퇴사 칸은 지워요');
  g.gs.adminRetire('582941', '최유나', '2026-11-10'); // 11월끼리 다시 고치기도 돼요
  // 예전 날짜가 마감한 달이면(그달 '퇴사' 칸을 지워야 해서) 막아요
  g.gs.adminRetire('582941', '이지은', '2026-10-20', '자진 퇴사');
  g.gs.adminMonthClose('582941', '2026-10', true);
  g.gs.MEMO_ = {}; g.gs.GRID_ = {};
  assert.throws(() => g.gs.adminRetire('582941', '이지은', '2026-11-12'), /10월은 마감한 달이라/);
  // 근무 중인 같은 이름(새 사람)이 있는데 [인사]가 예전 퇴사 줄이면 막아요(근무 중인 사람을 퇴사시키지 않게)
  g.sheet('직원').getRange(8, 1, 1, 3).setValues([['최유나', '가산', '2222']]);
  g.gs.MEMO_ = {};
  assert.throws(() => g.gs.adminRetire('582941', '최유나', '2026-11-01'), /근무 중인 최유나 님과 같은 이름의 퇴사 기록이에요/);
});

test('검토 고침(퇴사자): [직원] 줄을 지운 그달 퇴사자도 점장 월별·동료 근무표에 나오고, 예전 휴무표의 퇴사 사이 휴무는 퇴사가 이어진 걸로 봐요', () => {
  const g = v3();
  g.setKst('2026-11-21 10:00');
  g.gs.adminRetire('582941', '박점장', '2026-11-12', '자진 퇴사'); // 왕십리
  g.sheet('매장').getRange(2, 8).setValue('김민우');
  g.gs.adminSetPin('582941', '김민우', '135792');
  g.sheet('직원').deleteRows(5, 1); // 박점장 줄 지움
  g.gs.MEMO_ = {}; g.gs.GRID_ = {};
  const mgr = { name: '김민우', pin: '135792' };
  const m = plain(g.gs.adminMonth(mgr, '2026-11'));
  const row = m.staff.find((x) => x.name === '박점장');
  assert.ok(row, '점장 월별에 나와요');
  assert.equal(plain(g.gs.adminMonth('582941', '2026-11')).staff.find((x) => x.name === '박점장').store, '왕십리', '사장님 월별에 매장이 보여요');
  const sd = plain(g.gs.getSchedule('김민우', '135792', '2026-11'));
  assert.ok(sd.others.some((o) => o.name === '박점장'), '동료 근무표에 나와요');
  // 예전 휴무표: 퇴사 칸 사이에 미리 적어 둔 휴무가 있어도 첫 퇴사 칸이 퇴사일
  const rows = [['', '', '9월', '', '', '', '매장', '이름', '', '', '', '', '', ...Array.from({ length: 31 }, (_, i) => String(i + 1))]];
  const d = Array(31).fill(''); d[15] = '퇴사'; d[16] = '휴무'; d[17] = '퇴사'; d[18] = '퇴사';
  rows.push(['', '', '9월', '', '', '', '왕십리', '나휴무', '', '', '', '', '', ...d]);
  const d2 = Array(31).fill(''); d2[2] = '휴무';
  rows.push(['', '', '9월', '', '', '', '왕십리', '김민우', '', '', '', '', '', ...d2]);
  const ID = 'OLDFILE_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789qrs';
  g.addBook(ID, { 휴무표: rows });
  assert.equal(g.gs.oldLoad_('https://docs.google.com/spreadsheets/d/' + ID + '/edit', '2026').people['나휴무'].quitDay, '2026-09-16');
});

/* ───── 설치 전날 고침: 잠금을 놓기 전에 시트에 다 쓰기 · 마감 뒤 쉬는 날 출근의 대체휴무 안내 ───── */

// 진짜 시트처럼: 쓴 것은 바로 안 들어가고, 그 실행이 다음에 읽거나 flush 하거나 끝날 때 한꺼번에 들어가요.
// 그래서 flush 없이 잠금을 놓으면, 기다리다 바로 들어온 다음 실행은 앞 실행이 적은 새 줄을 못 봐요.
//  run(fn): fn을 따로 도는 실행처럼 돌려요(쓴 것·읽어 둔 것이 서로 안 보여요) · frees: 잠금을 놓을 때마다 {wrote: 그때까지 쓴 탭들, left: 아직 시트에 안 들어간 탭들}
//  onFree(x): 잠금을 놓은 바로 뒤에 불러요 · close(): 되돌려요(finally에서 꼭)
function lateSheet(g) {
  let q = [], wrote = new Set();
  const t = { frees: [], onFree: null, flushes: 0 };
  const put = () => { const list = q; q = []; for (const x of list) x.go(); };
  const saved = {};
  for (const k of ['set', 'setFmt']) {
    const orig = saved[k] = Sheet.prototype[k];
    Sheet.prototype[k] = function (...a) { wrote.add(this.name); q.push({ tab: this.name, go: () => orig.apply(this, a) }); };
  }
  for (const k of ['get', 'fmt', 'getLastRow', 'getLastColumn', 'getMaxRows', 'getMaxColumns', 'insertRowsAfter', 'insertColumnsAfter', 'insertColumnsBefore', 'deleteRow', 'clear', 'rowDisplay']) {
    const orig = saved[k] = Sheet.prototype[k];
    Sheet.prototype[k] = function (...a) { put(); return orig.apply(this, a); };
  }
  const locks = g.gs.LockService, get0 = locks.getScriptLock;
  locks.getScriptLock = () => {
    const l = get0(), free = l.releaseLock;
    l.releaseLock = () => {
      const x = { wrote: [...wrote], left: [...new Set(q.map((w) => w.tab))] };
      free();
      t.frees.push(x);
      if (t.onFree) t.onFree(x);
    };
    return l;
  };
  g.onFlush = () => { t.flushes++; put(); };
  t.run = (fn) => {
    const keep = [q, wrote, g.gs.MEMO_, g.gs.GRID_];
    q = []; wrote = new Set(); g.gs.MEMO_ = {}; g.gs.GRID_ = {};
    try { return fn(); } finally { put(); [q, wrote, g.gs.MEMO_, g.gs.GRID_] = keep; }
  };
  // 앞 실행이 그 탭에 쓰고 잠금을 놓은 바로 그때, 줄 서 있던 다음 실행이 돌아요. → [앞 답, 뒤 답]
  t.both = (tab, first, second) => {
    let after;
    t.onFree = (x) => { if (after || !x.wrote.includes(tab)) return; after = [null]; after[0] = t.run(second); };
    try { const a = t.run(first); assert.ok(after, '다음 실행이 돌았어요'); return [plain(a), plain(after[0])]; } finally { t.onFree = null; }
  };
  t.close = () => { put(); Object.assign(Sheet.prototype, saved); locks.getScriptLock = get0; g.onFlush = null; };
  return t;
}

test('요청 보내기: 앞사람이 잠금을 놓자마자 기다리던 사람 요청이 들어와도 앞사람 줄을 덮어쓰지 않아요(줄을 다 쓴 뒤에 잠금을 놓아요)', () => {
  const g = v3();
  g.setKst('2026-11-16 09:00');
  const t = lateSheet(g);
  try {
    // 휴무 여러 날(3줄) → 바로 뒤에 다른 매장 직원의 휴무
    const [a, b] = t.both('요청',
      () => req(g, '김민우', '0123', 'off', { offType: '휴무', date: '2026-11-18', dateTo: '2026-11-20', reason: '여행' }),
      () => req(g, '이지은', '5678', 'off', { offType: '휴무', date: '2026-11-19', reason: '병원' }));
    assert.equal(a.made.length, 3);
    assert.deepEqual(reqRows(g).map((r) => [r[0], r[2], r[4]]), [
      [a.made[0], '김민우', '2026-11-18'], [a.made[1], '김민우', '2026-11-19'], [a.made[2], '김민우', '2026-11-20'], [b.made[0], '이지은', '2026-11-19'],
    ], '네 줄이 모두 남아요');
    // 병가 하루 → 바로 뒤에 대타. 대타를 보낸 잠금도 다 쓰고 놓아요
    const [c, d] = t.both('요청',
      () => req(g, '박점장', '246813', 'off', { offType: '병가', date: '2026-11-16', reason: '몸살' }),
      () => req(g, '최유나', '1357', 'swap', { date: '2026-11-17', reason: '집안일' }));
    assert.deepEqual(reqRows(g).slice(4).map((r) => [r[0], r[2], r[3]]), [[c.made[0], '박점장', '병가'], [d.made[0], '최유나', '대타']]);
    const mine = t.frees.filter((x) => x.wrote.includes('요청'));
    assert.equal(mine.length, 4);
    assert.deepEqual(mine.filter((x) => x.left.length), [], '잠금을 놓을 때 아직 안 들어간 줄이 없어요');
  } finally { t.close(); }
});

test('대타 수락: 두 사람이 거의 같이 눌러도 먼저 누른 한 사람만 맡아요(수락을 다 쓴 뒤에 잠금을 놓아요)', () => {
  const g = v3();
  g.setKst('2026-11-16 09:00');
  req(g, '김민우', '0123', 'swap', { date: '2026-11-18', reason: '집안일' });
  const id = reqRows(g)[0][0];
  const t = lateSheet(g);
  try {
    const take = (n, pin) => { try { g.gs.takeSwap(n, pin, id); return '맡음'; } catch (e) { return e.message; } };
    assert.deepEqual(t.both('요청', () => take('박점장', '246813'), () => take('이지은', '5678')),
      ['맡음', '이미 다른 사람이 수락했거나 끝난 요청이에요.']);
    assert.deepEqual(reqRows(g).map((r) => [r[7], r[8]]), [['수락', '박점장']], '먼저 누른 사람이 그대로 남아요');
    assert.deepEqual(t.frees.filter((x) => x.left.includes('요청')), [], '잠금을 놓을 때 아직 안 들어간 줄이 없어요');
  } finally { t.close(); }
});

test('입사 등록: 앞사람이 잠금을 놓자마자 기다리던 신입 등록이 들어와도 앞사람 줄을 덮어쓰지 않아요(두 사람 정보가 한 줄에 섞이지 않게)', () => {
  const g = v3();
  g.setKst('2026-11-16 14:00');
  const t = lateSheet(g);
  try {
    t.both('인사', () => g.gs.joinSubmit(joinForm()),
      () => g.gs.joinSubmit(joinForm({ name: '두신입', rrn: '960202-2234567', phone: '01022223333', store: '가산', device: '2222333344445555' })));
    g.gs.MEMO_ = {};
    assert.deepEqual(plain(g.gs.hrRows_().filter((h) => h.state === '승인 대기').map((h) => [h.name, h.store, h.rrn, h.phone])),
      [['한신입', '왕십리', '950101-1******', '010-1234-5678'], ['두신입', '가산', '960202-2******', '010-2222-3333']]);
    assert.deepEqual(t.frees.filter((x) => x.left.includes('인사')), [], '잠금을 놓을 때 아직 안 들어간 줄이 없어요');
  } finally { t.close(); }
});

test('출근·퇴근 찍기: 새 줄을 더했으면 다 쓴 뒤에 잠금을 놓아요(바로 뒤에 찍은 사람이 그 줄을 덮어쓰지 않게). 있던 줄에 적는 퇴근은 그대로예요', () => {
  const log = (g) => sheetRows(g.sheet('출퇴근기록')).slice(1).map((r) => [r[2], r[5], r[6]]);
  const cases = [
    ['평소 출근', '2026-01-01', '09:58', 'in', [['김민우', '09:58', ''], ['박점장', '09:58', '']]],
    ['앱 시작일 전(시험) 출근', '2026-12-01', '09:58', 'in', [['김민우', '09:58', ''], ['박점장', '09:58', '']]],
    ['출근 없이 퇴근만', '2026-01-01', '20:01', 'out', [['김민우', '', '20:01'], ['박점장', '', '20:01']]],
  ];
  for (const [what, start, time, type, want] of cases) {
    const g = v3();
    g.gs.setSetting_('앱시작일', start);
    g.setKst('2026-11-16 ' + time);
    const t = lateSheet(g);
    try {
      t.both('출퇴근기록', () => punch(g, '김민우', '0123', type), () => punch(g, '박점장', '246813', type));
      assert.deepEqual(log(g), want, what);
      assert.deepEqual(t.frees.filter((x) => x.left.includes('출퇴근기록')), [], what + ': 잠금을 놓을 때 아직 안 들어간 줄이 없어요');
      if (type === 'out') continue;
      // 있던 줄에 적는 퇴근은 그 줄 번호가 정해져 있어서 따로 flush 하지 않아요
      g.setKst('2026-11-16 20:03');
      t.flushes = 0;
      t.run(() => punch(g, '김민우', '0123', 'out'));
      assert.deepEqual([t.flushes, log(g)[0]], [0, ['김민우', '09:58', '20:03']], what);
    } finally { t.close(); }
  }
});

test('밤 마감이 지난 쉬는 날의 정정: 카드가 대체휴무는 저절로 안 쌓인다고 알려줘요(장부에는 저절로 안 적어요). 근무일·안 쌓는 가게·이미 쌓인 날·휴직 날에는 안 떠요', () => {
  const g = v3();
  const card = (who = '582941') => plain(g.gs.adminToday(who)).requests.at(-1);
  const sub = () => sheetRows(g.sheet('대체휴무')).slice(1).map((r) => r.slice(0, 4));
  const fix = (date, type, time) => req(g, '김민우', '0123', 'fix', { date, type, time, reason: '깜빡' });
  const NOTE = '쉬는 날 출근이에요. 승인해도 대체휴무는 저절로 안 쌓여요. 줄 거면 [대체휴무] 탭에 적립 줄을 적어 주세요';
  // 11/21(토)은 김민우가 쉬는 날. 나와서 일했는데 출근 찍기를 잊었고(쉬는 날이라 알림도 안 와요), 밤 마감이 지났어요
  g.setKst('2026-11-21 23:31');
  g.gs.checkMissing();
  fix('2026-11-21', 'in', '10:00');
  assert.equal(card().note, NOTE, '그날 밤 마감이 끝난 뒤');
  g.setKst('2026-11-22 10:00');
  assert.equal(card().note, NOTE, '다음 날');
  assert.match(card(MGR).note, /대체휴무는 저절로 안 쌓여요\. 사장님께 말해 주세요$/, '점장은 [대체휴무] 탭을 못 열어요');
  g.gs.adminRequest('582941', reqRows(g).at(-1)[0], true);
  g.setKst('2026-11-22 23:31');
  g.gs.checkMissing();
  assert.deepEqual(sub(), [], '장부에는 저절로 안 적어요(다음 날 마감이 돌아도)');
  g.setKst('2026-11-23 10:00');
  // 안내대로 사장님이 적립 줄을 적으면 직원이 바로 쓸 수 있고, 그날 카드에는 더 안 떠요
  fix('2026-11-21', 'out', '20:00');
  assert.equal(card().note, NOTE);
  g.sheet('대체휴무').getRange(2, 1, 1, 4).setValues([['2026-11-21', '김민우', '적립', '1']]);
  assert.equal(card().note, undefined, '이미 쌓인 날');
  assert.equal(plain(g.gs.getSchedule('김민우', '0123', '2026-11')).sum.sub, 1);
  // 안 뜨는 때: 근무하는 날의 정정, 대체휴무를 안 쌓는 가게, 휴직 중인 날
  g.sheet('대체휴무').getRange(2, 1, 1, 4).setValues([['', '', '', '']]);
  assert.equal(card().note, NOTE);
  g.gs.setSetting_('대체휴무적립', '안함');
  assert.equal(card().note, undefined, '안 쌓는 가게');
  g.gs.setSetting_('대체휴무적립', '휴무날만');
  fix('2026-11-20', 'in', '10:00');
  assert.equal(card().note, undefined, '근무하는 날');
  for (const w of ['결근?', '무단', '결근', '휴무?']) {
    g.gs.setMark_('2026-11-20', '김민우', () => w);
    assert.equal(card().note, undefined, w + ': 안 나온 걸로 적힌 근무일이나 아직 안 정해진 휴무는 쉬는 날이 아니에요');
  }
  g.gs.adminAway('582941', '김민우', '2026-11-15', '2026-11-22', '병가');
  assert.deepEqual(plain(g.gs.adminToday('582941')).requests.map((q) => q.note), [undefined, undefined], '휴직 중인 날');
  runAt(g, '2026-11-23 10:10'); // 어제 끝난 휴직이 예약에서 지워져요
  assert.deepEqual(plain(g.gs.adminToday('582941')).requests.map((q) => q.note), [undefined, undefined], '이미 끝난 휴직의 날');
});

test('밤 마감이 지난 쉬는 날의 휴무 바꾸기: 그날 일했으면 카드가 거절하면 대체휴무가 저절로 안 쌓인다고 알려줘요(있던 안내 뒤에 붙여요)', () => {
  const g = v3();
  const card = (who = '582941') => plain(g.gs.adminToday(who)).requests.at(-1);
  const TAIL = '거절하면 11/21(토)에 일한 대체휴무는 저절로 안 쌓여요. ';
  g.setKst('2026-11-16 09:00');
  g.gs.setMark_('2026-11-23', '박점장', () => '휴무'); // 같은 매장에 그날 먼저 쉬는 사람
  req(g, '김민우', '0123', 'move', { dateFrom: '2026-11-21', date: '2026-11-23', reason: '모임', to: 'admin' });
  const OFFS = '그날 왕십리는 이미 박점장 님이 쉬어요 (하루 최대 1명을 넘어요)';
  assert.equal(card().note, OFFS, '아직 안 온 날');
  g.setKst('2026-11-21 10:00');
  punch(g, '김민우', '0123', 'in');
  g.setKst('2026-11-21 20:00');
  punch(g, '김민우', '0123', 'out');
  assert.equal(card().note, OFFS, '밤 마감 전에 거절하면 그날 마감이 쌓아 줘요');
  g.setKst('2026-11-21 23:31');
  g.gs.checkMissing();
  g.setKst('2026-11-22 10:00');
  assert.equal(card().note, OFFS + ' · ' + TAIL + '줄 거면 [대체휴무] 탭에 적립 줄을 적어 주세요');
  assert.equal(card(MGR).note, OFFS + ' · ' + TAIL + '사장님께 말해 주세요');
  g.gs.adminRequest('582941', reqRows(g).at(-1)[0], false);
  g.setKst('2026-11-22 23:31');
  g.gs.checkMissing();
  assert.equal(g.gs.subBalance_('김민우').left, 0, '장부에는 저절로 안 적어요');
  // 그날 안 나왔으면 쌓을 것이 없어요
  g.setKst('2026-11-23 09:00');
  req(g, '김민우', '0123', 'move', { dateFrom: '2026-11-28', date: '2026-11-30', reason: '모임', to: 'admin' });
  g.setKst('2026-11-29 10:00');
  assert.equal(card().note, undefined);
});

test('쉬는 날 출근 정정을 그날 밤 마감 전에 승인하면 예전대로 마감이 한 번만 쌓아요(카드 안내 없음)', () => {
  const g = v3();
  g.setKst('2026-11-21 21:00');
  req(g, '김민우', '0123', 'fix', { date: '2026-11-21', type: 'in', time: '10:00', reason: '깜빡' });
  req(g, '김민우', '0123', 'fix', { date: '2026-11-21', type: 'out', time: '20:00', reason: '깜빡' });
  const list = plain(g.gs.adminToday('582941')).requests;
  assert.deepEqual(list.map((q) => q.note), [undefined, undefined]);
  for (const q of list) g.gs.adminRequest('582941', q.id, true);
  for (const t of ['2026-11-21 23:31', '2026-11-21 23:41', '2026-11-22 00:05']) { g.setKst(t); g.gs.checkMissing(); }
  assert.deepEqual(sheetRows(g.sheet('대체휴무')).slice(1).map((r) => r.slice(0, 5)), [['2026-11-21', '김민우', '적립', '1', '휴무날 출근 10시간']]);
});

test('자정이 지났는데 어젯밤 마감이 아직 못 돌았으면(새벽 6시 전) 카드에 안 떠요: 그 마감이 쌓아 줘요. 마감을 한 번도 안 해 본 시트는 6시가 지나면 못 쌓으니 떠요', () => {
  const start = () => {
    const g = v3();
    g.setKst('2026-11-22 00:05'); // 밤 11시 30분부터 자동 실행이 못 돌았어요
    req(g, '김민우', '0123', 'fix', { date: '2026-11-21', type: 'in', time: '10:00', reason: '깜빡' });
    req(g, '김민우', '0123', 'fix', { date: '2026-11-21', type: 'out', time: '20:00', reason: '깜빡' });
    return { g, list: () => plain(g.gs.adminToday('582941')).requests, sub: () => sheetRows(g.sheet('대체휴무')).slice(1).map((r) => r.slice(0, 4)) };
  };
  const a = start();
  assert.deepEqual(a.list().map((q) => q.note), [undefined, undefined]);
  for (const q of a.list()) a.g.gs.adminRequest('582941', q.id, true);
  a.g.setKst('2026-11-22 00:11');
  a.g.gs.checkMissing();
  assert.deepEqual(a.sub(), [['2026-11-21', '김민우', '적립', '1']], '새벽 마감이 쌓아 줘요');
  const b = start();
  b.g.setKst('2026-11-22 06:00');
  for (const q of b.list()) assert.match(q.note, /^쉬는 날 출근이에요\. 승인해도 대체휴무는 저절로 안 쌓여요\. /);
  for (const q of b.list()) b.g.gs.adminRequest('582941', q.id, true);
  b.g.gs.checkMissing();
  assert.deepEqual(b.sub(), [], '앞서 마감한 밤이 없으면(처음 쓰는 시트) 지난 밤을 거슬러 하지 않아요');
});

test('밤 마감을 못 돌아서 다음 날 오후에 할 날이면 카드에 안 떠요(그 마감이 한 번 쌓아 줘요). 더는 못 하는 밤이면 떠요', () => {
  const start = (...closed) => {
    const g = v3();
    for (const d of closed) runAt(g, d + ' 23:35');
    // 11/21(토)은 김민우가 쉬는 날. 나와서 일했는데 못 찍었고, 그날 밤 마감이 못 돌았어요
    g.setKst('2026-11-22 09:50');
    for (const [type, time] of [['in', '10:00'], ['out', '20:00']]) req(g, '김민우', '0123', 'fix', { date: '2026-11-21', type, time, reason: '깜빡' });
    const list = () => plain(g.gs.adminToday('582941')).requests;
    return {
      g, list,
      told: (when) => { g.setKst(when); return list().map((q) => /대체휴무는 저절로 안 쌓여요/.test(q.note || '')); },
      approve: () => list().forEach((q) => g.gs.adminRequest('582941', q.id, true)),
      sub: () => sheetRows(g.sheet('대체휴무')).slice(1).map((r) => r.slice(0, 4)),
    };
  };
  const ONE = [['2026-11-21', '김민우', '적립', '1']];
  const a = start('2026-11-20');
  assert.deepEqual(a.told('2026-11-22 10:00'), [false, false], '오늘 오후 1시 뒤에 마감이 쌓아 줘요(적으라고 하면 두 번 쌓여요)');
  a.approve();
  for (const t of ['2026-11-22 13:05', '2026-11-22 13:15', '2026-11-22 23:35']) runAt(a.g, t);
  assert.deepEqual(a.sub(), ONE, '한 번만');
  // 자동 실행이 계속 멈춰 있어도 사흘 밤까지는 다시 켠 날(저녁 6시가 지났으면 다음 날) 오후에 해요. 그 뒤로는 못 해요
  const b = start('2026-11-20');
  assert.deepEqual(['2026-11-22 18:30', '2026-11-24 17:50', '2026-11-24 18:00', '2026-11-25 09:00'].map((t) => b.told(t)[0]), [false, false, true, true]);
  b.approve();
  for (const t of ['2026-11-25 13:05', '2026-11-25 23:35', '2026-11-26 13:05']) runAt(b.g, t);
  assert.deepEqual(b.sub(), [], '글대로 저절로 안 쌓여요');
  // 그 앞의 못 한 밤(19일)은 이제 못 해도, 20일 밤을 마감했으니 21일 밤은 내일 오후에 해요
  const c = start('2026-11-18', '2026-11-20');
  assert.deepEqual(c.told('2026-11-22 18:30'), [false, false]);
  c.approve();
  for (const t of ['2026-11-22 23:35', '2026-11-23 13:05']) runAt(c.g, t);
  assert.deepEqual(c.sub(), ONE);
});
