// 사진 속 바코드 읽기(설계 4-5). 화면은 readPhotos 하나만 불러요. 읽는 일은 Worker(barcode-worker.js)가 해서 화면이 안 멈춰요.
// 사진은 이 브라우저 밖으로 안 나가요. 못 읽은 파일도 조용히 빠지지 않고 까닭과 함께 failed에 남아요.

/** 한 번에 읽는 사진 수. 서버가 한 번에 받는 수(설계 3-6)와 같아요. */
export const PHOTOS_MAX = 20;
/** 사진 한 장의 시간. Worker들이 CPU를 나눠 쓰니까, 함께 읽은 Worker 수만큼(길어도 SHARE배) 늘려요. */
const PHOTO_MS = 20_000;
const SHARE = 3;
/** 엔진(1MB쯤)을 기다리는 시간. 조금이라도 올 때마다 다시 재요. */
const START_MS = 30_000;
const IDLE_MS = 60_000;
/** 이보다 큰 파일(바이트)은 한 번에 하나만 읽어요. 2억 화소 사진은 하나만 펼쳐도 1GB쯤 들어서, 여럿을 함께 펼치면 화면이 통째로 꺼질 수 있어요. */
const BIG = 12 * 2 ** 20;

const WHY = {
  many: `한 번에 ${PHOTOS_MAX}장까지만 읽어요. 이 사진은 따로 넣어 주세요`,
  file: '파일을 열 수 없어요. 사진 파일을 다시 골라 주세요',
  slow: '너무 오래 걸려서 그만 읽었어요. 상자를 몇 개씩 나눠서 더 가까이 찍어 주세요',
  broke: '이 사진을 읽다가 멈췄어요. 한 번 더 넣어 보고, 또 그러면 다시 찍어 주세요',
  start: '사진 읽는 도구를 서버에서 못 받았어요. 서버가 켜져 있는지 보고 다시 넣어 주세요',
  late: '인터넷이 느려서 사진 읽는 도구를 다 못 받았어요. 잠깐 뒤 다시 넣어 주세요',
  browser: '이 브라우저에서는 사진을 못 읽어요. 크롬이나 엣지로 열어 주세요',
  quit: '사진 읽기를 그만둬서 안 읽었어요. 필요하면 다시 넣어 주세요',
};

/**
 * 함께 띄우는 Worker 수. 코어 하나는 화면과 다른 프로그램 몫으로 남겨요. Worker마다 큰 사진을 펼쳐 둘 메모리가 따로 들어서 넷까지만 띄우고, 메모리가 적은
 * PC(브라우저가 알려 줄 때만 알아요)에서는 둘까지예요.
 */
const seats = () => Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1, navigator.deviceMemory <= 4 ? 2 : 4));

/**
 * 띄운 Worker들: { worker, ready: 엔진을 열었는지, now: 읽고 있는 사진 { id, file, signal, end, share: 시간을 늘릴 배수 } 아니면 null, timer }.
 * timer는 저마다 지금 재는 시간 하나예요: 엔진을 기다리는 시간, 사진 한 장, 쉬는 시간 가운데 하나예요.
 */
let crew = [];
let waiting = [];
let lastId = 0;
/** 첫 Worker가 받아 온 엔진 파일. 나머지와 나중에 뜨는 Worker는 이것을 나눠 받아서 다시 안 받아요(느린 인터넷에서 넷이 함께 받으면 넷 다 늦어요). */
let engine = null;
/** 하나라도 못 뜬 뒤로는 더 안 띄워요(뜬 것만으로 읽어요). 다 끄고 나면 다시 띄워 봐요. */
let short = false;

function stop(one) {
  clearTimeout(one.timer);
  one.worker.terminate();
  crew = crew.filter(o => o !== one);
  if (!crew.length) short = false;
}

/** 읽던 사진에 답하고 다음 사진으로. */
function finish(one, answer) {
  const { end } = one.now;
  one.now = null;
  end(answer);
  go();
}

/** Worker가 하나도 없고 띄울 수도 없어요. 기다리던 사진 모두에 까닭을 답해요(다음에 부르면 다시 띄워 봐요). */
function giveUp(why) {
  for (const { end } of waiting.splice(0)) end({ why });
}

/** 이 신호(AbortSignal)로 부른 사진을 모두 그만둬요. 기다리던 것부터 빼요: 읽던 것을 먼저 끝내면 그만둔 다음 사진을 읽으러 가요. */
function quit(signal) {
  const mine = waiting.filter(p => p.signal === signal);
  waiting = waiting.filter(p => p.signal !== signal);
  for (const { end } of mine) end({ why: WHY.quit });
  for (const one of crew.filter(o => o.now?.signal === signal)) {
    stop(one); // 엔진은 한번 읽기 시작하면 말을 못 들어서 Worker를 꺼요.
    finish(one, { why: WHY.quit });
  }
}

function start() {
  const one = { worker: null, ready: false, now: null, timer: null };
  try {
    one.worker = new Worker(new URL('./barcode-worker.js', import.meta.url), { type: 'module' });
  } catch {
    if (crew.length) short = true;
    else giveUp(WHY.browser);
    return;
  }
  crew.push(one);
  const lost = why => {
    if (!crew.includes(one)) return;
    stop(one);
    if (one.now) finish(one, { why: WHY.broke });
    else if (one.ready) go();
    else if (crew.length) short = true; // 다른 Worker가 떠 있으면 남은 사진은 그것들이 읽어요.
    else giveUp(why);
  };
  const hold = () => {
    clearTimeout(one.timer);
    one.timer = setTimeout(lost, START_MS, WHY.late);
  };
  one.worker.onerror = () => lost(WHY.start);
  one.worker.onmessageerror = () => lost(WHY.start);
  one.worker.onmessage = ({ data }) => {
    if (!crew.includes(one)) return; // 이미 끈 Worker의 늦은 답
    if (data.ready === false || data.broken) lost(WHY.start);
    else if (data.coming) hold();
    else if (data.ready) {
      one.ready = true;
      engine = data.engine ?? engine;
      go();
    } else if (data.id === one.now?.id) finish(one, data);
  };
  one.worker.postMessage({ engine });
  hold();
}

