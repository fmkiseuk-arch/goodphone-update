// 앱 화면 규칙(ui/inv/app-extra.js) 시험(node --test, 패키지 없음): 첫 화면 글 · 하던 일 · 뒤로 가기 단계 · 찍어서 처리.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REASONS, asksAgain, byModel, carrierFollow, confirmDetail, eventLine, expectLeft, expectProgress, fixFirst, homeDoing, homeTodo, intakeBar, missingSorted, modelSummary, moreLabel, navStep,
  openCount, roundText, sellConfirmText, sendConfirmText, stateLine,
} from '../ui/inv/app-extra.js';
import { choose, confirmOnce, dismissAsk } from '../ui/inv/dom.js';
import {
  applyPaste, askNumbers, carrierFills, copiedText, doubtText, fillsText, GUESS_CARRIER, joinUndo, looseCarrier, marksLeft, pastedLeft, pastedPiece, pastedText, pastedUnits, pastePlan, planRows, undoPaste, unscannedText, usualText,
} from '../ui/inv/paste-rules.js';
import { customerBack, customerNotice, customerPaste, customerSwitch } from '../ui/inv/customer-split.js';
import { SLIP_FIELDS } from '../ui/inv/slip-fields.js';
import { SPLIT_AT, fidOf, serialPaste } from '../ui/inv/slip-paste.js';
import { eventText, GUESS_CARRIER as PC_GUESS_CARRIER, usualCarrierText } from '../../server/pc/logic.js';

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

