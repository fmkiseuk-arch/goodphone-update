// 재고 서버 입구(doPost): 재고 서버(가게 PC)만 부르는 출퇴근 입구의 봉투·키 확인과 기능들
// 기준: docs/superpowers/specs/2026-12-04-inventory-stage1-contracts.md 3장
// 실행: node --test attendance/test/f9-inventory-door.test.js (한 묶음만: --test-name-pattern='^(봉투|hello):')
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { KEY, GENKEY, SERVER, OTHER, EPOCH, EPOCH2, ADMIN, TOKEN, T0, plain, quiet, hrFill, world, envelope, post, raw } = require('./inv-world');
// [출퇴근기록]에 글자 서식('@')으로 한 줄
function logRow(g, date, name, tIn, tOut, place, store) {
  const sh = g.sheet('출퇴근기록');
  const r = sh.getLastRow() + 1;
  if (r > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 100);
  const dow = '일월화수목금토'[new Date(date + 'T00:00:00Z').getUTCDay()];
  const row = [date, dow, name, '', '', tIn || '', tOut || '', '', '', '', '', '', '', '', place || '', store || ''];
  sh.getRange(r, 1, 1, row.length).setNumberFormat('@').setValues([row]);
  g.gs.MEMO_ = {};
}
// → [[일시, 이름, 구분, 내용], …]
function suspects(g) {
  const sh = g.sheet('의심기록');
  const out = [];
  for (let r = 2; r <= sh.getLastRow(); r++) out.push(sh.rowDisplay(r).slice(0, 4));
  return out;
}
// 사장님 텔레그램(채팅 555) 연결
function tgOn(g) {
  g.gs.setSetting_('텔레그램토큰', TOKEN);
  g.gs.setSetting_('텔레그램채팅ID', '555');
  g.gs.setSetting_('텔레그램봇', 'goodphone_test_bot');
  g.gs.MEMO_ = {};
}
// → 사장님 채팅으로 간 글들(notify_가 만든 전체 글)
function tgTexts(g) { return g.tg.sent.filter((m) => String(m.chat_id) === '555').map((m) => m.text); }
// → 입구가 보낸 글의 본문 줄만
function invTexts(g) { return tgTexts(g).map((t) => t.split('\n')[2]).filter((t) => /\(코드: [a-z_]+\)$/.test(t)); }
// → 답 객체. post와 같은 봉투에 칸 pad:'x…'를 더해 본문 글자 수를 정확히 len으로 맞춰요
function postLen(g, op, extra, len) {
  const b = envelope(op, { ...extra, pad: '' });
  const base = JSON.stringify(b).length;
  if (len < base) throw new Error('봉투만 ' + base + '글자예요');
  b.pad = 'x'.repeat(len - base);
  const text = JSON.stringify(b);
  assert.equal(text.length, len);
  return raw(g, text);
}
// → fn을 돌린 동안 늘어난 g.calls {book, propRead, propWrite, lock, drive, fetch, driveInLock, fetchInLock, lockWait}
function used(g, fn) {
  const before = { ...g.calls };
  fn();
  return Object.fromEntries(Object.keys(before).map((k) => [k, g.calls[k] - before[k]]));
}
// g.gs.console을 모으는 가짜로 바꿔요 → 모은 글(한 번 부를 때마다 한 줄)
function logs(g) {
  const lines = [];
  const text = (x) => (typeof x === 'string' ? x : [x && x.stack, JSON.stringify(x)].join(' '));
  const keep = (...a) => { lines.push(a.map(text).join(' ')); };
  g.gs.console = { log: keep, info: keep, warn: keep, error: keep };
  return lines;
}

/* ───── 봉투: 본문 → 키 → 칸 모양 → 기능 → 지금 재고 서버인지 ───── */

test('봉투: 본문이 없거나 JSON이 아니면 bad_request', () => {
  const g = world();
  const BAD = { ok: false, code: 'bad_request', msg: '요청 모양이 틀려요.', now: T0 };
  const u = used(g, () => {
    for (const body of [undefined, 'x{', 'null', '[]', '5', '"x"']) assert.deepEqual(raw(g, body), BAD, String(body));
    assert.deepEqual(JSON.parse(g.gs.doPost().getContent()), BAD, '이벤트 없이 불러도');
  });
  assert.equal(u.book, 0);
  const out = g.gs.doPost({ postData: { contents: 'x{' } });
  assert.equal(out.mime, 'JSON');
  assert.equal(typeof JSON.parse(out.getContent()).now, 'number');
});

test('봉투: 전체 크기 상한은 JSON으로 읽히는 본문으로 재요', () => {
  const g = world();
  let r;
  let u = used(g, () => { r = postLen(g, 'hello', {}, 5657945); });
  assert.equal(r.code, 'bad_request');
  assert.equal(u.propRead, 0, '①에서 멈춰요');
  u = used(g, () => { r = postLen(g, 'hello', {}, 5657944); });
  assert.equal(r.code, 'bad_request', 'hello의 기본 상한(⑤)');
  assert.equal(u.propRead, 1, '①을 지나 키를 봐요');
  assert.equal(postLen(g, 'hello', {}, 65536).ok, true);
  assert.equal(postLen(g, 'hello', {}, 65537).code, 'bad_request');
});

test('봉투: invSame_은 같을 때만 참이에요', () => {
  const { gs } = world();
  assert.equal(gs.invSame_('abc', 'abc'), true);
  assert.equal(gs.invSame_('', ''), true, '빈 글끼리도 참이라서 빈 invKey는 따로 걸러요');
  for (const [a, b] of [['abc', 'abd'], ['abc', 'abcd'], ['abcd', 'abc'], ['abc', ''], ['', 'abc'], [123, '123'], [null, 'abc'], [{}, 'abc']]) {
    assert.equal(gs.invSame_(a, b), false, JSON.stringify([a, b]));
  }
});

test('봉투: 틀린 키는 시트를 안 읽어요', () => {
  const g = world();
  const codes = [];
  const u = used(g, () => {
    codes.push(post(g, 'hello', {}, { key: KEY.slice(0, -1) + 'y' }).code);
    codes.push(post(g, 'hello', {}, { key: undefined }).code);
    codes.push(post(g, 'hello', {}, { key: 12345 }).code);
    g.props.delete('invKey');
    codes.push(post(g, 'hello').code);
  });
  assert.deepEqual(codes, ['bad_key', 'bad_key', 'bad_key', 'bad_key']);
  assert.deepEqual(u, { book: 0, propRead: 4, propWrite: 0, lock: 0, drive: 0, fetch: 0, driveInLock: 0, fetchInLock: 0, lockWait: 0 });
  assert.equal(g.cache.get('inv:bk'), '2026-12-04|4');
  assert.equal(g.cacheTtl.get('inv:bk'), 21600);
  g.props.set('invKey', KEY);
  for (const key of [KEY + 'x', KEY.slice(0, 42)]) {
    let r;
    assert.equal(used(g, () => { r = post(g, 'hello', {}, { key }); }).book, 0, key.length + '글자');
    assert.deepEqual(r, { ok: false, code: 'bad_key', msg: '연결 키가 달라요.', now: T0 });
  }
  g.props.set('invKey', '');
  assert.equal(post(g, 'hello', {}, { key: '' }).code, 'bad_key', '빈 invKey는 빈 키와도 맞지 않아요');
});

test('봉투: 틀린 키 횟수는 한국 날짜가 바뀌면 1부터 세요', () => {
  const g = world();
  g.setKst('2026-12-04 23:59');
  post(g, 'hello', {}, { key: 'nope' });
  post(g, 'hello', {}, { key: 'nope' });
  assert.equal(g.cache.get('inv:bk'), '2026-12-04|2');
  g.setKst('2026-12-05 00:00');
  post(g, 'hello', {}, { key: 'nope' });
  assert.equal(g.cache.get('inv:bk'), '2026-12-05|1');
  assert.deepEqual(plain(g.gs.invDay_(Date.parse('2026-12-04T14:59:00Z'))), { date: '2026-12-04', min: 1439 });
  assert.deepEqual(plain(g.gs.invDay_(Date.parse('2026-12-04T15:00:00Z'))), { date: '2026-12-05', min: 0 });
});

test('봉투: 맞는 키는 틀림이 아무리 많아도 안 막혀요', () => {
  const g = world();
  tgOn(g);
  const u = used(g, () => { for (let i = 0; i < 2000; i++) post(g, 'hello', {}, { key: 'wrong-' + i }); });
  assert.equal(post(g, 'hello').ok, true);
  assert.equal(u.propWrite, 0);
  assert.equal(suspects(g).length, 0);
  assert.equal(g.tg.sent.length, 0);
});

test('봉투: 칸 모양이 틀리면 bad_request, 모르는 기능은 unknown_op', () => {
  const g = world();
  const UPPER = 'A1B2C3D4-E5F6-4789-ABCD-0123456789EF'; // 소문자로 쓰면 맞는 UUID v4
  const V1 = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
  for (const over of [{ req: UPPER }, { req: V1 }, { req: undefined }, { server: SERVER.slice(1) }, { server: SERVER.toUpperCase() },
    { server: undefined }, { epoch: EPOCH.slice(1) }, { epoch: 5 }, { op: 5 }, { op: undefined }]) {
    assert.equal(post(g, 'hello', {}, over).code, 'bad_request', JSON.stringify(over));
  }
  for (const op of ['nope', 'toString', 'constructor', '__proto__']) {
    assert.deepEqual(post(g, op), { ok: false, code: 'unknown_op', msg: '모르는 기능이에요.', now: T0 }, op);
  }
  assert.equal(post(g, 'hello', {}, { key: 'nope', req: 'x' }).code, 'bad_key', '키를 먼저 봐요');
  assert.equal(post(g, 'nope', {}, { req: 'x' }).code, 'bad_request', '칸 모양을 기능보다 먼저 봐요');
  assert.equal(postLen(g, 'hello', {}, 65537).code, 'bad_request');
});

test('봉투: 지금 재고 서버가 아니면 not_active(아무도 안 정했을 때도)', () => {
  const g = world({ claim: false });
  const NOT = { ok: false, code: 'not_active', msg: '이 PC는 지금 재고 서버가 아니에요.', now: T0 };
  assert.deepEqual(post(g, 'hello', { public_url: 'https://inv.example.com' }), NOT);
  assert.equal(g.props.has('inv:seen'), false);
  assert.equal(g.props.has('inv:url'), false);
  const seen = JSON.stringify({ at: T0 - 3600000, epoch: EPOCH2 });
  g.props.set('inv:active', OTHER);
  g.props.set('inv:seen', seen);
  g.props.set('inv:url', 'https://inv-old.example.com');
  assert.deepEqual(post(g, 'hello', { public_url: 'https://inv.example.com' }), NOT);
  assert.equal(g.props.get('inv:seen'), seen);
  assert.equal(g.props.get('inv:url'), 'https://inv-old.example.com');
  g.props.set('inv:active', SERVER);
  assert.equal(post(g, 'hello', { public_url: 'https://inv.example.com' }).ok, true);
  assert.deepEqual(JSON.parse(g.props.get('inv:seen')), { at: T0, epoch: EPOCH });
  assert.equal(g.props.get('inv:url'), 'https://inv.example.com');
});

test('봉투: 잡지 못한 오류도 JSON internal로 답해요', () => {
  const g = world();
  const lines = logs(g);
  g.gs.INV_OPS_.hello.fn = function () { throw new Error('boom'); };
  const r = post(g, 'hello');
  assert.deepEqual(r, { ok: false, code: 'internal', msg: '출퇴근 쪽에서 오류가 났어요.', now: T0 });
  assert.equal(r.msg, g.gs.INV_MSG_.internal);
  // 오류 글은 앞 160자만 남겨요
  g.gs.INV_OPS_.hello.fn = function () { throw new Error('b'.repeat(300)); };
  assert.equal(post(g, 'hello').code, 'internal');
  // 기능을 알기 전의 오류(속성을 못 읽음)도 internal이고, 기능 이름 자리는 ?
  g.gs.PropertiesService = { getScriptProperties() { throw new Error('quota'); } };
  assert.equal(post(g, 'hello').code, 'internal');
  assert.deepEqual(lines, ['[inv] hello: boom', '[inv] hello: ' + 'b'.repeat(160), '[inv] ?: quota']);
});

test('봉투: 기록에 키·비밀번호·본문이 안 남아요', () => {
  const g = world();
  const lines = logs(g);
  raw(g, '{"key":"' + KEY + '","pin":"pin-13579"');
  post(g, 'hello', { pin: 'pin-13579' }, { key: KEY.slice(0, -1) + 'y' });
  assert.deepEqual(lines, [], '깨진 JSON·틀린 키는 아무것도 안 남겨요');
  g.gs.INV_OPS_.hello.fn = function () { throw new Error('boom'); };
  post(g, 'hello', { pin: 'pin-13579' });
  assert.deepEqual(lines, ['[inv] hello: boom']);
  const all = lines.join('\n');
  for (const s of [KEY, 'pin-13579', '"op"']) assert.equal(all.includes(s), false, s);
});

test('봉투: 기능은 요청 문맥 c를 받아요(같은 req가 남긴 표시는 c.seen)', () => {
  const g = world();
  const marks = [];
  let c0;
  g.gs.INV_OPS_.hello.fn = function (c) { c0 = c; marks.push(c.seen); g.gs.invMark_(c, 'done'); return { fine: 1 }; };
  const req = crypto.randomUUID();
  assert.deepEqual(post(g, 'hello', { name: '김시험' }, { req }), { ok: true, fine: 1, now: T0 });
  assert.deepEqual(plain({ op: c0.op, req: c0.req, server: c0.server, epoch: c0.epoch, name: c0.b.name, now: c0.now, day: c0.day,
    key: c0.all.invKey, active: c0.all['inv:active'], trashed: c0.trashed }),
  { op: 'hello', req, server: SERVER, epoch: EPOCH, name: '김시험', now: T0, day: '2026-12-04', key: KEY, active: SERVER, trashed: 0 });
  assert.equal(c0.sp.getProperty('invGenKey'), GENKEY, 'sp는 스크립트 속성');
  assert.equal(g.cache.get('inv:r:' + req), 'hello:done', '표시 앞에 남긴 기능 이름이 붙어요(다른 기능의 표시와 헷갈리지 않게)');
  assert.equal(g.cacheTtl.get('inv:r:' + req), 600);
  post(g, 'hello', {}, { req });
  post(g, 'hello', {}, { epoch: null });
  assert.deepEqual(marks, [null, 'hello:done', null]);
  assert.equal(c0.epoch, null, 'epoch이 없으면 null');
});

test('봉투: 기능이 낸 실패는 code·msg에 더한 칸을 붙여 답해요', () => {
  const g = world();
  assert.deepEqual(plain(g.gs.invErr_('bad_hash', { n: 1 }).inv), { code: 'bad_hash', extra: { n: 1 } });
  g.gs.INV_OPS_.hello.fn = function () { throw g.gs.invErr_('name_locked', { retry_after_s: 5 }); };
  assert.deepEqual(post(g, 'hello'), { ok: false, code: 'name_locked', msg: '비밀번호를 여러 번 틀려서 1시간 동안 막혔어요.', retry_after_s: 5, now: T0 });
  g.gs.INV_OPS_.hello.fn = function () { throw g.gs.invErr_('no_pin'); };
  assert.deepEqual(post(g, 'hello'), {
    ok: false, code: 'no_pin', msg: '아직 출퇴근 비밀번호가 없어요. 출퇴근 앱에서 먼저 정해 주세요(첫 출근을 찍을 때나 [시작하기]에서).', now: T0,
  });
});

/* ───── hello ───── */

test('hello: code_ver와 needs_redeploy(옛 버전 띠와 같은 판단)', () => {
  const g = world();
  g.props.delete('health:ver');
  assert.deepEqual(post(g, 'hello'), { ok: true, code_ver: 'dev', needs_redeploy: false, now: T0 });
  g.props.set('health:ver', 'new1,dev');
  assert.equal(post(g, 'hello').needs_redeploy, true);
  g.props.set('health:ver', 'dev,old');
  assert.equal(post(g, 'hello').needs_redeploy, false);
});

test('hello: 다녀간 때는 5분에 한 번만 적고, 판 번호가 바뀌면 바로 적어요', () => {
  const g = world();
  const seen = () => JSON.parse(g.props.get('inv:seen'));
  assert.equal(post(g, 'hello').ok, true);
  assert.deepEqual(seen(), { at: T0, epoch: EPOCH });
  const u = used(g, () => {
    for (let i = 1; i <= 9; i++) {
      g.setNow(T0 + i * 30000);
      assert.equal(post(g, 'hello').ok, true);
    }
    g.setNow(T0 + 299999);
    post(g, 'hello');
  });
  assert.equal(u.propWrite, 0);
  assert.equal(u.book, 0);
  assert.deepEqual(seen(), { at: T0, epoch: EPOCH });
  g.setNow(T0 + 300000);
  post(g, 'hello');
  assert.deepEqual(seen(), { at: T0 + 300000, epoch: EPOCH }, '5분 뒤');
  g.setNow(T0 + 301000);
  post(g, 'hello', {}, { epoch: EPOCH2 });
  assert.deepEqual(seen(), { at: T0 + 301000, epoch: EPOCH2 }, '판 번호가 바뀌면 바로');
  g.setNow(T0 + 302000);
  assert.equal(post(g, 'hello', {}, { epoch: null }).ok, true);
  assert.deepEqual(seen(), { at: T0 + 301000, epoch: EPOCH2 });
  g.setNow(T0 + 601000);
  assert.equal(post(g, 'hello', {}, { epoch: undefined }).ok, true);
  assert.deepEqual(seen(), { at: T0 + 601000, epoch: EPOCH2 }, 'epoch이 없으면 때만 고치고 판 번호는 그대로');
  // 깨진 값은 없는 것으로 보고 새로 적어요
  g.props.set('inv:seen', '{');
  assert.equal(post(g, 'hello').ok, true);
  assert.deepEqual(seen(), { at: T0 + 601000, epoch: EPOCH });
});

test('hello: 공개 주소는 https://inv…만 기억해요', () => {
  const g = world();
  assert.equal(post(g, 'hello').ok, true); // 다녀간 때를 먼저 적어 둬요(아래에서는 주소 쓰기만 세요)
  for (const url of ['https://inv.example.com', 'https://inv2-a.example.co.kr']) {
    assert.equal(post(g, 'hello', { public_url: url, server_version: '0.1.0' }).ok, true, url);
    assert.equal(g.props.get('inv:url'), url);
    let r;
    assert.equal(used(g, () => { r = post(g, 'hello', { public_url: url }); }).propWrite, 0, '같은 값이 또 오면 안 써요');
    assert.equal(r.ok, true);
  }
  const host = (n) => 'https://inv.' + 'a'.repeat(n - 16) + '.com'; // n글자
  for (const url of ['http://inv.example.com', 'https://inv.example.com:8443', 'https://inv.example.com/x', 'https://xinv.example.com',
    'https://1.2.3.4', 'https://inv', 'https://INV.example.com', host(201), '', ['https://inv.example.com'], 5]) {
    assert.equal(post(g, 'hello', { public_url: url }).code, 'bad_request', JSON.stringify(url));
    assert.equal(g.props.get('inv:url'), 'https://inv2-a.example.co.kr');
  }
  assert.equal(post(g, 'hello', { public_url: host(200) }).ok, true, '200글자까지');
  assert.equal(g.props.get('inv:url'), host(200));
  for (const extra of [{ public_url: null, server_version: null }, {}]) {
    assert.equal(post(g, 'hello', extra).ok, true, JSON.stringify(extra));
    assert.equal(g.props.get('inv:url'), host(200));
  }
});

/* ───── 세대 값·roster ───── */

// 식 그대로의 세대 값
const genOf = (name, pin, start) => crypto.createHmac('sha256', Buffer.from(GENKEY, 'base64'))
  .update('gp-gen-v1\n' + name + '\n' + pin + '\n' + start, 'utf8').digest('hex').slice(0, 32);
// 요청마다 새 실행처럼 기억을 비우고 roster를 불러요 → 답 객체
const roster = (g, over) => { g.gs.MEMO_ = {}; return post(g, 'roster', {}, over); };
const person = (r, name) => r.staff.find((s) => s.name === name);
const genNow = (g, name) => { const p = person(roster(g), name); return p ? p.gen : undefined; };
const addStaff = (g, rows) => {
  const sh = g.sheet('직원');
  let r = sh.getLastRow() + 1;
  for (const row of rows) { sh.getRange(r++, 1, 1, 14).setValues([row]); }
  g.gs.MEMO_ = {};
};
const srow = (name, store, pin, active = '') => [name, store, pin, 10320, '', '', '', '', '', '', '', active, '', ''];

test('세대 값: 식 그대로예요', () => {
  const g = world();
  const r = roster(g);
  assert.equal(r.ok, true);
  assert.equal(person(r, '김시험').gen, genOf('김시험', '0123', '2020-01-01'));
  assert.equal(person(r, '이시험').gen, genOf('이시험', '', '2020-01-01'), 'PIN이 없으면 PIN 자리가 빈 글');
  assert.match(person(r, '김시험').gen, /^[0-9a-f]{32}$/);
  // 입사일 칸을 다른 모양으로 적어도 같은 값
  g.gs.hrWrite_(g.gs.hrFind_('김시험').row, { start: '2020. 1. 1' });
  assert.equal(genNow(g, '김시험'), genOf('김시험', '0123', '2020-01-01'));
});

test('세대 값: 한글 이름이 다르면 값도 달라요', () => {
  const g = world();
  addStaff(g, [srow('시험가', '가게하나', '2468'), srow('시험관', '가게하나', '2468')]);
  quiet(g, () => g.gs.setup());
  g.gs.MEMO_ = {};
  for (const n of ['시험가', '시험관']) g.gs.hrWrite_(g.gs.hrFind_(n).row, { start: '2020-01-01' });
  const r = roster(g);
  assert.notEqual(person(r, '시험가').gen, person(r, '시험관').gen);
  assert.equal(person(r, '시험가').gen, genOf('시험가', '2468', '2020-01-01'));
  assert.equal(person(r, '시험관').gen, genOf('시험관', '2468', '2020-01-01'));
});

test('세대 값: [인사] 탭이나 줄이 없어도 계산돼요', () => {
  const g = world();
  assert.equal(genNow(g, '테스트'), genOf('테스트', '1357', ''));
  const orig = g.book.getSheetByName;
  g.book.getSheetByName = (n) => (n === '인사' ? null : orig(n));
  try {
    assert.equal(genNow(g, '김시험'), genOf('김시험', '0123', ''));
  } finally { g.book.getSheetByName = orig; }
});

test('세대 값: 바뀌는 때', () => {
  const g = world();
  const before = (n) => genNow(g, n);
  let a = before('김시험');
  g.gs.changePin('김시험', '0123', '4826');
  let b = before('김시험');
  assert.notEqual(a, b, 'changePin');
  g.gs.adminSetPin(ADMIN, '김시험', '7391');
  a = b; b = before('김시험');
  assert.notEqual(a, b, 'adminSetPin');
  // 처음 정하기
  a = before('이시험');
  g.gs.punch({ name: '이시험', pin: '2468', type: 'in', device: 'dddddddddddddddd', label: 'x', agree: true });
  b = before('이시험');
  assert.notEqual(a, b, '처음 정하기');
  assert.equal(b, genOf('이시험', '2468', '2020-01-01'));
  // [직원] PIN 칸을 손으로
  a = before('박시험');
  g.sheet('직원').getRange(3, 3).setValue('9517');
  b = before('박시험');
  assert.notEqual(a, b, '손으로 고침');
  assert.equal(b, genOf('박시험', '9517', '2020-01-01'));
  // 퇴사
  assert.ok(person(roster(g), '박시험'));
  g.gs.adminRetire(ADMIN, '박시험', '2026-12-03', '자진 퇴사');
  assert.equal(person(roster(g), '박시험'), undefined, 'adminRetire');
  // 마지막 근무일이 지나면 밤에 자동 퇴사
  const g2 = world();
  g2.gs.hrWrite_(g2.gs.hrFind_('박시험').row, { end: '2026-12-04' });
  assert.ok(person(roster(g2), '박시험'));
  g2.setKst('2026-12-05 05:10');
  quiet(g2, () => g2.gs.checkMissing());
  assert.equal(person(roster(g2), '박시험'), undefined, 'retireDue_');
  // 이름 바꾸기
  const g3 = world();
  const old = genNow(g3, '김시험');
  g3.gs.adminRename(ADMIN, '김시험', '김시험B');
  const r3 = roster(g3);
  assert.equal(person(r3, '김시험'), undefined);
  assert.ok(person(r3, '김시험B'));
  assert.notEqual(person(r3, '김시험B').gen, old);
  // 같은 이름 다시 넣기: 퇴사한 최시험 줄은 두고 새 재직 줄
  const g4 = world();
  g4.gs.hrWrite_(g4.gs.hrFind_('최시험').row, { end: '2026-06-01', state: '퇴사' });
  const oldChoi = genOf('최시험', '5678', '');
  assert.equal(person(roster(g4), '최시험'), undefined, '퇴사 줄만 있으면 명단에 없어요');
  addStaff(g4, [srow('최시험', '가게둘', '5678')]);
  const first = person(roster(g4), '최시험');
  assert.equal(first.dup, false, '퇴사한 같은 이름 줄은 겹침으로 세지 않아요');
  assert.equal(first.gen, oldChoi, '입사일 빈 글로 계산한 값');
  g4.gs.hrWrite_(0, { name: '최시험', store: '가게둘', state: '근무', start: '2026-12-01' });
  const now4 = person(roster(g4), '최시험');
  assert.equal(now4.dup, false);
  assert.equal(now4.gen, genOf('최시험', '5678', '2026-12-01'));
  assert.notEqual(now4.gen, oldChoi);
});

test('세대 값: 키가 없으면 잠금 안에서 한 번만 만들어요', () => {
  const g = world();
  g.props.delete('invGenKey');
  assert.equal(roster(g).ok, true);
  const k = g.props.get('invGenKey');
  assert.equal(Buffer.from(k, 'base64').length, 32);
  const g1 = person(roster(g), '김시험').gen;
  assert.equal(g.props.get('invGenKey'), k);
  assert.equal(person(roster(g), '김시험').gen, g1);
  // 잠금을 얻는 사이 다른 요청이 먼저 적어 두면 그 값을 써요
  const h = world();
  h.props.delete('invGenKey');
  const other = Buffer.alloc(32, 9).toString('base64');
  h.onLock = () => { if (!h.props.has('invGenKey')) h.props.set('invGenKey', other); };
  assert.equal(roster(h).ok, true);
  assert.equal(h.props.get('invGenKey'), other);
  assert.equal(person(roster(h), '김시험').gen, crypto.createHmac('sha256', Buffer.from(other, 'base64'))
    .update('gp-gen-v1\n김시험\n0123\n2020-01-01', 'utf8').digest('hex').slice(0, 32));
  // 잠금을 못 얻으면 internal, 키는 여전히 없어요
  const j = world();
  j.props.delete('invGenKey');
  j.setLockBusy(true);
  const lines = logs(j);
  assert.equal(roster(j).code, 'internal');
  assert.equal(j.props.has('invGenKey'), false);
  assert.equal(lines.length, 0, 'invErr_는 기록하지 않아요');
});

test('roster: 재직 직원과 매장만, 비밀번호·폰·텔레그램·시급은 없어요', () => {
  const g = world();
  addStaff(g, [srow('예시직원', '가게하나', '1111')]);
  const r = roster(g);
  assert.deepEqual(r.staff.map((s) => s.name), ['김시험', '박시험', '이시험', '테스트']);
  for (const s of r.staff) assert.deepEqual(Object.keys(s).sort(), ['dup', 'gen', 'home_store', 'name', 'test'].sort());
  assert.deepEqual(r.staff.map((s) => s.test), [false, false, false, true]);
  assert.deepEqual(r.staff.map((s) => s.home_store), ['가게하나', '가게하나', '가게둘', '가게하나']);
  assert.deepEqual(r.stores, ['가게하나', '가게둘']);
  const text = JSON.stringify({ ...r, staff: r.staff.map((s) => ({ ...s, gen: null })) });
  for (const w of ['0123', '246813', 'pin', 'wage', 'tg', 'device']) assert.equal(text.includes(w), false, w);
});

test('roster: 직원이 50명이어도 시트 읽기가 늘지 않아요', () => {
  const count = (n) => {
    const g = world();
    const rows = [];
    for (let i = 0; i < n; i++) rows.push(srow('직원' + String.fromCharCode(0xac00 + i * 7), '가게하나', String(1000 + i)));
    addStaff(g, rows);
    quiet(g, () => g.gs.setup());
    g.gs.MEMO_ = {};
    const seen = {};
    for (const nm of ['직원', '인사']) {
      const sh = g.sheet(nm), orig = sh.getRange.bind(sh);
      seen[nm] = 0;
      sh.getRange = (...a) => { seen[nm]++; return orig(...a); };
    }
    const r = roster(g);
    assert.equal(r.ok, true);
    assert.ok(r.staff.length >= n);
    return seen;
  };
  const small = count(5), big = count(50);
  assert.deepEqual(big, small);
});

