// 판매 ③ 계획 B Task 6: 접수에 붙는 인쇄 값(약속 1-7)을 만드는 buildForm. 값은 모두 지어낸 것.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildForm, reprintDocs, goneText, REPRINT_MSG } from '../forms-print.js';

const KIT = JSON.parse(fs.readFileSync(new URL('./forms-kit.json', import.meta.url), 'utf8'));
const K = { v: 't-1', kit: KIT, fps: {}, bgs: {} };
const CONF = { stores: [{ place_id: 1, name: '창동', form_name: '', phone: '02-000-0000' }], agencies: {}, here: 1 };
const WCUR = {
  sk: '유선', car: 'SKT', typ: '단품', dev: '인터넷', code: '', plan: '시험인터넷', fee: 33000, benefit: '', benefitFee: 0,
  chg: '', ins: '', insFee: 0, a1: '', a1Fee: 0, a2: '', a2Fee: 0, a3: '', a3Fee: 0, addSum: 0,
  wextra: '', install: 36000, bunI: 0, bunT: 0, instDc: 0, price: 0, dc: '유선', pay: '유선', total: 33000,
};
const BASE = {
  mode: 'w', cur: WCUR, S: { mode: 'w', wcar: 'SKB', wtyp: '단품', car: 'SKT' }, D: {}, planRow: null, card: null,
  deal: { agency: '', prev_car: '', serial: '', serial_later: false, usim: '' }, kind: '개인',
  who: { seller: '김시험' }, date: '2026-12-18', time: '10:30',
};

test('build_form_date_is_print_day', () => {
  // 처음 인쇄한 날(어제)이 있으면 찍는 날짜 칸도 form.date도 그날이에요(설계 5-7).
  const b = buildForm(K, CONF, { base: BASE, age: '성인', place: 1, storeOn: true, docs: ['SKBW_SUB'], date: '2026-12-17', carShort: 'SK' });
  assert.equal(b.form.date, '2026-12-17');
  assert.equal(b.form.vals.ymd, '2026.12.17');
  assert.equal(b.vin.date, '2026-12-17');
  // 인쇄를 안 했으면 접수한 날(base.date)이에요.
  const t = buildForm(K, CONF, { base: BASE, age: '성인', place: 1, storeOn: true, docs: ['SKBW_SUB'], date: '', carShort: 'SK' });
  assert.equal(t.form.date, '2026-12-18');
  assert.equal(t.form.vals.ymd, '2026.12.18');
});

test('reprint_docs_keeps_known', () => {
  // 지금 위치표에 있는 서식만 차례 그대로, 없어진 것은 수로(설계 5-7).
  assert.deepEqual(reprintDocs(KIT, ['SKT_NEW', 'OLD_DOC', 'SKT_INS']), { keys: ['SKT_NEW', 'SKT_INS'], gone: 1 });
  assert.deepEqual(reprintDocs(KIT, []), { keys: [], gone: 0 });
  assert.deepEqual(reprintDocs(KIT, null), { keys: [], gone: 0 });
  assert.deepEqual(reprintDocs(KIT, ['toString', '__proto__']), { keys: [], gone: 2 });
  assert.equal(goneText(2), '지금 위치표에 없는 서식 2개는 빠져요');
  assert.equal(REPRINT_MSG.NO_FORM, '이 접수는 다시 인쇄할 값이 없어요. 상담 화면에서 인쇄해 주세요');
});
