// 설치 화면(47181)의 `src/setup/setup.js`를 가짜 document · fetch · 타이머로 돌려 봐요(점검 DOOR-1 · OPS-1 · OPS-3 ·
// OPS-6 · OPS-9 · OPS-10 · OPS-11). 진짜 서버는 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const CODE = fs.readFileSync(new URL('../../src/setup/setup.js', import.meta.url), 'utf8');

/** 가짜 화면 조각 하나. */
function fakeEl() {
  const el = {
    textContent: '', hidden: false, value: '', disabled: false, href: '', selected: false,
    children: [], handlers: {}, classes: new Set(),
    classList: { toggle(name, on) { if (on) el.classes.add(name); else el.classes.delete(name); } },
    addEventListener(type, fn) { el.handlers[type] = fn; },
    replaceChildren(...kids) { el.children = kids; },
    append(...kids) { el.children.push(...kids); },
    get childElementCount() { return el.children.length; },
  };
  return el;
}

/** 설치 화면을 켜요. `route(method, path, body)` → `{status, data}`나 그 약속(늦게 오는 답). 던지면 연결 실패예요. */
async function boot(route, opts = {}) {
  const els = new Map();
  const $ = (id) => {
    if (!els.has(id)) els.set(id, fakeEl());
    return els.get(id);
  };
  const calls = [];
  const confirms = [];
  const timers = [];
  const delays = [];
  let cleared = 0;
  const document = { getElementById: $, createElement: () => fakeEl() };
  const fetch = async (path, init) => {
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    calls.push({ method: init.method, path, body });
    const r = await route(init.method, path, body);
    return { status: r.status, json: async () => r.data };
  };
  const setInterval = (fn, ms) => {
    timers.push(fn);
    delays.push(ms);
    return timers.length;
  };
  const clearInterval = (id) => {
    if (timers[id - 1]) cleared += 1;
    timers[id - 1] = null;
  };
  const window = {
    confirm(text) {
      confirms.push(text);
      return opts.confirm !== false;
    },
  };
  new Function('document', 'fetch', 'setInterval', 'clearInterval', 'setTimeout', 'window', CODE)(
    document, fetch, setInterval, clearInterval, () => 0, window);
  const settle = async () => {
    for (let i = 0; i < 20; i += 1) await new Promise((done) => setImmediate(done));
  };
  await settle();
  return {
    $, calls, confirms,
    get cleared() { return cleared; },
    /** 살아 있는 타이머의 간격(ms)들. */
    get live() { return delays.filter((ms, i) => timers[i]); },
    /** 단추를 눌러요(`busyWhile`이 끝날 때까지 기다려요). */
    async click(id) {
      $(id).handlers.click();
      await settle();
    },
    /** 살아 있는 3초 타이머를 한 번씩 돌려요. */
    async tick() {
      for (const fn of [...timers]) if (fn) await fn();
      await settle();
    },
    posts(path) { return calls.filter((c) => c.method === 'POST' && c.path === path); },
  };
}

const IDLE = { state: 'idle', done: 0, total: 0, error: null, photos_skipped: 0 };

/** 들어와 있는 화면의 상태(설치 화면 `GET /setup/api/state`). */
function state(over = {}) {
  return {
    setup_done: false, need_login: false, server_version: '0.0.0', door_set: true,
    door: { state: 'ok', last_ok_at: 1, code_ver: 1, needs_redeploy: false },
    mode: 'normal', claim_button: null, public_url: null, restore: IDLE, last_full: null,
    moving_since: null, restore_failed: false, restored_at: null, ...over,
  };
}

const ok = (data) => ({ status: 200, data });

/** 2026-12-05 04:00 한국 시간(지어낸 백업 때). */
const FULL_AT = 1_796_410_800_000;
const LIST = {
  current_epoch: 'e2',
  epochs: [
    {
      epoch: 'e2',
      fulls: [{ backup_id: 'db-20261205-040000-e2', created_at: FULL_AT }],
      delta: { backup_id: 'delta-e2-A', base_backup_id: 'db-20261205-040000-e2', created_at: FULL_AT + 5_400_000 },
    },
    { epoch: 'e1', fulls: [{ backup_id: 'db-20261201-040000-e1', created_at: FULL_AT - 4 * 86_400_000 }], delta: null },
  ],
  photos: [],
};

test('connect_box_stays_after_setup', async () => {
  // 점검 DOOR-1 · OPS-5: 설치를 마친 뒤에도 들어와 있으면 ① 출퇴근 연결이 보여요.
  const done = await boot(() => ok(state({ setup_done: true, door: { state: 'bad_key' } })));
  assert.equal(done.$('connect-box').hidden, false);
  assert.equal(done.$('connect-after').hidden, false);
  assert.equal(done.$('public-box').hidden, true, '③~⑤는 설치 뒤에 숨겨요');
  assert.equal(done.$('finish-box').hidden, true);
  assert.equal(done.$('door-text').textContent, '출퇴근: 연결 키가 달라요');
  const before = await boot(() => ok(state()));
  assert.equal(before.$('connect-box').hidden, false);
  assert.equal(before.$('connect-after').hidden, true);
  const locked = await boot(() => ok({ setup_done: true, need_login: true, server_version: '0.0.0' }));
  assert.equal(locked.$('connect-box').hidden, true, '세션이 없으면 안 보여요');
  assert.equal(locked.$('login-box').hidden, false);
});

test('connect_down_says_why_in_words', async () => {
  // 점검 DOOR-2: [연결 확인]이 안 닿으면 코드 대신 까닭을 말로 보여요.
  const page = await boot((method, path) => {
    if (path === '/setup/api/connect') return ok({ result: 'down', door_state: 'access_setting' });
    return ok(state());
  });
  await page.click('connect-button');
  const text = page.$('connect-result').textContent;
  assert.ok(text.includes('출퇴근 접근 설정을 봐 주세요'), text);
  assert.ok(text.includes('access_setting'), `개발자가 볼 코드도 남겨요: ${text}`);
});

test('outside_check_says_what_really_happened', async () => {
  // 최종 점검 TEXT-6: 출퇴근이 밖에서 열어 보지도 못했는데 '밖에서 안 열려요(unreachable)'라고 해서, 멀쩡한 클라우드플레어를
  // 다시 보게 했어요. 열어 보지 못했으면 그렇다고 하고 할 일을 말해요. '밖에서 안 열려요'는 정말 열어 봤을 때만 써요.
  const notTried = '밖에서 열리는지 확인하지 못했어요: ';
  for (const [answer, want] of [
    [{ reachable: false, reason: 'no_public_url' }, '출퇴근이 아직 이 주소를 몰라요. [저장]을 다시 누르고 확인해 주세요'],
    [{ reachable: false, reason: 'unreachable' }, `${notTried}출퇴근에 닿지 않아요(unreachable). 잠시 뒤 다시 눌러 주세요`],
    // 사용량은 하루쯤 지나야 풀려요([연결 확인]과 같은 말). 키 · 배포 · ② 는 기다려도 안 풀려요.
    [{ reachable: false, reason: 'quota' }, `${notTried}출퇴근 사용량이 넘쳤어요(quota). 구글 사용량은 하루쯤 지나면 풀려요. 그때 다시 눌러 주세요`],
    [{ reachable: false, reason: 'bad_key' }, `${notTried}연결 키가 달라요(bad_key). ①부터 다시 해 주세요`],
    [{ reachable: false, reason: 'not_active' }, `${notTried}이 PC는 아직 재고 서버가 아니에요(not_active). ②부터 해 주세요`],
    [{ reachable: false, http: 403, ms: 9, ours: false }, '밖에서 안 열려요(403)'],
    [{ reachable: false, http: 0, ms: 9, ours: false }, '밖에서 안 열려요(연결 안 됨)'],
  ]) {
    const page = await boot((method, path) => ok(path === '/setup/api/probe' ? answer : state()));
    await page.click('probe-button');
    assert.equal(page.$('public-result').textContent, want);
    assert.ok(page.$('public-result').classes.has('bad'), want);
  }
  const open = await boot((method, path) => ok(path === '/setup/api/probe' ? { reachable: true, http: 200, ms: 9, ours: true } : state()));
  await open.click('probe-button');
  assert.equal(open.$('public-result').textContent, '밖에서 열려요(9ms)');
  // [큰 조각 시험]도 아는 까닭이면 말을 앞에 붙여요. 모르는 코드는 지금처럼 괄호 안에만 둬요.
  for (const [code, want] of [['unreachable', '안 돼요: 출퇴근에 닿지 않아요(unreachable)'], ['bad_hash', '안 돼요(bad_hash)']]) {
    const page = await boot((method, path) => ok(path === '/setup/api/big-part-check' ? { ok: false, code } : state({ setup_done: true })));
    await page.click('big-part-button');
    assert.equal(page.$('ops-result').textContent, want);
  }
});

