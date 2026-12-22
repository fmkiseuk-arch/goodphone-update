// 입고 화면 규칙 파일(intake-extra.js, 화면 U3 Task 4) 시험. 단말 번호·모델은 지어낸 값이에요.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as X from '../intake-extra.js';

const M1 = { model_id: 11, model_name_id: 1, model_name: 'M1', pet_name: '펫', colour: '그레이', release_price: 319000 };
const M2 = { model_id: 21, model_name_id: 2, model_name: 'M2', pet_name: null, colour: '블랙', release_price: 200000 };
const unit = (id, o) => Object.assign({
  unit_id: id, number: `000000${id}`, state: 'pending', model: null, carrier: 'SKT', cost: null, payment: null,
}, o);

// 살아 있는 넷(모델 둘 중 M1이 2대, 이름 없음 1) + 반려 하나. 통신사는 SKT 2 · 모름 1 · KT 1.
const UNITS = [
  unit(1, { model: M1, cost: 250000 }),
  unit(2, { model: M1 }),
  unit(3, { model: M2, carrier: 'unknown' }),
  unit(4, { carrier: 'KT' }),
  unit(5, { model: M1, state: 'rejected' }),
];
const KST = 9 * 3600 * 1000;
const at = (y, m, d, hh = 10) => Date.UTC(y, m - 1, d, hh) - KST;

describe('입고가 안내', () => {
  test('확인하면 출고가 · 원가 대기 · 빈 글', () => {
    assert.equal(X.costHint(unit(1, { model: M1 }), 'release_price'), '확인하면 319,000원');
    assert.equal(X.costHint(unit(1, { model: M1 }), 'cost_wait'), '');
    assert.equal(X.costHint(unit(1), 'release_price'), '');
    assert.equal(X.costHint(unit(1, { model: { ...M1, release_price: null } }), 'release_price'), '');
    assert.equal(X.costHint(unit(1, { model: M1, state: 'stock' }), 'release_price'), '원가 대기');
    assert.equal(X.costHint(unit(1, { model: M1, cost: 1 }), 'release_price'), '');
    assert.equal(X.costHint(unit(1, { model: M1, state: 'stock', cost: 0 }), null), '');
  });
  test('확인 전에 팔린 폰도 [확인]이 출고가를 넣으니 같은 안내예요(점검 STOCK-4)', () => {
    const sold = o => unit(1, { model: M1, state: 'out', confirmed: false, ...o });
    assert.equal(X.costHint(sold(), 'release_price'), '확인하면 319,000원');
    assert.equal(X.costHint(sold(), 'cost_wait'), '');
    assert.equal(X.costHint(sold({ model: { ...M1, release_price: null } }), 'release_price'), '');
    assert.equal(X.costHint(sold({ cost: 300000 }), 'release_price'), '');
    // 확인이 끝난 나간 폰 · 이동중 · 고객분출은 [확인]이 더 넣지 않아요.
    assert.equal(X.costHint(sold({ confirmed: true }), 'release_price'), '');
    assert.equal(X.costHint(unit(1, { model: M1, state: 'transit', confirmed: true }), 'release_price'), '');
    assert.equal(X.costHint(unit(1, { model: M1, state: 'customer_out', confirmed: true }), 'release_price'), '');
    // 요약은 그대로 살아 있는 폰만 세요.
    const s = X.batchSummary([unit(1, { model: M1 }), sold({ unit_id: 2 })], 'release_price');
    assert.equal(s.auto, 1);
    assert.equal(s.empty, 0);
  });
});