test('roster: 본문 상한은 기본 65,536글자', () => {
  const g = world();
  assert.equal(postLen(g, 'roster', {}, 65536).ok, true);
  assert.equal(postLen(g, 'roster', {}, 65537).code, 'bad_request');
});

test('roster: 명단에 없는 매장 이름은 그대로', () => {
  const g = world();
  addStaff(g, [srow('시험가', '없는가게', '2468')]);
  assert.equal(person(roster(g), '시험가').home_store, '없는가게');
});

test('roster: 같은 이름이 둘이면 dup:true·gen:null', () => {
  const g = world();
  addStaff(g, [srow('김시험', '가게둘', '9999')]);
  const r = roster(g);
  assert.equal(r.staff.filter((s) => s.name === '김시험').length, 1);
  assert.equal(person(r, '김시험').dup, true);
  assert.equal(person(r, '김시험').gen, null);
  const h = world();
  addStaff(h, [srow('김 시험', '가게둘', '9999')]);
  const two = roster(h).staff.filter((s) => s.name.replace(/\s/g, '') === '김시험');
  assert.equal(two.length, 2);
  assert.ok(two.every((s) => s.dup === true && s.gen === null));
});

test('roster: epoch이 없으면 bad_request', () => {
  const g = world();
  assert.equal(post(g, 'roster', {}, { epoch: undefined }).code, 'bad_request');
  assert.equal(post(g, 'roster', {}, { epoch: null }).code, 'bad_request');
});

/* ───── today ───── */

// today를 보내요 → 답의 people(ok가 아니면 그 자리에서 실패)
const askToday = (g, names, extra = {}) => {
  const r = post(g, 'today', { names, ...extra });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.people;
};
// 찾지 못한 사람의 줄(dup: 재직 중 같은 이름이 둘)
const notFound = (name, dup = false) => ({
  name, found: false, dup, gen: null, home_store: null, test: false, working: false, work_store: null, guess: false, work_date: null,
});
const DAY = 86400000;

test('today: 출근을 찍었으면 근무 중이고 퇴근을 찍어도 그날은 근무 중', () => {
  const g = world();
  logRow(g, '2026-12-04', '김시험', '09:58', '', '가게둘', '가게하나');
  logRow(g, '2026-12-04', '이시험', '12:00', '19:00', '가게하나', '가게둘');
  const [kim, park, lee, tester] = askToday(g, ['김시험', '박시험', '이시험', '테스트']);
  assert.deepEqual(kim, {
    name: '김시험', found: true, dup: false, gen: genOf('김시험', '0123', '2020-01-01'), home_store: '가게하나', test: false,
    working: true, work_store: '가게둘', guess: false, work_date: '2026-12-04',
  });
  assert.equal(kim.gen, person(roster(g), '김시험').gen, 'gen은 roster와 같아요');
  assert.deepEqual(lee, {
    name: '이시험', found: true, dup: false, gen: genOf('이시험', '', '2020-01-01'), home_store: '가게둘', test: false,
    working: true, work_store: '가게하나', guess: false, work_date: '2026-12-04',
  }, '퇴근을 찍어도 그날은 근무 중');
  assert.deepEqual(park, {
    name: '박시험', found: true, dup: false, gen: genOf('박시험', '246813', '2020-01-01'), home_store: '가게하나', test: false,
    working: false, work_store: null, guess: false, work_date: null,
  }, '줄이 없으면 근무 아님');
  assert.deepEqual([tester.found, tester.test, tester.working], [true, true, false]);
});

test('today: 찍은매장 → 줄의 매장 → 직원의 매장, 찍은매장이 비면 짐작', () => {
  const g = world();
  addStaff(g, [srow('시험가', '', '2468')]);
  logRow(g, '2026-12-04', '김시험', '10:00', '', '', '가게둘'); // 찍은매장이 빈 글 → 줄의 매장(소속은 가게하나)
  logRow(g, '2026-12-04', '박시험', '10:00', '', '  ', '가게둘'); // 빈칸만 든 찍은매장도 빈 칸
  logRow(g, '2026-12-04', '이시험', '12:00', '', '', ''); // 두 칸이 비면 [직원] 매장(가게둘)
  logRow(g, '2026-12-04', '테스트', '10:00', '', '', '  '); // 줄의 매장이 빈칸만 → [직원] 매장(가게하나)
  logRow(g, '2026-12-04', '시험가', '10:00', '', '', ''); // 셋 다 비면 null
  const ppl = askToday(g, ['김시험', '박시험', '이시험', '테스트', '시험가']);
  assert.deepEqual(ppl.map((p) => [p.name, p.working, p.work_store, p.guess, p.work_date]), [
    ['김시험', true, '가게둘', true, '2026-12-04'],
    ['박시험', true, '가게둘', true, '2026-12-04'],
    ['이시험', true, '가게둘', true, '2026-12-04'],
    ['테스트', true, '가게하나', true, '2026-12-04'],
    ['시험가', true, null, true, '2026-12-04'],
  ]);
  assert.equal(ppl[4].home_store, null);
});

test('today: 예전 매장 이름은 지금 이름으로', () => {
  const g = world();
  g.gs.setSetting_('예전매장이름', '옛가게=가게둘');
  addStaff(g, [srow('시험가', '옛가게', '2468'), srow('시험관', '없는가게', '1357')]);
  logRow(g, '2026-12-04', '김시험', '10:00', '', '옛가게', '가게하나'); // 찍은매장이 옛 이름
  logRow(g, '2026-12-04', '박시험', '10:00', '', '', '옛가게'); // 줄의 매장이 옛 이름(소속은 가게하나)
  logRow(g, '2026-12-04', '시험관', '11:00', '', '', ''); // 줄의 두 매장이 비면 [직원] 매장
  const [kim, park, ga, gwan] = askToday(g, ['김시험', '박시험', '시험가', '시험관']);
  assert.deepEqual([kim.work_store, kim.guess], ['가게둘', false]);
  assert.deepEqual([park.work_store, park.guess], ['가게둘', true]);
  assert.equal(ga.home_store, '가게둘');
  assert.equal(person(roster(g), '시험가').home_store, '가게둘', 'roster도 같아요');
  assert.deepEqual([gwan.home_store, gwan.working, gwan.work_store, gwan.guess], ['없는가게', true, '없는가게', true]);
});

test('today: 새벽 5시 전에는 어제 출근하고 퇴근 안 찍은 줄', () => {
  const g = world();
  logRow(g, '2026-12-03', '김시험', '22:00', '', '가게둘', '가게하나'); // 어제 출근만
  logRow(g, '2026-12-03', '박시험', '22:00', '02:00', '가게둘', '가게하나'); // 어제 퇴근까지
  logRow(g, '2026-12-03', '이시험', '22:00', '', '가게하나', '가게둘'); // 어제 출근만 + 오늘 출근
  logRow(g, '2026-12-04', '이시험', '04:30', '', '가게둘', '가게둘');
  const at = (hm) => { g.setKst('2026-12-04 ' + hm); return askToday(g, ['김시험', '박시험', '이시험']); };
  const work = (p) => [p.working, p.work_store, p.work_date];
  let [kim, park, lee] = at('04:59');
  assert.deepEqual(work(kim), [true, '가게둘', '2026-12-03']);
  assert.deepEqual(work(park), [false, null, null], '어제 줄에 퇴근이 있으면 아니에요');
  assert.deepEqual(work(lee), [true, '가게둘', '2026-12-04'], '오늘 줄이 먼저예요');
  [kim, park, lee] = at('05:00');
  assert.deepEqual(work(kim), [false, null, null]);
  assert.deepEqual(work(park), [false, null, null]);
  assert.deepEqual(work(lee), [true, '가게둘', '2026-12-04']);
  // invWork_ 혼자서도 05:00부터는 전날 줄을 안 써요(idx에 전날 줄이 있어도. login도 이 함수를 써요)
  g.gs.MEMO_ = {};
  const idx = g.gs.invLogIndex_(['2026-12-04', '2026-12-03']);
  const alone = (hm) => plain(g.gs.invWork_({ name: '김시험', store: '가게하나' }, idx, g.gs.invDay_(Date.parse('2026-12-04T' + hm + ':00+09:00'))));
  assert.deepEqual(alone('04:59'), { working: true, work_store: '가게둘', guess: false, work_date: '2026-12-03' });
  assert.deepEqual(alone('05:00'), { working: false, work_store: null, guess: false, work_date: null });
});

test('today: at이 있으면 그 시각 기준', () => {
  const g = world();
  logRow(g, '2026-12-03', '김시험', '10:00', '20:00', '가게둘', '가게하나');
  logRow(g, '2026-12-04', '김시험', '09:58', '', '가게하나', '가게하나');
  logRow(g, '2026-12-01', '박시험', '21:00', '', '가게둘', '가게하나'); // 출근만
  const work = (p) => [p.working, p.work_store, p.work_date];
  let [kim, park] = askToday(g, ['김시험', '박시험'], { at: Date.parse('2026-12-03T23:00:00+09:00') });
  assert.deepEqual(work(kim), [true, '가게둘', '2026-12-03']);
  assert.deepEqual(work(park), [false, null, null]);
  [kim, park] = askToday(g, ['김시험', '박시험'], { at: Date.parse('2026-12-02T04:30:00+09:00') });
  assert.deepEqual(work(kim), [false, null, null]);
  assert.deepEqual(work(park), [true, '가게둘', '2026-12-01'], 'at의 05:00 전이면 그 전날 줄');
  [kim, park] = askToday(g, ['김시험', '박시험']);
  assert.deepEqual(work(kim), [true, '가게하나', '2026-12-04'], 'at이 없으면 지금 기준');
  assert.deepEqual(work(park), [false, null, null]);
});

test('today: at이 앞날이거나 너무 옛날이면 bad_request', () => {
  const g = world();
  logRow(g, '2026-12-04', '김시험', '09:58', '', '가게둘', '가게하나');
  const ask = (at) => post(g, 'today', { names: ['김시험'], at });
  assert.equal(ask(T0 + 300000).ok, true);
  assert.equal(ask(T0 + 300001).code, 'bad_request');
  assert.equal(ask(T0 - 16 * DAY).ok, true);
  assert.deepEqual(ask(T0 - 16 * DAY - 1), { ok: false, code: 'bad_request', msg: '요청 모양이 틀려요.', now: T0 });
  for (const at of [String(T0), T0 + 0.5, true, [T0], { ms: T0 }]) assert.equal(ask(at).code, 'bad_request', JSON.stringify(at));
  const none = post(g, 'today', { names: ['김시험'] });
  assert.equal(none.people[0].working, true);
  assert.deepEqual(ask(null), none, 'at:null은 at이 없을 때와 같아요');
});

test('today: 없는 이름·퇴사·예시직원은 found:false, 같은 이름 둘은 dup:true', () => {
  const g = world();
  addStaff(g, [srow('예시직원', '가게하나', '1111')]);
  logRow(g, '2026-12-04', '최시험', '10:00', '', '가게둘', '가게둘'); // 퇴사한 사람의 줄
  logRow(g, '2026-12-04', '예시직원', '10:00', '', '가게하나', '가게하나');
  assert.deepEqual(askToday(g, ['없는이름', '최시험', '예시직원']), [notFound('없는이름'), notFound('최시험'), notFound('예시직원')]);
  addStaff(g, [srow('김 시험', '가게둘', '9999')]);
  logRow(g, '2026-12-04', '김시험', '10:00', '', '가게하나', '가게하나');
  assert.deepEqual(askToday(g, ['김시험', '김 시험']), [notFound('김시험', true), notFound('김 시험', true)]);
  // 이름은 글자 그대로 같아야 해요('김 시험'만 있을 때)
  const h = world();
  h.sheet('직원').getRange(2, 1).setValue('김 시험');
  const [plainName, spaced] = askToday(h, ['김시험', '김 시험']);
  assert.deepEqual(plainName, notFound('김시험'));
  assert.deepEqual([spaced.found, spaced.dup, spaced.home_store], [true, false, '가게하나']);
});

test('today: 이름은 50명까지', () => {
  const g = world();
  logRow(g, '2026-12-04', '이시험', '12:00', '', '가게둘', '가게둘');
  const names = ['이시험', '없는이름', '김시험'];
  for (let i = 0; names.length < 50; i++) names.push('없는이름' + i);
  const ppl = askToday(g, names);
  assert.deepEqual(ppl.map((p) => p.name), names, '답의 순서는 보낸 순서');
  assert.deepEqual(ppl.slice(0, 3).map((p) => [p.found, p.working]), [[true, true], [false, false], [true, false]]);
  for (const bad of [names.concat('하나 더'), '김시험', { 0: '김시험' }, ['김시험', 5], [null], undefined]) {
    assert.equal(post(g, 'today', { names: bad }).code, 'bad_request', JSON.stringify(bad));
  }
});

test('today: 같은 날 같은 이름 줄이 둘이면 아래 줄, 날짜 순서를 믿지 않아요', () => {
  const g = world();
  const work = (p) => [p.working, p.work_store, p.work_date];
  logRow(g, '2026-12-04', '김시험', '09:58', '', '가게하나', '가게하나');
  logRow(g, '2026-11-20', '김시험', '10:00', '19:00', '가게둘', '가게하나'); // 오늘 줄 뒤에 붙은 옛 날짜 줄
  assert.deepEqual(work(askToday(g, ['김시험'])[0]), [true, '가게하나', '2026-12-04']);
  logRow(g, '2026-12-04', '김시험', '10:30', '', '가게둘', '가게하나');
  assert.deepEqual(work(askToday(g, ['김시험'])[0]), [true, '가게둘', '2026-12-04'], '가장 아래의 오늘 줄');
  // 날짜를 다른 모양으로 적거나 이름 앞뒤에 빈칸이 있어도 같은 날 같은 이름 줄이에요
  logRow(g, '2026. 12. 4', ' 김시험 ', '11:00', '', '가게하나', '가게하나');
  assert.deepEqual(work(askToday(g, ['김시험'])[0]), [true, '가게하나', '2026-12-04']);
});

test('today: [출퇴근기록]을 한두 번만 읽어요', () => {
  // [출퇴근기록]의 getRange(...).getDisplayValues() 횟수와 [인사]의 getRange 횟수를 세요
  const watch = (g) => {
    const n = { log: 0, hr: 0 };
    const log = g.sheet('출퇴근기록'), logGet = log.getRange.bind(log);
    log.getRange = (...a) => {
      const rg = logGet(...a), dv = rg.getDisplayValues.bind(rg);
      rg.getDisplayValues = () => { n.log++; return dv(); };
      return rg;
    };
    const hr = g.sheet('인사'), hrGet = hr.getRange.bind(hr);
    hr.getRange = (...a) => { n.hr++; return hrGet(...a); };
    return n;
  };
  // 50명을 물어도 1번
  const g = world();
  const names = [];
  for (let i = 0; i < 50; i++) names.push('직원' + String.fromCharCode(0xac00 + i * 7));
  addStaff(g, names.map((nm, i) => srow(nm, '가게하나', String(1000 + i))));
  quiet(g, () => g.gs.setup());
  logRow(g, '2026-12-04', names[49], '10:00', '', '가게둘', '가게하나');
  let n = watch(g);
  const ppl = askToday(g, names);
  assert.equal(ppl.filter((p) => p.found).length, 50);
  assert.deepEqual([ppl[49].working, ppl[49].work_store], [true, '가게둘']);
  assert.equal(n.log, 1);
  assert.ok(n.hr <= 1, '[인사] ' + n.hr + '번');
  // 기록 600줄: 꼬리(마지막 500줄)는 102~601줄
  const h = world();
  logRow(h, '2026-12-01', '김시험', '10:00', '', '가게둘', '가게하나'); // 2줄: 꼬리 앞쪽에만
  logRow(h, '2026-12-01', '박시험', '10:00', '', '가게둘', '가게하나'); // 3줄: 꼬리에 같은 날 줄이 또 있어요
  for (let i = 0; i < 597; i++) logRow(h, '2026-11-15', '시험관', '10:00', '19:00', '가게하나', '가게하나');
  logRow(h, '2026-12-01', '박시험', '10:00', '', '가게하나', '가게하나'); // 601줄
  assert.equal(h.sheet('출퇴근기록').getLastRow(), 601);
  n = watch(h);
  const work = (p) => [p.working, p.work_store, p.work_date];
  let [kim, park] = askToday(h, ['김시험', '박시험']);
  assert.equal(n.log, 1, 'at이 없으면 꼬리만');
  assert.deepEqual(work(kim), [false, null, null]);
  n.log = 0;
  askToday(h, ['김시험', '박시험'], { at: T0 - DAY });
  assert.equal(n.log, 1, 'at이 어제면 꼬리만');
  n.log = 0;
  [kim, park] = askToday(h, ['김시험', '박시험'], { at: T0 - 3 * DAY });
  assert.equal(n.log, 2, 'at이 3일 전이면 앞쪽을 한 번 더');
  assert.deepEqual(work(kim), [true, '가게둘', '2026-12-01'], '꼬리 앞쪽의 그날 줄');
  assert.deepEqual(work(park), [true, '가게하나', '2026-12-01'], '앞쪽보다 꼬리의 아래 줄');
});

/* ───── login ───── */

const HOUR = 3600000;
// 김시험(PIN 0123)의 틀림 창 칸(세대 값마다)과 2026-12-04에 틀린 횟수 칸
const KIM_F = 'inv:f:' + genOf('김시험', '0123', '2020-01-01');
const KIM_D = 'inv:d:2026-12-04:pin:김시험';
// login을 보내요 → 답 객체(pin이 undefined면 그 칸 없이)
const login = (g, name, pin, over) => post(g, 'login', { name, pin }, over);
// 칸 k의 틀림 창 {s, n, u}
const failOf = (g, k) => JSON.parse(g.props.get(k));
// 틀림을 세는 속성 칸들(틀림 창·하루 횟수)
const counted = (g) => [...g.props.keys()].filter((k) => k.startsWith('inv:f:') || k.startsWith('inv:d:'));
// 김시험으로 n번 틀려요(모두 bad_pin이어야 해요)
const failKim = (g, n) => { for (let i = 1; i <= n; i++) assert.equal(login(g, '김시험', '9999').code, 'bad_pin', i + '번째'); };

test('login: 맞으면 사람·오늘 근무·세대 값', () => {
  const g = world();
  logRow(g, '2026-12-04', '김시험', '09:58', '', '가게둘', '가게하나');
  const r = login(g, '김시험', '0123');
  assert.deepEqual(r, {
    ok: true,
    person: { name: '김시험', home_store: '가게하나', manager_of: [], test: false, gen: genOf('김시험', '0123', '2020-01-01') },
    today: { working: true, work_store: '가게둘', guess: false, work_date: '2026-12-04' },
    now: T0,
  });
  assert.equal(r.person.gen, person(roster(g), '김시험').gen, 'gen은 roster와 같아요');
  const [kim] = askToday(g, ['김시험']);
  assert.deepEqual(r.today, { working: kim.working, work_store: kim.work_store, guess: kim.guess, work_date: kim.work_date }, '같은 때의 today와 같아요');
  const park = login(g, '박시험', '246813');
  assert.deepEqual(park.person, { name: '박시험', home_store: '가게하나', manager_of: ['가게하나'], test: false, gen: genOf('박시험', '246813', '2020-01-01') });
  assert.deepEqual(park.today, { working: false, work_store: null, guess: false, work_date: null });
  assert.deepEqual(login(g, '테스트', '1357').person, { name: '테스트', home_store: '가게하나', manager_of: [], test: true, gen: genOf('테스트', '1357', '') });
  // 이름은 빈칸을 모두 빼고 맞추고(답의 name은 명단의 이름), 비밀번호는 앞뒤 빈칸을 빼고 견줘요
  const spaced = login(g, ' 김 시험 ', ' 0123 ');
  assert.deepEqual([spaced.ok, spaced.person.name, spaced.person.gen], [true, '김시험', r.person.gen]);
  // 예전 매장 이름은 지금 이름으로
  g.gs.setSetting_('예전매장이름', '옛가게=가게둘');
  addStaff(g, [srow('시험가', '옛가게', '2468')]);
  assert.equal(login(g, '시험가', '2468').person.home_store, '가게둘');
  // 오늘 근무는 지금 기준: 새벽 5시 전에는 어제 출근하고 퇴근 안 찍은 줄
  logRow(g, '2026-12-03', '박시험', '22:00', '', '가게둘', '가게하나');
  g.setKst('2026-12-04 04:59');
  assert.deepEqual(login(g, '박시험', '246813').today, { working: true, work_store: '가게둘', guess: false, work_date: '2026-12-03' });
});

test('login: 명단에 없음·퇴사는 no_such_name, 예시직원은 sample_name, 같은 이름 둘은 dup_name', () => {
  const g = world();
  const NO = { ok: false, code: 'no_such_name', msg: '직원 명단에 없는 이름이에요.', now: T0 };
  for (const name of ['없는이름', '최시험', 'constructor', '__proto__', 'toString']) assert.deepEqual(login(g, name, '5678'), NO, name);
  const SAMPLE = { ok: false, code: 'sample_name', msg: '예시직원으로는 들어올 수 없어요.', now: T0 };
  assert.deepEqual(login(g, '예시직원', '1111'), SAMPLE, '명단에 없어도');
  addStaff(g, [srow('예시직원', '가게하나', '1111')]);
  assert.deepEqual(login(g, '예시 직원', '1111'), SAMPLE, '명단에 있고 비밀번호가 맞아도');
  const DUP = { ok: false, code: 'dup_name', msg: '같은 이름이 둘 있어요. 사장님께 말해 주세요.', now: T0 };
  addStaff(g, [srow('김 시험', '가게둘', '9999')]);
  assert.deepEqual(login(g, '김시험', '0123'), DUP);
  assert.deepEqual(login(g, '김 시험', '9999'), DUP);
  assert.deepEqual(counted(g), [], '틀림으로 안 세요');
});

test('login: 비밀번호가 없으면 no_pin과 안내 문장', () => {
  const g = world();
  assert.deepEqual(login(g, '이시험', '1234'), {
    ok: false, code: 'no_pin', msg: '아직 출퇴근 비밀번호가 없어요. 출퇴근 앱에서 먼저 정해 주세요(첫 출근을 찍을 때나 [시작하기]에서).', now: T0,
  });
  assert.deepEqual(counted(g), [], '틀림으로 안 세요');
});

test('login: 빈 비밀번호·숫자 비밀번호·빈 이름·61자 이름은 bad_request(안 세요)', () => {
  const g = world();
  const BAD = { ok: false, code: 'bad_request', msg: '요청 모양이 틀려요.', now: T0 };
  for (const extra of [{ name: '김시험', pin: '' }, { name: '김시험', pin: '  ' }, { name: '김시험', pin: 123 }, { name: '김시험' },
    { name: '', pin: '0123' }, { name: ' ', pin: '0123' }, { name: 5, pin: '0123' }, { pin: '0123' }, { name: '김'.repeat(61), pin: '0123' },
    { name: '없는이름', pin: '' }]) {
    assert.deepEqual(post(g, 'login', extra), BAD, JSON.stringify(extra));
  }
  assert.deepEqual(counted(g), []);
  assert.equal(login(g, '김'.repeat(60), '0123').code, 'no_such_name', '60자까지는 이름으로 찾아요');
});

// 점검 DOOR-5: 자바스크립트는 U+FEFF도 빈칸으로 보고(trim · \s), 이름 길이를 UTF-16 단위로 세요. 재고 서버는 이런 값을
// 입구에 보내기 전에 400으로 막아요(inventory/server/src/limits.rs의 gateway_blank · gateway_name_len이 이 규칙이에요).
test('login · admin: U+FEFF만 든 값과 UTF-16 60단위를 넘는 이름은 bad_request(안 세요)', () => {
  const g = world();
  const BAD = { ok: false, code: 'bad_request', msg: '요청 모양이 틀려요.', now: T0 };
  const face = String.fromCodePoint(0x1f600);
  for (const extra of [{ name: '김시험', pin: '\ufeff' }, { name: '김시험', pin: ' \ufeff\u3000' }, { name: '\ufeff', pin: '0123' },
    { name: ' \ufeff\u3000', pin: '0123' }, { name: face.repeat(31), pin: '0123' }, { name: face.repeat(40), pin: '0123' }]) {
    assert.deepEqual(post(g, 'login', extra), BAD, JSON.stringify(extra));
  }
  assert.deepEqual(counted(g), []);
  assert.equal(login(g, face.repeat(30), '0123').code, 'no_such_name', '빈칸을 뺀 UTF-16 60단위까지는 이름으로 찾아요');
  assert.equal(login(g, '\ufeff김 시\ufeff험', '0123').ok, true, 'U+FEFF도 빈칸처럼 빼고 찾아요');
  for (const pin of ['\ufeff', ' \ufeff\u3000']) {
    assert.deepEqual(post(g, 'admin', { pin }), BAD, JSON.stringify(pin));
    assert.deepEqual(post(g, 'claim', { admin_pin: pin }), BAD, JSON.stringify(pin));
  }
  assert.deepEqual([...g.props.keys()].filter((k) => k === ADM_F || k.startsWith('inv:d:')), [], 'bad_request는 안 세요');
  assert.equal(post(g, 'admin', { pin: '\ufeff' + ADMIN + ' ' }).ok, true, '앞뒤의 U+FEFF도 빼고 견줘요');
  // U+0085는 러스트에서만 빈칸이에요. 자바스크립트는 글자로 봐서 틀린 비밀번호로 세요.
  assert.equal(login(g, '김시험', '\u0085').code, 'bad_pin');
});

test('login: 틀리면 bad_pin, 31번째 틀림 뒤부터 name_locked', () => {
  const g = world();
  assert.deepEqual(login(g, '김시험', '9999'), { ok: false, code: 'bad_pin', msg: '비밀번호가 틀렸어요.', now: T0 });
  failKim(g, 30);
  assert.deepEqual(failOf(g, KIM_F), { s: T0, n: 31, u: T0 + HOUR }, '31번째 틀림에서 막힌 끝을 적어요');
  const LOCKED = { ok: false, code: 'name_locked', msg: '비밀번호를 여러 번 틀려서 1시간 동안 막혔어요.', retry_after_s: 3600, now: T0 };
  assert.deepEqual(login(g, '김시험', '0123'), LOCKED, '32번째는 맞는 비밀번호여도');
  assert.deepEqual(login(g, ' 김 시험 ', '9999'), LOCKED, '이름을 다르게 띄어 써도 같은 칸');
  g.setNow(T0 + HOUR / 2);
  assert.equal(login(g, '김시험', '9999').retry_after_s, 1800, '30분 뒤');
  g.setNow(T0 + HOUR - 1);
  assert.equal(login(g, '김시험', '0123').retry_after_s, 1, '남은 1ms도 1초로 올려요');
  assert.deepEqual(failOf(g, KIM_F), { s: T0, n: 31, u: T0 + HOUR }, '막힌 동안 보낸 요청은 안 세요');
  assert.equal(g.props.get(KIM_D), '31');
  g.setNow(T0 + HOUR);
  assert.equal(login(g, '김시험', '0123').ok, true, '31번째 틀림에서 1시간 뒤');
});

test('login: 1시간 창이 지나면 새로 세요', () => {
  const g = world();
  failKim(g, 30);
  g.setNow(T0 + 61 * 60000);
  failKim(g, 30);
  assert.deepEqual(failOf(g, KIM_F), { s: T0 + 61 * 60000, n: 30, u: 0 }, '61분 뒤의 틀림부터 새 창');
  // 맞는 비밀번호가 와도 횟수는 그대로라서, 한 번 더 틀리면(그 답은 bad_pin) 다음 요청부터 막혀요
  assert.equal(login(g, '김시험', '0123').ok, true);
  assert.equal(failOf(g, KIM_F).n, 30);
  assert.equal(login(g, '김시험', '9999').code, 'bad_pin');
  assert.equal(login(g, '김시험', '0123').code, 'name_locked');
});

test('login: 세대 값이 바뀌면 새로 시작해요', () => {
  const g = world();
  failKim(g, 31);
  assert.equal(login(g, '김시험', '0123').code, 'name_locked');
  g.gs.adminSetPin(ADMIN, '김시험', '7391');
  const r = login(g, '김시험', '7391');
  assert.equal(r.ok, true);
  assert.equal(r.person.gen, genOf('김시험', '7391', '2020-01-01'));
});

test('login: 같은 req는 두 번 세지 않아요', () => {
  const g = world();
  const req = crypto.randomUUID();
  for (let i = 1; i <= 3; i++) assert.equal(login(g, '김시험', '9999', { req }).code, 'bad_pin', i + '번째');
  assert.equal(failOf(g, KIM_F).n, 1);
  assert.equal(g.props.get(KIM_D), '1');
  assert.equal(g.cacheTtl.get('inv:r:' + req), 600);
  assert.equal(login(g, '김시험', '9999').code, 'bad_pin');
  assert.equal(failOf(g, KIM_F).n, 2, '다른 req는 세요');
  assert.equal(g.props.get(KIM_D), '2');
});

