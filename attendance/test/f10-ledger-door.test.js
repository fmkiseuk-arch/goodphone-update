// 판매 ② 계획 B: 출퇴근 입구의 판매 장부 쓰기(ledger_set·ledger_add·ledger_lists·vault_put·vault_get·알림 ledger_stuck)
// 기준: docs/superpowers/specs/2026-12-18-sales2-contracts.md 4장. 장부·손님 값은 모두 지어낸 것이에요.
// 실행: node --test attendance/test/f10-ledger-door.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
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

/* ───── ledger_add ───── */

// 2~5줄 손님 줄, 6~20줄은 A칸 번호 식만 깔린 빈 줄, 21줄(빈 줄)이 표 끝
function fullLedger(g, { heads = HEADS, rows = RIDS.map((_, i) => custRow(i)) } = {}) {
  const blank = () => { const x = Array(heads.length).fill(''); x[0] = '=ROW()-1'; return x; };
  const sh = ledger(g, { heads, rows: rows.concat(Array.from({ length: 19 - rows.length }, blank)) }).getSheetByName(TAB);
  sh.maxRows = 21;
  return sh;
}
// 보내는 한 줄(지어낸 값). 이름은 1-3 표의 보내는 이름
const ROW = {
  통신사: 'SK', 대리점: '대리점가', 고객명: '손님새', 전화번호: '010-1234-5678', 단말: '단말가', 색상: '블랙', 일련번호: 'SER00099',
  매장: '가게하나', 판매일자: { date: '2026-12-18' }, '대리인 연락처': '010-9999-0000',
};
const RID = 'e5f6a7b8';
const add = (g, extra = {}, over = {}) => post(g, 'ledger_add', { rid: RID, row: ROW, ...extra }, over);
const colOf = (name, heads = HEADS) => heads.indexOf(name) + 1;
const at = (sh, r, name, heads = HEADS) => sh.getRange(r, colOf(name, heads)).getValue();
const formulaAt = (sh, r, c) => sh.getRange(r, c).getFormulas()[0][0];

test('ledger_add: adds_after_last_b — B칸이 찬 마지막 줄(5) 다음 6줄에 써요', () => {
  const g = world();
  const sh = fullLedger(g);
  setLedger(g);
  assert.deepEqual(plain(add(g)), { ok: true, row: 6, missing: [], already: false, now: T0 });
  assert.equal(at(sh, 6, '줄'), RID);
  assert.equal(at(sh, 6, '고객명'), '손님새');
  assert.equal(at(sh, 6, '일련번호'), 'SER00099');
  assert.equal(at(sh, 7, '줄'), '');
  assert.equal(formulaAt(sh, 6, 1), '=ROW()-1');
  assert.equal(g.lockHeld, false, '잠금을 놓아요');
});

test('ledger_add: same_rid_is_already — 다른 req로 같은 rid면 넣지 않고 그 줄', () => {
  const g = world();
  const sh = fullLedger(g);
  setLedger(g);
  add(g);
  assert.deepEqual(plain(add(g)), { ok: true, row: 6, missing: [], already: true, now: T0 });
  assert.equal(at(sh, 7, '줄'), '');
  assert.deepEqual(plain(add(g, { rid: RIDS[1] })), { ok: true, row: 3, missing: [], already: true, now: T0 });
  assert.equal(at(sh, 3, '고객명'), '손님1');
});

test('ledger_add: same_req_replays_first_answer — 같은 req면 처음 답, 장부를 다시 열지 않아요', () => {
  const g = world();
  const sh = fullLedger(g);
  setLedger(g);
  const req = crypto.randomUUID();
  const first = add(g, { row: { ...ROW, 없는칸: '값' } }, { req });
  assert.deepEqual(plain(first.missing), ['없는칸']);
  const opened = g.openedIds.length;
  sh.deleteRow(6);
  assert.deepEqual(plain(add(g, { row: { ...ROW, 없는칸: '값' } }, { req })), plain(first));
  assert.equal(g.openedIds.length, opened);
  assert.equal(at(sh, 6, '줄'), '');
});

test('ledger_add: keeps_prefilled_formulas — 식이 깔린 칸은 보낸 값이 있어도 그대로', () => {
  const g = world();
  const sh = fullLedger(g);
  sh.getRange(6, colOf('단말')).setFormulaR1C1('=R[0]C[-1]&"폰"');
  setLedger(g);
  assert.deepEqual(plain(add(g).missing), []);
  assert.equal(formulaAt(sh, 6, colOf('단말')), '=R[0]C[-1]&"폰"');
  assert.equal(formulaAt(sh, 6, 1), '=ROW()-1');
  assert.equal(at(sh, 6, '고객명'), '손님새');
  assert.equal(at(sh, 6, '색상'), '블랙');
});

test('ledger_add: after_rows_deleted_writes_next_empty — 마감이 3·4줄을 지운 뒤엔 B칸 마지막 줄 다음', () => {
  const g = world();
  const sh = fullLedger(g);
  setLedger(g);
  sh.deleteRows(3, 2);
  assert.equal(add(g).row, 4);
  assert.equal(at(sh, 2, '줄'), RIDS[0]);
  assert.equal(at(sh, 3, '줄'), RIDS[3]);
  assert.equal(at(sh, 4, '줄'), RID);
  assert.equal(at(sh, 4, '고객명'), '손님새');
});

