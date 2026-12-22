// 비밀번호 틀림 세기(guard_·guardAll_)를 스크립트 잠금 안에서: 동시에 여러 번 맞혀 봐도 5번(전체 상한)을 넘지 못해요.
// 이름·번호는 모두 지어낸 것이에요(inv-world의 김시험 PIN 0123, 관리자 비밀번호 ADMIN).
// 실행: node --test attendance/test/pin-guard-lock.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { ADMIN, TOKEN, plain, world } = require('./inv-world');

// 같은 순간에 온 요청 흉내: 캐시 칸 key를 읽을 때마다(처음 k번) 다른 요청 하나(attempt)가 끼어들어요.
// 스크립트 잠금을 누가 잡고 있으면 끼어든 요청은 잠금이 풀린 뒤에 돌아요(진짜 잠금처럼 기다려요). → 요청마다 'ok' 또는 오류 글
function race(g, key, k, attempt) {
  const cs = g.gs.CacheService, ls = g.gs.LockService, out = [], waiting = [];
  let left = k, held = false;
  const one = () => { try { attempt(); out.push('ok'); } catch (e) { out.push(e.message); } };
  g.gs.CacheService = {
    getScriptCache: () => {
      const c = cs.getScriptCache();
      return {
        get: (x) => {
          const v = c.get(x);
          if (x === key && left > 0) { left--; if (held) waiting.push(one); else one(); }
          return v;
        },
        put: (...a) => c.put(...a),
        remove: (x) => c.remove(x),
      };
    },
  };
  g.gs.LockService = {
    getScriptLock: () => ({
      tryLock() { if (held) return false; held = true; return true; },
      waitLock() { if (held) throw new Error('잠금 기다리기 시간 초과'); held = true; },
      releaseLock() { held = false; while (!held && waiting.length) waiting.shift()(); },
    }),
  };
  try { one(); } finally { g.gs.CacheService = cs; g.gs.LockService = ls; }
  return out;
}
const count = (out, re) => out.filter((m) => re.test(m)).length;

test('pin: parallel_wrong_guesses_capped_at_five — 동시에 10번 틀려도 5번만 세고 나머지는 잠겨요, 맞는 번호도 10분 동안 막혀요', () => {
  const g = world();
  const p = g.gs.person_('김시험');
  const out = race(g, 'fail:pin:김시험', 9, () => g.gs.checkPin_(p, '1111', false, ''));
  assert.equal(out.length, 10);
  assert.equal(count(out, /^비밀번호가 틀렸어요/), 5, out.join(' | '));
  assert.equal(count(out, /5번 틀려서 잠겼어요/), 5, out.join(' | '));
  assert.equal(g.cache.get('fail:pin:김시험'), '5');
  assert.throws(() => g.gs.checkPin_(p, '0123', false, ''), /잠겼어요/);
  // 의심기록은 센 틀림마다 한 줄(5번째는 잠김). 동시에 온 요청이라 적힌 차례는 상관없어요
  const rows = g.sheet('의심기록').getDataRange().getValues().filter((r) => r[1] === '김시험' && r[2] === '비밀번호 틀림');
  assert.deepEqual(rows.map((r) => r[3]).sort(), ['1번째', '2번째', '3번째', '4번째', '5번째, 10분 잠김']);
});

test('pin: parallel_admin_guesses_hit_global_cap — 여러 폰으로 동시에 31번 틀리면 전체 상한 30에서 막히고 사장님 알림은 한 번', () => {
  const g = world();
  g.gs.setSetting_('텔레그램토큰', TOKEN);
  g.gs.setSetting_('텔레그램채팅ID', '555');
  g.gs.MEMO_ = {};
  let i = 0;
  const out = race(g, 'fail:admin:all', 30, () => { i++; g.gs.auth_({ pin: '000002', dev: 'd' + String(i).padStart(15, '0') }); });
  assert.equal(out.length, 31);
  assert.equal(count(out, /^관리자 비밀번호가 틀렸어요/), 30, out.join(' | '));
  assert.equal(count(out, /틀린 기록이 많아서 잠깐 막혔어요/), 1);
  assert.equal(g.cache.get('fail:admin:all'), '30');
  assert.throws(() => g.gs.auth_({ pin: ADMIN, dev: 'e'.repeat(16) }), /틀린 기록이 많아서/);
  assert.equal(g.tg.sent.filter((m) => /사장님 화면 비밀번호가 여러 번 틀렸어요/.test(m.text)).length, 1);
});

