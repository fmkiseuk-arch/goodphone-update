// 판매 ② 계획 B: 출퇴근 입구의 판매 장부 쓰기(ledger_set·ledger_add·ledger_lists·vault_put·vault_get·알림 ledger_stuck)
// 기준: docs/superpowers/specs/2026-12-18-sales2-contracts.md 4장. 장부·손님 값은 모두 지어낸 것이에요.
// 실행: node --test attendance/test/f10-ledger-door.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { createGas } = require('./gas-mock');
const { ADMIN, T0, plain, world, post } = require('./inv-world');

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

/* ───── 지어낸 판매 장부 ───── */

// 장부 번호(지어낸 것)와 탭 이름. 머리글 B칸은 '줄'(진짜 장부의 머리글 글은 시험에 없어요)
const BOOK = 'TESTBOOK_abcdefghijklmnopqrstu';
const TAB = '시험탭';
// 1-3 표의 보내는 이름 가운데 꼭 칸과 나머지(차례 그대로)
const NEED = ['통신사', '고객명', '일련번호', '매장', '판매일자'];
const OPT = ['대리점', '유형', '전통신사', '전화번호', '주민번호', '단말', '색상', '유심', '택배주소', '판매자', '판매루트', '특이사항',
  '요금제/인터넷', '요금혜택/결합', '보험/원스톱', '부가1/tv요금', '부가2/1세탑', '부가3/2세탑요금제', '현금/할부', '공시/선약',
  '출고가', '공통지원금', '추가지원금', '기타지원금', '현금가', '판매 메모', '현금', '이체', '추입', '은행', '계좌', '예금주', '고객구분',
  '대리인', '대리인관계', '대리인 연락처', '대리인 주민번호'];
// 머리글 12칸(A는 번호 식, B는 줄 번호)
const HEADS = ['번호', '줄', '통신사', '대리점', '고객명', '전화번호', '단말', '색상', '일련번호', '매장', '판매일자', '대리인/대표 연락처'];
// 2~5줄 손님 줄(모두 지어낸 값)
const RIDS = ['a1b2c3d4', 'b2c3d4e5', 'c3d4e5f6', 'd4e5f6a7'];
const custRow = (i) => ['=ROW()-1', RIDS[i], 'SK', '대리점가', '손님' + i, '010-0000-000' + i, '단말가', '블랙', 'SER0000' + i, '가게하나', '2026-12-0' + (i + 1), ''];
// → 장부 객체. heads·rows를 바꿔 넣을 수 있어요
function ledger(g, { heads = HEADS, rows = RIDS.map((_, i) => custRow(i)), tab = TAB, title = '시험 판매 장부' } = {}) {
  return g.addBook(BOOK, { [tab]: [heads].concat(rows) }, title);
}
const setLedger = (g, extra = {}, over = {}) => post(g, 'ledger_set', { admin_pin: ADMIN, book: BOOK, tab: TAB, ...extra }, over);
const optMissing = (heads) => {
  const norm = (x) => String(x).replace(/\([^)]*\)/g, '').replace(/\s+/g, '');
  const alias = { 대리인: '대리인/대표', '대리인 연락처': '대리인/대표 연락처', '대리인 주민번호': '대리인/대표 주민번호' };
  const have = new Set(heads.map(norm));
  return OPT.filter((n) => !have.has(norm(n)) && !(alias[n] && have.has(norm(alias[n]))));
};

/* ───── ledger_set ───── */

test('ledger_set: set_needs_admin_pin — 틀리면 bad_admin_pin이고 관리자 틀림으로 세요', () => {
  const g = world();
  ledger(g);
  const r = setLedger(g, { admin_pin: '111111' });
  assert.equal(r.code, 'bad_admin_pin');
  assert.equal(JSON.parse(g.props.get('inv:fa')).n, 1);
  assert.equal(g.props.has('inv:ledger'), false);
  assert.equal(setLedger(g, { admin_pin: undefined }).code, 'bad_request');
});

test('ledger_set: set_rejects_bad_book_id — 장부 번호·탭 모양이 틀리면 bad_request', () => {
  const g = world();
  ledger(g);
  const before = g.openedIds.length;
  for (const book of ['짧은', 'a'.repeat(24), 'a'.repeat(81), 'abc/defghijklmnopqrstuvwxyz0', 7, null]) {
    assert.equal(setLedger(g, { book }).code, 'bad_request', String(book));
  }
  for (const tab of ['', 'ㄱ'.repeat(51), 3, null]) assert.equal(setLedger(g, { tab }).code, 'bad_request', String(tab));
  assert.equal(g.openedIds.length, before, '모양이 틀리면 장부를 열지 않아요');
});

