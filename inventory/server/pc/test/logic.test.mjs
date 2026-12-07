// PC 화면 논리 시험(노드 내장 `node:test`). DOM을 쓰지 않는 `logic.js`만 봐요. 시험 값은 모두 지어낸 것이에요.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  titleFor, splitNumbers, fmtWon, parseMoney, fmtKst, fmtAgo, copyNumbers, confirmState,
  retryText, tabsFor, parseHash, shouldLogout,
  markText, flagText, countText, supplierText, receiveText, stateText, modelText, appModelText, eventText,
  carrierText, eventLine,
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

test('markText: 0이 아닌 표시만', () => {
  assert.equal(markText({ new_model: 1, manual: 1, carrier_unknown: 2, photos_have: 1, photos_want: 2, cost_wait: 0 }),
    '새 모델 1 · 손입력 1 · 통신사 모름 2대 · 사진 1/2');
  assert.equal(markText({ new_model: 0, manual: 0, carrier_unknown: 0, photos_have: 0, photos_want: 0, cost_wait: 0 }), '');
  assert.equal(markText({ new_model: 0, manual: 0, carrier_unknown: 0, photos_have: 0, photos_want: 0, cost_wait: 3 }),
    '원가 대기 3');
});

test('flagText·countText·supplierText·receiveText·stateText', () => {
  assert.equal(flagText(['place_guess', 'test']), '짐작 · 시험');
  assert.equal(flagText(['place_changed', 'no_attendance', 'phone_clock']), '매장 바꿈 · 출근 기록 없음 · 폰 시계');
  assert.equal(flagText([]), '');
  assert.equal(countText({ unit_count: 2, declared_count: 3, count_reason: '박스 하나 없음' }), '2/3대 (박스 하나 없음)');
  assert.equal(countText({ unit_count: 2, declared_count: 2, count_reason: null }), '2대');
  assert.equal(countText({ unit_count: 2, declared_count: 3, count_reason: null }), '2/3대');
  assert.equal(supplierText({ supplier: { supplier_id: 1, name: '시험거래처' }, supplier_name: null }), '시험거래처');
  assert.equal(supplierText({ supplier: null, supplier_name: '새거래처' }), '새거래처 (목록에 없음)');
  assert.equal(supplierText({ supplier: null, supplier_name: null }), '거래처 없음');
  assert.equal(receiveText({ receive_method: 'parcel', tracking_no: 'TEST-0001' }), '택배 · TEST-0001');
  assert.equal(receiveText({ receive_method: 'quick', tracking_no: null }), '퀵');
  assert.equal(receiveText({ receive_method: 'direct', tracking_no: null }), '직접');
  assert.equal(receiveText({ receive_method: 'other', tracking_no: null }), '기타');
  assert.equal(stateText('stock'), '재고');
  assert.equal(stateText('pending'), '확인 대기');
  assert.equal(stateText('rejected'), '반려');
  assert.equal(carrierText('unknown'), '모름');
  assert.equal(carrierText('KT'), 'KT');
});

test('modelText·appModelText', () => {
  assert.equal(modelText({ model_name: 'SM-A175N_128G', pet_name: '갤럭시 A17', colour: '그레이' }),
    'SM-A175N_128G · 갤럭시 A17 · 그레이');
  assert.equal(modelText({ model_name: 'SM-A175N_128G', pet_name: null, colour: '그레이' }), 'SM-A175N_128G · 그레이');
  assert.equal(modelText(null), '모델 없음');
  assert.equal(appModelText({ model: '갤럭시 A17', colour: '그레이', capacity: '128GB' }),
    '앱이 읽은 이름: 갤럭시 A17 그레이 128GB');
  assert.equal(appModelText(null), '');
});

test('eventText: 기록 한 줄의 글', () => {
  assert.equal(eventText({ kind: 'cost_set', reason: null, data: { before: null, after: 300000, auto: false } }),
    '입고가: 원가 대기 → 300,000원');
  assert.equal(eventText({ kind: 'cost_set', reason: null, data: { before: null, after: 319000, auto: true } }),
    '입고가: 원가 대기 → 319,000원 (저절로)');
  assert.equal(eventText({ kind: 'unit_edited', reason: null, data: { field: 'carrier', before: 'unknown', after: 'KT' } }),
    '통신사: 모름 → KT');
  assert.equal(eventText({ kind: 'batch_rejected', reason: '다른 매장 박스', data: null }), '반려: 다른 매장 박스');
  assert.equal(eventText({ kind: 'batch_edited', reason: '잘못 고름', data: { field: 'place_id', before: 1, after: 2 } }),
    '위치 바뀜: 잘못 고름');
  assert.equal(eventText({ kind: 'batch_edited', reason: null, data: { field: 'supplier_id', before: null, after: 2 } }),
    '거래처 바뀜');
  assert.equal(eventText({ kind: 'unit_edited', reason: null, data: { field: 'defect', before: false, after: true } }),
    '상태: 정상 → 불량');
  assert.equal(eventText({ kind: 'unit_edited', reason: null, data: { field: 'note', before: null, after: '액정 긁힘' } }),
    '비고: 없음 → 액정 긁힘');
  assert.equal(eventText({ kind: 'batch_edited', reason: null, data: { field: 'tracking_no', before: 'TEST-0001', after: null } }),
    '송장: TEST-0001 → 없음');
  assert.equal(eventText({ kind: 'payment_set', reason: null, data: { before: null, after: '여신', auto: false } }),
    '결제: 없음 → 여신');
  assert.equal(eventText({ kind: 'unit_removed', reason: '불량 박스', data: null }), '빼기: 불량 박스');
  assert.equal(eventText({ kind: 'undone', reason: '잘못 누름', data: null }), '되돌림: 잘못 누름');
  assert.equal(eventText({ kind: 'batch_registered', reason: null, data: null }), '등록');
  assert.equal(eventText({ kind: 'batch_confirmed', reason: null, data: null }), '확인');
  assert.equal(eventText({ kind: 'model_bound', reason: null, data: {} }), '모델 이름 붙임');
  assert.equal(eventText({ kind: 'obs_same_number_other_model', reason: null, data: {} }), '같은 번호 다른 모델?');
  assert.equal(eventText({ kind: 'pc_login', reason: null, data: {} }), 'pc_login');
});

test('eventLine: 시각 · 누가 · 무엇을', () => {
  assert.equal(eventLine({
    at: 1796360703000, kind: 'batch_registered', reason: null, data: null,
    actor: { name: '김시험', display: '창동 김시험' },
  }), '12-04 14:05 창동 김시험 · 등록');
  assert.equal(eventLine({
    at: 1796360703000, kind: 'batch_confirmed', reason: null, data: null, actor: { name: '박시험', display: null },
  }), '12-04 14:05 박시험 · 확인');
});
