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
    ['1234567', 'S26 울트라 256 블랙', 1250000, '', ''], ['0193407', 'S26 울트라 256 블랙', null, '급함', 'zero']]);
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

test('아주 긴 글에도 멈추지 않아요', () => {
  const t0 = Date.now();
  P.readStock(`${'-'.repeat(200000)}x`);
  P.readStock(`${'1,234'.repeat(20000)}`);
  P.readStock(`${'A1'.repeat(50000)} ${'가'.repeat(50000)}`);
  P.readStock(Array.from({ length: 20000 }, (_, i) => `UIP17PR-256 실버 ${1000000 + i}`).join('\n'));
  P.numbersIn(`${'0'.repeat(100000)}`);
  assert.ok(Date.now() - t0 < 5000, `${Date.now() - t0}ms`);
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
