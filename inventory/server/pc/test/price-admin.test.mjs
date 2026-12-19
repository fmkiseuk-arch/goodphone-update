// 판매 ④ 계획 B Task 3: 관리자 [자료] ⑯ 단가표 설정 글 ↔ 몸, 올린 결과 글. 값은 모두 지어낸 것이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../price-admin.js';

const conf = () => ({
  v: 3,
  store_region: { 7: '충청' },
  matches: [{ dev: '가상폰 A 256GB', name: '가상폰 A' }],
  extra: [{ car: 'SK', agency: '가상대리점', name: '가상폰 A', typ: 'all', fee: 77000, add: 30000, memo: '지어낸 조건' }],
  conds: [
    { name: '가상 할부 개통', car: '', agency: '', typ: 'all', add: 50000, memo: '' },
    { name: '가상 우대', car: 'SK', agency: '가상대리점', typ: 'mnp', add: -5000, memo: '빼 줄 금액' },
  ],
});

test('man_to_won: 만원 글 → 원', () => {
  assert.equal(A.manToWon('3'), 30000);
  assert.equal(A.manToWon(' -0.5 '), -5000);
  assert.equal(A.manToWon('1.2345'), 12345);
  assert.equal(A.manToWon('15만'), 150000);
  assert.equal(A.manToWon('+2'), 20000);
  assert.equal(A.manToWon('1.23456'), null);
  assert.equal(A.manToWon(''), null);
  assert.equal(A.manToWon('가'), null);
  assert.equal(A.manToWon('10001'), null, '1억 원 넘음');
});

test('won_of: 원 글 → 원', () => {
  assert.equal(A.wonOf('77,000'), 77000);
  assert.equal(A.wonOf('77000원'), 77000);
  assert.equal(A.wonOf(''), null);
  assert.equal(A.wonOf('7.7'), null);
});

test('conf_form_roundtrip: 만원 ↔ 원', () => {
  const f = A.confForm(conf());
  assert.equal(f.v, 3);
  assert.equal(f.extra[0].add, '3');
  assert.equal(f.extra[0].fee, '77,000');
  assert.equal(f.conds[1].add, '-0.5');
  const { body, err } = A.formBody(f);
  assert.equal(err, null);
  assert.deepEqual(body, conf());
});

test('form_body: 빈 줄은 버리고 번호는 남은 줄로', () => {
  const f = A.confForm(conf());
  f.matches.unshift({ dev: ' ', name: '' });
  f.extra.push({ car: 'SK', agency: '', name: '', typ: 'all', fee: '', add: '', memo: '' });
  f.conds.unshift({ name: '', car: '', agency: '', typ: 'all', add: '', memo: '' });
  f.conds[2].add = '1.23456';
  const { err } = A.formBody(f);
  assert.deepEqual(err, { field: 'conds.1.add', msg: '추가금은 만원 단위 숫자로 적어요(소수 넷째 자리까지)' });
});

test('form_body_errors: 서버와 같은 field', () => {
  const cases = [
    [f => { f.extra[0].name = ''; }, 'extra.0.name'],
    [f => { f.extra[0].name = '가'.repeat(81); }, 'extra.0.name'],
    [f => { f.extra[0].agency = ''; }, 'extra.0.agency'],
    [f => { f.extra[0].fee = '0'; }, 'extra.0.fee'],
    [f => { f.extra[0].add = ''; }, 'extra.0.add'],
    [f => { f.extra[0].memo = '가'.repeat(201); }, 'extra.0.memo'],
    [f => { f.conds[0].name = '가'.repeat(81); }, 'conds.0.name'],
    [f => { f.conds[1].agency = '가'.repeat(61); }, 'conds.1.agency'],
    [f => { f.conds.push({ ...f.conds[0] }); }, 'conds.2.name'],
    [f => { f.matches.push({ dev: '가상폰 A 256GB', name: '가상폰 B' }); }, 'matches.1.dev'],
    [f => { f.matches[0].name = ''; }, 'matches.0.name'],
  ];
  for (const [patch, field] of cases) {
    const f = A.confForm(conf());
    patch(f);
    const { err } = A.formBody(f);
    assert.ok(err, field);
    assert.equal(err.field, field);
    assert.ok(err.msg);
  }
});