/** 줄에서 지금 읽어도 되는 사진들. 아주 큰 사진은 읽고 있는 것까지 쳐서 하나만이에요. */
function readable() {
  let big = crew.some(o => o.now?.file.size > BIG);
  return waiting.filter(({ file }) => {
    if (file.size <= BIG) return true;
    if (big) return false;
    big = true;
    return true;
  });
}

/** 사진 한 장의 시간을 재요. turn번째 PHOTO_MS예요. */
function clock(one, turn = 1) {
  one.timer = setTimeout(() => {
    if (turn < Math.min(SHARE, one.now.share)) clock(one, turn + 1);
    else {
      stop(one);
      finish(one, { why: WHY.slow });
    }
  }, PHOTO_MS);
}

/** 할 수 있는 일을 모두: 노는 Worker마다 다음 사진 보내기, 일손이 모자라면 Worker 더 띄우기, 할 일이 없으면 쉬는 시간 재기. */
function go() {
  for (const one of crew.filter(o => o.ready && !o.now)) {
    clearTimeout(one.timer);
    const [next] = readable();
    if (!next) {
      one.timer = setTimeout(stop, IDLE_MS, one);
      continue;
    }
    waiting = waiting.filter(p => p !== next);
    one.now = next;
    clock(one);
    one.worker.postMessage({ id: next.id, file: next.file });
  }
  const busy = crew.filter(o => o.now);
  for (const { now } of busy) now.share = Math.max(now.share, busy.length);
  // 뜨는 중인 것은 곧 한 장씩 맡아요. 그보다 많이 남았을 때만 더 띄워요. 엔진이 없으면 하나만 띄워서 받아 오게 해요.
  while (!short && crew.length < (engine ? seats() : 1) && readable().length > crew.filter(o => !o.ready).length) start();
}

/** 사진 한 장을 줄에 세워요. 답은 { codes, unsure } 아니면 { why }예요. */
const read = (file, signal) => new Promise(end => {
  if (!(file instanceof Blob) || signal?.aborted) {
    end({ why: signal?.aborted ? WHY.quit : WHY.file });
    return;
  }
  lastId += 1;
  // 아주 큰 사진은 펼치는 데만 여러 초가 걸려서 처음부터 가장 긴 시간을 줘요.
  waiting.push({ id: lastId, file, signal, end, share: file.size > BIG ? SHARE : 1 });
  go();
});

/**
 * 사진들에서 바코드를 읽어요. 던지지 않고 꼭 끝나요.
 * photos는 읽은 사진마다 한 목록(바코드가 없으면 빈 목록, 준 차례대로), names는 그 사진들의 이름, failed는 못 읽은 파일마다 { name, why },
 * unsure는 또렷하지 않아서 뺀 막대 바코드가 있는 사진마다 { name, count }예요. 뺀 것이 있으면 꼭 알려 주세요: 여러 상자를 찍었으면 한 대가 빠진
 * 것일 수 있어요.
 * onProgress(끝난 장수, 읽을 장수)는 시작할 때 0으로 한 번, 한 장 끝날 때마다 한 번 불러요.
 * signal(AbortSignal)로 그만둘 수 있어요: 읽던 사진도 바로 멈추고, 그때까지 읽은 것만 photos에 있어요. 답을 안 쓸 거면 꼭 그만두세요. 안
 * 그러면 버린 사진을 끝까지 읽느라 다음에 넣은 사진이 기다려요.
 */
export async function readPhotos(files, { onProgress, signal } = {}) {
  const list = [...(files ?? [])];
  const total = Math.min(list.length, PHOTOS_MAX);
  let done = 0;
  const tell = () => {
    if (signal?.aborted) return;
    try {
      onProgress?.(done, total);
    } catch (e) {
      console.error('사진 읽기 진행 표시 오류', e);
    }
  };
  if (total) tell();
  const leave = () => quit(signal);
  signal?.addEventListener('abort', leave);
  const answers = await Promise.all(list.map(async (file, i) => {
    if (i >= PHOTOS_MAX) return { why: WHY.many };
    const answer = await read(file, signal);
    done += 1;
    tell();
    return answer;
  }));
  signal?.removeEventListener('abort', leave);
  // 화면 캡처를 여러 장 붙여 넣으면 이름이 모두 image.png라, 겹치는 이름은 몇 번째인지로 알려요.
  const names = list.map(f => f?.name);
  const nameOf = i => (names[i] && names.indexOf(names[i]) === names.lastIndexOf(names[i]) ? names[i] : `${i + 1}번째 사진`);
  return {
    photos: answers.filter(a => a.codes).map(a => a.codes),
    names: answers.flatMap((a, i) => (a.codes ? [nameOf(i)] : [])),
    failed: answers.flatMap((a, i) => (a.codes ? [] : [{ name: nameOf(i), why: a.why }])),
    unsure: answers.flatMap((a, i) => (a.unsure ? [{ name: nameOf(i), count: a.unsure }] : [])),
  };
}
