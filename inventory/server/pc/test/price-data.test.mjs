// 판매 ④ 계획 B Task 3: 단가표 받아 두기(price-data.js). 값은 모두 지어낸 것이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPrice, forgetPrice } from '../price-data.js';

const TABLE = { table_id: 1, at: 1, data: { regions: {} } };
const CONF = { v: 2, store_region: {}, matches: [], extra: [], conds: [] };

/** 가짜 서버: GET /price는 answers를 차례로(마지막 것은 계속). 404 답은 {status: 404, code}. → 부른 주소들 */
function serve(answers) {
  const calls = [];
  globalThis.fetch = async url => {
    calls.push(String(url));
    const a = answers.length > 1 ? answers.shift() : answers[0];
    if (a && a.status) return { ok: false, status: a.status, json: async () => ({ error: { code: a.code, message: 'x' } }) };
    return { ok: true, status: 200, json: async () => a };
  };
  return calls;
}

test('load_price_keeps_table_on_same', async () => {
  forgetPrice();
  const calls = serve([
    { tag: 't1c2', table: TABLE, conf: CONF, my_region: '서울' },
    { tag: 't1c2', same: true, my_region: '충청' },
  ]);
  const a = await loadPrice();
  assert.equal(calls[0], '/pc/api/price');
  assert.deepEqual(a, { tag: 't1c2', table: TABLE, conf: CONF, my_region: '서울' });
  const b = await loadPrice();
  assert.equal(calls[1], '/pc/api/price?have=t1c2');
  // 같은 판이면 표·설정은 받아 둔 것, 매장 지역만 새 답이에요.
  assert.equal(b.table, TABLE);
  assert.equal(b.conf, CONF);
  assert.equal(b.my_region, '충청');
});

test('load_price_force_and_forget_ask_full', async () => {
  forgetPrice();
  const calls = serve([{ tag: 't1c2', table: TABLE, conf: CONF, my_region: null }]);
  await loadPrice();
  await loadPrice({ force: true });
  assert.equal(calls[1], '/pc/api/price');
  forgetPrice();
  await loadPrice();
  assert.equal(calls[2], '/pc/api/price');
});

test('load_price_new_tag_replaces', async () => {
  forgetPrice();
  const T2 = { ...TABLE, table_id: 2 };
  serve([
    { tag: 't1c2', table: TABLE, conf: CONF, my_region: null },
    { tag: 't2c2', table: T2, conf: CONF, my_region: null },
  ]);
  await loadPrice();
  const b = await loadPrice();
  assert.equal(b.tag, 't2c2');
  assert.equal(b.table.table_id, 2);
});

test('load_price_none_on_404', async () => {
  forgetPrice();
  serve([{ status: 404, code: 'price_no_table' }]);
  assert.deepEqual(await loadPrice(), { none: true });
  // 다른 실패는 던져요.
  serve([{ status: 500, code: 'internal' }]);
  await assert.rejects(loadPrice(), e => e.code === 'internal');
});

test('load_price_same_without_cache_asks_again', async () => {
  // 받아 둔 것이 없는데 '같아요'가 오면(보낸 뒤 잊음) 한 번 더 통째로 받아요.
  forgetPrice();
  const calls = serve([
    { tag: 't1c2', same: true, my_region: null },
    { tag: 't1c2', table: TABLE, conf: CONF, my_region: null },
  ]);
  const a = await loadPrice();
  assert.equal(calls.length, 2);
  assert.equal(calls[1], '/pc/api/price');
  assert.equal(a.table, TABLE);
});

test('load_price_rejects_answer_without_table', async () => {
  // 판 내용·저장 때·설정이 빠진 이상한 답은 받지 않고 던져요('NaN월 NaN일 저장' 대신 '단가표를 받지 못했어요').
  forgetPrice();
  for (const bad of [
    { tag: 't1c2', conf: CONF, my_region: null },
    { tag: 't1c2', table: { table_id: 1, at: 1 }, conf: CONF, my_region: null },
    { tag: 't1c2', table: { table_id: 1, data: { regions: {} } }, conf: CONF, my_region: null },
    { tag: 't1c2', table: TABLE, my_region: null },
    { tag: '', table: TABLE, conf: CONF, my_region: null },
    // 받아 둔 것이 없는데 두 번 다 '같아요'면 표가 없어요.
    { tag: 't1c2', same: true, my_region: null },
    null,
  ]) {
    serve([bad]);
    await assert.rejects(loadPrice(), JSON.stringify(bad));
  }
  // 그 뒤 바른 답은 통째로 물어 그대로 받아요(이상한 답은 받아 두지 않았어요).
  const calls = serve([{ tag: 't1c2', table: TABLE, conf: CONF, my_region: null }]);
  const a = await loadPrice();
  assert.equal(calls[0], '/pc/api/price');
  assert.equal(a.table, TABLE);
});
