// 사진 읽기를 부르는 쪽(barcode.js): 차례로 읽기 · 20장까지 · 한 장의 시간 · Worker가 죽거나 못 뜰 때 · 안 쓰면 끄기 · 그만두기 · 여러 Worker로
// 함께 읽기 · 엔진 나눠 쓰기.
// Worker는 가짜예요(진짜는 pc/e2e/barcode.e2e.cjs). 값은 모두 지어낸 것이에요.
import { beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';

let made = [];
/** 엔진 파일(흉내). */
const ENGINE = new ArrayBuffer(8);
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
    if ('engine' in message) {
      assert.equal(this.given, undefined, '엔진 이야기는 맨 처음 한 번이에요');
      this.given = message.engine;
    } else this.got.push(message);
  }
  terminate() { this.off = true; }
  say(data) { this.onmessage({ data }); }
  /** 엔진을 열고 일할 준비가 됐어요. 받아 둔 엔진을 못 받았으면 스스로 받은 것을 화면에 줘요. */
  open() { this.say(this.given ? { ready: true } : { ready: true, engine: ENGINE }); }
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
  w.open();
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
  w.open();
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
  w.open();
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
  w.open();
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
  first.open();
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
  made[1].open();
  await flush();
  assert.equal(made[1].got[0].file.name, 'next.jpg');
  made[1].answer({ codes: code('N') });
  await flush();
  assert.deepEqual(got.value.photos, [code('N')]);
  assert.equal(got.value.failed[0].name, 'slow.jpg');
  assert.match(got.value.failed[0].why, /오래 걸려서/);
});

test('읽다가 Worker가 죽거나 엔진이 망가지면 그 사진만 까닭을 알리고 새 Worker로 이어 가요', async () => {
  for (const die of [w => w.onerror({}), w => w.onmessageerror({}), w => w.answer({ broken: true })]) {
    made = [];
    const readPhotos = await fresh();
    const got = watch(readPhotos([photo('1'), photo('2')]));
    await flush();
    made[0].open();
    await flush();
    die(made[0]);
    await flush();
    assert.equal(made[0].off, true);
    assert.equal(made.length, 2);
    made[1].open();
    await flush();
    made[1].answer({ codes: code('OK') });
    await flush();
    assert.deepEqual(got.value.photos, [code('OK')]);
    assert.equal(got.value.failed.length, 1);
    assert.match(got.value.failed[0].why, /멈췄어요/);
  }
});

test('엔진을 못 받으면(파일 없음 · 서버 꺼짐 · 답 없음) 기다리지 않고 끝나고, 다음에 부르면 다시 돼요', async () => {
  for (const [fail, why] of [[w => w.say({ ready: false }), /서버가 켜져 있는지/], [w => w.onerror({}), /서버가 켜져 있는지/], [() => mock.timers.tick(30_000), /인터넷이 느려서/]]) {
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
    assert.match(got.value.failed[0].why, why);
    assert.equal(other.value.failed.length, 1);
    const again = watch(readPhotos([photo('4')]));
    await flush();
    assert.equal(made.length, 2);
    made[1].open();
    await flush();
    made[1].answer({ codes: code('D') });
    await flush();
    assert.deepEqual(again.value, { photos: [code('D')], names: ['4'], failed: [], unsure: [] });
  }
});