test('connect_kept_old_says_old_line_stays', async () => {
  // 점검 MFLOWOPS-1 · MDOCSA-1: 설치를 마친 서버에서 새 한 줄이 안 되면 서버는 예전 연결을 그대로 둬요. 화면은
  // 그렇다고 말하고, '②로 가요'처럼 처음 설치의 말을 하지 않아요. 붙여 넣은 글도 지우지 않아요.
  for (const [answer, why] of [
    [{ result: 'bad_key', kept_old: true }, '연결 정보 보기'],
    [{ result: 'down', door_state: 'unreachable', kept_old: true, checked: false }, 'unreachable'],
    [{ result: 'down', door_state: 'quota', kept_old: true, checked: false }, '출퇴근 사용량이 넘쳤어요'],
    // 새 한 줄의 배포가 답했는데 안 된 것(오래된 배포 · 접근 설정)은 확인한 것이에요(검토 반영).
    [{ result: 'down', door_state: 'access_setting', kept_old: true }, '출퇴근 접근 설정을 봐 주세요'],
    [{ result: 'down', door_state: 'old_deploy', kept_old: true }, '출퇴근 배포가 오래됐어요'],
    [{ result: 'not_active', kept_old: true }, '재고 서버가 아닌'],
  ]) {
    const page = await boot((method, path) => {
      if (path === '/setup/api/connect') return ok(answer);
      return ok(state({ setup_done: true }));
    });
    page.$('line-input').value = '붙여 넣은 한 줄';
    await page.click('connect-button');
    const text = page.$('connect-result').textContent;
    assert.ok(text.includes('예전 연결을 그대로 뒀어요'), text);
    assert.ok(text.includes(why), text);
    assert.ok(!text.includes('②로 가요'), text);
    assert.ok(page.$('connect-result').classes.has('bad'), `빨간 글: ${answer.result}`);
    assert.equal(page.$('line-input').value, '붙여 넣은 한 줄', '붙여 넣은 글은 그대로');
    // 3차 점검 A5-setup-2: 닿지 않아 해 보지 못했으면 '안 돼서'가 아니라 '확인하지 못했어요 · 잠시 뒤 다시'예요.
    // '새 한 줄로는 안 돼서'는 줄이 틀렸다고 분명할 때(bad_key · not_active)만 써요.
    // 4차 점검 B5-setup-3: 사용량 넘침은 하루쯤 지나야 풀려서(안내서 문제 해결 표와 같은 말) '잠시 뒤'라고 하지 않아요.
    if (answer.checked === false && answer.door_state === 'quota') {
      assert.ok(text.includes('새 한 줄을 확인하지 못했어요'), text);
      assert.ok(text.includes('하루'), text);
      assert.ok(!text.includes('잠시 뒤'), text);
      assert.ok(!text.includes('안 돼서'), text);
    } else if (answer.checked === false) {
      assert.ok(text.includes('새 한 줄을 확인하지 못했어요'), text);
      assert.ok(text.includes('잠시 뒤'), text);
      assert.ok(!text.includes('안 돼서'), text);
    } else {
      assert.ok(text.includes('새 한 줄로는 안 돼서'), text);
      assert.ok(!text.includes('잠시 뒤'), text);
    }
  }
});

test('restore_on_finished_server_asks_first', async () => {
  // 점검 OPS-1: 설치를 마친 서버에서 [되살리기 시작]은 먼저 물어요. [취소]면 아무것도 보내지 않아요.
  const route = (method, path) => {
    if (path === '/setup/api/restore/list') return ok(LIST);
    if (path === '/setup/api/restore/start') return ok({ started: true });
    if (path === '/setup/api/restore/progress') return ok({ ...IDLE, state: 'running', done: 0, total: 1 });
    return ok(state({ setup_done: true }));
  };
  const no = await boot(route, { confirm: false });
  await no.click('restore-list-button');
  await no.click('restore-start-button');
  assert.equal(no.confirms.length, 1);
  assert.ok(no.confirms[0].includes('12월 5일 5시 30분 백업으로 바꿔요'), no.confirms[0]);
  assert.ok(no.confirms[0].includes('바꿀까요?'), no.confirms[0]);
  assert.ok(no.confirms[0].includes('다시 로그인'), no.confirms[0]);
  assert.deepEqual(no.posts('/setup/api/restore/start'), []);
  // 다른 판 번호 줄을 고르면 그 줄의 전체 백업 때를 말해요(바뀐 줄이 없는 판).
  no.$('restore-epoch').value = 'e1';
  await no.click('restore-start-button');
  assert.ok(no.confirms[1].includes('12월 1일 4시 0분 백업으로 바꿔요'), no.confirms[1]);
  assert.deepEqual(no.posts('/setup/api/restore/start'), []);
  // [확인]이면 보내요.
  const yes = await boot(route, { confirm: true });
  await yes.click('restore-list-button');
  await yes.click('restore-start-button');
  assert.equal(yes.confirms.length, 1);
  assert.equal(yes.posts('/setup/api/restore/start').length, 1);
});