test('ledger_set: set_unknown_book_is_access — 열 수 없는 장부는 ledger_access', () => {
  const g = world();
  const r = setLedger(g, { book: 'NOBOOK_abcdefghijklmnopqrstuvw' });
  assert.deepEqual(r, { ok: false, code: 'ledger_access', msg: '판매 장부를 열 수 없어요. 출퇴근 스크립트 계정에 장부 편집 권한이 있어야 해요.', now: T0 });
});

test('ledger_set: set_missing_tab — 탭이 없으면 ledger_no_tab', () => {
  const g = world();
  ledger(g, { tab: '다른탭' });
  assert.deepEqual(setLedger(g), { ok: false, code: 'ledger_no_tab', msg: '판매 장부에 그 탭이 없어요.', now: T0 });
});

test('ledger_set: set_missing_need_cols_is_shape — 꼭 칸이 빠지면 ledger_shape와 빠진 칸', () => {
  const g = world();
  const heads = HEADS.map((h) => (h === '고객명' ? '손님' : h === '매장' ? '' : h));
  ledger(g, { heads });
  assert.deepEqual(setLedger(g), { ok: false, code: 'ledger_shape', msg: '판매 장부의 칸이 약속과 달라요.', missing: ['고객명', '매장'], now: T0 });
  assert.equal(g.props.has('inv:ledger'), false);
});

test('ledger_set: set_b_column_not_rids_is_shape — B칸 마지막 다섯에 줄 번호가 없으면 줄 번호가 빠진 것', () => {
  const g = world();
  const rows = RIDS.map((_, i) => custRow(i)).map((r, i) => { const x = r.slice(); x[1] = '김가나' + i; return x; });
  ledger(g, { rows });
  assert.deepEqual(plain(setLedger(g).missing), ['줄 번호']);
  assert.equal(setLedger(g).code, 'ledger_shape');
  // 예전 줄(B칸이 다른 글)이 위에 있어도 마지막 다섯에 줄 번호가 있으면 괜찮아요
  const h = world();
  ledger(h, { rows: rows.concat(RIDS.map((_, i) => custRow(i))) });
  assert.equal(setLedger(h).ok, true);
});

test('ledger_set: set_empty_ledger_ok — 손님 줄이 없어도(식만 깔린 줄) 연결돼요', () => {
  const g = world();
  const blank = Array.from({ length: 5 }, () => ['=ROW()-1', '', '', '', '', '', '', '', '', '', '', '']);
  ledger(g, { rows: blank });
  const r = setLedger(g);
  assert.equal(r.ok, true);
  assert.equal(r.cols, 12);
});

test('ledger_set: set_stores_prop_and_answers_missing_optional — 속성에 장부·탭·때, 답에 이름·칸 수·빠진 칸', () => {
  const g = world();
  ledger(g);
  const r = setLedger(g);
  assert.deepEqual(plain(r), { ok: true, title: '시험 판매 장부', cols: 12, missing: optMissing(HEADS), now: T0 });
  assert.ok(!r.missing.includes('대리인 연락처'), '대리인/대표 연락처 칸이 대리인 연락처예요');
  assert.ok(r.missing.includes('대리인'));
  assert.deepEqual(JSON.parse(g.props.get('inv:ledger')), { book: BOOK, tab: TAB, at: T0 });
  // 같은 장부로 다시 하면 같은 답이에요
  assert.deepEqual(plain(setLedger(g)), plain(r));
});

test('ledger_set: set_reply_has_no_book_id — 답과 기록에 장부 번호가 없어요', () => {
  const g = world();
  ledger(g);
  const lines = [];
  const keep = (...a) => lines.push(a.join(' '));
  g.gs.console = { log: keep, info: keep, warn: keep, error: keep };
  const r = setLedger(g);
  assert.equal(JSON.stringify(r).includes(BOOK), false);
  assert.equal(lines.join('\n').includes(BOOK), false);
  const bad = setLedger(g, { tab: '없는탭' });
  assert.equal(JSON.stringify(bad).includes(BOOK), false);
});

test('ledger_set: messages_known — 새 실패 코드 일곱의 글(약속 4-5)', () => {
  const g = world();
  assert.deepEqual(plain(['ledger_unset', 'ledger_access', 'ledger_no_tab', 'ledger_shape', 'ledger_busy', 'vault_exists', 'no_vault'].map((k) => g.gs.INV_MSG_[k])), [
    '아직 판매 장부가 연결되지 않았어요.',
    '판매 장부를 열 수 없어요. 출퇴근 스크립트 계정에 장부 편집 권한이 있어야 해요.',
    '판매 장부에 그 탭이 없어요.',
    '판매 장부의 칸이 약속과 달라요.',
    '판매 장부가 바빠요. 잠깐 뒤 다시 넣어요.',
    '이미 다른 열쇠가 맡겨져 있어요.',
    '맡긴 열쇠가 없어요.',
  ]);
});
