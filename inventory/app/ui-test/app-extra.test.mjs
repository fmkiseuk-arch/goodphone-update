// 앱 화면 규칙(ui/inv/app-extra.js) 시험(node --test, 패키지 없음): 첫 화면 글 · 하던 일 · 뒤로 가기 단계 · 찍어서 처리.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REASONS, byModel, carrierFollow, confirmDetail, eventLine, expectLeft, expectProgress, fixFirst, homeDoing, homeTodo, intakeBar, missingSorted, modelSummary, moreLabel, navStep,
  openCount, roundText, sellConfirmText, sendConfirmText, stateLine, typedNumbers,
} from '../ui/inv/app-extra.js';
import { choose, confirmOnce, dismissAsk } from '../ui/inv/dom.js';
import { eventText } from '../../server/pc/logic.js';

const FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'inv', 'app-extra.js');

const u = (model) => ({ brand: 'samsung', number: '0000001', name: null, model });

test('modelSummary: 같은 모델끼리 세고 나온 차례, 모델이 없으면 모델 모름', () => {
  assert.equal(modelSummary([u('갤럭시 A17 블랙'), u('아이폰 16'), u('갤럭시 A17 블랙')]), '갤럭시 A17 블랙 2 · 아이폰 16 1');
  assert.equal(modelSummary([u(null), { brand: 'apple', number: 'TESTSN0001' }]), '모델 모름 2');
  assert.equal(modelSummary([u('  '), u('아이폰 16')]), '모델 모름 1 · 아이폰 16 1');
  assert.equal(modelSummary([]), '');
  assert.equal(modelSummary(null), '');
});

test('판매·보내기 확인 글: 모델 요약 + 받기가 아니라 판매 / → 받을 매장', () => {
  const two = [u('갤럭시 A17 블랙'), u('갤럭시 A17 블랙')];
  assert.equal(sellConfirmText(two), '갤럭시 A17 블랙 2 · 받기가 아니라 판매예요');
  assert.equal(sendConfirmText([u('아이폰 16')], '다산'), '아이폰 16 1 → 다산');
});

test('confirmDetail: 확인 글 둘째 줄 — 보내기·오는 중 판매는 그대로, 나머지 단추는 모델 요약, 모델이 하나도 없으면 없음(APPSTOCK-6)', () => {
  const one = [u('갤럭시 A17 블랙')];
  assert.equal(confirmDetail('sell', 'stock_here', one, null), '갤럭시 A17 블랙 1');
  // 모델 글이 하나도 없으면(못 닿았을 때 줄) 둘째 줄이 없어요.
  assert.equal(confirmDetail('sell', 'offline', [u(null), { brand: 'apple', number: 'TESTSN0001' }], null), null);
  assert.equal(confirmDetail('sell', 'stock_here', [u('  ')], null), null);
  assert.equal(confirmDetail('sell', 'stock_here', [], null), null);
  assert.equal(confirmDetail('sell', 'stock_here', null, null), null);
  // 하나라도 있으면 모델 요약(모르는 것은 '모델 모름'으로 세요).
  assert.equal(confirmDetail('take_over', 'elsewhere', [u('아이폰 16'), u(null), u('아이폰 16')], null), '아이폰 16 2 · 모델 모름 1');
  assert.equal(confirmDetail('customer_out', 'stock_here', one, null), '갤럭시 A17 블랙 1');
  // 있던 두 경우는 글이 그대로예요.
  assert.equal(confirmDetail('send', 'stock_here', one, '다산'), sendConfirmText(one, '다산'));
  assert.equal(confirmDetail('sell', 'incoming_here', one, null), sellConfirmText(one));
  assert.equal(confirmDetail('receive', 'incoming_here', one, null), '갤럭시 A17 블랙 1');
});

test('openCount: 3대까지는 펼쳐 둬요', () => {
  assert.equal(openCount(1), true);
  assert.equal(openCount(3), true);
  assert.equal(openCount(4), false);
  assert.equal(openCount(0), false);
});

