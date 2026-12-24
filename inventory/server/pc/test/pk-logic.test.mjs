// 폰클 들여오기·대량입고 파일 화면의 글 만들기(설계 2-8·4-3). 시험 값은 모두 지어낸 것이에요.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  pkSkipRows, pkHeadline, pkBadRowText, pkFileError, pkChoicesBody, pkCanCommit, pkAskText, pkDoneText,
  pkImportCells, fileNameOf, bytesToBase64, pkNoModelText, pkListNote, pkGotPick,
} from '../pk-logic.js';
import { menuFor, tabsFor, eventText } from '../logic.js';

const SKIPPED = { gone: 3, status: 0, bad_number: 1, bad_row: 2, dup_in_file: 0, live: 5, known_out: 1, no_place: 0 };

test('pkSkipRows: 건너뜀 이유를 정해진 차례로, 0인 것은 빼요', () => {
  assert.deepEqual(pkSkipRows(SKIPPED), [
    ['판매·반품·분실로 나간 줄', 3],
    ['번호 모양이 맞지 않는 줄', 1],
    ['빈 칸이나 맞지 않는 값이 있는 줄', 2],
    ['이미 있는 폰', 5],
    ['우리 서버에서 판매·반품·분실로 나간 폰', 1],
  ]);
  assert.deepEqual(pkSkipRows({ status: 2, dup_in_file: 1, no_place: 4 }), [
    ['현황이 입고·출고·회수가 아닌 줄', 2],
    ['파일 안에서 겹친 줄', 1],
    ['들여오지 않음을 고른 줄', 4],
  ]);
  assert.deepEqual(pkSkipRows(null), []);
});

test('pkHeadline: 들어갈 폰 · 묶음 · 건너뜀 합', () => {
  assert.equal(pkHeadline({ add: 120, batches: 7, skipped: SKIPPED }), '들어갈 폰 120대 · 묶음 7개 · 건너뜀 12대');
  assert.equal(pkHeadline({ add: 0, batches: 0, skipped: {} }), '들어갈 폰 0대 · 묶음 0개 · 건너뜀 0대');
});

test('pkBadRowText: 줄 번호와 이유', () => {
  assert.equal(pkBadRowText({ row: 12, reason: 'bad_number' }), '12번 줄: 번호 모양이 맞지 않아요');
  assert.equal(pkBadRowText({ row: 40, reason: 'bad_row', field: '입고가' }), '40번 줄: 입고가 칸이 비었거나 맞지 않아요');
  assert.equal(pkBadRowText({ row: 7, reason: 'bad_row' }), '7번 줄: 값이 맞지 않아요');
});

test('pkFileError: 파일 오류 글(400 pk_file reason)', () => {
  const e = reason => ({ status: 400, code: 'pk_file', reason, message: '폰클 [엑셀다운로드] 파일을 확인해 주세요' });
  assert.equal(pkFileError(e('not_xlsx')), '엑셀(xlsx) 파일이 아니에요. 폰클 [엑셀다운로드]로 받은 파일을 골라 주세요');
  assert.equal(pkFileError(e('too_big')), '파일이 너무 커요');
  assert.equal(pkFileError(e('too_many')), '줄이 너무 많아요(5,000줄까지)');
  assert.equal(pkFileError({ ...e('missing'), missing: ['일련번호', '현황'] }), '파일에 없는 칸이 있어요: 일련번호, 현황');
  assert.equal(pkFileError(e('base64')), '파일을 읽지 못했어요. 다시 골라 주세요');
  assert.equal(pkFileError({ status: 413, code: 'too_large', message: '너무 커요' }), '파일이 너무 커요(4MB까지)');
  assert.equal(pkFileError({ status: 409, code: 'pk_plan_changed', message: '그사이 바뀐 것이 있어요' }), '그사이 바뀐 것이 있어요');
});

test('pkChoicesBody: 고르기 값을 서버 몸으로(빈 값은 안 고른 것, none은 들여오지 않음)', () => {
  const stores = new Map([['가매장', '3'], ['나매장', 'none'], ['다매장', '']]);
  assert.deepEqual(pkChoicesBody(stores, ''), { stores: { 가매장: 3, 나매장: null } });
  assert.deepEqual(pkChoicesBody(new Map(), 'none'), { stores: {}, home: null });
  assert.deepEqual(pkChoicesBody(new Map(), '2'), { stores: {}, home: 2 });
});

