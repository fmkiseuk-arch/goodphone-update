// 앱 화면 규칙(ui/inv/app-extra.js) 시험(node --test, 패키지 없음): 첫 화면 글 · 하던 일 · 뒤로 가기 단계 · 찍어서 처리.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REASONS, byModel, expectProgress, homeDoing, homeTodo, missingSorted, modelSummary, navStep, openCount, roundText, sellConfirmText, sendConfirmText,
} from '../ui/inv/app-extra.js';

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

test('openCount: 3대까지는 펼쳐 둬요', () => {
  assert.equal(openCount(1), true);
  assert.equal(openCount(3), true);
  assert.equal(openCount(4), false);
  assert.equal(openCount(0), false);
});

test('REASONS: 사유가 필요한 일 넷, 글은 1~40자이고 확인이 아니에요', () => {
  assert.deepEqual(Object.keys(REASONS).sort(), ['cancel_send', 'receive_other', 'revive', 'take_over']);
  assert.deepEqual(REASONS.revive, ['개통 철회', '손님이 돌려줬어요']);
  for (const list of Object.values(REASONS)) {
    assert.ok(list.length >= 2);
    for (const t of list) {
      assert.ok(t.length >= 1 && t.length <= 40, t);
      assert.notEqual(t.trim(), '확인');
    }
  }
});

test('expectProgress: 받기 전 찍음·안 찍힘, 받은 뒤 받음·남음, 안 찍힌(안 받은) 줄', () => {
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

test('homeTodo: 받을 이동 n건 · 보내기 대기 n건(고칠 것이 있으면 ⚠)', () => {
  assert.deepEqual(homeTodo({ incoming: 2, outbox: { sending: 0, needs_fix: 0 } }), { moves: '받을 이동 2건', outbox: '보내기 대기 0건' });
  assert.deepEqual(homeTodo({ incoming: 0, outbox: { sending: 1, needs_fix: 1 } }), { moves: '받을 이동 0건', outbox: '보내기 대기 2건 ⚠' });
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
});

test('app-extra.js는 화면·저장소·시계를 쓰지 않아요(순수 규칙)', () => {
  const text = readFileSync(FILE, 'utf8');
  for (const bad of ['document', 'window', 'localStorage', 'sessionStorage', 'Date.now', 'new Date()']) {
    assert.ok(!text.includes(bad), `app-extra.js에 ${bad}`);
  }
});