describe('작업 줄 요약', () => {
  test('모델·통신사·입고가를 세요(반려는 빼요)', () => {
    const s = X.batchSummary(UNITS, 'release_price');
    assert.deepEqual(s.models, [
      { label: 'M1 · 펫 · 그레이', n: 2 }, { label: 'M2 · 블랙', n: 1 }, { label: '이름 없음', n: 1 },
    ]);
    assert.deepEqual(s.carriers, [{ label: 'SKT', n: 2 }, { label: '모름', n: 1 }, { label: 'KT', n: 1 }]);
    assert.equal(s.empty, 1);
    assert.equal(s.auto, 2);
    assert.equal(s.sum, 250000);
    assert.equal(UNITS[0].cost, 250000, '받은 값은 그대로');
  });
  test('확인 전에 팔린 폰도 모델·통신사 수에 세요([확인]을 막는 폰과 같게, 점검 MFLOWSTOCK-2)', () => {
    const units = confirmed => [
      unit(1, { model: M1, carrier: 'SKT' }),
      unit(2, { state: 'out', confirmed, model: null, carrier: 'unknown' }),
      unit(3, { state: 'out', confirmed, model: M2, carrier: 'KT' }),
    ];
    const s = X.batchSummary(units(false), 'cost_wait');
    assert.deepEqual(s.models, [{ label: 'M1 · 펫 · 그레이', n: 1 }, { label: 'M2 · 블랙', n: 1 }, { label: '이름 없음', n: 1 }]);
    assert.deepEqual(s.carriers, [{ label: 'SKT', n: 1 }, { label: '모름', n: 1 }, { label: 'KT', n: 1 }]);
    // 확인이 끝난 나간 폰은 세지 않아요.
    const done = X.batchSummary(units(true), 'cost_wait');
    assert.deepEqual(done.models, [{ label: 'M1 · 펫 · 그레이', n: 1 }]);
    assert.deepEqual(done.carriers, [{ label: 'SKT', n: 1 }]);
    // 입고가 수는 그대로 확인 전·재고 폰만이에요.
    assert.equal(s.empty, 1);
  });
  test('글', () => {
    const t = X.summaryText(X.batchSummary(UNITS, 'release_price'));
    assert.equal(t.models, 'M1 · 펫 · 그레이 2대 · M2 · 블랙 1대 · 이름 없음 1대');
    assert.equal(t.carriers, 'SKT 2대 · 모름 1대 · KT 1대');
    assert.equal(t.cost, '빈 입고가 1 · 확인하면 출고가 2 · 합계 250,000원');
    assert.equal(X.summaryText(X.batchSummary(UNITS, 'cost_wait')).cost, '빈 입고가 3 · 합계 250,000원');
    assert.equal(X.summaryText(X.batchSummary([], null)).cost, '빈 입고가 0 · 합계 0원');
  });
});

describe('모델별 입고가', () => {
  test('모델 있는 반려 아닌 폰만, 처음 나온 차례 · 빈 칸 번호', () => {
    const g = X.modelGroups(UNITS);
    assert.deepEqual(g.map(x => x.model.model_id), [11, 21]);
    assert.deepEqual(g[0].units.map(u => u.unit_id), [1, 2]);
    assert.deepEqual(g[0].empty, [2]);
    assert.deepEqual(g[1].empty, [3]);
  });
  test('판매·이동중·고객분출 폰도 무리에 들어가 [넣기]가 빈 칸을 채워요(반려만 빼요, 점검 MFLOWSTOCK-1)', () => {
    const units = [
      unit(1, { model: M1 }),
      unit(2, { model: M1, state: 'out', confirmed: true }),
      unit(3, { model: M1, state: 'transit' }),
      unit(4, { model: M1, state: 'rejected' }),
      unit(5, { model: M1, state: 'customer_out', cost: 250000 }),
      unit(6, { state: 'out', confirmed: false }),
    ];
    const g = X.modelGroups(units);
    assert.equal(g.length, 1);
    assert.deepEqual(g[0].units.map(u => u.unit_id), [1, 2, 3, 5]);
    assert.deepEqual(g[0].empty, [1, 2, 3]);
    // 모델의 폰이 모두 팔렸어도 줄이 있어요.
    assert.deepEqual(X.modelGroups([unit(7, { model: M2, state: 'out', confirmed: true })])[0].empty, [7]);
  });
  test('지난 입고가는 모델명으로 찾아요', () => {
    const lc = [{ model_name_id: 2, cost: 190000, at: 5 }, { model_name_id: 1, cost: 300000, at: 7 }];
    assert.deepEqual(X.lastCostOf(lc, M1), { cost: 300000, at: 7 });
    assert.equal(X.lastCostOf(lc, { ...M1, model_name_id: 9 }), null);
    assert.equal(X.lastCostOf(lc, null), null);
    assert.equal(X.lastCostOf(undefined, M1), null);
  });
  test('지난 입고가 글은 한국 날짜(자정 직후도)', () => {
    assert.equal(X.lastText({ cost: 290000, at: at(2026, 12, 3) }), '지난번 290,000원 (12월 3일)');
    assert.equal(X.lastText({ cost: 0, at: at(2027, 1, 1, 0) }), '지난번 0원 (1월 1일)');
    assert.equal(X.lastText(null), '');
  });
});