// 약속 3-1: 입구는 req마다 처음 답을 10분 기억해요. 같은 기능의 같은 req는 그 답을 받고 일(비밀번호 보기·세기)을 다시 하지 않아요.
// 다른 기능이 남긴 req나 기억에 없는 req는 새 요청이에요
test('login: 틀린 req를 다시 보내면 비밀번호를 안 보고 처음 답 bad_pin', () => {
  const g = world();
  const req = crypto.randomUUID();
  assert.equal(login(g, '김시험', '9999', { req }).code, 'bad_pin');
  const counts = () => [g.props.get(KIM_F), g.props.get(KIM_D)];
  const before = counts();
  for (const pin of ['0000', '1234', '0123', '9998']) assert.equal(login(g, '김시험', pin, { req }).code, 'bad_pin', pin + '(맞는 비밀번호도)');
  assert.equal(login(g, '박시험', '246813', { req }).code, 'bad_pin', '이름이 달라도 처음 답');
  assert.deepEqual(counts(), before, '횟수가 그대로');
  assert.equal(failOf(g, KIM_F).n, 1);
  failKim(g, 30); // 새 req는 그대로 세서 31번째 틀림에서 막아요
  assert.equal(login(g, '김시험', '0123').code, 'name_locked');
});

test('login: 다른 기능이 남긴 req는 새 요청이라 비밀번호를 보고 세요', () => {
  const g = world();
  tgOn(g);
  const a = crypto.randomUUID();
  assert.equal(post(g, 'alert', { code: 'disk_low', n: 9 }, { req: a }).sent, true);
  assert.equal(login(g, '김시험', '9999', { req: a }).code, 'bad_pin');
  assert.equal(g.props.get(KIM_D), '1', 'alert의 req를 빌려도 세요');
  assert.equal(failOf(g, KIM_F).n, 1);
  const b = crypto.randomUUID();
  assert.equal(post(g, 'hello', {}, { server: OTHER, req: b }).code, 'not_active');
  assert.equal(login(g, '김시험', '9999', { req: b }).code, 'bad_pin');
  assert.equal(g.props.get(KIM_D), '2', 'not_active 알림 표시가 남은 req도 세요');
  assert.equal(failOf(g, KIM_F).n, 2);
  const d = crypto.randomUUID();
  assert.equal(post(g, 'admin', { pin: '111111' }, { req: d }).code, 'bad_admin_pin');
  assert.equal(login(g, '김시험', '9999', { req: d }).code, 'bad_pin');
  assert.equal(g.props.get(KIM_D), '3', 'admin의 틀림 표시가 남은 req도 세요');
  const e = crypto.randomUUID();
  assert.equal(post(g, 'alert', { code: 'disk_low', n: 9 }, { req: e }).ok, true);
  assert.equal(login(g, '김시험', '0123', { req: e }).ok, true, '빌린 req라도 맞으면 들어와요');
});

test('login: 맞은 req를 다시 보내도 들어와요(맞은 답은 기억하지 않아요)', () => {
  const g = world();
  const req = crypto.randomUUID();
  assert.equal(login(g, '김시험', '0123', { req }).ok, true);
  assert.equal(login(g, '김시험', '0123', { req }).ok, true, '보통의 다시 보내기');
  assert.deepEqual(counted(g), []);
});

test('login: 출퇴근 잠금과 따로예요', () => {
  const g = world();
  failKim(g, 31);
  assert.equal(login(g, '김시험', '0123').code, 'name_locked');
  assert.deepEqual([...g.cache.keys()].filter((k) => k.startsWith('fail:')), []);
  assert.deepEqual(plain(g.gs.changePin('김시험', '0123', '4826')), { ok: true }, '출퇴근 비밀번호 바꾸기는 돼요');
  // 거꾸로 출퇴근 쪽이 잠겨도(5번 틀림) 입구 login은 돼요
  const h = world();
  h.cache.set('fail:pin:김시험', '5');
  assert.throws(() => h.gs.changePin('김시험', '0123', '4826'), /잠겼어요/, '출퇴근 쪽은 잠겨 있어요');
  assert.equal(login(h, '김시험', '0123').ok, true);
  assert.equal(h.cache.get('fail:pin:김시험'), '5', '출퇴근 칸은 그대로');
});

test('login: 틀려도 시트에 안 쓰고 하루 횟수는 속성에', () => {
  const g = world();
  for (const name of ['김시험', ' 김 시험 ', '김시험']) assert.equal(login(g, name, '9999').code, 'bad_pin', name);
  assert.equal(suspects(g).length, 0);
  assert.equal(g.props.get(KIM_D), '3', '명단의 이름으로 세요');
  // 하루는 한국 날짜예요(창은 날짜와 상관없이 1시간)
  g.setKst('2026-12-05 00:30');
  assert.equal(login(g, '김시험', '9999').code, 'bad_pin');
  assert.equal(g.props.get('inv:d:2026-12-05:pin:김시험'), '1');
  assert.equal(g.props.get(KIM_D), '3');
  assert.equal(suspects(g).length, 0);
});

test('login: 한 이름이 막혀도 다른 요청은 돼요', () => {
  const g = world();
  failKim(g, 31);
  assert.equal(login(g, '김시험', '0123').code, 'name_locked');
  assert.equal(login(g, '박시험', '246813').ok, true);
  assert.equal(post(g, 'roster').ok, true);
  assert.equal(post(g, 'today', { names: ['김시험', '박시험'] }).ok, true);
  assert.equal(post(g, 'hello').ok, true);
});

test('login: 잠금이 바쁠 때도 답하고 세요', () => {
  const g = world();
  g.setLockBusy(true);
  assert.equal(login(g, '김시험', '9999').code, 'bad_pin');
  assert.equal(failOf(g, KIM_F).n, 1);
  assert.equal(g.props.get(KIM_D), '1');
  assert.equal(login(g, '김시험', '0123').ok, true);
});

// 서버는 사람이 기다리는 기능을 다시 보내기까지 8초 안에 끝내요(약속 3-1). 틀림 하나에 칸을 둘·셋 올리는데 칸마다 오래 기다리면 넘겨요
test('login: 잠금이 바쁘면 한 요청은 1초까지만 기다려요', () => {
  const g = world();
  g.setLockBusy(true);
  const w = used(g, () => assert.equal(login(g, '김시험', '9999').code, 'bad_pin')).lockWait;
  assert.ok(w <= 1000, w + 'ms');
  assert.equal(failOf(g, KIM_F).n, 1, '잠금 없이도 세요');
  assert.equal(g.props.get(KIM_D), '1');
});

test('login: 기록에 비밀번호가 안 남아요', () => {
  const g = world();
  const lines = logs(g);
  assert.equal(login(g, '김시험', '0123').ok, true);
  assert.equal(login(g, '김시험', '9999').code, 'bad_pin');
  assert.equal(post(g, 'today', { names: ['김시험'] }).ok, true);
  const all = lines.join('\n');
  for (const s of ['0123', '9999', KEY]) assert.equal(all.includes(s), false, s);
});

test('login: 횟수 칸은 잠금 안에서 다시 읽어 올리고 잠금을 풀어요', () => {
  const g = world();
  assert.equal(used(g, () => assert.equal(login(g, '김시험', '0123').ok, true)).lock, 0, '맞으면 잠금을 안 잡아요');
  // 잠금을 얻는 사이 다른 요청이 먼저 올려 두면 그 위에 더해요(요청 처음에 읽은 c.all의 값이 아니라)
  g.onLock = () => {
    g.onLock = null;
    g.props.set(KIM_F, JSON.stringify({ s: T0 - 60000, n: 7, u: 0 }));
    g.props.set(KIM_D, '7');
  };
  assert.equal(login(g, '김시험', '9999').code, 'bad_pin');
  assert.equal(g.lockHeld, false, '얻은 잠금은 풀어요');
  assert.deepEqual(failOf(g, KIM_F), { s: T0 - 60000, n: 8, u: 0 });
  assert.equal(g.props.get(KIM_D), '8');
  // 수는 옛 값에 더하고, 함수는 옛 글로 새 글을 만들고, null이면 칸을 지워요
  const c = { sp: g.gs.PropertiesService.getScriptProperties() };
  const k = 'inv:d:2026-12-04:bytes';
  let v;
  assert.equal(used(g, () => { v = g.gs.invBump_(c, k, 300); }).lock, 1);
  assert.equal(v, '300');
  assert.equal(g.gs.invBump_(c, k, 25), '325');
  assert.equal(g.gs.invBump_(c, k, (old) => old + '0'), '3250');
  assert.equal(g.gs.invBump_(c, k, () => null), null);
  assert.equal(g.props.has(k), false);
  assert.equal(g.lockHeld, false);
});

test('login: 틀림 창은 1시간, 막힘은 막힌 끝까지이고 상한을 넘는 그 틀림에서 한 번 막아요', () => {
  const g = world();
  const { gs } = g;
  const fail = (st, now) => plain(gs.invFail_(JSON.stringify(st), now));
  const ZERO = { s: 0, n: 0, u: 0 };
  assert.deepEqual(fail({ s: T0, n: 30, u: 0 }, T0 + HOUR - 1), { s: T0, n: 30, u: 0 });
  assert.deepEqual(fail({ s: T0, n: 30, u: 0 }, T0 + HOUR), ZERO, '창이 시작한 지 1시간이 되면 새 창');
  assert.deepEqual(fail({ s: T0 - HOUR, n: 31, u: T0 + 1 }, T0), { s: T0 - HOUR, n: 31, u: T0 + 1 }, '막힌 동안은 창이 지나도 그대로');
  assert.deepEqual(fail({ s: T0 - HOUR, n: 31, u: T0 }, T0), ZERO, '막힌 끝이 되면 새 창');
  for (const raw of [undefined, null, '', '{', '"x"', '7', '[]']) assert.deepEqual(plain(gs.invFail_(raw, T0)), ZERO, String(raw));
  assert.deepEqual([T0 + 1, T0 + 1500, T0 + HOUR, T0, 0].map((u) => gs.invRetry_({ s: T0, n: 31, u }, T0)), [1, 2, 3600, 0, 0]);
  // 상한(여기서는 2)을 넘는 그 틀림에서만 막힌 끝을 적고 locked:true
  const c = { now: T0, sp: gs.PropertiesService.getScriptProperties() };
  const k = 'inv:f:' + 'ab'.repeat(16);
  const hit = () => plain(gs.invFailHit_(c, k, 2));
  assert.deepEqual([hit(), hit(), hit()], [{ n: 1, locked: false }, { n: 2, locked: false }, { n: 3, locked: true }]);
  assert.deepEqual(failOf(g, k), { s: T0, n: 3, u: T0 + HOUR });
  c.now = T0 + 1000;
  assert.deepEqual(hit(), { n: 4, locked: false }, '막힌 뒤에 끼어든 틀림');
  assert.deepEqual(failOf(g, k), { s: T0, n: 4, u: T0 + HOUR }, '막힌 끝은 그대로');
});

/* ───── alert: 정해진 글·하루 상한 ───── */

// 약속 1-12의 두 표(글자 그대로). 글의 {name}·{n} 자리는 시험이 채워요
const ALERTS = [
  ['login_fail_name', '재고 로그인: {name} 님 이름으로 오늘 비밀번호를 {n}번 틀렸어요. 누가 맞혀 보는 중일 수 있어요.', 2, true, ['name', 'n']],
  ['login_fail_all', '재고 로그인: 최근 1시간에 비밀번호를 {n}번 틀렸어요. 누가 맞혀 보는 중일 수 있어요.', 4, true, ['n']],
  ['admin_fail', '재고 PC 화면: 관리자 비밀번호를 오늘 {n}번 틀렸어요.', 3, true, ['n']],
  ['new_browser', '재고 PC 화면: 새 브라우저에서 {name} 님이 로그인했어요.', 10, true, ['name']],
  ['disk_low', '재고 서버 PC의 디스크가 {n}MB밖에 안 남았어요.', 1, true, ['n']],
  ['pc_down', '재고 서버 PC가 꺼졌거나 인터넷이 끊긴 것 같아요', 0, false, []],
  ['pc_back', '재고 서버가 다시 연결됐어요', 0, false, []],
  ['tunnel_down', '재고 서버는 켜져 있는데 밖에서 주소가 안 열려요. 연결 프로그램을 확인해 주세요', 0, false, []],
  ['backup_stale', '재고 백업이 하루 넘게 안 됐어요', 1, false, []],
  ['sac_on', "재고 서버 PC의 스마트 앱 컨트롤이 켜져 있거나 '평가' 중이에요. '끔'으로 바꿔 주세요(켜져 있으면 다음 시작부터 서버가 막혀요)", 1, false, []],
  ['drive_low', '구글 드라이브 남은 공간이 1GB 아래예요. 재고 백업이 멈출 수 있어요', 1, false, []],
  ['clock_off', '재고 서버 PC 시계가 {n}분 틀려요', 1, false, ['n']],
  ['not_active', '재고 서버가 아닌 PC가 연결하고 있어요. 새 PC를 설치하는 중이 아니면 확인해 주세요', 2, false, []],
  ['admin_locked', '재고용 관리자 비밀번호를 1시간에 10번 넘게 틀려서 1시간 동안 막았어요', 3, false, []],
  ['sales_fail', '판매 자료: 오늘 제로노트 자료를 못 받았어요. 어제 자료로 상담해요.', 1, true, []],
  ['device_wait', '재고: 새 기기가 승인을 기다려요({name})', 10, true, ['name']],
  ['ledger_stuck', '판매 접수: 장부에 10분 넘게 못 넣은 접수가 {n}건 있어요. 재고 PC [접수]를 봐 주세요.', 3, true, ['n']], // 판매 ② 약속 4-6
];
const NEXT_DAY = T0 + 10 * 3600000 + 60000; // 2026-12-05 00:01(한국)

test('alert: 글은 입구가 code로 만들어요', () => {
  const g = world(); tgOn(g);
  const r = post(g, 'alert', { code: 'login_fail_name', name: '김시험', n: 12, text: '아무 글' });
  assert.equal(r.ok, true);
  assert.equal(r.sent, true);
  assert.deepEqual(invTexts(g), ['재고 로그인: 김시험 님 이름으로 오늘 비밀번호를 12번 틀렸어요. 누가 맞혀 보는 중일 수 있어요. (코드: login_fail_name)']);
  assert.equal(tgTexts(g).some((x) => x.includes('아무 글')), false);
  assert.equal(post(g, 'alert', { code: 'disk_low', n: 1500 }).sent, true);
  assert.equal(invTexts(g)[1], '재고 서버 PC의 디스크가 1500MB밖에 안 남았어요. (코드: disk_low)');
});

test('alert: 열일곱 코드의 글과 상한이 약속 표 그대로예요', () => {
  assert.equal(ALERTS.length, 17);
  const g = world(); tgOn(g);
  assert.deepEqual(Object.keys(g.gs.INV_ALERT_).sort(), ALERTS.map((a) => a[0]).sort());
  const fill = (t) => t.replace('{name}', '김시험').replace('{n}', '7');
  const send = (code, srv) => (srv
    ? post(g, 'alert', { code, name: '김시험', n: 7 }).sent
    : g.gs.invTell_({ now: g.gs.Date.now(), day: g.gs.invDay_(g.gs.Date.now()).date, sp: g.gs.PropertiesService.getScriptProperties() },
      code, { name: '김시험', n: 7 }, {}));
  for (const [code, t, cap, srv, need] of ALERTS) {
    const e = g.gs.INV_ALERT_[code];
    assert.deepEqual(JSON.parse(JSON.stringify({ t: e.t, cap: e.cap, srv: e.srv, need: e.need })), { t, cap, srv, need }, code);
    const before = invTexts(g).length;
    assert.equal(send(code, srv), true, code);
    const now = invTexts(g);
    assert.equal(now.length, before + 1, code);
    assert.equal(now[now.length - 1], fill(t) + ' (코드: ' + code + ')', code);
    if (cap > 0) {
      for (let i = 1; i < cap; i++) assert.equal(send(code, srv), true, code + ' ' + i);
      const n0 = invTexts(g).length;
      assert.equal(send(code, srv), false, code + ' 상한');
      assert.equal(invTexts(g).length, n0, code);
      g.setNow(NEXT_DAY);
      assert.equal(send(code, srv), true, code + ' 다음 날');
      g.setNow(T0);
    }
  }
  assert.equal(invTexts(g).filter((x) => x.endsWith('(코드: sac_on)')).length, 2);
});

test('alert: sales_fail은 서버가 하루 한 번 보내요(판매 ①)', () => {
  const g = world(); tgOn(g);
  assert.equal(post(g, 'alert', { code: 'sales_fail' }).sent, true);
  assert.deepEqual(invTexts(g), ['판매 자료: 오늘 제로노트 자료를 못 받았어요. 어제 자료로 상담해요. (코드: sales_fail)']);
  assert.equal(post(g, 'alert', { code: 'sales_fail' }).sent, false);
  assert.equal(invTexts(g).length, 1);
  g.setNow(NEXT_DAY);
  assert.equal(post(g, 'alert', { code: 'sales_fail' }).sent, true);
});

test('alert: 목록에 없는 code는 bad_alert_code', () => {
  const g = world(); tgOn(g);
  for (const code of ['nope', 'constructor', 'toString', 'pc_down', 'admin_locked', 'not_active']) {
    const r = post(g, 'alert', { code, name: '김시험', n: 1 });
    assert.equal(r.ok, false, code);
    assert.equal(r.code, 'bad_alert_code', code);
  }
  assert.equal(g.tg.sent.length, 0);
});

test('alert: 칸이 빠지거나 규칙에 안 맞으면 bad_request이고 안 보내요', () => {
  const g = world(); tgOn(g);
  const bad = (extra) => assert.equal(post(g, 'alert', extra).code, 'bad_request', JSON.stringify(extra));
  bad({ code: 'login_fail_name', n: 3 });
  bad({ code: 'login_fail_name', name: '없는사람', n: 3 });
  bad({ code: 'login_fail_name', name: '최시험', n: 3 });
  bad({ code: 'login_fail_name', name: '관리자', n: 3 });
  bad({ code: 'login_fail_name', name: '김시험' });
  for (const n of [-1, 100000, 1.5, '3', undefined]) bad({ code: 'login_fail_all', n });
  assert.equal(g.tg.sent.length, 0);
});

test('alert: device_wait은 명단 이름만, 하루 10번(화면 U5)', () => {
  const g = world(); tgOn(g);
  for (const name of ['관리자', '누군가', undefined]) {
    assert.equal(post(g, 'alert', { code: 'device_wait', name }).code, 'bad_request', String(name));
  }
  for (let i = 0; i < 10; i++) assert.equal(post(g, 'alert', { code: 'device_wait', name: i % 2 ? '박시험' : '김시험' }).sent, true, String(i));
  assert.equal(post(g, 'alert', { code: 'device_wait', name: '이시험' }).sent, false, '하루 상한은 이름을 가리지 않아요');
  assert.equal(invTexts(g).length, 10);
  assert.equal(invTexts(g)[0], '재고: 새 기기가 승인을 기다려요(김시험) (코드: device_wait)');
  g.setNow(NEXT_DAY);
  assert.equal(post(g, 'alert', { code: 'device_wait', name: '이시험' }).sent, true);
  assert.equal(invTexts(g)[10], '재고: 새 기기가 승인을 기다려요(이시험) (코드: device_wait)');
});

test('alert: new_browser의 name은 명단 이름이나 관리자', () => {
  const g = world(); tgOn(g);
  assert.equal(post(g, 'alert', { code: 'new_browser', name: '김시험' }).sent, true);
  assert.equal(post(g, 'alert', { code: 'new_browser', name: '관리자' }).sent, true);
  assert.equal(post(g, 'alert', { code: 'new_browser', name: '누군가' }).code, 'bad_request');
  assert.equal(invTexts(g).length, 2);
});

test('alert: code마다 하루 상한', () => {
  const g = world(); tgOn(g);
  const sentOf = (code, extra) => post(g, 'alert', { code, ...extra }).sent;
  assert.deepEqual([1, 2, 3].map(() => sentOf('login_fail_name', { name: '김시험', n: 11 })), [true, true, false]);
  assert.equal(sentOf('login_fail_name', { name: '박시험', n: 11 }), true);
  const run = (code, cap, extra) => Array.from({ length: cap + 1 }, () => sentOf(code, extra));
  assert.deepEqual(run('login_fail_all', 4, { n: 60 }), [true, true, true, true, false]);
  assert.deepEqual(run('admin_fail', 3, { n: 6 }), [true, true, true, false]);
  assert.deepEqual(run('new_browser', 10, { name: '박시험' }), [...Array(10).fill(true), false]);
  assert.deepEqual(run('disk_low', 1, { n: 100 }), [true, false]);
  g.setNow(NEXT_DAY);
  assert.equal(sentOf('login_fail_name', { name: '김시험', n: 11 }), true);
  assert.equal(sentOf('login_fail_all', { n: 60 }), true);
  assert.equal(sentOf('admin_fail', { n: 6 }), true);
  assert.equal(sentOf('new_browser', { name: '박시험' }), true);
  assert.equal(sentOf('disk_low', { n: 100 }), true);
});

test('alert: 같은 req는 다시 보내지 않고 같은 답', () => {
  const g = world(); tgOn(g);
  const req = '7c1f0a52-3b1e-4d6f-9a1b-0123456789ab';
  const a = post(g, 'alert', { code: 'disk_low', n: 9 }, { req });
  const b = post(g, 'alert', { code: 'disk_low', n: 9 }, { req });
  assert.equal(a.sent, true);
  assert.equal(b.sent, true);
  assert.equal(invTexts(g).length, 1);
  assert.equal(g.gs.PropertiesService.getScriptProperties().getProperty('inv:d:2026-12-04:a:disk_low'), '1');
});

test('alert: 다른 기능이 남긴 req는 새 요청이라 보내요', () => {
  const g = world();
  tgOn(g);
  const req = crypto.randomUUID();
  assert.equal(login(g, '김시험', '9999', { req }).code, 'bad_pin');
  assert.equal(post(g, 'alert', { code: 'disk_low', n: 9 }, { req }).sent, true, 'login의 틀림 표시는 alert의 처음 답이 아니에요');
  assert.equal(invTexts(g).length, 1);
  assert.equal(post(g, 'alert', { code: 'disk_low', n: 9 }, { req }).sent, true, '이제는 alert의 처음 답');
  assert.equal(invTexts(g).length, 1, '다시 안 보내요');
});

test('alert: 텔레그램이 안 되면 sent:false이고 상한을 안 써요', () => {
  const g = world(); tgOn(g);
  g.tg.down = true;
  assert.equal(post(g, 'alert', { code: 'disk_low', n: 9 }).sent, false);
  g.tg.down = false;
  assert.equal(post(g, 'alert', { code: 'disk_low', n: 9 }).sent, true);
});

/* ───── admin·claim·not_active: 관리자 확인과 지금 재고 서버 ───── */

// 관리자 틀림 창 칸(admin·claim·backup_list·backup_get을 합쳐요)과 2026-12-04에 틀린 횟수 칸
const ADM_F = 'inv:fa';
const ADM_D = 'inv:d:2026-12-04:adm';
// 입구가 스스로 보내는 두 알림의 본문 줄(약속 1-12의 글 그대로)
const LOCKED_TEXT = '재고용 관리자 비밀번호를 1시간에 10번 넘게 틀려서 1시간 동안 막았어요 (코드: admin_locked)';
const OTHER_TEXT = '재고 서버가 아닌 PC가 연결하고 있어요. 새 PC를 설치하는 중이 아니면 확인해 주세요 (코드: not_active)';
const NOT = { ok: false, code: 'not_active', msg: '이 PC는 지금 재고 서버가 아니에요.', now: T0 };
// 관리자 비밀번호를 보내요 → 답 객체(admin은 pin 칸, claim은 admin_pin 칸)
const adminTry = (g, op, pin, over) => post(g, op, op === 'claim' ? { admin_pin: pin } : { pin }, over);
// 입구 알림 가운데 본문이 text와 같은 것의 수
const countOf = (g, text) => invTexts(g).filter((t) => t === text).length;
// admin·claim을 섞어 11번 틀려서(모두 bad_admin_pin) 관리자 확인을 막아요. 12번째는 맞는 값이어도 admin_locked
const lockAdmin = (g) => {
  for (let i = 1; i <= 11; i++) assert.equal(adminTry(g, i % 2 ? 'admin' : 'claim', '111111').code, 'bad_admin_pin', i + '번째');
  assert.equal(adminTry(g, 'admin', ADMIN).code, 'admin_locked', '12번째');
};

test('admin: 맞으면 ok, 틀리면 bad_admin_pin, 빈 값은 bad_request', () => {
  const g = world();
  const BAD = { ok: false, code: 'bad_request', msg: '요청 모양이 틀려요.', now: T0 };
  for (const extra of [{ pin: '' }, { pin: '   ' }, { pin: 582941 }, {}, { admin_pin: ADMIN }]) {
    assert.deepEqual(post(g, 'admin', extra), BAD, JSON.stringify(extra));
  }
  assert.deepEqual([...g.props.keys()].filter((k) => k === ADM_F || k.startsWith('inv:d:')), [], 'bad_request는 안 세요');
  assert.deepEqual(post(g, 'admin', { pin: ADMIN }), { ok: true, now: T0 });
  assert.deepEqual(post(g, 'admin', { pin: '111111' }), { ok: false, code: 'bad_admin_pin', msg: '관리자 비밀번호가 틀렸어요.', now: T0 });
  assert.deepEqual(failOf(g, ADM_F), { s: T0, n: 1, u: 0 });
  assert.equal(g.props.get(ADM_D), '1');
  assert.equal(post(g, 'admin', { pin: ' ' + ADMIN + ' ' }).ok, true, '앞뒤 빈칸을 빼고 견줘요');
  for (const over of [{ epoch: undefined }, { epoch: null }]) {
    assert.deepEqual(post(g, 'admin', { pin: ADMIN }, over), { ok: true, now: T0 }, 'epoch 없이도 ' + JSON.stringify(over));
  }
});

test('admin: 맞지만 쉬운 비밀번호는 weak_admin_pin(안 세요)', () => {
  const g = world();
  const WEAK = { ok: false, code: 'weak_admin_pin', msg: '관리자 비밀번호가 너무 쉬워요. 출퇴근 [설정]의 관리자PIN을 6자리 이상으로 바꿔 주세요.', now: T0 };
  for (const weak of ['0000', '123456', '777777']) {
    g.gs.setSetting_('관리자PIN', weak);
    assert.deepEqual(adminTry(g, 'admin', weak), WEAK, weak);
    assert.deepEqual(adminTry(g, 'claim', weak, { server: OTHER }), WEAK, weak + ' claim');
    assert.equal(g.props.get('inv:active'), SERVER, '쉬운 비밀번호로는 재고 서버를 못 바꿔요');
  }
  assert.equal(g.props.has(ADM_F), false, '틀림으로 안 세요');
  assert.equal(adminTry(g, 'admin', '111111').code, 'bad_admin_pin', '쉬운 비밀번호여도 틀린 값은 bad_admin_pin');
  assert.equal(failOf(g, ADM_F).n, 1);
});

test('admin: 네 기능을 합쳐 1시간 10번을 넘으면 1시간 막고 한 번 알려요', () => {
  const g = world();
  tgOn(g);
  const req = crypto.randomUUID();
  for (let i = 1; i <= 10; i++) assert.equal(adminTry(g, i % 2 ? 'admin' : 'claim', '111111', i === 10 ? { req } : {}).code, 'bad_admin_pin', i + '번째');
  // 같은 req로 다시 보낸 틀림은 안 세요(10번째를 두 번 더 보내도 막히지 않아요)
  for (let k = 0; k < 2; k++) assert.equal(adminTry(g, 'claim', '111111', { req }).code, 'bad_admin_pin', '같은 req');
  assert.deepEqual(failOf(g, ADM_F), { s: T0, n: 10, u: 0 });
  assert.equal(adminTry(g, 'admin', '111111').code, 'bad_admin_pin', '11번째 틀림의 답까지는 bad_admin_pin');
  assert.deepEqual(failOf(g, ADM_F), { s: T0, n: 11, u: T0 + HOUR }, '11번째 틀림에서 막힌 끝을 적어요');
  const LOCKED = { ok: false, code: 'admin_locked', msg: '관리자 비밀번호를 여러 번 틀려서 1시간 동안 막혔어요.', retry_after_s: 3600, now: T0 };
  assert.deepEqual(adminTry(g, 'admin', ADMIN), LOCKED, '12번째는 맞는 값이어도');
  assert.deepEqual(adminTry(g, 'claim', ADMIN), LOCKED, 'claim도');
  assert.deepEqual(post(g, 'claim', {}), LOCKED, '막힌 동안은 비밀번호 칸도 안 봐요');
  assert.equal(adminTry(g, 'admin', '111111').code, 'admin_locked');
  assert.equal(countOf(g, LOCKED_TEXT), 1);
  assert.equal(invTexts(g).length, 1);
  assert.equal(g.props.get(ADM_D), '11');
  assert.deepEqual(failOf(g, ADM_F), { s: T0, n: 11, u: T0 + HOUR }, '막힌 동안 보낸 요청은 안 세요');
  g.setNow(T0 + HOUR);
  assert.deepEqual(adminTry(g, 'admin', ADMIN), { ok: true, now: T0 + HOUR }, '1시간 뒤');
});

// 관리자 비밀번호를 보는 기능을 보내요 → 답 객체(admin은 pin 칸, 그 밖은 admin_pin 칸)
const adminAsk = (g, op, pin, over) => post(g, op, op === 'admin' ? { pin } : { admin_pin: pin }, over);