test('restore_point_goes_by_number', async () => {
  // 점검 OPSSAFE-1: 묻는 글의 '어느 때 백업'은 서버가 고르는 법(`pick_from_list`)과 같아요: 전체는 바뀜 번호(chg_max)가
  // 가장 큰 것, 바뀐 줄은 바탕이 앞선 전체여도 고른 전체보다 새것이면 더해요.
  const F1 = 'db-20261205-040000-e2', F2 = 'db-20261206-040000-e2';
  const DAY = 86_400_000, HOUR = 3_600_000;
  const asks = async (fulls, delta) => {
    const list = { current_epoch: 'e2', epochs: [{ epoch: 'e2', fulls, delta }], photos: [] };
    const page = await boot((method, path) => {
      if (path === '/setup/api/restore/list') return ok(list);
      return ok(state({ setup_done: true }));
    }, { confirm: false });
    await page.click('restore-list-button');
    await page.click('restore-start-button');
    assert.equal(page.confirms.length, 1);
    return page.confirms[0];
  };
  const full = (backup_id, created_at, chg_max) => ({ backup_id, created_at, chg_max });
  const delta = (base_backup_id, chg_max) => ({
    backup_id: 'delta-e2-A', base_backup_id, created_at: FULL_AT + DAY + 9 * HOUR, chg_max,
  });
  const both = [full(F2, FULL_AT + DAY, 20), full(F1, FULL_AT, 10)];
  const [with_delta, only_f2, only_f1] = ['12월 6일 13시 0분 백업', '12월 6일 4시 0분 백업', '12월 5일 4시 0분 백업'];
  for (const [fulls, d, want, why] of [
    [both, delta(F1, 25), with_delta, '바탕은 앞선 전체여도 더 새 바뀐 줄'],
    [both, delta(F1, 20), only_f2, '고른 전체보다 새것이 아님'],
    [both, delta(F1, null), only_f2, '번호를 모르는 바뀐 줄'],
    [both, delta('db-20261204-040000-e2', 25), with_delta, '바탕이 목록에 없음'],
    [both, delta(F2, 25), with_delta, '바탕이 고른 전체'],
    [both, null, only_f2, '바뀐 줄이 없음'],
    // 시계가 앞섰던 날의 이름(F2)이 맨 앞이어도 바뀜 번호가 큰 전체(F1)로 되살려요.
    [[full(F2, FULL_AT + DAY, 5), full(F1, FULL_AT, 10)], null, only_f1, '이름이 앞날인 전체'],
    [[full(F2, FULL_AT + DAY, 5), full(F1, FULL_AT, 10)], delta(F2, 12), with_delta, '바탕이 더 앞선 번호'],
    [[full(F2, FULL_AT + DAY), full(F1, FULL_AT, 10)], delta(F1, 25), only_f2, '번호가 없는 옛 전체는 예전 그대로'],
    [[full(F2, FULL_AT + DAY), full(F1, FULL_AT)], delta(F2), with_delta, '번호가 하나도 없는 옛 백업'],
  ]) {
    const text = await asks(fulls, d);
    assert.ok(text.includes(want), `${why}: ${text}`);
  }
  // 고르는 칸의 때도 되살릴 전체의 것이에요(맨 앞 이름의 때가 아니에요).
  const page = await boot((method, path) => {
    if (path === '/setup/api/restore/list') {
      const fulls = [full(F2, FULL_AT + DAY, 5), full(F1, FULL_AT, 10)];
      return ok({ current_epoch: 'e2', epochs: [{ epoch: 'e2', fulls, delta: null }], photos: [] });
    }
    return ok(state());
  });
  await page.click('restore-list-button');
  const option = page.$('restore-epoch').children[0].textContent;
  assert.ok(option.includes('12. 5.'), option);
});

test('restore_says_the_list_can_take_long', async () => {
  // 검토 GASREAL-2: 백업이 많이 쌓이면 목록을 받는 데 2분까지 걸려요. [백업에서 되살리기] · [되살리기 시작]을 누르면 답이
  // 올 때까지 말없이 있지 않고 바로 그렇다고 말해요.
  const WAIT = '백업 목록을 받는 중이에요. 2분까지 걸릴 수 있어요.';
  let answer = null;
  const late = (data) => new Promise((done) => { answer = () => done(ok(data)); });
  const route = (method, path) => {
    if (path === '/setup/api/restore/list') return late(LIST);
    if (path === '/setup/api/restore/start') return late({ started: true });
    return ok(state({ setup_done: true }));
  };
  const page = await boot(route);
  const result = page.$('restore-result');
  for (const [button, after] of [['restore-list-button', ''], ['restore-start-button', '받는 중이에요…']]) {
    await page.click(button);
    assert.equal(result.textContent, WAIT, button);
    assert.equal(result.hidden, false, button);
    assert.ok(!result.classes.has('bad'), button);
    assert.equal(page.$(button).disabled, true, `${button}: 기다리는 동안 또 누르지 못해요`);
    answer();
    await page.tick();
    assert.equal(page.$(button).disabled, false, button);
    assert.equal(result.textContent, after, button);
  }
  // 묻는 글에서 [취소]면 아무것도 기다리지 않아요.
  const no = await boot(route, { confirm: false });
  await no.click('restore-start-button');
  assert.equal(no.$('restore-result').textContent, '');
});

test('restore_on_new_pc_does_not_ask', async () => {
  // 점검 OPS-1: 설치를 마치지 않은 PC(남는 PC)는 안내서 그대로 묻지 않고 시작해요.
  const page = await boot((method, path) => {
    if (path === '/setup/api/restore/start') return ok({ started: true });
    if (path === '/setup/api/restore/progress') return ok({ ...IDLE, state: 'running', done: 0, total: 1 });
    return ok(state({ claim_button: 'new', door: { state: 'not_active' }, mode: 'not_active' }));
  }, { confirm: false });
  await page.click('restore-start-button');
  assert.deepEqual(page.confirms, []);
  assert.equal(page.posts('/setup/api/restore/start').length, 1);
});

test('restore_box_stays_after_new_start', async () => {
  // 설치 전 점검 OPSSAFE-3: 고장 난 PC를 바꾸면서 [새로 시작]을 먼저 눌러도 [끝내기] 전에는 되살리기 칸과 관리자
  // 비밀번호 칸이 남아 있어요(전에는 둘 다 사라져서 빈 서버로 끝내는 길만 남았어요).
  const page = await boot((method, path) => {
    if (path === '/setup/api/restore/list') return ok(LIST);
    return ok(state());
  });
  assert.equal(page.$('claim-box').hidden, true, '②는 이미 했어요');
  assert.equal(page.$('restore-box').hidden, false);
  assert.equal(page.$('pin-box').hidden, false);
  page.$('work-pin').value = '735190';
  await page.click('restore-list-button');
  assert.deepEqual(page.posts('/setup/api/restore/list').map((c) => c.body), [{ admin_pin: '735190' }]);
  assert.equal(page.$('restore-pick').hidden, false);
  // ①이 되기 전에는 둘 다 숨겨요. 한 줄을 안 넣은 새 서버도 연결 상태는 `ok`로 와서 `door_set`도 봐요.
  for (const over of [{ door_set: false }, { door: { state: 'bad_key' } }, { door: { state: 'unreachable' } }]) {
    const before = await boot(() => ok(state(over)));
    assert.equal(before.$('connect-box').hidden, false);
    assert.equal(before.$('restore-box').hidden, true, JSON.stringify(over));
    assert.equal(before.$('pin-box').hidden, true, JSON.stringify(over));
  }
});

test('restore_after_new_start_keeps_its_words_when_door_drops', async () => {
  // 되살리는 중이거나 막 끝났으면 출퇴근이 잠깐 끊겨도 칸이 사라지지 않아요(글이 그 안에 있어요).
  let phase = 'before';
  const page = await boot((method, path) => {
    if (path === '/setup/api/restore/progress') {
      return phase === 'before' ? ok({ ...IDLE, state: 'running', done: 1, total: 3 }) : ok(IDLE);
    }
    return ok(state({
      door: { state: 'unreachable' },
      restore: phase === 'before' ? { ...IDLE, state: 'running', done: 1, total: 3 } : IDLE,
      restored_at: phase === 'before' ? null : FULL_AT + 60_000,
    }));
  });
  assert.equal(page.$('restore-box').hidden, false);
  assert.equal(page.$('restore-result').textContent, '받는 중이에요(1/3)');
  phase = 'after';
  await page.tick();
  assert.equal(page.$('restore-box').hidden, false);
  assert.equal(page.$('restore-result').textContent, '되살렸어요. 다시 켰어요.');
});

