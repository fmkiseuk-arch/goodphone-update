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

describe('붙인 폰 알아보기(붙여넣기 입고 PS3)', () => {
  const PRO = { model_id: 31, model_name: 'UIP17PR-256 (아이폰 17 프로 256G)', pet_name: '아이폰 17 프로', colour: '실버', capacity: '256G' };
  const from = (model_source, o = {}) => unit(1, { model_source, app_model: null, name_text: null, ...o });

  const said = (u, differs) => X.modelNotes(u, differs).map(n => n.text);

  test('모델이 없으면 무슨 글로 왔는지 말해요', () => {
    assert.deepEqual(X.modelNotes(from('app_guess', { name_text: 'UIP17PR-256 실버', app_model: { model: 'UIP17PR-256', colour: '실버', capacity: null } })),
      [{ text: '붙인 글: UIP17PR-256 실버', kind: 'said' }]);
    assert.deepEqual(X.modelNotes(from('app_guess', { app_model: { model: '갤럭시 A17', colour: '그레이', capacity: '128GB' } })),
      [{ text: '앱 추측 · 갤럭시 A17 그레이 128GB', kind: '' }]);
    assert.deepEqual(said(from('new')), ['새 모델']);
    assert.deepEqual(said(from('new', { name_text: '  ' })), ['새 모델']);
  });

  test('모델이 있으면 붙인 글을 견주게 보여 주고, 같은 말이면 안 보여요', () => {
    const notes = (name_text, model = PRO) => said(from('table', { model, name_text, via: 'paste' }));
    // 폰클 이름이 거래처마다 다른 폰이라 거래처가 늘 넣던 이름으로 저절로 정한 것은 한 번 볼 만해요
    assert.deepEqual(said(from('supplier', { model: PRO, name_text: '아이폰 17 프로 256 실버', via: 'paste' })), ['거래처의 평소 이름']);
    for (const same of ['UIP17PR-256 (아이폰 17 프로 256G) 실버', 'uip17pr 256 실버', '아이폰17프로 256GB 실버', '아이폰 17 프로 256 · 실버', '아이폰 17 프로 256기가 실버']) {
      assert.deepEqual(notes(same), [], same);
    }
    for (const other of ['UIP17PR-256 블루', 'UIP17PR-256', '아이폰 17 프로 실버', '아이폰 17 프로 512 실버', '실버', '아이폰 17 프로 256 실버 SKT']) {
      assert.deepEqual(notes(other), [`붙인 글: ${other}`], other);
    }
    // '+'는 다른 모델이라 버리지 않아요
    const s26 = { model_id: 33, model_name: 'SM-S942N_256G', pet_name: '갤럭시 S26', colour: '블랙', capacity: '256G' };
    assert.deepEqual([notes('SM-S942N_256G 블랙', s26), notes('갤럭시 S26+ 256 블랙', s26)], [[], ['붙인 글: 갤럭시 S26+ 256 블랙']]);
    // 펫네임도 용량도 없는 모델
    const bare = { model_id: 32, model_name: '가상폰 A', pet_name: null, colour: '블랙', capacity: null };
    assert.deepEqual(notes('가상폰A 블랙', bare), []);
    assert.deepEqual(notes('블랙', bare), ['붙인 글: 블랙']);
    // [입고하기]로 온 폰은 사람이 고른 모델인지 서버가 찾은 모델인지 몰라서 '서버 표'라고 하지 않아요. 앱으로 찍은 폰은 전처럼이에요
    assert.deepEqual([said(from('table', { model: PRO, via: 'typed' })), said(from('table', { model: PRO }))], [[], ['서버 표']]);
  });

  test('글과 다른 모델이 붙은 폰만 눈에 띄게 말해요', () => {
    const u = from('table', { model: PRO, name_text: ' UIP17PR-256 블루 ', via: 'paste' });
    assert.deepEqual(X.modelNotes(u, true), [{ text: '글과 다른 모델이에요 · 붙인 글: UIP17PR-256 블루', kind: 'differs' }]);
    // 줄여 적었을 뿐인 글은 흐린 글이에요
    assert.deepEqual(X.modelNotes({ ...u, name_text: '17프로 실버' }, false), [{ text: '붙인 글: 17프로 실버', kind: 'said' }]);
  });

  test('바코드와 다른 모델이 붙은 폰은 글이 없어도 눈에 띄게 말해요', () => {
    // 바코드만 찍은 폰은 견줄 글이 없어서, 앞 묶음에서 바코드의 모델을 고쳐도 틀린 모델 그대로 조용했어요
    const notes = (o, text, key) => X.modelNotes(from('table', { model: PRO, ...o }), text, key);
    const key = { text: '바코드와 다른 모델이에요', kind: 'key' };
    assert.deepEqual(notes({ via: 'scan' }, false, true), [key]);
    assert.deepEqual(notes({}, false, true), [key, { text: '서버 표', kind: '' }]);
    // 붙인 글이 하는 말은 그대로 같이 보여요
    const said = { via: 'paste', name_text: 'UIP17PR-256 블루' };
    assert.deepEqual(notes(said, true, true), [key, { text: '글과 다른 모델이에요 · 붙인 글: UIP17PR-256 블루', kind: 'differs' }]);
    assert.deepEqual(notes(said, false, true), [key, { text: '붙인 글: UIP17PR-256 블루', kind: 'said' }]);
    assert.deepEqual(notes({ via: 'paste', name_text: 'UIP17PR-256 실버' }, false, true), [key]);
    assert.deepEqual(notes({ via: 'scan' }, false, false), []);
  });

  test('손입력은 손으로 친 것과 고친 것뿐이에요. 다른 폰은 들어온 길을 말해요', () => {
    const say = (read, via) => X.readText({ read, via });
    assert.deepEqual([say('manual', null), say('manual', undefined), say('manual', 'typed'), say('corrected', 'paste')], Array(4).fill('손입력'));
    assert.deepEqual([say('manual', 'paste'), say('manual', 'photo'), say('manual', 'scan')], ['붙여넣음', '사진', '찍음']);
    assert.deepEqual([say('auto', null), say('auto', 'scan'), say('auto', '모르는 길')], ['', '찍음', '']);
  });

  test("[이름 붙이기]의 '새로 만들기' 칸: 폰클 코드는 모델명, 말로 적은 이름은 펫네임", () => {
    // app_model은 서버가 붙인 글을 나눈 것이고, suggest · candidates · pet_name은 서버가 찾은 것이에요
    const pasted = (model, colour, capacity, hints = null, more = {}) => {
      const u = unit(1, { name_text: '붙인 글', app_model: { model, colour, capacity }, ...more });
      return Object.values(X.newModelOf(u, hints));
    };
    const suggest = (model_name, colour, candidates = [], pet_name = null) => ({ suggest: { model_name, colour }, candidates, pet_name, warn: null });
    const nothing = (pet_name = null) => ({ suggest: null, candidates: [], pet_name, warn: null });
    // 코드
    assert.deepEqual(pasted('UIP17PR-256', '실버', '256GB'), ['UIP17PR-256', '', '256G', '실버']);
    assert.deepEqual(pasted('SM-S942N_256G', '블랙', '256GB', suggest('SM-S942N_256G', '블랙')), ['SM-S942N_256G', '', '256G', '블랙']);
    assert.deepEqual(pasted('UIP18PR 아이폰 18 프로', '실버', '1TB', suggest('UIP18PR-1T', '실버', [], '아이폰 18 프로')), ['UIP18PR-1T', '아이폰 18 프로', '1T', '실버']);
    // 색이 없으면 서버가 권하지 않아요. 표의 모양(SM-…_256G · UIP…-256)은 그대로 맞춰요
    assert.deepEqual(pasted('s942n', null, '256GB'), ['SM-S942N_256G', '', '256G', '']);
    assert.deepEqual(pasted('S942N256', null, '256GB'), ['SM-S942N_256G', '', '256G', '']);
    assert.deepEqual(pasted('uip17pm', null, '1TB'), ['UIP17PM-1T', '', '1T', '']);
    assert.deepEqual(pasted('UIP17-256-NP', null, '256GB'), ['UIP17-256-NP', '', '256G', '']);
    assert.deepEqual(pasted('UIPAIR-256', null, '256GB'), ['UIPAIR-256', '', '256G', '']);
    assert.deepEqual(pasted('SM-S942N', null, null), ['SM-S942N', '', '', '']);
    // 말
    assert.deepEqual(pasted('아이폰 18 프로', '실버', '256GB', nothing('아이폰 18 프로')), ['', '아이폰 18 프로', '256G', '실버']);
    assert.deepEqual(pasted('아이폰 18 프로 김가상', '실버', '256GB', suggest('아이폰 18 프로 256G', '실버')), ['', '아이폰 18 프로', '256G', '실버']);
    for (const word of ['S26', 'S26+', 'A17', 'FLIP7', 'Z-Flip7', 'iPhone17', 'iPhone-17', '가상폰']) assert.deepEqual(pasted(word, null, null, nothing(word)), ['', word, '', ''], word);
    assert.deepEqual(pasted('UIP18PR 아이폰 18 프로', '실버', '256GB', suggest('아이폰 18 프로 256G', '실버')), ['UIP18PR-256', '', '256G', '실버']);
    // 앱이 읽은 이름은 지금처럼(용량도 읽은 그대로)
    assert.deepEqual(pasted('갤럭시 A17', '그레이', '128GB', null, { name_text: null }), ['', '갤럭시 A17', '128GB', '그레이']);
    assert.deepEqual(pasted('SM-A175N', '그레이', '128GB', null, { name_text: null }), ['SM-A175N_128G', '', '128GB', '그레이']);
    assert.deepEqual(Object.values(X.newModelOf(unit(1), null)), ['', '', '', '']);
  });

  test("[이름 붙이기]의 '펫네임' 칸에는 서버가 폰 이름이라고 한 것만 들어가요", () => {
    // 모델 표에 남는 칸이라 사람 이름 · 매장 · 통신 방식이 들어가면 안 돼요. 답이 오기 전에도요
    const pet = (model, hints, more = {}) => X.newModelOf(unit(1, { name_text: '붙인 글', app_model: { model, colour: '실버', capacity: '256GB' }, ...more }), hints);
    for (const said of ['UIP18PR-256 김가상 예약', 'UIP18PR-256 5G', 'SM-S942N LTE', 'A175 단독', 'UIP18PR-256 창동점', '아이폰 김가상', '키즈폰 단독']) {
      for (const hints of [null, { suggest: null, candidates: [], pet_name: null, warn: null }]) assert.equal(pet(said, hints).pet, '', said);
    }
    const code = { suggest: { model_name: 'UIP18PR-256', colour: '실버' }, candidates: [], pet_name: '아이폰 18 프로', warn: null };
    assert.deepEqual(Object.values(pet('UIP18PR-256 아이폰 18 프로 김가상', code)), ['UIP18PR-256', '아이폰 18 프로', '256G', '실버']);
  });

  test('표에 있는 이름의 새 색이면 그 모델명과 펫네임이에요. 같은 폰의 모델이 둘이 되면 안 돼요', () => {
    const cells = (model, capacity, hints, more = {}) => Object.values(X.newModelOf(unit(1, { name_text: '붙인 글', app_model: { model, colour: '화이트', capacity }, ...more }), hints));
    const named = { model_id: 5, model_name: '가상폰 256G', pet_name: null, colour: '블랙', capacity: '256G' };
    const some = (model_name, candidates) => ({ suggest: model_name && { model_name, colour: '화이트' }, candidates, pet_name: null, warn: null });
    assert.deepEqual(cells('가상폰', '256GB', some('가상폰 256G', [named])), ['가상폰 256G', '', '256G', '화이트']);
    assert.deepEqual(cells('가상폰', '256GB', some('가상폰 256G', []), { model: named }), ['가상폰 256G', '', '256G', '화이트']);
    // N을 빼고 적은 갤럭시 코드. 표에 없으면 N을 붙여 만들어요
    const a17 = { model_id: 6, model_name: 'SM-A175N_128G', pet_name: '갤럭시 A17', colour: '그레이', capacity: '128G' };
    assert.deepEqual(cells('A175', '128GB', some('SM-A175N_128G', [a17])), ['SM-A175N_128G', '갤럭시 A17', '128G', '화이트']);
    assert.deepEqual(cells('A175', '128GB', null), ['SM-A175N_128G', '', '128G', '화이트']);
    assert.deepEqual([cells('sm-a175', null, null)[0], cells('S948B', '256GB', null)[0]], ['SM-A175N', 'SM-S948B_256G']);
    // 색을 안 적어서 서버가 권하지 못해도 후보에 그 코드가 있으면 표의 이름이에요
    assert.deepEqual(cells('UIP17PR', '256GB', some(null, [PRO])), [PRO.model_name, PRO.pet_name, '256G', '화이트']);
  });

  test('다음 이름 붙이기 단추의 글', () => {
    const next = more => X.nameNextText(unit(1, { number: 'T000001', ...more }), 2);
    assert.equal(next({ name_text: ' 갤럭시 가상폰 블랙 ' }), '다음 이름 붙이기 (갤럭시 가상폰 블랙 2대)');
    assert.equal(next({ app_model: { model: '갤럭시 A17', colour: '그레이', capacity: '128GB' } }), '다음 이름 붙이기 (갤럭시 A17 그레이 128GB 2대)');
    assert.equal(next({}), '다음 이름 붙이기 (T000001 2대)');
    // 긴 글은 줄여도 몇 대인지는 보여요
    assert.equal(next({ name_text: '가'.repeat(41) }), `다음 이름 붙이기 (${'가'.repeat(39)}… 2대)`);
    assert.equal(next({ name_text: '가'.repeat(40) }), `다음 이름 붙이기 (${'가'.repeat(40)} 2대)`);
  });

  test('손댈 것이 하나도 없는 확인 대기 묶음', () => {
    const row = (o = {}, marks = {}) => ({
      mine: false, supplier: { supplier_id: 1, name: '가상대리점' }, flags: [], declared_count: 2, unit_count: 2, ...o,
      marks: { new_model: 0, name_kinds: 0, text_differs: 0, key_differs: 0, manual: 0, carrier_unknown: 0, carrier_odd: 0, carrier_guess: 0, cost_wait: 0, cost_left: 0, photos_want: 0, photos_have: 0, sold_unconfirmed: 0, out_before: 0, ...marks },
    });
    assert.equal(X.nothingLeft(row()), true);
    // [확인]이 채울 입고가와 다 온 사진은 손댈 것이 아니에요
    assert.equal(X.nothingLeft(row({}, { cost_wait: 2, photos_want: 2, photos_have: 2 })), true);
    for (const o of [{ mine: true }, { supplier: null }, { flags: ['place_guess'] }, { unit_count: 1 }]) assert.equal(X.nothingLeft(row(o)), false, JSON.stringify(o));
    for (const m of [{ new_model: 1, name_kinds: 1 }, { text_differs: 1 }, { key_differs: 1 }, { manual: 1 }, { carrier_unknown: 1 }, { carrier_odd: 1 }, { carrier_guess: 1 }, { cost_wait: 2, cost_left: 1 }, { photos_want: 2, photos_have: 1 }, { sold_unconfirmed: 1 }, { out_before: 1 }]) {
      assert.equal(X.nothingLeft(row({}, m)), false, JSON.stringify(m));
    }
  });
});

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
  test('사람이 정한 기본이 없으면 넣을 폰들의 평소 통신사, 말이 갈리면 목록 첫 값', () => {
    // 줄마다 '늘 KT였어요'라고 하면서 [통신사 넣기]에는 SKT가 골라져 있어서, 그대로 누르면 모두 SKT가 됐어요
    const blank = (carrier_usual, o = {}) => unit(1, { carrier: 'unknown', carrier_usual, ...o });
    const first = (units, own = null) => X.bulkCarrier({ default_carrier: own }, ['SKT', 'KT'], units);
    assert.equal(first([blank('KT')]), 'KT');
    assert.equal(first([blank('KT'), blank('KT')]), 'KT');
    assert.equal(X.bulkCarrier(null, ['SKT', 'KT'], [blank('KT')]), 'KT', '거래처를 몰라도 모델의 평소가 있어요');
    assert.equal(first([blank('KT')], 'SKT'), 'SKT', '사람이 정한 기본이 먼저예요');
    for (const units of [[blank('KT'), blank('SKT')], [blank('KT'), blank(undefined)], [blank('LG U+')], [blank(undefined)], []]) {
      assert.equal(first(units), 'SKT', JSON.stringify(units));
    }
    // '모름만'이 채울 폰만 봐요: 통신사가 있거나 뺀 폰은 상관없고, 확인 전에 팔린 폰도 채워요
    assert.equal(first([blank('KT'), unit(2, { carrier: 'KT', carrier_usual: 'SKT' }), blank('SKT', { state: 'rejected' })]), 'KT');
    assert.equal(first([blank('KT'), blank('SKT', { state: 'out', confirmed: false })]), 'SKT');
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

describe('입고가 칸에 시트 붙이기(붙여넣기 입고 PS3)', () => {
  const NUMBERS = ['1234567', '1234568', '0123456', 'QW3RT5YU8P', 'GPTEST0001'];
  const units = NUMBERS.map((number, i) => unit(i + 1, { number }));
  /** 넣을 것을 [번호, 금액]으로, 못 읽었으면 까닭과 줄. */
  const read = (text, at = 0) => {
    const r = X.readCosts(text, units, at);
    if (!r || r.stop) return r;
    const { puts, ...rest } = r;
    return { puts: puts.map(p => [p.u.number, p.cost]), ...rest };
  };
  const put = (puts, more = {}) => ({ puts, strange: [], gone: [], left: 0, twice: [], ...more });
  const stop = (text, at) => {
    const r = X.readCosts(text, units, at ?? 0);
    assert.ok(r && r.stop && !r.puts, `멈추지 않았어요: ${JSON.stringify(text)} → ${JSON.stringify(r)}`);
    return r;
  };

  test('값 하나는 지금처럼 브라우저가 그 칸에 넣어요', () => {
    for (const text of ['', ' ', '900000', '1,250,000원', '1250000\r\n', '₩ 900,000', '125만', '미정', '900000\t', '1 250 000', '\n\n']) {
      assert.equal(X.readCosts(text, units, 0), null, JSON.stringify(text));
    }
  });

  test('금액만 여러 줄이면 그 칸부터 보이는 차례대로', () => {
    assert.deepEqual(read('900000\r\n910,000원\r\n92만\r\n'), put([['1234567', 900000], ['1234568', 910000], ['0123456', 920000]]));
    assert.deepEqual(read('900000\n910000\n920000', 3), put([['QW3RT5YU8P', 900000], ['GPTEST0001', 910000]], { left: 1 }));
    // 머리글 한 줄 · 옆의 빈 칸 · 0원(넣기 전에 물어요)
    assert.deepEqual(read('입고가 (원)\n900000\n910000'), put([['1234567', 900000], ['1234568', 910000]]));
    assert.deepEqual(read('91만 5000\n91만5000원'), put([['1234567', 915000], ['1234568', 915000]]));
    assert.deepEqual(read('\t900000\n\t0'), put([['1234567', 900000], ['1234568', 0]]));
    assert.deepEqual(read('단가\n900000'), put([['1234567', 900000]]));
    // 합계로 보는 것은 앞 금액이 둘 넘게 있을 때만이에요
    assert.deepEqual(read('0\n0\n0'), put([['1234567', 0], ['1234568', 0], ['0123456', 0]]));
    assert.deepEqual(read('900000\n0\n900000'), put([['1234567', 900000], ['1234568', 0], ['0123456', 900000]]));
  });

  test('뺀 폰의 줄을 지나면 금액만으로는 맞추지 않아요', () => {
    // 뺀 폰도 표에 줄이 남아요. 시트에 그 폰의 금액이 있는지 몰라서, 차례로 넣으면 그 아래가 모두 한 칸씩 틀릴 수 있어요.
    const rows = NUMBERS.map((number, i) => unit(i + 1, { number, state: i === 1 ? 'rejected' : 'pending' }));
    const at = (text, i) => {
      const r = X.readCosts(text, rows, i);
      return r && (r.stop || r.puts.map(p => [p.u.number, p.cost]));
    };
    const why = '가운데에 뺀 폰이 있어서 차례로 맞출 수 없어요. 번호와 입고가 두 칸을 복사하거나, 뺀 폰의 위와 아래를 나눠 붙여 주세요';
    assert.equal(at('900000\n910000\n920000', 0), why);
    assert.equal(at('900000\n910000', 0), why);
    assert.deepEqual(at('910000\n920000', 2), [['0123456', 910000], ['QW3RT5YU8P', 920000]], '뺀 폰의 아래는 그대로');
    assert.deepEqual(at('입고가\n900000', 0), [['1234567', 900000]], '뺀 폰까지 가지 않으면 그대로');
    assert.deepEqual(at('1234567\t900000\n1234568\t910000\n0123456\t920000', 0), [['1234567', 900000], ['0123456', 920000]], '번호가 있으면 번호로');
    // 뺀 폰은 '이 묶음에 없는 번호'가 아니에요
    const { strange, gone } = X.readCosts('1234567\t900000\n1234568\t미정\n7654321\t920000', rows, 0);
    assert.deepEqual([strange, gone], [['7654321'], ['1234568']]);
    assert.equal(at('1234568\t900000\n7654321\t910000', 0), '이 묶음에서 뺀 번호뿐이에요. 넣을 폰이 없어요');
    assert.equal(at('1234567\n1234568', 0), '번호만 있고 금액이 없어요. 번호와 입고가 두 칸을 복사해 주세요');
    // 붙인 칸의 폰이 그사이 빠졌으면 어디부터인지 몰라요.
    assert.equal(at('900000\n910000', 1), null);
    assert.equal(at('900000\n910000', -1), null);
  });

  test('번호가 같이 있으면 번호로 맞춰요', () => {
    const want = put([['QW3RT5YU8P', 1500000], ['1234567', 900000]]);
    assert.deepEqual(read('QW3RT5YU8P\t1500000\n1234567\t900000', 2), want, '붙인 칸과 상관없어요');
    assert.deepEqual(read('1500000\tqw3rt5yu8p\n900000\t1234567'), want, '차례가 바뀌어도');
    assert.deepEqual(read('QW3RT5YU8P 1,500,000원\n1234567  90만'), want, '빈칸으로 나눈 글');
    assert.deepEqual(read('UIP17PR\t실버\t256\tQW3RT5YU8P\t1\t1500000\nSM-S942N\t블랙\t256\t1234567\t1\t900000'), want, '모델 · 용량 · 수량은 금액이 아니에요');
    assert.deepEqual(read('QW3RT5YU8P\t1500000'), put([['QW3RT5YU8P', 1500000]]), '한 줄이어도');
    // 시트가 앞의 0을 지운 번호 · 이 묶음에 없는 번호 · 빈 줄 · 합계 줄
    assert.deepEqual(read('123456\t900000\n7654321\t910000\n\n합계\t1810000'), put([['0123456', 900000]], { strange: ['7654321'] }));
    // 없는 번호의 금액은 비어 있어도 돼요(안 넣는 줄이에요)
    assert.deepEqual(read('1234567\t900000\n7654321\t'), put([['1234567', 900000]], { strange: ['7654321'] }));
    // 같은 줄이 두 번이면 한 번
    assert.deepEqual(read('1234567\t900000\n1234567\t900000'), put([['1234567', 900000]]));
    // 이름표가 붙은 표: 출고가가 아니라 입고가, 제목 줄과 합계 줄은 빼요
    const sheet = '12월 입고\n일련번호\t모델명\t출고가\t입고가\n1234568\tSM-S942N\t1254000\t910,000\n7654321\tSM-S942N\t1254000\t920,000\n1234567\tSM-S942N\t1254000\t900,000\n합계\t\t\t2,730,000';
    assert.deepEqual(read(sheet), put([['1234568', 910000], ['1234567', 900000]], { strange: ['7654321'] }));
    assert.deepEqual(read('번호\t가격\n1234567\t900000'), put([['1234567', 900000]]), '금액이 든 칸이 하나뿐이면 그것이에요');
    for (const head of ['금액', '공급가', '구매 단가', '입고가(원)', '매입가 (VAT포함)', '단가(단위: 원)']) {
      assert.deepEqual(read(`번호\t모델\t${head}\n1234567\tS26\t900000`), put([['1234567', 900000]]), head);
    }
    assert.deepEqual(read('번호 입고가\n1234567 900000\n1234568 91만'), put([['1234567', 900000], ['1234568', 910000]]), '빈칸으로 나눈 머리글');
    assert.deepEqual(read('단말기\t\t금액\t금액\n일련번호\t모델\t출고가\t입고가\n1234567\tSM-S942N\t1254000\t900000'), put([['1234567', 900000]]), '머리글이 두 줄이면 아랫줄');
  });

  test('금액이 아닌 줄이 하나라도 있으면 아무것도 넣지 않고 그 줄을 보여요', () => {
    const lines = (text, at) => stop(text, at).lines;
    assert.deepEqual(lines('900000\n미정\n920000'), ["2번째 줄 '미정': 금액이 아니에요"]);
    assert.deepEqual(lines('900000\n\n920000'), ['2번째 줄: 입고가가 비어 있어요']);
    assert.deepEqual(lines('90\n91.5'), ["1번째 줄 '90': 너무 작은 금액이에요. 원 단위로 적힌 칸을 붙여 주세요", "2번째 줄 '91.5': 금액이 아니에요"]);
    assert.deepEqual(lines('900000\n0999999'), ["2번째 줄 '0999999': 금액이 아니에요"], '앞이 0이면 폰 번호예요');
    assert.deepEqual(lines('1234567\n900000\n1234568\n910000'), ["1번째 줄 '1234567': 이 묶음의 폰 번호예요", "3번째 줄 '1234568': 이 묶음의 폰 번호예요"]);
    assert.deepEqual(lines('900000\n20261220'), ["2번째 줄 '20261220': 너무 큰 금액이에요"]);
    assert.deepEqual(lines('출고가\n900000'), ["1번째 줄 '출고가': 입고가 칸이 아니에요"]);
    // 45만 · 45만 · 90만처럼 진짜 입고가가 우연히 합계와 같을 수도 있어요. 그 줄을 빼라고만 하면 아래가 한 칸씩 밀려요
    const sum = (n, won) => `${n}번째 줄 '${won}': 위 금액의 합계와 같아요. 합계 줄이면 빼 주세요. 이 폰의 입고가면 번호와 입고가 두 칸을 복사해 주세요`;
    assert.deepEqual(lines('900000\n910000\n1810000'), [sum(3, '1810000')]);
    // 소계가 사이에 있으면 다음 폰의 입고가가 되고, 그 아래가 모두 밀려요
    assert.deepEqual(lines('319,000\n319,000\n638,000\n1,254,000\n1,254,000'), [sum(3, '638,000')]);
    assert.deepEqual(lines('319000\n319000\n638000\n1254000\n1254000\n2508000\n3146000'), [sum(3, '638000'), sum(6, '2508000'), sum(7, '3146000')]);
    assert.deepEqual(lines('입고가\n319000\n0\n319000\n638000\n900000'), [sum(5, '638000')]);
    // 한 대짜리 소계는 앞 금액이 하나라 못 알아봐요. 그 줄이 섞여도 그 뒤의 소계와 총계는 알아봐야 해요
    assert.deepEqual(lines('300,000\n300,000\n1,150,000\n1,150,000\n2,300,000'), [sum(5, '2,300,000')]);
    assert.deepEqual(lines('300000\n300000\n1150000\n1150000\n2300000\n2600000'), [sum(5, '2300000'), sum(6, '2600000')]);
    assert.deepEqual(lines('319000\n319000\n638000\n900000\n900000\n1254000\n1254000\n2508000'), [sum(3, '638000'), sum(8, '2508000')]);
    assert.deepEqual(read('0123456\t450000\n1234567\t450000\n1234568\t900000'), put([['0123456', 450000], ['1234567', 450000], ['1234568', 900000]]));
    // 날짜 · 차례 숫자가 붙은 금액 · 쉼표가 이상한 금액
    for (const odd of ['251220', '1 900000', '91만 1', '91만5', '1,25,000', '-900000', '900000.5']) assert.deepEqual(lines(`900000\n${odd}`), [`2번째 줄 '${odd}': 금액이 아니에요`]);
    assert.deepEqual(lines('1234567\t900000\n1234568\t'), ["2번째 줄 '1234568': 입고가가 비어 있어요"]);
    assert.deepEqual(lines('1234567\t900000\n1234568\t미정'), ["2번째 줄 '1234568 미정': 금액이 아니에요"]);
    assert.deepEqual(lines('1234567\t900000\nR58N12\t910000'), ["2번째 줄 'R58N12 910000': 번호를 못 읽었어요"]);
    assert.deepEqual(lines('1234567\t900000\n1234567\t950000'), ["2번째 줄 '1234567 950000': 같은 번호가 또 있는데 금액이 달라요"]);
    assert.deepEqual(lines('일련번호\t출고가\n1234567\t900000'), ["1번째 줄 '일련번호 출고가': 입고가 칸이 아니에요"]);
    // 괄호 속 말이 무슨 돈인지 말해요
    for (const head of ['금액(출고가)', '가격 (판매가)', '단가(할부원금)', '매입가(출고가)']) {
      assert.deepEqual(lines(`${head}\n900000`), [`1번째 줄 '${head}': 입고가 칸이 아니에요`]);
      assert.deepEqual(lines(`일련번호\t${head}\n1234567\t900000`), [`1번째 줄 '일련번호 ${head}': 입고가 칸이 아니에요`]);
    }
    const unsure = '괄호 속 말 때문에 입고가인지 알 수 없어요. 입고가가 맞으면 머리글을 빼고 붙여 주세요';
    for (const head of ['매입가(VAT별도)', '입고가(부가세 제외)', '단가(12월)']) {
      assert.deepEqual(lines(`${head}\n900000`), [`1번째 줄 '${head}': ${unsure}`]);
      assert.deepEqual(lines(`일련번호\t${head}\n1234567\t900000`), [`1번째 줄 '일련번호 ${head}': ${unsure}`]);
    }
    // 이름표가 붙은 표
    assert.deepEqual(lines('일련번호\t입고가\n1234567\t900000\n1234568\t미정'), ["3번째 줄 '1234568 미정': 금액이 아니에요"]);
    assert.deepEqual(lines('일련번호\t입고가\n1234567\t900000\n1234567\t950000'), ["3번째 줄 '1234567 950000': 같은 번호가 또 있는데 금액이 달라요"]);
    assert.deepEqual(lines('일련번호\t입고가\nR58N12\t900000\n1234568\t910000'), ["2번째 줄 'R58N12 900000': 번호를 못 읽었어요"]);
    assert.deepEqual(lines('일련번호\t입고가\n1234567\t1,25,000\n1234568\t910000'), ["2번째 줄 '1234567 1,25,000': 금액이 아니에요"]);
  });

  test('어느 금액인지 알 수 없으면 넣지 않고 까닭을 말해요', () => {
    const why = text => stop(text).stop;
    // 표 위아래나 합계 줄, 비고 칸에 적은 '부가세 별도'도 그 표의 금액 이야기예요. '포함'은 괜찮아요.
    const less = "'부가세 별도' 같은 말이 있어서 입고가인지 알 수 없어요. 입고가가 맞으면 그 말을 빼고 붙여 주세요";
    const table = '일련번호\t입고가\n1234567\t900000\n1234568\t910000';
    for (const text of [`(단위: 원, VAT별도)\t\n${table}`, `12월 매입 (부가세 별도)\t\n${table}`, `${table}\n합계(VAT별도)\t1810000`,
      '일련번호\t입고가\t비고\n1234567\t900000\t세전\n1234568\t910000\t']) {
      assert.ok(stop(text).lines.some(l => l.endsWith(`: ${less}`)), text);
    }
    assert.deepEqual(read(`(단위: 원, VAT포함)\t\n${table}`), put([['1234567', 900000], ['1234568', 910000]]));
    // 따로 있는 부가세 칸이 하는 말도 봐요: 부가세를 뺀 금액이 말없이 들어가면 안 돼요
    for (const [heads, a, b] of [['입고가\tVAT별도', '', ''], ['입고가\t부가세 포함 여부', 'X', 'O'], ['입고가\t부가세', '별도', '포함'], ['입고가\t부가세(별도)', '', '']]) {
      assert.ok(stop(`일련번호\t${heads}\n1234567\t900000\t${a}\n1234568\t910000\t${b}`).lines.join(' ').includes(less), heads);
    }
    assert.equal(why('일련번호\t매입가\t부가세(별도)\n1234567\t900000\t'), "부가세 칸이 따로 있어서 매입가가 입고가인지 알 수 없어요. 맞으면 머리줄을 '입고가'로 고쳐 붙여 주세요");
    assert.equal(why('일련번호\t입고가\tVAT포함가\n1234567\t900000\t990000\n1234568\t910000\t1001000'), '입고가 칸이 여러 개라(입고가 · VAT포함가) 넣지 않았어요. 하나만 남기고 붙여 주세요');
    assert.deepEqual(stop('일련번호\t입고가\tVAT별도\n1234567\t900000\t\n1234568\t910000\t').lines, [`1번째 줄 '일련번호 입고가 VAT별도': ${less}`]);
    for (const [heads, more] of [['입고가\t부가세', '포함'], ['입고가\t부가세 포함 여부', 'O'], ['입고가\t출고가(VAT별도)', '1550000'], ['입고가\t부가세', '81818']]) {
      assert.deepEqual(read(`일련번호\t${heads}\n1234567\t900000\t${more}\n1234568\t910000\t${more}`), put([['1234567', 900000], ['1234568', 910000]]), heads);
    }
    const two = '금액이 든 칸이 여럿이라 어느 것이 입고가인지 알 수 없어요. 번호와 입고가 두 칸만 복사해 주세요';
    assert.equal(why('1234567\t1254000\t900000\n1234568\t1254000\t910000'), two);
    assert.equal(why('일련번호\t단가\t매입가\n1234567\t900000\t990000'), two);
    // '금액' · '가격'은 무슨 돈인지 말하지 않아요. 옆에 다른 금액이 있으면 골라 주지 않아요
    for (const [a, b] of [['금액', '입금가'], ['가격', '실매입가'], ['가격', '매입'], ['금액', '실입금액'], ['공급가', '합계'], ['출고가', '금액'], ['금액', '출고가'], ['공급가', '']]) {
      assert.equal(why(`일련번호\t모델\t${a}\t${b}\n1234567\tS26\t1254000\t1100000\n1234568\tS26\t1254000\t1110000`), two, `${a} · ${b}`);
    }
    assert.equal(why('일련번호\t공급가\t부가세\t합계\n1234567\t900000\t90000\t990000'), two);
    assert.equal(why('일련번호\t출고가\t금액\n1234567\t1254000\t\n1234568\t1254000\t'), two, '이름만 있고 빈 칸이어도 옆의 출고가를 넣지 않아요');
    // 입고가라고 적은 칸이 있어도, 무슨 돈인지 모르는 다른 금액이 있으면 멈춰요. 아는 다른 돈은 괜찮아요
    for (const other of ['최종단가', '실매입가', '합계', '금액', '']) assert.equal(why(`일련번호\t단가\t${other}\n1234567\t900000\t880000`), two, other);
    for (const other of ['출고가', '판매가', '소비자가', '할부원금', '공시지원금', '금액(출고가)', '매입가(VAT별도)']) {
      assert.deepEqual(read(`일련번호\t단가\t${other}\n1234567\t900000\t880000`), put([['1234567', 900000]]), other);
    }
    // 부가세 칸이 따로 있으면 단가는 부가세를 뺀 금액일 때가 많아요. 입고가라고 적었으면 그 말을 믿어요
    for (const tax of ['부가세', 'VAT', '세액']) {
      assert.equal(why(`일련번호\t단가\t${tax}\n1234567\t900000\t90000`), "부가세 칸이 따로 있어서 단가가 입고가인지 알 수 없어요. 맞으면 머리줄을 '입고가'로 고쳐 붙여 주세요", tax);
      assert.deepEqual(read(`일련번호\t입고가\t${tax}\n1234567\t900000\t81818`), put([['1234567', 900000]]), tax);
      // 부가세가 든 금액이면 11분의 1이에요. 딱 10%면 입고가라고 적었어도 부가세를 뺀 금액이에요
      assert.deepEqual(stop(`일련번호\t입고가\t${tax}\n1234567\t900000\t90000`).lines, ["2번째 줄 '1234567 900000 90000': 부가세 칸이 입고가의 10%라 부가세를 뺀 금액으로 보여요. 맞는 입고가 하나만 남기고 붙여 주세요"], tax);
    }
    assert.deepEqual(read('일련번호\t입고가\t매입가\n1234567\t900000\t'), put([['1234567', 900000]]), '빈 칸하고는 헷갈리지 않아요');
    // 표 둘을 옆으로 나란히 놓은 글
    const beside = '번호 칸이 둘이에요. 번호와 입고가 두 칸만 복사해 주세요';
    assert.equal(why('번호\t금액\t번호\t금액\n1234567\t900000\t0123456\t900000\n1234568\t900000\tQW3RT5YU8P\t900000'), beside);
    assert.deepEqual(read('1234567\t900000\t1234567\n1234568\t910000\t1234568'), put([['1234567', 900000], ['1234568', 910000]]), '같은 번호를 두 번 적은 표는 괜찮아요');
    // 카톡에서 온 줄은 번호와 금액 사이에 다른 말이 있어요
    const mixed = '번호와 금액이 한 줄에 섞여 있어서 나눌 수 없어요. 시트에서 번호와 입고가 두 칸을 복사해 주세요';
    for (const text of ['1234567 S26 블랙 110만\n1234568 S26 화이트 110만', '1234567 S26 블랙 1100000\n1234568 S26 화이트 1100000', '1234567 S26 1,100,000원\n1234568 S26', '번호 모델 입고가\n1234567 S26 900000']) {
      assert.equal(why(text), mixed, JSON.stringify(text));
    }
    assert.equal(why('1234567 S26 블랙\n1234568 S26 화이트'), '번호만 있고 금액이 없어요. 번호와 입고가 두 칸을 복사해 주세요');
    assert.equal(why('1234567\n1234568'), '번호만 있고 금액이 없어요. 번호와 입고가 두 칸을 복사해 주세요');
    assert.equal(why('1234567\t블랙\n1234568\t실버'), '번호만 있고 금액이 없어요. 번호와 입고가 두 칸을 복사해 주세요');
    assert.equal(why('7654321\t900000\n7654322\t910000'), '이 묶음에 있는 번호가 하나도 없어요. 다른 묶음의 시트가 아닌지 봐 주세요');
    assert.equal(why('1\t900000\n2\t910000'), '어느 폰의 입고가인지 알 수 없어요. 번호와 입고가 두 칸이나 입고가 칸만 복사해 주세요');
    assert.equal(why(Array.from({ length: 501 }, () => '900000').join('\n')), '한 번에 500줄까지예요. 이 묶음의 줄만 복사해 주세요');
    // 두 칸의 값이 같으면 헷갈릴 것이 없어요
    assert.deepEqual(read('일련번호\t단가\t매입가\n1234567\t900000\t900000'), put([['1234567', 900000]]));
  });

  test('부가세를 뺐거나 할인 · 정정하기 전이거나 여러 대의 값이면 멈추고 까닭을 말해요. 머리글이 금액 · 공급가여도 같아요', () => {
    const says = text => { const r = X.readCosts(text, units, 0); return r.stop ? [r.stop, ...r.lines].join(' ') : `넣었어요 ${r.puts.map(p => p.cost)}`; };
    const less = "'부가세 별도' 같은 말이 있어서", two = put([['1234567', 900000], ['1234568', 910000]]);
    for (const name of ['입고가', '금액', '가격', '공급가', '구매 단가', '합계']) {
      const sheet = (head, a, b) => `일련번호\t${name}\t${head}\n1234567\t900000\t${a}\n1234568\t910000\t${b}`;
      for (const [head, a, b] of [['VAT별도', '', ''], ['부가세 포함 여부', 'X', 'O'], ['부가세', '별도', '포함'], ['부가세(별도)', '', ''], ['VAT포함', 'N', 'Y'], ['비고', '세액별도', ''], ['비고', 'v별도', '']]) {
        assert.ok(says(sheet(head, a, b)).includes(less), `${name} · ${head}: ${says(sheet(head, a, b))}`);
      }
      for (const [head, a, b] of [['부가세', '포함', '포함'], ['부가세 포함 여부', 'O', 'O'], ['비고', '급함', '유심 별도'], ['출고가(VAT별도)', '', '']].filter(([head]) => !/부가세|VAT/.test(head) || name !== '합계')) assert.deepEqual(read(sheet(head, a, b)), two, `${name} · ${head}`);
      // 비고의 정정한 금액
      for (const said of ['115만으로 정정', '5만 할인', '-5만', '최종 85만', '입고가 85만', '입고가 85만으로 정정']) {
        const got = X.readCosts(sheet('비고', '급함', said), units, 0);
        assert.deepEqual([got.stop, got.lines.length], ['읽지 못한 줄이 있어요. 고치거나 빼고 다시 붙여 주세요', 1], `${name} · ${said}`);
        assert.match(got.lines[0], /^3번째 줄 '1234568 910000 /);
      }
      assert.deepEqual(read(sheet('비고', '출고가 155만으로 변경', '12/23 변경')), two, name);
      // 우리 폰의 줄이 아니면 그 줄 때문에 멈추지 않아요
      assert.deepEqual(read(`${sheet('비고', '', '')}\n7654321\t920000\t5만 할인`), put([['1234567', 900000], ['1234568', 910000]], { strange: ['7654321'] }), name);
      // 번호 없는 합계 줄
      const sum = won => `일련번호\t${name}\n1234567\t900000\n1234568\t910000\n합계\t${won}`;
      assert.match(says(sum('1,991,000')), /합계\(1,991,000원\)가 입고가를 더한 것보다 딱 10% 많아요/, name);
      assert.deepEqual(read(sum('1,810,000')), two, name);
    }
    // 머리글이 없는 표
    for (const text of ['1234567\t900000\t별도\n1234568\t910000\t', '1234567\t900000\tVAT별도\n1234568\t910000\t']) assert.ok(says(text).includes(less), text);
    assert.match(says('1234567\t900000\n1234568\t910000\n합계\t1991000'), /딱 10% 많아요/);
    assert.match(says('1234567\t900000\t5만 할인\n1234568\t910000\t'), /할인하거나 정정한 금액이 따로 있어요\(5만 할인\)/);
    assert.deepEqual(read('1234567\t900000\t급함\n1234568\t910000\t'), two);
    // 수량이 2인 줄
    for (const name of ['금액', '합계', '매입금액', '입고가', '공급가', '가격']) {
      assert.match(says(`일련번호\t수량\t${name}\n1234567\t2\t2380000`), /수량이 2라서 한 대 값인지 알 수 없어요\. 한 대 값만 남기고 붙여 주세요/, name);
      assert.deepEqual(read(`일련번호\t수량\t${name}\n1234567\t1\t900000\n1234568\t1\t910000`), two, name);
    }
    for (const name of ['단가', '입고단가', '구매 단가']) assert.deepEqual(read(`일련번호\t수량\t${name}\n1234567\t2\t900000`), put([['1234567', 900000]]), name);
  });

  test('단위가 만원이거나 한 칸에 번호가 여럿이면 그렇게 말해요', () => {
    const says = text => X.readCosts(text, units, 0).stop;
    for (const unit of ['만원', '천원']) {
      const why = `단위가 ${unit}이에요. 원으로 바꾸거나 [원가 대기]에 붙여 주세요`;
      for (const text of [`일련번호\t입고가(${unit})\n1234567\t119`, `일련번호\t금액(단위: ${unit})\n1234567\t119`, `입고가(${unit})\n119\n120`, `입고가 (${unit})\n119\n120`]) assert.equal(says(text), why, text);
    }
    const many = '번호가 한 칸에 여러 개라 넣지 않았어요. 한 줄에 번호 하나씩 적어 붙여 주세요';
    assert.equal(says('일련번호\t매입금액\n1234567 / 1234568\t2000000'), many);
    assert.deepEqual(stop('일련번호\t입고가\n1234567\t900000\n택배비 5,000원 별도').lines, ["3번째 줄 '택배비 5,000원 별도': 번호를 못 읽었어요"]);
    assert.deepEqual(stop('일련번호\t단가\n1234567, 1234568\t1000000\n0123456\t900000').lines, [`2번째 줄 '1234567, 1234568 1000000': ${many}`]);
  });

  test('칸 안에서 줄을 바꾼 시트는 어느 줄인지 말하고 멈춰요', () => {
    for (const head of ['입고가', '금액']) for (const note of ['5만 할인', '특가 115만', '']) {
      assert.deepEqual(stop(`일련번호\t${head}\t비고\n1234567\t1200000\t"박스훼손\n\n개봉"\n1234568\t950000\t${note}`).lines, [`4번째 줄 '개봉"': 번호를 못 읽었어요`], `${head} ${note}`);
    }
  });

  test('비고나 이름 모르는 칸에 다른 금액이 있으면 넣고 봐 달라고 말해요. 막을 말이면 멈춰요', () => {
    const LOOK = '넣은 입고가가 맞는지 봐 주세요', one = [['1234567', 1200000]], two = [...one, ['1234568', 1190000]];
    const says = text => { const r = stop(text); return `${r.stop} ${r.lines.join(' ')}`; };
    for (const [head, said, where = '비고에'] of [['입고가', '특가 115만'], ['단가', '3만 추가'], ['금액', '특가 115만'], ['공급가', '3만 추가']]) {
      const got = read(`일련번호\t${head}\t비고\n1234567\t1200000\t${said}\n1234568\t1190000\t`);
      assert.deepEqual(got, put(two, { look: [{ line: 2, where, said }] }), `${head}: ${said}`);
      assert.equal(X.costPutText(2, { ...got, puts: got.puts }), `2대에 넣었어요 · 비고에 다른 금액이 있어요(${said}). ${LOOK}`);
    }
    // 이 묶음에 없는 번호의 비고는 말하지 않아요
    assert.deepEqual(read('일련번호\t입고가\t비고\n1234567\t1200000\t\n7711201\t1190000\t특가 115만'), put(one, { strange: ['7711201'] }));
    assert.deepEqual(read('일련번호\t입고가\t비고\n1234567\t1200000\t출고가 155만'), put(one));
    for (const said of ['115만으로 정정(기존 120만)', '가개통 5만 할인', '할인 50000', '5만 공제', '정산가 115만', '120만→115만', '단가 115만', '단가조정 115만']) assert.match(says(`일련번호\t입고가\t비고\n1234567\t1200000\t${said}`), /할인하거나 정정한 금액이 따로 있어요/, said);
    for (const [head, cell] of [['비고', '세금 따로'], ['부가세유무', '무'], ['계산서', '별도'], ['계산서', '10%']]) assert.match(says(`일련번호\t입고가\t${head}\n1234567\t1200000\t${cell}`), /'부가세 별도' 같은 말이 있어서/, `${head}: ${cell}`);
    for (const count of ['EA', '갯수', '입고수량', '수량(EA)']) assert.match(says(`일련번호\t${count}\t매입금액\n1234567\t2\t2380000`), /수량이 2라서/, count);
    assert.deepEqual(read('일련번호\t입고가\t비고\n1234567\t1200000\t카드 결제 시 10% 추가'), put(one));
    // 머리줄이 두 줄이라 입고가 칸이 갈라졌어요. 아랫줄이 한 마디(현금가)뿐이면 갈라진 것이 아니라 그 줄을 짚어 줘요
    for (const [top, low, row] of [['입고가', '출고', '1200000'], ['입고가', '별도', '1200000'], ['입고가\t', '할인전\t할인후', '1200000\t']]) assert.match(says(`일련번호\t${top}\n\t${low}\n1234567\t${row}`), /머리줄이 두 줄이라 어느 칸이 입고가인지 몰라요/, low);
    assert.deepEqual(stop('일련번호\t입고가\n\t현금가\n1234567\t1200000').lines, ["2번째 줄 '현금가': 입고가 칸이 아니에요"]);
  });

  test('넣기 전에 물을 것: 번호 같은 금액 · 출고가와 많이 다른 금액 · 이미 적힌 입고가', () => {
    const priced = { model: { model_id: 1, model_name: 'SM-T001N', release_price: 1000000 } };
    const asks = (rows, text) => X.costAsks(X.readCosts(text, rows, 0).puts);
    const blank = [unit(1, { number: '1234567', ...priced }), unit(2, { number: '1234568', ...priced }), unit(3, { number: '1234569' })];
    assert.deepEqual(asks(blank, '900000\n910000\n920000'), []);
    const had = [unit(1, { number: '1234567', cost: 900000 }), unit(2, { number: '1234568', cost: 800000 }), unit(3, { number: '1234569', cost: 0 })];
    assert.deepEqual(asks(had, '900000\n910000\n920000'), ['이미 적힌 2대의 입고가도 바꿀까요?'], '같은 금액은 바꾸는 것이 아니에요');
    assert.deepEqual(asks(blank, '900000\n90000'), ['입고가가 0원이거나 출고가와 많이 다른 줄이 1개 있어요(1234568). 그래도 넣을까요?']);
    assert.deepEqual(asks(blank.map(u => ({ ...u, model: null })), '7654321\n7654322\n1036360'), ['폰 번호처럼 생긴 금액이 2개 있어요(7654321, 7654322). 그래도 넣을까요?']);
  });

  test('금액이 폰보다 많으면 넣기 전에 물어요', () => {
    // 시트와 표가 다르다는 뜻이에요. 가운데 한 대가 빠진 것이면 그 아래가 모두 한 칸씩 틀려요
    const ask = (text, at) => X.leftAsk(X.readCosts(text, units.slice(0, 4), at));
    const why = (lines, phones) => `금액은 ${lines}줄인데 이 칸부터 폰은 ${phones}대예요. 빠진 폰이 있으면 그 아래가 한 칸씩 틀려요. 그래도 차례로 넣을까요?`;
    const five = '290000\n290000\n910000\n1254000\n1254000';
    assert.equal(ask(five, 0), why(5, 4));
    assert.equal(ask('290000\n300000\n910000\n1254000', 1), why(4, 3), '첫 칸이 아닌 데에 붙였어요');
    assert.equal(ask('290000\n290000\n910000\n1254000', 0), '');
    assert.equal(ask('290000\n300000', 0), '');
    assert.equal(ask('1234567\t900000\n7654321\t910000', 0), '', '번호가 있으면 번호로 맞춰요');
  });

  test('한 대짜리 소계가 섞인 것 같으면 넣기 전에 물어요', () => {
    // 한 대짜리 소계는 그 폰의 금액과 같아서, 다음 폰(다른 모델)에 같은 금액이 들어가요
    const model = id => ({ model_id: id * 10, model_name_id: id, model_name: `M${id}`, release_price: null });
    const phone = (i, id, o) => unit(i + 1, { number: NUMBERS[i], model: id && model(id), ...o });
    const ask = (ids, text, more = []) => X.leftAsk(X.readCosts(text, ids.map((id, i) => phone(i, id, more[i])), 0));
    const why = (n, which) => `바로 위와 모델이나 글이 다른데 금액은 같은 폰이 ${n}대 있어요(${which}). 한 대짜리 소계 줄이 섞였으면 그 아래가 한 칸씩 틀려요. 그래도 차례로 넣을까요?`;
    assert.equal(ask([1, 2, 2], '300000\n300000'), why(1, '1234568'));
    assert.equal(ask([1, 2, 2, 3, 3], '300000\n300000\n1150000\n1150000\n1150000'), why(2, '1234568, QW3RT5YU8P'), '앞에서 짚어 준 소계 줄만 빼고 다시 붙였어요');
    assert.equal(ask([1, 1, 2, 2], '300000\n300000\n1150000\n1150000'), '', '두 대씩 같은 모델');
    assert.equal(ask([1, 2, 3], '0\n0\n910000'), '', '0원은 따로 물어요');
    assert.equal(ask([1, 2], '300000\n300000', [{}, { cost: 300000 }]), '', '이미 같은 금액이면 바뀌지 않아요');
    assert.equal(ask([1, 2], '1234567\t300000\n1234568\t300000'), '', '번호가 있으면 번호로 맞춰요');
    // 아직 이름이 없으면 글로 견줘요. 글이 없으면 다른 모델인지 몰라서 묻지 않아요
    const texts = ['A17 블랙', 'S26 블랙', 'S26 블랙', '폴드8 크림'].map(name_text => ({ name_text }));
    const none = [null, null, null, null];
    assert.equal(ask(none, '300000\n300000\n1150000\n1150000', texts), why(2, '1234568, QW3RT5YU8P'));
    assert.equal(ask(none, '300000\n1150000\n1150000\n2000000', texts), '');
    assert.equal(ask(none, '1150000\n1150000\n1150000\n1150000'), '');
    assert.equal(ask([1, null], '300000\n300000', [{ name_text: 'A17 블랙' }, { name_text: 'S26 블랙' }]), why(1, '1234568'));
    // 폰이 모자라면 그 물음 하나면 돼요
    assert.match(ask([1, 2], '300000\n300000\n1150000\n1150000'), /^금액은 4줄인데 이 칸부터 폰은 2대예요/);
  });

  test('넣은 뒤의 글', () => {
    const text = (n, more) => X.costPutText(n, { puts: Array.from({ length: 5 }), strange: [], gone: [], left: 0, ...more });
    assert.equal(text(5, { strange: ['7654321'], gone: ['1234568', '1234569'] }), '5대에 넣었어요 · 이 묶음에 없는 번호 1개(7654321) · 이 묶음에서 뺀 번호 2개(1234568, 1234569)');
    assert.equal(text(5), '5대에 넣었어요');
    assert.equal(text(5, { strange: ['7654321'] }), '5대에 넣었어요 · 이 묶음에 없는 번호 1개(7654321)');
    assert.equal(text(5, { strange: ['1', '2', '3', '4'] }), '5대에 넣었어요 · 이 묶음에 없는 번호 4개(1, 2, 3 외 1개)');
    assert.equal(text(3, { left: 2 }), '3대에 넣었어요 · 2대는 이미 같은 금액이에요 · 남은 2줄은 넣지 않았어요');
    assert.equal(text(0), '모두 이미 같은 금액이에요');
    // 저장하는 사이 누가 고치거나 확인하거나 뺀 폰은 '이미 같은 금액'이 아니에요.
    assert.equal(text(2, { kept: 1 }), '2대에 넣었어요 · 2대는 이미 같은 금액이에요 · 그사이 바뀐 1대는 그대로 뒀어요');
    assert.equal(text(0, { kept: 5 }), '그사이 바뀐 5대는 그대로 뒀어요');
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