test('REASONS: 사유가 필요한 일 넷, 글은 1~40자이고 확인이 아니에요', () => {
  assert.deepEqual(Object.keys(REASONS).sort(), ['cancel_send', 'receive_other', 'revive', 'take_over']);
  // 잘못 누른 판매는 관리자가 PC [나감 취소]로 되돌려요(판매 뒤 글 · 안내와 같은 한 길). [철회 재입고] 사유 단추에는
  // '잘못 판매'가 없어요(점검 MSEAMAPP-5 · MFLOWAPP-1). 첫 단추는 그대로 '개통 철회'.
  assert.deepEqual(REASONS.revive, ['개통 철회', '손님이 돌려줬어요']);
  assert.ok(!REASONS.revive.some(t => t.includes('잘못 판매')));
  for (const list of Object.values(REASONS)) {
    assert.ok(list.length >= 2);
    for (const t of list) {
      assert.ok(t.length >= 1 && t.length <= 40, t);
      assert.notEqual(t.trim(), '확인');
    }
  }
});

test('expectProgress: 받기 전 찍음·안 찍힘, 받은 뒤 받음·보내기 대기·남음, 안 찍힌(안 받은) 줄', () => {
  const L = (number) => ({ brand: 'samsung', number, line: `${number} · 모델 모름 · 아직` });
  const N = (number) => ({ brand: 'samsung', number });
  const expect = { move_id: 'm', title: 't', units: [L('0000001'), L('0000002'), L('0000003')], done: [] };
  // 이동에 없는 번호(TESTSN0001)는 세지 않아요
  assert.deepEqual(expectProgress(expect, [N('0000001'), N('0000003'), { brand: 'apple', number: 'TESTSN0001' }]),
    { text: '이 이동 3대 중 찍음 2 · 안 찍힘 1', missing: ['0000002 · 모델 모름 · 아직'] });
  assert.deepEqual(expectProgress({ ...expect, done: [N('0000002')] }, [N('0000001')]),
    { text: '이 이동 3대 중 받음 1 · 남음 2', missing: ['0000001 · 모델 모름 · 아직', '0000003 · 모델 모름 · 아직'] });
  assert.deepEqual(expectProgress({ ...expect, done: [N('0000001'), N('0000002'), N('0000003')] }, []),
    { text: '이 이동 3대 중 받음 3 · 남음 0', missing: [] });
  // 서버가 아직 안 받았거나 막은 받기(wait)는 받음이 아니라 보내기 대기예요(마지막 점검).
  assert.deepEqual(expectProgress({ ...expect, done: [], wait: [N('0000001'), N('0000002')] }, [N('0000003')]),
    { text: '이 이동 3대 중 받음 0 · 보내기 대기 2 · 남음 1', missing: ['0000003 · 모델 모름 · 아직'] });
  assert.deepEqual(expectProgress({ ...expect, done: [N('0000003')], wait: [N('0000001')] }, []),
    { text: '이 이동 3대 중 받음 1 · 보내기 대기 1 · 남음 1', missing: ['0000002 · 모델 모름 · 아직'] });
  assert.equal(expectProgress(null, [N('0000001')]), null);
  assert.equal(expectProgress({ ...expect, units: [] }, []), null);
});

test('byModel: 모델 글 가나다 차례, 모델 모름은 맨 뒤, 묶음 안은 찍은 차례', () => {
  const U = (number, name) => (name === undefined ? { brand: 'samsung', number } : { brand: 'samsung', number, name });
  const out = byModel([U('1', '아이폰 16 블랙'), U('2'), U('3', '갤럭시 A17 블랙'), U('4', '아이폰 16 블랙'), U('5', '  ')]);
  assert.deepEqual(out.map((g) => [g.name, g.units.map((u) => u.number)]), [
    ['갤럭시 A17 블랙', ['3']], ['아이폰 16 블랙', ['1', '4']], ['모델 모름', ['2', '5']],
  ]);
  assert.deepEqual(byModel([]), []);
  assert.deepEqual(byModel(null), []);
});

test('roundText: 이번 찍기의 새로 · 이미 찍음', () => {
  assert.equal(roundText({ added: 3, dup: 2 }), '새로 3 · 이미 찍음 2');
  assert.equal(roundText({ added: 0, dup: 4 }), '새로 0 · 이미 찍음 4');
});

test('missingSorted: 없는 것 줄을 모델 글(둘째 조각) 차례로, 모델 모름은 맨 뒤', () => {
  const lines = ['0000003 · 아이폰 16 블랙 · 재고', '0000001 · 모델 모름 · 재고', '0000002 · 갤럭시 A17 그레이 128GB · 재고 · 입고 12/1', '0000004 · 갤럭시 A17 그레이 128GB · 재고'];
  assert.deepEqual(missingSorted(lines), [
    '0000002 · 갤럭시 A17 그레이 128GB · 재고 · 입고 12/1', '0000004 · 갤럭시 A17 그레이 128GB · 재고', '0000003 · 아이폰 16 블랙 · 재고', '0000001 · 모델 모름 · 재고',
  ]);
  assert.deepEqual(lines[0], '0000003 · 아이폰 16 블랙 · 재고', '받은 배열은 그대로예요');
  assert.deepEqual(missingSorted(null), []);
});