test('admin: 틀린 req를 다시 보내면 비밀번호를 안 보고 처음 답 bad_admin_pin(backup_list도)', () => {
  for (const op of ['admin', 'backup_list']) {
    const g = world();
    const req = crypto.randomUUID();
    assert.equal(adminAsk(g, op, '111111', { req }).code, 'bad_admin_pin', op);
    const counts = () => [g.props.get(ADM_F), g.props.get(ADM_D)];
    const before = counts();
    for (const pin of ['000000', ADMIN, '582940']) assert.equal(adminAsk(g, op, pin, { req }).code, 'bad_admin_pin', op + ' ' + pin + '(맞는 비밀번호도)');
    assert.deepEqual(counts(), before, op + ': 횟수가 그대로');
    assert.equal(failOf(g, ADM_F).n, 1, op);
  }
});

test('admin: 다른 기능이 남긴 req는 새 요청이라 비밀번호를 보고 세요(backup_list도)', () => {
  for (const op of ['admin', 'backup_list']) {
    const g = world();
    tgOn(g);
    const a = crypto.randomUUID();
    assert.equal(post(g, 'alert', { code: 'disk_low', n: 9 }, { req: a }).sent, true);
    assert.equal(adminAsk(g, op, '111111', { req: a }).code, 'bad_admin_pin', op);
    assert.equal(g.props.get(ADM_D), '1', op + ': alert의 req를 빌려도 세요');
    const b = crypto.randomUUID();
    assert.equal(post(g, 'hello', {}, { server: OTHER, req: b }).code, 'not_active');
    assert.equal(adminAsk(g, op, '111111', { req: b }).code, 'bad_admin_pin', op);
    assert.equal(g.props.get(ADM_D), '2', op + ': not_active 알림 표시가 남은 req도 세요');
    const d = crypto.randomUUID();
    assert.equal(login(g, '김시험', '9999', { req: d }).code, 'bad_pin');
    assert.equal(adminAsk(g, op, '111111', { req: d }).code, 'bad_admin_pin', op);
    assert.equal(g.props.get(ADM_D), '3', op + ': login의 틀림 표시가 남은 req도 세요');
    const other = op === 'admin' ? 'backup_list' : 'admin';
    const e = crypto.randomUUID();
    assert.equal(adminAsk(g, other, '111111', { req: e }).code, 'bad_admin_pin', other);
    assert.equal(adminAsk(g, op, '111111', { req: e }).code, 'bad_admin_pin', op);
    assert.equal(g.props.get(ADM_D), '5', op + ': 관리자 비밀번호를 보는 다른 기능(' + other + ')의 틀림 표시도 새 요청');
    assert.equal(failOf(g, ADM_F).n, 5, op);
  }
});

test('admin: admin_locked 알림은 하루 3번까지', () => {
  const g = world();
  tgOn(g);
  const counts = [];
  for (let k = 0; k < 4; k++) {
    g.setNow(T0 + k * HOUR); // 14시·15시·16시·17시(같은 날): 앞의 막힘이 끝난 때
    lockAdmin(g);
    counts.push(countOf(g, LOCKED_TEXT));
  }
  assert.deepEqual(counts, [1, 2, 3, 3], '네 번째 막힘은 알림 없이 admin_locked');
  g.setNow(NEXT_DAY);
  lockAdmin(g);
  assert.equal(countOf(g, LOCKED_TEXT), 4, '다음 날 00:01 뒤의 막힘은 다시 알려요');
});

test('admin: 잠금이 바쁘면 한 요청은 1초까지만 기다려요', () => {
  const g = world();
  tgOn(g);
  g.setLockBusy(true);
  const waited = (fn) => used(g, fn).lockWait;
  let w = waited(() => assert.equal(post(g, 'admin', { pin: '111111' }).code, 'bad_admin_pin'));
  assert.ok(w <= 1000, '첫 틀림 ' + w + 'ms');
  for (let i = 2; i <= 10; i++) assert.equal(adminTry(g, 'admin', '111111').code, 'bad_admin_pin', i + '번째');
  w = waited(() => assert.equal(adminTry(g, 'admin', '111111').code, 'bad_admin_pin', '11번째'));
  assert.ok(w <= 1000, '11번째 틀림(막고 알려요) ' + w + 'ms');
  assert.deepEqual(failOf(g, ADM_F), { s: T0, n: 11, u: T0 + HOUR }, '잠금 없이도 막아요');
  assert.equal(g.props.get(ADM_D), '11');
  assert.equal(countOf(g, LOCKED_TEXT), 1);
  assert.equal(adminTry(g, 'admin', ADMIN).code, 'admin_locked');
});

test('admin: 출퇴근 관리자 화면은 안 잠기고 새 기기 알림도 안 가요', () => {
  const DEV = 'a1b2c3d4e5f60718';
  // 사장님 폰을 한 번 본 뒤예요(이때 폰 번호 없이 출퇴근 관리자 확인을 부르면 '사장님 화면 밖' 알림이 가요)
  const fresh = () => { const g = world(); tgOn(g); g.props.set('adminDevs', DEV); return g; };
  const untouched = (g, why) => {
    assert.deepEqual([...g.cache.keys()].filter((k) => k.startsWith('fail:') || k.startsWith('admdev:')), [], why);
    assert.equal(g.props.get('adminDevs'), DEV, why);
    for (const t of tgTexts(g)) assert.equal(t.includes('처음 보는 폰') || t.includes('사장님 화면 밖'), false, why + ': ' + t);
    // 출퇴근 관리자 화면이 열려요(이 확인은 그 자체로 '사장님 화면 밖' 알림을 보내서 맨 끝에 해요)
    assert.equal(g.gs.adminToday(ADMIN).role, 'admin', why);
  };
  const g = fresh();
  lockAdmin(g);
  untouched(g, '막힌 뒤');
  const h = fresh();
  assert.equal(adminTry(h, 'admin', ADMIN).ok, true);
  assert.equal(adminTry(h, 'claim', ADMIN).claimed, true);
  untouched(h, '맞는 admin·claim 뒤');
});

test('admin: 막혀도 다른 기능은 돼요', () => {
  const g = world();
  lockAdmin(g);
  assert.equal(post(g, 'hello').ok, true);
  assert.equal(login(g, '김시험', '0123').ok, true);
  assert.equal(post(g, 'roster').ok, true);
});

test('claim: 이 서버 번호를 지금 재고 서버로 적어요', () => {
  const g = world({ claim: false });
  assert.equal(adminTry(g, 'claim', '111111').code, 'bad_admin_pin');
  assert.equal(g.props.has('inv:active'), false, '틀린 값이면 안 바뀌어요');
  assert.equal(post(g, 'claim', { pin: ADMIN }).code, 'bad_request', 'claim의 비밀번호 칸은 admin_pin');
  assert.deepEqual(adminTry(g, 'claim', ADMIN), { ok: true, claimed: true, now: T0 });
  assert.equal(g.props.get('inv:active'), SERVER);
  assert.equal(g.props.get('inv:since'), String(T0));
  assert.deepEqual(JSON.parse(g.props.get('inv:seen')), { at: T0, epoch: EPOCH });
  // 같은 번호가 다시 해도 돼요(아무것도 다시 쓰지 않아요)
  g.setNow(T0 + 60000);
  let r;
  assert.equal(used(g, () => { r = adminTry(g, 'claim', ADMIN); }).propWrite, 0);
  assert.deepEqual(r, { ok: true, claimed: true, now: T0 + 60000 });
  assert.equal(g.props.get('inv:since'), String(T0));
  assert.deepEqual(JSON.parse(g.props.get('inv:seen')), { at: T0, epoch: EPOCH });
  assert.equal(adminTry(g, 'claim', '111111', { server: OTHER }).code, 'bad_admin_pin');
  assert.equal(g.props.get('inv:active'), SERVER, '다른 번호도 틀린 값이면 안 바뀌어요');
  // epoch 없이도 돼요(DB가 생기기 전의 새 PC). 판 번호는 null로 적어요
  const h = world({ claim: false });
  assert.equal(adminTry(h, 'claim', ADMIN, { epoch: undefined }).claimed, true);
  assert.deepEqual(JSON.parse(h.props.get('inv:seen')), { at: T0, epoch: null });
});

test('not_active: 아무도 안 정했으면 알림 없이 거절하고 admin·claim은 돼요', () => {
  const g = world({ claim: false });
  tgOn(g);
  assert.deepEqual(post(g, 'hello'), NOT, 'hello');
  assert.deepEqual(post(g, 'roster'), NOT, 'roster');
  assert.deepEqual(login(g, '김시험', '0123'), NOT, 'login');
  assert.deepEqual(post(g, 'today', { names: ['김시험'] }), NOT, 'today');
  assert.deepEqual(post(g, 'alert', { code: 'disk_low', n: 9 }), NOT, 'alert');
  assert.equal(invTexts(g).length, 0);
  assert.deepEqual(adminTry(g, 'admin', ADMIN), { ok: true, now: T0 });
  assert.deepEqual(adminTry(g, 'claim', ADMIN), { ok: true, claimed: true, now: T0 });
});

test('not_active: 다른 서버 번호는 hello까지 거절하고 다녀간 때를 안 바꿔요, 알림은 하루 2번', () => {
  const g = world();
  tgOn(g);
  // 한 시간 전의 다른 판 번호: 받아 준 hello라면 바로 고쳐 적었을 값이에요
  const seen = JSON.stringify({ at: T0 - HOUR, epoch: EPOCH2 });
  g.props.set('inv:seen', seen);
  const other = (over) => post(g, 'hello', {}, { server: OTHER, ...over });
  const req = crypto.randomUUID();
  assert.deepEqual(other({ req }), NOT);
  assert.equal(countOf(g, OTHER_TEXT), 1);
  for (let k = 0; k < 2; k++) assert.deepEqual(other({ req }), NOT, '같은 req');
  assert.equal(countOf(g, OTHER_TEXT), 1, '같은 req로 다시 보내면 안 세요');
  assert.deepEqual(other(), NOT);
  assert.deepEqual(other(), NOT);
  assert.equal(countOf(g, OTHER_TEXT), 2, '하루 2번까지');
  assert.equal(invTexts(g).length, 2);
  assert.equal(g.props.get('inv:seen'), seen);
  assert.deepEqual(adminTry(g, 'admin', ADMIN, { server: OTHER }), { ok: true, now: T0 });
});

test('not_active: 알림 표시는 제 것만 봐요(다른 표시가 남은 req는 새 요청)', () => {
  const g = world();
  tgOn(g);
  const req = crypto.randomUUID();
  assert.equal(login(g, '김시험', '9999', { req }).code, 'bad_pin');
  assert.deepEqual(login(g, '김시험', '9999', { req, server: OTHER }), NOT);
  assert.equal(countOf(g, OTHER_TEXT), 1, 'login의 틀림 표시가 남은 req도 알려요');
  assert.deepEqual(login(g, '김시험', '9999', { req, server: OTHER }), NOT);
  assert.equal(countOf(g, OTHER_TEXT), 1, '같은 req를 다시 보내면 안 알려요');
});

test('not_active: 알림이 오류를 내도 답은 not_active이고 기록을 안 남겨요', () => {
  const g = world();
  const lines = logs(g);
  g.gs.invTell_ = () => { throw new Error('boom'); }; // 알림 쪽(설정 읽기·속성)이 오류를 낸 때
  assert.deepEqual(post(g, 'hello', {}, { server: OTHER }), NOT);
  assert.deepEqual(lines, []);
});

test('not_active: 같은 서버 번호면 판 번호가 바뀌어도 받아요', () => {
  const g = world();
  tgOn(g);
  assert.equal(post(g, 'hello').ok, true); // 적어 둔 판 번호는 EPOCH
  assert.equal(post(g, 'roster', {}, { epoch: EPOCH2 }).ok, true);
  assert.equal(post(g, 'hello', {}, { epoch: EPOCH2 }).ok, true);
  assert.equal(invTexts(g).length, 0);
});

test('claim: 다른 PC가 정하면 예전 서버가 not_active가 돼요', () => {
  const g = world();
  assert.equal(post(g, 'hello').ok, true);
  g.props.set('inv:w', JSON.stringify({ down: true, down_at: T0, probe_at: T0, tun_at: 0 }));
  g.props.set('inv:st', JSON.stringify({ at: T0, sac: 'on', clock: 0, free: 5000 }));
  g.setNow(T0 + 60000);
  assert.deepEqual(adminTry(g, 'claim', ADMIN, { server: OTHER, epoch: EPOCH2 }), { ok: true, claimed: true, now: T0 + 60000 });
  assert.equal(g.props.get('inv:active'), OTHER);
  assert.equal(g.props.get('inv:since'), String(T0 + 60000));
  assert.deepEqual(JSON.parse(g.props.get('inv:seen')), { at: T0 + 60000, epoch: EPOCH2 }, 'OTHER가 보낸 판 번호');
  assert.equal(g.props.has('inv:w'), false);
  assert.equal(g.props.has('inv:st'), false, '새 PC가 옛 PC의 상태 값으로 알림을 받지 않게');
  assert.equal(post(g, 'hello').code, 'not_active', '예전 서버');
  assert.equal(post(g, 'hello', {}, { server: OTHER, epoch: EPOCH2 }).ok, true, '새 서버');
});

/* ───── 드라이브·backup_part·지우기: 사장님 드라이브 [재고 백업]에 조각 저장 ───── */

// 2026-12-04(world의 오늘)에 받을 수 있는 이름들
const DB_ID = 'db-20261204-030000-' + EPOCH;
const PH_ID = 'photos-20261204-031000';
const DELTA_A = 'delta-' + EPOCH + '-A', DELTA_B = 'delta-' + EPOCH + '-B';
const BYTES = 'inv:d:2026-12-04:bytes'; // 그날 받은 백업 바이트
const MB4 = 4194304;
const NO_OWNER = { ok: false, code: 'not_owner', msg: '사장님 드라이브의 폴더·파일이 아니에요.', now: T0 };
// n바이트 조각(fill로 채워요) · 조각의 SHA-256(Node crypto로 따로 계산해요)
const chunk = (n, fill = 1) => Buffer.alloc(n, fill);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
// backup_part를 보내요 → 답 객체. extra는 backup_part의 칸을, over는 봉투 칸을 바꿔요
const part = (g, id, seq, bytes, extra = {}, over = {}) =>
  post(g, 'backup_part', { backup_id: id, seq, sha256: sha(bytes), data: bytes.toString('base64'), ...extra }, over);
// parent(null이면 드라이브 맨 위) 바로 안의 휴지통에 없는 그 이름 폴더들
const dirs = (g, parent, name) => g.drive.folders.filter((x) => x.parent === (parent ? parent.id : null) && x.name === name && !x.trashed);
// 그 폴더 바로 안의 휴지통에 없는 파일들
const filesIn = (g, folder) => g.drive.files.filter((f) => f.parent === folder.id && !f.trashed);
// 목록에 정확히 하나 → 그것
const only = (list, why) => { assert.equal(list.length, 1, why); return list[0]; };

test('드라이브: [재고 백업]은 기억한 폴더 → 사장님 것 같은 이름 → 새로 만들기', () => {
  const g = world();
  assert.equal(part(g, DB_ID, 1, chunk(10)).ok, true);
  const root = only(dirs(g, null, '재고 백업'), '처음에는 드라이브 맨 위에 만들어요');
  assert.equal(g.props.get('inv:dir:backup'), root.id, '폴더 번호를 적어요');
  only(dirs(g, root, DB_ID), '백업 폴더는 그 안에');
  root.name = '재고 백업 (사장님)'; // 사장님이 이름을 바꿔도 기억한 폴더예요
  let r;
  const u = used(g, () => { r = part(g, DB_ID, 2, chunk(10)); });
  assert.equal(r.ok, true);
  assert.equal(u.propWrite, 1, '폴더 번호가 그대로면 다시 안 적어요(하루 양 한 칸만)');
  assert.equal(g.drive.folders.filter((x) => x.parent === null).length, 1, '다음 요청은 같은 폴더');
  assert.deepEqual(filesIn(g, only(dirs(g, root, DB_ID))).map((f) => f.name), ['part-00001', 'part-00002']);
  root.setTrashed(true); // 사장님이 폴더를 휴지통에 버림
  assert.equal(part(g, DB_ID, 3, chunk(10)).ok, true);
  const fresh = only(dirs(g, null, '재고 백업'), '휴지통 폴더 대신 새로 만들어요');
  assert.notEqual(fresh.id, root.id);
  assert.equal(g.props.get('inv:dir:backup'), fresh.id);
  assert.deepEqual(filesIn(g, only(dirs(g, fresh, DB_ID))).map((f) => f.name), ['part-00003']);
  // 사장님이 미리 만든 [재고 백업]은 그대로 써요
  const h = world();
  const made = h.drive.addFolder('재고 백업');
  assert.equal(part(h, DB_ID, 1, chunk(10)).ok, true);
  assert.equal(h.drive.folders.filter((x) => x.parent === null).length, 1);
  assert.equal(h.props.get('inv:dir:backup'), made.id);
  only(dirs(h, made, DB_ID));
});

test('드라이브: 남의 폴더·주인 확인이 안 되는 폴더는 안 써요', () => {
  // 기억한 폴더가 남의 것이면 버리고 사장님 폴더를 새로 만들어요
  const g = world();
  const other = g.drive.addFolder('재고 백업');
  other.owner = 'other@example.com';
  g.props.set('inv:dir:backup', other.id);
  assert.equal(part(g, DB_ID, 1, chunk(10)).ok, true);
  const mine = only(g.drive.folders.filter((x) => x.name === '재고 백업' && x !== other));
  assert.equal(g.props.get('inv:dir:backup'), mine.id);
  assert.deepEqual(g.drive.folders.filter((x) => x.parent === other.id), [], '남의 폴더 안에는 아무것도 안 만들어요');
  only(dirs(g, mine, DB_ID));
  // 같은 이름 폴더의 주인을 확인할 수 없으면 not_owner이고 새로 만들지도 않아요
  const h = world();
  h.drive.addFolder('재고 백업').ownerFail = true;
  for (let i = 1; i <= 5; i++) assert.deepEqual(part(h, DB_ID, i, chunk(10)), NO_OWNER, i + '번째');
  assert.equal(h.drive.folders.length, 1, '폴더 수가 안 늘어요');
  assert.equal(h.drive.files.length, 0);
  assert.equal(h.props.has('inv:dir:backup'), false);
  assert.equal(h.props.has(BYTES), false, '못 저장한 조각은 하루 양에 안 세요');
  // 사장님 메일을 못 읽으면 어느 폴더도 사장님 것인지 몰라요
  const k = world();
  k.drive.meFail = true;
  assert.deepEqual(part(k, DB_ID, 1, chunk(10)), NO_OWNER);
  assert.equal(k.drive.folders.length, 0);
});

test('드라이브: 같은 이름 조각에 남의 것이 섞였으면 not_owner이고 건드리지 않아요', () => {
  for (const mark of [{ owner: 'other@example.com' }, { ownerFail: true }]) {
    const g = world();
    const dir = g.drive.addFolder(DB_ID, g.drive.addFolder('재고 백업'));
    const theirs = Object.assign(g.drive.addFile('part-00001', dir, 'gp1 1 x', 'x'), mark);
    assert.deepEqual(part(g, DB_ID, 1, chunk(10)), NO_OWNER, JSON.stringify(mark));
    assert.deepEqual(g.drive.apiCalls, [], '지우려고 하지도 않아요');
    assert.deepEqual(filesIn(g, dir).map((f) => f.id), [theirs.id], '그대로 있어요');
    assert.equal(part(g, DB_ID, 2, chunk(10)).ok, true, '다른 조각은 돼요');
  }
});

test('드라이브: 휴지통에 있는 같은 이름 폴더·파일은 없는 것으로 봐요', () => {
  const g = world();
  const root = g.drive.addFolder('재고 백업');
  const binned = g.drive.addFolder(DB_ID, root);
  binned.trashed = true; // 사장님이 휴지통에 버린 같은 이름 백업 폴더
  assert.equal(part(g, DB_ID, 1, chunk(10)).ok, true);
  const dir = only(dirs(g, root, DB_ID), '휴지통 폴더 대신 새로 만들어요');
  assert.notEqual(dir.id, binned.id);
  assert.deepEqual(filesIn(g, binned), [], '휴지통 폴더에는 안 써요');
  // 휴지통에 있는 같은 이름 파일은 남의 것이어도 막지 않고, 지우려고 하지도 않아요
  const old = Object.assign(g.drive.addFile('part-00002', dir, '', 'x'), { trashed: true, owner: 'other@example.com' });
  const man = Object.assign(g.drive.addFile('manifest.json', dir, '', '{}'), { trashed: true });
  assert.equal(part(g, DB_ID, 2, chunk(10)).ok, true);
  assert.deepEqual(g.drive.apiCalls, []);
  assert.deepEqual([old, man].map((f) => [f.trashed, g.drive.files.includes(f)]), [[true, true], [true, true]], '그대로 휴지통에 있어요');
  assert.deepEqual(filesIn(g, dir).map((f) => f.name), ['part-00001', 'part-00002']);
});

test('드라이브: 백업 폴더를 찾기만 할 때는(create 거짓) 없는 폴더를 안 만들어요', () => {
  const g = world();
  const c = { all: {}, sp: g.gs.PropertiesService.getScriptProperties(), trashed: 0 };
  const db = g.gs.invBackupId_(DB_ID), ph = g.gs.invBackupId_(PH_ID);
  assert.equal(g.gs.invBackupDir_(c, db, DB_ID, false), null);
  assert.equal(g.gs.invBackupDir_(c, ph, PH_ID, false), null);
  assert.deepEqual(g.drive.folders.filter((x) => x.name !== '재고 백업'), [], '사진·백업 폴더를 안 만들어요');
  const made = g.gs.invBackupDir_(c, ph, PH_ID, true);
  assert.equal(made.name, PH_ID);
  assert.equal(g.gs.invBackupDir_(c, ph, PH_ID, false).getId(), made.id, '있으면 찾아요');
});

test('backup_part: 이름은 종류·날짜·판 번호·자리로 읽어요(invBackupId_)', () => {
  const { gs } = world();
  assert.deepEqual(plain(gs.invBackupId_(DB_ID)), { kind: 'full', date: '2026-12-04', epoch: EPOCH, slot: '' });
  assert.deepEqual(plain(gs.invBackupId_('delta-' + EPOCH2 + '-B')), { kind: 'delta', date: '', epoch: EPOCH2, slot: 'B' });
  assert.deepEqual(plain(gs.invBackupId_('photos-20250131-235959')), { kind: 'photos', date: '2025-01-31', epoch: '', slot: '' }, '날짜가 오늘인지는 안 봐요');
  for (const id of ['db-20261340-030000-' + EPOCH, 'photos-20260230-000000', 'db-20261204-030000-' + EPOCH.toUpperCase(),
    'photos-20261204-031000-' + EPOCH, 'delta-' + EPOCH, '', null, [DB_ID]]) assert.equal(gs.invBackupId_(id), null, JSON.stringify(id));
});

test('backup_part: 조각을 저장하고 seq·size를 답해요', () => {
  const g = world();
  const one = chunk(10, 1);
  assert.deepEqual(part(g, DB_ID, 1, one), { ok: true, seq: 1, size: 10, trashed: 0, now: T0 });
  const root = only(dirs(g, null, '재고 백업'));
  const dir = only(dirs(g, root, DB_ID));
  const f = only(filesIn(g, dir));
  assert.deepEqual([f.name, f.desc, f.bytes.equals(one)], ['part-00001', 'gp1 10 ' + sha(one), true]);
  assert.deepEqual(part(g, DB_ID, 12345, chunk(3, 9)), { ok: true, seq: 12345, size: 3, trashed: 0, now: T0 });
  assert.deepEqual(filesIn(g, dir).map((x) => x.name), ['part-00001', 'part-12345'], 'seq는 다섯 자리');
  // 사진 묶음은 [재고 백업]/사진/ 아래에 생겨요
  assert.equal(part(g, PH_ID, 1, chunk(10, 2)).ok, true);
  const photos = only(dirs(g, root, '사진'));
  assert.deepEqual(filesIn(g, only(dirs(g, photos, PH_ID))).map((x) => x.name), ['part-00001']);
  assert.deepEqual(dirs(g, root, PH_ID), [], '[재고 백업] 바로 아래가 아니에요');
  // 사진 폴더가 남의 것이면 photos 조각만 not_owner예요
  const h = world();
  const hroot = h.drive.addFolder('재고 백업');
  h.drive.addFolder('사진', hroot).owner = 'other@example.com';
  assert.deepEqual(part(h, PH_ID, 1, chunk(10)), NO_OWNER);
  assert.equal(h.drive.folders.some((x) => x.name === PH_ID), false, '남의 사진 폴더 안에는 안 만들어요');
  assert.equal(part(h, DB_ID, 1, chunk(10)).ok, true);
});

test('backup_part: 같은 (backup_id, seq)는 덮어써요', () => {
  const g = world();
  const a = chunk(10, 1), b = chunk(20, 2);
  assert.equal(part(g, DB_ID, 1, a).ok, true);
  assert.deepEqual(part(g, DB_ID, 1, b), { ok: true, seq: 1, size: 20, trashed: 0, now: T0 });
  const f = only(g.drive.files.filter((x) => x.name === 'part-00001'), '그 이름 파일은 하나');
  assert.deepEqual([f.desc, f.bytes.equals(b)], ['gp1 20 ' + sha(b), true]);
});

test('backup_part: 본문 상한은 5,657,944글자', () => {
  const g = world();
  const big = chunk(MB4, 3);
  const fields = { backup_id: DB_ID, seq: 1, sha256: sha(big), data: big.toString('base64') };
  assert.deepEqual(postLen(g, 'backup_part', fields, 5657944), { ok: true, seq: 1, size: MB4, trashed: 0, now: T0 });
  assert.equal(postLen(g, 'backup_part', fields, 5657945).code, 'bad_request');
});

test('backup_part: 해시가 다르면 bad_hash, base64가 아니거나 4MB를 넘으면 bad_request', () => {
  const g = world();
  const a = chunk(10, 1);
  assert.deepEqual(part(g, DB_ID, 1, a, { sha256: sha(chunk(10, 2)) }), { ok: false, code: 'bad_hash', msg: '조각이 받은 것과 달라요.', now: T0 });
  const BAD = { ok: false, code: 'bad_request', msg: '요청 모양이 틀려요.', now: T0 };
  const tries = {
    'data @@@': () => part(g, DB_ID, 1, a, { data: '@@@' }),
    '빈 data': () => part(g, DB_ID, 1, a, { data: '' }),
    '채움 글자를 뺀 data(길이가 4의 배수가 아님)': () => part(g, DB_ID, 1, a, { data: a.toString('base64').replace(/=+$/, '') }),
    '4,194,305바이트': () => part(g, DB_ID, 1, chunk(MB4 + 1)),
    'seq 0': () => part(g, DB_ID, 0, a),
    'seq 1.5': () => part(g, DB_ID, 1.5, a),
    'seq 100000': () => part(g, DB_ID, 100000, a),
    'sha256 63자': () => part(g, DB_ID, 1, a, { sha256: sha(a).slice(1) }),
    'sha256 대문자': () => part(g, DB_ID, 1, a, { sha256: sha(a).toUpperCase() }),
  };
  for (const [why, send] of Object.entries(tries)) assert.deepEqual(send(), BAD, why);
  assert.equal(g.drive.folders.length + g.drive.files.length, 0, '틀린 조각은 폴더도 파일도 안 만들어요');
  assert.equal(g.props.has(BYTES), false, '하루 양에도 안 세요');
  assert.deepEqual(part(g, DB_ID, 99999, chunk(MB4, 5)), { ok: true, seq: 99999, size: MB4, trashed: 0, now: T0 }, '4,194,304바이트·seq 99999는 돼요');
});

test('backup_part: 이름·날짜·판 번호가 안 맞으면 bad_backup_id', () => {
  const g = world();
  const a = chunk(10);
  const NO = { ok: false, code: 'bad_backup_id', msg: '백업 이름이 규칙과 달라요.', now: T0 };
  for (const id of [
    'db-20261202-030000-' + EPOCH, 'photos-20261202-031000', // 그제
    'db-20261205-030000-' + EPOCH, 'photos-20261205-031000', // 내일
    'db-20261340-030000-' + EPOCH, // 없는 날짜
    'db-20261204-256000-' + EPOCH, // 없는 시각
    'db-20261204-030000-' + EPOCH2, 'delta-' + EPOCH2 + '-A', 'delta-' + EPOCH2 + '-B', // 봉투와 다른 판 번호
    'delta-' + EPOCH + '-C', '../x', 'db-20261204-030000-' + EPOCH + '/x', [DB_ID],
  ]) assert.deepEqual(part(g, id, 1, a), NO, JSON.stringify(id));
  assert.equal(g.drive.folders.length, 0, '폴더를 안 만들어요');
  for (const id of ['db-20261203-030000-' + EPOCH, 'photos-20261203-031000', DELTA_A, DELTA_B]) assert.equal(part(g, id, 1, a).ok, true, id + '(어제·두 자리)');
});

