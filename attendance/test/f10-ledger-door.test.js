// 판매 ② 계획 B: 출퇴근 입구의 판매 장부 쓰기(ledger_set·ledger_add·ledger_lists·vault_put·vault_get·알림 ledger_stuck)
// 기준: docs/superpowers/specs/2026-12-18-sales2-contracts.md 4장. 장부·손님 값은 모두 지어낸 것이에요.
// 실행: node --test attendance/test/f10-ledger-door.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { createGas } = require('./gas-mock');
const { T0, plain } = require('./inv-world');

/* ───── 시험 도구: 가짜 시트의 식·서식·잠금 ───── */

test('도구: mock_r1c1_round_trip — 식 칸은 R1C1 글 그대로, setFormulaR1C1 뒤 getFormulas에 보여요', () => {
  const g = createGas({ now: T0 });
  const b = g.addBook('BOOK_tool_0123456789abcdefgh', { 탭: [['머리', '줄', '값'], ['', '', '=R[0]C[-1]*2']] }, '도구');
  const sh = b.getSheetByName('탭');
  assert.deepEqual(plain(sh.getRange(2, 1, 1, 3).getFormulasR1C1()), [['', '', '=R[0]C[-1]*2']]);
  sh.getRange(3, 3).setFormulaR1C1('=R[-1]C');
  assert.deepEqual(plain(sh.getRange(3, 3).getFormulas()), [['=R[-1]C']]);
  sh.getRange(4, 1, 1, 2).setFormulasR1C1([['=1', '']]);
  assert.deepEqual(plain(sh.getRange(4, 1, 1, 2).getFormulasR1C1()), [['=1', '']]);
});

test('도구: mock_number_formats — 기본은 빈 글, setNumberFormats 뒤 그대로 읽혀요', () => {
  const g = createGas({ now: T0 });
  const sh = g.book.insertSheet('서식');
  assert.deepEqual(plain(sh.getRange(1, 1, 1, 2).getNumberFormats()), [['', '']]);
  sh.getRange(1, 1, 1, 2).setNumberFormats([['@', '#,##0']]);
  assert.deepEqual(plain(sh.getRange(1, 1, 1, 2).getNumberFormats()), [['@', '#,##0']]);
});

test('도구: mock_paste_format_copies_formats_only — 서식만 옮기고 값·식은 그대로', () => {
  const g = createGas({ now: T0 });
  const sh = g.book.insertSheet('복사');
  sh.getRange(1, 1, 1, 2).setNumberFormats([['@', '#,##0']]);
  sh.getRange(1, 1, 1, 2).setValues([['가', '=1+1']]);
  sh.getRange(1, 1, 1, 2).copyTo(sh.getRange(2, 1, 1, 2), g.gs.SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  assert.deepEqual(plain(sh.getRange(2, 1, 1, 2).getNumberFormats()), [['@', '#,##0']]);
  assert.deepEqual(plain(sh.getRange(2, 1, 1, 2).getValues()), [['', '']]);
});

test('도구: mock_insert_after_last_row_grows_max_rows — 끝 줄 뒤에 더하면 표가 커져요', () => {
  const g = createGas({ now: T0 });
  const sh = g.book.insertSheet('끝');
  const n = sh.getMaxRows();
  sh.insertRowsAfter(n, 1);
  assert.equal(sh.getMaxRows(), n + 1);
  sh.getRange(n + 1, 1).setValue('새 줄');
  assert.equal(sh.getRange(n + 1, 1).getValue(), '새 줄');
});

test('도구: mock_trylock_can_fail — 잠금이 바쁘면 tryLock이 거짓이에요', () => {
  const g = createGas({ now: T0 });
  g.setLockBusy(true);
  assert.equal(g.gs.LockService.getScriptLock().tryLock(20000), false);
  g.setLockBusy(false);
  assert.equal(g.gs.LockService.getScriptLock().tryLock(20000), true);
});
