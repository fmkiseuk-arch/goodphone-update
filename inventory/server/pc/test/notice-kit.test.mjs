// 판매 ③-2 Task 2: 안내장 문구 파일 검사 · 통신사 고르기 · 꾸미기 · 토큰(notice-kit.js). 검사 정답은 서버와
// 함께 쓰는 pc/test/notice-kit-check.json이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checkNotice, NOTICE_MSG, NOTICE_ITEMS, nv, num, fill, plain } from '../notice-kit.js';

const KIT = fs.readFileSync(new URL('./notice-kit.json', import.meta.url), 'utf8');
const CASES = JSON.parse(fs.readFileSync(new URL('./notice-kit-check.json', import.meta.url), 'utf8'));

// 점 경로의 부모와 마지막 조각(숫자 조각은 배열 자리) — 서버 시험(t91)과 같은 방식.
function parent(root, path) {
  const parts = path.split('.');
  const last = parts.pop();
  let cur = root;
  for (const p of parts) {
    cur = Array.isArray(cur) ? cur[Number(p)] : cur[p];
    if (cur === undefined || cur === null || typeof cur !== 'object') throw new Error('경로 ' + path);
  }
  return [cur, last];
}

function kitWith(set, del) {
  const v = JSON.parse(KIT);
  for (const [p, x] of Object.entries(set || {})) {
    const [o, last] = parent(v, p);
    if (Array.isArray(o)) o[Number(last)] = structuredClone(x);
    else o[last] = structuredClone(x);
  }
  for (const p of del || []) {
    const [o, last] = parent(v, p);
    if (Array.isArray(o)) o.splice(Number(last), 1);
    else delete o[last];
  }
  return v;
}

function checkText(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    return { field: '', msg: NOTICE_MSG.SHAPE };
  }
  return checkNotice(obj);
}

const kit = JSON.parse(KIT);
const ctx = (over = {}) => ({
  kit, car: 'SKT', today: '2026-12-18', store: '굳폰 창동', carName: 'SK',
  adm: { '요금제 유지일': 93, '부가 해지 가능일': 0, '인터넷TV 유지일': 1095 },
  card: { name: '시험카드', tier: '30', disc: 15000, amt: 360000, m: 15620 },
  ...over,
});
const text = (lines) => lines.map((l) => l.parts.map((p) => (p.blank ? '[ ]' : p.s)).join('')).join('\n');

test('check_matches_shared_cases', () => {
  assert.ok(CASES.cases.length > 40);
  let jsOnly = 0;
  for (const c of CASES.cases) {
    const got = typeof c.raw === 'string' ? checkText(c.raw) : checkNotice(kitWith(c.set, c.del));
    assert.deepEqual(got, c.fault, c.name);
    if (c.js_only) jsOnly += 1;
  }
  assert.ok(jsOnly >= 10, '화면만 보는 줄');
});

test('proto_item_name_rejected', () => {
  // JSON.parse는 "__proto__"를 제 열쇠로 만들어요. 객체 기본 이름도 모르는 항목이에요(서버와 같게).
  const s = JSON.stringify(JSON.parse(KIT)).replace('"vals":{', '"vals":{"__proto__":"x",');
  assert.notEqual(s, JSON.stringify(JSON.parse(KIT)));
  assert.deepEqual(checkText(s), { field: 'vals.__proto__', msg: NOTICE_MSG.ITEM });
});

test('items_table', () => {
  const kinds = Object.values(NOTICE_ITEMS);
  assert.equal(kinds.length, 48);
  assert.deepEqual(
    ['num', 'text', 'list'].map((k) => kinds.filter((x) => x === k).length),
    [6, 33, 9],
  );
  assert.equal(Object.keys(kit.vals).length, 48, '지어낸 파일은 모든 항목을 써요');
});

test('car_fallback_star', () => {
  assert.equal(nv(kit, '휴대폰 유지일', 'KT'), 90);
  assert.equal(nv(kit, '휴대폰 유지일', 'SKT'), 100, '통신사 값이 없으면 *');
  assert.equal(nv(kit, '부가 경고', 'SKT'), undefined, '*도 없으면 없음');
  assert.equal(nv(kit, '회사 이름', 'LGUPLUS'), '시험상사', '통신사 없는 값');
  const k2 = { vals: { '안내장 제목': { '*': '모두', KT: '' }, '안내사항': { '*': ['가'], KT: [] } } };
  assert.equal(nv(k2, '안내장 제목', 'KT'), '모두', '빈 글이면 *');
  assert.deepEqual(nv(k2, '안내사항', 'KT'), ['가'], '빈 목록이면 *');
  assert.equal(nv(null, '회사 이름', 'KT'), undefined);
});