/** 서버 events.rs의 APP_KINDS(앱에 가는 기록 종류) 차례대로 종류 글을 꺼내요. */
function appKinds() {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'server', 'src', 'events.rs'), 'utf8');
  const consts = Object.fromEntries([...src.matchAll(/pub const ([A-Z_0-9]+): &str = "([a-z_0-9]+)";/g)].map((m) => [m[1], m[2]]));
  const block = src.match(/pub const APP_KINDS: \[&str; (\d+)\] = \[([^\]]*)\]/);
  const kinds = block[2].split(',').map((s) => s.trim()).filter(Boolean).map((name) => consts[name]);
  assert.equal(kinds.length, Number(block[1]));
  assert.ok(kinds.every(Boolean), `APP_KINDS 이름을 못 찾았어요: ${kinds}`);
  return kinds;
}

test('eventLine: 앱 기록 종류마다 PC eventText와 같은 글(사유 있음·없음)', () => {
  const kinds = appKinds();
  assert.equal(kinds.length, 19);
  for (const kind of kinds) {
    for (const reason of ['다른 매장 박스였어요', null]) {
      const ev = { at: 0, kind, actor: '다산 김시험 · 창동', place_name: '창동', reason };
      assert.equal(eventLine(ev), eventText(ev), `${kind} / ${reason}`);
    }
  }
  assert.equal(eventLine({ kind: 'unit_sold', reason: null }), '판매(개통)');
  assert.equal(eventLine({ kind: 'unit_sold', reason: '개통 철회' }), '판매(개통): 개통 철회');
  assert.equal(eventLine({ kind: 'new_kind_x', reason: null }), 'new_kind_x');
});

test('stateLine: 나감은 종류·날짜·확인 전, 이동중은 받을 곳, 나머지는 상태 글', () => {
  assert.equal(stateLine({ state: 'out', out_kind: 'sale', out_date: '2026-12-16', confirmed: false }), '나감 · 판매 · 12-16 · 확인 전');
  assert.equal(stateLine({ state: 'out', out_kind: 'return', out_date: '2026-12-02', confirmed: true }), '나감 · 반품 · 12-02');
  assert.equal(stateLine({ state: 'out', out_kind: 'lost', out_date: null }), '나감 · 분실');
  assert.equal(stateLine({ state: 'transit', to_place_name: '노원' }), '이동중 → 노원');
  assert.equal(stateLine({ state: 'transit', to_place_name: null }), '이동중');
  assert.equal(stateLine({ state: 'stock' }), '재고');
  assert.equal(stateLine({ state: 'pending' }), '확인대기');
  assert.equal(stateLine({ state: 'customer_out' }), '고객분출');
  assert.equal(stateLine({ state: 'weird' }), 'weird');
});

