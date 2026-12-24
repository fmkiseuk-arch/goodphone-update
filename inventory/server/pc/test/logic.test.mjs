// PC 화면 논리 시험(노드 내장 `node:test`). DOM을 쓰지 않는 `logic.js`만 봐요. 시험 값은 모두 지어낸 것이에요.
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  titleFor, splitNumbers, fmtWon, parseMoney, fmtKst, fmtAgo, copyNumbers, confirmState,
  retryText, lockedText, tabsFor, parseHash, shouldLogout, sameUser, defaultTab, headTitle,
  menuFor, noticeLevel, badgeText, savedRole, IDLE_MS, IDLE_MINUTES, idleMs, idleMinutesText, idleOver, activityStep, idleLogoutOn, pingDue, minutesLeft, endsAtLocal, expiryNotice, serverOffNotice, loggedOutNote, outNoteWithUnsure, slipListWord, asOfText, autoReloadSkip, loginRefusalText, todayCards, monthMissingPlaces, monthStocktakes, monthStocktakeNotes,
  markText, flagText, countText, supplierText, receiveText, stateText, modelText, appModelText, eventText,
  carrierText, eventLine, unitStateText, actionKindText, confirmDoneText, undoConfirmText,
  lookupHash, stockQuery, stockCellText, countCell, stockModelText, stockUnitsPath,
  moveStateText, moveCountText, resultText, checkKindText, checkCanDone, checkDetailText, checkUnitsText,
  unitButtons, stocktakeCountsText, stocktakePendingText, extraNowText, foundText, stocktakeManualText,
  statusRows, statusSummary, updateResultText, replacesQuestion, linesToList, deviceText, importText, addressText, deviceActions, pendingDevices, waitKindText,
  officeToSend, officeMerge, officeSavedText, rosterRefreshText, rosterFailText, rosterBarText, officeChecked, minVersionCheck, appVersionsText, shareQuestion, placeOffQuestion,
  runText, runSummary, changeKindOf, changeText, changeCount, GRID_COLS, gridRows, gridValue, sameJson, hideItems, hideValue, importAdmin,
  ADMIN_KEYS, ADMIN_KEY_NAMES, exportAdmin, adminFileName, importQuestion, importBackupNote,
  costText, placeFixChoices, pickStart, unitErrText, costAskText, pasteAskText, priceAskText,
} from '../logic.js';
import { ledgerErrText, ledgerKeyText, ledgerFailText, ledgerStatusRows, agencyCar, nameChoices, agencyRows, officeLedgerText, slipsMoreText } from '../logic.js';
import { leaveAsk, supplierBody, usualCarrierText } from '../logic.js';

test('titleFor: 확인 대기 수가 제목이 돼요', () => {
  assert.equal(titleFor(3), '(3) 확인 대기');
  assert.equal(titleFor(0), '굳폰 재고');
});

test('splitNumbers: 줄·쉼표로 나누고 서버처럼 맞춰요', () => {
  assert.deepEqual(splitNumbers(' 0000001\r\ntestsn0001, 0000-002\n\n0000001\t'),
    ['0000001', 'TESTSN0001', '0000002']);
  assert.deepEqual(splitNumbers(' \n , '), []);
  // 엑셀에서 옆으로 나란한 칸을 붙이면 사이가 탭이에요(최종 점검 PCSTOCK-7). 번호 안의 빈칸은 지금처럼 빼고 하나로 봐요.
  assert.deepEqual(splitNumbers('1000201\t1000202\r\n1000203'), ['1000201', '1000202', '1000203']);
  assert.deepEqual(splitNumbers('1000 201'), ['1000201']);
});

test('costText: 입고가 — 있으면 원, 없으면 거절된 폰만 \'없음\'이고 나머지는 [원가 대기] 목록과 같이 \'원가 대기\'', () => {
  assert.equal(costText({ cost: 319000, cost_auto: false, state: 'out' }), '319,000원');
  assert.equal(costText({ cost: 319000, cost_auto: true, state: 'stock' }), '319,000원 (저절로)');
  for (const state of ['stock', 'pending', 'out', 'transit', 'customer_out']) {
    assert.equal(costText({ cost: null, state }), '원가 대기', state);
  }
  assert.equal(costText({ cost: undefined, state: 'out' }), '원가 대기');
  assert.equal(costText({ cost: null, state: 'rejected' }), '없음');
});

test('placeFixChoices · pickStart: [위치 고치기]는 지금 위치를 빼고, 고를 값이 목록에 없으면 첫 줄부터(빈 선택으로 400 안 나게)', () => {
  const places = [{ place_id: 1, name: '창동' }, { place_id: 2, name: '다산' }, { place_id: 3, name: '본점' }];
  assert.deepEqual(placeFixChoices(places, 2), [['1', '창동'], ['3', '본점']]);
  assert.deepEqual(placeFixChoices(places, 9), [['1', '창동'], ['2', '다산'], ['3', '본점']]);
  assert.deepEqual(placeFixChoices([{ place_id: 1, name: '창동' }], 1), []);
  assert.equal(pickStart([['1', 'A'], ['2', 'B']], 2), '2');
  assert.equal(pickStart([['1', 'A'], ['2', 'B']], 7), '1');
  assert.equal(pickStart([['1', 'A']], null), '1');
  assert.equal(pickStart([], 1), null);
});

