// 판매 ④ 계획 B Task 3: 관리자 [자료] ⑯ 단가표 설정 글 ↔ 몸, 올린 결과 글. 값은 모두 지어낸 것이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../price-admin.js';

const conf = () => ({
  v: 3,
  store_region: { 7: '충청' },
  matches: [{ dev: '가상폰 A 256GB', name: '가상폰 A' }],
  extra: [{ car: 'SK', agency: '가상대리점', name: '가상폰 A', typ: 'all', fee: 77000, add: 30000, memo: '지어낸 조건' }],
  conds: [
    { name: '가상 할부 개통', car: '', agency: '', typ: 'all', add: 50000, memo: '' },
    { name: '가상 우대', car: 'SK', agency: '가상대리점', typ: 'mnp', add: -5000, memo: '빼 줄 금액' },
  ],
});

test('man_to_won: 만원 글 → 원', () => {
  assert.equal(A.manToWon('3'), 30000);
  assert.equal(A.manToWon(' -0.5 '), -5000);
  assert.equal(A.manToWon('1.2345'), 12345);
  assert.equal(A.manToWon('15만'), 150000);
  assert.equal(A.manToWon('+2'), 20000);
  assert.equal(A.manToWon('1.23456'), null);
  assert.equal(A.manToWon(''), null);
  assert.equal(A.manToWon('가'), null);
  assert.equal(A.manToWon('10001'), null, '1억 원 넘음');
  // 점검 PCADMIN-10: 서버가 받는 끝은 99,999,999원이에요. 꼭 1억 원(10000)도 화면에서 먼저 막아요.
  assert.equal(A.manToWon('10000'), null, '1억 원은 서버가 받지 않아요');
  assert.equal(A.manToWon('-10000'), null);
  assert.equal(A.manToWon('9999'), 99990000);
  assert.equal(A.manToWon('9999.9999'), 99999999);
});

test('big_add_question: 추가금이 200만 원을 넘으면 저장하기 전에 한 번 물어요(점검 PCADMIN-10: 5천 원을 5000으로 적은 것)', () => {
  const body = (extra, conds) => ({ extra: extra.map(add => ({ add })), conds: conds.map(add => ({ add })) });
  assert.equal(A.bigAddQuestion(body([], [])), '');
  assert.equal(A.bigAddQuestion(body([30000, -5000], [2_000_000, -2_000_000])), '', '200만 원까지는 묻지 않아요');
  assert.equal(A.bigAddQuestion(body([], [50_000_000])), '추가금 5,000만 원이 맞나요? 추가금은 만원 단위예요(5천 원은 0.5)');
  assert.equal(A.bigAddQuestion(body([], [-2_005_000])), '추가금 -200.5만 원이 맞나요? 추가금은 만원 단위예요(5천 원은 0.5)');
  // 여럿이면 모두 말해요(같은 금액은 한 번). 추가 조건이 먼저예요.
  assert.equal(A.bigAddQuestion(body([30_000_000, 30000], [50_000_000, 30_000_000])),
    '추가금 3,000만 원 · 5,000만 원이 맞나요? 추가금은 만원 단위예요(5천 원은 0.5)');
});

test('won_of: 원 글 → 원', () => {
  assert.equal(A.wonOf('77,000'), 77000);
  assert.equal(A.wonOf('77000원'), 77000);
  assert.equal(A.wonOf(''), null);
  assert.equal(A.wonOf('7.7'), null);
});

test('conf_form_roundtrip: 만원 ↔ 원', () => {
  const f = A.confForm(conf());
  assert.equal(f.v, 3);
  assert.equal(f.extra[0].add, '3');
  assert.equal(f.extra[0].fee, '77,000');
  assert.equal(f.conds[1].add, '-0.5');
  const { body, err } = A.formBody(f);
  assert.equal(err, null);
  assert.deepEqual(body, conf());
});

test('form_body: 빈 줄은 버리고 번호는 남은 줄로', () => {
  const f = A.confForm(conf());
  f.matches.unshift({ dev: ' ', name: '' });
  f.extra.push({ car: 'SK', agency: '', name: '', typ: 'all', fee: '', add: '', memo: '' });
  f.conds.unshift({ name: '', car: '', agency: '', typ: 'all', add: '', memo: '' });
  f.conds[2].add = '1.23456';
  const { err } = A.formBody(f);
  assert.deepEqual(err, { field: 'conds.1.add', msg: '추가금은 만원 단위 숫자로 적어요(소수 넷째 자리까지)' });
});