test('typedNumbers: 번호 찾기 칸에 붙인 글은 한 줄에 여럿이어도 번호 하나씩, 어느 번호도 말없이 빠지지 않아요(TEXT-8)', () => {
  const same = (text, want) => assert.deepEqual(typedNumbers(text), want, JSON.stringify(text));
  // 한 줄에 쉼표 · 빈칸 · 탭으로 붙은 번호(카톡에서 받은 글)
  same('0000001, 0000002', ['0000001', '0000002']);
  same('0000001 0000002', ['0000001', '0000002']);
  same('0000001,TESTSN0001;0000003\t0000004', ['0000001', 'TESTSN0001', '0000003', '0000004']);
  // 아이폰과 갤럭시 번호가 한 줄에 섞여도 둘 다(numbersIn은 이런 줄에서 하나만 꺼내요)
  same('TESTSN0001 0000002', ['TESTSN0001', '0000002']);
  same('아이폰 TESTSN0001 갤럭시 0000002', ['TESTSN0001', '0000002']);
  same('TESTSN0001/0000002', ['TESTSN0001', '0000002']);
  // 번호에 우리말이 붙어 있어도 번호만(한글 자판으로 친 글로 읽지 않아요)
  same('0000001과 0000002', ['0000001', '0000002']);
  same('TESTSN0001이랑 0000002 있나요', ['TESTSN0001', '0000002']);
  // 번호가 하나뿐인 줄도 같아요: 붙은 우리말을 한글 자판으로 친 영문으로 읽어 치지 않은 번호로 찾지 않아요('0000001번' → '0000001QJS')
  same('0000001번', ['0000001']);
  same('0000001번, 0000002번', ['0000001', '0000002']);
  same('0000001은\nTESTSN0001번', ['0000001', 'TESTSN0001']);
  same('아이폰17 0000001', ['0000001']);
  // 알아본 낱말이 쉼표 없는 금액뿐이면 번호 대신 금액을 찾지 않아요(이름표가 붙은 번호 · 시트가 앞의 0을 지운 번호)
  same('S/N:0000001 1254000원', ['0000001']);
  same('SM-S948N256\t블랙\t1254000원\t100001', ['0100001']);
  // 번호 하나를 빈칸이나 '-'로 띄어 써도 하나예요
  same('000 0001', ['0000001']);
  same('000-0001', ['0000001']);
  same('testsn 00-01', ['TESTSN0001']);
  same('R58 N12 345AB', ['R58N12345AB']);
  // 줄바꿈은 전처럼 줄마다 하나. 겹친 번호는 한 번, 빈 줄은 빼요
  same('0000001\n\n TESTSN0001 \r\n0000001\n', ['0000001', 'TESTSN0001']);
  same(' \n , ', []);
  // 규칙 밖의 옛 번호 · 자릿수가 다른 번호도 알아보는 번호와 같이 적혀 있다고 말없이 빠지지 않아요
  same('C8PTESTSN012\n0000001', ['C8PTESTSN012', '0000001']);
  same('c8ptestsn012 0000001', ['C8PTESTSN012', '0000001']);
  same('C8PTESTSN012 F2LTESTSN034', ['C8PTESTSN012', 'F2LTESTSN034']);
  same('0000001, 00000012, 0000002', ['0000001', '00000012', '0000002']);
  same('123456\n0000001', ['123456', '0000001']);
  // 모델 이름이나 이름표가 같이 있으면 번호만, 전화번호는 묻지 않아요
  same('일련번호 0000001 S25 블랙', ['0000001']);
  same('0000001 010-0000-0000', ['0000001']);
  same('SM-S948N256\t블랙\t1,254,000\t1234567\nUIP17PR-256 실버 1,990,000원 TESTSN0001', ['1234567', 'TESTSN0001']);
  // 아주 긴 글도 화면이 멈추지 않아요
  const at = Date.now();
  assert.equal(typedNumbers('A1 '.repeat(10000)).length, 1);
  assert.ok(Date.now() - at < 3000, `긴 글에 ${Date.now() - at}ms`);
});

test('intakeBar: 찍은 n / 넣은 m · 막힘 k(막힘 0은 빼요, 넣은 대수가 없으면 -)', () => {
  assert.equal(intakeBar({ scanned: 12, put: 12, blocked: 1 }), '찍은 12 / 넣은 12 · 막힘 1');
  assert.equal(intakeBar({ scanned: 3, put: null, blocked: 0 }), '찍은 3 / 넣은 -');
  assert.equal(intakeBar({ scanned: 0, put: 5, blocked: 0 }), '찍은 0 / 넣은 5');
});

test('fixFirst: 막힘 → 모델 모름 → 나머지, 같은 묶음 안은 받은 차례', () => {
  const P = (n, o = {}) => ({ n, ...o });
  const out = fixFirst([P(1), P(2, { unnamed: true }), P(3, { blocked: true }), P(4), P(5, { blocked: true, unnamed: true }), P(6, { unnamed: true })]);
  assert.deepEqual(out.map((x) => x.n), [3, 5, 2, 6, 1, 4]);
  const input = [P(1), P(2, { blocked: true })];
  fixFirst(input);
  assert.deepEqual(input.map((x) => x.n), [1, 2], '받은 배열은 그대로예요');
  assert.deepEqual(fixFirst(null), []);
});