test('restore_on_claimed_server_asks_first', async () => {
  // [끝내기] 전이라도 ②를 누른 PC는 이미 재고 서버라 그 사이에 넣은 자료가 있을 수 있어요. 바꾸기 전에 물어요.
  const page = await boot((method, path) => {
    if (path === '/setup/api/restore/list') return ok(LIST);
    return ok(state());
  }, { confirm: false });
  await page.click('restore-list-button');
  await page.click('restore-start-button');
  assert.equal(page.confirms.length, 1);
  assert.ok(page.confirms[0].includes('12월 5일 5시 30분 백업으로 바꿔요'), page.confirms[0]);
  assert.deepEqual(page.posts('/setup/api/restore/start'), []);
});

test('restore_list_shows_sizes', async () => {
  // 설치 전 점검 OPSSAFE-3: 빈 서버의 백업이 빈 것으로 보이게 때 옆에 크기를 써요. 크기를 모르면 쓰지 않아요.
  const full = (epoch, size) => ({
    epoch, fulls: [{ backup_id: `db-20261205-040000-${epoch}`, created_at: FULL_AT, total_size: size }], delta: null,
  });
  const page = await boot((method, path) => {
    if (path === '/setup/api/restore/list') {
      return ok({ current_epoch: 'e2', epochs: [full('e2', 21_504), full('e1', 7_654_321), full('e0', null)], photos: [] });
    }
    return ok(state());
  });
  await page.click('restore-list-button');
  const options = page.$('restore-epoch').children.map((o) => o.textContent);
  assert.ok(options[0].endsWith(' · 21KB (지금)'), options[0]);
  assert.ok(options[1].endsWith(' · 7.3MB'), options[1]);
  assert.ok(!options[2].includes('B'), options[2]);
  const lines = page.$('restore-fulls').children.map((o) => o.textContent);
  assert.ok(lines[0].endsWith(' · 21KB'), lines[0]);
  assert.ok(lines[1].endsWith(' · 7.3MB'), lines[1]);
  assert.ok(!lines[2].includes('B'), lines[2]);
});

test('restore_says_when_the_picked_backup_is_tiny', async () => {
  // [새로 시작]을 잘못 누르고 [끝내기]까지 한 PC는 빈 백업을 만들어 그것이 먼저 골라져 있어요. 그대로 되살리면 빈 채로 '되살렸어요'라고
  // 나와요. 훨씬 큰 백업이 따로 있으면 어느 것을 고를지 말해요.
  const full = (epoch, size) => ({
    epoch, fulls: [{ backup_id: `db-20261205-040000-${epoch}`, created_at: FULL_AT, total_size: size }], delta: null,
  });
  const listed = async (epochs, over = {}) => {
    const page = await boot((method, path) => {
      if (path === '/setup/api/restore/list') return ok({ current_epoch: 'e2', epochs, photos: [] });
      return ok(state(over));
    }, { confirm: false });
    await page.click('restore-list-button');
    return page;
  };
  const page = await listed([full('e2', 21_504), full('e1', 7_654_321), full('e0', null)], { setup_done: true });
  const tiny = page.$('restore-tiny');
  assert.equal(tiny.hidden, false);
  assert.ok(tiny.textContent.startsWith('고른 백업은 아주 작아요(21KB). 빈 서버의 백업일 수 있어요.'), tiny.textContent);
  const big = page.$('restore-epoch').children[1].textContent;
  assert.ok(big.startsWith('e1… ') && big.endsWith(' · 7.3MB') && tiny.textContent.endsWith(`이것을 골라요: ${big}.`), tiny.textContent);
  // 그래도 [되살리기 시작]을 누르면 묻는 창에서도 말해요.
  page.$('restore-epoch').value = 'e2';
  await page.click('restore-start-button');
  assert.ok(page.confirms[0].startsWith(tiny.textContent), page.confirms[0]);
  // 큰 것을 고르면 말이 없어지고 묻는 창에도 없어요.
  page.$('restore-epoch').value = 'e1';
  page.$('restore-epoch').handlers.change();
  assert.equal(tiny.hidden, true);
  await page.click('restore-start-button');
  assert.ok(!page.confirms[1].includes('아주 작아요'), page.confirms[1]);
  // 크기가 비슷하거나 모르거나 하나뿐이면 말하지 않아요.
  for (const epochs of [[full('e2', 3_000_000), full('e1', 7_654_321)], [full('e2', null), full('e1', 7_654_321)], [full('e2', 21_504)], [full('e2', 21_504), full('e1', null)]]) {
    assert.equal((await listed(epochs)).$('restore-tiny').textContent, '');
  }
});

test('claim_message_is_outside_the_box_that_hides', async () => {
  // [새로 시작]이 되면 ② 칸은 숨어요. 안내서 5절 ②가 나온다고 한 "이 PC가 재고 서버가 됐어요."는 그 칸 밖에 있어야
  // 보여요(되살리기 칸은 이제 남아 있어서, 글이 없으면 안 된 줄 알아요. 설치 전 점검 OPSSAFE-3).
  const html = fs.readFileSync(new URL('../../src/setup/page.html', import.meta.url), 'utf8');
  const start = html.indexOf('<section id="claim-box"');
  assert.ok(start > 0);
  const box = html.slice(start, html.indexOf('</section>', start));
  assert.ok(box.includes('id="claim-button"'), box);
  assert.ok(!box.includes('id="claim-result"'), box);
  assert.equal(html.split('id="claim-result"').length, 2, '한 곳에만 있어요');
  // 되살리거나 해서 ②의 단추가 다시 나오면 예전 '됐어요'는 지워요. 안 된 까닭은 다시 그려도 남아요.
  let button = 'new';
  let refuse = true;
  const page = await boot((method, path) => {
    if (path === '/setup/api/claim') {
      if (refuse) return { status: 403, data: { error: { message: '비밀번호가 달라요' } } };
      button = null;
      return ok({});
    }
    if (path === '/setup/api/public-url') return ok({});
    return ok(state({ claim_button: button }));
  });
  await page.click('claim-button');
  await page.click('public-button');
  assert.equal(page.$('claim-result').textContent, '비밀번호가 달라요');
  refuse = false;
  await page.click('claim-button');
  assert.equal(page.$('claim-box').hidden, true);
  assert.equal(page.$('claim-result').textContent, '이 PC가 재고 서버가 됐어요.');
  assert.equal(page.$('claim-result').hidden, false);
  await page.click('public-button');
  assert.equal(page.$('claim-result').hidden, false, '다른 단추를 눌러도 남아요');
  button = 'this_pc';
  await page.click('public-button');
  assert.equal(page.$('claim-box').hidden, false);
  assert.equal(page.$('claim-result').textContent, '');
  assert.equal(page.$('claim-result').hidden, true);
});

