// 사진 읽기를 부르는 쪽(barcode.js): 차례로 읽기 · 20장까지 · 한 장 20초 · Worker가 죽거나 못 뜰 때 · 안 쓰면 끄기 · 그만두기 · 여러 Worker로
// 함께 읽기.
// Worker는 가짜예요(진짜는 pc/e2e/barcode.e2e.cjs). 값은 모두 지어낸 것이에요.
import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';

let made = [];
class FakeWorker {
  constructor(url, options) {
    this.url = String(url);
    this.options = options;
    this.got = [];
    this.off = false;
    made.push(this);
  }
  postMessage(message) {
    assert.equal(this.off, false, '끈 Worker에 보냈어요');
    this.got.push(message);
  }
  terminate() { this.off = true; }
  say(data) { this.onmessage({ data }); }
  /** 마지막에 받은 사진에 답해요. */
  answer(data) { this.say({ id: this.got.at(-1).id, ...data }); }
}

const flush = () => new Promise(setImmediate);
let round = 0;
/** 시험마다 새 barcode.js(기억이 안 남게). */
const fresh = async () => {
  round += 1;
  return (await import(`../barcode.js?${round}`)).readPhotos;
};
const photo = (name = 'a.jpg') => new File(['x'], name);
const code = raw => [{ raw, format: 'CODE_128', bbox: [1, 2, 3, 4] }];
/** 약속이 끝났는지까지 볼 수 있게 감싸요. */
const watch = promise => {
  const w = { done: false, value: null };
  promise.then(value => { w.done = true; w.value = value; });
  return w;
};

/** 코어 수와 메모리(GB)를 정해요. Worker 수가 여기서 나와요. */
const computer = (cores, memory) => {
  for (const [name, value] of [['hardwareConcurrency', cores], ['deviceMemory', memory]]) Object.defineProperty(navigator, name, { value, configurable: true });
};

beforeEach(() => {
  made = [];
  globalThis.Worker = FakeWorker;
  computer(2); // 코어가 둘이면 Worker는 하나예요. 여럿일 때는 맨 아래에서 따로 봐요.
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout'] });
});

test('Worker는 처음 쓸 때 하나만 뜨고, 준비된 뒤에 한 장씩 보내고, 파일 차례대로 답해요', async () => {
  const readPhotos = await fresh();
  assert.equal(made.length, 0, '부르기 전에는 안 떠요');
  const files = [photo('a.jpg'), photo('b.jpg'), photo('c.jpg')];
  const steps = [];
  const got = watch(readPhotos(files, { onProgress: (done, total) => steps.push([done, total]) }));
  await flush();
  assert.equal(made.length, 1);
  const [w] = made;
  assert.match(w.url, /\/pc\/barcode-worker\.js$/);
  assert.deepEqual(w.options, { type: 'module' });
  assert.equal(w.got.length, 0, '준비되기 전에는 안 보내요');
  w.say({ ready: true });
  await flush();
  assert.deepEqual(w.got.map(m => m.file), [files[0]]);
  w.answer({ codes: code('A') });
  await flush();
  w.answer({ why: '못 읽는 까닭' });
  await flush();
  assert.equal(got.done, false);
  w.answer({ codes: [] });
  await flush();
  assert.deepEqual(got.value, { photos: [code('A'), []], names: ['a.jpg', 'c.jpg'], failed: [{ name: 'b.jpg', why: '못 읽는 까닭' }], unsure: [] });
  assert.deepEqual(steps, [[0, 3], [1, 3], [2, 3], [3, 3]]);
  // 다시 불러도 같은 Worker를 써요.
  const again = watch(readPhotos([photo()]));
  await flush();
  assert.equal(made.length, 1);
  w.answer({ codes: code('B') });
  await flush();
  assert.deepEqual(again.value, { photos: [code('B')], names: ['a.jpg'], failed: [], unsure: [] });
});