test('backup_part: 하루 300MB를 넘으면 quota_day, 같은 req는 한 번만 세요', () => {
  const g = world();
  g.props.set(BYTES, '314572790');
  assert.deepEqual(part(g, DB_ID, 1, chunk(11)), { ok: false, code: 'quota_day', msg: '오늘 받을 수 있는 백업 양을 넘었어요.', now: T0 });
  assert.equal(g.props.get(BYTES), '314572790');
  assert.equal(g.drive.folders.length + g.drive.files.length, 0, '넘으면 폴더도 파일도 안 만들어요');
  const req = crypto.randomUUID();
  assert.equal(part(g, DB_ID, 1, chunk(10), {}, { req }).ok, true);
  assert.equal(g.props.get(BYTES), '314572800', '딱 300MB까지는 돼요');
  assert.equal(part(g, DB_ID, 1, chunk(10), {}, { req }).ok, true, '같은 req를 다시 보내면 세지 않아서 상한에도 안 걸려요');
  assert.equal(g.props.get(BYTES), '314572800', '두 번 보내도 한 번만 더해요');
  assert.equal(part(g, DB_ID, 2, chunk(1)).code, 'quota_day', '새 req는 1바이트도 안 돼요');
  g.setNow(NEXT_DAY);
  assert.equal(part(g, DB_ID, 2, chunk(10)).ok, true, '다음 날 00:01');
  assert.equal(g.props.get('inv:d:2026-12-05:bytes'), '10');
  assert.equal(g.props.get(BYTES), '314572800');
});

test('backup_part: 같은 req를 다시 보내면 처음 답이고 드라이브에 쓰지도 세지도 않아요', () => {
  const g = world();
  const req = crypto.randomUUID();
  assert.deepEqual(part(g, DB_ID, 1, chunk(10, 1), {}, { req }), { ok: true, seq: 1, size: 10, trashed: 0, now: T0 });
  const dir = only(dirs(g, only(dirs(g, null, '재고 백업')), DB_ID));
  g.setNow(T0 + 60000);
  let again;
  const u = used(g, () => { again = part(g, DB_ID, 2, chunk(20, 7), {}, { req }); });
  assert.deepEqual(again, { ok: true, seq: 1, size: 10, trashed: 0, now: T0 + 60000 }, '본문이 달라도 처음 답');
  assert.deepEqual([u.drive, u.propWrite], [0, 0], '드라이브에 안 쓰고 하루 양도 안 세요');
  assert.equal(g.props.get(BYTES), '10');
  const f = only(filesIn(g, dir), '조각은 처음 것 하나');
  assert.deepEqual([f.name, f.bytes.equals(chunk(10, 1))], ['part-00001', true]);
  // 다른 기능이 남긴 req는 새 요청이에요
  const l = crypto.randomUUID();
  assert.equal(login(g, '김시험', '9999', { req: l }).code, 'bad_pin');
  assert.deepEqual(part(g, DB_ID, 3, chunk(5, 3), {}, { req: l }), { ok: true, seq: 3, size: 5, trashed: 0, now: T0 + 60000 });
  assert.equal(g.props.get(BYTES), '15', 'login의 req를 빌려도 세요');
  g.props.set(BYTES, '314572800');
  const q = crypto.randomUUID();
  assert.equal(login(g, '김시험', '9999', { req: q }).code, 'bad_pin');
  assert.equal(part(g, DB_ID, 4, chunk(1), {}, { req: q }).code, 'quota_day', '빌린 req도 상한에 걸려요');
});

test('backup_part: 다 모인 자리를 다시 쓰면 그 자리의 manifest.json부터 지워요', () => {
  const g = world();
  const root = g.drive.addFolder('재고 백업');
  // 다 모인 백업 폴더: 설명 gp1 …, 조각 하나와 manifest.json
  const done = (id) => {
    const d = g.drive.addFolder(id, root);
    d.desc = 'gp1 {}';
    g.drive.addFile('part-00001', d, 'gp1 1 ' + sha(chunk(1)), chunk(1));
    g.drive.addFile('manifest.json', d, '', '{}');
    return d;
  };
  const a = done(DELTA_A), b = done(DELTA_B);
  assert.equal(part(g, DELTA_A, 2, chunk(10)).ok, true);
  assert.equal(a.desc, '', '설명을 비워요');
  assert.deepEqual(filesIn(g, a).map((f) => f.name), ['part-00001', 'part-00002']);
  assert.equal(b.desc, 'gp1 {}', '다른 자리는 그대로');
  assert.deepEqual(filesIn(g, b).map((f) => f.name), ['part-00001', 'manifest.json']);
  // 쓰다 끊겨 manifest.json만 남았거나 설명만 남은 자리도 지워요
  b.desc = '';
  assert.equal(part(g, DELTA_B, 2, chunk(10)).ok, true);
  assert.deepEqual(filesIn(g, b).map((f) => f.name), ['part-00001', 'part-00002']);
  const c = g.drive.addFolder(DB_ID, root);
  c.desc = 'gp1 {"parts":1}';
  assert.equal(part(g, DB_ID, 1, chunk(10)).ok, true);
  assert.equal(c.desc, '');
});

test('지우기: 아주 지우기가 안 되면 휴지통으로 보내고 답에 알려요', () => {
  for (const [mode, trashed] of [['ok', 0], ['deny', 1], ['throw', 1]]) {
    const g = world();
    assert.equal(part(g, DB_ID, 1, chunk(10, 1)).ok, true);
    const old = only(g.drive.files.filter((f) => f.name === 'part-00001'));
    g.drive.apiDelete = mode;
    assert.deepEqual(part(g, DB_ID, 1, chunk(10, 2)), { ok: true, seq: 1, size: 10, trashed, now: T0 }, mode);
    assert.deepEqual(g.drive.apiCalls, [old.id], mode + ': 드라이브 API로 먼저 아주 지워 봐요');
    if (mode === 'ok') assert.equal(g.drive.files.includes(old), false, '목록에서 없어져요');
    else assert.equal(old.trashed, true, mode + ': 휴지통으로 보내요');
    assert.ok(only(filesIn(g, only(dirs(g, only(dirs(g, null, '재고 백업')), DB_ID)))).bytes.equals(chunk(10, 2)), mode + ': 새 조각');
  }
  // 이미 없는 것(404)은 지운 것으로 봐요
  const g = world();
  const gone = g.drive.addFile('part-00001', null, '', 'x');
  g.drive.files.splice(g.drive.files.indexOf(gone), 1); // 다른 곳에서 이미 아주 지워짐
  const c = { trashed: 0 };
  g.gs.invDelete_(c, gone);
  assert.deepEqual([g.drive.apiCalls, gone.trashed, c.trashed], [[gone.id], false, 0]);
  // 200도 지운 것으로 봐요(드라이브 API는 보통 204로 답해요)
  const fetch = g.gs.UrlFetchApp.fetch;
  g.gs.UrlFetchApp.fetch = (url, opts) => { fetch(url, opts); return { getResponseCode: () => 200 }; };
  const one = g.drive.addFile('part-00002', null, '', 'x');
  g.gs.invDelete_(c, one);
  assert.deepEqual([g.drive.files.includes(one), one.trashed, c.trashed], [false, false, 0]);
});

test('backup_part: 드라이브가 오류면 internal이고 잠금을 잡은 채 드라이브를 부르지 않아요', () => {
  const g = world();
  const lines = logs(g);
  g.drive.fail = 'boom';
  assert.deepEqual(part(g, DB_ID, 1, chunk(10)), { ok: false, code: 'internal', msg: '출퇴근 쪽에서 오류가 났어요.', now: T0 });
  assert.deepEqual(lines, ['[inv] backup_part: boom']);
  assert.equal(g.props.has(BYTES), false, '못 저장한 조각은 하루 양에 안 세요');
  g.drive.fail = '';
  assert.equal(part(g, DB_ID, 1, chunk(10, 1)).ok, true);
  let r;
  const u = used(g, () => { r = part(g, DB_ID, 1, chunk(10, 2)); }); // 덮어쓰기: 옛 조각을 드라이브 API로 지워요
  assert.equal(r.ok, true);
  assert.ok(u.drive > 0 && u.fetch === 1 && u.lock === 1, JSON.stringify(u));
  assert.equal(u.driveInLock, 0);
  assert.equal(u.fetchInLock, 0);
});

/* ───── backup_done·정리·backup_list·backup_get: 다 모인 백업, 날짜로 정리, 되살리기 ───── */

const OLD_EP = '3e'.repeat(16); // 정리 시험의 옛 판 번호
// id의 조각들과 맞는 manifest(약속 4-7의 칸 열세 개). 만든 때는 1분 전
const manifestOf = (id, parts, epoch = EPOCH) => {
  const kind = id.startsWith('db-') ? 'full' : id.startsWith('delta-') ? 'delta' : 'photos';
  return {
    v: 1, kind, backup_id: id, epoch, server: SERVER, server_version: '0.1.0', schema_version: 1,
    created_at: T0 - 60000, chg_max: kind === 'photos' ? null : 42, base_backup_id: kind === 'delta' ? DB_ID : null,
    parts: parts.map((b, i) => ({ seq: i + 1, size: b.length, sha256: sha(b) })),
    total_size: parts.reduce((s, b) => s + b.length, 0), sha256: sha(Buffer.concat(parts)),
  };
};
// 조각들을 seq 1부터 backup_part로 보내요 → 그 조각들과 맞는 manifest. over는 봉투 칸을 바꿔요(다른 판 번호 등)
const sendBackup = (g, id, parts, over = {}) => {
  parts.forEach((b, i) => assert.equal(part(g, id, i + 1, b, {}, over).ok, true, id + ' 조각 ' + (i + 1)));
  return manifestOf(id, parts, over.epoch || EPOCH);
};
// backup_done을 보내요 → 답 객체
const finish = (g, id, manifest, over = {}) => post(g, 'backup_done', { backup_id: id, manifest }, over);
// 백업 폴더 하나: [재고 백업]/id, photos는 [재고 백업]/사진/id
const dirOf = (g, id) => {
  const root = only(dirs(g, null, '재고 백업'));
  return only(dirs(g, id.startsWith('photos-') ? only(dirs(g, root, '사진')) : root, id), id);
};
// 그 폴더의 휴지통에 없는 manifest.json들
const manifests = (g, dir) => filesIn(g, dir).filter((f) => f.name === 'manifest.json');
// 백업 폴더를 미리 넣어요. 설명이 gp1 …이면 다 모인 것, ''이면 다 모이지 않은 것
const GP1 = 'gp1 {"created_at":0,"total_size":1,"parts":1,"chg_max":null,"base_backup_id":null}';
const oldDir = (g, parent, id, desc = GP1) => { const d = g.drive.addFolder(id, parent); d.desc = desc; return d; };
// 바로 안의 휴지통에 없는 폴더 이름들(이름 순)
const liveDirs = (g, parent) => g.drive.folders.filter((x) => x.parent === parent.id && !x.trashed).map((x) => x.name).sort();
// 2026-12-04의 [재고 백업]에 미리 넣는 옛 백업들 → {root, photos}
const oldBackups = (g) => {
  const root = g.drive.addFolder('재고 백업');
  const photos = g.drive.addFolder('사진', root);
  for (const id of [
    'db-20261104-030000-' + EPOCH, // 30일 전: 매일 것으로 남아요
    'db-20261103-030000-' + EPOCH, // 31일 전이고 11월의 첫 것이 아니에요
    'db-20261101-030000-' + OLD_EP, // 11월의 첫 것(판 번호는 안 가려요)
    'db-20251201-030000-' + EPOCH, // 12달 전 달의 첫 것
    'db-20251101-030000-' + EPOCH, // 13달 전 달의 첫 것
    'db-20261005-030000-' + EPOCH, // 10월의 첫 다 모인 것
    'db-20261009-030000-' + EPOCH,
  ]) oldDir(g, root, id);
  oldDir(g, root, 'db-20261002-030000-' + EPOCH, ''); // 이름으로는 10월의 첫 것이지만 다 모이지 않았어요(설명 없음)
  oldDir(g, photos, 'photos-20261120-031000'); // 14일 전
  oldDir(g, photos, 'photos-20261119-031000'); // 15일 전
  // delta는 안의 파일이 만들어진 때로 봐요
  g.drive.addFile('part-00001', oldDir(g, root, 'delta-' + OLD_EP + '-A'), 'gp1 1 x', 'x').created = T0 - 31 * DAY;
  g.drive.addFile('part-00001', oldDir(g, root, 'delta-' + OLD_EP + '-B'), 'gp1 1 x', 'x').created = T0 - 29 * DAY;
  g.drive.addFolder('내 자료', root); // 사장님이 넣은 폴더
  return { root, photos };
};

test('backup_done: 조각이 다 맞으면 manifest.json을 쓰고 parts·total_size를 답해요', () => {
  const g = world();
  g.props.set('inv:full', '123');
  const m = sendBackup(g, DB_ID, [chunk(10, 1), chunk(20, 2)]);
  assert.deepEqual(finish(g, DB_ID, m), { ok: true, parts: 2, total_size: 30, pruned: 0, trashed: 0, now: T0 });
  const dir = dirOf(g, DB_ID);
  assert.deepEqual(JSON.parse(only(manifests(g, dir)).bytes.toString('utf8')), m, '보낸 manifest 그대로');
  assert.equal(dir.desc, `gp1 {"created_at":${T0 - 60000},"total_size":30,"parts":2,"chg_max":42,"base_backup_id":null}`);
  assert.deepEqual(filesIn(g, dir).map((f) => f.name), ['part-00001', 'part-00002', 'manifest.json'], '조각은 그대로');
  assert.equal(g.props.get('inv:full'), String(T0), 'full이면 다 모인 때를 적어요');
  // delta·photos는 inv:full을 안 바꿔요
  g.props.set('inv:full', '123');
  const d = sendBackup(g, DELTA_A, [chunk(7, 3)]);
  assert.deepEqual(finish(g, DELTA_A, d), { ok: true, parts: 1, total_size: 7, pruned: 0, trashed: 0, now: T0 });
  assert.equal(dirOf(g, DELTA_A).desc, `gp1 {"created_at":${T0 - 60000},"total_size":7,"parts":1,"chg_max":42,"base_backup_id":"${DB_ID}"}`);
  const p = sendBackup(g, PH_ID, [chunk(5, 4), chunk(6, 5)]);
  assert.deepEqual(finish(g, PH_ID, p), { ok: true, parts: 2, total_size: 11, pruned: 0, trashed: 0, now: T0 });
  assert.deepEqual(JSON.parse(only(manifests(g, dirOf(g, PH_ID))).bytes.toString('utf8')), p);
  assert.equal(dirOf(g, PH_ID).desc, `gp1 {"created_at":${T0 - 60000},"total_size":11,"parts":2,"chg_max":null,"base_backup_id":null}`);
  assert.equal(g.props.get('inv:full'), '123');
  // 다시 보내도 manifest.json은 하나예요
  assert.equal(finish(g, DB_ID, m).ok, true);
  only(manifests(g, dir), '다시 보내도 하나');
});

test('backup_done: 조각이 덜 왔으면 parts_missing과 missing[]', () => {
  const g = world();
  const a = chunk(10, 1), b = chunk(20, 2), c = chunk(30, 3);
  assert.equal(part(g, DB_ID, 1, a).ok, true);
  assert.equal(part(g, DB_ID, 3, c).ok, true);
  const m = manifestOf(DB_ID, [a, b, c]);
  const MISS = (missing) => ({ ok: false, code: 'parts_missing', msg: '조각이 덜 왔어요.', missing, now: T0 });
  assert.deepEqual(finish(g, DB_ID, m), MISS([2]));
  const wrong = { ...m, parts: [{ ...m.parts[0], sha256: sha(b) }, m.parts[1], m.parts[2]] };
  assert.deepEqual(finish(g, DB_ID, wrong), MISS([2]), '덜 온 것을 해시보다 먼저 봐요');
  const dir = dirOf(g, DB_ID);
  assert.deepEqual(manifests(g, dir), [], 'manifest.json을 안 써요');
  assert.equal(dir.desc, '', '다 모인 것으로 안 적어요');
  assert.equal(g.props.has('inv:full'), false);
  // 폴더가 아예 없으면 전부예요(폴더를 만들지 않아요)
  const y = 'db-20261203-030000-' + EPOCH;
  assert.deepEqual(finish(g, y, manifestOf(y, [a, b, c])), MISS([1, 2, 3]));
  assert.deepEqual(finish(g, PH_ID, manifestOf(PH_ID, [a])), MISS([1]), '사진 폴더가 없어도');
  const root = only(dirs(g, null, '재고 백업'));
  assert.deepEqual([dirs(g, root, y), dirs(g, root, '사진')], [[], []]);
  assert.equal(part(g, DB_ID, 2, b).ok, true);
  assert.equal(finish(g, DB_ID, m).ok, true, '마저 오면 돼요');
});

test('backup_done: 크기·해시가 받은 것과 다르면 bad_hash', () => {
  const g = world();
  const a = chunk(10, 1), b = chunk(20, 2);
  const m = sendBackup(g, DB_ID, [a, b]);
  const [p1, p2] = m.parts;
  const HASH = { ok: false, code: 'bad_hash', msg: '조각이 받은 것과 달라요.', now: T0 };
  assert.deepEqual(finish(g, DB_ID, { ...m, parts: [{ ...p1, sha256: sha(b) }, p2] }), HASH, '첫 조각의 sha256');
  assert.deepEqual(finish(g, DB_ID, { ...m, parts: [{ ...p1, size: 11 }, p2], total_size: 31 }), HASH, '첫 조각의 size');
  assert.deepEqual(finish(g, DB_ID, { ...m, parts: [p1, { ...p2, sha256: sha(a) }] }), HASH, '둘째 조각의 sha256');
  assert.deepEqual(manifests(g, dirOf(g, DB_ID)), []);
  assert.equal(finish(g, DB_ID, m).ok, true, '맞는 manifest는 돼요');
});

test('backup_done: 같은 이름 조각이 둘이면 덜 온 것으로 봐요', () => {
  const g = world();
  const a = chunk(10, 1);
  const m = sendBackup(g, DB_ID, [a, chunk(20, 2)]);
  const dir = dirOf(g, DB_ID);
  g.drive.addFile('part-00001', dir, 'gp1 10 ' + sha(a), a); // 다시 보낸 조각이 겹쳐 같은 이름이 둘
  assert.deepEqual(finish(g, DB_ID, m), { ok: false, code: 'parts_missing', msg: '조각이 덜 왔어요.', missing: [1], now: T0 });
  assert.deepEqual(manifests(g, dir), []);
  assert.equal(dir.desc, '');
});

test('backup_done: manifest의 종류·이름·판 번호가 안 맞으면 bad_backup_id, 모양이 틀리면 bad_request', () => {
  const g = world();
  const a = chunk(10, 1), b = chunk(20, 2);
  const m = sendBackup(g, DB_ID, [a, b]);
  const d = sendBackup(g, DELTA_A, [a]);
  const NO = { ok: false, code: 'bad_backup_id', msg: '백업 이름이 규칙과 달라요.', now: T0 };
  const BAD = { ok: false, code: 'bad_request', msg: '요청 모양이 틀려요.', now: T0 };
  const OLD_ID = 'db-20261202-030000-' + EPOCH; // 그제
  for (const [why, id, man] of [
    ['kind가 delta인 db- 이름', DB_ID, { ...m, kind: 'delta' }],
    ['manifest.backup_id가 다른 이름', DB_ID, { ...m, backup_id: 'db-20261204-040000-' + EPOCH }],
    ['manifest.epoch이 EPOCH2', DB_ID, { ...m, epoch: EPOCH2 }],
    ['그제 날짜 이름', OLD_ID, { ...m, backup_id: OLD_ID }],
    ['꼴이 틀린 이름', '../x', { ...m, backup_id: '../x' }],
  ]) assert.deepEqual(finish(g, id, man), NO, why);
  const without = (k) => { const x = { ...m }; delete x[k]; return x; };
  const sized = (len) => {
    const x = { ...m, pad: '' };
    x.pad = 'x'.repeat(len - JSON.stringify(x).length);
    assert.equal(JSON.stringify(x).length, len);
    return x;
  };
  const row = (i, over) => m.parts.map((p, k) => (k === i ? { ...p, ...over } : p));
  for (const [why, man] of [
    ['v 2', { ...m, v: 2 }],
    ['parts []', { ...m, parts: [], total_size: 0 }],
    ['total_size가 합과 다름', { ...m, total_size: 31 }],
    ['delta가 아닌데 base_backup_id', { ...m, base_backup_id: DB_ID }],
    ['manifest 262,145글자', sized(262145)],
    ['sha256 칸 없음', without('sha256')],
    ['server가 OTHER', { ...m, server: OTHER }],
    ['server_version 칸 없음', without('server_version')],
    ["schema_version이 '1'", { ...m, schema_version: '1' }],
    // 약속 4-7의 나머지 규칙
    ['seq가 겹침', { ...m, parts: row(1, { seq: 1 }) }],
    ['seq 0', { ...m, parts: row(0, { seq: 0 }) }],
    ['seq 100000', { ...m, parts: row(0, { seq: 100000 }) }],
    ['size 0', { ...m, parts: row(0, { size: 0 }), total_size: 20 }],
    ['size 4,194,305', { ...m, parts: row(0, { size: MB4 + 1 }), total_size: MB4 + 21 }],
    ['조각 sha256 63자', { ...m, parts: row(0, { sha256: sha(a).slice(1) }) }],
    ['조각 줄이 null', { ...m, parts: [null, m.parts[1]] }],
    ['created_at 1.5', { ...m, created_at: 1.5 }],
    ['chg_max 칸 없음', without('chg_max')],
    ["chg_max '42'", { ...m, chg_max: '42' }],
    ['base_backup_id 칸 없음', without('base_backup_id')],
    ['server_version 41자', { ...m, server_version: 'v'.repeat(41) }],
    ['sha256 대문자', { ...m, sha256: m.sha256.toUpperCase() }],
    ['manifest 칸 없음', undefined],
    ['manifest가 null', null],
    ['manifest가 배열', [m]],
    ['manifest가 글', JSON.stringify(m)],
  ]) assert.deepEqual(finish(g, DB_ID, man), BAD, why);
  for (const [why, man] of [['delta인데 base_backup_id가 null', { ...d, base_backup_id: null }], ['delta인데 base_backup_id가 photos 이름', { ...d, base_backup_id: PH_ID }]]) {
    assert.deepEqual(finish(g, DELTA_A, man), BAD, why);
  }
  // JSON의 1e400처럼 끝이 없는 수는 정수가 아니에요
  for (const k of ['created_at', 'chg_max', 'schema_version']) {
    const body = JSON.stringify(envelope('backup_done', { backup_id: DB_ID, manifest: { ...m, [k]: 7 } })).replace(`"${k}":7,`, `"${k}":1e400,`);
    assert.ok(body.includes('1e400'));
    assert.deepEqual(raw(g, body), BAD, k + ' 1e400');
  }
  assert.deepEqual([manifests(g, dirOf(g, DB_ID)), manifests(g, dirOf(g, DELTA_A))], [[], []], '아무것도 안 써요');
  assert.equal(finish(g, DB_ID, sized(262144)).ok, true, '262,144글자까지는 돼요(모르는 칸은 그대로 둬요)');
  assert.equal(finish(g, DB_ID, { ...m, server_version: 'v'.repeat(40), chg_max: null }).ok, true, 'server_version 40자·chg_max null은 돼요');
});

test('backup_done: 본문 상한은 327,680글자', () => {
  const g = world();
  const fields = { backup_id: DB_ID, manifest: manifestOf(DB_ID, [chunk(10)]) };
  assert.deepEqual(postLen(g, 'backup_done', fields, 327680), { ok: false, code: 'parts_missing', msg: '조각이 덜 왔어요.', missing: [1], now: T0 });
  assert.deepEqual(postLen(g, 'backup_done', fields, 327681), { ok: false, code: 'bad_request', msg: '요청 모양이 틀려요.', now: T0 });
});

test('backup_done: 조각 내용을 다시 읽지 않고 남은 옛 조각을 지워요', () => {
  const g = world();
  assert.equal(part(g, DB_ID, 2, chunk(30, 9)).ok, true); // 먼저 보냈던 옛 조각
  const m = sendBackup(g, DB_ID, [chunk(10, 1)]);
  const dir = dirOf(g, DB_ID);
  const old = only(filesIn(g, dir).filter((f) => f.name === 'part-00002'));
  g.drive.addFile('part-00003', dir, '', 'x').trashed = true; // 휴지통에 있는 옛 조각은 지우려고 하지도 않아요
  const reads = g.drive.blobReads;
  assert.deepEqual(finish(g, DB_ID, m), { ok: true, parts: 1, total_size: 10, pruned: 0, trashed: 0, now: T0 });
  assert.equal(g.drive.blobReads, reads, '조각 내용을 안 읽어요');
  assert.deepEqual(filesIn(g, dir).map((f) => f.name), ['part-00001', 'manifest.json']);
  assert.deepEqual(g.drive.apiCalls, [old.id], '옛 조각은 드라이브 API로 아주 지워요');
});

test('정리: 날짜로만 지워요', () => {
  // 남는 것(오늘 백업 말고)
  const KEEP = [
    'db-20261104-030000-' + EPOCH, 'db-20261101-030000-' + OLD_EP, 'db-20251201-030000-' + EPOCH, 'db-20261005-030000-' + EPOCH,
    'delta-' + OLD_EP + '-B', '내 자료', '사진',
  ];
  const g = world();
  const { root, photos } = oldBackups(g);
  const m = sendBackup(g, DB_ID, [chunk(10)]);
  assert.deepEqual(finish(g, DB_ID, m), { ok: true, parts: 1, total_size: 10, pruned: 6, trashed: 0, now: T0 });
  assert.deepEqual(liveDirs(g, root), [...KEEP, DB_ID].sort());
  assert.deepEqual(liveDirs(g, photos), ['photos-20261120-031000']);
  assert.equal(g.drive.apiCalls.length, 6, '드라이브 API로 아주 지워요');
  // photos의 backup_done도 똑같이 정리해요
  const h = world();
  const hb = oldBackups(h);
  assert.equal(finish(h, PH_ID, sendBackup(h, PH_ID, [chunk(10)])).pruned, 6);
  assert.deepEqual([liveDirs(h, hb.root), liveDirs(h, hb.photos)], [[...KEEP].sort(), ['photos-20261120-031000', PH_ID].sort()]);
});

test('정리: delta의 backup_done은 정리하지 않아요', () => {
  const g = world();
  const { root, photos } = oldBackups(g);
  const before = [liveDirs(g, root), liveDirs(g, photos)];
  const m = sendBackup(g, DELTA_A, [chunk(10)]);
  assert.deepEqual(finish(g, DELTA_A, m), { ok: true, parts: 1, total_size: 10, pruned: 0, trashed: 0, now: T0 });
  assert.deepEqual([liveDirs(g, root), liveDirs(g, photos)], [[...before[0], DELTA_A].sort(), before[1]], '옛 폴더가 모두 남아요');
  assert.deepEqual(g.drive.apiCalls, []);
  // 드라이브 부르기가 [재고 백업]의 폴더 수에 따라 늘지 않아요
  const cost = (n) => {
    const h = world();
    const hroot = h.drive.addFolder('재고 백업');
    for (let i = 0; i < n; i++) oldDir(h, hroot, 'db-' + new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10).replace(/-/g, '') + '-030000-' + EPOCH);
    const hm = sendBackup(h, DELTA_A, [chunk(10)]);
    let r;
    const u = used(h, () => { r = finish(h, DELTA_A, hm); });
    assert.equal(r.pruned, 0);
    return u.drive;
  };
  assert.equal(cost(40), cost(0));
});

test('정리: 개수로는 안 지워요', () => {
  const g = world();
  const root = g.drive.addFolder('재고 백업');
  const photos = g.drive.addFolder('사진', root);
  const keep = ['db-20261110-030000-' + EPOCH, 'db-20261120-030000-' + EPOCH2, 'db-20261201-030000-' + EPOCH];
  keep.forEach((id) => oldDir(g, root, id));
  oldDir(g, photos, 'photos-20261125-031000');
  g.drive.addFile('part-00001', oldDir(g, root, DELTA_B), 'gp1 1 x', 'x').created = T0 - 10 * DAY;
  // 오늘·어제 이름의 백업 100개
  for (let i = 0; i < 50; i++) for (const day of ['20261204', '20261203']) oldDir(g, root, `db-${day}-00${String(i).padStart(2, '0')}00-${EPOCH}`);
  const m = sendBackup(g, DB_ID, [chunk(10)]);
  assert.equal(finish(g, DB_ID, m).pruned, 0);
  for (const id of [...keep, DELTA_B]) only(dirs(g, root, id), id);
  assert.deepEqual(liveDirs(g, photos), ['photos-20261125-031000']);
  assert.equal(liveDirs(g, root).length, 100 + keep.length + 3, '100개·30일 안의 옛 백업·delta·사진·오늘 것');
});