test('claim_with_late_hello_says_press_again', async () => {
  // 검토 OPSSAFE-3: 출퇴근에는 이 PC로 적혔는데 바로 뒤의 연결 확인이 늦으면 서버는 `mode: 'not_active'`로 답하고 ②의
  // 단추가 그대로 남아요. 비밀번호 칸만 비고 글이 없으면 눌러도 아무 일이 없는 것 같아서, 한 번 더 누르라고 말해요.
  for (const kind of ['new', 'this_pc']) {
    let button = kind;
    let late = true;
    let locked = false;
    const open = () => boot((method, path) => {
      if (path === '/setup/api/claim') {
        if (!late) button = null;
        return ok({ claimed: true, mode: late ? 'not_active' : 'normal' });
      }
      if (path === '/setup/api/public-url') return ok({});
      if (locked) return ok({ setup_done: true, need_login: true, server_version: '0.0.0' });
      return ok(state(button
        ? { claim_button: button, door: { state: 'unreachable' }, mode: 'not_active' }
        : {}));
    });
    const said = (page, bad, words) => {
      const el = page.$('claim-result');
      assert.equal(el.hidden, false, `${kind}: 글이 보여요`);
      assert.equal(el.classes.has('bad'), bad, el.textContent);
      for (const word of words) assert.ok(el.textContent.includes(word), `${kind} ${word}: ${el.textContent}`);
      return el.textContent;
    };
    const page = await open();
    page.$('work-pin').value = '735190';
    await page.click('claim-button');
    const text = said(page, true, ['아직', '관리자 비밀번호를 다시 넣고', '②의 단추를 한 번 더 눌러요']);
    assert.ok(!text.includes('재고 서버가 됐어요'), text);
    assert.equal(page.$('work-pin').value, '');
    assert.equal(page.$('claim-box').hidden, false, '다시 누를 단추가 있어요');
    assert.equal(page.$('pin-box').hidden, false, '비밀번호를 다시 넣을 칸도 있어요');
    // 다른 단추를 눌러 다시 그려도 남아요. 로그인을 기다리는 화면은 단추를 몰라서 '됐어요'라고 하지 않아요.
    await page.click('public-button');
    assert.equal(said(page, true, []), text);
    locked = true;
    await page.click('public-button');
    assert.equal(said(page, true, []), text);
    locked = false;
    // 기다리는 동안 서버가 스스로 마치면 단추가 없어져요. '한 번 더 눌러요'가 남지 않고 '됐어요'로 바뀌어요.
    button = null;
    await page.click('public-button');
    assert.equal(page.$('claim-box').hidden, true);
    assert.equal(said(page, false, []), '이 PC가 재고 서버가 됐어요.');
    // 말한 대로 한 번 더 눌러도 돼요.
    button = kind;
    const again = await open();
    await again.click('claim-button');
    said(again, true, ['한 번 더 눌러요']);
    late = false;
    await again.click('claim-button');
    assert.equal(again.$('claim-box').hidden, true);
    assert.equal(said(again, false, []), '이 PC가 재고 서버가 됐어요.');
  }
});

test('restore_on_spare_pc_ends_with_next_step', async () => {
  // 점검 OPS-3: 남는 PC에서 되살린 뒤 화면이 '다시 켜는 중이에요'에 멈추지 않고, ②가 새 상태로 다시 그려져요.
  let phase = 'before';
  let progress = { ...IDLE, state: 'running', done: 1, total: 3 };
  const page = await boot((method, path) => {
    if (phase === 'down') throw new Error('다시 켜는 중');
    if (path === '/setup/api/restore/start') return ok({ started: true });
    if (path === '/setup/api/restore/progress') return ok(progress);
    const after = phase === 'after';
    return ok(state({
      claim_button: after ? 'this_pc' : 'new', door: { state: 'not_active' }, mode: 'not_active',
      restored_at: after ? FULL_AT + 60_000 : null,
    }));
  });
  assert.equal(page.$('claim-button').textContent, '새로 시작');
  await page.click('restore-start-button');
  await page.tick();
  assert.equal(page.$('restore-result').textContent, '받는 중이에요(1/3)');
  progress = { ...IDLE, state: 'staged', done: 3, total: 3 };
  await page.tick();
  assert.equal(page.$('restore-result').textContent, '다시 켜는 중이에요');
  phase = 'down';
  await page.tick();
  await page.tick();
  assert.equal(page.$('restore-result').textContent, '다시 켜는 중이에요');
  assert.equal(page.cleared, 0);
  phase = 'after';
  progress = IDLE;
  await page.tick();
  const text = page.$('restore-result').textContent;
  assert.ok(text.includes('되살렸어요. 다시 켰어요.'), text);
  assert.ok(text.includes('②의 [이 PC를 재고 서버로]를 눌러요'), text);
  assert.equal(page.$('claim-button').textContent, '이 PC를 재고 서버로');
  assert.equal(page.cleared, 1, '타이머는 한 번만 꺼요');
  const seen = page.calls.length;
  await page.tick();
  assert.equal(page.calls.length, seen, '끝난 뒤에는 더 묻지 않아요');
});

test('idle_progress_without_restore_stays_quiet', async () => {
  // 되살리기를 본 적이 없는 화면은 `idle` 답에 '되살렸어요'를 띄우지 않아요.
  const page = await boot(() => ok(state({ claim_button: 'new', mode: 'not_active' })));
  assert.equal(page.$('restore-result').textContent, '');
  await page.tick();
  assert.equal(page.$('restore-result').textContent, '');
});

test('restore_swap_failure_is_not_called_success', async () => {
  // 점검 OPS-3: 바꿔 넣은 자료가 열리지 않아 예전 자료로 켰으면 '되살렸어요'라고 하지 않아요.
  let phase = 'before';
  const page = await boot((method, path) => {
    if (path === '/setup/api/restore/start') return ok({ started: true });
    if (path === '/setup/api/restore/progress') {
      return phase === 'before' ? ok({ ...IDLE, state: 'staged', done: 1, total: 1 }) : ok(IDLE);
    }
    return ok(state({ claim_button: 'new', mode: 'not_active', restore_failed: phase === 'after' }));
  });
  await page.click('restore-start-button');
  await page.tick();
  phase = 'after';
  await page.tick();
  const text = page.$('restore-result').textContent;
  assert.ok(text.includes('되살린 자료가 열리지 않아 예전 자료로 켰어요'), text);
  assert.ok(text.includes('개발자에게'), text);
  assert.ok(!text.includes('되살렸어요.'), text);
  assert.ok(page.$('restore-result').classes.has('bad'));
  // 설치를 마친 서버는 다시 로그인한 뒤 상태에서 알아요.
  const again = await boot(() => ok(state({ setup_done: true, restore_failed: true })));
  assert.ok(again.$('restore-result').textContent.includes('예전 자료로 켰어요'));
});

test('restore_swap_failure_is_said_once_per_page', async () => {
  // 점검 MFLOWOPS-8: 서버가 다시 켜질 때까지 상태에 남는 restore_failed를 화면을 다시 그릴 때마다 다시 쓰면, 그 뒤에 쓴
  // 되살리기 글(예: '드라이브에 백업이 없어요.')을 덮어요. 한 화면에서 한 번만 말해요.
  const page = await boot((method, path) => {
    if (path === '/setup/api/login') return ok({});
    if (path === '/setup/api/status') return ok({});
    if (path === '/setup/api/restore/list') return ok({ current_epoch: null, epochs: [], photos: [] });
    return ok(state({ setup_done: true, restore_failed: true }));
  });
  assert.ok(page.$('restore-result').textContent.includes('예전 자료로 켰어요'));
  await page.click('restore-list-button');
  assert.equal(page.$('restore-result').textContent, '드라이브에 백업이 없어요.');
  await page.$('login-form').handlers.submit({ preventDefault() {} });
  await page.tick();
  assert.equal(page.$('restore-result').textContent, '드라이브에 백업이 없어요.');
});

