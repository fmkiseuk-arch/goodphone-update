// PC 화면 논리 시험(노드 내장 `node:test`). DOM을 쓰지 않는 `logic.js`만 봐요. 시험 값은 모두 지어낸 것이에요.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  titleFor, splitNumbers, fmtWon, parseMoney, fmtKst, fmtAgo, copyNumbers, confirmState,
  retryText, tabsFor, parseHash, shouldLogout,
} from '../logic.js';

test('titleFor: 확인 대기 수가 제목이 돼요', () => {
  assert.equal(titleFor(3), '(3) 확인 대기');
  assert.equal(titleFor(0), '굳폰 재고');
});

test('splitNumbers: 줄·쉼표로 나누고 서버처럼 맞춰요', () => {
  assert.deepEqual(splitNumbers(' 0000001\r\ntestsn0001, 0000-002\n\n0000001\t'),
    ['0000001', 'TESTSN0001', '0000002']);
  assert.deepEqual(splitNumbers(' \n , '), []);
});

test('fmtWon: 원 글', () => {
  assert.equal(fmtWon(319000), '319,000원');
  assert.equal(fmtWon(0), '0원');
  assert.equal(fmtWon(null), '원가 대기');
});

test('parseMoney: 쉼표·빈칸·끝의 원을 빼요', () => {
  assert.equal(parseMoney('1,200,000원'), 1200000);
  assert.equal(parseMoney(' '), null);
  assert.equal(parseMoney(''), null);
  assert.equal(parseMoney(' 319 000 원'), 319000);
  assert.ok(Number.isNaN(parseMoney('12만')));
  assert.ok(Number.isNaN(parseMoney('1.5')));
  assert.ok(Number.isNaN(parseMoney('-5')));
});

test('fmtKst: 한국 시각 MM-DD HH:mm', () => {
  assert.equal(fmtKst(1796360703000), '12-04 14:05');
});

test('fmtAgo: 지난 시간', () => {
  const T = 1796360703000;
  assert.equal(fmtAgo(T, T - 30_000), '방금');
  assert.equal(fmtAgo(T, T - 300_000), '5분째');
  assert.equal(fmtAgo(T, T - 7_200_000), '2시간째');
  assert.equal(fmtAgo(T, T - 172_800_000), '2일째');
  assert.equal(fmtAgo(T, T + 60_000), '방금');
});

test('copyNumbers: 확인 대기·재고 폰의 번호만', () => {
  assert.equal(copyNumbers([
    { number: '0000001', state: 'pending' },
    { number: '0000002', state: 'rejected' },
    { number: '0000003', state: 'stock' },
  ]), '0000001\n0000003');
  assert.equal(copyNumbers([]), '');
});

test('confirmState: 막힌 까닭', () => {
  assert.deepEqual(confirmState({ confirm_blockers: [] }), { enabled: true, reasons: [] });
  const s = confirmState({
    confirm_blockers: ['own_batch', 'supplier_missing', 'model_missing', 'carrier_unknown', 'not_pending'],
  });
  assert.equal(s.enabled, false);
  assert.deepEqual(s.reasons, [
    '내가 등록한 묶음은 다른 사람이 확인해요',
    '거래처를 골라 주세요',
    '모델 이름을 붙여 주세요',
    "통신사 '모름'을 채워 주세요",
    '확인할 폰이 없어요',
  ]);
});

test('retryText: 올림 분', () => {
  assert.equal(retryText(601), '11분 뒤에 다시 해 주세요');
  assert.equal(retryText(30), '1분 뒤에 다시 해 주세요');
  assert.equal(retryText(600), '10분 뒤에 다시 해 주세요');
});

test('tabsFor: 역할마다 탭', () => {
  const office = ['확인 대기', '최근 확인', '최근 반려', '원가 대기', '번호 찾기', '모델 표', '거래처'];
  assert.deepEqual(tabsFor('office').map(t => t.label), office);
  assert.deepEqual(tabsFor('office').map(t => t.id),
    ['pending', 'confirmed', 'rejected', 'cost', 'lookup', 'models', 'suppliers']);
  const admin = tabsFor('admin');
  assert.equal(admin.length, 9);
  assert.deepEqual(admin.map(t => t.label), [...office, '서버 상태', '설정']);
  assert.deepEqual(admin.slice(7).map(t => t.id), ['status', 'settings']);
});

test('parseHash: 탭과 묶음 번호', () => {
  assert.deepEqual(parseHash(''), { tab: 'pending', batchId: null });
  assert.deepEqual(parseHash('#'), { tab: 'pending', batchId: null });
  assert.deepEqual(parseHash('#nope'), { tab: 'pending', batchId: null });
  assert.deepEqual(parseHash('#cost'), { tab: 'cost', batchId: null });
  assert.deepEqual(parseHash('#batch/0b2f6a52-1c7b-4e8a-9f10-aa00bb11cc22'),
    { tab: 'pending', batchId: '0b2f6a52-1c7b-4e8a-9f10-aa00bb11cc22' });
});

test('shouldLogout: 세션이 끝난 401만', () => {
  assert.equal(shouldLogout(401, 'unauthorized', {}), true);
  assert.equal(shouldLogout(401, 'bad_credentials', {}), false);
  assert.equal(shouldLogout(401, 'unauthorized', { keepScreen: true }), false);
  assert.equal(shouldLogout(403, 'forbidden', undefined), false);
  assert.equal(shouldLogout(401, 'unauthorized', undefined), true);
});