test('form_body_errors: 서버와 같은 field', () => {
  const cases = [
    [f => { f.extra[0].name = ''; }, 'extra.0.name'],
    [f => { f.extra[0].name = '가'.repeat(81); }, 'extra.0.name'],
    [f => { f.extra[0].agency = ''; }, 'extra.0.agency'],
    [f => { f.extra[0].fee = '0'; }, 'extra.0.fee'],
    // 점검 ADMIN-3: 77처럼 만원으로 적으면(77,000원 요금제와 영영 맞지 않아요) 저장하지 않아요.
    [f => { f.extra[0].fee = '77'; }, 'extra.0.fee'],
    [f => { f.extra[0].fee = '999'; }, 'extra.0.fee'],
    [f => { f.extra[0].add = ''; }, 'extra.0.add'],
    [f => { f.extra[0].memo = '가'.repeat(201); }, 'extra.0.memo'],
    [f => { f.conds[0].name = '가'.repeat(81); }, 'conds.0.name'],
    [f => { f.conds[1].agency = '가'.repeat(61); }, 'conds.1.agency'],
    [f => { f.conds.push({ ...f.conds[0] }); }, 'conds.2.name'],
    [f => { f.matches.push({ dev: '가상폰 A 256GB', name: '가상폰 B' }); }, 'matches.1.dev'],
    [f => { f.matches[0].name = ''; }, 'matches.0.name'],
  ];
  for (const [patch, field] of cases) {
    const f = A.confForm(conf());
    patch(f);
    const { err } = A.formBody(f);
    assert.ok(err, field);
    assert.equal(err.field, field);
    assert.ok(err.msg);
  }
});

test('form_body_fee_won: 요금제 월정액은 원으로(1,000원부터), 77처럼 적으면 까닭을 알려 줘요(점검 ADMIN-3)', () => {
  const f = A.confForm(conf());
  f.extra[0].fee = '77';
  assert.deepEqual(A.formBody(f).err, { field: 'extra.0.fee', msg: '요금제 월정액은 원으로 적어요(77 → 77,000)' });
  f.extra[0].fee = '1,000';
  const ok = A.formBody(f);
  assert.equal(ok.err, null);
  assert.equal(ok.body.extra[0].fee, 1000);
  // 빈 값 · 글자는 예전 글 그대로예요.
  f.extra[0].fee = '';
  assert.equal(A.formBody(f).err.msg, '요금제 월정액을 원으로 적어 주세요(예: 77,000)');
});

test('form_body: 매장 지역 서울은 그대로 남겨요(빈 값만 뺌)', () => {
  const f = A.confForm(conf());
  f.store_region = { 7: '충청', 8: '서울', 9: '' };
  assert.deepEqual(A.formBody(f).body.store_region, { 7: '충청', 8: '서울' });
});

test('form_body: 켜진 매장 목록을 주면 꺼진 매장 지역은 빼고 보내요(마지막 점검 1: 서버가 400으로 막아 저장이 안 돼요)', () => {
  const f = A.confForm(conf());
  f.store_region = { 7: '충청', 8: '서울' };
  assert.deepEqual(A.formBody(f, ['7']).body.store_region, { 7: '충청' });
  assert.deepEqual(A.formBody(f, [7, 8]).body.store_region, { 7: '충청', 8: '서울' });
  assert.deepEqual(A.formBody(f).body.store_region, { 7: '충청', 8: '서울' });
});

test('summary_lines: 지역마다 수, 견준 것', () => {
  const r = {
    summary: { 서울: { models: 54, cells: 300, out: 2, ask: 1, addons: 12, skipped: 4 }, 충청: { models: 60, cells: 320, out: 0, ask: 0, addons: 12, skipped: 0 } },
    diff: null,
  };
  assert.deepEqual(A.summaryLines(r), [
    '서울: 기종 54줄 · 가격 칸 300 · 재고없음 2 · 문의 1 · 부가 12 · 읽지 못한 줄 4',
    '충청: 기종 60줄 · 가격 칸 320 · 재고없음 0 · 문의 0 · 부가 12 · 읽지 못한 줄 0',
    '처음 올린 단가표예요',
  ]);
  r.diff = { added: ['서울 · 가상폰 C'], added_n: 1, removed: [], removed_n: 0, changed_cells: 7 };
  assert.equal(A.summaryLines(r).at(-1), '지난 판과 견주면: 새 기종 1 · 빠진 기종 0 · 바뀐 가격 칸 7');
});