test('restart_without_restore_is_not_called_success', async () => {
  // 검토 OPS-3: 받는 도중에 서버가 다른 까닭으로 다시 켜지면(맞춰 둔 것이 없어 아무것도 안 바뀌어요) 진행 답이
  // `idle`이어도 '되살렸어요'라고 하지 않아요. 빈 서버를 [새로 시작]으로 이끌지 않아요.
  for (const down of [true, false]) {
    for (const was of [null, FULL_AT - 86_400_000]) {
      let phase = 'before';
      const page = await boot((method, path) => {
        if (phase === 'down') throw new Error('다시 켜는 중');
        if (path === '/setup/api/restore/start') return ok({ started: true });
        if (path === '/setup/api/restore/progress') {
          return phase === 'before' ? ok({ ...IDLE, state: 'running', done: 1, total: 3 }) : ok(IDLE);
        }
        // 다시 켜진 뒤에도 '되살린 때'가 그대로예요(되살아나지 않았어요).
        return ok(state({ claim_button: 'new', door: { state: 'not_active' }, mode: 'not_active', restored_at: was }));
      });
      await page.click('restore-start-button');
      await page.tick();
      assert.equal(page.$('restore-result').textContent, '받는 중이에요(1/3)');
      if (down) {
        phase = 'down';
        await page.tick();
      }
      phase = 'after';
      await page.tick();
      const text = page.$('restore-result').textContent;
      const where = `끊김 ${down}, 전 ${was}: ${text}`;
      assert.ok(!text.includes('되살렸어요'), where);
      assert.ok(!text.includes('[새로 시작]'), where);
      assert.ok(text.includes('되살리지 못했어요'), where);
      assert.ok(text.includes('서버가 도중에 다시 켜져서'), where);
      assert.ok(text.includes('[되살리기 시작]을 다시 눌러요'), where);
      assert.ok(page.$('restore-result').classes.has('bad'), where);
      assert.equal(page.cleared, 1, '타이머는 꺼요');
    }
  }
});

test('restore_after_an_older_restore_is_success_only_when_stamp_moves', async () => {
  // 검토 OPS-3: 전에 되살린 적이 있는 서버도 '되살린 때'가 달라져야 성공이에요.
  let phase = 'before';
  const page = await boot((method, path) => {
    if (path === '/setup/api/restore/start') return ok({ started: true });
    if (path === '/setup/api/restore/progress') {
      return phase === 'before' ? ok({ ...IDLE, state: 'staged', done: 3, total: 3 }) : ok(IDLE);
    }
    return ok(state({
      claim_button: 'this_pc', mode: 'not_active', restored_at: phase === 'after' ? FULL_AT + 60_000 : FULL_AT,
    }));
  });
  await page.click('restore-start-button');
  await page.tick();
  phase = 'after';
  await page.tick();
  const text = page.$('restore-result').textContent;
  assert.ok(text.includes('되살렸어요. 다시 켰어요.'), text);
  assert.ok(text.includes('②의 [이 PC를 재고 서버로]를 눌러요'), text);
  assert.ok(!page.$('restore-result').classes.has('bad'));
});

test('restore_on_finished_server_says_result_after_login', async () => {
  // 검토 OPS-3: 설치를 마친 서버는 다시 켜지면 로그인부터 해야 상태가 보여요. 그 전에는 '되살렸어요'라고 하지 않고,
  // 로그인한 뒤 '되살린 때'가 달라졌는지 보고 말해요.
  for (const applied of [true, false]) {
    let phase = 'before';
    const page = await boot((method, path) => {
      if (path === '/setup/api/restore/start') return ok({ started: true });
      if (path === '/setup/api/login') {
        phase = 'in';
        return ok({});
      }
      if (path === '/setup/api/restore/progress') {
        if (phase === 'before') return ok({ ...IDLE, state: 'running', done: 2, total: 3 });
        return phase === 'in' ? ok(IDLE) : { status: 401, data: { error: { code: 'unauthorized', message: '로그인해 주세요' } } };
      }
      if (path === '/setup/api/status') return ok({});
      if (phase === 'locked') return ok({ setup_done: true, need_login: true, server_version: '0.0.0' });
      return ok(state({ setup_done: true, restored_at: phase === 'in' && applied ? FULL_AT + 60_000 : null }));
    });
    await page.click('restore-start-button');
    await page.tick();
    phase = 'locked';
    await page.tick();
    const waiting = page.$('restore-result').textContent;
    assert.ok(!waiting.includes('되살렸어요'), waiting);
    assert.ok(waiting.includes('서버가 다시 켜졌어요'), waiting);
    assert.ok(waiting.includes('로그인'), waiting);
    assert.equal(page.$('login-box').hidden, false);
    assert.equal(page.cleared, 1, '타이머는 꺼요');
    await page.$('login-form').handlers.submit({ preventDefault() {} });
    await page.tick();
    const text = page.$('restore-result').textContent;
    if (applied) {
      assert.equal(text, '되살렸어요. 다시 켰어요.');
      assert.ok(!page.$('restore-result').classes.has('bad'));
    } else {
      assert.ok(text.includes('되살리지 못했어요'), text);
      assert.ok(!text.includes('되살렸어요'), text);
      assert.ok(page.$('restore-result').classes.has('bad'));
    }
  }
});

test('ci_runs_the_screen_tests', () => {
  // 검토(CI): 설치 화면 · [서버 상태] 화면의 동작을 붙잡는 시험은 이 두 파일뿐이에요. CI의 node 시험 목록에 있어야
  // 올린 뒤에도 돌아요(목록을 pc/test/*.test.mjs 로 바꿨다면 그것도 돼요).
  const yml = fs.readFileSync(new URL('../../../../.github/workflows/inventory-server.yml', import.meta.url), 'utf8');
  const runs = yml.split('\n').filter((l) => l.includes('node --test'));
  for (const name of ['pc/test/setup-screen.test.mjs', 'pc/test/view-status.test.mjs']) {
    assert.ok(runs.some((l) => l.includes(name) || l.includes('pc/test/*.test.mjs')), `${name}이 CI 목록에 없어요`);
  }
});

test('restore_failure_says_what_to_do', async () => {
  // 점검 OPS-6: 되살리기 실패는 코드만이 아니라 다음에 할 일을 말해요(코드는 괄호 안에 남겨요).
  const failed = async (error) => {
    const page = await boot(() => ok(state({
      claim_button: 'new', mode: 'not_active', restore: { ...IDLE, state: 'failed', error },
    })));
    assert.ok(page.$('restore-result').classes.has('bad'));
    return page.$('restore-result').textContent;
  };
  const newer = await failed('schema_newer');
  assert.ok(newer.includes('가장 새 zip'), newer);
  assert.ok(newer.includes('메뉴 1'), newer);
  assert.ok(newer.includes('(schema_newer)'), newer);
  const door = await failed('door:unreachable');
  assert.ok(door.includes('출퇴근에 닿지 않았어요'), door);
  assert.ok(door.includes('[되살리기 시작]을 다시 눌러요'), door);
  assert.ok(door.includes('(door:unreachable)'), door);
  for (const code of ['bad_hash', 'bad_gzip', 'parts_missing', 'bad_manifest']) {
    const text = await failed(code);
    assert.ok(text.includes('받은 백업이 온전하지 않아요'), text);
    assert.ok(text.includes(`(${code})`), text);
  }
  assert.equal(await failed('io'), '되살리지 못했어요(io).');
  assert.equal(await failed(null), '되살리지 못했어요(알 수 없음).');
});

test('skipped_photo_bundles_are_reported', async () => {
  // 점검 OPS-9: 못 받은 사진 묶음이 있으면 되살린 뒤에도 그 수를 말해요.
  let phase = 'before';
  const page = await boot((method, path) => {
    if (phase === 'down') throw new Error('다시 켜는 중');
    if (path === '/setup/api/restore/start') return ok({ started: true });
    if (path === '/setup/api/restore/progress') {
      return phase === 'before'
        ? ok({ ...IDLE, state: 'running', done: 5, total: 9, photos_skipped: 2 }) : ok(IDLE);
    }
    const after = phase === 'after';
    return ok(state({
      claim_button: after ? 'this_pc' : 'new', mode: 'not_active', restored_at: after ? FULL_AT + 60_000 : null,
    }));
  });
  await page.click('restore-start-button');
  await page.tick();
  assert.ok(page.$('restore-result').textContent.includes('받는 중이에요(5/9)'));
  assert.ok(page.$('restore-result').textContent.includes('사진 묶음 2개는 못 받았어요'));
  phase = 'down';
  await page.tick();
  phase = 'after';
  await page.tick();
  const text = page.$('restore-result').textContent;
  assert.ok(text.includes('되살렸어요. 다시 켰어요.'), text);
  assert.ok(text.includes('사진 묶음 2개는 못 받았어요. 폰에 남아 있는 사진은 다시 올라와요'), text);
});