test('form_body: 매장 지역 서울은 그대로 남겨요(빈 값만 뺌)', () => {
  const f = A.confForm(conf());
  f.store_region = { 7: '충청', 8: '서울', 9: '' };
  assert.deepEqual(A.formBody(f).body.store_region, { 7: '충청', 8: '서울' });
});

test('form_body: 켜진 매장 목록을 주면 꺼진 매장 지역은 빼고 보내요(마지막 점검 1: 서버가 400으로 막아 저장이 안 돼요)', () => {
  const f = A.confForm(conf());
  f.store_region = { 7: '충청', 8: '서울' };
  assert.deepEqual(A.formBody(f, ['7']).body.store_region, { 7: '충청' });
  assert.deepEqual(A.formBody(f, [7, 8]).body.store_region, { 7: '충청', 8: '서울' });
  assert.deepEqual(A.formBody(f).body.store_region, { 7: '충청', 8: '서울' });
});

test('summary_lines: 지역마다 수, 견준 것', () => {
  const r = {
    summary: { 서울: { models: 54, cells: 300, out: 2, ask: 1, addons: 12, skipped: 4 }, 충청: { models: 60, cells: 320, out: 0, ask: 0, addons: 12, skipped: 0 } },
    diff: null,
  };
  assert.deepEqual(A.summaryLines(r), [
    '서울: 기종 54줄 · 가격 칸 300 · 재고없음 2 · 문의 1 · 부가 12 · 읽지 못한 줄 4',
    '충청: 기종 60줄 · 가격 칸 320 · 재고없음 0 · 문의 0 · 부가 12 · 읽지 못한 줄 0',
    '처음 올린 단가표예요',
  ]);
  r.diff = { added: ['서울 · 가상폰 C'], added_n: 1, removed: [], removed_n: 0, changed_cells: 7 };
  assert.equal(A.summaryLines(r).at(-1), '지난 판과 견주면: 새 기종 1 · 빠진 기종 0 · 바뀐 가격 칸 7');
});

test('table_line: 지난 판 한 줄 요약 · 크기', () => {
  const t = { summary: { 서울: { models: 12 }, 충청: { models: 9 } }, file_size: 1_572_864 };
  assert.equal(A.tableLine(t), '서울 기종 12 · 충청 기종 9');
  assert.equal(A.tableLine({ summary: null }), '');
  assert.equal(A.sizeText(1_572_864), '1.5MB');
  assert.equal(A.sizeText(2048), '2KB');
  assert.equal(A.sizeText(100), '1KB');
});

test('blank_row: 통신사·유형만 고른 줄은 빈 줄', () => {
  assert.equal(A.blankRow({ car: 'SK', typ: 'all', name: ' ', add: '' }), true);
  assert.equal(A.blankRow({ car: 'SK', typ: 'all', name: '가상부가1', add: '' }), false);
});

test('file_check: 확장자와 16MB', () => {
  assert.equal(A.fileCheck('단가표.xlsm', 10), '');
  assert.equal(A.fileCheck('a.XLSX', 10), '');
  assert.equal(A.fileCheck('a.xls', 10), '엑셀 파일(.xlsx · .xlsm)만 올려요');
  assert.equal(A.fileCheck('a.xlsx', 16 * 1_048_576 + 1), '파일이 너무 커요(16MB까지)');
  assert.equal(A.fileCheck('a.xlsx', 0), '빈 파일이에요');
});

test('up_err_text: 올리기 실패 글', () => {
  assert.equal(A.upErrText({ code: 'price_file', reason: 'not_xlsx', message: 'm' }), '엑셀 파일이 아니거나 깨졌어요. 엑셀에서 다시 저장해 주세요');
  assert.equal(A.upErrText({ code: 'price_file', reason: 'too_big', message: 'm' }), '엑셀 안의 표가 너무 커요');
  assert.equal(A.upErrText({ code: 'too_large', status: 413, message: 'm' }), '파일이 너무 커요(16MB까지)');
  assert.equal(A.upErrText({ code: 'price_no_tabs', message: '탭이 없어요' }), '탭이 없어요');
});