test('num_defaults', () => {
  assert.equal(num(ctx({ kit: { vals: {} } }), '휴대폰 약정 개월'), 24);
  assert.equal(num(ctx({ kit: { vals: {} } }), '인터넷TV 약정 개월'), 36);
  assert.equal(num(ctx({ kit: { vals: {} } }), '교환 가능 일수'), 14);
  assert.equal(num(ctx({ kit: { vals: { '교환 가능 일수': 0 } } }), '교환 가능 일수'), 14, '0도 기본값(사본과 같음)');
  assert.equal(num(ctx({ kit: { vals: {} } }), '계약서 인터넷TV 유지일'), 1095, '없으면 관리 값 인터넷TV 유지일');
  assert.equal(num(ctx(), '계약서 인터넷TV 유지일'), 1095);
  assert.equal(num(ctx(), '요금제 유지일'), 93, '관리 값');
  assert.equal(num(ctx(), '부가 해지 가능일'), 0);
  assert.equal(num(ctx(), '가이드라인'), 55000);
  assert.equal(num(ctx({ car: 'LGUPLUS' }), '가이드라인'), 0, '없으면 0');
});

test('marks_and_nest', () => {
  const L = fill('가 **빨 !!굵!! 강** ==형광== __밑__ 끝', ctx());
  assert.equal(L.length, 1);
  const flags = L[0].parts.map((p) => [p.s, !!p.red, !!p.b, !!p.mark, !!p.u]);
  assert.deepEqual(flags, [
    ['가 ', false, false, false, false],
    ['빨 ', true, false, false, false],
    ['굵', true, true, false, false],
    [' 강', true, false, false, false],
    [' ', false, false, false, false],
    ['형광', false, false, true, false],
    [' ', false, false, false, false],
    ['밑', false, false, false, true],
    [' 끝', false, false, false, false],
  ]);
});

test('small_lines_and_marks_across_lines', () => {
  const L = fill('첫 **줄\n└ 작은** 글\nㄴ 작은 둘\n*작은 셋\n**빨강** 보통', ctx());
  assert.deepEqual(L.map((l) => l.small), [false, true, true, true, false]);
  assert.equal(L[1].parts[0].red, true, '꾸미기가 줄을 넘어가요');
  assert.equal(text(L), '첫 줄\n└ 작은 글\nㄴ 작은 둘\n*작은 셋\n빨강 보통');
  assert.equal(plain(L), '첫 줄\n└ 작은 글\nㄴ 작은 둘\n*작은 셋\n빨강 보통');
});

test('tokens_dates', () => {
  const L = fill('{D+14}|{d+7}|{D+요금제 유지일}|{d+요금제 유지일+1}|{오늘}|{D+0}', ctx());
  assert.equal(text(L), '2027년 1월 1일|2026.12.25|2027년 3월 21일|2027.3.22|2026년 12월 18일|2026년 12월 18일');
});

test('tokens_numbers_and_context', () => {
  const L = fill('{휴대폰 유지일}·{요금제 유지일+1}·{가이드라인}·{매장}·{통신사}·{카드 이름}·{카드사}·{카드 실적}·{카드 월할인}·{카드가}·{카드 월할부}·{카드 월할부 만원}', ctx());
  assert.equal(text(L), '100·94·55,000·굳폰 창동·SK·시험카드·시험·30·15,000·360,000·15,620·1.6');
});

test('missing_number_is_blank', () => {
  const L = fill('A{부가 해지 가능일}B{D+부가 해지 가능일}C{가이드라인}D{빈칸}E', ctx({ car: 'LGUPLUS' }));
  assert.equal(text(L), 'A[ ]B[ ]C[ ]D[ ]E');
  const blanks = L[0].parts.filter((p) => p.blank);
  assert.equal(blanks.length, 4);
  assert.ok(!text(L).includes('0'), '0이나 undefined를 찍지 않아요');
  assert.equal(text(fill('{매장}·{카드가}', ctx({ store: '', card: null }))), '[ ]·[ ]');
});

test('text_token_one_level', () => {
  // 카톡 채널 = "{매장} 시험 채널" → 매장은 풀려요.
  assert.equal(text(fill('"{카톡 채널}"', ctx())), '"굳폰 창동 시험 채널"');
  // 글 항목 안의 글 항목 토큰은 한 번만 풀어요(빈 글).
  const k = { vals: { '회사 이름': '{카톡 채널}', '카톡 채널': '채널' } };
  assert.equal(text(fill('[{회사 이름}]', ctx({ kit: k }))), '[]');
  // 글 항목의 꾸미기도 살아요.
  const L = fill('{보험 가입 기한}', ctx());
  assert.ok(L[0].parts.some((p) => p.red && p.s === '30일'));
  assert.equal(text(fill('{부가 경고}', ctx())), '', '없는 글 항목은 빈 글');
});

test('values_are_not_marks', () => {
  const L = fill('{매장} 끝', ctx({ store: '**별**' }));
  assert.equal(text(L), '**별** 끝', '값 안의 표지는 꾸미기가 아니에요');
  assert.ok(L[0].parts.every((p) => !p.red));
});