test('또렷하지 않아 뺀 바코드가 있는 사진은 이름과 개수를 알려요. 바코드가 하나도 안 남은 사진도요', async () => {
  const readPhotos = await fresh();
  const got = watch(readPhotos(['a.jpg', 'image.png', 'b.jpg', 'image.png'].map(photo)));
  await flush();
  const [w] = made;
  w.say({ ready: true });
  for (const answer of [{ codes: code('A'), unsure: 0 }, { why: '못 읽는 까닭' }, { codes: code('B'), unsure: 1 }, { codes: [], unsure: 3 }]) {
    await flush();
    w.answer(answer);
  }
  await flush();
  assert.deepEqual(got.value, {
    photos: [code('A'), code('B'), []],
    names: ['a.jpg', 'b.jpg', '4번째 사진'],
    failed: [{ name: '2번째 사진', why: '못 읽는 까닭' }],
    unsure: [{ name: 'b.jpg', count: 1 }, { name: '4번째 사진', count: 3 }],
  });
});

test('두 번 겹쳐 불러도 결과와 진행이 안 섞여요', async () => {
  const readPhotos = await fresh();
  const steps = { one: [], two: [] };
  const one = watch(readPhotos([photo('1a'), photo('1b')], { onProgress: (...s) => steps.one.push(s) }));
  const two = watch(readPhotos([photo('2a')], { onProgress: (...s) => steps.two.push(s) }));
  await flush();
  const [w] = made;
  w.say({ ready: true });
  for (let i = 0; i < 3; i += 1) {
    await flush();
    assert.equal(w.got.length, i + 1, '한 번에 한 장');
    w.answer({ codes: code(w.got.at(-1).file.name) });
  }
  await flush();
  assert.equal(made.length, 1);
  assert.deepEqual(one.value, { photos: [code('1a'), code('1b')], names: ['1a', '1b'], failed: [], unsure: [] });
  assert.deepEqual(two.value, { photos: [code('2a')], names: ['2a'], failed: [], unsure: [] });
  assert.deepEqual(steps, { one: [[0, 2], [1, 2], [2, 2]], two: [[0, 1], [1, 1]] });
});

test('스무 장까지만 읽고, 넘는 사진은 까닭과 함께 failed에 있어요', async () => {
  const readPhotos = await fresh();
  const files = Array.from({ length: 23 }, (_, i) => photo(`${i + 1}.jpg`));
  const totals = new Set();
  const got = watch(readPhotos(files, { onProgress: (_, total) => totals.add(total) }));
  await flush();
  const [w] = made;
  w.say({ ready: true });
  for (let i = 0; i < 20; i += 1) {
    await flush();
    w.answer({ codes: [] });
  }
  await flush();
  assert.equal(w.got.length, 20);
  assert.equal(got.value.photos.length, 20);
  assert.deepEqual(got.value.failed.map(f => f.name), ['21.jpg', '22.jpg', '23.jpg']);
  assert.match(got.value.failed[0].why, /20장/);
  assert.deepEqual([...totals], [20]);
});

test('한 장에 20초를 넘으면 그 장만 그만두고, 다음 장은 새 Worker로 읽어요', async () => {
  const readPhotos = await fresh();
  const got = watch(readPhotos([photo('slow.jpg'), photo('next.jpg')]));
  await flush();
  const [first] = made;
  mock.timers.tick(15_000); // 엔진을 받는 시간은 사진 시간에 안 들어가요.
  first.say({ ready: true });
  await flush();
  mock.timers.tick(19_999);
  await flush();
  assert.equal(first.off, false);
  mock.timers.tick(1);
  await flush();
  assert.equal(first.off, true);
  assert.equal(made.length, 2);
  // 이미 끈 Worker의 늦은 답은 안 받아요.
  first.say({ id: first.got[0].id, codes: code('늦은 답') });
  first.say({ ready: false });
  first.onerror({});
  await flush();
  assert.equal(made.length, 2);
  made[1].say({ ready: true });
  await flush();
  assert.equal(made[1].got[0].file.name, 'next.jpg');
  made[1].answer({ codes: code('N') });
  await flush();
  assert.deepEqual(got.value.photos, [code('N')]);
  assert.equal(got.value.failed[0].name, 'slow.jpg');
  assert.match(got.value.failed[0].why, /20초/);
});