test('update_now_asks_and_says_when', async () => {
  // 점검 OPS-10: 설치 화면의 [지금 업데이트]도 PC 화면처럼 먼저 묻고, 바로 바뀌지 않는다고 말해요.
  let answer = ok({ started: true });
  const route = (method, path) => {
    if (path === '/setup/api/status') return ok({ can_update_now: true });
    if (path === '/setup/api/update-now') return answer;
    return ok(state({ setup_done: true }));
  };
  const no = await boot(route, { confirm: false });
  await no.click('update-button');
  assert.deepEqual(no.confirms, ['지금 업데이트할까요? 서버가 잠깐 멈춰요']);
  assert.deepEqual(no.posts('/setup/api/update-now'), []);
  assert.equal(no.$('ops-result').textContent, '');
  const yes = await boot(route);
  await yes.click('update-button');
  assert.equal(yes.confirms.length, 1);
  assert.equal(yes.posts('/setup/api/update-now').length, 1);
  assert.equal(yes.$('ops-result').textContent, '1분 동안 입력이 없으면 바꿔요. 10분 안에 안 바뀌면 다시 눌러요');
  assert.ok(!yes.$('ops-result').classes.has('bad'));
  // 할 수 없으면(409) 그 까닭을 빨갛게 말해요.
  answer = { status: 409, data: { error: { code: 'bad_state', message: '지금은 할 수 없어요' } } };
  await yes.click('update-button');
  assert.equal(yes.$('ops-result').textContent, '지금은 할 수 없어요');
  assert.ok(yes.$('ops-result').classes.has('bad'));
});

test('move_refusal_says_why', async () => {
  // BRIDGE-1: 접수 열쇠를 못 맡겨 서버가 옮기기를 시작하지 않으면 그 까닭을 빨갛게 말하고, 바로 다시 누를 수 있어요.
  const why = '접수 열쇠를 출퇴근에 맡기지 못해서 옮기기를 시작하지 않았어요. 인터넷과 출퇴근 연결을 확인하고 [PC 옮기기]를 다시 눌러 주세요';
  const page = await boot((method, path) => {
    if (path === '/setup/api/status') return ok({});
    if (path === '/setup/api/move') return { status: 503, data: { error: { code: 'attendance_down', message: why } } };
    return ok(state({ setup_done: true }));
  });
  await page.click('move-button');
  assert.deepEqual(page.posts('/setup/api/move').map((c) => c.body), [{ on: true }]);
  assert.equal(page.$('ops-result').textContent, why);
  assert.ok(page.$('ops-result').classes.has('bad'));
  assert.equal(page.$('move-button').hidden, false);
  assert.equal(page.$('move-button').disabled, false);
  assert.equal(page.$('move-cancel-button').hidden, true);
});

test('move_says_it_is_getting_ready', async () => {
  // BRIDGE-1: 서버가 접수 열쇠를 먼저 맡기느라 답이 30초까지 늦을 수 있어요. 그동안 멈춘 화면처럼 보이지 않게 말해요.
  let waiting;
  let since = null;
  const page = await boot((method, path) => {
    if (path === '/setup/api/status') return ok({});
    if (path === '/setup/api/move') {
      waiting = { text: page.$('ops-result').textContent, locked: page.$('move-button').disabled };
      since = 1;
      return ok({ moving: true, backup: 'running' });
    }
    return ok(state({ setup_done: true, moving_since: since }));
  });
  await page.click('move-button');
  assert.deepEqual(waiting, { text: '옮길 준비를 하는 중이에요…', locked: true });
  assert.equal(page.$('ops-result').textContent, '');
  assert.equal(page.$('move-text').textContent, '마지막 백업을 만드는 중이에요');
});

/** [끝내기]를 누를 수 있는 화면. `full()`이 그때그때의 마지막 전체 백업을 돌려줘요. */
async function finishPage(full, backup = 'running') {
  let done = false;
  const page = await boot((method, path) => {
    if (path === '/setup/api/finish') {
      done = true;
      return ok({ done: true, backup });
    }
    if (path === '/setup/api/status') return ok({ mode: 'normal' });
    return ok(state({ setup_done: done, public_url: 'https://inv.example.com', last_full: full() }));
  });
  return page;
}

test('finish_follows_first_backup', async () => {
  // 점검 OPS-11: [끝내기] 뒤에는 첫 백업이 끝날 때까지 5초마다 저절로 다시 물어요(F5를 안 눌러도 돼요).
  let full = null;
  const page = await finishPage(() => full);
  assert.deepEqual(page.live, []);
  full = { at: FULL_AT, ok: null };
  await page.click('finish-button');
  assert.equal(page.$('finish-result').textContent, '설치를 마쳤어요. 첫 백업을 하는 중이에요.');
  assert.ok(page.$('full-text').textContent.endsWith('하는 중'), page.$('full-text').textContent);
  assert.deepEqual(page.live, [5000]);
  await page.tick();
  assert.ok(page.$('full-text').textContent.endsWith('하는 중'));
  assert.equal(page.cleared, 0);
  full = { at: FULL_AT + 60_000, ok: true };
  await page.tick();
  assert.ok(page.$('full-text').textContent.endsWith('성공'), page.$('full-text').textContent);
  assert.equal(page.cleared, 1);
  assert.deepEqual(page.live, []);
  assert.equal(page.$('finish-result').textContent, '', "결과가 나오면 '하는 중이에요'는 지워요");
  assert.equal(page.$('finish-result').hidden, true);
  const seen = page.calls.length;
  await page.tick();
  assert.equal(page.calls.length, seen, '끝난 뒤에는 더 묻지 않아요');
});

test('finish_stops_on_failure_and_after_ten_minutes', async () => {
  // 실패도 끝이에요.
  let full = { at: FULL_AT, ok: null };
  const failed = await finishPage(() => full);
  await failed.click('finish-button');
  full = { at: FULL_AT + 60_000, ok: false };
  await failed.tick();
  assert.ok(failed.$('full-text').textContent.endsWith('실패'), failed.$('full-text').textContent);
  assert.deepEqual(failed.live, []);
  // 바쁜 때라 첫 백업이 뒤로 밀리면 10분(5초 × 120번)만 묻고 그만둬요.
  const later = await finishPage(() => null, 'later');
  await later.click('finish-button');
  assert.equal(later.$('finish-result').textContent, '설치를 마쳤어요. 바쁜 때라 첫 백업은 조금 뒤에 해요.');
  assert.deepEqual(later.live, [5000]);
  for (let i = 0; i < 119; i += 1) await later.tick();
  assert.deepEqual(later.live, [5000]);
  await later.tick();
  assert.deepEqual(later.live, []);
  assert.equal(later.cleared, 1);
  assert.equal(later.$('finish-result').textContent, '설치를 마쳤어요. 바쁜 때라 첫 백업은 조금 뒤에 해요.',
    '아직 백업을 못 했으면 까닭은 그대로 보여요');
});

