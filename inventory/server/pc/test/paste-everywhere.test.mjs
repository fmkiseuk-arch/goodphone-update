// PC 어디서나 붙이기 · 찍기(설계 4-2 ~ 4-4). 앞쪽은 화면 없는 셈, 뒤쪽은 진짜 app.js · view-slip.js를 가짜 화면에 띄워 눌러 봐요.
// 값은 모두 지어낸 것이에요. 진짜 서버는 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as E from '../paste-everywhere.js';
import { endKey, keyMeter } from '../intake-list.js';
import { badTexts, costPlan, costsSaid, looksText } from '../cost-paste.js';
import * as M from '../lookup-many.js';
import { readStock } from '../paste-read.js';
import { fakePage } from './fake-page.mjs';

const APPLE = 'QW3RT5YU8P';
const APPLE2 = 'GPTEST0001';
const EAN = '8806097679431';
const IMEI = '490154203237518';

// ───────── PX-1 찍개 알아보기 ─────────

const press = (key, timeStamp, more = {}) => ({
  key, code: { ' ': 'Space' }[key] || (/^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key),
  timeStamp, repeat: false, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...more,
});
/** 글쇠를 gap ms마다 하나씩 눌러 받은 답들. keys는 글자나 글쇠 이름이에요. */
function run(spot, keys, { gap = 10, from = 1000 } = {}) {
  return keys.map((k, i) => spot.down(typeof k === 'string' ? press(k, from + i * gap) : { ...press(k.key, from + i * gap), ...k }));
}
/** 화면을 막 연 때의 끝 글쇠 기억(아직 아무것도 안 찍었어요). */
const untouched = { ...endKey };
const stops = got => got.map(r => Boolean(r.stop));

test('찍개: 빠르게 일곱 자 넘게 치고 Enter나 Tab이면 찍은 글이에요. 셋째 글쇠부터 막아요', () => {
  for (const end of ['Enter', 'Tab']) {
    const got = run(E.scanSpotter(), [...'1234567', end]);
    assert.equal(got.at(-1).text, '1234567', end);
    assert.deepEqual(stops(got), [false, false, true, true, true, true, true, true], end);
  }
  assert.equal(run(E.scanSpotter(), [...APPLE, 'Enter'], { gap: 45 }).at(-1).text, APPLE);
});

test('찍개: 끝의 검사 글자가 빈칸이어도 글이고, 그 Space도 막아요', () => {
  const got = run(E.scanSpotter(), [...'SMA175AA1234579 ', 'Enter']);
  assert.equal(got.at(-1).text, 'SMA175AA1234579 ');
  assert.ok(got.at(-2).stop, 'Space가 단추를 눌러요');
});

test('찍개: 한글 자판으로 찍힌 것도 눌린 글쇠로 알아봐요(자모로 오든 Process로 오든)', () => {
  const jamo = { q: 'ㅂ', w: 'ㅈ', r: 'ㄱ', t: 'ㅅ', y: 'ㅛ', u: 'ㅕ', p: 'ㅔ' };
  const keys = [...APPLE.toLowerCase()].map(c => ({ key: jamo[c] || c, code: /\d/.test(c) ? `Digit${c}` : `Key${c.toUpperCase()}` }));
  assert.equal(run(E.scanSpotter(), [...keys, 'Enter']).at(-1).text, APPLE);
  const ime = [...APPLE].map(c => ({ key: 'Process', code: /\d/.test(c) ? `Digit${c}` : `Key${c}` }));
  assert.equal(run(E.scanSpotter(), [...ime, 'Enter']).at(-1).text, APPLE);
  const check = [...[...'AXE1234567'].map(c => ({ key: 'Process', code: /\d/.test(c) ? `Digit${c}` : `Key${c}` })), { key: 'Process', code: 'Digit5', shiftKey: true }];
  assert.equal(run(E.scanSpotter(), [...check, 'Enter']).at(-1).text, 'AXE1234567%');
});

test('찍개: 대문자를 치려고 누르는 Shift와 CapsLock은 세지 않아요', () => {
  const keys = ['CapsLock', ...[...APPLE].flatMap(c => (/[A-Z]/.test(c) ? ['Shift', { key: c, shiftKey: true }] : [c]))];
  for (const end of ['Enter', { key: 'Enter', shiftKey: true }]) assert.equal(run(E.scanSpotter(), [...keys, end], { gap: 4 }).at(-1).text, APPLE);
});

test('사람: 천천히 친 글자 · 60ms마다 친 글자 · 누르고 있는 글쇠는 하나도 안 막고 Enter도 그대로예요', () => {
  for (const gap of [180, 60]) {
    const got = run(E.scanSpotter(), [...'1234567890', 'Enter'], { gap });
    assert.deepEqual(got.filter(r => r.stop || r.text !== undefined), [], `${gap}ms`);
  }
  const held = run(E.scanSpotter(), [...Array.from({ length: 12 }, (_, i) => ({ key: '1', repeat: i > 0 })), 'Enter'], { gap: 33 });
  assert.deepEqual(stops(held), held.map(() => false));
  assert.deepEqual(stops(run(E.scanSpotter(), [' ', 'Enter', 'Tab', 'Escape', 'ArrowDown'], { gap: 10 })), [false, false, false, false, false]);
});

test('사람: 바로 가기(Ctrl · Alt · Meta)는 안 막고, 치던 것을 새로 세요', () => {
  const spot = E.scanSpotter();
  const got = run(spot, ['1', '2', { key: 'v', ctrlKey: true }, { key: 'c', metaKey: true }, { key: 'ArrowLeft', altKey: true }]);
  assert.deepEqual(stops(got), [false, false, false, false, false]);
  assert.equal(run(spot, ['1', '2', '3', '4', '5', 'Enter'], { from: 1060 }).at(-1).text, undefined, '바로 가기 앞의 글자까지 이어 셌어요');
  assert.deepEqual(run(E.scanSpotter(), [...'1234567', { key: 'Enter', ctrlKey: true }]).at(-1), {}, '찍개는 Ctrl+Enter를 안 쳐요');
});

test('찍개: 일곱 자가 안 되면 번호로 안 봐요. 그래도 그 Enter가 단추를 누르지는 않아요', () => {
  const got = run(E.scanSpotter(), [...'123456', 'Enter']);
  assert.equal(got.at(-1).text, undefined);
  assert.ok(got.at(-1).stop);
  // 손으로 친 Enter는 앞에 무엇을 쳤든 그대로예요
  const spot = E.scanSpotter();
  run(spot, [...'123']);
  assert.ok(!spot.down(press('Enter', 1220)).stop);
});

test('찍개: 바쁜 PC에서 한 번 멈칫해도 한 글이고, 손으로 친 글자는 뒤이어 찍은 글에 안 섞여요', () => {
  const late = [...IMEI].map((c, i) => press(c, 1000 + i * 5 + (i > 7 ? 140 : 0)));
  const spot = E.scanSpotter();
  const got = [...late, press('Enter', late.at(-1).timeStamp + 5)].map(ev => spot.down(ev));
  assert.equal(got.at(-1).text, IMEI);
  const mixed = E.scanSpotter();
  mixed.down(press('7', 1000));
  mixed.down(press('7', 1200));
  assert.equal(run(mixed, [...APPLE, 'Enter'], { from: 1350 }).at(-1).text, APPLE);
  // 멈칫한 바로 뒤의 Space도 찍개의 것이에요
  const label = E.scanSpotter();
  run(label, [...'SMS942N256']);
  assert.ok(label.down(press(' ', 1210)).stop);
});

test('찍개: 숫자만 든 긴 바코드에서 멈칫해도 뒤의 일곱 자리만 떼지 않아요(앞에 사람이 단추를 눌렀어도요)', () => {
  for (const head of ['88', '880']) {
    for (const before of [[], [press(' ', 850)], [press('a', 0), press(' ', 850)]]) {
      const spot = E.scanSpotter();
      before.forEach(ev => spot.down(ev));
      run(spot, [...head]);
      assert.equal(run(spot, [...'1234567', 'Enter'], { from: 1140 }).at(-1).text, `${head}1234567`);
    }
  }
});

test('찍개: 끝에 Enter를 두 번 치거나 Ctrl+J를 치는 찍개의 것도 막고, 한참 뒤의 Enter는 그대로예요', () => {
  const spot = E.scanSpotter();
  run(spot, [...'1234567', 'Enter']);
  assert.ok(spot.down(press('Enter', 1080)).stop);
  assert.ok(spot.down(press('j', 1085, { ctrlKey: true })).stop);
  assert.ok(!spot.down(press('Enter', 1600)).stop);
  assert.ok(!spot.down(press('j', 1700, { ctrlKey: true })).stop);
  assert.equal(run(spot, [...'7654321', 'Enter'], { from: 3000 }).at(-1).text, '7654321', '다음 것을 못 읽어요');
});

test('찍개: 막은 글쇠는 뗄 때도 막아요(Space는 뗄 때 단추를 눌러요). 안 막은 것은 그대로예요', () => {
  const spot = E.scanSpotter();
  run(spot, [...'SMA175AA1234579 ', 'Enter']);
  assert.ok(spot.up(press(' ', 1200)));
  assert.ok(spot.up(press('Enter', 1200)));
  assert.ok(!spot.up(press('Enter', 1300)));
  assert.ok(!spot.up(press('Escape', 1300)));
});

test('찍개: 뗀 것을 못 들은 글쇠가 있어도, 다음에 사람이 누른 Space는 단추를 눌러요', () => {
  const spot = E.scanSpotter();
  run(spot, [...'SMA175AA1234579 ', 'Enter']);
  assert.ok(!spot.down(press(' ', 9000)).stop);
  assert.ok(!spot.up(press(' ', 9100)));
});

test('찍개: 끝에 덤으로 오는 Enter는 화면이 바뀌어 커서가 글 칸에 가 있어도 찍개의 것이에요', () => {
  const spot = E.scanSpotter();
  run(spot, [...'1234567', 'Enter']);
  assert.ok(spot.running(press('Enter', 1075)));
  assert.ok(!spot.running(press('Enter', 1400)));
});

test('찍개: 치는 중인지 물을 수 있어요(그사이 화면을 옮기면 남은 글자가 다른 칸에 들어가요)', t => {
  let now = 5000;
  t.mock.method(performance, 'now', () => now);
  const spot = E.scanSpotter();
  assert.ok(!spot.running(press('1', 1000)));
  run(spot, [...'12']);
  assert.ok(spot.running(press('3', 1030)));
  assert.ok(!spot.running(press('3', 1200)));
  assert.ok(spot.busy());
  spot.down(press('Escape', 1040));
  assert.ok(!spot.busy());
  // 한 글자만 치고 말았으면 끝없이 기다리지 않아요
  spot.down(press('1', 2000));
  assert.ok(spot.busy());
  now += 301;
  assert.ok(!spot.busy());
});

/** 번호를 적으면 안 되는 칸(입고가 · 사유)에 친 것처럼 들려줘요. 칸의 글도 같이 늘어요. */
function runIn(spot, keys, { gap = 10, from = 1000, value = '', el = 'ㄱ' } = {}) {
  let had = value;
  return [...keys].map((k, i) => {
    const got = spot.down(press(k, from + gap * i), { el, value: had });
    if (!got.stop && k.length === 1) had += k;
    return got;
  });
}

test('찍개: 입고가 · 사유 칸에 찍으면 글자는 안 막고, 끝의 Enter · Tab을 막으며 찍기 전의 칸을 돌려줘요', () => {
  for (const end of ['Enter', 'Tab']) {
    const got = runIn(E.scanSpotter(), [...'4400012', end], { value: '300' });
    assert.deepEqual(got.slice(0, -1), Array.from('4400012', () => ({})), '사람이 친 금액일 수 있어서 글자는 못 막아요');
    assert.deepEqual([got.at(-1).stop, got.at(-1).text, got.at(-1).cells[0]], [true, '4400012', { el: 'ㄱ', value: '300' }]);
  }
  // 손으로 친 바로 뒤에 찍었으면 손으로 친 것까지는 남아요
  const spot = E.scanSpotter();
  runIn(spot, [...'30'], { gap: 180 });
  const got = runIn(spot, [...APPLE, 'Enter'], { from: 1340, value: '30' });
  assert.deepEqual([got.at(-1).text, got.at(-1).cells[0].value], [APPLE, '30']);
  // 칸 밖에 찍은 것은 돌려줄 칸이 없어요
  assert.deepEqual(run(E.scanSpotter(), [...'4400012', 'Enter']).at(-1), { stop: true, text: '4400012', cells: [] });
});

test('찍개: 찍는 가운데 커서가 다른 입고가 칸으로 옮겨 가면 두 칸을 다 돌려줘요', () => {
  const spot = E.scanSpotter();
  runIn(spot, [...'440'], { el: 'ㄱ' });
  const got = runIn(spot, [...'0012', 'Enter'], { from: 1030, el: 'ㄴ', value: '500' });
  assert.equal(got.at(-1).text, '4400012');
  assert.deepEqual([...new Set(got.at(-1).cells.map(c => c.el))], ['ㄱ', 'ㄴ']);
  assert.equal(got.at(-1).cells.find(c => c.el === 'ㄴ').value, '500');
});

test('사람: 입고가 칸에 숫자를 굴려 쳐도(000) 글자도 Enter도 안 막아요', () => {
  const spot = E.scanSpotter();
  runIn(spot, [...'300'], { gap: 180 });
  assert.deepEqual(runIn(spot, [...'000', 'Enter'], { from: 1540, gap: 25, value: '300' }), [{}, {}, {}, {}]);
  assert.deepEqual(runIn(E.scanSpotter(), [...'1250000', 'Enter'], { gap: 60 }), Array.from('12500000', () => ({})));
});

test('찍개: 쉬지 않고 이어 찍어도 다음 번호의 Enter를 앞 번호의 덤으로 버리지 않아요', () => {
  for (const extra of [[], ['Enter'], [{ key: 'j', ctrlKey: true }]]) {
    for (const wait of [0, 30, 90]) {
      const spot = E.scanSpotter();
      let at = 1000;
      const got = [];
      for (let i = 0; i < 8; i += 1) {
        for (const k of [...`440001${i}`, 'Enter', ...extra]) {
          got.push(spot.down(press(typeof k === 'string' ? k : k.key, at, typeof k === 'string' ? {} : k)));
          at += 5;
        }
        at += wait;
      }
      assert.deepEqual(got.map(r => r.text).filter(Boolean), Array.from({ length: 8 }, (_, i) => `440001${i}`), `${wait}ms`);
    }
  }
});

test('찍개: 글 칸에 커서가 가 있으면 새로 찍는 글자는 그 칸의 것이고, 칸 밖에서 시작된 찍기는 끝까지 막아요', () => {
  const spot = E.scanSpotter();
  run(spot, [...'1234567', 'Enter']);
  assert.ok(!spot.running(press('7', 1080)), '다음 번호의 첫 글자예요');
  assert.ok(spot.running(press('Enter', 1080)));
  // Ctrl+J를 덤으로 치는 찍개는 Control부터 눌러요. 글자가 왔으면 그 뒤의 Enter는 새 번호의 끝이에요
  spot.pass(press('Control', 1080));
  assert.ok(spot.running(press('j', 1080, { ctrlKey: true })));
  spot.pass(press('7', 1080));
  assert.ok(!spot.running(press('Enter', 1085)));
  // 첫 글자만 칸 밖에 친 뒤 커서가 글 칸으로 갔어요
  spot.down(press('7', 1080));
  assert.ok(spot.running(press('6', 1085)));
  assert.ok(spot.down(press('6', 1085), null, true).stop);
});

test('찍개: 화면을 연 바로 뒤의 붙이기 글쇠(Ctrl+V)는 찍은 것이 없으니 막지 않아요', t => {
  const kept = { ...endKey };
  t.after(() => Object.assign(endKey, kept));
  Object.assign(endKey, untouched);
  const spot = E.scanSpotter();
  assert.ok(!spot.down({ ...press('v', 60), ctrlKey: true }).stop);
  assert.ok(!spot.down({ ...press('Tab', 70) }).stop);
  // 찍은 바로 뒤에 덤으로 온 Ctrl+J는 그대로 막아요
  run(spot, [...'4400012', 'Enter'], { from: 200 });
  const after = endKey.from + 20;
  assert.ok(spot.down({ ...press('j', after), ctrlKey: true }).stop);
});

test('찍개: 끝 글쇠를 안 보내면 찍은 글을 따로 꺼내 줘요. 아직 치는 중이거나 사람이 친 것이면 없어요', t => {
  let now = 5000;
  t.mock.method(performance, 'now', () => now);
  endKey.sends = null;
  const spot = E.scanSpotter();
  run(spot, [...'4400012']);
  now += 400;
  assert.equal(spot.late(), null, '아직 치는 중일 수 있어요: 상품 바코드의 앞 일곱 자리일 수 있어요');
  now += 200;
  assert.deepEqual(spot.late(), { text: '4400012', cells: [] });
  assert.equal(spot.late(), null);
  runIn(spot, [...'4400012'], { from: 3000, value: '5' });
  now += 600;
  assert.equal(spot.late().cells[0].value, '5');
  // 칸 안에서는 통째로 번호일 때만이에요: 글을 대신 쳐 주는 프로그램도 있어요
  runIn(spot, [...'ABCDE FGHIJ'], { from: 5000 });
  now += 1000;
  assert.equal(spot.late(), null);
  run(spot, [...'1234567'], { from: 7000, gap: 180 });
  now += 1000;
  assert.equal(spot.late(), null);
});

test('찍개: 이어 찍은 둘이 붙은 글을 알아봐요. 하나가 그만큼 긴 바코드는 아니에요', () => {
  for (const text of ['5123456789047654321', 'SM-S942NZKAKOO7654321', '1PMTXA3KH/A1234567', `SMA175AA1234567Z${IMEI}`, `SMA175AA1234567 ${IMEI}`]) assert.equal(E.gluedScan(text), true, text);
  for (const text of ['SMA175AA1234567Z', 'SM-S942NZKAKOO', EAN, '8982301234567890123', `010${EAN}211234567`, '1234567 512GB 블랙 900000']) assert.equal(E.gluedScan(text), false, text);
});

test('찍개: 끝 글쇠가 안 온 글은 잘린 것일 수 있는 만큼만 기다려요. 끝 글쇠를 보내던 찍개면 더 오래예요', () => {
  endKey.sends = null;
  // 끝 검사 글자까지 맞는 갤럭시 원문 · 별표까지 온 Code 39는 잘릴 수 없어서 글쇠 사이의 넷 배(0.12초 ~ 0.3초)면 돼요
  assert.deepEqual([5, 45, 90].map(pace => E.restFor('SMA175AA1234567Z', pace)), [120, 180, 300]);
  assert.equal(E.restFor(`*${APPLE}*`, 5), 120);
  // 대문자 잠금이나 한글 자판이어도 다 온 글이에요
  for (const text of ['sma175aa1234567z', 'ㄴㅡㅁ175ㅁㅁ1234567ㅋ']) assert.equal(E.restFor(text, 5), 120, text);
  // 앞부분만으로도 번호나 상품 바코드처럼 보이는 글: 찍개가 가운데서 0.28초까지 멈칫해도 안 잘려요
  // 옛 아이폰 원문(S + 12자)의 앞 열한 자도 'S + 열 자'예요
  for (const text of [APPLE, `S${APPLE}`, EAN, IMEI, '123456789012']) assert.equal(E.restFor(text, 5), 400, text);
  // 보통의 갤럭시 번호는 1초까지 안 기다려요
  for (const text of ['1234567', '7654321', ']C01234567', '3012345']) assert.equal(E.restFor(text, 5), 600, text);
  // 더 긴 바코드의 앞부분일 수 있는 글은 한 번 찍은 것이 갈라질 수 있는 1초까지 기다려요: 상품 바코드 · IMEI · 유심 번호의 앞 7자리 · S 다음 아홉
  // 자 · 갤럭시 원문의 앞(한글 자판으로 와도요. 검사 글자가 빈칸이라 안 보이는 것도요) · 아직 무엇인지 모르는 긴 숫자
  for (const text of [
    '8806097', ']E08806097', '0880609', '0190199', '1901990', '8859099', '0885909', '6941234', '3567890', '8612345', '0112345', '8982123', 'SQW3RT5YU8', 'ㄴㅂㅈ3ㄱㅅ5ㅛㅕ8',
    'SMA175AA12', 'sma175aa123', 'SMF724NZ1563745', '88060976', '12345678', '49015420323751', '12345678901',
  ]) assert.equal(E.restFor(text, 5), 1000, text);
  endKey.sends = true;
  assert.equal(E.restFor('SMA175AA1234567Z', 5), 1000);
  assert.equal(E.restFor('SMA175AA1234567Z', 5, true), 120, '앞의 것도 끝 글쇠가 없었으면 다른 찍개로 바꾼 것이에요');
  endKey.sends = null;
  for (const text of [EAN, IMEI, '1234567']) assert.equal(E.restFor(text, 5, false, true), 1000, '멈칫해서 갈라진 조각들을 이은 글은 더 이어질 수 있어요');
});

test('찍개: 0.3초 넘게 멈칫해서 갈라진 조각도 합치면 바코드인 것은 한 번 찍은 것이에요. 뒤의 7자리를 갤럭시 번호로 안 봐요', () => {
  /** 조각 사이마다 wait씩 멈칫해요. */
  const slip = (wait, ...parts) => {
    const spot = E.scanSpotter();
    let from = 1000;
    for (const p of parts) {
      run(spot, [...p], { gap: 5, from });
      from += p.length * 5 + wait;
    }
    return spot.down(press('Enter', from - wait));
  };
  for (const wait of [310, 500, 900]) {
    assert.equal(slip(wait, '880609', '7679431').text, EAN);
    assert.equal(slip(wait, '8806097', '679431').text, EAN);
    assert.equal(slip(wait, '4901', '54203237518').text, IMEI);
    assert.equal(slip(wait, 'SQW3RT5YU8', 'P').text, `S${APPLE}`);
    assert.equal(slip(wait, 'SMA1', '75AA12', '34567Z').text, 'SMA175AA1234567Z');
    // 합쳐도 아는 바코드가 아니고 숫자뿐이면 어디서 잘렸는지 몰라요: 뒤의 7자리를 번호로 넣지 않게 통째로예요
    assert.equal(slip(wait, '99', '9609', '7679431').text, '9996097679431');
    // 앞의 것도 뒤의 것도 저마다 바코드면 끝 글쇠 없이 따로 찍은 둘이에요. 송장처럼 숫자뿐이라 모르는 긴 것도요
    for (const [one, other] of [[APPLE, EAN], ['123456789013', APPLE], ['12345678901', `S${APPLE}`]]) {
      const two = slip(wait, one, other);
      assert.deepEqual([two.before, two.text], [[{ text: one, cells: [] }], other]);
    }
  }
  assert.equal(slip(1100, '880609', '7679431').text, '7679431', '1초를 쉬었으면 따로예요');
});

test('찍개: 느린 찍개(글쇠 사이 90ms까지)는 사이가 고르고 바코드일 때만 찍개예요. 일곱 자리는 금액 칸 밖에서만이에요', () => {
  /** 글쇠 사이가 base의 ±12% 안에서 흔들려요. */
  const beat = (spot, text, base, wobble = [0, 0.12, -0.12, 0.06, -0.06], cell = null) => {
    let at = 1000;
    const got = [...text, 'Enter'].map((k, i) => { at += i ? base * (1 + wobble[i % 5]) : 0; return spot.down(press(k, at), cell); });
    return got.at(-1);
  };
  for (const base of [55, 60, 70, 80]) {
    for (const text of [APPLE, `S${APPLE}`, 'SMA175AA1234567Z', EAN, IMEI, '123456789012']) assert.equal(beat(E.scanSpotter(), text, base).text, text, `${base}ms ${text}`);
    // 바코드가 아닌 글 · 금액 칸의 일곱 자리는 사람이 빨리 친 것일 수 있어요
    for (const text of ['12500000', '1234567890', 'macbookpro']) assert.deepEqual(beat(E.scanSpotter(), text, base), {}, `${base}ms ${text}`);
    assert.deepEqual(beat(E.scanSpotter(), '1250000', base, undefined, { el: 'cost' }), {}, `${base}ms`);
    assert.equal(beat(E.scanSpotter(), '1250000', base).text, '1250000', `${base}ms`);
    assert.equal(beat(E.scanSpotter(), '1250000', base, undefined, { el: 'why', free: true }).text, '1250000', `${base}ms`);
  }
  for (const base of [100, 120]) assert.deepEqual(beat(E.scanSpotter(), APPLE, base), {}, `${base}ms`);
  // 빠른 손은 글쇠 사이가 들쭉날쭉해요
  for (const wobble of [[0, 0.9, -0.2, 0.3, -0.4], [0, 0.1, 1, -0.1, 0.2]]) assert.deepEqual(beat(E.scanSpotter(), APPLE, 75, wobble), {}, wobble.join());
});

test('찍개: 앞뒤에 붙는 안 보이는 글쇠(STX · ETX · GS는 Ctrl+글쇠로 와요)와 AIM 표시 · 별표가 있어도 같은 글이고, 브라우저의 바로 가기로 안 새요', () => {
  const ctrl = key => [{ key: 'Control' }, { key, ctrlKey: true, code: { '[': 'BracketLeft', ']': 'BracketRight' }[key] || `Key${key.toUpperCase()}` }];
  for (const text of [`S${APPLE}`, `]C0S${APPLE}`, `]E0${EAN}`, `*${APPLE}*`]) {
    for (const end of [['Enter'], ['Tab'], ['Enter', ...ctrl('j')], ['Enter', 'Enter'], ['Tab', 'Enter']]) {
      const spot = E.scanSpotter();
      const got = run(spot, [...ctrl('b'), ...text, ...ctrl('c'), ...end], { gap: 5 });
      assert.deepEqual(got.map(r => r.text).filter(Boolean), [text], `${text} ${JSON.stringify(end)}`);
      // 글자가 시작된 뒤로는 하나도 안 새요. Control을 누르는 것만으로는 아무 일도 없어요
      const keys = [...ctrl('b'), ...text, ...ctrl('c'), ...end];
      got.forEach((r, i) => { if (i > 4 && keys[i].key !== 'Control') assert.ok(r.stop, `${text}: ${i}번째 ${JSON.stringify(keys[i])}가 샜어요`); });
    }
    const spot = E.scanSpotter();
    assert.equal(run(spot, [...text.slice(0, 6), ...ctrl(']'), ...text.slice(6), 'Enter'], { gap: 5 }).at(-1).text, text, 'GS가 글을 갈랐어요');
  }
  // 사람이 글자를 치고 누른 바로 가기는 그대로예요
  const spot = E.scanSpotter();
  assert.deepEqual(run(spot, [...'1234', { key: 'v', ctrlKey: true }], { gap: 180 }).at(-1), {});
});

test('찍개: 한글 자판이어도 AIM 표시 · 별표의 글쇠를 읽어요', () => {
  const process = (code, shiftKey = false) => ({ key: 'Process', code, shiftKey });
  assert.deepEqual([process('BracketRight'), process('Digit8', true), process('Digit8')].map(ev => E.keyChar(press('Process', 0, ev))), [']', '*', '8']);
  const got = run(E.scanSpotter(), [process('BracketRight'), process('KeyC', true), process('Digit0'), ...[...`S${APPLE}`].map(c => process(/\d/.test(c) ? `Digit${c}` : `Key${c}`)), 'Enter'], { gap: 5 });
  assert.equal(got.at(-1).text, `]C0S${APPLE}`);
});

test('고르기 칸에서 사람이 친 글자: 브라우저처럼 그 글자로 시작하는 줄을 골라요', () => {
  const options = ['고르기', 'KT', 'SKT', 'LG U+', 'KT 자급', '24개월', '36개월'].map((textContent, i) => ({ textContent, disabled: i === 0 }));
  assert.equal(E.typeAhead(options, 0, 's'), 2);
  assert.equal(E.typeAhead(options, 1, 'K'), 4, '같은 글자를 또 치면 다음 줄이에요');
  assert.equal(E.typeAhead(options, 4, 'KK'), 1);
  assert.equal(E.typeAhead(options, 0, '36'), 6);
  assert.equal(E.typeAhead(options, 1, 'KT'), 1, '낱말을 이어 치는 중이면 지금 줄도 봐요');
  assert.equal(E.typeAhead(options, 0, '고'), -1, '못 고르는 줄이에요');
  assert.equal(E.typeAhead([], -1, 'K'), -1);
});

test('찍은 글 하나: 바코드 원문 · 한글 자판도 번호만. 번호가 아니면 무엇을 찍었는지 말해요', () => {
  for (const text of [APPLE, APPLE.toLowerCase(), `S${APPLE}`, 'ㅂㅈ3ㄱㅅ5ㅛㅕ8ㅔ', 'ㄴㅂㅈ3ㄱㅅ5ㅛㅕ8ㅔ']) assert.equal(E.readScan(text).number, APPLE, text);
  for (const text of ['1234567', 'SMA175AA1234567Z', 'AXE1234567%']) assert.equal(E.readScan(text).number, '1234567', text);
  const say = text => { const got = E.readScan(text); assert.equal(got.number, null); return got.say; };
  assert.equal(say(IMEI), 'IMEI예요. 일련번호 바코드를 찍어 주세요');
  assert.equal(say(EAN), '상품 바코드예요. 일련번호 바코드를 찍어 주세요');
  assert.equal(say('MHQD3KH/A'), '번호를 못 읽었어요. 일련번호 바코드를 찍어 주세요');
  // 옛 아이폰(12자)처럼 번호인지 모르는 글은 서버에 물어볼 수 있게 남겨요. IMEI · 상품 바코드 · 부호가 든 글은 아니에요
  assert.deepEqual(['C8PTESTSN012', IMEI, EAN, 'MHQD3KH/A'].map(t => E.readScan(t).code), ['C8PTESTSN012', null, null, null]);
});

// ───────── PX-2 어디서나 붙이기: 셈 ─────────

test('붙인 글: 일련번호가 확실한 것이 있을 때만 옮겨요. 금액 · 날짜 · 전화 · 주민번호 · 모델명뿐이면 없어요', () => {
  assert.deepEqual(E.readPaste(`모델\t색\t번호\nSM-S942N_256G\t블랙\t1234567\n아이폰 17 프로\t블랙\t${APPLE}`), { ask: ['1234567', APPLE], all: ['1234567', APPLE], left: 1, guest: false });
  assert.deepEqual(E.readPaste('1234567\nT000001'), { ask: ['1234567'], all: ['1234567', 'T000001'], left: 0, guest: false });
  for (const text of ['', '안녕하세요', '1,234,567원', '2026-12-22', '010-1234-5678', '김가상 900101-1234567 010-1234-5678', 'SM-S942N_256G 블랙', IMEI, EAN, '없는글 T101']) {
    assert.equal(E.readPaste(text), null, text);
  }
});

test('손님 글: 주민번호를 어떻게 적었든 알아봐요. 날짜 곁의 갤럭시 번호 · 상품 바코드 · 전화 · 계좌는 주민번호가 아니에요', () => {
  for (const id of [
    '900101-1234567', '900101 - 1234567', '9001011234567', '900101 1234567', '900101\t1234567', '900101.1234567', '900101_1234567', '900101/1234567', '900101·1234567', '900101ㅡ1234567', '900101~1234567',
    '90.01.01-1234567', '90.01.01 1234567', '150203\t3234567', '900101-1******', '900101-*******', '900101 1xxxxxx', '900101-1●●●●●●', '9001011XXXXXX', '９００１０１－１２３４５６７',
  ]) assert.ok(E.hasRrn(`김가상\t${id}\t경기도 가상시`), id);
  for (const text of [
    '251201\t4400012', '251201 1234567', '251201/3400012', '26.01.05\t7654321', EAN, '8806095123455', '8806091123459', IMEI, '110-123-456789', '123456-78-901234', '010-1234-5678', '1234567\t1155000',
    '900101', '991399\t1234567', 'SM-S942N_256G 1234567', '7751471\t1234567', APPLE,
  ]) assert.ok(!E.hasRrn(text), text);
});

test('손님 글: 이름 뒤의 괄호에 적은 24 ~ 29년 생일도 주민번호예요. 뒷자리가 폰의 번호로 목록에 안 올라가요', () => {
  for (const text of ['김새봄(250315) 3234567 010-1111-2222', '김새봄(250315) 3234567', '김새봄 (25.03.15) 3234567\n연락처 010-1111-2222\n법정대리인 이가온\n연락처 010-3333-4444', '이름 김새봄 (250315)\n3234567\n연락처 010-1111-2222', '김새봄 25년 3월 15일(여) 4234567 010-1111-2222', '이준(250315) 3234567']) {
    assert.deepEqual([E.hasRrn(text), E.guestKind(text), (E.readPaste(text) || { ask: [] }).ask, E.stockPart(text).text], [true, 'sure', [], ''], text);
    assert.deepEqual(readStock(E.stockPart(`${text}\nS26 256 블랙 7654321`).text).rows.map(r => [r.number, r.note]), [['7654321', '']], text);
  }
  // 앞이 모델 · 색 · 매장이거나 아무것도 없으면 폰이 들어온 날이에요
  for (const text of ['(25.12.01) 3234567', '25.12.01(월) 3234567', 'S26 256 블랙 (251201) 3234567', 'S26 256 하늘 (25.12.01) 3234567', 'S26 256 블랙\t(25.12.01)\t4234567']) assert.deepEqual([E.hasRrn(text), E.isGuest(text), E.readPaste(text).ask], [false, false, [text.slice(-7)]], text);
  const shops = 'S26 256 블랙 홍대 (25.12.01) 3234567\nS26 256 블랙 천안 (25.12.02) 7654321';
  assert.deepEqual([E.isGuest(shops), readStock(shops).rows.map(r => r.number)], [false, ['3234567', '7654321']]);
});

/** 앞자리와 뒷자리 사이에 말을 적은 주민번호들. */
const SPLIT_IDS = [
  '주민번호 앞 900101 뒤 1234567', '주민등록번호 앞 900101 뒤 1234567', '앞번호 900101 뒷번호 1234567', '900101 뒤 1234567', '900101 뒤에 1234567', '앞 6자리 900101, 뒤 7자리 1234567', '앞자리는 900101이고 뒷자리는 1234567이에요',
  '90년 1월 1일생 1234567', '1990년 1월 1일 1234567', '90.01.01생 1234567', '900101생 1234567', '19900101 뒷번호 1234567', '1990-01-01 / 1234567', '90. 1. 1 1234567', '(900101)1234567', '앞 900101 뒤 1******',
  '앞자리 900101\n뒷자리 1234567', '주민번호 앞자리 900101\n주민번호 뒷자리 1234567', '생년월일 900101\n뒷번호: 1234567', '앞\t900101\t뒤\t1234567',
  '90 01 01 1234567', '1990. 1. 1. 1234567', '900101 다시 1234567', '900101 나머지 1234567', '900101 뒤에꺼 1234567', '900101 뒤쪽 1234567', '앞 900101이구요 뒤는 1234567', '900101 끝번호 1234567',
];

test('손님 글: 앞자리와 뒷자리를 말로 나눠 적은 주민번호도 알아봐요. 뒷자리는 묻지도 찾지도 않아요', () => {
  for (const id of [...SPLIT_IDS, '뒷번호 1234567', '주민번호 뒤 1234567']) {
    for (const text of [id, `김가상님 ${id} 입니다`]) {
      const got = E.readPaste(text) || { ask: [], all: [] };
      assert.deepEqual([E.isGuest(text), got.ask, got.all, E.numbersOf(text)], [true, [], [], []], text);
      for (const phone of [`\n아이폰 17 프로 ${APPLE}`, ` ${APPLE}`]) assert.deepEqual(E.numbersOf(text + phone), [APPLE], text + phone);
    }
  }
  for (const id of SPLIT_IDS) assert.ok(E.hasRrn(id), id);
  // 폰의 번호를 적은 글이에요: 입고일 · 일련번호 뒷자리 · 모델이 같이 있어요
  for (const text of [
    '일련번호 뒤 1234567', '일련번호 뒤 7자리 1234567', 'S26 256 블랙 뒤 1234567', 'S26 256 블랙 뒷번호 1234567', '25년 12월 1일 1234567', '2025-12-01 / 1234567', '251201 뒤 1234567', '12월 1일 1234567', '1234567\n7654321',
    '2021년 1월 1일\t3234567 95만\n1234567', '22.1.5 - 3234567 정상\n1234567',
  ]) assert.deepEqual([E.isGuest(text), E.hasRrn(text), E.readPaste(text).ask.includes('1234567')], [false, false, true], text);
  for (const text of ['IMEI 뒷자리 1234567', '전화 뒷자리 1234567', '일련번호 뒷자리 1234567']) assert.equal(E.isGuest(text), false, text);
  // 모델이 같은 줄에 있어도, 사람의 이름 곁이거나 손님 글이면 누구의 뒷자리인지 몰라요. 일련번호라고 적었으면 폰의 것이에요
  for (const text of [
    '김가상 뒷번호 1234567 SM-S942N', 'S26 256 블랙 뒷번호 1234567 김가상', '김가상님 S26 뒷번호 1234567', '김가상 고객 갤럭시 S26 뒷자리 1234567', '김가상 뒤 1234567', '김산님 뒤 1234567 S26', '이름 김산 뒤 1234567 S26', '김가동님 S26 뒷번호 1234567', 'S26 뒷번호 1234567 고객 김가동', '김가상 뒷번호 1234567 일련번호 GPTEST0001',
    '김가상 900101 S26 256 뒷번호 1234567', '김가상 900101 S26 256 뒤 1234567', '김가상 900101 갤럭시 S26 끝자리는 1234567', '김가상 900101 S26 256 나머지 7자리 1234567', '김가상 900101\nS26 256 뒤에 1234567',
    // 줄표 바로 뒤에서 줄이 바뀐 주민번호예요
    '김가상\n900101-\n1234567\n010-1234-5678', '김가상\n900101 - \n 1234567\n010-1234-5678', '김가상\n19900101-\n1234567\n010-1234-5678', '김가상\n90.01.01-\n1234567\n010-1234-5678', '김가상 900101-\n1234567', '김가상\n010-1234-5678\n900101-\n1234567\nS26 256 블랙',
  ]) {
    const mine = text.includes('GPTEST0001') ? ['GPTEST0001'] : [];
    assert.deepEqual([E.guestKind(text), E.numbersOf(text), (E.readPaste(text) || { all: [] }).all], ['sure', mine, mine], text);
    assert.ok(!/1234567/.test(E.stockPart(text).text), text);
    assert.deepEqual(E.numbersOf(`${text}\n${APPLE}`), [...mine, APPLE], text);
  }
  assert.deepEqual(E.numbersOf('김가상님 900101 S26 일련번호 뒤 7자리 1234567'), ['1234567']);
  // 줄표가 없으면 앞의 0이 빠진 번호를 줄마다 적은 재고 글일 수 있고, 입고일 · 생일이 아닌 숫자 · 시트의 '-' 칸 뒤에서 바뀐 줄도 주민번호가 아니에요
  for (const [text, numbers] of [
    ['900101\n1234567\n7654321', ['0900101', '1234567', '7654321']], ['S26 256 블랙\n900101\n1234567', ['0900101', '1234567']], ['234567-\n1234567\n7654321', ['0234567', '1234567', '7654321']], ['900101-\n\n1234567', ['0900101', '1234567']],
    ['21.01.05-\n3234567', ['3234567']], ['26.12.01-\n1234567\n26.12.02-\n7654321', ['1234567', '7654321']], ['2026-12-01-\n1234567', ['1234567']], ['S26 256\t190501\t-\n3234567\tS26 256', ['3234567']], ['모델\t일련번호\nS26 256\t900101-\nS25 256\t1234567', ['0900101', '1234567']],
  ]) assert.deepEqual([E.guestKind(text), E.hasRrn(text), E.readPaste(text).ask, readStock(text).rows.map(r => r.number)], ['', false, numbers, numbers], text);
  // 시트의 줄이면 칸의 수는 그대로예요
  assert.equal(E.stockPart(`김가상\t900101\tS26 256\t뒤\t1234567\t일련번호\t${APPLE}`).text.replace(/ /g, ''), `\t\tS26256\t\t\t일련번호\t${APPLE}`);
  for (const text of [
    '갤럭시 S26 울트라 뒷번호 1234567', 'S26 미드나잇 뒷번호 1234567 불량', '플립7 민트 뒷번호 1234567 입고', '폴드7 뒷번호 1234567 이관 가상본점', 'S26 블랙 뒤 1234567 예약', 'A17 그레이 뒷번호 1234567 개통완료', '김실장 S26 블랙 뒷번호 1234567', '가상텔 S26 뒤 1234567',
    'S26 단말기 뒷자리 1234567', '가상통신 뒤 7자리 1234567 S26 256', '본점 S26 끝번호 1234567', 'S26 256 뒤 1234567 진열', '신품 뒷번호 1234567 S26', 'S26 256 뒷번호 1234567 박과장님', '이대리 뒤 1234567 S26',
    '신림동 S26 뒷번호 1234567', 'S26 256 뒷번호 1234567 이관건', '기본형 S26 뒤 1234567',
  ]) assert.deepEqual([E.guestKind(text), E.numbersOf(text)], ['', ['1234567']], text);
  // 모델과 같이 적은 것은 폰의 번호였을 수도 있어서, 다른 폰만 넣을 때 뺐다고 말해요
  assert.equal(E.stockPart(`김가상 900101 010-1234-5678\nS26 256 뒷번호 1234567\n아이폰 17 ${APPLE}`).cut, 1);
  assert.equal(E.stockPart(`김가상 900101 뒷번호 1234567\n아이폰 17 ${APPLE}`).cut, 0);
  assert.equal(E.stockPart(`김가상 뒷번호 1234567\n아이폰 17 ${APPLE}`).cut, 0);
});

test('손님 글: [입고하기]에 넣을 글에서 주민번호를 뺄 때 곁의 이름도 같이 빠져요. 비고에 안 남고, 칸의 수도 그대로예요', () => {
  const S26 = 'S26 256 블랙';
  const heads = '모델\t일련번호\t비고';
  for (const [text, want] of [
    [`김가상 900101-1234567 ${S26} 7654321`, [['7654321', S26, '']]],
    [`김가상 9001011234567 ${S26} 일련번호 7654321 010-1234-5678`, [['7654321', S26, '']]],
    [`김가상 90년 1월 1일생 1234567 ${S26} 일련번호 7654321`, [['7654321', S26, '']]],
    [`김가상 900101-1****** ${S26} 일련번호 7654321`, [['7654321', S26, '']]],
    [`김가상 주민번호 뒤 1234567 ${S26} 일련번호 7654321`, [['7654321', S26, '']]],
    [`${S26} 7654321 김가상 900101-1234567 액정 기스`, [['7654321', S26, '액정 기스']]],
    [`김가상 900101-1234567 아이폰 17 프로 256 ${APPLE}`, [[APPLE, '아이폰 17 프로 256', '']]],
    [`김가상\n900101-1234567\n010-1234-5678\n${S26}\n일련번호 7654321`, [['7654321', S26, '']]],
    [`${heads}\n${S26}\t7654321\t김가상 900101-1234567 개통`, [['7654321', S26, '개통']]],
    [`${heads}\n${S26}\t7654321\t김가상 900101-1234567 개통\n${S26}\t7654322\t박스 찍힘\n${S26}\t7654323\t이가상 850505-2234567`, [['7654321', S26, '개통'], ['7654322', S26, '박스 찍힘'], ['7654323', S26, '']]],
    [`모델\t일련번호\t이름\t주민번호\t비고\n${S26}\t7654321\t김가상\t900101-1234567\t개통`, [['7654321', S26, '개통']]],
    [`김가상\t900101\t1234567\t${S26}\t일련번호 7654321`, [['7654321', S26, '']]],
  ]) {
    const part = E.stockPart(text).text;
    const got = readStock(part);
    assert.deepEqual(got.rows.map(r => [r.number, r.name, r.note || '']), want, text);
    // 이름을 지우게 하려고 넣은 지어낸 번호도, 손님의 것도 목록이나 못 읽은 줄에 안 나와요
    assert.doesNotMatch(JSON.stringify([got.rows, (got.bad || []).map(b => b.text)]), /김가상|이가상|900101|850505|1000000|1234567/, text);
    assert.doesNotMatch(part, /1234567|850505/, text);
    assert.deepEqual(part.split('\n').map(line => line.split('\t').length), text.split('\n').map(line => line.split('\t').length), text);
  }
});

test('손님 글: 폰과 손님을 한 칸에 적고 옆 칸에 주민번호를 적은 줄도 [입고하기]의 목록에서 안 빠져요', () => {
  const S26 = 'S26 256 블랙';
  const numbers = text => readStock(E.stockPart(text).text).rows.map(r => [r.number, r.name]);
  const of = (...list) => list.map(n => [n, S26]);
  assert.deepEqual(numbers(`${S26} 7654331 고객 김가상\t900101-1234567\n${S26} 7654332 예약자 박새봄\t910202-2234567\n${S26} 7654333`), of('7654331', '7654332', '7654333'));
  assert.deepEqual(numbers(`${S26} 7654331 고객 김가상\t900101-1234567`), of('7654331'), '한 줄뿐이어도요');
  assert.deepEqual(numbers(`모델\t주민번호\n${S26} 7654331 고객 김가상\t900101-1234567\n${S26} 7654332 고객 이가상\t910202-2234567`), of('7654331', '7654332'), '머리줄이 있어도요');
  for (const row of ['손님폰\t900101-1234567', '명의자 상이\t900101-1234567', '고객 김가상\t900101\t1234567', '담당 박새봄\t900101-1234567']) assert.deepEqual(numbers(`${S26} 7654331 ${row}`), of('7654331'), row);
});

test('손님 글: [입고하기]의 비고에 손님 · 대리인 · 예금주의 이름과 이름표 말이 안 남고, 뺐다고 말해요', () => {
  const S26 = 'S26 256 블랙', ID = '900101-1234567', TEL = '010-1234-5678';
  const rows = text => readStock(E.stockPart(text).text).rows.map(r => [r.number, r.name, r.note || '']);
  const SAID = '손님 정보로 보이는 글은 빼고 넣었어요';
  for (const name of ['김가상', '김가상님', '김가상 고객님', '김가상 손님', '남궁가상', '황보시험', '이준', '이준님', '이준 고객님', '김시용', '이가형', '박새건', '남궁시용']) {
    for (const [text, want] of [
      [`${S26}\t${APPLE}\t95만\t${name}\t${ID}`, [APPLE, S26, '']], [`${name}\t${ID}\t${TEL}\t${S26}\t일련번호 7654323`, ['7654323', S26, '']], [`${name} ${ID} ${S26} 일련번호 7654323`, ['7654323', S26, '']],
      [`모델\t일련번호\t이름\t주민번호\t비고\n${S26}\t7654323\t${name}\t${ID}\t개통`, ['7654323', S26, '개통']], [`${S26} 7654323 고객 ${name}\t${ID}`, ['7654323', S26, '']],
      [`${S26} 7654323 ${name} ${ID}`, ['7654323', S26, '']], [`${S26}\t7654323\t${ID}\t${name}`, ['7654323', S26, '']],
    ]) {
      const part = E.stockPart(text);
      assert.deepEqual([rows(text), E.stockPartText(part)], [[want], SAID], text);
      assert.deepEqual(part.text.split('\n').map(line => line.split('\t').length), text.split('\n').map(line => line.split('\t').length), text);
    }
  }
  for (const text of [
    `이름: 김가상, 연락처: ${TEL}, 주민번호: ${ID}, 모델: ${S26}, 일련번호: 7654323`, `이름\t김가상\t연락처\t${TEL}\t주민번호\t${ID}\t모델\t${S26}\t일련번호\t7654323`,
    `이름: 김새봄, 주민번호: 200101-4234567, 보호자: 이가온(모), 연락처: ${TEL}, ${S26} 일련번호 7654323`, `이름: 김가상 / 주민번호: ${ID} / 휴대폰: ${TEL} / ${S26} / 일련번호 7654323`,
  ]) assert.deepEqual(rows(text), [['7654323', S26, '']], text);
  assert.deepEqual(rows(`${S26} 일련번호 7654323 예금주 이가온 국민 123456-78-901234 김가상 ${ID}`), [['7654323', S26, '국민']]);
  // 거래처 사람 · 물건 말은 그대로예요. 뺀 이름이 없으면 말하지 않아요
  for (const memo of ['김실장', '배전무', '정품', '진열', '하자', '최상', '이관건', '가상텔', '액정 기스', '양호', '방전', '차감', '지문', '도매', '이상무', '선물용', '주문건']) {
    const text = `${S26}\t7654323\t${memo}\t${ID}`;
    assert.deepEqual([rows(text), E.stockPartText(E.stockPart(text))], [[['7654323', S26, memo]], ''], memo);
  }
  // 성을 닮은 색 이름을 지우면 다른 색의 폰이 돼요
  assert.deepEqual(rows(`S26 256\t하늘\t7654323\t${ID}`), [['7654323', 'S26 256 하늘', '']]);
  // 주민번호와 같은 줄에 적은 통신사도 폰의 것이에요
  for (const text of [`${S26} / 일련번호 7654323, 박새봄\n${ID}\tSKT`, `${S26}\t7654323\t김가상\n900101생 1234567\tSKT`, `${S26}\t7654323\t${ID}\tSKT`]) {
    assert.deepEqual(readStock(E.stockPart(text).text).rows.map(r => [r.number, r.name, r.carrier, r.note || '']), [['7654323', S26, 'SKT', '']], text);
  }
  // 손님이 여럿인 시트도 줄마다요
  assert.deepEqual(rows(`${S26}\t7654321\t이준\t${ID}\n${S26}\t7654322\t박스 찍힘\n${S26}\t7654323\t남궁가상\t850505-2234567`), [['7654321', S26, ''], ['7654322', S26, '박스 찍힘'], ['7654323', S26, '']]);
});

test('손님 글: 주민번호 곁의 매장 · 거래처 · 색은 이름을 닮아도 안 지워요. 손님의 이름은 그래도 안 남아요', () => {
  const S26 = 'S26 256 블랙', [A, B, C] = ['900101-1234567', '910202-2234567', '850505-1234567'];
  const suppliers = ['가상텔', '한솔', '미래', '유진'], places = ['본점', '홍대점', '천안', '강남'];
  const rows = text => {
    const part = E.stockPart(text, [...suppliers, ...places]);
    assert.deepEqual(part.text.split('\n').map(line => line.split('\t').length), text.split('\n').map(line => line.split('\t').length), text);
    return readStock(part.text, { suppliers, places }).rows.map(r => [r.number, r.name, r.place || '', r.supplier || '', r.note || '']);
  };
  const three = head => `모델\t일련번호\t고객명\t주민번호\t${head}`;
  // 시트의 머리글이 매장 · 거래처 · 색상이면 그 칸의 말은 손님의 이름이 아니에요. 목록을 몰라도요
  const shops = ['홍대', '천안', '강남'].map((shop, i) => `${S26}\t765432${i + 1}\t${['김가상', '이준', '유진'][i]}\t${[A, B, C][i]}\t${shop}`).join('\n');
  const want = [['7654321', S26, '홍대점', '', ''], ['7654322', S26, '천안', '', ''], ['7654323', S26, '강남', '', '']];
  assert.deepEqual(rows(`${three('매장')}\n${shops}`), want);
  assert.deepEqual(rows(`10월 판매\t\t\t\t\n${three('개통 매장')}\n${shops}`), want, '제목 줄이 위에 있어도요');
  assert.deepEqual(rows(shops), want, '머리글이 없으면 아는 이름으로 알아요');
  assert.deepEqual(readStock(E.stockPart(`${three('매장')}\n${shops}`).text).rows.map(r => r.place), ['홍대', '천안', '강남']);
  assert.deepEqual(rows(`모델\t일련번호\t거래처\t주민번호\t고객명\n${S26}\t7654321\t한솔\t${A}\t이준\n${S26}\t7654322\t미래\t${B}\t박찬`), [['7654321', S26, '', '한솔', ''], ['7654322', S26, '', '미래', '']]);
  assert.deepEqual(rows(`${three('색상')}\nS26 256\t7654321\t김가상\t${A}\t연핑크\nS26 256\t7654322\t이준\t${B}\t하양`).map(r => [r[1], r[4]]), [['S26 256 연핑크', ''], ['S26 256 하양', '']]);
  assert.deepEqual(rows(`S26 256\t7654321\t김가상\t${A}\t하양`).map(r => r[4]), ['하양']);
  for (const [text, place, supplier] of [
    [`${S26} 7654321 김가상 ${A} 홍대`, '홍대점', ''], [`${S26} 7654321 홍대 고객 김가상 ${A}`, '홍대점', ''], [`${S26} 7654321 이준 ${A} 한솔`, '', '한솔'], [`${S26} 7654321 유진님 ${A} 홍대`, '홍대점', ''],
    [`${S26} 7654321 고객 유진 ${A} 천안`, '천안', ''], [`${S26}\t7654321\t한솔\t${A}\t박찬`, '', '한솔'], [`김가상\n${A}\n${S26} 7654321 유진`, '', '유진'],
  ]) assert.deepEqual(rows(text), [['7654321', S26, place, supplier, '']], text);
  // 손님의 이름이 아는 거래처와 같고 다른 사람이 안 적혔으면 손님으로 봐요
  for (const text of [`${S26} 7654321 유진 ${A}`, `${S26}\t7654321\t유진\t${A}`, `${three('매장')}\n${S26}\t7654321\t유진\t${A}\t`, `이름: 유진, 주민번호: ${A}, ${S26} 일련번호 7654321`]) assert.deepEqual(rows(text), [['7654321', S26, '', '', '']], text);
});

test('붙인 글: 이름 · 전화 · 주소처럼 두 가지가 넘으면 손님 글이에요. 거래처가 재고 글에 적은 제 연락처 · 계좌는 아니에요', () => {
  const guest = text => (E.readPaste(text) || {}).guest;
  for (const text of [
    `김가상\t010-1234-5678\t${APPLE}`, `이름: 김가상\n주소: 경기도 가상시 가상로 12 101동 1203호\n일련번호: ${APPLE}`, `김가상 010-1234-5678\n아이폰 17 프로 ${APPLE}\n아이폰 17 프로 ${APPLE2}`,
    // 이름과 생일
    `김가상\t900101\t아이폰 17 프로\t${APPLE}`, `고객명\t생년월일\t번호\n김가상\t1990-01-01\t${APPLE}`, `개통자 김가상 90.01.01 ${APPLE}`,
    // 손님이 여럿인 판매 시트
    `김가상\t010-1234-5678\t1234567\n이시험\t010-9876-5432\t1234568\n박시험\t010-1111-2222\t1234569\n최시험\t010-3333-4444\t1234570`,
  ]) assert.equal(guest(text), true, text);
  const stock = '갤럭시 S25 256 블랙 1234567 1,150,000\n갤럭시 S25 256 블랙 1234568 1,150,000\n갤럭시 S25 256 블랙 1234569 1,150,000';
  for (const text of [
    `모델\t색\t번호\nSM-S942N_256G\t블랙\t1234567\n아이폰 17 프로\t블랙\t${APPLE}`, stock, `가상텔 김가상 010-1234-5678\n${stock}`, `${stock}\n입금: 국민 123456-78-901234 김가상\n문의 010-1234-5678`, `아이폰 17 프로 ${APPLE}\n입금: 국민 123456-78-901234 김가상`, `김가상\t${APPLE}`,
    `251201\t4400012\t가상텔`, `김가상\t251201\t${APPLE}`, `이시험\t2026-12-01\t${APPLE}`,
  ]) assert.equal(guest(text), false, text);
});

/** 거래처가 폰 한두 대와 제 연락처 · 계좌를 적은 글들. */
const DEALERS = [
  `아이폰17 256 블랙 ${APPLE} 950,000\n국민은행 110-123-456789 김가상\n문의 010-1234-5678`, `가상통신 김실장입니다 010-1234-5678\n${APPLE}\n${APPLE2}`, `김실장 010-1234-5678\n아이폰 17 프로 ${APPLE} 870,000`,
  `S26 256 블랙\n7654321\n${APPLE}\n입금 국민은행 110-123-456789 예금주 김가상\n010-1234-5678`, `${APPLE} 95만\n계좌 국민 110-123-456789\n문의 010-1234-5678`, `가상통신 이대리 010-1234-5678\n${APPLE}`, `박주임님 010-1234-5678\n아이폰 17 프로 ${APPLE}`,
];

test('붙인 글: 거래처가 폰 한두 대와 제 연락처 · 계좌를 적은 글은 손님 글이 아니에요', () => {
  for (const text of DEALERS) assert.deepEqual([E.guestKind(text), E.readPaste(text).guest, E.readPaste(text).ask.includes(APPLE)], ['', false, true], text);
  // 이름이 그냥 이름이거나, 폰이 적힌 줄에 사람이 있거나, 손님 · 환불이라는 말이 있거나, 파는 폰인지 모르면 손님 글일 수 있어요
  for (const text of [
    `김가상 010-1234-5678\n아이폰 17 프로 ${APPLE}`, `사장님 안녕하세요\n김가상 010-1234-5678\n아이폰 17 프로 ${APPLE}`, `아이폰 17 프로 ${APPLE} 010-1234-5678\n국민은행 110-123-456789 김가상`,
    `아이폰 17 프로 ${APPLE}\n환불계좌 국민은행 110-123-456789 김가상\n010-1234-5678`, `${APPLE}\n국민은행 110-123-456789 김가상\n010-1234-5678`, `김실장 010-1234-5678 아이폰 17 프로 ${APPLE}`,
  ]) assert.equal(E.guestKind(text), 'maybe', text);
  for (const text of [`김실장 010-1234-5678 900101-1234567\n${APPLE}`, `김실장 010-1234-5678\n생일 1990.01.01\n아이폰 17 프로 ${APPLE}`, `김실장 010-1234-5678\n주소 서울시 가상구 가상로 12\n아이폰 17 프로 ${APPLE}`]) assert.equal(E.guestKind(text), 'sure', text);
});

test('붙인 글: 손님 글에서는 확실한 일련번호만 써요. 생일 · 주민번호 뒷자리 · 전화는 묻지도 찾지도 않아요', () => {
  for (const [text, ask] of [
    [`김가상\t900101\t1234567\t010-1234-5678\t${APPLE}`, [APPLE]],
    ['김가상\t900101\t1234567\t010-1234-5678', []],
    ['김가상\n900101\n1234567\n010-1234-5678', []],
    ['이름 김가상\n생년월일 1990.01.01\n1234567\n연락처 010-1234-5678', []],
    [`이름 김가상\n생년월일 1990.01.01\n주민번호 뒷자리: 1234567\n연락처 010-1234-5678\n일련번호 ${APPLE}`, [APPLE]],
    ['김가상 9001011234567 010-1234-5678 갤럭시 S25 7654321', ['7654321']],
    [`김가상 900101/1234567\nT000001\n${APPLE}`, [APPLE]],
    ['김가상\t19900101\t010-1234-5678\t7654321', []],
    // 숫자뿐인 일곱 자리는 주민번호 뒷자리일 수 있어요: 폰의 번호라고 적혀 있거나 모델 이름이 있는 줄의 것만이에요
    ['김가상 010-1234-5678\n7654321', []],
    ['김가상 010-1234-5678 일련번호 7654321', ['7654321']],
    ['김가상 010-1234-5678\nS/N: 7654321', ['7654321']],
    ['김가상\n010-1234-5678\n일련번호\n7654321', ['7654321']],
    ['김가상 010-1234-5678\nS26 256 블랙 7654321', ['7654321']],
    ['이름\t연락처\t일련번호\t메모\n김가상\t010-1234-5678\t7654321\t\n이시험\t010-9876-5432\t7654322\t1234567', ['7654321', '7654322']],
    [`김가상 010-1234-5678 주민번호 뒤 1234567 S26 7654321`, ['7654321']],
    // 생일 바로 옆 칸이어도 머리글이 일련번호면 폰의 번호예요
    ['이름\t생년월일\t일련번호\n김가상\t900101\t1234567\n이시험\t1991-02-02\t2345678', ['1234567', '2345678']],
    [`이름\t생년월일\t뒷자리\t일련번호\n김가상\t900101\t1234567\t7654321`, ['7654321']],
    ['김가상\t900101\t1234567\n이시험\t910202\t갤럭시 S25', []],
    ['김가상\t010-1234-5678\t1234567\n이시험\t010-9876-5432\t갤럭시 S25', []],
  ]) {
    const got = E.readPaste(text);
    assert.deepEqual([got.guest, got.ask, got.all], [true, ask, ask], text);
  }
  // 손님 글이 아니어도 숫자뿐인 모르는 글은 주소창에 안 남겨요. 글자가 섞인 옛 번호는 같이 찾아요
  assert.deepEqual(E.readPaste('1234567\n20260101\n01012345678\nT000001').all, ['1234567', 'T000001']);
});

test('붙인 글: 전화 · 송장 · 금액이라고 적은 일곱 자리는 일련번호가 아니에요', () => {
  for (const text of ['우리 매장 전화 1234567 로 주세요', '송장번호: 1234567', '운송장번호\t1234567', '팩스는 1234567', '입고가 1155000', '고객번호 1234567', '주민번호 뒷자리 1234567']) assert.equal(E.readPaste(text), null, text);
  assert.deepEqual(E.readPaste('갤럭시 S25 1234567 입고가 1155000 송장번호 7654321').ask, ['1234567']);
  for (const text of ['일련번호 1234567', '일련번호\t1234567', '번호: 1234567', '택배\t1234567\tS25', '전화기 1234567', '송장번호\n1234567']) assert.deepEqual((E.readPaste(text) || {}).ask, ['1234567'], text);
});

test('알림: 접수를 적는 중이면 어느 칸을 누를지, 창이 떠 있으면 창부터, 손님 글이면 접수에 붙이라고 말해요', () => {
  assert.equal(E.stayText('scan', 'slip'), '일련번호 칸을 누르고 찍어 주세요');
  assert.equal(E.stayText('paste', 'slip'), '일련번호 칸을 누르고 붙여 주세요');
  assert.equal(E.stayText('guest', 'slip'), '접수의 손님 칸을 누르고 붙여 주세요');
  assert.equal(E.stayText('guest', 'bare'), '접수의 손님 칸을 누르고 붙여 주세요');
  assert.equal(E.stayText('photo', 'slip'), '접수에서는 사진을 못 읽어요. 일련번호를 찍거나 적어 주세요');
  assert.equal(E.stayText('scan', 'bare'), '넣을 칸을 누르고 찍어 주세요');
  assert.equal(E.stayText('guest', ''), '손님 정보가 든 글이에요. 접수의 손님 칸에 붙여 주세요');
  assert.equal(E.stayText('guest', 'dialog'), '창을 닫은 뒤 붙여 주세요');
});

test('붙인 사진: 종류나 파일 이름 가운데 하나만 사진이어도 사진이에요', () => {
  const photo = (type, name) => E.isPhotoFile({ type, name });
  assert.deepEqual([photo('image/png', 'image'), photo('', '상자.HEIC'), photo('application/pdf', '상자.pdf'), photo('', '상자.jpg.zip')], [true, true, false, false]);
});

test('번호가 없는 줄: 번호가 어떤 모양으로 적혔든(원문 · 하이픈 · 앞의 0이 빠짐 · 한글 자판) 그 줄은 빼지 않아요', () => {
  const text = `모델\t번호\n가상폰 A\t없음\n\nSMA175AA1234567Z\n0000-002\n12345\nㄴㅂㅈ3ㄱㅅ5ㅛㅕ8ㅔ\n감사합니다 `;
  assert.deepEqual(E.leftLines(text, ['1234567', '0000002', '0012345', APPLE]), ['모델\t번호', '가상폰 A\t없음', '감사합니다']);
  assert.deepEqual(E.leftLines('1234567, 7654321', ['1234567', '7654321']), []);
});

// ───────── PX-4 [원가 대기] 붙여넣기 글 읽기 ─────────

const NO_HEAD = '입고가인지 출고가인지 알 수 없어서 넣지 않았어요. 머리줄(일련번호 · 입고가)까지 같이 복사해 붙여 주세요';
const TWO_NO = '번호가 여러 개로 보여서 넣지 않았어요. 머리줄(일련번호 · 입고가)까지 같이 복사해 붙여 주세요';
const ASIDE = "괄호 속 말 때문에 입고가인지 알 수 없어요. 입고가가 맞으면 머리줄을 '입고가'로 고쳐 붙여 주세요";
const LESS = "'부가세 별도' 같은 말이 있어서 입고가인지 알 수 없어요. 입고가가 맞으면 그 말을 빼고 붙여 주세요";
const NOT_WON = '입고가가 숫자가 아니에요';
const TOO_MUCH = '입고가가 너무 커요';

test('원가 붙여넣기: 번호와 입고가로 읽은 줄만 서버로 보내고, 못 읽은 줄은 여기서 까닭을 말해요', () => {
  assert.deepEqual(costPlan(`1234567\t1,250,000 원\r\n\r\n일련번호\t입고가\n${APPLE} 900000\n 0000-002 \t ₩ 1 000 원\nT101\t0`), {
    text: `1234567\t1250000\n\n\n${APPLE}\t900000\n0000-002\t1000\nT101\t0`, bad: [],
  });
  for (const line of ['T101\t300000', '101\t300000', '12345\t300000', '1234567\t100000000']) assert.deepEqual(costPlan(line), { text: line, bad: [] }, line);
  for (const [line, why] of [['T101\t없음', NOT_WON], ['T101\t-1000', NOT_WON], [`${APPLE}\tabc`, NOT_WON], ['1234567\t100000001', TOO_MUCH], ['1234567\t999999999999', TOO_MUCH], [APPLE, '입고가가 없어요'], ['12345', '입고가가 없어요'], ['T101', '입고가가 없어요'], ['감사합니다', '번호가 없어요'], ['오늘 넣어 주세요', '번호가 없어요']]) {
    assert.deepEqual(costPlan(line), { text: '', bad: [{ line: 1, why }] }, line);
  }
  assert.deepEqual(costPlan(''), { text: '', bad: [] });
});

test('원가 붙여넣기: 만 · 쉼표 · 원을 붙여 적은 금액도 읽어요. 상자 바코드 원문도 번호예요', () => {
  for (const [line, want] of [
    [`${APPLE}\t125만`, `${APPLE}\t1250000`], [`${APPLE} 125만 원`, `${APPLE}\t1250000`], [`1. ${APPLE} 125만`, `${APPLE}\t1250000`],
    [`- ${APPLE} / 1,250,000원`, `${APPLE}\t1250000`], [`${APPLE},1250000`, `${APPLE}\t1250000`], [`${APPLE}\t125만5000원`, `${APPLE}\t1255000`], [`${APPLE} 1,250,000 원`, `${APPLE}\t1250000`],
    ['SMA175AA1234567Z\t1250000', '1234567\t1250000'], [`S${APPLE}\t1250000.0`, `${APPLE}\t1250000`],
  ]) assert.deepEqual(costPlan(line), { text: want, bad: [] }, line);
});

test('원가 붙여넣기: 시트의 줄을 통째로 붙여도 머리줄을 보고 번호와 입고가만 꺼내요. 줄 차례는 그대로예요', () => {
  assert.deepEqual(costPlan([
    '12월 입고', '입고일\t거래처\t모델명\t색상\t일련번호\t출고가\t입고가\t비고',
    `12/01\t가상거래처\tUIP17PR-256 (아이폰 17 프로 256G)\t블랙\t${APPLE}\t1,550,000\t1,250,000\t`,
    '12/01\t가상거래처\tSM-S942N_256G\t블랙\t1234567\t1353000\t900000\t급함', '\t\t\t\t\t\t\t',
    '12/02\t가상거래처\tSM-S942N_256G\t블랙\t7654321\t1353000\t\t', '합계\t\t\t\t\t2,903,000\t2,150,000\t',
  ].join('\n')), {
    text: `\n\n${APPLE}\t1250000\n1234567\t900000\n\n\n`,
    bad: [{ line: 1, why: '번호가 없어요' }, { line: 6, why: '입고가가 없어요' }, { line: 7, why: '번호가 없어요' }],
  });
});

test('원가 붙여넣기: 칸의 차례와 머리줄의 이름이 달라도 읽어요', () => {
  for (const [head, row] of [
    ['입고 가(원)\tS/N', `1250000\t${APPLE}`], ['단말기번호\t매입가', `${APPLE}\t1250000`], ['단가\t모델\tSerial No.', `1250000\t아이폰\t${APPLE}`],
    // 차례 숫자 '번호'와 상품 바코드 칸이 있어도 일련번호 칸을 봐요
    ['번호\t모델\t일련번호\t바코드\t입고가', `1\t아이폰\t${APPLE}\t${EAN}\t1250000`],
    // 번호 칸의 이름을 모르면 번호가 들어 있는 칸이에요. 금액 칸은 일곱 자리여도 번호가 아니에요
    ['출고가\t단말 고유번호(뒷자리)\t입고가', `1550000\t${APPLE}\t1250000`], ['구분\t일련번호 뒤 7자리\t입고가', `신품\t${APPLE}\t1250000`], ['번호\t모델\t입고가', `${APPLE}\t아이폰\t1250000`],
    // 입고가 칸이 있으면 원가라는 이름의 칸은 안 봐요
    ['일련번호\t원가\t입고가', `${APPLE}\t1100000\t1250000`], ['일련번호 입고가', `${APPLE} 1250000`],
    ['일련번호\t단가\t수량\t금액', `${APPLE}\t1250000\t1\t1250000`], ['일련번호\t입고가\t세액', `${APPLE}\t1250000\t113636`],
    ['입고가(만원)\t일련번호', `125\t${APPLE}`], ['일련번호\t입고가(단위: 만원)', `${APPLE}\t125.0`],
  ]) assert.deepEqual(costPlan(`${head}\n${row}`), { text: `\n${APPLE}\t1250000`, bad: [] }, head);
  assert.deepEqual(costPlan(`일련번호\t입고가(만원)\n${APPLE}\t120.5\n1234567\t1,205,000`).text, `\n${APPLE}\t1205000\n1234567\t1205000`);
  assert.deepEqual(costPlan(`일련번호\t입고가(만원)\n${APPLE} 125`).text, `\n${APPLE}\t1250000`, '표와 다르게 나눈 줄도 만원이에요');
  // 표 둘을 이어 붙이면 저마다 제 머리줄을 봐요
  assert.deepEqual(costPlan(`일련번호\t입고가\n${APPLE}\t1250000\n입고가\t일련번호\n900000\t1234567`).text, `\n${APPLE}\t1250000\n\n1234567\t900000`);
  // 칸 안에서 줄을 바꾼 비고가 있어도 한 줄이에요
  assert.deepEqual(costPlan(`일련번호\t비고\t입고가\n${APPLE}\t"첫 줄\n둘째 줄"\t1250000`), { text: `\n${APPLE}\t1250000`, bad: [] });
});

test('원가 붙여넣기: 머리줄 없이 입고가가 앞에 있어도 읽어요. 어느 쪽이 번호인지 모르면 지금 차례거나 넣지 않아요', () => {
  assert.deepEqual(costPlan(`1,250,000\t1234567\n950000\t${APPLE}\n125만\tT101`).text, `1234567\t1250000\n${APPLE}\t950000\nT101\t1250000`);
  // 다른 줄을 보고 알아요
  assert.deepEqual(costPlan(`950000\t${APPLE}\n1250000\t1234567\n1250000\tGPTEST0001`), { text: `${APPLE}\t950000\n1234567\t1250000\nGPTEST0001\t1250000`, bad: [] });
  assert.deepEqual(costPlan('1234567\t1250000\n12345\t1250000').text, '1234567\t1250000\n12345\t1250000');
  assert.deepEqual(costPlan(`950000\t${APPLE}\nGPTEST0001\t900000\n1234567\t1250000`).text, `${APPLE}\t950000\nGPTEST0001\t900000\n1234567\t1250000`, '차례가 섞였으면 모르는 줄은 지금 차례예요');
  assert.deepEqual(costPlan(`1234567\t${APPLE}`), { text: '', bad: [{ line: 1, why: TWO_NO }] });
});

test('원가 붙여넣기: 입고가인지 모르는 금액은 넣지 않고 까닭을 말해요', () => {
  const sold = names => `머리줄에 입고가가 없어서 넣지 않았어요(${names}). 입고가가 맞으면 머리줄을 '입고가'로 고쳐 붙여 주세요`;
  for (const [text, whys] of [
    [`아이폰 17\t${APPLE}\t1,250,000`, [NO_HEAD]], [`아이폰17프로 256 블랙 ${APPLE} 125만`, [NO_HEAD]], [`${APPLE} 17 256`, [NO_HEAD]],
    [`${APPLE} 출고가 135만`, [NO_HEAD]], [`일련번호 입고가(만원) 비고\n아이폰 17 블랙 ${APPLE} 125`, [null, NO_HEAD]], [`일련번호\t출고가\n${APPLE}\t1250000`, [null, sold('출고가')]], [`번호\t금액\n${APPLE}\t1250000\n1234567\t900000`, [null, sold('금액'), sold('금액')]],
    [`모델명\t일련번호\t출고가\t공시지원금\n아이폰\t${APPLE}\t1250000\t500000`, [null, sold('출고가 · 공시지원금')]],
    [`모델명\t일련번호\t색상\n아이폰\t${APPLE}\t블랙`, [null, '머리줄에 입고가가 없어서 넣지 않았어요. 입고가 칸까지 같이 복사해 붙여 주세요']],
    [`일련번호\t할부원금\n${APPLE}\t1250000`, [null, sold('할부원금')]], [`일련번호\t품명\n${APPLE}\t1250000`, [null, sold('품명')]],
    [`품명\t일련번호\t단가\t공급가액\t세액\n아이폰\t${APPLE}\t1136364\t1136364\t113636`, [null, "부가세 칸이 따로 있어서 단가가 입고가인지 알 수 없어요. 맞으면 머리줄을 '입고가'로 고쳐 붙여 주세요"]],
    [`일련번호\t매입가\t부과세\n${APPLE}\t1136364\t113636`, [null, "부가세 칸이 따로 있어서 매입가가 입고가인지 알 수 없어요. 맞으면 머리줄을 '입고가'로 고쳐 붙여 주세요"]],
    [`일련번호\t매입가\t원가\n${APPLE}\t1250000\t1100000`, [null, '입고가 칸이 여러 개라(매입가 · 원가) 넣지 않았어요. 하나만 남기고 붙여 주세요']],
    [`일련번호\t입고가\t입고가\n${APPLE}\t1250000\t1100000`, [null, '입고가 칸이 여러 개라(입고가 · 입고가) 넣지 않았어요. 하나만 남기고 붙여 주세요']],
    [`모델명\t색상\t입고가\n아이폰\t블랙\t1250000`, [null, "번호 칸을 못 찾았어요. 머리줄을 '일련번호'로 고쳐 붙여 주세요"]],
    // 괄호 속 말이 무슨 돈인지 말해요(셋째 점검 PASTEOFFICE-2: 부가세가 빠진 금액과 출고가가 입고가로 말없이 들어갔어요)
    ...['매입가(VAT별도)', '입고가(부가세 제외)', '단가(출고가)', '단가(할부원금)', '단가(12월)', '입고가[VAT별도]', '입고가 <부가세 미포함>', '입고가(만원, VAT별도)', '입고가(원)(VAT별도)', '입고가(부가세미포함)']
      .map(head => [`일련번호\t${head}\nGPTEST0001\t1000000`, [null, ASIDE]]),
    [`일련번호 입고가 (부가세 별도)\nGPTEST0001 1000000`, [null, ASIDE]], [`일련번호 단가 (출고가) 비고\nGPTEST0001 1000000`, [null, ASIDE]],
    ...['입고가 100만 부가세 별도', '입고가 100만(VAT별도)', '입고가(VAT별도) 100만', '입고가 100만 (부가세 제외)', '입고가 100만 유심 별도', '입고가 100만원 미포함', '입고가 100만 불포함', '입고가 100만 세전',
      '입고가 100만 부가세 10% 별도', '입고가 100만 + VAT', '부가세 별도 입고가 100만', '세전 입고가 100만', '입고가 100만\t부가세 별도'].map(said => [`GPTEST0001 ${said}`, [LESS]]),
  ]) assert.deepEqual(costPlan(text), { text: text.replace(/[^\n]+/g, ''), bad: whys.flatMap((why, i) => (why ? [{ line: i + 1, why }] : [])) }, text);
});

test("원가 붙여넣기: 괄호에 단위와 '부가세 포함'만 적은 입고가는 그대로 넣어요. 다른 칸의 괄호는 안 봐요", () => {
  for (const [head, said, won] of [
    ['입고가(VAT포함)', '1000000', 1000000], ['입고가(부가세 포함)', '1000000', 1000000], ['매입가(VAT포함가)', '1000000', 1000000], ['입고가(부과세포함)', '1000000', 1000000], ['입고가(부가가치세 10% 포함)', '1000000', 1000000], ['입고 가(원)', '1,000,000', 1000000],
    ['입고가(₩)', '1000000', 1000000], ['입고가(KRW)', '1000000', 1000000], ['입고가(단위: 원/VAT포함)', '1000000', 1000000], ['입고가(원)(VAT포함)', '1000000', 1000000], ['단가()', '1000000', 1000000],
    ['입고가(만원, VAT포함)', '100', 1000000], ['입고가(VAT포함/만원)', '100', 1000000], ['입고가(만)', '100', 1000000], ['입고가[만원]', '100', 1000000], ['입고가(단위 : 천원)', '1,000', 1000000],
  ]) assert.deepEqual(took(`일련번호\t${head}\nGPTEST0001\t${said}`), [{ GPTEST0001: won }, []], head);
  for (const head of ['일련번호(뒷자리)\t입고가\t비고(특이사항)', '일련번호(VAT별도)\t입고가\t(메모)']) assert.deepEqual(took(`${head}\nGPTEST0001\t1000000\t`), [{ GPTEST0001: 1000000 }, []], head);
  for (const said of ['입고가(VAT포함) 1,000,000', '입고가 100만 부가세 포함', '입고가 100만(부가세포함)', '입고가 100만 VAT는 포함', '입고가 100만 activation', '입고가 100만, 출고가 155만 지원금 제외']) {
    assert.deepEqual(took(`GPTEST0001 ${said}`), [{ GPTEST0001: 1000000 }, []], said);
  }
});

test("원가 붙여넣기: 표 위나 아래에 따로 적은 'VAT별도'는 그 표의 모든 금액 이야기예요", () => {
  const table = '일련번호\t입고가\nGPTEST0001\t1000000\nGPTEST0002\t900000';
  const other = '일련번호\t입고가\nGPTEST0003\t800000';
  const chat = 'GPTEST0001 입고가 100만\nGPTEST0002 입고가 90만';
  for (const [text, lines] of [
    [`(단위: 원, VAT별도)\n${table}`, [3, 4]], [`(VAT 별도)\n${table}`, [1, 3, 4]], [`12월 입고\t\n※ 부가세 별도\t\n${table}`, [1, 2, 4, 5]], [`${table}\n※ 부가세 별도\t`, [2, 3, 4]],
    ['일련번호\t입고가\n\t(VAT별도)\nGPTEST0001\t1000000', [2, 3]], [`${chat}\n부가세 별도예요`, [1, 2, 3]],
    // 폰 없이 그 말만 띄어 적었으면 붙인 글 모두의 이야기예요. 모델마다 띄어 적은 카톡 글은 마지막 폰 바로 아래에 적어도요
    [`${chat}\n\n부가세 별도입니다`, [1, 2, 4]], [`12월 입고분이에요. 부가세 별도예요\n\n${chat}`, [1, 3, 4]], [`${table}\n\n(단위: 원, VAT별도)`, [2, 3]],
    ['S26 블랙\nGPTEST0001 입고가 100만\n\nS26 화이트\nGPTEST0002 입고가 90만\n\n부가세 별도입니다', [1, 2, 4, 5, 7]], ['GPTEST0001 입고가 100만\n\nGPTEST0002 입고가 90만\n부가세 별도입니다', [1, 3, 4]],
    // 머리줄이 둘인 글의 맨 아래, 합계나 모델 코드와 같이 적은 줄
    [`${table}\n${other}\n※ 부가세 별도\t`, [2, 3, 5, 6]], [`${chat}\n합계 1900000 부가세 별도`, [1, 2, 3]], [`SM-S948N 블랙 (VAT별도)\n${chat}`, [1, 2, 3]],
  ]) assert.deepEqual(took(text), [{}, lines.map(n => [n, LESS])], text);
  // 돈 이름(입고가 · 금액 · 합계)이 같이 있어도 번호 칸이 없으면 머리줄이 아니에요. 머리줄로 읽어서 부가세를 뺀 금액이 말없이 들어갔어요
  for (const said of ['입고가 VAT별도', '위 금액 부가세 별도', '부가세 별도 금액', '입고가 (VAT별도)', '합계 부가세 별도', '세전 단가', '입고가 세전', '부가세 포함되지 않은 금액', 'VAT 포함 안된 금액', '부가세 포함 전 금액', 'VAT NO']) {
    for (const [text, lines] of [
      [`${chat}\n${said}`, [1, 2, 3]], [`${said}\n${chat}`, [1, 2, 3]], [`${chat}\n\n${said}`, [1, 2, 4]], [`${table}\n${said}`, [2, 3, 4]], [`${said}\n${table}`, [1, 3, 4]],
    ]) assert.deepEqual(took(text), [{}, lines.map(n => [n, LESS])], text);
  }
  for (const said of ['입고가\tVAT별도', '위 금액\t부가세 별도', '단가\t세전']) {
    for (const [text, lines] of [[`${table}\n${said}`, [2, 3, 4]], [`${said}\n${table}`, [1, 3, 4]]]) assert.deepEqual(took(text), [{}, lines.map(n => [n, LESS])], text);
  }
  // 부가세가 든 금액이라는 말이거나, 빈 줄로 나눈 다른 글이나 다른 폰의 말이면 그대로 넣어요
  for (const text of [
    `(단위: 원, VAT포함)\n${table}`, `부가세 포함\t\n${table}`, `(VAT별도)\nGPTEST0003\t\n\n${table}`, `${table}\n\n(VAT별도)\n${other}`, `${table}\n\nGPTEST0003 입고가 80만\n부가세 별도`, `${chat}\nGPTEST0003 입고가 80만 부가세 별도`,
  ]) assert.deepEqual(took(text)[0], { GPTEST0001: 1000000, GPTEST0002: 900000 }, text);
});

test("원가 붙여넣기: '포함'이라고 적었어도 부가세가 들었다는 말이 아니면 넣지 않고, 들었다는 말이면 넣어요", () => {
  const table = '일련번호\t입고가\nGPTEST0001\t1000000\nGPTEST0002\t900000';
  const chat = 'GPTEST0001 입고가 100만\nGPTEST0002 입고가 90만';
  for (const said of [
    '부가세 포함되지 않은 금액', '부가세는 포함되지 않은 금액입니다', '부가세가 포함되어 있지 않아요', '부가세 포함 안 됨', 'VAT 포함 안된 금액', '부가세 포함이 안 된 금액', '부가세 포함 안 했어요', '부가세 포함 못 했어요',
    '부가세 포함X', '부가세 포함(안 됨)', '부가세 포함 전', '부가세 포함 전 금액', '부가세 포함 이전 금액이에요', '부가세 포함 아님', '부가세 포함된 금액이 아닙니다', '부가세 포함한 금액이 아니에요',
    // 든 것인지 모르는 말이에요
    '부가세 포함 시 110만', '부가세 포함하면 110만', '부가세 포함 여부 확인', '부가세 포함인가요?', '부가세 포함?', '부가세 포함/별도 확인',
    // 카톡의 괄호 속은 띄어쓰기를 떼고 읽어요: '포함시세금' · '포함전시세'가 되어도 시세 · 전시폰 이야기가 아니에요
    '부가세 포함 시 세금계산서 발행', '부가세 포함시키면 110만', '부가세 포함 전 시세예요', '부가세 포함 전 자급제 단가', '부가세 포함 전 원가', '부가세 포함하셔야 합니다',
    // 포함한 금액을 따로 적었으면 적힌 입고가는 부가세를 뺀 금액이에요
    '부가세 포함 1,100,000원', '부가세 포함 1100000', 'VAT포함 110만', 'VAT 포함 30.8만', '부가세 포함가 110만', '부가세 포함 단가 110만', '부가세 포함된 금액은 110만', '부가세 포함 1대 1,100천원', '부가세 포함(1,100,000원)', 'VAT포함 (110만)', '부가세 포함 110', 'VAT 포함 110.5',
    '부가세 포함은 110만', '부가세 포함은 10% 추가입니다', '부가세 포함 계산서 발행 시 10% 추가', '부가세 포함이면 10% 추가', '부가세 포함인 경우 110만', '부가세 포함하실 분은 말씀해 주세요', '부가세 포함하려면 10프로 더 주세요',
    '부가세 포함 원하시면 말씀해 주세요', '부가세 포함 원하시는 분은 말씀해 주세요', '부가세 포함으로 하시면 말씀해 주세요', '부가세 포함 필요 시 말씀해 주세요', '부가세 포함 가격은 별도 문의', '부가세 포함 견적은 따로 드려요', '부가세 포함 미정', '부가세 포함 확인 필요', '부가세 포함 예정', '부가세 포함 맞나요',
    'V.A.T 별도', '부가 별도', '세금 별도',
    // 흔히 틀리게 적는 '부과세'와, 괄호 속이라 띄어쓰기를 떼면 'VATX'가 되는 말
    '부과세 별도', '부과세 별도입니다', '부과세 포함 안 됨', 'VAT X', 'vat x',
  ]) {
    assert.deepEqual(took(`${said}\t\n${table}`), [{}, [1, 3, 4].map(n => [n, LESS])], said);
    assert.deepEqual(took(`${table}\n※ ${said}\t`), [{}, [2, 3, 4].map(n => [n, LESS])], said);
    assert.deepEqual(took(`${chat}\n${said}`), [{}, [1, 2, 3].map(n => [n, LESS])], `톡 아래: ${said}`);
    assert.deepEqual(took(`${chat}\n\n${said}`), [{}, [1, 2, 4].map(n => [n, LESS])], `빈 줄 뒤: ${said}`);
    assert.deepEqual(took(`일련번호\t입고가\t비고\nGPTEST0001\t1000000\t${said}\nGPTEST0002\t900000\t`), [{ GPTEST0002: 900000 }, [[2, LESS]]], `비고: ${said}`);
    for (const line of [`입고가 100만 ${said}`, `입고가 100만(${said})`, `${said} 입고가 100만`]) assert.deepEqual(took(`GPTEST0001 ${line}`)[0], {}, line);
  }
  for (const said of [
    '부가세를 포함한 금액입니다', 'VAT 모두 포함', '부가세(10%) 포함', '부가세까지 포함', '부가세 다 포함이에요', '부가세: 포함', '부가세가 포함된 금액이에요', '부가세 포함 전체 금액', '부가세 포함 안내드려요', 'V.A.T. 포함',
    '부가세 포함 개통 안 한 폰이에요', '부가세 포함 반품 안 됩니다', // 폰 이야기의 '안 돼요'는 부가세 이야기가 아니에요
    '부가세 포함 시트입니다', '부가세 포함시킨 금액이에요', 'VAT 포함 시세표', '부가세 포함 시작가', // '포함 시 110만'의 '시'가 아니에요
    '부가세 포함 전기종', '부가세 포함 전색상 동일', '부가세 포함 전상품', '부가세 포함 전모델', '부가세 포함 전면 기스', '부가세 포함 전원 불량', // '포함 전 금액'의 '전'이 아니에요
    // 제 이름이 있는 다른 금액이나 폰 이야기예요
    '부가세 포함 출고가 155만', '부가세 포함 공시지원금 50만', '부가세 포함 배송비 4천원 별도', '부가세 포함 유심 7,700원', '부가세 포함 아이폰15프로 256', '부가세 포함 배터리 92%', '부가세 포함 은색', '부가세 포함 화면 기스',
    '부과세 포함', '부과세 포함입니다', '부가세 포함 추가 입고', '부가세 포함입니다 궁금하시면 전화 주세요', '부가세 포함 문제 있으면 연락 주세요', '부가세 포함 원하시는 색상 말씀해 주세요', '부가세 포함 필요한 수량 말씀해 주세요', '부가세 포함 내일 출고 예정', '부가세 포함 확인했어요', '부가세 포함 확인된 금액입니다', '부가세 포함 / 택배 4천원 별도', '부가세 포함 12/23 입고', '부가세 포함 (유심 7,700원 별도)',
  ]) {
    for (const text of [`${said}\t\n${table}`, `${table}\n※ ${said}\t`, `${chat}\n${said}`, `${chat}\n\n${said}`]) {
      const { GPTEST0001, GPTEST0002 } = took(text)[0];
      assert.deepEqual([GPTEST0001, GPTEST0002], [1000000, 900000], text);
    }
  }
  for (const said of ['부가세를 포함한 금액입니다', 'VAT 모두 포함', '부가세(10%) 포함', '부가세 포함된 금액이에요', '부가세 포함 / 출고가 155만', '부가세 포함 / 유심비 7,700원']) {
    for (const line of [`입고가 100만 ${said}`, `입고가 100만 / ${said}`, `${said} 입고가 100만`]) assert.deepEqual(took(`GPTEST0001 ${line}`), [{ GPTEST0001: 1000000 }, []], line);
  }
});

test("원가 붙여넣기: 표의 다른 칸에 적은 'VAT별도'도 봐요. 비고 칸이면 그 폰만, 머리줄이면 표의 모든 금액이에요", () => {
  for (const [head, said] of [
    ['비고', 'VAT별도'], ['비고', '급함 부가세 별도'], ['비고', '부가세 포함 안 됨'], ['부가세', '별도'], ['기기 부가세', '별도'], ['VAT 포함 여부', '미포함'],
    // 부가세 칸에는 부가세라는 말 없이 안 들었다고만 적어요
    ['부가세 포함 여부', 'X'], ['부가세포함', 'x'], ['VAT포함', 'N'], ['VAT 포함 여부', 'No'], ['부가세 포함', '아니오'], ['부가세 포함', '아님'], ['부가세', '없음'], ['부가세 포함', 'FALSE'], ['부가세 포함 여부', '안 됨'], ['부가세 포함 여부', '포함 안 됨'], ['부가세', '포함 X'], ['부가세 포함 여부', '비포함'], ['부가세 포함 여부', '미정'],
  ]) {
    assert.deepEqual(took(`일련번호\t입고가\t${head}\nGPTEST0001\t1000000\t${said}\nGPTEST0002\t900000\t`), [{ GPTEST0002: 900000 }, [[2, LESS]]], `${head}: ${said}`);
  }
  for (const [head, row] of [
    ['일련번호\t입고가\tVAT별도', 'GPTEST0001\t1000000\t'], ['일련번호\t입고가\tVAT(별도)', 'GPTEST0001\t1000000\t100000'], ['비고(부가세 별도)\t일련번호\t입고가', '\tGPTEST0001\t1000000'],
    ['일련번호\t입고가\t부과세별도', 'GPTEST0001\t1000000\t'], ['일련번호\t입고가\tVAT 비포함', 'GPTEST0001\t1000000\t'], ['일련번호 입고가 부가세 별도', 'GPTEST0001 1000000'], ['일련번호 입고가 VAT별도', 'GPTEST0001 1000000'], ['일련번호\t입고가\t세전', 'GPTEST0001\t1000000\t'], ['일련번호 입고가 세전', 'GPTEST0001 1000000'],
  ]) assert.deepEqual(took(`${head}\n${row}`), [{}, [[2, LESS]]], head);
  // 들었다는 말 · 부가세 금액 · 다른 금액의 부가세 이야기면 그대로 넣어요
  for (const [head, said] of [
    ['비고', 'VAT포함'], ['부가세', '포함'], ['부가세', '90,909'], ['부가세 포함 여부', '포함'], ['출고가(VAT별도)', '1550000'], ['비고', '유심 별도'],
    ['부가세 포함 여부', 'O'], ['VAT포함', 'Y'], ['부가세 포함', '예'], ['부가세', '있음'], ['부가세 포함', 'TRUE'], ['부가세 포함 여부', '포함됨'], ['부가세 포함 여부', ''], ['개통 여부', 'X'], ['박스', '없음'], ['출고가(VAT포함)', '미정'],
  ]) {
    assert.deepEqual(took(`일련번호\t입고가\t${head}\nGPTEST0001\t1000000\t${said}`), [{ GPTEST0001: 1000000 }, []], `${head}: ${said}`);
  }
  assert.deepEqual(took('\t출고가(VAT별도)\t입고가\nGPTEST0001\t1550000\t1000000'), [{ GPTEST0001: 1000000 }, []], '번호 칸의 이름이 비었어도 머리줄이에요');
});

test("원가 붙여넣기: 'VAT포함가' 칸의 금액이 더 크면 입고가 칸은 부가세를 뺀 금액이라 넣지 않아요. 출고가(VAT포함)는 다른 금액이에요", () => {
  for (const [cost, full, won, all] of [['입고가', 'VAT포함가', '1000000', '1100000'], ['매입가', '부가세포함', '1,000,000', '1,100,000'], ['입고가', '금액(VAT 포함)', '1000000', '1100000'], ['입고가(만원)', '부가세 포함(만원)', '100', '110.5']]) {
    // 그 칸이 빈 줄의 입고가도 뺀 금액이에요
    assert.deepEqual(took(`일련번호\t${cost}\t${full}\nGPTEST0001\t${won}\t${all}\nGPTEST0002\t${won}\t`),
      [{}, [2, 3].map(n => [n, `입고가 칸이 여러 개라(${cost} · ${full}) 넣지 않았어요. 하나만 남기고 붙여 주세요`])], full);
  }
  for (const [cost, full, all] of [['입고가', 'VAT포함가', '1000000'], ['입고가', '출고가(VAT포함)', '1550000'], ['입고가', '판매가 (부가세 포함)', '1200000'], ['입고가(VAT포함)', '합계(VAT포함)', '1007700'], ['입고가', '부가세 포함 여부', 'O']]) {
    assert.deepEqual(took(`일련번호\t${cost}\t${full}\nGPTEST0001\t1000000\t${all}`), [{ GPTEST0001: 1000000 }, []], full);
  }
});

test('원가 붙여넣기: 입고가 · 부가세 · 합계가 나란하고 합계가 더 크면 입고가 칸은 부가세를 뺀 금액이라 넣지 않아요', () => {
  const why = total => `입고가 칸이 여러 개라(입고가 · ${total}) 넣지 않았어요. 하나만 남기고 붙여 주세요`;
  for (const total of ['합계', '합계금액', '합계액', '총액', '총금액', '총합계', '공급대가', '합계(원)', '결제금액', '입금액']) {
    for (const [head, row, blank] of [['입고가\t부가세', '1,063,636\t106,364', '845455\t84545'], ['부가세\t입고가', '106364\t1063636', '84545\t845455'], ['입고가\tVAT', '1063636\t106364', '845455\t84545']]) {
      // 합계가 빈 줄의 입고가도 뺀 금액이에요
      assert.deepEqual(took(`일련번호\t${head}\t${total}\nGPTEST0001\t${row}\t1,170,000\nGPTEST0002\t${blank}\t`), [{}, [2, 3].map(n => [n, why(total)])], `${head} ${total}`);
    }
  }
  assert.deepEqual(took('일련번호\t입고가(만원)\t부가세(만원)\t합계(만원)\nGPTEST0001\t100\t10\t110'), [{}, [[2, '입고가 칸이 여러 개라(입고가(만원) · 합계(만원)) 넣지 않았어요. 하나만 남기고 붙여 주세요']]]);
  // 부가세 칸이 없어도 합계나 금액이 딱 10% 더 크면 부가세를 더한 금액이에요(원 아래를 버리거나 올린 것까지)
  for (const [cost, total, won, all] of [['입고가', '합계', '1063636', '1170000'], ['단가', '금액', '1000000', '1100000'], ['매입가', '총액', '845,455', '930,000'], ['입고가(만원)', '합계(만원)', '100', '110']]) {
    assert.deepEqual(took(`일련번호\t${cost}\t${total}\nGPTEST0001\t${won}\t${all}\nGPTEST0002\t${won}\t`),
      [{}, [2, 3].map(n => [n, `입고가 칸이 여러 개라(${cost} · ${total}) 넣지 않았어요. 하나만 남기고 붙여 주세요`])], `${cost} ${total}`);
  }
  // 합계가 입고가와 같거나(부가세가 든 금액) 비었거나, 부가세 칸이 없거나, 합계가 아닌 금액이면 그대로 넣어요
  for (const [head, row] of [['부가세\t합계', '90909\t1000000'], ['부가세\t합계', '포함\t1000000'], ['부가세\t합계', '90909\t'], ['부가세', '90909'], ['합계', '2000000'], ['합계', '1000000'], ['합계', '1150000'], ['수량\t금액', '2\t2000000'], ['출고가', '1100000'], ['입고가 합계', '2000000'], ['부가세\t출고가', '90909\t1550000'], ['부가세\t공시지원금', '90909\t1500000']]) {
    assert.deepEqual(took(`일련번호\t입고가\t${head}\nGPTEST0001\t1000000\t${row}`), [{ GPTEST0001: 1000000 }, []], head);
  }
});

test("원가 붙여넣기: 부가세를 '세액'이라고 적거나 줄여 적은 말(v별도 · 부별 · 10% 별도)도 알아봐요. 모델 이름 · 다른 별도는 아니에요", () => {
  const table = '일련번호\t입고가\nGPTEST0001\t1000000', in1 = [{ GPTEST0001: 1000000 }, []];
  const OFF_TAX = ['세액 별도', '(세액 미포함)', 'V별도', 'v별도입니다', 'V별', '부별', 'V-', '10% 별도', '세금계산서 발행 시 10% 추가', '세금계산서 발행시 10%', '세금계산서 별도', '계산서 별도', '계산서 별도 10%', '계산서 발행 시 추가 10%', '계산서 +10%', '+ 10%', '공급가액 기준입니다', '공급가 기준'];
  for (const said of OFF_TAX) {
    assert.deepEqual(took(`${table}\n${said}`), [{}, [[2, LESS], [3, LESS]]], said);
    assert.deepEqual(took(`${said}\n\n${table}`), [{}, [[1, LESS], [4, LESS]]], said);
    assert.deepEqual(took(`일련번호\t입고가\t비고\nGPTEST0001\t1000000\t급함\nGPTEST0002\t900000\t${said}`), [{ GPTEST0001: 1000000 }, [[3, LESS]]], said);
    assert.deepEqual(took(`GPTEST0001 입고가 100만 ${said}`), [{}, [[1, LESS]]], said);
  }
  for (const [head, said] of [['세액', '별도'], ['비고', '세액별도'], ['세액 포함 여부', 'X'], ['', '별도'], ['', '미포함'], ['과세', '별도'], ['과세여부', '미포함']]) {
    assert.deepEqual(took(`일련번호\t입고가\t${head}\nGPTEST0001\t1000000\t${said}\nGPTEST0002\t900000\t`), [{ GPTEST0002: 900000 }, [[2, LESS]]], `${head}: ${said}`);
  }
  assert.deepEqual(took('일련번호\t입고가\tV별도\nGPTEST0001\t1000000\t'), [{}, [[2, LESS]]]);
  for (const said of ['유심 별도', '본부별 정산', 'LG V50', 'S26+ 256', 'SM-V500N', 'TV+', '계산서 발행', '세금계산서 별도 발행', '계산서는 별도 첨부', '세금계산서 별도로 보냄', '10% 할인쿠폰 증정', '10% 추가 적립', '세액공제', '세액 포함', '배송비 별도', '부산별관']) {
    assert.deepEqual(took(`일련번호\t입고가\t비고\nGPTEST0001\t1000000\t${said}`), in1, said);
  }
});

test('원가 붙여넣기: 표 아래의 세액이 입고가의 11분의 1이면 부가세가 든 금액이라 그대로 넣어요. 10%면 뺀 금액이에요', () => {
  const foot = '공급가액\t1900000\n세액\t190000\n합계\t2090000';
  assert.deepEqual(took(`일련번호\t입고가\nGPTEST0001\t1000000\nGPTEST0002\t900000\n${foot}`)[0], {});
  assert.deepEqual(took(`일련번호\t입고가\nGPTEST0001\t1100000\nGPTEST0002\t990000\n${foot}`)[0], { GPTEST0001: 1100000, GPTEST0002: 990000 });
  for (const said of ['공급가액 1,900,000 세액 190,000 합계 2,090,000', '공급가액: 1,900,000원 / 세액: 190,000원 / 합계: 2,090,000원']) {
    assert.deepEqual(took(`${said}\n\n일련번호\t입고가\nGPTEST0001\t1100000\nGPTEST0002\t990000`)[0], { GPTEST0001: 1100000, GPTEST0002: 990000 }, said);
    assert.deepEqual(took(`${said}\n\n일련번호\t입고가\nGPTEST0001\t1000000\nGPTEST0002\t900000`)[0], {}, said);
  }
});

const TENTH = '부가세 칸이 입고가의 10%라 부가세를 뺀 금액으로 보여요. 맞는 입고가 하나만 남기고 붙여 주세요';
const rivals = (cost, other) => `입고가 칸이 여러 개라(${cost} · ${other}) 넣지 않았어요. 하나만 남기고 붙여 주세요`;
test('원가 붙여넣기: 부가세 칸이 입고가의 딱 10%면 부가세를 뺀 금액이라 넣지 않아요. 11분의 1이거나 다른 값이면 넣어요', () => {
  for (const name of ['부가세', '세액', 'VAT', '부가세(10%)', '부가가치세']) {
    for (const [won, tax] of [['1000000', '100000'], ['1,190,000', '119,000'], ['1,063,636', '106,363'], ['119만', '11.9만']]) {
      assert.deepEqual(took(`일련번호\t입고가\t${name}\nGPTEST0001\t${won}\t${tax}\nGPTEST0002\t990000\t90000`), [{ GPTEST0002: 990000 }, [[2, TENTH]]], `${name} ${won} ${tax}`);
    }
    for (const tax of ['90909', '90,910', '77700', '0', '']) assert.deepEqual(took(`일련번호\t입고가\t${name}\nGPTEST0001\t1000000\t${tax}`), [{ GPTEST0001: 1000000 }, []], `${name} ${tax}`);
  }
  assert.deepEqual(took('일련번호\t입고가(VAT포함)\t부가세\nGPTEST0001\t1000000\t100000'), [{ GPTEST0001: 1000000 }, []], '포함이라고 적었으면 그 말을 믿어요');
  assert.deepEqual(took('일련번호\t공급가액\t세액\t입고가\nGPTEST0001\t1000000\t100000\t1100000'), [{ GPTEST0001: 1100000 }, []]);
});

test('원가 붙여넣기: 다른 칸이 입고가보다 딱 10% 더 크면 입고가 칸은 부가세를 뺀 금액이에요. 이름을 아는 다른 돈은 아니에요', () => {
  // 만 원에서 반올림한 표도요
  for (const [other, won, all] of [['계', '1030000', '1130000'], ['소계', '1000000', '1100000'], ['계산서금액', '1000000', '1,100,000'], ['가격', '1000000', '1100000'], ['금액', '1030000', '1130000'], ['합계', '847000', '930000']]) {
    assert.deepEqual(took(`일련번호\t입고가\t${other}\nGPTEST0001\t${won}\t${all}\nGPTEST0002\t${won}\t`)[1], [2, 3].map(n => [n, rivals('입고가', other)]), other);
  }
  // 이름이 합계가 아니면 금액이 있는 줄이 모두 맞을 때만이에요
  for (const other of ['+VAT', '부가세 더한 값', '']) {
    const table = (a, b) => took(`일련번호\t입고가\t${other}\nGPTEST0001\t1000000\t${a}\nGPTEST0002\t900000\t${b}`);
    assert.deepEqual(table('1100000', '990000'), [{}, [2, 3].map(n => [n, rivals('입고가', other || '이름 없는 칸')])], other);
    assert.deepEqual(table('1100000', '1200000')[0], { GPTEST0001: 1000000, GPTEST0002: 900000 }, other);
  }
  for (const other of ['출고가', '판매가', '소비자가', '출고가 합계', '할부원금']) assert.deepEqual(took(`일련번호\t입고가\t${other}\nGPTEST0001\t1000000\t1100000`), [{ GPTEST0001: 1000000 }, []], other);
});

const sumOver = won => `합계(${won}원)가 입고가를 더한 것보다 딱 10% 많아요. 부가세를 뺀 금액인지 봐 주세요`;
test('원가 붙여넣기: 번호 없는 합계 줄이 입고가를 더한 것보다 딱 10% 많으면 그 표는 부가세를 뺀 금액이에요', () => {
  const rows = 'GPTEST0001\t1000000\nGPTEST0002\t900000', both = { GPTEST0001: 1000000, GPTEST0002: 900000 };
  for (const foot of ['합계\t2090000', '총액\t2,090,000', '합계(VAT포함)\t2090000', '총계\t2,090,000원', '\t2090000', '합계 2,090,000원', '\n합계\t2090000', '\n총 209만원 입금 부탁드려요', '계산서금액\t2090000', '세금계산서 2,090,000원', '대금\t2,090,000', '\n209만원 이체 부탁드려요']) {
    const got = took(`일련번호\t입고가\n${rows}\n${foot}`);
    assert.deepEqual([got[0], got[1].slice(0, 2)], [{}, [[2, sumOver('2,090,000')], [3, sumOver('2,090,000')]]], foot);
  }
  assert.deepEqual(took(`합계 2,090,000원\n일련번호\t입고가\n${rows}`)[0], {}, '표 위에 적은 합계도요');
  // 합과 같거나, 다른 돈의 합계이거나, 여러 표를 더한 합계 · 누적이면 그대로 넣어요
  for (const foot of ['합계\t1900000', '총액\t1,900,000', '합계\t2150000', '판매가 합계\t2090000', '출고가 합계 2,090,000원', '소계\t1900000\n합계\t1900000', '\n총 190만원 입금 부탁드려요', '']) assert.deepEqual(took(`일련번호\t입고가\n${rows}\n${foot}`)[0], both, foot);
  assert.deepEqual(took(`일련번호\t입고가(VAT포함)\n${rows}\n합계\t2090000`)[0], both);
  assert.deepEqual(took(`일련번호\t출고가\t입고가\nGPTEST0001\t1100000\t1000000\nGPTEST0002\t990000\t900000\n합계\t2090000\t1900000`)[0], both, '출고가를 더한 칸이에요');
  assert.deepEqual(took('일련번호\t입고가\nGPTEST0001\t1000000\n소계\t1000000\n일련번호\t입고가\nGPTEST0002\t100000\n소계\t100000\n합계\t1100000')[0], { GPTEST0001: 1000000, GPTEST0002: 100000 });
  assert.deepEqual(took('모델\t일련번호\t입고가\nS26\tGPTEST0001\t1000000\nS26 울트라\t\t1100000')[0], { GPTEST0001: 1000000 }, '번호를 아직 안 적은 폰은 합계가 아니에요');
  // 카톡 글
  assert.deepEqual(took('GPTEST0001 입고가 1,190,000 합계 1,309,000'), [{}, [[1, sumOver('1,309,000')]]]);
  for (const line of ['입고가 1,190,000 합계 1,190,000', '입고가 1,190,000 합계 2,380,000']) assert.deepEqual(took(`GPTEST0001 ${line}`)[0], { GPTEST0001: 1190000 }, line);
  assert.deepEqual(took('GPTEST0001 입고가 100만\nGPTEST0002 입고가 90만\n총 209만원 입금 부탁드려요')[0], {});
  assert.deepEqual(took('GPTEST0001 입고가 100만\nGPTEST0002 입고가 90만\n총 190만원 입금 부탁드려요')[0], both);
});

const off = said => `할인하거나 정정한 금액이 따로 있어요(${said}). 맞는 입고가 하나만 남기고 붙여 주세요`;
test('원가 붙여넣기: 할인 · 정산가 · 정정가 칸에 다른 금액이 있는 줄은 넣지 않아요. 비었거나 0이거나 같으면 넣어요', () => {
  for (const name of ['할인', '추가할인', '할인액', '정산가', '정정가', '변경가', '할인가', '최종가', '최종단가', '최종', '차감', '실입금액', 'DC', '인하', '조정액', '수정가']) {
    const table = (a, b) => took(`일련번호\t단가\t${name}\nGPTEST0001\t1200000\t${a}\nGPTEST0002\t900000\t${b}`);
    for (const b of ['', '0', '-', '900000', '900,000원']) assert.deepEqual(table('1150000', b), [{ GPTEST0002: 900000 }, [[2, off(`${name} 1,150,000원`)]]], `${name} ${b}`);
  }
  for (const [name, said, won] of [['할인', '50,000', '50,000'], ['할인', '-50,000', '50,000'], ['할인', '5만', '50,000'], ['할인', '5만원 할인', '50,000'], ['할인', '△50,000', '50,000'], ['할인', '(50,000)', '50,000']]) {
    assert.deepEqual(took(`일련번호\t입고가\t${name}\t금액\nGPTEST0001\t1200000\t${said}\t`), [{}, [[2, off(`${name} ${won}원`)]]], said);
  }
  assert.deepEqual(took('일련번호\t단가\t할인\t금액\nGPTEST0001\t1200000\t50000\t1150000\nGPTEST0002\t900000\t\t900000'), [{ GPTEST0002: 900000 }, [[2, off('할인 50,000원')]]]);
  // 할인 칸이 없어도 합계 · 금액이 더 작으면 깎은 금액이에요. 부가세를 뺀 금액(공급가)이면 아니에요
  for (const name of ['금액', '합계', '결제금액', '입금액']) {
    assert.deepEqual(took(`일련번호\t단가\t${name}\nGPTEST0001\t1200000\t1150000`), [{}, [[2, off(`${name} 1,150,000원`)]]], name);
    assert.deepEqual(took(`일련번호\t입고가\t${name}\nGPTEST0001\t1100000\t1000000`), [{ GPTEST0001: 1100000 }, []], name);
  }
  for (const [name, said] of [
    ['출고가할인', '50000'], ['공시할인', '500000'], ['요금할인', '130,000'], ['카드할인', '100000'], ['변경일', '261223'], ['변경일', '12/23'], ['최종 확인', 'O'], ['최종확인', '1223'], ['할인사유', '5만 쿠폰'], ['정산금', '100000'], ['정산일', '20261223'],
    ['매입가', '1050000'], ['수정자', '김가상'], ['변경번호', '7700212'], ['변경', '7700212'], ['할인율', '3%'], ['할인', '없음'], ['할인 여부', 'X'], ['변경 색상', '블랙'],
  ]) assert.deepEqual(took(`일련번호\t입고가\t${name}\nGPTEST0001\t1200000\t${said}`), [{ GPTEST0001: 1200000 }, []], `${name} ${said}`);
});

test('원가 붙여넣기: 비고에 깎거나 고친 금액이 있는 줄은 넣지 않아요. 다른 돈 · 금액이 없는 말은 그대로 넣어요', () => {
  const note = said => took(`일련번호\t입고가\t비고\nGPTEST0001\t1200000\t${said}\nGPTEST0002\t900000\t`);
  for (const said of ['115만으로 정정', '정정 1,150,000', '정정 1150000', '5만 할인', '5만원 할인해 주심', '-5만', '-50,000', '단가변경 115만', '최종 115만', '단가 인하 -5만', '할인가 115만', '정정가 1,150,000원', '급함 / 3만원 추가 할인', '5만 깎음', '3만원 빼줌', '5만 네고', '5만 DC', '에누리 3만원', '출고가 155만, 115만으로 정정', '유심 2만원 추가 / 115만으로 정정', '오늘부터 5만 인하', '기스 3만 할인', '할인 전 120만', '할인전 입고가 120만', '네고 전 1,200,000']) {
    assert.deepEqual(note(said), [{ GPTEST0002: 900000 }, [[2, off(said)]]], said);
  }
  assert.deepEqual(note('입고가 115만으로 정정'), [{ GPTEST0002: 900000 }, [[2, moved('115만으로 정정')]]]);
  for (const said of ['입고가 115만', '원가 115만', '입고가 1,150,000원', '실입고가 115만', '실제 입고가 115만', '실매입가 1,150,000']) assert.deepEqual(note(said), [{ GPTEST0002: 900000 }, [[2, MANY_WON]]], said);
  for (const said of ['출고가 155만으로 변경', '추가지원금 5만', '공시 5만 변경', '유심 2만원 추가', '색상 변경', '12/20 변경', '12/23 변경', '할인폰', '입고가 1,200,000', '원가 120만', '택배비 3만원 할인', '필름 2만원 할인', '256으로 변경', '10% 할인', '7700212로 변경', '원가 12월 확정', '3대 추가', 'KT 요금 5만 할인', '실입고가 120만', '박스 빼고 5만', '이미 120만으로 정정', '판매가 할인 5만', '출고가에서 5만 할인', '출고가 155만에서 150만으로 변경', '고객 할인 5만', '손님 5만 할인', '매장 할인 3만', '개통 후 5만 할인',
    '1/1부터 5만 인상', '1월 1일부터 5만원 인상 예정', '담주 3만 인하 예정', '지난 입고가 121만', '전 입고가 121만', '이전 입고가 1,210,000원', '할인 전 125만', '할인전 입고가 125만', '네고 전 1,250,000원', '할인 전 125만 → 120만']) {
    assert.deepEqual(note(said), [{ GPTEST0001: 1200000, GPTEST0002: 900000 }, []], said);
  }
});

/** 비고에 said를 적은 폰(입고가 won)을 넣었는지와, 넣고 하는 말. */
const noteOf = (said, won = 1200000) => {
  const text = `일련번호\t입고가\t비고\nGPTEST0001\t${won}\t${said}\nGPTEST0002\t900000\t`;
  return [took(text)[0].GPTEST0001 ?? took(text)[1], looksText(costPlan(text).look || [])];
};
const LOOK = (said, where = '비고에') => [`${where} 다른 금액이 있어요(${said}). 넣은 입고가가 맞는지 봐 주세요`];
test('원가 붙여넣기: 비고에 새 금액을 먼저 적고 옛 금액을 뒤에 적어도 고친 금액이에요. 입고가 칸이 새 금액이면 그대로 넣어요', () => {
  for (const said of ['115만으로 정정(기존 120만)', '115만으로 정정 (120만 아님)', '115만으로 정정, 120만은 오타', '115만 정정 (120만 X)', '정정 115만 (120만→)', '정정 115만 ← 120만', '정정 1,150,000 (기존 1,200,000)', '변경 115만 (전 120만)', '115만으로 변경 (변경전 120만)',
    '최종 115만 (정가 120만)', '할인가 115만 (정상가 120만)', '할인 후 115만 / 할인 전 120만', '할인후 115만(할인전 120만)', '단가변경 115만(기존단가 120만)', '단가변경 115만(기존 120만)', '실제 115만으로 정정, 시트는 120만', '115만에 받기로 정정 / 명세서 120만']) {
    assert.deepEqual(noteOf(said), [[[2, off(said)]], []], said);
    assert.deepEqual(noteOf(said, 1150000), [1150000, []], `이미 고친 금액: ${said}`);
  }
  // 깎은 만큼만 적고 깎기 전의 금액을 같이 적은 것
  for (const said of ['5만 할인 (원래 120만)', '5만 할인 (120만에서)', '5만 할인, 정가 120만', '-5만 (120만 기준)', '-5만(120만)', '5만 차감 전 120만', '5만 네고 전 120만', '5만 할인 전']) assert.deepEqual(noteOf(said), [[[2, off(said)]], []], said);
  for (const said of ['125만에서 120만으로 정정', '이미 120만으로 정정', '5만 할인해서 120만', '125만→120만', '정정 120만 (5만 할인)', '120만으로 정정(기존 125만)', '인상전 물량 120만', '인상 전 120만']) assert.deepEqual(noteOf(said), [1200000, []], said);
});

test('원가 붙여넣기: 비고에 깎은 까닭(가개통 · 고객반품 · 충전기 없음 · 기기 하자)을 같이 적어도 깎은 금액이에요. 손님 · 다른 물건 · 개통한 뒤의 할인은 아니에요', () => {
  for (const said of ['가개통 5만 할인', '가개통 -5만', '가개통이라 115만으로 정정', '개통취소 5만 할인', '개통이력 -3만', '미개통 5만 할인', '고객반품 10만 차감', '고객 변심 반품 -5만', '손님 반품 5만 할인', '매장전시 5만 할인', '매장 전시폰 -5만', '타매장 이관 5만 차감',
    '충전기 없음 -2만', '충전기 누락 1만 차감', '케이스 없음 -1만', '필름 자국 3만 할인', '택배 파손 5만 할인', '택배비 포함 115만으로 정정', '보험 처리 115만으로 정정', '카드 분실 / 3만 할인', '카드결제 / 115만으로 정정',
    '기기 하자 5만 할인', '기기하자 -5만', '시세 하락 5만 인하', '시세하락으로 5만 할인', '출고가 인하로 5만 차감', '출고 전 검수 불량 5만 할인', '정산 시 5만 차감', '월말 정산 5만 할인', '차액 5만 차감', '판매용 전시 5만 할인', '리베이트 대신 5만 할인']) {
    assert.deepEqual(noteOf(said), [[[2, off(said)]], []], said);
  }
  for (const said of ['삼성카드 24개월 할인 48만', '정책 5만 인상', '정책변경 +5만', '기변 -5만', '번이 45만', '버즈 5만 할인', '워치 같이 10만원 할인', '워치 할인 5만', '5만원 할인쿠폰', '카드 결제시 5만 할인', '고객 할인 5만', '손님 5만 할인', '매장 할인 3만', '개통 후 5만 할인', '1월개통시 -5만', '월 49,000원', '24개월 49,500원', '출고가 155만(-5만)', '공시 50만→55만', '정산금 35만원', '시세 121만']) {
    assert.deepEqual(noteOf(said), [1200000, []], said);
  }
});

test("원가 붙여넣기: 비고의 '할인 50000 · DC5만 · 5만 공제 · 120만→115만 · 단가 115만'도 깎거나 고친 금액이에요", () => {
  for (const said of ['할인 50000', '50000 할인', '-50000', 'DC5만', '5만DC', 'D/C 5만', '디씨 5만', '5만 공제', '공제 50,000', '단가조정 115만', '조정 115만', '5만 감액', '5만 빠짐', '5만 빠집니다', '120만→115만', '120만 → 115만', '1,200,000→1,150,000', '120만에서 115만', '-> 115만으로 변경',
    '정산가 115만', '단가 115만', '확정단가 1,150,000', '결제금액 115만', '오만원 할인', '네고-5만', '5만▼', '단가-5만']) {
    assert.deepEqual(noteOf(said), [[[2, off(said)]], []], said);
  }
  for (const said of ['12/23 변경', '256으로 변경', '비번 1234', '블랙→실버 변경', '모델변경 512→256', '수량 변경 2→1', '단가 120만', '정산가 120만', '단가 확정 12/23', '010-1234-5678', '1234567로 교환', '3대 할인']) assert.deepEqual(noteOf(said), [1200000, []], said);
});

test('원가 붙여넣기: 무슨 돈인지 모르는 다른 금액이 비고에 있으면 넣고 봐 달라고 말해요. 여러 폰이면 한 줄이에요', () => {
  for (const said of ['115만', '115만입니다', '실제 115만', '확정 115만', '적용가 115만', '특가 115만', '현금가 115만', '입금 115만', '매입 115만', '총 115만', '합계 115만', '정산 115만', '3만 추가', '+3만', '5만 환급', '보상 5만', '가격보호 5만', '5만 빠진 금액', '5만 다운', '박스 빼고 5만', '115만(VAT포함)', '1150천원',
    '115로 정정', '정정 115', '120→115', '할인 5', '-5', '5만 할인 120만', '5만 할인 반영', 'DC 5만 적용', '5만 할인 완료', '다음주 5만 할인', '12/23부터 5만 인하', '1/1부터 5만 인상', '내일부터 115만으로 변경', '5만원 할인 적용 예정', '고객 요청으로 5만 할인', '45만→40만', '선금 100만', '시트는 115만', '정상 115만', '-120만']) {
    assert.deepEqual(noteOf(said), [1200000, LOOK(said)], said);
  }
  // 이미 깎은 금액이라고 적었으면 할 말이 없어요
  for (const said of ['5만 할인된 금액임', '5만 할인 적용가', '5만 할인된 가격', '이미 할인 5만', '네고 5만 적용됨', '할인된 금액', '할인적용', '급함', '12/23', '120만', '1,200,000원', '배터리 100%', '3대', '256GB']) assert.deepEqual(noteOf(said), [1200000, []], said);
  const many = `일련번호\t입고가\t비고\n${[1, 2, 3].map(n => `GPTEST000${n}\t1200000\t특가 11${n}만`).join('\n')}`;
  assert.deepEqual(looksText(costPlan(many).look), LOOK('특가 111만 등 3대'));
  assert.deepEqual(costPlan('일련번호\t입고가\t비고\nGPTEST0001\t1200000\t급함'), { text: '\nGPTEST0001\t1200000', bad: [] }, '할 말이 없으면 look도 없어요');
  // 요금제 · 고객 칸의 금액은 이름이 말해 줘요. 이름이 없는 칸은 비고예요
  for (const [head, said] of [['요금제', '69,000'], ['요금제', '프리미어 85,000원'], ['고객', '김가상 5만'], ['색상', '블랙'], ['유심', '7,700원']]) assert.equal(costPlan(`일련번호\t입고가\t${head}\nGPTEST0001\t1200000\t${said}`).look, undefined, head);
  assert.deepEqual(looksText(costPlan('일련번호\t입고가\t\nGPTEST0001\t1200000\t특가 115만').look), LOOK('특가 115만'));
});

test("원가 붙여넣기: 카톡 한 줄의 '단가 5만 인하 · 네고 -5만 · 수정가 115만'도 막고, 모르는 금액은 넣고 말해요", () => {
  const talk = said => { const text = `S26 울트라 256 블랙 GPTEST0001 입고가 120만 ${said}\nS26 플러스 256 실버 GPTEST0002 입고가 95만`; return [took(text)[0], looksText(costPlan(text).look || [])]; };
  for (const said of ['단가 5만 인하', '네고 -5만', '네고5만', 'DC5만', '전시폰 -5만', '박스훼손 -5만', '(박스훼손 -5만)', '(네고 -5만)', '정상 (-5만)', '가개통 -5만', '충전기 없음 -2만', '수정가 115만', '수정금액 115만', '조정가 115만', '네고가 115만', '할인가 115만', '실입금액 1,150,000', '결제금액 115만', '정산단가 115만', '단가 115만', '확정단가 1,150,000', '단가 -5만', '가격조정 -5만', '확정가 115만']) {
    assert.deepEqual(talk(said), [{ GPTEST0002: 950000 }, []], said);
  }
  for (const said of ['합계 115만', '적용가 115만', '특가 115만', '현금가 115만', '매입115만', '매입가 115만', '원가 115만', '구매가 115만', '공급가 115만', '정산 115만', '감가 5만']) assert.deepEqual(talk(said), [{ GPTEST0001: 1200000, GPTEST0002: 950000 }, LOOK(said, '입고가 곁에')], said);
  for (const said of ['출고가 155만', '출고가 155만(-5만)', '정산금 30만', '공시 50만', '정상', '- 정상', '(부가세 포함)', '12/23 입고', '개봉', '정산가 120만', '합계 1,200,000', '합계 240만', '유심비 7,700원 별도', '카드 3% 추가', '/ 출고가 1,550,000 / 공시 50만']) assert.deepEqual(talk(said), [{ GPTEST0001: 1200000, GPTEST0002: 950000 }, []], said);
  assert.deepEqual(looksText(costPlan('S26 울트라 GPTEST0001 특가 115만 입고가 120만').look), LOOK('특가 115만', '입고가 곁에'));
  assert.deepEqual(took('S26 울트라 GPTEST0001 5만 할인해서 입고가 120만'), [{ GPTEST0001: 1200000 }, []]);
  // 이미 깎은 금액이거나 손님 쪽 할인이면 그대로예요. 무슨 금액인지 모르는 금액만 적으면 어느 것인지 몰라요
  for (const said of ['5만 할인된 금액임', '이미 할인 5만', '고객 할인 5만', '개통 후 5만 할인', '지난번 121만', '(5만 할인 적용된 금액)']) assert.deepEqual(talk(said), [{ GPTEST0001: 1200000, GPTEST0002: 950000 }, []], said);
  for (const said of ['115만', '정상 115만', '/ 115만', '에서 5만 할인된 금액', '할인', '→ 115만', '5만 빼고', '입고가 115만']) assert.deepEqual(talk(said), [{ GPTEST0002: 950000 }, []], said);
});

test("원가 붙여넣기: '네고 · 공제 · 감액 · 확정단가 · 실결제금액' 칸도 깎거나 고친 금액이에요. 손님 쪽 할인과 정산금은 아니에요", () => {
  const plan = (head, cell) => costPlan(`일련번호\t입고가\t${head}\nGPTEST0001\t1200000\t${cell}`);
  for (const [head, cell] of [['네고', '50,000'], ['에누리', '5만'], ['공제', '50,000'], ['공제액', '50,000'], ['감액', '50,000'], ['네고금액', '50,000'], ['네고가', '1,150,000'], ['공제후', '1,150,000'], ['정산단가', '1,150,000'], ['실결제금액', '1,150,000'], ['실지급액', '1,150,000'], ['실단가', '1,150,000'], ['적용단가', '1,150,000'], ['확정단가', '1,150,000'], ['확정가', '1,150,000']]) {
    const got = plan(head, cell);
    assert.deepEqual([got.text.trim(), got.bad.map(b => b.why), got.look], ['', [off(`${head} ${Number(/만/.test(cell) ? 50000 : cell.replace(/,/g, '')).toLocaleString('ko-KR')}원`)], undefined], head);
  }
  for (const [head, cell] of [['선약할인', '50,000'], ['월할인', '12,000'], ['가족할인', '50,000'], ['복지할인', '50,000'], ['최종정산금', '350,000'], ['최종정산금액', '350,000'], ['네고', ''], ['확정단가', '1,200,000'], ['단가보상', '50,000'], ['세액공제', '109,091'], ['소득공제', '109,091'], ['매장할인', '50,000'], ['최종횟수', '3'], ['정정차수', '1'], ['할인매장', '50,000'], ['최종번호', '7711209']]) assert.equal(plan(head, cell).text.trim(), 'GPTEST0001\t1200000', head);
});

test('원가 붙여넣기: 입고가와 다른 금액이 든, 이름을 모르는 칸이 있으면 넣고 봐 달라고 말해요. 이름을 아는 다른 돈은 말하지 않아요', () => {
  const said = (head, cell, won = 1200000) => looksText(costPlan(`일련번호\t입고가\t${head}\nGPTEST0001\t${won}\t${cell}\nGPTEST0002\t900000\t`).look || []);
  for (const [head, cell, won] of [['적용가', '1,150,000', '1,150,000원'], ['특가', '115만', '1,150,000원'], ['공급가', '1,150,000', '1,150,000원'], ['보상', '50,000', '50,000원'], ['감가', 50000, '50,000원'], ['추가금', '30,000', '30,000원'], ['순단가', 1150000, '1,150,000원'], ['결정가', '1,150,000', '1,150,000원'], ['정산금액', '1,150,000', '1,150,000원'], ['차액', '50,000', '50,000원'], ['재고보상', '50,000', '50,000원'], ['매출단가', '1,150,000', '1,150,000원']]) assert.deepEqual(said(head, cell), LOOK(won, `${head} 칸에`), head);
  for (const [head, cell] of [['출고가', '1,550,000'], ['판매가', '1,350,000'], ['매입가', '1,050,000'], ['소비자가', '1,550,000'], ['공시지원금', '500,000'], ['정산금', '350,000'], ['요금제', '69,000'], ['유심', '7,700'], ['미수금', '500,000'], ['잔금', '500,000'], ['권장가', '1,550,000'], ['보증금', '100,000'], ['번호표', '1150000'], ...['월납부액', '유지비', '가입비', '부가서비스', '선납금', '매출', '순이익', '손익', '재고금액', '누적', '잔고', '사은품비', '물류비', '중고가', '최저가', '평균단가', '신규가', '개통가', '전월단가', '이전가'].map(head => [head, '1,350,000']), ['적용가', '1,200,000'], ['적용가', ''], ['공급가', '1,090,909'], ['등급', 'A'], ['입고일', '20251223'], ['용량', '256']]) assert.deepEqual(said(head, cell), [], head);
});

test("원가 붙여넣기: 'EA · 갯수 · 입고수량' 칸의 2도 두 대예요. 아랫줄이 다른 모델이면 두 대 값일 수 있어요", () => {
  const sheet = (count, rows) => took(`모델명\t일련번호\t${count}\t매입금액\n${rows.map(r => r.join('\t')).join('\n')}`);
  for (const count of ['EA', 'ea', '갯수', '댓수', '입고수량', '매입수량', '총수량', '주문수량', '판매수량', '단위수량', '수량(EA)', 'QTY', '매수', '대', '개', '수']) {
    assert.deepEqual(sheet(count, [['S26 울트라', '7711201', 2, 2380000], ['', '7711202', '', '']]), [{}, [[2, eachOf(2)], [3, '입고가가 없어요']]], count);
    assert.deepEqual(sheet(count, [['S26 울트라', '7711201 / 7711202', 2, 2380000]]), [{}, [[2, eachOf(2)]]], `한 칸에 두 번호: ${count}`);
    assert.deepEqual(sheet(count, [['S26 울트라', '7711201', 1, 1190000]]), [{ 7711201: 1190000 }, []], `한 대: ${count}`);
  }
  assert.deepEqual(sheet('재고수량', [['S26 울트라', '7711201', 2, 1190000]]), [{ 7711201: 1190000 }, []], '재고의 수는 이 줄의 대수가 아니에요');
  // 수량 칸이 없어도 비고가 여러 대의 값이라고 하면요. 그냥 대수(총 2대 입고)는 그 말이 아니에요
  for (const [note, n] of [['2대 합계', 2], ['3대분', 3], ['두 대 값', 2], ['2대 금액임', 2], ['2대치', 2], ['총 2대 가격', 2]]) assert.deepEqual(took(`일련번호\t입고가\t비고\n7711201\t2380000\t${note}\n7711202\t950000\t`), [{ 7711202: 950000 }, [[2, eachOf(n, n === 3 ? '이라서' : '라서')]]], note);
  for (const said of ['(2대 합계)', '두대값', '2대분']) assert.deepEqual(took(`S26 울트라 7711201 입고가 238만 ${said}`), [{}, [[1, eachOf(2)]]], said);
  assert.deepEqual(took('S26 울트라 7711201 입고가 119만 2대 중 하나')[0], { 7711201: 1190000 });
  for (const note of ['총 2대', '2대 입고', '2대 분실', '1대 값', '12대 중 3번', '2대분할']) assert.deepEqual(took(`일련번호\t입고가\t비고\n7711201\t1190000\t${note}`), [{ 7711201: 1190000 }, []], note);
  // 아랫줄이 다른 모델이면 이 모델의 대수가 아니에요
  assert.deepEqual(sheet('수량', [['S26 울트라', '7711201', 2, 2380000], ['S26 플러스', '7711202', '', 950000]]), [{ 7711202: 950000 }, [[2, eachOf(2)]]]);
  for (const model of ['', 'S26 울트라']) assert.deepEqual(sheet('수량', [['S26 울트라', '7711201', 2, 1190000], [model, '7711202', '', 1190000]]), [{ 7711201: 1190000, 7711202: 1190000 }, []], `같은 모델: ${model}`);
});

test("원가 붙여넣기: '합계'라는 말이 없어도 표 아래의 금액이 입고가를 더한 것보다 딱 10% 많으면 막아요", () => {
  const talk = said => took(`S26 울트라 7711201 입고가 120만\nS26 플러스 7711202 입고가 95만\n${said}`)[0];
  for (const said of ['2,365,000원 보내주세요', '2,365,000원 부탁드립니다', '토탈 2,365,000', '2대 2,365,000원', '모두 2,365,000원', '최종금액 2,365,000', '받을 금액 2,365,000원', '도합 2,365,000', '2,365,000원입니다', '세금 215,000', 'TAX 215,000', '세금: 215,000원']) assert.deepEqual(talk(said), {}, said);
  for (const said of ['2,150,000원 보내주세요', '출고가 2,365,000원', '7711300 2,365,000원', '2,300,000원 보내주세요', '세금 195,455', '세금계산서 발행', '365만원 보내주세요']) assert.deepEqual(talk(said), { 7711201: 1200000, 7711202: 950000 }, said);
  // 한 대에 10원까지는 반올림이에요
  const two = total => took(`일련번호\t입고가\n7711201\t1000000\n7711202\t900000\n\t${total}`)[0];
  assert.deepEqual([two('2,090,020'), two('2,090,100')], [{}, { 7711201: 1000000, 7711202: 900000 }]);
});

test("원가 붙여넣기: 카톡 한 줄에 10% 많은 금액이 '총액 · 소계 · 결제금액 · 입금액'이라는 이름으로 같이 있으면 막아요", () => {
  for (const name of ['합계', '총액', '총금액', '소계', '계산서금액', '결제금액', '입금액']) {
    assert.deepEqual(took(`7711201 입고가 1,190,000 ${name} 1,309,000`), [{}, [[1, sumOver('1,309,000')]]], name);
    assert.deepEqual(took(`7711201 입고가 1,190,000 ${name} 1,190,000`), [{ 7711201: 1190000 }, []], `같은 금액: ${name}`);
  }
});

test("원가 붙여넣기: 번호 없는 '대당 -3만 · 115만에 드릴게요 · 3만원 공제 후 입금해주세요'도 위 입고가가 맞는지 보라고 말해요", () => {
  const below = said => costPlan(`S26 울트라 7711201 입고가 119만\nS26 플러스 7711202 입고가 95만\n${said}`);
  const MENDS = '할인 · 정정 이야기예요. 위 입고가가 맞는지 봐 주세요';
  for (const said of ['대당 -3만', '대당 -30000', '대당 3만DC', '3만씩 빠집니다', '3만원씩 빠졌어요', '115만에 드릴게요', '115만으로 할게요', '115만으로 바뀌었습니다', '아니요 115만입니다', 'S26 울트라 -3만', '울트라는 115만입니다', '전모델 -3만원', '전기종 3만원 다운', '3만 하락', '2만원 상승했습니다', '2만 오릅니다', '최종 115만', '실제 115만', '실입금 115만', '3만원 공제 후 입금해주세요', '할인 30000', '가개통 -5만', '기기 하자 5만 할인', '충전기 없음 -2만', '(박스훼손 -5만)', '=> 115만', '120만→115만', '115로 정정', '3만원 환급해드려요', '단가 115만으로 변경', '단가 -3만 적용해주세요', '단가 3만원씩 내렸습니다']) {
    const got = below(said);
    assert.deepEqual([got.text, got.bad], ['7711201\t1190000\n7711202\t950000\n', [{ line: 3, why: MENDS }]], said);
  }
  for (const said of ['카드 결제 시 3% 추가', '카드 결제시 3만원 추가', '출고가 155만으로 변경', '총 350만원 입금 부탁드려요', '유심 2만원 추가', '손님 할인 5만', '내일부터 3만원 인상', '버즈 5만 할인', '버즈3 프로 2만 할인', '워치 같이 10만원 할인', '장려금 3만원 다음달 지급', '택배비 3만원 이상 무료', '3대 추가요', '256으로 변경']) assert.deepEqual(below(said).bad.map(b => b.why), ['번호가 없어요'], said);
  // 번호를 다시 적고 깎는다고 한 줄은 그 폰의 이야기예요
  for (const said of ['7711201 3만 할인', '7711201 -3만', '7711201 3만원 빼주세요', '7711201 네고 5만']) assert.deepEqual(took(`S26 울트라 7711201 입고가 119만\nS26 플러스 7711202 입고가 95만\n${said}`)[0], { 7711202: 950000 }, said);
  for (const said of ['7711201 유심비 2만 할인', '7711201 손님 할인 5만', '7711201 출고가 155만', '7711201 개봉']) assert.deepEqual(took(`S26 울트라 7711201 입고가 119만\n${said}`)[0], { 7711201: 1190000 }, said);
  // 버즈가 붙인 글에 있으면 그 이야기예요
  assert.deepEqual(costPlan('버즈3 프로 7711201 입고가 19만\n버즈 5만 할인').bad, [{ line: 2, why: MENDS }]);
  // 합계가 더한 것보다 조금 적으면 할인이 있었는지 몰라요
  const less = won => `합계(${won}원)가 입고가를 더한 것과 달라요. 위 입고가가 맞는지 봐 주세요`;
  for (const said of ['208만원 입금 부탁드려요', '총 208만원입니다', '합계 2,080,000', '208만에 드릴게요', '208만만 보내주세요', '두 대 합쳐 208만']) assert.deepEqual(below(said).bad, [{ line: 3, why: less('2,080,000') }], said);
  for (const said of ['총 214만원 입금 부탁드려요', '합계 1,200,000원', '총 350만원입니다', '공급가액 1,945,455']) assert.deepEqual(below(said).bad.map(b => /더한 것과/.test(b.why)), [false], said);
  const table = rows => costPlan(`모델명\t일련번호\t수량\t단가\t금액\nS26 울트라\t7711201\t1\t1200000\t1200000\nS26 플러스\t7711202\t1\t950000\t950000\n${rows}`).bad.map(b => b.why);
  for (const row of ['할인\t\t\t\t-50,000', '할인\t\t1\t-50,000\t-50,000', '공제\t\t\t\t-50,000', '프로모션\t\t\t\t-50,000', '매입할인\t\t\t-50,000\t-50,000', '\t\t\t\t-50,000', '할인금액\t\t\t\t50,000\t12월 행사']) assert.deepEqual(table(row), [MENDS], row);
  assert.deepEqual(table('합계\t\t2\t\t2,100,000'), [less('2,100,000')]);
  for (const row of ['합계\t\t2\t\t2,150,000', 'S26 엣지\t\t1\t\t900,000', '버즈3 프로\t\t1\t\t190,000']) assert.deepEqual(table(row).filter(why => /봐 주세요/.test(why)), [], row);
});

test("원가 붙여넣기: 카드로 낼 때만 10%를 더하는 것은 이 입고가의 부가세가 아니에요. '세금 따로 · 십프로 별도 · 계산서 발행 10%'는 부가세 별도예요", () => {
  const talk = said => took(`S26 울트라 7711201 입고가 119만\n\n${said}`)[0], note = said => took(`일련번호\t입고가\t비고\n7711201\t1190000\t${said}`)[0], IN = { 7711201: 1190000 };
  for (const said of ['카드 결제 시 10% 추가', '현금가입니다. 카드결제는 10% 별도', '카드결제시 10% 별도입니다', '카드는 10% 추가돼요', '카드로 하시면 +10%', '거래명세서 1부 별도 첨부', '계산서 1부 별도 보냈어요', '2부 별도 출력']) assert.deepEqual([talk(said), note(said)], [IN, IN], said);
  for (const said of ['10% 별도', '계산서 발행 시 10% 추가', '부별', '부별도', '부가세별도, 카드 10% 추가', '세금 따로', '부가세 따로예요', '십프로 별도', '10퍼센트 별도', 'TAX 별도', '계산서 끊으면 10%', '계산서 발행 10%', '공급가액임', '공급가액입니다']) assert.deepEqual([talk(said), note(said)], [{}, {}], said);
  // '공급가'는 부가세가 든 도매가일 때도 있어서 막지 않고 말해요
  assert.deepEqual([noteOf('공급가임'), costPlan('S26 울트라 7711201 입고가 119만\n공급가입니다').bad], [[1200000, LOOK('공급가임')], [{ line: 2, why: '할인 · 정정 이야기예요. 위 입고가가 맞는지 봐 주세요' }]]);
  const col = (head, cell) => took(`일련번호\t입고가\t${head}\n7711201\t1190000\t${cell}`)[0];
  for (const [head, cell] of [['부가세유무', '무'], ['부가세', '없음'], ['부가세', '10%'], ['VAT', '무'], ['계산서', '별도'], ['세금계산서', '별도'], ['계산서', '10%']]) assert.deepEqual(col(head, cell), {}, `${head}: ${cell}`);
  for (const [head, cell] of [['부가세유무', '유'], ['부가세', '포함'], ['계산서', '발행'], ['계산서', '별도 발행'], ['세금계산서', 'O'], ['계산서', '무'], ['세금계산서', '없음'], ['', '10%'], ['할인율', '10%'], ['부가세포함', '10%'], ['VAT 포함', '10%'], ['부가세여부', '10%'], ['세율', '10%']]) assert.deepEqual(col(head, cell), IN, `${head}: ${cell}`);
});

test('원가 붙여넣기: 머리줄 아랫줄의 입고가 칸에 말 한마디만 있으면 갈라진 머리줄이 아니에요', () => {
  const sheet = (head, under) => took(`${head}\n${under}\nS26 울트라\t7711201\t1190000`)[0];
  for (const word of ['부포', '포함', '현금가', '현금 기준', '대당', '(필수)', '사무실만', 'WON', '미정', '확인중']) assert.deepEqual(sheet('모델명\t일련번호\t입고가', `\t\t${word}`), { 7711201: 1190000 }, word);
  for (const word of ['별도', '미포함', '출고', '판매가']) assert.deepEqual(sheet('모델명\t일련번호\t입고가', `\t\t${word}`), {}, word);
  const TWO_HEADS = '머리줄이 두 줄이라 어느 칸이 입고가인지 몰라요. 입고가 칸 하나만 남기고 붙여 주세요';
  assert.deepEqual(took('모델명\t일련번호\t단가\t\n\t\t출고\t입고\nS26 울트라\t7711201\t1550000\t1190000'), [{}, [[3, TWO_HEADS]]]);
  assert.deepEqual(took('모델명\t일련번호\t단가\t\n\t\t할인전\t할인후\nS26 울트라\t7711201\t1190000\t1140000'), [{}, [[3, TWO_HEADS]]]);
  // 갈라진 이름이 있어도 숫자가 든 줄은 폰의 줄이에요
  assert.deepEqual(took('모델명\t일련번호\t입고가\nS26 울트라\t\t미정\nS26 플러스\t7711202\t950000')[0], { 7711202: 950000 });
});

test('원가 붙여넣기: 같은 번호의 다른 줄에만 할인이나 VAT별도를 적었어도 그 번호의 금액은 넣지 않아요', () => {
  for (const [note, why] of [['5만 할인', off('5만 할인')], ['VAT별도', LESS]]) for (const flip of [false, true]) {
    const rows = [['7711201', '1200000', ''], ['7711201', '1200000', note]], [a, b] = flip ? rows.reverse() : rows;
    const [won, bad] = took(`일련번호\t입고가\t비고\n${a.join('\t')}\n${b.join('\t')}\n7711202\t950000\t`);
    assert.deepEqual([won, bad], [{ 7711202: 950000 }, [[2, why], [3, why]]], `${note} ${flip}`);
  }
  // 카톡에 같은 폰을 두 번 적은 글도요. 어느 쪽에 적어도 같아요
  for (const [more, why] of [['VAT별도', /부가세 별도/], ['5만 할인', /금액이 바뀐다는|입고가를 바꾼다는/], ['네고 -5만', /\(네고 -5만\)/], ['합계 1,320,000', /합계\(1,320,000원\)/]]) {
    const [a, b] = ['S26 울트라 GPTEST0001 입고가 120만', `S26 울트라 GPTEST0001 입고가 120만 ${more}`];
    for (const text of [`${a}\n${b}`, `${b}\n${a}`, `${a}\n\n${b}`]) {
      const [got, bad] = took(text);
      assert.deepEqual([got, bad.length, bad.every(([, t]) => why.test(t))], [{}, 2, true], text);
    }
  }
  // 다른 표의 같은 번호도요
  assert.deepEqual(took('일련번호\t입고가\n7711201\t1200000\n\n일련번호\t입고가(VAT별도)\n7711201\t1200000')[0], {});
});

/** 그 폰(GPTEST0001)의 입고가를 [원가 대기]가 어떻게 했는지: 막음 · 말함(넣고 노란 글) · 말없이. 번호 없는 줄이면 [입고하기]도 말해야 말한 것이에요. */
const how = (text, won, below = false) => {
  const { look, bad } = costPlan(text), put = took(text)[0].GPTEST0001;
  if (put === undefined) return '막음';
  return put !== won ? `틀림 ${put}` : (look || bad.some(b => /봐 주세요/.test(b.why))) && (!below || costsSaid(text).told.length) ? '말함' : '말없이';
};
const PLACE = {
  비고: (said, won) => `일련번호\t입고가\t비고\nGPTEST0001\t${won}\t${said}\nGPTEST0002\t950000\t`,
  '카톡 한 줄': (said, won) => `S26 울트라 256 블랙 GPTEST0001 입고가 ${won / 10000}만 ${said}\nS26 플러스 256 실버 GPTEST0002 입고가 95만`,
  아랫줄: (said, won) => `S26 울트라 256 블랙 GPTEST0001 입고가 ${won / 10000}만\nS26 플러스 256 실버 GPTEST0002 입고가 95만\n${said}`,
};
/** 그 자리(place)에 적은 글들(|로 나눠요) 가운데 바라는 답(want: 말없이 아님 · 들어감 · 막음 · 말없이 · 말함)이 아닌 것들. */
const WANT = { '말없이 아님': /^(?:막음|말함)$/, 들어감: /^말/, 막음: /^막음$/, 말없이: /^말없이$/, 말함: /^말함$/ };
const wrong = (place, want, list, won = 1200000) => list.split('|').map(said => [said, how(PLACE[place](said, won), won, place === '아랫줄')]).filter(([, got]) => !WANT[want].test(got)).map(x => x.join(' → '));

test("원가 붙여넣기: '할인:5만 · 반품건,115만으로 정정 · 박스훼손.5만 할인'처럼 쌍점 · 쉼표 · 마침표에 붙여 적은 금액도 봐요", () => {
  assert.deepEqual(wrong('비고', '말없이 아님', '정정:115만|정정:1,150,000|할인:5만|할인:50,000|변경:115만|단가변경:115만|최종:115만|DC:5만|네고:5만|차감:5만|인하:5만|최종가:1,150,000|할인가:1,150,000|금액정정:1,150,000|메모:5만 할인|비고:115만으로 정정|할인：5만|단가:115만|정산가:115만|공제:50,000|조정:115만|특가:115만|실제:115만|확정:115만|금액:115만'), []);
  assert.deepEqual(wrong('비고', '막음', '할인:5만|정정:115만|최종:115만|할인가:1,150,000|반품건,115만으로 정정|박스훼손,5만 할인|개봉,1,150,000으로 정정|개봉,1150000으로 정정|박스훼손.5만 할인|개봉.115만으로 정정|1/5입고,115만으로 정정|죄송합니다,115만으로 정정이요'), []);
  assert.deepEqual(wrong('카톡 한 줄', '막음', '할인:5만|정정:115만|정정:1,150,000|최종:115만|DC:5만|네고:5만|조정:115만|최종가:1,150,000|정산가:115만|공제:50,000|반품건,115만으로 정정|박스훼손.5만 할인'), []);
  assert.deepEqual(wrong('카톡 한 줄', '말없이 아님', '실제:115만|확정:115만|금액:115만'), []);
  // 괄호에 넣은 말도 그 금액의 것이에요
  for (const place of ['비고', '카톡 한 줄']) assert.deepEqual(wrong(place, '막음', '5만(할인)|5만원 (차감)|115만(정정)|1,150,000(최종)|기존 120만 5만(할인)'), [], place);
  assert.deepEqual(wrong('비고', '말없이', '120만(할인)|120만 (정정)|출고가 155만(할인)|공시 50만(변경)'), []);
  assert.deepEqual(wrong('아랫줄', '말함', '할인:3만|할인:30,000원|추가할인:3만원|정정:115만|정정:1,150,000원|단가정정:115만|변경:115만|네고:3만|DC:3만|차감:30,000|대당할인:3만|할인금액:30,000|☆할인:3만|대당:-3만|울트라:-3만원|단가오류,115만입니다|네.115만에 드릴게요'), []);
  // 시각 · 날짜 · 이름을 아는 다른 돈은 그대로예요
  assert.deepEqual(wrong('비고', '말없이', '12:00 도착|14:30 방문|입고 09:15|오전 10:30 퀵|출고가:155만|공시:50만|요금제:8만5천|판매가:130만|연락처:010-1234-5678|색상:블랙|용량:256|배터리:87|12:30|도착 18:00:00|12/23,12/24 입고'), []);
});

test("원가 붙여넣기: 번호 없는 줄에 '내일 입금 · 발송 예정 · 고객님'이 같이 있어도 지금 깎거나 고친 금액이면 말해요. 깎는 것 자체가 나중이면 아니에요", () => {
  assert.deepEqual(wrong('아랫줄', '말함', '115만으로 정정했습니다 내일 입금 부탁드려요|115만원으로 정정합니다. 내일까지 입금 부탁드립니다|대당 5만원 할인했습니다 내일 입금해 주세요|5만원 할인해 드렸습니다. 내일 출고 예정입니다|대당 3만원 할인, 내일 발송 예정이에요|대당 3만원 할인해서 내일 입금 부탁드립니다|3만원 할인된 금액으로 내일 계산서 발행 예정입니다|정정 115만 (내일 계산서 재발행)|정정 1,150,000원 계산서 재발행 예정|울트라 115만으로 정정 / 다음주 정산|대당 3만원 할인 (다음주 정산)|대당 3만원 차감하고 익월 정산|할인 5만 적용해서 월요일 입금 예정|고객님 대당 3만원 할인해 드렸습니다|고객님, 울트라 115만으로 정정합니다|손님이 많아서 대당 3만원 할인|대당 3만원 할인 들어갑니다 내일 뵐게요|울트라 115만입니다 내일 발송할게요|울트라 115만원으로 변경됐어요. 내일 도착 예정|단가 115만으로 정정 부탁드려요 내일 입금할게요'), []);
  assert.deepEqual(wrong('아랫줄', '말없이', '내일부터 5만 인하 예정|다음 주부터 대당 5만원 인하|다음달 5만 할인 예정|12월 28일부터 5만원 인하|고객 할인 5만원 가능|내일 단가 5만 인하 예정|1/1부터 5만원 인상|손님 할인 5만|내일부터 3만원 인상'), []);
});

test('원가 붙여넣기: 옛 금액과 새 금액을 같이 적은 비고는 뒤에 온 할인가 · 최종 · 정정이 새 금액이에요. 입고가 칸이 옛 금액이면 막고, 새 금액이면 넣어요', () => {
  const both = '단가 120만 최종 115만|단가 120만 할인 115만|단가 120만 정정 115만|단가 1,200,000 최종 1,150,000|단가 120만 할인가 115만|단가 120만 네고 115만|단가 120만 변경 115만|120만 할인 115만|120만 할인가 115만|120만 정정 115만|120만 변경 115만|120만 최종 115만|120만에서 할인 115만|120만에서 인하 115만|120만에서 정정 115만|120만에서 네고 115만|1,200,000 할인가 1,150,000|1,200,000 최종 1,150,000|115만(120만에서 정정)|115만(120만에서 할인)';
  // 옛 금액 스물다섯: 말없이 들어가면 안 돼요
  assert.deepEqual(wrong('비고', '말없이 아님', `${both}|5만 할인된 금액 115만|5만 할인된 가격 1,150,000|5만 할인 적용가 115만|할인 5만 적용가 115만|이미 5만 할인 115만`), []);
  assert.deepEqual(wrong('비고', '막음', '단가 120만 최종 115만|120만 할인가 115만|120만에서 할인 115만|단가 120만 정정 115만|120만으로 정정했다가 115만으로 정정'), []);
  assert.deepEqual(wrong('카톡 한 줄', '말없이 아님', both), []);
  // 새 금액 스물여덟
  assert.deepEqual(wrong('비고', '들어감', `${both}|5만 할인된 금액 115만|5만 할인 적용가 115만|120만 할인 후 115만|1,200,000 할인 후 1,150,000|청구 120만 할인 후 115만|단가 120만 할인 5만 최종 115만|115만(-5만)|정가 120만 할인가 115만`, 1150000), []);
  assert.deepEqual(wrong('비고', '말없이', '120만 할인가 115만|단가 120만 최종 115만|120만에서 할인 115만|120만 할인 후 115만|단가 120만 할인 5만 최종 115만|정가 120만 할인가 115만', 1150000), []);
  // 새 금액이 더 있고 까닭을 모르면 말해요
  assert.deepEqual(wrong('비고', '말없이 아님', '최종 120만, 특가 115만|120만으로 정정, 115만|이미 120만으로 정정 / 특가 115만'), []);
});

test("원가 붙여넣기: '명절 전 5만 할인 · 이전 5만 할인'의 '전 · 이전 · 기존'은 깎은 금액을 옛 금액으로 만들지 않아요", () => {
  const list = '명절 전 5만 할인|연휴 전 115만으로 정정|마감 전 5만 할인|3일 전 115만으로 정정|이틀 전 115만으로 정정|입고 전 115만으로 정정|출고 전 5만 차감|발송 전 115만으로 변경|입금 전 5만 할인 확정|이전 5만 할인|기존 5만 할인|이전가 5만 인하|정가 5만 할인|명세서 5만 할인|명세서 115만으로 정정|전 120만 후 115만';
  assert.deepEqual(wrong('비고', '막음', list), []);
  assert.deepEqual(wrong('카톡 한 줄', '막음', list), []);
  // 거래처가 우리를 '고객님'이라고 부르기도 해요. 손님 할인인지 몰라서 말해요
  assert.deepEqual(wrong('비고', '말함', '고객님 5만원 할인해 드렸습니다|고객님 5만 차감|고객님 50,000 할인|고객님 할인 5만원 적용했습니다|고객님 할인:50,000'), []);
  assert.deepEqual(wrong('카톡 한 줄', '말없이 아님', '고객님 5만원 할인해 드렸습니다|고객님 5만 차감'), []);
  assert.deepEqual(wrong('아랫줄', '말함', '고객님 5만원 할인해 드렸습니다|고객님 3만원씩 차감했습니다|고객님 할인 5만원 적용했습니다'), []);
  for (const place of ['비고', '카톡 한 줄', '아랫줄']) assert.deepEqual(wrong(place, '말없이', '고객 할인 5만|고객에게 5만 할인|손님 할인 5만'), [], place);
  // 옛 금액이라는 말은 그대로예요
  assert.deepEqual(wrong('비고', '말없이', '115만으로 정정(기존 120만)|변경 115만 (전 120만)|정정 115만, 전 120만|최종 115만 (정가 120만)|전 125만', 1150000).filter(x => !x.startsWith('전 125만')), []);
  assert.deepEqual(wrong('비고', '말없이', '전 125만|이전 125만|기존 125만|할인 전 125만'), []);
});

test("원가 붙여넣기: '개통 후 반품 · 취소 · 철회 · 불량'은 손님 할인이 아니라 거래처가 깎아 준 까닭이에요", () => {
  const ten = '개통 후 반품 5만 할인|개통 후 취소 5만 할인|개통후 반납 -5만|개통 후 철회 115만으로 정정|개통 시 불량 5만 할인|개통후취소폰 -10만|개통 후 14일 내 반품 5만 할인|개통후반품 5만 할인|개통 후 반품건 5만 할인|개통 후 불량 5만 할인';
  assert.deepEqual(wrong('비고', '막음', ten), []);
  assert.deepEqual(wrong('카톡 한 줄', '막음', ten), []);
  assert.deepEqual(wrong('아랫줄', '말함', ten), []);
  for (const place of ['비고', '카톡 한 줄']) assert.deepEqual(wrong(place, '말없이', '개통 후 5만 할인|개통 시 5만 할인|개통하면 5만 할인|개통 후 5만 지원|개통 시 3만 추가 할인|고객에게 5만 할인|매장 할인 5만|개통할 때 5만 할인'), [], place);
});

test("원가 붙여넣기: '120만 x 2대 · 120만x2'의 영문 x는 곱하기예요. 두 대 값이 든 칸은 말없이 넣지 않아요", () => {
  const list = '120만 x 2대|120만x2|120만X2대|120만 X 2|(120만x2)|(120만 x 2대)|1,200,000x2|1,200,000 x 2대|2대 x 120만|120만×2|120만*2';
  for (const place of ['비고', '카톡 한 줄']) assert.deepEqual(wrong(place, '말없이 아님', list, 2400000), [], place);
  assert.deepEqual(wrong('비고', '말없이', list), [], '한 대 값');
  assert.deepEqual(wrong('비고', '막음', '정정 115만 (120만 X)|115만 정정, 120만 X'), [], '틀렸다는 X');
});

test("원가 붙여넣기: 비고의 '미개통시 5만 차감 · 2대 이상 5만 할인'은 조건이라, 비우지 않고 넣은 뒤 말해요", () => {
  assert.deepEqual(wrong('비고', '말함', '미개통시 5만 차감|미개통 시 5만 차감|1/5까지 미개통시 3만 차감|기한내 미개통시 5만 차감|12월 미개통시 3만 차감|미개통 반품시 3만 차감|가개통시 5만 차감|가개통 적발시 10만 차감|유심 미사용시 3만 차감|요금제 하향시 5만 차감|요금제 변경시 5만 차감|요금제 유지 못하면 5만 차감|약정 위반시 5만 차감|반품시 5만 차감|개봉시 5만 차감|파손시 10만 차감|박스 훼손시 3만 차감|분실시 10만 차감|미회수시 10만 차감|신규시 5만 할인|부가 미가입시 2만 차감|부가서비스 해지시 3만 차감|6개월 이내 해지시 10만 차감|선입금시 1만 할인|현금 결제시 3만 할인|2대 이상 5만 할인|10대 이상 구매시 2만 할인'), []);
  assert.deepEqual(wrong('비고', '막음', '다시 115만으로 정정|즉시 5만 할인|임시 5만 할인|일시 5만 할인|동시 5만 할인|박스 훼손 3만 차감|개봉 5만 할인|반품폰 5만 차감|가개통 5만 차감|미개통 5만 할인'), []);
});

test("원가 붙여넣기: 괄호를 띄어 적은 '총 366만3천원 (3대) · 대당 3만원 할인 (구두)'는 단위 줄이 아니에요", () => {
  const talk = said => took(`7711201 입고가 119만\n7711202 입고가 119만\n7711203 입고가 95만\n${said}`);
  for (const said of ['총 366만3천원 (3대)', '합계 366만3천원 [3대]', '총 366만 3천원 (3대)']) assert.deepEqual(talk(said)[0], {}, said);
  assert.deepEqual(wrong('아랫줄', '말함', '대당 3만원 할인 (구두)|할인 (3만원)|정정 (115만원)|대당 5만원 추가 할인 (전 모델)|(3만원 할인)|115만원으로 정정 (구두)'), []);
  // 단위만 적은 줄은 지금처럼 단위예요
  for (const unit of ['(단위: 만원)', '[만원]', '단위 : 만원 (VAT 포함)']) assert.deepEqual(took(`${unit}\n일련번호\t입고가\n7711201\t119`)[0], { 7711201: 1190000 }, unit);
});

test("원가 붙여넣기: '366만 3천원'처럼 띄어 적거나 '토탈 · 도합'이라고 적은 합계도 딱 10% 많으면 막아요", () => {
  const nos = ['7711201', '7711202', '7711203'], won = [1190000, 1190000, 950000], all = Object.fromEntries(nos.map((n, i) => [n, won[i]]));
  const talk = said => took(`${nos.map((n, i) => `${n} 입고가 ${won[i] / 10000}만`).join('\n')}\n${said}`)[0];
  for (const said of ['총 366만 3천원 입금해 주세요', '3대 합계 366만 3천원', '3대 366만 3천원 입금 부탁드립니다', '366만 3천원 보내주세요']) assert.deepEqual(talk(said), {}, said);
  for (const said of ['총 333만원 입금해 주세요', '3대 합계 333만', '총 3대입니다']) assert.deepEqual(talk(said), all, said);
  const sheet = row => took(`모델명\t일련번호\t입고가\n${nos.map((n, i) => `S26 울트라\t${n}\t${won[i]}`).join('\n')}\n${row}`)[0];
  for (const name of ['토탈', '도합', '합', '모두', '보내실 금액', '3대', '3대 합', '합계', '총']) for (const row of [`${name}\t\t3663000`, `\t${name}\t3,663,000`, `\t${name} 3,663,000원\t`]) assert.deepEqual(sheet(row), {}, row);
  // 그 말뿐인 칸만이에요: 번호를 아직 안 적은 폰의 줄일 수 있어요
  for (const row of ['토탈\t\t3330000', '3대\t\t3330000', '갤럭시 북5 합격품\t\t3663000', '갤럭시 북5\t모두 정상\t3663000', '갤럭시 북5 3대\t\t3663000', '갤럭시 북5\t합격\t3663000', '폴드8 총무님 확인\t\t950000']) assert.deepEqual(sheet(row), all, row);
});

test("원가 붙여넣기: '할인 50000, 박스훼손 · 만원 할인 · 할인 5000'도 깎은 금액이에요. '116만원으로 부탁드려요'도 새 금액이에요", () => {
  const list = '할인 50000, 박스훼손|할인 50000.|할인 50000,|추가할인 30000, 12/23 정산|박스훼손 할인 50000, 확인|50000할인|만원 할인|십만원 할인|이십만원 할인|오천원 할인|할인 5000|5000 할인|5000원 할인';
  assert.deepEqual(wrong('비고', '막음', list), []);
  assert.deepEqual(wrong('카톡 한 줄', '막음', list), []);
  assert.deepEqual(wrong('아랫줄', '말함', `${list}|할인 50000, 확인요|만원씩 할인|116만원으로 부탁드려요|116만원입니다 감사합니다|116만원에 부탁드립니다|울트라 116만원이에요 확인 부탁드려요`), []);
  assert.deepEqual(wrong('비고', '말없이', '비번 5000|할인 1234|유심 5000원|12/23 할인|만원권 상품권|오천원권 상품권'), []);
});

test("원가 붙여넣기: '2EA 합계 · 합계(2대) · 2대분입니다'도 여러 대의 값이에요. '2대 가격 동일'은 한 대 값이에요", () => {
  const sums = '2대 합계|2대합계|2대 합|2대 합친 금액|2대 합쳐서|두 대 합쳐|2대 도합|2대 총합|2대 총금액|두대 값입니다|2대값|2대분입니다|2대분임|2대분이에요|2대분 금액|2EA 합계|2EA 금액|2개 합계|2개 값|2개분|합계(2대)|합계 (2EA)|총액 2대|2대 합계 금액';
  assert.deepEqual(wrong('비고', '막음', sums, 2400000), []);
  assert.deepEqual(wrong('비고', '들어감', '2대 가격 동일|3대 금액 동일|5대 가격 같음|2대 금액 같음|두대 가격 동일|2대 가격 맞음|2대 값 확인|3대 금액 확인|2대분 중 1대|2대 분 배송|총 2대|2대 입고|2대 분실|합격 2대|12개월 할부'), []);
  // 유심 · 케이스의 값은 폰 값이 아니에요
  for (const place of ['비고', '카톡 한 줄']) assert.deepEqual(wrong(place, '말없이', '유심 2개 가격 포함|필름 2개 값 별도|케이스 2개 금액 제외|유심 2개분|충전기 2EA 가격 포함'), [], place);
  // 대수를 센 말인지 더한 값인지 몰라요
  for (const place of ['비고', '카톡 한 줄']) for (const won of [1200000, 2400000]) assert.deepEqual(wrong(place, '말함', '합계 2대|합계 3대|2대 합계 확인|2대 합계 맞음|3대 합계 금액 확인', won), [], place);
  assert.deepEqual(noteOf('합계 3대')[1], ['수량이 2 이상인 줄이 1개 있어요. 넣은 입고가가 한 대 값인지 봐 주세요']);
});

test("원가 붙여넣기: '할인받은 금액 · 할인 후 금액 · 깎은 금액'도 이미 깎은 금액이에요. '5만 할인함'은 넣고 말해요", () => {
  assert.deepEqual(wrong('비고', '말없이', '5만 할인받은 금액|5만 할인 받은 금액|5만 할인받은 가격|5만 할인후 금액|5만 할인 후 금액|5만 할인 후 가격|5만 할인 포함 금액|5만 할인 들어간 가격|5만 깎은 금액|5만 깎은 가격|5만 차감 후 금액|5만 할인된 금액|이미 5만 할인'), []);
  assert.deepEqual(wrong('비고', '말함', '5만 할인함|5만 할인했음|5만 차감함|5만 네고함|5만 할인가|5만 뺀 금액|5만 할인 금액'), []);
  assert.deepEqual(wrong('비고', '말없이 아님', '5만 할인|5만 할인 요망|5만 할인해 주세요|5만 할인 부탁|할인금액 5만|할인 금액 50,000|할인가 115만|할인가격 115만|5만 할인받기로 함|5만 할인하기로 함|5만 할인 전|5만 할인 전 금액|5만 할인 미포함|5만 할인 미적용|5만 할인 안 된 금액|할인된 금액 115만|할인 후 금액 115만|할인받은 금액 115만|네고 후 가격 115만|차감 후 금액 115만'), []);
});

test("원가 붙여넣기: 금액 없이 '할인 전 금액 · 할인 미적용'이라고만 적어도 말해요. 번호 없는 줄의 '조정 · 5만↓ · 120만 오타'도요", () => {
  assert.deepEqual(wrong('비고', '말함', '할인 전 금액|할인전 가격|할인 적용 전 금액|12/23 할인 전 단가|할인 미적용|할인 미반영'), []);
  assert.deepEqual(wrong('비고', '말없이', '할인 없음|할인 불가|개통 전|입고 전 확인|고객 할인 전 금액|출고가 할인 전 금액|요금할인 미적용|선약 할인 미적용|결합할인 미반영|복지할인 미적용|카드 할인 미적용'), []);
  assert.deepEqual(wrong('아랫줄', '말함', '할인 전 금액입니다|위 단가는 할인 전 가격이에요|5만 조정|조정가 1,150,000원|단가 재조정 115만|바뀐 단가 115만|울트라 5만↓|120만 아님|120만 오타'), []);
  assert.deepEqual(costsSaid(PLACE.아랫줄('120만 오타', 1200000)).told.map(t => t.only), [null], '넣은 입고가와 같은 금액이어도 틀렸다는 말이에요');
  // 끝이 00인 번호의 줄은 그 폰의 이야기예요. 금액뿐인 줄(1150000 빼주세요)만 위 입고가 이야기예요
  for (const [said, why] of [['7711200 155만 119만 할인', /^입고가인지 출고가인지/], ['1234500 155만 119만 할인', /^입고가인지 출고가인지/], ['본사 1150000 빼주세요', /^할인 · 정정 이야기/]]) assert.match(took(`7711201 입고가 120만\n${said}`)[1][0][1], why, said);
  assert.deepEqual(wrong('아랫줄', '말없이', '일정 조정 부탁드려요|고객 할인 전 금액이에요|입고 전 확인 부탁드려요'), []);
});

test("원가 붙여넣기: 머리줄 아랫줄의 한 마디가 '공급가액 · 할인전 · 기존가'면 갈라진 머리줄이고, 붙여 적은 셈 '125만-5만'은 셈이에요", () => {
  const sheet = word => took(`모델명\t일련번호\t입고가\t비고\n\t\t${word}\t\nS26 울트라\t7711201\t1200000\t`)[0];
  for (const word of ['공급가액', '할인전', '할인 전', '변경전', '정정전', '이전', '이전가', '기존', '기존가', '정상가', '세전']) assert.deepEqual(sheet(word), {}, word);
  for (const word of ['현금가', '대당', '최종', '할인가', '부포']) assert.deepEqual(sheet(word), { 7711201: 1200000 }, word);
  assert.deepEqual(wrong('비고', '들어감', '125만-5만|125만 - 5만|125만 (-5만)|125만-5만=120만|125만원-5만원'), []);
  assert.deepEqual(wrong('비고', '말없이', '12/23-24|010-1234-5678|S26-256|125만-5만'), []);
});

test("원가 붙여넣기: 총수량을 줄마다 적은 표(같은 모델 세 줄이 모두 3)는 넣고 한 대 값인지 보라고 해요", () => {
  const NOS = ['7711201', '7711202', '7711203', '7711204'], sheet = (head, rows) => costPlan(`모델명\t일련번호\t입고가\t${head}\n${rows.map(([model, won, n], i) => `${model}\t${NOS[i]}\t${won}\t${n}`).join('\n')}`);
  const same = (n, won = 1190000, model = 'S26 울트라') => Array.from({ length: n }, () => [model, won, n]);
  for (const head of ['총수량', '수량', '판매수량', 'EA']) {
    const got = sheet(head, same(3));
    assert.deepEqual([got.text.trim().split('\n').length, got.bad, looksText(got.look)], [3, [], ['수량이 2 이상인 줄이 3개 있어요. 넣은 입고가가 한 대 값인지 봐 주세요']], head);
  }
  assert.equal(sheet('총수량', [...same(2), ...same(2, 950000, 'S26 플러스')]).text.trim().split('\n').length, 4);
  // 줄의 수가 그 대수와 다르면 한 줄이 여러 대일 수 있어요
  for (const rows of [[['S26 울트라', 2380000, 2], ['S26 플러스', 1900000, 2]], same(2).slice(1), same(3).slice(1), [...same(2), ['S26 플러스', 1900000, 2]].slice(1)]) assert.equal(sheet('수량', rows).text.trim(), '', JSON.stringify(rows));
});

test("원가 붙여넣기: '5만 차감 후 금액 입금 부탁드립니다 · 5만 할인 포함되지 않음'은 이미 깎은 금액이라는 말이 아니에요", () => {
  const ask = '5만 차감 후 금액 입금 부탁드립니다|5만 할인 후 금액으로 입금|5만 차감 후 금액으로 보내주세요|5만원 차감 후 금액으로 결제 부탁드립니다|5만 공제 후 금액 입금|5만 할인된 금액으로 입금해주세요|5만 할인된 금액으로 부탁드려요|5만 할인 포함해서 입금해주세요|5만 할인 포함되지 않은 금액|5만 할인 포함되지 않음|5만 할인 포함하지 않은 금액|5만 할인 포함 아님|5만 할인 포함 여부 확인|5만 할인 받은 금액 아님';
  for (const place of ['비고', '카톡 한 줄']) assert.deepEqual(wrong(place, '말없이 아님', ask), [], place);
  // 이미 깎은 금액이라는 말은 그대로예요
  assert.deepEqual(wrong('비고', '말없이', '5만 할인된 금액|5만 할인 후 금액입니다|5만 할인된 금액으로 드렸습니다|5만 할인 포함가|5만 할인 포함된 금액입니다|이미 5만 할인|5만 할인 포함'), []);
  // 깎은 금액까지 적혀 있으면 입고가 칸은 깎기 전이에요
  const told = '5만 할인 후 금액 115만|5만 할인가 115만|5만 할인 포함가 115만|5만 할인받은 금액 115만|5만 차감 후 금액 115만|5만 깎은 금액 115만|5만 할인 후 115만';
  for (const place of ['비고', '카톡 한 줄']) assert.deepEqual(wrong(place, '막음', told), [], place);
  assert.deepEqual(wrong('비고', '들어감', told, 1150000), []);
});

test("원가 붙여넣기: 비고의 '단가 120만-5만'처럼 붙여 적은 뺄셈도 말해요", () => {
  assert.deepEqual(wrong('비고', '말없이 아님', '단가 120만-5만|단가 1,200,000-50,000|단가:120만-5만|결제금액 120만-5만|단가 1,200,000원-50,000원|단가 120만 -5만|최종 120만-5만|120만-5만'), []);
  assert.deepEqual(wrong('비고', '말없이', '단가 125만-5만|125만-5만|단가 120만|최종 120만'), []);
});

test("원가 붙여넣기: '개통 후 취소시 5만 차감'은 조건이라 넣고 말해요. '개통 후 취소 5만 차감'은 깎은 까닭이라 막아요", () => {
  assert.deepEqual(wrong('비고', '말함', '개통 후 14일 이내 취소시 5만 차감|개통 후 취소시 5만 차감|개통후 14일내 취소시 5만 차감|개통 후 철회시 10만 차감|개통 후 불량시 5만 차감|개통 후 반납시 5만 차감|개통 후 변심 취소시 5만 차감|개통 후 반품시 5만 차감|교환시 3만 차감|하자시 5만 차감'), []);
  assert.deepEqual(wrong('비고', '막음', '개통 후 취소 5만 차감|개통 후 반납 5만 차감|개통 후 교환 3만 차감|개통 후 철회 10만 차감'), []);
});

test("원가 붙여넣기: 입고가를 모두 더한 금액을 달라는 줄은 '할인 · 정정 이야기'가 아니에요", () => {
  const why = said => costPlan(`S26 울트라 256 블랙 GPTEST0001 입고가 120만\nS26 플러스 256 실버 GPTEST0002 입고가 95만\n${said}`).bad.map(b => b.why);
  for (const said of ['215만원 부탁드립니다', '215만원 주시면 됩니다', '215만원 주세요', '215만원 가능하실까요', '내일까지 215만원 부탁드려요']) assert.deepEqual(why(said), ['번호가 없어요'], said);
  assert.doesNotMatch(why('210만원 부탁드립니다')[0], /^번호가 없어요$/);
});

test("원가 붙여넣기: '5만 인상 · 5만 할인 취소'로 오른 금액이 따로 있으면, 셈이 맞아도 옛 금액을 말없이 넣지 않아요", () => {
  const up = '단가 120만(5만 인상)|5만원 인상 최종 120만|5만 인상되어 120만으로 변경|5만 할인 취소, 120만으로 정정|5만 할인 미적용 단가 120만';
  assert.deepEqual(wrong('비고', '막음', up, 1150000), []);
  assert.deepEqual(wrong('비고', '말없이 아님', '5만 인상 120만|120만(5만 인상)|기존 110만 5만 인상 반영|5만 인상 적용(기존 110만)', 1150000), []);
  // 붙여 적은 뺄셈은 그 금액이 맞아요. 이미 올린 금액이면 넣고 말해요
  assert.deepEqual(wrong('비고', '말없이', '단가 120만-5만|단가 1,200,000-50,000', 1150000), []);
  assert.deepEqual(wrong('비고', '들어감', '기존 110만 5만 인상 반영|5만 인상 적용(기존 110만)', 1150000), []);
});

test("원가 붙여넣기: '취소시킨 폰 · 불량 시연폰'의 시는 조건이 아니에요", () => {
  assert.deepEqual(wrong('비고', '막음', '교환시킨 폰이라 5만 차감|취소시킨 폰 5만 차감|불량 시연폰 5만 차감|불량 시리얼 5만 차감'), []);
  assert.deepEqual(wrong('비고', '말함', '취소시 5만 차감|개통취소시에는 5만 차감|교환시 5만 차감'), []);
});

test('원가 붙여넣기: 총수량을 줄마다 적은 표에 소계 · 택배비 · 퀵비를 더한 합계 · 출고일이 있어도 한 대 값은 넣어요', () => {
  const got = (head, rows) => { const { text, bad, look } = costPlan([head, ...rows].join('\n')); return [text.trim().split('\n').filter(Boolean).length, bad.filter(b => b.why.startsWith('수량이')).length, looksText(look || []).some(t => t.startsWith('수량이 2 이상인 줄이'))]; };
  const head = '모델\t일련번호\t수량\t입고가', a = [1, 2].map(i => `가상폰 A\tGPTEST000${i}\t2\t1,150,000`), b = [3, 4].map(i => `가상폰 B\tGPTEST000${i}\t2\t1,250,000`);
  assert.deepEqual(got(head, [...a, '소계\t\t2\t2,300,000', ...b, '소계\t\t2\t2,500,000', '합계\t\t4\t4,800,000']), [4, 0, true]);
  for (const row of ['합계(퀵비 포함)\t\t2\t2,320,000', '택배비\t\t\t5,000', '퀵비\t\t1\t20,000', '케이스\t\t10\t30,000', '전월 미수금\t\t\t500,000', '가상폰 C\t\t1\t950,000']) assert.deepEqual(got(head, [...a, row]), [2, 0, true], row);
  assert.deepEqual(got('출고일\t모델\t일련번호\t수량\t입고가', a.map(x => `261223\t${x}`)), [2, 0, true]);
  assert.deepEqual(got('모델\t일련번호\t수량\t공시지원금\t입고가', [1, 2].map(i => `가상폰 A\tGPTEST000${i}\t2\t500,000\t1,000,000`)), [2, 0, true]);
  // 두 대 값은 그대로 막아요. 첫 칸이 번호라서 '합계'가 번호 칸에 있어도, 수량 칸의 이름이 출고수량이어도 같아요
  const two = ['GPTEST0001\t2\t2,300,000', 'GPTEST0002\t2\t2,300,000'];
  assert.deepEqual(got('일련번호\t수량\t입고가', [...two, '합계\t\t2,300,000']).slice(0, 2), [0, 2]);
  assert.deepEqual(got('일련번호\t출고수량\t입고금액', two).slice(0, 2), [0, 2]);
  assert.deepEqual(got('일련번호\t수량\t소비자가\t입고가', two.map(x => x.replace('\t2\t', '\t2\t1,250,000\t'))).slice(0, 2), [0, 2]);
});

test('원가 붙여넣기: 수량과 금액이 첫 줄에만 있는(칸을 합친) 표의 두 대 값은 한 대 값으로 안 넣어요', () => {
  const count = text => { const { text: put, bad } = costPlan(text); return [put.trim().split('\n').filter(Boolean).length, bad.length > 0]; };
  for (const name of ['입고가', '입고금액', '매입가', '공급금액']) for (const end of ['', '\n합계\t\t\t4\t4,600,000']) {
    const text = `모델\t색상\t일련번호\t수량\t${name}\n가상폰 A\t블랙\tGPTEST0001\t2\t2,300,000\n\t\tGPTEST0002\t\t\n가상폰 A\t실버\tGPTEST0003\t2\t2,300,000\n\t\tGPTEST0004\t\t${end}`;
    assert.deepEqual(count(text), [0, true], text);
  }
  // 두 대 값을 줄마다 적은 표는 다른 폰이 많거나, 합계 줄의 이름이 달라도 막아요
  const two = ['가상폰 A\tGPTEST0001\t2\t2,300,000', '가상폰 A\tGPTEST0002\t2\t2,300,000'], head = '모델\t일련번호\t수량\t입고가';
  const more = Array.from({ length: 12 }, (_, k) => `가상폰 B\tGPTEST01${String(k).padStart(2, '0')}\t1\t1,250,000`);
  assert.deepEqual(count([head, ...two, ...more, '합계\t\t14\t17,300,000'].join('\n')), [12, true]);
  for (const name of ['청구금액', '입금하실 금액', '합', '계']) assert.deepEqual(count([head, ...two, `${name}\t\t\t2,300,000`].join('\n')), [0, true], name);
});

test("원가 붙여넣기: '단가 125만 할인 5만'처럼 셈이 맞는 뺄셈을 말로 적었어도 입고가를 넣어요", () => {
  assert.deepEqual(wrong('비고', '들어감', '단가 125만 할인 5만|단가 125만 네고 5만|단가 125만 5만 차감|단가 125만 DC 5만|단가 125만(5만 할인)', 1200000), []);
  assert.deepEqual(wrong('비고', '막음', '단가 125만(5만 인상)|5만 할인 취소, 125만으로 정정|5만 할인 미적용 단가 125만|단가 125만 5만 할인 취소', 1200000), []);
  // 할인을 거둔 금액이 따로 있으면 말없이 넣지 않아요
  assert.deepEqual(wrong('비고', '말없이 아님', '5만 할인 취소 125만|125만 5만 할인 취소', 1200000), []);
  // 할인이 하나 더 있거나, 고친 금액이거나, 할인을 거두거나 미룬 말이 있으면 첫 할인의 셈이 맞아도 말없이 넣지 않아요
  for (const place of ['비고', '카톡 한 줄']) {
    assert.deepEqual(wrong(place, '말없이 아님', '단가 125만 할인 5만, 추가 3만 할인|단가 125만 5만 할인, 스크래치 3만 차감|단가 125만 할인 5만 하자 3만 차감|125만으로 정정(5만 할인 제외)|최종 125만 5만 할인 제외|120만→125만(5만 할인 제외)', 1200000), [], place);
    assert.deepEqual(wrong(place, '말없이 아님', '단가 125만 할인 5만 취소|단가 125만 할인 5만 미적용|단가 125만 할인 5만 없음|단가 125만 5만 할인 별도|단가 125만 5만 할인 X|단가 125만 할인 5만 오류|단가 125만 할인 5만 예정|단가 125만 할인 5만은 다음달 정산|단가 125만 추가 할인 5만|5만 할인 취소 단가 125만 할인 5만', 1200000), [], place);
  }
});

test("원가 붙여넣기: 단가 앞에 '2대 · 총'이 있거나 뒤에 만 없는 숫자가 더 있으면 셈이 맞아도 말없이 넣지 않아요", () => {
  for (const place of ['비고', '카톡 한 줄']) {
    assert.deepEqual(wrong(place, '말없이 아님', '2대 결제금액 250만 할인 10만|두 대 결제금액 250만 할인 10만|총 결제금액 250만 할인 10만|2대 총 결제금액 250만 할인 10만|합계 결제금액 250만 할인 10만', 2400000), [], place);
    assert.deepEqual(wrong(place, '말없이 아님', '단가 125만 할인 5만 네고 2|단가 125만 할인 5만 / 차감 3|단가 125만 할인 5만 = 117|단가 125만 할인 5만/2', 1200000), [], place);
  }
  assert.deepEqual(wrong('비고', '들어감', '공급단가 125만 할인 5만|단가 1,250,000 할인 50,000|단가 125만 할인 5만원 적용|단가 125만 할인 5만 = 120만', 1200000), []);
});

test('원가 붙여넣기: 총수량을 줄마다 적은 표는 반품 · 선입금을 뺀 합계나 계좌 메모가 있어도 한 대 값을 넣어요', () => {
  const count = rows => { const { text, bad } = costPlan(['모델\t일련번호\t수량\t입고가', '가상폰 A\tGPTEST0001\t2\t1,150,000', '가상폰 A\tGPTEST0002\t2\t1,150,000', ...rows].join('\n')); return [text.trim().split('\n').filter(Boolean).length, bad.filter(b => b.why.startsWith('수량이')).length]; };
  const six = [3, 4, 5, 6, 7, 8].map((n, i) => `가상폰 ${'BCDEFG'[i]}\tGPTEST000${n}\t1\t1,${i}00,000`);
  assert.deepEqual(count([...six, '반품\t\t\t-1,150,000', '합계\t\t\t8,650,000']), [8, 0]);
  assert.deepEqual(count([...six, '선입금\t\t\t-1,000,000', '합계\t\t\t8,800,000']), [8, 0]);
  assert.deepEqual(count(['가상폰 B\tGPTEST0003\t1\t1,150,000', '반품\t\t\t-1,150,000', '청구금액\t\t\t2,300,000']), [3, 0]);
  for (const word of ['계정 해제비', '계산서 발행비']) assert.deepEqual(count([`${word}\t\t\t20,000`]), [2, 0], word);
  // 뺀 돈이 없는데 합계가 한 번씩만 더한 금액이면 그대로 여러 대의 값이에요
  assert.deepEqual(count(['가상폰 B\tGPTEST0003\t1\t1,150,000', '합계\t\t\t2,300,000']), [1, 2]);
  // 번호 칸이 맨 앞이면 표 아래의 메모도 번호 칸에 있어요: 숫자가 있어도 번호가 아니에요
  const memo = row => { const { text, bad } = costPlan(['일련번호\t모델\t수량\t입고가', 'GPTEST0001\t가상폰 A\t2\t1,150,000', 'GPTEST0002\t가상폰 A\t2\t1,150,000', row].join('\n')); return [text.trim().split('\n').filter(Boolean).length, bad.filter(b => b.why.startsWith('수량이')).length]; };
  for (const row of ['입금계좌 국민 123456-04-123456', '총 2대', '12/23 출고분', '택배 1박스', '7일 이내 반품 가능']) assert.deepEqual(memo(row), [2, 0], row);
  assert.deepEqual(memo('GPTEST0003\t\t\t'), [0, 2]);
});

test('원가 붙여넣기: 두 대씩 칸을 합친 표는 아랫줄의 번호에 말이 붙었거나 합계가 딴 줄과 우연히 맞아도 한 대 값으로 안 넣어요', () => {
  const put = rows => { const { text } = costPlan(rows.join('\n')); return Object.fromEntries(text.trim().split('\n').filter(Boolean).map(l => l.split('\t'))); };
  for (const more of ['GPTEST0002 불량', 'GPTEST0002(개봉)', 'GPTEST0002 외 1대', '끝 0002', '뒷자리 0002']) {
    const got = put(['모델\t색상\t일련번호\t수량\t입고가', '가상폰 A\t블랙\tGPTEST0001\t2\t2,300,000', `\t\t${more}\t\t`, '가상폰 A\t실버\tGPTEST0003\t2\t2,300,000', `\t\t${more.replace('0002', '0004')}\t\t`, '합계\t\t\t4\t4,600,000']);
    assert.deepEqual([got.GPTEST0001, got.GPTEST0003], [undefined, undefined], more);
  }
  // 두 대 값을 두 줄에 똑같이 적고 번호 없는 폰이 한 대 있는 표: 합계는 한 번씩 더한 것에 그 폰을 더한 것이 더 잘 맞아요
  const got = put(['모델\t일련번호\t수량\t입고가', '가상폰 A\tGPTEST0001\t2\t2,300,000', '가상폰 A\tGPTEST0002\t2\t2,300,000', ...[3, 4, 5].map(n => `가상폰 B\tGPTEST000${n}\t1\t1,350,000`), '가상폰 A\t\t1\t1,140,000', '합계\t\t\t7,490,000']);
  assert.deepEqual([got.GPTEST0001, got.GPTEST0002, got.GPTEST0003], [undefined, undefined, '1350000']);
  // 할인 뒤의 날짜는 만 없는 숫자가 아니에요
  assert.deepEqual(wrong('비고', '들어감', '단가 125만 할인 5만 12/23|단가 1,250,000 할인 50,000 (12/23)', 1200000), []);
});

test('원가 붙여넣기: 총수량을 줄마다 적은 표는 아랫줄의 다른 폰에 값이 없거나, 선입금을 뺀 청구금액 줄이 있어도 한 대 값을 넣어요', () => {
  const count = rows => { const { text, bad } = costPlan(['모델\t일련번호\t수량\t입고가', '가상폰 A\tGPTEST0001\t2\t1,150,000', '가상폰 A\tGPTEST0002\t2\t1,150,000', ...rows].join('\n')); return [text.trim().split('\n').filter(Boolean).length, bad.filter(b => b.why.startsWith('수량이')).length]; };
  assert.deepEqual(count(['가상폰 B\tGPTEST0003\t\t']), [2, 0]);
  assert.deepEqual(count(['선입금\t\t\t1,000,000', '청구금액\t\t\t1,300,000']), [2, 0]);
  assert.deepEqual(count(['택배비 별도 청구\t\t\t5,000']), [2, 0]);
  assert.deepEqual(count(['입금하실 금액\t\t\t2,300,000']), [2, 0]);
});

test('원가 붙여넣기: 총수량을 줄마다 적은 표라도 표의 다른 숫자가 여러 대의 합계라고 하면 안 넣어요', () => {
  const got = (head, rows, no = 'GPTEST000') => { const { text, look, bad } = costPlan([head, ...rows].join('\n').replaceAll('#', no)); return [text.trim().split('\n').filter(Boolean).length, bad.map(b => b.why), looksText(look || [])]; };
  const two = '수량이 2 이상인 줄이 2개 있어요. 넣은 입고가가 한 대 값인지 봐 주세요', three = two.replace('2개', '3개');
  // 번호 없는 합계 줄: 줄들의 합과 다르면 줄의 금액이 두 대 값이에요. 같으면 한 대 값이고요
  const rows = ['가상폰 A\t그레이\t2\t#1\t570,000', '가상폰 A\t그레이\t2\t#2\t570,000', '가상폰 B\t블랙\t1\t#3\t1,045,000'], head = '모델명\t색상\t수량\t일련번호\t입고가';
  assert.deepEqual(got(head, [...rows, '합계\t\t3\t\t1,615,000']).slice(0, 2), [1, [eachOf(2), eachOf(2), '번호가 없어요']]);
  assert.deepEqual(got(head, [...rows, '합계\t\t3\t\t2,185,000']), [3, ['번호가 없어요'], [two]]);
  assert.deepEqual(got(head, rows), [3, [], [two]]);
  // 한 대 값이나 출고가가 옆 칸에 있어요
  const beside = (name, won) => got(`모델명\t일련번호\t수량\t${name}\t입고가`, [1, 2, 3].map(i => `가상폰 A\t#${i}\t3\t${won}\t855,000`));
  for (const [name, won] of [['매입단가', '285,000'], ['개당', '285,000'], ['출고가', '319,000']]) assert.deepEqual(beside(name, won).slice(0, 2).flat().filter(x => x !== eachOf(3, '이라서')), [0], name);
  assert.deepEqual(beside('출고가', '990,000'), [3, [], [three]]);
  // '매입금액 · 입고금액'은 단가 × 수량일 때가 많아요
  for (const name of ['매입금액', '입고금액']) assert.deepEqual(got(`모델명\t수량\t일련번호\t${name}`, [1, 2].map(i => `가상폰 A\t2\t#${i}\t2400000`)).slice(0, 2), [0, [eachOf(2), eachOf(2)]], name);
});

const eachOf = (n, more = '라서') => `수량이 ${n}${more} 한 대 값인지 알 수 없어요. 한 대 값만 남기고 붙여 주세요`;
test('원가 붙여넣기: 수량이 2 넘는 줄의 금액은 한 대 값인지 알 때만 넣어요', () => {
  for (const [head, row, why] of [
    ['수량\t매입금액', '2\t2000000', eachOf(2)], ['수량\t입고가', '2\t2000000', eachOf(2)], ['대수\t입고가', '3대\t3570000', eachOf(3, '이라서')], ['개수\t매입금액', '2개\t2000000', eachOf(2)], ['수량\t매입금액\t출고가', '2\t2000000\t1550000', eachOf(2)],
    ['단가\t수량\t금액', '1000000\t2\t2200000', rivals('단가', '금액')],
  ]) assert.deepEqual(took(`일련번호\t${head}\nGPTEST0001\t${row}`), [{}, [[2, why]]], head);
  for (const [head, row] of [
    ['단가\t수량\t금액', '1000000\t2\t2000000'], ['입고가\t수량\t합계', '1000000\t2\t2000000'], ['단가\t수량', '1000000\t2'], ['입고단가\t수량', '1000000\t2'], ['매입금액\t수량', '1000000\t1'], ['입고가\t수량', '1000000\t'], ['입고가\t수량', '1000000\t1대'],
    ['입고가\t재고수량', '1000000\t12'], ['단가\t수량\t할인\t금액', '1000000\t2\t\t2000000'],
  ]) assert.deepEqual(took(`일련번호\t${head}\nGPTEST0001\t${row}\n합계\t\t\t`)[0], { GPTEST0001: 1000000 }, head);
  // 번호 없는 합계 줄의 수량은 봐도 할 말이 없어요
  assert.deepEqual(took('일련번호\t수량\t입고가\nGPTEST0001\t1\t1000000\nGPTEST0002\t1\t900000\n합계\t2\t1900000'), [{ GPTEST0001: 1000000, GPTEST0002: 900000 }, [[4, '번호가 없어요']]]);
  // 한 칸에 번호를 여럿 적은 줄
  assert.deepEqual(took('일련번호\t매입금액\nGPTEST0001 / GPTEST0002\t2000000'), [{}, [[2, eachOf(2)]]]);
  assert.deepEqual(took('일련번호\t단가\nGPTEST0001 / GPTEST0002\t1000000'), [{}, [[2, '번호가 한 칸에 여러 개라 넣지 않았어요. 한 줄에 번호 하나씩 적어 붙여 주세요']]]);
});

test('원가 붙여넣기: 번호 없는 할인 · 정정 줄은 위 입고가를 막지 않고 그 이야기라고 말해요', () => {
  const why = '할인 · 정정 이야기예요. 위 입고가가 맞는지 봐 주세요';
  for (const said of ['대당 3만원 추가 할인', '3만원씩 할인해 드려요', '2만원씩 인상됩니다', '죄송합니다 115만입니다']) {
    assert.deepEqual(took(`GPTEST0001 입고가 120만\n${said}`), [{ GPTEST0001: 1200000 }, [[2, why]]], said);
    assert.deepEqual(took(`일련번호\t입고가\nGPTEST0001\t1200000\n${said}`), [{ GPTEST0001: 1200000 }, [[3, why]]], said);
  }
  for (const said of ['카드 결제 시 3% 추가', '출고가 155만으로 변경', '총 350만원 입금 부탁드려요', '유심 2만원 추가']) assert.deepEqual(took(`GPTEST0001 입고가 120만\n${said}`), [{ GPTEST0001: 1200000 }, [[2, '번호가 없어요']]], said);
});

test('원가 붙여넣기: 천 원에서 반올림한 부가세도 10%인지 11분의 1인지 알아봐요. 옆 표의 포함은 이 표의 이야기가 아니에요', () => {
  assert.deepEqual(took('일련번호\t입고가\t부가세\nGPTEST0001\t1234567\t123000')[0], {});
  assert.deepEqual(took('일련번호\t입고가\t부가세\nGPTEST0001\t1234567\t112000')[0], { GPTEST0001: 1234567 });
  assert.deepEqual(took('일련번호\t입고가\nGPTEST0001\t1234567\n세액\t112,000')[0], { GPTEST0001: 1234567 });
  assert.deepEqual(took('일련번호\t입고가\nGPTEST0001\t1234567\n세액\t123,000')[0], {});
  assert.deepEqual(took('일련번호\t입고가(VAT포함)\nGPTEST0001\t1200000\n\n일련번호\t입고가\nGPTEST0002\t1000000\n세액\t100,000')[0], { GPTEST0001: 1200000 });
});

test('원가 붙여넣기: 카톡 한 줄에 깎은 금액이나 정산가를 같이 적었으면 넣지 않아요', () => {
  assert.match(took('S26 울트라 256 블랙 GPTEST0001 입고가 119만(-5만)')[1][0][1], /넣지 않았어요\(119만\(-5만\)\)\. /);
  for (const said of ['(-5만)', ' (-50,000)', ' △5만', ' 정산가 1,140,000', ' 정산가 114만', ' 최종가 114만']) {
    assert.deepEqual(took(`S26 울트라 256 블랙 GPTEST0001 입고가 119만${said}`)[0], {}, said);
  }
  for (const said of [' 정산금 30만', ' 출고가 155만(-5만)', ' - 정상', '(정산일 12/31)', ' 정산가 119만', ' -급함']) {
    assert.deepEqual(took(`S26 울트라 256 블랙 GPTEST0001 입고가 119만${said}`), [{ GPTEST0001: 1190000 }, []], said);
  }
});

test('원가 붙여넣기: 소매가 · 권장가가 10% 많은 표와 일부만 보낸 입금액이 있는 표는 그대로 넣어요', () => {
  for (const [head, one, two] of [['소매가', '1100000', '990000'], ['권장가', '1100000', '990000'], ['입금액', '700000', '900000'], ['입금액', '800000', '0'], ['입금액\t미수금', '950000\t50000', '900000\t0'], ['결제금액\t잔금', '900000\t100000', '900000\t0']]) {
    assert.deepEqual(took(`일련번호\t입고가\t${head}\nGPTEST0001\t1000000\t${one}\nGPTEST0002\t900000\t${two}`), [{ GPTEST0001: 1000000, GPTEST0002: 900000 }, []], `${head} ${one}`);
  }
});

test('원가 붙여넣기: 끝이 00이 아닌 금액도 폰 번호로 보지 않고 할인 · 합계 금액으로 견줘요. 금액이 앞 칸인 표도 같아요', () => {
  for (const head of ['정산가', '합계', '실입금액', '최종가', '할인가']) {
    assert.deepEqual(took(`일련번호\t입고가\t${head}\nGPTEST0001\t1254550\t1204550\nGPTEST0002\t1200000\t1200000`)[0], { GPTEST0002: 1200000 }, head);
    assert.deepEqual(took(`일련번호\t입고가\t${head}\nGPTEST0001\t1254550\t1254550`)[0], { GPTEST0001: 1254550 }, head);
  }
  for (const foot of ['\t2700005', '합계\t2700005']) assert.deepEqual(took(`일련번호\t입고가\nGPTEST0001\t1200000\nGPTEST0002\t1254550\n${foot}`)[0], {}, foot);
  assert.deepEqual(took('일련번호\t입고가\nGPTEST0001\t1200000\nGPTEST0002\t1254550\n\t2454550')[0], { GPTEST0001: 1200000, GPTEST0002: 1254550 });
  assert.deepEqual(took('입고가\t일련번호\n950000\tGPTEST0001\n863,636\t공급가액\n86,364\t세액\n950,000\t합계')[0], { GPTEST0001: 950000 });
  assert.deepEqual(took('입고가\t일련번호\n950000\tGPTEST0001\n950,000\t공급가액\n95,000\t세액\n1,045,000\t합계')[0], {});
  // 바꾼 번호를 적은 칸은 금액이 아니에요
  assert.deepEqual(took('일련번호\t입고가\t변경\nGPTEST0001\t1200000\t1234567')[0], { GPTEST0001: 1200000 });
});

test('원가 붙여넣기: 쉼표 · 세로줄로 나눈 표도 머리줄을 읽어요. 줄 자리는 그대로예요', () => {
  const M = 'S26 울트라 256 블랙', puts = { 1234567: 1190000, GPTEST0001: 1200000 };
  for (const text of [`모델명,일련번호,입고가\n${M},1234567,1190000\n${M},GPTEST0001,1200000`, `모델명,일련번호,입고가\n${M},1234567,"1,190,000"\n${M},GPTEST0001,"1,200,000"`, `모델명|일련번호|입고가\n${M}|1234567|1190000\n${M}|GPTEST0001|1200000`,
    `| 모델명 | 일련번호 | 입고가 |\r\n|---|---|---|\r\n| ${M} | 1234567 | 1,190,000 |\r\n| ${M} | GPTEST0001 | 1,200,000 |`]) assert.deepEqual(took(text), [puts, []], text);
  const { text, bad } = costPlan(`모델명,일련번호,입고가,비고\n${M},1234567,1190000,급함\n${M},GPTEST0001,1200000,VAT별도\n${M},GPTEST0002,1200000,`);
  assert.deepEqual([text, bad.map(b => b.line)], ['\n1234567\t1190000\n\nGPTEST0002\t1200000', [3]]);
  // 부가세를 뺀 표 · 출고가만 있는 표는 쉼표로 나눠도 안 넣어요
  for (const head of ['입고가(VAT별도)', '출고가', '공급가액']) assert.deepEqual(took(`모델명,일련번호,${head}\n${M},1234567,1190000`)[0], {}, head);
});

test('원가 붙여넣기: 머리줄이 두 줄이라 입고가 칸이 갈라진 표는 넣지 않고 까닭을 말해요', () => {
  const TWO_HEADS = '머리줄이 두 줄이라 어느 칸이 입고가인지 몰라요. 입고가 칸 하나만 남기고 붙여 주세요';
  for (const [top, low] of [['단가\t', '출고\t입고'], ['입고가\t', '할인전\t할인후'], ['매입금액\t', '정상\t실제']]) {
    assert.deepEqual(took(`일련번호\t${top}\n\t${low}\nGPTEST0001\t1550000\t1190000\nGPTEST0002\t1550000\t1190000`), [{}, [[3, TWO_HEADS], [4, TWO_HEADS]]], low);
  }
  for (const [top, low, row] of [['단가\t', '출고가\t입고가', '1550000\t1190000'], ['금액\t금액', '출고가\t입고가', '1550000\t1190000'], ['입고가\t비고', '(원)\t', '1190000\t'], ['입고가\t비고', '부가세 포함\t', '1190000\t'], ['단가\t비고', '입고가\t', '1190000\t']]) {
    assert.deepEqual(took(`일련번호\t${top}\n\t${low}\nGPTEST0001\t${row}`)[0], { GPTEST0001: 1190000 }, `${top} / ${low}`);
  }
});

test('원가 붙여넣기: 줄 안에 입고가라고 적은 금액은 그 줄의 번호에 넣어요', () => {
  for (const line of [`아이폰17프로 256 블랙 ${APPLE} 입고가 125만`, `입고가는 125만원 ${APPLE}`, `${APPLE} 입고가: 1,250,000원 출고가: 1,550,000원`, `출고가 155만 / 매입가 125만 / ${APPLE}`, `입고가 1250000\t${APPLE}`]) {
    assert.deepEqual(costPlan(line), { text: `${APPLE}\t1250000`, bad: [] }, line);
  }
  assert.deepEqual(costPlan(`${APPLE} 1234567 입고가 125만\n입고가 125만`), { text: '\n', bad: [{ line: 1, why: TWO_NO }, { line: 2, why: '번호가 없어요' }] });
});

test('원가 붙여넣기: 번호와 입고가가 다른 줄에 있으면 짝을 지어내지 않고 줄마다 까닭을 말해요', () => {
  for (const number of [APPLE, '1234567']) {
    assert.deepEqual(costPlan(`일련번호: ${number}\n입고가: 1,250,000`), { text: '\n', bad: [{ line: 1, why: '입고가가 없어요' }, { line: 2, why: '번호가 없어요' }] });
  }
});

// 새 눈 점검에서 나온 돈 문제: 바라는 답은 하나예요. 금액이 맞거나, 넣지 않고 까닭을 말해요.
const small = won => `입고가로 보기에는 너무 작아요(${won}원). 머리줄(일련번호 · 입고가)까지 같이 복사해 붙여 주세요`;
const day = said => `날짜로 보여서 넣지 않았어요(${said}). 머리줄(일련번호 · 입고가)까지 같이 복사해 붙여 주세요`;
const unread = said => `금액을 못 읽었어요(${said}). 1250000처럼 숫자로 고쳐 붙여 주세요`;
const WHICH = '어느 칸이 번호인지 알 수 없어서 넣지 않았어요. 머리줄(일련번호 · 입고가)까지 같이 복사해 붙여 주세요';
const MANY_WON = '금액이 여러 개라 넣지 않았어요. 입고가 하나만 남기고 붙여 주세요';
const moved = said => `금액이 바뀐다는 말이 있어서 넣지 않았어요(${said}). 입고가 하나만 남기고 붙여 주세요`;
/** 글을 넣은 것({번호: 금액})과 안 넣은 줄([줄, 까닭])로. */
const took = text => {
  const { text: sent, bad } = costPlan(text);
  return [Object.fromEntries(sent.split('\n').filter(Boolean).map(l => { const [n, won] = l.split('\t'); return [n, Number(won)]; })), bad.map(b => [b.line, b.why])];
};

test('원가 붙여넣기: 앞 칸의 순번 · 용량 · 날짜를 입고가로 읽지 않아요(머리줄이 없을 때)', () => {
  assert.deepEqual(took('1\t0001026\n2\t0001007'), [{}, [[1, small(1)], [2, small(2)]]]);
  for (const [text, why] of [
    [`128\t${APPLE2}`, small(128)], ['256\t1234567', small(256)], [`5,000\t${APPLE2}`, small('5,000')],
    [`20261223\t${APPLE2}`, day('20261223')], [`${APPLE2}\t20261223`, day('20261223')], [`${APPLE2}\t261223`, day('261223')],
    // 번호 같은 일곱 자리가 둘이거나 둘 다 금액 같으면 어느 쪽인지 몰라요
    [`${APPLE2}\t7654321`, TWO_NO], ['T101\t1136364', TWO_NO], ['1136364\tGPTEST0001', TWO_NO], ['1234567\t7654321', WHICH], ['1234567\t1136364', WHICH], ['300000\t1250000', WHICH], ['12345\t67890', WHICH], [`12345\t${APPLE2}`, WHICH],
    ['1,250,000\t1,550,000', '번호가 없어요'], ['합계\t2,500,000', '번호가 없어요'],
  ]) assert.deepEqual(took(text), [{}, [[1, why]]], text);
  assert.deepEqual(took(`5,000원\t${APPLE2}`), [{ [APPLE2]: 5000 }, []], '원이라고 적었으면 금액이에요');
});

test('원가 붙여넣기: 확실한 번호(글자가 섞였거나 0으로 시작해요) 뒤의 일곱 자리는 부가세를 뺀 금액이에요', () => {
  assert.deepEqual(took(`${APPLE2}\t1136364\n0001026\t1045455\n${APPLE} 1136364`), [{ [APPLE2]: 1136364, '0001026': 1045455, [APPLE]: 1136364 }, []]);
});

test('원가 붙여넣기: 입고가가 먼저인 갤럭시 줄(쉼표 없이)도 읽어요. 끝이 00인 번호는 다른 줄을 보고 알아요', () => {
  assert.deepEqual(took('300000\t0001022\n310000\t0001030'), [{ '0001022': 300000, '0001030': 310000 }, []]);
  assert.deepEqual(took('300000\t1234567\n1310000\t7654321\n950000\t12345'), [{ 1234567: 300000, 7654321: 1310000, 12345: 950000 }, []]);
  assert.deepEqual(took('1234567\t950000\n1000200\t1250000\n1000300\t1,250,000'), [{ 1234567: 950000, 1000200: 1250000, 1000300: 1250000 }, []]);
  assert.deepEqual(took(`950000\t${APPLE2}\n1250000\t1000200`), [{ [APPLE2]: 950000, 1000200: 1250000 }, []]);
});

test('원가 붙여넣기: 빈칸도 칸으로 세요. 세 칸이 넘는 글은 머리줄이 없으면 어느 칸이 입고가인지 몰라요', () => {
  assert.deepEqual(took(`${APPLE2}\t1250000\t1550000\n${APPLE}\t\t1550000\n1234567\t1550000`), [{}, [[1, NO_HEAD], [2, NO_HEAD], [3, NO_HEAD]]]);
  for (const [text, why] of [
    [`${APPLE2}\t1550000\t`, NO_HEAD], [`\t${APPLE2}\t1550000`, NO_HEAD], ['T101\t\t1550000', NO_HEAD], [`1\t${APPLE2}\t`, '입고가가 없어요'], [`256\t${APPLE2}\t`, '입고가가 없어요'],
    [`20261223\t${APPLE2}\t`, '입고가가 없어요'], ['합계\t\t12월', '번호가 없어요'], [`${APPLE2}\t`, '입고가가 없어요'], ['\t1250000', '번호가 없어요'],
  ]) assert.deepEqual(took(text), [{}, [[1, why]]], text);
});

test('원가 붙여넣기: 앞 표의 머리줄로 다른 시트의 줄을 읽지 않아요(칸이 더 많은 줄 · 번호 자리가 다른 줄 · 빈 줄 뒤)', () => {
  const head = `일련번호\t입고가\n${APPLE}\t1250000\n`;
  for (const row of [`${APPLE2}\t1550000\t1250000`, `${APPLE2}\t1\t1250000`, '1234568 550000 310000']) assert.deepEqual(took(head + row), [{ [APPLE]: 1250000 }, [[3, NO_HEAD]]], row);
  assert.deepEqual(took(`일련번호\t비고\t입고가\n${APPLE}\t\t1250000\n1\t${APPLE2}\t256`), [{ [APPLE]: 1250000 }, [[3, '입고가가 없어요']]]);
  // 빈 줄 뒤는 따로 붙인 글이에요. 탭만 있는 줄은 그 시트의 빈 줄이라 이어져요
  const sheet = '일련번호\t입고가\t출고가\n0001015\t300000\t550000\n';
  assert.deepEqual(took(`${sheet}\n0001019\t550000\t310000`), [{ '0001015': 300000 }, [[4, NO_HEAD]]]);
  assert.deepEqual(took(`${sheet}\t\t\n0001019\t310000\t550000`), [{ '0001015': 300000, '0001019': 310000 }, []]);
  assert.deepEqual(took(`일련번호\t입고가\t출고가\n\n0001015\t300000\t550000`), [{ '0001015': 300000 }, []], '머리줄 바로 아래를 띄운 글이에요');
});

test('원가 붙여넣기: 탭으로 나눈 머리줄 아래에 빈칸으로 나눈 줄이 오면 그 줄만 따로 읽어요', () => {
  assert.deepEqual(took(`입고가\t일련번호\n1250000\t${APPLE}\n1234567 300000`), [{ [APPLE]: 1250000, 1234567: 300000 }, []]);
});

test('원가 붙여넣기: 만원 · 천원 단위를 머리줄이나 표 위에서 읽어요. 모르는 단위면 넣지 않아요', () => {
  const rows = `${APPLE}\t1,250\n${APPLE2}\t980`;
  const want = [{ [APPLE]: 1250000, [APPLE2]: 980000 }, []];
  for (const head of ['일련번호\t입고가(천원)', '일련번호\t입고가(단위 : 천원)', '일련번호\t입고가(VAT포함, 천원)', '일련번호\t입고가 천원', '(단위: 천원)\n일련번호\t입고가', '12월 입고 내역\t(금액단위:천원)\n일련번호\t입고가', '일련번호\t입고가\n\t(천원)']) {
    const { text, bad } = costPlan(`${head}\n${rows}`);
    assert.deepEqual([text.trim(), bad], [`${APPLE}\t1250000\n${APPLE2}\t980000`, []], head);
  }
  assert.deepEqual(took(`(단위: 천원)\n${rows}`), want, '머리줄이 없어도 단위는 적혀 있어요');
  for (const head of ['입고가(만원, VAT포함)', '입고가(VAT포함/만원)', '입고가(만)', '입고가[만원]']) assert.deepEqual(took(`일련번호\t${head}\n${APPLE}\t125`), [{ [APPLE]: 1250000 }, []], head);
  assert.deepEqual(took(`(단위: 만원)\n일련번호\t입고가\n${APPLE}\t125.5\n${APPLE2}\t1,255,000`), [{ [APPLE]: 1255000, [APPLE2]: 1255000 }, []]);
  assert.deepEqual(took(`(단위: 만원)\n일련번호\t입고가(원)\n${APPLE}\t1250000`), [{ [APPLE]: 1250000 }, []], '머리줄에 적은 단위가 먼저예요');
  assert.deepEqual(took(`(단위: 대, 원)\n일련번호\t입고가\n${APPLE}\t1250000`), [{ [APPLE]: 1250000 }, []]);
  for (const text of [`일련번호\t입고가(백만원)\n${APPLE}\t1.25`, `일련번호\t입고가(단위: 냥)\n${APPLE}\t125`, `일련번호\t입고가(USD)\n${APPLE}\t900`]) {
    assert.deepEqual(took(text), [{}, [[2, '입고가 단위를 알 수 없어요. 원으로 고쳐 붙여 주세요']]], text);
  }
  // 단위와 안 맞는 숫자는 지어내지 않아요
  assert.deepEqual(took(`일련번호\t입고가(만원)\n${APPLE}\t1,250\n${APPLE2}\t95000`), [{}, [[2, unread('1,250')], [3, unread('95000')]]]);
});

test('원가 붙여넣기: 점이 세 자리마다 있으면 쉼표예요. 자리가 틀린 금액과 만 뒤에 띄어 쓴 숫자는 못 읽는다고 해요', () => {
  for (const [said, won] of [['950.000', 950000], ['1.250.000원', 1250000], ['1250000.00', 1250000], ['125만 5000원', 1255000], ['125만 5천원', 1255000], ['125만5천', 1255000], ['1,250천원', 1250000], ['￦1,250,000', 1250000]]) {
    assert.deepEqual(took(`${APPLE}\t${said}`), [{ [APPLE]: won }, []], said);
  }
  for (const said of ['1,25,000', '125만 256', '125만5', '1,250,000.5', '125 256', '950.0000']) {
    assert.deepEqual(took(`${APPLE}\t${said}`), [{}, [[1, unread(said)]]], said);
    assert.deepEqual(took(`일련번호\t입고가\n${APPLE}\t${said}`), [{}, [[2, unread(said)]]], said);
  }
  assert.deepEqual(took(`${APPLE} 125만 256`), [{}, [[1, NO_HEAD]]]);
});

test('원가 붙여넣기: 문장에 적은 입고가는 그 금액 그대로예요', () => {
  const N = 'GPTEST0009';
  for (const [line, won] of [
    [`${N} 입고가 1,250,000원입니다`, 1250000], [`${N} 입고가는 1,250,000이에요`, 1250000], [`아이폰17\t${N}\t입고가 1,250,000원입니다`, 1250000], [`${N} 입고가 1,250천원`, 1250000], [`${N} 입고가 1.250.000원`, 1250000],
    [`입고가 125만 256 블랙 ${N}`, 1250000], [`${N} 입고가 125만 12/23`, 1250000], [`아이폰17\t입고가 125만\t256\t${N}`, 1250000], [`${N} 입고가 125만 5천원`, 1255000], [`${N} 입고가 125만5천원에 들어왔어요`, 1255000],
    [`${N} 출고원가 155만 입고가 125만`, 1250000], [`${N} 매입가 130만 입고가 125만`, 1250000], [`${N} 입고가(VAT포함) 1,250,000`, 1250000], [`${N} 입고가(만원) 125`, 1250000], [`${N}\t입고가\t1250000\t출고가\t1550000`, 1250000],
    [`${N}\t1250000\t입고가 125만`, 1250000], [`20261223 ${N} 입고가 125만 010-1234-5678`, 1250000], [`${N},입고가 1,250,000,출고가 1,550,000`, 1250000], [`${N} 입고가 1250000, 출고가 1550000.`, 1250000],
  ]) assert.deepEqual(took(line), [{ [N]: won }, []], line);
  assert.deepEqual(took('1234567 입고가 1250000 출고가 1550000'), [{ 1234567: 1250000 }, []]);
});

test('원가 붙여넣기: 문장의 금액이 둘이거나 바뀐다는 말이 있거나 못 읽으면 넣지 않고 까닭을 말해요', () => {
  const N = 'GPTEST0009';
  for (const [line, why] of [
    [`${N} 입고가 1,250,000원에서 1,200,000원으로 인하`, moved('1,250,000원에서')], [`${N} 입고가 130만→125만`, moved('130만→')], [`${N}\t1250000\t입고가 10만 인하`, moved('10만 인하')], [`${N} 입고가 125만~130만`, moved('125만~')],
    [`${N} 입고가 130만 입고가 125만`, MANY_WON], [`${N} 입고가 125만/130만`, MANY_WON], [`${N}\t1550000\t입고가 125만`, MANY_WON], [`${N} 입고가 130만 이제 125만으로`, MANY_WON], [`${N} 입고가 130만 최종입고가 125만`, MANY_WON],
    [`${N} 매입가 130만 원가 125만`, MANY_WON],
    [`${N} 입고가 1,25,000`, unread('1,25,000')], [`${N}\t125만 1250000원`, unread('125만 1250000원')], [`${N} 입고가 125만 1250000원`, unread('125만 1250000원')], [`${N}\t입고가 1,25,000`, unread('1,25,000')], [`${N} 입고가 125만5`, unread('125만5')], [`${N} 입고가 125만원짜리였는데`, unread('125만원짜리였는데')], [`${N} 입고가 125.5`, unread('125.5')],
    [`${N} 입고가 125`, '입고가로 보기에는 너무 작아요(125원). 125만처럼 단위까지 적어 붙여 주세요'], [`${N} 입고가 미정`, '입고가가 없어요'], [`${N}\t입고가\t\t1550000`, NO_HEAD], [`${N} 총 입고가 250만`, NO_HEAD],
    [`${N} 입고 가능 125만`, NO_HEAD],
  ]) assert.deepEqual(took(line), [{}, [[1, why]]], line);
});

test('원가 붙여넣기: 만 뒤에 띄어 쓴 나머지 금액을 말없이 빼지 않아요. 문장도 표의 칸도 같아요. 용량 · 날짜 · 대수 · 세대는 금액이 아니에요', () => {
  const N = 'GPTEST0009';
  for (const said of ['125만 7300', '95만 8000', '95만 8500', '125만 7,300', '125만 5백원', '125만 5백', '125만 5천 300원', '125만 5천 300', '125만 5천 3백원', '1,250천 500', '125만원 5천원', '125만원 300원']) {
    for (const text of [`${N} 입고가 ${said}`, `${N} 입고가 ${said} 자급제`, `입고가는 ${said}입니다 ${N}`, `아이폰17\t${N}\t입고가 ${said}`, `${N}\t${said}`, `일련번호\t입고가\n${N}\t${said}`]) {
      assert.deepEqual(took(text), [{}, [[text.split('\n').length, unread(said)]]], text);
    }
  }
  assert.deepEqual(took(`${N} 입고가 125만 오천원`), [{}, [[1, unread('125만 오천원')]]]);
  for (const said of ['256', '256 블랙', '512GB', '1024', '12/23', '12.23', '12월 23일', '261223', '20261223', '2026-12-23', '3대', '3 대', '17 프로 256', '17 256', '17프로', 'S26 256', '010-1234-5678', '5G', '천안점']) {
    assert.deepEqual(took(`${N} 입고가 125만 ${said}`), [{ [N]: 1250000 }, []], said);
  }
  assert.deepEqual(took(`${N} 입고가 125만원 17 블랙`), [{ [N]: 1250000 }, []], '원으로 끝난 금액 뒤의 숫자는 따로예요');
});

test("원가 붙여넣기: '최종입고가'처럼 말이 더 붙은 입고가 칸이 또 있으면 어느 것이 맞는지 몰라서 넣지 않아요", () => {
  const read = head => took(`${head}\n${head.split('\t').map((_, i) => (i ? 1250000 + i * 10000 : APPLE2)).join('\t')}`);
  for (const head of ['입고가\t최종입고가', '최종 입고가(원)\t입고가', '입고가\t실입고가', '입고가\t변경 입고가', '입고가\t할인후입고가', '입고가\t입고가 변경', '입고가\t입고가2', '매입가\t최종매입가', '단가\t실입고단가']) {
    const why = `입고가 칸이 여러 개라(${head.replace('\t', ' · ')}) 넣지 않았어요. 하나만 남기고 붙여 주세요`;
    assert.deepEqual(read(`일련번호\t${head}`), [{}, [[2, why]]], head);
  }
  assert.deepEqual(took(`일련번호\t입고가\t할인\t최종입고가\n${APPLE2}\t1300000\t50000\t1250000`)[0], {});
  for (const head of ['출고가', '출고단가', '원가', '입고일', '입고처', '입고가 합계']) assert.deepEqual(read(`일련번호\t입고가\t${head}`), [{ [APPLE2]: 1260000 }, []], head);
});

test('원가 붙여넣기: 손님의 이름 · 주민번호 · 전화 · 주소는 어떻게 붙여도 서버로 보낼 글에 안 들어가요', () => {
  const RRN = '900101-1234567', TEL = '010-1234-5678', HOME = '서울시 가상구 가상로 12';
  for (const text of [
    `이름: 김가상\n주민번호: ${RRN}\n연락처: ${TEL}\n기종: S26 256 블랙 0000001`, `김가상 ${RRN} ${TEL}`, `김가상\t${RRN}\t${TEL}\t${HOME}`, `김가상\t${RRN}`, `김가상\t${TEL}`, `이름\t김가상`, HOME, RRN, TEL,
    `${RRN}\t1250000`, `${TEL}\t1250000`, '9001011234567\t1250000', '01012345678\t1250000', `1234567\t${RRN}`, '1234567\t9001011234567', `1234567\t${TEL}`, '1234567\t01012345678', `${APPLE2}\t김가상`,
    `이름\t일련번호\t입고가\n김가상\t${TEL}\t1250000`, `번호\t입고가\n${TEL}\t1250000`, `일련번호\t입고가\n${RRN}\t1250000\n1234567\t${TEL}`, `일련번호\t입고가\n김가상 1990\t1250000`,
  ]) {
    const { text: sent, bad } = costPlan(text);
    assert.equal(sent.trim(), '', JSON.stringify(text));
    assert.ok(bad.length, `말이 없어요: ${JSON.stringify(text)}`);
  }
  assert.deepEqual(costPlan(`${TEL}\t1250000`).bad, [{ line: 1, why: '일련번호가 아니에요. 일련번호와 입고가를 붙여 주세요' }]);
  // 손님 칸이 같이 있는 입고가 표는 번호와 입고가만 가요
  assert.deepEqual(costPlan(`손님\t연락처\t일련번호\t입고가\n김가상\t${TEL}\t${APPLE2}\t1250000`), { text: `\n${APPLE2}\t1250000`, bad: [] });
});

test('원가 붙여넣기: 까닭 글의 조사가 칸 이름에 맞아요', () => {
  for (const [name, said] of [['입고금액', '입고금액이'], ['단가', '단가가'], ['매입가(원)', '매입가(원)가']]) {
    assert.deepEqual(took(`일련번호\t${name}\t부가세\n${APPLE2}\t1136364\t113636`), [{}, [[2, `부가세 칸이 따로 있어서 ${said} 입고가인지 알 수 없어요. 맞으면 머리줄을 '입고가'로 고쳐 붙여 주세요`]]]);
  }
});

test("원가 붙여넣기: '위와 같음' 따옴표 칸이 있어도 폰이 말없이 빠지지 않아요", () => {
  const rows = [APPLE, APPLE2, 'GPTEST0003', 'GPTEST0004'];
  const want = [Object.fromEntries(rows.map((n, i) => [n, 1250000 - i * 10000])), []];
  assert.deepEqual(took(['모델\t일련번호\t입고가', ...rows.map((n, i) => `${i ? '"' : '아이폰 17'}\t${n}\t${1250000 - i * 10000}`)].join('\n')), want);
  assert.deepEqual(took(['일련번호\t입고가\t입고일', ...rows.map((n, i) => `${n}\t${1250000 - i * 10000}\t${i ? '"' : '12/01'}`)].join('\n')), want);
  assert.deepEqual(took(['비고\t일련번호\t입고가\t입고일', ...rows.map((n, i) => `"\t${n}\t${1250000 - i * 10000}\t"`)].join('\n')), want);
});

test('원가 붙여넣기: 번호 칸이 여럿이면 일련번호라고 적힌 칸이 먼저고, 이름만 같은 순번 · 모델 번호 칸은 아니에요', () => {
  for (const [head, row] of [
    ['제품번호\t일련번호\t입고가', 'SM-S942N\t1234567\t900000'], ['폰번호\t단말기번호\t입고가', '010-1234-5678\t1234567\t900000'], ['일련번호\t단말기번호\t입고가', '1\t1234567\t900000'],
    ['제품번호\t관리코드\t입고가', 'SM-S942N\t1234567\t900000'], ['기기번호\t시리얼\t입고가', '7654321\t1234567\t900000'],
  ]) assert.deepEqual(took(`${head}\n${row}`), [{ 1234567: 900000 }, []], head);
  assert.deepEqual(took('일련번호\t주문번호\t입고가\nT101\t1234567\t900000\n12345\t7654321\t800000'), [{ T101: 900000, 12345: 800000 }, []], '옛 번호 · 앞의 0이 빠진 번호도 일련번호 칸의 것이에요');
  assert.deepEqual(took(`일련번호\t일련번호\t입고가\n1234567\t7654321\t900000`), [{}, [[2, '번호 칸이 여러 개라(일련번호 · 일련번호) 넣지 않았어요. 하나만 남기고 붙여 주세요']]]);
  assert.deepEqual(took('일련번호\t입고가\n합계\t2,150,000'), [{}, [[2, '번호가 없어요']]]);
});

test('원가 붙여넣기: 같은 번호에 금액이 여러 개면 하나도 안 넣고, 같은 금액이면 한 번 넣어요', () => {
  assert.deepEqual(took(`${APPLE}\t1300000\n1234567\t900000\n\n${APPLE}\t1250000`), [{ 1234567: 900000 }, [1, 4].map(n => [n, '같은 번호에 입고가가 여러 개예요(1,300,000원 · 1,250,000원). 하나만 남기고 붙여 주세요'])]);
  assert.deepEqual(costPlan(`${APPLE}\t125만\n${APPLE}\t1250000`), { text: `${APPLE}\t1250000\n${APPLE}\t1250000`, bad: [] }, '겹친 줄은 서버가 말해요');
  // 엑셀이 앞의 0을 지운 줄이 섞여도 같은 번호예요: 못 찾은 번호는 0을 채워 다시 찾아서, 그냥 보내면 앞줄의 금액이 들어가요
  const short = won => `일련번호\t입고가\n123456\t950000\n0123456\t${won}`;
  assert.deepEqual(took(short(970000)), [{}, [2, 3].map(n => [n, '같은 번호에 입고가가 여러 개예요(950,000원 · 970,000원). 하나만 남기고 붙여 주세요'])]);
  assert.deepEqual(took(short(950000)), [{ 123456: 950000, '0123456': 950000 }, []]);
});

test('원가 붙여넣기: 뒤에 정정한다고 적은 번호는 앞에 적은 금액도 안 넣어요', () => {
  const turned = won => `같은 번호의 입고가를 바꾼다는 말이 있어요(${won}원). 맞는 입고가 하나만 남기고 붙여 주세요`;
  assert.deepEqual(took(`${APPLE} 입고가 117만\n1234567 입고가 90만\n${APPLE} 입고가 119만으로 정정`),
    [{ 1234567: 900000 }, [[1, turned('1,170,000')], [3, moved('119만으로 정정')]]]);
  // 입고가라는 말 없이 정정해도, 앞에 적어도, 표로 적은 뒤에 적어도 같아요. 앞의 0이 빠진 번호도요
  for (const said of [`${APPLE} 119만으로 정정합니다`, `정정 ${APPLE} 119만`, `${APPLE} 119만원으로 변경됐어요`, `${APPLE} 1,190,000 수정`]) {
    for (const text of [`${APPLE} 입고가 117만\n${said}`, `${said}\n${APPLE} 입고가 117만`, `일련번호\t입고가\n${APPLE}\t1170000\n\n${said}`]) {
      const [sent, bad] = took(text);
      assert.deepEqual([sent, bad.some(([, why]) => why === turned('1,170,000'))], [{}, true], text);
    }
  }
  assert.deepEqual(took('일련번호\t입고가\n123456\t900000\n\n0123456 입고가 95만으로 변경')[0], {});
  // 다른 번호의 말이거나, 금액이 없거나, 다른 돈 이야기거나, 정정이라는 말이 아니면 그대로 넣어요
  for (const said of ['1234567 119만으로 정정', `${APPLE} 색상 변경`, `${APPLE} 출고가 155만으로 변경`, `${APPLE} 요금제 변경 6개월`, `${APPLE} 확인했습니다`]) {
    assert.deepEqual(took(`${APPLE} 입고가 117만\n${said}`)[0], { [APPLE]: 1170000 }, said);
  }
});

test('원가 붙여넣기: 어떤 글이든 넣는 금액은 그 줄에 적힌 금액이고, 번호는 하나도 말없이 빠지지 않아요', () => {
  // 같은 글이 늘 나오게 셈으로 섞어요
  let seed = 20261223;
  const pick = list => { seed = (seed * 1103515245 + 12345) % 2147483648; return list[seed % list.length]; };
  const wons = { 1250000: ['1250000', '1,250,000', '125만', '1,250,000원', '125만원', '1.250.000', '1,250천원'], 950000: ['950000', '950,000', '95만', '950.000'], 1255000: ['1255000', '125만5천원', '125만 5000원'] };
  const noise = ['256', '17 프로', '12/23', '블랙', '', '1', '20261223', '"', '1,25,000', '125만 256', '010-1234-5678', '출고가 155만', '1550000', '인하', '→', '입고가', '입고가 미정'];
  const numbers = [APPLE, APPLE2, 'GPTEST0003', '1234567', '0001022', '1000200'];
  for (let i = 0; i < 1200; i += 1) {
    const glue = pick(['\t', '\t', ' ', ' / ']);
    const lines = Array.from({ length: 1 + (i % 4) }, () => {
      const number = pick(numbers), won = pick(Object.keys(wons)), said = `${pick(['', '', '입고가 ', '입고가: '])}${pick(wons[won])}${pick(['', '', '입니다', '에'])}`;
      const cells = [number, said, ...Array.from({ length: pick([0, 0, 0, 1, 2]) }, () => pick(noise))];
      if (pick([0, 1])) cells.reverse();
      return { number, won: Number(won), said: cells.join(glue) };
    });
    const head = pick(['', '', '일련번호\t입고가\n']);
    const text = head + lines.map(l => l.said).join(pick(['\n', '\n\n']));
    const { text: sent, bad } = costPlan(text);
    const at = text.split('\n');
    sent.split('\n').forEach((l, j) => {
      if (!l) return;
      const [number, won] = l.split('\t');
      const from = lines.find(x => x.said === at[j].trim() || x.said === at[j]);
      if (!from || !/^\d+$/.test(won || '')) return; // 서버가 까닭을 말하는 글이에요
      assert.deepEqual([number, Number(won)], [from.number, from.won], `${JSON.stringify(text)} → ${JSON.stringify(sent)}`);
    });
    at.forEach((l, j) => {
      if (lines.some(x => x.said === l)) assert.ok(sent.split('\n')[j] || bad.some(b => b.line === j + 1), `${j + 1}번째 줄이 말없이 빠졌어요: ${JSON.stringify(text)}`);
    });
  }
});

test('원가 붙여넣기: 못 읽은 줄은 까닭이 같으면 이어서 한 줄로 말해요', () => {
  assert.deepEqual(badTexts([{ line: 2, why: 'ㄱ' }, { line: 9, why: 'ㄴ' }, { line: 3, why: 'ㄱ' }, { line: 4, why: 'ㄱ' }, { line: 6, why: 'ㄱ' }]), ['2~4번째 줄: ㄱ', '6번째 줄: ㄱ', '9번째 줄: ㄴ']);
  assert.deepEqual(badTexts([]), []);
});

// ───────── PX-5 손님 글 나눠 넣기 ─────────

const NONE = { kind: '개인', name: '', phone: '', rrn: '', addr: '', agent: '', agent_rel: '', agent_phone: '', agent_rrn: '', bank: '', account: '', holder: '', serial: '', usim: '', today: '2026-12-23' };
/** 지금 접수 칸이 now일 때 at 칸에 붙인 글의 셈. 대리인 칸은 미성년자 · 법인일 때만 있어요. max: 칸에 들어가는 글자 수, over: 그 칸을 통째로 골라 덮어 붙였어요. */
const plan = (text, now = {}, at = 'name', max = 200, over = false) => {
  const all = { ...NONE, ...now };
  return E.customerPlan(text, at, all, key => (key.startsWith('agent') && all.kind === '개인' ? 0 : max), over);
};
/** 넣은 칸과 값(차례는 안 봐요). */
const putsOf = (...args) => Object.fromEntries(plan(...args).puts);
const MINOR = { kind: '미성년자' };
const CORP = { kind: '법인' };
const KIM = '이름: 김가상\n연락처: 010-1234-5678\n주민번호: 900101-1234567\n주소: 서울 가상구 가상로 1 101동 202호';
const KIM_PUTS = [['name', '김가상'], ['phone', '010-1234-5678'], ['rrn', '900101-1234567'], ['addr', '서울 가상구 가상로 1 101동 202호']];

test('손님 글: 두 가지 넘는 정보가 들어 있을 때만 칸마다 나눠요', () => {
  for (const one of ['김가상', '010-1234-5678', '900101-1234567', '서울 가상구 가상로 1 101동 202호', '010-1234-5678\n010-9876-5432', `UIP17PR-256\t블랙\t${APPLE}`, '', '감사합니다\n월요일에 봬요']) assert.equal(plan(one), null, one);
  assert.deepEqual(plan(KIM), { puts: KIM_PUTS, lines: ['이름 · 전화 · 주민번호 · 주소를 나눠 넣었어요'] });
  assert.deepEqual(plan('가상은행 110-123-456789 김가상', {}, 'account'), { puts: [['bank', '가상은행'], ['account', '110-123-456789'], ['holder', '김가상']], lines: ['은행 · 계좌 · 예금주를 나눠 넣었어요'] });
  assert.deepEqual(plan(`이름 김가상 / 연락처 010.1234.5678 / 일련번호 ${APPLE}\n유심 eSIM`).lines, ['이름 · 전화 · 일련번호 · 유심을 나눠 넣었어요']);
});

test('손님 글: 이미 적힌 칸은 안 바꾸고 말해요. 못 넣은 글도 빠짐없이 말해요', () => {
  assert.deepEqual(plan(KIM, { addr: '대전 가상구 1' }), { puts: KIM_PUTS.slice(0, 3), lines: ['이름 · 전화 · 주민번호를 나눠 넣었어요', '주소는 이미 적혀 있어서 그대로 뒀어요'] });
  assert.deepEqual(plan(KIM, { name: ' 김가상 ', phone: '01012345678', rrn: '9001011234567' }).lines, ['주소를 넣었어요', '이름 · 전화 · 주민번호는 이미 적혀 있어서 그대로 뒀어요']);
  assert.deepEqual(plan(KIM, { name: ' ' }).puts, KIM_PUTS, '빈칸만 든 칸은 빈 칸이에요');
  assert.deepEqual(plan(`${KIM}\n월요일에 개통해 주세요\n010-9876-5432`).lines, ['이름 · 전화 · 주민번호 · 주소를 나눠 넣었어요', '이 글은 못 넣었어요: 월요일에 개통해 주세요, 010-9876-5432']);
  assert.deepEqual(plan(KIM, { name: '김가상', phone: '1', rrn: '1', addr: '1' }), { puts: [], lines: ['이름 · 전화 · 주민번호 · 주소는 이미 적혀 있어서 그대로 뒀어요'] });
  // 칸보다 긴 글은 잘라 넣지 않아요
  assert.deepEqual(plan('김가상 010-1234-5678', {}, 'name', 5), { puts: [['name', '김가상']], lines: ['이름을 넣었어요', '이 글은 못 넣었어요: 전화 010-1234-5678'] });
  const long = plan(`김가상 010-1234-5678\n${'가나다 '.repeat(200)}`).lines[1];
  assert.ok(long.length < 330 && long.endsWith('…'), long);
});

/** 다른 손님의 글이라 하나도 안 넣었어요. */
const DIFF = what => `적힌 손님과 ${what} 달라요. 새 손님이면 칸을 비우고 다시 붙여 주세요`;
const stranger = (what, ...more) => ({ puts: [], lines: [DIFF(what), ...more] });
const MAYBE_AGENT = '대리인의 글이면 대리인 칸에 붙여 주세요';

test('손님 글: 적힌 손님과 다른 사람의 글이면 빈 칸에도 안 넣고, 새 손님이면 칸을 비우라고 해요', () => {
  assert.deepEqual(plan(KIM, { name: '이가상' }), stranger('이름이'));
  assert.deepEqual(plan(`${KIM}\n가상은행 110-123-456789 김가상`, { name: '이가상' }, 'account'), stranger('이름이'), '계좌만 들어가도 섞여요');
  assert.deepEqual(plan(`${KIM}\n대리인: 박가상(부) 010-2345-6789`, { ...MINOR, name: '이가상' }, 'agent'), stranger('이름이'), '다른 손님의 대리인이에요');
  // 이름을 한쪽에만 적었으면 주민번호, 그것도 없으면 전화를 견줘요
  assert.deepEqual(plan(KIM, { rrn: '800101-1234567', phone: '010-1234-5678' }), stranger('주민번호가'));
  assert.deepEqual(plan(KIM, { phone: '010-9876-5432' }), stranger('전화가'));
  assert.deepEqual(putsOf(KIM, { rrn: '9001011234567', phone: '010-9876-5432' }), { name: '김가상', addr: KIM_PUTS[3][1] }, '주민번호가 같으면 같은 사람이에요');
  // 이름이 같아도 주민번호가 다르면 다른 사람이에요. 전화는 둘일 수 있어요
  assert.deepEqual(plan(KIM, { name: '김가상', rrn: '800101-1234567' }), stranger('주민번호가'));
  // 부모나 대표의 글을 손님 칸에 붙인 것일 수도 있어요
  for (const now of [MINOR, CORP]) assert.deepEqual(plan('김가상 010-1234-5678', { ...now, name: '이가상' }), stranger('이름이', MAYBE_AGENT));
  assert.deepEqual(plan(KIM, { name: '김가상', phone: '010-9876-5432' }).lines, ['주민번호 · 주소를 나눠 넣었어요', '이름 · 전화는 이미 적혀 있어서 그대로 뒀어요']);
  // 덜 적은 주민번호는 견줄 수 없어요. 견줄 것이 하나도 없으면 같은 손님의 글이에요
  assert.deepEqual(putsOf(KIM, { rrn: '9001' }), { name: '김가상', phone: '010-1234-5678', addr: KIM_PUTS[3][1] });
  assert.deepEqual(Object.keys(putsOf('010-1234-5678\n서울 가상구 가상로 1 101동 202호', { name: '이가상' })), ['phone', 'addr']);
});

test('손님 글: 같은 사람 · 같은 회사를 다르게 적은 이름은 같은 손님이에요', () => {
  for (const name of [' 김 가상 ', '김가상님', '김가상 고객님', '김가상 고객', '김가상씨']) assert.deepEqual(putsOf(KIM, { name }), Object.fromEntries(KIM_PUTS.slice(1)), name);
  for (const name of ['(주)가상상사', '㈜가상상사', '가상상사', '가상상사 (주)']) assert.deepEqual(putsOf('상호: 주식회사 가상상사\n법인번호: 110111-1234567', { ...CORP, name }), { rrn: '110111-1234567' }, name);
  assert.deepEqual(putsOf('이름: Kim Ga Sang\n연락처: 010-1234-5678', { name: 'KIM GA SANG' }), { phone: '010-1234-5678' });
  assert.deepEqual(plan('상호: 주식회사 가상상사\n법인번호: 110111-1234567', { ...CORP, name: '(주)가상물산' }), stranger('이름이', MAYBE_AGENT));
  assert.deepEqual(plan('상호: 가상상사\n법인번호: 110111-1234567', { ...CORP, name: '가상상사', rrn: '110111-7654321' }), stranger('법인번호가', MAYBE_AGENT));
});

test('손님 글: 칸을 통째로 골라 덮어 붙이면 그 칸은 빈 칸이에요. 남은 칸이 앞 손님 것이면 섞지 않아요', () => {
  assert.deepEqual(plan(KIM, { name: '이가상' }, 'name', 200, true), plan(KIM));
  assert.deepEqual(plan(KIM, { name: '김가산', phone: '010-1234-5678', rrn: '900101-1234567', addr: KIM_PUTS[3][1] }, 'name', 200, true).puts, [['name', '김가상']], '잘못 적은 이름만 고쳐요');
  for (const left of [{ phone: '010-9876-5432' }, { rrn: '800101-1234567' }, { addr: '대전 가상구 1' }, { account: '1' }, { ...CORP, agent: '박가상' }]) {
    const { puts, lines } = plan(KIM, { name: '이가상', ...left }, 'name', 200, true);
    assert.deepEqual([puts, lines[0].slice(0, 6)], [[], '적힌 손님과'], JSON.stringify(left));
  }
  assert.deepEqual(plan(KIM, { name: '이가상', phone: '010-9876-5432' }, 'phone', 200, true), stranger('이름이'));
  assert.deepEqual(putsOf(KIM, { name: '김가상', phone: '010-9876-5432' }, 'phone', 200, true).phone, '010-1234-5678');
  // 글에 없는 칸을 골랐으면 고른 것은 그대로예요
  assert.deepEqual(plan('010-1234-5678\n서울 가상구 가상로 1 101동 202호', { name: '이가상' }, 'name', 200, true).puts.map(([k]) => k), ['phone', 'addr']);
  // 계좌 묶음도 나머지가 같을 때만 바꿔요
  const typed = { bank: '국민', account: '1', holder: '김가상' };
  assert.deepEqual(putsOf('국민은행 110-123-456789 김가상', typed, 'account', 200, true), { account: '110-123-456789' });
  assert.deepEqual(putsOf('신한은행 110-123-456789 김가상', typed, 'account', 200, true), {});
  assert.deepEqual(putsOf('국민은행 110-123-456789', typed, 'account', 200, true), {}, '예금주가 누구인지 몰라요');
});

test('손님 글: 받는 사람은 손님이 아니에요. 적힌 손님과 같은 사람이거나 손님이 따로 없을 때만 써요', () => {
  const home = '서울 가상구 가상로 1 101동 202호';
  for (const text of [`받는분 이시험 010-9876-5432\n${home}`, `받는 분: 이시험\n연락처: 010-9876-5432\n주소: ${home}`, `수령인 이시험\n전화 010-9876-5432\n주소 ${home}`]) {
    const only = { puts: [['addr', home]], lines: ['주소를 넣었어요', '이 글은 못 넣었어요: 받는 사람 이시험, 전화 010-9876-5432'] };
    assert.deepEqual(plan(text, { name: '김가상' }, 'addr'), only);
    assert.deepEqual(plan(text, { name: '김가상' }, 'phone'), only);
    assert.deepEqual(plan(text, {}, 'addr'), only, '주소 칸에 붙였으면 누가 받는지 적은 글이에요');
    assert.deepEqual(putsOf(text, { name: '이시험' }, 'addr'), { phone: '010-9876-5432', addr: home });
    assert.deepEqual(putsOf(text), { name: '이시험', phone: '010-9876-5432', addr: home });
  }
});

test('손님 글: 구분은 마음대로 안 바꿔요. 대리인 글이 왔는데 대리인 칸이 없으면 알리기만 해요', () => {
  const kid = '이름: 김아들\n주민번호: 100101-3234567\n대리인: 김가상(부) 010-1234-5678 800101-1234567';
  assert.deepEqual(plan(kid), {
    puts: [['name', '김아들'], ['rrn', '100101-3234567']],
    lines: ['이름 · 주민번호를 나눠 넣었어요', '이 글은 못 넣었어요: 대리인 김가상, 관계 부, 대리인 연락처 010-1234-5678, 대리인 주민번호 800101-1234567', '구분이 개인이라 대리인 칸이 없어요. 구분을 바꾸고 다시 붙여 주세요'],
  });
  assert.deepEqual(plan(kid, { kind: '미성년자' }), {
    puts: [['name', '김아들'], ['rrn', '100101-3234567'], ['agent', '김가상'], ['agent_rel', '부'], ['agent_phone', '010-1234-5678'], ['agent_rrn', '800101-1234567']],
    lines: ['이름 · 주민번호 · 대리인 · 관계 · 대리인 연락처 · 대리인 주민번호를 나눠 넣었어요'],
  });
  assert.deepEqual(plan(kid, { agent: '이가상' }), plan(kid), '안 보이는 칸에 남은 값은 말하지 않아요');
  // 법인번호와 주민번호는 같은 칸을 써요: 이름표가 구분과 다르면 넣지 않아요
  const corp = '법인명: 가상법인\n법인번호: 110111-1234567\n연락처: 010-1234-5678';
  assert.deepEqual(plan(corp, { kind: '법인' }).lines, ['이름 · 전화 · 법인번호를 나눠 넣었어요']);
  assert.deepEqual(plan(corp).lines, ['이름 · 전화를 나눠 넣었어요', '이 글은 못 넣었어요: 법인번호 110111-1234567', '구분이 개인이라 법인번호 칸이 없어요. 구분을 바꾸고 다시 붙여 주세요']);
  assert.deepEqual(plan(corp, { rrn: '900101-1234567' }).lines.slice(-2), plan(corp).lines.slice(-2));
  assert.deepEqual(plan('가상법인 110111-1234567\n대표자: 김가상\n대표자 주민번호: 800101-1234567', { kind: '법인' }).puts, [['rrn', '110111-1234567'], ['agent', '김가상'], ['agent_rrn', '800101-1234567']], '주민번호라고 적은 것은 대표자의 것이에요');
  assert.deepEqual(plan(KIM, { kind: '법인' }).lines.slice(1), ['이 글은 못 넣었어요: 주민번호 900101-1234567', '구분이 법인이라 주민번호 칸이 없어요. 대표의 글이면 대리인 칸에 붙이고, 아니면 구분을 바꾸고 다시 붙여 주세요']);
});

test('손님 글: 법인번호라고 적은 번호는 대표 이름 뒤에 있어도 법인번호 칸이에요', () => {
  const all = { name: '가상상사(주)', phone: '010-1234-5678', rrn: '110111-1234567', agent: '김가상' };
  for (const text of [
    '상호: 가상상사(주)\n대표자: 김가상\n법인등록번호: 110111-1234567\n연락처: 010-1234-5678',
    '상호: 가상상사(주)\n대표자 김가상\n법인 등록 번호 1101111234567\n연락처 010-1234-5678',
    '상호: 가상상사(주)\n대표자: 김가상\n법인번호\n110111-1234567\n연락처: 010-1234-5678',
    '상호\t대표자\t법인번호\t연락처\n가상상사(주)\t김가상\t110111-1234567\t010-1234-5678',
    '상호\t가상상사(주)\n대표자\t김가상\n법인번호\t110111-1234567\n연락처\t010-1234-5678',
  ]) for (const at of ['name', 'agent']) assert.deepEqual(putsOf(text, CORP, at), all, text);
  const boss = '상호: 가상상사(주)\n대표이사: 김가상\n주민번호: 800101-1234567\n법인번호: 110111-1234567';
  assert.deepEqual(putsOf(boss, CORP), { name: '가상상사(주)', rrn: '110111-1234567', agent: '김가상', agent_rrn: '800101-1234567' });
  assert.deepEqual(putsOf('가상법인\n대표자: 김가상\n110111-1234567', CORP), { rrn: '110111-1234567', agent: '김가상' }, '이름표가 없어도 사람의 주민번호일 수 없어요');
  assert.deepEqual(putsOf('상호: 가상상사\n대표자: 김가상\n대표자 주민번호: 801301-1234567', CORP), { name: '가상상사', agent: '김가상', agent_rrn: '801301-1234567' }, '잘못 적은 주민번호도 법인번호는 아니에요');
  assert.deepEqual(putsOf('김가상\n법인번호: 110111-1234567', { ...CORP, agent: '김가상' }), { name: '김가상', rrn: '110111-1234567' }, '대표의 이름과 같이 적어도 대표의 주민번호는 아니에요');
  // 개인이면 법인번호는 안 넣고, 주민번호가 따로 있으면 그것을 넣어요
  for (const text of ['김가상\n법인번호: 110111-1234567', '김가상 법인번호 110111-1234567']) assert.deepEqual(plan(text), { puts: [['name', '김가상']], lines: ['이름을 넣었어요', '이 글은 못 넣었어요: 법인번호 110111-1234567', '구분이 개인이라 법인번호 칸이 없어요. 구분을 바꾸고 다시 붙여 주세요'] }, text);
  const both = '이름: 김가상\n법인번호: 110111-1234567\n주민번호: 900101-1234567';
  assert.deepEqual(plan(both), { puts: [['name', '김가상'], ['rrn', '900101-1234567']], lines: ['이름 · 주민번호를 나눠 넣었어요', '이 글은 못 넣었어요: 법인번호 110111-1234567', '구분이 개인이라 법인번호 칸이 없어요. 구분을 바꾸고 다시 붙여 주세요'] });
  assert.deepEqual(plan(both, CORP).lines.slice(1), ['이 글은 못 넣었어요: 주민번호: 900101-1234567']);
  // 값이 없거나 주민번호와 같이 적은 이름표는 법인이라는 말이 아니에요
  for (const label of ['법인번호:\n주민번호:', '법인번호: 없음\n주민번호:', '주민번호(법인번호):', '주민/법인번호:', '주민등록번호 · 법인등록번호:']) {
    const { puts, lines } = plan(`이름: 김가상\n${label} 900101-1234567`);
    assert.deepEqual([Object.fromEntries(puts).rrn, lines.join().includes('구분을')], ['900101-1234567', false], label);
  }
});

test('손님 글: 구분이 법인이면 사람의 주민번호는 법인번호 칸에 안 넣어요. 대리인 칸에 붙인 글은 대표의 것이에요', () => {
  const boss = '이시험 010-9876-5432 800101-2234567';
  const his = { agent: '이시험', agent_phone: '010-9876-5432', agent_rrn: '800101-2234567' };
  for (const now of [CORP, { ...CORP, name: '가상상사', phone: '02-123-4567', rrn: '110111-1234567' }]) for (const at of ['agent', 'agent_rel', 'agent_phone', 'agent_rrn']) assert.deepEqual(putsOf(boss, now, at), his);
  assert.deepEqual(plan('010-9876-5432 800101-2234567', CORP), {
    puts: [['phone', '010-9876-5432']], lines: ['전화를 넣었어요', '이 글은 못 넣었어요: 주민번호 800101-2234567', '구분이 법인이라 주민번호 칸이 없어요. 대표의 글이면 대리인 칸에 붙이고, 아니면 구분을 바꾸고 다시 붙여 주세요'],
  });
});

test('손님 글: 구분이 법인이면 이름표가 없어도 법인번호와 대표의 주민번호를 갈라 넣어요', () => {
  const all = { rrn: '110111-1234567', agent: '김가상', agent_phone: '010-1234-5678', agent_rrn: '900101-1234567' };
  const both = '법인번호 · 대리인 · 대리인 연락처 · 대리인 주민번호를 나눠 넣었어요';
  for (const [text, no] of [
    ['(주)가상상사 110111-1234567\n김가상 900101-1234567 010-1234-5678', '(주)가상상사'], ['가상상사 110111-1234567\n김가상 900101-1234567 010-1234-5678', '가상상사'], ['(주)가상상사 / 110111-1234567 / 김가상 / 900101-1234567 / 010-1234-5678', '(주)가상상사'],
    ['가상상사 주식회사\n110111-1234567\n김가상\n900101-1234567\n010-1234-5678', '가상상사 주식회사'], ['(주)가상상사\t110111-1234567\t김가상\t900101-1234567\t010-1234-5678', '(주)가상상사'], ['(주)가상상사 1101111234567 김가상 010-1234-5678 9001011234567', '(주)가상상사'],
    ['김가상 900101-1234567 010-1234-5678\n(주)가상상사 110111-1234567', '(주)가상상사'], ['(주)가상상사 법인번호 110111-1234567\n김가상 900101-1234567 010-1234-5678', '(주)가상상사'], ['(주)가상상사 110111-1234567\n이름: 김가상\n주민번호: 900101-1234567\n연락처: 010-1234-5678', '(주)가상상사'],
  ]) for (const at of ['name', 'rrn', 'agent']) assert.deepEqual([putsOf(text, CORP, at), plan(text, CORP, at).lines], [all, [both, `이 글은 못 넣었어요: ${no}`]], `${at} ${text}`);
  // 회사의 것이라고 적은 것은 손님 칸이에요
  assert.deepEqual(putsOf('상호: (주)가상상사\n법인번호: 110111-1234567\n김가상 900101-1234567 010-1234-5678', CORP), { name: '(주)가상상사', ...all });
  assert.deepEqual(putsOf('(주)가상상사 110111-1234567 전화 02-123-4567 서울시 가상구 가상로 12\n김가상 900101-1234567 010-1234-5678', CORP), { phone: '02-123-4567', addr: '서울시 가상구 가상로 12', ...all });
  assert.deepEqual(putsOf('(주)가상상사 110111-1234567 대표번호 02-123-4567\n김가상 900101-1234567 010-1234-5678', CORP).agent, '김가상');
  // 누가 대표인지 모르거나 손님 것이라고 적혀 있으면 그대로예요
  for (const text of ['(주)가상상사 110111-1234567\n김가상 900101-1234567\n이시험 800101-2234567', '고객명: 김가상\n주민번호: 900101-1234567\n(주)가상상사 110111-1234567', '(주)가상상사 110111-1234567\n900101-1234567']) assert.ok(!((plan(text, CORP) || { puts: [] }).puts.some(([key]) => key === 'agent')), text);
  // 개인이면 지금처럼 손님 본인이에요
  assert.deepEqual(putsOf('(주)가상상사 110111-1234567\n김가상 900101-1234567 010-1234-5678'), { name: '김가상', phone: '010-1234-5678', rrn: '900101-1234567' });
});

test('손님 글: 구분이 법인인데 사람의 주민번호가 오면 대표의 글일 때 할 일도 말해요. 그 말대로 하면 들어가요', () => {
  const text = '김가상 900101-1234567 010-1234-5678';
  const got = plan(text, CORP);
  assert.equal(got.lines.at(-1), '구분이 법인이라 주민번호 칸이 없어요. 대표의 글이면 대리인 칸에 붙이고, 아니면 구분을 바꾸고 다시 붙여 주세요');
  assert.deepEqual(putsOf(text, { ...CORP, ...Object.fromEntries(got.puts) }, 'agent'), { agent: '김가상', agent_phone: '010-1234-5678', agent_rrn: '900101-1234567' });
});

test('손님 글: 대리인 칸에 붙인 다른 사람의 글은 대리인 것이에요', () => {
  const kid = { kind: '미성년자', name: '이가상', phone: '010-1234-5678', rrn: '100101-3234567' };
  const dad = '김가상 010-1234-5678 800101-1234567';
  const agent = [['agent', '김가상'], ['agent_phone', '010-1234-5678'], ['agent_rrn', '800101-1234567']];
  assert.deepEqual(plan(dad, kid, 'agent'), { puts: agent, lines: ['대리인 · 대리인 연락처 · 대리인 주민번호를 나눠 넣었어요'] });
  assert.deepEqual(plan(dad, { ...kid, name: '', phone: '' }, 'agent_phone').puts, agent, '주민번호가 달라요');
  assert.deepEqual(plan('이름: 이가상\n대리인: 김가상(부) 010-9876-5432', kid, 'agent').puts, [['agent', '김가상'], ['agent_rel', '부'], ['agent_phone', '010-9876-5432']], '대리인이라고 적혀 있으면 그대로예요');
  assert.deepEqual(plan('김가상 010-9876-5432', kid, 'agent').puts, [['agent', '김가상'], ['agent_phone', '010-9876-5432']], '주민번호가 없어도 이름이 달라요');
  // 부모의 글을 먼저 붙여도 돼요: 어른의 주민번호는 미성년자의 것이 아니에요. 법인번호는 나이가 아니에요
  assert.deepEqual(plan(dad, { kind: '미성년자' }, 'agent').puts, agent);
  assert.deepEqual(plan('법인명: 가상법인\n법인번호: 110111-1234567', { kind: '법인' }, 'agent').puts, [['name', '가상법인'], ['rrn', '110111-1234567']]);
  // 손님을 아직 안 적었고 주민번호가 없어도 대리인 칸에 붙인 글은 대리인 것이에요. 이름 곁의 모 · 부는 관계예요
  assert.deepEqual(plan('김가상 010-9876-5432', MINOR, 'agent').puts, [['agent', '김가상'], ['agent_phone', '010-9876-5432']]);
  assert.deepEqual(plan('이름: 김가상\n연락처: 010-9876-5432', MINOR, 'agent_phone').puts, [['agent', '김가상'], ['agent_phone', '010-9876-5432']]);
  for (const [text, rel] of [['김가상 모 010-9876-5432', '모'], ['김가상 엄마 010-9876-5432', '엄마'], ['김가상 부, 010-9876-5432', '부'], ['이름: 김가상 부\n연락처: 010-9876-5432', '부'], ['김가상 아버지\n010-9876-5432', '아버지'], ['김가상(모) 010-9876-5432', '모'], ['모 김가상 010-9876-5432', '모']]) {
    for (const now of [MINOR, kid]) assert.deepEqual(putsOf(text, now, 'agent'), { agent: '김가상', agent_rel: rel, agent_phone: '010-9876-5432' }, text);
  }
  assert.deepEqual(putsOf('이가상 모 010-9876-5432', kid, 'agent'), { agent_phone: '010-9876-5432' }, '적힌 손님의 어머니예요');
  assert.deepEqual(putsOf('관계 모\n이름 김가상\n연락처 010-9876-5432', MINOR, 'agent'), { agent: '김가상', agent_rel: '모', agent_phone: '010-9876-5432' });
  for (const at of ['agent', 'name']) for (const [text, more] of [['김가상 800101-2234567 모', {}], ['김가상 800101-2234567 010-9876-5432 모', { agent_phone: '010-9876-5432' }]]) {
    assert.deepEqual(putsOf(text, MINOR, at), { agent: '김가상', agent_rel: '모', agent_rrn: '800101-2234567', ...more }, `${at} ${text}`);
  }
  assert.deepEqual(putsOf('이시험\n대리인 주민번호 800101-2234567\n관계 모', MINOR, 'agent'), { name: '이시험', agent_rel: '모', agent_rrn: '800101-2234567' });
  assert.deepEqual(putsOf('이시험 010-1111-2222 / 김가상 800101-2234567 010-9876-5432 모', MINOR), { name: '이시험', phone: '010-1111-2222', agent: '김가상', agent_rel: '모', agent_phone: '010-9876-5432', agent_rrn: '800101-2234567' });
  // 관계를 끝에 적어도요. 손님 칸에 붙이면 '김가상 손님, 어머니 전화'예요
  for (const typed of [MINOR, { ...MINOR, name: '이시험' }]) assert.deepEqual(putsOf('김가상 010-9876-5432 모', typed, 'agent'), { agent: '김가상', agent_rel: '모', agent_phone: '010-9876-5432' });
  assert.deepEqual(putsOf('김가상 010-9876-5432 모', MINOR), { name: '김가상', agent_rel: '모', agent_phone: '010-9876-5432' });
  assert.deepEqual(putsOf('이시험 010-9876-5432 모', { ...MINOR, name: '이시험' }, 'agent'), { agent_rel: '모', agent_phone: '010-9876-5432' });
  for (const text of ['보호자 모 010-9876-5432 김가상', '보호자(모) 010-9876-5432 김가상']) assert.deepEqual(putsOf(text, MINOR, 'agent'), { agent: '김가상', agent_rel: '모', agent_phone: '010-9876-5432' }, text);
  // 손님 것이라고 적혀 있거나, 어린 사람의 주민번호가 있거나, 적힌 손님과 같은 사람이면 손님의 글이에요
  for (const text of ['고객명: 이가상\n연락처: 010-1234-5678', '[가입자]\n이가상 010-1234-5678', '명의자 이가상 010-1234-5678', '이가상 010-1234-5678 100101-3234567']) assert.deepEqual(plan(text, MINOR, 'agent').puts.slice(0, 2), [['name', '이가상'], ['phone', '010-1234-5678']], text);
  for (const text of ['이가상 010-1234-5678\n일련번호 GPTEST0001', '이가상 010-1234-5678\n유심 eSIM']) assert.deepEqual(plan(text, MINOR, 'agent').puts.slice(0, 2), [['name', '이가상'], ['phone', '010-1234-5678']], '폰의 글은 손님이 써요');
  // 대화방에서 붙인 글의 보낸 사람(시험 손님)은 이름표가 아니에요. 대리인 칸에 붙인 어른의 글은 고객명이라고 적혀 있어도 대리인 것이에요
  const his = { agent: '김가상', agent_phone: '010-9876-5432', agent_rrn: '800101-1234567' };
  for (const text of ['[시험 손님] [오후 3:12] 김가상\n800101-1234567\n010-9876-5432', '2026년 12월 23일 오후 3:12, 시험 손님 : 김가상\n800101-1234567\n010-9876-5432', '고객명: 김가상\n주민번호: 800101-1234567\n연락처: 010-9876-5432']) {
    for (const now of [MINOR, CORP]) assert.deepEqual(putsOf(text, now, 'agent'), his, text);
  }
  assert.deepEqual(plan('이가상 010-1234-5678 100101-3234567', kid, 'agent').puts, []);
  assert.deepEqual(plan('이가상\n010-1234-5678\n서울 가상구 가상로 1 101동 202호', kid, 'agent').puts.map(([k]) => k), ['addr']);
  // 대리인 이름 아래에 적힌 주민번호여도 어린 사람의 것이면 손님 것이에요
  const under = rrn => `이름: 이가상\n대리인: 김가상\n주민번호: ${rrn}`;
  assert.deepEqual(plan(under('100101-3234567'), { kind: '미성년자' }).puts, [['name', '이가상'], ['rrn', '100101-3234567'], ['agent', '김가상']]);
  assert.deepEqual(plan(under('800101-1234567'), { kind: '미성년자' }).puts, [['name', '이가상'], ['agent', '김가상'], ['agent_rrn', '800101-1234567']]);
  assert.deepEqual(plan(`${under('100101-3234567')}\n손님 주민번호: 110101-3234567`, { kind: '미성년자' }).puts.filter(([k]) => k.endsWith('rrn')), [['rrn', '110101-3234567'], ['agent_rrn', '100101-3234567']], '손님 것이 따로 있으면 그대로예요');
});

test('손님 글: 구분이 미성년자면 어느 칸에 붙였든 어른의 주민번호와 그 곁의 이름 · 전화는 대리인 것이에요', () => {
  const dad = '이가상 800101-1234567 010-1234-5678';
  const kid = '김가상 120101-3234567 010-9876-5432';
  const both = { name: '김가상', phone: '010-9876-5432', rrn: '120101-3234567', agent: '이가상', agent_phone: '010-1234-5678', agent_rrn: '800101-1234567' };
  const sheet = who => who.split(' ').map((v, i) => `${['이름', '주민번호', '연락처'][i]}: ${v}`).join('\n');
  for (const at of ['name', 'rrn', 'agent']) {
    for (const text of [`${dad}\n${kid}`, `${kid}\n${dad}`, `${dad} / ${kid}`, `${sheet(dad)}\n${sheet(kid)}`, `${sheet(kid)}\n\n${sheet(dad)}`]) assert.deepEqual(putsOf(text, MINOR, at), both, `${at} ${text}`);
  }
  assert.deepEqual(putsOf(`${dad}\n${kid}\n서울 가상구 가상로 1 101동 202호\n가상은행 110-123-456789 이가상`, MINOR), { ...both, addr: '서울 가상구 가상로 1 101동 202호', bank: '가상은행', account: '110-123-456789', holder: '이가상' });
  // 부모와 아이라고 적은 글. 부모는 이름과 전화뿐이면 누구인지 몰라서 말만 해요
  assert.deepEqual(putsOf('부: 이가상 800101-1234567 010-1234-5678\n자: 김가상 120101-3234567 010-9876-5432', MINOR), { ...both, agent_rel: '부' });
  assert.deepEqual(putsOf('아이: 김가상 120101-3234567 010-9876-5432\n엄마 이가상 010-1234-5678 800101-1234567', MINOR), { ...both, agent_rel: '엄마' });
  assert.deepEqual(plan('이가상 010-1234-5678\n김가상 120101-3234567', MINOR), { puts: [['name', '김가상'], ['rrn', '120101-3234567']], lines: ['이름 · 주민번호를 나눠 넣었어요', '이 글은 못 넣었어요: 이가상 010-1234-5678'] });
  // 부모의 글만 붙였으면 왜 대리인 칸인지 말해요. 손님을 이미 적었어도 같아요
  const his = [['agent', '이가상'], ['agent_phone', '010-1234-5678'], ['agent_rrn', '800101-1234567']];
  for (const now of [MINOR, { ...MINOR, name: '김가상', rrn: '120101-3234567' }]) assert.deepEqual(plan(dad, now), { puts: his, lines: ['대리인 · 대리인 연락처 · 대리인 주민번호를 나눠 넣었어요', '어른의 주민번호라 대리인 칸에 넣었어요'] });
  assert.deepEqual(plan(dad, { ...MINOR, agent: '박가상' }).puts, [], '대리인이 다른 사람이에요');
  // 손님이라고 적힌 사람이 어른이면 구분을 잘못 고른 것일 수 있어요
  const grown = '주민번호로 보면 어른이에요. 구분을 확인해 주세요';
  assert.deepEqual(plan('고객명: 이가상\n주민번호: 800101-1234567', MINOR), { puts: [['name', '이가상'], ['rrn', '800101-1234567']], lines: ['이름 · 주민번호를 나눠 넣었어요', grown] });
  assert.deepEqual(plan(dad, { ...MINOR, name: '이가상' }).lines[1], grown, '적힌 손님과 같은 사람이에요');
  // 개인이면 그대로예요
  assert.deepEqual(putsOf(dad), { name: '이가상', phone: '010-1234-5678', rrn: '800101-1234567' });
});

test('손님 글: 은행 · 계좌 · 예금주와 대리인은 한 묶음이에요. 하나라도 다르게 적혀 있으면 어느 칸이 달라서 안 넣었는지 말해요', () => {
  const bank = '가상은행 110-123-456789 김가상';
  const no = (what, all) => `${what} 적힌 것과 달라서 ${all} 넣지 않았어요. ${what.slice(0, -1)} 칸을 비우고 다시 붙여 주세요`;
  assert.deepEqual(plan(`${KIM}\n${bank}`, { bank: '나상은행' }).lines, ['이름 · 전화 · 주민번호 · 주소를 나눠 넣었어요', no('은행이', '계좌를'), '이 글은 못 넣었어요: 은행 가상은행, 계좌 110-123-456789, 예금주 김가상']);
  assert.deepEqual(plan(bank, { bank: '가상은행' }).puts, [['account', '110-123-456789'], ['holder', '김가상']]);
  assert.deepEqual(plan(bank, { bank: '가상은행', holder: '이가상' }), { puts: [], lines: [no('예금주가', '계좌를'), '이 글은 못 넣었어요: 계좌 110-123-456789, 예금주 김가상'] });
  assert.deepEqual(plan(bank, { bank: '나상은행', holder: '이가상' }).lines[0], no('은행 · 예금주가', '계좌를'));
  assert.deepEqual(plan(bank, { account: '110123456789', holder: '김 가상' }).puts, [['bank', '가상은행']]);
  const dad = '대리인: 김가상(부) 010-1234-5678';
  assert.deepEqual(plan(dad, { ...MINOR, agent: '이가상' }), { puts: [], lines: [no('대리인이', '대리인을'), '이 글은 못 넣었어요: 대리인 김가상, 관계 부, 대리인 연락처 010-1234-5678'] });
  assert.deepEqual(plan(dad, { ...MINOR, agent: '김가상' }).puts, [['agent_rel', '부'], ['agent_phone', '010-1234-5678']]);
  assert.deepEqual(plan(dad, { ...MINOR, agent: '김가상', agent_phone: '010-9876-5432' }).lines[0], no('대리인 연락처가', '대리인을'));
});

test('손님 글: 같은 은행 · 같은 사이를 다르게 적은 것은 다른 것이 아니에요', () => {
  for (const [typed, text] of [['국민', '국민은행'], ['국민은행', '국민'], ['KB국민은행', '국민'], ['카카오', '카카오뱅크'], ['카뱅', '카카오뱅크'], ['토스', '토스뱅크'], ['NH농협', '농협은행'], ['신한 은행', '신한은행'], ['국민은행(급여)', '국민은행']]) {
    assert.deepEqual(Object.keys(putsOf(`${text} 110-123-456789 김가상`, { bank: typed })), ['account', 'holder'], typed);
  }
  assert.deepEqual(putsOf('신한은행 110-123-456789 김가상', { bank: '국민' }), {});
  for (const [typed, rel] of [['모', '엄마'], ['엄마', '모'], ['어머니', '모친'], ['부', '아빠'], ['아버지', '부']]) assert.deepEqual(putsOf(`대리인: 김가상(${rel}) 010-1234-5678`, { ...MINOR, agent_rel: typed }), { agent: '김가상', agent_phone: '010-1234-5678' }, typed);
  assert.deepEqual(putsOf('대리인: 김가상(엄마) 010-1234-5678', { ...MINOR, agent_rel: '부' }), {});
});

test('손님 글: 신청한 사람보다 개통할 사람이 손님이에요. 임시번호 · 희망 번호 · 전화번호로 만든 계좌는 손님의 전화가 아니에요', () => {
  const kim = { name: '김가상', phone: '010-1234-5678', rrn: '800101-1234567' };
  for (const text of ['신청자: 이시험 010-9876-5432\n개통자: 김가상 800101-1234567 010-1234-5678', '신청인 이시험 010-9876-5432 / 명의자 김가상 800101-1234567 010-1234-5678', '신청자: 이시험\n연락처: 010-9876-5432\n가입자: 김가상\n주민번호: 800101-1234567\n연락처: 010-1234-5678']) assert.deepEqual(putsOf(text), kim, text);
  for (const text of ['신청자: 김가상 800101-1234567 010-1234-5678', '신청자/가입자: 김가상 800101-1234567 010-1234-5678', '신청자: 김가상 800101-1234567 010-1234-5678\n명의자 본인']) assert.deepEqual(putsOf(text), kim, text);
  for (const word of ['임시번호', '임시 번호', '임시번호:', '안심번호']) assert.deepEqual(plan(`김가상\n${word} 010-9876-5432\n주민번호 900101-1234567`), { puts: [['name', '김가상'], ['rrn', '900101-1234567']], lines: ['이름 · 주민번호를 나눠 넣었어요', `이 글은 못 넣었어요: ${word.replace(/[ :]/g, '')}: 010-9876-5432`] }, word);
  assert.deepEqual(plan('김가상 010-1234-5678\n경기도 가상시 가상로 12 101동 1203호, 010 끝번호 1234 희망'), { puts: [['name', '김가상'], ['phone', '010-1234-5678'], ['addr', '경기도 가상시 가상로 12 101동 1203호']], lines: ['이름 · 전화 · 주소를 나눠 넣었어요', '이 글은 못 넣었어요: 010 끝번호 1234 희망'] });
  for (const at of ['bank', 'account', 'holder']) assert.deepEqual(plan('기업은행 010-1234-5678 김가상', {}, at), { puts: [['bank', '기업은행'], ['account', '010-1234-5678'], ['holder', '김가상']], lines: ['은행 · 계좌 · 예금주를 나눠 넣었어요'] });
  assert.deepEqual(putsOf('기업은행 010-1234-5678 김가상'), { name: '김가상', phone: '010-1234-5678' }, '손님 칸에서는 전화예요');
});

test('손님 글: 임시 · 안심번호가 한 줄 가운데 있어도 뒤에 적은 주민번호와 주소까지 넣어요. 그 번호는 전화 칸에 안 넣어요', () => {
  const HOME = '서울시 가상구 가상로 12';
  const not = no => `이 글은 못 넣었어요: ${no}`;
  for (const gap of [' ', ' / ', '/', ', ', '\t', ' | ', ' · ', '\n']) {
    assert.deepEqual(plan(['김가상', '안심번호 0504-1234-5678', HOME].join(gap)), { puts: [['name', '김가상'], ['addr', HOME]], lines: ['이름 · 주소를 나눠 넣었어요', not('안심번호: 0504-1234-5678')] }, gap);
    for (const number of ['010-9876-5432', '01098765432', '010 9876 5432']) {
      assert.deepEqual(plan(['김가상', '010-1234-5678', `임시번호 ${number}`, '900101-1234567', HOME].join(gap)), {
        puts: [['name', '김가상'], ['phone', '010-1234-5678'], ['rrn', '900101-1234567'], ['addr', HOME]], lines: ['이름 · 전화 · 주민번호 · 주소를 나눠 넣었어요', not(`임시번호: ${number}`)],
      }, `${gap} ${number}`);
    }
  }
  for (const text of [`고객명\t연락처\t주소\n김가상\t안심번호 0504-1234-5678\t${HOME}`, `이름\t김가상\t안심번호\t0504-1234-5678\t주소\t${HOME}`, `이름: 김가상\n연락처: 안심번호 0504-1234-5678\n주소: ${HOME}`]) assert.deepEqual(putsOf(text), { name: '김가상', addr: HOME }, text);
  for (const text of [`김가상 010-1234-5678 (안심번호 0504-1234-5678) ${HOME}`, `김가상 010-1234-5678 안심번호(0504-1234-5678) ${HOME}`, `안심 전화번호: 0504-1234-5678 / 김가상 / 010-1234-5678 / ${HOME}`]) assert.deepEqual(plan(text), { puts: [['name', '김가상'], ['phone', '010-1234-5678'], ['addr', HOME]], lines: ['이름 · 전화 · 주소를 나눠 넣었어요', not('안심번호: 0504-1234-5678')] }, text);
  assert.deepEqual(putsOf('대리인 이시험 임시번호 010-1111-2222 010-9876-5432', MINOR), { agent: '이시험', agent_phone: '010-9876-5432' });
  assert.equal(plan('안심번호 0504-1234-5678', {}, 'phone'), null, '그 번호만 붙이면 그 칸에 그대로 들어가요');
});

test('손님 글: 앞자리와 뒷자리를 말로 나눠 적은 주민번호도 주민번호 칸에 넣어요', () => {
  for (const id of SPLIT_IDS.filter(x => !x.includes('*'))) {
    assert.deepEqual(putsOf(`김가상님 ${id} 입니다`), { name: '김가상', rrn: '900101-1234567' }, id);
    assert.deepEqual(putsOf(`${id}\n김가상 010-1234-5678`), { name: '김가상', phone: '010-1234-5678', rrn: '900101-1234567' }, id);
  }
  // 뒷자리라는 말이 없는 요 몇 해의 날짜는 개통일일 수 있어요
  for (const day of ['2025-12-01', '25년 12월 1일', '2022-12-01']) assert.deepEqual(putsOf(`김가상 010-1234-5678 개통일 ${day} 3234567`), { name: '김가상', phone: '010-1234-5678' }, day);
  // 생일 다음의 갤럭시 일련번호는 뒷자리가 아니에요. 시트에서는 머리글이 말해요
  assert.deepEqual(putsOf('김가상 900101\n일련번호 7654321'), { name: '김가상', serial: '7654321' });
  assert.deepEqual(putsOf('이름\t생년월일\t일련번호\t연락처\n김가상\t900101\t1234567\t010-1234-5678'), { name: '김가상', phone: '010-1234-5678', serial: '1234567' });
});

test('손님 글: 구분이 개인이면 가상상사 대표도 손님 본인이에요', () => {
  const text = '가상상사 대표 김가상 800101-1234567 010-1234-5678';
  assert.deepEqual(plan(text), { puts: [['name', '김가상'], ['phone', '010-1234-5678'], ['rrn', '800101-1234567']], lines: ['이름 · 전화 · 주민번호를 나눠 넣었어요', '이 글은 못 넣었어요: 가상상사'] });
  assert.deepEqual(putsOf(text, CORP), { agent: '김가상', agent_phone: '010-1234-5678', agent_rrn: '800101-1234567' });
  assert.deepEqual(putsOf('상호: 가상상사\n대표: 김가상 800101-1234567 010-1234-5678'), { name: '가상상사' }, '회사가 손님이면 구분을 바꾸라고 해요');
  assert.deepEqual(plan('보호자 김가상 800101-1234567 010-1234-5678').puts, []);
});

test('손님 글 되돌리기: 이번에 넣은 칸만 비우고, 그 뒤에 손으로 고친 칸은 그대로 둬요', () => {
  const puts = [['name', '김가상'], ['phone', '010-1234-5678'], ['rrn', '900101-1234567']];
  assert.deepEqual(E.customerUndo(puts, { name: '김가상', phone: '010-1234-5678', rrn: '900101-1234567' }), { keys: ['name', 'phone', 'rrn'], line: '넣은 칸을 비웠어요' });
  assert.deepEqual(E.customerUndo(puts, { name: '김가상희', phone: '010-1234-5678', rrn: '' }), { keys: ['phone'], line: '넣은 칸을 비웠어요. 이름 · 주민번호는 그 뒤에 고쳐서 그대로 뒀어요' });
  assert.deepEqual(E.customerUndo(puts.slice(0, 1), { name: '이가상' }), { keys: [], line: '이름은 그 뒤에 고쳐서 그대로 뒀어요' });
});

test('조사: 받침을 보고 붙여요', () => {
  assert.deepEqual(['이름', '전화', 'eSIM'].map(w => E.josa(w, '을', '를')), ['을', '를', '을(를)']);
  assert.deepEqual(['가상거래처', '가상통신', '가상물', 'ABC', '2'].map(w => E.josa(w, '으로', '로')), ['로', '으로', '로', '(으)로', '(으)로']);
});

// ───────── 진짜 app.js 를 가짜 화면에 ─────────

const FX = JSON.parse(fs.readFileSync(new URL('./sales-fixture.json', import.meta.url), 'utf8'));
const page = fakePage();
page.body.append(page.doc.createElement('div'));
page.body.firstChild.setAttribute('id', 'app');
/** 서버에 있는 번호들. */
let known = [];
let session = null;
/** 시험마다 바꾸는 답: 'POST /lookup' → 함수. */
let more = {};
const LISTS = {
  role: 'office', suppliers: [{ supplier_id: 1, name: '가상거래처', default_carrier: 'SKT' }], carriers: ['SKT', 'KT', 'LG U+', '자급제'], receive_methods: ['parcel', 'direct'],
  places: [{ place_id: 1, name: '가상1호점' }], work: { working: true, place_id: 1, place_name: '가상1호점', store: '가상1호점', guess: false, unmapped: false, source: 'live', as_of: 1 }, default_place_id: 1, names: [],
};
const ok = data => ({ status: 200, data });
const unitOf = number => ({
  unit_id: 100 + known.indexOf(number), batch_id: 'b-1', number, state: 'stock', model: { model_id: 7, model_name: 'SM-S942N_256G', pet_name: '갤럭시 S26 256G', colour: '블랙', release_price: 1000000 }, carrier: 'SKT', place_id: 1,
  place_name: '가상1호점', in_date: '2026-12-01', supplier: { supplier_id: 1, name: '가상거래처' }, supplier_name: '가상거래처', cost: 700000, cost_auto: false, payment: null, photos: [], events: [], defect: false,
});
const pcServer = (method, path, body) => {
  const key = `${method} ${path.split('?')[0]}`;
  if (more[key]) return more[key](body, path);
  if (key === 'GET /session') return session ? ok(session) : { status: 401, data: { error: { code: 'unauthorized', message: '로그인해 주세요' } } };
  if (key === 'POST /lookup') return ok({ results: body.numbers.map(query => ({ query, units: known.includes(query) ? [unitOf(query)] : [] })) });
  if (key === 'GET /intake/lists') return ok(LISTS);
  if (key === 'GET /lists') return ok({ carriers: LISTS.carriers, receive_methods: LISTS.receive_methods, payment_methods: ['계좌'], places: LISTS.places });
  if (key === 'POST /intake/read') return ok({ rows: body.rows.map(r => ({ brand: r.brand, number: r.number, verdict: 'new', message: null, where: null, group: null, model: null, how: null, candidates: [], suggest: null, kind_warn: false, split: null })) });
  if (key === 'GET /batches') return ok({ rows: [], batches: [], pending_count: 0, next: null });
  if (key === 'GET /cost-wait') return ok({ total: 0, groups: [] });
  if (key === 'GET /checks') return ok({ open_count: 0, checks: [] });
  if (key === 'POST /session/active') return ok({});
  if (key === 'GET /sales/data') return ok({ id: 1, snap: FX.snap });
  if (key === 'GET /sales/admin') return ok({ rev: 1, values: FX.admin });
  if (key === 'GET /slips/lists') return ok({ agencies: { S: ['가상대리점'], K: [], L: [] }, routes: [], as: null });
  if (key === 'GET /slips/serial') return ok({ n: path.split('n=')[1], stock: { state: 'stock', place_name: '가상1호점', here: true }, out: null, dup: null, shape: null });
  if (key === 'POST /login') return ok({ status: 'ok' });
  return { status: 404, data: { error: { code: 'not_found', message: '가짜 서버에 없는 주소예요' } } };
};
page.server = pcServer;
await import('../app.js');
await page.settle();

const PEOPLE = { office: { role: 'office', name: '김가상', display: '김가상' }, admin: { role: 'admin', name: '사장', display: '사장' }, staff: { role: 'staff', name: '박가상', display: '박가상' } };
/** 그 역할로 로그인해 그 메뉴를 열어요. */
async function enter(role, hash, numbers = []) {
  known = numbers;
  more = {};
  sessionStorage.removeItem('gp.pc.intake');
  // 앞 사람의 화면이 떠 있으면 로그아웃부터 해요(세션이 끝났다는 답을 받은 것처럼)
  page.win.dispatchEvent(new Event('gp-logout'));
  session = { ...PEOPLE[role], notices: [], server_version: 't', now: Date.now() };
  globalThis.location.hash = hash;
  await page.settle();
  await page.click(page.button('관리자'));
  await page.write(page.$('#login-admin-pin'), '가상비밀');
  page.fire(page.$('form.login'), 'submit');
  await page.settle();
  await page.ring(5000);
  assert.ok(page.$('.shell'), '로그인이 안 됐어요');
  page.calls.length = 0;
}
/** 커서를 글 칸이 아닌 곳에 둬요. */
const away = () => { page.doc.activeElement.blur(); return page.body; };
const listed = () => page.$$('tr[data-row] .number').map(n => n.textContent);
const headed = () => page.$$('.lookup-results h3').map(n => n.textContent);
const tellings = () => page.toasts();
/** 이 PC의 기억에 남은 글. 로그인한 때와 제비뽑은 수(gp.pc.auth · active)는 빼요: 숫자가 길어서 가끔 '5678'이 들어 있어요. */
const stored = () => `${sessionStorage.dump()}\n${localStorage.dump()}`.replace(/(gp\.pc\.(?:auth|active))\n[\d.-]+/g, '$1');

test('찍기: 서버에 있는 번호면 [번호 찾기]로 가요. 커서가 있던 단추는 안 눌려요', async () => {
  await enter('office', '#stocktakes', [APPLE]);
  let pushed = 0;
  const btn = page.doc.createElement('button');
  btn.addEventListener('click', () => { pushed += 1; });
  page.$('.view-body').append(btn);
  btn.focus();
  page.scan(`S${APPLE}`);
  await page.settle();
  assert.equal(pushed, 0, '찍개의 Enter가 단추를 눌렀어요');
  assert.equal(page.hash(), `#lookup/${APPLE}`);
  assert.deepEqual(headed(), [APPLE]);
  assert.deepEqual(tellings(), ['찍은 번호를 [번호 찾기]에서 찾았어요']);
});

test('찍기: 서버에 없는 번호면 [입고하기] 목록에 올려요. 넣는 것은 사람이 해요', async () => {
  await enter('admin', '#stocktakes', [APPLE]);
  away();
  page.scan('ㅎㅔㅅㄷㄴㅅ0002');
  await page.settle();
  assert.equal(page.hash(), '#intake');
  assert.deepEqual(listed(), ['GPTEST0002']);
  assert.deepEqual(page.posts('/intake'), []);
  assert.deepEqual(tellings(), ['서버에 없는 번호라 [입고하기] 목록에 올렸어요. [입고 완료]를 눌러야 들어가요']);
});

test('찍기: 직원은 서버에 묻지 않고 늘 [입고하기]예요', async () => {
  await enter('staff', '#myslips', [APPLE]);
  away();
  page.scan(APPLE);
  await page.settle();
  assert.equal(page.hash(), '#intake');
  assert.deepEqual(listed(), [APPLE]);
  assert.deepEqual(page.posts('/lookup'), [], '직원이 번호 찾기 주소를 불렀어요');
});

test('찍기: 번호가 아닌 것을 찍으면 그 자리에서 무엇인지 말하고 옮기지 않아요', async () => {
  await enter('office', '#stocktakes', []);
  away();
  page.scan(IMEI);
  page.scan(EAN);
  await page.settle();
  assert.equal(page.hash(), '#stocktakes');
  assert.deepEqual(tellings(), ['IMEI예요. 일련번호 바코드를 찍어 주세요', '상품 바코드예요. 일련번호 바코드를 찍어 주세요']);
});

test('찍기: 번호인지 모르는 글이라도 서버에 있으면 그 폰을 찾아요. 없으면 못 읽었다고 하고, 직원은 묻지 않아요', async () => {
  await enter('office', '#stocktakes', ['C8PTESTSN012']);
  away();
  page.scan('C8PTESTSN012');
  await page.settle();
  assert.equal(page.hash(), '#lookup/C8PTESTSN012');
  await enter('office', '#stocktakes', []);
  away();
  page.scan('C8PTESTSN012');
  await page.settle();
  assert.equal(page.hash(), '#stocktakes');
  assert.deepEqual(tellings(), ['번호를 못 읽었어요. 일련번호 바코드를 찍어 주세요']);
  await enter('staff', '#myslips', ['C8PTESTSN012']);
  away();
  page.scan('C8PTESTSN012');
  await page.settle();
  assert.deepEqual([page.hash(), page.posts('/lookup')], ['#myslips', []]);
  assert.deepEqual(tellings(), ['번호를 못 읽었어요. 일련번호 바코드를 찍어 주세요']);
});

test('찍기: [번호 찾기]에서는 없는 번호도 그 자리에서 찾아요(못 찾음으로 나와요). 앞에 찾은 번호 아래에 더해요', async () => {
  await enter('office', `#lookup/${APPLE}`, [APPLE]);
  away();
  page.scan('GPTEST0002');
  await page.settle();
  assert.deepEqual([headed(), page.$('#lookup-text').value], [[APPLE, 'GPTEST0002'], `${APPLE}\nGPTEST0002\n`]);
  // 같은 것을 또 찍어도 한 번이고, 통째로 바꾸려면 칸을 비우거나 고른 채 붙여요
  page.scan(APPLE);
  await page.settle();
  assert.deepEqual(headed(), [APPLE, 'GPTEST0002']);
  await search('1234567');
  assert.deepEqual(headed(), ['1234567']);
  // 빈 칸이면 지금처럼 주소로 옮겨요(새로 고쳐도 남아요)
  await enter('office', '#lookup', [APPLE]);
  away();
  page.scan(APPLE);
  await page.settle();
  assert.deepEqual([page.hash(), headed(), page.doc.activeElement.id], [`#lookup/${APPLE}`, [APPLE], 'lookup-text']);
});

test('찍기: [번호 찾기]에 찍거나 붙여도 뺀 체크 · 손으로 적던 번호 · 앞에 찾은 번호가 그대로예요', async () => {
  await enter('office', `#lookup/1234567,${APPLE}`, ['1234567', APPLE, APPLE2]);
  await tick('1234567');
  away();
  page.scan(APPLE2);
  await page.settle();
  assert.deepEqual([headed(), ticked()], [['1234567', APPLE, APPLE2], [APPLE, APPLE2]]);
  page.$('#lookup-text').focus();
  page.hand('7654320');
  await page.paste('7654321\n합계', away());
  assert.deepEqual([headed(), ticked()], [['1234567', APPLE, APPLE2, '7654320', '7654321'], [APPLE, APPLE2]]);
  assert.deepEqual(tellings(), ['번호가 없는 줄 1개는 뺐어요']);
});

test('찍기: 다른 화면에서 이어 찍으면 [번호 찾기]에 차례로 쌓여요. 옛 번호처럼 모양을 모르는 것도 안 빠져요', async () => {
  const three = ['C8PTESTSN012', APPLE, APPLE2];
  await enter('office', '#stocktakes', three);
  away();
  for (const n of three) {
    page.scan(n);
    await page.settle();
    await page.ring(400);
  }
  assert.deepEqual([headed(), page.doc.activeElement.id], [three, 'lookup-text']);
  assert.deepEqual(tellings(), ['찍은 번호를 [번호 찾기]에서 찾았어요']);
});

test('사람 손: 천천히 친 글자와 Enter · Ctrl+… · 글 칸 안의 타자는 그대로예요', async () => {
  await enter('office', '#lookup', [APPLE]);
  const box = page.$('#lookup-text');
  box.focus();
  page.hand('1234567\n');
  assert.equal(box.value, '1234567\n');
  let pushed = 0;
  const btn = page.doc.createElement('button');
  btn.addEventListener('click', () => { pushed += 1; });
  page.$('.view-body').append(btn);
  btn.focus();
  page.hand('1234567\n');
  assert.equal(pushed, 1, '사람이 누른 Enter를 막았어요');
  assert.ok(!page.key('v', 5, { ctrlKey: true }).defaultPrevented);
  await page.settle();
  assert.equal(page.hash(), '#lookup');
  assert.deepEqual(page.toasts(), []);
});

const HERE = '여기서는 찍은 번호를 쓰지 않아요. [입고하기]에서 찍어 주세요';
const CLOSE_FIRST = '창을 닫은 뒤 찍어 주세요';

test('찍기: 창이 떠 있으면 그 창의 단추도 안 누르고 아무 데도 안 가요. 창부터 닫으라고 해요', async () => {
  await enter('office', '#stocktakes', [APPLE]);
  const { askYes } = await import('../dom.js');
  let said = null;
  askYes('정말요?').then(v => { said = v; });
  page.button('예').focus();
  page.scan(APPLE);
  await page.settle();
  assert.equal(said, null, '찍개가 [예]를 눌렀어요');
  assert.equal(page.hash(), '#stocktakes');
  assert.deepEqual(tellings(), [CLOSE_FIRST]);
  await page.click(page.button('아니요'));
});

test('찍기: 저장 안 한 줄이 있으면 묻지도 옮기지도 않아요', async () => {
  await enter('admin', '#suppliers', [APPLE]);
  more['GET /suppliers'] = () => ok({ suppliers: [{ supplier_id: 1, name: '가상거래처', default_carrier: 'SKT', default_payment: null, active: true, cost_rule: 'manual' }] });
  globalThis.location.hash = '#today';
  await page.settle();
  globalThis.location.hash = '#suppliers';
  await page.settle();
  await page.write(page.$('input[data-field="name"]'), '가상거래처2');
  assert.ok(page.$('tr.dirty'), '고친 줄이 없어요');
  away();
  page.scan(APPLE);
  await page.settle();
  assert.equal(page.hash(), '#suppliers');
  assert.equal(page.dialog(), null);
  assert.deepEqual(tellings(), [HERE]);
});

test('찍기: 아직 [넣기]를 안 누른 입고가가 있어도 그 화면을 떠나지 않아요', async () => {
  await enter('office', '#stocktakes', [APPLE]);
  more['GET /cost-wait'] = () => ok({ total: 1, groups: [{ supplier: { supplier_id: 1, name: '가상거래처' }, in_date: '2026-12-01', batch_id: 'b-1', model: null, units: [{ unit_id: 1, brand: 'apple', number: APPLE2, carrier: 'SKT' }] }] });
  globalThis.location.hash = '#cost';
  await page.settle();
  await page.write(page.$('.cost-group input.money'), '900000');
  away();
  page.scan(APPLE);
  await page.settle();
  assert.equal(page.hash(), '#cost');
  assert.deepEqual(tellings(), [HERE]);
});

test('찍기: 적어 두고 아직 안 보낸 것이 있는 화면은 어디든 안 떠나고, 적은 것도 그대로예요', async () => {
  const batch = {
    batch_id: 'b-1', state: 'pending', place: { place_id: 1, name: '가상1호점' }, registered_by: '김가상', registered_at: 0, in_date: '2026-12-01',
    declared_count: 1, unit_count: 1, count_reason: null, supplier: null, supplier_name: null, receive_method: 'parcel', tracking_no: null, payment: null, payment_own: false, note: null, marks: {}, flags: [],
    units: [{ ...unitOf(APPLE2), app_model: null, model_source: 'new', cost: null, note: null, read: 'scan', original_number: null, removed_reason: null }],
    events: [], confirm_blockers: ['cost'], last_costs: [], pk_done_at: null, pk_done_by: null, mine: false,
  };
  const seen = { add: 1, batches: 1, skipped: {}, bad_rows: [], by_place: [], need_home: false, new_model_names: [], new_colours: 0, stores_unknown: [{ store: '가상출고처', count: 1 }], new_suppliers: [], carriers_unknown: [], ready: false, plan: 'p-1' };
  const places = () => ok({ places: [{ place_id: 1, name: '가상1호점', active: true }] });
  for (const [role, hash, answers, sel, text, open] of [
    ['staff', '#consult', {}, '#slip-cust-name', '김가상', () => page.click(page.button('접수'))],
    ['office', '#cost', { 'GET /cost-wait': () => ok({ total: 0, groups: [] }) }, '#cost-paste', '메모'],
    ['office', '#batch/b-1', { 'GET /batches/b-1': () => ok(batch), 'GET /suppliers': () => ok({ suppliers: [] }) }, 'input[data-model]', '900000'],
    ['admin', '#models', { 'GET /models': () => ok({ model_names: [] }) }, '#models-paste', '가상폰'],
    ['admin', '#salesdata', {
      'GET /places': places, 'GET /price-tables': () => ok({ tables: [] }), 'GET /price/conf': () => ok({ v: 1, store_region: {}, matches: [], extra: [], conds: [{ name: '할부', car: '', agency: '', typ: 'all', add: 50000, memo: '' }] }),
    }, 'input.pv-memo', '적던 메모'],
    ['admin', '#pkimport', { 'GET /places': places, 'GET /pk-import': () => ok({ imports: [] }), 'POST /pk-import/preview': () => ok(seen) }, '#pk-store-0', '1', async () => {
      page.$('#pk-file').files = [{ name: 'pk.xlsx', arrayBuffer: async () => new Uint8Array([1]).buffer }];
      page.fire(page.$('#pk-file'), 'change');
      await page.settle();
    }],
  ]) {
    await enter(role, '#today', [APPLE]);
    Object.assign(more, answers);
    globalThis.location.hash = hash;
    await page.settle();
    if (open) await open();
    assert.ok(page.$(sel), `${hash}에 ${sel} 칸이 없어요`);
    if (page.$(sel).tag === 'select') await page.choose(page.$(sel), text);
    else await page.write(page.$(sel), text);
    away();
    page.calls.length = 0;
    page.scan(APPLE);
    await page.settle();
    assert.deepEqual([page.hash(), tellings(), page.posts('/lookup')], [hash, [hash === '#consult' ? '일련번호 칸을 누르고 찍어 주세요' : HERE], []], hash);
    assert.equal(page.$(sel).value, text, hash);
  }
  const { priceDraftClear } = await import('../view-price.js');
  priceDraftClear();
});

test('찍기: 답을 기다리는 사이 글 칸을 눌렀거나 무엇을 적기 시작했으면 옮기지 않아요', async () => {
  const group = { supplier: { supplier_id: 1, name: '가상거래처' }, in_date: '2026-12-01', batch_id: 'b-1', model: null, units: [{ unit_id: 1, brand: 'apple', number: APPLE2, carrier: 'SKT' }] };
  for (const start of [() => page.$('#cost-paste').focus(), async () => { await page.write(page.$('.cost-group input.money'), '900000'); away(); }]) {
    await enter('office', '#today', [APPLE]);
    more['GET /cost-wait'] = () => ok({ total: 1, groups: [group] });
    globalThis.location.hash = '#cost';
    await page.settle();
    let go;
    const wait = new Promise(done => { go = done; });
    more['POST /lookup'] = async (body, path) => { await wait; delete more['POST /lookup']; return pcServer('POST', path, body); };
    away();
    page.scan(APPLE);
    await page.settle();
    await start();
    go();
    await page.settle();
    assert.deepEqual([page.hash(), tellings()], ['#cost', [HERE]]);
  }
});

test('찍기: 답을 기다리는 사이 로그아웃하면 그만둬요. 다음 사람의 화면을 옮기지 않아요', async () => {
  await enter('office', '#stocktakes', [APPLE]);
  let go;
  const wait = new Promise(done => { go = done; });
  more['POST /lookup'] = async (body, path) => { await wait; return ok({ results: body.numbers.map(query => ({ query, units: [unitOf(query)] })) }); };
  away();
  page.scan(APPLE);
  await page.settle();
  await enter('admin', '#stocktakes', [APPLE]);
  go();
  await page.settle();
  assert.deepEqual([page.hash(), tellings()], ['#stocktakes', []]);
});

test('찍기: 잠긴 칸(복사하라고 띄운 글)에 커서가 있으면 글을 적는 것이 아니라서 그대로 찾아요', async () => {
  await enter('office', '#stocktakes', [APPLE]);
  const box = page.doc.createElement('textarea');
  box.readOnly = true;
  page.$('.view-body').append(box);
  box.focus();
  page.scan(APPLE);
  await page.settle();
  assert.equal(page.hash(), `#lookup/${APPLE}`);
});

test('찍기: 상담을 적는 중이면 안 옮겨요. 아직 아무것도 안 고른 [상담]은 직원의 첫 화면이라 [입고하기]로 가요', async () => {
  await enter('staff', '#consult');
  away();
  page.scan(APPLE);
  await page.settle();
  assert.equal(page.hash(), '#intake');
  globalThis.location.hash = '#consult';
  await page.settle();
  await page.write(page.$('#devq'), FX.snap.car.SKT.devs[0][1]);
  page.$('#devq').blur();
  await page.settle();
  away();
  await page.ring(5000);
  page.scan(APPLE2);
  await page.settle();
  assert.equal(page.hash(), '#consult');
  assert.deepEqual(tellings(), [HERE]);
});

test('찍기: [입고하기]에 창이 떠 있으면 창부터 닫으라고 해요(그 화면도 창이 떠 있으면 안 들어요)', async () => {
  await enter('office', '#intake');
  const { askYes } = await import('../dom.js');
  askYes('정말요?');
  page.button('예').focus();
  page.scan(APPLE);
  await page.settle();
  assert.ok(page.dialog(), '창이 닫혔어요');
  assert.deepEqual(listed(), []);
  assert.deepEqual(tellings(), ['창을 닫은 뒤 찍어 주세요']);
  await page.click(page.button('아니요'));
});

test('찍기: 고르기 칸에 커서가 있어도 찍개의 글자가 값을 안 바꿔요. 사람이 친 글자는 잠깐 뒤에 브라우저처럼 골라요', async () => {
  await enter('office', '#stocktakes', [APPLE]);
  const sel = page.doc.createElement('select');
  for (const t of ['고르기', 'KT', 'SKT', '24개월']) { const o = page.doc.createElement('option'); o.setAttribute('value', t); o.textContent = t; sel.append(o); }
  page.$('.view-body').append(sel);
  const got = [];
  sel.addEventListener('change', () => got.push(sel.value));
  sel.focus();
  sel.value = 'KT';
  page.scan(`S${APPLE}`, null);
  assert.deepEqual([got, sel.value], [[], 'KT']);
  page.key('Enter', 5);
  await page.ring(500);
  assert.deepEqual(got, [], '찍은 글자로 값이 바뀌었어요');
  assert.equal(page.hash(), `#lookup/${APPLE}`);
  await enter('office', '#stocktakes', []);
  page.$('.view-body').append(sel);
  sel.focus();
  page.hand('S');
  assert.equal(sel.value, 'KT');
  await page.ring(500);
  assert.deepEqual([got, sel.value], [['SKT'], 'SKT']);
  // 1초 넘게 쉬었으면 새 낱말이에요
  page.key('2', 1500);
  await page.ring(500);
  assert.deepEqual([got, sel.value], [['SKT', '24개월'], '24개월']);
  // 빈칸은 붙잡지 않아요: 고르기 칸을 펼치는 글쇠예요
  assert.ok(!page.key(' ', 1500).defaultPrevented);
  // 대문자로 찍는 찍개는 글자 사이에 Shift를 눌러요
  sel.value = 'KT';
  page.clock += 1000;
  for (const c of [...`S${APPLE}`, 'Enter']) { if (/^[A-Z]$/.test(c)) page.key('Shift', 2); page.key(c, 3); }
  await page.ring(500);
  assert.deepEqual([got.length, sel.value], [2, 'KT'], '찍은 글자로 값이 바뀌었어요');
  // 글쇠 사이가 긴 찍개(블루투스)는 처음부터 찍개인 줄 몰라요. 끝 글쇠가 없어도 친 글이 통째로 번호면 고르지 않아요
  await enter('office', '#stocktakes', []);
  page.$('.view-body').append(sel);
  newScanner();
  const more = page.doc.createElement('option');
  more.setAttribute('value', 'GB');
  more.textContent = 'GB';
  sel.append(more);
  sel.focus();
  sel.value = 'KT';
  page.scan('GPTEST0001', null, 75);
  await page.ring(650);
  await page.ring(650);
  assert.deepEqual([got.length, sel.value], [2, 'KT'], '느린 찍개의 글자로 값이 바뀌었어요');
  assert.equal(page.hash().split('/')[0], '#intake', '느린 찍개로 찍은 것이 안 들어갔어요');
  // 고르기 전에 그 칸이 없어졌으면 아무것도 안 바꿔요
  await enter('office', '#stocktakes', []);
  page.$('.view-body').append(sel);
  sel.focus();
  page.hand('S');
  sel.remove();
  await page.ring(500);
  assert.equal(got.length, 2);
});

test('찍기: 끝에 Enter나 Ctrl+J를 한 번 더 치는 찍개여도, 옮겨 간 [입고하기]에서 아무 일도 안 생겨요', async () => {
  for (const [key, more] of [['Enter', {}], ['j', { ctrlKey: true }]]) {
    await enter('staff', '#myslips');
    away();
    page.scan(APPLE);
    await page.settle();
    assert.deepEqual([page.hash(), page.doc.activeElement.id], ['#intake', 'intake-text']);
    assert.ok(page.key(key, 5, more).defaultPrevented, `${key}: 브라우저가 내려받기 창을 열거나 줄을 바꿔요`);
    assert.deepEqual([page.$('#intake-text').value, listed()], ['', [APPLE]], key);
  }
});

test('찍기: 서버에 묻는 동안 이어 찍은 것은 같이 가져가고, 다른 메뉴로 가면 그만둬요', async () => {
  await enter('office', '#stocktakes', [APPLE, APPLE2]);
  let go;
  const wait = new Promise(done => { go = done; });
  more['POST /lookup'] = async (body, path) => { await wait; delete more['POST /lookup']; return pcServer('POST', path, body); };
  away();
  page.scan(APPLE);
  await page.settle();
  page.scan(APPLE2);
  page.scan(APPLE);
  go();
  await page.settle();
  assert.equal(page.hash(), `#lookup/${APPLE},${APPLE2}`);
  assert.deepEqual(tellings(), ['찍은 번호 2개를 [번호 찾기]에서 찾았어요']);

  await enter('office', '#stocktakes', [APPLE]);
  const later = new Promise(done => { go = done; });
  more['POST /lookup'] = async (body, path) => { await later; delete more['POST /lookup']; return pcServer('POST', path, body); };
  away();
  page.scan(APPLE);
  await page.settle();
  globalThis.location.hash = '#moves';
  await page.settle();
  go();
  await page.settle();
  assert.equal(page.hash(), '#moves');
  assert.deepEqual(tellings(), []);
});

test('찍기: 서버에 못 물었으면 옮기지 않고 다시 찍어 달라고 해요', async () => {
  await enter('office', '#stocktakes', [APPLE]);
  more['POST /lookup'] = () => null;
  away();
  page.scan(APPLE);
  await page.settle();
  assert.equal(page.hash(), '#stocktakes');
  assert.deepEqual(tellings(), ['서버에 닿지 않아요. 잠깐 뒤 다시 찍어 주세요']);
});

test('찍기: 옮겨 가는 사이에 또 찍어도 글자가 큰 칸과 나뉘지 않아요', async () => {
  await enter('office', '#stocktakes', []);
  let go;
  const wait = new Promise(done => { go = done; });
  more['POST /lookup'] = async (body, path) => { await wait; return pcServer('GET', path) && ok({ results: body.numbers.map(query => ({ query, units: [] })) }); };
  away();
  page.scan(APPLE);
  await page.settle();
  // 두 번째 것을 반쯤 찍었을 때 답이 와요
  page.scan(APPLE2.slice(0, 5), null);
  go();
  await page.settle();
  assert.equal(page.hash(), '#stocktakes', '찍는 가운데 옮겨 갔어요');
  for (const c of [...APPLE2.slice(5), 'Enter']) page.key(c, 5);
  await page.ring(400);
  assert.equal(page.hash(), '#intake');
  assert.deepEqual(listed().sort(), [APPLE, APPLE2].sort());
});

test('찍기: 답을 기다리는 사이 글자를 하나만 치고 말았어도 끝없이 기다리지 않고 옮겨 가요', async () => {
  await enter('office', '#stocktakes', [APPLE]);
  let go;
  const wait = new Promise(done => { go = done; });
  more['POST /lookup'] = async () => { delete more['POST /lookup']; await wait; return ok({ results: [{ query: APPLE, units: [unitOf(APPLE)] }] }); };
  away();
  page.scan(APPLE);
  page.key('x');
  go();
  await page.settle();
  assert.equal(page.hash(), '#stocktakes');
  await page.ring(400);
  assert.equal(page.hash(), `#lookup/${APPLE}`);
});

test('찍기: [입고하기]에서는 그 화면이 스스로 읽어요. 로그인 화면에서는 아무 일도 안 해요', async () => {
  await enter('office', '#intake', [APPLE]);
  away();
  page.scan(APPLE2);
  await page.settle();
  assert.deepEqual(listed(), [APPLE2]);
  assert.deepEqual(page.posts('/lookup'), []);
  session = null;
  page.win.dispatchEvent(new Event('gp-logout'));
  await page.settle();
  away();
  page.scan(APPLE);
  await page.settle();
  assert.deepEqual(page.posts('/lookup'), []);
  assert.deepEqual(page.toasts(), []);
});

// ───────── 번호를 적으면 안 되는 칸에 찍기 ─────────

const COST_SAY = '여기는 입고가 칸이에요. 번호는 칸 밖을 누르고 찍어 주세요';
/** 입고가 칸이 둘인 [원가 대기](출고가를 몰라서 만 원 아래도 묻지 않던 폰들이에요). */
const costGroups = (...numbers) => () => ok({
  total: numbers.length,
  groups: numbers.map((number, i) => ({ supplier: { supplier_id: 1, name: '가상거래처' }, in_date: `2026-12-0${i + 1}`, batch_id: `b-${i + 1}`, model: null, units: [{ unit_id: i + 1, brand: 'apple', number, carrier: 'SKT' }] })),
});
async function openCost(...numbers) {
  await enter('office', '#today', [APPLE, '4400012']);
  more['GET /cost-wait'] = costGroups(...numbers);
  more['POST /cost-wait/apply'] = body => ok({ applied: body.unit_ids.length, skipped: 0, changed: [] });
  globalThis.location.hash = '#cost';
  await page.settle();
  page.calls.length = 0;
}
const groupBoxes = () => page.$$('.cost-group input.money');
const applied = () => page.posts('/cost-wait/apply').map(c => [c.body.unit_ids, c.body.cost]);

test('찍기: [원가 대기]의 입고가 칸에 커서를 두고 찍으면 저장도 이동도 안 하고, 칸은 찍기 전 그대로예요', async () => {
  for (const end of ['Enter', 'Tab']) {
    await openCost(APPLE2, 'GPTEST0002', 'GPTEST0003');
    // 값을 넣고 Enter를 치면 커서가 다음 무리의 칸으로 저절로 가요: 바로 다음 상자를 찍기 쉬워요
    groupBoxes()[0].focus();
    page.hand('300000\n');
    await page.settle();
    assert.equal(page.doc.activeElement, groupBoxes()[0]);
    assert.deepEqual([groupBoxes().length, applied()], [2, [[[1], 300000]]]);
    page.scan('4400012', end);
    await page.settle();
    assert.deepEqual([groupBoxes().map(b => b.value), applied().length, page.hash()], [['', ''], 1, '#cost'], end);
    assert.equal(tellings().at(-1), COST_SAY);
    // 치던 금액은 남고, 이어서 치고 Enter를 쳐도 그 금액이에요
    page.hand('29');
    page.scan(APPLE, end);
    assert.equal(groupBoxes()[0].value, '29');
    page.hand('0000\n');
    await page.settle();
    assert.deepEqual(applied().at(-1), [[2], 290000]);
  }
});

test('찍기: 넣기의 답이 와서 커서가 다음 칸으로 옮겨 가는 가운데 찍어도 어느 칸에도 안 남아요', async () => {
  await openCost(APPLE2, 'GPTEST0002');
  let go;
  const wait = new Promise(done => { go = done; });
  more['POST /cost-wait/apply'] = async () => { await wait; return ok({ applied: 1, skipped: 0, changed: [] }); };
  groupBoxes()[0].focus();
  page.hand('300000\n');
  await page.settle();
  page.scan('440', null);
  go();
  await page.settle();
  assert.equal(groupBoxes().length, 1);
  for (const c of [...'0012', 'Enter']) page.key(c, 5);
  await page.settle();
  assert.deepEqual([groupBoxes()[0].value, applied()], ['', [[[1], 300000]]]);
  assert.equal(tellings().at(-1), COST_SAY);
});

test('찍기: 묶음 화면의 폰별 · 모델별 입고가 칸도 같아요. 끝 글쇠가 Tab이어도, Enter를 두 번 쳐도 안 저장해요', async () => {
  const batch = {
    batch_id: 'b-1', state: 'pending', place: { place_id: 1, name: '가상1호점' }, registered_by: '김가상', registered_at: 0, in_date: '2026-12-01',
    declared_count: 2, unit_count: 2, count_reason: null, supplier: null, supplier_name: null, receive_method: 'parcel', tracking_no: null, payment: null, payment_own: false, note: null, marks: {}, flags: [],
    units: [APPLE2, 'GPTEST0002'].map((number, i) => ({ ...unitOf(number), unit_id: i + 1, app_model: null, model_source: 'new', cost: null, note: null, read: 'scan', original_number: null, removed_reason: null })),
    events: [], confirm_blockers: ['cost'], last_costs: [], pk_done_at: null, pk_done_by: null, mine: false,
  };
  await enter('office', '#today', [APPLE]);
  Object.assign(more, { 'GET /batches/b-1': () => ok(batch), 'GET /suppliers': () => ok({ suppliers: [] }) });
  const patches = [];
  for (const id of [1, 2]) more[`PATCH /units/${id}`] = body => { patches.push([id, body.cost]); batch.units[id - 1].cost = body.cost; return ok(batch); };
  globalThis.location.hash = '#batch/b-1';
  await page.settle();
  page.$('#u1-cost').focus();
  page.hand('300000\n');
  await page.settle();
  assert.deepEqual([page.doc.activeElement.id, patches], ['u2-cost', [[1, 300000]]]);
  for (const end of ['Enter', 'Tab']) {
    page.scan('4400012', end);
    page.key(end, 5);
    away();
    await page.settle();
    page.$('#u2-cost').focus();
  }
  // 이미 넣은 칸은 전에 넣은 값이 골라져 있어요: 찍으면 그 값이 바뀌어요
  page.$('#u1-cost').focus();
  page.$('#u1-cost').select();
  page.scan('4400012');
  away();
  await page.settle();
  assert.deepEqual([page.$('#u1-cost').value, page.$('#u2-cost').value, patches], ['300000', '', [[1, 300000]]]);
  const model = page.$('input[data-model]');
  model.focus();
  page.scan('4400012');
  await page.settle();
  assert.deepEqual([model.value, page.posts('/batches/b-1/costs'), page.dialog()], ['', [], null]);
  assert.deepEqual([...new Set(tellings())], [COST_SAY]);
  assert.equal(page.hash(), '#batch/b-1');
});

test('찍기: 사유를 묻는 창이 떠 있으면 번호가 사유로 들어가지 않고, [확인]도 안 눌려요', async () => {
  const { askText } = await import('../dom.js');
  for (const [tail, more] of [[[], {}], [['Enter'], {}], [[], { isComposing: true }]]) {
    await enter('office', '#stocktakes', [APPLE]);
    let said = 'none';
    askText('분실로 바꾸는 까닭').then(v => { said = v; });
    await page.settle();
    const box = page.$('#ask-text');
    box.focus();
    page.hand('가');
    page.scan(APPLE, null);
    page.key('Enter', 5, more);
    // 한글을 조합하던 중이면 조합이 끝나며 마지막 글자가 칸에 들어와요
    if (more.isComposing) { box.put('ㅔ'); page.fire(box, 'compositionend'); await page.ring(0); page.key('Enter', 5); }
    for (const key of tail) page.key(key, 5);
    await page.settle();
    assert.deepEqual([said, box.value, Boolean(page.dialog())], ['none', '가', true]);
    assert.deepEqual(tellings(), [CLOSE_FIRST]);
    // 사람이 적은 까닭과 Enter는 그대로예요. 나중에 조합한 글자도 안 지워요
    page.fire(box, 'compositionend');
    await page.ring(0);
    page.key('나', 1000);
    page.key('Enter');
    await page.settle();
    assert.equal(said, '가나');
  }
});

test('찍기: 상담 · 접수의 금액 칸에 찍으면 되돌리고 일련번호 칸에 찍으라고 해요. 다른 숫자 칸은 칸 밖에 찍으라고 해요', async () => {
  await enter('staff', '#consult');
  await page.click(page.button('접수'));
  const cash = page.$('#slip-deal-cash_in');
  await page.write(cash, '50,000');
  page.scan('4400012');
  await page.settle();
  assert.equal(cash.value, '50,000');
  assert.deepEqual(tellings(), ['여기는 숫자를 적는 칸이에요. 일련번호 칸을 누르고 찍어 주세요']);
  await enter('admin', '#salesdata');
  Object.assign(more, { 'GET /places': () => ok({ places: [] }), 'GET /price-tables': () => ok({ tables: [] }), 'GET /price/conf': () => ok({ v: 1, store_region: {}, matches: [], extra: [], conds: [] }) });
  const box = page.doc.createElement('input');
  box.setAttribute('inputmode', 'numeric');
  page.$('.view-body').append(box);
  box.focus();
  page.scan('4400012');
  assert.equal(box.value, '');
  assert.deepEqual(tellings(), ['여기는 숫자를 적는 칸이에요. 번호는 칸 밖을 누르고 찍어 주세요']);
});

test('찍기: 접수의 주소 · 계좌 · 전화번호 · 이름 칸에 찍혀도 번호를 남기지 않고 되돌려요. 일련번호 · 유심 · 메모 칸에는 그대로 들어가고, 사람이 친 것은 그대로예요', async () => {
  await enter('staff', '#consult');
  await page.click(page.button('접수'));
  let seen = 0;
  const told = () => { const all = tellings(), news = all.slice(seen); seen = all.length; return news; };
  for (const [id, had] of [['slip-cust-addr', '가상시 가상로 1'], ['slip-deal-account', ''], ['slip-cust-phone', '010-1234-5678'], ['slip-cust-name', '김가상']]) {
    const box = page.$(`#${id}`);
    await page.write(box, had);
    const was = box.value;
    page.scan('4400012');
    await page.settle();
    assert.equal(box.value, was, `${id}: 찍은 번호가 손님 값에 섞여요`);
    assert.deepEqual(told(), ['일련번호 칸을 누르고 찍어 주세요'], id);
  }
  // 손으로 치고 Tab으로 넘어가는 것은 사람이에요
  const box = page.$('#slip-cust-addr');
  await page.write(box, '');
  page.hand('4400012');
  page.key('Tab');
  await page.settle();
  assert.deepEqual([box.value, told()], ['4400012', []]);
  for (const id of ['slip-deal-serial', 'slip-deal-usim', 'slip-deal-memo']) {
    await page.write(page.$(`#${id}`), '');
    page.scan('4400012');
    await page.settle();
    assert.deepEqual([page.$(`#${id}`).value.trim(), told()], ['4400012', []], id);
  }
});

test('찍기: 막은 글쇠는 뗄 때도 막아요. 찍은 글의 빈칸이 떼는 순간 커서가 있던 단추를 누르지 않아요', async () => {
  await enter('office', '#stocktakes', []);
  const btn = page.doc.createElement('button');
  const ups = [];
  btn.addEventListener('keyup', ev => ups.push(ev.key));
  page.$('.view-body').append(btn);
  btn.focus();
  page.scan('SMA175AA1234579 ');
  assert.deepEqual(ups, ['S', 'M'], '찍개인지 아직 모르는 두 글자뿐이에요');
  page.key(' ', 2000);
  assert.deepEqual(ups, ['S', 'M', ' ']);
});

const NO_ENTER = '끝에 Enter를 안 보내는 찍개예요. 그대로 써도 돼요. 찍개 설정에서 Enter를 켜면 조금 더 빨라요';
/** 끝 글쇠를 안 보내는 찍개로 찍고 조용히 기다려요. */
const bare = async (text, gap = 5) => { page.scan(text, null, gap); await page.settle(); await page.ring(650); await page.ring(650); };
/** 처음 켠 PC처럼: 어떤 찍개인지 모르고, 오늘 말한 적도 없어요. */
const newScanner = () => { endKey.sends = null; localStorage.removeItem('gp.pc.noenter'); };

test('찍기: 끝에 Enter를 안 보내는 찍개도 잠깐 뒤에 Enter를 친 것과 똑같이 돼요. 그 찍개라는 말은 하루 한 번만이에요', async () => {
  for (const [role, hash, known, want] of [['office', '#stocktakes', [APPLE], [`#lookup/${APPLE}`, []]], ['office', '#stocktakes', [], ['#intake', [APPLE]]], ['staff', '#myslips', [], ['#intake', [APPLE]]]]) {
    await enter(role, hash, known);
    newScanner();
    away();
    page.scan(`S${APPLE}`, null);
    await page.settle();
    assert.deepEqual([page.hash(), tellings()], [hash, []], '다 치기 전에 넣었어요');
    await bare('');
    assert.deepEqual([page.hash(), listed()], want);
    assert.equal(tellings().filter(t => t === NO_ENTER).length, 1);
    // 바로 다음 것도 돼요. 같은 말은 안 되풀이해요
    away();
    await bare('GPTEST0002');
    if (want[0] === '#intake') assert.deepEqual(listed(), [APPLE, 'GPTEST0002']);
    else assert.deepEqual(headed(), [APPLE, 'GPTEST0002']);
    assert.equal(tellings().filter(t => t === NO_ENTER).length, 1);
  }
  // 번호가 아닌 것은 무엇인지 말하고 옮기지 않아요
  await enter('office', '#stocktakes', []);
  away();
  for (const [text, say] of [[IMEI, 'IMEI예요. 일련번호 바코드를 찍어 주세요'], [EAN, '상품 바코드예요. 일련번호 바코드를 찍어 주세요'], ['123456789013', '번호를 못 읽었어요. 일련번호 바코드를 찍어 주세요'], ['GPTEST001XX9', '번호를 못 읽었어요. 일련번호 바코드를 찍어 주세요']]) {
    page.toasts().forEach(() => page.$('.toast').remove());
    await bare(text);
    assert.deepEqual([page.hash(), tellings()], ['#stocktakes', [say]], text);
  }
});

test('찍기: 끝에 Enter를 안 보내는 찍개로 입고가 칸에 찍어도 찍기 전으로 되돌려요. 사람이 친 금액은 그대로예요', async () => {
  await openCost(APPLE2);
  newScanner();
  groupBoxes()[0].focus();
  page.hand('29');
  await bare('4400012');
  assert.deepEqual([groupBoxes()[0].value, page.hash(), tellings().filter(t => t === COST_SAY).length], ['29', '#cost', 1]);
  page.hand('0000');
  await page.ring(1100);
  assert.equal(groupBoxes()[0].value, '290000');
  // 찍자마자 다른 칸을 누르고 한/영이나 Shift를 눌러도 되돌려요
  page.scan('4400012', null);
  page.$('#cost-paste').focus();
  page.key('Shift', 60);
  await page.ring(650);
  await page.ring(650);
  assert.deepEqual([groupBoxes()[0].value, tellings().filter(t => t === COST_SAY).length], ['290000', 2]);
});

test('찍기: 끝에 Enter를 안 보내는 찍개로 [입고하기]에 이어 찍어도 한 대씩 바로 올라가고, 큰 칸에 아무것도 안 남아요', async () => {
  for (const role of ['office', 'staff']) {
    for (const at of [() => away(), () => page.$('#intake-text').focus(), () => page.$('#intake-supplier').focus()]) {
      await enter(role, '#intake', []);
      newScanner();
      at();
      for (const number of [APPLE, '4400012', `S${APPLE2}`, 'SMA175AA1234567Z']) await bare(number);
      assert.deepEqual([page.$('#intake-text').value, listed()], ['', [APPLE, '4400012', APPLE2, '1234567']], role);
      assert.deepEqual(tellings(), [NO_ENTER]);
      assert.doesNotMatch(page.text('.it-table'), /직접 친 번호예요/, '찍은 것을 손으로 친 것으로 봤어요');
    }
  }
  // 상품 바코드 · IMEI · 송장도 Enter를 친 것과 같아요
  await bare(EAN);
  assert.match(page.text('#intake-status'), /상품 바코드를 붙였어요/);
  await bare(IMEI);
  assert.equal(page.text('#intake-status'), 'IMEI는 넣지 않아요');
  await bare('123456789013');
  assert.match(page.text('#intake-status'), /폰 번호가 아니라서 넣지 않았어요: 123456789013/);
  // 손으로 친 글은 다 치고 가만히 둬도 저절로 안 들어가요
  await enter('office', '#intake', []);
  page.$('#intake-text').focus();
  for (const text of ['7654321', 'GPTEST0001', 'S26 256 7654321']) {
    page.$('#intake-text').value = '';
    page.hand(text);
    await page.ring(1100);
    await page.ring(1100);
    assert.deepEqual([page.$('#intake-text').value, listed(), tellings()], [text, [], []]);
  }
  // 고르기 칸에서 찍은 느린 찍개(블루투스)의 글도 첫 글자부터 큰 칸으로 가요
  await enter('office', '#intake', []);
  newScanner();
  for (const [i, end] of [null, 'Enter', 'Tab'].entries()) {
    page.$('#intake-supplier').focus();
    page.scan(`SGPTEST000${i}`, end, 75);
    await page.settle();
    if (!end) { await page.ring(650); await page.ring(650); }
    assert.deepEqual([listed().at(-1), listed().length, page.$('#intake-text').value], [`GPTEST000${i}`, i + 1, ''], `${end}`);
  }
  await enter('office', '#intake', []);
  page.$('#intake-text').focus();
  // 글을 대신 쳐 주는 프로그램이 빨리 친 글도 통째로 바코드일 때만이에요
  page.$('#intake-text').value = '';
  await bare('S26 256 7654321');
  assert.deepEqual([page.$('#intake-text').value, listed()], ['S26 256 7654321', []]);
});

test('찍기: 끝에 Enter를 안 보내는 찍개로 [번호 찾기] · 모델명 칸 · 접수의 일련번호 칸에 찍어도 바로 찾거나 봐 줘요', async () => {
  await enter('office', '#lookup', [APPLE, APPLE2]);
  newScanner();
  await bare(APPLE);
  await bare(APPLE2);
  assert.deepEqual([page.$('#lookup-text').value, headed()], [`${APPLE}\n${APPLE2}\n`, [APPLE, APPLE2]]);
  await bare(IMEI);
  assert.deepEqual([headed().length, tellings().at(-1)], [2, 'IMEI예요. 일련번호 바코드를 찍어 주세요']);
  page.hand('1234567');
  await page.ring(1100);
  assert.equal(page.$('#lookup-text').value, `${APPLE}\n${APPLE2}\n1234567`, '손으로 친 번호를 저절로 찾았어요');
  await enter('office', '#stocktakes', [APPLE]);
  Object.assign(more, { 'GET /suppliers': () => ok({ suppliers: [] }), 'GET /stock': () => ok({ places: [], rows: [], totals: {} }) });
  globalThis.location.hash = '#stock';
  await page.settle();
  page.$('#stock-q').focus();
  await bare(APPLE);
  assert.equal(page.hash(), `#lookup/${APPLE}`);
  await slip();
  serial().focus();
  await bare(`S${APPLE}`);
  assert.deepEqual([serial().value, checked()], [APPLE, [APPLE]]);
  // 상자의 다른 바코드면 말만 해요
  await page.write(serial(), '');
  await bare(EAN);
  assert.deepEqual([serial().value, note()], ['', '상품 바코드예요. 일련번호 바코드를 찍어 주세요']);
});

test('찍기: 끝 글쇠를 기다리는 사이 상품 바코드가 멈칫해도(0.12 ~ 0.95초) 잘린 7자리가 번호로 안 들어가요', async () => {
  const PHONE = '356789012345675';
  for (const at of ['#intake-text', '#intake-supplier', null]) {
    for (const wait of [120, 200, 280, 330, 450, 650, 800, 950]) {
      for (const [text, cut] of [
        [EAN, 7], [EAN, 6], [EAN, 8], ['0190199098022', 7], ['190199098022', 7], [PHONE, 7], [PHONE, 8], [IMEI, 12],
        [`S${APPLE}`, 10], ['SMA175AA1234567Z', 11], ['SMA175AA1234567Z', 10], ['SMA175AA1234567Z', 15],
      ]) {
        await enter('office', '#intake', []);
        newScanner();
        if (at) page.$(at).focus(); else away();
        page.scan(text.slice(0, cut), null);
        // 타이머가 울리는 때를 그대로 지나요: 처음 살펴보는 0.12초, 그 뒤로 남은 시간
        await page.ring(120);
        if (wait > 120) await page.ring(wait - 120);
        page.clock -= 5;
        [...text.slice(cut)].forEach(c => page.key(c, 5));
        await page.ring(1000);
        await page.ring(1000);
        assert.deepEqual(listed(), /^\d+$/.test(text) ? [] : [text.startsWith('SMA') ? '1234567' : APPLE], `${at} ${wait}ms ${text.slice(0, cut)}|${text.slice(cut)}`);
        assert.equal(page.$('#intake-text').value, '');
      }
    }
  }
});

test('찍기: 대문자 잠금 · 한글 자판 · 앞뒤에 붙는 표시가 있어도 어느 자리에서나 같은 번호예요', async () => {
  const flip = text => [...text].map(c => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase())).join('');
  const JAMO = Object.fromEntries('QㅂWㅈEㄷRㄱTㅅYㅛUㅕIㅑOㅐPㅔAㅁSㄴDㅇFㄹGㅎHㅗJㅓKㅏLㅣZㅋXㅌCㅊVㅍBㅠNㅜMㅡ'.match(/../g).map(x => [...x]));
  const jamo = text => [...text].map(c => JAMO[c] || c).join('');
  const codes = [['SQW3RT5YU8P', APPLE], [APPLE2, APPLE2], ['SMA175AA1234567Z', '1234567'], ['4400012', '4400012']];
  for (const [how, turn] of [['대문자 잠금', flip], ['한글 자판', jamo], ['AIM', text => `]C0${text}`], ['AIM · 대문자 잠금', text => flip(`]C0${text}`)], ['AIM · 한글 자판', text => `]ㅊ0${jamo(text)}`], ['별표', text => `*${text}*`]]) {
    for (const end of ['Enter', null]) {
      const shoot = async text => { if (end) { page.scan(turn(text)); await page.settle(); } else await bare(turn(text)); };
      await enter('office', '#intake', []);
      newScanner();
      for (const [at, code] of [['#intake-text', codes[0]], ['#intake-supplier', codes[1]], ['#intake-note', codes[2]], [null, codes[3]]]) {
        if (at === '#intake-note') await page.click(page.button('더 적기'));
        if (at) page.$(at).focus(); else away();
        await shoot(code[0]);
      }
      assert.deepEqual([listed(), page.$('#intake-text').value, page.$('#intake-note').value], [codes.map(c => c[1]), '', ''], `${how} · ${end}`);
      await enter('office', '#stocktakes', codes.map(c => c[1]));
      away();
      for (const [text] of codes) await shoot(text);
      assert.deepEqual([page.hash().split('/')[0], headed()], ['#lookup', codes.map(c => c[1])], `${how} · ${end}`);
      await slip();
      for (const [text, want] of codes) {
        await page.write(serial(), '');
        await shoot(text);
        assert.equal(serial().value, want, `${how} · ${end} · ${text}`);
      }
    }
  }
});

test('찍기: 한글을 조합하는 가운데 끝난 찍기는 그 글자까지 칸에 들어온 뒤에 읽어요', async () => {
  for (const [hash, sel] of [['#intake', '#intake-text'], ['#lookup', '#lookup-text']]) {
    await enter('office', hash, [APPLE]);
    newScanner();
    const box = page.$(sel);
    box.focus();
    page.fire(box, 'compositionstart');
    page.scan('ㄴㅂㅈ3ㄱㅅ5ㅛㅕ8', null);
    // 마지막 글자는 아직 조합 중이라 글쇠만 왔고, 칸을 떠나면 브라우저가 칸에 넣어 줘요
    page.clock += 5;
    page.fire(box, 'keydown', { key: 'Process', code: 'KeyP', isComposing: true });
    box.put('ㅔ');
    let left = 0;
    box.addEventListener('blur', () => { left += 1; page.fire(box, 'compositionend'); });
    await page.ring(650);
    assert.deepEqual([left, page.doc.activeElement.id], [1, sel.slice(1)], '조합을 안 끝내고 읽었어요');
    assert.deepEqual(hash === '#intake' ? [listed(), box.value] : [headed(), box.value], [[APPLE], hash === '#intake' ? '' : `${APPLE}\n`]);
  }
});

test('찍기: 화면이 바빠서 넣을 때를 놓쳐도, 끝 글쇠 없이 이어 찍은 것이 한 줄로 붙거나 말없이 사라지지 않아요', async () => {
  const codes = ['GPTEST0001', '1234567', 'QW3RT5YU8P', '7654321'];
  for (const sends of [null, true]) {
    for (const gap of [1500, 1000, 400]) {
      // 타이머가 못 돈 채로(멈춘 화면) 다음 번호의 글쇠가 먼저 와요. 앞서 끝 글쇠를 보내던 찍개였으면 더 기다리는 사이에 와요
      const burst = async () => {
        for (const text of codes) {
          page.clock += gap - 1000;
          page.scan(text, null);
        }
        for (let i = 0; i < 4; i += 1) await page.ring(650);
      };
      const how = `${sends} · ${gap}ms`;
      await enter('office', '#intake', []);
      newScanner();
      endKey.sends = sends;
      page.$('#intake-text').focus();
      await burst();
      assert.deepEqual([listed(), page.$('#intake-text').value], [codes, ''], `큰 칸 · ${how}`);
      await enter('office', '#stocktakes', codes);
      newScanner();
      endKey.sends = sends;
      away();
      await burst();
      assert.deepEqual(headed(), codes, `칸 밖 · ${how}`);
      await enter('office', '#lookup', codes);
      newScanner();
      endKey.sends = sends;
      page.$('#lookup-text').focus();
      await burst();
      assert.deepEqual(headed(), codes, `번호 찾기 · ${how}`);
    }
  }
});

test('찍기: 입고가 칸에 끝 글쇠 없이 이어 찍은 것들도 모두 찍기 전으로 되돌려요. 로그아웃한 뒤에 끝난 찍기는 버려요', async () => {
  await openCost(APPLE2);
  for (const gap of [400, 1000]) {
    newScanner();
    endKey.sends = true;
    const box = groupBoxes()[0];
    box.focus();
    box.value = '29';
    box.setSelectionRange(2, 2);
    for (const text of ['4400012', '7654321', IMEI]) { page.clock += gap - 1000; page.scan(text, null); }
    for (let i = 0; i < 4; i += 1) await page.ring(650);
    assert.equal(box.value, '29', `${gap}ms`);
  }
  await enter('office', '#stocktakes', ['4400012']);
  newScanner();
  away();
  page.scan('4400012', null);
  await page.click(page.button('로그아웃'));
  await page.ring(650);
  await page.ring(650);
  assert.equal(page.$$('.lookup-results h3').length, 0);
});

test('찍기: 끝 글쇠를 기다리는 시간은 늘 1ms 이상이에요. 셈의 소수점 때문에 0ms로 되풀이하지 않아요', async () => {
  for (const hash of ['#intake', '#stocktakes']) {
    await enter('office', hash, []);
    newScanner();
    if (hash === '#intake') page.$('#intake-text').focus();
    else away();
    // 타이머가 셈보다 조금 일찍 울려서 1ms보다 짧게 남은 때예요. 앞의 시험들이 시계를 얼마나 돌렸는지에 안 흔들리게 크게 줘요
    for (const early of [0.25, 0.5, 0.75]) {
      page.clock = Math.ceil(page.clock) + 20_000;
      page.scan(APPLE, null);
      const waits = [];
      for (let i = 0; i < 6; i += 1) {
        const got = [...page.timers].filter(([, t]) => /look\(\)/.test(String(t.fn)));
        if (!got.length) break;
        const [[id, { fn, ms }]] = got;
        waits.push(ms);
        page.timers.delete(id);
        page.clock += i === 1 ? ms - early : ms;
        fn();
      }
      assert.ok(waits.length > 2 && waits.every(ms => ms >= 1), `${hash} ${early}: ${waits}`);
      await page.ring(700);
      await page.ring(700);
      if (hash !== '#intake') { await enter('office', hash, []); newScanner(); away(); }
    }
  }
});

let rung = 0;
const part = { connect: next => next, start() {}, stop() { rung += 1; }, frequency: {}, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } };
/** 소리를 낼 수 있는 PC의 AudioContext예요. 울린 수를 rung에 세요. */
class Ear {
  constructor() { Object.assign(this, { state: 'running', currentTime: 0, destination: part }); }
  createOscillator() { return part; }
  createGain() { return part; }
}
/** 소리를 낼 수 있는 PC에서 해요. work가 받는 것은 그동안 울린 수를 돌려주고 0으로 되돌리는 함수예요. */
async function withEar(work) {
  rung = 0;
  window.AudioContext = Ear;
  try {
    await work(() => { const n = rung; rung = 0; return n; });
  } finally {
    delete window.AudioContext;
  }
}
/** 끝 글쇠 없는 찍개로 찍고, 저절로 끝날 만큼(1초 넘게) 기다려요. */
async function shoot(text, gap = 5) {
  page.scan(text, null, gap);
  await page.ring(1100);
  await page.ring(1100);
}
const badLines = () => page.$$('#intake-bad .it-line').map(n => n.textContent);
/** [입고하기]의 큰 칸에 커서를 둬요. 새 찍개예요. */
async function openBox(role = 'office', there = []) {
  await enter(role, '#intake', there);
  newScanner();
  page.$('#intake-text').focus();
}

test('소리: 안 들어간 찍기에만 낮고 짧게 울려요. [더 적기]에서 끄면 이 PC에서는 조용하고, 소리를 못 내는 PC에서도 찍기는 그대로예요', async () => {
  const rings = async (text, how = 'scan') => {
    rung = 0;
    if (how === 'scan') page.scan(text); else page.hand(`${text}\n`);
    await page.settle();
    return rung;
  };
  const at = async (hash, sel, there = []) => { await enter('office', hash, there); if (sel) page.$(sel).focus(); else away(); };
  // 소리를 못 내는 PC
  await at('#intake', '#intake-text');
  assert.equal(await rings(IMEI), 0);
  assert.match(page.text('#intake-status'), /IMEI는 넣지 않아요/);
  window.AudioContext = Ear;
  try {
    assert.deepEqual([await rings('GPTEST0001'), await rings(EAN), await rings('GPTEST0002')], [0, 0, 0], '잘 들어갔는데 울렸어요');
    assert.deepEqual([await rings('GPTEST0001'), await rings(IMEI), await rings('GPTEST001XX9'), await rings('1234567890123456789')], [1, 1, 1, 1]);
    assert.deepEqual([await rings(IMEI, 'hand'), await rings('GPTEST0001', 'hand')], [0, 0], '손으로 친 글에 울렸어요');
    await at('#stocktakes', null, ['4400012']);
    assert.equal(await rings('4400012'), 0);
    await at('#stocktakes', null, ['4400012']);
    assert.deepEqual([await rings(IMEI), await rings(EAN), await rings('GPTEST001XX9')], [1, 1, 1]);
    const box = page.body.appendChild(page.doc.createElement('dialog'));
    box.open = true;
    assert.equal(await rings('4400012'), 1, '창이 떠서 안 들어갔는데 조용해요');
    box.remove();
    await at('#lookup', '#lookup-text', ['4400012']);
    assert.deepEqual([await rings('4400012'), await rings(IMEI)], [0, 1]);
    await slip();
    serial().focus();
    assert.deepEqual([await rings('4400012'), await rings(IMEI)], [0, 1]);
    await openCost(APPLE2);
    groupBoxes()[0].focus();
    assert.equal(await rings('4400012'), 1, '입고가 칸이라 안 들어갔는데 조용해요');
    // 끄고 켜기
    await at('#intake', '#intake-text');
    const flip = async on => { const el = page.$('#intake-buzz'); el.checked = on; page.fire(el, 'change', {}); await page.settle(); };
    assert.equal(page.$('#intake-buzz').checked, true);
    assert.match(page.$('#intake-buzz').parent.textContent, /^안 들어간 찍기는 소리로 알리기$/);
    await flip(false);
    assert.equal(page.doc.activeElement.id, 'intake-text', '커서가 큰 칸으로 안 왔어요');
    assert.equal(await rings(IMEI), 0);
    await at('#intake', '#intake-text');
    assert.deepEqual([page.$('#intake-buzz').checked, await rings(IMEI)], [false, 0], '다시 열면 끈 것을 잊어요');
    rung = 0;
    await flip(true);
    assert.equal(rung, 1, '켤 때 한 번 들려줘요');
    assert.equal(await rings(IMEI), 1);
  } finally {
    delete window.AudioContext;
  }
});

test('찍기: 찍은 글에서 못 읽은 줄은 말없이 버리지 않아요. 앞에 남은 글까지 못 읽은 줄로 남기고 소리로 알려요', async () => {
  await withEar(async ears => {
    for (const left of ['12345678901', '안 읽히는 말', '679431', '79431']) {
      await openBox();
      page.hand(left);
      page.clock += 900;
      page.scan('GPTEST0001');
      await page.settle();
      assert.deepEqual([listed(), badLines(), ears(), page.$('#intake-text').value], [['GPTEST0001'], [left], 1, ''], left);
      assert.match(page.text('#intake-status'), /1대를 읽었어요 · 못 읽은 줄 1개는 아래에 있어요/, left);
    }
    // 앞에 친 것이 그 번호의 모델이면 읽은 것이에요
    await openBox();
    page.hand('S26 256 블랙');
    page.clock += 900;
    page.scan('1234567');
    await page.settle();
    assert.deepEqual([listed(), badLines(), ears()], [['1234567'], [], 0]);
  });
});

test('찍기: 끝 글쇠도 없고 느린 찍개로 갤럭시 번호를 이어 찍은 뒤 다른 번호를 찍으면, 한 줄로 붙은 것까지 모두 한 대씩 올라가요', async () => {
  await withEar(async ears => {
    for (const last of ['GPTEST0001', 'SQW3RT5YU8P']) {
      for (const pause of [0, 3000]) {
        await openBox();
        for (const text of ['1234567', '7654321', last]) {
          page.clock += pause;
          await shoot(text, 70);
        }
        assert.deepEqual([listed(), badLines(), ears(), page.$('#intake-text').value], [['1234567', '7654321', last.slice(-10)], [], 0, ''], `${last} · ${pause}`);
        assert.doesNotMatch(page.text('.it-table'), /직접 친 번호예요/, '찍은 것을 손으로 친 것으로 봤어요');
      }
    }
  });
});

test('찍기: 글쇠 사이가 70ms인 느린 찍개로 찍은 갤럭시 일곱 자리도, 끝 글쇠가 이어지면 찍은 것이에요. 단추를 누르거나 창에 답하지 않아요', async () => {
  await withEar(async ears => {
    const slow = (text, ends) => { page.scan(text, null, 70); ends.forEach(k => page.key(k, 70)); };
    for (const ends of [['Enter'], ['Tab'], ['Tab', 'Enter'], ['Enter', 'Enter']]) {
      for (const at of ['#intake-text', '#intake-supplier']) {
        await openBox('staff');
        let pushed = 0;
        page.button('사진으로 입고').addEventListener('click', () => { pushed += 1; });
        page.$(at).focus();
        for (const text of ['1234567', '7654321']) { slow(text, ends); await page.settle(); }
        assert.deepEqual([listed(), page.$('#intake-text').value, pushed, ears(), page.doc.activeElement.id], [['1234567', '7654321'], '', 0, 0, 'intake-text'], `${at} · ${ends}`);
        assert.doesNotMatch(page.text('.it-table'), /직접 친 번호예요/, `${at} · ${ends}`);
      }
      // 글 칸 밖 · [번호 찾기] · 접수의 일련번호 칸
      await enter('office', '#stocktakes', ['1234567']);
      newScanner();
      away();
      slow('1234567', ends);
      await page.settle();
      assert.equal(page.hash(), '#lookup/1234567', `${ends}`);
      await enter('office', '#lookup', ['7654321']);
      slow('7654321', ends);
      await page.settle();
      assert.deepEqual([headed(), page.$('#lookup-text').value, page.doc.activeElement.id], [['7654321'], '7654321\n', 'lookup-text'], `${ends}`);
      await slip();
      newScanner();
      serial().focus();
      slow('7654321', ends);
      await page.settle();
      assert.deepEqual([serial().value, checked(), page.doc.activeElement === serial()], ['7654321', ['7654321'], true], `${ends}`);
    }
    // 창이 떠 있으면 창은 그대로 두고, 닫은 뒤에 찍으라고 해요
    const { askText, askYes } = await import('../dom.js');
    for (const open of [() => askText('까닭을 적어 주세요'), () => askYes('정말요?')]) {
      await enter('office', '#stocktakes', ['1234567']);
      newScanner();
      ears();
      let said = null;
      open().then(v => { said = v; });
      await page.settle();
      const text = page.$('#ask-text');
      if (text) { text.focus(); page.hand('파손'); } else page.button('예').focus();
      slow('1234567', ['Enter']);
      await page.settle();
      assert.deepEqual([said, text ? text.value : '', tellings(), ears()], [null, text ? '파손' : '', [CLOSE_FIRST], 1]);
      page.dialog().close();
      await page.settle();
    }
  });
});

test('사람 손: 금액 칸에 빠르고 고르게 친 일곱 자리는 금액이에요. 큰 칸에 들쭉날쭉 빨리 친 번호는 손으로 친 것이에요', async () => {
  await openCost(APPLE2);
  newScanner();
  const box = groupBoxes()[0];
  box.focus();
  for (const c of '1250000') page.key(c, 70);
  page.key('Enter', 70);
  await page.settle();
  assert.deepEqual([box.value, tellings().filter(t => t === COST_SAY)], ['1250000', []]);
  await openBox();
  [...'7654321', 'Enter'].forEach((c, i) => page.key(c, [130, 90, 140, 75, 110, 160, 85, 120][i]));
  await page.settle();
  assert.deepEqual(listed(), ['7654321']);
  assert.match(page.text('.it-table'), /직접 친 번호예요/);
});

test('소리: 찍은 번호가 서버에 이미 있어서 못 넣는 것으로 밝혀지면 한 번 울려요. 붙이거나 손으로 친 것은 안 울려요', async () => {
  const there = ['0000001', '0000002', '0000003'];
  const read = body => ok({
    rows: body.rows.map(r => ({
      brand: r.brand, number: r.number, verdict: there.includes(r.number) ? 'blocked' : 'new', message: there.includes(r.number) ? '창동 확인 대기에 이미 있어요(12/4 입고)' : null, where: null, group: null, model: null, how: null,
      candidates: [], suggest: null, kind_warn: false, split: null,
    })),
  });
  await withEar(async ears => {
    for (const role of ['office', 'staff']) {
      for (const end of ['Enter', null]) {
        await openBox(role);
        more['POST /intake/read'] = read;
        const shootNow = async text => { if (end) { page.scan(text); await page.settle(); } else await shoot(text); };
        await shootNow('0000001');
        assert.match(page.text('#intake-status'), /0000001은\(는\) 못 넣어요: 창동 확인 대기에 이미 있어요/);
        assert.equal(ears(), 1, `${role} · ${end}`);
        await shootNow('1234567');
        assert.equal(ears(), 0, `${role} · ${end}`);
      }
    }
    // 한 답에 여럿이어도 한 번이에요
    await openBox();
    let open = null;
    more['POST /intake/read'] = async body => { if (!open) await new Promise(done => { open = done; }); return read(body); };
    for (const text of ['1234567', '0000001', '0000002']) { page.scan(text); await page.settle(); }
    assert.equal(ears(), 0);
    open();
    await page.settle();
    assert.match(page.text('#intake-status'), /2대는 못 넣어요/);
    assert.equal(ears(), 1);
    // 화면을 보고 있는 사람에게는 안 울려요
    await openBox();
    more['POST /intake/read'] = read;
    await page.paste('0000001\n0000002');
    page.hand('0000003\n');
    await page.settle();
    assert.deepEqual([listed().length, ears()], [3, 0]);
  });
});

test('찍기: 끝 글쇠 없이 찍은 못 알아보는 글도 1초쯤 뒤에 Enter를 친 것과 같게 끝나요. 번호 칸 어디서나요', async () => {
  const PART = '1PMTXA3KH/A';
  await withEar(async ears => {
    for (const role of ['office', 'staff']) {
      await openBox(role);
      await shoot(PART);
      assert.deepEqual([badLines(), listed(), page.$('#intake-text').value, ears()], [[PART], [], '', 1], role);
      await shoot('1234567');
      assert.deepEqual([listed(), ears()], [['1234567'], 0], role);
      // 앞부분만 와서 멈칫한 것이면 기다렸다가 통째로 읽어요
      page.scan('GPTEST', null);
      await page.ring(120);
      await page.ring(780);
      page.clock -= 5;
      [...'0001'].forEach(c => page.key(c, 5));
      await page.ring(1000);
      await page.ring(1000);
      assert.deepEqual([listed(), ears()], [['1234567', 'GPTEST0001'], 0], role);
    }
    // 모델 찾는 칸
    await openBox();
    await page.click(page.button('모델 고정'));
    page.$('.it-q').focus();
    await shoot(PART);
    assert.deepEqual([page.$('.it-q').value, badLines(), ears()], ['', [PART], 1]);
    // [번호 찾기]: 옛 아이폰의 열두 자는 찾아 보고, 번호일 수 없는 것이면 말해요
    await enter('office', '#lookup', ['C8PTESTSN012']);
    newScanner();
    page.$('#lookup-text').focus();
    await shoot('C8PTESTSN012');
    assert.deepEqual([headed(), ears()], [['C8PTESTSN012'], 0]);
    await shoot(PART);
    assert.deepEqual([headed(), page.$('#lookup-text').value, tellings().at(-1), ears()], [['C8PTESTSN012'], 'C8PTESTSN012\n', '번호를 못 읽었어요. 일련번호 바코드를 찍어 주세요', 1]);
    // 재고의 모델명 칸
    await enter('office', '#stocktakes', ['C8PTESTSN012']);
    Object.assign(more, { 'GET /suppliers': () => ok({ suppliers: [] }), 'GET /stock': () => ok({ places: [], rows: [], totals: {} }) });
    globalThis.location.hash = '#stock';
    await page.settle();
    page.$('#stock-q').focus();
    await shoot('C8PTESTSN012');
    assert.equal(page.hash(), '#lookup/C8PTESTSN012');
    // 접수의 일련번호 칸
    ears();
    await slip();
    newScanner();
    serial().focus();
    await shoot(PART);
    assert.deepEqual([serial().value, note(), ears()], ['', '번호를 못 읽었어요. 일련번호 바코드를 찍어 주세요', 1]);
  });
});

test('찍기: 끝 글쇠 없이 찍은 못 알아보는 글이 손님 칸 · 금액 칸에 들어가면 지우지 않고 칸을 봐 달라고 해요. 다른 글 칸에 프로그램이 친 글은 그대로예요', async () => {
  const LOOK = '찍은 글이 이 칸에 들어갔어요. 칸을 봐 주세요';
  await withEar(async ears => {
    await slip();
    newScanner();
    const name = page.$('#slip-cust-name');
    name.focus();
    page.hand('김가상');
    await shoot('1PMTXA3KH/A');
    assert.deepEqual([name.value, tellings().filter(t => t === LOOK).length, ears()], ['김가상PMTXAKH/A', 1, 1], '이름 칸은 숫자를 걸러요');
    // 글을 대신 쳐 주는 프로그램이 친 이름 · 전화번호 같은 것은 바코드가 아니에요
    for (const text of ['kim gasang', 'gasangkim', 'kim-kim']) {
      await page.write(name, '');
      page.clock += 3000;
      await shoot(text);
      assert.deepEqual([name.value, ears()], [text, 0], text);
    }
    await openCost(APPLE2);
    newScanner();
    groupBoxes()[0].focus();
    await shoot('1PMTXA3KH/A');
    assert.deepEqual([tellings().filter(t => t === LOOK).length, ears()], [1, 1]);
    // 비고처럼 글을 적는 칸에 빨리 친 모르는 글은 그대로 둬요
    await openBox();
    await page.click(page.button('더 적기'));
    page.$('#intake-note').focus();
    await shoot('1PMTXA3KH/A');
    assert.deepEqual([page.$('#intake-note').value, badLines(), tellings(), ears()], ['1PMTXA3KH/A', [], [], 0]);
  });
});

test('찍기: 저절로 끝난 바로 뒤에 사람이 누른 Tab은 다음 칸으로 가요. 늦게 온 Enter는 그래도 막아요', async () => {
  for (const wait of [330, 450, 650]) {
    await slip();
    newScanner();
    serial().focus();
    page.scan('SMA175AA1234567Z', null);
    await page.ring(120);
    page.clock += wait - 120;
    assert.equal(serial().value, '1234567');
    assert.ok(!page.key('Tab', 0).defaultPrevented, `${wait}ms: 사람이 누른 Tab이 먹혔어요`);
    // Tab 뒤에 Enter까지 치는 찍개의 것이 늦게 온 것이면 단추를 누르면 안 돼요
    away();
    assert.ok(page.key('Enter', 5).defaultPrevented, `${wait}ms`);
  }
  // 바로 이어 온 Tab은 찍개의 것이에요
  await openBox();
  page.scan('SMA175AA1234567Z', null);
  await page.ring(120);
  assert.deepEqual(listed(), ['1234567']);
  assert.ok(page.key('Tab', 60).defaultPrevented);
});

test('찍기: 끝 글쇠를 기다리는 사이에 다른 곳을 누르거나 [입고 완료]를 눌러도, 찍은 것은 찍은 번호로 들어가요', async () => {
  await withEar(async ears => {
    for (const text of ['1234567', APPLE]) {
      await openBox();
      page.scan(text, null);
      page.clock += 200;
      await page.click(page.button('더 적기'));
      await page.ring(120);
      await page.ring(1000);
      assert.deepEqual([listed(), page.$('#intake-text').value, ears()], [[text], '', 0], text);
      assert.doesNotMatch(page.text('.it-table'), /직접 친 번호예요/, text);
      for (const press of [() => page.click(page.$('#intake-go')), async () => { page.key('Enter', 5, { ctrlKey: true }); }]) {
        await openBox();
        await shoot('GPTEST0001');
        page.scan(text, null);
        page.clock += 200;
        await press();
        await page.settle();
        // 아직 멈칫한 것일 수 있어서 기다려요. 조금 뒤에 저절로 들어가요
        assert.deepEqual([page.text('#intake-status'), listed(), page.posts('/intake').length], ['찍은 것을 읽고 있어요. 잠깐 뒤에 다시 눌러 주세요', ['GPTEST0001'], 0], text);
        await page.ring(120);
        await page.ring(1000);
        assert.deepEqual([listed(), page.$('#intake-text').value], [['GPTEST0001', text], ''], text);
        assert.doesNotMatch(page.text('.it-table'), /직접 친 번호예요/, text);
        // 다 조용해진 뒤면 바로 끝내고 이어 가요
        await openBox();
        await shoot('GPTEST0001');
        page.scan(text, null);
        page.clock += 1200;
        await press();
        await page.settle();
        assert.deepEqual([listed(), page.$('#intake-text').value], [['GPTEST0001', text], ''], text);
        assert.doesNotMatch(page.text('.it-table'), /직접 친 번호예요/, text);
        assert.doesNotMatch(page.text('#intake-status'), /찍은 것을 읽고|큰 칸에 남은 글을 먼저/, text);
      }
    }
    // 송장이 멈칫한 사이에 눌러도 앞의 일곱 자리가 폰으로 들어가지 않아요
    for (const press of [() => page.click(page.$('#intake-go')), async () => { page.key('Enter', 5, { ctrlKey: true }); }]) {
      for (const wait of [450, 700, 950]) {
        await openBox();
        await shoot('GPTEST0001');
        page.$('#intake-text').focus();
        ears();
        page.scan('5123456', null);
        page.clock += 200;
        await press();
        assert.match(page.text('#intake-status'), /^찍은 것을 읽고 있어요/, `${wait}`);
        await page.ring(120);
        await page.ring(wait - 320);
        page.clock -= 5;
        [...'78904'].forEach(c => page.key(c, 5));
        await page.ring(1000);
        await page.settle();
        assert.deepEqual([listed(), page.$('#intake-text').value, page.posts('/intake').length, ears() > 0], [['GPTEST0001'], '', 0, true], `${wait}`);
      }
    }
    // 손으로 친 글은 지금처럼 먼저 읽고 한 번 더 누르게 해요
    await openBox();
    await shoot('GPTEST0001');
    page.clock += 3000;
    page.hand('1234567');
    await page.click(page.$('#intake-go'));
    assert.match(page.text('#intake-status'), /큰 칸에 남은 글을 먼저 읽었어요/);
    // 붙이기만 하고 바로 누르면 기다리라는 말이 안 나와요
    for (const press of [() => page.click(page.$('#intake-go')), async () => { page.key('Enter', 5, { ctrlKey: true }); }]) {
      await openBox();
      await page.paste('1234567\nGPTEST0001');
      await press();
      await page.settle();
      assert.deepEqual(listed(), ['1234567', 'GPTEST0001']);
      assert.doesNotMatch(page.text('#intake-status'), /찍은 것을 읽고/);
    }
    // [번호 찾기]에서도요
    await enter('office', '#lookup', [APPLE]);
    newScanner();
    page.$('#lookup-text').focus();
    page.scan(APPLE, null);
    page.clock += 200;
    away();
    await page.ring(120);
    await page.ring(1000);
    assert.deepEqual(headed(), [APPLE]);
  });
});

test('사람 손: 금액을 적는 칸이면 스스로 듣는 칸이어도, 고르게 친 일곱 자리와 Enter는 사람의 것이에요', async () => {
  const { onEnter } = await import('../intake-pick.js');
  const { keyMeter } = await import('../intake-list.js');
  await enter('office', '#stocktakes', []);
  for (const [money, want] of [[true, [false, 0]], [false, [true, 0]]]) {
    const el = page.doc.createElement('input');
    page.$('.view-body').append(el);
    if (money) el.className = 'money';
    let got = null;
    onEnter(el, keyMeter(), (...x) => { got = x; });
    el.focus();
    page.clock += 5000;
    [...'1250000', 'Enter'].forEach(c => page.key(c, 70));
    assert.deepEqual(got, want, `${money}`);
    el.remove();
  }
});

test('소리: 재고의 모델명 칸 · 상품 바코드의 짝을 모를 때 · 서버에 못 물었을 때도 한 번 울려요', async () => {
  await withEar(async ears => {
    // 재고의 모델명 칸에서 못 읽은 것
    await enter('office', '#stocktakes', []);
    Object.assign(more, { 'GET /suppliers': () => ok({ suppliers: [] }), 'GET /stock': () => ok({ places: [], rows: [], totals: {} }) });
    globalThis.location.hash = '#stock';
    await page.settle();
    page.$('#stock-q').focus();
    page.scan(IMEI);
    await page.settle();
    assert.deepEqual([tellings(), ears()], [['IMEI예요. 일련번호 바코드를 찍어 주세요'], 1]);
    // 찍은 상품 바코드가 붙을 번호가 없을 때
    await openBox();
    for (const [text, rings, says] of [['1234567', 0, /1234567 넣었어요/], [EAN, 0, /1234567에 상품 바코드를 붙였어요/], [EAN, 1, /상품 바코드가 잇달아 찍혀서 짝을 모르겠어요|앞에서 찍은 상품 바코드예요/]]) {
      page.scan(text);
      await page.settle();
      assert.match(page.text('#intake-status'), says);
      assert.equal(ears(), rings, `${text}: ${page.text('#intake-status')}`);
    }
    // 서버에 못 물었을 때: 찍은 것만이에요
    for (const [put, rings] of [[() => page.scan(APPLE), 1], [() => page.paste(APPLE, page.body), 0]]) {
      await enter('office', '#stocktakes', [APPLE]);
      more['POST /lookup'] = () => null;
      away();
      ears();
      await put();
      await page.settle();
      assert.match(tellings().join(), /서버에 닿지 않아요/);
      assert.equal(ears(), rings);
    }
  });
});

test('찍기: 글 칸 안에서 찍는 가운데 섞여 오는 안 보이는 글쇠(GS · ETX는 Ctrl+글쇠)도 브라우저의 바로 가기로 안 새요. 사람의 바로 가기는 그대로예요', async () => {
  for (const [hash, sel] of [['#intake', '#intake-text'], ['#lookup', '#lookup-text']]) {
    await enter('office', hash, [APPLE]);
    newScanner();
    page.$(sel).focus();
    page.clock += 2000;
    [...'SQW3RT'].forEach(c => page.key(c, 5));
    assert.ok(page.key(']', 5, { ctrlKey: true }).defaultPrevented, `${sel}: GS`);
    [...'5YU8P'].forEach(c => page.key(c, 5));
    assert.ok(page.key('c', 5, { ctrlKey: true }).defaultPrevented, `${sel}: ETX`);
    page.key('Enter', 5);
    await page.settle();
    assert.deepEqual(hash === '#intake' ? listed() : headed(), [APPLE], sel);
    page.clock += 2000;
    page.hand('1234');
    assert.ok(!page.key('v', 180, { ctrlKey: true }).defaultPrevented, `${sel}: 사람이 누른 Ctrl+V를 막았어요`);
  }
});

test('찍기: 앞자리로는 모르는 긴 바코드(송장 · 옛 아이폰 열두 자)가 멈칫해서 앞부분이 먼저 들어갔으면, 나머지가 왔을 때 도로 빼고 다시 찍으라고 해요', async () => {
  assert.deepEqual([['1234567', '89012'], ['1234567', '8'], ['C8PTESTSN0', '12'], ['1234567', 'AB'], ['1234567', '7654321'], [APPLE, '7654321'], [APPLE, EAN], ['1234567', '']].map(x => E.tornScan(...x)), [true, true, true, false, false, false, false, false]);
  await withEar(async ears => {
    for (const role of ['office', 'staff']) {
      for (const at of ['#intake-text', '#intake-supplier', null]) {
        for (const [text, cut, waits] of [['512345678904', 7, [650, 950]], ['51234567890', 7, [800]], ['C8PTESTSN012', 10, [450, 900]]]) {
          for (const wait of waits) {
            for (const end of [null, 'Enter']) {
              await openBox(role);
              await shoot('GPTEST0001');
              if (at) page.$(at).focus(); else away();
              ears();
              page.scan(text.slice(0, cut), null);
              await page.ring(120);
              await page.ring(wait - 120);
              assert.deepEqual(listed(), ['GPTEST0001', text.slice(0, cut)], '이 시험은 앞부분이 먼저 들어간 때를 봐요');
              page.clock -= 5;
              [...text.slice(cut), ...(end ? [end] : [])].forEach(c => page.key(c, 5));
              if (!end) await page.ring(1000);
              await page.settle();
              const why = `${role} ${at} ${wait}ms ${text.slice(0, cut)}|${text.slice(cut)} ${end}`;
              assert.deepEqual([listed(), page.$('#intake-text').value, ears()], [['GPTEST0001'], '', 1], why);
              assert.match(page.text('#intake-status'), /^덜 읽혔어요\. 다시 찍어 주세요/, why);
              // 다시 찍으면 그대로예요
              page.clock += 2000;
              await shoot('7654321');
              assert.deepEqual([listed(), ears()], [['GPTEST0001', '7654321'], 0], why);
            }
          }
        }
      }
    }
    // 쉬지 않고 이어 찍은 번호들과, 바로 뒤에 손으로 친 글은 나머지가 아니에요
    for (const list of [['1234567', '7654321', APPLE], [APPLE, '1234567'], ['1234567', APPLE, '7654321']]) {
      for (const gap of [450, 700, 950]) {
        await openBox();
        for (const text of list) {
          page.clock += gap - 1000;
          page.scan(text, null);
          await page.ring(120);
          if (gap > 600) { await page.ring(480); page.clock -= 600; } else page.clock -= 120;
        }
        await page.ring(1100);
        await page.ring(1100);
        assert.deepEqual([listed(), ears(), page.$('#intake-text').value], [list, 0, ''], `${list} ${gap}`);
      }
    }
    await openBox();
    page.scan('1234567', null);
    await page.ring(120);
    await page.ring(480);
    page.hand('12');
    await page.ring(1100);
    assert.deepEqual([listed(), page.$('#intake-text').value, ears()], [['1234567'], '12', 0]);
    // [번호 찾기]에서는 찾은 것이 틀렸다고만 해요
    await enter('office', '#lookup', ['5123456']);
    newScanner();
    page.$('#lookup-text').focus();
    page.scan('5123456', null);
    await page.ring(120);
    await page.ring(480);
    [...'78904'].forEach(c => page.key(c, 5));
    await page.ring(1000);
    assert.deepEqual([tellings().at(-1), ears()], ['덜 읽혔어요. 다시 찍어 주세요', 1]);
  });
});

test('찍기: 한글을 조합하던 손님 이름 칸에 찍으면, 되돌린 뒤에 늦게 들어오는 조합 글자도 남지 않아요. 그 뒤에 사람이 친 것은 그대로예요', async () => {
  const ime = c => page.key('Process', 5, { code: /\d/.test(c) ? `Digit${c}` : `Key${c}`, isComposing: true });
  for (const end of ['Enter', 'Tab']) {
    for (const [wait, told] of [[0, false], [5, false], [250, false], [5, true]]) {
      await enter('staff', '#consult');
      await page.click(page.button('접수'));
      const box = page.$('#slip-cust-name');
      box.focus();
      page.hand('김가상');
      page.clock += 1000;
      const seen = tellings().length;
      [...'SQW3RT5YU8P'].forEach(ime);
      box.put('ㄴㅂㅈ3ㄱㅅ5ㅛㅕ8');
      page.key('Process', 5, { code: end, isComposing: true });
      assert.equal(box.value, '김가상');
      // 조합하던 글자는 되돌린 뒤에 들어와요. 조합이 끝났다는 알림은 올 때도, 안 올 때도 있어요
      page.clock += wait;
      box.put('ㅖ');
      page.fire(box, 'input', { inputType: 'insertText' });
      if (told) page.fire(box, 'compositionend');
      await page.ring(0);
      const why = `${end} ${wait}ms ${told}`;
      assert.deepEqual([box.value, tellings().slice(seen)], ['김가상', ['일련번호 칸을 누르고 찍어 주세요']], why);
      page.clock += 400;
      page.hand('님');
      await page.ring(0);
      assert.equal(box.value, '김가상님', why);
    }
  }
});

test('찍기: 긴 바코드가 어디에서 0.35 ~ 0.95초 멈칫해도 앞부분 · 뒷부분이 다른 번호로 들어가지 않아요(옛 아이폰, 모르는 열네 자와 아홉 자리, 갤럭시 원문)', async () => {
  await withEar(async ears => {
    const bad = [];
    for (const at of ['#intake-text', '#intake-supplier', null]) {
      for (const [text, number, gaps] of [['SC8PTESTSN012', 'C8PTESTSN012', [5, 40]], ['C8PTESTSN012', 'C8PTESTSN012', [5, 40]], ['881234567', null, [5, 40]], ['C8PTESTSN012AB', null, [5, 80]], ['SMA175AA43754951', '4375495', [5, 80]], ['SMA175AA55023585', null, [5]]]) {
        for (const gap of gaps) {
          for (let cut = gap > 50 ? 3 : 2; cut < text.length; cut += 1) {
            for (const wait of [350, 700, 950]) {
              for (const end of [null, 'Enter']) {
                await openBox();
                await shoot('GPTEST0001');
                if (at) page.$(at).focus(); else away();
                ears();
                page.scan(text.slice(0, cut), null, gap);
                await page.ring(wait - gap);
                [...text.slice(cut), ...(end ? [end] : [])].forEach(c => page.key(c, gap));
                await page.settle();
                await page.ring(1100);
                await page.ring(1100);
                const got = listed().slice(1).filter(n => n !== number);
                if (got.length) bad.push(`${at} ${text} ${gap}ms ${cut}자 뒤 ${wait}ms ${end}: ${got}`);
              }
            }
          }
        }
      }
    }
    assert.deepEqual(bad, []);
  });
});

test('찍개 알아보기: 고르게 친 서너 자 뒤에 바로 찍은 것은 이어 보지만, 사람이 이어 친 것은 찍기가 아니에요', () => {
  const run = (parts, gap, end) => {
    const meter = keyMeter();
    let t = 1000;
    let text = '';
    const ok = (from, to) => E.wholeScan(text.slice(from, to));
    for (const [part, step, rest] of parts) {
      t += rest;
      [...part].forEach((c, i) => { t += i ? step : 0; meter.hit(t, text.length); text += c; });
    }
    return meter.fast(t + gap, ok, end) ? text.slice(meter.at(ok)) : null;
  };
  assert.equal(run([['SMA175', 80, 0], ['AA43754951', 80, 600]], 80, true), 'SMA175AA43754951');
  // 사람이 고르게 나눠 친 일곱 자리 · 금액
  for (const [a, b] of [['123', '4567'], ['1250', '000'], ['123456', '7'], ['1234', '567']]) assert.equal(run([[a, 80, 0], [b, 80, 600]], 80, true), null, `${a} ${b}`);
  // 손으로 친 앞의 글에 바로 이어 찍은 아이폰 번호는 S가 붙어 확실해요
  assert.equal(run([['abc', 80, 0], ['SQW3RT5YU8P', 5, 600]], 5, true), 'SQW3RT5YU8P');
});

test('찍기: 끝 글쇠를 안 보내는 찍개로 모르는 바코드를 찍고 1초 안에 다음 것을 찍어도, 모르는 것을 말없이 버리지 않아요', async () => {
  await withEar(async ears => {
    for (const at of ['#intake-text', '#intake-supplier', null]) {
      for (const odd of ['R3CXTEST12B', 'R3CXTEST-0012', '512345678904']) {
        for (const gap of [450, 700, 950]) {
          for (const next of ['SQW3RT5YU8P', '7654321', 'GPTEST0002']) {
            await openBox();
            await shoot('GPTEST0001');
            if (at) page.$(at).focus(); else away();
            ears();
            page.scan(odd, null);
            await page.ring(120);
            await page.ring(gap - 120);
            page.clock -= 1000;
            page.scan(next, null);
            await page.ring(1100);
            await page.settle();
            await page.ring(1100);
            assert.deepEqual([listed(), ears() > 0], [['GPTEST0001', next.replace(/^SQ/, 'Q')], true], `${at} ${odd} ${gap}ms ${next}`);
          }
        }
      }
    }
    // [입고하기]가 아닌 화면에서도 그래요
    for (const odd of ['R3CXTEST12B', 'R3CXTEST-0012', '512345678904']) {
      await enter('staff', '#myslips', []);
      newScanner();
      away();
      ears();
      page.scan(odd, null);
      await page.ring(120);
      await page.ring(580);
      page.clock -= 1000;
      page.scan('SQW3RT5YU8P', null);
      await page.ring(1100);
      await page.settle();
      await page.ring(1100);
      await page.settle();
      assert.deepEqual([page.hash(), listed(), ears() > 0], ['#intake', ['QW3RT5YU8P'], true], odd);
    }
    // [번호 찾기] · 접수의 일련번호 칸 · 글 칸 밖에서 [번호 찾기]로 갈 때도, 잘못 찍은 것 뒤의 맞는 번호가 들어가요
    for (const odd of ['512345678904', '1PMTXA3KH/A']) {
      for (const next of ['7654321', 'GPTEST0002']) {
        const two = async () => {
          newScanner();
          ears();
          page.scan(odd, null);
          await page.ring(120);
          await page.ring(580);
          page.clock -= 1000;
          page.scan(next, null);
          await page.ring(1100);
          await page.settle();
          await page.ring(1100);
          await page.settle();
        };
        await enter('office', '#lookup', [next]);
        page.$('#lookup-text').focus();
        await two();
        assert.deepEqual([headed(), ears() > 0], [[next], true], `번호 찾기 ${odd} ${next}`);
        await enter('office', '#stocktakes', [next]);
        away();
        await two();
        assert.deepEqual([page.hash(), ears() > 0], [`#lookup/${next}`, true], `칸 밖 ${odd} ${next}`);
        await slip();
        serial().focus();
        await two();
        assert.equal(serial().value, next, `접수 ${odd} ${next}`);
      }
    }
    // 그래도 붙은 채 못 나눈 것은 둘 다 다시 찍으라고 해요
    await openBox();
    ears();
    await shoot('R3CXTESTGPTEST0002');
    assert.deepEqual([listed(), badLines().length, page.text('#intake-status'), ears()], [[], 1, '둘이 붙어서 못 읽었어요. 둘 다 다시 찍어 주세요', 1]);
    assert.deepEqual([E.readScan('R3CXTESTGPTEST0002').say, E.readScan('5123456789047654321').say], ['둘이 붙어서 못 읽었어요. 둘 다 다시 찍어 주세요', '둘이 붙어서 못 읽었어요. 둘 다 다시 찍어 주세요']);
    // 하나가 이만큼 긴 바코드(유심 번호 · 상품 바코드와 날짜)는 붙은 것이 아니에요
    for (const one of ['8982301234567890123', '01088060976794311', 'SMA175AA12345678Z9']) assert.doesNotMatch(E.readScan(one).say, /둘이 붙어서/, one);
  });
});

test('찍기: 운송장 칸에 송장을 찍고 1초 안에 다음 것을 찍어도, 둘이 한 덩어리 운송장으로 붙지 않아요', async () => {
  await withEar(async () => {
    const paper = () => page.$('#intake-tracking').value;
    for (const pace of [8, 30, 70]) {
      for (const ship of ['512345678904', '5123456789', '51234567890123']) {
        for (const wait of [450, 700, 900]) {
          for (const next of ['7654321', 'GPTEST0002', 'SQW3RT5YU8P', EAN]) {
            await openBox();
            await shoot('1234567');
            page.$('#intake-tracking').focus();
            page.scan(ship, null, pace);
            page.clock += wait - 1000 - pace;
            page.scan(next, null, pace);
            await page.ring(1100);
            await page.settle();
            await page.ring(1100);
            const why = `${pace}ms ${ship.length}자리 ${wait}ms ${next}`;
            assert.deepEqual([paper(), listed()], [ship, next === EAN ? ['1234567'] : ['1234567', next.replace(/^SQ/, 'Q')]], why);
            if (next === EAN) assert.match(page.text('#intake-status'), /상품 바코드/, why);
          }
        }
      }
    }
    // 송장 둘을 이어 찍으면 둘 다 운송장이에요
    await openBox();
    page.$('#intake-tracking').focus();
    page.scan('512345678904', null);
    page.clock += 700 - 1000;
    page.scan('612345678904', null);
    await page.ring(1100);
    await page.ring(1100);
    assert.deepEqual([paper().split(/[, ]+/), listed()], [['512345678904', '612345678904'], []]);
  });
});

/** 끝 글쇠 없는 찍개: text의 cut자 뒤에서 stall만큼 멈칫하고, 마지막 글자 뒤 rest만큼 조용해요. */
const torn = async (text, pace, cut = 0, stall = 0, rest = 0) => {
  page.clock -= 1000;
  if (cut) {
    page.scan(text.slice(0, cut), null, pace);
    for (const ms of [120, Math.min(480, stall - 120), stall - 600].filter(ms => ms > 0)) await page.ring(ms);
    page.clock -= 1000;
  }
  page.scan(text.slice(cut), null, pace);
  if (!rest) return;
  for (const ms of [120, Math.min(480, rest - 120), rest - 600].filter(ms => ms > 0)) await page.ring(ms);
};

test('찍기: 멈칫해서 갈라진 바코드 뒤 1초 안에 다음 것을 찍어도, 조각이 번호로 들어가지 않아요', async () => {
  await withEar(async ears => {
    const next = 'SQW3RT5YU8P';
    for (const [text, pace, cuts] of [['512345678904', 8, [5, 7]], [IMEI, 8, [7, 8]], [EAN, 8, [6, 7]], ['512345678904', 75, [5, 7]], [IMEI, 75, [7]], [EAN, 75, [6, 7]]]) {
      for (const cut of cuts) {
        for (const stall of [450, 700, 950]) {
          for (const rest of [450, 700, 950]) {
            await openBox();
            await shoot('GPTEST0001');
            page.$('#intake-text').focus();
            page.clock += 1500;
            ears();
            await torn(text, pace, cut, stall, rest);
            await torn(next, pace);
            await page.ring(1100);
            await page.settle();
            await page.ring(1100);
            const why = `${text.length}자리 ${pace}ms ${cut}자 뒤 ${stall}ms · 다음 것까지 ${rest}ms`;
            assert.deepEqual([listed(), page.$('#intake-text').value], [['GPTEST0001', 'QW3RT5YU8P'], ''], why);
            if (text !== EAN) assert.ok(ears() > 0, why);
            // 먼저 넣었다가 뺀 번호는, 다음 것의 말에 덮여도 알림에 남아요
            if (text === '512345678904' && pace === 8 && cut === 7 && stall === 700) assert.match(page.text('#intake-bad'), /5123456은\(는\) 덜 읽힌 번호라 뺐어요/, why);
          }
        }
      }
    }
    // 먼저 넣은 것이 맞는 번호이고 다음 상품 바코드가 멈칫한 것이면 그대로예요
    for (const first of [next, '7654321']) {
      for (const cut of [5, 6, 7]) {
        for (const stall of [450, 950]) {
          await openBox();
          page.$('#intake-text').focus();
          page.clock += 1500;
          ears();
          await torn(first, 8, 0, 0, 700);
          await torn(EAN, 8, cut, stall);
          await page.ring(1100);
          await page.settle();
          await page.ring(1100);
          assert.deepEqual([listed(), ears(), page.$('#intake-text').value], [[first.replace(/^SQ/, 'Q')], 0, ''], `${first} ${cut} ${stall}`);
          assert.match(page.text('#intake-status'), /상품 바코드를 (?:읽었어요|붙였어요)/);
        }
      }
    }
    // 어느 쪽이 갈라진 것인지 모르면 하나도 안 넣고 말해요
    await openBox();
    page.$('#intake-text').focus();
    page.clock += 1500;
    ears();
    await torn('5123456', 8, 0, 0, 700);
    await torn('78904', 8, 0, 0, 500);
    await torn('7654321', 8);
    await page.ring(1100);
    await page.settle();
    await page.ring(1100);
    assert.deepEqual([listed(), page.$('#intake-text').value, ears() > 0], [[], '', true]);
    assert.match(page.text('#intake-status'), /^덜 읽혔어요\. 다시 찍어 주세요/);
    // 글 칸 밖: 재고 조사 · 내 접수
    for (const [role, hash] of [['office', '#stocktakes'], ['staff', '#myslips']]) {
      for (const [cut, stall] of [[5, 450], [5, 950], [7, 450], [7, 700]]) {
        await enter(role, hash, []);
        newScanner();
        away();
        page.clock += 1500;
        ears();
        await torn('512345678904', 8, cut, stall, 700);
        await torn(next, 8);
        await page.ring(1100);
        await page.settle();
        await page.ring(1100);
        await page.settle();
        assert.deepEqual([page.hash(), listed(), ears() > 0], ['#intake', ['QW3RT5YU8P'], true], `${hash} ${cut} ${stall}`);
      }
    }
  });
});

test('찍기: 글 칸 밖에서 송장이 멈칫해서 앞 일곱 자리가 먼저 들어갔으면, 나머지가 왔을 때 도로 빼요. 서버의 답이나 목록을 기다리는 때도요', async () => {
  await withEar(async ears => {
    for (const [role, hash] of [['staff', '#myslips'], ['office', '#stocktakes']]) {
      await enter(role, hash, []);
      newScanner();
      away();
      page.clock += 1500;
      ears();
      await torn('5123456', 8, 0, 0, 700);
      assert.deepEqual([page.hash(), listed()], ['#intake', ['5123456']], '이 시험은 앞부분이 먼저 들어간 때를 봐요');
      await torn('78904', 8);
      await page.ring(1100);
      await page.settle();
      assert.deepEqual([listed(), ears()], [[], 1], hash);
      assert.match(page.text('#intake-status'), /^덜 읽혔어요\. 다시 찍어 주세요/, hash);
    }
    // 번호를 서버에 묻는 사이에 나머지가 왔어요
    await enter('office', '#stocktakes', []);
    newScanner();
    away();
    let answer = null;
    Object.assign(more, { 'POST /lookup': body => new Promise(done => { answer = () => done(ok({ results: body.numbers.map(number => ({ number, units: [] })) })); }) });
    page.clock += 1500;
    ears();
    await torn('5123456', 8, 0, 0, 700);
    await torn('78904', 8);
    await page.ring(1100);
    assert.deepEqual([tellings().at(-1), ears()], ['덜 읽혔어요. 다시 찍어 주세요', 1]);
    answer();
    await page.settle();
    assert.equal(page.hash(), '#stocktakes', '덜 읽힌 번호를 가지고 옮겨 갔어요');
    // [입고하기]가 목록을 받는 사이에도요
    let lists = null;
    await enter('office', '#stocktakes', []);
    newScanner();
    more['GET /intake/lists'] = () => new Promise(done => { lists = () => done(ok(LISTS)); });
    globalThis.location.hash = '#intake';
    await page.settle();
    page.$('#intake-text').focus();
    page.clock += 1500;
    ears();
    await torn('1234567', 8, 0, 0, 1200);
    await torn('5123456', 8, 0, 0, 700);
    await torn('78904', 8);
    await page.ring(1100);
    assert.deepEqual([page.text('#intake-status'), ears()], ['덜 읽혔어요. 다시 찍어 주세요 · 5123456은(는) 뺐어요', 1]);
    lists();
    await page.settle();
    assert.deepEqual(listed(), ['1234567']);
  });
});

test('찍기: 글 칸 밖에서 느린 찍개로 일곱 자리를 이어 찍으면, 둘째부터 찍은 것인 줄 알고 첫째도 같이 넘겨요', async () => {
  await withEar(async () => {
    for (const [role, hash] of [['office', '#stocktakes'], ['staff', '#myslips']]) {
      for (const list of [['1234567', '7654321'], ['1234567', '7654321', 'SQW3RT5YU8P'], ['1234567', 'SQW3RT5YU8P']]) {
        await enter(role, hash, []);
        newScanner();
        away();
        page.clock += 3000;
        for (const text of list) {
          page.scan(text, null, 70);
          for (const ms of [120, 500, 880]) await page.ring(ms);
          page.clock -= 1000;
        }
        await page.ring(1100);
        await page.settle();
        assert.deepEqual([page.hash(), listed()], ['#intake', list.map(t => t.replace(/^SQ/, 'Q'))], `${hash} ${list}`);
      }
    }
    // 하나뿐이면 사람이 빨리 친 것과 같아서 아무것도 안 해요. 한참 뒤의 것과도 안 이어요
    await enter('office', '#stocktakes', []);
    newScanner();
    away();
    page.scan('1234567', null, 70);
    await page.ring(1100);
    page.clock += 15_000;
    page.scan('SQW3RT5YU8P', null, 70);
    await page.ring(1100);
    await page.settle();
    assert.deepEqual(listed(), ['QW3RT5YU8P']);
  });
});

test('찍기: 찍는 가운데 커서가 다른 칸으로 가서 바코드가 둘로 갈라지면, 어느 쪽도 번호로 안 넣고 다시 찍으라고 해요', async () => {
  await withEar(async ears => {
    for (const [from, to] of [['#intake-text', '#intake-note'], ['#intake-note', '#intake-text'], ['#intake-text', '#intake-tracking']]) {
      for (const [text, cut] of [['512345678904', 7], ['512345678904', 5], [IMEI, 8]]) {
        await openBox();
        await shoot('GPTEST0001');
        await page.click(page.button('더 적기'));
        page.$(from).focus();
        page.clock += 1500;
        ears();
        page.scan(text.slice(0, cut), null);
        page.clock += 300;
        page.$(to).focus();
        [...text.slice(cut)].forEach(c => page.key(c, 5));
        await page.ring(1100);
        await page.settle();
        await page.ring(1100);
        const why = `${from} → ${to} ${cut}자`;
        assert.deepEqual([listed(), page.$(from).value, page.$(to).value, ears()], [['GPTEST0001'], '', '', 1], why);
        assert.equal(tellings().at(-1), '덜 읽혔어요. 다시 찍어 주세요', why);
        // 다시 찍으면 그대로예요
        page.clock += 2000;
        page.$('#intake-text').focus();
        await shoot('7654321');
        assert.deepEqual(listed(), ['GPTEST0001', '7654321'], why);
      }
    }
    // 사람이 치다가 칸을 옮긴 것은 그대로예요
    await openBox();
    await page.click(page.button('더 적기'));
    page.$('#intake-note').focus();
    page.hand('1250000');
    page.$('#intake-text').focus();
    page.hand('12');
    assert.deepEqual([page.$('#intake-note').value, page.$('#intake-text').value], ['1250000', '12']);
  });
});

test('찍기: 첫 글자나 둘째 글자 뒤에서 멈칫해도 끝까지 읽어요(접수의 일련번호 칸까지)', async () => {
  for (const [text, number] of [['SQW3RT5YU8P', 'QW3RT5YU8P'], ['SMA175AA43754951', '4375495'], [EAN, null]]) {
    for (const gap of [5, 40, 80]) {
      for (const cut of [1, 2]) {
        for (const wait of [350, 950]) {
          for (const end of [null, 'Enter', 'Tab']) {
            const why = `${text} ${gap}ms ${cut}자 뒤 ${wait}ms ${end}`;
            const shootIt = async () => {
              page.scan(text.slice(0, cut), null, gap);
              await page.ring(wait - gap);
              [...text.slice(cut), ...(end ? [end] : [])].forEach(c => page.key(c, gap));
              await page.settle();
              await page.ring(1100);
              await page.settle();
            };
            await openBox();
            await shoot('GPTEST0001');
            away();
            await shootIt();
            assert.deepEqual(listed(), ['GPTEST0001', ...(number ? [number] : [])], why);
            if (!number) continue;
            await slip();
            newScanner();
            const cell = page.$('#slip-deal-serial');
            cell.value = '';
            cell.focus();
            await shootIt();
            assert.equal(cell.value, number, `접수 ${why}`);
          }
        }
      }
    }
  }
});

test('찍기: 우리가 먼저 넣은 뒤에 늦게 온 Enter · 덤으로 온 끝 글쇠는 단추를 누르거나 커서를 옮기지 않아요', async () => {
  await enter('office', '#intake', []);
  newScanner();
  page.$('#intake-text').focus();
  for (const ends of [['Enter', 'Enter'], ['Tab', 'Enter'], ['Enter', 'Tab'], ['Enter', 'LF']]) {
    page.scan(`S${APPLE}`, null);
    const got = ends.map(k => (k === 'LF' ? page.key('j', 5, { ctrlKey: true }) : page.key(k, 5)));
    await page.settle();
    assert.ok(got.every(ev => ev.defaultPrevented), `${ends}: 커서를 옮기거나 브라우저의 바로 가기로 샜어요`);
    assert.deepEqual([listed(), page.$('#intake-text').value, page.doc.activeElement.id], [[APPLE], '', 'intake-text'], ends.join());
  }
  // [번호 찾기]에서는 둘째 Enter가 빈 줄을 만들지 않아요
  await enter('office', '#lookup', [APPLE]);
  page.scan(APPLE, null);
  ['Enter', 'Enter'].forEach(k => page.key(k, 5));
  await page.settle();
  assert.equal(page.$('#lookup-text').value, `${APPLE}\n`);
  // Enter 앞에서 멈칫한 찍개: 먼저 찾은 뒤에 온 Enter가 찾은 화면의 단추를 누르면 안 돼요
  await enter('office', '#stocktakes', ['1234567']);
  newScanner();
  away();
  page.scan('SMA175AA1234567Z', null);
  await page.ring(130);
  assert.equal(page.hash(), '#lookup/1234567');
  let pushed = 0;
  const btn = page.doc.createElement('button');
  btn.addEventListener('click', () => { pushed += 1; });
  page.$('.view-body').append(btn);
  btn.focus();
  page.key('Enter', 150);
  assert.equal(pushed, 0, '늦게 온 Enter가 단추를 눌렀어요');
  page.key('Enter', 900);
  assert.equal(pushed, 1, '사람이 누른 Enter까지 막았어요');
});

test('찍기: 쉬지 않고 이어 찍어도 하나도 안 빠지고, 옮겨 간 화면의 칸에 찌꺼기가 안 남아요', async () => {
  const eight = Array.from({ length: 8 }, (_, i) => `GPTEST000${i}`);
  /** wait: 앞 번호의 Enter와 다음 번호 사이(ms). ticks: 글쇠마다 화면이 일할 틈. */
  const burst = async (wait, ticks) => {
    away();
    page.clock += 1000;
    for (const [i, number] of eight.entries()) {
      for (const [k, c] of [...number, 'Enter'].entries()) {
        page.key(c, i && !k ? wait : 5);
        await page.settle(ticks);
      }
    }
    await page.settle();
    await page.ring(400);
    await page.ring(400);
  };
  for (const [role, from, there] of [['staff', '#myslips', []], ['office', '#stocktakes', []], ['office', '#stocktakes', eight]]) {
    for (const wait of [0, 30, 60, 90]) {
      for (const ticks of [0, 1, 4]) {
        await enter(role, from, there);
        await burst(wait, ticks);
        const why = `${role} · ${wait}ms · ${ticks}`;
        if (there.length) assert.deepEqual([page.hash().split('/')[0], headed()], ['#lookup', eight], why);
        else assert.deepEqual([page.hash(), listed(), page.$('#intake-text').value], ['#intake', eight, ''], why);
        assert.ok(!tellings().some(t => /닫은|않아요|주세요$/.test(t)), `${why}: ${tellings().join(' / ')}`);
      }
    }
  }
});

// ───────── PX-2 어디서나 붙이기 ─────────

const SHEET = `모델\t색\t번호\nSM-S942N_256G\t블랙\t1234567\n아이폰 17 프로 256\t블랙\t${APPLE}\n합계\t2대`;

test('붙이기: 번호가 모두 서버에 있으면 [번호 찾기]. 빼놓은 줄이 있으면 말해요', async () => {
  await enter('office', '#stocktakes', ['1234567', APPLE]);
  const ev = await page.paste(SHEET, away());
  assert.ok(ev.defaultPrevented);
  assert.equal(page.hash(), `#lookup/1234567,${APPLE}`);
  assert.deepEqual(headed(), ['1234567', APPLE]);
  assert.deepEqual(tellings(), ['붙인 번호 2개를 [번호 찾기]에서 찾았어요 · 번호가 없는 줄 2개는 뺐어요']);
});

test('붙이기: 하나라도 서버에 없으면 글을 통째로 [입고하기]에. 넣지는 않아요', async () => {
  await enter('admin', '#stocktakes', ['1234567']);
  await page.paste(SHEET, away());
  assert.equal(page.hash(), '#intake');
  assert.deepEqual(listed(), ['1234567', APPLE]);
  assert.match(page.posts('/intake/read')[0].body.rows[1].name, /아이폰 17 프로/, '모델 이름이 안 넘어갔어요');
  assert.deepEqual(page.posts('/intake'), []);
  assert.deepEqual(tellings(), ['서버에 없는 번호가 있어서 붙인 글을 [입고하기]로 가져왔어요. [입고 완료]를 눌러야 들어가요']);
});

const WAIT = { state: 'pending', confirmed: false };
/** 로그인해서 그 화면을 열어요. 번호들은 서버에 있고, at(번호 → 상태)에 없는 것은 [확인]까지 끝난 재고예요. */
async function enterAt(role, hash, at, numbers = [APPLE, APPLE2]) {
  await enter(role, hash, numbers);
  more['POST /lookup'] = body => ok({ results: body.numbers.map(query => ({ query, units: numbers.includes(query) ? [{ ...unitOf(query), confirmed: true, ...at[query] }] : [] })) });
}

test('붙이기: [확인 대기] 목록이나 묶음 화면에 확인 대기인 폰의 번호와 모델이 같이 든 글을 붙이면, 번호가 다 서버에 있어도 글을 통째로 [입고하기]에. 번호만 든 글은 지금처럼 [번호 찾기]예요', async () => {
  const text = `아이폰 17 프로 256 실버\n${APPLE} KT\n${APPLE2} KT\n입고가 95만`;
  const both = { [APPLE]: WAIT, [APPLE2]: WAIT };
  for (const [role, hash] of [['office', '#pending'], ['admin', '#batch/b-1']]) {
    await enterAt(role, hash, both);
    const ev = await page.paste(text, away());
    assert.ok(ev.defaultPrevented);
    assert.equal(page.hash(), '#intake', hash);
    assert.deepEqual(listed(), [APPLE, APPLE2]);
    assert.match(page.posts('/intake/read')[0].body.rows[1].name, /아이폰 17 프로/, '모델 이름이 안 넘어갔어요');
    assert.deepEqual([page.posts('/intake'), page.posts('/intake/fill')], [[], []]);
    assert.deepEqual(tellings(), ['붙인 글을 [입고하기]로 가져왔어요. 아직 안 넣었어요. 목록을 봐 주세요']);
    for (const only of [`${APPLE}\n${APPLE2}`, `이 번호 확인 부탁드려요\n${APPLE}\n${APPLE2} KT`, `일련번호\t통신사\n${APPLE}\tKT\n${APPLE2}\tSKT`]) {
      await enterAt(role, hash, both);
      await page.paste(only, away());
      assert.equal(page.hash(), `#lookup/${APPLE},${APPLE2}`, only);
    }
  }
  // 다른 화면 · 손님 글 · 찍은 것은 그대로예요
  await enterAt('office', '#confirmed', both);
  await page.paste(text, away());
  assert.equal(page.hash(), `#lookup/${APPLE},${APPLE2}`);
  await enterAt('office', '#pending', both, [APPLE]);
  await page.paste(`김가상 900101-1234567 010-1234-5678\n아이폰 17 프로 256 실버 ${APPLE}`, away());
  assert.equal(page.hash(), `#lookup/${APPLE}`);
  await enterAt('office', '#pending', both);
  away();
  page.scan(APPLE);
  await page.settle();
  assert.equal(page.hash(), `#lookup/${APPLE}`);
  // 저장 안 한 것이 있으면 옮기지 않아요
  await enterAt('office', '#pending', both);
  const box = page.doc.createElement('input');
  box.setAttribute('data-model', '7');
  box.value = '900000';
  page.$('.view-body').append(box);
  await page.paste(text, away());
  assert.equal(page.hash(), '#pending');
});

test('붙이기: [확인]이 끝난 묶음 화면이면 채울 칸이 없으니 지금처럼 [번호 찾기]예요. 하나라도 확인 대기면(확인 전에 팔린 폰도) [입고하기]예요', async () => {
  const text = `아이폰 17 프로 256 실버\n${APPLE} KT\n${APPLE2} KT`;
  const lookup = `#lookup/${APPLE},${APPLE2}`;
  for (const [at, want] of [
    [{}, lookup], [{ [APPLE]: { state: 'out' } }, lookup],
    [{ [APPLE2]: WAIT }, '#intake'], [{ [APPLE2]: { state: 'out', confirmed: false } }, '#intake'],
  ]) {
    await enterAt('office', '#batch/b-1', at);
    await page.paste(text, away());
    assert.equal(page.hash(), want, JSON.stringify(at));
  }
  // 서버에 없는 번호가 섞였으면 그것도 말하고, 다 없는 번호면 새 폰이에요
  await enterAt('office', '#pending', { [APPLE]: WAIT }, [APPLE]);
  await page.paste(text, away());
  assert.deepEqual([page.hash(), tellings()], ['#intake', ['서버에 없는 번호가 있어서 붙인 글을 [입고하기]로 가져왔어요. 아직 안 넣었어요. 목록을 봐 주세요']]);
  await enterAt('office', '#pending', {}, []);
  await page.paste(text, away());
  assert.deepEqual([page.hash(), tellings()], ['#intake', ['서버에 없는 번호가 있어서 붙인 글을 [입고하기]로 가져왔어요. [입고 완료]를 눌러야 들어가요']]);
});

test('붙이기: 모델 없이 입고가만 적힌 글도 [확인 대기]에서는 [입고하기]로 가요. [번호 찾기]로 가면 입고가를 버려요', async () => {
  for (const text of [`일련번호\t통신사\t입고가\n${APPLE}\tKT\t950,000\n${APPLE2}\tSKT\t970,000`, `${APPLE} 입고가 95만\n${APPLE2} 입고가 97만`]) {
    await enterAt('office', '#pending', { [APPLE]: WAIT, [APPLE2]: WAIT });
    await page.paste(text, away());
    assert.equal(page.hash(), '#intake', text);
  }
});

test('붙이기: 직원은 묻지 않고 [입고하기]예요', async () => {
  await enter('staff', '#myslips', ['1234567', APPLE]);
  await page.paste(SHEET, away());
  assert.equal(page.hash(), '#intake');
  assert.deepEqual(listed(), ['1234567', APPLE]);
  assert.deepEqual(page.posts('/lookup'), []);
  assert.deepEqual(tellings(), ['붙인 글을 [입고하기]로 가져왔어요. [입고 완료]를 눌러야 들어가요']);
});

test('붙이기: 번호가 없는 글 · 빈 글이면 아무 일도 안 해요. 글 칸에 붙인 것은 번호가 있어도 그 칸의 것이에요', async () => {
  await enter('office', '#stock', ['1234567']);
  for (const text of ['김가상 010-1234-5678', '안녕하세요', ' ']) {
    const ev = await page.paste(text, away());
    assert.ok(!ev.defaultPrevented, text);
  }
  const pin = page.doc.createElement('input');
  page.$('.view-body').append(pin);
  pin.focus();
  await page.paste('1234567');
  assert.equal(pin.value, '1234567');
  assert.equal(page.hash(), '#stock');
  assert.deepEqual([tellings(), page.posts('/lookup')], [[], []]);
});

test('붙이기: 창이 떠 있거나 저장 안 한 것이 있으면 옮기지 않고 한 줄로 말해요', async () => {
  await enter('office', '#stocktakes', ['1234567']);
  const { askYes } = await import('../dom.js');
  askYes('정말요?');
  await page.paste('1234567', away());
  await page.paste('', away(), [{ name: 'a.png', type: 'image/png' }]);
  await page.paste('안녕하세요', away());
  assert.equal(page.hash(), '#stocktakes');
  assert.deepEqual(tellings(), ['창을 닫은 뒤 붙여 주세요', '창을 닫은 뒤 붙여 주세요']);
  await page.click(page.button('아니요'));
  // 저장 안 한 것이 있는 화면
  await openCost(APPLE2);
  await page.write(groupBoxes()[0], '900000');
  await page.paste('', away(), [{ name: 'a.png', type: 'image/png' }]);
  assert.deepEqual([page.hash(), tellings().at(-1)], ['#cost', '여기서는 붙인 사진을 쓰지 않아요. [입고하기]에 붙여 주세요']);
});

test('붙이기: 사진은 [입고하기]의 사진 읽기로. 엑셀이 글과 같이 준 그림은 글이 먼저예요', async () => {
  const intake = await import('../view-intake.js');
  const read = intake.reader.read;
  const got = [];
  intake.reader.read = async files => { got.push(...files.map(f => f.name)); return files.map(() => ({ codes: [] })); };
  try {
    await enter('office', '#stocktakes', []);
    await page.paste('', away(), [{ name: '상자.png', type: 'image/png' }]);
    assert.equal(page.hash(), '#intake');
    assert.deepEqual(got, ['상자.png']);
    assert.deepEqual(tellings(), ['붙인 사진을 [입고하기]로 가져왔어요']);
    await enter('office', '#stocktakes', ['1234567']);
    await page.paste('1234567', away(), [{ name: 'image.png', type: 'image/png' }]);
    assert.equal(page.hash(), '#lookup/1234567');
    await enter('office', '#stocktakes', []);
    await page.paste('합계', away(), [{ name: 'image.png', type: 'image/png' }]);
    await page.paste('', away(), [{ name: '표.xlsx', type: 'application/vnd.ms-excel' }]);
    assert.equal(page.hash(), '#stocktakes');
    assert.deepEqual(got, ['상자.png']);
  } finally {
    intake.reader.read = read;
  }
});

test('붙이기: 500대가 넘어도 나눠 물어 다 있으면 [번호 찾기]예요. 서버가 못 답하면 옮기지 않아요', async () => {
  const many = Array.from({ length: 620 }, (_, i) => String(1000001 + i));
  await enter('office', '#stocktakes', many);
  await page.paste(many.join('\n'), away());
  assert.deepEqual(page.posts('/lookup').slice(0, 2).map(c => c.body.numbers.length), [500, 120]);
  assert.equal(page.hash(), `#lookup/${many.join(',')}`);
  await enter('office', '#stocktakes', []);
  more['POST /lookup'] = () => null;
  await page.paste('1234567', away());
  assert.equal(page.hash(), '#stocktakes');
  assert.deepEqual(tellings(), ['서버에 닿지 않아요. 잠깐 뒤 다시 붙여 주세요']);
});

test('붙이기: 번호가 확실하지 않은 것도 같이 찾아요(말없이 빠지지 않아요). 묻는 것은 확실한 번호만이에요', async () => {
  await enter('office', '#stocktakes', ['1234567']);
  await page.paste('1234567\nT000001', away());
  assert.deepEqual(page.posts('/lookup')[0].body.numbers, ['1234567']);
  assert.equal(page.hash(), '#lookup/1234567,T000001');
});

test('붙이기: 주민번호가 든 글은 [입고하기]로 안 보내요(목록과 이 PC의 기억에 남아요). 번호만 쓰는 [번호 찾기]는 돼요', async () => {
  const text = `김가상 900101-1234567 010-1234-5678\n아이폰 17 프로 ${APPLE}`;
  await enter('staff', '#myslips', []);
  await page.paste(text, away());
  assert.equal(page.hash(), '#myslips');
  assert.deepEqual(tellings(), ['손님 정보가 든 글이라 [입고하기]로 안 가져왔어요. 접수의 손님 칸에 붙여 주세요']);
  assert.doesNotMatch(stored(), /900101|김가상/);
  await enter('office', '#stocktakes', [APPLE]);
  await page.paste(text, away());
  assert.equal(page.hash(), `#lookup/${APPLE}`);
});

test('붙이기: 이름도 전화도 없이 주민번호 하나만 있어도 손님 글이에요. 입고일과 일련번호는 아니에요', () => {
  for (const id of ['900101-1234567', '900101 1234567', '900101.1234567', '900101-1******', '9001011234567']) {
    assert.equal(E.isGuest(id), true, id);
    assert.deepEqual(E.readPaste(`${id}\n${APPLE}`), { ask: [APPLE], all: [APPLE], left: 1, guest: true }, id);
  }
  for (const text of [`251201 1234567\n${APPLE}`, `2025-12-01\t${APPLE}`, `${APPLE}\n1234567`]) assert.equal(E.isGuest(text), false, text);
});

const GUEST = '손님 정보가 든 글이라 [입고하기]로 안 가져왔어요. 접수의 손님 칸에 붙여 주세요';
/** 이 PC에 남은 것(기억 · 주소창)과 서버로 나간 것. */
const traces = () => `${stored()}${page.hash()}${JSON.stringify(page.calls.map(c => [c.path, c.body]))}`;

test('붙이기: 손님 글은 주민번호를 어떻게 적었든 [입고하기]로 안 가고, 주민번호를 서버에 묻지도 주소창에 남기지도 않아요', async () => {
  for (const id of ['900101-1234567', '9001011234567', '900101 1234567', '900101\t1234567', '900101.1234567', '900101_1234567', '900101/1234567', '900101-1******', '900101\n1234567']) {
    const text = `김가상\t${id}\t010-1234-5678\t경기도 가상시 가상로 12\n아이폰 17 프로 ${APPLE}`;
    for (const [role, hash, known] of [['staff', '#myslips', []], ['office', '#stocktakes', []], ['admin', '#stocktakes', [APPLE]]]) {
      await enter(role, hash, known);
      await page.paste(text, away());
      assert.equal(page.hash(), known.length ? `#lookup/${APPLE}` : hash, `${role} ${id}`);
      if (!known.length) assert.deepEqual(tellings(), [GUEST], `${role} ${id}`);
      assert.deepEqual(page.posts('/lookup')[0]?.body.numbers, role === 'staff' ? undefined : [APPLE]);
      assert.doesNotMatch(traces(), /900101|1234567|5678|김가상|가상시/, `${role} ${id}`);
    }
  }
});

/** 앞자리와 뒷자리를 말로 나눠 적은 손님 글. 폰의 번호는 없어요. */
const SPLIT_TEXTS = ['김가상님 주민번호 앞 900101 뒤 1234567 입니다', '김가상 앞번호 900101 뒷번호 1234567 010-1234-5678', '주민등록번호 앞 900101 뒤 1234567', '개통 부탁드려요 김가상 900101 뒤에 1234567 번호 010-1234-5678', '김가상 90년 1월 1일생 1234567'];
const NO_PERSON = /900101|1234567|5678|김가상/;

test('붙이기: 주민번호를 앞 · 뒤로 말로 나눠 적은 손님 글도 서버에 안 묻고 [입고하기]로 안 가요', async () => {
  for (const text of SPLIT_TEXTS) {
    for (const [role, hash] of [['office', '#stocktakes'], ['staff', '#myslips']]) {
      await enter(role, hash, []);
      await page.paste(text, away());
      assert.deepEqual([page.hash(), tellings(), page.calls], [hash, [GUEST], []], `${role} ${text}`);
      assert.doesNotMatch(traces(), NO_PERSON, text);
    }
  }
});

test('붙이기: 거래처가 폰 한두 대와 제 연락처 · 계좌를 적은 글은 [입고하기]로 가요. 가르기 어려운 글이면 거래처 글일 때 할 일도 말해요', async () => {
  for (const [role, hash] of [['office', '#stocktakes'], ['staff', '#myslips']]) {
    for (const text of DEALERS) {
      await enter(role, hash, []);
      await page.paste(text, away());
      await page.settle();
      assert.equal(page.hash(), '#intake', `${role} ${text}`);
      assert.deepEqual(listed(), E.readPaste(text).ask, `${role} ${text}`);
      assert.doesNotMatch(traces(), /5678|456789/, `${role} ${text}`);
    }
    await enter(role, hash, []);
    const text = `김가상 010-1234-5678\n아이폰 17 프로 ${APPLE}`;
    await page.paste(text, away());
    assert.deepEqual([page.hash(), tellings()], [hash, [`${GUEST}. 거래처 글이면 [입고하기]를 열고 붙여 주세요`]], role);
    // 그 말대로 하면 들어가요
    globalThis.location.hash = '#intake';
    await page.settle();
    await page.paste(text, away());
    await page.settle();
    assert.deepEqual(listed(), [APPLE], role);
  }
});

test('붙이기: [입고하기]에 바로 붙인 글도 손님 글이면 확실한 번호만 넣어요. 하나도 없으면 안 넣고 말해요', async () => {
  const none = '손님 정보가 든 글이라 넣지 않았어요. 폰을 넣으려면 일련번호만 붙여 주세요', name = '손님 정보로 보이는 글은 빼고 넣었어요';
  for (const role of ['office', 'staff']) {
    for (const text of [...SPLIT_TEXTS, '김가상\n900101\n1234567\n010-1234-5678', '김가상 1990-01-01 010-1234-5678 1234567']) {
      for (const at of [() => away(), () => page.$('#intake-text')]) {
        await enter(role, '#intake', []);
        await page.paste(text, at());
        await page.settle();
        assert.deepEqual([listed(), tellings(), page.posts('/intake/read'), page.$('#intake-text').value], [[], [none], [], ''], `${role} ${text}`);
        assert.doesNotMatch(traces(), /900101|1234567|5678/, `${role} ${text}`);
      }
    }
    // 폰의 번호가 같이 있으면 그것만 올라가요. 손님의 이름을 뺐거나 누구의 것인지 모르는 일곱 자리를 뺐으면 말해요
    for (const [text, want, says] of [
      [`주민번호 앞 900101 뒤 1234567\n아이폰 17 프로 ${APPLE}`, [APPLE], []],
      [`김가상님 주민번호 앞 900101 뒤 1234567\n아이폰 17 프로 ${APPLE}`, [APPLE], [name]],
      [`이름\t생년월일\t뒷자리\t모델\t일련번호\n김가상\t900101\t1234567\t아이폰 17 프로\t${APPLE}`, [APPLE], [name]],
      [`김가상 1990-01-01 010-1234-5678\n1234567\nS26 256 블랙 7654321`, ['7654321'], ['손님 정보가 든 글이라 폰의 번호인지 모르는 숫자 1개는 뺐어요']],
    ]) {
      await enter(role, '#intake', []);
      await page.paste(text, page.$('#intake-text'));
      await page.settle();
      assert.deepEqual([listed(), tellings()], [want, says], `${role} ${text}`);
      assert.doesNotMatch(traces(), /900101|1234567|5678/, `${role} ${text}`);
    }
    // 주민번호 곁의 이름도 목록과 이 PC의 기억에 안 남아요
    for (const text of ['이시험 900101-1234567 S26 256 블랙 일련번호 7654321 010-1234-5678', '모델\t일련번호\t비고\nS26 256 블랙\t7654321\t이시험 900101-1234567 개통']) {
      await enter(role, '#intake', []);
      await page.paste(text, away());
      await page.settle();
      assert.deepEqual([listed(), tellings()], [['7654321'], [name]], `${role} ${text}`);
      assert.doesNotMatch(traces(), /900101|1234567|1000000|5678|이시험/, `${role} ${text}`);
      assert.doesNotMatch(page.text('.view-body'), /900101|1000000|이시험/, `${role} ${text}`);
    }
  }
  // 거래처의 글처럼 이름과 전화뿐이면 지금처럼 다 넣어요. 다른 글 칸에 붙인 한 줄은 그 칸의 것이에요
  await enter('office', '#intake', []);
  await page.paste('김가상 010-1234-5678\n7654321', page.$('#intake-text'));
  assert.deepEqual([listed(), tellings()], [['7654321'], []]);
  const note = page.doc.createElement('input');
  page.$('.view-body').append(note);
  note.focus();
  await page.paste(SPLIT_TEXTS[0], note);
  assert.deepEqual([note.value, tellings()], [SPLIT_TEXTS[0], []]);
});

test('붙이기: [입고하기]에 붙인 손님 글에서 아는 매장 · 거래처는 이름을 닮아도 그대로 읽고, 손님의 이름은 안 남아요', async () => {
  for (const role of ['office', 'staff']) {
    await enter(role, '#lookup', []);
    more['GET /intake/lists'] = () => ok({ ...LISTS, suppliers: [...LISTS.suppliers, { supplier_id: 2, name: '한솔', default_carrier: 'KT' }], places: [...LISTS.places, { place_id: 2, name: '홍대점' }] });
    globalThis.location.hash = '#intake';
    await page.settle();
    await page.paste('S26 256 블랙 7654321 이시험 900101-1234567 홍대\nS26 256 블랙 7654322 이준 910202-2234567 한솔', away());
    await page.settle();
    assert.deepEqual([listed(), tellings().at(-1)], [['7654321', '7654322'], '손님 정보로 보이는 글은 빼고 넣었어요'], role);
    const { rows } = JSON.parse(sessionStorage.getItem('gp.pc.intake')).list;
    assert.deepEqual(rows.map(r => [r.number, r.place, r.supplier && r.supplier.id]), [['7654321', 2, null], ['7654322', null, 2]], role);
    assert.doesNotMatch(traces(), /이시험|이준|900101|910202|1000000/, role);
  }
});

test('붙이기: 일련번호가 없는 손님 글이면 서버에 아무것도 안 물어요. 이름과 주소뿐이어도 손님 글이에요', async () => {
  for (const [text, says] of [
    ['김가상\t900101\t1234567\t010-1234-5678', [GUEST]],
    [`이름: 김가상\n받는 주소: 경기도 가상시 가상로 12 101동 1203호\n${APPLE}`, [GUEST]],
    // 번호처럼 보이는 것이 하나도 없으면 지금처럼 아무 말도 안 해요
    ['김가상 900101-1234567 010-1234-5678', []],
  ]) {
    for (const [role, hash] of [['office', '#stocktakes'], ['staff', '#myslips']]) {
      await enter(role, hash, []);
      const ev = await page.paste(text, away());
      assert.deepEqual([page.hash(), tellings(), ev.defaultPrevented], [hash, says, says.length > 0], text);
      assert.doesNotMatch(traces(), /900101|1234567|5678|김가상|가상시/, text);
      if (!text.includes(APPLE)) assert.deepEqual(page.calls, []);
    }
  }
  // [번호 찾기]에서도 주민번호의 뒷자리를 찾지 않아요
  await enter('office', `#lookup/${APPLE}`, [APPLE, APPLE2]);
  page.calls.length = 0;
  await page.paste(`김가상\t900101\t1234567\t010-1234-5678\t${APPLE2}`, away());
  assert.deepEqual(headed(), [APPLE, APPLE2]);
  assert.doesNotMatch(traces(), /900101|1234567|5678|김가상/);
});

test('붙이기: [번호 찾기]의 칸에 손님 글을 붙여도 확실한 일련번호만 찾아요', async () => {
  await enter('office', '#lookup', [APPLE]);
  const box = page.$('#lookup-text');
  box.focus();
  await page.paste(`김가상\t900101\t1234567\t010-1234-5678\t${APPLE}`, box);
  assert.deepEqual([headed(), box.value], [[APPLE], `${APPLE}\n`]);
  assert.doesNotMatch(traces(), /900101|1234567|5678|김가상/);
  // 일련번호가 없는 글이면 찾지 않아요. [찾기]를 눌러도요
  page.calls.length = 0;
  box.value = '';
  await page.paste('김가상\t900101\t1234567\t010-1234-5678', box);
  await page.click(page.button('찾기'));
  assert.deepEqual([page.calls, page.text('.lookup-results')], [[], '손님 정보가 든 글이에요. 찾을 일련번호만 넣어 주세요']);
});

test('붙이기: [번호 찾기]의 칸에 손님 글을 더 붙여도 앞에 찾은 번호는 그대로예요. 손님의 숫자는 안 찾아요', async () => {
  const three = ['7654321', APPLE, 'T000001'];
  await enter('office', '#lookup', [...three, APPLE2]);
  const box = page.$('#lookup-text');
  await search(three.join('\n'));
  assert.deepEqual(headed(), three);
  for (const text of [`김가상\n900101\n1234567\n010-1234-5678\n${APPLE2}`, `${SPLIT_TEXTS[0]}\n${APPLE2}`]) {
    page.calls.length = 0;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
    await page.paste(text, box);
    assert.deepEqual([headed(), box.value], [[...three, APPLE2], `${[...three, APPLE2].join('\n')}\n`], text);
    assert.doesNotMatch(traces(), NO_PERSON, text);
  }
  // 확실한 번호가 없는 손님 글이면 무엇을 넣을지 말해요
  await page.write(box, SPLIT_TEXTS[0]);
  await page.click(page.button('찾기'));
  assert.equal(page.text('.lookup-results'), '손님 정보가 든 글이에요. 찾을 일련번호만 넣어 주세요');
});

test('붙이기: 전화번호라고 적은 일곱 자리뿐이면 아무 일도 안 해요', async () => {
  await enter('office', '#stocktakes', []);
  const ev = await page.paste('우리 매장 전화 1234567 로 주세요', away());
  assert.deepEqual([ev.defaultPrevented, page.hash(), page.calls, tellings()], [false, '#stocktakes', [], []]);
});

test('붙이기 · 찍기: 접수를 적는 중이면 접수의 어느 칸을 누를지 말해요. 아직 아무것도 안 적었어도 안 옮겨요', async () => {
  await enter('staff', '#consult');
  await page.click(page.button('접수'));
  away();
  page.scan(APPLE);
  await page.settle();
  await page.paste(`아이폰 17 프로 ${APPLE}`, away());
  await page.paste(`김가상 900101-1234567 010-1234-5678 ${APPLE}`, away());
  await page.paste('김가상 900101-1234567 010-1234-5678', away());
  assert.deepEqual([page.hash(), Boolean(page.$('#slip-cust-name')), page.calls.filter(c => c.method === 'POST')], ['#consult', true, []]);
  assert.deepEqual(tellings(), ['일련번호 칸을 누르고 찍어 주세요', '일련번호 칸을 누르고 붙여 주세요', '접수의 손님 칸을 누르고 붙여 주세요', '접수의 손님 칸을 누르고 붙여 주세요']);
  // 유심만 접수는 일련번호 칸이 잠겨 있어요
  await page.click(page.$$('.slip button').find(b => b.textContent === '유심만') || page.$('#slip-deal-usim_only'));
  assert.ok(page.$('#slip-deal-serial').disabled, '일련번호 칸이 그대로예요');
  away();
  await page.ring(5000);
  page.scan(APPLE);
  await page.settle();
  assert.deepEqual([page.hash(), tellings()], ['#consult', ['넣을 칸을 누르고 찍어 주세요']]);
});

test('붙이기: 글 칸에 커서가 있어도 사진이면 [입고하기]로 가요. 적던 글이 있거나 접수 중이면 말해요', async () => {
  const photo = [{ name: '상자.png', type: 'image/png' }];
  const intake = await import('../view-intake.js');
  const read = intake.reader.read;
  const got = [];
  intake.reader.read = async files => { got.push(...files.map(f => f.name)); return files.map(() => ({ codes: [] })); };
  try {
    await enter('office', '#stocktakes', []);
    const box = page.doc.createElement('input');
    page.$('.view-body').append(box);
    box.focus();
    await page.write(box, '적던 글');
    box.focus();
    await page.paste('', box, photo);
    assert.deepEqual([page.hash(), box.value, tellings()], ['#stocktakes', '적던 글', ['여기서는 붙인 사진을 쓰지 않아요. [입고하기]에 붙여 주세요']]);
    await page.write(box, '');
    box.focus();
    await page.paste('', box, photo);
    assert.deepEqual([page.hash(), got], ['#intake', ['상자.png']]);
    await enter('staff', '#consult');
    await page.click(page.button('접수'));
    page.$('#slip-cust-name').focus();
    await page.paste('', page.$('#slip-cust-name'), photo);
    assert.deepEqual([page.hash(), got.length, tellings()], ['#consult', 1, ['접수에서는 사진을 못 읽어요. 일련번호를 찍거나 적어 주세요']]);
  } finally {
    intake.reader.read = read;
  }
});

test('찍기: 있는 번호 뒤에 이어 찍은 새 상자들은 [번호 찾기]의 단추 하나로 [입고하기]에 올려요', async () => {
  await enter('office', '#stocktakes', [APPLE]);
  away();
  for (const n of [APPLE, 'GPTEST0002', 'GPTEST0003', '1234567']) {
    page.scan(n);
    await page.settle();
    await page.ring(400);
  }
  assert.deepEqual(headed(), [APPLE, 'GPTEST0002', 'GPTEST0003', '1234567']);
  await page.ring(5000);
  await page.click(page.button('못 찾은 번호 3개를 [입고하기]에 올리기'));
  assert.deepEqual([page.hash(), listed()], ['#intake', ['GPTEST0002', 'GPTEST0003', '1234567']]);
  assert.deepEqual(page.posts('/intake'), []);
  assert.deepEqual(tellings(), ['번호 3개를 [입고하기] 목록에 올렸어요. [입고 완료]를 눌러야 들어가요']);
  // 다 찾았거나, 못 찾은 것이 일련번호인지 모르는 글뿐이면 단추가 없어요
  await enter('office', '#lookup', [APPLE]);
  await search(`${APPLE}\nT000001`);
  assert.equal(page.$('.lookup-fresh'), null);
  await search(APPLE2);
  assert.equal(page.$('.lookup-fresh').textContent, '못 찾은 번호를 [입고하기]에 올리기');
});

test('붙이기: [번호 찾기]에서는 없는 번호가 있어도 그 자리에서 찾아요', async () => {
  await enter('office', '#lookup', ['1234567']);
  await page.paste(`1234567\n${APPLE}\n합계`, away());
  assert.equal(page.hash(), `#lookup/1234567,${APPLE}`);
  assert.deepEqual(headed(), ['1234567', APPLE]);
  assert.deepEqual(tellings(), ['번호가 없는 줄 1개는 뺐어요']);
});

test('붙이기: 답이 늦으면 찾는 중이라고 하고, 그사이 다른 메뉴로 가면 그만둬요', async () => {
  await enter('office', '#stocktakes', ['1234567']);
  let go;
  const wait = new Promise(done => { go = done; });
  more['POST /lookup'] = async (body, path) => { await wait; delete more['POST /lookup']; return pcServer('POST', path, body); };
  await page.paste('1234567', away());
  await page.ring(1000);
  assert.deepEqual(tellings(), ['번호를 찾고 있어요…']);
  globalThis.location.hash = '#moves';
  await page.settle();
  go();
  await page.settle();
  assert.equal(page.hash(), '#moves');
});

// ───────── PX-4 [원가 대기] 화면에서 글 칸 밖에 붙이기 ─────────

test('붙이기: [원가 대기]에서는 글 칸 밖에 붙여도 그 화면의 붙여넣기 칸에 들어가고 바로 미리 보여요', async () => {
  await enter('office', '#cost', ['1234567', APPLE]);
  more['POST /cost-wait/paste'] = body => ok({ applied: body.apply, matched: [{ unit_id: 1, number: APPLE, cost: 1250000, release_price: null }], has_value: [], not_found: [], bad_lines: [] });
  const sent = () => page.posts('/cost-wait/paste').map(c => c.body);
  await page.paste(`일련번호\t입고가\n${APPLE}\t1250000`, away());
  await page.settle();
  assert.deepEqual([page.hash(), page.posts('/lookup'), tellings()], ['#cost', [], []]);
  assert.deepEqual(sent(), [{ text: `\n${APPLE}\t1250000\n`, apply: false }]);
  assert.ok(page.text('.paste-result').startsWith('맞음 1'));
  assert.equal(page.doc.activeElement, page.$('#cost-paste'));
  // 이어 붙이면 앞에 붙인 것 아래에 들어가요
  await page.paste('1234567\t900000', away());
  assert.equal(page.$('#cost-paste').value, `일련번호\t입고가\n${APPLE}\t1250000\n\n1234567\t900000\n`);
  assert.deepEqual(sent().map(b => b.apply), [false, false], '사람이 [넣기]를 누르기 전에는 넣지 않아요');
  // 창이 떠 있으면 손대지 않아요
  const dlg = page.doc.createElement('dialog');
  page.body.append(dlg);
  dlg.showModal();
  await page.paste('7654321\t900000', dlg);
  dlg.remove();
  assert.ok(!page.$('#cost-paste').value.includes('7654321'));
});

const costBox = () => page.$('#cost-paste');
/** 미리 보기로 보낸 글. */
const previews = () => page.posts('/cost-wait/paste').map(c => c.body.text);
const answerPaste = body => ok({ applied: body.apply, matched: body.text.split('\n').filter(Boolean).map((l, i) => ({ unit_id: i, number: l.split('\t')[0], cost: Number(l.split('\t')[1]), release_price: null })), has_value: [], not_found: [], bad_lines: [] });

test('[원가 대기] 붙여넣기: 칸 밖에 붙인 뒤 바로 또 붙여도(이제 커서가 칸 안이에요) 앞 줄 끝에 이어 붙지 않아요', async () => {
  await enter('office', '#cost', ['1234567', APPLE]);
  more['POST /cost-wait/paste'] = answerPaste;
  await page.paste('1234567\t900000', away());
  assert.equal(page.doc.activeElement, costBox());
  await page.paste(`${APPLE}\t1250000\r\n`);
  assert.equal(costBox().value, `1234567\t900000\n\n${APPLE}\t1250000\n`);
  assert.equal(previews().at(-1), `1234567\t900000\n\n${APPLE}\t1250000\n`);
  assert.ok(page.text('.paste-result').startsWith('맞음 2'), page.text('.paste-result'));
  // 고른 글은 바뀌고, 줄 가운데에 붙여도 앞뒤 줄과 안 섞여요
  costBox().setSelectionRange(0, '1234567\t900000'.length);
  await page.paste('7654321\t800000');
  assert.equal(costBox().value, `7654321\t800000\n\n${APPLE}\t1250000\n`);
  assert.equal(costBox().selectionStart, '7654321\t800000\n'.length);
  // 줄에 채워 넣는 번호나 금액 하나는 그 자리에 그대로 들어가요
  costBox().value = `${APPLE2}\t`;
  await page.paste('1,250,000 원');
  assert.equal(costBox().value, `${APPLE2}\t1,250,000 원`);
  assert.equal(previews().at(-1), `${APPLE2}\t1250000`);
});

test('[원가 대기] 붙여넣기: 머리줄 있는 시트 뒤에 머리줄 없는 다른 시트를 이어 붙이면 앞 머리줄로 읽지 않아요', async () => {
  for (const where of ['칸 밖', '칸 안']) {
    await enter('office', '#cost', ['0001015', '0001019']);
    more['POST /cost-wait/paste'] = answerPaste;
    await page.paste('일련번호\t입고가\t출고가\n0001015\t300000\t550000', away());
    await page.paste('0001019\t550000\t310000', where === '칸 밖' ? away() : costBox());
    assert.equal(previews().at(-1).replace(/\n/g, ''), '0001015\t300000', where);
    assert.ok(page.text('.paste-result').includes(NO_HEAD), page.text('.paste-result'));
  }
  // 비어 있던 끝 칸(출고가 ⇥ 빈칸)의 탭이 사라져 두 칸처럼 보이지 않아요
  await enter('office', '#cost', [APPLE]);
  more['POST /cost-wait/paste'] = answerPaste;
  await page.paste(`${APPLE}\t1550000\t`, away());
  await page.paste(`${APPLE2}\t1550000\t`, away());
  assert.deepEqual([previews().at(-1).trim(), page.$$('.paste-result li').length], ['', 2]);
});

test('[원가 대기] 붙여넣기: 머리줄을 손으로 적고 그 아래에 줄들을 붙이면 그 머리줄로 읽어요', async () => {
  await enter('office', '#cost', [APPLE]);
  more['POST /cost-wait/paste'] = answerPaste;
  await page.write(costBox(), '입고가\t일련번호\n');
  await page.paste(`1250000\t${APPLE}\n900000\t1234567`);
  assert.equal(previews().at(-1).trim(), `${APPLE}\t1250000\n1234567\t900000`);
});

test('[원가 대기] 붙여넣기: 넣을 줄이 하나도 없는 손님 글은 칸에도 서버에도 안 보내고 손님 글이라고 말해요', async () => {
  const told = '손님 정보가 든 글이에요. 접수의 손님 칸에 붙여 주세요';
  const clean = () => { for (const said of ['900101', '1234-5678', '김가상']) assert.ok(!JSON.stringify(page.calls).includes(said), JSON.stringify(page.posts())); };
  for (const text of [
    '이름: 김가상\n주민번호: 900101-1234567\n연락처: 010-1234-5678\n기종: S26 256 블랙 0000001', '김가상 900101-1234567 010-1234-5678 서울시 가상구 가상로 12\nS26 256 블랙 0000001 870,000',
    '김가상\t900101-1234567\t010-1234-5678\tS26 256 블랙\t0000001\t870,000',
  ]) {
    for (const where of ['칸 밖', '칸 안']) {
      await enter('office', '#cost', []);
      more['POST /cost-wait/paste'] = answerPaste;
      if (where === '칸 안') costBox().focus();
      await page.paste(text, where === '칸 밖' ? away() : costBox());
      assert.deepEqual([page.hash(), costBox().value, page.posts(), tellings()], ['#cost', '', [], [told]], `${where} ${text}`);
      clean();
    }
  }
  // 칸 안에는 일련번호가 없는 글이나 주민번호 하나를 붙여도 같아요. 앞에 붙인 것은 그대로예요
  await enter('office', '#cost', []);
  more['POST /cost-wait/paste'] = answerPaste;
  await page.paste(`${APPLE}\t1250000`, away());
  page.calls.length = 0;
  for (const text of ['김가상 900101-1234567 010-1234-5678', '900101-1234567']) await page.paste(text, costBox());
  assert.deepEqual([costBox().value, page.posts(), page.$$('.paste-result td').length], [`${APPLE}\t1250000\n`, [], 3]);
  // 끌어다 놓거나 손으로 적은 글을 [미리 보기]로 봐도 같아요
  await page.write(costBox(), '이름: 김가상\n주민번호: 900101-1234567\n연락처: 010-1234-5678');
  await page.click(page.button('미리 보기'));
  assert.deepEqual([page.posts(), page.text('.paste-result')], [[], told]);
  clean();
});

test('[원가 대기] 붙여넣기: 손님 칸이 같이 있는 입고가 표는 번호와 입고가만 보내요. 못 읽은 줄의 까닭은 화면이 말해요', async () => {
  const sheet = `손님\t연락처\t주민번호\t일련번호\t입고가\n김가상\t010-1234-5678\t900101-1234567\t${APPLE}\t1250000\n이시험\t010-9876-5432\t910101-2234567\t1234567\t없음`;
  for (const where of ['칸 밖', '칸 안']) {
    await enter('office', '#cost', []);
    more['POST /cost-wait/paste'] = answerPaste;
    await page.paste(sheet, where === '칸 밖' ? away() : costBox());
    assert.deepEqual(previews(), [`\n${APPLE}\t1250000\n\n`], where);
    assert.ok(page.text('.paste-result').startsWith('맞음 1 · 이미 있음 0 · 못 찾음 0 · 못 읽음 1'), page.text('.paste-result'));
    assert.deepEqual(page.$$('.paste-result li').map(n => n.textContent), ['3번째 줄: 입고가가 숫자가 아니에요']);
  }
});

test('[원가 대기] 붙여넣기: 출고가를 모르는 폰의 너무 작거나 큰 입고가는 [넣기] 전에 물어요', async () => {
  await enter('office', '#cost', [APPLE]);
  more['POST /cost-wait/paste'] = answerPaste;
  await page.paste(`${APPLE}\t950`, away());
  await page.click(page.button('넣기', page.$('.paste-result')));
  assert.equal(page.text('dialog .ask-title'), `입고가가 너무 작은 줄이 1개 있어요(${APPLE}). 그래도 넣을까요?`);
  await page.click(page.button('아니요', page.dialog()));
  assert.ok(page.posts('/cost-wait/paste').every(c => !c.body.apply));
});

test('[원가 대기] 붙여넣기: 앞의 0을 채워서 찾은 번호면 채운 번호로 보여 주고 채운 번호로 넣어요', async () => {
  await enter('office', '#cost', []);
  more['POST /cost-wait/paste'] = body => {
    const list = body.text.split('\n').filter(Boolean).map(l => l.split('\t'));
    const known = ([n]) => n === '0012345';
    return ok({ applied: body.apply, matched: list.filter(known).map(([number, won]) => ({ unit_id: 1, number, cost: Number(won), release_price: null })), has_value: [], not_found: list.filter(x => !known(x)).map(([n]) => n), bad_lines: [] });
  };
  await page.paste('12345\t950000', away());
  assert.ok(page.text('.paste-result').includes('0012345950,000원맞음 · 앞의 0을 채워 찾았어요'), page.text('.paste-result'));
  await page.click(page.button('넣기', page.$('.paste-result')));
  assert.deepEqual(page.posts('/cost-wait/paste').at(-1).body, { text: '0012345\t950000\n', apply: true });
});

test('[원가 대기] 붙여넣기: 앞의 0을 채워 다시 찾아도 더 못 찾았으면 적힌 번호 그대로예요', async () => {
  await enter('office', '#cost', []);
  more['POST /cost-wait/paste'] = body => {
    const list = body.text.split('\n').filter(Boolean).map(l => l.split('\t'));
    const matched = list.filter(([n]) => n === APPLE).map(([number, won]) => ({ unit_id: 1, number, cost: Number(won), release_price: null }));
    return ok({ applied: body.apply, matched, has_value: [], not_found: list.map(([n]) => n).filter(n => n !== APPLE), bad_lines: [] });
  };
  await page.paste(`${APPLE}\t1250000\n12345\t950000`, away());
  assert.deepEqual(previews(), [`${APPLE}\t1250000\n12345\t950000\n`, `${APPLE}\t1250000\n0012345\t950000\n`]);
  assert.ok(page.text('.paste-result').includes('12345못 찾음 · 앞의 0이 빠졌을 수 있어요') && !page.text('.paste-result').includes('0012345'), page.text('.paste-result'));
  await page.click(page.button('넣기', page.$('.paste-result')));
  assert.equal(previews().at(-1), `${APPLE}\t1250000\n12345\t950000\n`);
});

// ───────── PX-3 번호 칸: [번호 찾기] · [재고]의 모델명 칸 ─────────

const asked = () => page.posts('/lookup').map(c => c.body.numbers);
const box = () => page.$('#lookup-text');
const search = async text => { await page.write(box(), text); await page.click(page.button('찾기')); };

test('[번호 찾기]: 시트 · 카톡 줄을 통째로 넣어도 번호만 찾고, 칸에도 번호만 남아요. 뺀 줄은 적어 줘요', async () => {
  await enter('office', '#lookup', ['1234567', APPLE]);
  await search(SHEET);
  assert.deepEqual(asked(), [['1234567', APPLE]]);
  assert.deepEqual(headed(), ['1234567', APPLE]);
  assert.equal(page.text('.lookup-left'), '번호가 없는 줄 2개는 빼고 찾았어요: 모델 색 번호, 합계 2대');
  assert.equal(box().value, `1234567\n${APPLE}\n`);
  // 뺀 줄이 없으면 그 글도 없어요
  await search(`SMA175AA1234567Z\nS${APPLE}`);
  assert.deepEqual([asked()[1], page.text('.lookup-left')], [['1234567', APPLE], null]);
});

test('[번호 찾기]: 쉼표 · 탭 · 줄 · 하이픈 · 소문자 · 7자리 숫자 · 모르는 모양의 번호는 지금처럼 찾아요', async () => {
  await enter('office', '#lookup');
  for (const [text, want] of [
    [' 0000001\r\ntestsn0001, 0000-002\n\n0000001\t', ['0000001', 'TESTSN0001', '0000002']], ['1000201\t1000202\r\n1000203', ['1000201', '1000202', '1000203']],
    ['1000 201', ['1000201']], ['T101', ['T101']], ['T000001,1234567', ['T000001', '1234567']], ['C8PTESTSN012', ['C8PTESTSN012']],
  ]) {
    page.calls.length = 0;
    await search(text);
    assert.deepEqual(asked(), [want], text);
  }
  page.calls.length = 0;
  await search(' \n , ');
  assert.deepEqual([asked(), page.text('.lookup-results')], [[], '번호를 넣어 주세요']);
});

test('[번호 찾기]: 화면 주소로 온 번호는 적힌 그대로 찾아요. 다시 [찾기]를 눌러도 같아요', async () => {
  await enter('office', '#lookup/12345,12345,1000999,T-101');
  assert.deepEqual(asked(), []);
  assert.deepEqual(headed(), ['12345', '1000999', 'T101']);
  await page.click(page.button('찾기'));
  assert.deepEqual(asked(), [['12345', '1000999', 'T101']]);
  // 이어서 찍거나 붙인 것이 끝 번호에 안 붙어요
  assert.equal(box().value, '12345\n12345\n1000999\nT-101\n');
  assert.equal(page.text('.lookup-left'), null);
});

test('[번호 찾기]: IMEI나 상품 바코드로 찾으면 못 찾았다고만 하지 않고 무엇인지 말해요', async () => {
  await enter('office', '#lookup');
  await search(IMEI);
  assert.equal(page.text('.lookup-results p.empty'), 'IMEI예요. 일련번호 바코드를 찍어 주세요');
  await search(EAN);
  assert.equal(page.text('.lookup-results p.empty'), '상품 바코드예요. 일련번호 바코드를 찍어 주세요');
});

test('[번호 찾기]: 칸에 찍으면 바로 찾고, 이어 찍으면 줄이 늘어요. 사람이 친 Enter는 지금처럼 새 줄이에요', async () => {
  await enter('office', '#lookup', [APPLE, '1234567']);
  assert.equal(page.doc.activeElement, box());
  page.hand('7654321\n');
  assert.equal(box().value, '7654321\n');
  await page.settle();
  assert.deepEqual(asked(), []);
  // 줄을 안 바꾸고 이어 찍어도 앞의 글과 안 붙어요
  page.hand('T000001');
  page.scan(`S${APPLE}`);
  await page.ring(0);
  assert.deepEqual(asked(), [['7654321', 'T000001', APPLE]]);
  assert.equal(box().value, `7654321\nT000001\n${APPLE}\n`);
  assert.equal(page.doc.activeElement, box());
  for (const end of ['Enter', 'Tab']) {
    page.scan('SMA175AA1234567Z', end);
    await page.ring(0);
    assert.deepEqual(asked().at(-1), ['7654321', 'T000001', APPLE, '1234567'], end);
    assert.equal(box().value, `7654321\nT000001\n${APPLE}\n1234567\n`, end);
  }
  // 옛 아이폰의 12자처럼 번호인지 모르는 바코드도 찾아 봐요
  await page.write(box(), '');
  page.scan('C8PTESTSN012');
  await page.ring(0);
  assert.deepEqual([asked().at(-1), box().value], [['C8PTESTSN012'], 'C8PTESTSN012\n']);
});

test('[번호 찾기]: 칸에서 누르고 있는 글쇠는 찍개가 아니에요. 한글 자판으로 찍어도 조합하던 끝 글자까지 읽어요', async () => {
  await enter('office', '#lookup', [APPLE]);
  page.key('1', 200);
  for (let i = 0; i < 8; i += 1) page.key('1', 33, { repeat: true });
  page.key('Enter', 33);
  await page.ring(0);
  assert.deepEqual([box().value, asked()], ['111111111\n', []]);
  await page.write(box(), '');
  page.scan('ㅂㅈ3ㄱㅅ5ㅛㅕ8', null);
  page.key('Process', 5, { code: 'KeyP', isComposing: true });
  page.key('Process', 5, { code: 'Enter', isComposing: true });
  box().put('ㅔ'); // 조합하던 글자는 Enter 뒤에 칸에 들어와요
  await page.ring(0);
  assert.deepEqual([asked(), box().value], [[[APPLE]], `${APPLE}\n`]);
});

test('[번호 찾기]: 앞에 찾던 것이 늦게 실패해도 나중에 찾은 결과를 안 지워요', async () => {
  await enter('office', '#lookup', [APPLE, '1234567']);
  let fail;
  const wait = new Promise(done => { fail = done; });
  more['POST /lookup'] = async () => { delete more['POST /lookup']; await wait; return null; };
  await search(APPLE);
  await search('1234567');
  assert.deepEqual(headed(), ['1234567']);
  fail();
  await page.settle();
  assert.deepEqual([headed(), page.text('.lookup-results .error')], [['1234567'], null]);
});

test('[번호 찾기]: 칸에 IMEI를 찍으면 그 글만 지우고 말해요', async () => {
  await enter('office', '#lookup', [APPLE]);
  page.scan(APPLE);
  await page.ring(0);
  page.scan(IMEI);
  await page.ring(0);
  assert.equal(box().value, `${APPLE}\n`);
  assert.deepEqual(tellings(), ['IMEI예요. 일련번호 바코드를 찍어 주세요']);
  assert.equal(asked().length, 1);
});

test('[번호 찾기]: 칸에 붙이면 바로 찾아요. 번호가 없는 글이면 붙이기만 해요', async () => {
  await enter('office', '#lookup', ['1234567', APPLE]);
  await page.paste('안녕하세요');
  await page.ring(0);
  assert.deepEqual([box().value, asked()], ['안녕하세요', []]);
  await page.write(box(), '');
  await page.paste(SHEET);
  await page.ring(0);
  assert.deepEqual(asked(), [['1234567', APPLE]]);
  assert.equal(page.text('.lookup-left'), '번호가 없는 줄 2개는 빼고 찾았어요: 모델 색 번호, 합계 2대');
});

test('[재고]: 모델명 칸에 번호를 넣거나 붙이거나 찍으면 그 폰을 찾아요. 모델명은 지금처럼 찾아요', async () => {
  const stock = { 'GET /suppliers': () => ok({ suppliers: [] }), 'GET /stock': () => ok({ places: [], rows: [], totals: {} }) };
  const open = async () => {
    await enter('office', '#stocktakes', ['1234567']);
    Object.assign(more, stock);
    globalThis.location.hash = '#stock';
    await page.settle();
    page.$('#stock-q').focus();
  };
  await open();
  page.hand('17 256\n');
  await page.settle();
  assert.deepEqual(page.calls.map(c => c.path).filter(p => p.startsWith('/stock')).slice(-2), ['/stock', '/stock?q=17 256']);
  assert.equal(page.hash(), '#stock');
  const press = async () => { await page.write(page.$('#stock-q'), '1234567'); await page.click(page.button('찾기')); };
  for (const put of [press, () => page.hand('1234567\n'), () => page.scan('SMA175AA1234567Z'), async () => assert.ok((await page.paste(`SM-S942N_256G\t블랙\t가상대리점\t아주 긴 글 아주 긴 글 아주 긴 글\t1234567`)).defaultPrevented)]) {
    await open();
    await put();
    await page.settle();
    assert.equal(page.hash(), '#lookup/1234567');
    assert.deepEqual(tellings(), ['번호라서 [번호 찾기]에서 찾았어요']);
  }
  // 적혀 있던 모델명 뒤에 이어 찍어도 찍은 것만 봐요. 번호가 아닌 바코드는 지우고 말해요
  await open();
  page.hand('17 256');
  page.scan(IMEI);
  await page.settle();
  assert.deepEqual([page.hash(), page.$('#stock-q').value, tellings()], ['#stock', '17 256', ['IMEI예요. 일련번호 바코드를 찍어 주세요']]);
  // 옛 아이폰의 12자처럼 번호인지 모르는 바코드도 찾아 봐요
  for (const [shot, want] of [['ㅎㅔㅅㄷㄴㅅ0002', 'GPTEST0002'], ['C8PTESTSN012', 'C8PTESTSN012']]) {
    await open();
    page.scan(shot);
    await page.settle();
    assert.equal(page.hash(), `#lookup/${want}`);
  }
});

test('[재고]: 모델명 칸에 온 손님 글은 옮기지도 찾지도 않고 손님 글이라고 말해요. 확실한 번호가 있으면 그것만 찾아요', async () => {
  const say = '손님 정보가 든 글이에요. 접수의 손님 칸에 붙여 주세요';
  const open = async () => {
    await enter('office', '#stocktakes', [APPLE]);
    Object.assign(more, { 'GET /suppliers': () => ok({ suppliers: [] }), 'GET /stock': () => ok({ places: [], rows: [], totals: {} }) });
    globalThis.location.hash = '#stock';
    await page.settle();
    page.$('#stock-q').focus();
    page.calls.length = 0;
  };
  for (const text of [...SPLIT_TEXTS, '김가상\t900101\t1234567\t010-1234-5678', '김가상 900101-1234567 010-1234-5678']) {
    await open();
    const ev = await page.paste(text);
    assert.deepEqual([ev.defaultPrevented, page.hash(), page.$('#stock-q').value, tellings(), page.calls], [true, '#stock', '', [say], []], text);
    // 손으로 적고 Enter를 쳐도요
    await page.write(page.$('#stock-q'), text.replace(/\t/g, ' '));
    page.hand('\n');
    await page.settle();
    assert.deepEqual([page.hash(), tellings(), page.calls], ['#stock', [say, say], []], text);
    assert.doesNotMatch(traces(), NO_PERSON, text);
  }
  await open();
  await page.paste(`${SPLIT_TEXTS[0]}\n아이폰 17 프로 ${APPLE}`);
  assert.deepEqual([page.hash(), tellings()], [`#lookup/${APPLE}`, ['번호라서 [번호 찾기]에서 찾았어요']]);
});

// ───────── PX-3 번호 칸: 접수의 일련번호 ─────────

/** [상담]에서 접수 칸을 펼쳐요. */
async function slip(role = 'staff') {
  await enter(role, '#consult');
  await page.click(page.button('접수'));
  await page.settle();
  assert.ok(page.$('#slip-deal-serial'), '접수 칸이 안 열렸어요');
  page.calls.length = 0;
}
const serial = () => page.$('#slip-deal-serial');
const note = () => page.text('.slip-serial-note');
const checked = () => page.calls.filter(c => c.path.startsWith('/slips/serial')).map(c => c.path.split('n=')[1]);

test('접수 일련번호: 시트의 줄 · 상자 바코드를 붙여도 번호만 남고, 재고인지 바로 알려 줘요', async () => {
  await slip();
  for (const [text, want] of [[`UIP17PR-256\tBLACK\t${APPLE}\tSKT`, APPLE], ['SMA175AA1234567Z', '1234567'], ['0000-002', '0000002'], [`일련번호 ${APPLE}`, APPLE]]) {
    page.calls.length = 0;
    await page.paste(text, serial());
    await page.settle();
    assert.deepEqual([serial().value, checked(), note(), tellings()], [want, [want], '이 매장 재고예요', []], text);
  }
  // 번호가 없는 줄이 딸려 오면 뺐다고 말해요
  await page.paste(`모델\t번호\nUIP17PR-256\t${APPLE}\n감사합니다`, serial());
  assert.deepEqual([serial().value, tellings()], [APPLE, ['번호만 넣었어요. 번호가 없는 줄 2개는 뺐어요']]);
  // 적은 것은 접수에 그대로 들어가요: 다시 그려도 남아 있어요
  globalThis.location.hash = '#myslips';
  await page.settle();
  globalThis.location.hash = '#consult';
  await page.settle();
  assert.equal(serial().value, APPLE);
});

test('접수 일련번호: 번호가 여러 개거나 IMEI · 상품 바코드면 넣지 않고 말해요. 모르는 글은 지금처럼 그대로 들어가요', async () => {
  await slip();
  await page.write(serial(), '7654321');
  for (const [text, why] of [
    [`${APPLE}\n1234567`, '번호가 2개 있어요. 한 대만 붙여 주세요'], [IMEI, 'IMEI예요. 일련번호 바코드를 찍어 주세요'], [EAN, '상품 바코드예요. 일련번호 바코드를 찍어 주세요'],
  ]) {
    await page.paste(text, serial());
    await page.settle();
    assert.deepEqual([serial().value, note(), checked()], ['7654321', why, []], text);
  }
  for (const text of ['FH7XK0ABCD12', 'T101,T102']) {
    await page.write(serial(), '');
    await page.paste(text, serial());
    assert.deepEqual([serial().value, note()], [text, ''], text);
  }
  // 끌어다 놓거나 손으로 적은 줄도 칸을 떠날 때 번호만 남아요
  await page.write(serial(), `UIP17PR-256 BLACK ${APPLE}`);
  serial().blur();
  await page.settle();
  assert.deepEqual([serial().value, checked().at(-1)], [APPLE, APPLE]);
});

test('접수 일련번호: 손님 글을 붙이면 확실한 번호만 넣어요. 없으면 안 넣고 손님 글이라고 말하고, 서버에도 안 물어요', async () => {
  const say = '손님 정보가 든 글이에요. 접수의 손님 칸에 붙여 주세요';
  await slip();
  for (const text of ['김가상 90.01.01 1234567', '김가상 1990-01-01 1234567 010-1234-5678', '김가상 010-1234-5678 1234567', '김가상 900101-1234567', ...SPLIT_TEXTS]) {
    await page.paste(text, serial());
    await page.settle();
    assert.deepEqual([serial().value, note(), checked()], ['', say, []], text);
    // 끌어다 놓거나 손으로 적은 것도요
    await page.write(serial(), text);
    serial().blur();
    await page.settle();
    assert.deepEqual([note(), checked()], [say, []], text);
    await page.write(serial(), '');
  }
  for (const text of [`김가상 010-1234-5678 ${APPLE}`, `김가상님 주민번호 앞 900101 뒤 1234567 입니다\n일련번호 ${APPLE}`]) {
    page.calls.length = 0;
    await page.paste(text, serial());
    await page.settle();
    assert.deepEqual([serial().value, checked()], [APPLE, [APPLE]], text);
  }
  assert.doesNotMatch(traces(), NO_PERSON);
});

test('접수 일련번호: 찍으면 번호만 남고, 다시 찍으면 바뀌어요. IMEI를 찍으면 지우고 말해요', async () => {
  await slip();
  serial().focus();
  for (const [shot, end, want] of [['SMA175AA1234567Z', 'Enter', '1234567'], [`S${APPLE}`, 'Tab', APPLE], ['ㅎㅔㅅㄷㄴㅅ0002', 'Enter', 'GPTEST0002'], ['C8PTESTSN012', 'Enter', 'C8PTESTSN012']]) {
    page.calls.length = 0;
    page.scan(shot, end);
    await page.settle();
    assert.deepEqual([serial().value, checked(), note()], [want, [want], '이 매장 재고예요'], shot);
  }
  page.calls.length = 0;
  page.scan(IMEI);
  await page.settle();
  assert.deepEqual([serial().value, note(), checked()], ['C8PTESTSN012', 'IMEI예요. 일련번호 바코드를 찍어 주세요', []]);
  assert.equal(page.doc.activeElement, serial());
});

test('접수 일련번호: 손으로 적은 것은 지금처럼 그대로 두고 칸을 떠날 때 물어요. IMEI를 적었으면 알려 줘요', async () => {
  await slip();
  await page.write(serial(), 'r58n12');
  page.fire(serial(), 'change');
  await page.settle();
  assert.deepEqual([serial().value, checked()], ['r58n12', ['R58N12']]);
  page.calls.length = 0;
  await page.write(serial(), IMEI);
  page.fire(serial(), 'change');
  await page.settle();
  assert.deepEqual([serial().value, note(), checked()], [IMEI, 'IMEI예요. 일련번호 바코드를 찍어 주세요', []]);
  // 사람이 친 Enter도 칸을 떠난 것처럼 물어요
  await page.write(serial(), '1234567');
  serial().focus();
  page.hand('\n');
  await page.settle();
  assert.deepEqual(checked(), ['1234567']);
});

// ───────── PX-5 접수의 손님 칸 ─────────

const cust = key => page.$(`#slip-${['bank', 'account', 'holder', 'serial', 'usim', 'note', 'memo'].includes(key) ? 'deal' : 'cust'}-${key}`);
const filled = (...keys) => keys.map(k => (cust(k) ? cust(k).value : null));
const told = () => page.$$('.slip-split p').map(p => p.textContent);
const undo = () => page.click(page.button('되돌리기'));
const pasteIn = (key, text) => { cust(key).focus(); return page.paste(text, cust(key)); };
const KIM_VALUES = KIM_PUTS.map(([, v]) => v);

test('접수 손님 글: 어느 손님 칸에 붙여도 칸마다 나눠 넣고, 붙인 칸 아래에서 알려요', async () => {
  for (const at of ['name', 'phone', 'rrn', 'addr', 'bank', 'account', 'holder']) {
    await slip();
    await pasteIn(at, KIM);
    assert.deepEqual(filled('name', 'phone', 'rrn', 'addr', 'bank', 'account', 'holder'), [...KIM_VALUES, '', '', ''], at);
    assert.deepEqual(told(), ['이름 · 전화 · 주민번호 · 주소를 나눠 넣었어요']);
    const { kids } = page.$('.slip-split').parent;
    assert.equal(kids.indexOf(page.$('.slip-split')), kids.indexOf(cust(at).closest('.slip-f')) + 1, '알림이 붙인 칸 바로 아래에 없어요');
    assert.equal(page.doc.activeElement, cust(at), '커서가 붙인 칸을 떠났어요');
    assert.deepEqual([page.calls, tellings()], [[], []]);
  }
  // 적은 것은 접수에 들어가요: 다시 그려도 그대로고, 되돌리기도 남아 있어요
  globalThis.location.hash = '#myslips';
  await page.settle();
  globalThis.location.hash = '#consult';
  await page.settle();
  assert.deepEqual(filled('name', 'phone', 'rrn', 'addr'), KIM_VALUES);
  await undo();
  assert.deepEqual([filled('name', 'phone', 'rrn', 'addr'), told()], [['', '', '', ''], ['넣은 칸을 비웠어요']]);
  assert.equal(page.button('되돌리기'), null);
  assert.equal(page.doc.activeElement, cust('holder'), '커서가 붙인 칸으로 돌아가지 않았어요');
});

test('접수 손님 글: 이미 적힌 칸은 그대로 두고, 되돌리기는 이번에 넣은 칸만 비워요', async () => {
  await slip();
  await page.write(cust('name'), '(주)가상');
  await pasteIn('phone', KIM.replace('김가상', '㈜가상'));
  assert.deepEqual(told(), ['전화 · 주민번호 · 주소를 나눠 넣었어요', '이름은 이미 적혀 있어서 그대로 뒀어요']);
  // 그 뒤에 손으로 고친 칸은 되돌리지 않아요. 고치지 않고 칸만 지나간 것은 고친 것이 아니에요
  await page.write(cust('addr'), `${KIM_VALUES[3]} 문 앞`);
  cust('phone').focus();
  cust('rrn').focus();
  cust('name').focus();
  await undo();
  assert.deepEqual([filled('name', 'phone', 'rrn', 'addr'), told()], [['(주)가상', '', '', `${KIM_VALUES[3]} 문 앞`], ['넣은 칸을 비웠어요. 주소는 그 뒤에 고쳐서 그대로 뒀어요']]);
});

test('접수 손님 글: 다른 손님의 글이면 칸은 그대로고, 앞에 넣은 것을 되돌릴 수 있어요', async () => {
  const LEE = '이름: 이가상\n연락처: 010-9876-5432\n주민번호: 800101-1234567\n주소: 부산 가상구 시험로 22';
  await slip();
  await page.write(cust('name'), '박가상');
  await pasteIn('phone', KIM);
  assert.deepEqual([filled('name', 'phone', 'rrn', 'addr'), told(), page.button('되돌리기')], [['박가상', '', '', ''], [DIFF('이름이')], null]);
  await page.write(cust('name'), '');
  await pasteIn('phone', KIM);
  await pasteIn('name', LEE);
  assert.deepEqual([filled('name', 'phone', 'rrn', 'addr'), told()], [KIM_VALUES, [DIFF('이름이')]]);
  // 되돌려서 비우고 새 손님의 글을 붙여요
  await undo();
  assert.deepEqual([filled('name', 'phone', 'rrn', 'addr'), told()], [['', '', '', ''], ['넣은 칸을 비웠어요']]);
  await pasteIn('name', LEE);
  assert.equal(cust('name').value, '이가상');
});

test('접수 손님 글: 칸을 통째로 골라 덮어 붙여도 앞 손님 것과 섞이지 않아요. 되돌리면 고르기 전 글이 돌아와요', async () => {
  await slip();
  await page.write(cust('name'), '이가상');
  cust('name').focus();
  cust('name').select();
  await page.paste(KIM);
  assert.deepEqual(filled('name', 'phone', 'rrn', 'addr'), KIM_VALUES);
  await undo();
  assert.deepEqual([filled('name', 'phone', 'rrn', 'addr'), told()], [['이가상', '', '', ''], ['넣기 전으로 되돌렸어요']]);
  await page.write(cust('phone'), '010-9876-5432');
  cust('name').focus();
  cust('name').select();
  await page.paste(KIM);
  assert.deepEqual([filled('name', 'phone', 'rrn', 'addr'), told()[0]], [['이가상', '010-9876-5432', '', ''], DIFF('전화가')]);
  // 일부만 골랐으면 덮어 붙인 것이 아니에요
  await page.write(cust('phone'), '');
  cust('name').focus();
  cust('name').setSelectionRange(0, 2);
  await page.paste(KIM);
  assert.deepEqual([filled('name', 'phone'), told()], [['이가상', ''], [DIFF('이름이')]]);
});

test('접수 손님 글: 한 가지뿐인 글과 특이사항 · 판매 메모에 붙인 글은 지금처럼 그대로 들어가요', async () => {
  await slip();
  await pasteIn('name', '김가상');
  await pasteIn('phone', '010-1234-5678');
  for (const key of ['note', 'memo']) await pasteIn(key, KIM);
  assert.deepEqual([filled('name', 'phone', 'rrn', 'addr', 'note', 'memo'), told()], [['김가상', '010-1234-5678', '', '', KIM, KIM], []]);
});

test('접수 손님 글: 대리인 글이 와도 구분은 그대로예요. 구분을 바꾸고 다시 붙이면 들어가요', async () => {
  await slip();
  const text = `${KIM}\n대리인: 이가상(부) 010-9876-5432`;
  await pasteIn('name', text);
  assert.equal(page.$('#slip-cust-kind').value, '개인');
  assert.equal(cust('agent'), null);
  assert.deepEqual(told().slice(1), ['이 글은 못 넣었어요: 대리인 이가상, 관계 부, 대리인 연락처 010-9876-5432', '구분이 개인이라 대리인 칸이 없어요. 구분을 바꾸고 다시 붙여 주세요']);
  await page.choose(page.$('#slip-cust-kind'), '미성년자');
  await pasteIn('agent', text);
  assert.deepEqual([filled('agent', 'agent_rel', 'agent_phone'), told()], [['이가상', '부', '010-9876-5432'], ['대리인 · 관계 · 대리인 연락처를 나눠 넣었어요', '이름 · 전화 · 주민번호 · 주소는 이미 적혀 있어서 그대로 뒀어요']]);
  // 구분을 되돌려 안 보이는 칸이 됐어도 넣은 것은 비워요
  await page.choose(page.$('#slip-cust-kind'), '개인');
  await undo();
  await page.choose(page.$('#slip-cust-kind'), '미성년자');
  assert.deepEqual(filled('name', 'agent', 'agent_rel', 'agent_phone'), ['김가상', '', '', '']);
});

test('접수 손님 글: 대리인 이름 아래의 주민번호가 어린 사람의 것이면 손님 칸에, 어른의 것이면 대리인 칸에 넣어요', async () => {
  for (const [rrn, want] of [['200101-3234567', ['200101-3234567', '']], ['800101-1234567', ['', '800101-1234567']]]) {
    await slip();
    await page.choose(page.$('#slip-cust-kind'), '미성년자');
    await pasteIn('name', `이름: 이가상\n대리인: 김가상\n주민번호: ${rrn}`);
    assert.deepEqual(filled('rrn', 'agent_rrn'), want);
  }
});

test('접수 손님 글: 일련번호가 있으면 넣고 재고인지 물어요. 개통실이 채우는 접수면 넣지 않고 말해요', async () => {
  await slip();
  await pasteIn('name', `${KIM}\n일련번호: ${APPLE}`);
  assert.deepEqual([filled('serial'), checked(), note()], [[APPLE], [APPLE], '이 매장 재고예요']);
  await undo();
  assert.deepEqual([filled('serial'), note()], [[''], '']);
  // 유선으로 바꿔 일련번호 칸이 없어졌어도 되돌리면 비워요
  await pasteIn('name', `${KIM}\n일련번호: ${APPLE}`);
  serial().closest('.slip-f').remove();
  await undo();
  assert.deepEqual(filled('name', 'serial'), ['', '']);
  await page.click(page.button('일련번호는 개통실이 채워요'));
  page.calls.length = 0;
  await pasteIn('name', `${KIM}\n일련번호: ${APPLE}`);
  assert.deepEqual([filled('serial'), page.calls, told()[1]], [[''], [], `이 글은 못 넣었어요: 일련번호 ${APPLE}`]);
});

test('접수 손님 글: 손님 값은 기록 · 저장소 · 주소 · 서버 어디에도 안 남고, 접수 칸을 비우면 되돌리기 기억도 지워요', async () => {
  const said = [];
  const kept = {};
  for (const k of ['log', 'info', 'warn', 'error', 'debug']) {
    kept[k] = console[k];
    console[k] = (...a) => said.push(a.map(String).join(' '));
  }
  try {
    await slip();
    await pasteIn('name', `${KIM}\n월요일에 봬요`);
    await undo();
    await pasteIn('addr', KIM);
  } finally {
    Object.assign(console, kept);
  }
  const everywhere = [said, page.calls.map(c => JSON.stringify(c)), stored(), page.hash(), page.doc.title].flat().join('\n');
  for (const secret of ['가상구', '1234567', '5678', '월요일']) assert.ok(!everywhere.includes(secret), `${secret}이 남았어요: ${everywhere.slice(0, 300)}`);
  assert.ok(page.$('.slip-split'));
  await slip();
  assert.deepEqual([page.$('.slip-split'), filled('name', 'phone', 'rrn', 'addr')], [null, ['', '', '', '']]);
});

test('접수 손님 글: 30분 넘게 비워 둔 접수에 붙이면 앞 손님 것을 먼저 지우고 새 손님 것만 넣어요', async () => {
  await slip();
  await page.write(cust('name'), '이가상');
  await page.write(cust('bank'), '나상은행');
  const now = Date.now;
  Date.now = () => now() + 31 * 60_000;
  try {
    await pasteIn('phone', KIM);
    assert.deepEqual(filled('name', 'phone', 'rrn', 'addr', 'bank'), [...KIM_VALUES, '']);
    assert.deepEqual(told(), ['이름 · 전화 · 주민번호 · 주소를 나눠 넣었어요']);
  } finally {
    Date.now = now;
  }
});

test('손님 글: 빈칸 · 탭 · 빈 줄이 아주 길게 이어진 글(시트의 빈 칸들)에도 화면이 안 멈춰요', () => {
  for (const gap of [' ', '\t', '\n', ', ', '임시번호 ', '이시험 모 ']) for (const kind of ['개인', '미성년자', '법인']) {
    const from = performance.now();
    const text = `김가상 010-1234-5678 법인번호${gap.repeat(4000)}110111-1234567 이가상${gap.repeat(4000)}받는 분`;
    assert.ok(plan(text, { kind }, 'agent'), kind);
    const ms = performance.now() - from;
    assert.ok(ms < 3000, `${JSON.stringify(gap)} ${kind} ${Math.round(ms)}ms`);
  }
});

test('접수: 구분이 미성년자인데 손님의 주민번호가 어른의 것이면 한 번 물어요. 그대로 접수할 수도 있어요', async () => {
  await slip();
  const { base } = JSON.parse(fs.readFileSync(new URL('./slip-check.json', import.meta.url), 'utf8'));
  const old = page.$('section.slip');
  const box = old.parent;
  old.remove();
  box.append((await import('../view-slip.js')).slipPanel({ session: PEOPLE.staff }, () => ({ ...base.sale, car: 'S', typ: '기변' }), {}));
  await page.choose(page.$('#slip-cust-kind'), '미성년자');
  const form = { name: '김가상', phone: '010-9876-5432', rrn: '120101-3234567', agent: '이가상', agent_rel: '부', agent_phone: '010-1234-5678', agent_rrn: '800101-1234567' };
  for (const [key, value] of Object.entries(form)) await page.write(cust(key), value);
  await page.click(page.button('일련번호는 개통실이 채워요'));
  const go = async () => { await page.click(page.$('.slip-go')); await page.settle(20); };
  await page.write(cust('rrn'), '800101-1234567');
  await go();
  assert.equal(question(), '주민번호로 보면 어른이에요. 부모님 번호면 대리인 칸에 적고, 손님이 어른이면 구분을 바꿔 주세요');
  await answer('고치기');
  assert.deepEqual([page.dialog(), page.doc.activeElement, page.button('접수 확정')], [null, cust('rrn'), null]);
  await go();
  await answer('취소');
  assert.equal(page.button('접수 확정'), null);
  await go();
  await answer('그대로 접수');
  assert.ok(page.button('접수 확정'), page.text('.slip-err') || '');
  // 어린 사람의 번호면 안 물어요
  await page.write(cust('rrn'), form.rrn);
  await go();
  assert.deepEqual([page.dialog(), Boolean(page.button('접수 확정'))], [null, true]);
  // 어른 손님에게는 안 물어요
  await page.choose(page.$('#slip-cust-kind'), '개인');
  await page.write(cust('rrn'), '800101-1234567');
  await go();
  assert.deepEqual([page.dialog(), Boolean(page.button('접수 확정'))], [null, true]);
});

// ───────── PX-6 여러 대 한꺼번에 ─────────

const THREE = ['1234567', APPLE, APPLE2];
const SHOPS = [{ supplier_id: 1, name: '가상거래처', active: true }, { supplier_id: 2, name: '가상대리점', active: true }, { supplier_id: 3, name: '가상옛거래처', active: false }];
const PLACES = [{ place_id: 1, name: '가상1호점' }, { place_id: 2, name: '가상2호점' }, { place_id: 3, name: '가상창고' }];
/** 번호마다 다른 칸(made)을 준 폰들을 [번호 찾기]로 찾아요. known에 없는 번호는 못 찾아요. */
async function many(role, numbers, made = {}, asking = numbers) {
  await enter(role, '#lookup', numbers);
  more['POST /lookup'] = body => ok({ results: body.numbers.map(query => ({ query, units: known.includes(query) ? [made[query] || {}].flat().map((x, i) => ({ ...unitOf(query), ...(i ? { unit_id: 900 + i } : {}), ...x })) : [] })) });
  more['GET /suppliers'] = () => ok({ suppliers: SHOPS });
  more['GET /lists'] = () => ok({ places: PLACES });
  await search(asking.join('\n'));
  page.calls.length = 0;
}
const rowsOn = () => page.$$('.lm tbody tr');
const cellsOn = () => rowsOn().map(tr => tr.children.slice(1).map(td => td.textContent));
const acts = () => page.$$('.lm-acts button').map(b => b.textContent);
const act = name => page.click(page.button(name, page.$('.lm-acts')));
const tick = number => page.click(rowsOn().find(tr => tr.children[1].textContent.startsWith(number)).querySelector('input'));
const ticked = () => rowsOn().filter(tr => tr.querySelector('input') && tr.querySelector('input').checked).map(tr => tr.querySelector('.link').textContent);
const answer = (name = '확인') => page.click(page.button(name, page.dialog()));
const question = () => page.text('dialog .ask-title');
const reason = async (text = '가상 사유') => { await page.write(page.$('#ask-text'), text); await answer(); };
const sent = () => page.posts().filter(c => c.path.startsWith('/units/')).map(c => [`${c.method} ${c.path}`, c.body]);
/** 한 대 주소의 답을 시험이 하나씩 풀어 줘요. */
function held(tail, numbers = THREE, method = 'POST') {
  const waits = [];
  for (const n of numbers) more[`${method} /units/${100 + known.indexOf(n)}${tail}`] = () => new Promise(done => { waits.push(async (r = ok({})) => { done(r); await page.settle(); }); });
  return waits;
}
const no = (status, code, message) => ({ status, data: { error: { code, message } } });

test('여러 대: 요약표는 붙인 차례로 번호마다 한 줄이에요. 지금 있는 폰이 먼저고, 못 찾은 번호도 한 줄이에요', () => {
  const u = (unit_id, x) => ({ ...unitOf('1234567'), unit_id, ...x });
  const [wrong, sold, alive] = [u(1, { state: 'rejected' }), u(2, { state: 'out', out_kind: 'sale', confirmed: true }), u(3, { state: 'transit', to_place_name: '가상2호점', defect: true })];
  const rows = M.manyRows([
    { query: '7654321', units: [] }, { query: '1234567', units: [wrong, sold, alive] }, { query: APPLE, units: [wrong, sold] },
    { query: APPLE2, units: [{ ...wrong, model: null, supplier: null, supplier_name: '가상\t새거래처' }] },
  ]);
  assert.deepEqual(rows.map(r => [r.number, r.unit && r.unit.unit_id, r.more]), [['7654321', null, 0], ['1234567', 3, 2], [APPLE, 2, 1], [APPLE2, 1, 0]]);
  // 시트에 그대로 붙는 글: 모델명만, 입고가는 없어요. 칸 안의 탭은 칸을 나누지 않아요
  assert.equal(M.manyText(rows), [
    ['7654321', '', '', '못 찾음', '', '', ''], ['1234567', 'SM-S942N_256G', '블랙', '이동중(가상1호점→가상2호점) · 불량', '가상1호점', '2026-12-01', '가상거래처'],
    [APPLE, 'SM-S942N_256G', '블랙', '나감(판매)', '가상1호점', '2026-12-01', '가상거래처'], [APPLE2, '', '', '반려', '가상1호점', '2026-12-01', '가상 새거래처 (목록에 없음)'],
  ].map(c => c.join('\t')).join('\n'));
});

test('여러 대: 단추는 고른 폰이 모두 할 수 있는 것만이에요. 불량과 정상이 섞이면 그 단추도 없어요', () => {
  const u = (state, defect = false) => ({ ...unitOf(APPLE), state, defect });
  const ids = (role, ...units) => M.sharedButtons(units, role).map(b => b.label);
  assert.deepEqual(ids('office', u('stock'), u('stock')), ['반품', '분실', '불량으로', '위치 고치기']);
  assert.deepEqual(ids('office', u('stock', true), u('transit', true)), ['반품', '분실', '정상으로']);
  assert.deepEqual(ids('office', u('stock'), u('stock', true)), ['반품', '분실', '위치 고치기']);
  assert.deepEqual(ids('office', u('transit'), u('transit')), ['반품', '분실', '불량으로', '보내기 취소']);
  assert.deepEqual([ids('office', u('out'), u('out')), ids('admin', u('out'), u('out')), ids('admin', u('out'), u('stock'))], [[], ['나감 취소'], []]);
});

test('여러 대: 끝난 글은 몇 대를 했는지, 못 한 폰은 번호와 까닭이에요. 까닭이 같으면 모아요', () => {
  const [a, b] = ['지금 상태에서는 할 수 없어요', '이미 그 위치예요'];
  assert.equal(M.manyDone(8, 8, []), '8대 했어요');
  assert.equal(M.manyDone(8, 7, [['1234567', a]]), `7대 했어요 · 1대는 못 했어요: 1234567(${a})`);
  assert.equal(M.manyDone(8, 5, [['1234567', a], [APPLE, b], [APPLE2, a]]), `5대 했어요 · 3대는 못 했어요: 1234567, ${APPLE2}(${a}) · ${APPLE}(${b})`);
  assert.equal(M.manyDone(2, 0, [['1234567', a], [APPLE, a]]), `한 대도 못 했어요: 1234567, ${APPLE}(${a})`);
  assert.equal(M.manyDone(8, 3, []), '중간에 멈췄어요. 3대 했어요 · 5대는 안 보냈어요');
  assert.equal(M.manyDone(8, 0, [['1234567', a]]), `중간에 멈췄어요. 7대는 안 보냈어요 · 1대는 못 했어요: 1234567(${a})`);
});

test('[번호 찾기] 여러 대: 번호를 둘 넘게 찾으면 맨 위에 요약표가 나오고, 줄을 누르면 아래 그 폰 자리로 가요', async () => {
  await many('office', THREE, { [APPLE]: [{ state: 'customer_out', model: null }, { state: 'out', out_kind: 'return' }] }, ['1234567', '7654321', APPLE]);
  assert.deepEqual(page.$$('.lm thead th').map(th => th.textContent), ['', '번호', '모델', '색상', '상태', '위치', '입고일', '거래처']);
  assert.deepEqual(cellsOn(), [
    ['1234567', 'SM-S942N_256G갤럭시 S26 256G', '블랙', '재고', '가상1호점', '2026-12-01', '가상거래처'],
    ['7654321', '', '', '못 찾음', '', '', ''],
    [APPLE, '', '', '고객분출지난 기록 1개', '가상1호점', '2026-12-01', '가상거래처'],
  ]);
  assert.deepEqual(page.$('.lookup-results').children.slice(0, 2), [page.$('.lookup-fresh'), page.$('.lm')], '못 찾은 번호의 단추 아래가 바로 요약표예요');
  assert.deepEqual([headed(), page.$$('.lookup-unit').length], [['1234567', '7654321', APPLE], 3], '폰별 칸은 그대로예요');
  const [a, b, c] = page.$$('.lookup-results h3');
  await page.click(rowsOn()[2].children[3]);
  await page.click(rowsOn()[1].querySelector('.link'));
  assert.deepEqual([a.scrolled, b.scrolled, c.scrolled], [0, 1, 1]);
  await tick('1234567');
  assert.equal(a.scrolled, 0, '체크했는데 화면이 움직였어요');
  // 한 대면 지금 그대로예요
  await search(APPLE);
  assert.deepEqual([page.$('.lm'), headed()], [null, [APPLE]]);
});

test('[번호 찾기] 여러 대: [표 복사]는 시트에 붙는 글을 복사해요. 막혔으면 골라 갈 수 있게 글을 보여요', async () => {
  await many('office', THREE);
  await page.click(page.button('표 복사'));
  const text = THREE.map(n => [n, 'SM-S942N_256G', '블랙', '재고', '가상1호점', '2026-12-01', '가상거래처'].join('\t')).join('\n');
  assert.deepEqual([page.copied.splice(0), tellings()], [[text], ['표 3줄을 복사했어요']]);
  assert.ok(!text.includes('700'), '입고가가 들어갔어요');
  // 시트가 앞의 0을 지울 번호가 있으면 붙이기 전에 말해요
  await many('office', ['0000001', APPLE]);
  await page.click(page.button('표 복사'));
  assert.deepEqual([page.copied.splice(0)[0].slice(0, 8), tellings().at(-1)], ['0000001\t', "표 2줄을 복사했어요. 0으로 시작하는 번호가 있어요: 시트 칸을 '일반 텍스트'로 바꾸고 붙여야 0이 안 빠져요"]);
  // 일련번호만 한 줄에 하나씩: 못 찾은 번호도 같이예요
  await page.click(page.button('일련번호 복사'));
  assert.deepEqual([page.copied.splice(0), tellings().at(-1)], [[`0000001\n${APPLE}`], "일련번호 2개를 복사했어요. 0으로 시작하는 번호가 있어요: 시트 칸을 '일반 텍스트'로 바꾸고 붙여야 0이 안 빠져요"]);
  // 글자가 섞인 번호의 0은 시트가 안 지워요
  await many('office', ['0ABC123DEF', APPLE]);
  await page.click(page.button('표 복사'));
  assert.equal(tellings().at(-1), '표 2줄을 복사했어요');
  page.copied.length = 0;
  await many('office', THREE);
  page.clip = false;
  try {
    await page.click(page.button('표 복사'));
    assert.deepEqual([page.text('.lm .error'), page.$('.lm textarea').value], ['복사가 안 됐어요. 아래 표를 직접 골라 주세요', text]);
  } finally {
    page.clip = true;
  }
});

test('[번호 찾기] 여러 대: 처음엔 모두 고르고, 머리글 체크로 모두 켜고 꺼요. 상태가 다르면 그것만 고를 수 있어요', async () => {
  await many('office', THREE, { [APPLE]: { state: 'out', out_kind: 'sale', confirmed: true } }, [...THREE, '7654321']);
  const all = page.$('.lm thead input');
  assert.deepEqual([ticked(), all.checked, page.text('.lm-n')], [THREE, true, '고른 폰 3대']);
  assert.equal(rowsOn()[3].querySelector('input'), null, '못 찾은 번호를 고를 수 있어요');
  // 셋이 같이 할 수 있는 일이 없으면 까닭을 말해요
  assert.deepEqual([acts(), page.text('.lm-acts')], [[], '같이 할 수 있는 일이 없어요. 상태가 같은 폰만 골라 주세요']);
  assert.deepEqual(page.$$('.lm-kinds button').map(b => b.textContent), ['재고 2대', '나감 1대']);
  await page.click(page.button('재고 2대'));
  assert.deepEqual([ticked(), all.checked, all.indeterminate, page.text('.lm-n')], [['1234567', APPLE2], false, true, '고른 폰 2대']);
  assert.deepEqual(acts(), ['반품', '분실', '불량으로', '위치 고치기']);
  await page.click(all);
  assert.deepEqual([ticked(), all.checked, all.indeterminate], [THREE, true, false]);
  await page.click(all);
  assert.deepEqual([ticked(), page.text('.lm-n'), page.text('.lm-acts')], [[], '고른 폰 0대', '한꺼번에 바꿀 폰을 골라 주세요']);
  await tick(APPLE);
  assert.deepEqual([ticked(), all.indeterminate], [[APPLE], true]);
  // 모두 같은 상태면 고르는 단추가 없어요. 그 상태에서 할 일이 없으면 다른 것을 고르라고 하지 않아요
  await many('office', THREE);
  assert.equal(page.$('.lm-kinds'), null);
  await many('office', THREE, Object.fromEntries(THREE.map((n, i) => [n, { state: 'out', out_kind: i ? 'sale' : 'return', confirmed: true }])));
  assert.deepEqual([page.$('.lm-kinds'), page.text('.lm-acts')], [null, '이 상태의 폰은 한꺼번에 바꿀 것이 없어요']);
});

test('[번호 찾기] 여러 대: 이어서 찍거나 더 붙여도 뺀 체크는 뺀 채예요. 다른 번호들을 찾으면 처음부터 다시 골라요', async () => {
  await many('office', [...THREE, '1000001'], {}, THREE);
  await tick(APPLE);
  box().focus();
  page.scan('1000001');
  await page.ring(0);
  assert.deepEqual(ticked(), ['1234567', APPLE2, '1000001'], '뺀 폰이 다시 골라졌어요');
  await page.click(page.button('찾기'));
  assert.deepEqual(ticked(), ['1234567', APPLE2, '1000001']);
  await search(`${APPLE}\n1000001`);
  assert.deepEqual(ticked(), [APPLE, '1000001']);
});

test('[번호 찾기] 여러 대: 거래처와 사유를 한 번만 묻고, 한 번 더 물은 뒤 한 대씩 차례로 보내요', async () => {
  await many('office', THREE);
  const waits = held('/return');
  await act('반품');
  assert.deepEqual([question(), page.$$('#ask-pick option').map(o => o.textContent), page.$('#ask-pick').value], ['어느 거래처로 반품해요?', ['가상거래처', '가상대리점'], '1']);
  await answer();
  assert.equal(question(), '반품 사유');
  await reason();
  assert.equal(question(), '3대를 가상거래처로 반품할까요?');
  assert.deepEqual(sent(), []);
  await answer('예');
  // 앞의 것이 끝나야 다음 것을 보내요. 그동안은 몇 번째인지 보이고 아무것도 못 눌러요
  assert.deepEqual([sent().length, page.text('.lm-now')], [1, '바꾸는 중이에요 1/3']);
  for (const el of page.$$('.view-body button').concat(page.$$('.lm input'), box())) assert.ok(el.disabled, `보내는 동안 눌려요: ${el.textContent}`);
  await waits[0]();
  assert.deepEqual([sent().length, page.text('.lm-now')], [2, '바꾸는 중이에요 2/3']);
  await waits[1]();
  await waits[2]();
  assert.deepEqual(sent(), [100, 101, 102].map(id => [`POST /units/${id}/return`, { supplier_id: 1, reason: '가상 사유' }]));
  // 끝나면 같은 번호로 다시 찾고, 몇 대를 했는지 남겨 둬요
  assert.deepEqual([asked(), page.text('.lm-bar .lm-said.ok'), page.$('.lm-now')], [[THREE], '3대 했어요', null], '표를 내린 채로도 보이는 줄에 끝난 글이 없어요');
  assert.ok(!box().disabled && !page.button('찾기').disabled);
  // 새로 찾으면 지난 글은 없어져요
  await page.click(page.button('찾기'));
  assert.equal(page.$('.lm-said'), null);
});

test('[번호 찾기] 여러 대: 하나가 안 돼도 나머지는 계속하고, 못 한 번호와 까닭을 적어요. 못 한 폰만 골라져 있어요', async () => {
  await many('office', [...THREE, '0000001'], { '0000001': { place_id: 2, place_name: '가상2호점' } });
  await tick(APPLE2);
  const waits = held('/lost', [...THREE, '0000001']);
  await act('분실');
  assert.equal(question(), '분실 사유');
  await reason();
  assert.equal(question(), '3대를 분실로 바꿀까요?');
  await answer('예');
  await waits[0]();
  await waits[1](no(409, 'bad_state', '지금 상태에서는 할 수 없어요'));
  await waits[2]();
  assert.deepEqual(sent().map(([to]) => to), [100, 101, 103].map(id => `POST /units/${id}/lost`));
  assert.equal(page.text('.lm-said'), `2대 했어요 · 1대는 못 했어요: ${APPLE}(지금 상태에서는 할 수 없어요)`);
  assert.equal(page.$('.lm-said.ok'), null, '못 한 폰이 있는데 다 된 색이에요');
  assert.deepEqual(ticked(), [APPLE], '다시 하면 이미 바꾼 폰까지 또 보내요');
  // 아래 한 대 단추를 눌러도 뺀 폰은 뺀 채예요. 지난 글은 없어져요
  more['PATCH /units/100'] = () => ok({});
  await page.click(page.button('불량으로', page.$$('.lookup-unit')[0]));
  assert.deepEqual([ticked(), page.$('.lm-said')], [[APPLE], null]);
});

test('[번호 찾기] 여러 대: 일부만 바뀌면 남은 폰만 골라 둬서 같은 단추를 바로 다시 누를 수 있어요. 다 됐으면 고른 그대로예요', async () => {
  const five = ['1000001', '1000002', '1000003', '1000004', '1000005'];
  const acts = () => page.$$('.lm-acts button').map(b => b.textContent);
  await many('office', five);
  let waits = held('', five, 'PATCH');
  await act('불량으로');
  await answer('예');
  // 바꾼 폰은 이제 불량이에요: 같이 골라져 있으면 [불량으로]가 안 보여요
  const done = {};
  more['POST /lookup'] = body => ok({ results: body.numbers.map(query => ({ query, units: [{ ...unitOf(query), unit_id: 100 + five.indexOf(query), defect: Boolean(done[query]) }] })) });
  done['1000001'] = true;
  await waits[0]();
  for (const i of [1, 2, 3]) await waits[i](null);
  assert.deepEqual([page.text('.lm-said').slice(0, 9), ticked(), acts().includes('불량으로')], ['중간에 멈췄어요.', five.slice(1), true]);
  // 물음을 띄운 사이 한 대 단추의 답이 와서 다시 그렸어도 같아요
  waits = held('', five, 'PATCH');
  await act('불량으로');
  more['PATCH /units/100'] = () => ok({});
  await page.click(page.button('정상으로', page.$$('.lookup-unit')[0]));
  await answer('예');
  for (const [i, n] of five.slice(1, 4).entries()) { done[n] = true; await waits[i](); }
  await waits[3](no(409, 'bad_state', '지금 상태에서는 할 수 없어요'));
  assert.deepEqual([ticked(), acts().includes('불량으로')], [['1000005'], true]);
  await tick('1000005');
  await tick('1000003');
  await tick('1000004');
  waits = held('', five, 'PATCH');
  await act('정상으로');
  await answer('예');
  await waits[0]();
  await waits[1]();
  assert.deepEqual([page.text('.lm-said'), ticked()], ['2대 했어요', ['1000003', '1000004']]);
});

test('[번호 찾기] 여러 대: 묻다가 [취소]나 [아니요]면 아무것도 안 보내요', async () => {
  await many('office', THREE);
  await act('반품');
  await answer('취소');
  await act('반품');
  await answer();
  await answer('취소');
  await act('반품');
  await answer();
  await reason();
  await answer('아니요');
  assert.deepEqual([page.dialog(), sent(), asked()], [null, [], []]);
  assert.deepEqual(ticked(), THREE);
  // 거래처를 못 읽었으면 까닭만 말해요
  more['GET /suppliers'] = () => no(500, 'internal', '서버에 문제가 생겼어요');
  await act('반품');
  assert.deepEqual([page.dialog(), tellings().at(-1)], [null, '서버에 문제가 생겼어요']);
});

test('[번호 찾기] 여러 대 반품: 거래처가 섞여 있으면 미리 고르지 않고, 다른 거래처에서 온 폰을 말해요', async () => {
  await many('office', THREE, { [APPLE]: { supplier: { supplier_id: 2, name: '가상대리점' } }, [APPLE2]: { supplier: null } });
  const waits = held('/return');
  await act('반품');
  assert.deepEqual([page.$$('#ask-pick option').map(o => o.textContent), page.$('#ask-pick').value], [['거래처를 골라 주세요', '가상거래처', '가상대리점'], '']);
  await answer();
  assert.equal(question(), '어느 거래처로 반품해요?', '안 고르고 넘어갔어요');
  await page.choose(page.$('#ask-pick'), '2');
  await answer();
  await reason();
  assert.equal(question(), '1대는 다른 거래처에서 온 폰이에요. 3대를 가상대리점으로 반품할까요?');
  await answer('예');
  for (const i of [0, 1, 2]) await waits[i]();
  assert.deepEqual(sent().map(([, body]) => body.supplier_id), [2, 2, 2]);
});

test('[번호 찾기] 여러 대 위치 고치기: 위치와 사유를 한 번만 묻고, 이미 거기 있는 폰은 안 보내요', async () => {
  await many('office', THREE, { [APPLE]: { place_id: 2, place_name: '가상2호점' } });
  let waits = held('/place');
  await act('위치 고치기');
  assert.deepEqual([question(), page.$$('#ask-pick option').map(o => o.textContent)], ['어느 위치로 고쳐요?', ['가상1호점', '가상2호점', '가상창고']]);
  await page.choose(page.$('#ask-pick'), '2');
  await answer();
  assert.equal(question(), '위치를 고치는 사유');
  await reason();
  assert.equal(question(), '1대는 이미 가상2호점에 있어요. 나머지 2대의 위치를 가상2호점으로 고칠까요?');
  await answer('예');
  await waits[0]();
  await waits[1]();
  assert.deepEqual(sent(), [100, 102].map(id => [`POST /units/${id}/place`, { place_id: 2, reason: '가상 사유' }]));
  assert.equal(page.text('.lm-said'), '2대 했어요');
  // 모두 같은 곳이면 그 위치는 고를 것에 없어요
  await many('office', THREE);
  waits = held('/place');
  await act('위치 고치기');
  assert.deepEqual(page.$$('#ask-pick option').map(o => o.textContent), ['가상2호점', '가상창고']);
  await page.choose(page.$('#ask-pick'), '3');
  await answer();
  await reason();
  assert.equal(question(), '3대의 위치를 가상창고로 고칠까요?');
  await answer('아니요');
  assert.equal(waits.length, 0);
});

test('[번호 찾기] 여러 대: 불량 · 정상 · 보내기 취소 · 나감 취소도 있는 한 대 주소로 보내요', async () => {
  for (const [role, made, button, ask, why, call, body] of [
    ['office', {}, '불량으로', null, '3대를 불량으로 바꿀까요?', 'PATCH ', { defect: true }],
    ['office', { defect: true }, '정상으로', null, '3대를 정상으로 바꿀까요?', 'PATCH ', { defect: false }],
    ['office', { state: 'transit', to_place_name: '가상2호점' }, '보내기 취소', '보내기 취소 사유', '3대의 보내기를 취소할까요?', 'POST /cancel-send', { reason: '가상 사유' }],
    ['admin', { state: 'out', out_kind: 'sale', confirmed: true }, '나감 취소', '나감 취소 사유', '3대의 나감을 취소할까요?', 'POST /cancel-out', { reason: '가상 사유' }],
  ]) {
    await many(role, THREE, Object.fromEntries(THREE.map(n => [n, made])));
    const [method, tail] = call.split(' ');
    const waits = held(tail, THREE, method);
    await act(button);
    if (ask) {
      assert.equal(question(), ask);
      await reason();
    }
    assert.equal(question(), why);
    await answer('예');
    for (const i of [0, 1, 2]) await waits[i]();
    assert.deepEqual(sent(), [100, 101, 102].map(id => [`${method} /units/${id}${tail}`, body]), button);
  }
});

test('[번호 찾기] 여러 대: 보내는 동안 다른 메뉴로 가면 보내던 것까지만 하고, 몇 대를 했는지 말해요', async () => {
  await many('office', THREE);
  const waits = held('', THREE, 'PATCH');
  await act('불량으로');
  await answer('예');
  await waits[0]();
  globalThis.location.hash = '#stocktakes';
  await page.settle();
  assert.ok(!M.manySending(), '마지막 답을 기다리는 동안 다른 화면의 찍기 · 붙이기까지 막아요');
  await waits[1]();
  assert.equal(sent().length, 2, '떠난 뒤에도 보냈어요');
  assert.deepEqual([tellings().at(-1), asked()], ['중간에 멈췄어요. 2대 했어요 · 1대는 안 보냈어요', []]);
  assert.ok(!M.manySending());
  // 물음 창을 둔 채 [뒤로]로 떠났으면 [예]를 눌러도 하나도 안 보내요
  await many('office', THREE);
  await act('불량으로');
  globalThis.location.hash = '#stocktakes';
  await page.settle();
  await answer('예');
  assert.deepEqual([sent(), tellings().at(-1)], [[], '중간에 멈췄어요. 3대는 안 보냈어요']);
});

test('[번호 찾기] 여러 대: 로그인이 끝났거나 서버에 세 번 이어서 닿지 않으면 멈춰요', async () => {
  const five = ['1000001', '1000002', '1000003', '1000004', '1000005'];
  await many('office', five);
  let waits = held('', five, 'PATCH');
  await act('불량으로');
  await answer('예');
  await waits[0](null);
  await waits[1]();
  for (const i of [2, 3, 4]) await waits[i](null);
  // 이어서가 아니면 멈추지 않아요
  const off = '서버에 닿지 않아요. 잠깐 뒤 다시 해 주세요';
  assert.equal(page.text('.lm-said'), `1대 했어요 · 4대는 못 했어요: 1000001, 1000003, 1000004, 1000005(${off})`);
  // 서버가 거절한 것은 이어서 세 번이어도 나머지를 보내요
  await many('office', five);
  waits = held('', five, 'PATCH');
  await act('불량으로');
  await answer('예');
  for (const i of [0, 1, 2]) await waits[i](no(409, 'bad_state', '지금 상태에서는 할 수 없어요'));
  for (const i of [3, 4]) await waits[i]();
  assert.equal(page.text('.lm-said'), '2대 했어요 · 3대는 못 했어요: 1000001, 1000002, 1000003(지금 상태에서는 할 수 없어요)');
  await many('office', five);
  waits = held('', five, 'PATCH');
  await act('불량으로');
  await answer('예');
  assert.ok([...page.timers.values()].some(t => t.ms === 30_000), '답이 안 오면 끝없이 기다려요');
  for (const i of [0, 1, 2]) await waits[i](null);
  assert.equal(sent().length, 3);
  assert.equal(page.text('.lm-said'), `중간에 멈췄어요. 2대는 안 보냈어요 · 3대는 못 했어요: 1000001, 1000002, 1000003(${off})`);
  await many('office', five);
  waits = held('', five, 'PATCH');
  await act('불량으로');
  await answer('예');
  await waits[0]();
  await waits[1](no(401, 'unauthorized', '로그인해 주세요'));
  assert.deepEqual([sent().length, Boolean(page.$('form.login')), tellings().at(-1)], [2, true, '중간에 멈췄어요. 1대 했어요 · 4대는 안 보냈어요']);
});

test('[번호 찾기] 여러 대: 다시 찾지 못해도 몇 대를 했는지는 남아요', async () => {
  await many('office', THREE);
  const waits = held('', THREE, 'PATCH');
  await act('불량으로');
  await answer('예');
  more['POST /lookup'] = () => null;
  for (const i of [0, 1, 2]) await waits[i]();
  assert.deepEqual([page.text('.lm-said'), page.text('.lookup-results .error')], ['3대 했어요', '서버에 닿지 않아요. 잠깐 뒤 다시 해 주세요']);
});

test('[번호 찾기] 여러 대: 보내는 동안 찍거나 붙이면 화면을 안 바꾸고 끝난 뒤 하라고 해요. 새로 고침은 브라우저가 물어요', async () => {
  await many('office', THREE);
  const leaving = () => { const ev = new Event('beforeunload'); page.win.dispatchEvent(ev); return ev.defaultPrevented; };
  assert.ok(!leaving());
  const waits = held('', THREE, 'PATCH');
  await act('불량으로');
  await answer('예');
  away();
  page.scan(APPLE);
  await page.settle();
  await page.paste(SHEET, page.body);
  assert.deepEqual([page.hash(), asked(), tellings()], ['#lookup', [], ['바꾸는 중이에요. 끝난 뒤 찍어 주세요', '바꾸는 중이에요. 끝난 뒤 붙여 주세요']]);
  assert.ok(leaving(), '새로 고침을 안 물어요');
  for (const i of [0, 1, 2]) await waits[i]();
  assert.ok(!leaving());
  assert.equal(page.text('.lm-said'), '3대 했어요');
  page.scan('GPTEST0009');
  await page.settle();
  assert.deepEqual(headed(), [...THREE, 'GPTEST0009']);
});

test('[번호 찾기] 여러 대: 먼저 누른 한 대 단추의 답이 보내는 가운데 와도 화면을 다시 그리지 않아요', async () => {
  await many('office', THREE);
  const single = held('', ['1234567'], 'PATCH');
  await page.click(page.button('불량으로', page.$$('.lookup-unit')[0]));
  const waits = held('/lost');
  await act('분실');
  await reason();
  await answer('예');
  await single[0]();
  assert.deepEqual([asked(), page.text('.lm-now')], [[], '바꾸는 중이에요 1/3']);
  for (const i of [0, 1, 2]) await waits[i]();
  assert.deepEqual([asked().length, page.text('.lm-said')], [1, '3대 했어요']);
  // 묻는 동안 그 답이 와서 다시 그렸어도 몇 번째인지 보여요
  const late = held('', ['1234567'], 'PATCH');
  await page.click(page.button('불량으로', page.$$('.lookup-unit')[0]));
  const next = held('/lost');
  await act('분실');
  await late[0]();
  assert.equal(asked().length, 2);
  await reason();
  await answer('예');
  assert.equal(page.text('.lm-now'), '바꾸는 중이에요 1/3');
  for (const i of [0, 1, 2]) await next[i]();
});

test('[번호 찾기] 여러 대: 500대가 넘으면 앞의 500대만 골라 두고 말해요. 같은 번호는 한 번만이에요', async () => {
  const lots = Array.from({ length: 502 }, (_, i) => String(2000000 + i));
  await enter('office', `#lookup/${[...lots, lots[0]].join(',')}`, lots);
  assert.deepEqual([rowsOn().length, headed().length, ticked().length, page.text('.lm-n')], [502, 502, 500, '고른 폰 500대']);
  assert.equal(page.text('.lm-max'), '한꺼번에는 500대까지예요. 앞의 500대만 골라 뒀어요');
  await tick(lots[501]);
  assert.deepEqual([ticked().length, tellings().at(-1)], [500, '한꺼번에는 500대까지예요']);
  await tick(lots[0]);
  await tick(lots[501]);
  assert.deepEqual([ticked().length, ticked().at(-1)], [500, lots[501]]);
  // 더 붙여서 500대를 넘어도 고른 것은 500대까지예요
  const few = lots.slice(0, 499);
  await search(few.join('\n'));
  await tick(few[0]);
  await search(lots.join('\n'));
  assert.deepEqual([ticked().length, ticked()[0], ticked().at(-1)], [500, lots[1], lots[500]]);
  // 머리글 체크: 끄고 켜면 다시 앞의 500대예요
  const all = page.$('.lm thead input');
  assert.ok(all.checked);
  await page.click(all);
  assert.deepEqual([ticked().length, all.indeterminate], [0, false]);
  await page.click(all);
  assert.deepEqual([ticked().length, ticked()[0], ticked().at(-1)], [500, lots[0], lots[499]]);
});