test('읽다가 Worker가 죽거나 엔진이 망가지면 그 사진만 까닭을 알리고 새 Worker로 이어 가요', async () => {
  for (const die of [w => w.onerror({}), w => w.onmessageerror({}), w => w.answer({ broken: true })]) {
    made = [];
    const readPhotos = await fresh();
    const got = watch(readPhotos([photo('1'), photo('2')]));
    await flush();
    made[0].say({ ready: true });
    await flush();
    die(made[0]);
    await flush();
    assert.equal(made[0].off, true);
    assert.equal(made.length, 2);
    made[1].say({ ready: true });
    await flush();
    made[1].answer({ codes: code('OK') });
    await flush();
    assert.deepEqual(got.value.photos, [code('OK')]);
    assert.equal(got.value.failed.length, 1);
    assert.match(got.value.failed[0].why, /멈췄어요/);
  }
});

test('엔진을 못 받으면(파일 없음 · 서버 꺼짐 · 답 없음) 기다리지 않고 끝나고, 다음에 부르면 다시 돼요', async () => {
  for (const fail of [w => w.say({ ready: false }), w => w.onerror({}), () => mock.timers.tick(30_000)]) {
    made = [];
    const readPhotos = await fresh();
    const got = watch(readPhotos([photo('1'), photo('2')]));
    const other = watch(readPhotos([photo('3')]));
    await flush();
    fail(made[0]);
    await flush();
    assert.equal(made[0].off, true);
    assert.equal(made.length, 1, '한 번 실패로 여러 번 다시 띄우지 않아요');
    assert.deepEqual(got.value.photos, []);
    assert.deepEqual(got.value.failed.map(f => f.name), ['1', '2']);
    assert.match(got.value.failed[0].why, /서버/);
    assert.equal(other.value.failed.length, 1);
    const again = watch(readPhotos([photo('4')]));
    await flush();
    assert.equal(made.length, 2);
    made[1].say({ ready: true });
    await flush();
    made[1].answer({ codes: code('D') });
    await flush();
    assert.deepEqual(again.value, { photos: [code('D')], names: ['4'], failed: [], unsure: [] });
  }
});

test('Worker를 못 만드는 브라우저면(없거나, 만들다가 오류가 나거나) 까닭을 말해요', async () => {
  class Blocked { constructor() { throw new Error('막힌 브라우저'); } }
  for (const none of [undefined, Blocked]) {
    globalThis.Worker = none;
    const readPhotos = await fresh();
    const got = await readPhotos([photo('1'), photo('2')]);
    assert.deepEqual(got.photos, []);
    assert.equal(got.failed.length, 2);
    assert.match(got.failed[0].why, /브라우저/);
  }
});

test('오래 안 쓰면 Worker를 끄고, 다시 부르면 새로 띄워요', async () => {
  const readPhotos = await fresh();
  const read = async () => {
    const got = watch(readPhotos([photo()]));
    await flush();
    const w = made.at(-1);
    if (!w.got.length) w.say({ ready: true });
    await flush();
    w.answer({ codes: [] });
    await flush();
    assert.equal(got.done, true);
    return w;
  };
  const w = await read();
  mock.timers.tick(59_000);
  assert.equal(w.off, false);
  await read(); // 쉬는 시간이 처음부터 다시 가요.
  mock.timers.tick(59_000);
  assert.equal(w.off, false);
  mock.timers.tick(1_000);
  assert.equal(w.off, true);
  assert.equal(made.length, 1);
  await read();
  assert.equal(made.length, 2);
});