test('homeTodo: 받을 이동 n건 · 보내기 대기 n건(고칠 것이 있으면 맨 앞에 ⚠)', () => {
  assert.deepEqual(homeTodo({ incoming: 2, outbox: { sending: 0, needs_fix: 0 } }), { moves: '받을 이동 2건', outbox: '보내기 대기 0건' });
  // ⚠는 맨 앞이에요: 360px 폰에서 글 끝이 잘려도 고칠 것이 있다는 표시는 보여요(전체 점검 U4-8).
  assert.deepEqual(homeTodo({ incoming: 0, outbox: { sending: 1, needs_fix: 1 } }), { moves: '받을 이동 0건', outbox: '⚠ 보내기 대기 2건' });
  assert.deepEqual(homeTodo({ incoming: 1, outbox: { sending: 119, needs_fix: 1 } }).outbox, '⚠ 보내기 대기 120건');
  // 받을 이동 수를 모르면(아직 못 물어봄) 수를 빼요
  assert.deepEqual(homeTodo({ incoming: null }), { moves: '받을 이동', outbox: '보내기 대기 0건' });
  assert.deepEqual(homeTodo(null), { moves: '받을 이동', outbox: '보내기 대기 0건' });
});

test('homeDoing: 재고조사·처리·입고 차례, 0이나 없으면 빼요', () => {
  assert.deepEqual(homeDoing({ intake: null, act: 0, stocktake: 140 }), [{ key: 'stocktake', text: '재고조사 140대' }]);
  assert.deepEqual(homeDoing({ intake: 12, act: 3, stocktake: 140 }), [
    { key: 'stocktake', text: '재고조사 140대' },
    { key: 'act', text: '처리 3대' },
    { key: 'intake', text: '입고 초안 12대' },
  ]);
  assert.deepEqual(homeDoing({ intake: 0, act: 0, stocktake: 0 }), []);
  assert.deepEqual(homeDoing(null), []);
  assert.deepEqual(homeDoing(undefined), []);
});

test('navStep: 기록은 늘 한 칸(첫 화면 위에 화면 하나)', () => {
  assert.equal(navStep(null, 'inv-act'), 'push');
  assert.equal(navStep('inv-act', 'inv-moves'), 'replace');
  assert.equal(navStep('inv-act', 'inv-home'), 'back');
  assert.equal(navStep(null, 'inv-home'), 'none');
  assert.equal(navStep(undefined, 'inv-home'), 'none');
  // 로그인 화면도 첫 화면처럼 기록을 두지 않아요: 폰 뒤로 가기로 앱을 나갈 수 있어요(전체 점검 U4-6).
  assert.equal(navStep('inv-act', 'inv-login'), 'back');
  assert.equal(navStep(null, 'inv-login'), 'none');
  assert.equal(navStep('inv-login', 'inv-home'), 'back');
});

/**
 * 물음 시트(index.html #confirm-sheet)만 흉내 낸 아주 작은 화면: 단추 click()은 DOM처럼 누를 때의 듣는 함수 목록을 돌되,
 * 도는 사이 떼어 낸 함수는 부르지 않아요. 돌려주는 by(id)로 요소를 봐요.
 */
function fakeSheet() {
  const node = (text = '') => {
    const ls = [];
    return {
      textContent: text, hidden: true, disabled: false, dataset: {},
      addEventListener: (type, f) => { if (type === 'click' && !ls.includes(f)) ls.push(f); },
      removeEventListener: (type, f) => { const i = ls.indexOf(f); if (type === 'click' && i >= 0) ls.splice(i, 1); },
      click() { for (const f of [...ls]) if (ls.includes(f)) f(); },
    };
  };
  const els = {
    'confirm-sheet': node(), 'confirm-text': node(), 'btn-confirm-ok': node('확인'), 'btn-confirm-cancel': node('취소'),
  };
  globalThis.document = { getElementById: (id) => els[id] || null, querySelectorAll: () => [] };
  return (id) => els[id];
}