describe('폰 줄에서 고칠 수 있는 것(점검 STOCK-1 · STOCK-4)', () => {
  test('입고가·통신사·비고 칸: 반려만 빼고 모두', () => {
    for (const state of ['pending', 'stock', 'transit', 'customer_out', 'out']) {
      assert.equal(X.unitEditable(unit(1, { state })), true, state);
    }
    assert.equal(X.unitEditable(unit(1, { state: 'rejected' })), false);
  });
  test('[이름 붙이기]·통신사 한꺼번에: 확인 전·재고와 확인 전에 팔린 폰만', () => {
    assert.equal(X.unitNameable(unit(1)), true);
    assert.equal(X.unitNameable(unit(1, { state: 'stock', confirmed: true })), true);
    assert.equal(X.unitNameable(unit(1, { state: 'out', confirmed: false })), true);
    // 확인이 끝난 나간 폰, 확인 표시를 모르는 나간 폰은 아니에요.
    assert.equal(X.unitNameable(unit(1, { state: 'out', confirmed: true })), false);
    assert.equal(X.unitNameable(unit(1, { state: 'out' })), false);
    for (const state of ['transit', 'customer_out', 'rejected']) {
      assert.equal(X.unitNameable(unit(1, { state, confirmed: false })), false, state);
    }
  });
});

describe('표 복사', () => {
  test('반려만 빼고 모두(판매·이동중·고객분출도), 번호⇥모델명⇥색상⇥통신사⇥입고가⇥결제(점검 STOCK-2)', () => {
    const X1 = { model_name: 'SM-X', colour: '그레이' };
    const units = [
      unit(1, { model: X1, cost: 250000, payment: '여신' }),
      unit(2, { model: X1, carrier: 'unknown', state: 'stock' }),
      unit(3, { model: X1, state: 'rejected' }),
      unit(4, { model: X1, state: 'out' }),
      unit(5, { model: X1, state: 'transit', cost: 1000 }),
      unit(6, { model: X1, state: 'customer_out' }),
    ];
    assert.equal(X.copyTable(units), [
      '0000001\tSM-X\t그레이\tSKT\t250000\t여신',
      '0000002\tSM-X\t그레이\t모름\t\t',
      '0000004\tSM-X\t그레이\tSKT\t\t',
      '0000005\tSM-X\t그레이\tSKT\t1000\t',
      '0000006\tSM-X\t그레이\tSKT\t\t',
    ].join('\n'));
    assert.equal(X.copyTable([unit(7)]), '0000007\t\t\tSKT\t\t');
    assert.equal(X.copyTable([unit(3, { state: 'rejected' })]), '');
  });
  test('모델별 [번호 복사]: 그 모델의 반려 아닌 폰 모두(요약의 입고가 수는 살아 있는 폰만 그대로)', () => {
    const units = [
      unit(1, { model: M1 }),
      unit(2, { model: M1, state: 'out' }),
      unit(3, { model: M1, state: 'transit' }),
      unit(4, { model: M1, state: 'rejected' }),
      unit(5, { model: M2 }),
      unit(6),
    ];
    assert.deepEqual(X.modelUnits(units, M1).map(u => u.unit_id), [1, 2, 3]);
    assert.deepEqual(X.modelUnits(units, M2).map(u => u.unit_id), [5]);
    assert.deepEqual(X.modelUnits(null, M1), []);
    // 무리(입고가 상자)도 같은 폰이에요(점검 MFLOWSTOCK-1).
    assert.deepEqual(X.modelGroups(units)[0].units.map(u => u.unit_id), [1, 2, 3]);
  });
});