test('finish_message_is_outside_the_box_that_hides', () => {
  // 점검 OPS-11: [끝내기]가 끝나면 ⑤ 칸은 숨어요. 끝낸 글('… 첫 백업을 하는 중이에요')은 그 칸 밖에 있어야 계속 보여요.
  const html = fs.readFileSync(new URL('../../src/setup/page.html', import.meta.url), 'utf8');
  const start = html.indexOf('<section id="finish-box"');
  assert.ok(start > 0);
  const box = html.slice(start, html.indexOf('</section>', start));
  assert.ok(box.includes('id="finish-button"'), box);
  assert.ok(!box.includes('id="finish-result"'), box);
  assert.equal(html.split('id="finish-result"').length, 2, '한 곳에만 있어요');
});

test('finish_does_not_stop_on_an_older_backup', async () => {
  // [끝내기] 전에 이미 끝난 백업이 있으면 그 '성공'에 멈추지 않고 새 백업의 결과를 기다려요.
  let full = { at: FULL_AT, ok: true };
  const page = await finishPage(() => full);
  await page.click('finish-button');
  assert.deepEqual(page.live, [5000]);
  await page.tick();
  assert.deepEqual(page.live, [5000], '예전 결과에는 안 멈춰요');
  full = { at: FULL_AT + 3_600_000, ok: null };
  await page.tick();
  assert.ok(page.$('full-text').textContent.endsWith('하는 중'));
  full = { at: FULL_AT + 3_660_000, ok: true };
  await page.tick();
  assert.ok(page.$('full-text').textContent.endsWith('성공'));
  assert.deepEqual(page.live, []);
});

/** 지어낸 서버 상태(`GET /setup/api/status`). */
const STATUS = {
  v: 1, mode: 'normal', sent_at: FULL_AT + 3_600_000, server_version: '0.0.0', schema_version: 1,
  started_at: FULL_AT - 3_600_000,
  restarts: [{ stopped_at: FULL_AT - 7_200_000, started_at: FULL_AT - 3_600_000 }],
  errors: [{ at: FULL_AT, code: 'door_down', n: 2 }],
  backup: {
    full_at: FULL_AT, full_ok: true, delta_at: FULL_AT + 600_000, delta_ok: false,
    photos_at: null, photos_ok: null,
  },
  update: { last_check_at: FULL_AT, last_result: 'staged', staged_version: '0.0.1' },
  disk_free_mb: 51200, db_size_mb: 12, photos_size_mb: 340, clock_offset_ms: -1200,
  windows: {
    build: 26100, active_hours_start: 9, active_hours_end: 22, reboot_pending: false,
    smart_app_control: 'off',
  },
  cloudflared: { version: '2026.1.0', service: 'running' },
  drive: { used_mb: 2048, free_mb: 10240 },
  door: { state: 'ok', last_ok_at: FULL_AT, code_ver: 12, needs_redeploy: false },
  can_update_now: true,
  restored: null,
};

/** 설치 화면 [서버 상태] 표를 {이름: 글}로 읽어요. */
async function statusTable(status) {
  const page = await boot((method, path) => (
    path === '/setup/api/status' ? ok(status) : ok(state({ setup_done: true }))));
  const rows = {};
  for (const tr of page.$('status-rows').children) rows[tr.children[0].textContent] = tr.children[1].textContent;
  return rows;
}

test('status_table_uses_words', async () => {
  // 점검 OPS-11: 설치 화면의 [서버 상태] 표는 날것(JSON) 대신 PC 화면과 같은 말로 보여요.
  const rows = await statusTable(STATUS);
  for (const [name, text] of Object.entries(rows)) {
    assert.ok(!/[{}"\[\]]/.test(text), `${name}: ${text}`);
    assert.ok(!text.includes('null') && !text.includes('undefined'), `${name}: ${text}`);
  }
  assert.equal(rows['모드'], '정상');
  assert.equal(rows['서버 판'], '0.0.0');
  assert.ok(rows['백업'].startsWith('전체 2026. 12. 5. 04:00 성공'), rows['백업']);
  assert.ok(rows['백업'].includes('바뀐 것 2026. 12. 5. 04:10 실패'), rows['백업']);
  assert.ok(rows['백업'].includes('사진 아직 없음'), rows['백업']);
  assert.equal(rows['업데이트'], '2026. 12. 5. 04:00 · 새 판 받아 둠(다시 켤 때 바뀌어요) · 받아 둔 판 0.0.1');
  assert.ok(rows['윈도우'].includes('스마트 앱 컨트롤 꺼짐'), rows['윈도우']);
  assert.ok(rows['윈도우'].includes('다시 시작 기다림 아니요'), rows['윈도우']);
  assert.equal(rows['연결 프로그램'], '돌아가요 · 2026.1.0');
  assert.equal(rows['드라이브'], '10240MB 남음 · 2048MB 씀');
  assert.equal(rows['출퇴근'], '연결됐어요');
  assert.equal(rows['지금 업데이트'], '할 수 있어요');
  assert.equal(rows['되살림'], '아니요');
  assert.equal(rows['다시 켜짐'], '1번(마지막 2026. 12. 5. 03:00)');
  assert.equal(rows['오류'], 'door_down 2번(2026. 12. 5. 04:00)');
  assert.equal(rows['디스크 남음(MB)'], '51200');
  assert.equal(rows['시계 차이(ms)'], '-1200');
});

test('status_table_says_unknown_in_words', async () => {
  // 아직 모르는 값(서버가 막 켜졌을 때)도 null이 아니라 말로 보여요. 모르는 코드는 코드 그대로 보여요.
  const rows = await statusTable({
    ...STATUS,
    mode: 'clock_wrong',
    restarts: [], errors: [],
    backup: { full_at: null, full_ok: null, delta_at: null, delta_ok: null, photos_at: null, photos_ok: null },
    update: { last_check_at: null, last_result: 'none', staged_version: null },
    disk_free_mb: null, clock_offset_ms: null,
    windows: {
      build: null, active_hours_start: null, active_hours_end: null, reboot_pending: null,
      smart_app_control: 'unknown',
    },
    cloudflared: { version: null, service: null },
    drive: { used_mb: null, free_mb: null },
    door: { state: 'new_state', last_ok_at: null, code_ver: null, needs_redeploy: false },
    can_update_now: false,
    restored: { backup_at: FULL_AT, at: FULL_AT + 3_600_000 },
  });
  for (const [name, text] of Object.entries(rows)) {
    assert.ok(!/[{}"\[\]]/.test(text), `${name}: ${text}`);
    assert.ok(!text.includes('null') && !text.includes('undefined'), `${name}: ${text}`);
    assert.notEqual(text, '', name);
  }
  assert.equal(rows['모드'], '시계가 틀림');
  assert.equal(rows['백업'], '전체 아직 없음 · 바뀐 것 아직 없음 · 사진 아직 없음');
  assert.equal(rows['업데이트'], '아직 몰라요');
  assert.equal(rows['윈도우'], '스마트 앱 컨트롤 아직 몰라요');
  assert.equal(rows['연결 프로그램'], '아직 몰라요');
  assert.equal(rows['드라이브'], '아직 몰라요');
  assert.equal(rows['출퇴근'], 'new_state');
  assert.equal(rows['지금 업데이트'], '지금은 못 해요');
  assert.equal(rows['되살림'], '2026. 12. 5. 05:00에 되살림(2026. 12. 5. 04:00 백업)');
  assert.equal(rows['다시 켜짐'], '없어요');
  assert.equal(rows['오류'], '없어요');
  assert.equal(rows['디스크 남음(MB)'], '아직 몰라요');
  assert.equal(rows['시계 차이(ms)'], '아직 몰라요');
});