// 전체 점검 2차 MSEAMAPP-1: 물음 시트는 하나라서, 앞 물음에 답하기 전에 새 물음이 오면 한 번 톡이 두 물음에 함께 답했고
// (보이지 않던 [새 상담] 물음이 '예'가 되어 손님 값을 지움) 단추 글도 앞 물음의 글로 남았어요.
test('choose: 앞 물음이 떠 있는데 새 물음이 오면 앞 물음은 거짓으로 닫고, 한 번 톡은 새 물음에만 답해요(MSEAMAPP-1)', async () => {
  const by = fakeSheet();
  const tick = () => new Promise((r) => setTimeout(r, 0));
  // 아직 답이 없는 물음은 '답 없음'(시험이 멈추지 않게).
  const now = (p) => Promise.race([p, tick().then(() => '답 없음')]);
  try {
    const a = choose('A', 'a1', 'a2');
    assert.deepEqual([by('confirm-text').textContent, by('btn-confirm-ok').textContent, by('btn-confirm-cancel').textContent], ['A', 'a1', 'a2']);
    const b = choose('B', 'b1', 'b2');
    await tick();
    // 앞 물음은 어느 답도 아닌 null로 닫혔고(아무도 고르지 않았어요, 2차 MFLOWAPP-3), 보이는 것은 새 물음과 그 단추 글이에요
    // (앞 물음의 뒷정리가 새 물음의 단추 글을 덮지 않아요).
    assert.equal(await now(a), null);
    assert.equal(by('confirm-sheet').hidden, false);
    assert.deepEqual([by('confirm-text').textContent, by('btn-confirm-ok').textContent, by('btn-confirm-cancel').textContent], ['B', 'b1', 'b2']);
    by('btn-confirm-ok').click();
    assert.equal(await now(b), true);
    await tick();
    assert.equal(by('confirm-sheet').hidden, true);
    assert.deepEqual([by('btn-confirm-ok').textContent, by('btn-confirm-cancel').textContent], ['확인', '취소'], '물은 뒤 단추 글은 [확인]·[취소]');
    // 다음 한 번 묻기는 [확인]·[취소]로 보이고, 남은 듣는 함수가 없어 한 번 톡에 한 번만 답해요.
    const c = confirmOnce('C');
    assert.deepEqual([by('btn-confirm-ok').textContent, by('btn-confirm-cancel').textContent], ['확인', '취소']);
    by('btn-confirm-cancel').click();
    assert.equal(await now(c), false);
    // 앞 물음에 답한 뒤 새로 묻는 것은 그대로예요(닫힌 물음을 또 닫지 않아요).
    const d = choose('D', 'd1', 'd2');
    by('btn-confirm-ok').click();
    assert.equal(await now(d), true);
    const e = confirmOnce('E');
    by('btn-confirm-ok').click();
    assert.equal(await now(e), true);
    await tick();
    assert.deepEqual([by('btn-confirm-ok').textContent, by('btn-confirm-cancel').textContent], ['확인', '취소']);
  } finally {
    delete globalThis.document;
  }
});

// 전체 점검 2차 MFLOWAPP-3 · MSEAMAPP-2: 폰 뒤로 가기 · [처음]으로 닫힌 물음은 [취소]를 누른 것과 달라요. [취소]는 false,
// 닫힘은 어느 답도 아닌 null이라, 미성년 물음처럼 두 단추가 모두 일을 하는 물음이 닫힘에 아무것도 바꾸지 않게 해요.
test('dismissAsk: 뒤로 가기로 닫힌 물음은 null, [취소]는 false, 떠 있는 물음이 없으면 아무 일도 없어요(MFLOWAPP-3)', async () => {
  const by = fakeSheet();
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const now = (p) => Promise.race([p, tick().then(() => '답 없음')]);
  try {
    const a = choose('A', 'a1', 'a2');
    dismissAsk();
    assert.equal(await now(a), null);
    assert.equal(by('confirm-sheet').hidden, true);
    assert.deepEqual([by('btn-confirm-ok').textContent, by('btn-confirm-cancel').textContent], ['확인', '취소']);
    // 닫힌 뒤의 단추 톡은 아무 물음에도 답하지 않고, 물음이 없을 때의 닫기도 아무 일이 없어요.
    dismissAsk();
    const b = choose('B', 'b1', 'b2');
    by('btn-confirm-cancel').click();
    assert.equal(await now(b), false);
    const c = choose('C', 'c1', 'c2');
    by('btn-confirm-ok').click();
    assert.equal(await now(c), true);
  } finally {
    delete globalThis.document;
  }
});

