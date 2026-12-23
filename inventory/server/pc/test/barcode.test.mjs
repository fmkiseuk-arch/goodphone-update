// 사진 읽기를 부르는 쪽(barcode.js): 차례로 읽기 · 20장까지 · 한 장 20초 · Worker가 죽거나 못 뜰 때 · 안 쓰면 끄기 · 그만두기.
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

beforeEach(() => {
  made = [];
  globalThis.Worker = FakeWorker;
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