test('쉬는 동안 Worker가 죽어도 다음에 새로 띄워요', async () => {
  const readPhotos = await fresh();
  readPhotos([photo()]);
  await flush();
  made[0].say({ ready: true });
  await flush();
  made[0].answer({ codes: [] });
  await flush();
  made[0].onerror({});
  const got = watch(readPhotos([photo()]));
  await flush();
  assert.equal(made.length, 2);
  made[1].say({ ready: true });
  await flush();
  made[1].answer({ codes: code('Z') });
  await flush();
  assert.deepEqual(got.value.photos, [code('Z')]);
});

test('빈 목록이면 Worker를 안 띄우고 바로 끝나요', async () => {
  const readPhotos = await fresh();
  for (const none of [[], null, undefined]) assert.deepEqual(await readPhotos(none), { photos: [], names: [], failed: [], unsure: [] });
  assert.equal(made.length, 0);
});

test('파일이 아닌 것이 섞여도 나머지는 읽고, 이름이 없거나 겹치면 몇 번째인지로 알려요', async () => {
  const readPhotos = await fresh();
  // 화면 캡처를 여러 장 붙여 넣으면 이름이 모두 image.png예요.
  const got = watch(readPhotos([photo('image.png'), null, 'x.jpg', new Blob(['x']), photo('image.png')]));
  await flush();
  made[0].say({ ready: true });
  for (let i = 0; i < 3; i += 1) {
    await flush();
    made[0].answer({ why: '까닭' });
  }
  await flush();
  assert.deepEqual(got.value.photos, []);
  assert.deepEqual(got.value.failed.map(f => f.name), ['1번째 사진', '2번째 사진', '3번째 사진', '4번째 사진', '5번째 사진']);
  assert.match(got.value.failed[1].why, /열 수 없어요/);
});

test('진행 표시가 오류를 내도 읽기는 끝까지 가고, 오류는 기록에 보여요', async () => {
  const readPhotos = await fresh();
  const seen = mock.method(console, 'error', () => {});
  const got = watch(readPhotos([photo()], { onProgress: () => { throw new Error('화면'); } }));
  await flush();
  made[0].say({ ready: true });
  await flush();
  made[0].answer({ codes: code('A') });
  await flush();
  seen.mock.restore();
  assert.deepEqual(got.value, { photos: [code('A')], names: ['a.jpg'], failed: [], unsure: [] });
  assert.equal(seen.mock.callCount(), 2);
});

test('그만두면 기다리던 사진은 줄에서 빠지고 읽던 사진도 바로 끝나요. 새로 넣은 사진이 바로 다음이에요', async () => {
  const readPhotos = await fresh();
  const quit = new AbortController();
  const steps = [];
  const files = Array.from({ length: 12 }, (_, i) => photo(`${i + 1}.jpg`));
  const old = watch(readPhotos(files, { signal: quit.signal, onProgress: (...s) => steps.push(s) }));
  await flush();
  made[0].say({ ready: true });
  await flush();
  made[0].answer({ codes: code('A') });
  await flush();
  quit.abort();
  const next = watch(readPhotos([photo('new.jpg')]));
  await flush();
  assert.equal(made[0].off, true, '읽던 사진은 Worker를 꺼야 멈춰요');
  assert.deepEqual(old.value.photos, [code('A')], '이미 읽은 것은 그대로');
  assert.deepEqual(old.value.failed.map(f => f.name), files.slice(1).map(f => f.name));
  assert.ok(old.value.failed.every(f => /그만/.test(f.why)));
  assert.deepEqual(steps, [[0, 12], [1, 12]], '그만둔 뒤에는 진행을 안 알려요');
  assert.equal(made.length, 2);
  made[1].say({ ready: true });
  await flush();
  assert.deepEqual(made[1].got.map(m => m.file.name), ['new.jpg']);
  made[0].say({ id: made[0].got.at(-1).id, codes: code('늦은 답') });
  made[1].answer({ codes: code('N') });
  await flush();
  assert.deepEqual(next.value, { photos: [code('N')], names: ['new.jpg'], failed: [], unsure: [] });
});