test('upload_warns: 못 읽은 지역 탭 · 기종 0줄을 경고 줄로(점검 ADMIN-2)', () => {
  const s = models => ({ models, cells: 1, out: 0, ask: 0, addons: 0, skipped: 0 });
  assert.deepEqual(A.uploadWarns({ summary: { 서울: s(10), 충청: s(0) } }), [
    "'시세표 충청' 탭에서 기종을 한 줄도 읽지 못했어요(머리 줄을 확인해 주세요)",
    "'시세표 세종' 탭을 찾지 못했어요 — 세종 매장 상담에는 단가가 나오지 않아요",
  ]);
  assert.deepEqual(A.uploadWarns({ summary: { 서울: s(10), 충청: s(3), 세종: s(1) } }), []);
  assert.deepEqual(A.uploadWarns({ summary: { 세종: s(2) } }), [
    "'시세표 서울' 탭을 찾지 못했어요 — 서울 매장 상담에는 단가가 나오지 않아요",
    "'시세표 충청' 탭을 찾지 못했어요 — 충청 매장 상담에는 단가가 나오지 않아요",
  ]);
  // 요약이 없는 답(옛 서버 · 깨진 답)에는 지어내지 않아요.
  assert.deepEqual(A.uploadWarns(null), []);
  assert.deepEqual(A.uploadWarns({ table_id: 1 }), []);
});

test('upload_warns_same_file: 이미 올린 파일을 또 올리면 그 판을 알려요(점검 ADMIN-9, 막지 않아요)', () => {
  const s = models => ({ models, cells: 1, out: 0, ask: 0, addons: 0, skipped: 0 });
  const full = { 서울: s(10), 충청: s(3), 세종: s(1) };
  const at = Date.UTC(2026, 11, 3, 0, 30); // 한국 시각 12-03 09:30
  const line = '판 2(12-03 09:30)과 같은 파일이에요. 오늘 파일이 맞는지 확인해 주세요';
  assert.deepEqual(A.uploadWarns({ summary: full, same_as: { table_id: 2, at } }), [line]);
  // 다른 경고가 있으면 그 앞에 와요.
  assert.deepEqual(A.uploadWarns({ summary: { 서울: s(10), 충청: s(3) }, same_as: { table_id: 2, at } }), [
    line,
    "'시세표 세종' 탭을 찾지 못했어요 — 세종 매장 상담에는 단가가 나오지 않아요",
  ]);
  // 같은 판이 없거나(null) 이상한 값이면 지어내지 않아요.
  for (const same_as of [null, undefined, {}, { table_id: 0, at }, { table_id: 'x', at }, { table_id: 2, at: 'x' }, 'x']) {
    assert.deepEqual(A.uploadWarns({ summary: full, same_as }), [], JSON.stringify(same_as));
  }
});

test('up_done_text: 올린 뒤 알림 글은 결과 상자의 경고 줄(지역 · 같은 파일 · 없는 이름)이 하나라도 있으면 경고 글로 끝나요(점검 ADMIN-2)', () => {
  const s = models => ({ models, cells: 1, out: 0, ask: 0, addons: 0, skipped: 0 });
  const full = { table_id: 3, summary: { 서울: s(10), 충청: s(3), 세종: s(1) } };
  const DONE = '단가표 판 3을(를) 올렸어요. 지금부터 이 판을 써요';
  const WARN = `${DONE}. 아래 경고를 확인해 주세요`;
  const REGION = "'시세표 세종' 탭을 찾지 못했어요 — 세종 매장 상담에는 단가가 나오지 않아요";
  const STALE = '추가 조건에 지금 단가표에 없는 이름이 있어요: KT 가상폰  A. 아래 단가표 설정에서 고쳐 주세요';
  const stale = { matches: [], extra: [{ car: 'KT', name: '가상폰  A' }] };
  // 경고가 하나도 없으면(없는 이름을 아직 견주지 못했어도) 그대로 끝나요.
  for (const st of [null, undefined, { matches: [], extra: [] }]) {
    assert.deepEqual(A.resultWarns(full, st), []);
    assert.equal(A.upDoneText(full, st), DONE);
  }
  // 지역 경고만.
  const two = { table_id: 3, summary: { 서울: s(10), 충청: s(3) } };
  assert.deepEqual(A.resultWarns(two, null), [REGION]);
  assert.equal(A.upDoneText(two, null), WARN);
  // 없는 이름 경고만(지역 탭은 다 있어요): 결과 상자에 경고 줄이 있으니 알림 글도 경고로 끝나요.
  assert.deepEqual(A.resultWarns(full, stale), [STALE]);
  assert.equal(A.upDoneText(full, stale), WARN);
  // 둘 다: 결과 상자에는 올린 파일의 경고가 먼저, 없는 이름이 그 뒤.
  assert.deepEqual(A.resultWarns(two, stale), [REGION, STALE]);
  assert.equal(A.upDoneText(two, stale), WARN);
});