test('정리: 한 번에 20개까지, 실패해도 backup_done은 성공', () => {
  const g = world();
  const root = g.drive.addFolder('재고 백업');
  // 18달 전 달의 25개: 그달의 첫 것도 12달이 지나서 다 지울 것이에요
  const old = Array.from({ length: 25 }, (_, i) => `db-202506${String(i + 1).padStart(2, '0')}-030000-${EPOCH}`);
  old.forEach((id) => oldDir(g, root, id));
  assert.equal(finish(g, DB_ID, sendBackup(g, DB_ID, [chunk(10)])).pruned, 20);
  assert.deepEqual(liveDirs(g, root).filter((n) => n.startsWith('db-2025')), old.slice(20), '오래된 이름부터 지워요');
  const next = 'db-20261204-040000-' + EPOCH;
  assert.equal(finish(g, next, sendBackup(g, next, [chunk(10)])).pruned, 5, '남은 것은 다음 전체 백업에서');
  assert.deepEqual(liveDirs(g, root), [DB_ID, next]);
  // 아주 지우기가 안 되면 휴지통으로 보내고 trashed로 알려요
  const k = world();
  const kroot = k.drive.addFolder('재고 백업');
  const two = [oldDir(k, kroot, old[0]), oldDir(k, kroot, old[1])];
  const km = sendBackup(k, DB_ID, [chunk(10)]);
  k.drive.apiDelete = 'deny';
  assert.deepEqual(finish(k, DB_ID, km), { ok: true, parts: 1, total_size: 10, pruned: 2, trashed: 2, now: T0 });
  assert.deepEqual(two.map((x) => x.trashed), [true, true]);
  // 휴지통으로도 못 보내도 backup_done은 성공이에요(manifest.json을 먼저 써요)
  const h = world();
  const hroot = h.drive.addFolder('재고 백업');
  const stuck = oldDir(h, hroot, old[0]);
  stuck.setTrashed = () => { throw new Error('Access denied: DriveApp.'); };
  const hm = sendBackup(h, DB_ID, [chunk(10)]);
  h.drive.apiDelete = 'throw';
  const hlines = logs(h);
  assert.deepEqual(finish(h, DB_ID, hm), { ok: true, parts: 1, total_size: 10, pruned: 0, trashed: 0, now: T0 });
  assert.deepEqual(hlines, ['[inv] prune: ' + old[0] + ': Access denied: DriveApp.']);
  const hdir = dirOf(h, DB_ID);
  only(manifests(h, hdir));
  assert.ok(hdir.desc.startsWith('gp1 '), '다 모인 것으로 적어요');
  assert.equal(h.props.get('inv:full'), String(T0));
  assert.deepEqual(liveDirs(h, hroot), [old[0], DB_ID]);
});

test('정리: 한 폴더가 안 지워져도 다음 폴더로 가고, 기록에는 폴더 이름과 오류 글만 남겨요', () => {
  const g = world();
  const root = g.drive.addFolder('재고 백업');
  const ids = ['db-20250601-030000-' + EPOCH, 'db-20250602-030000-' + EPOCH, 'db-20250603-030000-' + EPOCH];
  const [stuck] = ids.map((id) => oldDir(g, root, id));
  // 가장 오래된 폴더 하나만 아주 지우기도 휴지통도 안 돼요(나머지는 돼요)
  stuck.setTrashed = () => { throw new Error('Access denied: DriveApp.'); };
  const fetch0 = g.gs.UrlFetchApp.fetch;
  g.gs.UrlFetchApp.fetch = (url, opts) => {
    if (url.endsWith('/' + stuck.id)) throw new Error('Address unavailable: ' + url);
    return fetch0(url, opts);
  };
  const m = sendBackup(g, DB_ID, [chunk(10)]);
  const lines = logs(g);
  assert.deepEqual(finish(g, DB_ID, m), { ok: true, parts: 1, total_size: 10, pruned: 2, trashed: 0, now: T0 });
  assert.deepEqual(liveDirs(g, root), [ids[0], DB_ID], '막힌 폴더 뒤의 옛 폴더도 지워요');
  assert.deepEqual(lines, ['[inv] prune: ' + ids[0] + ': Access denied: DriveApp.'], '실패는 흔적을 남겨요');
  const all = lines.join('\n');
  for (const x of [KEY, 'test-oauth-token', 'Bearer', 'gp1 ']) assert.equal(all.includes(x), false, x);
});

test('정리: delta는 안의 파일(없으면 폴더)로 보고, 사장님 것과 놓인 자리가 맞는 이름만 지워요', () => {
  const g = world();
  const root = g.drive.addFolder('재고 백업');
  const photos = g.drive.addFolder('사진', root);
  // 빈 delta 폴더는 폴더가 만들어진 때로 봐요
  oldDir(g, root, 'delta-' + OLD_EP + '-A').created = T0 - 31 * DAY;
  oldDir(g, root, 'delta-' + EPOCH2 + '-A').created = T0 - 29 * DAY;
  // 휴지통의 파일은 안 보고, 가장 새 파일로 봐요
  const b = oldDir(g, root, 'delta-' + OLD_EP + '-B');
  g.drive.addFile('part-00001', b, '', 'x').created = T0 - 31 * DAY;
  Object.assign(g.drive.addFile('part-00002', b, '', 'x'), { trashed: true });
  const c = oldDir(g, root, 'delta-' + EPOCH2 + '-B');
  g.drive.addFile('part-00001', c, '', 'x').created = T0 - 40 * DAY;
  g.drive.addFile('part-00002', c, '', 'x').created = T0 - 2 * DAY;
  // 남의 것·주인 확인이 안 되는 것·휴지통에 있는 것·놓인 자리가 다른 것은 안 건드려요
  oldDir(g, root, 'db-20250101-030000-' + EPOCH).owner = 'other@example.com';
  oldDir(g, root, 'db-20250102-030000-' + EPOCH).ownerFail = true;
  oldDir(g, root, 'db-20250103-030000-' + EPOCH).trashed = true;
  oldDir(g, root, 'photos-20250101-031000'); // [재고 백업] 바로 안의 photos
  oldDir(g, photos, 'db-20250104-030000-' + EPOCH); // 사진 안의 db
  assert.equal(finish(g, DB_ID, sendBackup(g, DB_ID, [chunk(10)])).pruned, 2);
  assert.deepEqual(liveDirs(g, root), [
    'delta-' + EPOCH2 + '-A', 'delta-' + EPOCH2 + '-B', 'db-20250101-030000-' + EPOCH, 'db-20250102-030000-' + EPOCH,
    'photos-20250101-031000', DB_ID, '사진',
  ].sort());
  assert.deepEqual(liveDirs(g, photos), ['db-20250104-030000-' + EPOCH]);
  assert.equal(g.drive.apiCalls.length, 2, '휴지통에 있는 폴더는 지우려고 하지도 않아요');
});

test('backup_list: 관리자 비밀번호가 있어야 하고 틀림은 관리자 칸에 세요', () => {
  const g = world();
  const BAD = { ok: false, code: 'bad_request', msg: '요청 모양이 틀려요.', now: T0 };
  for (const op of ['backup_list', 'backup_get']) {
    for (const extra of [{}, { admin_pin: '' }, { pin: ADMIN }]) assert.deepEqual(post(g, op, { backup_id: DB_ID, ...extra }), BAD, op + ' ' + JSON.stringify(extra));
  }
  assert.equal(g.props.has(ADM_F), false, 'bad_request는 안 세요');
  const WRONG = { ok: false, code: 'bad_admin_pin', msg: '관리자 비밀번호가 틀렸어요.', now: T0 };
  assert.deepEqual(post(g, 'backup_list', { admin_pin: '111111' }), WRONG);
  assert.deepEqual(failOf(g, ADM_F), { s: T0, n: 1, u: 0 });
  assert.deepEqual(post(g, 'backup_get', { admin_pin: '111111', backup_id: DB_ID }), WRONG);
  assert.deepEqual(failOf(g, ADM_F), { s: T0, n: 2, u: 0 }, 'backup_get도 같은 칸');
  assert.equal(g.props.get(ADM_D), '2');
  assert.deepEqual(post(g, 'backup_list', { admin_pin: ADMIN }, { server: OTHER, epoch: undefined }), { ok: true, current_epoch: null, epochs: [], photos: [], now: T0 });
});

test('backup_list: 맞은 req를 다시 보내도 목록을 줘요(맞은 답은 기억하지 않아요)', () => {
  const g = world();
  const req = crypto.randomUUID();
  const EMPTY = { ok: true, current_epoch: null, epochs: [], photos: [], now: T0 };
  assert.deepEqual(post(g, 'backup_list', { admin_pin: ADMIN }, { req }), EMPTY);
  assert.deepEqual(post(g, 'backup_list', { admin_pin: ADMIN }, { req }), EMPTY, '보통의 다시 보내기');
  assert.equal(g.props.has(ADM_F), false);
});

test('backup_list: 판 번호별로 묶고 다 모이지 않은 폴더는 안 나와요', () => {
  const g = world();
  const list = () => post(g, 'backup_list', { admin_pin: ADMIN });
  // 보낸 manifest → backup_list의 한 줄
  const rowOf = (m) => ({ backup_id: m.backup_id, created_at: m.created_at, total_size: m.total_size, parts: m.parts.length, chg_max: m.chg_max, base_backup_id: m.base_backup_id });
  const put = (id, createdAt, over = {}) => {
    const m = { ...sendBackup(g, id, [chunk(10)], over), created_at: createdAt };
    assert.equal(finish(g, id, m, over).ok, true, id);
    return rowOf(m);
  };
  const f1 = put('db-20261203-030000-' + EPOCH, T0 - DAY), f2 = put(DB_ID, T0 - HOUR);
  put(DELTA_A, 100);
  const db = put(DELTA_B, 200);
  const f3 = put('db-20261204-020000-' + EPOCH2, T0 - 60000, { epoch: EPOCH2 });
  const p0 = put('photos-20261203-031000', T0 - DAY), p1 = put(PH_ID, T0 - 1000); // 옛것을 먼저 넣어도 새것부터 나와요
  sendBackup(g, 'db-20261204-050000-' + EPOCH, [chunk(10)]); // 조각만 있는 폴더
  // 휴지통의 폴더, 놓인 자리가 다른 폴더(backup_get이 찾지 않는 곳)는 다 모였어도 안 나와요
  const root = only(dirs(g, null, '재고 백업'));
  const desc = 'gp1 ' + JSON.stringify({ created_at: T0, total_size: 1, parts: 1, chg_max: 1, base_backup_id: null });
  oldDir(g, root, 'db-20261204-060000-' + EPOCH, desc).trashed = true;
  oldDir(g, root, 'photos-20261204-061000', desc);
  oldDir(g, only(dirs(g, root, '사진')), 'db-20261204-070000-' + EPOCH, desc);
  oldDir(g, root, '내 자료', desc);
  oldDir(g, root, 'db-20261204-080000-' + EPOCH, desc.replace('gp1 ', 'gp2 ')); // 설명이 'gp1 '으로 시작해야 다 모인 것
  const reads = g.drive.blobReads;
  assert.deepEqual(list(), {
    ok: true, current_epoch: null,
    epochs: [{ epoch: EPOCH2, fulls: [f3], delta: null }, { epoch: EPOCH, fulls: [f2, f1], delta: db }],
    photos: [p1, p0], now: T0,
  });
  assert.equal(g.drive.blobReads, reads, '파일은 열지 않아요(설명만 읽어요)');
  // current_epoch은 지금 재고 서버가 마지막 hello에 알린 판 번호
  assert.equal(post(g, 'hello').ok, true);
  assert.equal(list().current_epoch, EPOCH);
  assert.equal(post(g, 'hello', {}, { epoch: EPOCH2 }).ok, true);
  assert.equal(list().current_epoch, EPOCH2);
  // delta는 두 자리 가운데 created_at이 큰 것이에요(이름 순이 아니에요)
  const da = put(DELTA_A, 300);
  assert.deepEqual(list().epochs[1], { epoch: EPOCH, fulls: [f2, f1], delta: da });
});

test('backup_get: seq가 없으면 manifest, 있으면 조각', () => {
  const g = world();
  const get = (extra, over) => post(g, 'backup_get', { admin_pin: ADMIN, ...extra }, over);
  const a = chunk(10, 1), b = chunk(20, 2);
  const m = sendBackup(g, DB_ID, [a, b]);
  assert.equal(finish(g, DB_ID, m).ok, true);
  assert.deepEqual(get({ backup_id: DB_ID }), { ok: true, manifest: m, now: T0 });
  assert.deepEqual(get({ backup_id: DB_ID, seq: null }), { ok: true, manifest: m, now: T0 }, 'seq가 null이면 없는 것');
  assert.deepEqual(get({ backup_id: DB_ID, seq: 2 }), { ok: true, seq: 2, size: 20, sha256: sha(b), data: b.toString('base64'), now: T0 });
  const NB = { ok: false, code: 'no_backup', msg: '그 백업이 없어요.', now: T0 };
  assert.deepEqual(get({ backup_id: 'db-20261204-040000-' + EPOCH }), NB, '없는 backup_id');
  assert.deepEqual(get({ backup_id: 'db-20261204-040000-' + EPOCH, seq: 1.5 }), NB, '폴더가 없으면 seq보다 먼저');
  assert.deepEqual(get({ backup_id: DB_ID, seq: 3 }), NB, '없는 seq');
  const y = 'db-20261203-030000-' + EPOCH;
  sendBackup(g, y, [a]);
  assert.deepEqual(get({ backup_id: y }), NB, 'manifest.json이 없는 폴더');
  assert.deepEqual(get({ backup_id: y, seq: 1 }), { ok: true, seq: 1, size: 10, sha256: sha(a), data: a.toString('base64'), now: T0 });
  assert.deepEqual(get({ backup_id: '../x' }), { ok: false, code: 'bad_backup_id', msg: '백업 이름이 규칙과 달라요.', now: T0 });
  for (const seq of [0, 1.5, 100000, '1']) assert.deepEqual(get({ backup_id: DB_ID, seq }), { ok: false, code: 'bad_request', msg: '요청 모양이 틀려요.', now: T0 }, JSON.stringify(seq));
  // 그제 날짜·다른 판 번호의 이름도 받아요(되살리기)
  const root = only(dirs(g, null, '재고 백업'));
  const oldId = 'db-20261202-030000-' + EPOCH2, z = chunk(3, 7);
  const old = oldDir(g, root, oldId);
  g.drive.addFile('manifest.json', old, '', JSON.stringify({ v: 1, backup_id: oldId }));
  g.drive.addFile('part-00001', old, 'gp1 3 ' + sha(z), z);
  assert.deepEqual(get({ backup_id: oldId }), { ok: true, manifest: { v: 1, backup_id: oldId }, now: T0 });
  assert.deepEqual(get({ backup_id: oldId, seq: 1 }), { ok: true, seq: 1, size: 3, sha256: sha(z), data: z.toString('base64'), now: T0 });
  assert.equal(get({ backup_id: 'delta-' + EPOCH2 + '-A' }).code, 'no_backup');
  // 같은 이름이 둘이면 없는 것으로 봐요
  g.drive.addFile('manifest.json', old, '', '{}');
  g.drive.addFile('part-00001', old, '', z);
  assert.deepEqual([get({ backup_id: oldId }), get({ backup_id: oldId, seq: 1 })], [NB, NB]);
  // 사진 묶음은 [재고 백업]/사진/에서
  const pm = sendBackup(g, PH_ID, [a]);
  assert.equal(finish(g, PH_ID, pm).ok, true);
  assert.deepEqual(get({ backup_id: PH_ID }), { ok: true, manifest: pm, now: T0 });
  assert.equal(get({ backup_id: 'photos-20261204-235959' }).code, 'no_backup');
});

test('backup_get: 남의 파일·주인 확인이 안 되는 파일은 안 내줘요', () => {
  for (const mark of [{ owner: 'other@example.com' }, { ownerFail: true }]) {
    const g = world();
    assert.equal(finish(g, DB_ID, sendBackup(g, DB_ID, [chunk(10)])).ok, true);
    const dir = dirOf(g, DB_ID);
    Object.assign(only(filesIn(g, dir).filter((f) => f.name === 'part-00001')), mark);
    Object.assign(only(manifests(g, dir)), mark);
    const reads = g.drive.blobReads;
    assert.deepEqual(post(g, 'backup_get', { admin_pin: ADMIN, backup_id: DB_ID, seq: 1 }), NO_OWNER, '조각 ' + JSON.stringify(mark));
    assert.deepEqual(post(g, 'backup_get', { admin_pin: ADMIN, backup_id: DB_ID }), NO_OWNER, 'manifest ' + JSON.stringify(mark));
    assert.equal(g.drive.blobReads, reads, '내용을 읽지도 않아요');
  }
  // 백업 폴더가 남의 것이면
  const h = world();
  assert.equal(finish(h, DB_ID, sendBackup(h, DB_ID, [chunk(10)])).ok, true);
  dirOf(h, DB_ID).owner = 'other@example.com';
  assert.deepEqual(post(h, 'backup_get', { admin_pin: ADMIN, backup_id: DB_ID }), NO_OWNER);
  assert.deepEqual(post(h, 'backup_get', { admin_pin: ADMIN, backup_id: DB_ID, seq: 1 }), NO_OWNER);
});

test('네 기능: admin·claim·backup_list·backup_get은 not_active·epoch·잠금이 같아요', () => {
  const FOUR = ['admin', 'claim', 'backup_list', 'backup_get'];
  // 넷의 관리자 비밀번호 칸: admin은 pin, 나머지는 admin_pin. backup_get은 없는 백업을 물어요
  const send = (g, op, pin, over) => post(g, op, op === 'admin' ? { pin } : { admin_pin: pin, ...(op === 'backup_get' ? { backup_id: DB_ID } : {}) }, over);
  // ① 기능 표
  const { gs } = world();
  const ops = gs.INV_OPS_;
  const keys = (flag) => Object.keys(ops).filter((k) => ops[k][flag] === true).sort();
  // vault_get(판매 ② 약속 4-4, 되살리기)도 같은 관리자 확인이라 free·noEpoch예요. 그 시험은 f10에 있어요
  assert.deepEqual(keys('free'), ['admin', 'backup_get', 'backup_list', 'claim', 'vault_get']);
  assert.deepEqual(keys('noEpoch'), ['admin', 'backup_get', 'backup_list', 'claim', 'hello', 'vault_get']);
  // ② 아무도 안 정함 · 다른 서버 번호 · epoch 없음에서도 넷은 받아요(claim은 따로 만든 월드에서)
  const WANT = {
    admin: { ok: true, now: T0 }, claim: { ok: true, claimed: true, now: T0 },
    backup_list: { ok: true, current_epoch: null, epochs: [], photos: [], now: T0 },
    backup_get: { ok: false, code: 'no_backup', msg: '그 백업이 없어요.', now: T0 },
  };
  for (const [why, make, over] of [['(a) 아무도 안 정함', () => world({ claim: false }), {}], ['(b) 다른 서버 번호', () => world(), { server: OTHER }], ['(c) epoch 없음', () => world(), { epoch: undefined }]]) {
    const g = make();
    for (const op of FOUR) assert.deepEqual(send(op === 'claim' ? make() : g, op, ADMIN, over), WANT[op], why + ' ' + op);
  }
  // ③ 나머지 기능(뒤 태스크가 더하는 것까지)은 다른 서버 번호면 not_active
  const g = world();
  for (const op of Object.keys(g.gs.INV_OPS_).filter((k) => !g.gs.INV_OPS_[k].free)) assert.deepEqual(post(g, op, {}, { server: OTHER }), NOT, op);
  // ④ 넷을 섞어 11번 틀리면 12번째에는 넷 모두 맞는 값이어도 admin_locked
  const k = world();
  for (let i = 1; i <= 11; i++) assert.equal(send(k, FOUR[i % 4], '111111').code, 'bad_admin_pin', i + '번째 ' + FOUR[i % 4]);
  for (const op of FOUR) assert.equal(send(k, op, ADMIN).code, 'admin_locked', op);
});

/* ───── status·update_info·update_part: 상태 받기와 서버 업데이트 내주기 ───── */

const FULL = {
  v: 1, reason: 'daily', mode: 'normal', sent_at: 1796360703000, server_version: '0.1.0', schema_version: 1, started_at: 1796300000000,
  restarts: [{ stopped_at: 1796299000000, started_at: 1796300000000 }], errors: [{ at: 1796350000000, code: 'backup_failed', n: 2 }],
  backup: { full_at: 1796320000000, full_ok: true, delta_at: 1796360000000, delta_ok: true, photos_at: 1796321000000, photos_ok: true },
  update: { last_check_at: 1796340000000, last_result: 'none', staged_version: null },
  disk_free_mb: 120000, db_size_mb: 12, photos_size_mb: 300, clock_offset_ms: -800,
  windows: { build: '26200.1234', active_hours_start: 8, active_hours_end: 2, reboot_pending: false, smart_app_control: 'off' },
  cloudflared: { version: '2026.11.0', service: 'running' },
};
const clone = (x) => JSON.parse(JSON.stringify(x));
const statusFiles = (g) => g.drive.files.filter((f) => f.name === '상태.json' && !f.trashed);

test('status: 받은 칸에 서버 번호·판 번호·받은 때·코드 버전·드라이브를 더해 상태.json에 덮어써요', () => {
  const g = world();
  const r = post(g, 'status', { status: FULL });
  assert.equal(r.ok, true);
  assert.deepEqual(plain(r.drive), { used_mb: 5120, free_mb: 10240 });
  const root = only(dirs(g, null, '재고 백업'));
  const one = () => only(filesIn(g, root).filter((f) => f.name === '상태.json'), '상태.json 1개');
  assert.deepEqual(JSON.parse(one().bytes.toString('utf8')),
    { ...FULL, server: SERVER, epoch: EPOCH, received_at: T0, code_ver: 'dev', drive: { used_mb: 5120, free_mb: 10240 } });
  assert.equal(post(g, 'status', { status: FULL }).ok, true);
  one();
  assert.equal(statusFiles(g).length, 1);
  assert.equal(suspects(g).length, 0);
});

test('status: 허락되지 않은 칸이나 글은 bad_status_field', () => {
  const edits = {
    'memo': (s) => { s.memo = 'x'; },
    'windows.note': (s) => { s.windows.note = 'x'; },
    'errors[0].msg': (s) => { s.errors[0].msg = 'x'; },
    'server_version 공백': (s) => { s.server_version = '0.1.0 (시험)'; },
    'build 41자': (s) => { s.windows.build = 'a'.repeat(41); },
    'reason': (s) => { s.reason = 'weekly'; },
    'mode': (s) => { s.mode = 'x'; },
    'sac': (s) => { s.windows.smart_app_control = 'maybe'; },
    'service': (s) => { s.cloudflared.service = 'x'; },
    'last_result': (s) => { s.update.last_result = 'x'; },
    'restarts 21': (s) => { s.restarts = Array.from({ length: 21 }, () => ({ stopped_at: 1, started_at: 2 })); },
    'errors 21': (s) => { s.errors = Array.from({ length: 21 }, () => ({ at: 1, code: 'a', n: 1 })); },
    'disk -1': (s) => { s.disk_free_mb = -1; },
    'disk 글': (s) => { s.disk_free_mb = '120000'; },
    'full_ok 글': (s) => { s.backup.full_ok = 'yes'; },
    'hours 24': (s) => { s.windows.active_hours_start = 24; },
    'v 2': (s) => { s.v = 2; },
    'v 없음': (s) => { delete s.v; },
    'toString': (s) => { s.toString = 'x'; },
    'constructor': (s) => { s.constructor = 'x'; },
    'windows.constructor': (s) => { s.windows.constructor = 'on'; },
  };
  for (const [name, edit] of Object.entries(edits)) {
    const g = world();
    const s = clone(FULL);
    edit(s);
    assert.equal(post(g, 'status', { status: s }).code, 'bad_status_field', name);
    assert.equal(statusFiles(g).length, 0, name);
  }
});

test('status: v만 있어도 받고 없는 칸은 null로 둬요', () => {
  const g = world();
  assert.equal(post(g, 'status', { status: { v: 1 } }).ok, true);
  for (const staged of [null, '0.1.1']) {
    assert.equal(post(g, 'status', { status: { v: 1, update: { staged_version: staged } } }).ok, true, String(staged));
  }
});

test('status: 객체가 아니거나 16KB를 넘으면 bad_request', () => {
  const g = world();
  for (const bad of ['글', [1], undefined]) assert.equal(post(g, 'status', { status: bad }).code, 'bad_request', JSON.stringify(bad));
  const big = (n) => { const s = { v: 1, memo: '' }; s.memo = 'x'.repeat(n - JSON.stringify(s).length); return s; };
  assert.equal(JSON.stringify(big(16385)).length, 16385);
  assert.equal(post(g, 'status', { status: big(16385) }).code, 'bad_request');
  assert.equal(post(g, 'status', { status: big(16384) }).code, 'bad_status_field');
  assert.equal(postLen(g, 'status', { status: { v: 1 } }, 65536).ok, true);
  assert.equal(postLen(g, 'status', { status: { v: 1 } }, 65537).code, 'bad_request');
  assert.equal(statusFiles(g).length, 1);
});

test('status: 감시가 볼 값만 속성에 둬요', () => {
  const g = world();
  post(g, 'status', { status: FULL });
  assert.deepEqual(JSON.parse(g.props.get('inv:st')), { at: T0, sac: 'off', clock: -800, free: 10240 });
  post(g, 'status', { status: { v: 1 } });
  assert.deepEqual(JSON.parse(g.props.get('inv:st')), { at: T0, sac: null, clock: null, free: 10240 });
});

test('status: 드라이브 크기를 못 읽어도 받아요', () => {
  const g = world();
  g.drive.quotaFail = true;
  const r = post(g, 'status', { status: FULL });
  assert.equal(r.ok, true);
  assert.deepEqual(plain(r.drive), { used_mb: null, free_mb: null });
  assert.deepEqual(JSON.parse(g.props.get('inv:st')), { at: T0, sac: 'off', clock: -800, free: null });
});

test('status: 드라이브 한도가 0 이하면(모름·무제한) 남은 공간은 null이고 감시는 공간 알림을 안 보내요', () => {
  for (const limit of [0, -1]) {
    const g = watched();
    g.drive.limit = limit;
    const r = post(g, 'status', { status: FULL });
    assert.deepEqual(plain(r.drive), { used_mb: 5120, free_mb: null }, 'limit ' + limit);
    assert.equal(JSON.parse(g.props.get('inv:st')).free, null, 'limit ' + limit);
    g.gs.checkMissing();
    assert.equal(countOf(g, LOW), 0, 'limit ' + limit + ': 거짓 공간 알림이 없어요');
  }
});

/* update_info·update_part */
const SIG = 'ab'.repeat(64), SHA = 'cd'.repeat(32);
const verMan = (v, size, over = {}) => ({ v: 1, version: v, size, sha256: SHA, sig: SIG, ...over });
const updDir = (g) => g.drive.folders.find((x) => x.name === '재고 서버 업데이트') || g.drive.addFolder('재고 서버 업데이트');
// 판 하나(판 정보 + exe.gz)를 [재고 서버 업데이트]에 놓아요 → {man, exe}
const putVer = (g, v, size = 10, over = {}) => {
  const d = updDir(g);
  const man = g.drive.addFile('goodphone-server-' + v + '.json', d, '', JSON.stringify(verMan(v, size, over)));
  const exe = g.drive.addFile('goodphone-server-' + v + '.exe.gz', d, '', Buffer.alloc(size, 3));
  return { man, exe };
};

test('update_info: 판이 가장 높은 것을 숫자로 골라요', () => {
  const g = world();
  putVer(g, '0.9.0');
  putVer(g, '0.10.0', 20);
  const r = post(g, 'update_info');
  assert.equal(r.available, true);
  assert.deepEqual(plain(r.manifest), verMan('0.10.0', 20));
});

test('update_info: 짝·크기·주인이 안 맞으면 available:false', () => {
  const cases = {
    'exe.gz 없음': (g, p) => { g.drive.files.splice(g.drive.files.indexOf(p.exe), 1); },
    '크기 다름': (g, p) => { p.exe.bytes = Buffer.alloc(11); p.exe.size = 11; },
    '남의 exe.gz': (g, p) => { p.exe.owner = 'other@example.com'; },
    'ownerFail': (g, p) => { p.exe.ownerFail = true; },
    'exe.gz 둘': (g, p) => { g.drive.addFile('goodphone-server-1.2.3.exe.gz', updDir(g), '', Buffer.alloc(10, 3)); },
  };
  for (const [name, edit] of Object.entries(cases)) {
    const g = world();
    const p = putVer(g, '1.2.3');
    edit(g, p);
    const r = post(g, 'update_info');
    assert.equal(r.available, false, name);
    assert.deepEqual(plain(r.manifest), verMan('1.2.3', 10), name);
  }
  const g = world();
  assert.deepEqual(plain(post(g, 'update_info')), { ok: true, now: T0, available: false, manifest: null });
});

test('update_info: 남의 판 정보·꼴이 틀린 판 정보·다른 이름 파일은 없는 것으로 봐요', () => {
  const g = world();
  putVer(g, '0.1.0');
  const d = updDir(g);
  const other = g.drive.addFile('goodphone-server-9.9.9.json', d, '', JSON.stringify(verMan('9.9.9', 10)));
  other.owner = 'other@example.com';
  g.drive.addFile('goodphone-server-8.0.0.json', d, '', '{깨진');
  g.drive.addFile('goodphone-server-7.0.0.json', d, '', JSON.stringify(verMan('7.0.0', 10, { sig: 'ab'.repeat(63) + 'a' })));
  g.drive.addFile('goodphone-server-6.0.0.json', d, '', JSON.stringify(verMan('6.5.0', 10)));
  g.drive.addFile('메모.json', d, '', JSON.stringify(verMan('5.0.0', 10)));
  const r = post(g, 'update_info');
  assert.equal(r.manifest.version, '0.1.0');
  assert.equal(r.available, true);
});