describe('통신사 한꺼번에 · 다음 묶음 · 폰클', () => {
  test('거래처 기본 통신사가 목록에 있으면 그것, 아니면 목록 첫 값', () => {
    assert.equal(X.bulkCarrier({ default_carrier: 'KT' }, ['SKT', 'KT']), 'KT');
    assert.equal(X.bulkCarrier({ default_carrier: null }, ['SKT', 'KT']), 'SKT');
    assert.equal(X.bulkCarrier({ default_carrier: '없는것' }, ['SKT', 'KT']), 'SKT');
    assert.equal(X.bulkCarrier(null, ['SKT']), 'SKT');
    assert.equal(X.bulkCarrier({ default_carrier: 'KT' }, []), '');
  });
  test('내 묶음과 지금 묶음은 건너뛰어요', () => {
    const rows = [{ batch_id: 'a', mine: true }, { batch_id: 'b', mine: false }, { batch_id: 'c', mine: false }];
    assert.equal(X.nextPending(rows, 'x'), 'b');
    assert.equal(X.nextPending(rows, 'b'), 'c');
    assert.equal(X.nextPending(rows.slice(0, 2), 'b'), null);
    assert.equal(X.nextPending([], 'b'), null);
  });
  test('[다음 묶음]은 지금 묶음 다음에 등록된 묶음부터, 끝이면 처음으로(점검: 막힌 옛 묶음만 계속 가지 않게)', () => {
    // 'a'는 막혀서 남은 가장 오래된 묶음. 지금 묶음('now', 등록 25)은 확인해서 목록에 없어요.
    const rows = [
      { batch_id: 'a', mine: false, registered_at: 10 },
      { batch_id: 'b', mine: false, registered_at: 20 },
      { batch_id: 'm', mine: true, registered_at: 30 },
      { batch_id: 'c', mine: false, registered_at: 40 },
    ];
    assert.equal(X.nextPending(rows, 'now', 25), 'c');
    assert.equal(X.nextPending(rows, 'now', 15), 'b');
    assert.equal(X.nextPending(rows, 'now', 50), 'a');
    assert.equal(X.nextPending(rows, 'b', 20), 'c');
    assert.equal(X.nextPending(rows, 'c', 40), 'a');
  });
  test('이름을 바꾼 뒤 저절로 들어간 입고가가 새 모델 출고가와 다르면 알려요(점검)', () => {
    const unit = (cost, auto, price) => ({ cost, cost_auto: auto, model: { release_price: price } });
    assert.equal(X.staleAutoCost(unit(319000, true, 500000)),
      '입고가 319,000원은 바꾸기 전 모델 출고가로 저절로 들어간 값이에요. 맞는지 봐 주세요');
    assert.equal(X.staleAutoCost(unit(319000, true, null)),
      '입고가 319,000원은 바꾸기 전 모델 출고가로 저절로 들어간 값이에요. 맞는지 봐 주세요');
    assert.equal(X.staleAutoCost(unit(500000, true, 500000)), '');
    assert.equal(X.staleAutoCost(unit(290000, false, 500000)), '');
    assert.equal(X.staleAutoCost(unit(null, false, 500000)), '');
    assert.equal(X.staleAutoCost(null), '');
  });
  test('폰클 넣음 글', () => {
    assert.equal(X.pkText({ pk_done_at: null, pk_done_by: null }), '');
    assert.equal(X.pkText({ pk_done_at: at(2026, 12, 17, 15), pk_done_by: '사무실(왕) 박시험' }),
      '폰클 넣음 · 사무실(왕) 박시험 · 12-17 15:00');
  });
  test('폰클에 넣은 뒤에 다시 확인한 묶음 알림(최종 점검 SRVOFFICE-2)', () => {
    const v = (confirmed, pk, state = 'confirmed') => ({ state, confirmed, pk_done_at: pk });
    const again = X.pkAgainText(v({ by: '사무실 박시험', at: 200 }, 100));
    assert.ok(again.startsWith('폰클에 넣은 뒤에 다시 확인한 묶음이에요'), again);
    assert.ok(again.includes('이번에 확인한 폰만'), '묶음을 통째로 다시 올리면 나머지 폰이 두 번 들어가요');
    assert.equal(X.pkAgainText(v({ by: '사무실 박시험', at: 100 }, 200)), '', '확인하고 나서 넣은 보통 묶음이에요');
    assert.equal(X.pkAgainText(v({ by: '사무실 박시험', at: 200 }, null)), '', '아직 안 넣은 묶음이에요');
    assert.equal(X.pkAgainText(v(null, 100)), '');
    assert.equal(X.pkAgainText({ state: 'confirmed', pk_done_at: 100 }), '');
    assert.equal(X.pkAgainText(v({ by: '사무실 박시험', at: 200 }, 100, 'pending')), '', '다시 확인하기 전이에요');
    assert.equal(X.pkAgainText({ ...v({ by: '사무실 박시험', at: 200 }, 100), flags: ['test'] }), '', '시험 묶음은 폰클에 넣지 않아요');
  });
  test('목록의 폰클 칸: 시험 묶음은 넣음 표시와 상관없이 \'시험\'(점검 MFLOWSTOCK-7)', () => {
    assert.equal(X.pkCellText({ flags: [], pk_done_at: null }), '안 넣음');
    assert.equal(X.pkCellText({ flags: ['place_guess'], pk_done_at: 5 }), '넣음');
    assert.equal(X.pkCellText({ pk_done_at: undefined }), '안 넣음');
    assert.equal(X.pkCellText({ flags: ['test'], pk_done_at: null }), '시험');
    assert.equal(X.pkCellText({ flags: ['phone_clock', 'test'], pk_done_at: 5 }), '시험');
  });
  test('대량입고 파일에 넣을 묶음: 시험 묶음은 빼요', () => {
    const rows = [
      { batch_id: 'a', flags: [] },
      { batch_id: 't', flags: ['phone_clock', 'test'] },
      { batch_id: 'b', flags: ['place_guess'] },
      { batch_id: 'c' },
    ];
    assert.deepEqual(X.pkListPick(rows), { ids: ['a', 'b', 'c'], note: '시험 묶음 1개는 파일과 폰클 넣음 표시에서 빼요' });
    assert.deepEqual(X.pkListPick([{ batch_id: 'a', flags: [] }]), { ids: ['a'], note: '' });
    // 시험 묶음뿐이면 넣을 묶음이 없어요(화면은 파일 단추를 꺼요).
    assert.deepEqual(X.pkListPick([{ batch_id: 't', flags: ['test'] }, { batch_id: 'u', flags: ['test'] }]),
      { ids: [], note: '시험 묶음 2개는 파일과 폰클 넣음 표시에서 빼요' });
    assert.deepEqual(X.pkListPick([]), { ids: [], note: '' });
    assert.deepEqual(X.pkListPick(null), { ids: [], note: '' });
  });
});