test('ledger_add: grid_end_adds_row_with_format_and_formulas — 빈 줄이 다 차면 줄을 더하고 위 줄의 서식·식을 복사', () => {
  const g = world();
  const rows = Array.from({ length: 20 }, (_, i) => { const r = custRow(i % 4); r[1] = 'f' + String(i).padStart(7, '0'); return r; });
  const sh = ledger(g, { rows }).getSheetByName(TAB);
  sh.maxRows = 21;
  sh.getRange(21, colOf('판매일자')).setNumberFormat('yyyy. m. d');
  setLedger(g);
  const r = add(g);
  assert.equal(r.row, 22);
  assert.equal(sh.getMaxRows(), 22);
  assert.equal(sh.getRange(22, 1).getFormulasR1C1()[0][0], '=ROW()-1');
  assert.equal(sh.getRange(22, colOf('판매일자')).getNumberFormats()[0][0], 'yyyy. m. d');
  assert.equal(at(sh, 22, '줄'), RID);
  assert.equal(at(sh, 21, '줄'), 'f0000019');
});

test('ledger_add: text_cells_get_at_format — 글 칸은 @, 정수 칸은 서식 그대로 숫자', () => {
  const g = world();
  const heads = HEADS.map((h) => (h === '대리인/대표 연락처' ? '출고가' : h));
  const sh = fullLedger(g, { heads });
  sh.getRange(2, colOf('출고가', heads), 20, 1).setNumberFormat('#,##0');
  sh.getRange(6, colOf('고객명', heads)).setNumberFormat('General');
  setLedger(g);
  const row = { ...ROW, 출고가: 1250000 };
  delete row['대리인 연락처'];
  assert.deepEqual(plain(add(g, { row }).missing), []);
  const price = sh.getRange(6, colOf('출고가', heads));
  assert.equal(price.getNumberFormats()[0][0], '#,##0');
  assert.equal(price.getValue(), 1250000);
  assert.equal(price.getDisplayValues()[0][0], '1,250,000');
  assert.equal(sh.getRange(6, colOf('고객명', heads)).getNumberFormats()[0][0], '@');
  assert.equal(sh.getRange(6, 2).getNumberFormats()[0][0], '@');
});

test('ledger_add: date_cell_is_date — 날짜는 한국 그날 0시 Date, 칸 서식은 그대로', () => {
  const g = world();
  const sh = fullLedger(g);
  sh.getRange(2, colOf('판매일자'), 20, 1).setNumberFormat('yyyy. m. d');
  setLedger(g);
  add(g);
  const v = at(sh, 6, '판매일자');
  assert.equal(typeof v, 'object');
  assert.equal(v.getTime(), Date.parse('2026-12-18T00:00:00+09:00'));
  assert.equal(sh.getRange(6, colOf('판매일자')).getNumberFormats()[0][0], 'yyyy. m. d');
});

test('ledger_add: formula_like_text_is_text — =·+·-·@로 시작하는 글은 앞에 따옴표를 붙여 글로', () => {
  const g = world();
  const sh = fullLedger(g);
  setLedger(g);
  add(g, { row: { ...ROW, 고객명: '=1+1', 단말: '-할인', 전화번호: '+82', 색상: '@x' } });
  assert.deepEqual(['고객명', '단말', '전화번호', '색상'].map((n) => at(sh, 6, n)), ["'=1+1", "'-할인", "'+82", "'@x"]);
  assert.equal(formulaAt(sh, 6, colOf('고객명')), '');
});

test('ledger_add: phone_keeps_leading_zero — 010 전화번호는 글 그대로', () => {
  const g = world();
  const sh = fullLedger(g);
  setLedger(g);
  add(g);
  const cell = sh.getRange(6, colOf('전화번호'));
  assert.equal(cell.getValue(), '010-1234-5678');
  assert.equal(cell.getDisplayValues()[0][0], '010-1234-5678');
  assert.equal(cell.getNumberFormats()[0][0], '@');
});

test('ledger_add: renamed_header_is_missing — 머리글 색상을 컬러로 바꾸면 missing, 나머지는 써요', () => {
  const g = world();
  const heads = HEADS.map((h) => (h === '색상' ? '컬러' : h));
  const sh = fullLedger(g, { heads });
  setLedger(g);
  const r = add(g);
  assert.deepEqual(plain(r.missing), ['색상']);
  assert.equal(at(sh, 6, '컬러', heads), '');
  assert.equal(at(sh, 6, '고객명', heads), '손님새');
  assert.equal(at(sh, 6, '줄', heads), RID);
});

test('ledger_add: agent_alias_columns — 대리인 연락처 값이 대리인/대표 연락처 칸에', () => {
  const g = world();
  const sh = fullLedger(g);
  setLedger(g);
  assert.deepEqual(plain(add(g).missing), []);
  assert.equal(at(sh, 6, '대리인/대표 연락처'), '010-9999-0000');
});