test('update: 폴더 밖 같은 이름 파일은 안 내줘요', () => {
  const g = world();
  const backup = g.drive.addFolder('재고 백업');
  for (const where of [null, backup]) {
    g.drive.addFile('goodphone-server-9.9.9.json', where, '', JSON.stringify(verMan('9.9.9', 10)));
    g.drive.addFile('goodphone-server-9.9.9.exe.gz', where, '', Buffer.alloc(10, 3));
  }
  g.drive.addFolder('재고 서버 업데이트');
  assert.deepEqual(plain(post(g, 'update_info')), { ok: true, now: T0, available: false, manifest: null });
  assert.equal(post(g, 'update_part', { version: '9.9.9', seq: 1 }).code, 'no_update');
});

test('update_part: 2MB씩 잘라 줘요', () => {
  const g = world();
  const bytes = Buffer.alloc(5000000);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7 + 3) % 256;
  const d = updDir(g);
  g.drive.addFile('goodphone-server-1.2.3.exe.gz', d, '', bytes);
  const parts = [1, 2, 3].map((seq) => post(g, 'update_part', { version: '1.2.3', seq }));
  assert.deepEqual(parts.map((p) => [p.seq, p.total, p.size]), [[1, 3, 2097152], [2, 3, 2097152], [3, 3, 805696]]);
  assert.ok(Buffer.concat(parts.map((p) => Buffer.from(p.data, 'base64'))).equals(bytes));
});

test('update_part: version·seq가 틀리면 bad_request, 없는 판은 no_update, 남의 파일은 not_owner', () => {
  const g = world();
  const p = putVer(g, '1.2.3');
  for (const version of ['1.2', '../1.2.3', '1.2.3-x']) assert.equal(post(g, 'update_part', { version, seq: 1 }).code, 'bad_request', version);
  for (const seq of [0, 1.5, 4, undefined]) assert.equal(post(g, 'update_part', { version: '1.2.3', seq }).code, 'bad_request', String(seq));
  assert.equal(post(g, 'update_part', { version: '1.2.3', seq: 2 }).code, 'bad_request');
  assert.equal(post(g, 'update_part', { version: '1.2.3', seq: 1 }).ok, true);
  assert.equal(post(g, 'update_part', { version: '7.7.7', seq: 1 }).code, 'no_update');
  p.exe.ownerFail = true;
  assert.equal(post(g, 'update_part', { version: '1.2.3', seq: 1 }).code, 'not_owner');
  p.exe.ownerFail = false;
  p.exe.owner = 'other@example.com';
  assert.equal(post(g, 'update_part', { version: '1.2.3', seq: 1 }).code, 'not_owner');
  g.drive.addFile('goodphone-server-4.0.0.exe.gz', updDir(g), '', 'x').size = 52428801;
  assert.equal(post(g, 'update_part', { version: '4.0.0', seq: 1 }).code, 'no_update');
});

/* ───── probe·감시·의심기록: 공개 주소 열어 보기와 10분 감시(checkMissing 안) ───── */

const MIN = 60000;
const PUB = 'https://inv.example.com'; // 서버가 hello로 알린 공개 주소
// 서버의 GET /api/v1/hello 답(약속 2-2)
const HELLO = { code: 200, body: JSON.stringify({ ok: true, epoch: EPOCH }) };
// 감시가 보내는 글의 본문 줄(약속 1-12의 글 그대로)
const DOWN = '재고 서버 PC가 꺼졌거나 인터넷이 끊긴 것 같아요 (코드: pc_down)';
const BACK = '재고 서버가 다시 연결됐어요 (코드: pc_back)';
const TUNNEL = '재고 서버는 켜져 있는데 밖에서 주소가 안 열려요. 연결 프로그램을 확인해 주세요 (코드: tunnel_down)';
const STALE = '재고 백업이 하루 넘게 안 됐어요 (코드: backup_stale)';
const SAC = "재고 서버 PC의 스마트 앱 컨트롤이 켜져 있거나 '평가' 중이에요. '끔'으로 바꿔 주세요(켜져 있으면 다음 시작부터 서버가 막혀요) (코드: sac_on)";
const LOW = '구글 드라이브 남은 공간이 1GB 아래예요. 재고 백업이 멈출 수 있어요 (코드: drive_low)';
const CLOCK7 = '재고 서버 PC 시계가 7분 틀려요 (코드: clock_off)';
// 텔레그램을 켠 world(opts)
const watched = (opts) => { const g = world(opts); tgOn(g); return g; };
// 시계만 min분 옮겨요 · 시계를 min분 옮기고 10분 자동 실행(checkMissing)을 돌려요
const later = (g, min) => g.setNow(g.gs.Date.now() + min * MIN);
const tick = (g, min) => { later(g, min); g.gs.checkMissing(); };
// 지금 감시 상태(inv:w, 없으면 {})
const watchOf = (g) => JSON.parse(g.props.get('inv:w') || '{}');

test('probe: 공개 주소를 모르면 no_public_url', () => {
  const g = watched();
  g.web.handler = () => HELLO;
  assert.deepEqual(post(g, 'probe'), { ok: false, code: 'no_public_url', msg: '공개 주소를 아직 몰라요.', now: T0 });
  assert.equal(g.web.calls.length, 0);
});

test('probe: 200이고 epoch이 있어야 reachable', () => {
  const g = watched();
  post(g, 'hello', { public_url: PUB });
  // 답 하나로 probe를 보내요 → 답의 {reachable, http, epoch}. 어느 때도 한 번만 열어요(다시 하지 않아요)
  const probe = (answer) => {
    g.web.calls.length = 0;
    g.web.handler = answer;
    const r = post(g, 'probe');
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(typeof r.ms, 'number');
    assert.equal(g.web.calls.length, 1, '다시 하지 않아요');
    return { reachable: r.reachable, http: r.http, epoch: r.epoch };
  };
  assert.deepEqual(probe(() => HELLO), { reachable: true, http: 200, epoch: EPOCH });
  const call = g.web.calls[0];
  assert.equal(call.url, 'https://inv.example.com/api/v1/hello');
  assert.equal(call.opts.followRedirects, false);
  assert.equal(call.opts.muteHttpExceptions, true);
  assert.deepEqual(probe(() => ({ code: 302, body: '' })), { reachable: false, http: 302, epoch: null });
  assert.deepEqual(probe(() => ({ code: 200, body: '<html>로그인</html>' })), { reachable: false, http: 200, epoch: null });
  assert.deepEqual(probe(() => ({ code: 503, body: JSON.stringify({ epoch: EPOCH }) })), { reachable: false, http: 503, epoch: null }, '200이 아니면');
  assert.deepEqual(probe(() => ({ code: 200, body: JSON.stringify({ epoch: 'abc' }) })), { reachable: false, http: 200, epoch: null }, 'epoch 모양');
  assert.deepEqual(probe(() => { throw new Error('Address unavailable: ' + PUB + '/api/v1/hello'); }), { reachable: false, http: 0, epoch: null });
});

test('감시: hello가 30분 넘게 없으면 pc_down, 6시간에 한 번', () => {
  const g = watched();
  post(g, 'hello');
  for (let i = 0; i < 3; i++) tick(g, 10);
  assert.equal(countOf(g, DOWN), 0, 'hello 뒤 30분까지는 조용해요');
  tick(g, 1);
  assert.equal(countOf(g, DOWN), 1, '31분째');
  // 바뀐 것이 없으면 inv:w를 다시 쓰지 않아요(띄어 쓴 글이 그대로 남아요)
  const spaced = JSON.stringify(watchOf(g), null, 1);
  g.props.set('inv:w', spaced);
  tick(g, 10);
  assert.equal(countOf(g, DOWN), 1, '10분 뒤에도 한 번');
  assert.equal(g.props.get('inv:w'), spaced);
  tick(g, 349);
  assert.equal(countOf(g, DOWN), 1, '6시간이 되기 1분 전');
  tick(g, 1);
  assert.equal(countOf(g, DOWN), 2, '6시간 뒤');
  assert.equal(watchOf(g).down_at, g.gs.Date.now());
});

test('감시: 다시 오면 pc_back 한 번', () => {
  const g = watched();
  post(g, 'hello');
  tick(g, 31);
  assert.equal(countOf(g, DOWN), 1);
  post(g, 'hello');
  tick(g, 10);
  assert.equal(countOf(g, BACK), 1);
  post(g, 'hello');
  tick(g, 10);
  assert.equal(countOf(g, BACK), 1, '꺼짐 알림 하나에 한 번');
  // 꺼짐 알림이 없었으면 pc_back도 없어요
  const h = watched();
  for (let i = 0; i < 4; i++) {
    post(h, 'hello');
    tick(h, 10);
  }
  assert.equal(countOf(h, BACK), 0);
  assert.equal(countOf(h, DOWN), 0);
});

test('감시: 알림이 안 갔으면 다음 10분에 다시 보내요', () => {
  const g = watched();
  const lines = logs(g);
  post(g, 'hello');
  tick(g, 30);
  g.tg.down = true;
  tick(g, 1);
  assert.equal(countOf(g, DOWN), 0);
  assert.notEqual(watchOf(g).down, true, '못 보낸 꺼짐은 적지 않아요');
  g.tg.down = false;
  tick(g, 10);
  assert.equal(countOf(g, DOWN), 1, '다음 10분에');
  assert.equal(watchOf(g).down, true);
  // pc_back도 같아요
  post(g, 'hello');
  g.tg.down = true;
  tick(g, 10);
  assert.equal(countOf(g, BACK), 0);
  assert.equal(watchOf(g).down, true);
  g.tg.down = false;
  tick(g, 10);
  assert.equal(countOf(g, BACK), 1, '다음 10분에');
  assert.equal(watchOf(g).down, false);
  assert.ok(lines.every((l) => !l.includes(KEY)));
});

test('감시: 아무도 재고 서버로 안 정했으면 조용해요', () => {
  const g = watched({ claim: false });
  g.web.handler = () => HELLO;
  g.props.set('inv:url', PUB);
  g.props.set('inv:seen', JSON.stringify({ at: T0 - 2 * HOUR, epoch: EPOCH }));
  g.props.set('inv:since', String(T0 - 40 * HOUR));
  g.props.set('inv:st', JSON.stringify({ at: T0, sac: 'on', clock: -420000, free: 10 }));
  for (let i = 0; i < 4; i++) tick(g, 10);
  assert.deepEqual(invTexts(g), []);
  assert.equal(g.web.calls.length, 0);
});

test('감시: 밤이나 출퇴근 알림이 없는 날에도 돌고, 밤에는 소리 없이 보내요', () => {
  const g = watched();
  g.gs.setSetting_('앱시작일', '2027-01-01'); // 앱 시작 전이라 출퇴근 알림이 없는 날
  g.setKst('2026-12-05 01:00');
  post(g, 'hello');
  // kst에 꺼짐 알림을 처음부터 다시 보게 하고 돌려요 → 그때 간 pc_down 글들의 disable_notification
  const quietAt = (kst) => {
    g.setKst(kst);
    g.props.delete('inv:w');
    const n = g.tg.sent.length;
    g.gs.checkMissing();
    return g.tg.sent.slice(n).filter((m) => m.text.split('\n')[2] === DOWN).map((m) => m.disable_notification);
  };
  assert.deepEqual(quietAt('2026-12-05 02:00'), [true], '밤');
  assert.deepEqual(quietAt('2026-12-05 06:59'), [true]);
  assert.deepEqual(quietAt('2026-12-05 07:00'), [false], '낮');
  assert.deepEqual(quietAt('2026-12-05 22:59'), [false]);
  assert.deepEqual(quietAt('2026-12-05 23:00'), [true]);
});

test('감시: 감시가 오류를 내도 checkMissing은 끝나요', () => {
  const g = watched();
  const lines = logs(g);
  g.props.set('inv:w', '{');
  g.props.set('inv:seen', 'x');
  g.props.set('inv:st', '[');
  g.setKst('2026-12-04 14:10');
  assert.doesNotThrow(() => g.gs.checkMissing());
  assert.equal(g.props.get('health:beat'), '2026-12-04 14:10');
  // 감시의 한 부분이 오류를 내도 다음 부분은 해요(공개 주소 → 상태 값)
  g.props.set('inv:seen', JSON.stringify({ at: g.gs.Date.now(), epoch: EPOCH }));
  g.props.set('inv:url', PUB);
  g.props.set('inv:st', JSON.stringify({ at: g.gs.Date.now(), sac: 'on', clock: 0, free: 5000 }));
  g.gs.invOpen_ = () => { throw new Error('시험 오류 1'); };
  assert.doesNotThrow(() => tick(g, 10));
  assert.equal(countOf(g, SAC), 1);
  assert.ok(lines.includes('[inv] watch: 시험 오류 1'), JSON.stringify(lines));
  // 감시가 통째로 오류를 내도
  g.gs.invWatch_ = () => { throw new Error('시험 오류 2'); };
  assert.doesNotThrow(() => tick(g, 10));
  assert.equal(g.props.get('health:beat'), '2026-12-04 14:30');
  assert.ok(lines.includes('[inv] watch: 시험 오류 2'), JSON.stringify(lines));
  assert.ok(lines.every((l) => !l.includes(KEY)));
});

test('감시: 웹에서 부른 checkMissing은 감시를 안 돌려요', () => {
  const g = watched();
  g.web.handler = () => HELLO;
  post(g, 'hello', { public_url: PUB });
  later(g, 31);
  const w = g.props.get('inv:w');
  g.setActiveUser(''); // 웹 앱을 다른 사람이 열었어요(ownerRun_이 거짓)
  g.gs.checkMissing();
  assert.equal(g.web.calls.length, 0);
  assert.deepEqual(invTexts(g), []);
  assert.equal(g.props.get('inv:w'), w);
  g.setActiveUser('owner@example.com');
  g.gs.checkMissing();
  assert.equal(countOf(g, DOWN), 1);
});

test('감시: 공개 주소는 1시간에 한 번, PC가 살아 있을 때만 열어 봐요', () => {
  const g = watched();
  g.web.handler = () => HELLO;
  post(g, 'hello', { public_url: PUB });
  tick(g, 10);
  for (let i = 1; i < 12; i++) {
    post(g, 'hello');
    tick(g, 10);
  }
  assert.equal(g.web.calls.length, 2, '14:10·15:10');
  assert.ok(g.web.calls.every((c) => c.url === PUB + '/api/v1/hello'));
  // 마지막 hello(15:50)가 31분 넘게 없으면 열 때(16:10)가 지나도 안 열어요
  later(g, 21);
  g.gs.checkMissing();
  for (let i = 0; i < 3; i++) tick(g, 10);
  assert.equal(g.web.calls.length, 2);
  assert.equal(countOf(g, TUNNEL), 0);
});

test('감시: 주소가 안 열리면 tunnel_down, 6시간에 한 번', () => {
  const g = watched();
  g.web.handler = () => { throw new Error('Address unavailable: ' + PUB + '/api/v1/hello'); };
  post(g, 'hello', { public_url: PUB });
  tick(g, 10);
  assert.equal(countOf(g, TUNNEL), 1, '14:10');
  // 1시간 뒤(15:10) 또 안 열려도 한 번
  later(g, 50);
  post(g, 'hello');
  tick(g, 10);
  assert.equal(g.web.calls.length, 2);
  assert.equal(countOf(g, TUNNEL), 1, '1시간 뒤');
  // 6시간 뒤(20:10)
  later(g, 290);
  post(g, 'hello');
  tick(g, 10);
  assert.equal(g.web.calls.length, 3);
  assert.equal(countOf(g, TUNNEL), 2, '6시간 뒤');
  // 502도 안 열린 것이고, 못 보냈으면 다음 10분에 다시 열어 보고 보내요
  const h = watched();
  logs(h);
  h.web.handler = () => ({ code: 502, body: 'Bad Gateway' });
  post(h, 'hello', { public_url: PUB });
  h.tg.down = true;
  tick(h, 10);
  assert.equal(countOf(h, TUNNEL), 0);
  assert.equal(h.web.calls.length, 1);
  h.tg.down = false;
  post(h, 'hello');
  tick(h, 10);
  assert.equal(h.web.calls.length, 2, '다음 10분에 다시 열어 봐요');
  assert.equal(countOf(h, TUNNEL), 1);
});

test('감시: 전체 백업이 36시간 넘게 없으면 backup_stale, 하루 한 번', () => {
  const g = watched();
  g.props.set('inv:since', String(T0 - 36 * HOUR - 1));
  g.gs.checkMissing();
  assert.equal(countOf(g, STALE), 1);
  tick(g, 10);
  assert.equal(countOf(g, STALE), 1, '같은 날');
  g.setKst('2026-12-05 09:00');
  g.gs.checkMissing();
  assert.equal(countOf(g, STALE), 2, '다음 날');
  // inv:full이 정확히 36시간 전이면 아직이에요
  const f = watched();
  f.props.set('inv:since', String(T0 - 100 * HOUR));
  f.props.set('inv:full', String(T0 - 36 * HOUR));
  f.gs.checkMissing();
  assert.equal(countOf(f, STALE), 0);
  // 1시간 전에 claim했고 전체 백업이 아직 없으면 아직이에요
  const c = watched({ claim: false });
  assert.equal(post(c, 'claim', { admin_pin: ADMIN }).claimed, true);
  tick(c, 60);
  assert.equal(countOf(c, STALE), 0);
});

test('감시: 상태 값으로 sac_on·drive_low·clock_off', () => {
  // 지금 받은 상태 값(기본은 알릴 것 없음)에 v를 덮어 둬요
  const st = (g, v) => g.props.set('inv:st', JSON.stringify({ at: g.gs.Date.now(), sac: 'off', clock: 0, free: 5000, ...v }));
  const g = watched();
  st(g, { sac: 'on', clock: -420000, free: 1023 });
  g.gs.checkMissing();
  assert.deepEqual(invTexts(g).sort(), [SAC, LOW, CLOCK7].sort());
  tick(g, 10);
  assert.equal(invTexts(g).length, 3, '같은 날 다시는 안 가요');
  // eval도 보내요(받은 지 정확히 36시간인 값까지 봐요). 시계가 틀린 분은 반올림해요
  const e = watched();
  e.props.set('inv:st', JSON.stringify({ at: T0 - 36 * HOUR, sac: 'eval', clock: 330000, free: 5000 }));
  e.gs.checkMissing();
  assert.deepEqual(invTexts(e).sort(), [SAC, '재고 서버 PC 시계가 6분 틀려요 (코드: clock_off)'].sort());
  // 알리지 않는 값(약속 1-12: unknown은 읽지 못한 것)
  const q = watched();
  for (const v of [{ sac: 'unknown' }, { sac: 'off' }, { sac: null }, { free: 1024 }, { free: null }, { clock: 300000 }, { clock: -300000 }, { clock: null }]) {
    st(q, v);
    tick(q, 10);
    assert.deepEqual(invTexts(q), [], JSON.stringify(v));
  }
  // 36시간보다 옛날 값은 안 봐요
  q.props.set('inv:st', JSON.stringify({ at: q.gs.Date.now() - 36 * HOUR - 1, sac: 'on', clock: -420000, free: 10 }));
  q.gs.checkMissing();
  assert.deepEqual(invTexts(q), []);
  // 다른 서버가 claim하면 옛 PC의 상태 값은 지워져요
  const o = watched();
  st(o, { sac: 'on' });
  assert.equal(post(o, 'claim', { admin_pin: ADMIN }, { server: OTHER }).claimed, true);
  tick(o, 10);
  assert.equal(countOf(o, SAC), 0);
});

test('감시: 잠금을 잡은 채 밖을 열지 않고, 잠금이 바빠도 돌아요', () => {
  const g = watched();
  g.web.handler = () => HELLO;
  post(g, 'hello', { public_url: PUB }); // 살아 있고 inv:w가 없어서 주소를 열 때
  g.props.set('inv:st', JSON.stringify({ at: T0, sac: 'on', clock: 0, free: 5000 }));
  const u = used(g, () => g.gs.checkMissing());
  assert.ok(u.fetch >= 2, JSON.stringify(u));
  assert.equal(g.web.calls.length, 1);
  assert.equal(countOf(g, SAC), 1);
  assert.equal(u.fetchInLock, 0);
  assert.equal(u.driveInLock, 0);
  later(g, 31);
  g.setLockBusy(true);
  g.gs.checkMissing();
  assert.equal(countOf(g, DOWN), 1, '잠금이 바빠도');
});

test('의심기록: 다음 날 하루 한 줄씩 적고 칸을 지워요', () => {
  const g = watched();
  const Y = 'inv:d:2026-12-03:';
  const old = {
    [Y + 'pin:김시험']: '4', [Y + 'adm']: '2', [Y + 'key']: '37', [Y + 'a:disk_low']: '1', [Y + 'bytes']: '10',
    [Y + 'a:login_fail_name:김시험']: '2',
  };
  for (const [k, v] of Object.entries(old)) g.props.set(k, v);
  g.props.set('inv:d:2026-12-04:pin:김시험', '1');
  const before = suspects(g).length;
  g.gs.checkMissing();
  const rows = suspects(g).slice(before).map((r) => r.slice(1));
  assert.deepEqual(rows.sort(), [
    ['김시험', '재고 로그인 비밀번호 틀림', '12/03 하루 합계 4번'],
    ['(재고 서버)', '재고 관리자 비밀번호 틀림', '12/03 하루 합계 2번'],
    ['(재고 서버)', '재고 연결 키 틀림', '12/03 하루 합계 약 37번'],
  ].sort());
  for (const k of Object.keys(old)) assert.equal(g.props.has(k), false, k);
  assert.equal(g.props.get('inv:d:2026-12-04:pin:김시험'), '1', '오늘 칸은 남아요');
  tick(g, 10);
  assert.equal(suspects(g).length, before + 3, '한 번 더 돌려도 그대로');
  // 한 번에 40칸까지 지워요
  for (let i = 0; i < 45; i++) g.props.set('inv:d:2026-12-02:a:x' + i, '1');
  const left = () => [...g.props.keys()].filter((k) => k.startsWith('inv:d:2026-12-02:')).length;
  tick(g, 10);
  assert.equal(left(), 5);
  tick(g, 10);
  assert.equal(left(), 0);
});

test('의심기록: 틀린 키 횟수를 캐시에서 속성으로 옮겨요', () => {
  const g = watched();
  const badKey = (n) => { for (let i = 0; i < n; i++) assert.equal(post(g, 'hello', {}, { key: 'x' }).code, 'bad_key'); };
  badKey(5);
  g.gs.checkMissing();
  assert.equal(g.props.get('inv:d:2026-12-04:key'), '5');
  // 캐시가 비워져 다시 세면 큰 쪽이에요
  g.cache.delete('inv:bk');
  badKey(2);
  assert.equal(g.cache.get('inv:bk'), '2026-12-04|2');
  tick(g, 10);
  assert.equal(g.props.get('inv:d:2026-12-04:key'), '5');
  assert.equal(g.cache.get('inv:bk'), '2026-12-04|2', '오늘 것은 캐시를 그대로 둬요');
  badKey(4);
  tick(g, 10);
  assert.equal(g.props.get('inv:d:2026-12-04:key'), '6');
});

test('의심기록: 자정 뒤 틀린 키 줄은 한 번만', () => {
  const g = watched();
  g.setKst('2026-12-03 23:55');
  for (let i = 0; i < 5; i++) assert.equal(post(g, 'hello', {}, { key: 'x' }).code, 'bad_key');
  const before = suspects(g).length;
  for (const t of ['2026-12-04 00:05', '2026-12-04 00:15', '2026-12-04 00:25']) {
    g.setKst(t);
    g.gs.checkMissing();
  }
  const rows = suspects(g).slice(before).map((r) => r.slice(1)).filter((r) => r[1] === '재고 연결 키 틀림');
  assert.deepEqual(rows, [['(재고 서버)', '재고 연결 키 틀림', '12/03 하루 합계 약 5번']]);
  assert.equal(g.cache.has('inv:bk'), false);
});

test('시트 불변: 입구 기능은 시트를 안 써요', () => {
  const g = watched();
  // 탭마다 [이름, 값 전부]
  const snap = () => g.gs.SpreadsheetApp.getActiveSpreadsheet().getSheets().map((s) => [s.getName(), plain(s.getDataRange().getValues())]);
  const before = snap();
  g.web.handler = () => HELLO;
  const ok = (r, op) => assert.equal(r.ok, true, op + ' ' + JSON.stringify(r));
  ok(post(g, 'hello', { public_url: PUB }), 'hello');
  ok(post(g, 'claim', { admin_pin: ADMIN }), 'claim');
  ok(login(g, '김시험', '0123'), 'login');
  assert.equal(login(g, '김시험', '9999').code, 'bad_pin');
  ok(post(g, 'today', { names: ['김시험', '박시험'] }), 'today');
  ok(post(g, 'roster'), 'roster');
  ok(post(g, 'admin', { pin: ADMIN }), 'admin');
  assert.equal(post(g, 'admin', { pin: '000000' }).code, 'bad_admin_pin');
  ok(post(g, 'alert', { code: 'disk_low', n: 100 }), 'alert');
  ok(post(g, 'status', { status: FULL }), 'status');
  ok(post(g, 'update_info'), 'update_info');
  const m = sendBackup(g, DB_ID, [chunk(10)]); // backup_part
  ok(finish(g, DB_ID, m), 'backup_done');
  ok(post(g, 'backup_list', { admin_pin: ADMIN }), 'backup_list');
  ok(post(g, 'probe'), 'probe');
  assert.deepEqual(snap(), before);
});

test('감시: 지난 틀림 칸을 치워요', () => {
  const g = watched();
  const A = 'inv:f:' + 'a1'.repeat(16), B = 'inv:f:' + 'b2'.repeat(16), C = 'inv:f:' + 'c3'.repeat(16);
  const gone = JSON.stringify({ s: T0 - 2 * HOUR, n: 3, u: 0 }); // 창이 지났어요
  const locked = JSON.stringify({ s: T0 - 2 * HOUR, n: 31, u: T0 + 10 * MIN }); // 창은 지났지만 막힌 동안이에요
  const fresh = JSON.stringify({ s: T0 - 10 * MIN, n: 3, u: 0 }); // 아직 창 안이에요
  g.props.set(A, gone);
  g.props.set(B, locked);
  g.props.set(C, fresh);
  g.props.set('inv:fa', gone);
  g.gs.checkMissing();
  assert.equal(g.props.has(A), false);
  assert.equal(g.props.get(B), locked);
  assert.equal(g.props.get(C), fresh);
  assert.equal(g.props.has('inv:fa'), false);
  g.props.set('inv:fa', locked);
  tick(g, 1);
  assert.equal(g.props.get('inv:fa'), locked);
});

/* ───── 표면: 웹 화면에서 부를 수 있는 함수와 ES5 ───── */

// 이 계획 전에 Code.gs에 있던 '_'로 안 끝나는 함수(109개)
const BEFORE = [
  'doGet', 'getStaffList', 'adminSetStaffCode', 'getToday', 'punch', 'proxyPunch', 'adminTryPunch', 'adminEarlyOk', 'lateNote',
  'lateNotice', 'offToday', 'staffTgTest', 'getMyMonth', 'getHome', 'getLeave', 'changePin', 'getSchedule', 'wishDay', 'wishSave',
  'staffTgStart', 'staffTgCheck', 'staffTgOff', 'adminToday', 'adminDevice', 'adminSetPin', 'adminResetDevice', 'adminMonth',
  'adminExport', 'adminSetPlace', 'adminWishes', 'adminConfirmWishes', 'adminYear', 'adminExportYear', 'menuExportYear', 'menuStaffYear',
  'menuStoreYear', 'adminMakeMonth', 'adminClosePreview', 'adminNotifyTest', 'adminWishOpen', 'adminTestStaff', 'adminTestClear',
  'getRequests', 'makeRequest', 'takeSwap', 'reqProof', 'cancelRequest', 'adminRequest', 'adminRequestMany', 'mgrForward', 'mgrReturn',
  'adminTelegram', 'adminTelegramCode', 'adminTelegramLink', 'adminTelegramOff', 'onOpen', 'menuExportThis', 'menuLinks', 'menuMonths',
  'menuExportPrev', 'menuMakeMonth', 'menuClosePreview', 'onEdit', 'checkMissing', 'adminTelegramCheck', 'setup', 'joinSubmit',
  'joinStatus', 'hrGet', 'hrSave', 'adminJoin', 'adminHrList', 'adminHrGet', 'adminHrRrn', 'adminHrSave', 'adminMove', 'adminMoveCancel',
  'adminAway', 'adminAwayEnd', 'adminMoveUndo', 'adminRetire', 'adminUnretire', 'adminRoster', 'adminContact', 'adminRename', 'menuHrKey',
  'adminImportPreview', 'adminImportMonth', 'adminImportFinish', 'adminIssues', 'adminFixAbsent', 'adminSetTime', 'adminLeave',
  'adminSetGrant', 'adminSupport', 'adminExportSupport', 'adminExportLeave', 'adminNotices', 'adminNotice', 'adminNoticeOff',
  'adminNoticeRemind', 'noticeRead', 'adminMonthClose', 'adminMonthOpen', 'sheetEdited', 'adminSetStart', 'adminSetJoinCode', 'adminGrid',
  'adminSetMark',
];