test('pin: busy_lock_refuses_without_skipping_count — 잠금을 못 잡으면 맞든 틀리든 "다시 눌러 주세요"로 거절하고 세지 않아요', () => {
  const g = world();
  const p = g.gs.person_('김시험');
  g.setLockBusy(true);
  assert.throws(() => g.gs.checkPin_(p, '1111', false, ''), /잠깐 밀렸어요. 다시 한 번 눌러주세요/);
  assert.throws(() => g.gs.checkPin_(p, '0123', false, ''), /잠깐 밀렸어요. 다시 한 번 눌러주세요/);
  assert.throws(() => g.gs.auth_({ pin: ADMIN, dev: 'e'.repeat(16) }), /잠깐 밀렸어요. 다시 한 번 눌러주세요/);
  assert.equal(g.cache.get('fail:pin:김시험'), undefined);
  assert.equal(g.cache.get('fail:admin:all'), undefined);
  g.setLockBusy(false);
  assert.equal(g.gs.checkPin_(p, '0123', false, ''), undefined);
  assert.equal(g.lockHeld, false, '얻은 잠금은 풀어요');
});

// 앞사람 일이 길어서 5초(비밀번호 확인) 안에는 못 잡고 30초(기록 쓰기)면 잡히는 잠금 흉내. 5초를 기다리면 시계가 at으로 가요. → 되돌리는 함수
function slowLock(g, at) {
  const ls = g.gs.LockService;
  g.gs.LockService = {
    getScriptLock: () => {
      const real = ls.getScriptLock();
      return {
        tryLock(ms) { if (ms >= 30000) return real.tryLock(ms); g.setKst(at); return false; },
        waitLock: (ms) => real.waitLock(ms),
        releaseLock: () => real.releaseLock(),
      };
    },
  };
  return () => { g.gs.LockService = ls; };
}
// 김시험에게 폰을 등록해요. → 그 폰 번호
function ownPhone(g) {
  const mine = 'p'.repeat(16);
  g.gs.setStaffCell_(2, '등록폰', g.gs.devCell_(mine, 'Android 크롬', '12/01 등록'));
  g.gs.MEMO_ = {};
  return mine;
}
const logOf = (g, date, name) => g.sheet('출퇴근기록').getDataRange().getDisplayValues().filter((r) => r[0] === date && r.includes(name));

test('pin: own_phone_right_pin_passes_slow_lock — 등록된 내 폰 + 맞는 번호면 잠금이 5초 넘게 밀려도 지나가고, 출근은 처음 누른 시각으로 적혀요(가짜 지각 없음)', () => {
  const g = world();
  const mine = ownPhone(g);
  g.setKst('2026-12-04 10:00'); // 가게하나는 10:00 출근. 10시 0분이 끝날 무렵에 눌렀어요
  const back = slowLock(g, '2026-12-04 10:01');
  const r = plain(g.gs.punch({ name: '김시험', pin: '0123', type: 'in', device: mine, label: 'Android 크롬', agree: true }));
  back();
  assert.deepEqual([r.time, r.late], ['10:00', 0]);
  const rows = logOf(g, '2026-12-04', '김시험');
  assert.equal(rows.length, 1);
  assert.ok(rows[0].includes('10:00') && !rows[0].includes('10:01'), rows[0].join(','));
  assert.equal(g.cache.get('fail:pin:김시험:' + mine), undefined);
  assert.equal(g.lockHeld, false);
});

