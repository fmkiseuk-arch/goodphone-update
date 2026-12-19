// 비밀번호 틀림 세기(guard_·guardAll_)를 스크립트 잠금 안에서: 동시에 여러 번 맞혀 봐도 5번(전체 상한)을 넘지 못해요.
// 이름·번호는 모두 지어낸 것이에요(inv-world의 김시험 PIN 0123, 관리자 비밀번호 ADMIN).
// 실행: node --test attendance/test/pin-guard-lock.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { ADMIN, TOKEN, world } = require('./inv-world');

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