test('엔진이 조금씩이라도 오고 있으면 30초를 넘겨도 기다려요', async () => {
  const readPhotos = await fresh();
  const got = watch(readPhotos([photo('1')]));
  await flush();
  for (let i = 0; i < 5; i += 1) {
    mock.timers.tick(29_000);
    made[0].say({ coming: true });
  }
  await flush();
  assert.deepEqual([made[0].off, got.done], [false, false]);
  made[0].open();
  await flush();
  assert.deepEqual(names(made[0]), ['1']);
  // 오다가 끊긴 것은 기다린 만큼만 기다리고 까닭을 말해요.
  made = [];
  const again = watch((await fresh())([photo('2')]));
  await flush();
  mock.timers.tick(20_000);
  made[0].say({ coming: true });
  mock.timers.tick(29_999);
  await flush();
  assert.equal(again.done, false);
  mock.timers.tick(1);
  await flush();
  assert.match(again.value.failed[0].why, /인터넷이 느려서.*잠깐 뒤/);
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
    if (!w.got.length) w.open();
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
  made[0].open();
  await flush();
  made[0].answer({ codes: [] });
  await flush();
  made[0].onerror({});
  const got = watch(readPhotos([photo()]));
  await flush();
  assert.equal(made.length, 2);
  made[1].open();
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
  made[0].open();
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
  made[0].open();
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
  made[0].open();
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
  made[1].open();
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
  made[0].open();
  await flush();
  second.abort(); // 1a를 읽는 중이에요.
  await flush();
  assert.equal(made[0].off, false, '읽던 사진이 남의 것이면 안 꺼요');
  assert.deepEqual(two.value.failed.map(f => f.name), ['2a', '2b']);
  first.abort();
  await flush();
  assert.equal(one.value.failed.length, 2);
  assert.equal(made.length, 2);
  made[1].open();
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
  made[0].open();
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
  made[0].open();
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
const photosOf = list => [...list].map(name => photo(name));
/** 첫 Worker가 엔진을 받고, 이어서 뜬 나머지도 모두 준비돼요. */
const openAll = async () => {
  await flush();
  for (const from of [0, 1]) {
    for (const w of made.slice(from)) if (!w.off && !w.opened) { w.opened = true; w.open(); }
    await flush();
  }
};
/** 시간이 1초씩 흘러요(시간이 되어 새로 잰 시간도 제때 가게). */
const pass = async seconds => {
  for (let i = 0; i < seconds; i += 1) mock.timers.tick(1000);
  await flush();
};

test('첫 Worker가 엔진을 받기 전에는 하나만 떠요. 받고 나면 첫 사진을 바로 맡고, 나머지는 받아 둔 엔진을 나눠 받아서 다시 안 받아요', async () => {
  computer(8);
  const readPhotos = await fresh();
  readPhotos(photosOf('abcdef'));
  await flush();
  assert.deepEqual(made.map(w => w.given), [null], '느린 인터넷에서 넷이 함께 받으면 넷 다 늦어요');
  made[0].say({ coming: true });
  await flush();
  assert.equal(made.length, 1);
  made[0].open();
  await flush();
  assert.deepEqual(made.map(names), [['a'], [], [], []]);
  assert.deepEqual(made.slice(1).map(w => w.given), [ENGINE, ENGINE, ENGINE]);
});

test('쉬느라 모두 끈 뒤에 다시 떠도 엔진은 다시 안 받고, 처음부터 여럿이 떠요. 새로 받은 엔진이 오면 그것으로 바꿔요', async () => {
  computer(4);
  const readPhotos = await fresh();
  const first = watch(readPhotos(photosOf('a')));
  await openAll();
  made[0].answer({ codes: [] });
  await pass(60);
  assert.deepEqual([first.done, made.map(w => w.off)], [true, [true]]);
  readPhotos(photosOf('bcd'));
  await flush();
  assert.deepEqual(made.slice(1).map(w => w.given), [ENGINE, ENGINE, ENGINE]);
  // 받아 둔 것이 망가졌으면 Worker가 스스로 다시 받아서 줘요(그 일은 barcode-read.test.mjs가 봐요).
  const better = new ArrayBuffer(9);
  made[1].say({ ready: true, engine: better });
  made[2].onerror();
  await flush();
  made[3].open();
  await flush();
  made[1].answer({ codes: [] });
  made[3].onerror();
  await flush();
  made[1].onerror();
  readPhotos(photosOf('e'));
  await flush();
  assert.equal(made.at(-1).given, better);
});

test('사진이 여러 장이면 Worker를 여럿 띄워 함께 읽고, 먼저 끝난 Worker가 다음 사진을 맡아요. 답은 넣은 차례 그대로예요', async () => {
  computer(8);
  const readPhotos = await fresh();
  const steps = [];
  const files = 'abcdefg'.split('').map(n => photo(`${n}.jpg`));
  const got = watch(readPhotos(files, { onProgress: (done, total) => steps.push([done, total]) }));
  await flush();
  made[0].open();
  await flush();
  assert.equal(made.length, 4, '많아야 넷이에요');
  // 늦게 뜬 것을 기다리지 않아요.
  made[2].open();
  await flush();
  assert.deepEqual(made.map(names), [['a.jpg'], [], ['b.jpg'], []]);
  for (const k of [1, 3]) made[k].open();
  await flush();
  assert.deepEqual(made.map(names), [['a.jpg'], ['c.jpg'], ['b.jpg'], ['d.jpg']]);
  // 거꾸로 끝나도 차례는 그대로예요.
  made[3].answer({ codes: code('D'), unsure: 0 });
  made[1].answer({ codes: code('C'), unsure: 0 });
  await flush();
  assert.deepEqual([names(made[3]), names(made[1])], [['d.jpg', 'e.jpg'], ['c.jpg', 'f.jpg']]);
  made[1].answer({ codes: code('F'), unsure: 2 });
  made[2].answer({ codes: code('B'), unsure: 0 });
  made[3].answer({ codes: code('E'), unsure: 0 });
  await flush();
  assert.deepEqual(names(made[1]).at(-1), 'g.jpg');
  made[1].answer({ codes: code('G'), unsure: 0 });
  await flush();
  assert.equal(got.done, false, '아직 한 장 남았어요');
  made[0].answer({ codes: code('A'), unsure: 0 });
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
    await openAll();
    assert.equal(made.length, want, `코어 ${cores} 메모리 ${memory} 사진 ${photos}장`);
    stop.abort();
    await flush();
    assert.equal(got.done, true);
  }
});

test('여럿 중 하나가 읽다가 죽거나 시간을 넘겨도 그 사진만 까닭을 말하고, 나머지는 모두 끝나요', async () => {
  computer(4);
  const readPhotos = await fresh();
  const got = watch(readPhotos(photosOf('abcde')));
  await openAll();
  assert.equal(made.length, 3);
  made[1].onerror();
  await flush();
  assert.equal(made[1].off, true);
  assert.deepEqual([made[0].off, made[2].off], [false, false], '남의 Worker는 그대로예요');
  assert.equal(made.length, 4, '남은 사진이 있어서 새로 띄워요');
  made[3].open();
  await flush();
  assert.deepEqual(names(made[3]), ['d']);
  made[0].answer({ codes: code('A'), unsure: 0 });
  await flush();
  assert.deepEqual(names(made[0]), ['a', 'e']);
  made[0].answer({ codes: code('E'), unsure: 0 });
  await pass(60);
  assert.deepEqual(got.value.photos.map(list => list[0].raw), ['A', 'E']);
  assert.deepEqual(got.value.failed.map(f => [f.name, /멈췄어요/.test(f.why), /오래 걸려서/.test(f.why)]), [['b', true, false], ['c', false, true], ['d', false, true]]);
  assert.equal(made.length, 4, '할 일이 없으면 더 안 띄워요');
});

test('함께 읽는 Worker가 많으면 한 장의 시간도 그만큼 늘려요: 둘이면 40초, 셋부터는 60초예요', async () => {
  // Worker들이 CPU를 나눠 써서 한 장이 더 오래 걸려요. 20초 그대로면 하나씩은 다 읽을 사진이 바쁜 PC에서 한꺼번에 버려져요.
  computer(8);
  for (const [count, limit] of [[1, 20], [2, 40], [3, 60], [4, 60]]) {
    made = [];
    const readPhotos = await fresh();
    const got = watch(readPhotos(photosOf('abcd'.slice(0, count))));
    await openAll();
    assert.equal(made.length, count);
    await pass(limit - 1);
    assert.deepEqual(made.map(w => w.off), Array(count).fill(false), `${count}장 ${limit - 1}초`);
    await pass(1);
    assert.equal(got.done, true, `${count}장 ${limit}초`);
    assert.ok(got.value.failed.every(f => /오래 걸려서/.test(f.why)));
  }
  // 옆 Worker들이 먼저 끝나도, 함께 읽는 동안 늦어진 사진은 늘어난 시간을 그대로 써요. 그다음 사진은 혼자라 20초예요.
  made = [];
  const readPhotos = await fresh();
  const got = watch(readPhotos(photosOf('abc')));
  await openAll();
  await pass(19);
  for (const w of made.slice(1)) w.answer({ codes: [] });
  await pass(40);
  assert.equal(got.done, false);
  made[0].answer({ codes: code('A') });
  await flush();
  assert.equal(got.value.photos.length, 3);
  const alone = watch(readPhotos(photosOf('d')));
  await flush();
  await pass(20);
  assert.equal(alone.value.failed.length, 1);
});

test('아주 큰 사진(12MB를 넘는 파일)은 한 번에 한 장만 읽고, 그동안 작은 사진은 같이 읽어요', async () => {
  // 2억 화소 사진 하나를 펼치면 1GB쯤 들어요. 여럿을 함께 펼치면 메모리가 모자라 화면이 통째로 꺼질 수 있어요.
  const sized = (name, mb) => Object.defineProperty(photo(name), 'size', { value: mb * 2 ** 20 });
  computer(8);
  const readPhotos = await fresh();
  const got = watch(readPhotos([sized('큰1', 40), sized('큰2', 13), sized('작은1', 12), sized('큰3', 30), sized('작은2', 3)]));
  await openAll();
  assert.deepEqual(made.map(names), [['큰1'], ['작은1'], ['작은2']], '지금 읽어도 되는 사진만큼만 떠요');
  for (const w of made.slice(1)) w.answer({ codes: code(names(w).at(-1)) });
  await flush();
  assert.deepEqual(made.map(names), [['큰1'], ['작은1'], ['작은2']], '큰 사진을 읽는 동안 다음 큰 사진은 기다려요');
  // 끝나든 죽든 다음 큰 사진 하나만 이어서 읽어요.
  made[0].onerror();
  await flush();
  assert.deepEqual(made.slice(1).map(names), [['작은1', '큰2'], ['작은2']]);
  made[1].answer({ codes: code('큰2') });
  await flush();
  assert.deepEqual(made.slice(1).map(names).flat().sort(), ['작은1', '작은2', '큰2', '큰3'].sort());
  made.find(w => names(w).at(-1) === '큰3').answer({ codes: code('큰3') });
  await flush();
  assert.deepEqual([got.value.names, got.value.failed.map(f => f.name), made.length], [['큰2', '작은1', '큰3', '작은2'], ['큰1'], 3]);
  // 펼치는 데만 여러 초가 걸려서, 혼자 읽어도 처음부터 가장 긴 시간을 줘요.
  const alone = watch(readPhotos([sized('큰4', 40)]));
  await flush();
  await pass(59);
  assert.equal(alone.done, false);
  await pass(1);
  assert.match(alone.value.failed[0].why, /오래 걸려서/);
});

test('여럿 중 하나가 못 떠도 뜬 Worker로 다 읽고, 못 뜬 것을 되풀이해 띄우지 않아요', async () => {
  computer(4);
  const readPhotos = await fresh();
  const got = watch(readPhotos(photosOf('abcde')));
  await flush();
  made[0].open();
  await flush();
  assert.equal(made.length, 3);
  made[1].say({ ready: false });
  made[2].onerror();
  await flush();
  assert.deepEqual([got.done, made.length], [false, 3], '뜬 것 하나로 읽어요');
  for (const want of 'abcde') {
    await flush();
    assert.equal(names(made[0]).at(-1), want);
    made[0].answer({ codes: code(want), unsure: 0 });
  }
  await flush();
  assert.deepEqual(got.value.names, [...'abcde']);
  assert.equal(made.length, 3);
  // 다 꺼진 뒤에는 다시 여럿 띄워 봐요. 모두 못 뜨면 까닭을 말하고 끝나요.
  mock.timers.tick(60_000);
  assert.equal(made[0].off, true);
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
  await openAll();
  made[0].answer({ codes: code('A'), unsure: 0 }); // 비운 자리에는 줄의 다음 사진(x)이 와요
  await flush();
  assert.deepEqual(made.map(names), [['a', 'x'], ['b'], ['c']]);
  quit.abort();
  await flush();
  assert.deepEqual(made.slice(0, 3).map(w => w.off), [false, true, true]);
  assert.deepEqual([mine.value.names, mine.value.failed.map(f => f.name)], [['a'], ['b', 'c']]);
  assert.equal(made.length, 4, '남은 사진 한 장의 Worker만 새로 떠요');
  made[3].open();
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
  await openAll();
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