test('pin: slow_lock_still_refuses_others — 잠금이 밀렸을 때 틀린 번호 · 등록 안 된 폰 · 이미 틀린 기록이 있는 폰은 예전대로 거절해요(세지도, 적지도 않아요)', () => {
  const g = world();
  const mine = ownPhone(g), key = 'fail:pin:김시험:' + mine;
  g.setKst('2026-12-04 10:00');
  const press = (pin, device) => { g.gs.MEMO_ = {}; return () => g.gs.punch({ name: '김시험', pin, type: 'in', device, label: 'Android 크롬', agree: true }); };
  const BUSY = /지금 사람이 많아서 잠깐 밀렸어요\. 다시 한 번 눌러주세요\.$/;
  let back = slowLock(g, '2026-12-04 10:01');
  assert.throws(press('1111', mine), BUSY, '틀린 번호');
  assert.throws(press('0123', 'q'.repeat(16)), BUSY, '등록 안 된 폰');
  assert.throws(press('0123', ''), BUSY, '폰 번호 없음');
  assert.equal(g.cache.get(key), undefined, '못 잡은 잠금은 세지 않아요');
  back();
  assert.throws(press('1111', mine), /비밀번호가 틀렸어요/);
  back = slowLock(g, '2026-12-04 10:02');
  assert.throws(press('0123', mine), BUSY, '틀린 기록이 하나라도 있으면 줄을 서요');
  assert.equal(g.cache.get(key), '1');
  back();
  for (let i = 2; i <= 5; i++) assert.throws(press('1111', mine), /비밀번호가 틀렸어요/);
  back = slowLock(g, '2026-12-04 10:03');
  assert.throws(press('0123', mine), BUSY, '잠긴 폰은 잠금이 밀려도 못 지나가요');
  back();
  assert.throws(press('0123', mine), /5번 틀려서 잠겼어요/);
  assert.equal(g.cache.get(key), '5');
  // 밀린 것이 아니라 구글 잠금 자체가 고장 난 때는 틀린 기록이 없어도 예전대로 멈춰요
  g.cache.delete(key);
  const ls = g.gs.LockService;
  g.gs.LockService = { getScriptLock: () => ({ tryLock: (ms) => { if (ms < 30000) throw new Error('잠금 서비스 오류(시험)'); return true; }, releaseLock() {} }) };
  assert.throws(press('0123', mine), /잠금 서비스 오류\(시험\)/);
  g.gs.LockService = ls;
  assert.equal(logOf(g, '2026-12-04', '김시험').length, 0);
  assert.equal(g.lockHeld, false);
});

// 같은 순간에 시작한 요청들: 첫 요청이 잠금을 잡고 횟수(key)를 읽을 때 나머지가 모두 시작해요.
// 잠금 앞에서 끝나는 요청은 그때 끝나고, 잠금을 기다리는 요청은 풀린 뒤에 차례대로 돌아요. → 요청마다 'ok' 또는 오류 글
function burst(g, key, attempts) {
  const cs = g.gs.CacheService, ls = g.gs.LockService, out = [], queue = [], WAIT = '잠금 기다리는 중';
  let held = false, begun = false;
  const run = (i) => {
    try { attempts[i](); out[i] = 'ok'; } catch (e) { if (e.message === WAIT) queue.push(i); else out[i] = e.message; }
  };
  g.gs.CacheService = {
    getScriptCache: () => {
      const c = cs.getScriptCache();
      return {
        get: (x) => {
          const v = c.get(x);
          if (x === key && held && !begun) { begun = true; for (let i = 1; i < attempts.length; i++) run(i); }
          return v;
        },
        put: (...a) => c.put(...a),
        remove: (x) => c.remove(x),
      };
    },
  };
  g.gs.LockService = {
    getScriptLock: () => ({
      tryLock() { if (held) throw new Error(WAIT); held = true; return true; },
      waitLock() { if (held) throw new Error(WAIT); held = true; },
      releaseLock() { held = false; },
    }),
  };
  try { run(0); while (queue.length) run(queue.shift()); } finally { g.gs.CacheService = cs; g.gs.LockService = ls; }
  return out;
}

test('pin: own_phone_burst_capped_at_five — 등록된 폰 번호로 같은 순간에 10개를 맞혀 봐도 5번만 세고, 맞는 번호가 섞여 있어도 잠겨요', () => {
  const g = world();
  const mine = ownPhone(g), key = 'fail:pin:김시험:' + mine;
  const p = g.gs.person_('김시험');
  const guess = (pin) => () => g.gs.checkPin_(p, pin, false, mine);
  const out = burst(g, key, [...Array(9).fill(guess('1111')), guess('0123')]);
  assert.equal(count(out, /^비밀번호가 틀렸어요/), 5, out.join(' | '));
  assert.equal(count(out, /5번 틀려서 잠겼어요/), 5, out.join(' | '));
  assert.match(out[9], /잠겼어요/, '맞는 번호도 줄을 서서 앞 5번 뒤에 봐요');
  assert.equal(g.cache.get(key), '5');
  assert.throws(guess('0123'), /잠겼어요/, '10분 동안');
});

test('pin: wrong_then_right_resets — 틀린 횟수는 맞으면 0으로, 잠금은 매번 놓아요(지금 뜻 그대로)', () => {
  const g = world();
  const p = g.gs.person_('김시험');
  for (let n = 1; n <= 3; n++) assert.throws(() => g.gs.checkPin_(p, '1111', false, ''), n >= 3 ? /\(3\/5\)/ : /틀렸어요\. 모르면/);
  assert.equal(g.cache.get('fail:pin:김시험'), '3');
  assert.equal(g.lockHeld, false);
  g.gs.checkPin_(p, '0123', false, '');
  assert.equal(g.cache.get('fail:pin:김시험'), undefined);
  assert.equal(g.lockHeld, false);
});