test('그만두어도 다른 데서 부른 사진은 그대로 읽어요', async () => {
  const readPhotos = await fresh();
  const [first, second] = [new AbortController(), new AbortController()];
  const one = watch(readPhotos([photo('1a'), photo('1b')], { signal: first.signal }));
  const two = watch(readPhotos([photo('2a'), photo('2b')], { signal: second.signal }));
  const three = watch(readPhotos([photo('3a')]));
  await flush();
  made[0].say({ ready: true });
  await flush();
  second.abort(); // 1a를 읽는 중이에요.
  await flush();
  assert.equal(made[0].off, false, '읽던 사진이 남의 것이면 안 꺼요');
  assert.deepEqual(two.value.failed.map(f => f.name), ['2a', '2b']);
  first.abort();
  await flush();
  assert.equal(one.value.failed.length, 2);
  assert.equal(made.length, 2);
  made[1].say({ ready: true });
  await flush();
  assert.deepEqual(made[1].got.map(m => m.file.name), ['3a']);
  made[1].answer({ codes: code('3a') });
  await flush();
  assert.deepEqual(three.value, { photos: [code('3a')], names: ['3a'], failed: [], unsure: [] });
});

test('엔진을 받는 동안 그만두면 기다리지 않고 끝나고, 받던 엔진은 다음 사진이 써요', async () => {
  const readPhotos = await fresh();
  const quit = new AbortController();
  const old = watch(readPhotos([photo('1'), photo('2')], { signal: quit.signal }));
  await flush();
  quit.abort();
  await flush();
  assert.equal(old.value.failed.length, 2);
  assert.equal(made[0].off, false);
  const next = watch(readPhotos([photo('3')]));
  made[0].say({ ready: true });
  await flush();
  assert.equal(made.length, 1);
  made[0].answer({ codes: code('3') });
  await flush();
  assert.deepEqual(next.value.photos, [code('3')]);
});

test('처음부터 그만둔 것이면 아무것도 안 읽고, 다 읽은 뒤에 그만두면 아무 일도 없어요', async () => {
  const readPhotos = await fresh();
  const steps = [];
  const none = await readPhotos([photo('1'), photo('2')], { signal: AbortSignal.abort(), onProgress: (...s) => steps.push(s) });
  assert.deepEqual([none.photos, none.failed.map(f => f.name), none.unsure, steps, made.length], [[], ['1', '2'], [], [], 0]);
  assert.match(none.failed[0].why, /그만/);
  const quit = new AbortController();
  const got = watch(readPhotos([photo('3')], { signal: quit.signal }));
  await flush();
  made[0].say({ ready: true });
  await flush();
  made[0].answer({ codes: code('3') });
  await flush();
  assert.equal(getEventListeners(quit.signal, 'abort').length, 0, '한 신호를 오래 써도 듣는 것이 안 쌓여요');
  quit.abort();
  await flush();
  assert.equal(made[0].off, false);
  assert.deepEqual(got.value, { photos: [code('3')], names: ['3'], failed: [], unsure: [] });
});

// ───────── 여러 Worker로 함께 읽기 ─────────

const names = w => w.got.map(m => m.file.name);