test('switch_questions: 판을 바꾸는 두 물음은 같은 글로 끝나요(점검 ADMIN-13)', () => {
  assert.equal(A.PRICE_SWITCH_NOTE, '지금부터 새 상담은 이 판을 써요. 열려 있는 상담은 [새로 보기]를 눌러야 바뀌어요');
  assert.equal(A.upQuestion('a.xlsx'), `'a.xlsx'을(를) 지금 단가표로 올릴까요? ${A.PRICE_SWITCH_NOTE}`);
  assert.equal(A.useQuestion({ table_id: 3, file_name: 'a.xlsx' }), `판 3(a.xlsx)을(를) 지금 단가표로 쓸까요? ${A.PRICE_SWITCH_NOTE}`);
  assert.ok(A.upQuestion('a.xlsx').endsWith(A.PRICE_SWITCH_NOTE) && A.useQuestion({ table_id: 3, file_name: 'a.xlsx' }).endsWith(A.PRICE_SWITCH_NOTE));
});

test('skip_line: 읽지 못한 줄 글(머리 줄을 못 찾은 0번 줄은 줄 번호 없이)', () => {
  assert.equal(A.skipLine({ row: 12, col: 'D', why: '숫자가 아니에요' }), '12번 줄 D칸: 숫자가 아니에요');
  assert.equal(A.skipLine({ row: 12, col: null, why: '이름이 없어요' }), '12번 줄: 이름이 없어요');
  assert.equal(A.skipLine({ row: 0, col: null, why: '머리 줄을 찾지 못했어요' }), '머리 줄을 찾지 못했어요');
});

test('stale_names: 지금 단가표에 없는 기종 이름(기종 맞추기 · 추가 조건)을 찾아요(점검 ADMIN-4)', () => {
  const row = (n, names) => ({ row: n, names, cells: {} });
  const book = { regions: { 서울: { tab: '시세표 서울', blocks: [{ head: 5, cond: {}, fee: {}, rows: [row(6, { SK: '가상폰 A' })] }], addons: [] } } };
  const c = {
    matches: [{ dev: 'x', name: '가상폰 A' }, { dev: 'y', name: '가상폰  A' }],
    extra: [
      { car: 'SK', agency: '가상대리점', name: '가상폰 A', typ: 'all', fee: 77000, add: 30000, memo: '' },
      { car: 'KT', agency: '가상대리점', name: '가상폰 A', typ: 'all', fee: 77000, add: 30000, memo: '' },
    ],
  };
  assert.deepEqual(A.staleNames(c, book), { matches: [c.matches[1]], extra: [c.extra[1]] });
  // 다른 지역 탭에만 있는 이름도 있는 이름이에요. 추가 조건은 그 통신사 칸에 있어야 해요.
  const two = { regions: { ...book.regions, 충청: { tab: '시세표 충청', blocks: [{ head: 5, cond: {}, fee: {}, rows: [row(6, { KT: '가상폰 A', SK: '가상폰  A' })] }], addons: [] } } };
  assert.deepEqual(A.staleNames(c, two), { matches: [], extra: [] });
  // 화면 입력 글(confForm 꼴)도 같은 칸 이름이라 그대로 넣어요. 앞뒤 빈칸은 저장 때처럼 떼고 견줘요. 이름이 빈 줄은 보지 않아요.
  const f = A.confForm({ ...conf(), matches: c.matches, extra: c.extra });
  f.matches.push({ dev: '', name: '' }, { dev: 'z', name: ' 가상폰 A ' });
  const st = A.staleNames(f, book);
  assert.deepEqual([st.matches, st.extra], [[f.matches[1]], [f.extra[1]]]);
  // 단가표가 없으면(아직 안 올림 · 못 받음) 견줄 것이 없어 빈 목록.
  assert.deepEqual(A.staleNames(c, null), { matches: [], extra: [] });
  assert.deepEqual(A.staleNames(null, book), { matches: [], extra: [] });
});

