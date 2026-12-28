// 붙여 넣은 글(시트 · 카톡 · 폰클 · 바코드 찍개)에서 폰을 꺼내는 규칙(paste-read.js, 앱과 같은 바이트).
// 값은 모두 지어낸 것이에요. 바코드 원문의 정답은 서버·앱의 core 시험과 같이 읽는 paste-number.json이에요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as P from '../paste-read.js';

const NUM = JSON.parse(fs.readFileSync(new URL('./paste-number.json', import.meta.url), 'utf8'));

// 시험이 볼 칸만 짧게: 브랜드 첫 글자 · 번호 · 이름 글
const brief = (r) => r.rows.map((u) => [u.brand === 'apple' ? 'A' : 'S', u.number, u.name]);
const APPLE1 = 'QW3RT5YU8P';
const APPLE2 = 'GPTEST0001';
const APPLE3 = 'GPTEST0002';
const EAN = '8806097679431';
const IMEI = '490154203237518';

test('app copy is byte-equal: 앱이 쓰는 파일은 PC 정본과 같아요', () => {
  const here = fs.readFileSync(new URL('../paste-read.js', import.meta.url));
  const app = fs.readFileSync(new URL('../../../app/ui/inv/paste-read.js', import.meta.url));
  assert.ok(here.equals(app), 'bash inventory/scripts/sync-sales-calc.sh 를 돌려 주세요');
});

test('number_of_raw: 바코드 원문에서 번호를 꺼내는 답이 core와 같아요', () => {
  assert.ok(NUM.cases.length >= 25);
  for (const c of NUM.cases) {
    const got = P.numberOfRaw(c.raw, c.format);
    assert.deepEqual(got && [got.brand, got.number], c.out, `${c.format} ${JSON.stringify(c.raw)}`);
  }
});

test('code_of_raw: 갤럭시 줄 바코드 앞부분이 SM으로 시작하면 모델 코드', () => {
  assert.equal(P.codeOfRaw('SMA175AA1234567Z'), 'SMA175AA');
  assert.equal(P.codeOfRaw('CT85M7654321I'), null);
  assert.equal(P.codeOfRaw('AXE1234567%'), null);
  assert.equal(P.codeOfRaw('SQW3RT5YU8P'), null);
});

test('tidy: 안 보이는 글자 · 전각 · 긴 줄표 · 자모 나뉜 한글', () => {
  assert.equal(P.tidy('\uFEFFUIP17PR\u2011256\u200B\u3000실버'), 'UIP17PR-256 실버');
  assert.equal(P.tidy('\uFF21\uFF22\uFF11\uFF12'), 'AB12');
  assert.equal(P.tidy('\u1100\u1161'), '가');
  assert.equal(P.tidy('a\r\nb\rc'), 'a\nb\nc');
  assert.equal(P.tidy(null), '');
});

// ───────── 카톡 한 줄 ─────────

test('카톡 한 줄: 모델명 · 색상 · 일련번호를 빈칸으로 이어 쓴 글', () => {
  assert.deepEqual(brief(P.readStock(`UIP17PR-256  실버  ${APPLE1}`)), [['A', APPLE1, 'UIP17PR-256 실버']]);
  assert.deepEqual(brief(P.readStock(`UIP17PR-256 실버 ${APPLE1.toLowerCase()}`)), [['A', APPLE1, 'UIP17PR-256 실버']]);
  assert.deepEqual(brief(P.readStock('SM-S948N256 코발트바이올렛 1234567')), [['S', '1234567', 'SM-S948N256 코발트바이올렛']]);
  // 차례가 달라도, 쉼표·빗금·괄호로 나눠도
  assert.deepEqual(brief(P.readStock(`${APPLE1} UIP17PR-256 실버`)), [['A', APPLE1, 'UIP17PR-256 실버']]);
  assert.deepEqual(brief(P.readStock(`UIP17PR-256/실버/${APPLE1}`)), [['A', APPLE1, 'UIP17PR-256 실버']]);
  assert.deepEqual(brief(P.readStock(`UIP17PR-256, 실버, ${APPLE1}`)), [['A', APPLE1, 'UIP17PR-256 실버']]);
  assert.deepEqual(brief(P.readStock(`아이폰17프로 256 실버 (${APPLE1})`)), [['A', APPLE1, '아이폰17프로 256 실버']]);
});

test('카톡 여러 줄: 줄 번호 · 몇 대 · 상태 말은 이름에서 빠져요', () => {
  const t = [
    '1. UIP17PR-256 실버 ' + APPLE1,
    '2) UIP17-256 블랙 ' + APPLE2 + ' 1대',
    '③ SM-A175N128 라이트블루 7654321 정상 새상품',
    '- SM-A175N128 블랙 7654322 미개봉',
  ].join('\n');
  assert.deepEqual(brief(P.readStock(t)), [
    ['A', APPLE1, 'UIP17PR-256 실버'],
    ['A', APPLE2, 'UIP17-256 블랙'],
    ['S', '7654321', 'SM-A175N128 라이트블루'],
    ['S', '7654322', 'SM-A175N128 블랙'],
  ]);
});

test('카톡 PC · 폰 복사: 이름과 시각 머리, 날짜 줄은 빼요', () => {
  const pc = [
    '--------------- 2026년 12월 22일 화요일 ---------------',
    `[시험 직원] [오후 3:12] UIP17PR-256 실버 ${APPLE1}`,
    `[시험 직원] [오전 11:02] UIP17PR-256 실버 ${APPLE2}`,
  ].join('\n');
  assert.deepEqual(brief(P.readStock(pc)), [['A', APPLE1, 'UIP17PR-256 실버'], ['A', APPLE2, 'UIP17PR-256 실버']]);
  const phone = `2026년 12월 22일 오후 3:12, 시험 직원 : UIP17PR-256 실버 ${APPLE1}\n2026. 12. 22. 오후 3:13, 시험 직원 : 네`;
  assert.deepEqual(brief(P.readStock(phone)), [['A', APPLE1, 'UIP17PR-256 실버']]);
});

test('우리 앱의 카톡 글: 모델 줄 · 빈 줄 · 번호 줄, 맨 아래 모델별 대수는 안 읽어요', () => {
  const t = [
    '굳폰 재고 3대 (아이폰 2 · 갤럭시 1)', '',
    '1. 아이폰 17 Pro 실버 256GB', '', APPLE1, '',
    '2. 아이폰 17 Pro 실버 256GB (고침, 읽힌 번호 QW3RT5YU8Q)', '', APPLE2, '',
    '3. 갤럭시 S26 울트라 블랙 256GB (직접 넣음)', '', '1234567', '',
    '모델별 대수', '· 17 Pro 실버 256GB 2대', '· S26 울트라 블랙 256GB 1대',
  ].join('\n');
  const r = P.readStock(t);
  assert.deepEqual(brief(r), [
    ['A', APPLE1, '아이폰 17 Pro 실버 256GB'],
    ['A', APPLE2, '아이폰 17 Pro 실버 256GB'],
    ['S', '1234567', '갤럭시 S26 울트라 블랙 256GB'],
  ]);
  assert.deepEqual(r.bad, []);
});

test('모델 줄 아래 번호 여러 줄: 다음 모델 줄까지 같은 모델', () => {
  const t = `UIP17PR-256 실버\n${APPLE1}\n${APPLE2}\n\nSM-S948N256 블랙 2대\n1234567\n7654321`;
  assert.deepEqual(brief(P.readStock(t)), [
    ['A', APPLE1, 'UIP17PR-256 실버'], ['A', APPLE2, 'UIP17PR-256 실버'],
    ['S', '1234567', 'SM-S948N256 블랙'], ['S', '7654321', 'SM-S948N256 블랙'],
  ]);
});

test('번호가 먼저이고 모델이 아래: 모델 줄로 끝나면 위 번호들에 붙여요', () => {
  const t = `${APPLE1}\nUIP17PR-256 실버\n1234567\nSM-S948N256 블랙`;
  assert.deepEqual(brief(P.readStock(t)), [['A', APPLE1, 'UIP17PR-256 실버'], ['S', '1234567', 'SM-S948N256 블랙']]);
  // 첫 번호만 이름이 없고 그다음부터는 모델 줄이 먼저인 글: 뒤 번호가 다른 모델이 되지 않아요
  const u = `${APPLE1}\nUIP17PR-256 실버\n${APPLE2}\n${APPLE3}`;
  assert.deepEqual(brief(P.readStock(u)), [['A', APPLE1, ''], ['A', APPLE2, 'UIP17PR-256 실버'], ['A', APPLE3, 'UIP17PR-256 실버']]);
});

test('한 줄에 번호가 여럿이면 모두 같은 모델', () => {
  assert.deepEqual(brief(P.readStock('SM-S948N256 블랙 1234567 7654321, 1112899')), [
    ['S', '1234567', 'SM-S948N256 블랙'], ['S', '7654321', 'SM-S948N256 블랙'], ['S', '1112899', 'SM-S948N256 블랙']]);
});

test('이름표가 붙은 글(일련번호: … · S/N …)', () => {
  assert.deepEqual(brief(P.readStock(`모델: UIP17PR-256\n색상: 실버\n일련번호: ${APPLE1}`)), [['A', APPLE1, 'UIP17PR-256 실버']]);
  assert.deepEqual(brief(P.readStock(`모델명 UIP17PR-256 색상 실버 S/N ${APPLE1} IMEI ${IMEI}`)), [['A', APPLE1, 'UIP17PR-256 실버']]);
  assert.deepEqual(brief(P.readStock(`(S) Serial No. ${APPLE1}`)), [['A', APPLE1, '']]);
});

// ───────── 번호가 아닌 것 ─────────

test('모델명은 붙여 써도 일련번호로 세지 않아요', () => {
  for (const m of ['UIP17PR256', 'AIP17PR128', 'SMS948N256', 'IPHONE17PR', 'GALAXYS26U', 'SM-S948N256']) {
    assert.deepEqual(brief(P.readStock(`${m} 실버 ${APPLE1}`)), [['A', APPLE1, `${m} 실버`]], m);
  }
  // 서버가 아는 모델명(names)이면 모양이 일련번호 같아도 이름이에요
  assert.deepEqual(brief(P.readStock(`US948NK256 블랙 1234567`, { names: ['US948NK-256'] })), [['S', '1234567', 'US948NK256 블랙']]);
});

test('IMEI · 상품 바코드 · 전화 · 날짜 · 금액 · 송장은 번호가 아니에요', () => {
  assert.deepEqual(brief(P.readStock(`UIP17PR-256 실버 ${APPLE1} ${IMEI} 010-1234-5678 2026-12-22 1,250,000원 26.12.22 12/22`)), [['A', APPLE1, 'UIP17PR-256 실버']]);
  assert.deepEqual(brief(P.readStock('SM-S948N256 블랙 1234567 1250000')), [['S', '1234567', 'SM-S948N256 블랙']]);
  assert.deepEqual(brief(P.readStock('UIP17PR-256 실버 1550000 ' + APPLE1)), [['A', APPLE1, 'UIP17PR-256 실버']]);
  assert.deepEqual(brief(P.readStock('운송장 1234 5678 9012\n운송장번호: 123456789012')), []);
  assert.deepEqual(brief(P.readStock('01012345678\n010-1234-5678\n02-123-4567')), []);
});

test('7자리가 000으로 끝나고 그 줄에 그것뿐이면 넣되 금액일 수 있다고 알려요', () => {
  const r = P.readStock('SM-S948N256 블랙 1250000');
  assert.deepEqual(brief(r), [['S', '1250000', 'SM-S948N256 블랙']]);
  assert.deepEqual(r.rows[0].doubt, ['money']);
  assert.deepEqual(P.readStock('SM-S948N256 블랙 1234567').rows[0].doubt, []);
});

test('시트가 앞의 0을 지운 갤럭시 번호는 0을 채우고 알려요', () => {
  const r = P.readStock('SM-S948N256\t블랙\t193407\nSM-S948N256\t블랙\t1234567');
  assert.deepEqual(brief(r), [['S', '0193407', 'SM-S948N256 블랙'], ['S', '1234567', 'SM-S948N256 블랙']]);
  assert.deepEqual(r.rows.map((x) => x.doubt), [['zero'], []]);
  // 아이폰 줄의 여섯 자리는 번호가 아니에요
  assert.deepEqual(brief(P.readStock(`UIP17PR-256 실버 193407`)), []);
});

test('같은 번호가 두 번이면 하나로 세고 몇 번 겹쳤는지 알려요', () => {
  const r = P.readStock(`UIP17PR-256 실버 ${APPLE1}\n${APPLE1}`);
  assert.deepEqual(brief(r), [['A', APPLE1, 'UIP17PR-256 실버']]);
  assert.equal(r.dup, 1);
});

test('못 읽은 줄: 모델은 있는데 번호가 없거나 자릿수가 다르면 까닭을 알려요', () => {
  const r = P.readStock(`UIP17PR-256 실버 GPTEST001\nSM-S948N256 블랙 12345678\n안녕하세요 오늘 입고분입니다`);
  assert.deepEqual(brief(r), []);
  assert.deepEqual(r.bad.map((b) => [b.line, b.why]), [[1, 'length'], [2, 'length']]);
});

// ───────── 시트 ─────────

test('시트: 머리줄이 있으면 칸 이름대로, 차례가 어떻든', () => {
  const t = [
    '입고일\t입고처\t종류\t모델명\t일련번호\t색상\t상태\t입고가\t통신사\t비고',
    `2026-12-22\t시험거래처\t아이폰\tUIP17PR-256\t${APPLE1}\t실버\t정상\t1,550,000\tLGU+\t박스 찌그러짐`,
    '2026-12-22\t시험거래처\t갤럭시\tSM-S948N256\t193407\t블랙\t정상\t1250000\tLG U+\t',
  ].join('\n');
  const r = P.readStock(t);
  assert.deepEqual(r.rows.map((u) => [u.number, u.name, u.supplier, u.cost, u.carrier, u.note, u.doubt.join()]), [
    [APPLE1, 'UIP17PR-256 실버', '시험거래처', 1550000, 'LG U+', '박스 찌그러짐', ''],
    ['0193407', 'SM-S948N256 블랙', '시험거래처', 1250000, 'LG U+', '', 'zero'],
  ]);
});

test('시트: 머리줄의 IMEI · 출고가 · 전화 칸은 안 써요, 빈 줄과 합계 줄은 넘어가요', () => {
  const t = `번호\t모델\t컬러\t시리얼 번호\tIMEI\t출고가\n1\tUIP17PR-256\t실버\t${APPLE1}\t${IMEI}\t1550000\n\n2\tUIP17PR-256\t실버\t${APPLE2}\t${IMEI}\t1550000\n합계\t\t\t\t\t3100000`;
  const r = P.readStock(t);
  assert.deepEqual(brief(r), [['A', APPLE1, 'UIP17PR-256 실버'], ['A', APPLE2, 'UIP17PR-256 실버']]);
  assert.deepEqual(r.rows.map((u) => u.cost), [null, null]);
  assert.deepEqual(r.bad, []);
});

test('시트: 머리줄에 일련번호 칸이 있는데 그 칸이 비었거나 틀린 줄은 못 읽은 줄', () => {
  const r = P.readStock(`모델명\t일련번호\nUIP17PR-256\tGPTEST001\nUIP17PR-256\t\nUIP17PR-256\t${APPLE1}`);
  assert.deepEqual(brief(r), [['A', APPLE1, 'UIP17PR-256']]);
  assert.deepEqual(r.bad.map((b) => [b.line, b.why]), [[2, 'length'], [3, 'none']]);
});

test('시트: 머리줄이 없어도 칸마다 세어 일련번호 칸을 알아봐요(쉼표 없는 금액 칸과 헷갈리지 않게)', () => {
  const t = ['SM-S948N256\t블랙\t1234567\t1250500', 'SM-S948N256\t블랙\t7654321\t1250500', 'SM-A175N128\t블랙\t1112899\t330500'].join('\n');
  assert.deepEqual(brief(P.readStock(t)), [['S', '1234567', 'SM-S948N256 블랙'], ['S', '7654321', 'SM-S948N256 블랙'], ['S', '1112899', 'SM-A175N128 블랙']]);
  const cost = P.readStock(t).rows.map((u) => u.cost);
  assert.deepEqual(cost, [null, null, null]); // 칸 이름이 없으면 금액으로 넣지 않아요
});

// 2단계 안내가 이대로 말해요(t57_guide). 규칙을 바꾸면 안내서도 같이 고쳐요
test('카톡 글에 적힌 금액은 입고가로 안 읽어요: 머리줄이 있는 시트의 입고가 칸만 읽어요', () => {
  const cost = (t) => P.readStock(t).rows.map((u) => [u.number, u.cost]);
  for (const said of ['입고가 950,000원', '입고가 95만', '950,000원', '95만']) assert.deepEqual(cost(`UIP17PR-256 실버 ${APPLE1} SKT ${said}`), [[APPLE1, null]], said);
  assert.deepEqual(cost(`UIP17PR-256 실버\n${APPLE1}\n입고가: 950,000원`), [[APPLE1, null]]);
  assert.deepEqual(cost(`모델명\t일련번호\t입고가\nUIP17PR-256 실버\t${APPLE1}\t950,000`), [[APPLE1, 950000]]);
});

test('시트의 입고가 칸: 점으로 천 단위를 끊은 금액(950.000)을 950원으로 읽지 않아요', () => {
  const cost = (won) => P.readStock(`모델명\t일련번호\t입고가\nUIP17PR-256 실버\t${APPLE1}\t${won}`).rows.map((u) => u.cost);
  for (const [won, want] of [['950.000', 950000], ['950.500', 950500], ['1.250.000', 1250000], ['950.000원', 950000], ['1,250.000', 1250000]]) assert.deepEqual(cost(won), [want], won);
  // 소수점은 소수점이에요
  for (const [won, want] of [['950000.0', 950000], ['1,250,000.00', 1250000], ['1250000.000', 1250000], ['95.5만', 955000]]) assert.deepEqual(cost(won), [want], won);
  assert.deepEqual(['950.000', '1.250.000', '95.5만', '950,000.00'].map(P.moneyOf), [950000, 1250000, 955000, 950000]);
});

test('시트: 번호만 한 칸, 따옴표로 싸인 칸, 소수점이 붙은 번호', () => {
  assert.deepEqual(brief(P.readStock('1234567\n7654321\n')), [['S', '1234567', ''], ['S', '7654321', '']]);
  assert.deepEqual(brief(P.readStock(`"UIP17PR-256"\t"실버"\t"${APPLE1}"`)), [['A', APPLE1, 'UIP17PR-256 실버']]);
  assert.deepEqual(brief(P.readStock('SM-S948N256\t블랙\t1234567.0')), [['S', '1234567', 'SM-S948N256 블랙']]);
});

test('통신사 · 불량은 따로 꺼내고 이름에서 빼요', () => {
  const r = P.readStock(`UIP17PR-256 실버 ${APPLE1} LGU+ 불량`);
  assert.deepEqual([r.rows[0].name, r.rows[0].carrier, r.rows[0].defect], ['UIP17PR-256 실버', 'LG U+', true]);
  assert.equal(P.readStock(`SKT UIP17PR-256 실버 ${APPLE1}`).rows[0].carrier, 'SKT');
  assert.equal(P.readStock(`UIP17PR-256 실버 ${APPLE1} 자급제`).rows[0].carrier, '자급제');
  assert.equal(P.readStock(`UIP17PR-256 실버 ${APPLE1}`).rows[0].carrier, null);
});

test('아주 긴 글: 정해 둔 줄까지만 읽고 잘랐다고 알려요(이름은 120자까지)', () => {
  const many = Array.from({ length: P.LINE_MAX + 5 }, (_, i) => String(1000000 + i * 3 + 1)).join('\n');
  const r = P.readStock(many);
  assert.equal(r.rows.length, P.LINE_MAX);
  assert.equal(r.cut, 5);
  const long = P.readStock(`${'나'.repeat(300)} S26 울트라 ${'가'.repeat(300)} 1234567`).rows[0];
  assert.deepEqual([long.name.length, long.note.length], [120, 200]);
});

// ───────── 실무에서 섞여 들어오는 글 ─────────

test('한 줄에 모델과 번호 짝이 여럿이면(줄바꿈이 사라진 글) 짝마다 나눠요', () => {
  assert.deepEqual(brief(P.readStock(`UIP17PR-256 실버 ${APPLE1} SM-S948N256 블랙 1234567`)), [['A', APPLE1, 'UIP17PR-256 실버'], ['S', '1234567', 'SM-S948N256 블랙']]);
  assert.deepEqual(brief(P.readStock(`UIP17PR-256 실버 ${APPLE1} / UIP17-256 블랙 ${APPLE2} ${APPLE3}`)), [
    ['A', APPLE1, 'UIP17PR-256 실버'], ['A', APPLE2, 'UIP17-256 블랙'], ['A', APPLE3, 'UIP17-256 블랙']]);
  // 모델 · 번호 · 색 차례로 되풀이
  assert.deepEqual(brief(P.readStock(`UIP17PR-256 ${APPLE1} 실버 UIP17PR-256 ${APPLE2} 블랙`)), [['A', APPLE1, 'UIP17PR-256 실버'], ['A', APPLE2, 'UIP17PR-256 블랙']]);
  assert.deepEqual(brief(P.readStock('SM-S948N256 1234567 블랙 7654321 화이트')), [['S', '1234567', 'SM-S948N256 블랙'], ['S', '7654321', 'SM-S948N256 화이트']]);
  // 색만 바뀌는 글
  assert.deepEqual(brief(P.readStock('SM-S948N256 블랙 1234567 화이트 7654321')), [['S', '1234567', 'SM-S948N256 블랙'], ['S', '7654321', 'SM-S948N256 화이트']]);
  // 번호가 먼저
  assert.deepEqual(brief(P.readStock(`${APPLE1} UIP17PR-256 실버 1234567 SM-S948N256 블랙`)), [['A', APPLE1, 'UIP17PR-256 실버'], ['S', '1234567', 'SM-S948N256 블랙']]);
});

test('번호 줄에 색만 있으면 위 모델 줄의 그 색이에요', () => {
  assert.deepEqual(brief(P.readStock('S26 울트라 256\n1234567 블랙\n화이트 7654321')), [['S', '1234567', 'S26 울트라 256 블랙'], ['S', '7654321', 'S26 울트라 256 화이트']]);
  assert.deepEqual(brief(P.readStock(`UIP17PR-256\n실버\n${APPLE1}\n${APPLE2}\n블랙\n${APPLE3}`)), [
    ['A', APPLE1, 'UIP17PR-256 실버'], ['A', APPLE2, 'UIP17PR-256 실버'], ['A', APPLE3, 'UIP17PR-256 블랙']]);
});

test('모델 말이 섞인 색 이름(울트라마린)은 색이에요', () => {
  assert.deepEqual(brief(P.readStock(`UIP16-128\n${APPLE1} 울트라마린\n${APPLE2} 블랙`)), [['A', APPLE1, 'UIP16-128 울트라마린'], ['A', APPLE2, 'UIP16-128 블랙']]);
});

test('띄어 쓰거나 괄호에 넣은 +도 그 모델의 것이에요(S26 + · S26 (+) · 표의 한 칸). 다른 것을 더한 +는 아니에요', () => {
  const name = (text) => P.readStock(text).rows[0].name;
  for (const [text, want] of [
    ['S26 + 256 화이트 1234567', 'S26+ 256 화이트'], ['S26 (+) 256 블랙 1234567', 'S26+ 256 블랙'], ['S25 +256 네이비 1234567', 'S25+ 256 네이비'], ['갤럭시 S26 + 블랙 1234567', '갤럭시 S26+ 블랙'],
    [`아이폰16 + 128 블랙 ${APPLE1}`, '아이폰16+ 128 블랙'], [`아이폰 16 + (128) 블랙 ${APPLE1}`, '아이폰 16+ 128 블랙'], ['S26 + SKT 256 블랙 1234567', 'S26+ 256 블랙'], ['S26 +\n1234567', 'S26+'],
    ['모델명\t용량\t색상\t일련번호\nS26 +\t256\t블랙\t1234567', 'S26+ 256 블랙'],
    // 뒤에 빗금 · 쉼표 · 줄표 · U+가 와도, 앞이 세대 숫자뿐이어도 그 모델의 것이에요
    ['S26 + / 256 / 블랙 1234567', 'S26+ 256 블랙'], ['S26 +, 256, 블랙 1234567', 'S26+ 256 블랙'], ['S26 + - 256 블랙 1234567', 'S26+ 256 블랙'], ['S26 + U+ 256 블랙 1234567', 'S26+ 256 블랙'],
    [`16 + 128 핑크 ${APPLE1}`, '16+ 128 핑크'], [`16 + / 128 / 핑크 ${APPLE1}`, '16+ 128 핑크'],
    // 케이스를 더한 것 · 용량과 색을 이은 것은 플러스가 아니에요
    ['S26 + 케이스 256 블랙 1234567', 'S26 케이스 256 블랙'], ['S26 256 + 블랙 1234567', 'S26 256 블랙'], ['S26 256 블랙 + 케이스 1234567', 'S26 256 블랙'],
  ]) assert.equal(name(text), want, JSON.stringify(text));
});

test('모델이 아닌 말은 이름이 아니라 비고로 가요', () => {
  const r = P.readStock(`UIP17PR-256 실버\n${APPLE1} 박스 훼손\n${APPLE2}`);
  assert.deepEqual(brief(r), [['A', APPLE1, 'UIP17PR-256 실버'], ['A', APPLE2, 'UIP17PR-256 실버']]);
  assert.deepEqual(r.rows.map((u) => u.note), ['박스 훼손', '']);
  const one = P.readStock(`가상거래처 UIP17PR-256 실버 ${APPLE1}`).rows[0];
  assert.deepEqual([one.name, one.note], ['UIP17PR-256 실버', '가상거래처']);
  assert.deepEqual([P.readStock(`박스훼손 ${APPLE1}`).rows[0].name, P.readStock(`박스훼손 ${APPLE1}`).rows[0].note], ['', '박스훼손']);
  // 숫자가 있어도 모델 줄이 아닌 말은 아래 번호의 모델이 되지 않아요
  assert.deepEqual(brief(P.readStock(`2층 매장 입고분입니다\n${APPLE1}`)), [['A', APPLE1, '']]);
});

test('색 뒤에 따로 적은 모르는 말(울트러 · NEW · LTE)은 이름에도 이어요. 비고로만 보내면 남은 글의 다른 폰이 저절로 붙어요', () => {
  const one = (text) => { const u = P.readStock(text).rows[0]; return [u.name, u.note]; };
  const S = 'S26 256 블랙', A = '아이폰 17 256 블랙';
  for (const w of ['울트러', '프러스', '플러스급', '팬에디션', '에지', 'NEW', 'LTE']) for (const [text, note] of [[`${S} ${w} 1234567`, w], [`${S} (${w}) 1234567`, w], [`1234567 ${S} ${w}`, w], [`${S} ${w}\n1234567\n7654321`, ''], [`${S} ${w} 1234567, 7654321`, w]]) {
    assert.deepEqual(one(text), [`${S} ${w}`, note], JSON.stringify(text));
  }
  for (const w of ['e', 'NP', '멕스']) assert.deepEqual(one(`${A} ${w} ${APPLE1}`), [`${A} ${w}`, w]);
  assert.equal(one(`${S} e 1234567`)[0], S); // e는 아이폰에만 있어요
  // 폰클 이름을 가르는 말은 어디에 적었든요: 번호 뒤 · 모델 앞 · 표의 비고 칸 · 이름 없는 칸
  for (const text of [`${S} 1234567 NEW`, `NEW ${S} 1234567`, `모델명\t색상\t비고\t일련번호\nS26 256\t블랙\tNEW\t1234567`, `S26 256\t블랙\tNEW\t1234567`]) assert.deepEqual(one(text), [`${S} NEW`, 'NEW'], JSON.stringify(text));
  // 해를 적은 이름(아이폰 17 2026). 날짜의 해는 아니에요
  assert.deepEqual([one(`아이폰 17 2026 256 블랙 ${APPLE1}`)[0], one(`${A} 2026 ${APPLE1}`)[0], one(`2026-12-23 입고\n${A} ${APPLE1}`)[0]], ['아이폰 17 2026 256 블랙', `${A} 2026`, A]);
  assert.equal(one(`${S} +모델 1234567`)[0], `${S} 플러스`);
});

test('상태 · 구분 칸의 NEW와 글머리의 [NEW]는 새 폰이라는 말이라 비고로만 가요', () => {
  const one = (text) => { const u = P.readStock(text).rows[0]; return [u.name, u.note.toUpperCase()]; };
  const S = 'S26 256 블랙', only = (text, want = [S, 'NEW']) => assert.deepEqual(one(text), want, JSON.stringify(text));
  for (const head of ['상태', '현황', '구분', '상품상태', '신품 여부', '등급']) {
    only(`모델\t색상\t${head}\t일련번호\nS26 256\t블랙\tNEW\t1234567`);
    only(`${head}\t모델\t색상\t일련번호\nNEW\tS26 256\t블랙\t1234567`);
    only(`모델\t${head}\t일련번호\nS26 256 블랙\tnew\t1234567`);
  }
  for (const mark of ['[NEW]', '(new)', '【NEW】', '★NEW★', '**NEW**']) only(`${mark} ${S} 1234567`);
  only('모델\t색상\t일련번호\n[NEW] S26 256\t블랙\t1234567');
  only(`${S} 상태 NEW 1234567`, [S, '상태 NEW']);
  assert.equal(one(`[NEW] ${S}\n1234567\n7654321`)[0], S);
  // 이름의 자리에도 적었으면 그것은 이름이에요
  only('모델\t색상\t상태\t일련번호\nS26 NEW 256\t블랙\tNEW\t1234567', ['S26 NEW 256 블랙', 'NEW']);
  only('[NEW] S26 NEW 256 블랙 1234567', ['S26 NEW 256 블랙', 'NEW']);
});

test('갈래(울트라 · 플러스 · 프로 …)를 품었거나 한 글쇠만 다른 말만 이름에 이어요. 나머지 모르는 말(외상 · 부천 · 와이프꺼)은 비고로만 가요', () => {
  const S = 'S26 256 블랙', both = (w) => [`${S} ${w} 1234567`, `1234567 ${S} ${w}`].map((text) => { const u = P.readStock(text).rows[0]; return [u.name, u.note]; });
  const words = (list) => list.trim().split(/\s+/);
  for (const w of words(`외상 직영 부천 의정부 증정 공시지원 와이프 와이프꺼 완납 약정 확정기변 위탁 사입 대납 후불 미수 긴급 수원 대구 울산 울릉 용인 지사 영업 총무 대표 엄마 아빠 친구 VIP
    개통전 개통후 파손보험 포장 쇼핑백 풀구성 무상 유상 출장 직접 화물 착불 미리 미나 지니 에러 에이 프리 프리미엄 프로모션 프로그램 에어컨 홈플러스 팩스 택스 플래시 플러그 플라스틱 프린트 오지 이지
    오프라인 네이버 카톡 보조금 데이터 군인 특판 추첨 월말 다음달 수수료 환수 상계 분리 낱개 내수 수출 회선유지 유예 연체 인수 등록 취급 불가 급구 렌탈 대여 외상폰 약정폰`)) assert.deepEqual(both(w), [[S, w], [S, w]], w);
  for (const w of words('울트러 올트라 울트 울투라 플라스 프라스 풀러스 푸로 프로멕스 멕스 막스 에지 앳지 엣찌 팬에디션 에디션 애디션 플러스급 프맥급 PM PRM 에프이 슬림 LTE폰 ULTAR PULS EGDE EDITION')) assert.deepEqual(both(w), [[`${S} ${w}`, w], [`${S} ${w}`, w]], w);
});

test('색 뒤의 말이어도 상태 · 때 · 사람 · 자리의 말과 번호 뒤에 적은 말은 비고로만 가요. 폰클의 코드를 적은 글도요', () => {
  const one = (text) => { const u = P.readStock(text).rows[0]; return [u.name, u.note]; };
  const S = 'S26 256 블랙';
  for (const w of ['급매', '박스훼손', '창고', '오후도착', '3번박스', 'A2', 'U', '담당', '김가상', '기본']) assert.deepEqual(one(`${S} ${w} 1234567`), [S, w], w);
  for (const w of ['보내드릴게요', '오늘도착분', '오전발송']) assert.equal(one(`${S} ${w}\n1234567`)[0], S, w);
  assert.deepEqual(one(`${S} 1234567 새벽입고건들`), [S, '새벽입고건들']);
  assert.deepEqual(one(`UIP17PR-256 실버 새벽입고건들 ${APPLE1}`), ['UIP17PR-256 실버', '새벽입고건들']);
});

test('모델이 적힌 번호 줄 아래에 번호만 있는 줄: 위 줄과 같은 모델로 보고 표시해요', () => {
  const r = P.readStock(`UIP17PR-256 실버 ${APPLE1}\n${APPLE2}\nSM-S948N256 블랙 1234567\n7654321`);
  assert.deepEqual(brief(r), [['A', APPLE1, 'UIP17PR-256 실버'], ['A', APPLE2, 'UIP17PR-256 실버'], ['S', '1234567', 'SM-S948N256 블랙'], ['S', '7654321', 'SM-S948N256 블랙']]);
  assert.deepEqual(r.rows.map((u) => u.doubt.join()), ['', 'above', '', 'above']);
  // 아이폰 모델 아래의 일곱 자리는 그 모델이 될 수 없어요
  const m = P.readStock(`UIP17PR-256 실버 ${APPLE1}\n1234567`);
  assert.deepEqual(brief(m), [['A', APPLE1, 'UIP17PR-256 실버'], ['S', '1234567', '']]);
});

test('시트의 합친 칸: 빈 모델 칸은 위 줄 모델이에요', () => {
  const r = P.readStock(`모델명\t색상\t일련번호\nUIP17PR-256\t실버\t${APPLE1}\n\t\t${APPLE2}\n\t블랙\t${APPLE3}`);
  assert.deepEqual(brief(r), [['A', APPLE1, 'UIP17PR-256 실버'], ['A', APPLE2, 'UIP17PR-256 실버'], ['A', APPLE3, 'UIP17PR-256 블랙']]);
  assert.deepEqual(r.rows.map((u) => u.doubt.join()), ['', 'above', 'above']);
  assert.deepEqual(brief(P.readStock(`UIP17PR-256\t실버\t${APPLE1}\n\t\t${APPLE2}`)), [['A', APPLE1, 'UIP17PR-256 실버'], ['A', APPLE2, 'UIP17PR-256 실버']]);
});

test('붙여 쓴 글: 한글 · 하이픈 · 그림 글자에 붙은 번호도 떼어 읽어요', () => {
  assert.deepEqual(brief(P.readStock(`UIP17PR-256 실버${APPLE1}`)), [['A', APPLE1, 'UIP17PR-256 실버']]);
  assert.deepEqual(brief(P.readStock('S26울트라 256 블랙1234567입니다')), [['S', '1234567', 'S26울트라 256 블랙']]);
  assert.deepEqual(brief(P.readStock(`UIP17PR-256-실버-${APPLE1}`)), [['A', APPLE1, 'UIP17PR-256-실버']]);
  assert.deepEqual(brief(P.readStock('SM-S948N-1234567')), [['S', '1234567', 'SM-S948N']]);
  assert.deepEqual(brief(P.readStock(`✅UIP17PR-256 실버 ${APPLE1}✅ ♥`)), [['A', APPLE1, 'UIP17PR-256 실버']]);
});

test('줄 앞의 차례 숫자 · 괄호 속 대수는 이름에 안 남아요(아이폰 17의 17은 남아요)', () => {
  assert.deepEqual(brief(P.readStock(`1 UIP17PR-256 실버 ${APPLE1}`)), [['A', APPLE1, 'UIP17PR-256 실버']]);
  assert.deepEqual(brief(P.readStock(`UIP17PR-256 실버 (2)\n${APPLE1}`)), [['A', APPLE1, 'UIP17PR-256 실버']]);
  assert.deepEqual(brief(P.readStock(`17 프로 256 실버 ${APPLE1}`)), [['A', APPLE1, '17 프로 256 실버']]);
  assert.deepEqual(brief(P.readStock(`17 256G 실버 ${APPLE1}`)), [['A', APPLE1, '17 256G 실버']]);
  assert.deepEqual(brief(P.readStock('갤럭시 S 26 울트라 256 블랙 1234567')), [['S', '1234567', '갤럭시 S 26 울트라 256 블랙']]);
});

test('1부터 차례로 번호를 매긴 목록: 어떤 모양이든 차례 숫자만 빠져요', () => {
  const name = (t) => P.readStock(t).rows.map((u) => u.name);
  assert.deepEqual(name(`1.17 프로 256 실버 ${APPLE1}\n2.17 프로 256 실버 ${APPLE2}`), ['17 프로 256 실버', '17 프로 256 실버']);
  assert.deepEqual(name(`1 아이폰 17 프로 256 실버 ${APPLE1}\n2 아이폰 16 128 블랙 ${APPLE2}`), ['아이폰 17 프로 256 실버', '아이폰 16 128 블랙']);
  assert.deepEqual(name(`[시험 직원] [오후 3:12] 1 아이폰 17 프로 256 실버\n${APPLE1}\n2 아이폰 16 128 블랙\n${APPLE2}`), ['아이폰 17 프로 256 실버', '아이폰 16 128 블랙']);
  // 차례가 아닌 숫자는 그대로(17 프로 다음 줄이 16 프로)
  assert.deepEqual(name(`17 프로 256 실버 ${APPLE1}\n16 프로 128 블랙 ${APPLE2}`), ['17 프로 256 실버', '16 프로 128 블랙']);
});

test('번호 칸을 못 읽은 줄은 조용히 빠지지 않고 알려요', () => {
  const r = P.readStock('S26+ 512\t블랙\t1234567\nS26+ 512\t블랙\t484610\nS26+ 512\t블랙\t12345678\n버즈3\t화이트\tAB12\n');
  assert.deepEqual(brief(r), [['S', '1234567', 'S26+ 512 블랙'], ['S', '0484610', 'S26+ 512 블랙']]);
  assert.deepEqual(r.bad.map((b) => [b.line, b.why]), [[3, 'length'], [4, 'length']]);
  assert.deepEqual(P.readStock('버즈3 화이트 12345678').bad.map((b) => b.why), ['length']);
  assert.deepEqual(P.readStock('퀀텀6 블루 GPTEST001').bad.map((b) => b.why), ['length']);
});

test('글에 적힌 모두 몇 대(said): 읽은 대수와 견줄 수 있게 돌려줘요', () => {
  const said = (t) => P.readStock(t).said;
  assert.equal(said(`UIP17PR-256 실버 ${APPLE1}\n이상 2대입니다`), 2);
  assert.equal(said(`오늘 입고 5대\nUIP17PR-256 실버 ${APPLE1}`), 5);
  assert.equal(said(`총 3대\n${APPLE1}`), 3);
  assert.equal(said(`굳폰 재고 4대 (아이폰 4)\n\n1. 17 Pro 실버 256GB\n\n${APPLE1}`), 4);
  assert.equal(said(`UIP17PR-256 실버 2대\n${APPLE1}\n${APPLE2}`), null); // 모델마다 적은 대수는 모두가 아니에요
  assert.equal(said(`UIP17PR-256 실버 ${APPLE1} 1대`), null);
});

test('few: 모델 줄에 적은 대수와 그 아래에서 읽은 번호의 수가 다르면 어느 모델인지 돌려줘요. said와 폰은 그대로예요', () => {
  const few = (t) => { const r = P.readStock(t); assert.equal(r.said, null, t); return r.few.map((x) => [x.text, x.said, x.got]); };
  const [S1, S2, S3] = ['1234567', '7654321', '1112233'], N = 'UIP17PR-256 실버';
  assert.deepEqual(few(`${N} 3대\n${APPLE1}\n${APPLE2}`), [[N, 3, 2]]);
  assert.deepEqual(few(`${N} (1대)\n${APPLE1}\n${APPLE2}`), [[N, 1, 2]]);
  assert.deepEqual(few(`${N} 3대\n\n${APPLE1}\n${APPLE2}\n\nSM-S942N_256G 블랙 2대\n${S1}\n${S2}\nSM-A175N_128G 블랙 2대\n${S3}`), [[N, 3, 2], ['SM-A175N_128G 블랙', 2, 1]]);
  for (const t of [
    `${N} 2대\n${APPLE1}\n${APPLE2}`, `${N}\n${APPLE1}\n${APPLE2}`, `${N} ${APPLE1} 1대\n${APPLE2}`, `${APPLE1}\n${APPLE2}\n${N} 3대`, `${APPLE1}\n${N} 1대\n${S1}\n${S2}\nSM-S942N_256G 블랙 2대`, // 맞거나, 안 적었거나, 번호 뒤에 적었어요
    `${N} 3대, UIP17-256 블랙 2대\n${APPLE1}\n${APPLE2}`, `17프로 3대, 16 2대\n${APPLE1}\n${APPLE2}`, `${N} 3대 중 2대 먼저\n${APPLE1}`, `17프로 256 실버 블랙 3대\n${APPLE1}\n${APPLE2}`, `${N} 각 1대\n${APPLE1}\n${APPLE2}`, // 무엇의 대수인지 몰라요
    `${N} 1대\nUIP17-256 블랙 1대\n${APPLE1}\n${APPLE2}`, `UIP17PR-256 3대\n실버 1대\n${APPLE1}\n블랙 1대\n${APPLE2}`, `${N} 2대\n블랙 1대\n${APPLE1}\n${APPLE2}\nR5TY6PASD0`, // 모델이나 색을 몰아 적었어요
    `${N} 3대\n${APPLE1}\n${APPLE2}\nGPTEST002`, `${N} 3대\n${APPLE1}\n${APPLE2}, GPTEST002`, `${N} 3대`, `${N} 3대\nUIP17-256 블랙\n${APPLE1}`, // 못 읽은 줄은 따로 말해요
    `${N} 2대\n${APPLE1}\n${APPLE2}\n${APPLE1}`, `${N} 3대 내일 입고 예정\n${APPLE1}`, `${N} 3대 품절\n${APPLE1}\n${APPLE2}`, `${N} 3대 반품\n${APPLE1}\n${APPLE2}`, `${N} 2대 불량 1\n${APPLE1}\n${APPLE2}\n${APPLE3}`,
    ...[`[이시험] [오후 3:12] ${APPLE2}`, `[이시험] [오후 3:12] ${APPLE2}\n${APPLE3}`].map((w) => `[김가상] [오후 3:11] ${N} 2대\n[김가상] [오후 3:11] ${APPLE1}\n${w}`), // 다른 사람이 보낸 번호예요
    `${N} 1대 추가요\n${APPLE1}\n${N}\n${APPLE2}`,
    ...['1대당 115만', '1대씩', '각각 1대', '매장마다 1대', '1대 더', '추가 1대', '3대 남음', '2~3대', '3대+1대', '1대 기준 115만', '3대 가능', '3대 주문했던 것'].map((w) => `${N} ${w}\n${APPLE1}\n${APPLE2}`), // 이 폰들의 수가 아닐 수 있어요
  ]) assert.deepEqual(few(t), [], t);
  assert.deepEqual(P.readStock(`총 5대\n${N} 3대\n${APPLE1}\n${APPLE2}`).few, []); // 모두 몇 대가 있으면 그것과 견줘요
  // 모델마다 맨 끝에 적은 금액은 번호가 아니라서 안 세요
  assert.deepEqual([few(`S26 256 블랙 2대\n${S1}\n${S2}\n1150000\nS26 256 화이트 1대\n${S3}\n1160000`), few(`S26 256 블랙 3대\n${S1}\n${S2}\n1150000\nS26 256 화이트 1대\n${S3}\n1160000`)], [[], [['S26 256 블랙', 3, 2]]]);
  const many = Array.from({ length: 600 }, (_, i) => `GPTFW${String(i).padStart(5, '0')}`);
  assert.deepEqual([many, many.slice(1)].map((us) => few(`${N} 600대\n${us.join('\n')}`)), [[], [[N, 600, 599]]]); // 한 번에 다 못 읽는 긴 글도요
});

test('few: 모델 줄과 다른 색 · 용량의 번호와, 나중에 더 보낸 번호는 그 모델의 대수로 안 세요', () => {
  const N = '17프로 256 실버', APPLE4 = 'GPTEST0003', opt = { suppliers: ['가상거래처', '시험도매'], places: ['본점', '시험점'] }, two = (last) => `${N} 2대\n${APPLE1}\n${APPLE2}\n${last}`;
  const few = (t) => P.readStock(t, opt).few.map((x) => [x.text, x.said, x.got]), chat = (at, t) => `[김가상] [오후 3:${at}] ${t}`;
  for (const t of [
    ...['블랙\n#', '블랙 #', '# 블랙', '512 실버 #', '512\n#', '512 블랙\n#', '다크체리\n#', '다크체리 #', '하나 더 있어요\n#', '한 대 더요\n#', '1대 추가\n#', '# 추가', '교환건 #', '재입고 #', '이것도요\n#', '# 이것도요', '시험점\n#'].map((w) => two(w.replace('#', APPLE3))),
    `UIP17PR-256 실버 2대\n${APPLE1}\n${APPLE2}\n512 실버 ${APPLE3}`, `${N} 1대\n${APPLE1}\n재입고 ${APPLE2}`, `가상거래처 ${N} 1대\n${APPLE1}\n시험도매\n${APPLE2}\n${APPLE3}`,
    `${chat(11, `${N} 2대`)}\n${APPLE1}\n${APPLE2}\n${chat(20, '하나 더 있어요')}\n${APPLE3}`, `${chat(11, `${N} 2대`)}\n${chat(11, APPLE1)}\n${chat(12, APPLE2)}\n${chat(20, `${APPLE3} 이것도요`)}`,
    `${N} 3대\n${APPLE1}\n${APPLE2}\n빠진 거 하나 더요\n${APPLE3}`, `${N} 3대\n${APPLE1}\n${APPLE2}\n블랙 ${APPLE3}`, // 모두 세면 맞는 글이에요
    `${N} 2대\n실버 ${APPLE1}\n256 실버 ${APPLE2}`, `17프로 256 3대\n실버 ${APPLE1}\n${APPLE2}\n블랙 ${APPLE3}`, `${N} 3대\n본점 ${APPLE1}\n시험점\n${APPLE2}\n${APPLE3}`,
  ]) assert.deepEqual(few(t), [], t);
  // 정말 모자라거나 남으면 말해요. 색을 모델 줄에 안 적었으면 아래의 색은 모두 그 모델의 것이에요
  const M = '17프로 256';
  for (const [t, want] of [
    [`${M} 3대\n실버 ${APPLE1}\n블랙 ${APPLE2}`, [M, 3, 2]], [`${M} 3대\n실버\n${APPLE1}\n블랙\n${APPLE2}`, [M, 3, 2]], [`UIP17PR-256 3대\n실버 ${APPLE1}\n블랙 ${APPLE2}`, ['UIP17PR-256', 3, 2]],
    [`${N} 3대\n실버 ${APPLE1}\n실버 ${APPLE2}`, [N, 3, 2]], [two(APPLE3), [N, 2, 3]], [`${N} 1대\n${APPLE1} 급함\n${APPLE2}`, [N, 1, 2]],
    [`${N} 3대\n${APPLE1}\n블랙\n${APPLE2}\n${APPLE3}\n${APPLE4}`, [N, 3, 1]], // 실버는 한 대뿐이에요
    [`${N} 4대\n${APPLE1}\n${APPLE2}\n하나 더 있어요\n${APPLE3}`, [N, 4, 3]], [`${N} 4대\n${APPLE1}\n시험점\n${APPLE2}\n${APPLE3}`, [N, 4, 3]],
    [`${chat(11, `${N} 3대`)}\n${chat(11, APPLE1)}\n${chat(12, APPLE2)}`, [N, 3, 2]],
  ]) assert.deepEqual(few(t), [want], t);
});

test('맞는 번호 옆에 자릿수가 다른 번호가 있으면 그것도 알려요', () => {
  const r = P.readStock(`UIP17PR-256 실버 ${APPLE1}, GPTEST002`);
  assert.deepEqual(brief(r), [['A', APPLE1, 'UIP17PR-256 실버']]);
  assert.deepEqual(r.bad.map((b) => [b.line, b.why]), [[1, 'length']]);
});

test('삼성 네모 코드의 끝 글자가 빈칸이라 잘린 것: 아이폰 번호로 잘못 읽지 않아요', () => {
  const c = NUM.cases.find((x) => x.format === 'DATA_MATRIX' && x.out && x.raw.endsWith(' '));
  const cut = c.raw.trim();
  assert.equal(cut.length, 10);
  const u = P.readStock(cut).rows[0];
  assert.deepEqual([u.brand, u.number, u.raw], ['samsung', c.out[1], c.raw]);
  assert.deepEqual([P.scan(cut).brand, P.scan(cut).number, P.scan(cut).raw], ['samsung', c.out[1], c.raw]);
  // 끝 글자가 기호인 것도 글 가운데서 읽어요
  for (const k of ['-', '.', '/', '$', '+', '%']) {
    const x = NUM.cases.find((y) => y.format === 'DATA_MATRIX' && y.out && y.raw.endsWith(k));
    assert.deepEqual(brief(P.readStock(`SM-S948N256 블랙 ${x.raw}`)), [['S', x.out[1], 'SM-S948N256 블랙']], x.raw);
  }
});

test('찍개로 메모장에 찍은 목록: 상품 바코드(12자리도) · 번호 · IMEI 줄', () => {
  const r = P.readStock(`194253000006\nSQW3RT5YU8P\n${IMEI}\n${EAN}\nAXE1234567%\n${IMEI}`);
  assert.deepEqual(r.rows.map((u) => [u.number, u.gtin]), [[APPLE1, '0194253000006'], ['1234567', EAN]]);
});

test('입고처 · 통신사 · 매장 이름표 줄은 그 아래 번호 모두에 붙어요', () => {
  const r = P.readStock(`입고처: 가상거래처\n통신사 : SKT\nUIP17PR-256 실버 ${APPLE1}\n${APPLE2}`);
  assert.deepEqual(r.rows.map((u) => [u.number, u.supplier, u.carrier]), [[APPLE1, '가상거래처', 'SKT'], [APPLE2, '가상거래처', 'SKT']]);
  // 맨 아래에 한 번 적은 것도
  assert.equal(P.readStock(`UIP17PR-256 실버 ${APPLE1}\n거래처: 가상거래처`).rows[0].supplier, '가상거래처');
});

test('시트: 칸 이름에 설명이 붙어 있어도, 쉼표가 찍힌 번호도 읽어요', () => {
  const r = P.readStock('순번\t단말기 모델\t단말 색상\t일련번호(7자리)\t매입가(원)\t비고란\n1\tS26 울트라 256\t블랙\t1,234,567\t1,250,000\t\n2\tS26 울트라 256\t블랙\t193407\t99\t급함');
  assert.deepEqual(r.rows.map((u) => [u.number, u.name, u.cost, u.note, u.doubt.join()]), [
    ['1234567', 'S26 울트라 256 블랙', 1250000, '', ''], ['0193407', 'S26 울트라 256 블랙', null, '급함', 'zero,ask']]); // 99원은 얼마인지 몰라요(S38)
});

test('시트: 폰클 [현황]이 재고가 아닌 줄(판매 · 출고 · 반품 · 분실)은 넣지 않고 알려요', () => {
  const r = P.readStock(`입고일\t현황\t일련번호\t종류\t모델명\t색상\n2026-12-01\t재고\t${APPLE1}\t아이폰\tUIP17PR-256\t실버\n2026-12-01\t판매\t${APPLE2}\t아이폰\tUIP17PR-256\t실버`);
  assert.deepEqual(brief(r), [['A', APPLE1, 'UIP17PR-256 실버']]);
  assert.deepEqual(r.bad.map((b) => [b.line, b.why]), [[3, 'out']]);
});

test('시트: 칸 안에 줄바꿈이 있어도 한 줄로 읽어요', () => {
  assert.deepEqual(brief(P.readStock(`"UIP17PR-256\n실버"\t${APPLE1}\n"SM-S948N256\n블랙"\t1234567`)), [['A', APPLE1, 'UIP17PR-256 실버'], ['S', '1234567', 'SM-S948N256 블랙']]);
});

test('붙여 쓴 날짜(261222)는 0이 빠진 번호로 보지 않아요', () => {
  assert.deepEqual(brief(P.readStock('SM-S948N256 블랙 261222')), []);
  assert.deepEqual(brief(P.readStock('모델명\t일련번호\nSM-S948N256\t261222')), [['S', '0261222', 'SM-S948N256']]);
});

/** 글이 네 배 길어지면 걸리는 시간도 네 배쯤이어야 해요(제곱으로 늘면 열여섯 배). 시험하는 컴퓨터가 바빠도 흔들리지 않게 CPU 시간으로, 가장 빠른 세 번 가운데 하나끼리 견줘요. */
const grows = (what, f, n, { most = 5000, big = 0 } = {}) => {
  const best = (k) => Math.min(...[0, 1, 2].map(() => { const t0 = process.cpuUsage(); f(k); const { user, system } = process.cpuUsage(t0); return (user + system) / 1000; }));
  f(50); // 처음 한 번은 느려요
  const one = best(n), four = best(4 * n);
  assert.ok(four < 60 || four < one * 8, `${what}: ${Math.round(one)}ms → ${Math.round(four)}ms`); // 60ms도 안 걸리면 견줄 것이 없어요
  assert.ok(four < most, `${what}: ${Math.round(four)}ms`);
  if (big) f(big);
};

test('아주 긴 글에도 멈추지 않아요', () => {
  grows('줄표', (n) => P.readStock(`${'-'.repeat(n)}x`), 12500, { big: 200000 });
  grows('쉼표 숫자', (n) => P.readStock('1,234'.repeat(n)), 5000);
  grows('붙은 글자', (n) => P.readStock(`${'A1'.repeat(n)} ${'가'.repeat(n)}`), 12500);
  grows('폰 이만 줄', (n) => P.readStock(Array.from({ length: n }, (_, i) => `UIP17PR-256 실버 ${1000000 + i}`).join('\n')), 5000);
  grows('번호 칸의 0', (n) => P.numbersIn('0'.repeat(n)), 12500, { big: 100000 });
  grows('번호 칸의 물음표', (n) => P.numbersIn(`${'?'.repeat(n)}x`), 5000, { big: 100000 });
});

test('영어로 적은 갤럭시 플립은 아이폰이 아니에요, 17P · 16E 같은 줄임말도 모델이에요', () => {
  assert.deepEqual(brief(P.readStock('Z Flip7 256 블루섀도우 1234567')), [['S', '1234567', 'Z Flip7 256 블루섀도우']]);
  assert.deepEqual(brief(P.readStock(`17P 256 실버 ${APPLE1}\n16E 128 화이트 ${APPLE2}`)), [['A', APPLE1, '17P 256 실버'], ['A', APPLE2, '16E 128 화이트']]);
});

test('색 뒤에 적은 말은 비고예요, 인사말은 버려요', () => {
  const one = (t) => { const u = P.readStock(t).rows[0]; return [u.name, u.note]; };
  assert.deepEqual(one(`UIP17PR-256 실버 ${APPLE1} 가개통`), ['UIP17PR-256 실버', '가개통']);
  assert.deepEqual(one(`UIP17PR-256 실버 ${APPLE1} 입고 부탁드립니다`), ['UIP17PR-256 실버', '']);
  // 색을 모르는 이름이면 뒷말도 이름이에요(처음 보는 색일 수 있어요)
  assert.deepEqual(one(`UIP17PR-256 새벽빛 ${APPLE1}`), ['UIP17PR-256 새벽빛', '']);
  // 모델 없이 색만 있으면 비고에 남겨요
  assert.deepEqual(one(`실버 ${APPLE1}`), ['', '실버']);
});

test('한 줄에 1) 2)로 이어 쓴 글', () => {
  assert.deepEqual(brief(P.readStock(`1)UIP17PR-256 실버 ${APPLE1} 2)UIP17-256 블랙 ${APPLE2}`)), [['A', APPLE1, 'UIP17PR-256 실버'], ['A', APPLE2, 'UIP17-256 블랙']]);
});

test('시트: 머리줄이 없으면 칸마다 봐요(거래처 · 매장 칸이 이름에 섞이지 않아요)', () => {
  const row = (t) => P.readStock(t).rows.map((u) => [u.number, u.name, u.note, u.carrier]);
  assert.deepEqual(row(`UIP17PR-256\t실버\t${APPLE1}\t${IMEI}\t1550000\t가상거래처\t정상`), [[APPLE1, 'UIP17PR-256 실버', '가상거래처', null]]);
  assert.deepEqual(row(`2026-12-22\t가상거래처\t아이폰\tUIP17PR-256\t${APPLE1}\t실버\t정상\t1550500\tLGU+\t가상매장\n2026-12-22\t가상거래처\t갤럭시\tSM-S948N_256G\t1234567\t블랙\t정상\t1250500\tLGU+\t가상매장`), [
    [APPLE1, '아이폰 UIP17PR-256 실버', '가상거래처 가상매장', 'LG U+'], ['1234567', '갤럭시 SM-S948N_256G 블랙', '가상거래처 가상매장', 'LG U+']]);
  assert.deepEqual(row(`3\tUIP17PR-256\t실버\t${APPLE1}`), [[APPLE1, 'UIP17PR-256 실버', '', null]]);
});

test('아는 입고처 · 매장 이름이 글에 있으면 그 칸으로 가요', () => {
  const opt = { suppliers: ['가상거래처', '시험 도매'], places: ['가상1호점', '가상 본점'] };
  const row = (t) => P.readStock(t, opt).rows.map((u) => [u.number, u.supplier, u.place, u.note]);
  assert.deepEqual(row(`가상거래처 UIP17PR-256 실버 ${APPLE1} 가상1호점`), [[APPLE1, '가상거래처', '가상1호점', '']]);
  assert.deepEqual(row(`시험 도매 UIP17PR-256 실버 ${APPLE1} 급함`), [[APPLE1, '시험 도매', '', '급함']]);
  assert.deepEqual(row(`UIP17PR-256\t실버\t${APPLE1}\t가상 본점`), [[APPLE1, '', '가상 본점', '']]);
  // 줄 하나에 이름만 적힌 것은 그 아래 번호들의 것
  assert.deepEqual(row(`가상거래처\nUIP17PR-256 실버 ${APPLE1}\n${APPLE2}`), [[APPLE1, '가상거래처', '', ''], [APPLE2, '가상거래처', '', '']]);
});

// ───────── 바코드 찍개 ─────────

test('scan: 찍개가 친 한 줄을 나눠요(IMEI는 빼요)', () => {
  assert.deepEqual(P.scan('SQW3RT5YU8P'), { kind: 'unit', brand: 'apple', number: APPLE1, raw: 'SQW3RT5YU8P', format: 'CODE_128', code: null });
  assert.deepEqual(P.scan('SMA175AA1234567Z'), { kind: 'unit', brand: 'samsung', number: '1234567', raw: 'SMA175AA1234567Z', format: 'CODE_128', code: 'SMA175AA' });
  assert.deepEqual(P.scan('AXE1234567%'), { kind: 'unit', brand: 'samsung', number: '1234567', raw: 'AXE1234567%', format: 'DATA_MATRIX', code: null });
  assert.deepEqual(P.scan(EAN), { kind: 'ean', gtin: EAN });
  assert.deepEqual(P.scan('194253000006'), { kind: 'ean', gtin: '0194253000006' });
  assert.deepEqual(P.scan(IMEI), { kind: 'skip', why: 'imei' });
  assert.deepEqual(P.scan(APPLE1), { kind: 'unit', brand: 'apple', number: APPLE1, raw: null, format: null, code: null });
  assert.deepEqual(P.scan('1234567'), { kind: 'unit', brand: 'samsung', number: '1234567', raw: null, format: null, code: null });
  assert.equal(P.scan('안녕'), null);
  assert.equal(P.scan(''), null);
});

test('scan: 끝 검사 글자가 빈칸인 갤럭시 바코드도 읽어요', () => {
  const c = NUM.cases.find((x) => x.out && x.raw.endsWith(' '));
  assert.ok(c, '정답 파일에 빈칸으로 끝나는 줄이 있어야 해요');
  const got = P.scan(c.raw);
  assert.deepEqual([got.brand, got.number, got.raw], [c.out[0], c.out[1], c.raw]);
});

test('scan: 한글 자판 상태에서 찍힌 바코드도 읽어요', () => {
  // SQW3RT5YU8P를 두벌식 한글 상태에서 친 글(대문자는 Shift라 ㅃ · ㅉ · ㄲ · ㅆ · ㅖ)
  assert.equal(P.unHangul('ㄴㅃㅉ3ㄲㅆ5ㅛㅕ8ㅖ'), 'SQW3RT5YU8P');
  assert.equal(P.scan('ㄴㅃㅉ3ㄲㅆ5ㅛㅕ8ㅖ').number, APPLE1);
  assert.equal(P.scan('ㄴㅂㅈ3ㄱㅅ5ㅛㅕ8ㅔ').number, APPLE1);
  // 모여 쓰인 글자도 눌린 차례 그대로: gksrmf → 한글
  assert.equal(P.unHangul('한글'), 'GKSRMF');
  assert.equal(P.unHangul('쇞뷁'), 'THOVQNPFR');
  assert.equal(P.unHangul('ABC123'), 'ABC123');
  assert.deepEqual(P.numbersIn('ㄴㅂㅈ3ㄱㅅ5ㅛㅕ8ㅔ'), [APPLE1]);
  assert.equal(P.scan('실버'), null);
});

test('pair: 상품 바코드를 먼저 찍으면 뒤 번호들에, 번호를 먼저 찍으면 앞 번호들에 붙어요', () => {
  const E2 = '8801643000004';
  const seq = (...xs) => P.pair(xs.map((x) => P.scan(x))).map((u) => [u.number, u.gtin]);
  assert.deepEqual(seq(EAN, 'SQW3RT5YU8P', E2, 'SMA175AA1234567Z'), [[APPLE1, EAN], ['1234567', E2]]);
  assert.deepEqual(seq('SQW3RT5YU8P', EAN, 'SMA175AA1234567Z', E2), [[APPLE1, EAN], ['1234567', E2]]);
  assert.deepEqual(seq(EAN, APPLE1, APPLE2, APPLE3), [[APPLE1, EAN], [APPLE2, EAN], [APPLE3, EAN]]);
  assert.deepEqual(seq(APPLE1, APPLE2, EAN), [[APPLE1, EAN], [APPLE2, EAN]]);
  assert.deepEqual(seq(APPLE1, EAN, APPLE2), [[APPLE1, EAN], [APPLE2, null]]);
  assert.deepEqual(seq(IMEI, EAN, IMEI, APPLE1, IMEI), [[APPLE1, EAN]]);
  assert.deepEqual(seq(APPLE1, APPLE1), [[APPLE1, null]]); // 두 번 찍어도 한 대
});

test('붙여 넣은 글에 상품 바코드 줄이 섞여 있으면 번호에 붙여요', () => {
  const r = P.readStock(`${EAN}\nSQW3RT5YU8P\n${IMEI}\n${IMEI}`);
  assert.deepEqual(r.rows.map((u) => [u.number, u.gtin, u.raw]), [[APPLE1, EAN, 'SQW3RT5YU8P']]);
});

// ───────── 번호 칸 ─────────

test('numbersIn: 번호 칸에 무엇을 붙여도 번호만 꺼내요', () => {
  assert.deepEqual(P.numbersIn(`UIP17PR-256 실버 ${APPLE1}\nSM-S948N256 블랙 1234567`), [APPLE1, '1234567']);
  assert.deepEqual(P.numbersIn('SMA175AA1234567Z'), ['1234567']);
  assert.deepEqual(P.numbersIn('1234567, 7654321\t1112899'), ['1234567', '7654321', '1112899']);
  assert.deepEqual(P.numbersIn('qw3 rt5 yu8p'), [APPLE1]); // 띄어 쓴 번호 하나
  assert.deepEqual(P.numbersIn(`일련번호\n${APPLE1}\n${APPLE1}`), [APPLE1]);
  // 알아보는 번호가 하나도 없으면 적힌 그대로(빈칸·하이픈만 빼고) 찾게 해요
  assert.deepEqual(P.numbersIn('r58-n12\nabc 99'), ['R58N12', 'ABC99']);
  assert.deepEqual(P.numbersIn(' \n'), []);
  assert.deepEqual(P.numbersIn('1234567\t급함\n로젠 123-4567-8901, ABC12\t85+15'), ['1234567', 'ABC12']); // 운송장을 지운 자리의 표시는 안 남아요
});

test('numbersIn: 앞의 0이 지워진 여섯 자리는 시트 한 줄로 붙였을 때만 채워요', () => {
  assert.deepEqual(P.numbersIn('193407'), ['193407']);
  assert.deepEqual(P.numbersIn('SM-S948N256\t블랙\t193407'), ['0193407']);
});

test('oneNumber: 번호가 꼭 하나일 때만', () => {
  assert.equal(P.oneNumber(`UIP17PR-256 실버 ${APPLE1}`), APPLE1);
  assert.equal(P.oneNumber('SMA175AA1234567Z'), '1234567');
  assert.equal(P.oneNumber(`${APPLE1}\n${APPLE2}`), null);
  assert.equal(P.oneNumber('안녕하세요'), null);
});

// ───────── 손님 정보 ─────────

const cust = (t) => P.splitCustomer(t);

test('splitCustomer: 이름표가 붙은 글', () => {
  const r = cust('고객명: 김가상\n연락처 : 010-1234-5678\n주민번호 900101-1234567\n주소: 서울시 가상구 시험로 12, 101동 202호\n은행: 가상은행\n계좌번호: 110-123-456789\n예금주: 김가상');
  assert.deepEqual(r.values, { name: '김가상', phone: '01012345678', rrn: '900101-1234567', addr: '서울시 가상구 시험로 12, 101동 202호', bank: '가상은행', account: '110-123-456789', holder: '김가상' });
  assert.deepEqual(r.rest, []);
});

// '김가'도 이름 규칙에 맞아서, 잘린 이름은 접수 · 서식지까지 그대로 가요
test('splitCustomer: 이름에 생년 · 전화 · 주민번호가 붙어 와도 이름 글자를 잃지 않아요', () => {
  const RRN = '900101-1234567';
  for (const label of ['성함: ', '고객명:', '이름 ']) {
    for (const [tail, more] of [['85년생', {}], ['님85년생', {}], ['35세', {}], ['850101', {}], [RRN, { rrn: RRN }], ['010-1234-5678', { phone: '01012345678' }]]) {
      assert.deepEqual(cust(`${label}김가상${tail}\n통신사: SKT`).values, { name: '김가상', ...more }, label + tail);
    }
  }
  assert.equal(cust('은행: 국민은행\n계좌번호: 110-123-456789\n예금주: 김가상850101').values.holder, '김가상');
  assert.equal(cust('대리인: 이부모85년생\n대리인 연락처: 010-2222-3333').values.agent, '이부모');
});

test('splitCustomer: 어디까지가 이름인지 모르면 잘라 넣지 않고, 그 줄을 못 넣은 글로 말해요', () => {
  for (const line of ['성함: 김가상2', '상호: 주식회사 가상24', '법인명: (주)가상테크24', '상호: 고가상24시', '상호: 가상24시편의점', '예금주: 김가상1', '성함: 응우옌티가상1']) {
    const r = cust(`${line}\n연락처: 010-1234-5678`);
    assert.deepEqual([r.values, r.rest], [{ phone: '01012345678' }, [line]], line);
  }
  assert.deepEqual(cust('상호: 가상20년전통').rest, ['상호: 가상20년전통']); // 생년이 아니에요
  // 전화가 이어지면 붙어 있어도 이름은 거기까지예요
  for (const gap of [' ', '']) for (const name of ['주식회사 가상', '응우옌티가상', '가상통신']) assert.deepEqual(cust(`상호: ${name}${gap}010-1234-5678`).values, { name, phone: '01012345678' }, name + gap);
});

test('splitCustomer: 한 줄에 이어 쓴 이름표', () => {
  const r = cust('이름 김가상 전화번호 01012345678 주민등록번호 9001011234567 배송지 경기도 가상시 시험동 12-3');
  assert.deepEqual(r.values, { name: '김가상', phone: '01012345678', rrn: '900101-1234567', addr: '경기도 가상시 시험동 12-3' });
});

test('splitCustomer: 이름표 없이 보낸 카톡 글', () => {
  const r = cust('[시험 손님] [오후 3:12] 김가상\n900101-1234567\n010 1234 5678\n서울 가상구 시험로 12 101동 202호\n국민은행 123456-78-901234 김가상\n잘 부탁드려요~');
  assert.deepEqual(r.values, { name: '김가상', phone: '01012345678', rrn: '900101-1234567', addr: '서울 가상구 시험로 12 101동 202호', bank: '국민은행', account: '123456-78-901234', holder: '김가상' });
  assert.deepEqual(r.rest, ['잘 부탁드려요~']);
  const one = cust('김가상 900101-1234567 010-1234-5678');
  assert.deepEqual(one.values, { name: '김가상', rrn: '900101-1234567', phone: '01012345678' });
});

test('splitCustomer: 미성년자의 대리인 칸', () => {
  const r = cust('고객명: 김가상\n주민번호: 150101-3234567\n법정대리인: 김시험\n관계: 부\n대리인 연락처: 010-2222-3333\n대리인 주민번호: 800101-1234567');
  assert.deepEqual(r.values, { name: '김가상', rrn: '150101-3234567', agent: '김시험', agent_rel: '부', agent_phone: '01022223333', agent_rrn: '800101-1234567' });
  // 이름표 없는 두 번째 번호는 누구 것인지 몰라서 넣지 않고 남겨요
  const two = cust('김가상 010-1234-5678\n010-2222-3333');
  assert.deepEqual([two.values.phone, two.rest], ['01012345678', ['010-2222-3333']]);
});

test('splitCustomer: 시트에서 머리줄과 한 줄을 붙인 것, 값만 한 줄 붙인 것', () => {
  const r = cust('고객명\t전화번호\t주민번호\t주소\n김가상\t010-1234-5678\t900101-1234567\t서울시 가상구 시험로 12');
  assert.deepEqual(r.values, { name: '김가상', phone: '01012345678', rrn: '900101-1234567', addr: '서울시 가상구 시험로 12' });
  assert.deepEqual(cust('김가상\t010-1234-5678\t900101-1234567\t서울시 가상구 시험로 12').values, r.values);
});

test('splitCustomer: 일련번호와 유심도 꺼내요, 카톡 은행 이름은 줄임말도', () => {
  const r = cust(`김가상\n일련번호 ${APPLE1}\n유심번호 8982 0500 0000 0000 001\n카뱅 3333-01-1234567`);
  assert.deepEqual(r.values, { name: '김가상', serial: APPLE1, usim: '8982050000000000001', bank: '카카오뱅크', account: '3333-01-1234567' });
});

test('splitCustomer: 사람 이름이 아닌 말은 이름으로 넣지 않아요', () => {
  assert.deepEqual(cust('안녕하세요\n개통 문의\n실버').values, {});
  assert.deepEqual(cust('서울 가상구 시험로 12').values, { addr: '서울 가상구 시험로 12' });
  assert.deepEqual(cust('').values, {});
  assert.deepEqual(cust(null).rest, []);
});

// ───────── 실제로 오가는 모양들 ─────────
// 예마다 한 줄: [붙여 넣은 글, 읽은 것]. 읽은 것은 `번호[이름] 통신사 불량 거래처= 매장= 비고= 바코드= 원가= ?표시`, 못 읽은 줄은 `!줄:까닭`이에요.

const [A1, A2, A3, A4, A5] = [APPLE1, APPLE2, APPLE3, 'GPTEST0003', 'GPTEST0004'];
const [S1, S2, S3, S4, S5] = ['1234567', '7654321', '1112899', '2468013', '1357902'];
const say = (r) => [
  ...r.rows.map((u) => `${u.number}[${u.name}]${[u.carrier, u.defect && '불량', u.supplier && `거래처=${u.supplier}`, u.place && `매장=${u.place}`, u.note && `비고=${u.note}`, u.gtin && `바코드=${u.gtin}`, u.cost && `원가=${u.cost}`, u.doubt.length && `?${u.doubt.join(',')}`].filter(Boolean).map((s) => ` ${s}`).join('')}`),
  ...r.bad.map((b) => `!${b.line}:${b.why}`)].join(' | ') || '없음';
const EXAMPLES = []; // 맨 끝에서 아는 모델명을 준 채로 한 번 더 읽어 봐요
const each = (title, list, opt) => test(title, () => { for (const [text, want, more] of list) { EXAMPLES.push([text, want, more || opt]); assert.equal(say(P.readStock(text, more || opt)), want, JSON.stringify(text)); } });
const N = 'S26 울트라 256 블랙', W = 'S26 울트라 256 화이트', P1 = 'UIP17PR-256 실버', B1 = 'UIP17-256 블랙';
const K = '17프로 256 실버';
const chat = (who, at, s) => `[${who}] [${at}] ${s}`;
const LINK = 'https:' + '//example.com'; // PC 화면 파일에는 주소를 못 적어서 이어 써요

each('C1 붙여 쓴 영어 모델은 아이폰 번호가 아니에요', [
  [`17PRO256GB 실버 ${A1}`, `${A1}[17PRO256GB 실버]`],
  [`17256 실버 ${A1}`, `${A1}[17256 실버]`], // 17 256을 붙여 쓴 것
  [`17256 ${S1}`, `${S1}[17256]`], // 0이 둘 빠진 번호가 아니에요
  [`17pro256gb 실버\n${A1}\n${A2}`, `${A1}[17pro256gb 실버] | ${A2}[17pro256gb 실버]`],
  [`s26ultra256 블랙 ${S1}`, `${S1}[s26ultra256 블랙]`],
  [`zfold7256g 블랙 ${S1}`, `${S1}[zfold7256g 블랙]`],
  [`SMS948NZKEKOO ${S1}`, `${S1}[SMS948NZKEKOO]`],
  [`SMS948NK256 블랙 ${S1}`, `${S1}[SMS948NK256 블랙]`],
  [`17promax256 실버 ${A1}`, `${A1}[17promax256 실버]`],
  [`${K} ${A1}\n17promax 256 실버\n${A2}`, `${A1}[${K}] | ${A2}[17promax 256 실버]`],
  [`S26 256 블랙 ${S1}\ns26ultra 256 블랙\n${S2}`, `${S1}[S26 256 블랙] | ${S2}[s26ultra 256 블랙]`],
]);

test('C1 붙여 쓴 모델 × 용량 × 색: 폰이 늘거나 모델 글이 사라지지 않아요', () => {
  const models = ['17', '17pro', '17promax', '17plus', '17air', '17pm', '17e', '16plus', 'ip17', 'ip17pro', 'iphone17pro', 's26', 's26u', 's26ultra', 's26plus', 's25fe', 's25edge', 'zfold7', 'zflip7', 'fold7', 'flip7fe', 'a17', 'a175n', 's948n', 'sms948n', 'sma175n', 'smf966n', 'sms948nk', 'uip17', 'uip17pr', 'aip17pr'];
  for (const m of models) for (const c of ['', '128', '256g', '512gb', '1t', '1tb']) for (const k of ['', 'bk', 'wht', 'sv', 'blue', 'gold']) {
    const w = `${m}${c}${k}`;
    if (/^\d+$/.test(w)) continue;
    const no = /^(?:\d|[ua]?ip)/.test(w) ? A1 : S1; // 아이폰이면 열 글자, 갤럭시면 일곱 자리
    const r = P.readStock(`${w} ${no}`);
    assert.deepEqual([r.rows.length, r.rows[0] && r.rows[0].number], [1, no], w);
    assert.ok(r.rows[0].name.includes(w), `${w} → ${r.rows[0].name}`);
  }
});

each('C2 ㅋㅋ · ㅎㅎ이 붙은 말은 번호가 아니고, 번호에 붙은 ㅋㅎㅇ은 떼어 읽어요', [
  ['3시쯤요ㅎㅎ', '없음'],
  ['내일3시요ㅋㅋㅋ', '없음'],
  ['17프로ㅋㅋㅋㅋ', '없음'],
  [`${N}\n${S1}ㅋ\n${S2}ㅎㅎ`, `${S1}[${N}] | ${S2}[${N}]`],
  [`${N}\nㅇ${S1}\nㅇ${S2}`, `${S1}[${N}] | ${S2}[${N}]`],
  [`${K} ${A1}ㅎㅎ`, `${A1}[${K}]`],
]);

each('C3 주민번호 · 계좌 · 링크 · 파일 이름 속 숫자는 번호도 비고도 아니에요', [
  ['주민번호:900101-1234567', '없음'],
  [`개통자 김가상 주민:900101-1234567 연락처:010-1234-5678\n${P1} ${A1}`, `${A1}[${P1}]`],
  ['김가상 900101 1234567', '없음'],
  [`김가상 900101-1234567 010-1234-5678 ${P1} ${A1}`, `${A1}[${P1}]`],
  [`${P1} ${A1} 김가상 9001011234567`, `${A1}[${P1}]`],
  ['카뱅3333-01-1234567 김가상', '없음'],
  ['국민 123456-01-234567 김가상', '없음'],
  [`${LINK}/board/view?no=1234567 여기 봐주세요`, '없음'],
  [`${LINK}/o/gAb12Cd3Ef`, '없음'],
  [chat('시험 직원', '오후 3:12', '파일: 입고_1234567.xlsx'), '없음'],
]);

each('C3 주민번호 · 전화 곁의 색 · 반품 · 동네 말은 손님 이름이 아니라서 안 사라져요', [
  [`${P1} ${A1} 김가상 900101-1234567`, `${A1}[${P1}]`],
  ...['900101-1234567', '010-1234-5678'].flatMap((v) => [
    [`UIP17PR-256 은색 ${v} ${A1}`, `${A1}[UIP17PR-256 은색]`], [`UIP17PR-256 ${A1} 노랑 ${v}`, `${A1}[UIP17PR-256 노랑]`],
    [`${P1} ${A1} 반품 ${v}`, `${A1}[${P1}] ?ask`], [`${P1} ${A1} 교환 ${v}`, `${A1}[${P1}] ?ask`],
    [`${P1} ${A1} 부천 ${v}`, `${A1}[${P1}] 비고=부천`], [`${P1} ${A1} 신림동 ${v}`, `${A1}[${P1}] 비고=신림동`], [`${P1} ${A1} 선주문 ${v}`, `${A1}[${P1}] 비고=선주문`],
  ]),
]);

each('C4 다른 것의 번호 · 아이디 · 비번은 폰이 아니에요', [
  [`주문번호 1234567\n${P1} ${A1}`, `${A1}[${P1}]`],
  [`유심번호 1234567\n${P1} ${A1}`, `${A1}[${P1}]`],
  [`${P1} QW3PW5YU8P\n${P1} PW1RT5YU8P`, `QW3PW5YU8P[${P1}] | PW1RT5YU8P[${P1}]`], // 번호 속의 PW · ID는 비번 · 아이디가 아니에요
  [`${P1} ${A1} PW 5YU8`, `${A1}[${P1}]`],
  ['접수번호 KT12345678', '없음'],
  [`${N} IMEI 뒷자리 3237518`, '!1:none'],
  ['전산 아이디 goodphone1 이에요', '없음'],
  ['와이파이 비번 shop123456 이에요', '없음'],
  ['쿠폰 WELCOME100', '없음'],
  ['MagSafe15W 충전기도 같이 보냈어요', '없음'],
  // 무엇의 번호인지 모르면 빼지 않고 물어요. 폰의 번호를 가리키는 말이면 그대로예요
  [`${N}\n박스번호 ${S1}`, `${S1}[${N}] ?ask`],
  [`${N}\n제조번호 ${S1}\n기기번호 ${S2}`, `${S1}[${N}] | ${S2}[${N}]`],
]);

each('C5 쉼표 없는 금액: 값 이름 뒤의 숫자는 금액, 00으로 끝나면 물어요', [
  [`${N}\n일련번호 ${S1}\n출고가 1698400`, `${S1}[${N}]`],
  [`모델명 : UIP17PR-256\n색상 : 실버\n일련번호 : ${A1}\n입고가 : 1550500`, `${A1}[${P1}]`],
  ['S26 울트라 256 1698400\nS26 울트라 512 1841400', '1698400[S26 울트라 256] ?money | 1841400[S26 울트라 512] ?money'],
  [`17 프로 256 실버 1550500\n${A1}`, `${A1}[17 프로 256 실버]`],
]);

each('C6 번호에 붙여 쓴 통신사 · 색', [
  [`${N}\n${S1}SKT\n${S2}LGU`, `${S1}[${N}] SKT | ${S2}[${N}] LG U+`],
  [`${N} SKT${S1}`, `${S1}[${N}] SKT`],
  [`S26 울트라 256\nBLK${S1}\nWHT${S2}`, `${S1}[S26 울트라 256 BLK] | ${S2}[S26 울트라 256 WHT]`],
  ['SKT20261222 개통건', '없음'],
]);

each('C7 기호에 붙은 번호도 빠뜨리지 않아요', [
  [`${N}\n1.${S1}\n2.${S2}\n${W}\n1.${S3}\n2.${S4}`, `${S1}[${N}] | ${S2}[${N}] | ${S3}[${W}] | ${S4}[${W}]`],
  [`${N}\n1.${S1}`, `${S1}[${N}]`],
  [`${N}\n1-${S1}\n2-${S2}`, `${S1}[${N}] | ${S2}[${N}]`],
  [`${N}\n1\uFE0F\u20E3${S1}\n2\uFE0F\u20E3${S2}`, `${S1}[${N}] | ${S2}[${N}]`],
  [`${N}\n\u2460${S1}\n\u2461${S2}`, `${S1}[${N}] | ${S2}[${N}]`],
  [`${K}\nSN:${A1}\nSN:${A2}`, `${A1}[${K}] | ${A2}[${K}]`],
  [`${K} No.${A1}\n${A2}`, `${A1}[${K}] | ${A2}[${K}] ?above`],
  [`${N}\nSKT:${S1}\nKT:${S2}`, `${S1}[${N}] SKT | ${S2}[${N}] KT`],
  [`S26 울트라 블랙\n256:${S1}\n512:${S2}`, `${S1}[S26 울트라 블랙 256] | ${S2}[S26 울트라 블랙 512]`],
  [`${N} ${S1}+${S2}`, `${S1}[${N}] | ${S2}[${N}]`],
  [`${N} ${S1}.${S2}`, `${S1}[${N}] | ${S2}[${N}]`],
  [`${N} ${S1}\u318D${S2}\u318D${S3}`, `${S1}[${N}] | ${S2}[${N}] | ${S3}[${N}]`],
  [`UIP17PR-256\u3163${A1}`, `${A1}[UIP17PR-256]`],
  [`S26 울트라 256\n${S1}블랙${S2}화이트`, `${S1}[S26 울트라 256 블랙] | ${S2}[S26 울트라 256 화이트]`],
  [`기종:17프로256/컬러:실버/SN:${A1}`, `${A1}[17프로256 실버]`],
  // 띄어 쓰거나 이어 적은 번호는 지어내지 않고 물어요
  [`${N} 123-4567`, '!1:length'],
  [`${K} QW3RT 5YU8P`, '!1:length'],
  ['A17 128 블랙 1234567~1234569 3대', '!1:length'],
]);

test('C7 심은 번호는 어떤 기호 옆에 있어도 읽히거나 못 읽은 줄에 있어요', () => {
  const seps = [' ', ', ', ',', ' / ', '/', ' | ', '|', ';', ' · ', '·', '\u318D', '\u30FB', '\u2502', '+', ' + ', '&', '~', ' - ', '=', ':', ' : ', '->', ' → ', '\n', '\t', '\n\n', '.', '_', '-', '  ', '(', ')', '[', ']', '#', '*', '!', '?', '"', "'", '`', '▶', '★', '\uD83D\uDCF1', '블랙', '번', 'ㅋㅋ', 'ㅇㅇ'];
  for (const head of ['', `${N} `, `${N}\n`, `${P1}\n`, 'A17 128 ', '오늘 입고 ', '1. ']) for (const sep of seps) for (const [x, y] of [[S1, S2], [A1, A2], [A1, S1]]) {
    const text = `${head}${x}${sep}${y}`;
    const r = P.readStock(text);
    for (const n of [x, y]) assert.ok(r.rows.some((u) => u.number === n) || r.bad.some((b) => b.text.includes(n)), `${JSON.stringify(text)} → ${say(r)}`);
    for (const u of r.rows) assert.ok(u.number === x || u.number === y, `${JSON.stringify(text)} → ${say(r)}`);
  }
});

each('C8 아이폰 · 갤럭시가 섞인 줄, 00으로 끝나는 번호', [
  [`오늘 입고 ${A1}, ${A2}, ${S1}, ${S2}`, `${A1}[] | ${A2}[] | ${S1}[] | ${S2}[]`],
  [`${A1}, ${S1}`, `${A1}[] | ${S1}[]`],
  [`${N} 3대 ${S1}, 7654300, ${S3}`, `${S1}[${N}] | 7654300[${N}] ?money | ${S3}[${N}]`],
  [`${N} ${S1} 1250000`, `${S1}[${N}]`],
]);

each('C9 자릿수가 틀린 번호는 곁에 다른 말이 있어도 알려요', [
  [`${K}\n${A1}\nGPTEST001 박스훼손`, `${A1}[${K}] | !3:length`],
  ['S26 울트라 256\n블랙1234567\n화이트12345678', '1234567[S26 울트라 256 블랙] | !3:length'],
  [`${N}\n${S1} SKT\n193407 KT`, `${S1}[${N}] SKT | 0193407[${N}] KT ?zero`],
  [`${N} 193407 284511`, `0193407[${N}] ?zero | 0284511[${N}] ?zero`],
  [`${N}\n${S1}\n765432l`, `${S1}[${N}] | !3:length`],
  [`${N}\n${S1}\n7654`, `${S1}[${N}] | !3:length`],
]);

each('C10 한 줄에 여러 대: 통신사 · 불량 · 비고는 자기 번호에만', [
  [`${N} ${S1} SKT / 화이트 ${S2} KT`, `${S1}[${N}] SKT | ${S2}[${W}] KT`],
  [`${N} ${S1} 불량 / 화이트 ${S2}`, `${S1}[${N}] 불량 | ${S2}[${W}]`],
  [`${K} ${A1} / KT 17프로 256 블랙 ${A2}`, `${A1}[${K}] | ${A2}[17프로 256 블랙] KT`],
  [`SKT ${K} ${A1} / KT 17프로 256 블랙 ${A2}`, `${A1}[${K}] SKT | ${A2}[17프로 256 블랙] KT`],
  [`${N} SKT ${S1} KT ${S2}`, `${S1}[${N}] SKT | ${S2}[${N}] KT`],
  [`${N} ${S1}(불량) ${S2} ${S3}`, `${S1}[${N}] 불량 | ${S2}[${N}] | ${S3}[${N}]`],
  [`${N} ${S1}(박스훼손) ${S2}`, `${S1}[${N}] 비고=박스훼손 | ${S2}[${N}]`],
  [`${N} ${S1} SKT, ${S2} KT`, `${S1}[${N}] SKT | ${S2}[${N}] KT`],
]);

each('C11 한 줄에 여러 대: 색도 자기 번호에만', [
  [`블랙 S26울트라 256 ${S1}, 화이트 S26울트라 256 ${S2}`, `${S1}[블랙 S26울트라 256] | ${S2}[화이트 S26울트라 256]`],
  [`실버 17프로 256 ${A1} / 블랙 17프로 256 ${A2}`, `${A1}[실버 17프로 256] | ${A2}[블랙 17프로 256]`],
  [`${N} ${S1} 박스훼손 / 화이트 ${S2}`, `${S1}[${N}] 비고=박스훼손 | ${S2}[${W}]`],
  [`17프로 256 ${A1} 실버, ${A2} 블랙, ${A3}`, `${A1}[17프로 256 실버] | ${A2}[17프로 256 블랙] | ${A3}[17프로 256]`],
]);

each('C12 이름표가 번호 아래에 있으면 그 위 번호의 것', [
  [`${P1} ${A1}\nSKT\n${B1} ${A2}\nKT`, `${A1}[${P1}] SKT | ${A2}[${B1}] KT`],
  [`모델명 : UIP17PR-256\n색상 : 실버\n일련번호 : ${A1}\n거래처 : 가상거래처\n통신사 : SKT\n\n모델명 : UIP17-256\n색상 : 블랙\n일련번호 : ${A2}\n거래처 : 시험 도매\n통신사 : KT`,
    `${A1}[${P1}] SKT 거래처=가상거래처 | ${A2}[${B1}] KT 거래처=시험 도매`],
  [`오늘 입고 SKT 1대 KT 1대\n${P1} ${A1}\n${B1} ${A2}`, `${A1}[${P1}] | ${A2}[${B1}]`],
], { suppliers: ['가상거래처', '시험 도매'] });

each('C13 취소 · 정정 · 교품 · 판매 · 문의: 저절로 빼지 않고 물어요', [
  // 물어볼 까닭이 둘이어도 표시는 한 번이에요
  [`${A1} 이거 불량인데 교환되나요?`, `${A1}[] 불량 비고=이거 불량인데 ?ask`], [`${K} ${A1} 반품되나요?`, `${A1}[${K}] ?ask`],
  [`1. ${P1} ${A1}\n2. ${P1} ${A2}\n3. ${B1} ${A3}\n위에 2번은 취소`, `${A1}[${P1}] | ${A2}[${P1}] ?ask | ${A3}[${B1}] | !4:none`],
  [`${P1}\n${A1}\n${A2}\n${A2} 취소`, `${A1}[${P1}] | ${A2}[${P1}] ?ask`],
  [`${N}\n${S1} 아니고 ${S2}입니다`, `${S1}[${N}] ?ask | ${S2}[${N}] ?ask`],
  [`${P1}\n${A1} \u2192 ${A2} 정정합니다`, `${A1}[${P1}] ?ask | ${A2}[${P1}] ?ask`],
  [`${N} 교품\n불량 ${S1} \u2192 새거 ${S2}`, `${S1}[${N}] 불량 ?ask | ${S2}[${N}] ?ask`],
  // 번호와 번호 사이의 화살표는 바꿨다는 말이라, 정정이라는 말이 없어도 둘 다 물어요. 모델이나 매장에 붙은 화살표는 아니에요
  ...[['\u2192', ' 로 변경', ' 비고=로 변경'], ['->', ''], ['=>', ''], ['\u2192', ''], ['\u27a1', ' 변경', ' 비고=변경']].flatMap(([w, end, note = '']) => [`${A1} ${w} ${A2}`, `${A1}${w}${A2}`].map((t) => [`${P1}\n${t}${end}`, `${A1}[${P1}] ?ask | ${A2}[${P1}]${note} ?ask`])),
  [`${P1} ${A1} \u2192 ${A2}`, `${A1}[${P1}] ?ask | ${A2}[${P1}] ?ask`], [`${N}\n${S1} \u2192 ${S2}`, `${S1}[${N}] ?ask | ${S2}[${N}] ?ask`],
  ...[[`${A1} \u3161> ${A2}`], [`${A1} > ${A2}`], [`${A1}>>${A2}`], [`${A1} \u279c ${A2}`], [`${A1} \u2794 ${A2}`], [`${A1} 대신 ${A2}`, ' 비고=대신'], [`${A1}에서 ${A2}로 변경`, ' 비고=에서', ' 비고=로 변경'], [`${A1}를 ${A2}로 바꿨어요`, ' 비고=를', ' 비고=로 바꿨어요']]
    .map(([t, a = '', b = '']) => [`${P1}\n${t}`, `${A1}[${P1}]${a} ?ask | ${A2}[${P1}]${b} ?ask`]),
  [`${P1}\n${A1} 불량 \u2192 새거 ${A2}`, `${A1}[${P1}] 불량 ?ask | ${A2}[${P1}] ?ask`], [`${P1}\n${A1} 실버 -> ${A2} 실버`, `${A1}[${P1}] ?ask | ${A2}[${P1}] ?ask`],
  [`${P1} \u2192 ${A1}, ${B1} \u2192 ${A2}`, `${A1}[${P1}] | ${A2}[${B1}]`], [`${P1} \u2192 ${A1} ${B1} \u2192 ${A2}`, `${A1}[${P1}] | ${A2}[${B1}]`],
  ...[[`${P1} \u2192 ${A1}`, `${A1}[${P1}]`], [`${P1}\n${A1}, ${A2}`, `${A1}[${P1}] | ${A2}[${P1}]`], [`${P1}\n기기변경 ${A1}`, `${A1}[${P1}] 비고=기기변경`], [`${P1} ${A1} \u2192 ${B1} ${A2}`, `${A1}[${P1}] | ${A2}[${B1}]`]],
  [`회수 ${A1}\n출고 ${A2}\n${K}`, `${A1}[${K}] ?ask | ${A2}[${K}] ?ask`],
  [`${P1} ${A1}\n정정 UIP17PR-256 블랙 ${A1}`, `${A1}[${P1}] ?ask`],
  [`${P1} ${A1}\n${A1} 불량`, `${A1}[${P1}] 불량`],
  ['SM-S948N256 블랙 1234567 판매\n1112899 반품했습니다', '1234567[SM-S948N256 블랙] ?ask | 1112899[SM-S948N256 블랙] ?above,ask'],
  [chat('개통실 김시험', '오후 2:05', `${P1} ${A2} 이거 재고 있나요?`), `${A2}[${P1}] 비고=이거 있나요 ?ask`],
  [[chat('시험점', '오후 3:01', `${K} ${A1}`), chat('시험점', '오후 3:02', `${K} ${A2}`), chat('시험점', '오후 3:05', '마지막 거는 블루예요'), chat('시험점', '오후 3:06', '위에 1번째는 불량이라 취소요')].join('\n'),
    `${A1}[${K}] ?ask | ${A2}[${K}] ?ask | !3:none | !4:none`],
  [`${P1} ${A1}\nUIP17PR-256 블랙 ${A1}`, `${A1}[${P1}] ?ask`],
  // 번호 아래에 말로 적은 반품 · 판매는 위 번호의 것이에요
  ...['반품입니다', '\u2191 이거 교환건이에요', '회수 부탁드려요', '판매했어요', '개통했습니다', '분실폰이에요', '반품 2대'].map((w) => [`${P1} ${A1}\n${N} ${S1}\n${w}`, `${A1}[${P1}] ?ask | ${S1}[${N}] ?ask`]),
  [`${P1} ${A1}\n이거 반품이에요\n${N} ${S1}`, `${A1}[${P1}] ?ask | ${S1}[${N}] ?ask`],
  // 도매상이 물건을 보냈다는 말과 인사는 물을 일이 아니에요
  ...['오늘 출고 내역입니다', '출고했습니다', '출고 완료', '많은 판매 부탁드립니다^^', '판매 대박나세요'].flatMap((w) => [`${w}\n${P1} ${A1}`, `${P1} ${A1}\n${w}`].map((t) => [t, `${A1}[${P1}]`])),
]);

each('C13 교환 · 반품 조건을 적은 안내 줄은 이 폰들에 생긴 일이 아니라서 안 물어요', [
  ...['초도불량 시 교환 가능합니다', '초도불량시 교환해드립니다', '불량 교환은 3일 이내', '불량은 7일 이내 교환 가능', '교환 반품 불가', '교환/반품 불가합니다', '개통 후 반품 불가합니다', '반품 안됩니다', '반품 안 받아요', '반품은 당일만 가능합니다',
    '판매 후 환불 불가', '취소 불가', '주문 취소 안됩니다', '분실 시 책임지지 않습니다', '파손 분실 책임 안 집니다', '수정사항 있으면 말씀주세요', '잘못된 거 있으면 말씀해주세요', '회수 요청 시 협조 부탁드립니다', '판매되면 알려주세요',
    '개통되면 말씀해주세요', '교환은 매장으로 문의해주세요', '반품 문의는 전화주세요', '반품시 박스 동봉해주세요', '개통완료 후 정산', '판매 정책 변경됩니다', '교환/환불 규정', '반품 주소: 경기도 가상시',
    '불량 시 교환', '불량 시 반품 처리해드립니다', '불량 시 교환 드립니다', '7일 이내 반품해주셔야 합니다', '개통 후 취소해주시면 안됩니다', '불량시 교환 처리 가능합니다', '취소 시 위약금 발생합니다', '불량은 교환해드리고 분실은 책임지지 않습니다',
    '교환은 7일 이내 접수해주세요', '잘못 보낸 거 있으면 말씀해주세요', '입금 확인 후 출고, 출고 후 교환 불가',
    // 다른 말의 앞부분일 뿐인 판매 · 교환 · 분실, 돈 · 날짜를 뺀다는 말
    '판매자 가상유통', '판매사원 김가상', '판매장려금 안내', '교환권 증정', '분실보험 가입 필수', '회수용 박스 넣어뒀어요', '부가세 제외', '유심비 제외입니다', '공휴일 제외 당일배송']
    .flatMap((w) => [`${P1} ${A1}\n${N} ${S1}\n${w}`, `${w}\n${P1} ${A1}\n${N} ${S1}`].map((t) => [t, `${A1}[${P1}] | ${S1}[${N}]`])),
  // 이 폰들의 이야기면 물어요
  ...['반품 접수했어요', '교환해드렸습니다', '교품 요청드려요', '반품 처리 부탁드립니다', '판매분입니다', '판매된 폰', '교환용 폰입니다', '회수폰'].map((w) => [`${P1} ${A1}\n${w}`, `${A1}[${P1}] ?ask`]),
  ...['개통 안돼서 반품합니다', '개통 불가로 반품', '이거 반품 가능한가요?', '실버는 제외', '위에거 제외해주세요'].map((w) => [`${P1} ${A1}\n${w}`, `${A1}[${P1}] ?ask | !2:none`]),
]);

test('C13 안내에 쓰는 말(불가 · 정책 · 이내 · 않습니다)이 섞였어도 이 폰들을 반품 · 교환한다는 말이면 물어요', () => {
  const asks = (w) => P.readStock(`${P1} ${A1}\n${N} ${S1}\n${w}`).rows.filter((u) => u.doubt.includes('ask')).length;
  const why = ['', '개통 불가. ', '개통 불가로 ', '개통이 안 됩니다. ', '정책 변경으로 ', '7일 이내라 ', '색이 맞지 않습니다. ', '보험 문제로 ', '이 경우 ', '주소 오류로 ', '박스 없으면 안된대서 ', '불량 있으면 안되는데 있네요 ', '유심 제외하고 ', '문의는 했고 '];
  const done = ['합니다', '할게요', '했어요', '했음', '해주세요', '해 주시면 감사하겠습니다', ' 부탁드려요', ' 요청드립니다', ' 접수했습니다', ' 처리해주세요', '건입니다', '폰이에요', '입니다', ' 보냅니다', '해드렸어요', '됐습니다', '하려고요', '해야 합니다', ' 원합니다', ' 예정입니다', '하시면 됩니다', ' 문의드립니다', '요', ''];
  for (const verb of ['반품', '교환', '취소', '회수', '보류']) for (const w of why) for (const d of done) assert.equal(asks(`${w}${verb}${d}`), 2, `${w}${verb}${d}`);
  for (const w of ['분실폰입니다 개통 불가', '개통 안 됩니다. 분실 신고했습니다', '판매 후 반품', '이 폰은 교환해드립니다', '반품 가능하면 해주세요', '반품 가능한지 확인 부탁드립니다', '불량 시 교환이라고 해서 교환합니다', '이상은 반품', '이상은 반품입니다', '위 두 대는 교환', '이건 반품',
    '판매 처리 부탁드립니다', '판매완료 처리 부탁드려요', '이거 판매됐어요 확인 부탁드립니다', '많이 늦었는데 판매됐어요', '판매했습니다 정산 부탁드립니다', '많은 폰이 판매됐습니다', '출고 보류 부탁드립니다', '출고 전 불량 확인됐습니다']) assert.equal(asks(w), 2, w);
  // 많이 팔라는 인사와 보냈다는 말은 아니에요
  for (const w of ['많은 판매 부탁드립니다', '판매 많이 부탁드려요', '많은 판매 되세요', '오늘도 판매 화이팅', '판매 대박나세요', '판매 부탁드립니다', '많은 판매 바랍니다', '판매 잘 부탁드립니다', '좋은 하루 되시고 많은 판매 부탁드립니다', '출고 완료했습니다', '금일 출고 부탁드립니다']) assert.equal(asks(w), 0, w);
});

each('C14 줄임말 · 오타 모델도 그 글이 이름이에요', [
  [`${P1}\n${A1}\n17프맥 512 블랙\n${A2}`, `${A1}[${P1}] | ${A2}[17프맥 512 블랙]`],
  [`${N}\n${S1}\n플7 256 블루\n${S2}`, `${S1}[${N}] | ${S2}[플7 256 블루]`],
  [`${N} ${S1}\n폴7 256 블루 ${S2}`, `${S1}[${N}] | ${S2}[폴7 256 블루]`],
  [`${N} ${S1}\n26울 512 화이트 ${S2}`, `${S1}[${N}] | ${S2}[26울 512 화이트]`],
  [`${N} ${S1}\n갤26 256 화이트 ${S2}`, `${S1}[${N}] | ${S2}[갤26 256 화이트]`],
  [`${K} ${A1}\n아이펀17 256 블랙 ${A2}`, `${A1}[${K}] | ${A2}[아이펀17 256 블랙]`],
  [`17프맥 256 실버 ${A1}`, `${A1}[17프맥 256 실버]`],
]);

each('C15 잡담 · 질문 · 링크 · 파일 줄은 모델도 색도 아니에요', [
  [[chat('가상 점장', '오전 10:01', P1), chat('가상 점장', '오전 10:01', A1), chat('시험 직원', '오전 10:03', '16 프로는 언제 들어와요?'), chat('가상 점장', '오전 10:05', A2)].join('\n'), `${A1}[${P1}] | ${A2}[${P1}] ?above`],
  [[chat('가상유통', '오전 10:02', `${N} ${S1}`), chat('개통실 김시험', '오전 10:16', '실버 하나 더 가능할까요?'), chat('가상유통', '오전 10:20', `네 ${A3} 추가로 보낼게요`)].join('\n'), `${S1}[${N}] | ${A3}[] 비고=추가로 보낼게요`],
  ...['플러스 요금제 문의드려요', '버즈 사은품도 같이 넣었어요', '골드번호 신청 건입니다', '블루투스 이어폰 증정이요', 'B1 창고에 있어요', '파일: IMG_1234.jpg', `${LINK}/ab12`, 'GS25 택배로 보냈어요', '프로모션 단가로 부탁드려요'].map((s) => [`${P1}\n${s}\n${A1}\n${A2}`, `${A1}[${P1}] | ${A2}[${P1}]`]),
  [`UIP17PR 실버 256\n${A1}\n512 있어요?\n${A2}`, `${A1}[UIP17PR 실버 256] | ${A2}[UIP17PR 실버 256]`],
  [[chat('가상 점장', '오전 10:01', `폴드7 256 블루 ${S2}`), chat('시험 직원', '오전 10:03', '폴드 512는 없죠?'), chat('가상 점장', '오전 10:04', `있어요 ${S3} 블랙`)].join('\n'), `${S2}[폴드7 256 블루] | ${S3}[폴드7 256 블랙] 비고=있어요 ?above`],
]);

each('C16 줄표로 꾸민 머리글도 읽어요', [
  [`${P1}\n${A1}\n--- ${B1} ---\n${A2}`, `${A1}[${P1}] | ${A2}[${B1}]`],
  [`----- SKT -----\n${P1} ${A1}\n----- KT -----\n${B1} ${A2}`, `${A1}[${P1}] SKT | ${A2}[${B1}] KT`],
  [`--- ${A1} ---`, `${A1}[]`],
  [`--------------- 2026년 12월 22일 화요일 ---------------\n${P1} ${A1}`, `${A1}[${P1}]`],
]);

each('C17 모델을 몰아 적고 번호를 몰아 적은 글: 대수가 맞으면 차례대로 짝짓고 물어요', [
  [[chat('시험점', '오전 11:30', `${K} 1대\n17 256 블랙 1대\nS26U 256 블랙 1대`), chat('시험점', '오전 11:31', `${A1}\n${A2}\n${S1}`)].join('\n'), `${A1}[${K}] ?above | ${A2}[17 256 블랙] ?above | ${S1}[S26U 256 블랙] ?above`],
  [`1. ${P1}\n2. ${B1}\n\n1. ${A1}\n2. ${A2}`, `${A1}[${P1}] ?above | ${A2}[${B1}] ?above`],
  [`${K} 1대, ${N} 1대\n${A1}\n${S1}`, `${A1}[${K}] ?above | ${S1}[${N}] ?above`],
  [`${K} 2대\n${B1} 1대\n${A1}\n${A2}\n${A3}`, `${A1}[${K}] ?above | ${A2}[${K}] ?above | ${A3}[${B1}] ?above`],
  [`${K}\n${B1}\n${A1}\n${A2}\n${A3}`, `${A1}[] | ${A2}[] | ${A3}[]`],
  [`17프로 256\n실버2 블랙1\n${A1}\n${A2}\n${A3}`, `${A1}[17프로 256] ?above | ${A2}[17프로 256] ?above | ${A3}[17프로 256] ?above`],
  [`S26 울트라 256\n${S1} / ${S2} / ${S3} 블랙 화이트 블루`, `${S1}[S26 울트라 256 블랙] ?above | ${S2}[S26 울트라 256 화이트] ?above | ${S3}[S26 울트라 256 블루] ?above`],
  [`${P1}\n${A1}\n${A2}\n${B1}`, `${A1}[${P1}] | ${A2}[${P1}] ?above | !4:none`],
  [[chat('가상 점장', '오전 10:01', `${N} 2대`), chat('가상 점장', '오전 10:01', S1), chat('가상 점장', '오전 10:01', S2), chat('시험 직원', '오후 5:40', S3)].join('\n'), `${S1}[${N}] | ${S2}[${N}] | ${S3}[${N}] ?above`],
]);

// 화면은 늘 서버가 아는 모델명을 같이 줘요. 그 안의 '256G)'가 모델 말이 되면 위 모델을 못 이어요
const KNOWN = { names: ['UIP17PR-256 (아이폰 17 프로 256G)', 'SM-S948N_256G (갤럭시 S26 울트라 256G)'] };
each('C18 아는 모델명 속의 용량 조각은 모델이 아니라 용량이에요', [
  [`아이폰 17 프로\n256G 실버\n${A1}\n256G 블랙\n${A2}`, `${A1}[아이폰 17 프로 256G 실버] | ${A2}[아이폰 17 프로 256G 블랙]`],
  [`17프로 256G 실버 ${A1}\n256G 블랙 ${A2}`, `${A1}[17프로 256G 실버] | ${A2}[17프로 256G 블랙] ?above`],
  [`S26 울트라\n256G 블랙 ${S1}\n256G 화이트 ${S2}`, `${S1}[S26 울트라 256G 블랙] | ${S2}[S26 울트라 256G 화이트]`],
], KNOWN);

each('C19 괄호 속 용량 · 줄 앞의 세대 숫자 · 256만', [
  [`아이폰17프로(256) 실버 ${A1}`, `${A1}[아이폰17프로 256 실버]`],
  [`17 256실버 ${A1}`, `${A1}[17 256실버]`],
  [`16 128GB블랙 ${A1}`, `${A1}[16 128GB블랙]`],
  [`17 프로256 실버 ${A1}`, `${A1}[17 프로256 실버]`],
  [`26 울트라256 블랙 ${S1}`, `${S1}[26 울트라256 블랙]`],
  [`아이폰 17 프로 실버\n256 ${A1}\n512 ${A2}`, `${A1}[아이폰 17 프로 실버 256] | ${A2}[아이폰 17 프로 실버 512]`],
  [`17프로 256만 3대 입고\n${A1}\n${A2}`, `${A1}[17프로 256] | ${A2}[17프로 256]`],
]);

each('C20 색이 번호 다음 줄에 오는 글', [
  [`S26 울트라 256\n${S1}\n블랙\n${S2}\n화이트`, `${S1}[${N}] | ${S2}[${W}]`],
  [`일련번호 : ${A1}\n모델명 : 17프로 256\n색상 : 실버\n\n일련번호 : ${S1}\n모델명 : S26 울트라 256\n색상 : 블랙`, `${A1}[${K}] | ${S1}[${N}]`],
]);

each('C21 위 모델이 다른 회사 폰이면 물려주지 않아요', [
  [`${N}\n${S1}\n${A1}`, `${S1}[${N}] | ${A1}[]`],
  [`17 프로 256 실버\n${A1}\n${S1}`, `${A1}[17 프로 256 실버] | ${S1}[]`],
]);

each('C21 아이폰 모델의 것이면 갤럭시 원문처럼 생긴 열 글자(GEN1234567)도 아이폰 번호예요', [
  [`${P1} GEN1234567`, `GEN1234567[${P1}]`], [`${P1}\nGEN1234567\n${A1}`, `GEN1234567[${P1}] | ${A1}[${P1}]`],
  [`GEN1234567\n${P1}`, `GEN1234567[${P1}]`], [`${N} ${S2} / ${P1} GEN1234567`, `${S2}[${N}] | GEN1234567[${P1}]`],
  [`UIP17PR-256\t실버\tGEN1234567\n\t블랙\t${A1}\n\t\tTEA1234567`, `GEN1234567[${P1}] | ${A1}[UIP17PR-256 블랙] ?above | TEA1234567[UIP17PR-256 블랙] ?above`],
  // 갤럭시 모델이거나 모델을 모르면 전처럼 갤럭시 원문이에요
  [`${N} GEN1234567`, `1234567[${N}]`], ['GEN1234567', '1234567[]'],
]);

each('C22 통신사 말투', [
  [`${P1} ${A1} KT향\n${P1} ${A2} LG향`, `${A1}[${P1}] KT | ${A2}[${P1}] LG U+`],
  [`SKT향 2대\n${P1}\n${A1}\n${A2}`, `${A1}[${P1}] SKT | ${A2}[${P1}] SKT`],
  [`SKT2대\n${P1} ${A1}\n${P1} ${A2}\nKT1대\n${B1} ${A3}`, `${A1}[${P1}] SKT | ${A2}[${P1}] SKT | ${A3}[${B1}] KT`],
  [`KT17프로 256 실버 ${A1}`, `${A1}[${K}] KT`],
  [`SKT 물건입니다\n${P1} ${A1}`, `${A1}[${P1}] SKT`],
]);

each("C23 '대' 없이 적은 대수와 값은 이름이 아니에요", [
  [`${P1} 2\n${A1}\n${A2}\n${B1} 1\n${A3}`, `${A1}[${P1}] | ${A2}[${P1}] | ${A3}[${B1}]`],
  [`S26 울트라\n256 블랙 2\n${S1}\n${S2}\n512 화이트 1\n${S3}`, `${S1}[${N}] | ${S2}[${N}] | ${S3}[S26 울트라 512 화이트]`],
  [`S26 울트라 256\n블랙 2\n${S1}\n${S2}\n화이트 1\n${S3}`, `${S1}[${N}] | ${S2}[${N}] | ${S3}[${W}]`],
  [`S26 울트라 256 블랙2대\n${S1}\n${S2}`, `${S1}[${N}] | ${S2}[${N}]`],
  [`${P1} 수량 2\n${A1}\n${A2}`, `${A1}[${P1}] | ${A2}[${P1}]`],
  [`17프로 256\n실버 2: ${A1}, ${A2}\n블랙 1: ${A3}`, `${A1}[${K}] | ${A2}[${K}] | ${A3}[17프로 256 블랙]`],
  [`${K} 155 ${A1}`, `${A1}[${K}]`],
  [`아이폰 15 프로 256 블루 ${A1} 배터리효율 87`, `${A1}[아이폰 15 프로 256 블루] 비고=배터리효율 87`],
]);

each('C24 목록의 차례 숫자는 어떤 모양이든 빠져요(17 · 16 같은 세대 숫자는 남아요)', [
  [`4.17 프로 256 실버 ${A1}\n5.16 128 블랙 ${A2}`, `${A1}[17 프로 256 실버] | ${A2}[16 128 블랙]`],
  [[chat('시험 직원', '오후 3:12', `1.17 프로 256 실버 ${A1}`), chat('가상 점장', '오후 3:20', `1.16 프로 128 블랙 ${A2}\n2.16 프로 128 블랙 ${A3}`)].join('\n'), `${A1}[17 프로 256 실버] | ${A2}[16 프로 128 블랙] | ${A3}[16 프로 128 블랙]`],
  [`32 ${P1} ${A1}`, `${A1}[${P1}]`], // 32는 용량이기도 해요
  [`4 아이폰 17 프로 256 실버 ${A1}\n5 아이폰 16 128 블랙 ${A2}`, `${A1}[아이폰 17 프로 256 실버] | ${A2}[아이폰 16 128 블랙]`],
  [`1- 아이폰 17 프로 256 실버 ${A1}\n2- 아이폰 16 128 블랙 ${A2}`, `${A1}[아이폰 17 프로 256 실버] | ${A2}[아이폰 16 128 블랙]`],
  [`1\uFE0F\u20E3 아이폰17프로 256 실버\n${A1}\n2\uFE0F\u20E3 갤럭시 S26울트라 256 블랙\n${S1}`, `${A1}[아이폰17프로 256 실버] | ${S1}[갤럭시 S26울트라 256 블랙]`],
]);

each('C25 말끝 · 이름표 · 세로줄 · 상호가 이름에 안 섞여요', [
  [`UIP17PR-256 3대 보냅니다\n실버 ${A1}\n실버 ${A2}\n블랙 ${A3}`, `${A1}[${P1}] | ${A2}[${P1}] | ${A3}[UIP17PR-256 블랙]`],
  [`S26 울트라 256 2대 들어왔어요\n${S1}\n${S2}`, `${S1}[S26 울트라 256] | ${S2}[S26 울트라 256]`],
  [`${A1}\n${A2}\n둘다 17프로 256 실버입니다`, `${A1}[${K}] | ${A2}[${K}]`],
  [`모델:UIP17PR-256 색상:실버 일련번호:${A1}`, `${A1}[${P1}]`],
  [`UIP17PR-256\u3163실버\u3163${A1}`, `${A1}[${P1}]`],
  [`가상플러스 ${P1} ${A1}`, `${A1}[${P1}] 비고=가상플러스`],
  // 색을 안 적은 줄의 뒷말은 처음 보는 색일 수 있어서 이름에 두지만, 상호는 색이 아니에요
  ...['가상텔', '하늘통신', '시험점', '가상모바일', '가상유통', '시험폰', '시험도매', '한빛샵', '가상대리점'].flatMap((w) => [[`SM-S942N_256G ${S1} ${w}`, `${S1}[SM-S942N_256G] 비고=${w}`], [`S26 256 ${w} ${S1}`, `${S1}[S26 256] 비고=${w}`]]),
  [`SM-S942N_256G 가상텔 블랙 ${S1}`, `${S1}[SM-S942N_256G 블랙] 비고=가상텔`], [`S26 256 펄그린 ${S1}`, `${S1}[S26 256 펄그린]`], [`S26 256 파스텔 ${S1}`, `${S1}[S26 256 파스텔]`],
  [`S26 256 블루파스텔 ${S1}`, `${S1}[S26 256 블루파스텔]`], [`SM-A165N 가상키즈폰 ${S1}`, `${S1}[SM-A165N 가상키즈폰]`],
]);

each('C25 폰의 상태를 적은 말은 색을 안 적은 줄에서도 이름이 아니라 비고예요', [
  ...['개봉', '단순개봉', '전시', '전시품', '리퍼', '중고', '중고폰', '급매', 'A급', '가개통', '예약', '특가', '벌크', '박스없음', '박스훼손', '기스', '찍힘', '박스 없음', '배터리 교체', '전시 상품'].flatMap((w) => [
    [`17프로 256 ${w} ${A1}`, `${A1}[17프로 256] 비고=${w}`],
    [`${S1} SM-S942N_256G ${w}`, `${S1}[SM-S942N_256G] 비고=${w}`],
    [`${K} ${A1} ${w}`, `${A1}[${K}] 비고=${w}`],
  ]),
  [`17프로 256 미개봉 ${A1}`, `${A1}[17프로 256]`],
  // 모델 줄에 적었으면 그 줄을 이름으로 받는 번호마다 비고예요
  [`17프로 256 중고\n${A1}\n${A2}`, `${A1}[17프로 256] 비고=중고 | ${A2}[17프로 256] 비고=중고`],
  [`${K} 전시품 2대\n${A1}\n${A2}\n${N}\n${S1}`, `${A1}[${K}] 비고=전시품 | ${A2}[${K}] 비고=전시품 | ${S1}[${N}]`],
  [`${K} (박스 없음)\n${A1} 충전기 포함`, `${A1}[${K}] 비고=충전기 포함 박스 없음`],
  [`17프로 256\n실버 중고\n${A1}\n블랙\n${A2}`, `${A1}[${K}] 비고=중고 | ${A2}[17프로 256 블랙]`],
  [`${A1}\n${A2}\n${K} 리퍼`, `${A1}[${K}] 비고=리퍼 | ${A2}[${K}] 비고=리퍼`],
  [`${K} 중고 1대, ${N} 1대\n${A1}\n${S1}`, `${A1}[${K}] 비고=중고 ?above | ${S1}[${N}] ?above`],
  [`${K} 중고 2대 보냅니다\n${A1}\n${A2}`, `${A1}[${K}] 비고=중고 | ${A2}[${K}] 비고=중고`],
  [`${K} 2대 보냅니다 확인 부탁드려요\n${A1}\n${A2}`, `${A1}[${K}] | ${A2}[${K}]`],
]);

each('C26 회사 이름뿐인 줄은 모델이 아니에요(위 모델만 끊어요)', [
  [`아이폰 2대\n${A1}\n${A2}\n갤럭시 1대\n${S1}`, `${A1}[] | ${A2}[] | ${S1}[]`],
  [`굳폰 재고 2대 (아이폰 1 · 갤럭시 1)\n\n1. 아이폰\n\n${A1}\n\n2. 갤럭시\n\n${S1}`, `${A1}[] | ${S1}[]`],
  [`${P1}\n${A1}\n갤럭시\n${S1}`, `${A1}[${P1}] | ${S1}[]`],
]);

each('C27 용량만 있는 줄이 색을 지우지 않아요, 쉐도우 · 아이스도 색', [
  [`모델명 : 17프로\n색상 : 실버\n용량 : 256\n일련번호 : ${A1}`, `${A1}[17프로 실버 256]`],
  [`아이폰 17 프로 실버\n256\n${A1}\n512\n${A2}`, `${A1}[아이폰 17 프로 실버 256] | ${A2}[아이폰 17 프로 실버 512]`],
  [`Z플립7 256 블루 쉐도우 ${S1}`, `${S1}[Z플립7 256 블루 쉐도우]`],
  [`S25 256\n실버 쉐도우\n${S1}\n아이스 블루\n${S2}`, `${S1}[S25 256 실버 쉐도우] | ${S2}[S25 256 아이스 블루]`],
  [`S26 울트라 256\n코발트 바이올렛\n${S1}\nZ플립7 256\n코랄 레드\n${S2}`, `${S1}[S26 울트라 256 코발트 바이올렛] | ${S2}[Z플립7 256 코랄 레드]`],
  [`S26 울트라 256 ${S1} ${S2} 코발트 바이올렛`, `${S1}[S26 울트라 256 코발트 바이올렛] | ${S2}[S26 울트라 256 코발트 바이올렛]`],
]);

const SHOPS = { suppliers: ['가상거래처', '시험 도매', 'KT 가상물류'] };
each('C28 아는 입고처 이름: 모델 줄 · 문장 · 통신사가 든 이름 · 한 줄에 나란한 이름표', [
  [`가상거래처 ${P1} 2대\n${A1}\n${A2}`, `${A1}[${P1}] 거래처=가상거래처 | ${A2}[${P1}] 거래처=가상거래처`],
  [`가상거래처에서 왔어요\n${P1} ${A1}`, `${A1}[${P1}] 거래처=가상거래처`],
  [`KT 가상물류\n${P1} ${A1}`, `${A1}[${P1}] 거래처=KT 가상물류`],
  [`거래처 : 가상거래처 / 통신사 : SKT\n${P1} ${A1}`, `${A1}[${P1}] SKT 거래처=가상거래처`],
  [`[입고] 가상1호점 · 김가상 · 12/4 14:04\n가상거래처 · 퀵 · 2대(SKT 2)\n\n${S1}\n\n${S2}`, `${S1}[] SKT 거래처=가상거래처 | ${S2}[] SKT 거래처=가상거래처`],
], SHOPS);

// 거래처 이름이 흔히 쓰는 말이면(제일 · 하나 · 오늘폰) 카톡 말 속에서 거래처로 보지 않아요
const SHORT = { suppliers: ['제일', '오늘폰', '하나', '가상거래처'] };
each('C28 짧은 거래처 이름은 말 속의 낱말일 수 있어요: 혼자 있거나 말투가 붙었거나 폰 · 물건 말이 뒤따를 때만이에요', [
  ...['제일 급한거 먼저 보내드려요', '오늘 폰 2대 보냅니다', '하나 더 보내드려요', '제일 좋은 걸로요', '하나는 내일 갈게요', '이게 제일 많아요'].map((s) => [`${s}\n${K}\n${A1}`, `${A1}[${K}]`]),
  ['가상거래처 하나 더 보내요\n' + `${K}\n${A1}`, `${A1}[${K}] 거래처=가상거래처`],
  ['가상거래처입니다 제일 급한 것부터요\n' + `${K}\n${A1}`, `${A1}[${K}] 거래처=가상거래처`],
  ...['제일', '제일 출고', '제일입니다', '제일입니다 급한거 먼저 보내요', '제일 2대', '제일에서 왔어요', '제일 물건', '제일 / 택배', '[제일]', '제일 SKT', '거래처: 제일'].map((s) => [`${s}\n${K}\n${A1}`, s.includes('SKT') ? `${A1}[${K}] SKT 거래처=제일` : `${A1}[${K}] 거래처=제일`]),
  [`제일 ${K} ${A1}`, `${A1}[${K}] 거래처=제일`],
  [`오늘폰 ${K} ${A1}`, `${A1}[${K}] 거래처=오늘폰`],
], SHORT);

each('C28 매장 이름이 든 글: 보낸 곳은 폰의 매장이 아니에요. 받는 곳만, 어느 쪽인지 모르면 비워요', [
  ...['가상1호점 → 시험점 2대', '가상1호점 -> 시험점', '가상1호점에서 시험점으로 2대', '가상1호점에서 시험점으로 보냅니다', '보내는 매장: 가상1호점\n받는 매장: 시험점', '받는 매장: 시험점\n보내는 매장: 가상1호점',
    '받는곳: 시험점\n보내는곳: 가상1호점', '도착: 시험점\n출발: 가상1호점', '시험점 입고', '시험점 2대', '시험점으로 보내주세요'].map((s) => [`${s}\n${K}\n${A1}`, `${A1}[${K}] 매장=시험점`]),
  ...['가상1호점, 시험점', '가상1호점 / 시험점', '가상1호점 시험점 이동', '보낸 사람: 가상1호점', '가상1호점에서 보낸 폰', '가상1호점에서 받은 폰', '가상1호점 출고'].map((s) => [`${s}\n${K}\n${A1}`, `${A1}[${K}]`]),
  // 매장 이름이 들었어도 대화면 아래 폰의 매장이 아니에요. 묻는 말은 거래처도요
  ...['시험점 재고 있나요?', '시험점 김가상 실장님 요청', '시험점은 내일 갈게요', '시험점 급한 건 먼저 보냈어요', '시험점 재고 부족해서 추가로 받았어요', '시험점 없어요', '시험점 품절입니다', '시험점 문의 왔어요', '가상1호점 담당 김가상', '가상거래처 재고 있나요?', '가상거래처는 없어요'].map((s) => [`${s}\n${K}\n${A1}`, `${A1}[${K}]`]),
  ...['시험점 말고 다른 매장으로요', '시험점 제외', '시험점 말고 가상1호점으로', '시험점 빼고 다 왔어요', '가상거래처 빼고 다 왔어요', '가상거래처 취소됐어요', 'SKT 말고요', 'SKT 아니에요', 'SKT 취소됐어요'].map((s) => [`${s}\n${K}\n${A1}`, `${A1}[${K}] ?ask | !1:none`]),
  ...['시험점 도착했습니다', '시험점 물건입니다', '[시험점]', '■ 시험점 3대', '시험점 입고 건입니다', '시험점 오늘 입고분'].map((s) => [`${s}\n${K}\n${A1}`, `${A1}[${K}] 매장=시험점`]),
  [`${K} ${A1} 가상1호점 → 시험점`, `${A1}[${K}] 매장=시험점`],
  [`${K} ${A1} 가상1호점\n${K} ${A2} 시험점`, `${A1}[${K}] 매장=가상1호점 | ${A2}[${K}] 매장=시험점`],
  [`가상거래처, 시험 도매\n${K} ${A1}`, `${A1}[${K}]`],
  [`가상거래처에서 받은 폰\n${K} ${A1}`, `${A1}[${K}] 거래처=가상거래처`],
], { suppliers: ['가상거래처', '시험 도매'], places: ['가상1호점', '시험점'] });

const STORES = { suppliers: ['가상거래처'], places: ['시험', '본점', '가상1호점', '하나점'] };
each("C28 매장 이름 끝의 '점 · 지점 · 매장'은 붙거나 빠져도 하나에만 맞으면 그 매장이에요. 둘에 맞으면 글자가 같은 것만, 같은 이름의 거래처가 있으면 거래처예요", [
  ...['시험점', '시험매장', '시험 매장', '시험지점 2대', '시험 지점', '시험 점', '시험점 입고', '시험점으로 보내주세요', '시험매장이에요', '■ 시험점 3대', '가상1호점에서 시험점으로 2대', '매장: 시험점', '매장: 시험 매장', '받는 매장: 시험지점'].map((s) => [`${s}\n${K}\n${A1}`, `${A1}[${K}] 매장=시험`]),
  // 어떤 모양의 화살표든 뒤가 받는 매장이에요
  ...['\u2192', '->', '\u3161>', '>', '>>', '\u279c', '\u2794', '~>'].flatMap((w) => [`가상1호점 ${w} 시험`, `가상1호점${w}시험점`]).map((s) => [`${s}\n${K}\n${A1}`, `${A1}[${K}] 매장=시험`]),
  ...['가상1호', '가상 1호 2대', '가상1호 매장', '매장: 가상1호'].map((s) => [`${s}\n${K}\n${A1}`, `${A1}[${K}] 매장=가상1호점`]),
  ...['가상거래처 시험점', '가상거래처 시험 매장', '가상거래처 / 시험지점'].map((s) => [`${s}\n${K}\n${A1}`, `${A1}[${K}] 거래처=가상거래처 매장=시험`]),
  [`본점 매장\n${K}\n${A1}`, `${A1}[${K}] 매장=본점`],
  [`하나매장\n${K}\n${A1}`, `${A1}[${K}] 매장=하나점`],
  [`${K} ${A1} 시험점`, `${A1}[${K}] 매장=시험`],
  [`모델\t일련번호\t매장\n${K}\t${A1}\t시험점\n${K}\t${A2}\t가상1호`, `${A1}[${K}] 매장=시험 | ${A2}[${K}] 매장=가상1호점`],
  // 말 속의 낱말 · 다른 매장 · 보낸 매장은 아니에요
  ...['2층 매장 입고분입니다', '매장 입고', '시험점 급한 건 먼저 보냈어요', '시험점 재고 있나요?', '가상1호 급한 건 먼저 보냈어요', '시험점에서 보낸 폰', '하나 더 보내요', '본 매장', '시험장'].map((s) => [`${s}\n${K}\n${A1}`, `${A1}[${K}]`]),
  // 대수를 붙여 적어도 그 이름이에요
  ...['시험3대', '시험점3대', '시험점3대입니다', '가상1호점에서 시험2대'].map((s) => [`${s}\n${K}\n${A1}`, `${A1}[${K}] 매장=시험`]), [`가상거래처5대\n${K}\n${A1}`, `${A1}[${K}] 거래처=가상거래처`], [`시험3대리점\n${K}\n${A1}`, `${A1}[${K}]`],
  // 흔한 말(오늘 · 전시)로 지은 이름은 붙여 적은 것만이에요
  ...[['오늘 매장으로 갑니다'], ['오늘매장으로 보내주세요', ' 매장=오늘점'], ['전시 매장 물건'], ['전시매장', ' 매장=전시점'], ['블루 매장', ' 매장=블루점']].map(([s, want = '']) => [`${s}\n${K}\n${A1}`, `${A1}[${K}]${want}`, { places: ['오늘점', '전시점', '블루점'] }]),
  ...['시험', '시험점'].map((s) => [`${s}\n${K}\n${A1}`, `${A1}[${K}] 매장=${s}`, { places: ['시험', '시험점'] }]),
  ...['다산', '다산지점'].map((s) => [`${s}\n${K}\n${A1}`, `${A1}[${K}]`, { places: ['다산점', '다산매장'] }]),
  ...[['시험점', '거래처=시험점'], ['시험', '매장=시험'], ['시험매장', '매장=시험']].map(([s, want]) => [`${s}\n${K}\n${A1}`, `${A1}[${K}] ${want}`, { suppliers: ['시험점'], places: ['시험'] }]),
  ...[['시험', '거래처=시험'], ['시험점', '매장=시험점']].map(([s, want]) => [`${s}\n${K}\n${A1}`, `${A1}[${K}] ${want}`, { suppliers: ['시험'], places: ['시험점'] }]),
  [`전시\n${K} ${A1}`, `${A1}[${K}]`, { places: ['본점', '전시점'] }], [`시험 물건\n${K} ${A1}`, `${A1}[${K}]`, { suppliers: ['(주)시험'], places: ['시험점'] }],
], STORES);

const TWO = { suppliers: ['가상거래처'], places: ['본점', '시험', '가상점'] };
each('C28 모델마다 매장과 대수를 적은 글: 폰마다 제 매장을 다시 적은 앞의 묶음은 뒤 묶음의 요약이 아니에요', [
  [`시험점 ${K} 1대\n${A1} 시험점\n\n${N} 2대 본점\n${S1}\n가상점 ${S2}`, `${A1}[${K}] 매장=시험점 | ${S1}[${N}] 매장=본점 | ${S2}[${N}] 매장=가상점`],
  [`${K} 2대 시험점\n${A1} 가상점\n${A2} 본점\n본점 ${N} 2대\n${S1}\n${S2} 가상점`, `${A1}[${K}] 매장=가상점 | ${A2}[${K}] 매장=본점 | ${S1}[${N}] 매장=본점 | ${S2}[${N}] 매장=가상점`],
  // 번호 없이 이어진 대수 줄은 지금처럼 아래 번호들의 요약이에요
  [`시험점 1대\n본점 1대\n${K}\n${A1}\n${A2}`, `${A1}[${K}] 매장=시험점 ?above | ${A2}[${K}] 매장=본점 ?above`],
], { places: ['본점', '시험점', '가상점'] });

each("C28 '>'는 매장과 매장, 번호와 번호 사이에 있을 때만 화살표예요. <매장> 번호 · 매장 > 번호는 그 폰의 매장이에요", [
  [`가상거래처 시험\n${K}\n${A1}\n<가상점> ${A2}\n<가상점> ${A3}`, `${A1}[${K}] 거래처=가상거래처 매장=시험 | ${A2}[${K}] 거래처=가상거래처 매장=가상점 | ${A3}[${K}] 거래처=가상거래처 매장=가상점`],
  [`가상거래처\n${K}\n<시험> ${A1}\n<가상점> ${A2}`, `${A1}[${K}] 거래처=가상거래처 매장=시험 | ${A2}[${K}] 거래처=가상거래처 매장=가상점`],
  [`${N}\n<시험> ${S1}\n<가상점>${S2}`, `${S1}[${N}] 매장=시험 | ${S2}[${N}] 매장=가상점`], [`<시험> ${P1} 2대\n${A1}\n${A2}`, `${A1}[${P1}] 매장=시험 | ${A2}[${P1}] 매장=시험`],
  ...['시험 >', '시험>', '<본점 \u2192 시험>', '시험 \u2192', '시험 =>', '시험 ->'].map((s) => [`${K}\n${s} ${A1}`, `${A1}[${K}] 매장=시험`]), [`시험 \u2192 ${P1} ${A1}`, `${A1}[${P1}] 매장=시험`],
  // 뒤에 다른 곳을 적었으면 앞은 보낸 곳이에요
  ...['본점 > 시험', '본점 \u2192 시험'].map((s) => [`${K} ${A1} ${s}`, `${A1}[${K}] 매장=시험`]), ...['시험 \u2192 새매장', '시험 -> 김과장', '시험 \u2192 출고'].map((s) => [`${s}\n${K} ${A1}`, `${A1}[${K}]`]),
], TWO);

each("C28 '<매장> 거래처'의 '>'는 닫는 꺾쇠예요. 맨 '>'는 뒤가 매장일 때만 화살표고, 진짜 화살표 뒤가 거래처면 앞은 보낸 곳이에요", [
  ...['<시험점> 가상거래처', '<시험점>가상거래처', '<시험점>가상거래처 2대', '<<시험점>> 가상거래처', '< 시험점 > 가상거래처', '시험점 > 가상거래처', '시험점>가상거래처', '가상거래처 <시험점>', '가상거래처 > 시험점', '본점 > 시험점 가상거래처', '가상거래처 <본점 > 시험점>', '가상거래처 <본점> → <시험점>', '<가상거래처 > 시험점>', '<가상거래처 > 시험점 거>', '<가상거래처> 시험점 물건', '<가상거래처> <시험점>'].map((s) => [`${s}\n${K} ${A1}\n${K} ${A2}`, `${A1}[${K}] 거래처=가상거래처 매장=시험점 | ${A2}[${K}] 거래처=가상거래처 매장=시험점`]),
  [`가상거래처 <시험점> 시험텔레콤\n${K} ${A1}`, `${A1}[${K}] 매장=시험점`], [`${K} ${A1} <시험점> 가상거래처`, `${A1}[${K}] 거래처=가상거래처 매장=시험점`],
  ...['\u2192', '->', '=>'].map((w) => [`시험점 ${w} 가상거래처\n${K} ${A1}`, `${A1}[${K}] 거래처=가상거래처`]),
], { suppliers: ['가상거래처', '시험텔레콤'], places: ['본점', '시험점', '가상1호점'] });

test('shops: 한 줄에 매장이 둘이라 어느 것인지 모르면, 매장을 비운 폰이 있을 때만 그 매장들을 돌려줘요', () => {
  const opt = { suppliers: ['가상거래처'], places: ['본점', '시험점', '가상점'] }, two = ['시험점', '가상점'], T = (...rows) => rows.map((r) => r.join('\t')).join('\n');
  for (const [t, shops, places] of [
    ...['시험점 3대 + 가상점 2대', '시험점/가상점', '시험점 · 가상점', '시험점, 가상점', '시험 3대, 가상 2대', '시험점 가상점 나눠 갑니다', '시험점 3대, 가상점 2대 보냅니다', '시험점 3대 + 가상점 2대 로젠 1234-5678-9012', '가상거래처 시험점 가상점', '매장: 시험점, 가상점', '매장: 시험점/가상점', '매장: 시험점 · 가상점', '보내는곳 시험점 받는곳 가상점']
      .map((l) => [`${l}\n${K}\n${A1}`, two, ['']]),
    [`${K} 시험점 1대 가상점 1대\n${A1}\n${A2}`, two, ['', '']], [`${K}\n${A1}\n${A2}\n시험점 1대 / 가상점 1대`, two, ['', '']],
    [`본점/시험점/가상점\n${K} ${A1}`, ['본점', ...two], ['']],
    // '과 · 하고 · 이랑 · 에'로 잇거나 한쪽에만 '으로'를 붙여도 둘이에요
    ...['시험점과 가상점', '시험점하고 가상점', '시험점이랑 가상점 물건', '시험점과 가상점으로 보냅니다', '시험점에 1대 가상점에 1대', '시험점에 1대, 가상점에 1대 보냅니다', '시험점에는 1대, 가상점에는 1대', '시험점, 가상점으로 보냈습니다', '시험점/가상점으로 보냈습니다', '시험점 · 가상점으로 보냈습니다', '시험점으로 1대, 가상점 1대', '시험점으로 1대 가상점 1대', '시험점 1대 가상점으로 1대', '시험점 1대와 가상점으로 1대', '시험점, 가상점으로 2대 출고', '시험점(1대), 가상점(1대)으로', '매장: 시험점과 가상점', '<시험점> 가상점', '시험과 가상', '시험, 가상으로 보냅니다', '시험과 가상으로 갑니다', '시험/가상으로 보냈어요']
      .map((l) => [`${l}\n${K} ${A1}\n${K} ${A2}`, two, ['', '']]),
    [`본점, 시험점, 가상점으로 보냅니다\n${K} ${A1}`, ['본점', ...two], ['']], [`${K} 시험점과 가상점\n${A1}\n${A2}`, two, ['', '']],
    // 위에 적은 매장이나 옆 줄의 매장을 물려받지 않아요
    [`본점\n${K} ${A1}\n시험점/가상점\n${K} ${A2}`, two, ['본점', '']], [`본점\n${K} ${A1} 시험점/가상점\n${K} ${A2}`, two, ['', '본점']],
    [`시험점/가상점\n${K} ${A1} 시험점\n${K} ${A2}`, two, ['시험점', '']],
    [T([K, A1, '시험점/가상점'], [K, A2, '시험점']), two, ['', '시험점']], [`시험점/가상점\n${T(['모델', '일련번호'], [K, A1])}`, two, ['']], [T(['모델', '일련번호', '매장'], [K, A1, '시험점, 가상점'], [K, A2, '시험점']), two, ['', '시험점']],
    // 폰마다 매장이 따로 적혔거나, 어느 쪽인지 알거나, 이야기 줄이면 말하지 않아요
    [`시험점/가상점\n${K} ${A1} 시험점\n${K} ${A2} 가상점`, [], two], [`시험점 1대 + 가상점 1대\n시험점\n${K} ${A1}\n가상점\n${K} ${A2}`, [], two],
    [`${K} ${A1} 시험점\n${K} ${A2} 가상점\n시험점 1대 가상점 1대`, [], two], [`${K} ${A1} 시험점, ${A2} 가상점`, [], two], [`매장: 시험점, 가상점\n${K}\n${A1}\n${A2}`, [], two],
    [`본점\n시험점 가상점 건은 내일 따로 보낼게요\n${K} ${A1}`, [], ['본점']],
    ...['시험점 010-1234-5678 / 가상점 010-1234-5679', '시험점 가상점 재고 확인 부탁드려요', '시험점 가상점 사장님들 감사합니다', '시험점, 가상점 모두 휴무입니다'].flatMap((l) => [[`${l}\n${K} ${A1}`, [], ['']], [`본점 2대\n${K}\n${l}\n${A1}\n${A2}`, [], ['본점', '본점']]]),
    // 사이에 다른 말이 있거나, 보낸 곳이거나, 대수가 앞 매장에만 있으면 받는 곳은 하나예요
    ...['본점 재고, 시험점으로 보냅니다', '본점 재고 2대, 시험점으로 보냅니다', '본점에서, 시험점으로 보냅니다', '본점에서 2대, 시험점으로 갑니다', '본점 2대 시험점으로 보냅니다', '본점 출발, 시험점으로', '시험점에 2대', '시험점에 2대 보냅니다', '본점에서 시험점에 2대'].map((l) => [`${l}\n${K} ${A1}`, [], ['시험점']]),
    ...['시험점과 통화함', '시험점하고 얘기했어요', '시험점에 있던 폰', '시험에 쓸 폰'].map((l) => [`${l}\n${K} ${A1}`, [], ['']]), [`본점\n${K} ${A1} 시험점과 통화함`, [], ['본점']],
    ...['본점 \u2192 시험점', '본점에서 시험점으로 보냅니다', '시험점', '시험점 (시험 매장)'].map((l) => [`${l}\n${K} ${A1}`, [], ['시험점']]), [`${K} ${A1}`, [], ['']], ['시험점/가상점', [], []],
  ]) { const r = P.readStock(t, opt); assert.deepEqual([r.shops, r.rows.map((x) => x.place)], [shops, places], t); }
});

test('unplaced: 글에 적은 매장으로 간 폰이 하나도 없고 매장을 비운 폰이 있으면, 말없이 넘기지 않게 그 매장을 돌려줘요', () => {
  const opt = { suppliers: ['가상거래처'], places: ['본점', '시험점', '가상동점'] }, T = (...rows) => rows.map((r) => r.join('\t')).join('\n');
  for (const [t, want] of [
    ...['시험점 사장님 물건 보냅니다', '시험점 급한 건 먼저 보냈어요', '시험점 문의 왔어요', '시험점 \u2192 가상거래처', '시험점 -> 가상거래처 2대', '시험점 퀵', '시험점 출고', '시험점 발송 2대', '가상거래처 \u2192 시험점 출고'].map((l) => [`${l}\n${K} ${A1}`, ['시험점']]),
    [`${K} ${A1} 시험점 \u2192 가상거래처`, ['시험점']], [`${K} ${A1}\n시험점, 가상동점 모두 휴무입니다`, ['시험점', '가상동점']], [`시험점 사장님 물건 보냅니다\n본점\n${K} ${A1}`, []],
    [`시험점 사장님 물건 보냅니다\n${K} ${A1} 본점\n${K} ${A2}`, ['시험점']], [`시험점 사장님 물건 보냅니다\n${K} ${A1} 시험점\n${K} ${A2}`, []], ['시험점 사장님 물건 보냅니다', []],
    // 매장을 알았거나, 둘이라고 말했거나(shops), 보낸 곳이거나, 묻고 빼는 말이거나, 연락처면 말하지 않아요
    ...['시험점', '시험점으로 보냅니다', '본점 \u2192 시험점', '본점에서 시험점으로', '시험점/가상동점', '시험점에서 보낸 폰', '시험점에서 출고', '시험점 출발', '보낸 사람: 시험점', '시험점 재고 있나요?', '시험점 제외', '시험점 말고 다른 매장으로요', '시험점과 통화함', '시험점 010-1234-5678 / 가상동점 010-1234-5679', '안녕하세요', '가상거래처 사장님 물건 보냅니다'].map((l) => [`${l}\n${K} ${A1}`, []]),
    // 집 주소와 시트의 칸은 아니에요
    ...['서울 가상구 시험로 34 시험아파트 (가상동)', '01234 서울 가상구 시험로 34 (가상동)', '서울 가상구 가상동 123-4 101동 202호'].flatMap((h) => [[`${K} ${A1} 김가상 010-1234-5678 ${h}`, []], [`김가상 010-1234-5678 ${h}\n${K} ${A1}`, []], [T(['모델', '일련번호', '비고'], [K, A1, `김가상 ${h}`]), []]]),
    [T(['보낸 매장', '모델', '일련번호'], ['시험점', K, A1]), []], [T(['모델', '일련번호', '주소'], [K, A1, '시험점'], [K, A2, '서울 가상구 시험로 34 101동 202호']), []],
  ]) assert.deepEqual(P.readStock(t, opt).unplaced, want, t);
});

each("C28 줄 맨 앞의 '점'을 뺀 매장 이름 뒤에 '으로 · 도착 · 완료 · 재고 · 확인'이 오면 그 매장이에요", [
  ...['시험으로 갑니다', '시험으로 보내주세요', '■ 시험으로 갑니다', '시험 도착', '시험 도착했어요', '시험 오늘 도착', '시험 완료', '시험 재고', '시험 재고 3대', '시험 확인 부탁드립니다', '시험 보냈어요', '시험 총 3대'].map((s) => [`${s}\n${K} ${A1}`, `${A1}[${K}] 매장=시험점`]),
  [`본점\n${K} ${A1}\n시험 도착\n${K} ${A2}`, `${A1}[${K}] 매장=본점 | ${A2}[${K}] 매장=시험점`],
  // '총판 · 통신'까지가 처음 보는 거래처의 이름이에요. 위에 적은 매장을 바꾸지 않아요
  ...['총판', '통신', '도매', '대리점', '본사', '텔레콤', '모바일', '유통', '상사'].flatMap((w) => [[`본점\n시험 ${w} ${K} ${A1}`, `${A1}[${K}] 매장=본점 비고=시험 ${w}`], [`본점\n가상구청 ${w} ${K} ${A1}`, `${A1}[${K}] 매장=본점 비고=가상구청 ${w}`, { places: ['본점', '가상구청점'] }]]),
  ...['퀵', '택배'].map((w) => [`본점\n시험 ${w} ${K} ${A1}`, `${A1}[${K}] 매장=시험점 비고=${w}`]),
  ...['시험 재고 있나요?', '시험 급한 건 먼저 보냈어요', '시험 가상아파트 101동 202호', '시험 김과장', '이거 시험 도착했어요', '하나로 갑니다', '제일로 급한 것'].map((s) => [`${s}\n${K} ${A1}`, `${A1}[${K}]`, { places: ['시험점', '하나점', '제일점'] }]),
], { suppliers: ['가상거래처'], places: ['본점', '시험점'] });

each("C28 길 이름과 번지(시험로 34 · 시험 123-4)는 '점'을 뺀 매장 말이 아니에요", [
  [`시험로 12 가상거래처 사무실입니다\n${K} ${A1}`, `${A1}[${K}] 거래처=가상거래처`],
  ...['보내는 곳: 서울 가상구 시험로 34', '시험로 34', '시험로34', '시험로 12번길 3', '시험로 7017', '시험로', '시험 123-4 2층', '시험 3층', '시험 3가', '가로 12', '가로로 12'].flatMap((w) => [[`가상거래처\n${K}\n${A1}\n${A2}\n${w}`, `${A1}[${K}] 거래처=가상거래처 | ${A2}[${K}] 거래처=가상거래처`], [`${w}\n${K} ${A1}`, `${A1}[${K}]`]]),
  ...['시험으로 2대', '시험으로 2', '시험으로', '시험 2대', '시험 2', '시험 3개'].map((w) => [`${w}\n${K}\n${A1}`, `${A1}[${K}] 매장=시험점`]), [`${K}\n${A1} 시험으로`, `${A1}[${K}] 매장=시험점`], ...['가로 2대', '가로로 3대'].map((w) => [`${w}\n${K}\n${A1}`, `${A1}[${K}] 매장=가로점`]),
], { suppliers: ['가상거래처'], places: ['본점', '시험점', '가로점'] });

each("C28 '시험나루로 17프로'처럼 '로' 뒤에 폰 · 대수 · 날짜가 오면 길 이름이 아니라 그 매장으로 간다는 말이에요", ['시험나루', '가상들', '새가로'].flatMap((w) => [
  ...['17프로 256 실버 2대', '17프로 256 실버', '17 프로 256 실버 2대'].map((m) => [`${w}로 ${m}\n${A1}\n${A2}`, `${A1}[${m.replace(' 2대', '')}] 매장=${w} | ${A2}[${m.replace(' 2대', '')}] 매장=${w}`]),
  [`${w}로 ${K} ${A1}`, `${A1}[${K}] 매장=${w}`], [`본점\n${w}로 17-256 실버 ${A1}`, `${A1}[17-256 실버] 매장=${w}`], [`${w}로 17 256 실버\n${A1}`, `${A1}[17 256 실버] 매장=${w}`], [`${w}로 17 실버 ${A1}`, `${A1}[17 실버] 매장=${w}`],
  [`17프로\n${w}로 256 실버 ${A1}`, `${A1}[${K}] 매장=${w}`], [`17프로\n${w}로 256GB 실버 ${A1}`, `${A1}[17프로 256GB 실버] 매장=${w}`],
  ...['17에어', '16e', '17프맥', '17 프로맥스'].map((m) => [`${w}로 ${m} ${A1}`, `${A1}[${m}] 매장=${w}`]), ...['26 울트라', 'S26', '26 256'].map((m) => [`${w}로 ${m} ${S1}`, `${S1}[${m}] 매장=${w}`]),
  ...['24일 도착', '3시까지', '3시 도착', '12/24 도착', '12월 24일', '14:00 도착', '2대', '2 대', '3개', '3건', '2박스', '1차 입고'].map((m) => [`${w}로 ${m}\n${K} ${A1}`, `${A1}[${K}] 매장=${w}`]),
  // 길 이름과 번지예요
  ...['34', '7017', '17', '34-5', '34번지', '256번길 3', '17 101동', '17 128동', '12 2층', '34/2층', '34, 2층', '17, 101동', '34 미니스톱', '12 에어빌', '17 골드빌딩', '34 대우아파트', '34 건물', '34 일원', '34 차고'].map((m) => [`본점\n${K} ${A1}\n${w}로 ${m}\n${K} ${A2}`, `${A1}[${K}] 매장=본점 | ${A2}[${K}] 매장=본점`]),
]).concat([
  // 거래처와, 이름이 '로'로 끝나는 매장의 '점'을 뺀 말도 같아요
  [`시험도매로 17프로 256 실버 ${A1}`, `${A1}[${K}] 거래처=시험도매`], [`가로 17프로 256 실버 ${A1}`, `${A1}[${K}] 매장=가로점`, { places: ['본점', '가로점'] }], [`나루로 24일 도착\n${K} ${A1}`, `${A1}[${K}] 매장=나루점`, { places: ['본점', '나루점'] }],
]), { suppliers: ['가상거래처', '시험도매'], places: ['본점', '시험나루', '가상들', '새가로'] });

each('C29 번호 없이 지나간 모델 줄은 못 읽은 줄로 알려요', [
  [`${P1} ${A1}\nUIP17PR-256 블랙\n${B1} ${A2}`, `${A1}[${P1}] | ${A2}[${B1}] | !2:none`],
  [`1. ${P1} ${A1}\n2. UIP17PR-256 블랙 (번호 확인중)\n3. ${B1} ${A2}`, `${A1}[${P1}] | ${A2}[${B1}] | !2:none`],
  // 제목 줄은 아니에요
  [`17프로 입고분\n${P1} ${A1}\n${B1} ${A2}`, `${A1}[${P1}] | ${A2}[${B1}]`],
]);

test('C30 운송장: 네 자리씩 띄어도 뒤의 대수 · 모델과 섞이지 않아요', () => {
  const T = '123456789012';
  for (const [text, want] of [
    [`운송장 1234 5678 9012 3대 보냈습니다\n${P1} ${A1}`, `${A1}[${P1}]`],
    [`송장번호 1234-5678-9012 17프로 256 실버 ${A1}`, `${A1}[${K}]`],
    [`송장번호는 1234-5678-9012 입니다\n${P1} ${A1}`, `${A1}[${P1}]`],
    [`운송장 1234-5678-9012 ${S1}`, `${S1}[]`],
    [`가상택배 1234-5678-9012\n${P1} ${A1}`, `${A1}[${P1}]`],
  ]) {
    const r = P.readStock(text);
    assert.deepEqual([r.tracking, say(r)], [T, want], text);
  }
});

each('C31 대화방 이름에 괄호가 있거나 아주 길어도 머리로 봐요', [
  [`${chat('[가상] 프로폰', '오후 3:12', P1)}\n${chat('[가상] 프로폰', '오후 3:12', A1)}`, `${A1}[${P1}]`],
  [`${chat('프로모바일 가상본점 판매1팀 김가상 대리 (매입 · 개통 · 도매 문의)', '오후 3:12', P1)}\n${chat('프로모바일 가상본점 판매1팀 김가상 대리 (매입 · 개통 · 도매 문의)', '오후 3:12', A1)}`, `${A1}[${P1}]`],
  [`${P1}\n프로폰 오후 3:13\n${A1}`, `${A1}[${P1}]`],
  [`프로폰, [22.12.2026 15:12]\n${P1}\n프로폰, [2026-12-22 오후 3:13]\n${A1}`, `${A1}[${P1}]`], // 텔레그램에서 복사한 글
]);

each('C32 불량 말투: 아니라는 말은 빼고, 위에 적은 불량은 아래 번호의 것', [
  [`${P1} ${A1} 불량 아님\n${P1} ${A2} 불량 없음`, `${A1}[${P1}] | ${A2}[${P1}]`],
  [`${P1} ${A1} 불량이에요`, `${A1}[${P1}] 불량`],
  [`${P1} 불량\n${A1}`, `${A1}[${P1}] 불량`],
  [`불량 2대\n${A1}\n${A2}`, `${A1}[] 불량 | ${A2}[] 불량`],
  // 아래에 번호가 더 없으면 위 번호의 불량이에요. 여럿인데 대수가 안 맞으면 어느 것인지 물어요
  ...['불량', '불량입니다', '이거 불량이에요', '화면 불량', '불량 1대'].map((w) => [`${P1} ${A1}\n${w}`, `${A1}[${P1}] 불량`]),
  [`${P1} ${A1}\n${N} ${S1}\n불량 2대`, `${A1}[${P1}] 불량 | ${S1}[${N}] 불량`],
  ...['불량입니다', '불량 1대', '화면 불량'].map((w) => [`${P1} ${A1}\n${N} ${S1}\n${w}`, `${A1}[${P1}] ?ask | ${S1}[${N}] ?ask`]),
  [`불량\n${P1} ${A1}\n정상\n${N} ${S1}`, `${A1}[${P1}] 불량 | ${S1}[${N}]`],
  // 가운데 적은 말은 바로 위아래 폰을, 맨 위에 적은 말은 아래 폰들을 물어요
  ...['화면 불량', '카메라가 안 나와서 불량이에요'].flatMap((w) => [
    [`${P1} ${A1}\n${B1} ${A2}\n${w}\n${N} ${S1}\n${W} ${S2}`, `${A1}[${P1}] | ${A2}[${B1}] ?ask | ${S1}[${N}] ?ask | ${S2}[${W}]`],
    [`${K}\n${A1}\n${w}\n${N}\n${S1}`, `${A1}[${K}] ?ask | ${S1}[${N}]`],
    [`${w}\n${P1} ${A1}\n${N} ${S1}`, `${A1}[${P1}] ?ask | ${S1}[${N}] ?ask`],
  ]),
  ...['초도불량', '초도불량입니다', '초기불량'].flatMap((w) => [`${P1} ${A1}\n${w}`, `${w}\n${P1} ${A1}`].map((t) => [t, `${A1}[${P1}] 불량`])),
  // 긴 말에 섞인 불량 · 살펴봤다는 말은 이 폰이 불량인지 확실하지 않아서 물어요
  ...['불량 확인했습니다', '화면 불량 확인됐어요', '불량 체크 완료', '초도불량 확인함', '액정에 멍이 있어서 불량입니다', '카메라가 안 나와서 불량이에요', '전원이 안 켜지는 불량폰이에요', '이 폰은 초도불량으로 확인됐습니다', '고객이 불량이라고 하네요',
    '배터리 불량으로 들어온 폰', '불량이라 다시 보냅니다', '외관은 이상 없는데 카메라 불량이에요', '17프로 실버 카메라가 안 나와서 불량이에요', '실버는 화면에 줄이 가서 불량입니다'].flatMap((w) => [`${P1} ${A1}\n${w}`, `${w}\n${P1} ${A1}`].map((t) => [t, `${A1}[${P1}] ?ask`])),
  // 살펴봐 달라는 말 · 아니라는 말은 불량이 아니에요
  ...['초도불량 확인 부탁드립니다', '불량 체크 부탁드려요', '초도불량 확인해주세요', '불량 여부 확인 바랍니다', '불량 확인 필수', '불량 아니에요', '불량 없습니다', '불량 발생 시 연락 부탁드립니다', '불량 있으면 말씀해주세요', '불량 없는 정품입니다', '불량률 낮은 새제품이에요', '불량은 아니고 단순 개봉이에요',
    '불량 문의는 전화 주세요', '불량 나오면 바로 연락 주세요', '혹시 불량이면 말씀 주세요', '불량 접수는 3일 이내로 해주세요', '불량 제품 아닙니다', '중고 아닙니다. 새제품이에요', '초도불량은 제조사로 문의해주세요', '불량 유무 확인 후 입고해주세요'].flatMap((w) => [`${P1} ${A1}\n${w}`, `${w}\n${P1} ${A1}`].map((t) => [t, `${A1}[${P1}]`])),
]);

each('C32 두 대 가운데 한 대만 불량이라고 적었으면 모두 불량으로 하지 않고 물어요', [
  ...['2대 중 1대 불량', '2대중 1대는 불량이에요', '불량 1대 포함', '이중 하나 불량', '불량 포함 2대'].map((s) => [`${K}\n${A1}\n${A2}\n${s}`, `${A1}[${K}] ?ask | ${A2}[${K}] ?ask`]),
  ...['2대(1대 불량)', '2대 중 1대 불량', '불량 1대 포함 2대'].map((s) => [`${K} ${s}\n${A1}\n${A2}\n${N}\n${S1}`, `${A1}[${K}] ?ask | ${A2}[${K}] ?ask | ${S1}[${N}]`]),
  [`총 3대 중 불량 1대\n${K}\n${A1}\n${A2}\n${A3}`, `${A1}[${K}] ?ask | ${A2}[${K}] ?ask | ${A3}[${K}] ?ask`],
  [`${K} ${A1} ${A2} (1대 불량)`, `${A1}[${K}] ?ask | ${A2}[${K}] ?ask`],
  // 모두 불량이면 그대로 불량이에요
  [`${K} 불량 2대\n${A1}\n${A2}`, `${A1}[${K}] 불량 | ${A2}[${K}] 불량`],
  [`${K}\n${A1}\n${A2}\n화면 불량 2대입니다`, `${A1}[${K}] 불량 | ${A2}[${K}] 불량`],
  [`${K} 1대 불량\n${A1}`, `${A1}[${K}] 불량`],
]);

each('C17 없거나 나중에 온다는 모델을 말한 줄은 곁의 번호의 모델이 아니에요', [
  ...['16 128 블랙 없어요', '16 128 블랙은 다음주 입고 예정입니다', '16 128 블랙 품절이에요', '16 128 블랙 단가 올랐어요', '16 128 블랙 문의 왔어요', '16 128 블랙은 내일 와요'].flatMap((s) => [
    [`${s}\n${K}\n${A1}\n${A2}`, `${A1}[${K}] | ${A2}[${K}] | !1:none`],
    [`${K}\n${s}\n${A1}\n${A2}`, `${A1}[${K}] | ${A2}[${K}] | !2:none`],
    [`${s}\n${K}\n${A1}`, `${A1}[${K}] | !1:none`],
    [`${K}\n${A1}\n${A2}\n${s}`, `${A1}[${K}] | ${A2}[${K}] | !4:none`],
    [`${A1}\n${A2}\n${K}\n${s}`, `${A1}[${K}] | ${A2}[${K}] | !4:none`],
  ]),
  // 그 모델 줄뿐이면 번호의 모델이에요
  [`${K} 2대 내일 도착합니다\n${A1}\n${A2}`, `${A1}[${K}] | ${A2}[${K}]`],
  [`${K} 2대 내일 도착합니다\n${A1}\n${A2}\n${N}\n${S1}`, `${A1}[${K}] | ${A2}[${K}] | ${S1}[${N}]`],
  [`${K} 단가 155만\n17프로 256 블랙\n${A1}\n${A2}`, `${A1}[${K}] ?above | ${A2}[17프로 256 블랙] ?above`],
]);

test('C33 혼자 있는 12자리: 상품 바코드 앞자리일 때만 바코드, 모델이 다른 폰에 한 바코드를 붙이지 않아요', () => {
  assert.equal(say(P.readStock(`택배 보냈어요\n123456789012\n${N} ${S1}\n${P1} ${A1}`)), `${S1}[${N}] | ${A1}[${P1}]`);
  assert.equal(say(P.readStock(`${EAN}\n${N} ${S1}\n${P1} ${A1}`)), `${S1}[${N}] 바코드=${EAN} | ${A1}[${P1}]`);
});

test("C34 '총 n대'가 여러 번이면 더해요. 같은 말을 되풀이한 것은 한 번만", () => {
  const said = (t) => P.readStock(t).said;
  assert.equal(said(`SKT 총 2대\n${P1} ${A1}\n${P1} ${A2}\nKT 총 1대\n${B1} ${A3}`), 3);
  assert.equal(said([chat('시험 직원', '오후 3:12', `${P1} ${A1}\n${P1} ${A2}\n총 2대입니다`), chat('가상 점장', '오후 3:20', `${B1} ${A3}\n총 1대입니다`)].join('\n')), 3);
  assert.equal(said(`총 3대\n${P1} ${A1}\n${P1} ${A2}\n총 3대입니다`), 3);
});

each('C23 번호 속의 글자가 대수(9EA…)나 영어 달 이름(…JAN 17)처럼 보여도 번호예요', [
  ...['9EA0IXNGNZ', '21EAU5P7I7', '1PCS5RTYU8', 'E48WY46JAN', 'NHIT5JULIH', 'EUE0NN4MAY'].flatMap((n) => [
    [`${n} 17 프로 256 실버`, `${n}[17 프로 256 실버]`],
    [`17 프로 256 실버 ${n}`, `${n}[17 프로 256 실버]`],
    [`${n} 1대 에어 256`, `${n}[에어 256]`],
    [n, `${n}[]`],
    [`S/N: ${n}`, `${n}[]`],
  ]),
  // SM으로 시작해도 갤럭시 모델 글자가 아니면 번호예요
  ...['SMR631TU3P', 'SME959V7HC'].flatMap((n) => [[`${n} 실버`, `${n}[] 비고=실버`], [`S/N: ${n}`, `${n}[]`], [`${K} ${n}`, `${n}[${K}]`]]),
  ...['SM-S948N_256G', 'SMS948N256G', 'SM-S948NZKAKOO', 'SMA536N5G128', 'SMS948N256BLACK'].map((m) => [`${m} ${S1}`, `${S1}[${m}]`]),
  // 진짜 대수와 날짜는 그대로예요
  [`${K} 3EA\n${A1}\n${A2}\n${A3}`, `${A1}[${K}] | ${A2}[${K}] | ${A3}[${K}]`],
  [`Dec 17, 2026 ${K} ${A1} 1ea`, `${A1}[${K}]`],
]);

each('C34 통신사 · 매장 · 거래처마다 몇 대인지 먼저 적은 글: 대수가 맞으면 차례대로 보고 물어요, 안 맞으면 비워요', [
  [`SKT 2대\nKT 1대\n\n${K}\n${A1}\n${A2}\n${A3}`, `${A1}[${K}] SKT ?above | ${A2}[${K}] SKT ?above | ${A3}[${K}] KT ?above`],
  [`${K}\nSKT 1대\nKT 1대\n${A1}\n${A2}`, `${A1}[${K}] SKT ?above | ${A2}[${K}] KT ?above`],
  [`SKT 2대\nKT 2대\n\n${K}\n${A1}\n${A2}\n${A3}`, `${A1}[${K}] | ${A2}[${K}] | ${A3}[${K}]`],
  [`${K}\n${A1}\n${A2}\n${A3}\nSKT 2대\nKT 1대`, `${A1}[${K}] SKT ?above | ${A2}[${K}] SKT ?above | ${A3}[${K}] KT ?above`],
  [`SKT 1대\n${K} ${A1}\nKT 1대\nLG 1대\n${K} ${A2}\n${K} ${A3}`, `${A1}[${K}] SKT | ${A2}[${K}] KT ?above | ${A3}[${K}] LG U+ ?above`], // 제 번호가 있는 줄은 요약이 아니에요
  [`가상1호점 1대\n시험점 2대\n${K}\n${A1}\n${A2}\n${A3}`, `${A1}[${K}] 매장=가상1호점 ?above | ${A2}[${K}] 매장=시험점 ?above | ${A3}[${K}] 매장=시험점 ?above`],
  [`가상거래처 1대\n시험 도매 1대\n${K}\n${A1}\n${A2}`, `${A1}[${K}] 거래처=가상거래처 ?above | ${A2}[${K}] 거래처=시험 도매 ?above`],
  // 요약 아래에 묶음 머리가 또 있거나, 비어 있는 묶음이면 바로 위의 것이에요
  [`SKT 1대\nKT 2대\n\n[SKT]\n${K}\n${A1}\n[KT]\n${K}\n${A2}\n${A3}`, `${A1}[${K}] SKT | ${A2}[${K}] KT | ${A3}[${K}] KT`],
  [`SKT 1대\nKT 2대\n\nSKT 1대\n${K} ${A1}\nKT 2대\n${K} ${A2}\n${K} ${A3}`, `${A1}[${K}] SKT | ${A2}[${K}] KT | ${A3}[${K}] KT`],
  [`SKT 0대\nKT 2대\n${K}\n${A1}\n${A2}`, `${A1}[${K}] KT | ${A2}[${K}] KT`],
  [`SKT\nKT\n${K}\n${A1}`, `${A1}[${K}] KT`],
  [`SKT 1대\nKT 1대\n\n${K} ${A1} SKT\n${K} ${A2} KT`, `${A1}[${K}] SKT | ${A2}[${K}] KT`],
], { suppliers: ['가상거래처', '시험 도매'], places: ['가상1호점', '시험점'] });

each('C35 · C36 요일이 붙은 날짜, 글자뿐인 열 글자', [
  [`12/22(화) ${P1} ${A1}`, `${A1}[${P1}]`],
  [`${K}\n${A1}\nQWRTYPLKJH`, `${A1}[${K}] | !3:length`],
]);

test('C7 · C8 번호 칸: 기호에 붙은 번호, 종류가 섞인 한 줄', () => {
  assert.deepEqual(P.numbersIn(`1-${S1}\n2-${S2}`), [S1, S2]);
  assert.deepEqual(P.numbersIn(`SN:${A1}`), [A1]);
  assert.deepEqual(P.numbersIn(`${S1}ㅎㅎ`), [S1]);
  assert.equal(P.oneNumber(`${A1}, ${S1}`), null);
});

// ───────── 여러 모양의 시트 ─────────

const T = (...rows) => rows.map((r) => (Array.isArray(r) ? r.join('\t') : r)).join('\n');
const [M, M2, I, I2] = ['SM-S948N_256G', 'SM-S942N_256G', 'UIP17PR-256', 'UIP17-256'];
const [MB, MW] = [`${M} 블랙`, `${M2} 화이트`];
const LO = { suppliers: ['가상거래처', '시험 도매'], places: ['가상1호점', '시험점'] };
const two = `${S1}[${MB}] | ${S2}[${MW}]`;

each('S1 시트: 번호 칸이 빈 줄의 금액은 번호가 아니에요', [
  [T([M, '블랙', S1, '1230400'], [M, '블랙', '', '1230400'], [M, '화이트', S2, '1230400']), `${S1}[${MB}] | ${S2}[${M} 화이트] | !2:none`],
  [T([M, '블랙', '', '1230400']), '!1:none'],
  [T([M, '블랙', '3', '1230400'], ['SM-A175N_128G', '블랙', '5', '330500'], ['SM-F766N_256G', '민트', '2', '1340000']), '!1:none | !2:none | !3:none'],
  [T(['모델명', '색상', '수량', '출고가'], [M, '블랙', '3', '1230400'], [I, '실버', '2', '1550000']), '!2:none | !3:none'],
  [`모델명\n색상\n일련번호\n입고가\n${[I, '실버', A1, '1550000', M, '블랙', S1, '1230400'].join('\n')}`, `${A1}[${P1}] 원가=1550000 | ${S1}[${MB}] 원가=1230400`],
  [T([M, '블랙', S1, '46378'], [M, '블랙', '', '46378']), `${S1}[${MB}] | !2:none`],
  [T(['김가상', '900101', '010-1234-5678', M, '블랙']), '!1:none'],
]);

each('S2 시트: 한 줄만 붙여도 번호와 금액을 갈라요', [
  [T([S1, M, '블랙', '1230400', 'KT']), `${S1}[${MB}] KT`],
  [T([A1, I, '실버', '1550000', 'KT']), `${A1}[${P1}] KT`],
  [T(['2026-12-22', '가상거래처', '1230400', M, '블랙', S1]), `${S1}[${MB}] 거래처=가상거래처`],
  [T([S1, M, '블랙', '1230400'], '', [S2, M2, '화이트', '1120000']), two],
  [[I, '실버', A1, '1550000', M, '블랙', S1, '1230400'].join('\n'), `${A1}[${P1}] | ${S1}[${MB}]`],
  [T([M, '블랙', S1, '1136364']), `${S1}[${MB}] ?money | 1136364[${MB}] ?money`],
], LO);

each('S3 시트: 일곱 자리 칸이 둘이면 금액 · 관리번호 칸을 빼고, 모르겠으면 물어요', [
  [T([M, '블랙', '1089990', S1], [M2, '블랙', '1254550', S2], [M2, '화이트', '1254550', S3]), `${S1}[${MB}] | ${S2}[${M2} 블랙] | ${S3}[${MW}]`],
  [T([`${MB} ${S1}`, '1089990'], [`${MW} ${S2}`, '1254550']), two],
  [T(['2612001', M, '블랙', S1], ['2612002', M2, '화이트', S2]), two],
  [T([M, '블랙', '3237518', S1], [M2, '화이트', '3237526', S2]), `3237518[${MB}] ?money | ${S1}[${MB}] ?money | 3237526[${MW}] ?money | ${S2}[${MW}] ?money`],
]);

each('S3 시트: 우연히 모두 0으로 끝난 번호 칸도 말없이 버리지 않아요(폰 값이라기엔 큰 숫자가 있으면 번호)', [
  [T([M, '블랙', S1, '8069850'], [M2, '화이트', S2, '6267250']), `${S1}[${MB}] ?money | 8069850[${MB}] ?money | ${S2}[${MW}] ?money | 6267250[${MW}] ?money`],
  [T([M, '블랙', S1, '1155000'], [M2, '화이트', S2, '1797400']), two], [T([M, '블랙', '8069850'], [M2, '화이트', '6267250']), `8069850[${MB}] | 6267250[${MW}]`],
  [T([M, '블랙', '3295140', M2, '화이트', S1], [I, '실버', A1, '', '', ''], [M, '블랙', '1245610', '', '', '']), `3295140[${MB}] | ${S1}[${MW}] | ${A1}[${P1}] | 1245610[${MB}]`],
  // 나란한 표의 한쪽 번호가 모두 0으로 끝났어도, 모델에서 떨어진 자리가 다른 쪽 번호 칸과 같으면 번호로 읽고 물어요
  [T([M, '블랙', '3295140', M2, '화이트', S1], [M, '블랙', '1245610', '', '', '']), `3295140[${MB}] ?money | ${S1}[${MW}] | 1245610[${MB}] ?money`],
  [T([M2, '화이트', S1, '', M, '블랙', '3295140'], ['', '', '', '', M, '블랙', '1245610']), `${S1}[${MW}] | 3295140[${MB}] ?money | 1245610[${MB}] ?money`],
  [T([M, '블랙', '1155000', M2, '화이트', S1]), `1155000[${MB}] ?money | ${S1}[${MW}]`],
  [T([M, '블랙', S1, '1155450', M2, '화이트', S2, '1023670'], [M, '블랙', S3, '1255450', M2, '화이트', '2345678', '1023660']), `${S1}[${MB}] | ${S2}[${MW}] | ${S3}[${MB}] | 2345678[${MW}]`],
]);

test('S4 시트: 번호 칸 이름이 무엇이든 그 칸에서 읽고, 출고가는 폰이 아니에요', () => {
  for (const h of ['번호', 'IMEI/일련번호', '일련번호 뒤7자리', '일련번호7자리', '일련번호(뒤 7자리)', '휴대폰 일련번호', '입고일련번호', '제조번호', '고유번호', '식별번호', '바코드', 'S/N', '기기번호']) {
    assert.equal(say(P.readStock(T(['모델명', '색상', h, '출고가'], [M, '블랙', S1, '1230400'], [M2, '화이트', S2, '1120000']))), two, h);
  }
  assert.equal(say(P.readStock(T(['모델명', '색상', '번호', '출고가'], [I, '실버', A1, '1230400']))), `${A1}[${P1}]`);
  assert.equal(say(P.readStock(T(['일련번호', '모델명', '색상', 'S/N'], ['1', I, '실버', A1], ['2', M, '블랙', S1]))), `${A1}[${P1}] | ${S1}[${MB}]`);
});

each('S5 시트: 번호가 옆 칸으로 여러 개 있으면 모두 읽어요', [
  [T([P1, A1, A2, A3], [B1, A4, A5, '']), `${A1}[${P1}] | ${A2}[${P1}] | ${A3}[${P1}] | ${A4}[${B1}] | ${A5}[${B1}]`],
  [T([M, '블랙', S1, S2, S3], [M2, '화이트', '2223344', '3334455', '']), `${[S1, S2, S3].map((n) => `${n}[${MB}] ?money`).join(' | ')} | 2223344[${MW}] ?money | 3334455[${MW}] ?money`],
  [T(['모델명', '색상', '일련번호', '일련번호', '일련번호'], [M, '블랙', S1, S2, S3], [M2, '화이트', '2223344', '3334455', '']), `${S1}[${MB}] | ${S2}[${MB}] | ${S3}[${MB}] | 2223344[${MW}] | 3334455[${MW}]`],
  [T([S1, S2], [S3, '2223344']), `${S1}[] ?money | ${S2}[] ?money | ${S3}[] ?money | 2223344[] ?money`],
  [T([A1, S1], [A2, S2]), `${A1}[] | ${S1}[] ?money | ${A2}[] | ${S2}[] ?money`],
  [T(['SKT', 'KT', 'LGU+'], [S1, S2, S3]), `${S1}[] SKT | ${S2}[] KT | ${S3}[] LG U+`],
  [T(['모델명', 'SKT', 'KT'], [MB, S1, S2]), `${S1}[${MB}] SKT | ${S2}[${MB}] KT`],
]);

each('S5 시트: 번호 칸 이름을 합쳐 적어 옆 칸 이름이 비어 있어도 그 칸들의 번호까지 읽어요', [
  [T(['모델명', '색상', '일련번호', '', ''], [M, '블랙', S1, S2, ''], [I, '실버', A1, A2, A3]), `${S1}[${MB}] | ${S2}[${MB}] | ${A1}[${P1}] | ${A2}[${P1}] | ${A3}[${P1}]`],
  [T(['모델명', '색상', '일련번호', ''], [M, '블랙', S1, '']), `${S1}[${MB}]`],
  // 이름 없는 옆 칸이 금액 · 메모면 번호가 아니에요
  [T(['모델명', '색상', '일련번호', ''], [M, '블랙', S1, '1155000'], [M2, '화이트', S2, '1230400']), two], [T(['모델명', '색상', '일련번호', ''], [M, '블랙', S1, '급함']), `${S1}[${MB}] 비고=급함`],
  [T(['모델명', '색상', '일련번호', '', '입고가'], [M, '블랙', S1, '', '1155000']), `${S1}[${MB}] 원가=1155000`],
]);

each('S7 시트: 맨 위가 모델 이름이면 그 열의 번호가 모두 0으로 끝나도 번호예요', [
  [T([N, 'S26 256 화이트', P1], [S1, '5693070', A1], [S2, '9482890', A2]), `${S1}[${N}] | 5693070[S26 256 화이트] | ${A1}[${P1}] | ${S2}[${N}] | 9482890[S26 256 화이트] | ${A2}[${P1}]`],
  // 통신사마다 금액을 적은 표는 폰이 아니에요
  [T(['모델명', 'SKT', 'KT'], [M, '1155000', '1230400'], [M2, '1550000', '1797400']), '!2:none | !3:none'],
]);

each('S6 시트: 나란히 놓인 두 표는 저마다의 모델로 읽어요', [
  [T(['모델명', '색상', '일련번호', '', '모델명', '색상', '일련번호'], [I, '실버', A1, '', M, '블랙', S1], [I2, '블랙', A2, '', M2, '화이트', S2]), `${A1}[${P1}] | ${S1}[${MB}] | ${A2}[${B1}] | ${S2}[${MW}]`],
  [T([I, '실버', A1, '', M, '블랙', S1], [I2, '블랙', A2, '', M2, '화이트', S2]), `${A1}[${P1}] | ${S1}[${MB}] | ${A2}[${B1}] | ${S2}[${MW}]`],
  [T(['모델명', '색상', '일련번호', '', '모델명', '색상', '일련번호'], [I, '실버', A1, '', M, '블랙', S1], ['', '', '', '', M2, '화이트', S2]), `${A1}[${P1}] | ${S1}[${MB}] | ${S2}[${MW}]`],
]);

// 모퉁이 칸의 이름(구분 · 매장 · 통신사)은 세로로 적힌 것의 이름일 수도, 가로로 적힌 것의 이름일 수도 있어요
each('S7 시트: 모델과 매장 · 통신사를 가로세로로 적은 표는 모퉁이에 무엇이 적혔든 읽어요', ['', '모델', '구분', '매장', '통신사', '거래처', '위치', '이름', '비고', '순번', '재고현황'].flatMap((top) => [
  [T([top, '가상1호점', '시험점'], [K, A1, A2], [N, S1, S2]), `${A1}[${K}] 매장=가상1호점 | ${A2}[${K}] 매장=시험점 | ${S1}[${N}] 매장=가상1호점 | ${S2}[${N}] 매장=시험점`],
  [T([top, 'SKT', 'KT'], [K, A1, A2], [N, S1, S2]), `${A1}[${K}] SKT | ${A2}[${K}] KT | ${S1}[${N}] SKT | ${S2}[${N}] KT`],
  [T([top, K, N], ['가상1호점', A1, S1], ['시험점', A2, S2]), `${A1}[${K}] 매장=가상1호점 | ${S1}[${N}] 매장=가상1호점 | ${A2}[${K}] 매장=시험점 | ${S2}[${N}] 매장=시험점`],
]).concat([[T(['거래처', '가상거래처'], [K, N], [A1, S1], [A2, S2]), [`${A1}[${K}]`, `${S1}[${N}]`, `${A2}[${K}]`, `${S2}[${N}]`].map((x) => `${x} 거래처=가상거래처`).join(' | ')]]), LO);

each('S7 시트: 맨 윗줄이 모델 · 매장 이름이면 그 열 번호의 것', [
  [T([N, '아이폰17 프로 256 실버', 'S26 256 화이트'], [S1, A1, S2], ['2223344', A2, '3334455']), `${S1}[${N}] | ${A1}[아이폰17 프로 256 실버] | ${S2}[S26 256 화이트] | 2223344[${N}] | ${A2}[아이폰17 프로 256 실버] | 3334455[S26 256 화이트]`],
  [T([N, 'S26 256 화이트'], [S1, S2], ['2223344', '3334455']), `${S1}[${N}] | ${S2}[S26 256 화이트] | 2223344[${N}] | 3334455[S26 256 화이트]`],
  [T(['아이폰', '갤럭시'], [A1, S1], [A2, S2]), `${A1}[] | ${S1}[] | ${A2}[] | ${S2}[]`],
  [T(['모델명', '색상', '가상1호점', '시험점'], [M, '블랙', S1, S2], [M2, '화이트', S3, '']), `${S1}[${MB}] 매장=가상1호점 | ${S2}[${MB}] 매장=시험점 | ${S3}[${MW}] 매장=가상1호점`],
], LO);

each('S8 시트: 이미 팔린 폰은 넣지 않고 알리거나 물어요', [
  [T(['모델명', '색상', '일련번호', '상태'], [I, '실버', A1, '재고'], [I, '실버', A2, '판매'], [M, '블랙', S1, '개통완료'], [M, '블랙', S2, '불량']), `${A1}[${P1}] | ${S2}[${MB}] 불량 | !3:out | !4:out`],
  [T(['입고일', '모델명', '색상', '일련번호', '판매일'], ['2026-12-01', I, '실버', A1, ''], ['2026-12-01', I, '실버', A2, '2026-12-15']), `${A1}[${P1}] | !3:out`],
  [T(['모델명', '색상', '일련번호', '개통일', '고객명'], [I, '실버', A1, '', ''], [I, '실버', A2, '2026-12-15', '김가상']), `${A1}[${P1}] | !3:out`],
  [T(['구분', '모델명', '색상', '일련번호'], ['입고', I, '실버', A1], ['판매', I, '실버', A2], ['반품', M, '블랙', S1]), `${A1}[${P1}] | !3:out | !4:out`],
  [T([I, '실버', A1, '재고'], [I, '실버', A2, '판매'], [M, '블랙', S1, '개통완료']), `${A1}[${P1}] | ${A2}[${P1}] ?ask | ${S1}[${MB}] ?ask`],
  [T('[입고]', ['모델명', '색상', '일련번호'], [I, '실버', A1], '', '[판매]', ['모델명', '색상', '일련번호', '고객명'], [I, '실버', A2, '김가상']), `${A1}[${P1}] | ${A2}[${P1}] ?ask`],
]);

each('S8 시트: 판매여부 · 개통 칸에 표시(O · TRUE · 날짜)가 있는 폰도 이미 나간 폰이에요', [
  ...['판매여부', '개통', '개통여부', '판매완료', '반품여부'].flatMap((h) => [['O', 'X'], ['TRUE', 'FALSE'], ['Y', 'N'], ['완료', ''], ['개통', '미개통'], ['2026-12-20', '-'], ['12/20', '']]
    .map(([yes, no]) => [T(['모델명', '색상', '일련번호', h], [I, '실버', A1, no], [M, '블랙', S1, yes]), `${A1}[${P1}] | !3:out`])),
  // 표시가 아닌 글은 전처럼 통신사 · 비고예요
  [T(['모델명', '색상', '일련번호', '개통'], [I, '실버', A1, 'KT'], [M, '블랙', S1, '내일']), `${A1}[${P1}] KT | ${S1}[${MB}] 비고=내일`],
  [T(['모델명', '색상', '일련번호', '판매일'], [I, '실버', A1, '-'], [M, '블랙', S1, '12/20']), `${A1}[${P1}] | !3:out`],
]);

each('S8 시트: 상태 칸의 교환 · 보류는 묻고, 모르는 상태는 비고에 남겨요(폰클의 입고 · 출고 · 회수는 그대로)', [
  [T(['모델명', '색상', '일련번호', '상태'], [I, '실버', A1, '교환'], [I, '실버', A2, '보류'], [M, '블랙', S1, '예약'], [M2, '화이트', S2, '회수']), `${A1}[${P1}] ?ask | ${A2}[${P1}] ?ask | ${S1}[${MB}] 비고=예약 | ${S2}[${MW}]`],
  ...['재고', '정상', '입고', '판매중', '판매취소', '판매대기', '판매예정'].map((w) => [T(['모델명', '색상', '일련번호', '상태'], [I, '실버', A1, w], [M, '블랙', S1, '']), `${A1}[${P1}] | ${S1}[${MB}]`]),
  // 아직 개통 안 한 폰은 나간 폰이 아니에요
  ...['개통대기', '개통예정', '개통전'].map((w) => [T(['모델명', '색상', '일련번호', '상태'], [I, '실버', A1, w], [M, '블랙', S1, '개통완료']), `${A1}[${P1}] 비고=${w} | !3:out`]),
]);

each('S9 시트: 합계 줄은 번호도 못 읽은 줄도 아니에요', [
  [T([M, '블랙', S1, '1250000'], [M2, '화이트', S2, '1120000'], ['합계', '', '', '2370000']), two],
  [T([M, '블랙', S1, '1230400'], [M2, '화이트', S2, '1120000'], ['합계', '', '', '2350400']), two],
  [T([M, '블랙', S1], [M2, '화이트', S2], ['합계', '2', '2370000']), two],
  [T(['모델명', '색상', '일련번호', '입고가'], [I, '실버', A1, '1550000'], ['총 1대', '', '', '1550000'], ['총합계', '', '', '1550000'], ['TOTAL', '', '', '1550000'], ['합 계', '', '', '1550000'], ['소계', '1', '', '1550000'], ['', '총액', '', '1550000'], ['계', '', '', '1550000']), `${A1}[${P1}] 원가=1550000`],
]);

each('S10 시트: 합친 거래처 · 통신사 · 매장 칸은 위 줄 것으로 보고 물어요', [
  [T(['입고처', '통신사', '매장', '모델명', '색상', '일련번호'], ['가상거래처', 'KT', '가상1호점', I, '실버', A1], ['', '', '', I, '실버', A2], ['시험 도매', 'SKT', '가상1호점', M, '블랙', S1], ['', '', '', M, '블랙', S2]),
    `${A1}[${P1}] KT 거래처=가상거래처 매장=가상1호점 | ${A2}[${P1}] KT 거래처=가상거래처 매장=가상1호점 ?above | ${S1}[${MB}] SKT 거래처=시험 도매 매장=가상1호점 | ${S2}[${MB}] SKT 거래처=시험 도매 매장=가상1호점 ?above`],
  [T(['가상거래처', 'KT', I, '실버', A1], ['', '', '', '', A2], ['시험 도매', 'SKT', M, '블랙', S1], ['', '', '', '', S2]),
    `${A1}[${P1}] KT 거래처=가상거래처 | ${A2}[${P1}] KT 거래처=가상거래처 ?above | ${S1}[${MB}] SKT 거래처=시험 도매 | ${S2}[${MB}] SKT 거래처=시험 도매 ?above`],
  // 줄마다 값을 적는 칸이면 빈 칸은 그냥 빈 칸이에요
  [T(['모델명', '색상', '일련번호', '통신사'], [I, '실버', A1, 'KT'], [I, '실버', A2, 'KT'], [M, '블랙', S1, '']), `${A1}[${P1}] KT | ${A2}[${P1}] KT | ${S1}[${MB}]`],
], LO);

each('S11 시트: 합친 색 · 용량 칸은 바로 위 것이에요', [
  [T(['모델명', '색상', '일련번호'], [M, '블랙', S1], ['', '', S2], ['', '화이트', S3], ['', '', '2223344']), `${S1}[${MB}] | ${S2}[${MB}] ?above | ${S3}[${M} 화이트] ?above | 2223344[${M} 화이트] ?above`],
  [T([M, '블랙', S1], ['', '화이트', S3], ['', '', '2223344']), `${S1}[${MB}] | ${S3}[${M} 화이트] ?above | 2223344[${M} 화이트] ?above`],
  [T(['모델명', '용량', '색상', '일련번호'], ['아이폰 17 프로', '256G', '실버', A1], ['', '512G', '실버', A2], ['', '', '블랙', A3]), `${A1}[아이폰 17 프로 256G 실버] | ${A2}[아이폰 17 프로 512G 실버] ?above | ${A3}[아이폰 17 프로 512G 블랙] ?above`],
  [`${MB} ${S1}\n화이트 ${S3}\n2223344`, `${S1}[${MB}] | ${S3}[${M} 화이트] ?above | 2223344[${M} 화이트] ?above`],
]);

each('S12 시트: 옛 통신사 이름도 알아보고, 모르는 통신사 글은 비고에 남겨요', [
  [T(['통신사', '모델명', '색상', '일련번호'], ['LGT', I, '실버', A1], ['LG U플러스', M, '블랙', S1], ['오픈', M, '블랙', S2]), `${A1}[${P1}] LG U+ | ${S1}[${MB}] LG U+ | ${S2}[${MB}] 비고=오픈`],
  [T(['LGT', I, '실버', A1]), `${A1}[${P1}] LG U+`],
  [T(['LG플러스', I, '실버', A1]), `${A1}[${P1}] LG U+`],
]);

each('S13 시트: 거래처 · 통신사가 표 아래에 있으면 그 표의 것', [
  [T(['모델명', '색상', '일련번호'], [I, '실버', A1], '거래처: 가상거래처', '', ['모델명', '색상', '일련번호'], [M, '블랙', S1], '거래처: 시험 도매'), `${A1}[${P1}] 거래처=가상거래처 | ${S1}[${MB}] 거래처=시험 도매`],
  [['모델명', '색상', '일련번호', '통신사', I, '실버', A1, 'SKT', M, '블랙', S1, 'KT'].join('\n'), `${A1}[${P1}] SKT | ${S1}[${MB}] KT`],
], LO);

each('S14 이름표로 시작하는 한 줄에 폰이 있어도 읽어요', [
  // 표 위에 거래처 말고 입고일 · 담당 같은 줄이 섞여 있어도요
  ...[[['입고일', '2026-12-22']], [['담당', '김시험']], [['출고일', '12/22'], ['연락처', '010-1234-5678'], ['비고', '확인 부탁드립니다']]].flatMap((more) => [[['거래처', '가상거래처'], ...more], [...more, ['거래처', '가상거래처']], [[...more.flat(), '거래처', '가상거래처']]].map((info) => [
    [...info.map((r) => T(r)), '', T(['모델', '일련번호'], [K, A1], [K, A2])].join('\n'), `${A1}[${K}] 거래처=가상거래처 | ${A2}[${K}] 거래처=가상거래처`])),
  [T(['거래처', '가상거래처'], ['통신사', 'KT'], ['매장', '시험점'], ['입고일', '2026-12-22'], ['NO', '품명', 'S/N', '단가'], ['1', K, A1, '1,550,000']), `${A1}[${K}] KT 거래처=가상거래처 매장=시험점 원가=1550000`],
  [T(['거래처', '가상거래처'], ['입고일', '2026-12-22'], [K, A1], [K, A2]), `${A1}[${K}] 거래처=가상거래처 | ${A2}[${K}] 거래처=가상거래처`],
  [`거래처: 가상거래처 ${P1} ${A1}`, `${A1}[${P1}] 거래처=가상거래처`],
  [`거래처 : 가상거래처 / 모델 : ${I} / 색상 : 실버 / 일련번호 : ${A1}`, `${A1}[${P1}] 거래처=가상거래처`],
  [T(['거래처: 가상거래처', `모델명: ${I}`, '색상: 실버', `일련번호: ${A1}`]), `${A1}[${P1}] 거래처=가상거래처`],
  [T(['통신사: SKT', I, '실버', A1]), `${A1}[${P1}] SKT`],
  [T(['매장: 시험점', M, '블랙', S1]), `${S1}[${MB}] 매장=시험점`],
  [`거래처: 가상거래처 / 통신사: SKT\n${P1} ${A1}`, `${A1}[${P1}] SKT 거래처=가상거래처`],
  [T(['거래처 : 가상거래처', '', '통신사 : SKT', ''], ['모델명', '색상', '일련번호'], [I, '실버', A1]), `${A1}[${P1}] SKT 거래처=가상거래처`],
], LO);

each('S14 시트: 표마다 · 줄 사이에 적은 거래처는 그 아래(맨 아래면 그 위) 폰의 것이에요', [
  [T(['거래처', '가상거래처'], ['모델', '일련번호'], [K, A1], ['거래처', '시험 도매'], ['모델', '일련번호'], [N, S1]), `${A1}[${K}] 거래처=가상거래처 | ${S1}[${N}] 거래처=시험 도매`],
  [T(['거래처', '가상거래처'], ['입고일', '2026-12-22'], ['모델', '일련번호'], [K, A1], ['거래처', '시험 도매'], ['입고일', '2026-12-22'], ['모델', '일련번호'], [N, S1]), `${A1}[${K}] 거래처=가상거래처 | ${S1}[${N}] 거래처=시험 도매`],
  [T(['모델', '일련번호'], ['거래처', '가상거래처'], [K, A1], ['거래처', '시험 도매'], [N, S1]), `${A1}[${K}] 거래처=가상거래처 | ${S1}[${N}] 거래처=시험 도매`],
  [T(['거래처', '가상거래처'], [K, A1], ['거래처', '시험 도매'], [N, S1]), `${A1}[${K}] 거래처=가상거래처 | ${S1}[${N}] 거래처=시험 도매`],
  [T(['모델', '일련번호'], [K, A1], [K, A2], ['입고일', '2026-12-22'], ['거래처', '가상거래처']), `${A1}[${K}] 거래처=가상거래처 | ${A2}[${K}] 거래처=가상거래처`],
  // 목록에 없는 거래처, 모르는 이름의 칸(작성일), 제목 옆, '거래처:'로 적은 칸도요
  [T(['거래처', '가상모바일'], ['담당', '김시험'], ['모델', '일련번호'], [K, A1]), `${A1}[${K}] 거래처=가상모바일`],
  [T(['거래처', '가상모바일'], ['1', K, A1], ['2', K, A2]), `${A1}[${K}] 거래처=가상모바일 | ${A2}[${K}] 거래처=가상모바일`],
  [T(['작성일', '2026-12-22', '거래처', '가상거래처'], ['모델', '일련번호'], [K, A1]), `${A1}[${K}] 거래처=가상거래처`],
  [T(['입고 리스트', '', '거래처', '가상거래처'], ['모델', '일련번호'], [K, A1]), `${A1}[${K}] 거래처=가상거래처`],
  [T(['거래처:', '가상거래처', '입고일:', '2026-12-22'], ['모델', '일련번호'], [K, A1]), `${A1}[${K}] 거래처=가상거래처`],
  // 어느 것인지 모르는 줄(값이 여럿인 요약표)과, 이름을 모르는 머리줄은 이름표가 아니에요
  [T(['통신사', 'SKT', 'KT'], ['수량', '1', '1'], '', ['모델', '일련번호'], [K, A1]), `${A1}[${K}]`],
  [T(['매장', '가상1호점', '시험점'], ['수량', '1', '1'], '', ['모델', '일련번호'], [K, A1]), `${A1}[${K}]`],
  [T(['거래처', '-'], ['모델', '일련번호'], [K, A1]), `${A1}[${K}]`],
  [T(['거래처', '기계', '매장', '씨리얼'], ['가상모바일', K, '본점', A1]), `${A1}[${K}] 비고=가상모바일 본점 | !1:none`],
], LO);

each('S14 시트: 첫 칸이 매장 · 창고 · 통신사라는 말인 줄도 폰이면 안 빠뜨려요', [
  [T(['매장', K, A1], ['매장', K, A2], ['창고', N, S1]), `${A1}[${K}] 비고=매장 | ${A2}[${K}] 비고=매장 | ${S1}[${N}] 비고=창고`],
  [T(['매장', K, A1]), `${A1}[${K}] 비고=매장`],
  [T(['창고', A1], ['창고', A2]), `${A1}[] 비고=창고 | ${A2}[] 비고=창고`],
  [T(['통신사', A1]), `${A1}[]`],
  [`${T(['매장', K])}\n${A1}\n${A2}`, `${A1}[${K}] | ${A2}[${K}]`],
  [T(['위치', '모델', '일련번호'], ['매장', K, A1], ['창고', N, S1]), `${A1}[${K}] 매장=매장 | ${S1}[${N}] 매장=창고`],
  // 칸 이름 같은 말이 둘이어도(단말기 · 창고) 번호가 적힌 줄은 머리줄이 아니에요
  [T(['단말기', A1, '창고'], ['단말기', A2, '창고']), `${A1}[] 비고=창고 | ${A2}[] 비고=창고`],
  [T(['단말기', K, A1, '창고'], ['단말기', N, S1, '매장']), `${A1}[${K}] 비고=창고 | ${S1}[${N}] 비고=매장`],
  [T(['구분', '일련번호', '위치'], ['단말기', A1, '창고'], ['단말기', A2, '매장']), `${A1}[] 매장=창고 | ${A2}[] 매장=매장`],
], LO);

each('S5 시트: 번호가 다른 이름의 칸에만 적힌 줄도 말없이 안 지나가요', [
  ...['비고', '매장', '거래처', '입고일', '입고가', '색상'].map((h) => [T(['모델', '일련번호', h], [K, A1, ''], ['', '', A2]), `${A1}[${K}] | !3:none`]),
  [T(['순번', '모델', '일련번호'], ['1', K, A1], [A2, '', '']), `${A1}[${K}] | !3:none`],
  [T(['담당', '모델', '일련번호'], ['김시험', K, A1], [A2, '', '']), `${A1}[${K}] | !3:none`],
]);

each('S2 시트: 칸마다 이름표를 적은 표(17프로 | 일련번호 | QW3…)도 읽어요', [
  ...['일련번호', 'S/N', 'SN', '시리얼'].map((h) => [T([K, h, A1, '1,550,000'], [N, h, S1, '1,230,400']), `${A1}[${K}] | ${S1}[${N}]`]),
  [T([N, '일련번호 1234500', '1230400'], [N, '일련번호 7654300', '1230400']), `1234500[${N}] | 7654300[${N}]`],
]);

each('S21 시트: 모델이 구분 · 비고 칸에 적혔어도 모델이에요', [
  ...['구분', '비고', '종류', '메모', '이름 없는 칸'].flatMap((h) => [
    [T([h, '일련번호'], [K, A1], [N, S1]), `${A1}[${K}] | ${S1}[${N}]`],
    [T(['일련번호', h], [A1, K], [S1, N]), `${A1}[${K}] | ${S1}[${N}]`],
  ]),
  [T(['모델', '일련번호', '비고'], [K, A1, '17프로 케이스 증정'], [N, S1, '']), `${A1}[${K}] 비고=17프로 케이스 증정 | ${S1}[${N}]`],
]);

each('S21 시트: 보내는 매장 칸은 폰의 매장이 아니에요', [
  [T(['보내는 매장', '받는 매장', '모델', '일련번호'], ['가상1호점', '시험점', K, A1]), `${A1}[${K}] 매장=시험점 비고=가상1호점`],
  [T(['받는 매장', '보내는 매장', '모델', '일련번호'], ['시험점', '가상1호점', K, A1]), `${A1}[${K}] 매장=시험점 비고=가상1호점`],
  [T(['보낸 매장', '모델', '일련번호'], ['가상1호점', K, A1], ['시험점', K, A2]), `${A1}[${K}] 비고=가상1호점 | ${A2}[${K}] 비고=시험점`],
  [T(['모델', '일련번호', '지점명칭'], [K, A1, '가상1호점']), `${A1}[${K}] 매장=가상1호점`],
], LO);

each('S21 시트: 모델 · 색 칸에 같이 적은 폰의 상태(중고 · 전시품)는 이름이 아니라 비고예요', [
  [T(['모델명', '색상', '일련번호'], ['17프로 256 중고', '실버', A1], ['17프로 256', '실버 (전시품)', A2]), `${A1}[${K}] 비고=중고 | ${A2}[${K}] 비고=전시품`],
  [T(['모델명', '일련번호'], [`${K} 박스 없음`, A1], ['17프로 256 가상색', A2]), `${A1}[${K}] 비고=박스 없음 | ${A2}[17프로 256 가상색]`],
  [T(['17프로 256 리퍼', '실버', A1], ['17프로 256', '실버', A2]), `${A1}[${K}] 비고=리퍼 | ${A2}[${K}]`],
]);

each('S16 시트: 거래처 · 매장에 같이 적은 전화는 그 이름에 안 남아요', [
  ...['가상거래처 010-1234-5678', '가상거래처(010-1234-5678)', '가상거래처 (010-1234-5678)', '010-1234-5678 가상거래처'].flatMap((v) => [
    [T(['모델', '일련번호', '거래처'], [K, A1, v]), `${A1}[${K}] 거래처=가상거래처`],
    [T(['거래처', v], ['모델', '일련번호'], [K, A1]), `${A1}[${K}] 거래처=가상거래처`],
    [T(['모델', '일련번호', '매장'], [K, A1, v.replace('가상거래처', '시험점')]), `${A1}[${K}] 매장=시험점`],
  ]),
], LO);

each('C13 번호를 바꿨다는 글은 화살표에서 줄을 바꾸거나 시트의 두 칸(변경전 | 변경후)으로 적어도 둘 다 물어요', [
  ...[`${A1} \u2192\n${A2}`, `${A1} ->\n${A2}`, `${A1}\u2192\n\n${A2}`, `${A1} \u25b6\n${A2}`, `${A1} 불량 \u2192\n${A2}`].map((s) => [`${K}\n${s}`, `${A1}[${K}]${s.includes('불량') ? ' 불량' : ''} ?ask | ${A2}[${K}] ?ask`]),
  [`${K} ${A1} \u2192\n${A2}\n${K} ${A3}`, `${A1}[${K}] ?ask | ${A2}[${K}] ?above,ask | ${A3}[${K}]`],
  ...['\u25b6', '\u25b6\ufe0f', '\u25ba', '\u2194', '\u21d4', '\u21c4', '\u21d2'].flatMap((w) => [`${A1} ${w} ${A2}`, `${A1}${w}${A2}`]).map((s) => [`${K}\n${s}`, `${A1}[${K}] ?ask | ${A2}[${K}] ?ask`]),
  [`${N}\n${S1} \u25b6 ${S2}`, `${S1}[${N}] ?ask | ${S2}[${N}] ?ask`],
  ...[['변경전', '변경후'], ['변경 전', '변경 후'], ['교환전', '교환후'], ['기존', '신규'], ['기존 일련번호', '신규 일련번호'], ['일련번호(변경전)', '일련번호(변경후)'], ['일련번호', '변경 일련번호'], ['기존번호', '새번호']]
    .map(([a, b]) => [T(['모델', a, b], [K, A1, A2], [K, A3, '']), `${A1}[${K}] ?ask | ${A2}[${K}] ?ask | ${A3}[${K}]`]),
  [T(['모델', '변경전', '변경후', '비고'], [N, S1, S2, '급함']), `${S1}[${N}] 비고=급함 ?ask | ${S2}[${N}] 비고=급함 ?ask`],
  ...['\u2192', '=>', '>', '\u25b6'].flatMap((w) => [T([K, A1, w, A2]), T(['모델', '일련번호', '', '일련번호'], [K, A1, w, A2])]).map((t) => [t, `${A1}[${K}] ?ask | ${A2}[${K}] ?ask`]),
  // 화살표만 한 줄에, 다음 줄 맨 앞에, 옆 칸의 번호에 붙여 적은 것
  ...[`${A1}\n\u2192\n${A2}`, `${A1}\n->\n${A2}`, `${A1}\n\u2193\n${A2}`, `${A1}\n\u2192 ${A2}`, `${A1}\n=> ${A2}`].map((s) => [`${K}\n${s}\n${A3}`, `${A1}[${K}] ?ask | ${A2}[${K}] ?ask | ${A3}[${K}]`]),
  ...[[`${A1} \u2192`, A2], [A1, `\u2192 ${A2}`]].map(([a, b]) => [T([K, a, b]), `${A1}[${K}] ?ask | ${A2}[${K}] ?ask`]),
  // 제목 줄이 칸으로 들어온 시트와, 두 줄로 적은 글
  [T(['가상거래처', '', ''], ['모델', '변경전', '변경후'], [K, A1, A2]), `${A1}[${K}] 거래처=가상거래처 ?ask | ${A2}[${K}] 거래처=가상거래처 ?ask`, { suppliers: ['가상거래처'] }],
  [T(['변경전 모델', '변경전 일련번호', '변경후 모델', '변경후 일련번호'], [K, A1, P1, A2]), `${A1}[${K}] ?ask | ${A2}[${P1}] ?ask`],
  ...[['변경전', '변경후'], ['변경 전:', '변경 후:'], ['- 변경전', '- 변경후']].map(([a, b]) => [`${K}\n${a} ${A1}\n${b} ${A2}\n\n${P1} ${A3}`, `${A1}[${K}] 비고=${a.replace(/[-:]\s?/, '')} ?ask | ${A2}[${K}] 비고=${b.replace(/[-:]\s?/, '')} ?ask | ${A3}[${P1}]`]),
  // 모델 · 매장에 붙은 화살표와 글머리의 세모, 구분 칸의 '신규 · 기존', 값이 바뀐 칸은 아니에요
  [`${K}\n\u2192 ${A1}\n\u2192 ${A2}`, `${A1}[${K}] | ${A2}[${K}]`], [`\u2192 ${K} ${A1}\n\u2192 ${K} ${A2}`, `${A1}[${K}] | ${A2}[${K}]`], [`${K} \u2193\n${A1}\n${A2}`, `${A1}[${K}] | ${A2}[${K}]`],
  [`${K} ${A1}\n\u2192 ${A2} ${P1}`, `${A1}[${K}] | ${A2}[${P1}]`],
  // 줄마다 붙은 화살표(글머리, 보낼 곳을 아직 안 적은 것)도 아니에요
  ...[`${A1} \u2192\n${A2} \u2192\n${A3} \u2192`, `${A1} \u25b6\n${A2} \u25b6\n${A3}`, `${A1}\n\u2192 ${A2}\n\u2192 ${A3}`].map((s) => [`${K}\n${s}`, `${A1}[${K}] | ${A2}[${K}] | ${A3}[${K}]`]),
  ...['UIP17PR-256 실버', 'S26ULTRA 256 블랙', 'IPHONE17PRO 256 실버'].flatMap((m) => ['\u2192\n', '\u2193\n', '\u2192 '].map((w) => [`${N} ${S1}\n${w}${m}\n${m.startsWith('S') ? S2 : A1}`, `${S1}[${N}] | ${m.startsWith('S') ? S2 : A1}[${m}]`])),
  [`${K} ${A1}\n\u2192 시험점\n${K} ${A2}\n\u2192 본점`, `${A1}[${K}] 매장=시험점 | ${A2}[${K}] 매장=본점`, { places: ['본점', '시험점'] }],
  [`${N} \u25b6${S1} \u25b6${S2}`, `${S1}[${N}] | ${S2}[${N}]`], [`${N}\n\u25b6 ${S1} \u25b6 ${S2}`, `${S1}[${N}] | ${S2}[${N}]`], [`${N} \u25b7 ${S1} \u25b7 ${S2}`, `${S1}[${N}] | ${S2}[${N}]`],
  [T(['모델', '일련번호', '변경전 요금제', '변경후 요금제'], [K, A1, '1234567', '7654321']), `${A1}[${K}]`], [T(['모델', '일련번호', '이전 일련번호'], [K, A1, A2]), `${A1}[${K}]`],
  [`${K} \u2192\n${A1}\n${A2}`, `${A1}[${K}] | ${A2}[${K}]`], [`\u25b6 ${K} ${A1}\n\u25b6 ${K} ${A2}`, `${A1}[${K}] | ${A2}[${K}]`], [`${K} \u25b6 ${A1}\n${K} \u25b6 ${A2}`, `${A1}[${K}] | ${A2}[${K}]`],
  [`${K} ${A1} \u2192\n${B1} ${A2}`, `${A1}[${K}] | ${A2}[${B1}]`], [`본점 \u2192 시험점\n${K} ${A1}`, `${A1}[${K}] 매장=시험점`, { places: ['본점', '시험점'] }],
  [T(['모델', '일련번호', '구분'], [K, A1, '신규'], [K, A2, '기존']), `${A1}[${K}] 비고=신규 | ${A2}[${K}] 비고=기존`],
  [T(['모델', '일련번호', '변경전', '변경후'], [K, A1, '1150000', '1100000']), `${A1}[${K}]`],
]);

test('C13 줄을 바꿔 적은 번호 둘도 저마다 제 줄이고, 그런 줄이 많아도 오래 걸리지 않아요', () => {
  assert.deepEqual(P.readStock(`${K}\n${A1} \u2192\n${A2}\n${A3}`).rows.map((r) => [r.number, r.line, r.doubt]), [[A1, 2, ['ask']], [A2, 3, ['ask']], [A3, 4, []]]);
  const many = [K, ...Array.from({ length: 480 }, (_, i) => `GPTEST${1000 + i}${i % 2 ? '' : ' \u2192'}`)].join('\n'), start = Date.now(), { rows } = P.readStock(many);
  assert.deepEqual([rows.length, rows.every((r) => r.doubt.includes('ask'))], [480, true]);
  assert.ok(Date.now() - start < 3000, `${Date.now() - start}ms`);
});

test('C13 시트: 바꾼 두 칸에 모델까지 같이 적었어도 모델은 그대로 읽고 둘 다 물어요', () => {
  const { rows } = P.readStock(T(['변경전', '변경후'], [`${K} ${A1}`, `${K} ${A2}`]));
  assert.deepEqual(rows.map((r) => [r.number, r.name.startsWith(K), r.doubt]), [[A1, true, ['ask']], [A2, true, ['ask']]]);
});

each('C13 시트: 번호 칸 하나에 화살표로 적은 두 번호(A → B)도 둘 다 물어요', [
  ...['\u2192', '->', '>'].map((w) => [`모델\t일련번호\n${P1}\t${A1} ${w} ${A2}\n${P1}\t${A3}`, `${A1}[${P1}] ?ask | ${A2}[${P1}] ?ask | ${A3}[${P1}]`]),
  [`모델\t일련번호\n${P1}\t${A1}, ${A2}\n${P1}\t${A3}`, `${A1}[${P1}] | ${A2}[${P1}] | ${A3}[${P1}]`],
]);

each('C13 시트: 표 위에 반품 · 불량이라고 적혔으면 아래 번호를 물어요', [
  ...[['구분', '반품'], ['거래처', '가상거래처', '구분', '반품'], ['반품 리스트', '', '거래처', '가상거래처'], ['반품 리스트', '']].map((r) => [T(r, ['모델', '일련번호'], [K, A1]), `${A1}[${K}]${r.includes('가상거래처') ? ' 거래처=가상거래처' : ''} ?ask`]),
  [T(['비고', '불량'], ['모델', '일련번호'], [K, A1]), `${A1}[${K}] ?ask`],
  [T(['비고', '확인 부탁드립니다'], ['모델', '일련번호'], [K, A1]), `${A1}[${K}]`],
], LO);

each('S15 시트: 이름이 왼쪽에 있는 세로 표', [
  [T(['모델명', M], ['색상', '블랙'], ['일련번호', S1], ['출고가', '1230400']), `${S1}[${MB}]`],
  [T(['모델명', I], ['색상', '실버'], ['일련번호', A1], ['입고가', '1550000'], ['통신사', 'SKT'], ['거래처', '가상거래처']), `${A1}[${P1}] SKT 거래처=가상거래처 원가=1550000`],
  [T(['모델명', M, M2], ['색상', '블랙', '화이트'], ['일련번호', S1, S2], ['입고가', '1230400', '1120000']), `${S1}[${MB}] 원가=1230400 | ${S2}[${MW}] 원가=1120000`],
  [T(['거래처', '가상거래처'], ['통신사', 'SKT'], ['매장', '시험점'], ['모델명', '색상', '일련번호'], [I, '실버', A1]), `${A1}[${P1}] SKT 거래처=가상거래처 매장=시험점`],
], LO);

each('S15 시트: 이름 | 값 | 이름 | 값으로 적은 표(웹 화면의 상세 표)도 읽어요', [
  [T(['모델명', K, '일련번호', A1]), `${A1}[${K}]`],
  [T(['모델명', K, '색상', '', '일련번호', A1]), `${A1}[${K}]`],
  [T(['거래처', '가상거래처', '모델명', K, '일련번호', A1, '입고가', '1,550,000']), `${A1}[${K}] 거래처=가상거래처 원가=1550000`],
  [T(['상품명', K, '통신사', 'SKT'], ['일련번호', A1, '입고일', '2026-12-22'], ['입고처', '가상모바일', '입고가', '1,550,000원'], ['보유처', '시험점', '비고', '박스 훼손']), `${A1}[${K}] SKT 거래처=가상모바일 매장=시험점 비고=박스 훼손 원가=1550000`],
  [T(['모델명', '17프로', '용량', '256'], ['색상', '실버', '일련번호', A1]), `${A1}[${K}]`],
  // 여러 대: 줄마다 한 대, 두 줄에 한 대, 나란한 두 대
  [T(['모델명', K, '일련번호', A1, '거래처', '가상거래처'], ['모델명', N, '일련번호', S1, '거래처', '시험 도매']), `${A1}[${K}] 거래처=가상거래처 | ${S1}[${N}] 거래처=시험 도매`],
  [T(['모델명', K, '색상', ''], ['일련번호', A1, '통신사', 'KT'], ['모델명', N, '색상', ''], ['일련번호', S1, '통신사', 'SKT']), `${A1}[${K}] KT | ${S1}[${N}] SKT`],
  [T(['모델', K, '모델', N], ['일련번호', A1, '일련번호', S1]), `${A1}[${K}] | ${S1}[${N}]`],
  // 번호는 아래에 따로 적은 것
  [`${T(['거래처', '가상거래처', '모델', K])}\n${A1}\n${A2}`, `${A1}[${K}] 거래처=가상거래처 | ${A2}[${K}] 거래처=가상거래처`],
  [`${T(['거래처', '가상거래처'], ['모델', K, '수량', '2'])}\n${A1}\n${A2}`, `${A1}[${K}] 거래처=가상거래처 | ${A2}[${K}] 거래처=가상거래처`],
  // 세로 표의 열마다 다른 값은 그대로예요. 하나만 적힌 거래처는 합친 칸으로 보고 물어요
  [T(['거래처', '가상거래처', '시험 도매'], ['모델', K, N], ['일련번호', A1, S1]), `${A1}[${K}] 거래처=가상거래처 | ${S1}[${N}] 거래처=시험 도매`],
  [T(['거래처', '가상거래처', ''], ['모델', K, N], ['일련번호', A1, S1]), `${A1}[${K}] 거래처=가상거래처 | ${S1}[${N}] 거래처=가상거래처 ?above`],
  [T(['모델', '17프로', '17프로'], ['용량', '256', '512'], ['색상', '실버', '실버'], ['일련번호', A1, A2]), `${A1}[${K}] | ${A2}[17프로 512 실버]`],
  // 모델이나 번호가 든 칸은 '고객 · 예약자 · 담당'이 같이 적혔어도 값의 이름표가 아니라 폰이에요
  [`${T([`${N} ${S1} 고객 김가상`, '010-1234-5678'], [`${N} ${S2} 예약자 박새봄`, '900101-1234567'])}\n${N} 7654333`, `${S1}[${N}] 비고=고객 김가상 | ${S2}[${N}] 비고=예약자 박새봄 | 7654333[${N}]`],
  [T([`${K} ${A1} 손님폰`, '010-1234-5678']), `${A1}[${K}] 비고=손님폰`],
  [T(['고객 김가상', '010-1234-5678', '모델', K, '일련번호', A1]), `${A1}[${K}]`],
], LO);

each('S16 시트: 손님 값(주민번호 · 전화 · 유심)은 번호도 비고도 아니에요', [
  [T(['김가상', '900101', S1, '010-1234-5678', I, '실버', A1]), `${A1}[${P1}]`],
  [T(['김가상', '900101-1234567', '010-1234-5678', M, '블랙', S2]), `${S2}[${MB}]`],
  [T(['가상1호점', '02 1234567', I, '실버', A1]), `${A1}[${P1}] 비고=가상1호점`],
  [T(['김가상', '900101', S1, '010-1234-5678', M, '블랙', S2], ['김시험', '910202', '2345678', '010-1234-5679', M2, '화이트', S3]), `${S2}[${MB}] | ${S3}[${MW}]`],
  [T([I, '실버', A1, '8982 050000 0000000 01']), `${A1}[${P1}]`],
  // 전화 칸이 있는 줄의 색(민트)과 매장 이름(시험점)은 사람 이름처럼 생겼어도 그대로예요
  [T(['연락처', '컬러', '기종', '매장', 'S/N'], ['010-1234-5678', '민트', M, '시험점', S1]), `${S1}[${M} 민트] 매장=시험점`],
  // 전화 곁에 적힌 상호는 손님 이름이 아니에요. 이상○처럼 흔한 말로 시작하는 이름은 손님 이름이고요
  [T(['우리텔', '010-1234-5678', M, '블랙', S1], ['부산폰', '010-1234-5678', M, '블랙', S2], ['이상험', '010-1234-5678', M, '블랙', S3]), `${S1}[${MB}] 비고=우리텔 | ${S2}[${MB}] 비고=부산폰 | ${S3}[${MB}]`],
  [T(['김희망', '010-1234-5678', M, '블랙', S1], ['이순점', '010-1234-5678', M, '블랙', S2], ['강남점', '010-1234-5678', M, '블랙', S3]), `${S1}[${MB}] | ${S2}[${MB}] | ${S3}[${MB}] 비고=강남점`],
  [T(['010-1234-5678', '민트', M, S1, '시험점'], ['010-1234-5678', '하늘색', M, S2, '시험점']), `${S1}[민트 ${M}] 매장=시험점 | ${S2}[하늘색 ${M}] 매장=시험점`, LO],
]);

each('S16 시트: 전화 · 주민번호가 있는 줄이어도 동네 · 색 · 주문 말은 손님 이름이 아니라서 안 사라져요', [
  ...['010-1234-5678', '900101-1234567', '1990-01-01'].flatMap((v) => [
    ...['부천', '신촌', '신림동', '노원구', '선주문', '전시', '방문건', '이월분', '한정판', '조립용', '박스만'].map((w) => [T([M, '블랙', S1, w, v]), `${S1}[${MB}] 비고=${w}`]),
    [T([M, '백색', S1, '김가상', v]), `${S1}[${M} 백색]`], [T([M, '블랙', S1, '선주문', '김가상', v]), `${S1}[${MB}] 비고=선주문`],
  ]),
  [T(['모델', '색상', '일련번호', '어디서', '연락처'], [M, '블랙', S1, '부천', '010-1234-5678']), `${S1}[${MB}] 비고=부천`],
  // 이름이 반을 넘는 열이면 두 글자 이름 · '동'으로 끝나는 이름도 손님 이름이에요
  [T([M, '블랙', S1, '김가상', '010-1234-5678'], [M2, '화이트', S2, '김가동', '010-1234-5678'], [I, '실버', A1, '이시험', '010-1234-5678'], [I, '실버', A2, '김시', '010-1234-5678'], [I, '실버', A3, '박시험', '010-1234-5678']),
    `${S1}[${MB}] | ${S2}[${MW}] | ${A1}[${P1}] | ${A2}[${P1}] | ${A3}[${P1}]`],
  [T([M, '블랙', S1, '부천', '010-1234-5678'], [M2, '화이트', S2, '안산', '010-1234-5678'], [I, '실버', A1, '김가상', '010-1234-5678']), `${S1}[${MB}] 비고=부천 | ${S2}[${MW}] 비고=안산 | ${A1}[${P1}]`],
]);

each('S16 시트: 생년월일 · 주민번호 칸 옆의 번호 · 금액 · 색 · 거래처까지 손님 값으로 지우지 않아요', [
  [T(['모델명', '생년월일', '일련번호'], [MB, '900101', S1], [MW, '900101', S2]), two],
  [T(['모델명', '색상', '일련번호', '생년월일', '입고가', '비고'], [M, '블랙', S1, '900101', '1155000', '급함'], [I, '실버', A1, '900101-1234567', '1550000', '']), `${S1}[${MB}] 비고=급함 원가=1155000 | ${A1}[${P1}] 원가=1550000`],
  [T(['거래처', '주민번호', '모델명', '일련번호'], ['시험 도매', '900101-1234567', MB, S1], ['하늘통신', '900101', P1, A1]), `${S1}[${MB}] 거래처=시험 도매 | ${A1}[${P1}] 거래처=하늘통신`],
  [T(['색상', '주민번호', '모델명', '일련번호'], ['라벤더', '900101-1234567', 'UIP17-256', A1]), `${A1}[UIP17-256 라벤더]`],
  [T(['UIP17-256', '라벤더', '900101-1234567', A1]), `${A1}[UIP17-256 라벤더]`],
  // 칸 이름이 없으면 주민번호 뒷자리일 수도 있어서 물어요. 폰 얘기가 없으면 손님 값이고요
  [T([MB, '900101', S1]), `${S1}[${MB}] ?ask`], [T([MB, '김가상', '900101', S1]), `${S1}[${MB}] ?ask`],
  [T([MB, '900101', S1, S2]), `${S1}[${MB}] ?money | ${S2}[${MB}] ?money`],
  [T(['김가상', '900101', S1], ['김시험', '910202', '2345678']), '없음'], [T(['900101', S1]), '없음'],
  [T([MB, '261222', S1]), `${S1}[${MB}]`],
  // 머리줄과 표 사이에 통신사 줄이 끼어도 머리줄의 칸 이름을 써요
  [`모델명\t색상\t고객\t연락처\t관리번호\t생년월일\tS/N\n■ 자급제\n${T([M, '블랙', '김가상', '010-1234-5678', '7751471', '900101', S1], [M2, '화이트', '이시험', '010-1234-5678', '4773336', '900101', S2])}`, `${S1}[${MB}] 자급제 | ${S2}[${MW}] 자급제`],
]);

test('S16 시트: 사람 이름 칸은 무슨 이름이든 비고에 안 남기고, 상호가 적혀 있으면 남겨요', () => {
  const r = (h, v) => say(P.readStock(T([h, '모델명', '색상', '일련번호'], [v, I, '실버', A1], [v, M, '블랙', S1])));
  for (const h of ['고객명', '고객', '고객 성함', '판매자', '구매자', '예약자', '신청인', '명의자', '가입자', '이름', '성명', '성함', '담당', '담당자', '담당자명', '직원', '직원명', '등록자', '받는 분']) {
    for (const v of ['김가상', '이시험']) assert.equal(r(h, v), `${A1}[${P1}] | ${S1}[${MB}]`, h);
  }
  for (const h of ['판매자', '보낸 곳', '알 수 없는 칸']) assert.equal(r(h, '가상유통'), `${A1}[${P1}] 비고=가상유통 | ${S1}[${MB}] 비고=가상유통`, h);
});

each('C24 시트: 첫 칸의 금액(1,550,000 · 2,541,000)이나 빈 칸 뒤의 금액은 차례 숫자가 아니에요', [
  [T(['입고가', '일련번호', '모델명', '색상'], ['1,550,000', A1, I, '실버'], ['2,541,000', S1, M, '블랙'], ['3,100,000', S2, M2, '화이트']), `${A1}[${P1}] 원가=1550000 | ${S1}[${MB}] 원가=2541000 | ${S2}[${MW}] 원가=3100000`],
  [T(['비고', '입고가', '모델명', '색상', '일련번호'], ['', '1,550,000', I, '실버', A1], ['', '2,541,000', M, '블랙', S1]), `${A1}[${P1}] 원가=1550000 | ${S1}[${MB}] 원가=2541000`],
  [T(['', '1,550,000원', P1, A1], ['', '2,541,000원', MB, S1]), `${A1}[${P1}] | ${S1}[${MB}]`],
  [`1,${P1} ${A1}\n2,${MB} ${S1}`, `${A1}[${P1}] | ${S1}[${MB}]`], [`1, ${A1}\n2, ${A2}`, `${A1}[] | ${A2}[]`],
]);

each('S19 시트: 통신사만 적은 줄이 맨 위에 있고 그 열이 금액 · 차례여도 아래 줄들의 것', [
  [T(['■ 자급제', '', '', ''], ['1550000', '1', S1, MB], ['2541000', '2', S2, MW]), `${S1}[${MB}] 자급제 | ${S2}[${MW}] 자급제`],
  [T(['[SKT]', '', ''], ['1550000', S1, MB], ['', '', ''], ['2541000', A1, P1]), `${S1}[${MB}] SKT | ${A1}[${P1}] SKT`],
  [T(['', P1], ['1', A1], ['2', A2]), `${A1}[${P1}] | ${A2}[${P1}]`],
]);

each('S17 시트: 거래처 이름 속의 통신사 말보다 통신사만 적힌 칸이 먼저예요', [
  [T(['SK 가상유통', I, '실버', A1, 'LGU+'], ['KT 가상대리점', M, '블랙', S1, 'LGU+']), `${A1}[${P1}] LG U+ 비고=SK 가상유통 | ${S1}[${MB}] LG U+ 비고=KT 가상대리점`],
]);

each('S18 시트: 폰클 현황의 출고는 매장으로 보낸 재고예요', [
  [T(['현황', '일련번호', '모델명', '색상', '출고처'], ['입고', S1, M, '블랙', ''], ['출고', S2, M, '블랙', '시험점'], ['회수', S3, M, '블랙', '']), `${S1}[${MB}] | ${S2}[${MB}] 매장=시험점 | ${S3}[${MB}]`],
  [T(['현황', '일련번호', '모델명', '색상', '출고처'], ['출고', S1, M, '블랙', '시험점'], ['출고', S2, M, '블랙', '고객분출']), `${S1}[${MB}] 매장=시험점 | !3:out`],
], LO);

each('S19 시트: 표 안에 통신사 · 매장 · 거래처만 적은 줄은 그 아래 줄들의 것', [
  [T(['모델명', '색상', '일련번호'], ['SKT', '', ''], [I, '실버', A1], ['KT', '', ''], [M, '블랙', S1]), `${A1}[${P1}] SKT | ${S1}[${MB}] KT`],
  [T(['모델명', '색상', '일련번호'], ['가상1호점', '', ''], [I, '실버', A1], ['시험점', '', ''], [M, '블랙', S1]), `${A1}[${P1}] 매장=가상1호점 | ${S1}[${MB}] 매장=시험점`],
  [T(['모델명', '색상', '일련번호'], ['가상거래처', '', ''], [I, '실버', A1], ['시험 도매', '', ''], [M, '블랙', S1]), `${A1}[${P1}] 거래처=가상거래처 | ${S1}[${MB}] 거래처=시험 도매`],
], LO);

each('S20 아는 모델명을 줘도 256G는 용량이에요', [
  [`아이폰 17 프로\n256G 실버\n${A1}\n512G 블랙\n${A2}`, `${A1}[아이폰 17 프로 256G 실버] | ${A2}[아이폰 17 프로 512G 블랙]`],
  [`아이폰 17 프로 256G 실버 ${A1} 512G 실버 ${A2}`, `${A1}[아이폰 17 프로 256G 실버] | ${A2}[아이폰 17 프로 512G 실버]`],
  [T(['갤럭시 S26 울트라', '256G', '블랙', S1], ['', '512G', '블랙', S2]), `${S1}[갤럭시 S26 울트라 256G 블랙] | ${S2}[갤럭시 S26 울트라 512G 블랙] ?above`],
], { names: ['UIP17PR-256 (아이폰 17 프로 256G)', 'UIP17PR-512 (아이폰 17 프로 512G)', 'SM-S942N_256G'] });

test('S21 시트: 칸 이름을 가게마다 다르게 적어도 값이 사라지지 않아요', () => {
  const r = (rows) => say(P.readStock(T(...rows), LO));
  for (const h of ['품목', '품목명', '기기', '휴대폰', '폰', '상품', '제품', '입고모델', '단말기 종류', '단말', '핸드폰', '모델(기종)']) assert.equal(r([[h, '색상', '일련번호'], [I, '실버', A1], [M, '블랙', S1]]), `${A1}[${P1}] | ${S1}[${MB}]`, h);
  for (const h of ['모델명/색상', '기종/용량', '모델/색상/용량']) assert.equal(r([[h, '일련번호'], [P1, A1]]), `${A1}[${P1}]`, h);
  for (const h of ['색깔', '칼라', '외장색상', '색상/용량', '규격', '저장공간', 'GB', '알 수 없는 칸', '']) assert.equal(r([['모델명', h, '일련번호'], ['아이폰 17 프로', '256 실버', A1]]), `${A1}[아이폰 17 프로 256 실버]`, h);
  for (const h of ['업체', '업체명', '거래선', '대리점', '공급사', '구매처', '도매처']) assert.equal(r([[h, '모델명', '색상', '일련번호'], ['가상유통', I, '실버', A1]]), `${A1}[${P1}] 거래처=가상유통`, h);
  for (const h of ['출고처', '출고매장', '받는매장', '받는 매장', '소속', '창고']) assert.equal(r([[h, '모델명', '색상', '일련번호'], ['가상창고', I, '실버', A1]]), `${A1}[${P1}] 매장=가상창고`, h);
  for (const h of ['통신', '통신망', '개통통신사', '망']) assert.equal(r([[h, '모델명', '색상', '일련번호'], ['KT', I, '실버', A1]]), `${A1}[${P1}] KT`, h);
  assert.equal(r([['품명', '규격', '일련번호', '단가'], ['갤럭시 S26 울트라', '256G 블랙', S1, '1250000'], ['아이폰 17 프로', '256G 실버', A1, '1550000']]), `${S1}[갤럭시 S26 울트라 256G 블랙] 원가=1250000 | ${A1}[아이폰 17 프로 256G 실버] 원가=1550000`);
  assert.equal(r([['단말기', '', '일련번호'], [I, '실버', A1], [M, '블랙', S1]]), `${A1}[${P1}] | ${S1}[${MB}]`);
});

each('S21 시트: 모델이름 · 거래처명칭처럼 적은 칸 이름도 같은 칸이고, 사람 말이 들었어도 이름 칸이 아니면 글을 안 버려요', [
  [T(['모델이름', '색상이름', '일련번호', '거래처이름', '매장이름'], [M, '블랙', S1, '부천', '신촌'], [I, '실버', A1, '안산', '시험점']), `${S1}[${MB}] 거래처=부천 매장=신촌 | ${A1}[${P1}] 거래처=안산 매장=시험점`],
  [T(['상품 명칭', '색상 명칭', '시리얼', '업체 이름', '지점 이름'], [M, '블랙', S1, '부천', '신촌'], [I, '실버', A1, '안산', '시험점']), `${S1}[${MB}] 거래처=부천 매장=신촌 | ${A1}[${P1}] 거래처=안산 매장=시험점`],
  ...['고객지역', '고객 메모', '고객유형', '담당매장', '담당점', '담당 부서', '담당거래처', '직원지점', '손님 요청'].map((h) => [T(['모델명', '색상', '일련번호', h], [M, '블랙', S1, '부천'], [I, '실버', A1, '신림동']), `${S1}[${MB}] 비고=부천 | ${A1}[${P1}] 비고=신림동`]),
  ...['고객이름', '담당자 이름', '판매 직원', '개통 담당자', '예약자 성함', '영업사원', '고객님 성함', '사용자'].map((h) => [T(['모델명', '색상', '일련번호', h], [M, '블랙', S1, '김가상'], [I, '실버', A1, '이시험']), `${S1}[${MB}] | ${A1}[${P1}]`]),
]);

each('S22 시트: 모델 칸이 둘이면 이어서 이름이에요', [
  [T(['기종', '모델명', '색상', '일련번호'], ['아이폰', I, '실버', A1], ['갤럭시', M, '블랙', S1]), `${A1}[아이폰 ${P1}] | ${S1}[갤럭시 ${MB}]`],
  [T(['모델', '단말기명', '색상', '일련번호'], ['SM-S948N', '갤럭시 S26 울트라 256GB', '블랙', S1]), `${S1}[SM-S948N 갤럭시 S26 울트라 256GB 블랙]`],
]);

each('C26 시트: 회사 이름뿐인 칸(삼성 · APPLE)은 이름에 안 섞이고, 합친 모델 칸도 그대로 물려받아요', [
  [T(['삼성', M, '블랙', S1], ['애플', I, '실버', A1]), `${S1}[${MB}] | ${A1}[${P1}]`],
  [T([M, 'SAMSUNG', '블랙', S1]), `${S1}[${MB}]`], [T([S1, '블랙', '삼성전자', M]), `${S1}[블랙 ${M}]`],
  [T([I, '실버', A1, 'APPLE'], ['', '블랙', A2, 'APPLE']), `${A1}[${P1}] | ${A2}[${I} 블랙] ?above`],
  [T(['제조사', '모델명', '색상', '일련번호'], ['애플', I, '실버', A1], ['애플', '', '블랙', A2], ['삼성', M, '블랙', S1]), `${A1}[${P1}] | ${A2}[${I} 블랙] ?above | ${S1}[${MB}]`],
  [T(['삼성', '가상텔', M, '블랙', S1]), `${S1}[${MB}] 비고=가상텔`],
  [T(['아이폰', '17 프로 256', '실버', A1], ['아이폰', '', '블랙', A2]), `${A1}[아이폰 17 프로 256 실버] | ${A2}[아이폰 17 프로 256 블랙] ?above`],
  [T(['아이폰', '17 256', '실버', A1], ['아이폰', '16 128', '블랙', A2], ['애플', '17 256', '블랙', A3]), `${A1}[아이폰 17 256 실버] | ${A2}[아이폰 16 128 블랙] | ${A3}[애플 17 256 블랙]`],
  // 위 줄 모델과 회사가 다르면 물려받지 않아요
  [T(['애플', I, '실버', A1], ['삼성', '', '블랙', S1]), `${A1}[${P1}] | ${S1}[] 비고=블랙`],
  // 다른 칸에 모델이 없으면 회사 이름까지 남겨요
  [T(['애플', A1], ['삼성', S1]), `${A1}[] | ${S1}[]`], [T(['갤럭시', '블랙', '256', S1]), `${S1}[갤럭시 블랙 256]`],
]);

each('S23 시트: 괄호 속 용량도 이름이에요', [
  [T(['아이폰17프로(256)', '실버', A1], ['갤럭시 S26 울트라(512)', '블랙', S1]), `${A1}[아이폰17프로 256 실버] | ${S1}[갤럭시 S26 울트라 512 블랙]`],
  [T(['SM-S948N (S26 울트라 256)', '블랙', S1]), `${S1}[SM-S948N S26 울트라 256 블랙]`],
]);

each('S24 시트: 모양이 바뀐 번호는 읽거나 못 읽었다고 알려요', [
  [T([M, '블랙', '1,234,567'], [M2, '화이트', '7,654,321']), `${S1}[${MB}] ?money | ${S2}[${MW}] ?money`],
  ['1,234,567\n7,654,321', `${S1}[] ?money | ${S2}[] ?money`],
  [T([M, '블랙', '1.23E+06'], [M2, '화이트', '7.65E+06']), '!1:length | !2:length'],
  ['1.23E+06\n7.65E+06', '!1:length | !2:length'],
  [T([M, '블랙', '#######'], [M2, '화이트', '#######']), '!1:length | !2:length'],
  [T([M, '블랙', 'No.1234567']), `${S1}[${MB}]`],
  [T([M, '블랙', '123 4567']), '!1:length'],
  [T([I, '실버', 'QW3RT 5YU8P'], [I, '실버', A2]), `${A2}[${P1}] | !1:length`],
  [T([M, '블랙', '193400']), '!1:length'],
  [T([M, '블랙', '250117']), '!1:length'],
  [T([M, '블랙', '3407']), '!1:length'],
]);

each('S25 시트: 0이 빠진 번호는 영어 폴드 · 플립, 다른 회사 폰에서도 채워요', [
  [T(['Z Fold7 256', '블랙', '193407']), '0193407[Z Fold7 256 블랙] ?zero'],
  ['Z Flip7 256 블랙 193407', '0193407[Z Flip7 256 블랙] ?zero'],
  [T(['레드미 노트14 128', '블랙', '193407']), '0193407[레드미 노트14 128 블랙] ?zero'],
  [T(['SM-A175N_128G', '블랙', '193407', '318890']), '!1:length'],
]);

each('S25 시트: 0이 빠진 번호 칸은 금액 칸이 같이 있어도, SN이라고 적혀 있으면 어디 있어도 읽어요', [
  [T([M, '블랙', '109237', '1155000']), `0109237[${MB}] ?zero`], [T(['853451', '', '1155000', M, '블랙']), `0853451[${MB}] ?zero`],
  [T([M, '블랙', S1], [M2, '화이트', '161016']), `${S1}[${MB}] | 0161016[${MW}] ?zero`], [T([M, '블랙', '900101', '1155000']), `1155000[${MB}] ?money,ask`],
  [T(['가상텔', '517432', '998800', '블랙', M]), `0517432[블랙 ${M}] 비고=가상텔 ?zero`],
  ...['SN:109237', 'S/N 109237', '일련번호 109237', '시리얼: 109237'].map((s) => [T([M, '1155000', s, '블랙']), `0109237[${MB}] ?zero`]),
  ...['SN:1234567', 'S/N 1234567', '시리얼 1234567'].map((s) => [T([M, '블랙', s, '7654321']), `${S1}[${MB}]`]),
  ['SKT\n' + T(['모델명', '색상', '일련번호'], [M, '블랙', S1]) + '\nKT\n' + T([M2, '화이트', '109237']), `${S1}[${MB}] SKT | 0109237[${MW}] KT ?zero`],
]);

each('S26 시트: 번호 칸에 맞는 것과 틀린 것이 같이 있으면 틀린 것도 알려요', [
  [T(['모델명', '색상', '일련번호'], [M, '블랙', `"${S1}\n193407"`]), `${S1}[${MB}] | 0193407[${MB}] ?zero`],
  [T(['모델명', '색상', '일련번호'], [I, '실버', `${A1}, GPTEST001`]), `${A1}[${P1}] | !2:length`],
]);

each('S27 시트: 모델 · 번호 · 비고 칸 속의 통신사와 불량도 알아봐요', [
  [T(['모델명', '일련번호'], ['아이폰17프로 256 실버 자급제', A1], ['[SKT] 갤럭시 S26 울트라 256 블랙', S1], ['SM-S948N_256G(KT) 블랙', S2]), `${A1}[아이폰17프로 256 실버] 자급제 | ${S1}[갤럭시 S26 울트라 256 블랙] SKT | ${S2}[${MB}] KT`],
  [T(['모델명', '색상', '일련번호'], [I, '실버', `${A1} 불량`], [`${M} 불량`, '블랙', S1]), `${A1}[${P1}] 불량 | ${S1}[${MB}] 불량`],
  [T(['모델명', '색상', '일련번호', '비고'], [I, '실버', A1, '자급제'], [M, '블랙', S1, '액정 불량']), `${A1}[${P1}] 자급제 | ${S1}[${MB}] 불량 비고=액정 불량`],
]);

each('S28 시트: 빈 줄 뒤 둘째 표에 머리줄이 없어도, 칸 차례가 달라도 읽어요', [
  [T(['모델명', '색상', '일련번호'], [I, '실버', A1], '', [M, '블랙', '1230400', S1]), `${A1}[${P1}] | ${S1}[${MB}]`],
  [T(['모델명', '색상', '일련번호'], [I, '실버', A1], '', [S1, M, '블랙'], [S2, M2, '화이트']), `${A1}[${P1}] | ${two}`],
  [T(['모델명', '색상', '일련번호'], [I, '실버', A1], '', ['S/N', '품목'], [S1, MB]), `${A1}[${P1}] | ${S1}[${MB}]`],
  // 빈 줄만 끼었고 칸 차례가 같으면 같은 표예요
  [T(['모델명', '색상', '일련번호', '입고가'], [I, '실버', A1, '1550000'], '', [M, '블랙', S1, '1230400']), `${A1}[${P1}] 원가=1550000 | ${S1}[${MB}] 원가=1230400`],
]);

each('S29 시트: 송장 · 등기번호는 상품 바코드가 아니고, 모델이 다른 줄이 같은 바코드면 안 믿어요', [
  [T([I, '실버', A1, '601234567804'], [M, '블랙', S1, '601234567804']), `${A1}[${P1}] | ${S1}[${MB}]`],
  [T([I, '실버', A1, EAN], [M, '블랙', S1, EAN]), `${A1}[${P1}] | ${S1}[${MB}]`],
  [T([M, '블랙', S1, EAN], [M, '블랙', S2, EAN]), `${S1}[${MB}] 바코드=${EAN} | ${S2}[${MB}] 바코드=${EAN}`],
]);

each('S30 번호 → 모델 → 색을 한 줄씩 적은 글', [
  [['일련번호', '모델명', '색상', A1, I, '실버', S1, M, '블랙'].join('\n'), `${A1}[${P1}] | ${S1}[${MB}]`],
  [[A1, I, '실버', S1, M, '블랙'].join('\n'), `${A1}[${P1}] | ${S1}[${MB}]`],
]);

each('S31 시트: 수량 · 차례 · 경과일 · 자리 · 날짜 칸은 이름에 안 섞여요', [
  [T([I, '실버', '1', A1]), `${A1}[${P1}]`],
  [T(['', '1', I, '실버', A1]), `${A1}[${P1}]`],
  [T(['1001', I, '실버', A1], ['1002', M, '블랙', S1]), `${A1}[${P1}] | ${S1}[${MB}]`],
  [T(['2026-12-22', '1', I, '실버', A1]), `${A1}[${P1}]`],
  [T(['입고', '2026-12-01', '21', '정상', '휴대폰', A1, I, '실버', '1,550,000', '가상거래처', '가상1호점']), `${A1}[${P1}] 거래처=가상거래처 매장=가상1호점`],
  [T([I, '실버', A1, '155']), `${A1}[${P1}]`],
  [T(['A-12', I, '실버', A1]), `${A1}[${P1}] 비고=A-12`],
  [T(['5G', I, '실버', A1]), `${A1}[${P1}]`],
  [T([I, '실버', A1, 'X']), `${A1}[${P1}]`],
  [T(['Dec-22', I, '실버', A1]), `${A1}[${P1}]`],
  [T(['12/22/2026', I, '실버', A1]), `${A1}[${P1}]`],
  [T([I, '실버', A1, '1,550,000.00']), `${A1}[${P1}]`],
], LO);

each('S31 시트: 체크 칸(TRUE · FALSE)과 값이 없다고 적은 칸(- · 없음 · #N/A)은 이름 · 거래처 · 비고가 아니에요', [
  [T(['FALSE', I, '실버', A1, 'O'], ['TRUE', M, '블랙', S1, 'X']), `${A1}[${P1}] | ${S1}[${MB}]`],
  // 표시만 있는 칸은 칸 이름이 뜻이에요
  [T(['모델명', '색상', '일련번호', '불량', '케이스'], [I, '실버', A1, 'FALSE', 'O'], [M, '블랙', S1, 'TRUE', 'X']), `${A1}[${P1}] 비고=케이스 | ${S1}[${MB}] 불량`],
  [T(['모델명', '일련번호', '하자 여부'], [P1, A1, '있음'], [MB, S1, '무']), `${A1}[${P1}] 비고=하자 여부 | ${S1}[${MB}]`],
  ...['-', '#N/A', '#REF!', '없음', '?'].flatMap((no) => [
    [T(['모델명', '색상', '일련번호', '거래처', '통신사', '매장', '비고', '입고가'], [M, '블랙', S1, '시험 도매', 'KT', '시험점', '급함', '1155000'], [I, no, A1, no, no, no, no, no], [M2, '화이트', S2, '', '', '', '', '']), `${S1}[${MB}] KT 거래처=시험 도매 매장=시험점 비고=급함 원가=1155000 | ${A1}[${I}] | ${S2}[${MW}]`],
    // 모델을 못 찾은 칸(#N/A)은 합친 칸이 아니라서 위 줄 모델을 안 물려받아요
    [T(['모델명', '색상', '일련번호'], [M, '블랙', S1], [no, '화이트', S2]), `${S1}[${MB}] | ${S2}[] 비고=화이트`],
  ]),
]);

test('S32 시트: 색 · 모델 말이 든 상호와 이름은 이름이 아니라 비고예요', () => {
  for (const s of ['골드모바일', '블루통신', '맥스통신', '김프로', '그린시티점', '에어시티점', '레드폰', '미니샵']) {
    assert.equal(say(P.readStock(T([s, I, '실버', A1]))), `${A1}[${P1}] 비고=${s}`);
    assert.equal(say(P.readStock(T([I, '실버', A1, s]))), `${A1}[${P1}] 비고=${s}`);
  }
});

each('S33 시트: 두 줄 칸끼리 차례대로 짝지어요', [
  [T([M, '"블랙\n화이트"', `"${S1}\n${S2}"`]), `${S1}[${MB}] | ${S2}[${M} 화이트]`],
  [T([`"${P1}\n${B1}"`, `"${A1}\n${A2}"`]), `${A1}[${P1}] | ${A2}[${B1}]`],
  [T(['모델명', '색상', '일련번호'], [M, '"블랙\n화이트"', `"${S1}\n${S2}"`]), `${S1}[${MB}] | ${S2}[${M} 화이트]`],
]);

each('S34 시트: 아이폰 줄의 일곱 자리는 못 읽었다고 알리고, 갤럭시 줄의 열 글자는 물어요', [
  [T(['모델명', '색상', '일련번호'], [I, '실버', S1]), '!2:length'],
  [T(['모델명', '색상', '일련번호'], [M, '블랙', A1]), `${A1}[${MB}] ?ask`],
  [T(['모델명', '색상', '일련번호'], [I, '실버', A1], ['', '', S1]), `${A1}[${P1}] | ${S1}[]`],
]);

each('S35 시트: 모델만 적은 줄 아래에 번호가 이어지면 그 모델이에요', [
  [T(['모델명', '일련번호', '비고'], [P1, '', ''], ['', A1, '급함'], ['', A2, '']), `${A1}[${P1}] 비고=급함 ?above | ${A2}[${P1}] ?above`],
  [T(['모델명', '일련번호', '비고'], [P1, '', ''], [MB, S1, '']), `${S1}[${MB}] | !2:none`],
]);

test('S36 시트: 합계 줄과 괄호 속의 대수도 읽어요', () => {
  assert.equal(P.readStock(T([I, '실버', A1], ['합계', '', '2대'])).said, 2);
  assert.equal(P.readStock(T(['모델명', '색상', '일련번호'], [I, '실버', A1], ['합계', '2대', ''])).said, 2);
  assert.equal(P.readStock(T('12/22 입고 (총 2대)', [I, '실버', A1])).said, 2);
  assert.equal(P.readStock(T(['모델명', '색상', '일련번호'], [I, '실버', A1], ['총 2대', '', ''])).said, 2);
});

each('S37 앞 글자가 모델처럼 보이는 아이폰 번호도 번호예요', [
  [`${P1} QWRT123Y64`, `QWRT123Y64[${P1}]`],
  [T([I, '실버', 'QWRT123Y64']), `QWRT123Y64[${P1}]`],
  // 용량으로 끝나는 열 글자는 모르는 모델일 수도 있어서 넣되 물어요
  [`${P1} M123ABC512`, `M123ABC512[${P1}] ?ask`], [`${P1}\nA456DEF256`, `A456DEF256[${P1}] ?ask`], [`S948NK256 블랙 ${S1}`, `${S1}[S948NK256 블랙]`], [`A175N128 블랙 ${S1}`, `${S1}[A175N128 블랙]`],
]);

each('S38 시트: 못 읽는 입고가는 비우고 묻고(비고에 남기면 직원 화면에 원가가 보여요), 두 번 적은 색은 한 번만', [
  [T(['모델명', '색상', '일련번호', '입고가'], [I, '실버', A1, '1.25E+06']), `${A1}[${P1}] ?ask`],
  [T([P1, '실버', A1]), `${A1}[${P1}]`],
  [T(['모델명', '색상', '일련번호'], [P1, '실버', A1]), `${A1}[${P1}]`],
]);

// ───────── 바코드 찍개 · 번호 칸에서 깨지던 것 ─────────

const [EAN2, EAN_AP] = ['8801643000004', '0194253000006']; // 다른 삼성 상자, 애플 상자
const hit = (t) => { const r = P.scan(t); return r && (r.kind === 'ean' ? r.gtin : r.kind === 'unit' ? [r.brand, r.number, r.raw] : r.kind); };

test('N1 한글로 적은 모델명과 번호에 붙은 말은 없는 번호가 되지 않아요', () => {
  for (const t of ['S26울트라', 'S26울트라256', 'S26플러스', '아이폰17e', 'A175블랙', '폴드7512G', '버즈3실버', '17프로256G', '노트20울트라', '네이비512기가', '갤럭시S26', '1234567번']) assert.equal(P.scan(t), null, t);
  assert.deepEqual(P.numbersIn('S26울트라'), ['S26울트라']);
  assert.equal(P.oneNumber('S26울트라'), null);
  for (const t of ['번', '임', '은', '를', '건', '폰', '입니다']) assert.deepEqual([P.numbersIn(S1 + t), P.oneNumber(S1 + t)], [[S1], S1], t);
  for (const t of ['번', '임', '폰']) assert.deepEqual(P.numbersIn(t + S1), [S1], t);
  // 한글 자판으로 찍힌 바코드는 낱자(ㄱ ㅏ)가 하나도 없어도 읽어요
  assert.deepEqual(hit('나1가2가3가'), ['apple', 'K1RK2RK3RK', 'SK1RK2RK3RK']);
  assert.deepEqual(P.numbersIn(`나1가2가3가\n${S1}`), ['K1RK2RK3RK', S1]);
});

test('N2 영어로 붙여 쓴 모델명은 바코드 원문 모양이어도 번호가 아니에요', () => {
  for (const t of ['S26ULTRA256', 'S26PLUS256', 'S26EDGE512G', '17PRO256GB', '17AIR256GB', 'ZFLIP7256G', 'S26GOLD256', 'S26U256BLK', 's26ultra256']) assert.equal(P.scan(t), null, t);
  assert.deepEqual([P.numbersIn(`17PRO256GB 실버 ${A1}`), P.oneNumber(`17PRO256GB 실버 ${A1}`)], [[A1], A1]);
  assert.deepEqual([P.numbersIn(`S26ULTRA256 블랙 ${S1}`), P.oneNumber(`S26ULTRA256 블랙 ${S1}`)], [[S1], S1]);
});

test('N3 pair: 상자마다 상품 바코드가 하나면 곁의 번호와 짝짓고, 애플 바코드는 갤럭시에 안 붙여요', () => {
  const seq = (...xs) => P.pair(xs.map((x) => P.scan(x))).map((u) => [u.number, u.gtin, ...(u.gtin_doubt ? ['?'] : [])]);
  const [a, b, c, g] = ['SQW3RT5YU8P', 'SGPTEST0001', 'SGPTEST0002', 'SMA175AA1234567Z'];
  assert.deepEqual(seq(EAN, a, b, EAN2), [[A1, EAN], [A2, EAN2]]);
  assert.deepEqual(seq(a, EAN, EAN2, b), [[A1, EAN], [A2, EAN2]]);
  assert.deepEqual(seq(a, EAN, EAN2, b, c, EAN_AP), [[A1, EAN], [A2, EAN2], [A3, EAN_AP]]);
  assert.deepEqual(seq(EAN_AP, a, g, EAN), [[A1, EAN_AP], [S1, EAN]]);
  // 어느 상자 것인지 모르면 비우고 표시해요
  assert.deepEqual(seq(EAN, a, b, c, EAN2), [[A1, EAN], [A2, null, '?'], [A3, EAN2]]);
  assert.deepEqual(seq(a, EAN, g, b, EAN_AP), [[A1, EAN], [S1, null, '?'], [A2, EAN_AP]]);
  // 바코드만 몰아 찍은 것도요
  assert.deepEqual(seq(EAN, EAN2, a, b), [[A1, null, '?'], [A2, null, '?']]);
  // 같은 바코드를 잇달아 찍었으면 한 상자를 두 번 찍은 것인지 두 상자인지 몰라요
  assert.deepEqual(seq(EAN, EAN, a, b), [[A1, EAN], [A2, EAN]]);
  assert.deepEqual(seq(a, EAN, EAN, b), [[A1, EAN], [A2, null, '?']]);
  assert.deepEqual(seq(EAN, a, b, EAN2, EAN2, c), [[A1, EAN], [A2, null, '?'], [A3, EAN2]]);
});

test('N4 번호 칸: 못 읽은 것도 적힌 그대로 같이 돌려주고, 하나만 넣는 칸은 헷갈리면 비워요', () => {
  for (const [text, want] of [
    [`${S1}\nR58N12`, [S1, 'R58N12']], [`r58-n12\n${S1}`, ['R58N12', S1]], [`${S1}\n12345678`, [S1, '12345678']], [`${A1}\nGPTEST001`, [A1, 'GPTEST001']], [`${S1}, 12345678, ${S2}`, [S1, '12345678', S2]],
    [`${S1} 193407`, [S1, '0193407']], [`${S1},193407`, [S1, '0193407']], [`SMTQZ1357902\n${A1}`, ['1357902', A1]],
    [`${N} 1234500 ${S2}`, ['1234500', S2]], [`${N}\n1234500\n${S2}`, ['1234500', S2]], ['1,250,000', ['1250000']],
    // 한 줄에 띄어 쓰거나 시트의 가로 줄로 붙여도 같아요
    [`${A1} R58N12`, [A1, 'R58N12']], [`r58n12 ${A1}`, ['R58N12', A1]], [`${S1} R58N12 ${S2}`, [S1, 'R58N12', S2]], [`${A1}\tR58N12\t${A2}`, [A1, 'R58N12', A2]], [`R58N12\t${S1}\n${S2}\tR58N34`, ['R58N12', S1, S2, 'R58N34']],
    [`${S1}\t12345678\tGPTEST001\t${A1}`, [S1, '12345678', 'GPTEST001', A1]], [`12345678\t${A1} / R58N12\n${S1}`, ['12345678', A1, 'R58N12', S1]], [`${A1}\nR58N12 R58N34`, [A1, 'R58N12', 'R58N34']], [`GPTEST001 12345678\n${A1}`, ['GPTEST001', '12345678', A1]],
    // 가로 한 줄이라도 금액 · 날짜 · 우편번호 · 자리 · 상품 바코드 칸은 번호가 아니에요
    ...['12345', '261222', '12-22', '2026-12-22', 'A1012', 'INV2026-001', '010-1234-5678', '1.25E+06'].flatMap((w) => [[`${S1}\t${w}`, [S1]], [`${w}\t${A1}`, [A1]]]), [`${S1}\t193407\t${S2}`, [S1, '0193407', S2]],
    [`${A1}\t1250000`, [A1]], [`${S1}\t20261222`, [S1]], [`1\t${S1}\t${EAN}`, [S1]], [`${A1}\t${IMEI}`, [A1]],
    // 줄이 여럿인 표는 열을 보고 정해요(창고 자리 칸)
    [`A1012\t${S1}\nA1013\t${S2}`, [S1, S2]],
    // 번호 곁의 모델 말 · 자리 말은 아니에요
    ...[['17PRO', A1], ['IP17PRO', A1], ['UIP17PR-256', A1], ['ZFLIP7', S1], ['A175N', S1], ['S948N', S1], ['SM-S948N', S1], ['S26U', S1], ['GS25', S1], ['B1', A1]].flatMap(([w, n]) => [[`${w} ${n}`, [n]], [`${n} ${w}`, [n]], [`${w}\t${n}`, [n]], [`${n}\t${w}`, [n]]]),
    [`${N} ${S1} A1012`, [S1]], [`${S1} A1012 창고`, [S1]],
    // 모델 줄 · 인사 · 날짜 · IMEI · 상품 바코드는 번호가 아니라서 안 끼어요
    [`${N}\n${S1}\n안녕하세요\n2026-12-22\n${IMEI}\n${EAN}`, [S1]], [`${N}\t${S1}\t1,250,000`, [S1]],
  ]) assert.deepEqual(P.numbersIn(text), want, JSON.stringify(text));
  for (const t of [`${S1}\n12345678`, `${S1}\nR58N12`, `${S1} R58N12`, `${A1}\tR58N12`, `${N} 1234500 ${S2}`]) assert.equal(P.oneNumber(t), null, JSON.stringify(t));
  assert.equal(P.oneNumber(`${N} 1234500`), '1234500');
});

test('N17 찍개가 앞뒤에 붙이는 것(탭 · 빈칸 · ]C1 · 별표 · 제어 글자)을 떼요', () => {
  const g = ['samsung', S1, 'SMA175AA1234567Z'], m = ['samsung', S1, 'AXE1234567%'], a = ['apple', A1, `S${A1}`];
  for (const [text, want] of [
    [`${g[2]}\t`, g], [`${g[2]} `, g], [` ${g[2]}`, g], [`${g[2]}\t\r\n`, g], [`${m[2]}\t`, m], [`]C0${g[2]}`, g], [`]d1${m[2]}`, m], [`]C1${a[2]}`, a], [`*${a[2]}*`, a], [`\x02${a[2]}\x03`, a], [`${a[2]}\t`, a], [`\x1D${a[2]}`, a],
    [`]E0${EAN}`, EAN], [`${EAN}\t`, EAN], [`]ㄸ0${EAN}`, EAN], [`]ㅊ0${S1}`, ['samsung', S1, null]], [']ㅇ2ㄴㅃㅉ3ㄲㅆ5ㅛㅕ8ㅖ', a], [`${S1}\t`, ['samsung', S1, null]], [` ${A1} `, ['apple', A1, null]],
    // 끝 검사 글자가 빈칸이라 잘려 나간 줄 바코드
    ['SMTQZ1357902', ['samsung', '1357902', 'SMTQZ1357902 ']], ['SMTQZ1357902 \t', ['samsung', '1357902', 'SMTQZ1357902 ']],
  ]) assert.deepEqual(hit(text), want, JSON.stringify(text));
  assert.deepEqual([P.scan('SMA175AA1357906').number, P.scan('SMA175AA1357906').code], ['1357906', 'SMA175AA']);
});

test('N17 S26 울트라 · 플러스 · 폴드의 줄 바코드(CT85M…)도 끝 검사 글자가 빈칸이면 되살려요', () => {
  for (const head of ['CT85M', 'CT5PM', 'CSB7M', 'CT0WM']) {
    let n = 4300000;
    while (!P.numberOfRaw(`${head}${n} `, 'CODE_128')) n += 1; // 마흔세 번호에 하나쯤이에요
    const [cut, no] = [`${head}${n}`, String(n)];
    assert.deepEqual(hit(cut), ['samsung', no, `${cut} `], cut);
    assert.equal(say(P.readStock(`${N}\n${S1}\n${cut}\n${S2}`)), `${S1}[${N}] | ${no}[${N}] | ${S2}[${N}]`, cut);
    assert.deepEqual(P.numbersIn(`${cut}\n${A1}`), [no, A1], cut);
    assert.equal(P.oneNumber(cut), no, cut);
    // 끝 글자가 빈칸이 아닌 번호에서 글자가 빠진 것은 그대로 물어요
    let m = n + 1;
    while (P.numberOfRaw(`${head}${m} `, 'CODE_128')) m += 1;
    assert.equal(say(P.readStock(`${N}\n${head}${m}`)), `!2:length`, String(m));
  }
  // 글자 둘 + 숫자 여덟, 글자 하나와 숫자가 섞인 열 글자는 아이폰 번호예요
  for (const a of ['CT12345678', 'C5M1234567']) assert.deepEqual(hit(a), ['apple', a, null], a);
});

test('N17 손으로 고쳐 끝 글자가 어긋난 갤럭시 바코드는 못 읽은 줄로 알려요. 아래 폰의 모델은 그대로예요', () => {
  const good = 'SMS942EK4500010', last = [...'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%'].find((c) => P.numberOfRaw(good + c, 'CODE_128'));
  const wrong = good + (last === 'Z' ? 'Y' : 'Z');
  assert.ok(last && !P.numberOfRaw(wrong, 'CODE_128') && !P.numberOfRaw(`${good} `, 'CODE_128'));
  for (const bad of [wrong, good]) {
    assert.equal(say(P.readStock(`S26 256 블랙\n${bad}\n${S1}`)), `${S1}[S26 256 블랙] | !2:length`, bad);
    assert.equal(say(P.readStock(`S26 256 블랙\n${S1}\n${bad}\n${S2}`)), `${S1}[S26 256 블랙] | ${S2}[S26 256 블랙] | !3:length`, bad);
  }
  assert.equal(say(P.readStock(`S26 256 블랙\n${good}${last}\n${S1}`)), `4500010[S26 256 블랙] | ${S1}[S26 256 블랙]`);
  // 모델 코드에 용량이나 색을 붙여 쓴 것은 바코드가 아니에요
  for (const name of ['SM-S942N256 블랙', 'SMS948NK256', 'SM-S942N_256G 블랙']) assert.deepEqual(P.readStock(`${name}\n${S1}`).rows.map((r) => [r.number, r.name]), [[S1, name]], name);
});

test('N17 끝 검사 글자가 빗금(/)인 갤럭시 줄 바코드도 목록에서 안 사라져요', () => {
  const raw = 'SMA175AA1234599/';
  assert.equal(hit(raw)[1], '1234599');
  for (const t of [raw, `${raw}\n${A1}`, `${A1}\n${raw}\n${A2}`, `${raw} S26 울트라 256 블랙`, raw.toLowerCase()]) assert.ok(P.readStock(t).rows.some((r) => r.number === '1234599' && r.raw), JSON.stringify(t));
  assert.deepEqual(P.numbersIn(`${raw}\n${A1}`), ['1234599', A1]);
});

test('N18 번호 칸: 쉼표 · 이름표 · 물결 · 줄표가 붙은 번호', () => {
  for (const [text, want] of [
    ['1,234,567', [S1]], ['1,234,567\n7,654,321', [S1, S2]], [`SN:${A1}`, [A1]], [`SN${S1}`, [S1]], [`SN${A1}`, [A1]], [`NO.${S1}`, [S1]], [`No${S1}`, [S1]], [`Serial:${A1}`, [A1]], [`S/N ${S1}`, [S1]],
    [`${S1}-${S2}`, [S1, S2]], [`${S1}.${S2}`, [S1, S2]], [`${S1}~${S2}`, [S1, S2]], [`${S1}_${S2}`, [S1, S2]], [`1.${S1} 2.${S2}`, [S1, S2]],
    ['123-4567', [S1]], ['1234567~1234569', ['1234567~1234569']],
  ]) assert.deepEqual(P.numbersIn(text), want, JSON.stringify(text));
  for (const t of ['1,234,567', `SN${S1}`, `NO.${S1}`]) assert.equal(P.oneNumber(t), S1, t);
  for (const t of [`SN:${A1}`, `Serial:${A1}`, `SN${A1}`]) assert.equal(P.oneNumber(t), A1, t);
  assert.equal(P.oneNumber(`${S1}~${S2}`), null);
});

test('numbersIn: 혼자서 번호 꼴인 낱말이 있으면 그것만, 없을 때만 띄어 쓴 번호 하나로 이어 붙여요', () => {
  const [O1, O2] = ['C8PTESTSN012', 'F2LTESTSN034']; // 규칙 밖의 옛 번호
  for (const [text, want] of [
    // 폰 이름과 번호가 어긋나서 읽기를 멈춘 줄. 줄이 통째로 이어 붙지 않아요
    ['아이폰17 0000001', ['0000001']], ['0000001 아이폰17 블랙 256', ['0000001']], ['아이폰17 0000001 0000002', ['0000001', '0000002']], ['아이폰17 0000001번 있나요?', ['0000001']], ['아이폰17(0000001)', ['0000001']], ['아이폰17/0000001', ['0000001']],
    ['UIP17PR-256 실버 0000001', ['0000001']], ['아이폰17 SN0000001', ['0000001']], ['아이폰17 0000001, 12345678', ['0000001', '12345678']], ['아이폰17 1254000원 0000001', ['0000001']], ['아이폰17 010-1234-5678 0000001', ['0000001']], ['아이폰17 1234500', ['1234500']],
    ['아이폰17\t256\t블랙\t0000001', ['0000001']], ['아이폰17 0000001\t0000002', ['0000001', '0000002']], ['아이폰17\t256\t1234500', ['1234500']], ['모델\t일련번호\n아이폰17\t0000001\n아이폰17\t0000002', ['0000001', '0000002']], [`${O1} ${O2}`, [O1, O2]], [`${O1}/${O2}`, [O1, O2]], [`${O1}이랑 ${O2} 찾아줘요`, [O1, O2]],
    ...[`일련번호 ${O1}`, `S/N: ${O1}`, `아이폰8 64 골드 ${O1}`, `${O1} A1012 창고`, `${O1} 99`, `${O1} 010-1234-5678`, `${O1}번 있나요`, `${O1}. 3대`, `${O1}.\t3대\t아이폰17 / 아이폰17\t재고`].map((s) => [s, [O1]]), [`${O1} 12345678`, [O1, '12345678']],
    // 다른 줄에 알아본 번호가 있어도 말없이 빠지지 않아요
    ['아이폰17 0000001\n0000002', ['0000001', '0000002']], ['0000002, 아이폰17 0000001', ['0000002', '0000001']], ['0000002\n아이폰17\t0000001', ['0000002', '0000001']], ['모델\t일련번호\n아이폰17\t0000001\nS26\t0000002', ['0000001', '0000002']],
    // 한 번호를 띄어 쓴 것은 말이 붙어도 하나예요
    ['000 0001', ['0000001']], ['000 0001번', ['0000001']], ['000 0001 있나요', ['0000001']], ['0000002\n000 0001번', ['0000002', '0000001']], ['0000002 000 0001', ['0000002', '0000001']], ['R58 N12 345AB번', ['R58N12345AB']], ['아이폰17 000 0001', ['0000001']], ['0000002\nS26 000 0001 블랙', ['0000002', '0000001']],
    // 물음표 · 느낌표 뒤는 다른 번호예요
    [`${O1}?/0000002`, [O1, '0000002']], [`${O1}!/0000002`, [O1, '0000002']], ['R58N12?/0000001', ['R58N12', '0000001']], ['000 0001?/000 0002', ['0000001', '0000002']], ['000 0001? 000 0002?', ['0000001', '0000002']], ['0000001 있나요?\n000 0002!', ['0000001', '0000002']],
    // 번호 꼴이 없으면 적힌 그대로예요
    ['R58N12 R58N34', ['R58N12R58N34']], ['12345678 창고', ['12345678창고']], ['1234567 ~ 1234569', ['1234567~1234569']], ['S26울트라', ['S26울트라']],
    // 금액 · 전화 · 주소의 숫자는 번호로 만들지 않아요
    ...['아이폰17 1250000', '아이폰17\t1250000', '아이폰17 1254000원', '시험아파트 101 1204', '시험로 12 시험아파트 101동 1204호', '문의 123 4567'].map((s) => [`0000002\n${s}`, ['0000002']]),
  ]) assert.deepEqual(P.numbersIn(text), want, JSON.stringify(text));
  for (const t of ['아이폰17 0000001', '아이폰17 0000001\n0000002', '0000002\n아이폰17\t0000001', '0000002\n000 0001번', `일련번호 ${O1}`, `${O1}?/0000002`]) assert.equal(P.oneNumber(t), null, JSON.stringify(t));
});

test('numbersIn: 앱의 [번호 찾기] 칸도 같은 규칙이에요: 한 줄에 여럿이어도 번호 하나씩, 어느 번호도 말없이 빠지지 않아요', () => {
  const same = (text, want) => assert.deepEqual(P.numbersIn(text), want, JSON.stringify(text));
  // 한 줄에 쉼표 · 빈칸 · 탭으로 붙은 번호(카톡에서 받은 글)
  same('0000001, 0000002', ['0000001', '0000002']);
  same('0000001 0000002', ['0000001', '0000002']);
  same('0000001,TESTSN0001;0000003\t0000004', ['0000001', 'TESTSN0001', '0000003', '0000004']);
  // 아이폰과 갤럭시 번호가 한 줄에 섞여도 둘 다
  same('TESTSN0001 0000002', ['TESTSN0001', '0000002']);
  same('아이폰 TESTSN0001 갤럭시 0000002', ['TESTSN0001', '0000002']);
  same('TESTSN0001/0000002', ['TESTSN0001', '0000002']);
  // 번호에 우리말이 붙어 있어도 번호만(한글 자판으로 친 글로 읽지 않아요)
  same('0000001과 0000002', ['0000001', '0000002']);
  same('TESTSN0001이랑 0000002 있나요', ['TESTSN0001', '0000002']);
  same('0000001번', ['0000001']);
  same('0000001번, 0000002번', ['0000001', '0000002']);
  same('0000001은\nTESTSN0001번', ['0000001', 'TESTSN0001']);
  same('아이폰17 0000001', ['0000001']);
  // 금액을 번호로 찾지 않아요(이름표가 붙은 번호 · 시트가 앞의 0을 지운 번호가 곁에 있어요)
  same('S/N:0000001 1254000원', ['0000001']);
  same('SM-S948N256\t블랙\t1254000원\t100001', ['0100001']);
  // 번호 하나를 빈칸이나 '-'로 띄어 써도 하나예요
  same('000 0001', ['0000001']);
  same('000-0001', ['0000001']);
  same('testsn 00-01', ['TESTSN0001']);
  same('R58 N12 345AB', ['R58N12345AB']);
  // 줄바꿈은 줄마다 하나. 겹친 번호는 한 번, 빈 줄은 빼요
  same('0000001\n\n TESTSN0001 \r\n0000001\n', ['0000001', 'TESTSN0001']);
  same(' \n , ', []);
  // 규칙 밖의 옛 번호 · 자릿수가 다른 번호도 알아보는 번호와 같이 적혀 있다고 말없이 빠지지 않아요
  same('C8PTESTSN012\n0000001', ['C8PTESTSN012', '0000001']);
  same('c8ptestsn012 0000001', ['C8PTESTSN012', '0000001']);
  same('C8PTESTSN012 F2LTESTSN034', ['C8PTESTSN012', 'F2LTESTSN034']);
  same('0000001, 00000012, 0000002', ['0000001', '00000012', '0000002']);
  same('123456\n0000001', ['0123456', '0000001']); // 시트가 앞의 0을 지운 여섯 자리예요(다른 번호와 같이 붙였을 때만)
  // 모델 이름이나 이름표가 같이 있으면 번호만, 전화번호는 묻지 않아요
  same('일련번호 0000001 S25 블랙', ['0000001']);
  same('0000001 010-0000-0000', ['0000001']);
  same('SM-S948N256\t블랙\t1,254,000\t1234567\nUIP17PR-256 실버 1,990,000원 TESTSN0001', ['1234567', 'TESTSN0001']);
  // 아주 긴 글도 하나예요(화면이 멈추지 않아요)
  assert.equal(P.numbersIn('A1 '.repeat(10000)).length, 1);
});

// ───────── 손님 글에서 깨지던 것 ─────────

const [TEL1, TEL2, ID1, ID2, ID3] = ['01012345678', '01022223333', '900101-1234567', '150101-3234567', '800101-1234567'];
const [ROAD, HOME, ACC, KB] = ['서울시 가상구 시험로 12', '서울시 가상구 시험로 12 101동 202호', '123456-78-901234', '국민은행'];
const BANKED = { bank: KB, account: ACC };
/** 손님 글 시험: `[글, values, rest]`. rest의 차례는 상관없어요. */
const people = (title, rows) => test(title, () => {
  for (const [text, values, rest = []] of rows) {
    const g = cust(text);
    assert.deepEqual([g.values, g.rest.slice().sort()], [values, rest.slice().sort()], JSON.stringify(text));
  }
});

people('N5 앞의 0이 빠진 전화 · 나라 번호, 주소와 계좌 속의 전화처럼 생긴 숫자', [
  [`김가상\t1012345678\t${ID1}`, { name: '김가상', phone: TEL1, rrn: ID1 }], [`고객명\t전화번호\t주민번호\n김가상\t1012345678\t${ID1}`, { name: '김가상', phone: TEL1, rrn: ID1 }], ['김가상 10-1234-5678', { name: '김가상', phone: TEL1 }], ['연락처: 1012345678', { phone: TEL1 }],
  ...['(+82)10-1234-5678', '0082 10 1234 5678', '+82 10-1234-5678', '+82 (0)10-1234-5678', '+82-10-1234-5678'].map((t) => [`김가상 ${t}`, { name: '김가상', phone: TEL1 }]),
  ['서울시 가상구 시험로 11 101-1203\n김가상\n010-1234-5678', { name: '김가상', phone: TEL1, addr: '서울시 가상구 시험로 11 101-1203' }],
  ...['경기도 가상시 시험로 19 1203-1504', '서울시 가상구 시험로 16 102 1503', '서울시 가상구 시험로 10 101-1203호', '서울시 가상구 시험길 16-101-1203'].map((t) => [t, { addr: t }]),
  ['3333-10-1234567 카카오뱅크 김가상', { bank: '카카오뱅크', account: '3333-10-1234567', holder: '김가상' }],
  ['송장번호 1812345678', {}, ['송장번호 1812345678']], ['주문번호 1012345678', {}, ['주문번호 1012345678']], ['김가상 +86 10 1234 5678', {}, ['김가상 +86 10 1234 5678']],
]);

test('손님 신청서에 매장 · 퀵 · 사무실의 전화가 같이 있어도 이름표를 붙인 손님 번호가 손님 전화예요', () => {
  for (const who of ['시험점', '가상통신', '대리점', '퀵', '기사님', '사무실', '매장', '택배', '']) for (const [name, tel] of [['고객명', '연락처'], ['이름', '전화'], ['성함', '휴대폰'], ['고객 이름', '고객 연락처']]) {
    const other = `${who} 010-2222-3333`.trim(), a = `${name}: 김가상`, b = `${tel}: 010-1234-5678`;
    for (const text of [[other, a, b], [other, '', a, b], [other, b, a], [a, other, b], [a, b, other], [other, `${a} ${b}`], [other, `${a} / ${b}`]]) {
      const g = cust(text.join('\n'));
      assert.deepEqual([g.values, g.rest], [{ name: '김가상', phone: TEL1 }, [other]], JSON.stringify(text));
    }
  }
});

people('손님 이름 곁의 번호가 먼저이고, 매장 · 퀵처럼 손님이 아닌 곳의 번호는 맨 나중이에요', [
  ['김가상 고객 010-1234-5678\n언니 010-3333-4444\n퀵 010-2222-3333', { name: '김가상', phone: TEL1 }, ['언니 010-3333-4444', '퀵 010-2222-3333']],
  ['김가상 고객 010-1234-5678\n퀵 010-2222-3333', { name: '김가상', phone: TEL1 }, ['퀵 010-2222-3333']],
  ...['퀵', '시험점', '가상통신', '기사님', '사무실'].flatMap((w) => [[`${w} 010-2222-3333\n김가상\n010-1234-5678`, { name: '김가상', phone: TEL1 }, [`${w} 010-2222-3333`]], [`김가상\n${w} 010-2222-3333\n010-1234-5678`, { name: '김가상', phone: TEL1 }, [`${w} 010-2222-3333`]], [`${w} 010-2222-3333\n이름: 김가상\n연락처: 02-123-4567`, { name: '김가상', phone: '021234567' }, [`${w} 010-2222-3333`]]]),
  // 번호가 그것뿐이면 전처럼 넣어요. 통신사 · 가입 종류는 다른 곳이 아니에요
  ['김가상\n퀵 010-1234-5678', { name: '김가상', phone: TEL1 }, ['퀵']], ...['번호이동', 'SK텔레콤'].map((w) => [`김가상\n${w} 010-1234-5678\n010-2222-3333`, { name: '김가상', phone: TEL1 }, [w, '010-2222-3333']]),
]);

people('N6 계좌 뒤에 이어 적은 전화 · 금액 · 날짜는 계좌가 아니에요', [
  [`김가상\n국민 ${ACC} 010-1234-5678`, { name: '김가상', phone: TEL1, ...BANKED }], ['김가상 신한 110-123-456789 010-1234-5678', { name: '김가상', phone: TEL1, bank: '신한은행', account: '110-123-456789' }],
  [`환불계좌: 국민은행 ${ACC} 300,000원 김가상`, { ...BANKED, holder: '김가상' }, ['300,000원']], [`계좌: 국민 ${ACC} 2026-12-22 입금`, BANKED, ['2026-12-22 입금']],
  [`국민은행 ${ACC} 50000원 환불`, BANKED, ['50000원 환불']], [`환불계좌 국민 ${ACC} 12/22까지`, BANKED, ['12/22까지']],
]);

people('N7 은행 뒤의 열세 자리는 주민번호가 아니라 계좌예요', [
  ['농협 3510123456781 김가상', { bank: '농협은행', account: '3510123456781', holder: '김가상' }], ['농협 3010101234567 김가상\n010-1234-5678', { bank: '농협은행', account: '3010101234567', holder: '김가상', phone: TEL1 }], ['농협3510123456781', { bank: '농협은행', account: '3510123456781' }],
  [`김가상\t9001011234567\t국민은행 ${ACC} 김가상`, { name: '김가상', rrn: ID1, ...BANKED, holder: '김가상' }], // 은행이 바로 뒤 계좌의 것일 때는 주민번호예요
  // 1982년 1월에 태어난 사람의 주민번호는 나라 번호(82)가 붙은 전화가 아니에요
  ...['김가상\n8201011234567', '김가상 8201011234567', '고객 김가상 / 8201011234567', '김가상 (8201011234567)'].map((x) => [x, { name: '김가상', rrn: '820101-1234567' }]), ...['+82 010-1234-5678', '+8201012345678', '(+82)10-1234-5678', '82 10-1234-5678', '821012345678', '0082 10 1234 5678'].map((x) => [`김가상\n${x}`, { name: '김가상', phone: TEL1 }]),
]);

people('N8 값 둘을 이어 붙이지 않고 모양에 맞는 하나만 꺼내요', [
  ['연락처: 02-123-4567 (2층)', { phone: '021234567' }, ['(2층)']], ['전화번호: 031-123-4567 1층', { phone: '0311234567' }, ['1층']],
  ['주민번호: 900101-1 발급일 20.01.01', {}, ['주민번호: 900101-1 발급일 20.01.01']], ['주민번호 900101-1 (발급 200101)', {}, ['주민번호 900101-1 (발급 200101)']],
  [`일련번호: ${S1} ${S2}`, {}, [`일련번호: ${S1} ${S2}`]], [`일련번호 ${A1} ${A2}`, {}, [`일련번호 ${A1} ${A2}`]], ['단말기 번호: 010-1234-5678', { phone: TEL1 }],
  [`일련번호: ${S1}번`, { serial: S1 }], ['일련번호: S26울트라', {}, ['일련번호: S26울트라']],
]);

people('N9 이름표의 값을 넣고 남은 글은 다시 읽거나 rest에 남겨요', [
  ['연락처: 010-1234-5678 김가상', { phone: TEL1, name: '김가상' }], [`주민번호: ${ID1} 김가상`, { rrn: ID1, name: '김가상' }], [`일련번호 ${S1} 010-1234-5678`, { serial: S1, phone: TEL1 }], [`일련번호: ${S1} S26 울트라 블랙`, { serial: S1 }, ['S26 울트라 블랙']],
  ['연락처: 010-1234-5678 (남편)', { phone: TEL1 }, ['(남편)']], [`계좌: 국민 ${ACC} 김가상 어머니 명의`, BANKED, ['김가상 어머니 명의']], [`계좌: 국민 ${ACC} (모 김시험)`, BANKED, ['(모 김시험)']], [`계좌: 가상저축 ${ACC} 김가상`, { account: ACC, holder: '김가상' }, ['가상저축']],
  [`국민 ${ACC} 페이백`, BANKED, ['페이백']], [`환불계좌: 국민은행 ${ACC} NGUYEN GASANG`, { ...BANKED, holder: 'NGUYEN GASANG' }], [`계좌: 국민 ${ACC} 본인`, BANKED, ['본인']], [`계좌: 국민 ${ACC} 김가상 5만원`, { ...BANKED, holder: '김가상' }, ['5만원']],
]);

people('N10 은행 · 계좌 · 예금주는 한 묶음이라 두 계좌를 섞지 않아요', [
  [`국민 ${ACC}\n신한 110-123-456789 김시험`, BANKED, ['신한 110-123-456789 김시험']], [`환불계좌: ${ACC}\n신한 110-123-456789 김시험`, { account: ACC }, ['신한 110-123-456789 김시험']],
  ['은행: 국민\n계좌: 신한 110-123-456789 김시험', { bank: KB, account: '110-123-456789', holder: '김시험' }, ['신한']], [`예금주: 김가상\n국민 ${ACC} 김시험`, { holder: '김가상', ...BANKED }, ['김시험']],
]);

people('N11 시트에서 이름표 칸과 값 칸이 번갈아 있는 표', [
  [`고객명\t김가상\t전화번호\t010-1234-5678\n주민번호\t${ID1}\t주소\t${ROAD}`, { name: '김가상', phone: TEL1, rrn: ID1, addr: ROAD }], [`이름\t김가상\t연락처\t010-1234-5678\n은행\t국민은행\t계좌번호\t${ACC}`, { name: '김가상', phone: TEL1, ...BANKED }],
  [`고객명\t김가상\n연락처\t010-1234-5678\n주소\t${ROAD}`, { name: '김가상', phone: TEL1, addr: ROAD }], [`고객명\n김가상\n연락처\n010-1234-5678\n일련번호\n${A1}`, { name: '김가상', phone: TEL1, serial: A1 }],
  ['고객명\t통신사\t전화번호\n김가상\tSKT\t010-1234-5678\n김시험\tKT\t010-2222-3333', { name: '김가상', phone: TEL1 }, ['통신사: SKT', '김시험 KT 010-2222-3333']],
  // 두 줄 다 이름표와 값이 번갈아 있으면 윗줄은 머리줄이 아니에요
  [`전화\t010-1234-5678\t예금주명\t김가상\n계좌\t${ACC}\t고객명\t김가상\n배송주소\t${ROAD}\t은행\t국민은행`, { phone: TEL1, holder: '김가상', name: '김가상', addr: ROAD, ...BANKED }],
]);

people('N12 대리인 이름표 뒤의 연락처 · 주민번호는 대리인 것이에요(다음 손님 이름표까지)', [
  [`[가입자]\n이름: 김가상\n주민번호: ${ID2}\n[법정대리인]\n이름: 김시험\n주민번호: ${ID3}\n연락처: 010-2222-3333`, { name: '김가상', rrn: ID2, agent: '김시험', agent_rrn: ID3, agent_phone: TEL2 }, ['[가입자]', '[법정대리인]']],
  [`가입자 정보\n김가상\n${ID2}\n법정대리인 정보\n김시험\n${ID3}\n010-2222-3333`, { name: '김가상', rrn: ID2, agent: '김시험', agent_rrn: ID3, agent_phone: TEL2 }, ['가입자 정보', '법정대리인 정보']],
  [`고객명 : 김가상\n주민번호 : ${ID2}\n법정대리인 : 김시험\n연락처 : 010-2222-3333\n주민번호 : ${ID3}`, { name: '김가상', rrn: ID2, agent: '김시험', agent_phone: TEL2, agent_rrn: ID3 }],
  [`법정대리인: 김시험 / 관계: 모 / 연락처: 010-2222-3333 / 주민번호: ${ID3}\n가입자: 김가상 / 주민번호: ${ID2}`, { agent: '김시험', agent_rel: '모', agent_phone: TEL2, agent_rrn: ID3, name: '김가상', rrn: ID2 }],
  // 어머님 · 아버님 · 보호자분처럼 높여 불러도 같은 사람이에요
  ...['어머님', '아버님'].flatMap((w) => [
    [`김가상 ${ID2}\n${w} 김시험 010-2222-3333`, { name: '김가상', rrn: ID2, agent: '김시험', agent_rel: w, agent_phone: TEL2 }], [`김가상 010-1234-5678\n${w} 010-2222-3333`, { name: '김가상', phone: TEL1, agent_phone: TEL2 }],
    [`${w} 010-2222-3333\n김가상 010-1234-5678`, { name: '김가상', phone: TEL1, agent_phone: TEL2 }], [`이름: 김가상\n주민번호: ${ID2}\n${w} 성함: 김시험\n${w} 연락처: 010-2222-3333`, { name: '김가상', rrn: ID2, agent: '김시험', agent_rel: w, agent_phone: TEL2 }],
    [`김가상 ${ID2}\n김시험(${w}) 010-2222-3333`, { name: '김가상', rrn: ID2, agent: '김시험', agent_rel: w, agent_phone: TEL2 }],
  ]),
  ...['보호자분', '대리인분'].map((w) => [`김가상 ${ID2}\n${w} 김시험 010-2222-3333`, { name: '김가상', rrn: ID2, agent: '김시험', agent_phone: TEL2 }]),
  [`김가상 ${ID2}\n엄마 김시험 ${ID3} 010-2222-3333`, { name: '김가상', rrn: ID2, agent: '김시험', agent_rel: '엄마', agent_rrn: ID3, agent_phone: TEL2 }], [`김가상 ${ID2}\n모 김시험 ${ID3} 010-2222-3333`, { name: '김가상', rrn: ID2, agent: '김시험', agent_rel: '모', agent_rrn: ID3, agent_phone: TEL2 }],
  ['이름: 김가상\n연락처(부모님): 010-2222-3333', { name: '김가상', agent_phone: TEL2 }], [`김가상\n${ID2}\n엄마 연락처: 010-2222-3333`, { name: '김가상', rrn: ID2, agent_phone: TEL2 }], ['보호자 김시험 010-2222-3333\n김가상 010-1234-5678', { agent: '김시험', agent_phone: TEL2, name: '김가상', phone: TEL1 }],
  // 대리인 칸 이름표가 따로 있으면 그냥 이름표는 손님 것이에요
  ['고객명: 김가상\n법정대리인: 김시험\n법정대리인 연락처: 010-2222-3333\n연락처: 010-1234-5678', { name: '김가상', agent: '김시험', agent_phone: TEL2, phone: TEL1 }],
  ...['엄마 연락처:', '아빠 전화번호:', '보호자번호:', '부모님번호:', '연락처(부모님):', '연락처(엄마):', '모 연락처:'].map((l) => [`${ID2}\n${l} 010-2222-3333`, { rrn: ID2, agent_phone: TEL2 }]),
  ...['엄마 주민번호:', '주민번호(대리인):', '모 주민번호:', '보호자님 주민번호:'].map((l) => [`김가상 010-1234-5678\n${l} ${ID3}`, { name: '김가상', phone: TEL1, agent_rrn: ID3 }]),
  [`김가상 010-1234-5678\n배우자 주민번호: ${ID3}`, { name: '김가상', phone: TEL1 }, [`배우자 주민번호: ${ID3}`]],
  // 아이와 부모를 한 글에 적은 것
  [`법정대리인 동의: 김시험(모) 010-2222-3333 / 미성년자 김가상 ${ID2} 010-1234-5678`, { agent: '김시험', agent_rel: '모', agent_phone: TEL2, name: '김가상', rrn: ID2, phone: TEL1 }], [`가입자(자녀) 김가상 ${ID2}\n법정대리인(모) 김시험 ${ID3} 010-2222-3333`, { name: '김가상', rrn: ID2, agent: '김시험', agent_rel: '모', agent_rrn: ID3, agent_phone: TEL2 }],
  // 이름 뒤 괄호에 적은 사이(모 · 보호자)는 그 이름의 것이에요
  [`김가상 ${ID2}\n김시험(모) 010-2222-3333`, { name: '김가상', rrn: ID2, agent: '김시험', agent_rel: '모', agent_phone: TEL2 }], [`김가상 ${ID2} / 김시험(보호자) ${ID3} / 010-2222-3333`, { name: '김가상', rrn: ID2, agent: '김시험', agent_rrn: ID3, agent_phone: TEL2 }],
  [`김가상 010-1234-5678\n김시험(배우자) 010-2222-3333`, { name: '김가상', phone: TEL1 }, ['김시험(배우자) 010-2222-3333']],
  // 계좌 뒤에 적은 사람도 이름표대로예요. 번호 없이 식구 이름만 있으면 예금주 얘기일 수 있어서 남겨요
  ...[' ', ' / ', ', '].flatMap((c) => ['대리인', '보호자', '법정대리인'].map((w) => [`이름 김가상${c}계좌 국민 ${ACC}${c}${w} 김시험 010-2222-3333`, { name: '김가상', ...BANKED, agent: '김시험', agent_phone: TEL2 }])),
  ...[' ', ' / ', ', '].flatMap((c) => ['엄마', '모', '아버지'].map((w) => [`이름 김가상${c}계좌 국민 ${ACC}${c}${w} 김시험 010-2222-3333`, { name: '김가상', ...BANKED, agent: '김시험', agent_rel: w, agent_phone: TEL2 }])),
  ...[' ', ' / ', ', '].flatMap((c) => [[`이름 김가상${c}계좌 국민 ${ACC}${c}대리인 김시험${c}관계 모${c}연락처 010-2222-3333`, { name: '김가상', ...BANKED, agent: '김시험', agent_rel: '모', agent_phone: TEL2 }], [`계좌 국민 ${ACC}${c}신청인 김가상${c}전화 010-1234-5678`, { ...BANKED, name: '김가상', phone: TEL1 }]]),
  ...[' ', ' / '].flatMap((c) => ['엄마 김시험', '배우자 김시험', '명의자 김시험'].map((w) => [`이름 김가상${c}계좌 국민 ${ACC}${c}${w}`, { name: '김가상', ...BANKED }, [w]])),
  // 이름표가 붙은 값은 그 뒤에 나온 사람의 것이 아니에요
  ...[': ', ' '].flatMap((c) => [[`전화${c}010-1234-5678 주민번호${c}${ID2} 보호자${c}김시험 관계${c}부`, { phone: TEL1, rrn: ID2, agent: '김시험', agent_rel: '부' }], [`주민번호${c}${ID2} 연락처${c}010-1234-5678 대리인${c}김시험`, { phone: TEL1, rrn: ID2, agent: '김시험' }]]),
]);

people('N13 쌍점 없는 이름표는 뒤에 그 칸 모양의 값이 있을 때만이에요', [
  ['[시험 매장] [오후 3:10] 성함 연락처 주소 부탁드립니다\n[시험 손님] [오후 3:12] 김가상\n[시험 손님] [오후 3:12] 010-1234-5678\n[시험 손님] [오후 3:13] 서울시 가상구 시험로 12 101동 202호', { name: '김가상', phone: TEL1, addr: HOME }, ['성함 연락처 주소 부탁드립니다']],
  // 영어로 쓰는 폰의 카톡도요
  [['김가상', '010-1234-5678', '서울시 가상구 시험로 12 101동 202호'].map((s) => `December 23, 2026 at 3:12 PM, 시험 손님 : ${s}`).join('\n'), { name: '김가상', phone: TEL1, addr: HOME }],
  [`[시험 매장] [오후 3:10] 은행 계좌번호 예금주 알려주세요\n[시험 손님] [오후 3:12] 국민 ${ACC} 김가상`, { ...BANKED, holder: '김가상' }, ['은행 계좌번호 예금주 알려주세요']],
  [`주소 불러주세요\n${ROAD}`, { addr: ROAD }, ['주소 불러주세요']], ['은행 가서 이체할게요\n010-1234-5678', { phone: TEL1 }, ['은행 가서 이체할게요']], ['요금제 관계 없이 제일 싼 걸로\n김가상 010-1234-5678', { name: '김가상', phone: TEL1 }, ['요금제 관계 없이 제일 싼 걸로']],
  [`예금주 동일\n국민 ${ACC}`, BANKED, ['예금주 동일']], [`주소: ${ROAD} (배송 전 전화 부탁드려요)`, { addr: `${ROAD} (배송 전 전화 부탁드려요)` }],
  ...['고객 정보', '가입자 정보', '신청자 정보', '고객 신분증', '고객 서명', '고객 소개', '고객 추천', '손님 도착', '손님 두명', '명의자 동일', '명의자 변경', '법정대리인 동의서', '대리인 위임장', '대리인 서류', '보호자 동의', '보호자 동행'].map((h) => [`${h}\n김가상\n010-1234-5678`, { name: '김가상', phone: TEL1 }, [h]]),
  ['고객 정보\n이름: 김가상\n연락처: 010-1234-5678', { name: '김가상', phone: TEL1 }, ['고객 정보']], ['법정대리인 동의서\n이름: 김가상', { name: '김가상' }, ['법정대리인 동의서']],
]);

people('N14 이름이 아닌 말은 이름이 되지 않아요', [
  ...['사장님', '점장님', '단골손님', '기기변경', '선택약정', '인터넷', '제휴카드', '오렌지', '민트', '라벤더', '하늘색', '화이트', '블랙', '실버', '티타늄', '남편', '아내', '어머니', '아버지', '가족', '경비실', '문앞', '고마워요', '이걸로요', '기존', '안심', '사진', '서류', '신분증', '여권', '면허증',
    '본인', '명의', '공기계', '중고폰', '번호표', '사은품', '복지카드', '기초수급', '장애인', '국가유공', '강남점', '우리텔', '한빛샵', '현금가', '사업자', '서비스', '시니어', '단가표', '고지서', '장려금', '안내서', '서식지', '단톡방', '채팅방', '이름표', '어머님', '사모님', '이모부', '시누이'].map((w) => [`${w}\n김가상\n010-1234-5678`, { name: '김가상', phone: TEL1 }, [w]]),
  ['김시험, [22.12.2026 15:12]\n김가상\n010-1234-5678', { name: '김가상', phone: TEL1 }], ['010-1234-5678\n고마워요', { phone: TEL1 }, ['고마워요']], [`주민 ${ID1}`, { rrn: ID1 }], [`주번 ${ID1}`, { rrn: ID1 }], ['모바일 010-1234-5678', { phone: TEL1 }], ['손전화 010-1234-5678', { phone: TEL1 }], ['사용번호 010-1234-5678', { phone: TEL1 }],
  [`우편번호 12345 ${ROAD}`, { addr: `12345 ${ROAD}` }], ...['도로명 주소:', '우편물 주소:', '현주소', '도착지'].map((l) => [`${l} ${ROAD}`, { addr: ROAD }]), [`단말기 일련번호: ${A1}`, { serial: A1 }], [`기기 일련번호: ${A1}`, { serial: A1 }], [`은행/계좌: 국민 ${ACC} 김가상`, { ...BANKED, holder: '김가상' }],
  [`송금계좌 국민 ${ACC}`, BANKED], [`은행계좌 국민 ${ACC}`, BANKED], ['명의자와 관계: 모', { agent_rel: '모' }], ...['배우자 연락처: 010-2222-3333', '추가 연락처: 010-2222-3333'].map((t) => [t, {}, [t]]),
  ...['이전', '유선', '공용', '최종', '사용', '여자', '신청', '장려금', '단톡방', '승인', '백업', '명단', '목록', '기록', '권한', '계획'].map((w) => [`${w} 010-1234-5678`, { phone: TEL1 }, [w]]),
]);

people('N15 흔한 말과 앞 글자가 같은 이름도 이름이에요', [
  ...['이상험', '정지험', '한도험', '최소험', '강원험', '주소험', '전화험', '신한험', '유심험', '이름험', '방문험', '정정험'].map((n) => [`${n}\n010-1234-5678`, { name: n, phone: TEL1 }]),
  ...['강원험', '전라험', '제주험', '경남험'].flatMap((n) => [`${n} ${ROAD} 010-1234-5678`, `010-1234-5678 ${n} ${ROAD}`].map((x) => [x, { name: n, addr: ROAD, phone: TEL1 }])), ...['서울특별시 가상구 시험로 12', '서울특별시가상구 시험로 12', '강원특별자치도 가상시 시험로 12', '전라남도 가상군 시험로 12', '경기 가상시 시험로 12', '서울가상구 시험로 12', '세종특별자치시 시험로 12'].map((a) => [`김가상 ${a} 010-1234-5678`, { name: '김가상', addr: a, phone: TEL1 }]),
  ...['206-12 101-1203', '12-3 1101-1203', '12 1101-1203', '12, 101-1203'].flatMap((n) => [`주소 서울시 가상구 시험로 ${n}, 신청인 김가상, 주민번호 ${ID1}`, `서울시 가상구 시험로 ${n} 고객 김가상 ${ID1}`].map((x) => [x, { addr: `서울시 가상구 시험로 ${n}`, name: '김가상', rrn: ID1 }])),
  ...['김희망', '이소망', '김복점', '이순점', '박말점'].map((n) => [`${n} 010-1234-5678`, { name: n, phone: TEL1 }]), ['강남점 010-1234-5678', { phone: TEL1 }, ['강남점']], ['유심망 010-1234-5678', { phone: TEL1 }, ['유심망']],
  ['이름 정지험\n전화 010-1234-5678', { name: '정지험', phone: TEL1 }], ['고객명\t한도험\n전화번호\t010-1234-5678', { name: '한도험', phone: TEL1 }], [`국민은행 ${ACC} 이상험`, { ...BANKED, holder: '이상험' }],
  // 두 사람을 붙인 글: 첫 사람만 넣어요
  [`이상험\n${ID1}\n010-1234-5678\n\n김시험\n${ID3}\n010-2222-3333`, { name: '이상험', rrn: ID1, phone: TEL1 }, [ID3, '010-2222-3333', '김시험']], [`정지험\n${ID2}\n김시험\n${ID3}`, { name: '정지험', rrn: ID2 }, [ID3, '김시험']],
  // 이름과 전화는 같은 사람 것이어야 해요. 한 줄 · 여러 줄이 섞여도요
  ['김가상\n010-1234-5678\n김시험 010-2222-3333', { name: '김가상', phone: TEL1 }, ['김시험 010-2222-3333']], [`김가상\n${ID1}\n010-1234-5678\n\n김시험 010-2222-3333 ${ID3}`, { name: '김가상', rrn: ID1, phone: TEL1 }, [`김시험 010-2222-3333 ${ID3}`]],
  [`010-1234-5678 김가상\n010-2222-3333 김시험`, { phone: TEL1, name: '김가상' }, ['010-2222-3333 김시험']], ['이전 010-2222-3333\n김가상 010-1234-5678', { name: '김가상', phone: TEL1 }, ['이전 010-2222-3333']],
  // 이름 후보가 여럿이면 전화에 가까운 것 · 예금주와 같은 것이에요
  ['가시험\n김가상\n010-1234-5678', { name: '김가상', phone: TEL1 }, ['가시험']], [`김가상\n가시험\n국민은행 ${ACC} 김가상\n010-1234-5678`, { name: '김가상', ...BANKED, holder: '김가상', phone: TEL1 }, ['가시험']],
]);

people('N19 두세 사람을 적은 글: 한 사람의 묶음에서만 값을 꺼내요', [
  // 다른 사람 이름 아래에 줄마다 적은 값
  [`배우자 김시험\n010-2222-3333\n${ID3}\n김가상\n010-1234-5678\n${ID1}`, { name: '김가상', phone: TEL1, rrn: ID1 }, ['배우자 김시험', '010-2222-3333', ID3]], ['담당자 김시험\n010-2222-3333\n김가상\n010-1234-5678', { name: '김가상', phone: TEL1 }, ['담당자 김시험', '010-2222-3333']],
  ['배우자: 김시험\n연락처: 010-2222-3333\n고객명: 김가상\n연락처: 010-1234-5678', { name: '김가상', phone: TEL1 }, ['배우자: 김시험', '연락처: 010-2222-3333']], [`김가상\n${ID1}\n[배우자]\n김시험\n010-2222-3333`, { name: '김가상', rrn: ID1 }, ['[배우자]', '김시험', '010-2222-3333']],
  // 첫 사람에게 없는 값을 둘째 사람 것으로 채우지 않아요
  [`가입자 김가상 ${ROAD}\n\n김시험\n010-2222-3333`, { name: '김가상', addr: ROAD }, ['김시험', '010-2222-3333']], [`고객명: 김가상\n주소: ${ROAD}\n고객명: 김시험\n연락처: 010-2222-3333`, { name: '김가상', addr: ROAD }, ['고객명: 김시험', '연락처: 010-2222-3333']],
  [`김가상 ${ID2}\n엄마 김시험 ${ID3}\n아빠 이시험 010-2222-3333`, { name: '김가상', rrn: ID2, agent: '김시험', agent_rel: '엄마', agent_rrn: ID3 }, ['아빠 이시험 010-2222-3333']],
  [`고객명: 김가상\n연락처: 010-1234-5678\n고객명: 김시험\n고객 주민번호: ${ID3}`, { name: '김가상', phone: TEL1 }, ['고객명: 김시험', `고객 주민번호: ${ID3}`]], [`가입자: 김가상 / 연락처: 010-1234-5678\n가입자: 김시험 / 고객 연락처: 010-2222-3333 / 배송지: ${ROAD}`, { name: '김가상', phone: TEL1 }, [`가입자: 김시험 / 고객 연락처: 010-2222-3333 / 배송지: ${ROAD}`]],
  // 이름표가 있는 사람이 손님이면 값도 그 사람 것이에요
  [`김시험\n010-2222-3333\n김가상(본인) ${ID1}`, { name: '김가상', rrn: ID1 }, ['김시험', '010-2222-3333']], [`고객명: 김가상\n이시험 010-2222-3333\n고객 주민번호: ${ID1}`, { name: '김가상', rrn: ID1 }, ['이시험 010-2222-3333']],
  ['김시험\n010-2222-3333\n고객 김가상\n010-1234-5678', { name: '김가상', phone: TEL1 }, ['김시험', '010-2222-3333']], ['신청인: 이시험\n가입자: 김가상\n연락처: 010-1234-5678', { name: '김가상', phone: TEL1 }, ['신청인: 이시험']],
  ['김가상 010-1234-5678\n실사용자: 이시험\n연락처: 010-2222-3333', { name: '김가상', phone: TEL1 }, ['실사용자: 이시험', '연락처: 010-2222-3333']], [`${ID3}\n김가상 010-1234-5678 ${ID1}`, { name: '김가상', phone: TEL1, rrn: ID1 }, [ID3]],
  // 이름만 적은 사람은 받는 사람일 수 있어서 주소는 그대로 써요
  [`김가상\n${ROAD}\n김시험\n010-2222-3333\n${ID3}`, { name: '김시험', phone: TEL2, rrn: ID3, addr: ROAD }, ['김가상']],
  // 누구 번호인지 한 줄로 적은 것. 다음 줄부터는 손님 얘기예요
  ['엄마 010-2222-3333\n김가상\n010-1234-5678', { agent_phone: TEL2, name: '김가상', phone: TEL1 }], ['엄마\n010-2222-3333\n김가상\n010-1234-5678', { agent_phone: TEL2, name: '김가상', phone: TEL1 }, ['엄마']], ['김가상 어머니 010-2222-3333\n010-1234-5678', { name: '김가상', agent_phone: TEL2, phone: TEL1 }],
  [`엄마 김시험 010-2222-3333\n010-1234-5678\n${ID2}\n김가상`, { agent: '김시험', agent_rel: '엄마', agent_phone: TEL2, name: '김가상', phone: TEL1, rrn: ID2 }], ['실장: 이시험\n010-2222-3333\n김가상\n010-1234-5678', { name: '김가상', phone: TEL1 }, ['실장: 이시험', '010-2222-3333']],
  ['비상연락처\n010-2222-3333\n김가상\n010-1234-5678', { name: '김가상', phone: TEL1 }, ['비상연락처: 010-2222-3333']], ['배우자\n김시험\n010-2222-3333\n본인\n김가상\n010-1234-5678', { name: '김가상', phone: TEL1 }, ['배우자', '김시험', '010-2222-3333', '본인']],
  // 번호 뒤에 누구 것인지 적은 것
  [`010-2222-3333(엄마)\n${ID2}\n김가상`, { agent_phone: TEL2, agent_rel: '엄마', rrn: ID2, name: '김가상' }], ['010-2222-3333 엄마\n010-1234-5678 본인\n김가상', { agent_phone: TEL2, agent_rel: '엄마', phone: TEL1, name: '김가상' }], ['010-2222-3333 (배우자)\n김가상 010-1234-5678', { name: '김가상', phone: TEL1 }, ['010-2222-3333 (배우자)']],
  // 번호를 먼저 적고 누구인지 뒤에 적은 줄. 빗금으로 나눴으면 다른 얘기예요
  [`010-2222-3333 ${ID3} 보호자 김시험\n010-1234-5678 김가상`, { agent: '김시험', agent_phone: TEL2, agent_rrn: ID3, name: '김가상', phone: TEL1 }], [`010-2222-3333 아내 김시험\n010-1234-5678 가입자 김가상\n${ID1}`, { name: '김가상', phone: TEL1, rrn: ID1 }, ['010-2222-3333 아내 김시험']],
  [`010-2222-3333 ${ROAD} 보호자 김시험\n010-1234-5678 김가상`, { agent: '김시험', agent_phone: TEL2, addr: ROAD, name: '김가상', phone: TEL1 }],
  [`[가입자]\n김가상\n010-1234-5678\n010-2222-3333 ${ID3} 본인 김시험`, { name: '김가상', phone: TEL1 }, ['[가입자]', `010-2222-3333 ${ID3} 본인 김시험`]], ['김가상\n010-1234-5678 (본인)\n010-2222-3333 (엄마번호)', { name: '김가상', phone: TEL1, agent_phone: TEL2, agent_rel: '엄마' }],
  ['010-1234-5678 / 담당자 이시험\n김가상', { name: '김가상', phone: TEL1 }, ['담당자 이시험']], ['김시험(배우자) 010-2222-3333', {}, ['김시험(배우자) 010-2222-3333']],
  // 신청서 사이에 적은 담당자 · 추천인: 이름만 적은 것이면 손님 신청서가 이어지고, 배우자 뒤의 값은 배우자 것일 수 있어서 남겨요
  [`고객명: 김가상\n담당자: 이시험\n연락처: 010-1234-5678\n주민번호: ${ID1}`, { name: '김가상', phone: TEL1, rrn: ID1 }, ['담당자: 이시험']], [`고객명: 김가상\n연락처: 010-1234-5678\n추천인: 이시험\n주민번호: ${ID1}\n주소: ${ROAD}`, { name: '김가상', phone: TEL1, rrn: ID1, addr: ROAD }, ['추천인: 이시험']],
  // 직함 앞뒤에 이름이 다 있으면 뒤 사람의 직함이에요
  ...['실장', '점장', '매니저'].flatMap((w) => [[`이름 김가상 주민번호 ${ID1} ${w} 이시험 연락처 010-2222-3333`, { name: '김가상', rrn: ID1 }, [`${w} 이시험 연락처 010-2222-3333`]]]),
  // 이름이 따로 있으면 식구 · 직원 · 받는 분을 손님으로 고르지 않아요
  ...['실장', '동생', '점장님', '친구', '받는분'].flatMap((w) => [[`김가상\n${w} 이시험 010-2222-3333`, {}, ['김가상', `${w} 이시험 010-2222-3333`]], [`김가상 / ${w} 이시험 010-2222-3333`, {}, [`김가상 / ${w} 이시험 010-2222-3333`]]]),
  // 손님 번호가 이미 있으면 담당자 다음의 연락처는 누구 것인지 몰라서 안 넣어요
  ...['담당자', '추천인', '실장', '동생'].flatMap((w) => [': ', ' '].map((c) => [`고객명${c}김가상\n주민번호${c}${ID1}\n${w}${c}이시험\n연락처${c}010-2222-3333`, { name: '김가상', rrn: ID1 }, [`${w}${c}이시험`, `연락처${c}010-2222-3333`]])),
  ...['실장', '점장', '동생'].map((w) => [`주민번호 ${ID1} 이름 김가상 연락처 010-1234-5678 주소 ${ROAD} 101동 202호 ${w} 이시험 연락처 010-2222-3333`, { name: '김가상', phone: TEL1, rrn: ID1, addr: `${ROAD} 101동 202호` }, [`${w} 이시험 연락처 010-2222-3333`]]),
  ['담당자: 이시험\n연락처: 010-2222-3333\n고객명: 김가상\n연락처: 010-1234-5678', { name: '김가상', phone: TEL1 }, ['담당자: 이시험', '연락처: 010-2222-3333']],
  [`고객명: 김가상\n연락처: 010-1234-5678\n배우자: 김시험\n주민번호: ${ID3}`, { name: '김가상', phone: TEL1 }, ['배우자: 김시험', `주민번호: ${ID3}`]], [`배우자: 김시험\n연락처: 010-2222-3333\n고객명: 김가상\n주민번호: ${ID1}`, { name: '김가상', rrn: ID1 }, ['배우자: 김시험', '연락처: 010-2222-3333']],
  [`이름: 김가상 / 추천인: 010-2222-3333 / 연락처: 010-1234-5678 / 주민번호: ${ID1}`, { name: '김가상', phone: TEL1, rrn: ID1 }, ['추천인: 010-2222-3333']], ['추천인: 010-2222-3333 / 이름: 김가상 / 휴대폰: 010-1234-5678', { name: '김가상', phone: TEL1 }, ['추천인: 010-2222-3333']],
  ['보호자: 010-2222-3333 / 이름: 김가상 / 연락처: 010-1234-5678', { agent_phone: TEL2, name: '김가상', phone: TEL1 }],
  // 이름표 없이 끼어든 사람: 신청서가 이어지면 손님 것, 같은 칸이 또 나오면 그 사람의 신청서예요
  [`고객명: 김가상\n이시험 010-2222-3333\n주민번호: ${ID1}`, { name: '김가상', rrn: ID1 }, ['이시험 010-2222-3333']], ...['고객명: ', ''].map((l) => [`${l}김가상\n연락처: 010-1234-5678\n김시험\n연락처: 010-2222-3333\n주민번호: ${ID3}`, { name: '김가상', phone: TEL1 }, ['김시험', '연락처: 010-2222-3333', `주민번호: ${ID3}`]]),
  [`김가상 010-1234-5678\n국민은행 ${ACC} / 김시험\n${ID1}`, { name: '김가상', phone: TEL1, rrn: ID1, ...BANKED, holder: '김시험' }],
  // 번호를 먼저 적고 이름을 뒤에 적은 글
  [`010-1234-5678\n김가상\n${ID3}\n010-2222-3333\n김시험`, { name: '김가상', phone: TEL1 }, [ID3, '010-2222-3333', '김시험']],
  // 빈칸으로 둔 이름표는 묶음의 머리말이 아니에요
  [`고객명: 김가상\n법정대리인:\n연락처: 010-1234-5678\n주민번호: ${ID1}`, { name: '김가상', phone: TEL1, rrn: ID1 }, ['법정대리인:']], ['추천인:\n이름: 김가상\n연락처: 010-1234-5678', { name: '김가상', phone: TEL1 }, ['추천인:']],
  ['추천인: 없음\n김가상\n010-1234-5678', { name: '김가상', phone: TEL1 }, ['추천인: 없음']], ['배우자 김시험 010-2222-3333\n010-1234-5678', { phone: TEL1 }, ['배우자 김시험 010-2222-3333']],
  // 계좌 뒤에 적은 다른 사람의 번호, 이름표가 붙은 손님 번호 뒤의 다른 사람
  ...[' ', ' / ', ', '].flatMap((c) => ['배우자', '남편', '담당자', '추천인', '실장', '사용자'].map((w) => [`김가상 ${ID1}${c}계좌 국민 ${ACC}${c}${w} 이시험 010-2222-3333`, { name: '김가상', rrn: ID1, ...BANKED }, [`${w} 이시험 010-2222-3333`]])),
  ...[': ', ' '].flatMap((c) => ['배우자', '담당자', '추천인'].map((w) => [`연락처${c}010-1234-5678 ${w}${c}이시험`, { phone: TEL1 }, [`${w}${c}이시험`]])),
  // 손님 이름 뒤에 이어 적은 다른 사람의 칸
  ['성명 김가상 배우자 연락처 010-2222-3333', { name: '김가상' }, ['배우자 연락처 010-2222-3333']], ['성함 김가상 남편 번호 010-2222-3333', { name: '김가상' }, ['남편 번호 010-2222-3333']], ['성명 김가상 배우자 이시험 010-2222-3333', { name: '김가상' }, ['배우자 이시험 010-2222-3333']],
  ['성명 김가상 엄마 연락처 010-2222-3333', { name: '김가상', agent_phone: TEL2 }], ['성명 김가상 엄마 010-2222-3333', { name: '김가상', agent_phone: TEL2 }], ['성명 김가상 엄마 김시험 010-2222-3333', { name: '김가상', agent: '김시험', agent_rel: '엄마', agent_phone: TEL2 }],
  ['성명 김가상 연락처 010-1234-5678 배우자 연락처 010-2222-3333', { name: '김가상', phone: TEL1 }, ['배우자 연락처 010-2222-3333']], ['성명: 김가상 어머니 명의', {}, ['성명: 김가상 어머니 명의']], ['성명 김가상 어머니 명의', {}, ['성명 김가상 어머니 명의']],
]);

people('N16 계좌 · 일련번호의 끝 다섯 자리는 우편번호가 아니에요', [
  [`김가상 010-1234-5678 국민은행 ${ACC} ${HOME}`, { name: '김가상', phone: TEL1, ...BANKED, addr: HOME }], [`S26 블랙 ${S1} ${ROAD}`, { addr: ROAD }, [`S26 블랙 ${S1}`]], [`국민은행 ${ACC} ${HOME}`, { ...BANKED, addr: HOME }], [`(12345) ${ROAD}`, { addr: `(12345) ${ROAD}` }], [`12345 ${ROAD}`, { addr: `12345 ${ROAD}` }],
]);

people('N19 다른 사람 · 다른 쓰임의 번호는 손님 전화가 아니에요', [
  ...['비상연락처', '비상 연락처:', '배우자 연락처:', '남편 번호', '집 전화', '직장 전화', '판매사 연락처:', '매장 번호', '받는분 연락처:', '신규번호', '희망번호:', '세컨번호'].map((l) => [`김가상 ${ID1}\n${l} 010-2222-3333`, { name: '김가상', rrn: ID1 }, [`${l} 010-2222-3333`]]),
  [`김가상 ${ID1}\n비상 연락처: 010-2222-3333\n연락처: 010-1234-5678`, { name: '김가상', rrn: ID1, phone: TEL1 }, ['비상 연락처: 010-2222-3333']], ['이름: 김가상\n희망번호: 010-2222-3333\n현재번호: 010-1234-5678', { name: '김가상', phone: TEL1 }, ['희망번호: 010-2222-3333']],
  // 개통할 번호가 따로 있으면 그것이 손님 전화예요
  ['연락처: 010-2222-3333\n개통번호: 010-1234-5678', { phone: TEL1 }, ['연락처: 010-2222-3333']], ['김가상\n판매사 연락처: 010-2222-3333', {}, ['김가상', '판매사 연락처: 010-2222-3333']], ['담당자: 김시험 010-2222-3333', {}, ['담당자: 김시험 010-2222-3333']],
  // 이름이나 번호 앞에 식구 · 직원이라고 적은 것
  ...['동생', '여동생', '누나', '언니', '오빠', '형', '부인', '아들', '딸', '이모', '할머니', '할아버지', '시어머니', '조카', '친구', '지인', '실장', '점장', '팀장', '과장', '매니저', '직원', '상담사'].flatMap((w) => [
    [`김가상 ${ID1} / ${w} 이시험 010-2222-3333`, { name: '김가상', rrn: ID1 }, [`${w} 이시험 010-2222-3333`]], [`김가상 ${ID1}\n${w} 010-2222-3333`, { name: '김가상', rrn: ID1 }, [`${w} 010-2222-3333`]],
    [`이름 김가상 / 계좌 국민 ${ACC} / ${w} 이시험 010-2222-3333`, { name: '김가상', ...BANKED }, [`${w} 이시험 010-2222-3333`]],
  ]),
  // 다른 손님이 없으면 그 사람이 손님이에요. '실장님'처럼 부르는 말, 손님 이름 뒤의 직함과 '(아들)'은 다른 사람이 아니고요
  ...['동생', '아들', '형', '이모'].flatMap((w) => [`${w} 김가상 010-1234-5678 ${ID1}`, `${w} 김가상\n010-1234-5678\n${ID1}`].map((x) => [x, { name: '김가상', phone: TEL1, rrn: ID1 }, [w]])), ...['실장님', '형님', '사장님'].map((w) => [`${w} 010-1234-5678 김가상`, { name: '김가상', phone: TEL1 }, [w]]),
  [`동생 이시험\n010-2222-3333\n김가상\n010-1234-5678`, { name: '김가상', phone: TEL1 }, ['동생 이시험', '010-2222-3333']], ['실장 이시험 010-2222-3333\n김가상\n010-1234-5678', { name: '김가상', phone: TEL1 }, ['실장 이시험 010-2222-3333']], [`010-1234-5678\n${ID1}\n점장 이시험`, { phone: TEL1, rrn: ID1 }, ['점장 이시험']],
  [`김가상 ${ID1}\n동생 연락처: 010-2222-3333`, { name: '김가상', rrn: ID1 }, ['동생 연락처: 010-2222-3333']], [`김가상 ${ID1}\n010-2222-3333 동생`, { name: '김가상', rrn: ID1 }, ['010-2222-3333 동생']], [`김가상 ${ID1} / 이시험(동생) 010-2222-3333`, { name: '김가상', rrn: ID1 }, ['이시험(동생) 010-2222-3333']],
  // 이름을 먼저 적은 줄이면 그 뒤의 번호는 그 사람 것이에요. 끝에 적은 다른 사람의 것이 아니고요
  ...['동생', '남편', '배우자', '친구'].map((w) => [`김가상 010-1234-5678 ${ID1} ${w} 이시험`, { name: '김가상', phone: TEL1, rrn: ID1 }, [`${w} 이시험`]]), [`김가상 ${ID2} 엄마 김시험`, { name: '김가상', rrn: ID2, agent: '김시험', agent_rel: '엄마' }],
  ...['동생', '남편'].map((w) => [`${ID1} ${w} 010-2222-3333\n김가상`, { name: '김가상', rrn: ID1 }, [`${w} 010-2222-3333`]]),
  ...['오빠', '조카', '손자', '장모', '사위', '부인'].map((w) => [`${w}: 이시험 010-2222-3333\n김가상 010-1234-5678`, { name: '김가상', phone: TEL1 }, [`${w}: 이시험 010-2222-3333`]]),
  ...['형님', '누님', '실장님', '점장님'].flatMap((w) => [[`${w} 이시험 010-2222-3333\n김가상 010-1234-5678`, { name: '김가상', phone: TEL1 }, [`${w} 이시험 010-2222-3333`]], [`${w} 김가상 010-1234-5678`, { name: '김가상', phone: TEL1 }, [w]], ]),
  // '님'을 붙여 부르는 말 뒤의 낱말은 그 사람의 이름도 칸도 아니에요
  ...['신규', '기변', '번호이동', '개통', '조회', '이동', '유심', '문의', '가입', '이분', '명변', '한테', '번호', '폰', '전화', '엄마랑'].flatMap((w) => ['실장님', '형님'].map((c) => [`${c} ${w} 010-1234-5678 김가상`, { name: '김가상', phone: TEL1 }, ['번호', '가입', '폰', '전화'].includes(w) ? [c] : [`${c} ${w}`]])),
  ...['성함', '정보', '인적사항', '안녕하세요', '신규요', '부탁드려요'].flatMap((w) => ['실장님', '점장님', '형님'].map((c) => [`${c} ${w}\n김가상\n010-1234-5678`, { name: '김가상', phone: TEL1 }, [`${c} ${w}`]])),
  // 높여 부르는 말 · 다른 식구 말도 같아요
  ...['남편분', '아내분', '동생분', '배우자분', '친구분', '따님', '아드님', '시어머님', '큰아버지', '할머님', '신랑', '신부', '남자친구', '여친', '사촌', '사촌동생', '처제', '처남', '형부', '손주', '막내', '이모부', '장모님', '사돈', '동서', '담당자분', '직원분'].flatMap((w) => [
    [`김가상 ${ID1}\n${w} 010-2222-3333`, { name: '김가상', rrn: ID1 }, [`${w} 010-2222-3333`]], [`${w} 010-2222-3333\n김가상 010-1234-5678`, { name: '김가상', phone: TEL1 }, [`${w} 010-2222-3333`]],
    [`${w}: 이시험\n연락처: 010-2222-3333\n이름: 김가상\n연락처: 010-1234-5678`, { name: '김가상', phone: TEL1 }, [`${w}: 이시험`, '연락처: 010-2222-3333']], [`${w} 이시험 010-2222-3333\n김가상 010-1234-5678`, { name: '김가상', phone: TEL1 }, [`${w} 이시험 010-2222-3333`]],
    [`${w} 연락처: 010-2222-3333\n이름: 김가상\n연락처: 010-1234-5678`, { name: '김가상', phone: TEL1 }, [`${w} 연락처: 010-2222-3333`]],
  ]),
  // 두 글자 이름
  ...['동생', '남편', '실장', '친구분'].map((w) => [`${w} 이솔 010-2222-3333 / 이름 김가상 / 연락처 010-1234-5678`, { name: '김가상', phone: TEL1 }, [`${w} 이솔 010-2222-3333`]]),
  // 그 사람의 번호를 이름표 칸이나 다음 줄에 따로 적은 것
  ...['동생: ', '동생 ', '아들: ', '형 ', '실장: ', '실장 ', '점장 '].flatMap((w) => [
    [`${w}이시험 / 연락처: 010-2222-3333 / 이름: 김가상 / 연락처: 010-1234-5678`, { name: '김가상', phone: TEL1 }, [`${w}이시험 / 연락처: 010-2222-3333`]], [`${w}이시험\n010-2222-3333\n김가상\n010-1234-5678`, { name: '김가상', phone: TEL1 }, [`${w}이시험`, '010-2222-3333']],
  ]),
  ...['동생: ', '아들 ', '누나: '].flatMap((w) => [[`이름: 김가상 / 연락처: 010-1234-5678 / ${w}이시험 / 주민번호: ${ID3}`, { name: '김가상', phone: TEL1 }, [`${w}이시험 / 주민번호: ${ID3}`]], [`${w}이시험\n주민번호: ${ID3}\n이름: 김가상\n연락처: 010-1234-5678`, { name: '김가상', phone: TEL1 }, [`${w}이시험`, `주민번호: ${ID3}`]]]),
  [`아들: 김가상\n주민번호: ${ID2}\n엄마: 김시험\n연락처: 010-2222-3333`, { name: '김가상', rrn: ID2, agent: '김시험', agent_rel: '엄마', agent_phone: TEL2 }, ['아들']], ['점장: 이시험\n연락처: 010-1234-5678', {}, ['점장: 이시험', '연락처: 010-1234-5678']],
  ['김가상 과장 010-1234-5678', { phone: TEL1 }, ['김가상 과장']], ['김가상(아들) 010-1234-5678\n김시험(모) 010-2222-3333', { name: '김가상', phone: TEL1, agent: '김시험', agent_rel: '모', agent_phone: TEL2 }, ['(아들)']],
  [`아들 김가상 ${ID2}\n엄마 김시험 010-2222-3333`, { name: '김가상', rrn: ID2, agent: '김시험', agent_rel: '엄마', agent_phone: TEL2 }, ['아들']], ['가형식 010-1234-5678', { name: '가형식', phone: TEL1 }], ['김가형 010-1234-5678', { name: '김가형', phone: TEL1 }],
]);

people('N20 빗금 · 쉼표 · 세로줄로 이은 한 줄', [
  ...['/', ', ', ' | ', ' / ', ',', ' '].map((s) => [`김가상${s}${ID1}${s}010-1234-5678`, { name: '김가상', rrn: ID1, phone: TEL1 }]), ['김가상: 010-1234-5678', { name: '김가상', phone: TEL1 }], ['김가상(010-1234-5678)', { name: '김가상', phone: TEL1 }], ['1. 김가상 010-1234-5678', { name: '김가상', phone: TEL1 }],
  [`${HOME} / 김가상 / 010-1234-5678`, { name: '김가상', phone: TEL1, addr: HOME }], [`${HOME} 김가상 010-1234-5678`, { name: '김가상', phone: TEL1, addr: HOME }], [`김가상,010-1234-5678,${HOME},국민은행 ${ACC}`, { name: '김가상', phone: TEL1, addr: HOME, ...BANKED }], [`김가상/국민은행 ${ACC}`, BANKED, ['김가상']],
]);

test('N20 이름 · 주민번호 · 전화 · 주소 · 계좌를 어떤 차례 · 어떤 나눔표로 이어 적어도 같은 칸이에요', () => {
  for (const home of [HOME, ROAD, '경기도 가상시 시험로 251', '서울시 가상구 시험동 12-3', '서울시 가상구 시험로 12 1101-1203']) {
  const parts = { name: ['김가상', { name: '김가상' }], rrn: [ID1, { rrn: ID1 }], phone: ['010-1234-5678', { phone: TEL1 }], addr: [home, { addr: home }], acct: [`국민은행 ${ACC}`, BANKED] };
  const orders = (xs) => (xs.length < 2 ? [xs] : xs.flatMap((x, i) => orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])));
  for (const p of [...orders(Object.keys(parts)), ...orders(['name', 'phone', 'addr'])]) for (const sep of ['\n', '/', ' / ', ',', ', ', '|', ' | ', '\t', ' ', '; ', ' - ']) {
    // 빈칸으로 계좌 바로 뒤에 적은 이름은 예금주예요
    const mine = sep === ' ' && p.indexOf('name') === p.indexOf('acct') + 1 && p.includes('acct') ? { holder: '김가상' } : { name: '김가상' };
    const text = p.map((k) => parts[k][0]).join(sep);
    assert.deepEqual(cust(text), { values: Object.assign({}, ...p.filter((k) => k !== 'name').map((k) => parts[k][1]), mine), rest: [] }, JSON.stringify(text));
  }
  }
});

people('N21 은행 · 계좌 · 예금주를 어떤 차례로 적어도, 줄임말 은행도', [
  ...[`계좌: ${ACC} 국민은행 김가상`, `계좌: ${ACC} (국민은행, 김가상)`, `계좌: 국민은행 김가상 ${ACC}`, `계좌: 김가상 국민은행 ${ACC}`, `계좌: 국민은행/${ACC}/김가상`, `${ACC} 국민은행 김가상`, `국민은행 계좌번호 ${ACC} 예금주 김가상`, `KB국민은행 김가상 ${ACC}`, `국민 은행 ${ACC} 김가상`].map((t) => [t, { ...BANKED, holder: '김가상' }]),
  [`국민은행 ${ACC} 원가상 / 010-1234-5678`, { ...BANKED, holder: '원가상', phone: TEL1 }], // 성이 '원'인 이름은 돈이 아니에요
  [`우체국 계좌번호 ${ACC} 예금주 김가상\n010-1234-5678`, { bank: '우체국', account: ACC, holder: '김가상', phone: TEL1 }],
  ...Object.entries({ 부산: '부산은행', 대구: 'iM뱅크', 광주: '광주은행', 전북: '전북은행', 경남: '경남은행', 농협중앙회: '농협은행', 단위농협: '농협은행', MG: '새마을금고', 미래에셋: '미래에셋증권', 한투: '한국투자증권', 키움: '키움증권', 새마을: '새마을금고', 신협: '신협', 토스: '토스뱅크' })
    .map(([w, bank]) => [`계좌: ${w} ${ACC} 김가상`, { bank, account: ACC, holder: '김가상' }]),
  // 시트 한 줄에 손님 이름과 예금주가 같은 이름으로 두 번
  [`김가상\t010-1234-5678\t국민은행\t${ACC}\t김가상`, { name: '김가상', phone: TEL1, ...BANKED, holder: '김가상' }],
]);

people('N22 이름표 하나 뒤에 값을 여럿 적은 줄', [
  [`성함: 김가상 ${ID1} 010-1234-5678`, { name: '김가상', rrn: ID1, phone: TEL1 }], [`고객명 : 김가상 / 010-1234-5678 / ${ID1}`, { name: '김가상', rrn: ID1, phone: TEL1 }], [`이름: 김가상 (${ID1})`, { name: '김가상', rrn: ID1 }], ['연락처: 010-1234-5678 / 010-2222-3333', { phone: TEL1 }, ['010-2222-3333']],
  ['연락처: 010-1234-5678 2시 이후 통화 가능', { phone: TEL1 }, ['2시 이후 통화 가능']], [`주민번호: ${ID1} 발급일 2020.01.01`, { rrn: ID1 }, ['발급일 2020.01.01']], ['보호자 김시험 010-2222-3333', { agent: '김시험', agent_phone: TEL2 }], [`법정대리인: 김시험 ${ID3} 010-2222-3333`, { agent: '김시험', agent_rrn: ID3, agent_phone: TEL2 }],
  // 쌍점 없는 일련번호는 뒤에 다른 이름표가 이어져도 바로 뒤의 것만 봐요. 관계 칸의 '부'는 다음 이름표의 앞말이 아니에요
  [`HP 010-1234-5678 / S/N ${A1} / 배송지 ${ROAD} / 이름 김가상`, { phone: TEL1, serial: A1, addr: ROAD, name: '김가상' }],
  [`고객명: 김가상 주민번호: ${ID2} 대리인명: 김시험 관계: 부 휴대폰: 010-2222-3333 주민번호: ${ID3}`, { name: '김가상', rrn: ID2, agent: '김시험', agent_rel: '부', agent_phone: TEL2, agent_rrn: ID3 }],
]);

people('N23 모르는 이름표에서도 앞 값이 끊겨요', [
  ['이름: 김가상 통신사: SKT 전화번호: 010-1234-5678', { name: '김가상', phone: TEL1 }, ['통신사: SKT']], ['이름: 김가상 / 통신사: KT / 연락처: 010-1234-5678', { name: '김가상', phone: TEL1 }, ['통신사: KT']], [`주소: ${ROAD} 요금제: 가상요금제 기종: S26 울트라`, { addr: ROAD }, ['요금제: 가상요금제 기종: S26 울트라']],
  ['성함:김가상연락처:010-1234-5678', { name: '김가상', phone: TEL1 }], ['이름: 김가상 생년월일: 90.01.01', { name: '김가상' }, ['생년월일: 90.01.01']],
  // 무엇을 하라는 말(입금 · 환불 · 택배)은 다른 사람의 이름표가 아니에요
  [`환불: 국민은행 ${ACC} 김가상`, { ...BANKED, holder: '김가상' }, ['환불']], [`예약금 10만원 입금: 국민은행 ${ACC} 예금주 김가상`, { ...BANKED, holder: '김가상' }, ['예약금 10만원 입금']], ['페이백: 20만원', {}, ['페이백: 20만원']],
  [`택배: ${ROAD}`, { addr: ROAD }, ['택배']], [`배송: 김가상 010-1234-5678 ${ROAD}`, { name: '김가상', phone: TEL1, addr: ROAD }, ['배송']],
]);

people('N24 지역 이름으로 시작해도 길 이름과 번지가 있어야 주소예요', [
  ...['서울 매장으로 갈게요', '경기도 사는데 택배로 받을게요', '대전인데 택배로 보내주세요', '다시 택배로 2개 보내주세요'].map((t) => [`${t}\n김가상 010-1234-5678`, { name: '김가상', phone: TEL1 }, [t]]), ['서울 사는데 번호이동으로 하고 싶어요 010-1234-5678', { phone: TEL1 }, ['서울 사는데 번호이동으로 하고 싶어요']],
  // 주소 칸에 적은 주소는 뒤에 받는 사람 이름이 붙어도 손님이 받을 곳이에요
  ...['주소: ', '택배주소 ', '배송지: '].flatMap((l) => [[`이름: 김가상\n연락처: 010-1234-5678\n${l}${ROAD} 101동 202호 이시험`, { name: '김가상', phone: TEL1, addr: `${ROAD} 101동 202호` }, ['이시험']], [`이름: 김가상\n연락처: 010-1234-5678\n${l}${ROAD} 101동 202호 이시험 010-2222-3333`, { name: '김가상', phone: TEL1, addr: `${ROAD} 101동 202호` }, ['이시험 010-2222-3333']]]),
  // 주소에 이어 적은 전화 · 주민번호는 주소가 아니에요
  [`주소: ${ROAD} 101동 202호 (김가상 010-1234-5678)`, { name: '김가상', phone: TEL1, addr: `${ROAD} 101동 202호` }], [`이름: 김가상\n주소: ${ROAD} 101동 202호 (이시험 010-2222-3333)`, { name: '김가상', addr: `${ROAD} 101동 202호` }, ['(이시험 010-2222-3333)']],
  [`이름: 김가상\n주소: ${ROAD} 101동 202호 010-1234-5678`, { name: '김가상', phone: TEL1, addr: `${ROAD} 101동 202호` }], [`주소: ${ROAD} 101동 202호 김가상 ${ID1}`, { name: '김가상', rrn: ID1, addr: `${ROAD} 101동 202호` }],
  // 주소 뒤에 이어 적은 부탁 · 회사 이름은 주소가 아니에요
  [`받는분 김가상 010-1234-5678 ${ROAD} 101동 202호 부재시 경비실`, { name: '김가상', phone: TEL1, addr: `${ROAD} 101동 202호` }, ['부재시 경비실']], [`김가상 010-1234-5678 ${ROAD} 5층 (주)가상`, { name: '김가상', phone: TEL1, addr: `${ROAD} 5층` }, ['(주)가상']],
]);

people("N24 '주소:' 뒤에 한 줄로 이어 적은 은행 · 계좌 · 예금주는 주소가 아니에요", [
  ...[', ', ' ', ',', '  '].map((j) => [`이름: 김가상, 연락처: 010-1234-5678, 주소: ${HOME}${j}국민은행 ${ACC}`, { name: '김가상', phone: TEL1, addr: HOME, bank: '국민은행', account: ACC }]),
  ...['주소: ', '택배주소: ', '배송지: '].map((l) => [`${l}${HOME}, 국민은행 ${ACC} 김가상`, { addr: HOME, bank: '국민은행', account: ACC, holder: '김가상' }]),
  [`주소: ${HOME}, 국민은행 김가상 ${ACC}`, { addr: HOME, bank: '국민은행', account: ACC, holder: '김가상' }], [`주소: ${HOME} (국민은행 ${ACC} 김가상)`, { addr: HOME, bank: '국민은행', account: ACC, holder: '김가상' }],
  [`주소: ${HOME}, ${ACC} 국민은행`, { addr: HOME, bank: '국민은행', account: ACC }], [`주소: ${HOME}, 카카오뱅크 3333-01-1234567`, { addr: HOME, bank: '카카오뱅크', account: '3333-01-1234567' }],
  // 뒤의 부탁은 지금처럼 주소에 둬요. 계좌 앞까지예요
  ...['부재 시 경비실', '부재 시 경비실에 맡겨 주세요', '공동현관 1234', '(06234)', '국민은행 건물 뒤', '우리 1층 가게로'].map((t) => [`주소: ${HOME}, ${t}`, { addr: `${HOME}, ${t}` }]), [`주소: ${HOME}, 부재 시 경비실, 국민은행 ${ACC}`, { addr: `${HOME}, 부재 시 경비실`, bank: '국민은행', account: ACC }],
  ['주소: 전북 전주시 가상구 가상로 12, 101-1202', { addr: '전북 전주시 가상구 가상로 12, 101-1202' }], ['주소: 부산 가상구 가상로 12-34 101동 1202호', { addr: '부산 가상구 가상로 12-34 101동 1202호' }], ['주소: 제주 제주시 가상로 12-34-56 1234호', { addr: '제주 제주시 가상로 12-34-56 1234호' }],
  // 예금주가 은행 앞에 와도 이름부터는 주소가 아니에요
  ...[' ', ', '].flatMap((j) => [`${KB} ${ACC}`, `${ACC} ${KB}`].flatMap((t) => [[`이름: 김가상\n주소: ${HOME}${j}김가상 ${t}`, { name: '김가상', addr: HOME, ...BANKED }], [`이름: 김가상\n주소: ${HOME}${j}이시험 ${t}`, { name: '김가상', addr: HOME }, [`이시험 ${t}`]]])),
]);

people('N24 은행을 닮은 아파트 이름의 동 · 호수와 은행 이름 건물의 전화는 계좌가 아니에요', [
  // 삼성 · 우리 · 하나 곁의 여덟 자리는 동 · 호수예요. 진짜 계좌는 제 칸에 들어가요
  ...['삼성 1101-1202', '우리 1101-1202호', '하나 1101-1202'].map((t) => [`이름: 김가상\n주소: ${ROAD} ${t}`, { name: '김가상', addr: `${ROAD} ${t}` }]),
  [`주소: ${ROAD} 삼성 1101-1202\n계좌: 국민 ${ACC} 김가상`, { addr: `${ROAD} 삼성 1101-1202`, ...BANKED, holder: '김가상' }],
  ...[`국민은행 ${ACC}`, `국민 ${ACC}`, `${ACC} 국민은행`].map((t) => [`주소: ${ROAD} 삼성 1101-1202, ${t}`, { addr: `${ROAD} 삼성 1101-1202`, ...BANKED }]),
  // 주소: 가 없어도 계좌 칸에 안 들어가요
  [`김가상 010-1234-5678\n${ROAD} 삼성 1101-1202`, { name: '김가상', phone: TEL1, addr: ROAD }, ['삼성 1101-1202']],
  // 전화 · 주민번호 앞의 은행 이름은 받을 곳이에요
  ...['우체국', '1층 농협', '우체국 사서함', '국민은행', '새마을금고 2층'].flatMap((t) => [[`주소: ${ROAD} ${t} 010-1234-5678`, { phone: TEL1, addr: `${ROAD} ${t}` }], [`주소: ${ROAD} ${t} 02-123-4567`, { addr: `${ROAD} ${t}` }, ['02-123-4567']]]),
  [`주소: ${ROAD} 농협 ${ID1}`, { rrn: ID1, addr: `${ROAD} 농협` }], [`주소: ${ROAD} 농협 010-1234-5678 국민은행 ${ACC}`, { phone: TEL1, addr: `${ROAD} 농협`, ...BANKED }],
  ...['우체국 1588-1234', '국민은행 1588-1234', '농협 15881234'].map((t) => [`주소: ${ROAD} ${t}`, { addr: `${ROAD} ${t}` }]), ['농협 1588-1234', {}, ['농협 1588-1234']], ['국민은행 02-123-4567', {}, ['국민은행 02-123-4567']],
  // 붙여 쓴 계좌가 주민번호를 닮았어도 은행 곁이면 계좌예요
  [`주소: ${HOME}, 농협 3010123456781`, { addr: HOME, bank: '농협은행', account: '3010123456781' }],
]);

people('N25 주소의 둘째 줄 · 칸 안의 줄바꿈 · 도 이름 없이 시작하는 주소', [
  [`주소: ${ROAD}\n101동 202호\n이름: 김가상`, { addr: HOME, name: '김가상' }], [`고객명\t전화번호\t주소\n김가상\t010-1234-5678\t"${ROAD}\n101동 202호"`, { name: '김가상', phone: TEL1, addr: HOME }], [`${ROAD}\n가상아파트 101동 202호\n김가상 010-1234-5678`, { name: '김가상', phone: TEL1, addr: `${ROAD} 가상아파트 101동 202호` }],
  ...['가상시 가상구 시험로 12 101동 202호', '가상구 시험로 12 3층'].map((t) => [`${t}\n김가상 010-1234-5678`, { name: '김가상', phone: TEL1, addr: t }]),
]);

people('N26 카드번호는 계좌가 아니에요', ['카드번호: 신한 1234-5678-1234-5678 유효기간 12/28', '카드 신한 1234-5678-1234-5678', '신한카드 1234 5678 1234 5678'].map((t) => [t, {}, [t]]));

test('N27 이름표: 누구의(고객 · 가입자 · 명의자 · 대리인 …) 무엇(연락처 · 번호 · 주민번호 …)이든 읽어요', () => {
  const list = {
    phone: ['010-1234-5678', '고객 연락처 · 가입자 연락처 · 명의자 연락처 · 고객 전화번호 · 가입자 전화번호 · 명의자 번호 · 고객 번호 · 현재 번호 · 사용 번호 · 휴대전화 · 휴대폰번호 · HP · TEL · 번호이동 번호'],
    rrn: [ID1, '고객 주민번호 · 가입자 주민번호 · 명의자 주민번호 · 주민 · 외국인등록번호 · 주민등록번호'], addr: [ROAD, '고객 주소 · 가입자 주소 · 자택주소 · 거주지 · 집 주소 · 배송지 주소 · 택배 주소 · 받는 곳'],
    agent: ['김시험', '대리인명 · 법정대리인명 · 보호자명 · 대표자명 · 법정대리인 · 법정 대리인 성함'], agent_phone: ['010-2222-3333', '대리인 번호 · 법정대리인 번호 · 보호자 번호 · 부모님 번호 · 대표자 번호 · 대리인 휴대폰 · 법정대리인의 연락처 · 법정대리인(모) 연락처 · 보호자(부) 휴대폰'], agent_rrn: [ID3, '대리인 주민번호 · 법정대리인(모) 주민번호 · 주민번호(대리인)'],
    agent_rel: ['모', '대리인 관계 · 보호자 관계 · 가입자와의 관계 · 명의자와의 관계 · 고객과의 관계'], holder: ['김가상', '예금주 성함 · 예금주 이름 · 계좌주 · 통장주 · 입금자 · 예금주명'],
    serial: [S1, '시리얼넘버 · 기기번호 · 기기일련번호 · 단말일련번호 · SN · Serial · 제품번호 · 제조번호 · 폰일련번호 · 폰 일련번호 · 휴대폰 일련번호 · S/N · 단말기 번호'], usim: [S1, 'USIM번호 · USIM 번호 · 유심칩 · 심카드 · ICCID · 유심 카드번호 · 나노유심 · 유심(신규)'],
  };
  for (const [key, [value, labels]] of Object.entries(list)) for (const l of labels.split(' · ')) assert.deepEqual(cust(`${l}: ${value}`), { values: { [key]: ['phone', 'agent_phone'].includes(key) ? value.replace(/-/g, '') : value }, rest: [] }, l);
  assert.deepEqual(cust('법정대리인(모): 김시험').values, { agent: '김시험', agent_rel: '모' });
  assert.deepEqual(cust(`고객 연락처: 010-1234-5678\n고객 주민번호: ${ID1}\n고객 주소: ${ROAD}`), { values: { phone: TEL1, rrn: ID1, addr: ROAD }, rest: [] });
});

test('N28 이름표를 꾸민 모양 · 이음표 · 띄어 쓴 이름표', () => {
  for (const t of ['①고객명 : 김가상', '▶고객명 : 김가상', '■고객명: 김가상', '●이름: 김가상', '-이름: 김가상', '*이름: 김가상', '1.고객명:김가상', '1)고객명: 김가상', '(1)고객명: 김가상', '[고객명] 김가상', '<성함> 김가상', '(성함) 김가상', '【성함】 김가상', '이름 - 김가상', '이름-김가상', '이름 = 김가상', '이름 → 김가상',
    '이름;김가상', '성 명 : 김가상', '성명(명의자): 김가상', '고객명(필수): 김가상', '신청인: 김가상', '계약자: 김가상', '구매자: 김가상', '받는분: 김가상', '수령인: 김가상', '고객님: 김가상', '명의: 김가상', '■ 고객명 : 김가상', '이름은 김가상']) assert.deepEqual(cust(t), { values: { name: '김가상' }, rest: [] }, t);
  for (const [a, b] of [['①고객명 : ', '②연락처 : '], ['1.고객명:', '2.연락처:'], ['-이름: ', '-연락처: '], ['[고객명] ', '[연락처] '], ['1. 고객명: ', '2. 연락처: ']]) assert.deepEqual(cust(`${a}김가상\n${b}010-1234-5678`), { values: { name: '김가상', phone: TEL1 }, rest: [] }, a);
  // 'ㅇ · ㅁ' 하나도 양식에서 글머리로 써요. 대답('ㅇㅇ' · 'ㅇㅋ')과 뒤에 말이 없는 'ㅇ'은 글머리가 아니라 지금처럼 말해요
  for (const d of ['ㅇ ', 'ㅇ', 'ㅁ ', 'ㅁ', ' ㅇ ', 'ㅇ  ']) for (const l of [': ', ' : ', ' ']) assert.deepEqual(cust(`${d}이름${l}김가상\n${d}연락처${l}010-1234-5678\n${d}주민번호${l}${ID1}\n${d}계좌${l}국민은행 ${ACC}`), { values: { name: '김가상', phone: TEL1, rrn: ID1, ...BANKED }, rest: [] }, JSON.stringify(d + l));
  for (const d of ['ㅇ ', 'ㅁ ']) assert.deepEqual(cust(`${d}김가상\n${d}010-1234-5678`).values.phone, TEL1);
  for (const w of ['ㅇㅇ', 'ㅇㅋ', 'ㅁㅁ', 'ㅇㅏ', 'ㅇ']) assert.deepEqual(cust(`${w}\n이름: 김가상\n연락처: 010-1234-5678`), { values: { name: '김가상', phone: TEL1 }, rest: [w] }, w);
  // 대답 뒤에 이름표나 이름이 이어져도 글머리로 안 지워요
  for (const w of ['ㅇㅇ', 'ㅇㅋ', 'ㅁㅁ', 'ㅡㅡ']) for (const l of ['이름: ', '']) assert.deepEqual(cust(`${w} ${l}김가상\n010-1234-5678`), { values: l ? { name: '김가상', phone: TEL1 } : { phone: TEL1 }, rest: l ? [w] : [`${w} 김가상`] }, w + l);
  // 'o · O · ㆍ · ㅡ · 가. 나.'도 줄 맨 앞이면 글머리예요
  for (const [a, b] of [['o ', 'o '], ['O ', 'O '], ['o\t', 'o\t'], ['ㆍ', 'ㆍ'], ['ㆍ ', 'ㆍ '], ['ㅡ', 'ㅡ'], ['ㅡ ', 'ㅡ '], ['가. ', '나. '], ['가.', '나.'], [' 바. ', ' 사. ']]) {
    for (const l of [': ', ' : ', ' ']) assert.deepEqual(cust(`${a}이름${l}김가상\n${b}연락처${l}010-1234-5678`), { values: { name: '김가상', phone: TEL1 }, rest: [] }, a + l);
    assert.deepEqual(cust(`${a}김가상\n${b}010-1234-5678`), { values: { name: '김가상', phone: TEL1 }, rest: [] }, a);
  }
  assert.deepEqual(cust('가) 이름: 김가상\n나) 연락처: 010-1234-5678'), { values: { name: '김가상', phone: TEL1 }, rest: [] });
  // 줄 가운데의 O · 다른 말의 앞 글자 · 뒤에 말이 없는 것은 지금처럼 말해요
  for (const w of ['o', 'O', 'OK', 'O형', 'ox', '하...', '사)가상협회']) assert.deepEqual(cust(`${w}\n이름: 김가상\n연락처: 010-1234-5678`), { values: { name: '김가상', phone: TEL1 }, rest: [w] }, w);
  assert.deepEqual(cust('이름: 김가상 O\n연락처: 010-1234-5678').rest, ['O']);
  for (const t of ['개통 부탁드려요\n이름: 김가상', '이름: 김가상 (모)\n연락처: 010-1234-5678', '김가상', '010-1234-5678', `주소: ${ROAD}`]) assert.deepEqual(cust(`ㅇ ${t}`), JSON.parse(JSON.stringify(cust(`○ ${t}`)).replace('○', 'ㅇ')), t);
  // 이음표 뒤가 숫자여도 이름표예요. 다른 사람의 번호는 이 모양이어도 손님 것이 아니고요
  for (const j of [' - ', '-', ' -', ' = ', ' → ']) assert.deepEqual(cust(`이름${j}김가상\n연락처${j}010-1234-5678\n주민번호${j}${ID1}\n일련번호${j}1234567\n환불계좌${j}국민은행 ${ACC}\n판매사 연락처${j}010-2222-3333`),
    { values: { name: '김가상', phone: TEL1, rrn: ID1, serial: '1234567', ...BANKED }, rest: [`판매사 연락처${j}010-2222-3333`] }, j);
  assert.deepEqual(cust(`이름 - 김가상, 주소 - ${ROAD}, 연락처 - 010-1234-5678`), { values: { name: '김가상', addr: ROAD, phone: TEL1 }, rest: [] });
  // 고객명이 따로 있으면 받는 분은 손님이 아니에요
  assert.deepEqual(cust('받는분: 김시험\n고객명: 김가상'), { values: { name: '김가상' }, rest: ['받는분: 김시험'] });
});

people('N29 영어 이름 · 긴 이름 · 띄어 쓴 이름 · 드문 성', [
  ...['NGUYEN GASANG', '응우옌가상', '김 가상', '남궁 가상', '피가상', '계가상', '독고가상', '남궁가상'].map((n) => [`${n}\n010-1234-5678`, { name: n, phone: TEL1 }]), ['응우옌가상 010-1234-5678', { name: '응우옌가상', phone: TEL1 }], ['이름 NGUYEN GASANG 전화번호 010-1234-5678', { name: 'NGUYEN GASANG', phone: TEL1 }],
  ['Galaxy Ultra\n010-1234-5678', { phone: TEL1 }, ['Galaxy Ultra']], ['이 번호\n010-1234-5678', { phone: TEL1 }, ['이 번호']],
]);

people('N30 이름에 붙은 님 · 씨 · 고객님 · 입니다 · 괄호', [
  ...['김가상님', '김가상씨', '김가상 고객님', '김가상입니다', '김가상 님', '김가상이에요'].map((n) => [`${n} 010-1234-5678`, { name: '김가상', phone: TEL1 }]), ['이름: 김가상 고객님', { name: '김가상' }], ['이름: 김가상(여)', { name: '김가상' }, ['(여)']], ['안녕하세요 김가상입니다 010-1234-5678', { name: '김가상', phone: TEL1 }, ['안녕하세요']],
  ['법정대리인: 김시험(모)', { agent: '김시험', agent_rel: '모' }], ['예금주: 김시험(모)', { holder: '김시험' }, ['(모)']],
  // 이름 뒤에 생일 · 나이 · 성별을 붙인 것
  ...['900101', '90.01.01', '90년생', '36세 남', '여 900101', '900101-1******'].map((s) => [`김가상 ${s} 010-1234-5678`, { name: '김가상', phone: TEL1 }, [s]]), [`주소는 ${ROAD} 입니다`, { addr: ROAD }],
]);

people('N31 채움말(본인 · 동일 · 없음 · 추후 · -)은 값이 아니에요', ['예금주: 본인', '예금주: 위와 동일', '주소: 추후 전달', '주소: 위와 동일', '대리인 : 없음', '관계 : -', '이름: 미정', '주소: 없음'].map((t) => [t, {}, [t]]));

people('N32 유심: eSIM · 기존을 한 가지로 적고, 네 자리 숫자는 유심 번호가 아니에요', [
  ...['유심: 이심', '유심: ESIM', '유심: e-sim', '유심: e심', '유심 이심'].map((t) => [t, { usim: 'eSIM' }]), ['유심: 기존유심', { usim: '기존' }], ['유심: 기존', { usim: '기존' }], ['유심: eSIM(신규)', { usim: 'eSIM' }, ['(신규)']], ['유심 7700', {}, ['유심 7700']], ['유심번호: 8982 0500 0000 0000 001', { usim: '8982050000000000001' }],
  ['유심 010-1234-5678 김가상', { name: '김가상', phone: TEL1 }, ['유심']], ['유심: 010-1234-5678', {}, ['유심: 010-1234-5678']], // 전화번호는 유심 번호가 아니에요
]);

people('N33 전화 · 주민번호 · 계좌를 적는 여러 모양', [
  ...['010ㅡ1234ㅡ5678', '(010)1234-5678', '010 - 1234 - 5678', '010_1234_5678', '010.1234.5678', '010) 1234-5678'].map((t) => [`김가상\n${t}`, { name: '김가상', phone: TEL1 }]), ['김가상\n90.01.01-1234567', { name: '김가상', rrn: ID1 }], ['김가상\n900101 - 1234567', { name: '김가상', rrn: ID1 }], ['계좌번호: 123456 - 78 - 901234', { account: ACC }],
  ['연락처: 010-1234-567', {}, ['연락처: 010-1234-567']], ['연락처: 010-1234-56789', {}, ['연락처: 010-1234-56789']],
]);

people('C16 줄표로 꾸민 줄의 속도 읽어요(카톡의 날짜 줄은 빼고요)', [
  ['--- 고객 정보 ---\n이름: 김가상', { name: '김가상' }, ['고객 정보']], ['--- 김가상 010-1234-5678 ---', { name: '김가상', phone: TEL1 }], ['--------------- 2026년 12월 22일 화요일 ---------------\n김가상 010-1234-5678', { name: '김가상', phone: TEL1 }], ['김가상 010-1234-5678\n----------------', { name: '김가상', phone: TEL1 }],
]);

test('splitCustomer: 넣은 글은 말없이 사라지지 않아요(values에도 rest에도 없는 낱말이 없어요)', () => {
  const words = (s) => String(s).match(/[가-힣]+|[A-Za-z]+|\d+/g) || [];
  for (const t of ['연락처: 010-1234-5678 남편 번호예요', '연락처: 010-1234-5678(KT)', '연락처: 010-1234-5678 / SKT', `계좌: 국민 ${ACC} 김가상 12월 25일 입금`, `계좌: 어머니 국민은행 ${ACC} 김시험`, `국민은행 ${ACC} 남편 김시험`, `일련번호: ${A1} 실버 256`, `일련번호: ${A1} IMEI ${IMEI}`, '유심: 기존 유심 그대로',
    '관계: 010-2222-3333', '주소: 매장', '김가상 3333-10-1234567', '면허번호 11 10 123456 78', '김가상 +84-10-1234-5678', '서울시 가상구 시험동 10-123 4567', '서울시 가상구 시험로 18 301-1004 김가상', '이름: 김가상 S26울트라 256 블랙', '요금제: 가상요금제 / 약정: 24개월']) {
    const g = cust(t), all = `${Object.values(g.values).join(' ')} ${g.rest.join(' ')}`;
    const lost = words(t).filter((w) => !/^(?:연락처|계좌|국민|국민은행|일련번호|유심|이름|관계|주소)$/.test(w) && !all.includes(w) && !all.replace(/\D/g, '').includes(w));
    assert.deepEqual(lost, [], `${JSON.stringify(t)} → ${JSON.stringify(g)}`);
  }
});

// ───────── 새 눈 점검에서 찾은 것 ─────────

each('C19 숫자로만 적은 세대(17 · 16)는 용량과의 사이에 색 · 빗금 · 통신사 · 모르는 말이 껴도 이름에서 안 사라져요', [
  [`17프로 실버 256\n${A1}\n17 블랙 256\n${A2}`, `${A1}[17프로 실버 256] | ${A2}[17 블랙 256]`],
  [`${K}\n${A1}\n16 / 128 / 핑크\n${A2}`, `${A1}[${K}] | ${A2}[16 128 핑크]`],
  [`${K}\n${A1}\n17 일반 256 블랙\n${A2}`, `${A1}[${K}] | ${A2}[17 일반 256 블랙]`],
  [`17 / 256 / 블랙 / ${A1}`, `${A1}[17 256 블랙]`], [`17 / 프로 / 256 / 블랙 / ${A1}`, `${A1}[17 프로 256 블랙]`],
  [T(['아이폰', '17', '프로', '256', '블랙', A1]), `${A1}[아이폰 17 프로 256 블랙]`],
  [T(['아이폰', '17', '프로', '256', '블랙', A1], ['아이폰', '16', '', '128', '핑크', A2]), `${A1}[아이폰 17 프로 256 블랙] | ${A2}[아이폰 16 128 핑크]`],
  [`${K} 3, 16 핑크 128 2\n${A1}\n${A2}`, `${A1}[${K}] ?above | ${A2}[16 핑크 128] ?above`],
  [`256 17 블랙 ${A1} 256 16 화이트 ${A2}`, `${A1}[256 17 블랙] | ${A2}[256 16 화이트]`],
  [`2대 256 17 블랙 ${A1}`, `${A1}[256 17 블랙]`], [`256 블랙 3대 17 ${A1}`, `${A1}[256 블랙 17] ?ask`],
  // 대수와 차례 숫자는 전처럼 이름이 아니에요
  [`S26 울트라 12 ${S1}`, `${S1}[S26 울트라]`],
  [`17프로 / 12 / 256 / 실버\n${A1}`, `${A1}[17프로 256 실버]`], [`${K} 12\n${A1}`, `${A1}[${K}]`], [`17프로 실버 12, 블랙 11\n${A1}`, `${A1}[17프로 실버 블랙]`],
  [`17프로\n256 실버 15\n${A1}\n256 블랙 12\n${A2}`, `${A1}[17프로 256 실버] | ${A2}[17프로 256 블랙]`],
  [T(['12', '블랙', '256', S1], ['13', '실버', '256', S2], ['14', '블랙', '256', S3]), `${S1}[] 비고=블랙 256 | ${S2}[] 비고=실버 256 | ${S3}[] 비고=블랙 256`],
  [T(['17프로', '12', '256', '실버', A1]), `${A1}[17프로 256 실버]`],
]);

each('C19 용량 없이 숫자로만 적은 세대(17 블랙)도 그 모델이에요. 위에 적은 17프로의 색으로 안 봐요', [
  [`${K}\n${A1}\n17 블랙\n${A2}`, `${A1}[${K}] | ${A2}[17 블랙]`], [`${K}\n${A1}\n17블랙\n${A2}`, `${A1}[${K}] | ${A2}[17블랙]`],
  [`${K}\n${A1}\n16 블랙\n${A2}\n${A3}`, `${A1}[${K}] | ${A2}[16 블랙] | ${A3}[16 블랙]`],
  [`${N}\n${S1}\n26 화이트\n${S2}`, `${S1}[${N}] | ${S2}[26 화이트]`], [`플립7 256 핑크\n${S1}\n26 블랙\n${S2}`, `${S1}[플립7 256 핑크] | ${S2}[26 블랙]`],
  [`17e 블랙\n${A1}\n17 화이트\n${A2}`, `${A1}[17e 블랙] | ${A2}[17 화이트]`],
  [`${K} ${A1}\n17 블랙 ${A2}\n16 화이트 ${A3}`, `${A1}[${K}] | ${A2}[17 블랙] | ${A3}[16 화이트]`],
  [`17프로 실버 ${A1}, 17 블랙 ${A2}`, `${A1}[17프로 실버] | ${A2}[17 블랙]`], [`17프로 실버 ${A1} 17 블랙 ${A2} 16 화이트 ${A3}`, `${A1}[17프로 실버] | ${A2}[17 블랙] | ${A3}[16 화이트]`],
  [`17프로 실버 3, 16 블랙 2\n${A1}\n${A2}`, `${A1}[17프로 실버] ?above | ${A2}[16 블랙] ?above`],
  [`17프로/실버/${A1}\n17/블랙/${A2}`, `${A1}[17프로 실버] | ${A2}[17 블랙]`], [`${K}\n${A1}\n17 / 블랙\n${A2}`, `${A1}[${K}] | ${A2}[17 블랙]`],
  // 위에 모델이 없어도 이름이에요
  ...[' ', '\n'].flatMap((c) => [['17 블랙', '17 블랙'], ['17블랙', '17블랙'], ['17 (블랙)', '17 블랙'], ['17/블랙', '17 블랙'], ['아이폰 / 17 블랙', '아이폰 17 블랙']].map(([m, name]) => [`${m}${c}${A1}`, `${A1}[${name}]`])),
  [`17 자급제 블랙 ${A1}`, `${A1}[17 블랙] 자급제`], [`2대 17 블랙\n${A1}\n${A2}`, `${A1}[17 블랙] | ${A2}[17 블랙]`], [`17 블랙 2대\n${A1}\n${A2}`, `${A1}[17 블랙] | ${A2}[17 블랙]`],
  [`${A1} 17 블랙`, `${A1}[17 블랙]`], [`${A1}\n17 블랙\n${A2}\n16 화이트`, `${A1}[17 블랙] | ${A2}[16 화이트]`],
  // 처음 보는 색(체리)이면 위의 모델을 말없이 물려받지 않고 물어요. 색이 아닌 말은 전처럼 안 물어요
  ...['17 체리', '17 다크 체리', '체리 17', '17 체리 2대'].map((w) => [`${K}\n${A1}\n${w}\n${A2}`, `${A1}[${K}] | ${A2}[${K}] ?above`]), ...['17 급함', '2 추가', '2대 더'].map((w) => [`${K}\n${A1}\n${w}\n${A2}`, `${A1}[${K}] | ${A2}[${K}]`]),
  // 칸마다 한 줄씩 적은 글과 이름표를 붙인 글
  [`17\n블랙\n${A1}`, `${A1}[17 블랙]`], [`17\n256\n블랙\n${A1}`, `${A1}[17 256 블랙]`], [`17\n블랙\n256\n${A1}`, `${A1}[17 블랙 256]`], [`${K}\n${A1}\n17\n블랙\n${A2}`, `${A1}[${K}] | ${A2}[17 블랙]`],
  [`17프로\n256\n${A1}\n실버\n17\n${A2}\n블랙`, `${A1}[17프로 256 실버] | ${A2}[17 블랙]`], [`17\n${A1}\n블랙`, `${A1}[17 블랙]`],
  [`모델: 17\n색상: 블랙\n일련번호: ${A1}`, `${A1}[17 블랙]`], [`모델: 17 블랙\n일련번호: ${A1}`, `${A1}[17 블랙]`], [`모델: 17\n일련번호: ${A1}`, `${A1}[17]`],
  [`모델: 17프로\n색상: 실버\n일련번호: ${A1}\n모델: 17\n색상: 블랙\n일련번호: ${A2}`, `${A1}[17프로 실버] | ${A2}[17 블랙]`],
  // 위가 같은 세대의 그냥 모델이면 색만 바꾼 것이에요
  [`S26 256 블랙\n${S1}\n26 화이트\n${S2}`, `${S1}[S26 256 블랙] | ${S2}[S26 256 화이트]`], [`S26 256 블랙 ${S1}\n26 화이트 ${S2}`, `${S1}[S26 256 블랙] | ${S2}[S26 256 화이트] ?above`],
  [`S26 256 블랙 ${S1}, 26 화이트 ${S2}`, `${S1}[S26 256 블랙] | ${S2}[S26 256 화이트]`], [`아이폰 17 256 실버\n${A1}\n17 블랙\n${A2}`, `${A1}[아이폰 17 256 실버] | ${A2}[아이폰 17 256 블랙]`],
  // 색 뒤의 숫자와, 아래 번호의 수와 같은 숫자는 대수예요. 번호만 있는 글의 차례 숫자도 모델이 아니에요
  [`${K}\n${A1}\n블랙 17\n${A2}`, `${A1}[${K}] | ${A2}[17프로 256 블랙]`], [`17프로 256\n12 블랙, 5 실버\n${A1}`, `${A1}[17프로 256] ?above`],
  [`17프로 256\n11 블랙\n${Array.from({ length: 11 }, (_, i) => `GPTEST01${String(i).padStart(2, '0')}`).join('\n')}`, Array.from({ length: 11 }, (_, i) => `GPTEST01${String(i).padStart(2, '0')}[17프로 256 블랙]`).join(' | ')],
  [`${K}\n11\n${A1}\n12\n${A2}`, `${A1}[${K}] | ${A2}[${K}]`], [`${K}\n${A1}\n12\n${A2}`, `${A1}[${K}] | ${A2}[${K}]`],
  [`17프로 256\n10\n실버\n${A1}\n11\n블랙\n${A2}\n12\n실버\n${A3}`, `${A1}[${K}] | ${A2}[17프로 256 블랙] | ${A3}[${K}]`],
  // 색 없이 적은 모델 줄 바로 아래의 것은 대수나 차례일 수도, 다른 모델일 수도 있어서 물어요
  [`17프로 256\n12 블랙\n${A1}\n15 실버\n${A2}`, `${A1}[17프로 256 블랙] ?ask | ${A2}[${K}] ?ask`], [`17프로 256\n11 블랙 ${A1}\n12 실버 ${A2}`, `${A1}[17프로 256 블랙] ?ask | ${A2}[${K}] ?ask`],
]);

each('C19 시트의 모델 칸에 숫자로만 적은 세대(17 · 16)는 그 폰의 모델이에요. 위 줄의 17프로를 물려받지 않아요', [
  [T(['17', '256', '블랙', A1], ['17프로', '256', '실버', A2]), `${A1}[17 256 블랙] | ${A2}[${K}]`], [T(['17프로', '256', '실버', A1], ['17', '256', '블랙', A2]), `${A1}[${K}] | ${A2}[17 256 블랙]`],
  [T(['S26 울트라', '256', '블랙', S1], ['26', '256', '화이트', S2]), `${S1}[${N}] | ${S2}[26 256 화이트]`], [T(['17프로 256', '실버', A1], ['17 256', '블랙', A2]), `${A1}[${K}] | ${A2}[17 256 블랙]`],
  [T(['모델', '색상', '일련번호'], ['17프로', '실버', A1], ['17', '블랙', A2]), `${A1}[17프로 실버] | ${A2}[17 블랙]`],
  [T(['모델', '색상', '일련번호'], ['17', '블랙', A1]), `${A1}[17 블랙]`], [T(['17', '블랙', A1]), `${A1}[17 블랙]`],
  [T(['모델', '색상', '일련번호'], ['15', '블랙', A1], ['16', '화이트', A2], ['17', '블랙', A3]), `${A1}[15 블랙] | ${A2}[16 화이트] | ${A3}[17 블랙]`],
  [T(['모델', '용량', '색상', '일련번호'], ['17', '256', '블랙', A1], ['', '', '화이트', A2], ['17프로', '256', '실버', A3]), `${A1}[17 256 블랙] | ${A2}[17 256 화이트] ?above | ${A3}[${K}]`],
  [T(['모델', '일련번호'], ['17 블랙', A1], ['16 화이트', A2]), `${A1}[17 블랙] | ${A2}[16 화이트]`], [T(['17 블랙', A1], ['17프로 실버', A2]), `${A1}[17 블랙] | ${A2}[17프로 실버]`],
  [`모델명, 색상, 일련번호\n17프로, 실버, ${A1}\n17, 블랙, ${A2}`, `${A1}[17프로 실버] | ${A2}[17 블랙]`],
  [T(['1', '15', '256', '블랙', A1], ['2', '16', '256', '실버', A2], ['3', '17', '256', '블랙', A3]), `${A1}[15 256 블랙] | ${A2}[16 256 실버] | ${A3}[17 256 블랙]`],
]);

each('C19 시트의 다른 칸(일 · 재고 · 순번)에 적은 숫자는 모델의 세대와 같아도 이름에 안 붙어요', [
  [T(['월', '일', '모델명', '색상', '일련번호'], ['12', '17', '17프로 256', '블랙', A1]), `${A1}[17프로 256 블랙]`],
  ...['재고', '대수', '입고', '수량', ''].map((h) => [T(['모델', '색상', '일련번호', h], ['17프로 256', '실버', A1, '17']), `${A1}[${K}]`]),
  [T(['모델', '색상', '일련번호', '재고'], ['17', '블랙', A1, '17']), `${A1}[17 블랙]`], [T(['12', '17', '17프로 256', '실버', A1]), `${A1}[${K}]`],
  [T(['12', '17', '17', '256', '블랙', A1]), `${A1}[17 256 블랙]`], [T(['17', '17프로 256', '실버', A1], ['18', '17프로 256', '실버', A2]), `${A1}[${K}] | ${A2}[${K}]`],
  [T(['모델', '색상', '일련번호', '재고'], ['워치8 44', '실버', S1, '44']), `${S1}[워치8 44 실버]`], [T(['모델명', '크기', '색상', '일련번호'], ['갤럭시워치8', '44', '실버', S1]), `${S1}[갤럭시워치8 실버 44]`],
]);

test('C19 세대 숫자 × 적는 차례 × 나눔표: 이름에 다 있고, 위에 적은 다른 모델의 것이 되지 않아요', () => {
  for (const age of ['13', '14', '15', '16', '17']) for (const parts of [[age, '256', '블랙'], [age, '블랙', '256'], ['블랙', age, '256'], ['256', age, '블랙'], ['블랙', '256', age], ['256', '블랙', age], [age, '128'], ['128', age]]) {
    for (const sep of [' ', '/', ' / ', ', ', ' | ', '·', '\t', ' SKT ', ' 자급제 ']) for (const top of ['', `17프로 512 실버\n${A2}\n`]) for (const down of [' ', '\n']) {
      const text = `${top}${parts.join(sep)}${sep === '\t' && down === ' ' ? sep : down}${A1}`, r = P.readStock(text), u = r.rows.find((x) => x.number === A1);
      // 세대가 용량 뒤 맨 끝에 오면(256 블랙 17) 대수일 수도 있어서 물어요
      assert.deepEqual([r.rows.length, u.name.split(' '), u.doubt, r.bad], [top ? 2 : 1, parts, parts[parts.length - 1] === age ? ['ask'] : [], []], JSON.stringify(text));
    }
  }
});

each('C21 모델 앞에 적은 대수(2 플립7)는 세대 숫자가 아니에요. 진짜 세대가 남고, 워치의 크기(44)도 이름이에요', [
  [`2 플립7 256 블랙\n${S1}\n${S2}`, `${S1}[플립7 256 블랙] | ${S2}[플립7 256 블랙]`],
  [`갤럭시워치8 44 실버 ${S1}\n갤럭시워치8 40 실버 ${S2}`, `${S1}[갤럭시워치8 44 실버] | ${S2}[갤럭시워치8 40 실버]`],
  ...['플립7 256 블랙', '폴드7 256 블랙', '폴드 7 256 블랙', 'Z플립7 256 블랙', 'S26 울트라 256 블랙', '버즈3 화이트', '워치8 44 실버', '워치 8 44 실버', '키즈폰 핑크'].flatMap((m) => [1, 2, 3, 12].map((n) => [`${n} ${m}\n${S1}`, `${S1}[${m}]`])),
  ...['17프로 256 블랙', '에어 256 블랙', '아이폰 17 프로 256 블랙'].flatMap((m) => [1, 2, 3].map((n) => [`${n} ${m}\n${A1}`, `${A1}[${m}]`])),
  [`실버 1 아이폰 17 512 ${A1}`, `${A1}[실버 아이폰 17 512]`],
  ...['17 에어 256 블랙', '17 프로 256 블랙', '8 플러스 64 블랙'].map((m) => [`${m} ${A1}`, `${A1}[${m}]`]), [`26 울트라 256 블랙 ${S1}`, `${S1}[26 울트라 256 블랙]`],
  [T(['갤럭시워치8', '44', '실버', S1], ['갤럭시워치8', '40', '실버', S2]), `${S1}[갤럭시워치8 44 실버] | ${S2}[갤럭시워치8 40 실버]`],
]);

each('C21 워치는 크기만 다시 적어도(40 블랙) 그 크기예요. 앞 폰의 크기를 말없이 물려받지 않아요', [
  [`워치8 44 실버 ${S1} / 40 블랙 ${S2}`, `${S1}[워치8 44 실버] | ${S2}[워치8 40 블랙]`],
  ...[',', ''].map((c) => [`워치8 44 ${S1}${c} 40 ${S2}`, `${S1}[워치8 44] | ${S2}[워치8 40]`]),
  [`워치8 44 실버\n${S1}\n40 블랙\n${S2}`, `${S1}[워치8 44 실버] | ${S2}[워치8 40 블랙]`],
  [`워치8\n44 실버 ${S1}\n40 블랙 ${S2}`, `${S1}[워치8 44 실버] | ${S2}[워치8 40 블랙]`],
  [`워치8 44mm 실버 ${S1}\n40mm 블랙 ${S2}`, `${S1}[워치8 44mm 실버] | ${S2}[워치8 40mm 블랙] ?above`],
  [`애플워치11 46 블랙 ${A1} 42 실버 ${A2}`, `${A1}[애플워치11 46 블랙] | ${A2}[애플워치11 42 실버]`],
  [`${S1} 워치8 44 실버`, `${S1}[워치8 44 실버]`],
  [`워치8 실버\n44mm\n${S1}\n${S2}\n40mm\n${S3}`, `${S1}[워치8 실버 44mm] | ${S2}[워치8 실버 44mm] | ${S3}[워치8 실버 40mm]`],
  [T(['갤럭시워치8', '44', '실버', S1], ['', '40', '블랙', S2]), `${S1}[갤럭시워치8 44 실버] | ${S2}[갤럭시워치8 40 블랙] ?above`],
  // 한 줄에 덩그러니 적은 숫자는 금액일 수도 있어서 물어요
  [`워치8 실버\n44\n${S1}\n${S2}\n40\n${S3}`, `${S1}[워치8 실버 44] ?ask | ${S2}[워치8 실버 44] ?ask | ${S3}[워치8 실버 40] ?ask`],
  // 번호 뒤에 적은 숫자는 대수나 금액이고, 워치가 아니면 크기가 아니에요
  [`워치8 44 실버 ${S1} 40`, `${S1}[워치8 44 실버]`], [`워치8 44 실버 ${S1} 40 현금`, `${S1}[워치8 44 실버] 비고=현금`],
  [`워치8 44 실버 ${S1} / ${N} ${S2} / 40 화이트 ${S3}`, `${S1}[워치8 44 실버] | ${S2}[${N}] | ${S3}[S26 울트라 256 화이트]`],
  [`워치8 44 실버\n${S1}\n40`, `${S1}[워치8 44 실버]`],
  [`${N} ${S1}\n40 화이트 ${S2}`, `${S1}[${N}] | ${S2}[S26 울트라 256 화이트] ?above`],
  [`워치8 44 실버 ${S1}\n${N} ${S2}\n40 화이트 ${S3}`, `${S1}[워치8 44 실버] | ${S2}[${N}] | ${S3}[S26 울트라 256 화이트] ?above`],
]);

each('C11 한 줄에 여러 대: 괄호를 번호 앞에 적는 글이면 괄호 말은 뒤 번호의 것이에요', [
  [`17프로 256 (실버) ${A1} (블랙) ${A2} (딥블루) ${A3}`, `${A1}[17프로 256 실버] | ${A2}[17프로 256 블랙] | ${A3}[17프로 256 딥블루]`],
  [`[SKT] ${K} ${A1} [KT] 17 256 블랙 ${A2} [LG] ${N} ${S1}`, `${A1}[${K}] SKT | ${A2}[17 256 블랙] KT | ${S1}[${N}] LG U+`],
  [`[${K}] ${A1} [17 256 블랙] ${A2} [${N}] ${S1}`, `${A1}[${K}] | ${A2}[17 256 블랙] | ${S1}[${N}]`],
  [`SKT ${S1} ${N} KT ${S2} S26 512 화이트 LG ${S3} A17 128 블루`, `${S1}[${N}] SKT | ${S2}[S26 512 화이트] KT | ${S3}[A17 128 블루] LG U+`],
  [`17프로 256 (실버) ${A1} (불량) (블랙) ${A2}`, `${A1}[${K}] 불량 | ${A2}[17프로 256 블랙]`],
  // 앞 괄호와 다른 것을 적은 괄호, 끝에도 있는 괄호는 전처럼 앞 번호의 것이에요
  [`(SKT) ${K} ${A1} (KT) ${A2} (LG)`, `${A1}[${K}] ?ask | ${A2}[${K}] LG U+`],
  [`17프로(256) 실버 ${A1} (불량) ${A2}`, `${A1}[${K}] 불량 | ${A2}[${K}]`], [`17프로(256) ${A1} (실버) ${A2} (블랙)`, `${A1}[17프로 256 실버] | ${A2}[17프로 256 블랙]`], [`[17프로] 256 실버 ${A1} (박스훼손) ${A2}`, `${A1}[${K}] 비고=박스훼손 | ${A2}[${K}]`],
  // 짝지은 모델의 번호가 아니라서 뺀 번호도 말없이 사라지지 않아요
  [`${K} ${A1} 블랙 ${S1}`, `${A1}[${K}] | !1:length`],
]);

test('C11 색 · 통신사 · 모델을 괄호로 적든 그냥 적든, 번호의 앞이든 뒤든 자기 번호에 붙어요', () => {
  const sets = [[[S1, N, 'SKT', '블랙'], [S2, 'S26 512 화이트', 'KT', '화이트'], [S3, 'A17 128 블루', 'LG', '블루']], [[A1, K, 'SKT', '실버'], [A2, '17 512 블랙', 'KT', '블랙'], [A3, '16 128 핑크', 'LG', '핑크']]];
  const box = [(s) => s, (s) => `(${s})`, (s) => `[${s}]`];
  for (const all of sets) for (const set of [all.slice(0, 2), all]) for (const [b, w] of box.entries()) for (const sep of [' ', ' | ', ' · ']) {
    const one = all === sets[0] ? 'S26 울트라 256' : '17프로 256';
    const check = (text, want) => assert.equal(say(P.readStock(text)), set.map(want).join(' | '), text);
    const car = (c) => (c === 'LG' ? 'LG U+' : c);
    for (const f of [(n, m, c) => `${w(c)} ${m} ${n}`, (n, m, c) => `${m} ${w(c)} ${n}`, (n, m, c) => `${m} ${n} ${w(c)}`, (n, m, c) => `${w(c)} ${n} ${m}`, (n, m, c) => `${n} ${w(c)} ${m}`, (n, m, c) => `${n} ${m} ${w(c)}`]) check(set.map(([n, m, c]) => f(n, m, c)).join(sep), ([n, m, c]) => `${n}[${m}] ${car(c)}`);
    for (const f of [(n, m) => `${w(m)} ${n}`, (n, m) => `${n} ${w(m)}`]) check(set.map(([n, m]) => f(n, m)).join(sep), ([n, m]) => `${n}[${m}]`);
    for (const f of [(n, h) => `${w(h)} ${n}`, (n, h) => `${n} ${w(h)}`]) check(`${one} ${set.map(([n, , , h]) => f(n, h)).join(sep)}`, ([n, , , h]) => `${n}[${one} ${h}]`);
    if (b) for (const f of [(n, c) => `${w(c)} ${n}`, (n, c) => `${n} ${w(c)}`]) check(`${one} 블랙 ${set.map(([n, , c]) => f(n, c)).join(sep)}`, ([n, , c]) => `${n}[${one} 블랙] ${car(c)}`);
  }
});

test('C28 한 줄에 여러 대: 매장 · 거래처를 번호 앞에 적든 뒤에 적든 자기 번호에 붙어요', () => {
  const sets = [[[S1, N], [S2, 'S26 512 화이트'], [S3, 'A17 128 블루']], [[A1, K], [A2, '17 512 블랙'], [A3, '16 128 핑크']]];
  for (const all of sets) for (const set of [all.slice(0, 2), all]) for (const [key, list] of [['매장', ['시험점', '가상1호점', '시험점']], ['거래처', ['시험 도매', '가상거래처', '시험 도매']]]) for (const sep of [' ', ' | ', ', ']) {
    const check = (text, want) => assert.equal(say(P.readStock(text, LO)), set.map(want).join(' | '), text);
    for (const f of [(n, m, p) => `${p} ${m} ${n}`, (n, m, p) => `${m} ${n} ${p}`, (n, m, p) => `${p} ${n} ${m}`, (n, m, p) => `(${p}) ${m} ${n}`, (n, m, p) => `${m} (${p}) ${n}`, (n, m, p) => `${n} ${m} (${p})`]) check(set.map(([n, m], i) => f(n, m, list[i])).join(sep), ([n, m]) => `${n}[${m}] ${key}=${list[set.findIndex((x) => x[0] === n)]}`);
    // 맨 앞에만 적었으면 모두의 것이고, 앞에도 사이에도 뒤에도 적어 어느 것인지 모르면 비워요
    check(`${list[0]} ${set.map(([n, m]) => `${m} ${n}`).join(sep)}`, ([n, m]) => `${n}[${m}] ${key}=${list[0]}`);
  }
  assert.equal(say(P.readStock(`시험점 ${K} ${A1} 가상1호점 17 256 블랙 ${A2} 시험점`, LO)), `${A1}[${K}] | ${A2}[17 256 블랙]`);
  // 앞과 뒤에 다르게 적었으면 첫 번호는 앞의 것이고, 뒤 번호는 둘 가운데 어느 것인지 몰라서 비워요
  assert.equal(say(P.readStock(`시험점 ${K} ${A1} 17 256 블랙 ${A2} 가상1호점`, LO)), `${A1}[${K}] 매장=시험점 | ${A2}[17 256 블랙]`);
});

each('C15 모르는 말이 여럿 섞여도 모델과 용량을 적은 줄은 모델 줄이에요(처음 보는 색 · 상태)', [
  [`${K}\n${A1}\n18프로 256 다크 체리\n${A2}`, `${A1}[${K}] | ${A2}[18프로 256 다크 체리]`],
  [`${N}\n${S1}\nS26 256 박스 훼손\n${S2}`, `${S1}[${N}] | ${S2}[S26 256] 비고=박스 훼손`],
  [`${N}\n${S1}\nS26 256 박스가 찢어졌어요\n${S2}`, `${S1}[${N}] | ${S2}[S26 256] 비고=박스가 찢어졌어요`],
  [`S26 울트라 256 새 제품\n블랙 ${S1}\n화이트 ${S2}`, `${S1}[${N}] | ${S2}[${W}]`],
  [`${N}\n${S1}\nS26 512 사전 예약\n${S2}`, `${S1}[${N}] | ${S2}[S26 512] 비고=사전예약`],
  // 앞에 모르는 말이 있거나 모르는 말이 너무 많으면 그 모델로 보고 물어요
  [`${N}\n${S1}\n신규 S26 512 다크 체리\n${S2}`, `${S1}[${N}] | ${S2}[S26 512 다크 체리] ?above`],
  // 용량이 없으면 모델이 어디까지인지 몰라요. 위의 다른 모델을 물려주지 않고 비워서 물어요
  ...[['갤럭시 A25 ZEM 에디션', ''], ['U+ 키즈폰 무너 에디션', ' LG U+']].map(([m, c]) => [`${N}\n${S1}\n${m}\n${S2}\n${S3}`, `${S1}[${N}] | ${S2}[]${c} ?above | ${S3}[]${c} ?above | !3:none`]),
  [`${S1}\n${S2}\n갤럭시 A25 ZEM 에디션`, `${S1}[] ?above | ${S2}[] ?above | !3:none`],
  [`${N}\n갤럭시 A25 ZEM 에디션\n${S1}`, `${S1}[${N}] ?above`], // 모델 줄 바로 아래면 그 모델의 설명일 수 있어요
  // 상표와 모르는 말뿐이어도 바로 아래가 번호면 모델 줄이에요. 잡담이면 아니고요
  ...['갤럭시 ZEM 에디션', '갤럭시 뉴 제너레이션', '삼성 뉴 모델 엑스'].map((m) => [`${N}\n${S1}\n${m}\n${S2}`, `${S1}[${N}] | ${S2}[] ?above | !3:none`]),
  [`${N}\n${S1}\n갤럭시 핏 라이트 블랙\n${S2}`, `${S1}[${N}] | ${S2}[갤럭시 핏 라이트 블랙]`],
  [`${N}\n${S1}\n갤럭시 물류 지연 공지\n${W} ${S2}`, `${S1}[${N}] | ${S2}[${W}]`], [`${N} ${S1}\n갤럭시 물류 지연 공지`, `${S1}[${N}]`],
  // 모델 이야기(부탁 · 자랑)를 한 줄 아래의 번호는 위 모델로 보고 물어요
  [`${N}\n${S1}\nS26 512 하나 더 보내 주세요\n${S2}`, `${S1}[${N}] | ${S2}[${N}] ?above`],
]);

test('C15 모르는 말 두 마디가 붙은 모델 줄: 모델 × 말 × 번호를 적는 자리', () => {
  const sams = ['S26 울트라 512', 'S26 256', 'A17 128', '플립7 512', '갤럭시 S26 플러스 256'], apples = ['17프로 512', '18프로 256', '아이폰 17 256', '17 512'];
  const hues = ['다크 체리', '포레스트 노을', '밀키 우유빛'], states = ['박스 훼손', '박스 없음'];
  const check = (text, want) => assert.equal(say(P.readStock(text)), want, JSON.stringify(text));
  for (const [first, a, b, list] of [[N, S1, S2, sams], [K, A1, A2, apples]]) for (const m of list) {
    for (const h of hues) check(`${first}\n${a}\n${m} ${h}\n${b}`, `${a}[${first}] | ${b}[${m} ${h}]`);
    for (const w of states) check(`${first}\n${a}\n${m} ${w}\n${b}`, `${a}[${first}] | ${b}[${m}] 비고=${w}`);
    for (const w of ['새 제품', '새 상품', '새 것']) { check(`${first}\n${a}\n${m} ${w}\n${b}`, `${a}[${first}] | ${b}[${m}]`); check(`${m} ${w}\n화이트 ${a}`, `${a}[${m} 화이트]`); }
  }
});

each('C14 모델에 모르는 말을 붙여 써도 모델은 모델이에요(S26일반 · 갤럭시핏3 · 17-Pro · 17 PM)', [
  [`S26울트라 256 화이트\n${S2}\nS26일반 256 블랙\n${S1}`, `${S2}[S26울트라 256 화이트] | ${S1}[S26일반 256 블랙]`],
  [`${N}\n${S1}\n갤럭시핏3 블랙\n${S2}`, `${S1}[${N}] | ${S2}[갤럭시핏3 블랙]`],
  [`S26자급제 256 블랙 ${S1}`, `${S1}[S26 256 블랙] 자급제`], [`S26취소 256 블랙 ${S1}`, `${S1}[S26 256 블랙] ?ask`],
  [`17-Pro 256 블랙 ${A1}`, `${A1}[17-Pro 256 블랙]`], [`17 PM 256 블랙 ${A1}`, `${A1}[17 PM 256 블랙]`],
  [`${N}\n${S1}\nS26-Ultra 512 화이트\n${S2}`, `${S1}[${N}] | ${S2}[S26-Ultra 512 화이트]`],
  [`17-256 블랙 ${A1}`, `${A1}[17-256 블랙]`],
  // 색 · 용량까지 한 낱말로 붙여 쓴 것
  [`S26기본256블랙 ${S1}\n17프로자급제256실버 ${A1}`, `${S1}[S26기본256블랙] | ${A1}[17프로 256실버] 자급제`],
  [`S26울트라SKT 256 블랙 ${S1}`, `${S1}[S26울트라 256 블랙] SKT`],
  // 이 이름들은 낱말 전체가 모델이에요
  ...['트라이폴드 512 블랙', '스타일폴더 블랙', '신비키즈폰 블루', '폴드스페셜 512 블랙', '플립칠 256 블랙', '갤럭시링 블랙', '워치8클래식 46 블랙', '낫싱폰3 화이트', 'LG폴더2 블랙', 'S26노멀 256 블랙', '갤럭시Z트라이폴드 512 블랙']
    .flatMap((m) => [[`${N}\n${S1}\n${m}\n${S2}`, `${S1}[${N}] | ${S2}[${m}]`], [`${N} ${S1}\n${m} ${S2}`, `${S1}[${N}] | ${S2}[${m}]`]]),
  // 모델인지 모르는 말(처음 보는 폰 이름일 수 있어요)과 색만 있으면 위 모델을 물려주지 않고 비워서 물어요
  ...['엑스커버7', 'ZEM폰', '효도폰'].map((m) => [`${N}\n${S1}\n${m} 화이트\n${S2}\n${S3}`, `${S1}[${N}] | ${S2}[] ?above | ${S3}[] ?above | !3:none`]),
  ...['ZEM폰', '효도폰'].map((m) => [`${N}\n${S1}\n${m} 화이트 ${S2}\n${S3}`, `${S1}[${N}] | ${S2}[] 비고=화이트 ${m} ?above | ${S3}[] ?above`]),
  // 폰이 아닌 것(케이스 · 필름)과 폰의 상태는 새 모델이 아니에요
  ...['17프로케이스 2개 포함', '17프로 필름 부착'].map((w) => [`${K}\n${A1}\n${w}\n${A2}`, `${A1}[${K}] | ${A2}[${K}]`]),
  ...['중고폰', '전시폰'].map((w) => [`${N}\n${S1}\n${w} 화이트\n${S2}`, `${S1}[${N}] | ${S2}[S26 울트라 256 화이트] 비고=${w}`]),
]);

test('C14 모델 × 붙여 쓴 말 × 번호를 적는 자리: 위 모델을 물려받지 않아요', () => {
  const sams = ['S26', 'S26울트라', 'A17', '폴드7', '플립7', '갤럭시S26'], apples = ['17', '17프로', '17프로맥스', '아이폰17', '17e'];
  // [붙여 쓴 말, 이름에 남는 말, 통신사, 비고]
  const tails = [...['일반', '기본', '노멀'].map((w) => [w, w]), ...['미개봉', '새상품', '새제품', '신품', '정상', '입고', '재고', '건', '용', '꺼'].map((w) => [w, '']),
    ...['자급제', '자급', '공기계', '언락'].map((w) => [w, '', ' 자급제']), ...[['SKT', 'SKT'], ['KT', 'KT'], ['유플러스', 'LG U+']].map(([w, c]) => [w, '', ` ${c}`]),
    ...['중고', '전시', '급매', '박스훼손', '사전예약'].map((w) => [w, '', '', ` 비고=${w}`])];
  for (const [prev, a, b, list] of [['S25 플러스 512 네이비', S2, S1, sams], ['16 플러스 512 네이비', A1, A2, apples]]) for (const m of list) for (const [w, kept, carrier = '', note = ''] of tails) {
    const want = `${a}[${prev}] | ${b}[${m}${kept} 256 블랙]${carrier}${note}`;
    for (const t of [`${prev}\n${a}\n${m}${w} 256 블랙\n${b}`, `${prev} ${a}\n${m}${w} 256 블랙 ${b}`]) assert.equal(say(P.readStock(t)), want, JSON.stringify(t));
  }
});

const SUP = { suppliers: ['가상거래처', '시험통신', '가상통신'], places: ['가상1호점', '시험점', '역전점'] };
each('C12 첫 폰만 이름표보다 위에 있는 글: 글이 이름표로 끝날 때만 아래 이름표예요', [
  [`${N} ${S1} SKT\n[KT]\n${N} ${S2}\n[LG]\n${K} ${A1}`, `${S1}[${N}] SKT | ${S2}[${N}] KT | ${A1}[${K}] LG U+`],
  [`가상거래처 ${S1}\n[시험통신]\n${N} ${S2}\n[가상통신]`, `${S1}[] 거래처=가상거래처 | ${S2}[${N}] 거래처=시험통신`],
  // 첫 폰에 아무 값도 없으면 이름표가 위인지 아래인지 몰라요. 위의 것으로 보고 물어요
  [`${N} ${S1}\n[KT]\n${N} ${S2}\n[LG]\n${K} ${A1}`, `${S1}[${N}] | ${S2}[${N}] KT ?above | ${A1}[${K}] LG U+ ?above`],
], SUP);

test('C12 첫 폰은 자기 값이 있고 나머지는 묶음 제목이 있는 글: 갈래 × 꾸밈 × 번호를 적는 자리', () => {
  const kinds = { carrier: ['SKT', 'KT', 'LG U+'], place: ['시험점', '가상1호점', '역전점'], supplier: ['가상거래처', '시험통신', '가상통신'] };
  for (const [key, [a, b, c]] of Object.entries(kinds)) for (const d of [(s) => s, (s) => `[${s}]`, (s) => `--- ${s} ---`, (s) => `■ ${s} 1대`]) for (const end of [(m, n) => `${m} ${n}`, (m, n) => `${m}\n${n}`]) {
    for (const [text, want] of [
      [`${N} ${S1} ${a}\n${d(b)}\n${end(W, S2)}\n${d(c)}\n${end(K, A1)}`, [a, b, c]],
      [`${N} ${S1} ${a}\n${d(b)}\n${end(W, S2)}\n${end(K, A1)}`, [a, b, b]],
      [`${d(a)}\n${end(N, S1)}\n${d(b)}\n${end(W, S2)}\n${d(c)}\n${end(K, A1)}`, [a, b, c]],
      [`${end(N, S1)}\n${d(a)}\n${end(W, S2)}\n${d(b)}\n${end(K, A1)}\n${d(c)}`, [a, b, c]],
    ]) assert.deepEqual(P.readStock(text, SUP).rows.map((u) => u[key]), want, JSON.stringify(text));
  }
});

each('C12 모델 · 일련번호 · 통신사를 폰마다 세로로 적은 글: 이름표는 그 폰의 것만이에요', [
  [`모델: 17프로 256\n일련번호: ${A1}\n통신사: SKT\n\n모델: 17 256\n일련번호: ${A2}`, `${A1}[17프로 256] SKT | ${A2}[17 256]`],
  [`모델: 17프로 256\n일련번호: ${A1}\n통신사: SKT\n거래처: 가상거래처\n모델: 17 256\n일련번호: ${A2}\n모델: S26 256\n일련번호: ${S1}\n통신사: KT`, `${A1}[17프로 256] SKT 거래처=가상거래처 | ${A2}[17 256] | ${S1}[S26 256] KT`],
  [`모델: 17프로 256\n통신사: SKT\n일련번호: ${A1}\n일련번호: ${A2}\n\n모델: S26 256\n일련번호: ${S1}`, `${A1}[17프로 256] SKT | ${A2}[17프로 256] SKT | ${S1}[S26 256]`],
  [`일련번호: ${A1}\n모델: 17프로 256\n통신사: SKT\n\n일련번호: ${A2}\n모델: 17 256`, `${A1}[17프로 256] SKT | ${A2}[17 256]`],
  [`일련번호: ${A1}\n통신사: SKT\n일련번호: ${A2}\n통신사: KT`, `${A1}[] SKT | ${A2}[] KT`],
  // 모델과 번호를 한 줄에 적거나, 색을 따로 적거나, 번호를 여럿 이어 적어도 같아요
  [`모델: ${K} ${A1} ${A2}\n통신사: SKT\n모델: ${N} ${S1}`, `${A1}[${K}] SKT | ${A2}[${K}] SKT | ${S1}[${N}]`],
  [`모델: 17프로 256\n실버 ${A1}\n통신사: SKT\n모델: 17 256\n블랙 ${A2}`, `${A1}[17프로 256 실버] SKT | ${A2}[17 256 블랙]`],
  [`모델: 17프로 256\n통신사: SKT\n색상: 실버\n일련번호: ${A1}\n모델: 17 256\n색상: 블랙\n일련번호: ${A2}`, `${A1}[17프로 256 실버] SKT | ${A2}[17 256 블랙]`],
  [`일련번호: ${A1}\n일련번호: ${A2}\n모델: ${K}\n통신사: SKT\n일련번호: ${S1}\n모델: ${N}`, `${A1}[${K}] SKT | ${A2}[${K}] SKT | ${S1}[${N}]`],
  // 모델과 번호 사이에 적는 글이면 번호 뒤의 것은 다음 폰의 것이에요
  [`모델: ${K}\n통신사: SKT\n일련번호: ${A1}\n모델: ${N}\n통신사: KT\n일련번호: ${S1}\n통신사: LG\n모델: ${B1}\n일련번호: ${A2}`, `${A1}[${K}] SKT | ${S1}[${N}] KT | ${A2}[${B1}] LG U+`],
  // 맨 위에 적은 것은 모두의 것이고, 폰의 칸 사이에 적은 것은 그 폰의 것이에요
  [`통신사: SKT\n모델: ${K}\n통신사: KT\n일련번호: ${A1}\n모델: ${N}\n일련번호: ${S1}`, `${A1}[${K}] KT | ${S1}[${N}] SKT`],
  [`S26 시리즈 입고\n통신사: SKT\n모델: S26 256\n일련번호: ${S1}\n통신사: KT\n모델: S26 512\n일련번호: ${S2}`, `${S1}[S26 256] SKT | ${S2}[S26 512] KT`],
  // 첫 폰만 모델이 없는 글
  [`일련번호: ${A1}\n\n모델: ${K}\n통신사: SKT\n일련번호: ${A2}\n\n모델: ${N}\n통신사: KT\n일련번호: ${S2}`, `${A1}[] | ${A2}[${K}] SKT | ${S2}[${N}] KT`],
  [`일련번호: ${A1}\n통신사: SKT\n\n모델: ${K}\n일련번호: ${A2}`, `${A1}[] SKT | ${A2}[${K}]`],
  [`S26 256 ${S1}\n${S2}\n통신사: SKT\n\n모델: ${K}\n일련번호: ${A1}\n통신사: KT`, `${S1}[S26 256] SKT ?above | ${S2}[S26 256] SKT ?above | ${A1}[${K}] KT ?above`],
  // 맨 위에 한 번 적은 거래처는 모두의 것이고, 폰마다 맨 위에 적었으면 그 폰의 것이에요
  [`거래처: 가상거래처\n모델: 17프로 256\n일련번호: ${A1}\n통신사: SKT\n\n모델: 17 256\n일련번호: ${A2}`, `${A1}[17프로 256] SKT 거래처=가상거래처 | ${A2}[17 256] 거래처=가상거래처`],
  ...['', '\n'].map((gap) => [`거래처: 가상거래처\n모델: 17프로 256\n일련번호: ${A1}\n${gap}거래처: 시험통신\n모델: 17 256\n일련번호: ${A2}`, `${A1}[17프로 256] 거래처=가상거래처 | ${A2}[17 256] 거래처=시험통신`]),
], SUP);

test('C12 한 줄에 한 칸씩 세로로 적은 글은 칸 차례가 어떻든 통신사 · 거래처 · 매장 · 색 · 용량이 다른 폰으로 밀리거나 사라지지 않아요', () => {
  const orders = (a) => (a.length < 2 ? [a] : a.flatMap((x, i) => orders([...a.slice(0, i), ...a.slice(i + 1)]).map((o) => [x, ...o])));
  const phones = [['17프로', '256', '실버', A1, 'SKT', '가상거래처', '가상1호점'], ['S26 울트라', '512', '블랙', S1, 'KT', '시험 도매', '시험점'], ['플립7', '256', '핑크', S2, 'LG U+', '시험통신', '역전점']].map((v) => Object.fromEntries(['모델', '용량', '색상', '일련번호', '통신사', '거래처', '매장'].map((k, i) => [k, v[i]])));
  const opt = { suppliers: SUP.suppliers, places: ['가상1호점', '시험점', '역전점'] }, sorted = (name) => name.split(' ').sort();
  // 이름표(색상: 실버)가 없어도(실버) 같아요
  for (const [more, tagged] of [[[], true], [['통신사'], true], [['거래처'], true], [['매장'], true], [[], false], [['통신사'], false]]) for (const order of orders(['모델', '용량', '색상', '일련번호', ...more])) for (const n of [1, 2, 3]) for (const gap of ['\n', '\n\n']) {
    const text = phones.slice(0, n).map((p) => order.map((k) => (tagged ? `${k}: ${p[k]}` : p[k])).join('\n')).join(gap), r = P.readStock(text, opt);
    assert.deepEqual([r.rows.map((u) => [u.number, sorted(u.name), u.carrier, u.supplier, u.place, u.doubt]), r.bad],
      [phones.slice(0, n).map((p) => [p.일련번호, sorted(`${p.모델} ${p.용량} ${p.색상}`), more[0] === '통신사' ? p.통신사 : null, more[0] === '거래처' ? p.거래처 : '', more[0] === '매장' ? p.매장 : '', []]), []], JSON.stringify(text));
  }
});

each('C12 색상 · 용량을 모델보다 먼저 적거나 일련번호 뒤에 적은 폰마다의 글', [
  ...['', '\n'].flatMap((gap) => [['통신사', '', 'SKT', 'KT'], ['거래처', '거래처=', '가상거래처', '시험통신'], ['매장', '매장=', '가상1호점', '시험점']].map(([k, as, a, b]) => [`${k}: ${a}\n색상: 실버\n모델: 17프로 256\n일련번호: ${A1}\n${gap}${k}: ${b}\n색상: 블랙\n모델: S26 512\n일련번호: ${S1}`, `${A1}[${K}] ${as}${a} | ${S1}[S26 512 블랙] ${as}${b}`])),
  [`모델: 17프로\n일련번호: ${A1}\n용량: 256\n색상: 실버`, `${A1}[${K}]`], [`모델: 17프로\n용량: 256\n일련번호: ${A1}\n색상: 실버`, `${A1}[${K}]`],
  // 이름표가 있는 칸이 폰 하나에서 빠졌어도, 빈 줄이나 첫 폰에서 적은 자리를 보고 가려요
  [`색상: 실버\n모델: 17프로 256\n일련번호: ${A1}\n모델: 플립7 256\n일련번호: ${S2}\n색상: 블랙\n모델: S26 512\n일련번호: ${S1}`, `${A1}[${K}] | ${S2}[플립7 256] | ${S1}[S26 512 블랙]`],
  [`모델: 17프로 256\n일련번호: ${A1}\n모델: 플립7 256\n일련번호: ${S2}\n색상: 블랙\n모델: S26 512\n일련번호: ${S1}\n색상: 화이트`, `${A1}[17프로 256] | ${S2}[플립7 256 블랙] | ${S1}[S26 512 화이트]`],
  [`모델: 17프로 256\n일련번호: ${A1}\n\n색상: 블랙\n모델: S26 512\n일련번호: ${S1}`, `${A1}[17프로 256] | ${S1}[S26 512 블랙]`],
  // 앞 폰의 뒤인지 다음 폰의 앞인지 모르면 물어요
  [`모델: 17프로 256\n일련번호: ${A1}\n색상: 블랙\n모델: S26 512\n일련번호: ${S1}`, `${A1}[17프로 256 블랙] ?ask | ${S1}[S26 512] ?ask`],
  // 모델 하나 아래에 번호가 여럿이면 색은 그 위 번호들의 것이에요. 용량을 따로 적어도요
  [`모델: S26 울트라\n용량: 256\n일련번호: ${S1}\n일련번호: ${S2}\n색상: 블랙\n일련번호: ${S3}\n색상: 화이트`, `${S1}[${N}] | ${S2}[${N}] | ${S3}[${W}]`],
  [`S26 울트라\n256\n${S1}\n블랙\n${S2}\n화이트`, `${S1}[${N}] | ${S2}[${W}]`],
  [`모델: S26 울트라\n일련번호: ${S1}\n용량: 256\n색상: 블랙\n일련번호: ${S2}\n용량: 512\n색상: 화이트`, `${S1}[${N}] | ${S2}[S26 울트라 512 화이트]`],
], SUP);

each('C12 이름표 묶음에 빈 줄이 끼어도, 이름표는 빈 줄 없이 붙은 쪽 폰의 것이에요', [
  // 줄마다 빈 줄이 있으면 첫 폰에서 적은 자리(번호 뒤 · 맨 위)를 따라요. 통신사를 안 적은 폰은 비워요
  [`모델: 17프로 256\n\n일련번호: ${A1}\n\n통신사: SKT\n\n모델: 17 256\n\n일련번호: ${A2}\n\n모델: S26 256\n\n일련번호: ${S1}\n\n통신사: KT`, `${A1}[17프로 256] SKT | ${A2}[17 256] | ${S1}[S26 256] KT`],
  [`통신사: SKT\n\n모델: 17프로 256\n\n일련번호: ${A1}\n\n통신사: KT\n\n모델: S26 256\n\n일련번호: ${S1}`, `${A1}[17프로 256] SKT | ${S1}[S26 256] KT`],
  [`모델: ${K}\n일련번호: ${A1}\n\n통신사: SKT\n\n모델: ${N}\n일련번호: ${S1}\n\n통신사: KT`, `${A1}[${K}] SKT | ${S1}[${N}] KT`],
  [`통신사: SKT\n\n모델: ${K}\n일련번호: ${A1}\n\n통신사: KT\n\n모델: ${N}\n일련번호: ${S1}`, `${A1}[${K}] SKT | ${S1}[${N}] KT`],
  [`모델: ${K}\n\n통신사: SKT\n\n일련번호: ${A1}`, `${A1}[${K}] SKT`],
  // 앞 폰과는 빈 줄(선만 그은 줄도)로 떨어지고 아래 모델에 바로 붙었으면 아래 폰의 머리예요
  [`모델: ${K}\n일련번호: ${A1}\n-----\n통신사: KT\n모델: ${N}\n일련번호: ${S1}`, `${A1}[${K}] | ${S1}[${N}] KT`],
  [`모델: 17프로 256\n일련번호: ${A1}\n\n통신사: KT\n모델: S26 256\n일련번호: ${S1}`, `${A1}[17프로 256] | ${S1}[S26 256] KT`],
  [`모델: 17프로 256\n일련번호: ${A1}\n\n통신사: KT\nS26 256 ${S1}\n\n통신사: SKT\nA17 128 ${S2}`, `${A1}[17프로 256] | ${S1}[S26 256] KT | ${S2}[A17 128] SKT`],
  [`모델: 17프로 256\n일련번호: ${A1}\n\n모델: S26 256\n일련번호: ${S1}\n\n통신사: KT\n모델: A17 128\n일련번호: ${S2}\n\n통신사: LG`, `${A1}[17프로 256] | ${S1}[S26 256] KT | ${S2}[A17 128] LG U+`], // 글이 통신사로 끝나면 폰마다 끝에 적는 글이에요
  [`거래처: 가상거래처\n모델: 17프로 256\n일련번호: ${A1}\n거래처: 시험통신\n모델: S26 256\n일련번호: ${S1}\n거래처: 가상통신`, `${A1}[17프로 256] 거래처=시험통신 ?above | ${S1}[S26 256] 거래처=가상통신 ?above`],
  // 이름표 없이 적은 글도 같아요. 위 폰에 붙은 것으로 볼 때는 물어요
  [`${N} ${S1}\n\n[KT]\n${W} ${S2}\n\n[LG]\n${K} ${A1} SKT`, `${S1}[${N}] | ${S2}[${W}] KT | ${A1}[${K}] SKT`],
  [`${N} ${S1}\n\n[KT]\n${W} ${S2}\n\n[LG]\n${K} ${A1}`, `${S1}[${N}] | ${S2}[${W}] KT | ${A1}[${K}] LG U+`],
  [`${N}\n${S1}\n${S2}\nSKT\n\n${K}\n${A1}\nKT\n\nA17 128 블루\n${S3}`, `${S1}[${N}] SKT ?above | ${S2}[${N}] SKT ?above | ${A1}[${K}] KT ?above | ${S3}[A17 128 블루]`],
  // 번호를 먼저 적는 글은 모델이 나올 때까지 같은 폰이에요
  [`일련번호: ${A1}\n\n모델: 17프로 256\n통신사: SKT\n일련번호: ${S1}\n\n모델: S26 256\n통신사: KT`, `${A1}[17프로 256] SKT | ${S1}[S26 256] KT`],
  [`일련번호: ${A1}\n\n모델: 17프로 256\n\n통신사: SKT\n\n일련번호: ${S1}\n\n모델: S26 256\n\n통신사: KT`, `${A1}[17프로 256] SKT | ${S1}[S26 256] KT`],
  [`일련번호: ${A1}\n\n통신사: SKT\n모델: 17프로 256`, `${A1}[17프로 256] SKT`],
  // 맨 위에 적은 것과 폰에 붙여 적은 것이 다르면 어느 쪽인지 몰라서 물어요
  [`통신사: SKT\n\n모델: 17프로 256\n일련번호: ${A1}\n통신사: KT\n\n모델: S26 256\n일련번호: ${S1}`, `${A1}[17프로 256] KT ?above | ${S1}[S26 256] SKT ?above`],
  // 맨 끝에 따로 한 번 적은 거래처는 모두의 것이에요
  [`모델: 17프로 256\n일련번호: ${A1}\n\n모델: S26 256\n일련번호: ${S1}\n\n거래처: 가상거래처`, `${A1}[17프로 256] 거래처=가상거래처 | ${S1}[S26 256] 거래처=가상거래처`],
  // 세로로 적은 폰 아래에 표가 이어지면 그 폰의 통신사는 표의 폰들의 것이 아니에요
  [`모델: 17프로 256\n일련번호: ${A1}\n통신사: SKT\n${T(['S26 256', S1], ['A17 128', S2])}`, `${A1}[17프로 256] SKT | ${S1}[S26 256] | ${S2}[A17 128]`],
], SUP);

each('C12 모델 하나 아래에 번호가 여럿이면, 번호마다 적은 통신사를 번호마다 읽어요', [
  [`모델: ${K}\n일련번호: ${A1}\n통신사: SKT\n일련번호: ${A2}\n통신사: KT`, `${A1}[${K}] SKT | ${A2}[${K}] KT`],
  [`모델: ${K}\n${A1}\nSKT\n${A2}\nKT`, `${A1}[${K}] SKT | ${A2}[${K}] KT`],
  [`모델: ${K}\n통신사: SKT\n일련번호: ${A1}\n통신사: KT\n일련번호: ${A2}`, `${A1}[${K}] SKT | ${A2}[${K}] KT`],
  [`모델: ${K}\nSKT\n${A1}\nKT\n${A2}\n${A3}`, `${A1}[${K}] SKT | ${A2}[${K}] KT | ${A3}[${K}] KT`],
  [`모델: ${K}\n일련번호: ${A1}\n통신사: SKT\n일련번호: ${A2}\n통신사: KT\n모델: ${N}\n일련번호: ${S1}\n통신사: LG\n일련번호: ${S2}\n통신사: SKT`, `${A1}[${K}] SKT | ${A2}[${K}] KT | ${S1}[${N}] LG U+ | ${S2}[${N}] SKT`],
  [`모델: ${K}\n통신사: SKT\n일련번호: ${A1}\n\n${A2}\n\n모델: ${N}\n${S1}`, `${A1}[${K}] SKT | ${A2}[${K}] SKT | ${S1}[${N}]`],
  // 통신사를 안 적은 번호는 같은 모델이면 위의 것으로 보고 물어요
  [`모델: ${K}\n일련번호: ${A1}\n통신사: SKT\n일련번호: ${A2}`, `${A1}[${K}] SKT | ${A2}[${K}] SKT ?above`],
  [`일련번호: ${A1}\n통신사: SKT\n일련번호: ${A2}\n모델: ${K}`, `${A1}[${K}] SKT | ${A2}[${K}] SKT ?above`],
  [`모델: ${K}\n일련번호: ${A1}\n\n통신사: KT\n일련번호: ${A2}`, `${A1}[${K}] | ${A2}[${K}] KT`], // 빈 줄로 보아 아래 번호의 것이에요
  [`일련번호: ${A1}\n통신사: SKT\n일련번호: ${A2}`, `${A1}[] SKT | ${A2}[] SKT ?above`],
]);

each('C12 폰마다 적는 통신사가 다른 폰으로 번질 때는 물어요', [
  // 끝에 한 번 적은 통신사는 바로 위 폰의 것이에요. 따로 떨어져 있으면 모두의 것일 수 있어서 물어요
  [`모델: ${K}\n일련번호: ${A1}\n모델: ${N}\n일련번호: ${S1}\n통신사: SKT`, `${A1}[${K}] | ${S1}[${N}] SKT`],
  [`모델: ${K}\n일련번호: ${A1}\n\n모델: ${N}\n일련번호: ${S1}\n\n통신사: SKT`, `${A1}[${K}] SKT ?above | ${S1}[${N}] SKT`],
  ...['', '\n'].map((gap) => [`모델: ${K}\n일련번호: ${A1}\n${gap}모델: ${N}\n일련번호: ${S1}\n거래처: 가상거래처`, `${A1}[${K}] 거래처=가상거래처 | ${S1}[${N}] 거래처=가상거래처`, SUP]),
  // 앞뒤가 다 빈 줄이면 위 폰의 것인지 아래 폰의 머리인지 몰라요. 줄마다 띄어 적은 글이면 알아요
  [`모델: ${K}\n\n일련번호: ${A1}\n\n통신사: SKT\n\n모델: ${N}\n\n일련번호: ${S1}`, `${A1}[${K}] SKT | ${S1}[${N}]`],
  [`모델: ${K}\n일련번호: ${A1}\n\n통신사: SKT\n\n모델: ${N}\n일련번호: ${S1}`, `${A1}[${K}] SKT ?above | ${S1}[${N}]`],
  // 이름표 없이 세로로 적은 글도 같아요
  [`${K}\n${A1}\nSKT\n\n${N}\n${S1}\n\n${B1}\n${A2}\nKT`, `${A1}[${K}] SKT | ${S1}[${N}] KT ?above | ${A2}[${B1}] KT`],
  [`${K}\nSKT\n${A1}\n${A2}\n${N}\n${S1}`, `${A1}[${K}] SKT | ${A2}[${K}] SKT | ${S1}[${N}] SKT ?above`],
  [`${K}\n${A1}\n\n${N}\nKT\n\n${S1}`, `${A1}[${K}] | ${S1}[${N}] KT ?above`],
  // 묶음 제목은 바뀔 때까지 이어져요
  [`SKT\n${A1}\n${A2}\n${N}\n${S1}`, `${A1}[] SKT | ${A2}[] SKT | ${S1}[${N}] SKT`],
  [`[SKT]\n${K}\n${A1}\n${N}\n${S1}\n[KT]\n${B1}\n${A2}`, `${A1}[${K}] SKT | ${S1}[${N}] SKT | ${A2}[${B1}] KT`],
]);

each('C10 통신사 줄에 둘을 적었으면, 번호와 수가 같을 때만 차례대로 보고 물어요', [
  [`모델: ${K}\n일련번호: ${A1}, ${A2}\n통신사: SKT / KT`, `${A1}[${K}] SKT ?above | ${A2}[${K}] KT ?above`],
  [`통신사: SKT, KT\n모델: ${K}\n일련번호: ${A1}\n일련번호: ${A2}`, `${A1}[${K}] SKT ?above | ${A2}[${K}] KT ?above`],
  [`모델: ${K}\n일련번호: ${A1}\n일련번호: ${A2}\n일련번호: ${A3}\n통신사: SKT / KT`, `${A1}[${K}] ?ask | ${A2}[${K}] ?ask | ${A3}[${K}] ?ask`],
  [`모델: ${K}\n일련번호: ${A1}\n통신사: SKT / KT\n모델: ${N}\n일련번호: ${S1}\n통신사: LG`, `${A1}[${K}] ?ask | ${S1}[${N}] LG U+`],
]);

each('C12 한 줄에 같이 적은 통신사는 그 줄의 폰 것만이에요', [
  [`S26 256 ${S1} 통신사: SKT\nS26 512 ${S2}`, `${S1}[S26 256] SKT | ${S2}[S26 512]`],
  [`모델: ${K}\n일련번호: ${A1}\nS26 256 ${S1} 통신사: SKT`, `${A1}[${K}] | ${S1}[S26 256] SKT`],
  [`모델: ${K} 통신사: SKT\n일련번호: ${A1}\n모델: ${N}\n일련번호: ${S1}`, `${A1}[${K}] SKT | ${S1}[${N}]`],
  [`모델: ${K}\n일련번호: ${A1} 통신사: SKT\n모델: ${N}\n일련번호: ${S1}\n모델: ${B1}\n일련번호: ${A2} 통신사: KT`, `${A1}[${K}] SKT | ${S1}[${N}] | ${A2}[${B1}] KT`],
  [`S26 256 ${S1} 통신사: SKT / S26 512 ${S2} 통신사: KT`, `${S1}[S26 256] SKT | ${S2}[S26 512] KT`],
  [`S26 256 ${S1} ${S2} ${S3} 통신사: SKT / 통신사: KT`, `${S1}[S26 256] ?ask | ${S2}[S26 256] ?ask | ${S3}[S26 256] ?ask`],
  [`S26 256 ${S1} KT 통신사: SKT`, `${S1}[S26 256] SKT`], // 이름표를 붙여 적은 것이 먼저예요
  [`거래처: 가상거래처 S26 256 ${S1} / 거래처: 시험통신 S26 512 ${S2}`, `${S1}[S26 256] 거래처=가상거래처 | ${S2}[S26 512] 거래처=시험통신`, SUP],
  // 거래처는 한 번 적고 줄줄이 이어 적기도 해요
  [`거래처: 가상거래처 S26 256 ${S1}\nS26 512 ${S2}`, `${S1}[S26 256] 거래처=가상거래처 | ${S2}[S26 512] 거래처=가상거래처`, SUP],
]);

test('C14 용량을 줄표로 붙여 쓴 모델도 모델이에요', () => {
  for (const [no, ms] of [[A1, ['16e-256', '17e-512', '256-SE3', '512-UIP17']], [S2, ['256-A17', '512-S26U', 'S26+-512']]]) for (const m of ms) for (const w of [m, `${m} 실버`]) assert.deepEqual(P.readStock(`${K}\n${A2}\n${N}\n${S1}\n${w}\n${no}`).rows.map((u) => u.name), [K, N, w], w);
});

each('C1 색이나 모델을 용량과 붙여 쓴 열 글자도 아이폰 번호가 아니에요', [
  [`17프로 BLACK256GB ${A1}`, `${A1}[17프로 BLACK256GB]`],
  [`S26 울트라 SKYBLUE256G ${S1}`, `${S1}[S26 울트라 SKYBLUE256G]`],
  [`17프로 256GBORANGE ${A1}`, `${A1}[17프로 256GBORANGE]`],
  [`17PRO256OR ${A1}`, `${A1}[17PRO256OR]`],
  [`S948N256CV ${S1}`, `${S1}[S948N256CV]`],
  [`26ULTRA256 ${S1}`, `${S1}[26ULTRA256]`],
  [`PIXEL10PRO ${S1}`, `${S1}[PIXEL10PRO]`],
  [`TABS9ULTRA ${S1}`, `${S1}[TABS9ULTRA]`],
  [`S26 ULTRA256GB ${S1}`, `${S1}[S26 ULTRA256GB]`],
  // 색과 용량만 적은 줄이면 위 모델의 다른 색이에요
  [`17프로 256 실버\n${A1}\nBLACK512GB\n${A2}`, `${A1}[17프로 256 실버] | ${A2}[17프로 BLACK512GB]`],
  // 그래도 용량으로 끝나는 열 글자는 모르는 모델일 수 있어서 물어요
  [`${P1} OPPOX8P256`, `OPPOX8P256[${P1}] ?ask`],
  [`${P1} ${A1}\nQWNOVA256G`, `${A1}[${P1}] | QWNOVA256G[${P1}] ?above,ask`],
  // S로 시작하는 열한 글자는 S를 뗀 열 글자가 번호일 수 있지만, 용량으로 끝나면 물어요
  [`${P1} ${A1}\nSUNSET256GB`, `${A1}[${P1}] | UNSET256GB[${P1}] ?above,ask`],
]);

test('C1 영어 색 이름 × 용량, 모델 × 용량 × 색 줄임말: 붙여 써도 폰이 늘지 않아요', () => {
  const hues = 'CORAL SIERRABLUE ALPINEGREEN ICEBLUE PEACH LIME IVORY KHAKI BROWN BURGUNDY MYSTICBRONZE ONYXBLACK MARBLEGRAY AMBERYELLOW SILVER BLACK WHITE GOLD GRAY GREY GRAPHITE BLUE NAVY PURPLE VIOLET PINK GREEN MINT RED ORANGE YELLOW CREAM BEIGE LAVENDER TITANIUM ULTRAMARINE SAGE TEAL STARLIGHT MIDNIGHT NATURAL DESERT COBALT BRONZE SKYBLUE DEEPBLUE SPACEGRAY SPACEBLACK COSMICORANGE MISTBLUE CLOUDWHITE JETBLACK ICYBLUE ROSEGOLD LIGHTGOLD SILVERSHADOW'.split(' ');
  for (const h of hues) for (const c of ['128', '256', '256G', '256GB', '512', '512G', '512GB', '1T', '1TB']) for (const w of [h + c, c + h, h.toLowerCase() + c]) {
    const r = P.readStock(`17프로 ${w} ${A1}`);
    assert.deepEqual([r.rows.map((u) => [u.number, u.name]), r.bad], [[[A1, `17프로 ${w}`]], []], w);
  }
  const abc = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'], two = abc.flatMap((a) => abc.map((b) => a + b)).filter((x) => !['SK', 'KT', 'LG'].includes(x));
  for (const c of two) for (const [w, no] of [[`17PRO256${c}`, A1], [`S948N256${c}`, S1]]) assert.deepEqual(P.readStock(`${w} ${no}`).rows.map((u) => [u.number, u.name]), [[no, w]], w);
});

test('C5 쉼표 · 세로줄로 나눈 표도 첫 줄이 칸 이름이면 시트와 똑같이 읽어요', () => {
  const rows = [['모델명', '색상', '일련번호', '입고가', '비고'], ['S26 울트라 256', '블랙', S1, '1254550', ''], ['17프로 256', '실버', A1, '1,550,000', '박스훼손'], ['S26 울트라 256', '화이트', S2, '1230400', '']];
  const read = (t) => P.readStock(t, LO), of = (r) => [r.rows.map(({ line, ...u }) => u), r.bad.map((b) => b.why)];
  const want = read(T(...rows));
  assert.deepEqual(want.rows.map((u) => [u.number, u.name, u.cost, u.note]), [[S1, N, 1254550, ''], [A1, K, 1550000, '박스훼손'], [S2, W, 1230400, '']]);
  const csv = rows.map((r) => r.map((v) => (v.includes(',') ? `"${v}"` : v)).join(',')).join('\n'), bars = rows.map((r) => `| ${r.join(' | ')} |`);
  for (const t of [csv, csv.replaceAll('"', ''), rows.map((r) => r.join(' | ')).join('\n'), rows.map((r) => r.join('|')).join('\n'), bars.join('\n'),
    [bars[0], '|---|:---:|---|---:|---|', ...bars.slice(1)].join('\n'), `입고 리스트\n\n${csv}\n\n확인 부탁드립니다, 감사합니다`]) assert.deepEqual(of(read(t)), of(want), t);
});

each('C5 표처럼 쓴 글에서 칸이 모자라거나 번호가 제 칸에 없는 줄은 줄 글로 읽어요. 번호가 말없이 사라지지 않아요', [
  ...[', ', ',', ' | ', '|'].flatMap((by) => [
    [[['모델명', '색상', '일련번호'], [N, S1, S2]], `${S1}[${N}] | ${S2}[${N}]`],
    [[['모델명', '색상', '일련번호'], [N, S1], [K, A1]], `${S1}[${N}] | ${A1}[${K}]`],
    [[['모델명', '색상', '일련번호', '통신사'], [N, S1, 'SKT'], [K, A1, 'KT']], `${S1}[${N}] SKT | ${A1}[${K}] KT`],
    [[['모델명', '통신사', '일련번호'], [N, S1, S2]], `${S1}[${N}] | ${S2}[${N}]`],
    [[['거래처', '모델명', '색상', '일련번호'], [N, S1, S2], ['가상거래처', K, A1]], `${S1}[${N}] | ${S2}[${N}] | ${A1}[${K}] 거래처=가상거래처`],
    [[['모델명', '수량', '일련번호'], [N, S1, S2, S3]], `${S1}[${N}] | ${S2}[${N}] | ${S3}[${N}]`],
    [[['모델명', '일련번호'], [`${N} ${S1}`, S2]], `${S1}[${N}] | ${S2}[${N}]`],
    [[['모델명', '일련번호', '비고'], [N, S1, S2]], `${S1}[${N}] | ${S2}[${N}]`],
    [[['모델명', '일련번호', '색상'], ['S26 울트라 256', '블랙', S1]], `${S1}[${N}]`],
    [[['모델명', '색상', '일련번호'], ['S26 울트라', '256', '블랙', S1], ['S26 울트라 256', '화이트', '', S2]], `${S1}[${N}] | ${S2}[${W}]`],
    // 제 칸에 적은 줄은 사이에 그런 줄이 껴도 칸 이름대로 읽어요
    [[['모델명', '색상', '일련번호', '비고'], ['S26 울트라 256', '블랙', S1, '급함'], [K, A1], ['S26 울트라 256', '화이트', S2], ['', '블랙', S3, '선약']], `${S1}[${N}] 비고=급함 | ${A1}[${K}] | ${S2}[${W}] | ${S3}[${N}] 비고=선약 ?above`],
  ].map(([rows, want]) => [rows.map((r) => r.join(by)).join('\n'), want])),
  [`| 모델명 | 색상 | 일련번호 |\n|---|---|---|\n| ${N} | ${S1} | ${S2} |\n| ${K} | ${A1} |`, `${S1}[${N}] | ${S2}[${N}] | ${A1}[${K}]`],
  // 관리번호 · 금액 · 전화 칸의 긴 숫자와, 비고에 말과 같이 적은 번호는 폰이 아니에요
  [`모델명, 색상, 관리번호, 일련번호\nS26 울트라 256, 블랙, 1000002, ${S1}\nS26 울트라 256, 화이트, 1000003,`, `${S1}[${N}] | !3:none`],
  [`모델명, 일련번호, 판매가, 연락처, 비고\n${N}, ${S1}, 1254550, 010-1234-5678, ${S2} 대신 옴`, `${S1}[${N}] 비고=${S2} 대신 옴`],
  // 금액 · 관리번호 · 모르는 이름의 칸이 있는 표면 어느 숫자가 폰인지 몰라서 물어요
  [`모델명, 색상, 일련번호, 입고가\n${N}, ${S1}, 1254550\n${K}, ${A1}`, `${S1}[${N}] ?ask | 1254550[${N}] ?ask | ${A1}[${K}]`],
  [`모델명, 등급, 일련번호\n${N}, ${S1}, ${S2}\n${N}, A급, ${S3}`, `${S1}[${N}] ?ask | ${S2}[${N}] ?ask | ${S3}[${N}] 비고=A급`],
  [`모델명, 일련번호, 입고가\n${N}, ${S1}, ${S2}\n${N}, ${S3}, 1254550`, `${S1}[${N}] ?ask | ${S2}[${N}] ?ask | ${S3}[${N}] 원가=1254550`],
  [`모델명, 색상, 일련번호\n${N}, 7654300, ${S1}`, `7654300[${N}] ?money | ${S1}[${N}]`],
  [`모델명, 입고가, 일련번호\n${N}, ${S1}\n${N}, 1254550, ${S2}\n${N}, 1254550,`, `${S1}[${N}] ?ask | ${S2}[${N}] 원가=1254550 | !4:none`],
  [`NO, 모델명, 통신사, 일련번호\n${N}, ${S1}`, `${S1}[${N}]`],
], LO);

each('C5 시트의 다른 칸에 남은 번호는 못 읽었다고 알려요', [
  [T(['모델명', '색상', '일련번호'], [N, S1, S2]), `${S2}[${N}] | !2:length`],
  [T(['모델명', '수량', '일련번호'], [N, S1, S2], [K, 1, A1]), `${S2}[${N}] | ${A1}[${K}] | !2:length`],
  [T(['모델명', '일련번호'], [`${N} ${S1}`, S2]), `${S2}[${N}] | !2:length`],
  [T(['모델명', '일련번호', '관리번호', '입고가', '비고'], [N, S1, 1000002, 1254550, `${S2} 대신 옴`]), `${S1}[${N}] 비고=${S2} 대신 옴 원가=1254550`],
]);

test('C5 금액 말과 금액 바로 뒤에 적은 번호는 금액에 안 먹혀요: 폰이 말없이 사라지지 않아요', () => {
  const words = ['단가', '입고가', '매입가', '판매가', '출고가', '도매가', '가격', '금액', '원가', '합계', '총액', '공시지원금', '위약금', '보증금', '잔금', '대당', '1대당'];
  const costs = ['125만', '125만원', '125만5천', '125만 5천', '125만 5천원', '125만5천원', '125만 5000', '125만5000원', '125만5천5백', '125.5만', '1250000', '1250000원', '1,250,000'];
  for (const w of words) for (const c of costs) for (const [name, nos] of [[N, [S1]], [K, [A1]], [K, ['5615QW3RT5']], [K, ['5QW3RT5YU8']], [N, [S1, S2, S3]]]) for (const sep of [' ', ', ', ' / ', ' SN ']) {
    if (/당$/.test(w) && c === '1250000' && sep === ' ') continue; // 대당 1250000 1234567은 아래에서 봐요
    for (const text of [`${name} ${w} ${c}${sep}${nos.join(' ')}`, `${name}\n${w} ${c}${sep}${nos.join(' ')}`, `${name}\n${nos.map((n) => `${w} ${c}${sep}${n}`).join('\n')}`]) {
      const r = P.readStock(text);
      assert.deepEqual([r.rows.map((u) => [u.number, u.name]), r.bad], [nos.map((n) => [n, name]), []], JSON.stringify(text));
    }
  }
});

each('C5 금액 말 뒤의 금액과 번호: 쉼표로 이은 것 · 붙여 쓴 것 · 대수 · 비고 칸', [
  [`${N},단가1250000,${S1}`, `${S1}[${N}]`], [`${N} 단가 125만${S1}`, `${S1}[${N}]`], [`${K} 단가 5615QW3RT5`, `5615QW3RT5[${K}] 비고=단가`],
  [`${N} 단가 125만 2대\n${S1}\n${S2}`, `${S1}[${N}] | ${S2}[${N}]`],
  // 자릿수가 다른 번호도 말없이 사라지지 않아요
  [`${N} 단가 125만 123456789`, '!1:length'],
  // 금액에 붙여 쓴 말은 전처럼 금액만 빠져요
  [`${N} ${S1} 단가 1550000VAT별도`, `${S1}[${N}] 비고=VAT별도`], [`${N} ${S1} 입고가 155만5000VAT별도`, `${S1}[${N}] 비고=VAT별도`],
  [T(['모델명', '일련번호', '비고'], [N, S1, `입고가 125만 ${S2} 대신 옴`]), `${S1}[${N}] 비고=${S2} 대신 옴`],
]);

each('C5 ₩ · 총액 · 공급가액 · 세액 뒤의 숫자는 금액이에요', [
  [`모델명,색상,일련번호,입고가\nS26 울트라 256,블랙,${S1},1254550`, `${S1}[${N}] 원가=1254550`],
  [`${N} ${S1} \u20A91254550`, `${S1}[${N}]`],
  [`${N} ${S1} \\1254550`, `${S1}[${N}]`],
  [`${N}\n${S1}\n총액 1254567`, `${S1}[${N}]`],
  [`${N}\n${S1}\n공급가액 1140955 세액 114095`, `${S1}[${N}]`],
  [`${N}\n${S1}\n공급가 1140955 부가세 114095 합계 1255050`, `${S1}[${N}]`],
  // 쉼표로 이어 쓴 말은 표가 아니에요
  [`모델명, 색상, 번호 적어 드려요\n${N}, ${S1}, ${S2}\n합계 2대`, `${S1}[${N}] | ${S2}[${N}]`],
]);

each('C5 · N5 차례 02 · 공시 · 정산 뒤의 일곱 자리는 폰 번호예요', [
  [`${N}\n${S1}\n02 ${S2}`, `${S1}[${N}] | ${S2}[${N}] ?ask`], // 서울 전화일 수도 있어서 물어요
  [`${N}\n공시 ${S1}\n선약 ${S2}`, `${S1}[${N}] 비고=공시 | ${S2}[${N}] 비고=선약`],
  [`${K}\n공시 5615QW3RT5\n선약 ${A2}`, `5615QW3RT5[${K}] 비고=공시 | ${A2}[${K}] 비고=선약`],
  [`${N} 정산 ${S1}\n${N} ${S2}`, `${S1}[${N}] 비고=정산 ?money | ${S2}[${N}]`],
  [`S26 공시 256 블랙 ${S1}`, `${S1}[S26 256 블랙] 비고=공시`],
  // 금액과 전화는 그대로 빼요
  ...['공시 450000', '공시 45만', '공시지원금 1234567', '정산 1254500', '정산금 1254550', '공시 1250000원', '정산 1,254,550'].map((c) => [`${N} ${S1} ${c}`, `${S1}[${N}]`]),
  ...['연락처 02 1234567', '02-123-4567', '02 123 4567', '김가상 02 1234567'].map((c) => [`${N} ${S1}\n${c}`, `${S1}[${N}]`]),
]);

each('C8 한 줄에 번호 여럿이고 마지막이 00으로 끝나도 말없이 버리지 않아요', [
  [`${N} ${S1}, 7654300`, `${S1}[${N}] | 7654300[${N}] ?money`],
  [`${N} ${S1} 7654300`, `${S1}[${N}] | 7654300[${N}] ?money`], // 폰 값이라기엔 큰 숫자
  [`${N} ${S1}, 1250000`, `${S1}[${N}] | 1250000[${N}] ?money`],
  [`${N} ${S1} ${S2} ${S3} 5678900`, `${S1}[${N}] | ${S2}[${N}] | ${S3}[${N}] | 5678900[${N}] ?money`],
  [`${N} ${S1} ${S2} 1250000`, `${S1}[${N}] | ${S2}[${N}] | 1250000[${N}] ?money`],
  [`${N} ${S1} / 1250000`, `${S1}[${N}]`],
]);

each('C5 번호 뒤의 원박스 · 원래색은 금액의 원이 아니에요', [
  [`${N}\n${S1} 원박스\n${S2}`, `${S1}[${N}] 비고=원박스 | ${S2}[${N}]`],
  [`${N}\n${S1}원칩\n${S2}`, `${S1}[${N}] 비고=원칩 | ${S2}[${N}]`],
  [`${N} ${S1} 원래색 아님`, `${S1}[${N}] 비고=원래색 아님`],
  ...['1250000원입니다', '1250000 원이에요', '1250000원에 드려요', '1250000원정', '1250000 원 입금', '125만원대', '1250000원씩이요'].map((c) => [`${N} ${S1} ${c}`.replace(/ (드려요|입금)$/, ''), `${S1}[${N}]`]),
]);

people('N19 식구 말이나 안 · 못 뒤의 번호이동 · 쓰는 번호는, 손님 번호가 따로 있으면 손님 전화가 아니에요', [
  ['이름: 김가상\n전화: 010-1234-5678\n남편도 번호이동 010-2222-3333', { name: '김가상', phone: TEL1 }, ['남편도 번호이동 010-2222-3333']],
  ['김가상 010-1234-5678\n엄마가 쓰는 번호 010-2222-3333', { name: '김가상', phone: TEL1 }, ['엄마가 쓰는 번호 010-2222-3333']],
  ['김가상 010-1234-5678\n지금 안 쓰는 번호 010-2222-3333 해지해 주세요', { name: '김가상', phone: TEL1 }, ['지금 안 쓰는 번호 010-2222-3333 해지해 주세요']],
  ['남편 폰도 번호이동 010-2222-3333\n이름: 김가상\n전화: 010-1234-5678', { name: '김가상', phone: TEL1 }, ['남편 폰도 번호이동 010-2222-3333']],
  ...['아이가 쓰는', '회사에서 쓰는', '같이 쓰는', '다른 사람이 쓰는', '지난달 개통', '작년 개통'].flatMap((w) => [`김가상 010-1234-5678\n${w} 번호 010-2222-3333`, `이름: 김가상\n전화: 010-1234-5678\n${w} 번호: 010-2222-3333`, `${w} 번호 010-2222-3333\n김가상 010-1234-5678`]
    .map((t) => [t, { name: '김가상', phone: TEL1 }, [t.split('\n').find((l) => l.startsWith(w))]])),
  // 번호가 그것뿐이면 손님 번호예요. 손님 이름 뒤에 적은 것도요
  ['김가상\n엄마가 쓰는 번호 010-1234-5678', { name: '김가상', phone: TEL1 }, ['엄마가']],
  ['연락처: 010-2222-3333\n김가상 쓰는 번호 010-1234-5678', { name: '김가상', phone: TEL1 }, ['연락처: 010-2222-3333']],
  // 식구의 주민번호 · 연락처는 조사가 붙어도 그 사람 것이에요
  [`김가상 010-1234-5678\n집사람 주민번호 ${ID3}`, { name: '김가상', phone: TEL1 }, [`집사람 주민번호 ${ID3}`]],
  [`김가상 010-1234-5678\n남편은 주민번호 ${ID3}`, { name: '김가상', phone: TEL1 }, [`남편은 주민번호 ${ID3}`]],
  [`김가상 010-1234-5678\n엄마는 주민번호 ${ID3}`, { name: '김가상', phone: TEL1, agent_rrn: ID3 }],
]);

test('N19 식구 말 × 조사 × 적는 자리: 다른 사람의 번호가 손님 칸에 안 들어가요', () => {
  const kin = ['남편', '아내', '와이프', '집사람', '안사람', '신랑', '엄마', '아빠', '어머니', '아버지', '친정엄마', '시어머니', '시아버지', '장인어른', '장모님', '동생', '아들', '딸', '처남', '매형', '형수', '올케', '시누이', '사위', '며느리', '손자', '손녀', '조카', '여친', '남친', '애기아빠', '애아빠', '첫째', '둘째', '막내', '큰딸', '작은아들', '할머니', '외할머니'];
  for (const k of kin) for (const w of [k, `${k}은`, `${k}는`, `${k}도`, ...(/님$/.test(k) ? [] : [`${k}분은`])]) for (const t of [
    `김가상 010-1234-5678\n${w} 010-2222-3333`, `${w} 010-2222-3333\n김가상 010-1234-5678`, `이름: 김가상\n전화: 010-1234-5678\n${w} 번호이동 010-2222-3333`,
    `${w} 연락처 010-2222-3333\n이름: 김가상\n전화: 010-1234-5678`, `김가상 010-1234-5678\n${w} ${ID3}`, `김가상 010-1234-5678\n${w} 주민번호 ${ID3}`]) {
    const v = cust(t).values;
    assert.deepEqual([v.name, v.phone, v.rrn], ['김가상', TEL1, undefined], JSON.stringify(t));
  }
});

people('N12 손님 이름과 번호 사이에 다른 말이 껴도, 대리인 이름표보다 앞의 번호는 손님 것이에요', [
  ['김가상 중3 010-1234-5678 엄마 이시험', { name: '김가상', phone: TEL1, agent: '이시험', agent_rel: '엄마' }, ['중3']],
  ['김가상 KT 010-1234-5678 어머니 이시험', { name: '김가상', phone: TEL1, agent: '이시험', agent_rel: '어머니' }, ['KT']],
  ['김가상 번이 010-1234-5678 보호자 이시험', { name: '김가상', phone: TEL1, agent: '이시험' }, ['번이']],
  ['김가상 고객님 010-1234-5678 법정대리인 정가상', { name: '김가상', phone: TEL1, agent: '정가상' }],
  ['김가상 고객님 010-1234-5678 법정대리인 정가상 010-2222-3333', { name: '김가상', phone: TEL1, agent: '정가상', agent_phone: TEL2 }],
  // 모르는 말이 껴서 이름을 못 찾아도 번호는 대리인 것이 아니에요
  ['김가상 블랙으로 010-1234-5678 엄마 이시험', { phone: TEL1, agent: '이시험', agent_rel: '엄마' }, ['김가상 블랙으로']],
]);

people('N27 결합 · 인터넷 · 회선의 대표자는 법정대리인이 아니에요', [
  ...['가족결합 대표자', '가족 결합 대표자', '인터넷 결합 대표자', '인터넷 대표자', '회선 대표', '결합대표자'].flatMap((w) => [['010-2222-3333'], [ID3]].map(([v]) => [`김가상 010-1234-5678\n${w} 이시험 ${v}`, { name: '김가상', phone: TEL1 }, [`${w} 이시험 ${v}`]])),
  ['김가상 010-1234-5678\n대표자 이시험 010-2222-3333', { name: '김가상', phone: TEL1, agent: '이시험', agent_phone: TEL2 }],
]);

people('N14 연락 가능한 · 변경할 번호의 앞말은 이름이 아니에요', [
  ['김가상\n연락 가능한 번호 010-2222-3333\n개통번호 010-1234-5678', { name: '김가상', phone: TEL1 }, ['연락 가능한 번호 010-2222-3333']],
  ...['연락 가능한 번호', '통화 가능한 연락처', '연락 되는 번호', '통화 가능 번호', '수신 가능한 전화'].map((w) => [`김가상\n${w} 010-1234-5678`, { name: '김가상', phone: TEL1 }]),
  ...['변경할', '유지할', '정지된', '신청한', '이용할', '전환할', '하실', '지정한', '지정할', '주신', '연동된', '소유한', '기재한', '기입한', '명시된', '표시된', '배정된', '부여할', '구입한', '공용인', '송신할', '도용된', '도난된', '임시용', '주사용', '오래된', '지금쓴', '이어쓸', '이어갈', '남기실', '정하신', '정했던', '안되는', '안쓰는', '이전한', '가져올']
    .flatMap((w) => ['번호', '전화번호', '연락처'].flatMap((n) => [[`김가상\n${w} ${n} 010-1234-5678`, { name: '김가상', phone: TEL1 }, [w]], [`${w} ${n} 010-1234-5678`, { phone: TEL1 }, [w]]])),
  ...['김가한', '이시실', '정가인'].map((n) => [`${n} 번호 010-1234-5678`, { name: n, phone: TEL1 }]), // 이름은 그대로 이름이에요
]);

people('N9 · N19 가입 유형과 자동이체는 이름표로 읽어도 rest에 남아요', [
  ['김가상 번호이동 010-1234-5678', { name: '김가상', phone: TEL1 }, ['번호이동']],
  ['번호이동: 010-1234-5678\n김가상', { phone: TEL1, name: '김가상' }, ['번호이동']],
  [`자동이체 국민은행 ${ACC} 김가상`, { ...BANKED, holder: '김가상' }, ['자동이체']],
  [`자동이체: 국민은행 ${ACC}`, BANKED, ['자동이체']],
  ...['기기변경', '신규', '기변'].map((w) => [`김가상 ${w} 010-1234-5678`, { name: '김가상', phone: TEL1 }, [w]]),
]);

each('C21 샤오미 · 레드미 · 포코 · 모토의 14프로는 아이폰이 아니에요', [
  [`레드미노트14프로 블루 ${S1}`, `${S1}[레드미노트14프로 블루]`],
  [`${N} ${S1}\n샤오미15 프로 블랙 ${S2}`, `${S1}[${N}] | ${S2}[샤오미15 프로 블랙]`],
  [`샤오미 14 프로 블랙\n${S1}`, `${S1}[샤오미 14 프로 블랙]`],
  ...['레드미 노트 14 프로 블루', '홍미노트 13프로 블랙', '포코 14 프로 블랙', '모토 14 플러스 블랙', 'REDMI NOTE 14 PRO BLUE', '노트14프로 블루'].flatMap((m) => [[`${m} ${S1}`, `${S1}[${m}]`], [`${m}\n${S1}\n${S2}`, `${S1}[${m}] | ${S2}[${m}]`]]),
  [T(['모델명', '일련번호'], ['레드미노트14프로 블루', S1], ['샤오미 14 프로 블랙', S2]), `${S1}[레드미노트14프로 블루] | ${S2}[샤오미 14 프로 블랙]`],
  // 아이폰 줄의 일곱 자리는 그대로 번호가 아니에요
  [`17프로 256 실버 1550000 ${A1}`, `${A1}[${K}]`], [`14프로 256 블랙\n${A1}\n1550000`, `${A1}[14프로 256 블랙]`],
]);

each('C10 한 번호에 다른 통신사가 둘이면 비우고 물어요', [
  [`${K} ${A1} SKT KT`, `${A1}[${K}] ?ask`],
  [`SKT KT ${K} ${A1}`, `${A1}[${K}] ?ask`],
  [`${N} SKT KT\n${S1}\n${S2}`, `${S1}[${N}] ?ask | ${S2}[${N}] ?ask`],
  [`${K} ${A1} SKT SKT용`, `${A1}[${K}] SKT`],
  // 대수를 같이 적었으면 차례대로 나누고 물어요. 수가 안 맞으면 비워요
  [`${N} 3대 (SKT 2, KT 1)\n${S1}\n${S2}\n${S3}`, `${S1}[${N}] SKT ?above | ${S2}[${N}] SKT ?above | ${S3}[${N}] KT ?above`],
  [`${N} 3대 SKT 1대 KT 2대\n${S1}\n${S2}\n${S3}`, `${S1}[${N}] SKT ?above | ${S2}[${N}] KT ?above | ${S3}[${N}] KT ?above`],
  ...['SKT 2, KT 1', 'KT 1, SKT 2'].map((w) => [`${N} 3대 (${w})\n${S1}\n${S2}`, `${S1}[${N}] | ${S2}[${N}]`]),
  [`${N} 2대 (SKT 1, KT 1)\n${S1}\n${S2}\n${W} 1대\n${S3}`, `${S1}[${N}] | ${S2}[${N}] | ${S3}[${W}]`],
  // 통신사 칸이 따로 있으면 그 칸이 맞아요
  [T(['모델명', '일련번호', '통신사', '비고'], [K, A1, 'SKT', 'KT 개통']), `${A1}[${K}] SKT 비고=KT 개통`],
  [T([K, A1, 'SKT', 'KT']), `${A1}[${K}] ?ask`],
]);

test('C30 운송장: 하이픈 없는 휴대폰 번호는 운송장 번호가 아니에요', () => {
  for (const p of ['01012345678', '01112345678', '0171234567']) for (const t of [`택배 김가상 ${p}`, `택배 ${p}`, `송장 김가상 ${p}`, `운송장번호 김가상 ${p}`, `${P1} ${A1}\n택배 김가상 ${p}`, `택배번호 ${p}`]) assert.equal(P.readStock(t).tracking, null, t);
  // 이름이 사이에 끼면 '번호'라고 적었을 때만이에요. 택배 회사 이름은 괜찮아요
  for (const t of ['택배 김가상 123456789012', '송장 김가상 1234-5678-9012']) assert.equal(P.readStock(t).tracking, null, t);
  for (const t of ['송장번호 김가상 123456789012', '택배 123456789012', '송장 CJ대한통운 1234-5678-9012', '택배 한진 1234 5678 9012', '운송장 롯데택배 123456789012', '송장번호는 1234-5678-9012 입니다']) assert.equal(P.readStock(t).tracking, '123456789012', t);
});

// ───────── 택배 송장 ─────────

test('C38 운송장: 택배사 이름 뒤나 앞에 적은 번호도 읽어요(끊어 적은 것 · 두 줄에 나눠 적은 것도)', () => {
  const [T11, T12, T13] = ['12345678901', '123456789012', '1234567890123'];
  for (const [ship, want] of [
    ['로젠 123-4567-8901', T11], ['CJ대한통운 1234-5678-9012', T12], ['한진 1234 5678 9012', T12], ['우체국 12345-6789-0123', T13], ['등기 12345-6789-0123', T13], ['우체국등기 1234567890123', T13], ['우체국택배 1234567890123', T13],
    ['CJ 1234 5678 90', '1234567890'], ['한진 1234 5678 901', '12345678901'], ['1234 5678 90 CJ대한통운', '1234567890'], ['대한통운 1234 5678 9012', T12], ['씨제이 1234-5678-9012', T12], ['CJ 1234-5678-9012', T12], ['cj123456789012', T12], ['롯데택배 1234-5678-9012', T12], ['롯데글로벌로지스 123456789012', T12], ['경동 1234567890', '1234567890'], ['대신택배 1234567890123', T13],
    ['일양로지스 1234567890', '1234567890'], ['합동택배 1234-5678-9012', T12], ['건영화물 1234567890', '1234567890'], ['천일택배 12345678901', T11], ['쿠팡 123456789012', T12], ['가상택배 123-4567-8901', T11],
    // 이름이 뒤에 있어도, 기호나 택배 말이 사이에 있어도
    ['123-4567-8901 로젠', T11], ['1234-5678-9012 CJ대한통운', T12], ['1234 5678 9012 / 한진택배', T12], ['123456789012 (한진)', T12], ['123-4567-8901 로젠택배입니다', T11], ['1234-5678-9012 송장번호입니다', T12],
    ['[한진택배] 1234-5678-9012', T12], ['로젠: 123-4567-8901', T11], ['로젠택배로 보냈습니다 123-4567-8901', T11], ['한진택배 2박스 1234-5678-9012', T12], ['로젠 두 박스 123-4567-8901', T11], ['한진택배 한박스\n1234-5678-9012', T12], ['로젠(착불) 123-4567-8901', T11], ['택배사: 로젠 / 123-4567-8901', T11], ['로젠택배\t123-4567-8901', T11], ['한진 택배 오늘 발송 1234-5678-9012', T12],
    ['로젠-12345678901', T11], ['로젠,123-4567-8901', T11], ['로젠 송장No.123-4567-8901', T11], ['123-4567-8901로젠', T11], ['1234-5678-9012한진택배', T12], ['대신 1234-567-890123', T13], ['한진 접수번호 1234-5678-9012', T12], ['CJ대한통운 문의 1588-1255 / 1234-5678-9012 CJ', T12], ['주문번호 98765432101234 / 로젠 123-4567-8901', T11], ['로젠 123-4567-8901 입금 부탁드려요', T11],
    // '송장번호'라고 적은 것의 다른 자릿수
    ['송장번호: 123-4567-8901', T11], ['송장번호 로젠 김가상 123-4567-8901', T11], ['운송장 12345 6789 0123', T13], ['등기번호 12345-6789-0123', T13],
    ['CJ대한통운 8809-6695-1628', '880966951628'], ['송장번호 880966951628', '880966951628'], // 880으로 시작해도 열두 자리는 상품 바코드가 아니에요
    // 두 줄에 나눠 적은 것
    ['로젠택배\n123-4567-8901', T11], ['택배사: 로젠\n송장번호: 123-4567-8901', T11], ['123-4567-8901\n로젠택배', T11], ['송장번호\n1234-5678-9012', T12], ['로젠택배\n\n123-4567-8901', T11],
  ]) for (const [text, rows] of [[`${ship}\n${P1} ${A1}`, `${A1}[${P1}]`], [`${P1} ${A1}\n${ship}`, `${A1}[${P1}]`], [ship, '없음']]) {
    const r = P.readStock(text);
    assert.deepEqual([r.tracking, say(r)], [want, rows], JSON.stringify(text));
  }
  // 폰과 한 줄에 적어도 비고에 안 남아요
  for (const t of [`${N} ${S1}택배 123-4567-8901 로젠`, `${N} ${S1} 로젠 123-4567-8901`, `로젠 123-4567-8901 ${N} ${S1}`, `${N} ${S1} / 123-4567-8901 로젠택배`, `${N} ${S1} 로젠 1234 5678 901`, `로젠 1234 5678 901 ${S1} ${N}`]) { const r = P.readStock(t); assert.deepEqual([r.tracking, say(r)], [T11, `${S1}[${N}]`], t); }
  // 몇 대인지 적은 말과 곁의 거래처는 남아요
  for (const t of ['로젠 총 3대 123-4567-8901', '총 3대 로젠 123-4567-8901', '로젠 123-4567-8901 총 3대']) { const r = P.readStock(`${t}\n${N}\n${S1}\n${S2}`); assert.deepEqual([r.tracking, r.said], [T11, 3], t); }
  for (const t of [`가상거래처 로젠 123-4567-8901\n${N} ${S1}`, `로젠 123-4567-8901 가상거래처\n${N} ${S1}`]) { const r = P.readStock(t, LO); assert.deepEqual([r.tracking, say(r)], [T11, `${S1}[${N}] 거래처=가상거래처`], t); }
  // 칸이 밀리지 않아요: 운송장이 없는 줄의 뒤 칸도 제자리예요
  for (const ship of [['로젠', '123-4567-8901'], ['123-4567-8901', '로젠'], ['', '송장번호 123-4567-8901']]) {
    const r = P.readStock(T([N, S1, ...ship, '가상1호점', 'SKT'], [N, S2, '', '', '시험점', 'KT']), LO);
    assert.deepEqual([r.tracking, say(r)], [T11, `${S1}[${N}] SKT 매장=가상1호점 | ${S2}[${N}] KT 매장=시험점`], ship.join('|'));
  }
});

test('C38 운송장: 전화 · 계좌 · 카드 · 주민번호 · 일련번호 · 상품 바코드는 택배사 곁에 있어도 운송장이 아니에요', () => {
  for (const t of [
    ...['010-1234-5678', '01012345678', '010 1234 5678', '02-123-4567', '02-1234-5678', '031-123-4567', '070-1234-5678', '0505-1234-5678', '1588-1255', '1588 0000', '1588-1255 17 프로', '1588 1255 256 블랙', '1588 1255 17프로 256 블랙', '1800 1255 26 울트라', '1588 1255 261223'].flatMap((p) => [`로젠 ${p}`, `${p} 한진택배`, `CJ대한통운 문의 ${p}`]),
    '우체국 123456-02-123456 김가상', '우체국 12345678901234', '우체국 계좌 1234-5678-9012', '1234-5678-9012 우체국 계좌', '1234-5678-9012 (우체국 예금주 김가상)', '우체국 1002-123-456789', '우체국 1234 5678 901234', '우체국\n12345678901234', '주문번호 1234-5678-9012 로젠', '사업자번호 1234567890 로젠', '롯데카드 1234-5678-9012-3456', '롯데 1234 5678 9012 3456', '롯데 1234 5678 9012 3456 1228', '한진 123-45-67890', '토스 1000-1234-5678',
    '우체국 900101-1234567', '등기 9001011234567', '로젠 821012345678', `로젠 ${S1}`, `대신 ${S1} ${N}`, `로젠 ${A1}`, `로젠 ${S1} ${S2}`, `쿠팡 ${EAN}`, `한진 ${IMEI}`, '로젠 2026-12-23 14:00', '로젠 3500원',
    // 택배사 이름으로 시작하는 다른 것, 다른 말이 사이에 낀 것
    '대신증권 1234-5678-9012', '경동시장 1234-5678-9012', '롯데백화점 1234-5678-9012', '등기부 1234-5678-9012', '쿠팡 주문번호 12345678901234', '1234-5678-9012', '123-4567-8901',
  ]) { const r = P.readStock(t); assert.deepEqual([r.tracking, r.bad.filter((b) => /운?송장/.test(b.text))], [null, []], t); }
  // 머리줄이 다른 것의 번호라고 말하는 칸은 옆 칸이 '택배'여도 아니에요
  for (const h of ['주문번호', '관리번호']) { const r = P.readStock(T(['모델', '일련번호', '받은방법', h], [N, S1, '택배', '1234-5678-9012'])); assert.deepEqual([r.tracking, r.rows.map((x) => x.number), r.bad], [null, [S1], []], h); }
  // 번호와 모델은 그대로 읽어요
  assert.equal(say(P.readStock(`대신 ${S1} ${N}`)), `${S1}[${N}] 비고=대신`);
  assert.equal(say(P.readStock(`로젠 ${S1} ${S2}`)), `${S1}[] 비고=로젠 | ${S2}[] 비고=로젠`);
});

test('C38 운송장: 은행 이름이 번호 뒤나 위아래 줄에 있으면 계좌예요. 돈 받을 계좌가 운송장 칸에 들어가면 안 돼요', () => {
  const acc = '110-123-456789', no = '123-4567-8901', got = (t) => P.readStock(t).tracking;
  for (const bank of ['신한', '신한은행', '신한은행입니다', '국민', '농협', '카카오뱅크', '카뱅', '토스', '토스뱅크', '새마을금고', '신협', '우리은행', '하나은행', '기업은행', '부산은행', '우리 김가상', '하나 김가상', '기업 김가상', '신한 김가상입니다', '농협 김가상 사장님', '국민(김가상)', '카카오 김가상']) {
    for (const t of [`로젠택배로 보냈습니다\n${acc}\n${bank}`, `로젠택배로 보냈습니다 ${acc} ${bank}`, `로젠택배로 보냈습니다 ${acc}\n${bank}`, `로젠택배로 보냈습니다\n\n${acc}\n\n${bank}`, `${bank}\n${acc}\n로젠택배로 보냈습니다`, `로젠 ${acc} / ${bank}`, `로젠택배로 보냈습니다\n110123456789\n${bank}`, `로젠택배 ${acc} (${bank})`, `로젠 1000-1234-5678 ${bank}`]) assert.deepEqual([got(t), P.readStock(t).bad], [null, []], JSON.stringify(t));
  }
  for (const w of ['입금 부탁드려요', '김가상 통장입니다', '위 계좌로 부탁드립니다', '예금주 김가상']) assert.deepEqual([got(`로젠택배로 보냈습니다\n${acc}\n${w}`), P.readStock(`로젠택배로 보냈습니다\n${acc}\n${w}`).bad], [null, []], w);
  assert.equal(got('로젠택배로 보냈습니다\n1000-1234-5678\n토스 김가상'), null);
  assert.deepEqual([got(`로젠택배\n${no}\n${acc}\n신한 김가상`), P.readStock(`로젠택배\n${no}\n${acc}\n신한 김가상`).bad], ['12345678901', []]);
  // 계좌를 따로 적었거나, 은행 이름과 같은 다른 말이거나, 송장번호라고 적었거나, 택배사 번호 모양이면 운송장이에요
  for (const t of [`로젠 ${no}\n신한 ${acc}`, `로젠 ${no}\n신한 김가상 ${acc}`, `로젠 ${no}\n우리 매장으로 보냈어요`, `로젠 ${no} 하나 보냈어요`, `로젠 ${no}\n하나 더 보낼게요`, `로젠 ${no}\n기업용입니다`, `로젠 ${no}\n부산 김가상`, `로젠 ${no}\n입금 확인 부탁드려요`, `로젠택배\n${no}\n신한 김가상`, `송장번호 ${no}\n신한 김가상`, `로젠 ${no}\n삼성 S26 256 블랙 ${S1}`]) assert.equal(got(t), '12345678901', JSON.stringify(t));
  assert.equal(got(`송장번호 ${acc}\n신한 김가상`), '110123456789');
});

test('C38 운송장: 시트에 입금 칸이 있거나 곁의 말이 돈 이야기뿐이면(입금했습니다 · 토스로 보냈어요) 송장을 계좌로 보고 지우지 않아요', () => {
  const read = (text) => { const r = P.readStock(text); return [r.rows.map((u) => [u.number, u.tracking]), r.tracking, r.bad.filter((b) => b.why !== 'tracking')]; }, digits = (t) => t.replace(/-/g, '');
  const ships = [['12345678901', '22345678901'], ['123-4567-8901', '223-4567-8901'], ['123456789012', '223456789012'], ['1234-5678-9012', '2234-5678-9012']];
  // 시트: 위아래 줄은 다른 폰의 것이라, 그 칸에 무엇이 적혔든 이 송장과는 상관없어요
  for (const [a, b] of ships) {
    const both = [[[S1, digits(a)], [S2, digits(b)]], digits(a), []], one = [[[S1, digits(a)], [S2, undefined]], digits(a), []];
    for (const h of ['입금가', '입금일', '입금액', '입금', '송금', '계좌', '은행', '매입가']) for (const rows of [
      [['송장번호', '모델', '일련번호', h], [a, N, S1, ''], [b, W, S2, '']], [[h, '모델', '일련번호', '송장번호'], ['', N, S1, a], ['', W, S2, b]], [['모델', '일련번호', h, '송장번호'], [N, S1, '완료', a], [W, S2, '완료', b]],
    ]) assert.deepEqual(read(T(...rows)), both, JSON.stringify(rows));
    for (const memo of ['입금완료', '입금 전', '토스', '계좌']) {
      assert.deepEqual(read(T(['모델', '일련번호', '비고', '송장번호'], [N, S1, '', a], [W, S2, memo, ''])), one, memo);
      assert.deepEqual(read(T(['송장번호', '모델', '일련번호', '비고'], ['', N, S2, memo], [a, W, S1, ''])), [[[S2, undefined], [S1, digits(a)]], digits(a), []], memo);
    }
    assert.deepEqual(read(T('12월 입금 내역', [`로젠 ${a}`, N, S1], [`로젠 ${b}`, W, S2], '입금 부탁드립니다')), both, a);
    // 칸마다 한 줄씩 붙은 표
    for (const rows of [['송장번호', '비고', a, '입금완료', b, '입금완료'], ['비고', '송장번호', '입금완료', a, '입금완료', b]]) assert.deepEqual(read(['모델명', '일련번호', ...rows.slice(0, 2), N, S1, ...rows.slice(2, 4), W, S2, ...rows.slice(4)].join('\n')), both, JSON.stringify(rows));
  }
  // 카톡 · 메모: 택배사나 송장번호를 곁에 적었어요
  for (const [a, b] of ships) for (const t of [
    ...['입금했습니다', '네 입금할게요~', '입금 부탁드립니다', '계좌 보내드릴게요', '계좌번호 알려주세요', '통장 확인 부탁드려요', '이체 완료했어요', '토스로 보냈어요', '카뱅으로 보냈습니다', '신한으로 이체했어요', '국민은행으로 보냈습니다'].flatMap((w) => [`로젠 ${a}\n${w}`, `운송장: 로젠 ${a}\n${w}`, `송장번호\n${a}\n${w}`, `로젠택배\n${a}\n\n${w}`, `${w}\n${a} 로젠`, `${w}\n\n${a}\n로젠택배`, `${N} ${S1} 로젠 ${a}\n${w}`]),
    ...['토스로 보냈어요', '국민은행으로 보냈습니다', '신한으로 이체했어요'].map((w) => `로젠 ${a} ${w}`), `로젠택배\n${a}\n${b}\n입금 부탁드려요`,
  ]) assert.equal(P.readStock(t).tracking, digits(a), JSON.stringify(t));
  // 택배사가 곁에 있어도 그 줄이 계좌라고 하면 계좌예요
  const acc = '110123456789';
  for (const t of [`로젠택배로 보냈습니다\n${acc}\n위 계좌로 부탁드립니다`, `로젠택배로 보냈습니다\n${acc}\n예금주 김가상`, `로젠택배로 보냈습니다\n${acc}\n김가상 통장입니다`, `계좌번호\n${acc}\n로젠으로 보냈어요`, `입금 계좌:\n${acc}\n로젠으로 보냈어요`, `아래 계좌로 입금 부탁드려요\n${acc}\n로젠으로 보냈어요`]) assert.deepEqual([P.readStock(t).tracking, P.readStock(t).bad], [null, []], JSON.stringify(t));
  // 송장인지 계좌인지 모르면 안 읽고 그렇다고 말해요
  for (const t of [`로젠 ${acc}\n신한 김가상`, `로젠택배로 보냈습니다\n${acc}\n국민은행으로 부탁드려요`, `로젠택배로 보냈습니다\n${acc}\n신한은행 계좌로 입금 부탁드립니다`, `로젠 ${acc} 신한은행 계좌로 부탁드려요`]) assert.deepEqual([P.readStock(t).tracking, P.readStock(t).bad.map((b) => b.why)], [null, ['ship']], JSON.stringify(t));
});

test("C38 운송장: '현금 대신'의 대신은 택배사가 아니에요", () => {
  const no = '1234-567-890123', digits = no.replace(/-/g, '');
  for (const t of [`현금 대신 ${no}`, `현금 대신 110-123-456789 신한 김가상`, `그거 대신 ${no} 보내 주세요`, `블랙 대신 ${no}`]) assert.equal(P.readStock(t).tracking, null, t);
  for (const t of [`대신 ${no}`, `대신택배 ${no}`, `대신화물 ${no}`, `오늘 대신택배 ${no}`, `대신으로 ${no}`, `${no} 대신`, `대신\n${no}`, `${N} ${S1}, 대신 ${no}`, `${N} ${S1} 대신 ${no}`, chat('가상통신 김과장', '오후 3:12', `대신 ${no}`), T([N, S1, '대신', no])]) assert.equal(P.readStock(t).tracking, digits, JSON.stringify(t));
});

test('C38 운송장: 표의 위 · 아래 · 사이에 칸을 나눠 적은 송장 줄도 읽고, 그 줄에 번호가 없다고 하지 않아요', () => {
  const no = '1234-5678-9012', H = ['모델', '번호', '상태'], [X, Y] = [[N, S1, '정상'], [W, S2, '정상']], [x, y] = [`${S1}[${N}]`, `${S2}[${W}]`];
  for (const ship of [['송장번호:', no], ['송장번호', no, ''], ['운송장', no], ['', '송장번호', no], ['택배', '송장번호', no], ['로젠', '송장번호', no], ['송장번호', '로젠', no], ['로젠', no], ['로젠택배', '', no], ['한진', '2박스', no], [no, '로젠'], ['송장번호', '123456789012']]) {
    for (const [rows, want] of [[[H, X, ship], x], [[H, ship, X], x], [[H, X, ship, Y], `${x} | ${y}`], [[ship, H, X, Y], `${x} | ${y}`], [[X.slice(0, 2), ship], x], [[ship, X.slice(0, 2)], x], [[X.slice(0, 2), Y.slice(0, 2), ship], `${x} | ${y}`]]) {
      const r = P.readStock(T(...rows));
      assert.deepEqual([r.tracking, say(r)], ['123456789012', want], JSON.stringify(rows));
    }
  }
  const two = P.readStock(T(H, X, ['송장번호', no, '2234-5678-9012']));
  assert.deepEqual([two.tracking, two.bad], ['123456789012', [{ line: 3, text: '운송장 223456789012', why: 'tracking' }]]);
  // 이름과 값을 번갈아 적은 줄(모델명 | S26 | 일련번호 | …)은 머리줄이 아니에요
  for (const rows of [
    [['모델명', N, '일련번호', S1, '송장번호', no]], [['일련번호', S1, '송장번호', no], [N]], [['송장번호', no, '일련번호', S1], [N]], [['모델명', N, '일련번호', S1, '택배사', '로젠', '송장번호', no]], [['모델명', N, '일련번호', S1, '로젠', no]],
    [['모델명', N, '택배사', '로젠'], ['일련번호', S1, '송장번호', no]], [['모델명', N], ['일련번호', S1], ['송장번호', no]], [['거래처', '가상통신', '송장번호', no], ['모델명', '일련번호'], [N, S1]],
    [['모델명', N, '일련번호', S1], ['로젠', no]], [['로젠', no], ['모델명', N, '일련번호', S1]], [['모델명', N], ['일련번호', S1], ['로젠택배', no]],
  ]) {
    const r = P.readStock(T(...rows));
    assert.deepEqual([r.tracking, r.bad, r.rows.map((u) => u.number)], ['123456789012', [], [S1]], JSON.stringify(rows));
  }
  // 어떻게 끊어 적었든, 이름표에 택배사를 같이 적었든, 그 줄에 다른 말이 있든 읽어요
  for (const [rows, want, bad = []] of [
    [[['모델명', N, '일련번호', S1, '송장', '1234 5678 901']], '12345678901'], [[['모델', '일련번호', '택배사', '운송장'], [N, S1, '택배', '1234 5678 90']], '1234567890'], [[H, X, ['송장번호', '1234 5678 90']], '1234567890'],
    [[H, X, ['SKT', '로젠 송장', no, '급함']], '123456789012', [{ line: 3, text: 'SKT 급함', why: 'none' }]], [[H, X, ['송장번호는', no]], '123456789012'], [[H, X, ['CJ대한통운 운송장번호:', '', no]], '123456789012'],
    [[['모델명', N, '일련번호', S1, '송장번호', '6902112170514']], '6902112170514'], [[H, X, ['로젠', no, '2026-12-23']], '123456789012'], [[['모델', '일련번호', '택배사', '운송장'], ['로젠', '', no], [N, S1]], '123456789012'],
    [[['모델', '일련번호', '송장번호'], [N, S1, '1234 5678 90']], '1234567890'],
    // 칸 이름이 없는 칸에 덧붙여 적은 것
    [[H, [N, S1, '정상', '로젠', no]], '123456789012'], [[H, [N, S1, '정상', '택배', no]], '123456789012'], [[H, [N, S1, '정상', no, 'CJ']], '123456789012'], [[H, X, ['합계', '1대', '택배', no]], '123456789012'],
    [[['모델명', '일련번호', '송장번호'], ['택배', no, '2234-5678-9012'], [N, S1, '']], '123456789012', [{ line: 2, text: '운송장 223456789012', why: 'tracking' }]],
  ]) {
    const r = P.readStock(T(...rows));
    assert.deepEqual([r.tracking, r.bad, r.rows.map((u) => u.number)], [want, bad, [S1]], JSON.stringify(rows));
  }
  // 머리줄이 다른 것의 번호라고 말하는 칸은 그 줄에 택배만 적혀 있어도 아니에요
  for (const rows of [
    [['모델', '일련번호', '받은방법', '주문번호'], [N, S1, '방문', ''], ['', '', '택배', no]], [['모델', '일련번호', '주문번호', '택배사'], [N, S1, no, '로젠']], [['모델', '일련번호', '받은방법', '주문번호', '비고'], [N, S1, '로젠', no, '송장 없음']],
  ]) {
    const r = P.readStock(T(...rows));
    assert.deepEqual([r.tracking, r.rows.map((u) => u.number)], [null, [S1]], JSON.stringify(rows));
  }
  // 송장이 없는 줄은 택배 말뿐이어도 말없이 빼지 않아요
  assert.deepEqual(P.readStock(T(H, X, ['택배', '보냈습니다', ''])).bad, [{ line: 3, text: '택배 보냈습니다', why: 'none' }]);
  // 폰의 줄에서 일련번호 칸에 적은 것은 자릿수가 틀린 번호예요
  const odd = P.readStock(T(['모델', '받은방법', '일련번호'], [N, '택배', '1234567890'], [W, '택배', S2]));
  assert.deepEqual([odd.tracking, odd.bad.map((b) => [b.line, b.why]), odd.rows.map((u) => u.number)], [null, [[2, 'length']], [S2]]);
});

test("C38 운송장: '송장번호'라고 적은 번호의 자릿수가 안 맞으면 앞의 일부만 넣거나 말없이 버리지 않고 알려요", () => {
  const H = ['모델명', '일련번호', '비고'], places = (no) => [
    [`${N} ${S1}\n송장번호 ${no}`, 2], [`${N} ${S1}\n송장번호 김가상 ${no}`, 2], [`${N} ${S1}\n운송장번호: ${no}`, 2], [`운송장: ${no}\n${N} ${S1}`, 1], [`${N} ${S1} 송장번호 ${no}`, 1], [`${N} ${S1}\n택배번호는 ${no}입니다`, 2],
    [T([N, S1], ['송장번호', no]), 2], [T([N, S1], ['운송장:', no, '']), 2], [T(H, [N, S1, ''], ['송장번호', no]), 3], [T(H, ['운송장', '', no], [N, S1, '']), 2],
    [T(['모델명', N, '일련번호', S1, '송장번호', no]), 1], [T(['모델명', '일련번호', '송장번호'], [N, S1, no]), 2], [['모델명', '일련번호', '송장번호', N, S1, no].join('\n'), 6],
  ];
  for (const no of ['12345678', '1234-5678', '1234 5678', '123456789012345', '1234567890123456', '1234-5678-9012-3456', '1234 5678 9012 3456', '123-4567-8901-2345', '0123-4567-8901-2345', '612-4485-644430040', '7368-8763-2']) for (const [text, line] of places(no)) {
    const r = P.readStock(text);
    assert.deepEqual([r.tracking, r.bad, say({ ...r, bad: [] })], [null, [{ line, text: `운송장 ${no.replace(/\D/g, '')}`, why: 'length' }], `${S1}[${N}]`], JSON.stringify(text));
  }
  // 열에서 열네 자리면 낯설게 끊어 적은 것도 읽어요
  for (const no of ['294-9612-4514024', '12-3456-7890', '123456-789012', '12345-67890', '1234-5678-9012-3']) for (const [text] of places(no)) {
    const r = P.readStock(text);
    assert.deepEqual([r.tracking, r.bad, say(r)], [no.replace(/\D/g, ''), [], `${S1}[${N}]`], JSON.stringify(text));
  }
  // 전화 · 주민번호 · 계좌 · 날짜 · 금액은 송장 곁에 있어도 운송장이 아니고, 송장을 못 읽었다고 하지도 않아요
  for (const t of ['송장 010-1234-5678로 보내주세요', '송장번호: 01012345678', '송장 02-123-4567', '운송장 031-123-4567', '송장 1588-0000', '송장번호 문의 1588-0000', '송장번호 900101-1234567', '송장 3333-01-1234567', '송장 110-12-345678', '송장 2026-12-23 발송',
    '송장 20261223', '송장번호 26-12-23', '송장비 12000000원', '송장 12000000원', '송장 없음', '송장번호는 내일 보낼게요', '송장번호:', '송장 2장']) {
    for (const text of [`${N} ${S1}\n${t}`, T([N, S1], t.split(' ')), T(H, [N, S1, ''], t.split(' '))]) {
      const r = P.readStock(text);
      assert.deepEqual([r.tracking, r.bad.filter((b) => /운송장 [\d번]|송장번호 칸/.test(b.text)), r.rows.map((u) => u.number)], [null, [], [S1]], JSON.stringify(text));
    }
  }
});

test('C38 운송장: 운송장으로 보이는데 못 읽은 것은 말없이 버리지 않고 한 번 말해요. 계좌일 수도 있어서 숫자는 안 적어요', () => {
  const H = ['모델명', '일련번호', '송장번호'], no = '123-4567-8901', T11 = '12345678901', small = '1.23457E+11';
  const read = (text) => { const r = P.readStock(text, { ...CHAT, places: ['가상1호점'] }); return [r.tracking, r.rows.map((u) => [u.number, u.note]), r.bad]; };
  const ship = (line) => ({ line, text: '운송장 번호', why: 'ship' }), cell = (line) => ({ line, text: '송장번호 칸', why: 'cell' }), one = [S1, ''], two = [S2, ''];
  for (const [text, tracking, rows, ...bad] of [
    // 뒷자리만 이어 적은 것
    [`로젠 ${no}, 8902, 8903`, T11, [], ship(1)], [`로젠 ${no} / 8902`, T11, [], ship(1)], [`로젠 ${no}~8903`, T11, [], ship(1)], [`로젠 ${no} 8902 8903`, T11, [], ship(1)], [`로젠 ${no}, 8902입니다`, T11, [], ship(1)], [`${N} ${S1} 로젠 ${no}, 8902`, T11, [one], ship(1)], [`${N} ${S1}\n송장번호: ${no}, 8902`, T11, [one], ship(2)], [T(H, [N, S1, `${no}, 8902`]), T11, [one], ship(2)],
    // 다른 말이 사이에 낀 것
    [`로젠 김과장님 ${no}`, null, [], ship(1)], [`로젠 김가상 ${no}`, null, [], ship(1)], [`택배 김가상 123456789012`, null, [], ship(1)], ['송장 김가상 1234-5678-9012', null, [], ship(1)], [`${no} 김과장님 로젠택배`, null, [], ship(1)], [`${N} ${S1}\n로젠 가상1호점 ${no}`, null, [one], ship(2)],
    // 택배사가 위나 아래 줄에 있는데 번호 줄에 다른 말이 있는 것
    [`로젠\n가상1호점 ${no}`, null, [], ship(2)], [`가상1호점 ${no}\n로젠택배`, null, [], ship(1)], [`로젠택배로 보냈습니다\n\n김가상 ${no}`, null, [], ship(3)], [`로젠 ${no}\n김가상 123-4567-8902`, T11, [], ship(2)],
    // 엑셀이 줄여 보여 준 것. 한 칸이면 칸을, 여럿이어도 한 번만 말해요
    [T(H, [N, S1, small], [W, S2, small]), null, [one, two], cell(2)], [T([N, S1, '로젠', small]), null, [[S1, '로젠']], cell(1)], [`${N} ${S1}\n송장번호 ${small}`, null, [one], cell(2)], [`로젠 ${small}`, null, [], cell(1)], [T(H.slice(0, 2), [N, S1], ['송장번호', small]), null, [one], cell(3)], [[...H, N, S1, small].join('\n'), null, [one], cell(6)],
    // 송장번호 칸에 번호가 덜 적힌 것
    [T(H, [N, S1, '8901'], [W, S2, no]), T11, [one, two], ship(2)], [T(H, [N, S1, 'EB123456789KR']), null, [one], ship(2)], [T(H, [N, S1, '1234 567']), null, [one], ship(2)], [[...H, N, S1, '8901'].join('\n'), null, [one], ship(6)],
    // 글에 '송장번호'라고 적은 값이 운송장 모양이 아닌 것(국제 우편 · 뒷자리만 · 이상하게 끊은 것)
    ...['송장번호 EB123456789KR', '송장번호: EB123456789KR 입니다', '송장번호 = EB123456789KR', '운송장 EB 123 456 789 KR', '등기번호 RR123456789KR', '송장번호: 8901', '송장번호 뒷자리 8901', '송장 1234/5678/9012', '송장번호 1 2 3 4 5 6 7 8 9 0 1 2', '송장번호 1234_5678_9012', '송장번호 7654321', '송장번호 12-3456']
      .flatMap((x) => [[`${N} ${S1}\n${x}`, null, [one], ship(2)], [`${N} ${S1} ${x}`, null, [one], ship(1)]]),
    [`${N} ${S1}\n송장번호 EB123456789KR\n${W} ${S2}\n송장번호 ${no}`, T11, [one, two], ship(2)],
    ...['송장번호 010-1234-5678', '송장번호 900101-1234567', '송장번호 2026-12-23', '송장번호 20261223', '송장번호 1588-1234', '송장번호 0000', '송장번호는 내일 드릴게요', '송장 3장'].map((x) => [`${N} ${S1}\n${x}`, null, [one]]),
    [`${N} ${S1}\n송장번호 ${W} ${S2}`, null, [one, two]],
    // 번호가 아닌 것은 말하지 않아요
    [T(H, [N, S1, '직접 수령'], [W, S2, '12/23 발송']), null, [one, two]], [T(H, [N, S1, '010-1234-5678'], [W, S2, '2026-12-23']), null, [one, two]], [T(H, [N, S1, ''], [W, S2, '3500원']), null, [one, two]],
    [`로젠 ${no}, 3500원`, T11, []], [`로젠 ${no}, 2박스`, T11, []], [`로젠 ${no}, ${N} ${S1}`, T11, [one]], [`로젠 ${no} ${S1} ${N}`, T11, [one]], ['로젠택배로 보냈습니다', null, []], ['로젠택배로 보냈습니다\n김가상 010-1234-5678', null, []], [`로젠택배로 보냈습니다\n신한 김가상 ${no}`, null, []], [`로젠 ${no}\n국민은행 김가상 110-1234-5678`, T11, []],
    [T([...H.slice(0, 2), '주문번호'], [N, S1, no]) + '\n로젠택배로 보냈습니다', null, [one]], [T([...H.slice(0, 2), '바코드'], [N, S1, '8.80610E+12']), null, [one]],
  ]) assert.deepEqual(read(text), [tracking, rows, bad], JSON.stringify(text));
});

test('C38 운송장: 어느 폰의 것인지 알면 그 폰의 줄(rows[].tracking)에 적어요. 매장마다 · 거래처마다 다른 송장이 섞이지 않아요', () => {
  const [a, b, c, d] = ['1', '2', '3', '4'].map((n) => `1111-2222-333${n}`), digits = (t) => t.replace(/-/g, ''), shop = (n) => `가상${n}호점`;
  const of = (text) => { const r = P.readStock(text, { ...CHAT, places: ['가상1호점', '가상2호점', '가상3호점', '가상4호점'] }); return r.rows.map((u) => [u.number, u.tracking && u.tracking.split(', ')]); };
  const want = (text, ...list) => assert.deepEqual(of(text), list.map(([n, ...ships]) => [n, ships.length ? ships.map(digits) : undefined]), JSON.stringify(text));
  // 시트의 같은 줄
  want(T([N, S1, shop(1), `로젠 ${a}`], [N, S2, shop(2), `로젠 ${b}`]), [S1, a], [S2, b]);
  want(T(['모델', '일련번호', '매장', '송장번호'], [N, S1, shop(1), a], [N, S2, shop(2), b]), [S1, a], [S2, b]);
  want(T(['모델', '일련번호', '매장', '송장번호'], [N, S1, shop(1), a], [N, S2, shop(2), b], [N, S3, shop(3), c], [N, S4, shop(4), d]), [S1, a], [S2, b], [S3, c], [S4, d]);
  want(T(['모델', '일련번호', '거래처', '택배사', '송장번호'], [N, S1, '가상통신', '로젠', a], [N, S2, '시험도매', '한진', b], [N, S3, '시험도매', '', '']), [S1, a], [S2, b], [S3]);
  want(['모델명', '일련번호', '매장', '송장번호', N, S1, shop(1), a, W, S2, shop(2), b].join('\n'), [S1, a], [S2, b]);
  // 같은 줄에 적은 글
  want(`${N} ${S1} ${shop(1)} 로젠 ${a}\n${N} ${S2} ${shop(2)} 로젠 ${b}`, [S1, a], [S2, b]);
  // 카톡: 그 사람이 보낸 폰의 것이에요. 폰을 안 보낸 사람이면 그 사람의 거래처 폰이고, 우리 직원이 적은 것은 몰라요
  const [kim, lee, park] = ['가상통신 김과장', '가상통신 이대리', '시험도매 박대리'].map((w) => (s) => chat(w, '오후 3:12', s));
  want([kim(`${N} ${S1}`), kim(`로젠 ${a}`), park(`${N} ${S2}`), park(`한진 ${b}`)].join('\n'), [S1, a], [S2, b]);
  want([kim(`로젠 ${a}`), park(`${N} ${S2}`), kim(`${N} ${S1}`), park(`한진 ${b}`)].join('\n'), [S2, b], [S1, a]);
  want([kim(`${N} ${S1}`), park(`${N} ${S2}`), lee(`로젠 ${a}`)].join('\n'), [S1, a], [S2]);
  want([kim(`${N} ${S1}`), park(`${N} ${S2}`), chat('김직원', '오후 3:12', `로젠 ${a}`)].join('\n'), [S1], [S2]);
  // 매장 · 거래처 이름표로 나뉜 덩이
  for (const key of ['매장: ', '']) want(`${key}${shop(1)}\n${N} ${S1}\n로젠 ${a}\n${key}${shop(2)}\n${N} ${S2}\n로젠 ${b}`, [S1, a], [S2, b]);
  want(`거래처: 가상통신\n로젠 ${a}\n${N} ${S1}\n거래처: 시험도매\n로젠 ${b}\n${N} ${S2}`, [S1, a], [S2, b]);
  want(`매장: ${shop(1)}\n${N} ${S1}\n로젠 ${a}\n매장: ${shop(2)}\n${N} ${S2}`, [S1, a], [S2]);
  want(kim(`${shop(1)}\n${N} ${S1}\n로젠 ${a}\n${shop(2)}\n${N} ${S2}\n로젠 ${b}`), [S1, a], [S2, b]);
  // 이름표가 없으면 폰과 송장을 번갈아 적은 차례
  want(`${N} ${S1} ${shop(1)}\n로젠 ${a}\n${N} ${S2} ${shop(2)}\n로젠 ${b}, ${c}`, [S1, a], [S2, b, c]);
  want(`로젠 ${a}\n${N} ${S1} ${shop(1)}\n로젠 ${b}\n${N} ${S2} ${shop(2)}\n${N} ${S3} ${shop(3)}`, [S1, a], [S2, b], [S3, b]);
  want(['모델: ' + N, '일련번호: ' + S1, '매장: ' + shop(1), '송장번호: ' + a, '', '모델: ' + N, '일련번호: ' + S2, '매장: ' + shop(2), '송장번호: ' + b].join('\n'), [S1, a], [S2, b]);
  // 어느 것의 것인지 모르면 그 사람 폰 모두의 것이고, 한 곳으로 가는 폰뿐이면 물을 것도 없어요
  want(`${N} ${S1} ${shop(1)}\n로젠 ${a}\n${N} ${S2} ${shop(2)}`, [S1, a], [S2, a]);
  want(`로젠 ${a}, ${b}\n${N} ${S1}\n한진 ${c}\n${N} ${S2}`, [S1, a, b, c], [S2, a, b, c]);
  want(`${N} ${S1}\n${N} ${S2}`, [S1], [S2]);
});

test('C38 운송장: 송장을 매장 이름 앞이나 맨 끝에 적었거나 매장을 같이 적은 글도 제 폰에 적어요. 어느 덩이 것인지 모르면 그 덩이들 모두에요', () => {
  const [a, b] = ['1111-2222-3331', '1111-2222-3332'], digits = (t) => t.replace(/-/g, ''), shop = (n) => `가상${n}호점`, [kim, park] = ['가상통신 김과장', '시험도매 박대리'].map((w) => (s) => chat(w, '오후 3:12', s));
  const want = (text, ...list) => assert.deepEqual(P.readStock(text, { suppliers: ['가상통신', '시험도매'], places: [1, 2, 3].map(shop) }).rows.map((u) => [u.number, u.tracking]), list.map(([n, ...ships]) => [n, ships.length ? ships.map(digits).join(', ') : undefined]), JSON.stringify(text));
  // 송장을 이름표 앞마다 적은 글(송장 ↵ 매장 ↵ 폰)이면 바로 뒤 폰들의 것이에요
  for (const key of ['매장: ', '']) for (const gap of ['\n', '\n\n']) want(`로젠 ${a}\n${key}${shop(1)}\n${N} ${S1}${gap}로젠 ${b}\n${key}${shop(2)}\n${N} ${S2}`, [S1, a], [S2, b]);
  want(`로젠 ${a}\n거래처: 가상통신\n${N} ${S1}\n로젠 ${b}\n거래처: 시험도매\n${N} ${S2}`, [S1, a], [S2, b]);
  want(`거래처: 가상통신\n로젠 ${a}\n매장: ${shop(1)}\n${N} ${S1}\n로젠 ${b}\n매장: ${shop(2)}\n${N} ${S2}`, [S1, a], [S2, b]);
  want([kim(`로젠 ${a}`), kim(shop(1)), kim(`${N} ${S1}`), kim(shop(2)), kim(`${N} ${S2}`), kim(`로젠 ${b}`), kim(shop(3)), kim(`${N} ${S3}`)].join('\n'), [S1, a], [S2, a], [S3, b]);
  // 송장이 제 송장 없는 덩이 여럿의 뒤에 있으면 어느 덩이 것인지 몰라서 그 모두의 것이에요
  for (const key of ['매장: ', '']) {
    want(`${key}${shop(1)}\n${N} ${S1}\n${key}${shop(2)}\n${N} ${S2}\n로젠 ${a}`, [S1, a], [S2, a]);
    want(`${key}${shop(1)}\n${N} ${S1}\n\n${key}${shop(2)}\n${N} ${S2}\n\n로젠 ${a}\n로젠 ${b}`, [S1, a, b], [S2, a, b]);
    want(`${key}${shop(1)}\n${N} ${S1}\n로젠 ${a}\n${key}${shop(2)}\n${N} ${S2}\n${key}${shop(3)}\n${N} ${S3}\n로젠 ${b}`, [S1, a], [S2, b], [S3, b]);
  }
  want(`거래처: 가상통신\n${N} ${S1}\n거래처: 시험도매\n${N} ${S2}\n로젠 ${a}`, [S1, a], [S2, a]);
  want(`매장: ${shop(1)}\n${N} ${S1}\n로젠 ${a}\n${N} ${S3}\n매장: ${shop(2)}\n${N} ${S2}\n로젠 ${b}`, [S1, a], [S3, a], [S2, b]);
  // 송장 줄에 매장이나 거래처를 적었으면 그 폰의 것이에요. 다른 사람이 보낸 폰이어도요
  for (const f of [(n, no) => `${shop(n)} 로젠 ${no}`, (n, no) => `로젠 ${no} ${shop(n)}`, (n, no) => `로젠 ${no} (${shop(n)})`, (n, no) => `매장: ${shop(n)} / 로젠 ${no}`]) {
    want(`${shop(1)}\n${N} ${S1}\n${shop(2)}\n${N} ${S2}\n${f(1, a)}\n${f(2, b)}`, [S1, a], [S2, b]);
    want(`${N} ${S1} ${shop(1)}\n${N} ${S2} ${shop(2)}\n${f(2, b)}\n${f(1, a)}`, [S1, a], [S2, b]);
    want([kim(`${N} ${S1} ${shop(1)}`), park(`${N} ${S2} ${shop(2)}`), chat('김직원', '오후 3:12', f(1, a)), chat('김직원', '오후 3:12', f(2, b))].join('\n'), [S1, a], [S2, b]);
  }
  want(`거래처: 가상통신\n${N} ${S1}\n거래처: 시험도매\n${N} ${S2}\n가상통신 로젠 ${a}\n시험도매 로젠 ${b}`, [S1, a], [S2, b]);
});

test('C38 운송장: 번호를 못 읽은 줄의 송장은 다른 폰에 안 붙이고 그 줄의 글에 남겨요. 번호만 고쳐 다시 읽으면 그 폰의 것이에요', () => {
  const [a, b, c] = ['1111-2222-3331', '1111-2222-3332', '1111-2222-3333'], digits = (t) => t.replace(/-/g, ''), H = ['모델', '일련번호', '매장', '송장번호'], opt = { ...CHAT, places: ['가상1호점', '가상2호점'] };
  const read = (text) => { const r = P.readStock(text, opt); return [r.rows.map((u) => [u.number, u.tracking]), r.bad.map((x) => [x.line, x.text, x.why]), r.tracking]; };
  assert.deepEqual(read(T(H, [N, S1, '가상1호점', a], [N, '12345678', '가상2호점', b])), [[[S1, digits(a)]], [[3, `${N} 12345678 가상2호점 송장 ${digits(b)}`, 'length']], digits(a)]);
  assert.deepEqual(read(T(H, [N, '12345678', '가상2호점', b], [N, S1, '가상1호점', a], [N, S2, '가상1호점', c])),
    [[[S1, digits(a)], [S2, digits(c)]], [[2, `${N} 12345678 가상2호점 송장 ${digits(b)}`, 'length'], [4, `운송장 ${digits(c)}`, 'tracking']], digits(a)]);
  assert.deepEqual(read(`${N} 7654321 가상2호점 송장 ${digits(b)}`), [[[S2, digits(b)]], [], digits(b)]);
  // 송장을 한 줄에만 적은 시트(합친 칸)면 그 송장은 다른 줄의 것이기도 해요. 폰을 하나도 못 읽었으면 전처럼 따로 줘요
  assert.deepEqual(read(T(H, [N, '12345678', '가상1호점', a], [N, S1, '가상1호점', ''], [N, S2, '가상1호점', ''])), [[[S1, digits(a)], [S2, digits(a)]], [[2, `${N} 12345678 가상1호점`, 'length']], digits(a)]);
  assert.deepEqual(read(T(H, [N, '12345678', '가상1호점', a])), [[], [[2, `${N} 12345678 가상1호점`, 'length']], digits(a)]);
});

test('C38 운송장이 둘 이상이면 처음 것만 tracking이고, 나머지는 말없이 빠지지 않고 bad(tracking)로 알려요', () => {
  const [T1, T2, T3] = ['123456789012', '223456789012', '32345678901'];
  for (const [text, want] of [
    ['CJ 1234-5678-9012, 2234-5678-9012', [[1, T2]]], ['CJ 1234-5678-9012 / 로젠 323-4567-8901', [[1, T3]]], ['1234-5678-9012 CJ / 323-4567-8901 로젠', [[1, T3]]], ['운송장 1234-5678-9012\n운송장 2234-5678-9012', [[2, T2]]],
    ['송장번호 1234-5678-9012 2234-5678-9012', [[1, T2]]], ['송장번호 1234 5678 9012 2234 5678 9012', [[1, T2]]], ['송장번호 1234 5678 9012 3234 5678 901', [[1, T3]]], ['CJ 1234 5678 9012 3234 5678 901', [[1, T3]]], ['송장번호: 1234 5678 9012 1113 1450 61862', [[1, '1113145061862']]], ['CJ 운송장 1234 5678 9012 2561 9246 950577', [[1, '25619246950577']]], ['송장번호 김가상 1234-5678-9012, 2234-5678-9012', [[1, T2]]], ['송장번호는 김가상 1234 5678 9012 2234 5678 9012', [[1, T2]]], ['택배번호 로젠 김가상 1234-5678-9012 / 2234-5678-9012', [[1, T2]]], ['CJ 1234-5678-9012,2234-5678-9012', [[1, T2]]], ['CJ 123456789012,223456789012', [[1, T2]]], [`한진 1234 5678 9012\n${N} ${S1}\n로젠 323-4567-8901\n${W} ${S2}`, [[3, T3]]], [`CJ 1234-5678-9012\n한진 2234-5678-9012\n로젠 323-4567-8901`, [[2, T2], [3, T3]]],
    // 택배사 아래에 번호만 여러 줄, 번호 줄 아래에 택배사
    ['로젠택배 송장번호\n1234-5678-9012\n2234-5678-9012\n323-4567-8901', [[3, T2], [4, T3]]], ['1234-5678-9012\nCJ대한통운\n\n2234-5678-9012\n한진택배', [[4, T2]]], ['1234-5678-9012\nCJ대한통운\n2234-5678-9012', [[3, T2]]],
    ['CJ 1234-5678-9012\n2234-5678-9012\n323-4567-8901', [[2, T2], [3, T3]]], [`${N} ${S1}\n1234-5678-9012\n2234-5678-9012 한진\n${N} ${S2}`, [[3, T2]]], ['로젠 1234-5678-9012 2234-5678-9012 보냈습니다\n323-4567-8901', [[1, T2], [2, T3]]],
    // 같은 번호를 두 번 적은 것은 하나예요
    ['운송장 1234 5678 9012\nCJ 123456789012', []], ['CJ 1234-5678-9012, 1234-5678-9012', []],
    // 줄마다 운송장이 있는 시트
    [T(['모델', '일련번호', '택배사', '송장번호'], [N, S1, '로젠', '1234-5678-9012'], [N, S2, '로젠', '1234-5678-9012'], [N, S3, '한진', '2234-5678-9012']), [[4, T2]]],
  ]) {
    const r = P.readStock(text);
    assert.deepEqual([r.tracking, r.bad], [T1, want.map(([line, no]) => ({ line, text: `운송장 ${no}`, why: 'tracking' }))], JSON.stringify(text));
  }
  // 송장번호 칸은 이름이 그것이면 택배사 칸이 없어도, 떨어져 있어도 읽고 폰의 비고에 안 남아요
  const r = P.readStock(T(['송장번호', '모델', '일련번호', '택배사'], ['1234-5678-9012', N, S1, '로젠'], ['', N, S2, '로젠']));
  assert.deepEqual([r.tracking, say(r)], [T1, `${S1}[${N}] | ${S2}[${N}]`]);
  const more = P.readStock(T(['모델', '송장번호', '일련번호'], [N, '1234-5678-9012 / 2234-5678-9012', S1], [N, '방문수령', S2]));
  assert.deepEqual([more.tracking, more.bad, say({ ...more, bad: [] })], [T1, [{ line: 2, text: `운송장 ${T2}`, why: 'tracking' }], `${S1}[${N}] | ${S2}[${N}]`]);
  // 받은 방법 칸의 '택배'나, 표 위에 이름과 값으로 적은 송장번호가 뒤 줄의 칸을 바꾸지 않아요
  for (const t of [T(['모델', '일련번호', '송장번호', '받은방법'], [N, S1, '1234-5678-9012', '택배'], [N, S2, '1234-5678-9012', '택배']), T(['송장번호', '1234-5678-9012'], ['모델명', '일련번호'], [N, S1], [N, S2])]) {
    const r = P.readStock(t);
    assert.deepEqual([r.tracking, r.bad, r.rows.map((x) => `${x.number}[${x.name}]`)], [T1, [], [`${S1}[${N}]`, `${S2}[${N}]`]], t);
  }
  // 칸마다 한 줄씩 붙은 표
  const flat = P.readStock(['모델명', '일련번호', '송장번호', N, S1, '1234-5678-9012', W, S2, '2234-5678-9012'].join('\n'));
  assert.deepEqual([flat.tracking, flat.bad, say({ ...flat, bad: [] })], [T1, [{ line: 9, text: `운송장 ${T2}`, why: 'tracking' }], `${S1}[${N}] | ${S2}[${W}]`]);
});

// ───────── 카톡 보낸 사람 ─────────

const CHAT = { suppliers: ['가상통신', '시험도매', '가상1호점', '가온', 'KT 가상물류', '(주)한결유통'], places: ['가상1호점', '시험점'] };
const wrapped = (s) => (/["\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
// 복사한 모양은 PC · 폰 · 판마다 이름과 시각의 차례와 기호가 달라요
const HEADS = {
  'PC [이름] [오후 3:12] 글': (n, s) => `[${n}] [오후 3:12] ${s}`, 'PC 24시': (n, s) => `[${n}] [15:12] ${s}`, 'PC 영어': (n, s) => `[${n}] [3:12 PM] ${s}`, 'PC 붙은 것': (n, s) => `[${n}][오후 3:12]${s}`, 'PC 날짜까지': (n, s) => `[${n}] [2026. 12. 23. 오후 3:12] ${s}`,
  '날짜, 이름 : 글': (n, s) => `2026. 12. 23. 오후 3:12, ${n} : ${s}`, '년월일, 이름 : 글': (n, s) => `2026년 12월 23일 오후 3:12, ${n} : ${s}`, '요일까지, 이름 : 글': (n, s) => `2026년 12월 23일 수요일 오후 3:12, ${n} : ${s}`, '날짜, 이름: 글': (n, s) => `2026. 12. 23. 오후 3:12, ${n}: ${s}`, '줄표 날짜, 이름 : 글': (n, s) => `2026-12-23 15:12, ${n} : ${s}`, '초까지, 이름 : 글': (n, s) => `2026. 12. 23. 오후 3:12:05, ${n} : ${s}`,
  '이름, 날짜 : 글': (n, s) => `${n}, 2026. 12. 23. 오후 3:12 : ${s}`, '이름, 날짜: 글': (n, s) => `${n}, 2026. 12. 23. 오후 3:12: ${s}`, '이름, 년월일 : 글': (n, s) => `${n}, 2026년 12월 23일 오후 3:12 : ${s}`, '이름, 날짜 ↵ 글': (n, s) => `${n}, 2026. 12. 23. 오후 3:12\n${s}`,
  '이름, [날짜] ↵ 글': (n, s) => `${n}, [2026. 12. 23. 오후 3:12]\n${s}`, '이름, [날짜] 글': (n, s) => `${n}, [2026. 12. 23. 오후 3:12] ${s}`, '이름, [년월일] ↵ 글': (n, s) => `${n}, [2026년 12월 23일 오후 3:12]\n${s}`, '이름, [줄표 날짜] ↵ 글': (n, s) => `${n}, [2026-12-23 15:12]\n${s}`,
  // 영어로 쓰는 폰 · 맥 카톡의 저장본(그대로 · 엑셀로 연 것) · 라인의 저장본. 저장본은 여러 줄짜리 말을 따옴표로 싸요
  '영어 날짜, 이름 : 글': (n, s) => `December 23, 2026 at 3:12 PM, ${n} : ${s}`, '영어 줄인 날짜, 이름 : 글': (n, s) => `Dec 23, 2026, 15:12, ${n} : ${s}`, '영어 날짜(일 먼저), 이름 : 글': (n, s) => `23 December 2026 at 15:12, ${n} : ${s}`, '이름, [영어 날짜] ↵ 글': (n, s) => `${n}, [Dec 23, 2026 at 3:12 PM]\n${s}`,
  '맥 날짜,"이름","글"': (n, s) => `2026-12-23 15:12:05,"${n}","${s.replace(/"/g, '""')}"`, '맥 저장본을 엑셀로': (n, s) => `2026-12-23 15:12:05\t${n}\t${wrapped(s)}`, '라인 시각⇥이름⇥글': (n, s) => `15:12\t${n}\t${wrapped(s)}`, '라인 오후': (n, s) => `오후 03:12\t${n}\t${wrapped(s)}`,
  '[날짜] 이름: 글': (n, s) => `[2026. 12. 23. 오후 3:12] ${n}: ${s}`, '[시각] 이름 : 글': (n, s) => `[오후 3:12] ${n} : ${s}`, '이름 [시각] 글': (n, s) => `${n} [오후 3:12] ${s}`, '이름 오후 3:12 ↵ 글': (n, s) => `${n} 오후 3:12\n${s}`,
};

test('C39 카톡 보낸 사람 이름에 거래처가 통째로 들었으면 그 줄들의 거래처예요. 어느 모양으로 복사했든 이름은 비고에 안 남아요', () => {
  for (const [what, f] of Object.entries(HEADS)) for (const [who, shop] of [['가상통신', '가상통신'], ['가상통신 김과장', '가상통신'], ['김가상 과장(가상 통신)', '가상통신'], ['김가상', ''], ['김가상 과장', ''], ['가상1호점', ''], ['가상1호점 매니저', '']]) {
    const t = [f(who, '사진'), f(who, `${N} ${S1}`), f(who, `${P1}\n${A1}`), f(who, '삭제된 메시지입니다.')].join('\n'), r = P.readStock(t, CHAT), from = shop && ` 거래처=${shop}`;
    assert.equal(say(r), `${S1}[${N}]${from} | ${A1}[${P1}]${from}`, `${what}: ${who}`);
    // 왜 그 거래처인지 화면이 말할 수 있게, 보낸 사람에게서 온 것만 표시해요
    assert.deepEqual(r.rows.map((x) => x.sender), shop ? [true, true] : [undefined, undefined], `${what}: ${who}`);
  }
});

each('C39 시각 칸이 있는 시트는 저장한 라인 대화(15:12 | 이름 | 글)와 꼴이 같아도 칸에 적힌 말이 말없이 빠지지 않아요', [
  ...['액정파손', '퀵', '번호이동', '새업체', '가상 창고'].flatMap((v) => ['15:12', '2026-12-23 15:12'].map((at) => [T([at, v, `${N} ${S1}`], [at, v, `${W} ${S2}`]), `${S1}[${N}] 비고=${v} | ${S2}[${W}] 비고=${v}`])),
  [T(['15:12', '액정파손', `${N} ${S1}`, '']), `${S1}[${N}] 비고=액정파손`], [T(['15:12', '시험점', `${N} ${S1}`]), `${S1}[${N}] 매장=시험점`],
  [T(['시간', '상태', '모델', '일련번호'], ['15:12', '액정파손', N, S1]), `${S1}[${N}] 비고=액정파손`],
  // 대화라는 표시(파일의 첫 줄 · 거래처나 직함이 든 이름 · 말만 적은 줄)가 있으면 이름만 적은 사람도 보낸 사람이에요
  ...['[LINE] 회원님과의 대화', 'Date\tUser\tMessage', '15:11\t가상통신 김과장\t1대 보냅니다', '15:11\t김직원\t1대 받았어요', '15:11\t이가상\t안녕하세요'].map((top) => [`${top}\n15:12\t김가상\t${N} ${S1}`, `${S1}[${N}]`]),
  // 라인으로 보낸 시트. 그 줄만 복사해도요
  ...['15:11\t가상통신 김과장\t2대 보냅니다\n', ''].map((top) => [`${top}15:12\t가상통신 김과장\t"모델\t일련번호\n${N}\t${S1}\n${W}\t${S2}"`, `${S1}[${N}] 거래처=가상통신 | ${S2}[${W}] 거래처=가상통신`]),
], CHAT);

// 거래처 이름만으로는 '시각 | 거래처 | 폰' 시트와 못 가려요. 대화로 보면 이름 칸의 다른 말이 말없이 빠져서, 깨진 폰이 멀쩡한 폰이 돼요
each('C39 세 칸짜리 시트의 둘째 칸에 거래처나 직함 말고 다른 말도 있으면 대화가 아니라서 비고에 남아요', [
  ...['액정파손', '뒷판깨짐', '급함', '오후배송', '배터리교체', '용산창고', '선결제', '최상급'].flatMap((v) => [
    [T(['15:12', `가상통신 ${v}`, `${N} ${S1}`]), `${S1}[${N}] 거래처=가상통신 비고=${v}`],
    [T(['15:12', '가상통신', `${N} ${S1}`], ['15:13', v, `${W} ${S2}`]), `${S1}[${N}] 거래처=가상통신 | ${S2}[${W}] 비고=${v}`],
    [T(['15:12', v, `${N} ${S1}`], ['15:13', '시험도매 김과장', `${W} ${S2}`]), `${S1}[${N}] 비고=${v} | ${S2}[${W}] 거래처=시험도매 비고=김과장`],
  ]),
  [T(['15:12', '가상통신 김과장', `${N} ${S1}`], ['15:13', '가상통신 김과장 액정파손', `${W} ${S2}`]), `${S1}[${N}] 거래처=가상통신 비고=김과장 | ${S2}[${W}] 거래처=가상통신 비고=김과장 액정파손`],
  [T(['15:12', '가상통신 김과장', `${N} ${S1}`], ['15:13', '가상통신 시험점', `${W} ${S2}`]), `${S1}[${N}] 거래처=가상통신 비고=김과장 | ${S2}[${W}] 거래처=가상통신 매장=시험점`],
  // 틀림없는 대화여도 깨졌다는 말은 사람 이름이 아니라서 남아요
  ...['가상통신 액정파손', '액정파손', '뒷판깨짐'].map((v) => [T(['15:11', '가상통신', '보냈어요'], ['15:12', v, `${N} ${S1}`]), `${S1}[${N}]${v.startsWith('가상') ? ' 거래처=가상통신' : ''} 비고=${v.split(' ').pop()}`]),
  [`[오후 3:12] 가상통신 액정파손 : ${N} ${S1}`, `${S1}[${N}] 거래처=가상통신 비고=액정파손`],
  // 거래처 · 직함 · 사람 이름뿐이면 지금처럼 대화예요
  ...['가상통신', '가상통신 김과장', '가상통신 이가상', '가상통신 고장가', '가상통신 영업1팀', '김가상/가상통신', '가상통신 김가상님'].map((v) => [T(['15:12', v, N], ['15:13', v, S1], ['15:14', '김직원', '네 2개']), `${S1}[${N}] 거래처=가상통신`]),
], CHAT);

each('C39 이름이 덜 들었거나 둘이 들었거나, 두 글자뿐이거나, 우리 매장 이름이면 거래처로 안 봐요', [
  ...['신가상통신 김과장', '가상통신사 김과장', '가상통신2 김과장', '가상 김과장', '통신 김과장', '가상통신/시험도매', '가온 김과장', '가상1호점', '김통신'].map((who) => [chat(who, '오후 3:12', `${N} ${S1}`), `${S1}[${N}]`]),
  // 이름과 직함을 붙여 쓴 것, 꾸민 것, 통신사 말이 든 것은 괜찮아요
  ...['가상통신김과장', '가상통신과장', '가상통신 영업1팀', '★가상통신★', '가상통신-김가상', '김가상/가상통신', '가상통신님', '가상통신 김대리님'].map((who) => [chat(who, '오후 3:12', `${N} ${S1}`), `${S1}[${N}] 거래처=가상통신`]),
  [chat('KT 가상물류 김과장', '오후 3:12', `${N} ${S1}`), `${S1}[${N}] 거래처=KT 가상물류`], ...['(주)한결유통', '한결유통 김과장'].map((who) => [chat(who, '오후 3:12', `${N} ${S1}`), `${S1}[${N}] 거래처=(주)한결유통`]),
], CHAT);

each('C39 글에 따로 적힌 거래처가 보낸 사람보다 먼저예요. 보낸 사람이 둘이면 줄마다 자기 것이에요', [
  [`${chat('가상통신', '오후 3:12', '거래처: 시험도매')}\n${chat('가상통신', '오후 3:12', `${N} ${S1}`)}`, `${S1}[${N}] 거래처=시험도매`],
  [`${chat('가상통신', '오후 3:12', `시험도매 ${N} ${S1}`)}\n${chat('가상통신', '오후 3:13', `${W} ${S2}`)}`, `${S1}[${N}] 거래처=시험도매 | ${S2}[${W}]`],
  [`거래처: 시험도매\n${chat('가상통신', '오후 3:12', `${N} ${S1}`)}`, `${S1}[${N}] 거래처=시험도매`],
  // 우리 직원의 말이면 보낸 사람 것으로 두고 물어요
  [`${chat('김가상 직원', '오후 3:10', '시험도매 물건이에요')}\n${chat('가상통신', '오후 3:12', `${N} ${S1}`)}`, `${S1}[${N}] 거래처=가상통신 ?ask`],
  [`${chat('가상통신', '오후 3:12', T(['모델', '일련번호', '거래처'], [N, S1, '새업체'], [W, S2, '새업체']))}`, `${S1}[${N}] 거래처=새업체 | ${S2}[${W}] 거래처=새업체`],
  [chat('가상통신', '오후 3:12', ['모델명', '일련번호', '거래처', N, S1, '새업체', W, S2, '새업체'].join('\n')), `${S1}[${N}] 거래처=새업체 | ${S2}[${W}] 거래처=새업체`],
  ...['새업체 010-1234-5678 본사', '새업체 로젠 123-4567-8901 본사'].map((v) => [chat('가상통신', '오후 3:12', T(['모델', '일련번호', '거래처'], [N, S1, v])), `${S1}[${N}] 거래처=새업체 본사`]),
  // 두 거래처가 보냈으면 저마다예요. 한쪽이 적은 거래처는 그 사람 폰의 것이에요
  [`${chat('가상통신 김과장', '오후 3:12', N)}\n${S1}\n${S2}\n${chat('시험도매', '오후 3:20', W)}\n${S3}\n${chat('가상통신 김과장', '오후 3:21', `${P1} ${A1}`)}`, `${S1}[${N}] 거래처=가상통신 | ${S2}[${N}] 거래처=가상통신 | ${S3}[${W}] 거래처=시험도매 | ${A1}[${P1}] 거래처=가상통신`],
  [`${chat('가상통신', '오후 3:12', '새업체 물건이에요\n거래처: 새업체')}\n${chat('가상통신', '오후 3:12', `${N} ${S1}`)}\n${chat('시험도매', '오후 3:20', `${W} ${S2}`)}`, `${S1}[${N}] 거래처=새업체 | ${S2}[${W}] 거래처=시험도매`],
  // 거래처가 아닌 사람이 보낸 폰은 곁의 거래처 것이 아니에요
  [`${chat('가상통신', '오후 3:12', `${N} ${S1}`)}\n${chat('김가상', '오후 3:20', `${W} ${S2}`)}`, `${S1}[${N}] 거래처=가상통신 | ${S2}[${W}]`],
  // 그 사람이 다른 거래처를 물었거나 둘을 적었으면 비워 둬요
  [`${chat('가상통신', '오후 3:11', '시험도매 건은 언제 가나요?')}\n${chat('가상통신', '오후 3:12', `${N} ${S1}`)}`, `${S1}[${N}]`],
  // 대화가 아닌 글의 앞이름은 보낸 사람이 아니에요
  [`2026. 12. 23. 오후 3:12, 거래처: 시험도매\n${N} ${S1}`, `${S1}[${N}] 거래처=시험도매`], [`${N} ${S1}, 2026. 12. 23. 오후 3:12`, `${S1}[${N}]`], [`[오후 3:12] 통신사: KT\n${N} ${S1}`, `${S1}[${N}] KT`],
], CHAT);

test('C39 다른 거래처를 지나가며 말해도 폰은 보낸 사람의 거래처예요. 이 폰들의 것이라는 말이면 묻고, 이름표를 붙여 적은 것만 이겨요', () => {
  const PASS = ['도착했어요', '정산했습니다', ' 사장님 오셨어요', ' 박대리 확인요', '는 115만이던데요', ' 입금했습니다', ' 전화왔어요', '에서 연락 왔습니다', ' 박스 도착', ' 견적 받았습니다', '가 더 싸네요', ' 거래명세서 받았어요', ' 퀵 보냈습니다', ' 단가표 보내드렸습니다', '는 오늘 휴무래요', ' 시세는 비슷해요', ' 계좌로 보냈습니다', '랑 이야기했어요', '보다 비싸요', ' 어디예요?', ' 내일 온대요'];
  const MINE = ['', ' 물건이에요', ' 꺼예요', '꺼', ' 물건입니다', '로 입고해 주세요', '에서 온 폰이에요', ' 3대', ' 입고', ' 물량'];
  const phones = (f) => f('가상통신 김과장', `${N} ${S1}`), at = (t) => P.readStock(t, CHAT).rows.map((u) => [u.supplier, u.sender, u.doubt.join()]);
  const line = (w) => (/^(?:도착|정산)/.test(w) ? `시험도매 ${w}` : `시험도매${w}`);
  const shapes = ['PC [이름] [오후 3:12] 글', '날짜, 이름 : 글', '이름 오후 3:12 ↵ 글'].map((k) => HEADS[k]);
  for (const f of shapes) for (const w of [...PASS, ...MINE]) {
    const own = MINE.includes(w), said = line(w);
    // 거래처를 모르는 사람(우리 직원 · 회원님)의 말: 폰보다 먼저 했든 나중에 했든 같아요
    for (const who of ['김직원', '회원님']) for (const t of [`${f(who, said)}\n${phones(f)}`, `${phones(f)}\n${f(who, said)}`, `${f(who, `@${said}`)}\n${phones(f)}`]) assert.deepEqual(at(t), [['가상통신', true, own ? 'ask' : '']], JSON.stringify(t));
    // 보낸 사람 자신이나 대화 밖의 글: '시험도매 물건이에요'는 그 말대로고, 지나가는 말이면 묻고, 묻는 말이면 비워 둬요
    for (const t of [`${f('가상통신 김과장', said)}\n${phones(f)}`, `${said}\n${phones(f)}`]) assert.deepEqual(at(t), [own ? ['시험도매', undefined, ''] : /\?$/.test(w) ? ['', undefined, ''] : ['가상통신', true, /^(?:랑|보다)/.test(w) ? '' : 'ask']], JSON.stringify(t));
  }
  // 이름표를 붙여 적었거나 폰의 줄에 적은 것은 누가 적었든 그것이에요
  for (const f of shapes) for (const said of ['거래처: 시험도매', '매입처 : 시험도매', '거래처는 시험도매입니다', '거래처 → 시험도매']) for (const who of ['김직원', '가상통신 김과장']) assert.deepEqual(at(`${f(who, said)}\n${phones(f)}`), [['시험도매', undefined, '']], `${who}: ${said}`);
  assert.deepEqual(at(chat('가상통신 김과장', '오후 3:12', `${N} ${S1} 시험도매`)), [['시험도매', undefined, '']]);
  // 일대일 대화: 우리가 다른 거래처의 값을 말하며 흥정해요
  const talk = `가상통신 김과장 님과 카카오톡 대화\n저장한 날짜 : 2026-12-23 15:15:33\n\n${chat('김직원', '오후 3:10', '시험도매는 115만이던데요')}\n${chat('가상통신 김과장', '오후 3:11', '네 맞춰 드릴게요')}\n${chat('가상통신 김과장', '오후 3:12', `${N} ${S1}`)}`;
  assert.deepEqual(at(talk), [['가상통신', true, '']]);
});

test("C39 다른 거래처 물건이라는 말을 붙여 쓰거나(시험도매꺼예요) '(주)'를 빼고 적어도 알아봐요. 못 알아보면 묻지도 않고 보낸 사람의 거래처로 들어가요", () => {
  const at = (t, opt = CHAT) => P.readStock(t, opt).rows.map((u) => [u.supplier, u.sender, u.stranger, u.doubt.join()]), kim = (l) => chat('가상통신 김과장', '오후 3:12', l), phone = kim(`${N} ${S1}`);
  const own = (shop) => [[shop, undefined, undefined, '']], ask = [['가상통신', true, undefined, 'ask']];
  const GLUED = ['꺼예요', '꺼에요', '거예요', '꺼입니다', '껍니다', '물건이에요', '물건입니다', '폰이에요', '건입니다', '예요', '에요', '이에요', '임', '이요', '고요', '물건'];
  for (const l of [...GLUED.map((x) => `시험도매${x}`), '이건 시험도매꺼에요', '전부 시험도매물건이에요']) {
    for (const t of [`${kim(l)}\n${phone}`, `${phone}\n${kim(l)}`, `${l}\n${phone}`]) assert.deepEqual(at(t), own('시험도매'), t);
    assert.deepEqual(at(`${chat('김직원', '오후 3:11', l)}\n${phone}`), ask, l); // 다른 사람의 말이면 물어요
  }
  assert.equal(say(P.readStock(kim(`시험도매물건 ${N} ${S1}`), CHAT)), say(P.readStock(kim(`시험도매 물건 ${N} ${S1}`), CHAT)));
  for (const l of ['한결유통 물건이에요', '한결유통꺼예요', '한결유통입니다', '한결유통에서 받은 거예요', '거래처는 한결유통입니다']) {
    for (const t of [`${kim(l)}\n${phone}`, `${phone}\n${kim(l)}`]) assert.deepEqual(at(t), own('(주)한결유통'), t);
    if (!l.startsWith('거래처')) assert.deepEqual(at(`${chat('김직원', '오후 3:11', l)}\n${phone}`), ask, l);
  }
  assert.deepEqual([at(kim(`한결유통 ${N} ${S1}`)), at(`한결유통 ${N} ${S1}`)], [own('(주)한결유통'), own('(주)한결유통')]);
  // 뒤에 붙은 말을 모르겠으면 비워 두고 물어요
  for (const l of ['시험도매한테 받은거예요', '시험도매껀데요', '시험도매에서받은거예요', '한결유통한테 받은거예요']) assert.deepEqual(at(`${kim(l)}\n${phone}`), [['', undefined, true, '']], l);
  // 두세 글자 이름에 '예요'만 붙은 글은 그 거래처인지 다른 말인지 몰라서(하나예요) 비워 두고 물어요. '(주)'를 떼면 두 글자뿐인 이름도요
  for (const l of ['가온이에요', '가온예요.', '이건 가온이에요', '전부 가온임', '네 가온이요~']) {
    for (const t of [`${kim(l)}\n${phone}`, `${phone}\n${kim(l)}`]) assert.deepEqual(at(t), [['', undefined, true, '']], t);
    assert.deepEqual(at(`${chat('김직원', '오후 3:11', l)}\n${phone}`), ask, l);
  }
  for (const l of ['가온이에요', '가온 물건이에요', '가온꺼예요', '가온입니다']) assert.deepEqual(at(`${phone}\n${kim(l)}`, { suppliers: ['가상통신', '(주)가온'], places: [] }), [['', undefined, true, '']], l);
  // 그 사람의 거래처를 '(주)'만 빼고 말한 것은 같은 곳이라 그대로예요
  for (const [shop, l] of [['(주)가온', '가온이에요'], ['(주)한빛샘', '한빛샘이에요'], ['한빛샘', '한빛샘이에요'], ['(주)가온', '가온 물건이에요']]) {
    const said = [chat(`${shop} 김과장`, '오후 3:12', `${N} ${S1}`), chat(`${shop} 김과장`, '오후 3:12', l)].join('\n'), told = [chat(`${shop} 김과장`, '오후 3:12', `${N} ${S1}`), chat('김직원', '오후 3:13', l)].join('\n');
    for (const t of [said, told]) assert.deepEqual(at(t, { suppliers: [shop, '시험도매'], places: [] }).map(([to, , lost, why]) => [to, lost, why]), [[shop, undefined, '']], t);
  }
  // 지나가는 말이나 이름이 비슷한 다른 말은 아니에요
  for (const l of ['시험도매상가 앞이에요', '시험도매사랑 통화했어요', '블랙 가온예요', '가온 사장님이에요', '새가온이에요', '가온이에요 어디']) assert.deepEqual(at(`${kim(l)}\n${phone}`), [['가상통신', true, undefined, '']], l);
  // 떼고 나서 다른 곳과 같거나, 모델 · 통신사 말이거나, 두 글자뿐이면 안 봐요
  const plain = (suppliers, t) => P.readStock(t, { suppliers, places: ['시험점'] }).rows.map((u) => [u.supplier, u.name]);
  for (const two of [['(주)한결유통', '한결유통(유)'], ['한결유통(강남)', '한결유통(서초)']]) assert.deepEqual(plain(two, `한결유통 ${N} ${S1}`)[0][0], '', two.join());
  assert.deepEqual(plain(['(주)한결유통', '한결유통'], `한결유통 ${N} ${S1}`)[0][0], '한결유통');
  for (const s of ['(주)갤럭시', '갤럭시(강남)', '(주)텔레콤', '(주)가온', '(주)시험점']) assert.deepEqual(plain([s], `${s.replace(/\(.*?\)/, '')} ${N} ${S1}`)[0][0], '', s);
});

test('C39 (주) · 주식회사 · 이름 끝의 괄호가 등록한 이름이나 카톡 이름의 한쪽에만 있어도 같은 거래처예요. 떼고 나서 같은 곳이 둘이면 비워 둬요', () => {
  const at = (suppliers, who, first = '') => P.readStock(`${first}${chat(who, '오후 3:12', `${N} ${S1}`)}`, { suppliers, places: ['시험점'] }).rows.map((u) => [u.supplier, u.sender, u.stranger]);
  const WHO = ['가상통신 김과장', '가상통신김과장', '(주)가상통신 김과장', '㈜가상통신', '주식회사 가상통신', '주식회사가상통신 김과장', '가상통신(주) 김과장', '김가상(가상통신)'];
  for (const shop of ['가상통신', '(주)가상통신', '㈜가상통신', '( 주 ) 가상통신', '주식회사 가상통신', '주식회사가상통신', '가상통신(주)', '가상통신 주식회사', '유한회사 가상통신', '(유)가상통신', '가상통신(강남)', '가상통신 (본사)', '(주)가상통신(강남)']) for (const who of WHO) assert.deepEqual(at([shop, '시험도매'], who), [[shop, true, undefined]], `${shop} · ${who}`);
  for (const two of [['(주)가상통신', '가상통신(유)'], ['가상통신(강남)', '가상통신(서초)'], ['가상통신', '주식회사 가상통신']]) assert.deepEqual(at([...two, '시험도매'], '가상통신 김과장'), [['', undefined, true]], two.join());
  // 괄호까지 통째로 적은 이름은 그곳이에요
  assert.deepEqual(at(['가상통신(강남)', '가상통신(서초)'], '가상통신(강남) 김과장'), [['가상통신(강남)', true, undefined]]);
  // 떼고 나면 두 글자뿐이거나 우리 매장 이름이면 안 봐요
  for (const [shop, who] of [['(주)가온', '가온 김과장'], ['(주)시험점', '시험점 김과장'], ['(주)가상통신', '신가상통신 김과장'], ['(주)가상통신', '가상 김과장']]) assert.deepEqual(at([shop], who), [['', undefined, true]], `${shop} · ${who}`);
  // 글에서 떼고 적은 이름도 그 사람 거래처와 같은 곳이에요
  for (const said of ['거래처: 가상통신', '거래처는 가상통신입니다', '가상통신 물건이에요']) assert.equal(at(['(주)가상통신', '시험도매'], '가상통신 김과장', `${chat('가상통신 김과장', '오후 3:11', said)}\n`)[0][0], '(주)가상통신', said);
});

test('C39 카톡 대화인데 보낸 사람으로 거래처를 못 정한 폰에는 stranger가 붙어요. 화면이 지난번 거래처로 말없이 넣지 않게요', () => {
  const at = (t) => P.readStock(t, CHAT).rows.map((u) => [u.supplier, u.stranger]), phone = `${N} ${S1}`;
  for (const f of Object.values(HEADS)) for (const who of ['김직원', '신가상통신 김과장']) assert.deepEqual(at(f(who, phone)), [['', true]], who);
  // 그 사람이 다른 거래처를 묻거나, 모르는 이름을 거래처라고 적어서 비워 둔 것도요
  for (const more of ['시험도매 건은 언제 가나요?', '거래처는 새업체입니다']) assert.deepEqual(at(`${chat('가상통신', '오후 3:11', more)}\n${chat('가상통신', '오후 3:12', phone)}`), [['', true]], more);
  // 거래처를 아는 폰과, 대화가 아닌 글에는 없어요
  for (const t of [chat('가상통신 김과장', '오후 3:12', phone), chat('김직원', '오후 3:12', `${phone} 시험도매`), `거래처: 시험도매\n${chat('김직원', '오후 3:12', phone)}`, phone, `[오후 3:12] ${phone}`]) assert.deepEqual(P.readStock(t, CHAT).rows.map((u) => 'stranger' in u), [false], t);
});

each('C39 보낸 사람이 등록 안 된 이름을 거래처라고 적었으면 비워 둬요. 거래처라는 말만 나온 글은 괜찮아요', [
  ...['거래처는 새업체입니다', '거래처는 새업체', '거래처 새업체', '거래처 새업체 김과장', '거래처명: 새업체', '거래처=새업체', '거래처 → 새업체', '거래처:\n새업체', '매입처는 (주)새업체예요', '공급처: 새업체(본사)', '구입처 : 새업체 / 오늘 출고', '도매처 새업체', '업체명: 새업체']
    .map((l) => [chat('가상통신 김과장', '오후 3:12', `${l}\n${N} ${S1}`), `${S1}[${N}]`]),
  [`거래처는 새업체입니다\n${chat('가상통신 김과장', '오후 3:12', `${N} ${S1}`)}`, `${S1}[${N}]`], [`가상통신 님과 카카오톡 대화\n\n${chat('김가상', '오후 3:12', `거래처는 새업체입니다\n${N} ${S1}`)}`, `${S1}[${N}]`],
  // 다른 사람이 한 말은 그 사람 폰의 것이에요
  [`${chat('김가상', '오후 3:10', '거래처는 새업체입니다')}\n${chat('가상통신 김과장', '오후 3:12', `${N} ${S1}`)}`, `${S1}[${N}] 거래처=가상통신`],
  // 거래처가 보기에는 우리 매장이 거래처예요(거래처는 시험점입니다)
  ...['거래처는 시험점입니다', '거래처 담당자 김가상', '거래처 공지사항', '거래처 단가표', '거래처 정산 건', '거래처 여러분 안녕하세요', '거래처 확인 부탁드립니다', '거래처는 내일 연락드릴게요', '거래처 입금 완료', '거래처 계좌로 보내 주세요', '거래처는 가상통신입니다', '거래처 가상통신 김과장', '업체 사정으로 늦었어요', '거래처: -', '거래처: 미정', '거래처 :']
    .map((l) => [chat('가상통신 김과장', '오후 3:12', `${l}\n${N} ${S1}`), `${S1}[${N}] 거래처=가상통신`]),
  [chat('가상통신', '오후 3:12', T(['거래처', '모델', '일련번호'], ['', N, S1], ['', W, S2])), `${S1}[${N}] 거래처=가상통신 | ${S2}[${W}] 거래처=가상통신`],
], CHAT);

each('C39 대화의 머리와 닮았지만 머리가 아닌 줄은 글로 읽어요(매장 · 폰 · 이름표가 말없이 빠지지 않아요)', [
  // 매장 이름과 시각만 적은 줄은 매장을 적은 것이에요
  ...['가상1호점, 2026. 12. 23. 오후 3:12', '가상1호점 2026-12-23 15:12', '가상1호점 [오후 3:12]'].map((l) => [`${l}\n${N} ${S1}`, `${S1}[${N}] 매장=가상1호점`]),
  // 이름 자리에 폰이나 번호가 있는 것
  [`2026. 12. 23. 오후 3:12, ${N} : ${S1}`, `${S1}[${N}]`], [`2026. 12. 23. 오후 3:12, ${S1} : ${N}`, `${S1}[${N}]`], [`${S1}, ${N}, [2026-12-23 15:12]`, `${S1}[${N}]`], [`26/12/23 15:12, ${A1}, ${P1}`, `${A1}[${P1}]`],
  [`오후 3:12, SKT : ${N} ${S1}`, `${S1}[${N}] SKT`], [`[오후 3:12] ${N}: ${S1}`, `${S1}[${N}]`],
  // 이름에 콜론이 든 머리는 이름표일 수도 있어서 누가 보냈는지 정하지 않아요
  ...['가상통신: 김과장', '김과장: 가상통신'].map((who) => [`${who} 오후 3:12\n${N} ${S1}`, `${S1}[${N}]`]),
  // 끝에 덧붙인 거래처와 시각은 위의 폰의 것이에요
  [`${N} ${S1}\n가상통신, 2026. 12. 23. 오후 3:12`, `${S1}[${N}] 거래처=가상통신`], [`${N} ${S1}\n가상통신 [15:12]\n`, `${S1}[${N}] 거래처=가상통신`],
  // PC 대화 속의 시각은 머리가 아니에요. 카톡 알림과 대화 제목의 이름은 누가 보낸 것인지와 달라요
  [`${chat('가상통신', '오후 3:12', N)}\n도착 예정 오후 5:30\n${S1}`, `${S1}[${N}] 거래처=가상통신`],
  [`시험도매 박대리님이 들어왔습니다.\n${chat('가상통신', '오후 3:12', `${N} ${S1}`)}\n시험도매 박대리님이 김가상님을 초대했습니다.\n${chat('김가상', '오후 3:13', `${W} ${S2}`)}`, `${S1}[${N}] 거래처=가상통신 | ${S2}[${W}]`],
  [`시험도매 님과 카카오톡 대화\n저장한 날짜 : 2026-12-23 15:12:33\n\n${chat('가상통신', '오후 3:12', `${N} ${S1}`)}`, `${S1}[${N}] 거래처=가상통신`],
  // 폰에서 저장한 대화의 알림에는 날짜가 붙어요
  ...[['2026. 12. 23. 오후 3:11, ', '님이 들어왔습니다.'], ['2026년 12월 23일 오후 3:11, ', '님이 김가상님을 초대했습니다.'], ['2026. 12. 23. 오후 3:11, ', '님이 나갔습니다.'], ['December 23, 2026 at 3:11 PM, ', ' joined this chatroom.'], ['Dec 23, 2026 at 15:11, ', ' invited 김가상.']]
    .flatMap(([at, did]) => [`${at}시험도매 박대리${did}\n${at}김직원 : ${N} ${S1}`, `${at}김직원 : ${N} ${S1}\n${at}시험도매 박대리${did}`]).map((t) => [t, `${S1}[${N}]`]),
], { suppliers: ['가상통신', '시험도매'], places: ['가상1호점'] });

test('C39 대화 제목에만 있는 거래처도 글에 적은 것이 아니라 보낸 사람 것이에요(사람이 고른 거래처를 바꾸지 않게)', () => {
  const title = '가상통신 김과장 님과 카카오톡 대화\n저장한 날짜 : 2026-12-23 15:15:33\n', at = (t) => P.readStock(t, CHAT).rows.map((u) => [u.number, u.supplier, u.sender]);
  for (const who of ['가상통신 김과장', '김가상']) for (const f of [HEADS['PC [이름] [오후 3:12] 글'], HEADS['년월일, 이름 : 글']]) assert.deepEqual(at(`${title}\n${f(who, `${N} ${S1}`)}`), [[S1, '가상통신', true]], who);
  // 글에도 적었으면 글에 적은 거래처예요
  for (const more of ['거래처: 가상통신', '가상통신 물건이에요']) assert.deepEqual(at(`${title}\n${chat('김가상', '오후 3:12', more)}\n${chat('가상통신 김과장', '오후 3:12', `${N} ${S1}`)}`), [[S1, '가상통신', undefined]], more);
  assert.deepEqual(at(chat('가상통신 김과장', '오후 3:12', `가상통신 출고\n${N} ${S1}`)), [[S1, '가상통신', undefined]]);
  // 아는 이름을 하나도 안 주는 화면도 있어요(번호만 찾는 칸 · 거래처를 등록하기 전)
  for (const opt of [undefined, {}, { suppliers: [], places: [] }, { suppliers: null }, { places: ['시험점'] }, { suppliers: ['가온'] }]) assert.equal(say(P.readStock(`${title}\n${chat('가상통신', '오후 3:12', `${N} ${S1}`)}`, opt)), `${S1}[${N}]`, JSON.stringify(opt));
});

test('C39 영어 폰 카톡 · 맥 카톡 · 라인의 저장본을 통째로 붙여도 폰과 보낸 사람의 거래처만 남아요', () => {
  const [kim, lee] = ['가상통신 김과장', '김직원'], at = (t) => { const r = P.readStock(t, CHAT); return [r.rows.map((u) => [u.number, u.name, u.note, u.supplier, u.sender, u.stranger]), r.bad]; };
  const both = [[[S1, N, '', '가상통신', true, undefined], [S2, W, '', '', undefined, true]], []], en = HEADS['영어 날짜, 이름 : 글'], mac = HEADS['맥 날짜,"이름","글"'], cells = HEADS['맥 저장본을 엑셀로'], line = HEADS['라인 시각⇥이름⇥글'];
  const said = (f) => [f(kim, '안녕하세요'), f(kim, `${N} ${S1}`), f(lee, `${W}\n${S2}`), f(lee, '확인했습니다')].join('\n');
  for (const t of [
    `KakaoTalk Chats with 회원님\nDate Saved : December 23, 2026 at 3:20 PM\n\nWednesday, December 23, 2026\n${said(en)}`, `Date,User,Message\n${said(mac)}`, `Date\tUser\tMessage\n${said(cells)}`,
    `[LINE] 회원님과의 대화\n저장한 날짜 : 2026.12.23 15:20\n\n2026.12.23 수요일\n${said(line)}`, `[LINE] Chat history with 회원님\nSaved on: 2026/12/23 15:20\n\n2026/12/23(수)\n${said(line)}`,
  ]) assert.deepEqual(at(t), both, JSON.stringify(t));
  // 대화 제목에만 있는 거래처도 보낸 사람 것이에요
  for (const t of [`KakaoTalk Chats with 가상통신 김과장\n\n${en('김가상', `${N} ${S1}`)}`, `[LINE] 가상통신 김과장님과의 대화\n\n${line('김가상', `${N} ${S1}`)}`]) assert.deepEqual(at(t), [[[S1, N, '', '가상통신', true, undefined]], []], JSON.stringify(t));
  // 말 속의 따옴표
  assert.deepEqual(at(line(kim, `"${N}"\n${S1}`)), [[[S1, N, '', '가상통신', true, undefined]], []]);
  // 시각 칸이 있는 시트는 대화가 아니에요: 거래처 · 매장은 칸에 적힌 것이고, 보낸 사람이 없어요
  for (const [t, supplier, place = ''] of [
    [T(['시간', '거래처', '번호'], ['15:12', '가상통신', S1]), '가상통신'], [T(['시간', '모델', '번호'], ['15:12', N, S1]), ''], [T(['시간', '담당자', '일련번호'], ['15:12', '김직원', S1]), ''], [T(['15:12', N, S1]), ''], [T(['2026-12-23 15:12', '시험점', `${N} ${S1}`]), '', '시험점'], [T(['15:12', '가상통신', N, S1]), '가상통신'],
  ]) { const r = P.readStock(t, CHAT); assert.deepEqual([r.rows.map((u) => [u.number, u.supplier, u.place, u.sender, u.stranger]), r.bad], [[[S1, supplier, place, undefined, undefined]], []], JSON.stringify(t)); }
});

test('C39 시각 뒤가 이름표로 끝나면 보낸 사람이 아니라 그 이름표의 값이에요', () => {
  for (const [head, who] of [['2026-12-23 15:12, 김가상 송장번호 :', ''], ['[오후 3:12] 가상통신 송장번호 :', '가상통신'], ['오후 3:12, 시험도매 운송장번호 :', '시험도매']]) {
    const r = P.readStock(`${head} 1234-5678-9012\n${N} ${S1}`, CHAT);
    assert.deepEqual([r.tracking, r.rows.map((u) => [u.number, u.supplier, u.sender])], ['123456789012', [[S1, who, undefined]]], head);
  }
});

test('C39 거래처가 삼백 곳이어도 카톡 대화 5,000줄을 금방 읽어요', () => {
  const opt = { suppliers: [...Array.from({ length: 300 }, (_, i) => `가상상사${i}호`), ...CHAT.suppliers], places: CHAT.places }, people = ['가상통신 김과장', '시험도매', '김가상 직원'];
  for (const what of ['PC [이름] [오후 3:12] 글', '날짜, 이름 : 글', '이름, 날짜 : 글', '이름 오후 3:12 ↵ 글', '영어 날짜, 이름 : 글', '맥 날짜,"이름","글"', '라인 시각⇥이름⇥글']) grows(what, (n) => P.readStock(Array.from({ length: n }, (_, i) => HEADS[what](people[i % 3], i % 5 ? '네 알겠습니다' : `${N} ${1000001 + i}`)).join('\n'), opt), 1250, { most: 3000 }); // 깃허브의 윈도우는 1.3초 걸려요
});

each('C39 더 긴 이름이 먼저예요: 지점까지 등록된 거래처와, 거래처 이름으로 시작하는 우리 매장', [
  [chat('가상통신 강남점', '오후 3:12', `${N} ${S1}`), `${S1}[${N}] 거래처=가상통신 강남점`], [chat('가상통신 김과장', '오후 3:12', `${N} ${S1}`), `${S1}[${N}] 거래처=가상통신`], [chat('가상통신 1호점', '오후 3:12', `${N} ${S1}`), `${S1}[${N}]`],
], { suppliers: ['가상통신', '가상통신 강남점'], places: ['가상통신1호점'] });

test('C39 긴 대화: 날짜 줄 · 사진 · 삭제된 메시지 · 들어오고 나간 말이 섞여도 폰과 거래처만 남아요', () => {
  const day = (d) => `--------------- 2026년 12월 ${d}일 수요일 ---------------`, noise = ['사진', '사진 3장', '동영상', '이모티콘', '삭제된 메시지입니다.', '메시지가 삭제되었습니다.', '네 알겠습니다', '감사합니다 ^^', '보이스톡 해요', '파일: 목록.xlsx'];
  const talk = [day(22)], want = [];
  for (let i = 0; i < 40; i += 1) {
    const who = i % 4 === 3 ? '김가상 직원' : i % 2 ? '시험도매 박대리' : '가상통신 김과장', number = String(1234567 + i * 13);
    if (i === 20) talk.push(day(23), '가상통신님이 김가상님을 초대했습니다.', '시험도매 박대리님이 들어왔습니다.');
    talk.push(chat(who, `오후 ${1 + (i % 11)}:${10 + i}`, noise[i % noise.length]), chat(who, `오후 ${1 + (i % 11)}:${10 + i}`, `${N} ${number}`), chat('김가상 직원', `오후 ${1 + (i % 11)}:${10 + i}`, noise[(i + 3) % noise.length]));
    want.push(`${number}[${N}]${i % 4 === 3 ? '' : ` 거래처=${i % 2 ? '시험도매' : '가상통신'}`}`);
  }
  assert.equal(say(P.readStock(talk.join('\n'), CHAT)), want.join(' | '));
  // 폰에서 복사한 것도요
  const phone = talk.map((l) => l.replace(/^\[(.+?)\] \[(.+?)\] /, '2026. 12. 23. $2, $1 : '));
  assert.equal(say(P.readStock(phone.join('\n'), CHAT)), want.join(' | '));
});

each('C40 머리줄 없는 시트: 처음 보는 이름을 적은 줄에는 윗줄 모델이 안 붙어요. 색이나 메모만 적은 줄은 윗줄 모델이에요', [
  ...[['스타일폴더 블랙'], ['스타일폴더', '블랙'], ['키즈폰'], ['키즈폰', '핑크'], ['와이드', '실버'], ['와이드 실버']].flatMap((m) => [
    [T([S1, N], [S2, ...m]), `${S1}[${N}] | ${S2}[${m.join(' ')}]`], [T([N, S1], [m.join(' '), S2]), `${S1}[${N}] | ${S2}[${m.join(' ')}]`],
  ]),
  [T([S1, N], [S2, '화이트']), `${S1}[${N}] | ${S2}[${W}] ?above`], [T([S1, N], [S2, '점포A']), `${S1}[${N}] | ${S2}[${N}] 비고=점포A ?above`],
  // 그 아래의 색만 적은 줄과 빈 줄은 바로 윗줄의 것이에요
  [T([S1, N], [S2, '키즈폰'], [S3, '화이트'], [S4, '']), `${S1}[${N}] | ${S2}[키즈폰] | ${S3}[키즈폰 화이트] ?above | ${S4}[키즈폰 화이트] ?above`],
]);

each('C41 이름표에 값이 없다고 적은 것(거래처: 없음 · 매장: -)은 이름이 아니에요', [
  ...['-', '없음', '미정', '?'].flatMap((v) => [
    [`거래처: ${v}\n${N} ${S1}`, `${S1}[${N}]`], [`${N} ${S1}\n매장: ${v}`, `${S1}[${N}]`], [`${N} ${S1} 거래처: ${v} / 매장: ${v} / 통신사: SKT`, `${S1}[${N}] SKT`],
    // 없다고 적은 폰이 윗 폰의 거래처를 물려받지도 않아요
    [`거래처: 시험도매\n모델: ${N}\n번호: ${S1}\n\n거래처: ${v}\n모델: ${W}\n번호: ${S2}`, `${S1}[${N}] 거래처=시험도매 | ${S2}[${W}]`],
  ]),
], CHAT);

each('C41 전화 · 계좌 · 운송장을 지운 자리의 표시(보이지 않는 글자)가 거래처 · 매장 · 비고에 남지 않아요', [
  [`${N} ${S1} 급함010-1234-5678급함`, `${S1}[${N}] 비고=급함 급함`],
  ...['010-1234-5678', '로젠 123-4567-8901', '국민은행 123456-01-234567'].flatMap((v) => [
    [`거래처: 가상통신 ${v}\n${N} ${S1}`, `${S1}[${N}] 거래처=가상통신${/은행/.test(v) ? ' 국민은행' : ''}`], [`매장: 시험점 ${v}\n${N} ${S1}`, `${S1}[${N}] 매장=시험점${/은행/.test(v) ? ' 국민은행' : ''}`],
  ]),
  ...['010-1234-5678', '(010-1234-5678)', '로젠 123-4567-8901'].flatMap((v) => [
    [`거래처: ${v}\n${N} ${S1}`, `${S1}[${N}]`], [`거래처: 가상통신 ${v}\n모델: ${N}\n번호: ${S1}\n\n거래처: 가상통신\n모델: ${W}\n번호: ${S2}`, `${S1}[${N}] 거래처=가상통신 | ${S2}[${W}] 거래처=가상통신`],
    [`거래처: 시험도매\n모델: ${N}\n번호: ${S1}\n\n거래처: ${v}\n모델: ${W}\n번호: ${S2}`, `${S1}[${N}] 거래처=시험도매 | ${S2}[${W}]`],
    [chat('가상통신 김과장', '오후 3:12', `거래처: 가상통신 ${v}\n${N} ${S1}`), `${S1}[${N}] 거래처=가상통신`], [chat('가상통신 김과장', '오후 3:12', `거래처: ${v}\n${N} ${S1}`), `${S1}[${N}] 거래처=가상통신`],
  ]),
], CHAT);

each('C42 한 대 값(1대당 · 대당 · 한 대에 · 개당) 뒤의 숫자는 일곱 자리여도 번호가 아니에요. 번호가 없으면 없다고 말해요', [
  ...['1대당', '대당', '한 대에', '한대에', '1대에', '개당', '1개당', '한대당', '한 대당', '1대 당', '대당:', '대당은', '대당 가격', '1대당 단가:', '(대당)', 'EA당', '1ea당', '1대마다', '대마다'].flatMap((w) => [
    [`${N} ${w} 1155000`, '!1:none'], [`${N} ${S1} ${w} 1155000`, `${S1}[${N}]`], [`${N} ${w} 1155000 ${S1}`, `${S1}[${N}]`],
    [`${N} ${w} 1155000\n${S1}\n${S2}`, `${S1}[${N}] | ${S2}[${N}]`], [`${N}\n${w} 1155000\n${S1}`, `${S1}[${N}]`], [`${S1} ${w} 1155000`, `${S1}[]`],
  ]),
  // 원 · 쉼표 · 만을 붙여 적어도, 끝이 00이 아니어도 같아요
  ...['1155000원', '1,155,000', '1,155,000원', '115만', '115만원', '115만 5천원', '115.5만', '₩1155000', '1155550', '990000', '115'].flatMap((v) => [
    [`${N} 대당 ${v}`, '!1:none'], [`${N} 대당 ${v}\n${S1}`, `${S1}[${N}]`], [`${N} ${S1} 1대당 ${v}`, `${S1}[${N}]`],
  ]),
  [`${N} 3대 대당 1155000\n${S1}\n${S2}\n${S3}`, `${S1}[${N}] | ${S2}[${N}] | ${S3}[${N}]`], [`${N} 대당 1155000 / ${W} 대당 1155000`, '!1:none'],
  [`${N} 대당 1155000\n${W} 대당 1155000`, '!1:none | !2:none'], [`${N} 대당 1155000\n${W} 대당 1155000\n${S1}\n${S2}`, `${S1}[${N}] ?above | ${S2}[${W}] ?above`], [`${N} 대당 1155000\n${S1}\n${W} 대당 1155000`, `${S1}[${N}] ?above | !3:none`], [`${P1} 대당 1550000 ${A1}`, `${A1}[${P1}]`],
  [T([N, '대당 1155000'], [W, '대당 1155000']), '!1:none | !2:none'], [T([N, S1, '대당 1155000'], [W, S2, '대당 1155000']), `${S1}[${N}] | ${S2}[${W}]`],
  // 비고 칸에 적은 한 대 값도 원가라서 비고에 안 남아요
  [T(['모델명', '일련번호', '비고'], [N, S1, '대당 1155000'], [W, S2, '1대당 115만원 급함']), `${S1}[${N}] | ${S2}[${W}] 비고=급함`],
  [T(['모델명', '일련번호', '비고'], [N, S1, '각 대당 115만 5천 급함'], [W, S2, '대당 115만 5000 급함'], [W, S3, '대당 115만 3대 급함']), `${S1}[${N}] 비고=급함 | ${S2}[${W}] 비고=급함 | ${S3}[${W}] 비고=3대 급함`],
  // 값이 아닌 말은 그대로예요
  [`${N} 담당 ${S1}`, `${S1}[${N}] 비고=담당`], [`${N} 1대 ${S1}`, `${S1}[${N}]`], [`${N} ${S1} 대당 사은품`, `${S1}[${N}] 비고=대당 사은품`],
  [`${N} 시험폰당 ${S1}`, `${S1}[${N}] 비고=시험폰당`], [`${N} 시험폰당 1155000`, `1155000[${N}] 비고=시험폰당 ?money`], ['대당 1234QW8RTY', '1234QW8RTY[] 비고=대당'],
]);

each('C42 한 대 값을 적는 말 뒤여도, 금액으로 떨어지지 않는 숫자는 번호일 수 있어서 말없이 안 버려요', [
  // '당'은 값을 적는 말이라 금액인지 묻고, '에'는 번호를 이어 적기도 하는 말이라 그냥 번호예요
  ...Object.entries({ '1대당': '', 대당: ' 비고=대당', 개당: ' 비고=개당', '대당:': ' 비고=대당', 한대당: ' 비고=한대당', 대당은: ' 비고=대당은', '1대마다': '', '1대 당': ' 비고=당' }).flatMap(([w, note]) => [[`${N} ${w} ${S1}`, `${S1}[${N}]${note} ?money`], [`${N} ${w} ${S1} ${S2}`, `${S1}[${N}]${note} ?money | ${S2}[${N}]${note}`], [`${w} ${S1}`, `${S1}[]${note} ?money`]]),
  ...['2대에', '1대에', '1개에', '3개에'].flatMap((w) => [[`${N} ${w} ${S1}`, `${S1}[${N}]`], [`${N} ${w} ${S1} ${S2}`, `${S1}[${N}] | ${S2}[${N}]`], [`${w} ${S1}`, `${S1}[]`]]),
  [`${N} 한 대에 ${S1}`, `${S1}[${N}] 비고=한 대에`], [`3대에 ${S1} ${S2} ${S3} ${N}`, `${S1}[${N}] | ${S2}[${N}] | ${S3}[${N}]`], [`2대에 ${S1} ${A1}`, `${S1}[] | ${A1}[]`],
  // 0으로 시작하는 것은 금액일 수 없고, 자릿수가 다른 번호도 말해요
  [`${N} 2대에 0123400`, `0123400[${N}] ?money`], [`${N} 대당 0123450`, `0123450[${N}] 비고=대당 ?money`], [`${N} 2대에 7654320`, `7654320[${N}]`], [`${N} 2대에 12345678`, '!1:length'], [`${N} 대당 12345678`, '!1:length'], [`${N} 대당 12345670`, '!1:length'], [`${N} 대당 11550000`, '!1:length'], [`${N} 3대에 123456780`, '!1:length'], [`${N} 2대에 12345678\n${S2}`, `${S2}[${N}] ?above | !1:length`],
  // 금액으로 보고 빼면 적힌 대수보다 번호가 하나 모자라게 되는 것은 안 빼고 물어요(3대에 7654300 1234567 7654321)
  ...['7654300', '2310000'].flatMap((n) => [
    [`${N} 3대에 ${n} ${S1} ${S2}`, `${n}[${N}] ?money | ${S1}[${N}] | ${S2}[${N}]`], [`${N} 3대에 ${S1} ${n} ${S2}`, `${S1}[${N}] | ${n}[${N}] ?money | ${S2}[${N}]`], [`3대에 ${n} ${S1} ${S2}`, `${n}[] ?money | ${S1}[] | ${S2}[]`], [`${N} 2대에 ${n} ${S1}`, `${n}[${N}] ?money | ${S1}[${N}]`],
    [`${N} 2대에 ${n}, ${S1}`, `${n}[${N}] ?money | ${S1}[${N}]`], [`3대에 ${n} ${S1} ${S2} ${N}`, `${n}[${N}] ?money | ${S1}[${N}] | ${S2}[${N}]`],
    [`${N} 2대에 ${n} ${S1} ${S2}`, `${S1}[${N}] | ${S2}[${N}]`], [`${N} 3대에 ${n} ${S1}`, `${S1}[${N}]`], [`${N} 1대에 ${n} ${S1}`, `${S1}[${N}]`], [`${N} 1대에 ${n}`, '!1:none'], [`${N} 2대에 ${n}\n${S1}`, `${S1}[${N}]`],
    ...['원', '원에'].map((won) => [`${N} 3대에 ${n}${won} ${S1} ${S2}`, `${S1}[${N}] | ${S2}[${N}]`]), [`${N} 3대당 ${n} ${S1} ${S2}`, `${S1}[${N}] | ${S2}[${N}]`], [`${P1} 3대에 ${n} ${A1} ${A2}`, `${A1}[${P1}] | ${A2}[${P1}]`],
  ]),
  // 여러 대를 묶은 값은 백 원 단위로 떨어질 때 금액이에요. 원 · 쉼표를 붙였으면 끝자리를 안 봐요
  [`${N} 5대에 11550000\n${S1}`, `${S1}[${N}]`], [`${N} 5대에 115500000\n${S1}`, `${S1}[${N}]`],
  ...['2300000', '2310500', '2310555원', '₩2310555', '2,310,555', '230만', '2310'].flatMap((v) => [[`${N} 2대에 ${v}\n${S1}\n${S2}`, `${S1}[${N}] | ${S2}[${N}]`], [`${N} 대당 ${v}\n${S1}`, `${S1}[${N}]`], [`${N} ${S1} 대당 ${v}`, `${S1}[${N}]`]]),
]);

test('C42 한 대 값을 적는 말 뒤여도 용량은 금액이 아니에요', () => {
  for (const w of ['한 대에', '대당', '1대당']) for (const cap of ['128', '256', '512']) {
    const { rows, bad } = P.readStock(`갤럭시 S26 ${w} ${cap} 블랙 ${S1}`);
    assert.deepEqual([rows.map((r) => [r.number, r.name.includes(cap)]), bad], [[[S1, true]], []], `${w} ${cap}`);
  }
});

test('C43 번호 칸: 다른 번호와 한 줄에 있는 만 원 단위의 백만 원대는 금액으로 보고, 뺀 것을 따로 담아 줘요', () => {
  const box = (text) => { const won = []; return [P.numbersIn(text, { won }), won]; };
  for (const [text, want, won] of [
    [`${S1} 1250000`, [S1], ['1250000']], [`1250000 ${S1}`, [S1], ['1250000']], [`${S1}, 1250000`, [S1], ['1250000']], [`${S1} / 1250000`, [S1], ['1250000']], [`${A1} 1550000`, [A1], ['1550000']],
    [`${N} ${S1} 1250000`, [S1], ['1250000']], [`${S1} ${S2} 1250000`, [S1, S2], ['1250000']], [`${S1} 1250000 1300000`, [S1], ['1250000', '1300000']], [`${S1} 1250000\n${S2} 1250000`, [S1, S2], ['1250000']], [`${S1} 1250000\n1250000 ${S2}\n${S3}`, [S1, S2, S3], ['1250000']],
    // 아이폰 줄의 금액처럼 전부터 빼던 것도 담아요
    [`아이폰17 ${A1} 1550000`, [A1], ['1550000']], [`${P1} ${A1} 1550000\n${N} ${S1} 1250000`, [A1, S1], ['1550000', '1250000']], [`아이폰17 ${A1} 1550000\n아이폰17 ${A2} 1550000`, [A1, A2], ['1550000']],
    // 번호 둘 · 만 원 단위가 아닌 것 · 다른 줄 · 그것뿐인 줄은 번호일 수 있어서 그대로예요
    ['7700101 7700102', ['7700101', '7700102'], []], ['7700101 7700200', ['7700101', '7700200'], []], [`${S1} 1254500`, [S1, '1254500'], []], [`${S1}\n1250000`, [S1, '1250000'], []], ['1250000', ['1250000'], []], ['1250000 1300000', ['1250000', '1300000'], []], [`아이폰17 ${A1} 1250000\n1250000`, [A1, '1250000'], []],
  ]) assert.deepEqual(box(text), [want, won], JSON.stringify(text));
  // 한 대 값을 적는 말 뒤의 일곱 자리도 말없이 안 빠져요. 그 줄에 다른 번호가 없으면 번호일 수 있어서 찾아요
  for (const [text, want, won] of [
    [`3대에 7654300 ${S1}`, [S1], ['7654300']], [`1대당 1155000 ${S1}`, [S1], ['1155000']], [`${S1} 대당 1155550`, [S1], ['1155550']], [`${N} ${S1} 한 대에 1155000\n${A1} 개당 1155000`, [S1, A1], ['1155000']], [`대당 1155000 ${S1} 1250000`, [S1], ['1155000', '1250000']],
    [`3대에 7654300 ${S1} ${S2}`, ['7654300', S1, S2], []], ['3대에 7654300', ['7654300'], []], [`${N} 한대에 1155000`, ['1155000'], []], [`대당 1155000\n${S1}`, ['1155000', S1], []], ['R58N12 대당 1155000', ['R58N12'], ['1155000']],
    [`1대당 1155000원 ${S1}`, [S1], []], [`1대당 1,155,000 ${S1}`, [S1], []], [`대당 115만 ${S1}`, [S1], []],
  ]) assert.deepEqual(box(text), [want, won], JSON.stringify(text));
  // 담을 곳을 안 주면 말해 줄 사람이 없어서, 빼지 않고 그대로 있어요
  assert.deepEqual(P.numbersIn(`${S1} 1250000`), [S1, '1250000']);
  assert.deepEqual(P.numbersIn(`1대당 1155000 ${S1}`).sort(), ['1155000', S1]);
  assert.equal(P.oneNumber(`${S1} 1250000`), null);
  assert.equal(say(P.readStock(`${S1} 1250000`)), `${S1}[] | 1250000[] ?money`);
  assert.equal(say(P.readStock('7700101 7700102')), '7700101[] | 7700102[]');
});

each('C45 날짜에 줄표로 이었어도 주민번호와 꼴이 다르면 번호를 읽어요', [
  ...['0234567', '9234567'].flatMap((n) => [[`261223-${n}`, `${n}[]`], [`${N} 261223-${n}`, `${n}[${N}]`], [`${N}\n261223-${n}\n${S2}`, `${n}[${N}] | ${S2}[${N}]`]]), [`261223-${A1}`, `${A1}[]`], [`${P1} 261223-${A1}`, `${A1}[${P1}]`],
  [`${P1}\n261223-${A1}\n261223-${A2}`, `${A1}[${P1}] | ${A2}[${P1}]`], [`${S1}-261223`, `${S1}[]`], [`${A1}-261223`, `${A1}[]`], [`${N}\n${S1}-261223\n${S2}-261223`, `${S1}[${N}] | ${S2}[${N}]`],
  ...['26-12-23', '2026-12-23', '26.12.23', '20261223'].flatMap((d) => [[`${d}-${S1}`, `${S1}[]`], [`${N}\n${d}-${S1}\n${d}-${S2}`, `${S1}[${N}] | ${S2}[${N}]`]]), [`${N} 12-23-${S1}`, `${S1}[${N}] 비고=12-23`],
  // 계좌는 그대로 안 읽어요
  ...['110-12-1234567', '3333-01-1234567', '국민은행 12-23-1234567', '계좌 26-12-23-1234567', '12-45-1234567', '99-12-23-1234567', '12-23-12345678', '26-12-23-1234567-12'].flatMap((v) => [[`${v}\n${N} ${S2}`, `${S2}[${N}]`], ...(/^\d/.test(v) ? [[`${N} ${S2} ${v}`, `${S2}[${N}]`]] : [])]),
]);

test('S16 주민번호를 점 · 밑줄 · 빗금 · 물결로 끊거나 태어난 해를 네 자리로 적어도, 비고에 안 남고 폰도 되지 않아요', () => {
  const [day, back] = ['900101', '1234567'];
  for (const gap of ['.', '_', '/', '~', '\u00B7', '\u3161', ':', '--', ' . ', ' / ', ' ~ ', '-', ' ', '']) {
    for (const born of [day, `19${day}`].slice(0, gap ? 2 : 1)) { // 붙여 쓴 열다섯 자리는 폰의 IMEI와 가를 수 없어요
      const no = born + gap + back;
      for (const [text, want] of [[`S26 256 블랙 ${S2} 김가상 ${no}`, `${S2}[S26 256 블랙]`], [`김가상 ${no}\nS26 256 블랙 ${S2}`, `${S2}[S26 256 블랙]`], [`S26 256 블랙\n${S2}\n김가상 ${no}`, `${S2}[S26 256 블랙]`]]) {
        const r = P.readStock(text), all = JSON.stringify(r);
        assert.equal(say({ rows: r.rows, bad: [] }), want, JSON.stringify(text));
        assert.ok(!all.includes(back) && !all.includes(day) && !all.includes('김가상'), all);
      }
    }
  }
  // 줄표도 빈칸도 아닌 것으로 끊은 것은 뺐다고 말해요. 날짜 뒤에 빗금으로 적은 번호일 수도 있어서요
  assert.deepEqual(P.readStock(`${day}/${back}\n${N} ${S2}`).bad, [{ line: 1, text: '1번째 줄(글은 가렸어요)', why: 'rrn' }]);
  // 폰이 들어온 날 뒤에 적은 번호는 그대로 폰이에요
  for (const gap of ['.', '/', '_', '~', '\u00B7', ' / ', ':']) for (const at of ['261222', '251103', '20261222']) assert.equal(say(P.readStock(`${N} ${at}${gap}${S2}`)), `${S2}[${N}]`, at + gap);
});

test('C44 메일 주소는 번호도 이름도 비고도 아니에요', () => {
  for (const m of ['abcdefghij@example.com', 'kim1234567@example.com', '1234567@example.co.kr', 'ga.sang_01+gp@mail.example.net', 'GPTEST0009@EXAMPLE.COM']) {
    for (const [text, want] of [[m, '없음'], [`메일 ${m}`, '없음'], [`${N} ${S1} ${m}`, `${S1}[${N}]`], [`${m} ${N} ${S1}`, `${S1}[${N}]`], [`${N}\n${m}\n${S1}`, `${S1}[${N}]`], [`김가상 ${m} 010-1234-5678\n${N} ${S1}`, `${S1}[${N}]`], [T([N, S1, m], [W, S2, m]), `${S1}[${N}] | ${S2}[${W}]`]]) assert.equal(say(P.readStock(text)), want, JSON.stringify(text));
    for (const [text, want] of [[m, []], [`${m}\n${S1}`, [S1]], [`${m} ${S1}`, [S1]], [`${S1}, ${m}, ${A1}`, [S1, A1]], [`${m}\n${m}`, []]]) assert.deepEqual(P.numbersIn(text), want, JSON.stringify(text));
    assert.deepEqual([P.oneNumber(m), P.oneNumber(`${m} ${S1}`)], [null, S1]);
  }
});

test('C45 요즘 날짜에 줄표로 이은 일곱 자리는 주민번호일 수 있어서 안 읽고, 글을 가린 채 뺐다고 말해요', () => {
  // 어느 폰인지 알게 모델 말은 남겨요. 그 밖의 말(손님 이름일 수도 있어요)은 안 적어요
  const told = (line, model) => ({ line, text: `${model ? `${model} · ` : ''}${line}번째 줄(글은 가렸어요)`, why: 'rrn' });
  for (const no of ['261223-1234567', '261223-3234567', '241223-4234567', '261223\u20131234567', '231223-1234567', '201223-2234567']) {
    for (const [text, rows, line, model] of [
      [no, '', 1], [`${no}\n${S2}`, `${S2}[]`, 1], [`${N} ${no}`, '', 1, N], [`${N}\n${no}\n${S2}`, `${S2}[${N}]`, 2], [`${no} ${S2}`, `${S2}[]`, 1], [`${N} ${S2} ${no}`, `${S2}[${N}]`, 1, N], [`입고 ${no}번`, '', 1], [`(${no})`, '', 1],
      [`일련번호: ${no}`, '', 1], [`김가상 ${no} 010-1234-5678`, '', 1], [T([N, no], [W, S2]), `${S2}[${W}]`, 1, N], [T(['모델명', '일련번호'], [N, no], [W, S2]), `${S2}[${W}]`, 2, N], [chat('가상통신 김과장', '오후 3:12', `${N} ${no}`), '', 1, N],
      [`${N}\n공시 1234500 ${no}`, '', 2], [`17프로 256 실버 ${no} KT 2대`, '', 1, '17프로 256 실버'], [`${N} 김가상 가상통신 급함 7654 ${no}`, '', 1, N], [`김미니 ${no}`, '', 1], [`이블랙 손님 S26 ${no}`, '', 1, 'S26'],
    ]) {
      const r = P.readStock(text, CHAT);
      assert.deepEqual([say({ rows: r.rows, bad: [] }), r.bad], [rows || '없음', [told(line, model)]], JSON.stringify(text));
      assert.doesNotMatch(JSON.stringify(r), /[13]234567|4234567|2234567/, JSON.stringify(text));
    }
  }
  // 여러 줄이면 줄마다, 한 줄에 여럿이면 한 번 말해요
  assert.deepEqual(P.readStock(`261223-1234567 261223-1234568\n${S2}\n261223-1234569`).bad, [told(1), told(3)]);
  // 손님 줄의 틀림없는 주민번호는 지금처럼 말없이 지워요. 폰이 들어온 날일 수 없는 옛 날짜는 태어난 해와 뒷자리가 안 맞아도 잘못 적은 주민번호예요
  for (const no of ['900101-1234567', '231223-4234567', '150101-3234567', '900101-3234567', '900101 - 3234567', '150101-1234567']) for (const [text, want] of [[no, '없음'], [`${N} ${S2} ${no}`, `${S2}[${N}]`]]) assert.equal(say(P.readStock(text)), want, JSON.stringify(text));
  // 줄표 없이 붙은 열세 자리는 주문 · 상품 번호일 때가 많아서 지금처럼 말하지 않아요
  assert.equal(say(P.readStock('2612233234567')), '없음');
  // 번호 칸에서도 말없이 사라지지 않아요: 적힌 그대로(빈칸 · 줄표만 빼고) 같이 줘서, 화면이 가리고 말해요
  for (const [text, want] of [['261223-1234567', ['2612231234567']], [`261223-1234567\n${S2}`, ['2612231234567', S2]], [`${S2} 261223-1234567 ${S3}`, ['2612231234567', S2, S3]], [`아이폰17 0000001 261223-1234567`, ['2612231234567', '0000001']], [`${N} ${S2}\n231223-1234567`, [S2, '2312231234567']], [`900101-1234567 261223-1234567 ${S2}`, ['2612231234567', S2]]]) assert.deepEqual(P.numbersIn(text), want, JSON.stringify(text));
  assert.equal(P.oneNumber(`261223-1234567 ${S2}`), null);
  // 날짜와 띄어 쓴 것은 폰 번호예요
  for (const gap of [' ', ' - ', '\t', ': ', ' / ']) assert.equal(say(P.readStock(`261223${gap}${S1}`)), `${S1}[]`, gap);
});

test('C45 번호 칸: 담을 곳(rrn)을 주면 주민번호처럼 보이는 것과 그 곁의 이름은 돌려주지 않고, 뺀 것마다 몇 번째 줄인지만 담아요', () => {
  const box = (text) => { const won = [], rrn = []; return [P.numbersIn(text, { won, rrn }), rrn, won]; };
  for (const [text, want, rrn, won = []] of [
    ...['261223-1234567', '900101-1234567', '9001011234567', '900101 - 1234567', '2612233234567', '\uFF19\uFF10\uFF10\uFF11\uFF10\uFF11\uFF0D1234567'].flatMap((no) => [[no, [], [1]], [`김가상 ${no}`, [], [1]], [`${no} 김가상`, [], [1]], [`김가상\n${no}`, [], [2]], [`주민번호 ${no}`, [], [1]], [`${no}\n${S2}`, [S2], [1]], [`김가상 ${no}\n${A1}\n아이폰17 0000001`, [A1, '0000001'], [1]]]),
    ...['90 0101-1234567', '9 0 0 1 0 1 - 1 2 3 4 5 6 7'].flatMap((no) => [[no, [], [1]], [`김가상 ${no}`, [], [1]]]), // 이어 붙이고서야 보이는 것
    [`${N} 261223-1234567`, [], [1]], [`${S2} 김가상 261223-1234567 ${S3}`, [S2, S3], [1]], ['아이폰17 0000001 김가상 900101-1234567', ['0000001'], [1]], ['김가상 900101-1234567 qw3 rt5 yu8p', [A1], [1]],
    // 번호로 못 읽은 것은 그 줄에서도 말없이 안 사라져요. 이름은 안 붙어요
    ['김가상 900101-1234567 R58N12', ['R58N12'], [1]], ['김가상 900101-1234567 12345678', ['12345678'], [1]],
    ['900101-1234567\n김가상 261223-1234567', [], [1, 2]], ['900101-1234567\n900101-1234567', [], [1]], [T(['성명', '주민번호'], ['김가상', '900101-1234567']), [], [2]], [T(['일련번호', '성명', '주민번호'], [S1, '김가상', '900101-1234567']), [S1], [2]],
    [`${S1} 1250000 김가상 900101-1234567`, [S1], [1], ['1250000']],
    // 주민번호 꼴이 아닌 것은 그대로예요
    ['2612231234567', ['2612231234567'], []], [`261223 ${S1}`, [S1], []], [`261223-${A1}`, [A1], []], ['r58-n12\nabc 99', ['R58N12', 'ABC99'], []], ['김가상', ['김가상'], []],
  ]) assert.deepEqual(box(text), [want, rrn, won], JSON.stringify(text));
});

each('C6 색 이름이 열의 머리인 표는 그 열의 색이에요', [
  // 일련번호라고 적은 칸이 차례(1 · 2)뿐이면 번호는 색 칸에 있어요
  [T(['일련번호', '모델', '블랙', '화이트'], ['1', 'S26 울트라 256', S1, S2]), `${S1}[S26 울트라 256 블랙] | ${S2}[S26 울트라 256 화이트]`],
  [T(['모델', '블랙', '화이트'], ['S26 울트라 256', S1, S2]), `${S1}[S26 울트라 256 블랙] | ${S2}[S26 울트라 256 화이트]`],
  [T(['모델', '실버', '블랙'], ['17프로 256', A1, A2], ['17프로 512', A3, A4]), `${A1}[17프로 256 실버] | ${A2}[17프로 256 블랙] | ${A3}[17프로 512 실버] | ${A4}[17프로 512 블랙]`],
  [T(['', '블랙', '화이트'], ['S26 울트라 256', S1, ''], ['S26 울트라 512', '', S2]), `${S1}[S26 울트라 256 블랙] | ${S2}[S26 울트라 512 화이트]`],
  [T(['모델', '256', '512'], ['S26 울트라 블랙', S1, S2]), `${S1}[S26 울트라 블랙 256] | ${S2}[S26 울트라 블랙 512]`],
]);

each('C15 모델 없이 용량 · 색만 적은 줄에 모르는 말이 섞이면(처음 보는 색 · 모델), 위 폰의 것을 말없이 물려주지 않고 물어요', [
  ...['512 다크 체리', '다크 체리 512', '512 체리', '512GB 신상 다크 체리'].map((w) => [`${N}\n${S1}\n${w}\n${S2}`, `${S1}[${N}] | ${S2}[S26 울트라 ${w.match(/512(?:GB)?/)[0]}] ?above`]),
  [`${N}\n${S1}\n512 체리 ${S2}`, `${S1}[${N}] | ${S2}[S26 울트라 512] 비고=체리 ?above`],
  [`${N}\n${S1}\n512 다크 체리\nSKT\n${S2}`, `${S1}[${N}] | ${S2}[S26 울트라 512] SKT ?above`],
  // 말이 길면 이야기일 수 있어서, 모델은 그대로 두고 물어요
  [`${N}\n${S1}\n512 다크 체리 묶음 같이 네개 넣음\n${S2}`, `${S1}[${N}] | ${S2}[${N}] ?above`],
  [`S26 울트라\n512 다크 체리\n${S1}\n256 블랙\n${S2}`, `${S1}[S26 울트라 512] ?above | ${S2}[S26 울트라 256 블랙]`],
  [`${N}\n${S1}\n낫싱폰 3a 128 블랙\n${S2}\n512 화이트\n${S3}`, `${S1}[${N}] | ${S2}[S26 울트라 128 블랙] ?above | ${S3}[S26 울트라 512 화이트]`],
  [`${N}\n${S1}\n낫싱폰 3a 128 블랙 ${S2}`, `${S1}[${N}] | ${S2}[S26 울트라 128 블랙] 비고=낫싱폰 3a ?above`],
  ...['', '\n', '\n \n'].flatMap((gap) => [ // 번호와의 사이에 빈 줄이 있어도 같아요
    [`${N}\n${S1}\nZEM 포켓몬 옐로우\n${gap}${S2}`, `${S1}[${N}] | ${S2}[S26 울트라 256 옐로우] ?above`],
    [`${N}\n${S1}\n갤럭시 ZEM 에디션\n${gap}${S2}`, `${S1}[${N}] | ${S2}[] ?above | !3:none`],
  ]),
  // 번호 줄을 어떻게 적었든, 사이에 통신사 줄 · 상품 바코드 줄이 끼었든 같아요
  ...[['일련번호: ', ''], ['1) ', ''], ['- S/N ', ''], ['SKT\n', ' SKT'], ['SKT ', ' SKT'], ['통신사: SKT\n', ' SKT'], ['거래처: 가상거래처\n', ' 거래처=가상거래처'], ['8806097679431\n', ' 바코드=8806097679431'], ['IMEI 490154203237518\nS/N ', '']].map(([a, b]) => [`${N}\n${S1}\n갤럭시 ZEM 에디션\n${a}${S2}`, `${S1}[${N}] | ${S2}[]${b} ?above | !3:none`]),
  [`모델: ${N}\n일련번호: ${S1}\n모델: 갤럭시 ZEM 에디션\n일련번호: ${S2}`, `${S1}[${N}] | ${S2}[갤럭시 ZEM 에디션]`],
  // 아래 줄에 제 모델이 있으면 그냥 이야기예요
  [`${N}\n${S1}\n갤럭시 신규 물량 들어왔음\n플립7 블랙 ${S2}`, `${S1}[${N}] | ${S2}[플립7 블랙]`],
  [`${S1}\n갤럭시 신규 물량 들어왔음\n플립7 블랙 ${S2}\n${S3}\n${N}`, `${S1}[${N}] | ${S2}[플립7 블랙] | ${S3}[${N}]`],
  [`${N}\n${S1}\n갤럭시 신규 물량 들어왔음\n모레도 옵니다\n${S2}`, `${S1}[${N}] | ${S2}[${N}]`],
  [`${N}\n${S1}\n화이트 부산 먼저 보냅니다\n${S2}`, `${S1}[${N}] | ${S2}[S26 울트라 256 화이트] ?above`],
  ...['', 'SKT\n'].map((c) => [`${N}\n${S1}\n엑스커버7 효도 화이트\n${c}${S2}`, `${S1}[${N}] | ${S2}[]${c ? ' SKT' : ''} ?above | !3:none`]),
  // 흔히 덧붙이는 말만 섞였으면 묻지 않아요
  ...['이건 512', '512 추가', '그리고 512', '512 한대 더 추가'].map((w) => [`${N}\n${S1}\n${w}\n${S2}`, `${S1}[${N}] | ${S2}[S26 울트라 블랙 512]`]),
  ...['이건 화이트', '화이트 한대 더 추가', '나머지 화이트 두대', '화이트 상태 좋음', '화이트 같이 보냄'].map((w) => [`${N}\n${S1}\n${w}\n${S2}`, `${S1}[${N}] | ${S2}[S26 울트라 256 화이트]`]),
  ...['플립7 블랙 한대 더 추가', '이건 플립7 블랙 같이 보냄'].map((w) => [`${N}\n${S1}\n${w}\n${S2}`, `${S1}[${N}] | ${S2}[플립7 블랙]`]),
  [`${N}\n${S1}\n이건 추가 반품\n${S2}`, `${S1}[${N}] ?ask | ${S2}[${N}] | !3:none`], // 모델도 색도 없는 줄은 그대로예요
  ...['폴드7 상태 좋음', '폴드7 한대 더 추가'].map((w) => [`${N}\n${S1}\n${w}\n${S2}`, `${S1}[${N}] | ${S2}[폴드7]`]), // 색을 안 적었어도 이름에 붙이지 않아요
  [`${N}\n${S1}\n화이트 단순 개봉 제품\n${S2}`, `${S1}[${N}] | ${S2}[S26 울트라 256 화이트] 비고=개봉 제품`],
  [`${K}\n${A1}\n아이폰 한대 더 추가\n\nSKT\n${A2}`, `${A1}[${K}] | ${A2}[] SKT`], // 아이폰 1대 추가와 같아요
  // 상태를 적은 말은 색도 모델도 아니에요. 이야기한 줄과 폰이 아닌 것도요
  [`${N}\n${S1}\n512 화이트 급매\n${S2}`, `${S1}[${N}] | ${S2}[S26 울트라 512 화이트] 비고=급매`],
  ...['화이트', '화이트 (박스 없음)', '화이트 박스 없음'].map((w) => [`${N}\n${S1}\n${w}\n${S2} SKT`, `${S1}[${N}] | ${S2}[S26 울트라 256 화이트] SKT${w === '화이트' ? '' : ' 비고=박스 없음'}`]),
  [`${N}\n${S1}\n화이트 급함\n${S2}`, `${S1}[${N}] | ${S2}[S26 울트라 256 화이트]`], [`${N}\n${S1}\n화이트 급함 ${S2}`, `${S1}[${N}] | ${S2}[S26 울트라 256 화이트] 비고=급함`],
  ...['플립7 블랙 박스 찍혔어요', '플립7 무지개 박스 없음', '플립7 256 무지개 구름 하늘 별빛'].map((w) => [`${N}\n${S1}\n${w}\n${S2}`, `${S1}[${N}] | ${S2}[] ?above | !3:none`]),
  ...['플립7 블랙 박스 없음', '플립7 블랙 (구성품 없음)'].map((w) => [`${N}\n${S1}\n${w}\n${S2}`, `${S1}[${N}] | ${S2}[플립7 블랙] 비고=${w.replace(/^플립7 블랙 \(?|\)$/g, '')}`]),
  [`${N}\n${S1}\n플립7 무지개 구름 교환\n${S2}`, `${S1}[${N}] ?ask | ${S2}[] ?above | !3:none`],
  [`${N}\n${S1}\nA17 블랙 충전기 없음\n${S2}`, `${S1}[${N}] | ${S2}[${N}] ?above`],
  [`${N}\n${S1}\n플립7 256 충전기 두개 포함\n${S2}`, `${S1}[${N}] | ${S2}[플립7 256 충전기 두개 포함]`],
  ...['화이트는 내일 따로 보내요', '화이트 하나 더 있어요', '화이트 케이스 두개 포함'].map((w) => [`${N}\n${S1}\n${w}\n${S2}`, `${S1}[${N}] | ${S2}[${N}]`]),
  [`${N}\n${S1}\n화이트 화면 살짝 불량\n${S2}`, `${S1}[${N}] ?ask | ${S2}[${N}] ?ask`],
]);

each('C14 줄표로 용량을 이은 SE3-256 · FE-256 · 폴드 7-256', [
  [`17프로 1TB 딥블루\n${A2}\nSE3-256\n${A1}`, `${A2}[17프로 1TB 딥블루] | ${A1}[SE3-256]`],
  [`S26 FE-256 블랙 ${S1}`, `${S1}[S26 FE-256 블랙]`], [`폴드 7-256 블랙 ${S1}`, `${S1}[폴드 7 256 블랙]`], [`블랙-플립 7-256\n${S1}`, `${S1}[블랙-플립 7 256]`],
]);

// '+' · U · PM을 버리거나 비고로 보내면 S26+가 S26으로, 폴드8 울트라가 폴드8로 말없이 들어가요
each("C37 떨어져 적은 '+' 하나는 바로 앞 세대의 것이에요(S26 + 256 → S26+ 256)", [
  ...['S26 + 256 블랙', 'S26 +256 블랙', 'S26 / + / 256 / 블랙', 'S26 (+) 256 블랙', 'S26(+) 256 블랙', 'S26 \uFF0B 256 블랙', 'S26 \u2795 256 블랙', 'S26\u2795 256 블랙', 'S26 | + | 256 | 블랙'].flatMap((m) => [
    [`${m} ${S1}`, `${S1}[S26+ 256 블랙]`], [`${S1} ${m}`, `${S1}[S26+ 256 블랙]`], [`${m}\n${S1}\n${S2}`, `${S1}[S26+ 256 블랙] | ${S2}[S26+ 256 블랙]`]]),
  [`S26 + 블랙 256 ${S1}`, `${S1}[S26+ 블랙 256]`], [`S26 +블랙 256 ${S1}`, `${S1}[S26+ 블랙 256]`], [`블랙 256 S26 + ${S1}`, `${S1}[블랙 256 S26+]`], [`S26 + ${S1} 블랙`, `${S1}[S26+ 블랙]`],
  [`S26 + 자급제 256 블랙 ${S1}`, `${S1}[S26+ 256 블랙] 자급제`], [`S26 + 3대 256 블랙\n${S1}`, `${S1}[S26+ 256 블랙]`],
  [`S 26 + 256 블랙 ${S1}`, `${S1}[S 26+ 256 블랙]`], [`갤럭시S26 + 256 블랙 ${S1}`, `${S1}[갤럭시S26+ 256 블랙]`], [`탭 S11 + 256 그레이 ${S1}`, `${S1}[탭 S11+ 256 그레이]`], [`노트10 + 256 블랙 ${S1}`, `${S1}[노트10+ 256 블랙]`], [`S26U + 256 블랙 ${S1}`, `${S1}[S26U+ 256 블랙]`],
  ...['17 + 256 실버', '16 + 128 블랙', '아이폰16 + 128 블랙', '아이폰 16 + 128 블랙'].map((m) => [`${m} ${A1}`, `${A1}[${m.replace(' +', '+')}]`]),
  [`S26 + 256 블랙 ${S1}, S26 + 256 화이트 ${S2}`, `${S1}[S26+ 256 블랙] | ${S2}[S26+ 256 화이트]`],
  // 붙여 적은 16+도 모델이에요
  [`16+ 128 블랙 ${A1}`, `${A1}[16+ 128 블랙]`], [`26+ 256 블랙 ${S1}`, `${S1}[26+ 256 블랙]`],
]);

each("C37 잇는 표시로 쓴 '+'는 이름의 것이 아니에요", [
  [`+ S26 256 블랙 ${S1}`, `${S1}[S26 256 블랙]`], [`S26 블랙 + 256 ${S1}`, `${S1}[S26 블랙 256]`], [`블랙 + 256 S26 ${S1}`, `${S1}[블랙 256 S26]`], [`S26 256 + 블랙 ${S1}`, `${S1}[S26 256 블랙]`],
  [`S26 256 블랙 85+15 ${S1}`, `${S1}[S26 256 블랙] 비고=85+15`], [`S26 256 블랙 15 + 85 ${S1}`, `${S1}[S26 256 블랙]`], [`S26 + 5만원 256 블랙 ${S1}`, `${S1}[S26 256 블랙]`], [`S26 + 50,000 256 블랙 ${S1}`, `${S1}[S26 256 블랙]`],
  [`S26 12 + 256 블랙 ${S1}`, `${S1}[S26 256 블랙]`], [`S26 256 블랙 ${S1} + ${S2}`, `${S1}[S26 256 블랙] | ${S2}[S26 256 블랙]`], [`1 + 1 S26 256 블랙 ${S1}`, `${S1}[S26 256 블랙]`],
  // 갈래를 이미 적었거나, 같이 온 다른 물건을 이은 것
  [`S26 울트라 + 256 블랙 ${S1}`, `${S1}[S26 울트라 256 블랙]`], [`17PM + 256 실버 ${A1}`, `${A1}[17PM 256 실버]`], [`S26 + 플러스 256 블랙 ${S1}`, `${S1}[S26 플러스 256 블랙]`], [`S26+ + 256 블랙 ${S1}`, `${S1}[S26+ 256 블랙]`],
  [`S26 + 버즈 256 블랙 ${S1}`, `${S1}[S26 버즈 256 블랙]`], [`S26 + 케이스 256 블랙 ${S1}`, `${S1}[S26 케이스 256 블랙]`], [`S26 (+유심) 256 블랙 ${S1}`, `${S1}[S26 유심 256 블랙]`], [`S26 + S26U 256 블랙 ${S1}`, `${S1}[S26 S26U 256 블랙]`],
]);

each("C37 '+'가 이름의 것인지 잇는 표시인지 모르면 붙이고 물어요", [
  [`S26 + 256 + 블랙 ${S1}`, `${S1}[S26+ 256 블랙] ?ask`], [`S26 + 256 + 블랙\n${S1}`, `${S1}[S26+ 256 블랙] ?ask`], [`S26 + 모르는말 256 블랙 ${S1}`, `${S1}[S26+ 모르는말 256 블랙] ?ask`],
  [`S26 / U / 256 / 블랙 ${S1}`, `${S1}[S26 U 256 블랙] ?ask`], [`S26 U + 256 블랙 ${S1}`, `${S1}[S26 U 256 블랙] ?ask`],
]);

each("C37 대수(+1대)나 통신사(+SKT)에 붙은 '+'는 더 왔다는 말이에요. S26이 말없이 S26+가 되면 안 돼요", [
  [`[가상통신 김과장] [오후 3:15] S26 +1대 추가요\n${S1}`, `${S1}[S26]`], [`S26 +2대\n${S1}\n${S2}`, `${S1}[S26] | ${S2}[S26]`],
  ...['+1대', '(+1대)', '+1대추가', '+2개', '+1폰', '+1건', '\uFF0B1대'].flatMap((n) => [[`S26 ${n} ${S1}`, `${S1}[S26]`], [`S25 ${n}\n256 블랙 ${S1}`, `${S1}[S25 256 블랙]`], [`아이폰 17 ${n}\n${A1}`, `${A1}[아이폰 17]`], [`S26 ${n} 256 블랙 ${S1}`, `${S1}[S26 256 블랙]`]]),
  ...[['+SKT', 'SKT'], ['+KT', 'KT'], ['+LGU+', 'LG U+'], ['+자급제', '자급제'], ['+SKT향', 'SKT']].flatMap(([n, net]) => [[`S26 ${n} ${S1}`, `${S1}[S26] ${net}`], [`S26 ${n} 256 블랙 ${S1}`, `${S1}[S26 256 블랙] ${net}`]]),
  // 띄어 적었고 용량 · 색도 없으면 S26+인지 더 온 것인지 몰라요
  [`S26 + 1대 ${S1}`, `${S1}[S26] ?ask`], [`S26 + 2대\n${S1}\n${S2}`, `${S1}[S26] ?ask | ${S2}[S26] ?ask`], [`S26 + SKT ${S1}`, `${S1}[S26] SKT ?ask`],
  // 이미 붙여 적은 것은 그대로예요
  [`S26+ 1대 ${S1}`, `${S1}[S26+]`], [`S26+ 256 블랙 +1대\n${S1}`, `${S1}[S26+ 256 블랙]`],
]);

each("C37 시트: 모델 칸보다 앞의 '+' 칸은 글머리 표시예요. 칸 이름이 있으면 붙이고 물어요", [
  [T(['+', 'S26', '256', '블랙', S1]), `${S1}[S26 256 블랙]`], [T(['+', 'S26', '256', '블랙', S1], ['+', 'S26', '256', '화이트', S2]), `${S1}[S26 256 블랙] | ${S2}[S26 256 화이트]`],
  [T(['+', 'S26 256 블랙', S1], ['', 'S26 256 화이트', S2]), `${S1}[S26 256 블랙] | ${S2}[S26 256 화이트]`], [T(['', '모델', '용량', '색상', '일련번호'], ['+', 'S26', '256', '블랙', S1]), `${S1}[S26 256 블랙]`],
  [T(['구분', '모델', '용량', '색상', '일련번호'], ['+', 'S26', '256', '블랙', S1], ['', 'S26', '256', '블랙', S2]), `${S1}[S26+ 256 블랙] ?ask | ${S2}[S26 256 블랙]`],
]);

each("C37 시트: 칸 이름이 없어도 같은 칸의 다른 줄에 울트라 같은 말이 있으면 모델 앞의 '+'도 갈래예요. S26이 되면 안 돼서 붙이고 물어요", [
  ...['울트라', '플러스', 'FE', '(울트라)', '플'].map((k) => [T(['+', 'S26 256 블랙', S1], [k, 'S26 256 블랙', S2]), `${S1}[S26+ 256 블랙] ?ask | ${S2}[S26 ${k.replace(/[()]/g, '')} 256 블랙] ?ask`]),
  [T(['울트라', 'S26', '256', '블랙', S1], ['', 'S26', '256', '블랙', S2], ['+', 'S26', '256', '블랙', '1234563']), `${S1}[S26 울트라 256 블랙] | ${S2}[S26 256 블랙] | 1234563[S26+ 256 블랙] ?ask`],
]);

test("C37 떨어져 적은 '+' · U 때문에 묻는 줄은 무엇을 볼지 말할 수 있게 까닭(asks)을 따로 알려요. 취소 · 반품 이야기인 줄 알고 넘기면 S26+가 S26으로 들어가요", () => {
  const got = (t, opt) => P.readStock(t, opt).rows.map((u) => [u.name, u.doubt, u.asks, P.whysOf(u)]);
  for (const t of [`S26 + 자급제 ${S1}`, `S26 + SKT ${S1}`, `S26 + 1대 ${S1}`, `S26 + 1대\n${S1}`]) assert.deepEqual(got(t), [['S26', ['ask'], ['plus'], ['plus']]], t);
  assert.deepEqual(got(`S26 / U / 256 / 블랙 ${S1}`), [['S26 U 256 블랙', ['ask'], ['plus'], ['plus']]]);
  assert.deepEqual(got(T(['+', 'S26 256 블랙', S1], ['울트라', 'S26 256 블랙', S2])).map((u) => u.slice(1)), [[['ask'], ['plus'], ['plus']], [['ask'], ['plus'], ['plus']]]);
  // 다른 까닭도 있으면 둘 다예요
  assert.deepEqual(got(`S26 + SKT ${S1} 취소`), [['S26', ['ask'], ['plus', 'ask'], ['plus', 'ask']]]);
  // 같은 번호를 두 번 적었으면 모델이 다를 때만 다른 까닭도 있어요
  assert.deepEqual([`${S1}\nS26 + SKT ${S1}`, `S26 256\n${S1}\nS26 + SKT ${S1}`].map((t) => got(t)[0][2]), [['plus'], ['plus', 'ask']]);
  // 다른 사람이 다른 거래처 이야기를 해서 묻는 폰도 둘 다 말해요
  for (const [row, asks, doubt] of [[`S26 + SKT ${S1}`, ['plus', 'ask'], ['ask']], [`+\tS26 256 블랙\t${S1}`, ['plus', 'ask'], ['ask']], [`S26 256 블랙 ${S1}`, undefined, ['ask']]]) {
    const [u] = P.readStock(`[김직원] [오후 3:11] 시험도매 물건이에요\n[가상통신 김과장] [오후 3:12] ${row}`, { suppliers: ['가상통신', '시험도매'] }).rows;
    assert.deepEqual([u.supplier, u.doubt, u.asks], ['가상통신', doubt, asks], row);
  }
  // 글머리 표시일 때가 많은 '+' 칸은 S26으로 두고, 넣기를 막지 않는 노란 글만이에요
  assert.deepEqual(got(T(['+', 'S26 256 블랙', S1])), [['S26 256 블랙', [], ['plus'], ['plus']]]);
  assert.deepEqual(got(T(['+', 'S26', '256', '블랙', S1], ['', 'S26', '256', '화이트', S2])), [['S26 256 블랙', [], ['plus'], ['plus']], ['S26 256 화이트', [], undefined, []]]);
  // '+' 갈래가 없는 모델이면 말하지 않아요
  for (const m of ['폴드7 256 블랙', '플립7 256 블랙', 'A17 블랙', '워치8 44 블랙']) assert.ok(!('asks' in P.readStock(T(['+', m, S1])).rows[0]), m);
  assert.ok(!('asks' in P.readStock(T(['+', '아이폰17 256 블랙', 'QW3RT5YU8P'])).rows[0]) && P.readStock(T(['+', '아이폰16 256 블랙', 'QW3RT5YU8P'])).rows[0].asks);
  // 떨어져 적은 것이 아니면 그대로예요
  for (const t of [`S26+ 256 블랙 ${S1}`, `S26 + 256 블랙 ${S1}`, `+ S26 256 블랙 ${S1}`, `S26 +1대 ${S1}`, `S26 256 블랙 ${S1} 취소`]) assert.ok(!('asks' in P.readStock(t).rows[0]), t);
  assert.deepEqual(P.whysOf({ doubt: ['money', 'ask'] }), ['money', 'ask']);
  assert.deepEqual(P.whysOf({ doubt: ['above', 'ask'], asks: ['plus'], cancel: true }), ['above', 'plus', 'ask']);
});

each('C37 떨어져 적은 U · PM · E도 어디에 적었든 비고가 아니라 이름이에요', [
  ...[['폴드8 U', '256G', '블랙', S1], ['폴드 8 U', '256', '블랙', S1], ['S26 U', '256', '블랙', S1], ['탭 S11 U', '256', '그레이', S1], ['S26 울', '256', '블랙', S1], ['S26 P', '256', '블랙', S1], ['17 PR', '256', '실버', A1], ['17 PM', '256', '실버', A1], ['17 E', '256', '실버', A1], ['17 P', '256', '실버', A1], ['17 맥', '256', '실버', A1], ['A17 LTE', '128', '블랙', S1]].flatMap(([m, size, hue, n]) => [
    [`${n} ${m}\t${size}\t${hue}`, `${n}[${m} ${size} ${hue}]`], [`${m} ${n}\t${size}\t${hue}`, `${n}[${m} ${size} ${hue}]`], [`${m}\t${size}\t${hue}\t${n}`, `${n}[${m} ${size} ${hue}]`],
    [`${hue} ${size} ${m} ${n}`, `${n}[${hue} ${size} ${m}]`], [`${size} ${hue} ${m}\n${n}`, `${n}[${size} ${hue} ${m}]`]]),
  [`실버 17 E ${A1}`, `${A1}[실버 17 E]`],
  // 번호와 한 칸에 적은 모델 뒤의 모르는 말도 이름 곁에 남아요. 비고로 가면 그 말이 없는 모델이 돼요
  [`${S1} S26 울트러\t256\t블랙`, `${S1}[S26 울트러 256 블랙]`], [`${S1} S26 울트라 박스훼손\t256\t블랙`, `${S1}[S26 울트라 256 블랙] 비고=박스훼손`], [`실버 ${A1}\t17프로 256`, `${A1}[17프로 256 실버]`],
  // 칸마다 한 줄씩 붙은 글
  ...[['+', '+'], ['U', ' U', ' ?ask'], ['울트라', ' 울트라'], ['FE', ' FE']].map(([k, kept, doubt = '']) => [`S26\n${k}\n256\n블랙\n${S1}\n${S2}`, [S1, S2].map((s) => `${s}[S26${kept} 256 블랙]${doubt}`).join(' | ')]),
  // 세대 바로 뒤가 아니면 아니에요
  [`S26 256 블랙 U ${S1}`, `${S1}[S26 256 블랙] 비고=U`], [`S26 울트라 256 블랙 E ${S1}`, `${S1}[S26 울트라 256 블랙] 비고=E`],
]);

each('C37 시트: 갈래만 적은 칸은 칸 이름이 무엇이든 그 줄 모델의 것이에요', [
  ...['+', '울트라', '플러스', 'FE'].flatMap((k) => ['구분', '종류', '세부', '비고', '등급'].map((h) => [T(['모델', h, '용량', '색상', '일련번호'], ['S26', k, '256', '블랙', S1], ['S26', '', '256', '블랙', S2]), `${S1}[S26${k === '+' ? '' : ' '}${k} 256 블랙] | ${S2}[S26 256 블랙]`])),
  ...[['S26', '+'], ['S26', '울트라'], ['17', 'PM'], ['17', '프로'], ['A17', 'LTE']].map(([m, k]) => [T([m, k, '256', '블랙', m === '17' ? A1 : S1]), `${m === '17' ? A1 : S1}[${m}${k === '+' ? '' : ' '}${k} 256 블랙]`]),
  [T(['S26', '(+)', '256', '블랙', S1]), `${S1}[S26+ 256 블랙]`], [T([S1, 'S26', '+', '256', '블랙']), `${S1}[S26+ 256 블랙]`], [T(['아이폰', '16', '+', '128', '블랙', A1]), `${A1}[아이폰 16+ 128 블랙]`], [T([`${S1} S26`, '+', '256', '블랙']), `${S1}[S26+ 256 블랙]`],
  [T(['시리즈', '모델', '용량', '색상', '일련번호'], ['S26', '울트라', '256', '블랙', S1]), `${S1}[S26 울트라 256 블랙]`], [T(['구분', '모델', '용량', '색상', '일련번호'], ['울트라', 'S26', '256', '블랙', S1]), `${S1}[S26 울트라 256 블랙]`],
  // 모델 칸과 떨어져 있거나 한 글자뿐이면(U는 유플러스의 줄임말이기도 해요) 붙이고 물어요
  [T(['모델', '용량', '색상', '구분', '일련번호'], ['S26', '256', '블랙', '울트라', S1]), `${S1}[S26 울트라 256 블랙] ?ask`], [T(['모델', '일련번호', '비고'], ['S26 256 블랙', S1, '플러스']), `${S1}[S26 플러스 256 블랙] ?ask`],
  [T(['S26', 'U', '256', '블랙', S1]), `${S1}[S26 U 256 블랙] ?ask`], [T(['모델', '구분', '용량', '색상', '일련번호'], ['17', 'E', '256', '실버', A1]), `${A1}[17 E 256 실버] ?ask`],
  // S · K · U로 적은 칸은 통신사예요
  [T(['S26', 'S', '256', '블랙', S1], ['S26', 'K', '256', '블랙', S2], ['S26', 'U', '256', '블랙', S3]), `${S1}[S26 256 블랙] | ${S2}[S26 256 블랙] 비고=K | ${S3}[S26 256 블랙] 비고=U`],
  [T(['모델', '통신사', '용량', '색상', '일련번호'], ['S26', 'U', '256', '블랙', S1]), `${S1}[S26 256 블랙] 비고=U`],
  // 갈래까지 적은 모델 곁의 말은 그대로예요
  [T(['모델', '구분', '용량', '색상', '일련번호'], ['S26 울트라', '플러스', '256', '블랙', S1]), `${S1}[S26 울트라 256 블랙] 비고=플러스`], [T(['모델', '구분', '일련번호'], ['SM-S942N_256G 블랙', '울트라', S1]), `${S1}[SM-S942N_256G 블랙] 비고=울트라`],
]);

test('C37 갈래가 따로 칸인 시트에서 못 읽은 줄도 적힌 갈래를 그대로 보여 줘요. 번호만 고쳐 다시 읽어도 기본 모델이 되지 않아요', () => {
  const H = ['모델', '구분', '용량', '색상', '일련번호'];
  for (const [text, want] of [
    [T(H, ['S26', '울트라', '256', '블랙', '123456789']), [[2, 'S26 울트라 256 블랙 123456789', 'length']]],
    [T(['아이폰 17', '프로맥스', '256', '실버', '123456']), [[1, '아이폰 17 프로맥스 256 실버 123456', 'length']]],
    [T(H, ['S26', '울트라', '256', '블랙', ''], ['S26', '플러스', '256', '블랙', S1]), [[2, 'S26 울트라 256 블랙', 'none']]],
    [T(H, ['S26', '+', '256', '블랙', '123456789']), [[2, 'S26 + 256 블랙 123456789', 'length']]],
    [T([...H, '현황'], ['S26', '울트라', '256', '블랙', S1, '판매'], ['S26', '', '256', '블랙', S2, '재고']), [[2, `S26 울트라 256 블랙 ${S1} 판매`, 'out']]],
  ]) assert.deepEqual(P.readStock(text).bad.map((b) => [b.line, b.text, b.why]), want, JSON.stringify(text));
  // 그 글의 번호만 고친 것은 처음부터 바로 적은 것과 같은 모델이에요
  for (const kind of ['울트라', '플러스', 'FE', '+']) {
    const [{ text }] = P.readStock(T(H, ['S26', kind, '256', '블랙', '123456789'])).bad;
    assert.equal(say(P.readStock(text.replace('123456789', S1))), say(P.readStock(T(H, ['S26', kind, '256', '블랙', S1]))), kind);
  }
});

each('C24 맨 앞의 128 · 256 · 512는 차례 숫자가 아니라 용량이에요', [
  [`256 아이폰 17 블랙 ${A1}`, `${A1}[256 아이폰 17 블랙]`],
  [`256 S26 울트라 블랙 ${S1}\n512 S26 울트라 블랙 ${S2}`, `${S1}[256 S26 울트라 블랙] | ${S2}[512 S26 울트라 블랙]`],
  [`3 아이폰 17 256 블랙 ${A1}`, `${A1}[아이폰 17 256 블랙]`],
]);

each('C24 · C25 모델 줄 아래의 상자 · 자리 표시는 모델이 아니라 비고예요', [
  [`${N}\nBOX1 ${S1}\nBOX2 ${S2}`, `${S1}[${N}] 비고=BOX1 | ${S2}[${N}] 비고=BOX2`],
  ...['NO1', 'A-1', 'B1', 'BX2', 'no.1'].map((w) => [`${N}\n${w} ${S1}\n${S2}`, `${S1}[${N}] 비고=${w} | ${S2}[${N}]`]),
  [`${K}\nBOX1 ${A1}\nBOX2 ${A2}`, `${A1}[${K}] 비고=BOX1 | ${A2}[${K}] 비고=BOX2`],
  [`S26 울트라 256\nBOX1 블랙 ${S1}\nBOX2 화이트 ${S2}`, `${S1}[S26 울트라 256 블랙] 비고=BOX1 | ${S2}[S26 울트라 256 화이트] 비고=BOX2`],
  // 위에 모델이 없으면 그 말이 모델일 수 있어요. 용량까지 적었으면 다른 모델이고요
  [`B1 ${S1}`, `${S1}[B1]`], [`${N} ${S1}\nQ7 256 블랙 ${S2}`, `${S1}[${N}] | ${S2}[Q7 256 블랙]`],
  [`BOX1 ${S1}`, `${S1}[] 비고=BOX1`],
]);

each('C25 번호와 한 줄에 적은 날짜 · 시각 · 자리 · 상자(23일 · 14시 · 창고2)는 모델이 아니라 비고예요. 위의 모델이 안 사라져요', [
  [`${N}\n22일 ${S1}\n23일 ${S2}`, `${S1}[${N}] 비고=22일 | ${S2}[${N}] 비고=23일`],
  ...['23일', '12월', '12월분', '12월입고', '26년형', '26년', '14시', '30분', '12층', '12호', '12차', '12주차', '창고2', '매장2', '가상매장2', '진열12', '상자12', '박스2', '선반3', '구역3', '서랍2', '오전11'].flatMap((w) => [
    [`${K}\n${w} ${A1}\n${A2}`, `${A1}[${K}] 비고=${w} | ${A2}[${K}]`], [`${K}\n${A1} ${w}`, `${A1}[${K}] 비고=${w}`], [`${w} ${A1}`, `${A1}[] 비고=${w}`], [`${K} ${w} ${A1}`, `${A1}[${K}] 비고=${w}`], [`17프로 256 ${w} 실버 ${A1}`, `${A1}[${K}] 비고=${w}`], [`17프로 256\n${w} 실버 ${A1}`, `${A1}[${K}] 비고=${w}`],
  ]),
  [`${K}\n12월 입고 ${A1}`, `${A1}[${K}] 비고=12월`], [`${K}\n23일 입고분\n${A1}`, `${A1}[${K}]`], [`${K}\n창고2\n${A1}`, `${A1}[${K}]`],
  // 처음 보는 말이면 위 모델로 보고 물어요. 줄마다 모델을 적은 글이거나, 위에 모델이 없거나, 색 · 용량까지 적었으면 처음 보는 모델이에요
  [`${N}\n엑스커버7 ${S1}\n${S2}`, `${S1}[${N}] 비고=엑스커버7 ?above | ${S2}[${N}]`], [`${N} ${S1}\n엑스커버7 ${S2}`, `${S1}[${N}] | ${S2}[엑스커버7]`], [`엑스커버7 ${S1}`, `${S1}[엑스커버7]`], [`${N}\n${S1}\n엑스커버7 블랙 ${S2}`, `${S1}[${N}] | ${S2}[엑스커버7 블랙]`],
  ...['17일반', '17기본', '17주황', '17분홍', '17프르'].map((w) => [`${K}\n${A1}\n${w} 256 ${A2}`, `${A1}[${K}] | ${A2}[${w} 256]`]),
]);

each('S16 폰 줄에 같이 적은 손님 이름과 주소는 비고에 안 남아요', [
  [`${N} ${S1} 김가상 010-1234-5678`, `${S1}[${N}]`],
  [`${N} ${S1} 김가상 서울시 가상구 시험로 12`, `${S1}[${N}]`],
  ...['010-1234-5678 김가상', '김가상님 010-1234-5678', '김가상 고객님 010-1234-5678', '(김가상 010-1234-5678)', '김가상, 010-1234-5678', '김가상/010-1234-5678', '김가상 010-1234-5678 서울시 가상구 시험로 12 101동 202호', '김가상 900101-1234567', `김가상 ${ID1} 010-1234-5678`, '서울시 가상구 시험로 12, 101동 202호 김가상', '경기도 가상시 시험읍 시험리 12-3']
    .flatMap((g) => [[`${N} ${S1} ${g}`, `${S1}[${N}]`], [`${g} ${N} ${S1}`, `${S1}[${N}]`], [`${N}\n${S1} ${g}`, `${S1}[${N}]`], [T(['모델명', '일련번호', '비고'], [N, S1, g]), `${S1}[${N}]`]]),
  // 이름이나 주소가 아닌 말은 남아요
  ...['선주문', '선개통', '선약정', '원박스', '부천', '신림동', '방문건'].map((w) => [`${N} ${S1} ${w} 010-1234-5678`, `${S1}[${N}] 비고=${w}`]),
  [`${N} ${S1} 선주문 김가상 010-1234-5678`, `${S1}[${N}] 비고=선주문`],
  [`${N} ${S1} 부산 창고 2층`, `${S1}[${N}] 비고=부산 창고 2층`], [`${N} ${S1} 서울 물류 3번`, `${S1}[${N}] 비고=서울 물류 3번`],
  [`${N} ${S1} 김가상`, `${S1}[${N}] 비고=김가상`],
  // 매장 이름 · 값이 섞인 폰 줄을 주소로 보지 않아요
  [`경기 ${N} ${S1} 단가 120`, `${S1}[${N}] 비고=경기`], [`서울 ${N} ${S1} 판매가 120`, `${S1}[${N}] 비고=서울`],
]);

// 집 주소의 동네 · 길 이름(가상동 · 시험로)이 매장 이름과 같아도 주소는 통째로 지워요. 비고는 재고와 폰클 파일까지 가고, 그 폰의 매장이 되면 엉뚱한 매장으로 가요
for (const places of [['본점', '가상동점', '시험점'], ['본점', '가상동', '시험']]) each(`S16 집 주소 속의 매장 말은 그 폰의 매장도 비고도 아니에요(목록: ${places[1]} · ${places[2]})`, [
  ...['서울 가상구 가상동 123-4 101동 202호', '서울 가상구 시험로 34 101동 202호', '가상시 시험로 34 (가상동, 시험아파트) 101동 202호'].flatMap((home) => [
    [T(['모델', '일련번호', '비고'], [K, A1, `김가상 ${home}`]), `${A1}[${K}]`],
    [`가상동점\n김가상 010-1234-5678 ${home}\n${K} ${A1}\n${K} ${A2}`, `${A1}[${K}] 매장=${places[1]} | ${A2}[${K}] 매장=${places[1]}`],
    [`가상동점\n${K} ${A1} 김가상 ${home}`, `${A1}[${K}] 매장=${places[1]}`],
  ]),
  // 앞뒤에 우편번호를 적었거나, 길 번호와 (동네) 사이에 건물 이름을 적은 주소
  ...['01234 서울 가상구 시험로 34 (가상동)', '(12345) 서울 가상구 시험로 34 (가상동)', '[12345] 서울 가상구 시험로 34 (가상동)', '우)12345 서울 가상구 시험로 34 (가상동)', '(우)01234 서울 가상구 시험로 34 (가상동)', '(우 01234) 서울 가상구 시험로 34 (가상동)', '우편번호 12345 서울 가상구 시험로 34 (가상동)', '우편번호: 12345, 서울 가상구 시험로 34 (가상동)', '서울 가상구 시험로 34 (가상동) 01234', '서울 가상구 시험로 34 (가상동) (12345)', '서울 가상구 시험로 34 (가상동) 우)01234', '서울 가상구 시험로 34 (가상동) 우편번호 01234', '01234 서울 가상구 가상동 123-4 101동 202호',
    '서울 가상구 시험로 34 시험아파트 (가상동)', '서울 가상구 시험로 34 시험아파트(가상동)', '서울 가상구 시험로 34 시험빌딩 (가상동, 시험상가)', '서울 가상구 시험로 34 시험캐슬파크 (가상동)', '서울 가상구 시험로 34 새벽 더힐 (가상동)', '01234 서울 가상구 시험로 34, 시험아파트 (가상동)', '서울 가상구 시험로 34 (시험 2가)'].flatMap((home) => [
    [T(['모델', '일련번호', '비고'], [K, A1, `김가상 ${home}`]), `${A1}[${K}]`], [T(['가상동점'], [K, A1, home], [K, A2, home]), `${A1}[${K}] 매장=${places[1]} | ${A2}[${K}] 매장=${places[1]}`],
    [`시험점\n${K} ${A1} 김가상 010-1234-5678 ${home}`, `${A1}[${K}] 매장=${places[2]}`], [`시험점\n김가상 010-1234-5678 ${home}\n${K} ${A1}`, `${A1}[${K}] 매장=${places[2]}`],
  ]),
  // 건물 이름이 아닌 말은 남아요
  ...['급함', '새벽유통', '새벽점'].map((w) => [`시험점\n${K} ${A1} 김가상 010-1234-5678 서울 가상구 시험로 34 ${w} (가상동)`, `${A1}[${K}] 매장=${places[2]} 비고=${w}`]),
  // 주소 옆에 다 적은 매장 이름과, 주소가 없는 줄의 (매장)은 그대로예요
  [`${K} ${A1} (가상동) 김가상 010-1234-5678 서울 가상구 시험로 34`, `${A1}[${K}] 매장=${places[1]}`], [`(가상동) ${K} ${A1} 김가상 010-1234-5678 서울 가상구 시험로 34 (시험동)`, `${A1}[${K}] 매장=${places[1]}`],
  ...['가진동', '가수동', '가이동'].map((w) => [`시험점\n${K} ${A1} 서울 가상구 시험로 34 시험아파트 (${w})`, `${A1}[${K}] 매장=시험점`, { places: ['본점', '시험점', `${w}점`] }]),
  [`${K} ${A1} 서울 가상구 시험로 34 (가상동점)`, `${A1}[${K}] 매장=${places[1]} 비고=서울 가상구 시험로 34`], [`${K} ${A1} (가상동)`, `${A1}[${K}] 매장=${places[1]}`], [`본점\n${K} ${A1} 서울 가상구 시험로 34 시험아파트 (수리)`, `${A1}[${K}] 매장=본점 비고=시험아파트 수리`],
], { suppliers: ['가상거래처'], places });

test('S16 시 · 구를 안 적은 손님 주소의 동네도 그 폰의 매장이 아니에요', () => {
  for (const places of [['본점', '가상동점', '시험점'], ['본점', '가상동', '시험']]) {
    const at = (text) => P.readStock(text, { suppliers: ['가상거래처'], places }).rows.map((r) => r.place), who = '김가상 010-1234-5678';
    for (const home of ['새벽로 34 (가상동)', '새벽로 34 (가상동) 101동 202호', '새벽로 34-5, 시험아파트 (가상동)', '새벽로 34 (가상동, 시험아파트) 101동 202호', '새벽동 34 (가상동)', '새벽1동 12-3 시험 더힐 (가상동)', '새벽로12번길 34 (가상동)', '새벽로 12길 34 시험빌라 (가상동)', '시험로 34 (가상동) 202호', '새벽동 산 12-3 (가상동, 시험아파트)', '(12345) 새벽로 34 (가상동)', '우)12345 새벽3가 34 시험빌딩 (가상동)', ...(places[1] === '가상동점' ? ['가상동 5 주공 3단지 301동 1001호', '가상동 123-4 (가상동)', '가상동 12 B01호', '가상동 34 시험빌딩 (새벽동)', '01234 가상동 12 202호'] : [])])
      for (const text of [`시험점\n${K} ${A1} ${who} ${home}`, `시험점\n${K} ${A1} / 김가상 / 010-1234-5678 / ${home}`, `시험점\n${K}\n${A1} ${home} ${who}`, `시험점\n${who} ${home}\n${K} ${A1}`]) assert.deepEqual(at(text), [places[2]], text);
    assert.deepEqual(at(`시험점\n${K} ${A1} 이시험 우)12345 새벽로 34 (가상동)`), [places[2]]);
    // 길 번호 곁이 아니면 (매장)이에요
    for (const text of [`${K} (가상동) ${who}\n${A1}`, `${K} ${A1} (가상동) ${who}`, `${K} ${A1} ${who} (가상동)`, `010-1234-5678 17프로 256 실버 (가상동)\n${A1}`, `010-1234-5678 17프로 256 (가상동) ${A1}`, `가상동 2 ${K}\n${A1}`, `가상동 5\n${K} ${A1}`]) assert.deepEqual(at(text), [places[1]], text);
  }
});

each('S16 번지 없이 건물 이름과 호 · 층으로 끝나는 주소, 길을 둘로 적은 주소도 비고에 안 남아요', [
  ...['서울 가상구 시험동 시험빌라 202호', '서울 가상구 시험동 시험아파트 101동 202호', '가상시 가상구 시험2동 시험아파트 101동 202호', '경기 가상시 시험읍 시험빌라 3층', '서울 가상구 시험동 시험주공 3단지', '서울 가상구 시험로 110길 5 (시험동, 시험아파트) 101동 202호', '서울 가상구 시험로 12길 34, 101동 202호', '서울 가상구 시험로 110 길 5', '서울 가상구 시험로12번길 34 3층'].flatMap((home) => [
    [T(['모델', '일련번호', '비고'], [K, A1, `김가상 ${home}`]), `${A1}[${K}]`], [`${K} ${A1} 김가상 010-1234-5678 ${home}`, `${A1}[${K}]`], [`김가상 010-1234-5678 ${home} ${K} ${A1}`, `${A1}[${K}]`],
  ]),
  // 주소처럼 생긴 매장 이름은 안 지워요
  ...['가상동점', '가상구청역점', '시험동 2호점', '가상동점 3층', '가상구 시험동 가상동점 3층'].map((w) => [T(['모델', '일련번호', '비고'], [K, A1, w], [K, A2, '급함']), `${A1}[${K}] 비고=${w} | ${A2}[${K}] 비고=급함`, { places: ['본점'] }]),
  ...['가상동점', '가상구청역점', '시험동 2호점', '가상동점 2대', '가상구청역점 3대', '시험동 2호점 2대'].map((w) => [`${w}\n${K} ${A1}`, `${A1}[${K}] 매장=${w.replace(/ \d대$/, '')}`, { places: ['본점', '가상동점', '가상구청역점', '시험동 2호점'] }]),
  ...['서울 시험동 2호점', '서울 가상구 시험동 2호점'].map((w) => [T(['모델', '일련번호', '비고'], [K, A1, w]), `${A1}[${K}] 비고=${w}`, { places: ['본점', '시험동 2호점'] }]),
]);

each('S16 시트: 주소 칸은 어떻게 적었든 칸째 버려요. 매장 이름만 든 칸은 그 폰의 매장이에요', [
  ...['주소', '주소지', '집 주소', '집주소', '택배주소', '고객주소', '고객 주소', '받는주소', '배송 주소', '도로명주소', '상세주소', '주소(택배)'].map((h) => [T(['모델', '일련번호', '고객명', '연락처', h], [K, A1, '김가상', '010-1234-5678', '서울 가상구 시험동 시험빌라 202호'], [K, A2, '이시험', '010-1234-5678', '시험동 123-4 101동 202호']), `${A1}[${K}] | ${A2}[${K}]`]),
  [T(['모델', '일련번호', '주소', '우편번호'], [K, A1, '시험로 34', '01234']), `${A1}[${K}]`],
  ...['주소', '받는주소', '배송지', '받는곳'].map((h) => [T(['모델', '일련번호', h], [K, A1, '시험점'], [K, A2, '가상1호점']), `${A1}[${K}] 매장=시험점 | ${A2}[${K}] 매장=가상1호점`, LO]),
  ...['-', '없음', '미정'].map((w) => [T(['모델', '일련번호', '주소'], [K, A1, '시험점'], [K, A2, '가상1호점'], [K, A3, w]), `${A1}[${K}] 매장=시험점 | ${A2}[${K}] 매장=가상1호점 | ${A3}[${K}]`, LO]),
  [T(['모델', '일련번호', '주소'], [K, A1, '시험점'], [K, A2, '서울 가상구 시험로 34 101동 202호']), `${A1}[${K}] | ${A2}[${K}]`, LO],
  [T(['모델', '일련번호', '주소'], [K, A1, '시험점'], [K, A2, '시험동 123-4 101동 202호']), `${A1}[${K}] | ${A2}[${K}]`, LO],
]);

each('S38 입고가 칸: 금액 곁의 말을 빼고 읽고, 비고에는 금액을 안 남겨요', [
  ...[['1,550,000(VAT포함)', 1550000], ['155만5천', 1555000], ['155만 5천원', 1555000], ['약 155만', 1550000], ['1,550,000/카드', 1550000], ['155만원 부가세 별도', 1550000], ['1,550,000 (VAT 10% 별도)', 1550000], ['VAT포함 1,550,000원', 1550000], ['₩1,550,000', 1550000], ['155.5만', 1555000], ['155만5000', 1555000], ['1,550,000.00', 1550000], ['1,550,000원(155만)', 1550000], ['155만 현금', 1550000]]
    .map(([c, n]) => [T(['모델명', '일련번호', '입고가'], [N, S1, c]), `${S1}[${N}] 원가=${n}`]),
  // 어느 금액인지, 얼마인지 모르면 비우고 물어요
  ...['1.25E+06', '1,550,000/1,600,000', '1,550,000~1,600,000', '-1,550,000', '1백55만', '155만5', '155만(12개월)', '155', '1,550', '155(카드)', '백오십만', '일백오십오만원', '15500000', '카드'].map((c) => [T(['모델명', '일련번호', '입고가'], [N, S1, c]), `${S1}[${N}] ?ask`]),
  ...['미정', '-', '협의', '0', '0원', '없음', '별도', '추후 정산', '가격 협의', '무료', '확인 필요', 'X', '/'].map((c) => [T(['모델명', '일련번호', '입고가'], [N, S1, c]), `${S1}[${N}]`]),
  // 줄 글과 다른 칸에서도요
  ...['155만5천', '155만 5천원', '입고가 155만5천', '매입가 155만 5천원'].flatMap((c) => [[`${N} ${S1} ${c}`, `${S1}[${N}]`], [T([N, S1, c]), `${S1}[${N}]`], [T(['모델명', '일련번호', '공급가'], [N, S1, c]), `${S1}[${N}]`]]),
  ...['매입가 1,550,000원', '입고가: 155만', '매입 155만5천'].map((c) => [T(['모델명', '일련번호', '비고'], [N, S1, `급함 ${c}`]), `${S1}[${N}] 비고=급함`]),
]);

each('C10 · C20 · C32 번호보다 먼저 적는 말은 뒤 번호의 것이에요', [
  [`${K} 불량 ${A1} 정상 ${A2}`, `${A1}[${K}] 불량 | ${A2}[${K}]`],
  [`${K} ${A1} 불량 ${A2} 정상`, `${A1}[${K}] 불량 | ${A2}[${K}]`],
  [`${K} 정상 ${A1} 불량 ${A2}`, `${A1}[${K}] | ${A2}[${K}] 불량`],
  [`${K} 불량 ${A1} ${A2} 정상 ${A3}`, `${A1}[${K}] 불량 | ${A2}[${K}] 불량 | ${A3}[${K}]`],
  [`18프로 256 다크체리 ${A1} 노을 ${A2}`, `${A1}[18프로 256 다크체리] | ${A2}[18프로 256 노을]`],
  [`18프로 256 다크체리 ${A1} 노을 ${A2} 새벽 ${A3}`, `${A1}[18프로 256 다크체리] | ${A2}[18프로 256 노을] | ${A3}[18프로 256 새벽]`],
  [`18프로 256 ${A1} 다크체리 ${A2} 노을`, `${A1}[18프로 256] 비고=다크체리 | ${A2}[18프로 256] 비고=노을`],
  // 아는 색과 처음 보는 색을 한 줄에 섞어 적으면(실버 번호 체리 번호), 앞의 색을 말없이 물려주지 않고 물어요
  ...[`실버 ${A1} 체리 ${A2}`, `(실버) ${A1} (체리) ${A2}`, `실버/${A1}/체리/${A2}`].map((x) => [`18프로 256 ${x}`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 체리] ?ask`]),
  [`18프로 256 실버 ${A1} 체리 ${A2} 블랙 ${A3}`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 체리] ?ask | ${A3}[18프로 256 블랙]`],
  [`18프로 256 실버 ${A1} 체리 ${A2} ${A3}`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 체리] ?ask | ${A3}[18프로 256 체리] ?ask`],
  [`18프로 256 ${A1} 실버 ${A2} 체리`, `${A1}[18프로 256 실버] ?ask | ${A2}[18프로 256] 비고=체리 ?ask`],
  [`18프로 256 (실버) ${A1} (블랙) ${A2} (급함)`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 블랙] 비고=급함`],
  ...['박스없음', '추가', '가상상사', '충전기 없음'].map((w) => [`18프로 256 실버 ${A1} ${w} ${A2}`, `${A1}[18프로 256 실버] 비고=${w} | ${A2}[18프로 256 실버]`]),
  [`18프로 256 실버 ${A1} 체리 ${A2} 중고`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 체리] 비고=중고 ?ask`],
  [`18프로 256 (노을) ${A1} (체리) ${A2}`, `${A1}[18프로 256 노을] | ${A2}[18프로 256 체리]`],
  [`18프로 256 (실버) ${A1} (체리) ${A2} (중고)`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 체리] 비고=중고 ?ask`],
  [`18프로 256 (실버) ${A1} (노박) (블랙) ${A2}`, `${A1}[18프로 256 실버] 비고=노박 | ${A2}[18프로 256 블랙]`],
  [`18프로 256 체리/${A1}/블랙/${A2}/새벽/${A3}`, `${A1}[18프로 256 체리] | ${A2}[18프로 256 블랙] | ${A3}[18프로 256 새벽] ?ask`],
  // 비고 뒤에 처음 보는 색이 와도, 두 마디여도요
  [`18프로 256 실버 ${A1} 중고 체리 ${A2}`, `${A1}[18프로 256 실버] 비고=중고 | ${A2}[18프로 256 체리] ?ask`],
  [`18프로 256 실버 ${A1} 다크 체리 ${A2}`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 다크 체리] ?ask`],
  [`18프로 256 (실버) ${A1} 급함 (체리) ${A2}`, `${A1}[18프로 256 실버] 비고=급함 | ${A2}[18프로 256 체리] ?ask`],
  // 영어로 적은 처음 보는 색도요. 끝에 비고가 있으면 번호 사이의 모르는 말도 비고일 수 있어요
  [`18프로 256 CHERRY ${A1} BLACK ${A2} 노박`, `${A1}[18프로 256 CHERRY] | ${A2}[18프로 256 BLACK] 비고=노박`],
  [`18프로 256 CHERRY ${A1} SUNSET ${A2} 급함`, `${A1}[18프로 256 CHERRY] | ${A2}[18프로 256 SUNSET] 비고=급함`],
  [`18프로 256 CHERRY ${A1} BOX ${A2} BOX`, `${A1}[18프로 256 CHERRY] 비고=BOX | ${A2}[18프로 256] 비고=BOX`], [`${K} ${A1} BOX ${A2}`, `${A1}[${K}] 비고=BOX | ${A2}[${K}]`],
  // 모르는 말이 맨 끝에도 있으면 가운데 말이 색인지 비고인지 몰라서 물어요. 다음 폰의 모델을 따로 적었으면 앞 폰의 비고예요
  ...['노박', 'BOX'].map((w) => [`18프로 256 체리 ${A1} 노박 ${A2} ${w}`, `${A1}[18프로 256 체리] | ${A2}[18프로 256 노박] 비고=${w} ?ask`]), [`18프로 256 체리 ${A1} 노을 ${A2} 급함`, `${A1}[18프로 256 체리] | ${A2}[18프로 256 노을] 비고=급함`],
  [`18프로 256 체리 ${A1} 노박 ${P1} ${A2}`, `${A1}[18프로 256 체리] 비고=노박 | ${A2}[${P1}]`],
  [`18프로 256 체리 ${A1} 부천 노을 ${A2}`, `${A1}[18프로 256 체리] | ${A2}[18프로 256 부천 노을] ?ask`],
  // 쉼표 앞의 말은 앞 폰의 비고예요
  [`${K} ${A1} 부천, ${A2} 노박`, `${A1}[${K}] 비고=부천 | ${A2}[${K}] 비고=노박`], [`18프로 256 체리 ${A1} 노박, ${A2}`, `${A1}[18프로 256 체리] 비고=노박 | ${A2}[18프로 256]`],
  [`18프로 256 CHERRY ${A1} 선입금 ${A2} 급함`, `${A1}[18프로 256 CHERRY] 비고=선입금 | ${A2}[18프로 256] 비고=급함`],
  [`${K} B1 ${A1} 블랙 B2 ${A2}`, `${A1}[${K}] 비고=B1 | ${A2}[17프로 256 블랙] 비고=B2`],
  [`18프로 256 선입금 ${A1} 블랙 ${A2}`, `${A1}[18프로 256 선입금] ?ask | ${A2}[18프로 256 블랙] ?ask`],
  // 색 뒤 번호 앞에 비고나 용량을 적어도요
  [`18프로 256 실버 ${A1} 체리 중고 ${A2}`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 체리] 비고=중고 ?ask`],
  // 사람을 적은 말도 색이 아니에요. 다음 폰의 모델 이름에 손님 이름이 붙지 않아요
  ...['김가상님', '김가상 고객', '김가상 고객님', '김가상 손님'].flatMap((w) => [[`${K} ${A1} ${w} ${A2}`, `${A1}[${K}] 비고=${w} | ${A2}[${K}]`]]), [`${K}\n${A1}\n김가상님\n${A2}`, `${A1}[${K}] | ${A2}[${K}]`],
  // 두 폰의 비고가 같은 말이어도 저마다 남아요. 없는 것을 적은 말(파우치 없음)은 색이 아니에요
  [`18프로 256 실버 ${A1} 급함 체리 급함 ${A2}`, `${A1}[18프로 256 실버] 비고=급함 | ${A2}[18프로 256 체리] 비고=급함 ?ask`],
  [`18프로 256 실버 ${A1} 파우치 없음 노을 ${A2}`, `${A1}[18프로 256 실버] 비고=파우치 없음 | ${A2}[18프로 256 노을] ?ask`],
  [`18프로 256 실버 ${A1} 블랙 급함 ${A2} 노박`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 블랙] 비고=급함 노박`],
  ...[' ', ', ', '/'].map((x) => [`18프로 256 실버${x}${A1}${x}체리${x === '/' ? x : ' '}박스없음${x === '/' ? x : ' '}${A2}`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 체리] 비고=박스없음 ?ask`]),
  [`18프로 256 (노을) 박스없음 ${A1} (체리) 중고 ${A2}`, `${A1}[18프로 256 노을] 비고=박스없음 | ${A2}[18프로 256 체리] 비고=중고`],
  [`18프로 실버 512 ${A1} 체리 256 ${A2}`, `${A1}[18프로 실버 512] | ${A2}[18프로 256 체리] ?ask`],
  [`18프로 실버 512 KT ${A1} 급함 체리 256 KT ${A2}`, `${A1}[18프로 실버 512] KT 비고=급함 | ${A2}[18프로 256 체리] KT ?ask`],
  [`18프로 256 노을 ${A1} 중고 체리 ${A2}`, `${A1}[18프로 256 노을] 비고=중고 | ${A2}[18프로 256 체리]`],
  ...['박스 없음', '박스 훼손', '배터리 교체', '충전기 포함', '필름 부착', '구성품 누락', '액정 손상'].map((w) => [`18프로 256 실버 ${A1} ${w} ${A2}`, `${A1}[18프로 256 실버] 비고=${w} | ${A2}[18프로 256 실버]`]),
  // 폰에 딸린 것 · 파는 조건 · 일을 적은 흔한 말은 색이 아니에요. 한 줄에 적어도, 번호 사이에 따로 적어도요
  ...['선입금', '풀박스', '충전기', '애플케어', '선택약정', '검수중', '선물용', '정품', '개인', '확정기변', '부탁드림', '교체품'].flatMap((w) => [[`18프로 256 실버 ${A1} ${w} ${A2}`, `${A1}[18프로 256 실버] 비고=${w} | ${A2}[18프로 256 실버]`], [`18프로 256\n실버\n${A1}\n${w}\n${A2}`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 실버]`]]),
  // 끝에 비고가 붙어도 첫 색을 번호보다 먼저 적었으면 그 차례예요
  [`18프로 256 노을 ${A1} 블랙 ${A2} 선입금`, `${A1}[18프로 256 노을] | ${A2}[18프로 256 블랙] 비고=선입금`],
  [`18프로 256 ${A1} 실버 ${A2} 체리 선입금`, `${A1}[18프로 256 실버] ?ask | ${A2}[18프로 256] 비고=체리 선입금 ?ask`],
  // 번호 뒤에 비고가 끼어도 그다음 색은 뒤 번호의 것이에요
  ...[' ', '/', ' / '].flatMap((x) => ['급함', '중고', '박스없음'].map((w) => [`18프로 256 실버${x}${A1}${x}${w}${x}블랙${x}${A2}`, `${A1}[18프로 256 실버] 비고=${w} | ${A2}[18프로 256 블랙]`])),
  [`18프로 256 (실버) ${A1} 급함 (블랙) ${A2}`, `${A1}[18프로 256 실버] 비고=급함 | ${A2}[18프로 256 블랙]`],
  [`18프로 256 실버 ${A1} 급함 512 블랙 ${A2}`, `${A1}[18프로 256 실버] 비고=급함 | ${A2}[18프로 512 블랙]`],
  [`18프로 256 (노을) ${A1} (블랙) ${A2}`, `${A1}[18프로 256 노을] | ${A2}[18프로 256 블랙]`],
  // 번호와 제 색 사이를 빗금으로 나눠도요
  [`18프로 256 ${A1}/(실버)/${A2}/(블랙)`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 블랙]`],
  [`${K} ${A1}/(SKT)/${A2}/(KT)`, `${A1}[${K}] SKT | ${A2}[${K}] KT`],
  [`18프로 256 ${A1}/(노을)/${A2}/(체리)`, `${A1}[18프로 256] 비고=노을 | ${A2}[18프로 256] 비고=체리`],
  ...['실버', '체리'].map((c) => [`18프로 256 ${c}/${A1}/블랙/${A2}/노박`, `${A1}[18프로 256 ${c}] | ${A2}[18프로 256 블랙] 비고=노박`]),
  // 번호 사이에 낀 모르는 말 한 줄은 색일 수 있어서, 앞의 색을 물려주지 않고 물어요
  [`18프로 256\n실버\n${A1}\n체리\n${A2}`, `${A1}[18프로 256 실버] | ${A2}[18프로 256] ?ask`],
  [`18프로 256\n실버\n${A1}\n체리\n${A2}\n블랙\n${A3}`, `${A1}[18프로 256 실버] | ${A2}[18프로 256] ?ask | ${A3}[18프로 256 블랙]`],
  // 색을 번호 아래에 적는 글도 같아요
  [`18프로 256\n${A1}\n실버\n${A2}\n체리`, `${A1}[18프로 256 실버] | ${A2}[18프로 256] ?ask`],
  [`18프로 256\n${A1}\n체리\n${A2}\n실버`, `${A1}[18프로 256] ?ask | ${A2}[18프로 256 실버]`],
  [`18프로 256\n${A1}\n체리\n블랙\n${A2}\n실버`, `${A1}[18프로 256 블랙] | ${A2}[18프로 256 실버]`],
  // 모델을 몰아 적고 번호를 몰아 적은 글은 그대로 차례대로 봐요
  [`${N}\n${W}\n${S1}\n체리\n${S2}`, `${S1}[${N}] ?above | ${S2}[${W}] ?above`],
  ...['네', '넵', '확인', '감사합니다', '추가요', '가상1호점', '박스없음'].map((w) => [`18프로 256\n실버\n${A1}\n${w}\n${A2}`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 실버]`]),
]);

each('C11 · C32 색 · 용량 · 통신사를 번호 앞과 뒤에 나눠 적어도 제 번호에 붙어요', [
  // 용량만 번호 뒤에
  ...[' ', '/', ' / '].map((x) => [`18프로 실버${x}${A1}${x}512${x}블랙${x}${A2}${x}256`, `${A1}[18프로 실버 512] | ${A2}[18프로 블랙 256]`]),
  [`18프로 실버 ${A1} 512 개봉 블랙 ${A2} 256`, `${A1}[18프로 실버 512] 비고=개봉 | ${A2}[18프로 블랙 256]`],
  // 색만 번호 뒤에
  ...[' ', '/', ' / '].map((x) => [`18프로 512${x}${A1}${x}블랙${x}256${x}${A2}${x}화이트`, `${A1}[18프로 512 블랙] | ${A2}[18프로 256 화이트]`]),
  [`18프로 512 ${A1} (블랙) 급함 256 ${A2} (화이트)`, `${A1}[18프로 512 블랙] 비고=급함 | ${A2}[18프로 256 화이트]`],
  // 용량과 색을 번호 뒤에
  [`18프로 ${A1} 512 실버 ${A2} 256 블랙`, `${A1}[18프로 512 실버] | ${A2}[18프로 256 블랙]`],
  [`18프로 ${A1} SKT 256 화이트 ${A2} KT 512 새벽`, `${A1}[18프로 256 화이트] SKT ?ask | ${A2}[18프로 512] KT 비고=새벽 ?ask`],
  // 통신사까지 번호 앞에, 비고는 뒤에
  [`18프로 256 실버 SKT ${A1} 급함 블랙 KT ${A2}`, `${A1}[18프로 256 실버] SKT 비고=급함 | ${A2}[18프로 256 블랙] KT`],
  [`18프로/512/실버/SKT/${A1}/선입금/256/블랙/LGU+/${A2}`, `${A1}[18프로 512 실버] SKT 비고=선입금 | ${A2}[18프로 256 블랙] LG U+`],
  // 통신사와 색을 번호 뒤에, 색 · 통신사를 괄호로
  ...[`${A1}/SKT/(실버)/${A2}/KT/(블랙)`, `${A1}/실버/(SKT)/${A2}/블랙/(KT)`, `${A1} 실버 SKT ${A2} 블랙 KT`].map((x) => [`18프로 256 ${x}`, `${A1}[18프로 256 실버] SKT | ${A2}[18프로 256 블랙] KT`]),
  [`18프로 256 ${A1} 실버 KT 512 ${A2} 블랙 SKT`, `${A1}[18프로 256 실버] KT | ${A2}[18프로 512 블랙] SKT`],
  [`18프로 256 KT ${A1} 화이트 박스없음 512 SKT ${A2} 블랙`, `${A1}[18프로 256 화이트] KT 비고=박스없음 | ${A2}[18프로 512 블랙] SKT`],
  // 모델까지 폰마다 적은 줄
  [`${K} ${A1} SKT ${P1} ${A2} KT`, `${A1}[${K}] SKT | ${A2}[${P1}] KT`],
  [`SKT ${A1} ${K} KT ${A2} ${P1}`, `${A1}[${K}] SKT | ${A2}[${P1}] KT`],
]);

each('C11 한 줄에서 앞 번호의 말인지 뒤 번호의 말인지 알 수 없으면 물어요', [
  [`${A1} ${K} ${A2}`, `${A1}[] ?ask | ${A2}[${K}] ?ask`],
  [`${K} ${A1} SKT ${A2}`, `${A1}[${K}] SKT ?ask | ${A2}[${K}] ?ask`],
  [`17프로 256 ${A1} 실버 ${A2} 블랙 ${A3}`, `${A1}[17프로 256] ?ask | ${A2}[17프로 256 실버] ?ask | ${A3}[17프로 256 블랙] ?ask`],
  [`${K} ${A1} 블랙 ${A2} 화이트`, `${A1}[${K}] ?ask | ${A2}[17프로 256 블랙 화이트] ?ask`],
  [`${K} ${A1} (블랙) ${A2}`, `${A1}[17프로 256 실버 블랙] ?ask | ${A2}[${K}] ?ask`],
  [`17프로 256 (실버) ${A1} (블랙), ${A2}`, `${A1}[17프로 256 실버 블랙] ?ask | ${A2}[${K}] ?ask`],
  // 끊는 자리나 괄호로 알 수 있으면 안 물어요
  ...[`${A1} 실버, ${A2}`, `${A1} 실버 / ${A2}`, `${A1} (실버) ${A2}`].map((x) => [`17프로 256 ${x}`, `${A1}[${K}] | ${A2}[17프로 256]`]),
  ...[`${A1}, 실버 ${A2}`, `${A1} / 실버 ${A2}`].map((x) => [`17프로 256 ${x}`, `${A1}[17프로 256] | ${A2}[${K}]`]),
  // 한 번호에 모델이나 색이 떨어져서 두 번 붙으면 두 폰의 말이 섞인 거예요
  [`${A1} 17 에어 256 화이트 16프로 화이트 ${A2} 512 ${A3} 18프로 512 블랙`, `${A1}[17 에어 256 화이트 16프로] ?ask | ${A2}[17 에어 화이트 16프로 512] ?above | ${A3}[18프로 512 블랙]`],
  [`18프로 화이트 ${A1} 17 에어 ${A2} 화이트 17 에어 실버 ${A3}`, `${A1}[18프로 화이트] | ${A2}[17 에어] | ${A3}[화이트 17 에어 실버] ?ask`],
  [`18프로 256 실버 512 ${A1} 블랙 256 ${A2}`, `${A1}[18프로 256 실버 512] ?ask | ${A2}[18프로 블랙 256]`],
  [`17프로 256 실버 5G ${A1} 16프로 256 블랙 5G ${A2}`, `${A1}[17프로 256 실버 5G] | ${A2}[16프로 256 블랙 5G]`],
  // 번호 앞과 뒤에 적은 색이나 용량이 서로 달라도 물어요
  [`${K} ${A1} 블랙`, `${A1}[17프로 256 실버 블랙] ?ask`], [`17프로 256 ${A1} 512`, `${A1}[17프로 256 512] ?ask`],
  [`${K} ${A1} ${A2} 블랙`, `${A1}[17프로 256 실버 블랙] ?ask | ${A2}[17프로 256 실버 블랙] ?ask`],
  [`${N} 234567 실버`, `0234567[S26 울트라 256 블랙 실버] ?zero,ask`],
  // 끝에 비고만 적은 글의 비고로는 앞뒤를 정하지 않아요
  [`18프로 256 ${A1} 실버 급함 ${A2} 급함`, `${A1}[18프로 256 실버] 비고=급함 ?ask | ${A2}[18프로 256] 비고=급함 ?ask`],
  [`${K} ${A1} 실버`, `${A1}[${K}]`], ...['256', '256GB', '256기가'].map((x) => [`${K} ${A1} ${x}`, `${A1}[${K}]`]), [`17프로 1TB 실버 ${A1} 1테라`, `${A1}[17프로 1TB 실버]`],
  // 폰마다 끊어 적었는데 앞 폰은 번호 앞에, 뒤 폰은 번호 뒤에 적은 줄도요
  ...[', ', ' / '].map((x) => [`17프로 256 실버 ${A1}${x}${A2} 16프로 256 실버`, `${A1}[17프로 256 실버 16프로] ?ask | ${A2}[17프로 256 실버 16프로] ?ask`]),
  [`${K} 불량 ${A1}, ${A2} 정상`, `${A1}[${K}] 불량 ?ask | ${A2}[${K}] 불량 ?ask`],
  // 용량을 두 번 적어도 위의 모델을 잃지 않아요
  [`18프로 ${A1} 256 실버 / 512 화이트 ${A2} / ${A3} 화이트 512`, `${A1}[18프로 256 실버] | ${A2}[18프로 512 화이트] | ${A3}[18프로 512 화이트]`],
  [`18프로 ${A1} 256 실버 / 512 화이트 ${A2} / ${A3} 화이트 256`, `${A1}[18프로 256 실버] | ${A2}[18프로 512 화이트 256] ?ask | ${A3}[18프로 512 화이트 256] ?ask`],
  [`17프로 256 실버 ${A1}, ${A2} 17프로 256 실버`, `${A1}[17프로 256 실버 17프로] | ${A2}[17프로 256 실버 17프로]`],
]);

each('C11 두 폰의 말 사이를 끊어 적었으면 거기서 갈라요', [
  // 색/번호 색/번호 · 번호/색 번호/색처럼 짝을 빗금으로 이은 것은 두 폰 사이가 아니에요
  [`18프로 256 실버/${A1} 블랙/${A2}`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 블랙]`], [`18프로 256 ${A1}/실버 ${A2}/블랙`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 블랙]`],
  // 비고 여럿을 쉼표로 이은 것도요
  [`18프로 256 실버 ${A1} 급함, 중고, 블랙 ${A2}`, `${A1}[18프로 256 실버] 비고=급함 중고 | ${A2}[18프로 256 블랙]`],
  [`18프로 ${A1} 256 실버 / 512 화이트 ${A2} 급함 / ${A3} 256 블랙`, `${A1}[18프로 256 실버] | ${A2}[18프로 512 화이트] 비고=급함 | ${A3}[18프로 256 블랙]`],
  [`17프로 실버 ${A1} SKT 가상1호점, 16프로 블랙 가상2호점 ${A2} KT, ${A3} LGU+ 17프로 화이트 가상1호점`, `${A1}[17프로 실버] SKT 매장=가상1호점 | ${A2}[16프로 블랙] KT 매장=가상2호점 | ${A3}[17프로 화이트] LG U+ 매장=가상1호점`, { places: ['가상1호점', '가상2호점'] }],
  // 불량 · 매장도 맨 앞에 적었으면 뒤 번호의 것이에요
  [`(정상) ${K} ${A1} (불량) 17프로 256 블랙 ${A2}`, `${A1}[${K}] | ${A2}[17프로 256 블랙] 불량`],
  [`${K} 불량 ${A1} 급함 정상 블랙 ${A2}`, `${A1}[${K}] 불량 비고=급함 | ${A2}[17프로 256 블랙]`],
]);

each('같은 용량 · 색을 두 번 적어도 이름에는 한 번만이고, 그 사이의 말을 잃지 않아요', [
  [`17프로 256 ${A1} 256 실버`, `${A1}[${K}]`], [`17프로 실버 256 ${A1} 실버`, `${A1}[17프로 실버 256]`], [`17프로 256GB 실버 ${A1} 256`, `${A1}[17프로 256GB 실버]`],
  [`17프로 256 실버 17프로 ${A1}`, `${A1}[${K} 17프로]`],
  [T(['모델', '용량', '색상', '일련번호'], [K, '256', '실버', A1], ['17프로 512', '512GB', '블랙', A2]), `${A1}[${K}] | ${A2}[17프로 512 블랙]`],
]);

each('C7 · C9 번호를 못 읽은 줄은 같은 모델이 다른 줄에 있어도 알려요', [
  [`${K} QW3RT-5YU8P\n${K} ${A2}`, `${A2}[${K}] | !1:length`],
  [`${N} 123 4567\n${N} ${S2}`, `${S2}[${N}] | !1:length`],
  [`${N}\n101-1234567\n${S2}`, `${S2}[${N}] | !2:length`],
  [`${N}\nS1234567\n${S2}`, `${S2}[${N}] | !2:length`],
  ...['1234 567', '123-4567', 'QW3RT 5YU8', 'QW3RT.5YU8P', 'QW3-RT5-YU8P', 'S123456'].flatMap((x) => [[`${N}\n${x}\n${S2}`, `${S2}[${N}] | !2:length`], [`${N} ${x}\n${N} ${S2}`, `${S2}[${N}] | !1:length`]]),
  // 글에 읽은 번호가 하나도 없어도요. 번호 앞뒤에 다른 글자를 붙여 쓴 것도요
  ...['1234567x', 'S1234567', '101-1234567', '1234567g'].map((x) => [`${N}\n${x}`, '!2:length']), ...['QW3RT-5YU8P', 'okQW3RT5YU8P', 'QW3RT5YU8PIMEI', 'QW3RT5YU8P1번', '3시QW3RT5YU8P7'].map((x) => [`${K}\n${x}`, '!2:length']),
  // 지운 숫자가 번호 모양이어도요
  [`${N} 02 1234567\n${N} ${S2}`, `${S2}[${N}] | !1:length`], [`${N} 공시 1234500\n${N} ${S2}`, `${S2}[${N}] | !1:length`], [`${N}\n정산 1234500\n${S2}`, `${S2}[${N}] | !2:length`],
  [`${N}\nIMEI 1234567`, '!2:length'], [`${N}\n031 1234567\n${S2}`, `${S2}[${N}] | !2:length`],
  // 폰의 번호가 아닌 것이 분명한 말은 알리지 않아요
  ...['출고가 1550000', '155만원', '1,550,000원', '010-1234-5678', '12/24 입고', '주문번호 1234567', '3대', '배터리효율 87', '송장 1234-5678-9012', '5G 요금제', '케이스 포함', 'A/S 문의는 1588-0000'].map((x) => [`${N}\n${x}\n${S2}`, `${S2}[${N}]`]),
]);

each('C12 모델 이름표 묶음과 번호 사이에 빈 줄이 있어도 통신사 · 거래처가 그 번호에 붙어요', [
  [`모델명: ${K}\n통신사: SKT\n거래처: 가상거래처\n\n${A1}\n${A2}`, `${A1}[${K}] SKT 거래처=가상거래처 | ${A2}[${K}] SKT 거래처=가상거래처`],
  [`모델명: ${K}\n통신사: SKT\n\n일련번호: ${A1}`, `${A1}[${K}] SKT`],
  [`모델명: ${K}\n통신사: SKT\n\n일련번호: ${A1}\n\n모델명: ${B1}\n일련번호: ${A2}`, `${A1}[${K}] SKT | ${A2}[${B1}]`],
  [`모델명: ${K}\n통신사: SKT\n${B1} ${A1}`, `${A1}[${B1}] SKT | !1:none`],
  // 폰이 끝난 묶음 아래의 이름표는 다음 폰의 것이에요
  [`모델명: ${K}\n일련번호: ${A1}\n\n통신사: KT\n${B1} ${A2}`, `${A1}[${K}] | ${A2}[${B1}] KT`],
], { suppliers: ['가상거래처'] });

each('C3 줄표가 든 주민번호 모양은 태어난 해와 뒷자리가 안 맞아도 번호로 세지 않아요', [
  ...['900101 - 3234567', '900101-3234567', '150101-1234567'].flatMap((r) => [[`${N} ${S1} ${r}`, `${S1}[${N}]`], [`${N}\n${S1}\n${r}`, `${S1}[${N}]`]]),
]);

each('C19 괄호 속의 차례 · 대수는 세대 숫자가 아니에요', [
  [`(12) 아이폰 256 블랙 ${A1}`, `${A1}[아이폰 256 블랙]`], [`아이폰 프로 256 실버(12)\n${A1}`, `${A1}[아이폰 프로 256 실버]`],
]);

each('C11 번호 바로 뒤의 괄호는 그 번호의 것, 괄호 다음 말은 뒤 번호의 것이에요', [
  [`17프로 256 ${A1} (블랙) 실버 ${A2}`, `${A1}[17프로 256 블랙] | ${A2}[17프로 256 실버]`], [`17프로 256 ${A1} (블랙) 512 화이트 ${A2}`, `${A1}[17프로 256 블랙] | ${A2}[17프로 512 화이트]`],
]);

each('C11 색을 비고와 함께 적어도 그 색은 뒤이은 번호까지 이어져요', [
  [`${K} ${A1} (KT), 블랙 급함 ${A2}(SKT) ${A3} (SKT)`, `${A1}[${K}] KT | ${A2}[17프로 256 블랙] SKT 비고=급함 | ${A3}[17프로 256 블랙] SKT`],
  // 처음 보는 색이면 그 뒤의 번호가 앞 폰의 색을 말없이 물려받지 않아요(비워요)
  [`18프로 256 실버 ${A1} 체리 ${A2}(KT) ${A3}(KT)`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 체리] KT ?ask | ${A3}[18프로 256] KT`],
  [`18프로 256 실버 ${A1} 체리 ${A2} 노을 ${A3}`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 체리] ?ask | ${A3}[18프로 256 노을] ?ask`],
  [`18프로 256 실버 ${A1} 노을 512 ${A2}(KT) ${A3}(KT)`, `${A1}[18프로 256 실버] | ${A2}[18프로 512 노을] KT ?ask | ${A3}[18프로 512] KT`],
  [`18프로 512 실버 - ${A1} (KT) / 256 블랙 선입금 - ${A2} (KT) ${A3} (SKT)`, `${A1}[18프로 512 실버] KT | ${A2}[18프로 256 블랙] KT 비고=선입금 | ${A3}[18프로 256 블랙] SKT`],
]);

each('C11 번호 사이의 괄호는 한 덩이라, 그 속의 쉼표에서 가르지도 말을 빼 가지도 않아요', [
  [`${A1} (${K}, SKT) ${A2} (17 에어 256 블랙, KT)`, `${A1}[${K}] SKT | ${A2}[17 에어 256 블랙] KT`],
  [`17프로 256 ${A1} (실버, 급함) ${A2} (블랙, 노박)`, `${A1}[${K}] 비고=급함 | ${A2}[17프로 256 블랙] 비고=노박`],
  [`17프로 256 ${A1} 실버 (급함, 노박) ${A2} 블랙 (중고, 풀박)`, `${A1}[${K}] 비고=급함 노박 | ${A2}[17프로 256 블랙] 비고=중고 풀박`],
  [`17프로 256 실버 (급함, 노박) ${A1} 블랙 (중고, 풀박) ${A2}`, `${A1}[${K}] 비고=급함 노박 | ${A2}[17프로 256 블랙] 비고=중고 풀박`],
  [`${K} ${A1} (급함/노박) 17 에어 256 블랙 ${A2}`, `${A1}[${K}] 비고=급함 노박 | ${A2}[17 에어 256 블랙]`],
  [`${K} ${A1} (노박) ${A2}`, `${A1}[${K}] 비고=노박 | ${A2}[${K}]`], [`${K} ${A1} (급함, 노박) ${A2}`, `${A1}[${K}] 비고=급함 노박 | ${A2}[${K}]`],
  [`18프로 256 노을 ${A1} (노박) ${A2}`, `${A1}[18프로 256 노을] 비고=노박 | ${A2}[18프로 256]`],
  // 이어 적은 번호 뒤의 (불량)은 바로 앞 번호 하나의 것이에요. 앞의 성한 폰까지 불량으로 적지 않아요
  ...[`${K} ${A1}, ${A2}(불량)`, `${K}\n${A1} ${A2} (불량)`, `${A1}, ${A2}(불량) ${K}`].map((text) => [text, `${A1}[${K}] | ${A2}[${K}] 불량`]),
  // 괄호가 없거나, 괄호라도 통신사 · 비고면 이어 적은 번호 모두예요
  [`${K} ${A1} ${A2} 불량`, `${A1}[${K}] 불량 | ${A2}[${K}] 불량`], [`${K} ${A1}, ${A2} (SKT, 급함)`, `${A1}[${K}] SKT 비고=급함 | ${A2}[${K}] SKT 비고=급함`],
  // 괄호를 번호 앞에 적는 글이면 괄호째 뒤 번호의 것이에요
  [`17프로 256 (실버, SKT) ${A1} (체리, KT) ${A2}`, `${A1}[${K}] SKT | ${A2}[17프로 256 체리] KT ?ask`],
  [`17프로 256 (실버) ${A1} (급함, 체리) ${A2}`, `${A1}[${K}] | ${A2}[17프로 256 체리] 비고=급함 ?ask`], [`17프로 256 (실버) ${A1} (블랙, KT) ${A2}`, `${A1}[${K}] | ${A2}[17프로 256 블랙] KT`],
  [`18프로 (256) ${A1} 블랙 (512) ${A2} 화이트 (512, 노박) ${A3} 실버`, `${A1}[18프로 256 블랙] | ${A2}[18프로 512 화이트] | ${A3}[18프로 512 실버] 비고=노박`],
  // 번호까지 괄호 속에 있으면 묶어 적은 것일 뿐이에요
  [`${K}(${A1}(SKT 노박) / ${A2} (KT, 급함))`, `${A1}[${K}] SKT 비고=노박 | ${A2}[${K}] KT 비고=급함`],
  [`${K}(${A1}(노박, 불량) ${A2}) 블랙(${A3}(급함))`, `${A1}[${K}] 불량 비고=노박 | ${A2}[${K}] | ${A3}[17프로 256 블랙] 비고=급함`],
  [`(${K} ${A1}, 17 에어 256 블랙 ${A2})`, `${A1}[${K}] | ${A2}[17 에어 256 블랙]`], [`(${A1} ${K}, 17 에어 256 블랙 ${A2})`, `${A1}[${K}] | ${A2}[17 에어 256 블랙]`], [`(${K} ${A1} 급함, 17 에어 256 블랙 ${A2} 노박)`, `${A1}[${K}] 비고=급함 | ${A2}[17 에어 256 블랙] 비고=노박`],
]);

each('C20 모델과 색 사이의 ㅋㅋ · ㅠㅠ는 이름에 빈칸도 안 남겨요', [
  [`S26 울트라 256 ㅋㅋ 블랙 ${S1}`, `${S1}[${N}]`], [`17프로 256 ㅠㅠ\n실버 ${A1}`, `${A1}[${K}]`], [`${K} ㅋㅋ ${A1} 급함 ${A2}`, `${A1}[${K}] 비고=급함 | ${A2}[${K}]`],
]);

each('C15 · C20 두 낱말로 된 색 이름과 처음 보는 색 이름을 번호 사이에 한 줄로 적어도 그 폰의 색이에요', [
  [`S24 256 마블 그레이\n${S1}\n오닉스 블랙\n${S2}`, `${S1}[S24 256 마블 그레이] | ${S2}[S24 256 오닉스 블랙]`],
  [`S24 256 오닉스블랙\n${S1}\n마블그레이\n${S2}`, `${S1}[S24 256 오닉스블랙] | ${S2}[S24 256 마블그레이]`],
  [`S24 256 오닉스블랙 ${S1}\n마블그레이 ${S2}`, `${S1}[S24 256 오닉스블랙] | ${S2}[S24 256 마블그레이] ?above`],
  [`S24 256\n앰버옐로우\n${S1}\n코발트바이올렛\n${S2}`, `${S1}[S24 256 앰버옐로우] | ${S2}[S24 256 코발트바이올렛]`],
  [`A56 256 어썸 올리브 ${S1}\nA56 256 어썸 레몬 ${S2}`, `${S1}[A56 256 어썸 올리브] | ${S2}[A56 256 어썸 레몬]`],
  ...['차콜', '샴페인', '라일락', '코퍼', '샌드스톤오렌지', '제이드그린', '사파이어블루', '미스틱브론즈', '아우라글로우', '프리즘화이트', '메탈릭실버', '다크블루',
    'CORALRED', 'ICEBLUE', 'PEACH', 'SPACEBLACK', 'CLOUD WHITE', 'BLUESHADOW'].map((c) => [`${N}\n${S1}\n${c}\n${S2}`, `${S1}[${N}] | ${S2}[S26 울트라 256 ${c}]`]),
  // 색으로 끝나도 딸린 물건 · 상호 · 사람 이름이면 폰의 색이 아니에요
  [`${N} ${S1} 김그린 010-1234-5678`, `${S1}[${N}]`],
  ...['케이스블랙', '투명케이스화이트', '급함', '가상통신'].map((w) => [`${N}\n${S1}\n${w}\n${S2}`, `${S1}[${N}] | ${S2}[${N}]`]),
]);

each('C15 · C32 번호 사이에 모르는 말이 한 줄 끼면 처음 보는 색일 수 있어서, 말없이 앞 폰의 색으로 넣지 않아요', [
  // 모델 줄에 색이 있으면 비고일 수도 있어서 그 색을 두고 물어요
  ...['다크체리', '다크 체리', '부천'].map((c) => [`18프로 256 실버\n${A1}\n${c}\n${A2}\n${A3}`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 실버] ?above | ${A3}[18프로 256 실버] ?above`]),
  // 그 아래에 아는 색을 다시 적으면 그 색이에요
  [`18프로 256 실버\n${A1}\n다크체리\n${A2}\n블랙\n${A3}`, `${A1}[18프로 256 실버] | ${A2}[18프로 256 실버] ?above | ${A3}[18프로 256 블랙]`],
  // 색을 한 줄씩 적는 글이면 두 마디여도 색이에요
  [`18프로 256\n실버\n${A1}\n다크 체리\n${A2}`, `${A1}[18프로 256 실버] | ${A2}[18프로 256] ?ask`],
  // 처음 보는 색을 모델 줄에 적었어도 아래에 적은 색이 그 폰의 색이에요
  [`18프로 256 다크 체리\n${A1}\n실버\n${A2}`, `${A1}[18프로 256 다크 체리] | ${A2}[18프로 256 실버]`],
  [`18프로 256 다크체리 ${A1}\n실버 ${A2}`, `${A1}[18프로 256 다크체리] | ${A2}[18프로 256 실버] ?above`],
  // 흔히 끼는 말은 묻지 않아요
  ...['네', '확인', '박스없음', '박스 훼손', '가상1호점', '상태 좋음', '김가상님', '감사합니다', '배송완료', '도착함', '본사', '월요일', '다음주', '매장수령', '퀵으로 보냈습니다', '택배로', '법인건', '첫번째', '여기까지', '기기변경']
    .flatMap((w) => [[`${K}\n${A1}\n${w}\n${A2}`, `${A1}[${K}] | ${A2}[${K}]`], [`17프로 256\n실버\n${A1}\n${w}\n${A2}`, `${A1}[${K}] | ${A2}[${K}]`]]),
]);

each('C19 색마다 대수를 적은 요약 아래에 번호를 몰아 적으면 차례로 짝짓고, 대수가 안 맞으면 색을 비우고 물어요', [
  ...['S26 울트라 256 블랙 2대, 화이트 1대', 'S26 울트라 256 블랙 2대 / 화이트 1대', 'S26 울트라 256\n블랙 2대\n화이트 1대']
    .map((head) => [`${head}\n${S1}\n${S2}\n${S3}`, `${S1}[${N}] ?above | ${S2}[${N}] ?above | ${S3}[${W}] ?above`]),
  [`S26 울트라 256\n블랙\n화이트\n${S1}\n${S2}`, `${S1}[${N}] ?above | ${S2}[${W}] ?above`],
  ...['S26 울트라 256 블랙 2대, 화이트 2대', 'S26 울트라 256\n블랙 2대\n화이트 2대', 'S26 울트라 256\n블랙\n화이트']
    .map((head) => [`${head}\n${S1}\n${S2}\n${S3}`, [S1, S2, S3].map((n) => `${n}[S26 울트라 256] ?ask`).join(' | ')]),
  // 용량마다 적은 요약도 같아요
  ...['S26 울트라 블랙 256 2대, 512 1대', 'S26 울트라 블랙\n256 2대\n512 1대'].map((head) => [`${head}\n${S1}\n${S2}\n${S3}`, `${S1}[S26 울트라 블랙 256] ?above | ${S2}[S26 울트라 블랙 256] ?above | ${S3}[S26 울트라 블랙 512] ?above`]),
  ...['S26 울트라 256 블랙 2대, 512 화이트 1대', 'S26 울트라\n256 블랙 2대\n512 화이트 1대'].map((head) => [`${head}\n${S1}\n${S2}\n${S3}`, `${S1}[${N}] ?above | ${S2}[${N}] ?above | ${S3}[S26 울트라 512 화이트] ?above`]),
  [`S26 울트라 블랙\n256\n512\n${S1}\n${S2}\n${S3}`, [S1, S2, S3].map((n) => `${n}[S26 울트라 블랙] ?ask`).join(' | ')],
  // 모델이 다르면 어느 모델인지도 몰라서 비워요
  [`S26 울트라 256 블랙\nS26 512 화이트\n${S1}\n${S2}\n${S3}`, [S1, S2, S3].map((n) => `${n}[]`).join(' | ')],
  // 같은 모델을 색마다 한 줄씩 적은 글도 대수가 안 맞으면 색만 비워요
  [`S26 울트라 256 블랙\nS26 울트라 256 화이트\n${S1}\n${S2}\n${S3}`, [S1, S2, S3].map((n) => `${n}[S26 울트라 256] ?ask`).join(' | ')],
  // 용량과 색을 한 줄씩 적은 글은 그대로 한 폰의 것이에요
  [`S26 울트라\n256\n블랙\n${S1}\n화이트\n${S2}`, `${S1}[${N}] | ${S2}[${W}]`],
]);

each('S9 통신사 · 색을 칸 이름으로 적은 번호 칸은 00으로 끝나도 금액인지 묻지 않아요', [
  [T(['모델명', 'SKT'], ['S26 울트라 256', '7654300']), '7654300[S26 울트라 256] SKT'],
  [T(['모델명', 'SKT', 'KT'], ['S26 울트라 256', '7654300', '1112800']), '7654300[S26 울트라 256] SKT | 1112800[S26 울트라 256] KT'],
]);

test('긴 빈칸 · 큰 시트 · 이름표만 되풀이한 글도 금방 읽어요', () => {
  const cost = (f) => { const t0 = process.cpuUsage(); f(); const { user, system } = process.cpuUsage(t0); return Math.round((user + system) / 1000); };
  const long = (n) => `가${' '.repeat(n)}나`, sheet = T(['NO', '거래처', '모델명', '용량', '색상', '일련번호', '통신사', '입고가'], ...Array.from({ length: 5000 }, (_, i) => [i + 1, '시험통신', 'S26 울트라', '256', '블랙', 1000001 + i, 'SKT', '1,550,000']));
  P.readStock(sheet.slice(0, 2000)); // 처음 한 번은 느려요
  for (const [what, f, most] of [
    ['재고 글의 빈칸', () => P.readStock(long(100000)), 1000], ['번호 칸의 빈칸', () => P.numbersIn(long(50000)), 1000], ['손님 글의 빈칸', () => P.splitCustomer(long(19000)), 1000],
    ['이름표만 되풀이한 손님 글', () => P.splitCustomer('이름:'.repeat(6600)), 1000], ['여덟 칸 시트 5,000줄', () => P.readStock(sheet), 3000],
    ['번호마다 취소 줄', () => P.readStock(Array.from({ length: 10000 }, (_, i) => `${1000001 + i}\n취소`).join('\n')), 1500], ['색 줄만 이만 개', () => P.readStock('블랙\n'.repeat(20000)), 1000],
    ['택배 말만 되풀이한 줄', () => P.readStock(`로젠 ${'2박스 NO. '.repeat(10000)}김가상`), 1000], ['운송장만 이만 줄', () => P.readStock(`로젠\n${'1234-5678-9012\n'.repeat(20000)}`), 1000], ['운송장 번호 사천 개 한 줄', () => P.readStock('송장번호 김가상 123456789012 '.repeat(4000)), 1000],
  ]) {
    let ms = cost(f);
    for (let again = 2; again && ms >= most; again -= 1) ms = cost(f); // 시험하는 컴퓨터가 잠깐 바빴던 것이면 다시 재면 빨라요
    assert.ok(ms < most, `${what}: ${ms}ms`);
  }
  assert.equal(say(P.readStock(`${N}${' '.repeat(40)}${S1}\t${' '.repeat(40)}\t급함`)), say(P.readStock(`${N} ${S1}\t\t급함`)));
});

each('줄표로 끊어 적은 일련번호는 말없이 빠지지 않고 못 읽은 줄이 돼요. 제품 코드 · 모델 말은 그대로예요', [
  [`${P1} GPTEST-0001`, '!1:length'],
  ['17프로 256 실버\nGPTEST-0001', '!2:length'],
  [`${K} ${A2}\n${K} GPTEST-0002`, `${A2}[${K}] | !2:length`],
  [`${K} ${A2} 충전기 EP-T4511XBK`, `${A2}[${K}] 비고=충전기 EP-T4511XBK`],
  ['충전기 EP-T4511XBK', '없음'],
  [`S26-256-BLUE ${S1}`, `${S1}[S26-256-BLUE]`],
  [`IPHONE-17PM 256 실버 ${A2}`, `${A2}[IPHONE-17PM 256 실버]`],
]);

each('비고의 매입 날짜는 입고가가 아니에요. 금액은 지금처럼 비고에 안 남아요', [
  [`모델\t일련번호\t비고\nS26 256 블랙\t${S1}\t매입 12.23`, `${S1}[S26 256 블랙] 비고=매입 12.23`],
  [`모델\t일련번호\t비고\nS26 256 블랙\t${S1}\t매입 2026-12-23`, `${S1}[S26 256 블랙] 비고=매입 2026-12-23`],
  [`모델\t일련번호\t비고\nS26 256 블랙\t${S1}\t매입 2026.12.23 택배`, `${S1}[S26 256 블랙] 비고=매입 2026.12.23 택배`],
  [`모델\t일련번호\t비고\nS26 256 블랙\t${S1}\t매입 26.12.23`, `${S1}[S26 256 블랙] 비고=매입 26.12.23`],
  [`모델\t일련번호\t비고\nS26 256 블랙\t${S1}\t매입 12.5만`, `${S1}[S26 256 블랙]`],
  [`모델\t일련번호\t비고\nS26 256 블랙\t${S1}\t매입 1.170.000`, `${S1}[S26 256 블랙]`],
  [`모델\t일련번호\t비고\nS26 256 블랙\t${S1}\t매입 950.000`, `${S1}[S26 256 블랙]`],
  [`모델\t일련번호\t비고\nS26 256 블랙\t${S1}\t원가 11.5`, `${S1}[S26 256 블랙]`],
]);

each('상태 A · 외관 S의 한 글자는 모델 이름이 아니라 비고예요', [
  [`${K} ${A2} 상태 A`, `${A2}[${K}] 비고=상태 A`],
  [`${K} ${A2} 외관 S`, `${A2}[${K}] 비고=외관 S`],
  [`상태 A ${K} ${A2}`, `${A2}[${K}] 비고=상태 A`],
  [`갤럭시 A 17 LTE 블랙 ${S1}`, `${S1}[갤럭시 A 17 LTE 블랙]`],
  [`갤럭시 S 26 울트라 256 블랙 ${S1}`, `${S1}[갤럭시 S 26 울트라 256 블랙]`],
]);

test('splitCustomer: 폰 이름과 배터리 숫자는 주소가 아니에요', () => {
  const addr = (t) => cust(t).values.addr;
  for (const t of ['김가상 010-1234-5678 갤럭시 S26 배터리 98', '김가상 010-1234-5678 반납 갤럭시 S22 256 배터리 85', '갤럭시 폴드7 화면 3 김가상 010-1234-5678', '김가상 010-1234-5678 서울 가상구 배터리 98']) assert.equal(addr(t), undefined, t);
  assert.equal(addr('김가상 010-1234-5678 서울시 가상구 가상로 98'), '서울시 가상구 가상로 98');
  assert.equal(addr('김가상 010-1234-5678 가상시 시험면 가상리 98'), '가상시 시험면 가상리 98');
});

test('S52 비고에 줄여 적은 원가(원가 95 · 단가 117 · 원가 백십만)도 비고에 남기지 않아요: 직원 화면에 보여요', () => {
  const note = (said) => [`17프로 256 실버 ${A1} ${said}`, `17프로 256 실버\t${A1}\t${said}`, `모델명\t일련번호\t비고\n17프로 256 실버\t${A1}\t${said}`].map((t) => P.readStock(t).rows.map((u) => [u.number, u.note]));
  for (const said of ['원가 95 급함', '원가95 급함', '급함 원가 95', '입고가 117 급함', '입고가: 117 급함', '단가 95, 급함', '매입가 98.5 급함', '공급가 95 급함', '도매가 95원 급함', '매입 117 급함', '원가 백십만 급함', '원가 백십오만원 급함']) {
    const [chat, cells, sheet] = note(said);
    for (const got of [chat, sheet]) assert.deepEqual(got, [[A1, '급함']], said);
    assert.ok(cells.length === 1 && /급함/.test(cells[0][1]) && !/\d|백/.test(cells[0][1]), `${said} → ${cells}`);
  }
  // 금액이 아닌 숫자(날짜 · 대수 · 비율 · 용량)는 그대로 둬요
  for (const said of ['원가 12월 확정', '단가 10% 인하', '입고가 12/20 확인', '매입 12/20', '단가 3대 같음', '매입 천안점']) {
    assert.deepEqual(P.readStock(`모델명\t일련번호\t비고\n17프로 256 실버\t${A1}\t${said}`).rows.map((u) => u.note), [said], said);
  }
});

test('noteCell: 표의 비고 칸에서 온 글이 따로 있어요. 줄에 덧붙인 말이나 다른 칸에서 비고로 온 말은 아니고, 빈 비고 칸에는 이 칸이 없어요', () => {
  const rows = text => P.readStock(text).rows.map(r => [r.number, r.note, r.noteCell]);
  assert.deepEqual(rows('모델명\t일련번호\t비고\nUIP17PR-256 실버\tGPTEST0001\t박스 찌그러짐\nUIP17PR-256 실버\tGPTEST0002\t\nUIP17PR-256 실버\tGPTEST0003\t-'),
    [['GPTEST0001', '박스 찌그러짐', '박스 찌그러짐'], ['GPTEST0002', '', undefined], ['GPTEST0003', '', undefined]]);
  assert.deepEqual(rows('모델명,일련번호,메모\nUIP17PR-256 실버,GPTEST0001,박스 교체함'), [['GPTEST0001', '박스 교체함', '박스 교체함']]);
  assert.deepEqual(rows('UIP17PR-256 실버 GPTEST0001 박스 찌그러짐'), [['GPTEST0001', '박스 찌그러짐', undefined]]);
  assert.deepEqual(rows('모델명\t일련번호\t통신사\t비고\nUIP17PR-256 실버\tGPTEST0001\t알뜰\t급함'), [['GPTEST0001', '급함 알뜰', '급함']]);
  // 비고에서 뺀 입고가는 여기에도 없어요(직원 화면)
  assert.deepEqual(rows('모델명\t일련번호\t비고\nUIP17PR-256 실버\tGPTEST0001\t급함 원가 95'), [['GPTEST0001', '급함', '급함']]);
  // 같은 번호가 표에 두 번이면 먼저 적힌 비고이고, 비어 있던 것은 뒤의 것이에요
  assert.deepEqual(rows('모델명\t일련번호\t비고\nUIP17PR-256 실버\tGPTEST0001\t\nUIP17PR-256 실버\tGPTEST0001\t박스 교체함'), [['GPTEST0001', '박스 교체함', '박스 교체함']]);
  assert.ok(!('noteCell' in P.readStock('UIP17PR-256 실버 GPTEST0001 급함').rows[0]));
});

test('huesIn: 비고 · 모델 글에서 색을 적힌 그대로 골라요. 두 낱말인 색은 하나예요', () => {
  for (const [text, hues, rest] of [
    ['딥블루', ['딥블루'], []], ['실버 딥 블루 번', ['실버', '딥 블루'], ['번']], ['코스믹 오렌지 아님', ['코스믹 오렌지'], ['아님']], ['메탈릭실버', ['메탈릭실버'], []], ['deep blue', ['deep blue'], []],
    ['17프로256실버', ['실버'], ['17', '프로', '256']], ['UIP17PR-256 SILVER', ['SILVER'], ['UIP17PR-256']], ['블루투스 안됨', [], ['블루투스', '안됨']], ['17프로 256 새벽빛', [], ['17', '프로', '256', '새벽빛']], ['', [], []],
  ]) assert.deepEqual(P.huesIn(text), { hues, rest }, text);
});

test('S56 비고에 다르게 적은 원가(사입가 · 구매가 · 납품단가 · 매입액 · 도매 · 입고가변경 · 원가조정)도 비고에 남기지 않아요: 직원 화면에 보여요', () => {
  const notes = (said) => [`모델명\t일련번호\t비고\nS26 울트라 256 블랙\tQW3RT5YU8P\t${said}`, `S26 울트라 256 블랙 QW3RT5YU8P ${said}`, `S26 울트라 256 블랙\nQW3RT5YU8P\n${said}`]
    .map((text) => { const r = P.readStock(text); return [r.rows[0].number, r.rows[0].note, r.bad.map((b) => b.text || '').join()]; });
  for (const word of ['사입가', '사입 가격', '사입', '구매가', '구매단가', '구매금액', '구입가', '납품가', '납품단가', '매입액', '매입단가', '매입금액', '매입가', '입고단가', '입고금액', '입고가격', '입고원가', '도매', '도매단가', '입고가변경', '입고가 정정', '매입가조정', '단가변경', '단가 조정', '원가조정', '원가변경', '사입가는', '구매가:']) {
    for (const won of ['115만', '1,150,000', '1,150,000원', '115만원', '115만 5천', '1150000', '115']) {
      const [cell, chat, below] = notes(`${word} ${won} 급함`);
      assert.deepEqual(cell, ['QW3RT5YU8P', '급함', ''], `${word} ${won}`);
      for (const [number, note] of [chat, below]) assert.deepEqual([number, /\d/.test(note)], ['QW3RT5YU8P', false], `${word} ${won}: ${note}`);
    }
  }
  // '도매 · 사입' 뒤의 번호 · 시각 · 용량은 금액이 아니에요
  for (const said of ['도매 7711203 교환품', '사입 7711203 교환', '매입 7711203 교환', '도매 1234567 교환', '도매 7711210', '도매 12시 도착', '사입 3시 30분 도착', '도매 12:30 도착', '사입 256 실버', '도매 512 블랙', '사입 1024실버', '도매 256G 실버']) assert.equal(notes(said)[0][1], said);
  for (const [said, left] of [['도매 1190000 급함', '급함'], ['도매 1045440 급함', '급함'], ['도매 128 급함', '급함'], ['도매 1195 급함', '급함'], ['사입 119만 급함', '급함'], ['도매 1,190,000 급함', '급함'], ['사입 119 급함', '급함'], ['도매가 7711203 급함', '급함'], ['사입 1,190,000원 256 실버', '256 실버']]) assert.equal(notes(said)[0][1], left, said);
  // 부가세를 뺀 금액은 끝자리가 00이 아니에요(1,250,000 ÷ 1.1). 백만 원대의 일곱 자리는 뒤에 교환 · 반품 · 번이 붙었을 때만 번호예요
  for (const [said, left] of [['매입 1136364 급함', '급함'], ['사입 1136364 급함', '급함'], ['매입 1045455 급함', '급함'], ['도매 1090909 급함', '급함'], ['매입 1136364 부가세 별도', '부가세 별도'], ['매입 863636 급함', '급함'], ['매입: 1136364원 급함', '급함']]) {
    const got = notes(said);
    assert.equal(got[0][1], left, said);
    for (const [number, note] of got) assert.deepEqual([number, /\d/.test(note)], ['QW3RT5YU8P', false], `${said}: ${note}`);
  }
  for (const said of ['도매 1234567 교환품', '매입 1234567번 교환', '사입 2345678 반품 건', '도매 7711203 교환품', '매입 7711203', '도매 12345678 교환']) assert.equal(notes(said)[0][1], said);
  // 입고가가 아닌 말은 그대로예요
  for (const said of ['12월 정산', '유심 7,700원', '매입 26.12.20', '매입 12/20', '구매처 가나유통', '구매 2건', '도매 3대', '사입 12/20', '납품 12월 3일', '구매 12/20', '도매꾹 2번', '사입 3대']) assert.equal(notes(said)[0][1], said);
});

test('S53 통신사 이름표에 통신사를 둘 적은 글(통신사: SKT 3대, KT 2대)은 한쪽으로 몰지 않아요', () => {
  const nets = (t) => P.readStock(t).rows.map((u) => [u.carrier, u.doubt.includes('ask') || u.doubt.includes('above')]);
  for (const head of ['통신사: SKT 3대, KT 2대', '통신사: SKT 1대, KT 1대', '통신사: SKT 1대 / KT 1대', '개통 통신사: SKT 1대, LGU+ 1대']) {
    for (const body of [`17프로 256 실버\n${A1}\n${A2}`, `17프로 256 실버 ${A1}\n17프로 256 실버 ${A2}`]) {
      for (const [carrier, asked] of nets(`${head}\n${body}`)) assert.ok(carrier === null || asked, `${head} → ${carrier}`);
    }
  }
  // 하나만 적었으면(같은 곳을 두 가지로 적은 것도) 그 통신사예요
  for (const head of ['통신사: SKT 2대', '통신사: LG U+', '통신사: KT, 총 2대']) assert.ok(nets(`${head}\n17프로 256 실버\n${A1}\n${A2}`).every(([c, asked]) => c && !asked), head);
  assert.deepEqual(nets(`통신사: SKT 1대, KT 1대\n17프로 256 실버 SKT ${A1}\n17프로 256 실버 KT ${A2}`).map(([c]) => c), ['SKT', 'KT']);
});

test('S54 번호 말고는 돈 칸뿐인 표와 번호 칸이 없는 거래명세서의 금액을 폰 번호로 안 읽어요', () => {
  // 부가세를 뺀 금액은 끝까지 채운 일곱 자리(1045455)라 갤럭시 번호와 꼴이 같아요
  const WON = '1045455', MORE = '1172727', nums = (text) => P.readStock(text).rows.map((r) => r.number).join(' ');
  const money = ['공급가액', '공급가', '부가세', '합계', '총액', '금액', '가격', '정산금액', '할부원금', '현금가', '카드가', '결제금액', '이체금액', '지원금', '장려금', '미수금', '잔금', '최종입고가', '실입금액', '매출가', '소비자가', '수수료', '공급가액(원)', '관리번호'];
  for (const h of money) {
    assert.equal(nums(`일련번호\t${h}\n${S1}\t${WON}\n${S2}\t${MORE}`), `${S1} ${S2}`, h);
    assert.equal(nums(`${h}\t일련번호\n${WON}\t${S1}`), S1, `${h} 앞`);
    assert.equal(nums(`일련번호 | ${h}\n${S1} | ${WON}`), S1, `${h} 세로줄`);
    assert.equal(nums(`일련번호,${h}\n${S1},${WON}`), S1, `${h} 쉼표`);
  }
  assert.equal(nums(`일련번호\t공급가액\t세액\t합계\n${A2}\t${WON}\t104545\t1150000`), A2);
  assert.equal(nums(`번호\t금액\n${S1}\t${WON}`), S1);
  assert.equal(nums(`번호\t금액\n1\t${WON}\n2\t${MORE}`), '', '번호가 차례예요');
  // 칸 이름이 왼쪽에 있는 표 · 휴대폰에서 복사해 한 칸씩 줄이 바뀐 표
  assert.equal(nums(`일련번호\t${S1}\t${S2}\n공급가액\t${WON}\t${MORE}\n세액\t104545\t117273`), `${S1} ${S2}`);
  assert.equal(nums(`일련번호\n공급가액\n세액\n${S1}\n${WON}\n104545\n${S2}\n${MORE}\n117273`), `${S1} ${S2}`);
  // 돌린 표에 이름을 모르는 줄(결제 · 확인)이나 빈 줄이 섞여도요
  for (const more of ['결제\t외상\t외상', '확인\t\t교환', '내용\t\t', '비고\t\t']) {
    const got = P.readStock(`모델\tS26 256 블랙\tS26 256 실버\n공급가액\t${WON}\t${MORE}\n일련번호\t${S1}\t${S2}\n${more}`).rows;
    assert.deepEqual(got.map((r) => [r.number, r.name]), [[S1, 'S26 256 블랙'], [S2, 'S26 256 실버']], more);
  }
  // 번호 칸이 없는 거래명세서: 모델까지 붙은 틀린 폰이 돼요
  assert.equal(nums(`품목\t수량\t공급가액\t세액\nS26 256 블랙\t1\t${WON}\t104545`), '');
  assert.equal(nums(`모델명\t금액\nS26 256 블랙\t${WON}`), '');
  // 값으로도 적는 말은 칸 이름이 아니에요
  for (const said of ['입금', '협의', '완납', '할인', '정산', '선입금']) assert.deepEqual(P.readStock(`모델\tS26 256 블랙\n일련번호\t${S1}\n결제\t${said}`).rows.map((r) => [r.number, r.name]), [[S1, 'S26 256 블랙']], said);
  // 이름을 모르는 칸의 번호는 그대로 읽어요
  assert.equal(nums(`모델\t기기정보\nS26 256 블랙\t${S1}`), S1);
  assert.equal(nums(`일련번호\t확인\n${S1}\t${S2}`), `${S1} ${S2}`);
});

test('S55 줄 글: 돈 이름표 곁의 일곱 자리(부가세를 뺀 금액)는 폰 번호가 아니에요', () => {
  const nums = (text) => P.readStock(text).rows.map((r) => r.number).join(' '), W = '1045455';
  for (const w of ['공급가', '정산가', '현금가', '카드가', '장려금', '미수금', '실입금가', '실구매가', '매출가', '소비자가', '대금', '공급대가', '입금액', '이체금액', '송금액', '선입금액', '총']) {
    assert.equal(nums(`S26 256 블랙 ${S1}\n${w}: ${W}`), S1, w);
    assert.equal(nums(`S26 256 블랙 ${S1} ${w} ${W}`), S1, `${w} 한 줄`);
    assert.equal(nums(`17프로 256 실버 ${A2}\n${w} ${W}`), A2, `${w} 아이폰`);
    assert.equal(nums(`S26 256 블랙\n${w} ${W}`), '', `${w} 번호 없음`);
  }
  // 금액 뒤에 이어 적은 번호와 'VAT별도 <번호>'는 그대로 폰이에요
  for (const t of [`S26 256 블랙 155만 VAT별도 ${S1}`, `S26 256 블랙 정산가 155만 ${S1}`, `S26 256 블랙 부가세 별도 ${S1}`, `S26 256 블랙 총 1대 ${S1}`, `S26 256 블랙 수수료 ${S1}`]) assert.equal(nums(t), S1, t);
  // '입금 · 이체 · 정산'은 끝난 일을 적은 말일 수도 있어서, 원이나 만이 없으면 번호로 읽어요
  for (const w of ['입금', '이체', '정산']) {
    assert.equal(nums(`S26 256 블랙\n${w} ${S1}`), S1, w);
    assert.equal(nums(`S26 256 블랙 ${S1}\n${w} ${W}원`), S1, `${w} 원`);
  }
});

test('C18 위의 모든 글은 아는 모델명을 줘도 같은 답이에요', () => {
  assert.ok(EXAMPLES.length > 300);
  const names = ['UIP17PR-256 (아이폰 17 프로 256G)', 'UIP17-256 (아이폰 17 256G)', 'UIP17-256-NP (아이폰 17 2026 256G)', 'SM-S948N_256G', 'SM-S942N_256G', 'SM-A175N_128G', 'SM-F766N_256G', '아이폰 17 프로 256G'];
  for (const [text, want, opt] of EXAMPLES) assert.equal(say(P.readStock(text, { names, ...opt })), want, JSON.stringify(text));
});

test('C18 위의 모든 글은 아는 이름을 하나도 안 줘도 멈추지 않고, 찾는 번호도 거의 같아요', () => {
  assert.ok(EXAMPLES.length > 300);
  let same = 0;
  for (const [text] of EXAMPLES) {
    const nos = (opt) => P.readStock(text, opt).rows.map((r) => r.number).join(), bare = nos();
    for (const opt of [{}, { suppliers: [], places: [] }, { suppliers: null, places: null, names: null }]) assert.equal(nos(opt), bare, JSON.stringify(text));
    same += bare === nos({ suppliers: ['가상통신'], places: ['시험점'] });
  }
  assert.ok(same > EXAMPLES.length * 0.98, `${same}/${EXAMPLES.length}`);
});

test('매달 2일에 들어온 폰도 빠지지 않아요. 날짜의 02는 서울 전화번호의 앞자리가 아니에요', () => {
  const numbers = text => { const got = P.readStock(text); return [got.rows.map(r => r.number), got.bad.length]; };
  for (const day of ['(25.12.02)', '25.12.02', '25. 12. 02', '2025-12-02', '25-12-02', '25/12/02', '2025.12.02', '(12.02)', '12/02', '25.02']) {
    const text = ['7654321', '7654322', '7654323'].map((n, i) => `S26 256 블랙 ${i === 1 ? day : '(25.12.01)'} ${n}`).join('\n');
    assert.deepEqual(numbers(text), [['7654321', '7654322', '7654323'], 0], day);
  }
  // 진짜 서울 전화는 그대로 번호가 아니에요
  for (const tel of ['02-7654321', '전화 02 7654321', '(02)7654321', '(02) 7654321', '02)7654321', '010-1234-5678/02-7654321', '1. 02-7654321']) assert.deepEqual(numbers(`S26 256 블랙 7654322\n${tel}`)[0], ['7654322'], tel);
});