test('사진이 여러 장이면 Worker를 여럿 띄워 함께 읽고, 먼저 끝난 Worker가 다음 사진을 맡아요. 답은 넣은 차례 그대로예요', async () => {
  computer(8);
  const readPhotos = await fresh();
  const steps = [];
  const files = 'abcdefg'.split('').map(n => photo(`${n}.jpg`));
  const got = watch(readPhotos(files, { onProgress: (done, total) => steps.push([done, total]) }));
  await flush();
  assert.equal(made.length, 4, '많아야 넷이에요');
  // 늦게 뜬 것을 기다리지 않아요.
  made[2].say({ ready: true });
  await flush();
  assert.deepEqual(made.map(names), [[], [], ['a.jpg'], []]);
  for (const k of [0, 1, 3]) made[k].say({ ready: true });
  await flush();
  assert.deepEqual(made.map(names), [['b.jpg'], ['c.jpg'], ['a.jpg'], ['d.jpg']]);
  // 거꾸로 끝나도 차례는 그대로예요.
  made[3].answer({ codes: code('D'), unsure: 0 });
  made[1].answer({ codes: code('C'), unsure: 0 });
  await flush();
  assert.deepEqual([names(made[3]), names(made[1])], [['d.jpg', 'e.jpg'], ['c.jpg', 'f.jpg']]);
  made[1].answer({ codes: code('F'), unsure: 2 });
  made[0].answer({ codes: code('B'), unsure: 0 });
  made[3].answer({ codes: code('E'), unsure: 0 });
  await flush();
  assert.deepEqual(names(made[1]).at(-1), 'g.jpg');
  made[1].answer({ codes: code('G'), unsure: 0 });
  await flush();
  assert.equal(got.done, false, '아직 한 장 남았어요');
  made[2].answer({ codes: code('A'), unsure: 0 });
  await flush();
  assert.deepEqual(got.value.photos.map(list => list[0].raw), ['A', 'B', 'C', 'D', 'E', 'F', 'G']);
  assert.deepEqual(got.value.names, files.map(f => f.name));
  assert.deepEqual([got.value.failed, got.value.unsure], [[], [{ name: 'f.jpg', count: 2 }]]);
  assert.deepEqual(steps, Array.from({ length: 8 }, (_, i) => [i, 7]));
  assert.equal(made.length, 4);
});

test('Worker 수는 코어 수에서 하나를 빼고 넷까지예요. 메모리가 적은 PC는 둘까지, 사진이 한 장이면 하나만 떠요', async () => {
  for (const [cores, memory, photos, want] of [[1, 8, 5, 1], [2, 8, 5, 1], [3, 8, 5, 2], [4, undefined, 5, 3], [16, 8, 20, 4], [16, 4, 20, 2], [8, 2, 9, 2], [16, 8, 1, 1], [16, 8, 2, 2], [undefined, undefined, 5, 1]]) {
    computer(cores, memory);
    made = [];
    const readPhotos = await fresh();
    const stop = new AbortController();
    const got = watch(readPhotos(Array.from({ length: photos }, () => photo()), { signal: stop.signal }));
    await flush();
    assert.equal(made.length, want, `코어 ${cores} 메모리 ${memory} 사진 ${photos}장`);
    stop.abort();
    await flush();
    assert.equal(got.done, true);
  }
});

test('여럿 중 하나가 읽다가 죽거나 20초를 넘겨도 그 사진만 까닭을 말하고, 나머지는 모두 끝나요', async () => {
  computer(4);
  const readPhotos = await fresh();
  const got = watch(readPhotos('abcde'.split('').map(n => photo(n))));
  await flush();
  assert.equal(made.length, 3);
  for (const w of made) w.say({ ready: true });
  await flush();
  made[1].onerror();
  await flush();
  assert.equal(made[1].off, true);
  assert.deepEqual([made[0].off, made[2].off], [false, false], '남의 Worker는 그대로예요');
  assert.equal(made.length, 4, '남은 사진이 있어서 새로 띄워요');
  made[3].say({ ready: true });
  await flush();
  assert.deepEqual(names(made[3]), ['d']);
  made[0].answer({ codes: code('A'), unsure: 0 });
  await flush();
  assert.deepEqual(names(made[0]), ['a', 'e']);
  made[0].answer({ codes: code('E'), unsure: 0 });
  mock.timers.tick(20_000);
  await flush();
  assert.deepEqual(got.value.photos.map(list => list[0].raw), ['A', 'E']);
  assert.deepEqual(got.value.failed.map(f => [f.name, /멈췄어요/.test(f.why), /20초/.test(f.why)]), [['b', true, false], ['c', false, true], ['d', false, true]]);
  assert.equal(made.length, 4, '할 일이 없으면 더 안 띄워요');
});