test('asksAgain: 새로 들어온 폰에 서버의 글이 있으면(옆 상자의 상품 바코드) 다시 비출 카드예요', () => {
  const next = '옆 상자의 상품 바코드가 붙은 것 같아요. 그 상자만 따로 비춰 주세요';
  assert.equal(asksAgain({ verdict: 'new', message: next, model: null }), true);
  for (const u of [undefined, { verdict: 'new', model: null }, { verdict: 'new', message: null }, { verdict: 'out_before', message: '예전에 나감: 12/4 판매' }]) assert.equal(asksAgain(u), false);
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

/** 번호 찾기(lookup.js)를 그릴 만큼만 흉내 낸 화면. look(글): 칸에 넣고 [찾기]를 눌러 [서버에 물은 번호들, 알림 글, 그린 글]을 돌려줘요. */
async function fakeLookup() {
  class Node {
    constructor(text = '') { Object.assign(this, { own: text, kids: [], on: {}, value: '', hidden: false, classList: { toggle() {} } }); }
    get textContent() { return this.own + this.kids.map((k) => k.textContent).join(' '); }
    set textContent(text) { this.own = text; this.kids = []; }
    append(...kids) { this.kids.push(...kids); }
    replaceChildren() { this.textContent = ''; }
    setAttribute() {}
    addEventListener(type, f) { this.on[type] = f; }
  }
  const els = {}, asked = [], el = (id) => els[id] || (els[id] = new Node());
  globalThis.Node = Node;
  globalThis.document = { getElementById: el, createElement: () => new Node(), createTextNode: (text) => new Node(text), querySelectorAll: () => [] };
  globalThis.window = { __TAURI__: { core: { invoke: async (name, args) => { asked.push([name, ...args.inputs]); return args.inputs.map((query) => ({ query, units: [] })); } } } };
  const { initLookup } = await import('../ui/inv/lookup.js');
  initLookup();
  return async (text) => {
    asked.length = 0;
    el('lookup-text').value = text;
    el('btn-lookup-go').on.click();
    await new Promise((r) => setTimeout(r, 0));
    return [asked.flat(), el('lookup-msg').textContent, el('lookup-results').textContent];
  };
}

// 이름과 주민번호가 이어 붙어 서버로 가고 화면 제목에 그대로 나왔어요. 뺐다는 말도, 다음에 할 일도 없었어요.
test('번호 찾기: 주민번호처럼 보이는 것과 그 곁의 이름은 서버로도 화면으로도 안 가고, 몇 개를 뺐는지와 다음에 할 일을 말해요', async () => {
  try {
    const look = await fakeLookup();
    const hid = (n) => `주민번호처럼 보여서 ${n}개는 뺐어요. 폰 번호면 뒤의 일곱 자리만 넣어 주세요`, none = (n) => `${n} 서버에 없는 번호예요.`;
    assert.deepEqual(await look('7654321'), [['inv_lookup', '7654321'], '', none('7654321')]);
    // 앞에 찾은 답도 치워요: 새로 넣은 글의 답으로 읽으면 안 돼요
    for (const text of ['261223-1234567', '900101-1234567', '9001011234567', '김가상 900101-1234567', '김가상\n900101-1234567', 'S26 256 블랙 261223-1234567']) assert.deepEqual(await look(text), [[], `폰 번호가 없어요. ${hid(1)}`, ''], text);
    assert.deepEqual(await look('김가상 900101-1234567\n이가상 261223-1234567'), [[], `폰 번호가 없어요. ${hid(2)}`, '']);
    assert.deepEqual((await look('김가상\n010-1234-5678')).slice(0, 2), [[], '폰 번호가 없어요. 번호가 아닌 글 2개는 뺐어요']);
    assert.deepEqual(await look('김가상 900101-1234567 7654321'), [['inv_lookup', '7654321'], hid(1), none('7654321')]);
    // 뺀 금액도 다음에 할 일까지 말해요
    const won = '금액으로 보이는 숫자 1개는 뺐어요: 1250000. 폰 번호면 그 번호만 따로 넣어 주세요';
    assert.deepEqual(await look('1234567 1250000'), [['inv_lookup', '1234567'], won, none('1234567')]);
    assert.deepEqual(await look('1234567 1250000\n김가상 900101-1234567'), [['inv_lookup', '1234567'], `${won}. ${hid(1)}`, none('1234567')]);
    assert.deepEqual((await look(' , \n')).slice(0, 2), [[], '찾을 번호를 넣어 주세요']);
    // 주민번호의 뒷자리일 수도 있어서 안 찾은 번호는 '번호가 아닌 글'이라고 하지 않고, 까닭과 다음에 할 일을 말해요
    const unsure = (n) => `주민번호일 수 있어서 ${n}개는 안 찾았어요. 폰 번호면 그 번호만 붙여 주세요`;
    assert.deepEqual((await look('김가상\t900101\t1234567\t010-1234-5678')).slice(0, 2), [[], `폰 번호가 없어요. ${unsure(1)}. 번호가 아닌 글 1개는 뺐어요`]);
    assert.deepEqual((await look('S22 256 블랙\t220703\t3456789\t김가상\t010-1234-5678\n7654321')).slice(0, 2), [['inv_lookup', '7654321'], unsure(1)]);
  } finally {
    for (const k of ['Node', 'document', 'window']) delete globalThis[k];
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
  for (const f of ['app-extra.js', 'paste-rules.js']) {
    const text = readFileSync(join(dirname(FILE), f), 'utf8');
    for (const bad of ['document', 'window', 'localStorage', 'sessionStorage', 'Date.now', 'new Date()']) {
      assert.ok(!text.includes(bad), `${f}에 ${bad}`);
    }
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
  // 모델로 짐작해 채운 폰은 사람이 고른 것을 따라가요(마지막 확인 LASTAPP-2). 글에 적혔거나 따로 고른 것은 그대로예요. 모름으로 바꿀 때는 짐작이 남아요.
  const by = (dp0, carrier_by) => ({ ...dp0, carrier_by });
  const guessed = [by(dp('0000011', 'KT'), 'model'), dp('0000012', 'unknown'), by(dp('0000013', 'KT'), 'hand'), by(dp('0000014', 'KT'), 'text'), by(dp('0000015', 'SKT'), 'model')];
  const picked = carrierFollow(guessed, 'unknown', 'SKT');
  assert.deepEqual(picked.phones.map((p) => p.phone.number), ['0000011', '0000012']);
  assert.equal(picked.question, '찍은 폰 2대의 통신사도 SKT로 바꿀까요?');
  assert.deepEqual(carrierFollow(guessed.slice(0, 1), 'unknown', 'SKT').phones.length, 1);
  assert.equal(carrierFollow(guessed.slice(0, 1), 'SKT', 'unknown'), null);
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

// ---- [붙여넣기]로 입고(PA-2)와 통신사(PA-통신사): ui/inv/paste-rules.js ----

const LISTS = {
  suppliers: [{ supplier_id: 4, name: '가상부가1', default_carrier: 'SKT' }, { supplier_id: 5, name: '가상 부가2', default_carrier: null }],
  carriers: ['SKT', 'KT', 'LG U+', '자급제'],
  places: [{ place_id: 1, name: '본점' }, { place_id: 3, name: '창동' }],
};
const defaultOf = (id) => (LISTS.suppliers.find((s) => s.supplier_id === id) || {}).default_carrier || null;
/** 새 입고 초안(폰에 저장된 모양). */
const emptyDraft = (o = {}) => ({
  batch_id: 'b1', supplier_id: null, supplier_name: null, tracking_no: null, declared_count: null, carrier: 'unknown', carrier_by: null, count_auto: false, phones: [], created_at: 1, ...o,
});
const plan = (text, d = emptyDraft(), o = {}) => pastePlan(text, d, { lists: LISTS, defaultOf, here: null, ...o });
const brief = (p) => p.phones.map((dp) => [dp.phone.brand, dp.phone.number, dp.phone.pasted.name_text, dp.carrier, dp.carrier_by]);
const serials = (n, from = 1) => Array.from({ length: n }, (_, i) => String(1234500 + from + i));

test('pastePlan: 카톡 글 하나로 폰 · 거래처 · 통신사 · 송장 · 온 대수가 다 채워져요', () => {
  const p = plan('가상부가1에서 총 3대 보냅니다\n아이폰17프로 256 실버\nGPTEST0001\nGPTEST0002\n송장 1234-5678-9012');
  assert.equal(p.title, '2대를 읽었어요');
  assert.deepEqual(brief(p), [
    ['아이폰', 'GPTEST0001', '아이폰17프로 256 실버', 'SKT', 'supplier'],
    ['아이폰', 'GPTEST0002', '아이폰17프로 256 실버', 'SKT', 'supplier'],
  ]);
  assert.deepEqual(p.fills, { supplier_id: 4, carrier: 'SKT', carrier_by: 'supplier', tracking_no: '123456789012', declared_count: 3, count_auto: true });
  assert.deepEqual(p.warns, ['글에는 3대라고 적혀 있는데 2대를 읽었어요']);
  assert.equal(fillsText(p, LISTS), '같이 넣어요: 거래처 가상부가1 · 통신사 SKT · 송장 번호 123456789012 · 온 대수 3');
  assert.equal(p.canPut, true);
});

test('pastePlan: 붙인 폰은 손으로 친 번호가 아니에요: 칸 모양, 원문 · 입고가 · 손님 값은 두지 않아요', () => {
  const p = plan('모델\t색상\t일련번호\t통신사\t입고가\t비고\nUIP17PR-256 (아이폰 17 프로 256G)\t실버\tQW3RT5YU8P\tKT\t1,250,000\t김가상 010-1234-5678 급함\nSM-S942N_256G\t블랙\t234567\tSKT\t900,000\t');
  assert.deepEqual(p.phones[0], {
    phone: { brand: '아이폰', number: 'QW3RT5YU8P', source: '붙임', code: null, gtin: null, doubt: false, label_doubt: false,
      pasted: { name_text: p.phones[0].phone.pasted.name_text, note: p.phones[0].phone.pasted.note, doubts: [] } },
    carrier: 'KT', carrier_by: 'text', defect: false, retyped: null, shown: null,
  });
  assert.match(p.phones[0].phone.pasted.name_text, /^UIP17PR-256 .*실버$/);
  assert.ok(!JSON.stringify(p.phones).includes('1234-5678'), JSON.stringify(p.phones));
  assert.ok(!JSON.stringify(p.phones).includes('1250000'), JSON.stringify(p.phones));
  // 시트가 지운 앞의 0은 채우고 노란 글의 까닭을 남겨요.
  assert.deepEqual([p.phones[1].phone.number, p.phones[1].phone.pasted.doubts, p.phones[1].carrier], ['0234567', ['zero'], 'SKT']);
  assert.ok(p.infos.some((t) => t.includes('입고가는 개통실이')), p.infos.join('\n'));
  assert.equal(p.phones[0].phone.pasted.note, '급함');
});

test('pastePlan: 손님 정보는 폰의 모델 글과 비고에 안 남아요(초안에 저장되고 서버로 가는 칸이에요)', () => {
  const PRIVATE = '손님 정보로 보이는 글은 빼고 넣어요';
  const got = (text) => { const p = plan(text); return [...p.phones.map((dp) => [dp.phone.number, dp.phone.pasted.name_text, dp.phone.pasted.note]), p.infos.includes(PRIVATE)]; };
  const S26 = '갤럭시 S26 256 블랙';
  // 전화 · 주민번호 · 주소 · 계좌가 적힌 줄이면 그것과 곁의 이름을 빼고, 나머지 비고는 남겨요.
  assert.deepEqual(got('아이폰17 256 QW3RT5YU8P 김가상 서울시 가상구 가상로 12 101동 202호'), [['QW3RT5YU8P', '아이폰17 256', null], true]);
  assert.deepEqual(got('김가상 010-1234-5678 서울시 가상구 가상로 12 101동 202호 아이폰17 256 QW3RT5YU8P'), [['QW3RT5YU8P', '아이폰17 256', null], true]);
  assert.deepEqual(got('아이폰17 256 QW3RT5YU8P 김가상 010-1234-5678'), [['QW3RT5YU8P', '아이폰17 256', null], true]);
  assert.deepEqual(got(`${S26} 1234567 이가상 02-1234-5678 박스 찌그러짐`), [['1234567', S26, '박스 찌그러짐'], true]);
  assert.deepEqual(got(`${S26} 1234567 국민은행 123456-78-901234 이가상`), [['1234567', S26, null], true]);
  assert.deepEqual(got(`${S26}\t1234567\t김가상\t서울시 가상구 가상로 12 101동 202호`), [['1234567', S26, null], true]);
  // 점 · 물결 · 가운뎃점으로 잇거나 뒤를 가린 주민번호도 주민번호예요.
  for (const rrn of ['900101-1234567', '900101.1234567', '900101~1234567', '900101·1234567', '900101 . 1234567', '900101-1******', '900101-*******', '900101-●●●●●●●', '900101-1xxxxxx', '9001011******', '900101-1']) {
    assert.deepEqual(got(`${S26} 7654321 이가상 ${rrn}`), [['7654321', S26, null], true], rrn);
    // 그 속의 여섯 자리 · 일곱 자리를 폰 번호로 읽지 않아요.
    assert.deepEqual(plan(`${S26}\n이가상 ${rrn}\n7654321`).phones.map((dp) => dp.phone.number), ['7654321'], rrn);
    assert.deepEqual(pastedUnits(`이가상 ${rrn}\n7654321`, []).rows.map((r) => r.number), ['7654321'], rrn);
  }
  assert.deepEqual(got('김가상 010 - 1234 - 5678 아이폰17 QW3RT5YU8P'), [['QW3RT5YU8P', '아이폰17', null], true]);
  // 시트의 한 칸 안에 줄을 바꿔 적은 손님 정보도 그 줄 것이에요. 아래 줄의 비고는 그대로예요.
  assert.deepEqual(got(`모델\t일련번호\t비고\n${S26}\t1234567\t"김가상\n010-1234-5678\n가상구 가상로 12"\n${S26}\t7654321\t박스 찌그러짐`), [['1234567', S26, null], ['7654321', S26, '박스 찌그러짐'], true]);
  // 날짜와 번호를 이은 것은 폰 번호예요. 이름만 적은 비고는 손님 것인지 몰라서 그대로예요.
  assert.deepEqual(got(`${S26}\n261223.1234567`), [['1234567', S26, null], false]);
  assert.deepEqual(got(`${S26} 1234567 김가상 급함`), [['1234567', S26, '김가상 급함'], false]);
  assert.deepEqual(got(`${S26} 1234567 김가상 261223 급함`), [['1234567', S26, '김가상 급함'], false]);
  // 이름 곁에 태어난 날이 있으면 손님이에요. 전화 곁의 동네 · 물건 말은 이름이 아니라서 남아요.
  assert.deepEqual(got('김가상 900101 아이폰17 256 블랙 QW3RT5YU8P 급함'), [['QW3RT5YU8P', '아이폰17 256 블랙', '급함'], true]);
  for (const word of ['부천', '한정판', '박스만']) assert.deepEqual(got(`${S26} 1234567 ${word} 010-1234-5678`), [['1234567', S26, word], true]);
});

test('pastePlan: 전화 · 주민번호 곁의 이름은 띄어 썼거나 영문이어도 빼고, 이름인지 모르면 물어봐요', () => {
  const S26 = '갤럭시 S26 256 블랙';
  const got = (text) => { const { name_text: name, note } = plan(text).phones[0].phone.pasted; return [name, note]; };
  for (const name of ['김 가상', '이 가상', '남궁 가상', 'KIM GASANG', 'Kim Gasang', 'kim gasang', 'NGUYEN VAN A', 'Nguyen Van Anh', '응우옌반가상', '응우옌 반 가상', '팜 티 가상']) {
    for (const id of ['010-1234-5678', '900101-5234567', '02-1234-5678']) {
      for (const text of [`${S26} 7654321 ${name} ${id}`, `${S26} 7654321 ${id} ${name}`, `${name} ${id} ${S26} 7654321`, `${S26} 7654321 / ${name} / ${id}`, `${S26} 7654321 ${id}(${name})`]) assert.deepEqual(got(text), [S26, null], text);
      assert.deepEqual(got(`${S26} 7654321 박스 찌그러짐 ${name} ${id}`), [S26, '박스 찌그러짐'], `${name} ${id}`);
      assert.deepEqual(got(`모델\t일련번호\t비고\nSM-S942N_256G 블랙\t7654321\t박스 찌그러짐 ${name} ${id}`), ['SM-S942N_256G 블랙', '박스 찌그러짐'], `시트 ${name} ${id}`);
    }
  }
  // 이름과 전화 사이에 이름표나 '님' · 다른 말이 끼어도, 전화 대신 주소가 적혀 있어도 같아요.
  for (const text of ['김 가상 고객님 010-1234-5678', '김 가상님 010-1234-5678', '이름: 김 가상 연락처: 010-1234-5678', '이름 김솔 연락처 010-1234-5678', '김 가상 서울시 가상구 가상로 12', '국민은행 123456-78-901234 김 가상', '김 가상 900101']) {
    assert.ok(!/가상|김솔/.test(got(`${S26} 7654321 ${text}`).join()), `${text}: ${got(`${S26} 7654321 ${text}`)}`);
  }
  assert.deepEqual(got(`${S26} 7654321 010-1234-5678 급함 김 가상`), [S26, '급함']);
  // 두 글자 이름 · 물건 말로 끝나는 이름 · 영문 한 낱말은 이름인지 몰라서(부천 · 정품과 모양이 같아요) 남기고 물어봐요.
  for (const name of ['김솔', '김 솔', '김가형', 'GASANG']) {
    const p = plan(`${S26} 7654321 ${name} 010-1234-5678`);
    assert.ok([p.phones[0].phone.pasted.name_text, p.phones[0].phone.pasted.note].join(' ').includes(name), name);
    assert.deepEqual(p.warns, ['비고에 손님 이름이 있는 것 같아요(7654321). [글 고치기]로 지워 주세요'], name);
  }
  // 이름이 아닌 말은 그대로이고 묻지도 않아요. 전화가 없는 줄의 이름은 손님 것인지 몰라서 그대로예요.
  for (const word of ['급함', '새 박스', '박스 없음', '한정판']) {
    const p = plan(`${S26} 7654321 ${word} 010-1234-5678`);
    assert.deepEqual([p.phones[0].phone.pasted.name_text, p.phones[0].phone.pasted.note, p.warns], [S26, word, []], word);
  }
  assert.deepEqual(got('GALAXY S26 ULTRA 256 BLACK 7654321 010-1234-5678'), ['GALAXY S26 ULTRA 256 BLACK', null]);
  assert.deepEqual(got('갤럭시 S26 256 오닉스 블랙 010-1234-5678 7654321'), ['갤럭시 S26 256 오닉스 블랙', null]);
  assert.deepEqual(got('GALAXY S26 256 TITANIUM BLACK 010-1234-5678 7654321'), ['GALAXY S26 256 TITANIUM BLACK', null]);
  assert.deepEqual(got(`${S26} 7654321 김 가상 급함`), [S26, '김 가상 급함']);
});

test('주민번호는 앞뒤를 무엇으로 이어 적어도 폰 번호 · 비고가 되지 않고, 번호 찾기로도 안 나가요', () => {
  const PRIVATE = '손님 정보로 보이는 글은 빼고 넣어요';
  const S26 = '갤럭시 S26 256 블랙';
  const got = (text) => { const p = plan(text); return [...p.phones.map((dp) => [dp.phone.number, dp.phone.pasted.name_text, dp.phone.pasted.note]), p.infos.includes(PRIVATE)]; };
  const JOINS = ['', ' ', '-', ' - ', '- ', ' -', '--', ' -- ', 'ㅡ', ' ㅡ ', 'ㅡㅡ', '_', ' _ ', '.', '..', ' .. ', '~', '~~', '·', '+', '=', '  ', '   ', '/', ' / ', '//', ':', ' : ', ',', ', ', ';', '|', ' | ', '→', '(', ' (', ' 뒷자리 ', ' 뒤 ', ' 뒷자리: ', '\n뒷자리 '];
  for (const rrn of [...JOINS.map((join) => `900101${join}1234567`), '050101 / 3234567', '90.01.01-1234567', '1990.01.01-1234567', '19900101-1234567', '900101ㅡ1******', '900101 / 1******', '900101--*******', '900101ㅡ1', '주민번호 뒷자리 1234567']) {
    assert.deepEqual(got(`${S26} 7654321 이가상 ${rrn}`), [['7654321', S26, null], true], rrn);
    assert.deepEqual(plan(`이가상 ${rrn} 010-1234-5678\n${S26}\n7654321`).phones.map((dp) => dp.phone.number), ['7654321'], rrn);
    assert.deepEqual(pastedUnits(`이가상 ${rrn}\n7654321`, []).rows.map((r) => [r.number, r.warn]), [['7654321', '']], rrn);
    assert.deepEqual([askNumbers(`이가상 ${rrn}`).numbers, askNumbers(`이가상 ${rrn}`).dropped > 0], [[], true], rrn);
  }
  // 번호를 나열한 글이거나 들어온 날일 수도 있으면 말없이 빼지 않고 물어봐요. 번호 찾기는 묻지 않고 빼요(뺀 수를 말해요).
  const ASK = '주민번호일 수도 있어요. 폰 번호가 맞나요?';
  const asks = (text) => plan(text).phones.map((dp) => [dp.phone.number, doubtText(dp.phone)]);
  const day = `앞의 0이 빠진 것 같아 채웠어요 · ${ASK}`;
  assert.deepEqual(asks('7654321, 900101, 1234567'), [['7654321', ''], ['0900101', day], ['1234567', ASK]]);
  assert.deepEqual(asks('7654321  900101  1234567')[2], ['1234567', ASK]);
  assert.deepEqual(asks('이가상 90.01.01 1234567'), [['1234567', ASK]]);
  for (const mark of ['#', '*', '※', '▶']) assert.deepEqual(asks(`${S26} 900101 ${mark}1234567`), [['0900101', day], ['1234567', ASK]], mark);
  // 빗금은 칸을 나눈 것일 수도, 이어 적은 것일 수도 있어요: 노란 글과 함께 넣거나, 읽개가 빼면 뺐다고 말해요. 말없이는 안 돼요.
  for (const [text, no] of [[`${S26} / 7654321 / 이가상 / 900101 / 1234567 / SKT`, '1234567'], ['230501 / 3456789', '3456789']]) {
    const p = plan(text);
    const dp = p.phones.find((x) => x.phone.number === no);
    assert.ok(dp ? doubtText(dp.phone) === ASK : p.bad.length, text);
  }
  assert.deepEqual(pastedUnits('7654321, 900101, 1234567', []).rows.map((r) => [r.number, r.warn]), [['7654321', ''], ['0900101', day], ['1234567', ASK]]);
  assert.deepEqual(askNumbers('7654321, 900101, 1234567'), { numbers: ['7654321'], dropped: 2, unsure: 1 });
  // 태어난 해와 뒷자리의 첫 숫자가 안 맞거나 요즘 날짜 곁이면 주민번호가 아니라 폰 번호예요. 요즘 날짜는 무엇으로 이어도 떼어서 읽어요.
  assert.deepEqual(asks('230501/1234567'), [['0230501', '앞의 0이 빠진 것 같아 채웠어요'], ['1234567', '']]);
  for (const join of ['/', ' / ', ' ', '  ', '.', 'ㅡ', '_', '--', '~']) assert.deepEqual([asks(`${S26}\n261223${join}1234567`), askNumbers(`261223${join}1234567`).numbers], [[['1234567', '']], ['1234567']], join);
});

test('주민번호의 앞뒤 사이에 말을 적은 것은 빼고, 줄 · 탭으로 나눠 적은 것은 손님의 이름이나 전화가 같이 있을 때만 물어봐요', () => {
  const PRIVATE = '손님 정보로 보이는 글은 빼고 넣어요';
  const ASK = '주민번호일 수도 있어요. 폰 번호가 맞나요?';
  const S26 = '갤럭시 S26 256 블랙';
  const got = (text) => { const p = plan(text); return [...p.phones.map((dp) => [dp.phone.number, dp.phone.pasted.name_text, dp.phone.pasted.note]), p.infos.includes(PRIVATE)]; };
  const asks = (text) => plan(text).phones.map((dp) => [dp.phone.number, dp.phone.pasted.doubts.includes('rrn')]);
  const units = (text) => pastedUnits(text, []).rows.map((r) => [r.number, r.warn.includes(ASK)]);
  // 말로 이은 것은 하나로 이어 적은 것과 같아요: 폰도 비고도 아니고, 곁의 이름도 같이 빼요.
  for (const rrn of [
    '90년 1월 1일 1234567', '90년 1월 1일-1234567', '1990년 01월 01일 1234567', '90년1월1일생 1234567', '10년 3월 4일 3234567', '900101생 1234567', '900101생-1234567', '900101생/1234567', '19900101생 1234567', '90.01.01생 1234567', '90.1.1생 1234567',
    '900101 남 1234567', '900101(남) 1234567', '900101 남자 1234567', '900101 여 2234567', '900101 (여성) 2234567', '900101생(남) 1234567', '900101생, 남, 1234567', '900101 (뒤) 1234567', '200101 (뒤) 3234567', '900101 (뒷자리) 1234567',
    '900101생 뒷자리 1234567', '900101 뒤에는 1234567', '900101 뒷번호는 1234567', '230501생 3456789',
  ]) {
    assert.deepEqual(got(`${S26} 7654321 이가상 ${rrn}`), [['7654321', S26, null], true], rrn);
    for (const text of [`이가상 ${rrn} 010-1234-5678\n${S26}\n7654321`, `이가상\n${rrn}\n010-1234-5678\n${S26}\n7654321`]) {
      assert.deepEqual(got(text), [['7654321', S26, null], true], text);
      assert.deepEqual([units(text), askNumbers(text).numbers], [[['7654321', false]], ['7654321']], text);
    }
    assert.deepEqual([askNumbers(`이가상 ${rrn}`).numbers, askNumbers(`이가상 ${rrn}`).dropped > 0, units(rrn)], [[], true, []], rrn);
  }
  // 뒷자리라고 적은 것은 앞자리가 없거나 쌍점 · 7자리 · 조사를 섞어 적어도 같아요.
  for (const rrn of ['주민번호: 뒷자리 1234567', '주민번호 : 뒷자리 : 1234567', '주민번호: 뒤7자리 1234567', '주민번호 뒤 7자리 1234567', '주민번호 뒷자리는 1234567', '주민번호: (뒷자리) 1234567', '주민등록번호: 뒷번호 1234567', '900101 뒤7자리 1234567', '900101 뒤 일곱자리 1234567', '900101 뒷자리가 1234567', '900101 뒷자리는 1234567', '900101, 뒷자리: 1234567']) {
    assert.deepEqual(got(`${S26} 7654321\n${rrn}`).slice(0, -1).map((r) => r[0]), ['7654321'], rrn);
    for (const text of [rrn, `이름: 김가상\n${rrn}\n연락처: 010-1234-5678`]) {
      assert.deepEqual([units(text), askNumbers(text).numbers, askNumbers(text).dropped > 0], [[], [], true], text);
      assert.deepEqual(serialPaste(text, 2026), { value: '', note: '이 글에서 일련번호를 못 찾았어요(갤럭시 7자리 숫자, 아이폰 10자리)' }, text);
      assert.deepEqual(serialPaste(`${text}\n일련번호: 7654321`, 2026), { value: '7654321', note: '' }, text);
    }
  }
  // 줄이나 탭으로 나눠 적은 것(띄어 적은 생일도)은 폰 번호를 나열한 것일 수도 있어서 안 빼요. 손님의 이름이나 전화가 적혀 있으면 물어보고, 번호 찾기는 서버에 안 물어요.
  for (const rrn of ['900101\n1234567', '900101-\n1234567', '900101 \n 1234567', '900101\n\n1234567', '900101생\n1234567', '90년 1월 1일\n1234567', '900101\t1234567', '900101\t\t1234567', '90 01 01 1234567', '90/01/01 1234567', '200101\n3234567']) {
    const no = rrn.slice(-7);
    for (const text of [`김가상\n${rrn}\n010-1234-5678`, `이름: 김가상\n주민번호: ${rrn}`, `${rrn}\n010-1234-5678`, `김가상\n${rrn}`]) {
      for (const [n, asked] of [...asks(text), ...units(text)]) assert.ok(asked, `${text}: ${n}을 안 물어봐요`);
      assert.deepEqual([askNumbers(text).numbers, askNumbers(text).dropped > 0], [[], true], text);
    }
    assert.ok(asks(`김가상\n${rrn}\n${S26}\n7654321`).some(([n, asked]) => n === '7654321' && !asked), `${rrn}: 진짜 폰까지 물어봐요`);
    // 손님이 없는 글은 지금과 같아요.
    if (rrn.includes('\n')) assert.deepEqual([asks(`${S26}\n${rrn}`).filter(([, asked]) => asked), askNumbers(`${S26}\n${rrn}`).numbers.includes(no)], [[], true], rrn);
  }
  // 요즘 날짜(24 ~ 29년)와 뒷자리의 첫 숫자가 안 맞는 것은 들어온 날과 폰 번호예요. 20 ~ 23년은 말만으로는 몰라서 물어봐요.
  for (const text of [`${S26}\n25년 12월 1일 3234567`, `${S26}\n(25.09.01) 3234567`, `${S26}\n251201 (뒤) 3234567`, `${S26}\n90년 1월 1일 3234567`, `김가상 010-1234-5678\n251201\n3234567`, `김가상 010-1234-5678\n900101\n3234567`]) {
    assert.ok(asks(text).some(([n, asked]) => n === '3234567' && !asked), text);
    assert.ok(askNumbers(text).numbers.includes('3234567'), text);
  }
  assert.deepEqual([asks(`김가상 010-1234-5678\n23년 5월 1일 3456789`), askNumbers('김가상 23년 5월 1일 3456789').numbers], [[['3456789', true]], []]);
  // 손님이 없는 재고 글이에요. '갤럭시'를 '○○시'로 보면 '갤럭시 폴드 가상구 가상동 12'가 주소가 되고, 곁의 거래처 사람이 손님이 돼요.
  for (const text of ['박새봄 갤럭시 폴드 가상구 가상동 12\n230501\n3456789', '박새봄 갤럭시 폴드 가상구 가상동 12\t230501\t3456789']) assert.deepEqual([askNumbers(text).numbers, askNumbers(text).unsure], [['3456789'], 0], text);
  // 시트에서 머리글이 일련번호인 칸은 옆 칸이 날짜여도 폰 번호예요.
  const sheet = '입고일\t일련번호\t손님\n200305\t3456789\t김가상 010-1234-5678';
  assert.deepEqual([asks(sheet), askNumbers(sheet).numbers.includes('3456789')], [[['3456789', false]], true]);
});

test('주민번호의 뒤를 가린 것과 날짜 뒤에 기호를 붙인 폰 번호를 헷갈리지 않아요', () => {
  const S26 = '갤럭시 S26 256 블랙';
  for (const text of ['251223 #1234567', '251223 *1234567*', '251223 ※1234567', '251223 # 1234567', '251223-#1234567', '입고 251223 #1234567']) {
    const p = plan(`${S26} ${text}`);
    assert.deepEqual([p.phones.map((dp) => dp.phone.number), p.infos], [['1234567'], []], text);
    assert.deepEqual([pastedUnits(text, []).rows.map((r) => r.number), askNumbers(text).numbers], [['1234567'], ['1234567']], text);
  }
  // 요즘 날짜가 아니어도, 숫자 일곱 자리가 온전하거나 가림 글자가 하나뿐이면 가린 것이 아니에요.
  assert.ok(plan(`${S26} 230501 #1234567`).phones.some((dp) => dp.phone.number === '1234567'));
  for (const rrn of ['900101-1******', '900101 *******', '900101-12*****', '9001011●●●●●●']) assert.deepEqual(plan(`${S26} 7654321 ${rrn}`).phones.map((dp) => [dp.phone.number, dp.phone.pasted.note]), [['7654321', null]], rrn);
});

test('pastePlan: 비고와 모델 글에 적힌 금액은 빼고 넣어요(직원에게 보이면 안 돼요)', () => {
  const PRICE = '글에 적힌 금액은 빼고 넣어요';
  const S26 = 'SM-S942N_256G 블랙';
  const note = (text) => { const p = plan(`모델\t일련번호\t비고\n${S26}\t1234567\t${text}`); return [p.phones[0].phone.pasted.note, p.infos.includes(PRICE)]; };
  for (const price of ['1,155,000', '1,155,000원', '₩1,155,000', '1155000', '550000', '115.5', '98.7', '115만', '115.5만원', '115만5천', '115만 5천원', '115만5000원', '39,000원', '5천원', '85+15', '매입 1155', '매입가 115', '도매 115.5']) {
    assert.equal(note(price)[0], null, price);
    assert.equal(note(`박스 찌그러짐 ${price}`)[0], '박스 찌그러짐', price);
  }
  for (const price of ['1,155,000', '115.5', '115만5천']) assert.equal(note(`박스 찌그러짐 ${price}`)[1], true, price);
  for (const other of ['12.23 입고', '2026.12.23 도착', '배터리 98.5%', '배터리 98%', '교품 7654321', '3번 박스', '12.9인치', 'iOS 26.1', '256만 남음', '101동 2층', '3개월 유지', '총 3대 중 1대', '공시 6개월', '할부 24개월', '도매 30대', '가격 확인', '갤럭시 버즈 3+1', '16+256 교환']) assert.deepEqual(note(other), [other, false], other);
  // 카톡 한 줄에 적은 것도 같아요. 모델 글에 붙어도 빼요.
  const line = (text) => { const p = plan(text).phones[0].phone.pasted; return [p.name_text, p.note]; };
  assert.deepEqual(line('갤럭시 S26 256 블랙 1234567 115.5'), ['갤럭시 S26 256 블랙', null]);
  assert.deepEqual(line('갤럭시 S26 256 115.5 1234567'), ['갤럭시 S26 256', null]);
  // 한글로 적은 금액은 못 빼서 지워 달라고 해요.
  assert.deepEqual(note('백십오만원'), ['백십오만원', false]);
  assert.ok(plan(`모델\t일련번호\t비고\n${S26}\t1234567\t백십오만원`).warns.includes('비고에 금액이 있는 것 같아요(1234567). [글 고치기]로 지워 주세요'));
});

test('pastePlan: 갤럭시 줄의 비고를 주소로 잘못 보고 빼지 않아요', () => {
  // '갤럭시 … 배터리 98'은 '○○시 … ○○리 98'이라는 주소와 모양이 같아요
  for (const note of ['배터리 98', '배터리98', '오른쪽 모서리 3', '화면 3줄 긁힘', '강남점 1층', '추가 3']) {
    for (const [text, want] of [[`갤럭시 S26 256 블랙 1234567 ${note}`, note], [`갤럭시 S26 256 블랙 1234567 ${note} 김가상 010-1234-5678`, note]]) {
      assert.equal(plan(text).phones[0].phone.pasted.note, want, text);
    }
    assert.deepEqual(plan(`갤럭시 S26 256 블랙 1234567 ${note}`).infos, [], note);
  }
  // 진짜 주소는 그대로 빼요.
  for (const addr of ['서울시 강남구 테헤란로 12', '가상시 가상동 123-4', '경기 성남시 분당구 정자로 7 101동 202호']) assert.equal(plan(`갤럭시 S26 256 블랙 1234567 ${addr}`).phones[0].phone.pasted.note, null, addr);
});

test('pastePlan: 도매가를 뜻하는 말과 뒤에 붙은 말이 무엇이어도 금액이 비고에 안 남아요. 날짜는 남아요', () => {
  const PRICE = '글에 적힌 금액은 빼고 넣어요';
  const ASK = '비고에 금액이 있는 것 같아요(1234567). [글 고치기]로 지워 주세요';
  const S26 = 'SM-S942N_256G 블랙';
  const sheet = (note) => plan(`모델\t일련번호\t비고\n${S26}\t1234567\t${note}`);
  const kakao = (note) => plan(`갤럭시 S26 256 블랙 1234567 ${note}`);
  const got = (p) => [p.phones[0].phone.pasted.name_text, p.phones[0].phone.pasted.note, p.infos, p.warns];
  // 읽개가 먼저 뺀 금액은 뺐다는 말이 없어요.
  const cut = (text, note) => { const [name, left, infos, warns] = got(sheet(text)); assert.deepEqual([name, left, infos.filter((i) => i !== PRICE), warns], [S26, note, [], []], text); };
  for (const word of ['공급가', '공급가액', '공급대가', '입금가', '납품가', '정산가', '넘김가', '넘김', '계산서', '세금계산서', '매입', '매출가', '현금', '결제', '대금', '부가세 포함', '리베이트', '실입금']) {
    for (const price of [' 105', ': 105', '105', ' 1155', ' 115.5', ' 1,155,000원', ' 115만 5천원', ' 105/130']) {
      cut(`박스 찌그러짐 ${word}${price}`, '박스 찌그러짐');
      assert.ok(!/\d/.test(got(kakao(word + price))[1] || ''), `카톡 ${word}${price}: ${got(kakao(word + price))[1]}`);
    }
  }
  assert.deepEqual(got(sheet('박스 찌그러짐 넘김 105')), [S26, '박스 찌그러짐', [PRICE], []]);
  assert.deepEqual([...got(kakao('공급가 105')).slice(0, 2), kakao('공급가 105').infos.filter((i) => i !== PRICE)], ['갤럭시 S26 256 블랙', null, []]); // 주소로 잘못 보지 않아요
  for (const price of ['115.5', '1,155,000', '115만', '매입 115', '1155천']) for (const word of ['개봉', '개통용', '대리점', '일시불', '번호이동', '회수', '분할', '차액']) cut(`${price} ${word}`, word);
  cut('매입115/판매130', null);
  cut('정산금 105 매입금액 1155', null);
  // 한글로 적었거나 뒤의 말로만 금액인 줄 아는 것은 지워 달라고 해요.
  for (const ask of ['백십오만오천원', '백십오만 오천원', '백십오만오천', '백만원', '백십오만원에 매입', '105에 드려요', '105에 넘김', '115에 매입']) assert.ok(sheet(ask).warns.includes(ASK), ask);
  // 금액이 아닌 것은 그대로예요: 년.월, 돈 말 뒤의 날짜, 만료 · 만기 · 천안.
  assert.deepEqual(plan('모델\t일련번호\nSM-S942N_256G 블랙 백십오만원\t1234567').warns, ['모델 글에 금액이 있는 것 같아요(1234567). [글 고치기]로 지워 주세요']);
  for (const other of ['보증 26.03까지', '보증 26.3까지', '제조 25.12', '제조 23.05', '유통기한 26.12', '26.03 만료', '26.03 만기', '배터리 98 만족', '115 천안점', '매입 12/23', '입금 12.23', '결제 2026-12-23', '정산 25.12.23', '입금 251223', '정산 12월', '결제 3건', '현금 완료', '결제 7654321', '이만 원하시면', '이만 보내요']) {
    assert.deepEqual(got(sheet(other)).slice(1), [other, [], []], other);
  }
  assert.equal(got(sheet('매입 26.03'))[1], null); // 돈 말이 있으면 년.월이 아니에요
});

test('pastePlan: 띄어 쓴 번호를 말없이 버리지 않아요', () => {
  const S26 = '갤럭시 S26 256 블랙';
  const JOIN = '한 번호면 띄지 말고 붙여 써 주세요';
  const got = (text) => { const p = plan(text); return [p.phones.map((dp) => dp.phone.number).join(' '), ...p.bad.map((b) => `${b.text} · ${b.why}`)]; };
  assert.deepEqual(got(`${S26} 3대\n1234567\n765 4321\n345 6789`), ['1234567', `765 4321 · ${JOIN}`, `345 6789 · ${JOIN}`]);
  assert.deepEqual(got(`${S26}\n1. 1234567\n2. 7654 321`), ['1234567', `7654 321 · ${JOIN}`]);
  assert.deepEqual(got(`${S26} 1234567\n${S26} 765 4321`), ['1234567', `765 4321 · ${JOIN}`]);
  assert.deepEqual(got(`${S26}\n1234567, 765 4321 / 345-6789`), ['1234567', `765 4321 · 345-6789 · ${JOIN}`]);
  assert.deepEqual(got(`${S26}\n1234567 765 4321`), ['1234567', `765 4321 · ${JOIN}`]);
  assert.deepEqual(got(`${S26}\n123-4567`), ['', `123-4567 · ${JOIN}`]);
  assert.deepEqual(got('765 4321'), ['', `765 4321 · ${JOIN}`]);
  // 같은 번호를 붙여서도 적었거나, 전화 · 용량 · 날짜 · 송장이면 아니에요. 자릿수가 다른 것은 지금처럼이에요.
  for (const more of ['765 4321\n7654321', '문의 010 123 4567', '갤럭시 S26 블랙 256 1155', '3456789 256 1155', '3456789 010 1234 5678', '2026 12 23', '송장 1234 5678 9012', '1234 5678 9012']) assert.ok(!got(`${S26} 1234567\n${more}`).some((t) => t.includes(JOIN)), more);
  assert.deepEqual(got(`${S26}\n12345678`), ['', '12345678 · 자릿수가 달라요']);
});

test('pastePlan: 창의 칸에 손으로 치거나 고친 번호는 직접 친 번호예요(한 번 더 치기 · 라벨 사진 규칙이 걸려요)', () => {
  const src = (text, pasted) => plan(text, emptyDraft(), { pasted }).phones.map((dp) => [dp.phone.number, dp.phone.source, doubtText(dp.phone)]);
  const typed = (n, more = '') => [n, '직접', `직접 친 번호예요. 한 번 더 봐 주세요${more}`];
  const pasted = (n, doubt = '') => [n, '붙임', doubt];
  assert.deepEqual(src('1234567\n7654321', '1234567'), [pasted('1234567'), typed('7654321')]);
  assert.deepEqual(src('1234567', ''), [typed('1234567')]);
  // 붙인 글의 번호를 고친 것도 친 번호예요(자릿수가 많던 것에서 하나를 지운 것도요).
  assert.deepEqual(src('1234567\n7654321', '1234576\n7654321'), [typed('1234567'), pasted('7654321')]);
  assert.deepEqual(src('1234567', '12345678'), [typed('1234567')]);
  // 번호는 그대로고 다른 글이나 빈칸만 고쳤으면 붙인 번호예요. 채운 0 · 소문자도 같아요.
  assert.deepEqual(src('SM-S942N_256G 1234567', 'SM-S942N_256G 1234567 판매'), [pasted('1234567')]);
  assert.deepEqual(src('7654321', '765 4321'), [pasted('7654321')]);
  for (const spaced of ['QW3RT 5YU8P', 'QW3 RT5-YU8P', 'qw3rt - 5yu8p', '아이폰17 QW3RT 5YU8P 급함']) assert.deepEqual(src('QW3RT5YU8P', spaced), [pasted('QW3RT5YU8P')], spaced);
  // 이은 조각이 그 번호와 똑같을 때만이에요: 다른 번호의 조각이나 두 줄을 이은 것은 친 번호예요.
  for (const [now, was] of [['QW3RT5YU8P', 'QW3RT 5YU8PX'], ['QW3RT5YU8P', 'AQW3RT 5YU8P'], ['QW3RT5YU8P', 'QW3RT\n5YU8P'], ['1234567', '1234 5678'], ['1234567', '01234 567']]) assert.deepEqual(src(now, was), [typed(now)], was);
  assert.deepEqual(src('SM-S942N_256G\n234567', 'SM-S942N_256G\n234567\n'), [pasted('0234567', '앞의 0이 빠진 것 같아 채웠어요')]);
  assert.deepEqual(src('아이폰17\nqw3rt5yu8p', '아이폰17 \nqw3rt5yu8p'), [pasted('QW3RT5YU8P')]);
  // 고치지 않은 글이면 모두 붙인 번호예요.
  assert.deepEqual(plan('1234567').phones[0].phone.source, '붙임');
  // 되돌리면 친 번호도 빠져요. 그 뒤에 라벨을 찍은 것은 남아요.
  const d = emptyDraft();
  const undo = applyPaste(d, plan('1234567\n7654321\n0000005', d, { pasted: '1234567' }), 1);
  d.phones[2].phone.photo = '/x/label-1.jpg';
  assert.equal(undoPaste(d, undo).gone, 2);
  assert.deepEqual(d.phones.map((dp) => dp.phone.number), ['0000005']);
});

test('pastePlan: 그림 글자가 자르는 자리에 걸려도 반쪽이 남지 않아요(반쪽이 있으면 초안을 저장하지 못해요)', () => {
  const half = /[\ud800-\udfff]/u;
  const sheet = (name, note, supplier = '') => plan(`거래처\t모델\t일련번호\t비고\n${supplier}\t${name}\t1234567\t${note}`);
  for (const p of [
    sheet('SM-S942N_256G', `${'가'.repeat(199)}\u{1F4F1}끝`),
    sheet(`${'가'.repeat(59)}\u{1F4F1}끝`, '급함'),
    sheet('SM-S942N_256G', '급함\ud83d 확인'), // 복사한 글에 이미 반쪽만 있을 때
    sheet('SM-S942N_256G', '급함', `${'가'.repeat(59)}\u{1F4F1}끝`),
  ]) {
    assert.equal(p.phones.length, 1);
    assert.ok(![p.phones[0].phone.pasted.name_text, p.phones[0].phone.pasted.note, p.supplier || ''].some((t) => half.test(t)), JSON.stringify([p.phones[0].phone.pasted, p.supplier]));
  }
  // 온전한 그림 글자는 한 글자로 세어 그대로 둬요(서버도 글자로 세요).
  assert.equal(sheet(`${'가'.repeat(59)}\u{1F4F1}끝`, '급함').phones[0].phone.pasted.name_text, `${'가'.repeat(59)}\u{1F4F1}`);
  assert.equal(sheet('SM-S942N_256G', '급함\ud83d 확인').phones[0].phone.pasted.note, '급함 확인');
});

test('pastePlan: 이미 목록에 있는 번호는 건너뛰고 몇 대인지 말해요', () => {
  const had = [{ phone: { brand: '갤럭시', number: '1234567', source: '자동' }, carrier: 'KT' }];
  const p = plan('1234567\n7654321\n7654321', emptyDraft({ phones: had, supplier_id: 5, declared_count: 5, carrier: 'KT', carrier_by: 'hand' }));
  assert.equal(p.title, '2대를 읽었어요');
  assert.deepEqual(brief(p), [['갤럭시', '7654321', null, 'KT', 'hand']]);
  assert.equal(p.skipped, 1);
  assert.deepEqual(p.fills, {}, '사람이 적은 대수 · 고른 거래처 · 통신사는 그대로');
  assert.deepEqual(p.infos, ['이미 목록에 있는 1대는 건너뛰어요', '같은 번호가 1번 더 있어서 한 번만 넣어요']);
  const none = plan('1234567', emptyDraft({ phones: had, supplier_id: 5, declared_count: 5 }));
  assert.deepEqual([none.canPut, none.phones.length, none.infos[0]], [false, 0, '모두 이미 목록에 있어요']);
});

// 박스를 먼저 찍고 거래처의 카톡 글을 뒤에 붙이면, 글에 적힌 통신사 · 모델 · 비고가 말없이 버려지고 [넣기]도 안 나왔어요(마지막 확인 LASTAPP-1).
test('pastePlan: 이미 찍은 폰에도 글에 적힌 통신사 · 모델 이름 · 비고 · 불량을 더해요. 붙이고 나서 찍은 것과 같아요', () => {
  const box = (number, o = {}) => ({ phone: { brand: '갤럭시', number, source: '자동' }, carrier: 'SKT', carrier_by: 'supplier', defect: false, ...o });
  const TALK = 'S26 256 블랙\n1234567 KT\n7654321 KT\n0000005 박스 찌그러짐';
  const d = emptyDraft({ supplier_id: 4, carrier: 'SKT', carrier_by: 'supplier', declared_count: 3, phones: ['1234567', '7654321', '0000005'].map((n) => box(n)) });
  const was = JSON.stringify(d);
  const p = plan(TALK, d);
  assert.deepEqual([p.title, p.phones, p.skipped, p.canPut, p.warns], ['3대를 읽었어요', [], 3, true, []]);
  assert.deepEqual(p.infos, ['이미 목록에 있는 3대에 글의 내용을 더해요(모델 이름 · 통신사 · 비고)']);
  assert.deepEqual(planRows(p), [
    { number: '1234567', text: '목록에 있는 폰 · S26 256 블랙 · KT', warn: '' },
    { number: '7654321', text: '목록에 있는 폰 · S26 256 블랙 · KT', warn: '' },
    { number: '0000005', text: '목록에 있는 폰 · S26 256 블랙 · 비고 박스 찌그러짐', warn: '' },
  ]);
  assert.equal(JSON.stringify(d), was, '[넣기]를 누르기 전에는 초안을 안 바꿔요');
  const undo = applyPaste(d, p, 9);
  assert.equal(pastedText(p), '이미 있던 3대에 글의 내용을 더했어요');
  assert.deepEqual(d.phones.map((dp) => [dp.carrier, dp.carrier_by, dp.phone.source, dp.phone.pasted]), [
    ['KT', 'text', '자동', { name_text: 'S26 256 블랙', note: null, doubts: [] }],
    ['KT', 'text', '자동', { name_text: 'S26 256 블랙', note: null, doubts: [] }],
    ['SKT', 'supplier', '자동', { name_text: 'S26 256 블랙', note: '박스 찌그러짐', doubts: [] }],
  ]);
  assert.deepEqual([d.declared_count, d.created_at], [3, 1]);
  // 같은 글을 또 붙이면 더할 것이 없어요
  const again = plan(TALK, d);
  assert.deepEqual([again.canPut, again.infos, planRows(again)], [false, ['모두 이미 목록에 있어요'], []]);
  // 되돌리면 찍은 폰은 남고 더한 글만 빠져요. 그 뒤에 사람이 고친 통신사는 그대로예요
  assert.deepEqual([pastedLeft(d, undo).length, marksLeft(d, undo).length], [0, 3]);
  Object.assign(d.phones[1], { carrier: 'LG U+', carrier_by: 'hand' });
  assert.equal(marksLeft(d, undo).length, 2);
  assert.deepEqual(undoPaste(d, undo), { gone: 0, kept: {} });
  assert.deepEqual(d.phones.map((dp) => [dp.carrier, dp.carrier_by, !!dp.phone.pasted]), [['SKT', 'supplier', false], ['LG U+', 'hand', true], ['SKT', 'supplier', false]]);
});

test('pastePlan: 찍은 폰의 통신사는 저절로 채운 것과 이 입고를 따라간 것만 글대로 바꿔요. 상자가 자급제이거나 따로 고른 폰은 두고 말해요', () => {
  const box = (number, carrier, carrier_by, o = {}) => ({ phone: { brand: '갤럭시', number, source: '자동', ...o }, carrier, carrier_by, defect: false });
  const at = (phones, head = {}) => plan(phones.map((dp) => `${dp.phone.number} KT`).join('\n'), emptyDraft({ supplier_id: 5, declared_count: 9, phones, ...head }));
  const set = (p) => p.marks.map((m) => [m.number, m.set.carrier]);
  // 모름 · 모델로 짐작 · 거래처의 것
  const loose = at([box('1234567', 'unknown', null), box('7654321', 'SKT', 'model'), box('0000005', 'SKT', 'supplier'), box('0000006', 'KT', 'supplier')]);
  assert.deepEqual([set(loose), loose.warns], [[['1234567', 'KT'], ['7654321', 'KT'], ['0000005', 'KT']], []]);
  // 이 입고의 통신사로 SKT를 골라 찍은 폰은 글에 적힌 것으로 바꾸고 말해요(글을 먼저 붙인 때와 같아요)
  const head = at([box('1234567', 'SKT', 'hand')], { carrier: 'SKT', carrier_by: 'hand' });
  assert.deepEqual([set(head), head.warns], [[['1234567', 'KT']], ['글에 적힌 통신사로 넣는 폰이 있어요: KT 1대(고른 통신사는 SKT)']]);
  // 상자가 자급제 · 그 폰만 따로 고른 것 · 앞의 글에 적혔던 것
  const kept = at([box('1234567', '자급제', 'label', { self_dist: true }), box('7654321', 'LG U+', 'hand'), box('0000005', 'SKT', 'text'), box('0000006', 'KT', 'hand')], { carrier: 'SKT', carrier_by: 'hand' });
  assert.deepEqual([set(kept), kept.canPut, kept.infos], [[], false, ['모두 이미 목록에 있어요']]);
  assert.deepEqual(kept.warns, ['통신사가 글과 다른 폰이 3대 있어요. 그대로 뒀어요: 1234567(글에는 KT) · 7654321(글에는 KT) · 0000005(글에는 KT)']);
});

test('pastePlan: 새 폰과 찍은 폰이 섞인 글이면 둘 다 넣고, 되돌리면 둘 다 처음으로 돌아가요. 적혀 있던 모델 글 · 비고는 안 덮어요', () => {
  const first = { phone: { brand: '갤럭시', number: '1234567', source: '붙임', pasted: { name_text: 'S26 256 블랙', note: null, doubts: ['above'] } }, carrier: 'SKT', carrier_by: 'supplier', defect: false };
  const d = emptyDraft({ supplier_id: 4, carrier: 'SKT', carrier_by: 'supplier', declared_count: 1, count_auto: true, phones: [structuredClone(first)] });
  const p = plan('일련번호\t모델\t상태\t비고\n1234567\tS26 울트라 256\t불량\t화면 줄\n7654321\tS26 256 블랙\t\t', d);
  assert.deepEqual(p.infos, ['이미 목록에 있는 1대에 글의 내용을 더해요(비고 · 불량)']);
  assert.equal(pastedText(p), '1대를 넣었어요 · 이미 있던 1대에 글의 내용을 더했어요');
  const undo = applyPaste(d, p, 9);
  assert.deepEqual([d.phones[0].phone.pasted, d.phones[0].defect], [{ name_text: 'S26 256 블랙', note: '화면 줄', doubts: ['above'] }, true]);
  assert.equal(undoPaste(d, undo).gone, 1);
  assert.deepEqual(d.phones, [first]);
  // 이어 붙인 글이 찍은 폰에 더하기만 했으면 [되돌리기] 하나로 앞의 것까지 같이 돌려요
  const e = emptyDraft({ phones: [{ phone: { brand: '갤럭시', number: '0000005', source: '자동' }, carrier: 'unknown', carrier_by: null, defect: false }] });
  const one = applyPaste(e, plan('7654321', e), 1);
  const both = joinUndo(one, applyPaste(e, plan('0000005 S26 256 블랙', e), 2));
  assert.deepEqual([both.keys.length, both.marks.length, undoPaste(e, both).gone, e.phones.length, e.phones[0].phone.pasted], [1, 1, 1, 1, undefined]);
});

test('pastePlan: 거래처는 비어 있고 글에 하나뿐이고 목록에 있을 때만 채워요', () => {
  const row = (supplier, number) => `${supplier}\tSM-S942N_256G\t${number}`;
  const sheet = (...rows) => ['거래처\t모델\t일련번호', ...rows].join('\n');
  // 빈칸이 달라도 같은 이름이에요. 기본 통신사가 없는 거래처면 통신사는 모름 그대로예요.
  const two = plan(sheet(row('가상부가2', '1234567')));
  assert.deepEqual([two.fills.supplier_id, two.fills.carrier, two.warns], [5, undefined, []]);
  // 목록에 없는 이름은 넣지 않고 알려요([목록에 없어요]를 누르면 이 이름이 적혀 있어요).
  const none = plan(sheet(row('가상부가9', '1234567')));
  assert.deepEqual([none.fills.supplier_id, none.supplier], [undefined, '가상부가9']);
  assert.deepEqual(none.warns, ["거래처 '가상부가9'은(는) 목록에 없어요. 거래처를 골라 주세요"]);
  // 둘이면 고르지 않아요.
  const both = plan(sheet(row('가상부가1', '1234567'), row('가상부가2', '7654321')));
  assert.equal(both.fills.supplier_id, undefined);
  assert.deepEqual(both.warns, ['글에 거래처가 2곳이에요(가상부가1 · 가상부가2). 한 입고에는 한 거래처만 넣어요. 거래처마다 나눠서 붙여 주세요']);
  assert.deepEqual(both.phones.map((dp) => dp.said), [undefined, undefined], '초안에 없는 칸을 더하지 않아요');
  // 고른 거래처와 다르면 바꾸지 않고 알려요. 같으면 말이 없어요.
  const other = plan(sheet(row('가상부가2', '1234567')), emptyDraft({ supplier_id: 4 }));
  assert.equal(other.fills.supplier_id, undefined);
  assert.deepEqual(other.warns, ['거래처가 달라요: 글에는 가상부가2, 고른 것은 가상부가1. 고른 대로 넣어요']);
  assert.deepEqual(plan(sheet(row('가상부가1', '1234567')), emptyDraft({ supplier_id: 4 })).warns, []);
  // 목록을 아직 못 받았으면 목록에 없다고 하지 않아요.
  const wait = pastePlan(sheet(row('가상부가1', '1234567')), emptyDraft(), { lists: null, defaultOf: () => null, here: null });
  assert.deepEqual([wait.fills.supplier_id, wait.warns], [undefined, ['거래처 · 통신사 목록을 아직 못 받아서 글에 적힌 것은 안 넣었어요: 가상부가1']]);
  // 카톡 글의 거래처 이름은 목록이 있어야 알아봐요: 못 알아본 것이 있을 수 있다고 말해요. 번호뿐인 글이면 말할 것이 없어요.
  const blind = (text) => pastePlan(text, emptyDraft(), { lists: null, defaultOf: () => null, here: null }).warns;
  assert.deepEqual(blind('가상부가1\n1234567'), ['거래처 · 통신사 목록을 아직 못 받아서 글에 적힌 것은 안 넣었어요']);
  assert.deepEqual(blind('1234567\nQW3RT5YU8P'), []);
});

test('pastePlan: 목록에 없는 거래처가 폰들 사이의 제목 줄에 적혔으면, 그 아래 폰을 어느 거래처 것으로 읽었는지 말해요', () => {
  const two = (line) => plan(`가상부가1\n1234567\n\n${line}\n7654321`);
  const p = two('누리통신 2대');
  assert.deepEqual(p.warns, ["글에 적힌 '누리통신'은(는) 거래처 목록에 없어요. 그 아래 폰은 가상부가1 것으로 읽었어요. 다르면 나눠서 붙여 주세요"]);
  assert.deepEqual([p.fills.supplier_id, p.phones.length], [4, 2]);
  for (const line of ['확인 부탁드립니다', '담당 김시험', 'SK텔레콤', '가상부가1']) assert.deepEqual(two(line).warns, [], line);
});

test('pastePlan: 통신사는 글에 적힌 것 → 고른 것 → 거래처의 것 차례예요', () => {
  const sheet = (...cs) => ['일련번호\t통신사', ...cs.map((c, i) => `${1234567 + i}\t${c}`)].join('\n');
  const by = (p) => p.phones.map((dp) => `${dp.carrier}/${dp.carrier_by}`);
  // 섞였으면 폰마다 다르고 위 칸은 거래처의 것이에요.
  const chat = '갤럭시 S26 1234567 KT\n갤럭시 S26 1234568 LG\n갤럭시 S26 1234569';
  const mixed = plan(chat, emptyDraft({ supplier_id: 4 }));
  assert.deepEqual([by(mixed), mixed.fills.carrier, mixed.fills.carrier_by], [['KT/text', 'LG U+/text', 'SKT/supplier'], 'SKT', 'supplier']);
  // 사람이 고른 것은 위 칸과 안 적힌 폰에 그대로고, 글과 다르면 알려요.
  const hand = plan(chat, emptyDraft({ carrier: 'SKT', carrier_by: 'hand' }));
  assert.deepEqual([by(hand), hand.fills.carrier], [['KT/text', 'LG U+/text', 'SKT/hand'], undefined]);
  assert.deepEqual(hand.warns, ['글에 적힌 통신사로 넣는 폰이 있어요: KT 1대 · LG U+ 1대(고른 통신사는 SKT)']);
  // 설정에 없는 통신사는 넣지 않고 알려요.
  const lists = { ...LISTS, carriers: ['SKT', 'LG U+'] };
  const gone = pastePlan(sheet('KT', 'SKT'), emptyDraft(), { lists, defaultOf, here: null });
  assert.deepEqual([by(gone), gone.warns], [['unknown/null', 'SKT/text'], ["통신사 'KT'는 설정에 없어서 안 넣었어요"]]);
});

test('pastePlan: 글의 통신사는 그 줄의 폰에만 들어가요. 위 칸은 거래처의 것이 먼저고, 아직 모를 때만 글의 것으로 채워요', () => {
  const sheet = (...cs) => ['일련번호\t통신사', ...cs.map((c, i) => `${1234567 + i}\t${c}`)].join('\n');
  const by = (p) => p.phones.map((dp) => `${dp.carrier}/${dp.carrier_by}`);
  // 거래처의 통신사를 알면: 글 한 줄이 KT여도 뒤에 붙이거나 찍는 폰은 거래처의 것이에요.
  const d = emptyDraft({ supplier_id: 4, carrier: 'SKT', carrier_by: 'supplier' });
  const kt = plan('SM-S942N_256G 블랙 1234567 KT', d);
  assert.deepEqual([by(kt), kt.fills.carrier, kt.warns], [['KT/text'], undefined, []]);
  applyPaste(d, kt, 1);
  assert.deepEqual([d.carrier, d.carrier_by, by(plan('7654321\n2345678', d))], ['SKT', 'supplier', ['SKT/supplier', 'SKT/supplier']]);
  // 글에서 거래처까지 처음 알았어도 같아요.
  const both = plan('가상부가1 SM-S942N_256G 블랙\n1234567 KT');
  assert.deepEqual([by(both), both.fills.supplier_id, both.fills.carrier, both.fills.carrier_by], [['KT/text'], 4, 'SKT', 'supplier']);
  // 아무것도 모르면 글의 것으로 채우고 그렇다고 말해요. 뒤의 폰에는 글에 적힌 것이 아니라 저절로 채운 것이라, 거래처를 고르면 다시 정해요.
  const e = emptyDraft();
  const all = plan(sheet('LGU+', 'LG'), e);
  assert.deepEqual([by(all), all.fills.carrier, all.fills.carrier_by], [['LG U+/text', 'LG U+/text'], 'LG U+', 'guess']);
  assert.deepEqual(all.warns, ['뒤에 찍는 폰도 LG U+로 들어가요']);
  applyPaste(e, all, 1);
  assert.deepEqual(by(plan('7654321', e)), ['LG U+/guess']);
  assert.deepEqual(plan(sheet('KT'), emptyDraft()).warns, ['뒤에 찍는 폰도 KT로 들어가요']);
  // 앞 거래처의 것 · 앞 글의 것이 이미 있으면 글로 덮지 않아요. 통신사가 안 적힌 폰이나 다른 통신사가 섞인 글도 위 칸을 안 바꿔요.
  for (const carrier_by of ['supplier', 'guess', 'model']) assert.deepEqual([plan(sheet('KT'), emptyDraft({ supplier_id: 5, carrier: 'SKT', carrier_by })).fills.carrier, plan(sheet('KT'), emptyDraft({ supplier_id: 5, carrier: 'SKT', carrier_by })).warns], [undefined, []], carrier_by);
  assert.deepEqual([plan('갤럭시 S26 1234567 KT\n갤럭시 S26 1234569').fills.carrier, plan(sheet('KT', 'SKT')).fills.carrier], [undefined, undefined]);
});

test('fillsText: 통신사가 안 적힌 폰이 무슨 통신사로 들어가는지 늘 보여요', () => {
  const text = (t, d) => fillsText(plan(t, emptyDraft({ declared_count: 9, ...d })), LISTS);
  assert.equal(text('1234567\n7654321', { supplier_id: 4, carrier: 'SKT', carrier_by: 'supplier' }), '같이 넣어요: 통신사 SKT');
  assert.equal(text('1234567\n7654321', { supplier_id: 4, carrier: 'KT', carrier_by: 'hand' }), '같이 넣어요: 통신사 KT');
  assert.equal(text('SM-S942N_256G 블랙 1234567 KT\nSM-S942N_256G 블랙 7654321', { supplier_id: 4, carrier: 'SKT', carrier_by: 'supplier' }), '같이 넣어요: 통신사 SKT(안 적힌 1대)');
  assert.equal(text('1234567', { supplier_id: 5 }), '같이 넣어요: 통신사 모름');
  // 되돌리기의 글도 같은 칸 이름이에요.
  assert.equal(fillsText({ fills: { supplier_id: 4, carrier: 'SKT', carrier_by: 'supplier', tracking_no: '9999-0000' }, phones: [] }, LISTS, '글로 채운 칸은 그대로예요'), '글로 채운 칸은 그대로예요: 거래처 가상부가1 · 통신사 SKT · 송장 번호 9999-0000');
  // 모두 글에 적혀 있으면 줄마다 보여요. 넣을 폰이 없으면 말할 것도 없어요.
  assert.equal(text('SM-S942N_256G 블랙 1234567 KT', { supplier_id: 4, carrier: 'SKT', carrier_by: 'supplier' }), '');
  assert.equal(text('안녕하세요', { supplier_id: 4, carrier: 'SKT', carrier_by: 'supplier' }), '');
});

test('pastePlan: 송장 번호는 비어 있을 때만 넣고, 다른 번호가 있으면 알려요', () => {
  const one = '123456789012';
  assert.equal(plan('송장 1234-5678-9012\n1234567').fills.tracking_no, one);
  const kept = plan(`송장 ${one}\n1234567`, emptyDraft({ tracking_no: '9999-0000-1111' }));
  assert.deepEqual([kept.fills.tracking_no, kept.warns], [undefined, [`송장 번호는 이미 적혀 있어서 그대로 뒀어요(글에는 ${one})`]]);
  // 손으로 적은 것과 띄어 쓴 모양만 달라도 같은 번호예요.
  assert.deepEqual(plan(`송장 ${one}\n1234567`, emptyDraft({ tracking_no: '1234-5678-9012, 9999-0000-1111' })).warns, []);
  // 번호 없이 송장만 붙여도 들어가요.
  const only = plan(`송장 ${one}`);
  assert.deepEqual([only.title, only.canPut, only.fills], ['송장 번호를 읽었어요', true, { tracking_no: one }]);
});

test('pastedPiece: 한 번에 들어온 글만 붙인 글이에요. 조합하는 자판이 치던 낱말을 통째로 다시 넣는 것은 손으로 친 글이에요', () => {
  /** 칸에 일이 차례로 왔을 때 붙인 글로 본 것들. `steps`: [바뀔 자리 앞, 바뀔 자리 뒤, 들어온 글, inputType]. */
  const run = (text, steps) => steps.map(([from, to, data, type = 'insertText']) => {
    const was = { text, from, to };
    text = text.slice(0, from) + data + text.slice(to);
    return pastedPiece(was, text, type);
  }).filter(Boolean);
  const COMPOSE = 'insertCompositionText';
  const typing = (word, type) => [...word].map((c, i) => (type === COMPOSE ? [0, i, word.slice(0, i + 1), type] : [i, i, c, type]));
  // 한 글자씩 쳤어요: 보통 자판과 조합하는 자판(글자마다 낱말 전체가 와요). 확정하면서 빈칸이 붙어도, 지웠다 다시 쳐도 같아요.
  assert.deepEqual(run('', typing('QW3RT5YU8P')), []);
  assert.deepEqual(run('', [...typing('QW3RT5YU8P', COMPOSE), [0, 10, 'QW3RT5YU8P', COMPOSE], [0, 10, 'QW3RT5YU8P ', COMPOSE]]), []);
  assert.deepEqual(run('', [...typing('1111111', COMPOSE), [0, 7, '111111', COMPOSE], [0, 6, '11111', COMPOSE], [0, 5, '111112', COMPOSE], [6, 6, '', 'deleteContentBackward']]), []);
  // 붙인 번호의 뒤나 가운데를 조합하는 자판으로 고쳤어요: 자판이 그 낱말을 통째로 다시 넣어도 친 것은 한 글자예요.
  assert.deepEqual(run('123456', [[0, 6, '1234567', COMPOSE]]), []);
  assert.deepEqual(run('SM-S942N\n1234576', [[9, 16, '1234X576', COMPOSE], [9, 17, '1234576', COMPOSE]]), []);
  // 자판의 되돌리기 · 다시 하기로 한 번에 되살아난 글은 앞에서 친 그 글이에요.
  assert.deepEqual(run('', [...typing('QW3RT5YU8P'), [0, 10, '', 'historyUndo'], [0, 0, 'QW3RT5YU8P', 'historyRedo']]), []);
  // 길게 눌러 붙인 것, 자판의 클립보드(붙이기라고 안 알려 줘요), 고른 번호를 붙여서 바꾼 것은 붙인 글이에요.
  assert.deepEqual(run('', [[0, 0, 'QW3RT5YU8P', 'insertFromPaste']]), ['QW3RT5YU8P']);
  assert.deepEqual(run('1234567\n', [[8, 8, '7654321\n3456789']]), ['7654321\n3456789']);
  assert.deepEqual(run('1234576', [[0, 7, '1234567']]), ['1234567']);
  assert.deepEqual(run('', [[0, 0, '1234567', COMPOSE]]), ['1234567']);
  // 치던 낱말이 한 번에 길어졌으면(자판이 골라 준 낱말) 늘어난 글만이에요: 앞은 손으로 친 것이라, 그 번호는 여전히 한 번 더 쳐요.
  assert.deepEqual(run('', [...typing('QW3', COMPOSE), [0, 3, 'QW3RT5YU8P', COMPOSE]]), ['RT5YU8P']);
});

test('pastePlan: 온 대수는 글에 적힌 대수로 채우고(안 적혔으면 읽은 대수), 더 많이 적혔으면 노란 글, 모르겠으면 비우고 물어봐요', () => {
  const S26 = '갤럭시 S26 256 블랙';
  const IP = '아이폰17 256 블랙';
  const came = (text, d) => { const p = plan(text, d); return [p.fills.declared_count, p.warns]; };
  const said = (n, m) => [n, [`글에는 ${n}대라고 적혀 있는데 ${m}대를 읽었어요`]];
  const ASK = '몇 대 왔는지 넣어 주세요';
  // '총'이 없어도 글에 적힌 대수예요.
  assert.deepEqual(came(`5대 보냅니다\n${S26}\n1234567\n7654321\n3456789`), said(5, 3));
  assert.deepEqual(came(`${S26} 3대 보냅니다\n1234567\n7654321\n3456789`), [3, []]);
  // 읽은 것보다 적게 적혔으면 어느 쪽이 맞는지 몰라요: 비워 두고 물어봐요.
  assert.deepEqual(came(`${S26} 2대입니다\n1234567\n7654321\n3456789`), [undefined, [`글에는 2대라고 적혀 있는데 3대를 읽었어요. ${ASK}`]]);
  assert.deepEqual(came(`${S26}3대, 퀵 1대 불렀어요\n1234567\n7654321`), said(3, 2));
  // 모델 · 매장마다 적은 대수는 더해요. 모두 몇 대인지도 적혀 있으면 그것이에요.
  const both = `${S26} 3대\n1234567\n7654321\n3456789\n${IP} 2대\nQW3RT5YU8P`;
  assert.deepEqual(came(`${both}\nQW3RT5YU9P`), [5, []]);
  assert.deepEqual(came(both), said(5, 4));
  assert.deepEqual(came(`오늘 5대 출고입니다\n${both}`), said(5, 4));
  assert.deepEqual(came(`5대 보냅니다(갤럭시 3대, 아이폰 2대)\n1234567\n7654321`), said(5, 2));
  assert.deepEqual(came(`3대 보냅니다\n${S26} 3대\n1234567\n7654321\n3456789\n3대 확인 부탁드려요`), [3, []]);
  assert.deepEqual(came(`${S26} 1대\n1234567\n${IP} 1대\n일련번호 확인 중`), said(2, 1));
  assert.deepEqual(came('본점 2대\n1234567\n7654321\n창동 1대\n3456789')[0], 3);
  // 수가 서로 다르고 어느 것이 온 대수인지 모르면 비워 두고 물어봐요. 읽은 대수와 같은 수가 있어도, 더 큰 수가 남았으면 빠진 폰이 있을 수 있어요.
  assert.deepEqual(came(`5대 보냅니다\n${S26} 3대\n1234567\n7654321\n3456789`), [undefined, [`글에 대수가 여러 개 있어요(5대 · 3대). ${ASK}`]]);
  assert.deepEqual(came('1차 5대 2차 4대\n1234567\n7654321\n3456789'), [undefined, [`글에 대수가 여러 개 있어요(5대 · 4대). ${ASK}`]]);
  // 이번에 온 대수를 세는 말이 아니면 그냥 읽은 대수예요.
  for (const t of ['1대당 배송비 있어요', '3대 중 2대 먼저 보냅니다', '나머지 5대는 내일 보내요', '나머지 5대 내일 보내요', '불량 1대 있어요', '1대 취소', '추가 1대 예정', '2대씩 나눠서', '3대리점 앞', 'S26대', '아이폰17대', '1대 박스 찌그러졌어요', '퀵 1대 불렀어요']) {
    assert.deepEqual(came(`${S26}\n1234567\n7654321\n${t}`), [2, []], t);
  }
  // 사람이 적은 대수는 그대로고, 글과 읽은 것이 다르면 말은 해요.
  assert.deepEqual(came(`5대 보냅니다\n1234567`, emptyDraft({ declared_count: 1 })), [undefined, ['글에는 5대라고 적혀 있는데 1대를 읽었어요']]);
  assert.deepEqual(came(`${S26} 2대입니다\n1234567\n7654321\n3456789`, emptyDraft({ declared_count: 3 })), [undefined, ['글에는 2대라고 적혀 있는데 3대를 읽었어요. 적어 둔 3대가 맞는지 봐 주세요']]);
  assert.deepEqual(came('1차 5대 2차 4대\n1234567', emptyDraft({ declared_count: 1 })), [undefined, ['글에 대수가 여러 개 있어요(5대 · 4대). 적어 둔 1대가 맞는지 봐 주세요']]);
  assert.deepEqual(came('1차 5대 2차 4대\n1234567', emptyDraft({ declared_count: 5 })), [undefined, []]);
});

test('pastePlan: 폰을 다 읽었으면 글에 다른 수가 있어도 온 대수는 읽은 대수예요', () => {
  const S26 = '갤럭시 S26 256 블랙';
  const came = (text) => { const p = plan(text); return [p.phones.length, p.fills.declared_count, p.warns.filter((t) => /대라고 적혀|여러 개|모두인지/.test(t))]; };
  const three = '1234567\n7654321\n3456789';
  // 주문 · 재고 · 내일처럼 이번에 온 것이 아닌 수예요.
  for (const line of ['주문 5대 / 출고 3대', '주문수량 5대 출고수량 3대', '5대 주문하신거 3대 먼저 보냅니다', '5대 요청 3대 출고', '오늘 3대, 내일 2대 보내드려요', '오늘 3대 나가고 내일 2대 나갑니다', '재고 2대', '잔여 2대', '미납 2대',
    '예약 5대', '입금 5대\n발송 3대', '5대 입금확인\n3대 발송', '미출고 2대', '품절 2대', '2대 품절이라 3대만 보내요', '재고 10대 남았어요', '개통 1대 완료', '2대 반납 3대 발송', '교환 1대 신규 2대', '10대 이상 주문 시 할인', '3대 한정',
    '1대 100만원', '버즈3 1대도 넣었어요', '3대 보냅니다 2대 월요일에요', '1차 3대 2차 2대', '재고 S26 5대 A17 4대 남아있어요', '주문 S26 3대 A17 2대\n출고 S26 3대', 'S26 2대\nA17 1대\n합 3대']) {
    assert.deepEqual(came(`${line}\n${three}`), [3, 3, []], line);
  }
  // 나이와 쓰던 폰이에요.
  for (const line of ['고객님 20대 여성', '20대 여성 고객', '30대 남성', '50대 부부', '10대 요금제', '40대 초반', '투폰 2대 쓰시는 분']) assert.deepEqual(came(`${line}\n${S26}\n1234567`), [1, 1, []], line);
  // 몇 줄에만 적힌 수는 그 줄(이나 바로 아래)의 폰 수예요.
  for (const [text, n] of [
    [`1. ${S26} 1234567\n2. 갤럭시 S26 512 실버 7654321 1대`, 2], [`${S26} 1234567 1대\n갤럭시 S26 512 실버 7654321`, 2],
    [`${S26} 2대\n1234567\n7654321\n갤럭시 S26 512 실버\n3456789`, 3], [`${S26}\n1234567\n갤럭시 S26 512 실버 1대\n7654321`, 2], [`${S26} 2대\n1234567\n7654321\nA17 0000005`, 3],
    ['본점 2대\n1234567\n7654321\n부천점\n3456789', 3], ['SKT 2대\n1234567\n7654321\nKT\n3456789', 3],
  ]) assert.deepEqual(came(text), [n, n, []], text);
  // 모두 몇 대인지와 나눈 수를 같이 적은 것이에요. 적은 것을 한 번 더 적어도 같아요.
  for (const text of [`S26 3대 (블랙 1대 실버 1대 블루 1대)\n${three}`, `S26 3대 블랙 1대 실버 1대 블루 1대\n${three}`, `3대 블랙 2대 실버 1대\n${three}`, `S26 3대 (블랙 3대)\n${three}`, `3대\n블랙 1대\n실버 1대\n블루 1대\n${three}`, `S26 블랙 2대, 실버 1대\n${three}`, `S26 256 블랙 2대\n실버 1대\n${three}`,
    'S26 3대\n블랙 2대 1234567 7654321\n실버 1대 3456789', 'S26 블랙 2대, 실버 1대\nS26 블랙 2대\n1234567\n7654321\nS26 실버 1대\n3456789', '플립7 256 그린 1대, S26 블랙 2대\n플립7 256 그린\n1234567\nS26 블랙 2대\n7654321\n3456789',
    'SM-S942N_256G 화이트 : 2대, 플립7 256 그린 : 1대\nSM-S942N_256G 화이트 : 2대\n1234567\n7654321\n플립7 256 그린 : 1대\n3456789', '가상점 1대, 부천점 2대\n가상점 1대\n1234567\n부천점\n7654321\n3456789', `안녕하세요 3대 보냅니다 S26 블랙 3대\n${three}`]) assert.deepEqual(came(text), [3, 3, []], text);
  // 못 읽은 줄이 있거나 폰이 빠졌으면 여전히 말해요.
  const less = (n, m) => [m, n, [`글에는 ${n}대라고 적혀 있는데 ${m}대를 읽었어요`]];
  assert.deepEqual(came(`주문하신 5대 보냅니다\n${three}`), less(5, 3));
  assert.deepEqual(came('블랙 2대 실버 1대\n1234567\n7654321'), less(3, 2));
  assert.deepEqual(came(`${S26} 3대\n1234567\nR58N12345\n3456789\nA17 1대\n0000005`), less(4, 3));
  assert.deepEqual(came(`${S26} 2대\n1234567\n박스 찌그러짐\n7654321\nA17 2대\n0000005`), less(4, 3));
  assert.deepEqual(came(`S26 3대 (블랙 1대 실버 1대 블루 1대)\n1234567\n7654321`), less(3, 2));
  assert.deepEqual(came(`주문하신 ${S26} 3대 A17 2대 보냅니다\n${three}`), less(5, 3));
  // 빠진 것은 알지만 모두 몇 대인지 모르면 물어봐요(큰 수로도, 읽은 수로도 채우지 않아요).
  for (const [text, list] of [['블랙 2대\n실버 1대\n1234567\n7654321', '2대 · 1대'], ['S26 3대\n블랙 1대 1234567\n실버 1대\n블루 1대 3456789', '3대 · 1대']]) {
    assert.deepEqual(came(text), [2, undefined, [`글에 대수가 여러 개 있어요(${list}). 몇 대 왔는지 넣어 주세요`]], text);
  }
  assert.deepEqual(came('S26 블랙 2대, 실버 1대\nS26 블랙 2대\n1234567\nS26 실버 1대\n3456789'), less(3, 2));
  assert.deepEqual(came('A17 128 블루 1대, 플립7 256 그린 2대\nA17 128 블루 1대\n플립7 256 그린 2대\n1234567\n7654321'), less(3, 2));
  assert.deepEqual(came('KT 1대, SKT 1대\nKT 1대\n1234567\nSKT 1대\nR58N12345'), less(2, 1));
  assert.deepEqual(came('S25 256 핑크 3대, S26 256 블랙 2대\nS25 256 핑크\n1234567\n7654321\n3456789\nS26 256 블랙 2대\n0000005')[1], undefined);
  assert.deepEqual(came('6대 보내요\nS25 256 핑크 2대, S26 256 블랙 3대\nS25 256 핑크\n1234567\n7654321\nS26 256 블랙\n3456789\n0000005\n0000006')[2].length, 1);
  // 적힌 수를 더하면 우연히 읽은 대수와 같아도, 어느 이름이 모자란 것이 보이면 말없이 넘어가지 않아요.
  assert.deepEqual(came(`${S26} 3대\n1234567\n7654321\nA17 2대 0000005 0000006\n플립7 256 그린\n3456789`), [5, undefined, ['글에 대수가 여러 개 있어요(3대 · 2대). 몇 대 왔는지 넣어 주세요']]);
  assert.deepEqual(came(`${S26}\n1234567\n갤럭시 S26 512 실버 2대\n7654321`), [2, undefined, ['글에 적힌 2대가 모두인지 모르겠어요. 몇 대 왔는지 넣어 주세요']]);
  assert.deepEqual(came('S26 3대\n1234567\n7654321\nA17 3456789'), [3, undefined, ['글에 적힌 3대가 모두인지 모르겠어요. 몇 대 왔는지 넣어 주세요']]);
  assert.deepEqual(came('아이폰17 1대\n\nS26 2대\n1234567\n7654321\nA17\n0000005'), [3, undefined, ['글에 대수가 여러 개 있어요(1대 · 2대). 몇 대 왔는지 넣어 주세요']]);
  // 브랜드만 적은 수예요: 갤럭시는 맞고 아이폰이 빠졌어요.
  assert.deepEqual(came('아이폰 2대 갤럭시 2대\nS26 1234567\nS26 7654321'), less(4, 2));
  // 이름 옆의 번호를 못 읽었으면 그 폰이 빠진 것이에요. 폰을 하나도 못 읽었어도 적힌 대수는 말해요.
  assert.deepEqual(came(`${S26} 1대 R58N12345\n갤럭시 S26 512 실버 2대\n1234567\n7654321`), less(3, 2));
  assert.deepEqual(came(`${S26} 1대\n플립7 256 그린 1대\n1234567\nA17 2대\n0000005\n0000006`), less(4, 3));
  assert.deepEqual(came('블루 1대 R58N12345\n블루 1대 1234567\n블루 1대 7654321'), less(3, 2));
  assert.deepEqual(came('KT3대\n1234567\n7654321'), less(3, 2));
  assert.deepEqual(came(`창동 2대\n1234567\n7654321\n가상점 ${S26}\n3456789\n본점 1대\nR58N12345`)[2], ['글에 대수가 여러 개 있어요(2대 · 1대). 몇 대 왔는지 넣어 주세요']);
  assert.deepEqual(came(`1대 보냅니다\n${S26}`), [0, undefined, ['글에는 1대라고 적혀 있는데 0대를 읽었어요']]);
});

test('pastePlan: 저절로 채운 온 대수에는 글을 더 붙인 만큼만 더해요. 그 사이에 찍거나 뺀 폰은 안 따라가요', () => {
  const dp = (number, source = '붙임') => ({ phone: { brand: '갤럭시', number, source, pasted: null }, carrier: 'KT', carrier_by: 'hand' });
  const auto = (declared_count, phones) => emptyDraft({ supplier_id: 5, carrier: 'KT', carrier_by: 'hand', declared_count, count_auto: true, phones });
  const three = [dp('1234567'), dp('7654321'), dp('3456789')];
  const came = (text, d) => { const p = plan(text, d); return [p.fills.declared_count, p.warns]; };
  assert.deepEqual(came('0000005\n0000006', auto(3, three)), [5, []]);
  assert.deepEqual(came('1234567\n0000005', auto(3, three)), [4, []], '이미 있던 번호는 다시 안 세요');
  // 글에 없던 폰을 하나 찍어 두 수가 다르면, 글을 더 붙여도 그 하나는 다른 채로 남아요.
  assert.deepEqual(came('0000005\n0000006', auto(3, [...three, dp('0000009', '자동')])), [5, []]);
  // 앞의 글에 적혀 있었는데 못 넣은 폰(잘못 읽어 뺀 폰)을 마저 붙인 것이면 대수는 그대로고, 그렇게 봤다고 말해요.
  const same = [undefined, ["앞에서 못 넣은 2대에 드는 폰으로 봐서 온 대수는 5 그대로예요. 더 온 폰이면 '몇 대 왔나요'를 고쳐 주세요"]];
  assert.deepEqual(came('0000005\n0000006', auto(5, three)), same);
  assert.deepEqual(came('5대 보냅니다\n1234567\n7654321\n3456789\n0000005\n0000006', auto(5, three)), same);
  assert.deepEqual(came('0000005\n0000006\n0000007', auto(5, three)), [8, []]);
});

test('pastePlan: 못 읽은 송장과 엑셀이 줄인 송장 칸은 무엇을 하면 되는지까지 말해요. 보낸 사람으로 거래처를 못 찾았으면 고르라고 해요', () => {
  const bad = (text) => plan(text).bad.map((b) => [b.text, b.why]);
  assert.deepEqual(bad('1234567\n로젠 123-4567-8901, 8902'), [['운송장 번호', '못 읽었어요. 송장 칸에 직접 적어 주세요']]);
  assert.deepEqual(bad('일련번호\t송장번호\n1234567\t1.23457E+11'), [['송장번호 칸', '엑셀이 번호를 줄여 놨어요. 송장 칸에 직접 적어 주세요']]);
  const from = (who, o) => plan(`[${who}] [오후 3:12] S26 256 블랙 1234567`, emptyDraft(o)).warns;
  assert.deepEqual(from('이가상'), ['보낸 사람 이름으로 거래처를 못 찾았어요. 거래처를 골라 주세요']);
  assert.deepEqual([from('이가상', { supplier_id: 4 }), from('가상부가1 김과장')], [[], []]);
});

test('unscannedText: 찍은 폰과 섞여 있으면 붙이기만 하고 박스를 안 찍은 번호를 말해요', () => {
  const dp = (number, source) => ({ phone: { number, source } });
  const pasted = ['1234576', '7654321', '3456789', '0000005'].map((n) => dp(n, '붙임'));
  assert.equal(unscannedText([dp('1234567', '자동'), pasted[0], dp('7654321', '자동')]), '붙였지만 안 찍은 폰 1대(1234576)');
  assert.equal(unscannedText([dp('1234567', '사진'), ...pasted]), '붙였지만 안 찍은 폰 4대(1234576 · 7654321 · 3456789 …)');
  // 붙이기만 한 입고나 찍기만 한 입고에는 말할 것이 없어요.
  assert.deepEqual([unscannedText(pasted), unscannedText([dp('1234567', '자동'), dp('7654321', '직접')]), unscannedText([])], ['', '', '']);
});

test('pastePlan: 500대까지만 넣고 어디부터 다시 붙일지 알려요. 저절로 채운 온 대수는 넣은 만큼만 늘어요', () => {
  const had = serials(498).map((number) => ({ phone: { brand: '갤럭시', number, source: '자동' }, carrier: 'KT' }));
  const p = plan(serials(4, 600).join('\n'), emptyDraft({ phones: had, declared_count: 498, count_auto: true }));
  assert.equal(p.phones.length, 2);
  assert.deepEqual([p.fills.declared_count, p.fills.count_auto], [500, true]);
  assert.deepEqual(p.warns, [`한 입고는 500대까지라 뒤의 2대는 안 들어가요. 이 입고를 등록한 다음에 ${serials(2, 600)[1]} 다음 줄부터 붙여 주세요`]);
  assert.equal(pastedText(p), `2대를 넣었어요 · 한 입고는 500대까지라 2대는 못 넣었어요(${serials(2, 600)[1]} 다음 줄부터)`);
  const full = plan(serials(2, 600).join('\n'), emptyDraft({ phones: [...had, ...serials(2, 700).map((number) => ({ phone: { brand: '갤럭시', number, source: '자동' }, carrier: 'KT' }))], declared_count: 500 }));
  assert.deepEqual([full.canPut, full.warns], [false, ['한 입고는 500대까지라 2대는 안 들어가요. 이 입고를 등록한 다음에 붙여 주세요']]);
});

test('pastePlan: 못 읽은 줄은 까닭과 같이, 매장은 바꾸지 않고, 번호가 없으면 없다고 해요', () => {
  assert.deepEqual(plan('1234567\nR58N12345').bad, [{ text: 'R58N12345', why: '자릿수가 달라요' }]);
  const sheet = plan('모델\t일련번호\t상태\nSM-S942N_256G\t1234567\t재고\nSM-S942N_256G\t7654321\t판매');
  assert.deepEqual([sheet.title, sheet.bad], ['1대를 읽었어요', [{ text: 'SM-S942N_256G 7654321 판매', why: '이미 나간 폰이에요' }]]);
  assert.deepEqual([plan('안녕하세요').title, plan('안녕하세요').canPut], ['폰 번호가 없어요', false]);
  assert.deepEqual([plan('').title, plan('').canPut], ['폰 번호가 없어요', false]);
  const cut = plan(`1234567\n${'가'.repeat(40_000)}`);
  assert.ok(cut.warns.some((t) => t.includes('뒤가 잘렸을 수 있어요')), cut.warns.join('\n'));
});

test('pastePlan: 다른 매장의 폰이 섞여 있으면 몇 대가 어느 매장으로 들어가는지 노란 글이에요(위치는 안 바꿔요)', () => {
  const warns = (text, here, d = {}, o = {}) => plan(text, emptyDraft({ supplier_id: 5, declared_count: 9, ...d }), { here, ...o }).warns;
  const mixed = '본점\n1234567\n7654321\n창동\n3456789';
  assert.deepEqual(warns(mixed, 3), ['본점 2대도 창동으로 들어가요. 본점 것은 나눠서 붙이고 [매장이 달라요]로 넣어 주세요']);
  assert.deepEqual(warns(mixed, 1), ['창동 1대도 본점으로 들어가요. 창동 것은 나눠서 붙이고 [매장이 달라요]로 넣어 주세요']);
  // 매장을 이미 골랐으면(개통실은 늘) 그 단추 대신 위치 칸이 보여요.
  assert.deepEqual(warns(mixed, 1, { place_id: 1 }), ['창동 1대도 본점으로 들어가요. 창동 것은 나눠서 붙이고 위치를 바꿔서 넣어 주세요']);
  // 모두 다른 매장 것이에요. 목록에 없는 매장도 말해요.
  assert.deepEqual(warns('본점\n1234567\n7654321', 3), ['글에 적힌 본점 2대가 창동으로 들어가요. 본점 것이면 [매장이 달라요]로 넣어 주세요']);
  // 모두 다른 매장 것이어도 두 곳이 넘으면 나눠서 붙이라고 해요: 한 곳을 고르면 나머지가 틀린 매장의 재고가 돼요.
  const two = '매장\t일련번호\n본점\t1234567\n가상점\t7654321';
  assert.deepEqual(warns(two, 3), ['글에 적힌 본점 1대 · 가상점 1대가 창동으로 들어가요. 본점 · 가상점 것이면 매장마다 나눠서 붙이고 [매장이 달라요]로 넣어 주세요']);
  assert.deepEqual(warns(two, 3, { place_id: 3 }), ['글에 적힌 본점 1대 · 가상점 1대가 창동으로 들어가요. 본점 · 가상점 것이면 매장마다 나눠서 붙이고 위치를 바꿔서 넣어 주세요']);
  assert.deepEqual(warns('매장\t일련번호\n가상점\t1234567\n본점\t7654321\n창동\t3456789', 3), ['가상점 1대 · 본점 1대도 창동으로 들어가요. 가상점 · 본점 것은 매장마다 나눠서 붙이고 [매장이 달라요]로 넣어 주세요']);
  // 어느 매장으로 들어갈지 아직 모르면 고르라고 해요.
  assert.deepEqual(warns(mixed, null), ['글에 적힌 매장은 본점 2대 · 창동 1대예요. 한 입고는 한 매장이라, 매장마다 나눠서 붙이고 위치를 골라 주세요']);
  assert.deepEqual(warns('본점\n1234567', null), ['글에 적힌 매장은 본점 1대예요. 위치는 저절로 안 바뀌니 골라 주세요']);
  assert.deepEqual(warns('매장\t일련번호\n본점\t1234567', 1, {}, { lists: null }).filter((t) => t.includes('매장')), ['글에 적힌 매장은 본점 1대예요. 위치는 저절로 안 바뀌니 골라 주세요']);
  // 같은 매장 것이거나 이미 목록에 있어 안 넣는 폰이면 말할 것이 없어요.
  assert.deepEqual(warns('창동\n3456789', 3), []);
  const had = ['1234567', '7654321'].map((number) => ({ phone: { brand: '갤럭시', number, source: '자동' }, carrier: 'KT' }));
  assert.deepEqual(warns(mixed, 3, { phones: had }), []);
  // 끝의 '점 · 매장'만 다르게 적은 것도 그 매장이에요(PC와 같아요)
  for (const said of ['창동점', '창동 매장', '창동지점 2대', '매장: 창동점']) assert.deepEqual([warns(`${said}\n1234567\n7654321`, 3), warns(`${said}\n1234567\n7654321`, 1)], [[], ['글에 적힌 창동 2대가 본점으로 들어가요. 창동 것이면 [매장이 달라요]로 넣어 주세요']], said);
});

test('pastePlan: 한 줄에 매장이 둘이면, 매장이 따로 안 적힌 폰을 넣을 때 어느 매장들인지 말해요', () => {
  const warns = (text, d = {}) => plan(text, emptyDraft({ supplier_id: 5, declared_count: 9, ...d }), { here: 1 }).warns;
  const said = '매장이 둘 적혀 있어요: 본점 · 창동. 위치를 확인하고, 나눠 갈 폰은 따로 붙여 주세요';
  for (const line of ['본점 1대 + 창동점 1대', '본점/창동', '매장: 본점/창동점']) assert.deepEqual(warns(`${line}\n1234567\n7654321`), [said], line);
  // 매장이 안 적힌 폰이 이미 목록에 있거나, 폰마다 매장이 적혔으면 말할 것이 없어요
  const had = [{ phone: { brand: '갤럭시', number: '7654321', source: '자동' }, carrier: 'KT' }];
  assert.deepEqual([warns('본점/창동\n본점\n1234567'), warns('본점/창동\n1234567 본점\n7654321', { phones: had })], [[], []]);
});

test('pastePlan: 글에 적은 매장이 어느 폰의 것인지 모르면 말해요. 지금 들어갈 위치면 말하지 않아요', () => {
  const warns = (text, d = {}) => plan(text, emptyDraft({ supplier_id: 5, declared_count: 9, ...d }), { here: 1 }).warns;
  assert.deepEqual(warns('창동점 사장님 물건 보냅니다\n1234567\n7654321'), ["글에 매장 '창동'이 적혀 있는데 어느 폰의 매장인지 몰라서 안 넣었어요. 위치를 확인해 주세요"]);
  const had = [{ phone: { brand: '갤럭시', number: '7654321', source: '자동' }, carrier: 'KT' }];
  assert.deepEqual([warns('본점 사장님 물건 보냅니다\n1234567'), warns('창동점 사장님 물건 보냅니다\n1234567 본점\n7654321', { phones: had })], [[], []]);
});

test('applyPaste · undoPaste: 넣은 만큼만 되돌리고, 그 뒤에 찍은 폰 · 고친 칸은 그대로예요', () => {
  const d = emptyDraft({ created_at: 5 });
  const p = plan('가상부가1 SM-S942N_256G 블랙\n1234567\n7654321\n송장 1234-5678-9012', d);
  const undo = applyPaste(d, p, 77);
  assert.deepEqual([d.phones.length, d.supplier_id, d.carrier, d.declared_count, d.count_auto, d.created_at], [2, 4, 'SKT', 2, true, 77]);
  assert.equal(pastedText(p), '2대를 넣었어요');
  // 하나는 박스를 찍었고(붙인 것이 찍은 것으로 바뀌어요), 거래처는 사람이 바꿨어요. 폰이 남았으니 글로 채운 칸은 그대로 두고 무엇인지 말해요:
  // 빼면 남은 폰이 거래처 없이 2/3에 남아 [등록]에서야 막혀요.
  d.phones[0].phone.source = '자동';
  d.supplier_id = 5;
  assert.deepEqual(undoPaste(d, undo), { gone: 1, kept: { carrier: 'SKT', carrier_by: 'supplier', tracking_no: '123456789012' } });
  assert.deepEqual(d.phones.map((dp) => dp.phone.number), ['1234567']);
  // 온 대수는 비워요: 남은 폰 수로 채우면 아무도 안 넣은 수인데 늘 맞아 보여서, 빠진 폰을 못 찾아요(2/3에서 물어봐요).
  assert.deepEqual([d.supplier_id, d.carrier, d.carrier_by, d.tracking_no, d.declared_count, d.count_auto], [5, 'SKT', 'supplier', '123456789012', null, false]);
  // 그 뒤에 글을 더 붙여도 찍은 폰 수를 더해 채우지 않아요. 찍은 폰까지 모두 든 글이면 그 글의 대수예요.
  const counted = (text) => { const { fills: f, warns } = plan(text, d); return ['declared_count' in f, f.declared_count, warns]; };
  assert.deepEqual(counted('0000006\n0000007'), [false, undefined, []]);
  assert.deepEqual(counted('1234567\n0000006\n0000007'), [true, 3, []]);
  // 붙인 폰 하나를 뺀 뒤에 되돌려도, 저절로 채운 대수는 남지 않아요.
  const c = emptyDraft();
  const three = applyPaste(c, plan('1234567\n7654321\n0000005', c), 1);
  c.phones.pop();
  assert.deepEqual(undoPaste(c, three), { gone: 2, kept: {} });
  assert.deepEqual([c.phones.length, c.declared_count, !!c.count_auto], [0, null, false]);
  // 글을 두 번 붙이고 뒤의 것만 되돌리면 앞의 글로 채운 대수예요. 그 사이에 찍은 폰은 여전히 안 따라가요.
  const two = emptyDraft();
  applyPaste(two, plan('5대 보냅니다\n1234567\n7654321\n0000005', two), 1);
  const second = applyPaste(two, plan('0000006\n0000007\n0000008', two), 2);
  assert.equal(two.declared_count, 8);
  two.phones.push({ phone: { brand: '갤럭시', number: '0000009', source: '자동' }, carrier: 'KT' });
  assert.equal(undoPaste(two, second).gone, 3);
  assert.deepEqual([two.phones.length, two.declared_count, two.count_auto], [4, 5, true]);
  // 사람이 고쳐 적은 대수는 되돌려도 그대로예요.
  const typed = emptyDraft();
  const t = applyPaste(typed, plan('1234567\n7654321', typed), 1);
  Object.assign(typed, { declared_count: 7, count_auto: false });
  undoPaste(typed, t);
  assert.deepEqual([typed.declared_count, typed.count_auto], [7, false]);
  // 처음 상태에서 바로 되돌리면 처음과 같아요. 두 번째 붙이기는 만든 날을 바꾸지 않아요.
  const e = emptyDraft({ declared_count: 3 });
  const was = JSON.stringify(e);
  const back = applyPaste(e, plan('1234567', e), 9);
  assert.deepEqual(undoPaste(e, back), { gone: 1, kept: {} });
  assert.equal(JSON.stringify({ ...e, created_at: 1 }), was);
  const more = plan('7654321\nR58N12345\n1234567', emptyDraft({ phones: [{ phone: { brand: '갤럭시', number: '1234567', source: '자동' }, carrier: 'KT' }] }));
  assert.equal(pastedText(more), '1대를 넣었어요 · 이미 있던 1대는 건너뛰었어요 · 못 넣은 줄 1개: R58N12345(자릿수가 달라요)');
});

test('undoPaste: 저장이 안 돼 도로 뺄 때는 앞의 폰이 있어도 채운 칸까지 처음 그대로예요', () => {
  const d = emptyDraft({ supplier_id: 5, declared_count: 1, count_auto: true, phones: [{ phone: { brand: '갤럭시', number: '0000009', source: '자동' }, carrier: 'unknown', carrier_by: null }] });
  const was = JSON.stringify(d);
  const undo = applyPaste(d, plan('SM-S942N_256G 블랙 1234567 KT\n송장 1234-5678-9012', d), 1);
  assert.deepEqual([d.phones.length, d.carrier, d.tracking_no, d.declared_count], [2, 'KT', '123456789012', 2]);
  assert.deepEqual(undoPaste(d, undo, true), { gone: 1, kept: {} });
  assert.equal(JSON.stringify(d), was);
});

test('joinUndo: 폰이 없는 글(송장만)을 이어 붙여도 방금 붙인 폰을 되돌릴 수 있고, 그때 채운 칸도 같이 돌아가요', () => {
  const d = emptyDraft();
  const first = applyPaste(d, plan('가상부가1\n1234567\n7654321', d), 1);
  const only = applyPaste(d, plan('송장 1234-5678-9012', d), 2);
  const both = joinUndo(first, only);
  assert.equal(d.tracking_no, '123456789012');
  assert.deepEqual(undoPaste(d, both), { gone: 2, kept: {} });
  assert.deepEqual([d.phones.length, d.supplier_id, d.carrier, d.tracking_no, d.declared_count], [0, null, 'unknown', null, null]);
  // 폰이 든 글을 새로 붙였거나 다른 입고면 새 것만 되돌려요. 앞의 것이 없으면 그것이에요.
  assert.equal(joinUndo(first, { ...only, keys: ['갤럭시|0000005'] }).keys[0], '갤럭시|0000005');
  assert.deepEqual([joinUndo({ ...first, batch: 'b0' }, only), joinUndo(null, only)], [only, only]);
});

test('pastedUnits: 재고조사 · 찍어서 처리에 줄을 통째로 붙여도 번호만 꺼내고, 번호가 아닌 글은 까닭과 같이 알려요', () => {
  const got = pastedUnits('아이폰17 256 실버 QW3RT5YU8P 입니다\nSM-S942N_256G\t블랙\t1234567\n234567\nR58N12345\n7654321', [{ brand: 'samsung', number: '7654321' }]);
  assert.deepEqual(got.phones, [
    { brand: '아이폰', number: 'QW3RT5YU8P', source: '붙임' }, { brand: '갤럭시', number: '1234567', source: '붙임' }, { brand: '갤럭시', number: '0234567', source: '붙임' },
  ]);
  assert.deepEqual(got.rows, [
    { number: 'QW3RT5YU8P', text: '아이폰', warn: '' }, { number: '1234567', text: '갤럭시', warn: '' }, { number: '0234567', text: '갤럭시', warn: '앞의 0이 빠진 것 같아 채웠어요' },
  ]);
  assert.deepEqual(got.bad, [{ text: 'R58N12345', why: '번호 모양이 아니에요' }]);
  assert.deepEqual([got.title, got.skipped, got.infos, got.canPut, got.found], ['4대를 읽었어요', 1, ['이미 목록에 있는 1대는 건너뛰어요'], true, true]);
  assert.equal(pastedText(got), '3대를 넣었어요 · 이미 있던 1대는 건너뛰었어요 · 못 넣은 줄 1개: R58N12345(번호 모양이 아니에요)');
  // 앞에 0이 적혀 있으면 채운 것이 아니에요. IMEI · 12자리 옛 번호는 폰 번호의 모양이 아니에요.
  assert.deepEqual(pastedUnits('0234567', []).rows, [{ number: '0234567', text: '갤럭시', warn: '' }]);
  assert.deepEqual(pastedUnits('490154203237518\nC39XK1234567', []).bad.map((b) => b.text), ['490154203237518', 'C39XK1234567']);
  const none = pastedUnits('안녕하세요', []);
  assert.deepEqual([none.title, none.canPut, none.found, none.bad], ['폰 번호가 없어요', false, false, [{ text: '안녕하세요', why: '번호 모양이 아니에요' }]]);
  const again = pastedUnits('1234567', [{ brand: 'samsung', number: '1234567' }]);
  assert.deepEqual([again.canPut, again.infos], [false, ['모두 이미 목록에 있어요']]);
  // 창에서 손으로 친 번호는 그렇다고 말해요.
  assert.deepEqual(pastedUnits('1234567\n7654321', [], '1234567').rows.map((r) => r.warn), ['', '직접 친 번호예요. 한 번 더 봐 주세요']);
  // 손님 줄을 잘못 붙여도 주민번호는 창에 안 보여요(못 읽은 글이 있다는 것만 알려요).
  assert.deepEqual(pastedUnits('900101-1234567', []).bad, [{ text: '손님 정보로 보이는 글', why: '번호 모양이 아니에요' }]);
  assert.ok(pastedUnits(`1234567\n${'가'.repeat(40_000)}`, []).warns.some((t) => t.includes('뒤가 잘렸을 수 있어요')));
});

test('serials: 붙인 글의 일련번호만 글의 차례로 모아요. 한 대여도, 이미 목록에 있는 폰이어도 같아요', () => {
  const had = [{ phone: { brand: '갤럭시', number: '1234567', source: '자동' }, carrier: 'KT' }];
  const text = 'S26 울트라 256 블랙 7654321\nUIP17PR-256 실버 QW3RT5YU8P KT\n1234567\n7654321\n010-1234-5678 김가상';
  const all = ['7654321', 'QW3RT5YU8P', '1234567'];
  assert.deepEqual([plan(text, emptyDraft({ phones: had })).serials, plan(text, emptyDraft()).serials], [all, all]);
  assert.deepEqual([plan('1234567', emptyDraft({ phones: had })).serials, plan('안녕하세요', emptyDraft()).serials], [['1234567'], []]);
  assert.deepEqual(pastedUnits('7654321\nQW3RT5YU8P\n1234567', [{ brand: 'samsung', number: '1234567' }]).serials, all);
  assert.deepEqual([copiedText(['QW3RT5YU8P']), copiedText(['1234567', '0234567'])],
    ['일련번호 1개를 복사했어요', '일련번호 2개를 복사했어요. 0으로 시작하는 번호는 시트에 붙이면 앞의 0이 빠져요']);
});

test('pastedUnits: 금액은 번호로 안 넣고, 나간 폰 · 확실하지 않은 번호는 노란 글로 물어봐요', () => {
  const S26 = '갤럭시 S26 256 블랙';
  const got = (text) => { const p = pastedUnits(text, []); return [p.rows.map((r) => [r.number, r.warn]), p.infos, p.bad]; };
  const [SOLD, ASK, MONEY, LOOK] = ['글에는 이미 나간 폰이라고 적혀 있어요. 맞나요?', '맞는 폰인가요? 판매 · 취소 · 반품 같은 말이 곁에 있거나 다른 번호일 수 있어요',
    '금액일 수도 있어요. 번호가 맞나요?', '폰 번호가 맞나요? 한 번 더 봐 주세요'];
  assert.deepEqual(got(`${S26} 1234567 1250000`), [[['1234567', '']], ['금액으로 보이는 숫자 1개는 뺐어요: 1250000'], []]);
  assert.deepEqual(got(`모델\t색상\t출고가\n${['1230400', '1550000', '1797400', '1155000'].map((n) => `SM-S942N_256G\t블랙\t${n}`).join('\n')}`).slice(0, 2),
    [[], ['금액으로 보이는 숫자 4개는 뺐어요: 1230400 · 1550000 · 1797400 …']]);
  // 금액인지 번호인지 모르는 것과 취소 · 반품이 곁에 적힌 것은 물어봐요.
  assert.deepEqual(got('1234567 / 1250000\n7654321 반품'), [[['1234567', ''], ['1250000', MONEY], ['7654321', ASK]], [], []]);
  // 나간 폰이라고 적힌 것도 넣을 수는 있어요: 찍어서 처리에는 판 폰의 목록을 붙여요.
  assert.deepEqual(got(`모델\t일련번호\t상태\n${S26}\t1234567\t재고\n${S26}\t7654321\t판매`)[0], [['1234567', ''], ['7654321', SOLD]]);
  assert.deepEqual(got(`모델\t번호\t상태\n${S26}\t7654321 1155000\t판매\n${S26}\t1234567\t재고`).slice(0, 2), [[['7654321', SOLD], ['1234567', '']], ['금액으로 보이는 숫자 1개는 뺐어요: 1155000']]);
  assert.deepEqual(got(`${S26} 7654321 판매`)[0], [['7654321', ASK]]);
  assert.deepEqual(got('123-4567')[0], [['1234567', LOOK]]);
  // 두 칸에 나눠 적은 주민번호 · 자판이 영문으로 바뀐 것 같은 카톡 글은 번호가 아니에요. 요즘 날짜 옆의 번호는 번호예요.
  for (const gap of ['\t', ' ', '-', '.']) assert.deepEqual(got(`김가상\t900101${gap}1234567`), [[], [], [{ text: '손님 정보로 보이는 글', why: '번호 모양이 아니에요' }]], gap);
  assert.deepEqual(got('이름\t생년월일\t일련번호\n김가상\t900101\t1234567')[0], [['1234567', '']]);
  assert.deepEqual(got('3시쯤요ㅎㅎ'), [[], [], [{ text: '3시쯤요ㅎㅎ', why: '번호 모양이 아니에요' }]]);
  assert.deepEqual(got('1234567\t193407\t7654321')[2], [{ text: '193407', why: '번호 모양이 아니에요' }]);
  // 번호만 적힌 글에서 띄어 쓴 번호는 붙여 읽고 물어봐요. 다른 말이 섞였으면 못 읽었다고 말해요.
  assert.deepEqual(got('1234567 765 4321'), [[['1234567', ''], ['7654321', LOOK]], [], []]);
  assert.deepEqual(got('문의 1234567 765 4321'), [[['1234567', '']], [], [{ text: '765 4321', why: '한 번호면 띄지 말고 붙여 써 주세요' }]]);
});

test('pastedUnits: 자리가 모자라면 들어가는 만큼 넣고, 어느 번호 다음 줄부터 다시 붙일지 말해요', () => {
  const nums = Array.from({ length: 2100 }, (_, i) => String(3000001 + i * 2));
  const all = pastedUnits(nums.slice(0, 520).join('\n'), []);
  assert.deepEqual([all.title, all.phones.length, all.rows.length, all.phones[499].number, all.canPut], ['520대를 읽었어요', 500, 500, nums[499], true]);
  assert.deepEqual(all.warns, [`한 번에 500대까지라 뒤의 20대는 안 들어가요. 넣은 폰부터 끝낸 다음에 ${nums[499]} 다음 줄부터 붙여 주세요`]);
  assert.equal(pastedText(all), `500대를 넣었어요 · 한 번에 500대까지라 20대는 못 넣었어요(${nums[499]} 다음 줄부터)`);
  // 이미 있는 폰도 자리를 차지해요. 다시 붙이면 있던 것은 건너뛰고 이어서 들어가요.
  const had = nums.slice(0, 495).map((number) => ({ brand: 'samsung', number }));
  assert.deepEqual([pastedUnits(nums.slice(0, 520).join('\n'), had).phones.map((p) => p.number), pastedUnits(nums[0], had).warns], [nums.slice(495, 500), []]);
  const full = pastedUnits('1234567', nums.slice(0, 500).map((number) => ({ brand: 'samsung', number })));
  assert.deepEqual([full.canPut, full.warns], [false, ['한 번에 500대까지라 1대는 안 들어가요. 넣은 폰부터 끝낸 다음에 붙여 주세요']]);
  // 재고조사는 2,000대까지예요. 긴 글의 뒤쪽도 금액 · 나간 폰을 가려내요.
  const tail = '갤럭시 S26 256 블랙 1234567 1250000\n갤럭시 S26 256 블랙 7654321 판매';
  const big = pastedUnits(`${nums.slice(0, 1990).join('\n')}\n${tail}`, [], undefined, 2000);
  assert.deepEqual([big.phones.length, big.rows.slice(-2).map((r) => [r.number, !!r.warn]), big.infos], [1992, [['1234567', false], ['7654321', true]], ['금액으로 보이는 숫자 1개는 뺐어요: 1250000']]);
  assert.match(pastedUnits(nums.join('\n'), [], undefined, 2000).warns[0], /^한 번에 2,000대까지라 뒤의 100대는 안 들어가요/);
  // 긴 시트의 뒤쪽도 첫 줄의 머리(판매일)를 보고 읽어요. 한 줄에 여럿이면 더 잘게 나눠 읽어요.
  const sheet = pastedUnits(`모델\t일련번호\t판매일\n${nums.slice(0, 600).map((n, i) => `SM-S942N_256G\t${n}\t${i === 599 ? '2026-12-20' : ''}`).join('\n')}`, [], undefined, 2000);
  assert.deepEqual([sheet.rows.length, sheet.rows.filter((r) => r.warn).map((r) => r.number)], [600, [nums[599]]]);
  const wide = pastedUnits(`${nums.slice(0, 800).join(', ')}\n${nums.slice(800, 1500).join(', ')}\n`.replace(/((?:\d+, ){9}\d+), /g, '$1\n') + tail, [], undefined, 2000);
  assert.deepEqual([wide.rows.length, wide.rows.filter((r) => r.warn).map((r) => r.number), wide.infos.length], [1502, ['7654321'], 1]);
});

test('askNumbers: 번호 찾기는 번호 꼴만 서버에 물어요(손님 이름 · 전화 · 주민번호는 안 나가요)', () => {
  const same = (text, numbers, dropped, unsure = 0) => assert.deepEqual(askNumbers(text), { numbers, dropped, unsure }, JSON.stringify(text));
  same('김가상\n010-1234-5678\n900101-1234567\n1234567', ['1234567'], 3);
  same('김가상, 010 1234 5678, 900101.1234567, QW3RT5YU8P', ['QW3RT5YU8P'], 3);
  // 어떤 모양으로 적어도 안 나가요.
  for (const text of ['01012345678', '010-1234-5678', '1234-5678', '02-123-4567', '900101', '19900101', '900101-1******', '900101 1234567', '900101\t1234567', '김가상 900101', '110-123-456789',
    '1234-5678-1234-5678', '서울시 가상구 가상로 123', 'M12345678', '김가상12', '3시쯤요ㅎㅎ', 'kim1234567@example.com', '김가상1234567890']) {
    assert.deepEqual(askNumbers(text).numbers, [], text);
    assert.ok(askNumbers(text).dropped > 0, text);
  }
  // 갤럭시 7자리(앞의 0이 빠진 6자리 · 잘못 친 8자리도) · 아이폰 · 옛 번호는 물어요. 글자가 바뀐 채 찍힌 번호도요.
  same('0000001\n123456\n00000012\nTESTSN0001\nR58N12345AB\nC8PTESTSN012\nㅂㅈ3ㄱㅅ5ㅛㅕ8ㅔ', ['0000001', '123456', '00000012', 'TESTSN0001', 'R58N12345AB', 'C8PTESTSN012', 'QW3RT5YU8P'], 0);
  same('000 0001', ['0000001'], 0);
  same('갤럭시 S26 256 블랙 1234567 1250000', ['1234567'], 1); // 금액
  for (const gap of ['\t', ' ', '.']) same(`261223${gap}1234567`, ['1234567'], 0);
  same('261223-1234567', [], 1); // 아기의 주민번호일 수도 있어요
  // 시트의 줄: 점 · 줄표로 적은 20년대 날짜는 들어온 날이고, 모델이 바로 옆 칸이면 그 폰의 번호예요. 손님의 이름과 전화가 같이 있어도 찾아요.
  same('S22 256 블랙\t22.07.03\t3456789\t김가상\t010-1234-5678', ['3456789'], 0);
  same('모델\t입고일\t번호\t거래처\t연락처\nS22 256 블랙\t22.07.03\t3456789\t가상통신\t010-1234-5678\nS23 256 크림\t2023-02-17\t4567891\t가상통신\t010-1234-5678', ['3456789', '4567891'], 5);
  same('김가상\t900101\t1234567\tS26 256 블랙\t010-1234-5678', ['1234567'], 0);
  same('900101\t1234567\tS26\n김가상\t010-1234-5678', ['1234567'], 1);
  // 그 밖에는 안 찾고 까닭을 말해요. 날짜 바로 앞이 사람의 이름이면 태어난 날이고, 탭 없이 이어 적은 줄은 모델이 옆에 있어도 주민번호일 때가 많아요.
  same('김가상\t900101\t1234567\t010-1234-5678', [], 2, 1);
  same('김가상\n010-1234-5678\n900101\n1234567', [], 4, 1);
  same('S22 256 블랙\t220703\t3456789\t김가상\t010-1234-5678', [], 1, 1);
  for (const row of ['김가상\t22.07.03\t3456789\t010-1234-5678', '김가상 22.07.03 3456789 010-1234-5678', '김가상 22.07.03 3456789 S26 256 블랙 010-1234-5678', 'S26 256 블랙 90.01.01 1234567 김가상 010-1234-5678']) same(row, [], 1, 1);
  same(' \n , ', [], 0);
});

test('askNumbers: 20년대 날짜 뒤의 번호는 폰의 글이라는 증거(입고일 · 같은 줄의 모델)가 있을 때만 물어요. 아이의 주민번호 뒷자리일 수 있어요', () => {
  const tel = '010-1234-5678';
  const asks = (text) => { const { numbers, unsure } = askNumbers(text); return [numbers, unsure]; };
  for (const text of [
    `20.01.01 4234567 김새봄 ${tel}`, `김새봄\n20.01.01\n4234567\n${tel}`, `이름\t김새봄\n생년월일\t20.01.01\n뒷자리\t4234567\n연락처\t${tel}`, `김새봄(딸)\t20.01.01\t4234567\t${tel}`,
    `김새봄\t여\t20.01.01\t4234567\t${tel}`, `이준\t여\t20.01.01\t4234567\t${tel}`, `김새봄 어린이\t20.01.01\t4234567\t${tel}`, `김새봄\t${tel}\t20.01.01\t4234567`, `20.01.01\t4234567\t김새봄\t${tel}`, `20.01.01\t4234567\t이준\t${tel}`,
    `생년월일\t뒷자리\t이름\t연락처\n20.01.01\t4234567\t김새봄\t${tel}`, `20.01.01 4234567 ${tel}`,
    // 모델이나 '입고'가 있어도 사람의 이름이 같은 줄에 있으면 그 사람의 것일 수 있어요
    `20.01.01 4234567 김새봄 S26 256 블랙 ${tel}`, `S26 256 블랙 20.01.01 4234567 김새봄 ${tel}`, `S26 256 블랙 20.01.01 4234567 이준 ${tel}`, `S26 256 블랙\t이준\t20.01.01\t4234567\t${tel}`, `20.01.01\t4234567\t김새봄\tS26 256 블랙\t${tel}`, `김새봄\tS26 256 블랙\t20.01.01\t4234567\t${tel}`,
    `S26 입고되면 연락 주세요\n20.01.01 4234567 김새봄 ${tel}`, `S26 입고되면 연락 주세요\n김새봄\n20.01.01\n4234567\n${tel}`, `S26 256 블랙 7654321\n20.01.01 4234567 김새봄 ${tel}`,
  ]) assert.deepEqual(asks(text), [text.includes('7654321') ? ['7654321'] : [], 1], text);
  for (const text of [
    `모델\t입고일\t번호\t거래처\t연락처\nS22 256 블랙\t22.07.03\t3456789\t가상통신\t${tel}`, `입고일\t번호\t거래처\t연락처\n22.07.03\t3456789\t가상통신\t${tel}`, `입고일\t번호\t손님\t연락처\n22.07.03\t3456789\t김가상\t${tel}`, `번호\t연락처\n매입일\t22.07.03\n번호\t3456789\n연락처\t${tel}`,
    `모델\t입고일\t일련번호\nS26 256\t22.07.03\t3456789`, `S22 256 블랙\t22.07.03\t3456789\t가상통신\t${tel}`, `S22 256 블랙\t22.07.03\t3456789\t김가상\t${tel}`, `가상통신\tS22 256 블랙\t22.07.03\t3456789\t${tel}`, `홍대\tS22 256 블랙\t22.07.03\t3456789\t가상통신\t${tel}`, `S22 256 하늘\t22.07.03\t3456789\t가상통신\t${tel}`,
    `입고일 22.07.03 3456789 가상통신 ${tel}`, `입고일: 22.07.03\n3456789\n가상통신 ${tel}`, `S22 256 블랙 22.07.03 3456789`, `S22 256 블랙 22.07.03 3456789 홍대`, `S22 256 블랙 22.07.03 3456789 가상통신 ${tel}`, `22.07.03 3456789 S22 256 블랙 가상통신 ${tel}`,
  ]) assert.deepEqual(asks(text), [['3456789'], 0], text);
});

// 접수 손님 글 나누기(PA-4, 설계 4-4). 규칙은 PC와 같은 파일(customer-split.js)이고, 두 화면이 같은지는 PC의 customer-split.test.mjs가 봐요.
// 손님 값은 모두 지어낸 값이에요.
const slipNow = (typed = {}) => ({
  kind: '개인', name: '', phone: '', rrn: '', agent: '', agent_rel: '', agent_phone: '', agent_rrn: '', addr: '',
  serial: '', usim: '', bank: '', account: '', holder: '', today: '2026-12-23', ...typed,
});
/** 칸에 들어가는 글자 수. 대리인 칸은 미성년자 · 법인일 때만 있어요(slip.js의 roomNow). */
const seen = (now) => (key) => (key.startsWith('agent') && now.kind === '개인' ? 0 : SLIP_FIELDS.find((f) => f.id === fidOf(key)).max);
const split = (text, now = slipNow(), room = seen(now)) => customerPaste(text, 'name', now, room, false, null);
const putsOf = (p) => Object.fromEntries(p.cells.map(([key, value]) => [fidOf(key), value]));
const noticeOf = (p, kind = '개인') => customerNotice(p.split, kind);
/** 셈한 것을 화면처럼 적어요. */
const write = (now, got) => Object.assign(now, got.kind ? { kind: got.kind } : {}, Object.fromEntries(got.cells));

test('손님 글을 빈 칸에만 나눠 넣고, 그대로 둔 칸과 못 넣은 글을 말해요', () => {
  assert.deepEqual(SPLIT_AT, ['cust.name', 'cust.phone', 'cust.rrn', 'cust.addr', 'cust.agent', 'cust.agent_rel', 'cust.agent_phone', 'cust.agent_rrn', 'deal.bank', 'deal.account', 'deal.holder']);
  const p = split('김가상\n010-1234-5678\n900101-1234567\n내일 오전에 개통 부탁드려요');
  assert.deepEqual(putsOf(p), { 'cust.name': '김가상', 'cust.phone': '010-1234-5678', 'cust.rrn': '900101-1234567' });
  assert.deepEqual(noticeOf(p), { at: 'name', lines: ['이름 · 전화 · 주민번호를 나눠 넣었어요', '이 글은 못 넣었어요: 내일 오전에 개통 부탁드려요'], button: '' });
  assert.equal(p.kind, '');
  // 이미 적힌 칸은 값이 달라도 그대로예요. 이름이 다르면 다른 손님의 글이라 하나도 안 넣어요.
  const kept = split('김가상 010-1234-5678\n서울시 가상구 가상로 12', slipNow({ name: '김가상', addr: '가상동 1' }));
  assert.deepEqual(putsOf(kept), { 'cust.phone': '010-1234-5678' });
  assert.deepEqual(noticeOf(kept).lines, ['전화를 넣었어요', '이름 · 주소는 이미 적혀 있어서 그대로 뒀어요']);
  const other = split('김가상 010-1234-5678\n서울시 가상구 가상로 12', slipNow({ name: '이가상', addr: '가상동 1' }));
  assert.deepEqual([other.cells, noticeOf(other).lines], [[], ['적힌 손님과 이름이 달라요. 새 손님이면 칸을 비우고 다시 붙여 주세요']]);
  // 하나도 안 넣었으면 되돌릴 것도 없어요.
  const none = split('김가상 010-1234-5678', slipNow({ name: '김가상', phone: '01012345678' }));
  assert.deepEqual([none.cells, none.split.undo, noticeOf(none).lines], [[], null, ['이름 · 전화는 이미 적혀 있어서 그대로 뒀어요']]);
  // 한 가지뿐이거나 손님 정보가 아닌 글은 나누지 않아요(지금처럼 그 칸에 그대로).
  for (const t of ['김가상', '010-1234-5678', '서울시 가상구 가상로 12 101동 202호', '안녕하세요', '']) assert.equal(split(t), null, t);
  // 계좌 · 일련번호 · 유심도 칸마다예요.
  const deal = split('김가상 010-1234-5678\n국민은행 123456-78-901234 김가상\n일련번호 1234567\n유심 eSIM');
  assert.deepEqual(putsOf(deal), { 'cust.name': '김가상', 'cust.phone': '010-1234-5678', 'deal.bank': '국민은행', 'deal.account': '123456-78-901234', 'deal.holder': '김가상', 'deal.serial': '1234567', 'deal.usim': 'eSIM' });
  assert.equal(noticeOf(deal).lines[0], '이름 · 전화 · 은행 · 계좌 · 예금주 · 일련번호 · 유심을 나눠 넣었어요');
  // 칸보다 긴 값은 넣지 않고 못 넣은 글로 보여요(넣으면 [접수]를 서버가 안 받아요).
  const long = split(`법인명: (주)${'가상상사유통'.repeat(8)}\n010-1234-5678`);
  assert.deepEqual(putsOf(long), { 'cust.phone': '010-1234-5678' });
  assert.ok(noticeOf(long).lines[1].startsWith('이 글은 못 넣었어요: 이름 (주)가상상사유통'), noticeOf(long).lines[1]);
});

test('화면에 없는 칸의 값은 말없이 버리지 않고, 구분은 저절로 안 바꿔요: 미성년자 · 법인이 뚜렷하면 바꾸고 넣는 단추를 줘요', () => {
  const minor = '김가상 120101-3234567 010-1234-5678\n법정대리인 이가상(모) 010-8765-4321 800101-2234567';
  const now = slipNow();
  const p = split(minor, now);
  write(now, p);
  assert.deepEqual([now.kind, putsOf(p)], ['개인', { 'cust.name': '김가상', 'cust.phone': '010-1234-5678', 'cust.rrn': '120101-3234567' }]);
  assert.deepEqual([noticeOf(p).lines[2], noticeOf(p).button], ['손님이 미성년자예요', '미성년자로 바꾸고 넣기']);
  const pressed = customerSwitch(p.split, now, seen(now));
  write(now, pressed);
  assert.deepEqual(now, slipNow({
    kind: '미성년자', name: '김가상', phone: '010-1234-5678', rrn: '120101-3234567',
    agent: '이가상', agent_rel: '모', agent_phone: '010-8765-4321', agent_rrn: '800101-2234567',
  }));
  assert.equal(noticeOf(pressed, '미성년자').lines[0], '구분을 미성년자로 바꿨어요');
  // 성인이면 구분은 그대로 두고, 대리인 값은 못 넣은 글로 보여요.
  const adult = split(minor.replace('120101-3', '900101-1'));
  assert.deepEqual([adult.kind, noticeOf(adult).button], ['', '']);
  assert.deepEqual(Object.keys(putsOf(adult)), ['cust.name', 'cust.phone', 'cust.rrn']);
  assert.ok(noticeOf(adult).lines[1].startsWith('이 글은 못 넣었어요: 대리인 이가상, 관계 모, 대리인 연락처 010-8765-4321'), noticeOf(adult).lines[1]);
  assert.equal(noticeOf(adult).lines[2], '구분이 개인이라 대리인 칸이 없어요. 구분을 바꾸고 다시 붙여 주세요');
  // 법인번호는 생년월일처럼 보이는 것이 많아서(110111-…) 번호가 아니라 이름표로 봐요. 사람이 고른 구분은 단추로도 안 바꿔요.
  const corpText = '법인명: (주)가상상사\n법인번호 110111-1234567\n대표 김가상 010-1234-5678';
  const corpNow = slipNow();
  const corp = split(corpText, corpNow);
  write(corpNow, corp);
  assert.deepEqual([corpNow.kind, noticeOf(corp).button], ['개인', '법인으로 바꾸고 넣기']);
  const corpPressed = customerSwitch(corp.split, corpNow, seen(corpNow));
  write(corpNow, corpPressed);
  assert.deepEqual(corpNow, slipNow({ kind: '법인', name: '(주)가상상사', rrn: '110111-1234567', agent: '김가상', agent_rel: '대표', agent_phone: '010-1234-5678' }));
  assert.deepEqual(noticeOf(corpPressed, '법인').lines, ['구분을 법인으로 바꿨어요', '이름 · 법인번호 · 대리인 · 관계 · 대리인 연락처를 나눠 넣었어요']);
  assert.equal(noticeOf(split(corpText, slipNow({ kind: '미성년자' })), '미성년자').button, '');
  // 이름표가 붙은 틀린 주민번호는 적힌 그대로 넣어요([접수] 때 검사가 알려요). 법인으로 보지 않아요.
  const typo = split('김가상 010-1234-5678 주민번호 901301-1234567');
  assert.deepEqual([noticeOf(typo).button, putsOf(typo)['cust.rrn']], ['', '901301-1234567']);
  // 유선 상담에는 일련번호 칸이 없어요.
  const wired = split('김가상 010-1234-5678\n일련번호 1234567', slipNow(), (key) => (key === 'serial' ? 0 : 200));
  assert.deepEqual(noticeOf(wired).lines, ['이름 · 전화를 나눠 넣었어요', '이 글은 못 넣었어요: 일련번호 1234567']);
});

test('[되돌리기]는 넣은 값 그대로인 칸만 비우고, 그 뒤에 사람이 고친 칸은 그대로예요', () => {
  const now = slipNow({ addr: '가상동 1' });
  const p = split('김가상 010-1234-5678 900101-1234567', now);
  write(now, p);
  now.phone = '010-9999-0000';
  write(now, customerBack(p.split, now));
  assert.deepEqual([now.name, now.phone, now.rrn, now.addr], ['', '010-9999-0000', '', '가상동 1']);
  // 단추로 바꾼 구분은 대리인 칸이 다 비었을 때만 돌려요(사람이 적은 대리인을 숨기지 않게).
  for (const [agent, kind] of [['이가상', '개인'], ['박가상', '미성년자']]) {
    const kid = slipNow();
    const kidPaste = split('김가상 120101-3234567\n법정대리인 이가상(모) 010-8765-4321', kid);
    write(kid, kidPaste);
    const pressed = customerSwitch(kidPaste.split, kid, seen(kid));
    write(kid, pressed);
    kid.agent = agent;
    write(kid, customerBack(pressed.split, kid));
    assert.deepEqual([kid.kind, kid.agent, kid.agent_phone], [kind, kind === '개인' ? '' : agent, '']);
  }
});

test('serialPaste: 줄을 통째로 붙여도 번호 하나만, 여럿이거나 없으면 까닭을 말하고, 치는 글은 막지 않아요', () => {
  assert.deepEqual(serialPaste('SM-S942N_256G\t블랙\t1234567\tLG U+'), { value: '1234567', note: '' });
  assert.deepEqual(serialPaste('qw3rt5yu8p\n'), { value: 'QW3RT5YU8P', note: '' });
  assert.deepEqual(serialPaste('1234567\n7654321'), { value: '', note: '번호가 2개예요(1234567 · 7654321). 팔 폰의 번호 하나만 붙여 주세요' });
  assert.deepEqual(serialPaste('안녕하세요 가상입니다'), { value: '', note: '이 글에서 일련번호를 못 찾았어요(갤럭시 7자리 숫자, 아이폰 10자리)' });
  for (const t of ['12', 'QW', 'R58N12345', '490154203237518', '123 4567']) assert.equal(serialPaste(t), null, t);
  // 손님 번호는 일련번호로 넣지도 묻지도 않아요(칸에 들어가면 서버에 재고를 물어요). 까닭에도 그 글을 안 적어요.
  for (const t of ['900101-1234567', '9001011234567', '010-1234-5678', '김가상 010-1234-5678', '010-1234-5678\n010-8765-4321']) {
    assert.deepEqual(serialPaste(t), { value: '', note: '이 글에서 일련번호를 못 찾았어요(갤럭시 7자리 숫자, 아이폰 10자리)' }, t);
  }
  assert.equal(serialPaste('김가상 010-1234-5678 일련번호 1234567').value, '1234567');
  assert.equal(serialPaste('1111111\n2222222\n3333333\n4444444').note, '번호가 4개예요(1111111 · 2222222 · 3333333 …). 팔 폰의 번호 하나만 붙여 주세요');
  // 손님 글의 주민번호는 앞뒤를 어떻게 떼어 적어도 뒤 일곱 자리가 일련번호가 아니에요(설치 전 점검 LASTGUEST-1). 진짜 일련번호가 같이 있으면 그 번호만이에요.
  for (const rrn of [
    '90.01.01 1234567', '90.01.01-1234567', '1990.01.01 1234567', '90년 1월 1일 1234567', '90년 1월 1일생 1234567', '900101생 1234567', '900101 뒷자리 1234567', '900101 (뒤) 1234567', '900101 / 1234567',
    '앞 900101 뒤 1234567', '900101\n1234567', '900101-\n1234567', '900101\t1234567',
  ]) {
    const guest = `이름: 김가상\n주민번호: ${rrn}\n연락처: 010-1234-5678`;
    assert.deepEqual(serialPaste(guest, 2026), { value: '', note: '이 글에서 일련번호를 못 찾았어요(갤럭시 7자리 숫자, 아이폰 10자리)' }, rrn);
    assert.deepEqual(serialPaste(`${guest}\n일련번호: 7654321`, 2026), { value: '7654321', note: '' }, `${rrn} + 일련번호`);
  }
  for (const t of ['김가상 90.01.01 1234567 010-1234-5678', '김가상 90년 1월 1일 1234567 010-1234-5678', '김가상 900101생 1234567 010-1234-5678']) assert.equal(serialPaste(t, 2026).value, '', t);
  // 넓은 숫자(전각)로 적은 주민번호도 같아요. 폰 번호는 넓은 숫자여도 넣어요.
  const wide = (t) => t.replace(/\d/g, (d) => String.fromCharCode(0xff10 + Number(d)));
  for (const t of ['900101 1234567', '90.01.01 1234567', '900101 뒤 1234567', '김가상 900101 1234567 010-1234-5678']) assert.deepEqual(serialPaste(wide(t), 2026), { value: '', note: '이 글에서 일련번호를 못 찾았어요(갤럭시 7자리 숫자, 아이폰 10자리)' }, wide(t));
  assert.deepEqual(serialPaste(wide('S26 256 블랙 7654321'), 2026), { value: '7654321', note: '' });
  // 들어온 날 뒤의 번호는 3 · 4로 시작해도 진짜 일련번호예요.
  for (const t of ['25.12.01 3234567', '251201 3234567', '2025-12-01 3234567', '25년 12월 1일 3234567', '261223 4234567', 'S26 256 블랙 25.12.01 3234567']) assert.deepEqual(serialPaste(t, 2026), { value: t.slice(-7), note: '' }, t);
  // 괄호나 요일을 붙여 적은 들어온 날도 같아요. 생일일 수밖에 없는 앞자리나 뒷자리라고 적은 것은 그대로 안 넣어요.
  for (const t of ['(25.12.01) 3234567', '25.12.01(월) 3234567', '(251201) 3234567', 'S26 256 블랙 (251201) 3234567', '25/12/01(월) 4234567', '25.12.01 자 3234567', '25년 12월 1주 3234567']) assert.deepEqual(serialPaste(t, 2026), { value: t.slice(-7), note: '' }, t);
  for (const t of ['(200101) 4234567', '김가상(900101) 1234567', '김가상(90.01.01) 1234567', '김새봄(250315) 3234567', '김새봄 (25.03.15) 3234567', '김새봄 25.03.15(여) 4234567', '(251201 뒤) 3234567', '251201생 3234567']) assert.deepEqual(serialPaste(t, 2026), { value: '', note: '이 글에서 일련번호를 못 찾았어요(갤럭시 7자리 숫자, 아이폰 10자리)' }, t);
});

test('looseCarrier: 저절로 채웠거나 아직 모르는 통신사만 다시 정해요', () => {
  for (const [carrier, carrier_by, want] of [
    ['unknown', null, true], [undefined, undefined, true], ['SKT', 'supplier', true], ['SKT', 'model', true], ['SKT', 'guess', true],
    ['SKT', null, false], ['unknown', 'hand', false], ['SKT', 'hand', false], ['SKT', 'text', false], ['자급제', 'label', false],
  ]) assert.equal(looseCarrier({ carrier, carrier_by }), want, `${carrier} · ${carrier_by}`);
});

test('carrierFills: 모르는 폰만 거래처의 통신사로, 거래처의 것을 모르면 그 모델이 늘 쓰던 통신사로', () => {
  const dp = (number, carrier, carrier_by = null, o = {}) => ({ phone: { brand: '갤럭시', number, ...o }, carrier, carrier_by });
  const phones = [dp('0000001', 'unknown'), dp('0000002', 'KT', 'hand'), dp('0000003', 'unknown', 'hand'), dp('0000004', 'unknown'), dp('0000005', 'SKT', 'model'), dp('0000006', 'SKT', 'supplier')];
  const usual = new Map([['0000001', 'LG U+'], ['0000002', 'SKT'], ['0000003', 'SKT'], ['0000005', 'LG U+'], ['0000006', 'KT']]);
  const got = (own) => carrierFills(phones, own, (x) => usual.get(x.phone.number), LISTS.carriers).map((f) => [f.dp.phone.number, f.carrier, f.carrier_by]);
  assert.deepEqual(got(null), [['0000001', 'LG U+', 'model'], ['0000005', 'LG U+', 'model'], ['0000006', 'KT', 'model']]);
  // 앞 거래처의 통신사로 넣은 폰(0000006)은 1/3에서 바꿀지 물어요(carrierFollow): 여기서 말없이 바꾸지 않아요.
  assert.deepEqual(got('KT'), [['0000001', 'KT', 'supplier'], ['0000004', 'KT', 'supplier'], ['0000005', 'KT', 'supplier']]);
  // 붙인 글로 채운 위 칸의 통신사로 들어간 폰은 거래처의 것으로만 다시 정해요: 모델이 늘 쓰던 것보다 그 글이 이 입고에 가까워요(다르면 카드에 노란 글).
  const guess = [dp('0000007', 'KT', 'guess')];
  assert.deepEqual([carrierFills(guess, null, () => 'LG U+', LISTS.carriers), carrierFills(guess, 'SKT', () => 'LG U+', LISTS.carriers).map((f) => [f.carrier, f.carrier_by])], [[], [['SKT', 'supplier']]]);
  // 새 칸이 없는 옛 서버면 아무것도 안 바꿔요. 설정에 없는 통신사도 안 채워요.
  assert.deepEqual(carrierFills(phones, null, () => undefined, LISTS.carriers), []);
  assert.deepEqual(carrierFills(phones, null, () => '없는통신', LISTS.carriers), []);
  assert.deepEqual(phones.map((p) => p.carrier), ['unknown', 'KT', 'unknown', 'unknown', 'SKT', 'SKT'], '셈만 하고 바꾸지 않아요');
});

test('usualText: 지금까지 늘 쓰던 통신사와 다를 때만 노란 글', () => {
  assert.equal(usualText('이 거래처는', 'LG U+', 'SKT'), '이 거래처는 지금까지 늘 LG U+였어요');
  // 몇 대뿐이거나 다른 것도 섞여 있었으면 '늘'이라고 하지 않아요(PC [입고하기]와 같은 말). 서버가 안 알려 주면(예전 서버) 예전 말이에요.
  assert.deepEqual(['few', 'most', 'all', undefined].map((how) => usualText('이 모델은', 'KT', 'SKT', how)),
    ['이 모델은 지난번에 KT였어요', '이 모델은 지금까지 거의 KT였어요', '이 모델은 지금까지 늘 KT였어요', '이 모델은 지금까지 늘 KT였어요']);
  for (const [who, by] of [['이 거래처는', 'supplier'], ['이 모델은', 'model']]) for (const how of ['few', 'most', 'all']) for (const usual of ['KT', '알뜰폰']) {
    assert.equal(usualText(who, usual, 'SKT', how), usualCarrierText(usual, by, how));
  }
  assert.equal(GUESS_CARRIER, PC_GUESS_CARRIER);
  assert.equal(usualText('이 모델은', '알뜰폰', 'unknown'), '이 모델은 지금까지 늘 알뜰폰이었어요');
  assert.equal(usualText('이 거래처는', 'SKT', 'SKT'), '');
  for (const none of [null, undefined, '']) assert.equal(usualText('이 거래처는', none, 'SKT'), '');
});

test("planRows · doubtText: 'S26 + 자급제'처럼 S26+인지 모르는 폰은 모델이 맞는지 물어요. 번호만 붙일 때는 모델을 안 봐서 안 물어요", () => {
  const PLUS = '플러스(+) · 울트라(U) · 프로(P)인지 확실하지 않아요. 모델이 맞나요?';
  for (const text of ['S26 + 자급제 1234567', 'S26 + SKT 1234567', '+\tS26 256 블랙\t1234567']) {
    const p = plan(text);
    assert.deepEqual([planRows(p).map((r) => r.warn), p.phones.map((dp) => dp.phone.pasted.doubts)], [[PLUS], [['plus']]], text);
  }
  assert.match(planRows(plan('S26 + SKT 1234567 취소'))[0].warn, /모델이 맞나요\? · 원래 글을 한 번 더 봐 주세요\. 취소/);
  assert.deepEqual(pastedUnits('S26 + 자급제 1234567\nS26 + SKT 7654321 취소', []).rows.map((r) => r.warn), ['', '맞는 폰인가요? 판매 · 취소 · 반품 같은 말이 곁에 있거나 다른 번호일 수 있어요']);
});

test('planRows · doubtText: 창에 보일 줄은 번호 · 모델 글 · 글에 적힌 통신사 · 불량 · 비고와 노란 글이에요', () => {
  const p = plan('모델\t일련번호\t통신사\t비고\nSM-S942N_256G 블랙\t234567\tKT\t불량 박스 찍힘\nUIP17PR-256\tQW3RT5YU8P\tSKT\t\n\t7654321\tSKT\t');
  const rows = planRows(p);
  assert.deepEqual(rows.map((r) => r.number), ['0234567', 'QW3RT5YU8P', '7654321']);
  assert.ok(rows[0].text.startsWith('SM-S942N_256G 블랙 · KT') && rows[0].warn === '앞의 0이 빠진 것 같아 채웠어요', JSON.stringify(rows[0]));
  assert.deepEqual([rows[1].text, rows[1].warn], ['UIP17PR-256 · SKT', '']);
  // 모델이 없으면 상품 바코드라도, 그것도 없으면 모른다고 해요. 저절로 채운 통신사는 줄마다 쓰지 않아요.
  const bare = plan('8806097679431\n1234567', emptyDraft({ supplier_id: 4 }));
  assert.deepEqual(planRows(bare).map((r) => r.text), ['상품 바코드 8806097679431']);
  // 글에 불량이라고 적힌 폰만 불량이에요.
  const broken = plan('SM-S942N_256G 블랙\n1234567 (불량)\n7654321', emptyDraft({ supplier_id: 4 }));
  assert.deepEqual(broken.phones.map((dp) => dp.defect), [true, false]);
  assert.deepEqual(planRows(broken).map((r) => r.text), ['SM-S942N_256G 블랙 · 불량', 'SM-S942N_256G 블랙']);
  assert.deepEqual(planRows(plan('1234567')).map((r) => [r.text, r.warn]), [['모델 모름', '']]);
  assert.deepEqual([doubtText({ pasted: { doubts: ['money', 'ask'] } }), doubtText({ pasted: null }), doubtText({}), doubtText({ pasted: { doubts: ['처음 보는 것'] } })],
    ['금액일 수도 있어요. 번호가 맞나요? · 원래 글을 한 번 더 봐 주세요. 취소 · 반품이나 다른 거래처 이야기가 곁에 있거나, 번호 · 색 · 통신사 · 입고가가 확실하지 않아요', '', '', '']);
});