test('ledger_add: paren_header_matches — 부가1(…)/tv요금 머리글에 부가1/tv요금', () => {
  const g = world();
  const heads = HEADS.map((h) => (h === '대리인/대표 연락처' ? '부가1(부가 서비스)/tv요금' : h));
  const sh = fullLedger(g, { heads });
  setLedger(g);
  const row = { ...ROW, '부가1/tv요금': '부가하나' };
  delete row['대리인 연락처'];
  assert.deepEqual(plain(add(g, { row }).missing), []);
  assert.equal(at(sh, 6, '부가1(부가 서비스)/tv요금', heads), '부가하나');
});

test('ledger_add: need_col_missing_is_shape — 연결 뒤 고객명 머리글을 지우면 ledger_shape, 줄 안 씀', () => {
  const g = world();
  const sh = fullLedger(g);
  setLedger(g);
  sh.getRange(1, colOf('고객명')).setValue('');
  assert.deepEqual(add(g), { ok: false, code: 'ledger_shape', msg: '판매 장부의 칸이 약속과 달라요.', missing: ['고객명'], now: T0 });
  assert.equal(at(sh, 6, '줄'), '');
  assert.equal(g.lockHeld, false);
});

test('ledger_add: unset_is_refused — 연결 전이면 ledger_unset이고 잠금도 장부도 안 건드려요', () => {
  const g = world();
  fullLedger(g);
  const before = { lock: g.calls.lock, opened: g.openedIds.length };
  assert.deepEqual(add(g), { ok: false, code: 'ledger_unset', msg: '아직 판매 장부가 연결되지 않았어요.', now: T0 });
  assert.deepEqual({ lock: g.calls.lock, opened: g.openedIds.length }, before);
});

test('ledger_add: busy_lock_is_ledger_busy — 잠금을 못 잡으면 ledger_busy, 줄 안 씀', () => {
  const g = world();
  const sh = fullLedger(g);
  setLedger(g);
  g.setLockBusy(true);
  assert.deepEqual(add(g), { ok: false, code: 'ledger_busy', msg: '판매 장부가 바빠요. 잠깐 뒤 다시 넣어요.', now: T0 });
  assert.equal(at(sh, 6, '줄'), '');
  g.setLockBusy(false);
  assert.equal(add(g).row, 6);
});

test('ledger_add: lock_released_after_error — 장부를 못 열어도 잠금을 놓아요', () => {
  const g = world();
  fullLedger(g);
  setLedger(g);
  g.props.set('inv:ledger', JSON.stringify({ book: 'NOBOOK_abcdefghijklmnopqrstuvw', tab: TAB, at: T0 }));
  assert.equal(add(g).code, 'ledger_access');
  assert.equal(g.lockHeld, false);
  g.props.set('inv:ledger', JSON.stringify({ book: BOOK, tab: '없는탭', at: T0 }));
  assert.equal(add(g).code, 'ledger_no_tab');
  assert.equal(g.lockHeld, false);
});

test('ledger_add: verify_finds_moved_row — 쓴 뒤 줄이 밀려도 그 rid의 줄 번호로 답해요', () => {
  const g = world();
  const sh = fullLedger(g);
  setLedger(g);
  let once = false;
  g.onFlush = () => { if (!once) { once = true; sh.insertRowsAfter(1, 1); } };
  const r = add(g);
  assert.deepEqual(plain(r), { ok: true, row: 7, missing: [], already: false, now: T0 });
  assert.equal(at(sh, 7, '줄'), RID);
});

test('ledger_add: verify_lost_twice_is_busy — 쓴 줄이 두 번 다 사라지면 ledger_busy', () => {
  const g = world();
  const sh = fullLedger(g);
  setLedger(g);
  let wrote = 0;
  g.onFlush = () => { wrote++; sh.deleteRow(6); };
  assert.equal(add(g).code, 'ledger_busy');
  assert.equal(wrote, 2);
  assert.equal(g.lockHeld, false);
});

test('ledger_add: bad_rid_or_too_many_cells_is_bad_request — 모양이 틀리면 장부를 열지 않아요', () => {
  const g = world();
  fullLedger(g);
  setLedger(g);
  const before = g.openedIds.length;
  for (const rid of ['E5F6A7B8', 'e5f6a7b', 'e5f6a7b8c', 'g5f6a7b8', 7, null]) assert.equal(add(g, { rid }).code, 'bad_request', String(rid));
  const many = {};
  for (let i = 0; i < 61; i++) many['칸' + i] = '값';
  assert.equal(add(g, { row: many }).code, 'bad_request');
  for (const v of [true, 1.5, -1, 100000000, { date: '2026-13-01' }, { date: '2026-12-18', x: 1 }, [1], null]) {
    assert.equal(add(g, { row: { ...ROW, 고객명: v } }).code, 'bad_request', JSON.stringify(v));
  }
  for (const row of [null, [], 'SK', { '': '값' }]) assert.equal(add(g, { row }).code, 'bad_request', JSON.stringify(row));
  assert.equal(g.openedIds.length, before);
});