test('stale_lines: 올린 결과에 보일 없는 이름 경고 글(같은 이름은 한 번, 많으면 앞 10개)', () => {
  assert.deepEqual(A.staleLines({ matches: [], extra: [] }), []);
  assert.deepEqual(A.staleLines({
    matches: [{ dev: 'y', name: '가상폰  A' }, { dev: 'z', name: ' 가상폰  A ' }],
    extra: [{ car: 'KT', name: '가상폰 A' }],
  }), [
    '기종 맞추기에 지금 단가표에 없는 이름이 있어요: 가상폰  A',
    '추가 조건에 지금 단가표에 없는 이름이 있어요: KT 가상폰 A',
  ]);
  const many = Array.from({ length: 12 }, (_, i) => ({ dev: `d${i}`, name: `가상폰 ${i}` }));
  assert.deepEqual(A.staleLines({ matches: many, extra: [] }), [
    `기종 맞추기에 지금 단가표에 없는 이름이 있어요: ${many.slice(0, 10).map(m => m.name).join(' · ')} 외 2개`,
  ]);
});

test('book_names: 통신사마다 지금 단가표의 기종 이름(고르기 목록)', () => {
  const row = (n, names) => ({ row: n, names, cells: {} });
  const book = { regions: {
    서울: { blocks: [{ rows: [row(6, { SK: '가상폰 B', KT: '가상폰 A' }), row(7, { SK: '가상폰 A' })] }] },
    충청: { blocks: [{ rows: [row(6, { SK: '가상폰 A', LG: '가상폰 C' })] }] },
  } };
  assert.deepEqual(A.bookNames(book), { SK: ['가상폰 A', '가상폰 B'], KT: ['가상폰 A'], LG: ['가상폰 C'], all: ['가상폰 A', '가상폰 B', '가상폰 C'] });
  assert.deepEqual(A.bookNames(null), { SK: [], KT: [], LG: [], all: [] });
});

test('table_line: 지난 판 한 줄 요약 · 크기', () => {
  const t = { summary: { 서울: { models: 12 }, 충청: { models: 9 } }, file_size: 1_572_864 };
  assert.equal(A.tableLine(t), '서울 기종 12 · 충청 기종 9');
  assert.equal(A.tableLine({ summary: null }), '');
  assert.equal(A.sizeText(1_572_864), '1.5MB');
  assert.equal(A.sizeText(2048), '2KB');
  assert.equal(A.sizeText(100), '1KB');
});

test('blank_row: 통신사·유형만 고른 줄은 빈 줄', () => {
  assert.equal(A.blankRow({ car: 'SK', typ: 'all', name: ' ', add: '' }), true);
  assert.equal(A.blankRow({ car: 'SK', typ: 'all', name: '가상부가1', add: '' }), false);
});

test('file_check: 확장자와 16MB', () => {
  assert.equal(A.fileCheck('단가표.xlsm', 10), '');
  assert.equal(A.fileCheck('a.XLSX', 10), '');
  assert.equal(A.fileCheck('a.xls', 10), '엑셀 파일(.xlsx · .xlsm)만 올려요');
  assert.equal(A.fileCheck('a.xlsx', 16 * 1_048_576 + 1), '파일이 너무 커요(16MB까지)');
  assert.equal(A.fileCheck('a.xlsx', 0), '빈 파일이에요');
});

test('up_err_text: 올리기 실패 글', () => {
  assert.equal(A.upErrText({ code: 'price_file', reason: 'not_xlsx', message: 'm' }), '엑셀 파일이 아니거나 깨졌어요. 엑셀에서 다시 저장해 주세요');
  assert.equal(A.upErrText({ code: 'price_file', reason: 'too_big', message: 'm' }), '엑셀 안의 표가 너무 커요');
  assert.equal(A.upErrText({ code: 'too_large', status: 413, message: 'm' }), '파일이 너무 커요(16MB까지)');
  assert.equal(A.upErrText({ code: 'price_no_tabs', message: '탭이 없어요' }), '탭이 없어요');
});
