// 판매 ② 계획 B: 출퇴근 입구의 판매 장부 쓰기(ledger_set·ledger_add·ledger_lists·vault_put·vault_get·알림 ledger_stuck)
// 기준: docs/superpowers/specs/2026-12-18-sales2-contracts.md 4장. 장부·손님 값은 모두 지어낸 것이에요.
// 실행: node --test attendance/test/f10-ledger-door.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createGas } = require('./gas-mock');
const { ADMIN, T0, TOKEN, plain, world, post } = require('./inv-world');

/* ───── 시험 도구: 가짜 시트의 식·서식·잠금 ───── */

test('도구: mock_r1c1_round_trip — 식 칸은 R1C1 글 그대로(식이 없는 칸은 진짜 구글처럼 null), setFormulaR1C1 뒤 getFormulas에 보여요', () => {
  const g = createGas({ now: T0 });
  const b = g.addBook('BOOK_tool_0123456789abcdefgh', { 탭: [['머리', '줄', '값'], ['', '', '=R[0]C[-1]*2']] }, '도구');
  const sh = b.getSheetByName('탭');
  assert.deepEqual(plain(sh.getRange(2, 1, 1, 3).getFormulasR1C1()), [[null, null, '=R[0]C[-1]*2']]);
  sh.getRange(3, 3).setFormulaR1C1('=R[-1]C');
  assert.deepEqual(plain(sh.getRange(3, 3).getFormulas()), [['=R[-1]C']]);
  sh.getRange(4, 1, 1, 2).setFormulasR1C1([['=1', '']]);
  assert.deepEqual(plain(sh.getRange(4, 1, 1, 2).getFormulasR1C1()), [['=1', null]]);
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

test('ledger_add: dates_stay_the_same_day_in_any_time_zone — 장부 파일의 시간대가 서울이 아니어도 그 장부에서 그날로 보여요', () => {
  for (const [tz, start] of [['Asia/Seoul', '2026-12-17T15:00:00.000Z'], ['America/Los_Angeles', '2026-12-18T08:00:00.000Z'], ['GMT', '2026-12-18T00:00:00.000Z']]) {
    const g = world();
    const sh = fullLedger(g);
    sh.getParent().tz = tz;
    setLedger(g);
    assert.equal(add(g).ok, true, tz);
    assert.equal(at(sh, 6, '판매일자').toISOString(), start, tz + '의 2026-12-18 0시');
  }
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

test('ledger_add: keeps_prefilled_formulas — 식이 깔린 칸은 보낸 값이 있어도 그대로(못 쓴 칸은 빠진 칸으로 알려요)', () => {
  const g = world();
  const sh = fullLedger(g);
  sh.getRange(6, colOf('단말')).setFormulaR1C1('=R[0]C[-1]&"폰"');
  setLedger(g);
  assert.deepEqual(plain(add(g).missing), ['단말']);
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

test('ledger_add: cleared_row_gets_formulas_back — 손님 줄을 칸까지 통째로 지운(Delete) 자리에 넣어도 위 줄의 번호 식·할부원금 식을 다시 깔아요', () => {
  const g = world();
  // 할부원금: 우리가 보내지 않는 식 칸. 2~4줄 손님 줄, 5~7줄은 식만 깔린 빈 줄
  const heads = HEADS.concat(['할부원금']), won = '=R[0]C[-5]*2';
  const laid = () => HEADS.map((_, i) => (i ? '' : '=ROW()-1')).concat([won]);
  const rows = [0, 1, 2].map((i) => custRow(i).concat([won])).concat([laid(), laid(), laid()]);
  const sh = ledger(g, { heads, rows }).getSheetByName(TAB);
  sh.getRange(4, colOf('판매일자')).setNumberFormat('yyyy. m. d');
  setLedger(g);
  assert.deepEqual([add(g, { rid: 'f1a2b3c4' }).row, add(g, { rid: 'f2a3b4c5' }).row], [5, 6], '식이 깔린 빈 줄에 차례로');
  // 개통실이 잘못 넣은 두 줄을 골라 Delete 키로 지워요: 값도 식도 다 없어져요
  sh.getRange(5, 1, 2, heads.length).setValues([0, 1].map(() => heads.map(() => '')));
  const laidWith = [];
  wrapRange(sh, (x) => {
    const sf = x.setFormulaR1C1.bind(x);
    x.setFormulaR1C1 = (f) => { laidWith.push(f); return sf(f); };
    return x;
  });
  const r = add(g);
  assert.deepEqual(plain(r), { ok: true, row: 5, missing: [], already: false, now: T0 }, '지운 첫 줄에 들어가요');
  assert.deepEqual([formulaAt(sh, 5, 1), formulaAt(sh, 5, colOf('할부원금', heads))], ['=ROW()-1', won], '위 줄의 식을 옮겨요');
  assert.deepEqual(laidWith, ['=ROW()-1', won], '식이 있는 칸만 옮겨요(식이 없는 칸에 빈 식을 넣지 않아요)');
  assert.deepEqual(['줄', '고객명', '전화번호', '일련번호', '매장'].map((n) => at(sh, 5, n)), [RID, '손님새', '010-1234-5678', 'SER00099', '가게하나']);
  assert.equal(sh.getRange(5, colOf('판매일자')).getNumberFormats()[0][0], 'yyyy. m. d', '서식도 위 줄에서');
  assert.equal(formulaAt(sh, 4, colOf('할부원금', heads)), won, '위 손님 줄은 그대로');
});

test('ledger_add: typed_over_formula_comes_from_rows_above — 바로 윗줄의 할부원금 식을 숫자로 덮어 썼어도 그 위 줄들의 식을 옮겨요(바로 윗줄이 빈칸인 칸은 그대로 비워요)', () => {
  const g = world();
  const heads = HEADS.concat(['할부원금', '상품권']);
  const won = '=R[0]C[-2]*10';
  const rows = RIDS.map((_, i) => custRow(i).concat([i === 3 ? 350000 : won, i === 1 || i === 2 ? '=R[0]C[-1]/100' : '']));
  const sh = ledger(g, { heads, rows }).getSheetByName(TAB);
  setLedger(g);
  assert.deepEqual([plain(add(g)).row, plain(add(g, { rid: 'f1a2b3c4' })).row], [6, 7]);
  assert.deepEqual([6, 7].map((r) => [formulaAt(sh, r, colOf('할부원금', heads)), formulaAt(sh, r, colOf('상품권', heads))]), [[won, ''], [won, '']], '다음 손님 줄도 같아요');
  assert.equal(at(sh, 5, '할부원금', heads), 350000, '덮어 쓴 줄은 그대로');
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

/* ───── ledger_lists ───── */

// '요금제' 탭: E:K 요금제 칸 7개(1번 줄 머리글), M:N 단말 짝. 값은 모두 지어낸 것(앞뒤 빈칸·같은 값·빈칸을 섞었어요)
const PLAN_ROWS = [
  ['메모', '', '', '', '5G', 'LTE', '부가', '보험', '결합', '인터넷', 'TV', '', '단말', '짧은 이름'],
  ['ㄱ', '', '', '', ' 요금A ', '요금L', '부가1', '보험1', '결합1', '인터넷1', 'TV1', '', 'MODEL-A', '모델가'],
  ['', '', '', '', '요금B', '', '부가2', '', '', '', '', '', ' MODEL-B ', ''],
  ['', '', '', '', '요금A', '요금L', '', '', '', '', '', '', '', '무시'],
  ['', '', '', '', '', '요금M', '', '', '', '', '', '', 'MODEL-C', '모델다'],
];
// '계산' 탭: B:C 통신사·대리점(같은 짝·한쪽 빈칸을 섞었어요)
const CALC_ROWS = [['', '통신사', '대리점'], ['', 'SK', 'AB'], ['', 'SK', 'AB'], ['', 'KT', ''], ['', 'KT', 'CD'], ['', 'LG', 'EF'], ['', '', 'GH']];
const LISTS = {
  plans: {
    heads: ['5G', 'LTE', '부가', '보험', '결합', '인터넷', 'TV'],
    cols: [['요금A', '요금B'], ['요금L', '요금M'], ['부가1', '부가2'], ['보험1'], ['결합1'], ['인터넷1'], ['TV1']],
  },
  devices: [['MODEL-A', '모델가'], ['MODEL-B', ''], ['MODEL-C', '모델다']],
  agencies: [['SK', 'AB'], ['KT', 'CD'], ['LG', 'EF']],
};
// 접수 탭(TAB)·'요금제'·'계산'·'직원목록'이 있는 장부를 만들고 연결해요 → 장부 객체
function listsBook(g, { plan = PLAN_ROWS, calc = CALC_ROWS } = {}) {
  const tabs = { [TAB]: [HEADS].concat(RIDS.map((_, i) => custRow(i))), 직원목록: [['이름'], ['직원가']] };
  if (plan) tabs.요금제 = plan;
  if (calc) tabs.계산 = calc;
  const b = g.addBook(BOOK, tabs, '시험 판매 장부');
  assert.equal(setLedger(g).ok, true);
  return b;
}
// 장부의 탭을 찾고 읽은 것을 적어요 → {asked: 찾은 탭 이름, read: 칸을 읽은 탭 이름}
function spyTabs(b) {
  const seen = { asked: [], read: [] };
  for (const sh of b.getSheets()) {
    for (const k of ['getRange', 'getDataRange', 'getRangeList']) {
      const f = sh[k].bind(sh);
      sh[k] = (...a) => { seen.read.push(sh.name); return f(...a); };
    }
  }
  const find = b.getSheetByName;
  b.getSheetByName = (n) => { seen.asked.push(n); return find(n); };
  return seen;
}
const lists = (g, over = {}) => post(g, 'ledger_lists', {}, over);

test('ledger_lists: lists_reads_only_named_ranges — 요금제·계산 탭만 찾고 읽어요(접수 탭·직원목록은 0)', () => {
  const g = world();
  const seen = spyTabs(listsBook(g));
  assert.equal(lists(g).ok, true);
  assert.deepEqual([...new Set(seen.asked)].sort(), ['계산', '요금제']);
  assert.deepEqual([...new Set(seen.read)].sort(), ['계산', '요금제']);
  assert.equal(seen.read.filter((n) => n === TAB || n === '직원목록').length, 0);
});

test('ledger_lists: lists_plans_heads_and_distinct — 칸마다 머리글과 빈칸 아닌 값(앞뒤 빈칸 뺌, 같은 값은 처음 것)', () => {
  const g = world();
  listsBook(g);
  const r = lists(g);
  assert.deepEqual(plain(r.lists.plans), LISTS.plans);
  assert.deepEqual(plain(r), { ok: true, lists: LISTS, at: T0, now: T0 });
});

test('ledger_lists: lists_devices_pairs — M이 빈칸이 아닌 줄의 [M, N]', () => {
  const g = world();
  listsBook(g);
  assert.deepEqual(plain(lists(g).lists.devices), LISTS.devices);
});

test('ledger_lists: lists_agencies_pairs_dedup — 둘 다 빈칸이 아닌 [B, C], 같은 짝은 처음 것', () => {
  const g = world();
  listsBook(g);
  assert.deepEqual(plain(lists(g).lists.agencies), LISTS.agencies);
});

test('ledger_lists: lists_missing_tab_is_empty — 탭이 없으면 그 목록만 비어요, 연결 전이면 ledger_unset', () => {
  const g = world();
  assert.deepEqual(plain(lists(g)), { ok: false, code: 'ledger_unset', msg: '아직 판매 장부가 연결되지 않았어요.', now: T0 });
  listsBook(g, { calc: null });
  assert.deepEqual(plain(lists(g).lists), { ...LISTS, agencies: [] });
  const h = world();
  listsBook(h, { plan: null });
  assert.deepEqual(plain(lists(h).lists), { plans: { heads: [], cols: [] }, devices: [], agencies: LISTS.agencies });
  // 칸이 K까지 안 되는 '요금제'도 머리글·칸은 일곱이에요
  const k = world();
  listsBook(k, { plan: [['', '', '', '', '5G', 'LTE'], ['', '', '', '', '요금A', '']] });
  assert.deepEqual(plain(lists(k).lists.plans), { heads: ['5G', 'LTE', '', '', '', '', ''], cols: [['요금A'], [], [], [], [], [], []] });
  assert.deepEqual(plain(lists(k).lists.devices), []);
});

test('ledger_lists: lists_caps_1000_and_60_chars — 한 목록 1,000개, 한 값 60자(자른 뒤 같은 값은 하나)', () => {
  const g = world();
  const long = 'ㄱ'.repeat(80);
  const plan = [['', '', '', '', 'ㅎ'.repeat(70), 'LTE', '', '', '', '', '', '', '단말', '짧은']];
  plan.push(['', '', '', '', long, '', '', '', '', '', '', '', long, long]);
  plan.push(['', '', '', '', 'ㄱ'.repeat(65), '', '', '', '', '', '', '', '', '']);
  for (let i = 0; i < 1005; i++) plan.push(['', '', '', '', 'P' + i, '', '', '', '', '', '', '', 'M' + i, 'm' + i]);
  const calc = [['', '통신사', '대리점']];
  for (let i = 0; i < 1005; i++) calc.push(['', 'SK', 'A' + i]);
  listsBook(g, { plan, calc });
  const l = plain(lists(g).lists);
  assert.equal(l.plans.heads[0], 'ㅎ'.repeat(60));
  assert.equal(l.plans.cols[0].length, 1000);
  assert.deepEqual(l.plans.cols[0].slice(0, 2), ['ㄱ'.repeat(60), 'P0']);
  assert.equal(l.plans.cols[0][999], 'P998');
  assert.equal(l.devices.length, 1000);
  assert.deepEqual(l.devices[0], ['ㄱ'.repeat(60), 'ㄱ'.repeat(60)]);
  assert.equal(l.agencies.length, 1000);
  assert.deepEqual(l.agencies[999], ['SK', 'A999']);
});

/* ───── vault_put · vault_get ───── */

const K1 = Buffer.alloc(32, 1).toString('base64');
const K2 = Buffer.alloc(32, 2).toString('base64');
const vput = (g, k, over = {}) => post(g, 'vault_put', { k }, over);
const vget = (g, admin_pin = ADMIN, over = {}) => post(g, 'vault_get', { admin_pin }, over);

test('vault_put: vault_put_once — 없으면 맡겨요(속성 inv:vault), 기록에 열쇠가 없어요, 판 번호가 있어야 해요', () => {
  const g = world();
  const lines = [];
  const keep = (...a) => lines.push(a.join(' '));
  g.gs.console = { log: keep, info: keep, warn: keep, error: keep };
  assert.deepEqual(plain(vput(g, K1)), { ok: true, stored: true, now: T0 });
  assert.equal(g.props.get('inv:vault'), K1);
  assert.equal(lines.join('\n').includes(K1), false);
  assert.equal(vput(g, K1, { epoch: undefined }).code, 'bad_request');
});

test('vault_put: vault_put_same_ok — 같은 열쇠를 다시 맡겨도 그대로예요', () => {
  const g = world();
  assert.equal(vput(g, K1).stored, true);
  assert.deepEqual(plain(vput(g, K1)), { ok: true, stored: true, now: T0 });
  assert.equal(g.props.get('inv:vault'), K1);
});

test('vault_put: vault_put_other_is_vault_exists — 다른 열쇠는 vault_exists, 맡긴 것은 그대로', () => {
  const g = world();
  vput(g, K1);
  assert.deepEqual(plain(vput(g, K2)), { ok: false, code: 'vault_exists', msg: '이미 다른 열쇠가 맡겨져 있어요.', now: T0 });
  assert.equal(g.props.get('inv:vault'), K1);
});

test('vault_put: vault_put_replace_with_admin — 다른 열쇠도 관리자 비밀번호가 맞으면 바꿔 맡기고 옛 열쇠는 inv:vault_old에 둬요', () => {
  const g = world();
  vput(g, K1);
  const bad = post(g, 'vault_put', { k: K2, admin_pin: '111111' });
  assert.equal(bad.code, 'bad_admin_pin');
  assert.equal(g.props.get('inv:vault'), K1);
  assert.equal(g.props.has('inv:vault_old'), false);
  assert.deepEqual(plain(post(g, 'vault_put', { k: K2, admin_pin: ADMIN })), { ok: true, stored: true, replaced: true, now: T0 });
  assert.equal(g.props.get('inv:vault'), K2);
  assert.equal(g.props.get('inv:vault_old'), JSON.stringify([K1]));
  // 같은 열쇠는 비밀번호와 상관없이 그대로예요.
  assert.deepEqual(plain(post(g, 'vault_put', { k: K2, admin_pin: ADMIN })), { ok: true, stored: true, now: T0 });
  assert.deepEqual(plain(vput(g, K2)), { ok: true, stored: true, now: T0 });
  assert.equal(vput(g, K1).code, 'vault_exists');
  assert.equal(vget(g).k, K2);
});

const KN = (n) => Buffer.alloc(32, n).toString('base64');

test('vault_put: vault_old_keeps_every_key — 바꿔 맡길 때마다 옛 열쇠를 쌓아요(새것 먼저, 같은 것은 한 번, 10벌까지). 처음 열쇠를 잃지 않아요(새 눈 I2)', () => {
  const g = world();
  vput(g, K1);
  const swap = (k) => post(g, 'vault_put', { k, admin_pin: ADMIN });
  assert.equal(swap(K2).replaced, true);
  assert.equal(swap(KN(3)).replaced, true);
  assert.equal(g.props.get('inv:vault_old'), JSON.stringify([K2, K1]));
  assert.deepEqual(plain(vget(g)), { ok: true, k: KN(3), old: [K2, K1], now: T0 });
  // 옛 열쇠로 다시 바꾸면 그 열쇠는 옛 목록에서 빠지고, 밀려난 것이 맨 앞이에요.
  assert.equal(swap(K1).replaced, true);
  assert.equal(g.props.get('inv:vault'), K1);
  assert.equal(g.props.get('inv:vault_old'), JSON.stringify([KN(3), K2]));
  for (let n = 4; n <= 16; n += 1) swap(KN(n));
  const old = JSON.parse(g.props.get('inv:vault_old'));
  assert.equal(old.length, 10);
  assert.equal(old[0], KN(15));
  assert.equal(g.props.get('inv:vault'), KN(16));
});

test('vault_put: vault_old_reads_one_key_text — 예전 모양(열쇠 한 벌 글)도 읽고 목록으로 바꿔 둬요', () => {
  const g = world();
  vput(g, K2);
  g.props.set('inv:vault_old', K1);
  assert.deepEqual(plain(vget(g)), { ok: true, k: K2, old: [K1], now: T0 });
  assert.equal(post(g, 'vault_put', { k: KN(3), admin_pin: ADMIN }).replaced, true);
  assert.equal(g.props.get('inv:vault_old'), JSON.stringify([K2, K1]));
  g.props.set('inv:vault_old', '{깨진');
  assert.deepEqual(plain(vget(g)), { ok: true, k: KN(3), now: T0 });
});

test('vault_put: vault_put_bad_size — 32바이트 base64(44자)가 아니면 bad_request', () => {
  const g = world();
  const bad = [Buffer.alloc(31, 1).toString('base64'), Buffer.alloc(33, 1).toString('base64'), K1 + 'A', K1.slice(0, 43), '!'.repeat(43) + '=', '', 7, null, undefined];
  for (const k of bad) assert.equal(vput(g, k).code, 'bad_request', String(k));
  assert.equal(g.props.has('inv:vault'), false);
});

test('vault_get: vault_get_needs_admin_pin — 틀리면 bad_admin_pin(관리자 틀림으로 세요), 맞으면 맡긴 열쇠', () => {
  const g = world();
  vput(g, K1);
  const r = vget(g, '111111');
  assert.equal(r.code, 'bad_admin_pin');
  assert.equal(r.k, undefined);
  assert.equal(JSON.parse(g.props.get('inv:fa')).n, 1);
  assert.equal(post(g, 'vault_get', {}).code, 'bad_request');
  assert.deepEqual(plain(vget(g)), { ok: true, k: K1, now: T0 });
});

test('vault_get: vault_get_none_is_no_vault — 맡긴 것이 없으면 no_vault', () => {
  const g = world();
  assert.deepEqual(plain(vget(g)), { ok: false, code: 'no_vault', msg: '맡긴 열쇠가 없어요.', now: T0 });
});

test('vault_get: vault_get_without_epoch_ok — 판 번호 없이도, 지금 재고 서버가 아닌 PC도 받아요(되살리기)', () => {
  const g = world();
  vput(g, K1);
  assert.equal(vget(g, ADMIN, { epoch: undefined }).k, K1);
  assert.equal(vget(g, ADMIN, { epoch: undefined, server: '0c'.repeat(16) }).k, K1);
  assert.equal(vput(g, K1, { server: '0c'.repeat(16) }).code, 'not_active');
});

/* ───── 알림 ledger_stuck ───── */

function tgOn(g) {
  g.gs.setSetting_('텔레그램토큰', TOKEN);
  g.gs.setSetting_('텔레그램채팅ID', '555');
  g.gs.setSetting_('텔레그램봇', 'goodphone_test_bot');
  g.gs.MEMO_ = {};
}
// → 입구가 사장님 채팅으로 보낸 글의 본문 줄만
const invTexts = (g) => g.tg.sent.filter((m) => String(m.chat_id) === '555').map((m) => m.text.split('\n')[2]).filter((t) => /\(코드: [a-z_]+\)$/.test(t));

test('alert: ledger_stuck_alert_text_and_cap — n건 글(약속 4-6), 하루 세 번까지', () => {
  const g = world();
  tgOn(g);
  const stuck = (n) => post(g, 'alert', { code: 'ledger_stuck', n });
  assert.equal(stuck(2).sent, true);
  assert.deepEqual(invTexts(g), ['판매 접수: 장부에 10분 넘게 못 넣은 접수가 2건 있어요. 재고 PC [접수]를 봐 주세요. (코드: ledger_stuck)']);
  assert.equal(stuck(3).sent, true);
  assert.equal(stuck(4).sent, true);
  assert.equal(stuck(5).sent, false);
  assert.equal(invTexts(g).length, 3);
  assert.equal(post(g, 'alert', { code: 'ledger_stuck' }).code, 'bad_request');
  g.setNow(T0 + 10 * 3600000 + 60000); // 다음 날 00:01(한국)
  assert.equal(stuck(1).sent, true);
});

/* ───── 마지막 점검 고치기(계획 B): 진짜 시트에서 생길 수 있는 일 ───── */

// 시트의 getRange를 감싸 돌려받은 칸을 손볼 수 있게 해요(test 안에서만)
function wrapRange(sh, fn) {
  const orig = sh.getRange.bind(sh);
  sh.getRange = (...a) => fn(orig(...a), a);
}
// 진짜 시트처럼 '자동' 서식 칸의 getNumberFormats가 '0.###############'을 돌려줘요
const AUTO_FMT = '0.###############';

test('ledger_add: partial_write_retry_completes_row — 중간에 실패하면 B칸엔 넣는 중 표시만, 그 사이 다른 접수는 아래로, 다시 넣으면 그 줄을 끝까지 채워요', () => {
  const g = world();
  const sh = fullLedger(g);
  setLedger(g);
  const row = { ...ROW };
  delete row.단말; // 칸 조각을 둘로(3~6, 8~12)
  let failOnce = true;
  wrapRange(sh, (x, [r, c]) => {
    if (failOnce && r === 6 && c === colOf('색상')) x.setValues = () => { failOnce = false; throw new Error('Service Spreadsheets timed out'); };
    return x;
  });
  assert.equal(add(g, { row }).code, 'ledger_busy');
  assert.equal(g.lockHeld, false);
  assert.equal(at(sh, 6, '줄'), '~' + RID, '다 쓰기 전엔 줄 번호가 아니라 넣는 중 표시');
  assert.equal(add(g, { row }, { req: crypto.randomUUID() }).already, false, '반쯤 쓴 줄을 이미 넣은 것으로 답하지 않아요');
  // 그 사이 다른 접수가 오면(서버는 접수마다 따로 다시 보내요) 반쯤 쓴 줄은 건드리지 않고 아래에
  const h = world();
  const s2 = fullLedger(h);
  setLedger(h);
  failOnce = true;
  wrapRange(s2, (x, [r, c]) => {
    if (failOnce && r === 6 && c === colOf('색상')) x.setValues = () => { failOnce = false; throw new Error('Service Spreadsheets timed out'); };
    return x;
  });
  assert.equal(add(h, { row }).ok, false);
  assert.equal(add(h, { rid: 'f6a7b8c9', row: { ...row, 고객명: '손님옆' } }).row, 7);
  const r = add(h, { row });
  assert.deepEqual(plain(r), { ok: true, row: 6, missing: [], already: false, now: T0 });
  assert.deepEqual([at(s2, 6, '줄'), at(s2, 6, '고객명'), at(s2, 6, '색상'), at(s2, 6, '일련번호'), at(s2, 6, '매장')], [RID, '손님새', '블랙', 'SER00099', '가게하나']);
  assert.deepEqual([at(s2, 7, '줄'), at(s2, 7, '고객명'), at(s2, 8, '고객명')], ['f6a7b8c9', '손님옆', '']);
});

test('ledger_add: taken_row_below_last_b_is_skipped — B칸이 빈 손으로 친 줄은 덮지 않고 그 아래에 써요', () => {
  const g = world();
  const sh = fullLedger(g);
  sh.getRange(6, colOf('고객명')).setValue('손님손');
  sh.getRange(6, colOf('매장')).setValue('가게둘');
  setLedger(g);
  const r = add(g);
  assert.equal(r.row, 7);
  assert.deepEqual([at(sh, 6, '고객명'), at(sh, 6, '매장'), at(sh, 6, '줄')], ['손님손', '가게둘', '']);
  assert.deepEqual([at(sh, 7, '고객명'), at(sh, 7, '줄')], ['손님새', RID]);
  // 체크칸의 거짓(false)만 있는 줄은 빈 줄이에요
  const h = world();
  const s2 = fullLedger(h);
  s2.getRange(6, colOf('대리인/대표 연락처')).setValue(false);
  setLedger(h);
  assert.equal(add(h).row, 6);
});

test('ledger_add: sheet_error_hides_book_id — 시트 오류는 ledger_busy, 기록에 장부 번호가 없어요(넣기·연결·목록)', () => {
  const g = world();
  const b = listsBook(g);
  const lines = [];
  const keep = (...a) => lines.push(a.join(' '));
  g.gs.console = { log: keep, info: keep, warn: keep, error: keep };
  const boom = () => { throw new Error('Service Spreadsheets failed while accessing document with id ' + BOOK + '.'); };
  for (const sh of b.getSheets()) wrapRange(sh, boom);
  const r = add(g);
  assert.equal(r.code, 'ledger_busy');
  assert.equal(g.lockHeld, false);
  assert.equal(lists(g).code, 'ledger_busy');
  assert.equal(setLedger(g).code, 'ledger_busy');
  assert.ok(lines.length >= 3, '무슨 일인지는 남겨요');
  assert.equal(lines.join('\n').includes(BOOK), false);
});

test('ledger_add: number_formats_untouched_except_text — 글 칸만 @로 바꾸고 숫자·날짜 칸 서식은 건드리지 않아요', () => {
  const g = world();
  const sh = fullLedger(g); // 6줄은 A칸 번호 식만 있는 빈 줄(위 줄 복사 없음)
  sh.getRange(6, 1, 1, HEADS.length).setNumberFormat(''); // 6줄 서식은 자동
  setLedger(g);
  wrapRange(sh, (x) => {
    const gf = x.getNumberFormats.bind(x);
    x.getNumberFormats = () => gf().map((row) => row.map((f) => f || AUTO_FMT));
    return x;
  });
  assert.equal(add(g).row, 6);
  const fmtAt = (name) => sh.fmt(6, colOf(name));
  assert.equal(fmtAt('판매일자'), '', '날짜 칸 서식은 그대로(자동)');
  assert.equal(fmtAt('고객명'), '@');
  assert.equal(sh.fmt(6, 2), '@');
});

test('ledger_add: copy_skips_columns_we_write — 위 줄을 복사할 때 우리가 쓸 칸에는 그 줄의 식을 옮기지 않아요', () => {
  const g = world();
  const heads = HEADS.concat(['새칸']);
  const sh = ledger(g, { heads }).getSheetByName(TAB);
  sh.getRange(5, colOf('색상')).setValue('=1+1'); // 앞 손님 칸에 손으로 친 식
  sh.getRange(5, colOf('새칸', heads)).setValue('=R[0]C[-1]&"값"'); // 1-3 표에 없는 이름이어도 값이 오면 우리가 쓸 칸이에요
  setLedger(g);
  assert.deepEqual(plain(add(g, { row: { ...ROW, 새칸: '값새' } })), { ok: true, row: 6, missing: [], already: false, now: T0 });
  assert.equal(at(sh, 6, '색상'), '블랙');
  assert.equal(at(sh, 6, '새칸', heads), '값새');
  assert.equal(formulaAt(sh, 6, 1), '=ROW()-1', '번호 식은 옮겨요');
  assert.equal(at(sh, 5, '색상'), '=1+1');
});

test('ledger_add: copy_moves_only_laid_formulas — 위 줄에서는 식 칸의 식만 옮겨요. 앞 손님 줄에 손으로 친 식(값이 안 온 판매사 칸 · 개통실 칸 · 숫자뿐인 식)은 새 손님 줄에 안 들어가요', () => {
  // 설계 5-1의 칸 묶음: 판매사 칸(통신사~현금가 · 이체) · 식 칸(번호 · 할부원금 · 모델명 · 요금제단가) · 개통실 칸 아홉, 그리고 어느 묶음에도 없는 칸(덤)
  const office = ['접수시간', '메모시간', '결합선약', '개통시간', '검수', '계좌확인', '추입확인', '유선RB', '유선마진'];
  const heads = ['번호', '줄', '통신사', '고객명', '단말', '일련번호', '매장', '판매일자', '출고가', '공통지원금', '현금가', '할부원금', '이체', '모델명', '덤', '요금제단가'].concat(office);
  const laid = { 번호: '=ROW()-1', 할부원금: '=R[0]C[-3]-R[0]C[-2]-R[0]C[-1]', 모델명: '=R[0]C[-11]&R[0]C[-9]', 요금제단가: '=기본단가*2' }; // 기본단가: 이름 붙인 칸
  // 앞 손님 줄에 손으로 친 식: 숫자뿐인 것과 다른 칸을 가리키는 것
  const nums = { 이체: '=50000+30000', 유선마진: '=120000-20000', 덤: '=3000*2' };
  const refs = { 현금가: '=R[0]C[-2]-R[0]C[-1]' };
  office.forEach((n) => { refs[n] = '=R[0]C[-1]&"값"'; });
  const line = (o) => heads.map((h) => (h in o ? o[h] : ''));
  const cust = (rid, typed) => line({ 줄: rid, 통신사: 'SK', 고객명: '손님앞', 단말: '단말가', 일련번호: 'SER00001', 매장: '가게하나', 판매일자: '2026-12-01', ...laid, ...typed });
  const wired = { 통신사: 'SK', 고객명: '손님새', 단말: '단말나', 매장: '가게하나', 판매일자: { date: '2026-12-18' } }; // 유선은 출고가~현금가가 안 와요
  const mobile = { ...wired, 일련번호: 'SER00099', 출고가: 1000000, 공통지원금: 0, 현금가: 0 }; // 0원인 이체는 안 와요
  // 4줄부터 차례로 넣고, 새 줄마다 줄 번호 · 식 칸의 식 · 보낸 값만 있는지 줄 전체를 봐요
  const check = (typed, below, sent) => {
    const g = world();
    const rows = [cust(RIDS[0], {}), cust(RIDS[1], typed)].concat(below);
    const sh = ledger(g, { heads, rows }).getSheetByName(TAB);
    const rowAt = (r) => plain(sh.getRange(r, 1, 1, heads.length).getValues()[0]);
    sh.maxRows = rows.length + 1;
    setLedger(g);
    sent.forEach((row, i) => {
      const rid = 'e5f6a7b' + i;
      assert.deepEqual(plain(add(g, { rid, row })), { ok: true, row: 4 + i, missing: [], already: false, now: T0 });
      assert.deepEqual(rowAt(4 + i), line({ 줄: rid, ...laid, ...row, 판매일자: '2026-12-17T15:00:00.000Z' }));
    });
    assert.deepEqual(rowAt(3), rows[1], '앞 손님 줄은 그대로');
  };
  // 표 끝: 넣은 줄이 다음 줄의 위 줄이 되니 이어서 넣어 봐요
  check(nums, [], [mobile, wired, { ...mobile, 이체: 40000 }]);
  check(refs, [], [wired, mobile]);
  // Delete 키로 통째로 비운 줄(그 아래는 식만 깔린 빈 줄)
  check(nums, [line({}), line(laid)], [mobile]);
  check(refs, [line({}), line(laid)], [wired]);
});

/* ───── 리뷰 고치기(u13): 줄을 고른 뒤 밀림 · 옮겨 간 줄 · 다시 보낼 때 빠진 칸 · 식 칸 · 반쯤 친 줄 ───── */

// 넣을 줄의 식을 읽는 순간(줄을 고른 뒤, 쓰기 전)에 fn(그 줄 번호)을 불러요. 개통실이 그사이 줄을 끼우거나 지우는 것. times번까지
function onPick(sh, fn, times = 1) {
  let left = times;
  wrapRange(sh, (x, [, c, nr, nc]) => {
    if (c === 1 && nr === 1 && nc === HEADS.length) {
      const f = x.getFormulasR1C1.bind(x);
      x.getFormulasR1C1 = () => { if (left > 0) { left--; fn(x.r); } return f(); };
    }
    return x;
  });
}
// B칸 전체(2번 줄부터)
const bCol = (sh) => sh.getRange(2, 2, sh.getLastRow() - 1, 1).getValues().map((r) => String(r[0]));
// 손님 줄 i(지어낸 RIDS[i])가 아직 제 값 그대로인지: B칸으로 찾은 줄의 고객명
const custName = (sh, i) => at(sh, bCol(sh).indexOf(RIDS[i]) + 2, '고객명');

test('ledger_add: row_inserted_after_pick_restarts — 줄을 고른 뒤 위에 줄이 끼워지면 다시 골라서 앞 손님 줄을 덮지 않아요', () => {
  const g = world();
  const sh = fullLedger(g);
  setLedger(g);
  onPick(sh, () => sh.insertRowsAfter(1, 1));
  const r = add(g);
  assert.deepEqual(plain(r), { ok: true, row: 7, missing: [], already: false, now: T0 });
  assert.deepEqual([at(sh, 6, '줄'), at(sh, 6, '고객명')], [RIDS[3], '손님3'], '앞 손님 줄은 그대로');
  assert.deepEqual([at(sh, 7, '줄'), at(sh, 7, '고객명')], [RID, '손님새']);
});

test('ledger_add: row_deleted_after_pick_restarts — 줄을 고른 뒤 위 줄이 지워지면(마감으로 옮김) 빈 줄 없이 바로 아래에 써요', () => {
  const g = world();
  const sh = fullLedger(g);
  setLedger(g);
  onPick(sh, () => sh.deleteRow(3));
  assert.equal(add(g).row, 5);
  assert.deepEqual([at(sh, 4, '줄'), at(sh, 5, '줄'), at(sh, 5, '고객명')], [RIDS[3], RID, '손님새']);
});

test('ledger_add: shifting_every_time_is_busy — 고를 때마다 줄이 밀리면 몇 번만 다시 해 보고 ledger_busy, 아무 줄도 안 건드려요', () => {
  const g = world();
  const sh = fullLedger(g);
  setLedger(g);
  let picks = 0;
  onPick(sh, () => { picks++; sh.insertRowsAfter(1, 1); }, Infinity);
  assert.equal(add(g).code, 'ledger_busy');
  assert.ok(picks >= 2 && picks <= 6, '다시 고르는 횟수에 끝이 있어요: ' + picks);
  assert.equal(g.lockHeld, false);
  assert.deepEqual(bCol(sh).filter((v) => v.includes(RID)), [], '줄 번호도 넣는 중 표시도 없어요');
  assert.deepEqual(RIDS.map((_, i) => custName(sh, i)), ['손님0', '손님1', '손님2', '손님3']);
});

test('ledger_add: stamp_on_shifted_row_is_undone — 줄 번호를 쓰는 순간 줄이 밀려 남의 줄에 찍히면 지우고, 넣는 중 표시가 있는 우리 줄에 다시 찍어요', () => {
  const g = world();
  const sh = fullLedger(g);
  setLedger(g);
  let once = true;
  wrapRange(sh, (x, [, c, nr]) => {
    if (c === 2 && nr === undefined) {
      const sv = x.setValue.bind(x);
      x.setValue = (v) => { if (once && v === RID) { once = false; sh.insertRowsAfter(1, 1); } return sv(v); };
    }
    return x;
  });
  const r = add(g);
  assert.deepEqual(plain(r), { ok: true, row: 7, missing: [], already: false, now: T0 });
  assert.deepEqual([at(sh, 7, '줄'), at(sh, 7, '고객명'), at(sh, 7, '일련번호')], [RID, '손님새', 'SER00099']);
  assert.equal(at(sh, 6, '고객명'), '손님3', '앞 손님 줄 값은 그대로');
  assert.notEqual(at(sh, 6, '줄'), RID, '남의 줄에 찍힌 줄 번호는 지워요');
  assert.deepEqual(bCol(sh).filter((v) => v.includes(RID)), [RID], '줄 번호는 한 곳, 넣는 중 표시는 없어요');
});

test('ledger_add: moved_out_row_stays_already — 넣은 줄을 개통실이 마감으로 옮긴 뒤 같은 rid가 다시 와도 줄을 또 만들지 않아요', () => {
  const g = world();
  const sh = fullLedger(g);
  setLedger(g);
  const first = add(g, { row: { ...ROW, 없는칸: '값' } });
  assert.deepEqual(plain(first.missing), ['없는칸']);
  sh.deleteRow(6); // 마감장부로 옮김
  const opened = g.openedIds.length;
  assert.deepEqual(plain(add(g, { row: { ...ROW, 없는칸: '값' } })), { ok: true, row: 6, missing: ['없는칸'], already: true, now: T0 });
  assert.equal(g.openedIds.length, opened, '장부를 열지 않고 답해요');
  assert.deepEqual(bCol(sh).filter((v) => v.includes(RID)), []);
  assert.equal(at(sh, 6, '고객명'), '');
});

test('ledger_add: sent_list_bounded — 넣은 줄 기록은 새것 몇백 개만, 속성 한 칸 9KB보다 한참 작아요(깨진 값은 빈 것으로)', () => {
  const g = world();
  fullLedger(g);
  setLedger(g);
  const key = 'inv:ledger_sent';
  const old = Array.from({ length: 600 }, (_, i) => ['a' + i.toString(16).padStart(7, '0'), 100 + i, i % 50 ? [] : ['대리인 주민번호', '부가3/2세탑요금제']]);
  g.props.set(key, JSON.stringify(old));
  assert.equal(add(g).already, false);
  const list = JSON.parse(g.props.get(key));
  assert.ok(list.length >= 200 && list.length <= 500, String(list.length));
  assert.deepEqual(list[list.length - 1].slice(0, 2), [RID, 6], '새것이 맨 뒤');
  assert.equal(list[list.length - 2][0], old[599][0], '오래된 것부터 빠져요');
  assert.ok(Buffer.byteLength(g.props.get(key)) <= 8000, String(Buffer.byteLength(g.props.get(key))));
  // 목록에 있는 rid는 장부를 보지 않고 그 답
  assert.deepEqual(plain(add(g, { rid: old[599][0] })), { ok: true, row: 699, missing: [], already: true, now: T0 });
  // 깨진 값이면 빈 목록으로 보고 장부의 B칸으로 판단해요
  g.props.set(key, '{깨진');
  assert.deepEqual(plain(add(g)), { ok: true, row: 6, missing: [], already: true, now: T0 });
  assert.deepEqual(JSON.parse(g.props.get(key)), [[RID, 6]]);
});

test('ledger_add: already_keeps_missing — 장부 B칸에서 찾은 already도 처음과 같은 빠진 칸을 답해요', () => {
  const g = world();
  const sh = fullLedger(g);
  sh.getRange(6, colOf('단말')).setFormulaR1C1('=R[0]C[-1]&"폰"');
  setLedger(g);
  const row = { ...ROW, 없는칸: '값' };
  const first = add(g, { row });
  assert.deepEqual(plain(first.missing), ['단말', '없는칸'], '보낸 이름 차례대로');
  g.props.delete('inv:ledger_sent'); // 기록이 생기기 전에 넣은 줄
  assert.deepEqual(plain(add(g, { row })), { ok: true, row: 6, missing: plain(first.missing), already: true, now: T0 });
});

test('ledger_add: formula_cells_are_missing — 식이 깔려 있어 못 쓴 칸도 빠진 칸으로 알려요', () => {
  const g = world();
  const sh = fullLedger(g);
  sh.getRange(6, colOf('색상')).setFormulaR1C1('=R[0]C[-1]');
  setLedger(g);
  const r = add(g);
  assert.deepEqual(plain(r.missing), ['색상']);
  assert.equal(formulaAt(sh, 6, colOf('색상')), '=R[0]C[-1]');
  assert.equal(at(sh, 6, '고객명'), '손님새');
});

test('ledger_add: half_typed_row_with_same_values_is_skipped — 개통실이 치다 만 줄은 값이 우리 것과 같아도 덮지 않아요', () => {
  const g = world();
  const sh = fullLedger(g);
  sh.getRange(6, colOf('통신사')).setValue('SK');
  sh.getRange(6, colOf('매장')).setValue('가게하나');
  setLedger(g);
  assert.equal(add(g).row, 7);
  assert.deepEqual([at(sh, 6, '줄'), at(sh, 6, '고객명'), at(sh, 6, '통신사')], ['', '', 'SK']);
  assert.deepEqual([at(sh, 7, '줄'), at(sh, 7, '고객명')], [RID, '손님새']);
});