// 스크립트 잠금을 잡고 놓는 것을 적어요. 잡은 채로 또 잡으면 'nested'(같은 실행에서 다시 잡고 놓으면 바깥 잠금까지 풀릴 수 있어요)
function lockLog(g) {
  const ls = g.gs.LockService, log = [];
  let held = false;
  g.gs.LockService = {
    getScriptLock: () => {
      const real = ls.getScriptLock();
      const take = (fn) => (ms) => { log.push(held ? 'nested' : 'lock'); const r = fn(ms); if (r !== false) held = true; return r; };
      return { tryLock: take(real.tryLock), waitLock: take(real.waitLock), releaseLock: () => { log.push('release'); held = false; real.releaseLock(); } };
    },
  };
  return log;
}

test('pin: callers_holding_lock_do_not_relock — 잠금을 잡은 채 비밀번호를 보는 곳(요청·대타·취소·처음 인사 정보)은 다시 잡거나 놓지 않고 세요', () => {
  const g = world();
  const log = lockLog(g);
  const dev = 'k'.repeat(16);
  assert.throws(() => g.gs.makeRequest({ name: '김시험', pin: '1111', kind: 'off', offType: '휴무', date: '2026-12-10', device: dev }), /비밀번호가 틀렸어요/);
  assert.throws(() => g.gs.takeSwap('김시험', '1111', 'x1', dev), /비밀번호가 틀렸어요/);
  assert.throws(() => g.gs.cancelRequest('김시험', '1111', 'x1', dev), /비밀번호가 틀렸어요/);
  assert.equal(g.cache.get('fail:pin:김시험'), '3', '잠금 안에서도 세요');
  // 비밀번호가 없는 이시험이 처음 인사 정보를 넣을 때, 사장님이 넣어 둔 주민번호와 다르면 hrfirst 칸으로 세요(지어낸 번호)
  g.gs.hrWrite_(g.gs.hrFind_('이시험').row, { rrn: g.gs.rrnMask_('9001011000001'), enc: g.gs.rrnEncrypt_('900101-1000001') });
  g.gs.MEMO_ = {};
  const f = { rrn: '900101-1000002', phone: '010-0000-0001', addr: '서울', bank: '은행', account: '000-000-0001', emergency: '010-0000-0002 가족', agree: true, device: dev, label: 'x' };
  assert.throws(() => g.gs.hrSave('이시험', '7395', f), /주민등록번호가 사장님이 넣어 둔 것과 달라요/);
  assert.equal(g.cache.get('fail:hrfirst:이시험'), '1');
  assert.deepEqual(log.filter((x) => x === 'nested'), [], log.join(','));
  assert.equal(g.lockHeld, false);
});

test('pin: staff_guesses_alert_owner_once — 등록 안 된 폰으로 여러 이름을 10분에 30번 틀리면 사장님께 한 번만 알려요. 맞는 번호는 막지 않아요', () => {
  const g = world();
  g.gs.setSetting_('텔레그램토큰', TOKEN);
  g.gs.setSetting_('텔레그램채팅ID', '555');
  // 지어낸 직원 8명을 더해서 비밀번호가 있는 이름 10개(김시험·박시험 + 가상직원1~8)
  const extra = Array.from({ length: 8 }, (_, i) => ['가상직원' + (i + 1), '가게하나', String(7031 + i * 11), 10320, '', '', '', '', '', '', '', '', '', '']);
  g.sheet('직원').getRange(7, 1, extra.length, 14).setValues(extra);
  g.gs.MEMO_ = {};
  const names = ['김시험', '박시험', ...extra.map((r) => r[0])];
  const alerts = () => g.tg.sent.filter((m) => String(m.chat_id) === '555' && /직원 비밀번호가 10분에 30번 넘게 틀렸어요/.test(m.text));
  for (let i = 0; i < 29; i++) assert.throws(() => g.gs.getToday(names[i % 10], '0000'), /비밀번호가 틀렸어요/);
  assert.equal(alerts().length, 0, '29번까지는 안 알려요');
  assert.throws(() => g.gs.getToday(names[9], '0000'), /비밀번호가 틀렸어요/);
  assert.equal(alerts().length, 1, '30번째에 한 번');
  assert.match(alerts()[0].text, /누가 맞혀 보는 중일 수 있어요/);
  for (let i = 0; i < 5; i++) assert.throws(() => g.gs.getToday(names[i], '0000'), /비밀번호가 틀렸어요/);
  assert.equal(alerts().length, 1, '더 틀려도 또 보내지 않아요');
  // 알림만 해요: 맞는 번호는 그대로 돼요(폰확인=안함이면 등록된 폰이 없어서, 막으면 한 사람이 모두의 출근을 막을 수 있어요)
  assert.equal(g.gs.getToday('가상직원8', '7108').masked, undefined);
  assert.equal(g.gs.getToday('김시험', '0123').masked, undefined);
});

