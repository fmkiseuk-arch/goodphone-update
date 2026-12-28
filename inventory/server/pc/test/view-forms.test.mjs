// [자료] ⑮ 서식지의 순수 도움 함수(머리 글 · 옮긴 양 글 · 한 걸음 · 고칠 것 줄 · 위치표 파일 읽기)와 api 날 글 보내기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { statusHead, shiftText, nudge, fixLine, kitFromText, noticeFromText, FV_MSG } from '../view-forms.js';
import { api } from '../api.js';

const KIT_TEXT = fs.readFileSync(new URL('./forms-kit.json', import.meta.url), 'utf8');

test('status_head_text', () => {
  assert.equal(statusHead({ kit: null, bg: { all: 0, have: 0, failed: 0, fetching: false }, checks: { ok: 0, fix: 0, todo: 0 } }),
    '위치표가 아직 없어요');
  assert.equal(statusHead(null), '위치표가 아직 없어요');
  const st = { kit: { v: 't-1', docs: 4, pages: 5 }, bg: { all: 4, have: 4, failed: 0, fetching: false }, checks: { ok: 1, fix: 1, todo: 3 } };
  assert.equal(statusHead(st), '위치표 t-1 · 서식 4 · 장 5 · 확인 1/5장 · 바탕 그림 4/4장 받아 둠');
  assert.equal(statusHead({ ...st, bg: { all: 4, have: 2, failed: 1, fetching: true } }),
    '위치표 t-1 · 서식 4 · 장 5 · 확인 1/5장 · 바탕 그림 2/4장 받아 둠 · 못 받음 1장 · 받는 중');
});

test('shift_text_words', () => {
  assert.equal(shiftText(0, 0), '옮기지 않음');
  assert.equal(shiftText(3, 2), '오른쪽 3 · 아래 2');
  assert.equal(shiftText(-4, 0), '왼쪽 4');
  assert.equal(shiftText(0, -5), '위 5');
  assert.equal(shiftText(undefined, null), '옮기지 않음');
});

test('nudge_steps_and_clamps', () => {
  assert.deepEqual(nudge({ dx: 0, dy: 0 }, 'right', false), { dx: 1, dy: 0 });
  assert.deepEqual(nudge({ dx: 0, dy: 0 }, 'down', true), { dx: 0, dy: 5 });
  assert.deepEqual(nudge({ dx: 2, dy: -1 }, 'left', false), { dx: 1, dy: -1 });
  assert.deepEqual(nudge({ dx: 0, dy: 0 }, 'up', true), { dx: 0, dy: -5 });
  assert.deepEqual(nudge({ dx: 198, dy: -199 }, 'right', true), { dx: 200, dy: -199 });
  assert.deepEqual(nudge({ dx: 0, dy: -199 }, 'up', true), { dx: 0, dy: -200 });
  assert.deepEqual(nudge({ dx: 1, dy: 1 }, 'nope', true), { dx: 1, dy: 1 });
});

test('fix_line_for_copy', () => {
  assert.equal(fixLine({ doc: 'SKT_NEW', page: 0, memo: '요금제 칸이 왼쪽으로 밀림', dx: 3, dy: 2 }),
    'SKT_NEW 1장 · 요금제 칸이 왼쪽으로 밀림 · 오른쪽 3 · 아래 2');
  assert.equal(fixLine({ doc: 'SKT_INS', page: 1, memo: '  ', dx: 0, dy: 0 }), 'SKT_INS 2장');
  assert.equal(fixLine({ doc: 'SKT_INS', page: 0, memo: '', dx: 0, dy: -1 }), 'SKT_INS 1장 · 위 1');
});

test('kit_from_text_checks_before_put', () => {
  assert.deepEqual(kitFromText('{ 모양 아님'), { error: FV_MSG.BAD_SHAPE });
  assert.equal(FV_MSG.BAD_SHAPE, '위치표 파일을 확인해 주세요: 모양이 틀렸어요');
  assert.deepEqual(kitFromText('[1, 2]'), { error: FV_MSG.BAD_SHAPE });
  assert.deepEqual(kitFromText('null'), { error: FV_MSG.BAD_SHAPE });
  const bad = JSON.parse(KIT_TEXT);
  bad.rules.push(['SKT', '*', '*', 'NOPE_DOC', '']);
  assert.deepEqual(kitFromText(JSON.stringify(bad)), { error: '위치표 파일을 확인해 주세요: rules.5.3 없는 서식이에요' });
  const ok = kitFromText(KIT_TEXT);
  assert.equal(ok.error, undefined);
  assert.equal(ok.kit.v, 't-1');
  assert.equal(ok.text, KIT_TEXT, '넣을 때는 파일 글을 그대로 보내요');
});

test('api_raw_body_sent_as_is', async () => {
  const seen = [];
  const keep = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    seen.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ v: 't-1' }) };
  };
  try {
    assert.deepEqual(await api('PUT', '/forms/kit', '{\n  "v": "t-1"\n}', { raw: true }), { v: 't-1' });
    await api('PUT', '/forms/conf', { stores: [] });
  } finally {
    globalThis.fetch = keep;
  }
  assert.equal(seen[0].url, '/pc/api/forms/kit');
  assert.equal(seen[0].init.body, '{\n  "v": "t-1"\n}');
  assert.equal(seen[0].init.headers['Content-Type'], 'application/json');
  assert.equal(seen[1].init.body, '{"stores":[]}');
});

// 미룬 작은 것(③-2 점검): 안내장 문구 파일은 서버(256KB, 413)보다 먼저 화면에서 크기를 봐요. 크기는 UTF-8 바이트예요.
test('notice_from_text_checks_size_first', () => {
  const text = fs.readFileSync(new URL('./notice-kit.json', import.meta.url), 'utf8');
  const bytes = (s) => new TextEncoder().encode(s).length;
  const fit = text + ' '.repeat(262144 - bytes(text));
  assert.equal(bytes(fit), 262144);
  assert.ok(noticeFromText(fit).kit, '딱 256KB는 받아요');
  const big = fit + ' ';
  assert.deepEqual(noticeFromText(big), { error: FV_MSG.BIG_NOTICE });
  assert.equal(FV_MSG.BIG_NOTICE, '안내장 문구 파일을 확인해 주세요: 파일이 너무 커요(256KB까지)');
  // 한글은 한 글자가 3바이트라 글자 수가 아니라 바이트로 세요.
  const hangul = text + ' '.repeat(262144 - bytes(text) - 2) + '가';
  assert.equal(bytes(hangul), 262145);
  assert.deepEqual(noticeFromText(hangul), { error: FV_MSG.BIG_NOTICE });
});