describe('날짜 거르기(한국 날짜)', () => {
  const now = at(2026, 12, 17); // 목요일 10:00
  test('오늘 · 어제 · 이번 주 · 최근 2주', () => {
    assert.deepEqual(X.rangeDates('today', now), { from: '2026-12-17', to: '2026-12-17' });
    assert.deepEqual(X.rangeDates('yesterday', now), { from: '2026-12-16', to: '2026-12-16' });
    assert.deepEqual(X.rangeDates('week', now), { from: '2026-12-14', to: '2026-12-17' });
    assert.equal(X.rangeDates('recent', now), null);
  });
  test('일요일의 이번 주는 그 주 월요일부터 · 자정 넘으면 다음 날', () => {
    assert.deepEqual(X.rangeDates('week', at(2026, 12, 20)), { from: '2026-12-14', to: '2026-12-20' });
    assert.deepEqual(X.rangeDates('week', at(2026, 12, 14, 0)), { from: '2026-12-14', to: '2026-12-14' });
    assert.deepEqual(X.rangeDates('today', at(2026, 12, 17, 0) - 1), { from: '2026-12-16', to: '2026-12-16' });
    assert.deepEqual(X.rangeDates('yesterday', at(2027, 1, 1)), { from: '2026-12-31', to: '2026-12-31' });
  });
  test('고를 수 있는 가장 앞 날은 92일 전', () => {
    assert.equal(X.minDate(now), '2026-09-16');
  });
});

describe('원가 대기 합치기', () => {
  test('같은 거래처·입고일·모델은 한 무리', () => {
    const S = { supplier_id: 4, name: '시험거래처' };
    const g = (batch, inDate, model, ids, supplier = S) => ({
      supplier, in_date: inDate, batch_id: batch, model, units: ids.map(id => ({ unit_id: id, number: `n${id}` })),
    });
    const groups = [
      g('b1', '2026-12-16', M1, [1, 2]),
      g('b2', '2026-12-17', M1, [3]),
      g('b3', '2026-12-16', M1, [4]),
      g('b1', '2026-12-16', null, [5]),
      g('b4', '2026-12-16', null, [6]),
      g('b5', '2026-12-16', M1, [7], null),
    ];
    const m = X.mergeCostGroups(groups);
    assert.deepEqual(m.map(x => x.key), ['4|2026-12-16|11', '4|2026-12-17|11', '4|2026-12-16|-', '-|2026-12-16|11']);
    assert.deepEqual(m[0].units.map(u => u.unit_id), [1, 2, 4]);
    assert.deepEqual(m[0].batch_ids, ['b1', 'b3']);
    assert.deepEqual(m[2].batch_ids, ['b1', 'b4']);
    assert.equal(m[0].supplier, S);
    assert.equal(m[3].supplier, null);
    assert.equal(groups[0].units.length, 2, '받은 값은 그대로');
  });
});

describe('사유 단추', () => {
  test('정한 글 그대로', () => {
    assert.deepEqual(X.REASONS.remove, ['중복으로 찍음', '다른 묶음 폰', '불량으로 돌려보냄', '수량 착오']);
    assert.deepEqual(X.REASONS.reject, ['명세서와 다름', '다른 매장 폰', '중복 등록', '잘못 등록']);
    assert.deepEqual(X.REASONS.place, ['다른 매장으로 감', '매장을 잘못 고름']);
    for (const list of Object.values(X.REASONS)) assert.ok(!list.includes('확인'));
  });
});