test('pin: own_phone_misses_not_counted — 등록된 내 폰에서 틀린 것은 전체 알림 칸에 안 세요', () => {
  const g = world();
  const mine = 'p'.repeat(16);
  g.gs.setStaffCell_(2, '등록폰', g.gs.devCell_(mine, 'Android 크롬', '12/01 등록'));
  g.gs.MEMO_ = {};
  const p = g.gs.person_('김시험');
  assert.throws(() => g.gs.checkPin_(p, '1111', false, mine), /비밀번호가 틀렸어요/);
  assert.equal(g.cache.get('fail:staffpin:all'), undefined);
  assert.throws(() => g.gs.checkPin_(p, '1111', false, 'q'.repeat(16)), /비밀번호가 틀렸어요/);
  assert.equal(g.cache.get('fail:staffpin:all'), '1');
});

test('pin: change_pin_needs_own_phone — 폰확인을 하면 비밀번호 바꾸기는 등록된 내 폰에서만 돼요(맞혀 본 비밀번호로 남의 폰에서 못 바꿔요)', () => {
  const g = world();
  const mine = 'p'.repeat(16), other = 'q'.repeat(16);
  g.gs.setStaffCell_(2, '등록폰', g.gs.devCell_(mine, 'Android 크롬', '12/01 등록'));
  g.gs.MEMO_ = {};
  const pinCell = () => g.sheet('직원').rowDisplay(2)[2];
  assert.throws(() => g.gs.changePin('김시험', '0123', '4826', other), /등록된 내 폰에서만/);
  assert.throws(() => g.gs.changePin('김시험', '0123', '4826'), /등록된 내 폰에서만/);
  assert.equal(pinCell(), '0123');
  g.gs.MEMO_ = {};
  assert.deepEqual(plain(g.gs.changePin('김시험', '0123', '4826', mine)), { ok: true });
  assert.equal(pinCell(), '4826');
  // 폰확인=안함이면 폰을 안 봐요. 등록된 폰이 없는 사람도 그대로예요
  g.gs.setSetting_('폰확인', '안함');
  g.gs.MEMO_ = {};
  g.gs.changePin('김시험', '4826', '5937', other);
  assert.equal(pinCell(), '5937');
});

test('pin: change_pin_on_store_pc — 매장 PC에서 바꾸려 하면 PC에서는 못 바꾼다고 알려요(PC로 출근을 찍으라고 하지 않아요)', () => {
  const g = world();
  const mine = 'p'.repeat(16), pc = 'c'.repeat(16);
  g.gs.setStaffCell_(2, '등록폰', g.gs.devCell_(mine, 'Android 크롬', '12/01 등록'));
  g.gs.MEMO_ = {};
  const cell = (h) => g.sheet('직원').rowDisplay(2)[g.gs.staffCols_()[h]];
  for (const label of ['Windows 크롬', 'Mac 사파리']) {
    let msg = '';
    try { g.gs.changePin('김시험', '0123', '4826', pc, label); } catch (e) { msg = e.message; }
    assert.match(msg, /매장 PC에서는 비밀번호를 바꿀 수 없어요/, label);
    assert.match(msg, /PC로 출근을 찍지 마세요/, label);
    assert.doesNotMatch(msg, /출근을 한 번 찍은 뒤/, label);
  }
  assert.equal(cell('PIN'), '0123', '비밀번호는 그대로');
  assert.equal(cell('새폰요청'), '', '새 폰 승인 요청도 안 생겨요');
  // 폰에서는 지금 안내 그대로(이 폰으로 출근을 찍어 승인받은 뒤)
  g.gs.MEMO_ = {};
  assert.throws(() => g.gs.changePin('김시험', '0123', '4826', 'q'.repeat(16), 'Android 카톡'), /이 폰으로 출근을 한 번 찍은 뒤/);
  assert.equal(cell('PIN'), '0123');
});