test('expectLeft · moreLabel: 받을 이동에 남은 폰이 있으면 [남은 폰 찍기](전체 점검 U4-4)', () => {
  const N = (number) => ({ brand: 'samsung', number });
  const L = (number) => ({ ...N(number), line: `${number} · 모델 모름 · 아직` });
  const expect = { move_id: 'm', title: 't', units: [L('0000001'), L('0000002'), L('0000003')], done: [], wait: [] };
  // 남은 폰: 받음도 보내기 대기도 아닌 그 이동 번호(번호 글자는 앞뒤 빈칸·대소문자 상관없어요)
  assert.equal(expectLeft(expect), 3);
  assert.equal(expectLeft({ ...expect, done: [N('0000001')], wait: [N(' 0000002 ')] }), 1);
  assert.equal(expectLeft({ ...expect, done: [N('0000001'), N('0000003')], wait: [N('0000002')] }), 0);
  assert.equal(expectLeft(null), 0);
  assert.equal(expectLeft({ ...expect, units: [] }), 0);
  // 아래 띠 주 단추: 남은 번호가 있으면 [더 찍기], 아직 안 찍었으면 [찍기]
  assert.equal(moreLabel(2, false, null), '더 찍기');
  assert.equal(moreLabel(1, true, expect), '더 찍기');
  assert.equal(moreLabel(0, false, null), '찍기');
  assert.equal(moreLabel(0, false, expect), '찍기');
  // 다 처리했는데 받을 이동에 남은 폰이 있으면 [남은 폰 찍기], 없으면 [다음 손님 찍기]
  assert.equal(moreLabel(0, true, { ...expect, done: [N('0000001')] }), '남은 폰 찍기');
  assert.equal(moreLabel(0, true, { ...expect, done: [N('0000001'), N('0000002'), N('0000003')] }), '다음 손님 찍기');
  assert.equal(moreLabel(0, true, null), '다음 손님 찍기');
});

test('app-extra.js는 화면·저장소·시계를 쓰지 않아요(순수 규칙)', () => {
  const text = readFileSync(FILE, 'utf8');
  for (const bad of ['document', 'window', 'localStorage', 'sessionStorage', 'Date.now', 'new Date()']) {
    assert.ok(!text.includes(bad), `app-extra.js에 ${bad}`);
  }
});

test('carrierFollow: 1/3 통신사를 바꾸면 그 통신사로 찍은 폰만 따라가요(자급제 상자·따로 고친 폰은 그대로, 점검 MFLOWAPP-2)', () => {
  const dp = (number, carrier, self_dist = null) => ({ phone: { brand: 'samsung', number, self_dist }, carrier });
  const phones = [dp('0000001', 'SKT'), dp('0000002', 'SKT'), dp('0000003', '자급제', true), dp('0000004', 'LG U+')];
  const out = carrierFollow(phones, 'SKT', 'KT');
  assert.deepEqual(out.phones.map((p) => p.phone.number), ['0000001', '0000002']);
  assert.equal(out.question, '찍은 폰 2대의 통신사도 KT로 바꿀까요?');
  assert.equal(phones[0].carrier, 'SKT', '묻기 전에는 아무것도 바꾸지 않아요');
  // 통신사를 안 바꿨거나, 그 통신사로 찍은 폰이 없으면 묻지 않아요.
  assert.equal(carrierFollow(phones, 'SKT', 'SKT'), null);
  assert.equal(carrierFollow(phones, 'KT', 'SKT'), null);
  assert.equal(carrierFollow([], 'SKT', 'KT'), null);
  assert.equal(carrierFollow(null, 'SKT', 'KT'), null);
  // 1/3을 자급제로 찍었으면 손으로 자급제가 된 폰은 따라가고, 상자가 자급제인 폰은 그대로예요.
  const all = [dp('0000005', '자급제'), dp('0000006', '자급제', true)];
  const back = carrierFollow(all, '자급제', 'SKT');
  assert.deepEqual(back.phones.map((p) => p.phone.number), ['0000005']);
  assert.equal(back.question, '찍은 폰 1대의 통신사도 SKT로 바꿀까요?');
  // 받침에 맞춘 조사: 모름 → '모름으로', LG U+ → 'LG U+로'.
  assert.equal(carrierFollow([dp('0000007', 'SKT')], 'SKT', 'unknown').question, '찍은 폰 1대의 통신사도 모름으로 바꿀까요?');
  assert.equal(carrierFollow([dp('0000008', 'unknown')], 'unknown', 'LG U+').question, '찍은 폰 1대의 통신사도 LG U+로 바꿀까요?');
  assert.equal(carrierFollow([dp('0000009', 'SKT')], 'SKT', '알뜰').question, '찍은 폰 1대의 통신사도 알뜰로 바꿀까요?');
  assert.equal(carrierFollow([dp('0000010', 'SKT')], 'SKT', '선불폰').question, '찍은 폰 1대의 통신사도 선불폰으로 바꿀까요?');
});