test('pkCanCommit: 다 골랐고 들어갈 폰이 있을 때만', () => {
  assert.equal(pkCanCommit({ ready: true, add: 3 }), true);
  assert.equal(pkCanCommit({ ready: false, add: 3 }), false);
  assert.equal(pkCanCommit({ ready: true, add: 0 }), false);
  assert.equal(pkCanCommit(null), false);
});

test('pkAskText · pkDoneText: 확인 글과 끝 글', () => {
  assert.equal(pkAskText({ add: 1234 }), '폰 1,234대를 들여올까요? 되돌리기는 이 폰들에 아직 아무 일이 없을 때만 돼요');
  assert.equal(pkDoneText({ units: 1234, batches: 9 }), '들여왔어요: 폰 1,234대 · 묶음 9개');
});

test('pkImportCells: 지난 들여오기 한 줄(때 · 한 사람 · 폰 · 묶음 · 상태)', () => {
  const at = Date.UTC(2026, 11, 19, 1, 30); // 한국 12-19 10:30
  assert.deepEqual(pkImportCells({ at, by_display: '관리자', units: 40, batches: 3, undone_at: null, can_undo: true }),
    ['12-19 10:30', '관리자', '40대', '3개', '들어감']);
  assert.deepEqual(pkImportCells({ at, by_display: '관리자', units: 40, batches: 3, undone_at: at + 60000, can_undo: false }),
    ['12-19 10:30', '관리자', '40대', '3개', '되돌림 12-19 10:31']);
});

test('fileNameOf: Content-Disposition의 파일 이름(없거나 이상하면 기본 이름)', () => {
  assert.equal(fileNameOf('attachment; filename="pk-20261204-1405.xlsx"', 'x.xlsx'), 'pk-20261204-1405.xlsx');
  assert.equal(fileNameOf(null, 'x.xlsx'), 'x.xlsx');
  assert.equal(fileNameOf('attachment', 'x.xlsx'), 'x.xlsx');
  assert.equal(fileNameOf('attachment; filename="../a/b.xlsx"', 'x.xlsx'), 'x.xlsx');
});

test('bytesToBase64: 큰 파일도 조각으로 풀어요', () => {
  assert.equal(bytesToBase64(new Uint8Array([80, 75, 3, 4])), 'UEsDBA==');
  assert.equal(bytesToBase64(new Uint8Array([])), '');
  const big = new Uint8Array(200_000).map((_, i) => i % 251);
  assert.equal(bytesToBase64(big), Buffer.from(big).toString('base64'));
});

test('pkNoModelText: 모델 없는 폰 수 알림', () => {
  assert.equal(pkNoModelText(0), '');
  assert.equal(pkNoModelText(2), '모델이 없는 폰 2대는 종류·모델명·색상이 비어 있어요. 폰클에서 채워 주세요');
});

test('메뉴: 관리자 [관리]에 [폰클 가져오기]가 [서버 상태] 앞에 있어요', () => {
  assert.deepEqual(menuFor('admin')[4].items.map(i => i.id), ['models', 'suppliers', 'salesdata', 'pkimport', 'status', 'settings']);
  assert.equal(tabsFor('admin').find(t => t.id === 'pkimport').label, '폰클 가져오기');
  assert.equal(tabsFor('office').some(t => t.id === 'pkimport'), false);
});

test('eventText: 폰클 가져오기 기록 두 개', () => {
  assert.equal(eventText({ kind: 'stock_imported', reason: null, data: { import_id: 'x' } }), '폰클에서 가져옴');
  assert.equal(eventText({ kind: 'stock_import_undone', reason: null, data: { import_id: 'x' } }), '폰클 가져오기 되돌림');
});

test('pkListNote: 목록 대량입고 파일은 200묶음까지', () => {
  assert.equal(pkListNote(1), '');
  assert.equal(pkListNote(200), '');
  assert.equal(pkListNote(201), '한 번에 200묶음까지 받아요. 날짜를 좁혀 주세요');
});

test('pkGotPick: 받은 파일에 든 묶음 가운데 지금 목록에 있는 것만, 받은 차례대로', () => {
  assert.deepEqual(pkGotPick(['c', 'a', 'b'], ['a', 'b']), ['a', 'b'], '새로 확인한 c는 받은 파일에 없어요');
  assert.deepEqual(pkGotPick(['b'], ['a', 'b']), ['b'], '다른 데서 먼저 표시한 a는 빼요');
  assert.deepEqual(pkGotPick(['c'], ['a', 'b']), []);
  assert.deepEqual(pkGotPick(['a', 'b'], []), [], '파일을 받기 전이에요');
});
