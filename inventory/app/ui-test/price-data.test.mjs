// 판매 ④ 앱 단가표 받기(ui/inv/price-data.js) 시험(node --test, 패키지 없음). 값은 모두 지어낸 것이에요.
// api.js가 불러올 때 window.__TAURI__를 읽어서, 가짜 invoke를 먼저 두고 파일을 불러요.
import { test } from 'node:test';
import assert from 'node:assert/strict';

let answers = [];
const calls = [];
globalThis.window = {
  __TAURI__: {
    core: {
      invoke: async (name, args) => {
        calls.push([name, args]);
        const a = answers.length > 1 ? answers.shift() : answers[0];
        if (a && a.code) throw a;
        return a;
      },
    },
  },
};
const { loadPrice, forgetPrice } = await import('../ui/inv/price-data.js');

const BOOK = { regions: {} };
const CONF = { v: 2, store_region: {}, matches: [], extra: [], conds: [] };
const serve = (list) => {
  answers = list;
  calls.length = 0;
};

test('app_load_price_maps_book_to_data_and_keeps_on_same', async () => {
  forgetPrice();
  serve([
    { tag: 't1c2', table: { table_id: 1, at: 5, book: BOOK }, conf: CONF, my_region: '서울' },
    { tag: 't1c2', same: true, my_region: '충청' },
  ]);
  const a = await loadPrice();
  assert.deepEqual(calls[0], ['inv_price', { have: null }]);
  assert.deepEqual(a, { tag: 't1c2', table: { table_id: 1, at: 5, data: BOOK }, conf: CONF, my_region: '서울' });
  const b = await loadPrice();
  assert.deepEqual(calls[1], ['inv_price', { have: 't1c2' }]);
  assert.equal(b.table.data, BOOK);
  assert.equal(b.my_region, '충청');
});

test('app_load_price_none_on_no_table', async () => {
  forgetPrice();
  serve([{ code: 'price_no_table', message: '단가표가 아직 없어요' }]);
  assert.deepEqual(await loadPrice(), { none: true });
});

test('app_load_price_rejects_answer_without_table', async () => {
  // 판 내용·저장 때·설정이 빠진 이상한 답은 받지 않고 던져요('NaN월 NaN일 저장' 대신 '단가표를 받지 못했어요').
  forgetPrice();
  for (const bad of [
    { tag: 't1c2', conf: CONF, my_region: null },
    { tag: 't1c2', table: { table_id: 1, at: 5 }, conf: CONF, my_region: null },
    { tag: 't1c2', table: { table_id: 1, book: BOOK }, conf: CONF, my_region: null },
    { tag: 't1c2', table: { table_id: 1, at: 5, book: BOOK }, my_region: null },
    { tag: '', table: { table_id: 1, at: 5, book: BOOK }, conf: CONF, my_region: null },
    { tag: 't1c2', same: true, my_region: null },
    null,
  ]) {
    serve([bad]);
    await assert.rejects(loadPrice(), JSON.stringify(bad));
  }
  serve([{ tag: 't1c2', table: { table_id: 1, at: 5, book: BOOK }, conf: CONF, my_region: null }]);
  const a = await loadPrice();
  assert.deepEqual(calls[0], ['inv_price', { have: null }]);
  assert.equal(a.table.data, BOOK);
});