test('unitErrText: 나감 취소가 409 number_alive면 어디에 살아 있는지 붙여요', () => {
  assert.equal(unitErrText({ code: 'number_alive', message: '그 번호가 다른 곳에 살아 있어요',
    units: [{ number: '0000001', message: '다산 재고예요' }] }), '그 번호가 다른 곳에 살아 있어요(다산 재고예요)');
  assert.equal(unitErrText({ code: 'number_alive', message: '그 번호가 다른 곳에 살아 있어요', units: [] }),
    '그 번호가 다른 곳에 살아 있어요');
  assert.equal(unitErrText({ code: 'bad_state', message: '이미 그 위치예요' }), '이미 그 위치예요');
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

test('costAskText: 0원이거나 출고가와 너무 다른 입고가는 넣기 전에 물어요(점검 SRVREST-4)', () => {
  assert.equal(costAskText(40, 0, 1000000), '40대에 입고가 0원을 넣을까요? (출고가 1,000,000원)');
  assert.equal(costAskText(2, 0, null), '2대에 입고가 0원을 넣을까요?');
  assert.equal(costAskText(3, 95, 1000000), '3대에 입고가 95원을 넣을까요? (출고가 1,000,000원)');
  assert.equal(costAskText(3, 99999, 1000000), '3대에 입고가 99,999원을 넣을까요? (출고가 1,000,000원)');
  assert.equal(costAskText(3, 100000, 1000000), '');
  assert.equal(costAskText(3, 1500000, 1000000), '');
  assert.equal(costAskText(3, 1500001, 1000000), '3대에 입고가 1,500,001원을 넣을까요? (출고가 1,000,000원)');
  assert.equal(costAskText(1, 2900000, 290000), '1대에 입고가 2,900,000원을 넣을까요? (출고가 290,000원)');
  // 출고가를 모르면 만 원보다 작거나 천만 원보다 큰 값을 물어요(95만원을 줄여 친 값 · 순번 · 0 하나 더).
  for (const price of [null, undefined, 0]) {
    assert.equal(costAskText(5, 95, price), '5대에 입고가 95원을 넣을까요?');
    assert.equal(costAskText(5, 10_000_001, price), '5대에 입고가 10,000,001원을 넣을까요?');
    for (const cost of [10_000, 10_000_000]) assert.equal(costAskText(5, cost, price), '');
  }
});

test('priceAskText: 만 원보다 작거나 천만 원보다 큰 출고가는 저장하기 전에 물어요(셋째 점검 PASTEOFFICE-4)', () => {
  assert.equal(priceAskText(125), '출고가 125원이 맞나요? 원 단위로 적어 주세요');
  assert.equal(priceAskText(0), '출고가 0원이 맞나요? 원 단위로 적어 주세요');
  assert.equal(priceAskText(9_999), '출고가 9,999원이 맞나요? 원 단위로 적어 주세요');
  assert.equal(priceAskText(10_000_001), '출고가 10,000,001원이 맞나요? 원 단위로 적어 주세요');
  for (const price of [null, 10_000, 319_000, 1_250_000, 10_000_000]) assert.equal(priceAskText(price), '');
});

test('pasteAskText: 붙여넣기 [넣기] 전에 0원이거나 출고가와 너무 다른 줄을 물어요(번호는 3개까지, 점검 SRVREST-4)', () => {
  const ask = n => `입고가가 0원이거나 출고가와 많이 다른 줄이 ${n}`;
  assert.equal(pasteAskText([{ number: 'A1', cost: 300000, release_price: 1000000 }]), '');
  assert.equal(pasteAskText([]), '');
  assert.equal(pasteAskText(undefined), '');
  assert.equal(pasteAskText([{ number: 'A1', cost: 0, release_price: null }, { number: 'A2', cost: 5, release_price: null }]),
    `${ask(1)}개 있어요(A1). 입고가가 너무 작은 줄이 1개 있어요(A2). 그래도 넣을까요?`);
  // '95'(95만원을 줄여 친 값)와 0을 하나 더 친 값은 출고가를 알 때 물어요. 경계(10% · 150%)는 묻지 않아요.
  assert.equal(pasteAskText([
    { number: 'A1', cost: 95, release_price: 1000000 },
    { number: 'A2', cost: 100000, release_price: 1000000 },
    { number: 'A3', cost: 1500000, release_price: 1000000 },
    { number: 'A4', cost: 9500000, release_price: 1000000 },
  ]), `${ask(2)}개 있어요(A1, A4). 그래도 넣을까요?`);
  // 출고가를 모르면(없음 · 0) 만 원보다 작거나 천만 원보다 큰 줄을 물어요. 예전 답처럼 release_price 칸이 없어도 물어요.
  assert.equal(pasteAskText([{ number: 'A1', cost: 1, release_price: null }, { number: 'A2', cost: 950, release_price: 0 }, { number: 'A3', cost: 10_000 }, { number: 'A4', cost: 10_000_000 }]),
    '입고가가 너무 작은 줄이 2개 있어요(A1, A2). 그래도 넣을까요?');
  assert.equal(pasteAskText([{ number: 'A1', cost: 20_261_223 }]), '입고가가 너무 큰 줄이 1개 있어요(A1). 그래도 넣을까요?');
  assert.equal(pasteAskText([{ number: 'A1', cost: 0 }]), `${ask(1)}개 있어요(A1). 그래도 넣을까요?`);
  const many = ['A1', 'A2', 'A3', 'A4', 'A5'].map(number => ({ number, cost: 0, release_price: 1000000 }));
  assert.equal(pasteAskText(many), `${ask(5)}개 있어요(A1, A2, A3 외 2개). 그래도 넣을까요?`);
});

test('parseMoney: 엑셀 돈 칸의 앞 ₩·￦를 빼요', () => {
  assert.equal(parseMoney('₩1,200'), 1200);
  assert.equal(parseMoney('￦1,200'), 1200);
  assert.equal(parseMoney(' ₩ 1,200원 '), 1200);
  assert.ok(Number.isNaN(parseMoney('1,200₩')));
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

test('copyNumbers: 반려만 빼고 모두(판매·이동중·고객분출도 들어온 폰이에요, 점검 STOCK-2)', () => {
  assert.equal(copyNumbers([
    { number: '0000001', state: 'pending' },
    { number: '0000002', state: 'rejected' },
    { number: '0000003', state: 'stock' },
    { number: '0000004', state: 'out' },
    { number: '0000005', state: 'transit' },
    { number: '0000006', state: 'customer_out' },
  ]), '0000001\n0000003\n0000004\n0000005\n0000006');
  assert.equal(copyNumbers([{ number: '0000002', state: 'rejected' }]), '');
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

test('lockedText: 처음 쓰는 브라우저 몫이 차서 막혔으면 이유와 할 일을 말해요(2차 점검 MFLOWADMIN-2)', () => {
  assert.equal(lockedText({ status: 429, code: 'login_locked', retry_after_s: 2400, scope: 'new_browser' }),
    '관리자 비밀번호가 여러 번 틀려서 처음 쓰는 브라우저는 관리자 로그인이 잠시 막혔어요. ' +
    '전에 관리자로 로그인한 브라우저에서 하거나 40분 뒤에 다시 해 주세요');
  // 여러 곳의 틀림을 합친 열 번이 찼으면(`scope: all`) 어느 브라우저로도 안 된다고 말해요(새 눈 MFLOWADMIN-2).
  assert.equal(lockedText({ status: 429, code: 'login_locked', retry_after_s: 3600, scope: 'all' }),
    '여러 곳에서 관리자 비밀번호가 여러 번 틀려서 모든 브라우저의 관리자 로그인이 잠시 막혔어요. 60분 뒤에 다시 해 주세요');
  // 다른 잠금은 지금처럼 남은 분만 말해요.
  assert.equal(lockedText({ status: 429, code: 'login_locked', retry_after_s: 601 }), '11분 뒤에 다시 해 주세요');
  assert.equal(lockedText({ status: 429, retry_after_s: 30, scope: 'other' }), '1분 뒤에 다시 해 주세요');
  assert.equal(lockedText(null), '1분 뒤에 다시 해 주세요');
});

test('tabsFor: 메뉴를 편 것(오늘 → 판매 → 입고 → 재고 → 관리, 화면 U1)', () => {
  const office = ['오늘', '상담', '접수', '입고하기', '확인 대기', '최근 확인', '최근 반려', '원가 대기', '재고 현황', '이동', '재고조사', '번호 찾기', '모델 표', '거래처', '자료'];
  assert.deepEqual(tabsFor('office').map(t => t.label), office);
  assert.deepEqual(tabsFor('office').map(t => t.id),
    ['today', 'consult', 'slips', 'intake', 'pending', 'confirmed', 'rejected', 'cost', 'stock', 'moves', 'stocktakes', 'lookup', 'models', 'suppliers', 'salesdata']);
  assert.deepEqual(tabsFor('office')[0], { id: 'today', label: '오늘' });
  const admin = tabsFor('admin');
  assert.equal(admin.length, 18);
  assert.deepEqual(admin.map(t => t.label), [...office, '폰클 가져오기', '서버 상태', '설정']);
  assert.deepEqual(admin.slice(15).map(t => t.id), ['pkimport', 'status', 'settings']);
});

describe('메뉴와 틀(화면 U1)', () => {
  test('menuFor: 직원은 상담·입고하기·내 접수, 개통실은 묶음 다섯, 관리자는 관리에 셋 더', () => {
    assert.deepEqual(menuFor('staff'), [{ group: null, items: [{ id: 'consult', label: '상담' }, { id: 'intake', label: '입고하기' }, { id: 'myslips', label: '내 접수' }] }]);
    const o = menuFor('office');
    assert.deepEqual(o.map(g => g.group), [null, '판매', '입고', '재고', '관리']);
    assert.deepEqual(o.flatMap(g => g.items.map(i => i.id)), tabsFor('office').map(t => t.id));
    // [입고하기]는 [입고] 묶음의 첫째이고 숫자 표시가 없어요.
    assert.deepEqual(o[2].items[0], { id: 'intake', label: '입고하기' });
    assert.equal(o[2].items[1].badge, 'pending');
    assert.equal(o[2].items[4].badge, 'cost');
    assert.equal(o[3].items[1].badge, 'checks');
    assert.equal(o[0].items[0].badge, undefined);
    const a = menuFor('admin');
    assert.deepEqual(a[4].items.map(i => i.id), ['models', 'suppliers', 'salesdata', 'pkimport', 'status', 'settings']);
    assert.equal(a[4].items[5].badge, 'devices');
    // 돌려받은 메뉴를 고쳐도 다음 답은 그대로예요.
    a[4].items.pop();
    assert.equal(menuFor('admin')[4].items.length, 6);
  });
  test('noticeLevel: 멈추는 일은 문제, 나머지는 주의', () => {
    for (const c of ['not_active', 'clock_off', 'disk_low', 'door_down']) assert.equal(noticeLevel(c), 'bad');
    for (const c of ['moving', 'backup_stale', 'restored', 'sac_on', 'zzz', undefined]) assert.equal(noticeLevel(c), 'warn');
  });
  test('serverOffNotice: 30초 새로 고침이 서버에 닿지 못하면 빨간 줄로 숫자가 언제 것인지 말해요(점검 PCADMIN-2)', () => {
    const at = 1796360703000; // 한국 시각 12-04 14:05
    const n = serverOffNotice('office', at, at + 3_600_000);
    assert.deepEqual(n, { code: 'server_off', message: '서버에 닿지 않아요. 아래 숫자는 14:05 것이에요' });
    assert.equal(noticeLevel(n.code), 'bad');
    assert.deepEqual(serverOffNotice('admin', at, at), n);
    // 하루가 바뀌었으면 어제 14:05를 오늘 것으로 읽지 않게 날짜도 말해요.
    assert.equal(serverOffNotice('admin', at, at + 86_400_000).message, '서버에 닿지 않아요. 아래 숫자는 12-04 14:05 것이에요');
    // 직원 화면에는 그 숫자가 없어요(상담 금액은 자료 때를 상담 화면이 따로 말해요): 할 일만 말해요.
    assert.deepEqual(serverOffNotice('staff', at, at), { code: 'server_off', message: '서버에 닿지 않아요. 인터넷 연결을 확인해 주세요' });
  });
  test('badgeText: 0·음수·숫자 아님은 빈 글, 100부터 99+', () => {
    assert.deepEqual([0, -1, null, undefined, 'x', 1, 99, 100, 2.5].map(badgeText), ['', '', '', '', '', '1', '99', '99+', '2']);
  });
  test('savedRole: 모르는 값은 개통실', () => {
    assert.deepEqual(['staff', 'office', 'admin', 'x', '', null, undefined].map(savedRole),
      ['staff', 'office', 'admin', 'office', 'office', 'office', 'office']);
  });
  test('idleOver: 30분이 지나면 참, 모르는 때는 거짓', () => {
    assert.equal(IDLE_MS, 1_800_000);
    assert.equal(idleOver(0, IDLE_MS), true);
    assert.equal(idleOver(1, IDLE_MS), false);
    assert.equal(idleOver(NaN, 5), false);
    assert.equal(idleOver(null, 5), false);
    assert.equal(idleOver(undefined, 5), false);
  });
  test('activityStep: 관리자가 30분 넘게 손 놓은 뒤 처음 손대면 로그아웃(멈춘 타이머보다 먼저 와도)', () => {
    const now = 10 * IDLE_MS;
    assert.equal(activityStep('admin', now - IDLE_MS, now), 'logout');
    assert.equal(activityStep('admin', now - IDLE_MS - 3_600_000, now), 'logout');
    assert.equal(activityStep('admin', now - IDLE_MS + 1, now), 'mark');
    assert.equal(activityStep('admin', null, now), 'mark');
    assert.equal(activityStep('admin', NaN, now), 'mark');
    assert.equal(activityStep(undefined, now - 5 * IDLE_MS, now), 'none');
    assert.equal(activityStep('x', now - 5 * IDLE_MS, now), 'none');
  });
  test('activityStep: 개통실·직원도 켜 두면 손 놓은 시간이 지나 처음 손댈 때 로그아웃(사장님 요청 2026-12-19)', () => {
    const now = 10 * IDLE_MS;
    for (const role of ['office', 'staff']) {
      assert.equal(activityStep(role, now - IDLE_MS, now, true), 'logout', role);
      assert.equal(activityStep(role, now - IDLE_MS + 1, now, true), 'mark', role);
    }
  });
  test('activityStep: 자동 로그아웃을 끄면 오래 손 놓아도 로그아웃하지 않고 지금만 적어요(나중에 켜도 바로 끊기지 않게)', () => {
    const now = 10 * IDLE_MS;
    assert.equal(activityStep('admin', now - 5 * IDLE_MS, now, false), 'mark');
    assert.equal(activityStep('admin', now - 5 * IDLE_MS, now, true), 'logout');
    assert.equal(activityStep('office', now - 5 * IDLE_MS, now, false), 'mark');
    assert.equal(activityStep('staff', now - 5 * IDLE_MS, now, false), 'mark');
  });
  test('activityStep · idleOver: 고른 시간(ms)으로 견줘요', () => {
    const now = 100 * IDLE_MS;
    const ten = 10 * 60_000;
    assert.equal(activityStep('office', now - ten, now, true, ten), 'logout');
    assert.equal(activityStep('office', now - ten + 1, now, true, ten), 'mark');
    assert.equal(activityStep('admin', now - IDLE_MS, now, true, 2 * IDLE_MS), 'mark');
    assert.equal(idleOver(0, ten, ten), true);
    assert.equal(idleOver(1, ten, ten), false);
  });
  test('idleMs: 세션 답의 idle_minutes가 고를 수 있는 값이면 그 분, 아니면 30분', () => {
    assert.deepEqual(IDLE_MINUTES, [10, 20, 30, 60, 120, 240, 480]);
    assert.equal(idleMs({ idle_minutes: 10 }), 600_000);
    assert.equal(idleMs({ idle_minutes: 480 }), 28_800_000);
    for (const bad of [0, 15, -10, 30.5, '60', null, undefined, NaN, 721]) {
      assert.equal(idleMs({ idle_minutes: bad }), IDLE_MS, String(bad));
    }
    assert.equal(idleMs(null), IDLE_MS);
    assert.equal(idleMs(undefined), IDLE_MS);
  });
  test('idleMinutesText: 60분부터는 시간으로', () => {
    assert.deepEqual(IDLE_MINUTES.map(idleMinutesText), ['10분', '20분', '30분', '1시간', '2시간', '4시간', '8시간']);
  });
  test('idleLogoutOn: 관리자는 idle_logout이 거짓일 때만 꺼짐(없거나 모르면 켜짐)', () => {
    assert.equal(idleLogoutOn({ role: 'admin', idle_logout: false }), false);
    assert.equal(idleLogoutOn({ role: 'admin', idle_logout: true }), true);
    assert.equal(idleLogoutOn({ role: 'admin' }), true);
    assert.equal(idleLogoutOn({ role: 'admin', idle_logout: 'no' }), true);
    assert.equal(idleLogoutOn(null), true);
    assert.equal(idleLogoutOn(undefined), true);
  });
  test('idleLogoutOn: 개통실·직원은 idle_logout이 참일 때만 켜짐(없거나 모르면 꺼짐, 로그인 그대로)', () => {
    for (const role of ['office', 'staff']) {
      assert.equal(idleLogoutOn({ role, idle_logout: true }), true, role);
      assert.equal(idleLogoutOn({ role, idle_logout: false }), false, role);
      assert.equal(idleLogoutOn({ role }), false, role);
      assert.equal(idleLogoutOn({ role, idle_logout: 'yes' }), false, role);
    }
  });
  test('pingDue: 서버에 손댄 것을 알리는 것은 1분에 한 번까지(AUTH-1). 처음이거나 시계가 뒤로 갔으면 알려요', () => {
    const now = 1_000_000_000;
    assert.equal(pingDue(0, now), true);
    assert.equal(pingDue(now, now), false);
    assert.equal(pingDue(now - 59_999, now), false);
    assert.equal(pingDue(now - 60_000, now), true);
    assert.equal(pingDue(now + 5_000, now), true);
  });
  test('minutesLeft: 로그인이 끝날 때까지 남은 분(올림). 끝났으면 0, 끝나는 때를 모르면 null(SLIP-6)', () => {
    const now = 1_796_360_703_000;
    const MIN = 60_000;
    assert.equal(minutesLeft(now + 16 * MIN, now), 16);
    assert.equal(minutesLeft(now + 15 * MIN, now), 15);
    assert.equal(minutesLeft(now + 14 * MIN + 1, now), 15);
    assert.equal(minutesLeft(now + 1, now), 1);
    assert.equal(minutesLeft(now, now), 0);
    assert.equal(minutesLeft(now - 5 * MIN, now), 0);
    for (const none of [undefined, null, '', 'x', NaN, Infinity, {}]) assert.equal(minutesLeft(none, now), null, String(none));
    assert.equal(minutesLeft(now + MIN, NaN), null);
  });
  test('expiryNotice: 로그인이 끝나기 15분 전부터 알림 줄(SLIP-6 · UX-2). 그 전이나 끝나는 때를 모르면 빈 글', () => {
    const now = 1_796_360_703_000; // 한국 시각 12-04 14:05:03
    const MIN = 60_000;
    assert.equal(expiryNotice(now + 16 * MIN, now), '');
    assert.equal(expiryNotice(now + 15 * MIN + 1, now), '');
    const at15 = expiryNotice(now + 15 * MIN, now);
    assert.ok(at15.includes('15분 뒤') && at15.includes('(14:20)'), at15);
    const at10 = expiryNotice(now + 10 * MIN, now);
    assert.ok(at10.includes('10분 뒤') && at10.includes('(14:15)'), at10);
    assert.ok(at10.includes('접수') && at10.includes('다시 로그인'), at10);
    assert.ok(expiryNotice(now, now).startsWith('로그인이 곧 끝나요'));
    assert.ok(expiryNotice(now - MIN, now).startsWith('로그인이 곧 끝나요'));
    for (const none of [undefined, null, 'x', NaN]) assert.equal(expiryNotice(none, now), '', String(none));
    // 손님 값은 알림 글에 들어갈 길이 없어요(받는 것이 두 때뿐이에요).
    assert.equal(expiryNotice.length, 2);
  });
  test('loggedOutNote: 서버가 로그인을 끝냈을 때 로그인 화면에 보일 글(UX-2). 12시간이 다 됐을 때만 12시간을 말해요', () => {
    const exp = 1_796_360_703_000;
    assert.equal(loggedOutNote(exp, exp + 1), '로그인한 지 12시간이 지나 로그인이 끝났어요. 다시 로그인해 주세요. 적던 접수는 지워졌어요.');
    assert.ok(loggedOutNote(exp, exp).includes('12시간'));
    assert.ok(loggedOutNote(exp, exp - 60_000).includes('12시간'));
    // 기기 해제 · 개통실에서 빠짐 · 명단에서 빠짐 · 서버의 자동 로그아웃 같은 다른 까닭은 12시간이라고 하지 않아요. 적던 접수가
    // 지워졌을 수 있다는 것은 말해요(2차 점검 MFLOWADMIN-5).
    assert.equal(loggedOutNote(exp, exp - 60_001), '로그인이 끝났어요. 다시 로그인해 주세요. 적던 접수가 있었다면 지워졌어요.');
    assert.equal(loggedOutNote(exp, exp - 3_600_000), '로그인이 끝났어요. 다시 로그인해 주세요. 적던 접수가 있었다면 지워졌어요.');
    for (const none of [undefined, null, 'x', NaN]) {
      assert.equal(loggedOutNote(none, exp), '로그인이 끝났어요. 다시 로그인해 주세요. 적던 접수가 있었다면 지워졌어요.', String(none));
    }
  });
  test('outNoteWithUnsure: 저절로 로그아웃될 때 답을 못 받은 접수가 있었으면 [내 접수]부터 보라는 말을 붙여요(3차 점검 A7-logout-4 · A9-seams-3)', () => {
    const IDLE_OUT = '오래 손대지 않아 자동으로 로그아웃됐어요. 적던 접수가 있었다면 지워졌어요. 다시 로그인해 주세요.';
    // 로그인 화면은 아직 역할을 모르는 자리예요: [내 접수]가 없는 개통실·관리자(대신 접수)에게도 맞게 [접수]를 같이 말해요
    // (4차 점검 B7-seams-1).
    const MORE = '보낸 접수가 들어갔을 수 있으니 다시 적기 전에 [내 접수](개통실·관리자는 [접수])에서 먼저 확인해 주세요.';
    assert.ok(outNoteWithUnsure('', true).includes('개통실·관리자는 [접수]'));
    assert.equal(outNoteWithUnsure(IDLE_OUT, true), `${IDLE_OUT} ${MORE}`);
    assert.equal(outNoteWithUnsure(IDLE_OUT, false), IDLE_OUT);
    const ended = loggedOutNote(null, 0);
    assert.equal(outNoteWithUnsure(ended, true), `${ended} ${MORE}`);
    assert.equal(outNoteWithUnsure(ended, false), ended);
    // 손으로 누른 [로그아웃](까닭 글 없음)도 답을 못 받은 접수가 있었으면 그 말만 남겨요.
    assert.equal(outNoteWithUnsure('', true), MORE);
    assert.equal(outNoteWithUnsure('', false), '');
    // 손님 값은 들어갈 길이 없어요(받는 것이 글과 참/거짓뿐이에요).
    assert.equal(outNoteWithUnsure.length, 2);
  });
  test('slipListWord: 접수 칸 글의 [내 접수]를 개통실·관리자에게는 왼쪽 메뉴 [접수] 목록으로 보여요(5차 점검 G2-2 · B7-seam-office-words)', () => {
    // 개통실·관리자 메뉴에는 [내 접수]가 없고 [판매 → 접수]만 있어요. 대신 접수할 때 보는 글(답을 못 받은 줄 · 30분 지우기 줄 ·
    // [새 상담] · [이어서] · [로그아웃] 물음)도 메뉴 이름으로 말해요. 직원은 그대로예요(앱과 같이 쓰는 글을 바꾸지 않아요).
    const ask = '보낸 접수가 들어갔을 수 있어요. [내 접수]에서 확인한 뒤 로그아웃할까요?';
    const idle = '30분 동안 입력이 없어서 적어 둔 손님·접수 정보를 지웠어요. 보낸 접수가 들어갔을 수 있으니 다시 적기 전에 [내 접수]에서 먼저 확인해 주세요.';
    // 접수 칸에는 이름이 같은 [접수] 단추가 바로 붙어 있어서, 그냥 '[접수]'라고 하면 그 단추를 가리키는 것처럼 읽혀요. 그래서 메뉴
    // 자리가 드러나게 '왼쪽 메뉴 [접수] 목록'이라고 말해요(5차 점검 새 눈 검토).
    assert.equal(slipListWord('office', ask), '보낸 접수가 들어갔을 수 있어요. 왼쪽 메뉴 [접수] 목록에서 확인한 뒤 로그아웃할까요?');
    assert.equal(slipListWord('admin', ask), '보낸 접수가 들어갔을 수 있어요. 왼쪽 메뉴 [접수] 목록에서 확인한 뒤 로그아웃할까요?');
    assert.equal(slipListWord('office', idle),
      '30분 동안 입력이 없어서 적어 둔 손님·접수 정보를 지웠어요. 보낸 접수가 들어갔을 수 있으니 다시 적기 전에 왼쪽 메뉴 [접수] 목록에서 먼저 확인해 주세요.');
    assert.equal(slipListWord('office', '앞에서 보낸 접수가 들어갔을 수 있어요. 값을 고쳐 다시 보내기 전에 [내 접수]에서 먼저 확인해 주세요'),
      '앞에서 보낸 접수가 들어갔을 수 있어요. 값을 고쳐 다시 보내기 전에 왼쪽 메뉴 [접수] 목록에서 먼저 확인해 주세요');
    for (const role of ['office', 'admin']) assert.ok(!slipListWord(role, ask).includes(' [접수]에서'), `${role}: 단추 이름만 말하지 않아요`);
    assert.equal(slipListWord('staff', ask), ask);
    assert.equal(slipListWord('staff', idle), idle);
    // 역할을 모르면(접수 칸을 아직 그리지 않음) 직원 글 그대로예요.
    for (const role of [undefined, null, '', 'nobody']) assert.equal(slipListWord(role, ask), ask, String(role));
    // [내 접수]가 없는 글 · 여러 번 나오는 글.
    assert.equal(slipListWord('office', '적던 접수가 지워져요. 로그아웃할까요?'), '적던 접수가 지워져요. 로그아웃할까요?');
    assert.equal(slipListWord('admin', '[내 접수] · [내 접수]'), '왼쪽 메뉴 [접수] 목록 · 왼쪽 메뉴 [접수] 목록');
    // 메뉴와 같은 말이에요: 개통실·관리자 메뉴에 [접수]가 있고 [내 접수]는 없어요.
    for (const role of ['office', 'admin']) {
      const labels = menuFor(role).flatMap(g => g.items.map(i => i.label));
      assert.ok(labels.includes('접수') && !labels.includes('내 접수'), role);
    }
    assert.ok(menuFor('staff').flatMap(g => g.items.map(i => i.label)).includes('내 접수'));
  });
  test('endsAtLocal: 로그인이 끝나는 때를 이 브라우저 시계로 — 서버가 말한 남은 시간(expires_at - now)을 받은 때에 더해요', () => {
    const MIN = 60_000;
    const server = 1_796_360_703_000;
    // 시계가 같으면 그대로예요.
    assert.equal(endsAtLocal({ expires_at: server + 10 * MIN, now: server }, server), server + 10 * MIN);
    // 브라우저 시계가 서버보다 16일 빠르거나 3시간 늦어도 남은 시간은 같아요(시험 서버의 지어낸 시계, 시계가 틀린 PC).
    for (const skew of [16 * 86_400_000, -3 * 3_600_000, 90_000]) {
      const got = server + skew;
      const ends = endsAtLocal({ expires_at: server + 10 * MIN, now: server }, got);
      assert.equal(ends, got + 10 * MIN, String(skew));
      assert.equal(minutesLeft(ends, got), 10);
      assert.ok(expiryNotice(ends, got).startsWith('로그인이 10분 뒤('));
      assert.equal(minutesLeft(ends, got + 4 * MIN), 6);
      assert.equal(expiryNotice(endsAtLocal({ expires_at: server + 12 * 60 * MIN, now: server }, got), got), '');
      assert.ok(loggedOutNote(ends, got + 10 * MIN).includes('12시간'));
      assert.equal(loggedOutNote(ends, got), '로그인이 끝났어요. 다시 로그인해 주세요. 적던 접수가 있었다면 지워졌어요.');
    }
    // 이미 끝난 답(남은 시간이 0보다 작아요)도 그대로 셈해요.
    assert.equal(endsAtLocal({ expires_at: server - MIN, now: server }, 5_000_000), 5_000_000 - MIN);
    // 서버의 지금이나 끝나는 때, 받은 때를 모르면 null이에요(알림도 12시간 글도 없어요). 브라우저 시계로 어림하지 않아요.
    for (const s of [undefined, null, {}, { expires_at: server }, { now: server }, { expires_at: 'x', now: server },
      { expires_at: server, now: null }, { expires_at: NaN, now: server }, { expires_at: server, now: Infinity }]) {
      assert.equal(endsAtLocal(s, server), null, JSON.stringify(s));
    }
    assert.equal(endsAtLocal({ expires_at: server, now: server }, NaN), null);
    assert.equal(endsAtLocal({ expires_at: server, now: server }, undefined), null);
    assert.equal(expiryNotice(endsAtLocal({ expires_at: server }, server), server), '');
    assert.equal(loggedOutNote(endsAtLocal({ expires_at: server }, server), server + 1), '로그인이 끝났어요. 다시 로그인해 주세요. 적던 접수가 있었다면 지워졌어요.');
  });
  test('asOfText: 목록을 읽은 때 글(UX-6) — 한국 시각 HH:mm 기준', () => {
    assert.equal(asOfText(1_796_360_703_000), '14:05 기준');
    assert.equal(asOfText(1_796_360_703_000 + 9 * 3_600_000 + 20 * 60_000), '23:25 기준');
    assert.equal(asOfText(NaN), '');
    assert.equal(asOfText(undefined), '');
  });
  test('autoReloadSkip: 목록을 스스로 다시 읽는 차례를 건너뛸 때(새 눈 점검 UX-6)', () => {
    // 아무 일도 없으면 읽어요.
    assert.equal(autoReloadSkip({}), false);
    assert.equal(autoReloadSkip({ dialog: false, picking: false, busy: false, selecting: false, pressing: false, movedAgo: 31_000 }), false);
    assert.equal(autoReloadSkip(null), false);
    // 창이 떠 있거나 매장 고르기를 만지는 중이면(전과 같아요).
    assert.equal(autoReloadSkip({ dialog: true }), true);
    assert.equal(autoReloadSkip({ picking: true }), true);
    // [다시 넣기]의 답을 기다리는 중: 표를 바꾸면 같은 줄에 다시 눌리는 새 단추가 생겨요.
    assert.equal(autoReloadSkip({ busy: true }), true);
    // 표의 글(일련번호 · 전화)을 끌어 골라 둔 채: 표를 바꾸면 고른 것이 풀려요.
    assert.equal(autoReloadSkip({ selecting: true }), true);
    // 표 위에서 마우스 단추를 누르고 있는 중: 표를 바꾸면 누르던 것이 사라져요.
    assert.equal(autoReloadSkip({ pressing: true }), true);
    // 방금(2초 안) 표 위에서 마우스를 움직였으면: 누르려는 순간 줄 차례가 바뀌어 다른 접수가 열리지 않게요.
    assert.equal(autoReloadSkip({ movedAgo: 0 }), true);
    assert.equal(autoReloadSkip({ movedAgo: 1_999 }), true);
    assert.equal(autoReloadSkip({ movedAgo: 2_000 }), false);
    // 움직인 적이 없거나(때를 몰라요) 시계가 거꾸로 갔으면 읽어요.
    for (const none of [undefined, null, NaN, -1, Infinity]) assert.equal(autoReloadSkip({ movedAgo: none }), false, String(none));
  });
  test('loginRefusalText: 개통실 거절이면 직원 안내', () => {
    assert.equal(loginRefusalText('office', { code: 'forbidden', message: 'm' }),
      '개통실 사람이 아니에요. 직원이면 [직원]을 골라 주세요');
    assert.equal(loginRefusalText('staff', { code: 'forbidden', message: 'm' }), 'm');
    assert.equal(loginRefusalText('office', { code: 'bad_login', message: '틀려요' }), '틀려요');
    assert.equal(loginRefusalText('office', null), '로그인하지 못했어요');
  });
});

test('판매 ①②: 직원은 상담·입고하기·내 접수 탭 · 기본 탭 · 머리 제목', () => {
  assert.deepEqual(tabsFor('staff'), [{ id: 'consult', label: '상담' }, { id: 'intake', label: '입고하기' }, { id: 'myslips', label: '내 접수' }]);
  assert.equal(defaultTab('staff'), 'consult');
  assert.equal(defaultTab('office'), 'today');
  assert.equal(defaultTab('admin'), 'today');
  assert.equal(headTitle('staff'), '굳폰 상담');
  assert.equal(headTitle('office'), '굳폰 재고');
  assert.equal(headTitle('admin'), '굳폰 재고');
});

test('판매 ①: parseHash는 그 역할에 없는 탭을 기본 탭으로', () => {
  assert.deepEqual(parseHash('#stock', 'staff'), { tab: 'consult', batchId: null, sub: null });
  assert.deepEqual(parseHash('#batch/abc', 'staff'), { tab: 'consult', batchId: null, sub: null });
  assert.deepEqual(parseHash('#settings', 'staff'), { tab: 'consult', batchId: null, sub: null });
  assert.deepEqual(parseHash('', 'staff'), { tab: 'consult', batchId: null, sub: null });
  assert.deepEqual(parseHash('#consult', 'staff'), { tab: 'consult', batchId: null, sub: null });
  assert.equal(parseHash('#zzz', 'office').tab, 'today');
  assert.equal(parseHash('#today', 'office').tab, 'today');
  assert.equal(parseHash('#today', 'staff').tab, 'consult');
  assert.equal(parseHash('#salesdata', 'office').tab, 'salesdata');
  assert.equal(parseHash('#consult', 'office').tab, 'consult');
  assert.equal(parseHash('#settings', 'office').tab, 'today');
  assert.equal(parseHash('#settings', 'admin').tab, 'settings');
  assert.equal(parseHash('#lookup/A1', 'admin').sub, 'A1');
  assert.equal(parseHash('#batch/abc', 'office').batchId, 'abc');
});

test('parseHash: 탭과 묶음 번호', () => {
  assert.deepEqual(parseHash(''), { tab: 'today', batchId: null, sub: null });
  assert.deepEqual(parseHash('#'), { tab: 'today', batchId: null, sub: null });
  assert.deepEqual(parseHash('#nope'), { tab: 'today', batchId: null, sub: null });
  assert.deepEqual(parseHash('#cost'), { tab: 'cost', batchId: null, sub: null });
  assert.deepEqual(parseHash('#batch/0b2f6a52-1c7b-4e8a-9f10-aa00bb11cc22'),
    { tab: 'pending', batchId: '0b2f6a52-1c7b-4e8a-9f10-aa00bb11cc22', sub: null });
});

test('parseHash: 탭/값', () => {
  assert.deepEqual(parseHash('#lookup/0000001,0000002'), { tab: 'lookup', batchId: null, sub: '0000001,0000002' });
  assert.deepEqual(parseHash('#moves/7d0c1a2b-0000-4000-8000-000000000001'),
    { tab: 'moves', batchId: null, sub: '7d0c1a2b-0000-4000-8000-000000000001' });
  assert.deepEqual(parseHash('#stocktakes/abc'), { tab: 'stocktakes', batchId: null, sub: 'abc' });
  assert.deepEqual(parseHash('#lookup/TESTSN%200001'), { tab: 'lookup', batchId: null, sub: 'TESTSN 0001' });
  assert.deepEqual(parseHash('#lookup/%E0%A4%A'), { tab: 'lookup', batchId: null, sub: null });
  assert.deepEqual(parseHash('#lookup/'), { tab: 'lookup', batchId: null, sub: null });
  assert.deepEqual(parseHash('#zzz/1'), { tab: 'today', batchId: null, sub: null });
});

test('lookupHash: 번호 찾기 바로 가기', () => {
  assert.equal(lookupHash(['0000001', 'TESTSN0001']), '#lookup/0000001,TESTSN0001');
  assert.equal(lookupHash(['A B']), '#lookup/A%20B');
  assert.equal(parseHash(lookupHash(['0000001', 'A B'])).sub, '0000001,A B');
});

test('shouldLogout: 세션이 끝난 401만', () => {
  assert.equal(shouldLogout(401, 'unauthorized', {}), true);
  assert.equal(shouldLogout(401, 'bad_credentials', {}), false);
  assert.equal(shouldLogout(401, 'unauthorized', { keepScreen: true }), false);
  assert.equal(shouldLogout(403, 'forbidden', undefined), false);
  assert.equal(shouldLogout(401, 'unauthorized', undefined), true);
});

test('sameUser: 역할과 이름이 같아야 같은 사람(다른 탭에서 바꿔 로그인하면 이 탭 화면을 비워요)', () => {
  assert.equal(sameUser({ role: 'office', name: '개통실' }, { role: 'office', name: '개통실', notices: [] }), true);
  assert.equal(sameUser({ role: 'staff', name: '김시험' }, { role: 'staff', name: '박시험' }), false);
  assert.equal(sameUser({ role: 'office', name: '개통실' }, { role: 'admin', name: '개통실' }), false);
  assert.equal(sameUser(null, { role: 'staff', name: '김시험' }), false);
  assert.equal(sameUser({ role: 'staff', name: '김시험' }, undefined), false);
});

test('markText: 0이 아닌 표시만', () => {
  // 이름은 폰 수가 아니라 글의 가짓수예요: 네 대여도 글이 두 가지면 두 번만 붙이면 돼요.
  assert.equal(markText({ new_model: 4, name_kinds: 2, text_differs: 3, manual: 1, carrier_unknown: 2, photos_have: 1, photos_want: 2, cost_wait: 0 }),
    '모델 이름 붙일 것 2가지 · 글과 다른 모델 3대 · 손입력 1 · 통신사 모름 2대 · 사진 1/2');
  assert.equal(markText({ text_differs: 1, key_differs: 2, manual: 1 }), '글과 다른 모델 1대 · 바코드와 다른 모델 2대 · 손입력 1');
  assert.equal(markText({ new_model: 0, manual: 0, carrier_unknown: 0, photos_have: 0, photos_want: 0, cost_wait: 0 }), '');
  assert.equal(markText({ new_model: 0, manual: 0, carrier_unknown: 0, photos_have: 0, photos_want: 0, cost_wait: 3 }),
    '원가 대기 3');
  assert.equal(markText({ carrier_unknown: 1, carrier_odd: 1, carrier_guess: 2, cost_wait: 3 }),
    '통신사 모름 1대 · 통신사가 평소와 달라요 1대 · 통신사를 짐작으로 넣었어요 2대 · 원가 대기 3');
  assert.equal(markText({ carrier_odd: 0, carrier_guess: 0 }), '');
  // [확인]하면 출고가가 들어갈 폰은 사람이 넣을 것이 아니에요. 확인한 묶음에서는 두 수가 같아요.
  assert.equal(markText({ carrier_odd: 1, cost_wait: 2, cost_left: 0 }), '통신사가 평소와 달라요 1대');
  assert.equal(markText({ cost_wait: 3, cost_left: 1 }), '원가 대기 1');
  assert.equal(markText({ cost_wait: 2, cost_left: 2 }), '원가 대기 2');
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

test('usualCarrierText: 통신사가 평소와 다를 때의 말', () => {
  assert.equal(usualCarrierText('LG U+', 'supplier'), '이 거래처는 지금까지 늘 LG U+였어요');
  assert.equal(usualCarrierText('자급제', 'model'), '이 모델은 지금까지 늘 자급제였어요');
  assert.equal(usualCarrierText('알뜰폰', 'model'), '이 모델은 지금까지 늘 알뜰폰이었어요');
});

test('modelText·appModelText', () => {
  assert.equal(modelText({ model_name: 'SM-A175N_128G', pet_name: '갤럭시 A17', colour: '그레이' }),
    'SM-A175N_128G · 갤럭시 A17 · 그레이');
  assert.equal(modelText({ model_name: 'SM-A175N_128G', pet_name: null, colour: '그레이' }), 'SM-A175N_128G · 그레이');
  assert.equal(modelText(null), '모델 없음');
  assert.equal(appModelText({ model: '갤럭시 A17', colour: '그레이', capacity: '128GB' }),
    '앱이 읽은 이름: 갤럭시 A17 그레이 128GB');
  // 라벨을 못 읽어서 상품 바코드로 얻은 이름은 그 상자에서 읽은 것이 아니에요
  assert.equal(appModelText({ model: '갤럭시 A17', colour: '그레이', capacity: '128GB', from: 'gtin' }),
    '앱이 보여 준 이름: 갤럭시 A17 그레이 128GB');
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
  // 거래처를 바로잡았는데 그 거래처의 이름을 모르면 서버가 비워요
  assert.equal(eventText({ kind: 'model_bound', reason: '거래처 바꿈', data: { before: 7, after: null } }), '모델 이름 비움');
  assert.equal(eventText({ kind: 'model_bound', reason: '거래처 바꿈', data: { before: 7, after: 9 } }), '모델 이름 붙임');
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

// Task 12 NoOps의 값.
const NO_OPS = {
  restarts: [],
  errors: [],
  backup: { full_at: null, full_ok: null, delta_at: null, delta_ok: null, photos_at: null, photos_ok: null },
  update: { last_check_at: null, last_result: 'none', staged_version: null },
  windows: { build: null, active_hours_start: null, active_hours_end: null, reboot_pending: null, smart_app_control: 'unknown' },
  cloudflared: { version: null, service: null },
  drive: { used_mb: null, free_mb: null },
  restored: null,
};

test('statusRows: 서버 상태 15줄', () => {
  const status = {
    ...NO_OPS, server_version: '0.1.0', mode: 'normal', started_at: 1796360703000, disk_free_mb: 120000,
    db_size_mb: 12, photos_size_mb: 0, clock_offset_ms: null,
    door: { state: 'ok', last_ok_at: null, code_ver: '2', needs_redeploy: true }, can_update_now: false,
  };
  const rows = statusRows(status);
  assert.equal(rows.length, 15);
  assert.deepEqual(rows.map(r => r[0]), [
    '서버 판', '상태', '켠 때', '남은 디스크', 'DB 크기', '사진 크기', '시계 차이', '출퇴근 연결', '출퇴근 스크립트',
    '터널', '마지막 전체 백업', '드라이브', '업데이트', '스마트 앱 컨트롤', '되살린 서버',
  ]);
  for (const want of [
    ['서버 판', '0.1.0'], ['상태', '정상'], ['켠 때', '12-04 14:05'], ['남은 디스크', '117.2GB'], ['DB 크기', '12MB'],
    ['사진 크기', '0MB'], ['시계 차이', '아직 몰라요'], ['출퇴근 연결', '연결됨'],
    ['출퇴근 스크립트', '새 버전으로 다시 배포해 주세요'], ['마지막 전체 백업', '아직 몰라요'], ['업데이트', '아직 몰라요'],
    ['스마트 앱 컨트롤', '아직 몰라요'], ['되살린 서버', '아니요'], ['터널', '아직 몰라요'], ['드라이브', '아직 몰라요'],
  ]) {
    assert.ok(rows.some(r => r[0] === want[0] && r[1] === want[1]), `${want[0]}: ${want[1]}`);
  }
  const quota = statusRows({ ...status, door: { ...status.door, state: 'quota', needs_redeploy: false } });
  // 점검 DOOR-2: 안 되는 까닭(연결 상태)을 그대로 말해요.
  const doorRow = state => statusRows({ ...status, door: { ...status.door, state } }).find(r => r[0] === '출퇴근 연결')[1];
  assert.equal(doorRow('bad_key'), '연결 키가 달라요');
  assert.equal(doorRow('old_deploy'), '출퇴근 코드가 예전 버전이에요');
  assert.equal(doorRow('access_setting'), '웹 앱 접근 설정이 바뀌었어요');
  assert.equal(doorRow('quota'), '구글 사용량이 넘쳤어요');
  assert.equal(doorRow('unreachable'), '닿지 않아요(인터넷 확인)');
  assert.equal(doorRow('not_active'), '이 PC가 재고 서버가 아니에요');
  assert.equal(doorRow('what'), '안 돼요');
  assert.equal(doorRow(undefined), '안 돼요');
  assert.equal(new Set(['bad_key', 'old_deploy', 'access_setting', 'quota', 'unreachable'].map(doorRow)).size, 5);
  assert.ok(quota.some(r => r[0] === '출퇴근 스크립트' && r[1] === '2'));
  const more = statusRows({
    ...status, mode: 'moving', disk_free_mb: null, clock_offset_ms: -1499,
    update: { last_check_at: 1796360703000, last_result: 'rolled_back', staged_version: null },
    windows: { ...NO_OPS.windows, smart_app_control: 'eval' },
    restored: { at: 1796360703000 },
    cloudflared: { version: '2026.11.0', service: 'running' },
    drive: { used_mb: 300, free_mb: 15000 },
  });
  for (const want of [
    ['상태', '옮기는 중(보기만 돼요)'], ['남은 디스크', '아직 몰라요'], ['시계 차이', '-1초'],
    ['업데이트', '12-04 14:05 · 새 판이 안 돼서 이전 판으로 되돌림'], ['스마트 앱 컨트롤', '평가 중'],
    ['되살린 서버', '12-04 14:05에 되살림'], ['터널', '돌아가요 · 2026.11.0'], ['드라이브', '14.6GB 남음 · 300MB 씀'],
  ]) {
    assert.ok(more.some(r => r[0] === want[0] && r[1] === want[1]), `${want[0]}: ${want[1]}`);
  }
  const cf = svc => statusRows({ ...status, cloudflared: { version: null, service: svc } }).find(r => r[0] === '터널')[1];
  assert.equal(cf('stopped'), '멈춤');
  assert.equal(cf('missing'), '없음');
  assert.equal(cf('unknown'), '아직 몰라요');
  const drive = statusRows({ ...status, drive: { used_mb: null, free_mb: 512 } }).find(r => r[0] === '드라이브')[1];
  assert.equal(drive, '512MB 남음');
  // 하는 중인 백업도 시각만 나와서 끝난 것처럼 보였어요(설치하는 날 이 줄로 첫 백업을 확인해요). 하다가 서버가 꺼지면 결과가 끝내 안 적혀요.
  const T = 1796360703000;
  const full = (full_at, full_ok) => statusRows({ ...status, sent_at: T, backup: { ...NO_OPS.backup, full_at, full_ok } })
    .find(r => r[0] === '마지막 전체 백업')[1];
  assert.equal(full(T, true), '12-04 14:05 · 성공');
  assert.equal(full(T, false), '12-04 14:05 · 실패');
  assert.equal(full(T, null), '12-04 14:05 · 하는 중');
  assert.equal(full(T - 3_600_000, null), '12-04 13:05 · 하는 중');
  assert.equal(full(T - 3_600_001, null), '12-04 13:05 · 끝나지 않음');
  assert.equal(full(null, null), '아직 몰라요');
});

test('updateResultText: 업데이트 결과 코드 → 쉬운 말', () => {
  for (const [code, text] of [
    ['none', '아직 없음'], ['staged', '새 판 받아 둠(다시 켤 때 바뀌어요)'], ['installed', '새 판으로 바꿈'],
    ['rolled_back', '새 판이 안 돼서 이전 판으로 되돌림'], ['bad_signature', '서명이 맞지 않아 받지 않음'],
    ['self_test_failed', '새 판 점검 실패'], ['skipped', '윈도우가 다시 시작을 기다려서 건너뜀'],
    ['what', '알 수 없음'], [null, '알 수 없음'],
  ]) assert.equal(updateResultText(code), text, String(code));
  // 점검 OPS-7: '건너뜀'은 윈도우가 다시 시작을 기다릴 때만 나와요. 그 까닭을 말해요.
  assert.ok(updateResultText('skipped').includes('다시 시작'));
});

test('statusSummary: 가장 급한 것 한 줄', () => {
  const T = 1796360703000;
  const ok = {
    ...NO_OPS, mode: 'normal', sent_at: T, disk_free_mb: 120000, door: { state: 'ok' },
    backup: { ...NO_OPS.backup, full_at: T - 3_600_000, full_ok: true },
    update: { last_check_at: T, last_result: 'installed', staged_version: null },
    windows: { ...NO_OPS.windows, smart_app_control: 'off' },
  };
  assert.deepEqual(statusSummary(ok), { level: 'ok', text: '서버 정상' });
  assert.deepEqual(statusSummary({ ...ok, mode: 'moving' }), { level: 'bad', text: '서버 상태: 옮기는 중(보기만 돼요)' });
  // 둘 다 나쁘면 앞 차례(모드)가 이겨요.
  assert.equal(statusSummary({ ...ok, mode: 'not_active', door: { state: 'quota' } }).text, '서버 상태: 쉬는 서버');
  // 점검 DOOR-2: 맨 위 한 줄도 까닭을 붙여요. 모르는 상태는 예전 글 그대로예요.
  assert.deepEqual(statusSummary({ ...ok, door: { state: 'quota' } }),
    { level: 'bad', text: '출퇴근 연결이 안 돼요: 구글 사용량이 넘쳤어요' });
  assert.deepEqual(statusSummary({ ...ok, door: { state: 'bad_key' } }),
    { level: 'bad', text: '출퇴근 연결이 안 돼요: 연결 키가 달라요' });
  assert.deepEqual(statusSummary({ ...ok, door: { state: 'unreachable' } }),
    { level: 'bad', text: '출퇴근 연결이 안 돼요: 닿지 않아요(인터넷 확인)' });
  assert.deepEqual(statusSummary({ ...ok, door: { state: 'what' } }), { level: 'bad', text: '출퇴근 연결이 안 돼요' });
  assert.deepEqual(statusSummary({ ...ok, door: {} }), { level: 'bad', text: '출퇴근 연결이 안 돼요' });
  for (const code of ['rolled_back', 'bad_signature', 'self_test_failed']) {
    const r = statusSummary({ ...ok, update: { ...ok.update, last_result: code } });
    assert.deepEqual(r, { level: 'bad', text: `업데이트: ${updateResultText(code)}` });
  }
  assert.deepEqual(statusSummary({ ...ok, disk_free_mb: 2047 }), { level: 'warn', text: '남은 디스크가 적어요 (2.0GB)' });
  assert.equal(statusSummary({ ...ok, disk_free_mb: 2048 }).level, 'ok');
  assert.equal(statusSummary({ ...ok, disk_free_mb: null }).level, 'ok');
  assert.deepEqual(statusSummary({ ...ok, backup: { ...ok.backup, full_ok: false } }),
    { level: 'warn', text: '마지막 전체 백업이 실패했어요' });
  assert.deepEqual(statusSummary({ ...ok, backup: { ...ok.backup, full_at: T - 86_400_001 } }),
    { level: 'warn', text: '전체 백업이 하루 넘게 없어요' });
  assert.equal(statusSummary({ ...ok, backup: { ...ok.backup, full_at: T - 86_400_000 } }).level, 'ok');
  assert.equal(statusSummary({ ...ok, backup: { ...NO_OPS.backup } }).level, 'ok');
  // 점검 CONTRACT-1 · OPSSAFE-2: 전체 백업은 되는데 10분 백업이나 사진 백업이 안 되면 '서버 정상'이라고 하지 않아요(주의).
  const bak = more => ({ ...ok, backup: { ...ok.backup, ...more } });
  assert.deepEqual(statusSummary(bak({ delta_at: T - 600_000, delta_ok: false })), { level: 'warn', text: '10분 백업이 실패했어요' });
  assert.deepEqual(statusSummary(bak({ photos_at: T - 600_000, photos_ok: false })), { level: 'warn', text: '사진 백업이 실패했어요' });
  // 전체 백업보다 먼저 실패한 10분 백업은 그 전체 백업에 다 들어 있어요: 다음에 바뀔 때까지 남는 옛 실패로 아침마다 묻지 않아요.
  assert.equal(statusSummary(bak({ delta_at: T - 7_200_000, delta_ok: false })).level, 'ok');
  assert.equal(statusSummary(bak({ delta_at: null, delta_ok: false })).level, 'ok');
  assert.equal(statusSummary(bak({ full_at: null, full_ok: null, delta_at: T - 600_000, delta_ok: false })).level, 'ok');
  // 전체 백업의 일이 먼저예요.
  assert.equal(statusSummary(bak({ full_ok: false, delta_at: T - 600_000, delta_ok: false, photos_ok: false })).text, '마지막 전체 백업이 실패했어요');
  assert.equal(statusSummary(bak({ full_at: T - 90_000_000, delta_at: T - 600_000, delta_ok: false })).text, '전체 백업이 하루 넘게 없어요');
  // 다 됐거나 아직 모르면(처음 설치) 조용해요.
  assert.deepEqual(statusSummary(bak({ delta_at: T - 600_000, delta_ok: true, photos_at: T - 600_000, photos_ok: true })), { level: 'ok', text: '서버 정상' });
  assert.deepEqual(statusSummary(bak({ delta_at: T - 1000, delta_ok: null, photos_at: T - 1000, photos_ok: null })), { level: 'ok', text: '서버 정상' });
  assert.deepEqual(statusSummary({ ...ok, windows: { ...ok.windows, smart_app_control: 'on' } }),
    { level: 'warn', text: '스마트 앱 컨트롤: 켜짐' });
  assert.deepEqual(statusSummary({ ...ok, windows: { ...ok.windows, smart_app_control: 'eval' } }),
    { level: 'warn', text: '스마트 앱 컨트롤: 평가 중' });
  assert.equal(statusSummary(null).level, 'bad');
});

test('replacesQuestion·linesToList·deviceText·importText·addressText', () => {
  assert.equal(replacesQuestion({ person: '김시험', replaces: { device_id: 7, model: 'SM-B000X' } }),
    '승인하면 김시험 님의 예전 폰(SM-B000X)이 해제돼요. 승인할까요?');
  assert.equal(replacesQuestion({ person: '김시험', replaces: { device_id: 7, model: null } }),
    '승인하면 김시험 님의 예전 폰(모델 모름)이 해제돼요. 승인할까요?');
  assert.equal(replacesQuestion({ person: '김시험', replaces: null }), null);
  assert.deepEqual(linesToList(' 여신\r\n\n카드 \n여신'), ['여신', '카드']);
  assert.deepEqual(linesToList(''), []);
  assert.equal(deviceText({ kind: 'pc', state: 'pending', shared: false }), '브라우저 · 대기');
  assert.equal(deviceText({ kind: 'app', state: 'approved', shared: true }), '공용 폰 · 승인됨');
  assert.equal(deviceText({ kind: 'app', state: 'rejected', shared: false }), '폰 · 거절됨');
  assert.equal(deviceText({ kind: 'app', state: 'released', shared: false }), '폰 · 해제됨');
  assert.equal(deviceText({ kind: 'pc', state: 'pending', shared: false, as: 'staff' }), '브라우저 · 대기 · 직원으로');
  assert.equal(deviceText({ kind: 'pc', state: 'approved', shared: false, as: 'office' }), '브라우저 · 승인됨 · 개통실로');
  assert.equal(deviceText({ kind: 'pc', state: 'approved', shared: false, as: 'admin' }), '브라우저 · 승인됨 · 관리자로');
  assert.equal(deviceText({ kind: 'pc', state: 'pending', shared: false, as: null }), '브라우저 · 대기');
  assert.equal(deviceText({ kind: 'app', state: 'approved', shared: false, app_version: '0.3.0' }), '폰 · 승인됨 · 앱 0.3.0');
  assert.equal(deviceText({ kind: 'app', state: 'approved', shared: false, app_version: null }), '폰 · 승인됨');
  assert.equal(importText({ add_names: 1, add_colours: 2, change: 1, same: 1 }), '새 모델명 1 · 새 색상 2 · 바뀜 1 · 그대로 1');
  assert.equal(addressText('https://inv.example.test'), 'https://inv.example.test');
  assert.equal(addressText(null), '설치 전이에요');
});

test('deviceActions: 기기 줄의 단추(거절된 줄도 해제할 수 있어요)', () => {
  assert.deepEqual(deviceActions({ kind: 'pc', state: 'pending', shared: false }), ['approve', 'reject']);
  assert.deepEqual(deviceActions({ kind: 'app', state: 'approved', shared: false }), ['share', 'release']);
  assert.deepEqual(deviceActions({ kind: 'app', state: 'approved', shared: true }), ['release']);
  assert.deepEqual(deviceActions({ kind: 'pc', state: 'approved', shared: false }), ['release']);
  assert.deepEqual(deviceActions({ kind: 'pc', state: 'rejected', shared: false }), ['release']);
  assert.deepEqual(deviceActions({ kind: 'app', state: 'rejected', shared: false }), ['release']);
  assert.deepEqual(deviceActions({ kind: 'pc', state: 'released', shared: false }), []);
});

test('shareQuestion: [공용 폰으로]는 먼저 물어요(ADMIN-10: 누르면 그 폰이 이름을 잊고 되돌리는 단추가 없어요)', () => {
  const q = shareQuestion({ person: '김직원', model: '가상폰' });
  assert.equal(q, '김직원 님의 폰(가상폰)을 공용 폰으로 바꾸면 이 폰은 이름 없이 열리고 접수와 단가표 칸을 쓸 수 없어요. '
    + '되돌리려면 [해제]한 뒤 그 폰에서 다시 로그인해야 해요. 바꿀까요?');
  for (const words of ['김직원', '공용 폰', '해제']) assert.ok(q.includes(words), words);
  assert.ok(shareQuestion({ person: '김직원', model: null }).startsWith('김직원 님의 폰을 공용 폰으로'));
  for (const d of [{ person: null, model: '가상폰' }, { model: null }, null, undefined]) {
    const text = shareQuestion(d);
    assert.ok(text.startsWith('이 폰을 공용 폰으로 바꾸면') && text.includes('해제') && text.endsWith('바꿀까요?'), text);
  }
});

test('placeOffQuestion: 매장 짝인 위치의 쓰기를 끌 때만 물어요(ADMIN-12)', () => {
  assert.equal(placeOffQuestion('다산', ['다산점']),
    "'다산' 위치는 출퇴근 매장 다산점의 짝이에요. 쓰기를 끄면 그 매장 직원 앱에 '재고 위치와 이어지지 않았어요'가 나와요. 끌까요?");
  const two = placeOffQuestion('본점', ['가상1점', '가상2점']);
  assert.ok(two.includes("'본점'") && two.includes('가상1점, 가상2점'), two);
  assert.equal(placeOffQuestion('다산', []), null);
  assert.equal(placeOffQuestion('다산', null), null);
  assert.equal(placeOffQuestion('다산', undefined), null);
  // 겹친 이름은 한 번만, 글이 아닌 것은 빼요.
  assert.ok(placeOffQuestion('다산', ['다산점', '다산점', '', null]).includes('출퇴근 매장 다산점의 짝'));
});

test('officeToSend: 명단에 없는 이름은 보내지 않고 뺀 것으로 알려요(ADMIN-6: 하나라도 섞이면 서버가 저장을 통째로 거절해요)', () => {
  assert.deepEqual(officeToSend(['박시험', '김새'], ['김새', '이직원']), { send: ['김새'], dropped: ['박시험'] });
  assert.deepEqual(officeToSend(['김새', '이직원'], ['김새', '이직원']), { send: ['김새', '이직원'], dropped: [] });
  assert.deepEqual(officeToSend([], ['김새']), { send: [], dropped: [] });
  // 겹친 이름은 한 번만(서버는 겹친 이름도 거절해요).
  assert.deepEqual(officeToSend(['김새', '김새', '박시험', '박시험'], ['김새']), { send: ['김새'], dropped: ['박시험'] });
  assert.deepEqual(officeToSend(['박시험'], null), { send: [], dropped: ['박시험'] });
  assert.deepEqual(officeToSend(null, ['김새']), { send: [], dropped: [] });
});

test('officeMerge: 방금 읽은 저장된 이름에 이 화면에서 바꾼 체크만 얹어요(PCADMIN-8: 다른 PC가 넣은 사람을 빼지 않게)', () => {
  const roster = ['김새', '박시험', '이직원', '최시험'];
  // 다른 PC가 넣은 최시험은 그대로 두고, 여기서 켠 사람은 더하고 끈 사람은 빼요. 차례는 명단 차례예요.
  assert.deepEqual(officeMerge(['최시험', '박시험'], [['이직원', true], ['박시험', false]], roster),
    { send: ['이직원', '최시험'], dropped: [] });
  // 바꾼 것이 없으면 저장된 그대로예요. 이미 저장된 대로인 체크도 그대로예요.
  assert.deepEqual(officeMerge(['박시험'], [], roster), { send: ['박시험'], dropped: [] });
  assert.deepEqual(officeMerge(['박시험'], [['박시험', true], ['김새', false]], roster), { send: ['박시험'], dropped: [] });
  // 그사이 명단에서 빠진 사람은 보내지 않고 뺀 것으로 알려요(officeToSend와 같아요).
  assert.deepEqual(officeMerge(['박시험', '나간이'], [['또나간이', true], ['김새', true]], roster),
    { send: ['김새', '박시험'], dropped: ['나간이', '또나간이'] });
  assert.deepEqual(officeMerge(null, null, null), { send: [], dropped: [] });
});

test('officeSavedText: 저장한 뒤 글 — 뺀 이름이 있으면 같이 알려요', () => {
  assert.equal(officeSavedText([]), '저장했어요');
  assert.equal(officeSavedText(['박시험']), '저장했어요. 명단에 없는 박시험은(는) 개통실에서 뺐어요');
  assert.equal(officeSavedText(['박시험', '최시험']), '저장했어요. 명단에 없는 박시험, 최시험은(는) 개통실에서 뺐어요');
});

test('rosterRefreshText: [명단 새로 받기] 뒤 글 — 끊은 로그인 수를 알려요(3차 점검 A5-setup-1)', () => {
  // 0이면 까닭을 단정하지 않아요(새 눈 점검: 비밀번호를 바꾼 사람의 앱이 먼저 끊겼어도 0이에요). 이미 끊겼거나, 퇴사 예정
  // (마지막 근무일이 오늘이나 앞날)은 아직 명단에 있어서 다음 날 끊긴다고 같이 알려요.
  assert.equal(rosterRefreshText({ ended: 0, staff: [] }),
    '명단을 새로 받았어요. 이번에 새로 끊은 로그인은 없어요(이미 끊겼거나, 퇴사 예정인 사람은 마지막 근무일 다음 날 끊겨요)');
  assert.equal(rosterRefreshText({ ended: 1 }), '명단을 새로 받았어요. 명단에서 빠졌거나 비밀번호가 바뀐 사람의 로그인 1개를 끊었어요');
  assert.equal(rosterRefreshText({ ended: 3 }), '명단을 새로 받았어요. 명단에서 빠졌거나 비밀번호가 바뀐 사람의 로그인 3개를 끊었어요');
  // 수를 모르면(이상한 답) 받았다는 말만 해요.
  for (const odd of [{}, null, undefined, { ended: -1 }, { ended: 1.5 }, { ended: '2' }, { ended: null }]) {
    assert.equal(rosterRefreshText(odd), '명단을 새로 받았어요');
  }
});

test('rosterBarText: [명단 새로 받기] 옆 흐린 글에 방금 받은 결과(끊은 로그인 수)를 남겨요(4차 점검 B6-roster-1)', () => {
  // 결과 글은 4초 토스트로만 뜨면 놓쳐요: ① · ⑤ 칸을 다시 그려도 받은 때 글 앞에 남아요.
  const at = Date.UTC(2026, 11, 20, 1, 5);
  const when = `출퇴근 명단 받은 때 ${fmtKst(at)} · 한 시간마다 저절로 받아요`;
  const cut = rosterRefreshText({ ended: 1 });
  assert.equal(rosterBarText(cut, at), `${cut} · ${when}`);
  assert.ok(rosterBarText(cut, at).includes('로그인 1개를 끊었어요'));
  assert.equal(rosterBarText(rosterRefreshText({ ended: 0 }), null), `${rosterRefreshText({ ended: 0 })} · 한 시간마다 저절로 받아요`);
  // 아직 누르지 않았거나 받지 못했으면 지금처럼 받은 때 글만이에요.
  assert.equal(rosterBarText('', at), when);
  assert.equal(rosterBarText('', null), '한 시간마다 저절로 받아요');
  assert.equal(rosterBarText('', undefined), '한 시간마다 저절로 받아요');
  // 화면: 누르면 결과 글을 모듈 값에 두고(못 받으면 비움) 다시 그린 칸이 그 글을 그려요. 설정 화면을 새로 열면 비워요.
  const view = fs.readFileSync(new URL('../view-settings.js', import.meta.url), 'utf8');
  assert.ok(view.includes("let rosterNote = '';"), '모듈 값');
  const bar = view.slice(view.indexOf('function rosterBar('), view.indexOf('function officeChecks('));
  assert.match(bar, /rosterNote = rosterRefreshText\(await api\('POST', '\/roster\/refresh', \{\}\)\);\s*toast\(rosterNote\);/, '받으면 결과 글을 남기고 토스트도 띄워요');
  // 5차 점검 G2-3: 못 받으면 지난 결과 글 대신 못 받은 글을 남겨요(토스트만 띄우면 놓치고, 끊긴 줄 알고 자리를 떠요).
  assert.match(bar, /catch \(e\) \{\s*(\/\/[^\n]*\s*)*rosterNote = rosterFailText\(e\);\s*toast\(e\.message\);/, '못 받으면 못 받은 글을 남겨요');
  assert.ok(bar.includes('rosterBarText(rosterNote, fetchedAt)'), '다시 그린 칸이 결과 글을 그려요');
  const open = view.slice(view.indexOf('export async function renderSettings('));
  assert.match(open, /^export async function renderSettings\(root, ctx\) \{\s*(\/\/[^\n]*\s*)*rosterNote = '';/, '설정 화면을 새로 열면 비워요');
});

test('rosterFailText: [명단 새로 받기]를 못 했으면 옆 흐린 글에 로그인을 끊지 못했다고 남겨요(5차 점검 G2-3)', () => {
  // 서버가 출퇴근에 닿지 못하면(503 attendance_down) 아무 로그인도 끊지 않아요. 4초 토스트로만 띄우면 놓치고, 눌렀으니 끊긴 줄 알아요.
  const down = { status: 503, code: 'attendance_down', message: '출퇴근 연결이 안 돼요. 잠시 뒤 다시 해 주세요' };
  assert.equal(rosterFailText(down), '명단을 받지 못해 로그인을 끊지 못했어요: 출퇴근 연결이 안 돼요. 잠시 뒤 다시 해 주세요');
  const net = { status: 0, code: 'network', message: '서버에 닿지 않아요. 잠깐 뒤 다시 해 주세요' };
  assert.equal(rosterFailText(net), '명단을 받지 못해 로그인을 끊지 못했어요: 서버에 닿지 않아요. 잠깐 뒤 다시 해 주세요');
  // 까닭 글이 없거나 이상하면 다시 누르라는 말만 해요.
  for (const odd of [{}, null, undefined, { message: '' }, { message: '   ' }, { message: 3 }]) {
    assert.equal(rosterFailText(odd), '명단을 받지 못해 로그인을 끊지 못했어요. 잠시 뒤 다시 눌러 주세요', JSON.stringify(odd));
  }
  // 받은 때 글과 같이 보여요(받은 때는 예전 그대로라, 이번에 받지 못한 것을 앞에 둬요).
  const at = Date.UTC(2026, 11, 20, 1, 5);
  assert.equal(rosterBarText(rosterFailText(down), at),
    `명단을 받지 못해 로그인을 끊지 못했어요: 출퇴근 연결이 안 돼요. 잠시 뒤 다시 해 주세요 · 출퇴근 명단 받은 때 ${fmtKst(at)} · 한 시간마다 저절로 받아요`);
});

test('officeChecked: [명단 새로 받기]로 다시 그릴 때 저장하지 않은 체크를 그대로 얹어요(새 눈 점검 DOOR-3)', () => {
  const saved = ['박시험', '김새'];
  // 보통(저장한 뒤 · 처음 그릴 때): 저장된 이름이면 체크.
  assert.equal(officeChecked('박시험', saved, null), true);
  assert.equal(officeChecked('이직원', saved, null), false);
  assert.equal(officeChecked('박시험', saved, undefined), true);
  // 다시 그릴 때: 화면에 있던 체크가 저장된 값보다 먼저예요(체크만 하고 저장하지 않은 것 · 풀기만 한 것).
  const kept = new Map([['이직원', true], ['박시험', false]]);
  assert.equal(officeChecked('이직원', saved, kept), true);
  assert.equal(officeChecked('박시험', saved, kept), false);
  // 화면에 없던 이름(명단에 새로 들어온 사람 · 흐린 줄이던 사람)은 저장된 값이에요.
  assert.equal(officeChecked('김새', saved, kept), true);
  assert.equal(officeChecked('새사람', saved, kept), false);
  // 저장된 값을 못 읽었거나 꼴이 다르면 체크하지 않아요.
  assert.equal(officeChecked('박시험', null, null), false);
  assert.equal(officeChecked('박시험', undefined, new Map()), false);
  assert.equal(officeChecked('박시험', saved, new Map([['박시험', 'yes']])), false);
});

test('minVersionCheck: 최소 앱 버전을 저장하기 전에 막히는 폰을 세고 물을 글을 줘요(ADMIN-7)', () => {
  const phone = (app_version, more = {}) => ({ kind: 'app', state: 'approved', shared: false, app_version, ...more });
  const two = [phone('0.7.3'), phone('0.7.2')];
  // 0.7.3을 치려다 7.0.3: 두 대 다 막혀요.
  const typo = minVersionCheck('7.0.3', '0.7.2', two);
  assert.equal(typo.error, undefined);
  assert.equal(typo.blocked, 2);
  assert.ok(typo.question.includes('7.0.3') && typo.question.includes('2대'), typo.question);
  const one = minVersionCheck('0.7.3', '0.7.2', two);
  assert.equal(one.blocked, 1);
  assert.ok(one.question.includes('0.7.3') && one.question.includes('1대'), one.question);
  // 막히는 폰이 없으면 묻지 않아요.
  assert.deepEqual(minVersionCheck('0.7.2', '0.7.1', two), { blocked: 0, unknown: 0, question: null });
  // 모양이 틀리면 저장하지 않고 알려요(빈 칸 · 숫자 둘 · 글자 · 앞뒤 빈칸 · v).
  for (const bad of ['0.73', '', ' ', '1.2.3.4', 'a.b.c', '0.7.x', 'v0.7.3', '0.7.3 ', '0..3', '-1.0.0', '4294967296.0.0', null, undefined]) {
    assert.deepEqual(minVersionCheck(bad, '0.7.2', two), { error: '숫자.숫자.숫자로 적어 주세요(예: 0.7.3)' }, String(bad));
  }
  // 숫자로 견줘요: 0.10.0은 0.9.0보다 높아요.
  assert.equal(minVersionCheck('0.10.0', '0.9.0', [phone('0.9.0')]).blocked, 1);
  assert.equal(minVersionCheck('0.9.0', '0.8.0', [phone('0.10.0')]).blocked, 0);
  assert.equal(minVersionCheck('1.0.0', '0.9.0', [phone('0.99.99')]).blocked, 1);
  // 브라우저 · 해제 · 거절 · 대기 기기는 세지 않아요. 공용 폰은 세요.
  const mixed = [
    { kind: 'pc', state: 'approved', app_version: '0.1.0' },
    phone('0.1.0', { state: 'released' }), phone('0.1.0', { state: 'rejected' }), phone('0.1.0', { state: 'pending' }),
    phone('0.1.0', { shared: true }),
  ];
  assert.equal(minVersionCheck('0.7.3', '0.7.2', mixed).blocked, 1);
  // 지금 값과 같으면(바뀌는 것이 없어요) 묻지 않아요. 내려도 여전히 막히는 폰이 있으면 물어요.
  assert.equal(minVersionCheck('0.7.3', '0.7.3', two).question, null);
  assert.equal(minVersionCheck('0.7.3', '0.7.3', two).blocked, 1);
  assert.ok(minVersionCheck('0.7.3', '7.0.3', two).question.includes('1대'));
  // 판을 모르는 폰(아직 입고·이동을 안 한 폰): 올릴 때는 막힐 수 있다고 물어요. 내릴 때는 묻지 않아요.
  const unknown = [phone(null), phone('0.7.3')];
  const up = minVersionCheck('0.7.3', '0.7.2', unknown);
  assert.deepEqual([up.blocked, up.unknown], [0, 1]);
  assert.ok(up.question.includes('모르는 폰 1대'), up.question);
  assert.equal(minVersionCheck('0.7.1', '0.7.2', unknown).question, null);
  const both = minVersionCheck('0.7.4', '0.7.2', unknown);
  assert.deepEqual([both.blocked, both.unknown], [1, 1]);
  assert.ok(both.question.includes('폰 1대') && both.question.includes('모르는 폰 1대'), both.question);
  // 지금 값이 없거나 모르는 꼴이면 올리는 것으로 봐요.
  assert.ok(minVersionCheck('0.7.3', null, unknown).question);
  // 기기 목록을 읽지 못했으면(null) 올릴 때 한 번 물어요.
  const unread = minVersionCheck('7.0.3', '0.7.2', null);
  assert.deepEqual([unread.blocked, unread.unknown], [0, 0]);
  assert.ok(unread.question.includes('7.0.3') && unread.question.includes('읽지 못했어요'), unread.question);
  assert.equal(minVersionCheck('0.7.1', '0.7.2', null).question, null);
  assert.equal(minVersionCheck('0.7.2', '0.7.2', null).question, null);
  // 승인된 폰이 하나도 없으면 묻지 않아요.
  assert.equal(minVersionCheck('7.0.3', '0.7.2', []).question, null);
});

test('appVersionsText: 지금 폰 앱 판 한 줄(높은 판부터, 모르는 폰은 맨 뒤)', () => {
  const phone = (app_version, state = 'approved') => ({ kind: 'app', state, shared: false, app_version });
  assert.equal(appVersionsText([phone('0.7.2'), phone('0.10.0'), phone('0.7.2'), phone(null), { kind: 'pc', state: 'approved' },
    phone('0.1.0', 'released')]), '0.10.0 1대 · 0.7.2 2대 · 모름 1대');
  assert.equal(appVersionsText([phone('0.7.3')]), '0.7.3 1대');
  assert.equal(appVersionsText([]), '승인된 폰이 없어요');
  assert.equal(appVersionsText([{ kind: 'pc', state: 'approved' }]), '승인된 폰이 없어요');
  assert.equal(appVersionsText(null), '읽지 못했어요');
});

// ── 2단계(계획 2B) ──

test('unitStateText: 2단계 상태 글', () => {
  assert.equal(unitStateText({ state: 'transit', place_name: '본점', to_place_name: '다산' }, '창동'), '이동중(창동→다산)');
  assert.equal(unitStateText({ state: 'transit', place_name: '본점', to_place_name: '창동' }), '이동중(본점→창동)');
  assert.equal(unitStateText({ state: 'out', out_kind: 'sale', confirmed: false }), '나감(판매) · 확인 전');
  assert.equal(unitStateText({ state: 'out', out_kind: 'sale', confirmed: true }), '나감(판매)');
  assert.equal(unitStateText({ state: 'out', out_kind: 'return', confirmed: true }), '나감(반품)');
  assert.equal(unitStateText({ state: 'out', out_kind: 'lost', confirmed: true }), '나감(분실)');
  assert.equal(unitStateText({ state: 'customer_out' }), '고객분출');
  assert.equal(unitStateText({ state: 'unknown' }), '등록 안 됨');
  assert.equal(unitStateText({ state: 'stock' }), '재고');
  assert.equal(unitStateText({ state: 'pending' }), '확인 대기');
  assert.equal(unitStateText({ state: 'rejected' }), '반려');
});

test('actionKindText: 일 글', () => {
  assert.equal(actionKindText('sell'), '판매(개통)');
  assert.equal(actionKindText('receive_other'), '수령 변경');
  assert.equal(actionKindText('defect_on'), '불량');
  assert.equal(actionKindText('defect_off'), '정상');
  assert.equal(actionKindText('fix_place'), '위치 고치기');
  assert.equal(actionKindText('zzz'), 'zzz');
});

test('eventText: 2단계 기록', () => {
  assert.equal(eventText({ kind: 'unit_sold', reason: null }), '판매(개통)');
  assert.equal(eventText({ kind: 'unit_returned', reason: '초기 불량' }), '반품: 초기 불량');
  assert.equal(eventText({ kind: 'unit_defect', reason: '불량' }), '불량');
  assert.equal(eventText({ kind: 'unit_defect', reason: '정상' }), '정상');
  // 화면 U3: 폰클 넣음 표시
  assert.equal(eventText({ kind: 'pk_done', reason: null, data: { done: true } }), '폰클에 넣음');
  assert.equal(eventText({ kind: 'pk_done', reason: null, data: { done: false } }), '폰클 넣음 표시 지움');
  assert.equal(eventText({ kind: 'check_done', reason: null }), '확인했어요');
  assert.equal(eventText({ kind: 'check_done', reason: '전화함' }), '확인했어요: 전화함');
  assert.equal(eventText({ kind: 'stocktake_done' }), '재고조사');
  assert.equal(eventText({ kind: 'unit_taken_over', reason: '박스가 옴' }), '이관: 박스가 옴');
  assert.equal(eventText({ kind: 'send_cancelled', reason: '잘못 보냄' }), '보내기 취소: 잘못 보냄');
  assert.equal(eventText({ kind: 'out_cancelled', reason: '잘못 팜' }), '나감 취소: 잘못 팜');
});

test('markText: 판매됨·예전에 나감', () => {
  assert.equal(markText({ sold_unconfirmed: 1, out_before: 2, manual: 1 }), '판매됨 1대(확인 전) · 예전에 나감 2대 · 손입력 1');
  assert.equal(markText({ sold_unconfirmed: 0, out_before: 0 }), '');
});

test('titleFor: 확인할 것 수', () => {
  assert.equal(titleFor(3, 2), '(3) 확인 대기 · 확인할 것 2');
  assert.equal(titleFor(3, 0), '(3) 확인 대기');
  assert.equal(titleFor(0, 2), '확인할 것 2');
  assert.equal(titleFor(0, 0), '굳폰 재고');
});

test('confirmDoneText·undoConfirmText', () => {
  assert.equal(confirmDoneText({ stock_count: 5, sold_count: 1, cost_wait_count: 2 }), '확인했어요. 재고 5대, 판매됨 1대, 원가 대기 2대');
  assert.equal(confirmDoneText({ stock_count: 5, sold_count: 0, cost_wait_count: 0 }), '확인했어요. 재고 5대, 원가 대기 0대');
  assert.equal(undoConfirmText({ kept: 2 }), '확인을 취소했어요. 판매·이동된 2대는 그대로 뒀어요');
  assert.equal(undoConfirmText({ kept: 0 }), '확인을 취소했어요');
});

test('stockQuery: 두 글자에서 40글자까지', () => {
  const err = { error: '두 글자에서 40글자까지 넣어 주세요' };
  assert.deepEqual(stockQuery('  '), { q: '' });
  assert.deepEqual(stockQuery(''), { q: '' });
  assert.deepEqual(stockQuery('1'), err);
  assert.deepEqual(stockQuery(' 1 '), err);
  assert.deepEqual(stockQuery(' 17 256 '), { q: '17 256' });
  assert.deepEqual(stockQuery('a'.repeat(41)), err);
  const forty = `${'a'.repeat(20)} ${'b'.repeat(20)}`;
  assert.deepEqual(stockQuery(forty), { q: forty });
});

test('stockCellText·countCell: 0은 비워요', () => {
  assert.equal(stockCellText({ stock: 3, pending: 1 }), '3(+1)');
  assert.equal(stockCellText({ stock: 3, pending: 0 }), '3');
  assert.equal(stockCellText({ stock: 0, pending: 2 }), '0(+2)');
  assert.equal(stockCellText({ stock: 0, pending: 0 }), '');
  assert.equal(stockCellText(undefined), '');
  assert.equal(countCell(0), '');
  assert.equal(countCell(undefined), '');
  assert.equal(countCell(12), '12');
});

test('stockModelText: 모델명(펫네임)·색상, 모델 없음', () => {
  assert.deepEqual(stockModelText({ model_id: 12, model_name: 'UIP17-256', pet_name: '아이폰 17', colour: '블랙' }),
    { model: 'UIP17-256(아이폰 17)', colour: '블랙' });
  assert.deepEqual(stockModelText({ model_id: 13, model_name: 'SM-A175N_128G', pet_name: null, colour: null }),
    { model: 'SM-A175N_128G', colour: '' });
  assert.deepEqual(stockModelText({ model_id: null, model_name: null }), { model: '모델 없음', colour: '' });
});

test('stockUnitsPath: 칸의 번호 목록 주소', () => {
  assert.equal(stockUnitsPath({ model_id: null, column: 'total' }), '/stock/units?model_id=none&column=total');
  assert.equal(stockUnitsPath({ model_id: 12, column: 'stock', place_id: 3, supplier_id: 5 }),
    '/stock/units?model_id=12&column=stock&place_id=3&supplier_id=5');
  assert.equal(stockUnitsPath({ model_id: 12, column: 'transit', place_id: null, supplier_id: null }),
    '/stock/units?model_id=12&column=transit');
});

test('moveStateText·resultText: 이동 상태와 폰 결과', () => {
  assert.equal(moveStateText('open'), '이동중');
  assert.equal(moveStateText('partial'), '일부 받음');
  assert.equal(moveStateText('done'), '다 받음');
  assert.equal(moveStateText('cancelled'), '취소');
  assert.equal(moveStateText('done_diff'), '끝남(차이 있음)');
  assert.equal(resultText(null), '아직');
  assert.equal(resultText('received'), '받음');
  assert.equal(resultText('received_other'), '수령 변경');
  assert.equal(resultText('sold'), '받고 판매');
  assert.equal(resultText('cancelled'), '취소');
  assert.equal(resultText('returned'), '반품');
  assert.equal(resultText('lost'), '분실');
});

test('moveCountText: 0은 빼요', () => {
  assert.equal(moveCountText({ count: 3, received: 1, cancelled: 0, lost: 0, left: 2 }), '3대 · 받음 1 · 남음 2');
  // lost는 반품과 분실을 같이 센 수예요(이동 안의 폰 표에는 '반품' · '분실'로 따로 보여요).
  assert.equal(moveCountText({ count: 2, received: 0, cancelled: 1, lost: 1, left: 0 }), '2대 · 취소 1 · 반품·분실 1');
  assert.equal(moveCountText({ count: 3, received: 2, cancelled: 0, lost: 1, left: 0 }), '3대 · 받음 2 · 반품·분실 1');
  assert.equal(moveCountText({ count: 1, received: 0, cancelled: 0, lost: 0, left: 1 }), '1대 · 남음 1');
});

test('checkKindText·checkCanDone: 확인할 것', () => {
  assert.equal(checkKindText('take_over'), '이관');
  assert.equal(checkKindText('receive_other'), '수령 변경');
  assert.equal(checkKindText('revive'), '철회 재입고');
  assert.equal(checkKindText('late_conflict'), '늦게 와서 안 들어간 일');
  assert.equal(checkKindText('replay_failed'), '되살린 뒤 안 들어간 일');
  assert.equal(checkKindText('customer_out_long'), '고객분출 4일 넘음');
  assert.equal(checkKindText('move_late'), '이동 24시간 넘음');
  assert.equal(checkKindText('place_changed'), '매장 바꿔서 처리');
  assert.equal(checkCanDone({ check_id: 31, done_at: null }), true);
  assert.equal(checkCanDone({ check_id: 31, done_at: 1796360703000 }), false);
  assert.equal(checkCanDone({ check_id: null, done_at: null }), false);
});

test('checkDetailText·checkUnitsText: 확인할 것 줄의 내용', () => {
  assert.equal(checkDetailText({ kind: 'late_conflict', body: { request: { kind: 'receive', units: [{}, {}] } } }), '받기 2대');
  assert.equal(checkDetailText({ kind: 'replay_failed', body: { request: { kind: 'sell', units: [{}] } } }), '판매(개통) 1대');
  assert.equal(checkDetailText({ kind: 'late_conflict', body: null }), '');
  assert.equal(checkDetailText({ kind: 'late_conflict', body: { request: 'x' } }), '');
  assert.equal(checkDetailText({ kind: 'place_changed', count: 3, flags: ['place_changed', 'no_attendance'] }),
    '3번 · 매장 바꿈 · 출근 기록 없음');
  assert.equal(checkDetailText({ kind: 'take_over' }), '');
  assert.deepEqual(checkUnitsText([{ number: '0000001', from_place_name: '다산' }, { number: '0000002', from_place_name: null }]),
    ['0000001 (다산에서)', '0000002']);
  assert.deepEqual(checkUnitsText(undefined), []);
});

test('unitButtons: 상태마다 버튼', () => {
  const ids = (u, role = 'office') => unitButtons(u, role).map(b => b.id);
  assert.deepEqual(ids({ state: 'pending', defect: false }), ['defect', 'fix_place']);
  assert.deepEqual(ids({ state: 'stock', defect: true }), ['return', 'lost', 'defect', 'fix_place']);
  assert.deepEqual(ids({ state: 'transit', defect: false }), ['return', 'lost', 'defect', 'cancel_send']);
  assert.deepEqual(ids({ state: 'customer_out', defect: false }), ['return', 'lost', 'defect']);
  assert.deepEqual(ids({ state: 'out', out_kind: 'sale' }), []);
  assert.deepEqual(ids({ state: 'out', out_kind: 'sale' }, 'admin'), ['cancel_out']);
  assert.deepEqual(ids({ state: 'rejected' }, 'admin'), []);
  const labels = u => unitButtons(u, 'office').map(b => b.label);
  assert.deepEqual(labels({ state: 'stock', defect: true }), ['반품', '분실', '정상으로', '위치 고치기']);
  assert.deepEqual(labels({ state: 'transit', defect: false }), ['반품', '분실', '불량으로', '보내기 취소']);
  assert.deepEqual(unitButtons({ state: 'out' }, 'admin').map(b => b.label), ['나감 취소']);
});

test('stocktakeCountsText: 조사 결과 한 줄', () => {
  assert.equal(stocktakeCountsText({ expected: 190, seen: 183, missing: 7, extra: 2 }),
    '기록 190대 중 찍힘 183 · 없는 것 7 · 남는 것 2');
  assert.equal(stocktakeCountsText({ expected: 0, seen: 0, missing: 0, extra: 0 }),
    '기록 0대 중 찍힘 0 · 없는 것 0 · 남는 것 0');
  assert.equal(stocktakeCountsText(undefined), '기록 0대 중 찍힘 0 · 없는 것 0 · 남는 것 0');
  // APPSTOCK-2: 손으로 치거나 고친 번호가 있으면 끝에 붙어요. 0이거나 칸이 없으면(예전 조사) 그대로예요.
  assert.equal(stocktakeCountsText({ expected: 190, seen: 183, missing: 7, extra: 2, manual: 3 }),
    '기록 190대 중 찍힘 183 · 없는 것 7 · 남는 것 2 · 손으로 넣음 3');
  assert.equal(stocktakeCountsText({ expected: 190, seen: 183, missing: 7, extra: 2, manual: 0 }),
    '기록 190대 중 찍힘 183 · 없는 것 7 · 남는 것 2');
  // 점검 MFLOWSTOCK-4: 예전 앱(번호마다 read를 안 보냄)의 조사는 손으로 넣었는지 몰라요. 알면(참) · 칸이 없으면 그대로예요.
  assert.equal(stocktakeCountsText({ expected: 190, seen: 183, missing: 7, extra: 2, manual: 0, manual_known: false }),
    '기록 190대 중 찍힘 183 · 없는 것 7 · 남는 것 2 · 손입력 여부 모름(예전 앱)');
  assert.equal(stocktakeCountsText({ expected: 190, seen: 183, missing: 7, extra: 2, manual: 0, manual_known: true }),
    '기록 190대 중 찍힘 183 · 없는 것 7 · 남는 것 2');
});

test('stocktakeManualText: 조사 보기의 손으로 넣은 번호 줄(APPSTOCK-2)', () => {
  assert.equal(stocktakeManualText([{ brand: 'samsung', number: '0000002' }, { brand: 'apple', number: 'TESTSN0002' }]),
    '손으로 넣은 번호 2대(찍어서 읽은 번호가 아니에요): 0000002 · TESTSN0002');
  assert.equal(stocktakeManualText([]), '');
  assert.equal(stocktakeManualText(undefined), '');
  assert.equal(stocktakeManualText(null), '');
  assert.equal(stocktakeManualText([null, {}, { number: '' }]), '');
  // 조사 보기(view-stocktakes.js)가 결과의 `manual`로 이 줄을 그려요(없으면 안 그려요).
  const view = fs.readFileSync(new URL('../view-stocktakes.js', import.meta.url), 'utf8');
  assert.ok(view.includes('const manualText = stocktakeManualText(s.manual);'), '조사 보기가 손으로 넣은 번호를 읽어요');
  assert.ok(view.includes("manualText ? h('p', { class: 'notice stocktake-manual' }, manualText) : null"), '조사 보기가 손으로 넣은 번호 줄을 그려요');
});

test('stocktakePendingText: 확인 대기 찍힘·안 찍힘', () => {
  assert.equal(stocktakePendingText({ pending_seen: 4, pending_missing: 1 }), '확인 대기 찍힘 4 · 안 찍힘 1');
  assert.equal(stocktakePendingText({ pending_seen: 0, pending_missing: 3 }), '확인 대기 찍힘 0 · 안 찍힘 3');
  assert.equal(stocktakePendingText({ pending_seen: 0, pending_missing: 0 }), '');
  assert.equal(stocktakePendingText({}), '');
});

test('extraNowText: 남는 것의 지금 기록(여섯 상태)', () => {
  const cd = { place_id: 1, name: '창동' };
  const ds = { place_id: 2, name: '다산' };
  assert.equal(extraNowText({ state: 'unknown', place: null }), '등록 안 됨');
  assert.equal(extraNowText({ state: 'stock', place: cd }), '창동 재고');
  assert.equal(extraNowText({ state: 'pending', place: cd }), '창동 확인 대기');
  assert.equal(extraNowText({ state: 'transit', place: cd, to_place: ds }), '창동→다산 이동중');
  assert.equal(extraNowText({ state: 'customer_out', place: cd }), '창동 고객분출');
  assert.equal(extraNowText({ state: 'out', place: cd, out_kind: 'sale', confirmed: true, out_date: '2026-12-14' }),
    '나감(판매) · 2026-12-14');
  assert.equal(extraNowText({ state: 'out', place: cd, out_kind: 'sale', confirmed: false, out_date: '2026-12-14' }),
    '나감(판매) · 확인 전 · 2026-12-14');
  assert.equal(extraNowText({ state: 'out', place: cd, out_kind: 'return', confirmed: true, out_date: null }), '나감(반품)');
});

test('runText: 받기 기록 한 줄(누가 · 결과 · 걸린 시간 · 받기 수)', () => {
  const r = runText({ run: 4, by: 'auto', started_at: 0, ended_at: 200000, result: 'partial', calls: 612, failed_calls: 3 }, 300000);
  assert.equal(r.who, '매일 자동');
  assert.equal(r.result, '일부 어제 자료');
  assert.equal(r.took, '3분 20초');
  assert.equal(r.calls, '받기 612 · 실패 3');
  assert.equal(r.when, fmtKst(0));
  const run = runText({ run: 5, by: '김개통', started_at: 0, ended_at: null, result: 'running', calls: 10, failed_calls: 0 }, 300000);
  assert.equal(run.who, '김개통');
  assert.equal(run.result, '받는 중');
  assert.equal(run.took, '5분째');
  assert.equal(runText({ by: 'auto', started_at: 0, ended_at: 45000, result: 'ok', calls: 1200, failed_calls: 0 }, 0).took, '45초');
  assert.equal(runText({ by: 'auto', started_at: 0, ended_at: 120000, result: 'ok', calls: 1200, failed_calls: 0 }, 0).calls, '받기 1,200 · 실패 0');
  assert.equal(runText({ by: 'auto', started_at: 0, ended_at: 120000, result: 'failed', calls: 0, failed_calls: 0 }, 0).result, '실패');
  assert.equal(runText({ by: 'auto', started_at: 0, ended_at: 120000, result: 'ok', calls: 0, failed_calls: 0 }, 0).took, '2분');
});

test('changeCount: 바뀐 것 수(외 N건 줄은 N을 더해요) · 깨진 값은 0', () => {
  assert.equal(changeCount([]), 0);
  assert.equal(changeCount([{ what: 'sup' }, { what: 'more', text: '외 100건' }]), 101);
  assert.equal(changeCount([{ what: 'sup' }, { what: 'plan_fee' }]), 2);
  assert.equal(changeCount([{ what: 'more', text: '이상한 글' }]), 0);
  assert.equal(changeCount(null), 0);
  assert.equal(changeCount('x'), 0);
  assert.equal(changeCount([null, 3, { what: 'sup' }]), 1);
});

test('changeText: 달라진 것 한 줄(통신사 · 종류 글)', () => {
  const c = changeText({ car: 'SKT', what: 'sup', name: '갤럭시', text: '번호이동 270,000→300,000' });
  assert.deepEqual(c, { car: 'SK', what: '공시', name: '갤럭시', text: '번호이동 270,000→300,000' });
  assert.equal(changeText({ car: 'SKB', what: 'wired', name: '인터넷', text: 'x' }).car, 'SK 유선');
  assert.equal(changeText({ car: 'LGUPLUS', what: 'plan_fee', name: 'p', text: 'x' }).car, 'LG');
  assert.equal(changeText({ car: 'KT', what: 'wired', name: 'p', text: 'x' }).car, 'KT 유선');
  assert.equal(changeText({ car: 'LGUPLUS', what: 'wired', name: 'p', text: 'x' }).car, 'LG 유선');
  const names = ['dev_add', 'dev_del', 'dev_price', 'sup', 'plan_add', 'plan_del', 'plan_fee', 'sup_fee', 'ins_fee', 'card', 'wired', 'more']
    .map(w => changeText({ car: 'KT', what: w, name: '', text: '' }).what);
  assert.deepEqual(names, ['새 단말', '빠진 단말', '출고가', '공시', '새 요금제', '빠진 요금제', '요금제 월요금', '부가 월요금', '보험 월요금', '카드', '유선', '']);
  const more = changeText({ what: 'more', text: '외 12건' });
  assert.deepEqual(more, { car: '', what: '', name: '', text: '외 12건' });
});

const FX = JSON.parse(fs.readFileSync(new URL('./sales-fixture.json', import.meta.url), 'utf8'));

test('gridValue(gridRows(v)): 표 줄로 바꿨다 되돌리면 같은 값', () => {
  for (const key of ['adds', 'combos', 'xdev', 'xsup', 'cardx', 'insfix']) {
    const v = FX.admin[key];
    const rows = gridRows(key, v);
    assert.ok(rows.every(r => r.length === GRID_COLS[key].length && r.every(c => typeof c === 'string')), key);
    assert.deepEqual(gridValue(key, rows), { value: v }, key);
  }
  for (const key of ['set', 'note']) {
    const v = FX.admin[key];
    const want = Object.fromEntries(Object.entries(v).filter(([, o]) => ['SKT', 'KT', 'LGUPLUS'].some(c => (o[c] ?? '') !== '')));
    assert.deepEqual(gridValue(key, gridRows(key, v)), { value: want }, key);
  }
});

test('sameJson: 객체 열쇠의 차례는 보지 않고 견줘요(PCADMIN-8: 서버는 열쇠를 가나다 차례로 돌려줘요)', () => {
  assert.equal(sameJson({ b: { KT: '1', SKT: '' }, a: [1, null] }, { a: [1, null], b: { SKT: '', KT: '1' } }), true);
  assert.equal(sameJson([{ x: 1, y: 2 }], [{ y: 2, x: 1 }]), true);
  // 줄 차례와 값 · 종류가 다르면 달라요.
  assert.equal(sameJson([['SK', 1], ['KT', 2]], [['KT', 2], ['SK', 1]]), false);
  assert.equal(sameJson({ a: '1' }, { a: 1 }), false);
  assert.equal(sameJson({ a: 1 }, { a: 1, b: null }), false);
  assert.equal(sameJson([], undefined), false);
});

test('gridValue: 숫자 칸 · 속도 칸 · 빈 줄', () => {
  assert.equal(gridValue('adds', [['SK', '부가1', 'x', '12a', 'true', 'true']]).error, '1번째 줄 월요금이 숫자가 아니에요');
  assert.deepEqual(gridValue('adds', [['SK', '부가1', 'x', '1,200', 'true', 'false'], ['', '', '', '', '', '']]).value,
    [['SK', '부가1', 'x', 1200, true, false]]);
  const combo = sp => ['SK', '결합', '', sp, '', '', '', '', '', '', '', 'true'];
  assert.equal(gridValue('combos', [combo('')]).value[0][3], null);
  assert.equal(gridValue('combos', [combo('5,500')]).value[0][3], 5500);
  assert.equal(gridValue('combos', [combo('30%')]).value[0][3], '30%');
  assert.equal(gridValue('xdev', [['SK', '5G', '삼성', '시험폰', 'SM-T000N', '', '']]).error, '1번째 줄 출고가가 비었어요');
  assert.deepEqual(gridValue('xsup', [['SK', 'SM-T000N', '', '300000', '', '', 'false']]).value,
    [['SK', 'SM-T000N', '', 300000, null, null, false]]);
  assert.equal(gridValue('xsup', [['SK', 'SM-T000N', '', '300000', 'x', '', 'false']]).error, '1번째 줄 기변이 숫자가 아니에요');
  assert.deepEqual(gridValue('cardx', [['SK|제휴카드|카', ''], ['SK|제휴카드|드', 'https://example.com/a']]).value,
    { 'SK|제휴카드|드': ['https://example.com/a'] });
});

test('gridRows: set은 약속 1-2의 이름 아홉 줄, 세 칸이 빈 줄은 저장할 때 빠져요', () => {
  const v = { '새 항목 보이기': { SKT: 'N', KT: '', LGUPLUS: '' } };
  const rows = gridRows('set', v);
  assert.equal(rows.length, 9);
  assert.deepEqual(rows[8], ['새 항목 보이기', 'N', '', '']);
  assert.deepEqual(rows[0], ['주요요금제 5G', '', '', '']);
  assert.deepEqual(gridValue('set', rows), { value: v });
  assert.equal(gridRows('note', {}).length, 3);
});

test('gridRows(insfix, v, keys): 보험 줄 전부, 고친 칸만 채워요', () => {
  const rows = gridRows('insfix', { 'LG|가': ['', '파손', '', '', 1000] }, ['SK|나', 'LG|가']);
  assert.deepEqual(rows, [['SK|나', '', '', '', '', ''], ['LG|가', '', '파손', '', '', '1000']]);
  assert.deepEqual(gridValue('insfix', rows), { value: { 'LG|가': ['', '파손', '', '', 1000] } });
});

test('hideItems: 숨김 키 모양(약속 1-2)', () => {
  const snap = FX.snap;
  const dev = hideItems(snap, '단말', 'SKT');
  assert.ok(dev.length > 0 && dev.every(x => x.key.startsWith('SK|')));
  assert.deepEqual(dev[0], { key: 'SK|SM-S931N', label: '갤럭시 S25 256GB (SM-S931N)' });
  const cards = hideItems(snap, '카드', 'SKT');
  assert.ok(cards.some(x => x.key.startsWith('SK|제휴카드|')));
  assert.ok(cards.every(x => x.key.startsWith('SK|제휴카드|') || x.key.startsWith('SK|DC카드|')));
  const wired = hideItems(snap, '유선', 'SKB');
  assert.ok(wired.length > 0 && wired.every(x => x.key.startsWith('SKT|')));
  assert.ok(wired.some(x => x.key === 'SKT|skb-i100' && x.label.includes('광랜 100M')));
  assert.ok(hideItems(snap, '유선', 'LGUPLUS').every(x => x.key.startsWith('LG U+|')));
  for (const kind of ['요금제', '보험', '부가']) {
    const list = hideItems(snap, kind, 'LGUPLUS');
    assert.ok(list.length > 0 && list.every(x => x.key.startsWith('LG|')), kind);
    assert.equal(new Set(list.map(x => x.key)).size, list.length, kind);
  }
});

test('hideValue: ⑥ 저장 값은 방금 다시 읽은 숨김 표에 이 화면에서 바꾼 것만 얹어요(ADMIN-5: 저절로 숨긴 새 항목이 다시 보이지 않게)', () => {
  const fresh = { 부가: ['SK|새부가'], 단말: ['SK|X'] };
  // 끄면(보이기 거짓) 숨김에 더하고, 그 사이 서버가 숨긴 'SK|새부가'와 다른 종류는 그대로예요.
  assert.deepEqual(hideValue(fresh, '부가', new Map([['SK|A', false]])), { 부가: ['SK|새부가', 'SK|A'], 단말: ['SK|X'] });
  // 켜면(보이기 참) 그 키만 숨김에서 빠져요.
  assert.deepEqual(hideValue(fresh, '부가', new Map([['SK|새부가', true]])), { 부가: [], 단말: ['SK|X'] });
  assert.deepEqual(hideValue(fresh, '단말', new Map([['SK|X', true], ['SK|Y', false]])), { 부가: ['SK|새부가'], 단말: ['SK|Y'] });
  // 이미 그 상태면 그대로(겹쳐 넣지 않아요). 바꾼 것이 없으면 다시 읽은 값 그대로예요.
  assert.deepEqual(hideValue(fresh, '부가', new Map([['SK|새부가', false], ['SK|없던것', true]])), fresh);
  assert.deepEqual(hideValue(fresh, '부가', new Map()), fresh);
  // 그 종류가 아직 없으면 새로 만들어요. 받은 값은 고치지 않아요.
  assert.deepEqual(hideValue(fresh, '요금제', new Map([['KT|P', false]])), { 부가: ['SK|새부가'], 단말: ['SK|X'], 요금제: ['KT|P'] });
  assert.deepEqual(fresh, { 부가: ['SK|새부가'], 단말: ['SK|X'] });
  for (const none of [undefined, null, [], 'x']) {
    assert.deepEqual(hideValue(none, '부가', new Map([['SK|A', false]])), { 부가: ['SK|A'] }, String(none));
  }
});

test('importAdmin: 파일 글 → 키 차례대로 넣을 것', () => {
  assert.equal(importAdmin('[]').error, 'JSON 파일이 아니에요');
  assert.equal(importAdmin('x').error, 'JSON 파일이 아니에요');
  assert.equal(importAdmin('null').error, 'JSON 파일이 아니에요');
  assert.equal(importAdmin('{"zz":1}').error, '모르는 항목이 있어요: zz');
  assert.deepEqual(importAdmin('{"adds":[],"set":{}}').puts.map(p => p[0]), ['set', 'adds']);
  assert.deepEqual(importAdmin('{"adds":[["SK","부가1","a",1,true,true]]}').puts, [['adds', [['SK', '부가1', 'a', 1, true, true]]]]);
  assert.equal(importAdmin('{}').error, '넣을 항목이 없어요');
});

test('exportAdmin: 지금 관리 값을 [파일로 넣기]가 그대로 받는 글로(ADMIN-8: 넣기 전에 내려받아 둬요)', () => {
  const values = {
    xsup: [['SK', 'SM-T000N', '', 100000, null, null, false]],
    set: { '주요요금제 5G': ['가상요금제', '', ''] },
    hide: { 단말: ['SK|T000'] },
    adds: [['SK', '부가1', '가상부가1', 5500, false, true]],
    note: {}, insfix: {}, combos: [], cardx: {}, xdev: [],
  };
  const text = exportAdmin(values);
  // 내려받은 파일을 그대로 넣으면 아홉 가지가 약속 1-2 차례로, 값은 그대로예요.
  assert.deepEqual(importAdmin(text).puts, ADMIN_KEYS.map(k => [k, values[k]]));
  assert.deepEqual(Object.keys(JSON.parse(text)), ADMIN_KEYS);
  // 아홉 키가 아닌 것(rev 등)은 파일에 넣지 않아요: 넣으면 [파일로 넣기]가 '모르는 항목'으로 거절해요.
  const more = exportAdmin({ ...values, rev: 7, same: false, zz: 1 });
  assert.deepEqual(Object.keys(JSON.parse(more)), ADMIN_KEYS);
  assert.equal(importAdmin(more).error, undefined);
  // 없는 키는 빼요(파일에 있는 항목만 바뀌어요).
  assert.deepEqual(importAdmin(exportAdmin({ adds: [], zz: 1 })).puts, [['adds', []]]);
  assert.deepEqual(Object.keys(JSON.parse(exportAdmin({ note: undefined, adds: [] }))), ['adds']);
  for (const none of [null, undefined, [], 'x', 3]) assert.equal(exportAdmin(none), '{}', String(none));
  // 받은 값은 고치지 않아요.
  assert.deepEqual(values.adds, [['SK', '부가1', '가상부가1', 5500, false, true]]);
});

test('adminFileName: 내려받는 관리 값 파일 이름(한국 시각 날짜·시각). 영문 · 숫자 · 붙임표 · 점만 써요', () => {
  assert.equal(adminFileName(1_796_360_703_000), 'goodphone-admin-2026-12-04-1405.json');
  assert.equal(adminFileName(1_796_360_703_000 + 10 * 3_600_000), 'goodphone-admin-2026-12-05-0005.json');
  // 한글 이름은 글자 설정이 다른 PC의 브라우저가 못 적어 'download'로 바꿔 버려요(되돌릴 파일을 찾기 어려워져요).
  assert.match(adminFileName(Date.now()), /^[a-z0-9.-]+$/);
});

test('importQuestion: [파일로 넣기] 확인 글은 바뀔 마디 이름을 말해요(ADMIN-8)', () => {
  assert.equal(importQuestion([['adds', []]]),
    '관리 값 1가지(⑦ 부가서비스 칸)를 파일 값으로 바꿀까요? [예]를 누르면 지금 값을 먼저 파일로 내려받아 둬요.');
  const all = importQuestion(ADMIN_KEYS.map(k => [k, null]));
  assert.ok(all.startsWith('관리 값 9가지(④ 통신사별 기본값, ⑤ 날 수, ⑥ 보이기·숨기기, ⑦ 부가서비스 칸, ⑧ 보험 분류, '
    + '⑨ 결합 할인 표, ⑩ 카드 신청 주소, ⑪ 직접 넣는 단말, ⑫ 직접 넣는 공시)를 파일 값으로 바꿀까요?'), all);
  // 마디 이름은 [자료] 화면의 제목과 같아요.
  assert.deepEqual(Object.keys(ADMIN_KEY_NAMES), ADMIN_KEYS);
  const screen = fs.readFileSync(new URL('../view-salesdata.js', import.meta.url), 'utf8');
  for (const name of Object.values(ADMIN_KEY_NAMES)) assert.ok(screen.includes(`'${name}'`), name);
});

test('importBackupNote: 넣은 뒤 글 — 넣기 전 값을 받아 둔 파일 이름과 다시 받는 단추를 알려요(새 눈 점검 ADMIN-8)', () => {
  assert.equal(importBackupNote('goodphone-admin-2026-12-04-1405.json'),
    '넣기 전 값은 goodphone-admin-2026-12-04-1405.json 파일로 내려받아 뒀어요. 내려받기 폴더에 그 파일이 없으면 [넣기 전 값 다시 내려받기]를 눌러요.');
  // 단추 글은 화면의 단추와 같아요.
  const screen = fs.readFileSync(new URL('../view-salesdata.js', import.meta.url), 'utf8');
  assert.ok(screen.includes("'넣기 전 값 다시 내려받기'"));
});

describe('todayCards(화면 U1 [오늘])', () => {
  // 지어낸 때: 한국 시각 12월 17일 낮 12시.
  const NOW = Date.UTC(2026, 11, 17, 3, 0);
  const H = 3_600_000;
  const empty = () => ({
    pending: { pending_count: 0, batches: [] }, cost: { total: 0, groups: [] }, checks: { open_count: 0, checks: [] },
    moves: { moves: [] }, runs: { runs: [] },
  });
  const card = (r, id) => r.cards.find(c => c.id === id);

  test('개통실, 다 비었을 때: 이동은 숨기고 남은 일 없음', () => {
    const r = todayCards(empty(), 'office', NOW);
    assert.deepEqual(r.cards.map(c => c.id), ['pending', 'cost', 'checks', 'runs']);
    assert.ok(r.cards.every(c => c.level === 'none' && c.failed === false));
    assert.equal(card(r, 'runs').value, '아직 없음');
    assert.equal(r.allClear, true);
  });
  test('확인 대기 · 원가 대기 · 확인할 것', () => {
    const i = empty();
    i.pending = { pending_count: 3, batches: [{ registered_at: NOW - H }, { registered_at: NOW - 5 * H }, { registered_at: NOW - 2 * H }] };
    i.cost = { total: 12, groups: [] };
    i.checks = { open_count: 2, checks: [] };
    const r = todayCards(i, 'office', NOW);
    assert.deepEqual(card(r, 'pending'), {
      id: 'pending', title: '확인 대기', value: '3묶음', sub: '가장 오래된 것 5시간 전', level: 'warn', go: '#pending', failed: false,
    });
    assert.equal(card(r, 'cost').value, '12대');
    assert.equal(card(r, 'cost').go, '#cost');
    assert.equal(card(r, 'cost').level, 'warn');
    assert.equal(card(r, 'checks').value, '2건');
    assert.equal(card(r, 'checks').go, '#moves');
    assert.equal(r.allClear, false);
  });
  // 셋째 점검 FLOWALL-6: 이 수에는 재고조사의 없는 것이 안 들어가요. '이동·재고조사에서 생긴 것'이라고 해서 없는 것 2대가 이 2건인 줄 알았어요.
  test('확인할 것의 설명은 목록에 실제로 있는 일이에요', () => {
    const i = empty();
    i.checks = { open_count: 2, checks: [] };
    assert.deepEqual(card(todayCards(i, 'office', NOW), 'checks'), {
      id: 'checks', title: '확인할 것', value: '2건', sub: '이관 · 철회 재입고 · 늦은 이동 등', level: 'warn', go: '#moves', failed: false,
    });
    assert.equal(card(todayCards(empty(), 'office', NOW), 'checks').sub, '');
  });
  test('열린 이동: 24시간 넘은 것이 있으면 주의', () => {
    const i = empty();
    i.moves = { moves: [{ late: true }, { late: false }] };
    const r = todayCards(i, 'office', NOW);
    assert.deepEqual(r.cards.map(c => c.id), ['pending', 'cost', 'checks', 'moves', 'runs']);
    assert.equal(card(r, 'moves').value, '2건');
    assert.equal(card(r, 'moves').sub, '24시간 넘음 1건');
    assert.equal(card(r, 'moves').level, 'warn');
    i.moves = { moves: [{ late: false }] };
    const quiet = todayCards(i, 'office', NOW);
    assert.equal(card(quiet, 'moves').level, 'none');
    assert.equal(card(quiet, 'moves').sub, '오는 중');
    assert.equal(quiet.allClear, true);
  });
  test('자료: 마지막 끝난 받기의 결과', () => {
    const run = (result, at) => ({ id: 1, result, started_at: at, ended_at: at + 1000, by: 'auto' });
    const i = empty();
    i.runs = { runs: [run('running', NOW - H), run('ok', NOW - 3 * H)] };
    let r = todayCards(i, 'office', NOW);
    assert.equal(card(r, 'runs').level, 'ok');
    assert.equal(card(r, 'runs').value, '12-17 09:00');
    assert.ok(card(r, 'runs').sub.includes('성공'));
    assert.equal(card(r, 'runs').go, '#salesdata');
    i.runs = { runs: [run('failed', NOW - H)] };
    r = todayCards(i, 'office', NOW);
    assert.equal(card(r, 'runs').level, 'bad');
    assert.equal(r.allClear, false);
    i.runs = { runs: [run('partial', NOW - H)] };
    assert.equal(card(todayCards(i, 'office', NOW), 'runs').level, 'warn');
    i.runs = { runs: [run('running', NOW - H)] };
    assert.equal(card(todayCards(i, 'office', NOW), 'runs').value, '받는 중');
  });
  test('자료: 마지막 성공이 25시간보다 오래되면 주의(매일 9:15 받기가 안 됨), 그 안이면 초록', () => {
    const run = (result, at) => ({ id: 1, result, started_at: at, ended_at: at + 1000, by: 'auto' });
    const i = empty();
    i.runs = { runs: [run('ok', NOW - 26 * H)] };
    let r = todayCards(i, 'office', NOW);
    assert.equal(card(r, 'runs').level, 'warn');
    assert.equal(card(r, 'runs').sub, '하루 넘게 안 받았어요 · 마지막 성공');
    assert.equal(r.allClear, false);
    i.runs = { runs: [run('ok', NOW - 24 * H)] }; // 어제 받은 것, 오늘 받을 때(9:15) 전
    assert.equal(card(todayCards(i, 'office', NOW), 'runs').level, 'ok');
    i.runs = { runs: [run('failed', NOW - 30 * H)] }; // 실패는 오래돼도 빨강 그대로
    assert.equal(card(todayCards(i, 'office', NOW), 'runs').level, 'bad');
  });
  test('관리자: 승인 기다림 · 서버 · 짝 없는 매장 · 재고조사', () => {
    const i = empty();
    i.devices = { devices: [{ state: 'pending' }, { state: 'approved' }] };
    i.status = { mode: 'normal', door: { state: 'ok' } };
    i.aliases = { aliases: [], unmapped: ['가매장', '나매장'] };
    i.stocktakes = { stocktakes: [{ place: { place_id: 1, name: '가' }, done_at: NOW - 24 * H }] };
    i.places = { places: [{ place_id: 1, name: '가', active: true }, { place_id: 2, name: '나', active: true },
      { place_id: 3, name: '다', active: false }] };
    const r = todayCards(i, 'admin', NOW);
    assert.deepEqual(r.cards.map(c => c.id), ['pending', 'cost', 'checks', 'runs', 'devices', 'status', 'aliases', 'stocktakes']);
    assert.equal(card(r, 'devices').value, '1대');
    assert.equal(card(r, 'devices').go, '#settings');
    assert.equal(card(r, 'status').value, '서버 정상');
    assert.equal(card(r, 'status').level, 'ok');
    assert.equal(card(r, 'status').go, '#status');
    assert.equal(card(r, 'aliases').value, '2곳');
    assert.equal(card(r, 'aliases').go, '#settings');
    assert.equal(card(r, 'stocktakes').value, '1곳');
    assert.equal(card(r, 'stocktakes').sub, '이번 달 안 함: 나');
    assert.equal(card(r, 'stocktakes').go, '#stocktakes');
    i.aliases = { aliases: [], unmapped: [] };
    i.stocktakes = { stocktakes: [] };
    i.status = { mode: 'moving', door: { state: 'ok' } };
    const r2 = todayCards(i, 'admin', NOW);
    assert.deepEqual(r2.cards.map(c => c.id), ['pending', 'cost', 'checks', 'runs', 'devices', 'status']);
    assert.equal(card(r2, 'status').level, 'bad');
    assert.equal(card(r2, 'status').value, '서버 상태: 옮기는 중(보기만 돼요)');
    assert.equal(card(r2, 'status').sub, '서버 상태를 봐 주세요');
    i.status = { mode: 'normal', door: { state: 'ok' }, disk_free_mb: 100 };
    assert.equal(card(todayCards(i, 'admin', NOW), 'status').level, 'warn');
  });
  test('재고조사: 마지막 조사가 한 달 넘게 지나 목록이 비어도 카드가 남아요. 한 번도 안 했으면 숨겨요', () => {
    // LONGRUN-3: 서버 목록은 최근 30일뿐이라, 가장 밀렸을 때 오히려 카드가 사라졌어요. 한 번이라도 했는지(ever)로 갈라요.
    const i = empty();
    i.places = { places: [{ place_id: 1, name: '가', active: true }, { place_id: 2, name: '나', active: true }] };
    i.stocktakes = { stocktakes: [], ever: true };
    const c = card(todayCards(i, 'admin', NOW), 'stocktakes');
    assert.equal(c?.value, '2곳');
    assert.equal(c.sub, '이번 달 안 함: 가, 나');
    assert.equal(c.go, '#stocktakes');
    for (const none of [{ stocktakes: [], ever: false }, { stocktakes: [] }]) {
      i.stocktakes = none;
      assert.equal(card(todayCards(i, 'admin', NOW), 'stocktakes'), undefined);
    }
  });
  test('못 읽은 주소의 카드만 읽지 못했어요', () => {
    const i = empty();
    i.cost = null;
    i.pending = { pending_count: 1, batches: [{ registered_at: NOW - 30 * 60_000 }] };
    const r = todayCards(i, 'office', NOW);
    assert.equal(card(r, 'cost').failed, true);
    assert.equal(card(r, 'cost').value, '읽지 못했어요');
    assert.equal(card(r, 'cost').level, 'none');
    assert.equal(card(r, 'pending').value, '1묶음');
    assert.equal(card(r, 'pending').sub, '가장 오래된 것 30분 전');
    assert.equal(r.allClear, false);
    // 이동을 못 읽으면 이동 카드를 숨기지 않고 못 읽었다고 보여요.
    const j = empty();
    j.moves = null;
    assert.equal(card(todayCards(j, 'office', NOW), 'moves').failed, true);
  });
  test('monthMissingPlaces: 쓰는 위치 가운데 이번 달(한국 시각) 조사가 없는 곳', () => {
    const places = [{ place_id: 1, name: '가', active: true }, { place_id: 2, name: '나', active: true },
      { place_id: 3, name: '다', active: false }];
    // 11월 30일 23시 30분(한국)은 지난달이에요.
    const lastMonth = Date.UTC(2026, 10, 30, 14, 30);
    const thisMonth = Date.UTC(2026, 10, 30, 15, 30); // 한국 12월 1일 0시 30분
    assert.deepEqual(monthMissingPlaces(places, [{ place: { place_id: 1 }, done_at: lastMonth }], NOW), ['가', '나']);
    assert.deepEqual(monthMissingPlaces(places, [{ place: { place_id: 1 }, done_at: thisMonth }], NOW), ['나']);
    assert.deepEqual(monthMissingPlaces(places, [], NOW), ['가', '나']);
  });
  test('monthMissingPlaces: 시험 조사·거래처로 좁힌 조사는 한 것으로 치지 않아요(점검 STOCK-3)', () => {
    const places = [{ place_id: 1, name: '가', active: true }, { place_id: 2, name: '나', active: true }];
    const whole = id => ({ place: { place_id: id }, supplier: null, test: false, done_at: NOW - 24 * H });
    const narrow = id => ({ ...whole(id), supplier: { supplier_id: 1, name: '가상거래처' } });
    // 시험 계정의 조사는 없는 것과 같아요.
    assert.deepEqual(monthMissingPlaces(places, [{ ...whole(1), test: true }], NOW), ['가', '나']);
    // 거래처로 좁힌 조사는 매장 조사가 아니에요. 이름 뒤에 알려요(시험 계정이 한 것은 알리지도 않아요).
    assert.deepEqual(monthMissingPlaces(places, [narrow(1)], NOW), ['가(거래처별 조사만)', '나']);
    assert.deepEqual(monthMissingPlaces(places, [{ ...narrow(1), test: true }], NOW), ['가', '나']);
    // 매장 전체 조사는 그대로 한 것이에요(좁힌 조사가 같이 있어도).
    assert.deepEqual(monthMissingPlaces(places, [whole(1)], NOW), ['나']);
    assert.deepEqual(monthMissingPlaces(places, [narrow(1), whole(1), narrow(2)], NOW), ['나(거래처별 조사만)']);
  });
  test('monthStocktakes: 전체 조사를 했어도 찍은 것보다 없는 것이 많으면 일부만 찍은 곳(점검 STOCK-3)', () => {
    const places = [{ place_id: 1, name: '가', active: true }, { place_id: 2, name: '나', active: true },
      { place_id: 3, name: '다', active: false }];
    const row = (id, seen, missing, o) => ({
      place: { place_id: id }, supplier: null, test: false, done_at: NOW - 24 * H,
      counts: { expected: seen + missing, seen, missing }, ...o,
    });
    // 한 상자만 찍고 끝낸 조사: 한 것으로는 치되 일부만 찍은 곳으로 알려요.
    assert.deepEqual(monthStocktakes(places, [row(1, 1, 189), row(2, 50, 3)], NOW), { missing: [], partial: ['가'], typed: [] });
    // 이번 달에 제대로 찍은 조사가 하나라도 있으면 일부가 아니에요.
    assert.deepEqual(monthStocktakes(places, [row(1, 1, 189), row(1, 180, 10), row(2, 50, 3)], NOW),
      { missing: [], partial: [], typed: [] });
    assert.deepEqual(monthStocktakes(places, [row(1, 1, 189), row(1, 180, 10)], NOW), { missing: ['나'], partial: [], typed: [] });
    // 찍은 것과 없는 것이 같거나, 재고가 없는 매장(0대)은 일부가 아니에요.
    assert.deepEqual(monthStocktakes(places, [row(1, 5, 5), row(2, 0, 0)], NOW), { missing: [], partial: [], typed: [] });
    // 시험·거래처로 좁힌 조사·지난달 조사·안 쓰는 위치는 보지 않아요.
    assert.deepEqual(monthStocktakes(places, [
      row(1, 1, 189, { test: true }),
      row(2, 1, 189, { supplier: { supplier_id: 1, name: '가상거래처' } }),
      row(3, 1, 189),
    ], NOW), { missing: ['가', '나(거래처별 조사만)'], partial: [], typed: [] });
    assert.deepEqual(monthStocktakes(places, [row(1, 1, 189, { done_at: Date.UTC(2026, 10, 30, 14, 30) })], NOW),
      { missing: ['가', '나'], partial: [], typed: [] });
    // 수가 없는 줄은 일부로 치지 않아요.
    assert.deepEqual(monthStocktakes(places, [{ place: { place_id: 1 }, done_at: NOW - H }, row(2, 9, 0)], NOW),
      { missing: [], partial: [], typed: [] });
    assert.deepEqual(monthStocktakes(null, null, NOW), { missing: [], partial: [], typed: [] });
  });
  test('monthStocktakeNotes: 재고조사 탭 맨 위 줄(점검 STOCK-3)', () => {
    const places = [{ place_id: 1, name: '가', active: true }, { place_id: 2, name: '나', active: true }];
    const row = (id, seen, missing) => ({
      place: { place_id: id }, supplier: null, test: false, done_at: NOW - 24 * H, counts: { seen, missing },
    });
    assert.deepEqual(monthStocktakeNotes(places, [row(1, 9, 0)], NOW),
      [{ kind: 'missing', ok: false, text: '이번 달 조사 안 한 매장: 나' }]);
    assert.deepEqual(monthStocktakeNotes(places, [row(1, 9, 0), row(2, 9, 1)], NOW),
      [{ kind: 'missing', ok: true, text: '이번 달은 모든 매장에서 조사했어요' }]);
    // 일부만 찍은 곳이 있으면 '모두 했어요' 줄이 초록이 아니고, 아래에 그 매장을 알려요.
    assert.deepEqual(monthStocktakeNotes(places, [row(1, 1, 189), row(2, 9, 1)], NOW), [
      { kind: 'missing', ok: false, text: '이번 달은 모든 매장에서 조사했어요' },
      { kind: 'partial', ok: false, text: '일부만 찍은 매장(없는 것이 찍은 것보다 많아요): 가' },
    ]);
    assert.deepEqual(monthStocktakeNotes(places, [row(1, 1, 189)], NOW), [
      { kind: 'missing', ok: false, text: '이번 달 조사 안 한 매장: 나' },
      { kind: 'partial', ok: false, text: '일부만 찍은 매장(없는 것이 찍은 것보다 많아요): 가' },
    ]);
  });
  test('재고조사 카드: 좁힌 조사·시험 조사만 있으면 안 한 곳, 일부만 찍었으면 초록이 아니에요(점검 STOCK-3)', () => {
    const i = empty();
    i.places = { places: [{ place_id: 1, name: '가', active: true }, { place_id: 2, name: '나', active: true }] };
    const row = (id, o) => ({
      place: { place_id: id, name: '가' }, supplier: null, test: false, done_at: NOW - 24 * H,
      counts: { expected: 190, seen: 189, missing: 1 }, ...o,
    });
    const cardOf = list => {
      i.stocktakes = { stocktakes: list };
      return card(todayCards(i, 'admin', NOW), 'stocktakes');
    };
    // 거래처 하나로 좁힌 조사만 있는 매장은 '모두 함'이 아니에요.
    let c = cardOf([row(1, { supplier: { supplier_id: 1, name: '가상거래처' } }), row(2)]);
    assert.equal(c.value, '1곳');
    assert.equal(c.sub, '이번 달 안 함: 가(거래처별 조사만)');
    c = cardOf([row(1, { test: true }), row(2)]);
    assert.equal(c.value, '1곳');
    assert.equal(c.sub, '이번 달 안 함: 가');
    // 한 상자만 찍고 끝낸 전체 조사: 초록 '모두 함'이 아니에요.
    c = cardOf([row(1, { counts: { expected: 190, seen: 1, missing: 189 } }), row(2)]);
    assert.equal(c.value, '일부만 1곳');
    assert.equal(c.sub, '없는 것이 찍은 것보다 많아요: 가');
    assert.equal(c.level, 'none');
    c = cardOf([row(1, { counts: { expected: 190, seen: 1, missing: 189 } })]);
    assert.equal(c.value, '1곳');
    assert.equal(c.sub, '이번 달 안 함: 나 · 일부만 찍음: 가');
    assert.equal(c.level, 'none');
    // 모든 매장이 제대로 했을 때만 초록이에요.
    c = cardOf([row(1), row(2)]);
    assert.equal(c.value, '모두 함');
    assert.equal(c.sub, '이번 달 조사를 다 했어요');
    assert.equal(c.level, 'ok');
  });
  // 점검 MFLOWSTOCK-3: 박스를 찍지 않고 번호를 손으로 넣어 끝낸 조사(손으로 넣음이 찍힘의 절반 이상)만 있는 매장은
  // 맨 위 줄과 [오늘] 카드에 따로 알리고 초록이 아니에요. 찍힘으로 세는 것(서버)은 그대로예요.
  test('monthStocktakes: 손으로 넣은 번호가 많은 조사만 있는 매장(점검 MFLOWSTOCK-3)', () => {
    const places = [{ place_id: 1, name: '가', active: true }, { place_id: 2, name: '나', active: true }];
    const row = (id, seen, missing, manual) => ({
      place: { place_id: id }, supplier: null, test: false, done_at: NOW - 24 * H,
      counts: { expected: seen + missing, seen, missing, manual },
    });
    assert.deepEqual(monthStocktakes(places, [row(1, 50, 0, 50), row(2, 9, 0, 0)], NOW),
      { missing: [], partial: [], typed: ['가'] });
    // 절반이면 많은 것이고, 절반보다 적거나 0이면(또는 수가 없으면, 예전 조사) 아니에요.
    assert.deepEqual(monthStocktakes(places, [row(1, 50, 0, 25), row(2, 50, 0, 24)], NOW),
      { missing: [], partial: [], typed: ['가'] });
    assert.deepEqual(monthStocktakes(places, [row(1, 50, 0, 0), row(2, 50, 0, undefined)], NOW),
      { missing: [], partial: [], typed: [] });
    // 이번 달에 찍어서 한 조사가 하나라도 있으면 아니에요.
    assert.deepEqual(monthStocktakes(places, [row(1, 50, 0, 50), row(1, 50, 0, 1), row(2, 9, 0, 0)], NOW),
      { missing: [], partial: [], typed: [] });
  });
  test('monthStocktakeNotes · 재고조사 카드: 손으로 넣은 번호가 많은 매장(점검 MFLOWSTOCK-3)', () => {
    const places = [{ place_id: 1, name: '가', active: true }];
    const typed = [{
      place: { place_id: 1, name: '가' }, supplier: null, test: false, done_at: NOW - 24 * H,
      counts: { expected: 50, seen: 50, missing: 0, manual: 50 },
    }];
    assert.deepEqual(monthStocktakeNotes(places, typed, NOW), [
      { kind: 'missing', ok: false, text: '이번 달은 모든 매장에서 조사했어요' },
      { kind: 'typed', ok: false, text: '손으로 넣은 번호가 많은 매장(찍힘의 절반 이상을 손으로 넣었어요): 가' },
    ]);
    const i = empty();
    i.places = { places };
    i.stocktakes = { stocktakes: typed };
    const c = card(todayCards(i, 'admin', NOW), 'stocktakes');
    assert.notEqual(c.level, 'ok');
    assert.equal(c.value, '손입력 1곳');
    assert.equal(c.sub, '손으로 넣은 번호가 많아요: 가');
    // 안 한 곳 · 일부만 찍은 곳과 같이 있으면 뒤에 붙여요.
    i.places = { places: [...places, { place_id: 2, name: '나', active: true }] };
    const s = card(todayCards(i, 'admin', NOW), 'stocktakes');
    assert.equal(s.value, '1곳');
    assert.equal(s.sub, '이번 달 안 함: 나 · 손으로 넣음: 가');
  });
});

test('pendingDevices: 대기 줄만, 요청 시각 늦은 것부터', () => {
  const list = [
    { device_id: 1, state: 'approved', requested_at: 900 },
    { device_id: 2, state: 'pending', requested_at: 100 },
    { device_id: 3, state: 'pending', requested_at: 300 },
    { device_id: 4, state: 'released', requested_at: 500 },
    { device_id: 5, state: 'pending', requested_at: null },
  ];
  assert.deepEqual(pendingDevices(list).map(d => d.device_id), [3, 2, 5]);
  assert.deepEqual(pendingDevices(null), []);
  assert.deepEqual(pendingDevices([]), []);
});

test('waitKindText: 기다리는 기기의 종류와 역할', () => {
  assert.equal(waitKindText({ kind: 'pc', as: 'staff' }), '브라우저 · 직원으로');
  assert.equal(waitKindText({ kind: 'pc', as: 'office' }), '브라우저 · 개통실로');
  assert.equal(waitKindText({ kind: 'pc', as: null }), '브라우저');
  assert.equal(waitKindText({ kind: 'app', shared: false }), '폰');
});

test('runSummary: 자료 맨 위 한 줄(오늘 받았는지)', () => {
  const NOW = Date.UTC(2026, 11, 17, 3, 0); // 한국 12월 17일 12시
  const run = (result, at, changes) => ({ run: 1, id: 1, by: 'auto', started_at: at, ended_at: at + 60_000, result, changes });
  const today = Date.UTC(2026, 11, 17, 0, 15); // 한국 9시 15분
  const yesterday = Date.UTC(2026, 11, 16, 0, 15);
  assert.equal(runSummary([run('ok', today, 12)], NOW), '오늘 9:15 받기 성공 · 달라진 것 12개');
  assert.equal(runSummary([run('partial', today, 3)], NOW), '오늘 9:15 받기 일부 어제 자료 · 달라진 것 3개');
  assert.equal(runSummary([run('failed', today, null)], NOW), '오늘 9:15 받기 실패');
  assert.equal(runSummary([run('ok', yesterday, 5)], NOW), '오늘은 아직 안 받았어요 · 마지막: 12월 16일 9:15 성공');
  assert.equal(runSummary([run('failed', yesterday, null), run('ok', yesterday - 86_400_000, 1)], NOW),
    '오늘은 아직 안 받았어요 · 마지막: 12월 16일 9:15 실패');
  // 한국 자정이 날을 나눠요(UTC 16일 15시 30분 = 한국 17일 0시 30분).
  assert.equal(runSummary([run('ok', Date.UTC(2026, 11, 16, 15, 30), 0)], NOW), '오늘 0:30 받기 성공 · 달라진 것 0개');
  assert.equal(runSummary([run('running', NOW - 60_000, null), run('ok', today, 2)], NOW), '받는 중이에요');
  assert.equal(runSummary([], NOW), '아직 받은 기록이 없어요');
  assert.equal(runSummary(null, NOW), '아직 받은 기록이 없어요');
});

test('changeKindOf: 달라진 것 줄의 묶음', () => {
  assert.equal(changeKindOf({ what: 'sup' }), '공시');
  assert.equal(changeKindOf({ what: 'dev_price' }), '출고가');
  assert.equal(changeKindOf({ what: 'dev_add' }), '새 단말');
  assert.equal(changeKindOf({ what: 'dev_del' }), '빠진 것');
  assert.equal(changeKindOf({ what: 'plan_del' }), '빠진 것');
  for (const what of ['plan_add', 'plan_fee', 'sup_fee', 'ins_fee', 'card', 'wired', 'more', 'what']) {
    assert.equal(changeKindOf({ what }), '그 밖', what);
  }
});

test('foundText: 재고조사 나중에 찾음 칸(화면 U4)', () => {
  assert.equal(foundText({ at: 1797555903000, by: '김시험' }), '찾음 · 12-18 10:05 · 김시험');
  assert.equal(foundText({ at: 1797555903000, by: null }), '찾음 · 12-18 10:05');
  assert.equal(foundText(null), '');
  assert.equal(foundText(undefined), '');
  // APPSTOCK-2: 손으로 치거나 고친 번호로 알린 찾음은 '손입력'이 붙어요.
  assert.equal(foundText({ at: 1797555903000, by: '김시험', manual: true }), '찾음 · 12-18 10:05 · 김시험 · 손입력');
  assert.equal(foundText({ at: 1797555903000, by: null, manual: true }), '찾음 · 12-18 10:05 · 손입력');
  assert.equal(foundText({ at: 1797555903000, by: '김시험', manual: false }), '찾음 · 12-18 10:05 · 김시험');
  assert.equal(eventText({ kind: 'stocktake_found', reason: null, data: { stocktake_id: 'x', numbers: [] } }),
    '재고조사 나중에 찾음');
});

test('판매 ②: staff_menu_has_my_slips — 직원 메뉴는 상담 · 입고하기 · 내 접수, #myslips · #intake로 열려요', () => {
  assert.deepEqual(menuFor('staff'), [{ group: null, items: [{ id: 'consult', label: '상담' }, { id: 'intake', label: '입고하기' }, { id: 'myslips', label: '내 접수' }] }]);
  assert.deepEqual(parseHash('#myslips', 'staff'), { tab: 'myslips', batchId: null, sub: null });
  for (const role of ['staff', 'office', 'admin']) assert.deepEqual(parseHash('#intake', role), { tab: 'intake', batchId: null, sub: null });
  assert.equal(defaultTab('staff'), 'consult');
});

test('판매 ②: office_menu_has_slips — 개통실·관리자 판매 묶음은 상담 · 접수([내 접수]는 없어요)', () => {
  for (const role of ['office', 'admin']) {
    const sale = menuFor(role).find(g => g.group === '판매');
    assert.deepEqual(sale.items, [{ id: 'consult', label: '상담' }, { id: 'slips', label: '접수' }], role);
    assert.equal(parseHash('#slips', role).tab, 'slips', role);
    assert.equal(parseHash('#myslips', role).tab, 'today', role);
  }
});

test('판매 ②: staff_cannot_open_slips_tab — 직원이 #slips를 쳐도 기본 탭 [상담]', () => {
  assert.deepEqual(parseHash('#slips', 'staff'), { tab: 'consult', batchId: null, sub: null });
  assert.deepEqual(parseHash('#slips/x', 'staff'), { tab: 'consult', batchId: null, sub: null });
});

test('판매 ②: ledger_err_text — 장부 연결 실패 글(약속 4-5, 3장)', () => {
  assert.equal(ledgerErrText({ code: 'bad_state', door_code: 'ledger_access', missing: [] }),
    '판매 장부를 열 수 없어요. 출퇴근 스크립트 계정에 장부 편집 권한이 있어야 해요.');
  assert.equal(ledgerErrText({ code: 'bad_state', door_code: 'ledger_no_tab', missing: [] }), '판매 장부에 그 탭이 없어요.');
  assert.equal(ledgerErrText({ code: 'bad_state', door_code: 'ledger_shape', missing: ['고객명', '매장'] }),
    '판매 장부의 칸이 약속과 달라요. 꼭 있어야 할 칸: 고객명, 매장');
  assert.equal(ledgerErrText({ code: 'bad_state', door_code: 'ledger_shape', missing: ['줄 번호'] }),
    '판매 장부의 칸이 약속과 달라요. B칸(줄 번호)을 확인해 주세요.');
  assert.equal(ledgerErrText({ code: 'bad_request', field: 'link', message: 'x' }),
    '링크 모양이 맞지 않아요. 판매 장부 주소창의 링크를 그대로 붙여 넣어 주세요.');
  assert.equal(ledgerErrText({ code: 'bad_request', field: 'tab', message: 'x' }), '탭 이름을 1~50자로 적어 주세요.');
  assert.equal(ledgerErrText({ code: 'bad_request', field: 'admin_pin', message: 'x' }), '관리자 비밀번호를 적어 주세요.');
  assert.equal(ledgerErrText({ code: 'bad_admin_pin', message: '관리자 비밀번호가 틀렸어요' }), '관리자 비밀번호가 틀렸어요');
  assert.equal(ledgerErrText({}), '연결하지 못했어요');
});

test('판매 ②: ledger_key_text · ledger_fail_text — 열쇠 상태와 못 넣은 까닭', () => {
  assert.equal(ledgerKeyText('ok'), '맞아요');
  assert.match(ledgerKeyText('missing'), /^열쇠 파일이 없어요/);
  assert.match(ledgerKeyText('wrong'), /^열쇠가 지금 접수와 맞지 않아요/);
  assert.match(ledgerKeyText('unescrowed'), /맡기지 못했어요/);
  assert.equal(ledgerKeyText('unescrowed', false), '아직 입구에 맡기지 못했어요(서버가 다시 맡겨요)');
  // 입구에 다른 열쇠가 있을 때만 [이 PC 열쇠 맡기기]를 말해요(새 눈 I2).
  assert.equal(ledgerKeyText('unescrowed', true),
    '입구에 다른 열쇠가 맡겨져 있어 맡기지 못했어요. [이 PC 열쇠 맡기기]로 바꿔 맡겨요(옛 열쇠도 입구에 남아요)');
  assert.equal(ledgerKeyText('???'), '');
  assert.equal(ledgerFailText('ledger_busy'), '판매 장부가 바빠요. 잠깐 뒤 다시 넣어요.');
  assert.equal(ledgerFailText('ledger_unset'), '아직 판매 장부가 연결되지 않았어요.');
  assert.equal(ledgerFailText('key_missing'), '접수 열쇠가 없어서 못 넣었어요.');
  assert.equal(ledgerFailText('odd_code'), '실패 코드 odd_code');
  // 설치 전 점검 SRVSLIP-X1: 출퇴근 연결이 끊겨 못 넣은 것(가장 흔한 까닭)은 영어 코드가 아니라 연결 상태와 같은 글로 말해요.
  assert.equal(ledgerFailText('unreachable'), '출퇴근 연결: 닿지 않아요(인터넷 확인). 풀리면 저절로 다시 넣어요');
  assert.equal(ledgerFailText('quota', true), '출퇴근 연결: 구글 사용량이 넘쳤어요. 풀리면 저절로 다시 넣어요');
  for (const code of ['unreachable', 'quota', 'old_deploy', 'access_setting', 'bad_key', 'not_active']) {
    for (const stuck of [false, true]) {
      const text = ledgerFailText(code, stuck);
      assert.ok(text.startsWith('출퇴근 연결: ') && !text.includes('실패 코드') && !text.includes(code), text);
    }
  }
  assert.equal(officeLedgerText({ state: 'stuck', err: 'quota' }), '장부에 못 넣었어요 · 출퇴근 연결: 구글 사용량이 넘쳤어요. 풀리면 저절로 다시 넣어요');
});

test('판매 ②: office_ledger_text — [접수](개통실·관리자)의 못 넣은 줄은 까닭을 보여요(직원 글 \'개통실에 알려 주세요\' 대신)', () => {
  // 설치 전 점검 SRVSLIP-1: 장부 칸이 값을 거절해도(드롭다운 '잘못된 값은 거부' · 보호된 칸) 입구는 '바빠요'로 답해요. 10분 넘게 못 넣었으면
  // 기다리라는 글 대신 볼 곳을 알려요. 넣는 중(wait)은 그대로예요.
  const busy = officeLedgerText({ state: 'stuck', err: 'ledger_busy' });
  assert.equal(busy, '장부에 못 넣었어요 · 장부가 값을 받지 않는 것 같아요. 관리자가 장부 그 칸의 드롭다운(잘못된 값은 거부)이나 보호된 칸을 확인해 주세요');
  assert.ok(busy.includes('드롭다운') && !busy.includes('잠깐 뒤 다시 넣어요'));
  assert.equal(officeLedgerText({ state: 'stuck', err: null }), '장부에 못 넣었어요');
  assert.equal(officeLedgerText({ state: 'wait', err: 'ledger_busy' }), '장부에 넣는 중이에요 · 판매 장부가 바빠요. 잠깐 뒤 다시 넣어요.');
  assert.equal(officeLedgerText({ state: 'wait', err: null }), null);
  assert.equal(officeLedgerText({ state: 'sent', row: 3 }), null);
  assert.equal(officeLedgerText(null), null);
});

test('slips_more_text: [접수] 목록이 500줄에서 잘렸으면 표 위에 한 줄로 알려요(전체 점검 SLIP-4)', () => {
  assert.equal(slipsMoreText({ rows: [], more: true }), '500줄까지만 보여요. 매장을 고르거나 기간을 줄여 주세요');
  assert.equal(slipsMoreText({ rows: [], more: false }), '');
  assert.equal(slipsMoreText({ rows: [] }), '', '옛 서버 답(more 없음)');
  assert.equal(slipsMoreText({ rows: [], more: 'true' }), '', '참 값이 아니면 알리지 않아요');
  assert.equal(slipsMoreText(null), '');
});

test('판매 ②: ledger_status_rows — [설정] 판매 장부 연결 상태 표', () => {
  const at = Date.UTC(2026, 11, 18, 1, 5);
  const set = ledgerStatusRows({
    set: true, tab: '굳폰', title: '가짜 판매 장부', set_at: at, missing: ['택배주소'], lists_at: null,
    wait: 1, stuck: 2, last_ok_at: at, last_err: 'ledger_busy', key: 'ok',
  });
  const m = Object.fromEntries(set);
  assert.equal(m['연결'], "연결됐어요 · '굳폰' 탭 · 가짜 판매 장부");
  assert.equal(m['연결한 때'], '12-18 10:05');
  assert.equal(m['장부에 없는 칸'], '택배주소');
  assert.equal(m['넣는 중'], '1건');
  assert.equal(m['못 넣음(10분 넘음)'], '2건');
  assert.equal(m['마지막으로 넣은 때'], '12-18 10:05');
  // 못 넣은 것이 있으면(10분 넘음) '바빠요'가 아니라 볼 곳을, 없으면 그대로 '바빠요'예요(설치 전 점검 SRVSLIP-1).
  assert.equal(m['마지막 실패'], '장부가 값을 받지 않는 것 같아요. 관리자가 장부 그 칸의 드롭다운(잘못된 값은 거부)이나 보호된 칸을 확인해 주세요');
  const one = Object.fromEntries(ledgerStatusRows({ set: true, stuck: 1, last_err: 'ledger_busy' }));
  assert.equal(one['마지막 실패'], m['마지막 실패']);
  const none = Object.fromEntries(ledgerStatusRows({ set: true, wait: 1, stuck: 0, last_err: 'ledger_busy' }));
  assert.equal(none['마지막 실패'], '판매 장부가 바빠요. 잠깐 뒤 다시 넣어요.');
  const access = Object.fromEntries(ledgerStatusRows({ set: true, stuck: 1, last_err: 'ledger_access' }));
  assert.equal(access['마지막 실패'], '판매 장부를 열 수 없어요. 출퇴근 스크립트 계정에 장부 편집 권한이 있어야 해요.', '다른 까닭은 그대로');
  assert.equal(m['장부 목록 받은 때'], '아직 안 받았어요');
  assert.equal(m['접수 열쇠'], '맞아요');
  const unset = Object.fromEntries(ledgerStatusRows({ set: false, missing: [], wait: 0, stuck: 0, key: 'ok' }));
  assert.equal(unset['연결'], '아직 연결하지 않았어요');
  assert.equal(unset['연결한 때'], undefined);
  assert.equal(unset['장부에 없는 칸'], '없어요');
  assert.equal(unset['마지막 실패'], undefined);
  assert.equal(unset['마지막으로 넣은 때'], '-');
  const stuck = Object.fromEntries(ledgerStatusRows({ set: true, key: 'unescrowed', escrow_failed: true, escrow_clash: true }));
  assert.match(stuck['접수 열쇠'], /\[이 PC 열쇠 맡기기\]/);
  // 입구가 잠깐 안 닿아 실패한 것은 서버가 다시 맡겨요: 단추를 말하지 않아요.
  const down = Object.fromEntries(ledgerStatusRows({ set: true, key: 'unescrowed', escrow_failed: true, escrow_clash: false }));
  assert.equal(down['접수 열쇠'], '아직 입구에 맡기지 못했어요(서버가 다시 맡겨요)');
});

test('판매 ②: name_choices — 이름표 종류마다 장부 목록에서 고를 이름', () => {
  const lists = {
    plans: { heads: ['요금제', '기타', '보험', '부가1', '부가2', '부가3', '구간'],
      cols: [['프라임', '라이트', '프라임'], ['카드할인'], ['폰교체패스'], ['필수팩L'], ['필수팩M'], [], ['A']] },
    devices: [['SKS942_256', 'S942_256'], ['KTS942_256', 'S942_256'], ['SKF776_512', 'F776_512']],
    agencies: [['SK', 'AB'], ['SKT', 'GH'], ['KT', 'CD']],
  };
  assert.deepEqual(nameChoices('plan', lists), ['프라임', '라이트']);
  assert.deepEqual(nameChoices('benefit', lists), ['카드할인']);
  assert.deepEqual(nameChoices('ins', lists), ['폰교체패스']);
  assert.deepEqual(nameChoices('add', lists), ['필수팩L', '필수팩M']);
  assert.deepEqual(nameChoices('device', lists), ['S942_256', 'F776_512']);
  assert.deepEqual(nameChoices('agency', lists), ['AB', 'GH', 'CD']);
  assert.deepEqual(nameChoices('store', lists), []);
  assert.deepEqual(nameChoices('plan', null), []);
  assert.deepEqual(nameChoices('plan', { plans: { heads: ['x'], cols: 'bad' } }), []);
});

test('판매 ②: agency_rows — 대리점 켜기 표(장부 목록 + 켠 이름표, 통신사 짧은 글)', () => {
  assert.equal(agencyCar('SKT'), 'SK');
  assert.equal(agencyCar(' sk '), 'SK');
  assert.equal(agencyCar('KT'), 'KT');
  assert.equal(agencyCar('LGU+'), 'LG');
  assert.equal(agencyCar('헬로'), '헬로');
  const rows = agencyRows({ agencies: [['SKT', 'GH'], ['SK', 'AB'], ['LG U+', 'EF'], ['KT', 'CD'], ['', 'ZZ']] },
    [['SK|AB', 'AB'], ['KT|XY', 'XY']]);
  assert.deepEqual(rows.map(r => [r.key, r.on]), [
    ['SK|AB', true], ['SK|GH', false], ['KT|CD', false], ['KT|XY', true], ['LG|EF', false],
  ]);
  assert.deepEqual(rows[1], { car: 'SK', agency: 'GH', key: 'SK|GH', on: false });
  assert.deepEqual(agencyRows(null, []), []);
});

test('supplierBody: 거래처 줄 [저장]은 바뀐 칸만 보내고, 이름을 비우면 보내지 않아요(점검 FLOWS-6)', () => {
  const s = { supplier_id: 5, name: '가상대리점', cost_rule: 'cost_wait', default_payment: '여신', default_carrier: null, active: true };
  const same = { name: '가상대리점', cost_rule: 'cost_wait', default_payment: '여신', default_carrier: '', active: true };
  assert.deepEqual(supplierBody(s, same), { error: null, body: {} });
  assert.deepEqual(supplierBody(s, { ...same, name: '  가상대리점2 ', default_carrier: 'SKT', active: false }),
    { error: null, body: { name: '가상대리점2', default_carrier: 'SKT', active: false } });
  assert.deepEqual(supplierBody(s, { ...same, cost_rule: 'release_price' }), { error: null, body: { cost_rule: 'release_price' } });
  // 기본 결제는 비울 수 없어요(고르지 않음은 보내지 않아요). 기본 통신사 '없음'은 null로 보내요.
  assert.deepEqual(supplierBody(s, { ...same, default_payment: '' }), { error: null, body: {} });
  assert.deepEqual(supplierBody({ ...s, default_carrier: 'KT' }, same), { error: null, body: { default_carrier: null } });
  // 이름을 지웠으면(빈칸뿐이어도) 다른 칸을 고쳤어도 아무것도 보내지 않고 그 글이에요.
  for (const name of ['', '   ']) {
    assert.deepEqual(supplierBody(s, { ...same, name, cost_rule: 'release_price' }), { error: '거래처 이름을 적어 주세요', body: null });
  }
});

test('leaveAsk: 저장 안 한 줄이 있는 화면에서 메뉴로 떠날 때만 물어요 — 30초 새로 고침은 묻지 않아요(점검 FLOWS-6)', () => {
  assert.equal(leaveAsk(false, 3), '저장 안 한 줄 3개의 고친 값이 사라져요. 계속할까요?');
  assert.equal(leaveAsk(false, 1), '저장 안 한 줄 1개의 고친 값이 사라져요. 계속할까요?');
  assert.equal(leaveAsk(true, 3), null);
  assert.equal(leaveAsk(false, 0), null);
  assert.equal(leaveAsk(false, undefined), null);
});