test('표면: 웹 화면에서 부를 수 있는 새 함수는 doPost·adminInvKey·adminInvTest뿐이고 입구 코드는 ES5예요', () => {
  assert.equal(BEFORE.length, 109);
  const code = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
  const names = [...code.matchAll(/^function ([A-Za-z0-9_$]+)\s*\(/gm)].map((m) => m[1]);
  for (const n of names) if (/^(inv|INV_)/.test(n)) assert.ok(n.endsWith('_'), n + '는 _로 끝나야 해요');
  const allowed = new Set([...BEFORE, 'doPost', 'adminInvKey', 'adminInvTest']);
  assert.deepEqual(names.filter((n) => !n.endsWith('_') && !allowed.has(n)), []);
  const lines = code.split('\n');
  const start = lines.indexOf('/* ───────────── 재고 서버 입구 (doPost) ───────────── */');
  const end = lines.indexOf('/* ───────────── 예전 휴무표 가져오기 (한 해 치) ───────────── */');
  assert.ok(start > 0 && end > start, "구역 '재고 서버 입구'가 '예전 휴무표 가져오기' 앞에 있어요");
  const d0 = lines.indexOf('function doPost(e) {');
  const d1 = lines.indexOf('}', d0);
  assert.ok(d0 > 0 && d1 > d0, 'doPost가 있어요');
  const door = lines.slice(start, end).concat(lines.slice(d0, d1 + 1)).join('\n');
  for (const re of [/=>/, /\blet\b/, /\bconst\b/, /`/, /\.\.\./]) assert.equal(re.test(door), false, String(re));
});

/* ───── 연결 키·확인 버튼·화면: 사장님 화면의 '재고 서버 연결' 카드 ───── */

// invKey·invGenKey를 지운 새 시트
function bare() {
  const g = world({ claim: false });
  g.props.delete('invKey');
  g.props.delete('invGenKey');
  return g;
}
const LINK_RE = /^https:\/\/script\.google\.com\/macros\/s\/TEST\/exec#gpinv1\.[A-Za-z0-9_-]{43}$/;
const keyOf = (link) => link.split('#gpinv1.')[1];

test('연결 키: 처음 누르면 키 둘을 만들고 한 줄 연결 정보를 줘요', () => {
  const g = bare();
  const r = g.gs.adminInvKey(ADMIN);
  assert.equal(r.made, true);
  assert.match(r.link, LINK_RE);
  assert.equal(g.props.get('invKey'), keyOf(r.link));
  assert.equal(Buffer.from(g.props.get('invGenKey'), 'base64').length, 32);
  assert.equal(post(g, 'admin', { pin: ADMIN }, { key: keyOf(r.link) }).ok, true);
});

test('연결 키: 무작위 바이트가 128~255여도 키를 만들어요(Utilities에는 -128~127로 넘겨요)', () => {
  // 진짜 Apps Script의 Utilities는 Java byte[](-128~127)를 받아요. 무작위 32바이트는 거의 늘 128~255 값이 섞여요
  const g = bare();
  const raw = Array.from({ length: 32 }, (_, i) => 128 + i * 4); // 128, 132, …, 252
  g.gs.invRandom32_ = () => raw.slice();
  const r = g.gs.adminInvKey(ADMIN);
  const want = Buffer.from(raw).toString('base64url'); // 43자, = 없음
  assert.equal(r.link, 'https://script.google.com/macros/s/TEST/exec#gpinv1.' + want);
  assert.equal(g.props.get('invKey'), want);
  assert.equal(g.props.get('invGenKey'), Buffer.from(raw).toString('base64'));
  assert.equal(post(g, 'admin', { pin: ADMIN }, { key: want }).ok, true, '만든 키로 입구가 열려요');
  assert.equal(post(g, 'claim', { admin_pin: ADMIN }, { key: want }).claimed, true);
  assert.equal(post(g, 'roster', {}, { key: want }).ok, true, '세대 값 키로 세대 값을 셈해요');
});

test('연결 키: 다시 누르면 같은 키를 보여 줘요', () => {
  const g = bare();
  const a = g.gs.adminInvKey(ADMIN);
  const b = g.gs.adminInvKey(ADMIN);
  assert.equal(b.made, false);
  assert.equal(b.link, a.link);
});

test('연결 키: 새로 만들면 예전 키는 바로 bad_key이고 세대 값 키는 그대로예요', () => {
  const g = bare();
  const a = g.gs.adminInvKey(ADMIN);
  const gen = g.props.get('invGenKey');
  g.props.set('inv:active', SERVER);
  const before = roster(g, { key: keyOf(a.link) });
  assert.equal(before.ok, true);
  const gens0 = plain(before.staff.map((p) => p.gen));
  const b = g.gs.adminInvKey(ADMIN, true);
  assert.equal(b.made, true);
  assert.notEqual(keyOf(b.link), keyOf(a.link));
  assert.equal(post(g, 'hello', {}, { key: keyOf(a.link) }).code, 'bad_key');
  assert.equal(post(g, 'hello', {}, { key: keyOf(b.link) }).ok, true);
  assert.equal(g.props.get('invGenKey'), gen);
  const after = roster(g, { key: keyOf(b.link) });
  assert.deepEqual(plain(after.staff.map((p) => p.gen)), gens0);
  assert.equal(g.props.get('inv:active'), SERVER);
});

test('연결 키: 관리자만, 키는 기록에 안 남아요', () => {
  const g = bare();
  const lines = logs(g);
  assert.throws(() => g.gs.adminInvKey('000000'));
  assert.throws(() => g.gs.adminInvKey('246813'));
  assert.equal(g.props.get('invKey') === undefined || g.props.get('invKey') === null, true);
  const a = g.gs.adminInvKey(ADMIN);
  g.gs.adminInvKey(ADMIN);
  const k = keyOf(a.link);
  assert.equal(lines.join('\n').includes(k), false);
  assert.equal(JSON.stringify(suspects(g)).includes(k), false);
  const rows = suspects(g).filter((r) => r[2] === '재고 연결 키 만듦');
  assert.equal(rows.length, 1, '다시 보기에는 안 늘어요');
  assert.deepEqual([rows[0][1], rows[0][2], rows[0][3]], ['(사장님 화면)', '재고 연결 키 만듦', '']);
});

test('연결 키: 웹 앱 주소가 /exec 꼴이 아니면 만들지 않고 알려 줘요', () => {
  for (const url of ['', 'https://script.google.com/macros/s/TEST/dev']) {
    const g = bare();
    g.serviceUrl = url;
    assert.throws(() => g.gs.adminInvKey(ADMIN), /배포/);
    assert.equal(g.props.has('invKey'), false);
  }
});

test('연결 키: 잠금 안에서 다시 읽어 덮어쓰지 않아요', () => {
  const g = bare();
  g.onLock = () => { g.onLock = null; g.props.set('invGenKey', 'ZZZZ'); };
  g.gs.adminInvKey(ADMIN);
  assert.equal(g.props.get('invGenKey'), 'ZZZZ');
});

test('연결 키: info에는 있는지·정했는지·다녀간 때만', () => {
  const g = world();
  const h = post(g, 'hello', {});
  assert.equal(h.ok, true);
  const info = g.gs.adminToday(ADMIN).info;
  assert.deepEqual(plain(info.inv), { has: true, claimed: true, seen: h.now });
  assert.equal(JSON.stringify(g.gs.adminToday(ADMIN)).includes(KEY), false);
  assert.equal(JSON.stringify(g.gs.adminToday(ADMIN)).includes('KEY'), false);
  const b = bare();
  assert.deepEqual(plain(b.gs.adminToday(ADMIN).info.inv), { has: false, claimed: false, seen: 0 });
  const mgr = g.gs.adminToday({ name: '박시험', pin: '246813' }).info;
  assert.equal('inv' in mgr, false);
});

function selftestWorld() {
  const g = world();
  g.web.handler = (url, opts) => {
    assert.equal(url, 'https://script.google.com/macros/s/TEST/exec');
    return { code: 200, body: g.gs.doPost({ postData: { contents: opts.payload } }).getContent() };
  };
  return g;
}
const kinds = ['key', 'post', 'deploy', 'folder', 'write', 'delete', 'space'];

test('확인 버튼: 다 되면 ok와 일곱 줄', () => {
  const g = selftestWorld();
  g.gs.CODE_VER = 'abcd1234';
  const r = g.gs.adminInvTest(ADMIN);
  assert.equal(r.ok, true, JSON.stringify(r.lines));
  assert.deepEqual(plain(r.lines.map((l) => l.k)), kinds);
  assert.ok(r.lines.every((l) => l.ok === true && typeof l.text === 'string'));
  assert.equal(JSON.parse(g.web.calls[0].opts.payload).op, 'selftest');
  assert.equal(JSON.stringify(r).includes('KEY'), false);
  assert.equal(JSON.stringify(r).includes(KEY), false);
  // 예전 파일을 다시 붙여넣고 배포하면 앱은 알 수 없어서, 견줄 번호를 보여 줘요
  assert.equal(r.lines.find((l) => l.k === 'deploy').text, '배포가 최신이에요. (코드 버전 abcd1234 · 붙여넣은 파일 맨 끝 줄의 번호와 같아야 해요)');
  const dir = g.drive.folders.find((f) => f.name === '재고 백업');
  assert.ok(dir);
  assert.equal(g.drive.files.filter((f) => f.name === '연결확인.txt' && !f.trashed).length, 0);
});

test('확인 버튼: 안 되는 것은 어디서 막혔는지 알려 줘요', () => {
  const line = (r, k) => r.lines.find((l) => l.k === k);
  let g = world();
  g.props.delete('invKey');
  let r = g.gs.adminInvTest(ADMIN);
  assert.equal(r.ok, false);
  assert.equal(line(r, 'key').ok, false);
  assert.equal(r.lines.length, 1);
  assert.equal(g.web.calls.length, 0);

  g = selftestWorld();
  g.web.handler = () => ({ code: 200, body: '<html>x</html>' });
  r = g.gs.adminInvTest(ADMIN);
  assert.equal(line(r, 'post').ok, false);
  assert.match(line(r, 'post').text, /새 버전/);

  g = selftestWorld();
  g.props.set('health:ver', 'new1,dev');
  r = g.gs.adminInvTest(ADMIN);
  assert.equal(line(r, 'deploy').ok, false);
  assert.match(line(r, 'deploy').text, /배포 관리/);

  g = selftestWorld();
  g.drive.fail = 'no permission';
  r = g.gs.adminInvTest(ADMIN);
  assert.equal(r.ok, false);
  assert.equal(line(r, 'folder').ok, false);
  assert.match(line(r, 'folder').text, /권한/);

  g = selftestWorld();
  g.drive.apiDelete = 'deny';
  r = g.gs.adminInvTest(ADMIN);
  assert.equal(line(r, 'delete').ok, false);
  assert.match(line(r, 'delete').text, /휴지통/);
  assert.ok(g.drive.files.some((f) => f.name === '연결확인.txt' && f.trashed), '파일은 휴지통에 가 있어요');

  g = selftestWorld();
  g.drive.quotaFail = true;
  r = g.gs.adminInvTest(ADMIN);
  assert.equal(line(r, 'space').ok, false);
  assert.equal(r.ok, false);
});

test('화면: 재고 서버 연결 카드가 있어요', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'Admin.html'), 'utf8');
  assert.ok(html.includes('id="invCard"'));
  for (const id of ['invState', 'invMake', 'invShow', 'invFresh', 'invLink', 'invCopy', 'invTest', 'invMsg']) assert.ok(html.includes('id="' + id + '"'), id);
  assert.match(html, /call\('adminInvKey'/);
  assert.match(html, /call\('adminInvTest'/);
  const a = html.indexOf('id="staffCodeCard"'), b = html.indexOf('id="invCard"'), c = html.indexOf('id="joinLinkCard"');
  assert.ok(a > 0 && a < b && b < c);
});

test('화면: 카드 도움말은 키가 있으면 [연결 정보 보기]로 한 줄을 받으라고 해요', () => {
  // 키가 생기면 [키 만들기]는 숨고, 비슷한 [새 키 만들기]는 지금 재고 서버의 연결을 끊어요
  const html = fs.readFileSync(path.join(__dirname, '..', 'Admin.html'), 'utf8');
  const help = html.slice(html.indexOf('id="invCard"'), html.indexOf('id="invState"'));
  assert.ok(help.includes('[키 만들기]'), help);
  assert.ok(help.includes('[연결 정보 보기]'), help);
});

test('빌드: 950,000바이트를 넘으면 멈춰요', () => {
  const build = require('../build');
  assert.equal(build.MAX_DIST_BYTES, 950000);
  assert.equal(build.checkSize('a'.repeat(950000)), 950000);
  assert.throws(() => build.checkSize('a'.repeat(950001)), /950000/);
  assert.equal(build.checkSize('가'.repeat(316666)), 949998);
  assert.throws(() => build.checkSize('가'.repeat(316667)), /950000/);
});

test('빌드: 지금 dist는 상한 안이고, 넘으면 파일을 쓰기 전에 멈춰요', () => {
  const build = require('../build');
  assert.doesNotThrow(() => build.checkSize(build.bundle()));
  const src = fs.readFileSync(path.join(__dirname, '..', 'build.js'), 'utf8');
  const tail = src.slice(src.indexOf('require.main === module'));
  assert.ok(tail.indexOf('checkSize(') > 0);
  assert.ok(tail.indexOf('checkSize(') < tail.indexOf('writeFileSync'));
  // 급한 고침 중에 상한에 막히지 않게 늘 2만 바이트 넘게 남겨 둬요(모자라면 지금 알게)
  const n = Buffer.byteLength(build.bundle(), 'utf8');
  assert.ok(n <= build.MAX_DIST_BYTES - 20000, 'dist/Code.gs ' + n + '바이트: 상한까지 2만 바이트도 안 남았어요');
});

test('빌드: 붙여넣을 파일은 줄 앞 빈칸과 코드 뒤 설명도 빼고, 줄 끝 \\ 로 문자열을 잇는 줄이 생기면 멈춰요', () => {
  const build = require('../build');
  assert.equal(build.slim('function a() {\n  // 설명\n  var s = \'  안 빈칸\'; // 꼬리\n\treturn s;\n}\n'),
    'function a() {\nvar s = \'  안 빈칸\';\nreturn s;\n}\n');
  assert.throws(() => build.slim('var s = \'가\\\n  나\';\n'), /\\/);
});

test('빌드: 코드 뒤 설명을 뺄 때 문자열·정규식 안의 // 와 따옴표는 건드리지 않아요', () => {
  const build = require('../build');
  const same = [
    "var u = 'https://inv.example.com/a'; var v = \"x // y\";",
    "var q = 'it\\'s // 안 설명'; var w = \"\\\" // 안\";",
    "s = s.replace(/https?:\\/\\//g, '');",
    "s = s.replace(/[/'\"]/g, '').replace(/\\//g, '//');",
    "if (/^\\/\\/ '/.test(s)) return /['\"]\\/\\//.exec(s);",
    "var n = (a + b) / 2 / c, m = d[0] / e, k = 10 / 5;",
    "var r = a.length / 2; var t = x ? /'/ : /\"/;",
    "return /a\\/\\/b/.test(x) && y / z > 1;",
  ];
  same.forEach(l => assert.equal(build.slim(l + '\n'), l + '\n', l));
  same.forEach(l => assert.equal(build.slim('  ' + l + '   // 꼬리 \'한쪽 따옴표 \" / ` 아님'.replace('`', '') + '\n'), l + '\n', l));
  // 코드 사이의 짧은 블록 설명은 빈칸 하나로, Apps Script 표시는 그대로
  assert.equal(build.slim('f(a, /* 둘째 */ b); /* 끝 */\n'), 'f(a,  b);\n');
  assert.equal(build.slim('var a = 1; // @OnlyCurrentDoc\n'), 'var a = 1; // @OnlyCurrentDoc\n');
  // 따옴표가 줄 안에서 안 닫히면(정규식을 잘못 알아봤을 때) 조용히 넘어가지 않고 멈춰요
  assert.throws(() => build.slim("var s = 'abc;\n"), /따옴표/);
});

test('빌드: 설명을 뺀 코드도 원본과 같은 뜻이에요(함수마다 낱말 차례가 같아요)', () => {
  const vm = require('vm');
  const build = require('../build');
  const code = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
  const slim = build.slim(code);
  new vm.Script(slim); // 문법
  const run = (text) => { const c = vm.createContext({}); vm.runInContext(text, c); return c; };
  const a = run(code), b = run(slim);
  const names = Object.keys(a).filter(k => typeof a[k] === 'function');
  assert.ok(names.length > 300, String(names.length));
  // 함수 본문에서 설명과 빈칸을 뺀 글이 같은지: 원본 쪽 설명은 slim()이 아니라 여기서 한 글자씩 따로 빼요
  const strip = (f) => {
    const s = String(f);
    let out = '', i = 0, prev = '';
    const re = () => /[(,=:[!&|?{};+\-*%~^<>]/.test(prev) || prev === '' || /(?:^|[^\w$.])(?:return|typeof|case|in|of|delete|void|throw|new|else|do)$/.test(out);
    while (i < s.length) {
      const c = s[i], d = s[i + 1];
      if (c === '/' && d === '/') { while (i < s.length && s[i] !== '\n') i++; continue; }
      if (c === '/' && d === '*') { i = s.indexOf('*/', i) + 2; continue; }
      if (c === "'" || c === '"' || (c === '/' && re())) {
        let j = i + 1, cls = false;
        for (; s[j] !== c || cls; j++) { if (s[j] === '\\') j++; else if (c === '/' && s[j] === '[') cls = true; else if (c === '/' && s[j] === ']') cls = false; }
        out += s.slice(i, j + 1); prev = c === '/' ? 'x' : c; i = j + 1; continue;
      }
      if (/\s/.test(c)) { i++; continue; }
      out += c; prev = c; i++;
    }
    return out;
  };
  names.forEach(k => assert.equal(strip(b[k]), strip(a[k]), k));
  assert.ok(Buffer.byteLength(slim) < Buffer.byteLength(code) * 0.75, String(Buffer.byteLength(slim)));
});

test('빌드: 맨 위 안내에 처음 설치와 코드 바꾼 뒤(새 버전)가 있어요', () => {
  const build = require('../build');
  const text = build.bundle();
  const head = text.slice(0, text.indexOf('*/'));
  ['처음 설치', '새 배포', '코드를 바꿨을 때', '배포 관리', '새 버전', '주소가 바뀌어요'].forEach(s => assert.ok(head.includes(s), s));
  assert.ok(!head.includes('`'));
});

// README 장 하나를 제목부터 다음 '## ' 제목 앞까지 잘라요
function readmeSection(title) {
  const text = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  const a = text.indexOf('\n' + title + '\n');
  assert.ok(a >= 0, '제목 없음: ' + title);
  const b = text.indexOf('\n## ', a + 1);
  return text.slice(a, b < 0 ? text.length : b);
}

test('README: 코드를 올린 뒤 코드 버전을 견주는 곳(setup 글 · 사장님 화면 [설정] 맨 아래)을 알려 줘요', () => {
  const admin = fs.readFileSync(path.join(__dirname, '..', 'Admin.html'), 'utf8');
  assert.ok(admin.includes('출퇴근 코드 버전 '));
  for (const title of ['## 코드를 고친 뒤 다시 배포하는 법', '## 재고 서버 연결 (재고 서버를 쓸 때만)']) {
    const s = readmeSection(title);
    assert.ok(s.includes('[설정] 맨 아래 **출퇴근 코드 버전**'), title);
    assert.ok(/설정 완료![^\n]*코드 버전/.test(s), title);
  }
});

test('README: 코드 올리는 장의 1~3번에는 옛 버전에서 올릴 때만 할 일이 섞여 있지 않아요', () => {
  const s = readmeSection('## 코드를 고친 뒤 다시 배포하는 법');
  assert.ok(!s.includes('이번 버전부터'), '다음에 올릴 때 읽으면 틀린 말이 돼요');
  ['새 버전', '권한을 다시 물으면 허용하세요', '3번을 빼먹으면'].forEach((w) => assert.ok(s.includes(w), w));
  const old = s.indexOf('2026년 12월 1일 전 버전에서 올릴 때만');
  assert.ok(old > s.indexOf('3번을 빼먹으면'), '옛 버전 얘기는 1~3번 뒤에 따로');
  // 이미 잘 도는 인사정보필수를 업데이트 때마다 끄게 하면 안 돼요
  assert.ok(s.indexOf('인사정보필수') > old, '인사정보필수');
  assert.ok(s.indexOf('매주 백업') > old, '드라이브 권한');
});

test('README 문제 해결: 구글이 보낸 Apps Script 실패 메일이 무슨 뜻이고 무엇을 하면 되는지 적어요', () => {
  const line = readmeSection('## 문제 해결').split('\n').find((l) => /^- \*\*.*Apps Script.*실패.*메일.*\*\*:/.test(l));
  assert.ok(line, '메일 얘기가 한 줄로 있어요');
  ['10분마다', '저절로 다시', '빨간 띠', '개발자'].forEach((w) => assert.ok(line.includes(w), w));
});

test('README: 사장님 확인 순서가 있어요', () => {
  const s = readmeSection('## 재고 서버 연결 (재고 서버를 쓸 때만)');
  ['배포 관리', '새 버전', '새 배포', '권한', '키 만들기', '[확인]', '휴지통'].forEach(w => assert.ok(s.includes(w), w));
});

test('README: 코드를 새로 올릴 때는 1~3번만 하고 키와 재고 서버 PC는 그대로 둬요', () => {
  const s = readmeSection('## 재고 서버 연결 (재고 서버를 쓸 때만)');
  const intro = s.slice(0, s.indexOf('\n1. '));
  assert.ok(!intro.includes('코드를 새로 올릴 때 이 순서대로'), '코드를 올릴 때마다 다섯 단계를 다 하라고 하지 않아요');
  assert.ok(intro.includes('재고 서버(가게 PC)를 처음 연결할 때 1~5번을 이 순서대로 해요.'), intro);
  assert.ok(intro.includes('그 뒤에 코드를 새로 올릴 때는 1~3번만 해요(3번은 꼭 같은 배포의 새 버전으로).'), intro);
  assert.ok(intro.includes('웹 앱 주소가 그대로라서 연결 키와 재고 서버 PC의 설정은 그대로 둬요.'), intro);
  assert.ok(s.includes('[연결 정보 보기]'), '키가 있을 때 한 줄을 다시 받는 버튼');
  assert.ok(s.includes('[새 키 만들기]는 한 줄이 새어 나갔을 때만 눌러요'), '지금 재고 서버를 끊는 버튼');
});

test('README: 개발자 안내에 속성·폴더·명령이 있어요', () => {
  const s = readmeSection('## 개발자용: 재고 서버 입구(doPost)');
  ['invKey', 'invGenKey', 'inv:active', '재고 백업', '재고 서버 업데이트', 'f9-inventory-door.test.js', '950,000'].forEach(w => assert.ok(s.includes(w), w));
});

test('README: 진짜 키나 주소가 없어요', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  assert.ok(!/#gpinv1\.[A-Za-z0-9_-]{43}/.test(text));
});

test('README: 설치 전날 점검(12-14) — 처음 설치 날에 막히지 않게 적어요', () => {
  const s = readmeSection('## 재고 서버 연결 (재고 서버를 쓸 때만)');
  // 1번: Apps Script 여는 길, 통째로 바꾸기, 맨 아래 줄로 다 붙었는지 보기
  ['확장 프로그램 → Apps Script', 'Ctrl+A', '여기가 끝이에요'].forEach(w => assert.ok(s.includes(w), w));
  // 2번: 확인하지 않은 앱 화면 넘어가기
  ['setup', '고급', '설정 완료!'].forEach(w => assert.ok(s.includes(w), w));
  // 3번: 배포한 뒤 사장님 화면 새로고침
  assert.ok(s.includes('새로고침'), '새로고침');
  // 4번: 처음 설치 때는 한 줄을 미리 복사해 두지 않아요
  assert.ok(s.includes('처음 설치할 때는'), '처음 설치할 때는');
  assert.ok(s.includes('카톡'), '한 줄을 카톡·메모로 옮기지 않아요');
  // 확인 뒤 볼 것: pc_down은 보통 20~40분 뒤, 상태.json·manifest.json, 달마다 첫 백업은 12달
  ['보통 20~40분', '상태.json', 'manifest.json', '12달'].forEach(w => assert.ok(s.includes(w), w));
  assert.ok(!s.includes('가짜 구글'), '사장님이 모르는 개발자 말');
  // 안내에 적은 글이 코드에 그대로 있어요
  const code = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
  const admin = fs.readFileSync(path.join(__dirname, '..', 'Admin.html'), 'utf8');
  assert.ok(code.includes('설정 완료!'));
  assert.ok(code.includes('처음 보는 폰에서 사장님 화면에 들어왔어요') && s.includes('처음 보는 폰에서 사장님 화면에 들어왔어요'));
  assert.ok(admin.includes('아직 연결한 재고 서버가 없어요.') && s.includes('아직 연결한 재고 서버가 없어요.'));
  assert.ok(code.includes("'재고 서버 PC가 꺼졌거나 인터넷이 끊긴 것 같아요'") && s.includes('재고 서버 PC가 꺼졌거나 인터넷이 끊긴 것 같아요'));
});

test('README: 새 눈 확인(12-14) — 사장님 화면 단추 이름과 실제 동작에 맞춰 적어요', () => {
  const s = readmeSection('## 재고 서버 연결 (재고 서버를 쓸 때만)');
  const code = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
  const admin = fs.readFileSync(path.join(__dirname, '..', 'Admin.html'), 'utf8');
  // 화면 안 [새로고침] 단추는 자료만 다시 불러요. 새 배포 화면은 키보드 F5로 열어요.
  assert.ok(admin.includes('id="refresh">새로고침</button>'));
  assert.ok(s.includes('**F5**'), 'F5');
  // 한 줄 칸은 [설정]이 아닌 탭으로 가야 지워져요.
  assert.ok(/if \(t !== 'set'\) \{ \$\('invLink'\)\.value = ''/.test(admin));
  assert.ok(s.includes('**[오늘]** 탭'), '[오늘] 탭');
  // setup은 실행 로그와 시트 알림에 '설정 완료!'를 보여요. 끝의 '처음이면 … 웹 앱으로 배포하세요'는 처음 설치 얘기라, 코드를 올릴 때는 3번(새 버전)으로 해요.
  assert.ok(code.includes('console.log(msg);') && code.includes('웹 앱으로 배포하세요'));
  assert.ok(s.includes('실행 로그') && s.includes('웹 앱으로 배포하세요'), '실행 로그');
  // 사장님 화면 주소 찾는 곳(시트 메뉴)
  assert.ok(code.includes("addItem('사장님 화면·직원 화면 주소 보기'"));
  assert.ok(s.includes('사장님 화면·직원 화면 주소 보기'), '메뉴');
  // 서버 PC에서는 '이 폰에서 기억하기'를 체크하지 않아요.
  assert.ok(admin.includes('이 폰에서 기억하기'));
  assert.ok(s.includes("'이 폰에서 기억하기'는 체크하지 않아요"), '기억하기');
});

test('README: 마지막 확인(12-14) — 권한 체크 칸, 로그아웃, [설정] 탭 사진', () => {
  const s = readmeSection('## 재고 서버 연결 (재고 서버를 쓸 때만)');
  const admin = fs.readFileSync(path.join(__dirname, '..', 'Admin.html'), 'utf8');
  // 2025년부터 권한 창은 권한마다 체크 칸이 있어요. 모두 선택 → 계속.
  assert.ok(s.includes('**모두 선택**') && s.includes('**계속**'), '모두 선택');
  // 탭만 닫으면 '닫은 탭 다시 열기'로 비밀번호 없이 열려요. [이 폰에서 로그아웃]을 눌러요.
  assert.ok(admin.includes('id="logout"') && admin.includes('이 폰에서 로그아웃</button>'));
  assert.ok(s.includes('**[이 폰에서 로그아웃]**'), '로그아웃');
  // 시트의 [설정] 탭에는 관리자PIN이 그대로 보여요. 사진을 찍지 않아요.
  assert.ok(s.includes('[설정] 탭') && s.includes('사진을 찍지 않아요'), '[설정] 탭 사진');
});

test('README: 세 번째 확인(12-14) — 시트는 [매장] 탭에서만 찍어요', () => {
  const s = readmeSection('## 재고 서버 연결 (재고 서버를 쓸 때만)');
  const code = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
  // [직원] 탭의 PIN은 재고 앱 비밀번호이고, [인사] 탭에는 주민번호·계좌번호가 보여요.
  assert.ok(code.includes("staff: '직원'") && code.includes("hr: '인사'") && code.includes("store: '매장'"));
  assert.ok(code.includes("var STAFF_HEAD = ['이름', '매장', 'PIN'"));
  assert.ok(s.includes('**[직원] 탭**') && s.includes('**[인사] 탭**'), '[직원]·[인사] 탭 사진');
  assert.ok(s.includes('**[매장]**'), '[매장] 탭에서 찍어요');
});