test('여럿 중 하나가 못 떠도 뜬 Worker로 다 읽고, 못 뜬 것을 되풀이해 띄우지 않아요', async () => {
  computer(4);
  const readPhotos = await fresh();
  const got = watch(readPhotos('abcde'.split('').map(n => photo(n))));
  await flush();
  assert.equal(made.length, 3);
  made[0].say({ ready: false });
  made[1].onerror();
  await flush();
  assert.deepEqual([got.done, made.length], [false, 3], '하나 남은 것을 기다려요');
  made[2].say({ ready: true });
  for (const want of 'abcde') {
    await flush();
    assert.equal(names(made[2]).at(-1), want);
    made[2].answer({ codes: code(want), unsure: 0 });
  }
  await flush();
  assert.deepEqual(got.value.names, [...'abcde']);
  assert.equal(made.length, 3);
  // 다 꺼진 뒤에는 다시 여럿 띄워 봐요. 모두 못 뜨면 까닭을 말하고 끝나요.
  mock.timers.tick(60_000);
  assert.equal(made[2].off, true);
  const again = watch(readPhotos([photo('x'), photo('y')]));
  await flush();
  assert.equal(made.length, 5);
  made[3].say({ ready: false });
  await flush();
  assert.equal(again.done, false);
  made[4].say({ ready: false });
  await flush();
  assert.deepEqual(again.value.failed.map(f => [f.name, /서버/.test(f.why)]), [['x', true], ['y', true]]);
  assert.equal(made.length, 5);
});

test('여럿이 읽는 중에 그만두면 그만둔 사진을 읽던 Worker만 꺼요. 다른 데서 부른 사진은 그대로 읽어요', async () => {
  computer(4);
  const readPhotos = await fresh();
  const quit = new AbortController();
  const mine = watch(readPhotos(['a', 'b', 'c'].map(n => photo(n)), { signal: quit.signal }));
  const other = watch(readPhotos(['x', 'y'].map(n => photo(n))));
  await flush();
  for (const w of made) w.say({ ready: true });
  await flush();
  made[0].answer({ codes: code('A'), unsure: 0 }); // 비운 자리에는 줄의 다음 사진(x)이 와요
  await flush();
  assert.deepEqual(made.map(names), [['a', 'x'], ['b'], ['c']]);
  quit.abort();
  await flush();
  assert.deepEqual(made.slice(0, 3).map(w => w.off), [false, true, true]);
  assert.deepEqual([mine.value.names, mine.value.failed.map(f => f.name)], [['a'], ['b', 'c']]);
  assert.equal(made.length, 4, '남은 사진 한 장의 Worker만 새로 떠요');
  made[3].say({ ready: true });
  await flush();
  assert.deepEqual(names(made[3]), ['y']);
  made[3].answer({ codes: code('Y'), unsure: 0 });
  made[0].answer({ codes: code('X'), unsure: 0 });
  await flush();
  assert.deepEqual(other.value.photos.map(list => list[0].raw), ['X', 'Y']);
});

test('여럿이 떠 있어도 마지막 사진을 읽고 1분이 지나면 모두 꺼져요. 그 사이에 넣은 사진은 떠 있는 것이 바로 읽어요', async () => {
  computer(4);
  const readPhotos = await fresh();
  const first = watch(readPhotos([photo('a'), photo('b')]));
  await flush();
  for (const w of made) w.say({ ready: true });
  await flush();
  for (const w of made) w.answer({ codes: [], unsure: 0 });
  await flush();
  assert.equal(first.done, true);
  mock.timers.tick(59_000);
  const next = watch(readPhotos([photo('c')]));
  await flush();
  assert.deepEqual([made.length, made.map(names)], [2, [['a', 'c'], ['b']]]);
  made[0].answer({ codes: code('C'), unsure: 0 });
  await flush();
  assert.equal(next.value.photos.length, 1);
  mock.timers.tick(59_000);
  assert.equal(made[0].off, false);
  mock.timers.tick(1_000);
  assert.deepEqual(made.map(w => w.off), [true, true]);
});
